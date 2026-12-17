import { expect, test, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { hydrated } from './support/hydration';
import { mailText } from './support/mail';
import {
  joinOnPage,
  membershipScene,
  moveClock,
  standInState,
  untilAera,
} from './support/memberships';
import { newPerson } from './support/staff';
// Not a React hook: the alias keeps the hooks rule off the helpers below.
import { useStripeStandIn as serveStripeJs } from './support/stripe-js';

/**
 * «Gratis-Monat schenken» (F-92, point 4; image 11 of 16.12.2026): the
 * creator picks a paying member under «Mitglieder» and gives a month. The
 * next payment moves a month later at Stripe without a charge, access keeps
 * running, the member gets an e-mail and sees the gift; pausing waits for
 * it. At the moved day the full price is charged again.
 */

const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

test.describe('Gratis-Monat', () => {
  test('the creator gives a paying member a month; the payment moves and is charged later', async ({
    page,
    browser,
  }) => {
    test.slow();
    const scene = await membershipScene(page, 'gift');
    const { creator } = scene;

    const fan = await newPerson(browser, 'gift-fan', page.viewportSize());
    const at = fan.page;
    await serveStripeJs(at.context());
    const membershipId = await joinOnPage(at, scene, scene.fan, 'card');
    await untilAera(at, membershipId, (seen) => seen.status === 'active', 'active');
    const before = await standInState(at, membershipId);
    expect(before.invoices.map((invoice) => [invoice.total, invoice.status])).toEqual([
      [500, 'paid'],
    ]);

    // «Mitglieder»: the member's column offers the gift beside the history.
    await page.goto('/studio/mitglieder');
    const row = page.getByRole('row').filter({ hasText: fan.email });
    const pick = row.getByRole('button', { name: fan.email });
    await hydrated(pick);
    await pick.click();
    const column = page.getByRole('region', { name: fan.email });
    const give = column.getByRole('button', { name: 'Gratis-Monat schenken' });
    await expect(give).toBeVisible();
    await expectNoBlockingFindings(page);

    // Asked first: what moves, and that nothing is charged.
    await give.click();
    const dialog = page.getByRole('dialog', { name: 'Gratis-Monat schenken?' });
    await expect(
      dialog.getByText(
        new RegExp(
          `^Die nächste Zahlung von ${fan.email.replace(/[.+]/g, '\\$&')} verschiebt sich vom .+ auf den .+\\. Der Zugang läuft weiter`,
        ),
      ),
    ).toBeVisible();
    await expectNoBlockingFindings(page);
    // «Abbrechen» gives nothing.
    await dialog.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(dialog).toBeHidden();
    expect((await standInState(at, membershipId)).status).toBe('active');

    await give.click();
    const answered = page.waitForResponse(
      (response) => response.url().endsWith('/gift') && response.request().method() === 'POST',
    );
    await dialog.getByRole('button', { name: 'Monat schenken' }).click();
    const gift = (await (await answered).json()) as { dueBefore: string; dueAfter: string };
    expect(new Date(gift.dueBefore).toISOString()).toBe(new Date(before.periodEnd).toISOString());
    await expect(toast(page, 'Gratis-Monat geschenkt. Nächste Zahlung am')).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(column.getByText(/^Geschenkter Monat bis /)).toBeVisible();
    await expect(
      column
        .getByRole('region', { name: 'Verlauf' })
        .getByText(/^Gratis-Monat geschenkt, nächste Zahlung am /),
    ).toBeVisible();
    await expectNoBlockingFindings(page);

    // At Stripe: the payment moved, with an invoice over nothing.
    const given = await standInState(at, membershipId);
    expect(given.status).toBe('trialing');
    expect(new Date(given.periodEnd).toISOString()).toBe(new Date(gift.dueAfter).toISOString());
    expect(given.invoices.map((invoice) => [invoice.total, invoice.status])).toEqual([
      [500, 'paid'],
      [0, 'paid'],
    ]);

    // The member's e-mail and «Mitgliedschaften».
    const mail = await mailText(fan.email, `${creator.name} schenkt dir einen Monat`);
    expect(mail).toContain(
      `${creator.name} schenkt dir einen Monat deiner Mitgliedschaft in der Stufe «Fan».`,
    );
    expect(mail).toMatch(/Nächste Zahlung am .+: CHF\s5\.00 im Monat/);
    await at.goto('/konto/mitgliedschaften');
    const mine = at.getByRole('article', { name: creator.name });
    await expect(
      mine.getByText(
        new RegExp(
          `^${creator.name} hat dir einen Monat geschenkt\\. Bis zum .+ bezahlst du nichts\\.$`,
        ),
      ),
    ).toBeVisible();
    await expect(mine.getByText(/^Nächste Zahlung am .+: CHF\s5 im Monat$/)).toBeVisible();
    await expect(
      mine.getByText('Während des geschenkten Monats kannst du nicht pausieren.'),
    ).toBeVisible();
    await expect(mine.getByRole('button', { name: 'Kündigen' })).toBeVisible();
    await expectNoBlockingFindings(at);

    // The moved day: the full price is charged again.
    await moveClock(at, membershipId, 'period_end');
    await untilAera(at, membershipId, (seen) => seen.status === 'active', 'active after the gift');
    const charged = await standInState(at, membershipId);
    expect(charged.status).toBe('active');
    expect(charged.invoices.map((invoice) => [invoice.total, invoice.status])).toEqual([
      [500, 'paid'],
      [0, 'paid'],
      [500, 'paid'],
    ]);
    await at.context().close();
  });
});
