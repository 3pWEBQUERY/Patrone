import { describe, expect, it } from 'vitest';
import { isTeaserLength, refusedBody, TEASER_CHARACTERS, TEASER_LENGTHS, teaserOf } from './teaser';

const sentence = (n: number) => `Satz Nummer ${n} erzählt etwas über den Tag im Studio.`;
const text = (count: number) => Array.from({ length: count }, (_, i) => sentence(i + 1)).join(' ');
const len = (value: string) => [...value].length;

describe('teaser length (M-7, F-44)', () => {
  it('knows three lengths in characters and three in paragraphs', () => {
    expect(['none', 'short', 'long', 'all', 'paragraphs4'].filter(isTeaserLength)).toEqual([
      'none',
      'short',
      'long',
    ]);
    expect(TEASER_LENGTHS.filter((length) => length.startsWith('paragraphs'))).toEqual([
      'paragraphs1',
      'paragraphs2',
      'paragraphs3',
    ]);
  });

  it('shows nothing without a teaser', () => {
    expect(teaserOf(text(30), 'none')).toBe('');
  });

  it('cuts at the end of a sentence within the length', () => {
    const long = text(30);
    const short = teaserOf(long, 'short');
    expect(len(short)).toBeLessThanOrEqual(TEASER_CHARACTERS.short);
    expect(len(short)).toBeGreaterThan(TEASER_CHARACTERS.short / 2);
    expect(short.endsWith('Studio.')).toBe(true);
    expect(long.startsWith(short)).toBe(true);
    const longer = teaserOf(long, 'long');
    expect(len(longer)).toBeLessThanOrEqual(TEASER_CHARACTERS.long);
    expect(len(longer)).toBeGreaterThan(len(short));
    expect(longer.endsWith('Studio.')).toBe(true);
  });

  it('keeps closing quotes with the sentence and counts a paragraph as an end', () => {
    const quoted = `${'Wort '.repeat(30)}sagte «Hallo!» ${'mehr '.repeat(100)}`;
    expect(teaserOf(quoted, 'short').endsWith('«Hallo!»')).toBe(true);
    const paragraphs = `${'Zeile ohne Punkt '.repeat(7).trim()}\n\n${'weiter '.repeat(100)}`;
    expect(teaserOf(paragraphs, 'short')).toBe('Zeile ohne Punkt '.repeat(7).trim());
  });

  it('cuts at the end of a word when no sentence ends in time', () => {
    const words = `${'langes Wort, '.repeat(60)}Ende.`;
    const teaser = teaserOf(words, 'short');
    expect(teaser.endsWith('Wort …')).toBe(true);
    expect(len(teaser)).toBeLessThanOrEqual(TEASER_CHARACTERS.short + 2);
  });

  it('never shows more than half of the text', () => {
    const shortText = 'Erster Satz. Zweiter Satz. Dritter Satz. Vierter Satz.';
    const teaser = teaserOf(shortText, 'long');
    expect(len(teaser)).toBeLessThanOrEqual(len(shortText) / 2);
    expect(teaser).toBe('Erster Satz. Zweiter Satz.');
    expect(teaserOf('Kurz.', 'long')).toBe('');
    expect(teaserOf('', 'short')).toBe('');
  });

  it('shows nothing rather than half a word', () => {
    expect(teaserOf('x'.repeat(1000), 'short')).toBe('');
  });

  it('counts characters, not code units', () => {
    const emoji = `${'🙂 '.repeat(150)}`.trim();
    expect(len(teaserOf(emoji, 'short'))).toBeLessThanOrEqual(TEASER_CHARACTERS.short + 2);
  });
});

describe('what a refused reader receives', () => {
  it('keeps the part above the mark whatever the length', () => {
    const body = { free: 'Oben frei.', locked: text(30) };
    expect(refusedBody(body, 'long')).toEqual({ free: 'Oben frei.', lockedLength: len(text(30)) });
  });

  it('gives the teaser of a post without a mark and the length of the rest', () => {
    const locked = text(30);
    const result = refusedBody({ free: '', locked }, 'short');
    expect(result.free).toBe(teaserOf(locked, 'short'));
    expect(locked.startsWith(result.free)).toBe(true);
    // The rest starts after the space that follows the teaser.
    expect(result.lockedLength).toBe(len(locked) - len(result.free) - 1);
    expect(refusedBody({ free: '', locked }, 'none')).toEqual({
      free: '',
      lockedLength: len(locked),
    });
  });

  it('gives nothing of a text too short for a teaser', () => {
    expect(refusedBody({ free: '', locked: 'Kurz.' }, 'long')).toEqual({
      free: '',
      lockedLength: 5,
    });
    expect(refusedBody({ free: '', locked: '' }, 'long')).toEqual({ free: '', lockedLength: 0 });
  });
});

describe('a teaser of whole paragraphs (image 6 of 16.12.2026)', () => {
  const four = 'Erster Absatz.\nMit zweiter Zeile.\n\nZweiter Absatz.\n\n\nDritter.\n  \nVierter.';

  it('shows as many paragraphs as set, as the page separates them', () => {
    expect(teaserOf(four, 'paragraphs1')).toBe('Erster Absatz.\nMit zweiter Zeile.');
    expect(teaserOf(four, 'paragraphs2')).toBe(
      'Erster Absatz.\nMit zweiter Zeile.\n\nZweiter Absatz.',
    );
    expect(teaserOf(four, 'paragraphs3')).toBe(
      'Erster Absatz.\nMit zweiter Zeile.\n\nZweiter Absatz.\n\n\nDritter.',
    );
  });

  it('keeps at least the last paragraph behind the glass', () => {
    const two = 'Oben.\n\nUnten.';
    expect(teaserOf(two, 'paragraphs3')).toBe('Oben.');
    expect(teaserOf('Nur ein Absatz.\nMit Zeile.', 'paragraphs1')).toBe('');
    expect(teaserOf('Text.\n\n  \n', 'paragraphs1')).toBe('');
    expect(teaserOf('\n\nText.', 'paragraphs1')).toBe('');
    expect(teaserOf('', 'paragraphs2')).toBe('');
  });

  it('takes no share limit: the paragraph is whole, however long', () => {
    const long = `${'Wort '.repeat(300).trim()}.\n\nKurz.`;
    expect(teaserOf(long, 'paragraphs1')).toBe(`${'Wort '.repeat(300).trim()}.`);
  });

  it('gives the length of the rest after the gap', () => {
    const result = refusedBody({ free: '', locked: four }, 'paragraphs2');
    expect(result.free).toBe('Erster Absatz.\nMit zweiter Zeile.\n\nZweiter Absatz.');
    expect(result.lockedLength).toBe(len('Dritter.\n  \nVierter.'));
    const emoji = '🙂🙂.\n\n🙂🙂🙂.';
    expect(refusedBody({ free: '', locked: emoji }, 'paragraphs1')).toEqual({
      free: '🙂🙂.',
      lockedLength: 4,
    });
  });

  it('keeps the part above the mark whatever the paragraphs', () => {
    expect(refusedBody({ free: 'Oben frei.', locked: four }, 'paragraphs3').free).toBe(
      'Oben frei.',
    );
  });
});
