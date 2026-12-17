import { expect, test, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { pageOrigin } from './support/creator';
import { hydrated } from './support/hydration';
import { membershipScene, postCard, postTeaserCard, tierCard } from './support/memberships';

/**
 * The tabs of a page as views of their own (F-91 point 3, BAUPLAN section 32
 * part 2b): «Start» with the newest posts in short, «Mitgliedschaft» and
 * «Beiträge» under their own address, switched without loading the page
 * again, the back button, and the old links to `/#beitrag-…`.
 */

async function markDocument(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { aeraKept: boolean }).aeraKept = true;
  });
}

const documentKept = (page: Page) =>
  page.evaluate(() => (window as unknown as { aeraKept?: boolean }).aeraKept === true);

test('the tabs are views with their own address', async ({ page, browser }) => {
  test.slow();
  const scene = await membershipScene(page, 'reiter');
  const { creator, post } = scene;
  const origin = pageOrigin(creator.address);
  const context = await browser.newContext({ viewport: page.viewportSize() });
  const at = await context.newPage();

  // «Start»: the tabs, the tiers and the post in short, locked behind the glass.
  await at.goto(`${origin}/`);
  const tabs = at.getByRole('navigation', { name: 'Bereiche der Seite' });
  await expect(tabs.getByRole('link')).toHaveText(['Start', 'Mitgliedschaft', 'Beiträge']);
  await expect(tabs.getByRole('link', { name: 'Start' })).toHaveAttribute('aria-current', 'page');
  await expect(tierCard(at, 'Fan')).toBeVisible();
  const teaser = postTeaserCard(at, post.title);
  await expect(teaser.getByText('Mitglied werden')).toBeVisible();
  await expect(teaser.getByText('Für Mitglieder')).toBeVisible();
  await expect(postCard(at, post.title)).toHaveCount(0);
  // Rule 4: the card on «Start» carries nothing of the locked part.
  expect(await at.content()).not.toContain(post.locked);
  await expectNoBlockingFindings(at);

  // The card leads to the post in «Beiträge», without loading the page again.
  const link = teaser.getByRole('link', { name: post.title });
  await hydrated(link);
  await markDocument(at);
  await link.click();
  await expect(at).toHaveURL(`${origin}/beitraege#beitrag-${post.id}`);
  await expect(tabs.getByRole('link', { name: 'Beiträge' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  const card = postCard(at, post.title);
  await expect(card.getByText(post.free)).toBeVisible();
  await expect(card).toBeInViewport();
  await expect(tierCard(at, 'Fan')).toHaveCount(0);
  expect(await documentKept(at)).toBe(true);
  await expectNoBlockingFindings(at);

  // Back leads to «Start», still without a reload.
  await at.goBack();
  await expect(at).toHaveURL(`${origin}/`);
  await expect(tabs.getByRole('link', { name: 'Start' })).toHaveAttribute('aria-current', 'page');
  await expect(postTeaserCard(at, post.title)).toBeVisible();
  expect(await documentKept(at)).toBe(true);

  // The glass's «Mitglied werden» leads to the tiers in «Mitgliedschaft».
  await tabs.getByRole('link', { name: 'Beiträge' }).click();
  await expect(at).toHaveURL(`${origin}/beitraege`);
  await postCard(at, post.title).getByRole('link', { name: 'Mitglied werden' }).click();
  await expect(at).toHaveURL(`${origin}/mitgliedschaft#sec-membership`);
  await expect(tierCard(at, 'Fan')).toBeVisible();
  await expect(at.locator('#sec-posts')).toHaveCount(0);
  expect(await documentKept(at)).toBe(true);

  // Each view loads on its own address, with its name in the title.
  await at.goto(`${origin}/beitraege`);
  await expect(at).toHaveTitle(new RegExp(`^Beiträge · ${creator.name}`));
  await expect(postCard(at, post.title).getByText(post.free)).toBeVisible();
  await expect(tabs.getByRole('link', { name: 'Beiträge' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expectNoBlockingFindings(at);
  await at.goto(`${origin}/mitgliedschaft`);
  await expect(at).toHaveTitle(new RegExp(`^Mitgliedschaft · ${creator.name}`));
  await expect(tierCard(at, 'Backstage')).toBeVisible();
  await expectNoBlockingFindings(at);

  // Links from before the tabs (e-mails, the library) still reach the post.
  await at.goto(`${origin}/#beitrag-${post.id}`);
  await expect(at).toHaveURL(`${origin}/beitraege#beitrag-${post.id}`);
  await expect(postCard(at, post.title)).toBeInViewport();

  // A tab the page does not show, and an unknown one, are not found.
  expect((await at.goto(`${origin}/shop`))?.status()).toBe(404);
  expect((await at.goto(`${origin}/irgendwas`))?.status()).toBe(404);

  // The sitemap lists the views the page shows.
  const sitemap = (await (await at.goto(`${origin}/sitemap.xml`))?.text()) ?? '';
  expect(sitemap).toContain(`${origin}/beitraege`);
  expect(sitemap).toContain(`${origin}/mitgliedschaft`);
  expect(sitemap).not.toContain(`${origin}/shop`);
  await context.close();
});
