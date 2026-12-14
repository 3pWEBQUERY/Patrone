import { createPrismaClient } from '@aera/db';
import { expect, type Locator, type Page } from '@playwright/test';
import { openPage, setUpSecondFactor, type Creator } from './creator';
import { hydrated } from './hydration';
import { pollGet } from './poll';

/**
 * A live page for the fan area (BAUPLAN section 15): a free tier, a post
 * with a minute of audio for followers and a public text post. The audio is
 * a real upload, checked and measured by the worker. Only for tests.
 */

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set (see .env)`);
  return value;
}

const headersOf = (creator: Creator) => ({ 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN });

/** A quiet WAV file of the given length: 8 kHz, 8 bit, mono. */
export function wavSound(seconds: number): Buffer {
  const rate = 8000;
  const samples = rate * seconds;
  const file = Buffer.alloc(44 + samples, 128);
  file.write('RIFF', 0, 'ascii');
  file.writeUInt32LE(36 + samples, 4);
  file.write('WAVE', 8, 'ascii');
  file.write('fmt ', 12, 'ascii');
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20); // PCM
  file.writeUInt16LE(1, 22); // mono
  file.writeUInt32LE(rate, 24);
  file.writeUInt32LE(rate, 28); // bytes per second
  file.writeUInt16LE(1, 32); // block align
  file.writeUInt16LE(8, 34); // bits per sample
  file.write('data', 36, 'ascii');
  file.writeUInt32LE(samples, 40);
  return file;
}

/** Uploads audio as the post dialog does and waits until the worker has passed it. */
export async function uploadAudio(
  page: Page,
  creator: Creator,
  fileName: string,
  seconds: number,
): Promise<string> {
  const sound = wavSound(seconds);
  const base = `/v1/creators/${creator.creatorId}/media`;
  const start = await page.request.post(base, {
    headers: headersOf(creator),
    data: { purpose: 'audio', fileName, contentType: 'audio/wav', byteSize: sound.length },
  });
  expect(start.status(), 'POST media').toBe(201);
  const { media, upload } = (await start.json()) as {
    media: { id: string };
    upload: { url: string; headers: Record<string, string> };
  };
  const put = await page.request.put(upload.url, { headers: upload.headers, data: sound });
  expect(put.ok(), 'PUT upload').toBe(true);
  const done = await page.request.post(`${base}/${media.id}/complete`, {
    headers: headersOf(creator),
  });
  expect(done.ok(), 'POST complete').toBe(true);
  await expect
    .poll(
      async () => {
        const response = await pollGet(page.request, `${base}/${media.id}`);
        if (response === null) return null;
        return ((await response.json()) as { status: string }).status;
      },
      { message: `${fileName} is checked`, timeout: 60_000 },
    )
    .toBe('ready');
  return media.id;
}

interface PostInput {
  readonly title: string;
  readonly free: string;
  readonly audience: 'public' | 'followers';
  readonly audioId?: string;
}

async function writePost(page: Page, creator: Creator, post: PostInput): Promise<string> {
  const response = await page.request.post(`/v1/creators/${creator.creatorId}/posts`, {
    headers: headersOf(creator),
    data: {
      kind: post.audioId === undefined ? 'text' : 'audio',
      title: post.title,
      body: { free: post.free, locked: '' },
      media: post.audioId === undefined ? [] : [{ id: post.audioId, locked: true }],
      pollOptions: [],
      linkUrl: null,
      access: { audience: post.audience, tierIds: [], single: false, later: null },
      priceKind: 'fixed',
      prices: [],
      status: 'published',
      publishAt: null,
      visibility: 'glass',
      glass: null,
      tags: [],
      collectionIds: [],
      email: false,
    },
  });
  expect(response.status(), `POST ${post.title}`).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

export interface LibraryScene {
  readonly creator: Creator;
  readonly tierId: string;
  readonly tierName: string;
  readonly episode: { readonly title: string; readonly id: string; readonly fileName: string };
}

/** The page of {@link LibraryScene}, live; the creator stays signed in on `page`. */
export async function libraryScene(
  page: Page,
  label: string,
  options: { readonly episode?: string; readonly fileName?: string } = {},
): Promise<LibraryScene> {
  // A free tier sells nothing, so the page needs no payout to go live.
  const creator = await openPage(page, label, { noOffer: true, areas: { off: ['tips', 'shop'] } });
  await setUpSecondFactor(page, creator);
  const tierName = 'Follower';
  const tier = await page.request.post(`/v1/creators/${creator.creatorId}/tiers`, {
    headers: headersOf(creator),
    data: { kind: 'free', name: tierName, benefits: [], seatLimit: null, prices: [] },
  });
  expect(tier.status(), 'POST free tier').toBe(201);
  const tierId = ((await tier.json()) as { id: string }).id;
  const fileName = options.fileName ?? 'Folge-1.wav';
  const audioId = await uploadAudio(page, creator, fileName, 60);
  const title = options.episode ?? 'Folge 1: Der Anfang';
  const id = await writePost(page, creator, {
    title,
    free: 'Eine Minute Ruhe vor dem ersten Ton.',
    audience: 'followers',
    audioId,
  });
  await writePost(page, creator, {
    title: 'Willkommen',
    free: 'Schön, dass du da bist.',
    audience: 'public',
  });
  const publish = await page.request.post(`/v1/creators/${creator.creatorId}/page/publish`, {
    headers: headersOf(creator),
  });
  expect(publish.status(), 'publish').toBe(200);
  return { creator, tierId, tierName, episode: { title, id, fileName } };
}

/**
 * Gives the person the page's tier, as following or paying will (sections
 * 19 to 21); granted by hand (sourceType «manual») until then.
 */
export async function grantTier(
  userId: string,
  creatorId: string,
  tierId: string,
  since: Date = new Date(Date.now() - 60_000),
): Promise<void> {
  const db = createPrismaClient(env('DATABASE_URL'), { maxConnections: 1 });
  try {
    await db.entitlement.create({
      data: {
        userId,
        creatorId,
        resourceType: 'tier',
        resourceId: tierId,
        sourceType: 'manual',
        startsAt: since,
      },
    });
  } finally {
    await db.$disconnect();
  }
}

/** The id of the person signed in on `page`. */
export async function userIdOf(page: Page): Promise<string> {
  const session = (await (await page.request.get('/v1/auth/session')).json()) as {
    user: { id: string };
  };
  return session.user.id;
}

/** Public text posts, newest last: enough of them push older posts off the first page. */
export async function writeTextPosts(page: Page, creator: Creator, count: number): Promise<void> {
  for (let index = 1; index <= count; index += 1) {
    await writePost(page, creator, {
      title: `Notiz ${index}`,
      free: `Kurz notiert, Nummer ${index}.`,
      audience: 'public',
    });
  }
}

/** Starts the audio without sound, so that no browser holds it back. */
export async function startMuted(audio: Locator): Promise<void> {
  await audio.evaluate(async (node: HTMLAudioElement) => {
    node.muted = true;
    await node.play();
  });
}

/** Plays the audio once the page's script listens to it. */
export async function playMuted(audio: Locator): Promise<void> {
  await hydrated(audio);
  await startMuted(audio);
}
