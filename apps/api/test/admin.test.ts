import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { Secret, TOTP } from 'otpauth';
import { loadApiConfig } from '@aera/config';
import {
  createPrismaClient,
  databaseFromClient,
  openPayoutAccount,
  setPostRules,
  type Database,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import type { EmailJob } from '@aera/email/jobs';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, signIn, type Identity } from './sign-in.js';

/**
 * The admin area and the report of content (section 14, PRD A-2 to A-5,
 * A-7, A-9, A-10): only platform staff with a second factor reach
 * /v1/admin, a moderator moderates and only an admin administers; every
 * lock is told to the person concerned with its reason, and every action
 * and look is in the audit log.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;

const REPORTS_PER_HOUR = 4;

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  test = await createTestApp(
    { moderation: { ...loadApiConfig().moderation, reportsPerUserPerHour: REPORTS_PER_HOUR } },
    { db, pool: new pg.Pool({ connectionString: testDb.url, max: 2 }) },
  );
  await test.app.ready();
});

afterAll(async () => {
  await test.close();
  await client.$disconnect();
  await testDb.drop();
});

let counter = 0;
const unique = (prefix: string) =>
  `${prefix}-${(counter++).toString(36)}-${Date.now().toString(36)}`;

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

function send(who: Identity, method: Method, url: string, payload?: object) {
  return test.app.inject(as(who, { method, url, ...(payload ? { payload } : {}) }));
}

async function ok<T>(who: Identity, method: Method, url: string, payload?: object): Promise<T> {
  const response = await send(who, method, url, payload);
  expect(response.statusCode, response.body).toBeLessThan(300);
  return response.json<T>();
}

async function refused(
  who: Identity,
  method: Method,
  url: string,
  status: number,
  code: string,
  payload?: object,
) {
  const response = await send(who, method, url, payload);
  expect(response.statusCode, `${code}: ${response.body}`).toBe(status);
  expect(response.json()).toMatchObject({ error: { code } });
}

let people = 0;

/** Signs in through the e-mail link from an address of its own (the link limit counts per address). */
async function person(email = `${unique('person')}@example.test`) {
  people += 1;
  const remoteAddress = `203.0.${Math.floor(people / 250)}.${(people % 250) + 1}`;
  const who = await signIn(test, email, { remoteAddress });
  const user = await client.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  return { who, id: user.id, email };
}

/** Sets up an authenticator app in the session, as /konto/sicherheit does. */
async function confirmSecondFactor(who: Identity): Promise<void> {
  const setup = await ok<{ secret: string }>(who, 'POST', '/v1/auth/totp');
  const totp = new TOTP({ secret: Secret.fromBase32(setup.secret) });
  await ok(who, 'POST', '/v1/auth/totp/confirm', { code: totp.generate() });
}

/** Platform staff, signed in with a second factor. */
async function staff(platformRole: 'admin' | 'moderator') {
  const email = `${unique(platformRole)}@example.test`;
  await client.user.create({ data: { email, platformRole } });
  const signedIn = await person(email);
  await confirmSecondFactor(signedIn.who);
  return signedIn;
}

/** A live page with a public post, a product with a file and the owner signed in. */
async function livePage(locale: 'de-CH' | 'en' = 'de-CH') {
  const owner = await person();
  await client.user.update({ where: { id: owner.id }, data: { locale } });
  const address = unique('seite');
  const at = new Date();
  const { creatorId } = await db.onboarding.openCreator({
    userId: owner.id,
    address,
    name: 'Atelier Nordlicht',
    accentColor: '#2c46b8',
    stepReached: 'types',
    measurementSubject: null,
    patreonMovePlanned: false,
    at,
  });
  const tenant = db.forCreator(creatorId);
  await tenant.page.update({ where: { creatorId }, data: { publishedAt: at } });
  const picture = await tenant.media.create({
    data: {
      creatorId,
      uploadedBy: owner.id,
      purpose: 'image',
      fileName: 'skizze.jpg',
      declaredType: 'image/jpeg',
      byteSize: 4096n,
      uploadExpiresAt: new Date(at.getTime() + 600_000),
    },
  });
  await tenant.media.update({ where: { id: picture.id }, data: { status: 'processing' } });
  await tenant.media.update({
    where: { id: picture.id },
    data: {
      status: 'ready',
      contentType: 'image/jpeg',
      width: 800,
      height: 600,
      processedAt: at,
      variants: [{ name: 'original', contentType: 'image/jpeg', byteSize: 4096 }],
    },
  });
  const post = await tenant.post.create({
    data: {
      creatorId,
      kind: 'image',
      title: 'Skizzen aus dem Norden',
      freeBody: 'Ein Blick in mein Skizzenbuch.',
      lockedBody: 'Der Rest für alle, die mehr sehen wollen.',
      status: 'published',
      publishedAt: at,
    },
  });
  await setPostRules(
    tenant,
    creatorId,
    post.id,
    [{ kind: 'public', tierIds: [], availableFrom: null }],
    at,
  );
  await tenant.postMedia.create({
    data: { creatorId, postId: post.id, mediaId: picture.id, position: 0, locked: false },
  });
  const product = await tenant.product.create({
    data: { creatorId, name: 'Druckvorlage', description: 'Eine Vorlage zum Ausdrucken.' },
  });
  await tenant.price.create({
    data: { creatorId, productId: product.id, amount: 900, currency: 'CHF' },
  });
  return {
    owner,
    creatorId,
    address,
    postId: post.id,
    productId: product.id,
    pictureId: picture.id,
  };
}

const postRef = (page: { creatorId: string; postId: string }) => ({
  type: 'post' as const,
  creatorId: page.creatorId,
  id: page.postId,
});

async function report(
  who: Identity,
  target: { type: 'page' | 'post' | 'product'; creatorId: string; id: string },
  description = 'Das verstösst gegen die Regeln.',
) {
  return ok<{ id: string; dueAt: string }>(who, 'POST', '/v1/reports', {
    kind: 'report',
    target,
    reason: 'harassment',
    description,
  });
}

function mailsTo(email: string): Extract<EmailJob, { kind: 'moderation_notice' }>[] {
  return test.emails.sent.filter(
    (job): job is Extract<EmailJob, { kind: 'moderation_notice' }> =>
      job.kind === 'moderation_notice' && job.to === email,
  );
}

async function auditOf(action: string, targetId: string) {
  return client.auditLog.findMany({ where: { action, targetId }, orderBy: { occurredAt: 'asc' } });
}

