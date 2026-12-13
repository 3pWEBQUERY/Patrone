import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { hydrated } from '../support/hydration';
import {
  buyPost,
  dashboardRefund,
  openDispute,
  paidOrder,
  soldPostScene,
  untilDispute,
  untilRefunds,
} from '../support/reversals';
import { makeStaff, newPerson, openAdminArea } from '../support/staff';
// Not a React hook: the alias keeps the hooks rule off this file.
import { useStripeStandIn as serveStripeJs } from '../support/stripe-js';
import { photoFolder } from './prototypes';

/**
 * Photos for docs/berichte/27-auszahlungskontrolle.md at 390 and 1440 px.
 * No prototype shows the admin area: the queue with the pages before their
 * first payout, the review, holding from the support view, the payment
 * overviews and the figures show Aera alone, and so does the studio's note
 * on held payouts. Run with
 * `pnpm --filter @aera/web report:photos auszahlungskontrolle`.
 */

const out = photoFolder('27-auszahlungskontrolle');
const HIDE_TOASTS = '[class*="Toast-module__"]{visibility:hidden !important}';
const HOLD_REASON = 'Mehrere Rückbuchungen in kurzer Zeit. Wir klären das mit dir.';

const widthOf = (info: { project: { use: { viewport?: { width: number } | null } } }) =>
  info.project.use.viewport?.width ?? 0;

/**
 * The page, the window only (for lists that the test data makes long, and
 * with the dock at 390 px), or one element of it in a window tall enough
 * that it is whole.
 */
