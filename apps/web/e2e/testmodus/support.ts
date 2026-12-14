import { expect, type FrameLocator, type Locator, type Page } from '@playwright/test';
import { createPrismaClient } from '@aera/db';
import { createTestModeTools, type TestModeTools } from '@aera/payments/test-mode';
import { openPage, setUpSecondFactor, type Creator } from '../support/creator';
import { pollGet } from '../support/poll';

/**
 * The tests against Stripe's test mode (BAUPLAN section 29, part 7; F-82).
 * Everything runs as in the other browser tests, but with Stripe itself:
 * its embedded checkout in the browser, its events through the Stripe CLI,
 * and each fan's customer on a test clock (STRIPE_TEST_CLOCKS). What a
 * person does at Stripe beside the product (giving the account its details,
 * moving time on) the tests do with the sandbox's own key.
 */

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const DAY_MS = 86_400_000;

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set`);
  return value;
}

let shared: TestModeTools | undefined;

/** The sandbox at Stripe, with the key the services use. */
export function stripeSandbox(): TestModeTools {
  shared ??= createTestModeTools(env('STRIPE_SECRET_KEY'));
  return shared;
}

const headersOf = (creator: Creator) => ({ 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN });

/** The Stripe account Aera opened for the creator. */
async function providerAccountOf(creatorId: string): Promise<string> {
  const db = createPrismaClient(env('DATABASE_URL'), { maxConnections: 1 });
  try {
    const account = await db.payoutAccount.findFirst({
      where: { creatorId },
      orderBy: { createdAt: 'desc' },
      select: { providerAccountId: true },
    });
    if (account === null) throw new Error(`No payout account for ${creatorId}`);
    return account.providerAccountId;
  } finally {
    await db.$disconnect();
  }
}

/**
 * Sets the payout up as a creator does, at Stripe itself: Aera opens the
 * account and its onboarding link; instead of Stripe's form the sandbox gets
 * Stripe's test values; then Aera reads the account, as after the way back.
 */
export async function setUpPayoutAtStripe(page: Page, creator: Creator): Promise<void> {
  const base = `/v1/creators/${creator.creatorId}/payouts`;
  const link = await page.request.post(`${base}/link`, {
    headers: headersOf(creator),
    data: { country: 'CH', returnTo: 'page' },
  });
  expect(link.status(), `POST payouts/link: ${await link.text()}`).toBe(200);
  const { url } = (await link.json()) as { url: string };
  expect(new URL(url).hostname).toMatch(/(^|\.)stripe\.com$/);
  await stripeSandbox().activateAccount(await providerAccountOf(creator.creatorId));
  await expect
    .poll(
      async () => {
        const sync = await page.request.post(`${base}/sync`, { headers: headersOf(creator) });
        if (!sync.ok()) return `sync ${sync.status()}`;
        return ((await sync.json()) as { ready: boolean }).ready ? 'ready' : 'waiting';
      },
      { message: 'Aera sees the payout ready', timeout: 60_000, intervals: [2_000] },
    )
    .toBe('ready');
}

export interface TestModeScene {
  readonly creator: Creator;
  readonly tier: { readonly id: string; readonly name: string; readonly amount: number };
  readonly post: { readonly title: string; readonly free: string; readonly locked: string };
}

/** A live page with one tier at CHF 5 a month and a post for members. */
export async function testModeScene(page: Page, label: string): Promise<TestModeScene> {
  const creator = await openPage(page, label, {
    noOffer: true,
    areas: { off: ['tips', 'shop'] },
  });
  await setUpSecondFactor(page, creator);
  await setUpPayoutAtStripe(page, creator);
  const tier = { name: 'Fan', amount: 500 };
  const created = await page.request.post(`/v1/creators/${creator.creatorId}/tiers`, {
    headers: headersOf(creator),
    data: {
      kind: 'paid',
      name: tier.name,
      benefits: ['Alle Beiträge für Mitglieder'],
      seatLimit: null,
      prices: [{ currency: 'CHF', interval: 'month', amount: tier.amount, converted: false }],
    },
  });
  expect(created.status(), `POST tier: ${await created.text()}`).toBe(201);
  const tierId = ((await created.json()) as { id: string }).id;
  const post = {
    title: 'Aus dem Proberaum',
    free: 'Wir haben das Set für die Tour umgestellt.',
    locked: 'Der neue Schluss: zwei Minuten nur Schlagzeug, dann alle zusammen.',
  };
  const written = await page.request.post(`/v1/creators/${creator.creatorId}/posts`, {
    headers: headersOf(creator),
    data: {
      kind: 'text',
      title: post.title,
      body: { free: post.free, locked: post.locked },
      media: [],
      pollOptions: [],
      linkUrl: null,
      access: { audience: 'members', tierIds: [], single: false, later: null },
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
  expect(written.status(), `POST post: ${await written.text()}`).toBe(201);
  const publish = await page.request.post(`/v1/creators/${creator.creatorId}/page/publish`, {
    headers: headersOf(creator),
  });
  expect(publish.status(), `publish: ${await publish.text()}`).toBe(200);
  return { creator, tier: { id: tierId, ...tier }, post };
}

/** Stripe's embedded checkout inside `container` (a dialog or the payment page). */
export function stripeCheckout(container: Locator): FrameLocator {
  return container.frameLocator('iframe[name^="embedded-checkout"], iframe[src*="stripe.com"]');
}

/** Stripe's test cards (docs.stripe.com/testing). */
export const TEST_CARDS = {
  /** Succeeds. */
  visa: '4242424242424242',
} as const;

/**
 * Pays in Stripe's embedded checkout with a test card: picks the card if
 * Stripe offers several ways, fills it in and confirms.
 */
export async function payWithTestCard(container: Locator, card: string): Promise<void> {
  const checkout = stripeCheckout(container);
  const number = checkout.locator('#cardNumber');
  const cardOption = checkout
    .locator(
      '[data-testid="card-accordion-item-button"], #payment-method-accordion-item-title-card',
    )
    .first();
  // With TWINT on, Stripe lists the ways to pay; the card is one of them.
  await expect(number.or(cardOption)).toBeVisible({ timeout: 60_000 });
  if (!(await number.isVisible())) await cardOption.click();
  await number.fill(card);
  await checkout.locator('#cardExpiry').fill('12 / 34');
  await checkout.locator('#cardCvc').fill('123');
  const name = checkout.locator('#billingName');
  if (await name.isVisible()) await name.fill('Jenny Rosen');
  const postal = checkout.locator('#billingPostalCode');
  if (await postal.isVisible()) await postal.fill('8001');
  await checkout
    .locator('[data-testid="hosted-payment-submit-button"], button[type="submit"]')
    .first()
    .click();
}

/** The fan's account id, from the session of `page`. */
export async function userIdOf(page: Page): Promise<string> {
  const response = await page.request.get(`${WEB_ORIGIN}/v1/auth/session`);
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { user: { id: string } }).user.id;
}

/** The test clock of the fan signed in on `page`, once Aera made the customer. */
export async function clockOfFan(page: Page): Promise<string> {
  const userId = await userIdOf(page);
  let id: string | null = null;
  await expect
    .poll(async () => (id = (await stripeSandbox().clockOf(userId, 'CHF'))?.id ?? null), {
      message: 'the fan’s test clock',
      timeout: 30_000,
    })
    .not.toBeNull();
  return id as unknown as string;
}

/** A membership as «Mitgliedschaften» show it (GET /v1/me/subscriptions). */
export interface MineSeen {
  readonly id: string;
  readonly status: string;
  readonly tierName: string;
  readonly pause: { readonly at: string; readonly resumeAt: string | null } | null;
}

/** Waits until Aera has taken Stripe's events up for the fan signed in on `page`. */
export async function untilAera(
  page: Page,
  membershipId: string,
  is: (seen: MineSeen) => boolean,
  message: string,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const response = await pollGet(page.request, `${WEB_ORIGIN}/v1/me/subscriptions`);
        if (response === null || !response.ok()) return false;
        const { memberships } = (await response.json()) as { memberships: MineSeen[] };
        const seen = memberships.find((membership) => membership.id === membershipId);
        return seen !== undefined && is(seen);
      },
      // Stripe's events take their way through the CLI to the API and the worker.
      { message, timeout: 90_000, intervals: [2_000] },
    )
    .toBe(true);
}

/** Moves the clock a day past `at`, so that what Stripe plans for then has happened. */
export async function movePast(clockId: string, at: Date): Promise<void> {
  await stripeSandbox().advanceClock(clockId, new Date(at.getTime() + DAY_MS));
}

/**
 * Pays with TWINT in Stripe's embedded checkout: Stripe sends the browser to
 * its test page, where the payment is confirmed, and then back to Aera.
 */
export async function payWithTestTwint(page: Page, container: Locator): Promise<void> {
  const checkout = stripeCheckout(container);
  const twint = checkout
    .locator(
      '[data-testid="twint-accordion-item-button"], #payment-method-accordion-item-title-twint',
    )
    .first();
  await expect(twint).toBeVisible({ timeout: 60_000 });
  await twint.click();
  await checkout
    .locator('[data-testid="hosted-payment-submit-button"], button[type="submit"]')
    .first()
    .click();
  // Stripe's page for test payments that leave the site.
  const authorize = page
    .getByRole('link', { name: /authori[sz]e test payment/i })
    .or(page.getByRole('button', { name: /authori[sz]e test payment/i }));
  await expect(authorize).toBeVisible({ timeout: 60_000 });
  await authorize.click();
}
