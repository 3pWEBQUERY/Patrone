import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import {
  createPrismaClient,
  databaseFromClient,
  openPayoutAccount,
  type Database,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, payTestMembership, type TestDatabase } from '@aera/db/testing';
import { GUARDIAN_CONSENT_TEXT_VERSION, MEASUREMENT_CONSENT_VERSION } from '@aera/domain';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, lastMailTo, signIn, tokenOf, type Identity } from './sign-in.js';

/** The value, or a failed test when it is missing. */
function present<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`Expected ${what}`);
  return value;
}

/**
 * The onboarding through the API (section 5): every step as the web page
 * sends it, the checks of the template on the server, the consent of a person
 * with parental responsibility through their link, and the measurement.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;

/** The clock of the app; tests move it to measure the time of steps. */
let clock = new Date('2026-12-11T09:00:00.000Z');
const later = (minutes: number) => {
  clock = new Date(clock.getTime() + minutes * 60_000);
};

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  test = await createTestApp(
    {},
    { db, pool: new pg.Pool({ connectionString: testDb.url, max: 2 }), now: () => clock },
  );
  await test.app.ready();
});

afterAll(async () => {
  await test.close();
  await client.$disconnect();
  await testDb.drop();
});

let counter = 0;
const unique = (prefix: string) =>
  `${prefix}-${(counter++).toString(36)}-${Date.now().toString(36)}`;

const ADULT = { day: '2', month: '4', year: '1990' };
const MINOR = { day: '15', month: '06', year: '2009' };

interface State {
  person: {
    email: string;
    birthDate: unknown;
    birthDateLocked: boolean;
    minor: boolean | null;
    measurementConsent: boolean;
  };
  creator: {
    id: string;
    address: string;
    name: string;
    accentColor: string;
    avatar: { id: string; status: string } | null;
    cover: { id: string; status: string } | null;
    types: string[];
    areaChoices: { on: string[]; off: string[] };
    areasOn: string[];
    patreonMovePlanned: boolean;
    offer: Record<string, unknown> | null;
    guardian: { name: string; email: string; status: string } | null;
    stepReached: string;
    completedAt: string | null;
  } | null;
  resume: string;
  settings: Record<string, unknown>;
}

// Each person signs in from an address of their own, so the file stays
// below the limit of sign-ins per IP address (BAUPLAN section 3).
let people = 0;

async function newPerson(): Promise<{ who: Identity; email: string }> {
  const email = `${unique('person')}@example.test`;
  people += 1;
  const remoteAddress = `198.18.${Math.floor(people / 250)}.${(people % 250) + 1}`;
  return { who: await signIn(test, email, { remoteAddress }), email };
}

function send(who: Identity, method: 'GET' | 'PUT', url: string, payload?: object) {
  return test.app.inject(as(who, { method, url, ...(payload ? { payload } : {}) }));
}

async function step<T = State>(who: Identity, path: string, payload: object): Promise<T> {
  const response = await send(who, 'PUT', `/v1/onboarding/${path}`, payload);
  if (response.statusCode !== 200) {
    throw new Error(`${path} answered ${response.statusCode}: ${response.body}`);
  }
  return response.json<T>();
}

async function expectRefusal(
  who: Identity,
  path: string,
  payload: object,
  status: number,
  code: string,
) {
  const response = await send(who, 'PUT', `/v1/onboarding/${path}`, payload);
  expect(response.statusCode, response.body).toBe(status);
  expect(response.json()).toMatchObject({ error: { code } });
}

const nameStep = (address: string, overrides: object = {}) => ({
  name: 'Mara Lindqvist',
  address,
  birthDate: ADULT,
  measurementConsent: true,
  patreonMovePlanned: false,
  ...overrides,
});

async function opened(overrides: object = {}) {
  const person = await newPerson();
  const address = unique('mara');
  const state = await step(person.who, 'name', nameStep(address, overrides));
  return { ...person, address, state, creatorId: present(state.creator, 'a creator').id };
}

