import {
  areaChoices,
  forumGateRules,
  isAreaOn,
  type AccessRule,
  type ForumAudience,
} from '@aera/domain';
import type { TenantDb, TenantModels } from '@aera/db';
import type {
  BatchResolvers,
  MediaHolders,
  ResourceResolver,
  ResourceResolvers,
} from './access-control.js';

/**
 * The rules of a page's forum (F-94, FO-2, M-13), as the one access check
 * asks them. An area says who may read it, start a topic in it and answer
 * there; its topics are read with it. Whoever may not read an area still
 * sees its card: the area's name and the titles of its topics (M-13, FO-17),
 * never their words, pictures or answers.
 *
 * A draft page is for its team only (S-1): there no rule opens its forum
 * but in the team's preview. Where the creator switched the area «Forum»
 * off, it is for the team only too.
 */

/** The rules of one area for each of the three actions. */
export interface ForumGates {
  readonly read: readonly AccessRule[];
  readonly start: readonly AccessRule[];
  readonly reply: readonly AccessRule[];
}

const NOBODY: ForumGates = { read: [], start: [], reply: [] };

/** The creator's paid tiers, those in the trash included: they keep their members. */
export async function paidTierIdsOf(tenant: TenantModels): Promise<string[]> {
  const [live, trashed] = await Promise.all([
    tenant.tier.findMany({ where: { kind: 'paid' }, select: { id: true } }),
    tenant.tier.findMany({
      where: { kind: 'paid', deletedAt: { not: null } },
      select: { id: true },
    }),
  ]);
  return [...new Set([...live, ...trashed].map((tier) => tier.id))];
}

const GATE_SELECT = {
  id: true,
  readAudience: true,
  readTierIds: true,
  startAudience: true,
  startTierIds: true,
  replyAudience: true,
  replyTierIds: true,
} as const;

interface GateRow {
  readonly id: string;
  readonly readAudience: ForumAudience;
  readonly readTierIds: readonly string[];
  readonly startAudience: ForumAudience;
  readonly startTierIds: readonly string[];
  readonly replyAudience: ForumAudience;
  readonly replyTierIds: readonly string[];
}

/**
 * The rules of these areas, as they are in force: none on a draft page but
 * in the team's preview, none while the area «Forum» is off. Areas the
 * creator does not have are left out.
 */
export async function forumGatesOf(
  tenant: TenantDb,
  ids: readonly string[],
  preview: boolean,
): Promise<ReadonlyMap<string, ForumGates>> {
  const [rows, page, creator, paid] = await Promise.all([
    tenant.forum.findMany({ where: { id: { in: [...ids] } }, select: GATE_SELECT }),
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
  // The forum is open from 16, so the owner's age does not matter here
  // (only the inbox is an adult area, domain ADULT_AREAS).
  const on =
    creator !== null &&
    isAreaOn('forum', creator.types, areaChoices(creator.areasOn, creator.areasOff), {
      minor: false,
    });
  const open = on && (preview || (page?.publishedAt ?? null) !== null);
  return new Map(
    rows.map((row: GateRow) => [
      row.id,
      open
        ? {
            read: forumGateRules({ audience: row.readAudience, tierIds: row.readTierIds }, paid),
            start: forumGateRules({ audience: row.startAudience, tierIds: row.startTierIds }, paid),
            reply: forumGateRules({ audience: row.replyAudience, tierIds: row.replyTierIds }, paid),
          }
        : NOBODY,
    ]),
  );
}

/** Its card shows the area's name and its topics' titles to anyone who sees the page. */
const TITLES: readonly AccessRule[] = [{ kind: 'public' }];

export const forumBatchResolvers: BatchResolvers = {
  async forum(tenant, ids, { preview }) {
    const gates = await forumGatesOf(tenant, ids, preview);
    return new Map(
      [...gates].map(([id, gate]) => [
        id,
        { rules: gate.read, card: gate.read.length === 0 ? [] : TITLES },
      ]),
    );
  },
  async forum_topic(tenant, ids, { preview }) {
    // A deleted topic is shown to nobody, nor one the moderation locked (F-95).
    const topics = await tenant.forumTopic.findMany({
      where: { id: { in: [...ids] }, removedAt: null, lockedAt: null },
      select: { id: true, forumId: true, authorId: true, heldAt: true },
    });
    const gates = await forumGatesOf(
      tenant,
      [...new Set(topics.map((topic) => topic.forumId))],
      preview,
    );
    return new Map(
      topics.flatMap((topic) => {
        const gate = gates.get(topic.forumId);
        if (gate === undefined) return [];
        // One that waits for the team is its author's alone until released
        // (F-95); the team sees it as it sees everything of the page.
        if (topic.heldAt !== null) {
          return [
            [topic.id, { rules: [{ kind: 'person', userId: topic.authorId }], card: [] }] as const,
          ];
        }
        return [
          [topic.id, { rules: gate.read, card: gate.read.length === 0 ? [] : TITLES }] as const,
        ];
      }),
    );
  },
};

function single(type: 'forum' | 'forum_topic'): ResourceResolver {
  return async (tenant, id, context) => {
    const resolve = forumBatchResolvers[type];
    if (resolve === undefined) return null;
    return (await resolve(tenant, [id], context)).get(id) ?? null;
  };
}

export const forumResolvers: ResourceResolvers = {
  forum: single('forum'),
  forum_topic: single('forum_topic'),
};

/** The pictures of a topic are seen with it, wholly: its card shows none. */
export const forumMediaHolders: MediaHolders = async (tenant, mediaId) => {
  const rows = await tenant.forumTopicMedia.findMany({
    where: { mediaId },
    select: { topicId: true },
  });
  return rows.map((row) => ({ type: 'forum_topic' as const, id: row.topicId }));
};
