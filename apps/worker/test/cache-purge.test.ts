import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { UnrecoverableError, type Job } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pino } from 'pino';
import type { CdnConfig } from '@aera/config';
import { createDatabase, type Database } from '@aera/db';
import { creatorCacheTag, mediaCacheTag, type MediaJob } from '@aera/media';
import { createStorage, type Storage } from '@aera/storage';
import { mediaProcessor } from '../src/media-worker.js';
import {
  CachePurgeRefusedError,
  createCloudflarePurger,
  MAX_TAGS_PER_PURGE,
  purgeCachedPictures,
  type CachePurger,
} from '../src/media/purge.js';

/**
 * Emptying the CDN's copies of public pictures (section 29), against a
 * stand-in for Cloudflare's API built from Cloudflare's official SDK
 * (cloudflare-typescript): `POST /zones/{zone_id}/purge_cache` with a bearer
 * token, `{"tags": [...]}` in, `{"success", "errors", "result"}` out. The
 * real zone waits for the domain (F-23).
 */

const ZONE = '023e105f4ecef8ad9ca31a8372d0c353';
const TOKEN = 'cf-test-token-0123456789abcdefghij';

interface Seen {
  readonly method: string;
  readonly path: string;
  readonly authorization: string | undefined;
  readonly contentType: string | undefined;
  readonly body: unknown;
}

type Answer = (seen: Seen, response: ServerResponse) => void;

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

const accepted: Answer = (_seen, response) => {
  json(response, 200, { success: true, errors: [], messages: [], result: { id: ZONE } });
};

let server: Server;
let baseUrl: string;
let answer: Answer = accepted;
const seen: Seen[] = [];

async function bodyOf(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  return text === '' ? null : (JSON.parse(text) as unknown);
}