async function picture(creatorId: string, purpose: 'avatar' | 'cover' | 'image', status = 'ready') {
  const owner = await client.creatorMember.findFirstOrThrow({ where: { creatorId } });
  const media = await db.forCreator(creatorId).media.create({
    data: {
      creatorId,
      uploadedBy: owner.userId,
      purpose,
      fileName: `${purpose}.jpg`,
      declaredType: 'image/jpeg',
      byteSize: 2048n,
      createdAt: clock,
      uploadExpiresAt: new Date(clock.getTime() + 60_000),
    },
  });
  if (status !== 'awaiting_upload') {
    await client.media.update({ where: { id: media.id }, data: { status: 'processing' } });
  }
  if (status === 'ready') {
    await client.media.update({
      where: { id: media.id },
      data: {
        status: 'ready',
        contentType: 'image/jpeg',
        width: 400,
        height: 400,
        processedAt: clock,
        variants: [{ name: 'original', contentType: 'image/jpeg', byteSize: 2048 }],
      },
    });
  }
  return media.id;
}

describe('the state of the onboarding', () => {
  it('needs a sign-in', async () => {
    const response = await send(ANONYMOUS, 'GET', '/v1/onboarding');
    expect(response.statusCode).toBe(401);
  });

  it('starts at step 1 with the settings of the platform', async () => {
    const { who, email } = await newPerson();
    const response = await send(who, 'GET', '/v1/onboarding');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      person: {
        email,
        birthDate: null,
        birthDateLocked: false,
        minor: null,
        measurementConsent: false,
      },
      creator: null,
      resume: 'name',
      settings: {
        domain: test.config.domain,
        currency: 'CHF',
        feeBasisPoints: test.config.fees.standardBps,
        priceMin: 100,
        priceMax: 99_900,
        pictureMaxBytes: test.config.media.imageMaxBytes,
        measurementConsentVersion: MEASUREMENT_CONSENT_VERSION,
        // Where step 1 points once the birth date is fixed (F-37).
        supportEmail: test.config.supportEmail,
      },
    });
  });

  it('has nothing to continue for a creator that did not come through it', async () => {
    const { who, email } = await newPerson();
    const user = await client.user.findUniqueOrThrow({ where: { email } });
    await client.creator.create({
      data: { slug: unique('alt'), members: { create: { userId: user.id, role: 'owner' } } },
    });
    for (const [method, url, payload] of [
      ['GET', '/v1/onboarding', undefined],
      ['PUT', '/v1/onboarding/types', { types: ['music'] }],
    ] as const) {
      const response = await send(who, method, url, payload);
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ error: { code: 'onboarding_unavailable' } });
    }
  });

  it('continues on another device where it stopped', async () => {
    const { who, email, address } = await opened();
    await step(who, 'types', { types: ['music'] });
    const elsewhere = await signIn(test, email);
    const state = (await send(elsewhere, 'GET', '/v1/onboarding')).json<State>();
    expect(state.creator).toMatchObject({ address, types: ['music'], stepReached: 'areas' });
    expect(state.resume).toBe('areas');
  });
});

describe('addresses', () => {
  const check = (who: Identity, address: string) =>
    send(who, 'GET', `/v1/onboarding/addresses?address=${encodeURIComponent(address)}`);

  it('follow the rules of the template', async () => {
    const { who } = await newPerson();
    for (const [address, problem] of [
      ['', 'missing'],
      ['ab', 'too_short'],
      ['mara-', 'trailing_hyphen'],
      ['Mara', 'invalid'],
      ['-mara', 'invalid'],
    ] as const) {
      expect((await check(who, address)).json()).toEqual({
        status: 'invalid',
        problem,
        alternatives: [],
      });
    }
    expect((await check(who, unique('frei'))).json()).toEqual({
      status: 'free',
      problem: null,
      alternatives: [],
    });
  });

  it('are refused when reserved or taken, with free alternatives', async () => {
    const { who } = await newPerson();
    expect((await check(who, 'admin')).json()).toEqual({
      status: 'reserved',
      problem: null,
      alternatives: ['admin-studio', 'admin-live'],
    });
    const taken = await opened();
    const other = await newPerson();
    await step(other.who, 'name', nameStep(`${taken.address}-studio`));
    expect((await check(who, taken.address)).json()).toEqual({
      status: 'taken',
      problem: null,
      alternatives: [`${taken.address}-live`, `${taken.address}-original`],
    });
    // The own address is free for its owner.
    expect((await check(taken.who, taken.address)).json()).toMatchObject({ status: 'free' });
  });

  it('cannot be taken twice', async () => {
    const taken = await opened();
    const { who } = await newPerson();
    await expectRefusal(who, 'name', nameStep(taken.address), 409, 'address_taken');
    await expectRefusal(who, 'name', nameStep('support'), 409, 'address_taken');
    expect((await send(who, 'GET', '/v1/onboarding')).json<State>().creator).toBeNull();
  });
});

