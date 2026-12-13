/**
 * Alarms of the platform (section 28; PRD section 12, «Überwachung»; F-21).
 *
 * - Webhook backlog: the oldest provider event not yet processed has waited
 *   longer than the threshold. Events stay `received` or `failed` while the
 *   worker has not finished them; a stuck worker or queue shows up here.
 * - Rising rate of failed payments: in the last window, failures divided by
 *   attempts reach a floor and a multiple of the rate of the days before,
 *   with enough attempts for the rate to mean something.
 *
 * Attempts are paid and failed orders and paid and failed renewals of
 * memberships; an expired order is a checkout given up, not a failure.
 * Every threshold is configuration (F-21 proposes the starting values).
 *
 * An alarm opens when its condition holds at a check and resolves at the
 * first check where it no longer holds.
 */

export const ALERT_KINDS = ['webhook_backlog', 'payment_failures'] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

export function isAlertKind(value: string): value is AlertKind {
  return (ALERT_KINDS as readonly string[]).includes(value);
}

export interface AlertThresholds {
  /** The oldest unprocessed event may wait this long before the alarm. */
  readonly webhookBacklogMinutes: number;
  /** The window the rate of failed payments is measured over. */
  readonly paymentWindowMinutes: number;
  /** Fewer attempts in the window raise no alarm. */
  readonly paymentMinAttempts: number;
  /** The rate must reach this, in basis points (1000 = 10 %). */
  readonly paymentFailureFloorBps: number;
  /** …and this multiple of the rate before, in hundredths (200 = twice). */
  readonly paymentFailureFactorHundredths: number;
  /** The days before the window that give the usual rate. */
  readonly paymentBaselineDays: number;
}

/** Events the worker has not finished: how many, and since when. */
export interface WebhookBacklog {
  readonly waiting: number;
  /** When the oldest of them arrived; null when none waits. */
  readonly oldestReceivedAt: Date | null;
}

export interface PaymentAttempts {
  readonly attempts: number;
  readonly failures: number;
}

export interface TimeWindow {
  /** Inclusive. */
  readonly from: Date;
  /** Exclusive. */
  readonly to: Date;
}

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

export class AlertRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AlertRuleError';
  }
}

function assertCount(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new AlertRuleError(`${name} must be a whole number of at least 0`);
  }
}

function assertAttempts(value: PaymentAttempts, name: string): void {
  assertCount(value.attempts, `${name}.attempts`);
  assertCount(value.failures, `${name}.failures`);
  if (value.failures > value.attempts) {
    throw new AlertRuleError(`${name}: more failures than attempts`);
  }
}

/** Throws unless every threshold is a positive whole number (the floor at most 100 %). */
export function assertAlertThresholds(thresholds: AlertThresholds): void {
  for (const [name, value] of Object.entries(thresholds)) {
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new AlertRuleError(`${name} must be a whole number of at least 1`);
    }
  }
  if (thresholds.paymentFailureFloorBps > 10_000) {
    throw new AlertRuleError('paymentFailureFloorBps must be at most 10000');
  }
  if (thresholds.paymentFailureFactorHundredths < 100) {
    throw new AlertRuleError('paymentFailureFactorHundredths must be at least 100');
  }
}

/** The window of the rate and, right before it, the days of the usual rate. */
export function paymentWindows(
  now: Date,
  thresholds: AlertThresholds,
): { readonly window: TimeWindow; readonly baseline: TimeWindow } {
  const windowFrom = new Date(now.getTime() - thresholds.paymentWindowMinutes * MINUTE_MS);
  return {
    window: { from: windowFrom, to: now },
    baseline: {
      from: new Date(windowFrom.getTime() - thresholds.paymentBaselineDays * DAY_MS),
      to: windowFrom,
    },
  };
}

/** How long the oldest unprocessed event has waited, in whole minutes; null when none waits. */
export function backlogMinutesOf(backlog: WebhookBacklog, now: Date): number | null {
  assertCount(backlog.waiting, 'waiting');
  if (backlog.oldestReceivedAt === null || backlog.waiting === 0) return null;
  return Math.max(0, Math.floor((now.getTime() - backlog.oldestReceivedAt.getTime()) / MINUTE_MS));
}

