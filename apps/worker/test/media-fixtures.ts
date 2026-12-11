import { crc32 } from 'node:zlib';
import sharp from 'sharp';

/**
 * Files for the upload tests, made at run time: nothing binary sits in the
 * repository, and the virus test pattern never appears whole in a source
 * file a local virus scanner might trip over.
 */

/** The EICAR test pattern: every virus scanner reports it, and it does nothing. */
export function eicar(): Buffer {
  return Buffer.from(
    ['X5O!P%@AP[4\\PZX54(P^)7CC)7}$', 'EICAR-STANDARD-ANTIVIRUS-', 'TEST-FILE!$H+H*'].join(''),
  );
}

/** A ZIP archive holding one file, stored without compression. */
export function zipOf(name: string, data: Buffer): Buffer {
  const fileName = Buffer.from(name);
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(10, 4);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(fileName.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(10, 6);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(fileName.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + fileName.length, 12);
  end.writeUInt32LE(local.length + fileName.length + data.length, 16);
  return Buffer.concat([local, fileName, data, central, fileName, end]);
}

/** A small, valid PDF with one empty page. */
export function pdf(): Buffer {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body);
}

/** Where the test photo was «taken»: Zurich. */
export const PHOTO_PLACE = { latitude: 47.3667, longitude: 8.5333 };

interface PictureOptions {
  readonly width: number;
  readonly height: number;
  readonly format?: 'jpeg' | 'png' | 'webp' | 'gif';
  /** EXIF orientation as a camera writes it; 6 means «turn 90° clockwise». */
  readonly orientation?: number;
  /** Adds GPS position, camera and owner, as a phone photo has them. */
  readonly withPlace?: boolean;
}

/** A picture with a gradient, so that resizing and blurring change its bytes. */
export async function picture(options: PictureOptions): Promise<Buffer> {
  const { width, height } = options;
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 3;
      pixels[at] = Math.round((x / width) * 255);
      pixels[at + 1] = Math.round((y / height) * 255);
      pixels[at + 2] = (x + y) % 2 === 0 ? 200 : 40;
    }
  }
  let image = sharp(pixels, { raw: { width, height, channels: 3 } });
  switch (options.format ?? 'jpeg') {
    case 'jpeg':
      image = image.jpeg({ quality: 92 });
      break;
    case 'png':
      image = image.png();
      break;
    case 'webp':
      image = image.webp();
      break;
    case 'gif':
      image = image.gif();
      break;
  }
  if (options.withPlace) {
    image = image.withExif({
      IFD0: { Make: 'Aera Testkamera', Copyright: 'Alex Beispiel' },
      IFD3: {
        GPSLatitudeRef: 'N',
        GPSLatitude: '47/1 22/1 0/1',
        GPSLongitudeRef: 'E',
        GPSLongitude: '8/1 32/1 0/1',
      },
    });
  }
  if (options.orientation !== undefined) {
    image = image.withMetadata({ orientation: options.orientation });
  }
  return image.toBuffer();
}

/**
 * A PNG whose header claims a size above the pixel limit; decoding it would
 * need gigabytes of memory.
 */
export async function oversizedPng(width: number, height: number): Promise<Buffer> {
  const png = await sharp({
    create: { width: 1, height: 1, channels: 3, background: '#000000' },
  })
    .png()
    .toBuffer();
  const patched = Buffer.from(png);
  // Signature (8 bytes), then the IHDR chunk: length (4), type (4), data (13), CRC (4).
  patched.writeUInt32BE(width, 16);
  patched.writeUInt32BE(height, 20);
  patched.writeUInt32BE(crc32(patched.subarray(12, 29)), 29);
  return patched;
}

/** A WAV file of silence: 8-bit mono at 8 kHz, as long as asked. */
export function wav(seconds: number, rate = 8000): Buffer {
  const samples = Math.round(seconds * rate);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + samples, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate, 28);
  header.writeUInt16LE(1, 32);
  header.writeUInt16LE(8, 34);
  header.write('data', 36);
  header.writeUInt32LE(samples, 40);
  return Buffer.concat([header, Buffer.alloc(samples, 128)]);
}

function box(type: string, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length, 0);
  head.write(type, 4);
  return Buffer.concat([head, body]);
}

/** The header of an MP4 video: its type and its length, without any frames. */
export function mp4(seconds: number): Buffer {
  const ftyp = box(
    'ftyp',
    Buffer.from('isom'),
    Buffer.from([0, 0, 2, 0]),
    Buffer.from('isomiso2mp41'),
  );
  const mvhd = Buffer.alloc(100);
  mvhd.writeUInt32BE(1000, 12); // time scale: milliseconds
  mvhd.writeUInt32BE(Math.round(seconds * 1000), 16);
  mvhd.writeUInt32BE(0x00010000, 20); // rate 1.0
  mvhd.writeUInt16BE(0x0100, 24); // volume 1.0
  mvhd.writeUInt32BE(0x00010000, 36); // identity matrix
  mvhd.writeUInt32BE(0x00010000, 52);
  mvhd.writeUInt32BE(0x40000000, 68);
  mvhd.writeUInt32BE(2, 96); // next track
  return Buffer.concat([ftyp, box('moov', box('mvhd', mvhd))]);
}
