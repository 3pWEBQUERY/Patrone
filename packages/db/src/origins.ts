import {
  dayOf,
  formatCalendarDate,
  isShortLinkCode,
  namedChannel,
  PLATFORM_TIME_ZONE,
  type CalendarDate,
  type Channel,
  type ChannelKind,
} from '@aera/domain';
import type { PrismaClient } from './generated/prisma/client.js';
import { DbRuleViolation, isUniqueViolation, translateDbError } from './errors.js';
import { isUuid } from './tenant.js';

/**
 * Where fans come from (F-48, W-3): the short links of a creator with their
 * clicks, counted per day with nothing that names a person, and the channel
 * a signed-in fan who consents to the measurement (F-08) came through
 * before a purchase or a membership. The database keeps a channel only with
 * that consent and deletes it when the consent goes; whether the consent is
 * to the current text is the caller's to check.
 */

export interface ShortLinkRow {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly createdAt: Date;
  /** Clicks from the start of `since` on. */
  readonly recentClicks: number;
  /** Clicks since the link was made. */
  readonly clicks: number;
}

export type NewShortLink =
  | { readonly kind: 'created'; readonly link: ShortLinkRow }
  | { readonly kind: 'code_taken' }
  | { readonly kind: 'limit' };

/** What a channel was kept for: a purchase or a membership. */
export type OriginTarget =
  | { readonly orderId: string; readonly subscriptionId?: never }
  | { readonly subscriptionId: string; readonly orderId?: never };

/** Running memberships by the channel their member came through; null: not known. */
export interface MembersByChannel {
  readonly channel: Channel | null;
  readonly members: number;
}

/** Payments by channel, day in `timeZone` and currency; null: not known. */
export interface ChannelRevenue {
  readonly channel: Channel | null;
  readonly day: CalendarDate;
  readonly currency: string;
  readonly payments: number;
  readonly gross: bigint;
}

/** The steps from a visit to a membership over some days (F-87). */
export interface Funnel {
  /** Arrivals on the page. */
  readonly visits: number;
  /** Posts shown with their preview only (the frosted glass, F-72). */
  readonly previewViews: number;
  /** Memberships opened: each join opens the checkout or pays with a mandate. */
  readonly checkouts: number;
}

export interface Origins {
  /** The creator's short links, newest first. */
  links(creatorId: string, since: CalendarDate): Promise<ShortLinkRow[]>;
  /** Makes a short link, unless the creator has `max` already or the code is taken. */
  createLink(
    creatorId: string,
    link: { readonly code: string; readonly name: string },
    max: number,
  ): Promise<NewShortLink>;
  /** Deletes a short link with its clicks; false if there is none. */
  deleteLink(creatorId: string, linkId: string): Promise<boolean>;
  /** The short link with this code; null for none. */
  linkByCode(creatorId: string, code: string): Promise<{ id: string; name: string } | null>;
  /** Counts an arrival on the creator's page (F-87). */
  countVisit(creatorId: string, at: Date): Promise<void>;
  /**
   * Visits and preview views on the days from `from` to `to` in Zurich, both
   * included, and the memberships opened from the start of `from` to the end of `to`.
   */
  funnel(creatorId: string, from: CalendarDate, to: CalendarDate): Promise<Funnel>;
  /** Counts a click on the creator's short link; false if it is not theirs. */
  countClick(creatorId: string, linkId: string, at: Date): Promise<boolean>;
  /**
   * Keeps the channel of a purchase or membership of `userId`; false when
   * the database refuses it (no consent, or not the person's own).
   */
  record(
    creatorId: string,
    userId: string,
    target: OriginTarget,
    channel: Channel,
  ): Promise<boolean>;
  /**
   * The channel of each member's newest membership that has one, by person;
   * a member without one is left out.
   */
  ofMembers(creatorId: string, userIds: readonly string[]): Promise<Map<string, Channel>>;
  /** Running memberships (active, payment open or paused) by channel. */
  membersByChannel(creatorId: string): Promise<MembersByChannel[]>;
  /** Payments booked in [from, to) of purchases and memberships, by channel. */
  revenueByChannel(
    creatorId: string,
    from: Date,
    to: Date,
    timeZone: string,
  ): Promise<ChannelRevenue[]>;
}

const SHORT_LINK_CODE_INDEX = 'short_links_creator_id_code_key';

function checkCreator(creatorId: string): void {
  if (!isUuid(creatorId)) throw new RangeError('The origins need a creator id');
}

function checkTimeZone(timeZone: string): void {
  // Throws a RangeError for an unknown zone.
  new Intl.DateTimeFormat('en', { timeZone });
}

