import {
  enlistTierHolders,
  findMembership,
  findTierClosure,
  isOpenTierClosure,
  noteTierClosureSettled,
  noteTierMemberStep,
  tierClosureMembers,
  tierHeld,
  type TenantDb,
  type TierClosureMemberRow,
  type TierClosureRow,
} from '@aera/db';
import {
  canUndoCancel,
  cancelTiming,
  isEndedSubscription,
  isRunningPaidMembership,
  PLATFORM_TIME_ZONE,
} from '@aera/domain';
import {
  membershipLockKey,
  paymentsTierClosureJobId,
  type EmailJob,
  type TierClosingMail,
} from '@aera/email';
import { MAIL_REQUEUE_MS, type ClosureDeps } from './closures.js';
import type { QueuedJob } from './data-export.js';
import { membershipsUrl } from './membership-mail.js';
import { ENDED_AT_PROVIDER, settle } from './memberships.js';

/**
 * A paid tier deleted while memberships of it run (F-63). The API opens the
 * closure with the tier in the trash, or withdraws it, and queues a
 * `tier_closure` job; the scheduled run `tier_closures` queues one for
 * every closure with work left. One job per closure runs at a time (its
 * job id), and each step is noted in the database once, so a run that
 * stops half-way is taken up by the next.
 *
 * While the closure is open, a run:
 * 1. enlists the running memberships of the tier, and those of other tiers
 *    with a change to it planned;
 * 2. cancels each membership of the tier that still renews: at the end of
 *    the paid period, or now if paused or unpaid. A member who cancelled
 *    themselves stays as they are;
 * 3. lets go of each planned change to the tier: the member stays on
 *    their tier;
 * 4. tells each, once: a member whose cancellation took effect that the
 *    tier ends, a member whose change fell away that it did;
 * 5. once nobody holds the tier, completes the closure; the posts nobody
 *    can read any more become drafts in the same transaction.
 *
 * Withdrawn, it lets renew again only what the closure cancelled and still
 * runs, and tells the members who had the message that the tier stays. A
 * change it let go of stays gone: the member can plan it again.
 *
 * Each membership is changed while holding the API's lock on it, so a
 * member acting at the same moment never crosses the worker.
 */

export type TierClosureDeps = Omit<ClosureDeps, 'access'>;

/** How often the scheduled run looks for tier closures with work left. */
export const TIER_CLOSURES_EVERY_MS = 5 * 60_000;
/** Closures queued by one scheduled run; the next run takes the rest. */
export const TIER_CLOSURE_BATCH = 100;
/** As long as the API holds a membership for one action. */
const MEMBER_LOCK_SECONDS = 120;

/** The id of the message to one member; the e-mail queue keeps it a day, against doubles. */
export function tierClosingMailJobId(closureId: string, subscriptionId: string): string {
  return `tier_closing_${closureId}_${subscriptionId}`;
}

/** The id of the e-mail that the tier stays. */
export function tierWithdrawnMailJobId(closureId: string, subscriptionId: string): string {
  return `tier_closing_withdrawn_${closureId}_${subscriptionId}`;
}

/** Queues one `tier_closure` job for each closure with work left. */
export async function sweepTierClosures(
  deps: TierClosureDeps,
): Promise<{ readonly queued: number }> {
  const open = await deps.db.tierClosures.unsettled(TIER_CLOSURE_BATCH);
  if (open.length > 0) {
    await deps.jobs.queue(
      open.map((closure) => ({
        id: paymentsTierClosureJobId(closure.id),
        data: { kind: 'tier_closure', creatorId: closure.creatorId, closureId: closure.id },
      })),
    );
    deps.logger.info({ tierClosures: open.length }, 'tier closures queued');
  }
  return { queued: open.length };
}

export interface TierClosureRun {
  readonly status: 'unknown' | 'settled' | 'open' | 'completed' | 'withdrawn';
  /** Memberships of the tier the closure cancelled in this run. */
  readonly canceled: number;
  /** Planned changes to the tier it let go of in this run. */
  readonly released: number;
  /** Memberships the withdrawn closure let renew again in this run. */
  readonly resumed: number;
  /** E-mails noted and queued in this run. */
  readonly mailed: number;
  /** Memberships left for the next run: a member was acting on it. */
  readonly busy: number;
  /** Posts that became drafts as the closure completed. */
  readonly demoted: number;
}

