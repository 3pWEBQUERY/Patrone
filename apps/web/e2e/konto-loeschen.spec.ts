import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  createPrismaClient,
  databaseFromClient,
  markTransferSent,
  postJournal,
  scheduleTransfer,
} from '@aera/db';
import { payTestMembership } from '@aera/db/testing';
import { money, paymentJournal, splitPayment } from '@aera/domain';
import { expectNoBlockingFindings } from './support/axe';
import { openPage, setUpSecondFactor, signUp, type Creator } from './support/creator';
import { hydrated } from './support/hydration';
import { grantTier, userIdOf } from './support/library';
import { pollGet } from './support/poll';
import { setUpPayout } from './support/shop';
import { newPerson } from './support/staff';

// Deleting one's own account under «Daten» (PRD F-7; F-15, F-54). No template
// shows it (F-06): a card with the danger text button and a dialog in which
// the person types their own address. The API's and the database's tests
// cover what is deleted and what stays; here the person goes through it.

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const STRIPE = 'http://127.0.0.1:4466';

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (url === undefined || url === '') throw new Error('DATABASE_URL is not set (see .env)');
  return url;
}

async function firstTier(page: Page, creator: Creator): Promise<string> {
  const response = await page.request.get(`/v1/creators/${creator.creatorId}/page`);
  expect(response.ok()).toBe(true);
  const { tiers } = (await response.json()) as { tiers: { id: string }[] };
  const [tier] = tiers;
  if (tier === undefined) throw new Error('the onboarding made no tier');
  return tier.id;
}

