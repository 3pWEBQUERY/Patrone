import { expect, test, type Page } from '@playwright/test';
import { freshAddress, signInLink } from '../support/mail';
import { addVirtualAuthenticator } from '../support/passkey';
import { authenticatorApp } from '../support/totp';
import { photoFolder, prototype, serveFontsLocally } from './prototypes';

/**
 * Photos for docs/berichte/03-anmeldung.md at 390 and 1440 px: the start
 * screen next to the onboarding prototype, and the views without a template
 * (F-06) on their own. Run with `pnpm --filter @aera/web report:photos anmeldung`.
 */

const out = photoFolder('03-anmeldung');

async function photo(
  page: Page,
  name: string,
  side: 'aera' | 'vorlage',
  width: number,
  // A dialog covers the window, not the whole page.
  fullPage = true,
) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: `${out}${name}-${width}-${side}.jpg`,
    type: 'jpeg',
    quality: 82,
    fullPage,
    // Hiding the caret would change the inputs before React has taken over the page.
    caret: 'initial',
  });
}

async function openPrototypeStart(page: Page) {
  await serveFontsLocally(page);
  await page.goto(prototype('Aera Onboarding'));
  await page.waitForTimeout(400);
}

async function requestLink(page: Page, address: string) {
  await page.getByLabel('E-Mail').fill(address);
  await page.getByRole('button', { name: 'Link senden' }).click();
  await expect(page.getByText(`Wir haben dir einen Link an ${address} geschickt.`)).toBeVisible();
}

const widthOf = (info: { project: { use: { viewport?: { width: number } | null } } }) =>
  info.project.use.viewport?.width ?? 0;

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('start and link sent', async ({ page }, info) => {
  const width = widthOf(info);
  await page.goto('/start');
  await photo(page, 'start', 'aera', width);
  // A new address each run: the API limits the links per address and hour.
  await requestLink(page, `mira-${Math.random().toString(36).slice(2, 6)}@example.com`);
  await photo(page, 'start-gesendet', 'aera', width);

  await openPrototypeStart(page);
  await photo(page, 'start', 'vorlage', width);
  await page.locator('#email').fill('mira@example.com');
  await page.locator('.step[data-step=start] button[type=submit]').click();
  await expect(page.locator('#start-sent')).toBeVisible();
  await photo(page, 'start-gesendet', 'vorlage', width);
});

test('sign-in, error and link views', async ({ page }, info) => {
  const width = widthOf(info);
  await page.goto('/anmelden');
  await photo(page, 'anmelden', 'aera', width);
  await page.goto('/anmelden?error=oauth_cancelled');
  await photo(page, 'anmelden-fehler', 'aera', width);
  await page.goto('/anmelden/link#token=kaputt');
  await expect(page.getByRole('heading', { name: 'Dieser Link passt nicht.' })).toBeVisible();
  await photo(page, 'link-ungueltig', 'aera', width);
});

test('account security and the second factor', async ({ page, context }, info) => {
  const width = widthOf(info);
  await addVirtualAuthenticator(context, page);
  const address = freshAddress('bericht');
  await page.goto('/start');
  await requestLink(page, address);
  await page.goto(await signInLink(address));
  await page.waitForURL(/\/konto\/sicherheit$/);
  await photo(page, 'sicherheit-neu', 'aera', width);

  await page.getByRole('button', { name: 'Authenticator-App einrichten' }).click();
  const app = authenticatorApp(await page.locator('code').innerText());
  await photo(page, 'sicherheit-app-einrichten', 'aera', width);
  const setUpAt = Date.now();
  await page.getByLabel('Code aus der App').fill(app.codeAt(setUpAt));
  await page.getByRole('button', { name: 'App bestätigen' }).click();
  await expect(page.getByText(/^Eingerichtet am/)).toBeVisible();
  await page.getByRole('button', { name: 'Passkey hinzufügen' }).click();
  await expect(page.getByText('Passkey 1')).toBeVisible();
  // The toasts are gone before the photo.
  await expect(page.getByRole('status').filter({ hasText: /\S/ })).toHaveCount(0, {
    timeout: 10_000,
  });
  await photo(page, 'sicherheit-geschuetzt', 'aera', width);

  await page.getByRole('button', { name: 'Auf allen Geräten abmelden' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await photo(page, 'sicherheit-dialog', 'aera', width, false);
  await page.getByRole('dialog').getByRole('button', { name: 'Überall abmelden' }).click();
  await page.waitForURL(/\/anmelden$/);

  await requestLink(page, address);
  await page.goto(await signInLink(address, 2));
  await page.waitForURL(/\/anmelden\/bestaetigen(\?|$)/);
  await photo(page, 'bestaetigen', 'aera', width);
});
