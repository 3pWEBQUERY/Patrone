import { createHash, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { addMonths, money, paymentJournal, splitPayment } from '@aera/domain';
import {
  attachCheckoutSession,
  openOrder,
  orderPaymentKey,
  payOrder,
  type NewOrder,
  type OrderRow,
} from './orders.js';
import {
  attachMembershipCheckout,
  attachProviderSubscription,
  membershipPaymentKey,
  openMembership,
  payMembershipInvoice,
  type MembershipPaymentRow,
  type MembershipRow,
} from './subscriptions.js';
import { prepareRoles, setupDatabaseRoles } from './roles.js';
import type { TenantDb } from './tenant.js';

/**
 * Test databases. Each test file gets its own database, copied from a
 * template that holds all migrations. The template is named after a hash of
 * the migrations, so it is rebuilt exactly when they change.
 *
 * Only for tests; production code never imports this module.
 */

const migrationsDir = fileURLToPath(new URL('../prisma/migrations/', import.meta.url));
const TEMPLATE_PREFIX = 'aera_tpl_';
const TEST_PREFIX = 'aera_test_';
/** Test databases left behind by crashed runs are removed after this time. */
const STALE_AFTER_MS = 60 * 60 * 1000;

function migrationFiles(): { name: string; sql: string }[] {
  return readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((name) => ({
      name,
      sql: readFileSync(
        new URL(`../prisma/migrations/${name}/migration.sql`, import.meta.url),
        'utf8',
      ),
    }));
}

function templateName(): string {
  const hash = createHash('sha256');
  for (const { name, sql } of migrationFiles()) hash.update(name).update('\0').update(sql);
  return `${TEMPLATE_PREFIX}${hash.digest('hex').slice(0, 16)}`;
}

function withDatabase(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

function baseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set; start the services and create .env');
  return url;
}

async function withAdmin<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: baseUrl() });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

const quote = (identifier: string) => `"${identifier.replaceAll('"', '""')}"`;

/**
 * Builds the template if it does not exist yet. Safe to call from several
 * test runs at once (advisory lock). Call it from a Vitest globalSetup.
 */
export async function prepareTestTemplate(): Promise<string> {
  const template = templateName();
  await withAdmin(async (admin) => {
    await admin.query("SELECT pg_advisory_lock(hashtext('aera_test_template'))");
    try {
      const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [template]);
      if (exists.rowCount === 0) {
        const building = `${template}_build`;
        await admin.query(`DROP DATABASE IF EXISTS ${quote(building)}`);
        await admin.query(`CREATE DATABASE ${quote(building)}`);
        const target = new pg.Client({ connectionString: withDatabase(baseUrl(), building) });
        await target.connect();
        try {
          for (const { sql } of migrationFiles()) await target.query(sql);
        } finally {
          await target.end();
        }
        await admin.query(`ALTER DATABASE ${quote(building)} RENAME TO ${quote(template)}`);
      }
      // Templates of older migrations are no longer needed.
      const old = await admin.query<{ datname: string }>(
        'SELECT datname FROM pg_database WHERE datname LIKE $1 AND datname <> $2',
        [`${TEMPLATE_PREFIX}%`, template],
      );
      for (const { datname } of old.rows) {
        await admin.query(`DROP DATABASE IF EXISTS ${quote(datname)}`).catch(() => undefined);
      }
      // Leftovers of crashed runs: the name carries the creation time.
      const leftovers = await admin.query<{ datname: string }>(
        'SELECT datname FROM pg_database WHERE datname LIKE $1',
        [`${TEST_PREFIX}%`],
      );
      for (const { datname } of leftovers.rows) {
        const created = Number.parseInt(datname.slice(TEST_PREFIX.length).split('_')[0] ?? '', 36);
        if (Number.isFinite(created) && Date.now() - created > STALE_AFTER_MS) {
          await admin.query(`DROP DATABASE IF EXISTS ${quote(datname)}`).catch(() => undefined);
        }
      }
    } finally {
      await admin.query("SELECT pg_advisory_unlock(hashtext('aera_test_template'))");
    }
  });
  return template;
}

export interface TestDatabase {
  readonly name: string;
  /**
   * What the code under test connects with: the services' role, which owns
   * nothing, when AERA_TEST_DATABASE_ROLE=app (section 29); otherwise the
   * superuser of DATABASE_URL.
   */
  readonly url: string;
  /** The superuser of DATABASE_URL, for fixtures that step around the rules on purpose. */
  readonly adminUrl: string;
  drop(): Promise<void>;
}

