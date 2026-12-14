import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { hydrated } from './support/hydration';

/**
 * Section 13a: the start page as a scroll page. The four bars of the
 * wordmark open into a wall of films, the frosted glass is wiped off while
 * the person scrolls, and all of it rests when they prefer less motion. The
 * feed on the page has its own test in entdecken.spec.ts.
 */

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

const hero = (page: Page) => page.locator('section[aria-labelledby="hero-title"]');
const glass = (page: Page) => page.locator('#mitgliedschaft');
const bars = (page: Page) => page.getByRole('group', { name: 'Vier Beispielprofile' });

/** Opens the page and waits until its scripts run. */
async function open(page: Page): Promise<void> {
  await page.goto('/');
  await hydrated(bars(page).getByRole('button').first());
}

async function scrollTo(page: Page, top: number): Promise<void> {
  await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), top);
}

/** A scene's custom property as the script last set it. */
async function property(scene: Locator, name: string): Promise<number> {
  return scene.evaluate(
    (node, key) => Number.parseFloat((node as HTMLElement).style.getPropertyValue(key)),
    name,
  );
}

async function expectNoSidewaysScroll(page: Page): Promise<void> {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
}

test.describe('start page (section 13a)', () => {
  test('says what Aera is, names the five ways and leads into the onboarding', async ({ page }) => {
    await open(page);
    await expect(page).toHaveTitle('Aera – Verdiene mit deiner Arbeit, unter deinem Namen');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      /Verdiene mit\s*deiner Arbeit\.\s*Unter deinem Namen\./,
    );
    await expect(hero(page).getByRole('link', { name: 'Studio eröffnen' })).toHaveAttribute(
      'href',
      '/start',
    );
    await expect(hero(page).getByRole('link', { name: 'Creator entdecken' })).toHaveAttribute(
      'href',
      '#entdecken',
    );

    // Only what exists today: no courses and no live streams of one's own.
    const ways = page.locator('#fuer-creator');
    await expect(ways.getByRole('heading', { level: 3 })).toHaveText([
      'Mitgliedschaft',
      'Einzelner Beitrag',
      'Trinkgeld',
      'Bezahlte Nachricht',
      'Digitales Produkt',
    ]);
    await expect(ways.getByText('Kurse und eigene Livestreams folgen später.')).toBeVisible();

    // The steps carry the names of the onboarding.
    const start = page.locator('section[aria-labelledby="start-title"]');
    await expect(start.getByRole('listitem')).toHaveCount(5);
    for (const step of [
      'Name und Adresse',
      'Creator-Typ',
      'Bereiche und Funktionen',
      'Aussehen',
      'Erstes Angebot',
    ]) {
      await expect(start.getByRole('listitem').filter({ hasText: step })).toHaveCount(1);
    }
    await expect(start.getByRole('link', { name: 'Studio eröffnen' })).toHaveAttribute(
      'href',
      '/start',
    );

    await expectNoSidewaysScroll(page);
    await expectNoBlockingFindings(page);
  });

  test('an example profile opens from its bar and is marked as made up', async ({
    page,
    browserName,
  }) => {
    await open(page);
    await expect(bars(page).getByRole('button')).toHaveCount(4);
    const bar = bars(page).getByRole('button', {
      name: 'Mira Vale, Musik, Zürich, Beispiel. Profil öffnen',
    });
    await bar.focus();
    await page.keyboard.press('Enter');

    const profile = page.getByRole('dialog', { name: 'Mira Vale' });
    await expect(profile).toBeVisible();
    await expect(profile.getByText('Beispiel', { exact: true })).toBeVisible();
    // An example is nobody's page: nothing to keep and nothing to open.
    await expect(profile.getByRole('button', { name: 'Profil merken' })).toHaveCount(0);
    await expect(profile.getByRole('link', { name: 'Seite öffnen' })).toHaveCount(0);
    await expectNoBlockingFindings(page);

    await page.keyboard.press('Escape');
    await expect(profile).toBeHidden();
    await expect(bar).toBeFocused();

    // With the mouse the bar itself takes the focus, not the film inside it.
    // Only Chromium is sure to focus a button on a click.
    if (browserName === 'chromium') {
      await bar.click();
      await expect(profile).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(profile).toBeHidden();
      await expect(bar).toBeFocused();
    }
  });

  test('scrolling opens the wall of films and wipes the frosted glass off', async ({ page }) => {
    await open(page);
    const viewport = await page.evaluate(() => window.innerHeight);

    // The bars as in the wordmark, then a wall with a caption on every film.
    await expect(hero(page)).not.toHaveAttribute('data-open');
    await expect(hero(page).getByText('Kunst, Bern')).toBeHidden();
    const heroBox = await hero(page).evaluate((node) => node.getBoundingClientRect().height);
    await scrollTo(page, heroBox - viewport);
    await expect(hero(page)).toHaveAttribute('data-open', 'true');
    await expect.poll(() => property(hero(page), '--o')).toBe(1);
    for (const caption of [
      'Kunst, Bern',
      'Musik, Zürich',
      'Fotografie, Basel',
      'Podcasts, Hamburg',
    ]) {
      await expect(hero(page).getByText(caption)).toBeVisible();
    }
    await expectNoSidewaysScroll(page);

    // The post behind glass, then open. The scene is pinned on a wide screen
    // and follows the card on a narrow one.
    await scrollTo(page, 0);
    const scene = await glass(page).evaluate((node) => {
      const box = node.getBoundingClientRect();
      const card = node.querySelector('[role="img"]')?.getBoundingClientRect();
      return { top: box.top, height: box.height, card: card?.top ?? 0 };
    });
    const pinned = scene.height > 2 * viewport;
    await scrollTo(page, pinned ? scene.top : scene.card - viewport * 0.6);
    await expect(glass(page)).toHaveAttribute('data-step', 'before');
    await expect.poll(() => property(glass(page), '--w')).toBe(0);
    await expect(glass(page).getByText('Für Mitglieder, einzeln CHF 2')).toBeVisible();

    await scrollTo(
      page,
      pinned ? scene.top + scene.height - viewport : scene.card - viewport * 0.1,
    );
    await expect(glass(page)).toHaveAttribute('data-step', 'after');
    await expect.poll(() => property(glass(page), '--w')).toBe(1);
    await expect(glass(page).getByText('Freigeschaltet')).toBeVisible();
    await expectNoSidewaysScroll(page);
    await expectNoBlockingFindings(page);
  });

  test('the scenes are laid out before the scripts run, so the page does not grow later', async ({
    page,
  }) => {
    // The page as the server sends it: no script of the app arrives.
    await page.route(/\/_next\/static\/.*\.js(\?.*)?$/, (route) => route.abort());
    await page.goto('/');
    await expect(page.locator('#oben')).toHaveAttribute('data-motion', 'on');
    const pinned = await hero(page).evaluate(
      (node) => node.getBoundingClientRect().height > window.innerHeight * 1.5,
    );
    expect(pinned).toBe(true);

    // The button for the films keeps its place until it can do something.
    const toggle = glass(page).locator('button[disabled]');
    await expect(toggle).toBeHidden();
    expect((await toggle.boundingBox())?.height).toBe(44);
  });

  test('a link to a section lands on that section', async ({ page }) => {
    for (const id of ['mitgliedschaft', 'preise']) {
      // From another page, as the links in the masthead of «Entdecken» lead here.
      await page.goto('/entdecken');
      await page.goto(`/#${id}`);
      await hydrated(bars(page).getByRole('button').first());
      const aim = await page.evaluate(() =>
        parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop),
      );
      // The page scrolls there smoothly. A webfont swapping in on the way can
      // move the section by a line; a page that grew would miss it by windows.
      await expect
        .poll(
          async () =>
            Math.abs(
              (await page.locator(`#${id}`).evaluate((node) => node.getBoundingClientRect().top)) -
                aim,
            ),
          { timeout: 15_000 },
        )
        .toBeLessThan(120);
    }
  });

  test('the films load once the page has, and stop when the person stops them', async ({
    page,
    browserName,
  }) => {
    await open(page);
    const film = hero(page).locator('video').first();
    await expect(film).toHaveAttribute('src', /\.mp4$/);
    // Only Chromium is sure to bring the codec along; elsewhere the still
    // picture may stay in place.
    if (browserName === 'chromium') {
      await expect.poll(() => film.evaluate((video: HTMLVideoElement) => video.paused)).toBe(false);
    }

    await hero(page).getByRole('button', { name: 'Filme anhalten' }).click();
    await expect(hero(page).getByRole('button', { name: 'Filme abspielen' })).toBeVisible();
    for (const video of await page.locator('video').all()) {
      await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.paused)).toBe(true);
    }
  });

  test('with reduced motion every scene rests and no film loads until asked for', async ({
    browser,
    page,
  }) => {
    const viewport = page.viewportSize();
    const context = await browser.newContext({
      baseURL: WEB_ORIGIN,
      locale: 'de-CH',
      reducedMotion: 'reduce',
      ...(viewport === null ? {} : { viewport }),
    });
    const calm = await context.newPage();
    await open(calm);

    await expect(calm.locator('#oben')).not.toHaveAttribute('data-motion');
    const loaded = () =>
      calm
        .locator('video')
        .evaluateAll((videos) => videos.filter((video) => video.hasAttribute('src')).length);
    expect(await loaded()).toBe(0);

    // The hero stays the height of the window and never opens.
    const window = await calm.evaluate(() => innerHeight);
    const heroBox = await hero(calm).evaluate((node) => node.getBoundingClientRect().height);
    expect(heroBox).toBeLessThan(window * 1.5);
    await scrollTo(calm, heroBox);
    await expect(hero(calm)).not.toHaveAttribute('data-open');

    // The glass shows both states side by side.
    await glass(calm).scrollIntoViewIfNeeded();
    await expect(glass(calm)).toHaveAttribute('data-step', 'both');
    await expect(glass(calm).getByText('Freigeschaltet')).toBeVisible();
    await expect(glass(calm).getByText('Für Mitglieder, einzeln CHF 2')).toBeVisible();
    await expectNoSidewaysScroll(calm);
    await expectNoBlockingFindings(calm);

    // Asked for, the films of the hero load and play.
    await scrollTo(calm, 0);
    await hero(calm).getByRole('button', { name: 'Filme abspielen' }).click();
    await expect(hero(calm).getByRole('button', { name: 'Filme anhalten' })).toBeVisible();
    await expect.poll(loaded).toBeGreaterThanOrEqual(4);
    await context.close();
  });

  test('reads in English from the browser language', async ({ browser, page }) => {
    const viewport = page.viewportSize();
    const context = await browser.newContext({
      baseURL: WEB_ORIGIN,
      locale: 'en',
      ...(viewport === null ? {} : { viewport }),
    });
    const english = await context.newPage();
    await english.goto('/');
    await expect(english.locator('html')).toHaveAttribute('lang', 'en');
    await expect(english.getByRole('heading', { level: 1 })).toHaveText(
      /Earn from\s*your work\.\s*Under your own name\./,
    );
    await expect(hero(english).getByRole('link', { name: 'Open a studio' })).toHaveAttribute(
      'href',
      '/start',
    );
    const group = english.getByRole('group', { name: 'Four example profiles' });
    await expect(group.getByRole('button')).toHaveCount(4);
    await hydrated(group.getByRole('button').first());
    await expect(hero(english).getByRole('button', { name: 'Pause films' })).toBeVisible();
    await expectNoBlockingFindings(english);
    await context.close();
  });
});
