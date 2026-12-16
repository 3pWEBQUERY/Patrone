import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { WebSocket } from 'ws';
import {
  createPrismaClient,
  databaseFromClient,
  raiseTestStreamAlert,
  type Database,
  type PrismaClient,
  type TenantDb,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { DEFAULT_PAGE_COLOR, STREAM_ALERT_INK, STREAM_ALERT_PAPER } from '@aera/domain';
import {
  decodeStreamAlertEvent,
  STREAM_ALERT_EVENTS_CHANNEL,
  type StreamAlertEvent,
} from '@aera/payments';
import {
  CLOSE_TOO_MANY,
  MAX_STREAM_SOCKETS,
  STREAM_TOKEN_HEADER,
} from '../src/routes/stream-alerts.js';
import { CLOSE_BAD_HELLO, CLOSE_DONE, CLOSE_GONE } from '../src/stream-follow.js';
import type { Limiter } from '../src/auth/limiter.js';
import type { StreamAlertEvents } from '../src/stream-alert-events.js';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, signIn, type Identity } from './sign-in.js';

/**
 * Stream alerts through the API (section 25, F-74): the studio's settings,
 * the browser source's link and test, the look a source loads and the
 * alerts it hears. Alerts of payments are raised by the worker (its tests);
 * here they are tests of the studio, which show the same way.
 */

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;
/** The same platform with a short heartbeat, lifetime and wait for the hello. */
let quick: TestApp;
/** The same platform with every stream limit reached. */
let strict: TestApp;
/** The same platform whose word about stream alerts does not get through. */
let deaf: TestApp;
const deafLog: string[] = [];
const clock = new Date('2026-12-13T12:00:00.000Z');
const at = (offset: number) => new Date(clock.getTime() + offset);

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  const settings = { rateLimitPerMinute: 5000 };
  test = await createTestApp(settings, {
    db,
    pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
    now: () => clock,
  });
  quick = await createTestApp(settings, {
    db,
    pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
    now: () => clock,
    streamRecheckMs: 100,
    streamLifetimeMs: 1_500,
    streamHelloMs: 300,
  });
  const reached: Limiter = {
    hit: async (key) =>
      key.startsWith('stream-') ? { allowed: false, retryAfterSeconds: 60 } : { allowed: true },
  };
  strict = await createTestApp(settings, {
    db,
    pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
    now: () => clock,
    limiter: reached,
  });
  const away = () => Promise.reject(new Error('Redis away'));
  const unheard: StreamAlertEvents = {
    raised: away,
    changed: away,
    listen: async () => () => undefined,
    close: () => undefined,
  };
  deaf = await createTestApp(
    { ...settings, logLevel: 'warn' },
    {
      db,
      pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
      now: () => clock,
      streamAlertEvents: unheard,
      logStream: { write: (line: string) => void deafLog.push(line) },
    },
  );
  await Promise.all([test.app.ready(), quick.app.ready(), strict.app.ready(), deaf.app.ready()]);
});

afterAll(async () => {
  await test.close();
  await quick.close();
  await strict.close();
  await deaf.close();
  await client.$disconnect();
  await testDb.drop();
});

let counter = 0;
const unique = (prefix: string) =>
  `${prefix}-${(counter++).toString(36)}-${Date.now().toString(36)}`;
let addresses = 0;
const nextAddress = () => {
  addresses += 1;
  return `198.51.${Math.floor(addresses / 250)}.${(addresses % 250) + 1}`;
};

interface Page {
  creatorId: string;
  tenant: TenantDb;
  ownerId: string;
  ownerEmail: string;
  url: string;
}

/** A live page of a streamer (the type switches «Stream» on) with a paid tier «Gold». */
async function page(
  options: { stream?: boolean; accent?: string; currency?: string; tier?: boolean } = {},
): Promise<Page> {
  const ownerEmail = `${unique('inhaberin')}@example.test`;
  const owner = await client.user.create({ data: { email: ownerEmail } });
  const creator = await client.creator.create({
    data: {
      slug: unique('seite'),
      types: ['streamer'],
      areasOff: options.stream === false ? ['stream'] : [],
      currency: options.currency ?? 'CHF',
      members: { create: { userId: owner.id, role: 'owner' } },
    },
  });
  const creatorId = creator.id;
  const tenant = db.forCreator(creatorId);
  await tenant.page.create({ data: { creatorId, name: 'Mara Lindqvist', publishedAt: at(-DAY) } });
  if (options.tier !== false) {
    await tenant.tier.create({ data: { creatorId, kind: 'paid', name: 'Gold', position: 1 } });
  }
  if (options.accent !== undefined) {
    await tenant.theme.create({ data: { creatorId, accentColor: options.accent } });
  }
  return {
    creatorId,
    tenant,
    ownerId: owner.id,
    ownerEmail,
    url: `/v1/creators/${creatorId}/stream-alerts`,
  };
}

