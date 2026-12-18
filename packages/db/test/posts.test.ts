import { DEFAULT_GLASS, type PostRule } from '@aera/domain';
import { describe, expect, it } from 'vitest';
import { DbRuleViolation, translateDbError } from '../src/errors.js';
import { glassColumns, glassOfPost } from '../src/glass.js';
import { syncPrices } from '../src/offers.js';
import {
  demotePostsWithoutReaders,
  loadPostRules,
  publishScheduledPosts,
  restoreDemotedPosts,
  sameRules,
  setPollOptions,
  setPostMedia,
  setPostRules,
} from '../src/posts.js';
import { purgeTrash } from '../src/trash.js';
import { createCreator, createUser, runSql, someUuid, useDatabase } from './helpers.js';

/**
 * Posts (section 8): text in two parts, access rules kept with their time,
 * uploads per kind, polls, prices for single sale, defaults and templates,
 * and the template rule for deleting the last tier.
 */

const ctx = useDatabase();

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

async function creator() {
  const { creator: row, owner } = await createCreator(ctx.client);
  return { creatorId: row.id, owner, tenant: ctx.db.forCreator(row.id) };
}

type Tenant = ReturnType<typeof ctx.db.forCreator>;

async function tier(tenant: Tenant, creatorId: string, kind: 'paid' | 'free' = 'paid') {
  return tenant.tier.create({
    data: { creatorId, name: kind === 'free' ? 'Follower' : 'Studio-Pass', position: 0, kind },
  });
}

async function post(tenant: Tenant, creatorId: string, data: Record<string, unknown> = {}) {
  return tenant.post.create({ data: { creatorId, title: 'Neue Demo', ...data } });
}

async function upload(
  tenant: Tenant,
  creatorId: string,
  uploadedBy: string,
  purpose: 'image' | 'video' | 'audio' | 'file' | 'avatar',
) {
  return tenant.media.create({
    data: {
      creatorId,
      uploadedBy,
      purpose,
      fileName: `${purpose}.bin`,
      declaredType: 'application/octet-stream',
      byteSize: 4096n,
      uploadExpiresAt: new Date(Date.now() + HOUR),
    },
  });
}

async function expectRule(promise: Promise<unknown>, rule: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => translateDbError(caught),
  );
  expect(error).toBeInstanceOf(DbRuleViolation);
  expect((error as DbRuleViolation).rule).toBe(rule);
}

/** A check constraint refused the write, whether it came through Prisma or plain SQL. */
async function expectCheck(promise: Promise<unknown>, constraint: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  const cause = (error as { meta?: { driverAdapterError?: { cause?: Record<string, unknown> } } })
    ?.meta?.driverAdapterError?.cause;
  const found = cause
    ? { code: cause.originalCode, message: String(cause.originalMessage) }
    : {
        code: (error as { code?: unknown } | null)?.code,
        message: `"${String((error as { constraint?: unknown } | null)?.constraint)}"`,
      };
  expect(found.code).toBe('23514');
  expect(found.message).toContain(`"${constraint}"`);
}

const rule = (
  kind: PostRule['kind'],
  tierIds: string[] = [],
  availableFrom: Date | null = null,
): PostRule => ({ kind, tierIds, availableFrom });

