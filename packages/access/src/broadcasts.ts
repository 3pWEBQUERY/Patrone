import type { BatchResolvers, MediaHolders, ResourceResolvers } from './access-control.js';

/**
 * The rules of a broadcast (F-93), as the one access check asks them. It is
 * for the people it was sent to, each of them by name, and for the team of
 * its page; nobody can buy it or reach it through a membership. A copy is
 * written for each recipient when it goes out, so the check looks for the
 * asking person's copy alone and never lists everyone it reached.
 */
export const broadcastBatchResolvers: BatchResolvers = {
  async broadcast(tenant, ids, context) {
    const [rows, copies] = await Promise.all([
      tenant.broadcast.findMany({ where: { id: { in: [...ids] } }, select: { id: true } }),
      context.viewerId === null
        ? Promise.resolve([])
        : tenant.broadcastRecipient.findMany({
            where: { broadcastId: { in: [...ids] }, userId: context.viewerId },
            select: { broadcastId: true },
          }),
    ]);
    const received = new Set(copies.map((copy) => copy.broadcastId));
    return new Map(
      rows.map((row) => [
        row.id,
        {
          rules:
            context.viewerId !== null && received.has(row.id)
              ? [{ kind: 'person' as const, userId: context.viewerId }]
              : [],
        },
      ]),
    );
  },
};

export const broadcastResolvers: ResourceResolvers = {
  async broadcast(tenant, id, context) {
    const resolve = broadcastBatchResolvers.broadcast;
    if (resolve === undefined) return null;
    return (await resolve(tenant, [id], context)).get(id) ?? null;
  },
};

/** The picture or file sent with a broadcast, every version of it, is seen through it. */
export const broadcastMediaHolders: MediaHolders = async (tenant, mediaId) => {
  const rows = await tenant.broadcast.findMany({ where: { mediaId }, select: { id: true } });
  return rows.map((row) => ({ type: 'broadcast' as const, id: row.id }));
};
