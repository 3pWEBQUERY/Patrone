import { needsTiers, type PostRule } from '@aera/domain';
import type { Database } from './database.js';
import type { TenantModels } from './tenant.js';

/**
 * Posts (section 8): who may read them, their uploads and answers, and the
 * template rule that turns posts without readers back into drafts when a
 * tier is deleted.
 */

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().every((id, index) => id === [...b].sort()[index]);

const sameRule = (a: PostRule, b: PostRule) =>
  a.kind === b.kind &&
  (a.availableFrom?.getTime() ?? null) === (b.availableFrom?.getTime() ?? null) &&
  (a.afterHours ?? null) === (b.afterHours ?? null) &&
  sameIds(a.tierIds, b.tierIds);

/** Whether two sets of rules say the same, in any order. */
export function sameRules(a: readonly PostRule[], b: readonly PostRule[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...b];
  for (const rule of a) {
    const at = left.findIndex((other) => sameRule(rule, other));
    if (at < 0) return false;
    left.splice(at, 1);
  }
  return true;
}

/** The rules in force of these posts; a post without rules gets an empty list. */
export async function loadPostRules(
  tx: Pick<TenantModels, 'postAccessRule'>,
  postIds: readonly string[],
): Promise<Map<string, PostRule[]>> {
  const rules = new Map<string, PostRule[]>(postIds.map((id) => [id, []]));
  if (postIds.length === 0) return rules;
  const rows = await tx.postAccessRule.findMany({
    where: { postId: { in: [...postIds] }, supersededAt: null },
    select: {
      postId: true,
      kind: true,
      availableFrom: true,
      afterHours: true,
      tiers: { select: { tierId: true } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  for (const row of rows) {
    rules.get(row.postId)?.push({
      kind: row.kind,
      tierIds: row.tiers.map((tier) => tier.tierId),
      availableFrom: row.availableFrom,
      // Only rules with early access carry it (V-10).
      ...(row.afterHours === null ? {} : { afterHours: row.afterHours }),
    });
  }
  return rules;
}

/**
 * Puts these rules in force for a post. The rules before are kept and marked
 * as superseded at `at` (PRD: every setting is kept with its time); nothing
 * is written when the rules stay the same. Call it inside a transaction.
 * Returns whether anything changed.
 */
export async function setPostRules(
  tx: Pick<TenantModels, 'postAccessRule' | 'postAccessRuleTier'>,
  creatorId: string,
  postId: string,
  rules: readonly PostRule[],
  at: Date,
): Promise<boolean> {
  const current = (await loadPostRules(tx, [postId])).get(postId) ?? [];
  if (sameRules(current, rules)) return false;
  await tx.postAccessRule.updateMany({
    where: { postId, supersededAt: null },
    data: { supersededAt: at },
  });
  for (const rule of rules) {
    const row = await tx.postAccessRule.create({
      data: {
        creatorId,
        postId,
        kind: rule.kind,
        availableFrom: rule.availableFrom,
        afterHours: rule.afterHours ?? null,
        createdAt: at,
      },
      select: { id: true },
    });
    if (rule.tierIds.length > 0) {
      await tx.postAccessRuleTier.createMany({
        data: rule.tierIds.map((tierId) => ({ ruleId: row.id, tierId, creatorId })),
      });
    }
  }
  return true;
}

export interface PostUpload {
  readonly mediaId: string;
  /** V-4: opens only with the post. */
  readonly locked: boolean;
  /** F-43: what a picture shows, for screen readers; none if left out. */
  readonly description?: string | null;
}

/** Shows exactly these uploads in this order. Call it inside a transaction. */
export async function setPostMedia(
  tx: Pick<TenantModels, 'postMedia'>,
  creatorId: string,
  postId: string,
  uploads: readonly PostUpload[],
): Promise<void> {
  if (new Set(uploads.map((upload) => upload.mediaId)).size !== uploads.length) {
    throw new RangeError('An upload is shown once per post');
  }
  await tx.postMedia.deleteMany({ where: { postId } });
  if (uploads.length === 0) return;
  await tx.postMedia.createMany({
    data: uploads.map((upload, position) => ({
      postId,
      mediaId: upload.mediaId,
      creatorId,
      position,
      locked: upload.locked,
      description: upload.description ?? null,
    })),
  });
}

/**
 * Gives a poll exactly these answers. Answers that stay the same keep their
 * rows; when they change, the old answers go with their votes, so the API
 * changes them only while nobody has voted. Returns whether anything changed.
 */
export async function setPollOptions(
  tx: Pick<TenantModels, 'pollOption'>,
  creatorId: string,
  postId: string,
  labels: readonly string[],
): Promise<boolean> {
  const current = await tx.pollOption.findMany({
    where: { postId },
    orderBy: { position: 'asc' },
    select: { label: true },
  });
  if (
    current.length === labels.length &&
    current.every((option, index) => option.label === labels[index])
  ) {
    return false;
  }
  await tx.pollOption.deleteMany({ where: { postId } });
  if (labels.length > 0) {
    await tx.pollOption.createMany({
      data: labels.map((label, position) => ({ creatorId, postId, position, label })),
    });
  }
  return true;
}

/** The tiers that stay after a deletion: paid ones by id, and whether a follower tier is left. */
export interface RemainingTiers {
  readonly paidTierIds: readonly string[];
  readonly freeTier: boolean;
}

/**
 * Template rule: when a tier goes, posts nobody could open any more become
 * drafts, marked with that tier so that restoring it publishes them again.
 * Published and scheduled posts are checked. Call it inside the transaction
 * that deletes the tier. Returns the ids of the posts made drafts.
 */
export async function demotePostsWithoutReaders(
  tx: Pick<TenantModels, 'post' | 'postAccessRule'>,
  deletedTierId: string,
  remaining: RemainingTiers,
): Promise<string[]> {
  const posts = await tx.post.findMany({
    where: { status: { in: ['published', 'scheduled'] } },
    select: { id: true },
  });
  const rules = await loadPostRules(
    tx,
    posts.map((post) => post.id),
  );
  const demoted = posts
    .map((post) => post.id)
    .filter((id) => needsTiers(rules.get(id) ?? [], remaining));
  if (demoted.length === 0) return [];
  // A scheduled post keeps its time, so restoring the tier schedules it again.
  await tx.post.updateMany({
    where: { id: { in: demoted }, status: { in: ['published', 'scheduled'] } },
    data: { status: 'draft', demotedWithTierId: deletedTierId },
  });
  return demoted;
}

/**
 * Undo of the rule above when the tier comes back: posts made drafts with it
 * go live again, or are scheduled again if their time has not come.
 * Returns the ids of the posts published or scheduled again.
 */
export async function restoreDemotedPosts(
  tx: Pick<TenantModels, 'post'>,
  tierId: string,
  now: Date,
): Promise<string[]> {
  const posts = await tx.post.findMany({
    where: { demotedWithTierId: tierId, status: 'draft' },
    select: { id: true, publishAt: true, publishedAt: true },
  });
  for (const post of posts) {
    const later = post.publishAt !== null && post.publishAt.getTime() > now.getTime();
    await tx.post.updateMany({
      where: { id: post.id, demotedWithTierId: tierId, status: 'draft' },
      data: later
        ? { status: 'scheduled', demotedWithTierId: null, publishedAt: post.publishAt }
        : {
            status: 'published',
            demotedWithTierId: null,
            publishAt: null,
            publishedAt: post.publishAt ?? post.publishedAt ?? now,
          },
    });
  }
  return posts.map((post) => post.id);
}

export interface ScheduledRun {
  /** Posts that went live, per creator. */
  readonly published: number;
  readonly creators: number;
}

/**
 * Cron job `publish-scheduled` (I-4): scheduled posts whose time has come
 * go live at the time they were scheduled for. Fans see them from that time
 * on anyway (the reading side asks for due posts too); this only settles
 * their state. Runs across creators, so it goes through the audited
 * platform access, with one audit entry per run.
 */
export async function publishScheduledPosts(db: Database, now: Date): Promise<ScheduledRun> {
  return db.withPlatformAccess(
    {
      actor: { kind: 'service', name: 'cron.posts' },
      action: 'posts.publish_scheduled',
      target: { type: 'table', id: 'posts' },
      reason: `Geplante Beiträge veröffentlichen, fällig bis ${now.toISOString()}`,
      metadata: { due: now.toISOString() },
    },
    async (client) => {
      const rows = await client.$queryRaw<{ creator_id: string }[]>`
        UPDATE "posts"
           SET "status" = 'published', "published_at" = "publish_at", "publish_at" = NULL,
               "updated_at" = ${now}
         WHERE "status" = 'scheduled' AND "publish_at" <= ${now} AND "deleted_at" IS NULL
        RETURNING "creator_id"`;
      return {
        published: rows.length,
        creators: new Set(rows.map((row) => row.creator_id)).size,
      };
    },
  );
}