interface Tally {
  canceled: number;
  released: number;
  resumed: number;
  mailed: number;
  busy: number;
  demoted: number;
}

type Log = Record<string, unknown>;

/** Takes one tier closure a step on, as far as it can now. */
export async function runTierClosure(
  deps: TierClosureDeps,
  input: { readonly creatorId: string; readonly closureId: string },
): Promise<TierClosureRun> {
  const { creatorId, closureId } = input;
  const tenant = deps.db.forCreator(creatorId);
  const log: Log = { creatorId, closureId };
  const tally: Tally = { canceled: 0, released: 0, resumed: 0, mailed: 0, busy: 0, demoted: 0 };
  const result = (status: TierClosureRun['status']): TierClosureRun => ({ status, ...tally });

  let closure = await findTierClosure(tenant, closureId);
  if (closure === null) {
    deps.logger.warn(log, 'tier closure not found');
    return result('unknown');
  }
  if (closure.settledAt !== null) return result('settled');
  log.tierId = closure.tierId;
  if (isOpenTierClosure(closure)) {
    await enlistTierHolders(tenant, closure, deps.now());
    for (const member of await tierClosureMembers(tenant, closureId)) {
      const step = stepOf(member, closure.tierId);
      const outcome =
        step === 'cancel'
          ? await cancelMember(deps, tenant, closure, member.subscriptionId, log)
          : step === 'release'
            ? await releaseChange(deps, tenant, closure, member.subscriptionId, log)
            : 'skipped';
      if (outcome === 'stopped') break;
      if (outcome === 'canceled') tally.canceled += 1;
      if (outcome === 'released') tally.released += 1;
      if (outcome === 'busy') tally.busy += 1;
    }
    closure = await reload(tenant, closureId);
  }
  if (closure.withdrawnAt !== null) {
    await withdraw(deps, tenant, closure, tally, log);
    return result('withdrawn');
  }
  const waiting = await sendMessages(deps, tenant, closure, tally, log);
  if (closure.completedAt === null && !(await tierHeld(tenant, closure.tierId))) {
    const demoted = await deps.db.tierClosures.complete(creatorId, closureId, deps.now());
    if (demoted !== null) {
      tally.demoted = demoted.length;
      deps.logger.info({ ...log, demoted: demoted.length }, 'nobody holds the tier; closure done');
    }
  }
  const after = await reload(tenant, closureId);
  if (after.completedAt === null) return result(after.withdrawnAt === null ? 'open' : 'withdrawn');
  // Completed: whoever has not had their message yet gets it now, then it is settled.
  if (closure.completedAt === null || waiting > 0) {
    const left = await sendMessages(deps, tenant, after, tally, log);
    if (left > 0) return result('completed');
  }
  if (await noteTierClosureSettled(tenant, closureId, deps.now())) {
    deps.logger.info(log, 'tier closure settled');
  }
  return result('completed');
}

/** The closure as it stands now; it was found at the run's start, and a closure is never deleted. */
async function reload(tenant: TenantDb, closureId: string): Promise<TierClosureRow> {
  const closure = await findTierClosure(tenant, closureId);
  if (closure === null) throw new Error(`Tier closure ${closureId} vanished during its run`);
  return closure;
}

/**
 * What the closure still has to do to a membership, by how it stands now:
 * cancel one of the tier that still renews (also one whose planned change
 * to the tier took effect before it was let go of), or let go of a change
 * to the tier still planned.
 */
function stepOf(member: TierClosureMemberRow, tierId: string): 'cancel' | 'release' | null {
  if (!isRunningPaidMembership(member.status)) return null;
  if (member.tierId === tierId) return member.cancelAt === null ? 'cancel' : null;
  return member.changeTierId === tierId ? 'release' : null;
}

type StepOutcome = 'canceled' | 'released' | 'skipped' | 'busy' | 'stopped';

