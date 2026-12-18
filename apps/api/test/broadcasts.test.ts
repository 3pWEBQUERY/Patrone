import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import {
  createPrismaClient,
  databaseFromClient,
  setPostRules,
  type Database,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { postPath } from '@aera/domain';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, signIn, type Identity } from './sign-in.js';

/**
 * Broadcasts through the API (§31 part 5b; PRD D-5; F-93): the team counts
 * and sends under «Community» within the day's limit, the worker gets the
 * job, and a fan reads what a page sent them under «Von {Seite}». Who a
 * broadcast reaches is the one access check's (packages/access); the
 * sending is the worker's (apps/worker).
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;
// 12:00 in Zurich on a winter day.
let clock = new Date('2026-12-18T11:00:00.000Z');
const at = (offset: number) => new Date(clock.getTime() + offset);

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  test = await createTestApp(
    { rateLimitPerMinute: 5000, logLevel: 'warn' },
    {
      db,
      pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
      now: () => clock,
    },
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
let addresses = 0;
const nextAddress = () => {
  addresses += 1;
  return `203.1.${Math.floor(addresses / 250)}.${(addresses % 250) + 1}`;
};

async function person(): Promise<Identity & { userId: string }> {
  const email = `${unique('fan')}@example.test`;
  const who = await signIn(test, email, { remoteAddress: nextAddress() });
  const user = await client.user.findUniqueOrThrow({ where: { email } });
  return { ...who, userId: user.id };
}

async function grant(userId: string, creatorId: string, tierId: string, startsAt = at(-DAY)) {
  await client.entitlement.create({
    data: {
      userId,
      creatorId,
      resourceType: 'tier',
      resourceId: tierId,
      sourceType: 'manual',
      startsAt,
    },
  });
}

/** A live page with Gold, Silber and a free tier, two members, a follower. */
async function page() {
  const owner = await client.user.create({ data: { email: `${unique('owner')}@example.test` } });
  const slug = unique('club');
  const row = await client.creator.create({
    data: { slug, types: ['video'], members: { create: { userId: owner.id, role: 'owner' } } },
  });
  const creatorId = row.id;
  const tenant = db.forCreator(creatorId);
  await tenant.page.create({ data: { creatorId, name: 'Mara Nord', publishedAt: at(-7 * DAY) } });
  const gold = await tenant.tier.create({ data: { creatorId, name: 'Gold', position: 0 } });
  const silver = await tenant.tier.create({ data: { creatorId, name: 'Silber', position: 1 } });
  const free = await tenant.tier.create({
    data: { creatorId, name: 'Follower', position: 2, kind: 'free' },
  });
  const [goldFan, silverFan, follower] = [await person(), await person(), await person()];
  await grant(goldFan.userId, creatorId, gold.id, at(-200 * DAY));
  await grant(silverFan.userId, creatorId, silver.id);
  await grant(follower.userId, creatorId, free.id);
  const team = await signIn(test, owner.email, { remoteAddress: nextAddress() });
  return { creatorId, slug, tenant, gold, silver, free, goldFan, silverFan, follower, team };
}

type Page = Awaited<ReturnType<typeof page>>;

function call(who: Identity, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) {
  return test.app.inject(
    as(who, {
      method,
      url,
      remoteAddress: nextAddress(),
      ...(payload === undefined ? {} : { payload: payload as object }),
    }),
  );
}

const count = (p: Page, who: Identity, audience: object) =>
  call(who, 'POST', `/v1/creators/${p.creatorId}/broadcasts/audience`, audience);
const send = (
  p: Page,
  who: Identity,
  text: string,
  audience: object = { group: 'members' },
  attachment: { mediaId: string } | null = null,
) => call(who, 'POST', `/v1/creators/${p.creatorId}/broadcasts`, { text, audience, attachment });

/** An upload of the page, ready unless said otherwise. */
async function upload(
  p: Page,
  purpose: 'image' | 'file' | 'video' = 'image',
  status: 'ready' | 'processing' = 'ready',
) {
  const type = { image: 'image/png', file: 'application/pdf', video: 'video/mp4' }[purpose];
  const owner = await client.creatorMember.findFirstOrThrow({ where: { creatorId: p.creatorId } });
  return p.tenant.media.create({
    data: {
      creatorId: p.creatorId,
      uploadedBy: owner.userId,
      purpose,
      status,
      fileName: purpose === 'file' ? 'Plan.pdf' : 'Bild.png',
      declaredType: type,
      contentType: type,
      byteSize: 4096n,
      variants: status === 'ready' ? [{ name: 'original', contentType: type, byteSize: 4096 }] : [],
      createdAt: at(-2 * DAY),
      uploadExpiresAt: at(-2 * DAY + HOUR),
      ...(status === 'ready' ? { processedAt: at(-2 * DAY + 2 * HOUR) } : {}),
    },
  });
}

