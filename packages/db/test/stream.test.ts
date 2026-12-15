import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { defaultStreamAlertSettings, type StreamAlertSettings } from '@aera/domain';
import { DbRuleViolation } from '../src/errors.js';
import {
  purgeStreamAlerts,
  raiseStreamAlert,
  raiseTestStreamAlert,
  renewStreamAlertLink,
  saveStreamAlertSettings,
  shownStreamAlerts,
  StreamAlertError,
  streamAlertSettingsOf,
  streamAlertsAfter,
  type StreamAlertMediaLimits,
} from '../src/stream.js';
import { payTestMembership, payTestOrder } from '../src/testing.js';
import type { TenantDb } from '../src/tenant.js';
import { createCreator, createUser, runSql, useDatabase } from './helpers.js';

/**
 * Stream alerts (section 25, F-74): settings with start values, picture and
 * sound, the link of the browser source, one alert per booked payment of its
 * kind, tests, the replay, what a source shows, the clean-up and the rules
 * the database keeps.
 */

const ctx = useDatabase();

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const at = new Date('2026-12-13T09:00:00.000Z');
const later = (ms: number) => new Date(at.getTime() + ms);
let sequence = 0;
const unique = () => `${(sequence++).toString(36)}_${Date.now().toString(36)}`;
const sql = (text: string, values: unknown[] = []) => runSql(ctx.url, text, values);
const tokenHash = () => createHash('sha256').update(randomBytes(32)).digest();

const limits: StreamAlertMediaLimits = {
  imageMaxBytes: 2_097_152,
  soundMaxBytes: 1_048_576,
  soundMaxSeconds: 10,
};

/** A creator with a tier «Basis» at CHF 5.00 a month, a post and a product for sale. */
async function studio() {
  const { creator, owner } = await createCreator(ctx.client);
  const tenant = ctx.db.forCreator(creator.id);
  const fan = await createUser(ctx.client);
  const tier = await tenant.tier.create({
    data: { creatorId: creator.id, name: 'Basis', position: 0 },
  });
  const monthly = await tenant.price.create({
    data: {
      creatorId: creator.id,
      tierId: tier.id,
      amount: 500,
      currency: 'CHF',
      interval: 'month',
    },
  });
  const post = await tenant.post.create({ data: { creatorId: creator.id, title: 'Demo' } });
  const postPrice = await tenant.price.create({
    data: { creatorId: creator.id, postId: post.id, amount: 400, currency: 'CHF' },
  });
  const product = await tenant.product.create({
    data: { creatorId: creator.id, name: 'Sample-Paket' },
  });
  const productPrice = await tenant.price.create({
    data: { creatorId: creator.id, productId: product.id, amount: 1500, currency: 'CHF' },
  });
  return { creator, owner, tenant, fan, tier, monthly, post, postPrice, product, productPrice };
}

type Studio = Awaited<ReturnType<typeof studio>>;

async function tip(s: Studio, amount = 500, tipMessage: string | null = 'Danke für den Stream!') {
  const order = await payTestOrder(s.tenant, {
    kind: 'tip',
    amount,
    currency: 'CHF',
    buyer: { kind: 'user', userId: s.fan.id },
    locale: 'de-CH',
    tipMessage,
  });
  if (order.paymentId === null) throw new Error('A paid order has its payment');
  return order.paymentId;
}

async function buyPost(s: Studio) {
  const order = await payTestOrder(s.tenant, {
    kind: 'post',
    postId: s.post.id,
    priceId: s.postPrice.id,
    amount: 400,
    currency: 'CHF',
    buyer: { kind: 'user', userId: s.fan.id },
    locale: 'de-CH',
  });
  if (order.paymentId === null) throw new Error('A paid order has its payment');
  return order.paymentId;
}

async function buyProduct(s: Studio) {
  const order = await payTestOrder(s.tenant, {
    kind: 'product',
    productId: s.product.id,
    priceId: s.productPrice.id,
    amount: 1500,
    currency: 'CHF',
    buyer: { kind: 'user', userId: s.fan.id },
    locale: 'en',
  });
  if (order.paymentId === null) throw new Error('A paid order has its payment');
  return order.paymentId;
}

