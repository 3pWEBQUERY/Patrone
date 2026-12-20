import type { Prisma, PrismaClient } from './generated/prisma/client.js';
import { writeAudit } from './audit.js';
import { revokeAllSessions } from './accounts.js';
import { isUniqueViolation, translateDbError } from './errors.js';
import { payoutDecisionOpen } from './payout-control.js';
import { createAppeals, type Appeals } from './appeals.js';

/**
 * The platform moderation (PRD A-2 to A-5, A-7, A-9, A-10): reports and their
 * queue, spot checks of uploads, locks with their reason, system messages and
 * the audit log.
 *
 * This is platform code: it reads across creators. Every query on creator
 * data still names the creator together with the id (rule 4), and every
 * action of the moderation is written to the audit log in its transaction.
 */

/**
 * A message is reported with its attachment (section 24, F-73 point 11); a
 * comment from under its post (F-46); a topic or an answer of a forum as
 * illegal from the forum (F-95).
 */
export type ContentTargetType =
  | 'page'
  | 'post'
  | 'product'
  | 'message'
  | 'comment'
  | 'forum_topic'
  | 'forum_reply'
  | 'channel_message';
export type LockTargetType = ContentTargetType | 'user';

/** Content of one creator. For a page the id is the creator's id. */
export interface ContentRef {
  readonly type: ContentTargetType;
  readonly creatorId: string;
  readonly id: string;
}

export type LockRef = ContentRef | { readonly type: 'user'; readonly id: string };

/** Why a person reports content (F-49, point 1). */
export type ReportReasonValue = 'illegal' | 'harassment' | 'sexual' | 'fraud' | 'other';

export interface NewReport {
  readonly target: ContentRef;
  readonly kind: 'report' | 'copyright';
  readonly reporterUserId: string;
  /** Set exactly for a report of a person (F-49, point 1). */
  readonly reason?: ReportReasonValue;
  /** Checked by the domain rules before (reportProblems); trimmed. */
  readonly description: string;
  /** Set exactly for copyright (A-5). */
  readonly rightsHolder?: string;
  readonly work?: string;
  readonly now: Date;
  readonly dueAt: Date;
}

export type ReportResult =
  | { readonly status: 'created'; readonly id: string; readonly dueAt: Date }
  /** The content does not exist, is not public, is in the trash or is locked. */
  | { readonly status: 'not_found' }
  /** The person has an open report on this content already. */
  | { readonly status: 'already_open' };

export interface QueueItem {
  readonly id: string;
  readonly kind: 'report' | 'copyright' | 'spot_check';
  readonly status: 'open' | 'locked' | 'dismissed';
  readonly target: ContentRef;
  /** The post's title, the product's name or the page's name; null if gone. */
  readonly targetTitle: string | null;
  readonly creatorSlug: string;
  readonly pageName: string | null;
  /** The reason a person named; null for copyright and spot checks. */
  readonly reason: ReportReasonValue | null;
  readonly description: string | null;
  readonly createdAt: Date;
  readonly dueAt: Date;
  readonly closedAt: Date | null;
}

export interface ReportDetail extends QueueItem {
  readonly reporter: { readonly id: string; readonly email: string } | null;
  readonly rightsHolder: string | null;
  readonly work: string | null;
  /** The upload of a spot check; null once it is removed for good. */
  readonly media: {
    readonly id: string;
    readonly purpose: string;
    readonly status: string;
    readonly contentType: string | null;
    readonly fileName: string;
    readonly deleted: boolean;
  } | null;
  readonly targetState: TargetState;
  readonly closedBy: { readonly id: string; readonly email: string } | null;
  /** Every lock, unlock and dismissal of the content, newest first. */
  readonly history: readonly ActionSummary[];
}

export interface TargetState {
  readonly exists: boolean;
  readonly deleted: boolean;
  readonly lockedAt: Date | null;
  /** The page of the content is locked, or its owner. */
  readonly pageLockedAt: Date | null;
  readonly ownerLockedAt: Date | null;
}

export interface ActionSummary {
  readonly id: string;
  readonly kind: 'lock' | 'unlock' | 'dismiss';
  readonly target: LockRef;
  readonly reason: string;
  readonly actor: { readonly id: string; readonly email: string };
  readonly reportId: string | null;
  readonly createdAt: Date;
}

export interface LockInput {
  readonly target: LockRef;
  /** Sent to the person concerned; checked by the domain rules before. */
  readonly reason: string;
  readonly actorUserId: string;
  /** The report the lock answers, if any; it must be open and name the target. */
  readonly reportId?: string;
  /**
   * With a lock: the appeal it opens (F-49, point 5), by the hash of the key
   * the person concerned gets by e-mail.
   */
  readonly appeal?: { readonly tokenHash: Uint8Array; readonly expiresAt: Date };
  readonly now: Date;
  readonly requestId?: string;
}

export type LockResult =
  | {
      readonly status: 'done';
      readonly actionId: string;
      /** Open reports on the content that the lock closed. */
      readonly closedReports: number;
      /** Sessions a lock of an account ended. */
      readonly endedSessions: number;
      /** Filed appeals against the lock that an unlock granted (F-49). */
      readonly grantedAppeals: number;
    }
  | { readonly status: 'not_found' | 'already' | 'report_mismatch' };

export interface DismissInput {
  readonly reportId: string;
  /** The moderation's note; checked by the domain rules before. */
  readonly reason: string;
  readonly actorUserId: string;
  readonly now: Date;
  readonly requestId?: string;
}

export type DismissResult =
  | { readonly status: 'done'; readonly actionId: string }
  | { readonly status: 'not_found' | 'closed' };

/**
 * A person whose report an action closed, to be told so (F-49, point 6):
 * locked or dismissed, without the moderation's reason.
 */
export interface ReportClosedNotice {
  readonly email: string;
  readonly locale: 'de-CH' | 'en';
  readonly outcome: 'locked' | 'dismissed';
  readonly type: ContentTargetType;
  /** What was reported, as the queue names it; null once it is gone. */
  readonly name: string | null;
}

export interface SpotCheckDraw {
  readonly now: Date;
  /** Uploads made from this time on are candidates (F-49 proposal 8). */
  readonly since: Date;
  readonly size: number;
  readonly dueAt: Date;
  readonly actorUserId: string;
  readonly requestId?: string;
}

/**
 * What the team of a creator learns about locks of its own content. A locked
 * owner has no session, so the lock of the account is told by e-mail only.
 */
