import {
  adultBornBy,
  CREATOR_TYPES,
  listingProblem,
  type CalendarDate,
  type CreatorType,
} from '@aera/domain';
import { Prisma, type PrismaClient } from './generated/prisma/client.js';
import { isCheckViolation } from './errors.js';
import { isUuid } from './tenant.js';

/**
 * The discovery feed (F-02, F-29): which pages are listed, a person's watch
 * list and what the feed learns from them with their consent.
 *
 * Which pages are listed is decided by `listingProblem` (packages/domain);
 * the statement below only narrows the rows it reads. A page is read with
 * its creator's own rows: every joined row names the same creator
 * (CLAUDE.md, rule 4). Its owner is the first person who opened it, as in
 * onboarding.ts. Only what a card shows leaves this module: never a post,
 * and never anything of the owner but whether the page may be listed.
 */

/** A page as the feed shows it. */
export interface ListedPage {
  readonly creatorId: string;
  /** The address on the platform domain. */
  readonly slug: string;
  readonly name: string;
  readonly tagline: string;
  /** Empty for none. */
  readonly city: string;
  readonly types: readonly CreatorType[];
  /** Profile and cover picture, only once checked and not removed. */
  readonly avatarId: string | null;
  readonly coverId: string | null;
  readonly publishedAt: Date;
  /** When the newest public post went out; null without one. */
  readonly lastPublicPostAt: Date | null;
}

/** A listed page with its «Über mich», for the profile preview. */
export interface ListedProfile extends ListedPage {
  readonly about: string;
}

/** What the feed narrows the listed pages to. */
export interface ListingQuery {
  /** The day in the platform's time zone: owners must be 18 on it. */
  readonly today: CalendarDate;
  /** Posts live and public at this moment count as the newest. */
  readonly now: Date;
  /** One category; null for all of them, «other» included. */
  readonly category: CreatorType | null;
  /**
   * Text typed in the search, trimmed and not empty, found in the name, the
   * tagline or the city; null for no search.
   */
  readonly text: string | null;
  /** Categories whose name in the reader's language holds the text. */
  readonly textTypes: readonly CreatorType[];
}

/** What a person did in the feed, kept only with consent (F-08). */
export type DiscoverySignalInput =
  | { readonly kind: 'profile'; readonly creatorId: string }
  | { readonly kind: 'category'; readonly creatorType: CreatorType };

/** What the feed learned from one person: how often per page and category. */
export interface LearnedSignals {
  readonly viewedCreators: ReadonlyMap<string, number>;
  readonly viewedCategories: ReadonlyMap<CreatorType, number>;
}

/** How many of a person's newest signals the recommendation reads. */
export const SIGNALS_READ = 500;

export interface Discovery {
  /** Every listed page that the query finds, in no particular order. */
  listed(query: ListingQuery): Promise<ListedPage[]>;
  /** Those of these pages that are listed, in no particular order. */
  listedByIds(ids: readonly string[], today: CalendarDate, now: Date): Promise<ListedPage[]>;
  /** A listed page by its address, with its «Über mich»; null if not listed. */
  profile(slug: string, today: CalendarDate, now: Date): Promise<ListedProfile | null>;

  /** The person's watch list, the newest first. */
  watchlist(userId: string): Promise<string[]>;
  /** Puts a creator on the watch list; false if it was there already. */
  save(userId: string, creatorId: string, at: Date): Promise<boolean>;
  /** Takes a creator off the watch list; false if it was not there. */
  unsave(userId: string, creatorId: string): Promise<boolean>;
  /** Takes over the watch list of a device; returns how many were new. */
  merge(userId: string, creatorIds: readonly string[], at: Date): Promise<number>;

  /**
   * Keeps what the person did, if they consent to the measurement (F-08);
   * false, and nothing kept, if they do not.
   */
  record(userId: string, signal: DiscoverySignalInput, at: Date): Promise<boolean>;
  /** The person's newest signals, summed ({@link SIGNALS_READ}). */
  learned(userId: string): Promise<LearnedSignals>;
  /** Deletes what the feed learned from the person; returns how many. */
  forget(userId: string): Promise<number>;
}

interface Row {
  creator_id: string;
  slug: string;
  name: string;
  tagline: string;
  city: string;
  about: string;
  types: string[];
  avatar_id: string | null;
  cover_id: string | null;
  published_at: Date | null;
  discoverable: boolean;
  page_locked_at: Date | null;
  winding_down: boolean;
  owner_locked_at: Date | null;
  owner_deleted: boolean | null;
  owner_birth_date: Date | null;
  last_public_post_at: Date | null;
}

/** The narrowing of one read; null fields do not narrow. */
interface Narrowing {
  readonly ids: readonly string[] | null;
  readonly slug: string | null;
  readonly category: CreatorType | null;
  readonly pattern: string | null;
  readonly textTypes: readonly CreatorType[];
  readonly withAbout: boolean;
}

