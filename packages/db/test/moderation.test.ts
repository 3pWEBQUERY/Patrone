import { describe, expect, it } from 'vitest';
import { DB_RULE_CODES, DbRuleViolation, translateDbError, type DbRule } from '../src/errors.js';
import type { ContentRef } from '../src/moderation.js';
import { setPostMedia } from '../src/posts.js';
import { purgeTrash } from '../src/trash.js';
import { createCreator, createUser, runSql, someUuid, useDatabase } from './helpers.js';

/**
 * The moderation (section 14): reports in a queue with deadlines, locks and
 * unlocks with their reason, dismissals, spot checks of uploads, system
 * messages and the audit log, and the database rules behind them.
 */

const ctx = useDatabase();

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const AT = new Date('2026-12-11T12:00:00.000Z');
const later = (ms: number) => new Date(AT.getTime() + ms);

const READY = {
  status: 'ready' as const,
  contentType: 'image/jpeg',
  width: 1200,
  height: 800,
  variants: [{ name: 'original', contentType: 'image/jpeg', byteSize: 2048 }],
};

let counter = 0;
const email = (name: string) => `${name}-${Date.now().toString(36)}${counter++}@example.test`;

async function staff(role: 'admin' | 'moderator' = 'moderator') {
  return ctx.client.user.create({ data: { email: email(role), platformRole: role } });
}

/** A creator whose page is live, with one published post and one product. */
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
  const product = await tenant.product.create({
    data: { creatorId: creator.id, name: 'Sample-Pack' },
  });
  return { creatorId: creator.id, owner, tenant, post, product };
}

type Live = Awaited<ReturnType<typeof livePage>>;

const postOf = (live: Live): ContentRef => ({
  type: 'post',
  creatorId: live.creatorId,
  id: live.post.id,
});

async function report(
  target: ContentRef,
  reporterUserId: string,
  description = 'Gestohlene Musik',
) {
  return ctx.db.moderation.report({
    target,
    kind: 'report',
    reason: 'other',
    reporterUserId,
    description,
    now: AT,
    dueAt: later(DAY),
  });
}

/** A rule of the database refused the write, through Prisma or plain SQL. */
async function expectRule(promise: Promise<unknown>, rule: DbRule): Promise<void> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => translateDbError(caught),
  );
  if (error instanceof DbRuleViolation) {
    expect(error.rule).toBe(rule);
  } else {
    expect((error as { code?: unknown } | null)?.code).toBe(DB_RULE_CODES[rule]);
  }
}

/** A check constraint refused the write, through Prisma or plain SQL. */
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