/** Opens the dialog from the card on «Daten». */
async function openDialog(page: Page) {
  await page.goto('/konto/daten');
  const open = page.getByRole('button', { name: 'Konto löschen', exact: true });
  await hydrated(open);
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'Konto endgültig löschen?' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe('Konto löschen', () => {
  test('deletes a fan’s account after the address is typed again', async ({ page }) => {
    const email = await signUp(page, 'delete-fan');
    await page.goto('/konto/daten');
    const card = page.getByRole('region', { name: 'Konto löschen' });
    await expect(
      card.getByText('Löscht dein Konto mit allem, was nur dir gehört.', { exact: false }),
    ).toBeVisible();
    await expectNoBlockingFindings(page);

    const dialog = await openDialog(page);
    const field = dialog.getByLabel('Gib zur Bestätigung deine E-Mail-Adresse ein');
    // The field takes the focus; the dialog says what goes and what stays.
    await expect(field).toBeFocused();
    await expect(dialog.getByText(`Deine Adresse: ${email}`)).toBeVisible();
    await expect(dialog.getByText(/^Zahlungen und Belege bleiben ohne deinen Namen/)).toBeVisible();
    // No page: nothing about one.
    await expect(dialog.getByText(/geht offline/)).toHaveCount(0);
    await expectNoBlockingFindings(page);

    // Another address deletes nothing.
    await field.fill('jemand@example.test');
    await dialog.getByRole('button', { name: 'Konto endgültig löschen' }).click();
    await expect(
      dialog.getByText('Die Adresse stimmt nicht mit deinem Konto überein.'),
    ).toBeVisible();
    await expect(field).toBeFocused();
    await expect(field).toHaveAttribute('aria-invalid', 'true');

    // «Abbrechen» closes it and forgets what was typed.
    await dialog.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: 'Konto löschen', exact: true })).toBeFocused();

    const again = await openDialog(page);
    await expect(again.getByLabel('Gib zur Bestätigung deine E-Mail-Adresse ein')).toHaveValue('');
    await again
      .getByLabel('Gib zur Bestätigung deine E-Mail-Adresse ein')
      .fill(`  ${email.toUpperCase()} `);
    await again.getByRole('button', { name: 'Konto endgültig löschen' }).click();
    await page.waitForURL(/\/konto\/geloescht$/);
    await expect(heading(page)).toHaveText('Dein Konto ist gelöscht.');
    await expectNoBlockingFindings(page);

    // The session is gone: the account's pages ask for a sign-in.
    await page.goto('/konto/daten');
    await expect(page).toHaveURL(/\/anmelden/);
    const session = (await (await page.request.get('/v1/auth/session')).json()) as {
      signedIn: boolean;
    };
    expect(session.signedIn).toBe(false);
  });

  test('ends one’s own paid membership at once, and says so first (F-54)', async ({ page }) => {
    await signUp(page, 'delete-member-paid');
    const userId = await userIdOf(page);
    const db = createPrismaClient(databaseUrl(), { maxConnections: 1 });
    try {
      // A paid membership that still runs, as the payments make it (section 20).
      const owner = await db.user.create({
        data: { email: `owner-${randomUUID()}@example.test` },
      });
      const creator = await db.creator.create({
        data: {
          slug: `abo-${randomUUID().slice(0, 8)}`,
          members: { create: { userId: owner.id, role: 'owner' } },
        },
      });
      const tier = await db.tier.create({
        data: { creatorId: creator.id, kind: 'paid', name: 'Gold', position: 1 },
      });
      const price = await db.price.create({
        data: {
          creatorId: creator.id,
          tierId: tier.id,
          amount: 500,
          currency: 'CHF',
          interval: 'month',
        },
      });
      await payTestMembership(
        databaseFromClient(db).forCreator(creator.id),
        { tierId: tier.id, priceId: price.id, userId },
        new Date(Date.now() - 60_000),
      );
    } finally {
      await db.$disconnect();
    }
    const dialog = await openDialog(page);
    await expect(
      dialog.getByText(
        'Deine laufende bezahlte Mitgliedschaft endet sofort. Für den angefangenen Zeitraum bekommst du nichts zurück.',
      ),
    ).toBeVisible();
    await expectNoBlockingFindings(page);
  });

  test('waits while money is on its way, then closes the payout account at Stripe (F-54)', async ({
    page,
  }) => {
    test.slow();
    const creator = await openPage(page, 'delete-payout', { name: 'Nora Bank' });
    await setUpSecondFactor(page, creator);
    await setUpPayout(page, creator);

    // A share Aera still owes the page, due later.
    const db = createPrismaClient(databaseUrl(), { maxConnections: 1 });
    const database = databaseFromClient(db);
    let transferId: string;
    try {
      const posted = await postJournal(
        database,
        paymentJournal({
          creatorId: creator.creatorId,
          idempotencyKey: `e2e-delete-${randomUUID()}`,
          occurredAt: new Date(Date.now() - 60_000),
          split: splitPayment({
            gross: money(1000, 'CHF'),
            tax: money(0, 'CHF'),
            paymentFee: money(60, 'CHF'),
            platformFee: money(50, 'CHF'),
          }),
        }),
      );
      const { transfer } = await scheduleTransfer(database, {
        creatorId: creator.creatorId,
        paymentId: posted.journal.id,
        sourceChargeId: null,
        dueAt: new Date(Date.now() + 30 * 24 * 60 * 60_000),
      });
      transferId = transfer.id;
    } finally {
      await db.$disconnect();
    }

    await page.goto('/konto/daten');
    const card = page.getByRole('region', { name: 'Konto löschen' });
    await expect(card.getByText('Das geht noch nicht:')).toBeVisible();
    await expect(
      card.getByText(/^Für deine Seite ist noch Geld unterwegs: eine Überweisung von Aera/),
    ).toBeVisible();
    await expect(card.getByRole('button', { name: 'Konto löschen' })).toHaveCount(0);
    await expectNoBlockingFindings(page);

    // Paid out: the transfer reached Stripe, which pays it on to the bank.
    const after = createPrismaClient(databaseUrl(), { maxConnections: 1 });
    try {
      const transfer = await after.transfer.findUniqueOrThrow({ where: { id: transferId } });
      const account = await after.payoutAccount.findFirstOrThrow({
        where: { creatorId: creator.creatorId, closedAt: null },
      });
      await after.transfer.update({
        where: { id: transferId },
        data: { sendAmount: transfer.amount },
      });
      await markTransferSent(databaseFromClient(after), {
        creatorId: creator.creatorId,
        transferId,
        payoutAccountId: account.id,
        providerTransferId: `tr_e2e_${randomUUID().slice(0, 8)}`,
        at: new Date(),
      });
    } finally {
      await after.$disconnect();
    }

    const dialog = await openDialog(page);
    await expect(
      dialog.getByText('Dein Auszahlungskonto bei Stripe wird geschlossen.'),
    ).toBeVisible();
    await dialog.getByLabel('Gib zur Bestätigung deine E-Mail-Adresse ein').fill(creator.email);
    await dialog.getByRole('button', { name: 'Konto endgültig löschen' }).click();
    await page.waitForURL(/\/konto\/geloescht$/);

    // The worker closes the account at Stripe.
    await expect
      .poll(
        async () => {
          const response = await pollGet(
            page.request,
            `${STRIPE}/e2e/accounts?creator=${creator.creatorId}`,
          );
          if (response === null) return null;
          const accounts = (await response.json()) as { closed: boolean }[];
          return accounts.map((account) => account.closed);
        },
        { message: 'the payout account is closed at Stripe', timeout: 60_000 },
      )
      .toEqual([true]);
  });

  test('takes a creator’s page down, and the studio shows a deleted member', async ({
    page,
    browser,
  }) => {
    test.slow();
    const creator = await openPage(page, 'delete-creator', { name: 'Lina Fort' });
    const tierId = await firstTier(page, creator);
    const fan = await newPerson(browser, 'delete-member', page.viewportSize());
    await grantTier(await userIdOf(fan.page), creator.creatorId, tierId);

    // The member deletes their account …
    const dialog = await openDialog(fan.page);
    await dialog.getByLabel('Gib zur Bestätigung deine E-Mail-Adresse ein').fill(fan.email);
    await dialog.getByRole('button', { name: 'Konto endgültig löschen' }).click();
    await fan.page.waitForURL(/\/konto\/geloescht$/);
    await fan.page.context().close();

    // … and the studio names no one: no address, no note to write.
    await page.goto('/studio');
    await page
      .getByRole('navigation', { name: 'Studio' })
      .getByRole('link', { name: 'Mitglieder', exact: true })
      .click();
    const row = page.getByRole('row').filter({ hasText: 'Gelöschtes Konto' });
    await expect(row).toHaveCount(1);
    await expect(page.getByText(fan.email)).toHaveCount(0);
    await expect(row.getByRole('button', { name: /^Notiz schreiben/ })).toHaveCount(0);
    await row.getByRole('button', { name: 'Gelöschtes Konto' }).click();
    const member = page.getByRole('dialog', { name: 'Gelöschtes Konto' });
    await expect(member.getByText(/^Dieses Konto wurde gelöscht\./)).toBeVisible();
    await expect(member.getByRole('button', { name: 'Notiz speichern' })).toHaveCount(0);
    await expectNoBlockingFindings(page);
    await member.getByRole('button', { name: 'Schliessen' }).click();

    // The creator deletes too: the dialog names the page that goes offline.
    const own = await openDialog(page);
    await expect(
      own.getByText(
        new RegExp(
          `^Deine Seite «Lina Fort» \\(${creator.address}\\..+\\) geht offline\\. .+ nach 30 Tagen endgültig entfernt\\.`,
        ),
      ),
    ).toBeVisible();
    await own.getByLabel('Gib zur Bestätigung deine E-Mail-Adresse ein').fill(creator.email);
    await own.getByRole('button', { name: 'Konto endgültig löschen' }).click();
    await page.waitForURL(/\/konto\/geloescht$/);
    await page.goto('/studio');
    await expect(page).toHaveURL(/\/anmelden/);
  });
});