export interface LockNotices {
  readonly page: { readonly lockedAt: Date; readonly reason: string } | null;
  readonly posts: readonly LockedItem[];
  readonly products: readonly LockedItem[];
}

/** Who learns of a lock or an unlock, and of what (A-4). */
export interface LockNotice {
  readonly email: string;
  readonly locale: 'de-CH' | 'en';
  /** The page's name, the post's title or the product's name; null for an account. */
  readonly name: string | null;
}

export interface LockedItem {
  readonly id: string;
  readonly title: string;
  readonly lockedAt: Date;
  readonly reason: string;
}

export interface SystemMessageRow {
  readonly id: string;
  readonly textDe: string;
  readonly textEn: string;
  readonly startsAt: Date;
  readonly endsAt: Date | null;
  readonly createdAt: Date;
}

export interface NewSystemMessage {
  readonly textDe: string;
  readonly textEn: string;
  readonly startsAt: Date;
  readonly endsAt: Date | null;
  readonly actorUserId: string;
  readonly requestId?: string;
}

export interface AuditRow {
  readonly id: string;
  readonly occurredAt: Date;
  readonly actor: { readonly userId: string | null; readonly service: string | null };
  readonly actorEmail: string | null;
  readonly action: string;
  readonly targetType: string;
  readonly targetId: string | null;
  readonly creatorId: string | null;
  readonly reason: string;
  readonly metadata: Prisma.JsonValue | null;
}

export interface AuditFilter {
  /** Entries older than this one (the cursor of the page before). */
  readonly before?: { readonly occurredAt: Date; readonly id: string };
  readonly limit: number;
  readonly action?: string;
  readonly creatorId?: string;
  readonly actorUserId?: string;
}

export interface Moderation {
  /** A report of a person or a rights holder (A-3, A-5). */
  report(input: NewReport): Promise<ReportResult>;
  /** Open reports by deadline, or closed ones, newest first. */
  queue(input: {
    readonly status: 'open' | 'closed';
    readonly limit: number;
    readonly offset: number;
  }): Promise<{ readonly items: readonly QueueItem[]; readonly total: number }>;
  reportById(id: string): Promise<ReportDetail | null>;
  /** Draws uploads nobody checked yet into the queue (A-2); the count drawn. */
  drawSpotChecks(input: SpotCheckDraw): Promise<number>;
  lock(input: LockInput): Promise<LockResult>;
  unlock(input: LockInput): Promise<LockResult>;
  dismiss(input: DismissInput): Promise<DismissResult>;
  /** Every lock, unlock and dismissal of one target, newest first. */
  historyOf(target: LockRef, limit: number): Promise<ActionSummary[]>;
  /** Appeals against locks (F-49, point 5). */
  readonly appeals: Appeals;
  /** The people whose reports this lock or dismissal closed (F-49, point 6). */
  closedReportNotices(actionId: string): Promise<ReportClosedNotice[]>;
  lockNotices(creatorId: string): Promise<LockNotices>;
  /**
   * Whom a lock is told, with its reason: the account itself, or the owner
   * of the page the content is on. Null if there is nobody (any more).
   */
  noticeOf(target: LockRef): Promise<LockNotice | null>;
  /** Whether content exists for this creator, for a lock or a view. */
  stateOf(target: LockRef): Promise<TargetState>;
  /**
   * Whether the moderation has a reason to look at content: a report on it
   * or an action of the moderation, open or closed; or, for a page, its
   * posts and products, an open review before the first payout or a hold
   * of its payouts (F-75, points 1 and 2).
   */
  underReview(target: ContentRef): Promise<boolean>;
  /** Whether an upload was drawn for a spot check. */
  drawnForCheck(creatorId: string, mediaId: string): Promise<boolean>;

  readonly systemMessages: {
    /** Messages shown now (started, not ended), oldest start first. */
    active(now: Date): Promise<SystemMessageRow[]>;
    /** All that are shown now or later, and the last ended ones. */
    list(now: Date, limit: number): Promise<SystemMessageRow[]>;
    create(message: NewSystemMessage): Promise<SystemMessageRow>;
    /**
     * Ends a message now; one that has not started yet is removed. False if
     * there is none or it ended already.
     */
    end(input: {
      readonly id: string;
      readonly now: Date;
      readonly actorUserId: string;
      readonly requestId?: string;
    }): Promise<boolean>;
  };

  /** The audit log, newest first (A-10). */
  auditLog(filter: AuditFilter): Promise<AuditRow[]>;
}

type Tx = Prisma.TransactionClient;

const ACTOR = { select: { id: true, email: true } } as const;

