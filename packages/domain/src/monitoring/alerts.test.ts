import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  ALERT_KINDS,
  alertChanges,
  AlertRuleError,
  assertAlertThresholds,
  backlogMinutesOf,
  evaluateAlerts,
  failureRateBps,
  isAlertKind,
  paymentFailuresFire,
  paymentWindows,
  webhookBacklogFires,
  type AlertKind,
  type AlertThresholds,
  type PaymentAttempts,
} from './alerts';

// The starting values F-21 proposes.
const THRESHOLDS: AlertThresholds = {
  webhookBacklogMinutes: 15,
  paymentWindowMinutes: 60,
  paymentMinAttempts: 20,
  paymentFailureFloorBps: 1000,
  paymentFailureFactorHundredths: 200,
  paymentBaselineDays: 7,
};

const NOW = new Date('2026-12-13T12:00:00.000Z');
const MINUTE = 60_000;
const ago = (ms: number) => new Date(NOW.getTime() - ms);

describe('alarm kinds', () => {
  it('knows the two alarms of the PRD', () => {
    expect(ALERT_KINDS).toEqual(['webhook_backlog', 'payment_failures']);
    expect(isAlertKind('webhook_backlog')).toBe(true);
    expect(isAlertKind('disk_full')).toBe(false);
  });
});

describe('thresholds', () => {
  it('accepts the starting values of F-21', () => {
    expect(() => assertAlertThresholds(THRESHOLDS)).not.toThrow();
  });

  it.each([
    [{ webhookBacklogMinutes: 0 }, /webhookBacklogMinutes/],
    [{ paymentMinAttempts: 1.5 }, /paymentMinAttempts/],
    [{ paymentBaselineDays: -1 }, /paymentBaselineDays/],
    [{ paymentFailureFloorBps: 10_001 }, /at most 10000/],
    [{ paymentFailureFactorHundredths: 99 }, /at least 100/],
  ])('refuses %o', (change, message) => {
    expect(() => assertAlertThresholds({ ...THRESHOLDS, ...change })).toThrow(message);
  });
});

describe('webhook backlog', () => {
  it('fires only once the oldest event waited longer than the threshold', () => {
    const at = (ms: number) => ({ waiting: 3, oldestReceivedAt: ago(ms) });
    expect(webhookBacklogFires(at(15 * MINUTE), NOW, THRESHOLDS)).toBe(false);
    expect(webhookBacklogFires(at(15 * MINUTE + 1), NOW, THRESHOLDS)).toBe(true);
    expect(backlogMinutesOf(at(15 * MINUTE + 59_999), NOW)).toBe(15);
  });

  it('is quiet when nothing waits', () => {
    const none = { waiting: 0, oldestReceivedAt: null };
    expect(webhookBacklogFires(none, NOW, THRESHOLDS)).toBe(false);
    expect(backlogMinutesOf(none, NOW)).toBeNull();
  });

  it('counts an event from a clock ahead as just arrived', () => {
    expect(
      backlogMinutesOf({ waiting: 1, oldestReceivedAt: new Date(NOW.getTime() + MINUTE) }, NOW),
    ).toBe(0);
  });

  it('refuses a count that is no whole number', () => {
    expect(() =>
      webhookBacklogFires({ waiting: -1, oldestReceivedAt: null }, NOW, THRESHOLDS),
    ).toThrow(AlertRuleError);
  });
});

