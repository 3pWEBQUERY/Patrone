import { expect, test, type Browser, type Page, type Response } from '@playwright/test';
import { freshAddress } from '../support/mail';
import { pageOrigin } from '../support/creator';
import { hydrated } from '../support/hydration';
import { postCard, tierCard } from '../support/memberships';
import { recoveryLinkIn } from '../support/recovery';
import { newPerson } from '../support/staff';
import {
  clockOfFan,
  movePast,
  payWithTestCard,
  payWithTestTwint,
  stripeSandbox,
  TEST_CARDS,
  testModeScene,
  untilAera,
  type TestModeScene,
} from './support';

/**
 * Checkout, cancellation and payment recovery in Stripe's test mode (PRD
 * section 12; BAUPLAN section 29, part 7; F-82), and the pause of
 * criterion 6. Stripe itself takes the payments: its embedded checkout in
 * the browser, its events through the Stripe CLI to the API. Each fan's
 * customer runs on a test clock that the tests move past the paid period.
 * The same flows run against the local stand-in in the other browser tests
 * (kauf, mitgliedschaften, zahlungsrettung); here only what Stripe decides
 * is checked: that the payment, the next one, the end and the rescue happen.
 */

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

const isJoin = (creatorId: string) => (response: Response) =>
  response.url().endsWith(`/v1/creators/${creatorId}/subscriptions`) &&
  response.request().method() === 'POST';

const membershipOf = (page: Page, pageName: string) =>
  page.getByRole('article', { name: pageName });

/** The membership's payments with a receipt, as Aera booked them. */
async function untilReceipts(page: Page, membershipId: string, count: number): Promise<void> {
  await expect
    .poll(
      async () => {
        const response = await page.request.get(
          `${WEB_ORIGIN}/v1/me/subscriptions/${membershipId}/payments`,
        );
        if (!response.ok()) return -1;
        const { payments } = (await response.json()) as {
          payments: { receiptNumber: string | null }[];
        };
        return payments.filter((payment) => payment.receiptNumber !== null).length;
      },
      { message: `${count} receipts`, timeout: 90_000, intervals: [2_000] },
    )
    .toBe(count);
}

/** A fan, signed in on a page of their own, joins the scene's tier with a test card. */
async function joinWithCard(
  browser: Browser,
  scene: TestModeScene,
  label: string,
): Promise<{ at: Page; email: string; membershipId: string }> {
  const fan = await newPerson(browser, label, null);
  const at = fan.page;
  await at.goto(`${pageOrigin(scene.creator.address)}/`);
  const join = tierCard(at, scene.tier.name).getByRole('button', { name: 'Mitglied werden' });
  await hydrated(join);
  const opened = at.waitForResponse(isJoin(scene.creator.creatorId));
  await join.click();
  const answer = await opened;
  expect(answer.status(), await answer.text()).toBe(201);
  const membershipId = ((await answer.json()) as { subscriptionId: string }).subscriptionId;
  const dialog = at.getByRole('dialog', { name: 'Mitglied werden' });
  await payWithTestCard(dialog.getByRole('group', { name: 'Zahlung' }), TEST_CARDS.visa);
  await expect(at.getByRole('dialog', { name: 'Willkommen als Mitglied' })).toBeVisible({
    timeout: 90_000,
  });
  await untilAera(at, membershipId, (seen) => seen.status === 'active', 'active');
  return { at, email: fan.email, membershipId };
}

/** The membership's subscription at Stripe, on the fan's test clock. */
async function subscriptionOf(at: Page, membershipId: string) {
  const clockId = await clockOfFan(at);
  const subscription = await stripeSandbox().subscriptionOn(clockId, membershipId);
  expect(subscription, 'the subscription at Stripe').not.toBeNull();
  return { clockId, subscription: subscription as NonNullable<typeof subscription> };
}

