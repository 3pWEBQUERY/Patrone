import { expect, test, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { openPage } from './support/creator';
import { hydrated } from './support/hydration';

/**
 * Stream alerts (BAUPLAN section 25, F-74): the creator sets them in
 * Studio › Live, tests them, makes the link of the browser source, and the
 * page /alerts shows the alerts over the stream.
 */

const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

function title(page: Page, name: string) {
  return page.getByRole('heading', { level: 1, name });
}

/** Opens the browser source as OBS would: a page of its own, waiting for its socket. */
async function openSource(page: Page, link: string): Promise<Page> {
  const source = await page.context().newPage();
  const socket = source.waitForEvent('websocket', (ws) =>
    ws.url().endsWith('/v1/stream-alerts/live'),
  );
  await source.goto(link);
  const ws = await socket;
  // The server answers the token with «ready»; alerts come after it.
  await ws.waitForEvent('framereceived', (frame) => String(frame.payload).includes('"ready"'));
  return source;
}

test.describe('Stream-Alerts', () => {
  test('F-74: set, test, link and show in the browser source; a new link ends the old one', async ({
    page,
  }) => {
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
    const obs = await openSource(page, link);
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
});
