import { expect, test, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { pageOrigin, type Creator } from './support/creator';
import { makeFan } from './support/fans';
import { personOn } from './support/inbox';
import { membershipScene } from './support/memberships';
import { newPerson } from './support/staff';

// The forum (F-94, PRD FO-1 to FO-9, M-13), part 6a: areas with who may
// read and write, topics, nested answers, votes and polls, in the studio
// after image 7 of 16.12.2026 and in the tab «Forum» of the page.

function topicCard(page: Page, title: string) {
  return page.locator('article[data-topic]', {
    has: page.getByRole('heading', { level: 4, name: title, exact: true }),
  });
}

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const headersOf = (creator: Creator) => ({ 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN });

function area(page: Page, name: string) {
  return page.locator(`[data-forum-area="${name}"]`);
}

test.describe('Forum (F-94, F-95)', () => {
  test('the team sets up areas, fans read what they may and answer', async ({ page, browser }) => {
    test.slow();
    const viewport = page.viewportSize();
    const scene = await membershipScene(page, 'forum');
    const { creator } = scene;
    const on = await page.request.put(`/v1/creators/${creator.creatorId}/areas/forum`, {
      headers: headersOf(creator),
      data: { on: true },
    });
    expect(on.status(), 'forum on').toBe(200);

    // ── The studio: «Community» with «Forum» and «Postfach» ──────────────
    await page.goto('/studio/community');
    await expect(page.getByRole('heading', { level: 1, name: 'Community' })).toBeVisible();
    await expect(page.getByText('Dein eigenes Forum.')).toBeVisible();
    const tabs = page.getByRole('tablist', { name: 'Community' });
    await expect(tabs.getByRole('tab', { name: 'Forum' })).toHaveAttribute('aria-selected', 'true');
    await expect(
      page.getByText('Lege den ersten Bereich an. Darin erstellen deine Fans ihre Themen.'),
    ).toBeVisible();

    // An open area: everyone reads, followers and members write.
    await page.getByRole('button', { name: 'Bereich anlegen' }).click();
    let dialog = page.getByRole('dialog', { name: 'Bereich anlegen' });
    await expect(dialog.getByLabel('Name')).toBeFocused();
    await dialog.getByRole('button', { name: 'Bereich anlegen' }).click();
    await expect(dialog.getByText('Gib dem Bereich einen Namen.')).toBeVisible();
    await dialog.getByLabel('Name').fill('Fragen an uns');
    await dialog.getByLabel('Beschreibung (freiwillig)').fill('Alles rund um die Musik.');
    await expect(dialog.getByLabel('Wer darf lesen?')).toHaveValue('public');
    await expect(dialog.getByLabel('Wer darf Themen erstellen?')).toHaveValue('followers');
    await expectNoBlockingFindings(page);
    await dialog.getByRole('button', { name: 'Bereich anlegen' }).click();
    await expect(dialog).toBeHidden();
    await expect(area(page, 'Fragen an uns')).toBeVisible();

    // An area for one tier only; writing is never wider than reading.
    await page.getByRole('button', { name: 'Bereich anlegen' }).click();
    dialog = page.getByRole('dialog', { name: 'Bereich anlegen' });
    await dialog.getByLabel('Name').fill('Nur Backstage');
    await dialog.getByLabel('Wer darf lesen?').selectOption('tiers');
    await dialog.getByRole('checkbox', { name: 'Backstage' }).check();
    await dialog.getByRole('button', { name: 'Bereich anlegen' }).click();
    await expect(
      dialog.getByText('Schreiben dürfen nur Personen, die auch lesen dürfen.'),
    ).toBeVisible();
    for (const action of ['Wer darf Themen erstellen?', 'Wer darf antworten?']) {
      await dialog.getByLabel(action).selectOption('tiers');
    }
    for (const box of await dialog.getByRole('checkbox', { name: 'Backstage' }).all()) {
      await box.check();
    }
    await dialog.getByRole('button', { name: 'Bereich anlegen' }).click();
    await expect(dialog).toBeHidden();
    const locked = area(page, 'Nur Backstage');
    await expect(locked).toContainText('nur für bestimmte Personen');

    // The second area moves to the top.
    await page.getByRole('button', { name: 'Nur Backstage nach oben schieben' }).click();
    await expect(page.locator('[data-forum-area]').first()).toHaveAttribute(
      'data-forum-area',
      'Nur Backstage',
    );

    // The team starts a poll in the closed area from the head.
    await page.getByRole('button', { name: 'Thema erstellen' }).click();
    const composer = page.getByRole('dialog', { name: 'Thema erstellen' });
    await expect(composer.getByLabel('Titel')).toBeFocused();
    await composer.getByLabel('Bereich').selectOption({ label: 'Nur Backstage' });
    await composer.getByRole('radio', { name: 'Umfrage' }).check();
    await composer.getByLabel('Titel').fill('Welcher Song kommt als Zugabe?');
    await composer.getByLabel('Antwort 1').fill('Der alte');
    await composer.getByRole('button', { name: 'Thema veröffentlichen' }).click();
    await expect(composer.getByText('Eine Antwort ist leer.')).toBeVisible();
    await composer.getByLabel('Antwort 2').fill('Der neue');
    await expectNoBlockingFindings(page);
    await composer.getByRole('button', { name: 'Thema veröffentlichen' }).click();
    await expect(composer).toBeHidden();
    const opened = page.locator('[data-topic-view="Welcher Song kommt als Zugabe?"]');
    await expect(opened.getByRole('heading', { level: 3 })).toBeFocused();
    await expect(opened.getByText(creator.name, { exact: true })).toBeVisible();
    await expect(opened.getByText('Creator', { exact: true })).toBeVisible();
    await opened.getByRole('button', { name: 'Der neue' }).click();
    const chosen = opened.getByRole('button', { name: /^Der neue/ });
    await expect(chosen).toHaveAttribute('aria-pressed', 'true');
    await expect(chosen).toContainText('Deine Wahl');
    await expect(chosen).toContainText('100 %');
    await expect(opened.getByText('1 Stimme')).toBeVisible();
    // Nobody votes on what they wrote: the team's own topic shows the score only.
    await expect(opened.locator('[data-vote]')).toHaveCount(0);
    await expectNoBlockingFindings(page);
    await page.getByRole('button', { name: 'Zurück zu den Themen' }).click();

    // ── A visitor without an account: the titles of the closed area only ──
    const visitor = await (
      await browser.newContext({ locale: 'de-CH', ...(viewport === null ? {} : { viewport }) })
    ).newPage();
    await visitor.goto(`${pageOrigin(creator.address)}/forum`);
    await expect(visitor.getByRole('link', { name: 'Forum', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    const closed = topicCard(visitor, 'Welcher Song kommt als Zugabe?');
    await expect(closed.getByText('Gesperrt')).toBeVisible();
    await expect(closed.getByRole('link')).toHaveCount(0);
    await expect(closed.getByText('Der neue')).toHaveCount(0);
    await area(visitor, 'Nur Backstage').click();
    await expect(visitor.getByText('Melde dich an, um diesen Bereich zu lesen.')).toBeVisible();
    await expect(visitor.getByRole('button', { name: 'Thema erstellen' })).toHaveCount(0);
    await expectNoBlockingFindings(visitor);
    await visitor.context().close();

    // ── A member of «Fan» starts a topic and is answered ─────────────────
    const person = await newPerson(browser, 'forum-fan', viewport);
    const fan = await personOn(person.page);
    await makeFan(fan.userId, creator.creatorId, scene.fan.id);
    await fan.page.goto(`${pageOrigin(creator.address)}/forum`);
    // «Fan» is not «Backstage»: the closed area stays closed, with the way in.
    await area(fan.page, 'Nur Backstage').click();
    await expect(fan.page.getByText('Diesen Bereich lesen nur Mitglieder.')).toBeVisible();
    await expect(
      fan.page.locator('[data-forum-refusal]').getByRole('link', { name: 'Mitglied werden' }),
    ).toBeVisible();
    await area(fan.page, 'Fragen an uns').click();
    await expect(fan.page.getByText('Alles rund um die Musik.')).toBeVisible();
    await expect(fan.page.getByText('Noch keine Themen. Erstelle das erste.')).toBeVisible();
    await fan.page.getByRole('button', { name: 'Thema erstellen' }).click();
    const fanComposer = fan.page.getByRole('dialog', { name: 'Thema erstellen' });
    // Only the area the fan may write in is offered, the one chosen first.
    await expect(fanComposer.getByLabel('Bereich')).toHaveValue(/.+/);
    await expect(fanComposer.getByLabel('Bereich').locator('option')).toHaveText(['Fragen an uns']);
    await fanComposer.getByLabel('Titel').fill('Wann kommt die Tour nach Bern?');
    await fanComposer
      .getByRole('textbox', { name: 'Text', exact: true })
      .fill('Ich freue mich schon.');
    await fanComposer.getByRole('button', { name: 'Thema veröffentlichen' }).click();
    const naming = fan.page.getByRole('dialog', { name: 'Wähl deinen Anzeigenamen' });
    await naming.getByLabel('Anzeigename').fill('Ruth');
    await naming.getByRole('button', { name: 'Namen speichern und senden' }).click();
    await expect(fanComposer).toBeHidden();
    const fanTopic = fan.page.locator('[data-topic-view="Wann kommt die Tour nach Bern?"]');
    await expect(fanTopic.getByText('Ich freue mich schon.')).toBeVisible();
    await expect(fanTopic.getByText('Ruth,', { exact: true })).toBeVisible();
    expect(new URL(fan.page.url()).hash).toMatch(/^#thema-/);
    const topicUrl = fan.page.url();
    await fanTopic.getByLabel('Antwort schreiben').fill('Ich bin auch dabei!');
    await fanTopic.getByRole('button', { name: 'Antwort senden' }).click();
    await expect(
      fanTopic.locator('article[data-reply]', { hasText: 'Ich bin auch dabei!' }),
    ).toBeVisible();
    await expectNoBlockingFindings(fan.page);

    // The team votes the fan's topic up and answers the answer.
    await page.goto(topicUrl);
    const teamView = page.locator('[data-topic-view="Wann kommt die Tour nach Bern?"]');
    await expect(teamView).toBeVisible();
    const up = teamView.getByRole('group', { name: 'Wann kommt die Tour nach Bern?' });
    await up.getByRole('button', { name: 'Hochwerten' }).click();
    await expect(up.getByRole('button', { name: 'Hochwerten' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(up.getByText('1 Punkt')).toBeAttached();
    const fanReply = teamView.locator('article[data-reply]', { hasText: 'Ich bin auch dabei!' });
    await fanReply.getByRole('button', { name: 'Antworten', exact: true }).click();
    const toRuth = teamView.getByRole('textbox', { name: 'Antwort an Ruth' });
    await toRuth.fill('Im März, versprochen.');
    await teamView
      .locator('form', { has: page.getByRole('textbox', { name: 'Antwort an Ruth' }) })
      .getByRole('button', { name: 'Antwort senden' })
      .click();
    const teamReply = teamView.locator('article[data-reply]', { hasText: 'Im März, versprochen.' });
    await expect(teamReply.getByText('Creator', { exact: true })).toBeVisible();
    await expectNoBlockingFindings(page);

    // The fan sees the answer below theirs, deletes their own; the team's answer keeps its place.
    let loads = 0;
    fan.page.on('request', (request) => {
      if (new URL(request.url()).pathname.includes('/forum')) loads += 1;
    });
    await fan.page.reload();
    const again = fan.page.locator('[data-topic-view="Wann kommt die Tour nach Bern?"]');
    await expect(again.getByText('Im März, versprochen.')).toBeVisible();
    // Once shown, the forum asks the server nothing more: no effect loads again by itself.
    const settled = loads;
    await fan.page.waitForTimeout(1500);
    expect(loads, 'forum requests after the topic was shown').toBe(settled);
    await again
      .locator('article[data-reply]', { hasText: 'Ich bin auch dabei!' })
      .getByRole('button', { name: 'Löschen', exact: true })
      .click();
    const ask = fan.page.getByRole('dialog', { name: 'Antwort löschen?' });
    await ask.getByRole('button', { name: 'Antwort löschen' }).click();
    await expect(again.getByText('Diese Antwort wurde gelöscht.')).toBeVisible();
    await expect(again.getByText('Im März, versprochen.')).toBeVisible();

    // «Start» shows «Aus dem Forum» with the topics the fan may see.
    await fan.page.goto(pageOrigin(creator.address));
    const teaser = fan.page.locator('[data-forum-teaser]');
    await expect(fan.page.getByRole('heading', { name: 'Aus dem Forum' })).toBeVisible();
    await expect(teaser.getByText('Wann kommt die Tour nach Bern?')).toBeVisible();
    await fan.page.getByRole('link', { name: 'Zum Forum' }).click();
    await expect(topicCard(fan.page, 'Wann kommt die Tour nach Bern?')).toBeVisible();
    await expectNoBlockingFindings(fan.page);
    await fan.page.context().close();
  });

  test('labels, rules, pins, closing and the chosen answer (Teil 6b-1, F-95)', async ({
    page,
    browser,
  }) => {
    test.slow();
    const viewport = page.viewportSize();
    const scene = await membershipScene(page, 'forum-marks');
    const { creator } = scene;
    const on = await page.request.put(`/v1/creators/${creator.creatorId}/areas/forum`, {
      headers: headersOf(creator),
      data: { on: true },
    });
    expect(on.status(), 'forum on').toBe(200);
    await page.goto('/studio/community');

    // ── «Regeln» on the right of the studio's board ───────────────────────
    const rulesCard = page.locator('[data-studio-forum-rules]');
    await expect(rulesCard.getByRole('heading', { name: 'Regeln' })).toBeVisible();
    await expect(rulesCard.getByText('Noch keine Regeln.', { exact: false })).toBeVisible();
    await rulesCard.getByRole('button', { name: 'Regeln bearbeiten' }).click();
    let dialog = page.getByRole('dialog', { name: 'Regeln bearbeiten' });
    await expect(dialog.getByRole('textbox', { name: 'Regel 1', exact: true })).toBeFocused();
    await dialog.getByRole('textbox', { name: 'Regel 1', exact: true }).fill('Bleib freundlich.');
    await dialog.getByRole('button', { name: 'Regel hinzufügen' }).click();
    await dialog.getByRole('textbox', { name: 'Regel 2', exact: true }).fill('Keine Werbung.');
    await dialog.getByRole('button', { name: 'Regel hinzufügen' }).click();
    await dialog.getByRole('textbox', { name: 'Regel 3', exact: true }).fill('x'.repeat(201));
    await dialog.getByRole('button', { name: 'Regeln speichern' }).click();
    await expect(dialog.getByText('Eine Regel ist zu lang. Höchstens 200 Zeichen.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Regel 3 entfernen' }).click();
    await expectNoBlockingFindings(page);
    await dialog.getByRole('button', { name: 'Regeln speichern' }).click();
    await expect(dialog).toBeHidden();
    await expect(rulesCard.locator('li')).toHaveText(['Bleib freundlich.', 'Keine Werbung.']);

    // ── «Kennzeichen» ─────────────────────────────────────────────────────
    const labelsCard = page.locator('[data-studio-forum-labels]');
    await labelsCard.getByRole('button', { name: 'Kennzeichen anlegen' }).click();
    dialog = page.getByRole('dialog', { name: 'Kennzeichen anlegen' });
    await expect(dialog.getByLabel('Name')).toBeFocused();
    await dialog.getByRole('button', { name: 'Kennzeichen anlegen' }).click();
    await expect(dialog.getByText('Gib dem Kennzeichen einen Namen.')).toBeVisible();
    await dialog.getByLabel('Name').fill('Frage');
    await dialog.getByRole('button', { name: 'Kennzeichen anlegen' }).click();
    await expect(dialog).toBeHidden();
    // The new row moves the button: wait for it before the next click.
    await expect(labelsCard.locator('li')).toHaveText(['Frage']);
    await labelsCard.getByRole('button', { name: 'Kennzeichen anlegen' }).click();
    await dialog.getByLabel('Name').fill('Feedback');
    await dialog.getByRole('button', { name: 'Kennzeichen anlegen' }).click();
    await expect(dialog).toBeHidden();
    await expect(labelsCard.locator('li')).toHaveText(['Frage', 'Feedback']);
    await labelsCard.getByRole('button', { name: 'Kennzeichen anlegen' }).click();
    await dialog.getByLabel('Name').fill('frage');
    await dialog.getByRole('button', { name: 'Kennzeichen anlegen' }).click();
    // The same name in other letters is the same label.
    await expect(dialog.getByText('Dieses Kennzeichen gibt es schon.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Abbrechen' }).click();
    await labelsCard.getByRole('button', { name: 'Feedback bearbeiten' }).click();
    dialog = page.getByRole('dialog', { name: 'Kennzeichen bearbeiten' });
    await dialog.getByRole('button', { name: 'Kennzeichen löschen' }).click();
    const ask = page.getByRole('dialog', { name: 'Kennzeichen löschen?' });
    await ask.getByRole('button', { name: 'Kennzeichen löschen' }).click();
    await expect(labelsCard.locator('li')).toHaveText(['Frage']);
    await expectNoBlockingFindings(page);

    // An area for everyone.
    await page.getByRole('button', { name: 'Bereich anlegen' }).click();
    dialog = page.getByRole('dialog', { name: 'Bereich anlegen' });
    await dialog.getByLabel('Name').fill('Fragen an uns');
    await dialog.getByRole('button', { name: 'Bereich anlegen' }).click();
    await expect(dialog).toBeHidden();

    // ── The team's announcement, pinned ───────────────────────────────────
    await page.getByRole('button', { name: 'Thema erstellen' }).click();
    let composer = page.getByRole('dialog', { name: 'Thema erstellen' });
    await expect(composer.locator('[data-forum-rules] li')).toHaveText([
      'Bleib freundlich.',
      'Keine Werbung.',
    ]);
    await composer.getByRole('switch', { name: 'Als Ankündigung veröffentlichen' }).check();
    await composer.getByLabel('Titel').fill('Neue Songs am Freitag');
    await composer.getByRole('textbox', { name: 'Text', exact: true }).fill('Bis bald.');
    await expectNoBlockingFindings(page);
    await composer.getByRole('button', { name: 'Thema veröffentlichen' }).click();
    await expect(composer).toBeHidden();
    const news = page.locator('[data-topic-view="Neue Songs am Freitag"]');
    const tools = news.getByRole('group', { name: 'Thema verwalten' });
    await tools.getByRole('button', { name: 'Anpinnen' }).click();
    await expect(tools.getByRole('button', { name: 'Nicht mehr anpinnen' })).toBeVisible();
    // Where the topic opens, the area tools above it may sit half under the
    // sticky studio bar, which axe counts as a small target: check from the top.
    await page.evaluate(() => window.scrollTo(0, 0));
    await expectNoBlockingFindings(page);
    await page.getByRole('button', { name: 'Zurück zu den Themen' }).click();
    const newsCard = topicCard(page, 'Neue Songs am Freitag');
    // A pinned announcement says so with its pin.
    await expect(newsCard.locator('[data-forum-mark="announcement"]')).toHaveText(
      'Ankündigung, Angepinnt',
    );

    // ── A member of «Fan» asks a question with the label «Frage» ─────────
    const person = await newPerson(browser, 'forum-marks-fan', viewport);
    const fan = await personOn(person.page);
    await makeFan(fan.userId, creator.creatorId, scene.fan.id);
    await fan.page.goto(`${pageOrigin(creator.address)}/forum`);
    await fan.page.getByRole('button', { name: 'Thema erstellen' }).click();
    composer = fan.page.getByRole('dialog', { name: 'Thema erstellen' });
    await expect(composer.getByText('Bleib freundlich.')).toBeVisible();
    // Only the team announces.
    await expect(composer.getByRole('switch')).toHaveCount(0);
    await composer.getByRole('radio', { name: 'Frage', exact: true }).check();
    await composer.getByLabel('Titel').fill('Wie lange dauert das Konzert?');
    await composer.getByRole('textbox', { name: 'Text', exact: true }).fill('Danke!');
    await composer.getByRole('button', { name: 'Thema veröffentlichen' }).click();
    const naming = fan.page.getByRole('dialog', { name: 'Wähl deinen Anzeigenamen' });
    await naming.getByLabel('Anzeigename').fill('Ruth');
    await naming.getByRole('button', { name: 'Namen speichern und senden' }).click();
    await expect(composer).toBeHidden();
    const question = fan.page.locator('[data-topic-view="Wie lange dauert das Konzert?"]');
    // FO-9: the tier at the name.
    await expect(question.locator('[data-forum-tier]').first()).toHaveText(/^Fan,?$/);
    const topicUrl = fan.page.url();

    // The team answers; the fan picks that answer.
    await page.goto(topicUrl);
    const teamView = page.locator('[data-topic-view="Wie lange dauert das Konzert?"]');
    await teamView.getByLabel('Antwort schreiben').fill('Zwei Stunden.');
    await teamView.getByRole('button', { name: 'Antwort senden' }).click();
    await expect(
      teamView.locator('article[data-reply]', { hasText: 'Zwei Stunden.' }),
    ).toBeVisible();
    await fan.page.reload();
    const answer = question.locator('article[data-reply]', { hasText: 'Zwei Stunden.' });
    await answer.getByRole('button', { name: 'Als Antwort markieren' }).click();
    await expect(answer.getByText('Antwort auf das Thema')).toBeVisible();
    await expect(answer).toHaveAttribute('data-reply-chosen', 'true');
    await expectNoBlockingFindings(fan.page);

    // The team closes the topic for answers.
    await page.reload();
    await teamView
      .getByRole('group', { name: 'Thema verwalten' })
      .getByRole('button', { name: 'Für Antworten sperren' })
      .click();
    await expect(teamView.locator('[data-forum-closed]')).toBeVisible();
    await fan.page.reload();
    await expect(question.locator('[data-forum-closed]')).toContainText(
      'Dieses Thema ist gesperrt.',
    );
    await expect(question.getByLabel('Antwort schreiben')).toHaveCount(0);
    await expectNoBlockingFindings(fan.page);

    // ── The list: pinned first, the marks, the filter by label ───────────
    await fan.page.getByRole('button', { name: 'Zurück zu den Themen' }).click();
    const cards = fan.page.locator('article[data-topic]');
    await expect(cards.first()).toContainText('Neue Songs am Freitag');
    const card = topicCard(fan.page, 'Wie lange dauert das Konzert?');
    await expect(card.locator('[data-forum-label]')).toHaveText('Frage');
    await expect(card.locator('[data-forum-mark="answered"]')).toHaveText('Beantwortet');
    await expect(card.locator('[data-forum-mark="closed"]')).toHaveText('Gesperrt für Antworten');
    await expect(card.locator('[data-forum-tier]')).toContainText('Fan');
    await fan.page.getByLabel('Nach Kennzeichen filtern').selectOption({ label: 'Frage' });
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText('Wie lange dauert das Konzert?');
    await expectNoBlockingFindings(fan.page);
    await fan.page.context().close();
  });

  test('fans report to the team, which removes or dismisses (Teil 6b-2a, F-95)', async ({
    page,
    browser,
  }) => {
    test.slow();
    const viewport = page.viewportSize();
    const scene = await membershipScene(page, 'forum-reports');
    const { creator } = scene;
    const on = await page.request.put(`/v1/creators/${creator.creatorId}/areas/forum`, {
      headers: headersOf(creator),
      data: { on: true },
    });
    expect(on.status(), 'forum on').toBe(200);
    await page.goto('/studio/community');
    const moderation = page.locator('[data-studio-forum-moderation]');
    await expect(moderation.getByRole('heading', { name: 'Moderation' })).toBeVisible();
    await expect(moderation).toContainText('Keine Meldungen offen');
    await expect(moderation.getByRole('button', { name: 'Prüfen' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Bereich anlegen' }).click();
    let dialog = page.getByRole('dialog', { name: 'Bereich anlegen' });
    await dialog.getByLabel('Name').fill('Plaudern');
    await dialog.getByRole('button', { name: 'Bereich anlegen' }).click();
    await expect(dialog).toBeHidden();
    // The team's welcome, for the answer that gets reported.
    await page.getByRole('button', { name: 'Thema erstellen' }).click();
    let composer = page.getByRole('dialog', { name: 'Thema erstellen' });
    await composer.getByLabel('Titel').fill('Willkommen im Forum');
    await composer.getByRole('textbox', { name: 'Text', exact: true }).fill('Stellt euch vor.');
    await composer.getByRole('button', { name: 'Thema veröffentlichen' }).click();
    await expect(composer).toBeHidden();
    const welcome = page.locator('[data-topic-view="Willkommen im Forum"]');
    // The team reports nothing in its own forum.
    await expect(welcome.locator('[data-forum-report]')).toHaveCount(0);

    // ── A fan writes a topic and an answer ───────────────────────────────
    const writerPerson = await newPerson(browser, 'forum-reports-writer', viewport);
    const writer = await personOn(writerPerson.page);
    await makeFan(writer.userId, creator.creatorId, scene.fan.id);
    await writer.page.goto(`${pageOrigin(creator.address)}/forum`);
    await writer.page.getByRole('button', { name: 'Thema erstellen' }).click();
    composer = writer.page.getByRole('dialog', { name: 'Thema erstellen' });
    await composer.getByLabel('Titel').fill('Billige Uhren hier');
    await composer.getByRole('textbox', { name: 'Text', exact: true }).fill('Nur heute im Shop.');
    await composer.getByRole('button', { name: 'Thema veröffentlichen' }).click();
    const naming = writer.page.getByRole('dialog', { name: 'Wähl deinen Anzeigenamen' });
    await naming.getByLabel('Anzeigename').fill('Max');
    await naming.getByRole('button', { name: 'Namen speichern und senden' }).click();
    await expect(composer).toBeHidden();
    const spam = writer.page.locator('[data-topic-view="Billige Uhren hier"]');
    const spamUrl = writer.page.url();
    // Nobody reports their own topic.
    await expect(spam.locator('[data-forum-report]')).toHaveCount(0);
    await writer.page.getByRole('button', { name: 'Zurück zu den Themen' }).click();
    await topicCard(writer.page, 'Willkommen im Forum')
      .getByRole('link', { name: 'Willkommen im Forum' })
      .click();
    const writerWelcome = writer.page.locator('[data-topic-view="Willkommen im Forum"]');
    await writerWelcome.getByLabel('Antwort schreiben').fill('Hallo zusammen, ich bin Max.');
    await writerWelcome.getByRole('button', { name: 'Antwort senden' }).click();
    await expect(
      writerWelcome.locator('article[data-reply]', { hasText: 'Hallo zusammen' }),
    ).toBeVisible();
    const welcomeUrl = writer.page.url();

    // ── A visitor without an account is asked to sign in ─────────────────
    const visitor = await browser.newContext({ viewport });
    const guest = await visitor.newPage();
    await guest.goto(spamUrl);
    await guest
      .locator('[data-topic-view="Billige Uhren hier"]')
      .getByRole('button', { name: 'Thema «Billige Uhren hier» melden' })
      .click();
    dialog = guest.getByRole('dialog', { name: 'Thema melden' });
    await expect(dialog.getByText('Melde dich an, um etwas zu melden.')).toBeVisible();
    await expect(dialog.getByRole('link', { name: 'Anmelden' })).toBeVisible();
    await visitor.close();

    // ── Another fan reports the topic and the answer to the team ─────────
    const reporterPerson = await newPerson(browser, 'forum-reports-reporter', viewport);
    const reporter = await personOn(reporterPerson.page);
    await makeFan(reporter.userId, creator.creatorId, scene.fan.id);
    await reporter.page.goto(spamUrl);
    const seen = reporter.page.locator('[data-topic-view="Billige Uhren hier"]');
    await seen.getByRole('button', { name: 'Thema «Billige Uhren hier» melden' }).click();
    dialog = reporter.page.getByRole('dialog', { name: 'Thema melden' });
    await expect(dialog.locator('[data-forum-report-subject]')).toHaveText('Billige Uhren hier');
    await dialog.getByRole('button', { name: 'Meldung senden' }).click();
    await expect(dialog.getByText('Wähle aus, worum es geht.')).toBeVisible();
    await expect(dialog.getByText('Beschreibe, was nicht stimmt.')).toBeVisible();
    await dialog.getByRole('radio', { name: 'Verstösst gegen die Regeln der Seite' }).check();
    await expect(dialog.getByText('Das Team der Seite prüft deine Meldung.')).toBeVisible();
    await dialog.getByLabel('Was ist das Problem?').fill('Werbung für einen Shop.');
    await expectNoBlockingFindings(reporter.page);
    await dialog.getByRole('button', { name: 'Meldung senden' }).click();
    await expect(dialog.locator('[data-forum-report-sent="rules"]')).toHaveText(
      'Danke. Das Team der Seite prüft deine Meldung.',
    );
    await dialog.getByRole('button', { name: 'Schliessen' }).last().click();
    await expect(dialog).toBeHidden();
    // Once is enough.
    await seen.getByRole('button', { name: 'Thema «Billige Uhren hier» melden' }).click();
    await dialog.getByRole('radio', { name: 'Verstösst gegen die Regeln der Seite' }).check();
    await dialog.getByLabel('Was ist das Problem?').fill('Immer noch Werbung.');
    await dialog.getByRole('button', { name: 'Meldung senden' }).click();
    await expect(dialog.getByText('Du hast das schon gemeldet. Es wird geprüft.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Abbrechen' }).click();

    await reporter.page.goto(welcomeUrl);
    const reported = reporter.page
      .locator('[data-topic-view="Willkommen im Forum"]')
      .locator('article[data-reply]', { hasText: 'Hallo zusammen' });
    await reported.getByRole('button', { name: 'Antwort von Max melden' }).click();
    dialog = reporter.page.getByRole('dialog', { name: 'Antwort melden' });
    await expect(dialog.locator('[data-forum-report-subject]')).toHaveText('Antwort von Max');
    await dialog.getByRole('radio', { name: 'Verstösst gegen die Regeln der Seite' }).check();
    await dialog.getByLabel('Was ist das Problem?').fill('Das ist doch harmlos, sorry.');
    await dialog.getByRole('button', { name: 'Meldung senden' }).click();
    await expect(dialog.locator('[data-forum-report-sent="rules"]')).toBeVisible();
    // Fans don't see that something was reported.
    await reporter.page.reload();
    await expect(reporter.page.locator('[data-forum-mark="reported"]')).toHaveCount(0);

    // ── The team sees «Gemeldet» and works through its queue ─────────────
    await page.goto('/studio/community');
    await expect(moderation).toContainText('2 Meldungen offen');
    await expect(
      topicCard(page, 'Billige Uhren hier').locator('[data-forum-mark="reported"]'),
    ).toHaveText('Gemeldet');
    await expect(
      topicCard(page, 'Willkommen im Forum').locator('[data-forum-mark="reported"]'),
    ).toHaveCount(0);
    await expectNoBlockingFindings(page);
    await moderation.getByRole('button', { name: 'Prüfen' }).click();
    const queue = page.getByRole('dialog', { name: 'Meldungen prüfen' });
    const items = queue.locator('[data-queued-report]');
    await expect(items).toHaveCount(2);
    // Oldest first, without who reported.
    await expect(items.nth(0)).toContainText('Thema «Billige Uhren hier» von Max');
    await expect(items.nth(0)).toContainText('Werbung für einen Shop.');
    await expect(items.nth(1)).toContainText('Antwort von Max in «Willkommen im Forum»');
    await expect(items.nth(1)).toContainText('Hallo zusammen, ich bin Max.');
    await expectNoBlockingFindings(page);
    await items.nth(1).getByRole('button', { name: 'Verwerfen' }).click();
    await expect(items).toHaveCount(1);
    await items.nth(0).getByRole('button', { name: 'Entfernen' }).click();
    const remove = page.getByRole('dialog', { name: 'Thema entfernen' });
    await remove.getByRole('button', { name: 'Inhalt entfernen' }).click();
    await expect(remove.getByText('Schreib eine Begründung.')).toBeVisible();
    await remove.getByLabel('Begründung').fill('Werbung ist hier nicht erlaubt.');
    await expectNoBlockingFindings(page);
    await remove.getByRole('button', { name: 'Inhalt entfernen' }).click();
    await expect(remove).toBeHidden();
    await expect(queue.locator('[data-reports-empty]')).toHaveText('Keine Meldungen offen.');
    await queue.getByRole('button', { name: 'Schliessen' }).last().click();
    await expect(moderation).toContainText('Keine Meldungen offen');
    await expect(topicCard(page, 'Billige Uhren hier')).toHaveCount(0);

    // The writer finds the topic gone; the dismissed answer stays.
    await writer.page.goto(spamUrl);
    await expect(writer.page.getByText('Dieses Thema gibt es nicht mehr.')).toBeVisible();
    await writer.page.goto(welcomeUrl);
    await expect(writer.page.getByText('Hallo zusammen, ich bin Max.')).toBeVisible();
    await writer.page.context().close();
    await reporter.page.context().close();
  });

  test('the filter and the first post wait for the team, which releases or declines (Teil 6b-2b, F-95)', async ({
    page,
    browser,
  }) => {
    test.slow();
    const viewport = page.viewportSize();
    const scene = await membershipScene(page, 'forum-held');
    const { creator } = scene;
    const on = await page.request.put(`/v1/creators/${creator.creatorId}/areas/forum`, {
      headers: headersOf(creator),
      data: { on: true },
    });
    expect(on.status(), 'forum on').toBe(200);
    await page.goto('/studio/community');
    const moderation = page.locator('[data-studio-forum-moderation]');
    const filter = moderation.getByRole('switch', { name: 'Automatischer Filter' });
    const firstPost = moderation.getByRole('switch', {
      name: 'Neue Mitglieder: erster Beitrag wird geprüft',
    });
    await expect(filter).not.toBeChecked();
    await expect(firstPost).not.toBeChecked();
    await expect(moderation).toContainText('Noch keine Wörter.');
    await expect(moderation.locator('[data-held-review]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Bereich anlegen' }).click();
    let dialog = page.getByRole('dialog', { name: 'Bereich anlegen' });
    await dialog.getByLabel('Name').fill('Plaudern');
    await dialog.getByRole('button', { name: 'Bereich anlegen' }).click();
    await expect(dialog).toBeHidden();
    await page.getByRole('button', { name: 'Thema erstellen' }).click();
    let composer = page.getByRole('dialog', { name: 'Thema erstellen' });
    await composer.getByLabel('Titel').fill('Willkommen im Forum');
    // The team's own words never wait, not even with the filter's words.
    await composer.getByRole('textbox', { name: 'Text', exact: true }).fill('Keine Werbung hier.');
    await composer.getByRole('button', { name: 'Thema veröffentlichen' }).click();
    await expect(composer).toBeHidden();

    // ── The words and the two switches ───────────────────────────────────
    await moderation.getByRole('button', { name: 'Wörter bearbeiten' }).click();
    dialog = page.getByRole('dialog', { name: 'Wörter für den Filter' });
    const words = dialog.getByLabel('Wörter');
    await words.fill('Werbung\n!!!');
    await dialog.getByRole('button', { name: 'Wörter speichern' }).click();
    await expect(
      dialog.getByText('Ein Eintrag enthält weder Buchstaben noch Ziffern.'),
    ).toBeVisible();
    await words.fill('Werbung\n\n  Gratis Kurs \nwerbung');
    await expectNoBlockingFindings(page);
    await dialog.getByRole('button', { name: 'Wörter speichern' }).click();
    await expect(dialog).toBeHidden();
    await expect(moderation).toContainText('2 Wörter auf der Liste');
    await filter.check();
    await expect(
      page.getByRole('status').filter({ hasText: 'Automatischer Filter eingeschaltet.' }),
    ).toHaveCount(1);
    await firstPost.check();
    // Reload only once the switch is saved: a reload aborts a request still on its way.
    await expect(
      page.getByRole('status').filter({ hasText: 'Erste Beiträge werden ab jetzt geprüft.' }),
    ).toHaveCount(1);
    await page.reload();
    await expect(filter).toBeChecked();
    await expect(firstPost).toBeChecked();
    await expectNoBlockingFindings(page);

    // ── A new fan's first topic and an answer with a word of the list ────
    const writerPerson = await newPerson(browser, 'forum-held-writer', viewport);
    const writer = await personOn(writerPerson.page);
    await makeFan(writer.userId, creator.creatorId, scene.fan.id);
    await writer.page.goto(`${pageOrigin(creator.address)}/forum`);
    await writer.page.getByRole('button', { name: 'Thema erstellen' }).click();
    composer = writer.page.getByRole('dialog', { name: 'Thema erstellen' });
    await composer.getByLabel('Titel').fill('Hallo aus Bern');
    await composer.getByRole('textbox', { name: 'Text', exact: true }).fill('Ich bin neu hier.');
    await composer.getByRole('button', { name: 'Thema veröffentlichen' }).click();
    const naming = writer.page.getByRole('dialog', { name: 'Wähl deinen Anzeigenamen' });
    await naming.getByLabel('Anzeigename').fill('Lea');
    await naming.getByRole('button', { name: 'Namen speichern und senden' }).click();
    await expect(composer).toBeHidden();
    const mine = writer.page.locator('[data-topic-view="Hallo aus Bern"]');
    await expect(mine.locator('[data-forum-mark="held"]')).toHaveText('Wird geprüft');
    await expect(mine.locator('[data-forum-held]')).toContainText(
      'Dieses Thema wird geprüft. Sobald das Team es freigibt, sehen es alle.',
    );
    await expect(mine.getByLabel('Antwort schreiben')).toHaveCount(0);
    await expectNoBlockingFindings(writer.page);
    const mineUrl = writer.page.url();
    await writer.page.getByRole('button', { name: 'Zurück zu den Themen' }).click();
    await expect(
      topicCard(writer.page, 'Hallo aus Bern').locator('[data-forum-mark="held"]'),
    ).toBeVisible();
    await topicCard(writer.page, 'Willkommen im Forum')
      .getByRole('link', { name: 'Willkommen im Forum' })
      .click();
    const welcome = writer.page.locator('[data-topic-view="Willkommen im Forum"]');
    await welcome.getByLabel('Antwort schreiben').fill('Hier gibt es WERBUNG für meinen Shop!');
    await welcome.getByRole('button', { name: 'Antwort senden' }).click();
    const waiting = welcome.locator('article[data-reply]', { hasText: 'WERBUNG für meinen Shop' });
    await expect(waiting.locator('[data-forum-mark="held"]')).toHaveText('Wird geprüft');
    await expect(waiting.getByRole('button', { name: 'Antworten' })).toHaveCount(0);
    await expect(
      writer.page.getByRole('status').filter({ hasText: 'Antwort gesendet. Sie wird geprüft' }),
    ).toHaveCount(1);
    const welcomeUrl = writer.page.url();

    // Nobody else sees what waits.
    const otherPerson = await newPerson(browser, 'forum-held-other', viewport);
    const other = await personOn(otherPerson.page);
    await makeFan(other.userId, creator.creatorId, scene.fan.id);
    await other.page.goto(`${pageOrigin(creator.address)}/forum`);
    await expect(topicCard(other.page, 'Willkommen im Forum')).toBeVisible();
    await expect(topicCard(other.page, 'Hallo aus Bern')).toHaveCount(0);
    await other.page.goto(welcomeUrl);
    await expect(other.page.locator('[data-topic-view="Willkommen im Forum"]')).toBeVisible();
    await expect(other.page.getByText('WERBUNG für meinen Shop')).toHaveCount(0);

    // ── The team releases the topic and declines the answer ──────────────
    await page.goto('/studio/community');
    await expect(moderation).toContainText('2 Beiträge warten auf Freigabe');
    await expect(topicCard(page, 'Hallo aus Bern')).toHaveCount(0);
    await moderation
      .getByRole('button', { name: 'Beiträge prüfen, die auf Freigabe warten' })
      .click();
    const queue = page.getByRole('dialog', { name: 'Beiträge freigeben' });
    const items = queue.locator('[data-held-item]');
    await expect(items).toHaveCount(2);
    // Oldest first, with why it waits.
    await expect(items.nth(0)).toContainText('Thema «Hallo aus Bern» von Lea');
    await expect(items.nth(0)).toContainText('Ich bin neu hier.');
    await expect(items.nth(0)).toContainText('Erster Beitrag dieser Person im Forum.');
    await expect(items.nth(1)).toContainText('Antwort von Lea in «Willkommen im Forum»');
    await expect(items.nth(1)).toContainText('Der Filter hat Wörter aus deiner Liste gefunden.');
    await expect(items.nth(1).locator('[data-held-word]')).toHaveText(['Werbung']);
    await expectNoBlockingFindings(page);
    await items.nth(0).getByRole('button', { name: 'Freigeben' }).click();
    await expect(items).toHaveCount(1);
    await items.nth(0).getByRole('button', { name: 'Ablehnen' }).click();
    const decline = page.getByRole('dialog', { name: 'Antwort ablehnen' });
    await decline.getByRole('button', { name: 'Beitrag ablehnen' }).click();
    await expect(decline.getByText('Schreib eine Begründung.')).toBeVisible();
    await decline.getByLabel('Begründung').fill('Keine Werbung (Regel 2).');
    await expectNoBlockingFindings(page);
    await decline.getByRole('button', { name: 'Beitrag ablehnen' }).click();
    await expect(decline).toBeHidden();
    await expect(queue.locator('[data-held-empty]')).toHaveText(
      'Keine Beiträge warten auf Freigabe.',
    );
    await queue.getByRole('button', { name: 'Schliessen' }).last().click();
    await expect(moderation.locator('[data-held-review]')).toHaveCount(0);
    await expect(topicCard(page, 'Hallo aus Bern')).toBeVisible();

    // Released, everyone sees and answers it; declined, it is gone.
    await other.page.goto(mineUrl);
    const released = other.page.locator('[data-topic-view="Hallo aus Bern"]');
    await expect(released.locator('[data-forum-mark="held"]')).toHaveCount(0);
    await expect(released.getByLabel('Antwort schreiben')).toBeVisible();
    // The same address with its anchor: load it anew.
    await writer.page.reload();
    await expect(writer.page.locator('[data-topic-view="Willkommen im Forum"]')).toBeVisible();
    await expect(writer.page.getByText('WERBUNG für meinen Shop')).toHaveCount(0);
    await writer.page.context().close();
    await other.page.context().close();
  });

  test('the team mutes a fan for days or blocks them; they read on (Teil 6b-2c, F-95)', async ({
    page,
    browser,
  }) => {
    test.slow();
    const viewport = page.viewportSize();
    const scene = await membershipScene(page, 'forum-mute');
    const { creator } = scene;
    const on = await page.request.put(`/v1/creators/${creator.creatorId}/areas/forum`, {
      headers: headersOf(creator),
      data: { on: true },
    });
    expect(on.status(), 'forum on').toBe(200);
    await page.goto('/studio/community');
    const moderation = page.locator('[data-studio-forum-moderation]');
    await page.getByRole('button', { name: 'Bereich anlegen' }).click();
    const areaDialog = page.getByRole('dialog', { name: 'Bereich anlegen' });
    await areaDialog.getByLabel('Name').fill('Plaudern');
    await areaDialog.getByRole('button', { name: 'Bereich anlegen' }).click();
    await expect(areaDialog).toBeHidden();
    await page.getByRole('button', { name: 'Thema erstellen' }).click();
    const composer = page.getByRole('dialog', { name: 'Thema erstellen' });
    await composer.getByLabel('Titel').fill('Willkommen im Forum');
    await composer.getByRole('textbox', { name: 'Text', exact: true }).fill('Stellt euch vor.');
    await composer.getByRole('button', { name: 'Thema veröffentlichen' }).click();
    await expect(composer).toBeHidden();
    // Nobody mutes the team.
    const welcome = page.locator('[data-topic-view="Willkommen im Forum"]');
    await expect(welcome.locator('[data-forum-restrain]')).toHaveCount(0);

    // ── A fan answers ────────────────────────────────────────────────────
    const writerPerson = await newPerson(browser, 'forum-mute-writer', viewport);
    const writer = await personOn(writerPerson.page);
    await makeFan(writer.userId, creator.creatorId, scene.fan.id);
    await writer.page.goto(`${pageOrigin(creator.address)}/forum`);
    await topicCard(writer.page, 'Willkommen im Forum')
      .getByRole('link', { name: 'Willkommen im Forum' })
      .click();
    let writerWelcome = writer.page.locator('[data-topic-view="Willkommen im Forum"]');
    await writerWelcome.getByLabel('Antwort schreiben').fill('Kauft alle bei mir!');
    await writerWelcome.getByRole('button', { name: 'Antwort senden' }).click();
    const naming = writer.page.getByRole('dialog', { name: 'Wähl deinen Anzeigenamen' });
    await naming.getByLabel('Anzeigename').fill('Max');
    await naming.getByRole('button', { name: 'Namen speichern und senden' }).click();
    await expect(
      writerWelcome.locator('article[data-reply]', { hasText: 'Kauft alle' }),
    ).toBeVisible();
    // A fan mutes nobody.
    await expect(writerWelcome.locator('[data-forum-restrain]')).toHaveCount(0);
    const welcomeUrl = writer.page.url();

    // ── The team mutes Max for 7 days ────────────────────────────────────
    await page.reload();
    await topicCard(page, 'Willkommen im Forum')
      .getByRole('link', { name: 'Willkommen im Forum' })
      .click();
    const answer = welcome.locator('article[data-reply]', { hasText: 'Kauft alle' });
    await answer.getByRole('button', { name: 'Max stummschalten oder sperren' }).click();
    let dialog = page.getByRole('dialog', { name: 'Max stummschalten' });
    await expect(dialog.getByRole('radio')).toHaveCount(4);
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
        .filter({ hasText: 'Max: Im Forum und in den Kanälen stummgeschaltet bis' }),
    ).toHaveCount(1);
    await expect(moderation).toContainText('1 Person stummgeschaltet oder gesperrt');

    // Max reads on, but writes, rates and votes no more.
    await writer.page.reload();
    writerWelcome = writer.page.locator('[data-topic-view="Willkommen im Forum"]');
    await expect(writerWelcome.locator('[data-forum-restraint="muted"]')).toContainText(
      'Lesen kannst du weiter.',
    );
    await expect(writerWelcome.getByLabel('Antwort schreiben')).toHaveCount(0);
    await expect(writerWelcome.getByRole('button', { name: 'Hochwerten' })).toHaveCount(0);
    await expectNoBlockingFindings(writer.page);
    await writer.page.getByRole('button', { name: 'Zurück zu den Themen' }).click();
    await expect(writer.page.locator('[data-forum-restraint="muted"]')).toBeVisible();
    await expect(writer.page.getByRole('button', { name: 'Thema erstellen' })).toHaveCount(0);

    // ── The team blocks Max on the whole page ────────────────────────────
    await answer.getByRole('button', { name: 'Max stummschalten oder sperren' }).click();
    dialog = page.getByRole('dialog', { name: 'Max stummschalten' });
    await expect(dialog.locator('[data-restraint-state="muted"]')).toContainText(
      'Im Forum und in den Kanälen stummgeschaltet bis',
    );
    await dialog.getByRole('radio', { name: 'Sperren' }).check();
    await expect(dialog).toContainText('Die Sperre gilt für die ganze Seite, auch im Postfach');
    await dialog.getByRole('button', { name: 'Sperren' }).last().click();
    await expect(dialog).toBeHidden();
    await writer.page.goto(welcomeUrl);
    await writer.page.reload();
    await expect(writer.page.locator('[data-forum-restraint="blocked"]').first()).toContainText(
      'Die Seite hat dich gesperrt.',
    );

    // ── The list, and «Aufheben» ─────────────────────────────────────────
    await moderation
      .getByRole('button', { name: 'Stummgeschaltete und gesperrte Personen ansehen' })
      .click();
    const list = page.getByRole('dialog', { name: 'Stummgeschaltet und gesperrt' });
    const people = list.locator('[data-restrained-person]');
    await expect(people).toHaveCount(1);
    await expect(people.first()).toContainText('Max');
    await expect(people.first()).toContainText('Für die ganze Seite gesperrt.');
    await expectNoBlockingFindings(page);
    await list.getByRole('button', { name: 'Für Max aufheben' }).click();
    await expect(list).toContainText('Niemand ist stummgeschaltet oder gesperrt.');
    await list.getByRole('button', { name: 'Schliessen' }).last().click();
    await expect(moderation.locator('[data-restrained]')).toHaveCount(0);
    await writer.page.reload();
    await expect(
      writer.page
        .locator('[data-topic-view="Willkommen im Forum"]')
        .getByLabel('Antwort schreiben'),
    ).toBeVisible();
    await expect(writer.page.locator('[data-forum-restraint]')).toHaveCount(0);
    await writer.page.context().close();
  });

  test('fans follow and save topics and see the new answers (Teil 6c-1, F-96)', async ({
    page,
    browser,
  }) => {
    test.slow();
    const viewport = page.viewportSize();
    const scene = await membershipScene(page, 'forum-follow');
    const { creator } = scene;
    const on = await page.request.put(`/v1/creators/${creator.creatorId}/areas/forum`, {
      headers: headersOf(creator),
      data: { on: true },
    });
    expect(on.status(), 'forum on').toBe(200);
    await page.goto('/studio/community');
    await page.getByRole('button', { name: 'Bereich anlegen' }).click();
    const areaDialog = page.getByRole('dialog', { name: 'Bereich anlegen' });
    await areaDialog.getByLabel('Name').fill('Plaudern');
    await areaDialog.getByRole('button', { name: 'Bereich anlegen' }).click();
    await expect(areaDialog).toBeHidden();
    await page.getByRole('button', { name: 'Thema erstellen' }).click();
    const composer = page.getByRole('dialog', { name: 'Thema erstellen' });
    await composer.getByLabel('Titel').fill('Willkommen im Forum');
    await composer.getByRole('textbox', { name: 'Text', exact: true }).fill('Stellt euch vor.');
    await composer.getByRole('button', { name: 'Thema veröffentlichen' }).click();
    await expect(composer).toBeHidden();
    // Who starts a topic follows it.
    const welcome = page.locator('[data-topic-view="Willkommen im Forum"]');
    await expect(welcome.getByRole('button', { name: 'Nicht mehr folgen' })).toBeVisible();

    // ── A fan: nothing followed yet ──────────────────────────────────────
    const fanPerson = await newPerson(browser, 'forum-follow-fan', viewport);
    const fan = await personOn(fanPerson.page);
    await makeFan(fan.userId, creator.creatorId, scene.fan.id);
    await fan.page.goto(`${pageOrigin(creator.address)}/forum`);
    const followed = fan.page.locator('[data-forum-list="followed"]');
    const saved = fan.page.locator('[data-forum-list="saved"]');
    await followed.click();
    await expect(followed).toHaveAttribute('aria-pressed', 'true');
    await expect(fan.page.locator('[data-forum-empty]')).toContainText(
      'Du folgst noch keinem Thema.',
    );
    await expect(fan.page.getByRole('radio', { name: 'Beliebt' })).toHaveCount(0);
    await expectNoBlockingFindings(fan.page);

    // Saves it, then answers: answering follows it.
    await fan.page.getByRole('button', { name: 'Alle Themen' }).click();
    await topicCard(fan.page, 'Willkommen im Forum')
      .getByRole('link', { name: 'Willkommen im Forum' })
      .click();
    const fanWelcome = fan.page.locator('[data-topic-view="Willkommen im Forum"]');
    await fanWelcome.getByRole('button', { name: 'Speichern', exact: true }).click();
    await expect(
      fan.page.getByRole('status').filter({ hasText: 'Unter «Gespeichert» abgelegt.' }),
    ).toHaveCount(1);
    await expect(fanWelcome.getByRole('button', { name: 'Nicht mehr speichern' })).toBeVisible();
    await expect(fanWelcome.getByRole('button', { name: 'Folgen', exact: true })).toBeVisible();
    await fanWelcome.getByLabel('Antwort schreiben').fill('Hallo zusammen!');
    await fanWelcome.getByRole('button', { name: 'Antwort senden' }).click();
    const naming = fan.page.getByRole('dialog', { name: 'Wähl deinen Anzeigenamen' });
    await naming.getByLabel('Anzeigename').fill('Lea');
    await naming.getByRole('button', { name: 'Namen speichern und senden' }).click();
    await expect(
      fanWelcome.locator('article[data-reply]', { hasText: 'Hallo zusammen' }),
    ).toBeVisible();
    await expect(fanWelcome.getByRole('button', { name: 'Nicht mehr folgen' })).toBeVisible();
    await expectNoBlockingFindings(fan.page);
    await fan.page.getByRole('button', { name: 'Zurück zu den Themen' }).click();
    await saved.click();
    await expect(topicCard(fan.page, 'Willkommen im Forum')).toBeVisible();
    await followed.click();
    const card = topicCard(fan.page, 'Willkommen im Forum');
    await expect(card).toBeVisible();
    // Their own answer is not new to them.
    await expect(card.locator('[data-forum-new]')).toHaveCount(0);

    // ── The team answers: new for the fan ────────────────────────────────
    await welcome.getByLabel('Antwort schreiben').fill('Schön, dass du da bist.');
    await welcome.getByRole('button', { name: 'Antwort senden' }).click();
    await expect(welcome.locator('article[data-reply]', { hasText: 'Schön, dass' })).toBeVisible();
    await fan.page.reload();
    await followed.click();
    await expect(card.locator('[data-forum-new]')).toHaveText('1 neue Antwort');
    await expectNoBlockingFindings(fan.page);
    await card.getByRole('link', { name: 'Willkommen im Forum' }).click();
    await expect(
      fanWelcome.locator('article[data-reply]', { hasText: 'Schön, dass' }),
    ).toBeVisible();
    await fan.page.getByRole('button', { name: 'Zurück zu den Themen' }).click();
    await expect(card.locator('[data-forum-new]')).toHaveCount(0);
    // Read stays read.
    await fan.page.reload();
    await followed.click();
    await expect(card).toBeVisible();
    await expect(card.locator('[data-forum-new]')).toHaveCount(0);

    // ── «Nicht mehr folgen» and «Nicht mehr speichern» ───────────────────
    await card.getByRole('link', { name: 'Willkommen im Forum' }).click();
    await fanWelcome.getByRole('button', { name: 'Nicht mehr folgen' }).click();
    await expect(
      fan.page.getByRole('status').filter({ hasText: 'Du folgst diesem Thema nicht mehr.' }),
    ).toHaveCount(1);
    await fanWelcome.getByRole('button', { name: 'Nicht mehr speichern' }).click();
    await expect(fanWelcome.getByRole('button', { name: 'Speichern', exact: true })).toBeVisible();
    await fan.page.getByRole('button', { name: 'Zurück zu den Themen' }).click();
    await expect(card).toHaveCount(0);
    await fan.page.reload();
    await saved.click();
    await expect(fan.page.locator('[data-forum-empty]')).toContainText('Noch nichts gespeichert.');
    await followed.click();
    await expect(fan.page.locator('[data-forum-empty]')).toContainText(
      'Du folgst noch keinem Thema.',
    );
    await fan.page.context().close();
  });

  test('fans search the forum, only where they may read (Teil 6c-2, F-96)', async ({
    page,
    browser,
  }) => {
    test.slow();
    const viewport = page.viewportSize();
    const scene = await membershipScene(page, 'forum-search');
    const { creator } = scene;
    const team = headersOf(creator);
    const on = await page.request.put(`/v1/creators/${creator.creatorId}/areas/forum`, {
      headers: team,
      data: { on: true },
    });
    expect(on.status(), 'forum on').toBe(200);
    const open = { audience: 'public', tierIds: [] };
    const followers = { audience: 'followers', tierIds: [] };
    const backstage = { audience: 'tiers', tierIds: [scene.backstage.id] };
    const areaIds: Record<string, string> = {};
    for (const area of [
      { name: 'Allgemein', access: { read: open, start: followers, reply: followers } },
      { name: 'Backstage', access: { read: backstage, start: backstage, reply: backstage } },
    ]) {
      const made = await page.request.post(`/v1/creators/${creator.creatorId}/studio/forums`, {
        headers: team,
        data: { ...area, description: '' },
      });
      expect(made.status(), `POST forum ${area.name}`).toBe(201);
      areaIds[area.name] = ((await made.json()) as { id: string }).id;
    }
    const startTopic = async (forumId: string | undefined, title: string, body: string) => {
      const made = await page.request.post(`/v1/creators/${creator.creatorId}/forum/topics`, {
        headers: team,
        data: { forumId, kind: 'text', title, body },
      });
      expect(made.status(), `POST topic ${title}`).toBe(201);
      return ((await made.json()) as { id: string }).id;
    };
    await startTopic(areaIds.Allgemein, 'Welches Licht?', 'Ich habe nur ein Fenster.');
    const camera = await startTopic(areaIds.Allgemein, 'Kamera fürs Streamen', 'Spiegellos?');
    const answered = await page.request.post(
      `/v1/creators/${creator.creatorId}/forum/topics/${camera}/replies`,
      { headers: team, data: { body: 'Am Abend hilft ein Ringlicht.' } },
    );
    expect(answered.status(), 'answer').toBe(201);
    await startTopic(areaIds.Backstage, 'Licht im Backstage', 'Nur für Backstage.');

    // ── A member of «Fan», not of «Backstage» ────────────────────────────
    const fanPerson = await newPerson(browser, 'forum-search-fan', viewport);
    const fan = await personOn(fanPerson.page);
    await makeFan(fan.userId, creator.creatorId, scene.fan.id);
    await fan.page.goto(`${pageOrigin(creator.address)}/forum`);
    const cards = fan.page.locator('article[data-topic]');
    await expect(cards).toHaveCount(3);
    const field = fan.page.getByRole('searchbox', { name: 'Forum durchsuchen' });
    await field.fill('licht');
    await field.press('Enter');
    // The locked area's title is in the list, but the search finds nothing there.
    await expect(cards).toHaveCount(1);
    await expect(topicCard(fan.page, 'Welches Licht?')).toBeVisible();
    await expect(fan.page.getByRole('status').filter({ hasText: '1 Thema gefunden.' })).toHaveCount(
      1,
    );
    await expectNoBlockingFindings(fan.page);
    // Found by an answer.
    await field.fill('Ringlicht');
    await fan.page
      .locator('[data-forum-search]')
      .getByRole('button', { name: 'Suchen', exact: true })
      .click();
    await expect(cards).toHaveCount(1);
    await expect(topicCard(fan.page, 'Kamera fürs Streamen')).toBeVisible();

    // In «Backstage»: nothing to find.
    await area(fan.page, 'Backstage').click();
    const inArea = fan.page.getByRole('searchbox', { name: '«Backstage» durchsuchen' });
    await inArea.fill('licht');
    await inArea.press('Enter');
    await expect(fan.page.locator('[data-forum-empty]')).toHaveText(
      'Keine Themen mit «licht» in «Backstage». Versuch es mit anderen Wörtern oder in «Alle Themen».',
    );
    await expect(cards).toHaveCount(0);
    await expectNoBlockingFindings(fan.page);
    await fan.page.getByRole('button', { name: 'Suche löschen' }).click();
    await expect(inArea).toBeFocused();
    await expect(topicCard(fan.page, 'Licht im Backstage')).toHaveAttribute('data-locked', 'true');

    // In all areas again, with no words: everything.
    await fan.page.getByRole('button', { name: 'Alle Themen' }).click();
    await expect(cards).toHaveCount(3);
    await fan.page.context().close();
  });

  test('fans mention members and the team with «@» (Teil 6c-3, F-96)', async ({
    page,
    browser,
  }) => {
    test.slow();
    const viewport = page.viewportSize();
    const scene = await membershipScene(page, 'forum-mention');
    const { creator } = scene;
    const team = headersOf(creator);
    const on = await page.request.put(`/v1/creators/${creator.creatorId}/areas/forum`, {
      headers: team,
      data: { on: true },
    });
    expect(on.status(), 'forum on').toBe(200);
    const open = { audience: 'public', tierIds: [] };
    const followers = { audience: 'followers', tierIds: [] };
    const made = await page.request.post(`/v1/creators/${creator.creatorId}/studio/forums`, {
      headers: team,
      data: {
        name: 'Allgemein',
        description: '',
        access: { read: open, start: followers, reply: followers },
      },
    });
    expect(made.status(), 'POST forum').toBe(201);
    const forumId = ((await made.json()) as { id: string }).id;
    const topic = await page.request.post(`/v1/creators/${creator.creatorId}/forum/topics`, {
      headers: team,
      data: { forumId, kind: 'text', title: 'Wer malt mit?', body: 'Zeigt eure Skizzen.' },
    });
    expect(topic.status(), 'POST topic').toBe(201);

    // Two fans with names: Anna, whom Ben mentions.
    const named = async (label: string, displayName: string) => {
      const person = await newPerson(browser, label, viewport);
      const fan = await personOn(person.page);
      await makeFan(fan.userId, creator.creatorId, scene.fan.id);
      const profile = await fan.page.request.put('/v1/me/profile', {
        headers: { 'x-csrf-token': fan.csrfToken, origin: WEB_ORIGIN },
        data: { displayName },
      });
      expect(profile.status(), `name ${displayName}`).toBe(200);
      return fan;
    };
    const anna = await named('forum-mention-anna', 'Anna Muster');
    const ben = await named('forum-mention-ben', 'Ben Keller');

    // ── Ben answers and mentions Anna and the team ──────────────────────
    await ben.page.goto(`${pageOrigin(creator.address)}/forum`);
    await topicCard(ben.page, 'Wer malt mit?').getByRole('link', { name: 'Wer malt mit?' }).click();
    const view = ben.page.locator('[data-topic-view="Wer malt mit?"]');
    const field = view.getByLabel('Antwort schreiben');
    await field.click();
    await field.pressSequentially('Hallo @An');
    const list = ben.page.getByRole('listbox', { name: 'Personen zum Erwähnen' });
    await expect(list.getByRole('option')).toHaveText(['Anna Muster']);
    await expect(field).toHaveAttribute('aria-activedescendant', /.+/);
    await expectNoBlockingFindings(ben.page);
    // Typing on at once goes right after the name, not to the end.
    await field.press('Enter');
    await field.pressSequentially('und');
    await expect(list).toBeHidden();
    await expect(field).toHaveValue('Hallo @Anna Muster und');
    await field.pressSequentially(` @${creator.name.slice(0, 3)}`);
    const teamOption = list.getByRole('option', { name: new RegExp(creator.name) });
    await expect(teamOption).toContainText('Team');
    await teamOption.click();
    await expect(field).toHaveValue(`Hallo @Anna Muster und @${creator.name} `);
    await field.pressSequentially('schaut mal.');
    // Someone not there: nobody found, and Escape closes the list.
    await field.pressSequentially(' @Zora');
    await expect(ben.page.locator('[data-forum-mentions]')).toHaveText(
      'Niemand mit diesem Namen gefunden.',
    );
    await field.press('Escape');
    await expect(ben.page.locator('[data-forum-mentions]')).toHaveCount(0);
    await field.fill(`Hallo @Anna Muster und @${creator.name} schaut mal.`);
    await view.getByRole('button', { name: 'Antwort senden' }).click();
    const sent = view.locator('article[data-reply]', { hasText: 'schaut mal' });
    await expect(sent).toBeVisible();
    await expect(sent.locator('strong')).toHaveText(['@Anna Muster', `@${creator.name}`]);
    await expectNoBlockingFindings(ben.page);

    // ── Anna sees the mention, and starts a topic that mentions Ben ─────
    await anna.page.goto(`${pageOrigin(creator.address)}/forum`);
    await topicCard(anna.page, 'Wer malt mit?')
      .getByRole('link', { name: 'Wer malt mit?' })
      .click();
    const annaView = anna.page.locator('[data-topic-view="Wer malt mit?"]');
    await expect(
      annaView.locator('article[data-reply]', { hasText: 'schaut mal' }).locator('strong'),
    ).toHaveText(['@Anna Muster', `@${creator.name}`]);
    await anna.page.getByRole('button', { name: 'Zurück zu den Themen' }).click();
    await anna.page.getByRole('button', { name: 'Thema erstellen' }).click();
    const composer = anna.page.getByRole('dialog', { name: 'Thema erstellen' });
    await composer.getByLabel('Titel').fill('Skizzen von heute');
    const text = composer.getByRole('textbox', { name: 'Text', exact: true });
    await text.click();
    await text.pressSequentially('Danke @kel');
    await composer.getByRole('option', { name: 'Ben Keller' }).click();
    await expect(text).toHaveValue('Danke @Ben Keller ');
    await expectNoBlockingFindings(anna.page);
    await composer.getByRole('button', { name: 'Thema veröffentlichen' }).click();
    await expect(composer).toBeHidden();
    const started = anna.page.locator('[data-topic-view="Skizzen von heute"]');
    await expect(started.locator('strong', { hasText: '@Ben Keller' })).toBeVisible();
    await anna.page.context().close();
    await ben.page.context().close();
  });
});
