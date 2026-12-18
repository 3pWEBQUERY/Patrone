import { translateDbError } from './errors.js';
import { isUuid, type TenantDb, type TenantModels } from './tenant.js';

/**
 * Muting a person in a creator's forum (F-95 point 4): for a while they
 * read on but write, rate and vote no more. The page's block, which holds
 * in the forum too, stays in `inbox_blocks`. The database refuses a mute of
 * the team, one set by someone outside it, and one longer than 30 days.
 */

/** Mutes the person until `until`; muting again sets a new end. */
export async function muteInForum(
  tenant: TenantDb,
  input: {
    readonly userId: string;
    readonly mutedBy: string;
    readonly until: Date;
    readonly at: Date;
  },
): Promise<void> {
  try {
    await tenant.forumMute.upsert({
      where: { creatorId_userId: { creatorId: tenant.creatorId, userId: input.userId } },
      create: {
        creatorId: tenant.creatorId,
        userId: input.userId,
        mutedBy: input.mutedBy,
        mutedUntil: input.until,
        createdAt: input.at,
      },
      update: { mutedBy: input.mutedBy, mutedUntil: input.until, createdAt: input.at },
    });
  } catch (error) {
    throw translateDbError(error);
  }
}

/** Lets the person write in the forum again; true if they were muted. */
export async function liftForumMute(
  tenant: Pick<TenantModels, 'forumMute'>,
  userId: string,
): Promise<boolean> {
  if (!isUuid(userId)) return false;
  const { count } = await tenant.forumMute.deleteMany({ where: { userId } });
  return count === 1;
}
