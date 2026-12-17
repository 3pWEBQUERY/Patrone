import { expect, test, type Page, type WebSocket } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { openPage, pageOrigin, setUpSecondFactor, type Creator } from './support/creator';
import { hydrated } from './support/hydration';
import { sellPost } from './support/income';
import { joinOnPage } from './support/memberships';
import { setUpPayout } from './support/shop';
import { newPerson } from './support/staff';
import { PAY_WITH, useStripeStandIn } from './support/stripe-js';

/**
 * Stream alerts (BAUPLAN section 25, F-74): the creator sets them in
 * Studio › Live, tests them, makes the link of the browser source, and the
 * page /alerts shows the alerts over the stream.
 */

const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

function title(page: Page, name: string) {
  return page.getByRole('heading', { level: 1, name });
}

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

/** What the server sent the source: one alert, as the socket carried it. */
interface HeardAlert {
  readonly id: string;
  readonly test: boolean;
  readonly shown: { readonly kind: string } & Record<string, unknown>;
}

interface Source {
  readonly page: Page;
  readonly socket: WebSocket;
  /** The alerts heard on the socket so far, in their order. */
  readonly heard: HeardAlert[];
}

/**
 * The text of a frame as the page reads it. Playwright's Firefox protocol
 * hands a text frame over as its UTF-8 bytes, one character per byte
 * («GrÃ¼sse»), while Chromium and WebKit hand over the decoded text. A string
 * that is such a byte string decodes to UTF-8 without a replacement character
 * and encodes back to the same bytes; decoded text with «ü» or anything beyond
 * Latin-1 does not, so it stays as it is.
 */
function textOf(payload: string | Buffer): string {
  if (typeof payload !== 'string') return payload.toString('utf8');
  const codes = Array.from(payload, (char) => char.codePointAt(0) ?? 0);
  if (!codes.some((code) => code >= 0x80) || codes.some((code) => code > 0xff)) return payload;
  const decoded = Buffer.from(payload, 'latin1').toString('utf8');
  const roundTrips = Buffer.from(decoded, 'utf8').toString('latin1') === payload;
  return roundTrips && !decoded.includes('�') ? decoded : payload;
}

/** Opens the browser source as OBS would: a page of its own, waiting for its socket. */
async function openSource(page: Page, link: string): Promise<Source> {
  const source = await page.context().newPage();
  const opened = source.waitForEvent('websocket', (ws) =>
    ws.url().endsWith('/v1/stream-alerts/live'),
  );
  await source.goto(link);
  const socket = await opened;
  const heard: HeardAlert[] = [];
  socket.on('framereceived', (frame) => {
    const message = JSON.parse(textOf(frame.payload)) as { type: string } & HeardAlert;
    if (message.type === 'alert') {
      heard.push({ id: message.id, test: message.test, shown: message.shown });
    }
  });
  // The server answers the token with «ready»; alerts come after it.
  await socket.waitForEvent('framereceived', (frame) => String(frame.payload).includes('"ready"'));
  return { page: source, socket, heard };
}

const headersOf = (creator: Creator) => ({ 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN });

/** Changes the alert settings as the studio does: the whole settings, changed in part. */
async function setAlerts(
  page: Page,
  creator: Creator,
  change: Record<string, unknown>,
): Promise<void> {
  const path = `/v1/creators/${creator.creatorId}/stream-alerts`;
  const read = await page.request.get(path);
  expect(read.status(), 'GET stream-alerts').toBe(200);
  const { settings } = (await read.json()) as { settings: Record<string, unknown> };
  // The currency is the page's; the studio does not send it.
  const body: Record<string, unknown> = { ...settings };
  delete body.minTipCurrency;
  const put = await page.request.put(path, {
    headers: headersOf(creator),
    data: { ...body, ...change },
  });
  expect(put.status(), 'PUT stream-alerts').toBe(200);
}