describe('reports (A-3, A-5)', () => {
  it('puts a report in the queue with its deadline, once per person and target', async () => {
    const live = await livePage();
    const fan = await createUser(ctx.client);
    const created = await report(postOf(live), fan.id);
    expect(created).toMatchObject({ status: 'created', dueAt: later(DAY) });
    expect(await report(postOf(live), fan.id, 'Noch einmal')).toEqual({ status: 'already_open' });
    const other = await createUser(ctx.client);
    expect(await report(postOf(live), other.id)).toMatchObject({ status: 'created' });

    const { items, total } = await ctx.db.moderation.queue({
      status: 'open',
      limit: 50,
      offset: 0,
    });
    expect(total).toBeGreaterThanOrEqual(2);
    const mine = items.find((item) => created.status === 'created' && item.id === created.id);
    expect(mine).toMatchObject({
      kind: 'report',
      status: 'open',
      target: postOf(live),
      targetTitle: 'Neue Demo',
      pageName: 'Mira Vale',
      reason: 'other',
      description: 'Gestohlene Musik',
      dueAt: later(DAY),
      closedAt: null,
    });
  });

  it('takes reports of a copyright with the rights holder and the work', async () => {
    const live = await livePage();
    const holder = await createUser(ctx.client);
    const created = await ctx.db.moderation.report({
      target: { type: 'product', creatorId: live.creatorId, id: live.product.id },
      kind: 'copyright',
      reporterUserId: holder.id,
      description: 'Das Sample stammt aus meinem Album.',
      rightsHolder: 'Lea Studer',
      work: 'Album «Nordlicht», Titel 3',
      now: AT,
      dueAt: later(DAY),
    });
    if (created.status !== 'created') throw new Error('not created');
    const detail = await ctx.db.moderation.reportById(created.id);
    expect(detail).toMatchObject({
      kind: 'copyright',
      targetTitle: 'Sample-Pack',
      rightsHolder: 'Lea Studer',
      work: 'Album «Nordlicht», Titel 3',
      reporter: { id: holder.id },
      media: null,
      targetState: { exists: true, deleted: false, lockedAt: null },
      history: [],
    });
    expect(await ctx.db.moderation.reportById(someUuid())).toBeNull();
  });

  it('names only content a person can see', async () => {
    const live = await livePage();
    const fan = await createUser(ctx.client);
    const draft = await live.tenant.post.create({
      data: { creatorId: live.creatorId, title: 'Entwurf' },
    });
    const trashed = await live.tenant.post.create({
      data: {
        creatorId: live.creatorId,
        title: 'Weg',
        status: 'published',
        publishedAt: later(-HOUR),
        deletedAt: later(-1),
      },
    });
    const stranger = await livePage();
    const cases: ContentRef[] = [
      { type: 'post', creatorId: live.creatorId, id: draft.id },
      { type: 'post', creatorId: live.creatorId, id: trashed.id },
      // Another creator's post under this creator's id (rule 4).
      { type: 'post', creatorId: live.creatorId, id: stranger.post.id },
      { type: 'product', creatorId: live.creatorId, id: someUuid() },
      { type: 'page', creatorId: live.creatorId, id: stranger.creatorId },
      { type: 'page', creatorId: someUuid(), id: someUuid() },
    ];
    for (const target of cases) {
      expect(await report(target, fan.id), JSON.stringify(target)).toEqual({ status: 'not_found' });
    }
    expect(
      await report({ type: 'page', creatorId: live.creatorId, id: live.creatorId }, fan.id),
    ).toMatchObject({ status: 'created' });

    // A page that is not live is not there to report.
    const { creator } = await createCreator(ctx.client);
    await ctx.db
      .forCreator(creator.id)
      .page.create({ data: { creatorId: creator.id, name: 'Offline' } });
    expect(await report({ type: 'page', creatorId: creator.id, id: creator.id }, fan.id)).toEqual({
      status: 'not_found',
    });
  });

  it('keeps what was reported and closes a report once (AE018)', async () => {
    const live = await livePage();
    const fan = await createUser(ctx.client);
    const created = await report(postOf(live), fan.id);
    if (created.status !== 'created') throw new Error('not created');
    await expectRule(
      ctx.client.report.update({ where: { id: created.id }, data: { description: 'Anders' } }),
      'reportChange',
    );
    await expectRule(ctx.client.report.delete({ where: { id: created.id } }), 'reportChange');
    await expectRule(
      runSql(ctx.url, "UPDATE reports SET due_at = due_at + interval '1 day' WHERE id = $1", [
        created.id,
      ]),
      'reportChange',
    );
    await expectRule(runSql(ctx.url, 'TRUNCATE reports CASCADE'), 'appendOnly');

    const moderator = await staff();
    await ctx.db.moderation.dismiss({
      reportId: created.id,
      reason: 'Eigene Aufnahme, Belege liegen vor.',
      actorUserId: moderator.id,
      now: later(HOUR),
    });
    await expectRule(
      ctx.client.report.update({
        where: { id: created.id },
        data: { status: 'open', closedAt: null, closedByUserId: null, closedByActionId: null },
      }),
      'reportChange',
    );
  });

  it('checks the shape of a report in the database too', async () => {
    const live = await livePage();
    const fan = await createUser(ctx.client);
    const base = {
      creatorId: live.creatorId,
      targetType: 'post' as const,
      targetId: live.post.id,
      reporterUserId: fan.id,
      createdAt: AT,
      dueAt: later(DAY),
    };
    await expectCheck(
      ctx.client.report.create({
        data: { ...base, kind: 'report', reason: 'other', description: ' ' },
      }),
      'reports_description_valid',
    );
    await expectCheck(
      ctx.client.report.create({ data: { ...base, kind: 'copyright', description: 'Text' } }),
      'reports_copyright_fields',
    );
    await expectCheck(
      ctx.client.report.create({
        data: { ...base, kind: 'report', reason: 'other', description: 'Text', dueAt: AT },
      }),
      'reports_due_after_created',
    );
    await expectCheck(
      ctx.client.report.create({
        data: { ...base, kind: 'report', reason: 'other', description: 'Text', targetType: 'user' },
      }),
      'reports_target_is_content',
    );
    await expectCheck(
      ctx.client.report.create({
        data: { ...base, kind: 'spot_check', description: null },
      }),
      'reports_reporter_unless_spot_check',
    );
    await expectCheck(
      ctx.client.report.create({ data: { ...base, kind: 'report', description: 'Text' } }),
      'reports_reason_for_report',
    );
    await expectCheck(
      ctx.client.report.create({
        data: {
          ...base,
          kind: 'copyright',
          reason: 'fraud',
          description: 'Text',
          rightsHolder: 'Label',
          work: 'Song',
        },
      }),
      'reports_reason_for_report',
    );
    await expectCheck(
      ctx.client.report.create({
        data: {
          ...base,
          kind: 'report',
          reason: 'other',
          description: 'Text',
          status: 'dismissed',
        },
      }),
      'reports_closed_when_not_open',
    );
  });
});

