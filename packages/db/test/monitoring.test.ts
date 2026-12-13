import { describe, expect, it } from 'vitest';
import { addMonths, type AlertKind, type AlertReading } from '@aera/domain';
import { MonitoringError, type PlatformAlertRow } from '../src/monitoring.js';
import { attachCheckoutSession, endOrder, openOrder } from '../src/orders.js';
import { recordFailedInvoice } from '../src/recoveries.js';
import type { TenantDb } from '../src/tenant.js';
import { payTestMembership, payTestOrder } from '../src/testing.js';
import { createCreator, createUser, runSql, someUuid, useDatabase } from './helpers.js';

/**
 * Monitoring (section 28, F-21): the readings count waiting provider events
 * and payment attempts per window across creators, and the alarms are
 * platform rows opened once per kind, resolved once, each e-mail noted once,
 * never deleted.
 */

const ctx = useDatabase();

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// Rows get created_at from the database clock; every time here lies before it.
const now = new Date(Math.floor((Date.now() - HOUR) / MINUTE) * MINUTE);
const ago = (ms: number) => new Date(now.getTime() - ms);
const window = { from: ago(HOUR), to: now };
const baseline = { from: ago(HOUR + 7 * DAY), to: ago(HOUR) };
let sequence = 0;
const ref = (prefix: string) => `${prefix}_${(sequence++).toString(36)}_${Date.now().toString(36)}`;
const sql = (text: string, values: unknown[] = []) => runSql(ctx.url, text, values);

async function sqlFails(text: string, values: unknown[] = []): Promise<string> {
  try {
    await sql(text, values);
  } catch (error) {
    return (error as { code?: string }).code ?? String(error);
  }
  throw new Error('expected the statement to fail');
}

/** Opens an alarm the test expects to open: a second open alarm fails it. */
async function opens(kind: AlertKind, at: Date, reading: AlertReading): Promise<PlatformAlertRow> {
  const row = await ctx.db.monitoring.open(kind, at, reading);
  if (row === null) throw new Error(`expected a new ${kind} alarm`);
  return row;
}

const backlog = (waiting: number, oldestMinutes: number | null): AlertReading => ({
  kind: 'webhook_backlog',
  waiting,
  oldestMinutes,
  thresholdMinutes: 15,
});

const failures = (attempts: number, failed: number): AlertReading => ({
  kind: 'payment_failures',
  windowMinutes: 60,
  attempts,
  failures: failed,
  rateBps: attempts === 0 ? null : Math.floor((failed * 10_000) / attempts),
  baselineDays: 7,
  baselineAttempts: 0,
  baselineFailures: 0,
  baselineRateBps: null,
});

/** A creator with one paid tier, Basis, monthly at 5.00. */
async function shop() {
  const { creator } = await createCreator(ctx.client);
  const tenant = ctx.db.forCreator(creator.id);
  const tier = await tenant.tier.create({
    data: { creatorId: creator.id, name: 'Basis', position: 0 },
  });
  const price = await tenant.price.create({
    data: {
      creatorId: creator.id,
      tierId: tier.id,
      amount: 500,
      currency: 'CHF',
      interval: 'month',
    },
  });
  return { creator, tenant, tier, price };
}

type Shop = Awaited<ReturnType<typeof shop>>;

async function tip(tenant: TenantDb, paidAt: Date) {
  const fan = await createUser(ctx.client);
  return payTestOrder(
    tenant,
    {
      kind: 'tip',
      amount: 300,
      currency: 'CHF',
      buyer: { kind: 'user', userId: fan.id },
      locale: 'de-CH',
      tipMessage: null,
    },
    paidAt,
  );
}

async function endedTip(tenant: TenantDb, status: 'failed' | 'expired', at: Date) {
  const fan = await createUser(ctx.client);
  const order = await openOrder(tenant, {
    kind: 'tip',
    amount: 300,
    currency: 'CHF',
    buyer: { kind: 'user', userId: fan.id },
    locale: 'de-CH',
    tipMessage: null,
  });
  await attachCheckoutSession(tenant, order.id, `cs_test_${ref('o')}`);
  const result = await endOrder(tenant, { orderId: order.id, status, at });
  if (result.status !== 'changed') throw new Error('the order did not end');
  return order;
}

