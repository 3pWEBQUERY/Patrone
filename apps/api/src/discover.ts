import { z } from 'zod';
import type { AccessControl } from '@aera/access';
import type { Database, ListedPage } from '@aera/db';
import {
  ANONYMOUS,
  compareRecent,
  CREATOR_TYPES,
  PLATFORM_TIME_ZONE,
  plainText,
  recommend,
  todayIn,
  type CalendarDate,
  type CreatorType,
  type Signals,
  type Viewer,
} from '@aera/domain';
import { messages } from '@aera/i18n';
import { liveAt } from './posts.js';

/**
 * The discovery feed of the start page and of «Entdecken» (F-02, F-29).
 *
 * - Without consent to the measurement (F-08) the order is «last active
 *   first» and nothing about the person is read or kept.
 * - With consent it is the person's recommendation, built only from the
 *   signals the domain names (packages/domain, discovery).
 * - A card shows what the template's card shows; the profile preview adds
 *   «Über mich» and the newest post a guest may read, as the one access
 *   check answers for a guest. Nothing locked reaches either.
 */

export const discoverCard = z.object({
  creatorId: z.string(),
  address: z.string(),
  name: z.string(),
  tagline: z.string(),
  /** Empty for none. */
  city: z.string(),
  types: z.array(z.enum(CREATOR_TYPES)),
  /** Checked pictures only, as the page shows them. */
  avatar: z.object({ id: z.string() }).nullable(),
  cover: z.object({ id: z.string() }).nullable(),
});
export type DiscoverCard = z.infer<typeof discoverCard>;

export const discoverFeedView = z.object({
  cards: z.array(discoverCard),
  /** Where the next page starts; null at the end. */
  next: z.number().int().nullable(),
  /** How many pages the feed finds in all. */
  total: z.number().int(),
  /** The order is the person's recommendation (with consent), not «last active first». */
  personal: z.boolean(),
  /** Which of these cards are on the person's watch list; none for guests. */
  saved: z.array(z.string()),
});

export const discoverProfileView = discoverCard.extend({
  about: z.string(),
  /** The newest post a guest may read on the page; null for none. */
  newestPost: z
    .object({
      id: z.string(),
      kind: z.string(),
      title: z.string(),
      /** The start of the part above the mark, on one line; empty for none. */
      excerpt: z.string(),
      publishedAt: z.date(),
    })
    .nullable(),
  /** Whether it is on the person's watch list; false for guests. */
  saved: z.boolean(),
});

export function cardOf(page: ListedPage): DiscoverCard {
  return {
    creatorId: page.creatorId,
    address: page.slug,
    name: page.name,
    tagline: page.tagline,
    city: page.city,
    types: [...page.types],
    avatar: page.avatarId === null ? null : { id: page.avatarId },
    cover: page.coverId === null ? null : { id: page.coverId },
  };
}

/** Today in the platform's time zone, for the age of the owners. */
export function platformToday(now: Date): CalendarDate {
  return todayIn(PLATFORM_TIME_ZONE, now);
}

/**
 * The categories whose name holds the text, in any language of the
 * interface: «musik» and «music» both find music (template: the search
 * also looks at the category).
 */
export function typesNamed(text: string): CreatorType[] {
  const needle = text.trim().toLocaleLowerCase('de-CH');
  if (needle === '') return [];
  return CREATOR_TYPES.filter((type) =>
    Object.values(messages).some((locale) =>
      locale.onboarding.types[type].name.toLocaleLowerCase('de-CH').includes(needle),
    ),
  );
}

