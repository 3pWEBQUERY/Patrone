import { readFile } from 'node:fs/promises';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { hydrated } from './support/hydration';
import {
  chfPlain,
  chfText,
  contentOf,
  csvAmount,
  ledgerBookingsOf,
  membershipsOf,
  parseCsv,
  sellPost,
  zurichDay,
  type LedgerBooking,
} from './support/income';
import { joinOnPage, membershipScene, untilAera } from './support/memberships';
import {
  booksOf,
  buyPost,
  dashboardRefund,
  paidMembership,
  paidOrder,
  untilRefunds,
  type PaidOrder,
  type SoldPostScene,
} from './support/reversals';
import { newPerson } from './support/staff';
// Not a React hook: the alias keeps the hooks rule off the helpers below.
import { useStripeStandIn as serveStripeJs } from './support/stripe-js';

/**
 * Income, insights and exports (BAUPLAN section 23, criteria 8 and 14): two
 * fans buy a post, one joins a tier, one purchase is refunded in part from
 * Stripe's dashboard. The studio shows each booking with gross, fees and net
 * as the ledger holds it, and every booking adds up to zero; the figures of
 * the start, the income and the insights are the ledger's; the payments,
 * members and content exports hold what the database holds. Stripe is the
 * local stand-in of apps/api/test/e2e-stripe.ts; the worker takes its events
 * up.
 */

/** The studio's navigation as the screen shows it: the side wide, the dock narrow. */
const navigation = (page: Page) => page.getByRole('navigation', { name: 'Studio' });
const DOCKED = ['Start', 'Inhalte', 'Mitglieder', 'Einnahmen'];

async function go(page: Page, name: string): Promise<void> {
  const link = navigation(page).getByRole('link', { name, exact: true });
  if ((page.viewportSize()?.width ?? 1440) > 900 || DOCKED.includes(name)) {
    await link.click();
  } else {
    await navigation(page).getByRole('button', { name: 'Mehr' }).click();
    const more = page.getByRole('dialog', { name: 'Mehr' });
    await more.getByRole('link', { name, exact: true }).click();
    await expect(more).toBeHidden();
  }
  await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeFocused();
}

/**
 * A key figure of the studio by its label: the label's box holds the value.
 * The key figures come first; a card below may carry the same title.
 */
const kpi = (page: Page, label: string | RegExp) =>
  page
    .getByText(label, { exact: typeof label === 'string' })
    .first()
    .locator('..');

const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

const sum = (bookings: readonly LedgerBooking[], pick: (one: LedgerBooking) => bigint) =>
  bookings.reduce((total, one) => total + pick(one), 0n);

/** «CHF 11.00» for toContainText, which reads any space as one. */
const chf = chfPlain;

/** The cells of a booking's row by the table's column headers. */
async function rowCells(table: Locator, id: string): Promise<Map<string, Locator>> {
  const headers = (await table.locator('thead th').allTextContents()).map((text) => text.trim());
  const row = table.locator(`tbody tr[data-row="${id}"]`);
  await expect(row, `the row of booking ${id}`).toHaveCount(1);
  return new Map(headers.map((header, at) => [header, row.locator('td').nth(at)]));
}

/** A fan who signs up and buys the post with a card. */
async function buyer(browser: Browser, like: Page, scene: SoldPostScene, label: string) {
  const fan = await newPerson(browser, label, like.viewportSize());
  await serveStripeJs(fan.page.context());
  const orderId = await buyPost(fan.page, scene);
  const paid = await paidOrder(orderId);
  return { ...fan, paid };
}

/** For a value the test has just checked to be there. */
function fail(): never {
  throw new Error('missing');
}