async function join(s: Studio) {
  const member = await createUser(ctx.client);
  const { payment } = await payTestMembership(s.tenant, {
    tierId: s.tier.id,
    priceId: s.monthly.id,
    userId: member.id,
  });
  return payment.paymentId;
}

async function media(
  tenant: TenantDb,
  uploadedBy: string,
  input: {
    purpose: 'image' | 'audio' | 'avatar';
    status?: 'ready' | 'processing';
    byteSize?: bigint;
    durationMs?: number;
  },
) {
  const status = input.status ?? 'ready';
  const isAudio = input.purpose === 'audio';
  const contentType = isAudio ? 'audio/mpeg' : 'image/png';
  const byteSize = input.byteSize ?? 50_000n;
  return tenant.media.create({
    data: {
      creatorId: tenant.creatorId,
      uploadedBy,
      purpose: input.purpose,
      status,
      fileName: `${input.purpose}-${unique()}.${isAudio ? 'mp3' : 'png'}`,
      declaredType: contentType,
      contentType,
      byteSize,
      ...(isAudio ? { durationMs: input.durationMs ?? 3000 } : { width: 400, height: 400 }),
      variants:
        status === 'ready' ? [{ name: 'original', contentType, byteSize: Number(byteSize) }] : [],
      createdAt: later(-2 * HOUR),
      uploadExpiresAt: later(-HOUR),
      processedAt: status === 'ready' ? later(-HOUR) : null,
    },
  });
}

function settings(overrides: Partial<StreamAlertSettings> = {}): StreamAlertSettings {
  return { ...defaultStreamAlertSettings('CHF'), ...overrides };
}

