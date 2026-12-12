import { describe, expect, it } from 'vitest';
import type { CalendarDate, CreatorType } from '@aera/domain';
import { containsPattern, SIGNALS_READ } from '../src/discovery.js';
import type { LockRef } from '../src/moderation.js';
import { createCreator, createUser, runSql, useDatabase } from './helpers.js';

const ctx = useDatabase();

const NOW = new Date('2026-12-12T10:00:00Z');
const TODAY: CalendarDate = { year: 2026, month: 12, day: 12 };
const DAY = 86_400_000;
const at = (offset: number) => new Date(NOW.getTime() + offset);

let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;

interface PageOptions {
  readonly name?: string;
  readonly tagline?: string;
  readonly city?: string;
  readonly types?: CreatorType[];
  readonly published?: boolean;
  readonly discoverable?: boolean;
  readonly birthDate?: string | null;
  readonly publishedAt?: Date;
}

/** A creator with its owner and page, live and listed unless told otherwise. */
async function page(options: PageOptions = {}) {
  const { creator, owner } = await createCreator(ctx.client);
  await ctx.client.creator.update({
    where: { id: creator.id },
    data: { types: options.types ?? ['music'] },
  });
  const birthDate = options.birthDate === undefined ? '1990-05-01' : options.birthDate;
  await ctx.client.user.update({
    where: { id: owner.id },
    data: { birthDate: birthDate === null ? null : new Date(`${birthDate}T00:00:00Z`) },
  });
  await ctx.db.forCreator(creator.id).page.create({
    data: {
      creatorId: creator.id,
      name: options.name ?? `Seite ${unique()}`,
      tagline: options.tagline ?? '',
      city: options.city ?? '',
      discoverable: options.discoverable ?? true,
      publishedAt: options.published === false ? null : (options.publishedAt ?? at(-10 * DAY)),
    },
  });
  return { creatorId: creator.id, slug: creator.slug, owner };
}

/** A live post of the creator with one rule in force. */
async function post(
  creatorId: string,
  audience: 'public' | 'members',
  publishedAt: Date,
  data: Record<string, unknown> = {},
) {
  const tenant = ctx.db.forCreator(creatorId);
  const created = await tenant.post.create({
    data: {
      creatorId,
      title: `Beitrag ${unique()}`,
      status: 'published',
      publishedAt,
      ...data,
    },
  });
  await tenant.postAccessRule.create({
    data: { creatorId, postId: created.id, kind: audience },
  });
  return created;
}

const query = (narrow: Partial<Parameters<typeof ctx.db.discovery.listed>[0]> = {}) => ({
  today: TODAY,
  now: NOW,
  category: null,
  text: null,
  textTypes: [],
  ...narrow,
});

/** Locks through the moderation, the only way to lock (trigger). */
async function lock(target: LockRef) {
  const moderator = await ctx.client.user.create({
    data: { email: `mod-${unique()}@example.test`, platformRole: 'moderator' },
  });
  const result = await ctx.db.moderation.lock({
    target,
    reason: 'Verstösst gegen die Regeln der Plattform.',
    actorUserId: moderator.id,
    now: at(-DAY),
  });
  expect(result.status).toBe('done');
}

const idsOf = (pages: readonly { creatorId: string }[]) => pages.map((row) => row.creatorId);

async function consenting() {
  const user = await createUser(ctx.client);
  await ctx.db.onboarding.setMeasurementConsent(user.id, { version: '2026-12', at: NOW });
  return user;
}

