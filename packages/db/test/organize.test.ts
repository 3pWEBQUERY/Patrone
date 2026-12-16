import { describe, expect, it } from 'vitest';
import { setPostCollections, setPostTags } from '../src/organize.js';
import { createFans } from '../src/fans.js';
import { duePostMailings } from '../src/mailings.js';
import { createCreator, createUser, runSql, someUuid, useDatabase } from './helpers.js';

/**
 * Keywords, collections and the search over a creator's posts (I-5), post
 * e-mails (I-8) and notification choices (F-6): what the tables hold and
 * what the search finds.
 */

const ctx = useDatabase();
const HOUR = 60 * 60 * 1000;

async function creator() {
  const { creator: row, owner } = await createCreator(ctx.client);
  return { creatorId: row.id, owner, tenant: ctx.db.forCreator(row.id) };
}

type Tenant = ReturnType<typeof ctx.db.forCreator>;

async function post(tenant: Tenant, creatorId: string, data: Record<string, unknown> = {}) {
  return tenant.post.create({
    data: {
      creatorId,
      title: 'Neue Demo',
      status: 'published',
      publishedAt: new Date(Date.now() - HOUR),
      ...data,
    },
  });
}

async function collection(tenant: Tenant, creatorId: string, title = 'Hinter den Kulissen') {
  return tenant.collection.create({ data: { creatorId, title, position: 0 } });
}

async function expectCheck(promise: Promise<unknown>, constraint: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(String(error)).toContain(constraint);
}

describe('keywords', () => {
  it('keeps the keywords of a post as written, in order, keyed in lower case', async () => {
    const { creatorId, tenant } = await creator();
    const { id } = await post(tenant, creatorId);
    await setPostTags(tenant, creatorId, id, ['Analog', 'Film 35mm']);
    expect(
      await tenant.postTag.findMany({
        where: { postId: id },
        orderBy: { position: 'asc' },
        select: { tag: true, key: true, position: true },
      }),
    ).toEqual([
      { tag: 'Analog', key: 'analog', position: 0 },
      { tag: 'Film 35mm', key: 'film 35mm', position: 1 },
    ]);
    await setPostTags(tenant, creatorId, id, ['zürich']);
    expect(await tenant.postTag.findMany({ where: { postId: id }, select: { key: true } })).toEqual(
      [{ key: 'zürich' }],
    );
    await setPostTags(tenant, creatorId, id, []);
    expect(await tenant.postTag.count({ where: { postId: id } })).toBe(0);
  });

  it('refuses the same keyword twice', async () => {
    const { creatorId, tenant } = await creator();
    const { id } = await post(tenant, creatorId);
    await expect(setPostTags(tenant, creatorId, id, ['Analog', 'analog'])).rejects.toThrow(
      RangeError,
    );
  });

  it('keeps keywords in bounds in the database too', async () => {
    const { creatorId, tenant } = await creator();
    const { id } = await post(tenant, creatorId);
    const insert = (tag: string, key: string, position: number) =>
      runSql(
        ctx.url,
        'INSERT INTO post_tags (post_id, creator_id, key, tag, position) VALUES ($1, $2, $3, $4, $5)',
        [id, creatorId, key, tag, position],
      );
    await expectCheck(insert(' analog', 'analog', 0), 'post_tags_tag_valid');
    await expectCheck(insert('a'.repeat(31), 'a'.repeat(30), 0), 'post_tags_tag_valid');
    await expectCheck(insert('ana\tlog', 'ana\tlog', 0), 'post_tags_tag_valid');
    await expectCheck(insert('analog', '', 0), 'post_tags_key_valid');
    await expectCheck(insert('analog', 'analog', 10), 'post_tags_position_valid');
  });
});

