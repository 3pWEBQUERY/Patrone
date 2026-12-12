import { describe, expect, it } from 'vitest';
import type { ClosingSubscription } from '@aera/db';
import { lastEndOf } from '../src/closure.js';

/** The end of the last paid period, as the team sees it while the page runs out (section 20a). */

const now = new Date('2027-03-01T12:00:00Z');
const day = (offset: number) => new Date(now.getTime() + offset * 86_400_000);
let ids = 0;
const membership = (
  status: ClosingSubscription['status'],
  periodEnd: Date | null,
  cancelAt: Date | null = null,
): ClosingSubscription => ({ id: `sub-${(ids++).toString()}`, status, periodEnd, cancelAt });

describe('lastEndOf', () => {
  it('is null without a membership that runs on', () => {
    expect(lastEndOf([], now)).toBeNull();
    // Paused and unpaid ones end as the closure cancels them (F-69 point 1).
    expect(
      lastEndOf([membership('paused', day(20)), membership('past_due', day(10))], now),
    ).toBeNull();
    // An active one without a period, or with one that has ended, does not run on.
    expect(lastEndOf([membership('active', null), membership('active', day(-1))], now)).toBeNull();
    expect(lastEndOf([membership('active', day(0))], now)).toBeNull();
  });

  it('takes the latest end, a cancellation before the period end included', () => {
    expect(
      lastEndOf(
        [
          membership('active', day(5)),
          membership('active', day(25)),
          membership('active', day(15)),
          membership('paused', day(40)),
        ],
        now,
      ),
    ).toEqual(day(25));
    expect(lastEndOf([membership('active', day(30), day(8))], now)).toEqual(day(8));
    expect(
      lastEndOf([membership('active', day(30), day(-2)), membership('active', day(3))], now),
    ).toEqual(day(3));
  });
});
