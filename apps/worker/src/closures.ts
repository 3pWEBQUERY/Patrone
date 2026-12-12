import {
  closureMembers,
  closureMessageOf,
  enlistRunning,
  findClosure,
  findMembership,
  noteClosureSent,
  noteClosureSettled,
  noteMemberStep,
  type ClosureMemberRow,
  type ClosureRow,
  type TenantDb,
} from '@aera/db';
import {
  canUndoCancel,
  cancelTiming,
  closureMessageDue,
  isEndedSubscription,
  isRunningPaidMembership,
  PLATFORM_TIME_ZONE,
} from '@aera/domain';
import {
  membershipLockKey,
  paymentsClosureJobId,
  type ActionLocks,
  type EmailJob,
  type PageClosingMail,
  type PaymentsJob,
} from '@aera/email';
import type { QueuedJob } from './data-export.js';
import { membershipsUrl } from './membership-mail.js';
import { ENDED_AT_PROVIDER, settle, type MembershipDeps } from './memberships.js';

/**
 * A page that runs out (section 20a; F-13, F-69). The API starts the
 * closure, or withdraws it, and queues a `closure` job; the scheduled run
 * `closures` queues one for every closure with work left. One job per
 * closure runs at a time (its job id), and each step is noted in the
 * database once, so a run that stops half-way is taken up by the next.
 *
 * While the closure is open, a run:
 * 1. enlists the running memberships, also one whose checkout began
 *    before the closure;
 * 2. cancels each that still renews: at the end of the paid period, or
 *    now if paused or unpaid (F-69 point 1); a planned pause or change
 *    falls away with it. A member who cancelled themselves stays as they
 *    are;
 * 3. from the message's time on, sends it once to each member whose
 *    cancellation took effect (F-69 point 3);
 * 4. once nobody pays any more (the access check's «hat zahlende
 *    Mitglieder»), takes the page offline and completes the closure.
 * Completed, it still sends the message if its time has not yet come.
 *
 * Withdrawn, it lets renew again only what the closure cancelled and still
 * runs, and tells the members who had the message that the page stays
 * online (F-69 point 5).
 *
 * Each membership is changed while holding the API's lock on it, so a
 * member acting at the same moment never crosses the worker.
 */

export interface ClosureDeps extends MembershipDeps {
  /** Puts jobs into the payments queue; a job id it holds adds none. */
  readonly jobs: { queue(jobs: readonly QueuedJob<PaymentsJob>[]): Promise<void> };
  /** The one access check: whether anyone still holds a paid membership at the creator. */
  readonly access: { hasPayingMembers(creatorId: string): Promise<boolean> };
  /** The API's locks: one action on one membership at a time. */
  readonly locks: ActionLocks;
}

/** How often the scheduled run looks for closures with work left. */
export const CLOSURES_EVERY_MS = 5 * 60_000;
/** Closures queued by one scheduled run; the next run takes the rest. */
export const CLOSURE_BATCH = 100;
/** As long as the API holds a membership for one action. */
const MEMBER_LOCK_SECONDS = 120;
/**
 * An e-mail noted this recently is queued again by the next run: should a
 * run stop between noting and queueing it, the member still gets it, and
 * the e-mail queue, which keeps a job's id for a day, drops a double.
 */
export const MAIL_REQUEUE_MS = 60 * 60_000;

const WORKER = { kind: 'service', name: 'worker.closures' } as const;

/** The id of the message to one member; the e-mail queue keeps it a day, against doubles. */
export function closingMailJobId(closureId: string, subscriptionId: string): string {
  return `page_closing_${closureId}_${subscriptionId}`;
}

/** The id of the e-mail that the page stays online. */
export function withdrawnMailJobId(closureId: string, subscriptionId: string): string {
  return `page_closing_withdrawn_${closureId}_${subscriptionId}`;
}

/** Queues one `closure` job for each closure with work left. */
export async function sweepClosures(deps: ClosureDeps): Promise<{ readonly queued: number }> {
  const open = await deps.db.closures.unsettled(CLOSURE_BATCH);
  if (open.length > 0) {
    await deps.jobs.queue(
      open.map((closure) => ({
        id: paymentsClosureJobId(closure.id),
        data: { kind: 'closure', creatorId: closure.creatorId, closureId: closure.id },
      })),
    );
    deps.logger.info({ closures: open.length }, 'closures queued');
  }
  return { queued: open.length };
}

export interface ClosureRun {
  readonly status: 'unknown' | 'settled' | 'open' | 'completed' | 'withdrawn';
  /** Memberships the closure cancelled in this run. */
  readonly canceled: number;
  /** Memberships the withdrawn closure let renew again in this run. */
  readonly resumed: number;
  /** E-mails noted and queued in this run. */
  readonly mailed: number;
  /** Memberships left for the next run: a member was acting on it. */
  readonly busy: number;
}

