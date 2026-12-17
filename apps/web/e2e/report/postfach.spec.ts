import { expect, test, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from '../support/axe';
import { pageOrigin } from '../support/creator';
import { hydrated } from '../support/hydration';
import {
  answer,
  conversationIdOf,
  inboxScene,
  orderOfMessage,
  passDeadline,
  payForMessage,
  personOn,
  setWriters,
  sweepInbox,
  writeFree,
} from '../support/inbox';
import { joinOnPage } from '../support/memberships';
import { pollGet } from '../support/poll';
import { paidOrder, untilRefunds } from '../support/reversals';
import { makeStaff, newPerson } from '../support/staff';
// Not a React hook: the alias keeps the hooks rule off this file.
import { PAY_WITH, useStripeStandIn as serveStripeJs } from '../support/stripe-js';
import { photoFolder, prototype, serveFontsLocally } from './prototypes';

/**
 * Photos for docs/berichte/24-postfach.md at 390 and 1440 px: the
 * prototype's studio «Community» with its sample questions on the left, Aera
 * with real messages on the right (two paid questions, one answered, and a
 * free message of a member). The prototype shows every question with its
 * form; Aera lists the conversations and opens one at a time (F-73). On the
 * page, «Nachricht schreiben» has no flow in the prototype (F-06): Aera's
 * dialogs stand alone. Run with `pnpm --filter @aera/web report:photos postfach`.
 */

const out = photoFolder('24-postfach');
const HIDE_TOASTS_AERA = '[class*="Toast-module__"]{visibility:hidden !important}';
const HIDE_TOASTS_TEMPLATE = '#toast{visibility:hidden !important}';

const widthOf = (info: { project: { use: { viewport?: { width: number } | null } } }) =>
  info.project.use.viewport?.width ?? 0;

async function shot(page: Page, fullPage = true): Promise<Buffer> {
  await page.evaluate(() => document.fonts.ready);
  return page.screenshot({ type: 'png', fullPage, caret: 'initial' });
}

/** One picture with the prototype on the left and Aera on the right. */
async function pair(page: Page, name: string, width: number, template: Buffer, aera: Buffer) {
  const sheet = await page.context().newPage();
  await sheet.setViewportSize({ width: width * 2 + 24, height: 400 });
  const image = (data: Buffer) =>
    `<img src="data:image/png;base64,${data.toString('base64')}" style="width:${width}px" alt="">`;
  await sheet.setContent(
    `<body style="margin:0;display:flex;gap:24px;align-items:flex-start;background:#fff">${image(template)}${image(aera)}</body>`,
  );
  await sheet.waitForFunction(() => [...document.images].every((one) => one.complete));
  await sheet.screenshot({
    path: `${out}${name}-${width}-vorlage-aera.jpg`,
    type: 'jpeg',
    quality: 82,
    fullPage: true,
  });
  await sheet.close();
}

/** A dialog's backdrop only covers the window, so dialogs are taken without `fullPage`. */
async function alone(page: Page, name: string, width: number, fullPage = true) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: `${out}${name}-${width}-aera.jpg`,
    type: 'jpeg',
    quality: 82,
    fullPage,
    caret: 'initial',
  });
}

/** The prototype's page as fans see it, with the inbox on: «Nachricht schreiben» below the name. */
async function openPrototypeFan(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await serveFontsLocally(page);
  await page.goto(prototype('Aera Mein Bereich'));
  await page.addStyleTag({ content: HIDE_TOASTS_TEMPLATE });
  await page.evaluate('page.inbox = true');
  await page.locator('input[name=mode][value=fan]').check({ force: true });
  await page.waitForTimeout(300);
}

/** The prototype's studio «Community» with the inbox on and its sample questions. */
async function openPrototype(page: Page, answered: boolean) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await serveFontsLocally(page);
  await page.goto(prototype('Aera Mein Bereich'));
  await page.addStyleTag({ content: HIDE_TOASTS_TEMPLATE });
  await page.locator('input[name=mode][value=studio]').check({ force: true });
  await page.waitForTimeout(300);
  // The prototype keeps its state in a global `page`; the inbox is an area of it.
  await page.evaluate(
    `page.inbox = true; ${answered ? "page.replies.q1 = 'Danke dir! Mein Lieblingslied ist das erste auf dem Album.';" : ''}`,
  );
  await page.evaluate((tab) => {
    (window as unknown as { openTab(id: string): void }).openTab(tab);
  }, 'settings');
  await page.locator('[data-demo-switch]').check({ force: true });
  await page.waitForTimeout(300);
  await page.evaluate((tab) => {
    (window as unknown as { openTab(id: string): void }).openTab(tab);
  }, 'community');
  await page.waitForTimeout(300);
}

