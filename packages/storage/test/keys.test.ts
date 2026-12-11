import { describe, expect, it } from 'vitest';
import { contentDisposition } from '../src/content-disposition.js';
import {
  exportKey,
  exportOf,
  mediaKey,
  StorageKeyError,
  trashedMediaOf,
  trashKey,
  uploadKey,
} from '../src/keys.js';

const creator = '0193b4c6-1d2e-7f00-8a00-000000000001';
const media = '0193b4c6-1d2e-7f00-8a00-000000000002';

describe('object keys', () => {
  it('hold only ids and fixed names', () => {
    expect(uploadKey(creator, media)).toBe(`uploads/${creator}/${media}`);
    expect(mediaKey(creator, media, 'w960')).toBe(`creators/${creator}/media/${media}/w960`);
    expect(trashKey(mediaKey(creator, media, 'original'))).toBe(
      `trash/creators/${creator}/media/${media}/original`,
    );
  });

  it('refuse anything a user could have typed', () => {
    for (const bad of ['../etc', '', creator.toUpperCase(), `${creator}/x`]) {
      expect(() => uploadKey(bad, media)).toThrow(StorageKeyError);
      expect(() => mediaKey(creator, bad, 'original')).toThrow(StorageKeyError);
    }
    for (const variant of ['', 'Original', 'w960/../x', 'a'.repeat(33), '-w960']) {
      expect(() => mediaKey(creator, media, variant)).toThrow('Invalid variant name');
    }
  });

  it('send only checked files to the trash', () => {
    expect(() => trashKey(uploadKey(creator, media))).toThrow('Only media keys go to the trash');
  });

  it('name the file of a trash object, and nothing else', () => {
    expect(trashedMediaOf(trashKey(mediaKey(creator, media, 'blur-2')))).toEqual({
      creatorId: creator,
      mediaId: media,
    });
    for (const other of [
      mediaKey(creator, media, 'original'),
      uploadKey(creator, media),
      `trash/creators/${creator}/media/${media}`,
      `trash/creators/${creator}/media/${media}/original/x`,
      `trash/creators/${'-'.repeat(36)}/media/${media}/original`,
    ]) {
      expect(trashedMediaOf(other), other).toBeNull();
    }
  });

  it('keep a person’s data export under their id, and read it back (F-50)', () => {
    expect(exportKey(creator, media)).toBe(`exports/${creator}/${media}.zip`);
    expect(exportOf(exportKey(creator, media))).toEqual({ userId: creator, exportId: media });
    for (const bad of ['../etc', '', creator.toUpperCase()]) {
      expect(() => exportKey(bad, media)).toThrow(StorageKeyError);
      expect(() => exportKey(creator, bad)).toThrow(StorageKeyError);
    }
    for (const other of [
      `exports/${creator}/${media}`,
      `exports/${creator}/${media}.zip/x`,
      `exports/${'-'.repeat(36)}/${media}.zip`,
      uploadKey(creator, media),
    ]) {
      expect(exportOf(other), other).toBeNull();
    }
  });
});

describe('content disposition', () => {
  it('names the file for old and new browsers', () => {
    expect(contentDisposition('attachment', 'Notenblatt.pdf')).toBe(
      `attachment; filename="Notenblatt.pdf"; filename*=UTF-8''Notenblatt.pdf`,
    );
    expect(contentDisposition('inline', 'Zürich (Herbst)*.jpg')).toBe(
      `inline; filename="Zurich (Herbst)*.jpg"; filename*=UTF-8''Z%C3%BCrich%20%28Herbst%29%2A.jpg`,
    );
    expect(contentDisposition('attachment', '東京.zip')).toBe(
      `attachment; filename="__.zip"; filename*=UTF-8''%E6%9D%B1%E4%BA%AC.zip`,
    );
  });

  it('drops quotes, slashes and control characters', () => {
    expect(contentDisposition('attachment', 'a"b\\c/d\r\ne.txt')).toBe(
      `attachment; filename="abcde.txt"; filename*=UTF-8''abcde.txt`,
    );
    expect(contentDisposition('attachment', 'x'.repeat(300))).toContain(
      `filename="${'x'.repeat(200)}"`,
    );
  });

  it('leaves the name out when there is none', () => {
    expect(contentDisposition('inline')).toBe('inline');
    expect(contentDisposition('attachment', ' "/" ')).toBe('attachment');
  });
});
