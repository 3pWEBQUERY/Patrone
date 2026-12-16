import { describe, expect, it } from 'vitest';
import { appealErrorOf, appealPath, isTextError, typeOfTexts } from './model';

describe('the appeal page (F-49, point 5)', () => {
  it('asks the API with the token, encoded', () => {
    expect(appealPath('a/b c')).toBe('/v1/appeals/a%2Fb%20c');
  });

  it('names an account as «other» in the texts', () => {
    expect(typeOfTexts('user')).toBe('other');
    expect(typeOfTexts('post')).toBe('post');
  });

  it('knows the refusals with a text of their own', () => {
    expect(appealErrorOf('text_missing')).toBe('text_missing');
    expect(appealErrorOf('appeal_closed')).toBe('appeal_closed');
    expect(appealErrorOf('rate_limited')).toBe('rate_limited');
    expect(appealErrorOf('internal')).toBeNull();
    expect(isTextError('text_too_long')).toBe(true);
    expect(isTextError('appeal_closed')).toBe(false);
  });
});
