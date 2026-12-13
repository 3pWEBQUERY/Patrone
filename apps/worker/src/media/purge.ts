import type { CdnConfig } from '@aera/config';
import { creatorCacheTag, mediaCacheTag } from '@aera/media';

/**
 * Empties the CDN's cached copies of public pictures (section 29). Profile
 * and cover pictures are answered with `Cache-Tag` headers (see
 * packages/media/src/cache.ts); purging a tag removes every copy, under
 * every host the picture was fetched from.
 */
export interface CachePurger {
  /** Resolves once the CDN accepted the purge; throws otherwise. */
  purgeTags(tags: readonly string[]): Promise<void>;
}

/**
 * The CDN refused the purge for a reason another attempt does not change:
 * a wrong token or zone, a missing permission, a malformed request.
 */
export class CachePurgeRefusedError extends Error {
  constructor(
    readonly status: number,
    readonly codes: readonly number[],
  ) {
    super(`cache purge refused (${status}${codes.length > 0 ? `, codes ${codes.join(' ')}` : ''})`);
    this.name = 'CachePurgeRefusedError';
  }
}

/** Cloudflare takes at most 100 tags in one purge request. */
export const MAX_TAGS_PER_PURGE = 100;

const DEFAULT_TIMEOUT_MS = 15_000;

export interface CloudflarePurgerOptions {
  /** How long one request may take before it counts as failed. */
  readonly timeoutMs?: number;
  /** Tests pass their own; defaults to the global fetch. */
  readonly fetch?: typeof fetch;
}

interface CloudflareAnswer {
  readonly success: boolean | null;
  readonly codes: readonly number[];
}

/** `success` and the numeric error codes; messages are left out of logs. */
async function answerOf(response: Response): Promise<CloudflareAnswer> {
  try {
    const body: unknown = await response.json();
    if (typeof body !== 'object' || body === null) return { success: null, codes: [] };
    const { success, errors } = body as { success?: unknown; errors?: unknown };
    const codes = Array.isArray(errors)
      ? errors
          .map((error: unknown) =>
            typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : null,
          )
          .filter((code): code is number => Number.isInteger(code))
          .slice(0, 5)
      : [];
    return { success: typeof success === 'boolean' ? success : null, codes };
  } catch {
    // Not JSON: the status alone decides.
    return { success: null, codes: [] };
  }
}

/**
 * Purges through Cloudflare's API: `POST {api}/zones/{zone}/purge_cache`
 * with a bearer token and `{"tags": [...]}`, as in Cloudflare's official
 * SDK (cloudflare-typescript, `client.cache.purge`). A 200 with
 * `success: true` means Cloudflare accepted it. Too many requests (429),
 * a fault at Cloudflare (5xx) or no answer are thrown as plain errors, so
 * the queue tries again later; anything else is refused for good. The
 * token never appears in an error.
 */
export function createCloudflarePurger(
  config: CdnConfig,
  options: CloudflarePurgerOptions = {},
): CachePurger {
  const send = options.fetch ?? fetch;
  const endpoint = `${config.apiUrl}/zones/${config.zoneId}/purge_cache`;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return {
    async purgeTags(tags) {
      if (tags.length === 0) return;
      if (tags.length > MAX_TAGS_PER_PURGE) {
        throw new RangeError(`at most ${MAX_TAGS_PER_PURGE} tags per purge`);
      }
      let response: Response;
      try {
        response = await send(endpoint, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${config.apiToken}`,
            'content-type': 'application/json',
            'user-agent': 'aera-worker',
          },
          body: JSON.stringify({ tags }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        const reason =
          error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network';
        throw new Error(`cache purge: Cloudflare not reached (${reason})`, { cause: error });
      }
      const answer = await answerOf(response);
      if (response.status === 429 || response.status >= 500) {
        throw new Error(`cache purge: Cloudflare failed (${response.status})`);
      }
      if (response.status !== 200 || answer.success !== true) {
        throw new CachePurgeRefusedError(response.status, answer.codes);
      }
    },
  };
}

export interface PurgeDeps {
  /** Null without a CDN: nothing is cached beyond `max-age`, nothing to empty. */
  readonly purger: CachePurger | null;
}

export interface PurgeRef {
  readonly creatorId: string;
  /** One file; null for every public picture of the creator. */
  readonly mediaId: string | null;
}

export type PurgeOutcome =
  { readonly outcome: 'purged'; readonly tags: readonly string[] } | { readonly outcome: 'no_cdn' };

/** The `purge` job (packages/media/src/jobs.ts). */
export async function purgeCachedPictures(deps: PurgeDeps, ref: PurgeRef): Promise<PurgeOutcome> {
  if (deps.purger === null) return { outcome: 'no_cdn' };
  const tags = [ref.mediaId === null ? creatorCacheTag(ref.creatorId) : mediaCacheTag(ref.mediaId)];
  await deps.purger.purgeTags(tags);
  return { outcome: 'purged', tags };
}
