import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { ExchangeRates } from '../offers/prices';
import { contrastRatio } from '../creator/look';
import {
  anyTriggerOn,
  defaultStreamAlertSettings,
  isFirstMembershipPayment,
  isMinTip,
  isStreamAlertKind,
  isStreamAlertPosition,
  isStreamAlertSeconds,
  minTipLimits,
  raisesAlert,
  reachesMinTip,
  replaySince,
  shownTipMessage,
  STREAM_ALERT_INK,
  STREAM_ALERT_PAPER,
  streamAlertSettingsProblems,
  testAlert,
  type StreamAlertSettings,
} from './alerts';

/** 1 EUR = 0.94 CHF = 1.08 USD = 162.39 JPY, in millionths. */
const RATES: ExchangeRates = {
  date: '2026-12-11',
  perEuro: new Map([
    ['CHF', 940_000n],
    ['USD', 1_080_000n],
    ['JPY', 162_390_000n],
  ]),
};

const CHF = defaultStreamAlertSettings('CHF');

function settings(change: Partial<StreamAlertSettings>): StreamAlertSettings {
  return { ...CHF, ...change };
}

describe('the template’s start', () => {
  it('turns member and tip on, purchase off, at 3 francs for 6 seconds', () => {
    expect(CHF).toMatchObject({
      member: true,
      tip: true,
      purchase: false,
      minTip: 300,
      minTipCurrency: 'CHF',
      seconds: 6,
      showMessage: true,
      paper: STREAM_ALERT_PAPER,
      ink: STREAM_ALERT_INK,
      accent: null,
      position: 'middle',
      imageMediaId: null,
      soundMediaId: null,
      volume: 100,
    });
    expect(streamAlertSettingsProblems(CHF, 'CHF')).toEqual([]);
  });

  it('counts the minimum in the minor units of the main currency', () => {
    expect(defaultStreamAlertSettings('JPY').minTip).toBe(3);
    expect(defaultStreamAlertSettings('EUR').minTip).toBe(300);
  });

  it('reads well: the template’s ink on paper passes AA', () => {
    expect(contrastRatio(STREAM_ALERT_PAPER, STREAM_ALERT_INK)).toBeGreaterThan(4.5);
  });
});

describe('the guards of values', () => {
  it('knows the kinds, durations and positions', () => {
    expect(isStreamAlertKind('tip')).toBe(true);
    expect(isStreamAlertKind('message')).toBe(false);
    expect([4, 6, 8, 10].every(isStreamAlertSeconds)).toBe(true);
    expect([0, 5, 12, 6.5].some(isStreamAlertSeconds)).toBe(false);
    expect(isStreamAlertPosition('bottom')).toBe(true);
    expect(isStreamAlertPosition('left')).toBe(false);
  });
});

