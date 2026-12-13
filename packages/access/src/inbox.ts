import { PLATFORM_TIME_ZONE, isMinor, todayIn } from '@aera/domain';
import type { Database, TenantModels } from '@aera/db';
import type { BatchResolvers, MediaHolders, ResourceResolvers } from './access-control.js';

/**
 * The rules of the inbox (section 24, D-1 to D-3, F-73), as the one access
 * check asks them.
 *
 * An attachment the creator sent with a message is for the fan of that
 * conversation: free of charge for them alone, at a price for whoever
 * bought it (an entitlement from its order). A message the moderation
 * locked takes its attachment with it, for everyone (F-73 point 11). The
 * team sees every attachment of its page, as its own.
 */

async function attachmentsOf(
  tenant: Pick<TenantModels, 'messageAttachment'>,
  ids: readonly string[],
) {
  return tenant.messageAttachment.findMany({
    where: { id: { in: [...ids] } },
    select: {
      id: true,
      paid: true,
      message: { select: { lockedAt: true, conversation: { select: { fanId: true } } } },
    },
  });
}

export const inboxBatchResolvers: BatchResolvers = {
  async attachment(tenant, ids) {
    const rows = await attachmentsOf(tenant, ids);
    return new Map(
      rows.map((row) => [
        row.id,
        {
          rules: row.paid
            ? [{ kind: 'purchase' as const }]
            : [{ kind: 'person' as const, userId: row.message.conversation.fanId }],
          locked: row.message.lockedAt !== null,
        },
      ]),
    );
  },
};

export const inboxResolvers: ResourceResolvers = {
  async attachment(tenant, id, context) {
    const resolve = inboxBatchResolvers.attachment;
    if (resolve === undefined) return null;
    return (await resolve(tenant, [id], context)).get(id) ?? null;
  },
};

/** The file of an attachment, every version of it, is seen through the attachment. */
export const attachmentMediaHolders: MediaHolders = async (tenant, mediaId) => {
  const rows = await tenant.messageAttachment.findMany({
    where: { mediaId },
    select: { id: true, message: { select: { lockedAt: true } } },
  });
  return rows.map((row) => ({
    type: 'attachment' as const,
    id: row.id,
    locked: row.message.lockedAt !== null,
  }));
};

/** Whether this person is under 18 today in the platform's time zone; false without a birth date. */
export async function ownerIsMinor(
  db: Pick<Database, 'onboarding'>,
  owner: string | null,
  now: Date,
): Promise<boolean> {
  const details = owner === null ? null : await db.onboarding.personalDetails(owner);
  return details?.birthDate == null
    ? false
    : isMinor(details.birthDate, todayIn(PLATFORM_TIME_ZONE, now));
}

/** The same for a creator: under 18, the inbox stays closed (PRD section 2). */
export async function creatorIsMinor(
  db: Pick<Database, 'onboarding'>,
  creatorId: string,
  now: Date,
): Promise<boolean> {
  return ownerIsMinor(db, await db.onboarding.ownerOf(creatorId), now);
}
