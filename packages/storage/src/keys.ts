/**
 * Where objects live in the bucket (PRD section 10, «Umgang mit dem Bucket»).
 *
 * - `uploads/<creator>/<media>`: what the browser sent. Nobody ever gets a
 *   link to it: an upload link can be used again until it expires, so the
 *   worker reads it once, checks that copy and writes what passed to
 *   `creators/`.
 * - `creators/<creator>/media/<media>/<variant>`: checked files and the
 *   variants made from them. Only these get download links.
 * - `trash/creators/…`: deleted files for the retention period (PRD
 *   section 12, the bucket has no versioning).
 * - `exports/<user>/<export>.zip`: a person's export of their own data
 *   (F-7, F-50), until it expires.
 *
 * Keys contain only ids and fixed names, never a file name from a user.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VARIANT = /^[a-z0-9][a-z0-9-]{0,31}$/;

export const UPLOADS_PREFIX = 'uploads/';
export const MEDIA_PREFIX = 'creators/';
export const TRASH_PREFIX = 'trash/';
export const EXPORTS_PREFIX = 'exports/';

export class StorageKeyError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = 'StorageKeyError';
  }
}

function uuid(value: string, name: string): string {
  if (!UUID.test(value)) throw new StorageKeyError(`${name} must be a lowercase UUID`);
  return value;
}

/** Where the browser puts a new file. */
export function uploadKey(creatorId: string, mediaId: string): string {
  return `${UPLOADS_PREFIX}${uuid(creatorId, 'creatorId')}/${uuid(mediaId, 'mediaId')}`;
}

/** A checked file or one of its variants, such as `original` or `w960`. */
export function mediaKey(creatorId: string, mediaId: string, variant: string): string {
  if (!VARIANT.test(variant)) throw new StorageKeyError(`Invalid variant name: ${variant}`);
  return `${MEDIA_PREFIX}${uuid(creatorId, 'creatorId')}/media/${uuid(mediaId, 'mediaId')}/${variant}`;
}

/** The place of a checked file while it is in the trash. */
export function trashKey(key: string): string {
  if (!key.startsWith(MEDIA_PREFIX)) throw new StorageKeyError('Only media keys go to the trash');
  return `${TRASH_PREFIX}${key}`;
}

const TRASHED_MEDIA =
  /^trash\/creators\/([0-9a-f-]{36})\/media\/([0-9a-f-]{36})\/[a-z0-9][a-z0-9-]{0,31}$/;

/** The file a trash object belongs to, or null for any other key. */
export function trashedMediaOf(key: string): { creatorId: string; mediaId: string } | null {
  const match = TRASHED_MEDIA.exec(key);
  if (match === null) return null;
  const [, creatorId = '', mediaId = ''] = match;
  return UUID.test(creatorId) && UUID.test(mediaId) ? { creatorId, mediaId } : null;
}

/** The archive of a person's data export (F-50). */
export function exportKey(userId: string, exportId: string): string {
  return `${EXPORTS_PREFIX}${uuid(userId, 'userId')}/${uuid(exportId, 'exportId')}.zip`;
}

const EXPORT_ARCHIVE = /^exports\/([0-9a-f-]{36})\/([0-9a-f-]{36})\.zip$/;

/** The export an archive belongs to, or null for any other key. */
export function exportOf(key: string): { userId: string; exportId: string } | null {
  const match = EXPORT_ARCHIVE.exec(key);
  if (match === null) return null;
  const [, userId = '', exportId = ''] = match;
  return UUID.test(userId) && UUID.test(exportId) ? { userId, exportId } : null;
}
