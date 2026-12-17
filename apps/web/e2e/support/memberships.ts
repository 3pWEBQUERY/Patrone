import { expect, type Locator, type Page } from '@playwright/test';
import { openPage, pageOrigin, setUpSecondFactor, type Creator } from './creator';
import { hydrated } from './hydration';
import { pollGet } from './poll';
import { setUpPayout } from './shop';
import { PAY_WITH } from './stripe-js';

/**
 * A live page with members (BAUPLAN section 20): two paid tiers, a post for
 * members, the payout set up at the Stripe stand-in. Joining goes through
 * the page as a fan would; the stand-in's clock moves a membership on to its
 * next payment or the end of a pause. Only for tests.
 */

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const STRIPE = 'http://127.0.0.1:4466';

const headersOf = (creator: Creator) => ({ 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN });

export interface SceneTier {
  readonly id: string;
  readonly name: string;
  /** Rappen a month. */
  readonly amount: number;
}

export interface MembershipScene {
  readonly creator: Creator;
  /** CHF 5 a month. */
  readonly fan: SceneTier;
  /** CHF 9 a month. */
  readonly backstage: SceneTier;
  readonly post: {
    readonly id: string;
    readonly title: string;
    readonly free: string;
    readonly locked: string;
  };
}

async function createTier(
  page: Page,
  creator: Creator,
  name: string,
  amount: number,
  benefits: readonly string[],
): Promise<SceneTier> {
  const response = await page.request.post(`/v1/creators/${creator.creatorId}/tiers`, {
    headers: headersOf(creator),
    data: {
      kind: 'paid',
      name,
      benefits,
      seatLimit: null,
      prices: [{ currency: 'CHF', interval: 'month', amount, converted: false }],
    },
  });
  expect(response.status(), `POST tier ${name}`).toBe(201);
  return { id: ((await response.json()) as { id: string }).id, name, amount };
}

/** The page of {@link MembershipScene}, live; the creator stays signed in on `page`. */
export async function membershipScene(page: Page, label: string): Promise<MembershipScene> {
  // Music without shop and tips: the page sells memberships only.
  const creator = await openPage(page, label, {
    noOffer: true,
    areas: { off: ['tips', 'shop'] },
  });
  await setUpSecondFactor(page, creator);
  await setUpPayout(page, creator);
  const fan = await createTier(page, creator, 'Fan', 500, ['Alle Beiträge für Mitglieder']);
  const backstage = await createTier(page, creator, 'Backstage', 900, [
    'Alle Beiträge für Mitglieder',
    'Proben und Skizzen',
  ]);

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
  expect(written.status(), 'POST post').toBe(201);
  const postId = ((await written.json()) as { id: string }).id;

  const publish = await page.request.post(`/v1/creators/${creator.creatorId}/page/publish`, {
    headers: headersOf(creator),
  });
  expect(publish.status(), 'publish').toBe(200);
  return { creator, fan, backstage, post: { id: postId, ...post } };
}

/** A tier's card on the fan view, found by its name. */
export function tierCard(page: Page, name: string): Locator {
  return (
    page
      .locator('#sec-membership')
      .getByRole('heading', { name, level: 3, exact: true })
      // The heading stands in the card's head, beside «Beliebt» (F-91).
      .locator('../..')
  );
}

/** The card of a post in «Beiträge», found by its title. */
export function postCard(page: Page, title: string): Locator {
  return page.locator('#sec-posts article:not([data-teaser])', {
    has: page.getByRole('heading', { name: title, level: 3, exact: true }),
  });
}

/** The short card of a post on «Start» (F-91), found by its title. */
export function postTeaserCard(page: Page, title: string): Locator {
  return page.locator('#sec-posts article[data-teaser]', {
    has: page.getByRole('heading', { name: title, level: 3, exact: true }),
  });
}

/** The post's card on «Start» is open: shown, without a lock on its picture. */
export async function expectTeaserOpen(page: Page, title: string, timeout?: number) {
  const teaser = postTeaserCard(page, title);
  await expect(teaser).toBeVisible();
  await expect(teaser.locator('[data-lock]')).toHaveCount(
    0,
    timeout === undefined ? {} : { timeout },
  );
}