/** Whether the oldest unprocessed event has waited longer than the threshold. */
export function webhookBacklogFires(
  backlog: WebhookBacklog,
  now: Date,
  thresholds: AlertThresholds,
): boolean {
  assertCount(backlog.waiting, 'waiting');
  if (backlog.oldestReceivedAt === null || backlog.waiting === 0) return false;
  return (
    now.getTime() - backlog.oldestReceivedAt.getTime() >
    thresholds.webhookBacklogMinutes * MINUTE_MS
  );
}

/**
 * Whether the rate of failed payments in the window is high and rising:
 * enough attempts, at least the floor, and at least the factor times the
 * rate before. Without attempts before, the usual rate counts as 0.
 * Compared in whole numbers, without division.
 */
export function paymentFailuresFire(
  window: PaymentAttempts,
  baseline: PaymentAttempts,
  thresholds: AlertThresholds,
): boolean {
  assertAttempts(window, 'window');
  assertAttempts(baseline, 'baseline');
  if (window.attempts < thresholds.paymentMinAttempts) return false;
  if (window.failures * 10_000 < thresholds.paymentFailureFloorBps * window.attempts) return false;
  // window.failures / window.attempts >= factor × baseline.failures / baseline.attempts
  return (
    BigInt(window.failures) * BigInt(baseline.attempts) * 100n >=
    BigInt(thresholds.paymentFailureFactorHundredths) *
      BigInt(baseline.failures) *
      BigInt(window.attempts)
  );
}

/** A rate in basis points, rounded down; null without attempts. */
export function failureRateBps(attempts: PaymentAttempts): number | null {
  assertAttempts(attempts, 'attempts');
  if (attempts.attempts === 0) return null;
  return Math.floor((attempts.failures * 10_000) / attempts.attempts);
}

/** What one check measured. */
export interface AlertReadings {
  readonly webhooks: WebhookBacklog;
  readonly payments: {
    readonly window: PaymentAttempts;
    readonly baseline: PaymentAttempts;
  };
}

/** What an alarm keeps of the reading that opened or resolved it; numbers only. */
export type AlertReading =
  | {
      readonly kind: 'webhook_backlog';
      readonly waiting: number;
      /** Null when none waits. */
      readonly oldestMinutes: number | null;
      readonly thresholdMinutes: number;
    }
  | {
      readonly kind: 'payment_failures';
      readonly windowMinutes: number;
      readonly attempts: number;
      readonly failures: number;
      /** Null without attempts. */
      readonly rateBps: number | null;
      readonly baselineDays: number;
      readonly baselineAttempts: number;
      readonly baselineFailures: number;
      readonly baselineRateBps: number | null;
    };

export interface AlertFinding {
  readonly kind: AlertKind;
  readonly fires: boolean;
  readonly reading: AlertReading;
}

/** Every alarm with whether its condition holds, in the order of `ALERT_KINDS`. */
export function evaluateAlerts(
  readings: AlertReadings,
  now: Date,
  thresholds: AlertThresholds,
): AlertFinding[] {
  assertAlertThresholds(thresholds);
  const { window, baseline } = readings.payments;
  return [
    {
      kind: 'webhook_backlog',
      fires: webhookBacklogFires(readings.webhooks, now, thresholds),
      reading: {
        kind: 'webhook_backlog',
        waiting: readings.webhooks.waiting,
        oldestMinutes: backlogMinutesOf(readings.webhooks, now),
        thresholdMinutes: thresholds.webhookBacklogMinutes,
      },
    },
    {
      kind: 'payment_failures',
      fires: paymentFailuresFire(window, baseline, thresholds),
      reading: {
        kind: 'payment_failures',
        windowMinutes: thresholds.paymentWindowMinutes,
        attempts: window.attempts,
        failures: window.failures,
        rateBps: failureRateBps(window),
        baselineDays: thresholds.paymentBaselineDays,
        baselineAttempts: baseline.attempts,
        baselineFailures: baseline.failures,
        baselineRateBps: failureRateBps(baseline),
      },
    },
  ];
}

/** Which alarms to open and which to resolve, given those open now. */
export function alertChanges(
  findings: readonly AlertFinding[],
  open: ReadonlySet<AlertKind>,
): { readonly toOpen: AlertFinding[]; readonly toResolve: AlertFinding[] } {
  return {
    toOpen: findings.filter((finding) => finding.fires && !open.has(finding.kind)),
    toResolve: findings.filter((finding) => !finding.fires && open.has(finding.kind)),
  };
}