/** Runs `work` on one membership while holding it; busy if a member acts on it. */
async function holding(
  deps: TierClosureDeps,
  subscriptionId: string,
  log: Log,
  work: () => Promise<StepOutcome>,
): Promise<StepOutcome> {
  const held = await deps.locks.hold(membershipLockKey(subscriptionId), MEMBER_LOCK_SECONDS, work);
  if (!held.held) {
    deps.logger.info({ ...log, subscriptionId }, 'membership busy; the next run takes it');
    return 'busy';
  }
  return held.value;
}

/** Whether the closure still allows its steps; false once withdrawn or completed. */
async function stillOpen(tenant: TenantDb, closureId: string): Promise<boolean> {
  const closure = await findTierClosure(tenant, closureId);
  return closure !== null && isOpenTierClosure(closure);
}

/**
 * Cancels one membership of the tier, while holding it. Noted before the
 * provider is asked: withdrawn, the closure lets renew again exactly what
 * it noted, also when a run stopped in between.
 */
async function cancelMember(
  deps: TierClosureDeps,
  tenant: TenantDb,
  closure: TierClosureRow,
  subscriptionId: string,
  log: Log,
): Promise<StepOutcome> {
  return holding(deps, subscriptionId, log, async () => {
    if (!(await stillOpen(tenant, closure.id))) return 'stopped';
    const membership = await findMembership(tenant, subscriptionId);
    const providerId = membership?.providerSubscriptionId ?? null;
    if (
      membership === null ||
      providerId === null ||
      membership.cancelAt !== null ||
      membership.tierId !== closure.tierId
    ) {
      return 'skipped';
    }
    const at = cancelTiming(membership.status);
    if (at === null) return 'skipped';
    const now = deps.now();
    if (!(await noteTierMemberStep(tenant, closure.id, subscriptionId, 'canceled', now))) {
      // Refused once withdrawn; else it was noted by a run that stopped.
      if (!(await stillOpen(tenant, closure.id))) return 'stopped';
    }
    let subscription = await deps.provider.retrieveSubscription(providerId);
    if (!ENDED_AT_PROVIDER.includes(subscription.status) && subscription.cancelAt === null) {
      subscription = await deps.provider.cancelSubscription({
        id: providerId,
        at,
        idempotencyKey: `tier-closure/${closure.id}/${subscriptionId}/cancel`,
      });
    }
    const memberLog = { ...log, subscriptionId };
    await settle(deps, tenant, membership, subscription, [], memberLog, {
      canceled: true,
      note: 'Cancelled as its tier was deleted',
    });
    deps.logger.info({ ...memberLog, at }, 'membership cancelled as its tier was deleted');
    return 'canceled';
  });
}

/**
 * Lets go of a change to the tier that a member of another tier planned,
 * while holding the membership: noted first, then the provider lets go of
 * the planned change, so a run that stops in between asks again. A change
 * the member took back themselves before is left alone.
 */
async function releaseChange(
  deps: TierClosureDeps,
  tenant: TenantDb,
  closure: TierClosureRow,
  subscriptionId: string,
  log: Log,
): Promise<StepOutcome> {
  return holding(deps, subscriptionId, log, async () => {
    if (!(await stillOpen(tenant, closure.id))) return 'stopped';
    const membership = await findMembership(tenant, subscriptionId);
    const providerId = membership?.providerSubscriptionId ?? null;
    if (membership === null || providerId === null || membership.changePriceId === null) {
      return 'skipped';
    }
    const target = await tenant.price.findUnique({
      where: { id: membership.changePriceId },
      select: { tierId: true },
    });
    if (target?.tierId !== closure.tierId || isEndedSubscription(membership.status)) {
      return 'skipped';
    }
    if (
      !(await noteTierMemberStep(tenant, closure.id, subscriptionId, 'released', deps.now())) &&
      !(await stillOpen(tenant, closure.id))
    ) {
      return 'stopped';
    }
    const subscription = await deps.provider.releaseSchedule({
      id: providerId,
      idempotencyKey: `tier-closure/${closure.id}/${subscriptionId}/release`,
    });
    const memberLog = { ...log, subscriptionId };
    await settle(deps, tenant, membership, subscription, [], memberLog, {
      note: 'Planned change dropped: its tier was deleted',
    });
    deps.logger.info(memberLog, 'planned change dropped as its tier was deleted');
    return 'released';
  });
}