describe('step 1: name, address and birth date', () => {
  it('opens the creator as a draft and reserves the address', async () => {
    const { who, address, state, creatorId } = await opened({ patreonMovePlanned: true });
    expect(state).toMatchObject({
      person: {
        birthDate: { year: 1990, month: 4, day: 2 },
        minor: false,
        measurementConsent: true,
      },
      creator: {
        address,
        name: 'Mara Lindqvist',
        accentColor: '#ffb38c',
        types: [],
        areasOn: [],
        patreonMovePlanned: true,
        offer: null,
        guardian: null,
        stepReached: 'types',
        completedAt: null,
      },
      resume: 'types',
    });
    const members = await client.creatorMember.findMany({ where: { creatorId } });
    expect(members).toMatchObject([{ role: 'owner' }]);
    // Saving step 1 again changes, it does not open a second creator.
    const changed = await step(who, 'name', nameStep(`${address}-neu`, { name: '  Mara L.  ' }));
    expect(changed.creator).toMatchObject({
      id: creatorId,
      address: `${address}-neu`,
      name: 'Mara L.',
    });
    expect(
      await client.creatorMember.count({ where: { user: { email: changed.person.email } } }),
    ).toBe(1);
  });

  it('checks name, address and birth date on the server', async () => {
    const { who } = await newPerson();
    const address = unique('pruef');
    for (const [payload, code] of [
      [{ name: ' ' }, 'name_missing'],
      [{ name: 'M' }, 'name_too_short'],
      [{ name: 'x'.repeat(61) }, 'name_too_long'],
      [{ address: 'ab' }, 'address_too_short'],
      [{ address: 'mara-' }, 'address_trailing_hyphen'],
      [{ address: 'Mara!' }, 'address_invalid'],
      [{ birthDate: { day: '', month: '4', year: '1990' } }, 'birth_date_missing'],
      [{ birthDate: { day: '31', month: '2', year: '1990' } }, 'birth_date_invalid'],
      [{ birthDate: { day: '1', month: '1', year: '90' } }, 'birth_date_invalid'],
      [{ birthDate: { day: '12', month: '12', year: '2026' } }, 'birth_date_invalid'],
    ] as const) {
      await expectRefusal(who, 'name', nameStep(address, payload), 422, code);
    }
  });

  it('lets in from the 16th birthday, in Swiss time', async () => {
    const { who } = await newPerson();
    // 11 December 2026 in Zurich: born on 11 December 2010 is 16 today.
    await expectRefusal(
      who,
      'name',
      nameStep(unique('jung'), { birthDate: { day: '12', month: '12', year: '2010' } }),
      422,
      'too_young',
    );
    const state = await step(
      who,
      'name',
      nameStep(unique('sechzehn'), { birthDate: { day: '11', month: '12', year: '2010' } }),
    );
    expect(state.person.minor).toBe(true);
    expect(state.creator?.stepReached).toBe('consent');
  });
});

