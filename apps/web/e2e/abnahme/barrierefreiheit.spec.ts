import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from '../support/axe';
import { freshName, openMyArea, pageOrigin, signUp, STUDIO_START } from '../support/creator';
import { freshAddress } from '../support/mail';

/**
 * Criterion 16 (section 28): the pages and states that no other browser test
 * checks with axe. Empty states of a new creator and a new person, links that
 * are broken or incomplete, the page for addresses that lead nowhere, and the
 * main ways by keyboard. Which test checks which page and state is listed in
 * e2e/abnahme/seiten.ts.
 */

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

function heading(page: Page, name: string | RegExp): Locator {
  return page.getByRole('heading', { level: 1, name });
}

/**
 * The element with the focus is drawn as such (WCAG 2.4.7): an outline or a
 * ring of box-shadow, as the design tokens give every focusable element.
 */
async function expectFocusVisible(page: Page): Promise<void> {
  const drawn = await page.evaluate(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || active === document.body) return 'nothing focused';
    const style = getComputedStyle(active);
    const outline = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0;
    const ring = style.boxShadow !== 'none' && style.boxShadow !== '';
    return outline || ring
      ? 'drawn'
      : `not drawn: ${active.tagName.toLowerCase()} ${active.textContent?.trim().slice(0, 40) ?? ''}`;
  });
  expect(drawn).toBe('drawn');
}

