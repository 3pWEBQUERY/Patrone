import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileTypeFromFile } from 'file-type';
import type { Logger } from 'pino';
import type { Database } from '@aera/db';
import {
  acceptedTypes,
  isPicturePurpose,
  maxBytes,
  ORIGINAL,
  type SizeLimits,
  type StoredVariant,
} from '@aera/media';
import { mediaKey, ObjectTooLargeError, uploadKey, type Storage } from '@aera/storage';
import { scanFile, type ClamdOptions } from './clamd.js';
import { readDurationMs } from './duration.js';
import { makePictures, UnreadablePictureError } from './pictures.js';

/**
 * Checks one upload (PRD section 12, «Uploads») in this order:
 *
 * 1. Is it there, and is it the size that was announced and allowed?
 * 2. Is it what its first bytes say (magic bytes), and is that type allowed?
 * 3. Does the virus scan find nothing?
 * 4. Pictures: can they be decoded? They are written anew without metadata
 *    and with their variants. Audio and video: how long do they run?
 *
 * The worker reads the upload once into a local file and works only on that
 * copy: an upload link can be used again until it expires, so what is in the
 * bucket may change while this runs. What passed goes to the media path;
 * the upload is removed in every outcome.
 */

export type MediaRejectionReason =
  'upload_missing' | 'too_large' | 'wrong_type' | 'unreadable' | 'infected' | 'processing_failed';

export type ProcessOutcome =
  | { readonly outcome: 'ready'; readonly contentType: string; readonly variants: number }
  | { readonly outcome: 'rejected'; readonly reason: MediaRejectionReason }
  /** Nothing to do: the file is gone, in the trash or already checked. */
  | { readonly outcome: 'skipped' };

export interface MediaDeps {
  readonly db: Database;
  readonly storage: Storage;
  readonly limits: SizeLimits;
  readonly clamd: ClamdOptions;
  readonly logger: Logger;
  readonly now?: () => Date;
}

export interface MediaRef {
  readonly creatorId: string;
  readonly mediaId: string;
}

/** Marks a file as refused and removes its upload. Exported for the final failure. */
export async function rejectMedia(
  deps: MediaDeps,
  ref: MediaRef,
  reason: MediaRejectionReason,
): Promise<ProcessOutcome> {
  const now = deps.now ?? (() => new Date());
  const tenant = deps.db.forCreator(ref.creatorId);
  // Only a file still being checked; a deleted or finished one stays as it is.
  await tenant.media.updateMany({
    where: { id: ref.mediaId, status: { in: ['awaiting_upload', 'processing'] } },
    data: { status: 'rejected', rejection: reason, processedAt: now() },
  });
  await deps.storage.remove([uploadKey(ref.creatorId, ref.mediaId)]);
  deps.logger.info({ mediaId: ref.mediaId, reason }, 'upload refused');
  return { outcome: 'rejected', reason };
}

export async function processMedia(deps: MediaDeps, ref: MediaRef): Promise<ProcessOutcome> {
  const now = deps.now ?? (() => new Date());
  const tenant = deps.db.forCreator(ref.creatorId);
  const media = await tenant.media.findUnique({ where: { id: ref.mediaId } });
  if (media === null || media.status !== 'processing') return { outcome: 'skipped' };

  const limit = maxBytes(media.purpose, deps.limits);
  const upload = uploadKey(ref.creatorId, ref.mediaId);
  const found = await deps.storage.stat(upload);
  if (found === null) return rejectMedia(deps, ref, 'upload_missing');
  if (found.byteSize > limit) return rejectMedia(deps, ref, 'too_large');
  if (found.byteSize !== Number(media.byteSize)) return rejectMedia(deps, ref, 'upload_missing');

  const folder = await mkdtemp(join(tmpdir(), 'aera-media-'));
  try {
    const local = join(folder, 'upload');
    try {
      await deps.storage.download(upload, local, { maxBytes: limit });
    } catch (error) {
      if (error instanceof ObjectTooLargeError) return await rejectMedia(deps, ref, 'too_large');
      throw error;
    }

    const type = await fileTypeFromFile(local);
    if (type === undefined || !acceptedTypes(media.purpose).includes(type.mime)) {
      return await rejectMedia(deps, ref, 'wrong_type');
    }

    const scan = await scanFile(local, deps.clamd);
    if (!scan.clean) {
      deps.logger.warn(
        { mediaId: ref.mediaId, signature: scan.signature },
        'virus scan found something',
      );
      return await rejectMedia(deps, ref, 'infected');
    }

    const written: string[] = [];
    let variants: StoredVariant[];
    let size: { width: number; height: number } | null = null;
    let durationMs: number | null = null;
    if (isPicturePurpose(media.purpose)) {
      let pictures;
      try {
        pictures = await makePictures(local, media.purpose, type.mime);
      } catch (error) {
        if (error instanceof UnreadablePictureError)
          return await rejectMedia(deps, ref, 'unreadable');
        throw error;
      }
      variants = [];
      for (const picture of [pictures.original, ...pictures.variants]) {
        const key = mediaKey(ref.creatorId, ref.mediaId, picture.name);
        await deps.storage.write(key, picture.body, { contentType: picture.contentType });
        written.push(key);
        variants.push({
          name: picture.name,
          contentType: picture.contentType,
          byteSize: picture.body.length,
          width: picture.width,
          height: picture.height,
        });
      }
      size = { width: pictures.original.width, height: pictures.original.height };
    } else {
      const key = mediaKey(ref.creatorId, ref.mediaId, ORIGINAL);
      await deps.storage.write(key, { file: local }, { contentType: type.mime });
      written.push(key);
      variants = [{ name: ORIGINAL, contentType: type.mime, byteSize: found.byteSize }];
      if (media.purpose === 'audio' || media.purpose === 'video') {
        durationMs = await readDurationMs(local, type.mime);
      }
    }

    const updated = await tenant.media.updateMany({
      where: { id: ref.mediaId, status: 'processing' },
      data: {
        status: 'ready',
        contentType: type.mime,
        width: size?.width ?? null,
        height: size?.height ?? null,
        durationMs,
        variants,
        processedAt: now(),
      },
    });
    if (updated.count === 0) {
      // Deleted while it was being checked: nothing of it stays outside the trash.
      await deps.storage.remove(written);
      await deps.storage.remove([upload]);
      return { outcome: 'skipped' };
    }
    await deps.storage.remove([upload]);
    deps.logger.info(
      { mediaId: ref.mediaId, contentType: type.mime, variants: variants.length },
      'upload ready',
    );
    return { outcome: 'ready', contentType: type.mime, variants: variants.length };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
