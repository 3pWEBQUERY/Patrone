import { expect, test, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { pageOrigin, type Creator } from './support/creator';
import { makeFan } from './support/fans';
import { personOn } from './support/inbox';
import { membershipScene } from './support/memberships';
import { pngPicture } from './support/image';
import { newPerson } from './support/staff';

// The channels (F-98), part 7a: channels with who may read and write, set
// up in the studio under «Community › Kanäle», the tab «Kanäle» on the
// page, messages that arrive at once, threads in a column beside the
// channel, editing and deleting one's own messages, and the dot of news.
// Part 7b: the six reactions, mentions with «@» and the bell, and up to
// four pictures in a message, checked as in the forum. Part 7c: reports to
// the team, which removes a message with a reason, as in the forum, and the
// forum's word filter, which holds a fan's message back for the team, and
// «Stummschalten» and «Sperren» from a message, shared with the forum.

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const headersOf = (creator: Creator) => ({ 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN });

function channel(page: Page, name: string) {
  return page.locator(`[data-channel="${name}"]`);
}

function message(page: Page, text: string) {
  return page.locator('[data-channel-log] li', { hasText: text });
}

function composer(page: Page, label: string) {
  return page.getByRole('textbox', { name: label, exact: true });
}

function bellButton(page: Page) {
  return page.getByRole('button', { name: /^Mitteilungen/ });
}

function bellRow(page: Page, text: string) {
  return page.getByRole('region', { name: 'Mitteilungen' }).locator('li', { hasText: text });
}

test.describe('Kanäle (F-98)', () => {
  test('the team sets up channels, fans chat in them and answer in threads', async ({
    page,
    browser,
    browserName,
  }) => {
    test.slow();
    const viewport = page.viewportSize();
    const phone = (viewport?.width ?? 1440) < 900;
    const scene = await membershipScene(page, 'kanaele');
    const { creator } = scene;
    const on = await page.request.put(`/v1/creators/${creator.creatorId}/areas/channels`, {
      headers: headersOf(creator),
      data: { on: true },
    });
    expect(on.status(), 'channels on').toBe(200);

    // ── The studio: «Community» with «Kanäle» and «Postfach» ─────────────
    await page.goto('/studio/community');
    await expect(page.getByRole('heading', { level: 1, name: 'Community' })).toBeVisible();
    const tabs = page.getByRole('tablist', { name: 'Community' });
    await expect(tabs.getByRole('tab', { name: 'Kanäle' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(
      page.getByText('Noch keine Kanäle. Leg den ersten an, zum Beispiel «Allgemein».'),
    ).toBeVisible();

    // An open channel: everyone reads, followers and members write.
    await page.locator('[data-channel-add]').click();
    let dialog = page.getByRole('dialog', { name: 'Kanal anlegen' });
    await expect(dialog.getByLabel('Name')).toBeFocused();
    await dialog.getByRole('button', { name: 'Kanal anlegen' }).click();
    await expect(dialog.getByText('Gib dem Kanal einen Namen.')).toBeVisible();
    await dialog.getByLabel('Name').fill('Allgemein');
    await dialog.getByLabel('Beschreibung (freiwillig)').fill('Hier reden alle mit.');
    await expect(dialog.getByLabel('Wer darf lesen?')).toHaveValue('public');
    await expect(dialog.getByLabel('Wer darf schreiben?')).toHaveValue('followers');
    await expectNoBlockingFindings(page);
    await dialog.getByRole('button', { name: 'Kanal anlegen' }).click();
    await expect(dialog).toBeHidden();
    await expect(channel(page, 'Allgemein')).toBeVisible();
    await expect(page.getByText('Noch keine Nachrichten. Schreib die erste.')).toBeVisible();

    // A channel for one tier only; writing is never wider than reading.
    await page.locator('[data-channel-add]').click();
    dialog = page.getByRole('dialog', { name: 'Kanal anlegen' });
    await dialog.getByLabel('Name').fill('Backstage-Chat');
    await dialog.getByLabel('Wer darf lesen?').selectOption('tiers');
    await dialog.getByRole('checkbox', { name: 'Backstage' }).check();
    await dialog.getByRole('button', { name: 'Kanal anlegen' }).click();
    await expect(
      dialog.getByText('Schreiben dürfen nur Personen, die auch lesen dürfen.'),
    ).toBeVisible();
    await dialog.getByLabel('Wer darf schreiben?').selectOption('tiers');
    for (const box of await dialog.getByRole('checkbox', { name: 'Backstage' }).all()) {
      await box.check();
    }
    await dialog.getByRole('button', { name: 'Kanal anlegen' }).click();
    await expect(dialog).toBeHidden();
    await expect(channel(page, 'Backstage-Chat')).toBeVisible();

    // The second channel moves to the top.
    await page.getByRole('button', { name: 'Backstage-Chat nach oben schieben' }).click();
    await expect(page.locator('[data-channel]').first()).toHaveAttribute(
      'data-channel',
      'Backstage-Chat',
    );

    // The team writes the first message in «Allgemein»; Enter sends it.
    await channel(page, 'Allgemein').click();
    await expect(channel(page, 'Allgemein')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Hier reden alle mit.')).toBeVisible();
    await composer(page, 'Nachricht an Allgemein').fill('Willkommen im Kanal!');
    await composer(page, 'Nachricht an Allgemein').press('Enter');
    const welcome = message(page, 'Willkommen im Kanal!');
    await expect(welcome.getByText(creator.name, { exact: true })).toBeVisible();
    await expect(welcome.getByText('Creator', { exact: true })).toBeVisible();
    await expect(composer(page, 'Nachricht an Allgemein')).toHaveValue('');
    await expectNoBlockingFindings(page);

    // A channel with messages stays; an empty one can go.
    await page.getByRole('button', { name: 'Allgemein bearbeiten' }).click();
    dialog = page.getByRole('dialog', { name: 'Kanal bearbeiten' });
    await dialog.getByRole('button', { name: 'Kanal löschen' }).click();
    await page
      .getByRole('dialog', { name: 'Kanal löschen?' })
      .getByRole('button', { name: 'Kanal löschen' })
      .click();
    dialog = page.getByRole('dialog', { name: 'Kanal bearbeiten' });
    await expect(
      dialog.getByText('Der Kanal hat Nachrichten. Löschen lässt sich nur ein leerer Kanal.'),
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(channel(page, 'Allgemein')).toBeVisible();

    // ── A visitor without an account: the open channel, a lock on the other ──
    const visitor = await (
      await browser.newContext({ locale: 'de-CH', ...(viewport === null ? {} : { viewport }) })
    ).newPage();
    await visitor.goto(`${pageOrigin(creator.address)}/kanaele`);
    await expect(visitor.getByRole('link', { name: 'Kanäle', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(channel(visitor, 'Backstage-Chat')).toContainText('Nur für Mitglieder');
    await expect(channel(visitor, 'Backstage-Chat')).toHaveAttribute('aria-pressed', 'true');
    await expect(visitor.getByText('Melde dich an, um diesen Kanal zu lesen.')).toBeVisible();
    await expect(visitor.locator('[data-channel-log]')).toHaveCount(0);
    await channel(visitor, 'Allgemein').click();
    await expect(message(visitor, 'Willkommen im Kanal!')).toBeVisible();
    await expect(visitor.getByText('Melde dich an, um mitzuschreiben.')).toBeVisible();
    await expect(visitor.locator('[data-channel-composer]')).toHaveCount(0);
    await expectNoBlockingFindings(visitor);
    await visitor.context().close();

    // ── A member of «Fan» writes; the team sees it at once ───────────────
    const person = await newPerson(browser, 'kanal-fan', viewport);
    const fan = await personOn(person.page);
    await makeFan(fan.userId, creator.creatorId, scene.fan.id);
    await fan.page.goto(`${pageOrigin(creator.address)}/kanaele`);
    // «Fan» is not «Backstage»: the closed channel stays closed, with the way in.
    await expect(fan.page.getByText('Diesen Kanal lesen nur Mitglieder.')).toBeVisible();
    await expect(
      fan.page.locator('[data-channel-refusal]').getByRole('link', { name: 'Mitglied werden' }),
    ).toBeVisible();
    await channel(fan.page, 'Allgemein').click();
    await expect(message(fan.page, 'Willkommen im Kanal!')).toBeVisible();
    await composer(fan.page, 'Nachricht an Allgemein').fill('Hallo zusammen');
    await fan.page.getByRole('button', { name: 'Senden' }).click();
    const naming = fan.page.getByRole('dialog', { name: 'Wähl deinen Anzeigenamen' });
    await naming.getByLabel('Anzeigename').fill('Ruth');
    await naming.getByRole('button', { name: 'Namen speichern und senden' }).click();
    const hello = message(fan.page, 'Hallo zusammen');
    await expect(hello.getByText('Ruth', { exact: true })).toBeVisible();
    await expectNoBlockingFindings(fan.page);
    // The studio did not read again: the message came over the socket.
    await expect(message(page, 'Hallo zusammen').getByText('Ruth', { exact: true })).toBeVisible();

    // The dot of news: the team looks at the other channel meanwhile.
    await channel(page, 'Backstage-Chat').click();
    await composer(fan.page, 'Nachricht an Allgemein').fill('Noch eine Frage zur Tour.');
    await composer(fan.page, 'Nachricht an Allgemein').press('Enter');
    await expect(message(fan.page, 'Noch eine Frage zur Tour.')).toBeVisible();
    await expect(channel(page, 'Allgemein').locator('[data-channel-news]')).toBeVisible();
    await expect(channel(page, 'Allgemein')).toContainText('Neue Nachrichten');
    await channel(page, 'Allgemein').click();
    await expect(message(page, 'Noch eine Frage zur Tour.')).toBeVisible();
    await expect(channel(page, 'Allgemein').locator('[data-channel-news]')).toHaveCount(0);

    // ── A thread beside the channel ──────────────────────────────────────
    await message(page, 'Hallo zusammen')
      .getByRole('button', { name: 'Im Thread der Nachricht von Ruth antworten' })
      .click();
    const thread = page.getByRole('region', { name: 'Thread' });
    await expect(thread.getByText('Hallo zusammen')).toBeVisible();
    await expect(thread.getByText('Noch keine Antworten.')).toBeVisible();
    await composer(page, 'Antwort im Thread').fill('Schön, dass du da bist.');
    await composer(page, 'Antwort im Thread').press('Enter');
    await expect(thread.getByText('Schön, dass du da bist.')).toBeVisible();
    await expectNoBlockingFindings(page);
    await thread.getByRole('button', { name: 'Thread schliessen' }).click();
    await expect(thread).toBeHidden();
    await expect(
      message(page, 'Hallo zusammen').getByRole('button', { name: '1 Antwort' }),
    ).toBeVisible();

    // The fan sees the answer counted at once and opens the thread.
    const answers = message(fan.page, 'Hallo zusammen').getByRole('button', { name: '1 Antwort' });
    await expect(answers).toBeVisible();
    await answers.click();
    const fanThread = fan.page.getByRole('region', { name: 'Thread' });
    await expect(fanThread.getByText('Schön, dass du da bist.')).toBeVisible();
    if (phone) {
      // On a phone the thread takes the channel's place.
      await expect(fan.page.locator('[data-channel-log]')).toBeHidden();
    }
    await expectNoBlockingFindings(fan.page);
    await fanThread.getByRole('button', { name: 'Thread schliessen' }).click();

    // ── Reactions (F-98 point 3, part 7b) ────────────────────────────────
    const greeting = message(fan.page, 'Willkommen im Kanal!');
    await greeting.getByRole('button', { name: 'Auf die Nachricht von' }).click();
    const picker = greeting.getByRole('group', { name: 'Reaktion wählen' });
    await expect(picker.getByRole('button')).toHaveCount(6);
    await expect(picker.getByRole('button', { name: 'Daumen hoch' })).toBeFocused();
    await picker.getByRole('button', { name: 'Herz' }).click();
    await expect(picker).toBeHidden();
    const fanHeart = greeting.getByRole('button', { name: 'Herz: 1 Reaktion' });
    await expect(fanHeart).toHaveAttribute('aria-pressed', 'true');
    // The team sees it at once, without who gave it, and adds its own.
    const teamHeart = message(page, 'Willkommen im Kanal!').getByRole('button', {
      name: 'Herz: 1 Reaktion',
    });
    await expect(teamHeart).toHaveAttribute('aria-pressed', 'false');
    await expect(message(page, 'Willkommen im Kanal!')).not.toContainText('Ruth');
    await teamHeart.click();
    await expect(
      message(page, 'Willkommen im Kanal!').getByRole('button', { name: 'Herz: 2 Reaktionen' }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(greeting.getByRole('button', { name: 'Herz: 2 Reaktionen' })).toBeVisible();
    await expectNoBlockingFindings(fan.page);
    // A press on one's own takes it back.
    await greeting.getByRole('button', { name: 'Herz: 2 Reaktionen' }).click();
    await expect(greeting.getByRole('button', { name: 'Herz: 1 Reaktion' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    // Escape closes the six without choosing.
    await greeting.getByRole('button', { name: 'Auf die Nachricht von' }).click();
    await fan.page.keyboard.press('Escape');
    await expect(picker).toBeHidden();
    await expect(greeting.getByRole('button', { name: 'Auf die Nachricht von' })).toBeFocused();

    // ── Mentions with «@» and the bell (part 7b) ─────────────────────────
    // Ruth looks at another channel: one she has open reads at once what comes.
    await channel(fan.page, 'Backstage-Chat').click();
    const teamField = composer(page, 'Nachricht an Allgemein');
    await teamField.click();
    await teamField.pressSequentially('Danke @Ru');
    const suggestions = page.locator('[data-forum-mentions]');
    await expect(suggestions.getByRole('option', { name: 'Ruth' })).toBeVisible();
    await expectNoBlockingFindings(page);
    // Enter takes the name and sends nothing yet.
    await teamField.press('Enter');
    await expect(teamField).toHaveValue('Danke @Ruth ');
    await expect(suggestions).toBeHidden();
    await teamField.pressSequentially('für die Frage!');
    await teamField.press('Enter');
    const thanks = message(page, 'Danke @Ruth für die Frage!');
    await expect(thanks.locator('strong')).toHaveText('@Ruth');
    // Ruth reads the page afresh, on the first channel, and her bell names the mention.
    await expect(channel(fan.page, 'Allgemein').locator('[data-channel-news]')).toBeVisible();
    await fan.page.reload();
    await expect(channel(fan.page, 'Backstage-Chat')).toHaveAttribute('aria-pressed', 'true');
    await expect(bellButton(fan.page)).toHaveAccessibleName(/^Mitteilungen, \d+ neu$/);
    await bellButton(fan.page).click();
    const mentioned = bellRow(fan.page, `${creator.name} hat dich in #Allgemein erwähnt`);
    await expect(mentioned).toHaveAttribute('data-read', 'false');
    await expectNoBlockingFindings(fan.page);
    // The row leads to the channel; it is read then.
    await mentioned.getByRole('link').click();
    await expect(channel(fan.page, 'Allgemein')).toHaveAttribute('aria-pressed', 'true');
    await expect(message(fan.page, 'Danke @Ruth für die Frage!').locator('strong')).toHaveText(
      '@Ruth',
    );
    await expect(fan.page).toHaveURL(/\/kanaele#kanal-[0-9a-f-]{36}$/);

    // An answer in the thread Ruth wrote in rings for her; the row opens the thread.
    await channel(fan.page, 'Backstage-Chat').click();
    await message(page, 'Hallo zusammen').getByRole('button', { name: '1 Antwort' }).click();
    await composer(page, 'Antwort im Thread').fill('Bis Freitag!');
    await composer(page, 'Antwort im Thread').press('Enter');
    await expect(thread.getByText('Bis Freitag!')).toBeVisible();
    await thread.getByRole('button', { name: 'Thread schliessen' }).click();
    await fan.page.reload();
    await bellButton(fan.page).click();
    const answered = bellRow(fan.page, 'Neue Antworten in einem Thread in #Allgemein');
    await expect(answered).toHaveAttribute('data-read', 'false');
    await answered.getByRole('link').click();
    await expect(fanThread.getByText('Bis Freitag!')).toBeVisible();
    await expect(fan.page).toHaveURL(/\/kanaele#kanal-[0-9a-f-]{36}-thread-[0-9a-f-]{36}$/);
    await fanThread.getByRole('button', { name: 'Thread schliessen' }).click();

    // ── Pictures in a message (part 7b) ──────────────────────────────────
    // Only Chromium resolves every name under localhost by itself; the
    // pictures come from the storage under such a name.
    if (browserName === 'chromium') {
      const attach = fan.page.getByRole('button', { name: 'Bild hinzufügen' });
      await expect(attach).toHaveAccessibleDescription(
        /^Bis zu 4 Bilder als JPG, PNG oder WebP, je höchstens [\d.]+ MB\.$/,
      );
      const files = fan.page.locator('[data-channel-picture]');
      await files.setInputFiles([
        { name: 'buehne.png', mimeType: 'image/png', buffer: pngPicture(800, 600, [44, 70, 184]) },
        { name: 'saal.png', mimeType: 'image/png', buffer: pngPicture(640, 800, [190, 96, 60]) },
        { name: 'notiz.txt', mimeType: 'text/plain', buffer: Buffer.from('kein Bild') },
      ]);
      await expect(fan.page.getByText('Nur JPG, PNG oder WebP.')).toBeVisible();
      const uploads = fan.page.locator('[data-channel-uploads] li');
      await expect(uploads).toHaveCount(2);
      // Each is checked by the worker before it can go out.
      await expect(uploads.filter({ hasText: 'wird geprüft' })).toHaveCount(0, {
        timeout: 60_000,
      });
      // One goes again before sending.
      await fan.page.getByRole('button', { name: 'saal.png entfernen' }).click();
      await expect(uploads).toHaveCount(1);
      await expectNoBlockingFindings(fan.page);
      // A picture alone is a message: no words needed.
      await fan.page.getByRole('button', { name: 'Senden' }).click();
      const shown = fan.page.locator('[data-channel-log] [data-message-pictures]');
      await expect(shown).toHaveAttribute('data-count', '1');
      await expect(shown.getByRole('img', { name: 'Bild 1 von 1' })).toBeVisible();
      await expect(uploads).toHaveCount(0);
      // The team sees it at once, from the same place.
      const teamShown = page.locator('[data-channel-log] [data-message-pictures]');
      await expect(teamShown.getByRole('img', { name: 'Bild 1 von 1' })).toBeVisible();
      await expect(teamShown.locator('img')).toHaveAttribute('src', /\/files\/w480$/);
      // Deleting it takes the picture along.
      const withPicture = fan.page.locator('[data-channel-log] li', {
        has: fan.page.locator('[data-message-pictures]'),
      });
      await withPicture.getByRole('button', { name: 'Deine Nachricht löschen' }).click();
      await fan.page
        .getByRole('dialog', { name: 'Nachricht löschen?' })
        .getByRole('button', { name: 'Nachricht löschen' })
        .click();
      await expect(shown).toHaveCount(0);
      await expect(teamShown).toHaveCount(0);
    }

    // ── Editing and deleting one's own message ───────────────────────────
    const own = message(fan.page, 'Hallo zusammen');
    await own.getByRole('button', { name: 'Deine Nachricht bearbeiten' }).click();
    const field = own.getByRole('textbox', { name: 'Nachricht bearbeiten' });
    await expect(field).toBeFocused();
    await field.fill('Hallo zusammen, ich bin Ruth!');
    await own.getByRole('button', { name: 'Speichern' }).click();
    const edited = message(fan.page, 'Hallo zusammen, ich bin Ruth!');
    await expect(edited.getByText('bearbeitet')).toBeVisible();
    await expect(
      message(page, 'Hallo zusammen, ich bin Ruth!').getByText('bearbeitet'),
    ).toBeVisible();
    // The team's message is not the fan's to change.
    await expect(
      message(fan.page, 'Willkommen im Kanal!').getByRole('button', {
        name: 'Deine Nachricht bearbeiten',
      }),
    ).toHaveCount(0);

    // Deleted with an answer in its thread, the message stays as a line.
    await edited.getByRole('button', { name: 'Deine Nachricht löschen' }).click();
    await fan.page
      .getByRole('dialog', { name: 'Nachricht löschen?' })
      .getByRole('button', { name: 'Nachricht löschen' })
      .click();
    await expect(fan.page.getByText('Diese Nachricht wurde gelöscht.')).toBeVisible();
    await expect(fan.page.getByText('Hallo zusammen, ich bin Ruth!')).toHaveCount(0);
    await expect(page.getByText('Diese Nachricht wurde gelöscht.')).toBeVisible();
    // Without answers, it goes.
    const question = message(fan.page, 'Noch eine Frage zur Tour.');
    await question.getByRole('button', { name: 'Deine Nachricht löschen' }).click();
    await fan.page
      .getByRole('dialog', { name: 'Nachricht löschen?' })
      .getByRole('button', { name: 'Nachricht löschen' })
      .click();
    await expect(message(fan.page, 'Noch eine Frage zur Tour.')).toHaveCount(0);
    await expect(message(page, 'Noch eine Frage zur Tour.')).toHaveCount(0);
    await expectNoBlockingFindings(fan.page);

    // ── «Kanäle» on the page in edit mode leads to the studio's tab ──────
    await page.goto('/mein-bereich');
    const note = page.getByText(
      'Kanäle legst du im Studio unter «Community» an. Auf der Seite stehen sie unter dem Reiter «Kanäle».',
    );
    await note.scrollIntoViewIfNeeded();
    await page.locator('[data-channels-open]').click();
    await expect(page.getByRole('heading', { level: 1, name: 'Community' })).toBeVisible();
    await expect(
      page.getByRole('tablist', { name: 'Community' }).getByRole('tab', { name: 'Kanäle' }),
    ).toHaveAttribute('aria-selected', 'true');
    await fan.page.context().close();
  });

  test('fans report a message, the team removes it with a reason (F-98 point 4)', async ({
    page,
    browser,
  }) => {
    test.slow();
    const viewport = page.viewportSize();
    const scene = await membershipScene(page, 'kanalmeldung');
    const { creator } = scene;
    const base = `/v1/creators/${creator.creatorId}`;
    expect(
      (
        await page.request.put(`${base}/areas/channels`, {
          headers: headersOf(creator),
          data: { on: true },
        })
      ).status(),
      'channels on',
    ).toBe(200);
    const created = await page.request.post(`${base}/studio/channels`, {
      headers: headersOf(creator),
      data: {
        name: 'Allgemein',
        description: '',
        access: {
          read: { audience: 'public', tierIds: [] },
          write: { audience: 'followers', tierIds: [] },
        },
      },
    });
    expect(created.status(), 'channel').toBe(201);

    // Ruth writes two messages.
    const writer = await personOn((await newPerson(browser, 'kanal-ruth', viewport)).page);
    await makeFan(writer.userId, creator.creatorId, scene.fan.id);
    await writer.page.goto(`${pageOrigin(creator.address)}/kanaele`);
    await composer(writer.page, 'Nachricht an Allgemein').fill('Ihr seid alle doof');
    await writer.page.getByRole('button', { name: 'Senden' }).click();
    const naming = writer.page.getByRole('dialog', { name: 'Wähl deinen Anzeigenamen' });
    await naming.getByLabel('Anzeigename').fill('Ruth');
    await naming.getByRole('button', { name: 'Namen speichern und senden' }).click();
    await expect(message(writer.page, 'Ihr seid alle doof')).toBeVisible();
    await composer(writer.page, 'Nachricht an Allgemein').fill('Und noch mehr Unsinn');
    await composer(writer.page, 'Nachricht an Allgemein').press('Enter');
    await expect(message(writer.page, 'Und noch mehr Unsinn')).toBeVisible();
    // Nobody reports their own words.
    await expect(
      message(writer.page, 'Ihr seid alle doof').locator('[data-message-report]'),
    ).toHaveCount(0);

    // ── Noah reports the first one to the team ───────────────────────────
    const reporter = await personOn((await newPerson(browser, 'kanal-noah', viewport)).page);
    await makeFan(reporter.userId, creator.creatorId, scene.fan.id);
    await reporter.page.goto(`${pageOrigin(creator.address)}/kanaele`);
    const rude = message(reporter.page, 'Ihr seid alle doof');
    await rude.getByRole('button', { name: 'Nachricht von Ruth melden' }).click();
    let dialog = reporter.page.getByRole('dialog', { name: 'Nachricht melden' });
    await expect(dialog.locator('[data-forum-report-subject]')).toHaveText('Nachricht von Ruth');
    await dialog.getByRole('button', { name: 'Meldung senden' }).click();
    await expect(dialog.getByText('Wähle aus, worum es geht.')).toBeVisible();
    await dialog.getByRole('radio', { name: 'Rechtswidrig' }).check();
    await expect(dialog.getByText('Die Moderation von Aera prüft deine Meldung.')).toBeVisible();
    await dialog.getByRole('radio', { name: 'Verstösst gegen die Regeln der Seite' }).check();
    await expect(dialog.getByText('Das Team der Seite prüft deine Meldung.')).toBeVisible();
    await dialog.getByLabel('Was ist das Problem?').fill('Beleidigt alle im Kanal.');
    await expectNoBlockingFindings(reporter.page);
    await dialog.getByRole('button', { name: 'Meldung senden' }).click();
    await expect(dialog.locator('[data-forum-report-sent="rules"]')).toHaveText(
      'Danke. Das Team der Seite prüft deine Meldung.',
    );
    await dialog.getByRole('button', { name: 'Schliessen' }).last().click();
    await expect(dialog).toBeHidden();
    // Once is enough while it is open.
    await rude.getByRole('button', { name: 'Nachricht von Ruth melden' }).click();
    dialog = reporter.page.getByRole('dialog', { name: 'Nachricht melden' });
    await dialog.getByRole('radio', { name: 'Verstösst gegen die Regeln der Seite' }).check();
    await dialog.getByLabel('Was ist das Problem?').fill('Immer noch.');
    await dialog.getByRole('button', { name: 'Meldung senden' }).click();
    await expect(dialog.getByText('Du hast das schon gemeldet. Es wird geprüft.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Abbrechen' }).click();
    // A fan removes nothing.
    await expect(reporter.page.locator('[data-message-remove]')).toHaveCount(0);

    // ── The team works through its queue beside the channels ─────────────
    await page.goto('/studio/community');
    const moderation = page.locator('[data-studio-channel-moderation]');
    await expect(moderation).toContainText('1 Meldung offen');
    await expect(page.locator('[data-message-report]')).toHaveCount(0);
    await expectNoBlockingFindings(page);
    await moderation.getByRole('button', { name: 'Meldungen aus den Kanälen prüfen' }).click();
    const queue = page.getByRole('dialog', { name: 'Meldungen prüfen' });
    const items = queue.locator('[data-queued-report]');
    await expect(items).toHaveCount(1);
    await expect(items.nth(0)).toContainText('Nachricht von Ruth in #Allgemein');
    await expect(items.nth(0)).toContainText('Ihr seid alle doof');
    await expect(items.nth(0)).toContainText('Beleidigt alle im Kanal.');
    await expect(items.nth(0)).not.toContainText('Noah');
    await expectNoBlockingFindings(page);
    await items.nth(0).getByRole('button', { name: 'Entfernen' }).click();
    let remove = page.getByRole('dialog', { name: 'Nachricht entfernen' });
    await expect(remove).toContainText('Die Person bekommt deine Begründung per E-Mail.');
    await remove.getByRole('button', { name: 'Nachricht entfernen' }).click();
    await expect(remove.getByText('Schreib eine Begründung.')).toBeVisible();
    await remove.getByLabel('Begründung').fill('Beleidigungen sind hier nicht erlaubt.');
    await expectNoBlockingFindings(page);
    await remove.getByRole('button', { name: 'Nachricht entfernen' }).click();
    await expect(remove).toBeHidden();
    await expect(queue.locator('[data-reports-empty]')).toHaveText('Keine Meldungen offen.');
    await queue.getByRole('button', { name: 'Schliessen' }).last().click();
    await expect(moderation).toContainText('Keine Meldungen offen');
    // Gone for everyone at once: it had no answers.
    await expect(message(page, 'Ihr seid alle doof')).toHaveCount(0);
    await expect(message(writer.page, 'Ihr seid alle doof')).toHaveCount(0);
    await expect(message(reporter.page, 'Ihr seid alle doof')).toHaveCount(0);

    // ── The team removes any message itself ──────────────────────────────
    await message(page, 'Und noch mehr Unsinn')
      .getByRole('button', { name: 'Nachricht von Ruth entfernen' })
      .click();
    remove = page.getByRole('dialog', { name: 'Nachricht entfernen' });
    await remove.getByLabel('Begründung').fill('Bitte beim Thema bleiben.');
    await remove.getByRole('button', { name: 'Nachricht entfernen' }).click();
    await expect(remove).toBeHidden();
    await expect(message(page, 'Und noch mehr Unsinn')).toHaveCount(0);
    await expect(message(writer.page, 'Und noch mehr Unsinn')).toHaveCount(0);
    await writer.page.context().close();
    await reporter.page.context().close();
  });

  test('the word filter holds a fan’s message back for the team (F-98 point 4)', async ({
    page,
    browser,
  }) => {
    test.slow();
    const viewport = page.viewportSize();
    const scene = await membershipScene(page, 'kanalfilter');
    const { creator } = scene;
    const base = `/v1/creators/${creator.creatorId}`;
    expect(
      (
        await page.request.put(`${base}/areas/channels`, {
          headers: headersOf(creator),
          data: { on: true },
        })
      ).status(),
      'channels on',
    ).toBe(200);
    const created = await page.request.post(`${base}/studio/channels`, {
      headers: headersOf(creator),
      data: {
        name: 'Allgemein',
        description: '',
        access: {
          read: { audience: 'public', tierIds: [] },
          write: { audience: 'followers', tierIds: [] },
        },
      },
    });
    expect(created.status(), 'channel').toBe(201);

    // ── The team switches the filter on and lists a word ─────────────────
    await page.goto('/studio/community');
    const moderation = page.locator('[data-studio-channel-moderation]');
    const filter = moderation.getByRole('switch', { name: 'Automatischer Filter' });
    await expect(filter).not.toBeChecked();
    await expect(moderation).toContainText(
      'Noch keine Wörter. Ohne Wörter hält der Filter nichts zurück. Filter und Liste gelten für Forum und Kanäle.',
    );
    await moderation.getByRole('button', { name: 'Wörter bearbeiten' }).click();
    let dialog = page.getByRole('dialog', { name: 'Wörter für den Filter' });
    await expect(dialog).toContainText('Die Liste gilt für Forum und Kanäle.');
    await dialog.getByLabel('Wörter').fill('Werbung');
    await dialog.getByRole('button', { name: 'Wörter speichern' }).click();
    await expect(dialog).toBeHidden();
    await expect(moderation).toContainText('1 Wort auf der Liste.');
    await filter.check();
    await expect(filter).toBeChecked();
    await expectNoBlockingFindings(page);
    // The team's own words never wait.
    await composer(page, 'Nachricht an Allgemein').fill('Keine Werbung hier, bitte.');
    await composer(page, 'Nachricht an Allgemein').press('Enter');
    await expect(message(page, 'Keine Werbung hier, bitte.')).toBeVisible();
    await expect(message(page, 'Keine Werbung hier, bitte.')).not.toHaveAttribute('data-held');

    // ── Ruth writes two messages with the word ───────────────────────────
    const writer = await personOn((await newPerson(browser, 'kanal-ruth', viewport)).page);
    await makeFan(writer.userId, creator.creatorId, scene.fan.id);
    await writer.page.goto(`${pageOrigin(creator.address)}/kanaele`);
    await composer(writer.page, 'Nachricht an Allgemein').fill('Kauft Werbung bei mir');
    await writer.page.getByRole('button', { name: 'Senden' }).click();
    const naming = writer.page.getByRole('dialog', { name: 'Wähl deinen Anzeigenamen' });
    await naming.getByLabel('Anzeigename').fill('Ruth');
    await naming.getByRole('button', { name: 'Namen speichern und senden' }).click();
    const first = message(writer.page, 'Kauft Werbung bei mir');
    await expect(first.locator('[data-message-mark="held"]')).toHaveText('Wird geprüft');
    await expect(first).toContainText('Sobald das Team sie freigibt, sehen sie alle.');
    await expect(
      writer.page.getByRole('status').filter({ hasText: 'Sie wird geprüft' }),
    ).toHaveText(
      'Nachricht gesendet. Sie wird geprüft und erscheint für alle, sobald das Team sie freigibt.',
    );
    // Nobody answers or reacts while it waits; its author may delete it.
    await expect(first.locator('[data-message-reply]')).toHaveCount(0);
    await expect(first.locator('[data-message-react]')).toHaveCount(0);
    await expect(first.locator('[data-message-edit]')).toHaveCount(0);
    await expect(first.locator('[data-message-delete]')).toHaveCount(1);
    await expectNoBlockingFindings(writer.page);
    await composer(writer.page, 'Nachricht an Allgemein').fill('Noch mehr Werbung');
    await composer(writer.page, 'Nachricht an Allgemein').press('Enter');
    await expect(message(writer.page, 'Noch mehr Werbung')).toHaveAttribute('data-held');
    await composer(writer.page, 'Nachricht an Allgemein').fill('Hallo zusammen');
    await composer(writer.page, 'Nachricht an Allgemein').press('Enter');
    // Found by what it says: while editing, its words are in the field.
    const hello = writer.page.locator('[data-channel-log] li[data-message="Hallo zusammen"]');
    await expect(hello).toBeVisible();
    await expect(hello).not.toHaveAttribute('data-held');

    // Noah sees none of what waits.
    const reader = await personOn((await newPerson(browser, 'kanal-noah', viewport)).page);
    await makeFan(reader.userId, creator.creatorId, scene.fan.id);
    await reader.page.goto(`${pageOrigin(creator.address)}/kanaele`);
    await expect(message(reader.page, 'Hallo zusammen')).toBeVisible();
    await expect(message(reader.page, 'Werbung bei mir')).toHaveCount(0);
    await expect(message(reader.page, 'Noch mehr Werbung')).toHaveCount(0);

    // An edit brings in no listed word.
    await hello.getByRole('button', { name: 'Deine Nachricht bearbeiten' }).click();
    await hello.getByRole('textbox', { name: 'Nachricht bearbeiten' }).fill('Hallo Werbung');
    await hello.getByRole('button', { name: 'Speichern' }).click();
    await expect(hello.getByRole('alert')).toHaveText(
      'Deine Änderung enthält ein Wort, das auf dieser Seite geprüft wird. Nimm es heraus oder schreib eine neue Nachricht.',
    );

    // ── The team releases one and declines the other ─────────────────────
    await page.reload();
    await expect(moderation).toContainText('2 Nachrichten warten auf Freigabe');
    const waiting = message(page, 'Kauft Werbung bei mir');
    await expect(waiting.locator('[data-message-mark="held"]')).toHaveText('Wird geprüft');
    await expect(waiting).toContainText('Wartet auf Freigabe.');
    await expect(waiting.locator('[data-message-remove]')).toHaveCount(0);
    await moderation
      .getByRole('button', { name: 'Nachrichten prüfen, die auf Freigabe warten' })
      .click();
    const queue = page.getByRole('dialog', { name: 'Nachrichten freigeben' });
    const items = queue.locator('[data-held-item]');
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toContainText('Nachricht von Ruth in #Allgemein');
    await expect(items.nth(0)).toContainText('Kauft Werbung bei mir');
    await expect(items.nth(0).locator('[data-held-word]')).toHaveText(['Werbung']);
    await expectNoBlockingFindings(page);
    await items.nth(0).getByRole('button', { name: 'Freigeben' }).click();
    await expect(items).toHaveCount(1);
    // Everyone sees it at once.
    await expect(message(reader.page, 'Kauft Werbung bei mir')).toBeVisible();
    await expect(first.locator('[data-message-mark="held"]')).toHaveCount(0);
    await expect(first.locator('[data-message-reply]')).toHaveCount(1);
    await items.nth(0).getByRole('button', { name: 'Ablehnen' }).click();
    dialog = page.getByRole('dialog', { name: 'Nachricht ablehnen' });
    await expect(dialog).toContainText('Die Person bekommt deine Begründung per E-Mail.');
    await dialog.getByRole('button', { name: 'Nachricht ablehnen' }).click();
    await expect(dialog.getByText('Schreib eine Begründung.')).toBeVisible();
    await dialog.getByLabel('Begründung').fill('Werbung ist hier nicht erlaubt.');
    await expectNoBlockingFindings(page);
    await dialog.getByRole('button', { name: 'Nachricht ablehnen' }).click();
    await expect(dialog).toBeHidden();
    await expect(queue.locator('[data-held-empty]')).toHaveText(
      'Keine Nachrichten warten auf Freigabe.',
    );
    await queue.getByRole('button', { name: 'Schliessen' }).last().click();
    await expect(moderation.locator('[data-held-review]')).toHaveCount(0);
    await expect(message(writer.page, 'Noch mehr Werbung')).toHaveCount(0);
    await expect(message(page, 'Noch mehr Werbung')).toHaveCount(0);
    await writer.page.context().close();
    await reader.page.context().close();
  });

  test('the team mutes or blocks a fan from a message, who reads on (F-98 point 4)', async ({
    page,
    browser,
  }) => {
    test.slow();
    const viewport = page.viewportSize();
    const scene = await membershipScene(page, 'kanalsperre');
    const { creator } = scene;
    const base = `/v1/creators/${creator.creatorId}`;
    expect(
      (
        await page.request.put(`${base}/areas/channels`, {
          headers: headersOf(creator),
          data: { on: true },
        })
      ).status(),
      'channels on',
    ).toBe(200);
    const created = await page.request.post(`${base}/studio/channels`, {
      headers: headersOf(creator),
      data: {
        name: 'Allgemein',
        description: '',
        access: {
          read: { audience: 'public', tierIds: [] },
          write: { audience: 'followers', tierIds: [] },
        },
      },
    });
    expect(created.status(), 'channel').toBe(201);

    // Ruth writes; Noah, a fan too, mutes nobody.
    const writer = await personOn((await newPerson(browser, 'kanal-ruth', viewport)).page);
    await makeFan(writer.userId, creator.creatorId, scene.fan.id);
    await writer.page.goto(`${pageOrigin(creator.address)}/kanaele`);
    await composer(writer.page, 'Nachricht an Allgemein').fill('Folgt alle meinem Kanal!');
    await writer.page.getByRole('button', { name: 'Senden' }).click();
    const naming = writer.page.getByRole('dialog', { name: 'Wähl deinen Anzeigenamen' });
    await naming.getByLabel('Anzeigename').fill('Ruth');
    await naming.getByRole('button', { name: 'Namen speichern und senden' }).click();
    await expect(message(writer.page, 'Folgt alle meinem Kanal!')).toBeVisible();
    await expect(writer.page.locator('[data-message-restrain]')).toHaveCount(0);
    const reader = await personOn((await newPerson(browser, 'kanal-noah', viewport)).page);
    await makeFan(reader.userId, creator.creatorId, scene.fan.id);
    await reader.page.goto(`${pageOrigin(creator.address)}/kanaele`);
    await expect(message(reader.page, 'Folgt alle meinem Kanal!')).toBeVisible();
    await expect(reader.page.locator('[data-message-restrain]')).toHaveCount(0);

    // ── The team mutes Ruth for 7 days from her message ─────────────────
    await page.goto('/studio/community');
    const moderation = page.locator('[data-studio-channel-moderation]');
    await composer(page, 'Nachricht an Allgemein').fill('Bitte beim Thema bleiben.');
    await composer(page, 'Nachricht an Allgemein').press('Enter');
    await expect(message(page, 'Bitte beim Thema bleiben.')).toBeVisible();
    // The page's own words are nobody's to mute.
    await expect(
      message(page, 'Bitte beim Thema bleiben.').locator('[data-message-restrain]'),
    ).toHaveCount(0);
    const spam = message(page, 'Folgt alle meinem Kanal!');
    await spam.getByRole('button', { name: 'Ruth stummschalten oder sperren' }).click();
    let dialog = page.getByRole('dialog', { name: 'Ruth stummschalten' });
    await dialog.getByRole('button', { name: 'Stummschalten' }).click();
    await expect(dialog.getByText('Wähl aus, wie lange.')).toBeVisible();
    await dialog.getByRole('radio', { name: '7 Tage' }).check();
    await expect(dialog).toContainText('Nur im Forum und in den Kanälen.');
    await expectNoBlockingFindings(page);
    await dialog.getByRole('button', { name: 'Stummschalten' }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page
        .getByRole('status')
        .filter({ hasText: 'Ruth: Im Forum und in den Kanälen stummgeschaltet bis' }),
    ).toHaveCount(1);
    await expect(moderation).toContainText('1 Person stummgeschaltet oder gesperrt');

    // Ruth reads on and writes no more.
    await writer.page.reload();
    await expect(message(writer.page, 'Bitte beim Thema bleiben.')).toBeVisible();
    await expect(writer.page.locator('[data-channel-restraint="muted"]')).toContainText(
      'Lesen kannst du weiter.',
    );
    await expect(composer(writer.page, 'Nachricht an Allgemein')).toHaveCount(0);
    await expectNoBlockingFindings(writer.page);

    // ── Then blocks her on the whole page ────────────────────────────────
    await spam.getByRole('button', { name: 'Ruth stummschalten oder sperren' }).click();
    dialog = page.getByRole('dialog', { name: 'Ruth stummschalten' });
    await expect(dialog.locator('[data-restraint-state="muted"]')).toContainText(
      'Im Forum und in den Kanälen stummgeschaltet bis',
    );
    await dialog.getByRole('radio', { name: 'Sperren' }).check();
    await expect(dialog).toContainText('Die Sperre gilt für die ganze Seite, auch im Postfach');
    await dialog.getByRole('button', { name: 'Sperren' }).last().click();
    await expect(dialog).toBeHidden();
    await writer.page.reload();
    await expect(writer.page.locator('[data-channel-restraint="blocked"]')).toContainText(
      'Die Seite hat dich gesperrt.',
    );

    // ── The card lists her, and «Aufheben» lets her write again ──────────
    await moderation
      .getByRole('button', { name: 'Stummgeschaltete und gesperrte Personen ansehen' })
      .click();
    const list = page.getByRole('dialog', { name: 'Stummgeschaltet und gesperrt' });
    await expect(list.locator('[data-restrained-person]')).toHaveCount(1);
    await expect(list).toContainText('Ruth');
    await expect(list).toContainText('Für die ganze Seite gesperrt.');
    await expectNoBlockingFindings(page);
    await list.getByRole('button', { name: 'Für Ruth aufheben' }).click();
    await expect(list).toContainText('Niemand ist stummgeschaltet oder gesperrt.');
    await list.getByRole('button', { name: 'Schliessen' }).last().click();
    await expect(moderation.locator('[data-restrained-show]')).toHaveCount(0);
    await writer.page.reload();
    await expect(composer(writer.page, 'Nachricht an Allgemein')).toBeVisible();
    await writer.page.context().close();
    await reader.page.context().close();
  });
});