const CREATOR_TYPE_SET: ReadonlySet<string> = new Set(CREATOR_TYPES);

/** A LIKE pattern that finds the text anywhere, with its wildcards escaped. */
export function containsPattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

const calendarDateOf = (date: Date): CalendarDate => ({
  year: date.getUTCFullYear(),
  month: date.getUTCMonth() + 1,
  day: date.getUTCDate(),
});

const dateText = ({ year, month, day }: CalendarDate) =>
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

/** The page's closure that is open: it runs out (section 20a, F-13). */
const OPEN_CLOSURE = Prisma.sql`
  SELECT 1 FROM "page_closures" pc
   WHERE pc."creator_id" = c."id" AND pc."withdrawn_at" IS NULL AND pc."completed_at" IS NULL`;

export function createDiscovery(client: PrismaClient): Discovery {
  async function read(narrowing: Narrowing, today: CalendarDate, now: Date): Promise<Row[]> {
    const ids = narrowing.ids === null ? null : narrowing.ids.filter(isUuid);
    if (ids !== null && ids.length === 0) return [];
    const bornBy = dateText(adultBornBy(today));
    // One bound statement; every value is a parameter. CLAUDE.md, rule 4:
    // the page, its owner and its posts are joined on the creator's id.
    return client.$queryRaw<Row[]>`
      SELECT c."id" AS "creator_id", c."slug", pg."name", pg."tagline", pg."city",
             CASE WHEN ${narrowing.withAbout} THEN pg."about" ELSE '' END AS "about",
             c."types"::text[] AS "types",
             -- Pictures only once checked, as the page shows them (page-view.ts).
             (SELECT a."id" FROM "media" a
               WHERE a."id" = pg."avatar_id" AND a."creator_id" = c."id"
                 AND a."status" = 'ready' AND a."deleted_at" IS NULL) AS "avatar_id",
             (SELECT v."id" FROM "media" v
               WHERE v."id" = pg."cover_id" AND v."creator_id" = c."id"
                 AND v."status" = 'ready' AND v."deleted_at" IS NULL) AS "cover_id",
             pg."published_at", pg."discoverable",
             c."locked_at" AS "page_locked_at",
             EXISTS (${OPEN_CLOSURE}) AS "winding_down",
             o."locked_at" AS "owner_locked_at",
             o."anonymized_at" IS NOT NULL AS "owner_deleted",
             o."birth_date" AS "owner_birth_date",
             lp."at" AS "last_public_post_at"
        FROM "creators" c
        JOIN "pages" pg ON pg."creator_id" = c."id"
        LEFT JOIN LATERAL (
             SELECT u."locked_at", u."anonymized_at", u."birth_date"
               FROM "creator_members" m
               JOIN "users" u ON u."id" = m."user_id"
              WHERE m."creator_id" = c."id" AND m."role" = 'owner'
              ORDER BY m."created_at" ASC, m."user_id" ASC
              LIMIT 1) o ON true
        LEFT JOIN LATERAL (
             -- A scheduled post carries its time in published_at too (check).
             SELECT max(p."published_at") AS "at"
               FROM "posts" p
              WHERE p."creator_id" = c."id"
                AND p."deleted_at" IS NULL AND p."locked_at" IS NULL
                AND (p."status" = 'published'
                     OR (p."status" = 'scheduled' AND p."publish_at" <= ${now}))
                AND EXISTS (
                     SELECT 1 FROM "post_access_rules" r
                      WHERE r."post_id" = p."id" AND r."creator_id" = p."creator_id"
                        AND r."superseded_at" IS NULL AND r."kind" = 'public'
                        AND (r."available_from" IS NULL OR r."available_from" <= ${now}))) lp ON true
       WHERE pg."published_at" IS NOT NULL
         AND pg."discoverable"
         AND c."locked_at" IS NULL
         AND o."anonymized_at" IS NULL
         AND o."locked_at" IS NULL
         AND o."birth_date" <= ${bornBy}::date
         -- A page that runs out is for its members only (section 20a, F-13).
         AND NOT EXISTS (${OPEN_CLOSURE})
         AND (${ids}::uuid[] IS NULL OR c."id" = ANY(${ids}::uuid[]))
         AND (${narrowing.slug}::text IS NULL OR c."slug" = ${narrowing.slug}::text)
         AND (${narrowing.category}::text IS NULL
              OR ${narrowing.category}::text::"creator_type" = ANY(c."types"))
         AND (${narrowing.pattern}::text IS NULL
              OR pg."name" ILIKE ${narrowing.pattern}::text
              OR pg."tagline" ILIKE ${narrowing.pattern}::text
              OR pg."city" ILIKE ${narrowing.pattern}::text
              OR c."types" && ${[...narrowing.textTypes]}::text[]::"creator_type"[])`;
  }

  /** The rows that the rule of the domain lists, as the feed shows them. */
  function listedOf(rows: readonly Row[], today: CalendarDate): ListedProfile[] {
    const pages: ListedProfile[] = [];
    for (const row of rows) {
      const problem = listingProblem(
        {
          publishedAt: row.published_at,
          discoverable: row.discoverable,
          pageLockedAt: row.page_locked_at,
          ownerLockedAt: row.owner_locked_at,
          ownerDeleted: row.owner_deleted ?? false,
          ownerBirthDate:
            row.owner_birth_date === null ? null : calendarDateOf(row.owner_birth_date),
          windingDown: row.winding_down,
        },
        today,
      );
      if (problem !== null || row.published_at === null) continue;
      pages.push({
        creatorId: row.creator_id,
        slug: row.slug,
        name: row.name,
        tagline: row.tagline,
        city: row.city,
        about: row.about,
        types: row.types.filter((type): type is CreatorType => CREATOR_TYPE_SET.has(type)),
        avatarId: row.avatar_id,
        coverId: row.cover_id,
        publishedAt: row.published_at,
        lastPublicPostAt: row.last_public_post_at,
      });
    }
    return pages;
  }

  const withoutAbout = ({ about: _about, ...page }: ListedProfile): ListedPage => page;

  return {
    async listed(query) {
      const text = query.text?.trim() ?? '';
      const rows = await read(
        {
          ids: null,
          slug: null,
          category: query.category,
          pattern: text === '' ? null : containsPattern(text),
          textTypes: text === '' ? [] : query.textTypes,
          withAbout: false,
        },
        query.today,
        query.now,
      );
      return listedOf(rows, query.today).map(withoutAbout);
    },

    async listedByIds(ids, today, now) {
      const rows = await read(
        { ids, slug: null, category: null, pattern: null, textTypes: [], withAbout: false },
        today,
        now,
      );
      return listedOf(rows, today).map(withoutAbout);
    },

    async profile(slug, today, now) {
      const rows = await read(
        { ids: null, slug, category: null, pattern: null, textTypes: [], withAbout: true },
        today,
        now,
      );
      return listedOf(rows, today)[0] ?? null;
    },

    async watchlist(userId) {
      if (!isUuid(userId)) return [];
      const rows = await client.watchlistEntry.findMany({
        where: { userId },
        select: { creatorId: true },
        orderBy: [{ createdAt: 'desc' }, { creatorId: 'asc' }],
      });
      return rows.map((row) => row.creatorId);
    },

    async save(userId, creatorId, at) {
      if (!isUuid(userId) || !isUuid(creatorId)) return false;
      const { count } = await client.watchlistEntry.createMany({
        data: [{ userId, creatorId, createdAt: at }],
        skipDuplicates: true,
      });
      return count === 1;
    },

    async unsave(userId, creatorId) {
      if (!isUuid(userId) || !isUuid(creatorId)) return false;
      const { count } = await client.watchlistEntry.deleteMany({ where: { userId, creatorId } });
      return count === 1;
    },

    async merge(userId, creatorIds, at) {
      if (!isUuid(userId)) return 0;
      const ids = [...new Set(creatorIds.filter(isUuid))];
      if (ids.length === 0) return 0;
      const { count } = await client.watchlistEntry.createMany({
        data: ids.map((creatorId) => ({ userId, creatorId, createdAt: at })),
        skipDuplicates: true,
      });
      return count;
    },

    async record(userId, signal, at) {
      if (!isUuid(userId)) return false;
      if (signal.kind === 'profile' && !isUuid(signal.creatorId)) return false;
      const consenting = await client.user.count({
        where: { id: userId, measurementConsentedAt: { not: null }, anonymizedAt: null },
      });
      if (consenting === 0) return false;
      try {
        await client.discoverySignal.create({
          data:
            signal.kind === 'profile'
              ? { userId, kind: 'profile', creatorId: signal.creatorId, createdAt: at }
              : { userId, kind: 'category', creatorType: signal.creatorType, createdAt: at },
        });
        return true;
      } catch (error) {
        // The consent was withdrawn in the meantime (trigger).
        if (isCheckViolation(error, /need the consent to the measurement/)) return false;
        throw error;
      }
    },

    async learned(userId) {
      const viewedCreators = new Map<string, number>();
      const viewedCategories = new Map<CreatorType, number>();
      if (!isUuid(userId)) return { viewedCreators, viewedCategories };
      const rows = await client.discoverySignal.findMany({
        where: { userId },
        select: { creatorId: true, creatorType: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: SIGNALS_READ,
      });
      for (const { creatorId, creatorType } of rows) {
        if (creatorId !== null) {
          viewedCreators.set(creatorId, (viewedCreators.get(creatorId) ?? 0) + 1);
        }
        if (creatorType !== null) {
          viewedCategories.set(creatorType, (viewedCategories.get(creatorType) ?? 0) + 1);
        }
      }
      return { viewedCreators, viewedCategories };
    },

    async forget(userId) {
      if (!isUuid(userId)) return 0;
      const { count } = await client.discoverySignal.deleteMany({ where: { userId } });
      return count;
    },
  };
}
