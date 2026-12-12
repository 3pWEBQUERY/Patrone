/**
 * Rules of payment recovery (section 21; PRD B-1, criterion 5; F-66): a
 * renewal of a membership failed, the provider tries again, the member gets
 * a link to give a new payment method, and after the grace period Aera ends
 * the membership.
 *
 * One recovery belongs to one failed invoice. Its deadline counts from the
 * first failure and is stored with it, so that a later change of the grace
 * period does not move the deadline of a recovery that is already open.
 */

const DAY_MS = 86_400_000;

// ── Status ────────────────────────────────────────────────────────────

/**
 * - `open`: the invoice is unpaid; the provider retries, the member can pay.
 * - `recovered`: the invoice was paid after all.
 * - `lost`: the invoice will not be paid; the membership ended or was
 *   cancelled.
 */
export const RECOVERY_STATUSES = ['open', 'recovered', 'lost'] as const;
export type RecoveryStatus = (typeof RECOVERY_STATUSES)[number];

export function isRecoveryStatus(value: string): value is RecoveryStatus {
  return (RECOVERY_STATUSES as readonly string[]).includes(value);
}

/**
 * Why a recovery was lost:
 * - `deadline`: the grace period ran out; Aera ended the membership (F-66,
 *   point 3).
 * - `canceled`: the member cancelled during the recovery.
 * - `provider`: the provider gave the invoice up or ended the membership
 *   itself (voided, uncollectible, the subscription deleted).
 */
export const RECOVERY_LOSS_REASONS = ['deadline', 'canceled', 'provider'] as const;
export type RecoveryLossReason = (typeof RECOVERY_LOSS_REASONS)[number];

export function isRecoveryLossReason(value: string): value is RecoveryLossReason {
  return (RECOVERY_LOSS_REASONS as readonly string[]).includes(value);
}

// ── Settings (F-66) ───────────────────────────────────────────────────

/** B-1: 7 days; an example value that the configuration sets (DUNNING_GRACE_DAYS). */
export const DUNNING_GRACE_DAYS_DEFAULT = 7;
/** F-66, point 4: the reminder goes 2 days before the deadline (DUNNING_REMINDER_DAYS). */
export const DUNNING_REMINDER_DAYS_DEFAULT = 2;

/** The reminder must fall inside the grace period, after the first e-mail. */
export function reminderDaysProblem(graceDays: number, reminderDays: number): string | null {
  if (!Number.isInteger(graceDays) || graceDays < 1) return 'The grace period is whole days';
  if (!Number.isInteger(reminderDays) || reminderDays < 1) return 'The reminder is whole days';
  if (reminderDays >= graceDays) return 'The reminder must come before the grace period ends';
  return null;
}

// ── Deadline and access ───────────────────────────────────────────────

/** When the grace period of a recovery ends: `graceDays` after the first failure. */
export function recoveryDeadline(firstFailedAt: Date, graceDays: number): Date {
  if (!Number.isInteger(graceDays) || graceDays < 1) {
    throw new RangeError('The grace period is whole days');
  }
  return new Date(firstFailedAt.getTime() + graceDays * DAY_MS);
}

/**
 * Hours by which the period an invoice bills may start after the paid time
 * and still continue it. The provider bills the next period from the end of
 * the last one to the second; the slack only absorbs rounding.
 */
export const CONTINUATION_SLACK_HOURS = 1;

/**
 * Whether a failed invoice bills the period right after the paid time, so
 * that the member keeps access during the grace period (B-1). The first
 * invoice after a pause bills from the end of the pause: the member had no
 * access in between, and gets none during the recovery (F-60, point 3).
 */
export function continuesPaidTime(periodStart: Date, paidThrough: Date | null): boolean {
  if (paidThrough === null) return false;
  return periodStart.getTime() <= paidThrough.getTime() + CONTINUATION_SLACK_HOURS * 3_600_000;
}

/** What a membership's access needs to know about its open recovery. */
export interface RecoveryAccessFacts {
  readonly deadline: Date;
  readonly continuesPaidTime: boolean;
}

/**
 * Until when an open recovery keeps the member's access: to the deadline if
 * the failed invoice continues paid time, else not at all (null).
 */
export function recoveryAccessUntil(recovery: RecoveryAccessFacts): Date | null {
  return recovery.continuesPaidTime ? recovery.deadline : null;
}

/** Whether the grace period of an open recovery is over. */
export function recoveryExpired(deadline: Date, now: Date): boolean {
  return now.getTime() >= deadline.getTime();
}

/**
 * Whole days left until the deadline, as the studio shows them («Noch N
 * Tage»): at least 1 while the recovery is open, so that the last day reads
 * «Noch 1 Tag» and not «Noch 0 Tage».
 */
export function recoveryDaysLeft(deadline: Date, now: Date): number {
  return Math.max(1, Math.ceil((deadline.getTime() - now.getTime()) / DAY_MS));
}

// ── Messages (F-66, point 4) ──────────────────────────────────────────

export interface ReminderFacts {
  readonly status: RecoveryStatus;
  readonly deadline: Date;
  readonly remindedAt: Date | null;
}

/** When the reminder is due: `reminderDays` before the deadline. */
export function reminderAt(deadline: Date, reminderDays: number): Date {
  return new Date(deadline.getTime() - reminderDays * DAY_MS);
}

/** Whether the reminder goes out now: once, while open, in its window before the deadline. */
export function reminderDue(recovery: ReminderFacts, reminderDays: number, now: Date): boolean {
  if (recovery.status !== 'open' || recovery.remindedAt !== null) return false;
  if (recoveryExpired(recovery.deadline, now)) return false;
  return now.getTime() >= reminderAt(recovery.deadline, reminderDays).getTime();
}

// ── Key figure «Gerettete Zahlungen» (section 23 shows it) ────────────

/** The template counts the recoveries of the last 90 days. */
export const RECOVERED_FIGURE_DAYS = 90;

/** The start of the window in which recovered payments are counted. */
export function recoveredSince(now: Date): Date {
  return new Date(now.getTime() - RECOVERED_FIGURE_DAYS * DAY_MS);
}
