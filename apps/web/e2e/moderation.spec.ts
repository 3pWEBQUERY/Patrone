import { expect, test, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { openPage, pageOrigin } from './support/creator';
import { mailText } from './support/mail';
import { livePage, makeStaff, newPerson, openAdminArea } from './support/staff';

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

function heading(page: Page, name: string) {
  return page.getByRole('heading', { level: 1, name, exact: true });
}

function toast(page: Page, text: string) {
  return page.getByRole('status').filter({ hasText: text });
}

test.describe('moderation (A-2 to A-5)', () => {
  test('a fan reports a post, the moderation locks it and the team learns why', async ({
    page,
    browser,
  }) => {
    test.slow();
    const viewport = page.viewportSize();
    // Each run has its own title: the queue is the platform's, other tests' reports are in it.
    const title = `Demo ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const creator = await livePage(page, 'mod-page', title);

    // A visitor without an account is asked to sign in first (F-49).
    const visitor = await (
      await browser.newContext({ locale: 'de-CH', ...(viewport === null ? {} : { viewport }) })
    ).newPage();
    await visitor.goto(pageOrigin(creator.address));
    await visitor.getByRole('button', { name: 'Seite melden' }).click();
    const ask = visitor.getByRole('dialog', { name: 'Seite melden' });
    await expect(ask.getByText(/Melde dich an, um etwas zu melden\./)).toBeVisible();
    await expect(ask.getByRole('link', { name: 'Anmelden' })).toHaveAttribute(
      'href',
      `${WEB_ORIGIN}/anmelden`,
    );
    await visitor.context().close();

    // A signed-in fan reports the post on the page's own host.
    const fan = await newPerson(browser, 'mod-fan', viewport);
    await fan.page.goto(`${pageOrigin(creator.address)}/beitraege`);
    const card = fan.page.locator('article', {
      has: fan.page.getByRole('heading', { name: title }),
    });
    await card.getByRole('button', { name: `Beitrag melden: ${title}` }).click();
    const dialog = fan.page.getByRole('dialog', { name: 'Beitrag melden' });
    await expect(dialog.getByText(title, { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Meldung senden' }).click();
    await expect(dialog.getByText('Beschreibe, was nicht stimmt.')).toBeVisible();
    // A report says which of the reasons applies (F-49, point 1).
    await expect(dialog.getByText('Wähle aus, was zutrifft.')).toBeVisible();
    // The notice of a rights holder asks for more.
    await dialog.getByRole('radio', { name: 'Es verletzt mein Urheberrecht' }).check();
    await expect(dialog.getByLabel('Wem gehören die Rechte?')).toBeVisible();
    await expect(dialog.getByLabel('Welches Werk ist betroffen?')).toBeVisible();
    await expectNoBlockingFindings(fan.page);
    await dialog.getByRole('radio', { name: 'Es verstösst gegen die Regeln' }).check();
    await expect(dialog.getByLabel('Wem gehören die Rechte?')).toHaveCount(0);
    await dialog.getByRole('radio', { name: 'Betrug oder Spam' }).check();
    await dialog
      .getByLabel('Was ist das Problem?')
      .fill('Der Beitrag nutzt meinen Song ohne Erlaubnis.');
    await dialog.getByRole('button', { name: 'Meldung senden' }).click();
    await expect(dialog.getByText('Danke. Die Moderation prüft deine Meldung.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Schliessen' }).first().click();
    await expect(dialog).toBeHidden();
    // The same report again waits for the first one.
    await card.getByRole('button', { name: `Beitrag melden: ${title}` }).click();
    await dialog.getByRole('radio', { name: 'Etwas anderes' }).check();
    await dialog.getByLabel('Was ist das Problem?').fill('Noch einmal.');
    await dialog.getByRole('button', { name: 'Meldung senden' }).click();
    await expect(
      dialog.getByText('Du hast das schon gemeldet. Die Moderation prüft es.'),
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Abbrechen' }).click();

    // The moderation finds it in the queue, reviews and locks it.
    const moderator = await newPerson(browser, 'mod-moderator', viewport);
    const staff = await makeStaff(moderator.page, moderator.email, 'moderator');
    await staff.page.goto('/admin');
    await expect(heading(staff.page, 'Warteschlange')).toBeVisible();
    // A moderator has the queue only: no navigation.
    await expect(staff.page.getByRole('navigation', { name: 'Admin-Bereich' })).toHaveCount(0);
    await staff.page.getByRole('link', { name: title }).click();
    await expect(heading(staff.page, 'Meldung')).toBeVisible();
    await expect(staff.page.getByText(fan.email)).toBeVisible();
    await expect(
      staff.page.getByText('Der Beitrag nutzt meinen Song ohne Erlaubnis.'),
    ).toBeVisible();
    await expect(staff.page.getByText('Für Fans sichtbar')).toBeVisible();
    await expect(staff.page.getByText('Betrug oder Spam')).toBeVisible();
    await staff.page.getByRole('button', { name: 'Inhalt prüfen' }).click();
    const review = staff.page.getByRole('region', { name: 'Prüfung' });
    await expect(review.getByText('Der erste Ton.')).toBeVisible();
    await expectNoBlockingFindings(staff.page);
    await staff.page.getByRole('button', { name: 'Inhalt sperren' }).click();
    await expect(staff.page.getByText('Gib eine Begründung an.')).toBeVisible();
    await staff.page
      .getByLabel('Begründung')
      .fill('Der Beitrag verwendet Musik, an der du keine Rechte hast.');
    await staff.page.getByRole('button', { name: 'Inhalt sperren' }).click();
    await expect(
      toast(staff.page, 'Gesperrt. Die betroffene Person ist per E-Mail informiert.'),
    ).toBeVisible();
    await expect(staff.page.getByRole('button', { name: 'Sperre aufheben' })).toBeVisible();
    const history = staff.page.getByRole('region', { name: 'Verlauf' });
    await expect(
      history.getByText('Der Beitrag verwendet Musik, an der du keine Rechte hast.'),
    ).toBeVisible();
    // The queue's open list no longer holds it; the closed one does.
    await staff.page.getByRole('link', { name: 'Zurück zur Warteschlange' }).click();
    await expect(heading(staff.page, 'Warteschlange')).toBeVisible();
    await expect(staff.page.getByRole('link', { name: title })).toHaveCount(0);
    await staff.page.getByRole('radio', { name: 'Erledigt' }).check();
    await expect(staff.page.getByRole('link', { name: title })).toBeVisible();

    // The creator learns why, by e-mail and in «Mein Bereich»; editing is closed.
    const mail = await mailText(creator.email, `Dein Beitrag «${title}» ist gesperrt`);
    expect(mail).toContain('Der Beitrag verwendet Musik, an der du keine Rechte hast.');
    // The reporter learns that it was locked, not why (F-49, point 6).
    const closed = await mailText(fan.email, 'Deine Meldung ist bearbeitet');
    expect(closed).toContain(`hat den Beitrag «${title}» gesperrt`);
    expect(closed).not.toContain('Der Beitrag verwendet Musik');
    await page.goto('/mein-bereich');
    const notice = page.getByRole('region', { name: 'Von der Moderation gesperrt' });
    await expect(notice.getByText(`Beitrag «${title}»`)).toBeVisible();
    await expect(
      notice.getByText('Begründung: Der Beitrag verwendet Musik, an der du keine Rechte hast.'),
    ).toBeVisible();
    const own = page.locator('article[data-post]', {
      has: page.getByRole('heading', { name: title }),
    });
    await expect(own.getByText('Gesperrt', { exact: true })).toBeVisible();
    await expectNoBlockingFindings(page);
    await own.getByRole('button', { name: 'Bearbeiten' }).click();
    const edit = page.getByRole('dialog', { name: 'Beitrag bearbeiten' });
    await expect(
      edit.getByText('Die Moderation hat das gesperrt. Du kannst es nur noch löschen.'),
    ).toBeVisible();
    await expect(edit.getByRole('button', { name: 'Änderungen veröffentlichen' })).toBeDisabled();

    // Fans no longer see it.
    await fan.page.reload();
    await expect(fan.page.getByRole('heading', { name: title })).toHaveCount(0);

    // The creator appeals with the link of the e-mail (F-49, point 5).
    const appealLink = /https?:\/\/\S+\/widerspruch#token=\S+/.exec(mail)?.[0];
    expect(appealLink).toBeDefined();
    await page.goto(appealLink ?? '');
    await expect(heading(page, 'Widerspruch gegen eine Sperre')).toBeVisible();
    await expect(page.getByText(`«${title}»`)).toBeVisible();
    await expect(
      page.getByText('Der Beitrag verwendet Musik, an der du keine Rechte hast.'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Widerspruch senden' }).click();
    await expect(page.getByText('Schreibe, warum die Sperre falsch ist.')).toBeVisible();
    await expectNoBlockingFindings(page);
    await page
      .getByLabel('Warum ist die Sperre falsch?')
      .fill('Die Musik habe ich selbst geschrieben und eingespielt.');
    await page.getByRole('button', { name: 'Widerspruch senden' }).click();
    await expect(heading(page, 'Dein Widerspruch ist eingegangen')).toBeVisible();
    await expect(
      page.getByText('Die Musik habe ich selbst geschrieben und eingespielt.'),
    ).toBeVisible();
    await expectNoBlockingFindings(page);

    // The person who locked sees the appeal, but another one decides.
    await staff.page.goto('/admin');
    const appeals = staff.page.getByRole('region', { name: 'Widersprüche' });
    const ownAppeal = appeals.getByRole('article', { name: `Beitrag: ${title}` });
    await expect(
      ownAppeal.getByText('Die Musik habe ich selbst geschrieben und eingespielt.'),
    ).toBeVisible();
    await expect(
      ownAppeal.getByText(
        'Du hast gesperrt. Über den Widerspruch entscheidet eine andere Person der Moderation.',
      ),
    ).toBeVisible();
    await expect(ownAppeal.getByRole('button', { name: 'Sperre aufheben' })).toHaveCount(0);
    const second = await newPerson(browser, 'mod-second', viewport);
    const other = await makeStaff(second.page, second.email, 'moderator');
    await other.page.goto('/admin');
    const decide = other.page
      .getByRole('region', { name: 'Widersprüche' })
      .getByRole('article', { name: `Beitrag: ${title}` });
    await expect(decide.getByText(staff.email)).toBeVisible();
    await expectNoBlockingFindings(other.page);
    await decide.getByLabel('Begründung').fill('Die Rechte an der Musik sind belegt.');
    await decide.getByRole('button', { name: 'Sperre aufheben' }).click();
    await expect(
      toast(other.page, 'Sperre aufgehoben. Die betroffene Person ist per E-Mail informiert.'),
    ).toBeVisible();
    await expect(decide).toHaveCount(0);

    // The page of the link shows the answer; fans see the post again.
    await page.reload();
    await expect(heading(page, 'Die Sperre ist aufgehoben')).toBeVisible();
    await expect(page.getByText('Die Rechte an der Musik sind belegt.')).toBeVisible();
    await fan.page.reload();
    await expect(fan.page.getByRole('heading', { name: title })).toBeVisible();
    await fan.page.context().close();
    await staff.page.context().close();
    await other.page.context().close();
  });
});

test.describe('administration (A-7, A-9, A-10)', () => {
  test('the admin looks up an account, shows a system message and reads the log', async ({
    page,
    browser,
  }) => {
    test.slow();
    const viewport = page.viewportSize();
    const person = await newPerson(browser, 'mod-admin', viewport);
    const admin = await makeStaff(person.page, person.email, 'admin');
    const at = admin.page;
    await at.goto('/admin');
    await expect(heading(at, 'Warteschlange')).toBeVisible();
    await expectNoBlockingFindings(at);

    // Support: each look needs a reason; one's own account cannot be locked.
    await openAdminArea(at, 'Support');
    await at.getByRole('button', { name: 'Konto ansehen' }).click();
    await expect(at.getByText('Gib eine E-Mail-Adresse oder ID ein.')).toBeVisible();
    await expect(at.getByText('Gib eine Begründung an.')).toBeVisible();
    await at.getByRole('textbox', { name: 'Konto' }).fill('niemand-hier@example.test');
    await at.getByLabel('Grund der Einsicht').fill('Anfrage per E-Mail vom 11. Dezember');
    await at.getByRole('button', { name: 'Konto ansehen' }).click();
    await expect(at.getByText('Kein Konto mit dieser Adresse oder ID.')).toBeVisible();
    await at.getByRole('textbox', { name: 'Konto' }).fill(admin.email);
    await at.getByRole('button', { name: 'Konto ansehen' }).click();
    const account = at.getByRole('region', { name: admin.email });
    await expect(account.getByText(admin.userId)).toBeVisible();
    await expect(account.getByText('Das ist dein eigenes Konto.')).toBeVisible();
    await expect(account.getByRole('button', { name: 'Konto sperren' })).toBeDisabled();
    await expectNoBlockingFindings(at);

    // Switches: a change needs a reason (it is left as it is here: other tests run meanwhile).
    await openAdminArea(at, 'Schalter');
    const uploads = at.getByRole('switch', { name: 'Uploads' });
    await expect(uploads).toBeChecked();
    await uploads.click();
    const turnOff = at.getByRole('dialog', { name: '«Uploads» ausschalten' });
    await turnOff.getByRole('button', { name: 'Ausschalten' }).click();
    await expect(turnOff.getByText('Gib eine Begründung an.')).toBeVisible();
    await expectNoBlockingFindings(at);
    await turnOff.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(turnOff).toBeHidden();
    await expect(uploads).toBeChecked();

    // A system message shows on every page until it ends.
    await openAdminArea(at, 'Systemmeldungen');
    const text = `Wartung heute um ${Date.now().toString(36)}.`;
    await at.getByLabel('Text Deutsch').fill(text);
    await at.getByLabel('Text Englisch').fill('Maintenance tonight.');
    await at.getByRole('button', { name: 'Systemmeldung veröffentlichen' }).click();
    await expect(toast(at, 'Systemmeldung veröffentlicht.')).toBeVisible();
    const listed = at.locator('li', { hasText: text });
    await expect(listed.getByText('Wird angezeigt')).toBeVisible();
    await at.reload();
    const band = at.getByRole('complementary', { name: 'Mitteilung von Aera' });
    await expect(band.getByText(text)).toBeVisible();
    await expectNoBlockingFindings(at);
    await at.locator('li', { hasText: text }).getByRole('button', { name: 'Beenden' }).click();
    const end = at.getByRole('dialog', { name: 'Systemmeldung beenden?' });
    await end.getByRole('button', { name: 'Beenden' }).click();
    await expect(toast(at, 'Systemmeldung beendet.')).toBeVisible();
    await expect(at.locator('li', { hasText: text }).getByText('Beendet')).toBeVisible();
    await at.reload();
    await expect(at.getByText(text, { exact: true })).toHaveCount(1);
    await expect(band.getByText(text)).toHaveCount(0);

    // The log holds the look with its reason; a filter narrows it.
    await openAdminArea(at, 'Protokoll');
    await at.getByLabel('Creator-ID').fill('keine-id');
    await at.getByRole('button', { name: 'Filtern' }).click();
    await expect(
      at.getByText('So kann das Protokoll nicht filtern. Prüfe die Eingabe.'),
    ).toBeVisible();
    await at.getByLabel('Creator-ID').fill('');
    await at.getByLabel('Person-ID').fill(admin.userId);
    await at.getByLabel('Aktion').fill('support.account_viewed');
    await at.getByRole('button', { name: 'Filtern' }).click();
    const rows = at.getByRole('row').filter({ hasText: 'support.account_viewed' });
    await expect(rows).toHaveCount(2);
    await expect(rows.first().getByText('Anfrage per E-Mail vom 11. Dezember')).toBeVisible();
    await expectNoBlockingFindings(at);
    await at.context().close();
  });

  test('without a platform role the admin area does not exist', async ({ page }) => {
    await openPage(page, 'mod-nobody', { noOffer: true });
    const response = await page.goto('/admin');
    expect(response?.status()).toBe(404);
  });
});