/**
 * A signed-in fan joins a tier on the page with a monthly price only: the
 * dialog goes to the payment at once, and `way` pays it at the stand-in.
 * Returns once the dialog welcomes the fan; the id is the membership's.
 */
export async function joinOnPage(
  page: Page,
  scene: Pick<MembershipScene, 'creator'>,
  tier: Pick<SceneTier, 'name'>,
  way: 'card' | 'secureCard',
): Promise<string> {
  await page.goto(`${pageOrigin(scene.creator.address)}/`);
  const join = tierCard(page, tier.name).getByRole('button', { name: 'Beitreten' });
  await hydrated(join);
  const opened = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/v1/creators/${scene.creator.creatorId}/subscriptions`) &&
      response.request().method() === 'POST',
  );
  await join.click();
  const dialog = page.getByRole('dialog', { name: 'Mitglied werden' });
  const membershipId = ((await (await opened).json()) as { subscriptionId: string }).subscriptionId;
  await dialog
    .getByRole('group', { name: 'Zahlung' })
    .getByRole('button', { name: PAY_WITH[way], exact: true })
    .click();
  await expect(page.getByRole('dialog', { name: 'Willkommen als Mitglied' })).toBeVisible();
  return membershipId;
}

/** What the Stripe stand-in knows of a membership (apps/api/test/e2e-stripe-billing.ts). */
export interface StandInMembership {
  readonly status: string;
  readonly amount: number;
  readonly interval: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly cancelAt: string | null;
  readonly method: string | null;
  /** The subscription's payment method; a new one after a recovery (section 21). */
  readonly methodId: string | null;
  /** Whether that method refuses payments (POST /e2e/billing/decline). */
  readonly declining: boolean;
  readonly mandate: { readonly id: string; readonly status: string | null } | null;
  readonly pause: {
    readonly pausesAt: string;
    readonly pauseStatus: string;
    readonly resumesAt: string;
    readonly resumeStatus: string;
  } | null;
  readonly pending: boolean;
  readonly discount: { readonly percentOff: number; readonly until: string | null } | null;
  readonly invoices: readonly {
    readonly id: string;
    readonly status: string;
    readonly billingReason: string;
    readonly total: number;
    /** The first attempt and Stripe's retries (section 21). */
    readonly attemptCount: number;
    /** The next retry of an open invoice; null when none is left. */
    readonly nextAttempt: string | null;
  }[];
}

export async function standInState(page: Page, membershipId: string): Promise<StandInMembership> {
  const response = await page.request.get(`${STRIPE}/e2e/billing/state?membership=${membershipId}`);
  expect(response.ok(), `stand-in state: ${response.status()}`).toBe(true);
  return (await response.json()) as StandInMembership;
}

/**
 * Moves the clock of the membership's customer at the stand-in, like a
 * Stripe test clock: to the end of the paid period, to the end of a pause,
 * or to Stripe's next retry of a failed payment (section 21). Stripe's
 * events go out on the way; Aera's worker takes them up after.
 */
export async function moveClock(
  page: Page,
  membershipId: string,
  to: 'period_end' | 'resume' | 'next_attempt',
): Promise<StandInMembership> {
  const response = await page.request.post(`${STRIPE}/e2e/billing/clock`, {
    data: { membership: membershipId, to },
  });
  expect(response.ok(), `clock: ${response.status()} ${await response.text()}`).toBe(true);
  return (await response.json()) as StandInMembership;
}

/** A membership as Aera's «Mitgliedschaften» show it (GET /v1/me/subscriptions). */
export interface MineSeen {
  readonly id: string;
  readonly status: string;
  readonly tierName: string;
  readonly pause: { readonly at: string; readonly resumeAt: string | null } | null;
}

/** Waits until Aera has taken the stand-in's events up for the fan signed in on `page`. */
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
      { message, timeout: 15_000 },
    )
    .toBe(true);
}
