import { callApi } from '../../auth/api';
import type { MediaStatus } from './model';

/**
 * Uploads a picture for the forum or the channels (F-94, F-98): the API
 * hands out a signed link at `collection`, the file goes straight to the
 * bucket, and `complete` passes it to the worker's check. The type the
 * browser reports is only a first guess; the worker reads the real one.
 */
export async function uploadPicture(
  collection: string,
  file: File,
  csrfToken: string,
): Promise<{ ok: true; id: string; status: MediaStatus } | { ok: false; code: string }> {
  const fileName = [...(file.name.trim() === '' ? 'bild' : file.name.trim())]
    .slice(0, 255)
    .join('');
  const start = await callApi<{
    media: { id: string; status: MediaStatus };
    upload: { url: string; method: 'PUT'; headers: Record<string, string> };
  }>(collection, {
    method: 'POST',
    csrfToken,
    body: { fileName, contentType: file.type, byteSize: file.size },
  });
  if (!start.ok) return { ok: false, code: start.code };
  try {
    const put = await fetch(start.data.upload.url, {
      method: start.data.upload.method,
      headers: start.data.upload.headers,
      body: file,
    });
    if (!put.ok) return { ok: false, code: 'unknown' };
  } catch {
    return { ok: false, code: 'network' };
  }
  const done = await callApi<{ id: string; status: MediaStatus }>(
    `${collection}/${encodeURIComponent(start.data.media.id)}/complete`,
    { method: 'POST', csrfToken },
  );
  if (!done.ok) return { ok: false, code: done.code };
  return { ok: true, id: done.data.id, status: done.data.status };
}
