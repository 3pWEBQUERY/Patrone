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

test.describe('Forum (F-94, Teil 6a)', () => {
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
});
