import { expect, test, type Browser, type Page, type Route } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { freshName, signUp } from './support/creator';
import { pngPicture } from './support/image';
import { consentLink, freshAddress, signInLink } from './support/mail';

// The onboarding after the account is open (BAUPLAN section 5): step by step
// as in the template, saved on the server, resumable on another device.

async function fillStepOne(page: Page, name: string, birth: [string, string, string]) {
  await page.getByLabel('Name', { exact: true }).fill(name);
  // The address is checked once typing rests (the first time, the dev server compiles).
  await expect(page.getByText(/ist frei\.$/)).toBeVisible({ timeout: 15_000 });
  await page.getByLabel('Tag').fill(birth[0]);
  await page.getByLabel('Monat').fill(birth[1]);
  await page.getByLabel('Jahr').fill(birth[2]);
}

const next = (page: Page) => page.getByRole('button', { name: 'Weiter' }).click();

const checklist = (page: Page) => page.getByRole('listitem');

test.describe('onboarding', () => {
  test('goes from the name to the draft as in the template', async ({ page }) => {
    await signUp(page, 'onboarding');
    await expect(page.getByRole('heading', { name: /Wie heisst\s*deine Seite\?/ })).toBeVisible();
    await expect(page.getByText('Schritt 1 von 5', { exact: true })).toBeVisible();
    await expectNoBlockingFindings(page);

    // Step 1 checks its fields before it goes on.
    await next(page);
    await expect(page.getByText('Gib deiner Seite einen Namen.')).toBeVisible();
    await expect(page.getByText('Gib dein Geburtsdatum ein.')).toBeVisible();
    const name = freshName();
    await fillStepOne(page, name, ['07', '03', '1990']);
    await expect(page.locator('#stage').getByText(name)).toBeVisible();
    await next(page);

    // Step 2: the types fill the stage and suggest the areas.
    await page.waitForURL(/\/start\/typ$/);
    await expect(page.getByText('Schritt 2 von 5', { exact: true })).toBeVisible();
    await next(page);
    await expect(page.getByText('Wähle mindestens eine Antwort.')).toBeVisible();
    await page.getByRole('checkbox', { name: /^Musik/ }).check();
    await page.getByRole('checkbox', { name: /^Video und Podcast/ }).check();
    await expect(page.locator('#stage').getByText('Video und Podcast, Musik')).toBeVisible();
    await expectNoBlockingFindings(page);
    await next(page);

    // Step 3: the suggestions are on; the inbox is open from 18.
    await page.waitForURL(/\/start\/bereiche$/);
    await expect(page.getByRole('switch', { name: /^Shop/ })).toBeChecked();
    await expect(page.getByRole('switch', { name: /^Postfach/ })).not.toBeChecked();
    await expect(page.getByRole('switch', { name: /^Kurse/ })).toBeDisabled();
    await page.getByRole('switch', { name: /^Postfach/ }).click();
    await expect(page.getByRole('switch', { name: /^Postfach/ })).toBeChecked();
    await expectNoBlockingFindings(page);
    await next(page);

    // Step 4: a profile picture, checked by the worker, and a colour.
    await page.waitForURL(/\/start\/aussehen$/);
    await page.getByLabel('Profilbild wählen').setInputFiles({
      name: 'profil.png',
      mimeType: 'image/png',
      buffer: pngPicture(480, 480, [46, 64, 160]),
    });
    await expect(page.getByText('Hochgeladen.', { exact: true })).toBeVisible({ timeout: 60_000 });
    await page.getByLabel('Titelbild wählen').setInputFiles({
      name: 'notiz.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('kein Bild'),
    });
    await expect(
      page.getByText('Dieses Format geht nicht. Nimm JPG, PNG oder WebP.'),
    ).toBeVisible();
    await page.getByRole('radio', { name: 'Kobalt' }).check();
    await expect(page.getByText('Kobalt', { exact: true })).toBeVisible();
    await expectNoBlockingFindings(page);
    await next(page);

    // Step 5: a tier at the suggested price, with the payout after the fee.
    await page.waitForURL(/\/start\/angebot$/);
    await expect(page.getByLabel('Name der Stufe')).toHaveValue('Mitglied');
    const price = page.getByLabel('Preis', { exact: true });
    await expect(price).toHaveValue('5');
    await page.getByRole('button', { name: 'Preis um 1 Franken erhöhen' }).click();
    await expect(price).toHaveValue('6');
    await expect(page.getByText(/^Von CHF.6\.00 kommen CHF.5\.70 bei dir an/)).toBeVisible();
    await price.fill('0.50');
    await page.getByRole('button', { name: 'Entwurf ansehen' }).click();
    await expect(page.getByText(/Der kleinste Preis ist CHF.1\./)).toBeVisible();
    await price.fill('7.5');
    await expectNoBlockingFindings(page);
    await page.getByRole('button', { name: 'Entwurf ansehen' }).click();

    // The draft and what is still missing before it goes live.
    await page.waitForURL(/\/start\/fertig$/);
    await expect(page.getByRole('heading', { name: /Dein Entwurf\s*steht\./ })).toBeVisible();
    await expect(page.getByText('4 erledigt, 4 offen')).toBeVisible();
    await expect(checklist(page).filter({ hasText: 'Erstes Angebot' })).toContainText(
      'Mitglied, CHF 7.50 im Monat',
    );
    await expect(checklist(page).filter({ hasText: 'Aussehen' })).toContainText(
      'Profilbild, Farbe',
    );
    await expect(checklist(page).filter({ hasText: 'Bereiche und Funktionen' })).toContainText(
      'Postfach',
    );
    await expectNoBlockingFindings(page);

    // Going back keeps every answer.
    await page.getByRole('button', { name: 'Antworten ändern' }).click();
    await page.waitForURL(/\/start\/name$/);
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue(name);
  });

  test('keeps a name typed before the page is ready', async ({ page }) => {
    await signUp(page, 'early');
    // Hold back the scripts, as on a slow phone: the name is typed into the
    // server's page, and the step takes it over once it is ready.
    let release = () => {};
    const ready = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/_next/static/chunks/**', async (route) => {
      await ready;
      await route.continue();
    });
    await page.goto('/start/name', { waitUntil: 'commit' });
    const name = freshName();
    await page.getByLabel('Name', { exact: true }).fill(name);
    await page.getByLabel('Tag').fill('07');
    await page.getByLabel('Monat').fill('03');
    await page.getByLabel('Jahr').fill('1990');
    release();
    await page.waitForLoadState('load');
    await expect(page.getByText(/ist frei\.$/)).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('#stage').getByText(name)).toBeVisible();
    await next(page);
    await page.waitForURL(/\/start\/typ$/);
  });

  test('picks up on another device where it stopped', async ({ page, browser }) => {
    const address = await signUp(page, 'resume');
    const name = freshName();
    await fillStepOne(page, name, ['01', '12', '1985']);
    await next(page);
    await page.waitForURL(/\/start\/typ$/);
    await page.getByRole('checkbox', { name: /^Text/ }).check();
    // Saved without «Weiter»: the tick is on the server.
    await expect(page.getByText('Gespeichert')).toBeVisible();

    const other = await signInElsewhere(browser, address);
    await other.waitForURL(/\/start\/typ$/);
    await expect(other.getByRole('checkbox', { name: /^Text/ })).toBeChecked();
    await expect(other.locator('#stage').getByText(name)).toBeVisible();
    // A step not reached yet leads back to where the onboarding stands.
    await other.goto('/start/angebot');
    await other.waitForURL(/\/start\/typ$/);
  });

  test('says when a tick was not saved and saves it on request (F-32)', async ({ page }) => {
    await signUp(page, 'offline');
    await fillStepOne(page, freshName(), ['01', '12', '1985']);
    await next(page);
    await page.waitForURL(/\/start\/typ$/);
    // The connection drops: the step's answers do not reach the server.
    const offline = (route: Route) => route.abort('internetdisconnected');
    await page.route('**/v1/onboarding/types', offline);
    await page.getByRole('checkbox', { name: /^Text/ }).check();
    await expect(page.getByText('Nicht gespeichert. Wir versuchen es erneut.')).toBeVisible();
    await expect(page.getByText('Nicht gespeichert. Prüfe deine Verbindung.')).toBeVisible({
      timeout: 15_000,
    });
    const retry = page.getByRole('button', { name: 'Erneut versuchen' });
    await expectNoBlockingFindings(page);

    await page.unroute('**/v1/onboarding/types', offline);
    await retry.click();
    await expect(page.getByText('Gespeichert')).toBeVisible();
    await expect(retry).toBeHidden();
    await page.reload();
    await expect(page.getByRole('checkbox', { name: /^Text/ })).toBeChecked();
  });

  test('asks a parent to consent under 18', async ({ page, browser }) => {
    await signUp(page, 'minor');
    await fillStepOne(page, freshName(), ['07', '03', String(new Date().getFullYear() - 16)]);
    await next(page);

    await page.waitForURL(/\/start\/zustimmung$/);
    await expect(page.getByText('Zwischenschritt', { exact: true })).toBeVisible();
    await expectNoBlockingFindings(page);
    const parent = freshAddress('parent');
    await page.getByLabel('Name der erziehungsberechtigten Person').fill('Eva Muster');
    await page.getByLabel('Ihre E-Mail').fill(parent);
    await next(page);
    await page.waitForURL(/\/start\/typ$/);

    // The parent opens the link without an account.
    const guardian = await (await browser.newContext({ locale: 'de-CH' })).newPage();
    await guardian.goto(await consentLink(parent));
    await expect(guardian.getByText(/als erziehungsberechtigte Person angegeben\./)).toBeVisible();
    await expectNoBlockingFindings(guardian);
    await guardian.getByRole('button', { name: 'Zustimmung geben' }).click();
    await expect(guardian.getByText('Gib deinen Namen ein.')).toBeVisible();
    await guardian.getByLabel('Dein Name').fill('Eva Muster');
    await guardian.getByLabel('Tag').fill('01');
    await guardian.getByLabel('Monat').fill('02');
    await guardian.getByLabel('Jahr').fill(String(new Date().getFullYear() - 15));
    await guardian.getByLabel(/erziehungsberechtigt und darf/).check();
    await guardian.getByLabel(/Ich stimme zu/).check();
    await guardian.getByRole('button', { name: 'Zustimmung geben' }).click();
    await expect(guardian.getByText('Zustimmen kann nur eine volljährige Person.')).toBeVisible();
    await guardian.getByLabel('Jahr').fill('1980');
    await guardian.getByRole('button', { name: 'Zustimmung geben' }).click();
    await expect(guardian.getByText(/^Du hast am .+ zugestimmt\./)).toBeVisible();

    // The creator sees it in the consent step and in the checklist.
    await page.goto('/start/zustimmung');
    await expect(page.getByText(/^Eva Muster hat am .+ zugestimmt\./)).toBeVisible();

    // Withdrawn with the same link; the creator is told.
    await guardian.getByRole('button', { name: 'Zustimmung widerrufen' }).click();
    await guardian.getByRole('button', { name: 'Ja, widerrufen' }).click();
    await expect(guardian.getByText(/Die Seite ist nicht öffentlich\./)).toBeVisible();
    await page.reload();
    await expect(page.getByText(/^Eva Muster hat die Zustimmung am .+ widerrufen\./)).toBeVisible();
  });

  test('says when the consent link is incomplete', async ({ page }) => {
    await page.goto('/zustimmung');
    await expect(
      page.getByText('Dieser Link ist unvollständig. Öffne ihn direkt aus der E-Mail.'),
    ).toBeVisible();
    await page.goto('/zustimmung#token=gibt-es-nicht');
    await expect(
      page.getByText('Diesen Link gibt es nicht. Öffne ihn direkt aus der E-Mail.'),
    ).toBeVisible();
  });
});

/** Signs in on a second, separate browser with the second sign-in mail. */
async function signInElsewhere(browser: Browser, address: string): Promise<Page> {
  const other = await (await browser.newContext({ locale: 'de-CH' })).newPage();
  await other.goto('/anmelden');
  await other.getByLabel('E-Mail').fill(address);
  await other.getByRole('button', { name: 'Link senden' }).click();
  await expect(other.getByText(`Wir haben dir einen Link an ${address} geschickt.`)).toBeVisible();
  await other.goto(await signInLink(address, 2));
  return other;
}
