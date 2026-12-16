import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { deletedEmail } from '@aera/domain';
import { DbRuleViolation, translateDbError } from '../src/errors.js';
import type { ContentRef } from '../src/moderation.js';
import { purgeTrash } from '../src/trash.js';
import { createCreator, createUser, runSql, useDatabase } from './helpers.js';

/**
 * F-49: appeals against locks (point 5) and the answer to the people who
 * reported (point 6), with the database rules behind them.
 */

const ctx = useDatabase();

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const AT = new Date('2026-12-15T12:00:00.000Z');
const later = (ms: number) => new Date(AT.getTime() + ms);
const UNTIL = new Date('2027-06-15T12:00:00.000Z');

let counter = 0;
const email = (name: string) => `${name}-${Date.now().toString(36)}${counter++}@example.test`;
const hashOf = (key: string) => createHash('sha256').update(key).digest();

async function staff(role: 'admin' | 'moderator' = 'moderator') {
  return ctx.client.user.create({ data: { email: email(role), platformRole: role } });
}

async function livePage() {
  const { creator, owner } = await createCreator(ctx.client);
  const tenant = ctx.db.forCreator(creator.id);
  await tenant.page.create({
    data: { creatorId: creator.id, name: 'Mira Vale', publishedAt: later(-DAY) },
  });
  const post = await tenant.post.create({
    data: {
      creatorId: creator.id,
      title: 'Neue Demo',
      kind: 'image',
      status: 'published',
      publishedAt: later(-HOUR),
    },
  });
  const target: ContentRef = { type: 'post', creatorId: creator.id, id: post.id };
  return { creatorId: creator.id, owner, tenant, post, target };
}

/** A post locked by a moderator, with its appeal behind `key`. */
async function lockedPost(key = `key-${counter++}`) {
  const live = await livePage();
  const moderator = await staff();
  const locked = await ctx.db.moderation.lock({
    target: live.target,
    reason: 'Der Beitrag verletzt das Urheberrecht.',
    actorUserId: moderator.id,
    appeal: { tokenHash: hashOf(key), expiresAt: UNTIL },
    now: AT,
  });
  if (locked.status !== 'done') throw new Error('not locked');
  return { ...live, moderator, key, actionId: locked.actionId };
}

/** The appeal rule of the database refused the write (AE035). */
async function expectRule(promise: Promise<unknown>): Promise<void> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => translateDbError(caught),
  );
  expect(error).toBeInstanceOf(DbRuleViolation);
  expect((error as DbRuleViolation).rule).toBe('appealChange');
}

