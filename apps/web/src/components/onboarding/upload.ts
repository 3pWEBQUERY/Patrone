import { callApi, NETWORK_ERROR } from '../../auth/api';
import type { MediaRef } from './model';

/** The picture types the media API takes for profile and cover pictures. */
export const PICTURE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export type PicturePurpose = 'avatar' | 'cover';

/** Pictures of the page: the two of the onboarding and the logo of its design (F-38). */
export type PagePicturePurpose = PicturePurpose | 'logo';

/** Every picture uploaded as such: those of the page and a product's picture (F-91). */
export type UploadPicturePurpose = PagePicturePurpose | 'product_image';

export type UploadProblem =
  'wrong_type' | 'too_large' | 'unreadable' | 'rejected' | 'network' | 'unknown';

export type UploadResult =
  | { readonly ok: true; readonly media: MediaRef }
  | { readonly ok: false; readonly problem: UploadProblem };

/** Why the worker refused a file (media.rejection), as the onboarding explains it. */
export function rejectionProblem(rejection: string | null): UploadProblem {
  switch (rejection) {
    case 'too_large':
      return 'too_large';
    case 'wrong_type':
      return 'wrong_type';
    case 'unreadable':
    case 'processing_failed':
      return 'unreadable';
    default:
      return 'rejected';
  }
}

/** The checks the template makes before it takes a picture. */
export function checkPicture(file: File, maxBytes: number): UploadProblem | null {
  if (!(PICTURE_TYPES as readonly string[]).includes(file.type)) return 'wrong_type';
  if (file.size > maxBytes) return 'too_large';
  return null;
}

async function opens(file: File): Promise<boolean> {
  if (typeof createImageBitmap !== 'function') return true;
  try {
    const bitmap = await createImageBitmap(file);
    bitmap.close();
    return true;
  } catch {
    return false;
  }
}

interface UploadStart {
  media: MediaRef;
  upload: { url: string; method: 'PUT'; headers: Record<string, string> };
}

/**
 * Uploads a profile or cover picture (BAUPLAN section 4) or a logo (F-38): the API signs a
 * link, the browser puts the file into the bucket, and the API hands it to
 * the worker, which checks it and makes the variants.
 */
export async function uploadPicture(options: {
  creatorId: string;
  purpose: UploadPicturePurpose;
  file: File;
  maxBytes: number;
  csrfToken: string;
}): Promise<UploadResult> {
  const { file, maxBytes } = options;
  const problem = checkPicture(file, maxBytes);
  if (problem !== null) return { ok: false, problem };
  if (!(await opens(file))) return { ok: false, problem: 'unreadable' };
  return uploadMedia({ ...options, contentType: file.type });
}

/** The type the browser reports; the worker reads the real one from the file. */
const UNKNOWN_TYPE = 'application/octet-stream';

/**
 * Uploads a file of a product (BAUPLAN section 7). Its type is checked by
 * the worker, which also scans it for viruses.
 */
export async function uploadFile(options: {
  creatorId: string;
  file: File;
  maxBytes: number;
  csrfToken: string;
}): Promise<UploadResult> {
  if (options.file.size > options.maxBytes) return { ok: false, problem: 'too_large' };
  return uploadMedia({
    ...options,
    purpose: 'file',
    contentType: options.file.type === '' ? UNKNOWN_TYPE : options.file.type,
  });
}

/** The kinds of upload a post holds (BAUPLAN section 8). */
export type PostUploadPurpose = 'image' | 'video' | 'audio' | 'file';

/**
 * Uploads a picture, video, audio or file of a post. The worker checks its
 * type and scans it; pictures lose their location data and get the widths
 * and frosted versions of the glass.
 */
export async function uploadPostMedia(options: {
  creatorId: string;
  purpose: PostUploadPurpose;
  file: File;
  maxBytes: number;
  csrfToken: string;
}): Promise<UploadResult> {
  const { file, purpose } = options;
  if (purpose === 'image' && !(PICTURE_TYPES as readonly string[]).includes(file.type)) {
    return { ok: false, problem: 'wrong_type' };
  }
  if (file.size > options.maxBytes) return { ok: false, problem: 'too_large' };
  return uploadMedia({ ...options, contentType: file.type === '' ? UNKNOWN_TYPE : file.type });
}

/** The API keeps names of up to 255 characters. */
function fileNameOf(file: File, fallback: string): string {
  const name = file.name.trim() === '' ? fallback : file.name.trim();
  return [...name].slice(0, 255).join('');
}

async function uploadMedia(options: {
  creatorId: string;
  purpose: UploadPicturePurpose | PostUploadPurpose;
  file: File;
  contentType: string;
  csrfToken: string;
}): Promise<UploadResult> {
  const { creatorId, purpose, file, contentType, csrfToken } = options;
  const base = `/v1/creators/${creatorId}/media`;
  const start = await callApi<UploadStart>(base, {
    method: 'POST',
    csrfToken,
    body: { purpose, fileName: fileNameOf(file, purpose), contentType, byteSize: file.size },
  });
  if (!start.ok) return { ok: false, problem: apiProblem(start.code) };

  try {
    const put = await fetch(start.data.upload.url, {
      method: start.data.upload.method,
      headers: start.data.upload.headers,
      body: file,
    });
    if (!put.ok) return { ok: false, problem: 'unknown' };
  } catch {
    return { ok: false, problem: 'network' };
  }

  const done = await callApi<MediaRef>(`${base}/${start.data.media.id}/complete`, {
    method: 'POST',
    csrfToken,
  });
  if (!done.ok) return { ok: false, problem: apiProblem(done.code) };
  return { ok: true, media: { id: done.data.id, status: done.data.status } };
}

function apiProblem(code: string): UploadProblem {
  if (code === 'wrong_type' || code === 'too_large') return code;
  if (code === 'upload_rejected') return 'rejected';
  if (code === NETWORK_ERROR) return 'network';
  return 'unknown';
}
