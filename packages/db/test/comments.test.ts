import { describe, expect, it } from 'vitest';
import { deletedEmail } from '@aera/domain';
import { DbRuleViolation, translateDbError } from '../src/errors.js';
import { createCreator, createUser, runSql, useDatabase } from './helpers.js';

/**
 * Comments, hearts and pins (F-46): what the tables hold, what the database
 * refuses, and what goes with a deleted account.
 */

const ctx = useDatabase();
const HOUR = 60 * 60 * 1000;

async function scene() {
  const { creator, owner } = await createCreator(ctx.client);
  const tenant = ctx.db.forCreator(creator.id);
  const post = await tenant.post.create({
    data: {
      creatorId: creator.id,
      title: 'Neue Demo',
      status: 'published',
      publishedAt: new Date(Date.now() - HOUR),
    },
  });
  const fan = await createUser(ctx.client);
  return { creatorId: creator.id, owner, tenant, post, fan };
}

type Scene = Awaited<ReturnType<typeof scene>>;

function comment(s: Scene, data: { body?: string; parentId?: string; authorId?: string } = {}) {
  return s.tenant.postComment.create({
    data: {
      creatorId: s.creatorId,
      postId: s.post.id,
      authorId: data.authorId ?? s.fan.id,
      asCreator: false,
      body: data.body ?? 'Schön gespielt!',
      ...(data.parentId === undefined ? {} : { parentId: data.parentId }),
    },
  });
}

async function expectCheck(promise: Promise<unknown>, constraint: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  const cause = (error as { meta?: { driverAdapterError?: { cause?: Record<string, unknown> } } })
    ?.meta?.driverAdapterError?.cause;
  expect(cause?.originalCode).toBe('23514');
  expect(String(cause?.originalMessage)).toContain(`"${constraint}"`);
}

async function ruleOf(promise: Promise<unknown>): Promise<string> {
  const error: unknown = await promise.then(
    () => null,
    (caught: unknown) => translateDbError(caught),
  );
  expect(error).toBeInstanceOf(DbRuleViolation);
  return error instanceof DbRuleViolation ? error.rule : '';
}

describe('display names', () => {
  it('keeps 2 to 40 characters on one line, trimmed', async () => {
    const fan = await createUser(ctx.client);
    const named = await ctx.client.user.update({
      where: { id: fan.id },
      data: { displayName: 'Mia' },
    });
    expect(named.displayName).toBe('Mia');
    for (const displayName of ['M', ' Mia', 'Mia ', 'Mi\na', 'x'.repeat(41)]) {
      await expectCheck(
        ctx.client.user.update({ where: { id: fan.id }, data: { displayName } }),
        'users_display_name_valid',
      );
    }
  });

  it('is gone from a deleted account', async () => {
    const fan = await createUser(ctx.client);
    await expectCheck(
      ctx.client.user.update({
        where: { id: fan.id },
        data: { email: deletedEmail(fan.id), anonymizedAt: new Date(), displayName: 'Mia' },
      }),
      'users_anonymized_blank',
    );
  });
});

