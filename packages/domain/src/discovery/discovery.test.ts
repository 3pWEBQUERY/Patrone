import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ageOn, compareDates, isCalendarDate, type CalendarDate } from '../creator/age';
import { CREATOR_TYPES, type CreatorType } from '../creator/areas';
import { money } from '../money/money';
import {
  adultBornBy,
  categoryWeights,
  compareRecent,
  DISCOVERY_CATEGORIES,
  feeExample,
  FeeExampleError,
  isDiscoveryCategory,
  listingProblem,
  NO_SIGNALS,
  recommend,
  type FeedCandidate,
  type ListingFacts,
  type Signals,
} from './discovery';

const today: CalendarDate = { year: 2026, month: 12, day: 12 };
const listed: ListingFacts = {
  publishedAt: new Date('2026-11-01T10:00:00Z'),
  discoverable: true,
  pageLockedAt: null,
  ownerLockedAt: null,
  ownerDeleted: false,
  ownerBirthDate: { year: 1990, month: 5, day: 4 },
  windingDown: false,
};

describe('the categories of the feed', () => {
  it('are the creator types without «other»', () => {
    expect(DISCOVERY_CATEGORIES).toEqual(CREATOR_TYPES.filter((type) => type !== 'other'));
    expect(isDiscoveryCategory('music')).toBe(true);
    expect(isDiscoveryCategory('other')).toBe(false);
    expect(isDiscoveryCategory('Musik')).toBe(false);
  });
});

describe('listingProblem', () => {
  it('lists a published page of an adult that did not opt out', () => {
    expect(listingProblem(listed, today)).toBeNull();
  });

  it('names why a page is not listed', () => {
    const at = new Date('2026-12-01T00:00:00Z');
    expect(listingProblem({ ...listed, publishedAt: null }, today)).toBe('draft');
    expect(listingProblem({ ...listed, discoverable: false }, today)).toBe('opted_out');
    expect(listingProblem({ ...listed, pageLockedAt: at }, today)).toBe('locked');
    expect(listingProblem({ ...listed, ownerLockedAt: at }, today)).toBe('locked');
    expect(listingProblem({ ...listed, ownerDeleted: true }, today)).toBe('owner_gone');
    expect(listingProblem({ ...listed, ownerBirthDate: null }, today)).toBe('owner_minor');
    expect(listingProblem({ ...listed, windingDown: true }, today)).toBe('winding_down');
  });

  it('lists an owner from the 18th birthday on, not the day before', () => {
    const born = { year: 2008, month: 12, day: 12 };
    expect(listingProblem({ ...listed, ownerBirthDate: born }, today)).toBeNull();
    expect(listingProblem({ ...listed, ownerBirthDate: { ...born, day: 13 } }, today)).toBe(
      'owner_minor',
    );
  });

  it('keeps a locked page out even when it opted out as well', () => {
    const at = new Date('2026-12-01T00:00:00Z');
    expect(listingProblem({ ...listed, discoverable: false, pageLockedAt: at }, today)).toBe(
      'locked',
    );
  });
});

describe('adultBornBy', () => {
  it('is the last birth date of someone who is 18 on the day', () => {
    expect(adultBornBy(today)).toEqual({ year: 2008, month: 12, day: 12 });
    expect(adultBornBy({ year: 2028, month: 2, day: 29 })).toEqual({
      year: 2010,
      month: 2,
      day: 28,
    });
  });

  it('agrees with ageOn for every birth date and day', () => {
    const day = fc
      .record({
        year: fc.integer({ min: 1950, max: 2060 }),
        month: fc.integer({ min: 1, max: 12 }),
        day: fc.integer({ min: 1, max: 31 }),
      })
      .filter(isCalendarDate);
    fc.assert(
      fc.property(day, day, (birth, on) => {
        const adult = ageOn(birth, on) >= 18;
        expect(compareDates(birth, adultBornBy(on)) <= 0).toBe(adult);
      }),
      { numRuns: 2000 },
    );
  });
});

