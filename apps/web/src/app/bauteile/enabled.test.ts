import { describe, expect, it } from 'vitest';
import { galleryEnabled } from './enabled';

describe('galleryEnabled', () => {
  it('is on in development and tests', () => {
    expect(galleryEnabled('development')).toBe(true);
    expect(galleryEnabled('test')).toBe(true);
    expect(galleryEnabled(undefined)).toBe(true);
  });

  it('is off in production', () => {
    expect(galleryEnabled('production')).toBe(false);
  });
});
