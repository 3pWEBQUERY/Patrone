import { expect, test, type Browser, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { openPage, pageOrigin } from './support/creator';
import { hydrated } from './support/hydration';
import {
  answerWithAttachment,
  conversationIdOf,
  inboxScene,
  orderOfMessage,
  passDeadline,
  payForMessage,
  personOn,
  setWriters,
  sweepInbox,
  transfersOf,
  type TransferRecord,
} from './support/inbox';
import { uploadAudio } from './support/library';
import { freshAddress, mailText } from './support/mail';
import { joinOnPage, tierCard } from './support/memberships';
import {
  booksOf,
  paidOrder,
  refundsOf,
  reversalsAt,
  shareOf,
  untilRefunds,
} from './support/reversals';
import { newPerson } from './support/staff';
// Not a React hook: the alias keeps the hooks rule off the helpers below.
import { PAY_WITH, useStripeStandIn as serveStripeJs } from './support/stripe-js';

/**
 * The inbox with paid messages (BAUPLAN section 24, criterion 7): a paid
 * message without an answer in time is refunded in full with its credit
 * note; an answer in time plans the creator's share; a page lets only its
 * members write; an attachment is bought and opened; under 18 the inbox
 * stays off. Stripe is the local stand-in of apps/api/test/e2e-stripe.ts,
 * the worker takes its events up and sweeps the deadlines. What Aera booked
 * is read from the database.
 */

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

const headersOf = (csrfToken: string) => ({ 'x-csrf-token': csrfToken, origin: WEB_ORIGIN });

/** The fan's conversation with the page in Konto › Postfach. */
async function openConversation(page: Page, creatorId: string, pageName: string) {
  await page.goto(`/konto/postfach?seite=${creatorId}`);
  const list = page.getByRole('list', { name: `Unterhaltung mit ${pageName}` });
  await expect(list).toBeVisible();
  return list;
}

/** A purchase in «Käufe» of the library, found by its receipt number. */
const orderRow = (page: Page, receiptNumber: string) =>
  page
    .getByRole('region', { name: 'Käufe' })
    .getByRole('listitem')
    .filter({ has: page.getByText(receiptNumber, { exact: true }) });

/** Waits until Aera planned the payment's transfers, then returns them. */
async function untilTransfers(paymentId: string, count: number): Promise<TransferRecord[]> {
  let found: TransferRecord[] = [];
  await expect
    .poll(
      async () => {
        found = await transfersOf(paymentId);
        return found.length;
      },
      { message: `${count} transfer(s) of the payment`, timeout: 20_000 },
    )
    .toBe(count);
  return found;
}

/** A guest's browser the size of `like`. */
async function guestLike(browser: Browser, like: Page): Promise<Page> {
  const viewport = like.viewportSize();
  const context = await browser.newContext({
    locale: 'de-CH',
    ...(viewport === null ? {} : { viewport }),
  });
  return context.newPage();
}

test.describe('Postfach', () => {
  test('criterion 7: a paid message without an answer in time is refunded in full', async ({
    page,
    browser,
  }) => {
    test.slow();
    const { creator } = await inboxScene(page, 'inbox-expiry');
    const person = await newPerson(browser, 'inbox-expiry-fan', page.viewportSize());
    const fan = person.page;
    await serveStripeJs(fan.context());

    // The fan writes from the page and pays with a card.
    await fan.goto(`${pageOrigin(creator.address)}/`);
    const call = fan.getByRole('button', { name: 'Nachricht schreiben' });
    await hydrated(call);
    await call.click();
    const dialog = fan.getByRole('dialog', { name: 'Nachricht schreiben' });
    const text = 'Kommst du im Frühling auch nach Luzern?';
    await dialog.getByRole('textbox', { name: 'Deine Nachricht' }).fill(text);
    const opened = fan.waitForResponse(
      (response) =>
        response.url().endsWith(`/v1/creators/${creator.creatorId}/checkout`) &&
        response.request().method() === 'POST',
    );
    await dialog.getByRole('button', { name: 'Weiter zur Zahlung' }).click();
    const orderId = ((await (await opened).json()) as { orderId: string }).orderId;
    await dialog
      .getByRole('group', { name: 'Zahlung' })
      .getByRole('button', { name: PAY_WITH.card, exact: true })
      .click();
    await expect(fan.getByRole('dialog', { name: 'Nachricht gesendet' })).toBeVisible({
      timeout: 20_000,
    });
    const paid = await paidOrder(orderId);

    // Paid: the creator's share is owed, but nothing goes out before an answer.
    const before = await booksOf(creator.creatorId);
    expect(before.unbalanced).toBe(0);
    expect(before.creatorPayable).toBeLessThan(0n);
    expect(await transfersOf(paid.paymentId)).toEqual([]);

    const list = await openConversation(fan, creator.creatorId, creator.name);
    const mine = list.locator('[data-author="fan"]').filter({ hasText: text });
    await expect(mine.getByText(/^CHF\s5 bezahlt$/)).toBeVisible();
    await expect(mine.getByText(/^Noch 7[12] Std\.$/)).toBeVisible();
    const messageId = (await mine.getAttribute('data-message')) ?? '';
    expect(await orderOfMessage(messageId)).toBe(orderId);

    // Three days pass without an answer; the worker's sweep finds the deadline.
    // The page shows the deadline as passed. The worker sweeps on its own every
    // five minutes, and so does a parallel test: if a sweep came between the
    // deadline and the reload, the message is already refunded. Both are right;
    // the state in between is checked in the unit tests (paidStanding).
    await passDeadline(messageId);
    await fan.reload();
    await expect(list).toBeVisible();
    await expect(
      mine.getByText(/^(Frist abgelaufen, wird erstattet|Erstattet, Frist abgelaufen)$/),
    ).toBeVisible();
    await sweepInbox();

    // The whole amount goes back, with a credit note, and the open page learns it live.
    const [done] = await untilRefunds(
      paid.paymentId,
      (refunds) => refunds[0]?.status === 'succeeded' && refunds[0].creditNoteNumber !== null,
      'the expired message is refunded with a credit note',
    );
    expect(done).toMatchObject({ amount: 500n, origin: 'automatic', full: true });
    expect((await reversalsAt(fan, paid.paymentIntent)).refunds).toMatchObject([
      { amount: 500, status: 'succeeded' },
    ]);
    const after = await booksOf(creator.creatorId);
    expect(after.unbalanced).toBe(0);
    expect(after.creatorPayable).toBe(0n);
    expect(after.kinds).toEqual(['payment', 'refund']);
    expect(await transfersOf(paid.paymentId)).toEqual([]);
    await expect(mine.getByText('Erstattet, Frist abgelaufen', { exact: true })).toBeVisible({
      timeout: 20_000,
    });
    await expectNoBlockingFindings(fan);

    // «Käufe» lists the message as refunded, with its credit note as a PDF.
    await fan.goto('/bibliothek');
    const row = orderRow(fan, paid.receiptNumber);
    await expect(row.getByText('Bezahlte Nachricht', { exact: true })).toBeVisible();
    await expect(row.getByText('Erstattet', { exact: true })).toBeVisible();
    const note = row.getByRole('link', { name: 'Gutschrift herunterladen' });
    const pdf = await fan.request.get((await note.getAttribute('href')) ?? '');
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()['content-type']).toContain('application/pdf');
    await expectNoBlockingFindings(fan);

    // The e-mail names the message, the whole payment and the credit note.
    const mail = await mailText(person.email, `Deine Erstattung von ${creator.name}`);
    expect(mail).toContain(`für deine Nachricht an ${creator.name} erstattet.`);
    expect(mail).toContain('Damit ist die ganze Zahlung erstattet.');
    expect(mail).toContain(`Gutschrift-Nummer: ${done?.creditNoteNumber ?? ''}`);
    await fan.context().close();
  });

  test('an answer in time plans the creator’s share', async ({ page, browser }) => {
    test.slow();
    const { creator } = await inboxScene(page, 'inbox-answer');
    const person = await newPerson(browser, 'inbox-answer-fan', page.viewportSize());
    const fan = await personOn(person.page);
    const text = 'Welches Mikrofon nimmst du für die Stimme?';
    const messageId = await payForMessage(fan, creator, text);
    const paid = await paidOrder(await orderOfMessage(messageId));
    expect(await transfersOf(paid.paymentId)).toEqual([]);

    // The fan keeps the conversation open; the answer arrives without a reload.
    const list = await openConversation(person.page, creator.creatorId, creator.name);
    const mine = list.locator('[data-author="fan"]').filter({ hasText: text });
    await expect(mine.getByText(/^Noch 7[12] Std\.$/)).toBeVisible();

    // The team answers in Studio › Community.
    await page.goto('/studio/community');
    await page.getByRole('button', { name: /Unterhaltung mit .*inbox-answer-fan/ }).click();
    await expect(page.getByRole('heading', { name: /inbox-answer-fan/ })).toBeFocused();
    const reply = 'Ein altes Bändchenmikrofon, seit dem ersten Album.';
    await page.getByRole('textbox', { name: /Antwort an/ }).fill(reply);
    const answeredFrom = Date.now();
    await page.getByRole('button', { name: 'Antwort senden' }).click();
    await expect(page.getByText(reply)).toBeVisible();
    await expect(
      page.locator('[data-author="fan"]').filter({ hasText: text }).getByText('Beantwortet', {
        exact: true,
      }),
    ).toBeVisible();
    await expectNoBlockingFindings(page);

    await expect(list.getByText(reply)).toBeVisible({ timeout: 20_000 });
    await expect(mine.getByText('Beantwortet', { exact: true })).toBeVisible();
    await expect(mine.getByText(/^Noch \d+ Std\.$/)).toHaveCount(0);
    await expectNoBlockingFindings(person.page);

    // The answer plans the share's transfer; it goes out once the hold is over.
    const share = await shareOf(paid.paymentId);
    const [transfer] = await untilTransfers(paid.paymentId, 1);
    expect(transfer).toMatchObject({
      kind: 'share',
      status: 'scheduled',
      amount: -share,
      currency: 'CHF',
    });
    expect(transfer?.dueAt.getTime()).toBeGreaterThanOrEqual(answeredFrom - 1_000);
    const books = await booksOf(creator.creatorId);
    expect(books.unbalanced).toBe(0);
    expect(books.creatorPayable).toBe(share);
    expect(books.kinds).toEqual(['payment']);

    // The sweep leaves an answered message alone.
    await sweepInbox();
    await page.waitForTimeout(1_500);
    expect(await refundsOf(paid.paymentId)).toEqual([]);
    await person.page.context().close();
  });

  test('only members write where the page says so', async ({ page, browser }) => {
    test.slow();
    const { creator } = await inboxScene(page, 'inbox-members');
    await setWriters(page, creator, 'members_only');
    const origin = `${pageOrigin(creator.address)}/`;

    // A guest sees no «Nachricht schreiben».
    const guest = await guestLike(browser, page);
    await guest.goto(origin);
    await hydrated(tierCard(guest, 'Fan').getByRole('button', { name: 'Mitglied werden' }));
    await expect(guest.getByRole('button', { name: 'Nachricht schreiben' })).toHaveCount(0);
    await guest.context().close();

    // Nor does a signed-in fan who is no member, and the API turns them away.
    const outsider = await newPerson(browser, 'inbox-members-outsider', page.viewportSize());
    await outsider.page.goto(origin);
    await hydrated(tierCard(outsider.page, 'Fan').getByRole('button', { name: 'Mitglied werden' }));
    await expect(outsider.page.getByRole('button', { name: 'Nachricht schreiben' })).toHaveCount(0);
    const asOutsider = await personOn(outsider.page);
    const terms = await outsider.page.request.get(`/v1/creators/${creator.creatorId}/inbox/terms`);
    expect(await terms.json()).toMatchObject({ terms: 'closed' });
    const free = await outsider.page.request.post(
      `/v1/creators/${creator.creatorId}/inbox/messages`,
      { headers: headersOf(asOutsider.csrfToken), data: { text: 'Darf ich dir schreiben?' } },
    );
    expect(free.status()).toBe(403);
    expect(await free.json()).toMatchObject({ error: { code: 'inbox_closed' } });
    const bought = await outsider.page.request.post(`/v1/creators/${creator.creatorId}/checkout`, {
      headers: headersOf(asOutsider.csrfToken),
      data: {
        kind: 'message',
        text: 'Und gegen Bezahlung?',
        currency: 'CHF',
        locale: 'de-CH',
        returnUrl: origin,
      },
    });
    expect(bought.status()).toBe(403);
    expect(await bought.json()).toMatchObject({ error: { code: 'inbox_closed' } });
    await outsider.page.context().close();

    // A member writes for free from the page.
    const member = await newPerson(browser, 'inbox-members-member', page.viewportSize());
    await serveStripeJs(member.page.context());
    await joinOnPage(member.page, { creator }, { name: 'Fan' }, 'card');
    await member.page.goto(origin);
    const call = member.page.getByRole('button', { name: 'Nachricht schreiben' });
    await hydrated(call);
    await call.click();
    const dialog = member.page.getByRole('dialog', { name: 'Nachricht schreiben' });
    await expect(
      dialog.getByText('Als Mitglied schreibst du kostenlos. Höchstens 1200 Zeichen.'),
    ).toBeVisible();
    const text = 'Danke für die Aufnahmen aus dem Proberaum!';
    await dialog.getByRole('textbox', { name: 'Deine Nachricht' }).fill(text);
    await dialog.getByRole('button', { name: 'Nachricht senden' }).click();
    await expect(member.page.getByRole('dialog', { name: 'Nachricht gesendet' })).toBeVisible();
    await expectNoBlockingFindings(member.page);

    // The team reads it as a free message: no price, no deadline.
    await page.goto('/studio/community');
    await page.getByRole('button', { name: /Unterhaltung mit .*inbox-members-member/ }).click();
    const conversation = page.getByRole('list', {
      name: /^Unterhaltung mit .*inbox-members-member/,
    });
    await expect(conversation.getByText(text)).toBeVisible();
    await expect(conversation.getByText('Bezahlt', { exact: true })).toHaveCount(0);
    await expect(conversation.getByText(/^Noch \d+ Std\.$/)).toHaveCount(0);
    expect((await booksOf(creator.creatorId)).kinds).toEqual(['payment']);
    await member.page.context().close();
  });

  test('a paid attachment opens once it is bought', async ({ page, browser }) => {
    test.slow();
    const { creator } = await inboxScene(page, 'inbox-attachment');
    const person = await newPerson(browser, 'inbox-attachment-fan', page.viewportSize());
    const fan = await personOn(person.page);
    await payForMessage(fan, creator, 'Hast du schon eine Demo vom neuen Lied?');
    const fileName = 'demo-fruehling.wav';
    const mediaId = await uploadAudio(page, creator, fileName, 2);
    await answerWithAttachment(
      page,
      creator,
      await conversationIdOf(creator, fan.userId),
      'Hier ist die erste Demo.',
      mediaId,
      300,
    );

    // The fan sees what it is and what it costs, never the file before buying it.
    await serveStripeJs(person.page.context());
    const list = await openConversation(person.page, creator.creatorId, creator.name);
    const attachment = list.locator('[data-attachment]');
    await expect(attachment).toContainText('Audio');
    await expect(attachment).toContainText(/CHF\s3/);
    await expect(attachment.getByRole('link', { name: 'Audio öffnen' })).toHaveCount(0);
    const early = await person.page.request.get(
      `/v1/creators/${creator.creatorId}/media/${mediaId}/files/original`,
      { maxRedirects: 0 },
    );
    expect([403, 404]).toContain(early.status());
    await expectNoBlockingFindings(person.page);

    // «Freischalten» buys it like a post; it opens without a reload.
    const unlock = attachment.getByRole('button', { name: /^Audio für CHF\s3 freischalten$/ });
    await hydrated(unlock);
    const opened = person.page.waitForResponse(
      (response) =>
        response.url().endsWith(`/v1/creators/${creator.creatorId}/checkout`) &&
        response.request().method() === 'POST',
    );
    await unlock.click();
    const dialog = person.page.getByRole('dialog', { name: 'Anhang freischalten' });
    const orderId = ((await (await opened).json()) as { orderId: string }).orderId;
    await dialog
      .getByRole('group', { name: 'Zahlung' })
      .getByRole('button', { name: PAY_WITH.card, exact: true })
      .click();
    const done = person.page.getByRole('dialog', { name: 'Freigeschaltet' });
    await expect(done.getByText(/^Der Anhang ist jetzt für dich offen\./)).toBeVisible({
      timeout: 20_000,
    });
    await expectNoBlockingFindings(person.page);
    await done.getByText('Schliessen', { exact: true }).click();
    await expect(done).toBeHidden();
    const open = attachment.getByRole('link', { name: 'Audio öffnen' });
    await expect(open).toBeVisible();
    const file = await person.page.request.get((await open.getAttribute('href')) ?? '');
    expect(file.ok(), `download: ${file.status()}`).toBe(true);

    // The library keeps it, and «Käufe» lists the payment with its receipt.
    const paid = await paidOrder(orderId);
    await person.page.goto('/bibliothek');
    await expect(
      person.page.getByRole('heading', { name: 'Anhänge aus dem Postfach' }),
    ).toBeVisible();
    await expect(
      person.page.getByRole('link', { name: `${fileName} herunterladen` }),
    ).toBeVisible();
    const row = orderRow(person.page, paid.receiptNumber);
    await expect(row.getByText('Anhang aus dem Postfach', { exact: true })).toBeVisible();
    await expectNoBlockingFindings(person.page);
    const books = await booksOf(creator.creatorId);
    expect(books.unbalanced).toBe(0);
    expect(books.kinds).toEqual(['payment', 'payment']);
    await person.page.context().close();
  });

  test('the inbox stays off under 18', async ({ page }) => {
    const creator = await openPage(page, 'inbox-minor', {
      guardian: { name: 'Eva Muster', email: freshAddress('inbox-minor-parent') },
    });
    const headers = headersOf(creator.csrfToken);

    // Neither the onboarding nor the studio switches it on, and its settings stay closed.
    const chosen = await page.request.put('/v1/onboarding/areas', {
      headers,
      data: { on: ['inbox'], off: [] },
    });
    expect(chosen.status()).toBe(422);
    expect(await chosen.json()).toMatchObject({ error: { code: 'area_unavailable' } });
    const settings = await page.request.get(`/v1/creators/${creator.creatorId}/inbox/settings`);
    expect(settings.status()).toBe(200);
    const current = (await settings.json()) as {
      open: boolean;
      on: boolean;
      deadlineHours: number;
      prices: { currency: string; amount: number; converted: boolean }[];
    };
    expect(current).toMatchObject({ open: false, on: false });
    const switched = await page.request.put(`/v1/creators/${creator.creatorId}/areas/inbox`, {
      headers,
      data: { on: true },
    });
    expect(switched.status()).toBe(422);
    expect(await switched.json()).toMatchObject({ error: { code: 'area_unavailable' } });
    const saved = await page.request.put(`/v1/creators/${creator.creatorId}/inbox/settings`, {
      headers,
      data: {
        writers: 'paid_all',
        deadlineHours: current.deadlineHours,
        prices: current.prices.map((price) => ({ ...price, suggestedAmount: null })),
      },
    });
    expect(saved.status()).toBe(403);
    expect(await saved.json()).toMatchObject({ error: { code: 'inbox_closed' } });

    // Studio › Einstellungen shows why it cannot be switched on.
    await page.goto('/studio/einstellungen');
    const inbox = page.getByRole('switch', { name: /Postfach/ });
    await expect(inbox).toBeDisabled();
    await expect(inbox).not.toBeChecked();
    await expect(page.locator('label', { has: inbox })).toContainText('Ab 18 Jahren');
    await expectNoBlockingFindings(page);
  });
});
