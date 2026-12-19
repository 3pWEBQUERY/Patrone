import { describe, expect, it } from 'vitest';
import {
  acceptedTypes,
  AUDIO_TYPES,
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
  VIDEO_TYPES,
} from '../src/rules.js';
import { mediaJob, processJobId } from '../src/jobs.js';
import {
  CACHE_TAG_HEADER,
  creatorCacheTag,
  mediaCacheTag,
  publicPictureCacheTags,
} from '../src/cache.js';

const limits = { imageMaxBytes: 15 * 1024 * 1024, fileMaxBytes: 500 * 1024 * 1024 };

describe('upload rules', () => {
  it('take pictures as JPG, PNG or WebP up to the picture limit', () => {
    for (const purpose of [
      'avatar',
      'cover',
      'image',
      'logo',
      'product_image',
      'forum_image',
      'channel_image',
    ] as const) {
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

  it('take the sound and video of posts as files up to the file limit', () => {
    expect(isPicturePurpose('audio')).toBe(false);
    expect(isPicturePurpose('video')).toBe(false);
    expect(acceptedTypes('audio')).toBe(AUDIO_TYPES);
    expect(AUDIO_TYPES).toEqual(expect.arrayContaining(['audio/mpeg', 'audio/wav', 'audio/flac']));
    expect(AUDIO_TYPES.every((type) => type.startsWith('audio/'))).toBe(true);
    expect(acceptedTypes('video')).toBe(VIDEO_TYPES);
    expect(VIDEO_TYPES).toEqual(['video/mp4', 'video/webm', 'video/quicktime']);
    expect(maxBytes('audio', limits)).toBe(500 * 1024 * 1024);
    expect(maxBytes('video', limits)).toBe(500 * 1024 * 1024);
    expect(VARIANTS.audio).toEqual([]);
    expect(VARIANTS.video).toEqual([]);
  });

  it('make only profile and cover pictures public, never their original', () => {
    expect(MEDIA_PURPOSES.filter(isPublicPurpose)).toEqual(['avatar', 'cover', 'logo']);
    // F-38: the logo is public in its scaled version only.
    expect(isPublicVariant('logo', 'w600')).toBe(true);
    expect(isPublicVariant('logo', ORIGINAL)).toBe(false);
    expect(isPublicVariant('avatar', 's400')).toBe(true);
    expect(isPublicVariant('cover', 'w1800')).toBe(true);
    expect(isPublicVariant('avatar', ORIGINAL)).toBe(false);
    expect(isPublicVariant('image', 'w960')).toBe(false);
    expect(isPublicVariant('image', 'blur-3')).toBe(false);
    expect(isPublicVariant('cover', 'w5000')).toBe(false);
    // F-91: a product picture is seen as the product's card is, never directly.
    expect(isPublicVariant('product_image', 'w480')).toBe(false);
  });

  it('give product pictures two widths and no frosted glass', () => {
    expect(VARIANTS.product_image).toEqual([
      { name: 'w480', fit: 'width', size: 480 },
      { name: 'w960', fit: 'width', size: 960 },
    ]);
  });

  it('give post pictures three frosted-glass versions and files none', () => {
    const blur = VARIANTS.image.filter((variant) => variant.fit === 'blur');
    expect(blur.map((variant) => variant.name)).toEqual(['blur-1', 'blur-2', 'blur-3']);
    expect(VARIANTS.avatar).toEqual([{ name: 's400', fit: 'square', size: 400 }]);
    expect(VARIANTS.logo).toEqual([{ name: 'w600', fit: 'width', size: 600 }]);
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
    const relocate = { ...job, kind: 'relocate' };
    expect(mediaJob.parse(relocate)).toEqual(relocate);
    expect(mediaJob.safeParse({ ...job, mediaId: null }).success).toBe(false);
  });

  it('purge one file, or with no file every public picture of the creator', () => {
    const file = {
      kind: 'purge',
      creatorId: '0193b4c6-1d2e-7f00-8a00-000000000001',
      mediaId: '0193b4c6-1d2e-7f00-8a00-000000000002',
    };
    expect(mediaJob.parse(file)).toEqual(file);
    expect(mediaJob.parse({ ...file, mediaId: null })).toEqual({ ...file, mediaId: null });
    expect(mediaJob.safeParse({ kind: 'purge', creatorId: file.creatorId }).success).toBe(false);
    expect(mediaJob.safeParse({ ...file, creatorId: 'creator' }).success).toBe(false);
  });
});

describe('cache tags', () => {
  const creatorId = '0193b4c6-1d2e-7f00-8a00-000000000001';
  const mediaId = '0193b4c6-1d2e-7f00-8a00-000000000002';

  it('name the file and the creator of a public picture', () => {
    expect(mediaCacheTag(mediaId)).toBe(`media-${mediaId}`);
    expect(creatorCacheTag(creatorId)).toBe(`creator-${creatorId}`);
    expect(publicPictureCacheTags(creatorId, mediaId)).toBe(
      `media-${mediaId},creator-${creatorId}`,
    );
    expect(CACHE_TAG_HEADER).toBe('cache-tag');
  });

  it('are printable ASCII without spaces, as Cloudflare asks', () => {
    for (const tag of publicPictureCacheTags(creatorId, mediaId).split(',')) {
      expect(tag).toMatch(/^[\x21-\x7e]+$/);
      expect(tag.length).toBeLessThanOrEqual(1024);
    }
  });
});
