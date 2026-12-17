import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
  type Response,
} from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { pageOrigin } from './support/creator';
import { hydrated } from './support/hydration';
import { freshAddress, mailText } from './support/mail';
import { pollGet } from './support/poll';
import { shopScene } from './support/shop';
import { newPerson } from './support/staff';
import {
  endSession,
  PAY_WITH,
  sessionsOf,
  useStripeStandIn,
  type StripeSession,
} from './support/stripe-js';

/**
 * Checkout and single purchases (BAUPLAN section 19): a guest unlocks a post,
 * a signed-in fan buys a product with TWINT and finds it in the library, and
 * a tip whose money is still on its way. Stripe is the local stand-in of
 * apps/api/test/e2e-stripe.ts; Stripe.js is swapped for support/stripe-js.ts.
 */

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

/** PRD section 12: access is active within five seconds of the payment. */
const ACCESS_WITHIN_MS = 5_000;

/** The card of a post, found by its title. */
const card = (scope: Locator, title: string) =>
  scope.locator('article', {
    has: scope.page().getByRole('heading', { name: title, level: 3, exact: true }),
  });

const isCheckout = (creatorId: string) => (response: Response) =>
  response.url().endsWith(`/v1/creators/${creatorId}/checkout`) &&
  response.request().method() === 'POST';

/** A page in a context of its own, without a session, the size of `like`. */
async function guestPage(browser: Browser, like: Page): Promise<Page> {
  const context = await browser.newContext({
    baseURL: WEB_ORIGIN,
    locale: 'de-CH',
    viewport: like.viewportSize(),
  });
  return context.newPage();
}

/** The one checkout session of an order at the Stripe stand-in. */
async function sessionOf(page: Page, orderId: string): Promise<StripeSession> {
  const [session, ...more] = await sessionsOf(page, orderId);
  if (session === undefined || more.length > 0) throw new Error(`not one session for ${orderId}`);
  return session;
}

/** Marks the document, so that a test can tell it was not loaded again. */
async function markDocument(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { aeraKept: boolean }).aeraKept = true;
  });
}

const documentKept = (page: Page) =>
  page.evaluate(() => (window as unknown as { aeraKept?: boolean }).aeraKept === true);

function note(name: string, value: string): void {
  test.info().annotations.push({ type: name, description: value });
  process.stdout.write(`${name}: ${value}\n`);
}

