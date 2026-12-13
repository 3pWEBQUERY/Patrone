import { expect, test, type Locator, type Page } from '@playwright/test';
import { hydrated } from '../support/hydration';
import { joinOnPage, membershipScene, untilAera } from '../support/memberships';
import {
  buyPost,
  lookUpPayment,
  openDispute,
  paidMembership,
  paidOrder,
  soldPostScene,
  untilDispute,
  untilRefunds,
} from '../support/reversals';
import { makeStaff, newPerson } from '../support/staff';
// Not a React hook: the alias keeps the hooks rule off this file.
import { useStripeStandIn as serveStripeJs } from '../support/stripe-js';
import { photoFolder } from './prototypes';

/**
 * Photos for docs/berichte/22-erstattungen.md at 390 and 1440 px. No
 * prototype shows the admin area, refunds or credit notes: the admin's
 * «Zahlungen», the refund dialog, the fan's purchases and receipts show
 * Aera alone. Run with `pnpm --filter @aera/web report:photos erstattungen`.
 */

const out = photoFolder('22-erstattungen');
const HIDE_TOASTS = '[class*="Toast-module__"]{visibility:hidden !important}';
const REASON = 'Anfrage des Fans per E-Mail vom 12. Dezember';

const widthOf = (info: { project: { use: { viewport?: { width: number } | null } } }) =>
  info.project.use.viewport?.width ?? 0;

/** The page, or one element of it in a window tall enough that it is whole. */
async function alone(page: Page, name: string, width: number, element?: Locator) {
  const size = page.viewportSize();
  if (element && size !== null) await page.setViewportSize({ width: size.width, height: 3000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  const options = { path: `${out}${name}-${width}-aera.jpg`, type: 'jpeg', quality: 82 } as const;
  if (element) await element.screenshot({ ...options, caret: 'initial' });
  else await page.screenshot({ ...options, fullPage: true, caret: 'initial' });
  if (size !== null) await page.setViewportSize(size);
}

async function refundPart(page: Page, title: string, amount: string) {
  const open = page.getByRole('region', { name: title, exact: true }).getByRole('button', {
    name: 'Erstatten',
  });
  await hydrated(open);
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'Zahlung erstatten' });
  await dialog.getByLabel(/^Betrag in CHF/).fill(amount);
  await dialog.getByLabel('Grund der Erstattung').fill('Der Fan hat zweimal bezahlt.');
  return dialog;
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('the admin refunds a part, a dispute, and what the fan sees', async ({
  page,
  browser,
}, info) => {
  test.slow();
  const width = widthOf(info);
  const scene = await soldPostScene(page, 'bericht-erstattung');
  const { post } = scene;
  const fan = await newPerson(browser, 'bericht-erstattung-fan', page.viewportSize());
  await fan.page.emulateMedia({ reducedMotion: 'reduce' });
  await serveStripeJs(fan.page.context());
  const paid = await paidOrder(await buyPost(fan.page, scene));

  const person = await newPerson(browser, 'bericht-erstattung-admin', page.viewportSize());
  const admin = (await makeStaff(person.page, person.email, 'admin')).page;
  await admin.emulateMedia({ reducedMotion: 'reduce' });

  // No payment with that number.
  await lookUpPayment(admin, '2026-999999', REASON);
  await expect(admin.getByText('Keine Zahlung mit dieser Nummer.')).toBeVisible();
  await admin.addStyleTag({ content: HIDE_TOASTS });
  await alone(admin, 'zahlungen-keine', width);

  // The payment, the dialog for a part, and the payment after it.
  await lookUpPayment(admin, paid.receiptNumber, REASON);
  await expect(admin.getByRole('region', { name: post.title, exact: true })).toBeVisible();
  await alone(admin, 'zahlung', width);
  const dialog = await refundPart(admin, post.title, '1');
  await expect(dialog.getByText('Ein Teil der Zahlung: Der Zugang zum Kauf bleibt.')).toBeVisible();
  await alone(admin, 'dialog', width, dialog);
  await dialog.getByRole('button', { name: /^CHF\s1\.00 erstatten$/ }).click();
  await expect(dialog).toBeHidden();
  await untilRefunds(
    paid.paymentId,
    (refunds) => refunds[0]?.status === 'succeeded' && refunds[0].creditNoteNumber !== null,
    'the part is booked',
  );
  await lookUpPayment(admin, paid.receiptNumber, REASON);
  await expect(admin.getByText('Teilweise erstattet', { exact: true })).toBeVisible();
  await alone(admin, 'zahlung-teilweise', width);

  // What the fan sees in «Käufe».
  await fan.page.goto('/bibliothek');
  const orders = fan.page.getByRole('region', { name: 'Käufe' });
  await expect(orders.getByText('Teilweise erstattet', { exact: true })).toBeVisible();
  await alone(fan.page, 'bibliothek-kaeufe', width, orders);

  // A second fan's bank disputes the payment: the money is held, refunding waits.
  const other = await newPerson(browser, 'bericht-rueckbuchung-fan', page.viewportSize());
  await serveStripeJs(other.page.context());
  const disputed = await paidOrder(await buyPost(other.page, scene));
  await openDispute(page, disputed.paymentIntent);
  await untilDispute(disputed.paymentId, (dispute) => dispute.withdrawn, 'withdrawn');
  await lookUpPayment(admin, disputed.receiptNumber, REASON);
  await expect(admin.getByText('Rückbuchung offen', { exact: true })).toBeVisible();
  await alone(admin, 'rueckbuchung', width);
  await fan.page.context().close();
  await other.page.context().close();
  await admin.context().close();
});

test('a refunded membership in «Mitgliedschaften»', async ({ page, browser }, info) => {
  test.slow();
  const width = widthOf(info);
  const scene = await membershipScene(page, 'bericht-erstattung-mitglied');
  const fan = await newPerson(browser, 'bericht-erstattung-mitglied-fan', page.viewportSize());
  const member = fan.page;
  await member.emulateMedia({ reducedMotion: 'reduce' });
  await serveStripeJs(member.context());
  const membershipId = await joinOnPage(member, scene, scene.fan, 'card');
  await untilAera(member, membershipId, (seen) => seen.status === 'active', 'active');
  const paid = await paidMembership(membershipId);

  const person = await newPerson(browser, 'bericht-erstattung-mitglied-admin', page.viewportSize());
  const admin = (await makeStaff(person.page, person.email, 'admin')).page;
  await lookUpPayment(admin, paid.receiptNumber, REASON);
  const dialog = await refundPart(admin, 'Fan', '5');
  await alone(admin, 'dialog-mitgliedschaft', width, dialog);
  await dialog.getByRole('button', { name: /^CHF\s5\.00 erstatten$/ }).click();
  await expect(dialog).toBeHidden();
  await untilAera(member, membershipId, (seen) => seen.status === 'canceled', 'ended');
  await untilRefunds(
    paid.paymentId,
    (refunds) => refunds[0]?.creditNoteNumber !== null && refunds.length === 1,
    'the credit note is numbered',
  );

  await member.goto('/konto/mitgliedschaften');
  await member.addStyleTag({ content: HIDE_TOASTS });
  const mine = member
    .getByRole('region', { name: 'Beendet' })
    .getByRole('article', { name: scene.creator.name });
  const show = mine.getByRole('button', { name: 'Belege zeigen' });
  await hydrated(show);
  await show.click();
  await expect(mine.getByText('Erstattet', { exact: true })).toBeVisible();
  await alone(member, 'mitgliedschaften', width);
  await member.context().close();
  await admin.context().close();
});