const team = (p: Page) => signIn(test, p.ownerEmail, { remoteAddress: nextAddress() });

async function fan(): Promise<Identity> {
  return signIn(test, `${unique('fan')}@example.test`, { remoteAddress: nextAddress() });
}

function send(
  who: Identity,
  method: 'GET' | 'PUT' | 'POST',
  url: string,
  payload?: object,
  app: TestApp = test,
) {
  return app.app.inject(as(who, { method, url, ...(payload === undefined ? {} : { payload }) }));
}

/** A ready upload of the page. */
async function upload(
  p: Page,
  purpose: 'image' | 'audio' | 'file',
  options: { durationMs?: number; byteSize?: number; originalOnly?: boolean } = {},
) {
  const audio = purpose === 'audio';
  const contentType = audio ? 'audio/mpeg' : purpose === 'image' ? 'image/png' : 'application/pdf';
  const variants =
    purpose === 'image' && options.originalOnly !== true
      ? [
          { name: 'original', contentType, byteSize: 4096 },
          { name: 'w480', contentType: 'image/webp', byteSize: 1024 },
        ]
      : [{ name: 'original', contentType, byteSize: 4096 }];
  return p.tenant.media.create({
    data: {
      creatorId: p.creatorId,
      uploadedBy: p.ownerId,
      purpose,
      status: 'ready',
      fileName: audio ? 'ding.mp3' : purpose === 'image' ? 'logo.png' : 'liste.pdf',
      declaredType: contentType,
      contentType,
      byteSize: BigInt(options.byteSize ?? 4096),
      ...(audio ? { durationMs: options.durationMs ?? 2_000 } : {}),
      variants,
      createdAt: at(-2 * DAY),
      uploadExpiresAt: at(-2 * DAY + HOUR),
      processedAt: at(-2 * DAY + 2 * HOUR),
    },
  });
}

async function lockPage(p: Page) {
  const moderator = await client.user.create({
    data: { email: `${unique('mod')}@example.test`, platformRole: 'moderator' },
  });
  const result = await db.moderation.lock({
    target: { type: 'page', creatorId: p.creatorId, id: p.creatorId },
    reason: 'Verstösst gegen die Regeln der Plattform.',
    actorUserId: moderator.id,
    now: at(-HOUR),
  });
  expect(result.status).toBe('done');
}

interface StudioView {
  on: boolean;
  locked: boolean;
  mainCurrency: string;
  pageColor: string;
  settings: Record<string, unknown> & { minTip: number; minTipCurrency: string };
  saved: boolean;
  link: { issuedAt: string } | null;
  limits: Record<string, unknown>;
  firstTier: string | null;
  image: { id: string; fileName: string } | null;
  sound: { id: string; fileName: string; durationMs: number | null } | null;
}

async function studio(who: Identity, p: Page): Promise<StudioView> {
  const response = await send(who, 'GET', p.url);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<StudioView>();
}

/** The template's start values, as the studio sends them back. */
const START = {
  member: true,
  tip: true,
  purchase: false,
  minTip: 300,
  seconds: 6,
  showMessage: true,
  paper: STREAM_ALERT_PAPER,
  ink: STREAM_ALERT_INK,
  accent: null,
  position: 'middle',
  imageMediaId: null,
  soundMediaId: null,
  volume: 100,
};

async function newLink(who: Identity, p: Page) {
  const response = await send(who, 'POST', `${p.url}/link`, {});
  expect(response.statusCode, response.body).toBe(200);
  return response.json<{ token: string; issuedAt: string }>();
}

function look(token: string | undefined, app: TestApp = test) {
  return app.app.inject({
    method: 'GET',
    url: '/v1/stream-alerts/source',
    remoteAddress: nextAddress(),
    headers: token === undefined ? {} : { [STREAM_TOKEN_HEADER]: token },
  });
}

