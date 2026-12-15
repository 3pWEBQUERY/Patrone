import type { PostBody } from './posts';

/**
 * The length of the teaser (PRD M-7, F-44): for a post without the paywall
 * mark, how much of the start a fan without access reads. With a mark, the
 * text above it is the teaser and this setting has no effect (V-3, M-2).
 * The cut is made on the server for each refused reader, so what lies
 * beyond it never leaves the server (CLAUDE.md, rule 4).
 */

export const TEASER_LENGTHS = ['none', 'short', 'long'] as const;
export type TeaserLength = (typeof TEASER_LENGTHS)[number];

export function isTeaserLength(value: string): value is TeaserLength {
  return (TEASER_LENGTHS as readonly string[]).includes(value);
}

/** About how many characters each length lets through (F-44). */
export const TEASER_CHARACTERS: Readonly<Record<Exclude<TeaserLength, 'none'>, number>> = {
  short: 200,
  long: 500,
};

/** A teaser never shows more than this share of the locked text. */
const MOST_OF_TEXT = 0.5;

const SENTENCE_END = new Set(['.', '!', '?', '…']);
const CLOSING = new Set(['»', '«', '"', '“', '”', "'", '’', ')']);
const isSpace = (char: string | undefined) => char !== undefined && /\s/u.test(char);

/** Where the teaser ends and what of the text it took. */
interface Cut {
  readonly teaser: string;
  /** Code points taken from the start of the text, spaces after the cut included. */
  readonly taken: number;
}

function cutText(text: string, length: TeaserLength): Cut | null {
  if (length === 'none') return null;
  const chars = [...text];
  const limit = Math.min(TEASER_CHARACTERS[length], Math.floor(chars.length * MOST_OF_TEXT));
  if (limit <= 0) return null;

  // The last end of a sentence or paragraph within the limit, in its second half.
  for (let end = limit; end >= Math.ceil(limit / 2); end -= 1) {
    // `end` counts the characters kept; the one after them must be a space.
    if (!isSpace(chars[end])) continue;
    let last = end - 1;
    while (last > 0 && CLOSING.has(chars[last] ?? '')) last -= 1;
    if (SENTENCE_END.has(chars[last] ?? '') || chars[end] === '\n') {
      const teaser = chars.slice(0, end).join('').trimEnd();
      if (teaser !== '') return { teaser, taken: skipSpaces(chars, end) };
    }
  }

  // Else the last end of a word within the limit, marked as cut.
  for (let end = limit; end > 0; end -= 1) {
    if (!isSpace(chars[end]) || isSpace(chars[end - 1])) continue;
    const kept = chars
      .slice(0, end)
      .join('')
      .replace(/[\s,;:–—-]+$/u, '');
    if (kept !== '') return { teaser: `${kept} …`, taken: skipSpaces(chars, end) };
  }
  // One word longer than the limit: nothing is shown rather than half of it.
  return null;
}

function skipSpaces(chars: readonly string[], from: number): number {
  let at = from;
  while (isSpace(chars[at])) at += 1;
  return at;
}

/** The start of a text a fan without access reads, or '' for none. */
export function teaserOf(text: string, length: TeaserLength): string {
  return cutText(text, length)?.teaser ?? '';
}

/**
 * What a fan without access receives of a post's text behind the glass:
 * the free part, and how long the rest is for the placeholder lines (M-2).
 * With a mark, the part above it; without one, the teaser of the setting.
 */
export function refusedBody(
  body: PostBody,
  length: TeaserLength,
): { readonly free: string; readonly lockedLength: number } {
  const locked = [...body.locked].length;
  if (body.free !== '') return { free: body.free, lockedLength: locked };
  const cut = cutText(body.locked, length);
  if (cut === null) return { free: '', lockedLength: locked };
  return { free: cut.teaser, lockedLength: locked - cut.taken };
}
