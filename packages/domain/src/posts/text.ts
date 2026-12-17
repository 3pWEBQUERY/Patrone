/**
 * The marks of a post's text (BAUPLAN §31 part 3c, image 6 of 16.12.2026):
 * bold, italic, a link and a list, written into the text itself so that the
 * paywall mark, the teaser and the character limits keep working on plain
 * text. A small part of Markdown:
 *
 * - `**bold**` and `*italic*`, within one line;
 * - `[text](https://…)`, only for http and https addresses;
 * - lines that start with `- ` (or `• `) form a list;
 * - an empty line separates paragraphs, a single line break stays one;
 * - a backslash shows a mark as it is (`\*`).
 *
 * Whatever is not a whole mark stays text. The text is never turned into
 * HTML as it is: the page builds elements from `parseText`, the e-mail
 * escapes every part, and lists and excerpts use `plainText`.
 */

export type Inline =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'strong'; readonly children: readonly Inline[] }
  | { readonly kind: 'em'; readonly children: readonly Inline[] }
  | { readonly kind: 'link'; readonly href: string; readonly children: readonly Inline[] };

export type TextBlock =
  | { readonly kind: 'paragraph'; readonly lines: readonly (readonly Inline[])[] }
  | { readonly kind: 'list'; readonly items: readonly (readonly Inline[])[] };

/** The longest address a link may have. */
export const LINK_MAX_LENGTH = 2000;

const ESCAPABLE = new Set(['\\', '*', '[', ']', '(', ')', '-', '•']);
const LIST_LINE = /^[ \t]*[-•][ \t]+(?=\S)/u;
const isSpace = (char: string | undefined) => char === undefined || /\s/u.test(char);

