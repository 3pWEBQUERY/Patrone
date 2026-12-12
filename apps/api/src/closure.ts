import { z } from 'zod';
import {
  closureMessageOf,
  openClosureOf,
  runningMemberships,
  type ClosingSubscription,
  type ClosureRow,
  type TenantDb,
} from '@aera/db';
import { CLOSURE_MESSAGE_MAX, latestClosureSendAt, PAGE_STATES } from '@aera/domain';

/**
 * A page that runs out (section 20a; F-13, F-69), as its team sees it: the
 * open closure with its message and what still runs, and what starting one
 * would mean now.
 */

export const closureMessageView = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('suggested') }),
  z.object({ kind: z.literal('custom'), text: z.string() }),
]);

export const closureView = z.object({
  id: z.string(),
  requestedAt: z.date(),
  message: closureMessageView,
  /** When the message goes out, or went out. */
  sendAt: z.date(),
  sentAt: z.date().nullable(),
  /** Memberships that still run; the page goes offline once nobody pays. */
  runningMembers: z.number().int(),
  /**
   * The end of the last paid period that runs: the page goes offline then
   * at the latest. Null once none runs on, e.g. only paused ones that end
   * as the closure cancels them.
   */
  lastEnd: z.date().nullable(),
});
export type ClosureView = z.infer<typeof closureView>;

/** The end of the last paid period among the running memberships; null for none. */
export function lastEndOf(running: readonly ClosingSubscription[], now: Date): Date | null {
  let last: number | null = null;
  for (const membership of running) {
    // Paused and unpaid memberships end as the closure cancels them (F-69 point 1).
    if (membership.status !== 'active') continue;
    const end = membership.cancelAt ?? membership.periodEnd;
    if (end === null || end.getTime() <= now.getTime()) continue;
    if (last === null || end.getTime() > last) last = end.getTime();
  }
  return last === null ? null : new Date(last);
}

export function closureViewOf(
  closure: ClosureRow,
  running: readonly ClosingSubscription[],
  now: Date,
): ClosureView {
  return {
    id: closure.id,
    requestedAt: closure.requestedAt,
    message: closureMessageOf(closure),
    sendAt: closure.sendAt,
    sentAt: closure.sentAt,
    runningMembers: running.length,
    lastEnd: lastEndOf(running, now),
  };
}

/** The open closure of the creator as its team sees it; null when the page does not run out. */
export async function openClosureViewOf(tenant: TenantDb, now: Date): Promise<ClosureView | null> {
  const closure = await openClosureOf(tenant);
  if (closure === null) return null;
  return closureViewOf(closure, await runningMemberships(tenant), now);
}

export const closureStartView = z.object({
  /**
   * Whether anyone still pays: then the page runs out; otherwise it goes
   * offline at once with «Seite offline nehmen» (`/page/unpublish`).
   */
  payingMembers: z.boolean(),
  runningMembers: z.number().int(),
  /** The latest time the message can go out: the earliest end of a paid period, else now. */
  latestSendAt: z.date(),
  /** The longest own message, in characters. */
  messageMaxLength: z.number().int(),
});

export const closureState = z.object({
  /** A draft, a live page, or one that runs out. */
  status: z.enum(PAGE_STATES),
  closure: closureView.nullable(),
  /** What starting a closure means now; null unless the page is live. */
  start: closureStartView.nullable(),
});
export type ClosureState = z.infer<typeof closureState>;

/** Everything about running out for this creator, now. */
export async function closureStateOf(
  tenant: TenantDb,
  payingMembers: (creatorId: string) => Promise<boolean>,
  now: Date,
): Promise<ClosureState> {
  const [page, closure, running] = await Promise.all([
    tenant.page.findUniqueOrThrow({
      where: { creatorId: tenant.creatorId },
      select: { publishedAt: true },
    }),
    openClosureOf(tenant),
    runningMemberships(tenant),
  ]);
  if (closure !== null) {
    return { status: 'closing', closure: closureViewOf(closure, running, now), start: null };
  }
  if (page.publishedAt === null) return { status: 'draft', closure: null, start: null };
  return {
    status: 'live',
    closure: null,
    start: {
      payingMembers: await payingMembers(tenant.creatorId),
      runningMembers: running.length,
      latestSendAt: latestClosureSendAt(running, now),
      messageMaxLength: CLOSURE_MESSAGE_MAX,
    },
  };
}