test.describe('Barrierefreiheit (Kriterium 16)', () => {
  test('an address that leads nowhere shows its own page, in both languages', async ({
    page,
    browser,
  }) => {
    const response = await page.goto('/gibt-es-nicht');
    expect(response?.status()).toBe(404);
    await expect(heading(page, 'Diese Seite gibt es nicht.')).toBeVisible();
    await expect(page).toHaveTitle('Seite nicht gefunden – Aera');
    await expect(page.getByRole('link', { name: 'Startseite öffnen' })).toHaveAttribute(
      'href',
      new RegExp(`^${WEB_ORIGIN.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}/?$`),
    );
    await expectNoBlockingFindings(page);

    // A page's host that belongs to no live page: the same, nothing about it.
    const unknown = `${freshName().toLowerCase().replace(/\s+/g, '-')}-leer`;
    const onHost = await page.goto(`${pageOrigin(unknown)}/`);
    expect(onHost?.status()).toBe(404);
    await expect(heading(page, 'Diese Seite gibt es nicht.')).toBeVisible();
    await expect(page.getByText(unknown)).toHaveCount(0);
    await expectNoBlockingFindings(page);

    // In English, from the browser language.
    const context = await browser.newContext({ baseURL: WEB_ORIGIN, locale: 'en' });
    const english = await context.newPage();
    expect((await english.goto('/gibt-es-nicht'))?.status()).toBe(404);
    await expect(english.locator('html')).toHaveAttribute('lang', 'en');
    await expect(heading(english, 'This page doesn’t exist.')).toBeVisible();
    await expect(english).toHaveTitle('Page not found – Aera');
    await expectNoBlockingFindings(english);
    await context.close();
  });

  test('the studio of a new page, area by area, before anything is there', async ({ page }) => {
    test.slow();
    // Every area of the studio shows: the inbox for «Community», stream alerts for «Live».
    await openMyArea(page, 'a11y-studio', { areas: { on: ['inbox', 'stream', 'shop'] } });
    await page.goto('/studio');
    await expect(heading(page, STUDIO_START)).toBeVisible();
    await expect(page.getByText('Noch keine Zahlungen').first()).toBeVisible();
    await expectNoBlockingFindings(page);

    const areas: readonly { path: string; title: string; empty?: string }[] = [
      { path: 'inhalte', title: 'Inhalte' },
      // «Beitrag bearbeiten» (image 6): a new post, empty, with its preview.
      { path: 'inhalte/neu', title: 'Neuer Beitrag', empty: 'Gib einen Titel oder Text ein' },
      { path: 'angebote', title: 'Angebote' },
      { path: 'community', title: 'Community' },
      { path: 'live', title: 'Live' },
      { path: 'mitglieder', title: 'Mitglieder', empty: 'Noch keine Mitglieder' },
      { path: 'einnahmen', title: 'Einnahmen', empty: 'Noch keine Zahlungen' },
      { path: 'auswertungen', title: 'Auswertungen', empty: 'Noch keine Zahlen' },
      { path: 'einstellungen', title: 'Einstellungen' },
    ];
    for (const area of areas) {
      await page.goto(`/studio/${area.path}`);
      await expect(page).toHaveURL(new RegExp(`/studio/${area.path}$`));
      await expect(heading(page, area.title)).toBeVisible();
      if (area.empty !== undefined) await expect(page.getByText(area.empty).first()).toBeVisible();
      await expectNoBlockingFindings(page);
    }
  });

  test('the own area of a new person, before anything is there', async ({ page }) => {
    await signUp(page, 'a11y-fan');
    const pages: readonly { path: string; shows: string }[] = [
      { path: '/bibliothek', shows: 'Noch nichts in deiner Bibliothek' },
      { path: '/konto/mitgliedschaften', shows: 'Noch keine Mitgliedschaft' },
      { path: '/konto/postfach', shows: 'Noch keine Nachrichten' },
      { path: '/konto/benachrichtigungen', shows: 'Du folgst noch keiner Seite.' },
      { path: '/konto/daten', shows: 'Du hast noch keinen Export angefordert.' },
      { path: '/konto/sicherheit', shows: 'Noch kein Passkey.' },
    ];
    for (const { path, shows } of pages) {
      await page.goto(path);
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(page.getByText(shows).first()).toBeVisible();
      await expectNoBlockingFindings(page);
    }
  });

  test('the discovery feed without a hit', async ({ page }) => {
    await page.goto(`/entdecken?suche=${encodeURIComponent(`niemand ${freshName()}`)}`);
    await expect(page.getByText('Keine passenden Creator gefunden.')).toBeVisible();
    await expectNoBlockingFindings(page);
  });

  test('links that are incomplete or broken say so', async ({ page }) => {
    const links: readonly { path: string; shows: string | RegExp }[] = [
      { path: '/anmelden/link', shows: /Dieser Link\s*passt nicht\./ },
      {
        path: '/zustimmung',
        shows: 'Dieser Link ist unvollständig. Öffne ihn direkt aus der E-Mail.',
      },
      {
        path: '/zustimmung#token=gibt-es-nicht',
        shows: 'Diesen Link gibt es nicht. Öffne ihn direkt aus der E-Mail.',
      },
      {
        path: '/auszahlung-einrichten',
        shows: 'Dieser Link ist unvollständig. Öffne ihn direkt aus der E-Mail.',
      },
      {
        path: '/auszahlung-einrichten#token=gibt-es-nicht',
        shows: 'Diesen Link gibt es nicht. Öffne ihn direkt aus der E-Mail.',
      },
      { path: '/zahlung', shows: /Dieser Link\s*funktioniert nicht\./ },
      { path: '/zahlung#token=kaputt', shows: /Dieser Link\s*funktioniert nicht\./ },
      { path: '/abmelden', shows: /Dieser Link\s*gilt nicht\./ },
      {
        path: '/widerspruch',
        shows: 'Prüfe, ob du den ganzen Link aus der E-Mail geöffnet hast.',
      },
      {
        path: '/widerspruch#token=gibt-es-nicht',
        shows: 'Prüfe, ob du den ganzen Link aus der E-Mail geöffnet hast.',
      },
    ];
    for (const { path, shows } of links) {
      await page.goto(path);
      await expect(page.getByText(shows).first()).toBeVisible();
      await expectNoBlockingFindings(page);
    }
  });

  test('signs in by keyboard alone, with the focus always drawn', async ({ page }) => {
    await page.goto('/anmelden');
    await expect(page.getByLabel('E-Mail')).toBeVisible();
    await expectNoBlockingFindings(page);
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Zum Inhalt' });
    await expect(skip).toBeFocused();
    await expect(skip).toBeVisible();
    await expectFocusVisible(page);
    // The skip link leads past the header: the focus lies in the main content.
    await page.keyboard.press('Enter');
    await expect(page.locator('main#main')).toBeFocused();
    const email = page.getByLabel('E-Mail');
    for (
      let i = 0;
      i < 10 && !(await email.evaluate((field) => field === document.activeElement));
      i += 1
    ) {
      await page.keyboard.press('Tab');
      expect(
        await page.evaluate(() => document.querySelector('main')?.contains(document.activeElement)),
      ).toBe(true);
      await expectFocusVisible(page);
    }
    await expect(email).toBeFocused();
    const address = freshAddress('a11y-keys');
    await page.keyboard.type(address);
    await page.keyboard.press('Enter');
    await expect(page.getByText(`Wir haben dir einen Link an ${address} geschickt.`)).toBeVisible();
    await expectNoBlockingFindings(page);
  });

  test('skips to the content without losing the token of an e-mail link', async ({ page }) => {
    // The pages opened from an e-mail keep their token in the fragment.
    for (const path of ['/zahlung#token=kaputt', '/zustimmung#token=gibt-es-nicht']) {
      await page.goto(path);
      await page.keyboard.press('Tab');
      await expect(page.getByRole('link', { name: 'Zum Inhalt' })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.locator('main#main')).toBeFocused();
      expect(new URL(page.url()).hash).toBe(path.slice(path.indexOf('#')));
    }
  });

  test('keeps the focus inside a dialog of the product and gives it back', async ({ page }) => {
    await openMyArea(page, 'a11y-dialog');
    const create = page.getByRole('button', { name: 'Erstellen' });
    await create.focus();
    await expectFocusVisible(page);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Neue Stufe' });
    await expect(dialog.getByLabel('Name')).toBeFocused();
    // Tab goes round the dialog; the page behind it is inert. Chromium cycles
    // back into the dialog, Firefox may pass to the browser's own controls.
    const where = () =>
      dialog.evaluate((element) => {
        const active = document.activeElement;
        if (!active || active === document.body) return 'browser';
        return element.contains(active) ? 'dialog' : 'page';
      });
    for (let i = 0; i < 25; i += 1) {
      await page.keyboard.press('Tab');
      const at = await where();
      expect(at).not.toBe('page');
      if (at === 'dialog') await expectFocusVisible(page);
    }
    for (let i = 0; i < 5; i += 1) {
      await page.keyboard.press('Shift+Tab');
      expect(await where()).not.toBe('page');
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(create).toBeFocused();
    await expectNoBlockingFindings(page);
  });
});
