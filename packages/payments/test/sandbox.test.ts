import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createStripeProvider } from '../src/index.js';

/**
 * The adapter against Stripe's sandbox (BAUPLAN section 18: «Stripe-Testmodus
 * für das Connect-Onboarding»). It runs only with STRIPE_SANDBOX_TEST=1 and
 * a test key: either STRIPE_SECRET_KEY, or none here when the environment's
 * network secret puts the key into requests to api.stripe.com (then a
 * placeholder goes out and the proxy replaces it). A live key is refused.
 *
 *   STRIPE_SANDBOX_TEST=1 pnpm --filter @aera/payments test
 */
const enabled = process.env.STRIPE_SANDBOX_TEST === '1';
const key = process.env.STRIPE_SECRET_KEY || `sk_test_${'0'.repeat(24)}`;

describe.skipIf(!enabled)('Stripe sandbox', () => {
  if (!/^(sk|rk)_test_/.test(key)) throw new Error('The sandbox test needs a test key');
  const provider = createStripeProvider({
    secretKey: key,
    webhookSecret: null,
    connectedWebhookSecret: null,
    livemode: false,
    endpoint: null,
    testClocks: false,
  });
  const creatorId = randomUUID();

  it('opens an account, links to its onboarding and sets the payout rhythm', async () => {
    const account = await provider.createAccount({
      creatorId,
      holder: 'creator',
      country: 'CH',
      email: `sandbox-${creatorId}@example.com`,
      displayName: 'Aera Sandbox',
      locale: 'de-CH',
      idempotencyKey: `sandbox-account/${creatorId}`,
    });
    expect(account.id).toMatch(/^acct_/);
    expect(account.creatorId).toBe(creatorId);
    // Nothing given yet: Stripe waits for the holder.
    expect(account.transfers).not.toBe('active');

    const again = await provider.retrieveAccount(account.id);
    expect(again.id).toBe(account.id);

    const link = await provider.link({
      accountId: account.id,
      purpose: 'onboarding',
      refreshUrl: 'https://example.com/auszahlung/neu',
      returnUrl: 'https://example.com/einnahmen',
      idempotencyKey: `sandbox-link/${creatorId}`,
    });
    expect(link.url).toMatch(/^https:\/\//);
    expect(link.expiresAt.getTime()).toBeGreaterThan(Date.now());

    expect(
      await provider.setPayoutInterval(account.id, 'weekly', `sandbox-rhythm/${creatorId}`),
    ).toBe('weekly');
    expect(await provider.payoutInterval(account.id)).toBe('weekly');
  });

  it('opens an embedded checkout in CHF and reads it back unpaid', async () => {
    const orderId = randomUUID();
    const opened = await provider.createCheckout({
      orderId,
      creatorId,
      description: 'Aera Sandbox – Einzelkauf',
      amount: 500,
      currency: 'CHF',
      email: `sandbox-${orderId}@example.com`,
      locale: 'de-CH',
      returnUrl: 'https://example.com/kauf?session={CHECKOUT_SESSION_ID}',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      automaticTax: false,
      idempotencyKey: `sandbox-checkout/${orderId}`,
    });
    expect(opened).toMatchObject({ status: 'open', paid: false, orderId, amount: 500 });
    expect(opened.clientSecret).toEqual(expect.any(String));
    const read = await provider.retrieveCheckout(opened.id);
    expect(read).toMatchObject({ id: opened.id, status: 'open', currency: 'CHF', payment: null });
  });
});
