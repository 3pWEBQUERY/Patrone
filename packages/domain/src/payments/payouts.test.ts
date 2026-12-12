import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  arePayoutsPaused,
  isPayoutReady,
  needsOwnPayoutAccount,
  nextPayoutDay,
  payoutAccountState,
  payoutHolderFor,
  transferDueAt,
  type PayoutAccountFacts,
} from './payouts';

const facts = (overrides: Partial<PayoutAccountFacts> = {}): PayoutAccountFacts => ({
  transfers: 'pending',
  payouts: 'pending',
  actionNeeded: true,
  deadline: null,
  closed: false,
  ...overrides,
});

describe('payoutAccountState', () => {
  it.each([
    ['nothing asked for yet', { transfers: null }, 'incomplete'],
    ['details still missing', { transfers: 'pending' }, 'incomplete'],
    ['everything given, Stripe checks', { transfers: 'pending', actionNeeded: false }, 'verifying'],
    ['transfers arrive', { transfers: 'active', actionNeeded: false }, 'active'],
    ['active with a later requirement', { transfers: 'active', actionNeeded: true }, 'active'],
    ['stopped until the holder acts', { transfers: 'restricted' }, 'restricted'],
    ['stopped while Stripe checks', { transfers: 'restricted', actionNeeded: false }, 'verifying'],
    ['refused by Stripe', { transfers: 'rejected' }, 'rejected'],
    ['not offered for the country', { transfers: 'unsupported' }, 'rejected'],
    ['closed at Stripe', { transfers: 'active', closed: true }, 'rejected'],
  ] as const)('%s', (_name, overrides, state) => {
    expect(payoutAccountState(facts(overrides))).toBe(state);
  });

  it('counts the account as ready only while transfers arrive', () => {
    expect(isPayoutReady(facts({ transfers: 'active' }))).toBe(true);
    expect(isPayoutReady(facts({ transfers: 'pending', actionNeeded: false }))).toBe(false);
    expect(isPayoutReady(facts({ transfers: 'active', closed: true }))).toBe(false);
  });

  it('tells when transfers arrive but the bank is not reached', () => {
    expect(arePayoutsPaused(facts({ transfers: 'active', payouts: 'active' }))).toBe(false);
    expect(arePayoutsPaused(facts({ transfers: 'active', payouts: 'restricted' }))).toBe(true);
    expect(arePayoutsPaused(facts({ transfers: 'active', payouts: null }))).toBe(true);
    expect(arePayoutsPaused(facts({ transfers: 'pending', payouts: 'restricted' }))).toBe(false);
  });
});

describe('who holds the payout account (F-09)', () => {
  it('is the guardian under 18 and the creator from 18', () => {
    expect(payoutHolderFor(true)).toBe('guardian');
    expect(payoutHolderFor(false)).toBe('creator');
  });

  it('asks for an account of their own once a creator with the guardian’s account is 18', () => {
    expect(needsOwnPayoutAccount('guardian', false)).toBe(true);
    expect(needsOwnPayoutAccount('guardian', true)).toBe(false);
    expect(needsOwnPayoutAccount('creator', false)).toBe(false);
  });
});

describe('nextPayoutDay', () => {
  const zone = 'Europe/Zurich';

  it('is tomorrow for daily payouts', () => {
    expect(nextPayoutDay('daily', zone, new Date('2026-12-31T12:00:00Z'))).toEqual({
      year: 2027,
      month: 1,
      day: 1,
    });
  });

  it('is the next Monday for weekly payouts, never today', () => {
    // Saturday, Sunday, Monday, Tuesday in Zurich.
    expect(nextPayoutDay('weekly', zone, new Date('2026-12-12T10:00:00Z'))).toEqual({
      year: 2026,
      month: 12,
      day: 14,
    });
    expect(nextPayoutDay('weekly', zone, new Date('2026-12-13T10:00:00Z')).day).toBe(14);
    expect(nextPayoutDay('weekly', zone, new Date('2026-12-14T10:00:00Z')).day).toBe(21);
    expect(nextPayoutDay('weekly', zone, new Date('2026-12-15T10:00:00Z')).day).toBe(21);
  });

  it('is the 1st of next month for monthly payouts', () => {
    expect(nextPayoutDay('monthly', zone, new Date('2026-12-01T10:00:00Z'))).toEqual({
      year: 2027,
      month: 1,
      day: 1,
    });
  });

  it('counts the day in Zurich, not in UTC', () => {
    // Sunday 23:30 UTC is already Monday in Zurich.
    expect(nextPayoutDay('weekly', zone, new Date('2026-12-13T23:30:00Z')).day).toBe(21);
  });

  it('always lies after today, at most a week or a month ahead (property)', () => {
    fc.assert(
      fc.property(
        fc.date({ min: new Date('2020-01-01'), max: new Date('2040-01-01'), noInvalidDate: true }),
        fc.constantFrom('daily', 'weekly', 'monthly' as const),
        (now, interval) => {
          const day = nextPayoutDay(interval, 'UTC', now);
          const next = Date.UTC(day.year, day.month - 1, day.day);
          const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
          const days = (next - today) / 86_400_000;
          expect(days).toBeGreaterThanOrEqual(1);
          expect(days).toBeLessThanOrEqual(
            interval === 'daily' ? 1 : interval === 'weekly' ? 7 : 31,
          );
          if (interval === 'weekly') expect(new Date(next).getUTCDay()).toBe(1);
          if (interval === 'monthly') expect(day.day).toBe(1);
        },
      ),
    );
  });
});

describe('transferDueAt', () => {
  const first = new Date('2026-12-01T09:00:00Z');

  it('holds the share back for new creators', () => {
    const paidAt = new Date('2026-12-12T09:00:00Z');
    expect(
      transferDueAt({ paidAt, firstPaymentAt: first, delayDays: 7, newCreatorDays: 90 }),
    ).toEqual(new Date('2026-12-19T09:00:00Z'));
  });

  it('sends it at once once the creator is no longer new', () => {
    const paidAt = new Date('2027-03-01T09:00:00Z');
    expect(
      transferDueAt({ paidAt, firstPaymentAt: first, delayDays: 7, newCreatorDays: 90 }),
    ).toEqual(paidAt);
  });

  it('sends it at once when no delay is configured', () => {
    expect(
      transferDueAt({ paidAt: first, firstPaymentAt: first, delayDays: 0, newCreatorDays: 90 }),
    ).toEqual(first);
    expect(
      transferDueAt({ paidAt: first, firstPaymentAt: first, delayDays: 7, newCreatorDays: 0 }),
    ).toEqual(first);
  });

  it('refuses days that are not whole and positive', () => {
    expect(() =>
      transferDueAt({ paidAt: first, firstPaymentAt: first, delayDays: -1, newCreatorDays: 90 }),
    ).toThrow(RangeError);
    expect(() =>
      transferDueAt({ paidAt: first, firstPaymentAt: first, delayDays: 7, newCreatorDays: 1.5 }),
    ).toThrow(RangeError);
  });
});