describe('the minimum tip (1 to 500 francs)', () => {
  it('has the template’s range in minor units', () => {
    expect(minTipLimits('CHF')).toEqual({ min: 100, max: 50_000 });
    expect(minTipLimits('JPY')).toEqual({ min: 1, max: 500 });
  });

  it('accepts whole amounts within the range only', () => {
    expect(isMinTip(100, 'CHF')).toBe(true);
    expect(isMinTip(50_000, 'CHF')).toBe(true);
    expect(isMinTip(99, 'CHF')).toBe(false);
    expect(isMinTip(50_001, 'CHF')).toBe(false);
    expect(isMinTip(150.5, 'CHF')).toBe(false);
  });

  it('compares a tip in the main currency directly', () => {
    const minimum = { amount: 300, currency: 'CHF' };
    expect(reachesMinTip({ amount: 300, currency: 'CHF' }, minimum, null)).toBe(true);
    expect(reachesMinTip({ amount: 299, currency: 'CHF' }, minimum, null)).toBe(false);
  });

  it('converts a tip in another currency at the day’s rates', () => {
    const minimum = { amount: 300, currency: 'CHF' };
    // CHF 3.00 = EUR 3.19…; EUR 3.20 reaches it, EUR 3.19 does not.
    expect(reachesMinTip({ amount: 320, currency: 'EUR' }, minimum, RATES)).toBe(true);
    expect(reachesMinTip({ amount: 319, currency: 'EUR' }, minimum, RATES)).toBe(false);
    // CHF 3.00 = USD 3.4468…
    expect(reachesMinTip({ amount: 345, currency: 'USD' }, minimum, RATES)).toBe(true);
    expect(reachesMinTip({ amount: 344, currency: 'USD' }, minimum, RATES)).toBe(false);
    // CHF 3.00 = JPY 518.26…: currencies without minor units.
    expect(reachesMinTip({ amount: 519, currency: 'JPY' }, minimum, RATES)).toBe(true);
    expect(reachesMinTip({ amount: 518, currency: 'JPY' }, minimum, RATES)).toBe(false);
  });

  it('lets a tip through when a rate is missing', () => {
    const minimum = { amount: 300, currency: 'CHF' };
    expect(reachesMinTip({ amount: 1, currency: 'GBP' }, minimum, RATES)).toBe(true);
    expect(reachesMinTip({ amount: 1, currency: 'EUR' }, minimum, null)).toBe(true);
    expect(reachesMinTip({ amount: 1, currency: 'XYZ' }, minimum, RATES)).toBe(true);
  });

  it('agrees with itself both ways round', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1_000_000 }), (amount) => {
        const minimum = { amount: 300, currency: 'CHF' };
        const lower = reachesMinTip({ amount, currency: 'USD' }, minimum, RATES);
        const higher = reachesMinTip({ amount: amount + 1, currency: 'USD' }, minimum, RATES);
        // Raising a tip never takes it below the minimum.
        return !lower || higher;
      }),
    );
  });
});

describe('the problems of settings', () => {
  it('names each problem once, in order', () => {
    expect(
      streamAlertSettingsProblems(
        settings({
          minTip: 10,
          seconds: 5 as never,
          paper: 'white',
          position: 'left' as never,
          volume: 101,
        }),
        'CHF',
      ),
    ).toEqual(['min_tip', 'seconds', 'color', 'position', 'volume']);
  });

  it('refuses text that does not read on its surface', () => {
    expect(
      streamAlertSettingsProblems(settings({ paper: '#ffffff', ink: '#cccccc' }), 'CHF'),
    ).toEqual(['contrast']);
    expect(
      streamAlertSettingsProblems(settings({ paper: '#242333', ink: '#fbf7ef' }), 'CHF'),
    ).toEqual([]);
  });

  it('takes colours in any case, and the accent as a colour or the page’s own', () => {
    expect(
      streamAlertSettingsProblems(settings({ paper: '#FBF7EF', accent: '#2C46B8' }), 'CHF'),
    ).toEqual([]);
    expect(streamAlertSettingsProblems(settings({ accent: 'peach' }), 'CHF')).toEqual(['color']);
  });

  it('sets the minimum in the main currency', () => {
    expect(streamAlertSettingsProblems(settings({ minTipCurrency: 'EUR' }), 'CHF')).toEqual([
      'min_tip',
    ]);
    expect(streamAlertSettingsProblems(CHF, 'EUR')).toEqual(['min_tip']);
  });

  it('keeps the volume a whole percentage', () => {
    expect(streamAlertSettingsProblems(settings({ volume: 0 }), 'CHF')).toEqual([]);
    expect(streamAlertSettingsProblems(settings({ volume: -1 }), 'CHF')).toEqual(['volume']);
    expect(streamAlertSettingsProblems(settings({ volume: 50.5 }), 'CHF')).toEqual(['volume']);
  });
});