test('the studio «Community» with the inbox', async ({ page, browser }, info) => {
  test.slow();
  const width = widthOf(info);
  const viewport = { width, height: width === 390 ? 844 : 900 };

  const { creator } = await inboxScene(page, `postfach-foto-${width}`);
  const asking = await personOn((await newPerson(browser, `frage-${width}`, viewport)).page);
  const thanking = await personOn((await newPerson(browser, `dank-${width}`, viewport)).page);
  const member = await personOn((await newPerson(browser, `mitglied-${width}`, viewport)).page);

  await payForMessage(thanking, creator, 'Spielst du im Sommer auch in Bern?');
  await answer(
    page,
    creator,
    await conversationIdOf(creator, thanking.userId),
    'Ja, am 14. Juli im Bierhübeli. Ich freue mich!',
  );
  await payForMessage(asking, creator, 'Welche Gitarre spielst du auf dem neuen Album?');
  await setWriters(page, creator, 'members_free');
  await serveStripeJs(member.page);
  await joinOnPage(member.page, { creator }, { name: 'Fan' }, 'card');
  await writeFree(member, creator, 'Danke für das Konzert gestern, es war wunderschön.');

  const templateTab = await page.context().newPage();
  await openPrototype(templateTab, false);
  const templateList = await shot(templateTab);

  await page.emulateMedia({ reducedMotion: 'reduce' });

  // «Start» lists the open paid message as a task (template: todo with «Noch N Std.»).
  await page.goto('/studio');
  const task = page.locator('[data-inbox-task]');
  await expect(task).toContainText('1 bezahlte Nachricht beantworten');
  await expect(task).toContainText('Noch 72 Std.');
  await expectNoBlockingFindings(page);
  await alone(page, 'start', width);

  await page.goto('/studio/community');
  await page.addStyleTag({ content: HIDE_TOASTS_AERA });
  await expect(page.getByText('Welche Gitarre spielst du auf dem neuen Album?')).toBeVisible();
  await expect(page.getByText('Danke für das Konzert gestern, es war wunderschön.')).toBeVisible();
  await expectNoBlockingFindings(page);
  await pair(page, 'community', width, templateList, await shot(page));

  // One conversation open, with the form.
  await page.getByRole('button', { name: /Unterhaltung mit .*frage-/ }).click();
  await expect(page.getByRole('heading', { name: /frage-/ })).toBeFocused();
  await expectNoBlockingFindings(page);
  await alone(page, 'unterhaltung', width);

  // Answering, as the prototype's form does.
  await page.getByRole('button', { name: 'Antwort senden' }).click();
  await expect(page.getByText('Schreib zuerst eine Antwort.')).toBeVisible();
  await page
    .getByRole('textbox', { name: /Antwort an/ })
    .fill('Eine alte Gibson aus den Siebzigern.');
  await page.getByRole('button', { name: 'Antwort senden' }).click();
  await expect(page.getByText('Eine alte Gibson aus den Siebzigern.')).toBeVisible();
  await expect(
    page
      .locator('[data-author="fan"]')
      .filter({ hasText: 'Welche Gitarre spielst du auf dem neuen Album?' })
      .getByText('Beantwortet', { exact: true }),
  ).toBeVisible();
  await expectNoBlockingFindings(page);
  await openPrototype(templateTab, true);
  await pair(page, 'beantwortet', width, await shot(templateTab), await shot(page));
  await templateTab.close();
});

