import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import {
  openMyArea,
  openPage,
  pageOrigin,
  setUpSecondFactor,
  type Creator,
} from './support/creator';
import { hydrated } from './support/hydration';

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

// A page that sells nothing yet: posts only, no first offer. It needs no
// payout to go live; setting one up is open but not required.
const FREE_PAGE = { noOffer: true, areas: { off: ['tips', 'shop'] } } as const;

async function writePost(page: Page, creator: Creator, title: string): Promise<void> {
  const response = await page.request.post(`/v1/creators/${creator.creatorId}/posts`, {
    headers: { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN },
    data: {
      kind: 'text',
      title,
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
  expect(response.status()).toBe(201);
}

async function pageCall(
  page: Page,
  creator: Creator,
  method: 'POST' | 'PATCH',
  path: string,
  data?: object,
) {
  return page.request.fetch(`/v1/creators/${creator.creatorId}/page${path}`, {
    method,
    headers: { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN },
    data,
  });
}

/** On narrow screens the rail starts folded, as in the template; wide, it is open. */
async function unfold(page: Page, rail: Locator): Promise<void> {
  if ((page.viewportSize()?.width ?? 1440) > 1020) return;
  const toggle = rail.getByRole('button', { name: 'Checkliste ein- oder ausklappen' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  // It is called right after a reload: a click before React takes the button
  // over reaches no handler.
  await hydrated(toggle);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

test.describe('Checkliste und Veröffentlichen', () => {
  test('leads through the checklist to a live page and back', async ({ page }) => {
    test.slow();
    const creator = await openMyArea(page, 'launch', FREE_PAGE);
    const bar = page.getByRole('banner');
    await expect(bar.getByText('Entwurf', { exact: true })).toBeVisible();

    // The checklist: the page exists, the look, the first post and the payout
    // are open. Only the post is required.
    const rail = page.getByRole('complementary', { name: 'Checkliste' });
    await expect(rail.getByRole('heading', { name: /Bis deine Seite\s*live ist\./ })).toBeVisible();
    await expect(rail.getByText('1 von 4 erledigt')).toBeVisible();
    await expect(rail.getByText('1 Pflichtpunkt offen')).toBeVisible();
    await unfold(page, rail);
    const publish = rail.getByRole('button', { name: 'Seite veröffentlichen' });
    await expect(publish).toBeDisabled();
    await expect(rail.getByText('Es fehlt noch: Ersten Beitrag veröffentlichen.')).toBeVisible();
    await expect(rail.getByText(`${creator.address}.`, { exact: false }).first()).toBeVisible();
    const payout = rail.getByRole('listitem').filter({ hasText: 'Auszahlung einrichten' });
    await expect(payout.getByText('Kommt später', { exact: true })).toHaveCount(0);
    await expect(payout.getByRole('button')).toHaveCount(1);
    await expectNoBlockingFindings(page);

    // «Profilbild und Titelbild hochladen» leads to the cover.
    await rail.getByRole('button', { name: /Profilbild und Titelbild hochladen/ }).click();
    await expect(
      page.getByText('Wähle oben ein Titelbild oder tippe auf die Kamera am Profilbild.'),
    ).toBeVisible();
    await expect(page.getByLabel('Titelbild hochladen')).toBeFocused();

    // «Ersten Beitrag veröffentlichen» opens a new post.
    await rail.getByRole('button', { name: /Ersten Beitrag veröffentlichen/ }).click();
    const post = page.getByRole('dialog', { name: 'Neuer Beitrag' });
    await post.getByLabel('Titel', { exact: true }).fill('Der erste Ton');
    await post.getByLabel('Text', { exact: true }).fill('Hallo zusammen.');
    await post.getByRole('button', { name: 'Veröffentlichen' }).click();
    await expect(post).toBeHidden();
    await expect(rail.getByText('2 von 4 erledigt')).toBeVisible();
    await expect(rail.getByText('Bereit zum Start')).toBeVisible();
    await expect(
      rail.getByText(
        'Alle Pflichtpunkte sind erfüllt. Offene Punkte kannst du auch danach erledigen.',
      ),
    ).toBeVisible();
    await expect(publish).toBeEnabled();

    // Without a second factor the dialog leads to the account page (F-07).
    await publish.click();
    const dialog = page.getByRole('dialog', { name: 'Seite veröffentlichen?' });
    await expect(dialog.getByText('Live gehen: 1 Beitrag.')).toBeVisible();
    await expect(
      dialog.getByText('Du kannst die Seite jederzeit wieder offline nehmen.'),
    ).toBeVisible();
    await expect(
      dialog.getByText(/Zum Veröffentlichen brauchst du einen zweiten Faktor\./),
    ).toBeVisible();
    const setUp = dialog.getByRole('link', { name: 'Zweiten Faktor einrichten' });
    await expect(setUp).toHaveAttribute('href', '/konto/sicherheit?zurueck=%2Fmein-bereich');
    await expect(setUp).toBeFocused();
    await expect(dialog.getByRole('button', { name: 'Jetzt veröffentlichen' })).toHaveCount(0);
    await expectNoBlockingFindings(page);
    await dialog.getByRole('button', { name: 'Noch nicht' }).click();
    await expect(dialog).toBeHidden();
    await expect(publish).toBeFocused();

    // With an authenticator app the page goes live.
    await setUpSecondFactor(page, creator);
    await page.reload();
    await unfold(page, rail);
    await publish.click();
    await expect(dialog.getByText(/zweiten Faktor/)).toHaveCount(0);
    const confirm = dialog.getByRole('button', { name: 'Jetzt veröffentlichen' });
    await expect(confirm).toBeFocused();
    await confirm.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('Deine Seite ist live.', { exact: true }).last()).toBeVisible();
    await expect(bar.getByText('Öffentlich', { exact: true })).toBeVisible();

    // The overview: the link, the figures from the ledger, what is left.
    const overview = page.getByRole('complementary', { name: 'Übersicht' });
    await expect(overview.getByRole('heading', { name: /Deine Seite\s*ist live\./ })).toBeVisible();
    await expect(overview.getByText('Noch keine Zahlen')).toHaveCount(0);
    await expect(overview.getByText('Umsatz diesen Monat').locator('..')).toContainText('CHF 0.00');
    await expect(overview.getByText('Neue Mitglieder').locator('..')).toContainText('0');
    await expect(overview.getByRole('heading', { name: 'Als Nächstes' })).toBeVisible();
    await expect(
      overview.getByRole('button', { name: /Profilbild und Titelbild hochladen/ }),
    ).toBeVisible();
    await overview.getByRole('button', { name: 'Link kopieren' }).click();
    // Without clipboard permission the toast shows the link to copy by hand.
    await expect(
      page.getByText(new RegExp(`^(Link kopiert\\.|Dein Link: .*${creator.address}\\..+)$`)),
    ).toBeVisible();
    await expectNoBlockingFindings(page);

    // Offline and back with «Rückgängig».
    await overview.getByRole('button', { name: 'Seite offline nehmen' }).click();
    await expect(page.getByText('Deine Seite ist wieder ein Entwurf.')).toBeVisible();
    await expect(bar.getByText('Entwurf', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Rückgängig' }).click();
    await expect(bar.getByText('Öffentlich', { exact: true })).toBeVisible();
    await expect(overview).toBeVisible();

    // «Betrieben mit Aera» closes the page; next to it, the search engines.
    await expect(page.getByText('Betrieben mit Aera')).toBeVisible();
    const open = page.getByRole('button', { name: 'Suchmaschinen' });
    await open.click();
    const seo = page.getByRole('dialog', { name: 'Suchmaschinen' });
    const title = seo.getByLabel('Titel');
    await expect(title).toBeFocused();
    await expect(
      seo.getByText(`Leer lassen, dann steht «${creator.name} – Aera» da.`),
    ).toBeVisible();
    await title.fill('x'.repeat(71));
    await expect(seo.getByText('Höchstens 70 Zeichen.')).toBeVisible();
    await seo.getByLabel('Beschreibung').focus();
    await seo.getByRole('button', { name: 'Speichern' }).click();
    await expect(title).toBeFocused();
    await expectNoBlockingFindings(page);
    await title.fill('Mara spielt Cello');
    await seo.getByLabel('Beschreibung').fill('Neue Stücke jede Woche.');
    await seo.getByRole('button', { name: 'Speichern' }).click();
    await expect(seo).toBeHidden();
    await expect(page.getByText('Gespeichert.', { exact: true }).last()).toBeVisible();
    await page.reload();
    await hydrated(open);
    await open.click();
    await expect(seo.getByLabel('Titel')).toHaveValue('Mara spielt Cello');
    await expect(seo.getByLabel('Beschreibung')).toHaveValue('Neue Stücke jede Woche.');
  });
});

test.describe('the live page for everyone', () => {
  test('shows the page, its links, sitemap and robots', async ({ page, browser, browserName }) => {
    test.skip(
      browserName !== 'chromium',
      'Only Chromium resolves every name under localhost by itself; the others need /etc/hosts.',
    );
    const creator = await openPage(page, 'launch-host', FREE_PAGE);
    await writePost(page, creator, 'Der erste Ton');
    await setUpSecondFactor(page, creator);
    const seo = await pageCall(page, creator, 'PATCH', '', {
      seoTitle: 'Mara spielt Cello',
      seoDescription: 'Neue Stücke jede Woche.',
    });
    expect(seo.status()).toBe(200);
    const origin = pageOrigin(creator.address);

    // Before publishing: nothing for search engines, nothing for strangers.
    const fans = await browser.newContext({ locale: 'de-CH' });
    const fan = await fans.newPage();
    expect((await fan.goto(`${origin}/`))?.status()).toBe(404);
    // Node does not resolve names under localhost; the browser does.
    expect((await fan.goto(`${origin}/sitemap.xml`))?.status()).toBe(404);
    const closed = await fan.goto(`${origin}/robots.txt`);
    expect(await closed?.text()).toContain('Disallow: /');

    expect((await pageCall(page, creator, 'POST', '/publish')).status()).toBe(200);

    // The page itself, with what search engines read.
    expect((await fan.goto(`${origin}/`))?.status()).toBe(200);
    await expect(fan).toHaveTitle('Mara spielt Cello');
    await expect(fan.locator('meta[name=description]')).toHaveAttribute(
      'content',
      'Neue Stücke jede Woche.',
    );
    await expect(fan.locator('meta[name=robots]')).not.toHaveAttribute('content', /noindex/);
    await expect(fan.locator('link[rel=canonical]')).toHaveAttribute('href', `${origin}/`);
    await expect(fan.locator('meta[property="og:title"]')).toHaveAttribute(
      'content',
      'Mara spielt Cello',
    );
    await expect(fan.getByRole('heading', { name: creator.name, level: 1 })).toBeVisible();
    // «Betrieben mit Aera» in the foot, and the visitor bar's mark above (F-91).
    await expect(fan.getByRole('link', { name: 'Aera', exact: true })).toHaveAttribute(
      'href',
      WEB_ORIGIN,
    );
    await expect(fan.getByRole('link', { name: 'Aera, zur Startseite' })).toHaveAttribute(
      'href',
      `${WEB_ORIGIN}/`,
    );
    await expectNoBlockingFindings(fan);

    // The link page for profiles elsewhere.
    expect((await fan.goto(`${origin}/links`))?.status()).toBe(200);
    await expect(fan).toHaveTitle(`${creator.name} – Links`);
    const links = fan.getByRole('navigation', { name: `Angebote von ${creator.name}` });
    await expect(links.getByRole('link', { name: /Beiträge lesen/ })).toHaveAttribute(
      'href',
      // «Beiträge» has its own view (F-91 point 3).
      `${origin}/beitraege`,
    );
    await expect(links.getByRole('link', { name: 'Ganze Seite ansehen' })).toHaveAttribute(
      'href',
      `${origin}/`,
    );
    await expect(fan.getByText('Betrieben mit Aera')).toBeVisible();
    await expectNoBlockingFindings(fan);

    const sitemap = await fan.goto(`${origin}/sitemap.xml`);
    expect(sitemap?.status()).toBe(200);
    expect(sitemap?.headers()['content-type']).toContain('xml');
    const xml = (await sitemap?.text()) ?? '';
    expect(xml).toContain(`<loc>${origin}/</loc>`);
    expect(xml).toContain(`<loc>${origin}/links</loc>`);
    expect(xml).toContain(`<loc>${origin}/beitraege</loc>`);
    const robots = (await (await fan.goto(`${origin}/robots.txt`))?.text()) ?? '';
    expect(robots).toContain('Allow: /');
    expect(robots).toContain(`Sitemap: ${origin}/sitemap.xml`);

    // Offline again: gone for everyone but the team.
    expect((await pageCall(page, creator, 'POST', '/unpublish')).status()).toBe(200);
    expect((await fan.goto(`${origin}/`))?.status()).toBe(404);
    expect((await fan.goto(`${origin}/links`))?.status()).toBe(404);
    expect((await fan.goto(`${origin}/sitemap.xml`))?.status()).toBe(404);
    await fans.close();
  });
});