function calendarDateOf(date: Date): CalendarDate {
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

function channelOf(kind: ChannelKind | null, name: string | null): Channel | null {
  if (kind === null) return null;
  return kind === 'named' ? namedChannel(name ?? '') : { kind, name: null };
}

function isOriginRefusal(error: unknown): boolean {
  const translated = translateDbError(error);
  return translated instanceof DbRuleViolation && translated.rule === 'saleOriginChange';
}

export function createOrigins(client: PrismaClient): Origins {
  async function linkRows(creatorId: string, since: CalendarDate, linkId: string | null) {
    const rows = await client.$queryRaw<
      { id: string; code: string; name: string; created_at: Date; recent: number; clicks: number }[]
    >`
      SELECT l."id", l."code", l."name", l."created_at",
             COALESCE(sum(d."clicks") FILTER (WHERE d."day" >= ${formatCalendarDate(since)}::date), 0)::int AS "recent",
             COALESCE(sum(d."clicks"), 0)::int AS "clicks"
        FROM "short_links" l
        LEFT JOIN "short_link_click_days" d
          ON d."creator_id" = l."creator_id" AND d."link_id" = l."id"
       WHERE l."creator_id" = ${creatorId}::uuid
         AND (${linkId}::uuid IS NULL OR l."id" = ${linkId}::uuid)
       GROUP BY l."id"
       ORDER BY l."created_at" DESC, l."id" DESC`;
    return rows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      createdAt: row.created_at,
      recentClicks: row.recent,
      clicks: row.clicks,
    }));
  }

  return {
    async links(creatorId, since) {
      checkCreator(creatorId);
      return linkRows(creatorId, since, null);
    },

    async createLink(creatorId, link, max) {
      checkCreator(creatorId);
      if (!isShortLinkCode(link.code)) throw new RangeError('Not the code of a short link');
      const name = namedChannel(link.name).name;
      if (name !== link.name) throw new RangeError('Not the name of a channel');
      return client.$transaction(async (tx) => {
        // One creator's links are made one after the other, so the bound holds.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('short_links'), hashtext(${creatorId}))`;
        if ((await tx.shortLink.count({ where: { creatorId } })) >= max) {
          return { kind: 'limit' as const };
        }
        try {
          const row = await tx.shortLink.create({
            data: { creatorId, code: link.code, name },
            select: { id: true, code: true, name: true, createdAt: true },
          });
          return { kind: 'created' as const, link: { ...row, recentClicks: 0, clicks: 0 } };
        } catch (error) {
          if (isUniqueViolation(error, SHORT_LINK_CODE_INDEX))
            return { kind: 'code_taken' as const };
          throw error;
        }
      });
    },

    async deleteLink(creatorId, linkId) {
      checkCreator(creatorId);
      if (!isUuid(linkId)) return false;
      const { count } = await client.shortLink.deleteMany({ where: { id: linkId, creatorId } });
      return count > 0;
    },

    async linkByCode(creatorId, code) {
      checkCreator(creatorId);
      if (!isShortLinkCode(code)) return null;
      return client.shortLink.findUnique({
        where: { creatorId_code: { creatorId, code } },
        select: { id: true, name: true },
      });
    },

    async countVisit(creatorId, at) {
      checkCreator(creatorId);
      const day = formatCalendarDate(dayOf(PLATFORM_TIME_ZONE, at));
      await client.$executeRaw`
        INSERT INTO "page_visit_days" ("creator_id", "day", "visits")
        VALUES (${creatorId}::uuid, ${day}::date, 1)
        ON CONFLICT ("creator_id", "day") DO UPDATE
          SET "visits" = "page_visit_days"."visits" + 1`;
    },

    async funnel(creatorId, from, to) {
      checkCreator(creatorId);
      const first = formatCalendarDate(from);
      const last = formatCalendarDate(to);
      if (last < first) throw new RangeError('The funnel needs a period');
      const [row] = await client.$queryRaw<
        { visits: number; preview_views: number; checkouts: number }[]
      >`
        SELECT
          (SELECT coalesce(sum("visits"), 0)::int FROM "page_visit_days"
            WHERE "creator_id" = ${creatorId}::uuid
              AND "day" BETWEEN ${first}::date AND ${last}::date) AS "visits",
          (SELECT coalesce(sum("preview_views"), 0)::int FROM "post_view_days"
            WHERE "creator_id" = ${creatorId}::uuid
              AND "day" BETWEEN ${first}::date AND ${last}::date) AS "preview_views",
          (SELECT count(*)::int FROM "subscriptions"
            WHERE "creator_id" = ${creatorId}::uuid
              AND "created_at" >= (${first}::date::timestamp AT TIME ZONE ${PLATFORM_TIME_ZONE})
              AND "created_at" < ((${last}::date + 1)::timestamp AT TIME ZONE ${PLATFORM_TIME_ZONE})
          ) AS "checkouts"`;
      return {
        visits: row?.visits ?? 0,
        previewViews: row?.preview_views ?? 0,
        checkouts: row?.checkouts ?? 0,
      };
    },

    async countClick(creatorId, linkId, at) {
      checkCreator(creatorId);
      if (!isUuid(linkId)) return false;
      const day = formatCalendarDate(dayOf(PLATFORM_TIME_ZONE, at));
      // The join keeps out a link of another creator; one statement adds to the day's row.
      const count = await client.$executeRaw`
        INSERT INTO "short_link_click_days" ("link_id", "creator_id", "day", "clicks")
        SELECT l."id", l."creator_id", ${day}::date, 1
          FROM "short_links" l
         WHERE l."creator_id" = ${creatorId}::uuid AND l."id" = ${linkId}::uuid
        ON CONFLICT ("link_id", "day") DO UPDATE
          SET "clicks" = "short_link_click_days"."clicks" + 1`;
      return count > 0;
    },

    async record(creatorId, userId, target, channel) {
      checkCreator(creatorId);
      if (!isUuid(userId)) throw new RangeError('A channel needs the person');
      const targetId = target.orderId ?? target.subscriptionId;
      if (targetId === undefined || !isUuid(targetId)) {
        throw new RangeError('A channel needs a purchase or a membership');
      }
      const name = channel.kind === 'named' ? namedChannel(channel.name ?? '').name : null;
      try {
        await client.saleOrigin.create({
          data: {
            creatorId,
            userId,
            orderId: target.orderId ?? null,
            subscriptionId: target.subscriptionId ?? null,
            channelKind: channel.kind,
            channelName: name,
          },
          select: { id: true },
        });
        return true;
      } catch (error) {
        if (isOriginRefusal(error)) return false;
        throw error;
      }
    },

    async ofMembers(creatorId, userIds) {
      checkCreator(creatorId);
      const ids = [...new Set(userIds.filter(isUuid))];
      if (ids.length === 0) return new Map();
      const rows = await client.saleOrigin.findMany({
        where: { creatorId, userId: { in: ids }, subscriptionId: { not: null } },
        select: { userId: true, channelKind: true, channelName: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      const found = new Map<string, Channel>();
      for (const row of rows) {
        const channel = channelOf(row.channelKind, row.channelName);
        if (channel !== null && !found.has(row.userId)) found.set(row.userId, channel);
      }
      return found;
    },

    async membersByChannel(creatorId) {
      checkCreator(creatorId);
      const rows = await client.$queryRaw<
        { channel_kind: ChannelKind | null; channel_name: string | null; members: number }[]
      >`
        SELECT so."channel_kind", so."channel_name", count(*)::int AS "members"
          FROM "subscriptions" g
          LEFT JOIN "sale_origins" so
            ON so."creator_id" = g."creator_id" AND so."subscription_id" = g."id"
         WHERE g."creator_id" = ${creatorId}::uuid
           AND g."status" IN ('active', 'past_due', 'paused')
         GROUP BY so."channel_kind", so."channel_name"
         ORDER BY "members" DESC, so."channel_kind", so."channel_name"`;
      return rows.map((row) => ({
        channel: channelOf(row.channel_kind, row.channel_name),
        members: row.members,
      }));
    },

    async revenueByChannel(creatorId, from, to, timeZone) {
      checkCreator(creatorId);
      checkTimeZone(timeZone);
      if (!(from < to)) throw new RangeError('The period must end after it starts');
      const rows = await client.$queryRaw<
        {
          channel_kind: ChannelKind | null;
          channel_name: string | null;
          day: Date;
          currency: string;
          payments: number;
          gross: bigint;
        }[]
      >`
        SELECT COALESCE(so."channel_kind", sm."channel_kind") AS "channel_kind",
               COALESCE(so."channel_name", sm."channel_name") AS "channel_name",
               (b."created_at" AT TIME ZONE ${timeZone})::date AS "day",
               e."currency", count(*)::int AS "payments", sum(e."amount")::bigint AS "gross"
          FROM "ledger_transactions" b
          JOIN "ledger_entries" e
            ON e."creator_id" = b."creator_id" AND e."transaction_id" = b."id"
           AND e."account" = 'processor_balance'
          LEFT JOIN "orders" o ON o."creator_id" = b."creator_id" AND o."payment_id" = b."id"
          LEFT JOIN "subscription_payments" sp
            ON sp."creator_id" = b."creator_id" AND sp."payment_id" = b."id"
          LEFT JOIN "sale_origins" so ON so."creator_id" = b."creator_id" AND so."order_id" = o."id"
          LEFT JOIN "sale_origins" sm
            ON sm."creator_id" = b."creator_id" AND sm."subscription_id" = sp."subscription_id"
         WHERE b."creator_id" = ${creatorId}::uuid AND b."kind" = 'payment'
           AND (o."id" IS NOT NULL OR sp."id" IS NOT NULL)
           AND b."created_at" >= ${from} AND b."created_at" < ${to}
         GROUP BY 1, 2, 3, 4
         ORDER BY 1, 2, 3, 4`;
      return rows.map((row) => ({
        channel: channelOf(row.channel_kind, row.channel_name),
        day: calendarDateOf(row.day),
        currency: row.currency,
        payments: row.payments,
        gross: row.gross,
      }));
    },
  };
}