interface Tally {
  canceled: number;
  resumed: number;
  mailed: number;
  busy: number;
}

function isOpen(closure: ClosureRow): boolean {
  return closure.withdrawnAt === null && closure.completedAt === null;
}

/** Takes one closure a step on, as far as it can now. */
export async function runClosure(
  deps: ClosureDeps,
  input: { readonly creatorId: string; readonly closureId: string },
): Promise<ClosureRun> {
  const { creatorId, closureId } = input;
  const tenant = deps.db.forCreator(creatorId);
  const log = { creatorId, closureId };
  const tally: Tally = { canceled: 0, resumed: 0, mailed: 0, busy: 0 };
  const result = (status: ClosureRun['status']): ClosureRun => ({ status, ...tally });

  let closure = await findClosure(tenant, closureId);
  if (closure === null) {
    deps.logger.warn(log, 'closure not found');
    return result('unknown');
  }
  if (closure.settledAt !== null) return result('settled');
  if (closure.withdrawnAt === null && closure.completedAt === null) {
    await enlistRunning(tenant, closureId, deps.now());
    for (const member of await closureMembers(tenant, closureId)) {
      if (!isRunningPaidMembership(member.status) || member.cancelAt !== null) continue;
      const outcome = await cancelMember(deps, tenant, closureId, member.subscriptionId, log);
      if (outcome === 'stopped') break;
      if (outcome === 'canceled') tally.canceled += 1;
      if (outcome === 'busy') tally.busy += 1;
    }
    closure = await reload(tenant, closureId);
  }
  if (closure.withdrawnAt !== null) {
    await withdraw(deps, tenant, closure, tally, log);
    return result('withdrawn');
  }
  if (closureMessageDue(closure, deps.now())) {
    await sendMessage(deps, tenant, closure, tally, log);
  }
  if (closure.completedAt === null && !(await deps.access.hasPayingMembers(creatorId))) {
    const completed = await deps.db.closures.complete(creatorId, closureId, {
      at: deps.now(),
      actor: WORKER,
    });
    if (completed) deps.logger.info(log, 'last membership ended; page offline');
  }
  const after = await reload(tenant, closureId);
  if (after.completedAt === null) return result(after.withdrawnAt === null ? 'open' : 'withdrawn');
  if (await noteClosureSettled(tenant, closureId, deps.now())) {
    deps.logger.info(log, 'closure settled');
  }
  return result('completed');
}

/** The closure as it stands now; it was found at the run's start, and a closure is never deleted. */
async function reload(tenant: TenantDb, closureId: string): Promise<ClosureRow> {
  const closure = await findClosure(tenant, closureId);
  if (closure === null) throw new Error(`Closure ${closureId} vanished during its run`);
  return closure;
}

type CancelOutcome = 'canceled' | 'skipped' | 'busy' | 'stopped';

/**
 * Cancels one membership for the closure, while holding it. Noted before
 * the provider is asked: withdrawn, the closure lets renew again exactly
 * what it noted, also when a run stopped in between.
 */
async function cancelMember(
  deps: ClosureDeps,
  tenant: TenantDb,
  closureId: string,
  subscriptionId: string,
  log: Record<string, unknown>,
): Promise<CancelOutcome> {
  const held = await deps.locks.hold(
    membershipLockKey(subscriptionId),
    MEMBER_LOCK_SECONDS,
    async (): Promise<CancelOutcome> => {
      const closure = await findClosure(tenant, closureId);
      if (closure === null || !isOpen(closure)) return 'stopped';
      const membership = await findMembership(tenant, subscriptionId);
      const providerId = membership?.providerSubscriptionId ?? null;
      if (membership === null || providerId === null || membership.cancelAt !== null) {
        return 'skipped';
      }
      const at = cancelTiming(membership.status);
      if (at === null) return 'skipped';
      const noted = await noteMemberStep(tenant, closureId, subscriptionId, 'canceled', deps.now());
      if (!noted) {
        // Refused once withdrawn; else it was noted by a run that stopped.
        const again = await findClosure(tenant, closureId);
        if (again === null || !isOpen(again)) return 'stopped';
      }
      let subscription = await deps.provider.retrieveSubscription(providerId);
      if (!ENDED_AT_PROVIDER.includes(subscription.status) && subscription.cancelAt === null) {
        subscription = await deps.provider.cancelSubscription({
          id: providerId,
          at,
          idempotencyKey: `closure/${closureId}/${subscriptionId}/cancel`,
        });
      }
      const memberLog = { ...log, subscriptionId };
      await settle(deps, tenant, membership, subscription, [], memberLog, {
        canceled: true,
        note: 'Cancelled as the page runs out',
      });
      deps.logger.info({ ...memberLog, at }, 'membership cancelled as the page runs out');
      return 'canceled';
    },
  );
  if (!held.held) {
    deps.logger.info({ ...log, subscriptionId }, 'membership busy; the next run cancels it');
    return 'busy';
  }
  return held.value;
}