/** Listens to what the API says about stream alerts. */
async function hearing() {
  const subscriber = test.redis.duplicate();
  const heard: StreamAlertEvent[] = [];
  subscriber.on('message', (_channel: string, raw: string) => {
    const event = decodeStreamAlertEvent(raw);
    if (event !== null) heard.push(event);
  });
  await subscriber.subscribe(STREAM_ALERT_EVENTS_CHANNEL);
  return { heard, stop: () => subscriber.quit() };
}

describe('the studio’s stream alerts (F-74)', () => {
  it('shows the template’s start values to the page’s team, and nothing to anyone else', async () => {
    const p = await page();
    const owner = await team(p);
    const view = await studio(owner, p);
    expect(view).toMatchObject({
      on: true,
      locked: false,
      mainCurrency: 'CHF',
      pageColor: DEFAULT_PAGE_COLOR,
      settings: { ...START, minTipCurrency: 'CHF' },
      saved: false,
      link: null,
      firstTier: 'Gold',
      image: null,
      sound: null,
    });
    expect(view.limits).toMatchObject({
      minTip: { min: 100, max: 50_000 },
      seconds: [4, 6, 8, 10],
      volumeMax: 100,
      replaySeconds: test.config.streamAlerts.replaySeconds,
    });

    const other = await page();
    for (const who of [await fan(), await team(other)]) {
      expect((await send(who, 'GET', p.url)).statusCode).toBe(404);
      expect((await send(who, 'PUT', p.url, START)).statusCode).toBe(404);
      expect((await send(who, 'POST', `${p.url}/link`, {})).statusCode).toBe(404);
      expect((await send(who, 'POST', `${p.url}/test`, { kind: 'tip' })).statusCode).toBe(404);
    }
    expect((await send(ANONYMOUS, 'GET', p.url)).statusCode).toBe(401);
  });

  it('saves the settings in the main currency, with colours in lower case, and says so', async () => {
    const p = await page({ currency: 'EUR', accent: '#2c46b8' });
    const owner = await team(p);
    const image = await upload(p, 'image');
    const sound = await upload(p, 'audio');
    const ear = await hearing();
    const response = await send(owner, 'PUT', p.url, {
      ...START,
      purchase: true,
      minTip: 1_000,
      seconds: 10,
      showMessage: false,
      paper: '#242333',
      ink: '#FBF7EF',
      accent: '#FFB38C',
      position: 'top',
      imageMediaId: image.id,
      soundMediaId: sound.id,
      volume: 40,
    });
    expect(response.statusCode, response.body).toBe(200);
    const view = response.json<StudioView>();
    expect(view).toMatchObject({
      saved: true,
      pageColor: '#2c46b8',
      settings: {
        purchase: true,
        minTip: 1_000,
        minTipCurrency: 'EUR',
        seconds: 10,
        showMessage: false,
        paper: '#242333',
        ink: '#fbf7ef',
        accent: '#ffb38c',
        position: 'top',
        imageMediaId: image.id,
        soundMediaId: sound.id,
        volume: 40,
      },
      image: { id: image.id, fileName: 'logo.png' },
      sound: { id: sound.id, fileName: 'ding.mp3', durationMs: 2_000 },
    });
    expect(await studio(owner, p)).toEqual(view);
    await expect
      .poll(() => ear.heard)
      .toContainEqual({ type: 'changed', creatorId: p.creatorId, change: 'settings' });
    await ear.stop();
  });

  it('turns away settings that do not hold, and says which', async () => {
    const p = await page();
    const owner = await team(p);
    const file = await upload(p, 'file');
    const long = await upload(p, 'audio', { durationMs: 60_000 });
    const cases: [object, number, string | null][] = [
      [{ minTip: 50 }, 422, 'min_tip_invalid'],
      [{ minTip: 50_001 }, 422, 'min_tip_invalid'],
      [{ seconds: 5 }, 422, 'seconds_invalid'],
      [{ paper: 'rot' }, 422, 'color_invalid'],
      [{ accent: '#12345' }, 422, 'color_invalid'],
      [{ paper: '#ffffff', ink: '#fefefe' }, 422, 'contrast_too_low'],
      [{ volume: 101 }, 422, 'volume_invalid'],
      [{ imageMediaId: file.id }, 422, 'image_invalid'],
      [{ soundMediaId: long.id }, 422, 'sound_invalid'],
      [{ position: 'left' }, 400, null],
      [{ minTip: 3.5 }, 400, null],
    ];
    for (const [change, status, code] of cases) {
      const response = await send(owner, 'PUT', p.url, { ...START, ...change });
      expect(response.statusCode, JSON.stringify(change)).toBe(status);
      if (code !== null) expect(response.json()).toMatchObject({ error: { code } });
    }
    expect((await studio(owner, p)).saved).toBe(false);
  });

  it('makes a link that is shown once, writes it to the audit log and ends the one before', async () => {
    const p = await page();
    const owner = await team(p);
    const ear = await hearing();
    const first = await newLink(owner, p);
    expect(first.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(first.issuedAt).toBe(clock.toISOString());
    const view = await studio(owner, p);
    expect(view.link).toEqual({ issuedAt: clock.toISOString() });
    expect(JSON.stringify(view)).not.toContain(first.token);
    expect((await look(first.token)).statusCode).toBe(200);

    const second = await newLink(owner, p);
    expect(second.token).not.toBe(first.token);
    expect((await look(first.token)).statusCode).toBe(404);
    expect((await look(second.token)).statusCode).toBe(200);

    const audit = await client.auditLog.findMany({
      where: { action: 'stream_alerts.link_renewed', creatorId: p.creatorId },
    });
    expect(audit).toHaveLength(2);
    expect(audit[0]).toMatchObject({
      actorUserId: p.ownerId,
      targetType: 'stream_alert_settings',
      targetId: p.creatorId,
      reason: 'Neuer Link für die Browser-Quelle (F-74)',
    });
    expect(JSON.stringify(audit)).not.toContain(first.token);
    await expect
      .poll(() => ear.heard.filter((e) => e.type === 'changed' && e.change === 'link'))
      .toHaveLength(2);
    await ear.stop();
  });

  it('tests a trigger that is on: in the studio always, at the sources once a link exists', async () => {
    const p = await page();
    const owner = await team(p);
    const tip = await send(owner, 'POST', `${p.url}/test`, { kind: 'tip' });
    expect(tip.statusCode, tip.body).toBe(200);
    expect(tip.json()).toEqual({
      shown: { kind: 'tip', amount: 500, currency: 'CHF', message: null, name: null },
      sentToSources: false,
    });
    expect(await client.streamAlert.count({ where: { creatorId: p.creatorId } })).toBe(0);

    await newLink(owner, p);
    const ear = await hearing();
    const member = await send(owner, 'POST', `${p.url}/test`, { kind: 'member' });
    expect(member.json()).toEqual({
      shown: { kind: 'member', tier: 'Gold', name: null },
      sentToSources: true,
    });
    const raised = await client.streamAlert.findMany({ where: { creatorId: p.creatorId } });
    expect(raised).toMatchObject([{ kind: 'member', test: true, paymentId: null }]);
    await expect
      .poll(() => ear.heard)
      .toContainEqual({ type: 'raised', creatorId: p.creatorId, alertId: raised[0]?.id });
    await ear.stop();

    const off = await send(owner, 'POST', `${p.url}/test`, { kind: 'purchase' });
    expect(off.statusCode).toBe(422);
    expect(off.json()).toMatchObject({ error: { code: 'trigger_off' } });
  });

  it('names no tier in a test of a page without one', async () => {
    const p = await page({ tier: false });
    const owner = await team(p);
    expect((await studio(owner, p)).firstTier).toBeNull();
    const member = await send(owner, 'POST', `${p.url}/test`, { kind: 'member' });
    expect(member.json()).toEqual({
      shown: { kind: 'member', tier: null, name: null },
      sentToSources: false,
    });
  });

  it('keeps the creator’s change when the word to the sources does not get through', async () => {
    const p = await page();
    const owner = await team(p);
    const saved = await send(owner, 'PUT', p.url, { ...START, seconds: 4 }, deaf);
    expect(saved.statusCode, saved.body).toBe(200);
    const link = await send(owner, 'POST', `${p.url}/link`, {}, deaf);
    expect(link.statusCode, link.body).toBe(200);
    const tested = await send(owner, 'POST', `${p.url}/test`, { kind: 'tip' }, deaf);
    expect(tested.json()).toMatchObject({ sentToSources: true });
    expect((await studio(owner, p)).settings.seconds).toBe(4);
    expect(deafLog.join('')).toContain('stream alert event not announced');
  });

  it('tests nothing while «Stream» is off or the page is locked', async () => {
    const off = await page({ stream: false });
    const answer = await send(await team(off), 'POST', `${off.url}/test`, { kind: 'tip' });
    expect(answer.statusCode).toBe(409);
    expect(answer.json()).toMatchObject({ error: { code: 'stream_off' } });
    expect((await studio(await team(off), off)).on).toBe(false);

    const locked = await page();
    await lockPage(locked);
    const owner = await team(locked);
    const refused = await send(owner, 'POST', `${locked.url}/test`, { kind: 'tip' });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ error: { code: 'page_locked' } });
    expect((await studio(owner, locked)).locked).toBe(true);
  });
});

