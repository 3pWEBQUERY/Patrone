import { expect, test, type Locator, type Page } from '@playwright/test';
import { pageOrigin } from '../support/creator';
import { hydrated } from '../support/hydration';
import { membershipScene, tierCard, untilAera } from '../support/memberships';
import { pollGet } from '../support/poll';
import { newPerson } from '../support/staff';
import { PAY_WITH, useStripeStandIn } from '../support/stripe-js';
import { photoFolder } from './prototypes';

/**
 * Photos for docs/berichte/20-mitgliedschaften.md at 390 and 1440 px.
 * Joining, «Mitgliedschaften» and its dialogs have no prototype (F-06, F-60
 * to F-64); the prototype's «Mitglied werden» only shows a hint. The photos
 * show Aera alone. Stripe and Stripe.js are the local stand-ins of the
 * browser tests, so the payment step shows test buttons where Stripe's form
 * will be. Run with `pnpm --filter @aera/web report:photos mitgliedschaften`.
 */

const out = photoFolder('20-mitgliedschaften');
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const STRIPE = 'http://127.0.0.1:4466';

const widthOf = (info: { project: { use: { viewport?: { width: number } | null } } }) =>
  info.project.use.viewport?.width ?? 0;

async function alone(page: Page, name: string, width: number, fullPage = false) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.screenshot({
    path: `${out}${name}-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 82,
    fullPage,
    caret: 'initial',
  });
}

/** Waits until the last toast has gone, so it does not cover the photo. */
async function toastGone(page: Page) {
  await page.mouse.move(0, 0);
  await expect(
    page.getByRole('status').getByText(/^(Pause geplant|Gewechselt|Gekündigt)\./),
  ).toHaveCount(0, { timeout: 15_000 });
}

/** One element of the page, such as a card of the studio. */
async function part(element: Locator, name: string, width: number) {
  await element.page().evaluate(() => document.fonts.ready);
  await element.scrollIntoViewIfNeeded();
  await element.page().waitForTimeout(300);
  await element.screenshot({
    path: `${out}${name}-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 82,
    caret: 'initial',
  });
}