async function alone(page: Page, name: string, width: number, element?: Locator | 'window') {
  const size = page.viewportSize();
  const part = element === 'window' ? undefined : element;
  if (part && size !== null) await page.setViewportSize({ width: size.width, height: 3000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  const options = { path: `${out}${name}-${width}-aera.jpg`, type: 'jpeg', quality: 82 } as const;
  if (part) await part.screenshot({ ...options, caret: 'initial' });
  else await page.screenshot({ ...options, fullPage: element !== 'window', caret: 'initial' });
  if (size !== null) await page.setViewportSize(size);
}

async function staffPage(
  browser: Browser,
  like: Page,
  label: string,
  role: 'admin' | 'moderator',
): Promise<Page> {
  const person = await newPerson(browser, label, like.viewportSize());
  const staff = (await makeStaff(person.page, person.email, role)).page;
  await staff.emulateMedia({ reducedMotion: 'reduce' });
  return staff;
}

/** The link to a page in a card's table, loading more until it shows. */
async function linkInCard(card: Locator, name: string): Promise<Locator> {
  const link = card.getByRole('link', { name, exact: true });
  await expect(card.getByRole('table')).toBeVisible();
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

async function income(page: Page): Promise<void> {
  await page.goto('/studio/einnahmen');
  await expect(page.getByRole('heading', { level: 1, name: 'Einnahmen' })).toBeVisible();
  await page.addStyleTag({ content: HIDE_TOASTS });
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('review, hold, overviews and figures', async ({ page, browser }, info) => {
  test.slow();
  const width = widthOf(info);
  const scene = await soldPostScene(page, 'bericht-kontrolle');
  const { creator, post } = scene;
  const fan = await newPerson(browser, 'bericht-kontrolle-fan', page.viewportSize());
  await serveStripeJs(fan.page.context());
  const paid = await paidOrder(await buyPost(fan.page, scene));
  await fan.page.context().close();

  // The owner's income while the first payout waits for the review.
  await income(page);
  await expect(
    page.getByText('Vor der ersten Auszahlung schauen wir uns deine Seite kurz an.'),
  ).toBeVisible();
  await alone(page, 'studio-sichtung', width);

  // The moderation's queue with the pages before their first payout, and the review.
  const moderator = await staffPage(browser, page, 'bericht-kontrolle-mod', 'moderator');
  await moderator.goto('/admin');
  const card = moderator.getByRole('region', { name: 'Vor der ersten Auszahlung' });
  await expect(card.getByRole('table')).toBeVisible();
  await moderator.addStyleTag({ content: HIDE_TOASTS });
  await alone(moderator, 'warteschlange', width, 'window');
  const toReview = await linkInCard(card, creator.name);
  await toReview.click();
  await expect(
    moderator.getByRole('heading', { level: 1, name: 'Sichtung vor der ersten Auszahlung' }),
  ).toBeVisible();
  await moderator
    .getByRole('region', { name: 'Beiträge' })
    .getByRole('button', { name: `Inhalt prüfen: ${post.title}` })
    .click();
  await expect(
    moderator.getByRole('region', { name: 'Prüfung' }).getByText(post.locked),
  ).toBeVisible();
  await alone(moderator, 'sichtung', width);
  const release = moderator
    .getByRole('region', { name: 'Entscheiden' })
    .getByRole('button', { name: 'Freigeben', exact: true });
  await hydrated(release);
  await release.click();
  const releasing = moderator.getByRole('dialog', { name: 'Seite freigeben?' });
  await expect(releasing).toBeVisible();
  await alone(moderator, 'sichtung-freigeben', width, releasing);
  await moderator.context().close();

  // An admin holds the page's payouts from the support view instead.
  const admin = await staffPage(browser, page, 'bericht-kontrolle-admin', 'admin');
  await admin.goto('/admin');
  await openAdminArea(admin, 'Support');
  await admin.getByRole('textbox', { name: 'Konto' }).fill(creator.email);
  await admin.getByLabel('Grund der Einsicht').fill('Rückfrage zur Auszahlung');
  const look = admin.getByRole('button', { name: 'Konto ansehen' });
  await hydrated(look);
  await look.click();
  const pages = admin.getByRole('region', { name: 'Seiten' });
  await pages.getByRole('button', { name: 'Auszahlung anhalten' }).click();
  const holding = admin.getByRole('dialog', { name: 'Auszahlung anhalten' });
  await holding.getByLabel('Begründung').fill(HOLD_REASON);
  await alone(admin, 'anhalten', width, holding);
  await holding.getByRole('button', { name: 'Anhalten' }).click();
  await expect(holding).toBeHidden();
  await expect(pages.getByText(`Begründung: ${HOLD_REASON}`)).toBeVisible();
  await admin.addStyleTag({ content: HIDE_TOASTS });
  await alone(admin, 'support-angehalten', width, pages);

  // What the owner reads in the studio.
  await income(page);
  await expect(page.getByText('Deine Auszahlungen sind angehalten')).toBeVisible();
  await alone(page, 'studio-angehalten', width);

  // A part refunded in Stripe's dashboard, then the fan's bank disputes the payment.
  await dashboardRefund(page, paid.paymentIntent, 100);
  await untilRefunds(paid.paymentId, (refunds) => refunds.length === 1, 'refund booked');
  await openDispute(page, paid.paymentIntent);
  await untilDispute(paid.paymentId, () => true, 'dispute booked');

  // The overviews across all pages.
  await openAdminArea(admin, 'Zahlungen');
  const tabs = admin.getByRole('navigation', { name: 'Ansichten der Zahlungen' });
  const paymentLink = admin.getByRole('link', {
    name: `Zahlung ansehen: ${creator.name}`,
    exact: true,
  });
  for (const [tab, path] of [
    ['Rückbuchungen', 'rueckbuchungen'],
    ['Erstattungen', 'erstattungen'],
    ['Betrugsverdacht', 'betrugsverdacht'],
  ] as const) {
    await tabs.getByRole('link', { name: tab }).click();
    await expect(admin).toHaveURL(new RegExp(`/admin/zahlungen/${path}$`));
    await expect(admin.getByRole('row').filter({ has: paymentLink }).first()).toBeVisible();
    await admin.evaluate(() => window.scrollTo(0, 0));
    await alone(admin, `zahlungen-${path}`, width, 'window');
  }
  await tabs.getByRole('link', { name: 'Angehalten' }).click();
  const held = admin.getByRole('region', { name: 'Angehalten', exact: true });
  await linkInCard(held, `${creator.name}: Entscheid öffnen`);
  await admin.evaluate(() => window.scrollTo(0, 0));
  await alone(admin, 'zahlungen-angehalten', width, 'window');

  // The platform's figures.
  await openAdminArea(admin, 'Kennzahlen');
  await expect(
    admin
      .getByRole('region', { name: 'Je Währung' })
      .getByRole('rowheader', { name: 'CHF', exact: true }),
  ).toBeVisible();
  await alone(admin, 'kennzahlen', width);
  await admin.context().close();
});