test('the fan writes from the page', async ({ page, browser }, info) => {
  test.slow();
  const width = widthOf(info);
  const viewport = { width, height: width === 390 ? 844 : 900 };
  const { creator } = await inboxScene(page, `postfach-fan-${width}`);
  const origin = `${pageOrigin(creator.address)}/`;

  // A guest is asked to sign in first: the answer has to reach them (F-73 point 1).
  const guestContext = await browser.newContext({ locale: 'de-CH', viewport });
  const guest = await guestContext.newPage();
  await guest.emulateMedia({ reducedMotion: 'reduce' });
  await guest.goto(origin);
  const guestCall = guest.getByRole('button', { name: 'Nachricht schreiben' });
  await hydrated(guestCall);
  await guestCall.click();
  const signIn = guest.getByRole('dialog', { name: 'Nachricht schreiben' });
  await expect(
    signIn.getByText(
      `Melde dich an, um ${creator.name} zu schreiben. So erreicht dich die Antwort.`,
    ),
  ).toBeVisible();
  await expect(signIn.getByRole('link', { name: 'Anmelden' })).toBeVisible();
  await expectNoBlockingFindings(guest);
  await alone(guest, 'gast', width, false);
  await guestContext.close();

  // A signed-in fan pays for the message; it reaches the page once paid.
  const fan = (await newPerson(browser, `schreibt-${width}`, viewport)).page;
  await fan.emulateMedia({ reducedMotion: 'reduce' });
  await serveStripeJs(fan.context());
  await fan.goto(origin);
  await fan.addStyleTag({ content: HIDE_TOASTS_AERA });
  const call = fan.getByRole('button', { name: 'Nachricht schreiben' });
  await hydrated(call);
  const templateTab = await page.context().newPage();
  await openPrototypeFan(templateTab);
  await pair(fan, 'seite', width, await shot(templateTab, false), await shot(fan, false));
  await templateTab.close();

  await call.click();
  const dialog = fan.getByRole('dialog', { name: 'Nachricht schreiben' });
  await expect(dialog.getByText(`An ${creator.name}`)).toBeVisible();
  await expect(dialog.getByText('Du bezahlst CHF 5.')).toBeVisible();
  await expect(
    dialog.getByText(
      `Antwortet ${creator.name} nicht innert 72 Std., bekommst du den vollen Betrag zurück.`,
    ),
  ).toBeVisible();
  const text = dialog.getByRole('textbox', { name: 'Deine Nachricht' });
  await expect(text).toBeFocused();
  await expectNoBlockingFindings(fan);
  await alone(fan, 'schreiben', width, false);
  const toPayment = dialog.getByRole('button', { name: 'Weiter zur Zahlung' });
  await toPayment.click();
  await expect(dialog.getByText('Schreib zuerst eine Nachricht.')).toBeVisible();
  await expect(text).toBeFocused();
  await text.fill('Spielst du im Herbst auch in Basel?');
  await toPayment.click();
  await dialog
    .getByRole('group', { name: 'Zahlung' })
    .getByRole('button', { name: PAY_WITH.card, exact: true })
    .click();
  const sent = fan.getByRole('dialog', { name: 'Nachricht gesendet' });
  await expect(
    sent.getByText(
      'Deine Nachricht ist bei der Seite. Ab jetzt läuft die Frist für die Antwort. Die Bestätigung mit dem Beleg kommt per E-Mail.',
    ),
  ).toBeVisible({ timeout: 20_000 });
  await expect(sent.getByRole('link', { name: 'Zum Postfach' })).toHaveAttribute(
    'href',
    new RegExp(`/konto/postfach\\?seite=${creator.creatorId}$`),
  );
  await expectNoBlockingFindings(fan);
  await alone(fan, 'gesendet', width, false);
  // The paid message is in the fan's conversation with the page.
  await expect
    .poll(async () => {
      const response = await pollGet(
        fan.request,
        `/v1/creators/${creator.creatorId}/inbox/conversation`,
      );
      if (response === null || !response.ok()) return null;
      const body = (await response.json()) as { messages: { body: string | null }[] };
      return body.messages.map((message) => message.body);
    })
    .toEqual(['Spielst du im Herbst auch in Basel?']);

  // A member writes free where members write free (F-73 point 1).
  await setWriters(page, creator, 'members_free');
  const member = (await newPerson(browser, `mitschreibt-${width}`, viewport)).page;
  await member.emulateMedia({ reducedMotion: 'reduce' });
  await serveStripeJs(member.context());
  await joinOnPage(member, { creator }, { name: 'Fan' }, 'card');
  await member.goto(origin);
  await member.addStyleTag({ content: HIDE_TOASTS_AERA });
  const memberCall = member.getByRole('button', { name: 'Nachricht schreiben' });
  await hydrated(memberCall);
  await memberCall.click();
  const free = member.getByRole('dialog', { name: 'Nachricht schreiben' });
  await expect(
    free.getByText('Als Mitglied schreibst du kostenlos. Höchstens 1200 Zeichen.'),
  ).toBeVisible();
  await expect(free.getByText('Du bezahlst')).toHaveCount(0);
  await free.getByRole('textbox', { name: 'Deine Nachricht' }).fill('Danke für das neue Lied!');
  await expectNoBlockingFindings(member);
  await alone(member, 'kostenlos', width, false);
  await free.getByRole('button', { name: 'Nachricht senden' }).click();
  const freeSent = member.getByRole('dialog', { name: 'Nachricht gesendet' });
  await expect(
    freeSent.getByText(
      `Antwortet ${creator.name}, bekommst du eine E-Mail. Die Unterhaltung findest du in deinem Postfach.`,
    ),
  ).toBeVisible();
  await expectNoBlockingFindings(member);
});

