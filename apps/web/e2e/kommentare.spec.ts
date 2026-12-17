import { expect, test, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { pageOrigin } from './support/creator';
import { livePage, newPerson } from './support/staff';

// Comments, hearts and pins (F-46, PRD I-7). No template shows them (F-06);
// they are built from the parts of the post card, the fields and dialogs.

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

function postCard(page: Page, title: string) {
  return page.locator('article[data-post]:not([data-teaser])', {
    has: page.getByRole('heading', { name: title, level: 3, exact: true }),
  });
}

function comment(page: Page, text: string) {
  return page.locator('article[data-comment]', { hasText: text });
}

test.describe('Kommentare, Herzen und Anpinnen (F-46)', () => {
  test('fans comment under a chosen name, the team answers, pins and deletes', async ({
    page,
    browser,
  }) => {
    test.slow();
    const viewport = page.viewportSize();
    const title = `Demo ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const creator = await livePage(page, 'cmt-page', title);

    // A visitor without an account sees the way in, nothing to write into.
    const visitor = await (
      await browser.newContext({ locale: 'de-CH', ...(viewport === null ? {} : { viewport }) })
    ).newPage();
    await visitor.goto(`${pageOrigin(creator.address)}/beitraege`);
    const seen = postCard(visitor, title);
    await expect(
      seen.getByRole('link', { name: '0 Herzen, anmelden und Herz geben' }),
    ).toHaveAttribute('href', `${WEB_ORIGIN}/anmelden`);
    await seen.getByRole('button', { name: 'Kommentieren' }).click();
    const visitorPanel = visitor.getByRole('region', { name: 'Kommentare' });
    await expect(
      visitorPanel.getByText('Noch keine Kommentare. Schreib den ersten.'),
    ).toBeVisible();
    await expect(visitorPanel.getByText('Melde dich an, um zu kommentieren.')).toBeVisible();
    await expect(visitorPanel.getByRole('textbox')).toHaveCount(0);
    await visitor.context().close();

    // A signed-in fan gives a heart and writes; the first comment asks for a name.
    const fan = await newPerson(browser, 'cmt-fan', viewport);
    await fan.page.goto(`${pageOrigin(creator.address)}/beitraege`);
    const card = postCard(fan.page, title);
    const heart = card.getByRole('button', { name: '0 Herzen' });
    await expect(heart).toHaveAttribute('aria-pressed', 'false');
    await heart.click();
    const given = card.getByRole('button', { name: '1 Herz' });
    await expect(given).toHaveAttribute('aria-pressed', 'true');
    await card.getByRole('button', { name: 'Kommentieren' }).click();
    const panel = fan.page.getByRole('region', { name: 'Kommentare' });
    await panel.getByRole('button', { name: 'Kommentar senden' }).click();
    await expect(panel.getByText('Schreib zuerst etwas.')).toBeVisible();
    await panel.getByLabel('Kommentar schreiben').fill('Schöner Beitrag!\nWeiter so.');
    await panel.getByRole('button', { name: 'Kommentar senden' }).click();
    const naming = fan.page.getByRole('dialog', { name: 'Wähl deinen Anzeigenamen' });
    await expect(naming.getByLabel('Anzeigename')).toBeFocused();
    await naming.getByLabel('Anzeigename').fill('R');
    await naming.getByRole('button', { name: 'Namen speichern und senden' }).click();
    await expect(naming.getByText('Der Name ist zu kurz. Mindestens 2 Zeichen.')).toBeVisible();
    await naming.getByLabel('Anzeigename').fill('Ruth');
    await expectNoBlockingFindings(fan.page);
    await naming.getByRole('button', { name: 'Namen speichern und senden' }).click();
    await expect(naming).toBeHidden();
    const mine = comment(fan.page, 'Schöner Beitrag!');
    await expect(mine.getByText('Ruth', { exact: true })).toBeVisible();
    await expect(panel.getByLabel('Kommentar schreiben')).toHaveValue('');
    await expect(card.getByRole('button', { name: '1 Kommentar' })).toBeVisible();
    // A fan does not report what they wrote, and pins nothing.
    await expect(mine.getByRole('button', { name: /melden/ })).toHaveCount(0);
    await expect(mine.getByRole('button', { name: 'Anpinnen' })).toHaveCount(0);
    await expectNoBlockingFindings(fan.page);

    // The team answers under the page's name, pins the fan's comment and reports it.
    await page.goto(`${pageOrigin(creator.address)}/beitraege`);
    const own = postCard(page, title);
    await own.getByRole('button', { name: '1 Kommentar' }).click();
    const team = page.getByRole('region', { name: 'Kommentare' });
    const theirs = comment(page, 'Schöner Beitrag!');
    await theirs.getByRole('button', { name: 'Antworten' }).click();
    await expect(team.getByLabel('Antwort an Ruth')).toBeFocused();
    await team.getByLabel('Antwort an Ruth').fill('Danke dir!');
    await team.getByRole('button', { name: 'Antwort senden' }).click();
    const answer = comment(page, 'Danke dir!');
    await expect(answer.getByText(creator.name, { exact: true })).toBeVisible();
    await expect(answer.getByText('Creator', { exact: true })).toBeVisible();
    await expect(own.getByRole('button', { name: '2 Kommentare' })).toBeVisible();
    await theirs.getByRole('button', { name: 'Anpinnen' }).click();
    await expect(theirs.getByText('Angepinnt')).toBeVisible();
    await expect(theirs.getByRole('button', { name: 'Nicht mehr anpinnen' })).toBeVisible();
    await theirs.getByRole('button', { name: 'Kommentar melden: Kommentar von Ruth' }).click();
    const report = page.getByRole('dialog', { name: 'Kommentar melden' });
    // A comment is reported for its content only, with one of the reasons (F-49).
    await expect(report.getByRole('radio', { name: 'Es verletzt mein Urheberrecht' })).toHaveCount(
      0,
    );
    await report.getByRole('radio', { name: 'Betrug oder Spam' }).check();
    await report.getByLabel('Was ist das Problem?').fill('Das ist Werbung für eine andere Seite.');
    await report.getByRole('button', { name: 'Meldung senden' }).click();
    await expect(report.getByText('Danke. Die Moderation prüft deine Meldung.')).toBeVisible();
    await report.getByRole('button', { name: 'Schliessen' }).first().click();
    await expectNoBlockingFindings(page);

    // The fan deletes their comment; the answer keeps its place.
    await fan.page.reload();
    await postCard(fan.page, title).getByRole('button', { name: '2 Kommentare' }).click();
    const again = comment(fan.page, 'Schöner Beitrag!');
    await expect(again.getByText('Angepinnt')).toBeVisible();
    await again.getByRole('button', { name: 'Löschen' }).click();
    const ask = fan.page.getByRole('dialog', { name: 'Kommentar löschen?' });
    await expect(ask.getByText('Die Antworten darauf bleiben stehen.')).toBeVisible();
    await ask.getByRole('button', { name: 'Kommentar löschen' }).click();
    await expect(fan.page.getByText('Dieser Kommentar wurde gelöscht.')).toBeVisible();
    await expect(comment(fan.page, 'Danke dir!')).toBeVisible();
    await expect(
      postCard(fan.page, title).getByRole('button', { name: '1 Kommentar' }),
    ).toBeVisible();

    // The name is changed in the account.
    await fan.page.goto(`${WEB_ORIGIN}/konto/daten`);
    const field = fan.page.getByRole('textbox', { name: 'Anzeigename' });
    await expect(field).toHaveValue('Ruth');
    await field.fill('Ruth M.');
    await fan.page.getByRole('button', { name: 'Namen speichern' }).click();
    await expect(fan.page.getByText('Name gespeichert.')).toBeVisible();
    await expectNoBlockingFindings(fan.page);

    // The creator holds the post at the top; fans see it pinned.
    await page.goto('/mein-bereich');
    const editor = postCard(page, title);
    await editor.getByRole('button', { name: 'Oben anpinnen' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Beitrag angepinnt.' })).toBeVisible();
    await expect(editor.getByText('Angepinnt')).toBeVisible();
    await expect(editor.getByRole('button', { name: 'Nicht mehr anpinnen' })).toBeVisible();
    await page.getByRole('button', { name: 'Milchglas einstellen' }).click();
    const glass = page.getByRole('dialog', { name: 'Milchglas' });
    await expect(glass.getByRole('checkbox', { name: 'Anzahl Kommentare' })).toBeChecked();
    await glass.getByRole('button', { name: 'Schliessen' }).first().click();
    await fan.page.goto(`${pageOrigin(creator.address)}/beitraege`);
    await expect(postCard(fan.page, title).getByText('Angepinnt')).toBeVisible();
  });
});