test.describe('Einnahmen', () => {
  test('criterion 8: the studio shows each payment as the ledger booked it', async ({
    page,
    browser,
  }) => {
    test.slow();
    const scene = await membershipScene(page, 'income');
    const { creator } = scene;
    const sold: SoldPostScene = { creator, post: await sellPost(page, creator) };

    // Two purchases of the post and a membership, all with a card.
    const first = await buyer(browser, page, sold, 'income-buyer-a');
    const second = await buyer(browser, page, sold, 'income-buyer-b');
    const member = await newPerson(browser, 'income-member', page.viewportSize());
    await serveStripeJs(member.page.context());
    const membershipId = await joinOnPage(member.page, scene, scene.fan, 'card');
    await untilAera(member.page, membershipId, (seen) => seen.status === 'active', 'active');
    const joined: PaidOrder = await paidMembership(membershipId);

    // CHF 1 of the second purchase back, from Stripe's dashboard.
    const refund = await dashboardRefund(page, second.paid.paymentIntent, 100);
    expect(refund).toMatchObject({ amount: 100, status: 'succeeded' });
    await untilRefunds(
      second.paid.paymentId,
      (refunds) => refunds[0]?.status === 'succeeded' && refunds[0].creditNoteNumber !== null,
      'the part refunded is booked',
    );
    await expect
      .poll(async () => (await booksOf(creator.creatorId)).kinds.filter((k) => k === 'refund'))
      .toEqual(['refund']);

    // The ledger: four bookings, each adding up to zero, and each figure
    // splits the gross into tax, fees and the creator's share.
    const books = await booksOf(creator.creatorId);
    expect(books.unbalanced).toBe(0);
    const ledger = await ledgerBookingsOf(creator.creatorId);
    expect(ledger.map((one) => one.kind).sort()).toEqual([
      'payment',
      'payment',
      'payment',
      'refund',
    ]);
    for (const one of ledger) {
      expect(one.balance, `booking ${one.id} adds up to zero`).toBe(0n);
      expect(one.currency).toBe('CHF');
      expect(one.tax + one.paymentFee + one.platformFee + one.net).toBe(one.gross);
    }
    const payments = ledger.filter((one) => one.kind === 'payment');
    const refundBooking = ledger.find((one) => one.kind === 'refund') ?? fail();
    expect(refundBooking.gross).toBe(-100n);
    expect(sum(payments, (one) => one.gross)).toBe(300n + 300n + 500n);
    const byPayment = new Map(payments.map((one) => [one.id, one] as const));
    const bookingOf = (paid: PaidOrder) => byPayment.get(paid.paymentId) ?? fail();

    // Start: the revenue of today and the month is gross, a refund does
    // not lower it (F-70, point 3); the new member; the latest payments.
    const today = zurichDay(new Date());
    const revenueToday = sum(
      payments.filter((one) => zurichDay(one.bookedAt) === today),
      (one) => one.gross,
    );
    await page.goto('/studio');
    await expect(
      page.getByRole('heading', { level: 1, name: /^Guten (Morgen|Tag|Abend), / }),
    ).toBeVisible();
    await expect(kpi(page, 'Umsatz heute')).toContainText(chf(revenueToday));
    await expect(kpi(page, /^Umsatz im /)).toContainText(chf(sum(payments, (one) => one.gross)));
    await expect(kpi(page, 'Neue Mitglieder')).toContainText('1');
    await expect(kpi(page, 'Neue Mitglieder')).toContainText('diese Woche');
    // Nothing yesterday: no comparison (F-87). The chart of the recurring revenue.
    await expect(kpi(page, 'Umsatz heute')).not.toContainText('gegenüber gestern');
    await expect(
      page
        .getByRole('region', { name: 'Wiederkehrender Monatsumsatz', exact: true })
        .locator('[data-chart]'),
    ).toBeVisible();
    const recent = page.locator('table[data-recent-payments] tbody tr');
    await expect(recent).toHaveCount(3);
    await expect(recent.filter({ hasText: member.email })).toContainText('Mitgliedschaft: Fan');
    await expect(recent.filter({ hasText: first.email })).toContainText(
      `Einzelkauf: ${sold.post.title}`,
    );
    await expectNoBlockingFindings(page);

    // «Alle Einnahmen» leads to the income.
    await page.getByRole('button', { name: 'Alle Einnahmen' }).click();
    await expect(page).toHaveURL(/\/studio\/einnahmen$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Einnahmen', exact: true }),
    ).toBeVisible();

    // Income: the net of the month after every fee and refund; the balance
    // is the creator's money, at Aera or at Stripe (the stand-in's account
    // holds nothing: it moves no money on), nothing paid out yet.
    const net = sum(ledger, (one) => one.net);
    await expect(kpi(page, /^Netto im /)).toContainText(chf(net));
    await expect(kpi(page, 'Saldo')).toContainText(chf(net));
    await expect(kpi(page, 'Saldo')).toContainText('seit der letzten Auszahlung');

    // Every booking in its row, with the ledger's gross, fees and net.
    const table = page.locator('table[data-income]');
    await expect(table.locator('tbody tr')).toHaveCount(4);
    const headers = (await table.locator('thead th').allTextContents()).map((text) => text.trim());
    const hasTax = ledger.some((one) => one.tax !== 0n);
    expect(headers).toEqual([
      'Datum',
      'Fan',
      'Art',
      'Brutto',
      ...(hasTax ? ['Steuer'] : []),
      'Zahlungsgebühr',
      'Plattformgebühr',
      'Netto',
    ]);
    for (const one of ledger) {
      const cells = await rowCells(table, one.id);
      await expect(cells.get('Brutto') ?? fail()).toHaveText(chfText(one.gross));
      if (hasTax) await expect(cells.get('Steuer') ?? fail()).toHaveText(chfText(one.tax));
      await expect(cells.get('Zahlungsgebühr') ?? fail()).toHaveText(chfText(one.paymentFee));
      await expect(cells.get('Plattformgebühr') ?? fail()).toHaveText(chfText(one.platformFee));
      await expect(cells.get('Netto') ?? fail()).toHaveText(chfText(one.net));
    }
    const refunded = await rowCells(table, bookingOf(second.paid).id);
    await expect(refunded.get('Art') ?? fail()).toContainText('Teilweise erstattet');
    const refundRow = await rowCells(table, refundBooking.id);
    await expect(refundRow.get('Art') ?? fail()).toContainText('Erstattung');
    await expect(refundRow.get('Fan') ?? fail()).toContainText(second.email);
    await expectNoBlockingFindings(page);

    // A payment's dialog: the gross and what comes off it, the receipt.
    const paidPost = bookingOf(second.paid);
    const open = (refunded.get('Fan') ?? fail()).getByRole('button', { name: second.email });
    await hydrated(open);
    await open.click();
    const dialog = page.getByRole('dialog', { name: `Einzelkauf: ${sold.post.title}` });
    await expect(dialog).toBeVisible();
    const figure = (label: string) =>
      dialog
        .locator('[data-payment-figures] tr')
        .filter({ has: page.getByText(label, { exact: true }) })
        .locator('td')
        .last();
    await expect(figure('Brutto')).toHaveText(chfText(paidPost.gross));
    await expect(figure('Zahlungsgebühr')).toHaveText(chfText(-paidPost.paymentFee));
    await expect(figure('Plattformgebühr')).toHaveText(chfText(-paidPost.platformFee));
    await expect(figure('Netto für dich')).toHaveText(chfText(paidPost.net));
    await expect(dialog.getByText('Teilweise erstattet.')).toBeVisible();
    await expect(dialog.getByText(second.paid.receiptNumber, { exact: true })).toBeVisible();
    await expectNoBlockingFindings(page);
    // The action at the foot, not the cross in the corner.
    await dialog.getByRole('button', { name: 'Schliessen' }).last().click();
    await expect(dialog).toBeHidden();
    await expect(open).toBeFocused();

    // The chips: memberships alone.
    await page.getByRole('radio', { name: 'Mitgliedschaft', exact: true }).check();
    await expect(table.locator('tbody tr')).toHaveCount(1);
    await expect(table.locator(`tbody tr[data-row="${bookingOf(joined).id}"]`)).toBeVisible();
    await page.getByRole('radio', { name: 'Alle', exact: true }).check();
    await expect(table.locator('tbody tr')).toHaveCount(4);

    // Insights: one member at CHF 5, no churn to tell yet, nothing saved;
    // revenue by kind over 30 days and by post, gross.
    await go(page, 'Auswertungen');
    await expect(kpi(page, 'Wiederkehrender Monatsumsatz')).toContainText(chf(500n));
    await expect(kpi(page, 'Wiederkehrender Monatsumsatz')).toContainText('1 aktives Mitglied');
    await expect(kpi(page, 'Kündigungsrate')).toContainText('–');
    await expect(kpi(page, 'Gerettete Zahlungen')).toContainText(chf(0n));
    await expect(kpi(page, 'Umsatz pro Mitglied')).toContainText(chf(500n));
    // From a visit to a membership (F-87): the fans came to the page, one
    // opened the checkout and became a member.
    const funnel = page
      .getByRole('region', { name: 'Vom Besuch zum Mitglied', exact: true })
      .locator('[data-meters] li');
    await expect(funnel).toHaveCount(4);
    await expect(page.getByRole('img', { name: 'Kasse geöffnet: 1' })).toBeVisible();
    await expect(page.getByRole('img', { name: 'Mitglied geworden: 1' })).toBeVisible();
    const visits = Number(
      (await funnel.first().locator('span').last().textContent())?.replace(/\D/g, ''),
    );
    expect(visits).toBeGreaterThanOrEqual(1);
    const chart = page.locator('[data-chart]');
    await expect(chart).toBeVisible();
    await expect(chart.getByRole('button')).toHaveCount(6);
    await expect(chart.getByRole('button').last()).toHaveAccessibleName(
      new RegExp(`: ${chfText(500n).source.slice(1)}`),
    );
    await expect(
      page.getByRole('img', { name: /^Einzelkauf, \d+ % Anteil: CHF\s6\.00$/ }),
    ).toBeVisible();
    await expect(
      page.getByRole('img', { name: /^Mitgliedschaft, \d+ % Anteil: CHF\s5\.00$/ }),
    ).toBeVisible();
    const byPost = page.locator('table[data-by-post] tbody tr');
    await expect(byPost).toHaveCount(1);
    await expect(byPost).toContainText(sold.post.title);
    // Views (F-72): the buyers saw the preview on the page before they bought;
    // how many cards a screen shows decides the exact count.
    const views = Number(await byPost.locator('td').nth(1).textContent());
    expect(views).toBeGreaterThanOrEqual(2);
    await expect(byPost.locator('td').nth(2)).toHaveText('2');
    await expect(byPost.locator('td').nth(3)).toHaveText(/^\d{1,3}[.,]\d\s?%$/);
    await expect(byPost.locator('td').nth(4)).toHaveText(chfText(600n));
    await expectNoBlockingFindings(page);

    // Criterion 14: the payments export holds every booking once, as the
    // ledger has it; the members and content exports what the database holds.
    await go(page, 'Einstellungen');
    const paymentsCsv = page.waitForEvent('download');
    await page.getByRole('link', { name: 'CSV laden: Zahlungen exportieren' }).click();
    const paymentsFile = await paymentsCsv;
    expect(paymentsFile.suggestedFilename()).toMatch(
      /^aera-zahlungen-alle-\d{4}-\d{2}-\d{2}\.csv$/,
    );
    await expect(toast(page, 'Export gestartet.')).toBeVisible();
    const [head, ...rows] = parseCsv(await readFile(await paymentsFile.path(), 'utf8'));
    expect(head).toEqual([
      'Gebucht am',
      'Bezahlt am',
      'Belegnummer',
      'Art',
      'Fan',
      'Gegenstand',
      'Währung',
      'Brutto',
      'Steuer',
      'Zahlungsgebühr',
      'Plattformgebühr',
      'Netto',
      'Zahlungsart',
      'Kennung bei Stripe',
    ]);
    expect(rows).toHaveLength(ledger.length);
    // The oldest first, as the ledger booked them, with the same figures.
    rows.forEach((row, at) => {
      const one = ledger[at] ?? fail();
      expect(row[0]).toBe(zurichDay(one.bookedAt));
      expect(row[6]).toBe(one.currency);
      expect(row.slice(7, 12)).toEqual(
        [one.gross, one.tax, one.paymentFee, one.platformFee, one.net].map(csvAmount),
      );
    });
    const rowOf = (paid: PaidOrder) =>
      rows.filter((row) => row[2] === paid.receiptNumber && row[13] === paid.paymentIntent);
    for (const paid of [first.paid, second.paid, joined]) expect(rowOf(paid)).toHaveLength(1);
    expect(rowOf(joined)[0]?.[5]).toBe('Mitgliedschaft: Fan');
    expect(rowOf(first.paid)[0]?.[4]).toBe(first.email);
    const refundRows = rows.filter((row) => row[3] === 'Erstattung');
    expect(refundRows).toHaveLength(1);
    expect(refundRows[0]?.[4]).toBe(second.email);
    const column = (at: number) =>
      rows.reduce((total, row) => total + BigInt(Math.round(Number(row[at]) * 100)), 0n);
    expect(column(7)).toBe(sum(ledger, (one) => one.gross));
    expect(column(11)).toBe(net);

    const membersCsv = page.waitForEvent('download');
    await page.getByRole('link', { name: 'CSV laden: Mitglieder exportieren' }).click();
    const memberRows = parseCsv(await readFile(await (await membersCsv).path(), 'utf8')).slice(1);
    const memberships = await membershipsOf(creator.creatorId);
    expect(memberRows).toHaveLength(memberships.length);
    expect(memberships).toEqual([{ email: member.email, tier: 'Fan', status: 'active' }]);
    // Name (none chosen, F-46), e-mail, tier, since, status.
    expect(memberRows[0]?.slice(0, 3)).toEqual(['', member.email, 'Fan']);
    expect(memberRows[0]?.[4]).toBe('Aktiv');

    const contentJson = page.waitForEvent('download');
    await page.getByRole('link', { name: 'JSON laden: Inhalte exportieren' }).click();
    const content = JSON.parse(await readFile(await (await contentJson).path(), 'utf8')) as {
      posts: { id: string }[];
      tiers: { id: string }[];
    };
    const stored = await contentOf(creator.creatorId);
    expect(content.posts.map((post) => post.id).sort()).toEqual(stored.posts);
    expect(content.tiers.map((tier) => tier.id).sort()).toEqual(stored.tiers);
    expect(stored.posts).toContain(sold.post.id);

    await Promise.all(
      [first.page, second.page, member.page].map((other) => other.context().close()),
    );
  });
});
