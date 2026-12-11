import { describe, expect, it } from 'vitest';
import {
  acceptedTypes,
  FILE_TYPES,
  isPicturePurpose,
  isPublicPurpose,
  isPublicVariant,
  maxBytes,
  MEDIA_PURPOSES,
  ORIGINAL,
  PICTURE_TYPES,
  storedVariants,
  VARIANTS,
} from '../src/rules.js';
import { mediaJob, processJobId } from '../src/jobs.js';

const limits = { imageMaxBytes: 15 * 1024 * 1024, fileMaxBytes: 500 * 1024 * 1024 };

describe('upload rules', () => {
  it('take pictures as JPG, PNG or WebP up to the picture limit', () => {
    for (const purpose of ['avatar', 'cover', 'image'] as const) {
      expect(isPicturePurpose(purpose)).toBe(true);
      expect(acceptedTypes(purpose)).toEqual(['image/jpeg', 'image/png', 'image/webp']);
      expect(maxBytes(purpose, limits)).toBe(15 * 1024 * 1024);
    }
  });

  it('take files of known types up to the file limit', () => {
    expect(isPicturePurpose('file')).toBe(false);
    expect(acceptedTypes('file')).toBe(FILE_TYPES);
    expect(maxBytes('file', limits)).toBe(500 * 1024 * 1024);
    expect(FILE_TYPES).toEqual(expect.arrayContaining([...PICTURE_TYPES, 'application/pdf']));
    expect(FILE_TYPES).not.toContain('application/x-msdownload');
  });

  it('make only profile and cover pictures public, never their original', () => {
    expect(MEDIA_PURPOSES.filter(isPublicPurpose)).toEqual(['avatar', 'cover']);
    expect(isPublicVariant('avatar', 's400')).toBe(true);
    expect(isPublicVariant('cover', 'w1800')).toBe(true);
    expect(isPublicVariant('avatar', ORIGINAL)).toBe(false);
    expect(isPublicVariant('image', 'w960')).toBe(false);
    expect(isPublicVariant('image', 'blur-3')).toBe(false);
    expect(isPublicVariant('cover', 'w5000')).toBe(false);
  });

  it('give post pictures three frosted-glass versions and files none', () => {
    const blur = VARIANTS.image.filter((variant) => variant.fit === 'blur');
    expect(blur.map((variant) => variant.name)).toEqual(['blur-1', 'blur-2', 'blur-3']);
    expect(VARIANTS.avatar).toEqual([{ name: 's400', fit: 'square', size: 400 }]);
    expect(Math.max(...VARIANTS.cover.map((variant) => variant.size))).toBe(1800);
    expect(VARIANTS.file).toEqual([]);
    const names = Object.values(VARIANTS).flatMap((list) => list.map((variant) => variant.name));
    expect(
      storedVariants.safeParse(
        names.map((name) => ({ name, contentType: 'image/webp', byteSize: 1 })),
      ).success,
    ).toBe(true);
    expect(names).not.toContain(ORIGINAL);
  });

  it('describe stored variants strictly', () => {
    expect(
      storedVariants.safeParse([{ name: '../x', contentType: 'image/webp', byteSize: 1 }]).success,
    ).toBe(false);
    expect(
      storedVariants.safeParse([{ name: 'w480', contentType: 'image/webp', byteSize: 0 }]).success,
    ).toBe(false);
  });
});

describe('media jobs', () => {
  it('carry ids only', () => {
    const job = {
      kind: 'process',
      creatorId: '0193b4c6-1d2e-7f00-8a00-000000000001',
      mediaId: '0193b4c6-1d2e-7f00-8a00-000000000002',
    };
    expect(mediaJob.parse(job)).toEqual(job);
    expect(mediaJob.safeParse({ ...job, kind: 'delete' }).success).toBe(false);
    expect(mediaJob.safeParse({ ...job, mediaId: 'x' }).success).toBe(false);
    expect(processJobId(job.mediaId)).toBe('process-0193b4c6-1d2e-7f00-8a00-000000000002');
  });
});