describe('appeals against a lock (F-49, point 5)', () => {
  it('opens with the lock and shows the person concerned what is locked and why', async () => {
    const scene = await lockedPost();
    const view = await ctx.db.moderation.appeals.byToken(hashOf(scene.key));
    expect(view).toMatchObject({
      target: scene.target,
      targetName: 'Neue Demo',
      lockReason: 'Der Beitrag verletzt das Urheberrecht.',
      // The time the action was written.
      lockedAt: expect.any(Date),
      expiresAt: UNTIL,
      lockHolds: true,
      text: null,
      filedAt: null,
      outcome: null,
    });
    // Nothing of the moderation's people reaches the person concerned.
    expect(view).not.toHaveProperty('lockedBy');
    expect(await ctx.db.moderation.appeals.byToken(hashOf('unknown'))).toBeNull();
    // Unfiled, it is not in the queue.
    const { items } = await ctx.db.moderation.appeals.queue({
      status: 'open',
      limit: 100,
      offset: 0,
    });
    expect(items.map((item) => item.id)).not.toContain(view?.id);
  });

  it('is filed once, while the lock holds and before it expires', async () => {
    const scene = await lockedPost();
    const filed = await ctx.db.moderation.appeals.file({
      tokenHash: hashOf(scene.key),
      text: 'Die Musik ist von mir.',
      now: later(HOUR),
    });
    expect(filed).toMatchObject({
      status: 'filed',
      appeal: { text: 'Die Musik ist von mir.', filedAt: later(HOUR) },
    });
    expect(
      await ctx.db.moderation.appeals.file({
        tokenHash: hashOf(scene.key),
        text: 'Noch einmal',
        now: later(2 * HOUR),
      }),
    ).toEqual({ status: 'closed' });
    expect(
      await ctx.db.moderation.appeals.file({
        tokenHash: hashOf('unknown'),
        text: 'Hallo',
        now: later(HOUR),
      }),
    ).toEqual({ status: 'not_found' });

    const late = await lockedPost();
    expect(
      await ctx.db.moderation.appeals.file({
        tokenHash: hashOf(late.key),
        text: 'Zu spät',
        now: UNTIL,
      }),
    ).toEqual({ status: 'closed' });

    // Once the lock is lifted, there is nothing to appeal.
    const lifted = await lockedPost();
    await ctx.db.moderation.unlock({
      target: lifted.target,
      reason: 'Versehen.',
      actorUserId: lifted.moderator.id,
      now: later(HOUR),
    });
    expect(await ctx.db.moderation.appeals.byToken(hashOf(lifted.key))).toMatchObject({
      lockHolds: false,
    });
    expect(
      await ctx.db.moderation.appeals.file({
        tokenHash: hashOf(lifted.key),
        text: 'Hallo',
        now: later(2 * HOUR),
      }),
    ).toEqual({ status: 'closed' });
  });

  it('belongs to the lock it answers: a newer lock of the same content has its own', async () => {
    const scene = await lockedPost();
    await ctx.db.moderation.unlock({
      target: scene.target,
      reason: 'Versehen.',
      actorUserId: scene.moderator.id,
      now: later(HOUR),
    });
    await ctx.db.moderation.lock({
      target: scene.target,
      reason: 'Doch gesperrt.',
      actorUserId: scene.moderator.id,
      appeal: { tokenHash: hashOf(`${scene.key}-2`), expiresAt: UNTIL },
      now: later(2 * HOUR),
    });
    expect(await ctx.db.moderation.appeals.byToken(hashOf(scene.key))).toMatchObject({
      lockHolds: false,
    });
    expect(await ctx.db.moderation.appeals.byToken(hashOf(`${scene.key}-2`))).toMatchObject({
      lockHolds: true,
      lockReason: 'Doch gesperrt.',
    });
  });

  it('is decided by another person of the moderation; a rejection keeps the lock', async () => {
    const scene = await lockedPost();
    const filed = await ctx.db.moderation.appeals.file({
      tokenHash: hashOf(scene.key),
      text: 'Die Musik ist von mir.',
      now: later(HOUR),
    });
    if (filed.status !== 'filed') throw new Error('not filed');
    const { items, total } = await ctx.db.moderation.appeals.queue({
      status: 'open',
      limit: 100,
      offset: 0,
    });
    expect(total).toBeGreaterThanOrEqual(1);
    expect(items.find((item) => item.id === filed.appeal.id)).toMatchObject({
      text: 'Die Musik ist von mir.',
      creatorSlug: expect.any(String),
      pageName: 'Mira Vale',
      lockedBy: { id: scene.moderator.id },
      decidedBy: null,
    });

    const decision = {
      appealId: filed.appeal.id,
      outcome: 'rejected' as const,
      reason: 'Die Rechte liegen beim Label.',
      now: later(2 * HOUR),
    };
    expect(
      await ctx.db.moderation.appeals.decide({ ...decision, actorUserId: scene.moderator.id }),
    ).toEqual({ status: 'same_person' });
    const other = await staff('admin');
    expect(
      await ctx.db.moderation.appeals.decide({
        ...decision,
        actorUserId: other.id,
        requestId: 'req-appeal',
      }),
    ).toEqual({ status: 'done', target: scene.target, unlocked: false });
    expect(await ctx.db.moderation.appeals.decide({ ...decision, actorUserId: other.id })).toEqual({
      status: 'decided',
    });

    const post = await scene.tenant.post.findUniqueOrThrow({ where: { id: scene.post.id } });
    expect(post.lockedAt).toEqual(AT);
    expect(await ctx.db.moderation.appeals.byToken(hashOf(scene.key))).toMatchObject({
      outcome: 'rejected',
      decidedAt: later(2 * HOUR),
      decisionReason: 'Die Rechte liegen beim Label.',
      lockHolds: true,
    });
    const decided = await ctx.db.moderation.appeals.queue({
      status: 'decided',
      limit: 100,
      offset: 0,
    });
    expect(decided.items.find((item) => item.id === filed.appeal.id)).toMatchObject({
      decidedBy: { id: other.id },
    });
    const audit = await ctx.client.auditLog.findFirstOrThrow({
      where: { action: 'moderation.appeal_rejected', targetId: scene.post.id },
    });
    expect(audit).toMatchObject({
      actorUserId: other.id,
      creatorId: scene.creatorId,
      reason: 'Die Rechte liegen beim Label.',
      requestId: 'req-appeal',
    });
  });

  it('lifts the lock when granted', async () => {
    const scene = await lockedPost();
    const filed = await ctx.db.moderation.appeals.file({
      tokenHash: hashOf(scene.key),
      text: 'Die Musik ist von mir.',
      now: later(HOUR),
    });
    if (filed.status !== 'filed') throw new Error('not filed');
    const other = await staff();
    expect(
      await ctx.db.moderation.appeals.decide({
        appealId: filed.appeal.id,
        outcome: 'granted',
        reason: 'Die Lizenz liegt vor.',
        actorUserId: other.id,
        now: later(2 * HOUR),
      }),
    ).toEqual({ status: 'done', target: scene.target, unlocked: true });
    const post = await scene.tenant.post.findUniqueOrThrow({ where: { id: scene.post.id } });
    expect(post.lockedAt).toBeNull();
    expect(await ctx.db.moderation.appeals.byToken(hashOf(scene.key))).toMatchObject({
      outcome: 'granted',
      decisionReason: 'Die Lizenz liegt vor.',
      lockHolds: false,
    });
    const unlock = await ctx.client.moderationAction.findFirstOrThrow({
      where: { kind: 'unlock', targetId: scene.post.id },
    });
    expect(unlock.actorUserId).toBe(other.id);
  });

  it('is granted by any unlock, also by the person who locked', async () => {
    const scene = await lockedPost();
    await ctx.db.moderation.appeals.file({
      tokenHash: hashOf(scene.key),
      text: 'Bitte nochmals prüfen.',
      now: later(HOUR),
    });
    const unlocked = await ctx.db.moderation.unlock({
      target: scene.target,
      reason: 'Versehen.',
      actorUserId: scene.moderator.id,
      now: later(2 * HOUR),
    });
    expect(unlocked).toMatchObject({ status: 'done', grantedAppeals: 1 });
    expect(await ctx.db.moderation.appeals.byToken(hashOf(scene.key))).toMatchObject({
      outcome: 'granted',
      decisionReason: 'Versehen.',
    });
  });

  it('records the decision alone once the locked content is gone for good', async () => {
    const scene = await lockedPost();
    const filed = await ctx.db.moderation.appeals.file({
      tokenHash: hashOf(scene.key),
      text: 'Bitte nochmals prüfen.',
      now: later(HOUR),
    });
    if (filed.status !== 'filed') throw new Error('not filed');
    await scene.tenant.post.update({
      where: { id: scene.post.id },
      data: { deletedAt: later(-60 * DAY) },
    });
    await purgeTrash(ctx.db, { now: AT, retentionDays: 30, tables: ['posts'] });
    const other = await staff();
    expect(
      await ctx.db.moderation.appeals.decide({
        appealId: filed.appeal.id,
        outcome: 'granted',
        reason: 'Die Lizenz liegt vor.',
        actorUserId: other.id,
        now: later(2 * HOUR),
      }),
    ).toEqual({ status: 'done', target: scene.target, unlocked: false });
    expect(await ctx.db.moderation.appeals.byToken(hashOf(scene.key))).toMatchObject({
      outcome: 'granted',
      targetName: null,
      lockHolds: false,
    });
    expect(
      await ctx.client.auditLog.count({
        where: { action: 'moderation.appeal_granted', targetId: scene.post.id },
      }),
    ).toBe(1);
  });

  it('refuses decisions on unknown or unfiled appeals', async () => {
    const scene = await lockedPost();
    const view = await ctx.db.moderation.appeals.byToken(hashOf(scene.key));
    const other = await staff();
    const decide = (appealId: string) =>
      ctx.db.moderation.appeals.decide({
        appealId,
        outcome: 'rejected',
        reason: 'Nein.',
        actorUserId: other.id,
        now: later(HOUR),
      });
    expect(await decide(view?.id as string)).toEqual({ status: 'not_found' });
    expect(await decide('00000000-0000-7000-8000-000000000000')).toEqual({ status: 'not_found' });
  });

  it('opens for a locked account too, without a page', async () => {
    const user = await createUser(ctx.client);
    const moderator = await staff();
    await ctx.db.moderation.lock({
      target: { type: 'user', id: user.id },
      reason: 'Spam in vielen Nachrichten.',
      actorUserId: moderator.id,
      appeal: { tokenHash: hashOf(`user-${user.id}`), expiresAt: UNTIL },
      now: AT,
    });
    expect(await ctx.db.moderation.appeals.byToken(hashOf(`user-${user.id}`))).toMatchObject({
      target: { type: 'user', id: user.id },
      targetName: null,
      lockHolds: true,
    });
  });

  it('keeps its rules in the database', async () => {
    const scene = await lockedPost();
    const appeal = await ctx.client.moderationAppeal.findUniqueOrThrow({
      where: { actionId: scene.actionId },
    });
    // Answers a lock only.
    const unlocked = await lockedPost();
    const unlock = await ctx.db.moderation.unlock({
      target: unlocked.target,
      reason: 'Versehen.',
      actorUserId: unlocked.moderator.id,
      now: later(HOUR),
    });
    if (unlock.status !== 'done') throw new Error('not unlocked');
    await expectRule(
      ctx.client.moderationAppeal.create({
        data: {
          actionId: unlock.actionId,
          tokenHash: hashOf('on-unlock'),
          createdAt: AT,
          expiresAt: UNTIL,
        },
      }),
    );
    // The key and the expiry stay.
    await expectRule(
      ctx.client.moderationAppeal.update({
        where: { id: appeal.id },
        data: { expiresAt: later(400 * DAY) },
      }),
    );
    // A decision needs a filing first.
    await expect(
      ctx.client.moderationAppeal.update({
        where: { id: appeal.id },
        data: {
          outcome: 'rejected',
          decidedAt: later(HOUR),
          decidedBy: scene.moderator.id,
          decisionReason: 'Nein.',
        },
      }),
    ).rejects.toThrow();
    await ctx.client.moderationAppeal.update({
      where: { id: appeal.id },
      data: { text: 'Bitte prüfen.', filedAt: later(HOUR) },
    });
    // Filed once.
    await expectRule(
      ctx.client.moderationAppeal.update({
        where: { id: appeal.id },
        data: { text: 'Anders' },
      }),
    );
    // Whoever locked does not reject the appeal against it.
    await expectRule(
      ctx.client.moderationAppeal.update({
        where: { id: appeal.id },
        data: {
          outcome: 'rejected',
          decidedAt: later(2 * HOUR),
          decidedBy: scene.moderator.id,
          decisionReason: 'Nein.',
        },
      }),
    );
    // Never deleted.
    await expectRule(ctx.client.moderationAppeal.delete({ where: { id: appeal.id } }));
    await expect(runSql(ctx.url, 'TRUNCATE "moderation_appeals"')).rejects.toThrow();
  });
});

