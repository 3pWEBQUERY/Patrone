import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { hydrated } from './support/hydration';
import { mailText } from './support/mail';
import {
  buyPost,
  dashboardRefund,
  openDispute,
  paidOrder,
  soldPostScene,
  untilDispute,
  untilRefunds,
  type SoldPostScene,
} from './support/reversals';
import { makeStaff, newPerson, openAdminArea, type Staff } from './support/staff';
// Not a React hook: the alias keeps the hooks rule off the helpers below.
import { useStripeStandIn as serveStripeJs } from './support/stripe-js';

/**
 * The platform's control over payouts (BAUPLAN section 27; PRD A-1, A-4,
 * A-6, A-8; F-75): a page with its first payment waits for a short look
 * before its first transfer, and the moderation releases it; an admin holds
 * and releases a page's payouts from the support view, the owner gets the
 * reason by e-mail and reads it in the studio; the admin sees disputes,
 * refunds, suspected fraud and held pages across all pages and the
 * platform's figures. Stripe is the local stand-in of apps/api/test.
 */

const SUPPORT = 'hilfe@aera.test';
const HOLD_REASON = 'Mehrere Rückbuchungen in kurzer Zeit. Wir klären das mit dir.';
const RELEASE_REASON = 'Geklärt am Telefon, die Zahlungen sind in Ordnung.';

/** Staff with a second factor, in a context the size of `like`. */
async function staffOf(
  browser: Browser,
  like: Page,
  label: string,
  role: 'admin' | 'moderator',
): Promise<Staff> {
  const person = await newPerson(browser, label, like.viewportSize());
  return makeStaff(person.page, person.email, role);
}

/** A page that sold its post once: the first payment opens the review. */
async function soldOnce(browser: Browser, page: Page, label: string) {
  const scene = await soldPostScene(page, label);
  const fan = await newPerson(browser, `${label}-fan`, page.viewportSize());
  await serveStripeJs(fan.page.context());
  const orderId = await buyPost(fan.page, scene);
  const paid = await paidOrder(orderId);
  await fan.page.context().close();
  return { scene, paid };
}

function heading(page: Page, name: string): Locator {
  return page.getByRole('heading', { level: 1, name, exact: true });
}

/**
 * The link to a page in a card's table: other tests add rows too, so it
 * loads more until the page shows.
 */
async function linkInCard(card: Locator, name: string): Promise<Locator> {
  const link = card.getByRole('link', { name, exact: true });
  // The table, or the card's empty state («Keine Seite …»); a cell such as
  // «Keine Überweisung fällig» is part of the table.
  await expect(card.getByRole('table').or(card.getByText(/^Keine Seite /))).toBeVisible();
  for (let round = 0; round < 30 && !(await link.isVisible()); round += 1) {
    const more = card.getByRole('button', { name: 'Mehr laden' });
    if (!(await more.isVisible())) break;
    const rows = await card.getByRole('row').count();
    await hydrated(more);
    await more.click();
    await expect.poll(() => card.getByRole('row').count()).toBeGreaterThan(rows);
  }
  await expect(link).toBeVisible();
  return link;
}

/**
 * Axe on an admin view. A tab change streams the page's metadata after the
 * view, so the check waits for the title the view settles on.
 */
async function adminAxe(at: Page): Promise<void> {
  await expect(at).toHaveTitle('Admin – Aera');
  await expectNoBlockingFindings(at);
}

/** The studio's income as the person who owns the page sees it. */
async function income(page: Page): Promise<void> {
  await page.goto('/studio/einnahmen');
  await expect(heading(page, 'Einnahmen')).toBeVisible();
}

/** Looks the account of the page up in the support view. */
async function lookUp(at: Page, scene: SoldPostScene): Promise<Locator> {
  await at.goto('/admin');
  await openAdminArea(at, 'Support');
  await at.getByRole('textbox', { name: 'Konto' }).fill(scene.creator.email);
  await at.getByLabel('Grund der Einsicht').fill('Rückfrage zur Auszahlung');
  const look = at.getByRole('button', { name: 'Konto ansehen' });
  await hydrated(look);
  await look.click();
  const pages = at.getByRole('region', { name: 'Seiten' });
  await expect(pages.getByRole('heading', { name: 'Stand der Auszahlung' })).toBeVisible();
  return pages;
}

/** «Auszahlung anhalten» or «Auszahlung freigeben» with a reason. */
async function decide(at: Page, pages: Locator, action: 'hold' | 'release', reason: string) {
  const name = action === 'hold' ? 'Auszahlung anhalten' : 'Auszahlung freigeben';
  await pages.getByRole('button', { name }).click();
  const dialog = at.getByRole('dialog', { name });
  await dialog.getByLabel('Begründung').fill(reason);
  await dialog.getByRole('button', { name: action === 'hold' ? 'Anhalten' : 'Freigeben' }).click();
  await expect(dialog).toBeHidden();
  await expect(
    at.getByText(
      action === 'hold'
        ? /^Auszahlung angehalten\. Die Person hat eine E-Mail bekommen\./
        : /^Auszahlung freigegeben\. Die Person hat eine E-Mail bekommen\./,
    ),
  ).toBeVisible();
}