describe('collections', () => {
  it('holds posts, each once, and keeps the time a post was added', async () => {
    const { creatorId, tenant } = await creator();
    const { id } = await post(tenant, creatorId);
    const first = await collection(tenant, creatorId);
    const second = await collection(tenant, creatorId, 'Rezepte');
    await setPostCollections(tenant, creatorId, id, [first.id]);
    const [added] = await tenant.collectionPost.findMany({ where: { postId: id } });
    await setPostCollections(tenant, creatorId, id, [first.id, second.id]);
    const rows = await tenant.collectionPost.findMany({
      where: { postId: id },
      orderBy: { createdAt: 'asc' },
    });
    expect(rows.map((row) => row.collectionId).sort()).toEqual([first.id, second.id].sort());
    expect(rows.find((row) => row.collectionId === first.id)?.createdAt).toEqual(added?.createdAt);
    await setPostCollections(tenant, creatorId, id, []);
    expect(await tenant.collectionPost.count({ where: { postId: id } })).toBe(0);
  });

  it('keeps a post in a collection in the trash, so that restoring brings it back', async () => {
    const { creatorId, tenant } = await creator();
    const { id } = await post(tenant, creatorId);
    const kept = await collection(tenant, creatorId);
    const trashed = await collection(tenant, creatorId);
    await setPostCollections(tenant, creatorId, id, [kept.id, trashed.id]);
    await tenant.collection.update({ where: { id: trashed.id }, data: { deletedAt: new Date() } });
    // The editor lists only collections out of the trash.
    await setPostCollections(tenant, creatorId, id, []);
    const rows = await tenant.collectionPost.findMany({ where: { postId: id } });
    expect(rows.map((row) => row.collectionId)).toEqual([trashed.id]);
  });

  it('puts a new post last and keeps the place of one that stays (F-47)', async () => {
    const { creatorId, tenant } = await creator();
    const series = await tenant.collection.create({
      data: { creatorId, title: 'Die Reise', position: 0, kind: 'series' },
    });
    expect(series.kind).toBe('series');
    const posts = [];
    for (let i = 0; i < 3; i += 1) posts.push((await post(tenant, creatorId)).id);
    for (const id of posts) await setPostCollections(tenant, creatorId, id, [series.id]);
    const places = async () =>
      (
        await tenant.collectionPost.findMany({
          where: { collectionId: series.id },
          orderBy: { position: 'asc' },
        })
      ).map((row) => [row.postId, row.position]);
    expect(await places()).toEqual(posts.map((id, position) => [id, position]));
    // Saved again, a part keeps its place; taken out and back, it goes last.
    await setPostCollections(tenant, creatorId, posts[0] as string, [series.id]);
    expect(await places()).toEqual(posts.map((id, position) => [id, position]));
    await setPostCollections(tenant, creatorId, posts[0] as string, []);
    await setPostCollections(tenant, creatorId, posts[0] as string, [series.id]);
    expect(await places()).toEqual([
      [posts[1], 1],
      [posts[2], 2],
      [posts[0], 3],
    ]);
    await expect(
      runSql(ctx.url, 'UPDATE collection_posts SET position = -1 WHERE collection_id = $1', [
        series.id,
      ]),
    ).rejects.toThrow(/collection_posts_position_valid/);
  });

  it('cannot hold a post of another creator', async () => {
    const a = await creator();
    const b = await creator();
    const foreign = await post(b.tenant, b.creatorId);
    const own = await collection(a.tenant, a.creatorId);
    await expect(
      runSql(
        ctx.url,
        'INSERT INTO collection_posts (collection_id, post_id, creator_id) VALUES ($1, $2, $3)',
        [own.id, foreign.id, a.creatorId],
      ),
    ).rejects.toThrow(/foreign key/);
  });

  it('keeps title and description in bounds and goes to the trash', async () => {
    const { creatorId, tenant } = await creator();
    const insert = (title: string, description = '') =>
      runSql(
        ctx.url,
        'INSERT INTO collections (id, creator_id, title, description, position, updated_at) VALUES ($1, $2, $3, $4, 0, now())',
        [someUuid(), creatorId, title, description],
      );
    await expectCheck(insert(''), 'collections_title_valid');
    await expectCheck(insert(' Rezepte'), 'collections_title_valid');
    await expectCheck(insert('x'.repeat(61)), 'collections_title_valid');
    await expectCheck(insert('Rezepte', 'x'.repeat(281)), 'collections_description_valid');
    const kept = await collection(tenant, creatorId);
    await tenant.collection.update({ where: { id: kept.id }, data: { deletedAt: new Date() } });
    expect(await tenant.collection.findUnique({ where: { id: kept.id } })).toBeNull();
  });
});

