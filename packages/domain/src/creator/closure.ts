import type { SubscriptionStatus } from '../payments/memberships';

/**
 * Taking a page offline while paid memberships run (F-13, F-69): the page
 * runs out. Until the last membership ends only its members see it, no
 * membership renews, and nobody can join or buy; then it goes offline by
 * itself. The members get a message, Aera's suggestion or the creator's
 * own words, now or at a time no later than the first end of a paid
 * period, so that each of them hears of it before their membership ends.
 */

/** How a page shows to its visitors. */
export const PAGE_STATES = ['draft', 'live', 'closing'] as const;
export type PageState = (typeof PAGE_STATES)[number];

/** A draft until published; a published page with an open closure runs out. */
export function pageStateOf(facts: {
  readonly publishedAt: Date | null;
  readonly closing: boolean;
}): PageState {
  if (facts.publishedAt === null) return 'draft';
  return facts.closing ? 'closing' : 'live';
}

/** The message to the members: Aera's suggestion, or the creator's own words. */
export const CLOSURE_MESSAGE_KINDS = ['suggested', 'custom'] as const;
export type ClosureMessageKind = (typeof CLOSURE_MESSAGE_KINDS)[number];

export type ClosureMessage =
  { readonly kind: 'suggested' } | { readonly kind: 'custom'; readonly text: string };

/** Longest own message, in characters (check constraint in the database). */
export const CLOSURE_MESSAGE_MAX = 2000;

export type ClosureMessageProblem = 'empty' | 'too_long';

/**
 * The message as it is kept: an own text trimmed, with line breaks as `\n`
 * and no other control characters.
 */
export function normalizedClosureMessage(message: ClosureMessage): ClosureMessage {
  if (message.kind === 'suggested') return message;
  const text = message.text
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .trim();
  return { kind: 'custom', text };
}

/** What is wrong with a message, once normalized; null if nothing. */
export function closureMessageProblem(message: ClosureMessage): ClosureMessageProblem | null {
  const normalized = normalizedClosureMessage(message);
  if (normalized.kind === 'suggested') return null;
  if (normalized.text.length === 0) return 'empty';
  if ([...normalized.text].length > CLOSURE_MESSAGE_MAX) return 'too_long';
  return null;
}

/** A running membership, as far as the closure's message depends on it. */
export interface ClosingMembership {
  readonly status: SubscriptionStatus;
  /** End of the current billing period, as the provider has it. */
  readonly periodEnd: Date | null;
}

/**
 * The latest time the message can go out: the earliest end of a paid
 * period among the memberships that run on to it (active ones, cancelled by
 * their member or not). Paused and unpaid memberships end at once (F-69,
 * point 1), so without an active one it is `now`.
 */
export function latestClosureSendAt(memberships: readonly ClosingMembership[], now: Date): Date {
  let latest: number | null = null;
  for (const membership of memberships) {
    if (membership.status !== 'active' || membership.periodEnd === null) continue;
    const end = membership.periodEnd.getTime();
    if (end <= now.getTime()) continue;
    if (latest === null || end < latest) latest = end;
  }
  return new Date(latest ?? now.getTime());
}

/** A planned time this far in the past counts as now: the form took a while. */
export const CLOSURE_SEND_GRACE_MS = 5 * 60_000;

export type ClosureSendProblem = 'in_past' | 'too_late';

/** What is wrong with a planned time for the message; null if nothing. */
export function closureSendProblem(
  sendAt: Date,
  now: Date,
  latest: Date,
): ClosureSendProblem | null {
  if (sendAt.getTime() < now.getTime() - CLOSURE_SEND_GRACE_MS) return 'in_past';
  if (sendAt.getTime() > Math.max(latest.getTime(), now.getTime())) return 'too_late';
  return null;
}

/**
 * When the message goes out: now, or the planned time; a planned time
 * within the grace before now goes out now.
 */
export function closureSendAt(planned: Date | 'now', now: Date): Date {
  if (planned === 'now' || planned.getTime() < now.getTime()) return new Date(now.getTime());
  return new Date(planned.getTime());
}

/**
 * Whether the message is due to a member: never once the closure was
 * withdrawn; otherwise from its time on, also after the page went offline.
 */
export function closureMessageDue(
  closure: { readonly sendAt: Date; readonly withdrawnAt: Date | null },
  now: Date,
): boolean {
  return closure.withdrawnAt === null && closure.sendAt.getTime() <= now.getTime();
}
