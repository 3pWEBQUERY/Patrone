import { expect, test } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { makeFan } from './support/fans';
import { hydrated } from './support/hydration';
import { personOn } from './support/inbox';
import { mailText } from './support/mail';
import { membershipScene } from './support/memberships';
import { newPerson } from './support/staff';

// The forum's e-mails (F-96 point 2, Teil 6c-4b): a mention comes on its
// own, new answers in a followed topic once until the topic is opened
// again; both can be ended per page, from the e-mail or in the account.

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const MAIL_UI = `http://127.0.0.1:${process.env.MAIL_UI_PORT ?? '8025'}`;
const headersOf = (person: { csrfToken: string }) => ({
  'x-csrf-token': person.csrfToken,
  origin: WEB_ORIGIN,
});

/** How many e-mails to `address` have `subject` in their subject. */
async function mailsTo(address: string, subject: string): Promise<number> {
  const query = new URLSearchParams({ query: `to:"${address}" subject:"${subject}"` });
  const list = (await (await fetch(`${MAIL_UI}/api/v1/search?${query}`)).json()) as {
    messages: unknown[];
  };
  return list.messages.length;
}

test.describe('Forum-E-Mails (F-96)', () => {
  test('a mention and new answers by e-mail, ended from the e-mail and in the account', async ({
    page,
    browser,
  }) => {
    test.slow();
    const viewport = page.viewportSize();
    const scene = await membershipScene(page, 'forum-mail');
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
      return { ...fan, email: person.email };
    };
    const anna = await named('mail-anna', 'Anna Muster');
    const ben = await named('mail-ben', 'Ben Keller');

    // ── Anna starts a topic and so follows it ───────────────────────────
    const title = 'Wer malt mit?';
    const started = await anna.page.request.post(`/v1/creators/${creator.creatorId}/forum/topics`, {
      headers: headersOf(anna),
      data: { forumId, kind: 'text', title, body: 'Zeigt eure Skizzen.' },
    });
    expect(started.status(), 'POST topic').toBe(201);
    const topicId = ((await started.json()) as { id: string }).id;
    const found = await ben.page.request.get(
      `/v1/creators/${creator.creatorId}/forum/mentions?q=Anna&topic=${topicId}`,
    );
    const { people } = (await found.json()) as { people: { handle: string; name: string }[] };
    const annaHandle = people.find((one) => one.name === 'Anna Muster')?.handle;
    if (annaHandle === undefined) throw new Error('Anna is not there to mention');
    const answerAs = async (body: string, mentions: string[] = []) => {
      const answered = await ben.page.request.post(
        `/v1/creators/${creator.creatorId}/forum/topics/${topicId}/replies`,
        { headers: headersOf(ben), data: { body, mentions } },
      );
      expect(answered.status(), 'POST reply').toBe(201);
    };

    // ── Ben names her: the e-mail of the mention, and none about answers ─
    await answerAs('Hallo @Anna Muster, hier ist meine Skizze.', [annaHandle]);
    const mention = await mailText(anna.email, `Ben Keller hat dich in «${title}» erwähnt`);
    expect(mention).toContain(`Ben Keller hat dich im Forum von ${creator.name}`);
    expect(mention).toContain(`/forum#thema-${topicId}`);
    // Only the title goes by e-mail, never what was written.
    expect(mention).not.toContain('Skizze.');

    // ── Ben answers twice more: one e-mail about new answers ────────────
    await answerAs('Noch eine.');
    const replies = await mailText(anna.email, `Neue Antworten in «${title}»`);
    expect(replies).toContain(
      'Bis du das Thema wieder öffnest, bekommst du dazu keine weitere E-Mail.',
    );
    await answerAs('Und eine dritte.');
    // A fourth names her again: once its e-mail is there, the third's job ran too.
    await answerAs('@Anna Muster, schau mal.', [annaHandle]);
    await expect
      .poll(() => mailsTo(anna.email, `Ben Keller hat dich in «${title}» erwähnt`), {
        timeout: 20_000,
      })
      .toBe(2);
    expect(await mailsTo(anna.email, `Neue Antworten in «${title}»`)).toBe(1);

    // ── The link of the e-mail ends the e-mails about answers of this page
    const unsubscribe = /https?:\/\/\S+\/v1\/notifications\/unsubscribe\?t=\S+/.exec(replies)?.[0];
    if (unsubscribe === undefined) throw new Error('no unsubscribe link in the e-mail');
    await anna.page.goto(unsubscribe);
    await expect(anna.page).toHaveURL(/\/abmelden#token=/);
    const heading = anna.page.getByRole('heading', { level: 1 });
    await expect(heading).toHaveText(`Keine E-Mails mehr von ${creator.name}?`);
    await expect(
      anna.page.getByText(/in Themen, denen du folgst, neue Antworten gibt/),
    ).toBeVisible();
    await expectNoBlockingFindings(anna.page);
    const stop = anna.page.getByRole('button', { name: 'E-Mails abbestellen' });
    await hydrated(stop);
    await stop.click();
    await expect(
      anna.page.getByText(`E-Mails zu Antworten im Forum von ${creator.name} abbestellt.`),
    ).toBeVisible();
    await expect(heading).toHaveText(`Keine E-Mails von ${creator.name}.`);
    await expectNoBlockingFindings(anna.page);

    // ── In the account: the forum's two switches of this page ───────────
    await anna.page.getByRole('link', { name: 'Alle E-Mails verwalten' }).click();
    await expect(anna.page).toHaveURL(/\/konto\/benachrichtigungen$/);
    const forum = anna.page.getByRole('region', { name: 'Forum' });
    const replySwitch = forum.getByRole('switch', {
      name: `Antworten im Forum von ${creator.name}`,
    });
    const mentionSwitch = forum.getByRole('switch', {
      name: `Erwähnungen im Forum von ${creator.name}`,
    });
    await expect(replySwitch).not.toBeChecked();
    await expect(mentionSwitch).toBeChecked();
    await expectNoBlockingFindings(anna.page);
    await hydrated(mentionSwitch);
    await mentionSwitch.uncheck();
    await expect(
      anna.page.getByText(`Keine E-Mails mehr zu Erwähnungen im Forum von ${creator.name}.`),
    ).toBeVisible();
    await expect(mentionSwitch).not.toBeChecked();
    await expectNoBlockingFindings(anna.page);

    await anna.page.context().close();
    await ben.page.context().close();
  });
});
