import { isLinkAddress, LINK_MAX_LENGTH } from '@aera/domain';

/**
 * The text tools of a post (BAUPLAN §31 part 3c, image 6 of 16.12.2026):
 * bold, italic, a link and a list, written as the marks `parseText` reads.
 * Each takes the text and the selection and gives the new text and the
 * selection to set, so the field stays the one place the text lives.
 */

export interface Edited {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

export type Emphasis = 'strong' | 'em';

const MARK: Record<Emphasis, string> = { strong: '**', em: '*' };
const LIST_PREFIX = /^[ \t]*[-•][ \t]+/u;

function starsBefore(text: string, at: number): number {
  let run = 0;
  while (text[at - run - 1] === '*') run += 1;
  return run;
}

function starsAfter(text: string, at: number): number {
  let run = 0;
  while (text[at + run] === '*') run += 1;
  return run;
}

/** Whether a run of stars holds the mark: bold wants two, italic an odd count (`*` or `***`). */
function holds(run: number, emphasis: Emphasis): boolean {
  return emphasis === 'strong' ? run >= 2 : run % 2 === 1;
}

/**
 * Makes the selection bold or italic, or takes the mark off when it has it.
 * Spaces at the selection's edges stay outside the mark, since a mark next
 * to a space is no mark; each line is marked on its own.
 */
export function toggleEmphasis(
  text: string,
  start: number,
  end: number,
  emphasis: Emphasis,
): Edited {
  const mark = MARK[emphasis];
  const size = mark.length;
  let from = start;
  let to = end;
  while (from < to && /\s/u.test(text[from] ?? '')) from += 1;
  while (to > from && /\s/u.test(text[to - 1] ?? '')) to -= 1;

  // The mark sits around the selection: take it off.
  if (holds(starsBefore(text, from), emphasis) && holds(starsAfter(text, to), emphasis)) {
    const next = text.slice(0, from - size) + text.slice(from, to) + text.slice(to + size);
    return { text: next, start: from - size, end: to - size };
  }
  const chosen = text.slice(from, to);
  // The selection takes the mark in: take it off too.
  if (
    chosen.length > size * 2 &&
    !chosen.includes('\n') &&
    holds(starsAfter(chosen, 0), emphasis) &&
    holds(starsBefore(chosen, chosen.length), emphasis)
  ) {
    const inner = chosen.slice(size, -size);
    return {
      text: text.slice(0, from) + inner + text.slice(to),
      start: from,
      end: from + inner.length,
    };
  }
  // Nothing chosen: both marks, the cursor between them.
  if (from === to) {
    return {
      text: text.slice(0, from) + mark + mark + text.slice(to),
      start: from + size,
      end: from + size,
    };
  }
  const marked = chosen
    .split('\n')
    .map((line) => {
      const core = line.trim();
      if (core === '') return line;
      const lead = line.slice(0, line.indexOf(core));
      return `${lead}${mark}${core}${mark}${line.slice(lead.length + core.length)}`;
    })
    .join('\n');
  const single = !chosen.includes('\n');
  return {
    text: text.slice(0, from) + marked + text.slice(to),
    start: single ? from + size : from,
    end: single ? from + size + chosen.length : from + marked.length,
  };
}

/**
 * The address typed into the link dialog, as a link may lead to it: an
 * address without its scheme gets `https://`. Null when it is no address.
 */
export function readLinkAddress(input: string): string | null {
  const typed = input.trim();
  if (typed === '') return null;
  const whole = /^[a-z][a-z0-9+.-]*:/iu.test(typed) ? typed : `https://${typed}`;
  // A bracket would end the mark early; written as its code it stays one.
  const href = whole.replaceAll('(', '%28').replaceAll(')', '%29');
  return href.length <= LINK_MAX_LENGTH && isLinkAddress(href) ? href : null;
}

/** The link's mark; brackets and backslashes in its text stay text. */
export function linkMark(label: string, href: string): string {
  const shown = label
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/[\\[\]]/gu, (char) => `\\${char}`);
  return `[${shown}](${href})`;
}

/** Puts the link in place of the selection; the cursor ends after it. */
export function insertLink(
  text: string,
  start: number,
  end: number,
  label: string,
  href: string,
): Edited {
  const mark = linkMark(label, href);
  const caret = start + mark.length;
  return { text: text.slice(0, start) + mark + text.slice(end), start: caret, end: caret };
}

/** What the link dialog starts with: the chosen text, and the address if it is one. */
export function linkStart(chosen: string): { label: string; address: string } {
  const plain = chosen.replace(/\s+/gu, ' ').trim();
  return readLinkAddress(plain) !== null && /^(https?:\/\/|www\.)/iu.test(plain)
    ? { label: '', address: plain }
    : { label: plain, address: '' };
}

/**
 * Turns the lines the selection touches into a list, or back into lines
 * when each of them is a list item already. Empty lines stay as they are.
 */
export function toggleList(text: string, start: number, end: number): Edited {
  const from = text.lastIndexOf('\n', start - 1) + 1;
  const stop = text.indexOf('\n', end > start && text[end - 1] === '\n' ? end - 1 : end);
  const to = stop < 0 ? text.length : stop;
  const lines = text.slice(from, to).split('\n');
  const filled = lines.filter((line) => line.trim() !== '');
  const listed = filled.length > 0 && filled.every((line) => LIST_PREFIX.test(line));
  const changed = lines
    .map((line) => {
      if (line.trim() === '') return line;
      if (listed) return line.replace(LIST_PREFIX, '');
      return LIST_PREFIX.test(line) ? line : `- ${line.trimStart()}`;
    })
    .join('\n');
  // An empty line becomes an item to type into.
  if (filled.length === 0) {
    const item = `${text.slice(from, to)}- `;
    return {
      text: text.slice(0, from) + item + text.slice(to),
      start: from + item.length,
      end: from + item.length,
    };
  }
  return {
    text: text.slice(0, from) + changed + text.slice(to),
    start: from,
    end: from + changed.length,
  };
}
