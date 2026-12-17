import { describe, expect, it } from 'vitest';
import { addMonths } from '@aera/domain';
import { ProviderError } from '../src/index.js';
import { createMemoryProvider } from '../src/testing.js';

/** The memory provider the apps test with keeps to what Stripe does (section 20). */

const CREATOR = '0193b5a0-0000-7000-8000-000000000001';

async function joined(method: 'card' | 'twint' = 'card', trialDays: number | null = null) {
  const provider = createMemoryProvider();
  const customerId = await provider.createCustomer({
    userId: 'user-1',
    currency: 'CHF',
    email: 'fan@example.test',
    locale: 'de-CH',
    idempotencyKey: 'customer/user-1/CHF',
  });
  const price = await provider.createPlanPrice({
    priceId: 'aera-price-1',
    tierId: 'aera-tier-1',
    creatorId: CREATOR,
    name: 'Supporter',
    amount: 500,
    currency: 'CHF',
    interval: 'month',
    idempotencyKey: 'price/aera-price-1',
  });
  const checkout = await provider.createMembershipCheckout({
    subscriptionId: 'membership-1',
    creatorId: CREATOR,
    customerId,
    providerPriceId: price,
    locale: 'de-CH',
    returnUrl: 'https://example.test/r',
    expiresAt: new Date(Date.now() + 3600_000),
    automaticTax: false,
    excludeTwint: false,
    discount: null,
    trialDays,
    idempotencyKey: 'membership-checkout/1',
  });
  const result = provider.completeMembershipCheckout(checkout.id, {
    kind: 'paid',
    method,
    at: new Date('2026-12-12T09:00:00.000Z'),
  });
  if (result.subscription === null || result.invoice === null) throw new Error('Not joined');
  return {
    provider,
    customerId,
    price,
    checkout: result.checkout,
    subscription: result.subscription,
    invoice: result.invoice,
  };
}

