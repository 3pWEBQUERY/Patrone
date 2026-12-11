import { expect, test, type Page } from '@playwright/test';
import { pageOrigin } from '../support/creator';
import { livePage, makeStaff, newPerson, openAdminArea } from '../support/staff';
import { photoFolder } from './prototypes';

/**
 * Photos for docs/berichte/14-admin-moderation.md at 390 and 1440 px. No
 * prototype shows the admin area or the report path (F-06): the photos show
 * Aera alone. Run with `pnpm --filter @aera/web report:photos admin`.
 */

const out = photoFolder('14-admin-moderation');

const widthOf = (info: { project: { use: { viewport?: { width: number } | null } } }) =>
  info.project.use.viewport?.width ?? 0;

// Toasts would lie over the panel.
const HIDE_TOASTS = '[class*="Toast-module__toast"]{visibility:hidden !important}';

async function alone(page: Page, name: string, width: number, fullPage = true) {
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

function heading(page: Page, name: string) {
  return page.getByRole('heading', { level: 1, name, exact: true });
}

test('report path and admin areas', async ({ page, browser }, info) => {
  test.slow();
  const width = widthOf(info);
  const viewport = page.viewportSize();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const title = 'Nachtbus, Take 3';
  const creator = await livePage(page, 'bericht-mod', title);

  // A fan reports the post as a rights holder.
  const fan = await newPerson(browser, 'bericht-fan', viewport);
  await fan.page.emulateMedia({ reducedMotion: 'reduce' });
  await fan.page.goto(pageOrigin(creator.address));
  await fan.page.getByRole('button', { name: `Beitrag melden: ${title}` }).click();
  const dialog = fan.page.getByRole('dialog', { name: 'Beitrag melden' });
  await dialog.getByRole('radio', { name: 'Es verletzt mein Urheberrecht' }).check();
  await dialog
    .getByLabel('Was ist das Problem?')
    .fill('Der Beitrag nutzt meinen Song ohne Erlaubnis.');
  await dialog.getByLabel('Wem gehören die Rechte?').fill('Lena Muster, Komponistin');
  await dialog.getByLabel('Welches Werk ist betroffen?').fill('«Nachtbus», Single vom März');
  await alone(fan.page, 'melden', width, false);
  await dialog.getByRole('button', { name: 'Meldung senden' }).click();
  await expect(dialog.getByText('Danke. Die Moderation prüft deine Meldung.')).toBeVisible();
  await fan.page.context().close();

  // The admin finds it in the queue and reviews it.
  const person = await newPerson(browser, 'bericht-admin', viewport);
  const admin = await makeStaff(person.page, person.email, 'admin');
  const at = admin.page;
  await at.emulateMedia({ reducedMotion: 'reduce' });
  await at.goto('/admin');
  await at.addStyleTag({ content: HIDE_TOASTS });
  await expect(heading(at, 'Warteschlange')).toBeVisible();
  await expect(at.getByRole('link', { name: title }).first()).toBeVisible();
  await alone(at, 'warteschlange', width);

  await at.getByRole('link', { name: title }).first().click();
  await expect(heading(at, 'Meldung zum Urheberrecht')).toBeVisible();
  await at.getByRole('button', { name: 'Inhalt prüfen' }).click();
  await expect(
    at.getByRole('region', { name: 'Prüfung' }).getByText('Der erste Ton.'),
  ).toBeVisible();
  await at
    .getByLabel('Begründung')
    .fill('Der Beitrag verwendet Musik, an der du keine Rechte hast.');
  await alone(at, 'meldung', width);
  await at.getByRole('button', { name: 'Inhalt sperren' }).click();
  await expect(at.getByRole('button', { name: 'Sperre aufheben' })).toBeVisible();

  // The team sees why in «Mein Bereich».
  await page.goto('/mein-bereich');
  await expect(page.getByRole('region', { name: 'Von der Moderation gesperrt' })).toBeVisible();
  await alone(page, 'sperrhinweis', width);

  // Support: the creator's account, looked at with a reason.
  await openAdminArea(at, 'Support');
  await at.getByRole('textbox', { name: 'Konto' }).fill(creator.email);
  await at.getByLabel('Grund der Einsicht').fill('Rückfrage zur Sperre per E-Mail');
  await at.getByRole('button', { name: 'Konto ansehen' }).click();
  await expect(at.getByRole('region', { name: creator.email })).toBeVisible();
  await alone(at, 'support', width);

  await openAdminArea(at, 'Schalter');
  await alone(at, 'schalter', width);

  // A system message, with the band it puts on every page; then it ends.
  await openAdminArea(at, 'Systemmeldungen');
  const text = 'Heute ab 22 Uhr kurze Wartung. Zahlungen laufen weiter.';
  await at.getByLabel('Text Deutsch').fill(text);
  await at
    .getByLabel('Text Englisch')
    .fill('Short maintenance tonight from 10 pm. Payments go on.');
  await at.getByRole('button', { name: 'Systemmeldung veröffentlichen' }).click();
  await at.reload();
  await at.addStyleTag({ content: HIDE_TOASTS });
  await expect(
    at.getByRole('complementary', { name: 'Mitteilung von Aera' }).getByText(text),
  ).toBeVisible();
  await alone(at, 'systemmeldungen', width);
  await at
    .locator('li', { hasText: text })
    .first()
    .getByRole('button', { name: 'Beenden' })
    .click();
  await at
    .getByRole('dialog', { name: 'Systemmeldung beenden?' })
    .getByRole('button', { name: 'Beenden' })
    .click();
  await expect(at.locator('li', { hasText: text }).first().getByText('Beendet')).toBeVisible();

  // The log of this admin's own steps.
  await openAdminArea(at, 'Protokoll');
  await at.getByLabel('Person-ID').fill(admin.userId);
  await at.getByRole('button', { name: 'Filtern' }).click();
  await expect(at.getByRole('row').filter({ hasText: 'support.account_viewed' })).toHaveCount(1);
  await alone(at, 'protokoll', width);
  await at.context().close();
});
