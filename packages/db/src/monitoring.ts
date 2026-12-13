import {
  type AlertKind,
  type AlertReading,
  type AlertReadings,
  type PaymentAttempts,
  type TimeWindow,
} from '@aera/domain';
import { Prisma, type PrismaClient } from './generated/prisma/client.js';

/**
 * Monitoring of the platform (section 28; PRD section 12, «Überwachung»;
 * F-21): what the cron job `alerts` measures and the alarms it keeps.
 *
 * - The readings count across creators and return numbers only: how many
 *   provider events wait and since when, and how many payments were tried
 *   and failed in a window. No row of a creator leaves this module, which
 *   is why it needs no platform access with an audit entry every five
 *   minutes (like the counts of the recommendation in src/fans.ts).
 * - Attempts are paid and failed orders and paid and failed renewals of
 *   memberships. A failed order counts when it last changed (its status is
 *   final then); a failed renewal when it first failed. An expired order is
 *   a checkout given up and does not count.
 * - Alarms are platform rows (`platform_alerts`): at most one open per kind,
 *   resolved once, never deleted (migration 20261213160000_alarme). The
 *   times of the e-mails are noted after they went out, so that the next
 *   check sends again what failed.
 */

export interface PlatformAlertRow {
  readonly id: string;
  readonly kind: AlertKind;
  readonly openedAt: Date;
  readonly openedReading: AlertReading;
  readonly openedMailedAt: Date | null;
  readonly resolvedAt: Date | null;
  readonly resolvedReading: AlertReading | null;
  readonly resolvedMailedAt: Date | null;
}

export type AlertMail = 'opened' | 'resolved';

export interface Monitoring {
  /** What a check measures, for the window and the days before it. */
  readings(
    now: Date,
    windows: { readonly window: TimeWindow; readonly baseline: TimeWindow },
  ): Promise<AlertReadings>;
  /** The open alarms, at most one per kind. */
  openAlerts(): Promise<PlatformAlertRow[]>;
  /**
   * Alarms whose e-mail did not go out: open ones whose opening was not
   * told, and those resolved since `resolvedSince` whose resolution was not.
   */
  untold(resolvedSince: Date): Promise<PlatformAlertRow[]>;
  /** Opens an alarm; null when another check opened one of this kind first. */
  open(kind: AlertKind, at: Date, reading: AlertReading): Promise<PlatformAlertRow | null>;
  /** Resolves an open alarm; null when it was resolved already. */
  resolve(id: string, at: Date, reading: AlertReading): Promise<PlatformAlertRow | null>;
  /** Notes that the e-mail about the opening or the resolution went out; false when noted already. */
  noteMailed(id: string, mail: AlertMail, at: Date): Promise<boolean>;
}

export class MonitoringError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MonitoringError';
  }
}

const ALERT_SELECT = {
  id: true,
  kind: true,
  openedAt: true,
  openedReading: true,
  openedMailedAt: true,
  resolvedAt: true,
  resolvedReading: true,
  resolvedMailedAt: true,
} as const;

type AlertRecord = Prisma.PlatformAlertGetPayload<{ select: typeof ALERT_SELECT }>;

function readingOf(value: Prisma.JsonValue, kind: AlertKind): AlertReading {
  // The database checks that a reading is an object naming the alarm's kind.
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    (value as { kind?: unknown }).kind !== kind
  ) {
    throw new MonitoringError(`the reading of an alarm of kind ${kind} is not one`);
  }
  return value as unknown as AlertReading;
}

function rowOf(record: AlertRecord): PlatformAlertRow {
  // The database enum platform_alert_kind and ALERT_KINDS name the same
  // kinds: this assignment stops compiling when one gains a kind alone.
  const kind: AlertKind = record.kind;
  return {
    id: record.id,
    kind,
    openedAt: record.openedAt,
    openedReading: readingOf(record.openedReading, kind),
    openedMailedAt: record.openedMailedAt,
    resolvedAt: record.resolvedAt,
    resolvedReading:
      record.resolvedReading === null ? null : readingOf(record.resolvedReading, kind),
    resolvedMailedAt: record.resolvedMailedAt,
  };
}

