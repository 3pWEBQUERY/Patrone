import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pino } from 'pino';
import { loadCronConfig, type AlertConfig } from '@aera/config';
import {
  attachCheckoutSession,
  createPrismaClient,
  databaseFromClient,
  endOrder,
  openOrder,
  type Database,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import type { Mailer, RenderedEmail, SendOptions } from '@aera/email';
import type { Storage } from '@aera/storage';
import { checkAlerts, UNTOLD_RESOLUTION_HOURS } from '../src/alerts.js';
import { EXIT, runCli } from '../src/cli.js';

/**
 * The cron job `alerts` (section 28, F-21) against a database of its own per
 * test: alarms open and resolve with the readings, are logged, and are told
 * once per address; a failed send is told again by the next run.
 */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
beforeEach(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 2 });
  db = databaseFromClient(client);
});
afterEach(async () => {
  await client.$disconnect();
  await testDb.drop();
});

const ADDRESSES = ['betrieb@example.test', 'zweite@example.test'];

function alertConfig(overrides: Partial<AlertConfig> = {}): AlertConfig {
  return {
    ...loadCronConfig({ ...process.env, DATABASE_URL: 'postgresql://x@localhost/x' }).alerts,
    emails: ADDRESSES,
    ...overrides,
  };
}

interface Sent {
  readonly to: string;
  readonly email: RenderedEmail;
  readonly options: SendOptions | undefined;
}

/** Catches the e-mails; `failAt` makes that send (counted from 0) fail. */
function fakeMailer(failAt: number | null = null) {
  const sent: Sent[] = [];
  let attempts = 0;
  let closed = 0;
  const mailer: Mailer = {
    async send(to, email, options) {
      if (attempts++ === failAt) throw new Error('smtp unreachable');
      sent.push({ to, email, options });
      return { messageId: `m${sent.length}` };
    },
    close: () => void closed++,
  };
  return { mailer, sent, closed: () => closed };
}

function logged() {
  const lines: Record<string, unknown>[] = [];
  const logger = pino(
    { level: 'info' },
    { write: (line: string) => void lines.push(JSON.parse(line)) },
  );
  return { logger, lines };
}

let sequence = 0;
async function waitingEvent(): Promise<string> {
  const id = `evt_test_${(sequence++).toString(36)}_${Date.now().toString(36)}`;
  await db.payments.recordEvent({
    id,
    type: 'account.updated',
    livemode: false,
    accountId: null,
    relatedObject: null,
    occurredAt: new Date(),
  });
  return id;
}

/** The event's receivedAt comes from the database clock; checks run from it. */
async function receivedAt(id: string): Promise<Date> {
  const row = await db.payments.event(id);
  if (row === null) throw new Error(`no event ${id}`);
  return row.receivedAt;
}

const after = (at: Date, ms: number) => new Date(at.getTime() + ms);