test.describe('in Stripe’s test mode', () => {
  test.describe.configure({ mode: 'parallel' });
  test.setTimeout(300_000);

  test('a guest unlocks a post with a test card', async ({ page, browser }) => {
    const scene = await testModeScene(page, 'tm-buy');
    const headers = { 'x-csrf-token': scene.creator.csrfToken, origin: WEB_ORIGIN };
    const title = 'Die Demo zum neuen Album';
    const locked = 'Erst kam die Bassline, dann drei Nächte lang nichts.';
    const written = await page.request.post(`/v1/creators/${scene.creator.creatorId}/posts`, {
      headers,
      data: {
        kind: 'text',
        title,
        body: { free: 'Wie der erste Song entstanden ist.', locked },
        media: [],
        pollOptions: [],
        linkUrl: null,
        access: { audience: 'purchase', tierIds: [], single: false, later: null },
        priceKind: 'fixed',
        prices: [{ currency: 'CHF', amount: 300, suggestedAmount: null, converted: false }],
        status: 'published',
        publishAt: null,
        visibility: 'glass',
        glass: null,
        tags: [],
        collectionIds: [],
        email: false,
      },
    });
    expect(written.status(), await written.text()).toBe(201);

    const context = await browser.newContext({ baseURL: WEB_ORIGIN, locale: 'de-CH' });
    const guest = await context.newPage();
    await guest.goto(`${pageOrigin(scene.creator.address)}/`);
    const sold = postCard(guest, title);
    expect(await guest.content()).not.toContain(locked);
    const unlock = sold.getByRole('button', { name: 'Freischalten' });
    await hydrated(unlock);
    await unlock.click();
    const dialog = guest.getByRole('dialog', { name: 'Beitrag freischalten' });
    await dialog.getByLabel('E-Mail-Adresse').fill(freshAddress('tm-guest'));
    await dialog.getByLabel('Ich bin mindestens 16 Jahre alt.').check();
    await dialog.getByRole('button', { name: 'Weiter zur Zahlung' }).click();
    await payWithTestCard(dialog.getByRole('group', { name: 'Zahlung' }), TEST_CARDS.visa);
    // The event comes through the Stripe CLI; the post opens without reloading.
    await expect(sold.getByText(locked)).toBeVisible({ timeout: 90_000 });
    await expect(guest.getByRole('dialog', { name: 'Freigeschaltet' })).toBeVisible();
    await context.close();
  });

  test('a fan joins with a test card, and the next month is paid by itself', async ({
    page,
    browser,
  }) => {
    const scene = await testModeScene(page, 'tm-join');
    const { at, membershipId } = await joinWithCard(browser, scene, 'tm-join-fan');
    await expect(postCard(at, scene.post.title).getByText(scene.post.locked)).toBeVisible();
    await untilReceipts(at, membershipId, 1);

    const { clockId, subscription } = await subscriptionOf(at, membershipId);
    expect(subscription.status).toBe('active');
    await movePast(clockId, subscription.periodEnd);
    await untilReceipts(at, membershipId, 2);
    await untilAera(at, membershipId, (seen) => seen.status === 'active', 'still active');
    await at.context().close();
  });

  test('a fan joins with TWINT on Stripe’s test page', async ({ page, browser }) => {
    const scene = await testModeScene(page, 'tm-twint');
    const fan = await newPerson(browser, 'tm-twint-fan', null);
    const at = fan.page;
    await at.goto(`${pageOrigin(scene.creator.address)}/`);
    const join = tierCard(at, scene.tier.name).getByRole('button', { name: 'Mitglied werden' });
    await hydrated(join);
    const opened = at.waitForResponse(isJoin(scene.creator.creatorId));
    await join.click();
    const membershipId = ((await (await opened).json()) as { subscriptionId: string })
      .subscriptionId;
    const dialog = at.getByRole('dialog', { name: 'Mitglied werden' });
    await payWithTestTwint(at, dialog.getByRole('group', { name: 'Zahlung' }));
    // Stripe sends the browser back to the page with the membership.
    await at.waitForURL((url) => url.searchParams.get('membership') === membershipId, {
      timeout: 90_000,
    });
    await expect(at.getByRole('dialog', { name: 'Willkommen als Mitglied' })).toBeVisible({
      timeout: 90_000,
    });
    await untilAera(at, membershipId, (seen) => seen.status === 'active', 'active');
    await at.goto('/konto/mitgliedschaften');
    await expect(
      membershipOf(at, scene.creator.name).getByText('Bezahlt mit TWINT', { exact: true }),
    ).toBeVisible();
    await at.context().close();
  });

  test('a cancelled membership ends with the paid period', async ({ page, browser }) => {
    const scene = await testModeScene(page, 'tm-cancel');
    const { at, membershipId } = await joinWithCard(browser, scene, 'tm-cancel-fan');
    await at.goto('/konto/mitgliedschaften');
    const mine = membershipOf(at, scene.creator.name);
    const cancel = mine.getByRole('button', { name: 'Mitgliedschaft kündigen' });
    await hydrated(cancel);
    await cancel.click();
    const dialog = at.getByRole('dialog', { name: 'Mitgliedschaft kündigen' });
    await dialog.getByRole('radio', { name: 'Etwas anderes' }).check();
    await dialog.getByRole('button', { name: 'Kündigung bestätigen' }).click();
    await expect(dialog).toBeHidden();
    await expect(mine.getByText('Gekündigt', { exact: true })).toBeVisible();

    const { clockId, subscription } = await subscriptionOf(at, membershipId);
    expect(subscription.cancelAt, 'Stripe holds the end').not.toBeNull();
    // Until then everything stays open.
    await at.goto(`${pageOrigin(scene.creator.address)}/`);
    await expect(postCard(at, scene.post.title).getByText(scene.post.locked)).toBeVisible();

    await movePast(clockId, subscription.cancelAt ?? subscription.periodEnd);
    await untilAera(at, membershipId, (seen) => seen.status === 'canceled', 'ended');
    await at.goto(`${pageOrigin(scene.creator.address)}/`);
    await expect(postCard(at, scene.post.title).getByText(scene.post.free)).toBeVisible();
    expect(await at.content()).not.toContain(scene.post.locked);
    await untilReceipts(at, membershipId, 1);
    await at.context().close();
  });

  test('a failed renewal is rescued through the link in the e-mail', async ({ page, browser }) => {
    const scene = await testModeScene(page, 'tm-rescue');
    const { at, email, membershipId } = await joinWithCard(browser, scene, 'tm-rescue-fan');
    const { clockId, subscription } = await subscriptionOf(at, membershipId);
    // The card on file is declined from now on (Stripe's 4000 0000 0000 0341).
    await stripeSandbox().declineNextPayment(subscription.id);
    await movePast(clockId, subscription.periodEnd);
    await untilAera(at, membershipId, (seen) => seen.status === 'past_due', 'past due');

    const link = await recoveryLinkIn(
      email,
      `Deine Zahlung an ${scene.creator.name} ist fehlgeschlagen`,
    );
    // The link works without signing in.
    const context = await browser.newContext({ locale: 'de-CH' });
    const rescue = await context.newPage();
    await rescue.goto(link);
    const update = rescue.getByRole('button', { name: 'Zahlungsart aktualisieren' });
    await hydrated(update);
    await update.click();
    await payWithTestCard(rescue.getByRole('group', { name: 'Zahlung' }), TEST_CARDS.visa);
    await expect(
      rescue.getByRole('heading', { level: 1, name: 'Danke! Deine Zahlung ist da.' }),
    ).toBeVisible({ timeout: 90_000 });
    await untilAera(at, membershipId, (seen) => seen.status === 'active', 'active again');
    await untilReceipts(at, membershipId, 2);
    await at.goto(`${pageOrigin(scene.creator.address)}/`);
    await expect(postCard(at, scene.post.title).getByText(scene.post.locked)).toBeVisible();
    await context.close();
    await at.context().close();
  });

  test('a pause of one month bills nothing, then the membership runs on (criterion 6)', async ({
    page,
    browser,
  }) => {
    const scene = await testModeScene(page, 'tm-pause');
    const { at, membershipId } = await joinWithCard(browser, scene, 'tm-pause-fan');
    await at.goto('/konto/mitgliedschaften');
    const mine = membershipOf(at, scene.creator.name);
    const pause = mine.getByRole('button', { name: 'Mitgliedschaft pausieren' });
    await hydrated(pause);
    await pause.click();
    const dialog = at.getByRole('dialog', { name: 'Mitgliedschaft pausieren' });
    await expect(dialog.getByRole('radio', { name: '1 Monat' })).toBeChecked();
    await dialog.getByRole('button', { name: 'Pause bestätigen' }).click();
    await expect(dialog).toBeHidden();
    await expect(mine.getByText('Pause geplant', { exact: true })).toBeVisible();

    const { clockId, subscription } = await subscriptionOf(at, membershipId);
    await movePast(clockId, subscription.periodEnd);
    await untilAera(at, membershipId, (seen) => seen.status === 'paused', 'paused');
    await untilReceipts(at, membershipId, 1);

    const paused = await stripeSandbox().subscriptionOn(clockId, membershipId);
    expect(paused?.status).toBe('paused');
    // The pause ends a month later: Stripe bills the next month by itself.
    const seen = await (await at.request.get(`${WEB_ORIGIN}/v1/me/subscriptions`)).json();
    const resumeAt = (
      seen as { memberships: { id: string; pause: { resumeAt: string | null } | null }[] }
    ).memberships.find((membership) => membership.id === membershipId)?.pause?.resumeAt;
    expect(resumeAt, 'Aera knows when the pause ends').toBeTruthy();
    await movePast(clockId, new Date(resumeAt as string));
    await untilAera(
      at,
      membershipId,
      (state) => state.status === 'active' && state.pause === null,
      'active after the pause',
    );
    await untilReceipts(at, membershipId, 2);
    await at.context().close();
  });
});
