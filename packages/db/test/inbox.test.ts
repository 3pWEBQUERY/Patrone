import { describe, expect, it } from 'vitest';
import { money, QUICK_REPLIES_MAX, type InboxWriters } from '@aera/domain';
import { DbRuleViolation, translateDbError } from '../src/errors.js';
import {
  answerConversation,
  blockFan,
  claimConversationMail,
  conversationOfFan,
  deleteReplyTemplate,
  expirePaidMessage,
  expiryRefundKey,
  findAttachment,
  findConversation,
  findMessage,
  inboxPage,
  inboxSettingsOf,
  InboxError,
  isBlocked,
  markRead,
  markReminded,
  messagesOf,
  openPaidMessages,
  paidMessageOf,
  replyTemplatesOf,
  saveInboxSettings,
  saveReplyTemplate,
  unblockFan,
  writeAsFan,
  type InboxSettingsView,
} from '../src/inbox.js';
import type { WantedPrice } from '../src/offers.js';
import { muteInForum } from '../src/forum-mutes.js';
import { attachCheckoutSession, openOrder } from '../src/orders.js';
import { findTransfer, openPayoutAccount, type AccountState } from '../src/payments.js';
import {
  attachProviderRefund,
  closeDispute,
  completeRefund,
  failRefund,
  owedMessageRefundKey,
  recordDispute,
  requestRefund,
  withdrawDispute,
} from '../src/reversals.js';
import { payOpenTestOrder, payTestOrder } from '../src/testing.js';
import type { TenantDb } from '../src/tenant.js';
import { createCreator, createUser, runSql, someUuid, useDatabase } from './helpers.js';

/**
 * The inbox (section 24, F-73): settings and prices, free messages and
 * conversations, paid messages from their paid order with deadline,
 * answer and transfer, expiry with its automatic refund, refunds and
 * disputes before the answer, attachments, reminders, reply templates,
 * blocked fans, the lists, account deletion and the rules the database
 * keeps.
 */

const ctx = useDatabase();

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const at = new Date('2026-12-13T09:00:00.000Z');
const later = (ms: number) => new Date(at.getTime() + ms);
let sequence = 0;
const ref = (prefix: string) => `${prefix}_${(sequence++).toString(36)}_${Date.now().toString(36)}`;
const sql = (text: string, values: unknown[] = []) => runSql(ctx.url, text, values);

/** New creators wait 7 days for their first month (section 18). */
const timing = { delayDays: 7, newCreatorDays: 30 };

const active: AccountState = {
  transfers: 'active',
  payouts: 'active',
  actionNeeded: false,
  deadline: null,
  reasons: [],
  closed: false,
};

function fixed(amount: number, currency = 'CHF', converted = false): WantedPrice {
  return { currency, interval: null, kind: 'fixed', amount, suggestedAmount: null, converted };
}

interface Scene {
  creatorId: string;
  owner: { id: string };
  tenant: TenantDb;
  fan: { id: string; email: string };
  settings: InboxSettingsView;
}

/** A creator with a payout account and an inbox at CHF 5.00 a message. */
async function scene(deadlineHours = 72, writers: InboxWriters = 'paid_all'): Promise<Scene> {
  const { creator, owner } = await createCreator(ctx.client);
  const tenant = ctx.db.forCreator(creator.id);
  const fan = await createUser(ctx.client);
  await openPayoutAccount(tenant, {
    providerAccountId: ref('acct_test'),
    holder: 'creator',
    guardianConsentId: null,
    country: 'CH',
    candidate: false,
    state: active,
    at: later(-DAY),
  });
  const settings = await saveInboxSettings(tenant, {
    writers,
    deadlineHours,
    prices: [fixed(500)],
    at: later(-DAY),
  });
  return { creatorId: creator.id, owner, tenant, fan, settings };
}

function inboxPrice(s: Scene): string {
  const [price] = s.settings.prices;
  if (price === undefined) throw new Error('The scene has a price');
  return price.id;
}

/** A fan pays a message: CHF 5.00, 0.30 payment fee, 0.20 platform fee. */
async function payMessage(
  s: Scene,
  paidAt: Date = at,
  fanId: string = s.fan.id,
  body = 'Hallo, hast du einen Tipp für mich?',
) {
  const order = await payTestOrder(
    s.tenant,
    {
      kind: 'message',
      priceId: inboxPrice(s),
      messageBody: body,
      amount: 500,
      currency: 'CHF',
      buyer: { kind: 'user', userId: fanId },
      locale: 'de-CH',
    },
    paidAt,
  );
  const message = await s.tenant.message.findFirst({
    where: { orderId: order.id },
    select: { id: true, conversationId: true },
  });
  if (message === null) throw new Error('A paid message order has its message');
  return {
    order,
    paymentId: order.paymentId as string,
    messageId: message.id,
    conversationId: message.conversationId,
  };
}

function answer(
  s: Scene,
  conversationId: string,
  when: Date,
  attachment: { mediaId: string; prices: WantedPrice[] } | null = null,
) {
  return answerConversation(s.tenant, {
    conversationId,
    senderId: s.owner.id,
    body: 'Danke für deine Nachricht!',
    at: when,
    attachment,
    timing,
  });
}

async function refundFully(s: Scene, paymentId: string, when: Date) {
  const { refund } = await requestRefund(s.tenant, {
    paymentId,
    amount: money(500, 'CHF'),
    origin: 'admin',
    requestedBy: s.owner.id,
    reason: 'Doppelt bezahlt',
    requestKey: null,
  });
  await attachProviderRefund(s.tenant, { refundId: refund.id, providerRefundId: ref('re_test') });
  return completeRefund(s.tenant, { refundId: refund.id, at: when, refundFeeBearer: 'platform' });
}

function transfersOf(s: Scene, paymentId: string) {
  return s.tenant.transfer.findMany({ where: { paymentId }, select: { id: true, dueAt: true } });
}

type Purpose = 'image' | 'video' | 'audio' | 'file' | 'avatar';

const TYPES: Record<Purpose, string> = {
  image: 'image/jpeg',
  avatar: 'image/jpeg',
  video: 'video/mp4',
  audio: 'audio/mpeg',
  file: 'application/pdf',
};

function readyMedia(s: Scene, purpose: Purpose = 'image', ready = true) {
  const type = TYPES[purpose];
  return s.tenant.media.create({
    data: {
      creatorId: s.creatorId,
      uploadedBy: s.owner.id,
      purpose,
      status: ready ? 'ready' : 'processing',
      fileName: `${ref('upload')}.bin`,
      declaredType: type,
      contentType: ready ? type : null,
      byteSize: 8192n,
      variants: ready ? [{ name: 'original', contentType: type, byteSize: 8192 }] : [],
      createdAt: later(-2 * DAY),
      uploadExpiresAt: later(-2 * DAY + HOUR),
      processedAt: ready ? later(-DAY) : null,
    },
  });
}

/** The SQLSTATE and message of a refusal straight from pg. */
async function refusal(promise: Promise<unknown>): Promise<{ code: string; message: string }> {
  const error = (await promise.then(
    () => null,
    (caught: unknown) => caught,
  )) as { code?: string; message?: string } | null;
  expect(error).not.toBeNull();
  return { code: error?.code ?? '', message: error?.message ?? '' };
}

async function ruleOf(promise: Promise<unknown>): Promise<string> {
  const error: unknown = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(DbRuleViolation);
  return error instanceof DbRuleViolation ? error.rule : '';
}