/** An address a link may lead to: http or https, whole, without spaces. */
export function isLinkAddress(href: string): boolean {
  if (href.length > LINK_MAX_LENGTH || !/^https?:\/\/[^\s<>"'`]+$/iu.test(href)) return false;
  try {
    const url = new URL(href);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== '';
  } catch {
    return false;
  }
}

// ── One line ──────────────────────────────────────────────────────────

type Token =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'link'; readonly href: string; readonly children: readonly Inline[] }
  | {
      readonly kind: 'delim';
      readonly length: 1 | 2;
      /** Where the run starts in the line. */
      readonly at: number;
      readonly canOpen: boolean;
      readonly canClose: boolean;
    };

/** The link that starts at `at` (an opening bracket), if it is a whole one. */
function linkAt(
  line: string,
  at: number,
): { readonly end: number; readonly href: string; readonly label: string } | null {
  let close = -1;
  for (let index = at + 1; index < line.length; index += 1) {
    const char = line[index];
    if (char === '\\') {
      index += 1;
      continue;
    }
    if (char === '[') return null;
    if (char === ']') {
      close = index;
      break;
    }
  }
  if (close < 0 || line[close + 1] !== '(') return null;
  const end = line.indexOf(')', close + 2);
  if (end < 0) return null;
  const href = line.slice(close + 2, end);
  const label = line.slice(at + 1, close);
  if (label.trim() === '' || !isLinkAddress(href)) return null;
  return { end: end + 1, href, label };
}

function tokenize(line: string, links: boolean): Token[] {
  const tokens: Token[] = [];
  let text = '';
  const flush = () => {
    if (text !== '') tokens.push({ kind: 'text', text });
    text = '';
  };
  for (let index = 0; index < line.length;) {
    const char = line[index] ?? '';
    if (char === '\\' && ESCAPABLE.has(line[index + 1] ?? '')) {
      text += line[index + 1];
      index += 2;
      continue;
    }
    if (char === '[' && links) {
      const link = linkAt(line, index);
      if (link !== null) {
        flush();
        tokens.push({ kind: 'link', href: link.href, children: parseInline(link.label, false) });
        index = link.end;
        continue;
      }
    }
    if (char === '*') {
      let run = 1;
      while (line[index + run] === '*') run += 1;
      if (run <= 2) {
        flush();
        tokens.push({
          kind: 'delim',
          length: run === 1 ? 1 : 2,
          at: index,
          canOpen: !isSpace(line[index + run]),
          canClose: !isSpace(line[index - 1]),
        });
      } else {
        // Three marks or more are no mark of this text.
        text += '*'.repeat(run);
      }
      index += run;
      continue;
    }
    text += char;
    index += 1;
  }
  flush();
  return tokens;
}

/** Pairs each closing run with the nearest open one of its length; none cross. */
function pairDelims(tokens: readonly Token[]): Map<number, number> {
  const pairs = new Map<number, number>();
  const open: number[] = [];
  tokens.forEach((token, index) => {
    if (token.kind !== 'delim') return;
    if (token.canClose) {
      for (let at = open.length - 1; at >= 0; at -= 1) {
        const opener = tokens[open[at] ?? -1];
        if (opener?.kind === 'delim' && opener.length === token.length) {
          pairs.set(open[at] ?? -1, index);
          // Runs opened in between can no longer close: marks never cross.
          open.length = at;
          return;
        }
      }
    }
    if (token.canOpen) open.push(index);
  });
  return pairs;
}

function build(
  tokens: readonly Token[],
  pairs: ReadonlyMap<number, number>,
  from: number,
  to: number,
): Inline[] {
  const out: Inline[] = [];
  const push = (node: Inline) => {
    const last = out[out.length - 1];
    if (node.kind === 'text' && last?.kind === 'text') {
      out[out.length - 1] = { kind: 'text', text: last.text + node.text };
    } else out.push(node);
  };
  for (let index = from; index < to; index += 1) {
    const token = tokens[index];
    if (token === undefined) continue;
    if (token.kind === 'delim') {
      const close = pairs.get(index);
      if (close !== undefined && close < to) {
        const children = build(tokens, pairs, index + 1, close);
        if (children.length > 0) {
          push({ kind: token.length === 2 ? 'strong' : 'em', children });
          index = close;
          continue;
        }
      }
      push({ kind: 'text', text: '*'.repeat(token.length) });
    } else push(token);
  }
  return out;
}

function parseInline(line: string, links: boolean): Inline[] {
  const tokens = tokenize(line, links);
  return build(tokens, pairDelims(tokens), 0, tokens.length);
}

// ── The whole text ────────────────────────────────────────────────────

/** Paragraphs as the page separates them: by an empty line. */
function partsOf(text: string): string[][] {
  return text
    .split(/\n\s*\n/u)
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .map((part) => part.split('\n'));
}

/** The text as paragraphs and lists of marked lines. */
export function parseText(text: string): TextBlock[] {
  const blocks: TextBlock[] = [];
  for (const lines of partsOf(text)) {
    let paragraph: Inline[][] = [];
    let list: Inline[][] = [];
    const flushParagraph = () => {
      if (paragraph.length > 0) blocks.push({ kind: 'paragraph', lines: paragraph });
      paragraph = [];
    };
    const flushList = () => {
      if (list.length > 0) blocks.push({ kind: 'list', items: list });
      list = [];
    };
    for (const line of lines) {
      const item = LIST_LINE.exec(line);
      if (item === null) {
        flushList();
        paragraph.push(parseInline(line.trimEnd(), true));
      } else {
        flushParagraph();
        list.push(parseInline(line.slice(item[0].length).trimEnd(), true));
      }
    }
    flushParagraph();
    flushList();
  }
  return blocks;
}

function inlineText(nodes: readonly Inline[], withAddress: boolean): string {
  return nodes
    .map((node) => {
      if (node.kind === 'text') return node.text;
      const inner = inlineText(node.children, withAddress);
      return node.kind === 'link' && withAddress ? `${inner} (${node.href})` : inner;
    })
    .join('');
}

/**
 * The text without its marks, for excerpts and the plain part of an e-mail:
 * paragraphs stay apart, list items start with «•». With `withAddress`, a
 * link keeps its address in brackets after its text.
 */
export function plainText(text: string, options: { withAddress?: boolean } = {}): string {
  const withAddress = options.withAddress ?? false;
  return parseText(text)
    .map((block) =>
      block.kind === 'paragraph'
        ? block.lines.map((line) => inlineText(line, withAddress)).join('\n')
        : block.items.map((item) => `• ${inlineText(item, withAddress)}`).join('\n'),
    )
    .join('\n\n');
}

/**
 * A start of a text cut by characters (F-44) may end inside a mark: a run
 * of `**` or `*` that opens and never closes, or a link without its end.
 * These open marks are taken out, so the teaser reads as the page shows it.
 */
export function closeOpenMarks(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      const tokens = tokenize(line, true);
      const pairs = pairDelims(tokens);
      const closed = new Set(pairs.values());
      const cuts = tokens
        .map((token, index) =>
          token.kind === 'delim' &&
          !pairs.has(index) &&
          !closed.has(index) &&
          token.canOpen &&
          !token.canClose
            ? token
            : null,
        )
        .filter((token) => token !== null);
      let kept = line;
      for (const cut of cuts.reverse()) {
        kept = kept.slice(0, cut.at) + kept.slice(cut.at + cut.length);
      }
      // A link cut before its end keeps only its text.
      return kept.replace(
        /\[((?:\\.|[^\]\\])*)(?:\]\([^)\s]*)?( …)?$/u,
        (_whole, label: string, dots: string | undefined) => `${label}${dots ?? ''}`,
      );
    })
    .join('\n');
}
