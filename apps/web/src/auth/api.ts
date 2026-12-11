/**
 * Calls from the browser to the API on the same origin (next.config.ts
 * forwards /v1/*). Every answer becomes a result; nothing throws.
 */
export type ApiResult<T> =
  | { readonly ok: true; readonly status: number; readonly data: T }
  | { readonly ok: false; readonly status: number; readonly code: string };

export interface ApiCall {
  readonly method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly body?: unknown;
  /** The session's CSRF token; required for POST, PUT, PATCH and DELETE once signed in. */
  readonly csrfToken?: string | undefined;
  /** Cancels the call; it then ends as a `network` error. */
  readonly signal?: AbortSignal | undefined;
}

/** `network` when the API could not be reached at all. */
export const NETWORK_ERROR = 'network';

export async function callApi<T = unknown>(
  path: string,
  call: ApiCall = {},
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {};
  if (call.body !== undefined) headers['content-type'] = 'application/json';
  if (call.csrfToken !== undefined) headers['x-csrf-token'] = call.csrfToken;
  let response: Response;
  try {
    response = await fetch(path, {
      method: call.method ?? 'GET',
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
      ...(call.signal === undefined ? {} : { signal: call.signal }),
      ...(call.body === undefined ? {} : { body: JSON.stringify(call.body) }),
    });
  } catch {
    return { ok: false, status: 0, code: NETWORK_ERROR };
  }
  const body: unknown = response.status === 204 ? null : await response.json().catch(() => null);
  if (response.ok) return { ok: true, status: response.status, data: body as T };
  return { ok: false, status: response.status, code: errorCode(body) };
}

function errorCode(body: unknown): string {
  if (typeof body === 'object' && body !== null && 'error' in body) {
    const { error } = body as { error: unknown };
    if (typeof error === 'object' && error !== null && 'code' in error) {
      const { code } = error as { code: unknown };
      if (typeof code === 'string') return code;
    }
  }
  return 'unknown';
}
