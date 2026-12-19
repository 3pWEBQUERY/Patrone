import type { PrismaClient } from './generated/prisma/client.js';
import { isUuid, type TenantModels } from './tenant.js';

/**
 * The e-mails of the forum (F-96 point 2, Teil 6c-4b). New answers in a
 * followed topic come bundled: at most one e-mail per topic and person
 * until the person opens the topic again. A mention comes on its own, one
 * e-mail each. Whether the person may read the topic, and whether they
 * ended these e-mails, the worker asks before it claims; a claim only keeps
 * two runs from sending the same e-mail twice.
 */

/**
 * Claims the e-mail about new answers in a topic for one follower. True
 * where none went out yet, or the person opened the topic since the last
 * one (`seen_at` not before `mailed_at`); false otherwise, also where they
 * stopped following. A second run racing for the same e-mail loses.
 *
 * `at` is the moment of the writing the e-mail is about, the same on every
 * try of its job: a try that finds its own claim claims again, so that a
 * job that stopped between claiming and queuing still queues its e-mail
 * (under the same id, which the e-mail queue holds against doubles).
 */
export async function claimRepliesMail(
  tenant: Pick<TenantModels, 'forumTopicFollow'>,
  input: { readonly topicId: string; readonly userId: string; readonly at: Date },
): Promise<boolean> {
  if (!isUuid(input.topicId) || !isUuid(input.userId)) return false;
  const follow = await tenant.forumTopicFollow.findUnique({
    where: { topicId_userId: { topicId: input.topicId, userId: input.userId } },
    select: { following: true, seenAt: true, mailedAt: true },
  });
  if (follow === null || !follow.following) return false;
  if (follow.mailedAt?.getTime() === input.at.getTime()) return true;
  if (follow.mailedAt !== null && follow.seenAt < follow.mailedAt) return false;
  const { count } = await tenant.forumTopicFollow.updateMany({
    where: {
      topicId: input.topicId,
      userId: input.userId,
      following: true,
      mailedAt: follow.mailedAt,
    },
    data: { mailedAt: input.at },
  });
  return count === 1;
}

/**
 * Claims the e-mail of one mention for the person it names: once per
 * mention, on the bell's row of it. False where the bell has no such row
 * (the mention never rang for them) or another run sent it before; a try
 * that finds its own claim (the same `at`) claims again, as above.
 */
export async function claimMentionMail(
  tenant: Pick<TenantModels, 'bellItem'>,
  input: { readonly mentionId: string; readonly userId: string; readonly at: Date },
): Promise<boolean> {
  if (!isUuid(input.mentionId) || !isUuid(input.userId)) return false;
  const { count } = await tenant.bellItem.updateMany({
    where: {
      kind: 'forum_mention',
      mentionId: input.mentionId,
      userId: input.userId,
      OR: [{ mailedAt: null }, { mailedAt: input.at }],
    },
    data: { mailedAt: input.at },
  });
  return count === 1;
}

export interface ForumMailPages {
  /**
   * The creators in whose forum the person follows a topic or was named,
   * in id order: where they choose the forum's e-mails (Konto ›
   * Benachrichtigungen, F-6).
   */
  creatorsOf(userId: string): Promise<string[]>;
}

export function createForumMailPages(client: PrismaClient): ForumMailPages {
  return {
    async creatorsOf(userId) {
      if (!isUuid(userId)) return [];
      const [follows, mentions] = await Promise.all([
        client.forumTopicFollow.findMany({
          where: { userId },
          select: { creatorId: true },
          distinct: ['creatorId'],
        }),
        client.forumMention.findMany({
          where: { userId },
          select: { creatorId: true },
          distinct: ['creatorId'],
        }),
      ]);
      return [...new Set([...follows, ...mentions].map((row) => row.creatorId))].sort();
    },
  };
}