/** What the message says of a member's access: until when, or that it ended. */
function accessOf(member: ClosureMemberRow): Pick<PageClosingMail, 'access' | 'date'> {
  if (!isRunningPaidMembership(member.status)) {
    return { access: 'ended', date: member.endedAt?.toISOString() ?? null };
  }
  const until = member.cancelAt ?? member.periodEnd;
  return until === null
    ? { access: 'ended', date: null }
    : { access: 'until', date: until.toISOString() };
}

/** What the e-mail that the page stays online says: renews on the next payment, or ends as the member chose. */
function stayingOf(member: ClosureMemberRow): Pick<PageClosingMail, 'access' | 'date'> | null {
  if (!isRunningPaidMembership(member.status)) return null;
  if (member.cancelAt !== null) return { access: 'until', date: member.cancelAt.toISOString() };
  if (member.periodEnd === null) return null;
  return { access: 'renews', date: member.periodEnd.toISOString() };
}

/** Whether the closure's cancellation has yet to take effect on this membership. */
function waitsForCancel(member: ClosureMemberRow): boolean {
  return isRunningPaidMembership(member.status) && member.cancelAt === null;
}

/**
 * Sends the message to each member it is due to, once: noted first, then
 * queued; e-mails noted lately are queued again (see MAIL_REQUEUE_MS).
 * Once every member has it, the closure notes that it went out.
 */
async function sendMessage(
  deps: ClosureDeps,
  tenant: TenantDb,
  closure: ClosureRow,
  tally: Tally,
  log: Record<string, unknown>,
): Promise<void> {
  const now = deps.now();
  const members = await closureMembers(tenant, closure.id);
  const toMail: ClosureMemberRow[] = [];
  let waiting = 0;
  let refused = false;
  for (const member of members) {
    if (member.closingMailedAt !== null) {
      if (now.getTime() - member.closingMailedAt.getTime() < MAIL_REQUEUE_MS) toMail.push(member);
      continue;
    }
    if (waitsForCancel(member)) {
      waiting += 1;
      continue;
    }
    if (await noteMemberStep(tenant, closure.id, member.subscriptionId, 'closing_mailed', now)) {
      toMail.push(member);
      tally.mailed += 1;
    } else {
      // Refused: withdrawn meanwhile. Those noted before still get it,
      // and then the e-mail that the page stays online.
      refused = true;
      break;
    }
  }
  const message = closureMessageOf(closure);
  await queueMails(deps, tenant, toMail, log, (member) => ({
    id: closingMailJobId(closure.id, member.subscriptionId),
    event: 'closing',
    message: message.kind === 'custom' ? message.text : null,
    ...accessOf(member),
  }));
  if (!refused && waiting === 0 && closure.sentAt === null) {
    if (await noteClosureSent(tenant, closure.id, now)) {
      deps.logger.info({ ...log, members: members.length }, 'closing message sent');
    }
  }
}

/**
 * The closure was withdrawn: lets renew again the memberships it
 * cancelled that still run, then tells each member who had the message
 * that the page stays online. Settled once nothing is left.
 */
async function withdraw(
  deps: ClosureDeps,
  tenant: TenantDb,
  closure: ClosureRow,
  tally: Tally,
  log: Record<string, unknown>,
): Promise<void> {
  let left = 0;
  for (const member of await closureMembers(tenant, closure.id)) {
    if (member.canceledAt === null || member.resumedAt !== null) continue;
    const outcome = await resumeMember(deps, tenant, closure.id, member.subscriptionId, log);
    if (outcome === 'resumed') tally.resumed += 1;
    if (outcome === 'busy') {
      tally.busy += 1;
      left += 1;
    }
  }
  // The e-mail tells whether the membership renews: only once all are settled.
  if (left > 0) return;
  const now = deps.now();
  const toMail: ClosureMemberRow[] = [];
  const staying = new Map<string, Pick<PageClosingMail, 'access' | 'date'>>();
  for (const member of await closureMembers(tenant, closure.id)) {
    if (member.closingMailedAt === null) continue;
    const said = stayingOf(member);
    if (member.withdrawnMailedAt !== null) {
      if (said !== null && now.getTime() - member.withdrawnMailedAt.getTime() < MAIL_REQUEUE_MS) {
        toMail.push(member);
        staying.set(member.subscriptionId, said);
      }
      continue;
    }
    // Ended meanwhile: nothing stays for them.
    if (said === null) continue;
    if (await noteMemberStep(tenant, closure.id, member.subscriptionId, 'withdrawn_mailed', now)) {
      toMail.push(member);
      staying.set(member.subscriptionId, said);
      tally.mailed += 1;
    }
  }
  await queueMails(deps, tenant, toMail, log, (member) => {
    const said = staying.get(member.subscriptionId);
    if (said === undefined) throw new Error('no access noted for a withdrawn mail');
    return {
      id: withdrawnMailJobId(closure.id, member.subscriptionId),
      event: 'withdrawn',
      message: null,
      ...said,
    };
  });
  if (await noteClosureSettled(tenant, closure.id, now)) {
    deps.logger.info(log, 'withdrawn closure settled');
  }
}

