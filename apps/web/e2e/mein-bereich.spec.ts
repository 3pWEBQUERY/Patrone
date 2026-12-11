import { expect, test, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { openPage, pageOrigin, signUp } from './support/creator';
import { pngPicture } from './support/image';

// The creator's page and «Mein Bereich» (BAUPLAN section 6): edited where it
// stands, saved on the server, shown to fans as the server hands it out, and
// reachable on the page's own host only for its team while it is a draft.

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

// On narrow screens «Gespeichert» is out of sight, as in the template, but still announced.
const saved = (page: Page) =>
  expect(page.getByRole('status').filter({ hasText: 'Gespeichert' })).toBeAttached();

/** The section headings of the sheet, in order. */
const sectionOrder = (page: Page) =>
  page
    .locator('[data-section]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-section')));

async function openMyArea(page: Page, label: string) {
  const creator = await openPage(page, label);
  await page.goto('/mein-bereich');
  await expect(page.getByRole('textbox', { name: 'Name deiner Seite' })).toHaveText(creator.name);
  return creator;
}

test.describe('Mein Bereich', () => {
  test('edits the page where it stands and keeps it', async ({ page }) => {
    const creator = await openMyArea(page, 'mb-edit');
    await expect(page).toHaveTitle(`${creator.name} – Mein Bereich – Aera`);
    await expect(page.getByText('Entwurf', { exact: true })).toBeVisible();
    await expect(page.getByText(`${creator.address}.aera.localhost`)).toBeVisible();
    await expectNoBlockingFindings(page);

    // Name: Enter keeps it, Escape goes back, too short is refused.
    const name = page.getByRole('textbox', { name: 'Name deiner Seite' });
    const renamed = `${creator.name} Live`;
    await name.click();
    await name.fill(renamed);
    await name.press('Enter');
    await saved(page);
    await name.click();
    await name.fill('Anders');
    await name.press('Escape');
    await expect(name).toHaveText(renamed);
    await name.click();
    await name.fill('A');
    await name.press('Enter');
    await expect(page.getByText('Der Name braucht mindestens 2 Zeichen.')).toBeVisible();
    await expect(name).toHaveText(renamed);

    // Tagline and «Über mich» are saved once typing rests.
    const tagline = page.getByRole('textbox', { name: 'Kurzbeschreibung' });
    await tagline.click();
    await tagline.fill('Musik zwischen Nachtbus und Tonstudio.');
    await tagline.press('Enter');
    await page.getByRole('textbox', { name: 'Über mich' }).fill('Ich mache Musik.\n\nSeit 2010.');

    // Colour: the palette opens with the current colour chosen.
    await page.getByRole('button', { name: 'Farbe: Kobalt' }).click();
    await expect(page.getByRole('radio', { name: 'Kobalt' })).toBeFocused();
    // The arrow keys move through the colours; a click lands on the swatch.
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('radio', { name: 'Salbei' })).toBeChecked();
    await expect(page.getByRole('button', { name: 'Farbe: Salbei' })).toBeVisible();
    await page.locator('label', { has: page.getByRole('radio', { name: 'Ziegel' }) }).click();
    await expect(page.getByRole('button', { name: 'Farbe: Ziegel' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Farbe: Ziegel' })).toBeFocused();

    // Tip amounts: one of the three sets.
    await page.getByRole('radio', { name: '5, 10, 20' }).check();
    await expect(page.getByText('CHF 20', { exact: true })).toBeVisible();
    await saved(page);

    await page.reload();
    await expect(name).toHaveText(renamed);
    await expect(tagline).toHaveText('Musik zwischen Nachtbus und Tonstudio.');
    await expect(page.getByRole('textbox', { name: 'Über mich' })).toHaveValue(
      'Ich mache Musik.\n\nSeit 2010.',
    );
    await expect(page.getByRole('button', { name: 'Farbe: Ziegel' })).toBeVisible();
    await expect(page.getByRole('radio', { name: '5, 10, 20' })).toBeChecked();
    await expect(page.getByText('CHF 20', { exact: true })).toBeVisible();
  });

  test('moves, hides and adds sections', async ({ page }) => {
    await openMyArea(page, 'mb-sections');
    expect(await sectionOrder(page)).toEqual(['about', 'membership', 'posts', 'shop', 'tips']);

    // «Über mich» cannot go up or be hidden; «Trinkgeld» cannot go down.
    await expect(page.getByRole('button', { name: 'Über mich nach oben schieben' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Über mich ausblenden' })).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Trinkgeld nach unten schieben' }),
    ).toBeDisabled();

    // Moving keeps the focus on the button and says where the section is now.
    const up = page.getByRole('button', { name: 'Shop nach oben schieben' });
    await up.click();
    await expect(up).toBeFocused();
    await expect(page.getByText('Shop ist jetzt Abschnitt 3 von 5.')).toBeAttached();
    expect(await sectionOrder(page)).toEqual(['about', 'membership', 'shop', 'posts', 'tips']);

    // Hiding can be undone; the section's contents stay.
    await page.getByRole('button', { name: 'Beiträge ausblenden' }).click();
    await expect(
      page.getByText('Beiträge ausgeblendet. Die Inhalte bleiben erhalten.'),
    ).toBeVisible();
    expect(await sectionOrder(page)).toEqual(['about', 'membership', 'shop', 'tips']);
    await expect(page.getByRole('button', { name: 'Beiträge', exact: true })).toBeFocused();
    await page.getByRole('button', { name: 'Rückgängig' }).click();
    await expect(page.locator('[data-section=posts]')).toBeVisible();
    expect(await sectionOrder(page)).toEqual(['about', 'membership', 'shop', 'posts', 'tips']);

    // Hidden, then added again: it comes back at the end.
    await page.getByRole('button', { name: 'Trinkgeld ausblenden' }).click();
    await expect(
      page.getByText('Trinkgeld ausgeblendet. Die Inhalte bleiben erhalten.'),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Trinkgeld geben' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Mitgliedschaft ausblenden' }).click();
    await page.getByRole('button', { name: 'Trinkgeld', exact: true }).click();
    await expect(page.locator('[data-section=tips]')).toBeVisible();
    expect(await sectionOrder(page)).toEqual(['about', 'shop', 'posts', 'tips']);

    // Courses and forum come later (F-03).
    await expect(page.getByRole('button', { name: /^Kurse/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: /^Forum/ })).toBeDisabled();

    await page.reload();
    await expect(page.locator('[data-section=tips]')).toBeVisible();
    expect(await sectionOrder(page)).toEqual(['about', 'shop', 'posts', 'tips']);
    await expect(page.getByRole('button', { name: 'Mitgliedschaft', exact: true })).toBeEnabled();
  });

  test('shows the page as fans see it', async ({ page }) => {
    await openMyArea(page, 'mb-fan');
    await page.getByRole('textbox', { name: 'Über mich' }).fill('Neue Songs jeden Monat.');
    await page.getByRole('radio', { name: /Als Fan/ }).check();
    await expect(
      page.getByText('So sehen Fans deine Seite. Entwürfe und leere Abschnitte sind ausgeblendet.'),
    ).toBeVisible();

    // What the server hands out: the text just typed, no empty sections, no editing.
    await expect(page.getByText('Neue Songs jeden Monat.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Mitgliedschaft', level: 2 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Beiträge', level: 2 })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Shop', level: 2 })).toHaveCount(0);
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /nach oben schieben/ })).toHaveCount(0);
    await expectNoBlockingFindings(page);

    await page.getByRole('radio', { name: 'Seite' }).check();
    await expect(page.getByRole('textbox', { name: 'Über mich' })).toHaveValue(
      'Neue Songs jeden Monat.',
    );
  });

  test('changes the pictures', async ({ page }) => {
    await openMyArea(page, 'mb-pictures');
    await page.getByLabel('Profilbild hochladen').setInputFiles({
      name: 'profil.png',
      mimeType: 'image/png',
      buffer: pngPicture(400, 400, [40, 70, 184]),
    });
    await expect(page.getByText('Profilbild gespeichert.')).toBeVisible({ timeout: 60_000 });
    await page.getByLabel('Titelbild hochladen').setInputFiles({
      name: 'titel.png',
      mimeType: 'image/png',
      buffer: pngPicture(1200, 400, [255, 179, 140]),
    });
    await expect(page.getByText('Titelbild gespeichert.')).toBeVisible({ timeout: 60_000 });

    await page.reload();
    await expect(page.getByLabel('Titelbild ändern')).toBeAttached();
    const pictures = page.locator('article img');
    await expect(pictures).toHaveCount(2);
    for (const picture of await pictures.all()) {
      await expect(picture).toHaveJSProperty('complete', true);
      expect(await picture.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(
        0,
      );
    }
  });

  test('offers what can be created and says what comes later', async ({ page }) => {
    await openMyArea(page, 'mb-create');
    const create = page.getByRole('button', { name: 'Erstellen' });
    await create.click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem')).toHaveCount(5);
    for (const item of await menu.getByRole('menuitem').all()) {
      await expect(item).toHaveAttribute('aria-disabled', 'true');
    }
    await expect(menu.getByRole('menuitem', { name: /Stream/ })).toContainText('Kommt später');
    await expect(menu.getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem').nth(1)).toBeFocused();
    await page.keyboard.press('End');
    await expect(menu.getByRole('menuitem').last()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(create).toBeFocused();
    // Studio comes with its own section.
    await expect(page.getByRole('radio', { name: 'Studio' })).toBeDisabled();
  });
});

test.describe('the way to Mein Bereich', () => {
  test('leads a finished onboarding there', async ({ page }) => {
    await openPage(page, 'mb-way');
    await page.goto('/anmelden/weiter');
    await page.waitForURL(/\/mein-bereich$/);
    await page.goto('/start/fertig');
    await page.getByRole('link', { name: 'Zu meiner Seite' }).click();
    await page.waitForURL(/\/mein-bereich$/);
  });

  test('asks to finish the onboarding first', async ({ page }) => {
    await signUp(page, 'mb-blocker');
    // Without a page yet, the way leads to step 1.
    await page.goto('/mein-bereich');
    await page.waitForURL(/\/start\/name$/);

    const session = (await (await page.request.get('/v1/auth/session')).json()) as {
      csrfToken: string;
    };
    const name = `Mara ${Date.now().toString(36)}`;
    const response = await page.request.put('/v1/onboarding/name', {
      headers: { 'x-csrf-token': session.csrfToken, origin: WEB_ORIGIN },
      data: {
        name,
        address: name.toLowerCase().replace(/\s+/g, '-'),
        birthDate: { day: '07', month: '03', year: '1990' },
        measurementConsent: false,
        patreonMovePlanned: false,
      },
    });
    expect(response.status()).toBe(200);

    await page.goto('/mein-bereich');
    await expect(
      page.getByRole('heading', { name: /Dein Onboarding\s*ist noch offen\./ }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Erstellen' })).toBeDisabled();
    await expectNoBlockingFindings(page);
    await page.getByRole('link', { name: 'Onboarding fortsetzen' }).click();
    await page.waitForURL(/\/start\/typ$/);
  });
});

test.describe('the page on its own host', () => {
  test('shows the draft only to its team', async ({ page, browser, browserName }) => {
    test.skip(
      browserName !== 'chromium',
      'Only Chromium resolves every name under localhost by itself; the others need /etc/hosts.',
    );
    const creator = await openPage(page, 'mb-host');
    const origin = pageOrigin(creator.address);

    const own = await page.goto(`${origin}/`);
    expect(own?.status()).toBe(200);
    await expect(page).toHaveTitle(`${creator.name} – Aera`);
    await expect(
      page.getByText(
        'Diese Seite ist ein Entwurf. Fans sehen sie erst, wenn du sie veröffentlichst.',
      ),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Mein Bereich öffnen' })).toHaveAttribute(
      'href',
      `${WEB_ORIGIN}/mein-bereich`,
    );
    await expect(page.getByRole('heading', { name: creator.name, level: 1 })).toBeVisible();
    await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/);
    await expectNoBlockingFindings(page);

    // The page route answers only on the page's own host.
    const direct = await page.goto(`/seite/${creator.address}`);
    expect(direct?.status()).toBe(404);

    // Nobody else sees the draft: not signed in, or signed in as someone else.
    const stranger = await browser.newContext({ locale: 'de-CH' });
    const strangerPage = await stranger.newPage();
    expect((await strangerPage.goto(`${origin}/`))?.status()).toBe(404);
    await signUp(strangerPage, 'mb-host-other');
    expect((await strangerPage.goto(`${origin}/`))?.status()).toBe(404);
    await stranger.close();
  });
});
