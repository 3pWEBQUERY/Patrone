import type { BroadcastAudience } from '@aera/domain';
import { memberSinceAtMost } from '@aera/domain';
import { Prisma, type PrismaClient } from './generated/prisma/client.js';
import { isCheckViolation, isUniqueViolation } from './errors.js';
import { isUuid } from './tenant.js';

/**
 * Broadcasts, «Rundnachricht» (BAUPLAN §31 part 5b, PRD D-5, F-93).
 *
 * Who a broadcast reaches is built from the entitlements, so only the one
 * access check asks it (packages/access), as members.ts. The fan's side,
 * «Von {Seite}» in the inbox, lists what pages sent them: broadcasts, and
 * posts they could read when their e-mail went out (F-93 point 3).
 *
 * One bound statement per call. CLAUDE.md, rule 4: the creator is named
 * first, and every joined row must be its own.
 */

export interface AudienceQuery {
  readonly creatorId: string;
  /** Entitlements count from their start and end at this moment. */
  readonly now: Date;
  /** Members since this moment are new (segment `new`). */
  readonly newSince: Date;
  readonly audience: BroadcastAudience;
  /** Left out whatever they hold: the page's team, as the access check names it. */
  readonly without: readonly string[];
}

export interface BroadcastAudiences {
  /**
   * The people the conditions reach now, by id, a page after `after`: never
   * those `without`, nor a deleted account (F-15).
   */
  recipients(
    query: AudienceQuery,
    page: { readonly after: string | null; readonly limit: number },
  ): Promise<string[]>;
  /** How many people the conditions reach now. */
  count(query: AudienceQuery): Promise<number>;
}

/**
 * Who holds a tier of the creator, one row each, named "m": since when
 * (the first tier), whether a paid tier is in force, and which. A tier in
 * the trash keeps its members until they leave (as hasPayingMembers).
 */
function holders(creatorId: string, now: Date): Prisma.Sql {
  return Prisma.sql`
    WITH "held" AS (
      SELECT e."user_id", e."resource_id" AS "tier_id", e."starts_at", t."kind" AS "tier_kind",
             (e."revoked_at" IS NULL AND (e."ends_at" IS NULL OR e."ends_at" > ${now})) AS "in_force"
        FROM "entitlements" e
        JOIN "tiers" t ON t."id" = e."resource_id" AND t."creator_id" = ${creatorId}::uuid
       WHERE e."creator_id" = ${creatorId}::uuid
         AND e."resource_type" = 'tier'
         AND e."starts_at" <= ${now}
    ), "m" AS (
      SELECT h."user_id",
             min(h."starts_at") AS "since",
             bool_or(h."in_force") AS "active",
             bool_or(h."in_force" AND h."tier_kind" = 'paid') AS "paying",
             COALESCE(array_agg(h."tier_id") FILTER (WHERE h."in_force" AND h."tier_kind" = 'paid'),
                      '{}'::uuid[]) AS "paid_tiers"
        FROM "held" h
       GROUP BY h."user_id"
    )`;
}

