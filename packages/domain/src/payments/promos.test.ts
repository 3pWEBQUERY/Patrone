import { describe, expect, it } from 'vitest';
import {
  discountedAmount,
  discountRuns,
  inTrial,
  isPromoRunning,
  normalizePromoCode,
  promoEndsAt,
  promoLastDay,
  promoRefusal,
  promoTermsProblem,
  trialReminderDue,
  type PromoTerms,
} from './promos';

const today = { year: 2026, month: 12, day: 17 };
const terms: PromoTerms = {
  code: 'WINTER20',
  kind: 'percent',
  percent: 20,
  months: 3,
  trialDays: null,
  maxRedemptions: null,
  lastDay: null,
};

describe('promo codes (F-92)', () => {
  it('normalizes what was typed', () => {
    expect(normalizePromoCode('  winter20 ')).toBe('WINTER20');
  });

  it('keeps the terms within their bounds', () => {
    expect(promoTermsProblem(terms, today)).toBeNull();
    expect(promoTermsProblem({ ...terms, code: 'AB' }, today)).toBe('code');
    expect(promoTermsProblem({ ...terms, code: 'WINTER-20' }, today)).toBe('code');
    expect(promoTermsProblem({ ...terms, code: 'ÄPFEL20' }, today)).toBe('code');
    expect(promoTermsProblem({ ...terms, code: 'A'.repeat(21) }, today)).toBe('code');
    expect(promoTermsProblem({ ...terms, percent: 4 }, today)).toBe('percent');
    expect(promoTermsProblem({ ...terms, percent: 100 }, today)).toBeNull();
    expect(promoTermsProblem({ ...terms, percent: 101 }, today)).toBe('percent');
    expect(promoTermsProblem({ ...terms, percent: 12.5 }, today)).toBe('percent');
    expect(promoTermsProblem({ ...terms, months: 0 }, today)).toBe('months');
    expect(promoTermsProblem({ ...terms, months: 13 }, today)).toBe('months');
    expect(promoTermsProblem({ ...terms, months: null }, today)).toBeNull();
    expect(promoTermsProblem({ ...terms, maxRedemptions: 0 }, today)).toBe('max');
    expect(promoTermsProblem({ ...terms, maxRedemptions: 1 }, today)).toBeNull();
    expect(promoTermsProblem({ ...terms, lastDay: today }, today)).toBeNull();
    expect(
      promoTermsProblem({ ...terms, lastDay: { year: 2026, month: 12, day: 16 } }, today),
    ).toBe('last_day');
    expect(promoTermsProblem({ ...terms, lastDay: { year: 2026, month: 2, day: 30 } }, today)).toBe(
      'last_day',
    );
  });

  it('gives a trial of 1 to 30 days, without a discount', () => {
    const trial: PromoTerms = {
      ...terms,
      kind: 'trial',
      percent: null,
      months: null,
      trialDays: 7,
    };
    expect(promoTermsProblem(trial, today)).toBeNull();
    expect(promoTermsProblem({ ...trial, trialDays: 1 }, today)).toBeNull();
    expect(promoTermsProblem({ ...trial, trialDays: 30 }, today)).toBeNull();
    expect(promoTermsProblem({ ...trial, trialDays: 0 }, today)).toBe('trial_days');
    expect(promoTermsProblem({ ...trial, trialDays: 31 }, today)).toBe('trial_days');
    expect(promoTermsProblem({ ...trial, trialDays: null }, today)).toBe('trial_days');
    expect(promoTermsProblem({ ...trial, percent: 20 }, today)).toBe('percent');
    expect(promoTermsProblem({ ...trial, months: 3 }, today)).toBe('months');
    expect(promoTermsProblem({ ...terms, trialDays: 7 }, today)).toBe('trial_days');
    expect(promoTermsProblem({ ...terms, percent: null }, today)).toBe('percent');
    expect(promoTermsProblem({ ...terms, kind: 'gift' as never }, today)).toBe('kind');
  });

  it('knows a trial and when to remind of its end', () => {
    const end = new Date('2026-12-24T12:00:00Z');
    expect(inTrial(end, new Date('2026-12-24T11:59:59Z'))).toBe(true);
    expect(inTrial(end, end)).toBe(false);
    expect(inTrial(null, end)).toBe(false);
    expect(trialReminderDue(end, 3, new Date('2026-12-21T11:59:59Z'))).toBe(false);
    expect(trialReminderDue(end, 3, new Date('2026-12-21T12:00:00Z'))).toBe(true);
    expect(trialReminderDue(end, 3, end)).toBe(false);
    // A trial of a day: at once.
    expect(trialReminderDue(end, 3, new Date('2026-12-23T12:00:00Z'))).toBe(true);
  });

  it('runs to the end of its last day in Zurich', () => {
    const endsAt = promoEndsAt('Europe/Zurich', { year: 2026, month: 12, day: 31 });
    expect(endsAt.toISOString()).toBe('2026-12-31T23:00:00.000Z');
    expect(promoLastDay('Europe/Zurich', endsAt)).toEqual({ year: 2026, month: 12, day: 31 });
    // Summer time.
    const summer = promoEndsAt('Europe/Zurich', { year: 2026, month: 7, day: 1 });
    expect(summer.toISOString()).toBe('2026-07-01T22:00:00.000Z');
  });

  it('says why a code cannot be redeemed', () => {
    const now = new Date('2026-12-17T12:00:00Z');
    const promo = { tierId: 'a', endsAt: null, endedAt: null, maxRedemptions: 2, taken: 1 };
    expect(promoRefusal(promo, 'a', now)).toBeNull();
    expect(promoRefusal({ ...promo, tierId: null }, 'b', now)).toBeNull();
    expect(promoRefusal(promo, 'b', now)).toBe('other_tier');
    expect(promoRefusal({ ...promo, taken: 2 }, 'a', now)).toBe('used_up');
    expect(promoRefusal({ ...promo, endsAt: now }, 'a', now)).toBe('expired');
    expect(promoRefusal({ ...promo, endedAt: now, endsAt: now }, 'a', now)).toBe('ended');
    expect(isPromoRunning({ endsAt: new Date('2026-12-18T00:00:00Z'), endedAt: null }, now)).toBe(
      true,
    );
    expect(isPromoRunning({ endsAt: null, endedAt: now }, now)).toBe(false);
  });

  it('takes the discount off as the provider charges it', () => {
    expect(discountedAmount(1200, 20)).toBe(960);
    expect(discountedAmount(500, 100)).toBe(0);
    expect(discountedAmount(999, 15)).toBe(849); // 849.15
    expect(discountedAmount(1000, 5)).toBe(950);
    expect(() => discountedAmount(-1, 5)).toThrow(RangeError);
    expect(() => discountedAmount(100, 101)).toThrow(RangeError);
  });

  it('knows how long a discount applies', () => {
    const from = new Date('2026-01-31T10:00:00Z');
    expect(discountRuns(from, 1, new Date('2026-02-27T10:00:00Z'))).toBe(true);
    expect(discountRuns(from, 1, new Date('2026-02-28T10:00:00Z'))).toBe(false);
    expect(discountRuns(from, null, new Date('2036-01-01T00:00:00Z'))).toBe(true);
    expect(discountRuns(from, 3, new Date('2026-01-01T00:00:00Z'))).toBe(false);
  });
});