describe('rate of failed payments', () => {
  const fires = (window: PaymentAttempts, baseline: PaymentAttempts) =>
    paymentFailuresFire(window, baseline, THRESHOLDS);

  it('needs enough attempts', () => {
    expect(fires({ attempts: 19, failures: 19 }, { attempts: 0, failures: 0 })).toBe(false);
    expect(fires({ attempts: 20, failures: 20 }, { attempts: 0, failures: 0 })).toBe(true);
  });

  it('needs the floor of 10 %', () => {
    expect(fires({ attempts: 100, failures: 9 }, { attempts: 1000, failures: 0 })).toBe(false);
    expect(fires({ attempts: 100, failures: 10 }, { attempts: 1000, failures: 0 })).toBe(true);
  });

  it('needs twice the usual rate', () => {
    // Usual rate 8 %: 15 % is not twice that, 16 % is.
    const usual = { attempts: 1000, failures: 80 };
    expect(fires({ attempts: 100, failures: 15 }, usual)).toBe(false);
    expect(fires({ attempts: 100, failures: 16 }, usual)).toBe(true);
  });

  it('counts no attempts before as a usual rate of 0', () => {
    expect(fires({ attempts: 40, failures: 4 }, { attempts: 0, failures: 0 })).toBe(true);
  });

  it('refuses more failures than attempts', () => {
    expect(() => fires({ attempts: 1, failures: 2 }, { attempts: 0, failures: 0 })).toThrow(
      /more failures than attempts/,
    );
    expect(() => fires({ attempts: 1, failures: 0 }, { attempts: 0, failures: 1 })).toThrow(
      /baseline/,
    );
  });

  it('agrees with the rule written as fractions', () => {
    const attempts = fc
      .tuple(fc.integer({ min: 0, max: 5000 }), fc.integer({ min: 0, max: 5000 }))
      .map(([a, b]) => ({ attempts: Math.max(a, b), failures: Math.min(a, b) }));
    const thresholds = fc.record({
      webhookBacklogMinutes: fc.constant(15),
      paymentWindowMinutes: fc.constant(60),
      paymentMinAttempts: fc.integer({ min: 1, max: 100 }),
      paymentFailureFloorBps: fc.integer({ min: 1, max: 10_000 }),
      paymentFailureFactorHundredths: fc.integer({ min: 100, max: 1000 }),
      paymentBaselineDays: fc.constant(7),
    });
    fc.assert(
      fc.property(attempts, attempts, thresholds, (window, baseline, t) => {
        // Rates as exact fractions: a/b compared with c/d through a·d and c·b.
        const rate = { n: window.failures, d: window.attempts };
        const usual =
          baseline.attempts === 0 ? { n: 0, d: 1 } : { n: baseline.failures, d: baseline.attempts };
        const atLeast = (a: { n: number; d: number }, b: { n: number; d: number }) =>
          a.n * b.d >= b.n * a.d;
        const expected =
          window.attempts >= t.paymentMinAttempts &&
          atLeast(rate, { n: t.paymentFailureFloorBps, d: 10_000 }) &&
          atLeast(rate, { n: t.paymentFailureFactorHundredths * usual.n, d: 100 * usual.d });
        expect(paymentFailuresFire(window, baseline, t)).toBe(expected);
      }),
    );
  });

  it('gives the rate in basis points, rounded down', () => {
    expect(failureRateBps({ attempts: 3, failures: 1 })).toBe(3333);
    expect(failureRateBps({ attempts: 0, failures: 0 })).toBeNull();
  });
});

describe('windows', () => {
  it('puts the days of the usual rate right before the window', () => {
    const { window, baseline } = paymentWindows(NOW, THRESHOLDS);
    expect(window).toEqual({ from: ago(60 * MINUTE), to: NOW });
    expect(baseline).toEqual({ from: ago(60 * MINUTE + 7 * 24 * 60 * MINUTE), to: window.from });
  });
});

describe('evaluating a check', () => {
  it('keeps numbers only, for the alarm and its e-mail', () => {
    const findings = evaluateAlerts(
      {
        webhooks: { waiting: 4, oldestReceivedAt: ago(42 * MINUTE) },
        payments: {
          window: { attempts: 50, failures: 10 },
          baseline: { attempts: 2000, failures: 60 },
        },
      },
      NOW,
      THRESHOLDS,
    );
    expect(findings).toEqual([
      {
        kind: 'webhook_backlog',
        fires: true,
        reading: { kind: 'webhook_backlog', waiting: 4, oldestMinutes: 42, thresholdMinutes: 15 },
      },
      {
        kind: 'payment_failures',
        fires: true,
        reading: {
          kind: 'payment_failures',
          windowMinutes: 60,
          attempts: 50,
          failures: 10,
          rateBps: 2000,
          baselineDays: 7,
          baselineAttempts: 2000,
          baselineFailures: 60,
          baselineRateBps: 300,
        },
      },
    ]);
  });

  it('checks the thresholds first', () => {
    expect(() =>
      evaluateAlerts(
        {
          webhooks: { waiting: 0, oldestReceivedAt: null },
          payments: {
            window: { attempts: 0, failures: 0 },
            baseline: { attempts: 0, failures: 0 },
          },
        },
        NOW,
        { ...THRESHOLDS, paymentWindowMinutes: 0 },
      ),
    ).toThrow(/paymentWindowMinutes/);
  });
});

describe('opening and resolving', () => {
  it('opens what fires and is not open, and resolves what is open and quiet', () => {
    const kinds = fc.subarray([...ALERT_KINDS]);
    fc.assert(
      fc.property(kinds, kinds, (firing, openList) => {
        const open = new Set<AlertKind>(openList);
        const findings = ALERT_KINDS.map((kind) => ({
          kind,
          fires: firing.includes(kind),
          reading: {
            kind: 'webhook_backlog' as const,
            waiting: 0,
            oldestMinutes: null,
            thresholdMinutes: 15,
          },
        }));
        const { toOpen, toResolve } = alertChanges(findings, open);
        for (const finding of toOpen) expect(open.has(finding.kind)).toBe(false);
        for (const finding of toResolve) expect(open.has(finding.kind)).toBe(true);
        // After the changes exactly the firing alarms are open.
        const after = new Set(open);
        for (const finding of toOpen) after.add(finding.kind);
        for (const finding of toResolve) after.delete(finding.kind);
        expect([...after].sort()).toEqual([...firing].sort());
      }),
    );
  });
});