describe('post e-mails and notification choices', () => {
  it('takes a mailing on before it is sent, and sends it with its count', async () => {
    const { creatorId, tenant } = await creator();
    const { id: postId } = await post(tenant, creatorId);
    const mailing = await tenant.postMailing.create({ data: { creatorId, postId } });
    await expectCheck(
      tenant.postMailing.update({ where: { id: mailing.id }, data: { state: 'sending' } }),
      'post_mailings_state_valid',
    );
    await expectCheck(
      tenant.postMailing.update({
        where: { id: mailing.id },
        data: { state: 'sent', startedAt: new Date(), sentAt: new Date() },
      }),
      'post_mailings_state_valid',
    );
    await tenant.postMailing.update({
      where: { id: mailing.id },
      data: { state: 'sent', startedAt: new Date(), sentAt: new Date(), recipients: 0 },
    });
    // One mailing per post.
    await expect(tenant.postMailing.create({ data: { creatorId, postId } })).rejects.toThrow();
  });

  it('keeps one choice per fan, creator and kind', async () => {
    const { creatorId, tenant } = await creator();
    const fan = await createUser(ctx.client);
    await tenant.notificationPref.create({
      data: { userId: fan.id, creatorId, kind: 'new_post', email: false },
    });
    await expect(
      tenant.notificationPref.create({
        data: { userId: fan.id, creatorId, kind: 'new_post', email: true },
      }),
    ).rejects.toThrow();
  });

  it('names the creators a person is a fan of right now, each once', async () => {
    const fan = await createUser(ctx.client);
    const now = new Date('2026-12-11T12:00:00Z');
    const grant = async (creatorId: string, data: Record<string, unknown> = {}) =>
      ctx.client.entitlement.create({
        data: {
          userId: fan.id,
          creatorId,
          resourceType: 'tier',
          resourceId: someUuid(),
          sourceType: 'manual',
          startsAt: new Date(now.getTime() - HOUR),
          ...data,
        },
      });
    const twice = await creator();
    await grant(twice.creatorId);
    await grant(twice.creatorId, { endsAt: new Date(now.getTime() + HOUR) });
    const ending = await creator();
    await grant(ending.creatorId, { endsAt: new Date(now.getTime() + 1) });
    const revoked = await creator();
    await grant(revoked.creatorId, { revokedAt: now });
    const ended = await creator();
    await grant(ended.creatorId, { endsAt: now });
    const later = await creator();
    await grant(later.creatorId, { startsAt: new Date(now.getTime() + 1) });

    const fans = createFans(ctx.client);
    expect(await fans.creatorsOf(fan.id, now)).toEqual([twice.creatorId, ending.creatorId].sort());
    expect(await fans.creatorsOf(fan.id, new Date(now.getTime() + 2))).toEqual(
      [twice.creatorId, later.creatorId].sort(),
    );
    expect(await fans.creatorsOf(someUuid(), now)).toEqual([]);
    expect(await fans.creatorsOf('kaputt', now)).toEqual([]);
  });

  it('gives the worker the addresses and languages of fans, nothing for unknown ids', async () => {
    const fan = await createUser(ctx.client);
    await ctx.client.user.update({ where: { id: fan.id }, data: { locale: 'en' } });
    expect(await ctx.db.mail.addressesOf([fan.id, fan.id, someUuid(), 'kein-id'])).toEqual([
      { userId: fan.id, email: fan.email, locale: 'en' },
    ]);
    expect(await ctx.db.mail.addressesOf([])).toEqual([]);
  });

  it('finds mailings of live posts still waiting or stopped half-way, with an audit entry', async () => {
    const { creatorId, tenant } = await creator();
    const now = new Date();
    const hourAgo = new Date(now.getTime() - HOUR);
    const mailingFor = async (
      postData: Record<string, unknown>,
      mailing: Record<string, unknown> = {},
    ) => {
      const { id: postId } = await post(tenant, creatorId, postData);
      const row = await tenant.postMailing.create({ data: { creatorId, postId, ...mailing } });
      return row.id;
    };
    const waiting = await mailingFor({});
    const due = await mailingFor({ status: 'scheduled', publishAt: hourAgo, publishedAt: hourAgo });
    const stopped = await mailingFor(
      {},
      { state: 'sending', startedAt: new Date(now.getTime() - 2 * HOUR) },
    );
    await mailingFor({}, { state: 'sending', startedAt: now });
    await mailingFor({}, { state: 'sent', startedAt: hourAgo, sentAt: hourAgo, recipients: 3 });
    await mailingFor({ status: 'draft', publishedAt: null });
    const later = new Date(now.getTime() + HOUR);
    await mailingFor({ status: 'scheduled', publishAt: later, publishedAt: later });
    await mailingFor({ deletedAt: hourAgo });

    const found = await duePostMailings(ctx.db, {
      now,
      staleBefore: new Date(now.getTime() - HOUR / 2),
      limit: 100,
    });
    const mine = found.filter((entry) => entry.creatorId === creatorId);
    expect(mine.map((entry) => entry.mailingId).sort()).toEqual([waiting, due, stopped].sort());
    const audit = await ctx.client.auditLog.findFirst({
      where: { action: 'post_mailings.sweep' },
      orderBy: { occurredAt: 'desc' },
    });
    expect(audit).toMatchObject({ targetType: 'table', targetId: 'post_mailings' });
    expect(await duePostMailings(ctx.db, { now, staleBefore: now, limit: 1 })).toHaveLength(1);
  });
});