describe('the settings', () => {
  it('starts with the template’s values in the main currency until saved', async () => {
    const s = await studio();
    const view = await streamAlertSettingsOf(s.tenant, 'EUR');
    expect(view).toEqual({
      settings: defaultStreamAlertSettings('EUR'),
      saved: false,
      linkIssuedAt: null,
    });
    expect(view.settings).toMatchObject({
      member: true,
      tip: true,
      purchase: false,
      minTip: 300,
      seconds: 6,
      position: 'middle',
    });
  });

  it('saves what the creator chose and reads it back', async () => {
    const s = await studio();
    const wanted = settings({
      purchase: true,
      minTip: 1000,
      seconds: 10,
      showMessage: false,
      paper: '#101820',
      ink: '#fefefe',
      accent: '#ffb000',
      position: 'top',
      volume: 40,
    });
    const saved = await saveStreamAlertSettings(s.tenant, wanted, limits);
    expect(saved).toEqual({ settings: wanted, saved: true, linkIssuedAt: null });
    expect(await streamAlertSettingsOf(s.tenant, 'CHF')).toEqual(saved);

    const again = await saveStreamAlertSettings(s.tenant, settings({ tip: false }), limits);
    expect(again.settings.tip).toBe(false);
    expect(again.settings.purchase).toBe(false);
  });

  it('keeps the database’s ranges for durations, colours, volume and the minimum', async () => {
    const s = await studio();
    for (const bad of [
      settings({ seconds: 5 as 4 }),
      settings({ paper: '#FBF7EF' }),
      settings({ accent: 'red' }),
      settings({ volume: 101 }),
      settings({ minTip: 0 }),
      settings({ minTipCurrency: 'chf' }),
    ]) {
      await expect(saveStreamAlertSettings(s.tenant, bad, limits)).rejects.toThrow();
    }
    expect((await streamAlertSettingsOf(s.tenant, 'CHF')).saved).toBe(false);
  });

  it('takes a ready picture and a ready short sound of the page within the limits', async () => {
    const s = await studio();
    const image = await media(s.tenant, s.owner.id, { purpose: 'image' });
    const sound = await media(s.tenant, s.owner.id, { purpose: 'audio', durationMs: 10_000 });
    const view = await saveStreamAlertSettings(
      s.tenant,
      settings({ imageMediaId: image.id, soundMediaId: sound.id }),
      limits,
    );
    expect(view.settings.imageMediaId).toBe(image.id);
    expect(view.settings.soundMediaId).toBe(sound.id);
  });

  it('refuses a picture that is not a ready picture of the page or too large', async () => {
    const s = await studio();
    const other = await studio();
    const cases = [
      await media(s.tenant, s.owner.id, { purpose: 'avatar' }),
      await media(s.tenant, s.owner.id, { purpose: 'audio' }),
      await media(s.tenant, s.owner.id, { purpose: 'image', status: 'processing' }),
      await media(s.tenant, s.owner.id, { purpose: 'image', byteSize: 2_097_153n }),
      await media(other.tenant, other.owner.id, { purpose: 'image' }),
    ];
    for (const image of cases) {
      const error = await saveStreamAlertSettings(
        s.tenant,
        settings({ imageMediaId: image.id }),
        limits,
      ).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(StreamAlertError);
      expect((error as StreamAlertError).code).toBe('image_invalid');
    }
    const trashed = await media(s.tenant, s.owner.id, { purpose: 'image' });
    await s.tenant.media.update({ where: { id: trashed.id }, data: { deletedAt: at } });
    await expect(
      saveStreamAlertSettings(s.tenant, settings({ imageMediaId: trashed.id }), limits),
    ).rejects.toMatchObject({ code: 'image_invalid' });
  });

  it('refuses a sound that is not ready audio, too large or too long', async () => {
    const s = await studio();
    const cases = [
      await media(s.tenant, s.owner.id, { purpose: 'image' }),
      await media(s.tenant, s.owner.id, { purpose: 'audio', status: 'processing' }),
      await media(s.tenant, s.owner.id, { purpose: 'audio', byteSize: 1_048_577n }),
      await media(s.tenant, s.owner.id, { purpose: 'audio', durationMs: 10_001 }),
    ];
    for (const sound of cases) {
      await expect(
        saveStreamAlertSettings(s.tenant, settings({ soundMediaId: sound.id }), limits),
      ).rejects.toMatchObject({ name: 'StreamAlertError', code: 'sound_invalid' });
    }
  });

  it('does not check a picture or sound in use again when the limits drop', async () => {
    const s = await studio();
    const sound = await media(s.tenant, s.owner.id, { purpose: 'audio', durationMs: 8000 });
    await saveStreamAlertSettings(s.tenant, settings({ soundMediaId: sound.id }), limits);
    const lower = { ...limits, soundMaxSeconds: 5 };
    const view = await saveStreamAlertSettings(
      s.tenant,
      settings({ soundMediaId: sound.id, volume: 20 }),
      lower,
    );
    expect(view.settings).toMatchObject({ soundMediaId: sound.id, volume: 20 });
  });

  it('shows no picture or sound that went to the trash, and forgets one deleted for good', async () => {
    const s = await studio();
    const image = await media(s.tenant, s.owner.id, { purpose: 'image' });
    const sound = await media(s.tenant, s.owner.id, { purpose: 'audio' });
    await saveStreamAlertSettings(
      s.tenant,
      settings({ imageMediaId: image.id, soundMediaId: sound.id }),
      limits,
    );
    await s.tenant.media.update({ where: { id: image.id }, data: { deletedAt: at } });
    const view = await streamAlertSettingsOf(s.tenant, 'CHF');
    expect(view.settings.imageMediaId).toBeNull();
    expect(view.settings.soundMediaId).toBe(sound.id);

    await sql('DELETE FROM media WHERE id = $1', [sound.id]);
    const row = await sql(
      'SELECT sound_media_id, image_media_id FROM stream_alert_settings WHERE creator_id = $1',
      [s.creator.id],
    );
    expect(row.rows[0]).toEqual({ sound_media_id: null, image_media_id: image.id });
  });

  it('refuses a picture or sound of the wrong kind in the database too', async () => {
    const s = await studio();
    const avatar = await media(s.tenant, s.owner.id, { purpose: 'avatar' });
    const image = await media(s.tenant, s.owner.id, { purpose: 'image' });
    await expect(
      sql(
        `INSERT INTO stream_alert_settings (creator_id, min_tip, min_tip_currency, paper, ink, image_media_id, updated_at)
           VALUES ($1, 300, 'CHF', '#fbf7ef', '#242333', $2, now())`,
        [s.creator.id, avatar.id],
      ),
    ).rejects.toMatchObject({ code: 'AE028' });
    await expect(
      sql(
        `INSERT INTO stream_alert_settings (creator_id, min_tip, min_tip_currency, paper, ink, sound_media_id, updated_at)
           VALUES ($1, 300, 'CHF', '#fbf7ef', '#242333', $2, now())`,
        [s.creator.id, image.id],
      ),
    ).rejects.toMatchObject({ code: 'AE028' });
  });
});