describe('the team writes a broadcast (F-93)', () => {
  it('counts whom the conditions reach now, through the one access check', async () => {
    const p = await page();
    expect((await count(p, p.team, { group: 'members' })).json()).toEqual({ count: 2 });
    expect((await count(p, p.team, { group: 'tiers', tierIds: [p.gold.id] })).json()).toEqual({
      count: 1,
    });
    expect((await count(p, p.team, { group: 'followers' })).json()).toEqual({ count: 1 });
    expect((await count(p, p.team, { group: 'members', minMonths: 6 })).json()).toEqual({
      count: 1,
    });
    expect((await count(p, p.team, { group: 'members', bought: true })).json()).toEqual({
      count: 0,
    });
  });

  it('refuses conditions that do not fit the page', async () => {
    const p = await page();
    const other = await page();
    const codeOf = async (audience: object) => (await count(p, p.team, audience)).json().error.code;
    expect(await codeOf({ group: 'tiers', tierIds: [] })).toBe('broadcast_tiers_missing');
    expect(await codeOf({ group: 'tiers', tierIds: [other.gold.id] })).toBe(
      'broadcast_tiers_unknown',
    );
    // A free tier is not a paid tier.
    expect(await codeOf({ group: 'tiers', tierIds: [p.free.id] })).toBe('broadcast_tiers_unknown');
    expect(await codeOf({ group: 'members', tierIds: [p.gold.id] })).toBe(
      'broadcast_tiers_not_allowed',
    );
    expect(await codeOf({ group: 'followers', segment: 'new' })).toBe(
      'broadcast_segment_for_followers',
    );
    expect(await codeOf({ group: 'followers', minMonths: 3 })).toBe(
      'broadcast_months_for_followers',
    );
    expect((await count(p, p.team, { group: 'members', minMonths: 2 })).statusCode).toBe(400);
  });

  it('is the team’s only', async () => {
    const p = await page();
    for (const who of [ANONYMOUS, p.goldFan]) {
      expect([401, 404]).toContain((await count(p, who, { group: 'members' })).statusCode);
      expect([401, 404]).toContain((await send(p, who, 'Hallo')).statusCode);
      expect([401, 404]).toContain(
        (await call(who, 'GET', `/v1/creators/${p.creatorId}/broadcasts`)).statusCode,
      );
    }
  });

  it('sends a checked text, hands it to the worker and lists it', async () => {
    const p = await page();
    const before = test.postMails.broadcasts.length;
    const response = await send(p, p.team, '  Morgen live!\u0007\n\nBis dann.  ');
    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body.broadcast).toMatchObject({
      text: 'Morgen live!\n\nBis dann.',
      audience: { group: 'members', tierIds: [], segment: null, minMonths: null, bought: false },
      attachment: null,
      state: 'pending',
      sentAt: null,
      recipients: null,
    });
    expect(body.today).toEqual({ left: 2, perDay: 3 });
    expect(test.postMails.broadcasts.slice(before)).toEqual([
      { creatorId: p.creatorId, broadcastId: body.broadcast.id },
    ]);
    const stored = await db.broadcasts.one(p.creatorId, body.broadcast.id);
    expect(stored).toMatchObject({ body: 'Morgen live!\n\nBis dann.' });

    const history = (await call(p.team, 'GET', `/v1/creators/${p.creatorId}/broadcasts`)).json();
    expect(history.broadcasts.map((one: { id: string }) => one.id)).toEqual([body.broadcast.id]);
    expect(history.next).toBeNull();
    expect(history.today).toEqual({ left: 2, perDay: 3 });
  });

  it('refuses an empty or too long text, and a broadcast to nobody', async () => {
    const p = await page();
    expect((await send(p, p.team, ' \n ')).json().error.code).toBe('broadcast_text_empty');
    expect((await send(p, p.team, 'x'.repeat(2001))).json().error.code).toBe(
      'broadcast_text_too_long',
    );
    expect((await send(p, p.team, 'x'.repeat(2000))).statusCode).toBe(201);
    const nobody = await send(p, p.team, 'Hallo', { group: 'members', segment: 'past_due' });
    expect(nobody.statusCode).toBe(422);
    expect(nobody.json().error.code).toBe('broadcast_nobody');
    expect(await db.broadcasts.writtenSince(p.creatorId, new Date(0))).toBe(1);
  });

  it('sends three a day in Zurich, and again the next day', async () => {
    const p = await page();
    for (const n of [1, 2, 3])
      expect((await send(p, p.team, `Nachricht ${n}`)).statusCode).toBe(201);
    const fourth = await send(p, p.team, 'Nachricht 4');
    expect(fourth.statusCode).toBe(429);
    expect(fourth.json().error.code).toBe('broadcast_limit');
    const history = (await call(p.team, 'GET', `/v1/creators/${p.creatorId}/broadcasts`)).json();
    expect(history.broadcasts).toHaveLength(3);
    expect(history.today).toEqual({ left: 0, perDay: 3 });

    // Midnight in Zurich is 23:00 UTC in winter.
    const saved = clock;
    clock = new Date('2026-12-18T23:00:00.000Z');
    try {
      expect((await send(p, p.team, 'Neuer Tag')).statusCode).toBe(201);
    } finally {
      clock = saved;
    }
  });

  it('pages through the history, newest first', async () => {
    const p = await page();
    const saved = clock;
    const ids: string[] = [];
    try {
      for (let day = 0; day < 22; day += 1) {
        clock = new Date(saved.getTime() + day * DAY);
        ids.push((await send(p, p.team, `Tag ${day}`)).json().broadcast.id);
      }
    } finally {
      clock = saved;
    }
    const first = (await call(p.team, 'GET', `/v1/creators/${p.creatorId}/broadcasts`)).json();
    expect(first.broadcasts).toHaveLength(20);
    expect(first.broadcasts[0].id).toBe(ids[21]);
    const second = (
      await call(
        p.team,
        'GET',
        `/v1/creators/${p.creatorId}/broadcasts?cursor=${encodeURIComponent(first.next)}`,
      )
    ).json();
    expect(second.broadcasts.map((one: { id: string }) => one.id)).toEqual([ids[1], ids[0]]);
    expect(second.next).toBeNull();
  });
});