type MailFacts = Pick<TierClosingMail, 'event' | 'access' | 'date'>;

/** What the message says to a member of the tier: until when, or that it ended. */
function closingOf(member: TierClosureMemberRow): MailFacts {
  if (!isRunningPaidMembership(member.status)) {
    return { event: 'closing', access: 'ended', date: member.endedAt?.toISOString() ?? null };
  }
  const until = member.cancelAt ?? member.periodEnd;
  return until === null
    ? { event: 'closing', access: 'ended', date: null }
    : { event: 'closing', access: 'until', date: until.toISOString() };
}

/** How a membership goes on: renews on its next payment, or ends as the member chose; null once ended. */
function goingOn(member: TierClosureMemberRow): Pick<MailFacts, 'access' | 'date'> | null {
  if (!isRunningPaidMembership(member.status)) return null;
  if (member.cancelAt !== null) return { access: 'until', date: member.cancelAt.toISOString() };
  if (member.periodEnd === null) return null;
  return { access: 'renews', date: member.periodEnd.toISOString() };
}

/** Whether the member was told that the tier ends: a member of it, or cancelled with it. */
function toldOfEnd(member: TierClosureMemberRow, tierId: string): boolean {
  return member.role === 'member' || member.canceledAt !== null || member.tierId === tierId;
}

/**
 * What the closure tells a membership once it acted: that the tier ends
 * (when, or that it did), or that a planned change fell away and how the
 * membership goes on. Null when there is nothing to tell: a change the
 * member took back themselves, or a membership that ended meanwhile.
 */
function messageOf(member: TierClosureMemberRow, tierId: string): MailFacts | null {
  if (toldOfEnd(member, tierId)) return closingOf(member);
  if (member.releasedAt === null) return null;
  const going = goingOn(member);
  return going === null ? null : { event: 'change_dropped', ...going };
}

/**
 * Tells each membership once what the closure did: noted first, then
 * queued; e-mails noted lately are queued again (MAIL_REQUEUE_MS). The
 * number of members still waiting for theirs: a cancellation not yet in
 * effect, or a change not yet let go of.
 */
async function sendMessages(
  deps: TierClosureDeps,
  tenant: TenantDb,
  closure: TierClosureRow,
  tally: Tally,
  log: Log,
): Promise<number> {
  const now = deps.now();
  const mails: { member: TierClosureMemberRow; facts: MailFacts }[] = [];
  let waiting = 0;
  for (const member of await tierClosureMembers(tenant, closure.id)) {
    const facts = messageOf(member, closure.tierId);
    if (member.closingMailedAt !== null) {
      if (facts !== null && now.getTime() - member.closingMailedAt.getTime() < MAIL_REQUEUE_MS) {
        mails.push({ member, facts });
      }
      continue;
    }
    if (stepOf(member, closure.tierId) !== null) {
      waiting += 1;
      continue;
    }
    if (facts === null) continue;
    if (
      await noteTierMemberStep(tenant, closure.id, member.subscriptionId, 'closing_mailed', now)
    ) {
      mails.push({ member, facts });
      tally.mailed += 1;
    } else {
      // Refused: withdrawn meanwhile. Those noted before still get it.
      break;
    }
  }
  await queueMails(deps, tenant, closure, mails, log, (member) =>
    tierClosingMailJobId(closure.id, member.subscriptionId),
  );
  return waiting;
}

/**
 * The closure was withdrawn: lets renew again the memberships it cancelled
 * that still run, then tells each member who had the message that the tier
 * stays. Settled once nothing is left.
 */