describe('locks (A-4)', () => {
  it('locks content, closes its open reports and writes the audit log', async () => {
    const live = await livePage();
    const [one, two] = [await createUser(ctx.client), await createUser(ctx.client)];
    const first = await report(postOf(live), one.id);
    await report(postOf(live), two.id);
    if (first.status !== 'created') throw new Error('not created');
    const moderator = await staff();

    const locked = await ctx.db.moderation.lock({
      target: postOf(live),
      reason: 'Der Beitrag verletzt das Urheberrecht.',
      actorUserId: moderator.id,
      reportId: first.id,
      now: later(HOUR),
      requestId: 'req-lock',
    });
    expect(locked).toMatchObject({ status: 'done', closedReports: 2, endedSessions: 0 });
    if (locked.status !== 'done') throw new Error('not locked');

    const post = await live.tenant.post.findUniqueOrThrow({ where: { id: live.post.id } });
    expect(post.lockedAt).toEqual(later(HOUR));
    const reports = await ctx.client.report.findMany({
      where: { creatorId: live.creatorId, targetId: live.post.id },
    });
    expect(reports.map((row) => row.status)).toEqual(['locked', 'locked']);
    expect(reports.every((row) => row.closedByActionId === locked.actionId)).toBe(true);
    expect(await ctx.client.auditLog.findFirst({ where: { requestId: 'req-lock' } })).toMatchObject(
      {
        actorUserId: moderator.id,
        action: 'moderation.lock',
        targetType: 'post',
        targetId: live.post.id,
        creatorId: live.creatorId,
        reason: 'Der Beitrag verletzt das Urheberrecht.',
      },
    );

    // Locked content cannot be reported or locked again.
    expect(await report(postOf(live), (await createUser(ctx.client)).id)).toEqual({
      status: 'not_found',
    });
    expect(
      await ctx.db.moderation.lock({
        target: postOf(live),
        reason: 'Noch einmal',
        actorUserId: moderator.id,
        now: later(2 * HOUR),
      }),
    ).toEqual({ status: 'already' });

    const detail = await ctx.db.moderation.reportById(first.id);
    expect(detail).toMatchObject({
      status: 'locked',
      closedAt: later(HOUR),
      closedBy: { id: moderator.id },
      targetState: { exists: true, lockedAt: later(HOUR) },
      history: [{ kind: 'lock', actor: { id: moderator.id }, reportId: first.id }],
    });

    const unlocked = await ctx.db.moderation.unlock({
      target: postOf(live),
      reason: 'Die Rechte sind belegt.',
      actorUserId: moderator.id,
      now: later(3 * HOUR),
    });
    expect(unlocked).toMatchObject({ status: 'done', closedReports: 0 });
    expect(
      (await live.tenant.post.findUniqueOrThrow({ where: { id: live.post.id } })).lockedAt,
    ).toBeNull();
    expect(
      (await ctx.db.moderation.historyOf(postOf(live), 10)).map((action) => action.kind),
    ).toEqual(['unlock', 'lock']);
    expect(
      await ctx.db.moderation.unlock({
        target: postOf(live),
        reason: 'Noch einmal',
        actorUserId: moderator.id,
        now: later(4 * HOUR),
      }),
    ).toEqual({ status: 'already' });
  });

  it('locks pages and products and tells the team why', async () => {
    const live = await livePage();
    const moderator = await staff('admin');
    const page: ContentRef = { type: 'page', creatorId: live.creatorId, id: live.creatorId };
    const product: ContentRef = { type: 'product', creatorId: live.creatorId, id: live.product.id };
    for (const [target, reason] of [
      [product, 'Das Produkt ist eine Fälschung.'],
      [postOf(live), 'Hassrede im Beitrag.'],
      [page, 'Die Seite gibt sich als jemand anderes aus.'],
    ] as const) {
      expect(
        await ctx.db.moderation.lock({
          target,
          reason,
          actorUserId: moderator.id,
          now: later(HOUR),
        }),
      ).toMatchObject({ status: 'done' });
    }
    expect(await ctx.db.moderation.lockNotices(live.creatorId)).toEqual({
      page: { lockedAt: later(HOUR), reason: 'Die Seite gibt sich als jemand anderes aus.' },
      posts: [
        {
          id: live.post.id,
          title: 'Neue Demo',
          lockedAt: later(HOUR),
          reason: 'Hassrede im Beitrag.',
        },
      ],
      products: [
        {
          id: live.product.id,
          title: 'Sample-Pack',
          lockedAt: later(HOUR),
          reason: 'Das Produkt ist eine Fälschung.',
        },
      ],
    });
    expect(await ctx.db.moderation.stateOf(postOf(live))).toMatchObject({
      lockedAt: later(HOUR),
      pageLockedAt: later(HOUR),
      ownerLockedAt: null,
    });
    const other = await livePage();
    expect(await ctx.db.moderation.lockNotices(other.creatorId)).toEqual({
      page: null,
      posts: [],
      products: [],
    });
    expect(await ctx.db.moderation.lockNotices(someUuid())).toEqual({
      page: null,
      posts: [],
      products: [],
    });
  });

  it('tells a lock to the owner of the page, or to the account itself', async () => {
    const live = await livePage();
    await ctx.client.user.update({ where: { id: live.owner.id }, data: { locale: 'en' } });
    const fan = await ctx.client.user.create({ data: { email: email('fan') } });
    const owner = { email: live.owner.email, locale: 'en' };
    expect(await ctx.db.moderation.noticeOf(postOf(live))).toEqual({ ...owner, name: 'Neue Demo' });
    expect(
      await ctx.db.moderation.noticeOf({
        type: 'product',
        creatorId: live.creatorId,
        id: live.product.id,
      }),
    ).toEqual({ ...owner, name: 'Sample-Pack' });
    expect(
      await ctx.db.moderation.noticeOf({
        type: 'page',
        creatorId: live.creatorId,
        id: live.creatorId,
      }),
    ).toEqual({ ...owner, name: 'Mira Vale' });
    expect(await ctx.db.moderation.noticeOf({ type: 'user', id: fan.id })).toEqual({
      email: fan.email,
      locale: 'de-CH',
      name: null,
    });
    // Nobody to tell: no such account, no such creator.
    expect(await ctx.db.moderation.noticeOf({ type: 'user', id: someUuid() })).toBeNull();
    expect(
      await ctx.db.moderation.noticeOf({ type: 'post', creatorId: someUuid(), id: someUuid() }),
    ).toBeNull();
  });

  it('refuses unknown targets and reports of another target', async () => {
    const live = await livePage();
    const other = await livePage();
    const moderator = await staff();
    const lock = (
      target: Parameters<typeof ctx.db.moderation.lock>[0]['target'],
      reportId?: string,
    ) =>
      ctx.db.moderation.lock({
        target,
        reason: 'Grund',
        actorUserId: moderator.id,
        now: later(HOUR),
        ...(reportId === undefined ? {} : { reportId }),
      });
    expect(await lock({ type: 'post', creatorId: live.creatorId, id: other.post.id })).toEqual({
      status: 'not_found',
    });
    expect(await lock({ type: 'user', id: someUuid() })).toEqual({ status: 'not_found' });
    expect(await lock({ type: 'page', creatorId: live.creatorId, id: other.creatorId })).toEqual({
      status: 'not_found',
    });

    const fan = await createUser(ctx.client);
    const onOther = await report(postOf(other), fan.id);
    if (onOther.status !== 'created') throw new Error('not created');
    expect(await lock(postOf(live), onOther.id)).toEqual({ status: 'report_mismatch' });
    expect(await lock(postOf(live), someUuid())).toEqual({ status: 'report_mismatch' });
    expect(await lock({ type: 'user', id: live.owner.id }, onOther.id)).toEqual({
      status: 'report_mismatch',
    });
    // Nothing was written by the refusals.
    expect(await ctx.client.moderationAction.count({ where: { creatorId: live.creatorId } })).toBe(
      0,
    );
  });

  it('changes a lock only together with its action (AE019)', async () => {
    const live = await livePage();
    await expectRule(
      live.tenant.post.update({ where: { id: live.post.id }, data: { lockedAt: AT } }),
      'lockChange',
    );
    await expectRule(
      runSql(ctx.url, 'UPDATE users SET locked_at = now() WHERE id = $1', [live.owner.id]),
      'lockChange',
    );
    await expectRule(
      runSql(ctx.url, 'UPDATE creators SET locked_at = now() WHERE id = $1', [live.creatorId]),
      'lockChange',
    );
    await expectRule(
      live.tenant.product.create({
        data: { creatorId: live.creatorId, name: 'Gesperrt geboren', lockedAt: AT },
      }),
      'lockChange',
    );

    // An action of an earlier transaction does not count.
    const moderator = await staff();
    await ctx.client.moderationAction.create({
      data: {
        kind: 'lock',
        targetType: 'product',
        targetId: live.product.id,
        creatorId: live.creatorId,
        reason: 'Grund',
        actorUserId: moderator.id,
      },
    });
    await expectRule(
      live.tenant.product.update({ where: { id: live.product.id }, data: { lockedAt: AT } }),
      'lockChange',
    );
    // Nor does an action of the other kind in the same transaction.
    await expectRule(
      ctx.client.$transaction(async (tx) => {
        await tx.moderationAction.create({
          data: {
            kind: 'unlock',
            targetType: 'product',
            targetId: live.product.id,
            creatorId: live.creatorId,
            reason: 'Grund',
            actorUserId: moderator.id,
          },
        });
        await tx.product.update({
          where: { creatorId_id: { creatorId: live.creatorId, id: live.product.id } },
          data: { lockedAt: AT },
        });
      }),
      'lockChange',
    );
  });

  it('keeps the actions as they were written', async () => {
    const live = await livePage();
    const moderator = await staff();
    const done = await ctx.db.moderation.lock({
      target: postOf(live),
      reason: 'Grund',
      actorUserId: moderator.id,
      now: AT,
    });
    if (done.status !== 'done') throw new Error('not locked');
    await expectRule(
      ctx.client.moderationAction.update({
        where: { id: done.actionId },
        data: { reason: 'Anders' },
      }),
      'appendOnly',
    );
    await expectRule(
      ctx.client.moderationAction.delete({ where: { id: done.actionId } }),
      'appendOnly',
    );
    await expectCheck(
      ctx.client.moderationAction.create({
        data: {
          kind: 'lock',
          targetType: 'user',
          targetId: live.owner.id,
          creatorId: live.creatorId,
          reason: 'Grund',
          actorUserId: moderator.id,
        },
      }),
      'moderation_actions_creator_unless_account',
    );
    await expectCheck(
      ctx.client.moderationAction.create({
        data: {
          kind: 'dismiss',
          targetType: 'post',
          targetId: live.post.id,
          creatorId: live.creatorId,
          reason: 'Grund',
          actorUserId: moderator.id,
        },
      }),
      'moderation_actions_dismiss_has_report',
    );
    await expectCheck(
      ctx.client.moderationAction.create({
        data: {
          kind: 'lock',
          targetType: 'post',
          targetId: live.post.id,
          creatorId: live.creatorId,
          reason: ' ',
          actorUserId: moderator.id,
        },
      }),
      'moderation_actions_reason_valid',
    );
  });
});