/** The rows of "m" the conditions reach, with the person ("u") and running membership ("s"). */
function reached(query: AudienceQuery): Prisma.Sql {
  const { creatorId, now, newSince, audience } = query;
  const group =
    audience.group === 'members'
      ? Prisma.sql`m."paying"`
      : audience.group === 'tiers'
        ? Prisma.sql`m."paid_tiers" && ${[...audience.tierIds]}::uuid[]`
        : Prisma.sql`(m."active" AND NOT m."paying")`;
  const segment =
    audience.segment === null
      ? Prisma.sql`TRUE`
      : audience.segment === 'new'
        ? Prisma.sql`m."since" >= ${newSince}`
        : audience.segment === 'past_due'
          ? Prisma.sql`s."status" = 'past_due'`
          : Prisma.sql`s."cancel_at" IS NOT NULL`;
  const months =
    audience.minMonths === null
      ? Prisma.sql`TRUE`
      : Prisma.sql`m."since" <= ${memberSinceAtMost(now, audience.minMonths)}`;
  // «hat schon etwas gekauft»: a post, a product or an attachment, still held.
  const bought = audience.bought
    ? Prisma.sql`EXISTS (
        SELECT 1 FROM "entitlements" b
         WHERE b."creator_id" = ${creatorId}::uuid AND b."user_id" = m."user_id"
           AND b."source_type" = 'order' AND b."revoked_at" IS NULL
           AND b."resource_type" IN ('post', 'product', 'attachment'))`
    : Prisma.sql`TRUE`;
  return Prisma.sql`
      FROM "m"
      JOIN "users" u ON u."id" = m."user_id" AND u."anonymized_at" IS NULL
      LEFT JOIN LATERAL (
        SELECT r."status"::text AS "status", r."cancel_at"
          FROM "subscriptions" r
         WHERE r."creator_id" = ${creatorId}::uuid AND r."user_id" = m."user_id"
           AND r."status" IN ('active', 'past_due', 'paused')
         ORDER BY r."started_at" DESC NULLS LAST, r."id" DESC
         LIMIT 1) s ON TRUE
     WHERE ${group} AND ${segment} AND ${months} AND ${bought}
       AND NOT (m."user_id" = ANY(${[...query.without]}::uuid[]))`;
}

function checkQuery(query: AudienceQuery): void {
  if (!isUuid(query.creatorId)) throw new RangeError('A broadcast needs a creator id');
  if (!query.audience.tierIds.every(isUuid)) throw new RangeError('Tiers are named by id');
  if (!query.without.every(isUuid)) throw new RangeError('People are named by id');
}

export function createBroadcastAudiences(client: PrismaClient): BroadcastAudiences {
  return {
    async recipients(query, page) {
      checkQuery(query);
      if (page.after !== null && !isUuid(page.after)) return [];
      if (!Number.isInteger(page.limit) || page.limit < 1) {
        throw new RangeError('A page of recipients needs a positive limit');
      }
      const after =
        page.after === null ? Prisma.sql`TRUE` : Prisma.sql`m."user_id" > ${page.after}::uuid`;
      const rows = await client.$queryRaw<{ user_id: string }[]>`
        ${holders(query.creatorId, query.now)}
        SELECT m."user_id"
        ${reached(query)}
          AND ${after}
         ORDER BY m."user_id"
         LIMIT ${page.limit}`;
      return rows.map((row) => row.user_id);
    },

    async count(query) {
      checkQuery(query);
      const rows = await client.$queryRaw<{ count: number }[]>`
        ${holders(query.creatorId, query.now)}
        SELECT count(*)::int AS "count"
        ${reached(query)}`;
      return rows[0]?.count ?? 0;
    },
  };
}

// ── «Von {Seite}» in the fan's inbox ───────────────────────────────────

/** One thing a page sent the fan: a broadcast, or a post they could read. */
/** The picture or file sent with a broadcast (F-93 point 1). */
export interface BroadcastAttachment {
  readonly mediaId: string;
  readonly purpose: 'image' | 'file';
  readonly byteSize: number;
}

export type PageMessage =
  | {
      readonly kind: 'broadcast';
      readonly id: string;
      readonly creatorId: string;
      readonly body: string;
      /** Whether one may open it is the access check's to say (type `broadcast`). */
      readonly attachment: BroadcastAttachment | null;
      readonly at: Date;
      readonly readAt: Date | null;
    }
  | {
      readonly kind: 'post';
      /** The post's id. */
      readonly id: string;
      readonly creatorId: string;
      readonly at: Date;
      readonly readAt: Date | null;
    };

/** A page that sent the fan something, with its newest message. */
export interface PageMessageSender {
  readonly creatorId: string;
  readonly last: PageMessage;
  readonly unread: number;
}

/** Where a list of messages continues: after this one, newest first. */
export interface PageMessageCursor {
  readonly at: Date;
  readonly id: string;
}

