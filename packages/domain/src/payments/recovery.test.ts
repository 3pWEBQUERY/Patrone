import { describe, expect, it } from 'vitest';
import {
  continuesPaidTime,
  DUNNING_GRACE_DAYS_DEFAULT,
  DUNNING_REMINDER_DAYS_DEFAULT,
  isRecoveryLossReason,
  isRecoveryStatus,
  RECOVERED_FIGURE_DAYS,
  recoveredSince,
  RECOVERY_LOSS_REASONS,
  RECOVERY_STATUSES,
  recoveryAccessUntil,
  recoveryDaysLeft,
  recoveryDeadline,
  recoveryExpired,
  reminderAt,
  reminderDaysProblem,
  reminderDue,
} from '../index';

const at = (iso: string) => new Date(iso);
const HOUR = 3_600_000;

describe('statuses', () => {
  it('knows the statuses and reasons of a recovery', () => {
    for (const status of RECOVERY_STATUSES) expect(isRecoveryStatus(status)).toBe(true);
    expect(isRecoveryStatus('failed')).toBe(false);
    for (const reason of RECOVERY_LOSS_REASONS) expect(isRecoveryLossReason(reason)).toBe(true);
    expect(isRecoveryLossReason('expired')).toBe(false);
  });
});

describe('settings', () => {
  it('starts with 7 days of grace and a reminder 2 days before the end (F-66)', () => {
    expect(DUNNING_GRACE_DAYS_DEFAULT).toBe(7);
    expect(DUNNING_REMINDER_DAYS_DEFAULT).toBe(2);
    expect(reminderDaysProblem(7, 2)).toBeNull();
  });

  it('wants the reminder inside the grace period', () => {
    expect(reminderDaysProblem(7, 7)).not.toBeNull();
    expect(reminderDaysProblem(2, 3)).not.toBeNull();
    expect(reminderDaysProblem(7, 0)).not.toBeNull();
    expect(reminderDaysProblem(7, 1.5)).not.toBeNull();
    expect(reminderDaysProblem(0, 1)).not.toBeNull();
    expect(reminderDaysProblem(2, 1)).toBeNull();
  });
});

describe('deadline', () => {
  const failed = at('2026-12-12T09:30:00.000Z');

  it('counts the grace period from the first failure', () => {
    expect(recoveryDeadline(failed, 7)).toEqual(at('2026-12-19T09:30:00.000Z'));
    expect(recoveryDeadline(failed, 1)).toEqual(at('2026-12-13T09:30:00.000Z'));
  });

  it('takes whole days only', () => {
    expect(() => recoveryDeadline(failed, 0)).toThrow(RangeError);
    expect(() => recoveryDeadline(failed, 2.5)).toThrow(RangeError);
  });

  it('is over at the deadline', () => {
    const deadline = recoveryDeadline(failed, 7);
    expect(recoveryExpired(deadline, new Date(deadline.getTime() - 1))).toBe(false);
    expect(recoveryExpired(deadline, deadline)).toBe(true);
  });
});

describe('access during a recovery', () => {
  const paidThrough = at('2026-12-12T09:00:00.000Z');

  it('continues paid time when the invoice bills the next period', () => {
    expect(continuesPaidTime(paidThrough, paidThrough)).toBe(true);
    expect(continuesPaidTime(at('2026-12-01T09:00:00.000Z'), paidThrough)).toBe(true);
    expect(continuesPaidTime(new Date(paidThrough.getTime() + HOUR), paidThrough)).toBe(true);
  });

  it('does not after a pause or without paid time', () => {
    // Billing starts again two months after the paid time ended (F-60).
    expect(continuesPaidTime(at('2027-02-12T09:00:00.000Z'), paidThrough)).toBe(false);
    expect(continuesPaidTime(new Date(paidThrough.getTime() + HOUR + 1), paidThrough)).toBe(false);
    expect(continuesPaidTime(paidThrough, null)).toBe(false);
  });

  it('keeps access to the deadline only for continued paid time', () => {
    const deadline = at('2026-12-19T09:00:00.000Z');
    expect(recoveryAccessUntil({ deadline, continuesPaidTime: true })).toEqual(deadline);
    expect(recoveryAccessUntil({ deadline, continuesPaidTime: false })).toBeNull();
  });
});

describe('days left, as the studio shows them', () => {
  const deadline = at('2026-12-19T09:00:00.000Z');

  it('counts whole days up to the deadline', () => {
    expect(recoveryDaysLeft(deadline, at('2026-12-12T09:00:00.000Z'))).toBe(7);
    expect(recoveryDaysLeft(deadline, at('2026-12-12T10:00:00.000Z'))).toBe(7);
    expect(recoveryDaysLeft(deadline, at('2026-12-13T09:00:00.000Z'))).toBe(6);
    expect(recoveryDaysLeft(deadline, at('2026-12-18T09:00:00.001Z'))).toBe(1);
  });

  it('never says less than one day', () => {
    expect(recoveryDaysLeft(deadline, deadline)).toBe(1);
    expect(recoveryDaysLeft(deadline, at('2026-12-20T09:00:00.000Z'))).toBe(1);
  });
});

describe('reminder', () => {
  const deadline = at('2026-12-19T09:00:00.000Z');
  const open = { status: 'open' as const, deadline, remindedAt: null };

  it('is due two days before the deadline', () => {
    expect(reminderAt(deadline, 2)).toEqual(at('2026-12-17T09:00:00.000Z'));
    expect(reminderDue(open, 2, at('2026-12-17T08:59:59.999Z'))).toBe(false);
    expect(reminderDue(open, 2, at('2026-12-17T09:00:00.000Z'))).toBe(true);
    expect(reminderDue(open, 2, at('2026-12-19T08:59:59.999Z'))).toBe(true);
  });

  it('goes once, only while open and before the end', () => {
    const now = at('2026-12-18T09:00:00.000Z');
    expect(reminderDue({ ...open, remindedAt: now }, 2, now)).toBe(false);
    expect(reminderDue({ ...open, status: 'recovered' }, 2, now)).toBe(false);
    expect(reminderDue({ ...open, status: 'lost' }, 2, now)).toBe(false);
    expect(reminderDue(open, 2, deadline)).toBe(false);
  });
});

describe('key figure', () => {
  it('counts the last 90 days', () => {
    expect(RECOVERED_FIGURE_DAYS).toBe(90);
    expect(recoveredSince(at('2026-12-12T00:00:00.000Z'))).toEqual(at('2026-09-13T00:00:00.000Z'));
  });
});