describe('steps 2 to 5', () => {
  it('go one after the other and end with the draft', async () => {
    const { who, creatorId } = await opened();
    await expectRefusal(who, 'areas', { on: [], off: [] }, 409, 'step_not_reached');

    later(1);
    let state = await step(who, 'types', { types: ['streamer', 'music'] });
    expect(state.creator).toMatchObject({
      types: ['streamer', 'music'],
      areasOn: ['posts', 'membership', 'tips', 'shop', 'stream'],
      stepReached: 'areas',
    });

    later(1);
    state = await step(who, 'areas', { on: ['inbox'], off: ['shop'] });
    expect(state.creator).toMatchObject({
      areaChoices: { on: ['inbox'], off: ['shop'] },
      areasOn: ['posts', 'membership', 'tips', 'inbox', 'stream'],
      stepReached: 'look',
    });

    const avatarId = await picture(creatorId, 'avatar');
    const coverId = await picture(creatorId, 'cover', 'processing');
    later(2);
    state = await step(who, 'look', { accentColor: '#2C46B8', avatarId, coverId });
    expect(state.creator).toMatchObject({
      accentColor: '#2c46b8',
      avatar: { id: avatarId, status: 'ready' },
      cover: { id: coverId, status: 'processing' },
      stepReached: 'offer',
    });

    later(1);
    state = await step(who, 'offer', { kind: 'tier', name: 'Mitglied', amount: 750 });
    expect(state.creator).toMatchObject({
      offer: { kind: 'tier', name: 'Mitglied', price: { amount: 750, currency: 'CHF' } },
      stepReached: 'done',
    });
    expect(state.creator?.completedAt).not.toBeNull();
    expect(state.resume).toBe('done');
  });

  it('save without going on, for «Zurück»', async () => {
    const { who } = await opened();
    const state = await step(who, 'types', { types: ['text'], continue: false });
    expect(state.creator).toMatchObject({ types: ['text'], stepReached: 'types' });
  });

  it('check the areas', async () => {
    const { who } = await opened();
    await step(who, 'types', { types: ['community'] });
    await expectRefusal(who, 'areas', { on: ['courses'], off: [] }, 422, 'area_unavailable');
    await expectRefusal(who, 'areas', { on: ['posts'], off: ['posts'] }, 422, 'areas_conflict');
    // Community suggests membership and the forum (F-94).
    await expectRefusal(who, 'areas', { on: [], off: ['membership', 'forum'] }, 422, 'no_area');
    const state = await step(who, 'areas', { on: [], off: [] });
    expect(state.creator?.areasOn).toEqual(['membership', 'forum']);
  });

  it('show only the creator’s own pictures, made for their place', async () => {
    const { who, creatorId } = await opened();
    await step(who, 'types', { types: ['art'] });
    await step(who, 'areas', { on: [], off: [] });
    const other = await opened();
    const foreign = await picture(other.creatorId, 'avatar');
    const image = await picture(creatorId, 'image');
    const waiting = await picture(creatorId, 'avatar', 'awaiting_upload');
    for (const avatarId of [foreign, image, waiting]) {
      await expectRefusal(
        who,
        'look',
        { accentColor: '#ffb38c', avatarId, coverId: null },
        422,
        'picture_unavailable',
      );
    }
    await expectRefusal(
      who,
      'look',
      { accentColor: 'blau', avatarId: null, coverId: null },
      422,
      'color_invalid',
    );
    const state = await step(who, 'look', {
      accentColor: '#ffb38c',
      avatarId: null,
      coverId: null,
    });
    expect(state.creator).toMatchObject({ avatar: null, cover: null, stepReached: 'offer' });
  });
});

