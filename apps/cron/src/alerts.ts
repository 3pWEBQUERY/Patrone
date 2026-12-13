import { createHash } from 'node:crypto';
import type { Logger } from 'pino';
import type { AlertConfig } from '@aera/config';
import type { AlertMail, Database, PlatformAlertRow } from '@aera/db';
import {
  alertChanges,
  evaluateAlerts,
  paymentWindows,
  type AlertKind,
  type AlertReading,
  type AlertThresholds,
} from '@aera/domain';
import { platformAlertMail, renderEmail, type Mailer } from '@aera/email';

/**
 * The alarms of the platform (section 28; PRD section 12, «Überwachung»;
 * F-21), checked by the cron job `alerts` every few minutes:
 *
 * 1. Measure: provider events waiting, payment attempts in the window and in
 *    the days before it (`db.monitoring.readings`, numbers only).
 * 2. Decide with the rules of `@aera/domain`: an alarm opens when its
 *    condition holds and none of its kind is open, and resolves as soon as
 *    the condition no longer holds.
 * 3. Log each change: an opening at level error, a resolution at info, so
 *    that the host's log alerts can follow them even without e-mail.
 * 4. With ALERT_EMAILS: send what was not told yet, an e-mail per address,
 *    and note it. A failed send fails the run; the next run sends again.
 *    Resend sends one e-mail per idempotency key only; over SMTP an address
 *    that got it before a later one failed can get it twice.
 *
 * The job sends itself instead of queueing for the worker: an alarm about a
 * stuck worker must not wait behind that worker.
 */

/** Resolutions older than this are not told any more; the alarm is long over. */
export const UNTOLD_RESOLUTION_HOURS = 24;

const HOUR_MS = 60 * 60 * 1000;

export interface AlertCheck {
  readonly db: Database;
  readonly config: AlertConfig;
  /** Null without ALERT_EMAILS; the configuration asks for one with addresses. */
  readonly mailer: Mailer | null;
  readonly logger: Logger;
  readonly now: Date;
}

export interface AlertCheckResult {
  /** The alarms open after the check, in the order of ALERT_KINDS. */
  readonly open: AlertKind[];
  readonly opened: AlertKind[];
  readonly resolved: AlertKind[];
  /** E-mails sent, one per address and message. */
  readonly mailed: number;
}

function thresholdsOf(config: AlertConfig): AlertThresholds {
  return {
    webhookBacklogMinutes: config.webhookBacklogMinutes,
    paymentWindowMinutes: config.paymentWindowMinutes,
    paymentMinAttempts: config.paymentMinAttempts,
    paymentFailureFloorBps: config.paymentFailureFloorBps,
    paymentFailureFactorHundredths: config.paymentFailureFactorHundredths,
    paymentBaselineDays: config.paymentBaselineDays,
  };
}

/** The same key for every attempt to tell one address one thing; no address in it. */
function idempotencyKey(alert: PlatformAlertRow, mail: AlertMail, to: string): string {
  const recipient = createHash('sha256').update(to.toLowerCase()).digest('hex').slice(0, 16);
  return `platform-alert:${alert.id}:${mail}:${recipient}`;
}

async function tell(
  { db, config, mailer, now }: AlertCheck,
  alert: PlatformAlertRow,
  mail: AlertMail,
  reading: AlertReading,
  /** The resolution's time, with mail `resolved`. */
  resolvedAt: Date | null,
): Promise<number> {
  if (mailer === null) throw new Error('ALERT_EMAILS are set but no way to send e-mail');
  for (const to of config.emails) {
    const job = platformAlertMail.parse({
      kind: 'platform_alert',
      to,
      locale: config.locale,
      action: mail,
      openedAt: alert.openedAt.toISOString(),
      resolvedAt: resolvedAt === null ? null : resolvedAt.toISOString(),
      timeZone: config.timeZone,
      reading,
    });
    await mailer.send(to, renderEmail(job), { idempotencyKey: idempotencyKey(alert, mail, to) });
  }
  await db.monitoring.noteMailed(alert.id, mail, now);
  return config.emails.length;
}

export async function checkAlerts(check: AlertCheck): Promise<AlertCheckResult> {
  const { db, config, logger, now } = check;
  const thresholds = thresholdsOf(config);
  const readings = await db.monitoring.readings(now, paymentWindows(now, thresholds));
  const findings = evaluateAlerts(readings, now, thresholds);
  const before = await db.monitoring.openAlerts();
  const { toOpen, toResolve } = alertChanges(findings, new Set(before.map((row) => row.kind)));

  const opened: AlertKind[] = [];
  for (const finding of toOpen) {
    // Null: a check running at the same time opened it first and logs it.
    const row = await db.monitoring.open(finding.kind, now, finding.reading);
    if (row === null) continue;
    opened.push(row.kind);
    logger.error({ alert: row.kind, alertId: row.id, reading: row.openedReading }, 'alert.opened');
  }
  const resolved: AlertKind[] = [];
  for (const finding of toResolve) {
    // At most one is open per kind.
    for (const open of before.filter((row) => row.kind === finding.kind)) {
      // Null: a check running at the same time resolved it first.
      const row = await db.monitoring.resolve(open.id, now, finding.reading);
      if (row === null) continue;
      resolved.push(row.kind);
      logger.info(
        {
          alert: row.kind,
          alertId: row.id,
          openedAt: row.openedAt.toISOString(),
          reading: row.resolvedReading,
        },
        'alert.resolved',
      );
    }
  }

  let mailed = 0;
  if (config.emails.length > 0) {
    const untold = await db.monitoring.untold(
      new Date(now.getTime() - UNTOLD_RESOLUTION_HOURS * HOUR_MS),
    );
    for (const alert of untold) {
      // An alarm that opened and resolved before its opening was told is
      // told both, in order: why it opened, then that it is over.
      if (alert.openedMailedAt === null) {
        mailed += await tell(check, alert, 'opened', alert.openedReading, null);
      }
      // untold() returns a resolved alarm only while its resolution is untold.
      const { resolvedAt, resolvedReading } = alert;
      if (resolvedAt !== null && resolvedReading !== null) {
        mailed += await tell(check, alert, 'resolved', resolvedReading, resolvedAt);
      }
    }
  }

  const open = new Set((await db.monitoring.openAlerts()).map((row) => row.kind));
  return {
    open: findings.map((finding) => finding.kind).filter((kind) => open.has(kind)),
    opened,
    resolved,
    mailed,
  };
}