describe('dismissals', () => {
  it('closes one report with the moderation’s note', async () => {
    const live = await livePage();
    const fan = await createUser(ctx.client);
    const created = await report(postOf(live), fan.id);
    if (created.status !== 'created') throw new Error('not created');
    const moderator = await staff();
    const dismiss = () =>
      ctx.db.moderation.dismiss({
        reportId: created.id,
        reason: 'Kein Verstoss gegen die Richtlinie.',
        actorUserId: moderator.id,
        now: later(HOUR),
        requestId: 'req-dismiss',
      });
    expect(await dismiss()).toMatchObject({ status: 'done' });
    expect(await dismiss()).toEqual({ status: 'closed' });
    expect(
      await ctx.db.moderation.dismiss({
        reportId: someUuid(),
        reason: 'Grund',
        actorUserId: moderator.id,
        now: later(HOUR),
      }),
    ).toEqual({ status: 'not_found' });
    expect(await ctx.db.moderation.reportById(created.id)).toMatchObject({
      status: 'dismissed',
      closedAt: later(HOUR),
      closedBy: { id: moderator.id },
      history: [{ kind: 'dismiss', reason: 'Kein Verstoss gegen die Richtlinie.' }],
    });
    expect(
      await ctx.client.auditLog.findFirst({ where: { requestId: 'req-dismiss' } }),
    ).toMatchObject({ action: 'moderation.dismiss', targetType: 'report', targetId: created.id });
    // The content stays as it is, and the person can report it again.
    expect(
      (await live.tenant.post.findUniqueOrThrow({ where: { id: live.post.id } })).lockedAt,
    ).toBeNull();
    expect(await report(postOf(live), fan.id)).toMatchObject({ status: 'created' });

    const closed = await ctx.db.moderation.queue({ status: 'closed', limit: 100, offset: 0 });
    expect(closed.items.some((item) => item.id === created.id)).toBe(true);
    const open = await ctx.db.moderation.queue({ status: 'open', limit: 100, offset: 0 });
    expect(open.items.some((item) => item.id === created.id)).toBe(false);
  });
});