describe('the answer to the people who reported (F-49, point 6)', () => {
  it('names everyone whose report a lock closed, but no deleted account', async () => {
    const live = await livePage();
    const [one, two, gone] = await Promise.all([
      createUser(ctx.client),
      ctx.client.user.create({ data: { email: email('en'), locale: 'en' } }),
      createUser(ctx.client),
    ]);
    for (const [user, reason] of [
      [one, 'fraud'],
      [two, 'illegal'],
      [gone, 'other'],
    ] as const) {
      await ctx.db.moderation.report({
        target: live.target,
        kind: 'report',
        reason,
        reporterUserId: user.id,
        description: 'Gestohlene Musik',
        now: AT,
        dueAt: later(DAY),
      });
    }
    await ctx.client.user.update({
      where: { id: gone.id },
      data: { anonymizedAt: later(HOUR), email: deletedEmail(gone.id) },
    });
    const moderator = await staff();
    const locked = await ctx.db.moderation.lock({
      target: live.target,
      reason: 'Verletzt das Urheberrecht.',
      actorUserId: moderator.id,
      now: later(2 * HOUR),
    });
    if (locked.status !== 'done') throw new Error('not locked');
    const notices = await ctx.db.moderation.closedReportNotices(locked.actionId);
    expect(notices).toHaveLength(2);
    expect(notices).toEqual(
      expect.arrayContaining([
        { email: one.email, locale: 'de-CH', outcome: 'locked', type: 'post', name: 'Neue Demo' },
        { email: two.email, locale: 'en', outcome: 'locked', type: 'post', name: 'Neue Demo' },
      ]),
    );
  });

  it('names the one person whose report a dismissal closed', async () => {
    const live = await livePage();
    const fan = await createUser(ctx.client);
    const created = await ctx.db.moderation.report({
      target: live.target,
      kind: 'copyright',
      reporterUserId: fan.id,
      description: 'Mein Song',
      rightsHolder: 'Label AG',
      work: 'Song',
      now: AT,
      dueAt: later(DAY),
    });
    if (created.status !== 'created') throw new Error('not created');
    const moderator = await staff();
    const dismissed = await ctx.db.moderation.dismiss({
      reportId: created.id,
      reason: 'Eigene Aufnahme.',
      actorUserId: moderator.id,
      now: later(HOUR),
    });
    if (dismissed.status !== 'done') throw new Error('not dismissed');
    expect(await ctx.db.moderation.closedReportNotices(dismissed.actionId)).toEqual([
      { email: fan.email, locale: 'de-CH', outcome: 'dismissed', type: 'post', name: 'Neue Demo' },
    ]);
  });
});
