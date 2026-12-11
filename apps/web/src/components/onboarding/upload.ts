import { callApi, NETWORK_ERROR } from '../../auth/api';
import type { MediaRef } from './model';

/** The picture types the media API takes for profile and cover pictures. */
export const PICTURE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export type PicturePurpose = 'avatar' | 'cover';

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
 * Uploads a profile or cover picture (BAUPLAN section 4): the API signs a
 * link, the browser puts the file into the bucket, and the API hands it to
 * the worker, which checks it and makes the variants.
 */
export async function uploadPicture(options: {
  creatorId: string;
  purpose: PicturePurpose;
  file: File;
  maxBytes: number;
  csrfToken: string;
}): Promise<UploadResult> {
  const { creatorId, purpose, file, maxBytes, csrfToken } = options;
  const problem = checkPicture(file, maxBytes);
  if (problem !== null) return { ok: false, problem };
  if (!(await opens(file))) return { ok: false, problem: 'unreadable' };

  const base = `/v1/creators/${creatorId}/media`;
  const start = await callApi<UploadStart>(base, {
    method: 'POST',
    csrfToken,
    body: { purpose, fileName: file.name || purpose, contentType: file.type, byteSize: file.size },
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