describe('who reaches the admin area', () => {
  const moderatorOnly = [
    ['GET', '/v1/admin/queue'],
    ['POST', '/v1/admin/spot-checks'],
  ] as const;
  const adminOnly = [
    ['GET', '/v1/admin/switches'],
    ['GET', '/v1/admin/system-messages'],
    ['GET', '/v1/admin/audit'],
  ] as const;

  it('turns away everyone but platform staff with a second factor', async () => {
    const creator = await livePage();
    await confirmSecondFactor(creator.owner.who);
    const pending = await person(`${unique('admin-pending')}@example.test`);
    await client.user.update({ where: { id: pending.id }, data: { platformRole: 'admin' } });
    for (const [method, url] of [...moderatorOnly, ...adminOnly]) {
      expect((await send(ANONYMOUS, method, url)).statusCode, url).toBe(401);
      await refused(creator.owner.who, method, url, 403, 'staff_only');
      // An admin who has not set up a second factor yet.
      await refused(pending.who, method, url, 403, 'second_factor_setup_required');
    }
  });

  it('lets a moderator moderate and only an admin administer', async () => {
    const moderator = await staff('moderator');
    const admin = await staff('admin');
    for (const [method, url] of moderatorOnly) {
      expect((await send(moderator.who, method, url)).statusCode, url).toBe(200);
      expect((await send(admin.who, method, url)).statusCode, url).toBe(200);
    }
    for (const [method, url] of adminOnly) {
      await refused(moderator.who, method, url, 403, 'staff_only');
      expect((await send(admin.who, method, url)).statusCode, url).toBe(200);
    }
    await refused(moderator.who, 'POST', '/v1/admin/accounts/lookup', 403, 'staff_only', {
      account: admin.email,
      reason: 'Neugier',
    });
  });

  it('loses the role at once when it is taken away', async () => {
    const moderator = await staff('moderator');
    await ok(moderator.who, 'GET', '/v1/admin/queue');
    await client.user.update({ where: { id: moderator.id }, data: { platformRole: null } });
    await refused(moderator.who, 'GET', '/v1/admin/queue', 403, 'staff_only');
  });
});

describe('reporting content (A-3, A-5)', () => {
  it('takes a report on live content with its deadline, once per person', async () => {
    const page = await livePage();
    const fan = await person();
    const before = Date.now();
    const created = await report(fan.who, postRef(page));
    const hours = test.config.moderation.reportDueHours;
    const due = new Date(created.dueAt).getTime();
    expect(due).toBeGreaterThanOrEqual(before + hours * 3_600_000);
    expect(due).toBeLessThanOrEqual(Date.now() + hours * 3_600_000);
    await refused(fan.who, 'POST', '/v1/reports', 409, 'already_reported', {
      kind: 'report',
      target: postRef(page),
      reason: 'harassment',
      description: 'Nochmals.',
    });
    const stored = await client.report.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored).toMatchObject({
      kind: 'report',
      status: 'open',
      reporterUserId: fan.id,
      reason: 'harassment',
      description: 'Das verstösst gegen die Regeln.',
    });
  });

  it('asks for one of the reasons of the content policy (F-49, point 1)', async () => {
    const page = await livePage();
    const fan = await person();
    for (const reason of [undefined, 'spam']) {
      const response = await send(fan.who, 'POST', '/v1/reports', {
        kind: 'report',
        target: postRef(page),
        ...(reason === undefined ? {} : { reason }),
        description: 'Ohne Grund.',
      });
      expect(response.statusCode).toBe(400);
    }
    // A notice of copyright names no reason.
    const created = await ok<{ id: string }>(fan.who, 'POST', '/v1/reports', {
      kind: 'copyright',
      target: postRef(page),
      description: 'Mein Lied.',
      rightsHolder: 'Fan',
      work: 'Lied',
    });
    expect(
      (await client.report.findUniqueOrThrow({ where: { id: created.id } })).reason,
    ).toBeNull();
  });

  it('takes a notice of a rights holder with the holder and the work', async () => {
    const page = await livePage();
    const holder = await person();
    const target = { type: 'product' as const, creatorId: page.creatorId, id: page.productId };
    await refused(holder.who, 'POST', '/v1/reports', 422, 'rights_holder_missing', {
      kind: 'copyright',
      target,
      description: 'Das ist meine Vorlage.',
      rightsHolder: '  ',
      work: 'Druckvorlage Nordlicht',
    });
    const created = await ok<{ id: string }>(holder.who, 'POST', '/v1/reports', {
      kind: 'copyright',
      target,
      description: '\n  Das ist meine Vorlage.\r\nVom 3. März.  ',
      rightsHolder: 'Studio Polar',
      work: 'Druckvorlage Nordlicht',
    });
    expect(await client.report.findUniqueOrThrow({ where: { id: created.id } })).toMatchObject({
      kind: 'copyright',
      description: 'Das ist meine Vorlage.\nVom 3. März.',
      rightsHolder: 'Studio Polar',
      work: 'Druckvorlage Nordlicht',
    });
  });

  it('refuses a report without text, without an account, or on content nobody sees', async () => {
    const page = await livePage();
    const fan = await person();
    await refused(fan.who, 'POST', '/v1/reports', 422, 'description_missing', {
      kind: 'report',
      target: postRef(page),
      reason: 'harassment',
      description: ' \n ',
    });
    const anonymous = await send(ANONYMOUS, 'POST', '/v1/reports', {
      kind: 'report',
      target: postRef(page),
      reason: 'harassment',
      description: 'Ohne Konto.',
    });
    expect(anonymous.statusCode).toBe(401);
    const draft = await tenantDraftPost(page.creatorId);
    await refused(fan.who, 'POST', '/v1/reports', 404, 'not_found', {
      kind: 'report',
      target: { type: 'post', creatorId: page.creatorId, id: draft },
      reason: 'harassment',
      description: 'Ein Entwurf.',
    });
    await refused(fan.who, 'POST', '/v1/reports', 404, 'not_found', {
      kind: 'report',
      target: { type: 'post', creatorId: randomUUID(), id: page.postId },
      reason: 'harassment',
      description: 'Falsche Seite.',
    });
  });

  it('counts the reports of one account per hour', async () => {
    const fan = await person();
    for (let index = 0; index < REPORTS_PER_HOUR; index += 1) {
      const page = await livePage();
      await report(fan.who, postRef(page));
    }
    const page = await livePage();
    const response = await send(fan.who, 'POST', '/v1/reports', {
      kind: 'report',
      target: postRef(page),
      reason: 'harassment',
      description: 'Eine zu viel.',
    });
    expect(response.statusCode).toBe(429);
    expect(response.headers['retry-after']).toBeDefined();
  });
});

async function tenantDraftPost(creatorId: string): Promise<string> {
  const post = await db.forCreator(creatorId).post.create({
    data: { creatorId, kind: 'text', title: 'Noch nicht fertig', status: 'draft' },
  });
  return post.id;
}

interface QueueItem {
  id: string;
  kind: string;
  status: string;
  target: { type: string; creatorId: string; id: string };
  targetTitle: string | null;
  creatorSlug: string;
  overdue: boolean;
}