describe('alerts', () => {
  it('leaves a quiet platform alone', async () => {
    const { mailer, sent } = fakeMailer();
    const { logger, lines } = logged();
    const result = await checkAlerts({
      db,
      config: alertConfig(),
      mailer,
      logger,
      now: new Date(),
    });
    expect(result).toEqual({ open: [], opened: [], resolved: [], mailed: 0 });
    expect(sent).toEqual([]);
    expect(lines).toEqual([]);
  });

  it('opens an alarm on waiting provider events, tells each address once and resolves it', async () => {
    const event = await waitingEvent();
    const received = await receivedAt(event);
    const { mailer, sent } = fakeMailer();
    const { logger, lines } = logged();
    const config = alertConfig();

    // Within the threshold: nothing yet.
    expect(
      await checkAlerts({ db, config, mailer, logger, now: after(received, 15 * MINUTE) }),
    ).toMatchObject({ open: [], opened: [] });

    const openedAt = after(received, 20 * MINUTE);
    const opened = await checkAlerts({ db, config, mailer, logger, now: openedAt });
    expect(opened).toEqual({
      open: ['webhook_backlog'],
      opened: ['webhook_backlog'],
      resolved: [],
      mailed: 2,
    });
    expect(lines).toEqual([
      expect.objectContaining({
        level: 50,
        msg: 'alert.opened',
        alert: 'webhook_backlog',
        reading: { kind: 'webhook_backlog', waiting: 1, oldestMinutes: 20, thresholdMinutes: 15 },
      }),
    ]);
    expect(sent.map((mail) => mail.to)).toEqual(ADDRESSES);
    expect(sent[0]?.email.subject).toBe('Alarm: Stripe-Ereignisse warten seit 20 Minuten');
    expect(sent[0]?.email.text).toContain('1 Ereignis von Stripe wartet auf die Verarbeitung');
    const keys = sent.map((mail) => mail.options?.idempotencyKey ?? '');
    expect(new Set(keys).size).toBe(2);
    for (const key of keys) {
      expect(key).toMatch(/^platform-alert:[0-9a-f-]{36}:opened:[0-9a-f]{16}$/);
      expect(key).not.toContain('example');
    }

    // The next check sees the same: nothing new, nothing told twice.
    expect(
      await checkAlerts({ db, config, mailer, logger, now: after(openedAt, 5 * MINUTE) }),
    ).toEqual({ open: ['webhook_backlog'], opened: [], resolved: [], mailed: 0 });
    expect(sent).toHaveLength(2);

    // The worker caught up.
    await db.payments.startEvent(event);
    await db.payments.finishEvent(event, 'processed', after(openedAt, 8 * MINUTE));
    const resolvedAt = after(openedAt, 10 * MINUTE);
    expect(await checkAlerts({ db, config, mailer, logger, now: resolvedAt })).toEqual({
      open: [],
      opened: [],
      resolved: ['webhook_backlog'],
      mailed: 2,
    });
    expect(lines.at(-1)).toMatchObject({
      level: 30,
      msg: 'alert.resolved',
      alert: 'webhook_backlog',
      openedAt: openedAt.toISOString(),
      reading: { kind: 'webhook_backlog', waiting: 0, oldestMinutes: null },
    });
    expect(sent.slice(2).map((mail) => mail.email.subject)).toEqual([
      'Behoben: Der Alarm wegen wartender Stripe-Ereignisse ist geschlossen',
      'Behoben: Der Alarm wegen wartender Stripe-Ereignisse ist geschlossen',
    ]);
    expect(sent[2]?.options?.idempotencyKey).toMatch(/:resolved:/);
    const [row] = await client.platformAlert.findMany();
    expect(row).toMatchObject({
      openedAt,
      openedMailedAt: openedAt,
      resolvedAt,
      resolvedMailedAt: resolvedAt,
    });
  });

  it('fails the run when an e-mail does not go out and tells it with the next run', async () => {
    const event = await waitingEvent();
    const now = after(await receivedAt(event), 30 * MINUTE);
    const { logger } = logged();
    const broken = fakeMailer(1);
    await expect(
      checkAlerts({ db, config: alertConfig(), mailer: broken.mailer, logger, now }),
    ).rejects.toThrow('smtp unreachable');
    expect(broken.sent.map((mail) => mail.to)).toEqual([ADDRESSES[0]]);
    // The alarm is open; its opening is not noted as told.
    expect(await db.monitoring.untold(now)).toHaveLength(1);

    const working = fakeMailer();
    const later = after(now, 5 * MINUTE);
    expect(
      await checkAlerts({ db, config: alertConfig(), mailer: working.mailer, logger, now: later }),
    ).toEqual({ open: ['webhook_backlog'], opened: [], resolved: [], mailed: 2 });
    // The same key again: a service that knows it sends the first address nothing new.
    expect(working.sent[0]?.options?.idempotencyKey).toBe(broken.sent[0]?.options?.idempotencyKey);
    expect(await db.monitoring.untold(later)).toEqual([]);
  });

  it('tells an alarm that opened and resolved unseen both ways, and an old one not at all', async () => {
    const event = await waitingEvent();
    const openedAt = after(await receivedAt(event), 20 * MINUTE);
    const { logger } = logged();
    const silent = alertConfig({ emails: [] });
    // Without addresses the alarms go to the log only.
    await checkAlerts({ db, config: silent, mailer: null, logger, now: openedAt });
    await db.payments.startEvent(event);
    await db.payments.finishEvent(event, 'processed', after(openedAt, MINUTE));
    const resolvedAt = after(openedAt, 5 * MINUTE);
    expect(
      await checkAlerts({ db, config: silent, mailer: null, logger, now: resolvedAt }),
    ).toMatchObject({ resolved: ['webhook_backlog'], mailed: 0 });

    const { mailer, sent } = fakeMailer();
    const result = await checkAlerts({
      db,
      config: alertConfig({ emails: ['betrieb@example.test'] }),
      mailer,
      logger,
      now: after(resolvedAt, 10 * MINUTE),
    });
    expect(result).toEqual({ open: [], opened: [], resolved: [], mailed: 2 });
    expect(sent.map((mail) => mail.email.subject)).toEqual([
      'Alarm: Stripe-Ereignisse warten seit 20 Minuten',
      'Behoben: Der Alarm wegen wartender Stripe-Ereignisse ist geschlossen',
    ]);

    // A second alarm, resolved longer ago than is still worth telling.
    const second = await waitingEvent();
    const reopened = after(await receivedAt(second), HOUR);
    await checkAlerts({ db, config: silent, mailer: null, logger, now: reopened });
    await db.payments.startEvent(second);
    await db.payments.finishEvent(second, 'processed', after(reopened, MINUTE));
    const closed = after(reopened, 2 * MINUTE);
    await checkAlerts({ db, config: silent, mailer: null, logger, now: closed });
    const late = fakeMailer();
    expect(
      await checkAlerts({
        db,
        config: alertConfig(),
        mailer: late.mailer,
        logger,
        now: after(closed, (UNTOLD_RESOLUTION_HOURS + 1) * HOUR),
      }),
    ).toMatchObject({ mailed: 0 });
    expect(late.sent).toEqual([]);
  });

  it('leaves an alarm to a check that opened or resolved it at the same time', async () => {
    const event = await waitingEvent();
    const openedAt = after(await receivedAt(event), 20 * MINUTE);
    const { logger, lines } = logged();
    const config = alertConfig({ emails: [] });
    await checkAlerts({ db, config, mailer: null, logger, now: openedAt });
    // A second check that read the open alarms before the first opened its own.
    const before = await db.monitoring.openAlerts();
    const late: Database = {
      ...db,
      monitoring: { ...db.monitoring, openAlerts: async () => [] },
    };
    expect(
      await checkAlerts({ db: late, config, mailer: null, logger, now: after(openedAt, MINUTE) }),
    ).toEqual({ open: [], opened: [], resolved: [], mailed: 0 });

    await db.payments.startEvent(event);
    await db.payments.finishEvent(event, 'processed', after(openedAt, 2 * MINUTE));
    await checkAlerts({ db, config, mailer: null, logger, now: after(openedAt, 3 * MINUTE) });
    // A check that still saw it open after the first resolved it.
    const stale: Database = {
      ...db,
      monitoring: { ...db.monitoring, openAlerts: async () => before },
    };
    expect(
      await checkAlerts({
        db: stale,
        config,
        mailer: null,
        logger,
        now: after(openedAt, 4 * MINUTE),
      }),
    ).toEqual({ open: ['webhook_backlog'], opened: [], resolved: [], mailed: 0 });
    // Each change is logged once.
    expect(lines.map((line) => line.msg)).toEqual(['alert.opened', 'alert.resolved']);
  });

  it('refuses to keep an alarm untold when the addresses have no way to send', async () => {
    const event = await waitingEvent();
    const { logger } = logged();
    await expect(
      checkAlerts({
        db,
        config: alertConfig(),
        mailer: null,
        logger,
        now: after(await receivedAt(event), 20 * MINUTE),
      }),
    ).rejects.toThrow('no way to send e-mail');
  });

  it('opens an alarm on failed payments, in English when so configured', async () => {
    const creator = await client.creator.create({ data: { slug: `c-${Date.now().toString(36)}` } });
    const fan = await client.user.create({ data: { email: `fan-${Date.now()}@example.test` } });
    const tenant = db.forCreator(creator.id);
    const now = new Date(Date.now() + 2 * MINUTE);
    for (const minutesAgo of [30, 20]) {
      const order = await openOrder(tenant, {
        kind: 'tip',
        amount: 300,
        currency: 'CHF',
        buyer: { kind: 'user', userId: fan.id },
        locale: 'de-CH',
        tipMessage: null,
      });
      await attachCheckoutSession(tenant, order.id, `cs_test_${order.id}`);
      await endOrder(tenant, {
        orderId: order.id,
        status: 'failed',
        at: new Date(now.getTime() - minutesAgo * MINUTE),
      });
    }
    const { mailer, sent } = fakeMailer();
    const { logger, lines } = logged();
    const config = alertConfig({
      emails: ['operations@example.test'],
      locale: 'en',
      timeZone: 'UTC',
      paymentMinAttempts: 2,
    });
    expect(await checkAlerts({ db, config, mailer, logger, now })).toEqual({
      open: ['payment_failures'],
      opened: ['payment_failures'],
      resolved: [],
      mailed: 1,
    });
    expect(lines[0]).toMatchObject({
      msg: 'alert.opened',
      reading: {
        kind: 'payment_failures',
        windowMinutes: 60,
        attempts: 2,
        failures: 2,
        rateBps: 10_000,
        baselineDays: 7,
        baselineAttempts: 0,
        baselineFailures: 0,
        baselineRateBps: null,
      },
    });
    expect(sent[0]?.email.subject).toBe('Alarm: 100% of payments failed');
    expect(sent[0]?.email.text).toContain('In the 7 days before, there were no payments.');
    // With the default of 20 attempts, two failures are no alarm: it resolves.
    expect(
      await checkAlerts({
        db,
        config: { ...config, paymentMinAttempts: 20 },
        mailer,
        logger,
        now: after(now, 5 * MINUTE),
      }),
    ).toMatchObject({ open: [], resolved: ['payment_failures'], mailed: 1 });
  });

  it('runs as a job of aera-cron with the configured mailer', async () => {
    const event = await waitingEvent();
    const now = after(await receivedAt(event), 16 * MINUTE);
    const { mailer, sent, closed } = fakeMailer();
    const log: Record<string, unknown>[] = [];
    const exit = await runCli(['alerts'], {
      env: {
        ...process.env,
        DATABASE_URL: testDb.url,
        LOG_LEVEL: 'info',
        ALERT_EMAILS: 'betrieb@example.test',
        MAIL_TRANSPORT: 'smtp',
        MAIL_FROM: 'Aera <alarm@example.test>',
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: '1025',
      },
      stdout: () => undefined,
      stderr: () => undefined,
      logDestination: { write: (line: string) => void log.push(JSON.parse(line)) },
      openStorage: () => ({ close: () => undefined }) as unknown as Storage,
      openMailer: (mail) => {
        expect(mail).toMatchObject({ transport: 'smtp', smtp: { host: '127.0.0.1', port: 1025 } });
        return mailer;
      },
      now: () => now,
    });
    expect(exit).toBe(EXIT.ok);
    expect(log.map((line) => line.msg)).toEqual(['job started', 'alert.opened', 'job finished']);
    expect(log[1]).toMatchObject({ service: 'cron', job: 'alerts', level: 50 });
    expect(log[2]).toMatchObject({
      result: { open: ['webhook_backlog'], opened: ['webhook_backlog'], resolved: [], mailed: 1 },
    });
    expect(sent.map((mail) => mail.to)).toEqual(['betrieb@example.test']);
    expect(closed()).toBe(1);
  });
});