describe('which pages the feed lists (F-29)', () => {
  it('lists published pages of adults and nothing else', async () => {
    const listed = await page();
    const draft = await page({ published: false });
    const optedOut = await page({ discoverable: false });
    const minor = await page({ birthDate: '2010-01-01' });
    const unknownAge = await page({ birthDate: null });
    const lockedPage = await page();
    await lock({ type: 'page', creatorId: lockedPage.creatorId, id: lockedPage.creatorId });
    const lockedOwner = await page();
    await lock({ type: 'user', id: lockedOwner.owner.id });

    const ids = idsOf(await ctx.db.discovery.listed(query()));
    expect(ids).toContain(listed.creatorId);
    for (const hidden of [draft, optedOut, minor, unknownAge, lockedPage, lockedOwner]) {
      expect(ids).not.toContain(hidden.creatorId);
    }
    expect(idsOf(await ctx.db.discovery.listedByIds([draft.creatorId], TODAY, NOW))).toEqual([]);
    expect(await ctx.db.discovery.profile(minor.slug, TODAY, NOW)).toBeNull();
  });

  it('lists an owner from the day they turn 18', async () => {
    const turning = await page({ birthDate: '2008-12-12' });
    const tomorrow = await page({ birthDate: '2008-12-13' });
    const ids = idsOf(await ctx.db.discovery.listed(query()));
    expect(ids).toContain(turning.creatorId);
    expect(ids).not.toContain(tomorrow.creatorId);
  });

  it('drops a page whose owner deleted the account', async () => {
    const gone = await page();
    expect(idsOf(await ctx.db.discovery.listed(query()))).toContain(gone.creatorId);
    const result = await ctx.db.deletion.deleteAccount({ userId: gone.owner.id, at: NOW });
    expect(result.status).toBe('deleted');
    expect(idsOf(await ctx.db.discovery.listed(query()))).not.toContain(gone.creatorId);
  });

  it('drops a page while it runs out, and lists it again once withdrawn (F-13)', async () => {
    const closing = await page();
    const actor = { kind: 'user' as const, userId: closing.owner.id };
    const started = await ctx.db.closures.start(closing.creatorId, {
      message: { kind: 'suggested' },
      sendAt: NOW,
      at: NOW,
      actor,
    });
    if (started.kind !== 'started') throw new Error(`Expected a closure, got ${started.kind}`);
    expect(idsOf(await ctx.db.discovery.listed(query()))).not.toContain(closing.creatorId);
    expect(await ctx.db.discovery.listedByIds([closing.creatorId], TODAY, NOW)).toEqual([]);
    expect(await ctx.db.discovery.profile(closing.slug, TODAY, NOW)).toBeNull();

    await ctx.db.closures.withdraw(closing.creatorId, started.closure.id, { at: NOW, actor });
    expect(idsOf(await ctx.db.discovery.listed(query()))).toContain(closing.creatorId);
  });

  it('dates the newest public post, live and not locked, and nothing else', async () => {
    const quiet = await page();
    const active = await page();
    await post(active.creatorId, 'public', at(-3 * DAY));
    await post(active.creatorId, 'members', at(-1 * DAY));
    const locked = await post(active.creatorId, 'public', at(-2 * DAY));
    await lock({ type: 'post', creatorId: active.creatorId, id: locked.id });
    await post(active.creatorId, 'public', at(-2 * DAY), { deletedAt: at(-DAY) });
    await post(active.creatorId, 'public', at(DAY), { status: 'scheduled', publishAt: at(DAY) });
    const due = await page();
    await post(due.creatorId, 'public', at(-5 * DAY), {
      status: 'scheduled',
      publishAt: at(-5 * DAY),
    });
    const rows = await ctx.db.discovery.listedByIds(
      [quiet.creatorId, active.creatorId, due.creatorId],
      TODAY,
      NOW,
    );
    const newest = new Map(rows.map((row) => [row.creatorId, row.lastPublicPostAt]));
    expect(newest.get(quiet.creatorId)).toBeNull();
    expect(newest.get(active.creatorId)).toEqual(at(-3 * DAY));
    expect(newest.get(due.creatorId)).toEqual(at(-5 * DAY));
  });

  it('counts a post as public only once its later rule applies', async () => {
    const later = await page();
    const tenant = ctx.db.forCreator(later.creatorId);
    const created = await tenant.post.create({
      data: {
        creatorId: later.creatorId,
        title: 'Bald frei',
        status: 'published',
        publishedAt: at(-DAY),
      },
    });
    await tenant.postAccessRule.create({
      data: {
        creatorId: later.creatorId,
        postId: created.id,
        kind: 'public',
        availableFrom: at(DAY),
      },
    });
    const [before] = await ctx.db.discovery.listedByIds([later.creatorId], TODAY, NOW);
    expect(before?.lastPublicPostAt).toBeNull();
    const [after] = await ctx.db.discovery.listedByIds([later.creatorId], TODAY, at(2 * DAY));
    expect(after?.lastPublicPostAt).toEqual(at(-DAY));
  });

  it('gives a card what the template shows and the preview its «Über mich»', async () => {
    const mira = await page({
      name: 'Mira Vale',
      tagline: 'Elektronische Musik zwischen Nachtbus und Tonstudio.',
      city: 'Zürich',
      types: ['music', 'other'],
    });
    await ctx.db.forCreator(mira.creatorId).page.update({
      where: { creatorId: mira.creatorId },
      data: { about: 'Ich sammle Geräusche.' },
    });
    const [card] = await ctx.db.discovery.listedByIds([mira.creatorId, 'kaputt'], TODAY, NOW);
    expect(card).toEqual({
      creatorId: mira.creatorId,
      slug: mira.slug,
      name: 'Mira Vale',
      tagline: 'Elektronische Musik zwischen Nachtbus und Tonstudio.',
      city: 'Zürich',
      types: ['music', 'other'],
      avatarId: null,
      coverId: null,
      publishedAt: at(-10 * DAY),
      lastPublicPostAt: null,
    });
    expect(await ctx.db.discovery.profile(mira.slug, TODAY, NOW)).toEqual({
      ...card,
      about: 'Ich sammle Geräusche.',
    });
    expect(await ctx.db.discovery.profile('gibt-es-nicht', TODAY, NOW)).toBeNull();
    expect(await ctx.db.discovery.listedByIds([], TODAY, NOW)).toEqual([]);
    expect(await ctx.db.discovery.listedByIds(['kaputt'], TODAY, NOW)).toEqual([]);
  });
});

