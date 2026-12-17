import { writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { pageOrigin } from '../support/creator';
import { hydrated, openTab } from '../support/hydration';
import { freshAddress } from '../support/mail';
import { shopScene } from '../support/shop';
import { newPerson } from '../support/staff';
import { endSession, PAY_WITH, sessionsOf, useStripeStandIn } from '../support/stripe-js';
import { photoFolder } from './prototypes';

/**
 * Photos for docs/berichte/19-checkout.md at 390 and 1440 px. The checkout
 * has no prototype (F-06), and the prototype's buy buttons only show a hint:
 * the photos show Aera alone. Stripe and Stripe.js are the local stand-ins of
 * the browser tests, so the payment step shows test buttons where Stripe's
 * form will be. The 1440 run also keeps the receipt as a PDF. Run with
 * `pnpm --filter @aera/web report:photos kauf`.
 */

const out = photoFolder('19-checkout');
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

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

test('buying a post, a product and a tip', async ({ page, browser }, info) => {
  test.slow();
  const width = widthOf(info);
  const { creator, post, product } = await shopScene(page, 'bericht-kauf');
  const origin = pageOrigin(creator.address);

  // A guest unlocks the post with a card.
  const guestContext = await browser.newContext({ baseURL: WEB_ORIGIN, locale: 'de-CH' });
  const guest = await guestContext.newPage();
  await guest.emulateMedia({ reducedMotion: 'reduce' });
  await useStripeStandIn(guestContext);
  await guest.goto(`${origin}/beitraege`);
  const sold = guest.locator('#sec-posts article', {
    has: guest.getByRole('heading', { name: post.title, level: 3, exact: true }),
  });
  const unlock = sold.getByRole('button', { name: 'Freischalten' });
  await hydrated(unlock);
  await unlock.click();
  const dialog = guest.getByRole('dialog', { name: 'Beitrag freischalten' });
  await dialog.getByLabel('E-Mail-Adresse').fill(freshAddress('bericht-gast'));
  await dialog.getByLabel('Ich bin mindestens 16 Jahre alt.').check();
  await alone(guest, 'kaufdialog-gast', width);
  await dialog.getByRole('button', { name: 'Weiter zur Zahlung' }).click();
  const card = dialog.getByRole('button', { name: PAY_WITH.card });
  await expect(card).toBeVisible();
  await alone(guest, 'zahlung', width);
  await card.click();
  const unlocked = guest.getByRole('dialog', { name: 'Freigeschaltet' });
  const receipt = unlocked.getByRole('link', { name: 'Beleg herunterladen' });
  await expect(receipt).toBeVisible();
  await alone(guest, 'freigeschaltet', width);
  if (width === 1440) {
    const pdf = await guest.request.get((await receipt.getAttribute('href')) ?? '');
    writeFileSync(`${out}beleg.pdf`, await pdf.body());
  }
  await unlocked.getByRole('button', { name: 'Beitrag ansehen' }).click();
  await expect(sold.getByText(post.locked)).toBeInViewport();
  await alone(guest, 'beitrag-offen', width);
  await guestContext.close();

  // A signed-in fan buys the product with TWINT.
  const fan = await newPerson(browser, 'bericht-kauf-fan', page.viewportSize());
  const at = fan.page;
  await at.emulateMedia({ reducedMotion: 'reduce' });
  await useStripeStandIn(at.context());
  await at.goto(`${origin}/shop`);
  const buy = at
    .locator('#sec-shop')
    .getByRole('heading', { name: product.name, level: 3 })
    .locator('..')
    .getByRole('button', { name: 'Kaufen' });
  await hydrated(buy);
  await buy.click();
  const productDialog = at.getByRole('dialog', { name: `«${product.name}» kaufen` });
  await productDialog.getByRole('button', { name: PAY_WITH.twint }).click();
  const bought = at.getByRole('dialog', { name: 'Danke für deinen Kauf' });
  await expect(bought.locator('code')).toBeVisible();
  await expect(bought.getByRole('link', { name: 'Beleg herunterladen' })).toBeVisible();
  await alone(at, 'produkt-gekauft', width);
  await bought.getByText('Schliessen', { exact: true }).click();
  await expect(bought).toBeHidden();

  // The same fan tips with a message; the direct debit is still on its way.
  await openTab(at, 'Start');
  const own = at.locator('#sec-tips').getByRole('button', { name: 'Eigener Betrag' });
  await hydrated(own);
  await own.click();
  const tip = at.getByRole('dialog', { name: 'Trinkgeld geben' });
  await tip.getByLabel('Betrag', { exact: true }).fill('7.50');
  await tip.getByLabel('Nachricht (freiwillig)').fill('Danke für das Konzert am Samstag!');
  await alone(at, 'trinkgeld', width);
  const opened = at.waitForResponse((response) => response.url().endsWith('/checkout'));
  await tip.getByRole('button', { name: 'Weiter zur Zahlung' }).click();
  const orderId = ((await (await opened).json()) as { orderId: string }).orderId;
  await tip.getByRole('button', { name: PAY_WITH.later }).click();
  const processing = at.getByRole('dialog', { name: 'Deine Zahlung ist unterwegs' });
  await expect(processing).toBeVisible();
  await alone(at, 'trinkgeld-unterwegs', width);
  const [session] = await sessionsOf(at, orderId);
  if (session === undefined) throw new Error(`no session for ${orderId}`);
  await endSession(at, session.id, 'settle');
  const thanked = at.getByRole('dialog', { name: 'Danke für dein Trinkgeld' });
  await expect(thanked.getByRole('link', { name: 'Beleg herunterladen' })).toBeVisible();
  await thanked.getByText('Schliessen', { exact: true }).click();

  // The library holds the product and both purchases.
  await at.goto('/bibliothek');
  const orders = at.getByRole('region', { name: 'Käufe' });
  await expect(orders.getByRole('listitem')).toHaveCount(2);
  await expect(orders.getByRole('link', { name: 'Beleg herunterladen' })).toHaveCount(2);
  await alone(at, 'bibliothek-kaeufe', width, true);
  await at.context().close();
});