/** The roles the tests use in place of the ones on Railway; names of their own, shared by all runs. */
const TEST_OWNER = 'aera_test_owner';
const TEST_APP = 'aera_test_app';

/**
 * A test role's password, derived from DATABASE_URL so that every run on the
 * same server agrees on it without one being written down anywhere.
 */
function testRolePassword(role: string): string {
  return createHash('sha256').update(`aera-test-role\0${role}\0${baseUrl()}`).digest('hex');
}

function asTestRole(url: string, role: string): string {
  const parsed = new URL(url);
  parsed.username = role;
  parsed.password = testRolePassword(role);
  return parsed.toString();
}

function wantsAppRole(): boolean {
  const role = process.env.AERA_TEST_DATABASE_ROLE;
  if (role === undefined || role === '' || role === 'admin') return false;
  if (role === 'app') return true;
  throw new Error('AERA_TEST_DATABASE_ROLE must be app or admin');
}

/** A fresh database with all migrations applied. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const template = await prepareTestTemplate();
  const name = `${TEST_PREFIX}${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
  await withAdmin((admin) =>
    admin.query(`CREATE DATABASE ${quote(name)} TEMPLATE ${quote(template)}`),
  );
  const adminUrl = withDatabase(baseUrl(), name);
  const drop = () =>
    withAdmin((admin) => admin.query(`DROP DATABASE IF EXISTS ${quote(name)} WITH (FORCE)`)).then(
      () => undefined,
    );
  if (!wantsAppRole()) return { name, url: adminUrl, adminUrl, drop };
  try {
    await prepareTestRoles();
    // The same setup that runs before every deploy, on this database only.
    await setupDatabaseRoles({
      adminUrl,
      migrationUrl: asTestRole(adminUrl, TEST_OWNER),
      database: name,
      owner: { name: TEST_OWNER, password: testRolePassword(TEST_OWNER) },
      app: { name: TEST_APP, password: testRolePassword(TEST_APP) },
    });
  } catch (error) {
    await drop();
    throw error;
  }
  return { name, url: asTestRole(adminUrl, TEST_APP), adminUrl, drop };
}

let testRoles: Promise<void> | undefined;

/**
 * Creates the two test roles once per process, serialised with every other
 * run on the server: roles belong to the whole server, and two runs creating
 * the same role at once would collide.
 */
function prepareTestRoles(): Promise<void> {
  testRoles ??= withAdmin(async (admin) => {
    await admin.query('BEGIN');
    try {
      await admin.query("SELECT pg_advisory_xact_lock(hashtext('aera_test_template'))");
      await prepareRoles(admin, [
        { name: TEST_OWNER, password: testRolePassword(TEST_OWNER) },
        { name: TEST_APP, password: testRolePassword(TEST_APP) },
      ]);
      await admin.query('COMMIT');
    } catch (error) {
      await admin.query('ROLLBACK');
      throw error;
    }
  });
  return testRoles;
}

let checkoutSequence = 0;

/**
 * A reference no other test process makes at the same time: the time, this
 * process's count and a random part (two workers start in the same ms).
 */
function testRef(): string {
  return `${Date.now().toString(36)}_${(checkoutSequence++).toString(36)}_${randomBytes(3).toString('hex')}`;
}

/**
 * Opens and pays an order the way the checkout webhook does, for tests that
 * need a real sale: a card payment with 0.30 payment fee, 0.20 platform fee
 * and no tax.
 */
export async function payTestOrder(
  tenant: TenantDb,
  input: NewOrder,
  paidAt: Date = new Date(),
  /** The account of a guest's order (F-55); a signed-in buyer needs none. */
  guestAccountId: string | null = null,
): Promise<OrderRow> {
  const ref = testRef();
  const opened = await openOrder(tenant, input);
  await attachCheckoutSession(tenant, opened.id, `cs_test_${ref}`);
  return payOpenTestOrder(tenant, opened, paidAt, guestAccountId);
}

/**
 * Pays an order that is open with its checkout session, as the webhook
 * does (see payTestOrder), for tests that opened it through the API.
 */
