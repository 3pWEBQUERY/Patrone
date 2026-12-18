/**
 * Broadcasts as the studio writes and lists them (§31 part 5b; PRD D-5;
 * F-93): the API's shapes and the rules the form follows before it asks.
 * Whom a broadcast reaches is the API's to count and the worker's to send.
 */

export const BROADCAST_TEXT_MAX = 2000;
export const BROADCAST_SEGMENTS = ['new', 'past_due', 'canceling'] as const;
export const BROADCAST_MONTHS = [1, 3, 6, 12] as const;

export type BroadcastGroup = 'members' | 'tiers' | 'followers';
export type BroadcastSegment = (typeof BROADCAST_SEGMENTS)[number];
export type BroadcastMonths = (typeof BROADCAST_MONTHS)[number];

export interface BroadcastAudience {
  readonly group: BroadcastGroup;
  /** The paid tiers of `tiers`; empty for the other groups. */
  readonly tierIds: readonly string[];
  readonly segment: BroadcastSegment | null;
  readonly minMonths: BroadcastMonths | null;
  readonly bought: boolean;
}

export interface BroadcastView {
  readonly id: string;
  readonly text: string;
  readonly audience: BroadcastAudience;
  readonly attachment: {
    readonly mediaId: string;
    readonly purpose: 'image' | 'file';
    readonly byteSize: number;
  } | null;
  readonly state: 'pending' | 'sending' | 'sent';
  readonly sentAt: string | null;
  readonly recipients: number | null;
  readonly createdAt: string;
}

export interface BroadcastToday {
  readonly left: number;
  readonly perDay: number;
}

export interface BroadcastHistoryView {
  readonly broadcasts: readonly BroadcastView[];
  readonly next: string | null;
  readonly today: BroadcastToday;
}

export const ALL_MEMBERS: BroadcastAudience = {
  group: 'members',
  tierIds: [],
  segment: null,
  minMonths: null,
  bought: false,
};

export const broadcastPaths = {
  history: (creatorId: string, cursor: string | null = null) =>
    `/v1/creators/${encodeURIComponent(creatorId)}/broadcasts${
      cursor === null ? '' : `?${new URLSearchParams({ cursor }).toString()}`
    }`,
  send: (creatorId: string) => `/v1/creators/${encodeURIComponent(creatorId)}/broadcasts`,
  audience: (creatorId: string) =>
    `/v1/creators/${encodeURIComponent(creatorId)}/broadcasts/audience`,
};

/**
 * The audience with a new group: segment and months are for members only,
 * the tiers only for «Einzelne Stufen».
 */
export function withGroup(audience: BroadcastAudience, group: BroadcastGroup): BroadcastAudience {
  return {
    ...audience,
    group,
    tierIds: group === 'tiers' ? audience.tierIds : [],
    segment: group === 'followers' ? null : audience.segment,
    minMonths: group === 'followers' ? null : audience.minMonths,
  };
}

/** A tier chosen or left out of «Einzelne Stufen», in the order of the page. */
export function withTier(
  audience: BroadcastAudience,
  tierId: string,
  on: boolean,
  order: readonly string[],
): BroadcastAudience {
  const chosen = new Set(audience.tierIds);
  if (on) chosen.add(tierId);
  else chosen.delete(tierId);
  return { ...audience, tierIds: order.filter((id) => chosen.has(id)) };
}

/** What the form says of the text before it asks the API. */
export function broadcastTextProblem(text: string): 'empty' | 'too_long' | null {
  const trimmed = text.trim();
  if (trimmed === '') return 'empty';
  return [...trimmed].length > BROADCAST_TEXT_MAX ? 'too_long' : null;
}

/** The audience as the API takes it. */
export function audienceBody(audience: BroadcastAudience) {
  return {
    group: audience.group,
    tierIds: [...audience.tierIds],
    segment: audience.segment,
    minMonths: audience.minMonths,
    bought: audience.bought,
  };
}

/** The history with one more broadcast on top, none twice. */
export function withSentBroadcast(
  shown: readonly BroadcastView[],
  sent: BroadcastView,
): BroadcastView[] {
  return [sent, ...shown.filter((one) => one.id !== sent.id)];
}

/** Older broadcasts after those shown, none twice. */
export function withOlderBroadcasts(
  shown: readonly BroadcastView[],
  older: readonly BroadcastView[],
): BroadcastView[] {
  const known = new Set(shown.map((one) => one.id));
  return [...shown, ...older.filter((one) => !known.has(one.id))];
}