describe('posts', () => {
  it('keeps title and text as the template limits them', async () => {
    const { creatorId, tenant } = await creator();
    const made = await post(tenant, creatorId, { freeBody: 'Frei.', lockedBody: 'Gesperrt.' });
    expect(made).toMatchObject({ kind: 'text', status: 'draft', publishAt: null });
    for (const title of ['', ' Demo', 'Zwei\nZeilen', 'x'.repeat(121)]) {
      await expectCheck(post(tenant, creatorId, { title }), 'posts_title_length');
    }
    await post(tenant, creatorId, { title: 'x'.repeat(120) });
    for (const parts of [
      { freeBody: ' Frei' },
      { lockedBody: 'Gesperrt\n' },
      { freeBody: 'a\r\nb' },
      { freeBody: 'a'.repeat(4000), lockedBody: 'b'.repeat(4001) },
    ]) {
      await expectCheck(post(tenant, creatorId, parts), 'posts_body_parts');
    }
    await post(tenant, creatorId, { freeBody: 'a'.repeat(4000), lockedBody: 'b'.repeat(4000) });
  });

  it('has a web address exactly when it is a link', async () => {
    const { creatorId, tenant } = await creator();
    await post(tenant, creatorId, { kind: 'link', linkUrl: 'https://example.com/mix' });
    for (const data of [
      { kind: 'link' },
      { kind: 'text', linkUrl: 'https://example.com' },
      { kind: 'link', linkUrl: 'javascript:alert(1)' },
      { kind: 'link', linkUrl: 'https://example.com/a b' },
      { kind: 'link', linkUrl: `https://example.com/${'a'.repeat(2030)}` },
    ]) {
      await expectCheck(post(tenant, creatorId, data), 'posts_link');
    }
  });

  it('has the times its state needs', async () => {
    const { creatorId, tenant } = await creator();
    const { id: tierId } = await tier(tenant, creatorId);
    await expectCheck(post(tenant, creatorId, { status: 'scheduled' }), 'posts_scheduled_has_time');
    const soon = new Date(Date.now() + HOUR);
    await expectCheck(
      post(tenant, creatorId, { status: 'scheduled', publishAt: soon }),
      'posts_scheduled_has_time',
    );
    await expectCheck(
      post(tenant, creatorId, { status: 'scheduled', publishAt: soon, publishedAt: new Date() }),
      'posts_scheduled_has_time',
    );
    await expectCheck(post(tenant, creatorId, { status: 'published' }), 'posts_published_has_time');
    await expectCheck(
      post(tenant, creatorId, {
        status: 'published',
        publishedAt: new Date(),
        publishAt: new Date(),
      }),
      'posts_published_has_time',
    );
    await expectCheck(
      post(tenant, creatorId, {
        status: 'published',
        publishedAt: new Date(),
        demotedWithTierId: tierId,
      }),
      'posts_demoted_is_draft',
    );
  });

  it('keeps its kind while it holds uploads or answers', async () => {
    const { creatorId, owner, tenant } = await creator();
    const gallery = await post(tenant, creatorId, { kind: 'image' });
    const picture = await upload(tenant, creatorId, owner.id, 'image');
    await setPostMedia(tenant, creatorId, gallery.id, [{ mediaId: picture.id, locked: true }]);
    await expectRule(
      tenant.post.update({ where: { id: gallery.id }, data: { kind: 'text' } }),
      'postKindChange',
    );
    const poll = await post(tenant, creatorId, { kind: 'poll' });
    await setPollOptions(tenant, creatorId, poll.id, ['Ja', 'Nein']);
    await expectRule(
      tenant.post.update({ where: { id: poll.id }, data: { kind: 'text' } }),
      'postKindChange',
    );
    // Once they are gone, the kind can change.
    await setPostMedia(tenant, creatorId, gallery.id, []);
    await tenant.post.update({ where: { id: gallery.id }, data: { kind: 'text' } });
    await tenant.post.update({ where: { id: gallery.id }, data: { title: 'Nur Text' } });
  });

  it('has its own frosted glass whole or not at all, and a visibility (M-7, M-8)', async () => {
    const { creatorId, tenant } = await creator();
    const row = await post(tenant, creatorId);
    expect(row.visibility).toBe('glass');
    expect(glassOfPost(row)).toBeNull();
    const own = {
      ...DEFAULT_GLASS,
      strength: 1 as const,
      showDate: false,
      text: 'Nur für die Crew.',
      teaser: 'short' as const,
    };
    const saved = await tenant.post.update({
      where: { id: row.id },
      data: { ...glassColumns(own), visibility: 'title' },
    });
    expect(glassOfPost(saved)).toEqual(own);
    expect(saved.visibility).toBe('title');
    const back = await tenant.post.update({ where: { id: row.id }, data: glassColumns(null) });
    expect(glassOfPost(back)).toBeNull();

    await expectCheck(
      tenant.post.update({ where: { id: row.id }, data: { glassStrength: 2 } }),
      'posts_glass_whole',
    );
    // The teaser belongs to the post's own glass as well (F-44).
    await expectCheck(
      tenant.post.update({
        where: { id: row.id },
        data: { ...glassColumns(own), glassTeaser: null },
      }),
      'posts_glass_whole',
    );
    // So does the number of comments (F-46).
    await expectCheck(
      tenant.post.update({
        where: { id: row.id },
        data: { ...glassColumns(own), glassShowCommentCount: null },
      }),
      'posts_glass_whole',
    );
    await expectCheck(
      tenant.post.update({
        where: { id: row.id },
        data: { ...glassColumns(own), glassStrength: 5 },
      }),
      'posts_glass_strength_valid',
    );
    await expectCheck(
      tenant.post.update({
        where: { id: row.id },
        data: { ...glassColumns(own), glassText: 'x'.repeat(121) },
      }),
      'posts_glass_text_valid',
    );
  });

  it('stays out of reads while in the trash', async () => {
    const { creatorId, tenant } = await creator();
    const kept = await post(tenant, creatorId);
    const gone = await post(tenant, creatorId, { deletedAt: new Date() });
    expect((await tenant.post.findMany()).map((row) => row.id)).toEqual([kept.id]);
    expect(
      (await tenant.post.findMany({ where: { deletedAt: { not: null } } })).map((row) => row.id),
    ).toEqual([gone.id]);
  });
});

