import { createPrismaClient } from '@aera/db';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { openMyArea, openPage, setUpSecondFactor, type Creator } from './support/creator';
import { consentLink, freshAddress, mailText } from './support/mail';
import { makeStaff, newPerson, openAdminArea } from './support/staff';

/**
 * The payout account of a creator under 18 and after a rejection (F-53):
 * the guardian sets the account up with a link of their own (point 1),
 * transfers wait once another person consents (point 3), and support
 * allows a new account after Stripe rejected one (point 4). Stripe is the
 * stand-in of apps/api/test/e2e-stripe.ts.
 */

const STRIPE = 'http://127.0.0.1:4466';

function database() {
  const url = process.env.DATABASE_URL;
  if (url === undefined || url === '') throw new Error('DATABASE_URL is not set (see .env)');
  return createPrismaClient(url, { maxConnections: 1 });
}

async function unfold(page: Page, rail: Locator): Promise<void> {
  if ((page.viewportSize()?.width ?? 1440) > 1020) return;
  const toggle = rail.getByRole('button', { name: 'Checkliste ein- oder ausklappen' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
}

async function stripeAccounts(page: Page, creator: Creator) {
  const response = await page.request.get(`${STRIPE}/e2e/accounts?creator=${creator.creatorId}`);
  expect(response.ok()).toBe(true);
  return (await response.json()) as { id: string; country: string; holder: string | null }[];
}

/** The guardian gives consent with the link of the e-mail. */
async function consent(page: Page, address: string): Promise<void> {
  await page.goto(await consentLink(address));
  await page.getByLabel('Dein Name').fill('Eva Muster');
  await page.getByLabel('Tag').fill('01');
  await page.getByLabel('Monat').fill('02');
  await page.getByLabel('Jahr').fill('1980');
  await page.getByLabel(/erziehungsberechtigt und darf/).check();
  await page.getByLabel(/Ich stimme zu/).check();
  await page.getByRole('button', { name: 'Zustimmung geben' }).click();
  await expect(page.getByText(/^Du hast am .+ zugestimmt\./)).toBeVisible();
}

test.describe('Auszahlungskonto (F-53)', () => {
  test('lets the guardian set up the account on their own device', async ({ page, browser }) => {
    test.slow();
    const parent = freshAddress('payout-link-parent');
    const creator = await openMyArea(page, 'payout-link', {
      guardian: { name: 'Eva Muster', email: parent },
    });
    await setUpSecondFactor(page, creator);
    const guardianContext = await browser.newContext({
      locale: 'de-CH',
      viewport: page.viewportSize(),
    });
    const guardian = await guardianContext.newPage();
    await consent(guardian, parent);

    // The creator sends the link from the dialog, beside the way together.
    await page.reload();
    const rail = page.getByRole('complementary', { name: 'Checkliste' });
    await unfold(page, rail);
    await rail.getByRole('button', { name: /Auszahlung einrichten/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Auszahlung einrichten' });
    await expect(
      dialog.getByText(
        'Die Auszahlung läuft über Eva Muster. Diese Person hinterlegt ihre Angaben und ihr Bankkonto bei unserem Zahlungsanbieter Stripe.',
      ),
    ).toBeVisible();
    await expect(
      dialog.getByText(
        'Oder schick Eva Muster einen Link per E-Mail. Damit richtet diese Person die Auszahlung auf dem eigenen Gerät ein.',
      ),
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Link an Eva Muster senden' }).click();
    await expect(dialog.getByText(`Link an ${parent} gesendet. Er gilt bis`)).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Neuen Link senden' })).toBeVisible();
    await expectNoBlockingFindings(page);
    await dialog.getByRole('button', { name: 'Später' }).click();

    // The guardian opens the link of the e-mail on their own device.
    const text = await mailText(parent, 'Auszahlung für');
    expect(text).toContain(
      'Diese Person hinterlegt ihre Angaben und ihr Bankkonto bei unserem Zahlungsanbieter Stripe.',
    );
    const link = /https?:\/\/\S+\/auszahlung-einrichten#token=\S+/.exec(text)?.[0];
    expect(link).toBeDefined();
    await guardian.goto(link as string);
    await expect(guardian.getByRole('heading', { name: /Auszahlung einrichten/ })).toBeVisible();
    await expect(guardian.getByText(/^Hallo Eva Muster\./)).toBeVisible();
    await expect(guardian.getByText(/^Dieser Link gilt bis /)).toBeVisible();
    await expectNoBlockingFindings(guardian);
    await guardian.getByRole('button', { name: 'Bei Stripe einrichten' }).click();
    await expect(guardian.getByText('Wähle das Land des Bankkontos.')).toBeVisible();
    await guardian.getByLabel('Land des Bankkontos').selectOption({ label: 'Schweiz' });
    await guardian.getByRole('button', { name: 'Bei Stripe einrichten' }).click();
    await expect(
      guardian.getByRole('heading', { name: 'Stripe-Einrichtung (Testersatz)' }),
    ).toBeVisible();
    expect(guardian.url()).not.toContain('token');
    const [account] = await stripeAccounts(guardian, creator);
    expect(account).toMatchObject({ country: 'ch', holder: 'guardian' });
    await guardian.getByRole('button', { name: 'Angaben bestätigen' }).click();

    // Back on the page of the link: the token came from the tab, not from
    // Stripe, and the address carries neither it nor the way back.
    await expect(
      guardian.getByText('Die Auszahlung ist eingerichtet. Du kannst diese Seite schliessen.'),
    ).toBeVisible();
    await expect(guardian).toHaveURL(/\/auszahlung-einrichten$/);
    await expectNoBlockingFindings(guardian);

    // The creator sees it done.
    await page.goto('/studio/einnahmen');
    await expect(
      page.getByText(
        'Eingerichtet. Bankkonto in der Schweiz. Läuft über deine erziehungsberechtigte Person.',
      ),
    ).toBeVisible();

    // A newer link replaces the one before.
    await page.goto('/mein-bereich');
    const replaced = await guardianContext.newPage();
    const db = database();
    try {
      await db.payoutSetupLink.updateMany({
        where: { creatorId: creator.creatorId, replacedAt: null },
        data: { replacedAt: new Date() },
      });
    } finally {
      await db.$disconnect();
    }
    await replaced.goto(link as string);
    await expect(replaced.getByText(/^Dieser Link gilt nicht mehr\./)).toBeVisible();
    await guardianContext.close();
  });

  test('holds transfers when another person consents (point 3)', async ({ page }) => {
    test.slow();
    const parent = freshAddress('payout-holder-parent');
    const creator = await openMyArea(page, 'payout-holder', {
      guardian: { name: 'Eva Muster', email: parent },
    });
    const db = database();
    try {
      const old = await db.guardianConsent.findFirstOrThrow({
        where: { creatorId: creator.creatorId },
      });
      await db.guardianConsent.update({
        where: { id: old.id },
        data: { status: 'given', givenAt: new Date(), textVersion: '1' },
      });
      await db.payoutAccount.create({
        data: {
          creatorId: creator.creatorId,
          providerAccountId: `acct_holder_${Date.now()}`,
          holder: 'guardian',
          guardianConsentId: old.id,
          country: 'CH',
          transfersStatus: 'active',
          payoutsStatus: 'active',
        },
      });
      // Another person consents.
      await db.guardianConsent.update({ where: { id: old.id }, data: { replacedAt: new Date() } });
      await db.guardianConsent.create({
        data: {
          creatorId: creator.creatorId,
          userId: old.userId,
          guardianName: 'Jon Berg',
          guardianEmail: freshAddress('payout-holder-jon'),
          tokenHash: new Uint8Array(32).map(() => Math.floor(Math.random() * 256)),
          status: 'given',
          givenAt: new Date(),
          textVersion: '1',
        },
      });
    } finally {
      await db.$disconnect();
    }
    await page.goto('/studio/einnahmen');
    await expect(
      page.getByText(
        'Neue Überweisungen warten, bis das Auszahlungskonto auf Jon Berg eingerichtet ist. Was schon überwiesen ist, bleibt beim bisherigen Konto.',
      ),
    ).toBeVisible();
    await expectNoBlockingFindings(page);
  });

  test('lets support allow a new account after Stripe rejected one (point 4)', async ({
    page,
    browser,
  }) => {
    test.slow();
    const creator = await openPage(page, 'payout-rejected');
    await setUpSecondFactor(page, creator);
    await page.goto('/studio/einnahmen');
    await page.getByRole('button', { name: 'Auszahlung einrichten' }).click();
    const dialog = page.getByRole('dialog', { name: 'Auszahlung einrichten' });
    await dialog.getByLabel('Land des Bankkontos').selectOption({ label: 'Deutschland' });
    await dialog.getByRole('button', { name: 'Bei Stripe einrichten' }).click();
    await expect(
      page.getByRole('heading', { name: 'Stripe-Einrichtung (Testersatz)' }),
    ).toBeVisible();
    // Stripe rejects the account (the stand-in has no button for it).
    const db = database();
    try {
      await db.payoutAccount.updateMany({
        where: { creatorId: creator.creatorId, replacedAt: null },
        data: { transfersStatus: 'rejected', payoutsStatus: 'rejected' },
      });
    } finally {
      await db.$disconnect();
    }

    await page.goto('/studio/einnahmen');
    await expect(
      page.getByText(
        'Stripe hat das Konto abgelehnt. Bankkonto in Deutschland. Fragen dazu an hilfe@aera.test: Nach einer Prüfung kann unser Team ein neues Konto erlauben.',
      ),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Auszahlung einrichten' }).click();
    await expect(
      dialog.getByText(
        'Stripe hat das Konto abgelehnt. Damit lässt sich die Auszahlung im Moment nicht einrichten. Schreib an hilfe@aera.test: Nach einer Prüfung kann unser Team ein neues Konto erlauben.',
      ),
    ).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Bei Stripe einrichten' })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Später' }).click();

    // Support looks at the case and allows a new account, with a reason.
    const person = await newPerson(browser, 'payout-rejected-admin', page.viewportSize());
    const admin = await makeStaff(person.page, person.email, 'admin');
    await admin.page.goto('/admin');
    await openAdminArea(admin.page, 'Support');
    await admin.page.getByRole('textbox', { name: 'Konto' }).fill(creator.email);
    await admin.page.getByLabel('Grund der Einsicht').fill('Abgelehntes Auszahlungskonto');
    await admin.page.getByRole('button', { name: 'Konto ansehen' }).click();
    await admin.page.getByRole('button', { name: 'Neues Konto erlauben' }).click();
    const allow = admin.page.getByRole('dialog', { name: 'Neues Auszahlungskonto erlauben' });
    await expectNoBlockingFindings(admin.page);
    await allow.getByRole('button', { name: 'Neues Konto erlauben' }).click();
    await expect(allow.getByText('Gib eine Begründung an.')).toBeVisible();
    await allow.getByLabel('Grund').fill('Ausweis geprüft, Stripe-Support bestätigt.');
    await allow.getByRole('button', { name: 'Neues Konto erlauben' }).click();
    await expect(
      admin.page.getByRole('status').filter({ hasText: 'Ein neues Konto ist erlaubt.' }),
    ).toBeVisible();
    await expect(
      admin.page.locator('small', { hasText: 'Ein neues Konto ist erlaubt.' }),
    ).toBeVisible();
    await expect(admin.page.getByRole('button', { name: 'Neues Konto erlauben' })).toHaveCount(0);
    await admin.page.context().close();

    // The creator sets up a new account at Stripe.
    await page.reload();
    await expect(page.getByText(/Unser Team hat ein neues Konto erlaubt\./)).toBeVisible();
    await page.getByRole('button', { name: 'Auszahlung einrichten' }).click();
    await expect(
      dialog.getByText(
        'Stripe hat das bisherige Konto abgelehnt. Nach einer Prüfung hat unser Team ein neues Konto erlaubt.',
      ),
    ).toBeVisible();
    await dialog.getByLabel('Land des Bankkontos').selectOption({ label: 'Österreich' });
    await dialog.getByRole('button', { name: 'Bei Stripe einrichten' }).click();
    await expect(
      page.getByRole('heading', { name: 'Stripe-Einrichtung (Testersatz)' }),
    ).toBeVisible();
    expect((await stripeAccounts(page, creator)).map((account) => account.country)).toEqual([
      'de',
      'at',
    ]);
  });
});
