import { startOfDayIn, todayIn } from '../creator/age';
import { PLATFORM_TIME_ZONE } from '../creator/consent';
import { addMonths } from '../payments/memberships';
import { normalizedMessageText } from './inbox';

/**
 * Rules of the broadcast, «Rundnachricht» (BAUPLAN §31 part 5b, PRD D-5,
 * F-93 answered 18.12.2026).
 *
 * A broadcast is a message of the page to many fans at once. It has no
 * answer and never counts as one: it stays out of the conversations of the
 * inbox, so a paid message is answered only by a real answer. The fan finds
 * it in the inbox under «Von {Seite}» and gets it as e-mail, unless they
 * ended these e-mails.
 *
 * Who gets it is chosen by conditions that all hold together: a base group
 * (all members, some tiers, or the followers), and optionally a segment of
 * the studio's «Mitglieder», a least time as member, and having bought
 * something. The page sees how many people that is before it sends.
 */

/** F-93 point 1: up to 2000 characters. */
export const BROADCAST_TEXT_MAX = 2000;

export type BroadcastTextProblem = 'empty' | 'too_long';

/** The text as kept: as a message of the inbox, trimmed, without control characters. */
export function normalizedBroadcastText(text: string): string {
  return normalizedMessageText(text);
}

export function broadcastTextProblem(text: string): BroadcastTextProblem | null {
  const length = [...normalizedBroadcastText(text)].length;
  if (length === 0) return 'empty';
  if (length > BROADCAST_TEXT_MAX) return 'too_long';
  return null;
}

/**
 * The base group (F-93 point 2): everyone with a paid tier in force, those
 * of some paid tiers, or the followers (the free tier, without a paid one).
 */
export const BROADCAST_GROUPS = ['members', 'tiers', 'followers'] as const;
export type BroadcastGroup = (typeof BROADCAST_GROUPS)[number];

export function isBroadcastGroup(value: string): value is BroadcastGroup {
  return (BROADCAST_GROUPS as readonly string[]).includes(value);
}

/** The segments of «Mitglieder» a broadcast can go to (F-93 point 2). */
export const BROADCAST_SEGMENTS = ['new', 'past_due', 'canceling'] as const;
export type BroadcastSegment = (typeof BROADCAST_SEGMENTS)[number];

export function isBroadcastSegment(value: string): value is BroadcastSegment {
  return (BROADCAST_SEGMENTS as readonly string[]).includes(value);
}

/** «Mitglied seit mindestens» (F-93 point 2), in months. */
export const BROADCAST_MEMBER_MONTHS = [1, 3, 6, 12] as const;
export type BroadcastMemberMonths = (typeof BROADCAST_MEMBER_MONTHS)[number];

export function isBroadcastMemberMonths(value: number): value is BroadcastMemberMonths {
  return (BROADCAST_MEMBER_MONTHS as readonly number[]).includes(value);
}

export interface BroadcastAudience {
  readonly group: BroadcastGroup;
  /** The paid tiers of `tiers`; empty for the other groups. */
  readonly tierIds: readonly string[];
  readonly segment: BroadcastSegment | null;
  readonly minMonths: BroadcastMemberMonths | null;
  /** Only who bought something on the page: a post, a product or an attachment. */
  readonly bought: boolean;
}

/** Most tiers a broadcast names; a page has far fewer. */
export const BROADCAST_TIERS_MAX = 50;

export type BroadcastAudienceProblem =
  | 'tiers_missing'
  | 'tiers_unknown'
  | 'tiers_not_allowed'
  | 'segment_for_followers'
  | 'months_for_followers';

/**
 * Why these conditions cannot be sent to, or null. `paidTierIds` are the
 * page's paid tiers, those in the trash included: their members still hold
 * them. The segments and the time as member describe paying members, so
 * they do not go with the followers.
 */
export function broadcastAudienceProblem(
  audience: BroadcastAudience,
  paidTierIds: readonly string[],
): BroadcastAudienceProblem | null {
  if (audience.group === 'tiers') {
    if (audience.tierIds.length === 0) return 'tiers_missing';
    const paid = new Set(paidTierIds);
    const unique = new Set(audience.tierIds);
    if (unique.size !== audience.tierIds.length || audience.tierIds.some((id) => !paid.has(id))) {
      return 'tiers_unknown';
    }
  } else if (audience.tierIds.length > 0) {
    return 'tiers_not_allowed';
  }
  if (audience.group === 'followers') {
    if (audience.segment !== null) return 'segment_for_followers';
    if (audience.minMonths !== null) return 'months_for_followers';
  }
  return null;
}

/**
 * Who has been a member at least this long at `now`: whose first tier began
 * by this moment, the same moment `months` calendar months before.
 */
export function memberSinceAtMost(now: Date, months: BroadcastMemberMonths): Date {
  return addMonths(now, -months);
}

/** F-93 point 4: at most three broadcasts a day per page, unless configured otherwise. */
export const BROADCASTS_PER_DAY_DEFAULT = 3;

/** Where the day of `now` begins for the daily limit: midnight in Zurich. */
export function broadcastDayStart(now: Date): Date {
  return startOfDayIn(PLATFORM_TIME_ZONE, todayIn(PLATFORM_TIME_ZONE, now));
}

/** How many more broadcasts the page may send today. */
export function broadcastsLeft(sentToday: number, perDay: number): number {
  return Math.max(0, perDay - sentToday);
}