test.describe('Auszahlungskontrolle', () => {
  test('the moderation looks at a page before its first payout and releases it (A-1)', async ({
    page,
    browser,
  }) => {
    test.slow();
    const { scene } = await soldOnce(browser, page, 'review-first');
    const { creator, post } = scene;

    // The owner learns that a short look comes before the first payout.
    await income(page);
    await expect(
      page.getByText('Vor der ersten Auszahlung schauen wir uns deine Seite kurz an.'),
    ).toBeVisible();

    const moderator = await staffOf(browser, page, 'review-first-mod', 'moderator');
    const at = moderator.page;
    await at.goto('/admin');
    await expect(heading(at, 'Warteschlange')).toBeVisible();
    const card = at.getByRole('region', { name: 'Vor der ersten Auszahlung' });
    await (await linkInCard(card, creator.name)).click();
    await expect(heading(at, 'Sichtung vor der ersten Auszahlung')).toBeVisible();
    await expect(at.getByRole('region', { name: creator.name })).toBeVisible();
    const payments = at.getByRole('region', { name: 'Zahlungen' });
    await expect(payments.getByText('1 Zahlung', { exact: true })).toBeVisible();
    await expect(payments.getByText('CHF 3.00', { exact: true })).toBeVisible();
    const decision = at.getByRole('region', { name: 'Entscheiden' });
    await expect(decision.getByText('Sichtung offen', { exact: true })).toBeVisible();
    await expect(decision.getByText('Noch nicht gesichtet', { exact: true })).toBeVisible();
    // Holding is the admin's; the moderation only releases.
    await expect(decision.getByRole('button', { name: 'Auszahlung anhalten' })).toHaveCount(0);
    await adminAxe(at);

    // The post, the locked part included, through the one access check.
    await at
      .getByRole('region', { name: 'Beiträge' })
      .getByRole('button', { name: `Inhalt prüfen: ${post.title}` })
      .click();
    await expect(at.getByRole('region', { name: 'Prüfung' }).getByText(post.locked)).toBeVisible();

    const release = decision.getByRole('button', { name: 'Freigeben', exact: true });
    await hydrated(release);
    await release.click();
    const dialog = at.getByRole('dialog', { name: 'Seite freigeben?' });
    await dialog.getByRole('button', { name: 'Freigeben', exact: true }).click();
    await expect(
      at.getByText('Seite freigegeben. Die Überweisungen gehen beim nächsten Lauf hinaus.'),
    ).toBeVisible();
    await expect(heading(at, 'Warteschlange')).toBeVisible();
    await expect(at).toHaveURL(/\/admin$/);

    // Nothing is left to decide: the view closes to staff again.
    await at.goto(`/admin?auszahlung=${creator.creatorId}`);
    await expect(
      at.getByText(
        'Hier ist nichts mehr zu entscheiden. Die Seite ist freigegeben, und ihre Auszahlungen sind nicht angehalten.',
      ),
    ).toBeVisible();

    // The owner's income no longer says the transfers wait.
    await income(page);
    await expect(
      page.getByText('Vor der ersten Auszahlung schauen wir uns deine Seite kurz an.'),
    ).toHaveCount(0);
    await at.context().close();
  });

  test('an admin holds payouts with a reason the owner reads, and releases them (A-4)', async ({
    page,
    browser,
  }) => {
    test.slow();
    const { scene } = await soldOnce(browser, page, 'hold-payouts');
    const { creator } = scene;
    const admin = await staffOf(browser, page, 'hold-payouts-admin', 'admin');
    const at = admin.page;

    const pages = await lookUp(at, scene);
    await expect(pages.getByText('Sichtung offen', { exact: true })).toBeVisible();
    await decide(at, pages, 'hold', HOLD_REASON);
    // Holding also completes the review; the page shows the hold and its reason.
    await expect(pages.getByText('Angehalten', { exact: true }).first()).toBeVisible();
    await expect(pages.getByText(`Begründung: ${HOLD_REASON}`)).toBeVisible();
    await expect(pages.getByText(/^Gesichtet am /)).toBeVisible();
    await expect(pages.getByRole('button', { name: 'Auszahlung freigeben' })).toBeVisible();
    await adminAxe(at);

    // The owner gets the reason by e-mail and reads it in the studio.
    const held = await mailText(creator.email, 'sind angehalten');
    expect(held).toContain(HOLD_REASON);
    await income(page);
    await expect(page.getByText('Deine Auszahlungen sind angehalten')).toBeVisible();
    await expect(page.getByText(`Begründung: ${HOLD_REASON}`)).toBeVisible();
    await expect(page.getByRole('link', { name: SUPPORT })).toHaveAttribute(
      'href',
      `mailto:${SUPPORT}`,
    );
    await expect(
      page.getByText('Was schon auf deinem Stripe-Konto liegt, zahlt Stripe weiter aus.'),
    ).toBeVisible();
    await expectNoBlockingFindings(page);

    // «Angehalten» across all pages leads to the decision.
    await openAdminArea(at, 'Zahlungen');
    await at
      .getByRole('navigation', { name: 'Ansichten der Zahlungen' })
      .getByRole('link', { name: 'Angehalten' })
      .click();
    await expect(at).toHaveURL(/\/admin\/zahlungen\/angehalten$/);
    const heldCard = at.getByRole('region', { name: 'Angehalten', exact: true });
    const openDecision = `${creator.name}: Entscheid öffnen`;
    await linkInCard(heldCard, openDecision);
    const heldRow = heldCard.getByRole('row').filter({
      has: at.getByRole('link', { name: openDecision, exact: true }),
    });
    await expect(heldRow.getByText(HOLD_REASON)).toBeVisible();
    await adminAxe(at);

    // Released again: the owner is told, the studio note is gone.
    const again = await lookUp(at, scene);
    await decide(at, again, 'release', RELEASE_REASON);
    await expect(again.getByRole('button', { name: 'Auszahlung anhalten' })).toBeVisible();
    await expect(again.getByText('Gehen hinaus', { exact: true })).toBeVisible();
    expect(await mailText(creator.email, 'sind wieder freigegeben')).toContain(RELEASE_REASON);
    await income(page);
    await expect(page.getByText('Deine Auszahlungen sind angehalten')).toHaveCount(0);
    await at.context().close();
  });

  test('the admin sees disputes, refunds and the platform figures across pages (A-6, A-8)', async ({
    page,
    browser,
  }) => {
    test.slow();
    const { scene, paid } = await soldOnce(browser, page, 'overviews');
    // A part refunded in Stripe's dashboard, then the fan's bank disputes the payment.
    await dashboardRefund(page, paid.paymentIntent, 100);
    await untilRefunds(paid.paymentId, (refunds) => refunds.length === 1, 'refund booked');
    await openDispute(page, paid.paymentIntent);
    await untilDispute(paid.paymentId, () => true, 'dispute booked');

    const admin = await staffOf(browser, page, 'overviews-admin', 'admin');
    const at = admin.page;
    await at.goto('/admin');
    await openAdminArea(at, 'Zahlungen');
    const tabs = at.getByRole('navigation', { name: 'Ansichten der Zahlungen' });
    await expect(tabs.getByRole('link', { name: 'Zahlung finden' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    const number = paid.receiptNumber;
    // Each row names its page and leads to its payment.
    const paymentLink = at.getByRole('link', {
      name: `Zahlung ansehen: ${scene.creator.name}`,
      exact: true,
    });

    for (const [tab, path] of [
      ['Rückbuchungen', 'rueckbuchungen'],
      ['Erstattungen', 'erstattungen'],
      ['Betrugsverdacht', 'betrugsverdacht'],
    ] as const) {
      await tabs.getByRole('link', { name: tab }).click();
      await expect(at).toHaveURL(new RegExp(`/admin/zahlungen/${path}$`));
      await expect(tabs.getByRole('link', { name: tab })).toHaveAttribute('aria-current', 'page');
      // The newest come first: this page's row is on the first page of the list.
      const row = at.getByRole('row').filter({ has: paymentLink }).first();
      await expect(row).toBeVisible();
      await adminAxe(at);
      if (tab === 'Erstattungen') await expect(row.getByText('CHF 1.00')).toBeVisible();
    }

    // A row leads to the payment, found by its receipt number.
    await paymentLink.first().click();
    await expect(at).toHaveURL(new RegExp(`/admin/zahlungen\\?nummer=${number}$`));
    // The number is filled in; every look still needs its reason for the log.
    await expect(at.getByLabel('Nummer', { exact: true })).toHaveValue(number);
    await at.getByLabel('Grund der Einsicht').fill('Rückbuchung prüfen');
    const look = at.getByRole('button', { name: 'Zahlung ansehen' });
    await hydrated(look);
    await look.click();
    await expect(at.getByRole('region', { name: scene.post.title, exact: true })).toBeVisible();

    // The platform's figures, straight from the ledger.
    await openAdminArea(at, 'Kennzahlen');
    const figures = at.getByRole('main');
    await expect(figures.getByText(/^Stand /)).toBeVisible();
    await expect(figures.getByText('Zahlungsvolumen', { exact: true }).first()).toBeVisible();
    const currencies = at.getByRole('region', { name: 'Je Währung' });
    await expect(currencies.getByRole('rowheader', { name: 'CHF', exact: true })).toBeVisible();
    await adminAxe(at);
    const window = figures.getByText(/^\d{2}\.\d{2}\.\d{4} bis \d{2}\.\d{2}\.\d{4}$/);
    const thirty = await window.innerText();
    const week = figures.getByRole('radio', { name: '7 Tage', exact: true });
    await hydrated(week);
    await week.check();
    await expect(window).not.toHaveText(thirty);
    await expect(currencies.getByRole('rowheader', { name: 'CHF', exact: true })).toBeVisible();
    await at.context().close();
  });
});