const candidate = (
  creatorId: string,
  types: CreatorType[],
  lastPost: string | null,
  published = '2026-10-01T00:00:00Z',
): FeedCandidate => ({
  creatorId,
  types,
  lastPublicPostAt: lastPost === null ? null : new Date(lastPost),
  publishedAt: new Date(published),
});

describe('compareRecent', () => {
  it('puts the newest public post first, then the newest page, then the id', () => {
    const list = [
      candidate('c', ['music'], null, '2026-11-01T00:00:00Z'),
      candidate('a', ['music'], '2026-12-01T00:00:00Z'),
      candidate('b', ['art'], '2026-12-05T00:00:00Z'),
      candidate('d', ['art'], null, '2026-11-20T00:00:00Z'),
      candidate('f', ['art'], null, '2026-11-20T00:00:00Z'),
      candidate('e', ['art'], null, '2026-11-20T00:00:00Z'),
    ];
    expect(list.sort(compareRecent).map((entry) => entry.creatorId)).toEqual([
      'b',
      'a',
      'd',
      'e',
      'f',
      'c',
    ]);
  });
});

const signals = (partial: Partial<Signals>): Signals => ({ ...NO_SIGNALS, ...partial });

describe('recommend', () => {
  const feed = [
    candidate('music-old', ['music'], '2026-11-01T00:00:00Z'),
    candidate('art-new', ['art'], '2026-12-10T00:00:00Z'),
    candidate('text-mid', ['text'], '2026-12-01T00:00:00Z'),
    candidate('music-new', ['music', 'video'], '2026-12-05T00:00:00Z'),
  ];

  it('keeps «last active first» without any signal', () => {
    expect(recommend(feed, NO_SIGNALS).map((entry) => entry.creatorId)).toEqual(
      [...feed].sort(compareRecent).map((entry) => entry.creatorId),
    );
  });

  it('moves the categories the person looked at to the front', () => {
    const order = recommend(feed, signals({ viewedCategories: new Map([['music', 2]]) }));
    expect(order.map((entry) => entry.creatorId)).toEqual([
      'music-new',
      'music-old',
      'art-new',
      'text-mid',
    ]);
  });

  it('puts creators already saved or joined after the new ones', () => {
    const order = recommend(
      feed,
      signals({ saved: new Set(['music-new']), memberOf: new Set(['art-new']) }),
    );
    expect(order.map((entry) => entry.creatorId)).toEqual([
      'music-old',
      'text-mid',
      // Known ones by their score too: music and video (2 + 2) before art (3).
      'music-new',
      'art-new',
    ]);
  });

  it('weighs «who has X also has Y» above a single category', () => {
    const order = recommend(
      feed,
      signals({
        viewedCategories: new Map([['music', 1]]),
        alsoChosen: new Map([['text-mid', 3]]),
      }),
    );
    expect(order[0]?.creatorId).toBe('text-mid');
  });

  it('counts views of a page for its categories, with a cap', () => {
    const weights = categoryWeights(
      signals({
        viewedCreators: new Map([['music-new', 40]]),
        saved: new Set(['art-new']),
        memberOf: new Set(['text-mid']),
      }),
      (id) => feed.find((entry) => entry.creatorId === id)?.types ?? [],
    );
    expect(Object.fromEntries(weights)).toEqual({ music: 12, video: 12, art: 2, text: 3 });
  });

  it('ignores signals about creators no longer in the feed', () => {
    const order = recommend(feed, signals({ viewedCreators: new Map([['gone', 5]]) }));
    expect(order.map((entry) => entry.creatorId)).toEqual(
      [...feed].sort(compareRecent).map((entry) => entry.creatorId),
    );
  });

  it('depends on nothing but the candidates and the allowed signals', () => {
    const type = fc.constantFrom(...CREATOR_TYPES);
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    const id = fc.constantFrom(...ids);
    const at = fc.date({
      min: new Date('2026-01-01T00:00:00Z'),
      max: new Date('2026-12-31T00:00:00Z'),
      noInvalidDate: true,
    });
    const candidates = fc.uniqueArray(
      fc.record({
        creatorId: id,
        types: fc.uniqueArray(type, { minLength: 1, maxLength: 3 }),
        lastPublicPostAt: fc.option(at, { nil: null }),
        publishedAt: at,
      }),
      { selector: (entry) => entry.creatorId, maxLength: ids.length },
    );
    const someSignals = fc.record({
      viewedCreators: fc
        .array(fc.tuple(id, fc.integer({ min: 1, max: 9 })))
        .map((pairs) => new Map(pairs)),
      viewedCategories: fc
        .array(fc.tuple(type, fc.integer({ min: 1, max: 9 })))
        .map((pairs) => new Map(pairs)),
      saved: fc.uniqueArray(id).map((list) => new Set(list)),
      memberOf: fc.uniqueArray(id).map((list) => new Set(list)),
      alsoChosen: fc
        .array(fc.tuple(id, fc.integer({ min: 1, max: 30 })))
        .map((pairs) => new Map(pairs)),
    });
    fc.assert(
      fc.property(candidates, someSignals, fc.anything(), (list, given, extra) => {
        const order = recommend(list, given).map((entry) => entry.creatorId);
        // A permutation of the feed, and the same whatever else the caller holds.
        expect([...order].sort()).toEqual(list.map((entry) => entry.creatorId).sort());
        const withExtra = { ...given, messages: extra, amountsPaid: extra } as Signals;
        expect(recommend(list, withExtra).map((entry) => entry.creatorId)).toEqual(order);
        // Known creators always come after the others.
        const known = (creatorId: string) =>
          given.saved.has(creatorId) || given.memberOf.has(creatorId);
        const firstKnown = order.findIndex(known);
        if (firstKnown >= 0) expect(order.slice(firstKnown).every(known)).toBe(true);
      }),
      { numRuns: 500 },
    );
  });
});