describe('the first offer', () => {
  async function atOffer() {
    const result = await opened();
    await step(result.who, 'types', { types: ['video'] });
    await step(result.who, 'areas', { on: [], off: [] });
    await step(result.who, 'look', { accentColor: '#8fa36b', avatarId: null, coverId: null });
    return result;
  }

  it('checks name and price of the tier', async () => {
    const { who } = await atOffer();
    for (const [payload, code] of [
      [{ name: ' ', amount: 500 }, 'tier_name_missing'],
      [{ name: 'x'.repeat(41), amount: 500 }, 'tier_name_too_long'],
      [{ name: 'Mitglied', amount: 95 }, 'price_too_low'],
      [{ name: 'Mitglied', amount: 100_000 }, 'price_too_high'],
      [{ name: 'Mitglied', amount: 502 }, 'price_invalid'],
    ] as const) {
      await expectRefusal(who, 'offer', { kind: 'tier', ...payload }, 422, code);
    }
  });

  it('keeps prices and replaces them when they change', async () => {
    const { who, creatorId } = await atOffer();
    const first = await step(who, 'offer', { kind: 'tier', name: 'Mitglied', amount: 500 });
    const tierId = (first.creator?.offer as { tierId: string }).tierId;
    await step(who, 'offer', { kind: 'tier', name: 'Freundeskreis', amount: 500 });
    await step(who, 'offer', { kind: 'tier', name: 'Freundeskreis', amount: 900 });
    const tenant = db.forCreator(creatorId);
    expect(await tenant.tier.findMany({ select: { id: true, name: true } })).toEqual([
      { id: tierId, name: 'Freundeskreis' },
    ]);
    const prices = await tenant.price.findMany({
      orderBy: { createdAt: 'asc' },
      select: { amount: true, supersededAt: true },
    });
    expect(prices.map((price) => [price.amount, price.supersededAt === null])).toEqual([
      [500, false],
      [900, true],
    ]);
  });

  it('switches the area on only when the step is done, as the template does', async () => {
    const { who } = await atOffer();
    let state = await step(who, 'offer', {
      kind: 'tier',
      name: 'Mitglied',
      amount: 500,
      continue: false,
    });
    expect(state.creator).toMatchObject({ offer: { kind: 'tier' }, stepReached: 'offer' });
    expect(state.creator?.areaChoices.on).not.toContain('membership');
    state = await step(who, 'offer', { kind: 'tip', tipSet: '3-5-10', continue: false });
    expect(state.creator?.areaChoices.on).not.toContain('tips');
    state = await step(who, 'offer', { kind: 'tip', tipSet: '3-5-10' });
    expect(state.creator?.areaChoices.on).toContain('tips');
  });

  it('switches between a tier, a tip set and nothing', async () => {
    const { who, creatorId } = await atOffer();
    await step(who, 'offer', { kind: 'tier', name: 'Mitglied', amount: 500 });
    let state = await step(who, 'offer', { kind: 'tip', tipSet: '5-10-20' });
    expect(state.creator?.offer).toEqual({
      kind: 'tip',
      tipSet: '5-10-20',
      amounts: [500, 1000, 2000],
      currency: 'CHF',
    });
    // A tier sets membership on, a tip set the tips, as in the template.
    expect(state.creator?.areaChoices.on).toEqual(['membership', 'tips']);
    const tenant = db.forCreator(creatorId);
    expect(await tenant.tier.count()).toBe(0);
    expect(await tenant.price.count()).toBe(0);

    state = await step(who, 'offer', { kind: 'none' });
    expect(state.creator).toMatchObject({ offer: { kind: 'none' }, stepReached: 'done' });
  });

  it('leaves a tier someone joined in place when the offer changes (section 20)', async () => {
    const { who, creatorId } = await atOffer();
    const first = await step(who, 'offer', { kind: 'tier', name: 'Mitglied', amount: 500 });
    const tierId = (first.creator?.offer as { tierId: string }).tierId;
    const tenant = db.forCreator(creatorId);
    const price = await tenant.price.findFirstOrThrow({ where: { tierId } });
    const member = await client.user.create({
      data: { email: `mitglied-${Date.now().toString(36)}@example.test` },
    });
    await payTestMembership(tenant, { tierId, priceId: price.id, userId: member.id });

    const state = await step(who, 'offer', { kind: 'tip', tipSet: '5-10-20' });
    expect(state.creator?.offer).toMatchObject({ kind: 'tip' });
    // The tier and its price stay for the member; the onboarding lets go of them.
    expect(await tenant.tier.findMany({ select: { id: true, deletedAt: true } })).toEqual([
      { id: tierId, deletedAt: null },
    ]);
    expect(await tenant.price.count({ where: { tierId } })).toBe(1);
    expect(
      (await tenant.creatorOnboarding.findUniqueOrThrow({ where: { creatorId } })).tierId,
    ).toBeNull();
  });
});