test('joining, the fan area «Mitgliedschaften» and the studio', async ({ page, browser }, info) => {
  test.slow();
  const width = widthOf(info);
  const first = await membershipScene(page, 'bericht-mitglied-a');
  const elsewhere = await browser.newContext({ baseURL: WEB_ORIGIN, locale: 'de-CH' });
  const second = await membershipScene(await elsewhere.newPage(), 'bericht-mitglied-b');

  // The studio: the discount on cancelling under «Angebote».
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/studio/angebote');
  const discount = page.locator('form', {
    has: page.getByRole('button', { name: 'Rabatt speichern' }),
  });
  await expect(page.getByLabel('Rabatt', { exact: true })).toHaveValue('30');
  await part(
    discount.locator('xpath=ancestor::*[contains(@class, "card")][1]'),
    'studio-rabatt',
    width,
  );

  const fan = await newPerson(browser, 'bericht-mitglied-fan', page.viewportSize());
  const at = fan.page;
  await at.emulateMedia({ reducedMotion: 'reduce' });
  await useStripeStandIn(at.context());

  // The first page: the tiers, the payment step, TWINT and back.
  await at.goto(`${pageOrigin(first.creator.address)}/`);
  const tiers = at.locator('#sec-membership');
  await tiers.scrollIntoViewIfNeeded();
  await alone(at, 'stufen', width);
  const join = tierCard(at, 'Fan').getByRole('button', { name: 'Mitglied werden' });
  await hydrated(join);
  await join.click();
  const dialog = at.getByRole('dialog', { name: 'Mitglied werden' });
  const twint = dialog.getByRole('button', { name: PAY_WITH.twint, exact: true });
  await expect(twint).toBeVisible();
  await alone(at, 'beitritt-zahlung', width);
  await twint.click();
  const welcome = at.getByRole('dialog', { name: 'Willkommen als Mitglied' });
  await expect(welcome).toBeVisible();
  await alone(at, 'willkommen', width);
  await welcome.getByText('Schliessen', { exact: true }).click();
  await expect(welcome).toBeHidden();
  await tiers.scrollIntoViewIfNeeded();
  await expect(tierCard(at, 'Fan').getByText('Du bist Mitglied')).toBeVisible();
  await alone(at, 'stufen-mitglied', width);

  // The second page offers the TWINT mandate; this time the fan pays with a card.
  await expect
    .poll(
      async () => {
        const view = await pollGet(at.request, `${WEB_ORIGIN}/v1/pages/${second.creator.address}`);
        return view !== null && view.ok() && (await view.text()).includes('"twintMandate":true');
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  await at.goto(`${pageOrigin(second.creator.address)}/`);
  const joinB = tierCard(at, 'Fan').getByRole('button', { name: 'Mitglied werden' });
  await hydrated(joinB);
  await joinB.click();
  const details = at.getByRole('dialog', { name: 'Mitglied werden' });
  await expect(details.getByRole('radio', { name: 'TWINT (hinterlegt)' })).toBeChecked();
  await alone(at, 'beitritt-twint', width);
  await details.getByRole('radio', { name: 'Karte oder andere Zahlungsart' }).check();
  await details.getByRole('button', { name: 'Weiter zur Zahlung' }).click();
  await details.getByRole('button', { name: PAY_WITH.secureCard, exact: true }).click();
  await expect(at.getByRole('dialog', { name: 'Willkommen als Mitglied' })).toBeVisible();

  // «Mitgliedschaften»: both, with the receipts of the first.
  const membershipIds = await (async () => {
    const response = await at.request.get(`${WEB_ORIGIN}/v1/me/subscriptions`);
    const { memberships } = (await response.json()) as {
      memberships: { id: string; pageName: string }[];
    };
    return new Map(memberships.map((membership) => [membership.pageName, membership.id]));
  })();
  const idOf = (name: string) => membershipIds.get(name) ?? '';
  for (const scene of [first, second]) {
    await untilAera(at, idOf(scene.creator.name), (seen) => seen.status === 'active', 'active');
  }
  await at.goto('/konto/mitgliedschaften');
  const firstCard = at.getByRole('article', { name: first.creator.name });
  const secondCard = at.getByRole('article', { name: second.creator.name });
  const show = firstCard.getByRole('button', { name: 'Belege zeigen' });
  await hydrated(show);
  await show.click();
  await expect(firstCard.getByRole('link', { name: 'Beleg herunterladen' })).toBeVisible();
  await alone(at, 'mitgliedschaften', width, true);

  // Pause the first for a month.
  await firstCard.getByRole('button', { name: 'Mitgliedschaft pausieren' }).click();
  const pause = at.getByRole('dialog', { name: 'Mitgliedschaft pausieren' });
  await expect(pause.getByRole('radio', { name: '1 Monat' })).toBeChecked();
  await alone(at, 'pause', width);
  await pause.getByRole('button', { name: 'Pause bestätigen' }).click();
  await expect(firstCard.getByText('Pause geplant', { exact: true })).toBeVisible();
  await toastGone(at);

  // Change the second up; the bank asks for 3-D Secure.
  await secondCard.getByRole('button', { name: 'Stufe wechseln' }).click();
  const change = at.getByRole('dialog', { name: 'Stufe wechseln' });
  await change.getByRole('radio', { name: /^Backstage/ }).check();
  await alone(at, 'wechsel', width);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await at.route(`${STRIPE}/e2e/billing/intent/confirm`, async (route) => {
    await held;
    await route.continue();
  });
  await change.getByRole('button', { name: 'Wechsel bestätigen' }).click();
  const payment = at.getByRole('dialog', { name: 'Zahlung bestätigen' });
  await expect(payment.getByRole('status')).toBeVisible();
  await alone(at, 'zahlung-bestaetigen', width);
  release();
  await expect(payment).toBeHidden();
  await expect(secondCard.getByText('Backstage', { exact: true })).toBeVisible();
  await toastGone(at);

  // Cancel the second: first the offer for missing content, then cancelled for another reason.
  await secondCard.getByRole('button', { name: 'Mitgliedschaft kündigen' }).click();
  const cancel = at.getByRole('dialog', { name: 'Mitgliedschaft kündigen' });
  await cancel.getByRole('radio', { name: 'Mir fehlen Inhalte' }).check();
  await expect(cancel.getByRole('region', { name: 'Bevor du gehst' })).toBeVisible();
  await alone(at, 'kuendigen-angebot', width);
  await cancel.getByRole('radio', { name: 'Etwas anderes' }).check();
  await expect(cancel.getByRole('region', { name: 'Bevor du gehst' })).toHaveCount(0);
  await cancel.getByRole('button', { name: 'Kündigung bestätigen' }).click();
  await expect(secondCard.getByText('Gekündigt', { exact: true })).toBeVisible();
  await toastGone(at);
  await alone(at, 'mitgliedschaften-geplant', width, true);

  // The studio's members: the fan is a member, the pause still ahead.
  await page.goto('/studio/mitglieder');
  await expect(page.getByRole('row').filter({ hasText: fan.email })).toBeVisible();
  await alone(page, 'studio-mitglieder', width);
  await elsewhere.close();
  await at.context().close();
});