export async function payOpenTestOrder(
  tenant: TenantDb,
  order: Pick<OrderRow, 'id' | 'amount' | 'currency'>,
  paidAt: Date = new Date(),
  guestAccountId: string | null = null,
): Promise<OrderRow> {
  const ref = testRef();
  const result = await payOrder(tenant, {
    orderId: order.id,
    buyerId: guestAccountId,
    paidAt,
    providerPaymentId: `pi_test_${ref}`,
    providerChargeId: `ch_test_${ref}`,
    paymentMethod: 'card',
    journal: paymentJournal({
      creatorId: tenant.creatorId,
      idempotencyKey: orderPaymentKey(order.id),
      occurredAt: paidAt,
      split: splitPayment({
        gross: money(order.amount, order.currency),
        tax: money(0, order.currency),
        paymentFee: money(30, order.currency),
        platformFee: money(20, order.currency),
      }),
    }),
  });
  if (result.status !== 'paid') throw new Error(`order ${order.id} was paid already`);
  return result.order;
}

/**
 * Opens a fan's membership and pays its first invoice by card the way the
 * webhooks do, for tests that need a real member: 0.30 payment fee, 0.20
 * platform fee, no tax, one period from `paidAt`.
 */
export async function payTestMembership(
  tenant: TenantDb,
  input: {
    readonly tierId: string;
    readonly priceId: string;
    readonly userId: string;
    /** Joined as a guest with this purchase key's hash (F-64); the account follows at the payment. */
    readonly guestClaimHash?: Uint8Array;
  },
  paidAt: Date = new Date(),
): Promise<{ membership: MembershipRow; payment: MembershipPaymentRow }> {
  const ref = testRef();
  const opened = await openMembership(tenant, {
    tierId: input.tierId,
    priceId: input.priceId,
    buyer:
      input.guestClaimHash === undefined
        ? { kind: 'user', userId: input.userId }
        : { kind: 'guest', email: `gast-${ref}@example.test`, claimHash: input.guestClaimHash },
    locale: 'de-CH',
    providerCustomerId: `cus_test_${ref}`,
  });
  await attachMembershipCheckout(tenant, opened.id, `cs_test_${ref}`);
  return payOpenTestMembership(
    tenant,
    opened,
    paidAt,
    input.guestClaimHash === undefined ? null : input.userId,
  );
}

/**
 * Pays the first invoice of a membership that waits for it, as the webhooks
 * do (see payTestMembership), for tests that opened it through the API. A
 * guest's membership goes to `guestAccountId`, the account the payment
 * found or made for the address.
 */
export async function payOpenTestMembership(
  tenant: TenantDb,
  opened: Pick<MembershipRow, 'id' | 'amount' | 'currency' | 'interval' | 'priceId'> & {
    readonly providerSubscriptionId: string | null;
  },
  paidAt: Date = new Date(),
  guestAccountId: string | null = null,
): Promise<{ membership: MembershipRow; payment: MembershipPaymentRow }> {
  const ref = testRef();
  if (opened.providerSubscriptionId === null) {
    await attachProviderSubscription(tenant, opened.id, `sub_test_${ref}`);
  }
  const periodEnd = addMonths(paidAt, opened.interval === 'year' ? 12 : 1);
  const invoiceId = `in_test_${ref}`;
  const result = await payMembershipInvoice(
    tenant,
    {
      subscriptionId: opened.id,
      userId: guestAccountId,
      providerInvoiceId: invoiceId,
      providerPaymentId: `pi_test_${ref}`,
      providerChargeId: `ch_test_${ref}`,
      paymentMethod: 'card',
      billingReason: 'subscription_create',
      priceId: opened.priceId,
      amount: opened.amount,
      periodStart: paidAt,
      periodEnd,
      paidAt,
      journal: paymentJournal({
        creatorId: tenant.creatorId,
        idempotencyKey: membershipPaymentKey(invoiceId),
        occurredAt: paidAt,
        split: splitPayment({
          gross: money(opened.amount, opened.currency),
          tax: money(0, opened.currency),
          paymentFee: money(30, opened.currency),
          platformFee: money(20, opened.currency),
        }),
      }),
    },
    {
      status: 'active',
      priceId: opened.priceId,
      periodStart: paidAt,
      periodEnd,
      cancelAt: null,
      endedAt: null,
      providerPaymentMethodId: `pm_test_${ref}`,
      pause: null,
      change: null,
      pending: null,
      at: paidAt,
    },
  );
  if (result.status !== 'paid') throw new Error(`membership ${opened.id} was paid already`);
  return { membership: result.membership, payment: result.payment };
}