describe('settings', () => {
  it('is null until saved, then keeps writers, deadline and one price in force per currency', async () => {
    const { creator } = await createCreator(ctx.client);
    const tenant = ctx.db.forCreator(creator.id);
    expect(await inboxSettingsOf(tenant)).toBeNull();

    const first = await saveInboxSettings(tenant, {
      writers: 'members_free',
      deadlineHours: 48,
      prices: [fixed(500), fixed(550, 'EUR', true)],
      at,
    });
    expect(first).toMatchObject({ writers: 'members_free', deadlineHours: 48 });
    expect(first.prices.map((p) => [p.currency, p.amount, p.converted])).toEqual([
      ['CHF', 500, false],
      ['EUR', 550, true],
    ]);

    const second = await saveInboxSettings(tenant, {
      writers: 'members_only',
      deadlineHours: 96,
      prices: [fixed(700), fixed(550, 'EUR', true)],
      at: later(HOUR),
    });
    expect(second).toMatchObject({ writers: 'members_only', deadlineHours: 96 });
    const [chfBefore, eurBefore] = first.prices;
    const [chfAfter, eurAfter] = second.prices;
    // A changed price gets a new row (V-7); an unchanged one keeps its own.
    expect(chfAfter?.amount).toBe(700);
    expect(chfAfter?.id).not.toBe(chfBefore?.id);
    expect(eurAfter?.id).toBe(eurBefore?.id);
    const old = await tenant.price.findFirst({
      where: { id: chfBefore?.id ?? '' },
      select: { supersededAt: true },
    });
    expect(old?.supersededAt).toEqual(later(HOUR));
  });

  it('takes only fixed prices without interval, and a deadline of whole days', async () => {
    const { creator } = await createCreator(ctx.client);
    const tenant = ctx.db.forCreator(creator.id);
    const base = { writers: 'paid_all' as const, deadlineHours: 72, at };
    await expect(
      saveInboxSettings(tenant, {
        ...base,
        prices: [{ ...fixed(500), kind: 'flexible', suggestedAmount: 800 }],
      }),
    ).rejects.toMatchObject({ code: 'price_invalid' });
    await expect(
      saveInboxSettings(tenant, { ...base, prices: [{ ...fixed(500), interval: 'month' }] }),
    ).rejects.toBeInstanceOf(InboxError);
    await expect(
      saveInboxSettings(tenant, { ...base, prices: [fixed(500), fixed(600)] }),
    ).rejects.toBeInstanceOf(RangeError);
    await expect(
      saveInboxSettings(tenant, { ...base, deadlineHours: 30, prices: [fixed(500)] }),
    ).rejects.toThrow();
    await expect(
      saveInboxSettings(tenant, { ...base, deadlineHours: 0, prices: [fixed(500)] }),
    ).rejects.toThrow();
    expect(await inboxSettingsOf(tenant)).toBeNull();
  });
});

