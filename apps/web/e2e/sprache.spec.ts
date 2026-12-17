import { expect, test } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { openPage, pageOrigin } from './support/creator';
import { hydrated } from './support/hydration';

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

/**
 * Where the language is chosen and which addresses carry it (F-31): the
 * start page and the feed have an English address under /en, every other
 * page follows the choice in the cookie, which holds for the whole domain.
 */
test.describe('language', () => {
  test('gives the start page and the feed an address per language (F-31)', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de-CH');
    await expect(page.locator('link[rel=alternate][hreflang=en]')).toHaveAttribute(
      'href',
      `${WEB_ORIGIN}/en`,
    );
    await expect(page.locator('link[rel=alternate][hreflang=de-CH]')).toHaveAttribute(
      'href',
      `${WEB_ORIGIN}/`,
    );
    await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', `${WEB_ORIGIN}/`);

    // The switch sits in the footer and leads to the English address.
    const footer = page.getByRole('contentinfo');
    const german = footer.getByRole('group', { name: 'Sprache' });
    await expect(german.getByRole('button', { name: 'Deutsch' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    await hydrated(german.getByRole('button', { name: 'English' }));
    await german.getByRole('button', { name: 'English' }).click();
    await expect(page).toHaveURL(`${WEB_ORIGIN}/en`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    // The page stays where the footer was; its sections are English.
    await expect(page.getByRole('heading', { level: 2, name: 'What Aera is' })).toBeAttached();

    await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', `${WEB_ORIGIN}/en`);
    await expect(
      page.getByRole('contentinfo').getByRole('link', { name: 'Discover' }),
    ).toHaveAttribute('href', '/en/entdecken');
    await expectNoBlockingFindings(page);

    // The choice holds: the German address leads to the English one.
    await page.goto('/entdecken?suche=Cello');
    await expect(page).toHaveURL(`${WEB_ORIGIN}/en/entdecken?suche=Cello`);
    await expect(page).toHaveTitle('Discover creators – Aera');
    // Pages without an address per language keep their one address, in the chosen language.
    await page.goto('/en/anmelden');
    await expect(page).toHaveURL(`${WEB_ORIGIN}/anmelden`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    // Back to German from the feed; the search goes along.
    await page.goto('/en/entdecken?suche=Cello');
    const english = page.getByRole('contentinfo').getByRole('group', { name: 'Language' });
    await hydrated(english.getByRole('button', { name: 'Deutsch' }));
    await english.getByRole('button', { name: 'Deutsch' }).click();
    await expect(page).toHaveURL(`${WEB_ORIGIN}/entdecken?suche=Cello`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'de-CH');
    await expect(page).toHaveTitle('Creator entdecken – Aera');
  });

  test('sends an English browser to /en, but /en stays English for everyone', async ({
    browser,
    page,
  }) => {
    const viewport = page.viewportSize();
    const context = await browser.newContext({
      baseURL: WEB_ORIGIN,
      locale: 'en',
      ...(viewport === null ? {} : { viewport }),
    });
    const english = await context.newPage();
    await english.goto('/');
    await expect(english).toHaveURL(`${WEB_ORIGIN}/en`);
    await context.close();

    // A shared English address stays English in a German browser.
    await page.goto('/en');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de-CH');
  });

  test('switches on a creator page, and the choice holds on the platform', async ({
    page,
    browserName,
  }) => {
    test.skip(
      browserName !== 'chromium',
      'Only Chromium resolves every name under localhost by itself; the others need /etc/hosts.',
    );
    const creator = await openPage(page, 'lang-page');
    await page.goto(`${pageOrigin(creator.address)}/`);
    const foot = page.getByText('Betrieben mit').locator('..');
    await foot
      .getByRole('group', { name: 'Sprache' })
      .getByRole('button', { name: 'English' })
      .click();
    await expect(page.getByText('Powered by')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page).toHaveURL(`${pageOrigin(creator.address)}/`);
    // The head follows the switch a moment later; axe looks once it has its title.
    await expect(page).toHaveTitle(/\S/);
    await expectNoBlockingFindings(page);

    // The cookie holds for the whole domain: the account is English too.
    await page.goto(`${WEB_ORIGIN}/konto/sicherheit`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(
      page.getByRole('group', { name: 'Language' }).getByRole('button', { name: 'English' }),
    ).toHaveAttribute('aria-current', 'true');
  });
});