describe('feeExample', () => {
  it('works out the example of the template: 250 members at CHF 6', () => {
    const example = feeExample({
      members: 250,
      monthlyPrice: money(600, 'CHF'),
      aeraBps: 500,
      comparisonBps: 1000,
    });
    expect(example).toEqual({
      gross: money(150_000, 'CHF'),
      atAera: money(142_500, 'CHF'),
      atComparison: money(135_000, 'CHF'),
      yearlyGain: money(90_000, 'CHF'),
    });
  });

  it('rounds the fee half up in the smallest unit', () => {
    // 3 × 0.10 = 0.30; 5 % is 0.015 → 0.02.
    const example = feeExample({
      members: 3,
      monthlyPrice: money(10, 'CHF'),
      aeraBps: 500,
      comparisonBps: 1000,
    });
    expect(example.atAera).toEqual(money(28, 'CHF'));
    expect(example.atComparison).toEqual(money(27, 'CHF'));
  });

  it('shows a loss as a negative gain when the compared fee is lower', () => {
    const example = feeExample({
      members: 10,
      monthlyPrice: money(1000, 'EUR'),
      aeraBps: 500,
      comparisonBps: 200,
    });
    expect(example.yearlyGain).toEqual(money(-3_600, 'EUR'));
  });

  it('refuses a broken number of members, a negative price and a bad rate', () => {
    const base = { monthlyPrice: money(600, 'CHF'), aeraBps: 500, comparisonBps: 1000 };
    expect(() => feeExample({ ...base, members: -1 })).toThrow(FeeExampleError);
    expect(() => feeExample({ ...base, members: 1.5 })).toThrow(FeeExampleError);
    expect(() => feeExample({ ...base, members: 1, monthlyPrice: money(-1, 'CHF') })).toThrow(
      FeeExampleError,
    );
    expect(() => feeExample({ ...base, members: 1, aeraBps: 10_001 })).toThrow(
      'The fee is 0 to 10000 basis points',
    );
  });
});