describe('the pictures of a card', () => {
  async function picture(
    creatorId: string,
    ownerId: string,
    purpose: 'avatar' | 'cover',
    status: 'ready' | 'processing',
  ) {
    return ctx.db.forCreator(creatorId).media.create({
      data: {
        creatorId,
        uploadedBy: ownerId,
        purpose,
        status,
        fileName: `${purpose}-${unique()}.jpg`,
        declaredType: 'image/jpeg',
        contentType: 'image/jpeg',
        byteSize: 4096n,
        variants:
          status === 'ready'
            ? [{ name: 'original', contentType: 'image/jpeg', byteSize: 4096 }]
            : [],
        createdAt: at(-2 * DAY),
        uploadExpiresAt: at(-DAY),
        processedAt: status === 'ready' ? at(-DAY) : null,
      },
    });
  }

  it('shows checked pictures only, as the page does', async () => {
    const shown = await page();
    const avatar = await picture(shown.creatorId, shown.owner.id, 'avatar', 'ready');
    const cover = await picture(shown.creatorId, shown.owner.id, 'cover', 'processing');
    await ctx.db.forCreator(shown.creatorId).page.update({
      where: { creatorId: shown.creatorId },
      data: { avatarId: avatar.id, coverId: cover.id },
    });
    const [card] = await ctx.db.discovery.listedByIds([shown.creatorId], TODAY, NOW);
    expect(card?.avatarId).toBe(avatar.id);
    expect(card?.coverId).toBeNull();

    await ctx.db.forCreator(shown.creatorId).media.update({
      where: { id: avatar.id },
      data: { deletedAt: NOW },
    });
    const [after] = await ctx.db.discovery.listedByIds([shown.creatorId], TODAY, NOW);
    expect(after?.avatarId).toBeNull();
  });
});

