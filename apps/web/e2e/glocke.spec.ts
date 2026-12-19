import { expect, test, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { pageOrigin, type Creator } from './support/creator';
import { makeFan } from './support/fans';
import { answer, conversationIdOf, inboxScene, payForMessage, personOn } from './support/inbox';
import { membershipScene } from './support/memberships';
import { newPerson } from './support/staff';

// The bell (F-96 point 2, F-97; Teil 6c-4a): answers in followed topics,
// mentions, every new post, broadcasts and answers in the inbox, in the
// heads of the page, the home page, the account and «Mein Bereich».

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const headersOf = (person: { csrfToken: string }) => ({
  'x-csrf-token': person.csrfToken,
  origin: WEB_ORIGIN,
});

function bellButton(page: Page) {
  return page.getByRole('button', { name: /^Mitteilungen/ });
}

function bellPanel(page: Page) {
  return page.getByRole('region', { name: 'Mitteilungen' });
}

/** Asks the bell's API until a row of this kind is there: the worker rings posts. */
async function waitForRow(page: Page, kind: string): Promise<void> {
  await expect
    .poll(
      async () => {
        const answer = await page.request.get('/v1/me/bell');
        const view = (await answer.json()) as { items: { kind: string }[] };
        return view.items.some((item) => item.kind === kind);
      },
      { timeout: 30_000, message: `a ${kind} on the bell` },
    )
    .toBe(true);
}

async function postFor(page: Page, creator: Creator, title: string): Promise<string> {
  const written = await page.request.post(`/v1/creators/${creator.creatorId}/posts`, {
    headers: headersOf(creator),
    data: {
      kind: 'text',
      title,
      body: { free: 'Ein kurzer Anfang.', locked: 'Der Rest für Mitglieder.' },
      media: [],
      pollOptions: [],
      linkUrl: null,
      access: { audience: 'members', tierIds: [], single: false, later: null },
      priceKind: 'fixed',
      prices: [],
      status: 'published',
      publishAt: null,
      visibility: 'glass',
      glass: null,
      tags: [],
      collectionIds: [],
      email: false,
    },
  });
  expect(written.status(), 'POST post').toBe(201);
  return ((await written.json()) as { id: string }).id;
}

test.describe('Glocke (F-96, F-97)', () => {
  test('answers, mentions and new posts ring; opening and marking read them', async ({
    page,
    browser,
  }) => {
    test.slow();
    const viewport = page.viewportSize();
    const scene = await membershipScene(page, 'bell');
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

    const named = async (label: string, displayName: string) => {
      const person = await newPerson(browser, label, viewport);
      const fan = await personOn(person.page);
      await makeFan(fan.userId, creator.creatorId, scene.fan.id);
      const profile = await fan.page.request.put('/v1/me/profile', {
        headers: headersOf(fan),
        data: { displayName },
      });
      expect(profile.status(), `name ${displayName}`).toBe(200);
      return fan;
    };
    const anna = await named('bell-anna', 'Anna Muster');
    const ben = await named('bell-ben', 'Ben Keller');

    // ── Ben has nothing yet: the empty bell on the home page ─────────────
    await ben.page.goto('/');
    await expect(bellButton(ben.page)).toHaveAccessibleName('Mitteilungen');
    await bellButton(ben.page).click();
    await expect(bellButton(ben.page)).toHaveAttribute('aria-expanded', 'true');
    await expect(bellPanel(ben.page).getByText('Noch nichts Neues.')).toBeVisible();
    await expectNoBlockingFindings(ben.page);
    await ben.page.keyboard.press('Escape');
    await expect(bellPanel(ben.page)).toBeHidden();
    await expect(bellButton(ben.page)).toBeFocused();

    // ── Anna starts a topic and so follows it; Ben answers and names her and the team
    const started = await anna.page.request.post(`/v1/creators/${creator.creatorId}/forum/topics`, {
      headers: headersOf(anna),
      data: { forumId, kind: 'text', title: 'Wer malt mit?', body: 'Zeigt eure Skizzen.' },
    });
    expect(started.status(), 'POST topic').toBe(201);
    const topicId = ((await started.json()) as { id: string }).id;
    const handleOf = async (q: string) => {
      const found = await ben.page.request.get(
        `/v1/creators/${creator.creatorId}/forum/mentions?q=${encodeURIComponent(q)}&topic=${topicId}`,
      );
      expect(found.status(), `mentions ${q}`).toBe(200);
      const { people } = (await found.json()) as { people: { handle: string; name: string }[] };
      const person = people.find((one) => one.name.startsWith(q));
      if (person === undefined) throw new Error(`nobody named ${q} to mention`);
      return person;
    };
    const annaHandle = await handleOf('Anna');
    const teamHandle = await handleOf(creator.name.slice(0, 4));
    const answered = await ben.page.request.post(
      `/v1/creators/${creator.creatorId}/forum/topics/${topicId}/replies`,
      {
        headers: headersOf(ben),
        data: {
          body: `Hallo @Anna Muster und @${creator.name}, hier ist meine.`,
          mentions: [annaHandle.handle, teamHandle.handle],
        },
      },
    );
    expect(answered.status(), 'POST reply').toBe(201);

    // ── A new post for members rings too (F-97) ─────────────────────────
    await postFor(page, creator, 'Neue Skizzen im Studio');
    await waitForRow(anna.page, 'new_post');

    // ── Anna in her account: three rows, newest first ────────────────────
    await anna.page.goto('/konto/mitgliedschaften');
    await expect(bellButton(anna.page)).toHaveAccessibleName('Mitteilungen, 3 neu');
    await bellButton(anna.page).click();
    const panel = bellPanel(anna.page);
    await expect(panel.getByRole('heading', { name: 'Mitteilungen' })).toBeVisible();
    const rows = panel.getByRole('listitem');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('Neuer Beitrag: «Neue Skizzen im Studio»');
    await expect(panel).toContainText('Ben Keller hat dich in «Wer malt mit?» erwähnt');
    await expect(panel).toContainText('Eine neue Antwort in «Wer malt mit?»');
    await expect(rows.filter({ hasText: 'Neu' })).toHaveCount(3);
    await expectNoBlockingFindings(anna.page);

    // A click outside closes the list.
    const size = anna.page.viewportSize() ?? { width: 390, height: 800 };
    await anna.page.mouse.click(size.width / 2, size.height - 8);
    await expect(panel).toBeHidden();

    // The mention leads to the topic on the page; opening it reads both of its rows.
    await bellButton(anna.page).click();
    await panel.getByRole('link', { name: /hat dich in «Wer malt mit\?» erwähnt/ }).click();
    await expect(anna.page).toHaveURL(new RegExp(`/forum#thema-${topicId}$`));
    await expect(anna.page.locator('[data-topic-view="Wer malt mit?"]')).toBeVisible();
    await expect
      .poll(async () => {
        const answer = await anna.page.request.get('/v1/me/bell');
        return ((await answer.json()) as { unread: number }).unread;
      })
      .toBe(1);
    await anna.page.reload();
    await expect(bellButton(anna.page)).toHaveAccessibleName('Mitteilungen, 1 neu');
    await bellButton(anna.page).click();
    await expect(bellPanel(anna.page).locator('li[data-read="false"]')).toContainText(
      'Neue Skizzen im Studio',
    );
    await expectNoBlockingFindings(anna.page);
    await bellPanel(anna.page).getByRole('button', { name: 'Alle als gelesen markieren' }).click();
    await expect(bellButton(anna.page)).toHaveAccessibleName('Mitteilungen');
    await expect(bellPanel(anna.page).locator('li[data-read="false"]')).toHaveCount(0);
    await expect(
      bellPanel(anna.page).getByRole('button', { name: 'Alle als gelesen markieren' }),
    ).toHaveCount(0);

    // ── The team: one row under the page's name, none for its own post ───
    await page.goto('/mein-bereich');
    await expect(bellButton(page)).toHaveAccessibleName('Mitteilungen, 1 neu');
    await bellButton(page).click();
    const teamPanel = bellPanel(page);
    await expect(teamPanel.getByRole('listitem')).toHaveCount(1);
    await expect(teamPanel).toContainText(
      `Ben Keller hat ${creator.name} in «Wer malt mit?» erwähnt`,
    );
    await expectNoBlockingFindings(page);

    await anna.page.context().close();
    await ben.page.context().close();
  });

  test('a broadcast and an answer in the inbox ring the fan', async ({ page, browser }) => {
    test.slow();
    const { creator, tierId } = await inboxScene(page, 'bell-inbox');
    const person = await newPerson(browser, 'bell-inbox-fan', page.viewportSize());
    const fan = await personOn(person.page);
    await makeFan(fan.userId, creator.creatorId, tierId);

    // The page sends a broadcast to its members.
    const sent = await page.request.post(`/v1/creators/${creator.creatorId}/broadcasts`, {
      headers: headersOf(creator),
      data: { text: 'Am Freitag spielen wir live.', audience: { group: 'members' } },
    });
    expect(sent.status(), 'POST broadcast').toBe(201);
    await waitForRow(fan.page, 'broadcast');

    // On the page: the row leads to «Von {Seite}» in the inbox, which reads it.
    await fan.page.goto(`${pageOrigin(creator.address)}/`);
    await expect(bellButton(fan.page)).toHaveAccessibleName('Mitteilungen, 1 neu');
    await bellButton(fan.page).click();
    let panel = bellPanel(fan.page);
    await expect(panel).toContainText(`${creator.name} hat dir eine Nachricht geschickt`);
    await expectNoBlockingFindings(fan.page);
    await panel.getByRole('link', { name: /hat dir eine Nachricht geschickt/ }).click();
    await expect(fan.page).toHaveURL(/\/konto\/postfach\?von=/);
    await expect(fan.page.getByRole('list', { name: `Von ${creator.name}` })).toContainText(
      'Am Freitag spielen wir live.',
    );
    await expect(bellButton(fan.page)).toHaveAccessibleName('Mitteilungen');

    // The fan pays for a message, the team answers: the bell says so until the fan reads it.
    await payForMessage(fan, creator, 'Spielt ihr auch das alte Lied?');
    await answer(page, creator, await conversationIdOf(creator, fan.userId), 'Ja, als Zugabe.');
    await fan.page.goto('/konto/sicherheit');
    await expect(bellButton(fan.page)).toHaveAccessibleName('Mitteilungen, 1 neu');
    await bellButton(fan.page).click();
    panel = bellPanel(fan.page);
    await expect(panel.locator('li[data-read="false"]')).toHaveText(
      new RegExp(`${creator.name} hat dir im Postfach geantwortet`),
    );
    await expectNoBlockingFindings(fan.page);
    await panel.getByRole('link', { name: /hat dir im Postfach geantwortet/ }).click();
    await expect(fan.page).toHaveURL(/\/konto\/postfach\?seite=/);
    await expect(fan.page.getByText('Ja, als Zugabe.').filter({ visible: true })).toBeVisible();
    await expect
      .poll(async () => {
        const view = await fan.page.request.get('/v1/me/bell');
        return ((await view.json()) as { unread: number }).unread;
      })
      .toBe(0);

    await fan.page.context().close();
  });
});