test('the fan’s inbox in the account', async ({ page, browser }, info) => {
  test.slow();
  const width = widthOf(info);
  const viewport = { width, height: width === 390 ? 844 : 900 };
  // Two pages: one answered (new for the fan), one with an open paid question.
  const { creator: answering } = await inboxScene(page, `postfach-konto-a-${width}`);
  const { baseURL } = info.project.use;
  const otherContext = await browser.newContext({
    ...(baseURL === undefined ? {} : { baseURL }),
    locale: 'de-CH',
    viewport,
  });
  const { creator: waiting } = await inboxScene(
    await otherContext.newPage(),
    `postfach-konto-b-${width}`,
  );
  const fan = await personOn((await newPerson(browser, `konto-${width}`, viewport)).page);
  await payForMessage(fan, waiting, 'Hast du im Mai noch Platz im Workshop?');
  await payForMessage(fan, answering, 'Spielst du im Herbst auch in Basel?');
  const conversationId = await conversationIdOf(answering, fan.userId);
  await answer(page, answering, conversationId, 'Ja, am 3. Oktober in der Kaserne.');
  await otherContext.close();

  const at = fan.page;
  await at.emulateMedia({ reducedMotion: 'reduce' });
  await serveStripeJs(at.context());
  await at.goto('/konto/postfach');
  await at.addStyleTag({ content: HIDE_TOASTS_AERA });
  const nav = at.getByRole('navigation', { name: 'Dein Bereich' });
  await expect(nav.getByRole('link')).toHaveCount(6);
  // Every area in sight: none runs past the edge of the navigation.
  const navBox = await nav.boundingBox();
  for (const link of await nav.getByRole('link').all()) {
    const box = await link.boundingBox();
    expect(
      box !== null && navBox !== null && box.x + box.width <= navBox.x + navBox.width + 1,
      await link.innerText(),
    ).toBe(true);
  }
  await expect(nav.getByRole('link', { name: 'Postfach' })).toHaveAttribute('aria-current', 'page');
  // Newest first: the answer is new, the open question shows its deadline.
  const rows = at.locator('[data-conversation]');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText(answering.name);
  await expect(rows.nth(0)).toContainText('Neu');
  await expect(rows.nth(0)).toContainText('Ja, am 3. Oktober in der Kaserne.');
  await expect(rows.nth(1)).toContainText(waiting.name);
  await expect(rows.nth(1)).toContainText('Du: Hast du im Mai noch Platz im Workshop?');
  await expect(rows.nth(1)).toContainText('Noch 72 Std.');
  await expectNoBlockingFindings(at);
  await alone(at, 'konto-liste', width);

  // One conversation open; the address names the page, a new answer arrives live.
  const openAnswering = at.getByRole('button', {
    name: `Unterhaltung mit ${answering.name} öffnen`,
  });
  await hydrated(openAnswering);
  await openAnswering.click();
  const heading = at.getByRole('heading', { name: `Unterhaltung mit ${answering.name}` });
  await expect(heading).toBeFocused();
  await expect(at).toHaveURL(new RegExp(`/konto/postfach\\?seite=${answering.creatorId}$`));
  const messages = at.getByRole('list', { name: `Unterhaltung mit ${answering.name}` });
  await expect(messages.locator('[data-author="fan"]')).toContainText('CHF 5 bezahlt');
  await expect(messages.locator('[data-author="fan"]')).toContainText('Beantwortet');
  await expect(
    at.getByText(
      `Jede Nachricht an ${answering.name} kostet CHF 5. Antwortet ${answering.name} nicht innert 72 Std., bekommst du den vollen Betrag zurück.`,
    ),
  ).toBeVisible();
  await answer(page, answering, conversationId, 'Und am 12. Dezember in Zürich.');
  await expect(messages.getByText('Und am 12. Dezember in Zürich.')).toBeVisible();
  await expectNoBlockingFindings(at);
  await alone(at, 'konto-unterhaltung', width);

  // Writing on costs here: the dialog of the page, without «Zum Postfach».
  await at.getByRole('button', { name: 'Nachricht schreiben' }).click();
  const dialog = at.getByRole('dialog', { name: 'Nachricht schreiben' });
  await dialog.getByRole('textbox', { name: 'Deine Nachricht' }).fill('Gibt es noch Stehplätze?');
  await dialog.getByRole('button', { name: 'Weiter zur Zahlung' }).click();
  await dialog
    .getByRole('group', { name: 'Zahlung' })
    .getByRole('button', { name: PAY_WITH.card, exact: true })
    .click();
  const sent = at.getByRole('dialog', { name: 'Nachricht gesendet' });
  await expect(
    sent.getByText(
      'Deine Nachricht ist bei der Seite. Ab jetzt läuft die Frist für die Antwort. Die Bestätigung mit dem Beleg kommt per E-Mail.',
    ),
  ).toBeVisible({ timeout: 20_000 });
  // In the inbox itself the dialog only closes: the conversation is behind it.
  await expect(sent.getByRole('link', { name: 'Zum Postfach' })).toHaveCount(0);
  await sent.getByText('Schliessen', { exact: true }).click();
  await expect(sent).toHaveCount(0);
  const stillOpen = messages.locator('[data-author="fan"]').filter({
    hasText: 'Gibt es noch Stehplätze?',
  });
  await expect(stillOpen).toContainText('Noch 72 Std.');
  await expectNoBlockingFindings(at);

  // Back to the list: «Öffnen» has the focus again, «Neu» is gone.
  await at.getByRole('button', { name: 'Alle Unterhaltungen' }).click();
  await expect(openAnswering).toBeFocused();
  await expect(at).toHaveURL(/\/konto\/postfach$/);
  await expect(rows.nth(0)).not.toContainText('Neu');
  await expect(rows.nth(0)).toContainText('Du: Gibt es noch Stehplätze?');

  // A member writes free; the link from the page opens the conversation directly.
  await setWriters(page, answering, 'members_free');
  await joinOnPage(at, { creator: answering }, { name: 'Fan' }, 'card');
  await at.goto(`/konto/postfach?seite=${answering.creatorId}`);
  await at.addStyleTag({ content: HIDE_TOASTS_AERA });
  await expect(heading).toBeFocused();
  const form = at.getByRole('textbox', { name: 'Deine Nachricht' });
  await hydrated(form);
  await at.getByRole('button', { name: 'Nachricht senden' }).click();
  await expect(at.getByText('Schreib zuerst eine Nachricht.')).toBeVisible();
  await expect(form).toBeFocused();
  await form.fill('Danke, ich komme mit zwei Freundinnen.');
  await at.getByRole('button', { name: 'Nachricht senden' }).click();
  await expect(messages.getByText('Danke, ich komme mit zwei Freundinnen.')).toBeVisible();
  await expect(form).toHaveValue('');
  await expectNoBlockingFindings(at);
  await alone(at, 'konto-kostenlos', width);
});

