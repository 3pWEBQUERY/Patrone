import { ADULT_AGE, ageOn, type CalendarDate } from '../creator/age';
import { CREATOR_TYPES, type CreatorType } from '../creator/areas';
import { money, multiply, subtract, type Money } from '../money/money';
import { platformFeeOf } from '../payments/postings';

/**
 * The platform-wide discovery feed (F-02, F-29) and the fee calculator of
 * the start page (F-28).
 *
 * - Every published page is listed unless its creator opted out; there is
 *   no review before (F-29, answer of 12.12.2026). Locked pages and owners,
 *   deleted accounts, owners under 18 and pages winding down (F-13) are
 *   never listed.
 * - Without consent (F-08) the order is «last active first»: by the newest
 *   public post, then by when the page went live.
 * - With consent the order is a personal recommendation built only from the
 *   signals in {@link Signals}; nothing else reaches it, so messages and
 *   amounts paid cannot influence it.
 */

/** The categories of the feed: the creator types, «other» only under «all». */
export const DISCOVERY_CATEGORIES = CREATOR_TYPES.filter(
  (type): type is Exclude<CreatorType, 'other'> => type !== 'other',
);
export type DiscoveryCategory = (typeof DISCOVERY_CATEGORIES)[number];

export function isDiscoveryCategory(value: string): value is DiscoveryCategory {
  return (DISCOVERY_CATEGORIES as readonly string[]).includes(value);
}

/** What decides whether a page is listed in the feed. */
export interface ListingFacts {
  readonly publishedAt: Date | null;
  /** The creator did not opt out in the studio. */
  readonly discoverable: boolean;
  readonly pageLockedAt: Date | null;
  readonly ownerLockedAt: Date | null;
  readonly ownerDeleted: boolean;
  /** Null when not known: such a page is not listed. */
  readonly ownerBirthDate: CalendarDate | null;
  /** The page is winding down (F-13): only its members still see it. */
  readonly windingDown: boolean;
}

export type ListingProblem =
  'draft' | 'opted_out' | 'locked' | 'owner_gone' | 'owner_minor' | 'winding_down';

/** Why a page is not in the feed on `today`, or null when it is. */
export function listingProblem(facts: ListingFacts, today: CalendarDate): ListingProblem | null {
  if (facts.publishedAt === null) return 'draft';
  if (facts.windingDown) return 'winding_down';
  if (facts.pageLockedAt !== null || facts.ownerLockedAt !== null) return 'locked';
  if (facts.ownerDeleted) return 'owner_gone';
  if (facts.ownerBirthDate === null || ageOn(facts.ownerBirthDate, today) < ADULT_AGE) {
    return 'owner_minor';
  }
  if (!facts.discoverable) return 'opted_out';
  return null;
}

/** The latest birth date of an owner who is 18 on `today`. */
export function adultBornBy(today: CalendarDate): CalendarDate {
  const year = today.year - ADULT_AGE;
  // 29 February in a year without it: such a person turns 18 on 1 March.
  if (today.month === 2 && today.day === 29) {
    const leap = new Date(Date.UTC(year, 1, 29)).getUTCMonth() === 1;
    return leap ? { year, month: 2, day: 29 } : { year, month: 2, day: 28 };
  }
  return { year, month: today.month, day: today.day };
}

/** A listed page as the feed orders it. */
export interface FeedCandidate {
  readonly creatorId: string;
  readonly types: readonly CreatorType[];
  /** When the newest public post went out; null without one. */
  readonly lastPublicPostAt: Date | null;
  readonly publishedAt: Date;
}

const time = (value: Date | null) => (value === null ? -Infinity : value.getTime());

/** «Last active first»: newest public post, then going live, then the id. */
export function compareRecent(a: FeedCandidate, b: FeedCandidate): number {
  return (
    time(b.lastPublicPostAt) - time(a.lastPublicPostAt) ||
    b.publishedAt.getTime() - a.publishedAt.getTime() ||
    (a.creatorId < b.creatorId ? -1 : a.creatorId > b.creatorId ? 1 : 0)
  );
}

/**
 * The only signals the recommendation may use (F-29). Each comes from the
 * person's own activity, or summed over people who consented.
 */
export interface Signals {
  /** Pages of the feed the person opened, as how often per creator. */
  readonly viewedCreators: ReadonlyMap<string, number>;
  /** Categories the person filtered by, as how often. */
  readonly viewedCategories: ReadonlyMap<CreatorType, number>;
  /** Creators on the person's watch list. */
  readonly saved: ReadonlySet<string>;
  /** Creators the person has a running membership with. */
  readonly memberOf: ReadonlySet<string>;
  /**
   * «Who has X often also has Y»: for each creator, how many other people
   * with consent have it together with one of the person's creators (saved
   * or member), on their watch list or as a membership.
   */
  readonly alsoChosen: ReadonlyMap<string, number>;
}

