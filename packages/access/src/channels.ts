import {
  areaChoices,
  channelGateRules,
  isAreaOn,
  type AccessRule,
  type ForumAudience,
} from '@aera/domain';
import type { TenantDb } from '@aera/db';
import type { BatchResolvers, MediaHolders, ResourceResolvers } from './access-control.js';
import { paidTierIdsOf } from './forum.js';

/**
 * The rules of a page's chat channels (F-98 point 1, C-1), as the one access
 * check asks them. A channel says who may read it and who may write there,
 * as an area of the forum does; its messages and threads are read with it.
 * Whoever may not read a channel still sees its card: its name with a lock
 * (F-98 point 2), never a message.
 *
 * A draft page is for its team only (S-1): there no rule opens its channels
 * but in the team's preview. Where the creator switched the area «Kanäle»
 * off, they are for the team only too.
 */

/** The rules of one channel for each of its two actions. */
export interface ChannelGates {
  readonly read: readonly AccessRule[];
  readonly write: readonly AccessRule[];
}

const NOBODY: ChannelGates = { read: [], write: [] };

interface GateRow {
  readonly id: string;
  readonly readAudience: ForumAudience;
  readonly readTierIds: readonly string[];
  readonly writeAudience: ForumAudience;
  readonly writeTierIds: readonly string[];
}

/**
 * The rules of these channels, as they are in force: none on a draft page
 * but in the team's preview, none while the area «Kanäle» is off. Channels
 * the creator does not have are left out.
 */
export async function channelGatesOf(
  tenant: TenantDb,
  ids: readonly string[],
  preview: boolean,
): Promise<ReadonlyMap<string, ChannelGates>> {
  const [rows, page, creator, paid] = await Promise.all([
    tenant.chatChannel.findMany({
      where: { id: { in: [...ids] } },
      select: {
        id: true,
        readAudience: true,
        readTierIds: true,
        writeAudience: true,
        writeTierIds: true,
      },
    }),
    tenant.page.findUnique({
      where: { creatorId: tenant.creatorId },
      select: { publishedAt: true },
    }),
    tenant.creator.findUnique({
      where: { id: tenant.creatorId },
      select: { types: true, areasOn: true, areasOff: true },
    }),
    paidTierIdsOf(tenant),
  ]);
  // Channels are open from 16 like the forum: the owner's age does not
  // matter here (only the inbox is an adult area, domain ADULT_AREAS).
  const on =
    creator !== null &&
    isAreaOn('channels', creator.types, areaChoices(creator.areasOn, creator.areasOff), {
      minor: false,
    });
  const open = on && (preview || (page?.publishedAt ?? null) !== null);
  return new Map(
    rows.map((row: GateRow) => [
      row.id,
      open
        ? {
            read: channelGateRules({ audience: row.readAudience, tierIds: row.readTierIds }, paid),
            write: channelGateRules(
              { audience: row.writeAudience, tierIds: row.writeTierIds },
              paid,
            ),
          }
        : NOBODY,
    ]),
  );
}

/** Its card shows the channel's name, with a lock, to anyone who sees the page. */
const NAME: readonly AccessRule[] = [{ kind: 'public' }];

export const channelBatchResolvers: BatchResolvers = {
  async channel(tenant, ids, { preview }) {
    const gates = await channelGatesOf(tenant, ids, preview);
    return new Map(
      [...gates].map(([id, gate]) => [
        id,
        { rules: gate.read, card: gate.read.length === 0 ? [] : NAME },
      ]),
    );
  },
};

export const channelResolvers: ResourceResolvers = {
  async channel(tenant, id, context) {
    const resolve = channelBatchResolvers.channel;
    if (resolve === undefined) return null;
    return (await resolve(tenant, [id], context)).get(id) ?? null;
  },
};

/**
 * The pictures of a message are seen with its channel, wholly (F-98: up to
 * 4 per message). Those of a deleted message are held by nothing: they are
 * in the trash and gone with its words.
 */
export const channelMediaHolders: MediaHolders = async (tenant, mediaId) => {
  const rows = await tenant.chatMessageMedia.findMany({
    where: { mediaId, message: { removedAt: null } },
    select: {
      channelId: true,
      message: { select: { lockedAt: true, heldAt: true, authorId: true } },
    },
  });
  // Those of a message the moderation locked are seen by nobody (A-4);
  // those of one that waits for the team only by its author (F-98).
  return rows.map((row) => ({
    type: 'channel' as const,
    id: row.channelId,
    locked: row.message.lockedAt !== null,
    ...(row.message.heldAt === null ? {} : { heldFor: row.message.authorId }),
  }));
};