describe('free messages', () => {
  it('begins one conversation per fan and page that follows its latest message', async () => {
    const s = await scene();
    const one = await writeAsFan(s.tenant, { fanId: s.fan.id, body: 'Hallo!', at });
    const two = await writeAsFan(s.tenant, {
      fanId: s.fan.id,
      body: 'Bist du da?',
      at: later(MINUTE),
    });
    expect(two.conversationId).toBe(one.conversationId);
    expect(one).toMatchObject({ author: 'fan', senderId: s.fan.id, body: 'Hallo!', paid: null });

    const conversation = await conversationOfFan(s.tenant, s.fan.id);
    expect(conversation).toMatchObject({
      id: one.conversationId,
      fanId: s.fan.id,
      lastAuthor: 'fan',
      lastMessageAt: later(MINUTE),
      creatorReadAt: null,
    });
    expect(await findConversation(s.tenant, one.conversationId)).toEqual(conversation);
    expect(await findConversation(s.tenant, 'x')).toBeNull();
    expect(await conversationOfFan(s.tenant, 'x')).toBeNull();

    // Newest first, a page at a time.
    const page = await messagesOf(s.tenant, {
      conversationId: one.conversationId,
      before: null,
      limit: 1,
    });
    expect(page.map((m) => m.id)).toEqual([two.id]);
    const older = await messagesOf(s.tenant, {
      conversationId: one.conversationId,
      before: { createdAt: two.createdAt, id: two.id },
      limit: 10,
    });
    expect(older.map((m) => m.id)).toEqual([one.id]);
    expect(await messagesOf(s.tenant, { conversationId: 'x', before: null, limit: 1 })).toEqual([]);
    await expect(
      messagesOf(s.tenant, { conversationId: one.conversationId, before: null, limit: 0 }),
    ).rejects.toBeInstanceOf(RangeError);

    // Two first messages at the same moment begin one conversation.
    const other = await createUser(ctx.client);
    const race = await Promise.all([
      writeAsFan(s.tenant, { fanId: other.id, body: 'Erste', at }),
      writeAsFan(s.tenant, { fanId: other.id, body: 'Zweite', at }),
    ]);
    expect(race[0].conversationId).toBe(race[1].conversationId);
  });

  it('refuses the team writing to its own page as a fan', async () => {
    const s = await scene();
    expect(await ruleOf(writeAsFan(s.tenant, { fanId: s.owner.id, body: 'Test', at }))).toBe(
      'inboxChange',
    );
    expect(await conversationOfFan(s.tenant, s.owner.id)).toBeNull();
  });

  it('answers as the team, notes reads forward only and claims an e-mail once per interval', async () => {
    const s = await scene();
    const first = await writeAsFan(s.tenant, { fanId: s.fan.id, body: 'Hallo!', at });
    const { conversationId } = first;
    const result = await answer(s, conversationId, later(HOUR));
    expect(result.answered).toEqual([]);
    expect(result.message).toMatchObject({ author: 'creator', senderId: s.owner.id });
    expect(await conversationOfFan(s.tenant, s.fan.id)).toMatchObject({
      lastAuthor: 'creator',
      lastMessageAt: later(HOUR),
    });

    expect(await markRead(s.tenant, { conversationId, side: 'fan', at: later(2 * HOUR) })).toBe(
      true,
    );
    expect(await markRead(s.tenant, { conversationId, side: 'fan', at: later(2 * HOUR) })).toBe(
      false,
    );
    expect(await markRead(s.tenant, { conversationId, side: 'fan', at: later(HOUR) })).toBe(false);
    expect(await markRead(s.tenant, { conversationId, side: 'creator', at: later(HOUR) })).toBe(
      true,
    );
    expect(await markRead(s.tenant, { conversationId: 'x', side: 'fan', at })).toBe(false);
    expect(await conversationOfFan(s.tenant, s.fan.id)).toMatchObject({
      fanReadAt: later(2 * HOUR),
      creatorReadAt: later(HOUR),
    });

    const mail = (when: Date) =>
      claimConversationMail(s.tenant, {
        conversationId,
        to: 'creator',
        at: when,
        intervalMinutes: 10,
      });
    expect(await mail(at)).toBe(true);
    expect(await mail(later(5 * MINUTE))).toBe(false);
    expect(await mail(later(10 * MINUTE))).toBe(true);
    expect(
      await claimConversationMail(s.tenant, { conversationId, to: 'fan', at, intervalMinutes: 10 }),
    ).toBe(true);
    await expect(
      claimConversationMail(s.tenant, { conversationId, to: 'fan', at, intervalMinutes: -1 }),
    ).rejects.toBeInstanceOf(RangeError);
    expect(
      await claimConversationMail(s.tenant, {
        conversationId: 'x',
        to: 'fan',
        at,
        intervalMinutes: 10,
      }),
    ).toBe(false);

    // Only the team writes for the page; an unknown conversation is not found.
    const stranger = await createUser(ctx.client);
    expect(
      await ruleOf(
        answerConversation(s.tenant, {
          conversationId,
          senderId: stranger.id,
          body: 'Ich bin nicht im Team',
          at: later(3 * HOUR),
          attachment: null,
          timing,
        }),
      ),
    ).toBe('inboxChange');
    await expect(answer(s, someUuid(), later(3 * HOUR))).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(answer(s, 'x', later(3 * HOUR))).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('paid messages', () => {
  it('opens with its deadline, moves the text out of the order and plans no transfer', async () => {
    const s = await scene(72);
    const paid = await payMessage(s);
    const message = await findMessage(s.tenant, paid.messageId);
    expect(message).toMatchObject({
      author: 'fan',
      senderId: s.fan.id,
      body: 'Hallo, hast du einen Tipp für mich?',
      createdAt: at,
      paid: {
        orderId: paid.order.id,
        paidAt: at,
        deadlineAt: later(72 * HOUR),
        state: 'open',
        answeredAt: null,
        refundId: null,
        remindedAt: null,
      },
    });
    const order = await s.tenant.order.findFirst({
      where: { id: paid.order.id },
      select: { messageBody: true, status: true },
    });
    expect(order).toEqual({ messageBody: null, status: 'paid' });
    expect(
      await s.tenant.entitlement.count({ where: { sourceType: 'order', sourceId: paid.order.id } }),
    ).toBe(0);
    expect(await transfersOf(s, paid.paymentId)).toEqual([]);
    expect(await openPaidMessages(s.tenant, at)).toEqual({
      count: 1,
      nextDeadline: later(72 * HOUR),
    });
    expect(await openPaidMessages(s.tenant, later(72 * HOUR))).toEqual({
      count: 0,
      nextDeadline: null,
    });
    // The member's column counts it under «Bezahlte Nachrichten» (images of 16.12.2026).
    expect(await ctx.db.income.fanCounts(s.creatorId, [s.fan.id])).toEqual([
      { userId: s.fan.id, purchases: 0, messages: 1 },
    ]);
    const [event] = await ctx.db.income.fanHistory(s.creatorId, s.fan.id, 5);
    expect(event).toMatchObject({ kind: 'payment', revenueKind: 'message', subject: null });
  });

  it('plans the transfer with the answer, for every open message in time', async () => {
    const s = await scene(72);
    const first = await payMessage(s, at);
    const second = await payMessage(s, later(HOUR));
    expect(second.conversationId).toBe(first.conversationId);

    const result = await answer(s, first.conversationId, later(2 * HOUR));
    expect(result.answered.map((a) => a.messageId)).toEqual([first.messageId, second.messageId]);
    for (const [index, paid] of [first, second].entries()) {
      const planned = result.answered[index];
      expect(planned?.orderId).toBe(paid.order.id);
      const transfer = await findTransfer(s.tenant, planned?.transferId ?? '');
      // A new creator waits 7 days after the payment; the answer came sooner.
      expect(transfer).toMatchObject({ paymentId: paid.paymentId, status: 'scheduled' });
      expect(transfer?.dueAt).toEqual(new Date((paid.order.paidAt?.getTime() ?? 0) + 7 * DAY));
      expect(await findMessage(s.tenant, paid.messageId)).toMatchObject({
        paid: { state: 'answered', answeredAt: later(2 * HOUR) },
      });
    }
    // The next message of the team answers nothing more.
    const again = await answer(s, first.conversationId, later(3 * HOUR));
    expect(again.answered).toEqual([]);
    expect(await transfersOf(s, first.paymentId)).toHaveLength(1);
  });

  it('plans the transfer of an established creator for the moment of the answer', async () => {
    const s = await scene(72);
    // The creator's first payment was long ago.
    const long = await payMessage(s, later(-60 * DAY));
    await answer(s, long.conversationId, later(-60 * DAY + HOUR));
    const paid = await payMessage(s, at);
    const result = await answer(s, paid.conversationId, later(5 * HOUR));
    const transfer = await findTransfer(s.tenant, result.answered[0]?.transferId ?? '');
    expect(transfer?.dueAt).toEqual(later(5 * HOUR));
  });

  it('answers nothing past the deadline, and expires the message with a full automatic refund', async () => {
    const s = await scene(24);
    const paid = await payMessage(s, at);
    const late = await answer(s, paid.conversationId, later(25 * HOUR));
    expect(late.answered).toEqual([]);
    expect(await transfersOf(s, paid.paymentId)).toEqual([]);

    expect(
      await expirePaidMessage(s.tenant, { messageId: paid.messageId, at: later(HOUR) }),
    ).toEqual({ status: 'not_due' });
    const due = await ctx.db.inbox.dueDeadlines(later(24 * HOUR), 100);
    expect(due).toContainEqual({
      creatorId: s.creatorId,
      messageId: paid.messageId,
      deadlineAt: later(24 * HOUR),
    });

    const expired = await expirePaidMessage(s.tenant, {
      messageId: paid.messageId,
      at: later(24 * HOUR),
    });
    expect(expired.status).toBe('expired');
    if (expired.status !== 'expired') return;
    expect(expired.refund).toMatchObject({
      paymentId: paid.paymentId,
      amount: 500n,
      origin: 'automatic',
      status: 'pending',
      requestedBy: null,
    });
    const key = await s.tenant.refund.findFirst({
      where: { id: expired.refund.id },
      select: { requestKey: true },
    });
    expect(key?.requestKey).toBe(expiryRefundKey(paid.messageId));
    expect(await findMessage(s.tenant, paid.messageId)).toMatchObject({
      paid: { state: 'expired', refundId: expired.refund.id },
    });
    // The worker finds the message from its paid order.
    expect((await paidMessageOf(s.tenant, paid.order.id))?.id).toBe(paid.messageId);
    expect(await paidMessageOf(s.tenant, someUuid())).toBeNull();
    expect(await paidMessageOf(s.tenant, 'x')).toBeNull();
    expect(
      await expirePaidMessage(s.tenant, { messageId: paid.messageId, at: later(25 * HOUR) }),
    ).toEqual({ status: 'not_due' });
    expect(await expirePaidMessage(s.tenant, { messageId: 'x', at })).toEqual({
      status: 'not_due',
    });
    const after = await ctx.db.inbox.dueDeadlines(later(48 * HOUR), 100);
    expect(after.map((d) => d.messageId)).not.toContain(paid.messageId);

    // The refund goes through; the creator never had the money, so nothing is taken back.
    await attachProviderRefund(s.tenant, {
      refundId: expired.refund.id,
      providerRefundId: ref('re_test'),
    });
    const done = await completeRefund(s.tenant, {
      refundId: expired.refund.id,
      at: later(25 * HOUR),
      refundFeeBearer: 'creator',
    });
    expect(done.status).toBe('booked');
    expect(done.recovery).toBeNull();
    expect(await s.tenant.shareRecovery.count({ where: { paymentId: paid.paymentId } })).toBe(0);
    expect(await findMessage(s.tenant, paid.messageId)).toMatchObject({
      paid: { state: 'expired', refundId: expired.refund.id },
    });
  });

  it('lets one of an answer and an expiry win when they meet', async () => {
    const s = await scene(24);
    const paid = await payMessage(s, at);
    const [answered, expired] = await Promise.all([
      answer(s, paid.conversationId, later(24 * HOUR - MINUTE)),
      expirePaidMessage(s.tenant, { messageId: paid.messageId, at: later(24 * HOUR) }),
    ]);
    const message = await findMessage(s.tenant, paid.messageId);
    if (answered.answered.length === 1) {
      expect(expired).toEqual({ status: 'not_due' });
      expect(message?.paid?.state).toBe('answered');
      expect(await s.tenant.refund.count({ where: { paymentId: paid.paymentId } })).toBe(0);
    } else {
      expect(expired.status).toBe('expired');
      expect(message?.paid?.state).toBe('expired');
      expect(await transfersOf(s, paid.paymentId)).toEqual([]);
    }
  });

  it('finds nothing left to refund on expiry while a full refund is under way', async () => {
    const s = await scene(24);
    const paid = await payMessage(s, at);
    await requestRefund(s.tenant, {
      paymentId: paid.paymentId,
      amount: money(500, 'CHF'),
      origin: 'admin',
      requestedBy: s.owner.id,
      reason: 'Doppelt bezahlt',
      requestKey: null,
    });
    expect(
      await expirePaidMessage(s.tenant, { messageId: paid.messageId, at: later(24 * HOUR) }),
    ).toEqual({ status: 'nothing_left' });
    expect((await findMessage(s.tenant, paid.messageId))?.paid?.state).toBe('open');
  });

  it('closes a message refunded before its answer, in full only and without taking from the creator', async () => {
    const s = await scene(72);
    const paid = await payMessage(s, at);
    await expect(
      requestRefund(s.tenant, {
        paymentId: paid.paymentId,
        amount: money(200, 'CHF'),
        origin: 'admin',
        requestedBy: s.owner.id,
        reason: 'Teilweise',
        requestKey: null,
      }),
    ).rejects.toMatchObject({ code: 'unanswered_in_full' });

    const done = await refundFully(s, paid.paymentId, later(HOUR));
    expect(done.status).toBe('booked');
    expect(done.recovery).toBeNull();
    expect(await findMessage(s.tenant, paid.messageId)).toMatchObject({
      paid: { state: 'refunded', refundId: done.refund.id },
    });
    expect((await answer(s, paid.conversationId, later(2 * HOUR))).answered).toEqual([]);
    expect(
      await expirePaidMessage(s.tenant, { messageId: paid.messageId, at: later(72 * HOUR) }),
    ).toEqual({ status: 'not_due' });
    expect(await transfersOf(s, paid.paymentId)).toEqual([]);

    // The fan's bank refuses the refund: the money is with the platform, owed to the fan.
    const failed = await failRefund(s.tenant, {
      refundId: done.refund.id,
      reason: 'account_closed',
      at: later(3 * HOUR),
    });
    expect(failed).toMatchObject({ status: 'failed', owedToFan: true, returnTransfer: null });
    expect((await findMessage(s.tenant, paid.messageId))?.paid?.state).toBe('refunded');
  });

  it('owes the fan the money of an expired message when the provider refuses its refund', async () => {
    const s = await scene(24);
    const paid = await payMessage(s, at);
    const expired = await expirePaidMessage(s.tenant, {
      messageId: paid.messageId,
      at: later(24 * HOUR),
    });
    if (expired.status !== 'expired') throw new Error('expected the expiry');
    const failed = await failRefund(s.tenant, {
      refundId: expired.refund.id,
      reason: 'charge_disputed',
      at: later(25 * HOUR),
    });
    expect(failed).toMatchObject({
      status: 'failed',
      owedToFan: true,
      returnTransfer: null,
      refund: { status: 'failed', bookingId: null },
    });
    expect((await findMessage(s.tenant, paid.messageId))?.paid?.state).toBe('expired');
    expect(await transfersOf(s, paid.paymentId)).toEqual([]);
    expect(
      await failRefund(s.tenant, {
        refundId: expired.refund.id,
        reason: 'x',
        at: later(26 * HOUR),
      }),
    ).toMatchObject({ status: 'already', owedToFan: false });
  });

  it('refunds part of an answered message, which takes the share back as for any sale', async () => {
    const s = await scene(72);
    const paid = await payMessage(s, at);
    await answer(s, paid.conversationId, later(HOUR));
    const { refund } = await requestRefund(s.tenant, {
      paymentId: paid.paymentId,
      amount: money(200, 'CHF'),
      origin: 'admin',
      requestedBy: s.owner.id,
      reason: 'Kulanz',
      requestKey: null,
    });
    await attachProviderRefund(s.tenant, { refundId: refund.id, providerRefundId: ref('re_test') });
    const done = await completeRefund(s.tenant, {
      refundId: refund.id,
      at: later(2 * HOUR),
      refundFeeBearer: 'platform',
    });
    expect(done.status).toBe('booked');
    expect(done.recovery).not.toBeNull();
    expect((await findMessage(s.tenant, paid.messageId))?.paid).toMatchObject({
      state: 'answered',
      refundId: null,
    });
    const failed = await failRefund(s.tenant, {
      refundId: refund.id,
      reason: 'account_closed',
      at: later(3 * HOUR),
    });
    expect(failed.owedToFan).toBe(false);
  });

  async function disputeOf(s: Scene, paymentId: string, when: Date, amount = 500) {
    const { dispute } = await recordDispute(s.tenant, {
      paymentId,
      providerDisputeId: ref('dp_test'),
      amount: money(amount, 'CHF'),
      reason: 'fraudulent',
      providerStatus: 'needs_response',
      evidenceDueBy: later(14 * DAY),
    });
    const withdrawn = await withdrawDispute(s.tenant, {
      disputeId: dispute.id,
      at: when,
      fee: money(1500, 'CHF'),
      refundFeeBearer: 'creator',
      disputeFeeBearer: 'platform',
    });
    return { dispute, withdrawn };
  }

  const won = (s: Scene, disputeId: string, when: Date) =>
    closeDispute(s.tenant, {
      disputeId,
      outcome: 'won',
      providerStatus: 'won',
      at: when,
      feeReturned: true,
    });

  it('closes an unanswered message on a dispute and refunds the fan when the dispute is won', async () => {
    const s = await scene(72);
    const paid = await payMessage(s, at);
    const { dispute, withdrawn } = await disputeOf(s, paid.paymentId, later(HOUR));
    expect(withdrawn.recoveries).toEqual([]);
    expect((await findMessage(s.tenant, paid.messageId))?.paid).toMatchObject({
      state: 'refunded',
      refundId: null,
    });
    const due = await ctx.db.inbox.dueDeadlines(later(72 * HOUR), 100);
    expect(due.map((d) => d.messageId)).not.toContain(paid.messageId);

    // The creator never earned it: the money the provider gave back goes to the fan.
    const closed = await won(s, dispute.id, later(10 * DAY));
    expect(closed).toMatchObject({
      status: 'closed',
      owedToFan: true,
      returnTransfers: [],
      owedRefund: {
        paymentId: paid.paymentId,
        amount: 500n,
        currency: 'CHF',
        origin: 'automatic',
        requestedBy: null,
        status: 'pending',
      },
    });
    const owed = closed.owedRefund;
    if (owed === null) throw new Error('expected the owed refund');
    const stored = await s.tenant.refund.findFirst({
      where: { id: owed.id },
      select: { requestKey: true },
    });
    expect(stored?.requestKey).toBe(owedMessageRefundKey(dispute.id));
    expect(await won(s, dispute.id, later(11 * DAY))).toMatchObject({
      status: 'already',
      owedToFan: false,
      owedRefund: null,
    });

    // Sent, it is booked from the platform alone; the creator gives nothing back.
    await attachProviderRefund(s.tenant, { refundId: owed.id, providerRefundId: ref('re_test') });
    const done = await completeRefund(s.tenant, {
      refundId: owed.id,
      at: later(10 * DAY + HOUR),
      refundFeeBearer: 'platform',
    });
    expect(done).toMatchObject({ status: 'booked', recovery: null });
    expect(await transfersOf(s, paid.paymentId)).toEqual([]);
  });

  it('owes the fan nothing after a won dispute when the message was answered or lost', async () => {
    const s = await scene(72);
    const answered = await payMessage(s, at);
    await answer(s, answered.conversationId, later(HOUR));
    const first = await disputeOf(s, answered.paymentId, later(2 * HOUR));
    expect(await won(s, first.dispute.id, later(10 * DAY))).toMatchObject({
      status: 'closed',
      owedToFan: false,
      owedRefund: null,
    });

    const other = await scene(72);
    const open = await payMessage(other, at);
    const second = await disputeOf(other, open.paymentId, later(HOUR));
    expect(
      await closeDispute(other.tenant, {
        disputeId: second.dispute.id,
        outcome: 'lost',
        providerStatus: 'lost',
        at: later(10 * DAY),
        feeReturned: false,
      }),
    ).toMatchObject({ status: 'closed', owedToFan: false, owedRefund: null });
  });

  it('owes the fan nothing more after a won dispute while the refund of its expiry is pending', async () => {
    const s = await scene(72);
    const paid = await payMessage(s, at);
    const expired = await expirePaidMessage(s.tenant, {
      messageId: paid.messageId,
      at: later(72 * HOUR),
    });
    expect(expired.status).toBe('expired');
    const { dispute } = await disputeOf(s, paid.paymentId, later(73 * HOUR));
    expect(await won(s, dispute.id, later(10 * DAY))).toMatchObject({
      status: 'closed',
      owedToFan: false,
      owedRefund: null,
    });
  });

  it('leaves the money owed to the fan for support while another dispute holds it', async () => {
    const s = await scene(72);
    const paid = await payMessage(s, at);
    // Two disputes of parts of the payment (F-67): the second still holds its part.
    const first = await disputeOf(s, paid.paymentId, later(HOUR), 200);
    const second = await disputeOf(s, paid.paymentId, later(2 * HOUR), 300);
    expect(await won(s, first.dispute.id, later(10 * DAY))).toMatchObject({
      status: 'closed',
      owedToFan: true,
      owedRefund: null,
    });
    expect((await won(s, second.dispute.id, later(11 * DAY))).owedRefund).toMatchObject({
      amount: 500n,
      origin: 'automatic',
    });
  });

  it('reminds the team once, within the lead time before the deadline', async () => {
    const s = await scene(72);
    const paid = await payMessage(s, at);
    const reminders = (now: Date) => ctx.db.inbox.dueReminders(now, 24, 100);
    expect((await reminders(later(40 * HOUR))).map((d) => d.messageId)).not.toContain(
      paid.messageId,
    );
    expect(await reminders(later(48 * HOUR))).toContainEqual({
      creatorId: s.creatorId,
      messageId: paid.messageId,
      deadlineAt: later(72 * HOUR),
    });
    expect(await markReminded(s.tenant, { messageId: paid.messageId, at: later(48 * HOUR) })).toBe(
      true,
    );
    expect(await markReminded(s.tenant, { messageId: paid.messageId, at: later(49 * HOUR) })).toBe(
      false,
    );
    expect(await markReminded(s.tenant, { messageId: 'x', at })).toBe(false);
    expect((await reminders(later(50 * HOUR))).map((d) => d.messageId)).not.toContain(
      paid.messageId,
    );
    expect((await findMessage(s.tenant, paid.messageId))?.paid?.remindedAt).toEqual(
      later(48 * HOUR),
    );
    await expect(ctx.db.inbox.dueReminders(at, 0, 10)).rejects.toBeInstanceOf(RangeError);
    await expect(ctx.db.inbox.dueDeadlines(at, 0)).rejects.toBeInstanceOf(RangeError);

    // The reminder is noted once; a second one is refused by the database.
    const twice = await refusal(
      sql('UPDATE "messages" SET "reminded_at" = $2 WHERE "id" = $1', [
        paid.messageId,
        later(50 * HOUR),
      ]),
    );
    expect(twice.code).toBe('AE026');
  });
});

describe('attachments', () => {
  it('sends a ready upload with the answer, free or for sale to the fan of the conversation', async () => {
    const s = await scene(72);
    const first = await writeAsFan(s.tenant, { fanId: s.fan.id, body: 'Hast du ein Foto?', at });
    const picture = await readyMedia(s);
    const sold = await answer(s, first.conversationId, later(HOUR), {
      mediaId: picture.id,
      prices: [fixed(300), fixed(320, 'EUR', true)],
    });
    expect(sold.message.attachment).toMatchObject({
      mediaId: picture.id,
      purpose: 'image',
      byteSize: 8192n,
      paid: true,
      prices: [
        { currency: 'CHF', amount: 300 },
        { currency: 'EUR', amount: 320 },
      ],
    });
    const attachmentId = sold.message.attachment?.id ?? '';
    expect(await findAttachment(s.tenant, attachmentId)).toEqual({
      id: attachmentId,
      messageId: sold.message.id,
      mediaId: picture.id,
      paid: true,
      conversationId: first.conversationId,
      fanId: s.fan.id,
      lockedAt: null,
    });
    expect(await findAttachment(s.tenant, 'x')).toBeNull();
    expect(await findAttachment(s.tenant, someUuid())).toBeNull();

    const price = await s.tenant.price.findFirst({
      where: { attachmentId, currency: 'CHF' },
      select: { id: true },
    });
    const order = await payTestOrder(
      s.tenant,
      {
        kind: 'attachment',
        attachmentId,
        priceId: price?.id ?? '',
        amount: 300,
        currency: 'CHF',
        buyer: { kind: 'user', userId: s.fan.id },
        locale: 'de-CH',
      },
      later(2 * HOUR),
    );
    expect(
      await s.tenant.entitlement.findMany({
        where: { sourceType: 'order', sourceId: order.id },
        select: { userId: true, resourceType: true, resourceId: true },
      }),
    ).toEqual([{ userId: s.fan.id, resourceType: 'attachment', resourceId: attachmentId }]);

    // Someone else cannot buy it.
    const stranger = await createUser(ctx.client);
    await expect(
      openOrder(s.tenant, {
        kind: 'attachment',
        attachmentId,
        priceId: price?.id ?? '',
        amount: 300,
        currency: 'CHF',
        buyer: { kind: 'user', userId: stranger.id },
        locale: 'de-CH',
      }),
    ).rejects.toThrow();

    // Each upload has one place: sent again, it is uploaded again.
    await expect(
      answer(s, first.conversationId, later(3 * HOUR), { mediaId: picture.id, prices: [] }),
    ).rejects.toMatchObject({ code: 'attachment_used' });
    const second = await readyMedia(s);
    const free = await answer(s, first.conversationId, later(3 * HOUR), {
      mediaId: second.id,
      prices: [],
    });
    expect(free.message.attachment).toMatchObject({ paid: false, prices: [] });
    // A free attachment takes no price (AE012 family of the price rules).
    const freeId = free.message.attachment?.id ?? '';
    const priced = await refusal(
      sql(
        `INSERT INTO "prices" ("id", "creator_id", "attachment_id", "amount", "currency")
         VALUES (gen_random_uuid(), $1, $2, 100, 'CHF')`,
        [s.creatorId, freeId],
      ),
    );
    expect(priced.message).toContain('is free and has no prices');

    // An attachment never changes.
    const changed = await refusal(
      sql('UPDATE "message_attachments" SET "paid" = false WHERE "id" = $1', [attachmentId]),
    );
    expect(changed.code).toBe('AE026');
  });

  it('takes only a ready picture, video, audio or file, at a fixed price', async () => {
    const s = await scene(72);
    const first = await writeAsFan(s.tenant, { fanId: s.fan.id, body: 'Hallo!', at });
    const waiting = await readyMedia(s, 'image', false);
    expect(
      await ruleOf(
        answer(s, first.conversationId, later(HOUR), { mediaId: waiting.id, prices: [] }),
      ),
    ).toBe('inboxChange');
    const avatar = await readyMedia(s, 'avatar');
    expect(
      await ruleOf(
        answer(s, first.conversationId, later(HOUR), { mediaId: avatar.id, prices: [] }),
      ),
    ).toBe('inboxChange');
    const picture = await readyMedia(s);
    await expect(
      answer(s, first.conversationId, later(HOUR), {
        mediaId: picture.id,
        prices: [{ ...fixed(300), kind: 'flexible', suggestedAmount: 500 }],
      }),
    ).rejects.toMatchObject({ code: 'price_invalid' });
    // Nothing of the refused answers stayed.
    expect(
      await messagesOf(s.tenant, { conversationId: first.conversationId, before: null, limit: 10 }),
    ).toHaveLength(1);
  });

  it('names the kind of every attachment', async () => {
    const s = await scene(72);
    const first = await writeAsFan(s.tenant, { fanId: s.fan.id, body: 'Was hast du?', at });
    const kinds: string[] = [];
    for (const [index, purpose] of (['video', 'audio', 'file'] as const).entries()) {
      const upload = await readyMedia(s, purpose);
      const sent = await answer(s, first.conversationId, later((index + 1) * HOUR), {
        mediaId: upload.id,
        prices: [],
      });
      kinds.push(sent.message.attachment?.purpose ?? '');
    }
    expect(kinds).toEqual(['video', 'audio', 'file']);
    const listed = await messagesOf(s.tenant, {
      conversationId: first.conversationId,
      before: null,
      limit: 10,
    });
    expect(listed.map((m) => m.attachment?.purpose ?? null)).toEqual([
      'file',
      'audio',
      'video',
      null,
    ]);
  });
});

describe('moderation', () => {
  it('locks a message for everyone, tells its writer and unlocks it again', async () => {
    const s = await scene(72);
    const written = await writeAsFan(s.tenant, {
      fanId: s.fan.id,
      body: 'Eine Nachricht, die gegen die Regeln verstösst',
      at,
    });
    const moderator = await ctx.client.user.create({
      data: { email: `moderator-${ref('m')}@example.test`, platformRole: 'moderator' },
    });
    const target = { type: 'message' as const, creatorId: s.creatorId, id: written.id };
    expect(await ctx.db.moderation.noticeOf(target)).toEqual({
      email: s.fan.email,
      locale: 'de-CH',
      name: 'Eine Nachricht, die gegen die Regeln verstösst',
    });
    const locked = await ctx.db.moderation.lock({
      target,
      reason: 'Die Nachricht beleidigt.',
      actorUserId: moderator.id,
      now: later(HOUR),
      requestId: ref('req'),
    });
    expect(locked.status).toBe('done');
    // The list shows that it is locked, without its text; the row keeps it for the moderation.
    const [entry] = await inboxPage(s.tenant, {
      filter: 'all',
      now: later(HOUR),
      after: null,
      limit: 10,
    });
    expect(entry?.preview).toEqual({
      author: 'fan',
      body: null,
      createdAt: at,
      paid: false,
      locked: true,
    });
    expect(await findMessage(s.tenant, written.id)).toMatchObject({
      lockedAt: later(HOUR),
      body: 'Eine Nachricht, die gegen die Regeln verstösst',
    });
    // Only a moderation action locks or unlocks it.
    const direct = await refusal(
      sql('UPDATE "messages" SET "locked_at" = NULL WHERE "id" = $1', [written.id]),
    );
    expect(direct.code).not.toBe('');

    const unlocked = await ctx.db.moderation.unlock({
      target,
      reason: 'Fehlentscheid.',
      actorUserId: moderator.id,
      now: later(2 * HOUR),
      requestId: ref('req'),
    });
    expect(unlocked.status).toBe('done');
    expect((await findMessage(s.tenant, written.id))?.lockedAt).toBeNull();
  });
});

describe('database rules', () => {
  it('keeps messages and conversations as they were written', async () => {
    const s = await scene(72);
    const free = await writeAsFan(s.tenant, { fanId: s.fan.id, body: 'Hallo!', at });
    const paid = await payMessage(s, later(-HOUR));
    const other = await payMessage(s, later(-2 * HOUR));
    const reply = await answer(s, free.conversationId, later(HOUR));
    const open = await payMessage(s, later(2 * HOUR));

    const cases: [string, unknown[]][] = [
      ['DELETE FROM "messages" WHERE "id" = $1', [free.id]],
      ['UPDATE "messages" SET "body" = \'Anders\' WHERE "id" = $1', [free.id]],
      ['UPDATE "messages" SET "body" = NULL WHERE "id" = $1', [free.id]],
      ['UPDATE "messages" SET "author" = \'creator\' WHERE "id" = $1', [free.id]],
      [
        'UPDATE "messages" SET "deadline_at" = "deadline_at" + interval \'1 day\' WHERE "id" = $1',
        [open.messageId],
      ],
      // Settled: answered stays answered.
      [
        'UPDATE "messages" SET "paid_state" = \'refunded\', "answer_id" = NULL, "answered_at" = NULL WHERE "id" = $1',
        [paid.messageId],
      ],
      // Answered only by a message of the page in the conversation.
      [
        'UPDATE "messages" SET "paid_state" = \'answered\', "answer_id" = $2, "answered_at" = $3 WHERE "id" = $1',
        [open.messageId, free.id, later(2 * HOUR + MINUTE)],
      ],
      ['DELETE FROM "conversations" WHERE "id" = $1', [free.conversationId]],
      [
        'UPDATE "conversations" SET "fan_id" = $2 WHERE "id" = $1',
        [free.conversationId, s.owner.id],
      ],
      [
        'UPDATE "conversations" SET "last_message_at" = $2 WHERE "id" = $1',
        [free.conversationId, later(-DAY)],
      ],
    ];
    for (const [text, values] of cases) {
      expect((await refusal(sql(text, values))).code, text).toBe('AE026');
    }
    expect(reply.answered.map((a) => a.messageId).sort()).toEqual(
      [paid.messageId, other.messageId].sort(),
    );

    // An open message is refunded only by a refund of its own payment.
    const { refund } = await requestRefund(s.tenant, {
      paymentId: other.paymentId,
      amount: money(100, 'CHF'),
      origin: 'admin',
      requestedBy: s.owner.id,
      reason: 'Kulanz',
      requestKey: null,
    });
    const foreign = await refusal(
      sql('UPDATE "messages" SET "paid_state" = \'refunded\', "refund_id" = $2 WHERE "id" = $1', [
        open.messageId,
        refund.id,
      ]),
    );
    expect(foreign.code).toBe('AE026');
    // Expired always with its refund (check messages_refund).
    const bare = await refusal(
      sql('UPDATE "messages" SET "paid_state" = \'expired\' WHERE "id" = $1', [open.messageId]),
    );
    expect(bare.code).toBe('23514');

    // A fan writes only in their own conversation; a paid message only from its paid order.
    const stranger = await createUser(ctx.client);
    expect(
      await ruleOf(
        s.tenant.message
          .create({
            data: {
              creatorId: s.creatorId,
              conversationId: free.conversationId,
              author: 'fan',
              senderId: stranger.id,
              body: 'Darf ich?',
              createdAt: later(3 * HOUR),
            },
          })
          .catch((error: unknown) => {
            throw translateDbError(error);
          }),
      ),
    ).toBe('inboxChange');
    const forged = await refusal(
      sql(
        `INSERT INTO "messages" ("id", "creator_id", "conversation_id", "author", "sender_id", "body",
           "order_id", "paid_at", "deadline_at", "paid_state", "created_at")
         VALUES (gen_random_uuid(), $1, $2, 'fan', $3, 'Gratis?', $4, $5, $6, 'open', $5)`,
        [
          s.creatorId,
          free.conversationId,
          s.fan.id,
          open.order.id,
          later(2 * HOUR + MINUTE),
          later(3 * DAY),
        ],
      ),
    );
    expect(forged.code).toBe('AE026');
  });
});

describe('reply templates', () => {
  const template = (name: string, quickSlot: number | null, templateId: string | null = null) => ({
    templateId,
    name,
    body: `Danke für deine Nachricht zu ${name}!`,
    quickSlot,
  });

  it('moves a quick reply slot to its newest holder and keeps at most 20 templates', async () => {
    const s = await scene();
    const a = await saveReplyTemplate(s.tenant, template('Danke', 1));
    const b = await saveReplyTemplate(s.tenant, template('Später', 1));
    const slots = async () =>
      Object.fromEntries((await replyTemplatesOf(s.tenant)).map((t) => [t.name, t.quickSlot]));
    expect(await slots()).toEqual({ Danke: null, Später: 1 });
    await saveReplyTemplate(s.tenant, template('Danke', 1, a.id));
    expect(await slots()).toEqual({ Danke: 1, Später: null });
    const renamed = await saveReplyTemplate(s.tenant, template('Merci', 2, a.id));
    expect(renamed).toMatchObject({ id: a.id, name: 'Merci', quickSlot: 2 });
    expect(await slots()).toEqual({ Merci: 2, Später: null });

    await expect(
      saveReplyTemplate(s.tenant, template('Zu viel', QUICK_REPLIES_MAX + 1)),
    ).rejects.toBeInstanceOf(RangeError);
    await expect(saveReplyTemplate(s.tenant, template('Null', 0))).rejects.toBeInstanceOf(
      RangeError,
    );
    await expect(
      saveReplyTemplate(s.tenant, template('Fremd', null, someUuid())),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(saveReplyTemplate(s.tenant, template('Fremd', null, 'x'))).rejects.toMatchObject({
      code: 'not_found',
    });

    for (let index = 2; index < 20; index += 1) {
      await saveReplyTemplate(s.tenant, template(`Vorlage ${index}`, null));
    }
    expect(await replyTemplatesOf(s.tenant)).toHaveLength(20);
    expect(await ruleOf(saveReplyTemplate(s.tenant, template('Nummer 21', null)))).toBe(
      'templateLimit',
    );
    expect(await deleteReplyTemplate(s.tenant, b.id)).toBe(true);
    expect(await deleteReplyTemplate(s.tenant, b.id)).toBe(false);
    expect(await deleteReplyTemplate(s.tenant, 'x')).toBe(false);
    await saveReplyTemplate(s.tenant, template('Nummer 21', 3));
    expect(await replyTemplatesOf(s.tenant)).toHaveLength(20);

    // Another creator sees and changes none of them (rule 4).
    const other = await scene();
    expect(await replyTemplatesOf(other.tenant)).toEqual([]);
    await expect(
      saveReplyTemplate(other.tenant, template('Fremd', null, a.id)),
    ).rejects.toMatchObject({ code: 'not_found' });
    expect(await deleteReplyTemplate(other.tenant, a.id)).toBe(false);
  });
});

describe('blocked fans', () => {
  it('blocks and lets a fan write again, once and for this page only', async () => {
    const s = await scene();
    await writeAsFan(s.tenant, { fanId: s.fan.id, body: 'Hallo!', at });
    expect(await blockFan(s.tenant, { userId: s.fan.id, blockedBy: s.owner.id, at })).toBe(true);
    expect(await blockFan(s.tenant, { userId: s.fan.id, blockedBy: s.owner.id, at })).toBe(false);
    expect(await isBlocked(s.tenant, s.fan.id)).toBe(true);
    expect(await isBlocked(s.tenant, 'x')).toBe(false);
    const [entry] = await inboxPage(s.tenant, { filter: 'all', now: at, after: null, limit: 10 });
    expect(entry?.blocked).toBe(true);

    const other = await scene();
    expect(await isBlocked(other.tenant, s.fan.id)).toBe(false);
    expect(await unblockFan(other.tenant, s.fan.id)).toBe(false);

    expect(await unblockFan(s.tenant, s.fan.id)).toBe(true);
    expect(await unblockFan(s.tenant, s.fan.id)).toBe(false);
    expect(await unblockFan(s.tenant, 'x')).toBe(false);
    // Only an account that exists can be blocked.
    await expect(
      blockFan(s.tenant, { userId: someUuid(), blockedBy: s.owner.id, at }),
    ).rejects.toThrow();
    expect(await isBlocked(s.tenant, s.fan.id)).toBe(false);
  });
});

describe('lists', () => {
  it('lists the inbox by latest message with its filters, and a fan’s conversations at all pages', async () => {
    const s = await scene(48);
    const [one, two, three, four] = await Promise.all(
      [0, 1, 2, 3].map(() => createUser(ctx.client)),
    );
    if (one === undefined || two === undefined || three === undefined || four === undefined) {
      throw new Error('Four fans');
    }
    await writeAsFan(s.tenant, { fanId: one.id, body: 'Nur eine Frage', at });
    await payMessage(s, later(HOUR), two.id);
    const talk = await writeAsFan(s.tenant, {
      fanId: three.id,
      body: 'Hallo!',
      at: later(2 * HOUR),
    });
    await answer(s, talk.conversationId, later(3 * HOUR));
    await payMessage(s, later(30 * HOUR), four.id);
    const now = later(30 * HOUR + MINUTE);

    const fans = async (filter: 'all' | 'paid' | 'unanswered' | 'expiring') =>
      (await inboxPage(s.tenant, { filter, now, after: null, limit: 10 })).map((e) => e.fanId);
    expect(await fans('all')).toEqual([four.id, three.id, two.id, one.id]);
    expect(await fans('unanswered')).toEqual([four.id, two.id, one.id]);
    expect(await fans('paid')).toEqual([four.id, two.id]);
    expect(await fans('expiring')).toEqual([two.id]);

    const page = await inboxPage(s.tenant, { filter: 'all', now, after: null, limit: 2 });
    expect(page.map((e) => e.fanId)).toEqual([four.id, three.id]);
    const last = page[1];
    if (last === undefined) throw new Error('Two entries');
    const next = await inboxPage(s.tenant, {
      filter: 'all',
      now,
      after: { lastMessageAt: last.lastMessageAt, id: last.id },
      limit: 2,
    });
    expect(next.map((e) => e.fanId)).toEqual([two.id, one.id]);

    const byFan = new Map(page.concat(next).map((e) => [e.fanId, e]));
    expect(byFan.get(three.id)).toMatchObject({
      fanEmail: three.email,
      fanName: null,
      blocked: false,
      hasPaid: false,
      openDeadlines: [],
      openPaid: [],
      preview: {
        author: 'creator',
        body: 'Danke für deine Nachricht!',
        paid: false,
        locked: false,
      },
    });
    expect(byFan.get(two.id)).toMatchObject({
      hasPaid: true,
      openDeadlines: [later(49 * HOUR)],
      // Images of 16.12.2026: «Bezahlt CHF 5.00» beside the deadline.
      openPaid: [{ deadlineAt: later(49 * HOUR), amount: 500, currency: 'CHF' }],
      preview: { author: 'fan', paid: true },
    });
    expect(byFan.get(four.id)?.openDeadlines).toEqual([later(78 * HOUR)]);
    expect(await openPaidMessages(s.tenant, now)).toEqual({
      count: 2,
      nextDeadline: later(49 * HOUR),
    });

    // The fan sees their conversations at every page, the unanswered as read.
    const elsewhere = await scene();
    await writeAsFan(elsewhere.tenant, { fanId: three.id, body: 'Auch hier', at: later(4 * HOUR) });
    const own = await ctx.db.inbox.conversationsOfFan(three.id, { after: null, limit: 10 });
    expect(own.map((c) => [c.creatorId, c.unread])).toEqual([
      [elsewhere.creatorId, false],
      [s.creatorId, true],
    ]);
    await markRead(s.tenant, {
      conversationId: talk.conversationId,
      side: 'fan',
      at: later(5 * HOUR),
    });
    const read = await ctx.db.inbox.conversationsOfFan(three.id, { after: null, limit: 10 });
    expect(read.find((c) => c.creatorId === s.creatorId)?.unread).toBe(false);
    expect(await ctx.db.inbox.conversationsOfFan('x', { after: null, limit: 10 })).toEqual([]);
    // Where the fan wrote, for their choice of answer e-mails (F-6).
    expect(await ctx.db.inbox.creatorsWrittenTo(three.id)).toEqual(
      [s.creatorId, elsewhere.creatorId].sort(),
    );
    expect(await ctx.db.inbox.creatorsWrittenTo(someUuid())).toEqual([]);
    expect(await ctx.db.inbox.creatorsWrittenTo('x')).toEqual([]);
    await expect(
      inboxPage(s.tenant, { filter: 'all', now, after: null, limit: 0 }),
    ).rejects.toBeInstanceOf(RangeError);
  });

  it('shows and changes one creator’s inbox for no other (rule 4)', async () => {
    const s = await scene(24);
    const paid = await payMessage(s, at);
    const other = await scene(24);
    expect(await findMessage(other.tenant, paid.messageId)).toBeNull();
    expect(await findMessage(s.tenant, 'x')).toBeNull();
    expect(await findConversation(other.tenant, paid.conversationId)).toBeNull();
    expect(await conversationOfFan(other.tenant, s.fan.id)).toBeNull();
    expect(
      await inboxPage(other.tenant, { filter: 'all', now: at, after: null, limit: 10 }),
    ).toEqual([]);
    expect(
      await messagesOf(other.tenant, {
        conversationId: paid.conversationId,
        before: null,
        limit: 10,
      }),
    ).toEqual([]);
    await expect(answer(other, paid.conversationId, later(HOUR))).rejects.toMatchObject({
      code: 'not_found',
    });
    expect(
      await expirePaidMessage(other.tenant, { messageId: paid.messageId, at: later(24 * HOUR) }),
    ).toEqual({ status: 'not_due' });
    expect(await markReminded(other.tenant, { messageId: paid.messageId, at })).toBe(false);
    expect(
      await markRead(other.tenant, { conversationId: paid.conversationId, side: 'creator', at }),
    ).toBe(false);
    expect((await findMessage(s.tenant, paid.messageId))?.paid?.state).toBe('open');
  });
});

describe('account deletion', () => {
  it('removes the texts of a deleted account, sent and waiting for payment, and keeps the messages', async () => {
    const s = await scene(72);
    const free = await writeAsFan(s.tenant, { fanId: s.fan.id, body: 'Hallo!', at });
    await blockFan(s.tenant, { userId: s.fan.id, blockedBy: s.owner.id, at });
    await muteInForum(s.tenant, {
      userId: s.fan.id,
      mutedBy: s.owner.id,
      until: later(24 * HOUR),
      at,
    });
    const waiting = await openOrder(s.tenant, {
      kind: 'message',
      priceId: inboxPrice(s),
      messageBody: 'Bezahlt gleich',
      amount: 500,
      currency: 'CHF',
      buyer: { kind: 'user', userId: s.fan.id },
      locale: 'de-CH',
    });
    await attachCheckoutSession(s.tenant, waiting.id, ref('cs_test'));

    const result = await ctx.db.deletion.deleteAccount({ userId: s.fan.id, at: later(HOUR) });
    expect(result.status).toBe('deleted');
    const audit = await ctx.client.auditLog.findFirstOrThrow({
      where: { action: 'account.deleted', targetId: s.fan.id },
      select: { metadata: true },
    });
    expect(audit.metadata).toMatchObject({ messageTexts: 2, inboxBlocks: 1, forumMutes: 1 });
    expect(await s.tenant.forumMute.count({ where: { userId: s.fan.id } })).toBe(0);
    expect((await findMessage(s.tenant, free.id))?.body).toBeNull();
    expect(
      (await s.tenant.order.findFirst({ where: { id: waiting.id }, select: { messageBody: true } }))
        ?.messageBody,
    ).toBeNull();
    expect(await isBlocked(s.tenant, s.fan.id)).toBe(false);
    const [entry] = await inboxPage(s.tenant, {
      filter: 'all',
      now: later(HOUR),
      after: null,
      limit: 10,
    });
    expect(entry).toMatchObject({ fanEmail: null, preview: { body: null } });

    // The payment arrives afterwards: the message joins without its text.
    const paid = await payOpenTestOrder(s.tenant, waiting, later(2 * HOUR));
    const message = await s.tenant.message.findFirst({
      where: { orderId: paid.id },
      select: { body: true, paidState: true },
    });
    expect(message).toEqual({ body: null, paidState: 'open' });
  });
});

describe('what a fan gets back', () => {
  it('lists paid messages and attachments among the purchases, and the conversations in the export', async () => {
    const s = await scene(72);
    const paidMessage = await payMessage(s, at);
    const picture = await readyMedia(s);
    const sold = await answer(s, paidMessage.conversationId, later(HOUR), {
      mediaId: picture.id,
      prices: [fixed(300)],
    });
    const attachmentId = sold.message.attachment?.id ?? '';
    const price = await s.tenant.price.findFirst({
      where: { attachmentId, currency: 'CHF' },
      select: { id: true },
    });
    const bought = await payTestOrder(
      s.tenant,
      {
        kind: 'attachment',
        attachmentId,
        priceId: price?.id ?? '',
        amount: 300,
        currency: 'CHF',
        buyer: { kind: 'user', userId: s.fan.id },
        locale: 'de-CH',
      },
      later(2 * HOUR),
    );
    const rude = await writeAsFan(s.tenant, {
      fanId: s.fan.id,
      body: 'Eine Nachricht, die gegen die Regeln verstösst',
      at: later(3 * HOUR),
    });
    const moderator = await ctx.client.user.create({
      data: { email: `moderator-${ref('m')}@example.test`, platformRole: 'moderator' },
    });
    await ctx.db.moderation.lock({
      target: { type: 'message', creatorId: s.creatorId, id: rude.id },
      reason: 'Die Nachricht beleidigt.',
      actorUserId: moderator.id,
      now: later(4 * HOUR),
      requestId: ref('req'),
    });
    // Someone else's conversation with the same page stays theirs.
    const other = await createUser(ctx.client);
    await writeAsFan(s.tenant, { fanId: other.id, body: 'Ich bin jemand anderes', at });

    // «Käufe»: the attachment and the message, newest first, with their receipts.
    const purchases = await ctx.db.orders.paidOf(s.fan.id, { after: null, limit: 10 });
    expect(purchases).toEqual([
      expect.objectContaining({
        id: bought.id,
        kind: 'attachment',
        attachmentId,
        postId: null,
        productId: null,
        amount: 300,
        paidAt: later(2 * HOUR),
      }),
      expect.objectContaining({
        id: paidMessage.order.id,
        kind: 'message',
        attachmentId: null,
        amount: 500,
        paymentId: paidMessage.paymentId,
      }),
    ]);

    const data = await ctx.db.privacy.personalDataOf(s.fan.id);
    expect(data?.conversations).toEqual([
      {
        id: paidMessage.conversationId,
        creatorId: s.creatorId,
        createdAt: expect.any(Date) as Date,
        lastMessageAt: later(3 * HOUR),
        messages: [
          {
            id: paidMessage.messageId,
            author: 'fan',
            body: 'Hallo, hast du einen Tipp für mich?',
            lockedAt: null,
            createdAt: at,
            paid: {
              orderId: paidMessage.order.id,
              paidAt: at,
              deadlineAt: later(72 * HOUR),
              state: 'answered',
              answeredAt: later(HOUR),
            },
            attachment: null,
          },
          {
            id: sold.message.id,
            author: 'creator',
            body: 'Danke für deine Nachricht!',
            lockedAt: null,
            createdAt: later(HOUR),
            paid: null,
            attachment: { id: attachmentId, purpose: 'image', byteSize: 8192, paid: true },
          },
          {
            id: rude.id,
            author: 'fan',
            body: null,
            lockedAt: later(4 * HOUR),
            createdAt: later(3 * HOUR),
            paid: null,
            attachment: null,
          },
        ],
      },
    ]);
    // The lock of the message they wrote, with the reason they were sent.
    expect(data?.moderation).toEqual([
      {
        kind: 'lock',
        targetType: 'message',
        targetId: rude.id,
        creatorId: s.creatorId,
        reason: 'Die Nachricht beleidigt.',
        createdAt: expect.any(Date) as Date,
        // Not appealed (F-49): the export names no appeal.
        appeal: null,
      },
    ]);
    expect(data?.addresses.has(s.creatorId)).toBe(true);
    // The team is no fan of its own page: its export holds no conversations.
    expect((await ctx.db.privacy.personalDataOf(s.owner.id))?.conversations).toEqual([]);
  });
});
