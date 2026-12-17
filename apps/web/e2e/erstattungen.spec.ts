import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { pageOrigin } from './support/creator';
import { hydrated } from './support/hydration';
import { mailText } from './support/mail';
import {
  joinOnPage,
  membershipScene,
  postCard,
  standInState,
  untilAera,
} from './support/memberships';
import {
  booksOf,
  buyPost,
  closeDispute,
  dashboardRefund,
  holdRefunds,
  lookUpPayment,
  openDispute,
  paidMembership,
  paidOrder,
  reversalsAt,
  settleRefund,
  shareOf,
  soldCard,
  soldPostScene,
  untilAdminShows,
  untilDispute,
  untilRefunds,
  type SoldPostScene,
} from './support/reversals';
import { makeStaff, newPerson, type Staff } from './support/staff';
// Not a React hook: the alias keeps the hooks rule off the helpers below.
import { useStripeStandIn as serveStripeJs } from './support/stripe-js';

/**
 * Refunds and disputes (BAUPLAN section 22, criterion 9): the admin finds a
 * payment by its receipt number and refunds it in full or in part; a refund
 * stays pending, fails, or comes from Stripe's dashboard; a refunded
 * membership ends; a dispute locks a purchase and a won one opens it again.
 * Stripe is the local stand-in of apps/api/test/e2e-stripe.ts with its
 * reversals (e2e-stripe-reversals.ts); the worker takes Stripe's events up.
 * What Aera booked is read from the ledger.
 */

const LOOK_REASON = 'Anfrage des Fans per E-Mail vom 12. Dezember';
const REFUND_REASON = 'Doppelt gekauft, der Fan hat sich per E-Mail gemeldet.';

/** The admin, signed in with a second factor, in a context the size of `like`. */
async function adminOf(browser: Browser, like: Page, label: string): Promise<Staff> {
  const person = await newPerson(browser, label, like.viewportSize());
  return makeStaff(person.page, person.email, 'admin');
}

/** A signed-in fan who buys the scene's post with a card. */
async function fanWhoBought(browser: Browser, like: Page, scene: SoldPostScene, label: string) {
  const fan = await newPerson(browser, label, like.viewportSize());
  await serveStripeJs(fan.page.context());
  const orderId = await buyPost(fan.page, scene);
  return { ...fan, orderId, paid: await paidOrder(orderId) };
}

/** The found payment's first card, headed by what was paid for. */
const paymentCard = (main: Locator, title: string) =>
  main.getByRole('region', { name: title, exact: true });

/** A row of the card «Betrag und Anteile» or of the facts, by its label. */
const factOf = (main: Locator, label: string) =>
  main
    .locator('dt', { hasText: new RegExp(`^${label}$`) })
    .locator('xpath=following-sibling::dd[1]');

/** Opens «Erstatten», fills the dialog and confirms; returns the dialog. */
async function refund(page: Page, main: Locator, title: string, amount: string | null) {
  const open = paymentCard(main, title).getByRole('button', { name: 'Erstatten' });
  await hydrated(open);
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'Zahlung erstatten' });
  if (amount !== null) await dialog.getByLabel(/^Betrag in CHF/).fill(amount);
  await dialog.getByLabel('Grund der Erstattung').fill(REFUND_REASON);
  await dialog.getByRole('button', { name: /^CHF\s[\d.]+ erstatten$/ }).click();
  await expect(dialog).toBeHidden();
  return dialog;
}

/**
 * The fan's purchase in «Käufe», found by its receipt number: once refunded
 * in full it no longer names what was bought.
 */
/** A pattern for an amount in Rappen as the views show it, e.g. «CHF 1.64». */
const chf = (minor: bigint): string =>
  `CHF\\s${(Number(minor) / 100).toFixed(2).replace('.', '\\.')}`;

const orderRow = (page: Page, receiptNumber: string) =>
  page
    .getByRole('region', { name: 'Käufe' })
    .getByRole('listitem')
    .filter({ has: page.getByText(receiptNumber, { exact: true }) });