export interface PageMessages {
  /** The pages that sent the fan something, newest first (at most `limit`). */
  senders(userId: string, limit: number): Promise<PageMessageSender[]>;
  /** What one page sent the fan, newest first, a page at a time. */
  from(
    userId: string,
    creatorId: string,
    page: { readonly after: PageMessageCursor | null; readonly limit: number },
  ): Promise<PageMessage[]>;
  /** Marks all a page sent the fan as read; how many were new. */
  markRead(userId: string, creatorId: string, at: Date): Promise<number>;
}

interface MessageRow {
  kind: 'broadcast' | 'post';
  id: string;
  creator_id: string;
  body: string | null;
  at: Date;
  read_at: Date | null;
  media_id: string | null;
  media_purpose: string | null;
  media_size: bigint | null;
}

/**
 * Both kinds as one list "pm": a broadcast once its copy is written, a post
 * the fan could read when its e-mail went out (F-93 point 3), whether they
 * get e-mails or not. Only what its card showed is not listed: the fan
 * could not read the post.
 */
function pageMessagesOf(userId: string): Prisma.Sql {
  return Prisma.sql`
    WITH "pm" AS (
      SELECT 'broadcast'::text AS "kind", b."id", b."creator_id", b."body",
             r."created_at" AS "at", r."read_at", m."id" AS "media_id",
             m."purpose"::text AS "media_purpose", m."byte_size" AS "media_size"
        FROM "broadcast_recipients" r
        JOIN "broadcasts" b ON b."id" = r."broadcast_id" AND b."creator_id" = r."creator_id"
        LEFT JOIN "media" m ON m."id" = b."media_id" AND m."creator_id" = b."creator_id"
                           AND m."status" = 'ready' AND m."deleted_at" IS NULL
       WHERE r."user_id" = ${userId}::uuid
      UNION ALL
      SELECT 'post'::text, p."id", p."creator_id", NULL, r."created_at", r."read_at",
             NULL, NULL, NULL
        FROM "post_mailing_recipients" r
        JOIN "post_mailings" g ON g."id" = r."mailing_id" AND g."creator_id" = r."creator_id"
        JOIN "posts" p ON p."id" = g."post_id" AND p."creator_id" = g."creator_id"
       WHERE r."user_id" = ${userId}::uuid AND r."whole" AND p."deleted_at" IS NULL
    )`;
}

function toMessage(row: MessageRow): PageMessage {
  return row.kind === 'broadcast'
    ? {
        kind: 'broadcast',
        id: row.id,
        creatorId: row.creator_id,
        body: row.body ?? '',
        attachment:
          row.media_id === null
            ? null
            : {
                mediaId: row.media_id,
                purpose: row.media_purpose === 'image' ? 'image' : 'file',
                byteSize: Number(row.media_size ?? 0n),
              },
        at: row.at,
        readAt: row.read_at,
      }
    : { kind: 'post', id: row.id, creatorId: row.creator_id, at: row.at, readAt: row.read_at };
}

