import { expect, test, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { pageOrigin, type Creator } from './support/creator';
import { addMembers } from './support/fans';
import { hydrated } from './support/hydration';
import { membershipScene, standInState, tierCard } from './support/memberships';
import { newPerson } from './support/staff';
import { PAY_WITH, useStripeStandIn } from './support/stripe-js';

/**
 * The head of the page as images 2 and 3 of 17.12.2026 show it (BAUPLAN
 * section 32, part 2a, F-91): members and posts at a glance, the member count
 * the creator can hide, «Beliebt» on the tier the most fans joined of late,
 * «Monatlich» and «Jährlich» over the tiers, and the visitor bar with search.
 * The members are granted by hand (support/fans.ts); the yearly membership
 * is paid at the Stripe stand-in, as in mitgliedschaften.spec.ts.
 */

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

const headersOf = (creator: Creator) => ({ 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN });

/** A tier at CHF 15 a month or CHF 150 a year. */
async function addYearlyTier(page: Page, creator: Creator): Promise<void> {
  const response = await page.request.post(`/v1/creators/${creator.creatorId}/tiers`, {
    headers: headersOf(creator),
    data: {
      kind: 'paid',
      name: 'Jahrespass',
      benefits: ['Alles aus Backstage'],
      seatLimit: null,
      prices: [
        { currency: 'CHF', interval: 'month', amount: 1500, converted: false },
        { currency: 'CHF', interval: 'year', amount: 15000, converted: false },
      ],
    },
  });
  expect(response.status(), 'POST tier Jahrespass').toBe(201);
}

const figures = (page: Page) => page.getByRole('list', { name: 'Auf einen Blick' });

test.describe('Kopf der Seite', () => {
  test('members, posts and «Beliebt» in the head; the creator hides the count (F-91)', async ({
    page,
    browser,
  }) => {
    test.slow();
    const { creator, fan, backstage } = await membershipScene(page, 'page-head');
    // Two joined «Backstage» of late, one «Fan»: «Backstage» is popular.
    await addMembers(creator.creatorId, backstage.id, [{ label: 'head-a' }, { label: 'head-b' }]);
    await addMembers(creator.creatorId, fan.id, [{ label: 'head-c' }]);

    const visitor = await browser.newContext({
      baseURL: WEB_ORIGIN,
      locale: 'de-CH',
      viewport: page.viewportSize(),
    });
    const at = await visitor.newPage();
    await at.goto(`${pageOrigin(creator.address)}/`);
    await expect(figures(at).getByRole('listitem')).toHaveText(['3 Mitglieder', '1 Beitrag']);
    await expect(tierCard(at, 'Backstage').getByText('Beliebt', { exact: true })).toBeVisible();
    await expect(tierCard(at, 'Fan').getByText('Beliebt', { exact: true })).toHaveCount(0);
    // Without a yearly price there is nothing to switch.
    await expect(at.getByRole('radio', { name: 'Jährlich' })).toHaveCount(0);
    await expect(at.getByText('Wähle, wie nah du dabei bist.')).toBeVisible();

    // The visitor bar: the platform's mark, «Anmelden», «Kostenlos starten» and the search.
    await expect(at.getByRole('link', { name: 'Aera, zur Startseite' })).toHaveAttribute(
      'href',
      `${WEB_ORIGIN}/`,
    );
    const account = at.getByRole('navigation', { name: 'Konto' });
    await expect(account.getByRole('link', { name: 'Anmelden' })).toBeVisible();
    await expect(account.getByRole('link', { name: 'Kostenlos starten' })).toHaveAttribute(
      'href',
      `${WEB_ORIGIN}/start`,
    );
    await expectNoBlockingFindings(at);
    const search = at.getByRole('searchbox', { name: 'Creator suchen' });
    await search.fill('Cello');
    await search.press('Enter');
    await expect(at).toHaveURL(`${WEB_ORIGIN}/entdecken?suche=Cello`);

    // «Einstellungen» in the studio: the count goes; the posts stay.
    await page.goto('/studio/einstellungen');
    const shown = page.getByRole('switch', { name: 'Zahl der Mitglieder zeigen' });
    await hydrated(shown);
    await expect(shown).toBeChecked();
    await shown.click();
    await expect(page.getByRole('status').filter({ hasText: /Mitglieder/ })).toBeAttached();
    await expect(shown).not.toBeChecked();
    await page.reload();
    await expect(
      page.getByRole('switch', { name: 'Zahl der Mitglieder zeigen' }),
    ).not.toBeChecked();

    await at.goto(`${pageOrigin(creator.address)}/`);
    await expect(figures(at).getByRole('listitem')).toHaveText(['1 Beitrag']);
    // The server leaves the number out, not only the screen.
    const live = await at.request.get(`${WEB_ORIGIN}/v1/pages/${creator.address}`);
    expect(((await live.json()) as { memberCount: number | null }).memberCount).toBeNull();
    await visitor.close();
  });

  test('«Jährlich» shows the yearly prices and joins for a year', async ({ page, browser }) => {
    test.slow();
    const { creator } = await membershipScene(page, 'page-year');
    await addYearlyTier(page, creator);
    const fan = await newPerson(browser, 'page-year-fan', page.viewportSize());
    const at = fan.page;
    await useStripeStandIn(at.context());
    await at.goto(`${pageOrigin(creator.address)}/`);

    const yearly = at.getByRole('radio', { name: 'Jährlich' });
    await hydrated(yearly);
    await expect(at.getByRole('radio', { name: 'Monatlich' })).toBeChecked();
    await expect(tierCard(at, 'Jahrespass')).toContainText('CHF 15 pro Monat');
    await expect(tierCard(at, 'Jahrespass')).toContainText('oder CHF 150 im Jahr');
    await at.getByText('Jährlich', { exact: true }).click();
    await expect(yearly).toBeChecked();
    await expect(tierCard(at, 'Jahrespass')).toContainText('CHF 150 pro Jahr');
    await expect(tierCard(at, 'Jahrespass')).not.toContainText('im Jahr');
    // A tier without a yearly price stays at its month.
    await expect(tierCard(at, 'Fan')).toContainText('CHF 5 pro Monat');
    await expectNoBlockingFindings(at);

    const opened = at.waitForResponse(
      (response) =>
        response.url().endsWith(`/v1/creators/${creator.creatorId}/subscriptions`) &&
        response.request().method() === 'POST',
    );
    await tierCard(at, 'Jahrespass').getByRole('button', { name: 'Beitreten' }).click();
    const dialog = at.getByRole('dialog', { name: 'Mitglied werden' });
    // The dialog opens on the year the fan chose on the page.
    await expect(dialog.getByRole('radio', { name: 'CHF 150 im Jahr' })).toBeChecked();
    await expect(dialog.getByText('Du bezahlst CHF 150 im Jahr.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Weiter zur Zahlung' }).click();
    const membershipId = ((await (await opened).json()) as { subscriptionId: string })
      .subscriptionId;
    await dialog
      .getByRole('group', { name: 'Zahlung' })
      .getByRole('button', { name: PAY_WITH.card, exact: true })
      .click();
    await expect(at.getByRole('dialog', { name: 'Willkommen als Mitglied' })).toBeVisible();
    expect(await standInState(at, membershipId)).toMatchObject({
      status: 'active',
      amount: 15000,
      interval: 'year',
    });
    await at.context().close();
  });
});
