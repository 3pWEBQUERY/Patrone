import { translateDbError } from './errors.js';
import type { TenantModels } from './tenant.js';

/**
 * Following and saving topics of a creator's forum (FO-12, F-96 point 1).
 * Whether the person may read the topic is the access check's question:
 * these only keep what they chose. A follow row stays once written:
 * «Nicht mehr folgen» turns it off, so that a later answer does not turn
 * it on again.
 */

type Follows = Pick<TenantModels, 'forumTopicFollow'>;
type Saves = Pick<TenantModels, 'forumTopicSave'>;

interface Mark {
  readonly creatorId: string;
  readonly topicId: string;
  readonly userId: string;
  readonly at: Date;
}

/**
 * The person started the topic or answered in it: they follow it, unless
 * they once chose not to. What they wrote they have seen.
 */
export async function followWhenWriting(tenant: Follows, mark: Mark): Promise<void> {
  try {
    await tenant.forumTopicFollow.upsert({
      where: { topicId_userId: { topicId: mark.topicId, userId: mark.userId } },
      create: {
        creatorId: mark.creatorId,
        topicId: mark.topicId,
        userId: mark.userId,
        following: true,
        seenAt: mark.at,
        createdAt: mark.at,
      },
      update: { seenAt: mark.at },
    });
  } catch (error) {
    throw translateDbError(error);
  }
}

/** «Folgen» or «Nicht mehr folgen»; following again starts from now. */
export async function setFollowing(
  tenant: Follows,
  mark: Mark & { readonly following: boolean },
): Promise<void> {
  try {
    await tenant.forumTopicFollow.upsert({
      where: { topicId_userId: { topicId: mark.topicId, userId: mark.userId } },
      create: {
        creatorId: mark.creatorId,
        topicId: mark.topicId,
        userId: mark.userId,
        following: mark.following,
        seenAt: mark.at,
        createdAt: mark.at,
      },
      update: mark.following ? { following: true, seenAt: mark.at } : { following: false },
    });
  } catch (error) {
    throw translateDbError(error);
  }
}

/** The person opened the topic: its answers until now are no longer new to them. */
export async function markTopicSeen(
  tenant: Follows,
  input: { readonly topicId: string; readonly userId: string; readonly at: Date },
): Promise<void> {
  // Never back: a later open already counted.
  await tenant.forumTopicFollow.updateMany({
    where: { topicId: input.topicId, userId: input.userId, seenAt: { lt: input.at } },
    data: { seenAt: input.at },
  });
}

/** «Speichern» or taking it off the list «Gespeichert». */
export async function setSaved(
  tenant: Saves,
  mark: Mark & { readonly saved: boolean },
): Promise<void> {
  if (!mark.saved) {
    await tenant.forumTopicSave.deleteMany({
      where: { topicId: mark.topicId, userId: mark.userId },
    });
    return;
  }
  try {
    await tenant.forumTopicSave.upsert({
      where: { topicId_userId: { topicId: mark.topicId, userId: mark.userId } },
      create: {
        creatorId: mark.creatorId,
        topicId: mark.topicId,
        userId: mark.userId,
        savedAt: mark.at,
      },
      // Saved again keeps its place on the list.
      update: {},
    });
  } catch (error) {
    throw translateDbError(error);
  }
}