const json = (reading: AlertReading) => reading as unknown as Prisma.InputJsonObject;

const within = (window: TimeWindow) => ({ gte: window.from, lt: window.to });

async function paymentAttempts(client: PrismaClient, window: TimeWindow): Promise<PaymentAttempts> {
  const [paidOrders, failedOrders, paidRenewals, failedRenewals] = await Promise.all([
    client.order.count({ where: { status: 'paid', paidAt: within(window) } }),
    client.order.count({ where: { status: 'failed', updatedAt: within(window) } }),
    client.subscriptionPayment.count({ where: { paidAt: within(window) } }),
    client.paymentRecovery.count({ where: { firstFailedAt: within(window) } }),
  ]);
  const failures = failedOrders + failedRenewals;
  return { attempts: paidOrders + paidRenewals + failures, failures };
}

export function createMonitoring(client: PrismaClient): Monitoring {
  return {
    async readings(now, windows) {
      if (windows.window.to.getTime() > now.getTime()) {
        throw new MonitoringError('the window of a check ends at the latest now');
      }
      const waitingWhere: Prisma.StripeEventWhereInput = { status: { in: ['received', 'failed'] } };
      const [waiting, oldest, window, baseline] = await Promise.all([
        client.stripeEvent.count({ where: waitingWhere }),
        client.stripeEvent.findFirst({
          where: waitingWhere,
          orderBy: { receivedAt: 'asc' },
          select: { receivedAt: true },
        }),
        paymentAttempts(client, windows.window),
        paymentAttempts(client, windows.baseline),
      ]);
      return {
        webhooks: { waiting, oldestReceivedAt: oldest?.receivedAt ?? null },
        payments: { window, baseline },
      };
    },

    async openAlerts() {
      const records = await client.platformAlert.findMany({
        where: { resolvedAt: null },
        orderBy: { openedAt: 'asc' },
        select: ALERT_SELECT,
      });
      return records.map(rowOf);
    },

    async untold(resolvedSince) {
      const records = await client.platformAlert.findMany({
        where: {
          OR: [
            { resolvedAt: null, openedMailedAt: null },
            { resolvedAt: { gte: resolvedSince }, resolvedMailedAt: null },
          ],
        },
        orderBy: { openedAt: 'asc' },
        select: ALERT_SELECT,
      });
      return records.map(rowOf);
    },

    async open(kind, at, reading) {
      if (reading.kind !== kind) throw new MonitoringError('the reading names another alarm');
      try {
        const record = await client.platformAlert.create({
          data: { kind, openedAt: at, openedReading: json(reading) },
          select: ALERT_SELECT,
        });
        return rowOf(record);
      } catch (error) {
        // platform_alerts_one_open: another check opened this alarm first.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          return null;
        }
        throw error;
      }
    },

    async resolve(id, at, reading) {
      return client.$transaction(async (tx) => {
        const current = await tx.platformAlert.findUnique({ where: { id }, select: ALERT_SELECT });
        if (current === null) throw new MonitoringError(`no alarm ${id}`);
        if (reading.kind !== current.kind) {
          throw new MonitoringError('the reading names another alarm');
        }
        const { count } = await tx.platformAlert.updateMany({
          where: { id, resolvedAt: null },
          data: { resolvedAt: at, resolvedReading: json(reading) },
        });
        if (count === 0) return null;
        return rowOf(
          await tx.platformAlert.findUniqueOrThrow({ where: { id }, select: ALERT_SELECT }),
        );
      });
    },

    async noteMailed(id, mail, at) {
      const { count } = await client.platformAlert.updateMany({
        where:
          mail === 'opened'
            ? { id, openedMailedAt: null }
            : { id, resolvedAt: { not: null }, resolvedMailedAt: null },
        data: mail === 'opened' ? { openedMailedAt: at } : { resolvedMailedAt: at },
      });
      return count === 1;
    },
  };
}
