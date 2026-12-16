import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DELETED_PAGE_NAME, deletedEmail, money, paymentJournal, splitPayment } from '@aera/domain';
import { postJournal } from '../src/ledger.js';
import { setPostMedia } from '../src/posts.js';
import { markTransferSent, openPayoutAccount, scheduleTransfer } from '../src/payments.js';
import { payTestMembership } from '../src/testing.js';
import { createCreator, createUser, runSql, someUuid, useDatabase } from './helpers.js';

/**
 * Deleting an account (F-15, F-54): what goes, what stays, and what stops
 * a deletion. The ledger must come out exactly as it went in.
 */

const ctx = useDatabase();

const NOW = new Date('2026-12-12T12:00:00Z');
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const at = (offset: number) => new Date(NOW.getTime() + offset);

let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;
const hash = () => createHash('sha256').update(randomBytes(32)).digest();

/** A creator with a live page, a tier, a post with a file, a product and a collection. */
async function creatorWithContent() {
  const { creator, owner } = await createCreator(ctx.client);
  const tenant = ctx.db.forCreator(creator.id);
  const picture = await tenant.media.create({
    data: {
      creatorId: creator.id,
      uploadedBy: owner.id,
      purpose: 'avatar',
      status: 'ready',
      fileName: 'ich.jpg',
      declaredType: 'image/jpeg',
      contentType: 'image/jpeg',
      byteSize: 1000n,
      width: 400,
      height: 400,
      variants: [{ name: 'original', contentType: 'image/jpeg', byteSize: 1000 }],
      createdAt: at(-2 * DAY),
      uploadExpiresAt: at(-2 * DAY + MINUTE),
      processedAt: at(-DAY),
    },
  });
  await tenant.page.create({
    data: {
      creatorId: creator.id,
      name: 'Mira Vale',
      tagline: 'Lieder aus dem Keller',
      about: 'Ich wohne in Bern.',
      glassText: 'Nur für Mitglieder',
      seoTitle: 'Mira Vale',
      seoDescription: 'Lieder',
      avatarId: picture.id,
      publishedAt: at(-DAY),
    },
  });
  await tenant.faqEntry.create({
    data: { creatorId: creator.id, position: 0, question: 'Wo wohnst du?', answer: 'In Bern.' },
  });
  const tier = await tenant.tier.create({
    data: { creatorId: creator.id, name: 'Unterstützer', position: 0 },
  });
  const post = await tenant.post.create({
    data: {
      creatorId: creator.id,
      title: 'Erste Folge',
      kind: 'audio',
      status: 'published',
      publishedAt: at(-DAY),
    },
  });
  const product = await tenant.product.create({
    data: { creatorId: creator.id, name: 'Notenheft' },
  });
  const collection = await tenant.collection.create({
    data: { creatorId: creator.id, title: 'Alles', position: 0 },
  });
  return { creator, owner, tenant, picture, tier, post, product, collection };
}

async function holds(userId: string, creatorId: string, tierId: string, startsAt: Date) {
  return ctx.client.entitlement.create({
    data: {
      userId,
      creatorId,
      resourceType: 'tier',
      resourceId: tierId,
      sourceType: 'manual',
      startsAt,
    },
  });
}

/** Everything a person signs in with. */
async function signInRecords(user: { id: string; email: string }) {
  await ctx.client.session.create({
    // Started on the test's clock: the database's default would be today's.
    data: {
      userId: user.id,
      tokenHash: hash(),
      method: 'email_link',
      createdAt: at(-MINUTE),
      lastSeenAt: at(-MINUTE),
      expiresAt: at(DAY),
    },
  });
  await ctx.client.passkey.create({
    data: {
      userId: user.id,
      credentialId: randomBytes(16),
      publicKey: randomBytes(32),
      counter: 0n,
      transports: ['internal'],
      deviceType: 'singleDevice',
      backedUp: false,
    },
  });
  await ctx.client.totpFactor.create({ data: { userId: user.id, secret: randomBytes(20) } });
  await ctx.client.oAuthIdentity.create({
    data: { userId: user.id, provider: 'apple', subject: `apple-${unique()}` },
  });
  await ctx.db.accounts.createSignInLink({
    email: user.email,
    locale: 'de-CH',
    tokenHash: hash(),
    browserHash: hash(),
    createdAt: at(-MINUTE),
    expiresAt: at(14 * MINUTE),
  });
}

