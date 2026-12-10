import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test.describe('component overview', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/bauteile');
    await expect(page.getByRole('heading', { name: 'Schaltflächen' })).toBeVisible();
  });

  test('has no serious or critical accessibility findings', async ({ page }) => {
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    const blocking = results.violations.filter((violation) =>
      ['serious', 'critical'].includes(violation.impact ?? ''),
    );
    expect(blocking.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
  });

  test('serves the self-hosted fonts', async ({ page }) => {
    await page.evaluate(() => document.fonts.ready);
    const fonts = await page.evaluate(() =>
      [...document.fonts]
        .filter((font) => font.status === 'loaded')
        .map((font) => font.family.replaceAll('"', '')),
    );
    expect(fonts).toContain('Instrument Sans Variable');
    expect(fonts).toContain('Instrument Serif');
    const external = await page.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .filter((name) => !name.startsWith(location.origin)),
    );
    expect(external).toEqual([]);
  });

  test('offers a skip link to the main content', async ({ page }) => {
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Zum Inhalt' });
    await expect(skip).toBeFocused();
    await expect(skip).toHaveAttribute('href', '#main');
    await expect(page.locator('main#main')).toHaveCount(1);
  });

  test('opens the dialog, traps focus and returns it on Escape', async ({ page }) => {
    // Other «Jetzt veröffentlichen» buttons belong to the button specimens.
    const trigger = page
      .locator('#overlays-title')
      .locator('..')
      .getByRole('button', { name: 'Jetzt veröffentlichen' });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Seite veröffentlichen?' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Jetzt veröffentlichen' })).toBeFocused();
    await expect(dialog).toContainText('für alle sichtbar');
    // The page behind a modal dialog is inert. Tab moves through the dialog and may
    // then pass to the browser's own controls (Chromium cycles back into the dialog,
    // Firefox stays there), but it never reaches the page.
    const focusWhere = () =>
      dialog.evaluate((element) => {
        const active = document.activeElement;
        if (!active || active === document.body) return 'browser';
        return element.contains(active)
          ? `dialog:${active.textContent || active.getAttribute('aria-label')}`
          : 'page';
      });
    const visited = new Set<string>();
    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('Tab');
      const where = await focusWhere();
      expect(where).not.toBe('page');
      visited.add(where);
    }
    expect(visited).toContain('dialog:Noch nicht');
    // Backwards from the main action reaches the close button inside the dialog.
    await dialog.getByRole('button', { name: 'Jetzt veröffentlichen' }).focus();
    await page.keyboard.press('Shift+Tab');
    expect(await focusWhere()).toBe('dialog:Schliessen');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('publishes from the dialog and confirms with a toast', async ({ page }) => {
    const section = page.locator('#overlays-title').locator('..');
    await section.getByRole('button', { name: 'Jetzt veröffentlichen' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Jetzt veröffentlichen' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(
      page.getByRole('status').filter({ hasText: 'Deine Seite ist live.' }),
    ).toBeVisible();
    await expect(section.getByText('Öffentlich', { exact: true })).toBeVisible();
  });

  test('closes the dialog with the close button', async ({ page }) => {
    const section = page.locator('#overlays-title').locator('..');
    await section.getByRole('button', { name: 'Jetzt veröffentlichen' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Schliessen' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
  });

  test('undoes a deletion from the toast', async ({ page }) => {
    const section = page.locator('#overlays-title').locator('..');
    await section.getByRole('button', { name: 'Löschen' }).click();
    const toast = page.getByRole('status').filter({ hasText: 'Beitrag gelöscht.' });
    await expect(toast).toBeVisible();
    await expect(section.getByText('1', { exact: true })).toBeVisible();
    await toast.getByRole('button', { name: 'Rückgängig' }).click();
    await expect(section.getByText('0', { exact: true })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Rückgängig gemacht.' })).toHaveCount(
      1,
    );
  });

  test('moves through reached onboarding steps only', async ({ page }) => {
    const progress = page.getByRole('navigation', { name: 'Fortschritt' });
    await expect(progress).toContainText('Schritt 2 von 5');
    await expect(
      progress.getByRole('button', { name: 'Schritt 5: Erstes Angebot, noch offen' }),
    ).toBeDisabled();
    await progress.getByRole('button', { name: 'Schritt 4: Aussehen' }).click();
    await expect(progress).toContainText('Schritt 4 von 5');
    await expect(
      progress.getByRole('button', { name: 'Schritt 4: Aussehen, aktuell' }),
    ).toHaveAttribute('aria-current', 'step');
  });

  test('operates switches, chips and segments with the keyboard', async ({ page }) => {
    const tips = page.getByRole('switch', { name: /Trinkgeld/ });
    await tips.focus();
    await page.keyboard.press('Space');
    await expect(tips).toBeChecked();
    await expect(page.getByRole('switch', { name: /Forum/ })).toBeDisabled();

    const all = page.getByRole('radio', { name: 'Alle' });
    await all.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('radio', { name: 'Neu, 30 Tage' })).toBeChecked();

    const membership = page.getByRole('radio', { name: 'Mitgliedschaft' });
    await membership.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('radio', { name: 'Trinkgeld' })).toBeChecked();
  });

  test('names the chosen colour', async ({ page }) => {
    await page.getByRole('radio', { name: 'Kobalt' }).check();
    await expect(page.getByText('Kobalt', { exact: true })).toBeVisible();
  });
});

test.describe('language', () => {
  test('follows the browser language', async ({ browser }) => {
    const context = await browser.newContext({ locale: 'en-US' });
    const page = await context.newPage();
    await page.goto('/bauteile');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeAttached();
    await context.close();
  });

  test('switches between German and English and remembers the choice', async ({ page }) => {
    await page.goto('/bauteile');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de-CH');
    const switcher = page.getByRole('group', { name: 'Sprache' });
    await expect(switcher.getByRole('button', { name: 'Deutsch' })).toHaveAttribute(
      'aria-current',
      'true',
    );

    await switcher.getByRole('button', { name: 'English' }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('navigation', { name: 'Progress' })).toContainText('Step 2 of 5');
    await expect(
      page.getByRole('group', { name: 'Language' }).getByRole('button', { name: 'English' }),
    ).toHaveAttribute('aria-current', 'true');

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    const cookie = (await page.context().cookies()).find((entry) => entry.name === 'aera-locale');
    expect(cookie).toMatchObject({ value: 'en', httpOnly: true, sameSite: 'Lax' });

    await page
      .getByRole('group', { name: 'Language' })
      .getByRole('button', { name: 'Deutsch' })
      .click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'de-CH');
  });

  test('switches the language without JavaScript', async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, locale: 'de-CH' });
    const page = await context.newPage();
    await page.goto('/bauteile');
    await page
      .getByRole('group', { name: 'Sprache' })
      .getByRole('button', { name: 'English' })
      .click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('group', { name: 'Language' })).toBeVisible();
    await context.close();
  });
});