/** A member paid from `paidAt` whose renewal a month later fails at `failedAt`. */
async function failedRenewal(s: Shop, paidAt: Date, failedAt: Date) {
  const fan = await createUser(ctx.client);
  const { membership } = await payTestMembership(
    s.tenant,
    { tierId: s.tier.id, priceId: s.price.id, userId: fan.id },
    paidAt,
  );
  const renewal = addMonths(paidAt, 1);
  const result = await recordFailedInvoice(
    s.tenant,
    {
      subscriptionId: membership.id,
      providerInvoiceId: `in_test_${ref('r')}`,
      amount: membership.amount,
      periodStart: renewal,
      periodEnd: addMonths(renewal, 1),
      failedAt,
      attemptCount: 1,
      nextAttemptAt: new Date(failedAt.getTime() + 3 * DAY),
      failureCode: 'card_declined',
    },
    {
      graceDays: 7,
      state: {
        status: 'past_due',
        priceId: membership.priceId,
        periodStart: renewal,
        periodEnd: addMonths(renewal, 1),
        cancelAt: null,
        endedAt: null,
        providerPaymentMethodId: 'pm_test_card',
        pause: null,
        change: null,
        pending: null,
        at: failedAt,
      },
    },
  );
  if (result.status !== 'opened') throw new Error(`expected a recovery, got ${result.status}`);
  return result.recovery;
}

async function providerEvent(
  status: 'received' | 'processed' | 'ignored' | 'failed',
  receivedAt: Date,
) {
  return ctx.client.stripeEvent.create({
    data: {
      id: `evt_test_${ref('e')}`,
      type: 'account.updated',
      livemode: false,
      occurredAt: receivedAt,
      receivedAt,
      status,
      processedAt: status === 'processed' || status === 'ignored' ? receivedAt : null,
    },
  });
}

describe('readings', () => {
  it('counts nothing on a quiet platform', async () => {
    expect(await ctx.db.monitoring.readings(now, { window, baseline })).toEqual({
      webhooks: { waiting: 0, oldestReceivedAt: null },
      payments: {
        window: { attempts: 0, failures: 0 },
        baseline: { attempts: 0, failures: 0 },
      },
    });
  });

  it('counts the provider events that wait, failed ones included, and the oldest of them', async () => {
    await providerEvent('processed', ago(3 * HOUR));
    await providerEvent('ignored', ago(2 * HOUR));
    const oldest = await providerEvent('failed', ago(40 * MINUTE));
    await providerEvent('received', ago(5 * MINUTE));
    const { webhooks } = await ctx.db.monitoring.readings(now, { window, baseline });
    expect(webhooks).toEqual({ waiting: 2, oldestReceivedAt: oldest.receivedAt });

    await ctx.client.stripeEvent.update({
      where: { id: oldest.id },
      data: { status: 'processed', processedAt: now },
    });
    expect((await ctx.db.monitoring.readings(now, { window, baseline })).webhooks).toEqual({
      waiting: 1,
      oldestReceivedAt: ago(5 * MINUTE),
    });
  });

  it('counts paid and failed orders and renewals in the window and in the days before it', async () => {
    const a = await shop();
    const b = await shop();
    // In the window, across two creators: from its start, never at its end.
    await tip(a.tenant, window.from);
    await tip(b.tenant, ago(30 * MINUTE));
    await tip(a.tenant, now);
    await endedTip(b.tenant, 'failed', ago(10 * MINUTE));
    await endedTip(a.tenant, 'expired', ago(10 * MINUTE));
    await openOrder(a.tenant, {
      kind: 'tip',
      amount: 300,
      currency: 'CHF',
      buyer: { kind: 'user', userId: (await createUser(ctx.client)).id },
      locale: 'de-CH',
      tipMessage: null,
    });
    await payTestMembership(
      b.tenant,
      { tierId: b.tier.id, priceId: b.price.id, userId: (await createUser(ctx.client)).id },
      ago(20 * MINUTE),
    );
    // Paid a month and a half ago, long before the days counted; failed now.
    await failedRenewal(a, addMonths(ago(5 * MINUTE + 2 * HOUR), -1), ago(5 * MINUTE));
    // The days before the window.
    await tip(b.tenant, ago(2 * DAY));
    await endedTip(a.tenant, 'failed', ago(3 * DAY));
    await tip(a.tenant, ago(HOUR + MINUTE));
    // Before the days counted.
    await tip(a.tenant, ago(10 * DAY));
    await endedTip(b.tenant, 'failed', ago(8 * DAY));

    const { payments } = await ctx.db.monitoring.readings(now, { window, baseline });
    expect(payments).toEqual({
      window: { attempts: 5, failures: 2 },
      baseline: { attempts: 3, failures: 1 },
    });
  });

  it('refuses a window that ends after now', async () => {
    await expect(
      ctx.db.monitoring.readings(ago(MINUTE), { window, baseline }),
    ).rejects.toBeInstanceOf(MonitoringError);
  });
});