export const NO_SIGNALS: Signals = {
  viewedCreators: new Map(),
  viewedCategories: new Map(),
  saved: new Set(),
  memberOf: new Set(),
  alsoChosen: new Map(),
};

/** Caps, so that one strong signal does not drown the others. */
const TYPE_WEIGHT_CAP = 12;
const ALSO_CHOSEN_CAP = 20;
const WEIGHT = { viewed: 1, category: 1, saved: 2, member: 3, alsoChosen: 2 } as const;

/**
 * How much the person leans to each category: views of a page and filters
 * count once, a saved creator twice, a membership three times.
 */
export function categoryWeights(
  signals: Signals,
  typesOf: (creatorId: string) => readonly CreatorType[],
): Map<CreatorType, number> {
  const weights = new Map<CreatorType, number>();
  const bump = (type: CreatorType, by: number) => {
    weights.set(type, Math.min(TYPE_WEIGHT_CAP, (weights.get(type) ?? 0) + by));
  };
  for (const [creatorId, count] of signals.viewedCreators) {
    for (const type of typesOf(creatorId)) bump(type, WEIGHT.viewed * count);
  }
  for (const [type, count] of signals.viewedCategories) bump(type, WEIGHT.category * count);
  for (const creatorId of signals.saved) {
    for (const type of typesOf(creatorId)) bump(type, WEIGHT.saved);
  }
  for (const creatorId of signals.memberOf) {
    for (const type of typesOf(creatorId)) bump(type, WEIGHT.member);
  }
  return weights;
}

/**
 * The personal order. Creators the person does not know yet come first, by
 * their score (related to the person's choices, then by their categories);
 * creators already saved or joined follow. Equal scores keep «last active
 * first», so without any signal the order is the same as without consent.
 */
export function recommend(
  candidates: readonly FeedCandidate[],
  signals: Signals,
  typesOf?: (creatorId: string) => readonly CreatorType[],
): FeedCandidate[] {
  const byId = new Map(candidates.map((candidate) => [candidate.creatorId, candidate]));
  const weights = categoryWeights(
    signals,
    typesOf ?? ((creatorId) => byId.get(creatorId)?.types ?? []),
  );
  const known = (candidate: FeedCandidate) =>
    signals.saved.has(candidate.creatorId) || signals.memberOf.has(candidate.creatorId);
  const score = (candidate: FeedCandidate) => {
    const related = Math.min(ALSO_CHOSEN_CAP, signals.alsoChosen.get(candidate.creatorId) ?? 0);
    const leaning = candidate.types.reduce((sum, type) => sum + (weights.get(type) ?? 0), 0);
    return WEIGHT.alsoChosen * related + leaning;
  };
  const scored = candidates.map((candidate) => ({
    candidate,
    known: known(candidate),
    score: score(candidate),
  }));
  scored.sort(
    (a, b) =>
      Number(a.known) - Number(b.known) ||
      b.score - a.score ||
      compareRecent(a.candidate, b.candidate),
  );
  return scored.map(({ candidate }) => candidate);
}

/** The example of the fee calculator: paying members times the monthly price. */
export interface FeeExample {
  /** What the members pay each month, before payment fees and taxes. */
  readonly gross: Money;
  /** What reaches the creator each month at Aera. */
  readonly atAera: Money;
  /** What would reach the creator at the compared fee. */
  readonly atComparison: Money;
  /** The difference over a year: positive when Aera leaves more. */
  readonly yearlyGain: Money;
}

export class FeeExampleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FeeExampleError';
  }
}

/**
 * The calculator of the start page («Was bei dir ankommt»), with the rates
 * from the configuration (F-28). Integers only: the fee is rounded half up
 * in the smallest unit, as on a real payment ({@link platformFeeOf}).
 */
export function feeExample(input: {
  readonly members: number;
  readonly monthlyPrice: Money;
  readonly aeraBps: number;
  readonly comparisonBps: number;
}): FeeExample {
  const { members, monthlyPrice } = input;
  if (!Number.isSafeInteger(members) || members < 0) {
    throw new FeeExampleError('The number of members is a whole number from 0');
  }
  if (monthlyPrice.amount < 0n) {
    throw new FeeExampleError('The price is not negative');
  }
  const gross = multiply(monthlyPrice, members);
  const none = money(0, gross.currency);
  const atAera = subtract(gross, platformFeeOf(gross, none, input.aeraBps));
  const atComparison = subtract(gross, platformFeeOf(gross, none, input.comparisonBps));
  return { gross, atAera, atComparison, yearlyGain: multiply(subtract(atAera, atComparison), 12) };
}