describe('the memory provider for memberships', () => {
  it('joins through the checkout, once per key, and books the first invoice', async () => {
    const { provider, checkout, subscription, invoice, customerId, price } = await joined();
    expect(checkout).toMatchObject({
      status: 'complete',
      paid: true,
      subscriptionId: 'membership-1',
      providerSubscriptionId: subscription.id,
    });
    expect(subscription).toMatchObject({
      status: 'active',
      subscriptionId: 'membership-1',
      periodStart: new Date('2026-12-12T09:00:00.000Z'),
      periodEnd: new Date('2027-01-12T09:00:00.000Z'),
    });
    expect(invoice).toMatchObject({
      status: 'paid',
      billingReason: 'subscription_create',
      amountPaid: 500,
      payment: { method: 'card', mandateId: null },
    });
    expect(await provider.retrieveInvoice(invoice.id)).toEqual(invoice);
    expect(
      await provider.createCustomer({
        userId: 'user-1',
        currency: 'CHF',
        email: 'fan@example.test',
        locale: 'de-CH',
        idempotencyKey: 'customer/user-1/CHF',
      }),
    ).toBe(customerId);
    expect(provider.planPrices.get(price)?.amount).toBe(500);
    expect(() => provider.completeMembershipCheckout(checkout.id, { kind: 'paid' })).toThrow();
  });

  it('moves the next payment a month later with an invoice of nothing (F-92, point 4)', async () => {
    const { provider, subscription } = await joined('card');
    const due = subscription.periodEnd as Date;
    const until = addMonths(due, 1);
    const moved = await provider.moveNextPayment({
      id: subscription.id,
      until,
      idempotencyKey: 'gift/1',
    });
    expect(moved).toMatchObject({
      status: 'trialing',
      periodEnd: until,
      trialEnd: until,
      giftUntil: until,
    });
    expect(await provider.retrieveInvoice(moved.latestInvoiceId as string)).toMatchObject({
      status: 'paid',
      total: 0,
      amountPaid: 0,
      billingReason: 'subscription_update',
      periodEnd: until,
    });
    // A retry changes nothing; an earlier day is refused.
    expect(
      await provider.moveNextPayment({ id: subscription.id, until, idempotencyKey: 'gift/1' }),
    ).toEqual(moved);
    await expect(
      provider.moveNextPayment({ id: subscription.id, until: due, idempotencyKey: 'gift/2' }),
    ).rejects.toThrow(/later day/);
    const renewed = provider.renew(subscription.id);
    expect(renewed.subscription).toMatchObject({ status: 'active', periodStart: until });
    expect(renewed.invoice).toMatchObject({ amountPaid: 500, periodStart: until });
  });

  it('moves no payment past a planned change', async () => {
    const { provider, subscription } = await joined('card');
    await provider.schedulePause({ id: subscription.id, months: 1, idempotencyKey: 'pause/1' });
    await expect(
      provider.moveNextPayment({
        id: subscription.id,
        until: addMonths(subscription.periodEnd as Date, 1),
        idempotencyKey: 'gift/3',
      }),
    ).rejects.toThrow(/planned change/);
  });

  it('begins a trial with an invoice of nothing and charges the price when it ends (F-92)', async () => {
    const { provider, checkout, subscription, invoice, customerId, price } = await joined(
      'card',
      7,
    );
    expect(checkout).toMatchObject({ status: 'complete', amount: 0 });
    const end = new Date('2026-12-19T09:00:00.000Z');
    expect(subscription).toMatchObject({ status: 'trialing', periodEnd: end, trialEnd: end });
    expect(invoice).toMatchObject({ status: 'paid', total: 0, amountPaid: 0, payment: null });
    const renewed = provider.renew(subscription.id);
    expect(renewed.subscription).toMatchObject({
      status: 'active',
      periodStart: end,
      trialEnd: end,
    });
    expect(renewed.invoice).toMatchObject({
      billingReason: 'subscription_cycle',
      amountPaid: 500,
      periodStart: end,
    });
    // A stored payment method: the same trial without a checkout.
    const direct = await provider.createSubscription({
      subscriptionId: 'membership-2',
      creatorId: CREATOR,
      customerId,
      providerPriceId: price,
      paymentMethodId: 'pm_saved',
      automaticTax: false,
      trialDays: 1,
      idempotencyKey: 'subscription/membership-2',
    });
    expect(direct.status).toBe('trialing');
    expect(direct.trialEnd).not.toBeNull();
  });

  it('keeps one TWINT mandate and charges it for a second membership (criterion 3)', async () => {
    const { provider, subscription, invoice, customerId, price } = await joined('twint');
    const mandateId = invoice.payment?.mandateId ?? '';
    expect(await provider.retrieveMandate(mandateId)).toMatchObject({
      status: 'active',
      type: 'twint',
      paymentMethodId: subscription.paymentMethodId,
    });
    const second = await provider.createSubscription({
      subscriptionId: 'membership-2',
      creatorId: CREATOR,
      customerId,
      providerPriceId: price,
      paymentMethodId: subscription.paymentMethodId ?? '',
      automaticTax: false,
      idempotencyKey: 'subscription/2',
    });
    expect(second.status).toBe('active');
    const paid = await provider.retrieveInvoice(second.latestInvoiceId ?? '');
    expect(paid.payment).toMatchObject({ method: 'twint', mandateId });
    expect((await provider.retrieveSubscription(subscription.id)).status).toBe('active');
  });

  it('pauses from the end of the period and resumes on payment (criterion 6)', async () => {
    const { provider, subscription } = await joined();
    const planned = await provider.schedulePause({
      id: subscription.id,
      months: 1,
      idempotencyKey: 'pause/1',
    });
    expect(planned.schedule?.pause).toMatchObject({
      pausesAt: subscription.periodEnd,
      resumesAt: new Date('2027-02-12T09:00:00.000Z'),
    });
    const paused = provider.startPause(subscription.id);
    expect(paused.status).toBe('paused');
    const { subscription: resumed, invoice } = provider.finishPause(subscription.id);
    expect(resumed).toMatchObject({
      status: 'active',
      periodStart: new Date('2027-02-12T09:00:00.000Z'),
    });
    expect(invoice.status).toBe('paid');
    await expect(
      provider.schedulePause({ id: subscription.id, months: 4, idempotencyKey: 'pause/2' }),
    ).rejects.toThrow(RangeError);
  });

  it('lifts a planned pause, resumes early, and refuses without a pause', async () => {
    const { provider, subscription } = await joined();
    await provider.schedulePause({ id: subscription.id, months: 2, idempotencyKey: 'p' });
    expect(
      (await provider.endPause({ id: subscription.id, idempotencyKey: 'l' })).schedule,
    ).toBeNull();
    await expect(
      provider.endPause({ id: subscription.id, idempotencyKey: 'l2' }),
    ).rejects.toMatchObject({ code: 'no_pause' });
    await provider.schedulePause({ id: subscription.id, months: 2, idempotencyKey: 'p2' });
    provider.startPause(subscription.id);
    provider.declineNextPayment();
    const waiting = await provider.endPause({ id: subscription.id, idempotencyKey: 'r' });
    expect(waiting).toMatchObject({
      status: 'paused',
      schedule: { pause: { resumeStatus: 'pending' } },
    });
  });

  it('changes now with a waiting payment, or at the end of the period', async () => {
    const { provider, subscription, customerId } = await joined();
    const gold = await provider.createPlanPrice({
      priceId: 'aera-price-2',
      tierId: 'aera-tier-2',
      creatorId: CREATOR,
      name: 'Gold',
      amount: 1500,
      currency: 'CHF',
      interval: 'month',
      idempotencyKey: 'price/aera-price-2',
    });
    expect(customerId).toMatch(/^cus_mem/);
    provider.declineNextPayment();
    const waiting = await provider.changeSubscriptionNow({
      id: subscription.id,
      priceId: gold,
      idempotencyKey: 'up/1',
    });
    expect(waiting.pendingChange?.priceId).toBe(gold);
    expect(waiting.priceId).toBe(subscription.priceId);
    expect(provider.settlePendingChange(subscription.id, true).priceId).toBe(gold);
    const open = await provider.retrieveInvoice(waiting.latestInvoiceId ?? '');
    expect(open).toMatchObject({ total: 1000 });
    const planned = await provider.scheduleSubscriptionChange({
      id: subscription.id,
      priceId: subscription.priceId ?? '',
      interval: 'month',
      idempotencyKey: 'down/1',
    });
    expect(planned.schedule?.change?.priceId).toBe(subscription.priceId);
    const { subscription: changed } = provider.applyScheduledChange(subscription.id);
    expect(changed).toMatchObject({ priceId: subscription.priceId, schedule: null });
  });

  it('cancels at the end or now, continues, discounts and moves the payment method', async () => {
    const { provider, subscription } = await joined();
    const cancelled = await provider.cancelSubscription({
      id: subscription.id,
      at: 'period_end',
      idempotencyKey: 'c',
    });
    expect(cancelled.cancelAt).toEqual(subscription.periodEnd);
    expect((await provider.undoCancel({ id: subscription.id, idempotencyKey: 'u' })).cancelAt).toBe(
      null,
    );
    const discounted = await provider.applyDiscount({
      id: subscription.id,
      percent: 30,
      months: 2,
      idempotencyKey: 'd',
    });
    expect(discounted.couponIds).toEqual(['aera-retention-30-2']);
    expect(provider.renew(subscription.id).invoice.total).toBe(350);
    expect(
      (
        await provider.setPaymentMethod({
          id: subscription.id,
          paymentMethodId: 'pm_x',
          idempotencyKey: 's',
        })
      ).paymentMethodId,
    ).toBe('pm_x');
    await provider.cancelSubscription({
      id: subscription.id,
      at: 'period_end',
      idempotencyKey: 'c2',
    });
    expect(provider.endCancelled(subscription.id).status).toBe('canceled');
    const now = await provider.cancelSubscription({
      id: subscription.id,
      at: 'now',
      idempotencyKey: 'n',
    });
    expect(now.status).toBe('canceled');
  });

  it('falls past due when a renewal fails, and fails calls on request', async () => {
    const { provider, subscription } = await joined();
    expect(provider.renew(subscription.id, { fails: true })).toMatchObject({
      subscription: { status: 'past_due' },
      invoice: { status: 'open', payment: null },
    });
    provider.failNext('retrieveSubscription', new ProviderError('unavailable', 'down'));
    await expect(provider.retrieveSubscription(subscription.id)).rejects.toThrow('down');
    await expect(provider.retrieveSubscription('sub_missing')).rejects.toMatchObject({
      code: 'resource_missing',
    });
    await expect(provider.retrieveMandate('mandate_missing')).rejects.toThrow(ProviderError);
    await expect(provider.retrieveInvoice('in_missing')).rejects.toThrow(ProviderError);
  });

  it('lets a membership checkout expire', async () => {
    const provider = createMemoryProvider();
    const price = await provider.createPlanPrice({
      priceId: 'p',
      tierId: 't',
      creatorId: CREATOR,
      name: 'S',
      amount: 500,
      currency: 'CHF',
      interval: 'year',
      idempotencyKey: 'price/p',
    });
    const checkout = await provider.createMembershipCheckout({
      subscriptionId: 'membership-3',
      creatorId: CREATOR,
      customerId: 'cus_x',
      providerPriceId: price,
      locale: 'en',
      returnUrl: 'https://example.test/r',
      expiresAt: new Date(Date.now() + 3600_000),
      automaticTax: false,
      excludeTwint: true,
      idempotencyKey: 'membership-checkout/3',
    });
    expect(provider.completeMembershipCheckout(checkout.id, { kind: 'expired' })).toMatchObject({
      checkout: { status: 'expired', clientSecret: null },
      subscription: null,
    });
  });

  it('recovers a failed renewal: new method, retry, confirmation (section 21)', async () => {
    const { provider, subscription, customerId } = await joined();
    const failed = provider.renew(subscription.id, {
      fails: true,
      failureCode: 'insufficient_funds',
      at: new Date('2027-01-12T09:00:00.000Z'),
    });
    expect(failed.subscription.status).toBe('past_due');
    expect(failed.invoice).toMatchObject({
      status: 'open',
      attemptCount: 1,
      nextAttemptAt: new Date('2027-01-15T09:00:00.000Z'),
      attempt: { state: 'failed', failureCode: 'insufficient_funds' },
    });

    // The stored card keeps failing; the provider's retries tell it.
    provider.setMethodBehaviour(subscription.paymentMethodId ?? '', 'declines');
    const again = provider.retryInvoice(failed.invoice.id, {
      at: new Date('2027-01-15T09:00:00.000Z'),
    });
    expect(again.invoice).toMatchObject({
      attemptCount: 2,
      nextAttemptAt: new Date('2027-01-18T09:00:00.000Z'),
    });
    expect(provider.retryInvoice(failed.invoice.id, { last: true }).invoice).toMatchObject({
      attemptCount: 3,
      nextAttemptAt: null,
    });
    expect(
      await provider.payInvoice({
        id: failed.invoice.id,
        paymentMethodId: null,
        mandateId: null,
        onSession: true,
        idempotencyKey: 'retry/1',
      }),
    ).toMatchObject({ outcome: 'declined', declineCode: 'card_declined' });

    // A new card that wants 3-D Secure: confirmed on the page, failed off it.
    const setup = await provider.createRecoveryCheckout({
      recoveryId: 'recovery-1',
      creatorId: CREATOR,
      customerId,
      currency: 'CHF',
      locale: 'de-CH',
      returnUrl: 'https://example.test/zahlung',
      expiresAt: new Date(Date.now() + 3600_000),
      excludeTwint: false,
      idempotencyKey: 'recovery/1',
    });
    expect(setup).toMatchObject({
      status: 'open',
      recoveryId: 'recovery-1',
      subscriptionId: null,
      setup: { succeeded: false },
    });
    expect(await provider.retrieveCheckout(setup.id)).toEqual(setup);
    const done = provider.completeRecoveryCheckout(setup.id, {
      kind: 'set_up',
      behaviour: 'needs_action',
    });
    const method = done.setup?.paymentMethodId ?? '';
    expect(done).toMatchObject({ status: 'complete', setup: { succeeded: true, mandateId: null } });
    expect(
      await provider.payInvoice({
        id: failed.invoice.id,
        paymentMethodId: method,
        mandateId: null,
        onSession: false,
        idempotencyKey: 'pay/off',
      }),
    ).toMatchObject({ outcome: 'declined', declineCode: 'authentication_required' });
    const waiting = await provider.payInvoice({
      id: failed.invoice.id,
      paymentMethodId: method,
      mandateId: null,
      onSession: true,
      idempotencyKey: 'pay/on',
    });
    expect(waiting).toMatchObject({
      outcome: 'requires_action',
      invoice: { clientSecret: failed.invoice.clientSecret, attempt: { state: 'requires_action' } },
    });
    expect(() => provider.confirmInvoicePayment(subscription.latestInvoiceId ?? '', true)).toThrow(
      'waits for no confirmation',
    );
    expect(provider.confirmInvoicePayment(failed.invoice.id, false).invoice.attempt).toEqual({
      state: 'failed',
      failureCode: 'payment_intent_authentication_failure',
    });
    await provider.payInvoice({
      id: failed.invoice.id,
      paymentMethodId: method,
      mandateId: null,
      onSession: true,
      idempotencyKey: 'pay/on/2',
    });
    await provider.setPaymentMethod({
      id: subscription.id,
      paymentMethodId: method,
      idempotencyKey: 'm',
    });
    const paid = provider.confirmInvoicePayment(failed.invoice.id, true);
    expect(paid.invoice).toMatchObject({
      status: 'paid',
      clientSecret: null,
      attempt: null,
      nextAttemptAt: null,
      payment: { paymentMethodId: method, method: 'card' },
    });
    expect(paid.subscription.status).toBe('active');
    expect(
      await provider.payInvoice({
        id: failed.invoice.id,
        paymentMethodId: null,
        mandateId: null,
        onSession: true,
        idempotencyKey: 'pay/again',
      }),
    ).toMatchObject({ outcome: 'paid', invoice: { status: 'paid' } });
    expect(() => provider.retryInvoice(failed.invoice.id)).toThrow('is not open');
  });

  it('pays with a new TWINT mandate, ends the earlier one, and lets a recovery checkout expire', async () => {
    const { provider, subscription, customerId } = await joined('twint');
    const earlier = [...provider.mandates.values()][0];
    const failed = provider.renew(subscription.id, { fails: true });
    const input = {
      recoveryId: 'recovery-2',
      creatorId: CREATOR,
      customerId,
      currency: 'CHF',
      locale: 'en' as const,
      returnUrl: 'https://example.test/zahlung',
      expiresAt: new Date(Date.now() + 3600_000),
      excludeTwint: false,
    };
    const setup = await provider.createRecoveryCheckout({ ...input, idempotencyKey: 'r/1' });
    const done = provider.completeRecoveryCheckout(setup.id, { kind: 'set_up', method: 'twint' });
    expect(provider.mandates.get(earlier?.id ?? '')?.status).toBe('inactive');
    const mandateId = done.setup?.mandateId ?? '';
    expect(provider.mandates.get(mandateId)).toMatchObject({ status: 'active', type: 'twint' });
    const result = await provider.payInvoice({
      id: failed.invoice.id,
      paymentMethodId: done.setup?.paymentMethodId ?? null,
      mandateId,
      onSession: true,
      idempotencyKey: 'pay/twint',
    });
    expect(result).toMatchObject({
      outcome: 'paid',
      invoice: { payment: { method: 'twint', mandateId } },
    });
    // The subscription still names its old method until Aera moves it.
    expect((await provider.retrieveSubscription(subscription.id)).status).toBe('active');
    expect(() => provider.completeRecoveryCheckout(setup.id, { kind: 'expired' })).toThrow(
      'no open recovery checkout',
    );

    const other = await provider.createRecoveryCheckout({ ...input, idempotencyKey: 'r/2' });
    expect(provider.completeRecoveryCheckout(other.id, { kind: 'expired' })).toMatchObject({
      status: 'expired',
      clientSecret: null,
    });
    const membership = provider.membershipCheckoutInputs.keys().next().value ?? '';
    expect(() => provider.completeRecoveryCheckout(membership, { kind: 'expired' })).toThrow(
      'no open recovery checkout',
    );
  });

  it('declines the next payment on request, and refuses an invoice that is not open', async () => {
    const { provider, subscription } = await joined();
    const failed = provider.renew(subscription.id, { fails: true });
    provider.declineNextPayment();
    expect(
      await provider.payInvoice({
        id: failed.invoice.id,
        paymentMethodId: null,
        mandateId: null,
        onSession: true,
        idempotencyKey: 'a',
      }),
    ).toMatchObject({ outcome: 'declined' });
    const voided = await provider.voidInvoice({ id: failed.invoice.id, idempotencyKey: 'v' });
    expect(voided).toMatchObject({ status: 'void', attempt: null, nextAttemptAt: null });
    await expect(
      provider.payInvoice({
        id: failed.invoice.id,
        paymentMethodId: null,
        mandateId: null,
        onSession: true,
        idempotencyKey: 'b',
      }),
    ).rejects.toMatchObject({ kind: 'rejected', code: 'invoice_not_open' });
    await expect(
      provider.payInvoice({
        id: 'in_missing',
        paymentMethodId: null,
        mandateId: null,
        onSession: true,
        idempotencyKey: 'c',
      }),
    ).rejects.toBeInstanceOf(ProviderError);
  });
});