export function createPageMessages(client: PrismaClient): PageMessages {
  return {
    async senders(userId, limit) {
      if (!isUuid(userId)) return [];
      if (!Number.isInteger(limit) || limit < 1) throw new RangeError('A positive limit');
      const rows = await client.$queryRaw<(MessageRow & { unread: number })[]>`
        ${pageMessagesOf(userId)}
        SELECT DISTINCT ON (pm."creator_id") pm.*,
               count(*) FILTER (WHERE pm."read_at" IS NULL) OVER (PARTITION BY pm."creator_id")::int AS "unread"
          FROM "pm"
         ORDER BY pm."creator_id", pm."at" DESC, pm."id" DESC`;
      return rows
        .map((row) => ({ creatorId: row.creator_id, last: toMessage(row), unread: row.unread }))
        .sort(
          (a, b) =>
            b.last.at.getTime() - a.last.at.getTime() || b.creatorId.localeCompare(a.creatorId),
        )
        .slice(0, limit);
    },

    async from(userId, creatorId, page) {
      if (!isUuid(userId) || !isUuid(creatorId)) return [];
      if (page.after !== null && !isUuid(page.after.id)) return [];
      if (!Number.isInteger(page.limit) || page.limit < 1) {
        throw new RangeError('A page of messages needs a positive limit');
      }
      const after =
        page.after === null
          ? Prisma.sql`TRUE`
          : Prisma.sql`(pm."at", pm."id") < (${page.after.at}::timestamptz, ${page.after.id}::uuid)`;
      const rows = await client.$queryRaw<MessageRow[]>`
        ${pageMessagesOf(userId)}
        SELECT pm.* FROM "pm"
         WHERE pm."creator_id" = ${creatorId}::uuid AND ${after}
         ORDER BY pm."at" DESC, pm."id" DESC
         LIMIT ${page.limit}`;
      return rows.map(toMessage);
    },

    async markRead(userId, creatorId, at) {
      if (!isUuid(userId) || !isUuid(creatorId)) return 0;
      const [broadcasts, posts] = await client.$transaction([
        client.broadcastRecipient.updateMany({
          where: { userId, creatorId, readAt: null },
          data: { readAt: at },
        }),
        client.postMailingRecipient.updateMany({
          where: { userId, creatorId, whole: true, readAt: null },
          data: { readAt: at },
        }),
        // What the bell told of these broadcasts is read as well (F-96 point 2).
        client.bellItem.updateMany({
          where: { userId, creatorId, kind: 'broadcast', readAt: null, at: { lte: at } },
          data: { readAt: at },
        }),
      ]);
      return broadcasts.count + posts.count;
    },
  };
}

// ── The page's broadcasts ──────────────────────────────────────────────

/** A broadcast as the studio lists it. */
export interface BroadcastRow {
  readonly id: string;
  readonly senderId: string;
  readonly body: string;
  readonly audience: BroadcastAudience;
  readonly attachment: BroadcastAttachment | null;
  readonly state: 'pending' | 'sending' | 'sent';
  readonly sentAt: Date | null;
  readonly recipients: number | null;
  readonly createdAt: Date;
}

export interface NewBroadcast {
  readonly creatorId: string;
  readonly senderId: string;
  /** Normalised and checked (normalizedBroadcastText, broadcastTextProblem). */
  readonly body: string;
  /** Checked against the page's tiers (broadcastAudienceProblem). */
  readonly audience: BroadcastAudience;
  /**
   * A ready picture or file of the page shown nowhere else (checked by the
   * API; the database refuses any other upload).
   */
  readonly mediaId: string | null;
}

export type WriteBroadcastResult =
  | { readonly kind: 'written'; readonly broadcast: BroadcastRow }
  | { readonly kind: 'limit' }
  /** The upload is no ready picture or file of the page, or another broadcast has it. */
  | { readonly kind: 'attachment_unavailable' };

export interface Broadcasts {
  /**
   * Writes a broadcast for the worker, unless the page wrote `perDay` since
   * `dayStart` already (F-93 point 4). One page's broadcasts are written one
   * after the other, so the limit holds.
   */
  write(
    input: NewBroadcast,
    /**
     * `at` is when it is written by the caller's clock, the same clock as
     * `dayStart`; without it the database's own clock stamps it.
     */
    limit: { dayStart: Date; perDay: number; at?: Date },
  ): Promise<WriteBroadcastResult>;
  /** How many broadcasts the page wrote since this moment. */
  writtenSince(creatorId: string, since: Date): Promise<number>;
  /** The page's broadcasts, newest first, a page at a time (F-93 point 4: «Community»). */
  history(
    creatorId: string,
    page: {
      readonly after: { readonly createdAt: Date; readonly id: string } | null;
      readonly limit: number;
    },
  ): Promise<BroadcastRow[]>;
  /** One broadcast of the page, or null. */
  one(creatorId: string, broadcastId: string): Promise<BroadcastRow | null>;
  /** «Von {Seite}» in the fan's inbox. */
  readonly messages: PageMessages;
}

const BROADCAST_ROW = {
  id: true,
  senderId: true,
  body: true,
  group: true,
  tierIds: true,
  segment: true,
  minMonths: true,
  bought: true,
  media: { select: { id: true, purpose: true, byteSize: true } },
  state: true,
  sentAt: true,
  recipients: true,
  createdAt: true,
} as const;