describe('spot checks (A-2)', () => {
  async function upload(live: Live, overrides: Record<string, unknown> = {}) {
    return live.tenant.media.create({
      data: {
        creatorId: live.creatorId,
        uploadedBy: live.owner.id,
        purpose: 'image',
        fileName: 'Bild.jpg',
        declaredType: 'image/jpeg',
        byteSize: 2048n,
        uploadExpiresAt: later(HOUR),
        createdAt: later(-HOUR),
        processedAt: later(-HOUR),
        ...READY,
        ...overrides,
      },
    });
  }

  it('draws ready uploads of the period once each, with the content that shows them', async () => {
    const live = await livePage();
    const shown = await upload(live);
    await setPostMedia(live.tenant, live.creatorId, live.post.id, [
      { mediaId: shown.id, locked: true },
    ]);
    const avatar = await upload(live, { purpose: 'avatar' });
    await live.tenant.page.update({
      where: { creatorId: live.creatorId },
      data: { avatarId: avatar.id },
    });
    // Not drawn: unused, too old, in the trash, not ready.
    await upload(live);
    const old = await upload(live, { createdAt: later(-30 * DAY) });
    await setPostMedia(live.tenant, live.creatorId, live.post.id, [
      { mediaId: shown.id, locked: true },
      { mediaId: old.id, locked: true },
    ]);
    const moderator = await staff();
    const draw = () =>
      ctx.db.moderation.drawSpotChecks({
        now: AT,
        since: later(-7 * DAY),
        size: 1000,
        dueAt: later(7 * DAY),
        actorUserId: moderator.id,
      });
    const drawn = await draw();
    expect(drawn).toBeGreaterThanOrEqual(2);
    const mine = await ctx.client.report.findMany({
      where: { creatorId: live.creatorId, kind: 'spot_check' },
      orderBy: { targetType: 'asc' },
    });
    expect(mine.map((row) => [row.targetType, row.targetId, row.mediaId])).toEqual([
      ['page', live.creatorId, avatar.id],
      ['post', live.post.id, shown.id],
    ]);
    expect(mine.every((row) => row.reporterUserId === null && row.description === null)).toBe(true);
    // Drawn once only.
    expect(await draw()).toBe(0);
    expect(
      await ctx.client.auditLog.count({
        where: { actorUserId: moderator.id, action: 'moderation.spot_check_drawn' },
      }),
    ).toBe(2);

    const detail = await ctx.db.moderation.reportById(mine[1]?.id as string);
    expect(detail).toMatchObject({
      kind: 'spot_check',
      reporter: null,
      media: { id: shown.id, purpose: 'image', deleted: false },
    });
  });

  it('draws no more than asked and refuses a size below one', async () => {
    const live = await livePage();
    for (let i = 0; i < 3; i++) {
      const media = await upload(live);
      const post = await live.tenant.post.create({
        data: { creatorId: live.creatorId, title: `Galerie ${i}`, kind: 'image' },
      });
      await setPostMedia(live.tenant, live.creatorId, post.id, [
        { mediaId: media.id, locked: true },
      ]);
    }
    const moderator = await staff();
    const input = {
      now: AT,
      since: later(-7 * DAY),
      dueAt: later(7 * DAY),
      actorUserId: moderator.id,
    };
    expect(await ctx.db.moderation.drawSpotChecks({ ...input, size: 1 })).toBe(1);
    await expect(ctx.db.moderation.drawSpotChecks({ ...input, size: 0 })).rejects.toThrow(
      RangeError,
    );
  });

  it('keeps the report when the upload is removed for good', async () => {
    const live = await livePage();
    const media = await upload(live);
    await setPostMedia(live.tenant, live.creatorId, live.post.id, [
      { mediaId: media.id, locked: true },
    ]);
    const moderator = await staff();
    await ctx.db.moderation.drawSpotChecks({
      now: AT,
      since: later(-HOUR - 1),
      size: 1000,
      dueAt: later(7 * DAY),
      actorUserId: moderator.id,
    });
    const row = await ctx.client.report.findFirstOrThrow({ where: { mediaId: media.id } });
    await setPostMedia(live.tenant, live.creatorId, live.post.id, []);
    await live.tenant.media.update({
      where: { id: media.id },
      data: { deletedAt: later(-60 * DAY) },
    });
    await purgeTrash(ctx.db, { now: AT, retentionDays: 30, tables: ['media'] });
    const kept = await ctx.client.report.findUniqueOrThrow({ where: { id: row.id } });
    expect(kept).toMatchObject({ mediaId: null, kind: 'spot_check', targetId: live.post.id });
    expect(await ctx.db.moderation.reportById(row.id)).toMatchObject({ media: null });
  });
});