describe('a picture or file with the broadcast (F-93 point 1)', () => {
  const file = (p: Page, who: Identity, mediaId: string) =>
    call(who, 'GET', `/v1/creators/${p.creatorId}/media/${mediaId}/files/original`);

  it('goes to its recipients and the team, and to nobody else', async () => {
    const p = await page();
    const picture = await upload(p);
    const response = await send(
      p,
      p.team,
      'Das neue Set',
      { group: 'tiers', tierIds: [p.gold.id] },
      {
        mediaId: picture.id,
      },
    );
    expect(response.statusCode).toBe(201);
    const { broadcast } = response.json();
    expect(broadcast.attachment).toEqual({ mediaId: picture.id, purpose: 'image', byteSize: 4096 });
    const history = (await call(p.team, 'GET', `/v1/creators/${p.creatorId}/broadcasts`)).json();
    expect(history.broadcasts[0].attachment).toEqual(broadcast.attachment);

    // The worker delivered it to the gold fan.
    await p.tenant.broadcastRecipient.create({
      data: {
        broadcastId: broadcast.id,
        creatorId: p.creatorId,
        userId: p.goldFan.userId,
        mail: true,
      },
    });
    const messages = (await call(p.goldFan, 'GET', `/v1/me/page-messages/${p.creatorId}`)).json();
    expect(messages.messages).toEqual([
      expect.objectContaining({
        kind: 'broadcast',
        id: broadcast.id,
        attachment: { purpose: 'image', byteSize: 4096, open: true, mediaId: picture.id },
      }),
    ]);
    for (const who of [p.goldFan, p.team]) {
      expect([200, 302]).toContain((await file(p, who, picture.id)).statusCode);
    }
    // Members who did not receive it, and guests, do not get the file.
    for (const who of [p.silverFan, p.follower, ANONYMOUS]) {
      expect([401, 403, 404]).toContain((await file(p, who, picture.id)).statusCode);
    }
  });

  it('is a ready picture or file of the page that nothing else shows', async () => {
    const p = await page();
    const other = await page();
    const codeOf = async (mediaId: string) =>
      (await send(p, p.team, 'Mit Anhang', { group: 'members' }, { mediaId })).json().error?.code;
    const unavailable = 'broadcast_attachment_unavailable';
    expect(await codeOf('kaputt')).toBe(unavailable);
    expect(await codeOf((await upload(p, 'video')).id)).toBe(unavailable);
    expect(await codeOf((await upload(p, 'image', 'processing')).id)).toBe(unavailable);
    expect(await codeOf((await upload(other, 'image')).id)).toBe(unavailable);
    const trashed = await upload(p, 'file');
    await p.tenant.media.update({ where: { id: trashed.id }, data: { deletedAt: at(-MINUTE) } });
    expect(await codeOf(trashed.id)).toBe(unavailable);
    const inPost = await upload(p);
    const post = await p.tenant.post.create({
      data: { creatorId: p.creatorId, title: 'Bild', kind: 'image' },
    });
    await p.tenant.postMedia.create({
      data: { creatorId: p.creatorId, postId: post.id, mediaId: inPost.id, position: 0 },
    });
    expect(await codeOf(inPost.id)).toBe(unavailable);

    const document = await upload(p, 'file');
    expect(await codeOf(document.id)).toBeUndefined();
    // Once sent with a broadcast, it is no longer free for another one.
    expect(await codeOf(document.id)).toBe(unavailable);
    expect(await db.broadcasts.writtenSince(p.creatorId, new Date(0))).toBe(1);
  });
});

