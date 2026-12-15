import { expect, test, type Browser, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { openPage, pageOrigin, setUpSecondFactor, type Creator } from './support/creator';
import { hydrated } from './support/hydration';

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const headersOf = (creator: Creator) => ({ 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN });

/** The payout account in a country, confirmed at the stand-in of Stripe. */
async function payoutIn(page: Page, creator: Creator, country: string): Promise<void> {
  const base = `/v1/creators/${creator.creatorId}/payouts`;
  const link = await page.request.post(`${base}/link`, {
    headers: headersOf(creator),
    data: { country, returnTo: 'page' },
  });
  expect(link.status(), 'POST payouts/link').toBe(200);
  const { url } = (await link.json()) as { url: string };
  const confirmed = await page.request.post(url, { maxRedirects: 0 });
  expect(confirmed.status(), 'confirm at Stripe').toBe(303);
  const sync = await page.request.post(`${base}/sync`, { headers: headersOf(creator) });
  expect(sync.status(), 'POST payouts/sync').toBe(200);
}

/** A live page with a tier in CHF and EUR and the tips in every currency. */
async function livePage(page: Page, label: string): Promise<Creator> {
  const creator = await openPage(page, label, { noOffer: true, areas: { on: ['tips'] } });
  await setUpSecondFactor(page, creator);
  await payoutIn(page, creator, 'CH');
  const tier = await page.request.post(`/v1/creators/${creator.creatorId}/tiers`, {
    headers: headersOf(creator),
    data: {
      kind: 'paid',
      name: 'Fan',
      benefits: ['Alle Beiträge'],
      seatLimit: null,
      prices: [
        { currency: 'CHF', interval: 'month', amount: 500, converted: false },
        { currency: 'EUR', interval: 'month', amount: 600, converted: false },
      ],
    },
  });
  expect(tier.status(), 'POST tier').toBe(201);
  const post = await page.request.post(`/v1/creators/${creator.creatorId}/posts`, {
    headers: headersOf(creator),
    data: {
      kind: 'text',
      title: 'Hallo',
      body: { free: 'Der erste Ton.', locked: '' },
      media: [],
      pollOptions: [],
      linkUrl: null,
      access: { audience: 'public', tierIds: [], single: false, later: null },
      priceKind: 'fixed',
      prices: [],
      status: 'published',
      publishAt: null,
      visibility: 'glass',
      glass: null,
      tags: [],
      collectionIds: [],
      email: false,
    },
  });
  expect(post.status(), 'POST post').toBe(201);
  const publish = await page.request.post(`/v1/creators/${creator.creatorId}/page/publish`, {
    headers: headersOf(creator),
  });
  expect(publish.status(), 'publish').toBe(200);
  return creator;
}

async function visitor(browser: Browser, page: Page, locale: string) {
  const viewport = page.viewportSize();
  return browser.newContext({ locale, ...(viewport === null ? {} : { viewport }) });
}

/**
 * Where the currency comes from (F-39): for fans the region of the browser
 * language, else the main currency, and what they pick stays; for the
 * creator a suggestion once the payout account is in another country.
 */
test.describe('currency', () => {
  test('shows fans the currency of their region and keeps what they pick', async ({
    page,
    browser,
    browserName,
  }) => {
    test.skip(
      browserName !== 'chromium',
      'Only Chromium resolves every name under localhost by itself; the others need /etc/hosts.',
    );
    const creator = await livePage(page, 'currency-fans');
    const origin = pageOrigin(creator.address);

    // A browser in Germany sees euros, with the tier's own price.
    const german = await visitor(browser, page, 'de-DE');
    const fan = await german.newPage();
    await fan.goto(`${origin}/`);
    const pick = fan.locator('#sec-membership').getByLabel('Preise in');
    await expect(pick).toHaveValue('EUR');
    await expect(fan.locator('#sec-membership')).toContainText(/(€|EUR)\s?6/);
    await expectNoBlockingFindings(fan);

    // What the fan picks stays, also on the link page.
    await hydrated(pick);
    await pick.selectOption('CHF');
    await expect(fan.locator('#sec-membership')).toContainText('CHF 5');
    await fan.reload();
    await expect(fan.locator('#sec-membership').getByLabel('Preise in')).toHaveValue('CHF');
    await fan.goto(`${origin}/links`);
    await expect(fan.getByRole('link', { name: /Fan/ })).toContainText('CHF 5');
    await german.close();

    // In the United States dollars, where the page has prices in them (the tips).
    const american = await visitor(browser, page, 'en-US');
    const usFan = await american.newPage();
    await usFan.goto(`${origin}/`);
    await expect(usFan.locator('#sec-tips').getByLabel('Prices in')).toHaveValue('USD');
    await american.close();

    // Without a region of its own: the creator's main currency.
    const british = await visitor(browser, page, 'en-GB');
    const gbFan = await british.newPage();
    await gbFan.goto(`${origin}/`);
    await expect(gbFan.locator('#sec-membership').getByLabel('Prices in')).toHaveValue('CHF');
    await british.close();
  });

  test('suggests the currency of the payout account and never switches by itself', async ({
    page,
  }) => {
    const creator = await openPage(page, 'currency-payout');
    await setUpSecondFactor(page, creator);
    await payoutIn(page, creator, 'DE');
    await page.goto('/studio/einnahmen');
    const hint = page.locator('[data-currency-hint]');
    await expect(hint).toContainText(
      'Dein Auszahlungskonto ist in Deutschland. Dort zahlt man in EUR; deine Hauptwährung ist CHF.',
    );
    await expectNoBlockingFindings(page);
    // Nothing changed by itself.
    const editor = await page.request.get(`/v1/creators/${creator.creatorId}/page`);
    expect(((await editor.json()) as { currency: string }).currency).toBe('CHF');

    await hint.getByRole('button', { name: 'Auf EUR umstellen' }).click();
    await expect(page.getByText('Deine Hauptwährung ist jetzt EUR.')).toBeVisible();
    await expect(hint).toHaveCount(0);
    await page.reload();
    await expect(page.locator('[data-currency-hint]')).toHaveCount(0);
  });
});
