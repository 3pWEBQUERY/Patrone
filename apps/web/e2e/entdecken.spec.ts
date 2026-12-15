import { expect, test, type Browser, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { pageOrigin, signUp } from './support/creator';
import { hydrated } from './support/hydration';
import { pollGet } from './support/poll';
import { livePage } from './support/staff';

/**
 * Section 13: the discovery feed (F-02, F-29) on the home page and under
 * /entdecken, the watch list on the device and in the account, the studio
 * card «Entdecken» and the account card «Persönliche Empfehlung» (F-08).
 */

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const DEVICE_WATCHLIST_KEY = 'aera-merkliste';

interface FeedAnswer {
  readonly total: number;
  readonly cards: readonly { readonly creatorId: string; readonly city: string }[];
}

function title(): string {
  return `Erster Ton ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

async function visitor(browser: Browser, page: Page): Promise<Page> {
  const viewport = page.viewportSize();
  const context = await browser.newContext({
    baseURL: WEB_ORIGIN,
    locale: 'de-CH',
    ...(viewport === null ? {} : { viewport }),
  });
  return context.newPage();
}

async function feedFor(page: Page, name: string): Promise<FeedAnswer> {
  const response = await page.request.get(`/v1/discover?q=${encodeURIComponent(name)}`);
  expect(response.status()).toBe(200);
  return (await response.json()) as FeedAnswer;
}

function card(page: Page, name: string) {
  return page.getByRole('article').filter({ has: page.getByRole('heading', { name }) });
}

function status(page: Page, text: string | RegExp) {
  return page.getByRole('status').filter({ hasText: text });
}

test.describe('discovery feed (section 13)', () => {
  test('a visitor finds a page, looks at its profile and keeps it on the device, then in the account', async ({
    page,
    browser,
  }) => {
    test.slow();
    const post = title();
    const creator = await livePage(page, 'feed-page', post);

    const fan = await visitor(browser, page);
    await fan.goto(`/entdecken?suche=${encodeURIComponent(creator.name)}`);
    await expect(fan.getByRole('heading', { level: 1, name: 'Creator entdecken.' })).toBeVisible();
    const shown = card(fan, creator.name);
    await expect(shown).toBeVisible();
    await expect(shown).toContainText('Musik');
    // Signed out, the feed is ordered by activity and offers no settings.
    await expect(fan.getByText('Zuletzt aktive Creator zuerst.')).toBeVisible();
    await expect(fan.getByRole('link', { name: 'Empfehlung einstellen' })).toHaveCount(0);

    // The profile preview shows the newest public post and leads to the page.
    const open = shown.getByRole('button', { name: creator.name, exact: true });
    await hydrated(open);
    await open.click();
    const profile = fan.getByRole('dialog', { name: creator.name });
    await expect(profile.getByRole('link', { name: 'Seite öffnen' })).toHaveAttribute(
      'href',
      `${pageOrigin(creator.address)}/`,
    );
    await expect(profile.getByText(`Öffentlicher Beitrag: ${post}`)).toBeVisible();
    await expect(profile.getByText('Der erste Ton.')).toBeVisible();

    // Kept without an account: on this device only.
    const keep = profile.getByRole('button', { name: 'Profil merken' });
    await keep.click();
    await expect(profile.getByRole('button', { name: 'Gemerkt' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await fan.keyboard.press('Escape');
    await expect(profile).toBeHidden();
    await expect(open).toBeFocused();
    await expect(
      shown.getByRole('button', { name: `${creator.name} aus der Merkliste entfernen` }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(
      await fan.evaluate((key) => window.localStorage.getItem(key), DEVICE_WATCHLIST_KEY),
    ).toContain(creator.creatorId);

    await fan.getByRole('contentinfo').getByRole('button', { name: 'Merkliste' }).click();
    const list = fan.getByRole('dialog', { name: 'Merkliste' });
    await expect(list.getByRole('button', { name: creator.name, exact: true })).toBeVisible();
    await expect(
      list.getByText('Ohne Konto bleibt deine Merkliste auf diesem Gerät.'),
    ).toBeVisible();
    await expectNoBlockingFindings(fan);
    await fan.keyboard.press('Escape');

    // Signing in moves the list into the account (F-29).
    await signUp(fan, 'feed-fan');
    await fan.goto('/entdecken');
    await expect
      .poll(async () => {
        const response = await pollGet(fan.request, '/v1/me/watchlist');
        if (response === null) return [];
        const body = (await response.json()) as FeedAnswer;
        return body.cards.map((entry) => entry.creatorId);
      })
      .toContain(creator.creatorId);
    await expect
      .poll(() => fan.evaluate((key) => window.localStorage.getItem(key), DEVICE_WATCHLIST_KEY))
      .toBeNull();
    await fan.context().close();
  });

  test('a creator leaves the feed, adds a place and comes back', async ({ page, browser }) => {
    test.slow();
    const creator = await livePage(page, 'feed-studio', title());
    expect((await feedFor(page, creator.name)).total).toBe(1);

    await page.goto('/studio/einstellungen');
    const listed = page.getByRole('switch', { name: /^Im Entdecken-Feed zeigen/ });
    await expect(listed).toBeChecked();
    await hydrated(listed);
    await listed.uncheck();
    await expect(
      status(page, 'Deine Seite ist aus dem Entdecken-Feed ausgetragen.'),
    ).toBeAttached();
    await expect.poll(async () => (await feedFor(page, creator.name)).total).toBe(0);

    // Nobody else finds it either.
    const fan = await visitor(browser, page);
    await fan.goto(`/entdecken?suche=${encodeURIComponent(creator.name)}`);
    await expect(fan.getByText('Keine passenden Creator gefunden.')).toBeVisible();

    const city = page.getByRole('textbox', { name: 'Ort', exact: true });
    await city.fill(`  Zürich  `);
    await page.getByRole('button', { name: 'Ort speichern' }).click();
    await expect(status(page, 'Ort gespeichert.')).toBeAttached();

    await listed.check();
    await expect(status(page, 'Deine Seite erscheint im Entdecken-Feed.')).toBeAttached();
    await expect.poll(async () => (await feedFor(page, creator.name)).total).toBe(1);
    expect((await feedFor(page, creator.name)).cards[0]?.city).toBe('Zürich');

    await fan.reload();
    await expect(card(fan, creator.name)).toContainText('Musik, Zürich');
    await fan.context().close();

    // The settings stay after a reload.
    await page.reload();
    await expect(page.getByRole('switch', { name: /^Im Entdecken-Feed zeigen/ })).toBeChecked();
    await expect(page.getByRole('textbox', { name: 'Ort', exact: true })).toHaveValue('Zürich');
    await expectNoBlockingFindings(page);
  });

  test('the personal recommendation is switched on, learns, forgets and is switched off', async ({
    page,
  }) => {
    test.slow();
    const creator = await livePage(page, 'feed-reco', title());

    await page.goto('/konto/daten#empfehlung');
    const setting = page.locator('#empfehlung');
    await expect(setting.getByRole('heading', { name: 'Persönliche Empfehlung' })).toBeVisible();
    const consent = setting.getByRole('switch', { name: /^Passende Creator empfehlen/ });
    await expect(consent).not.toBeChecked();
    await hydrated(consent);
    await consent.check();
    await expect(setting.getByText('Die persönliche Empfehlung ist eingeschaltet.')).toBeVisible();

    // With consent the feed says so and learns from an opened profile.
    await page.goto(`/entdecken?suche=${encodeURIComponent(creator.name)}`);
    await expect(page.getByText('Sortiert nach deiner persönlichen Empfehlung.')).toBeVisible();
    const open = card(page, creator.name).getByRole('button', { name: creator.name, exact: true });
    await hydrated(open);
    const learned = page.waitForResponse(
      (response) =>
        response.url().endsWith('/v1/me/recommendation/signals') &&
        response.request().method() === 'POST',
    );
    await open.click();
    expect((await learned).ok()).toBe(true);
    await page.keyboard.press('Escape');

    await page.getByRole('link', { name: 'Empfehlung einstellen' }).click();
    await expect(page).toHaveURL(/\/konto\/daten#empfehlung$/);
    await page.getByRole('button', { name: 'Verlauf löschen' }).click();
    await expect(setting.getByText(/(Ein Eintrag|\d+ Einträge) gelöscht\./)).toBeVisible();
    await page.getByRole('button', { name: 'Verlauf löschen' }).click();
    await expect(setting.getByText('Es gab keinen Verlauf.')).toBeVisible();
    await expectNoBlockingFindings(page);

    await setting.getByRole('switch', { name: /^Passende Creator empfehlen/ }).uncheck();
    await expect(
      setting.getByText(
        'Die persönliche Empfehlung ist ausgeschaltet. Was der Feed über dich gelernt hat, und die Kanäle deiner Käufe sind gelöscht.',
      ),
    ).toBeVisible();
    await expect(setting.getByRole('button', { name: 'Verlauf löschen' })).toHaveCount(0);
    const answer = await page.request.get('/v1/me/recommendation');
    expect(((await answer.json()) as { enabled: boolean }).enabled).toBe(false);

    await page.goto(`/entdecken?suche=${encodeURIComponent(creator.name)}`);
    await expect(page.getByText('Zuletzt aktive Creator zuerst.')).toBeVisible();
  });

  test('the home page shows the feed and leads on to /entdecken', async ({ page, browser }) => {
    test.slow();
    const creator = await livePage(page, 'feed-home', title());

    const fan = await visitor(browser, page);
    await fan.goto('/');
    const feed = fan.getByRole('region', { name: 'Creator entdecken' });
    const search = feed.getByRole('searchbox', { name: 'Creator durchsuchen' });
    await hydrated(search);
    await search.fill(creator.name);
    await expect(card(fan, creator.name)).toBeVisible();
    await expect(feed.getByRole('link', { name: 'Alle ansehen' })).toHaveAttribute(
      'href',
      `/entdecken?suche=${encodeURIComponent(creator.name).replace(/%20/g, '+')}`,
    );

    // An example profile is marked as one.
    await fan.getByRole('contentinfo').scrollIntoViewIfNeeded();
    await expect(fan.getByText('Mit «Beispiel» markierte Profile sind erfunden.')).toBeVisible();
    await expectNoBlockingFindings(fan);

    await feed.getByRole('link', { name: 'Alle ansehen' }).click();
    await expect(fan).toHaveURL(/\/entdecken\?suche=/);
    await expect(fan.getByRole('heading', { level: 1, name: 'Creator entdecken.' })).toBeVisible();
    await expect(card(fan, creator.name)).toBeVisible();
    await expectNoBlockingFindings(fan);
    await fan.context().close();
  });
});