describe('the queue and a report (A-3)', () => {
  it('lists open reports by deadline, marks the overdue ones and logs each look', async () => {
    const moderator = await staff('moderator');
    const page = await livePage();
    const fan = await person();
    const fresh = await report(fan.who, postRef(page));
    const late = await db.moderation.report({
      target: { type: 'product', creatorId: page.creatorId, id: page.productId },
      kind: 'report',
      reason: 'fraud',
      reporterUserId: fan.id,
      description: 'Schon lange offen.',
      now: new Date(Date.now() - 48 * 3_600_000),
      dueAt: new Date(Date.now() - 24 * 3_600_000),
    });
    if (late.status !== 'created') throw new Error(late.status);

    const queue = await ok<{ items: QueueItem[]; total: number }>(
      moderator.who,
      'GET',
      '/v1/admin/queue?limit=100',
    );
    const ids = queue.items.map((item) => item.id);
    expect(ids.indexOf(late.id)).toBeLessThan(ids.indexOf(fresh.id));
    expect(queue.items.find((item) => item.id === late.id)).toMatchObject({
      overdue: true,
      targetTitle: 'Druckvorlage',
      creatorSlug: page.address,
    });
    expect(queue.items.find((item) => item.id === fresh.id)).toMatchObject({
      overdue: false,
      kind: 'report',
      targetTitle: 'Skizzen aus dem Norden',
    });
    expect(queue.total).toBeGreaterThanOrEqual(2);

    const detail = await ok<{ reporter: { email: string }; targetState: { exists: boolean } }>(
      moderator.who,
      'GET',
      `/v1/admin/reports/${fresh.id}`,
    );
    expect(detail).toMatchObject({ reporter: { email: fan.email }, targetState: { exists: true } });
    const looks = await auditOf('moderation.report_viewed', fresh.id);
    expect(looks).toHaveLength(1);
    expect(looks[0]).toMatchObject({ actorUserId: moderator.id, creatorId: page.creatorId });
    await refused(moderator.who, 'GET', `/v1/admin/reports/${randomUUID()}`, 404, 'not_found');
  });

  it('closes a report without a lock, once', async () => {
    const moderator = await staff('moderator');
    const page = await livePage();
    const reporter = await person();
    const created = await report(reporter.who, postRef(page));
    const url = `/v1/admin/reports/${created.id}/dismiss`;
    await refused(moderator.who, 'POST', url, 422, 'reason_missing', { reason: '  ' });
    await ok(moderator.who, 'POST', url, { reason: 'Kein Verstoss gegen die Regeln.' });
    // The person who reported learns that nothing was locked, not why (F-49, point 6).
    const answer = test.emails.sent.filter(
      (job) => job.to === reporter.email && job.kind !== 'sign_in_link',
    );
    expect(answer).toEqual([
      {
        kind: 'report_closed',
        to: reporter.email,
        locale: 'de-CH',
        outcome: 'dismissed',
        concerns: { type: 'post', name: expect.any(String) },
      },
    ]);
    expect(JSON.stringify(answer)).not.toContain('Kein Verstoss');
    await refused(moderator.who, 'POST', url, 409, 'report_closed', { reason: 'Nochmals.' });
    await refused(
      moderator.who,
      'POST',
      `/v1/admin/reports/${randomUUID()}/dismiss`,
      404,
      'not_found',
      {
        reason: 'Gibt es nicht.',
      },
    );
    const closed = await ok<{ items: QueueItem[] }>(
      moderator.who,
      'GET',
      '/v1/admin/queue?status=closed&limit=100',
    );
    expect(closed.items.find((item) => item.id === created.id)).toMatchObject({
      status: 'dismissed',
      overdue: false,
    });
  });

  it('draws a spot check of fresh uploads into the queue (A-2)', async () => {
    const moderator = await staff('moderator');
    await livePage();
    const drawn = await ok<{ drawn: number }>(moderator.who, 'POST', '/v1/admin/spot-checks');
    expect(drawn.drawn).toBeGreaterThanOrEqual(1);
    expect(drawn.drawn).toBeLessThanOrEqual(test.config.moderation.spotCheckSize);
    const queue = await ok<{ items: QueueItem[] }>(
      moderator.who,
      'GET',
      '/v1/admin/queue?limit=100',
    );
    expect(queue.items.some((item) => item.kind === 'spot_check')).toBe(true);
  });
});

interface LockResult {
  actionId: string;
  closedReports: number;
  endedSessions: number;
  notified: boolean;
}

describe('appeals against a lock (F-49, point 5)', () => {
  /** Locks the page's post and returns the key of its appeal from the e-mail. */
  async function lockWithAppeal(moderator: { who: Identity }) {
    const page = await livePage();
    await ok(moderator.who, 'POST', '/v1/admin/locks', {
      target: postRef(page),
      reason: 'Fremde Musik ohne Rechte.',
    });
    const mail = mailsTo(page.owner.email).at(-1);
    const url = new URL(mail?.appeal?.url ?? 'http://x/');
    const token = new URLSearchParams(url.hash.slice(1)).get('token') ?? '';
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    return { page, token };
  }

  it('lets the person concerned file one appeal with the link of the e-mail', async () => {
    const moderator = await staff('moderator');
    const { page, token } = await lockWithAppeal(moderator);
    const view = await ok<{ state: string; targetName: string; lockReason: string }>(
      ANONYMOUS,
      'GET',
      `/v1/appeals/${token}`,
    );
    expect(view).toMatchObject({
      target: { type: 'post' },
      state: 'open',
      targetName: 'Skizzen aus dem Norden',
      lockReason: 'Fremde Musik ohne Rechte.',
      text: null,
    });
    expect(JSON.stringify(view)).not.toContain(moderator.email);
    await refused(ANONYMOUS, 'POST', `/v1/appeals/${token}`, 422, 'text_missing', {
      text: ' ',
    });
    const filed = await send(ANONYMOUS, 'POST', `/v1/appeals/${token}`, {
      text: '  Die Musik ist von mir.\r\n',
    });
    expect(filed.statusCode, filed.body).toBe(201);
    expect(filed.json()).toMatchObject({ state: 'filed', text: 'Die Musik ist von mir.' });
    await refused(ANONYMOUS, 'POST', `/v1/appeals/${token}`, 409, 'appeal_closed', {
      text: 'Noch einmal.',
    });
    await refused(ANONYMOUS, 'GET', `/v1/appeals/${'A'.repeat(43)}`, 404, 'not_found');
    await refused(ANONYMOUS, 'GET', `/v1/appeals/kurz`, 404, 'not_found');

    const queue = await ok<{ items: { id: string; text: string; lockedBy: { id: string } }[] }>(
      moderator.who,
      'GET',
      '/v1/admin/appeals?limit=100',
    );
    const appeal = queue.items.find(
      (item) => item.text === 'Die Musik ist von mir.' && item.lockedBy.id === moderator.id,
    );
    expect(appeal).toMatchObject({
      target: postRef(page),
      pageName: expect.any(String),
      lockHolds: true,
      outcome: null,
    });

    // Not by the person who locked.
    await refused(
      moderator.who,
      'POST',
      `/v1/admin/appeals/${appeal?.id}/decide`,
      409,
      'same_person',
      { outcome: 'rejected', reason: 'Bleibt.' },
    );
    const other = await staff('moderator');
    await refused(
      other.who,
      'POST',
      `/v1/admin/appeals/${appeal?.id}/decide`,
      422,
      'reason_missing',
      {
        outcome: 'rejected',
        reason: ' ',
      },
    );
    expect(
      await ok(other.who, 'POST', `/v1/admin/appeals/${appeal?.id}/decide`, {
        outcome: 'rejected',
        reason: 'Die Rechte liegen beim Label.',
      }),
    ).toEqual({ unlocked: false, notified: true });
    expect(test.emails.sent.filter((job) => job.to === page.owner.email).at(-1)).toEqual({
      kind: 'appeal_rejected',
      to: page.owner.email,
      locale: 'de-CH',
      concerns: { type: 'post', name: 'Skizzen aus dem Norden' },
      reason: 'Die Rechte liegen beim Label.',
    });
    await refused(
      other.who,
      'POST',
      `/v1/admin/appeals/${appeal?.id}/decide`,
      409,
      'appeal_decided',
      {
        outcome: 'granted',
        reason: 'Doch.',
      },
    );
    expect(await ok(ANONYMOUS, 'GET', `/v1/appeals/${token}`)).toMatchObject({
      state: 'decided',
      outcome: 'rejected',
      decisionReason: 'Die Rechte liegen beim Label.',
    });
    await refused(other.who, 'POST', `/v1/admin/appeals/${randomUUID()}/decide`, 404, 'not_found', {
      outcome: 'rejected',
      reason: 'Gibt es nicht.',
    });
  });

  it('lifts the lock when another person grants the appeal', async () => {
    const moderator = await staff('moderator');
    const { page, token } = await lockWithAppeal(moderator);
    await ok(ANONYMOUS, 'POST', `/v1/appeals/${token}`, { text: 'Die Musik ist von mir.' });
    const admin = await staff('admin');
    const queue = await ok<{ items: { id: string; text: string; lockedBy: { id: string } }[] }>(
      admin.who,
      'GET',
      '/v1/admin/appeals?limit=100',
    );
    const appeal = queue.items.find((item) => item.lockedBy.id === moderator.id);
    expect(
      await ok(admin.who, 'POST', `/v1/admin/appeals/${appeal?.id}/decide`, {
        outcome: 'granted',
        reason: 'Die Lizenz liegt vor.',
      }),
    ).toEqual({ unlocked: true, notified: true });
    expect(mailsTo(page.owner.email).at(-1)).toMatchObject({
      action: 'unlock',
      reason: 'Die Lizenz liegt vor.',
    });
    const post = await client.post.findUniqueOrThrow({ where: { id: page.postId } });
    expect(post.lockedAt).toBeNull();
    expect(await ok(ANONYMOUS, 'GET', `/v1/appeals/${token}`)).toMatchObject({
      state: 'decided',
      outcome: 'granted',
    });
    const decided = await ok<{ items: { id: string; decidedBy: { id: string } }[] }>(
      admin.who,
      'GET',
      '/v1/admin/appeals?status=decided&limit=100',
    );
    expect(decided.items.find((item) => item.id === appeal?.id)).toMatchObject({
      decidedBy: { id: admin.id },
    });
  });

  it('closes the appeal once the lock is lifted another way', async () => {
    const moderator = await staff('moderator');
    const { page, token } = await lockWithAppeal(moderator);
    await ok(moderator.who, 'POST', '/v1/admin/unlocks', {
      target: postRef(page),
      reason: 'Versehen.',
    });
    expect(await ok(ANONYMOUS, 'GET', `/v1/appeals/${token}`)).toMatchObject({ state: 'lifted' });
    await refused(ANONYMOUS, 'POST', `/v1/appeals/${token}`, 409, 'appeal_closed', {
      text: 'Zu spät.',
    });
  });
});

