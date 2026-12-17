import { expect, test, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { pageOrigin } from './support/creator';
import { hydrated } from './support/hydration';
import { livePage, makeStaff, newPerson, openAdminArea } from './support/staff';

/**
 * The plan of a creator (F-12): in stage 1 an admin sets it in the support
 * area, with a reason for the log. On Pro the creator may hide «Betrieben mit
 * Aera» in the foot of the page (S-7); back on standard the line returns.
 */

const madeWith = (page: Page) => page.getByText(/^Betrieben mit Aera$/);

/** The admin sets the plan of the creator's page, with a reason. */
async function setPlan(admin: Page, to: 'Pro' | 'Standard'): Promise<void> {
  await admin.getByRole('button', { name: `Auf ${to} setzen` }).click();
  const dialog = admin.getByRole('dialog', { name: `Seite auf ${to} setzen` });
  await dialog.getByLabel('Grund').fill(to === 'Pro' ? 'Vertrag vom 15.12.' : 'Vertrag beendet');
  await dialog.getByRole('button', { name: `Auf ${to} setzen` }).click();
  await expect(dialog).toBeHidden();
  await expect(
    admin.getByRole('status').filter({ hasText: `Die Seite ist jetzt im ${to}-Tarif.` }),
  ).toBeVisible();
}

test.describe('Tarif (F-12)', () => {
  test('an admin sets Pro; the creator hides «Betrieben mit Aera»; standard brings it back', async ({
    browser,
    page,
  }) => {
    test.slow();
    const creator = await livePage(page, 'tarif', 'Der erste Ton');
    const origin = pageOrigin(creator.address);
    await page.goto(`${origin}/`);
    await expect(madeWith(page)).toBeVisible();

    // On the standard plan there is nothing to switch.
    await page.goto('/studio/einstellungen');
    await expect(page.getByRole('heading', { name: 'Design', exact: true })).toBeVisible();
    await expect(page.getByRole('switch', { name: '«Betrieben mit Aera» zeigen' })).toHaveCount(0);

    // Support sets Pro, with a reason for the log.
    const person = await newPerson(browser, 'tarif-admin', page.viewportSize());
    const admin = await makeStaff(person.page, person.email, 'admin');
    await admin.page.goto('/admin');
    await openAdminArea(admin.page, 'Support');
    await admin.page.getByRole('textbox', { name: 'Konto' }).fill(creator.email);
    await admin.page.getByLabel('Grund der Einsicht').fill('Pro-Tarif einrichten');
    await admin.page.getByRole('button', { name: 'Konto ansehen' }).click();
    await admin.page.getByRole('button', { name: 'Auf Pro setzen' }).click();
    const dialog = admin.page.getByRole('dialog', { name: 'Seite auf Pro setzen' });
    await dialog.getByRole('button', { name: 'Auf Pro setzen' }).click();
    await expect(dialog.getByText('Gib eine Begründung an.')).toBeVisible();
    await expectNoBlockingFindings(admin.page);
    await dialog.getByRole('button', { name: 'Abbrechen' }).click();
    await setPlan(admin.page, 'Pro');
    await expect(admin.page.getByRole('button', { name: 'Auf Standard setzen' })).toBeVisible();
    await expectNoBlockingFindings(admin.page);

    // The creator hides the line; the rest of the foot stays.
    await page.reload();
    const shown = page.getByRole('switch', { name: '«Betrieben mit Aera» zeigen' });
    await hydrated(shown);
    await expect(shown).toBeChecked();
    await shown.uncheck();
    await expect(
      page.getByText('Der Hinweis «Betrieben mit Aera» ist ausgeblendet.'),
    ).toBeAttached();
    await expectNoBlockingFindings(page);
    await page.reload();
    await expect(
      page.getByRole('switch', { name: '«Betrieben mit Aera» zeigen' }),
    ).not.toBeChecked();
    await page.goto(`${origin}/`);
    await expect(page.getByRole('heading', { name: 'Der erste Ton', level: 3 })).toBeVisible();
    await expect(madeWith(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Seite melden' })).toBeVisible();
    await page.goto(`${origin}/links`);
    await expect(madeWith(page)).toHaveCount(0);

    // Back on standard, the page shows it again; the creator's choice is kept.
    await setPlan(admin.page, 'Standard');
    await page.goto(`${origin}/`);
    await expect(madeWith(page)).toBeVisible();
    await page.goto('/studio/einstellungen');
    await expect(page.getByRole('heading', { name: 'Design', exact: true })).toBeVisible();
    await expect(page.getByRole('switch', { name: '«Betrieben mit Aera» zeigen' })).toHaveCount(0);
    await admin.page.context().close();
  });
});
