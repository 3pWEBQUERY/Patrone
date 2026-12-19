import { expect, test, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { openMyArea, pageOrigin } from './support/creator';
import { pngPicture } from './support/image';

/**
 * «Beitrag bearbeiten» in the studio (BAUPLAN §31 part 3a, image 6 of
 * 16.12.2026): the post in three cards at its own address, with what guests
 * see next to it.
 */

function heading(page: Page, name: string) {
  return page.getByRole('heading', { level: 1, name, exact: true });
}

function preview(page: Page) {
  return page.getByRole('region', { name: 'So sehen es Nicht-Mitglieder' });
}

function toast(page: Page, text: string) {
  return page.getByRole('status').filter({ hasText: text });
}

/** «Inhalte» in the side (wide) or the dock (narrow). */
function contentLink(page: Page) {
  return page.getByRole('navigation', { name: 'Studio' }).getByRole('link', { name: 'Inhalte' });
}

test.describe('Beitrag bearbeiten', () => {
  test('writes a post with the guests’ preview, keeps the draft and publishes it', async ({
    page,
  }) => {
    test.slow();
    await openMyArea(page, 'beitrag-editor', { tier: { name: 'Atelier', amount: 1200 } });
    await page.goto('/studio/inhalte');
    await expect(heading(page, 'Inhalte')).toBeVisible();
    await page.getByRole('button', { name: 'Beitrag schreiben' }).first().click();
    await expect(page).toHaveURL(/\/studio\/inhalte\/neu$/);
    await expect(heading(page, 'Neuer Beitrag')).toBeFocused();
    await expect(preview(page)).toContainText('Gib einen Titel oder Text ein');

    await page.getByRole('textbox', { name: 'Titel', exact: true }).fill('Licht von links');
    await page.getByLabel('Text', { exact: true }).fill('Diese Woche habe ich das Set umgebaut.');

    // «Öffentlich»: guests read the whole post.
    await page.getByRole('radio', { name: 'Öffentlich', exact: true }).check();
    const card = preview(page).locator('[data-post-preview]');
    await expect(card).toContainText('Licht von links');
    await expect(card).toContainText('Diese Woche habe ich das Set umgebaut.');

    // «Mitglieder oder Einzelkauf»: the tier and the single price, behind glass.
    await page.getByRole('radio', { name: 'Mitglieder oder Einzelkauf', exact: true }).check();
    await expect(page.getByLabel('Ab Stufe')).toBeVisible();
    await page.getByLabel('Einzelpreis').fill('9');
    // Guests see the cheaper way in, as on the page: CHF 9 once, not CHF 12 a month.
    await expect(card).toContainText('Einzeln für CHF 9');
    await expect(card).toContainText('Freischalten');
    await expect(card).not.toContainText('Diese Woche habe ich das Set umgebaut.');
    // The preview leads nowhere: no link, no purchase.
    await expect(card.getByRole('link')).toHaveCount(0);
    await expect(card.getByRole('button')).toHaveCount(0);

    // The glass: three strengths on a slider, then off and hidden.
    const strength = page.getByRole('slider', { name: 'Stärke' });
    await strength.fill('3');
    await expect(strength).toHaveAttribute('aria-valuetext', 'Stark');
    await expect(page.getByText('Eigenes Milchglas für diesen Beitrag.')).toBeVisible();
    await page.getByRole('button', { name: 'Milchglas der Seite verwenden' }).click();
    await expect(page.getByText('Wie das Milchglas deiner Seite.')).toBeVisible();
    await page.getByRole('switch', { name: 'Milchglas-Vorschau' }).uncheck();
    await page.getByRole('radio', { name: 'Nichts, der Beitrag bleibt verborgen' }).check();
    await expect(preview(page)).toContainText('Nicht-Mitglieder finden diesen Beitrag nicht.');
    await page.getByRole('switch', { name: 'Milchglas-Vorschau' }).check();
    await expect(card).toContainText('Freischalten');

    // «Sichtbarer Anfang» in whole paragraphs (part 3b): the last one stays locked.
    const text = page.getByRole('textbox', { name: 'Text', exact: true });
    await text.fill(
      'Diese Woche habe ich das Set umgebaut.\n\nDas Licht kommt jetzt von links.\n\nDer Aufbauplan als PDF.',
    );
    await page.getByLabel('Sichtbarer Anfang').selectOption({ label: '2 Absätze' });
    await expect(page.getByText('Die ersten zwei Absätze.')).toBeVisible();
    await expect(
      card.locator('p').filter({ hasText: 'Das Licht kommt jetzt von links.' }),
    ).toHaveCount(1);
    await expect(card).not.toContainText('Aufbauplan');
    await page.getByLabel('Sichtbarer Anfang').selectOption({ label: 'Kein Anriss' });
    await expect(card).not.toContainText('Diese Woche');
    await text.fill('Diese Woche habe ich das Set umgebaut.');

    // «Handy» and «Desktop».
    const phone = preview(page).getByRole('button', { name: 'Handy' });
    await phone.click();
    await expect(phone).toHaveAttribute('aria-pressed', 'true');
    await expect(preview(page).locator('[data-device="phone"]')).toBeVisible();
    // The click scrolled the editor's head under the sticky bar, where the
    // bar hides «Veröffentlichen». axe counts only the bell and «Erstellen»
    // in front of it, not the bar, and finds a target too small; the check
    // looks at the editor as it stands at the top.
    await page.evaluate(() => window.scrollTo(0, 0));
    await expectNoBlockingFindings(page);

    // A draft stays in the editor, at the post's own address.
    await page.getByRole('button', { name: 'Entwurf speichern' }).click();
    await expect(toast(page, 'Entwurf gespeichert.')).toBeVisible();
    await expect(page).toHaveURL(/\/studio\/inhalte\/[0-9a-f-]{36}$/);
    await expect(heading(page, 'Beitrag bearbeiten')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Entwurf speichern' })).toBeFocused();

    // The address opens the same post again.
    await page.reload();
    await expect(heading(page, 'Beitrag bearbeiten')).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Titel', exact: true })).toHaveValue(
      'Licht von links',
    );
    await expect(
      page.getByRole('radio', { name: 'Mitglieder oder Einzelkauf', exact: true }),
    ).toBeChecked();
    await expect(page.getByLabel('Einzelpreis')).toHaveValue('9');

    // Leaving with changes asks first; keeping on is the safe answer.
    await page.getByRole('textbox', { name: 'Titel', exact: true }).fill('Licht von rechts');
    await contentLink(page).click();
    const leave = page.getByRole('dialog', { name: 'Änderungen verwerfen?' });
    await expect(leave.getByRole('button', { name: 'Weiter bearbeiten' })).toBeFocused();
    await leave.getByRole('button', { name: 'Weiter bearbeiten' }).click();
    await expect(leave).toBeHidden();
    await expect(page.getByRole('textbox', { name: 'Titel', exact: true })).toHaveValue(
      'Licht von rechts',
    );
    await page.getByRole('textbox', { name: 'Titel', exact: true }).fill('Licht von links');

    // Publishing goes back to «Inhalte».
    await page.getByRole('button', { name: 'Veröffentlichen', exact: true }).click();
    await expect(toast(page, 'Beitrag veröffentlicht.')).toBeVisible();
    await expect(page).toHaveURL(/\/studio\/inhalte$/);
    await expect(heading(page, 'Inhalte')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Licht von links', exact: true })).toBeVisible();
  });

  test('formats the text with bold, italic, a link and a list (part 3c)', async ({ page }) => {
    test.slow();
    const creator = await openMyArea(page, 'beitrag-format');
    await page.goto('/studio/inhalte/neu');
    await expect(heading(page, 'Neuer Beitrag')).toBeVisible();
    await page.getByRole('textbox', { name: 'Titel', exact: true }).fill('Mein Set');
    await page.getByRole('radio', { name: 'Öffentlich', exact: true }).check();
    const text = page.getByRole('textbox', { name: 'Text', exact: true });
    const tools = page.getByRole('toolbar', { name: 'Werkzeuge' });
    const card = preview(page).locator('[data-post-preview]');

    // «Fett» on a selected word, from the tool bar.
    await text.fill('Das Licht kommt von links.');
    await text.evaluate((area: HTMLTextAreaElement) => area.setSelectionRange(4, 9));
    await tools.getByRole('button', { name: 'Fett', exact: true }).click();
    await expect(text).toHaveValue('Das **Licht** kommt von links.');
    await expect(text).toBeFocused();
    await expect(card.locator('strong')).toHaveText('Licht');
    // The same button takes it off again; Ctrl+B puts it back.
    await tools.getByRole('button', { name: 'Fett', exact: true }).click();
    await expect(text).toHaveValue('Das Licht kommt von links.');
    await text.press('Control+b');
    await expect(text).toHaveValue('Das **Licht** kommt von links.');

    // «Kursiv» with Ctrl+I on «links».
    await text.evaluate((area: HTMLTextAreaElement) => {
      const at = area.value.indexOf('links');
      area.setSelectionRange(at, at + 'links'.length);
    });
    await text.press('Control+i');
    await expect(text).toHaveValue('Das **Licht** kommt von *links*.');
    await expect(card.locator('em')).toHaveText('links');

    // «Link einfügen»: the address is checked and gets its https://.
    await text.evaluate((area: HTMLTextAreaElement) => {
      area.setSelectionRange(area.value.length, area.value.length);
    });
    await text.press('End');
    await text.pressSequentially(' Mehr dazu.');
    const end = (await text.inputValue()).length;
    await text.evaluate(
      (area: HTMLTextAreaElement, at: number) => area.setSelectionRange(at - 10, at - 1),
      end,
    );
    await tools.getByRole('button', { name: 'Link einfügen' }).click();
    const dialog = page.getByRole('dialog', { name: 'Link einfügen' });
    await expect(dialog.getByLabel('Text des Links')).toHaveValue('Mehr dazu');
    await expect(dialog.getByLabel('Adresse')).toBeFocused();
    await dialog.getByLabel('Adresse').fill('javascript:alert(1)');
    await dialog.getByRole('button', { name: 'Link einfügen' }).click();
    await expect(
      dialog.getByText('Gib eine Webadresse ein, die mit http:// oder https:// beginnt.'),
    ).toBeVisible();
    await expect(dialog.getByLabel('Adresse')).toBeFocused();
    await expectNoBlockingFindings(page);
    await dialog.getByLabel('Adresse').fill('geige.ch/bogen');
    await dialog.getByRole('button', { name: 'Link einfügen' }).click();
    await expect(dialog).toBeHidden();
    await expect(text).toBeFocused();
    await expect(text).toHaveValue(
      'Das **Licht** kommt von *links*. [Mehr dazu](https://geige.ch/bogen).',
    );
    const link = card.getByText('Mehr dazu');
    await expect(link).toBeVisible();

    // «Liste» on two new lines.
    await text.press('End');
    await text.pressSequentially('\n\nBogen\nSaiten');
    const all = await text.inputValue();
    await text.evaluate(
      (area: HTMLTextAreaElement, at: number) => area.setSelectionRange(at, area.value.length),
      all.indexOf('Bogen'),
    );
    await tools.getByRole('button', { name: 'Liste', exact: true }).click();
    await expect(text).toHaveValue(
      'Das **Licht** kommt von *links*. [Mehr dazu](https://geige.ch/bogen).\n\n- Bogen\n- Saiten',
    );
    await expect(card.locator('li')).toHaveText(['Bogen', 'Saiten']);
    await expectNoBlockingFindings(page);

    // Fans read the marks; the link leads away without the page's referrer.
    await page.getByRole('button', { name: 'Veröffentlichen', exact: true }).click();
    await expect(toast(page, 'Beitrag veröffentlicht.')).toBeVisible();
    await page.goto(`${pageOrigin(creator.address)}/beitraege`);
    const body = page.locator('article[data-post]').filter({ hasText: 'Mein Set' });
    await expect(body.locator('strong')).toHaveText('Licht');
    await expect(body.locator('em')).toHaveText('links');
    const away = body.getByRole('link', { name: 'Mehr dazu' });
    await expect(away).toHaveAttribute('href', 'https://geige.ch/bogen');
    await expect(away).toHaveAttribute('rel', 'nofollow ugc noopener noreferrer');
    await expect(body.locator('li')).toHaveText(['Bogen', 'Saiten']);
    await expect(body).not.toContainText('**');
  });

  test('plans a post, discards changes on leaving and takes pictures', async ({
    page,
    browserName,
  }) => {
    test.slow();
    await openMyArea(page, 'beitrag-planen');
    await page.goto('/studio/inhalte/neu');
    await expect(heading(page, 'Neuer Beitrag')).toBeVisible();
    await page.getByRole('textbox', { name: 'Titel', exact: true }).fill('Kommt am Freitag');
    await page.getByLabel('Text', { exact: true }).fill('Bald hier.');

    // «Planen» asks for the time; closing keeps nothing.
    await page.getByRole('button', { name: 'Planen', exact: true }).click();
    const plan = page.getByRole('dialog', { name: 'Beitrag planen' });
    await plan.getByRole('button', { name: 'Planen', exact: true }).click();
    await expect(plan.getByText('Wähle Datum und Uhrzeit.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(plan).toBeHidden();
    await expect(page.getByRole('button', { name: 'Planen', exact: true })).toBeVisible();

    // Leaving with changes, discarded: nothing is saved.
    await contentLink(page).click();
    const leave = page.getByRole('dialog', { name: 'Änderungen verwerfen?' });
    await leave.getByRole('button', { name: 'Änderungen verwerfen' }).click();
    await expect(heading(page, 'Inhalte')).toBeVisible();
    await expect(page.getByText('Kommt am Freitag')).toHaveCount(0);

    // Planned two days ahead, it waits under «Geplant».
    await page.getByRole('button', { name: 'Beitrag schreiben' }).first().click();
    await page.getByRole('textbox', { name: 'Titel', exact: true }).fill('Kommt am Freitag');
    await page.getByLabel('Text', { exact: true }).fill('Bald hier.');
    await page.getByRole('button', { name: 'Planen', exact: true }).click();
    const later = new Date(Date.now() + 2 * 86_400_000);
    const pad = (value: number) => String(value).padStart(2, '0');
    const local = `${later.getFullYear()}-${pad(later.getMonth() + 1)}-${pad(later.getDate())}T10:30`;
    await plan.getByLabel('Veröffentlichen am').fill(local);
    await plan.getByRole('button', { name: 'Planen', exact: true }).click();
    await expect(toast(page, 'Beitrag geplant für')).toBeVisible();
    await expect(heading(page, 'Inhalte')).toBeVisible();
    await page.getByRole('radio', { name: /^Geplant/ }).check();
    await expect(
      page
        .getByRole('region', { name: 'Geplant', exact: true })
        .getByRole('button', { name: 'Kommt am Freitag', exact: true }),
    ).toBeVisible();

    // Pictures from the tool bar: the kind follows, the pictures show large.
    test.skip(
      browserName !== 'chromium',
      'Only Chromium resolves every name under localhost by itself; the others need /etc/hosts.',
    );
    await page.getByRole('button', { name: 'Beitrag schreiben' }).first().click();
    await page.getByRole('textbox', { name: 'Titel', exact: true }).fill('Aus dem Studio');
    await page.getByLabel('Text', { exact: true }).fill('Das neue Set.');
    const chooser = page.waitForEvent('filechooser');
    await page
      .getByRole('toolbar', { name: 'Werkzeuge' })
      .getByRole('button', { name: 'Bilder hinzufügen' })
      .click();
    await (
      await chooser
    ).setFiles([
      { name: 'set.png', mimeType: 'image/png', buffer: pngPicture(800, 600, [44, 70, 184]) },
    ]);
    await expect(page.getByText('Wird geprüft …')).toHaveCount(0, { timeout: 60_000 });
    await expect(
      page.getByRole('region', { name: 'Inhalt' }).locator('img[src*="/files/original"]'),
    ).toHaveCount(1);
    // A video now would be a second kind: the tool bar says why not.
    // The button stays in the tab order (aria-disabled), so the keyboard reaches it.
    await page
      .getByRole('toolbar', { name: 'Werkzeuge' })
      .getByRole('button', { name: 'Video hinzufügen' })
      .focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText(/Dieser Beitrag hat schon/)).toBeVisible();
    await page.getByRole('radio', { name: 'Öffentlich', exact: true }).check();
    await expect(preview(page).locator('img')).toHaveCount(1);
    await expectNoBlockingFindings(page);
  });
});