describe('edges of the queue and the locks', () => {
  it('refuses reports of content whose page or owner is locked', async () => {
    const live = await livePage();
    const fan = await createUser(ctx.client);
    const moderator = await staff();
    await ctx.db.moderation.lock({
      target: { type: 'user', id: live.owner.id },
      reason: 'Konto gesperrt',
      actorUserId: moderator.id,
      now: AT,
      requestId: 'req-user-lock',
    });
    expect(await report(postOf(live), fan.id)).toEqual({ status: 'not_found' });
    expect(await ctx.db.moderation.stateOf(postOf(live))).toMatchObject({ ownerLockedAt: AT });
    expect(await ctx.db.moderation.stateOf({ type: 'user', id: live.owner.id })).toMatchObject({
      exists: true,
      lockedAt: AT,
    });
    expect(await ctx.db.moderation.historyOf({ type: 'user', id: live.owner.id }, 5)).toMatchObject(
      [{ kind: 'lock', target: { type: 'user', id: live.owner.id }, reason: 'Konto gesperrt' }],
    );
    expect(
      await ctx.client.auditLog.findFirst({ where: { requestId: 'req-user-lock' } }),
    ).toMatchObject({ action: 'moderation.lock', targetType: 'user', creatorId: null });

    const other = await livePage();
    await ctx.db.moderation.lock({
      target: { type: 'page', creatorId: other.creatorId, id: other.creatorId },
      reason: 'Seite gesperrt',
      actorUserId: moderator.id,
      now: AT,
    });
    expect(await report(postOf(other), fan.id)).toEqual({ status: 'not_found' });
    expect(
      await ctx.db.moderation.stateOf({ type: 'post', creatorId: someUuid(), id: someUuid() }),
    ).toEqual({
      exists: false,
      deleted: false,
      lockedAt: null,
      pageLockedAt: null,
      ownerLockedAt: null,
    });
  });

  it('shows a report whose content was removed for good, without its title', async () => {
    const live = await livePage();
    const fan = await createUser(ctx.client);
    const onPost = await report(postOf(live), fan.id);
    const onProduct = await report(
      { type: 'product', creatorId: live.creatorId, id: live.product.id },
      fan.id,
    );
    if (onPost.status !== 'created' || onProduct.status !== 'created') throw new Error('no report');
    await live.tenant.post.update({
      where: { id: live.post.id },
      data: { deletedAt: later(-60 * DAY) },
    });
    await live.tenant.product.update({
      where: { id: live.product.id },
      data: { deletedAt: later(-60 * DAY) },
    });
    expect(await ctx.db.moderation.reportById(onPost.id)).toMatchObject({
      targetTitle: 'Neue Demo',
      targetState: { exists: true, deleted: true },
    });
    await purgeTrash(ctx.db, { now: AT, retentionDays: 30, tables: ['posts', 'products'] });
    expect(await ctx.db.moderation.reportById(onPost.id)).toMatchObject({
      targetTitle: null,
      pageName: 'Mira Vale',
      targetState: { exists: false },
    });
    expect(await ctx.db.moderation.reportById(onProduct.id)).toMatchObject({
      targetTitle: null,
      targetState: { exists: false },
    });
  });

  it('shows the reason of the latest lock', async () => {
    const live = await livePage();
    const moderator = await staff();
    const change = (kind: 'lock' | 'unlock', reason: string, at: Date) =>
      ctx.db.moderation[kind]({ target: postOf(live), reason, actorUserId: moderator.id, now: at });
    await change('lock', 'Erster Grund', AT);
    await change('unlock', 'Geklärt', later(HOUR));
    await change('lock', 'Zweiter Grund', later(2 * HOUR));
    expect((await ctx.db.moderation.lockNotices(live.creatorId)).posts).toEqual([
      { id: live.post.id, title: 'Neue Demo', lockedAt: later(2 * HOUR), reason: 'Zweiter Grund' },
    ]);
  });

  it('passes database refusals on and keeps nothing of them', async () => {
    const live = await livePage();
    const fan = await createUser(ctx.client);
    const moderator = await staff();
    await expect(report(postOf(live), fan.id, ' leer ')).rejects.toThrow();
    await expect(
      ctx.db.moderation.lock({
        target: postOf(live),
        reason: ' ',
        actorUserId: moderator.id,
        now: AT,
      }),
    ).rejects.toThrow();
    expect(
      (await live.tenant.post.findUniqueOrThrow({ where: { id: live.post.id } })).lockedAt,
    ).toBeNull();
    const created = await report(postOf(live), fan.id);
    if (created.status !== 'created') throw new Error('not created');
    await expect(
      ctx.db.moderation.dismiss({
        reportId: created.id,
        reason: ' ',
        actorUserId: moderator.id,
        now: AT,
      }),
    ).rejects.toThrow();
    expect(await ctx.db.moderation.reportById(created.id)).toMatchObject({ status: 'open' });
    const media = await live.tenant.media.create({
      data: {
        creatorId: live.creatorId,
        uploadedBy: live.owner.id,
        purpose: 'image',
        fileName: 'Bild.jpg',
        declaredType: 'image/jpeg',
        byteSize: 2048n,
        uploadExpiresAt: later(HOUR),
        createdAt: later(-HOUR),
        processedAt: later(-HOUR),
        ...READY,
      },
    });
    await setPostMedia(live.tenant, live.creatorId, live.post.id, [
      { mediaId: media.id, locked: true },
    ]);
    // A deadline before the draw breaks a rule of the reports.
    await expect(
      ctx.db.moderation.drawSpotChecks({
        now: AT,
        since: later(-DAY),
        size: 1000,
        dueAt: AT,
        actorUserId: moderator.id,
      }),
    ).rejects.toThrow();
    expect(await ctx.client.report.count({ where: { mediaId: media.id } })).toBe(0);
    await expect(
      ctx.db.moderation.systemMessages.create({
        textDe: 'Zwei\nZeilen',
        textEn: 'One line',
        startsAt: AT,
        endsAt: null,
        actorUserId: moderator.id,
      }),
    ).rejects.toThrow();
  });

  it('lets the first closing of a report win', async () => {
    const live = await livePage();
    const fan = await createUser(ctx.client);
    const created = await report(postOf(live), fan.id);
    if (created.status !== 'created') throw new Error('not created');
    const moderator = await staff();
    const { default: pg } = await import('pg');
    const other = new pg.Client({ connectionString: ctx.url });
    await other.connect();
    try {
      // Another moderator closes the report and has not committed yet.
      await other.query('BEGIN');
      const action = await other.query<{ id: string }>(
        `INSERT INTO moderation_actions
           (id, kind, target_type, target_id, creator_id, reason, actor_user_id, report_id)
         VALUES (gen_random_uuid(), 'dismiss', 'post', $1, $2, 'Zuerst', $3, $4) RETURNING id`,
        [live.post.id, live.creatorId, moderator.id, created.id],
      );
      await other.query(
        `UPDATE reports SET status = 'dismissed', closed_at = now(), closed_by_user_id = $1,
           closed_by_action_id = $2 WHERE id = $3`,
        [moderator.id, action.rows[0]?.id, created.id],
      );
      const dismissal = ctx.db.moderation.dismiss({
        reportId: created.id,
        reason: 'Danach',
        actorUserId: moderator.id,
        now: AT,
      });
      // Once the second dismissal waits for the row, the first one commits.
      for (;;) {
        const waiting = await runSql(
          ctx.url,
          `SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        );
        if ((waiting.rows[0] as { n: number }).n > 0) break;
      }
      await other.query('COMMIT');
      expect(await dismissal).toEqual({ status: 'closed' });
    } finally {
      await other.end();
    }
    const actions = await ctx.client.moderationAction.findMany({ where: { reportId: created.id } });
    expect(actions.map((row) => row.reason)).toEqual(['Zuerst']);
  });
});

describe('system messages (A-9)', () => {
  it('shows a message between its start and its end', async () => {
    const admin = await staff('admin');
    const now = new Date('2030-01-01T10:00:00.000Z');
    const message = await ctx.db.moderation.systemMessages.create({
      textDe: 'Wartung am Sonntag von 2 bis 3 Uhr.',
      textEn: 'Maintenance on Sunday from 2 to 3 am.',
      startsAt: new Date(now.getTime() - HOUR),
      endsAt: new Date(now.getTime() + HOUR),
      actorUserId: admin.id,
      requestId: 'req-message',
    });
    const upcoming = await ctx.db.moderation.systemMessages.create({
      textDe: 'Neue Funktionen ab Montag.',
      textEn: 'New features from Monday.',
      startsAt: new Date(now.getTime() + DAY),
      endsAt: null,
      actorUserId: admin.id,
    });
    const shown = await ctx.db.moderation.systemMessages.active(now);
    expect(shown.map((row) => row.id)).toContain(message.id);
    expect(shown.map((row) => row.id)).not.toContain(upcoming.id);
    expect(
      (await ctx.db.moderation.systemMessages.active(new Date(now.getTime() + 2 * HOUR))).map(
        (row) => row.id,
      ),
    ).not.toContain(message.id);
    expect(
      await ctx.client.auditLog.findFirst({ where: { requestId: 'req-message' } }),
    ).toMatchObject({ action: 'system_message.create', targetId: message.id });

    const end = (id: string) =>
      ctx.db.moderation.systemMessages.end({ id, now, actorUserId: admin.id });
    expect(await end(message.id)).toBe(true);
    expect(await end(message.id)).toBe(false);
    expect(await end(someUuid())).toBe(false);
    expect(
      await ctx.client.systemMessage.findUniqueOrThrow({ where: { id: message.id } }),
    ).toMatchObject({ endsAt: now });
    // One that never showed is withdrawn.
    expect(await end(upcoming.id)).toBe(true);
    expect(await ctx.client.systemMessage.findUnique({ where: { id: upcoming.id } })).toBeNull();
    expect(
      await ctx.client.auditLog.count({
        where: {
          targetId: { in: [message.id, upcoming.id] },
          action: { not: 'system_message.create' },
        },
      }),
    ).toBe(2);

    const list = await ctx.db.moderation.systemMessages.list(now, 10);
    expect(list.map((row) => row.id)).toContain(message.id);
  });

  it('keeps each text on one line and the end after the start', async () => {
    const admin = await staff('admin');
    const base = {
      textDe: 'Wartung',
      textEn: 'Maintenance',
      startsAt: AT,
      endsAt: null,
      createdByUserId: admin.id,
    };
    await expectCheck(
      ctx.client.systemMessage.create({ data: { ...base, textDe: 'Zwei\nZeilen' } }),
      'system_messages_texts_valid',
    );
    await expectCheck(
      ctx.client.systemMessage.create({ data: { ...base, textEn: 'x'.repeat(301) } }),
      'system_messages_texts_valid',
    );
    await expectCheck(
      ctx.client.systemMessage.create({ data: { ...base, endsAt: AT } }),
      'system_messages_end_after_start',
    );
  });
});

describe('switches (A-9)', () => {
  it('starts with the platform switches on and lists them in the order asked', async () => {
    const keys = ['uploads', 'creator_signup', 'post_mailings', 'gibt_es_nicht'];
    const rows = await ctx.db.featureFlags.list(keys);
    expect(rows.map((row) => [row.key, row.enabled])).toEqual([
      ['uploads', true],
      ['creator_signup', true],
      ['post_mailings', true],
    ]);
    expect(await ctx.db.featureFlags.isEnabled('gibt_es_nicht')).toBe(false);
    expect(await ctx.db.featureFlags.isEnabled('gibt_es_nicht', true)).toBe(true);
    const admin = await staff('admin');
    await ctx.db.featureFlags.set({
      key: 'uploads',
      enabled: false,
      description: 'Uploads',
      actorUserId: admin.id,
      reason: 'Störung beim Speicher',
    });
    expect(await ctx.db.featureFlags.isEnabled('uploads', true)).toBe(false);
  });
});

describe('the audit log (A-10)', () => {
  it('lists entries newest first, filtered and page by page', async () => {
    const live = await livePage();
    const moderator = await staff();
    for (const reason of ['Erster Grund', 'Zweiter Grund', 'Dritter Grund']) {
      await ctx.db.audit({
        actor: { kind: 'user', userId: moderator.id },
        action: 'support.account_viewed',
        target: { type: 'user', id: live.owner.id },
        creatorId: live.creatorId,
        reason,
      });
    }
    const first = await ctx.db.moderation.auditLog({ limit: 2, actorUserId: moderator.id });
    expect(first.map((row) => row.reason)).toEqual(['Dritter Grund', 'Zweiter Grund']);
    expect(first[0]).toMatchObject({
      actor: { userId: moderator.id, service: null },
      actorEmail: moderator.email,
      targetType: 'user',
      targetId: live.owner.id,
      creatorId: live.creatorId,
    });
    const last = first[1] as (typeof first)[number];
    const next = await ctx.db.moderation.auditLog({
      limit: 2,
      actorUserId: moderator.id,
      before: { occurredAt: last.occurredAt, id: last.id },
    });
    expect(next.map((row) => row.reason)).toEqual(['Erster Grund']);
    expect(
      await ctx.db.moderation.auditLog({
        limit: 10,
        creatorId: live.creatorId,
        action: 'moderation.lock',
      }),
    ).toEqual([]);
    await ctx.db.audit({
      actor: { kind: 'service', name: 'cron' },
      action: 'trash.purge',
      target: { type: 'media' },
      creatorId: live.creatorId,
      reason: 'Papierkorb leeren',
    });
    expect(
      await ctx.db.moderation.auditLog({
        limit: 1,
        creatorId: live.creatorId,
        action: 'trash.purge',
      }),
    ).toMatchObject([{ actor: { userId: null, service: 'cron' }, actorEmail: null }]);
  });
});
