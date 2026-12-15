import { DISCOVERY_CATEGORIES, type CreatorType, type DiscoveryCategory } from '@aera/domain';
import { defaultLocale, type Locale } from '@aera/i18n/locale';
import { localizedHref } from '../../i18n/paths';
import { avatarSource, coverSources } from '../page/model';

/**
 * The discovery feed as the API describes it (apps/api/src/discover.ts):
 * real creators only, the pages that are published, listed and not locked
 * (F-29). The examples of the start page live in components/home/examples.ts.
 */

export const DISCOVER_PATH = '/entdecken';
/** Cards on the start page: a selection; «Alle ansehen» opens the feed. */
export const HOME_FEED_SIZE = 8;
/** Cards per «Mehr laden» on /entdecken. */
export const DISCOVER_PAGE_SIZE = 12;
/** As the API: GET /v1/discover?q takes at most this many characters. */
export const DISCOVER_QUERY_MAX_LENGTH = 100;
/** How long typing rests before the feed asks the server. */
export const SEARCH_DEBOUNCE_MS = 250;

export interface DiscoverCard {
  readonly creatorId: string;
  readonly address: string;
  readonly name: string;
  readonly tagline: string;
  /** Empty for none: the place is optional (F-29). */
  readonly city: string;
  readonly types: readonly CreatorType[];
  readonly avatar: { readonly id: string } | null;
  readonly cover: { readonly id: string } | null;
}

export interface DiscoverFeed {
  readonly cards: readonly DiscoverCard[];
  /** The offset of the next part; null at the end. */
  readonly next: number | null;
  readonly total: number;
  /** The order follows the person's recommendation (consent, F-08). */
  readonly personal: boolean;
  /** The shown cards on the person's watch list. */
  readonly saved: readonly string[];
}

export interface DiscoverProfile extends DiscoverCard {
  readonly about: string;
  readonly newestPost: {
    readonly id: string;
    readonly kind: string;
    readonly title: string;
    readonly excerpt: string;
    readonly publishedAt: string;
  } | null;
  readonly saved: boolean;
}

export interface WatchlistView {
  readonly cards: readonly DiscoverCard[];
}

/** The personal recommendation of the signed-in person (F-08, F-29). */
export const RECOMMENDATION_API = '/v1/me/recommendation';

/** Where the switch lives: «Daten» in the account, at its card. */
export const RECOMMENDATION_SETTINGS_ID = 'empfehlung';

export interface RecommendationView {
  readonly enabled: boolean;
  readonly version: string | null;
}

/** «Alle» or one creator type of the onboarding; «Etwas anderes» only under «Alle». */
export type CategoryFilter = DiscoveryCategory | 'all';
export const CATEGORY_FILTERS: readonly CategoryFilter[] = ['all', ...DISCOVERY_CATEGORIES];

/** The icon of each filter: the template's where a type matches one, line icons for the rest. */
export const CATEGORY_ICONS = {
  all: 'compass',
  streamer: 'live',
  video: 'mic',
  music: 'music',
  art: 'art',
  text: 'pen',
  knowledge: 'doc',
  community: 'people',
} as const satisfies Record<CategoryFilter, string>;

export function isCategoryFilter(value: unknown): value is CategoryFilter {
  return typeof value === 'string' && (CATEGORY_FILTERS as readonly string[]).includes(value);
}

export interface FeedQuery {
  readonly q: string;
  readonly category: CategoryFilter;
}

export const NO_FILTER: FeedQuery = { q: '', category: 'all' };

/** The text as the API reads it: one line, trimmed, at most the API's length. */
export function searchText(value: string): string {
  return [...value.replace(/\s+/g, ' ').trim()].slice(0, DISCOVER_QUERY_MAX_LENGTH).join('');
}