describe('access rules kept with their time (V-1, V-7)', () => {
  it('adds new rules and keeps the old ones as superseded', async () => {
    const { creatorId, tenant } = await creator();
    const paid = await tier(tenant, creatorId);
    const { id: postId } = await post(tenant, creatorId);
    const first = new Date('2026-12-11T10:00:00Z');
    const later = new Date('2026-12-18T10:00:00Z');

    expect(
      await tenant.transaction((tx) =>
        setPostRules(
          tx,
          creatorId,
          postId,
          [rule('tiers', [paid.id]), rule('purchase'), rule('public', [], later)],
          first,
        ),
      ),
    ).toBe(true);
    // The same rules again, in another order: nothing is written.
    expect(
      await setPostRules(
        tenant,
        creatorId,
        postId,
        [rule('public', [], later), rule('purchase'), rule('tiers', [paid.id])],
        new Date('2026-12-11T11:00:00Z'),
      ),
    ).toBe(false);
    expect(await tenant.postAccessRule.count()).toBe(3);

    const second = new Date('2026-12-11T12:00:00Z');
    expect(await setPostRules(tenant, creatorId, postId, [rule('members')], second)).toBe(true);
    expect((await loadPostRules(tenant, [postId])).get(postId)).toEqual([rule('members')]);
    const history = await tenant.postAccessRule.findMany({
      where: { postId, supersededAt: second },
      select: { kind: true, createdAt: true, tiers: { select: { tierId: true } } },
      orderBy: { kind: 'asc' },
    });
    expect(history).toEqual([
      { kind: 'public', createdAt: first, tiers: [] },
      { kind: 'tiers', createdAt: first, tiers: [{ tierId: paid.id }] },
      { kind: 'purchase', createdAt: first, tiers: [] },
    ]);
  });

  it('loads the rules of several posts at once', async () => {
    const { creatorId, tenant } = await creator();
    const a = await post(tenant, creatorId);
    const b = await post(tenant, creatorId);
    await setPostRules(tenant, creatorId, a.id, [rule('public')], new Date());
    const rules = await loadPostRules(tenant, [a.id, b.id]);
    expect(rules.get(a.id)).toEqual([rule('public')]);
    expect(rules.get(b.id)).toEqual([]);
    expect(await loadPostRules(tenant, [])).toEqual(new Map());
  });

  it('compares rules by what they say', () => {
    const at = new Date('2026-12-20T00:00:00Z');
    expect(sameRules([rule('tiers', ['a', 'b'])], [rule('tiers', ['b', 'a'])])).toBe(true);
    expect(sameRules([rule('tiers', ['a'])], [rule('tiers', ['b'])])).toBe(false);
    expect(sameRules([rule('public', [], at)], [rule('public')])).toBe(false);
    expect(sameRules([rule('public')], [rule('public'), rule('purchase')])).toBe(false);
    expect(sameRules([rule('public'), rule('public')], [rule('public'), rule('purchase')])).toBe(
      false,
    );
  });

  it('never changes or removes a rule on its own', async () => {
    const { creatorId, tenant } = await creator();
    const { id: postId } = await post(tenant, creatorId);
    await setPostRules(tenant, creatorId, postId, [rule('public')], new Date());
    const [row] = await tenant.postAccessRule.findMany({ where: { postId } });
    const id = row?.id ?? '';
    await expectRule(
      tenant.postAccessRule.update({ where: { id }, data: { kind: 'members' } }),
      'postRule',
    );
    await expectRule(tenant.postAccessRule.delete({ where: { id } }), 'postRule');
    const at = new Date(Date.now() + HOUR);
    await tenant.postAccessRule.update({ where: { id }, data: { supersededAt: at } });
    await expectRule(
      tenant.postAccessRule.update({ where: { id }, data: { supersededAt: new Date() } }),
      'postRule',
    );
  });

  it('keeps early access as hours after the publication (V-10)', async () => {
    const { creatorId, tenant } = await creator();
    const studio = await tier(tenant, creatorId);
    const atelier = await tier(tenant, creatorId);
    const { id: postId } = await post(tenant, creatorId);
    const delayed: PostRule = {
      kind: 'tiers',
      tierIds: [atelier.id, studio.id],
      availableFrom: null,
      afterHours: 48,
    };
    const early = rule('tiers', [studio.id]);
    const purchase = rule('purchase');
    const rules = [early, delayed, purchase];
    expect(await setPostRules(tenant, creatorId, postId, rules, new Date())).toBe(true);
    const loaded = (await loadPostRules(tenant, [postId])).get(postId) ?? [];
    expect(loaded).toHaveLength(3);
    expect(sameRules(loaded, rules)).toBe(true);
    expect(loaded.find((each) => each.afterHours != null)?.afterHours).toBe(48);
    // Other hours are another setting.
    expect(sameRules(loaded, [early, { ...delayed, afterHours: 24 }, purchase])).toBe(false);
    expect(sameRules([rule('members')], [{ ...rule('members'), afterHours: null }])).toBe(true);
    // The hours of a rule never change.
    const row = await tenant.postAccessRule.findFirstOrThrow({
      where: { postId, afterHours: { not: null } },
    });
    await expectRule(
      tenant.postAccessRule.update({ where: { id: row.id }, data: { afterHours: 24 } }),
      'postRule',
    );
    // Only for followers, members and tiers, in bounds, never with a date.
    for (const data of [
      { kind: 'public' as const, afterHours: 48 },
      { kind: 'purchase' as const, afterHours: 48 },
      { kind: 'members' as const, afterHours: 0 },
      { kind: 'members' as const, afterHours: 8761 },
      { kind: 'members' as const, afterHours: 48, availableFrom: new Date() },
    ]) {
      await expectCheck(
        tenant.postAccessRule.create({ data: { creatorId, postId, ...data } }),
        'post_access_rules_after_hours',
      );
    }
  });

  it('names paid tiers in rules of kind «tiers» only, and keeps them', async () => {
    const { creatorId, tenant } = await creator();
    const paid = await tier(tenant, creatorId);
    const free = await tier(tenant, creatorId, 'free');
    const { id: postId } = await post(tenant, creatorId);
    await expectRule(
      setPostRules(tenant, creatorId, postId, [rule('members', [paid.id])], new Date()),
      'postRule',
    );
    await expectRule(
      setPostRules(tenant, creatorId, postId, [rule('tiers', [free.id])], new Date()),
      'postRule',
    );
    await setPostRules(tenant, creatorId, postId, [rule('tiers', [paid.id])], new Date());
    const [link] = await tenant.postAccessRuleTier.findMany();
    await expectRule(
      tenant.postAccessRuleTier.deleteMany({ where: { ruleId: link?.ruleId ?? '' } }),
      'postRule',
    );
    await expectRule(
      tenant.postAccessRuleTier.updateMany({ data: { tierId: free.id } }),
      'postRule',
    );
    // A superseded rule takes no more tiers.
    await setPostRules(tenant, creatorId, postId, [rule('public')], new Date(Date.now() + HOUR));
    await expectRule(
      tenant.postAccessRuleTier.create({
        data: { creatorId, ruleId: link?.ruleId ?? '', tierId: someUuid() },
      }),
      'postRule',
    );
  });

  it('loses a tier that leaves the trash for good, and goes with its post', async () => {
    const { creatorId, tenant } = await creator();
    const paid = await tier(tenant, creatorId);
    const other = await tier(tenant, creatorId);
    const { id: postId } = await post(tenant, creatorId);
    await setPostRules(tenant, creatorId, postId, [rule('tiers', [paid.id, other.id])], new Date());
    const long = new Date(Date.now() - 40 * DAY);
    await tenant.tier.update({ where: { id: paid.id }, data: { deletedAt: long } });
    await purgeTrash(ctx.db, { now: new Date(), retentionDays: 30, tables: ['tiers'] });
    expect((await loadPostRules(tenant, [postId])).get(postId)).toEqual([
      rule('tiers', [other.id]),
    ]);

    await tenant.post.update({ where: { id: postId }, data: { deletedAt: long } });
    await purgeTrash(ctx.db, { now: new Date(), retentionDays: 30, tables: ['posts'] });
    expect(await tenant.postAccessRule.count()).toBe(0);
    expect(await tenant.postAccessRuleTier.count()).toBe(0);
  });
});