describe('comments', () => {
  it('keeps the text as written: trimmed, at most 2000 characters', async () => {
    const s = await scene();
    expect((await comment(s, { body: 'Zeile eins\n\nZeile zwei' })).body).toBe(
      'Zeile eins\n\nZeile zwei',
    );
    for (const body of ['', ' Hallo', 'Hallo\r\nDu', 'x'.repeat(2001)]) {
      await expectCheck(comment(s, { body }), 'post_comments_body_valid');
    }
  });

  it('answers one level deep, under the same post', async () => {
    const s = await scene();
    const first = await comment(s);
    const answer = await comment(s, { parentId: first.id, body: 'Danke!' });
    expect(answer.parentId).toBe(first.id);
    expect(await ruleOf(comment(s, { parentId: answer.id }))).toBe('commentChange');

    const other = await s.tenant.post.create({
      data: {
        creatorId: s.creatorId,
        title: 'Andere',
        status: 'published',
        publishedAt: new Date(),
      },
    });
    const elsewhere = s.tenant.postComment.create({
      data: {
        creatorId: s.creatorId,
        postId: other.id,
        authorId: s.fan.id,
        asCreator: false,
        body: 'Falsch eingehängt',
        parentId: first.id,
      },
    });
    expect(await ruleOf(elsewhere)).toBe('commentChange');
  });

  it('changes only by its deletion, pin and lock; a deletion is final', async () => {
    const s = await scene();
    const first = await comment(s);
    expect(
      await ruleOf(
        s.tenant.postComment.update({ where: { id: first.id }, data: { body: 'Anders' } }),
      ),
    ).toBe('commentChange');
    expect(
      await ruleOf(
        s.tenant.postComment.update({ where: { id: first.id }, data: { asCreator: true } }),
      ),
    ).toBe('commentChange');
    // Text and deletion go together.
    await expectCheck(
      s.tenant.postComment.update({ where: { id: first.id }, data: { body: null } }),
      'post_comments_body_valid',
    );
    const at = new Date();
    const gone = await s.tenant.postComment.update({
      where: { id: first.id },
      data: { body: null, removedAt: at },
    });
    expect(gone).toMatchObject({ body: null, removedAt: at });
    expect(
      await ruleOf(
        s.tenant.postComment.update({
          where: { id: first.id },
          data: { body: 'Wieder da', removedAt: null },
        }),
      ),
    ).toBe('commentChange');
  });

  it('holds one comment per post, never an answer or a deleted one', async () => {
    const s = await scene();
    const first = await comment(s);
    const second = await comment(s);
    const answer = await comment(s, { parentId: first.id });
    await s.tenant.postComment.update({ where: { id: first.id }, data: { pinnedAt: new Date() } });
    await expect(
      s.tenant.postComment.update({ where: { id: second.id }, data: { pinnedAt: new Date() } }),
    ).rejects.toThrow();
    await expectCheck(
      s.tenant.postComment.update({ where: { id: answer.id }, data: { pinnedAt: new Date() } }),
      'post_comments_pin_on_top',
    );
    await expectCheck(
      s.tenant.postComment.update({
        where: { id: first.id },
        data: { body: null, removedAt: new Date() },
      }),
      'post_comments_pin_on_top',
    );
    // Nothing is born pinned or deleted.
    const born = s.tenant.postComment.create({
      data: {
        creatorId: s.creatorId,
        postId: s.post.id,
        authorId: s.fan.id,
        asCreator: false,
        body: 'Neu',
        pinnedAt: new Date(),
      },
    });
    expect(await ruleOf(born)).toBe('commentChange');
  });

  it('is locked only with an action of the moderation', async () => {
    const s = await scene();
    const first = await comment(s);
    expect(
      await ruleOf(
        s.tenant.postComment.update({ where: { id: first.id }, data: { lockedAt: new Date() } }),
      ),
    ).toBe('lockChange');
  });

  it('goes with its post, answers with their comment', async () => {
    const s = await scene();
    const first = await comment(s);
    await comment(s, { parentId: first.id });
    await ctx.client.postHeart.create({
      data: { creatorId: s.creatorId, postId: s.post.id, userId: s.fan.id },
    });
    await runSql(ctx.url, 'DELETE FROM "posts" WHERE "id" = $1', [s.post.id]);
    expect(await s.tenant.postComment.count({ where: { postId: s.post.id } })).toBe(0);
    expect(await s.tenant.postHeart.count({ where: { postId: s.post.id } })).toBe(0);
  });
});

