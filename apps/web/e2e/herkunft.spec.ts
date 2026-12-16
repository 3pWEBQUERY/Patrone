import { expect, test, type Browser, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { pageOrigin } from './support/creator';
import { hydrated } from './support/hydration';
import { membershipScene, tierCard, untilAera, type MembershipScene } from './support/memberships';
import { newPerson } from './support/staff';
// Not a React hook: the alias keeps the hooks rule off the helpers below.
import { PAY_WITH, useStripeStandIn as serveStripeJs } from './support/stripe-js';

/**
 * Short links and where members come from (F-48): the creator makes a
 * short link for «Instagram» under «Auswertungen». A guest and a fan who
 * consents to the measurement come through it; their clicks count, and the
 * fan's membership keeps the channel. The studio shows it with the member,
 * in «Herkunft der Mitglieder» and in «Umsatz je Kanal». The short link
 * leaves the page's address without its code.
 */

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

/** A card of the studio by its title: a region named by its heading. */
const card = (page: Page, title: string) => page.getByRole('region', { name: title, exact: true });

/** Comes to the page through the short link; resolves once the page reported the arrival. */
async function arrive(page: Page, scene: MembershipScene, code: string): Promise<void> {
  const origin = pageOrigin(scene.creator.address);
  const reported = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/v1/pages/${scene.creator.address}/visit`) &&
      response.request().method() === 'POST',
  );
  await page.goto(`${origin}/k/${code}`);
  expect((await reported).status()).toBe(204);
  // The code is gone from the address: a reload or a copied link does not count again.
  await expect(page).toHaveURL(`${origin}/`);
}

/**
 * The project's browser name: a context of its own would say «HeadlessChrome»,
 * which the API takes for a program and does not count.
 */
const browserName = () => test.info().project.use.userAgent;

/** A guest, not signed in, in a browser of its own. */
async function guest(browser: Browser, like: Page): Promise<Page> {
  const userAgent = browserName();
  const context = await browser.newContext({
    baseURL: WEB_ORIGIN,
    locale: 'de-CH',
    viewport: like.viewportSize(),
    ...(userAgent === undefined ? {} : { userAgent }),
  });
  return context.newPage();
}

test.describe('Herkunft', () => {
  test('a short link counts its clicks and names the channel of a membership', async ({
    page,
    browser,
  }) => {
    test.slow();
    const scene = await membershipScene(page, 'origin');

    // The creator makes the short link before any payment.
    await page.goto('/studio/auswertungen');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Auswertungen', exact: true }),
    ).toBeVisible();
    const links = card(page, 'Kurzlinks');
    await expect(links.getByText('Noch keine Kurzlinks')).toBeVisible();
    const name = links.getByRole('textbox', { name: 'Kanal' });
    await hydrated(name);
    // Without a name it says what is missing.
    await links.getByRole('button', { name: 'Kurzlink anlegen' }).click();
    await expect(links.getByText('Gib dem Kanal einen Namen mit 1 bis 40 Zeichen.')).toBeVisible();
    await name.fill('Instagram');
    await links.getByRole('button', { name: 'Kurzlink anlegen' }).click();
    await expect(toast(page, 'Kurzlink für Instagram angelegt.')).toBeVisible();
    const row = links.locator('tr[data-short-link]');
    await expect(row).toHaveCount(1);
    const code = (await row.getAttribute('data-short-link')) ?? '';
    expect(code).toMatch(/^[a-hjkmnp-z2-9]{7}$/);
    const shortLink = `${pageOrigin(scene.creator.address)}/k/${code}`;
    await expect(row.getByText(shortLink, { exact: true })).toBeVisible();
    await expect(name).toHaveValue('');
    await expectNoBlockingFindings(page);

    // A guest comes through it: a click, no channel kept.
    const visitor = await guest(browser, page);
    await arrive(visitor, scene, code);
    await visitor.context().close();

    // A fan who consents to the measurement comes through it and joins.
    const fan = await newPerson(browser, 'origin-fan', page.viewportSize(), browserName());
    await serveStripeJs(fan.page.context());
    await fan.page.goto('/konto/daten#empfehlung');
    const consent = fan.page
      .locator('#empfehlung')
      .getByRole('switch', { name: /^Passende Creator empfehlen/ });
    await hydrated(consent);
    await consent.check();
    await expect(fan.page.getByText('Die persönliche Empfehlung ist eingeschaltet.')).toBeVisible();
    await arrive(fan.page, scene, code);
    // A reload names no channel: it keeps Instagram.
    const reloaded = fan.page.waitForResponse((response) => response.url().endsWith('/visit'));
    await fan.page.reload();
    expect((await reloaded).status()).toBe(204);
    const join = tierCard(fan.page, scene.fan.name).getByRole('button', {
      name: 'Mitglied werden',
    });
    await hydrated(join);
    const opened = fan.page.waitForResponse(
      (response) =>
        response.url().endsWith(`/v1/creators/${scene.creator.creatorId}/subscriptions`) &&
        response.request().method() === 'POST',
    );
    await join.click();
    const membershipId = ((await (await opened).json()) as { subscriptionId: string })
      .subscriptionId;
    await fan.page
      .getByRole('dialog', { name: 'Mitglied werden' })
      .getByRole('group', { name: 'Zahlung' })
      .getByRole('button', { name: PAY_WITH.card, exact: true })
      .click();
    await expect(fan.page.getByRole('dialog', { name: 'Willkommen als Mitglied' })).toBeVisible();
    await untilAera(fan.page, membershipId, (seen) => seen.status === 'active', 'active');

    // The studio: two clicks, the member from Instagram, the revenue by channel.
    await page.reload();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Auswertungen', exact: true }),
    ).toBeVisible();
    const clicks = page.locator(`tr[data-short-link="${code}"] td`);
    await expect(clicks.nth(2)).toHaveText('2');
    await expect(clicks.nth(3)).toHaveText('2');
    const origins = card(page, 'Herkunft der Mitglieder');
    await expect(origins.locator('[data-meters] li')).toHaveCount(1);
    await expect(origins.locator('[data-meters] li')).toContainText('Instagram');
    await expect(origins.locator('[data-meters] li')).toContainText('1');
    const byChannel = card(page, 'Umsatz je Kanal');
    await expect(byChannel.locator('[data-meters] li')).toHaveCount(1);
    await expect(byChannel.locator('[data-meters] li')).toContainText('Instagram');
    await expect(byChannel.locator('[data-meters] li')).toContainText(/5\.00/);
    // From a visit to a membership (F-87): the guest's arrival, the fan's and
    // the reload count; one checkout, one member.
    const funnel = card(page, 'Vom Besuch zum Mitglied').locator('[data-meters] li');
    await expect(funnel).toHaveCount(4);
    const visits = Number(
      (await funnel.first().locator('span').last().textContent())?.replace(/\D/g, ''),
    );
    expect(visits).toBeGreaterThanOrEqual(3);
    await expect(page.getByRole('img', { name: 'Kasse geöffnet: 1' })).toBeVisible();
    await expect(page.getByRole('img', { name: 'Mitglied geworden: 1' })).toBeVisible();
    await expectNoBlockingFindings(page);

    // The member's dialog names the channel.
    await page.goto('/studio/mitglieder');
    const member = page.getByRole('button', { name: fan.email, exact: true });
    await hydrated(member);
    await member.click();
    const dialog = page.getByRole('dialog', { name: fan.email });
    await expect(dialog.locator('[data-member-origin]')).toHaveText('Herkunft: Instagram');
    await page.keyboard.press('Escape');

    // Deleted, the link no longer counts; the member keeps the channel.
    await page.goto('/studio/auswertungen');
    const remove = page.getByRole('button', { name: 'Kurzlink für Instagram löschen' });
    await hydrated(remove);
    await remove.click();
    const confirm = page.getByRole('dialog', { name: 'Kurzlink für Instagram löschen?' });
    await confirm.getByRole('button', { name: 'Kurzlink löschen' }).click();
    await expect(toast(page, 'Kurzlink für Instagram gelöscht.')).toBeVisible();
    await expect(page.locator('tr[data-short-link]')).toHaveCount(0);
    await page.reload();
    await expect(page.getByText('Noch keine Kurzlinks')).toBeVisible();
    await expect(card(page, 'Herkunft der Mitglieder').locator('[data-meters] li')).toContainText(
      'Instagram',
    );
    await fan.page.context().close();
  });
});
