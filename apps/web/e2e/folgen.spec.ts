import { expect, test, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { openPage, pageOrigin, setUpSecondFactor, type Creator } from './support/creator';
import { unsubscribePath } from './support/fans';
import { hydrated, openTab } from './support/hydration';
import { expectTeaserOpen, postTeaserCard } from './support/memberships';
import { freshAddress, signInLink } from './support/mail';
import { newPerson } from './support/staff';

// Following the free tier (F-41, PRD E-2): «Mitglied werden» on the free
// tier follows, opens the posts for followers in place and puts the fan on
// the page's e-mail list; «Nicht mehr folgen», the library and the link of
// the e-mail leave again. A visitor follows with the link of an e-mail.

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const FREE = 'Der erste Ton.';
const LOCKED = 'Nur für Follower: die Spur in voller Länge.';

/** The lock on the post's card on «Start». */
const locked = (page: Page, title: string) => postTeaserCard(page, title).locator('[data-lock]');

function headersOf(creator: Creator) {
  return { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN };
}

/** A live page with a free tier «Follower» and one post for its followers. */
async function followerPage(page: Page, title: string): Promise<Creator> {
  // Without tips and a shop the page sells nothing, so it needs no payout.
  const creator = await openPage(page, 'follow-page', {
    noOffer: true,
    areas: { off: ['tips', 'shop'] },
  });
  await setUpSecondFactor(page, creator);
  const tier = await page.request.post(`/v1/creators/${creator.creatorId}/tiers`, {
    headers: headersOf(creator),
    data: {
      kind: 'free',
      name: 'Follower',
      benefits: ['Neue Beiträge'],
      seatLimit: null,
      prices: [],
    },
  });
  expect(tier.status()).toBe(201);
  const post = await page.request.post(`/v1/creators/${creator.creatorId}/posts`, {
    headers: headersOf(creator),
    data: {
      kind: 'text',
      title,
      body: { free: FREE, locked: LOCKED },
      media: [],
      pollOptions: [],
      linkUrl: null,
      access: { audience: 'followers', tierIds: [], single: false, later: null },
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
  expect(post.status()).toBe(201);
  const publish = await page.request.post(`/v1/creators/${creator.creatorId}/page/publish`, {
    headers: headersOf(creator),
  });
  expect(publish.status()).toBe(200);
  return creator;
}

const membership = (page: Page) => page.locator('#sec-membership');

test.describe('Folgen der kostenlosen Stufe (F-41)', () => {
  test('a fan follows and leaves on the page, in the library and from the e-mail', async ({
    page,
    browser,
  }) => {
    test.slow();
    const viewport = page.viewportSize();
    const title = `Spur ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const creator = await followerPage(page, title);

    // The team does not follow its own page; as with a paid tier, it says so.
    await page.goto(pageOrigin(creator.address));
    const own = membership(page).getByRole('button', { name: 'Beitreten' });
    await hydrated(own);
    await own.click();
    await expect(membership(page).getByText('Deiner eigenen Seite folgst du nicht.')).toBeVisible();

    const fan = await newPerson(browser, 'follow-fan', viewport);
    await fan.page.goto(`${pageOrigin(creator.address)}/beitraege`);
    await expect(fan.page.getByText(FREE)).toBeVisible();
    await expect(fan.page.getByText(LOCKED)).toHaveCount(0);
    // On «Start» the post waits behind the glass, beside the tiers (F-91).
    await fan.page.goto(pageOrigin(creator.address));
    await expect(locked(fan.page, title)).toBeVisible();
    const join = membership(fan.page).getByRole('button', { name: 'Beitreten' });
    await hydrated(join);
    await join.click();
    await expect(membership(fan.page).getByText('Du folgst', { exact: true })).toBeVisible();
    await expect(membership(fan.page).getByText('Neue Beiträge kommen per E-Mail.')).toBeVisible();
    // The post for followers opens in place.
    await expectTeaserOpen(fan.page, title);
    await openTab(fan.page, 'Beiträge');
    await expect(fan.page.getByText(LOCKED)).toBeVisible();
    await expectNoBlockingFindings(fan.page);
    await fan.page.goBack();

    // A new visit knows the follow.
    await fan.page.reload();
    const leave = membership(fan.page).getByRole('button', { name: 'Nicht mehr folgen' });
    await hydrated(leave);
    await expectTeaserOpen(fan.page, title);
    await leave.click();
    await expect(
      membership(fan.page).getByText(`Du folgst ${creator.name} nicht mehr.`),
    ).toBeVisible();
    await expect(locked(fan.page, title)).toBeVisible();
    await membership(fan.page).getByRole('button', { name: 'Beitreten' }).click();
    await expect(membership(fan.page).getByText('Du folgst', { exact: true })).toBeVisible();

    // The library lists the follow and leaves it.
    await fan.page.goto('/bibliothek');
    const unfollow = fan.page.getByRole('button', { name: 'Nicht mehr folgen' });
    await expect(fan.page.getByText('Follower', { exact: true })).toBeVisible();
    await hydrated(unfollow);
    await expectNoBlockingFindings(fan.page);
    await unfollow.click();
    await expect(fan.page.getByText(`Du folgst ${creator.name} nicht mehr.`)).toBeVisible();
    await fan.page.goto(pageOrigin(creator.address));
    await expect(locked(fan.page, title)).toBeVisible();
    const again = membership(fan.page).getByRole('button', { name: 'Beitreten' });
    await hydrated(again);
    await again.click();
    await expectTeaserOpen(fan.page, title);

    // The link of a post's e-mail ends the follow; «Rückgängig» brings it back.
    const session = (await (await fan.page.request.get('/v1/auth/session')).json()) as {
      user: { id: string };
    };
    await fan.page.goto(unsubscribePath(session.user.id, creator.creatorId));
    await expect(
      fan.page.getByText(
        new RegExp(`^Du folgst ${creator.name} \\(.+\\) und bekommst neue Beiträge per E-Mail\\.`),
      ),
    ).toBeVisible();
    const stop = fan.page.getByRole('button', { name: 'E-Mails abbestellen' });
    await hydrated(stop);
    await expectNoBlockingFindings(fan.page);
    await stop.click();
    await expect(fan.page.getByText(`Du folgst ${creator.name} nicht mehr.`)).toBeVisible();
    await expect(
      fan.page.getByText(new RegExp(`^Du folgst ${creator.name} \\(.+\\) nicht mehr`)),
    ).toBeVisible();
    await fan.page.getByRole('button', { name: 'Rückgängig' }).click();
    await expect(
      fan.page.getByText(
        new RegExp(`^Du folgst ${creator.name} \\(.+\\) und bekommst neue Beiträge per E-Mail\\.`),
      ),
    ).toBeVisible();
    await fan.page.goto(`${pageOrigin(creator.address)}/beitraege`);
    await expect(fan.page.getByText(LOCKED)).toBeVisible();
    await fan.page.context().close();
  });

  test('a visitor follows with the link of an e-mail', async ({ page, browser }) => {
    test.slow();
    const viewport = page.viewportSize();
    const title = `Spur ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const creator = await followerPage(page, title);

    const context = await browser.newContext({
      baseURL: WEB_ORIGIN,
      locale: 'de-CH',
      ...(viewport === null ? {} : { viewport }),
    });
    const visitor = await context.newPage();
    await visitor.goto(pageOrigin(creator.address));
    const join = membership(visitor).getByRole('button', { name: 'Beitreten' });
    await hydrated(join);
    await join.click();
    const dialog = visitor.getByRole('dialog', { name: `${creator.name} folgen` });
    await expect(dialog.getByLabel('E-Mail-Adresse')).toBeFocused();
    await dialog.getByLabel('E-Mail-Adresse').fill('kein-at');
    await dialog.getByRole('button', { name: 'Link senden' }).click();
    await expect(dialog.getByText('Gib eine gültige E-Mail-Adresse ein.')).toBeVisible();
    await expectNoBlockingFindings(visitor);
    const address = freshAddress('follow-visitor');
    await dialog.getByLabel('E-Mail-Adresse').fill(address);
    await dialog.getByRole('button', { name: 'Link senden' }).click();
    const sent = visitor.getByRole('dialog', { name: 'Schau in dein Postfach' });
    await expect(sent.getByText(`Wir haben dir einen Link an ${address} geschickt.`)).toBeVisible();
    await expectNoBlockingFindings(visitor);
    await sent.getByRole('button', { name: 'Fertig' }).click();
    await expect(sent).toBeHidden();

    // The link signs in, follows and goes back to the page.
    const link = await signInLink(address);
    expect(link).toContain(`&folgen=${creator.creatorId}`);
    await visitor.goto(link);
    await visitor.waitForURL(new RegExp(`^${pageOrigin(creator.address)}/?$`));
    await expect(membership(visitor).getByText('Du folgst', { exact: true })).toBeVisible();
    await expectTeaserOpen(visitor, title);
    await openTab(visitor, 'Beiträge');
    await expect(visitor.getByText(LOCKED)).toBeVisible();
    await expectNoBlockingFindings(visitor);
    await context.close();
  });
});