beforeAll(async () => {
  server = createServer((request, response) => {
    void bodyOf(request).then((body) => {
      const entry: Seen = {
        method: request.method ?? '',
        path: request.url ?? '',
        authorization: request.headers.authorization,
        contentType: request.headers['content-type'],
        body,
      };
      seen.push(entry);
      answer(entry, response);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/client/v4`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

afterEach(() => {
  seen.length = 0;
  answer = accepted;
});

function cdn(overrides: Partial<CdnConfig> = {}): CdnConfig {
  return { zoneId: ZONE, apiToken: TOKEN, apiUrl: baseUrl, ...overrides };
}

async function failureOf(purger: CachePurger, tags: string[]): Promise<Error> {
  try {
    await purger.purgeTags(tags);
  } catch (error) {
    return error as Error;
  }
  throw new Error('the purge did not fail');
}

describe('the Cloudflare purger', () => {
  it('purges the tags of the zone with the bearer token', async () => {
    const tags = [mediaCacheTag(randomUUID()), creatorCacheTag(randomUUID())];
    await createCloudflarePurger(cdn()).purgeTags(tags);
    expect(seen).toEqual([
      {
        method: 'POST',
        path: `/client/v4/zones/${ZONE}/purge_cache`,
        authorization: `Bearer ${TOKEN}`,
        contentType: 'application/json',
        body: { tags },
      },
    ]);
  });

  it('sends nothing for no tags and at most 100 tags in one request', async () => {
    const purger = createCloudflarePurger(cdn());
    await purger.purgeTags([]);
    const many = Array.from({ length: MAX_TAGS_PER_PURGE + 1 }, (_, i) => `media-${i}`);
    await expect(purger.purgeTags(many)).rejects.toThrow(RangeError);
    expect(seen).toEqual([]);
    await purger.purgeTags(many.slice(0, MAX_TAGS_PER_PURGE));
    expect(seen).toHaveLength(1);
  });

  it('leaves too many requests and faults at Cloudflare to a later attempt', async () => {
    const purger = createCloudflarePurger(cdn());
    for (const status of [429, 500, 503]) {
      answer = (_seen, response) => {
        json(response, status, { success: false, errors: [{ code: 971, message: 'slow down' }] });
      };
      const error = await failureOf(purger, ['media-x']);
      expect(error).not.toBeInstanceOf(CachePurgeRefusedError);
      expect(error.message).toBe(`cache purge: Cloudflare failed (${status})`);
    }
    // A gateway's HTML page instead of JSON decides by its status alone.
    answer = (_seen, response) => {
      response.writeHead(502, { 'content-type': 'text/html' }).end('<html>Bad gateway</html>');
    };
    expect((await failureOf(purger, ['media-x'])).message).toContain('(502)');
  });

  it('refuses for good what another attempt does not change, without the token', async () => {
    const purger = createCloudflarePurger(cdn());
    answer = (_seen, response) => {
      json(response, 403, {
        success: false,
        errors: [{ code: 10000, message: `Authentication error for ${TOKEN}` }],
      });
    };
    const refused = await failureOf(purger, ['media-x']);
    expect(refused).toBeInstanceOf(CachePurgeRefusedError);
    expect(refused).toMatchObject({ status: 403, codes: [10000] });
    expect(refused.message).toBe('cache purge refused (403, codes 10000)');
    expect(refused.message).not.toContain(TOKEN);

    // Accepted by HTTP, refused in the body.
    answer = (_seen, response) => {
      json(response, 200, { success: false, errors: [{ code: 1134 }, { code: 'x' }, {}] });
    };
    expect(await failureOf(purger, ['media-x'])).toMatchObject({ status: 200, codes: [1134] });

    // Not the answer Cloudflare gives.
    answer = (_seen, response) => {
      response.writeHead(400).end('nope');
    };
    expect(await failureOf(purger, ['media-x'])).toMatchObject({ status: 400, codes: [] });
    answer = (_seen, response) => {
      json(response, 200, ['not', 'an', 'object']);
    };
    expect(await failureOf(purger, ['media-x'])).toMatchObject({ status: 200, codes: [] });
  });

  it('counts an unreachable or slow Cloudflare as worth another attempt', async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const port = (closed.address() as AddressInfo).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const unreachable = createCloudflarePurger(cdn({ apiUrl: `http://127.0.0.1:${port}` }));
    const network = await failureOf(unreachable, ['media-x']);
    expect(network.message).toBe('cache purge: Cloudflare not reached (network)');
    expect(network).not.toBeInstanceOf(CachePurgeRefusedError);

    answer = () => {
      // Never answers; the purger gives up after its timeout.
    };
    const slow = await failureOf(createCloudflarePurger(cdn(), { timeoutMs: 50 }), ['media-x']);
    expect(slow.message).toBe('cache purge: Cloudflare not reached (timeout)');
  });

  it('defaults to the global fetch', async () => {
    await createCloudflarePurger(cdn(), {}).purgeTags(['creator-x']);
    expect(seen).toHaveLength(1);
  });
});

describe('the purge job', () => {
  function recordingPurger(): CachePurger & { readonly purged: string[][] } {
    const purged: string[][] = [];
    return {
      purged,
      purgeTags: async (tags) => {
        purged.push([...tags]);
      },
    };
  }

  it('empties one file, or every public picture of the creator', async () => {
    const purger = recordingPurger();
    const creatorId = randomUUID();
    const mediaId = randomUUID();
    expect(await purgeCachedPictures({ purger }, { creatorId, mediaId })).toEqual({
      outcome: 'purged',
      tags: [mediaCacheTag(mediaId)],
    });
    expect(await purgeCachedPictures({ purger }, { creatorId, mediaId: null })).toEqual({
      outcome: 'purged',
      tags: [creatorCacheTag(creatorId)],
    });
    expect(purger.purged).toEqual([[mediaCacheTag(mediaId)], [creatorCacheTag(creatorId)]]);
  });

  it('has nothing to empty without a CDN', async () => {
    expect(
      await purgeCachedPictures({ purger: null }, { creatorId: randomUUID(), mediaId: null }),
    ).toEqual({ outcome: 'no_cdn' });
  });
});

describe('purge jobs in the media queue', () => {
  // The purge step touches neither the database nor the bucket; both are
  // built but never reached.
  let db: Database;
  let storage: Storage;
  const logLines: string[] = [];

  beforeAll(() => {
    db = createDatabase('postgresql://unused@127.0.0.1:1/unused');
    storage = createStorage({
      endpoint: 'http://127.0.0.1:1',
      region: 'us-east-1',
      bucket: 'unused',
      accessKeyId: 'unused',
      secretAccessKey: 'unused',
      forcePathStyle: true,
    });
  });

  afterAll(async () => {
    storage.close();
    await db.close();
  });

  function processor(purger: CachePurger | null) {
    return mediaProcessor({
      db,
      storage,
      limits: { imageMaxBytes: 1, fileMaxBytes: 1 },
      clamd: { host: '127.0.0.1', port: 1, timeoutMs: 1 },
      logger: pino({ level: 'info' }, { write: (line: string) => void logLines.push(line) }),
      purger,
    });
  }

  const job = (data: MediaJob | Record<string, unknown>) =>
    ({ id: 'x', name: 'purge', data }) as Job;

  it('passes a purge job to Cloudflare', async () => {
    const creatorId = randomUUID();
    const result = await processor(createCloudflarePurger(cdn()))(
      job({ kind: 'purge', creatorId, mediaId: null }),
    );
    expect(result).toEqual({ outcome: 'purged', tags: [creatorCacheTag(creatorId)] });
    expect(seen.map((entry) => entry.body)).toEqual([{ tags: [creatorCacheTag(creatorId)] }]);
  });

  it('ends a purge job at once without a CDN', async () => {
    const result = await processor(null)(
      job({ kind: 'purge', creatorId: randomUUID(), mediaId: randomUUID() }),
    );
    expect(result).toEqual({ outcome: 'no_cdn' });
  });

  it('gives up on a refused purge and lets the queue retry a failed one', async () => {
    const run = processor(createCloudflarePurger(cdn()));
    const data: MediaJob = { kind: 'purge', creatorId: randomUUID(), mediaId: randomUUID() };
    answer = (_seen, response) => {
      json(response, 401, { success: false, errors: [{ code: 10001 }] });
    };
    await expect(run(job(data))).rejects.toThrow(UnrecoverableError);
    const logged = logLines.join('');
    expect(logged).toContain('cache purge refused');
    expect(logged).toContain(data.mediaId);
    expect(logged).not.toContain(TOKEN);

    answer = (_seen, response) => {
      json(response, 503, { success: false });
    };
    const retry = run(job(data));
    await expect(retry).rejects.toThrow('cache purge: Cloudflare failed (503)');
    await expect(retry).rejects.not.toThrow(UnrecoverableError);
  });

  it('refuses a purge job without a creator', async () => {
    await expect(processor(null)(job({ kind: 'purge', mediaId: null }))).rejects.toThrow(
      UnrecoverableError,
    );
  });
});