describe('the measurement (ON-11)', () => {
  it('records the steps under a pseudonym, only with consent', async () => {
    const consenting = await opened();
    const declining = await opened({ measurementConsent: false });
    for (const { who } of [consenting, declining]) {
      later(3);
      await step(who, 'types', { types: ['knowledge'] });
      later(1);
      await step(who, 'areas', { on: [], off: [] });
      await step(who, 'look', { accentColor: '#c8553a', avatarId: null, coverId: null });
      later(2);
      await step(who, 'offer', { kind: 'none' });
    }
    const onboarding = await db
      .forCreator(consenting.creatorId)
      .creatorOnboarding.findUniqueOrThrow({ where: { creatorId: consenting.creatorId } });
    const subject = present(onboarding.measurementSubject, 'a measurement subject');
    const events = await client.onboardingEvent.findMany({
      where: { subject },
      orderBy: { occurredAt: 'asc' },
      select: { step: true, kind: true, durationMs: true },
    });
    expect(events).toEqual([
      { step: 'name', kind: 'completed', durationMs: null },
      { step: 'types', kind: 'completed', durationMs: 180_000 },
      { step: 'areas', kind: 'completed', durationMs: 60_000 },
      { step: 'look', kind: 'completed', durationMs: 0 },
      { step: 'offer', kind: 'offer_skipped', durationMs: null },
      { step: 'offer', kind: 'completed', durationMs: 120_000 },
      { step: 'done', kind: 'finished', durationMs: 360_000 },
    ]);
    const declined = await db
      .forCreator(declining.creatorId)
      .creatorOnboarding.findUniqueOrThrow({ where: { creatorId: declining.creatorId } });
    expect(declined.measurementSubject).toBeNull();

    // Withdrawing the consent removes what was measured.
    const state = await step(
      consenting.who,
      'name',
      nameStep(consenting.address, { measurementConsent: false }),
    );
    expect(state.person.measurementConsent).toBe(false);
    expect(await client.onboardingEvent.count({ where: { subject } })).toBe(0);
    const withdrawn = await client.user.findUniqueOrThrow({
      where: { email: consenting.email },
      select: { measurementConsentVersion: true },
    });
    expect(withdrawn.measurementConsentVersion).toBeNull();
  });
});

describe('the measurement, switched on later', () => {
  it('starts with the next step', async () => {
    const { who, address, creatorId } = await opened({ measurementConsent: false });
    await step(who, 'name', nameStep(address, { measurementConsent: true }));
    const onboarding = await db
      .forCreator(creatorId)
      .creatorOnboarding.findUniqueOrThrow({ where: { creatorId } });
    const subject = present(onboarding.measurementSubject, 'a measurement subject');
    expect(await client.onboardingEvent.count({ where: { subject } })).toBe(1);
  });
});