type ResumeOutcome = 'resumed' | 'skipped' | 'busy';

/**
 * Lets one membership the closure cancelled renew again, while holding
 * it; asked of the provider first and noted after, so a run that stops in
 * between finds it renewing and only notes it. One that ended, or whose
 * paid time ran out, stays as it is.
 */
async function resumeMember(
  deps: ClosureDeps,
  tenant: TenantDb,
  closureId: string,
  subscriptionId: string,
  log: Record<string, unknown>,
): Promise<ResumeOutcome> {
  const held = await deps.locks.hold(
    membershipLockKey(subscriptionId),
    MEMBER_LOCK_SECONDS,
    async (): Promise<ResumeOutcome> => {
      const membership = await findMembership(tenant, subscriptionId);
      const providerId = membership?.providerSubscriptionId ?? null;
      if (membership === null || providerId === null) return 'skipped';
      const now = deps.now();
      const memberLog = { ...log, subscriptionId };
      const canceling = !isEndedSubscription(membership.status) && membership.cancelAt !== null;
      if (
        canUndoCancel(
          { status: membership.status, cancelAtPeriodEnd: canceling },
          membership.periodEnd,
          now,
        )
      ) {
        const subscription = await deps.provider.undoCancel({
          id: providerId,
          idempotencyKey: `closure/${closureId}/${subscriptionId}/resume`,
        });
        await settle(deps, tenant, membership, subscription, [], memberLog, {
          note: 'Renews again: the page stays online',
        });
      } else if (!(isRunningPaidMembership(membership.status) && membership.cancelAt === null)) {
        return 'skipped';
      }
      if (await noteMemberStep(tenant, closureId, subscriptionId, 'resumed', now)) {
        deps.logger.info(memberLog, 'membership renews again; the page stays online');
        return 'resumed';
      }
      return 'skipped';
    },
  );
  if (!held.held) {
    deps.logger.info({ ...log, subscriptionId }, 'membership busy; the next run lets it renew');
    return 'busy';
  }
  return held.value;
}

/**
 * Queues the closure's e-mails to these members, in their language. A
 * member without an address (a deleted account) gets none; their step
 * stays noted, so no run tries again.
 */
async function queueMails(
  deps: ClosureDeps,
  tenant: TenantDb,
  members: readonly ClosureMemberRow[],
  log: Record<string, unknown>,
  mailOf: (
    member: ClosureMemberRow,
  ) => { readonly id: string } & Pick<PageClosingMail, 'event' | 'message' | 'access' | 'date'>,
): Promise<void> {
  if (members.length === 0) return;
  const page = await tenant.page.findUnique({
    where: { creatorId: tenant.creatorId },
    select: { name: true },
  });
  const userIds = members.flatMap((member) => (member.userId === null ? [] : [member.userId]));
  const addresses = new Map(
    (await deps.db.mail.addressesOf(userIds)).map((address) => [address.userId, address]),
  );
  const url = membershipsUrl(deps.platform.webOrigin);
  const jobs: QueuedJob<EmailJob>[] = [];
  let nobody = 0;
  for (const member of members) {
    const address = member.userId === null ? undefined : addresses.get(member.userId);
    if (address === undefined || page === null) {
      nobody += 1;
      continue;
    }
    const { id, ...said } = mailOf(member);
    const data: PageClosingMail = {
      kind: 'page_closing',
      to: address.email,
      locale: member.locale,
      pageName: page.name,
      timeZone: PLATFORM_TIME_ZONE,
      url,
      ...said,
    };
    jobs.push({ id, data });
  }
  if (jobs.length > 0) await deps.emails.queue(jobs);
  if (nobody > 0) {
    deps.logger.warn(
      { ...log, nobody, page: page !== null },
      'closure e-mail not sent: nobody to write to, or the page is gone',
    );
  }
}