describe('the look a browser source loads', () => {
  it('opens with the link only, and gives the colours, picture and sound to show', async () => {
    const p = await page({ accent: '#8fa36b' });
    const owner = await team(p);
    const image = await upload(p, 'image');
    const sound = await upload(p, 'audio');
    const saved = await send(owner, 'PUT', p.url, {
      ...START,
      imageMediaId: image.id,
      soundMediaId: sound.id,
      volume: 70,
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const { token } = await newLink(owner, p);

    for (const wrong of [undefined, 'zu-kurz', 'a'.repeat(43)]) {
      const response = await look(wrong);
      expect(response.statusCode, String(wrong)).toBe(404);
    }
    const response = await look(token);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    const body = response.json<{
      look: Record<string, unknown>;
      image: { url: string; expiresAt: string } | null;
      sound: { url: string; expiresAt: string } | null;
    }>();
    expect(body.look).toEqual({
      seconds: 6,
      showMessage: true,
      paper: STREAM_ALERT_PAPER,
      ink: STREAM_ALERT_INK,
      // No accent of its own: the page's colour.
      accent: '#8fa36b',
      position: 'middle',
      volume: 70,
    });
    expect(body.image?.url).toContain(`/creators/${p.creatorId}/media/${image.id}/w480?`);
    expect(body.sound?.url).toContain(`/creators/${p.creatorId}/media/${sound.id}/original?`);
    expect(body.image?.expiresAt).toBe(at(test.config.signedUrlTtlSeconds * SECOND).toISOString());
    // Nothing about the page beyond the look.
    expect(JSON.stringify(body)).not.toContain('Mara');
    expect(JSON.stringify(body)).not.toContain(p.ownerEmail);

    // A picture put in the trash is not shown.
    await p.tenant.media.update({ where: { id: image.id }, data: { deletedAt: at(-MINUTE) } });
    expect((await look(token)).json()).toMatchObject({ image: null });
  });

  it('shows the picture as it is when no smaller copy exists, and no sound without its file', async () => {
    const p = await page();
    const owner = await team(p);
    const image = await upload(p, 'image', { originalOnly: true });
    const saved = await send(owner, 'PUT', p.url, { ...START, imageMediaId: image.id });
    expect(saved.statusCode, saved.body).toBe(200);
    const { token } = await newLink(owner, p);
    const body = (await look(token)).json<{ image: { url: string } | null; sound: unknown }>();
    expect(body.image?.url).toContain(`/media/${image.id}/original?`);
    expect(body.sound).toBeNull();
  });

  it('opens nothing once the page is locked or «Stream» is off', async () => {
    const p = await page();
    const owner = await team(p);
    const { token } = await newLink(owner, p);
    await client.creator.update({
      where: { id: p.creatorId },
      data: { areasOff: ['stream'] },
    });
    expect((await look(token)).statusCode).toBe(404);
    await client.creator.update({ where: { id: p.creatorId }, data: { areasOff: [] } });
    expect((await look(token)).statusCode).toBe(200);
    await lockPage(p);
    expect((await look(token)).statusCode).toBe(404);
  });
});

describe('the alerts a browser source hears', () => {
  const listening = new Map<TestApp, string>();

  async function addressOf(app: TestApp): Promise<string> {
    let address = listening.get(app);
    if (address === undefined) {
      address = (await app.app.listen({ host: '127.0.0.1', port: 0 })).replace(/^http/, 'ws');
      listening.set(app, address);
    }
    return address;
  }

  async function source(
    hello: object | string | null,
    options: { origin?: string | null; app?: TestApp } = {},
  ) {
    const origin = options.origin === undefined ? test.config.webOrigin : options.origin;
    const socket = new WebSocket(`${await addressOf(options.app ?? test)}/v1/stream-alerts/live`, {
      ...(origin === null ? {} : { origin }),
    });
    const messages: { type: string; [key: string]: unknown }[] = [];
    socket.on('message', (data: Buffer) => void messages.push(JSON.parse(String(data))));
    const closed = new Promise<number>((resolve) => socket.on('close', resolve));
    await new Promise<void>((resolve, reject) => {
      socket.once('open', () => resolve());
      socket.once('error', reject);
    });
    if (hello !== null) socket.send(typeof hello === 'string' ? hello : JSON.stringify(hello));
    return {
      socket,
      messages,
      closed: () => closed,
      alerts: () => messages.filter((m) => m.type === 'alert'),
    };
  }

  const ready = { type: 'ready' };

  it('gets the alerts of the replay, then each new one, and never an address', async () => {
    const p = await page();
    const owner = await team(p);
    const { token } = await newLink(owner, p);
    const old = await raiseTestStreamAlert(p.tenant, {
      kind: 'tip',
      at: at(-(test.config.streamAlerts.replaySeconds + 10) * SECOND),
    });
    const recent = await raiseTestStreamAlert(p.tenant, { kind: 'tip', at: at(-10 * SECOND) });
    // A test of a trigger now off is not shown.
    await raiseTestStreamAlert(p.tenant, { kind: 'purchase', at: at(-5 * SECOND) });

    const live = await source({ type: 'hello', token });
    await expect.poll(() => live.messages.length).toBe(2);
    expect(live.messages).toEqual([
      ready,
      {
        type: 'alert',
        id: recent.id,
        test: true,
        createdAt: at(-10 * SECOND).toISOString(),
        shown: { kind: 'tip', amount: 500, currency: 'CHF', message: null, name: null },
      },
    ]);
    expect(live.alerts().map((m) => m.id)).not.toContain(old.id);

    const tested = await send(owner, 'POST', `${p.url}/test`, { kind: 'member' });
    expect(tested.json()).toMatchObject({ sentToSources: true });
    await expect.poll(() => live.alerts().length).toBe(2);
    expect(live.alerts()[1]).toMatchObject({ test: true, shown: { kind: 'member', tier: 'Gold' } });
    expect(JSON.stringify(live.messages)).not.toContain('@');
    live.socket.close();
  });

  it('starts after the last alert it showed when it connects again', async () => {
    const p = await page();
    const { token } = await newLink(await team(p), p);
    const shown = await raiseTestStreamAlert(p.tenant, { kind: 'tip', at: at(-20 * SECOND) });
    const missed = await raiseTestStreamAlert(p.tenant, { kind: 'member', at: at(-10 * SECOND) });
    const live = await source({ type: 'hello', token, after: shown.id });
    await expect.poll(() => live.alerts().map((m) => m.id)).toEqual([missed.id]);
    live.socket.close();

    // A last alert from before the replay, or one the page does not have: the replay.
    const old = await raiseTestStreamAlert(p.tenant, {
      kind: 'tip',
      at: at(-(test.config.streamAlerts.replaySeconds + 60) * SECOND),
    });
    const other = await page();
    const elsewhere = await raiseTestStreamAlert(other.tenant, { kind: 'tip', at: at(-SECOND) });
    for (const after of [old.id, elsewhere.id]) {
      const again = await source({ type: 'hello', token, after });
      await expect.poll(() => again.alerts().map((m) => m.id)).toEqual([shown.id, missed.id]);
      again.socket.close();
    }
  });

  it('loads its look again when the settings change, and closes when the link is renewed', async () => {
    const p = await page();
    const owner = await team(p);
    const { token } = await newLink(owner, p);
    const live = await source({ type: 'hello', token });
    await expect.poll(() => live.messages).toEqual([ready]);
    const saved = await send(owner, 'PUT', p.url, { ...START, seconds: 8 });
    expect(saved.statusCode, saved.body).toBe(200);
    await expect.poll(() => live.messages).toEqual([ready, { type: 'settings' }]);
    await newLink(owner, p);
    expect(await live.closed()).toBe(CLOSE_GONE);
  });

  it('closes for a hello that is none, none in time, or a link that does not open', async () => {
    const p = await page();
    const { token } = await newLink(await team(p), p);
    expect(await (await source('kein hallo')).closed()).toBe(CLOSE_BAD_HELLO);
    expect(await (await source({ type: 'hello' })).closed()).toBe(CLOSE_BAD_HELLO);
    const binary = await source(null);
    binary.socket.send(Buffer.from(JSON.stringify({ type: 'hello', token })), { binary: true });
    expect(await binary.closed()).toBe(CLOSE_BAD_HELLO);
    expect(await (await source(null, { app: quick })).closed()).toBe(CLOSE_BAD_HELLO);
    expect(await (await source({ type: 'hello', token: 'a'.repeat(43) })).closed()).toBe(
      CLOSE_GONE,
    );
    const off = await page({ stream: false });
    const offLink = await newLink(await team(off), off);
    expect(await (await source({ type: 'hello', token: offLink.token })).closed()).toBe(CLOSE_GONE);
    // The right link still opens; what the source says after its hello is let go.
    const live = await source({ type: 'hello', token });
    await expect.poll(() => live.messages).toEqual([ready]);
    live.socket.send(JSON.stringify({ type: 'hello', token: 'b'.repeat(43) }));
    live.socket.send('noch etwas');
    const later = await send(
      await team(p),
      'POST',
      `/v1/creators/${p.creatorId}/stream-alerts/test`,
      {
        kind: 'tip',
      },
    );
    expect(later.statusCode, later.body).toBe(200);
    await expect.poll(() => live.alerts()).toHaveLength(1);
    live.socket.close();
  });

  it('opens only from pages of the platform, and only as a WebSocket', async () => {
    for (const origin of ['https://boese.example', null]) {
      await expect(source(null, { origin }), String(origin)).rejects.toThrow(
        'Unexpected server response: 403',
      );
    }
    const plain = await test.app.inject({ method: 'GET', url: '/v1/stream-alerts/live' });
    expect(plain.statusCode).toBe(426);
    expect(plain.json()).toMatchObject({ error: { code: 'upgrade_required' } });
  });

  it('closes after its lifetime and once the page is locked', async () => {
    const p = await page();
    const { token } = await newLink(await team(p), p);
    const started = Date.now();
    const lasting = await source({ type: 'hello', token }, { app: quick });
    expect(await lasting.closed()).toBe(CLOSE_DONE);
    expect(Date.now() - started).toBeGreaterThanOrEqual(1_000);

    const live = await source({ type: 'hello', token }, { app: quick });
    await expect.poll(() => live.messages).toEqual([ready]);
    await lockPage(p);
    expect(await live.closed()).toBe(CLOSE_GONE);
  });

  it('lets a page have a few sources open at most', async () => {
    const p = await page();
    const { token } = await newLink(await team(p), p);
    const open = [];
    for (let i = 0; i < MAX_STREAM_SOCKETS; i += 1) {
      const live = await source({ type: 'hello', token });
      await expect.poll(() => live.messages).toEqual([ready]);
      open.push(live);
    }
    const one = await source({ type: 'hello', token });
    expect(await one.closed()).toBe(CLOSE_TOO_MANY);
    for (const live of open) live.socket.close();
  });
});

describe('the hourly limits of stream alerts', () => {
  it('counts the studio’s tests, the looks and the hellos of sources', async () => {
    const p = await page();
    const owner = await team(p);
    const { token } = await newLink(owner, p);
    const tested = await send(owner, 'POST', `${p.url}/test`, { kind: 'tip' }, strict);
    expect(tested.statusCode).toBe(429);
    expect((await look(token, strict)).statusCode).toBe(429);
    const address = (await strict.app.listen({ host: '127.0.0.1', port: 0 })).replace(
      /^http/,
      'ws',
    );
    const socket = new WebSocket(`${address}/v1/stream-alerts/live`, {
      origin: strict.config.webOrigin,
    });
    const closed = new Promise<number>((resolve) => socket.on('close', resolve));
    socket.on('open', () => socket.send(JSON.stringify({ type: 'hello', token })));
    expect(await closed).toBe(CLOSE_TOO_MANY);
  });
});
