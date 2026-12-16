import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DbRuleViolation, TenantScopeError, translateDbError } from '../src/errors.js';
import { AddressInUseError } from '../src/onboarding.js';
import { lockPage, publishPage } from '../src/pages.js';
import { createCreator, createUser, runSql, someUuid, useDatabase } from './helpers.js';

/**
 * The data of the onboarding (section 5): opening a creator, the birth date
 * and measurement consent of the person, the consent link of a person with
 * parental responsibility, first offers and the pseudonymous measurement.
 */

const ctx = useDatabase();

let counter = 0;
const address = () => `neu-${Date.now().toString(36)}${(counter++).toString(36)}`;
const tokenHash = () => new Uint8Array(createHash('sha256').update(randomBytes(32)).digest());
const AT = new Date('2026-12-11T09:00:00.000Z');

async function opened(overrides: { stepReached?: 'consent' | 'types'; subject?: string } = {}) {
  const user = await createUser(ctx.client);
  const slug = address();
  const { creatorId } = await ctx.db.onboarding.openCreator({
    userId: user.id,
    address: slug,
    name: 'Mara Lindqvist',
    accentColor: '#ffb38c',
    stepReached: overrides.stepReached ?? 'types',
    measurementSubject: overrides.subject ?? null,
    patreonMovePlanned: false,
    at: AT,
    requestId: 'req-open',
  });
  return { user, slug, creatorId, tenant: ctx.db.forCreator(creatorId) };
}

async function requestConsent(creatorId: string, userId: string, hash = tokenHash()) {
  const consent = await ctx.db.forCreator(creatorId).guardianConsent.create({
    data: {
      creatorId,
      userId,
      guardianName: 'Eva Lindqvist',
      guardianEmail: 'eva@example.test',
      tokenHash: hash,
    },
  });
  return { consent, hash };
}

async function expectRule(promise: Promise<unknown>, rule: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => translateDbError(caught),
  );
  expect(error).toBeInstanceOf(DbRuleViolation);
  expect((error as DbRuleViolation).rule).toBe(rule);
}

async function expectCheck(promise: Promise<unknown>, constraint: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code: '23514', constraint });
}