/** GET /v1/discover for this filter and part of the feed. */
export function feedPath(query: FeedQuery, offset: number, limit: number): string {
  const params = new URLSearchParams();
  const q = searchText(query.q);
  if (q !== '') params.set('q', q);
  if (query.category !== 'all') params.set('category', query.category);
  if (offset > 0) params.set('offset', String(offset));
  params.set('limit', String(limit));
  return `/v1/discover?${params.toString()}`;
}

/** The address of /entdecken for a filter, as people share it, in the page's language (F-31). */
export function discoverHref(query: FeedQuery, locale: Locale = defaultLocale): string {
  const params = new URLSearchParams();
  const q = searchText(query.q);
  if (q !== '') params.set('suche', q);
  if (query.category !== 'all') params.set('kategorie', query.category);
  const search = params.toString();
  return localizedHref(search === '' ? DISCOVER_PATH : `${DISCOVER_PATH}?${search}`, locale);
}

/** The filter in the address of /entdecken; anything unknown is ignored. */
export function queryFromSearch(params: {
  readonly suche?: string | string[] | undefined;
  readonly kategorie?: string | string[] | undefined;
}): FeedQuery {
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const category = first(params.kategorie);
  return {
    q: searchText(first(params.suche) ?? ''),
    category: isCategoryFilter(category) ? category : 'all',
  };
}

/** The type shown on the card: the first of the creator's that the feed knows. */
export function cardCategory(card: Pick<DiscoverCard, 'types'>): CreatorType | null {
  return card.types[0] ?? null;
}

/** The card's picture: the cover, else the profile picture; null for neither. */
export function cardPicture(
  card: Pick<DiscoverCard, 'creatorId' | 'avatar' | 'cover'>,
): { readonly src: string; readonly srcSet?: string } | null {
  if (card.cover !== null) return coverSources(card.creatorId, card.cover.id);
  if (card.avatar !== null) return { src: avatarSource(card.creatorId, card.avatar.id) };
  return null;
}

// ── The watch list on the device (F-29: without an account) ───────────────

export const DEVICE_WATCHLIST_KEY = 'aera-merkliste';
/** As the API takes them in one go (GET /v1/discover/cards). */
export const DEVICE_WATCHLIST_MAX = 100;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The storage a browser offers; null where it is blocked. */
export type DeviceStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** The creators saved on this device, the newest first; nothing that is not an id. */
export function readDeviceWatchlist(storage: DeviceStorage | null): string[] {
  if (storage === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(storage.getItem(DEVICE_WATCHLIST_KEY) ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const ids = parsed.filter((id): id is string => typeof id === 'string' && UUID.test(id));
  return [...new Set(ids.map((id) => id.toLowerCase()))].slice(0, DEVICE_WATCHLIST_MAX);
}

/** Stores the list; false where the browser refuses (then it lasts for the visit). */
export function writeDeviceWatchlist(
  storage: DeviceStorage | null,
  ids: readonly string[],
): boolean {
  if (storage === null) return false;
  try {
    if (ids.length === 0) storage.removeItem(DEVICE_WATCHLIST_KEY);
    else storage.setItem(DEVICE_WATCHLIST_KEY, JSON.stringify(ids.slice(0, DEVICE_WATCHLIST_MAX)));
    return true;
  } catch {
    return false;
  }
}

/** Saves or removes one creator: a new one goes first, the oldest falls off at the limit. */
export function toggled(ids: readonly string[], id: string, save: boolean): string[] {
  const rest = ids.filter((entry) => entry !== id);
  return save ? [id, ...rest].slice(0, DEVICE_WATCHLIST_MAX) : rest;
}

/** The browser's local storage, or null where it is blocked (private modes, settings). */
export function browserStorage(): DeviceStorage | null {
  try {
    const storage = window.localStorage;
    const probe = `${DEVICE_WATCHLIST_KEY}-probe`;
    storage.setItem(probe, '1');
    storage.removeItem(probe);
    return storage;
  } catch {
    return null;
  }
}
