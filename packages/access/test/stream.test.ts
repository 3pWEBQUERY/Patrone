import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultStreamAlertSettings } from '@aera/domain';
import {
  createPrismaClient,
  databaseFromClient,
  renewStreamAlertLink,
  saveStreamAlertSettings,
  type Database,
  type LockRef,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { createPlatformAccess, type AccessControl } from '../src/index.js';

/**
 * Browser sources for stream alerts in the one access check (section 25,
 * F-74 points 1 and 8): the link in use finds its page, an old or unknown
 * one finds nothing, nor does a locked page or one with «Stream» off; the
 * source loads only the picture and sound of the alerts.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let access: AccessControl;
const HOUR = 3_600_000;
const past = new Date(Date.now() - 24 * HOUR);
let counter = 0;
const unique = (prefix: string) =>
  `${prefix}-${(counter++).toString(36)}-${Date.now().toString(36)}`;
const tokenHash = () => createHash('sha256').update(randomBytes(32)).digest();
const limits = { imageMaxBytes: 2_097_152, soundMaxBytes: 1_048_576, soundMaxSeconds: 10 };

async function person(prefix = 'person', platformRole?: 'admin') {
  return (
    await client.user.create({
      data: { email: `${unique(prefix)}@example.test`, ...(platformRole ? { platformRole } : {}) },
    })
  ).id;
}

/** A page of a streamer (the type switches «Stream» on) with a link for its source. */
async function streamer(options: { types?: ('streamer' | 'music')[]; areasOff?: 'stream'[] } = {}) {
  const owner = await person('owner');
  const creator = await client.creator.create({
    data: {
      slug: unique('kanal'),
      types: options.types ?? ['streamer'],
      areasOff: options.areasOff ?? [],
      members: { create: { userId: owner, role: 'owner' } },
    },
  });
  const tenant = db.forCreator(creator.id);
  await tenant.page.create({ data: { creatorId: creator.id, name: 'Kanal', publishedAt: past } });
  const hash = tokenHash();
  const { issuedAt } = await renewStreamAlertLink(tenant, {
    tokenHash: hash,
    at: past,
    mainCurrency: 'CHF',
  });
  return { creatorId: creator.id, owner, tenant, hash, issuedAt };
}

async function upload(
  scene: Awaited<ReturnType<typeof streamer>>,
  purpose: 'image' | 'audio',
): Promise<string> {
  const audio = purpose === 'audio';
  const contentType = audio ? 'audio/mpeg' : 'image/png';
  const row = await scene.tenant.media.create({
    data: {
      creatorId: scene.creatorId,
      uploadedBy: scene.owner,
      purpose,
      status: 'ready',
      fileName: audio ? 'ding.mp3' : 'logo.png',
      declaredType: contentType,
      contentType,
      byteSize: 4096n,
      ...(audio ? { durationMs: 2000 } : { width: 200, height: 200 }),
      variants: [{ name: 'original', contentType, byteSize: 4096 }],
      uploadExpiresAt: new Date(Date.now() + HOUR),
      processedAt: new Date(),
    },
  });
  return row.id;
}

async function lock(target: LockRef) {
  const done = await db.moderation.lock({
    target,
    reason: 'Verstoss gegen die Regeln der Plattform.',
    actorUserId: await person('admin', 'admin'),
    now: new Date(),
  });
  expect(done).toMatchObject({ status: 'done' });
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  access = createPlatformAccess({ db });
});

afterAll(async () => {
  await client.$disconnect();
  await testDb.drop();
});

describe('the browser source of stream alerts', () => {
  it('finds the page of the link in use, with no files while none are chosen', async () => {
    const s = await streamer();
    expect(await access.streamAlertSource(s.hash)).toEqual({
      creatorId: s.creatorId,
      issuedAt: s.issuedAt,
      media: [],
    });
  });

  it('finds nothing for an unknown token, one of the wrong length or an old link', async () => {
    const s = await streamer();
    expect(await access.streamAlertSource(tokenHash())).toBeNull();
    expect(await access.streamAlertSource(new Uint8Array(8))).toBeNull();
    await renewStreamAlertLink(s.tenant, {
      tokenHash: tokenHash(),
      at: new Date(),
      mainCurrency: 'CHF',
    });
    expect(await access.streamAlertSource(s.hash)).toBeNull();
  });

  it('lets the source load the picture and sound of the alerts, none in the trash', async () => {
    const s = await streamer();
    const image = await upload(s, 'image');
    const sound = await upload(s, 'audio');
    await saveStreamAlertSettings(
      s.tenant,
      { ...defaultStreamAlertSettings('CHF'), imageMediaId: image, soundMediaId: sound },
      limits,
    );
    expect((await access.streamAlertSource(s.hash))?.media).toEqual([image, sound]);
    await s.tenant.media.update({ where: { id: image }, data: { deletedAt: new Date() } });
    expect((await access.streamAlertSource(s.hash))?.media).toEqual([sound]);
  });

  it('gives a locked page nothing, nor the page of a locked owner (A-4)', async () => {
    const page = await streamer();
    await lock({ type: 'page', creatorId: page.creatorId, id: page.creatorId });
    expect(await access.streamAlertSource(page.hash)).toBeNull();

    const owned = await streamer();
    await lock({ type: 'user', id: owned.owner });
    expect(await access.streamAlertSource(owned.hash)).toBeNull();
  });

  it('gives nothing while «Stream» is off, by choice or by type', async () => {
    const off = await streamer({ areasOff: ['stream'] });
    expect(await access.streamAlertSource(off.hash)).toBeNull();
    const musician = await streamer({ types: ['music'] });
    expect(await access.streamAlertSource(musician.hash)).toBeNull();
  });
});
