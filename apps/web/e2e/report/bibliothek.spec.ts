import { expect, test, type Page } from '@playwright/test';
import { pageOrigin } from '../support/creator';
import { hydrated } from '../support/hydration';
import { grantTier, libraryScene, playMuted, userIdOf } from '../support/library';
import { newPerson } from '../support/staff';
import { photoFolder } from './prototypes';

/**
 * Photos for docs/berichte/15-fan-bereich.md at 390 and 1440 px. No
 * prototype shows the fan area (F-06): the photos show Aera alone. Run with
 * `pnpm --filter @aera/web report:photos bibliothek`.
 */

const out = photoFolder('15-fan-bereich');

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

test('library, resuming and data export', async ({ page, browser }, info) => {
  test.slow();
  const width = widthOf(info);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const scene = await libraryScene(page, 'bericht-bibliothek', {
    episode: 'Folge 7: Nachtbus',
    fileName: 'Folge-7-Nachtbus.wav',
  });
  const { creator, episode } = scene;

  const fan = await newPerson(browser, 'bericht-fan', page.viewportSize());
  const at = fan.page;
  await at.emulateMedia({ reducedMotion: 'reduce' });
  await at.goto('/bibliothek');
  await expect(at.getByText('Noch nichts in deiner Bibliothek')).toBeVisible();
  await alone(at, 'bibliothek-leer', width);

  // A follower stops the episode at 0:42.
  await grantTier(await userIdOf(at), creator.creatorId, scene.tierId);
  await at.goto(`${pageOrigin(creator.address)}/`);
  const audio = at.locator(`audio[aria-label="${episode.fileName}"]`);
  const asked = at.waitForResponse((response) => response.url().endsWith('/position'));
  await playMuted(audio);
  await asked;
  const saved = at.waitForResponse(
    (response) => response.url().endsWith('/position') && response.request().method() === 'PUT',
  );
  await audio.evaluate((node: HTMLAudioElement) => {
    node.currentTime = 42;
    node.pause();
  });
  await saved;
  await at.getByRole('link', { name: 'Deine Bibliothek' }).scrollIntoViewIfNeeded();
  await alone(at, 'seite-fuss', width, false);

  await at.getByRole('link', { name: 'Deine Bibliothek' }).click();
  await expect(at.getByText('0:42 von 1:00')).toBeVisible();
  await alone(at, 'bibliothek', width);

  // The data export, written by the worker.
  await at
    .getByRole('navigation', { name: 'Dein Bereich' })
    .getByRole('link', { name: 'Daten' })
    .click();
  const ask = at.getByRole('button', { name: 'Export anfordern' });
  await hydrated(ask);
  await ask.click();
  await expect(at.getByText('Bereit', { exact: true })).toBeVisible({ timeout: 60_000 });
  await alone(at, 'daten', width);
  await at.context().close();

  // The creator's way in: Studio › Einstellungen › Konto.
  await page.goto('/studio/einstellungen');
  const account = page.getByRole('region', { name: 'Konto' });
  await account.scrollIntoViewIfNeeded();
  await alone(page, 'studio-konto', width, false);
});
