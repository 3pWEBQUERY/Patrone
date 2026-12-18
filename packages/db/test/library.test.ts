import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { setPostMedia } from '../src/posts.js';
import { createCreator, createUser, runSql, someUuid, useDatabase } from './helpers.js';

/**
 * The fan area (section 15, F-50): where a fan stopped in audio and video,
 * the exports of a person's own data, and what such an export reads.
 */

const ctx = useDatabase();

const NOW = new Date('2026-12-11T12:00:00Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const at = (offset: number) => new Date(NOW.getTime() + offset);

let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;

type Tenant = ReturnType<typeof ctx.db.forCreator>;

/** A creator with a page and a published audio post holding one upload. */
async function audioPost(
  purpose: 'audio' | 'video' = 'audio',
  durationMs: number | null = 300_000,
) {
  const { creator, owner } = await createCreator(ctx.client);
  const tenant = ctx.db.forCreator(creator.id);
  await tenant.page.create({
    data: { creatorId: creator.id, name: 'Mira Vale', publishedAt: at(-DAY) },
  });
  const post = await tenant.post.create({
    data: {
      creatorId: creator.id,
      title: `Folge ${unique()}`,
      kind: purpose,
      status: 'published',
      publishedAt: at(-DAY),
    },
  });
  const media = await upload(tenant, creator.id, owner.id, purpose, durationMs);
  await setPostMedia(tenant, creator.id, post.id, [{ mediaId: media.id, locked: true }]);
  return { creatorId: creator.id, address: creator.slug, owner, tenant, post, media };
}

async function upload(
  tenant: Tenant,
  creatorId: string,
  uploadedBy: string,
  purpose: 'audio' | 'video',
  durationMs: number | null,
) {
  return tenant.media.create({
    data: {
      creatorId,
      uploadedBy,
      purpose,
      status: 'ready',
      fileName: `${purpose}-${unique()}.mp3`,
      declaredType: purpose === 'audio' ? 'audio/mpeg' : 'video/mp4',
      contentType: purpose === 'audio' ? 'audio/mpeg' : 'video/mp4',
      byteSize: 8192n,
      durationMs,
      variants: [{ name: 'original', contentType: 'audio/mpeg', byteSize: 8192 }],
      createdAt: at(-2 * DAY),
      uploadExpiresAt: at(-2 * DAY + HOUR),
      processedAt: at(-DAY),
    },
  });
}

async function save(
  scene: { creatorId: string; tenant: Tenant; post: { id: string }; media: { id: string } },
  userId: string,
  positionMs: number,
  updatedAt: Date,
) {
  return scene.tenant.playbackPosition.upsert({
    where: { userId_mediaId: { userId, mediaId: scene.media.id } },
    create: {
      creatorId: scene.creatorId,
      userId,
      postId: scene.post.id,
      mediaId: scene.media.id,
      positionMs,
      updatedAt,
    },
    update: { positionMs, updatedAt },
  });
}

/** A check constraint or the partial unique index refused a plain SQL write. */
async function expectRefused(promise: Promise<unknown>, constraint: string, code = '23514') {
  const error = (await promise.then(
    () => null,
    (caught: unknown) => caught,
  )) as { code?: string; constraint?: string } | null;
  expect(error?.code).toBe(code);
  expect(error?.constraint).toBe(constraint);
}

describe('playback positions (F-4, F-50)', () => {
  it('keeps one spot per fan and upload, from 0 up to a day', async () => {
    const scene = await audioPost();
    const fan = await createUser(ctx.client);
    await save(scene, fan.id, 61_000, at(-MINUTE));
    await save(scene, fan.id, 62_500, NOW);
    const rows = await scene.tenant.playbackPosition.findMany({ where: { userId: fan.id } });
    expect(rows).toEqual([
      {
        userId: fan.id,
        creatorId: scene.creatorId,
        postId: scene.post.id,
        mediaId: scene.media.id,
        positionMs: 62_500,
        updatedAt: NOW,
      },
    ]);

    const insert = (positionMs: number) =>
      runSql(
        ctx.url,
        `INSERT INTO playback_positions (user_id, creator_id, post_id, media_id, position_ms, updated_at)
         VALUES ($1, $2, $3, $4, $5, now())
         ON CONFLICT (user_id, media_id) DO UPDATE SET position_ms = excluded.position_ms`,
        [fan.id, scene.creatorId, scene.post.id, scene.media.id, positionMs],
      );
    await expectRefused(insert(-1), 'playback_positions_position_range');
    await expectRefused(insert(86_400_001), 'playback_positions_position_range');
    await insert(86_400_000);
    await insert(0);
  });

  it('belongs to the upload of that very post and creator', async () => {
    const scene = await audioPost();
    const other = await audioPost();
    const fan = await createUser(ctx.client);
    // The upload of another post, or another creator's: no such pair.
    await expect(
      runSql(
        ctx.url,
        `INSERT INTO playback_positions (user_id, creator_id, post_id, media_id, position_ms, updated_at)
         VALUES ($1, $2, $3, $4, 0, now())`,
        [fan.id, scene.creatorId, scene.post.id, other.media.id],
      ),
    ).rejects.toMatchObject({ code: '23503' });
    await expect(
      runSql(
        ctx.url,
        `INSERT INTO playback_positions (user_id, creator_id, post_id, media_id, position_ms, updated_at)
         VALUES ($1, $2, $3, $4, 0, now())`,
        [fan.id, other.creatorId, scene.post.id, scene.media.id],
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('is gone with the upload leaving the post, and with the post', async () => {
    const scene = await audioPost();
    const fan = await createUser(ctx.client);
    await save(scene, fan.id, 1_000, NOW);
    await setPostMedia(scene.tenant, scene.creatorId, scene.post.id, []);
    expect(await scene.tenant.playbackPosition.count({ where: { userId: fan.id } })).toBe(0);

    const again = await audioPost();
    await save(again, fan.id, 1_000, NOW);
    await again.tenant.post.delete({ where: { id: again.post.id } });
    expect(await again.tenant.playbackPosition.count({ where: { userId: fan.id } })).toBe(0);
  });

  it('is creator data: another creator neither sees nor writes it', async () => {
    const scene = await audioPost();
    const other = await audioPost();
    const fan = await createUser(ctx.client);
    await save(scene, fan.id, 5_000, NOW);
    expect(await other.tenant.playbackPosition.findMany({ where: { userId: fan.id } })).toEqual([]);
    await expect(
      other.tenant.playbackPosition.create({
        data: {
          creatorId: scene.creatorId,
          userId: fan.id,
          postId: scene.post.id,
          mediaId: scene.media.id,
          positionMs: 1,
        },
      }),
    ).rejects.toThrow();
    const changed = await other.tenant.playbackPosition.updateMany({
      where: { userId: fan.id },
      data: { positionMs: 0 },
    });
    expect(changed.count).toBe(0);
  });

  it('lists a fan’s last spots across creators, newest first, page by page', async () => {
    const fan = await createUser(ctx.client);
    const stranger = await createUser(ctx.client);
    const first = await audioPost('audio', 600_000);
    const second = await audioPost('video', null);
    const third = await audioPost();
    await save(first, fan.id, 120_000, at(-3 * MINUTE));
    await save(second, fan.id, 30_000, at(-MINUTE));
    await save(third, fan.id, 15_000, at(-MINUTE));
    await save(first, stranger.id, 1_000, NOW);

    const all = await ctx.db.playback.recent(fan.id, { after: null, limit: 10 });
    // Same time: the larger upload id first.
    const tied = [second.media.id, third.media.id].sort().reverse();
    expect(all.map((row) => row.mediaId)).toEqual([...tied, first.media.id]);
    expect(all[2]).toEqual({
      creatorId: first.creatorId,
      postId: first.post.id,
      mediaId: first.media.id,
      positionMs: 120_000,
      updatedAt: at(-3 * MINUTE),
      purpose: 'audio',
      durationMs: 600_000,
      fileName: first.media.fileName,
      postTitle: first.post.title,
      address: first.address,
      pageName: 'Mira Vale',
    });
    expect(all.find((row) => row.mediaId === second.media.id)).toMatchObject({
      purpose: 'video',
      durationMs: null,
    });

    const page = await ctx.db.playback.recent(fan.id, { after: null, limit: 2 });
    const last = page.at(-1);
    if (last === undefined) throw new Error('no page');
    const rest = await ctx.db.playback.recent(fan.id, {
      after: { updatedAt: last.updatedAt, mediaId: last.mediaId },
      limit: 2,
    });
    expect([...page, ...rest].map((row) => row.mediaId)).toEqual(all.map((row) => row.mediaId));

    expect(await ctx.db.playback.recent(fan.id, { after: null, limit: 0 })).toEqual([]);
    expect(await ctx.db.playback.recent('kaputt', { after: null, limit: 5 })).toEqual([]);
  });

  it('leaves out posts and uploads in the trash or locked', async () => {
    const fan = await createUser(ctx.client);
    const moderator = await ctx.client.user.create({
      data: { email: `mod-${unique()}@example.test`, platformRole: 'moderator' },
    });
    const trashedPost = await audioPost();
    const trashedUpload = await audioPost();
    const locked = await audioPost();
    const kept = await audioPost();
    for (const scene of [trashedPost, trashedUpload, locked, kept]) {
      await save(scene, fan.id, 1_000, NOW);
    }
    await trashedPost.tenant.post.update({
      where: { id: trashedPost.post.id },
      data: { deletedAt: NOW },
    });
    await trashedUpload.tenant.media.update({
      where: { id: trashedUpload.media.id },
      data: { deletedAt: NOW },
    });
    const lock = await ctx.db.moderation.lock({
      target: { type: 'post', creatorId: locked.creatorId, id: locked.post.id },
      reason: 'Der Beitrag verletzt das Urheberrecht.',
      actorUserId: moderator.id,
      now: NOW,
    });
    expect(lock.status).toBe('done');

    const rows = await ctx.db.playback.recent(fan.id, { after: null, limit: 10 });
    expect(rows.map((row) => row.mediaId)).toEqual([kept.media.id]);
  });
});

describe('data exports (F-7, F-50)', () => {
  it('runs one export at a time per person', async () => {
    const person = await createUser(ctx.client);
    const first = await ctx.db.exports.request(person.id, 'de-CH', NOW);
    expect(first).toEqual({
      created: true,
      entry: {
        id: expect.any(String),
        userId: person.id,
        status: 'queued',
        locale: 'de-CH',
        requestedAt: NOW,
        startedAt: null,
        finishedAt: null,
        expiresAt: null,
        byteSize: null,
      },
    });
    const again = await ctx.db.exports.request(person.id, 'en', at(MINUTE));
    expect(again).toEqual({ created: false, entry: first.entry });

    // Two requests at the same moment: one export.
    const other = await createUser(ctx.client);
    const both = await Promise.all([
      ctx.db.exports.request(other.id, 'en', NOW),
      ctx.db.exports.request(other.id, 'en', NOW),
    ]);
    expect(both.filter((result) => result.created)).toHaveLength(1);
    expect(new Set(both.map((result) => result.entry.id)).size).toBe(1);
    expect(both.map((result) => result.entry.locale)).toEqual(['en', 'en']);

    await expectRefused(
      runSql(ctx.url, `INSERT INTO data_exports (id, user_id, locale) VALUES ($1, $2, 'en')`, [
        someUuid(),
        person.id,
      ]),
      'data_exports_one_pending',
      '23505',
    );
  });

  it('is taken on with a lease, finished or given up only while it holds', async () => {
    const person = await createUser(ctx.client);
    const { entry } = await ctx.db.exports.request(person.id, 'en', NOW);
    const exports = ctx.db.exports;
    const claimed = await exports.claim(entry.id, at(MINUTE), at(-HOUR));
    expect(claimed).toMatchObject({ status: 'running', startedAt: at(MINUTE) });
    // A second worker while the lease is fresh: nothing to do.
    expect(await exports.claim(entry.id, at(2 * MINUTE), at(-HOUR))).toBeNull();
    // The lease is old: taken on again, the first worker's lease is void.
    const retaken = await exports.claim(entry.id, at(30 * MINUTE), at(20 * MINUTE));
    expect(retaken).toMatchObject({ status: 'running', startedAt: at(30 * MINUTE) });
    const result = { byteSize: 2048, finishedAt: at(31 * MINUTE), expiresAt: at(7 * DAY) };
    expect(await exports.finish(entry.id, at(MINUTE), result)).toBe(false);
    expect(await exports.fail(entry.id, at(MINUTE), at(31 * MINUTE))).toBe(false);
    expect(await exports.finish(entry.id, at(30 * MINUTE), result)).toBe(true);
    expect(await exports.find(person.id, entry.id)).toMatchObject({
      status: 'ready',
      finishedAt: at(31 * MINUTE),
      expiresAt: at(7 * DAY),
      byteSize: 2048,
    });
    // Finished: no lease to take, nothing to finish again.
    expect(await exports.claim(entry.id, at(DAY), at(DAY))).toBeNull();
    expect(await exports.finish(entry.id, at(30 * MINUTE), result)).toBe(false);
    expect(await exports.claim('kaputt', NOW, NOW)).toBeNull();

    const next = await exports.request(person.id, 'de-CH', at(HOUR));
    expect(next.created).toBe(true);
    // An attempt went wrong: back to the queue, and taken on again at once.
    await exports.claim(next.entry.id, at(HOUR), at(-HOUR));
    expect(await exports.release(next.entry.id, at(MINUTE))).toBe(false);
    expect(await exports.release(next.entry.id, at(HOUR))).toBe(true);
    expect(await exports.find(person.id, next.entry.id)).toMatchObject({
      status: 'queued',
      startedAt: null,
    });
    await exports.claim(next.entry.id, at(HOUR + MINUTE), at(-HOUR));
    expect(await exports.fail(next.entry.id, at(HOUR + MINUTE), at(2 * HOUR))).toBe(true);
    expect(await exports.find(person.id, next.entry.id)).toMatchObject({
      status: 'failed',
      finishedAt: at(2 * HOUR),
      expiresAt: null,
      byteSize: null,
    });
  });

  it('lists a person’s own exports only, newest first', async () => {
    const person = await createUser(ctx.client);
    const stranger = await createUser(ctx.client);
    const older = await ctx.db.exports.request(person.id, 'en', at(-DAY));
    await ctx.db.exports.claim(older.entry.id, at(-DAY), at(-DAY));
    await ctx.db.exports.fail(older.entry.id, at(-DAY), at(-DAY));
    const newer = await ctx.db.exports.request(person.id, 'de-CH', NOW);
    const theirs = await ctx.db.exports.request(stranger.id, 'de-CH', NOW);
    expect((await ctx.db.exports.listOf(person.id, 10)).map((row) => row.id)).toEqual([
      newer.entry.id,
      older.entry.id,
    ]);
    expect((await ctx.db.exports.listOf(person.id, 1)).map((row) => row.id)).toEqual([
      newer.entry.id,
    ]);
    expect(await ctx.db.exports.listOf(person.id, 0)).toEqual([]);
    expect(await ctx.db.exports.listOf('kaputt', 5)).toEqual([]);
    expect(await ctx.db.exports.find(person.id, theirs.entry.id)).toBeNull();
    expect(await ctx.db.exports.find(person.id, 'kaputt')).toBeNull();
    expect(await ctx.db.exports.find('kaputt', newer.entry.id)).toBeNull();
  });

  it('finds exports whose job was lost or whose worker stopped', async () => {
    const lost = await createUser(ctx.client);
    const stopped = await createUser(ctx.client);
    const fresh = await createUser(ctx.client);
    const lostExport = await ctx.db.exports.request(lost.id, 'en', at(-3 * HOUR));
    const stoppedExport = await ctx.db.exports.request(stopped.id, 'en', at(-3 * HOUR));
    await ctx.db.exports.claim(stoppedExport.entry.id, at(-2 * HOUR), at(-3 * HOUR));
    const freshExport = await ctx.db.exports.request(fresh.id, 'en', at(-MINUTE));
    await ctx.db.exports.claim(freshExport.entry.id, at(-MINUTE), at(-HOUR));

    const stalled = await ctx.db.exports.stalled({
      lostBefore: at(-HOUR),
      staleBefore: at(-HOUR),
      limit: 100,
    });
    const mine = stalled.filter((row) =>
      [lostExport.entry.id, stoppedExport.entry.id, freshExport.entry.id].includes(row.id),
    );
    expect(mine).toEqual(
      expect.arrayContaining([
        { id: lostExport.entry.id, status: 'queued', requestedAt: at(-3 * HOUR) },
        { id: stoppedExport.entry.id, status: 'running', requestedAt: at(-3 * HOUR) },
      ]),
    );
    expect(mine).toHaveLength(2);
    expect(await ctx.db.exports.stalled({ lostBefore: NOW, staleBefore: NOW, limit: 0 })).toEqual(
      [],
    );

    // Given up: taken on with the old lease, then failed.
    const lease = await ctx.db.exports.claim(stoppedExport.entry.id, NOW, at(-HOUR));
    expect(lease?.startedAt).toEqual(NOW);
    expect(await ctx.db.exports.fail(stoppedExport.entry.id, NOW, NOW)).toBe(true);
    expect(await ctx.db.exports.find(stopped.id, stoppedExport.entry.id)).toMatchObject({
      status: 'failed',
      finishedAt: NOW,
    });
  });

  it('lets archives expire once their time is up', async () => {
    const person = await createUser(ctx.client);
    const { entry } = await ctx.db.exports.request(person.id, 'en', at(-8 * DAY));
    await ctx.db.exports.claim(entry.id, at(-8 * DAY), at(-8 * DAY));
    await ctx.db.exports.finish(entry.id, at(-8 * DAY), {
      byteSize: 100,
      finishedAt: at(-8 * DAY),
      expiresAt: at(-DAY),
    });
    const later = await ctx.db.exports.request(person.id, 'en', at(-HOUR));
    await ctx.db.exports.claim(later.entry.id, at(-HOUR), at(-HOUR));
    await ctx.db.exports.finish(later.entry.id, at(-HOUR), {
      byteSize: 100,
      finishedAt: at(-HOUR),
      expiresAt: at(6 * DAY),
    });

    const due = await ctx.db.exports.due(NOW, 1000);
    expect(due).toContainEqual({ id: entry.id, userId: person.id });
    expect(due.some((row) => row.id === later.entry.id)).toBe(false);
    expect(await ctx.db.exports.due(NOW, 0)).toEqual([]);
    expect(await ctx.db.exports.kept([entry.id, later.entry.id, 'kaputt'], NOW)).toEqual(
      new Set([later.entry.id]),
    );
    expect(await ctx.db.exports.kept([], NOW)).toEqual(new Set());

    expect(await ctx.db.exports.expire(later.entry.id, NOW)).toBe(false);
    expect(await ctx.db.exports.expire(entry.id, NOW)).toBe(true);
    expect(await ctx.db.exports.expire(entry.id, NOW)).toBe(false);
    expect(await ctx.db.exports.find(person.id, entry.id)).toMatchObject({
      status: 'expired',
      expiresAt: at(-DAY),
      byteSize: 100,
    });
  });

  it('keeps times and sizes that fit the status', async () => {
    const person = await createUser(ctx.client);
    const write = (columns: string, values: string) =>
      runSql(
        ctx.url,
        `INSERT INTO data_exports (id, user_id, ${columns}) VALUES ($1, $2, ${values})`,
        [someUuid(), person.id],
      );
    await expectRefused(write('locale', `'fr'`), 'data_exports_locale');
    await expectRefused(write('locale, status', `'en', 'running'`), 'data_exports_started');
    await expectRefused(write('locale, started_at', `'en', now()`), 'data_exports_started');
    await expectRefused(
      write(
        'locale, status, started_at, expires_at, byte_size',
        `'en', 'ready', now(), now() + interval '1 day', 10`,
      ),
      'data_exports_finished',
    );
    await expectRefused(
      write('locale, status, started_at, finished_at', `'en', 'ready', now(), now()`),
      'data_exports_archive',
    );
    await expectRefused(
      write(
        'locale, status, started_at, finished_at, expires_at',
        `'en', 'failed', now(), now(), now() + interval '1 day'`,
      ),
      'data_exports_archive',
    );
    await expectRefused(
      write(
        'locale, status, started_at, finished_at, byte_size',
        `'en', 'failed', now(), now(), 10`,
      ),
      'data_exports_archive',
    );
    await expectRefused(
      write(
        'locale, status, started_at, finished_at, expires_at, byte_size',
        `'en', 'ready', now(), now(), now() + interval '1 day', 0`,
      ),
      'data_exports_size',
    );
    await expectRefused(
      write(
        'locale, status, requested_at, started_at',
        `'en', 'running', now(), now() - interval '1 hour'`,
      ),
      'data_exports_order',
    );
    await expectRefused(
      write(
        'locale, status, started_at, finished_at, expires_at, byte_size',
        `'en', 'ready', now(), now(), now(), 10`,
      ),
      'data_exports_order',
    );
    await write(
      'locale, status, started_at, finished_at, expires_at, byte_size',
      `'en', 'expired', now(), now(), now() + interval '7 days', 10`,
    );
  });
});

describe('what an export reads', () => {
  it('lists the entitlements in force for the library and every one for the export', async () => {
    const fan = await createUser(ctx.client);
    const { creator } = await createCreator(ctx.client);
    const tenant = ctx.db.forCreator(creator.id);
    const held = (type: 'tier' | 'post', startsAt: Date, more: Record<string, Date> = {}) =>
      tenant.entitlement.create({
        data: {
          userId: fan.id,
          creatorId: creator.id,
          resourceType: type,
          resourceId: someUuid(),
          sourceType: 'manual',
          startsAt,
          ...more,
        },
      });
    const tier = await held('tier', at(-DAY));
    const post = await held('post', at(-HOUR), { endsAt: at(DAY) });
    const ended = await held('post', at(-2 * DAY), { endsAt: at(-DAY) });
    const revoked = await held('tier', at(-3 * DAY), { revokedAt: at(-HOUR) });
    const future = await held('tier', at(HOUR));

    const inForce = await ctx.db.fans.inForce(fan.id, NOW);
    expect(inForce.map((row) => row.id)).toEqual([tier.id, post.id]);
    expect(inForce[1]).toEqual({
      id: post.id,
      creatorId: creator.id,
      resourceType: 'post',
      resourceId: post.resourceId,
      sourceType: 'manual',
      sourceId: null,
      startsAt: at(-HOUR),
      endsAt: at(DAY),
      revokedAt: null,
    });
    expect((await ctx.db.fans.everHeld(fan.id)).map((row) => row.id)).toEqual([
      revoked.id,
      ended.id,
      tier.id,
      post.id,
      future.id,
    ]);
    expect(await ctx.db.fans.inForce('kaputt', NOW)).toEqual([]);
    expect(await ctx.db.fans.everHeld('kaputt')).toEqual([]);
  });

  it('reads how a person signs in, without anything that signs someone in', async () => {
    const person = await createUser(ctx.client);
    expect(await ctx.db.accounts.signInRecordsOf(someUuid())).toBeNull();
    const empty = await ctx.db.accounts.signInRecordsOf(person.id);
    expect(empty).toEqual({
      sessions: [],
      passkeys: [],
      authenticatorApp: null,
      linkedAccounts: [],
      signInLinks: [],
    });

    const hash = () => randomBytes(32);
    await ctx.client.signInLink.create({
      data: {
        email: person.email,
        tokenHash: hash(),
        browserHash: hash(),
        locale: 'de-CH',
        createdAt: at(-HOUR),
        expiresAt: at(-HOUR + 15 * MINUTE),
        usedAt: at(-HOUR + MINUTE),
      },
    });
    await ctx.client.signInLink.create({
      data: {
        email: `other-${unique()}@example.test`,
        tokenHash: hash(),
        browserHash: hash(),
        locale: 'en',
        createdAt: at(-MINUTE),
        expiresAt: at(HOUR),
      },
    });
    await ctx.client.session.create({
      data: {
        userId: person.id,
        tokenHash: hash(),
        method: 'email_link',
        userAgent: 'Testbrowser',
        createdAt: at(-HOUR),
        lastSeenAt: at(-MINUTE),
        expiresAt: at(DAY),
      },
    });
    await ctx.client.passkey.create({
      data: {
        userId: person.id,
        credentialId: hash(),
        publicKey: hash(),
        counter: 0n,
        transports: ['internal'],
        deviceType: 'multiDevice',
        backedUp: true,
        createdAt: at(-HOUR),
      },
    });
    await ctx.client.totpFactor.create({
      data: { userId: person.id, secret: hash(), createdAt: at(-HOUR), confirmedAt: at(-MINUTE) },
    });
    await ctx.client.oAuthIdentity.create({
      data: { userId: person.id, provider: 'apple', subject: 'apple-sub', createdAt: at(-HOUR) },
    });

    const records = await ctx.db.accounts.signInRecordsOf(person.id);
    expect(records).toEqual({
      sessions: [
        {
          method: 'email_link',
          secondFactorAt: null,
          userAgent: 'Testbrowser',
          createdAt: at(-HOUR),
          lastSeenAt: at(-MINUTE),
          expiresAt: at(DAY),
          revokedAt: null,
        },
      ],
      passkeys: [
        {
          deviceType: 'multiDevice',
          backedUp: true,
          transports: ['internal'],
          createdAt: at(-HOUR),
          lastUsedAt: null,
        },
      ],
      authenticatorApp: { createdAt: at(-HOUR), confirmedAt: at(-MINUTE) },
      linkedAccounts: [{ provider: 'apple', subject: 'apple-sub', createdAt: at(-HOUR) }],
      signInLinks: [
        {
          locale: 'de-CH',
          createdAt: at(-HOUR),
          expiresAt: at(-HOUR + 15 * MINUTE),
          usedAt: at(-HOUR + MINUTE),
        },
      ],
    });
  });

  it('reads the creators a person opened and the consents they asked for', async () => {
    const person = await createUser(ctx.client);
    expect(await ctx.db.onboarding.ownCreatorsOf(person.id)).toEqual({
      creators: [],
      consents: [],
    });
    const address = `p-${unique()}`;
    const { creatorId } = await ctx.db.onboarding.openCreator({
      userId: person.id,
      address,
      name: 'Mira Vale',
      accentColor: '#c8553d',
      stepReached: 'consent',
      measurementSubject: null,
      patreonMovePlanned: true,
      at: NOW,
    });
    await ctx.client.guardianConsent.create({
      data: {
        creatorId,
        userId: person.id,
        guardianName: 'Eva Vale',
        guardianEmail: `eva-${unique()}@example.test`,
        tokenHash: randomBytes(32),
        requestedAt: NOW,
      },
    });
    // A creator without page or onboarding, as a team of an older stage.
    const bare = await ctx.client.creator.create({
      data: {
        slug: `b-${unique()}`,
        members: { create: { userId: person.id, role: 'owner', createdAt: at(HOUR) } },
      },
    });

    const own = await ctx.db.onboarding.ownCreatorsOf(person.id);
    expect(own.creators).toEqual([
      {
        creatorId,
        role: 'owner',
        since: expect.any(Date),
        address,
        pageName: 'Mira Vale',
        types: [],
        areasOn: [],
        areasOff: [],
        currency: 'CHF',
        createdAt: expect.any(Date),
        lockedAt: null,
        onboarding: {
          stepReached: 'consent',
          firstOffer: null,
          patreonMovePlanned: true,
          startedAt: expect.any(Date),
          completedAt: null,
        },
      },
      expect.objectContaining({ creatorId: bare.id, pageName: null, onboarding: null }),
    ]);
    expect(own.consents).toEqual([
      {
        creatorId,
        guardianName: 'Eva Vale',
        guardianEmail: expect.stringMatching(/^eva-/),
        status: 'requested',
        textVersion: null,
        requestedAt: NOW,
        givenAt: null,
        revokedAt: null,
        replacedAt: null,
      },
    ]);
  });

  it('gathers a person’s own data and nobody else’s', async () => {
    expect(await ctx.db.privacy.personalDataOf(someUuid())).toBeNull();
    expect(await ctx.db.privacy.personalDataOf('kaputt')).toBeNull();

    const fan = await createUser(ctx.client);
    const stranger = await createUser(ctx.client);
    const blank = await ctx.db.privacy.personalDataOf(fan.id);
    expect(blank).toMatchObject({
      account: { id: fan.id, email: fan.email, birthDate: null, platformRole: null },
      creators: [],
      pollVotes: [],
      emails: [],
      broadcasts: [],
      notifications: [],
      reports: [],
      moderation: [],
      activity: [],
      uploads: [],
      playback: [],
      discover: { watchlist: [], signals: [] },
      exports: [],
      addresses: new Map(),
    });

    await ctx.client.user.update({
      where: { id: fan.id },
      data: { birthDate: new Date('2008-04-02T00:00:00Z') },
    });
    const moderator = await ctx.client.user.create({
      data: { email: `mod-${unique()}@example.test`, platformRole: 'moderator' },
    });
    const scene = await audioPost();
    const poll = await scene.tenant.post.create({
      data: {
        creatorId: scene.creatorId,
        title: 'Welche Folge?',
        kind: 'poll',
        status: 'published',
        publishedAt: at(-DAY),
      },
    });
    const option = await scene.tenant.pollOption.create({
      data: { creatorId: scene.creatorId, postId: poll.id, position: 0, label: 'Die erste' },
    });
    for (const userId of [fan.id, stranger.id]) {
      await scene.tenant.pollVote.create({
        data: { creatorId: scene.creatorId, postId: poll.id, userId, optionId: option.id },
      });
      await scene.tenant.notificationPref.create({
        data: { creatorId: scene.creatorId, userId, kind: 'new_post', email: false },
      });
    }
    const mailing = await scene.tenant.postMailing.create({
      data: {
        creatorId: scene.creatorId,
        postId: scene.post.id,
        state: 'sent',
        startedAt: NOW,
        sentAt: NOW,
        recipients: 2,
      },
    });
    for (const userId of [fan.id, stranger.id]) {
      await scene.tenant.postMailingRecipient.create({
        data: {
          creatorId: scene.creatorId,
          mailingId: mailing.id,
          userId,
          whole: true,
          queuedAt: NOW,
        },
      });
    }
    // A broadcast (F-93) to both; each reads only their own copy.
    const broadcast = await scene.tenant.broadcast.create({
      data: {
        creatorId: scene.creatorId,
        senderId: scene.owner.id,
        body: 'Neue Folge ist online.',
        group: 'members',
        bought: false,
      },
    });
    for (const userId of [fan.id, stranger.id]) {
      await scene.tenant.broadcastRecipient.create({
        data: {
          creatorId: scene.creatorId,
          broadcastId: broadcast.id,
          userId,
          mail: false,
          readAt: userId === fan.id ? NOW : null,
        },
      });
    }
    await save(scene, fan.id, 42_000, NOW);
    await save(scene, stranger.id, 1_000, NOW);
    // A team note about the fan stays out of the export.
    await scene.tenant.memberNote.create({
      data: {
        creatorId: scene.creatorId,
        userId: fan.id,
        text: 'Kommt immer zu den Live-Abenden.',
        updatedByUserId: scene.owner.id,
      },
    });
    const reported = await ctx.db.moderation.report({
      target: { type: 'post', creatorId: scene.creatorId, id: scene.post.id },
      kind: 'report',
      reason: 'fraud',
      reporterUserId: fan.id,
      description: 'Gestohlene Musik',
      now: NOW,
      dueAt: at(DAY),
    });
    expect(reported.status).toBe('created');
    await ctx.db.moderation.report({
      target: { type: 'post', creatorId: scene.creatorId, id: scene.post.id },
      kind: 'report',
      reason: 'fraud',
      reporterUserId: stranger.id,
      description: 'Auch gestohlen',
      now: NOW,
      dueAt: at(DAY),
    });
    await ctx.db.audit({
      actor: { kind: 'user', userId: fan.id },
      action: 'members.export',
      target: { type: 'creator', id: scene.creatorId },
      creatorId: scene.creatorId,
      reason: 'Liste für die Buchhaltung',
      metadata: { rows: 3 },
    });
    const request = await ctx.db.exports.request(fan.id, 'de-CH', NOW);

    // A creator the fan opened, with content the moderation locked.
    const { creatorId: ownId } = await ctx.db.onboarding.openCreator({
      userId: fan.id,
      address: `f-${unique()}`,
      name: 'Fan Studio',
      accentColor: '#c8553d',
      stepReached: 'types',
      measurementSubject: null,
      patreonMovePlanned: false,
      at: NOW,
    });
    const ownTenant = ctx.db.forCreator(ownId);
    const ownMedia = await upload(ownTenant, ownId, fan.id, 'audio', 1_000);
    const ownPost = await ownTenant.post.create({
      data: {
        creatorId: ownId,
        title: 'Mein Song',
        kind: 'audio',
        status: 'published',
        publishedAt: NOW,
      },
    });
    await ctx.db.moderation.lock({
      target: { type: 'post', creatorId: ownId, id: ownPost.id },
      reason: 'Der Beitrag verletzt das Urheberrecht.',
      actorUserId: moderator.id,
      now: at(MINUTE),
    });
    // A lock of someone else's content is theirs, not the fan's.
    await ctx.db.moderation.lock({
      target: { type: 'post', creatorId: scene.creatorId, id: poll.id },
      reason: 'Die Umfrage ist irreführend.',
      actorUserId: moderator.id,
      now: at(MINUTE),
    });

    const data = await ctx.db.privacy.personalDataOf(fan.id);
    if (data === null) throw new Error('no data');
    expect(data.account.birthDate).toBe('2008-04-02');
    expect(data.creators.map((row) => row.creatorId)).toEqual([ownId]);
    expect(data.pollVotes).toEqual([
      {
        creatorId: scene.creatorId,
        postId: poll.id,
        optionId: option.id,
        createdAt: expect.any(Date),
        updatedAt: expect.any(Date),
      },
    ]);
    expect(data.emails).toEqual([
      {
        creatorId: scene.creatorId,
        postId: scene.post.id,
        whole: true,
        mail: true,
        createdAt: expect.any(Date),
        queuedAt: NOW,
        readAt: null,
      },
    ]);
    expect(data.broadcasts).toEqual([
      {
        creatorId: scene.creatorId,
        body: 'Neue Folge ist online.',
        mail: false,
        createdAt: expect.any(Date),
        queuedAt: null,
        readAt: NOW,
      },
    ]);
    expect(data.notifications).toEqual([
      { creatorId: scene.creatorId, kind: 'new_post', email: false, updatedAt: expect.any(Date) },
    ]);
    expect(data.reports).toEqual([
      expect.objectContaining({
        creatorId: scene.creatorId,
        targetType: 'post',
        targetId: scene.post.id,
        kind: 'report',
        reason: 'fraud',
        description: 'Gestohlene Musik',
        status: 'open',
        closedAt: null,
      }),
    ]);
    expect(data.reports[0]).not.toHaveProperty('closedByUserId');
    expect(data.moderation).toEqual([
      {
        kind: 'lock',
        targetType: 'post',
        targetId: ownPost.id,
        creatorId: ownId,
        reason: 'Der Beitrag verletzt das Urheberrecht.',
        createdAt: expect.any(Date),
        appeal: null,
      },
    ]);
    expect(data.moderation[0]).not.toHaveProperty('actorUserId');
    expect(data.activity.map((row) => row.action)).toContain('members.export');
    expect(data.activity.find((row) => row.action === 'members.export')).toEqual({
      occurredAt: expect.any(Date),
      action: 'members.export',
      targetType: 'creator',
      targetId: scene.creatorId,
      creatorId: scene.creatorId,
      reason: 'Liste für die Buchhaltung',
    });
    expect(data.uploads).toEqual([
      expect.objectContaining({
        id: ownMedia.id,
        creatorId: ownId,
        purpose: 'audio',
        byteSize: 8192,
        durationMs: 1_000,
      }),
    ]);
    expect(data.playback).toEqual([
      {
        creatorId: scene.creatorId,
        postId: scene.post.id,
        mediaId: scene.media.id,
        positionMs: 42_000,
        updatedAt: NOW,
      },
    ]);
    expect(data.exports).toEqual([
      expect.objectContaining({ id: request.entry.id, status: 'queued', locale: 'de-CH' }),
    ]);
    expect(data.addresses).toEqual(
      new Map([
        [scene.creatorId, scene.address],
        [ownId, (await ctx.client.creator.findUniqueOrThrow({ where: { id: ownId } })).slug],
      ]),
    );
    expect(JSON.stringify(data)).not.toContain('Kommt immer zu den Live-Abenden');
    expect(JSON.stringify(data)).not.toContain(moderator.id);
    expect(JSON.stringify(data)).not.toContain(stranger.id);
  });

  it('names the locks of the person’s own account', async () => {
    const person = await createUser(ctx.client);
    const moderator = await ctx.client.user.create({
      data: { email: `mod-${unique()}@example.test`, platformRole: 'moderator' },
    });
    const key = randomBytes(32);
    await ctx.db.moderation.lock({
      target: { type: 'user', id: person.id },
      reason: 'Das Konto verschickt Spam.',
      actorUserId: moderator.id,
      appeal: { tokenHash: key, expiresAt: at(180 * DAY) },
      now: NOW,
    });
    await ctx.db.moderation.appeals.file({
      tokenHash: key,
      text: 'Ich habe keinen Spam verschickt.',
      now: at(HOUR / 2),
    });
    await ctx.db.moderation.unlock({
      target: { type: 'user', id: person.id },
      reason: 'Die Sperre war ein Versehen.',
      actorUserId: moderator.id,
      now: at(HOUR),
    });
    const data = await ctx.db.privacy.personalDataOf(person.id);
    expect(data?.moderation).toEqual([
      {
        kind: 'lock',
        targetType: 'user',
        targetId: person.id,
        creatorId: null,
        reason: 'Das Konto verschickt Spam.',
        createdAt: expect.any(Date),
        // The appeal the person filed, with its decision (F-49, point 5).
        appeal: {
          text: 'Ich habe keinen Spam verschickt.',
          filedAt: at(HOUR / 2),
          outcome: 'granted',
          decidedAt: at(HOUR),
          decisionReason: 'Die Sperre war ein Versehen.',
        },
      },
      {
        kind: 'unlock',
        targetType: 'user',
        targetId: person.id,
        creatorId: null,
        reason: 'Die Sperre war ein Versehen.',
        createdAt: expect.any(Date),
        appeal: null,
      },
    ]);
  });
});
