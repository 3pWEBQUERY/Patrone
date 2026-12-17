import type { PostBody } from './posts';
import { closeOpenMarks } from './text';

/**
 * The length of the teaser (PRD M-7, F-44): for a post without the paywall
 * mark, how much of the start a fan without access reads. With a mark, the
 * text above it is the teaser and this setting has no effect (V-3, M-2).
 * The cut is made on the server for each refused reader, so what lies
 * beyond it never leaves the server (CLAUDE.md, rule 4).
 *
 * Besides about 200 or 500 characters, the teaser can be one, two or three
 * whole paragraphs («Sichtbarer Anfang: 2 Absätze», image 6 of 16.12.2026).
 */

export const TEASER_LENGTHS = [
  'none',
  'short',
  'long',
  'paragraphs1',
  'paragraphs2',
  'paragraphs3',
] as const;
export type TeaserLength = (typeof TEASER_LENGTHS)[number];

type CharacterLength = 'short' | 'long';
type ParagraphLength = 'paragraphs1' | 'paragraphs2' | 'paragraphs3';

export function isTeaserLength(value: string): value is TeaserLength {
  return (TEASER_LENGTHS as readonly string[]).includes(value);
}

/** About how many characters each length lets through (F-44). */
export const TEASER_CHARACTERS: Readonly<Record<CharacterLength, number>> = {
  short: 200,
  long: 500,
};

/** How many whole paragraphs each paragraph length lets through. */
export const TEASER_PARAGRAPHS: Readonly<Record<ParagraphLength, number>> = {
  paragraphs1: 1,
  paragraphs2: 2,
  paragraphs3: 3,
};

function isParagraphLength(length: TeaserLength): length is ParagraphLength {
  return length in TEASER_PARAGRAPHS;
}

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
  if (isParagraphLength(length)) return cutParagraphs(text, TEASER_PARAGRAPHS[length]);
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
      const teaser = closeOpenMarks(chars.slice(0, end).join('').trimEnd());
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
    if (kept !== '') return { teaser: closeOpenMarks(`${kept} …`), taken: skipSpaces(chars, end) };
  }
  // One word longer than the limit: nothing is shown rather than half of it.
  return null;
}

/**
 * Whole paragraphs from the start, as the page shows them (separated by an
 * empty line). At least the last paragraph stays behind the glass, so a
 * text of two paragraphs shows one whatever the setting, and a text of one
 * shows nothing.
 */
function cutParagraphs(text: string, wanted: number): Cut | null {
  const chars = [...text];
  // Where each paragraph after the first starts, and where its gap begins.
  const breaks: { gapStart: number; nextStart: number }[] = [];
  const pattern = /\n[^\S\n]*\n\s*/gu;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const gapStart = [...text.slice(0, match.index)].length;
    const nextStart = gapStart + [...match[0]].length;
    // A gap at the very start or end separates no paragraphs.
    if (text.slice(0, match.index).trim() === '' || nextStart >= chars.length) continue;
    breaks.push({ gapStart, nextStart });
  }
  const shown = Math.min(wanted, breaks.length);
  if (shown === 0) return null;
  const cut = breaks[shown - 1];
  if (cut === undefined) return null;
  const teaser = chars.slice(0, cut.gapStart).join('').trim();
  if (teaser === '') return null;
  return { teaser, taken: cut.nextStart };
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
