import { expect, test, type Page } from '@playwright/test';
import { openPage } from '../support/creator';
import { hydrated } from '../support/hydration';
import { grantTier, userIdOf } from '../support/library';
import { newPerson } from '../support/staff';
import { photoFolder } from './prototypes';

/**
 * Photos of the account deletion (F-15, F-54) for docs/berichte/15-fan-bereich.md
 * at 390 and 1440 px. No prototype shows it (F-06): the photos show Aera
 * alone. Run with `pnpm --filter @aera/web report:photos kontoloeschung`.
 */

const out = photoFolder('15-kontoloeschung');

const widthOf = (info: { project: { use: { viewport?: { width: number } | null } } }) =>
  info.project.use.viewport?.width ?? 0;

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

test('deleting an account', async ({ page, browser }, info) => {
  test.slow();
  const width = widthOf(info);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const creator = await openPage(page, 'bericht-loeschen', { name: 'Lina Fort' });
  const editor = await page.request.get(`/v1/creators/${creator.creatorId}/page`);
  const { tiers } = (await editor.json()) as { tiers: { id: string }[] };
  const tierId = tiers[0]?.id;
  if (tierId === undefined) throw new Error('the onboarding made no tier');

  // A member deletes their account.
  const fan = await newPerson(browser, 'bericht-mitglied', page.viewportSize());
  const at = fan.page;
  await at.emulateMedia({ reducedMotion: 'reduce' });
  await grantTier(await userIdOf(at), creator.creatorId, tierId);
  await at.goto('/konto/daten');
  const open = at.getByRole('button', { name: 'Konto löschen', exact: true });
  await hydrated(open);
  await open.scrollIntoViewIfNeeded();
  await alone(at, 'daten-mit-loeschen', width);

  await open.click();
  const dialog = at.getByRole('dialog', { name: 'Konto endgültig löschen?' });
  const field = dialog.getByLabel('Gib zur Bestätigung deine E-Mail-Adresse ein');
  await field.fill('jemand@example.test');
  await dialog.getByRole('button', { name: 'Konto endgültig löschen' }).click();
  await expect(
    dialog.getByText('Die Adresse stimmt nicht mit deinem Konto überein.'),
  ).toBeVisible();
  await alone(at, 'dialog-falsche-adresse', width, false);

  await field.fill(fan.email);
  await dialog.getByRole('button', { name: 'Konto endgültig löschen' }).click();
  await at.waitForURL(/\/konto\/geloescht$/);
  await alone(at, 'geloescht', width);
  await at.context().close();

  // The team sees a deleted member, without an address.
  await page.goto('/studio');
  await page
    .getByRole('navigation', { name: 'Studio' })
    .getByRole('link', { name: 'Mitglieder', exact: true })
    .click();
  const row = page.getByRole('row').filter({ hasText: 'Gelöschtes Konto' });
  await row.getByRole('button', { name: 'Gelöschtes Konto' }).click();
  await expect(page.getByRole('dialog', { name: 'Gelöschtes Konto' })).toBeVisible();
  await alone(page, 'studio-geloeschtes-mitglied', width, false);
  await page.getByRole('button', { name: 'Schliessen' }).click();

  // The creator's own dialog names the page that goes offline.
  await page.goto('/konto/daten');
  const own = page.getByRole('button', { name: 'Konto löschen', exact: true });
  await hydrated(own);
  await own.click();
  await expect(page.getByText(/^Deine Seite «Lina Fort»/)).toBeVisible();
  await alone(page, 'dialog-creator', width, false);
});
