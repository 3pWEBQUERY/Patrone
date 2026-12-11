import sharp, { type Sharp } from 'sharp';
import {
  MAX_PICTURE_PIXELS,
  ORIGINAL,
  VARIANTS,
  type MediaPurpose,
  type VariantSpec,
} from '@aera/media';

/**
 * Pictures are decoded once and written anew (PRD section 12, «Entfernen von
 * Standortdaten»). Writing anew drops every piece of metadata: GPS position,
 * camera, owner, thumbnails and colour profiles (sharp keeps none unless
 * asked to). The picture is turned upright first, so dropping the
 * orientation tag changes nothing for the viewer.
 */

export interface MadePicture {
  readonly name: string;
  readonly contentType: string;
  readonly body: Buffer;
  readonly width: number;
  readonly height: number;
}

export interface MadePictures {
  /** The cleaned original, in its own format. */
  readonly original: MadePicture;
  readonly variants: readonly MadePicture[];
}

export class UnreadablePictureError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('The picture cannot be read', options);
    this.name = 'UnreadablePictureError';
  }
}

/** Blur radius per strength, for a picture 32 px on its long side (PRD M-7). */
const BLUR_SIGMA: Readonly<Record<1 | 2 | 3, number>> = { 1: 1.2, 2: 2, 3: 3 };

function writeAs(pipeline: Sharp, contentType: string): Sharp {
  switch (contentType) {
    case 'image/jpeg':
      return pipeline.jpeg({ quality: 90, mozjpeg: true });
    case 'image/png':
      return pipeline.png({ compressionLevel: 9 });
    case 'image/webp':
      return pipeline.webp({ quality: 90 });
    default:
      throw new UnreadablePictureError();
  }
}

function variant(base: Sharp, spec: VariantSpec, width: number, height: number): Sharp {
  switch (spec.fit) {
    case 'width':
      return base
        .clone()
        .resize({ width: spec.size, withoutEnlargement: true })
        .webp({ quality: 82 });
    case 'square': {
      // As the prototype: a centred square, at most `size`, never enlarged.
      const side = Math.min(spec.size, width, height);
      return base
        .clone()
        .resize(side, side, { fit: 'cover', position: 'centre' })
        .webp({ quality: 82 });
    }
    case 'blur':
      return base
        .clone()
        .resize(spec.size, spec.size, { fit: 'inside' })
        .blur(BLUR_SIGMA[spec.strength])
        .webp({ quality: 60 });
  }
}

async function render(name: string, contentType: string, pipeline: Sharp): Promise<MadePicture> {
  const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
  return { name, contentType, body: data, width: info.width, height: info.height };
}

/** Checks the picture, cleans it and makes the variants of its purpose. */
export async function makePictures(
  file: string,
  purpose: MediaPurpose,
  contentType: string,
): Promise<MadePictures> {
  // `failOn: 'error'` refuses broken files instead of decoding what it can.
  const base = sharp(file, { limitInputPixels: MAX_PICTURE_PIXELS, failOn: 'error' }).rotate();
  let original: MadePicture;
  try {
    original = await render(ORIGINAL, contentType, writeAs(base.clone(), contentType));
  } catch (error) {
    throw new UnreadablePictureError({ cause: error });
  }
  const variants: MadePicture[] = [];
  for (const spec of VARIANTS[purpose]) {
    variants.push(
      await render(spec.name, 'image/webp', variant(base, spec, original.width, original.height)),
    );
  }
  return { original, variants };
}
