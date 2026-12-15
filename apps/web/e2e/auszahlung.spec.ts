import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { openMyArea, openPage, setUpSecondFactor, type Creator } from './support/creator';
import { consentLink, freshAddress } from './support/mail';
import { makeStaff, newPerson, openAdminArea } from './support/staff';

/**
 * Payouts (BAUPLAN section 18): from the checklist or the Studio to Stripe
 * and back. Stripe is the local stand-in of apps/api/test/e2e-stripe.ts: its
 * setup page stands in for Stripe's onboarding.
 */

const STRIPE = 'http://127.0.0.1:4466';

interface StripeAccount {
  readonly id: string;
  readonly country: string;
  readonly active: boolean;
  readonly interval: string;
  readonly weeklyDays: readonly string[];
  readonly monthlyDays: readonly number[];
  readonly holder: string | null;
}

/** What the stand-in knows about the creator's accounts. */
async function stripeAccounts(page: Page, creator: Creator): Promise<StripeAccount[]> {
  const response = await page.request.get(`${STRIPE}/e2e/accounts?creator=${creator.creatorId}`);
  expect(response.ok()).toBe(true);
  return (await response.json()) as StripeAccount[];
}

/** On narrow screens the rail starts folded, as in the template; wide, it is open. */
async function unfold(page: Page, rail: Locator): Promise<void> {
  if ((page.viewportSize()?.width ?? 1440) > 1020) return;
  const toggle = rail.getByRole('button', { name: 'Checkliste ein- oder ausklappen' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

function toast(page: Page, text: string): Locator {
  return page.getByRole('status').filter({ hasText: text });
}

/** The KPI «Nächste Auszahlung» with its figure and note. */
const next = (page: Page) => page.getByText('Nächste Auszahlung', { exact: true }).locator('..');

const stripeSetup = (page: Page) =>
  page.getByRole('heading', { name: 'Stripe-Einrichtung (Testersatz)' });

test.describe('Auszahlung', () => {
  test('sets up the payout from the checklist at Stripe and comes back', async ({ page }) => {
    test.slow();
    // A tier at CHF 5: the page sells something, so the payout is required.
    const creator = await openMyArea(page, 'payout');
    const rail = page.getByRole('complementary', { name: 'Checkliste' });
    await unfold(page, rail);
    const item = rail.getByRole('listitem').filter({ hasText: 'Auszahlung einrichten' });
    await expect(item.getByText('Kommt später', { exact: true })).toHaveCount(0);

    // Without a second factor the dialog leads to the account page.
    await rail.getByRole('button', { name: /Auszahlung einrichten/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Auszahlung einrichten' });
    await expect(
      dialog.getByText(
        'Du hinterlegst deine Angaben und dein Bankkonto bei unserem Zahlungsanbieter Stripe.',
      ),
    ).toBeVisible();
    await expect(
      dialog.getByText(/Für die Auszahlung brauchst du einen zweiten Faktor\./),
    ).toBeVisible();
    // The link names where it came from, to lead back there (F-77).
    await expect(dialog.getByRole('link', { name: 'Zweiten Faktor einrichten' })).toHaveAttribute(
      'href',
      '/konto/sicherheit?zurueck=%2Fmein-bereich',
    );
    await expect(dialog.getByRole('button', { name: 'Bei Stripe einrichten' })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Später' }).click();
    await expect(dialog).toBeHidden();

    // With a second factor: the three points, then the country of the bank account.
    await setUpSecondFactor(page, creator);
    await page.reload();
    await unfold(page, rail);
    await rail.getByRole('button', { name: /Auszahlung einrichten/ }).click();
    for (const point of [
      'Angaben zur Person oder Firma',
      'Ausweis für die Identitätsprüfung',
      'Bankkonto für die Auszahlung',
    ]) {
      await expect(dialog.getByText(point)).toBeVisible();
    }
    const country = dialog.getByLabel('Land des Bankkontos');
    await expect(country).toHaveValue('');
    await expect(dialog.getByText('Lässt sich später nicht mehr ändern.')).toBeVisible();
    await expectNoBlockingFindings(page);
    await dialog.getByRole('button', { name: 'Bei Stripe einrichten' }).click();
    await expect(dialog.getByText('Wähle das Land des Bankkontos.')).toBeVisible();
    await expect(country).toBeFocused();
    await expect(country).toHaveAttribute('aria-invalid', 'true');
    await country.selectOption({ label: 'Schweiz' });
    await dialog.getByRole('button', { name: 'Bei Stripe einrichten' }).click();

    // At Stripe. A link that ran out leads back, and Aera opens a new one.
    await expect(stripeSetup(page)).toBeVisible();
    const first = page.url();
    expect(first.startsWith(`${STRIPE}/setup/`)).toBe(true);
    let accounts = await stripeAccounts(page, creator);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({ country: 'ch', active: false, holder: 'creator' });
    await page.getByRole('link', { name: 'Link ist abgelaufen' }).click();
    await expect(stripeSetup(page)).toBeVisible();
    await expect(page).not.toHaveURL(first);
    expect(await stripeAccounts(page, creator)).toHaveLength(1);

    // Back from Stripe: the item is done and the address is clean again.
    await page.getByRole('button', { name: 'Angaben bestätigen' }).click();
    await expect(toast(page, 'Auszahlung eingerichtet.')).toBeVisible();
    await expect(page).toHaveURL(/\/mein-bereich$/);
    await unfold(page, rail);
    await expect(item.locator('[data-done="true"]')).toHaveCount(1);
    await expect(rail.getByRole('button', { name: /Auszahlung einrichten/ })).toHaveCount(0);
    await expectNoBlockingFindings(page);

    // Stripe has the account and the rhythm the creator has not changed yet.
    accounts = await stripeAccounts(page, creator);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      active: true,
      interval: 'weekly',
      weeklyDays: ['monday'],
    });

    // Switzerland takes the article in German.
    await page.goto('/studio/einnahmen');
    await expect(
      page.getByText('Eingerichtet. Bankkonto in der Schweiz.', { exact: true }),
    ).toBeVisible();
  });

  test('sets up the payout from the Studio and changes the rhythm', async ({ page }) => {
    test.slow();
    const creator = await openPage(page, 'payout-studio');
    await setUpSecondFactor(page, creator);
    await page.goto('/studio/einnahmen');
    await expect(page.getByRole('heading', { level: 1, name: 'Einnahmen' })).toBeVisible();

    // Before: the band says why the balance waits; the account is not there.
    const band = page.getByText(
      'Die Auszahlung ist noch nicht eingerichtet. Dein Saldo sammelt sich an und wird erst danach überwiesen.',
    );
    await expect(band).toBeVisible();
    await expect(page.getByText('Noch nicht eingerichtet.', { exact: true })).toBeVisible();
    await expect(next(page)).toContainText('Offen');
    await expect(page.getByText('Noch keine Zahlungen')).toBeVisible();
    const rhythm = page.getByLabel('Rhythmus');
    await expect(rhythm).toHaveValue('weekly');
    await expectNoBlockingFindings(page);

    await page.getByRole('button', { name: 'Auszahlung einrichten' }).click();
    const dialog = page.getByRole('dialog', { name: 'Auszahlung einrichten' });
    await dialog.getByLabel('Land des Bankkontos').selectOption({ label: 'Deutschland' });
    await dialog.getByRole('button', { name: 'Bei Stripe einrichten' }).click();
    await expect(stripeSetup(page)).toBeVisible();
    await page.getByRole('button', { name: 'Angaben bestätigen' }).click();

    // Back in the Studio's income area, with the account set up.
    await expect(toast(page, 'Auszahlung eingerichtet.')).toBeVisible();
    await expect(page).toHaveURL(/\/studio\/einnahmen$/);
    await expect(band).toHaveCount(0);
    await expect(
      page.getByText('Eingerichtet. Bankkonto in Deutschland.', { exact: true }),
    ).toBeVisible();
    await expect(next(page)).not.toContainText('Offen');
    await expect(next(page)).toContainText('wöchentlich, montags');
    await expectNoBlockingFindings(page);

    // A new rhythm goes to Stripe first.
    await rhythm.selectOption({ label: 'Monatlich, am 1.' });
    await expect(toast(page, 'Rhythmus gespeichert.')).toBeVisible();
    await expect(rhythm).toHaveValue('monthly');
    await expect(next(page)).toContainText('monatlich, am 1.');
    const [account] = await stripeAccounts(page, creator);
    expect(account).toMatchObject({ country: 'de', interval: 'monthly', monthlyDays: [1] });
    await page.reload();
    await expect(page.getByLabel('Rhythmus')).toHaveValue('monthly');

    // Stripe's own overview of the account.
    await page.getByRole('button', { name: 'Bei Stripe ansehen' }).click();
    await expect(
      page.getByRole('heading', { name: 'Stripe-Übersicht (Testersatz)' }),
    ).toBeVisible();
    await expect(page.getByText('Auszahlungsrhythmus: monthly')).toBeVisible();
  });

  test('follows the account when Stripe takes the details in only later', async ({ page }) => {
    test.slow();
    const creator = await openMyArea(page, 'payout-later');
    await setUpSecondFactor(page, creator);
    await page.reload();
    const rail = page.getByRole('complementary', { name: 'Checkliste' });
    await unfold(page, rail);
    const item = rail.getByRole('listitem').filter({ hasText: 'Auszahlung einrichten' });

    // Every word a page says in a live region, from its start: none may come too early.
    await page.addInitScript(() => {
      const heard: string[] = [];
      (window as unknown as { heard: string[] }).heard = heard;
      new MutationObserver(() => {
        for (const region of document.querySelectorAll('[role="status"], [role="alert"]')) {
          const text = region.textContent?.trim() ?? '';
          if (text !== '' && !heard.includes(text)) heard.push(text);
        }
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });

    await rail.getByRole('button', { name: /Auszahlung einrichten/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Auszahlung einrichten' });
    await dialog.getByLabel('Land des Bankkontos').selectOption({ label: 'Schweiz' });
    await dialog.getByRole('button', { name: 'Bei Stripe einrichten' }).click();
    await expect(stripeSetup(page)).toBeVisible();
    await page.getByRole('button', { name: 'Stripe braucht einen Moment' }).click();

    // Back before Stripe took the details in: the page says nothing yet.
    await expect(page).toHaveURL(/\/mein-bereich$/);
    expect((await stripeAccounts(page, creator))[0]).toMatchObject({ active: false });

    // Seconds later the page has the account, without being loaded again.
    await expect(toast(page, 'Auszahlung eingerichtet.')).toBeVisible({ timeout: 15_000 });
    await unfold(page, rail);
    await expect(item.locator('[data-done="true"]')).toHaveCount(1);
    const heard = await page.evaluate(() => (window as unknown as { heard: string[] }).heard);
    expect(heard).not.toContain('Die Auszahlung ist noch nicht fertig eingerichtet.');
    expect(heard).not.toContain('Stripe braucht noch Angaben.');
    await expectNoBlockingFindings(page);
  });

  test('runs the payout under 18 through the guardian after the consent', async ({
    page,
    browser,
  }) => {
    test.slow();
    const parent = freshAddress('payout-parent');
    const creator = await openMyArea(page, 'payout-minor', {
      guardian: { name: 'Eva Muster', email: parent },
    });
    await setUpSecondFactor(page, creator);
    await page.reload();
    const rail = page.getByRole('complementary', { name: 'Checkliste' });
    await unfold(page, rail);

    // Before the consent the payout waits for it.
    await rail.getByRole('button', { name: /Auszahlung einrichten/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Auszahlung einrichten' });
    await expect(
      dialog.getByText(
        'Zuerst braucht es die Zustimmung von Eva Muster. Danach lässt sich die Auszahlung einrichten.',
      ),
    ).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Bei Stripe einrichten' })).toHaveCount(0);
    await expectNoBlockingFindings(page);
    await dialog.getByRole('button', { name: 'Später' }).click();
    await expect(dialog).toBeHidden();

    // The parent consents with the link from the e-mail, without an account.
    const guardian = await (await browser.newContext({ locale: 'de-CH' })).newPage();
    await guardian.goto(await consentLink(parent));
    await guardian.getByLabel('Dein Name').fill('Eva Muster');
    await guardian.getByLabel('Tag').fill('01');
    await guardian.getByLabel('Monat').fill('02');
    await guardian.getByLabel('Jahr').fill('1980');
    await guardian.getByLabel(/erziehungsberechtigt und darf/).check();
    await guardian.getByLabel(/Ich stimme zu/).check();
    await guardian.getByRole('button', { name: 'Zustimmung geben' }).click();
    await expect(guardian.getByText(/^Du hast am .+ zugestimmt\./)).toBeVisible();
    await guardian.context().close();

    // The account is the guardian's; the step is done together.
    await page.reload();
    await unfold(page, rail);
    await rail.getByRole('button', { name: /Auszahlung einrichten/ }).click();
    await expect(
      dialog.getByText(
        'Die Auszahlung läuft über Eva Muster. Diese Person hinterlegt ihre Angaben und ihr Bankkonto bei unserem Zahlungsanbieter Stripe.',
      ),
    ).toBeVisible();
    await expect(
      dialog.getByText(
        'Mach diesen Schritt zusammen mit Eva Muster: Stripe fragt nach den Angaben dieser Person.',
      ),
    ).toBeVisible();
    await dialog.getByLabel('Land des Bankkontos').selectOption({ label: 'Österreich' });
    await dialog.getByRole('button', { name: 'Bei Stripe einrichten' }).click();
    await expect(stripeSetup(page)).toBeVisible();
    const [account] = await stripeAccounts(page, creator);
    expect(account).toMatchObject({ country: 'at', holder: 'guardian' });
    await page.getByRole('button', { name: 'Angaben bestätigen' }).click();
    await expect(toast(page, 'Auszahlung eingerichtet.')).toBeVisible();

    await page.goto('/studio/einnahmen');
    await expect(
      page.getByText(
        'Eingerichtet. Bankkonto in Österreich. Läuft über deine erziehungsberechtigte Person.',
      ),
    ).toBeVisible();

    // Support sees the identity check at Stripe and who holds the account (A-1).
    const person = await newPerson(browser, 'payout-support', page.viewportSize());
    const admin = await makeStaff(person.page, person.email, 'admin');
    await admin.page.goto('/admin');
    await openAdminArea(admin.page, 'Support');
    await admin.page.getByRole('textbox', { name: 'Konto' }).fill(creator.email);
    await admin.page.getByLabel('Grund der Einsicht').fill('Frage zur Auszahlung');
    await admin.page.getByRole('button', { name: 'Konto ansehen' }).click();
    await expect(
      admin.page.getByText(
        'Auszahlung: Identität geprüft, Überweisungen möglich · Bankkonto in Österreich · auf die erziehungsberechtigte Person',
      ),
    ).toBeVisible();
    await expectNoBlockingFindings(admin.page);
    await admin.page.context().close();
  });

  test('keeps the birth date once the payout is set up; support allows one change (F-37)', async ({
    browser,
    page,
  }) => {
    test.slow();
    const creator = await openMyArea(page, 'birth');
    await setUpSecondFactor(page, creator);
    await page.goto('/mein-bereich');
    const rail = page.getByRole('complementary', { name: 'Checkliste' });
    await unfold(page, rail);
    await rail.getByRole('button', { name: /Auszahlung einrichten/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Auszahlung einrichten' });
    await dialog.getByLabel('Land des Bankkontos').selectOption({ label: 'Schweiz' });
    await dialog.getByRole('button', { name: 'Bei Stripe einrichten' }).click();
    await expect(stripeSetup(page)).toBeVisible();
    await page.getByRole('button', { name: 'Angaben bestätigen' }).click();
    await expect(toast(page, 'Auszahlung eingerichtet.')).toBeVisible();

    // Step 1 shows the date, but it no longer changes there.
    await page.goto('/start/name');
    for (const part of ['Tag', 'Monat', 'Jahr']) {
      await expect(page.getByLabel(part, { exact: true })).toHaveAttribute('readonly', '');
    }
    const hint = page.getByText(
      'Mit der Auszahlung ist dein Geburtsdatum geprüft. Stimmt es nicht, schreib an hilfe@aera.test.',
    );
    await expect(hint).toBeVisible();
    await expect(hint.getByRole('link', { name: 'hilfe@aera.test' })).toHaveAttribute(
      'href',
      'mailto:hilfe@aera.test',
    );
    await expectNoBlockingFindings(page);

    // Support allows one change, with a reason for the log.
    const person = await newPerson(browser, 'birth-support', page.viewportSize());
    const admin = await makeStaff(person.page, person.email, 'admin');
    await admin.page.goto('/admin');
    await openAdminArea(admin.page, 'Support');
    await admin.page.getByRole('textbox', { name: 'Konto' }).fill(creator.email);
    await admin.page.getByLabel('Grund der Einsicht').fill('Geburtsdatum falsch');
    await admin.page.getByRole('button', { name: 'Konto ansehen' }).click();
    await expect(admin.page.getByText('Fest seit der Auszahlung')).toBeVisible();
    await admin.page.getByRole('button', { name: 'Änderung erlauben' }).click();
    const allow = admin.page.getByRole('dialog', { name: 'Änderung des Geburtsdatums erlauben' });
    await allow.getByRole('button', { name: 'Änderung erlauben' }).click();
    await expect(allow.getByText('Gib eine Begründung an.')).toBeVisible();
    await allow.getByLabel('Grund').fill('Ausweis geprüft');
    await expectNoBlockingFindings(admin.page);
    await allow.getByRole('button', { name: 'Änderung erlauben' }).click();
    await expect(allow).toBeHidden();
    await expect(
      admin.page.getByRole('status').filter({
        hasText: 'Die Person kann ihr Geburtsdatum jetzt einmal ändern.',
      }),
    ).toBeVisible();
    await expect(admin.page.getByText('Eine Änderung erlaubt')).toBeVisible();
    await expect(admin.page.getByRole('button', { name: 'Änderung erlauben' })).toHaveCount(0);
    await admin.page.context().close();

    // The creator can change it once more.
    await page.reload();
    await expect(page.getByLabel('Tag', { exact: true })).not.toHaveAttribute('readonly', '');
    await expect(hint).toHaveCount(0);
  });
});