async function withdraw(
  deps: TierClosureDeps,
  tenant: TenantDb,
  closure: TierClosureRow,
  tally: Tally,
  log: Log,
): Promise<void> {
  let left = 0;
  for (const member of await tierClosureMembers(tenant, closure.id)) {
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
  const mails: { member: TierClosureMemberRow; facts: MailFacts }[] = [];
  for (const member of await tierClosureMembers(tenant, closure.id)) {
    if (member.closingMailedAt === null || !toldOfEnd(member, closure.tierId)) continue;
    const going = goingOn(member);
    const facts = going === null ? null : { event: 'withdrawn' as const, ...going };
    if (member.withdrawnMailedAt !== null) {
      if (facts !== null && now.getTime() - member.withdrawnMailedAt.getTime() < MAIL_REQUEUE_MS) {
        mails.push({ member, facts });
      }
      continue;
    }
    // Ended meanwhile: nothing stays for them.
    if (facts === null) continue;
    if (
      await noteTierMemberStep(tenant, closure.id, member.subscriptionId, 'withdrawn_mailed', now)
    ) {
      mails.push({ member, facts });
      tally.mailed += 1;
    }
  }
  await queueMails(deps, tenant, closure, mails, log, (member) =>
    tierWithdrawnMailJobId(closure.id, member.subscriptionId),
  );
  if (await noteTierClosureSettled(tenant, closure.id, now)) {
    deps.logger.info(log, 'withdrawn tier closure settled');
  }
}

type ResumeOutcome = 'resumed' | 'skipped' | 'busy';

/**
 * Lets one membership the closure cancelled renew again, while holding it;
 * asked of the provider first and noted after, so a run that stops in
 * between finds it renewing and only notes it. One that ended, or whose
 * paid time ran out, stays as it is.
 */
async function resumeMember(
  deps: TierClosureDeps,
  tenant: TenantDb,
  closureId: string,
  subscriptionId: string,
  log: Log,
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
          idempotencyKey: `tier-closure/${closureId}/${subscriptionId}/resume`,
        });
        await settle(deps, tenant, membership, subscription, [], memberLog, {
          note: 'Renews again: its tier stays',
        });
      } else if (!(isRunningPaidMembership(membership.status) && membership.cancelAt === null)) {
        return 'skipped';
      }
      if (await noteTierMemberStep(tenant, closureId, subscriptionId, 'resumed', now)) {
        deps.logger.info(memberLog, 'membership renews again; its tier stays');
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
 * Queues the closure's e-mails, each in the member's language. A member
 * without an address (a deleted account) gets none; their step stays
 * noted, so no run tries again.
 */
async function queueMails(
  deps: TierClosureDeps,
  tenant: TenantDb,
  closure: TierClosureRow,
  mails: readonly { member: TierClosureMemberRow; facts: MailFacts }[],
  log: Log,
  idOf: (member: TierClosureMemberRow) => string,
): Promise<void> {
  if (mails.length === 0) return;
  const [page, live, trashed] = await Promise.all([
    tenant.page.findUnique({ where: { creatorId: tenant.creatorId }, select: { name: true } }),
    tenant.tier.findFirst({ where: { id: closure.tierId }, select: { name: true } }),
    tenant.tier.findFirst({
      where: { id: closure.tierId, deletedAt: { not: null } },
      select: { name: true },
    }),
  ]);
  const tierName = (live ?? trashed)?.name ?? null;
  const userIds = mails.flatMap(({ member }) => (member.userId === null ? [] : [member.userId]));
  const addresses = new Map(
    (await deps.db.mail.addressesOf(userIds)).map((address) => [address.userId, address]),
  );
  const url = membershipsUrl(deps.platform.webOrigin);
  const jobs: QueuedJob<EmailJob>[] = [];
  let nobody = 0;
  for (const { member, facts } of mails) {
    const address = member.userId === null ? undefined : addresses.get(member.userId);
    if (address === undefined || page === null || tierName === null) {
      nobody += 1;
      continue;
    }
    const data: TierClosingMail = {
      kind: 'tier_closing',
      to: address.email,
      locale: member.locale,
      pageName: page.name,
      tierName,
      timeZone: PLATFORM_TIME_ZONE,
      url,
      ...facts,
    };
    jobs.push({ id: idOf(member), data });
  }
  if (jobs.length > 0) await deps.emails.queue(jobs);
  if (nobody > 0) {
    deps.logger.warn({ ...log, nobody }, 'tier closure e-mail not sent: nobody to write to');
  }
}
