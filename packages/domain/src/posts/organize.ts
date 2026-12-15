import { singleLine } from '../creator/page';

/**
 * Keywords, collections and search over the posts of a creator (PRD I-5).
 * No template shows them (F-06); the limits keep stored values in bounds and
 * are named in the report of section 10.
 */

const lengthOf = (text: string) => [...text].length;

// ── Keywords ───────────────────────────────────────────────────────────

export const TAG_MAX_LENGTH = 30;
export const TAGS_PER_POST_MAX = 10;

/**
 * Letters and digits of any script, with spaces, hyphens and underscores
 * between them. A leading «#» is the way people write keywords and is not
 * part of one.
 */
const TAG_PATTERN = /^[\p{L}\p{N}](?:[\p{L}\p{N} _-]*[\p{L}\p{N}])?$/u;

/** A keyword as stored and shown: one line, without a leading «#». */
export function normalizeTag(value: string): string {
  return singleLine(value).replace(/^#+/u, '').trim().normalize('NFC');
}

/**
 * The key two keywords are the same by: «Analog» and «analog» are one
 * keyword. A filter asks for the key.
 */
export function tagKey(tag: string): string {
  return normalizeTag(tag).toLocaleLowerCase('de-CH');
}

/** Keywords typed as one line, separated by commas. */
export function tagsFromText(text: string): string[] {
  return text
    .split(/[,\n]/u)
    .map(normalizeTag)
    .filter((tag) => tag !== '');
}

export type TagProblem = 'too_many' | 'too_long' | 'invalid' | 'repeated';

export function tagsProblem(tags: readonly string[]): TagProblem | null {
  if (tags.length > TAGS_PER_POST_MAX) return 'too_many';
  for (const tag of tags) {
    if (lengthOf(tag) > TAG_MAX_LENGTH) return 'too_long';
    if (tag !== normalizeTag(tag) || !TAG_PATTERN.test(tag)) return 'invalid';
  }
  return new Set(tags.map(tagKey)).size === tags.length ? null : 'repeated';
}

// ── Collections ────────────────────────────────────────────────────────

export const COLLECTION_TITLE_MAX_LENGTH = 60;
export const COLLECTION_DESCRIPTION_MAX_LENGTH = 280;
/** Enough to order a large archive, few enough to show them all as filters. */
export const COLLECTIONS_MAX = 30;

export type CollectionTitleProblem = 'empty' | 'too_long';

export function collectionTitleProblem(title: string): CollectionTitleProblem | null {
  const trimmed = singleLine(title);
  if (trimmed === '') return 'empty';
  return lengthOf(trimmed) > COLLECTION_TITLE_MAX_LENGTH ? 'too_long' : null;
}

export function collectionDescriptionProblem(description: string): 'too_long' | null {
  return lengthOf(description.trim()) > COLLECTION_DESCRIPTION_MAX_LENGTH ? 'too_long' : null;
}

// ── Search ─────────────────────────────────────────────────────────────

export const SEARCH_MAX_LENGTH = 100;
export const SEARCH_TERMS_MAX = 8;
const TERM_MAX_LENGTH = 40;

/**
 * The words of a search, as the database compares them: letters and digits
 * only, in lower case, each matching words that begin with it. Anything
 * else separates words, so no input reaches the query as syntax.
 */
export function searchTerms(query: string): string[] {
  const words = query
    .normalize('NFC')
    .toLocaleLowerCase('de-CH')
    .match(/[\p{L}\p{N}]+/gu);
  if (words === null) return [];
  return [...new Set(words.map((word) => [...word].slice(0, TERM_MAX_LENGTH).join('')))].slice(
    0,
    SEARCH_TERMS_MAX,
  );
}

/** The terms as a Postgres text-search query: every word, each as a prefix. */
export function prefixQuery(terms: readonly string[]): string {
  return terms.map((term) => `${term}:*`).join(' & ');
}

// ── Series (I-5, F-47) ────────────────────────────────────────────────

/**
 * A collection lists its posts newest first. A series is a collection with
 * an order the creator sets: fans see «Teil 2 von 5» and go on with
 * «Nächster Teil». The kind is chosen when the collection is made.
 */
export const COLLECTION_KINDS = ['collection', 'series'] as const;
export type CollectionKind = (typeof COLLECTION_KINDS)[number];

export function isCollectionKind(value: string): value is CollectionKind {
  return (COLLECTION_KINDS as readonly string[]).includes(value);
}

/** Where a post stands in a series, as one reader finds it. */
export interface SeriesPart {
  /** Counted from 1. */
  readonly part: number;
  readonly parts: number;
  /** The part after it; null for the last. */
  readonly next: string | null;
}

/**
 * The place of a post among the parts a reader finds, in the creator's
 * order. Parts a reader does not find (hidden from them) are not counted,
 * so that the numbers do not tell of them; null if the post is not among
 * them.
 */
export function seriesPart(parts: readonly string[], postId: string): SeriesPart | null {
  const at = parts.indexOf(postId);
  if (at < 0) return null;
  return { part: at + 1, parts: parts.length, next: parts[at + 1] ?? null };
}

export type SeriesOrderProblem = 'stale';

/** A new order holds each part of the series once, and no other post. */
export function seriesOrderProblem(
  current: readonly string[],
  wanted: readonly string[],
): SeriesOrderProblem | null {
  if (wanted.length !== current.length || new Set(wanted).size !== wanted.length) return 'stale';
  const known = new Set(current);
  return wanted.every((id) => known.has(id)) ? null : 'stale';
}
