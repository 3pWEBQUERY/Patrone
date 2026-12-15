import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import exifr from 'exifr';
import sharp from 'sharp';
import { makePictures, UnreadablePictureError } from '../src/media/pictures.js';
import { oversizedPng, picture } from './media-fixtures.js';

/**
 * Pictures are written anew without metadata (PRD section 12) and get the
 * variants of their purpose (avatar and cover as in the prototype, blurred
 * previews in three strengths for PRD M-7).
 */

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

async function tempFile(data: Buffer): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'aera-pictures-'));
  cleanups.push(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, 'upload');
  await writeFile(file, data);
  return file;
}

const sizes = (made: { name: string; width: number; height: number }[]) =>
  Object.fromEntries(made.map(({ name, width, height }) => [name, `${width}x${height}`]));

describe('cleaning a picture', () => {
  it('removes position, camera and owner, and turns the picture upright', async () => {
    const photo = await picture({ width: 300, height: 200, withPlace: true, orientation: 6 });
    // The test photo really carries what must go.
    expect(await exifr.gps(photo)).toMatchObject({ latitude: expect.closeTo(47.37, 2) });
    expect(await exifr.parse(photo)).toMatchObject({ Make: 'Aera Testkamera' });

    const made = await makePictures(await tempFile(photo), 'image', 'image/jpeg');
    expect(await exifr.parse(made.original.body)).toBeUndefined();
    for (const output of [made.original, ...made.variants]) {
      // Whatever the format, none of it is left in the bytes.
      expect(output.body.includes('Aera Testkamera'), output.name).toBe(false);
      expect(output.body.includes('Alex Beispiel'), output.name).toBe(false);
      const metadata = await sharp(output.body).metadata();
      expect(metadata.exif, output.name).toBeUndefined();
      expect(metadata.xmp, output.name).toBeUndefined();
      expect(metadata.orientation, output.name).toBeUndefined();
    }
    // Turned upright: the camera held it on its side.
    expect(made.original).toMatchObject({ contentType: 'image/jpeg', width: 200, height: 300 });
  });

  it('keeps the format of the original', async () => {
    for (const format of ['png', 'webp'] as const) {
      const made = await makePictures(
        await tempFile(await picture({ width: 120, height: 80, format })),
        'image',
        `image/${format}`,
      );
      expect(made.original.contentType).toBe(`image/${format}`);
      expect((await sharp(made.original.body).metadata()).format).toBe(format);
    }
  });
});

describe('variants', () => {
  it('makes three widths and three blurred previews of a post picture', async () => {
    const made = await makePictures(
      await tempFile(await picture({ width: 2000, height: 1000 })),
      'image',
      'image/jpeg',
    );
    expect(sizes([made.original])).toEqual({ original: '2000x1000' });
    expect(sizes([...made.variants])).toEqual({
      w480: '480x240',
      w960: '960x480',
      w1600: '1600x800',
      'blur-1': '32x16',
      'blur-2': '32x16',
      'blur-3': '32x16',
    });
    for (const variant of made.variants) {
      expect(variant.contentType).toBe('image/webp');
      expect((await sharp(variant.body).metadata()).format).toBe('webp');
    }
    // Each strength is its own picture.
    const blurred = made.variants.filter((variant) => variant.name.startsWith('blur'));
    expect(new Set(blurred.map((variant) => variant.body.toString('base64'))).size).toBe(3);
  });

  it('never enlarges a small picture', async () => {
    const made = await makePictures(
      await tempFile(await picture({ width: 300, height: 200 })),
      'image',
      'image/jpeg',
    );
    expect(sizes([...made.variants])).toMatchObject({
      w480: '300x200',
      w960: '300x200',
      w1600: '300x200',
    });
  });

  it('cuts a centred square for the profile picture, as the prototype does', async () => {
    const large = await makePictures(
      await tempFile(await picture({ width: 1000, height: 600, format: 'png' })),
      'avatar',
      'image/png',
    );
    expect(sizes([...large.variants])).toEqual({ s400: '400x400' });
    const small = await makePictures(
      await tempFile(await picture({ width: 300, height: 200, format: 'png' })),
      'avatar',
      'image/png',
    );
    expect(sizes([...small.variants])).toEqual({ s400: '200x200' });
  });

  it('makes the cover at most 1800 px wide', async () => {
    const made = await makePictures(
      await tempFile(await picture({ width: 2400, height: 1000, format: 'webp' })),
      'cover',
      'image/webp',
    );
    expect(sizes([...made.variants])).toEqual({ w900: '900x375', w1800: '1800x750' });
  });

  it('makes the logo at most 600 px wide and keeps its transparency (F-38)', async () => {
    // A transparent PNG with an opaque bar in the middle, as logos are.
    const logo = await sharp({
      create: { width: 1200, height: 300, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .composite([
        {
          input: await sharp({
            create: { width: 600, height: 100, channels: 4, background: '#242333' },
          })
            .png()
            .toBuffer(),
          top: 100,
          left: 300,
        },
      ])
      .png()
      .toBuffer();
    const made = await makePictures(await tempFile(logo), 'logo', 'image/png');
    expect(sizes([...made.variants])).toEqual({ w600: '600x150' });
    const [variant] = made.variants;
    expect(variant?.contentType).toBe('image/webp');
    const meta = await sharp(variant?.body).metadata();
    expect(meta.hasAlpha).toBe(true);
    const corner = await sharp(variant?.body)
      .extract({ left: 0, top: 0, width: 1, height: 1 })
      .raw()
      .toBuffer();
    expect(corner[3]).toBe(0);
  });
});

describe('pictures that cannot be used', () => {
  it('refuses a broken file', async () => {
    const whole = await picture({ width: 400, height: 300 });
    const broken = whole.subarray(0, Math.floor(whole.length / 2));
    await expect(makePictures(await tempFile(broken), 'image', 'image/jpeg')).rejects.toThrow(
      UnreadablePictureError,
    );
  });

  it('refuses a picture larger than 100 megapixels before decoding it', async () => {
    const file = await tempFile(await oversizedPng(20_000, 20_000));
    await expect(makePictures(file, 'image', 'image/png')).rejects.toThrow(UnreadablePictureError);
  });

  it('refuses a format pictures may not have', async () => {
    const file = await tempFile(await picture({ width: 40, height: 40, format: 'gif' }));
    await expect(makePictures(file, 'image', 'image/gif')).rejects.toThrow(UnreadablePictureError);
  });
});