/** The person's signals for the recommendation, read only with consent. */
export async function signalsOf(
  db: Database,
  access: AccessControl,
  userId: string,
): Promise<Signals> {
  const viewer: Viewer = { kind: 'user', userId };
  const [learned, watchlist, holdings] = await Promise.all([
    db.discovery.learned(userId),
    db.discovery.watchlist(userId),
    access.holdingsOf(viewer),
  ]);
  const saved = new Set(watchlist);
  const memberOf = new Set(
    holdings.filter((held) => held.resourceType === 'tier').map((held) => held.creatorId),
  );
  const alsoChosen = await access.chosenTogether(viewer, [...saved, ...memberOf]);
  return {
    viewedCreators: learned.viewedCreators,
    viewedCategories: learned.viewedCategories,
    saved,
    memberOf,
    alsoChosen,
  };
}

/** Whether the person consents to the measurement (F-08), which the recommendation needs. */
export async function consents(db: Database, userId: string): Promise<boolean> {
  const details = await db.onboarding.personalDetails(userId);
  return details?.measurementConsent != null;
}

/**
 * The listed pages in the feed's order: the person's recommendation, or
 * «last active first». The categories of pages the person knows come from
 * those pages themselves, so a narrowed feed still leans the same way.
 */
export async function ordered(
  db: Database,
  pages: readonly ListedPage[],
  signals: Signals | null,
  today: CalendarDate,
  now: Date,
): Promise<ListedPage[]> {
  if (signals === null) return [...pages].sort(compareRecent);
  const known = new Set([...signals.viewedCreators.keys(), ...signals.saved, ...signals.memberOf]);
  const typed = new Map(pages.map((page) => [page.creatorId, page.types]));
  const missing = [...known].filter((id) => !typed.has(id));
  if (missing.length > 0) {
    for (const page of await db.discovery.listedByIds(missing, today, now)) {
      typed.set(page.creatorId, page.types);
    }
  }
  const byId = new Map(pages.map((page) => [page.creatorId, page]));
  return recommend(pages, signals, (id) => typed.get(id) ?? []).flatMap((candidate) => {
    const page = byId.get(candidate.creatorId);
    return page === undefined ? [] : [page];
  });
}

/** How many of a creator's newest live posts the preview asks the access check about. */
const PREVIEW_POSTS = 20;

/** The longest excerpt of a post in the preview, in characters as people count them. */
export const PREVIEW_EXCERPT_MAX = 280;

/**
 * The start of a post's part above the mark, on one line: the template shows
 * a few sentences of the public post under its title. Cut at a word where
 * one is near, with an ellipsis.
 */
export function excerptOf(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  const characters = [...line];
  if (characters.length <= PREVIEW_EXCERPT_MAX) return line;
  const cut = characters.slice(0, PREVIEW_EXCERPT_MAX - 1).join('');
  const space = cut.lastIndexOf(' ');
  const end = space >= cut.length - 40 && space > 0 ? cut.slice(0, space) : cut;
  return `${end.replace(/[\s,;:.–-]+$/u, '')}…`;
}

/**
 * The newest post of the page that a guest may read, as the one access
 * check answers; only its title, kind, date and the start of the part above
 * the mark leave here, never the part below it.
 */
export async function newestOpenPost(
  db: Database,
  access: AccessControl,
  creatorId: string,
  now: Date,
): Promise<z.infer<typeof discoverProfileView>['newestPost']> {
  const tenant = db.forCreator(creatorId);
  const posts = await tenant.post.findMany({
    where: { AND: [{ lockedAt: null }, liveAt(now)] },
    select: { id: true, kind: true, title: true, freeBody: true, publishedAt: true },
    orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
    take: PREVIEW_POSTS,
  });
  const decisions = await access.canAccessMany(
    ANONYMOUS,
    creatorId,
    'post',
    posts.map((post) => post.id),
  );
  for (const post of posts) {
    // A live post always has its time; the check only narrows the type.
    if (decisions.get(post.id)?.allowed === true && post.publishedAt !== null) {
      return {
        id: post.id,
        kind: post.kind,
        title: post.title,
        // The start without its marks (§31 part 3c): the card shows plain text.
        excerpt: excerptOf(plainText(post.freeBody)),
        publishedAt: post.publishedAt,
      };
    }
  }
  return null;
}