test('the refund after the deadline and the moderation', async ({ page, browser }, info) => {
  test.slow();
  const width = widthOf(info);
  const viewport = { width, height: width === 390 ? 844 : 900 };
  const { creator } = await inboxScene(page, `postfach-frist-${width}`);
  const person = await newPerson(browser, `frist-${width}`, viewport);
  const fan = await personOn(person.page);

  // The first question waits three days for nothing and is refunded in full.
  const expiring = await payForMessage(fan, creator, 'Gibt es das Album auch auf Vinyl?');
  const first = await paidOrder(await orderOfMessage(expiring));
  await passDeadline(expiring);
  await sweepInbox();
  await untilRefunds(
    first.paymentId,
    (refunds) => refunds[0]?.status === 'succeeded' && refunds[0].creditNoteNumber !== null,
    'the expired question is refunded with a credit note',
  );
  // The second one is answered in time.
  const answered = await payForMessage(fan, creator, 'Spielst du das neue Lied auch live?');
  const second = await paidOrder(await orderOfMessage(answered));
  const reply = 'Ja, zum ersten Mal am Konzert in Luzern.';
  await answer(page, creator, await conversationIdOf(creator, fan.userId), reply);

  const at = person.page;
  await at.emulateMedia({ reducedMotion: 'reduce' });
  await at.goto(`/konto/postfach?seite=${creator.creatorId}`);
  await at.addStyleTag({ content: HIDE_TOASTS_AERA });
  const messages = at.getByRole('list', { name: `Unterhaltung mit ${creator.name}` });
  await expect(messages.getByText('Erstattet, Frist abgelaufen', { exact: true })).toBeVisible();
  await expect(messages.getByText('Beantwortet', { exact: true })).toBeVisible();
  await expect(messages.getByText(reply)).toBeVisible();
  await expectNoBlockingFindings(at);
  await alone(at, 'konto-erstattet', width);

  // «Käufe»: the refunded question with its credit note, the answered one with its receipt.
  await at.goto('/bibliothek');
  await at.addStyleTag({ content: HIDE_TOASTS_AERA });
  const purchases = at.getByRole('region', { name: 'Käufe' });
  const refundedRow = purchases
    .getByRole('listitem')
    .filter({ has: at.getByText(first.receiptNumber, { exact: true }) });
  await expect(refundedRow.getByText('Erstattet', { exact: true })).toBeVisible();
  await expect(refundedRow.getByRole('link', { name: 'Gutschrift herunterladen' })).toBeVisible();
  await expect(
    purchases
      .getByRole('listitem')
      .filter({ has: at.getByText(second.receiptNumber, { exact: true }) }),
  ).toContainText('Bezahlte Nachricht');
  await expectNoBlockingFindings(at);
  await alone(at, 'kaeufe', width);

  // The fan reports the page's answer.
  await at.goto(`/konto/postfach?seite=${creator.creatorId}`);
  await at.addStyleTag({ content: HIDE_TOASTS_AERA });
  const fromPage = messages.locator('[data-author="creator"]').filter({ hasText: reply });
  const report = fromPage.getByRole('button', { name: /^Nachricht vom .+ melden$/ });
  await hydrated(report);
  await report.click();
  const dialog = at.getByRole('dialog', { name: 'Nachricht melden' });
  await dialog.getByRole('radio', { name: 'Betrug oder Spam' }).check();
  await dialog
    .getByLabel('Was ist das Problem?')
    .fill('Die Antwort verspricht ein Konzert, das es nicht gibt.');
  await expectNoBlockingFindings(at);
  await alone(at, 'melden', width, false);
  await dialog.getByRole('button', { name: 'Meldung senden' }).click();
  await expect(dialog.getByText('Danke. Die Moderation prüft deine Meldung.')).toBeVisible();

  // The moderation reviews it: who wrote it, when, and the text.
  const moderator = await newPerson(browser, `frist-moderation-${width}`, viewport);
  const staff = await makeStaff(moderator.page, moderator.email, 'moderator');
  await staff.page.emulateMedia({ reducedMotion: 'reduce' });
  await staff.page.goto('/admin');
  // The queue names the message by its start and the page beside it.
  await staff.page
    .getByRole('row')
    .filter({ hasText: creator.name })
    .getByRole('link', { name: /^Ja, zum ersten Mal am Konzert/ })
    .click();
  await expect(
    staff.page.getByRole('heading', { level: 1, name: 'Meldung', exact: true }),
  ).toBeVisible();
  await staff.page.getByRole('button', { name: 'Inhalt prüfen' }).click();
  const review = staff.page.getByRole('region', { name: 'Prüfung' });
  await expect(review.getByText('Team der Seite', { exact: true })).toBeVisible();
  await expect(review.getByText(reply)).toBeVisible();
  await staff.page.addStyleTag({ content: HIDE_TOASTS_AERA });
  await expectNoBlockingFindings(staff.page);
  await alone(staff.page, 'admin-pruefung', width);
});