describe('«Von {Seite}» in the fan’s inbox (F-93 point 1)', () => {
  /** A broadcast the worker delivered to these fans. */
  async function delivered(p: Page, text: string, fans: string[], mail = true) {
    const written = await db.broadcasts.write(
      {
        creatorId: p.creatorId,
        senderId: (
          await client.creatorMember.findFirstOrThrow({ where: { creatorId: p.creatorId } })
        ).userId,
        body: text,
        audience: { group: 'members', tierIds: [], segment: null, minMonths: null, bought: false },
        mediaId: null,
      },
      { dayStart: new Date(0), perDay: 1000 },
    );
    if (written.kind !== 'written') throw new Error('not written');
    await p.tenant.broadcastRecipient.createMany({
      data: fans.map((userId) => ({
        broadcastId: written.broadcast.id,
        creatorId: p.creatorId,
        userId,
        mail,
      })),
    });
    return written.broadcast.id;
  }

  /** A post for Gold that went out to the gold fan whole. */
  async function postSent(p: Page, title: string) {
    const post = await p.tenant.post.create({
      data: {
        creatorId: p.creatorId,
        title,
        freeBody: '',
        lockedBody: 'Nur für Gold',
        status: 'published',
        publishedAt: at(-HOUR),
      },
    });
    await setPostRules(
      p.tenant,
      p.creatorId,
      post.id,
      [{ kind: 'tiers', tierIds: [p.gold.id], availableFrom: null }],
      clock,
    );
    const mailing = await p.tenant.postMailing.create({
      data: { creatorId: p.creatorId, postId: post.id },
    });
    await p.tenant.postMailingRecipient.create({
      data: {
        mailingId: mailing.id,
        creatorId: p.creatorId,
        userId: p.goldFan.userId,
        whole: true,
      },
    });
    return post.id;
  }

  it('lists the pages that sent the fan something, with what they sent, and marks it read', async () => {
    const p = await page();
    const broadcastId = await delivered(p, 'Hallo Gold und Silber', [
      p.goldFan.userId,
      p.silverFan.userId,
    ]);
    clock = at(MINUTE);
    const postId = await postSent(p, 'Neue Folge');

    const senders = (await call(p.goldFan, 'GET', '/v1/me/page-messages')).json();
    expect(senders.pages).toEqual([
      {
        creatorId: p.creatorId,
        pageName: 'Mara Nord',
        pageHost: `${p.slug}.${test.config.domain}`,
        unread: 2,
        last: expect.objectContaining({ kind: 'post', id: postId, title: 'Neue Folge' }),
      },
    ]);
    const messages = (await call(p.goldFan, 'GET', `/v1/me/page-messages/${p.creatorId}`)).json();
    expect(messages).toMatchObject({ pageName: 'Mara Nord', next: null });
    expect(messages.messages).toEqual([
      expect.objectContaining({
        kind: 'post',
        id: postId,
        title: 'Neue Folge',
        path: postPath(postId),
        read: false,
      }),
      expect.objectContaining({
        kind: 'broadcast',
        id: broadcastId,
        text: 'Hallo Gold und Silber',
        read: false,
      }),
    ]);
    // Only one's own: the silver fan has the broadcast, not the post.
    const silver = (await call(p.silverFan, 'GET', `/v1/me/page-messages/${p.creatorId}`)).json();
    expect(silver.messages.map((one: { kind: string }) => one.kind)).toEqual(['broadcast']);

    expect(
      (await call(p.goldFan, 'POST', `/v1/me/page-messages/${p.creatorId}/read`)).statusCode,
    ).toBe(204);
    const after = (await call(p.goldFan, 'GET', '/v1/me/page-messages')).json();
    expect(after.pages[0].unread).toBe(0);
    const silverAfter = (await call(p.silverFan, 'GET', '/v1/me/page-messages')).json();
    expect(silverAfter.pages[0].unread).toBe(1);
  });

  it('shows a post’s title only while the fan may read it', async () => {
    const p = await page();
    const postId = await postSent(p, 'Geheime Folge');
    await client.entitlement.updateMany({
      where: { userId: p.goldFan.userId, creatorId: p.creatorId },
      data: { revokedAt: at(-MINUTE) },
    });
    const messages = (await call(p.goldFan, 'GET', `/v1/me/page-messages/${p.creatorId}`)).json();
    expect(messages.messages).toEqual([
      expect.objectContaining({ kind: 'post', id: postId, title: null }),
    ]);
    expect(JSON.stringify(messages)).not.toContain('Geheime Folge');
  });

  it('knows no page that sent the fan nothing, and none that is locked (A-4)', async () => {
    const p = await page();
    await delivered(p, 'Nur für Gold', [p.goldFan.userId]);
    for (const url of [
      `/v1/me/page-messages/${p.creatorId}`,
      `/v1/me/page-messages/${p.creatorId}/read`,
    ]) {
      const response = await call(p.follower, url.endsWith('/read') ? 'POST' : 'GET', url);
      expect(response.statusCode).toBe(404);
      expect(response.body).not.toContain('Mara Nord');
    }
    expect((await call(p.follower, 'GET', '/v1/me/page-messages')).json()).toEqual({ pages: [] });
    expect((await call(ANONYMOUS, 'GET', '/v1/me/page-messages')).statusCode).toBe(401);

    const moderator = await client.user.create({
      data: { email: `${unique('mod')}@example.test`, platformRole: 'moderator' },
    });
    const locked = await db.moderation.lock({
      target: { type: 'page', creatorId: p.creatorId, id: p.creatorId },
      reason: 'Verstösst gegen die Regeln der Plattform.',
      actorUserId: moderator.id,
      now: at(-MINUTE),
    });
    expect(locked.status).toBe('done');
    expect((await call(p.goldFan, 'GET', '/v1/me/page-messages')).json()).toEqual({ pages: [] });
    expect((await call(p.goldFan, 'GET', `/v1/me/page-messages/${p.creatorId}`)).statusCode).toBe(
      404,
    );
  });
});

describe('the fan’s choice of broadcast e-mails (F-93 point 1)', () => {
  it('is one choice per page, for fans of the page', async () => {
    const p = await page();
    const choices = (await call(p.goldFan, 'GET', '/v1/me/notifications')).json();
    expect(choices.creators).toEqual([
      expect.objectContaining({
        creatorId: p.creatorId,
        newPost: { email: true },
        broadcast: { email: true },
        inboxAnswer: null,
      }),
    ]);
    const changed = await call(p.goldFan, 'PUT', `/v1/me/notifications/${p.creatorId}`, {
      kind: 'broadcast',
      email: false,
    });
    expect(changed.statusCode).toBe(200);
    expect(changed.json().creators[0]).toMatchObject({
      newPost: { email: true },
      broadcast: { email: false },
    });
    const stranger = await person();
    expect(
      (
        await call(stranger, 'PUT', `/v1/me/notifications/${p.creatorId}`, {
          kind: 'broadcast',
          email: false,
        })
      ).statusCode,
    ).toBe(404);
  });
});