describe('searching and filtering the feed', () => {
  it('finds text in the name, tagline and city, and category names', async () => {
    const word = unique();
    const byName = await page({ name: `Atelier ${word}` });
    const byTagline = await page({ tagline: `Siebdruck und ${word.toUpperCase()}` });
    const byCity = await page({ city: `Bern-${word}` });
    const byType = await page({ types: ['art'] });
    const other = await page({ types: ['text'] });

    const found = idsOf(await ctx.db.discovery.listed(query({ text: ` ${word} ` })));
    expect(found).toEqual(
      expect.arrayContaining([byName.creatorId, byTagline.creatorId, byCity.creatorId]),
    );
    expect(found).not.toContain(byType.creatorId);
    expect(found).not.toContain(other.creatorId);

    const viaType = idsOf(
      await ctx.db.discovery.listed(query({ text: 'kunst', textTypes: ['art'] })),
    );
    expect(viaType).toContain(byType.creatorId);
    expect(viaType).not.toContain(other.creatorId);
  });

  it('takes wildcards in the text literally', async () => {
    const percent = await page({ name: `100% ${unique()}` });
    const plain = await page({ name: `1000 ${unique()}` });
    const found = idsOf(await ctx.db.discovery.listed(query({ text: '100%' })));
    expect(found).toContain(percent.creatorId);
    expect(found).not.toContain(plain.creatorId);
    expect(containsPattern('a_b\\c%')).toBe('%a\\_b\\\\c\\%%');
  });

  it('narrows to one category, and an empty search to none', async () => {
    const music = await page({ types: ['music'] });
    const art = await page({ types: ['art', 'video'] });
    const ids = idsOf(await ctx.db.discovery.listed(query({ category: 'video', text: '  ' })));
    expect(ids).toContain(art.creatorId);
    expect(ids).not.toContain(music.creatorId);
  });
});

describe('the watch list', () => {
  it('saves, lists the newest first, removes and takes over a device', async () => {
    const fan = await createUser(ctx.client);
    const a = await page();
    const b = await page();
    const c = await page();
    expect(await ctx.db.discovery.save(fan.id, a.creatorId, at(-2 * DAY))).toBe(true);
    expect(await ctx.db.discovery.save(fan.id, a.creatorId, at(-DAY))).toBe(false);
    expect(await ctx.db.discovery.save(fan.id, b.creatorId, at(-DAY))).toBe(true);
    expect(await ctx.db.discovery.watchlist(fan.id)).toEqual([b.creatorId, a.creatorId]);

    expect(
      await ctx.db.discovery.merge(fan.id, [a.creatorId, c.creatorId, c.creatorId, 'kaputt'], NOW),
    ).toBe(1);
    expect(await ctx.db.discovery.watchlist(fan.id)).toEqual([
      c.creatorId,
      b.creatorId,
      a.creatorId,
    ]);
    expect(await ctx.db.discovery.unsave(fan.id, b.creatorId)).toBe(true);
    expect(await ctx.db.discovery.unsave(fan.id, b.creatorId)).toBe(false);
    expect(await ctx.db.discovery.watchlist(fan.id)).toEqual([c.creatorId, a.creatorId]);
  });

  it('refuses ids that are not ids', async () => {
    const fan = await createUser(ctx.client);
    const a = await page();
    expect(await ctx.db.discovery.save('kaputt', a.creatorId, NOW)).toBe(false);
    expect(await ctx.db.discovery.save(fan.id, 'kaputt', NOW)).toBe(false);
    expect(await ctx.db.discovery.unsave(fan.id, 'kaputt')).toBe(false);
    expect(await ctx.db.discovery.merge('kaputt', [a.creatorId], NOW)).toBe(0);
    expect(await ctx.db.discovery.merge(fan.id, ['kaputt'], NOW)).toBe(0);
    expect(await ctx.db.discovery.watchlist('kaputt')).toEqual([]);
  });

  it('goes with the account and is in the data export', async () => {
    const fan = await createUser(ctx.client);
    const a = await page();
    await ctx.db.discovery.save(fan.id, a.creatorId, NOW);
    const data = await ctx.db.privacy.personalDataOf(fan.id);
    expect(data?.discover.watchlist).toEqual([{ creatorId: a.creatorId, createdAt: NOW }]);
    expect(data?.addresses.get(a.creatorId)).toBe(a.slug);

    const result = await ctx.db.deletion.deleteAccount({ userId: fan.id, at: NOW });
    expect(result.status).toBe('deleted');
    expect(await ctx.db.discovery.watchlist(fan.id)).toEqual([]);
    const audit = await ctx.client.auditLog.findFirst({
      where: { action: 'account.deleted', targetId: fan.id },
      select: { metadata: true },
    });
    expect(audit?.metadata).toMatchObject({ watchlist: 1 });
  });
});