describe('hearts', () => {
  it('counts one per person and post', async () => {
    const s = await scene();
    const data = { creatorId: s.creatorId, postId: s.post.id, userId: s.fan.id };
    await s.tenant.postHeart.create({ data });
    await expect(s.tenant.postHeart.create({ data })).rejects.toThrow();
    expect(await s.tenant.postHeart.count({ where: { postId: s.post.id } })).toBe(1);
  });
});

describe('pinned posts', () => {
  it('holds at most three per page, the trash not counted', async () => {
    const s = await scene();
    const make = (title: string) =>
      s.tenant.post.create({
        data: { creatorId: s.creatorId, title, status: 'published', publishedAt: new Date() },
      });
    const posts = [s.post, await make('Zwei'), await make('Drei')];
    for (const post of posts) {
      await s.tenant.post.update({ where: { id: post.id }, data: { pinnedAt: new Date() } });
    }
    const fourth = await make('Vier');
    expect(
      await ruleOf(
        s.tenant.post.update({ where: { id: fourth.id }, data: { pinnedAt: new Date() } }),
      ),
    ).toBe('pinnedPostsFull');
    // Pinning again what is pinned changes nothing.
    await s.tenant.post.update({ where: { id: s.post.id }, data: { pinnedAt: new Date() } });
    await s.tenant.post.update({ where: { id: s.post.id }, data: { deletedAt: new Date() } });
    const pinned = await s.tenant.post.update({
      where: { id: fourth.id },
      data: { pinnedAt: new Date() },
    });
    expect(pinned.pinnedAt).not.toBeNull();
  });
});

describe('a deleted account', () => {
  it('takes the name, the texts of its comments and its hearts; answers keep their place', async () => {
    const s = await scene();
    await ctx.client.user.update({ where: { id: s.fan.id }, data: { displayName: 'Ruth' } });
    const first = await comment(s);
    await s.tenant.postComment.update({ where: { id: first.id }, data: { pinnedAt: new Date() } });
    const answer = await s.tenant.postComment.create({
      data: {
        creatorId: s.creatorId,
        postId: s.post.id,
        authorId: s.owner.id,
        asCreator: true,
        body: 'Danke dir!',
        parentId: first.id,
      },
    });
    await s.tenant.postHeart.create({
      data: { creatorId: s.creatorId, postId: s.post.id, userId: s.fan.id },
    });
    const at = new Date();
    const result = await ctx.db.deletion.deleteAccount({ userId: s.fan.id, at });
    expect(result).toEqual({ status: 'deleted', creatorIds: [] });

    const user = await ctx.client.user.findUniqueOrThrow({ where: { id: s.fan.id } });
    expect(user.displayName).toBeNull();
    expect(await s.tenant.postComment.findUniqueOrThrow({ where: { id: first.id } })).toMatchObject(
      {
        body: null,
        removedAt: at,
        pinnedAt: null,
      },
    );
    expect((await s.tenant.postComment.findUniqueOrThrow({ where: { id: answer.id } })).body).toBe(
      'Danke dir!',
    );
    expect(await s.tenant.postHeart.count({ where: { userId: s.fan.id } })).toBe(0);
  });

  it('leaves what the owner wrote under the page’s name; the page goes to the trash anyway', async () => {
    const s = await scene();
    const asPage = await s.tenant.postComment.create({
      data: {
        creatorId: s.creatorId,
        postId: s.post.id,
        authorId: s.owner.id,
        asCreator: true,
        body: 'Wir spielen am Freitag.',
      },
    });
    const own = await comment(s, { authorId: s.owner.id, body: 'Ich freu mich.' });
    const result = await ctx.db.deletion.deleteAccount({ userId: s.owner.id, at: new Date() });
    expect(result.status).toBe('deleted');
    expect((await s.tenant.postComment.findUniqueOrThrow({ where: { id: asPage.id } })).body).toBe(
      'Wir spielen am Freitag.',
    );
    expect((await s.tenant.postComment.findUniqueOrThrow({ where: { id: own.id } })).body).toBe(
      null,
    );
  });
});