describe('opening a creator', () => {
  it('creates the creator with its owner, page, colour and onboarding at once', async () => {
    const { user, slug, creatorId, tenant } = await opened();

    expect(await ctx.client.creator.findUnique({ where: { id: creatorId } })).toMatchObject({
      slug,
      types: [],
      areasOn: [],
      areasOff: [],
    });
    expect(await ctx.db.onboarding.creatorsOf(user.id)).toEqual([{ creatorId, role: 'owner' }]);
    expect(await ctx.db.onboarding.ownerOf(creatorId)).toBe(user.id);
    expect(await ctx.db.onboarding.ownerOf(someUuid())).toBeNull();
    expect(await tenant.page.findUnique({ where: { creatorId } })).toMatchObject({
      name: 'Mara Lindqvist',
      avatarId: null,
      coverId: null,
    });
    expect(await tenant.theme.findUnique({ where: { creatorId } })).toMatchObject({
      accentColor: '#ffb38c',
    });
    expect(await tenant.creatorOnboarding.findUnique({ where: { creatorId } })).toMatchObject({
      stepReached: 'types',
      stepEnteredAt: AT,
      firstOffer: null,
      patreonMovePlanned: false,
      completedAt: null,
    });

    const audit = await ctx.client.auditLog.findFirst({
      where: { creatorId, action: 'creator.opened' },
    });
    expect(audit).toMatchObject({
      actorUserId: user.id,
      targetType: 'creator',
      targetId: creatorId,
      requestId: 'req-open',
      metadata: { address: slug },
    });
  });

  it('tells which addresses are in use', async () => {
    const { slug } = await opened();
    const free = address();
    expect(await ctx.db.onboarding.addressesInUse([slug, free])).toEqual(new Set([slug]));
    expect(await ctx.db.onboarding.addressesInUse([])).toEqual(new Set());
  });

  it('gives each address once, also when two people ask at the same moment', async () => {
    const [first, second] = await Promise.all([createUser(ctx.client), createUser(ctx.client)]);
    const slug = address();
    const open = (userId: string) =>
      ctx.db.onboarding.openCreator({
        userId,
        address: slug,
        name: 'Gleichzeitig',
        accentColor: '#2c46b8',
        stepReached: 'types',
        measurementSubject: null,
        patreonMovePlanned: false,
        at: AT,
      });
    const results = await Promise.allSettled([open(first.id), open(second.id)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const refused = results.find((result) => result.status === 'rejected');
    expect(refused?.reason).toBeInstanceOf(AddressInUseError);
    expect(await ctx.client.creator.count({ where: { slug } })).toBe(1);
  });

  it('leaves nothing behind when a part cannot be stored', async () => {
    const user = await createUser(ctx.client);
    const slug = address();
    await expect(
      ctx.db.onboarding.openCreator({
        userId: user.id,
        address: slug,
        name: ' X ',
        accentColor: '#ffb38c',
        stepReached: 'types',
        measurementSubject: null,
        patreonMovePlanned: false,
        at: AT,
      }),
    ).rejects.toThrow();
    expect(await ctx.db.onboarding.addressesInUse([slug])).toEqual(new Set());
    expect(await ctx.db.onboarding.creatorsOf(user.id)).toEqual([]);
  });

  it('refuses addresses the rules of the platform do not allow', async () => {
    const user = await createUser(ctx.client);
    await expect(
      ctx.db.onboarding.openCreator({
        userId: user.id,
        address: '-falsch',
        name: 'Falsch',
        accentColor: '#ffb38c',
        stepReached: 'types',
        measurementSubject: null,
        patreonMovePlanned: false,
        at: AT,
      }),
    ).rejects.not.toBeInstanceOf(AddressInUseError);
    expect(await ctx.db.onboarding.creatorsOf(user.id)).toEqual([]);
  });

  it('keeps the colour a hex colour and the page name trimmed', async () => {
    const { creatorId } = await opened();
    await expectCheck(
      runSql(ctx.url, 'UPDATE themes SET accent_color = $1 WHERE creator_id = $2', [
        'red',
        creatorId,
      ]),
      'themes_accent_color_hex',
    );
    await expectCheck(
      runSql(ctx.url, 'UPDATE pages SET name = $1 WHERE creator_id = $2', ['A', creatorId]),
      'pages_name_length',
    );
  });
});

describe('the person behind an account', () => {
  it('stores the birth date as a calendar date', async () => {
    const user = await createUser(ctx.client);
    expect(await ctx.db.onboarding.personalDetails(user.id)).toMatchObject({
      userId: user.id,
      birthDate: null,
      measurementConsent: null,
    });
    await ctx.db.onboarding.setBirthDate(user.id, { year: 2008, month: 2, day: 29 });
    expect((await ctx.db.onboarding.personalDetails(user.id))?.birthDate).toEqual({
      year: 2008,
      month: 2,
      day: 29,
    });
    expect(await ctx.db.onboarding.personalDetails(someUuid())).toBeNull();
  });

  it('writes corrections of the birth date to the audit log, without the date', async () => {
    const user = await createUser(ctx.client);
    await ctx.db.onboarding.setBirthDate(user.id, { year: 2009, month: 5, day: 1 });
    await ctx.db.onboarding.setBirthDate(
      user.id,
      { year: 2001, month: 5, day: 1 },
      { changed: { wasMinor: true, isMinor: false }, requestId: 'req-date' },
    );
    const entries = await ctx.client.auditLog.findMany({
      where: { actorUserId: user.id, action: 'user.birth_date_changed' },
      select: { metadata: true, requestId: true },
    });
    expect(entries).toEqual([
      { metadata: { wasMinor: true, isMinor: false }, requestId: 'req-date' },
    ]);
  });

  it('refuses birth dates before 1900', async () => {
    const user = await createUser(ctx.client);
    await expect(
      ctx.db.onboarding.setBirthDate(user.id, { year: 1899, month: 12, day: 31 }),
    ).rejects.toThrow();
  });

  it('records giving and withdrawing the consent to measure', async () => {
    const user = await createUser(ctx.client);
    await ctx.db.onboarding.setMeasurementConsent(user.id, { version: 'messung-1', at: AT });
    expect((await ctx.db.onboarding.personalDetails(user.id))?.measurementConsent).toEqual({
      version: 'messung-1',
      at: AT,
    });
    await ctx.db.onboarding.setMeasurementConsent(user.id, null);
    expect((await ctx.db.onboarding.personalDetails(user.id))?.measurementConsent).toBeNull();

    const entries = await ctx.client.auditLog.findMany({
      where: { actorUserId: user.id, targetType: 'user' },
      orderBy: { occurredAt: 'asc' },
      select: { action: true, metadata: true },
    });
    expect(entries.map((entry) => entry.action)).toEqual([
      'measurement.consent_given',
      'measurement.consent_withdrawn',
    ]);
    expect(entries[0]?.metadata).toEqual({ version: 'messung-1' });
  });

  it('ends and deletes the measurement of the onboarding when the consent is withdrawn', async () => {
    const subject = someUuid();
    const other = someUuid();
    const { user, creatorId } = await opened({ subject });
    await ctx.db.onboarding.setMeasurementConsent(user.id, { version: 'messung-1', at: AT });
    const record = ctx.db.onboarding.recordEvent;
    await record({ subject, step: 'name', kind: 'completed', durationMs: null, at: AT });
    await record({ subject: other, step: 'name', kind: 'completed', durationMs: null, at: AT });

    // Giving it again changes nothing that was measured.
    await ctx.db.onboarding.setMeasurementConsent(user.id, { version: 'messung-2', at: AT });
    expect(await ctx.client.onboardingEvent.count({ where: { subject } })).toBe(1);

    await ctx.db.onboarding.setMeasurementConsent(user.id, null);
    expect(await ctx.client.onboardingEvent.count({ where: { subject } })).toBe(0);
    // Someone else's measurement stays.
    expect(await ctx.client.onboardingEvent.count({ where: { subject: other } })).toBe(1);
    const onboarding = await ctx.db.forCreator(creatorId).creatorOnboarding.findUniqueOrThrow({
      where: { creatorId },
      select: { measurementSubject: true },
    });
    expect(onboarding.measurementSubject).toBeNull();
    // Withdrawing twice is fine.
    await ctx.db.onboarding.setMeasurementConsent(user.id, null);
  });

  it('keeps version and time of the consent together', async () => {
    const user = await createUser(ctx.client);
    await expectCheck(
      runSql(ctx.url, 'UPDATE users SET measurement_consent_version = $1 WHERE id = $2', [
        'messung-1',
        user.id,
      ]),
      'users_measurement_consent_complete',
    );
  });
});

describe('the consent of a person with parental responsibility', () => {
  it('shows the link with the page it is for', async () => {
    const { user, slug, creatorId } = await opened({ stepReached: 'consent' });
    const { consent, hash } = await requestConsent(creatorId, user.id);
    expect(await ctx.db.onboarding.consentByToken(hash)).toEqual({
      id: consent.id,
      creatorId,
      status: 'requested',
      guardianName: 'Eva Lindqvist',
      guardianEmail: 'eva@example.test',
      pageName: 'Mara Lindqvist',
      address: slug,
      textVersion: null,
      requestedAt: consent.requestedAt,
      givenAt: null,
      revokedAt: null,
      replaced: false,
    });
    expect(await ctx.db.onboarding.consentByToken(tokenHash())).toBeNull();
  });

  it('is given once and withdrawn once over the same link', async () => {
    const { user, creatorId } = await opened({ stepReached: 'consent' });
    const { hash } = await requestConsent(creatorId, user.id);
    const later = new Date(AT.getTime() + 60_000);

    expect(await ctx.db.onboarding.revokeConsent(hash, { at: later })).toBeNull();
    const given = await ctx.db.onboarding.giveConsent(hash, {
      textVersion: 'zustimmung-1',
      at: later,
      requestId: 'req-give',
    });
    expect(given).toMatchObject({ status: 'given', givenAt: later, textVersion: 'zustimmung-1' });
    expect(
      await ctx.db.onboarding.giveConsent(hash, { textVersion: 'zustimmung-2', at: new Date() }),
    ).toBeNull();

    const revokedAt = new Date(later.getTime() + 60_000);
    expect(
      await ctx.db.onboarding.revokeConsent(hash, { at: revokedAt, requestId: 'req-revoke' }),
    ).toMatchObject({ status: 'revoked', givenAt: later, revokedAt });
    expect(await ctx.db.onboarding.revokeConsent(hash, { at: new Date() })).toBeNull();
    expect(
      await ctx.db.onboarding.giveConsent(hash, { textVersion: 'zustimmung-1', at: new Date() }),
    ).toBeNull();

    const audit = await ctx.client.auditLog.findMany({
      where: { creatorId, targetType: 'guardian_consent' },
      orderBy: { occurredAt: 'asc' },
      select: { action: true, actorService: true, requestId: true },
    });
    expect(audit).toEqual([
      {
        action: 'guardian_consent.given',
        actorService: 'api.guardian_link',
        requestId: 'req-give',
      },
      {
        action: 'guardian_consent.revoked',
        actorService: 'api.guardian_link',
        requestId: 'req-revoke',
      },
    ]);
  });

  it('takes a live page offline at once when the consent is withdrawn', async () => {
    const { user, creatorId } = await opened({ stepReached: 'consent' });
    const { hash } = await requestConsent(creatorId, user.id);
    const later = new Date(AT.getTime() + 60_000);
    const publish = () =>
      ctx.db.pages.publish(creatorId, {
        at: later,
        actor: { kind: 'user', userId: user.id },
        reason: 'Seite veröffentlicht',
        needsConsent: true,
      });
    // Asked for, not yet given: the page stays a draft.
    expect(await publish()).toEqual({ kind: 'consent_missing' });
    await ctx.db.onboarding.giveConsent(hash, { textVersion: 'zustimmung-1', at: later });
    expect(await publish()).toEqual({ kind: 'published', at: later });

    const revokedAt = new Date(later.getTime() + 60_000);
    await ctx.db.onboarding.revokeConsent(hash, { at: revokedAt, requestId: 'req-revoke' });
    const page = await ctx.client.page.findUniqueOrThrow({ where: { creatorId } });
    expect(page.publishedAt).toBeNull();
    expect(
      await ctx.client.auditLog.findMany({
        where: { creatorId, targetType: 'page', action: 'page.unpublished' },
        select: { actorService: true, reason: true, requestId: true },
      }),
    ).toEqual([
      {
        actorService: 'api.guardian_link',
        reason: 'Zustimmung widerrufen',
        requestId: 'req-revoke',
      },
    ]);
    expect(await publish()).toEqual({ kind: 'consent_missing' });
  });

  it('lets a withdrawal wait for a publishing under way, then takes the page offline', async () => {
    const { user, creatorId } = await opened({ stepReached: 'consent' });
    const { hash } = await requestConsent(creatorId, user.id);
    const later = new Date(AT.getTime() + 60_000);
    await ctx.db.onboarding.giveConsent(hash, { textVersion: 'zustimmung-1', at: later });

    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    let locked = () => {};
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    // A publishing that has checked the consent and holds the page.
    const publishing = ctx.client.$transaction(
      async (tx) => {
        await lockPage(tx, creatorId);
        locked();
        await released;
        await publishPage(tx, creatorId, {
          at: later,
          actor: { kind: 'user', userId: user.id },
          reason: 'Seite veröffentlicht',
        });
      },
      { timeout: 10_000 },
    );
    await isLocked;
    let revoked = false;
    const revoking = ctx.db.onboarding
      .revokeConsent(hash, { at: later, requestId: 'req-revoke' })
      .then((link) => {
        revoked = true;
        return link;
      });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(revoked).toBe(false);
    release();
    await publishing;
    expect(await revoking).not.toBeNull();
    const page = await ctx.client.page.findUniqueOrThrow({ where: { creatorId } });
    expect(page.publishedAt).toBeNull();
  });

  it('no longer counts once the creator named another person', async () => {
    const { user, creatorId, tenant } = await opened({ stepReached: 'consent' });
    const { consent, hash } = await requestConsent(creatorId, user.id);
    await tenant.guardianConsent.update({
      where: { id: consent.id },
      data: { replacedAt: new Date() },
    });
    await requestConsent(creatorId, user.id);

    expect((await ctx.db.onboarding.consentByToken(hash))?.replaced).toBe(true);
    expect(
      await ctx.db.onboarding.giveConsent(hash, { textVersion: 'zustimmung-1', at: new Date() }),
    ).toBeNull();
    await expectRule(
      tenant.guardianConsent.update({
        where: { id: consent.id },
        data: { status: 'given', givenAt: new Date(), textVersion: 'zustimmung-1' },
      }),
      'guardianConsentChange',
    );
  });

  it('keeps one request in force per creator', async () => {
    const { user, creatorId } = await opened({ stepReached: 'consent' });
    await requestConsent(creatorId, user.id);
    await expect(requestConsent(creatorId, user.id)).rejects.toMatchObject({ code: 'P2002' });
  });

  it('never changes whom it asks, nor goes back', async () => {
    const { user, creatorId, tenant } = await opened({ stepReached: 'consent' });
    const { consent, hash } = await requestConsent(creatorId, user.id);

    await expectRule(
      tenant.guardianConsent.update({
        where: { id: consent.id },
        data: { guardianEmail: 'andere@example.test' },
      }),
      'guardianConsentChange',
    );
    await expectRule(
      tenant.guardianConsent.update({
        where: { id: consent.id },
        data: { status: 'revoked', revokedAt: new Date() },
      }),
      'guardianConsentChange',
    );

    await ctx.db.onboarding.giveConsent(hash, { textVersion: 'zustimmung-1', at: AT });
    await expectRule(
      tenant.guardianConsent.update({
        where: { id: consent.id },
        data: { status: 'requested', givenAt: null, textVersion: null },
      }),
      'guardianConsentChange',
    );
    await expectRule(
      tenant.guardianConsent.update({
        where: { id: consent.id },
        data: { textVersion: 'zustimmung-9' },
      }),
      'guardianConsentChange',
    );
    await ctx.db.onboarding.revokeConsent(hash, { at: new Date(AT.getTime() + 1000) });
    await expectRule(
      tenant.guardianConsent.update({
        where: { id: consent.id },
        data: { revokedAt: new Date() },
      }),
      'guardianConsentChange',
    );
  });

  it('stores the e-mail in lower case and keeps status and times together', async () => {
    const { user, creatorId, tenant } = await opened({ stepReached: 'consent' });
    await expect(
      tenant.guardianConsent.create({
        data: {
          creatorId,
          userId: user.id,
          guardianName: 'Eva',
          guardianEmail: 'Eva@Example.test',
          tokenHash: tokenHash(),
        },
      }),
    ).rejects.toThrow();
    await expect(
      tenant.guardianConsent.create({
        data: {
          creatorId,
          userId: user.id,
          guardianName: 'Eva',
          guardianEmail: 'eva@example.test',
          tokenHash: new Uint8Array(16),
        },
      }),
    ).rejects.toThrow();
    await expect(
      tenant.guardianConsent.create({
        data: {
          creatorId,
          userId: user.id,
          guardianName: 'Eva',
          guardianEmail: 'eva@example.test',
          tokenHash: tokenHash(),
          status: 'given',
        },
      }),
    ).rejects.toThrow();
    expect(await tenant.guardianConsent.count()).toBe(0);
  });
});

describe('pictures of a page', () => {
  async function picture(
    creatorId: string,
    uploadedBy: string,
    purpose: 'avatar' | 'cover' | 'image' | 'logo',
  ) {
    return ctx.db.forCreator(creatorId).media.create({
      data: {
        creatorId,
        uploadedBy,
        purpose,
        fileName: `${purpose}.jpg`,
        declaredType: 'image/jpeg',
        byteSize: 2048n,
        uploadExpiresAt: new Date(Date.now() + 60_000),
      },
    });
  }

  it('shows only profile and cover pictures of its own creator', async () => {
    const { user, creatorId, tenant } = await opened();
    const avatar = await picture(creatorId, user.id, 'avatar');
    const cover = await picture(creatorId, user.id, 'cover');
    const image = await picture(creatorId, user.id, 'image');
    const other = await createCreator(ctx.client);
    const foreign = await picture(other.creator.id, other.owner.id, 'avatar');

    await tenant.page.update({
      where: { creatorId },
      data: { avatarId: avatar.id, coverId: cover.id },
    });
    expect(await tenant.page.findUnique({ where: { creatorId } })).toMatchObject({
      avatarId: avatar.id,
      coverId: cover.id,
    });

    for (const data of [{ avatarId: image.id }, { coverId: avatar.id }, { avatarId: foreign.id }]) {
      await expectRule(tenant.page.update({ where: { creatorId }, data }), 'pageMedia');
    }
    // The rule holds for every writer, not only for the application.
    await expect(
      runSql(ctx.url, 'UPDATE pages SET cover_id = $1 WHERE creator_id = $2', [
        foreign.id,
        creatorId,
      ]),
    ).rejects.toMatchObject({ code: 'AE008' });
  });

  it('shows only a logo of its own creator, made as a logo (F-38)', async () => {
    const { user, creatorId, tenant } = await opened();
    const logo = await picture(creatorId, user.id, 'logo');
    const avatar = await picture(creatorId, user.id, 'avatar');
    const other = await createCreator(ctx.client);
    const foreign = await picture(other.creator.id, other.owner.id, 'logo');

    await tenant.page.update({ where: { creatorId }, data: { logoId: logo.id } });
    expect((await tenant.page.findUniqueOrThrow({ where: { creatorId } })).logoId).toBe(logo.id);
    for (const data of [{ logoId: avatar.id }, { avatarId: logo.id }, { logoId: foreign.id }]) {
      await expectRule(tenant.page.update({ where: { creatorId }, data }), 'pageMedia');
    }
    await expect(
      runSql(ctx.url, 'UPDATE pages SET logo_id = $1 WHERE creator_id = $2', [
        foreign.id,
        creatorId,
      ]),
    ).rejects.toMatchObject({ code: 'AE008' });
    // Removed for good, the logo leaves the page.
    await runSql(ctx.url, 'UPDATE pages SET logo_id = NULL WHERE creator_id = $1', [creatorId]);
    expect((await tenant.page.findUniqueOrThrow({ where: { creatorId } })).logoId).toBeNull();
  });

  it('keeps font and light or dark of the page, «Klar» and «Hell» at first (F-38)', async () => {
    const { creatorId, tenant } = await opened();
    const theme = await tenant.theme.findUniqueOrThrow({ where: { creatorId } });
    expect({ font: theme.font, mode: theme.mode }).toEqual({ font: 'clear', mode: 'light' });
    const changed = await tenant.theme.update({
      where: { creatorId },
      data: { font: 'elegant', mode: 'system' },
    });
    expect({ font: changed.font, mode: changed.mode }).toEqual({ font: 'elegant', mode: 'system' });
    await expect(
      runSql(ctx.url, "UPDATE themes SET mode = 'dim' WHERE creator_id = $1", [creatorId]),
    ).rejects.toMatchObject({ code: '22P02' });
  });
});

describe('first offers', () => {
  async function tier(creatorId: string) {
    const tenant = ctx.db.forCreator(creatorId);
    const created = await tenant.tier.create({
      data: { creatorId, name: 'Mitglied', position: 0 },
    });
    const price = await tenant.price.create({
      data: { creatorId, tierId: created.id, amount: 500, currency: 'CHF', interval: 'month' },
    });
    return { tier: created, price, tenant };
  }

  it('never changes a price, only replaces it', async () => {
    const { creatorId } = await opened();
    const { tier: first, price, tenant } = await tier(creatorId);

    await expectRule(
      tenant.price.update({ where: { id: price.id }, data: { amount: 700 } }),
      'priceChange',
    );
    await expect(
      tenant.price.create({
        data: { creatorId, tierId: first.id, amount: 700, currency: 'CHF', interval: 'month' },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    const replacedAt = new Date();
    await tenant.price.update({ where: { id: price.id }, data: { supersededAt: replacedAt } });
    await tenant.price.create({
      data: { creatorId, tierId: first.id, amount: 700, currency: 'CHF', interval: 'month' },
    });
    await expectRule(
      tenant.price.update({ where: { id: price.id }, data: { supersededAt: new Date() } }),
      'priceChange',
    );
    const current = await tenant.price.findMany({
      where: { tierId: first.id, supersededAt: null },
      select: { amount: true },
    });
    expect(current).toEqual([{ amount: 700 }]);
  });

  it('keeps amounts positive and currencies as codes', async () => {
    const { creatorId } = await opened();
    const { tier: first, tenant } = await tier(creatorId);
    await expect(
      tenant.price.create({
        data: { creatorId, tierId: first.id, amount: 0, currency: 'EUR', interval: 'month' },
      }),
    ).rejects.toThrow();
    await expect(
      tenant.price.create({
        data: { creatorId, tierId: first.id, amount: 500, currency: 'chf', interval: 'month' },
      }),
    ).rejects.toThrow();
    await expect(
      tenant.tipSettings.create({ data: { creatorId, currency: 'CHF', amounts: [] } }),
    ).rejects.toThrow();
    await expect(
      tenant.tipSettings.create({ data: { creatorId, currency: 'CHF', amounts: [300, -1] } }),
    ).rejects.toThrow();
    await tenant.tipSettings.create({
      data: { creatorId, currency: 'CHF', amounts: [300, 500, 1000] },
    });
  });

  it('cannot price the tier of another creator', async () => {
    const { creatorId } = await opened();
    const other = await opened();
    const { tier: foreign } = await tier(other.creatorId);
    await expect(
      ctx.client.price.create({
        data: { creatorId, tierId: foreign.id, amount: 500, currency: 'CHF', interval: 'month' },
      }),
    ).rejects.toThrow();
  });

  it('links the onboarding to its tier only when a tier was chosen', async () => {
    const { creatorId, tenant } = await opened();
    const { tier: first } = await tier(creatorId);
    await expect(
      tenant.creatorOnboarding.update({ where: { creatorId }, data: { tierId: first.id } }),
    ).rejects.toThrow();
    await expect(
      tenant.creatorOnboarding.update({
        where: { creatorId },
        data: { firstOffer: 'tip', tierId: first.id },
      }),
    ).rejects.toThrow();
    // A tier removed for good leaves the choice without its link (section 7).
    await tenant.creatorOnboarding.update({ where: { creatorId }, data: { firstOffer: 'tier' } });
    await tenant.creatorOnboarding.update({
      where: { creatorId },
      data: { firstOffer: 'tier', tierId: first.id },
    });
    await expect(
      tenant.creatorOnboarding.update({ where: { creatorId }, data: { completedAt: new Date() } }),
    ).rejects.toThrow();
    await tenant.creatorOnboarding.update({
      where: { creatorId },
      data: { stepReached: 'done', completedAt: new Date() },
    });
  });

  it('switches an area on or off, never both', async () => {
    const { creatorId } = await opened();
    await expectCheck(
      runSql(
        ctx.url,
        `UPDATE creators SET areas_on = '{shop}', areas_off = '{shop,tips}' WHERE id = $1`,
        [creatorId],
      ),
      'creators_areas_disjoint',
    );
  });
});

describe('creator data of the onboarding', () => {
  it('stays with its creator', async () => {
    const own = await opened();
    const other = await opened();
    const outsider = other.tenant;
    await own.tenant.tier.create({
      data: { creatorId: own.creatorId, name: 'Mitglied', position: 0 },
    });
    await requestConsent(own.creatorId, own.user.id);

    // Naming another creator is refused outright, not answered with nothing.
    for (const lookup of [
      () => outsider.page.findUnique({ where: { creatorId: own.creatorId } }),
      () => outsider.theme.findUnique({ where: { creatorId: own.creatorId } }),
      () => outsider.creatorOnboarding.findUnique({ where: { creatorId: own.creatorId } }),
    ]) {
      await expect(lookup()).rejects.toBeInstanceOf(TenantScopeError);
    }
    expect(await outsider.page.findMany({ select: { creatorId: true } })).toEqual([
      { creatorId: other.creatorId },
    ]);
    expect(await outsider.tier.count()).toBe(0);
    expect(await outsider.guardianConsent.count()).toBe(0);
    await expect(
      outsider.page.update({ where: { creatorId: own.creatorId }, data: { name: 'Gekapert' } }),
    ).rejects.toThrow();
    await expect(
      outsider.tier.create({ data: { creatorId: own.creatorId, name: 'Fremd', position: 1 } }),
    ).rejects.toThrow();
  });
});

describe('measuring the onboarding', () => {
  it('counts per step, remembers skipped offers and the time to the draft', async () => {
    const from = new Date('2031-01-01T00:00:00Z');
    const at = (minutes: number) => new Date(from.getTime() + minutes * 60_000);
    const [a, b, c] = [someUuid(), someUuid(), someUuid()];
    const record = ctx.db.onboarding.recordEvent;
    for (const subject of [a, b, c]) {
      await record({ subject, step: 'name', kind: 'completed', durationMs: null, at: at(1) });
    }
    for (const subject of [a, b]) {
      await record({ subject, step: 'types', kind: 'completed', durationMs: 20_000, at: at(2) });
    }
    // Going back and saving again counts the person once.
    await record({ subject: a, step: 'types', kind: 'completed', durationMs: 5_000, at: at(3) });
    await record({
      subject: a,
      step: 'offer',
      kind: 'offer_skipped',
      durationMs: 9_000,
      at: at(4),
    });
    await record({ subject: a, step: 'done', kind: 'finished', durationMs: 240_000, at: at(5) });
    await record({ subject: b, step: 'done', kind: 'finished', durationMs: 300_000, at: at(6) });
    await record({ subject: b, step: 'done', kind: 'finished', durationMs: 999_000, at: at(7) });
    // Outside the range.
    await record({ subject: c, step: 'done', kind: 'finished', durationMs: 1, at: at(-5) });

    expect(await ctx.db.onboarding.funnel({ from, to: at(60) })).toEqual({
      completed: { name: 3, types: 2 },
      offerSkipped: 1,
      finished: 2,
      medianMsToDraft: 270_000,
    });

    expect(await ctx.db.onboarding.forgetSubject(a)).toBe(5);
    expect(await ctx.db.onboarding.funnel({ from, to: at(60) })).toEqual({
      completed: { name: 2, types: 1 },
      offerSkipped: 0,
      finished: 1,
      medianMsToDraft: 300_000,
    });
    expect(await ctx.db.onboarding.funnel({ from: at(100), to: at(200) })).toEqual({
      completed: {},
      offerSkipped: 0,
      finished: 0,
      medianMsToDraft: null,
    });
  });

  it('finishes only with the last step', async () => {
    await expect(
      ctx.db.onboarding.recordEvent({
        subject: someUuid(),
        step: 'offer',
        kind: 'finished',
        durationMs: 1,
        at: AT,
      }),
    ).rejects.toThrow();
  });
});