/** Makes the link of the browser source, as «Link erstellen» does. */
async function makeLink(page: Page, creator: Creator): Promise<string> {
  const response = await page.request.post(`/v1/creators/${creator.creatorId}/stream-alerts/link`, {
    headers: headersOf(creator),
  });
  expect(response.status(), 'POST stream-alerts/link').toBe(200);
  const { token } = (await response.json()) as { token: string };
  return `${WEB_ORIGIN}/alerts#${token}`;
}

/** A fan tips on the page with a card; returns once the dialog thanks them. */
async function tip(fan: Page, creator: Creator, amount: string, message: string): Promise<void> {
  await fan.goto(`${pageOrigin(creator.address)}/`);
  const own = fan.locator('#sec-tips').getByRole('button', { name: 'Eigener Betrag' });
  await hydrated(own);
  await own.click();
  const dialog = fan.getByRole('dialog', { name: 'Trinkgeld geben' });
  await dialog.getByLabel('Betrag', { exact: true }).fill(amount);
  await dialog.getByLabel('Nachricht (freiwillig)').fill(message);
  await dialog.getByRole('button', { name: 'Weiter zur Zahlung' }).click();
  await dialog.getByRole('button', { name: PAY_WITH.card }).click();
  await expect(fan.getByRole('dialog', { name: 'Danke für dein Trinkgeld' })).toBeVisible();
}