test.describe('Kauf', () => {
  test('a guest unlocks a post with a card, without reloading', async ({ page, browser }) => {
    test.slow();
    const { creator, post } = await shopScene(page, 'shop-post');
    const guest = await guestPage(browser, page);
    const stripeJs = await useStripeStandIn(guest.context());
    await guest.goto(`${pageOrigin(creator.address)}/beitraege`);
    const posts = guest.locator('#sec-posts');
    const sold = card(posts, post.title);
    await expect(sold.getByText(post.free)).toBeVisible();
    await expect(sold.getByText('Einzeln für CHF 3')).toBeVisible();
    // The server sends nothing of the locked part, not even blurred.
    await expect(guest.getByText(post.locked)).toHaveCount(0);
    expect(await guest.content()).not.toContain(post.locked);

    const unlock = sold.getByRole('button', { name: 'Freischalten' });
    await hydrated(unlock);
    await markDocument(guest);
    await unlock.click();
    const dialog = guest.getByRole('dialog', { name: 'Beitrag freischalten' });
    await expect(dialog.getByText(`«${post.title}» von ${creator.name}`)).toBeVisible();
    await expect(dialog.getByText('Du bezahlst CHF 3.')).toBeVisible();
    await expectNoBlockingFindings(guest);

    // A guest gives an address and confirms the age; the form says what is missing.
    const toPayment = dialog.getByRole('button', { name: 'Weiter zur Zahlung' });
    await toPayment.click();
    const email = dialog.getByLabel('E-Mail-Adresse');
    await expect(dialog.getByText('Gib deine E-Mail-Adresse ein.')).toBeVisible();
    await expect(
      dialog.getByText('Bestätige, dass du mindestens 16 Jahre alt bist.'),
    ).toBeVisible();
    await expect(email).toBeFocused();
    await expect(email).toHaveAttribute('aria-invalid', 'true');
    await email.fill('mara.at.example');
    await toPayment.click();
    await expect(dialog.getByText('Diese E-Mail-Adresse stimmt nicht. Prüfe sie.')).toBeVisible();
    const address = freshAddress('shop-guest');
    await email.fill(address);
    await dialog.getByLabel('Ich bin mindestens 16 Jahre alt.').check();
    // Stripe.js loads only once the fan goes to the payment.
    expect(stripeJs.loads()).toBe(0);
    const opened = guest.waitForResponse(isCheckout(creator.creatorId));
    await toPayment.click();
    const orderId = ((await (await opened).json()) as { orderId: string }).orderId;
    const payment = dialog.getByRole('group', { name: 'Zahlung' });
    const card_ = payment.getByRole('button', { name: PAY_WITH.card });
    await expect(card_).toBeVisible();
    expect(stripeJs.loads()).toBe(1);
    expect(await sessionsOf(guest, orderId)).toMatchObject([
      { status: 'open', paid: false, amount: 300, currency: 'chf', email: address },
    ]);

    // Paid: the post opens behind the dialog within five seconds, over the live order stand.
    const started = Date.now();
    await card_.click();
    await expect(sold.getByText(post.locked)).toBeVisible({ timeout: ACCESS_WITHIN_MS });
    const elapsed = Date.now() - started;
    note('Zugriff nach Kauf (Karte, Gast)', `${elapsed} ms`);
    expect(elapsed).toBeLessThan(ACCESS_WITHIN_MS);
    const done = guest.getByRole('dialog', { name: 'Freigeschaltet' });
    await expect(
      done.getByText(
        'Der Beitrag ist jetzt für dich offen. Die Bestätigung mit dem Beleg kommt per E-Mail.',
      ),
    ).toBeVisible();
    const receipt = done.getByRole('link', { name: 'Beleg herunterladen' });
    await expect(receipt).toHaveAttribute(
      'href',
      `/v1/creators/${creator.creatorId}/orders/${orderId}/receipt`,
    );
    // The cookies belong to the platform domain; its host answers the same routes.
    const pdf = await guest.request.get((await receipt.getAttribute('href')) ?? '');
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()['content-type']).toContain('application/pdf');
    await expectNoBlockingFindings(guest);

    // «Beitrag ansehen» closes the dialog and brings the post into view.
    await done.getByRole('button', { name: 'Beitrag ansehen' }).click();
    await expect(done).toBeHidden();
    await expect(sold).toBeFocused();
    await expect(sold).toBeInViewport();
    await expect(sold.getByRole('button', { name: 'Freischalten' })).toHaveCount(0);
    expect(await documentKept(guest)).toBe(true);
    expect(await sessionsOf(guest, orderId)).toMatchObject([
      { status: 'complete', paid: true, method: 'card' },
    ]);

    // The browser keeps the purchase; the e-mail leads to the library.
    await guest.reload();
    await expect(
      card(guest.locator('#sec-posts'), post.title).getByText(post.locked),
    ).toBeVisible();
    const mail = await mailText(address, `Dein Kauf bei ${creator.name}`);
    expect(mail).toContain(`Danke! Du hast «${post.title}» von ${creator.name} gekauft.`);
    // Intl puts a non-breaking space between the currency and the amount.
    expect(mail).toMatch(/Betrag: CHF\s3\.00/);
    expect(mail).toContain(`${WEB_ORIGIN}/bibliothek`);
    await guest.context().close();
  });

  test('a fan buys a product with TWINT and finds it in the library', async ({ page, browser }) => {
    test.slow();
    const { creator, product } = await shopScene(page, 'shop-product');
    const fan = await newPerson(browser, 'shop-fan', page.viewportSize());
    const at = fan.page;
    const stripeJs = await useStripeStandIn(at.context());
    const origin = pageOrigin(creator.address);
    await at.goto(`${origin}/shop`);
    const shop = at.locator('#sec-shop');
    const item = shop.getByRole('heading', { name: product.name, level: 3 }).locator('..');
    const buy = item.getByRole('button', { name: 'Kaufen' });
    await hydrated(buy);
    const opened = at.waitForResponse(isCheckout(creator.creatorId));
    await buy.click();
    const dialog = at.getByRole('dialog', { name: `«${product.name}» kaufen` });
    await expect(dialog.getByText(`Von ${creator.name}`)).toBeVisible();
    // Signed in at a fixed price there is nothing to ask: the dialog opens on the payment.
    const orderId = ((await (await opened).json()) as { orderId: string }).orderId;
    await expect(dialog.getByRole('group', { name: 'Zahlung' })).toBeVisible();
    await expect(dialog.getByLabel('E-Mail-Adresse')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Weiter zur Zahlung' })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: PAY_WITH.twint })).toBeVisible();
    await expectNoBlockingFindings(at);

    // TWINT leaves for its app; Stripe sends the browser back to the page.
    const started = Date.now();
    await dialog.getByRole('button', { name: PAY_WITH.twint }).click();
    await at.waitForURL((url) => url.searchParams.get('order') === orderId);
    const done = at.getByRole('dialog', { name: 'Danke für deinen Kauf' });
    await expect(done).toBeVisible({ timeout: ACCESS_WITHIN_MS });
    const elapsed = Date.now() - started;
    note('Zugriff nach Kauf (TWINT, angemeldet)', `${elapsed} ms`);
    expect(elapsed).toBeLessThan(ACCESS_WITHIN_MS);
    await expect(done.getByText(/^Dein Kauf steht bereit\./)).toBeVisible();
    const download = done.getByRole('link', { name: `${product.fileName} herunterladen` });
    await expect(download).toBeVisible();
    const file = await at.request.get((await download.getAttribute('href')) ?? '');
    expect(file.status()).toBe(200);
    expect(file.headers()['content-type']).toContain('application/pdf');
    const key = done.locator('code');
    await expect(key).toHaveText(/^AERA-E2E-000[123]$/);
    const licenseKey = (await key.textContent()) ?? '';
    expect(product.keys).toContain(licenseKey);
    await expect(done.getByRole('button', { name: 'Schlüssel kopieren' })).toBeVisible();
    await expect(done.getByRole('link', { name: 'Beleg herunterladen' })).toBeVisible();
    await expectNoBlockingFindings(at);
    // Stripe.js loaded for the payment, not again for the return.
    expect(stripeJs.loads()).toBe(1);

    // Closing leaves the address clean.
    await done.getByText('Schliessen', { exact: true }).click();
    await expect(done).toBeHidden();
    await expect.poll(() => new URL(at.url()).searchParams.has('order')).toBe(false);
    expect(await sessionsOf(at, orderId)).toMatchObject([
      { status: 'complete', paid: true, amount: 1200, method: 'twint' },
    ]);

    // The library holds the product with its file, and the purchase with receipt and key.
    await at.goto('/bibliothek');
    const held = at.getByRole('region', { name: creator.name });
    await expect(held.getByRole('heading', { name: 'Gekaufte Produkte' })).toBeVisible();
    await expect(held.getByText(product.name, { exact: true })).toBeVisible();
    await expect(
      held.getByRole('link', { name: `${product.fileName} herunterladen` }),
    ).toBeVisible();
    const orders = at.getByRole('region', { name: 'Käufe' });
    const row = orders.getByRole('listitem').filter({ hasText: product.name });
    await expect(row.getByText('CHF 12', { exact: true })).toBeVisible();
    await expect(row.getByRole('link', { name: 'Beleg herunterladen' })).toBeVisible();
    await expect(row.getByText(licenseKey)).toBeVisible();
    await expectNoBlockingFindings(at);
    await at.context().close();
  });

  test('a tip with a message arrives once its money is there', async ({ page, browser }) => {
    test.slow();
    const { creator } = await shopScene(page, 'shop-tip');
    const fan = await newPerson(browser, 'tip-fan', page.viewportSize());
    const at = fan.page;
    await useStripeStandIn(at.context());
    await at.goto(`${pageOrigin(creator.address)}/`);
    const tips = at.locator('#sec-tips');
    const own = tips.getByRole('button', { name: 'Eigener Betrag' });
    await hydrated(own);
    await own.click();
    const dialog = at.getByRole('dialog', { name: 'Trinkgeld geben' });
    await expect(dialog.getByText(`Für ${creator.name}`)).toBeVisible();
    const amount = dialog.getByLabel('Betrag', { exact: true });
    await expect(amount).toBeFocused();
    await expect(dialog.getByText('Von CHF 1 bis CHF 999.')).toBeVisible();
    const toPayment = dialog.getByRole('button', { name: 'Weiter zur Zahlung' });
    await toPayment.click();
    await expect(dialog.getByText('Gib einen Betrag ein.')).toBeVisible();
    await amount.fill('1000');
    await toPayment.click();
    await expect(dialog.getByText('Das ist zu viel. Höchstens CHF 999.')).toBeVisible();
    await amount.fill('7.50');
    const message = dialog.getByLabel('Nachricht (freiwillig)');
    await message.fill('Danke für das Konzert am Samstag!');
    await expectNoBlockingFindings(at);
    const opened = at.waitForResponse(isCheckout(creator.creatorId));
    await toPayment.click();
    const response = await opened;
    expect(response.request().postDataJSON()).toMatchObject({
      kind: 'tip',
      amount: 750,
      currency: 'CHF',
      message: 'Danke für das Konzert am Samstag!',
    });
    const orderId = ((await response.json()) as { orderId: string }).orderId;

    // A direct debit: the checkout completes, the money comes later. The page
    // follows the order over a socket on its own address, which Next.js
    // forwards to the API with the rest of /v1.
    const live = at.waitForEvent('websocket', (ws) => ws.url().endsWith(`/orders/${orderId}/live`));
    await dialog.getByRole('button', { name: PAY_WITH.later }).click();
    const socket = await live;
    expect(new URL(socket.url()).host).toBe(new URL(at.url()).host);
    const processing = at.getByRole('dialog', { name: 'Deine Zahlung ist unterwegs' });
    await expect(
      processing.getByText(/sobald das Geld da ist, kommt dein Trinkgeld an/i),
    ).toBeVisible();
    await expectNoBlockingFindings(at);
    const session = await sessionOf(at, orderId);
    expect(session).toMatchObject({ status: 'complete', paid: false });
    const heardPaid = socket.waitForEvent('framereceived', {
      predicate: (frame) => frame.payload === JSON.stringify({ type: 'order', status: 'paid' }),
      timeout: ACCESS_WITHIN_MS,
    });
    await endSession(at, session.id, 'settle');
    await heardPaid;
    const done = at.getByRole('dialog', { name: 'Danke für dein Trinkgeld' });
    await expect(done.getByText(/^Dein Trinkgeld ist angekommen\./)).toBeVisible({
      timeout: ACCESS_WITHIN_MS,
    });
    await done.getByText('Schliessen', { exact: true }).click();

    // A preset amount; the fan leaves the payment and the session runs out.
    const preset = tips.getByRole('button', { name: 'CHF 5', exact: true });
    await preset.click();
    const again = at.getByRole('dialog', { name: 'Trinkgeld geben' });
    await expect(again.getByLabel('Betrag', { exact: true })).toHaveValue('5');
    const reopened = at.waitForResponse(isCheckout(creator.creatorId));
    await again.getByRole('button', { name: 'Weiter zur Zahlung' }).click();
    const leftId = ((await (await reopened).json()) as { orderId: string }).orderId;
    await expect(again.getByRole('button', { name: PAY_WITH.card })).toBeVisible();
    await at.keyboard.press('Escape');
    await expect(again).toBeHidden();
    await endSession(at, (await sessionOf(at, leftId)).id, 'expire');
    await expect
      .poll(async () => {
        const order = await pollGet(
          at.request,
          `${WEB_ORIGIN}/v1/creators/${creator.creatorId}/orders/${leftId}`,
        );
        if (order === null) return null;
        return ((await order.json()) as { status: string }).status;
      })
      .toBe('expired');

    // The library lists the tip that arrived, not the one that ran out.
    await at.goto('/bibliothek');
    const orders = at.getByRole('region', { name: 'Käufe' });
    await expect(orders.getByRole('listitem')).toHaveCount(1);
    await expect(orders.getByRole('listitem').getByText('Trinkgeld')).toBeVisible();
    await expect(orders.getByText('CHF 7.50', { exact: true })).toBeVisible();
    await at.context().close();
  });

  test('a tip in another currency keeps the numbers of the set (F-40)', async ({
    page,
    browser,
  }) => {
    test.slow();
    const { creator } = await shopScene(page, 'shop-tip-eur');
    const fan = await newPerson(browser, 'tip-eur-fan', page.viewportSize());
    const at = fan.page;
    await useStripeStandIn(at.context());
    await at.goto(`${pageOrigin(creator.address)}/`);
    const tips = at.locator('#sec-tips');
    await hydrated(tips.getByRole('button', { name: 'Eigener Betrag' }));
    // The tips section offers every currency the platform takes.
    await tips.getByLabel('Preise in').selectOption('EUR');
    await expect(tips.getByRole('button', { name: /^CHF/ })).toHaveCount(0);
    await tips.getByRole('button', { name: 'EUR 5', exact: true }).click();
    const dialog = at.getByRole('dialog', { name: 'Trinkgeld geben' });
    await expect(dialog.getByLabel('Betrag', { exact: true })).toHaveValue('5');
    await expect(dialog.getByText('Von EUR 1 bis EUR 999.')).toBeVisible();
    await expectNoBlockingFindings(at);
    const opened = at.waitForResponse(isCheckout(creator.creatorId));
    await dialog.getByRole('button', { name: 'Weiter zur Zahlung' }).click();
    const response = await opened;
    expect(response.status()).toBe(201);
    expect(response.request().postDataJSON()).toMatchObject({
      kind: 'tip',
      amount: 500,
      currency: 'EUR',
    });
    await at.context().close();
  });

  test('the creator does not buy from their own page', async ({ page }) => {
    test.slow();
    const { creator } = await shopScene(page, 'shop-own');
    await useStripeStandIn(page.context());
    await page.goto(`${pageOrigin(creator.address)}/`);
    const tip = page.locator('#sec-tips').getByRole('button', { name: 'CHF 3', exact: true });
    await hydrated(tip);
    await tip.click();
    const dialog = page.getByRole('dialog', { name: 'Trinkgeld geben' });
    await dialog.getByRole('button', { name: 'Weiter zur Zahlung' }).click();
    await expect(
      dialog.getByText('Das ist deine eigene Seite. Hier kaufst du nichts.'),
    ).toBeVisible();

    // In «Mein Bereich» the fan view is a preview: nothing can be bought there.
    await page.goto('/mein-bereich');
    await page.getByRole('radio', { name: /Als Fan/ }).check();
    await expect(page.locator('#sec-tips').getByRole('button', { name: 'CHF 3' })).toBeDisabled();
    await expect(
      page.locator('#sec-shop').getByRole('button', { name: 'Kaufen: Notenheft' }),
    ).toBeDisabled();
  });
});
