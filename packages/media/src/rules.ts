import { z } from 'zod';

/**
 * What an upload may be, shared by the API (which hands out upload links)
 * and the worker (which checks what arrived). PRD section 12, «Uploads»:
 * type and size are checked, viruses are scanned for, location data is
 * removed from pictures.
 */

export const MEDIA_PURPOSES = [
  'avatar',
  'cover',
  'image',
  'file',
  'audio',
  'video',
  'logo',
  'product_image',
  'forum_image',
  'channel_image',
] as const;
export type MediaPurpose = (typeof MEDIA_PURPOSES)[number];

/**
 * Profile and cover pictures and the logo (F-38) are public (PRD section 10:
 * the API delivers them, a cache keeps them). Everything else leaves the
 * bucket only through a signed link after the access check.
 */
const PUBLIC_PURPOSES: ReadonlySet<MediaPurpose> = new Set(['avatar', 'cover', 'logo']);

export function isPublicPurpose(purpose: MediaPurpose): boolean {
  return PUBLIC_PURPOSES.has(purpose);
}

const PICTURE_PURPOSES: ReadonlySet<MediaPurpose> = new Set([
  'avatar',
  'cover',
  'image',
  'logo',
  'product_image',
  'forum_image',
  'channel_image',
]);

export function isPicturePurpose(purpose: MediaPurpose): boolean {
  return PICTURE_PURPOSES.has(purpose);
}

/** Pictures, as in the prototype: «Dieses Format geht nicht. Nimm JPG, PNG oder WebP.» */
export const PICTURE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/**
 * Files to download, such as products. Only types with a recognisable
 * signature (magic bytes); the list is a proposal (F-36).
 */
export const FILE_TYPES = [
  'application/pdf',
  'application/zip',
  'application/epub+zip',
  'audio/mpeg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/wav',
  'audio/flac',
  'audio/ogg',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/tiff',
] as const;

/** Audio of a post: the sound types of the file list. */
export const AUDIO_TYPES = FILE_TYPES.filter((type) => type.startsWith('audio/'));

/**
 * Video of a post (I-1). Until the video service of section 16 (F-22) takes
 * over, the file itself is kept and delivered; these containers have a
 * recognisable signature.
 */
export const VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'] as const;

/** Types a purpose accepts, as found in the file itself. */
export function acceptedTypes(purpose: MediaPurpose): readonly string[] {
  if (isPicturePurpose(purpose)) return PICTURE_TYPES;
  if (purpose === 'audio') return AUDIO_TYPES;
  if (purpose === 'video') return VIDEO_TYPES;
  return FILE_TYPES;
}

export interface SizeLimits {
  readonly imageMaxBytes: number;
  readonly fileMaxBytes: number;
}

export function maxBytes(purpose: MediaPurpose, limits: SizeLimits): number {
  return isPicturePurpose(purpose) ? limits.imageMaxBytes : limits.fileMaxBytes;
}

/**
 * Pictures larger than this are refused before they are decoded (a small
 * file can unpack into billions of pixels). 100 megapixels is more than any
 * camera of today delivers.
 */
export const MAX_PICTURE_PIXELS = 100_000_000;

/** The checked file itself; for pictures without location or other metadata. */
export const ORIGINAL = 'original';

export type VariantSpec =
  /** Scaled down to this width, never up. */
  | { readonly name: string; readonly fit: 'width'; readonly size: number }
  /** Cut to a centred square of this side, as the prototype does for the profile picture. */
  | { readonly name: string; readonly fit: 'square'; readonly size: number }
  /**
   * The frosted glass (PRD M-3, M-7): made on the server, small and blurred
   * beyond recognition, in three strengths.
   */
  | {
      readonly name: string;
      readonly fit: 'blur';
      readonly size: number;
      readonly strength: 1 | 2 | 3;
    };

/** Long side of the frosted-glass pictures, in pixels. */
const BLUR_SIZE = 32;

/**
 * Variants per purpose, made by the worker. Sizes follow the prototype where
 * it has them: the profile picture as a 400 px square, the cover at most
 * 1800 px wide.
 */
export const VARIANTS: Readonly<Record<MediaPurpose, readonly VariantSpec[]>> = {
  avatar: [{ name: 's400', fit: 'square', size: 400 }],
  cover: [
    { name: 'w900', fit: 'width', size: 900 },
    { name: 'w1800', fit: 'width', size: 1800 },
  ],
  image: [
    { name: 'w480', fit: 'width', size: 480 },
    { name: 'w960', fit: 'width', size: 960 },
    { name: 'w1600', fit: 'width', size: 1600 },
    { name: 'blur-1', fit: 'blur', size: BLUR_SIZE, strength: 1 },
    { name: 'blur-2', fit: 'blur', size: BLUR_SIZE, strength: 2 },
    { name: 'blur-3', fit: 'blur', size: BLUR_SIZE, strength: 3 },
  ],
  file: [],
  audio: [],
  video: [],
  /**
   * The logo in the head of the page (F-38), at most 600 px wide; WebP keeps
   * the transparency of a PNG.
   */
  logo: [{ name: 'w600', fit: 'width', size: 600 }],
  /**
   * The picture on a product's card (F-91, Bild 3). Not public: it is seen
   * as the card is, so a product locked by the moderation or in the trash
   * takes it along.
   */
  product_image: [
    { name: 'w480', fit: 'width', size: 480 },
    { name: 'w960', fit: 'width', size: 960 },
  ],
  /**
   * A picture of a forum topic (F-94), sent by a fan or the team. Seen as
   * its topic is; a locked area shows only titles (M-13), so it needs no
   * frosted glass.
   */
  forum_image: [
    { name: 'w480', fit: 'width', size: 480 },
    { name: 'w960', fit: 'width', size: 960 },
    { name: 'w1600', fit: 'width', size: 1600 },
  ],
  /**
   * A picture of a channel message (F-98), sent by a fan or the team. Seen
   * as its channel is; a locked channel shows no messages at all, so it
   * needs no frosted glass.
   */
  channel_image: [
    { name: 'w480', fit: 'width', size: 480 },
    { name: 'w960', fit: 'width', size: 960 },
    { name: 'w1600', fit: 'width', size: 1600 },
  ],
};

/**
 * Whether anyone may load this variant without a check: the scaled
 * versions of a public picture. Its original never is, so nobody gets the
 * full upload of a profile picture.
 */
export function isPublicVariant(purpose: MediaPurpose, name: string): boolean {
  return isPublicPurpose(purpose) && VARIANTS[purpose].some((variant) => variant.name === name);
}

/** A variant as stored with the file (column `variants`). */
export const storedVariant = z.object({
  name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/),
  contentType: z.string().min(1),
  byteSize: z.number().int().positive(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
});
export const storedVariants = z.array(storedVariant);
export type StoredVariant = z.infer<typeof storedVariant>;