describe('uploads of a post (V-4)', () => {
  it('shows uploads in order, each locked or open', async () => {
    const { creatorId, owner, tenant } = await creator();
    const { id: postId } = await post(tenant, creatorId, { kind: 'image' });
    const [a, b, c] = await Promise.all(
      [1, 2, 3].map(() => upload(tenant, creatorId, owner.id, 'image')),
    );
    const ids = [a, b, c].map((row) => row?.id ?? '');
    await setPostMedia(tenant, creatorId, postId, [
      { mediaId: ids[2] ?? '', locked: false },
      { mediaId: ids[0] ?? '', locked: true },
    ]);
    await setPostMedia(tenant, creatorId, postId, [
      { mediaId: ids[1] ?? '', locked: false },
      { mediaId: ids[2] ?? '', locked: true },
      { mediaId: ids[0] ?? '', locked: true },
    ]);
    const rows = await tenant.postMedia.findMany({
      where: { postId },
      orderBy: { position: 'asc' },
      select: { mediaId: true, locked: true },
    });
    expect(rows).toEqual([
      { mediaId: ids[1], locked: false },
      { mediaId: ids[2], locked: true },
      { mediaId: ids[0], locked: true },
    ]);
    await expect(
      setPostMedia(tenant, creatorId, postId, [
        { mediaId: ids[0] ?? '', locked: true },
        { mediaId: ids[0] ?? '', locked: false },
      ]),
    ).rejects.toThrow(RangeError);
  });

  it('takes uploads made for its kind only', async () => {
    const { creatorId, owner, tenant } = await creator();
    for (const kind of ['image', 'video', 'audio', 'file'] as const) {
      const { id: postId } = await post(tenant, creatorId, { kind });
      const fitting = await upload(tenant, creatorId, owner.id, kind);
      await setPostMedia(tenant, creatorId, postId, [{ mediaId: fitting.id, locked: true }]);
      const other = await upload(tenant, creatorId, owner.id, kind === 'file' ? 'image' : 'file');
      await expectRule(
        tenant.postMedia.create({
          data: { creatorId, postId, mediaId: other.id, position: 1 },
        }),
        'postContent',
      );
    }
    const text = await post(tenant, creatorId);
    const avatar = await upload(tenant, creatorId, owner.id, 'avatar');
    await expectRule(
      tenant.postMedia.create({
        data: { creatorId, postId: text.id, mediaId: avatar.id, position: 0 },
      }),
      'postContent',
    );
  });

  it('belongs to one post, and leaves it when the upload is purged', async () => {
    const { creatorId, owner, tenant } = await creator();
    const first = await post(tenant, creatorId, { kind: 'file' });
    const second = await post(tenant, creatorId, { kind: 'file' });
    const file = await upload(tenant, creatorId, owner.id, 'file');
    await setPostMedia(tenant, creatorId, first.id, [{ mediaId: file.id, locked: true }]);
    await expect(
      setPostMedia(tenant, creatorId, second.id, [{ mediaId: file.id, locked: true }]),
    ).rejects.toMatchObject({ code: 'P2002' });
    await tenant.media.update({
      where: { id: file.id },
      data: { deletedAt: new Date(Date.now() - 40 * DAY) },
    });
    await purgeTrash(ctx.db, { now: new Date(), retentionDays: 30, tables: ['media'] });
    expect(await tenant.postMedia.count()).toBe(0);
  });

  it('cannot show an upload of another creator', async () => {
    const a = await creator();
    const b = await creator();
    const { id: postId } = await post(a.tenant, a.creatorId, { kind: 'image' });
    const foreign = await upload(b.tenant, b.creatorId, b.owner.id, 'image');
    await expect(
      runSql(
        ctx.url,
        `INSERT INTO post_media (post_id, media_id, creator_id, position) VALUES ($1, $2, $3, 0)`,
        [postId, foreign.id, a.creatorId],
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });
});

describe('polls (I-1)', () => {
  it('keeps answers that stay the same and replaces changed ones', async () => {
    const { creatorId, tenant } = await creator();
    const { id: postId } = await post(tenant, creatorId, { kind: 'poll' });
    expect(await setPollOptions(tenant, creatorId, postId, ['Ja', 'Nein'])).toBe(true);
    const before = await tenant.pollOption.findMany({ where: { postId } });
    expect(await setPollOptions(tenant, creatorId, postId, ['Ja', 'Nein'])).toBe(false);
    expect(await tenant.pollOption.findMany({ where: { postId } })).toEqual(before);
    expect(await setPollOptions(tenant, creatorId, postId, ['Ja', 'Nein', 'Später'])).toBe(true);
    const labels = await tenant.pollOption.findMany({
      where: { postId },
      orderBy: { position: 'asc' },
      select: { label: true },
    });
    expect(labels.map((row) => row.label)).toEqual(['Ja', 'Nein', 'Später']);
  });

  it('has answers only in polls, each one line', async () => {
    const { creatorId, tenant } = await creator();
    const text = await post(tenant, creatorId);
    await expectRule(setPollOptions(tenant, creatorId, text.id, ['Ja', 'Nein']), 'postContent');
    const { id: postId } = await post(tenant, creatorId, { kind: 'poll' });
    for (const label of ['', ' Ja', 'Ja\nNein', 'x'.repeat(101)]) {
      await expectCheck(
        tenant.pollOption.create({ data: { creatorId, postId, position: 0, label } }),
        'poll_options_label_length',
      );
    }
    await expectCheck(
      tenant.pollOption.create({ data: { creatorId, postId, position: 10, label: 'Elf' } }),
      'poll_options_position_range',
    );
  });

  it('takes one vote per person, for an answer of the same poll', async () => {
    const { creatorId, tenant } = await creator();
    const fan = await createUser(ctx.client);
    const poll = await post(tenant, creatorId, { kind: 'poll' });
    const other = await post(tenant, creatorId, { kind: 'poll' });
    await setPollOptions(tenant, creatorId, poll.id, ['Ja', 'Nein']);
    await setPollOptions(tenant, creatorId, other.id, ['Rot', 'Blau']);
    const [yes, no] = await tenant.pollOption.findMany({
      where: { postId: poll.id },
      orderBy: { position: 'asc' },
    });
    const [red] = await tenant.pollOption.findMany({ where: { postId: other.id } });
    await tenant.pollVote.create({
      data: { creatorId, postId: poll.id, userId: fan.id, optionId: yes?.id ?? '' },
    });
    await expect(
      tenant.pollVote.create({
        data: { creatorId, postId: poll.id, userId: fan.id, optionId: no?.id ?? '' },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await tenant.pollVote.update({
      where: { postId_userId: { postId: poll.id, userId: fan.id } },
      data: { optionId: no?.id ?? '' },
    });
    await expect(
      runSql(
        ctx.url,
        `INSERT INTO poll_votes (post_id, user_id, option_id, creator_id, updated_at)
         VALUES ($1, $2, $3, $4, now())`,
        [poll.id, (await createUser(ctx.client)).id, red?.id, creatorId],
      ),
    ).rejects.toMatchObject({ code: '23503' });
    // Changing the answers takes their votes with them.
    await setPollOptions(tenant, creatorId, poll.id, ['Vielleicht', 'Nein']);
    expect(await tenant.pollVote.count({ where: { postId: poll.id } })).toBe(0);
  });
});

describe('prices of a post (E-3, V-2)', () => {
  it('sells a post at a fixed or a free price, one in force per currency', async () => {
    const { creatorId, tenant } = await creator();
    const { id: postId } = await post(tenant, creatorId);
    const owner = { creatorId, postId };
    await syncPrices(
      tenant,
      owner,
      [
        {
          currency: 'CHF',
          interval: null,
          kind: 'fixed',
          amount: 300,
          suggestedAmount: null,
          converted: false,
        },
        {
          currency: 'EUR',
          interval: null,
          kind: 'flexible',
          amount: 300,
          suggestedAmount: 500,
          converted: false,
        },
      ],
      new Date(),
    );
    expect(await tenant.price.count({ where: { postId, supersededAt: null } })).toBe(2);
    await expect(
      runSql(
        ctx.url,
        `INSERT INTO prices (id, creator_id, post_id, amount, currency) VALUES ($1, $2, $3, 400, 'CHF')`,
        [someUuid(), creatorId, postId],
      ),
    ).rejects.toMatchObject({ code: '23505', constraint: 'prices_current_post' });
    await expectCheck(
      runSql(
        ctx.url,
        `INSERT INTO prices (id, creator_id, post_id, amount, currency, interval)
         VALUES ($1, $2, $3, 400, 'USD', 'month')`,
        [someUuid(), creatorId, postId],
      ),
      'prices_interval_for_tiers',
    );
    const [price] = await tenant.price.findMany({ where: { postId, currency: 'CHF' } });
    await expectRule(
      tenant.price.update({ where: { id: price?.id ?? '' }, data: { postId: null } }),
      'priceChange',
    );
  });
});

describe('defaults and price templates (V-6)', () => {
  it('names paid tiers only and forgets a deleted template', async () => {
    const { creatorId, tenant } = await creator();
    const paid = await tier(tenant, creatorId);
    const free = await tier(tenant, creatorId, 'free');
    const template = await tenant.priceTemplate.create({
      data: { creatorId, name: 'Kurzer Beitrag' },
    });
    await tenant.priceTemplateAmount.create({
      data: { creatorId, templateId: template.id, currency: 'CHF', amount: 300 },
    });
    await tenant.postDefaults.create({
      data: { creatorId, audience: 'tiers', single: true, priceTemplateId: template.id },
    });
    await tenant.postDefaultTier.create({ data: { creatorId, tierId: paid.id } });
    await expectRule(
      tenant.postDefaultTier.create({ data: { creatorId, tierId: free.id } }),
      'postRule',
    );
    await tenant.priceTemplate.delete({ where: { id: template.id } });
    expect(await tenant.postDefaults.findUnique({ where: { creatorId } })).toMatchObject({
      audience: 'tiers',
      priceTemplateId: null,
    });
    expect(await tenant.priceTemplateAmount.count()).toBe(0);
    expect(await tenant.postDefaultTier.count()).toBe(1);
  });

  it('keeps names and amounts of templates in bounds', async () => {
    const { creatorId, tenant } = await creator();
    for (const name of ['', ' Kurz', 'x'.repeat(41), 'a\nb']) {
      await expectCheck(
        tenant.priceTemplate.create({ data: { creatorId, name } }),
        'price_templates_name_length',
      );
    }
    const { id: templateId } = await tenant.priceTemplate.create({
      data: { creatorId, name: 'Lang', kind: 'flexible' },
    });
    await expect(
      tenant.priceTemplate.create({ data: { creatorId, name: 'Lang' } }),
    ).rejects.toMatchObject({ code: 'P2002' });
    for (const [currency, amount, suggestedAmount, constraint] of [
      ['chf', 300, null, 'price_template_amounts_currency_code'],
      ['CHF', 0, null, 'price_template_amounts_amount_positive'],
      ['CHF', 300, 200, 'price_template_amounts_suggested'],
    ] as const) {
      await expectCheck(
        tenant.priceTemplateAmount.create({
          data: { creatorId, templateId, currency, amount, suggestedAmount },
        }),
        constraint,
      );
    }
  });
});

describe('the last tier goes (template rule)', () => {
  async function scene() {
    const made = await creator();
    const { creatorId, tenant } = made;
    const paid = await tier(tenant, creatorId);
    const published = { status: 'published', publishedAt: new Date('2026-12-01T10:00:00Z') };
    const make = async (rules: PostRule[], data: Record<string, unknown> = published) => {
      const row = await post(tenant, creatorId, data);
      await setPostRules(tenant, creatorId, row.id, rules, new Date());
      return row.id;
    };
    return { ...made, paid, make };
  }

  it('turns posts nobody could open into drafts, and back with the tier', async () => {
    const { tenant, paid, make } = await scene();
    const members = await make([rule('members')]);
    const membersSingle = await make([rule('members'), rule('purchase')]);
    const chosen = await make([rule('tiers', [paid.id])]);
    const open = await make([rule('public')]);
    const sold = await make([rule('purchase')]);
    const draft = await make([rule('members')], {});
    const due = new Date(Date.now() + DAY);
    const scheduled = await make([rule('members')], {
      status: 'scheduled',
      publishAt: due,
      publishedAt: due,
    });
    const passed = new Date(Date.now() - HOUR);
    const missed = await make([rule('members')], {
      status: 'scheduled',
      publishAt: passed,
      publishedAt: passed,
    });

    const demoted = await tenant.transaction(async (tx) => {
      await tx.tier.update({ where: { id: paid.id }, data: { deletedAt: new Date() } });
      return demotePostsWithoutReaders(tx, paid.id, { paidTierIds: [], freeTier: false });
    });
    expect(demoted.sort()).toEqual([members, membersSingle, chosen, scheduled, missed].sort());
    const states = async () =>
      new Map(
        (await tenant.post.findMany({ select: { id: true, status: true } })).map((row) => [
          row.id,
          row.status,
        ]),
      );
    const after = await states();
    for (const id of demoted) expect(after.get(id)).toBe('draft');
    expect(after.get(open)).toBe('published');
    expect(after.get(sold)).toBe('published');
    expect(after.get(draft)).toBe('draft');

    const now = new Date();
    const restored = await restoreDemotedPosts(tenant, paid.id, now);
    expect(restored.sort()).toEqual(demoted.sort());
    const back = await tenant.post.findMany({
      where: { id: { in: demoted } },
      select: {
        id: true,
        status: true,
        publishAt: true,
        publishedAt: true,
        demotedWithTierId: true,
      },
    });
    const byId = new Map(back.map((row) => [row.id, row]));
    expect(byId.get(members)).toMatchObject({
      status: 'published',
      publishedAt: new Date('2026-12-01T10:00:00Z'),
      demotedWithTierId: null,
    });
    expect(byId.get(scheduled)).toMatchObject({
      status: 'scheduled',
      publishAt: due,
      publishedAt: due,
    });
    expect(byId.get(missed)).toMatchObject({
      status: 'published',
      publishAt: null,
      publishedAt: passed,
    });
    expect((await states()).get(draft)).toBe('draft');
  });

  it('keeps posts another tier still opens', async () => {
    const { creatorId, tenant, paid, make } = await scene();
    const other = await tier(tenant, creatorId);
    await make([rule('members')]);
    const onlyDeleted = await make([rule('tiers', [paid.id])]);
    await make([rule('tiers', [paid.id, other.id])]);
    await make([rule('followers')]);
    const demoted = await demotePostsWithoutReaders(tenant, paid.id, {
      paidTierIds: [other.id],
      freeTier: false,
    });
    expect(demoted).toEqual([onlyDeleted]);
  });

  it('leaves a draft the creator changed alone, and nothing when the tier is gone for good', async () => {
    const { tenant, paid, make } = await scene();
    const changed = await make([rule('members')]);
    const kept = await make([rule('members')]);
    await demotePostsWithoutReaders(tenant, paid.id, { paidTierIds: [], freeTier: false });
    await tenant.post.update({ where: { id: changed }, data: { demotedWithTierId: null } });
    expect(await restoreDemotedPosts(tenant, paid.id, new Date())).toEqual([kept]);
    expect(
      await demotePostsWithoutReaders(tenant, paid.id, { paidTierIds: [paid.id], freeTier: false }),
    ).toEqual([]);

    await demotePostsWithoutReaders(tenant, paid.id, { paidTierIds: [], freeTier: false });
    await tenant.tier.update({
      where: { id: paid.id },
      data: { deletedAt: new Date(Date.now() - 40 * DAY) },
    });
    await purgeTrash(ctx.db, { now: new Date(), retentionDays: 30, tables: ['tiers'] });
    const row = await tenant.post.findUnique({ where: { id: kept } });
    expect(row).toMatchObject({ status: 'draft', demotedWithTierId: null });
  });
});

describe('publishing scheduled posts (I-4)', () => {
  it('publishes due posts of every creator at their time, with one audit entry', async () => {
    const a = await creator();
    const b = await creator();
    const now = new Date();
    const due = new Date(now.getTime() - 5 * 60 * 1000);
    const at = (time: Date) => ({ status: 'scheduled', publishAt: time, publishedAt: time });
    const dueA = await post(a.tenant, a.creatorId, at(due));
    const dueB = await post(b.tenant, b.creatorId, at(now));
    const later = await post(a.tenant, a.creatorId, at(new Date(now.getTime() + HOUR)));
    const trashed = await post(a.tenant, a.creatorId, { ...at(due), deletedAt: now });

    const run = await publishScheduledPosts(ctx.db, now);
    expect(run.published).toBeGreaterThanOrEqual(2);
    expect(run.creators).toBeGreaterThanOrEqual(2);
    expect(await a.tenant.post.findUnique({ where: { id: dueA.id } })).toMatchObject({
      status: 'published',
      publishedAt: due,
      publishAt: null,
    });
    expect(await b.tenant.post.findUnique({ where: { id: dueB.id } })).toMatchObject({
      status: 'published',
      publishedAt: now,
    });
    expect(await a.tenant.post.findUnique({ where: { id: later.id } })).toMatchObject({
      status: 'scheduled',
    });
    expect(
      await a.tenant.post.findUnique({ where: { id: trashed.id, deletedAt: { not: null } } }),
    ).toMatchObject({ status: 'scheduled' });
    const audit = await ctx.client.auditLog.findMany({
      where: { action: 'posts.publish_scheduled' },
    });
    expect(audit.length).toBeGreaterThanOrEqual(1);
    expect(audit[0]).toMatchObject({ actorService: 'cron.posts', targetId: 'posts' });

    expect(await publishScheduledPosts(ctx.db, now)).toEqual({ published: 0, creators: 0 });
  });
});