describe('what raises an alert', () => {
  it('follows the switches', () => {
    expect(raisesAlert(CHF, { kind: 'member' }, RATES)).toBe(true);
    expect(raisesAlert(CHF, { kind: 'purchase', item: 'post' }, RATES)).toBe(false);
    expect(
      raisesAlert(settings({ purchase: true }), { kind: 'purchase', item: 'product' }, RATES),
    ).toBe(true);
    expect(raisesAlert(settings({ member: false }), { kind: 'member' }, RATES)).toBe(false);
  });

  it('compares a tip with the minimum in the currency it was set in', () => {
    const euro = settings({ minTip: 300, minTipCurrency: 'EUR' });
    expect(raisesAlert(euro, { kind: 'tip', amount: 300, currency: 'EUR' }, RATES)).toBe(true);
    // CHF 2.81 = EUR 2.99
    expect(raisesAlert(euro, { kind: 'tip', amount: 281, currency: 'CHF' }, RATES)).toBe(false);
    expect(testAlert('tip', euro, { firstTier: null })).toMatchObject({
      amount: 500,
      currency: 'EUR',
    });
  });

  it('raises a tip from the minimum on, and only with tips on', () => {
    const tip = { kind: 'tip', amount: 300, currency: 'CHF' } as const;
    expect(raisesAlert(CHF, tip, RATES)).toBe(true);
    expect(raisesAlert(CHF, { ...tip, amount: 200 }, RATES)).toBe(false);
    expect(raisesAlert(settings({ tip: false }), tip, RATES)).toBe(false);
  });

  it('knows a membership’s first payment by its start', () => {
    const at = new Date('2026-12-13T10:00:00Z');
    expect(isFirstMembershipPayment({ paidAt: at, startedAt: at })).toBe(true);
    expect(
      isFirstMembershipPayment({ paidAt: new Date('2027-01-13T10:00:00Z'), startedAt: at }),
    ).toBe(false);
    expect(isFirstMembershipPayment({ paidAt: at, startedAt: null })).toBe(false);
  });

  it('needs one trigger on for a test', () => {
    expect(anyTriggerOn(CHF)).toBe(true);
    expect(anyTriggerOn(settings({ member: false, tip: false }))).toBe(false);
  });
});

describe('what an alert shows', () => {
  it('shows a message as text, only when messages are shown', () => {
    expect(shownTipMessage('  Danke!  ', true)).toBe('Danke!');
    expect(shownTipMessage('Danke!', false)).toBeNull();
    expect(shownTipMessage('   ', true)).toBeNull();
    expect(shownTipMessage(null, true)).toBeNull();
  });

  it('tests a trigger as the template does, without a fan behind it', () => {
    const page = { firstTier: 'Unterstützer' };
    expect(testAlert('member', CHF, page)).toEqual({
      kind: 'member',
      tier: 'Unterstützer',
      name: null,
    });
    expect(testAlert('member', CHF, { ...page, firstTier: null })).toEqual({
      kind: 'member',
      tier: null,
      name: null,
    });
    // At least five francs, else the minimum.
    expect(testAlert('tip', CHF, page)).toEqual({
      kind: 'tip',
      amount: 500,
      currency: 'CHF',
      message: null,
      name: null,
    });
    expect(testAlert('tip', settings({ minTip: 2_000 }), page)).toMatchObject({ amount: 2_000 });
    expect(testAlert('purchase', settings({ purchase: true }), page)).toEqual({
      kind: 'purchase',
      name: null,
    });
  });

  it('tests only what is on', () => {
    expect(testAlert('purchase', CHF, { firstTier: null })).toBeNull();
  });
});

describe('the replay', () => {
  it('reaches back the given seconds', () => {
    const now = new Date('2026-12-13T10:00:00Z');
    expect(replaySince(now, 120)).toEqual(new Date('2026-12-13T09:58:00Z'));
    expect(replaySince(now, 0)).toEqual(now);
  });

  it('refuses a replay that is no whole number of seconds', () => {
    const now = new Date();
    expect(() => replaySince(now, -1)).toThrow(RangeError);
    expect(() => replaySince(now, 1.5)).toThrow(RangeError);
  });
});
