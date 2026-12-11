import { describe, expect, it } from 'vitest';
import { collectionFieldError, EMPTY_COLLECTION, readCollection } from './collections';

describe('the dialog «Sammlungen»', () => {
  it('reads a collection on one line, with the description trimmed', () => {
    expect(
      readCollection({ title: '  Analog \n Fotos ', description: '  Alles auf Film. \n' }),
    ).toEqual({ ok: true, body: { title: 'Analog Fotos', description: 'Alles auf Film.' } });
    expect(readCollection({ title: 'Reisen', description: '' })).toEqual({
      ok: true,
      body: { title: 'Reisen', description: '' },
    });
  });

  it('needs a title and keeps both fields short', () => {
    expect(readCollection(EMPTY_COLLECTION)).toEqual({
      ok: false,
      errors: { title: 'empty', description: null },
    });
    expect(readCollection({ title: 'x'.repeat(61), description: 'y'.repeat(281) })).toEqual({
      ok: false,
      errors: { title: 'too_long', description: 'too_long' },
    });
    // Counted as people see them: 60 emoji fit.
    expect(readCollection({ title: '📷'.repeat(60), description: '' }).ok).toBe(true);
  });

  it('puts the API’s refusals at their field', () => {
    expect(collectionFieldError('title_missing')).toEqual({ title: 'empty' });
    expect(collectionFieldError('title_too_long')).toEqual({ title: 'too_long' });
    expect(collectionFieldError('collection_title_taken')).toEqual({ title: 'taken' });
    expect(collectionFieldError('description_too_long')).toEqual({ description: 'too_long' });
    expect(collectionFieldError('collections_full')).toBeNull();
  });
});