describe('alarms', () => {
  it('opens one alarm per kind, tells it once and resolves it once', async () => {
    const monitoring = ctx.db.monitoring;
    const opened = await opens('webhook_backlog', ago(50 * MINUTE), backlog(4, 22));
    expect(opened).toEqual({
      id: expect.any(String),
      kind: 'webhook_backlog',
      openedAt: ago(50 * MINUTE),
      openedReading: backlog(4, 22),
      openedMailedAt: null,
      resolvedAt: null,
      resolvedReading: null,
      resolvedMailedAt: null,
    });
    // A second check that saw the same: the alarm is open already.
    expect(await monitoring.open('webhook_backlog', ago(49 * MINUTE), backlog(5, 23))).toBeNull();
    const other = await opens('payment_failures', ago(45 * MINUTE), failures(40, 9));
    expect(other.kind).toBe('payment_failures');

    expect((await monitoring.openAlerts()).map((row) => row.id)).toEqual([opened.id, other.id]);
    expect((await monitoring.untold(ago(DAY))).map((row) => row.id)).toEqual([opened.id, other.id]);

    // The opening is told once; a resolution is told only once there is one.
    expect(await monitoring.noteMailed(opened.id, 'opened', ago(49 * MINUTE))).toBe(true);
    expect(await monitoring.noteMailed(opened.id, 'opened', ago(48 * MINUTE))).toBe(false);
    expect(await monitoring.noteMailed(opened.id, 'resolved', ago(48 * MINUTE))).toBe(false);
    expect((await monitoring.untold(ago(DAY))).map((row) => row.id)).toEqual([other.id]);

    const resolved = await monitoring.resolve(opened.id, ago(20 * MINUTE), backlog(0, null));
    expect(resolved).toMatchObject({
      id: opened.id,
      openedMailedAt: ago(49 * MINUTE),
      resolvedAt: ago(20 * MINUTE),
      resolvedReading: backlog(0, null),
      resolvedMailedAt: null,
    });
    expect(await monitoring.resolve(opened.id, ago(19 * MINUTE), backlog(0, null))).toBeNull();
    expect((await monitoring.openAlerts()).map((row) => row.id)).toEqual([other.id]);

    // The resolution waits to be told, unless it lies before what is asked for.
    expect((await monitoring.untold(ago(DAY))).map((row) => row.id)).toEqual([opened.id, other.id]);
    expect((await monitoring.untold(ago(10 * MINUTE))).map((row) => row.id)).toEqual([other.id]);
    expect(await monitoring.noteMailed(opened.id, 'resolved', ago(19 * MINUTE))).toBe(true);
    expect(await monitoring.noteMailed(opened.id, 'resolved', ago(18 * MINUTE))).toBe(false);
    expect((await monitoring.untold(ago(DAY))).map((row) => row.id)).toEqual([other.id]);

    // Resolved alarms stay; the kind can open again.
    const again = await opens('webhook_backlog', ago(10 * MINUTE), backlog(3, 16));
    expect(again.id).not.toBe(opened.id);
    expect(await ctx.client.platformAlert.count({ where: { kind: 'webhook_backlog' } })).toBe(2);

    // A resolution that was never told while open is told too.
    const quiet = await monitoring.resolve(other.id, ago(5 * MINUTE), failures(40, 1));
    expect(quiet?.openedMailedAt).toBeNull();
    expect((await monitoring.untold(ago(DAY))).map((row) => row.id)).toEqual([other.id, again.id]);
    expect(await monitoring.noteMailed(other.id, 'opened', ago(4 * MINUTE))).toBe(true);
    expect(await monitoring.noteMailed(other.id, 'resolved', ago(4 * MINUTE))).toBe(true);
    expect(await monitoring.noteMailed(again.id, 'opened', ago(4 * MINUTE))).toBe(true);
    expect(await monitoring.untold(ago(DAY))).toEqual([]);
    expect(await monitoring.resolve(again.id, ago(MINUTE), backlog(0, null))).not.toBeNull();
  });

  it('refuses a reading of another kind and an alarm that does not exist', async () => {
    const monitoring = ctx.db.monitoring;
    await expect(
      monitoring.open('payment_failures', ago(MINUTE), backlog(1, 20)),
    ).rejects.toBeInstanceOf(MonitoringError);
    await expect(
      monitoring.resolve(someUuid(), ago(MINUTE), backlog(0, null)),
    ).rejects.toBeInstanceOf(MonitoringError);
    const opened = await opens('payment_failures', ago(2 * MINUTE), failures(30, 9));
    await expect(
      monitoring.resolve(opened.id, ago(MINUTE), backlog(0, null)),
    ).rejects.toBeInstanceOf(MonitoringError);
    expect(await monitoring.noteMailed(someUuid(), 'opened', ago(MINUTE))).toBe(false);
    await monitoring.resolve(opened.id, ago(MINUTE), failures(30, 1));
  });
});

