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
});