describe('locks and their reason (A-4)', () => {
  it('locks a reported post, tells the owner why, and lifts the lock again', async () => {
    const moderator = await staff('moderator');
    const page = await livePage('en');
    const reporter = await person();
    const reported = await report(reporter.who, postRef(page));

    const locked = await ok<LockResult>(moderator.who, 'POST', '/v1/admin/locks', {
      target: postRef(page),
      reason: '  Das Bild zeigt eine fremde Person ohne Zustimmung.\n',
      reportId: reported.id,
    });
    expect(locked).toMatchObject({ closedReports: 1, endedSessions: 0, notified: true });
    expect(mailsTo(page.owner.email).at(-1)).toEqual({
      kind: 'moderation_notice',
      to: page.owner.email,
      locale: 'en',
      action: 'lock',
      concerns: { type: 'post', name: 'Skizzen aus dem Norden' },
      reason: 'Das Bild zeigt eine fremde Person ohne Zustimmung.',
      // The link to appeal the lock (F-49, point 5), with its key after `#`.
      appeal: {
        url: expect.stringMatching(/^http.+\/widerspruch#token=[A-Za-z0-9_-]{43}$/),
        expiresAt: expect.any(String),
        timeZone: 'Europe/Zurich',
      },
    });
    // The person who reported learns that it is dealt with, without the reason.
    expect(test.emails.sent.filter((job) => job.to === reporter.email).at(-1)).toEqual({
      kind: 'report_closed',
      to: reporter.email,
      locale: 'de-CH',
      outcome: 'locked',
      concerns: { type: 'post', name: 'Skizzen aus dem Norden' },
    });
    await refused(moderator.who, 'POST', '/v1/admin/locks', 409, 'already_locked', {
      target: postRef(page),
      reason: 'Nochmals.',
    });

    // The team sees why, cannot change it, and may delete it.
    const notices = await ok<{ posts: { id: string; reason: string }[] }>(
      page.owner.who,
      'GET',
      `/v1/creators/${page.creatorId}/locks`,
    );
    expect(notices.posts).toEqual([
      expect.objectContaining({
        id: page.postId,
        reason: 'Das Bild zeigt eine fremde Person ohne Zustimmung.',
      }),
    ]);
    const outsider = await person();
    await refused(outsider.who, 'GET', `/v1/creators/${page.creatorId}/locks`, 404, 'not_found');

    const history = await ok<{ state: { lockedAt: string | null }; history: { kind: string }[] }>(
      moderator.who,
      'GET',
      `/v1/admin/targets?type=post&id=${page.postId}&creatorId=${page.creatorId}`,
    );
    expect(history.state.lockedAt).not.toBeNull();
    expect(history.history.map((entry) => entry.kind)).toEqual(['lock']);

    await ok(moderator.who, 'POST', '/v1/admin/unlocks', {
      target: postRef(page),
      reason: 'Die Person hat zugestimmt.',
    });
    expect(mailsTo(page.owner.email).at(-1)).toMatchObject({
      action: 'unlock',
      concerns: { type: 'post', name: 'Skizzen aus dem Norden' },
      reason: 'Die Person hat zugestimmt.',
    });
    await refused(moderator.who, 'POST', '/v1/admin/unlocks', 409, 'not_locked', {
      target: postRef(page),
      reason: 'Nochmals.',
    });
    expect(
      (
        await ok<{ history: { kind: string }[] }>(
          moderator.who,
          'GET',
          `/v1/admin/targets?type=post&id=${page.postId}&creatorId=${page.creatorId}`,
        )
      ).history.map((entry) => entry.kind),
    ).toEqual(['unlock', 'lock']);
    await refused(
      moderator.who,
      'GET',
      `/v1/admin/targets?type=post&id=${page.postId}`,
      422,
      'creator_missing',
    );
  });

  it('takes effect at once: the post, the search and the upload link show nothing more', async () => {
    const moderator = await staff('moderator');
    const page = await livePage();
    const fan = await person();
    const posts = `/v1/pages/${page.address}/posts`;
    const search = `${posts}?q=Skizzen`;
    const file = `/v1/creators/${page.creatorId}/media/${page.pictureId}/files/original`;
    const ids = async (who: Identity, url: string) =>
      (await ok<{ posts: { id: string }[] }>(who, 'GET', url)).posts.map((post) => post.id);

    expect(await ids(fan.who, posts)).toEqual([page.postId]);
    expect(await ids(ANONYMOUS, search)).toEqual([page.postId]);
    expect((await send(fan.who, 'GET', file)).statusCode).toBe(302);

    await ok(moderator.who, 'POST', '/v1/admin/locks', {
      target: postRef(page),
      reason: 'Fremdes Bild.',
    });
    for (const who of [fan.who, ANONYMOUS, page.owner.who]) {
      expect(await ids(who, posts)).toEqual([]);
      expect(await ids(who, search)).toEqual([]);
      expect((await send(who, 'GET', file)).statusCode).toBe(404);
    }
    // The lock is in the audit log with who, what and why, and the admin's
    // log shows it (criterion 13).
    expect(await auditOf('moderation.lock', page.postId)).toMatchObject([
      {
        actorUserId: moderator.id,
        targetType: 'post',
        creatorId: page.creatorId,
        reason: 'Fremdes Bild.',
      },
    ]);
    const admin = await staff('admin');
    const logged = await ok<{ entries: { action: string; actorUserId: string; reason: string }[] }>(
      admin.who,
      'GET',
      `/v1/admin/audit?action=moderation.lock&actorUserId=${moderator.id}`,
    );
    expect(logged.entries).toMatchObject([
      { action: 'moderation.lock', actorUserId: moderator.id, reason: 'Fremdes Bild.' },
    ]);

    // A locked page is gone for everyone but its team, with its uploads.
    await ok(moderator.who, 'POST', '/v1/admin/unlocks', {
      target: postRef(page),
      reason: 'Geklärt.',
    });
    expect(await ids(fan.who, search)).toEqual([page.postId]);
    await ok(moderator.who, 'POST', '/v1/admin/locks', {
      target: { type: 'page', creatorId: page.creatorId, id: page.creatorId },
      reason: 'Die Seite gibt sich als jemand anderes aus.',
    });
    for (const who of [fan.who, ANONYMOUS]) {
      await refused(who, 'GET', `/v1/pages/${page.address}`, 404, 'not_found');
      await refused(who, 'GET', search, 404, 'not_found');
      expect((await send(who, 'GET', file)).statusCode).toBe(404);
    }
  });

  it('keeps locked content as the moderation found it, but lets the team delete it', async () => {
    const moderator = await staff('moderator');
    const page = await livePage();
    await ok(moderator.who, 'POST', '/v1/admin/locks', {
      target: { type: 'product', creatorId: page.creatorId, id: page.productId },
      reason: 'Die Vorlage gehört jemand anderem.',
    });
    await ok(moderator.who, 'POST', '/v1/admin/locks', {
      target: postRef(page),
      reason: 'Fremdes Bild.',
    });
    const post = `/v1/creators/${page.creatorId}/posts/${page.postId}`;
    const access = { audience: 'public', tierIds: [], single: false, later: null };
    await refused(page.owner.who, 'PUT', post, 409, 'locked', {
      kind: 'text',
      title: 'Neu',
      body: { free: 'Neu', locked: '' },
      media: [],
      pollOptions: [],
      linkUrl: null,
      access,
      priceKind: 'fixed',
      prices: [],
      status: 'published',
      publishAt: null,
      visibility: 'glass',
      glass: null,
      tags: [],
      collectionIds: [],
      email: false,
    });
    await refused(
      page.owner.who,
      'PUT',
      `/v1/creators/${page.creatorId}/posts/bulk`,
      409,
      'locked',
      {
        postIds: [page.postId],
        access,
        priceKind: 'fixed',
        prices: [],
      },
    );
    await refused(
      page.owner.who,
      'PUT',
      `/v1/creators/${page.creatorId}/products/${page.productId}`,
      409,
      'locked',
      {
        name: 'Neu',
        description: '',
        priceKind: 'fixed',
        prices: [{ currency: 'CHF', amount: 900, suggestedAmount: null, converted: false }],
        fileIds: [],
        licenseKeys: [],
      },
    );
    expect((await send(page.owner.who, 'DELETE', post)).statusCode).toBe(200);
    expect(
      (
        await send(
          page.owner.who,
          'DELETE',
          `/v1/creators/${page.creatorId}/products/${page.productId}`,
        )
      ).statusCode,
    ).toBe(200);
  });

  it('refuses a lock without a reason, or with a report on something else', async () => {
    const moderator = await staff('moderator');
    const page = await livePage();
    const other = await livePage();
    const reported = await report((await person()).who, postRef(other));
    await refused(moderator.who, 'POST', '/v1/admin/locks', 422, 'reason_missing', {
      target: postRef(page),
      reason: '',
    });
    await refused(moderator.who, 'POST', '/v1/admin/locks', 422, 'reason_too_long', {
      target: postRef(page),
      reason: 'x'.repeat(2001),
    });
    await refused(moderator.who, 'POST', '/v1/admin/locks', 409, 'report_mismatch', {
      target: postRef(page),
      reason: 'Falsche Meldung.',
      reportId: reported.id,
    });
    await refused(moderator.who, 'POST', '/v1/admin/locks', 404, 'not_found', {
      target: { type: 'post', creatorId: page.creatorId, id: randomUUID() },
      reason: 'Gibt es nicht.',
    });
  });

  it('locks an account: its sessions end and it is told why', async () => {
    const moderator = await staff('moderator');
    const page = await livePage();
    const locked = await ok<LockResult>(moderator.who, 'POST', '/v1/admin/locks', {
      target: { type: 'user', id: page.owner.id },
      reason: 'Wiederholter Betrug.',
    });
    expect(locked.endedSessions).toBeGreaterThanOrEqual(1);
    expect(locked.notified).toBe(true);
    expect(mailsTo(page.owner.email).at(-1)).toMatchObject({
      action: 'lock',
      concerns: { type: 'account' },
      reason: 'Wiederholter Betrug.',
    });
    expect(
      (await send(page.owner.who, 'GET', `/v1/creators/${page.creatorId}/locks`)).statusCode,
    ).toBe(401);
    // Fans no longer find the page of a locked owner.
    expect((await send(ANONYMOUS, 'GET', `/v1/pages/${page.address}`)).statusCode).toBe(404);
    await ok(moderator.who, 'POST', '/v1/admin/unlocks', {
      target: { type: 'user', id: page.owner.id },
      reason: 'Geklärt.',
    });
    expect((await send(ANONYMOUS, 'GET', `/v1/pages/${page.address}`)).statusCode).toBe(200);
  });

  it('never lets staff lock themselves, and lets only an admin lock staff', async () => {
    const moderator = await staff('moderator');
    const other = await staff('moderator');
    const admin = await staff('admin');
    await refused(moderator.who, 'POST', '/v1/admin/locks', 409, 'own_account', {
      target: { type: 'user', id: moderator.id },
      reason: 'Selbst.',
    });
    await refused(moderator.who, 'POST', '/v1/admin/locks', 403, 'staff_only', {
      target: { type: 'user', id: other.id },
      reason: 'Kollege.',
    });
    await refused(moderator.who, 'POST', '/v1/admin/unlocks', 403, 'staff_only', {
      target: { type: 'user', id: admin.id },
      reason: 'Chefin.',
    });
    await ok(admin.who, 'POST', '/v1/admin/locks', {
      target: { type: 'user', id: other.id },
      reason: 'Missbrauch der Rolle.',
    });
    expect((await send(other.who, 'GET', '/v1/admin/queue')).statusCode).toBe(401);
  });
});

describe('emptying the CDN after a lock (section 29)', () => {
  const purges = (from: number) =>
    test.mediaJobs.queued.slice(from).filter((job) => job.kind === 'purge');

  it('empties a locked page’s pictures, and nothing for content without them', async () => {
    const moderator = await staff('moderator');
    const page = await livePage();
    const pageRef = { type: 'page', creatorId: page.creatorId, id: page.creatorId };

    let from = test.mediaJobs.queued.length;
    await ok(moderator.who, 'POST', '/v1/admin/locks', { target: postRef(page), reason: 'Bild.' });
    await ok(moderator.who, 'POST', '/v1/admin/locks', {
      target: { type: 'product', creatorId: page.creatorId, id: page.productId },
      reason: 'Vorlage.',
    });
    expect(purges(from)).toEqual([]);

    from = test.mediaJobs.queued.length;
    await ok(moderator.who, 'POST', '/v1/admin/locks', { target: pageRef, reason: 'Falsch.' });
    expect(purges(from)).toEqual([{ kind: 'purge', creatorId: page.creatorId, mediaId: null }]);

    // Unlocking needs no purge: a refused picture was never cached.
    from = test.mediaJobs.queued.length;
    await ok(moderator.who, 'POST', '/v1/admin/unlocks', { target: pageRef, reason: 'Geklärt.' });
    expect(purges(from)).toEqual([]);
  });

  it('empties the pictures of every page a locked account owns', async () => {
    const moderator = await staff('moderator');
    const page = await livePage();
    const from = test.mediaJobs.queued.length;
    await ok(moderator.who, 'POST', '/v1/admin/locks', {
      target: { type: 'user', id: page.owner.id },
      reason: 'Betrug.',
    });
    expect(purges(from)).toEqual([{ kind: 'purge', creatorId: page.creatorId, mediaId: null }]);

    // An account without a page has no picture in caches.
    const fan = await person();
    const before = test.mediaJobs.queued.length;
    await ok(moderator.who, 'POST', '/v1/admin/locks', {
      target: { type: 'user', id: fan.id },
      reason: 'Spam.',
    });
    expect(purges(before)).toEqual([]);
  });
});

describe('looking at reported content (A-3)', () => {
  it('shows content under review whole, logs each look, and nothing else', async () => {
    const moderator = await staff('moderator');
    const page = await livePage();
    const url = `/v1/admin/content/post/${page.creatorId}/${page.postId}`;
    await refused(moderator.who, 'GET', url, 404, 'not_found');
    await report((await person()).who, postRef(page));
    const seen = await ok<{
      type: string;
      lockedBody: string;
      files: { id: string; variants: string[] }[];
    }>(moderator.who, 'GET', url);
    expect(seen).toMatchObject({
      type: 'post',
      title: 'Skizzen aus dem Norden',
      lockedBody: 'Der Rest für alle, die mehr sehen wollen.',
      files: [{ id: page.pictureId, variants: ['original'] }],
    });
    const looks = await client.auditLog.findMany({
      where: { action: 'moderation.content_viewed', actorUserId: moderator.id },
    });
    expect(looks.length).toBeGreaterThanOrEqual(1);

    const file = await send(
      moderator.who,
      'GET',
      `/v1/admin/media/${page.creatorId}/${page.pictureId}/original`,
    );
    expect(file.statusCode).toBe(302);
    expect(file.headers.location).toContain(page.pictureId);
    expect(file.headers['cache-control']).toBe('private, no-store');
    await refused(
      moderator.who,
      'GET',
      `/v1/admin/media/${page.creatorId}/${page.pictureId}/w480`,
      404,
      'not_found',
    );

    const product = `/v1/admin/content/product/${page.creatorId}/${page.productId}`;
    await refused(moderator.who, 'GET', product, 404, 'not_found');
    await ok(moderator.who, 'POST', '/v1/admin/locks', {
      target: { type: 'product', creatorId: page.creatorId, id: page.productId },
      reason: 'Fremde Vorlage.',
    });
    expect(await ok(moderator.who, 'GET', product)).toMatchObject({
      type: 'product',
      name: 'Druckvorlage',
      description: 'Eine Vorlage zum Ausdrucken.',
    });

    const reportedPage = `/v1/admin/content/page/${page.creatorId}/${page.creatorId}`;
    await refused(moderator.who, 'GET', reportedPage, 404, 'not_found');
    await report((await person()).who, {
      type: 'page',
      creatorId: page.creatorId,
      id: page.creatorId,
    });
    expect(await ok(moderator.who, 'GET', reportedPage)).toMatchObject({
      type: 'page',
      name: 'Atelier Nordlicht',
      lockedAt: null,
    });
  });
});

describe('the support view (A-7)', () => {
  it('shows one account read-only, for a reason, and logs each look', async () => {
    const admin = await staff('admin');
    const page = await livePage();
    const url = '/v1/admin/accounts/lookup';
    await refused(admin.who, 'POST', url, 422, 'reason_missing', {
      account: page.owner.email,
      reason: ' ',
    });
    const byEmail = await ok<{
      id: string;
      factors: { passkeys: number; totp: boolean };
      creators: { creatorId: string; role: string; slug: string; pageName: string | null }[];
    }>(admin.who, 'POST', url, {
      account: page.owner.email.toUpperCase(),
      reason: 'Anfrage per E-Mail vom 11.12.',
    });
    expect(byEmail).toMatchObject({
      id: page.owner.id,
      factors: { passkeys: 0, totp: false, recoveryCodesLeft: 0 },
      creators: [
        {
          creatorId: page.creatorId,
          role: 'owner',
          slug: page.address,
          pageName: 'Atelier Nordlicht',
          payout: { account: null, candidate: null },
        },
      ],
    });
    const byId = await ok<{ email: string }>(admin.who, 'POST', url, {
      account: page.owner.id,
      reason: 'Rückfrage.',
    });
    expect(byId.email).toBe(page.owner.email);
    await refused(admin.who, 'POST', url, 404, 'not_found', {
      account: 'niemand@example.test',
      reason: 'Suche.',
    });

    const looks = await client.auditLog.findMany({
      where: { action: 'support.account_viewed', actorUserId: admin.id },
      orderBy: { occurredAt: 'asc' },
    });
    expect(looks.map((look) => [look.reason, look.metadata])).toEqual([
      ['Anfrage per E-Mail vom 11.12.', { found: true }],
      ['Rückfrage.', { found: true }],
      ['Suche.', { found: false }],
    ]);
  });
});

describe('the plan in the support view (F-12)', () => {
  it('shows the plan and lets an admin set it, with a reason in the log', async () => {
    const admin = await staff('admin');
    const moderator = await staff('moderator');
    const page = await livePage();
    const look = async () =>
      (
        await ok<{ creators: { creatorId: string; plan: string }[] }>(
          admin.who,
          'POST',
          '/v1/admin/accounts/lookup',
          { account: page.owner.email, reason: 'Tarif prüfen.' },
        )
      ).creators;
    expect(await look()).toMatchObject([{ creatorId: page.creatorId, plan: 'standard' }]);

    const url = `/v1/admin/creators/${page.creatorId}/plan`;
    await refused(moderator.who, 'PUT', url, 403, 'staff_only', {
      plan: 'pro',
      reason: 'Vertrag vom 15.12.',
    });
    // The creator does not book Pro: the admin area turns them away at its door.
    await refused(page.owner.who, 'PUT', url, 403, 'second_factor_setup_required', {
      plan: 'pro',
      reason: 'Selbst gebucht.',
    });
    await refused(admin.who, 'PUT', url, 422, 'reason_missing', { plan: 'pro', reason: ' ' });
    await refused(
      admin.who,
      'PUT',
      `/v1/admin/creators/${crypto.randomUUID()}/plan`,
      404,
      'not_found',
      { plan: 'pro', reason: 'Vertrag vom 15.12.' },
    );
    expect(await ok(admin.who, 'PUT', url, { plan: 'pro', reason: 'Vertrag vom 15.12.' })).toEqual({
      plan: 'pro',
      changed: true,
    });
    expect(await ok(admin.who, 'PUT', url, { plan: 'pro', reason: 'Nochmals.' })).toEqual({
      plan: 'pro',
      changed: false,
    });
    expect(await look()).toMatchObject([{ creatorId: page.creatorId, plan: 'pro' }]);

    const logged = await client.auditLog.findMany({
      where: { action: 'plan.changed', targetId: page.creatorId },
    });
    expect(logged).toMatchObject([
      {
        actorUserId: admin.id,
        creatorId: page.creatorId,
        reason: 'Vertrag vom 15.12.',
        metadata: { from: 'standard', to: 'pro' },
      },
    ]);
  });
});

describe('the birth date in the support view (F-37)', () => {
  it('shows it, fixed once the payout is set up, and lets an admin allow one change', async () => {
    const admin = await staff('admin');
    const moderator = await staff('moderator');
    const page = await livePage();
    await client.user.update({
      where: { id: page.owner.id },
      data: { birthDate: new Date('1990-04-02T00:00:00Z') },
    });
    const look = () =>
      ok<{ birthDate: { date: string | null; fixed: boolean; unlocked: boolean } }>(
        admin.who,
        'POST',
        '/v1/admin/accounts/lookup',
        { account: page.owner.email, reason: 'Korrektur des Geburtsdatums.' },
      );
    expect((await look()).birthDate).toEqual({ date: '1990-04-02', fixed: false, unlocked: false });
    await openPayoutAccount(db.forCreator(page.creatorId), {
      providerAccountId: unique('acct'),
      holder: 'creator',
      guardianConsentId: null,
      country: 'CH',
      state: {
        transfers: 'active',
        payouts: 'active',
        actionNeeded: false,
        deadline: null,
        reasons: [],
        closed: false,
      },
      candidate: false,
      at: new Date(),
    });
    expect((await look()).birthDate).toEqual({ date: '1990-04-02', fixed: true, unlocked: false });

    const url = `/v1/admin/accounts/${page.owner.id}/birth-date/unlock`;
    await refused(moderator.who, 'POST', url, 403, 'staff_only', { reason: 'Ausweis geprüft.' });
    await refused(admin.who, 'POST', url, 422, 'reason_missing', { reason: ' ' });
    await refused(
      admin.who,
      'POST',
      `/v1/admin/accounts/${crypto.randomUUID()}/birth-date/unlock`,
      404,
      'not_found',
      { reason: 'Ausweis geprüft.' },
    );
    expect(await ok(admin.who, 'POST', url, { reason: 'Ausweis geprüft.' })).toEqual({
      unlocked: true,
    });
    expect((await look()).birthDate).toEqual({ date: '1990-04-02', fixed: true, unlocked: true });
    const logged = await client.auditLog.findFirstOrThrow({
      where: { action: 'support.birth_date_unlocked', targetId: page.owner.id },
    });
    expect(logged).toMatchObject({ actorUserId: admin.id, reason: 'Ausweis geprüft.' });
  });
});

describe('a lost second factor in the support view (F-34)', () => {
  it('shows the factors and lets an admin reset them after an identity check', async () => {
    const admin = await staff('admin');
    const other = await staff('admin');
    const moderator = await staff('moderator');
    const page = await livePage();
    const userId = page.owner.id;
    await client.passkey.create({
      data: {
        userId,
        credentialId: Buffer.from(crypto.randomUUID()),
        publicKey: Buffer.from('key'),
        counter: 0n,
        transports: [],
        deviceType: 'multiDevice',
        backedUp: true,
      },
    });
    await db.accounts.issueFirstRecoveryCodes(
      userId,
      Array.from({ length: 10 }, () =>
        new Uint8Array(32).map(() => Math.floor(Math.random() * 256)),
      ),
      new Date(),
    );
    const look = () =>
      ok<{ factors: { passkeys: number; totp: boolean; recoveryCodesLeft: number } }>(
        admin.who,
        'POST',
        '/v1/admin/accounts/lookup',
        { account: page.owner.email, reason: 'Gerät verloren.' },
      );
    expect((await look()).factors).toEqual({ passkeys: 1, totp: false, recoveryCodesLeft: 10 });

    const url = `/v1/admin/accounts/${userId}/second-factor/reset`;
    const reason = { reason: 'Ausweis per Videoanruf geprüft.' };
    await refused(moderator.who, 'POST', url, 403, 'staff_only', reason);
    await refused(admin.who, 'POST', url, 422, 'reason_missing', { reason: ' ' });
    await refused(
      admin.who,
      'POST',
      `/v1/admin/accounts/${crypto.randomUUID()}/second-factor/reset`,
      404,
      'not_found',
      reason,
    );
    // Nobody resets their own way in.
    await refused(
      admin.who,
      'POST',
      `/v1/admin/accounts/${admin.id}/second-factor/reset`,
      409,
      'own_account',
      reason,
    );
    expect(await ok(admin.who, 'POST', url, reason)).toEqual({ reset: true });
    expect((await look()).factors).toEqual({ passkeys: 0, totp: false, recoveryCodesLeft: 0 });
    // Every device of the person is signed out.
    expect(await client.session.count({ where: { userId, revokedAt: null } })).toBe(0);
    const logged = await client.auditLog.findFirstOrThrow({
      where: { action: 'support.second_factor_reset', targetId: userId },
    });
    expect(logged).toMatchObject({ actorUserId: admin.id, reason: reason.reason });
    // The other admin can do it for the first one.
    expect(
      await ok(other.who, 'POST', `/v1/admin/accounts/${admin.id}/second-factor/reset`, reason),
    ).toEqual({ reset: true });
  });
});

describe('the identity check in the support view (A-1)', () => {
  it('shows the payout account as the provider reports it, with its reasons', async () => {
    const admin = await staff('admin');
    const page = await livePage();
    const deadline = new Date('2027-01-15T00:00:00.000Z');
    await openPayoutAccount(db.forCreator(page.creatorId), {
      providerAccountId: unique('acct'),
      holder: 'creator',
      guardianConsentId: null,
      country: 'CH',
      state: {
        transfers: 'pending',
        payouts: 'pending',
        actionNeeded: true,
        deadline,
        reasons: ['requirements_past_due'],
        closed: false,
      },
      candidate: false,
      at: new Date(),
    });
    const view = await ok<{
      creators: { payout: { account: Record<string, unknown> | null; candidate: null } }[];
    }>(admin.who, 'POST', '/v1/admin/accounts/lookup', {
      account: page.owner.email,
      reason: 'Frage zur Auszahlung.',
    });
    expect(view.creators[0]?.payout).toEqual({
      account: {
        holder: 'creator',
        country: 'CH',
        state: 'incomplete',
        payoutsPaused: false,
        actionNeeded: true,
        deadline: deadline.toISOString(),
        reasons: ['requirements_past_due'],
        syncedAt: expect.any(String),
        newAccountAllowed: false,
      },
      candidate: null,
    });
  });
});

describe('switches (A-9)', () => {
  it('switches uploads and new pages off for everyone, and on again', async () => {
    const admin = await staff('admin');
    const listed = await ok<{ switches: { key: string; enabled: boolean }[] }>(
      admin.who,
      'GET',
      '/v1/admin/switches',
    );
    expect(listed.switches.map((entry) => entry.key).sort()).toEqual([
      'broadcasts',
      'channels',
      'creator_signup',
      'forum',
      'post_mailings',
      'uploads',
    ]);
    await refused(admin.who, 'PUT', '/v1/admin/switches/uploads', 422, 'reason_missing', {
      enabled: false,
      reason: '',
    });
    await refused(admin.who, 'PUT', '/v1/admin/switches/checkout', 400, 'validation_failed', {
      enabled: false,
      reason: 'Gibt es nicht.',
    });

    const page = await livePage();
    const upload = {
      purpose: 'image',
      fileName: 'neu.jpg',
      contentType: 'image/jpeg',
      byteSize: 1024,
    };
    const switched = await ok<{ enabled: boolean }>(
      admin.who,
      'PUT',
      '/v1/admin/switches/uploads',
      {
        enabled: false,
        reason: 'Virenprüfung ausgefallen.',
      },
    );
    expect(switched.enabled).toBe(false);
    try {
      await refused(
        page.owner.who,
        'POST',
        `/v1/creators/${page.creatorId}/media`,
        503,
        'switched_off',
        upload,
      );
    } finally {
      await ok(admin.who, 'PUT', '/v1/admin/switches/uploads', {
        enabled: true,
        reason: 'Wieder in Betrieb.',
      });
    }
    expect(
      (await send(page.owner.who, 'POST', `/v1/creators/${page.creatorId}/media`, upload))
        .statusCode,
    ).toBe(201);

    const newcomer = await person();
    const step = {
      name: 'Neue Seite',
      address: unique('neu'),
      birthDate: { day: '2', month: '4', year: '1990' },
      measurementConsent: false,
      patreonMovePlanned: false,
    };
    await ok(admin.who, 'PUT', '/v1/admin/switches/creator_signup', {
      enabled: false,
      reason: 'Zu viele Spam-Seiten.',
    });
    try {
      await refused(newcomer.who, 'PUT', '/v1/onboarding/name', 503, 'switched_off', step);
      expect(await client.creatorMember.count({ where: { userId: newcomer.id } })).toBe(0);
    } finally {
      await ok(admin.who, 'PUT', '/v1/admin/switches/creator_signup', {
        enabled: true,
        reason: 'Spam gestoppt.',
      });
    }
    await ok(newcomer.who, 'PUT', '/v1/onboarding/name', step);
    expect(
      await client.auditLog.count({ where: { action: 'feature_flag.set', actorUserId: admin.id } }),
    ).toBe(4);
  });
});

describe('system messages (A-9)', () => {
  interface Shown {
    messages: { id: string; textDe: string; textEn: string }[];
  }

  it('shows a message on every page until it is ended', async () => {
    const admin = await staff('admin');
    const url = '/v1/admin/system-messages';
    await refused(admin.who, 'POST', url, 422, 'text_en_missing', {
      textDe: 'Wartung heute Abend.',
      textEn: ' ',
    });
    await refused(admin.who, 'POST', url, 422, 'ends_in_past', {
      textDe: 'Vorbei.',
      textEn: 'Over.',
      startsAt: new Date(Date.now() - 7_200_000).toISOString(),
      endsAt: new Date(Date.now() - 3_600_000).toISOString(),
    });
    await refused(admin.who, 'POST', url, 422, 'ends_before_start', {
      textDe: 'Verdreht.',
      textEn: 'Twisted.',
      startsAt: new Date(Date.now() + 7_200_000).toISOString(),
      endsAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    const created = await ok<{ id: string }>(admin.who, 'POST', url, {
      textDe: 'Heute ab 22 Uhr kurze Wartung.',
      textEn: 'Short maintenance tonight from 10 pm.',
    });
    const later = await ok<{ id: string }>(admin.who, 'POST', url, {
      textDe: 'Morgen neue Funktionen.',
      textEn: 'New features tomorrow.',
      startsAt: new Date(Date.now() + 86_400_000).toISOString(),
    });

    const shown = await ok<Shown>(ANONYMOUS, 'GET', '/v1/system-messages');
    expect(shown.messages.map((message) => message.id)).toContain(created.id);
    expect(shown.messages.map((message) => message.id)).not.toContain(later.id);
    const listed = await ok<Shown>(admin.who, 'GET', url);
    expect(listed.messages.map((message) => message.id)).toEqual(
      expect.arrayContaining([created.id, later.id]),
    );

    expect((await send(admin.who, 'POST', `${url}/${created.id}/end`)).statusCode).toBe(204);
    await refused(admin.who, 'POST', `${url}/${created.id}/end`, 404, 'not_found');
    const after = await ok<Shown>(ANONYMOUS, 'GET', '/v1/system-messages');
    expect(after.messages.map((message) => message.id)).not.toContain(created.id);
  });
});

describe('the audit log (A-10)', () => {
  interface Page {
    entries: { id: string; action: string; actorUserId: string | null; reason: string }[];
    next: { beforeAt: string; beforeId: string } | null;
  }

  it('lists actions newest first, page by page, filtered', async () => {
    const admin = await staff('admin');
    for (const reason of ['Erster Grund.', 'Zweiter Grund.', 'Dritter Grund.']) {
      await ok(admin.who, 'PUT', '/v1/admin/switches/post_mailings', {
        enabled: reason !== 'Dritter Grund.',
        reason,
      });
    }
    const filter = `action=feature_flag.set&actorUserId=${admin.id}`;
    const first = await ok<Page>(admin.who, 'GET', `/v1/admin/audit?${filter}&limit=2`);
    expect(first.entries.map((entry) => entry.reason)).toEqual([
      'Dritter Grund.',
      'Zweiter Grund.',
    ]);
    expect(first.next).not.toBeNull();
    const cursor = first.next ?? { beforeAt: '', beforeId: '' };
    const second = await ok<Page>(
      admin.who,
      'GET',
      `/v1/admin/audit?${filter}&limit=2&beforeAt=${encodeURIComponent(cursor.beforeAt)}&beforeId=${cursor.beforeId}`,
    );
    expect(second.entries.map((entry) => entry.reason)).toEqual(['Erster Grund.']);
    expect(second.next).toBeNull();
    await refused(
      admin.who,
      'GET',
      `/v1/admin/audit?beforeId=${cursor.beforeId}`,
      422,
      'cursor_invalid',
    );
    await ok(admin.who, 'PUT', '/v1/admin/switches/post_mailings', {
      enabled: true,
      reason: 'Wieder an.',
    });
  });
});