describe('database rules', () => {
  const insert = (columns: Record<string, unknown>) => {
    const names = Object.keys(columns);
    return sqlFails(
      `INSERT INTO "platform_alerts" ("id", ${names.map((n) => `"${n}"`).join(', ')})
       VALUES ($1, ${names.map((_, i) => `$${i + 2}`).join(', ')})`,
      [someUuid(), ...Object.values(columns)],
    );
  };
  const json = (reading: AlertReading) => JSON.stringify(reading);

  it('makes an alarm open and untold, with a reading of its kind', async () => {
    const base = {
      kind: 'webhook_backlog',
      opened_at: ago(DAY),
      opened_reading: json(backlog(1, 20)),
    };
    expect(await insert({ ...base, opened_mailed_at: ago(DAY) })).toBe('AE030');
    expect(
      await insert({ ...base, resolved_at: ago(DAY), resolved_reading: json(backlog(0, null)) }),
    ).toBe('AE030');
    expect(await insert({ ...base, opened_reading: json(failures(1, 1)) })).toBe('23514');
    expect(await insert({ ...base, opened_reading: '[1, 2]' })).toBe('23514');
  });

  it('keeps what an alarm is about and sets its resolution and e-mails once each', async () => {
    const opened = await opens('payment_failures', ago(DAY), failures(25, 5));
    const id = opened.id;
    const update = (set: string, values: unknown[] = []) =>
      sqlFails(`UPDATE "platform_alerts" SET ${set} WHERE "id" = $1`, [id, ...values]);

    expect(await update(`"kind" = 'webhook_backlog'`)).toBe('AE030');
    expect(await update(`"opened_at" = $2`, [ago(2 * DAY)])).toBe('AE030');
    expect(await update(`"opened_reading" = $2`, [json(failures(26, 5))])).toBe('AE030');
    expect(await update(`"created_at" = $2`, [ago(2 * DAY)])).toBe('AE030');
    expect(await update(`"resolved_reading" = $2`, [json(failures(26, 0))])).toBe('AE030');
    expect(await update(`"opened_at" = "opened_at"`)).toBe('AE030');
    // Resolving sets time and reading together, not before the opening.
    expect(await update(`"resolved_at" = $2`, [ago(HOUR)])).toBe('23514');
    expect(
      await update(`"resolved_at" = $2, "resolved_reading" = $3`, [
        ago(2 * DAY),
        json(failures(25, 0)),
      ]),
    ).toBe('23514');
    expect(
      await update(`"resolved_at" = $2, "resolved_reading" = $3`, [
        ago(HOUR),
        json(backlog(0, null)),
      ]),
    ).toBe('23514');
    // An e-mail is noted after what it tells.
    expect(await update(`"opened_mailed_at" = $2`, [ago(2 * DAY)])).toBe('23514');
    expect(await update(`"resolved_mailed_at" = $2`, [ago(HOUR)])).toBe('23514');

    await ctx.db.monitoring.noteMailed(id, 'opened', ago(DAY - MINUTE));
    expect(await update(`"opened_mailed_at" = $2`, [ago(HOUR)])).toBe('AE030');
    expect(await update(`"opened_mailed_at" = NULL`)).toBe('AE030');
    await ctx.db.monitoring.resolve(id, ago(HOUR), failures(25, 0));
    expect(await update(`"resolved_at" = $2`, [ago(30 * MINUTE)])).toBe('AE030');
    expect(await update(`"resolved_at" = NULL, "resolved_reading" = NULL`)).toBe('AE030');
    expect(await update(`"resolved_reading" = $2`, [json(failures(25, 1))])).toBe('AE030');
    await ctx.db.monitoring.noteMailed(id, 'resolved', ago(HOUR - MINUTE));
    expect(await update(`"resolved_mailed_at" = $2`, [ago(MINUTE)])).toBe('AE030');
  });

  it('keeps one open alarm per kind and never deletes one', async () => {
    const opened = await opens('webhook_backlog', ago(2 * HOUR), backlog(2, 30));
    expect(
      await insert({
        kind: 'webhook_backlog',
        opened_at: ago(HOUR),
        opened_reading: json(backlog(2, 90)),
      }),
    ).toBe('23505');
    expect(await sqlFails(`DELETE FROM "platform_alerts" WHERE "id" = $1`, [opened.id])).toBe(
      'AE001',
    );
    expect(await sqlFails(`TRUNCATE "platform_alerts"`)).toBe('AE001');
    await ctx.db.monitoring.resolve(opened.id, ago(HOUR), backlog(0, null));
  });
});
