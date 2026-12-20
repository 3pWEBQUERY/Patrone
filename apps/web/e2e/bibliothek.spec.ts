import { readFile } from 'node:fs/promises';
import { expect, test, type Page, type Response } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { pageOrigin, signUp } from './support/creator';
import { hydrated } from './support/hydration';
import {
  grantTier,
  libraryScene,
  playMuted,
  startMuted,
  userIdOf,
  writeTextPosts,
} from './support/library';
import { mailText } from './support/mail';
import { newPerson } from './support/staff';

// The fan area (BAUPLAN section 15; F-50): the library, picking audio up
// where it stopped, and the export of one's own data. No template shows it
// (F-06); the views are built from the studio's cards and the page's tabs.

const heading = (page: Page) => page.getByRole('heading', { level: 1 });

const isPosition = (method: string) => (response: Response) =>
  response.url().endsWith('/position') && response.request().method() === method;

test.describe('Bibliothek', () => {
  test('lists what a fan holds and picks audio up where it stopped', async ({ page, browser }) => {
    test.slow();
    const scene = await libraryScene(page, 'library-page');
    const { creator, episode } = scene;
    const fan = await newPerson(browser, 'library-fan', page.viewportSize());
    const at = fan.page;

    // Nothing yet: the empty library, with the area's navigation.
    await at.goto('/bibliothek');
    await expect(heading(at)).toHaveText('Deine Bibliothek an einem Ort.');
    const nav = at.getByRole('navigation', { name: 'Dein Bereich' });
    await expect(nav.getByRole('link', { name: 'Bibliothek' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(at.getByText('Noch nichts in deiner Bibliothek')).toBeVisible();
    await expectNoBlockingFindings(at);

    // As a follower the episode plays; the spot is saved when it stops.
    await grantTier(await userIdOf(at), creator.creatorId, scene.tierId);
    await at.goto(`${pageOrigin(creator.address)}/beitraege`);
    const audio = at.locator(`audio[aria-label="${episode.fileName}"]`);
    await expect(audio).toHaveCount(1);
    const asked = at.waitForResponse(isPosition('GET'));
    await playMuted(audio);
    expect(((await (await asked).json()) as { resumeAtMs: number }).resumeAtMs).toBe(0);
    const saved = at.waitForResponse(isPosition('PUT'));
    await audio.evaluate((node: HTMLAudioElement) => {
      node.currentTime = 30;
      node.pause();
    });
    const put = await saved;
    expect(put.status()).toBe(200);
    expect(put.request().postDataJSON()).toEqual({ positionMs: 30_000 });

    // Back on the page, it goes on from there.
    await at.reload();
    const again = at.waitForResponse(isPosition('GET'));
    await playMuted(audio);
    expect(((await (await again).json()) as { resumeAtMs: number }).resumeAtMs).toBe(30_000);
    await expect
      .poll(() => audio.evaluate((node: HTMLAudioElement) => node.currentTime))
      .toBeGreaterThanOrEqual(29.9);
    const pausedAgain = at.waitForResponse(isPosition('PUT'));
    await audio.evaluate((node: HTMLAudioElement) => {
      node.currentTime = 30;
      node.pause();
    });
    await pausedAgain;

    // Pressed before the page's script ran, as on a slow line: still from there.
    let release = () => {};
    const ready = new Promise<void>((resolve) => (release = resolve));
    await at.route('**/_next/static/chunks/**', async (route) => {
      await ready;
      await route.continue();
    });
    await at.goto(`${pageOrigin(creator.address)}/beitraege`, { waitUntil: 'commit' });
    await expect(audio).toHaveCount(1);
    const early = at.waitForResponse(isPosition('GET'));
    await startMuted(audio);
    release();
    expect(((await (await early).json()) as { resumeAtMs: number }).resumeAtMs).toBe(30_000);
    await expect
      .poll(() => audio.evaluate((node: HTMLAudioElement) => node.currentTime))
      .toBeGreaterThanOrEqual(29.9);
    await at.unrouteAll();
    const pausedEarly = at.waitForResponse(isPosition('PUT'));
    await audio.evaluate((node: HTMLAudioElement) => {
      node.currentTime = 30;
      node.pause();
    });
    await pausedEarly;

    // Twenty-one newer posts push the episode off the page's first twenty.
    await writeTextPosts(page, creator, 20);

    // The page's foot leads to the library.
    await at.goto(`${pageOrigin(creator.address)}/`);
    await at.getByRole('link', { name: 'Deine Bibliothek' }).click();
    await expect(at).toHaveURL(/\/bibliothek$/);
    const resume = at.getByRole('region', { name: 'Weiterhören' });
    await expect(resume.getByRole('link', { name: episode.title })).toBeVisible();
    await expect(resume.getByText('0:30 von 1:00')).toBeVisible();
    await expect(resume.getByText(`${creator.name} · ${episode.fileName}`)).toBeVisible();
    const card = at.getByRole('region', { name: creator.name });
    await expect(card.getByText(scene.tierName, { exact: true })).toBeVisible();
    await expect(card.getByText(/^Seit \d+\. \w+/)).toBeVisible();
    // Nothing sticks out to the side, on a phone neither. Measured once the
    // page's styles apply: the texts above can show before a slow
    // development server has sent the stylesheet, and unstyled the
    // navigation runs off the side.
    await expect
      .poll(() =>
        at.evaluate(() =>
          [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].every(
            (link) => link.sheet !== null,
          ),
        ),
      )
      .toBe(true);
    const wide = await at.evaluate(() => document.documentElement.scrollWidth);
    expect(wide).toBeLessThanOrEqual(at.viewportSize()?.width ?? 0);
    // Every area of the navigation is wholly in sight; none hides off the side.
    await expect(nav.getByRole('link')).toHaveCount(6);
    for (const link of await nav.getByRole('link').all()) {
      await expect(link).toBeInViewport({ ratio: 1 });
    }
    await expect(card.getByRole('link', { name: 'Seite öffnen' })).toHaveAttribute(
      'href',
      `${pageOrigin(creator.address)}/`,
    );
    await expectNoBlockingFindings(at);

    // The link loads the page until the episode is there, and shows it.
    await resume.getByRole('link', { name: episode.title }).click();
    await expect(at).toHaveURL(new RegExp(`#beitrag-${episode.id}$`));
    const post = at.locator(`#beitrag-${episode.id}`);
    await expect(post).toBeInViewport();
    await expect(post.getByRole('heading', { name: episode.title })).toBeVisible();
    await at.context().close();

    // The creator reaches their own library and data from the studio's settings.
    await page.goto('/studio/einstellungen');
    const account = page.getByRole('region', { name: 'Konto' });
    await account.locator('a[href="/konto/daten"]').click();
    await expect(page).toHaveURL(/\/konto\/daten$/);
    await page.goto('/studio/einstellungen');
    await account.locator('a[href="/bibliothek"]').click();
    await expect(page).toHaveURL(/\/bibliothek$/);
    await expect(page.getByText('Noch nichts in deiner Bibliothek')).toBeVisible();
  });

  test('moves between the areas of one’s own account', async ({ page }) => {
    await signUp(page, 'library-account');
    await page.goto('/konto/sicherheit');
    const nav = page.getByRole('navigation', { name: 'Dein Bereich' });
    await nav.getByRole('link', { name: 'Daten' }).click();
    await expect(page).toHaveURL(/\/konto\/daten$/);
    await expect(nav.getByRole('link', { name: 'Daten' })).toHaveAttribute('aria-current', 'page');
    await nav.getByRole('link', { name: 'Benachrichtigungen' }).click();
    await expect(page).toHaveURL(/\/konto\/benachrichtigungen$/);
    await nav.getByRole('link', { name: 'Bibliothek' }).click();
    await expect(page).toHaveURL(/\/bibliothek$/);
  });
});

test.describe('Daten', () => {
  test('writes the export, sends an e-mail and hands out the archive', async ({ page }) => {
    test.slow();
    const email = await signUp(page, 'data-export');
    await page.goto('/konto/daten');
    await expect(heading(page)).toHaveText('Deine Daten zum Mitnehmen.');
    await expect(page.getByText('Du hast noch keinen Export angefordert.')).toBeVisible();
    await expect(page.getByText(/liegt es 7 Tage hier zum Herunterladen\.$/)).toBeVisible();
    await expectNoBlockingFindings(page);

    // «Konto löschen» below has a status line of its own.
    const card = page.getByRole('region', { name: 'Datenexport' });
    const ask = card.getByRole('button', { name: 'Export anfordern' });
    await hydrated(ask);
    await ask.click();
    await expect(card.getByRole('status')).toHaveText(
      'Export angefordert. Du bekommst eine E-Mail, sobald er bereit ist.',
    );
    // The worker writes it; the list asks again until it is ready.
    const row = page.getByRole('listitem').filter({ hasText: /^Angefordert am/ });
    await expect(row).toHaveCount(1);
    await expect(row.getByText('Bereit')).toBeVisible({ timeout: 60_000 });
    await expect(row.getByText(/^Herunterladen bis .+ · \d+ KB$/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Export anfordern' })).toBeEnabled();
    // "Once it is ready" no longer holds.
    await expect(card.getByRole('status')).toHaveText('');
    await expectNoBlockingFindings(page);

    const mail = await mailText(email, 'Deine Daten sind bereit');
    expect(mail).toMatch(/\/konto\/daten/);

    const download = page.waitForEvent('download');
    await row.getByRole('link', { name: /^Export vom .+ herunterladen$/ }).click();
    const archive = await download;
    expect(archive.suggestedFilename()).toMatch(/^aera-\d{4}-\d{2}-\d{2}\.zip$/);
    const bytes = await readFile(await archive.path());
    expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK');
  });
});