test.describe('Stream-Alerts', () => {
  test('F-74: set, test, link and show in the browser source; a new link ends the old one', async ({
    page,
  }) => {
    // Two pages, three accessibility checks and an alert that stays its six
    // seconds on screen: in Edge this took 27 to 30 seconds.
    test.slow();
    await openPage(page, 'stream-studio', { types: ['streamer'] });
    await page.goto('/studio/live');
    await expect(title(page, 'Live')).toBeVisible();

    // The template's start: member and tip on, purchase off, 3 francs, 6 seconds.
    const alerts = page.getByRole('region', { name: 'Alerts' });
    await hydrated(alerts.getByRole('switch', { name: 'Neues Mitglied' }));
    await expect(alerts.getByRole('switch', { name: 'Neues Mitglied' })).toBeChecked();
    await expect(alerts.getByRole('switch', { name: 'Trinkgeld' })).toBeChecked();
    await expect(alerts.getByRole('switch', { name: 'Einzelkauf' })).not.toBeChecked();
    await expect(alerts.getByRole('combobox', { name: 'Anzeigedauer' })).toHaveValue('6');
    const minimum = alerts.getByRole('textbox', { name: 'Trinkgeld ab' });
    await expect(minimum).toHaveValue('3');

    // A minimum out of range is said so and not saved; a good one is.
    await minimum.fill('0.5');
    await minimum.press('Enter');
    await expect(alerts.getByRole('alert')).toHaveText(
      'Gib einen Betrag von CHF 1 bis CHF 500 ein.',
    );
    await expect(minimum).toHaveAttribute('aria-invalid', 'true');
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' && /\/stream-alerts$/.test(response.url()),
    );
    await minimum.fill('7,5');
    await minimum.press('Enter');
    expect((await saved).status()).toBe(200);
    await expect(minimum).toHaveValue('7.50');
    await expect(alerts.getByRole('alert')).toHaveCount(0);
    await expectNoBlockingFindings(page);

    // The preview takes the triggers that are on in turn, as the template.
    const preview = page.getByRole('region', { name: 'Vorschau' });
    await expect(preview.getByText('Hier erscheint dein Alert.')).toBeVisible();
    await preview.getByRole('button', { name: 'Alert testen' }).click();
    await expect(preview.getByRole('status')).toHaveText(
      'Testalert: Neues Mitglied. Er bleibt 6 Sekunden im Bild.',
    );
    await expect(preview.getByText('Mitglied', { exact: true })).toBeVisible();
    await preview.getByRole('button', { name: 'Alert testen' }).click();
    await expect(preview.getByRole('status')).toHaveText(
      'Testalert: CHF 7.50 Trinkgeld. Er bleibt 6 Sekunden im Bild.',
    );
    await expect(preview.getByText('«Danke für den Stream!»')).toBeVisible();

    // The link is shown once, hidden until asked.
    const source = page.getByRole('region', { name: 'Browser-Quelle' });
    await expect(
      source.getByText('Noch kein Link. Erstelle einen, um Alerts in deinem Stream zu zeigen.'),
    ).toBeVisible();
    await source.getByRole('button', { name: 'Link erstellen' }).click();
    const field = source.getByRole('textbox', { name: 'Link für die Browser-Quelle' });
    await expect(field).toHaveValue(/^•+$/);
    await source.getByRole('button', { name: 'Link zeigen' }).click();
    await expect(field).toHaveValue(/\/alerts#[A-Za-z0-9_-]{16,64}$/);
    const link = await field.inputValue();
    expect(new URL(link).pathname).toBe('/alerts');
    await expectNoBlockingFindings(page);

    // The browser source: see-through, no band, no skip link, nothing to read.
    const { page: obs } = await openSource(page, link);
    await expect(obs).toHaveTitle('Stream-Alerts');
    expect(
      await obs.evaluate(() => [
        getComputedStyle(document.documentElement).backgroundColor,
        getComputedStyle(document.body).backgroundColor,
      ]),
    ).toEqual(['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)']);
    await expect(obs.locator('.skip-link')).toHaveCount(0);
    await expect(obs.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);

    // A test now shows in the source too.
    await preview.getByRole('button', { name: 'Alert testen' }).click();
    await expect(preview.getByRole('status')).toHaveText(
      'Testalert: Neues Mitglied. Er bleibt 6 Sekunden im Bild, auch in deiner Browser-Quelle.',
    );
    await expect(obs.getByText('Neues Mitglied')).toBeVisible();
    await expect(obs.getByText('Mitglied', { exact: true })).toBeVisible();
    // After the time on screen it goes.
    await expect(obs.getByText('Neues Mitglied')).toHaveCount(0, { timeout: 9_000 });

    // A reload keeps what was set, and the link only by its date.
    await page.reload();
    await expect(page.getByRole('textbox', { name: 'Trinkgeld ab' })).toHaveValue('7.50');
    await expect(source.getByText(/^Dein Link gilt seit /)).toBeVisible();
    await expect(field).toHaveCount(0);

    // A new link ends the old one at once.
    await source.getByRole('button', { name: 'Neuen Link erstellen' }).click();
    const ask = page.getByRole('dialog', { name: 'Neuen Link erstellen?' });
    await expect(ask).toBeVisible();
    await expectNoBlockingFindings(page);
    await ask.getByRole('button', { name: 'Neuen Link erstellen' }).click();
    await expect(toast(page, 'Neuer Link erstellt. Der alte zeigt nichts mehr.')).toBeVisible();
    await source.getByRole('button', { name: 'Link zeigen' }).click();
    expect(await field.inputValue()).not.toBe(link);
    await page
      .getByRole('region', { name: 'Vorschau' })
      .getByRole('button', { name: 'Alert testen' })
      .click();
    await expect(page.getByRole('region', { name: 'Vorschau' }).getByRole('status')).toContainText(
      'auch in deiner Browser-Quelle',
    );
    await obs.waitForTimeout(1_500);
    await expect(obs.getByText(/Trinkgeld|Neues Mitglied/)).toHaveCount(0);
    await obs.close();
  });

  test('F-74 point 2: paid tips from the minimum, new members and purchases reach the source; «Stream» off ends it', async ({
    page,
    browser,
  }) => {
    test.slow();
    // A streamer's page with the tier «Mitglied» at CHF 5, a post sold on its
    // own for CHF 3 and tips; the payout is set up at the Stripe stand-in.
    const creator = await openPage(page, 'stream-paid', { types: ['streamer'] });
    await setUpSecondFactor(page, creator);
    await setUpPayout(page, creator);
    const post = await sellPost(page, creator);
    const published = await page.request.post(`/v1/creators/${creator.creatorId}/page/publish`, {
      headers: headersOf(creator),
    });
    expect(published.status(), 'publish').toBe(200);
    // Purchases on (the template starts them off), tips from CHF 5.
    await setAlerts(page, creator, { purchase: true, minTip: 500 });
    const source = await openSource(page, await makeLink(page, creator));
    const obs = source.page;

    const fan = await newPerson(browser, 'stream-fan', page.viewportSize());
    await useStripeStandIn(fan.page.context());

    // A tip below the minimum raises no alert; one from it does, with its message.
    await tip(fan.page, creator, '3', 'Zu wenig für einen Alert');
    await tip(fan.page, creator, '7.50', 'Grüsse aus Bern!');
    await expect(obs.getByText('CHF 7.50 Trinkgeld')).toBeVisible();
    await expect(obs.getByText('«Grüsse aus Bern!»')).toBeVisible();
    // The source shows the alert, never who paid.
    await expect(obs.getByText(fan.email)).toHaveCount(0);
    await expectNoBlockingFindings(obs);
    await expect(obs.getByText('CHF 7.50 Trinkgeld')).toHaveCount(0, { timeout: 9_000 });

    // The first payment of a membership: «Neues Mitglied» with the tier.
    await joinOnPage(fan.page, { creator }, { name: 'Mitglied' }, 'card');
    await expect(obs.getByText('Neues Mitglied')).toBeVisible();
    await expect(obs.getByText('Mitglied', { exact: true })).toBeVisible();
    await expect(obs.getByText('Neues Mitglied')).toHaveCount(0, { timeout: 9_000 });

    // A post bought on its own.
    await fan.page.goto(`${pageOrigin(creator.address)}/beitraege`);
    const sold = fan.page.locator('#sec-posts article', {
      has: fan.page.getByRole('heading', { name: post.title, level: 3, exact: true }),
    });
    const unlock = sold.getByRole('button', { name: 'Freischalten' });
    await hydrated(unlock);
    await unlock.click();
    const dialog = fan.page.getByRole('dialog', { name: 'Beitrag freischalten' });
    await dialog.getByRole('button', { name: PAY_WITH.card }).click();
    await expect(sold.getByText(post.locked)).toBeVisible();
    await expect(obs.getByText('Neuer Kauf')).toBeVisible();
    await expect(obs.getByText('Einzelkauf auf deiner Seite')).toBeVisible();

    // What the socket carried: three alerts, none for the small tip; the fan
    // chose no display name (F-46), so none is named, and never by address.
    expect(source.heard.map((alert) => [alert.test, alert.shown.kind])).toEqual([
      [false, 'tip'],
      [false, 'member'],
      [false, 'purchase'],
    ]);
    expect(source.heard[0]?.shown).toEqual({
      kind: 'tip',
      amount: 750,
      currency: 'CHF',
      message: 'Grüsse aus Bern!',
      name: null,
    });
    expect(JSON.stringify(source.heard)).not.toContain(fan.email);

    // «Stream» off: the next alert closes the source, which then waits.
    const off = await page.request.put(`/v1/creators/${creator.creatorId}/areas/stream`, {
      headers: headersOf(creator),
      data: { on: false },
    });
    expect(off.status(), 'PUT areas/stream').toBe(200);
    const closed = source.socket.waitForEvent('close');
    await tip(fan.page, creator, '20', 'Während der Pause');
    await closed;
    await expect(obs.getByText('CHF 20 Trinkgeld')).toHaveCount(0);
    expect(source.heard).toHaveLength(3);
    // A link that holds no more is asked again after a minute, not at once.
    const reopened = obs
      .waitForEvent('websocket', { timeout: 5_000 })
      .then(() => true)
      .catch(() => false);
    expect(await reopened).toBe(false);
    await fan.page.context().close();
    await obs.close();
  });
});