async function ledgerOf(creatorId: string) {
  const transactions = await ctx.client.ledgerTransaction.findMany({
    where: { creatorId },
    orderBy: { id: 'asc' },
  });
  const entries = await ctx.client.ledgerEntry.findMany({
    where: { creatorId },
    orderBy: { id: 'asc' },
  });
  return { transactions, entries };
}

describe('deleting a fan account (F-15)', () => {
  it('replaces what names the person and removes how they sign in', async () => {
    const fan = await ctx.client.user.create({
      data: {
        email: `ruth-${unique()}@example.test`,
        birthDate: new Date('1990-04-02'),
        measurementConsentVersion: 'v1',
        measurementConsentedAt: at(-DAY),
      },
    });
    await signInRecords(fan);
    const { creator, tier, post } = await creatorWithContent();
    const running = await holds(fan.id, creator.id, tier.id, at(-DAY));
    const later = await holds(fan.id, creator.id, tier.id, at(DAY));
    await ctx.client.notificationPref.create({
      data: { userId: fan.id, creatorId: creator.id, kind: 'new_post', email: false },
    });
    const tenant = ctx.db.forCreator(creator.id);
    const { id: ownerId } = await ctx.client.creatorMember
      .findFirstOrThrow({ where: { creatorId: creator.id }, select: { userId: true } })
      .then((row) => ({ id: row.userId }));
    const audio = await tenant.media.create({
      data: {
        creatorId: creator.id,
        uploadedBy: ownerId,
        purpose: 'audio',
        status: 'ready',
        fileName: 'folge.mp3',
        declaredType: 'audio/mpeg',
        contentType: 'audio/mpeg',
        byteSize: 8192n,
        durationMs: 300_000,
        variants: [{ name: 'original', contentType: 'audio/mpeg', byteSize: 8192 }],
        createdAt: at(-2 * DAY),
        uploadExpiresAt: at(-2 * DAY + MINUTE),
        processedAt: at(-DAY),
      },
    });
    await setPostMedia(tenant, creator.id, post.id, [{ mediaId: audio.id, locked: true }]);
    await ctx.client.playbackPosition.create({
      data: {
        userId: fan.id,
        creatorId: creator.id,
        postId: post.id,
        mediaId: audio.id,
        positionMs: 1000,
      },
    });
    await ctx.client.memberNote.create({
      data: {
        creatorId: creator.id,
        userId: fan.id,
        text: 'Spielt Bratsche.',
        updatedByUserId: ownerId,
      },
    });
    const ready = await ctx.client.dataExport.create({
      data: {
        userId: fan.id,
        locale: 'de-CH',
        status: 'ready',
        requestedAt: at(-3 * MINUTE),
        startedAt: at(-2 * MINUTE),
        finishedAt: at(-MINUTE),
        expiresAt: at(7 * DAY),
        byteSize: 100,
      },
    });

    const result = await ctx.db.deletion.deleteAccount({
      userId: fan.id,
      at: NOW,
      requestId: 'req-1',
    });
    expect(result).toEqual({ status: 'deleted', creatorIds: [] });

    const after = await ctx.client.user.findUniqueOrThrow({ where: { id: fan.id } });
    expect(after).toMatchObject({
      email: deletedEmail(fan.id),
      birthDate: null,
      measurementConsentVersion: null,
      measurementConsentedAt: null,
      platformRole: null,
      anonymizedAt: NOW,
    });
    const where = { userId: fan.id };
    expect(await ctx.client.session.count({ where })).toBe(0);
    expect(await ctx.client.passkey.count({ where })).toBe(0);
    expect(await ctx.client.totpFactor.count({ where })).toBe(0);
    expect(await ctx.client.oAuthIdentity.count({ where })).toBe(0);
    expect(await ctx.client.signInLink.count({ where: { email: fan.email } })).toBe(0);
    expect(await ctx.client.notificationPref.count({ where })).toBe(0);
    expect(await ctx.client.playbackPosition.count({ where })).toBe(0);
    expect(await ctx.client.memberNote.count({ where })).toBe(0);

    // What ran ends now; what had not begun is revoked; the rows stay.
    const ended = await ctx.client.entitlement.findUniqueOrThrow({ where: { id: running.id } });
    expect(ended).toMatchObject({ endsAt: NOW, revokedAt: null });
    const revoked = await ctx.client.entitlement.findUniqueOrThrow({ where: { id: later.id } });
    expect(revoked).toMatchObject({ endsAt: null, revokedAt: NOW });

    // The finished export expires at once; the cron job removes the file.
    const expired = await ctx.client.dataExport.findUniqueOrThrow({ where: { id: ready.id } });
    expect(expired.expiresAt).toEqual(NOW);
    expect(await ctx.db.exports.due(NOW, 10)).toContainEqual({ id: ready.id, userId: fan.id });

    // The audit log keeps the deletion, without the address.
    const audit = await ctx.client.auditLog.findFirstOrThrow({
      where: { action: 'account.deleted', targetId: fan.id },
    });
    expect(audit).toMatchObject({ requestId: 'req-1' });
    expect(JSON.stringify(audit)).not.toContain(fan.email);
  });

  it('leaves the account out of e-mails and refuses every way in', async () => {
    const fan = await createUser(ctx.client);
    const token = hash();
    await ctx.client.session.create({
      data: {
        userId: fan.id,
        tokenHash: token,
        method: 'email_link',
        createdAt: at(-MINUTE),
        lastSeenAt: at(-MINUTE),
        expiresAt: at(DAY),
      },
    });
    expect(await ctx.db.accounts.findActiveSession(token, NOW, DAY)).not.toBeNull();

    await ctx.db.deletion.deleteAccount({ userId: fan.id, at: NOW });

    expect(await ctx.db.accounts.findActiveSession(token, NOW, DAY)).toBeNull();
    expect(await ctx.db.mail.addressesOf([fan.id])).toEqual([]);
    expect(await ctx.db.accounts.findUserByEmail(fan.email)).toBeNull();

    // Even the placeholder does not sign in.
    const link = hash();
    const browser = hash();
    await ctx.db.accounts.createSignInLink({
      email: deletedEmail(fan.id),
      locale: 'de-CH',
      tokenHash: link,
      browserHash: browser,
      createdAt: NOW,
      expiresAt: at(15 * MINUTE),
    });
    const signIn = await ctx.db.accounts.signInWithLink({
      tokenHash: link,
      browserHash: browser,
      now: at(MINUTE),
      session: { tokenHash: hash(), userAgent: null, expiresAt: at(DAY) },
    });
    expect(signIn.status).toBe('account_locked');

    // The old address is free: signing in with it opens a new, empty account.
    const fresh = hash();
    await ctx.db.accounts.createSignInLink({
      email: fan.email,
      locale: 'de-CH',
      tokenHash: fresh,
      browserHash: browser,
      createdAt: NOW,
      expiresAt: at(15 * MINUTE),
    });
    const again = await ctx.db.accounts.signInWithLink({
      tokenHash: fresh,
      browserHash: browser,
      now: at(MINUTE),
      session: { tokenHash: hash(), userAgent: null, expiresAt: at(DAY) },
    });
    expect(again).toMatchObject({ status: 'signed_in', created: true });
    if (again.status === 'signed_in') expect(again.user.id).not.toBe(fan.id);
  });

  it('is named by no one: not in a team’s member list, not by a notice of the moderation', async () => {
    const { creator, tier } = await creatorWithContent();
    const fan = await createUser(ctx.client);
    const other = await createUser(ctx.client);
    await holds(fan.id, creator.id, tier.id, at(-DAY));
    await holds(other.id, creator.id, tier.id, at(-2 * DAY));
    const filter = {
      creatorId: creator.id,
      now: NOW,
      segment: { kind: 'all' } as const,
      newSince: at(-7 * DAY),
    };

    await ctx.db.deletion.deleteAccount({ userId: fan.id, at: NOW });

    const listed = await ctx.db.members.list({ ...filter, search: '', after: null, limit: 10 });
    expect(listed.map((member) => [member.userId, member.email])).toEqual([
      [fan.id, null],
      [other.id, other.email],
    ]);
    expect((await ctx.db.members.one(creator.id, fan.id, NOW))?.email).toBeNull();
    // The placeholder is never found: not by its domain, not by the id,
    // and the old address names no one any more.
    for (const search of ['deleted', fan.id.slice(0, 8), fan.email]) {
      expect(await ctx.db.members.count({ ...filter, search })).toEqual({ total: 2, matching: 0 });
    }
    expect(await ctx.db.members.count({ ...filter, search: '' })).toEqual({
      total: 2,
      matching: 2,
    });
    // Ended at once, but still in the list as having held a tier.
    expect(listed[0]?.active).toBe(false);

    expect(await ctx.db.moderation.noticeOf({ type: 'user', id: fan.id })).toBeNull();
    expect(await ctx.db.moderation.noticeOf({ type: 'user', id: other.id })).toMatchObject({
      email: other.email,
    });
  });

  it('happens once: a second or parallel deletion finds nothing', async () => {
    const fan = await createUser(ctx.client);
    const results = await Promise.all([
      ctx.db.deletion.deleteAccount({ userId: fan.id, at: NOW }),
      ctx.db.deletion.deleteAccount({ userId: fan.id, at: NOW }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual(['deleted', 'not_found']);
    expect(await ctx.db.deletion.deleteAccount({ userId: fan.id, at: at(DAY) })).toEqual({
      status: 'not_found',
    });
    expect(await ctx.db.deletion.blockersOf(fan.id)).toBeNull();
    expect(
      await ctx.client.auditLog.count({ where: { action: 'account.deleted', targetId: fan.id } }),
    ).toBe(1);
  });

  it('knows no account behind an unknown or broken id', async () => {
    expect(await ctx.db.deletion.deleteAccount({ userId: someUuid(), at: NOW })).toEqual({
      status: 'not_found',
    });
    expect(await ctx.db.deletion.deleteAccount({ userId: 'kaputt', at: NOW })).toEqual({
      status: 'not_found',
    });
    expect(await ctx.db.deletion.blockersOf(someUuid())).toBeNull();
    expect(await ctx.db.deletion.blockersOf('kaputt')).toBeNull();
  });

  it('takes the staff role along', async () => {
    const staff = await ctx.client.user.create({
      data: { email: `staff-${unique()}@example.test`, platformRole: 'moderator' },
    });
    await ctx.db.deletion.deleteAccount({ userId: staff.id, at: NOW });
    const after = await ctx.client.user.findUniqueOrThrow({ where: { id: staff.id } });
    expect(after.platformRole).toBeNull();
  });
});

describe('deleting a creator account (F-15)', () => {
  it('takes the page offline, clears its profile and puts the content in the trash', async () => {
    const { creator, owner, picture, tier, post, product, collection } = await creatorWithContent();
    const other = await creatorWithContent();
    const fan = await createUser(ctx.client);
    await ctx.client.memberNote.create({
      data: {
        creatorId: creator.id,
        userId: fan.id,
        text: 'Kommt aus Thun.',
        updatedByUserId: owner.id,
      },
    });

    const result = await ctx.db.deletion.deleteAccount({ userId: owner.id, at: NOW });
    expect(result).toEqual({ status: 'deleted', creatorIds: [creator.id] });

    const page = await ctx.client.page.findUniqueOrThrow({ where: { creatorId: creator.id } });
    expect(page).toMatchObject({
      name: DELETED_PAGE_NAME,
      tagline: '',
      about: '',
      glassText: '',
      seoTitle: '',
      seoDescription: '',
      avatarId: null,
      coverId: null,
      logoId: null,
      publishedAt: null,
    });
    // F-05: the FAQ goes with «Über mich».
    expect(await ctx.client.faqEntry.count({ where: { creatorId: creator.id } })).toBe(0);
    for (const [model, id] of [
      [ctx.client.media, picture.id],
      [ctx.client.tier, tier.id],
      [ctx.client.post, post.id],
      [ctx.client.product, product.id],
      [ctx.client.collection, collection.id],
    ] as const) {
      const row = await (model as typeof ctx.client.post).findUniqueOrThrow({ where: { id } });
      expect(row.deletedAt).toEqual(NOW);
    }
    // The team's notes about its fans go with it.
    expect(await ctx.client.memberNote.count({ where: { creatorId: creator.id } })).toBe(0);
    // The creator row and its address stay (F-54 point 3).
    expect(await ctx.client.creator.findUnique({ where: { id: creator.id } })).toMatchObject({
      slug: creator.slug,
    });
    expect(
      await ctx.client.auditLog.count({
        where: { action: 'page.unpublished', creatorId: creator.id },
      }),
    ).toBe(1);

    // Nothing of another creator changes.
    const untouched = await ctx.client.page.findUniqueOrThrow({
      where: { creatorId: other.creator.id },
    });
    expect(untouched).toMatchObject({ name: 'Mira Vale', avatarId: other.picture.id });
    expect(untouched.publishedAt).not.toBeNull();
    expect(await ctx.client.post.findUniqueOrThrow({ where: { id: other.post.id } })).toMatchObject(
      { deletedAt: null },
    );
  });

  it('leaves the ledger exactly as it was', async () => {
    const { creator, owner } = await creatorWithContent();
    for (const key of ['payment-1', 'payment-2']) {
      await postJournal(
        ctx.db,
        paymentJournal({
          creatorId: creator.id,
          idempotencyKey: `${key}-${unique()}`,
          occurredAt: at(-DAY),
          split: splitPayment({
            gross: money(1000, 'CHF'),
            tax: money(0, 'CHF'),
            paymentFee: money(60, 'CHF'),
            platformFee: money(50, 'CHF'),
          }),
        }),
      );
    }
    const before = await ledgerOf(creator.id);
    expect(before.entries.length).toBeGreaterThan(0);

    expect(await ctx.db.deletion.deleteAccount({ userId: owner.id, at: NOW })).toMatchObject({
      status: 'deleted',
    });

    expect(await ledgerOf(creator.id)).toEqual(before);
  });

  it('stops an open consent link and keeps a given consent', async () => {
    const { creator, owner } = await createCreator(ctx.client);
    const given = await ctx.client.guardianConsent.create({
      data: {
        creatorId: creator.id,
        userId: owner.id,
        guardianName: 'Eva Muster',
        guardianEmail: `eva-${unique()}@example.test`,
        tokenHash: hash(),
        status: 'given',
        textVersion: 'v1',
        givenAt: at(-DAY),
        replacedAt: at(-MINUTE),
      },
    });
    const open = await ctx.client.guardianConsent.create({
      data: {
        creatorId: creator.id,
        userId: owner.id,
        guardianName: 'Max Muster',
        guardianEmail: `max-${unique()}@example.test`,
        tokenHash: hash(),
      },
    });

    await ctx.db.deletion.deleteAccount({ userId: owner.id, at: NOW });

    expect(
      await ctx.client.guardianConsent.findUniqueOrThrow({ where: { id: open.id } }),
    ).toMatchObject({
      status: 'requested',
      replacedAt: NOW,
    });
    expect(await ctx.client.guardianConsent.findUniqueOrThrow({ where: { id: given.id } })).toEqual(
      given,
    );
  });
});

describe('what stops a deletion (F-54)', () => {
  async function withPayoutAccount() {
    const { creator, owner } = await creatorWithContent();
    const { account } = await openPayoutAccount(ctx.db.forCreator(creator.id), {
      providerAccountId: `acct_${unique()}`,
      holder: 'creator',
      guardianConsentId: null,
      country: 'CH',
      candidate: false,
      state: {
        transfers: 'active',
        payouts: 'active',
        actionNeeded: false,
        deadline: null,
        reasons: [],
        closed: false,
      },
      at: at(-DAY),
    });
    return { creator, owner, account };
  }

  async function shareTransfer(creatorId: string) {
    const posted = await postJournal(
      ctx.db,
      paymentJournal({
        creatorId,
        idempotencyKey: `payment-${unique()}`,
        occurredAt: at(-DAY),
        split: splitPayment({
          gross: money(1000, 'CHF'),
          tax: money(0, 'CHF'),
          paymentFee: money(60, 'CHF'),
          platformFee: money(50, 'CHF'),
        }),
      }),
    );
    const { transfer } = await scheduleTransfer(ctx.db, {
      creatorId,
      paymentId: posted.journal.id,
      sourceChargeId: null,
      dueAt: at(DAY),
    });
    return transfer;
  }

  it('refuses while money is on its way to the page, and changes nothing', async () => {
    const { creator, owner, account } = await withPayoutAccount();
    // An account alone stops nothing: Stripe is asked what it holds (point 1).
    expect(await ctx.db.deletion.blockersOf(owner.id)).toEqual([]);
    expect(await ctx.db.deletion.openPayoutAccountsOf(owner.id)).toEqual([
      {
        creatorId: creator.id,
        accountId: account.id,
        providerAccountId: account.providerAccountId,
      },
    ]);

    const transfer = await shareTransfer(creator.id);
    expect(await ctx.db.deletion.blockersOf(owner.id)).toEqual(['payout_pending']);
    expect(await ctx.db.deletion.deleteAccount({ userId: owner.id, at: NOW })).toEqual({
      status: 'refused',
      blockers: ['payout_pending'],
    });
    const user = await ctx.client.user.findUniqueOrThrow({ where: { id: owner.id } });
    expect(user).toMatchObject({ email: owner.email, anonymizedAt: null });
    const page = await ctx.client.page.findUniqueOrThrow({ where: { creatorId: creator.id } });
    expect(page.name).toBe('Mira Vale');

    // Sent to Stripe, it is no longer Aera's to send: Stripe is asked about the rest.
    await ctx.client.transfer.update({
      where: { id: transfer.id },
      data: { sendAmount: transfer.amount },
    });
    await markTransferSent(ctx.db, {
      creatorId: creator.id,
      transferId: transfer.id,
      payoutAccountId: account.id,
      providerTransferId: `tr_${unique()}`,
      at: NOW,
    });
    expect(await ctx.db.deletion.blockersOf(owner.id)).toEqual([]);

    // A transfer that failed for good is money Aera still owes.
    const failed = await shareTransfer(creator.id);
    await ctx.client.transfer.update({
      where: { id: failed.id },
      data: { sendAmount: failed.amount, status: 'failed', lastError: 'test' },
    });
    expect(await ctx.db.deletion.blockersOf(owner.id)).toEqual(['payout_pending']);
  });

  it('leaves the payout account to be closed at Stripe, and forgets a closed one', async () => {
    const { creator, owner, account } = await withPayoutAccount();
    const other = await withPayoutAccount();
    const before = await ctx.db.deletion.leftovers(10_000);
    expect(before.accounts.map((row) => row.accountId)).not.toContain(account.id);

    await ctx.db.deletion.deleteAccount({ userId: owner.id, at: NOW });

    const after = await ctx.db.deletion.leftovers(10_000);
    expect(after.accounts).toContainEqual({
      creatorId: creator.id,
      accountId: account.id,
      providerAccountId: account.providerAccountId,
    });
    expect(after.accounts.map((row) => row.accountId)).not.toContain(other.account.id);
    expect(await ctx.db.deletion.openPayoutAccountsOf(owner.id)).toHaveLength(1);

    await ctx.client.payoutAccount.update({ where: { id: account.id }, data: { closedAt: NOW } });
    const closed = await ctx.db.deletion.leftovers(10_000);
    expect(closed.accounts.map((row) => row.accountId)).not.toContain(account.id);
    expect(await ctx.db.deletion.openPayoutAccountsOf(owner.id)).toEqual([]);
    expect(await ctx.db.deletion.openPayoutAccountsOf('kein-konto')).toEqual([]);
  });

  it('stops an open link for the guardian’s payout setup (F-53)', async () => {
    const { creator, owner } = await creatorWithContent();
    const consent = await ctx.client.guardianConsent.create({
      data: {
        creatorId: creator.id,
        userId: owner.id,
        guardianName: 'Max Muster',
        guardianEmail: `max-${unique()}@example.test`,
        tokenHash: hash(),
        status: 'given',
        textVersion: 'v1',
        givenAt: at(-DAY),
      },
    });
    const link = await ctx.client.payoutSetupLink.create({
      data: {
        creatorId: creator.id,
        consentId: consent.id,
        tokenHash: hash(),
        createdAt: at(-MINUTE),
        expiresAt: at(DAY),
      },
    });

    await ctx.db.deletion.deleteAccount({ userId: owner.id, at: NOW });

    expect(
      await ctx.client.payoutSetupLink.findUniqueOrThrow({ where: { id: link.id } }),
    ).toMatchObject({ replacedAt: NOW });
  });

  it('lets the person’s running membership go and leaves its end at Stripe to the worker', async () => {
    const { creator } = await createCreator(ctx.client);
    const tenant = ctx.db.forCreator(creator.id);
    const fan = await createUser(ctx.client);
    const tier = await tenant.tier.create({
      data: { creatorId: creator.id, name: 'Basis', position: 0 },
    });
    const price = await tenant.price.create({
      data: {
        creatorId: creator.id,
        tierId: tier.id,
        amount: 500,
        currency: 'CHF',
        interval: 'month',
      },
    });
    const { membership } = await payTestMembership(
      tenant,
      { tierId: tier.id, priceId: price.id, userId: fan.id },
      at(-DAY),
    );
    // Running memberships of one's own stop nothing any more (point 2).
    expect(await ctx.db.deletion.blockersOf(fan.id)).toEqual([]);
    expect(await ctx.db.deletion.runningMembershipsOf(fan.id)).toBe(1);
    expect(await ctx.db.deletion.runningMembershipsOf(someUuid())).toBe(0);
    expect(await ctx.db.deletion.runningMembershipsOf('kein-konto')).toBe(0);
    const before = await ctx.db.deletion.leftovers(10_000);
    expect(before.memberships.map((row) => row.subscriptionId)).not.toContain(membership.id);

    expect(await ctx.db.deletion.deleteAccount({ userId: fan.id, at: NOW })).toMatchObject({
      status: 'deleted',
    });
    const entitlement = await tenant.entitlement.findFirstOrThrow({
      where: { userId: fan.id, sourceType: 'subscription' },
    });
    expect(entitlement.endsAt).toEqual(NOW);
    // Until the worker ended it at Stripe, it still renews there.
    expect(await ctx.db.deletion.runningMembershipsOf(fan.id)).toBe(1);
    const after = await ctx.db.deletion.leftovers(10_000);
    expect(after.memberships).toContainEqual({
      creatorId: creator.id,
      subscriptionId: membership.id,
    });

    await tenant.subscription.update({
      where: { id: membership.id },
      data: { status: 'canceled', endedAt: NOW },
    });
    expect(await ctx.db.deletion.runningMembershipsOf(fan.id)).toBe(0);
    const ended = await ctx.db.deletion.leftovers(10_000);
    expect(ended.memberships.map((row) => row.subscriptionId)).not.toContain(membership.id);
  });

  it('refuses while an export is still being written', async () => {
    const fan = await createUser(ctx.client);
    expect(await ctx.db.deletion.blockersOf(fan.id)).toEqual([]);
    await ctx.client.dataExport.create({ data: { userId: fan.id, locale: 'en' } });
    expect(await ctx.db.deletion.blockersOf(fan.id)).toEqual(['export_running']);
    expect(await ctx.db.deletion.deleteAccount({ userId: fan.id, at: NOW })).toEqual({
      status: 'refused',
      blockers: ['export_running'],
    });
  });
});

describe('the database keeps a deletion final', () => {
  it('never clears the deletion or changes the placeholder', async () => {
    const fan = await createUser(ctx.client);
    await ctx.db.deletion.deleteAccount({ userId: fan.id, at: NOW });
    await expect(
      runSql(ctx.url, 'UPDATE users SET anonymized_at = NULL, email = $2 WHERE id = $1', [
        fan.id,
        fan.email,
      ]),
    ).rejects.toThrow(/stays deleted/);
    await expect(
      runSql(ctx.url, 'UPDATE users SET birth_date = $2 WHERE id = $1', [fan.id, '1990-01-01']),
    ).rejects.toThrow(/users_anonymized_blank/);
  });

  it('keeps the placeholder form for deleted accounts', async () => {
    await expect(
      runSql(ctx.url, 'INSERT INTO users (id, email, updated_at) VALUES ($1, $2, now())', [
        someUuid(),
        `${someUuid()}@deleted.invalid`,
      ]),
    ).rejects.toThrow(/users_placeholder_reserved/);
  });
});