describe('what the feed learns, only with consent (F-08, F-29)', () => {
  it('keeps nothing without consent', async () => {
    const fan = await createUser(ctx.client);
    const a = await page();
    expect(
      await ctx.db.discovery.record(fan.id, { kind: 'profile', creatorId: a.creatorId }, NOW),
    ).toBe(false);
    expect(
      await ctx.db.discovery.record(fan.id, { kind: 'category', creatorType: 'music' }, NOW),
    ).toBe(false);
    expect(await ctx.client.discoverySignal.count({ where: { userId: fan.id } })).toBe(0);
  });

  it('refuses a signal without consent even in plain SQL', async () => {
    const fan = await createUser(ctx.client);
    await expect(
      runSql(
        ctx.url,
        `INSERT INTO discovery_signals (id, user_id, kind, creator_type) VALUES (gen_random_uuid(), $1, 'category', 'music')`,
        [fan.id],
      ),
    ).rejects.toThrow(/need the consent to the measurement/);
  });

  it('keeps and sums what a consenting person did, and forgets it on request', async () => {
    const fan = await consenting();
    const a = await page();
    const b = await page();
    const record = (signal: Parameters<typeof ctx.db.discovery.record>[1]) =>
      ctx.db.discovery.record(fan.id, signal, NOW);
    expect(await record({ kind: 'profile', creatorId: a.creatorId })).toBe(true);
    expect(await record({ kind: 'profile', creatorId: a.creatorId })).toBe(true);
    expect(await record({ kind: 'profile', creatorId: b.creatorId })).toBe(true);
    expect(await record({ kind: 'category', creatorType: 'art' })).toBe(true);
    expect(await record({ kind: 'profile', creatorId: 'kaputt' })).toBe(false);
    expect(
      await ctx.db.discovery.record('kaputt', { kind: 'category', creatorType: 'art' }, NOW),
    ).toBe(false);

    const learned = await ctx.db.discovery.learned(fan.id);
    expect(learned.viewedCreators).toEqual(
      new Map([
        [a.creatorId, 2],
        [b.creatorId, 1],
      ]),
    );
    expect(learned.viewedCategories).toEqual(new Map([['art', 1]]));

    const data = await ctx.db.privacy.personalDataOf(fan.id);
    expect(data?.discover.signals).toHaveLength(4);
    expect(data?.discover.signals[3]).toEqual({
      kind: 'category',
      creatorId: null,
      creatorType: 'art',
      createdAt: NOW,
    });

    expect(await ctx.db.discovery.forget(fan.id)).toBe(4);
    expect((await ctx.db.discovery.learned(fan.id)).viewedCreators.size).toBe(0);
    expect(await ctx.db.discovery.forget('kaputt')).toBe(0);
    expect((await ctx.db.discovery.learned('kaputt')).viewedCategories.size).toBe(0);
  });

  it('reads only the newest signals', async () => {
    const fan = await consenting();
    const a = await page();
    await ctx.client.discoverySignal.createMany({
      data: Array.from({ length: SIGNALS_READ + 5 }, (_, index) => ({
        userId: fan.id,
        kind: 'profile' as const,
        creatorId: a.creatorId,
        createdAt: at(-index * 1000),
      })),
    });
    const learned = await ctx.db.discovery.learned(fan.id);
    expect(learned.viewedCreators.get(a.creatorId)).toBe(SIGNALS_READ);
  });

  it('forgets everything when the consent is withdrawn', async () => {
    const fan = await consenting();
    await ctx.db.discovery.record(fan.id, { kind: 'category', creatorType: 'music' }, NOW);
    await ctx.db.onboarding.setMeasurementConsent(fan.id, null);
    expect(await ctx.client.discoverySignal.count({ where: { userId: fan.id } })).toBe(0);
    expect(
      await ctx.db.discovery.record(fan.id, { kind: 'category', creatorType: 'music' }, NOW),
    ).toBe(false);
  });

  it('forgets everything when the account is deleted', async () => {
    const fan = await consenting();
    await ctx.db.discovery.record(fan.id, { kind: 'category', creatorType: 'music' }, NOW);
    await ctx.db.deletion.deleteAccount({ userId: fan.id, at: NOW });
    expect(await ctx.client.discoverySignal.count({ where: { userId: fan.id } })).toBe(0);
  });

  it('never changes a signal, and names exactly one target', async () => {
    const fan = await consenting();
    const a = await page();
    await ctx.db.discovery.record(fan.id, { kind: 'profile', creatorId: a.creatorId }, NOW);
    await expect(
      runSql(ctx.url, `UPDATE discovery_signals SET created_at = now() WHERE user_id = $1`, [
        fan.id,
      ]),
    ).rejects.toThrow(/not changed, only deleted/);
    await expect(
      runSql(
        ctx.url,
        `INSERT INTO discovery_signals (id, user_id, kind, creator_id, creator_type) VALUES (gen_random_uuid(), $1, 'profile', $2, 'music')`,
        [fan.id, a.creatorId],
      ),
    ).rejects.toThrow(/discovery_signals_target/);
    await expect(
      runSql(
        ctx.url,
        `INSERT INTO discovery_signals (id, user_id, kind) VALUES (gen_random_uuid(), $1, 'category')`,
        [fan.id],
      ),
    ).rejects.toThrow(/discovery_signals_target/);
  });
});