describe('the link of the browser source', () => {
  it('saves the start values with the first link and finds the page by its token', async () => {
    const s = await studio();
    const hash = tokenHash();
    const { issuedAt } = await renewStreamAlertLink(s.tenant, {
      tokenHash: hash,
      at,
      mainCurrency: 'CHF',
    });
    expect(issuedAt).toEqual(at);
    const view = await streamAlertSettingsOf(s.tenant, 'CHF');
    expect(view).toEqual({ settings: settings(), saved: true, linkIssuedAt: at });
    expect(await ctx.db.streamAlerts.sourceByToken(hash)).toEqual({
      creatorId: s.creator.id,
      issuedAt: at,
    });
  });

  it('ends the old link at once when a new one is made, and keeps the settings', async () => {
    const s = await studio();
    await saveStreamAlertSettings(s.tenant, settings({ seconds: 4 }), limits);
    const first = tokenHash();
    const second = tokenHash();
    await renewStreamAlertLink(s.tenant, { tokenHash: first, at, mainCurrency: 'CHF' });
    await renewStreamAlertLink(s.tenant, {
      tokenHash: second,
      at: later(MINUTE),
      mainCurrency: 'CHF',
    });
    expect(await ctx.db.streamAlerts.sourceByToken(first)).toBeNull();
    expect(await ctx.db.streamAlerts.sourceByToken(second)).toEqual({
      creatorId: s.creator.id,
      issuedAt: later(MINUTE),
    });
    expect((await streamAlertSettingsOf(s.tenant, 'CHF')).settings.seconds).toBe(4);
  });

  it('finds nothing for an unknown token or one of the wrong length', async () => {
    expect(await ctx.db.streamAlerts.sourceByToken(tokenHash())).toBeNull();
    expect(await ctx.db.streamAlerts.sourceByToken(new Uint8Array(16))).toBeNull();
    const s = await studio();
    await expect(
      renewStreamAlertLink(s.tenant, { tokenHash: new Uint8Array(16), at, mainCurrency: 'CHF' }),
    ).rejects.toThrow(RangeError);
  });

  it('keeps a token and its moment together in the database', async () => {
    const s = await studio();
    await expect(
      sql(
        `INSERT INTO stream_alert_settings (creator_id, min_tip, min_tip_currency, paper, ink, token_hash, updated_at)
           VALUES ($1, 300, 'CHF', '#fbf7ef', '#242333', $2, now())`,
        [s.creator.id, tokenHash()],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      sql(
        `INSERT INTO stream_alert_settings (creator_id, min_tip, min_tip_currency, paper, ink, token_hash, token_issued_at, updated_at)
           VALUES ($1, 300, 'CHF', '#fbf7ef', '#242333', $2, now(), now())`,
        [s.creator.id, randomBytes(16)],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });
});

describe('alerts', () => {
  it('raises one alert per booked payment, of its kind', async () => {
    const s = await studio();
    const tipPayment = await tip(s);
    const first = await raiseStreamAlert(s.tenant, { kind: 'tip', paymentId: tipPayment, at });
    expect(first.created).toBe(true);
    expect(first.alert).toMatchObject({ kind: 'tip', test: false, paymentId: tipPayment });
    expect(first.alert.createdAt).toEqual(at);

    const again = await raiseStreamAlert(s.tenant, {
      kind: 'tip',
      paymentId: tipPayment,
      at: later(MINUTE),
    });
    expect(again).toEqual({ alert: first.alert, created: false });

    const member = await raiseStreamAlert(s.tenant, {
      kind: 'member',
      paymentId: await join(s),
      at,
    });
    const post = await raiseStreamAlert(s.tenant, {
      kind: 'purchase',
      paymentId: await buyPost(s),
      at,
    });
    const product = await raiseStreamAlert(s.tenant, {
      kind: 'purchase',
      paymentId: await buyProduct(s),
      at,
    });
    expect([member.created, post.created, product.created]).toEqual([true, true, true]);
    expect(await s.tenant.streamAlert.count()).toBe(4);
  });

  it('refuses an alert whose payment is of another kind', async () => {
    const s = await studio();
    const postPayment = await buyPost(s);
    const tipPayment = await tip(s);
    for (const wrong of [
      { kind: 'tip' as const, paymentId: postPayment },
      { kind: 'member' as const, paymentId: tipPayment },
      { kind: 'purchase' as const, paymentId: tipPayment },
    ]) {
      const error = await raiseStreamAlert(s.tenant, { ...wrong, at }).catch(
        (caught: unknown) => caught,
      );
      expect(error).toBeInstanceOf(DbRuleViolation);
      expect((error as DbRuleViolation).rule).toBe('streamAlertChange');
    }
  });

  it('refuses an alert for a payment of another page', async () => {
    const s = await studio();
    const other = await studio();
    const theirs = await tip(other);
    await expect(
      raiseStreamAlert(s.tenant, { kind: 'tip', paymentId: theirs, at }),
    ).rejects.toThrow();
    expect(await other.tenant.streamAlert.count()).toBe(0);
  });

  it('raises a test without a payment, and never changes an alert', async () => {
    const s = await studio();
    const test = await raiseTestStreamAlert(s.tenant, { kind: 'member', at });
    expect(test).toMatchObject({ kind: 'member', test: true, paymentId: null });
    await expect(
      sql(`UPDATE stream_alerts SET kind = 'tip' WHERE id = $1`, [test.id]),
    ).rejects.toMatchObject({ code: 'AE028' });
    await expect(
      sql(
        `INSERT INTO stream_alerts (id, creator_id, kind, test) VALUES (gen_random_uuid(), $1, 'tip', false)`,
        [s.creator.id],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      sql(
        `INSERT INTO stream_alerts (id, creator_id, kind, test, payment_id) VALUES (gen_random_uuid(), $1, 'tip', true, $2)`,
        [s.creator.id, await tip(s)],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('keeps the alerts of one page from another', async () => {
    const s = await studio();
    const other = await studio();
    await raiseTestStreamAlert(s.tenant, { kind: 'tip', at });
    expect(await streamAlertsAfter(other.tenant, later(-HOUR))).toEqual([]);
    expect(await streamAlertsAfter(s.tenant, later(-HOUR))).toHaveLength(1);
  });
});

describe('the replay', () => {
  it('gives the alerts since a moment, then after a cursor, oldest first', async () => {
    const s = await studio();
    const old = await raiseTestStreamAlert(s.tenant, { kind: 'tip', at: later(-3 * MINUTE) });
    const a = await raiseTestStreamAlert(s.tenant, { kind: 'member', at });
    const b = await raiseTestStreamAlert(s.tenant, { kind: 'tip', at });
    const c = await raiseTestStreamAlert(s.tenant, { kind: 'purchase', at: later(MINUTE) });
    const since = await streamAlertsAfter(s.tenant, later(-2 * MINUTE));
    expect(since.map((row) => row.id)).toEqual(
      [a, b]
        .map((row) => row.id)
        .sort()
        .concat(c.id),
    );
    expect(since.map((row) => row.id)).not.toContain(old.id);

    const [firstAtSameMoment] = since;
    if (firstAtSameMoment === undefined) throw new Error('two alerts at the same moment');
    const after = await streamAlertsAfter(s.tenant, firstAtSameMoment);
    expect(after.map((row) => row.id)).toEqual(since.slice(1).map((row) => row.id));
    expect(await streamAlertsAfter(s.tenant, c)).toEqual([]);
    expect(await streamAlertsAfter(s.tenant, later(-2 * MINUTE), 1)).toEqual(since.slice(0, 1));
    await expect(streamAlertsAfter(s.tenant, at, 0)).rejects.toThrow(RangeError);
  });
});

describe('what a source shows', () => {
  it('reads the tier, the tip with its message and a purchase from the payments', async () => {
    const s = await studio();
    // The fan who tips and buys chose a name for comments (F-46); the member did not.
    await ctx.client.user.update({ where: { id: s.fan.id }, data: { displayName: 'Noah Frei' } });
    const alerts = [
      (await raiseStreamAlert(s.tenant, { kind: 'member', paymentId: await join(s), at })).alert,
      (await raiseStreamAlert(s.tenant, { kind: 'tip', paymentId: await tip(s, 700), at })).alert,
      (await raiseStreamAlert(s.tenant, { kind: 'purchase', paymentId: await buyPost(s), at }))
        .alert,
    ];
    const shown = await shownStreamAlerts(s.tenant, alerts, settings(), { firstTier: 'Basis' });
    expect(shown.map((row) => row.shown)).toEqual([
      { kind: 'member', tier: 'Basis', name: null },
      {
        kind: 'tip',
        amount: 700,
        currency: 'CHF',
        message: 'Danke für den Stream!',
        name: 'Noah Frei',
      },
      { kind: 'purchase', name: 'Noah Frei' },
    ]);
    expect(shown.map((row) => row.alert.id)).toEqual(alerts.map((alert) => alert.id));
  });

  it('leaves the message out when the creator hides messages or the fan wrote none', async () => {
    const s = await studio();
    const withMessage = (
      await raiseStreamAlert(s.tenant, { kind: 'tip', paymentId: await tip(s), at })
    ).alert;
    const without = (
      await raiseStreamAlert(s.tenant, { kind: 'tip', paymentId: await tip(s, 300, null), at })
    ).alert;
    const hidden = await shownStreamAlerts(
      s.tenant,
      [withMessage],
      settings({ showMessage: false }),
      { firstTier: null },
    );
    expect(hidden[0]?.shown).toEqual({
      kind: 'tip',
      amount: 500,
      currency: 'CHF',
      message: null,
      name: null,
    });
    const none = await shownStreamAlerts(s.tenant, [without], settings(), { firstTier: null });
    expect(none[0]?.shown).toMatchObject({ message: null });
  });

  it('shows no message that is gone from the order', async () => {
    const s = await studio();
    const paymentId = await tip(s);
    const alert = (await raiseStreamAlert(s.tenant, { kind: 'tip', paymentId, at })).alert;
    await sql('UPDATE orders SET tip_message = NULL WHERE payment_id = $1', [paymentId]);
    const shown = await shownStreamAlerts(s.tenant, [alert], settings(), { firstTier: null });
    expect(shown[0]?.shown).toMatchObject({ kind: 'tip', message: null });
  });

  it('shows a test as the template does with today’s settings, and none of a trigger now off', async () => {
    const s = await studio();
    const tests = [
      await raiseTestStreamAlert(s.tenant, { kind: 'member', at }),
      await raiseTestStreamAlert(s.tenant, { kind: 'tip', at }),
      await raiseTestStreamAlert(s.tenant, { kind: 'purchase', at }),
    ];
    const shown = await shownStreamAlerts(s.tenant, tests, settings({ minTip: 800 }), {
      firstTier: 'Basis',
    });
    expect(shown.map((row) => row.shown)).toEqual([
      // A test carries no fan's name.
      { kind: 'member', tier: 'Basis', name: null },
      { kind: 'tip', amount: 800, currency: 'CHF', message: null, name: null },
    ]);
  });
});

describe('the clean-up', () => {
  it('removes alerts older than the hours they are kept, and writes one audit entry', async () => {
    const s = await studio();
    const old = await raiseTestStreamAlert(s.tenant, { kind: 'tip', at: later(-25 * HOUR) });
    const older = await raiseTestStreamAlert(s.tenant, { kind: 'member', at: later(-30 * HOUR) });
    const kept = await raiseTestStreamAlert(s.tenant, { kind: 'tip', at: later(-23 * HOUR) });
    const before = await ctx.client.auditLog.count({ where: { action: 'stream_alerts.purge' } });

    const deleted = await purgeStreamAlerts(ctx.db, { now: at, keepHours: 24, batchSize: 1 });
    expect(deleted).toBeGreaterThanOrEqual(2);
    const left = await s.tenant.streamAlert.findMany({ select: { id: true } });
    expect(left.map((row) => row.id)).toEqual([kept.id]);
    expect(left.map((row) => row.id)).not.toContain(old.id);
    expect(left.map((row) => row.id)).not.toContain(older.id);
    expect(await ctx.client.auditLog.count({ where: { action: 'stream_alerts.purge' } })).toBe(
      before + 1,
    );
  });

  it('refuses hours or batches that are not positive whole numbers', async () => {
    await expect(purgeStreamAlerts(ctx.db, { now: at, keepHours: 0 })).rejects.toThrow(RangeError);
    await expect(
      purgeStreamAlerts(ctx.db, { now: at, keepHours: 24, batchSize: 0 }),
    ).rejects.toThrow(RangeError);
  });
});