test.describe('Erstattungen', () => {
  test('criterion 9: a purchase refunded in full loses access and gives the share back', async ({
    page,
    browser,
  }) => {
    test.slow();
    const scene = await soldPostScene(page, 'refund-full');
    const { creator, post } = scene;
    const fan = await fanWhoBought(browser, page, scene, 'refund-full-fan');
    const before = await booksOf(creator.creatorId);
    expect(before.unbalanced).toBe(0);
    // The payment owes the creator their share until it is sent.
    expect(before.creatorPayable).toBeLessThan(0n);

    // The admin finds the payment by the number on the fan's receipt.
    const admin = await adminOf(browser, page, 'refund-full-admin');
    const at = admin.page;
    const main = await lookUpPayment(at, fan.paid.receiptNumber, LOOK_REASON);
    const card = paymentCard(main, post.title);
    await expect(card.getByText('Beitrag', { exact: true })).toBeVisible();
    await expect(factOf(main, 'Belegnummer')).toHaveText(fan.paid.receiptNumber);
    await expect(factOf(main, 'Zahlung bei Stripe')).toHaveText(fan.paid.paymentIntent);
    await expect(factOf(main, 'Bezahlt von')).toHaveText(fan.email);
    await expect(factOf(main, 'Bezahlt')).toHaveText(/^CHF\s3\.00$/);
    await expect(factOf(main, 'Noch erstattbar')).toHaveText(/^CHF\s3\.00$/);
    await expect(main.getByText('Noch keine Erstattung.')).toBeVisible();
    await expectNoBlockingFindings(at);

    // «Erstatten»: the whole rest, what it does, and the reason it needs.
    await card.getByRole('button', { name: 'Erstatten' }).click();
    const dialog = at.getByRole('dialog', { name: 'Zahlung erstatten' });
    const amount = dialog.getByLabel(/^Betrag in CHF/);
    await expect(amount).toHaveValue('3.00');
    await expect(
      dialog.getByText('Damit ist die ganze Zahlung erstattet: Der Zugang zum Kauf endet.'),
    ).toBeVisible();
    const confirm = dialog.getByRole('button', { name: /^CHF\s3\.00 erstatten$/ });
    await confirm.click();
    await expect(dialog.getByText('Gib eine Begründung an.')).toBeVisible();
    // More than is left: the button no longer names an amount, and says why on a click.
    await amount.fill('4');
    await dialog.getByRole('button', { name: 'Erstatten', exact: true }).click();
    await expect(
      dialog.getByText(/^Höchstens CHF\s3\.00 lassen sich noch erstatten\.$/),
    ).toBeVisible();
    await expectNoBlockingFindings(at);
    await amount.fill('3');
    await dialog.getByLabel('Grund der Erstattung').fill(REFUND_REASON);
    await confirm.click();
    await expect(dialog).toBeHidden();
    await expect(
      at.getByRole('status').filter({ hasText: /^Erstattung über CHF\s3\.00 angefordert\./ }),
    ).toBeVisible();

    // Stripe confirms it; the worker books it, locks the purchase and takes the share back.
    const [done] = await untilRefunds(
      fan.paid.paymentId,
      (refunds) => refunds[0]?.status === 'succeeded' && refunds[0].creditNoteNumber !== null,
      'the refund is booked with a credit note',
    );
    expect(done).toMatchObject({
      amount: 300n,
      origin: 'admin',
      full: true,
      endsAccess: true,
      recovery: { status: 'settled' },
    });
    expect(done?.recovery?.amount).toBe(done?.creatorShare);
    expect((await reversalsAt(at, fan.paid.paymentIntent)).refunds).toMatchObject([
      { amount: 300, status: 'succeeded' },
    ]);
    const after = await booksOf(creator.creatorId);
    expect(after.unbalanced).toBe(0);
    expect(after.creatorPayable).toBe(0n);
    expect(after.kinds).toEqual(['payment', 'refund']);

    // The admin sees it refunded, with the credit note, and can refund nothing more.
    await untilAdminShows(
      at,
      fan.paid.receiptNumber,
      (shown) => paymentCard(shown, post.title).getByText('Erstattet', { exact: true }),
      'the admin sees the refund',
    );
    await expect(card.getByRole('button', { name: 'Erstatten' })).toBeDisabled();
    await expect(card.getByText('Diese Zahlung ist ganz erstattet.')).toBeVisible();
    await expect(main.getByText(`Gutschrift ${done?.creditNoteNumber ?? ''}`)).toBeVisible();
    await expect(main.getByText('Der Zugang endete mit dieser Erstattung.')).toBeVisible();
    await expect(main.getByText(`Grund: ${REFUND_REASON}`)).toBeVisible();
    await expectNoBlockingFindings(at);
    // The credit note's number finds the same payment.
    await lookUpPayment(at, done?.creditNoteNumber ?? '', LOOK_REASON);
    await expect(factOf(main, 'Belegnummer')).toHaveText(fan.paid.receiptNumber);

    // The fan: the post is locked again, the purchase is refunded, the credit note is there.
    await fan.page.goto(`${pageOrigin(creator.address)}/beitraege`);
    const sold = soldCard(fan.page, post.title);
    await expect(sold.getByRole('button', { name: 'Freischalten' })).toBeVisible();
    expect(await fan.page.content()).not.toContain(post.locked);
    await fan.page.goto('/bibliothek');
    const row = orderRow(fan.page, fan.paid.receiptNumber);
    await expect(row.getByText('Erstattet', { exact: true })).toBeVisible();
    await expect(row.getByText('Nicht mehr verfügbar', { exact: true })).toBeVisible();
    await expect(row.getByText(post.title)).toHaveCount(0);
    await expect(row.getByText(/^CHF\s3 erstattet am .+$/)).toBeVisible();
    const note = row.getByRole('link', { name: 'Gutschrift herunterladen' });
    const pdf = await fan.page.request.get((await note.getAttribute('href')) ?? '');
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()['content-type']).toContain('application/pdf');
    await expectNoBlockingFindings(fan.page);

    // The e-mail names the amount and the credit note, not the admin's reason.
    const mail = await mailText(fan.email, `Deine Erstattung von ${creator.name}`);
    expect(mail).toContain(`«${post.title}» von ${creator.name} erstattet.`);
    expect(mail).toContain('Damit ist die ganze Zahlung erstattet.');
    expect(mail).toContain('Der Kauf ist deshalb nicht mehr für dich offen.');
    expect(mail).toContain(`Gutschrift-Nummer: ${done?.creditNoteNumber ?? ''}`);
    expect(mail).not.toContain(REFUND_REASON);
    await fan.page.context().close();
    await at.context().close();
  });

  test('a part refunded keeps access; a refund on its way, one that fails, one from Stripe', async ({
    page,
    browser,
  }) => {
    test.slow();
    const scene = await soldPostScene(page, 'refund-part');
    const { creator, post } = scene;
    const fan = await fanWhoBought(browser, page, scene, 'refund-part-fan');
    const { paymentId, paymentIntent, receiptNumber } = fan.paid;
    await holdRefunds(page, paymentIntent);
    const admin = await adminOf(browser, page, 'refund-part-admin');
    const at = admin.page;

    // CHF 1 of 3: on its way at Stripe, the money is held for it.
    let main = await lookUpPayment(at, receiptNumber, LOOK_REASON);
    const card = paymentCard(main, post.title);
    await card.getByRole('button', { name: 'Erstatten' }).click();
    const dialog = at.getByRole('dialog', { name: 'Zahlung erstatten' });
    await dialog.getByLabel(/^Betrag in CHF/).fill('1');
    await expect(
      dialog.getByText('Ein Teil der Zahlung: Der Zugang zum Kauf bleibt.'),
    ).toBeVisible();
    await dialog.getByLabel('Grund der Erstattung').fill(REFUND_REASON);
    await dialog.getByRole('button', { name: /^CHF\s1\.00 erstatten$/ }).click();
    await expect(dialog).toBeHidden();
    const [first] = await untilRefunds(
      paymentId,
      (refunds) => refunds.length === 1,
      'the refund is asked for',
    );
    expect(first?.status).toBe('pending');
    await expect(card.getByText('Erstattung unterwegs', { exact: true })).toBeVisible();
    await expect(factOf(main, 'Noch erstattbar')).toHaveText(/^CHF\s2\.00$/);
    await expectNoBlockingFindings(at);

    // It fails at Stripe: nothing was booked, the CHF 1 can be refunded again.
    const pending = (await reversalsAt(at, paymentIntent)).refunds[0];
    await settleRefund(page, pending?.id ?? '', 'failed');
    await untilRefunds(paymentId, (refunds) => refunds[0]?.status === 'failed', 'it failed');
    main = await lookUpPayment(at, receiptNumber, LOOK_REASON);
    await expect(main.getByText('Fehlgeschlagen', { exact: true })).toBeVisible();
    await expect(main.getByText('Antwort von Stripe: expired_or_canceled_card')).toBeVisible();
    await expect(factOf(main, 'Noch erstattbar')).toHaveText(/^CHF\s3\.00$/);
    expect((await booksOf(creator.creatorId)).kinds).toEqual(['payment']);

    // Again, and this time it goes through: a part, so the post stays open.
    await refund(at, main, post.title, '1');
    const second = await untilRefunds(paymentId, (refunds) => refunds.length === 2, 'asked again');
    expect(second[1]?.status).toBe('pending');
    const again = (await reversalsAt(at, paymentIntent)).refunds[0];
    await settleRefund(page, again?.id ?? '', 'succeeded');
    const booked = await untilRefunds(
      paymentId,
      (refunds) => refunds[1]?.status === 'succeeded' && refunds[1].creditNoteNumber !== null,
      'the part is booked',
    );
    expect(booked[1]).toMatchObject({ amount: 100n, full: false, endsAccess: false });
    await untilAdminShows(
      at,
      receiptNumber,
      (shown) => paymentCard(shown, post.title).getByText('Teilweise erstattet', { exact: true }),
      'the admin sees a part refunded',
    );
    await expect(factOf(main, 'Noch erstattbar')).toHaveText(/^CHF\s2\.00$/);
    // The share had not left yet: the refunded part is kept from the planned transfer,
    // and the transfer shows what is left to send and what was kept.
    const share = -(await shareOf(paymentId));
    const kept = booked[1]?.creatorShare ?? 0n;
    expect(kept).toBeGreaterThan(0n);
    const transfers = paymentCard(main, 'An die Seite');
    await expect(transfers.getByRole('listitem').first()).toContainText(
      new RegExp(`^${chf(share - kept)}Geplant`),
    );
    await expect(
      transfers.getByText(
        new RegExp(`^Anteil ${chf(share)}, davon ${chf(kept)} mit offenen Beträgen verrechnet$`),
      ),
    ).toBeVisible();
    await fan.page.goto(`${pageOrigin(creator.address)}/beitraege`);
    await expect(soldCard(fan.page, post.title).getByText(post.locked)).toBeVisible();
    await fan.page.goto('/bibliothek');
    let row = orderRow(fan.page, receiptNumber);
    await expect(row.getByText(post.title, { exact: true })).toBeVisible();
    await expect(row.getByText('Teilweise erstattet', { exact: true })).toBeVisible();
    await expect(row.getByText(/^CHF\s1 erstattet am .+$/)).toBeVisible();
    await expect(row.getByRole('link', { name: 'Gutschrift herunterladen' })).toHaveCount(1);
    await expectNoBlockingFindings(fan.page);
    const partMail = await mailText(fan.email, `Deine Erstattung von ${creator.name}`);
    expect(partMail).toContain('Damit ist ein Teil der Zahlung erstattet.');
    expect(partMail).not.toContain('nicht mehr für dich offen');

    // The rest from Stripe's dashboard: Aera takes it up, it was all that was left.
    const fromStripe = await dashboardRefund(page, paymentIntent);
    expect(fromStripe).toMatchObject({ amount: 200, status: 'pending' });
    await settleRefund(page, fromStripe.id, 'succeeded');
    const all = await untilRefunds(
      paymentId,
      (refunds) => refunds[2]?.status === 'succeeded' && refunds[2].creditNoteNumber !== null,
      'the refund from the dashboard is booked',
    );
    expect(all[2]).toMatchObject({
      amount: 200n,
      origin: 'provider',
      full: true,
      endsAccess: true,
    });
    await untilAdminShows(
      at,
      receiptNumber,
      (shown) => paymentCard(shown, post.title).getByText('Erstattet', { exact: true }),
      'the admin sees it refunded',
    );
    await expect(main.getByText(/^Im Stripe-Dashboard am .+$/)).toBeVisible();
    await fan.page.goto(`${pageOrigin(creator.address)}/beitraege`);
    await expect(
      soldCard(fan.page, post.title).getByRole('button', { name: 'Freischalten' }),
    ).toBeVisible();
    await fan.page.goto('/bibliothek');
    row = orderRow(fan.page, receiptNumber);
    await expect(row.getByText('Erstattet', { exact: true })).toBeVisible();
    await expect(row.getByRole('link', { name: 'Gutschrift herunterladen' })).toHaveCount(2);

    const books = await booksOf(creator.creatorId);
    expect(books.unbalanced).toBe(0);
    expect(books.creatorPayable).toBe(0n);
    expect(books.kinds).toEqual(['payment', 'refund', 'refund']);
    await fan.page.context().close();
    await at.context().close();
  });

  test('a membership refunded in full ends at once', async ({ page, browser }) => {
    test.slow();
    const scene = await membershipScene(page, 'refund-member');
    const { creator, post } = scene;
    const fan = await newPerson(browser, 'refund-member-fan', page.viewportSize());
    const member = fan.page;
    await serveStripeJs(member.context());
    const membershipId = await joinOnPage(member, scene, scene.fan, 'card');
    await untilAera(member, membershipId, (seen) => seen.status === 'active', 'active');
    const paid = await paidMembership(membershipId);

    const admin = await adminOf(browser, page, 'refund-member-admin');
    const at = admin.page;
    const main = await lookUpPayment(at, paid.receiptNumber, LOOK_REASON);
    const card = paymentCard(main, 'Fan');
    await expect(card.getByText('Mitgliedschaft', { exact: true })).toBeVisible();
    await expect(factOf(main, 'Zeitraum')).toHaveText(/^.+ bis .+$/);
    await card.getByRole('button', { name: 'Erstatten' }).click();
    const dialog = at.getByRole('dialog', { name: 'Zahlung erstatten' });
    await expect(dialog.getByLabel(/^Betrag in CHF/)).toHaveValue('5.00');
    await expect(
      dialog.getByText(
        'Damit ist die ganze Zahlung erstattet. Zahlte sie den laufenden Zeitraum, endet die Mitgliedschaft sofort.',
      ),
    ).toBeVisible();
    await expectNoBlockingFindings(at);
    await dialog.getByLabel('Grund der Erstattung').fill(REFUND_REASON);
    await dialog.getByRole('button', { name: /^CHF\s5\.00 erstatten$/ }).click();
    await expect(dialog).toBeHidden();

    const [done] = await untilRefunds(
      paid.paymentId,
      (refunds) => refunds[0]?.status === 'succeeded' && refunds[0].creditNoteNumber !== null,
      'the refund is booked',
    );
    expect(done).toMatchObject({ amount: 500n, full: true, endsAccess: true });
    await untilAera(
      member,
      membershipId,
      (seen) => seen.status === 'canceled',
      'the membership ends',
    );
    // Stripe stops the subscription: nothing more is charged.
    await expect
      .poll(async () => (await standInState(member, membershipId)).status)
      .toBe('canceled');

    // The member's post is locked again; «Mitgliedschaften» keeps the refunded receipt.
    await member.goto(`${pageOrigin(creator.address)}/beitraege`);
    await expect(postCard(member, post.title).getByText(post.free)).toBeVisible();
    await expect(postCard(member, post.title).getByText(post.locked)).toHaveCount(0);
    await member.goto('/konto/mitgliedschaften');
    const ended = member.getByRole('region', { name: 'Beendet' });
    const mine = ended.getByRole('article', { name: creator.name });
    await expect(mine.getByText('Beendet', { exact: true })).toBeVisible();
    const show = mine.getByRole('button', { name: 'Belege zeigen' });
    await hydrated(show);
    await show.click();
    const receipts = mine.getByRole('list', { name: 'Belege' });
    await expect(receipts.getByText('Erstattet', { exact: true })).toBeVisible();
    const note = receipts.getByRole('link', { name: 'Gutschrift herunterladen' });
    const pdf = await member.request.get((await note.getAttribute('href')) ?? '');
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()['content-type']).toContain('application/pdf');
    await expectNoBlockingFindings(member);
    const mail = await mailText(fan.email, `Deine Erstattung von ${creator.name}`);
    expect(mail).toContain(
      `für deine Mitgliedschaft bei ${creator.name} in der Stufe «Fan» erstattet.`,
    );
    expect(mail).toContain(
      'Deine Mitgliedschaft ist deshalb beendet, und es wird nichts mehr abgebucht.',
    );

    const books = await booksOf(creator.creatorId);
    expect(books.unbalanced).toBe(0);
    expect(books.creatorPayable).toBe(0n);
    await member.context().close();
    await at.context().close();
  });

  test('a dispute locks the purchase; lost it stays locked, won it opens again', async ({
    page,
    browser,
  }) => {
    test.slow();
    const scene = await soldPostScene(page, 'refund-dispute');
    const { creator, post } = scene;
    const lost = await fanWhoBought(browser, page, scene, 'dispute-lost-fan');
    const won = await fanWhoBought(browser, page, scene, 'dispute-won-fan');
    const admin = await adminOf(browser, page, 'refund-dispute-admin');
    const at = admin.page;

    // The bank of the first fan disputes: Stripe withdraws the money and its fee.
    const first = await openDispute(page, lost.paid.paymentIntent);
    const withdrawn = await untilDispute(
      lost.paid.paymentId,
      (dispute) => dispute.withdrawn && dispute.fee !== null,
      'the withdrawal is booked',
    );
    expect(withdrawn).toMatchObject({
      providerStatus: 'needs_response',
      outcome: null,
      fee: 1500n,
    });
    await lost.page.goto(`${pageOrigin(creator.address)}/beitraege`);
    await expect(
      soldCard(lost.page, post.title).getByRole('button', { name: 'Freischalten' }),
    ).toBeVisible();
    const creatorMail = await mailText(
      creator.email,
      `Eine Zahlung an ${creator.name} wurde zurückgebucht`,
    );
    expect(creatorMail).toContain(`Sie war für «${post.title}»`);
    expect(creatorMail).toContain('Der Kauf ist für die Person gesperrt.');

    // An open dispute holds the money: the admin cannot refund it.
    let main = await lookUpPayment(at, lost.paid.receiptNumber, LOOK_REASON);
    let card = paymentCard(main, post.title);
    await expect(card.getByText('Rückbuchung offen', { exact: true })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Erstatten' })).toBeDisabled();
    await expect(
      card.getByText(
        'Eine offene Rückbuchung hält das Geld. Erstatten geht erst, wenn sie entschieden ist.',
      ),
    ).toBeVisible();
    await expect(main.getByText('Stripe hat das Geld abgezogen.')).toBeVisible();
    await expect(main.getByText(/^Gebühr der Rückbuchung: CHF\s15\.00$/)).toBeVisible();
    await expectNoBlockingFindings(at);

    // Lost: the money stays gone, the purchase stays locked.
    await closeDispute(page, first.id, 'lost');
    await untilDispute(lost.paid.paymentId, (dispute) => dispute.outcome === 'lost', 'lost');
    await untilAdminShows(
      at,
      lost.paid.receiptNumber,
      (shown) => paymentCard(shown, post.title).getByText('Rückbuchung verloren', { exact: true }),
      'the admin sees it lost',
    );
    await lost.page.reload();
    await expect(
      soldCard(lost.page, post.title).getByRole('button', { name: 'Freischalten' }),
    ).toBeVisible();

    // The second fan's bank disputes too, and Aera wins: the purchase opens again.
    const second = await openDispute(page, won.paid.paymentIntent);
    await untilDispute(won.paid.paymentId, (dispute) => dispute.withdrawn, 'withdrawn');
    await won.page.goto(`${pageOrigin(creator.address)}/beitraege`);
    await expect(
      soldCard(won.page, post.title).getByRole('button', { name: 'Freischalten' }),
    ).toBeVisible();
    await closeDispute(page, second.id, 'won');
    const decided = await untilDispute(
      won.paid.paymentId,
      (dispute) => dispute.outcome === 'won',
      'won',
    );
    expect(decided.recoveries.every((recovery) => recovery.status === 'lifted')).toBe(true);
    await expect
      .poll(async () => {
        await won.page.reload();
        return soldCard(won.page, post.title).getByText(post.locked).isVisible();
      })
      .toBe(true);
    main = await lookUpPayment(at, won.paid.receiptNumber, LOOK_REASON);
    card = paymentCard(main, post.title);
    await expect(card.getByText('Rückbuchung gewonnen', { exact: true })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Erstatten' })).toBeEnabled();

    // The books: each booking adds up to zero. The lost payment's share is
    // gone; the won one is owed to the creator again.
    const books = await booksOf(creator.creatorId);
    expect(books.unbalanced).toBe(0);
    expect(books.creatorPayable).toBe(await shareOf(won.paid.paymentId));
    expect(books.kinds.filter((kind) => kind === 'payment')).toHaveLength(2);
    expect(books.kinds).toContain('reversal');
    await lost.page.context().close();
    await won.page.context().close();
    await at.context().close();
  });
});
