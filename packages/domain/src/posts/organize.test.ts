import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  COLLECTION_KINDS,
  collectionDescriptionProblem,
  collectionTitleProblem,
  COLLECTION_DESCRIPTION_MAX_LENGTH,
  COLLECTION_TITLE_MAX_LENGTH,
  isCollectionKind,
  normalizeTag,
  prefixQuery,
  searchTerms,
  seriesOrderProblem,
  seriesPart,
  SEARCH_TERMS_MAX,
  TAG_MAX_LENGTH,
  tagKey,
  TAGS_PER_POST_MAX,
  tagsFromText,
  tagsProblem,
} from './organize';

describe('keywords', () => {
  it('stores a keyword on one line, without the «#» people type', () => {
    expect(normalizeTag('  #Analog   Film ')).toBe('Analog Film');
    expect(normalizeTag('##zürich')).toBe('zürich');
    expect(normalizeTag('#')).toBe('');
  });

  it('treats keywords as one regardless of case', () => {
    expect(tagKey('#Analog')).toBe('analog');
    expect(tagKey('ZÜRICH')).toBe('zürich');
  });

  it('reads keywords typed with commas or on several lines', () => {
    expect(tagsFromText('#analog, Film\nzürich,, ')).toEqual(['analog', 'Film', 'zürich']);
  });

  it('accepts letters and digits of any script, with space, hyphen and underscore inside', () => {
    expect(tagsProblem(['analog', 'Film 35mm', 'black_white', 'zürich-west', '写真'])).toBeNull();
    expect(tagsProblem([])).toBeNull();
  });

  it('refuses keywords that are malformed, too long, repeated or too many', () => {
    expect(tagsProblem(['-analog'])).toBe('invalid');
    expect(tagsProblem(['analog!'])).toBe('invalid');
    expect(tagsProblem(['#analog'])).toBe('invalid');
    expect(tagsProblem([' analog'])).toBe('invalid');
    expect(tagsProblem(['a'.repeat(TAG_MAX_LENGTH)])).toBeNull();
    expect(tagsProblem(['a'.repeat(TAG_MAX_LENGTH + 1)])).toBe('too_long');
    expect(tagsProblem(['Analog', 'analog'])).toBe('repeated');
    const many = Array.from({ length: TAGS_PER_POST_MAX + 1 }, (_, i) => `tag${i}`);
    expect(tagsProblem(many.slice(0, -1))).toBeNull();
    expect(tagsProblem(many)).toBe('too_many');
  });

  it('accepts whatever it normalized from typed text, or names the problem', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 40 }), (text) => {
        const tags = tagsFromText(text).slice(0, 1);
        const problem = tagsProblem(tags);
        return problem === null || problem === 'invalid' || problem === 'too_long';
      }),
    );
  });
});

describe('collections', () => {
  it('needs a title of one line within the limit', () => {
    expect(collectionTitleProblem('  ')).toBe('empty');
    expect(collectionTitleProblem('Hinter den Kulissen')).toBeNull();
    expect(collectionTitleProblem('x'.repeat(COLLECTION_TITLE_MAX_LENGTH))).toBeNull();
    expect(collectionTitleProblem('x'.repeat(COLLECTION_TITLE_MAX_LENGTH + 1))).toBe('too_long');
  });

  it('keeps the description short', () => {
    expect(collectionDescriptionProblem('')).toBeNull();
    expect(collectionDescriptionProblem('x'.repeat(COLLECTION_DESCRIPTION_MAX_LENGTH))).toBeNull();
    expect(collectionDescriptionProblem('x'.repeat(COLLECTION_DESCRIPTION_MAX_LENGTH + 1))).toBe(
      'too_long',
    );
  });
});

describe('search', () => {
  it('keeps letters and digits, in lower case, each word once', () => {
    expect(searchTerms('Analog-Film, 35mm!  analog')).toEqual(['analog', 'film', '35mm']);
    expect(searchTerms('Zürich')).toEqual(['zürich']);
    expect(searchTerms('  ?! ')).toEqual([]);
  });

  it('keeps no syntax of the query language', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), (text) =>
        searchTerms(text).every((term) => /^[\p{L}\p{N}]+$/u.test(term)),
      ),
    );
    expect(searchTerms("a:* | !b & 'c' <-> (d)")).toEqual(['a', 'b', 'c', 'd']);
  });

  it('limits the number and the length of words', () => {
    const words = Array.from({ length: SEARCH_TERMS_MAX + 3 }, (_, i) => `wort${i}`);
    expect(searchTerms(words.join(' '))).toHaveLength(SEARCH_TERMS_MAX);
    expect([...(searchTerms('x'.repeat(100))[0] ?? '')]).toHaveLength(40);
  });

  it('asks for every word as the beginning of a word', () => {
    expect(prefixQuery(['analog', 'film'])).toBe('analog:* & film:*');
  });
});

describe('series (F-47)', () => {
  it('knows collections and series', () => {
    expect(['collection', 'series', 'list'].filter(isCollectionKind)).toEqual([
      'collection',
      'series',
    ]);
    expect(COLLECTION_KINDS).toEqual(['collection', 'series']);
  });

  it('numbers the parts a reader finds and names the next', () => {
    const parts = ['a', 'b', 'c'];
    expect(seriesPart(parts, 'a')).toEqual({ part: 1, parts: 3, next: 'b' });
    expect(seriesPart(parts, 'c')).toEqual({ part: 3, parts: 3, next: null });
    // A part hidden from this reader is not among them: the numbers do not tell of it.
    expect(seriesPart(['a', 'c'], 'c')).toEqual({ part: 2, parts: 2, next: null });
    expect(seriesPart(parts, 'x')).toBeNull();
  });

  it('takes a new order with each part once and no other post', () => {
    const current = ['a', 'b', 'c'];
    expect(seriesOrderProblem(current, ['c', 'a', 'b'])).toBeNull();
    expect(seriesOrderProblem(current, ['a', 'b'])).toBe('stale');
    expect(seriesOrderProblem(current, ['a', 'b', 'b'])).toBe('stale');
    expect(seriesOrderProblem(current, ['a', 'b', 'x'])).toBe('stale');
    expect(seriesOrderProblem([], [])).toBeNull();
  });
});