describe('the city of a page', () => {
  it('is one trimmed line of at most 60 characters', async () => {
    const { creatorId } = await page({ city: 'Zürich' });
    for (const city of [' Zürich', 'Zü\nrich', 'x'.repeat(61)]) {
      await expect(
        runSql(ctx.url, `UPDATE pages SET city = $1 WHERE creator_id = $2`, [city, creatorId]),
      ).rejects.toThrow(/pages_city_valid/);
    }
    await runSql(ctx.url, `UPDATE pages SET city = $1 WHERE creator_id = $2`, [
      'x'.repeat(60),
      creatorId,
    ]);
  });
});

describe('who also chose what (F-29)', () => {
  async function tierOf(creatorId: string) {
    return ctx.db.forCreator(creatorId).tier.create({
      data: { creatorId, name: `Stufe ${unique()}`, position: 0 },
    });
  }

  async function member(userId: string, creatorId: string, end: Date | null = null) {
    const tier = await tierOf(creatorId);
    return ctx.client.entitlement.create({
      data: {
        userId,
        creatorId,
        resourceType: 'tier',
        resourceId: tier.id,
        sourceType: 'manual',
        startsAt: at(-30 * DAY),
        endsAt: end,
      },
    });
  }

  it('counts consenting people who chose a creator together with mine', async () => {
    const viewer = await consenting();
    const seed = await page();
    const often = await page();
    const once = await page();
    const ended = await page();

    const both = await consenting();
    await ctx.db.discovery.save(both.id, seed.creatorId, NOW);
    await ctx.db.discovery.save(both.id, often.creatorId, NOW);
    await member(both.id, once.creatorId);
    await member(both.id, ended.creatorId, at(-DAY));

    const viaMembership = await consenting();
    await member(viaMembership.id, seed.creatorId);
    await ctx.db.discovery.save(viaMembership.id, often.creatorId, NOW);

    const withoutConsent = await createUser(ctx.client);
    await ctx.db.discovery.save(withoutConsent.id, seed.creatorId, NOW);
    await ctx.db.discovery.save(withoutConsent.id, once.creatorId, NOW);

    // The viewer's own choices do not count for themselves.
    await ctx.db.discovery.save(viewer.id, seed.creatorId, NOW);
    await ctx.db.discovery.save(viewer.id, ended.creatorId, NOW);

    const counts = await ctx.db.fans.chosenTogether(viewer.id, [seed.creatorId, 'kaputt'], NOW);
    expect(counts.get(often.creatorId)).toBe(2);
    expect(counts.get(once.creatorId)).toBe(1);
    expect(counts.has(ended.creatorId)).toBe(false);
    expect(counts.has(seed.creatorId)).toBe(false);

    expect(await ctx.db.fans.chosenTogether(viewer.id, [], NOW)).toEqual(new Map());
    expect(await ctx.db.fans.chosenTogether('kaputt', [seed.creatorId], NOW)).toEqual(new Map());
  });
});