export function createModeration(client: PrismaClient): Moderation {
  async function contentState(db: Tx | PrismaClient, target: ContentRef): Promise<TargetState> {
    // The owner is read for the lock of the account only; who acts for the
    // creator is decided by the access check alone.
    const creator = await db.creator.findUnique({
      where: { id: target.creatorId },
      select: {
        lockedAt: true,
        members: { where: { role: 'owner' }, select: { user: { select: { lockedAt: true } } } },
      },
    });
    if (creator === null) {
      return {
        exists: false,
        deleted: false,
        lockedAt: null,
        pageLockedAt: null,
        ownerLockedAt: null,
      };
    }
    const ownerLockedAt = creator.members[0]?.user.lockedAt ?? null;
    const around = { pageLockedAt: creator.lockedAt, ownerLockedAt };
    switch (target.type) {
      case 'page':
        return target.id === target.creatorId
          ? { exists: true, deleted: false, lockedAt: creator.lockedAt, ...around }
          : { exists: false, deleted: false, lockedAt: null, ...around };
      case 'post': {
        const post = await db.post.findUnique({
          where: { creatorId_id: { creatorId: target.creatorId, id: target.id } },
          select: { deletedAt: true, lockedAt: true },
        });
        return post === null
          ? { exists: false, deleted: false, lockedAt: null, ...around }
          : { exists: true, deleted: post.deletedAt !== null, lockedAt: post.lockedAt, ...around };
      }
      case 'product': {
        const product = await db.product.findUnique({
          where: { creatorId_id: { creatorId: target.creatorId, id: target.id } },
          select: { deletedAt: true, lockedAt: true },
        });
        return product === null
          ? { exists: false, deleted: false, lockedAt: null, ...around }
          : {
              exists: true,
              deleted: product.deletedAt !== null,
              lockedAt: product.lockedAt,
              ...around,
            };
      }
      case 'message': {
        const message = await db.message.findUnique({
          where: { id_creatorId: { id: target.id, creatorId: target.creatorId } },
          select: { lockedAt: true },
        });
        return message === null
          ? { exists: false, deleted: false, lockedAt: null, ...around }
          : { exists: true, deleted: false, lockedAt: message.lockedAt, ...around };
      }
      case 'comment': {
        // A comment goes with its post: in the trash or locked, so is the comment.
        const comment = await db.postComment.findUnique({
          where: { creatorId_id: { creatorId: target.creatorId, id: target.id } },
          select: {
            removedAt: true,
            lockedAt: true,
            post: { select: { deletedAt: true, lockedAt: true } },
          },
        });
        return comment === null
          ? { exists: false, deleted: false, lockedAt: null, ...around }
          : {
              exists: true,
              deleted: comment.removedAt !== null || comment.post.deletedAt !== null,
              lockedAt: comment.lockedAt,
              ...around,
            };
      }
      case 'forum_topic': {
        const topic = await db.forumTopic.findUnique({
          where: { creatorId_id: { creatorId: target.creatorId, id: target.id } },
          select: { removedAt: true, lockedAt: true },
        });
        return topic === null
          ? { exists: false, deleted: false, lockedAt: null, ...around }
          : {
              exists: true,
              deleted: topic.removedAt !== null,
              lockedAt: topic.lockedAt,
              ...around,
            };
      }
      case 'forum_reply': {
        // An answer goes with its topic: deleted or locked, so is the answer.
        const reply = await db.forumReply.findUnique({
          where: { creatorId_id: { creatorId: target.creatorId, id: target.id } },
          select: {
            removedAt: true,
            lockedAt: true,
            topic: { select: { removedAt: true } },
          },
        });
        return reply === null
          ? { exists: false, deleted: false, lockedAt: null, ...around }
          : {
              exists: true,
              deleted: reply.removedAt !== null || reply.topic.removedAt !== null,
              lockedAt: reply.lockedAt,
              ...around,
            };
      }
      case 'channel_message': {
        const message = await db.chatMessage.findUnique({
          where: { creatorId_id: { creatorId: target.creatorId, id: target.id } },
          select: { removedAt: true, lockedAt: true },
        });
        return message === null
          ? { exists: false, deleted: false, lockedAt: null, ...around }
          : {
              exists: true,
              deleted: message.removedAt !== null,
              lockedAt: message.lockedAt,
              ...around,
            };
      }
    }
  }

  async function stateOf(db: Tx | PrismaClient, target: LockRef): Promise<TargetState> {
    if (target.type !== 'user') return contentState(db, target);
    const user = await db.user.findUnique({ where: { id: target.id }, select: { lockedAt: true } });
    return user === null
      ? { exists: false, deleted: false, lockedAt: null, pageLockedAt: null, ownerLockedAt: null }
      : {
          exists: true,
          deleted: false,
          lockedAt: user.lockedAt,
          pageLockedAt: null,
          ownerLockedAt: null,
        };
  }

  /**
   * Content a person can see and so report: public, not in the trash, not
   * locked. A message is seen in its conversation, whether the page is
   * online or not; who may report it, the access check decides.
   */
  async function reportable(tx: Tx, target: ContentRef): Promise<boolean> {
    if (target.type !== 'message') {
      const page = await tx.page.findUnique({
        where: { creatorId: target.creatorId },
        select: { publishedAt: true },
      });
      if (page === null || page.publishedAt === null) return false;
    }
    const state = await contentState(tx, target);
    if (state.pageLockedAt !== null || state.ownerLockedAt !== null) return false;
    if (!state.exists || state.deleted || state.lockedAt !== null) return false;
    if (target.type === 'comment') {
      // Seen under its post: only while the post is published and not locked.
      const comment = await tx.postComment.findUnique({
        where: { creatorId_id: { creatorId: target.creatorId, id: target.id } },
        select: { post: { select: { status: true, lockedAt: true } } },
      });
      return comment?.post.status === 'published' && comment.post.lockedAt === null;
    }
    if (target.type === 'forum_reply') {
      // Seen in its topic: only while the topic is not locked.
      const reply = await tx.forumReply.findUnique({
        where: { creatorId_id: { creatorId: target.creatorId, id: target.id } },
        select: { topic: { select: { lockedAt: true } } },
      });
      return reply?.topic.lockedAt === null;
    }
    if (target.type !== 'post') return true;
    const post = await tx.post.findUnique({
      where: { creatorId_id: { creatorId: target.creatorId, id: target.id } },
      select: { status: true },
    });
    return post?.status === 'published';
  }

  async function titlesOf(
    items: readonly { creatorId: string; targetType: ContentTargetType; targetId: string }[],
  ): Promise<{
    title: (item: (typeof items)[number]) => string | null;
    pages: Map<string, { slug: string; name: string | null }>;
  }> {
    const creatorIds = [...new Set(items.map((item) => item.creatorId))];
    const postKeys = items.filter((item) => item.targetType === 'post');
    const productKeys = items.filter((item) => item.targetType === 'product');
    const messageKeys = items.filter((item) => item.targetType === 'message');
    const commentKeys = items.filter((item) => item.targetType === 'comment');
    const topicKeys = items.filter((item) => item.targetType === 'forum_topic');
    const replyKeys = items.filter((item) => item.targetType === 'forum_reply');
    const chatKeys = items.filter((item) => item.targetType === 'channel_message');
    const [creators, posts, products, messages, comments, topics, replies, chats] =
      await Promise.all([
        client.creator.findMany({
          where: { id: { in: creatorIds } },
          select: { id: true, slug: true, page: { select: { name: true } } },
        }),
        postKeys.length === 0
          ? []
          : client.post.findMany({
              where: {
                OR: postKeys.map((key) => ({ creatorId: key.creatorId, id: key.targetId })),
              },
              select: { creatorId: true, id: true, title: true },
            }),
        productKeys.length === 0
          ? []
          : client.product.findMany({
              where: {
                OR: productKeys.map((key) => ({ creatorId: key.creatorId, id: key.targetId })),
              },
              select: { creatorId: true, id: true, name: true },
            }),
        messageKeys.length === 0
          ? []
          : client.message.findMany({
              where: {
                OR: messageKeys.map((key) => ({ creatorId: key.creatorId, id: key.targetId })),
              },
              select: { creatorId: true, id: true, body: true },
            }),
        commentKeys.length === 0
          ? []
          : client.postComment.findMany({
              where: {
                OR: commentKeys.map((key) => ({ creatorId: key.creatorId, id: key.targetId })),
              },
              select: { creatorId: true, id: true, body: true },
            }),
        topicKeys.length === 0
          ? []
          : client.forumTopic.findMany({
              where: {
                OR: topicKeys.map((key) => ({ creatorId: key.creatorId, id: key.targetId })),
              },
              select: { creatorId: true, id: true, title: true },
            }),
        replyKeys.length === 0
          ? []
          : client.forumReply.findMany({
              where: {
                OR: replyKeys.map((key) => ({ creatorId: key.creatorId, id: key.targetId })),
              },
              select: { creatorId: true, id: true, body: true },
            }),
        chatKeys.length === 0
          ? []
          : client.chatMessage.findMany({
              where: {
                OR: chatKeys.map((key) => ({ creatorId: key.creatorId, id: key.targetId })),
              },
              select: { creatorId: true, id: true, body: true },
            }),
      ]);
    const pages = new Map(
      creators.map((creator) => [
        creator.id,
        { slug: creator.slug, name: creator.page?.name ?? null },
      ]),
    );
    const postTitles = new Map(posts.map((post) => [`${post.creatorId}/${post.id}`, post.title]));
    const productNames = new Map(
      products.map((product) => [`${product.creatorId}/${product.id}`, product.name]),
    );
    // A message or a comment has no title: the start of its text stands for it.
    const messageStarts = new Map(
      messages.map((message) => [
        `${message.creatorId}/${message.id}`,
        message.body === null ? null : excerpt(message.body),
      ]),
    );
    const commentStarts = new Map(
      comments.map((comment) => [
        `${comment.creatorId}/${comment.id}`,
        comment.body === null ? null : excerpt(comment.body),
      ]),
    );
    const topicTitles = new Map(
      topics.map((topic) => [`${topic.creatorId}/${topic.id}`, topic.title]),
    );
    const replyStarts = new Map(
      replies.map((reply) => [
        `${reply.creatorId}/${reply.id}`,
        reply.body === null ? null : excerpt(reply.body),
      ]),
    );
    const chatStarts = new Map(
      chats.map((chat) => [
        `${chat.creatorId}/${chat.id}`,
        chat.body === null ? null : excerpt(chat.body),
      ]),
    );
    return {
      pages,
      title(item) {
        const key = `${item.creatorId}/${item.targetId}`;
        switch (item.targetType) {
          case 'page':
            return pages.get(item.creatorId)?.name ?? null;
          case 'post':
            return postTitles.get(key) ?? null;
          case 'product':
            return productNames.get(key) ?? null;
          case 'message':
            return messageStarts.get(key) ?? null;
          case 'comment':
            return commentStarts.get(key) ?? null;
          case 'forum_topic':
            return topicTitles.get(key) ?? null;
          case 'forum_reply':
            return replyStarts.get(key) ?? null;
          case 'channel_message':
            return chatStarts.get(key) ?? null;
        }
      },
    };
  }

  const REPORT_FIELDS = {
    id: true,
    kind: true,
    status: true,
    creatorId: true,
    targetType: true,
    targetId: true,
    reason: true,
    description: true,
    createdAt: true,
    dueAt: true,
    closedAt: true,
  } as const;

  type ReportRow = Prisma.ReportGetPayload<{ select: typeof REPORT_FIELDS }>;

  async function toQueueItems(rows: readonly ReportRow[]): Promise<QueueItem[]> {
    const content = rows.map((row) => ({
      creatorId: row.creatorId,
      // A report names content, never an account (reports_target_is_content).
      targetType: row.targetType as ContentTargetType,
      targetId: row.targetId,
    }));
    const { title, pages } = await titlesOf(content);
    return rows.map((row, index) => {
      const ref = content[index] as (typeof content)[number];
      const page = pages.get(row.creatorId);
      return {
        id: row.id,
        kind: row.kind,
        status: row.status,
        target: { type: ref.targetType, creatorId: row.creatorId, id: row.targetId },
        targetTitle: title(ref),
        creatorSlug: page?.slug ?? '',
        pageName: page?.name ?? null,
        reason: row.reason,
        description: row.description,
        createdAt: row.createdAt,
        dueAt: row.dueAt,
        closedAt: row.closedAt,
      };
    });
  }

  async function history(target: LockRef, limit: number): Promise<ActionSummary[]> {
    const rows = await client.moderationAction.findMany({
      where:
        target.type === 'user'
          ? { targetType: 'user', targetId: target.id }
          : { creatorId: target.creatorId, targetType: target.type, targetId: target.id },
      select: {
        id: true,
        kind: true,
        targetType: true,
        targetId: true,
        creatorId: true,
        reason: true,
        reportId: true,
        createdAt: true,
        actor: ACTOR,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(toActionSummary);
  }

  /** Writes the action and the lock column in one transaction (A-4). */
  async function changeLock(kind: 'lock' | 'unlock', input: LockInput): Promise<LockResult> {
    const { target, reason, actorUserId, reportId, appeal, now, requestId } = input;
    try {
      return await client.$transaction(async (tx) => {
        const state = await stateOf(tx, target);
        if (!state.exists) return { status: 'not_found' } as const;
        if ((kind === 'lock') === (state.lockedAt !== null)) return { status: 'already' } as const;
        if (reportId !== undefined) {
          const report = await tx.report.findUnique({
            where: { id: reportId },
            select: { status: true, creatorId: true, targetType: true, targetId: true },
          });
          if (
            report === null ||
            report.status !== 'open' ||
            target.type === 'user' ||
            report.creatorId !== target.creatorId ||
            report.targetType !== target.type ||
            report.targetId !== target.id
          ) {
            return { status: 'report_mismatch' } as const;
          }
        }
        const creatorId = target.type === 'user' ? null : target.creatorId;
        const action = await tx.moderationAction.create({
          data: {
            kind,
            targetType: target.type,
            targetId: target.id,
            creatorId,
            reason,
            actorUserId,
            reportId: reportId ?? null,
          },
          select: { id: true },
        });
        if (kind === 'lock' && appeal !== undefined) {
          await tx.moderationAppeal.create({
            data: {
              actionId: action.id,
              tokenHash: Uint8Array.from(appeal.tokenHash),
              createdAt: now,
              expiresAt: appeal.expiresAt,
            },
          });
        }
        // An unlock grants the appeals filed against the target's locks.
        const grantedAppeals =
          kind === 'unlock'
            ? (
                await tx.moderationAppeal.updateMany({
                  where: {
                    filedAt: { not: null },
                    decidedAt: null,
                    action:
                      target.type === 'user'
                        ? { kind: 'lock', targetType: 'user', targetId: target.id }
                        : {
                            kind: 'lock',
                            creatorId: target.creatorId,
                            targetType: target.type,
                            targetId: target.id,
                          },
                  },
                  data: {
                    outcome: 'granted',
                    decidedAt: now,
                    decidedBy: actorUserId,
                    decisionReason: reason,
                  },
                })
              ).count
            : 0;
        const lockedAt = kind === 'lock' ? now : null;
        let endedSessions = 0;
        switch (target.type) {
          case 'user':
            await tx.user.update({ where: { id: target.id }, data: { lockedAt } });
            if (kind === 'lock') endedSessions = await revokeAllSessions(tx, target.id, now);
            break;
          case 'page':
            await tx.creator.update({ where: { id: target.creatorId }, data: { lockedAt } });
            break;
          case 'post':
            await tx.post.update({
              where: { creatorId_id: { creatorId: target.creatorId, id: target.id } },
              data: { lockedAt },
            });
            break;
          case 'product':
            await tx.product.update({
              where: { creatorId_id: { creatorId: target.creatorId, id: target.id } },
              data: { lockedAt },
            });
            break;
          case 'message':
            await tx.message.update({
              where: { id_creatorId: { id: target.id, creatorId: target.creatorId } },
              data: { lockedAt },
            });
            break;
          case 'comment':
            // A locked comment is held no longer (F-46).
            await tx.postComment.update({
              where: { creatorId_id: { creatorId: target.creatorId, id: target.id } },
              data: kind === 'lock' ? { lockedAt, pinnedAt: null } : { lockedAt },
            });
            break;
          case 'forum_topic':
            // A locked topic is pinned no longer (F-95).
            await tx.forumTopic.update({
              where: { creatorId_id: { creatorId: target.creatorId, id: target.id } },
              data: kind === 'lock' ? { lockedAt, pinnedAt: null } : { lockedAt },
            });
            break;
          case 'forum_reply':
            // A locked answer answers its topic no longer (F-95); an unlock
            // leaves the choice to be made again.
            if (kind === 'lock') {
              await tx.forumTopic.updateMany({
                where: { creatorId: target.creatorId, answerReplyId: target.id },
                data: { answerReplyId: null },
              });
            }
            await tx.forumReply.update({
              where: { creatorId_id: { creatorId: target.creatorId, id: target.id } },
              data: { lockedAt },
            });
            break;
          case 'channel_message':
            // Its place stays for the answers of its thread (F-98 point 4).
            await tx.chatMessage.update({
              where: { creatorId_id: { creatorId: target.creatorId, id: target.id } },
              data: { lockedAt },
            });
            break;
        }
        // A lock answers every open report on the content at once.
        const closedReports =
          kind === 'lock' && target.type !== 'user'
            ? (
                await tx.report.updateMany({
                  where: {
                    creatorId: target.creatorId,
                    targetType: target.type,
                    targetId: target.id,
                    status: 'open',
                  },
                  data: {
                    status: 'locked',
                    closedAt: now,
                    closedByUserId: actorUserId,
                    closedByActionId: action.id,
                  },
                })
              ).count
            : 0;
        await writeAudit(tx, {
          actor: { kind: 'user', userId: actorUserId },
          action: `moderation.${kind}`,
          target: { type: target.type, id: target.id },
          ...(creatorId === null ? {} : { creatorId }),
          reason,
          ...(requestId === undefined ? {} : { requestId }),
          metadata: {
            actionId: action.id,
            reportId: reportId ?? null,
            closedReports,
            endedSessions,
            ...(kind === 'lock' ? { appeal: appeal !== undefined } : { grantedAppeals }),
          },
        });
        return {
          status: 'done',
          actionId: action.id,
          closedReports,
          endedSessions,
          grantedAppeals,
        } as const;
      });
    } catch (error) {
      throw translateDbError(error);
    }
  }

  const appeals = createAppeals(client, {
    titlesOf,
    stateOf: (target) => stateOf(client, target),
    unlock: (input) => changeLock('unlock', input),
  });

  return {
    appeals,

    async report(input) {
      const { target, kind, reporterUserId, description, now, dueAt } = input;
      try {
        return await client.$transaction(async (tx) => {
          if (!(await reportable(tx, target))) return { status: 'not_found' } as const;
          const row = await tx.report.create({
            data: {
              creatorId: target.creatorId,
              targetType: target.type,
              targetId: target.id,
              kind,
              reporterUserId,
              reason: kind === 'report' ? (input.reason ?? null) : null,
              description,
              rightsHolder: kind === 'copyright' ? (input.rightsHolder ?? null) : null,
              work: kind === 'copyright' ? (input.work ?? null) : null,
              createdAt: now,
              dueAt,
            },
            select: { id: true, dueAt: true },
          });
          return { status: 'created', id: row.id, dueAt: row.dueAt } as const;
        });
      } catch (error) {
        if (isUniqueViolation(error, 'reports_one_open_per_reporter')) {
          return { status: 'already_open' } as const;
        }
        throw translateDbError(error);
      }
    },

    async queue({ status, limit, offset }) {
      const where: Prisma.ReportWhereInput =
        status === 'open' ? { status: 'open' } : { status: { not: 'open' } };
      const [rows, total] = await Promise.all([
        client.report.findMany({
          where,
          select: REPORT_FIELDS,
          orderBy:
            status === 'open'
              ? [{ dueAt: 'asc' }, { id: 'asc' }]
              : [{ closedAt: 'desc' }, { id: 'desc' }],
          take: limit,
          skip: offset,
        }),
        client.report.count({ where }),
      ]);
      return { items: await toQueueItems(rows), total };
    },

    async reportById(id) {
      const row = await client.report.findUnique({
        where: { id },
        select: {
          ...REPORT_FIELDS,
          rightsHolder: true,
          work: true,
          reporter: ACTOR,
          closedBy: ACTOR,
          media: {
            select: {
              id: true,
              purpose: true,
              status: true,
              contentType: true,
              fileName: true,
              deletedAt: true,
            },
          },
        },
      });
      if (row === null) return null;
      const [item] = await toQueueItems([row]);
      const target = (item as QueueItem).target;
      const [targetState, actions] = await Promise.all([
        contentState(client, target),
        history(target, 50),
      ]);
      return {
        ...(item as QueueItem),
        reporter: row.reporter,
        rightsHolder: row.rightsHolder,
        work: row.work,
        media:
          row.media === null
            ? null
            : {
                id: row.media.id,
                purpose: row.media.purpose,
                status: row.media.status,
                contentType: row.media.contentType,
                fileName: row.media.fileName,
                deleted: row.media.deletedAt !== null,
              },
        targetState,
        closedBy: row.closedBy,
        history: actions,
      };
    },

    async drawSpotChecks({ now, since, size, dueAt, actorUserId, requestId }) {
      if (!Number.isInteger(size) || size < 1) throw new RangeError(`Invalid sample size: ${size}`);
      try {
        return await client.$transaction(async (tx) => {
          // Ready uploads of the period that nobody drew yet, each with the
          // content that shows it; drawn at random by Postgres.
          const drawn = await tx.$queryRaw<
            {
              media_id: string;
              creator_id: string;
              target_type: ContentTargetType;
              target_id: string;
            }[]
          >`
            SELECT m."id" AS media_id, m."creator_id" AS creator_id,
                   t."target_type"::text AS target_type, t."target_id" AS target_id
              FROM "media" m
              JOIN LATERAL (
                SELECT 'post' AS target_type, pm."post_id" AS target_id
                  FROM "post_media" pm
                  JOIN "posts" p ON p."creator_id" = pm."creator_id" AND p."id" = pm."post_id"
                 WHERE pm."creator_id" = m."creator_id" AND pm."media_id" = m."id"
                   AND p."deleted_at" IS NULL AND p."locked_at" IS NULL
                UNION ALL
                SELECT 'product', pf."product_id"
                  FROM "product_files" pf
                  JOIN "products" pr ON pr."creator_id" = pf."creator_id" AND pr."id" = pf."product_id"
                 WHERE pf."creator_id" = m."creator_id" AND pf."media_id" = m."id"
                   AND pr."deleted_at" IS NULL AND pr."locked_at" IS NULL
                UNION ALL
                SELECT 'page', pg."creator_id"
                  FROM "pages" pg
                  JOIN "creators" c ON c."id" = pg."creator_id"
                 WHERE pg."creator_id" = m."creator_id"
                   AND (pg."avatar_id" = m."id" OR pg."cover_id" = m."id")
                   AND c."locked_at" IS NULL
                LIMIT 1
              ) t ON true
             WHERE m."status" = 'ready' AND m."deleted_at" IS NULL
               AND m."created_at" >= ${since} AND m."created_at" <= ${now}
               AND NOT EXISTS (
                 SELECT 1 FROM "reports" r WHERE r."media_id" = m."id" AND r."kind" = 'spot_check'
               )
             ORDER BY random()
             LIMIT ${size}`;
          const created = await tx.report.createMany({
            data: drawn.map((row) => ({
              creatorId: row.creator_id,
              targetType: row.target_type,
              targetId: row.target_id,
              kind: 'spot_check' as const,
              mediaId: row.media_id,
              createdAt: now,
              dueAt,
            })),
            // A draw at the same time may have taken an upload already.
            skipDuplicates: true,
          });
          await writeAudit(tx, {
            actor: { kind: 'user', userId: actorUserId },
            action: 'moderation.spot_check_drawn',
            target: { type: 'report' },
            reason: 'Stichprobe von Uploads (A-2)',
            ...(requestId === undefined ? {} : { requestId }),
            metadata: {
              since: since.toISOString(),
              size,
              drawn: created.count,
              unscoped: true,
            },
          });
          return created.count;
        });
      } catch (error) {
        throw translateDbError(error);
      }
    },

    lock: (input) => changeLock('lock', input),
    unlock: (input) => changeLock('unlock', input),

    async dismiss({ reportId, reason, actorUserId, now, requestId }) {
      try {
        return await client.$transaction(async (tx) => {
          const report = await tx.report.findUnique({
            where: { id: reportId },
            select: { status: true, creatorId: true, targetType: true, targetId: true },
          });
          if (report === null) return { status: 'not_found' } as const;
          if (report.status !== 'open') return { status: 'closed' } as const;
          const action = await tx.moderationAction.create({
            data: {
              kind: 'dismiss',
              targetType: report.targetType,
              targetId: report.targetId,
              creatorId: report.creatorId,
              reason,
              actorUserId,
              reportId,
            },
            select: { id: true },
          });
          // Only an open report closes; a lock at the same time wins.
          const closed = await tx.report.updateMany({
            where: { id: reportId, status: 'open' },
            data: {
              status: 'dismissed',
              closedAt: now,
              closedByUserId: actorUserId,
              closedByActionId: action.id,
            },
          });
          if (closed.count === 0) throw new ConcurrentCloseError();
          await writeAudit(tx, {
            actor: { kind: 'user', userId: actorUserId },
            action: 'moderation.dismiss',
            target: { type: 'report', id: reportId },
            creatorId: report.creatorId,
            reason,
            ...(requestId === undefined ? {} : { requestId }),
            metadata: {
              actionId: action.id,
              content: { type: report.targetType, id: report.targetId },
            },
          });
          return { status: 'done', actionId: action.id } as const;
        });
      } catch (error) {
        if (error instanceof ConcurrentCloseError) return { status: 'closed' } as const;
        throw translateDbError(error);
      }
    },

    historyOf: history,

    async closedReportNotices(actionId) {
      const rows = await client.report.findMany({
        where: { closedByActionId: actionId, reporterUserId: { not: null } },
        select: {
          creatorId: true,
          targetType: true,
          targetId: true,
          status: true,
          reporter: { select: { email: true, locale: true, anonymizedAt: true } },
        },
        orderBy: { id: 'asc' },
      });
      const content = rows.map((row) => ({
        creatorId: row.creatorId,
        targetType: row.targetType as ContentTargetType,
        targetId: row.targetId,
      }));
      const { title } = await titlesOf(content);
      const notices: ReportClosedNotice[] = [];
      rows.forEach((row, index) => {
        // A deleted account (F-15) receives nothing.
        if (row.reporter === null || row.reporter.anonymizedAt !== null) return;
        const ref = content[index] as (typeof content)[number];
        notices.push({
          email: row.reporter.email,
          locale: row.reporter.locale === 'en' ? 'en' : 'de-CH',
          outcome: row.status === 'locked' ? 'locked' : 'dismissed',
          type: ref.targetType,
          name: title(ref),
        });
      });
      return notices;
    },

    async lockNotices(creatorId) {
      const [creator, posts, products] = await Promise.all([
        client.creator.findUnique({ where: { id: creatorId }, select: { lockedAt: true } }),
        client.post.findMany({
          where: { creatorId, lockedAt: { not: null } },
          select: { id: true, title: true, lockedAt: true },
          orderBy: [{ lockedAt: 'desc' }, { id: 'desc' }],
        }),
        client.product.findMany({
          where: { creatorId, lockedAt: { not: null } },
          select: { id: true, name: true, lockedAt: true },
          orderBy: [{ lockedAt: 'desc' }, { id: 'desc' }],
        }),
      ]);
      if (creator === null) return { page: null, posts: [], products: [] };
      const reasons = await lastLockReasons(client, [
        ...(creator.lockedAt === null ? [] : [{ type: 'page' as const, id: creatorId, creatorId }]),
        ...posts.map((post) => ({ type: 'post' as const, id: post.id, creatorId })),
        ...products.map((product) => ({ type: 'product' as const, id: product.id, creatorId })),
      ]);
      // Every lock has its action, written in the same transaction (AE019).
      const reasonOf = (type: ContentTargetType, id: string) => reasons.get(`${type}/${id}`) ?? '';
      return {
        page:
          creator.lockedAt === null
            ? null
            : { lockedAt: creator.lockedAt, reason: reasonOf('page', creatorId) },
        posts: posts.map((post) => ({
          id: post.id,
          title: post.title,
          lockedAt: post.lockedAt as Date,
          reason: reasonOf('post', post.id),
        })),
        products: products.map((product) => ({
          id: product.id,
          title: product.name,
          lockedAt: product.lockedAt as Date,
          reason: reasonOf('product', product.id),
        })),
      };
    },

    stateOf: (target) => stateOf(client, target),

    async noticeOf(target) {
      // A deleted account (F-15) has only a placeholder that receives nothing.
      const toNotice = (
        user: { email: string; locale: string; anonymizedAt: Date | null } | undefined,
        name: string | null,
      ): LockNotice | null =>
        user === undefined || user.anonymizedAt !== null
          ? null
          : { email: user.email, locale: user.locale === 'en' ? 'en' : 'de-CH', name };
      if (target.type === 'user') {
        const user = await client.user.findUnique({
          where: { id: target.id },
          select: { email: true, locale: true, anonymizedAt: true },
        });
        return toNotice(user ?? undefined, null);
      }
      // A comment is told to the person who wrote it (F-46), as a message.
      if (target.type === 'comment') {
        const [comment, { title }] = await Promise.all([
          client.postComment.findUnique({
            where: { creatorId_id: { creatorId: target.creatorId, id: target.id } },
            select: { author: { select: { email: true, locale: true, anonymizedAt: true } } },
          }),
          titlesOf([{ creatorId: target.creatorId, targetType: 'comment', targetId: target.id }]),
        ]);
        const name = title({
          creatorId: target.creatorId,
          targetType: 'comment',
          targetId: target.id,
        });
        return toNotice(comment?.author, name);
      }
      // A topic or an answer of a forum (F-95) and a channel message (F-98)
      // are told to the person who wrote them.
      if (
        target.type === 'forum_topic' ||
        target.type === 'forum_reply' ||
        target.type === 'channel_message'
      ) {
        const author = { select: { email: true, locale: true, anonymizedAt: true } } as const;
        const where = { creatorId_id: { creatorId: target.creatorId, id: target.id } };
        const [written, { title }] = await Promise.all([
          target.type === 'forum_topic'
            ? client.forumTopic.findUnique({ where, select: { author } })
            : target.type === 'forum_reply'
              ? client.forumReply.findUnique({ where, select: { author } })
              : client.chatMessage.findUnique({ where, select: { author } }),
          titlesOf([{ creatorId: target.creatorId, targetType: target.type, targetId: target.id }]),
        ]);
        const name = title({
          creatorId: target.creatorId,
          targetType: target.type,
          targetId: target.id,
        });
        return toNotice(written?.author, name);
      }
      // A message is told to the person who wrote it: a fan, or someone of
      // the creator's team (F-73 point 11).
      if (target.type === 'message') {
        const [message, { title }] = await Promise.all([
          client.message.findUnique({
            where: { id_creatorId: { id: target.id, creatorId: target.creatorId } },
            select: { sender: { select: { email: true, locale: true, anonymizedAt: true } } },
          }),
          titlesOf([{ creatorId: target.creatorId, targetType: 'message', targetId: target.id }]),
        ]);
        const name = title({
          creatorId: target.creatorId,
          targetType: 'message',
          targetId: target.id,
        });
        return toNotice(message?.sender, name);
      }
      // The owner is read to tell them; who acts for the creator is decided
      // by the access check alone.
      const [creator, { title }] = await Promise.all([
        client.creator.findUnique({
          where: { id: target.creatorId },
          select: {
            members: {
              where: { role: 'owner' },
              orderBy: { createdAt: 'asc' },
              take: 1,
              select: { user: { select: { email: true, locale: true, anonymizedAt: true } } },
            },
          },
        }),
        titlesOf([{ creatorId: target.creatorId, targetType: target.type, targetId: target.id }]),
      ]);
      const name = title({
        creatorId: target.creatorId,
        targetType: target.type,
        targetId: target.id,
      });
      return toNotice(creator?.members[0]?.user, name);
    },

    async underReview(target) {
      const where = { creatorId: target.creatorId, targetType: target.type, targetId: target.id };
      const [reports, actions, payouts] = await Promise.all([
        client.report.count({ where }),
        client.moderationAction.count({ where }),
        // A message, a comment or what is written in a forum or a channel is
        // opened with a report on it only (F-73 point 11).
        target.type === 'message' ||
        target.type === 'comment' ||
        target.type === 'forum_topic' ||
        target.type === 'forum_reply' ||
        target.type === 'channel_message'
          ? Promise.resolve(false)
          : payoutDecisionOpen(client, target.creatorId),
      ]);
      return reports + actions > 0 || payouts;
    },

    async drawnForCheck(creatorId, mediaId) {
      const found = await client.report.findFirst({
        where: { creatorId, mediaId, kind: 'spot_check' },
        select: { id: true },
      });
      return found !== null;
    },

    systemMessages: {
      async active(now) {
        return client.systemMessage.findMany({
          where: { startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
          select: SYSTEM_MESSAGE_FIELDS,
          orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
        });
      },

      async list(now, limit) {
        const [current, ended] = await Promise.all([
          client.systemMessage.findMany({
            where: { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
            select: SYSTEM_MESSAGE_FIELDS,
            orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
          }),
          client.systemMessage.findMany({
            where: { endsAt: { lte: now } },
            select: SYSTEM_MESSAGE_FIELDS,
            orderBy: [{ endsAt: 'desc' }, { id: 'desc' }],
            take: limit,
          }),
        ]);
        return [...current, ...ended];
      },

      async create(message) {
        try {
          return await client.$transaction(async (tx) => {
            const row = await tx.systemMessage.create({
              data: {
                textDe: message.textDe,
                textEn: message.textEn,
                startsAt: message.startsAt,
                endsAt: message.endsAt,
                createdByUserId: message.actorUserId,
              },
              select: SYSTEM_MESSAGE_FIELDS,
            });
            await writeAudit(tx, {
              actor: { kind: 'user', userId: message.actorUserId },
              action: 'system_message.create',
              target: { type: 'system_message', id: row.id },
              reason: 'Systemmeldung (A-9)',
              ...(message.requestId === undefined ? {} : { requestId: message.requestId }),
              metadata: {
                textDe: row.textDe,
                textEn: row.textEn,
                startsAt: row.startsAt.toISOString(),
                endsAt: row.endsAt?.toISOString() ?? null,
              },
            });
            return row;
          });
        } catch (error) {
          throw translateDbError(error);
        }
      },

      async end({ id, now, actorUserId, requestId }) {
        return client.$transaction(async (tx) => {
          const row = await tx.systemMessage.findUnique({
            where: { id },
            select: SYSTEM_MESSAGE_FIELDS,
          });
          if (row === null || (row.endsAt !== null && row.endsAt <= now)) return false;
          const started = row.startsAt < now;
          if (started) {
            await tx.systemMessage.update({ where: { id }, data: { endsAt: now } });
          } else {
            // Never shown: nothing to keep but the audit entry.
            await tx.systemMessage.delete({ where: { id } });
          }
          await writeAudit(tx, {
            actor: { kind: 'user', userId: actorUserId },
            action: started ? 'system_message.end' : 'system_message.withdraw',
            target: { type: 'system_message', id },
            reason: 'Systemmeldung (A-9)',
            ...(requestId === undefined ? {} : { requestId }),
            metadata: {
              textDe: row.textDe,
              textEn: row.textEn,
              startsAt: row.startsAt.toISOString(),
              endsAt: started ? now.toISOString() : null,
            },
          });
          return true;
        });
      },
    },

    async auditLog({ before, limit, action, creatorId, actorUserId }) {
      const rows = await client.auditLog.findMany({
        where: {
          ...(action === undefined ? {} : { action }),
          ...(creatorId === undefined ? {} : { creatorId }),
          ...(actorUserId === undefined ? {} : { actorUserId }),
          ...(before === undefined
            ? {}
            : {
                OR: [
                  { occurredAt: { lt: before.occurredAt } },
                  { occurredAt: before.occurredAt, id: { lt: before.id } },
                ],
              }),
        },
        select: {
          id: true,
          occurredAt: true,
          actorUserId: true,
          actorService: true,
          action: true,
          targetType: true,
          targetId: true,
          creatorId: true,
          reason: true,
          metadata: true,
          actorUser: { select: { email: true } },
        },
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        take: limit,
      });
      return rows.map((row) => ({
        id: row.id,
        occurredAt: row.occurredAt,
        actor: { userId: row.actorUserId, service: row.actorService },
        actorEmail: row.actorUser?.email ?? null,
        action: row.action,
        targetType: row.targetType,
        targetId: row.targetId,
        creatorId: row.creatorId,
        reason: row.reason,
        metadata: row.metadata,
      }));
    },
  };
}

const SYSTEM_MESSAGE_FIELDS = {
  id: true,
  textDe: true,
  textEn: true,
  startsAt: true,
  endsAt: true,
  createdAt: true,
} as const;

/** A lock closed the report between the read and the write. */
/** How much of a message stands for it in the queue. */
const EXCERPT_LENGTH = 80;

function excerpt(text: string): string {
  const line = text.replace(/\s+/g, ' ');
  const chars = [...line];
  return chars.length <= EXCERPT_LENGTH ? line : `${chars.slice(0, EXCERPT_LENGTH - 1).join('')}…`;
}

class ConcurrentCloseError extends Error {
  constructor() {
    super('The report was closed at the same time');
    this.name = 'ConcurrentCloseError';
  }
}

function toActionSummary(row: {
  id: string;
  kind: 'lock' | 'unlock' | 'dismiss';
  targetType: LockTargetType;
  targetId: string;
  creatorId: string | null;
  reason: string;
  reportId: string | null;
  createdAt: Date;
  actor: { id: string; email: string };
}): ActionSummary {
  return {
    id: row.id,
    kind: row.kind,
    target:
      row.targetType === 'user'
        ? { type: 'user', id: row.targetId }
        : { type: row.targetType, creatorId: row.creatorId as string, id: row.targetId },
    reason: row.reason,
    actor: row.actor,
    reportId: row.reportId,
    createdAt: row.createdAt,
  };
}

/** The reason of the last lock of each target, keyed `type/id`. */
async function lastLockReasons(
  client: PrismaClient,
  targets: readonly ContentRef[],
): Promise<Map<string, string>> {
  if (targets.length === 0) return new Map();
  const rows = await client.moderationAction.findMany({
    where: {
      kind: 'lock',
      OR: targets.map((target) => ({
        creatorId: target.creatorId,
        targetType: target.type,
        targetId: target.id,
      })),
    },
    select: { targetType: true, targetId: true, reason: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  const reasons = new Map<string, string>();
  for (const row of rows) {
    const key = `${row.targetType}/${row.targetId}`;
    if (!reasons.has(key)) reasons.set(key, row.reason);
  }
  return reasons;
}