describe('under 18 (ON-9, F-09)', () => {
  const consent = (guardianName: string, guardianEmail: string) => ({
    guardianName,
    guardianEmail,
    locale: 'de-CH',
  });
  const link = (token: string, suffix = '') => `/v1/guardian-consents/${token}${suffix}`;
  const give = (token: string, overrides: object = {}) =>
    test.app.inject({
      method: 'POST',
      url: link(token, '/give'),
      payload: {
        name: 'Eva Lindqvist',
        birthDate: { day: '3', month: '9', year: '1978' },
        authority: true,
        agree: true,
        textVersion: GUARDIAN_CONSENT_TEXT_VERSION,
        ...overrides,
      },
    });

  it('asks a person with parental responsibility by e-mail first', async () => {
    const { who, email, address } = await opened({ birthDate: MINOR });
    await expectRefusal(who, 'types', { types: ['music'] }, 409, 'step_not_reached');
    await expectRefusal(
      who,
      'consent',
      consent('Eva Lindqvist', email.toUpperCase()),
      422,
      'guardian_email_own',
    );
    await expectRefusal(
      who,
      'consent',
      consent('E', 'eva@example.test'),
      422,
      'guardian_name_invalid',
    );
    await expectRefusal(
      who,
      'consent',
      consent('Eva', 'eva@example'),
      422,
      'guardian_email_invalid',
    );

    const guardianEmail = `${unique('eva')}@example.test`;
    const state = await step(
      who,
      'consent',
      consent(' Eva Lindqvist ', guardianEmail.toUpperCase()),
    );
    expect(state.creator).toMatchObject({
      guardian: { name: 'Eva Lindqvist', email: guardianEmail, status: 'requested' },
      stepReached: 'types',
    });
    const mail = lastMailTo(test, guardianEmail, 'guardian_consent');
    expect(mail).toMatchObject({
      locale: 'de-CH',
      pageName: 'Mara Lindqvist',
      pageHost: `${address}.${test.config.domain}`,
      requester: email,
    });
    expect(mail.url.startsWith(`${test.config.webOrigin}/zustimmung#token=`)).toBe(true);

    // The same person again sends nothing new.
    const sent = test.emails.sent.length;
    await step(who, 'consent', consent('Eva Lindqvist', guardianEmail));
    expect(test.emails.sent.length).toBe(sent);
  });

  it('is given and withdrawn over the link, by an adult', async () => {
    const { who } = await opened({ birthDate: MINOR });
    const guardianEmail = `${unique('eva')}@example.test`;
    await step(who, 'consent', consent('Eva Lindqvist', guardianEmail));
    const token = tokenOf(lastMailTo(test, guardianEmail, 'guardian_consent'));

    const shown = await test.app.inject({ method: 'GET', url: link(token) });
    expect(shown.statusCode).toBe(200);
    expect(shown.headers['cache-control']).toBe('private, no-store');
    expect(shown.json()).toMatchObject({
      status: 'requested',
      guardianName: 'Eva Lindqvist',
      pageName: 'Mara Lindqvist',
      textVersion: GUARDIAN_CONSENT_TEXT_VERSION,
      givenAt: null,
    });

    for (const [overrides, status, code] of [
      [{ textVersion: 'zustimmung-alt' }, 409, 'text_changed'],
      [{ name: 'E' }, 422, 'name_invalid'],
      [{ birthDate: { day: '', month: '9', year: '1978' } }, 422, 'birth_date_missing'],
      [{ birthDate: { day: '12', month: '12', year: '2008' } }, 422, 'not_adult'],
    ] as const) {
      const response = await give(token, overrides);
      expect(response.statusCode, response.body).toBe(status);
      expect(response.json()).toMatchObject({ error: { code } });
    }
    const refused = await give(token, { authority: false });
    expect(refused.statusCode).toBe(400);

    const given = await give(token);
    expect(given.statusCode, given.body).toBe(200);
    expect(given.json()).toMatchObject({
      status: 'given',
      textVersion: GUARDIAN_CONSENT_TEXT_VERSION,
    });
    expect((await give(token)).json()).toMatchObject({ error: { code: 'already_given' } });
    const state = (await send(who, 'GET', '/v1/onboarding')).json<State>();
    expect(state.creator?.guardian?.status).toBe('given');

    const revoked = await test.app.inject({ method: 'POST', url: link(token, '/revoke') });
    expect(revoked.statusCode).toBe(200);
    expect(revoked.json()).toMatchObject({ status: 'revoked' });
    const again = await test.app.inject({ method: 'POST', url: link(token, '/revoke') });
    expect(again.json()).toMatchObject({ error: { code: 'not_given' } });
    expect((await give(token)).json()).toMatchObject({ error: { code: 'already_revoked' } });
  });

  it('counts only the link of the person named last', async () => {
    const { who } = await opened({ birthDate: MINOR });
    const first = `${unique('eva')}@example.test`;
    const second = `${unique('jon')}@example.test`;
    await step(who, 'consent', consent('Eva Lindqvist', first));
    const oldToken = tokenOf(lastMailTo(test, first, 'guardian_consent'));
    later(1);
    const state = await step(who, 'consent', consent('Jon Lindqvist', second));
    expect(state.creator?.guardian).toMatchObject({ name: 'Jon Lindqvist', status: 'requested' });

    expect((await test.app.inject({ method: 'GET', url: link(oldToken) })).json()).toMatchObject({
      status: 'replaced',
    });
    expect((await give(oldToken)).json()).toMatchObject({ error: { code: 'link_replaced' } });
    const revoke = await test.app.inject({ method: 'POST', url: link(oldToken, '/revoke') });
    expect(revoke.json()).toMatchObject({ error: { code: 'link_replaced' } });
    expect((await give(tokenOf(lastMailTo(test, second, 'guardian_consent')))).statusCode).toBe(
      200,
    );
  });

  it('leaves no link without its e-mail', async () => {
    const { who, creatorId } = await opened({ birthDate: MINOR });
    const send = test.emails.send;
    test.emails.send = async () => {
      throw new Error('queue unreachable');
    };
    try {
      const response = await test.app.inject(
        as(who, {
          method: 'PUT',
          url: '/v1/onboarding/consent',
          payload: consent('Eva Lindqvist', `${unique('eva')}@example.test`),
        }),
      );
      expect(response.statusCode).toBe(500);
    } finally {
      test.emails.send = send;
    }
    const tenant = db.forCreator(creatorId);
    expect(await tenant.guardianConsent.count({ where: { replacedAt: null } })).toBe(0);
    // The next attempt sends a fresh link.
    const guardianEmail = `${unique('eva')}@example.test`;
    await step(who, 'consent', consent('Eva Lindqvist', guardianEmail));
    expect(lastMailTo(test, guardianEmail, 'guardian_consent').kind).toBe('guardian_consent');
  });

  it('finds nothing behind a link that does not exist', async () => {
    for (const token of ['kein-token', 'A'.repeat(43)]) {
      expect((await test.app.inject({ method: 'GET', url: link(token) })).statusCode).toBe(404);
      expect((await give(token)).statusCode).toBe(404);
    }
  });

  it('limits the e-mails a creator can send', async () => {
    const { who } = await opened({ birthDate: MINOR });
    for (let index = 0; index < 5; index += 1) {
      await step(who, 'consent', consent('Eva Lindqvist', `${unique('eva')}@example.test`));
    }
    await expectRefusal(
      who,
      'consent',
      consent('Eva Lindqvist', `${unique('eva')}@example.test`),
      429,
      'rate_limited',
    );
  });

  it('keeps the birth date once the payout is set up; support allows one change (F-37)', async () => {
    const { who, address, email, creatorId, state } = await opened();
    expect(state.person.birthDateLocked).toBe(false);
    const ready = {
      transfers: 'active',
      payouts: 'active',
      actionNeeded: false,
      deadline: null,
      reasons: [],
      closed: false,
    } as const;
    // Not yet set up: the date can still change.
    await openPayoutAccount(db.forCreator(creatorId), {
      providerAccountId: unique('acct'),
      holder: 'creator',
      guardianConsentId: null,
      country: 'CH',
      state: { ...ready, transfers: 'pending', payouts: 'pending', actionNeeded: true },
      candidate: false,
      at: clock,
    });
    const changed = await step(
      who,
      'name',
      nameStep(address, { birthDate: { ...ADULT, day: '3' } }),
    );
    expect(changed.person).toMatchObject({ birthDate: { day: 3 }, birthDateLocked: false });

    await client.payoutAccount.updateMany({
      where: { creatorId },
      data: { transfersStatus: 'active', payoutsStatus: 'active', actionNeeded: false },
    });
    const locked = (await send(who, 'GET', '/v1/onboarding')).json<State>();
    expect(locked.person.birthDateLocked).toBe(true);
    // The rest of step 1 still changes; the same date passes.
    const renamed = await step(
      who,
      'name',
      nameStep(address, { name: 'Mara N.', birthDate: { ...ADULT, day: '3' } }),
    );
    expect(renamed.creator?.name).toBe('Mara N.');
    await expectRefusal(
      who,
      'name',
      nameStep(address, { birthDate: ADULT }),
      409,
      'birth_date_locked',
    );

    // Support allows one more change; it is used up by it.
    const user = await client.user.findUniqueOrThrow({ where: { email } });
    expect(
      await db.onboarding.unlockBirthDate(user.id, {
        actorUserId: user.id,
        reason: 'Ausweis geprüft',
        at: clock,
      }),
    ).toBe(true);
    expect((await send(who, 'GET', '/v1/onboarding')).json<State>().person.birthDateLocked).toBe(
      false,
    );
    const corrected = await step(who, 'name', nameStep(address, { birthDate: ADULT }));
    expect(corrected.person).toMatchObject({ birthDate: { day: 2 }, birthDateLocked: true });
    await expectRefusal(
      who,
      'name',
      nameStep(address, { birthDate: { ...ADULT, day: '4' } }),
      409,
      'birth_date_locked',
    );
  });

  it('keeps the inbox closed and sends back to the consent when the age changes', async () => {
    const { who, address, email } = await opened();
    await step(who, 'types', { types: ['knowledge'] });
    await step(who, 'areas', { on: ['inbox'], off: [] });
    await expectRefusal(
      who,
      'consent',
      consent('Eva', 'eva@example.test'),
      409,
      'consent_not_needed',
    );

    const state = await step(who, 'name', nameStep(address, { birthDate: MINOR }));
    expect(state.person.minor).toBe(true);
    expect(state.creator).toMatchObject({ stepReached: 'consent', areaChoices: { on: [] } });
    expect(state.creator?.areasOn).not.toContain('inbox');
    expect(state.resume).toBe('consent');
    await expectRefusal(who, 'areas', { on: ['inbox'], off: [] }, 409, 'step_not_reached');

    const audit = await client.auditLog.findFirst({
      where: { action: 'user.birth_date_changed', actorUser: { email } },
      select: { metadata: true },
    });
    expect(audit?.metadata).toEqual({ wasMinor: false, isMinor: true });
  });
});