describe('the search', () => {
  async function scene() {
    const { creatorId, tenant } = await creator();
    const now = new Date();
    const at = (hours: number) => new Date(now.getTime() + hours * HOUR);
    const make = async (data: Record<string, unknown>, tags: string[] = []) => {
      const row = await post(tenant, creatorId, data);
      await setPostTags(tenant, creatorId, row.id, tags);
      return row.id;
    };
    const titled = await make(
      { title: 'Analoge Fotografie', freeBody: 'Ein Abend', publishedAt: at(-1) },
      ['Zürich'],
    );
    const teaser = await make({
      title: 'Abendlicht',
      freeBody: 'Mit dem analogen Film',
      lockedBody: 'Die Belichtung',
      publishedAt: at(-2),
    });
    const lockedOnly = await make({
      title: 'Geheim',
      freeBody: 'Nur für Mitglieder',
      lockedBody: 'Analog entwickelt in Zürich',
      publishedAt: at(-3),
    });
    const draft = await make({ title: 'Analog Entwurf', status: 'draft', publishedAt: null });
    const due = await make({
      title: 'Analog geplant',
      status: 'scheduled',
      publishAt: at(-0.5),
      publishedAt: at(-0.5),
    });
    const later = await make({
      title: 'Analog später',
      status: 'scheduled',
      publishAt: at(5),
      publishedAt: at(5),
    });
    const trashed = await make({ title: 'Analog gelöscht', publishedAt: at(-4) });
    await tenant.post.update({ where: { id: trashed }, data: { deletedAt: now } });
    const other = await creator();
    await post(other.tenant, other.creatorId, { title: 'Analog anderswo' });
    return { creatorId, tenant, now, titled, teaser, lockedOnly, draft, due, later };
  }

  const search = (creatorId: string, terms: string[], now: Date, extra: object = {}) =>
    ctx.db.search.posts({
      creatorId,
      terms,
      now,
      after: null,
      limit: 20,
      tagKey: null,
      collectionId: null,
      ...extra,
    });

  it('finds live posts of the creator by the beginnings of words, saying where', async () => {
    const s = await scene();
    const hits = await search(s.creatorId, ['analog'], s.now);
    expect(hits.map((hit) => hit.id)).toEqual([s.due, s.titled, s.teaser, s.lockedOnly]);
    const byId = new Map(hits.map((hit) => [hit.id, hit]));
    expect(byId.get(s.titled)).toMatchObject({
      inTitle: true,
      inTeaser: false,
      inTitleAndTeaser: true,
    });
    expect(byId.get(s.teaser)).toMatchObject({
      inTitle: false,
      inTeaser: true,
      inTitleAndTeaser: true,
    });
    expect(byId.get(s.lockedOnly)).toMatchObject({
      inTitle: false,
      inTeaser: false,
      inTitleAndTeaser: false,
    });
  });

  it('needs every word, across the parts of a post', async () => {
    const s = await scene();
    const hits = await search(s.creatorId, ['abend', 'analog'], s.now);
    expect(hits.map((hit) => hit.id)).toEqual([s.titled, s.teaser]);
    expect(hits[0]).toMatchObject({ inTitle: false, inTeaser: false, inTitleAndTeaser: true });
  });

  it('reads keywords as part of the title', async () => {
    const s = await scene();
    const hits = await search(s.creatorId, ['zür'], s.now);
    expect(hits.map((hit) => hit.id)).toEqual([s.titled, s.lockedOnly]);
    expect(hits[0]).toMatchObject({ inTitle: true });
    expect(hits[1]).toMatchObject({ inTitle: false, inTitleAndTeaser: false });
  });

  it('filters by keyword and collection and goes on after a post', async () => {
    const s = await scene();
    expect(
      (await search(s.creatorId, ['analog'], s.now, { tagKey: 'zürich' })).map((hit) => hit.id),
    ).toEqual([s.titled]);
    const box = await collection(s.tenant, s.creatorId);
    await setPostCollections(s.tenant, s.creatorId, s.teaser, [box.id]);
    expect(
      (await search(s.creatorId, ['analog'], s.now, { collectionId: box.id })).map((hit) => hit.id),
    ).toEqual([s.teaser]);
    await s.tenant.collection.update({ where: { id: box.id }, data: { deletedAt: s.now } });
    expect(await search(s.creatorId, ['analog'], s.now, { collectionId: box.id })).toEqual([]);
    expect(await search(s.creatorId, ['analog'], s.now, { collectionId: 'kaputt' })).toEqual([]);

    const [first] = await search(s.creatorId, ['analog'], s.now, { limit: 1 });
    expect(first?.id).toBe(s.due);
    const rest = await search(s.creatorId, ['analog'], s.now, {
      after: { at: first?.publishedAt, id: first?.id },
    });
    expect(rest.map((hit) => hit.id)).toEqual([s.titled, s.teaser, s.lockedOnly]);
  });

  it('refuses anything but words, and a malformed creator', async () => {
    const s = await scene();
    await expect(search(s.creatorId, [], s.now)).rejects.toThrow(RangeError);
    await expect(search(s.creatorId, ['analog:*'], s.now)).rejects.toThrow(RangeError);
    await expect(search('kanal', ['analog'], s.now)).rejects.toThrow(RangeError);
  });
});