function toBroadcast(row: {
  id: string;
  senderId: string;
  body: string;
  group: BroadcastAudience['group'];
  tierIds: string[];
  segment: BroadcastAudience['segment'];
  minMonths: number | null;
  bought: boolean;
  media: { id: string; purpose: string; byteSize: bigint | null } | null;
  state: BroadcastRow['state'];
  sentAt: Date | null;
  recipients: number | null;
  createdAt: Date;
}): BroadcastRow {
  return {
    id: row.id,
    senderId: row.senderId,
    body: row.body,
    audience: {
      group: row.group,
      tierIds: row.tierIds,
      segment: row.segment,
      minMonths: row.minMonths as BroadcastAudience['minMonths'],
      bought: row.bought,
    },
    attachment:
      row.media === null
        ? null
        : {
            mediaId: row.media.id,
            purpose: row.media.purpose === 'image' ? 'image' : 'file',
            byteSize: Number(row.media.byteSize ?? 0n),
          },
    state: row.state,
    sentAt: row.sentAt,
    recipients: row.recipients,
    createdAt: row.createdAt,
  };
}

function checkCreator(creatorId: string): void {
  if (!isUuid(creatorId)) throw new RangeError('A broadcast needs a creator id');
}

export function createBroadcasts(client: PrismaClient): Broadcasts {
  return {
    async write(input, limit) {
      checkCreator(input.creatorId);
      if (!isUuid(input.senderId)) throw new RangeError('A broadcast needs its sender');
      if (input.mediaId !== null && !isUuid(input.mediaId)) {
        throw new RangeError('An attachment is an upload of the page');
      }
      const work = client.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('broadcasts'), hashtext(${input.creatorId}))`;
        const written = await tx.broadcast.count({
          where: { creatorId: input.creatorId, createdAt: { gte: limit.dayStart } },
        });
        if (written >= limit.perDay) return { kind: 'limit' as const };
        const row = await tx.broadcast.create({
          data: {
            creatorId: input.creatorId,
            senderId: input.senderId,
            body: input.body,
            group: input.audience.group,
            tierIds: [...input.audience.tierIds],
            segment: input.audience.segment,
            minMonths: input.audience.minMonths,
            bought: input.audience.bought,
            mediaId: input.mediaId,
            ...(limit.at === undefined ? {} : { createdAt: limit.at }),
          },
          select: BROADCAST_ROW,
        });
        return { kind: 'written' as const, broadcast: toBroadcast(row) };
      });
      try {
        return await work;
      } catch (error) {
        if (
          isUniqueViolation(error, 'broadcasts_creator_id_media_id_key') ||
          isCheckViolation(error, /A broadcast carries a ready picture or file/)
        ) {
          return { kind: 'attachment_unavailable' };
        }
        throw error;
      }
    },

    async writtenSince(creatorId, since) {
      checkCreator(creatorId);
      return client.broadcast.count({ where: { creatorId, createdAt: { gte: since } } });
    },

    async history(creatorId, page) {
      checkCreator(creatorId);
      if (page.after !== null && !isUuid(page.after.id)) return [];
      if (!Number.isInteger(page.limit) || page.limit < 1) {
        throw new RangeError('A page of broadcasts needs a positive limit');
      }
      const rows = await client.broadcast.findMany({
        where: {
          creatorId,
          ...(page.after === null
            ? {}
            : {
                OR: [
                  { createdAt: { lt: page.after.createdAt } },
                  { createdAt: page.after.createdAt, id: { lt: page.after.id } },
                ],
              }),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: page.limit,
        select: BROADCAST_ROW,
      });
      return rows.map(toBroadcast);
    },

    async one(creatorId, broadcastId) {
      checkCreator(creatorId);
      if (!isUuid(broadcastId)) return null;
      const row = await client.broadcast.findFirst({
        where: { creatorId, id: broadcastId },
        select: BROADCAST_ROW,
      });
      return row === null ? null : toBroadcast(row);
    },

    messages: createPageMessages(client),
  };
}
