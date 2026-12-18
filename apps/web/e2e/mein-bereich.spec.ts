import { expect, test, type Page, type Route } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { openMyArea, openPage, pageOrigin, signUp } from './support/creator';
import { openTab } from './support/hydration';
import { pdfDocument, pngPicture } from './support/image';

// The creator's page and «Mein Bereich» (BAUPLAN section 6): edited where it
// stands, saved on the server, shown to fans as the server hands it out, and
// reachable on the page's own host only for its team while it is a draft.

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

// On narrow screens «Gespeichert» is out of sight, as in the template, but still announced.
const saved = (page: Page) =>
  expect(page.getByRole('status').filter({ hasText: /^Gespeichert$/ })).toBeAttached();

/** The section headings of the sheet, in order. */
const sectionOrder = (page: Page) =>
  page
    .locator('[data-section]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-section')));

/** «Bearbeiten» on a section, then «Abschnitt entfernen» (F-91). */
async function removeSection(page: Page, name: string) {
  await page.getByRole('button', { name: `${name} bearbeiten` }).click();
  await page.getByRole('button', { name: 'Abschnitt entfernen' }).click();
}

test.describe('Mein Bereich', () => {
  test('edits the page where it stands and keeps it', async ({ page }) => {
    const creator = await openMyArea(page, 'mb-edit');
    await expect(page).toHaveTitle(`${creator.name} – Mein Bereich – Aera`);
    await expect(page.getByText('Entwurf', { exact: true })).toBeVisible();
    // The address bar of the sheet; the checklist names the host as well.
    await expect(
      page
        .getByRole('article', { name: 'Deine Seite' })
        .getByText(`${creator.address}.aera.localhost`),
    ).toBeVisible();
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

    // Colour (F-91): six swatches in the side column, the current one chosen.
    const side = page.getByRole('navigation', { name: 'Seite gestalten' });
    await expect(side.getByRole('radio', { name: 'Kobalt' })).toBeChecked();
    // The arrow keys move through the colours; a click lands on the swatch.
    await side.getByRole('radio', { name: 'Kobalt' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(side.getByRole('radio', { name: 'Salbei' })).toBeChecked();
    await side.locator('label', { has: page.getByRole('radio', { name: 'Ziegel' }) }).click();
    await expect(side.getByRole('radio', { name: 'Ziegel' })).toBeChecked();

    // Tip amounts: one of the three sets. «Gespeichert» still stands from the
    // colour, so the reload waits for the answer to this change itself.
    const tipsStored = page.waitForResponse(
      (response) =>
        response.url().endsWith('/page/tips') &&
        response.request().method() === 'PUT' &&
        response.ok(),
    );
    await page.getByRole('radio', { name: '5, 10, 20' }).check();
    await expect(page.getByText('CHF 20', { exact: true })).toBeVisible();
    await tipsStored;
    await saved(page);

    await page.reload();
    await expect(name).toHaveText(renamed);
    await expect(tagline).toHaveText('Musik zwischen Nachtbus und Tonstudio.');
    await expect(page.getByRole('textbox', { name: 'Über mich' })).toHaveValue(
      'Ich mache Musik.\n\nSeit 2010.',
    );
    await expect(side.getByRole('radio', { name: 'Ziegel' })).toBeChecked();
    await expect(page.getByRole('radio', { name: '5, 10, 20' })).toBeChecked();
    await expect(page.getByText('CHF 20', { exact: true })).toBeVisible();
  });

  test('says when a change was not saved and saves it on request (F-32)', async ({ page }) => {
    await openMyArea(page, 'mb-offline');
    // The connection drops: every change of the page text fails.
    const offline = (route: Route) =>
      route.request().method() === 'PATCH' ? route.abort('internetdisconnected') : route.fallback();
    await page.route('**/v1/creators/*/page', offline);

    const tagline = page.getByRole('textbox', { name: 'Kurzbeschreibung' });
    await tagline.click();
    await tagline.fill('Lieder für unterwegs.');
    await tagline.press('Enter');
    // Tried again by itself first, then it asks the person, also on the phone.
    await expect(page.getByText('Nicht gespeichert. Wir versuchen es erneut.')).toBeVisible();
    await expect(page.getByText('Nicht gespeichert. Prüfe deine Verbindung.')).toBeVisible({
      timeout: 15_000,
    });
    const retry = page.getByRole('button', { name: 'Erneut versuchen' });
    await expect(retry).toBeVisible();
    await expectNoBlockingFindings(page);

    // Back online: one click saves what was typed.
    await page.unroute('**/v1/creators/*/page', offline);
    await retry.click();
    await saved(page);
    await expect(retry).toBeHidden();
    await page.reload();
    await expect(tagline).toHaveText('Lieder für unterwegs.');
  });

  test('moves, removes and adds sections', async ({ page }) => {
    await openMyArea(page, 'mb-sections');
    expect(await sectionOrder(page)).toEqual(['about', 'membership', 'posts', 'shop', 'tips']);

    // «Über mich» cannot go up or be removed; «Trinkgeld» cannot go down.
    await expect(page.getByRole('button', { name: 'Über mich nach oben schieben' })).toBeDisabled();
    await page.getByRole('button', { name: 'Über mich bearbeiten' }).click();
    await expect(page.getByRole('button', { name: 'Text ändern' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Abschnitt entfernen' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Über mich bearbeiten' })).toBeFocused();
    await expect(
      page.getByRole('button', { name: 'Trinkgeld nach unten schieben' }),
    ).toBeDisabled();

    // Moving keeps the focus on the button and says where the section is now.
    const up = page.getByRole('button', { name: 'Shop nach oben schieben' });
    await up.click();
    await expect(up).toBeFocused();
    await expect(page.getByText('Shop ist jetzt Abschnitt 3 von 5.')).toBeAttached();
    expect(await sectionOrder(page)).toEqual(['about', 'membership', 'shop', 'posts', 'tips']);

    // Removing can be undone; the section's contents stay.
    await removeSection(page, 'Beiträge');
    await expect(page.getByText('Beiträge entfernt. Die Inhalte bleiben erhalten.')).toBeVisible();
    expect(await sectionOrder(page)).toEqual(['about', 'membership', 'shop', 'tips']);
    await expect(page.getByRole('button', { name: 'Abschnitt hinzufügen' })).toBeFocused();
    await page.getByRole('button', { name: 'Rückgängig' }).click();
    await expect(page.locator('[data-section=posts]')).toBeVisible();
    expect(await sectionOrder(page)).toEqual(['about', 'membership', 'shop', 'posts', 'tips']);

    // Removed, then added again: it comes back at the end.
    await removeSection(page, 'Trinkgeld');
    await expect(page.getByText('Trinkgeld entfernt. Die Inhalte bleiben erhalten.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Trinkgeld geben' })).toHaveCount(0);
    // Saves go one after the other, so adding «Trinkgeld» is sent only once
    // removing «Mitgliedschaft» is answered. The reload waits for that last save:
    // reloading earlier can cancel it, and twice in CI WebKit found «Trinkgeld»
    // missing after the reload.
    const tipsAdded = page.waitForResponse(
      (response) =>
        response.url().endsWith('/page/sections') &&
        response.request().method() === 'PUT' &&
        (response.request().postDataJSON() as { sections: string[] }).sections.includes('tips') &&
        response.ok(),
    );
    await removeSection(page, 'Mitgliedschaft');
    await page.getByRole('button', { name: 'Abschnitt hinzufügen' }).click();
    await page.getByRole('button', { name: 'Trinkgeld', exact: true }).click();
    await expect(page.locator('[data-section=tips]')).toBeVisible();
    // The focus goes to the new section in the side column.
    await expect(page.getByRole('button', { name: 'Trinkgeld verschieben' })).toBeFocused();
    expect(await sectionOrder(page)).toEqual(['about', 'shop', 'posts', 'tips']);
    await tipsAdded;

    // Courses come later (F-03); the forum is there since part 6a of section 31 (F-94).
    await page.getByRole('button', { name: 'Abschnitt hinzufügen' }).click();
    await expect(page.getByRole('button', { name: /^Kurse/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: /^Forum/ })).toBeEnabled();

    await page.reload();
    await expect(page.locator('[data-section=tips]')).toBeVisible();
    expect(await sectionOrder(page)).toEqual(['about', 'shop', 'posts', 'tips']);
    await page.getByRole('button', { name: 'Abschnitt hinzufügen' }).click();
    await expect(page.getByRole('button', { name: 'Mitgliedschaft', exact: true })).toBeEnabled();
  });

  test('hides a section from fans and shows it again (F-91)', async ({ page }) => {
    await openMyArea(page, 'mb-eye');
    const side = page.getByRole('navigation', { name: 'Seite gestalten' });
    const eye = side.getByRole('button', { name: 'Mitgliedschaft für Fans sichtbar' });
    await expect(eye).toHaveAttribute('aria-pressed', 'true');
    await eye.click();
    await expect(eye).toHaveAttribute('aria-pressed', 'false');
    await expect(
      page.getByText('Mitgliedschaft ausgeblendet. Fans sehen den Abschnitt nicht mehr.'),
    ).toBeAttached();
    await expect(side.getByText('ausgeblendet', { exact: true })).toBeVisible();
    // On the page it stays, with its content and a note; the tabs and the
    // button «Mitglied werden» leave it out.
    const membership = page.locator('[data-section=membership]');
    await expect(membership).toBeVisible();
    await expect(
      membership.getByText('Ausgeblendet. Fans sehen diesen Abschnitt nicht.'),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Mitglied werden' })).toHaveCount(0);
    await saved(page);

    // Fans don't see it.
    await page.getByRole('radio', { name: /Als Fan/ }).check();
    await expect(
      page.getByText('So sehen Fans deine Seite. Entwürfe und leere Abschnitte sind ausgeblendet.'),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Mitgliedschaft', level: 2 })).toHaveCount(0);

    // After a reload the eye is still closed; one click shows it again, also
    // from the section's own tools.
    await page.getByRole('radio', { name: 'Seite', exact: true }).check();
    await page.reload();
    await expect(eye).toHaveAttribute('aria-pressed', 'false');
    await page.getByRole('button', { name: 'Mitgliedschaft einblenden' }).click();
    await expect(eye).toHaveAttribute('aria-pressed', 'true');
    await expect(
      page.locator('[data-section=membership]').getByText('Ausgeblendet.', { exact: false }),
    ).toHaveCount(0);
    await saved(page);
    await expectNoBlockingFindings(page);
  });

  test('moves a section with the arrow keys on its grip (F-91)', async ({ page }) => {
    await openMyArea(page, 'mb-grip');
    const grip = page.getByRole('button', { name: 'Shop verschieben' });
    await grip.focus();
    await page.keyboard.press('ArrowUp');
    await expect(page.getByText('Shop ist jetzt Abschnitt 3 von 5.')).toBeAttached();
    expect(await sectionOrder(page)).toEqual(['about', 'membership', 'shop', 'posts', 'tips']);
    await expect(grip).toBeFocused();
    await page.keyboard.press('ArrowDown');
    expect(await sectionOrder(page)).toEqual(['about', 'membership', 'posts', 'shop', 'tips']);
    // Choosing a section in the side column marks it on the page.
    await page.getByRole('button', { name: 'Beiträge', exact: true }).click();
    await expect(page.locator('[data-section=posts]')).toHaveAttribute('data-selected', 'true');
  });

  test('keeps the newest order on screen while saves are on their way', async ({ page }) => {
    await openMyArea(page, 'mb-quick');
    expect(await sectionOrder(page)).toEqual(['about', 'membership', 'posts', 'shop', 'tips']);

    // Both saves wait at the door until the test lets them through, so the
    // answer to the first one comes while the second is still on its way.
    let letFirstThrough = () => {};
    let letSecondThrough = () => {};
    const first = new Promise<void>((resolve) => (letFirstThrough = resolve));
    const second = new Promise<void>((resolve) => (letSecondThrough = resolve));
    await page.route('**/page/sections', async (route) => {
      const { sections } = route.request().postDataJSON() as { sections: string[] };
      await (sections.includes('shop') ? first : second);
      await route.continue();
    });

    await removeSection(page, 'Mitgliedschaft');
    await removeSection(page, 'Shop');
    expect(await sectionOrder(page)).toEqual(['about', 'posts', 'tips']);

    // The first answer still lists «Shop»; the screen keeps the newer order.
    letFirstThrough();
    await expect(
      page.getByText('Mitgliedschaft entfernt. Die Inhalte bleiben erhalten.'),
    ).toBeVisible();
    expect(await sectionOrder(page)).toEqual(['about', 'posts', 'tips']);

    const lastSaved = page.waitForResponse(
      (response) => response.url().endsWith('/page/sections') && response.ok(),
    );
    letSecondThrough();
    await lastSaved;
    expect(await sectionOrder(page)).toEqual(['about', 'posts', 'tips']);
    await page.unroute('**/page/sections');

    await page.reload();
    await expect(page.locator('[data-section=posts]')).toBeVisible();
    expect(await sectionOrder(page)).toEqual(['about', 'posts', 'tips']);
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

    await page.getByRole('radio', { name: 'Seite', exact: true }).check();
    await expect(page.getByRole('textbox', { name: 'Über mich' })).toHaveValue(
      'Neue Songs jeden Monat.',
    );
  });

  test('adds the FAQ, asks and answers there, and shows it to fans (F-05)', async ({ page }) => {
    await openMyArea(page, 'mb-faq');
    // «Termine» comes with live and calls (F-05); the FAQ can be added now.
    await page.getByRole('button', { name: 'Abschnitt hinzufügen' }).click();
    await expect(page.getByRole('button', { name: /^Termine/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: /^Termine/ })).toContainText('Kommt später');
    await page.getByRole('button', { name: 'FAQ', exact: true }).click();
    const faq = page.locator('[data-section=faq]');
    await expect(faq.getByRole('heading', { name: 'FAQ', level: 2 })).toBeVisible();
    await expect(faq.getByText('Noch keine Fragen')).toBeVisible();

    // A question needs a question and an answer.
    await faq.getByRole('button', { name: 'Frage hinzufügen' }).click();
    let dialog = page.getByRole('dialog', { name: 'Frage hinzufügen' });
    await expect(dialog.getByRole('textbox', { name: 'Frage' })).toBeFocused();
    await dialog.getByRole('button', { name: 'Frage speichern' }).click();
    await expect(dialog.getByText('Schreib eine Frage.')).toBeVisible();
    await dialog.getByRole('textbox', { name: 'Frage' }).fill('Wie oft kommt etwas Neues?');
    await dialog.getByRole('button', { name: 'Frage speichern' }).click();
    await expect(dialog.getByText('Schreib eine Antwort.')).toBeVisible();
    await expect(dialog.getByRole('textbox', { name: 'Antwort' })).toBeFocused();
    await dialog
      .getByRole('textbox', { name: 'Antwort' })
      .fill('Jeden Monat ein Song.\n\nManchmal zwei.');
    await dialog.getByRole('button', { name: 'Frage speichern' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('Frage gespeichert.')).toBeVisible();

    await faq.getByRole('button', { name: 'Frage hinzufügen' }).click();
    dialog = page.getByRole('dialog', { name: 'Frage hinzufügen' });
    await dialog.getByRole('textbox', { name: 'Frage' }).fill('Kann ich jederzeit kündigen?');
    await dialog.getByRole('textbox', { name: 'Antwort' }).fill('Ja, zum Ende des Monats.');
    await dialog.getByRole('button', { name: 'Frage speichern' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(faq.getByText('2 von 30 Fragen')).toBeVisible();

    // Moving keeps the focus on the question's other button at the top.
    await faq
      .getByRole('button', { name: 'Kann ich jederzeit kündigen? nach oben schieben' })
      .click();
    await expect(
      faq.getByRole('button', { name: 'Kann ich jederzeit kündigen? nach unten schieben' }),
    ).toBeFocused();
    const questions = faq.locator('li strong');
    await expect(questions).toHaveText([
      'Kann ich jederzeit kündigen?',
      'Wie oft kommt etwas Neues?',
    ]);

    // Changed in its dialog, kept after reading anew.
    await faq.getByRole('button', { name: 'Wie oft kommt etwas Neues? bearbeiten' }).click();
    dialog = page.getByRole('dialog', { name: 'Frage bearbeiten' });
    await dialog.getByRole('textbox', { name: 'Frage' }).fill('Wie oft gibt es Neues?');
    await dialog.getByRole('button', { name: 'Frage speichern' }).click();
    await expect(dialog).toHaveCount(0);
    await page.reload();
    await expect(page.locator('[data-section=faq] li strong')).toHaveText([
      'Kann ich jederzeit kündigen?',
      'Wie oft gibt es Neues?',
    ]);
    await expectNoBlockingFindings(page);

    // Fans open each answer on its own.
    await page.getByRole('radio', { name: /Als Fan/ }).check();
    const fanFaq = page.locator('#sec-faq');
    await expect(fanFaq.getByRole('heading', { name: 'FAQ', level: 2 })).toBeVisible();
    await expect(fanFaq.getByText('Jeden Monat ein Song.')).toBeHidden();
    await fanFaq.getByText('Wie oft gibt es Neues?').click();
    await expect(fanFaq.getByText('Jeden Monat ein Song.')).toBeVisible();
    await expect(fanFaq.getByText('Manchmal zwei.')).toBeVisible();
    await expect(fanFaq.getByText('Ja, zum Ende des Monats.')).toBeHidden();
    await expectNoBlockingFindings(page);

    // Deleted in its dialog; hidden, fans no longer see the FAQ.
    await page.getByRole('radio', { name: 'Seite', exact: true }).check();
    await page
      .locator('[data-section=faq]')
      .getByRole('button', { name: 'Kann ich jederzeit kündigen? bearbeiten' })
      .click();
    dialog = page.getByRole('dialog', { name: 'Frage bearbeiten' });
    await dialog.getByRole('button', { name: 'Löschen' }).click();
    await dialog.getByRole('button', { name: 'Ja, löschen' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('Frage gelöscht.')).toBeVisible();
    await expect(page.locator('[data-section=faq] ol > li')).toHaveCount(1);
    await removeSection(page, 'FAQ');
    await expect(page.locator('[data-section=faq]')).toHaveCount(0);
    await page.getByRole('radio', { name: /Als Fan/ }).check();
    await expect(page.getByRole('heading', { name: 'Mitgliedschaft', level: 2 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'FAQ', level: 2 })).toHaveCount(0);
  });

  test('changes font, mode and logo of the page (F-38)', async ({ page }) => {
    const creator = await openMyArea(page, 'mb-look');
    const sheet = page.getByRole('article', { name: 'Deine Seite' });
    await page.getByRole('button', { name: 'Schrift und Modus: Ändern' }).click();
    let dialog = page.getByRole('dialog', { name: 'Aussehen deiner Seite' });
    await expect(dialog.getByRole('radio', { name: /^Klar/ })).toBeFocused();
    await expect(dialog.getByRole('radio', { name: /^Klar/ })).toBeChecked();
    await expect(dialog.getByRole('radio', { name: /^Hell/ })).toBeChecked();
    await expectNoBlockingFindings(page);

    // Font and mode are saved at once; the editor shows the font and stays light.
    const saved = () =>
      page.waitForResponse(
        (response) => response.url().endsWith('/page') && response.request().method() === 'PATCH',
      );
    let answer = saved();
    await dialog.getByRole('radio', { name: /^Elegant/ }).check();
    expect((await answer).status()).toBe(200);
    await expect(sheet).toHaveAttribute('data-font', 'elegant');
    await expect(sheet.getByRole('textbox', { name: 'Name deiner Seite' })).toHaveCSS(
      'font-style',
      'italic',
    );
    answer = saved();
    await dialog.getByRole('radio', { name: /^Dunkel/ }).check();
    expect((await answer).status()).toBe(200);
    await expect(dialog.getByText('Beim Bearbeiten bleibt die Seite hell.')).toBeVisible();
    await expect(sheet).toHaveCSS('background-color', 'rgb(251, 247, 239)');

    // The logo: PNG with a transparent background.
    await dialog.getByLabel('Logo hochladen').setInputFiles({
      name: 'logo.png',
      mimeType: 'image/png',
      buffer: pngPicture(1200, 300, [251, 247, 239]),
    });
    await expect(page.getByText('Logo gespeichert.')).toBeVisible({ timeout: 60_000 });
    await expect(dialog.getByRole('img', { name: 'Dein Logo' })).toBeVisible();
    await expect(dialog.getByLabel('Logo ersetzen')).toBeAttached();
    await dialog.getByRole('button', { name: 'Fertig' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(sheet.getByRole('img', { name: 'Dein Logo' })).toBeVisible();

    // Fans see the dark page with the logo in place of the name, once checked.
    await expect(async () => {
      await page.reload();
      await page.getByRole('radio', { name: /Als Fan/ }).check();
      const fan = page.getByRole('article', { name: creator.name });
      await expect(fan.getByRole('heading', { level: 1, name: creator.name })).toBeVisible();
      await expect(fan.getByRole('heading', { level: 1 }).getByRole('img')).toBeVisible({
        timeout: 2_000,
      });
    }).toPass({ timeout: 60_000 });
    const fan = page.getByRole('article', { name: creator.name });
    await expect(fan).toHaveAttribute('data-mode', 'dark');
    await expect(fan).toHaveCSS('background-color', 'rgb(36, 35, 51)');
    await expect(fan.getByRole('heading', { level: 2 }).first()).toHaveCSS('font-style', 'italic');
    await expectNoBlockingFindings(page);

    // The studio's card «Design» says what is set and opens the same dialog.
    await page.goto('/studio/einstellungen');
    await expect(page.getByText('Schrift «Elegant», Modus «Dunkel».')).toBeVisible();
    await page.getByRole('button', { name: 'Aussehen ändern' }).click();
    dialog = page.getByRole('dialog', { name: 'Aussehen deiner Seite' });
    answer = saved();
    await dialog.getByRole('radio', { name: /^Wie das Gerät/ }).check();
    expect((await answer).status()).toBe(200);
    answer = saved();
    await dialog.getByRole('button', { name: 'Logo entfernen' }).click();
    expect((await answer).status()).toBe(200);
    await expect(dialog.getByRole('img', { name: 'Dein Logo' })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Fertig' }).click();
    await expect(page.getByText('Schrift «Elegant», Modus «Wie das Gerät».')).toBeVisible();

    // «Wie das Gerät» follows the device; the name is back without the logo.
    await page.goto('/mein-bereich');
    await page.getByRole('radio', { name: /Als Fan/ }).check();
    const fanAgain = page.getByRole('article', { name: creator.name });
    await expect(fanAgain.getByRole('heading', { level: 1 })).toHaveText(creator.name);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(fanAgain).toHaveCSS('background-color', 'rgb(36, 35, 51)');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(fanAgain).toHaveCSS('background-color', 'rgb(251, 247, 239)');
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
    // Posts, tiers and products now; stream and forum later (F-03).
    for (const name of [/Stream/, /Forenthema/]) {
      await expect(menu.getByRole('menuitem', { name })).toHaveAttribute('aria-disabled', 'true');
    }
    for (const name of [/^Beitrag/, /^Stufe/, /^Produkt/]) {
      await expect(menu.getByRole('menuitem', { name })).not.toHaveAttribute('aria-disabled');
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
    // The studio is the third mode (studio.spec.ts).
    await expect(page.getByRole('radio', { name: 'Studio' })).toBeEnabled();

    // «Stufe» opens the dialog; closing it gives the focus back to «Erstellen».
    await create.click();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Neue Stufe' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('Name')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(create).toBeFocused();

    // «Beitrag» opens the post dialog the same way.
    await create.click();
    await page.keyboard.press('Enter');
    const post = page.getByRole('dialog', { name: 'Neuer Beitrag' });
    await expect(post.getByLabel('Titel', { exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(post).toBeHidden();
    await expect(create).toBeFocused();
  });
});

test.describe('tiers and products', () => {
  test('creates, edits, deletes and restores tiers', async ({ page }) => {
    await openMyArea(page, 'mb-tiers');
    const membership = page.locator('[data-section=membership]');
    await expect(membership.getByRole('heading', { name: 'Mitglied', level: 3 })).toBeVisible();
    await expect(membership.getByText('CHF 5 pro Monat')).toBeVisible();

    await membership.getByRole('button', { name: 'Stufe hinzufügen' }).click();
    const dialog = page.getByRole('dialog', { name: 'Neue Stufe' });
    const name = dialog.getByLabel('Name');
    await expect(name).toBeFocused();
    const price = dialog.getByLabel('Preis', { exact: true });
    await expect(price).toHaveValue('5');

    // The template's checks: a name, a price in francs between 1 and 999.
    await dialog.getByRole('button', { name: 'Stufe speichern' }).click();
    await expect(dialog.getByText('Gib der Stufe einen Namen.')).toBeVisible();
    await expect(name).toBeFocused();
    await name.fill('Backstage');
    // Once a save was tried, the messages follow what is typed.
    await price.fill('fünf');
    await expect(
      dialog.getByText('Gib einen Betrag in Franken ein, zum Beispiel 5 oder 7.50.'),
    ).toBeVisible();
    await price.fill('1000');
    await expect(dialog.getByText('Der höchste Preis ist CHF 999.')).toBeVisible();
    await price.fill('12.50');
    await expect(dialog.getByText('Der höchste Preis ist CHF 999.')).toHaveCount(0);
    await dialog.getByLabel('Vorteile').fill('Frühe Demos\nAbstimmungen zum nächsten Mix');

    // Behind «Weitere Einstellungen»: yearly price, member limit, other currencies.
    await dialog.getByText('Weitere Einstellungen').click();
    await dialog.getByLabel('Preis im Jahr').fill('120');
    await dialog.getByLabel('Höchstzahl Mitglieder').fill('0');
    await dialog.getByRole('button', { name: 'Stufe speichern' }).click();
    await expect(dialog.getByText('Die kleinste Zahl ist 1.')).toBeVisible();
    await expect(dialog.getByLabel('Höchstzahl Mitglieder')).toBeFocused();
    await dialog.getByLabel('Höchstzahl Mitglieder').fill('50');
    await dialog.getByLabel('Monatspreis in EUR').fill('13');
    await dialog.getByLabel('Jahrespreis in EUR').fill('125');
    await expectNoBlockingFindings(page);
    await dialog.getByRole('button', { name: 'Stufe speichern' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('Stufe gespeichert.')).toBeVisible();
    await saved(page);

    // The heading stands in the card's head, beside «Beliebt» (F-91).
    const card = membership
      .getByRole('heading', { name: 'Backstage', level: 3, exact: true })
      .locator('../..');
    await expect(card).toContainText('CHF 12.50 pro Monat');
    await expect(card).toContainText('oder CHF 120 im Jahr');
    await expect(card).toContainText('Abstimmungen zum nächsten Mix');
    await expect(card).toContainText('Höchstens 50 Mitglieder');

    // The free tier: one at most, without price and limit.
    await membership.getByRole('button', { name: 'Stufe hinzufügen' }).click();
    const free = page.getByRole('dialog', { name: 'Neue Stufe' });
    await free.getByLabel('Name').fill('Follower');
    await free.getByText('Weitere Einstellungen').click();
    await free.getByRole('switch', { name: 'Kostenlose Stufe' }).check();
    await expect(free.getByLabel('Preis', { exact: true })).toHaveCount(0);
    await free.getByRole('button', { name: 'Stufe speichern' }).click();
    await expect(free).toBeHidden();
    await expect(membership.getByText('Kostenlos', { exact: true })).toBeVisible();
    await membership.getByRole('button', { name: 'Stufe hinzufügen' }).click();
    const another = page.getByRole('dialog', { name: 'Neue Stufe' });
    await another.getByText('Weitere Einstellungen').click();
    await expect(another.getByRole('switch', { name: 'Kostenlose Stufe' })).toHaveCount(0);
    await page.keyboard.press('Escape');

    // Delete asks once more, then can be undone.
    const backstage = membership.getByRole('heading', { name: 'Backstage', level: 3 });
    await card.getByRole('button', { name: 'Stufe bearbeiten' }).click();
    const edit = page.getByRole('dialog', { name: 'Stufe bearbeiten' });
    await expect(edit.getByLabel('Name')).toHaveValue('Backstage');
    await expect(edit.getByLabel('Preis', { exact: true })).toHaveValue('12.50');
    await edit.getByRole('button', { name: 'Löschen' }).click();
    await expect(edit.getByText('Wirklich löschen?')).toBeVisible();
    await expect(edit.getByRole('button', { name: 'Abbrechen' })).toBeFocused();
    await edit.getByRole('button', { name: 'Ja, löschen' }).click();
    await expect(edit).toBeHidden();
    await expect(page.getByText('Stufe gelöscht.')).toBeVisible();
    await expect(backstage).toHaveCount(0);
    await page.getByRole('button', { name: 'Rückgängig' }).click();
    await expect(backstage).toBeVisible();

    // Fans see the free tier first, prices in their currency; the preview joins nothing.
    await page.getByRole('radio', { name: /Als Fan/ }).check();
    const fanMembership = page.locator('#sec-membership');
    await expect(fanMembership.getByRole('heading', { level: 3 }).first()).toHaveText('Follower');
    await expect(fanMembership.getByText('CHF 12.50 pro Monat')).toBeVisible();
    await expect(fanMembership.getByText('Frühe Demos')).toBeVisible();
    await fanMembership.getByLabel('Preise in').selectOption('EUR');
    await expect(fanMembership.getByText('EUR 13 pro Monat')).toBeVisible();
    await expect(fanMembership.getByText('oder EUR 125 im Jahr')).toBeVisible();
    // Without a euro price, the tier stays in francs.
    await expect(fanMembership.getByText('CHF 5 pro Monat')).toBeVisible();
    for (const join of await fanMembership.getByRole('button', { name: 'Beitreten' }).all()) {
      await expect(join).toBeDisabled();
    }
    await expectNoBlockingFindings(page);

    await page.getByRole('radio', { name: 'Seite', exact: true }).check();
    await page.reload();
    await expect(backstage).toBeVisible();
    await expect(membership.getByText('Kostenlos', { exact: true })).toBeVisible();
  });

  test('sells a file and changes the main currency', async ({ page }) => {
    await openMyArea(page, 'mb-products');
    const shop = page.locator('[data-section=shop]');
    await expect(shop.getByText('Noch kein Produkt')).toBeVisible();
    await shop.getByRole('button', { name: 'Produkt anlegen' }).click();
    const dialog = page.getByRole('dialog', { name: 'Neues Produkt' });
    await expect(dialog.getByLabel('Name')).toBeFocused();
    await expect(dialog.getByLabel('Preis', { exact: true })).toHaveValue('12');
    await expect(dialog.getByText('Noch keine Datei gewählt.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Produkt speichern' }).click();
    await expect(dialog.getByText('Gib dem Produkt einen Namen.')).toBeVisible();
    await dialog.getByLabel('Name').fill('Sample-Paket');
    await dialog.getByLabel('Beschreibung').fill('Zwölf Loops mit Stems.');

    // The file goes to the bucket at once; the worker checks it.
    await dialog.getByLabel('Datei wählen').setInputFiles({
      name: 'loops.pdf',
      mimeType: 'application/pdf',
      buffer: pdfDocument(),
    });
    await expect(dialog.getByText(/loops\.pdf, 1 KB/)).toBeVisible({ timeout: 60_000 });
    await expect(dialog.getByText('Wird geprüft …')).toHaveCount(0, { timeout: 60_000 });
    await expectNoBlockingFindings(page);
    await dialog.getByRole('button', { name: 'Produkt speichern' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('Produkt gespeichert.')).toBeVisible();
    await expect(shop.getByRole('heading', { name: 'Sample-Paket', level: 3 })).toBeVisible();
    await expect(shop.getByText('loops.pdf, 1 KB')).toBeVisible();
    await expect(shop.getByText('CHF 12', { exact: true })).toBeVisible();

    // Fans choose the price; the main currency becomes the euro.
    await shop.getByRole('button', { name: 'Bearbeiten', exact: true }).click();
    const edit = page.getByRole('dialog', { name: 'Produkt bearbeiten' });
    await edit.getByText('Weitere Einstellungen').click();
    await edit.getByRole('switch', { name: 'Fans wählen den Preis' }).check();
    await edit.getByLabel('Hauptwährung').selectOption('EUR');
    await edit.getByLabel('Mindestpreis', { exact: true }).fill('5');
    await edit.getByLabel('Vorschlag', { exact: true }).fill('3');
    await edit.getByLabel('Lizenzschlüssel').fill('AERA-1\nAERA-2');
    await edit.getByRole('button', { name: 'Produkt speichern' }).click();
    await expect(
      edit.getByText('Der Vorschlag darf nicht unter dem Mindestpreis liegen.'),
    ).toBeVisible();
    await expect(edit.getByLabel('Vorschlag', { exact: true })).toBeFocused();
    await edit.getByLabel('Vorschlag', { exact: true }).fill('15');
    await edit.getByRole('button', { name: 'Produkt speichern' }).click();
    await expect(edit).toBeHidden();
    await expect(
      page.getByText('Produkt gespeichert. Deine Hauptwährung ist jetzt EUR.'),
    ).toBeVisible();
    await expect(shop.getByText('ab EUR 5')).toBeVisible();
    await expect(shop.getByText('2 Lizenzschlüssel')).toBeVisible();
    // The tier from the onboarding has no euro price yet.
    await expect(page.getByText('Noch kein Preis in EUR.')).toBeVisible();

    await page.getByRole('radio', { name: /Als Fan/ }).check();
    await openTab(page, 'Shop');
    const fanShop = page.locator('#sec-shop');
    await expect(fanShop.getByText('Zwölf Loops mit Stems.')).toBeVisible();
    await expect(fanShop.getByText('loops.pdf, 1 KB')).toBeVisible();
    await expect(fanShop.getByText('Mit Lizenzschlüssel')).toBeVisible();
    await expect(fanShop.getByText('ab EUR 5')).toBeVisible();
    await expect(fanShop.getByRole('button', { name: 'Kaufen' })).toBeDisabled();
    await expect(page.getByText('AERA-1')).toHaveCount(0);

    // Deleting and undoing keeps the file with the product.
    await page.getByRole('radio', { name: 'Seite', exact: true }).check();
    await shop.getByRole('button', { name: 'Bearbeiten', exact: true }).click();
    const again = page.getByRole('dialog', { name: 'Produkt bearbeiten' });
    await again.getByRole('button', { name: 'Löschen' }).click();
    await again.getByRole('button', { name: 'Ja, löschen' }).click();
    await expect(page.getByText('Produkt gelöscht.')).toBeVisible();
    await expect(shop.getByText('Noch kein Produkt')).toBeVisible();
    await expect(shop.getByRole('button', { name: 'Produkt anlegen' })).toBeFocused();
    await page.getByRole('button', { name: 'Rückgängig' }).click();
    await expect(shop.getByText('loops.pdf, 1 KB')).toBeVisible();
    await page.reload();
    await expect(shop.getByText('loops.pdf, 1 KB')).toBeVisible();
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
