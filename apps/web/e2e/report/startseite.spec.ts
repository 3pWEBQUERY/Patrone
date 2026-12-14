import { expect, test, type Browser, type Page } from '@playwright/test';
import { hydrated } from '../support/hydration';
import { photoFolder } from './prototypes';

/**
 * Photos for docs/berichte/13a-startseite.md at 390 and 1440 px: the scroll
 * page scene by scene, and once more at rest with reduced motion. The page
 * no longer follows the prototype «Aera Startseite» (Alexander's order of
 * 14.12.2026), so Aera stands alone. The feed and the calculator keep their
 * photos in 13-entdecken. Run with
 * `pnpm --filter @aera/web report:photos startseite`.
 */

const out = photoFolder('13a-startseite');
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

const widthOf = (info: { project: { use: { viewport?: { width: number } | null } } }) =>
  info.project.use.viewport?.width ?? 0;

async function visitor(browser: Browser, page: Page, reduced: boolean): Promise<Page> {
  const viewport = page.viewportSize();
  const context = await browser.newContext({
    baseURL: WEB_ORIGIN,
    locale: 'de-CH',
    reducedMotion: reduced ? 'reduce' : 'no-preference',
    ...(viewport === null ? {} : { viewport }),
    deviceScaleFactor: 2,
  });
  const fan = await context.newPage();
  await fan.goto('/');
  await hydrated(
    fan.getByRole('group', { name: 'Vier Beispielprofile' }).getByRole('button').first(),
  );
  await fan.evaluate(() => document.fonts.ready);
  return fan;
}

/** Where the scenes begin and how tall they are, measured at the top of the page. */
async function measure(page: Page) {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  return page.evaluate(() => {
    const box = (selector: string) => {
      const rect = document.querySelector(selector)?.getBoundingClientRect();
      return { top: rect?.top ?? 0, height: rect?.height ?? 0 };
    };
    return {
      window: window.innerHeight,
      hero: box('section[aria-labelledby="hero-title"]'),
      ways: box('#fuer-creator'),
      lastWay: box('#fuer-creator li:last-child'),
      glass: box('#mitgliedschaft'),
      card: box('#mitgliedschaft [role="img"]'),
      fans: box('#community'),
      studio: box('section[aria-labelledby="studio-title"]'),
      start: box('section[aria-labelledby="start-title"]'),
      end: document.documentElement.scrollHeight,
    };
  });
}

async function photo(page: Page, name: string, width: number, top: number): Promise<void> {
  await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), top);
  // The films fade in over their still pictures.
  await page.waitForTimeout(1100);
  await page.screenshot({
    path: `${out}${name}-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 72,
    caret: 'initial',
  });
}

test('the start page, scene by scene', async ({ page, browser }, info) => {
  test.slow();
  const width = widthOf(info);
  const fan = await visitor(browser, page, false);
  const at = await measure(fan);
  const pinnedGlass = at.glass.height > 2 * at.window;
  // On a wide screen the cards stack: the last one arrives under four tabs.
  const stacked =
    (await fan
      .locator('#fuer-creator li')
      .first()
      .evaluate((node) => getComputedStyle(node).position)) === 'sticky';

  await photo(fan, 'oben', width, 0);
  await photo(fan, 'filmwand', width, at.hero.top + (at.hero.height - at.window) * 0.86);
  await expect(fan.locator('section[aria-labelledby="hero-title"]')).toHaveAttribute(
    'data-open',
    'true',
  );
  await photo(fan, 'wege', width, stacked ? at.lastWay.top - 16 - 4 * 68 : at.ways.top - 20);
  await photo(
    fan,
    'milchglas-vorher',
    width,
    pinnedGlass
      ? at.glass.top + (at.glass.height - at.window) * 0.05
      : at.card.top - at.window * 0.6,
  );
  await expect(fan.locator('#mitgliedschaft')).toHaveAttribute('data-step', 'before');
  await photo(
    fan,
    'milchglas-nachher',
    width,
    pinnedGlass
      ? at.glass.top + (at.glass.height - at.window) * 0.92
      : at.card.top - at.window * 0.1,
  );
  await expect(fan.locator('#mitgliedschaft')).toHaveAttribute('data-step', 'after');
  await photo(fan, 'fans', width, at.fans.top - 20);
  await photo(fan, 'studio', width, at.studio.top - 20);
  await photo(fan, 'start', width, at.start.top - 20);
  await photo(fan, 'fuss', width, at.end);
  await fan.context().close();
});

test('the start page at rest, with reduced motion', async ({ page, browser }, info) => {
  const width = widthOf(info);
  const calm = await visitor(browser, page, true);
  const at = await measure(calm);
  await expect(calm.locator('#oben')).not.toHaveAttribute('data-motion');
  await photo(calm, 'ruhe-oben', width, 0);
  await photo(calm, 'ruhe-milchglas', width, at.card.top - at.window * 0.2);
  await expect(calm.locator('#mitgliedschaft')).toHaveAttribute('data-step', 'both');
  await calm.context().close();
});
