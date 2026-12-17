import { describe, expect, it } from 'vitest';
import { teaserOf } from './teaser';
import { closeOpenMarks, isLinkAddress, parseText, plainText, type Inline } from './text';

const text = (value: string): Inline => ({ kind: 'text', text: value });
/** The single line of a one-paragraph text. */
const line = (value: string): readonly Inline[] => {
  const [block] = parseText(value);
  if (block?.kind !== 'paragraph') throw new Error('no paragraph');
  return block.lines[0] ?? [];
};

describe('marks of a post text (§31 part 3c)', () => {
  it('reads bold, italic and both together', () => {
    expect(line('Ganz **fett** und *schräg*.')).toEqual([
      text('Ganz '),
      { kind: 'strong', children: [text('fett')] },
      text(' und '),
      { kind: 'em', children: [text('schräg')] },
      text('.'),
    ]);
    expect(line('**fett mit *schräg* drin**')).toEqual([
      {
        kind: 'strong',
        children: [text('fett mit '), { kind: 'em', children: [text('schräg')] }, text(' drin')],
      },
    ]);
  });

  it('leaves stars that are no mark as they are', () => {
    expect(line('5 * 3 * 2 = 30')).toEqual([text('5 * 3 * 2 = 30')]);
    expect(line('**offen und nie zu')).toEqual([text('**offen und nie zu')]);
    expect(line('***drei***')).toEqual([text('***drei***')]);
    expect(line('****')).toEqual([text('****')]);
    expect(line('\\*nicht schräg\\*')).toEqual([text('*nicht schräg*')]);
    // Marks never cross: the inner one stays text.
    expect(line('*a **b* c**')).toEqual([{ kind: 'em', children: [text('a **b')] }, text(' c**')]);
  });

  it('reads a link only to http and https', () => {
    expect(line('Siehe [mein Shop](https://beispiel.ch/shop?a=1).')).toEqual([
      text('Siehe '),
      { kind: 'link', href: 'https://beispiel.ch/shop?a=1', children: [text('mein Shop')] },
      text('.'),
    ]);
    expect(line('[**fett**](http://beispiel.ch)')).toEqual([
      {
        kind: 'link',
        href: 'http://beispiel.ch',
        children: [{ kind: 'strong', children: [text('fett')] }],
      },
    ]);
    for (const bad of [
      '[x](javascript:alert(1))',
      '[x](data:text/html,hi)',
      '[x](//beispiel.ch)',
      '[x](https://)',
      '[x](https://bei spiel.ch)',
      '[](https://beispiel.ch)',
      '[x](https://beispiel.ch"onclick=1)',
    ]) {
      expect(line(bad).every((node) => node.kind === 'text')).toBe(true);
    }
    // No link inside a link.
    expect(line('[a [b](https://b.ch)](https://a.ch)')).toEqual([
      text('[a '),
      { kind: 'link', href: 'https://b.ch', children: [text('b')] },
      text('](https://a.ch)'),
    ]);
    expect(isLinkAddress(`https://beispiel.ch/${'a'.repeat(2000)}`)).toBe(false);
  });

  it('reads lists, paragraphs and line breaks as the page shows them', () => {
    expect(parseText('Was es gibt:\n- Farbwerte\n• den **Aufbauplan**\n\nUnd mehr.')).toEqual([
      { kind: 'paragraph', lines: [[text('Was es gibt:')]] },
      {
        kind: 'list',
        items: [
          [text('Farbwerte')],
          [text('den '), { kind: 'strong', children: [text('Aufbauplan')] }],
        ],
      },
      { kind: 'paragraph', lines: [[text('Und mehr.')]] },
    ]);
    expect(parseText('Zeile eins\nZeile zwei')).toEqual([
      { kind: 'paragraph', lines: [[text('Zeile eins')], [text('Zeile zwei')]] },
    ]);
    // A dash without a space, or alone, is no list.
    expect(parseText('-5 Grad\n- ')[0]?.kind).toBe('paragraph');
    expect(parseText('\\- kein Punkt')).toEqual([
      { kind: 'paragraph', lines: [[text('- kein Punkt')]] },
    ]);
    expect(parseText('')).toEqual([]);
  });

  it('gives the text without marks, with or without the addresses', () => {
    const marked = '**Neu:** [mein Shop](https://beispiel.ch)\n\n- eins\n- *zwei*';
    expect(plainText(marked)).toBe('Neu: mein Shop\n\n• eins\n• zwei');
    expect(plainText(marked, { withAddress: true })).toBe(
      'Neu: mein Shop (https://beispiel.ch)\n\n• eins\n• zwei',
    );
  });
});

describe('a teaser cut inside a mark', () => {
  it('takes out runs that open and never close', () => {
    expect(closeOpenMarks('Das ist **wirklich gut')).toBe('Das ist wirklich gut');
    expect(closeOpenMarks('Das ist *schräg und **fett** …')).toBe('Das ist schräg und **fett** …');
    expect(closeOpenMarks('5 * 3 und **ganz**')).toBe('5 * 3 und **ganz**');
  });

  it('keeps only the text of a link cut before its end', () => {
    expect(closeOpenMarks('Hier ist [mein neuer …')).toBe('Hier ist mein neuer …');
    expect(closeOpenMarks('Hier [Shop](https://beisp')).toBe('Hier Shop');
    expect(closeOpenMarks('Hier [Shop](https://beispiel.ch) …')).toBe(
      'Hier [Shop](https://beispiel.ch) …',
    );
    expect(closeOpenMarks('Preise [ca.]')).toBe('Preise [ca.]');
  });

  it('closes the marks of a teaser cut by characters', () => {
    const long = `**Fett beginnt hier und ${'geht weiter '.repeat(60)}bis zum Ende.** Danach mehr.`;
    const teaser = teaserOf(long, 'short');
    expect(teaser.startsWith('Fett beginnt hier')).toBe(true);
    expect(teaser).not.toContain('*');
    expect(teaser.endsWith('…')).toBe(true);
  });
});
