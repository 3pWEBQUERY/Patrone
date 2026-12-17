import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { pageOrigin } from './support/creator';
import { hydrated } from './support/hydration';
import { shopScene, type ShopScene } from './support/shop';
import { newPerson } from './support/staff';
import { PAY_WITH, useStripeStandIn } from './support/stripe-js';

/**
 * What buyers keep when the creator deletes what they bought (F-59): the post
 * and the product leave the page and the shop, and stay in the buyer's
 * library, the post readable on a page of its own. The creator is told so
 * before deleting. Stripe is the local stand-in of apps/api/test/e2e-stripe.ts.
 */

/** The card of a post, found by its title. */
const card = (scope: Locator, title: string) =>
  scope.locator('article', {
    has: scope.page().getByRole('heading', { name: title, level: 3, exact: true }),
  });

/** The fan buys the post and the product of the scene, both by card. */
async function buyBoth(fan: Page, scene: ShopScene): Promise<void> {
  const { creator, post, product } = scene;
  await fan.goto(`${pageOrigin(creator.address)}/beitraege`);

  const sold = card(fan.locator('#sec-posts'), post.title);
  const unlock = sold.getByRole('button', { name: 'Freischalten' });
  await hydrated(unlock);
  await unlock.click();
  const unlocking = fan.getByRole('dialog', { name: 'Beitrag freischalten' });
  await unlocking
    .getByRole('group', { name: 'Zahlung' })
    .getByRole('button', { name: PAY_WITH.card })
    .click();
  await expect(sold.getByText(post.locked)).toBeVisible();
  const unlocked = fan.getByRole('dialog', { name: 'Freigeschaltet' });
  await unlocked.getByRole('button', { name: 'Beitrag ansehen' }).click();
  await expect(unlocked).toBeHidden();

  await fan.goto(`${pageOrigin(creator.address)}/shop`);
  const item = fan
    .locator('#sec-shop')
    .getByRole('heading', { name: product.name, level: 3 })
    .locator('..');
  const buy = item.getByRole('button', { name: 'Kaufen' });
  await hydrated(buy);
  await buy.click();
  const buying = fan.getByRole('dialog', { name: `«${product.name}» kaufen` });
  await buying
    .getByRole('group', { name: 'Zahlung' })
    .getByRole('button', { name: PAY_WITH.card })
    .click();
  const done = fan.getByRole('dialog', { name: 'Danke für deinen Kauf' });
  await expect(done).toBeVisible();
  await done.getByText('Schliessen', { exact: true }).click();
  await expect(done).toBeHidden();
}

test.describe('Gelöschtes, das gekauft wurde (F-59)', () => {
  test('the buyer keeps a deleted post and product in the library', async ({ page, browser }) => {
    test.slow();
    const scene = await shopScene(page, 'geloescht');
    const { creator, post, product } = scene;
    const fan = await newPerson(browser, 'geloescht-fan', page.viewportSize());
    const at = fan.page;
    await useStripeStandIn(at.context());
    await buyBoth(at, scene);

    // The creator is told before deleting that buyers keep what they bought.
    await page.goto('/mein-bereich');
    const posts = page.locator('[data-section=posts]');
    await card(posts, post.title).getByRole('button', { name: 'Bearbeiten' }).click();
    const editPost = page.getByRole('dialog', { name: 'Beitrag bearbeiten' });
    await editPost.getByRole('button', { name: 'Löschen' }).click();
    await expect(
      editPost.getByText(
        'Wer den Beitrag gekauft hat, behält ihn in der Bibliothek. Neu kaufen kann ihn niemand mehr.',
      ),
    ).toBeVisible();
    await expectNoBlockingFindings(page);
    await editPost.getByRole('button', { name: 'Ja, löschen' }).click();
    await expect(page.getByText('Beitrag gelöscht.')).toBeVisible();

    const shop = page.locator('[data-section=shop]');
    await shop.getByRole('button', { name: 'Bearbeiten', exact: true }).click();
    const editProduct = page.getByRole('dialog', { name: 'Produkt bearbeiten' });
    await editProduct.getByRole('button', { name: 'Löschen' }).click();
    await expect(
      editProduct.getByText(
        'Wer das Produkt gekauft hat, behält es in der Bibliothek. Neu kaufen kann es niemand mehr.',
      ),
    ).toBeVisible();
    await editProduct.getByRole('button', { name: 'Ja, löschen' }).click();
    await expect(page.getByText('Produkt gelöscht.')).toBeVisible();

    // The page no longer shows either, not even to the buyer.
    await at.goto(`${pageOrigin(creator.address)}/`);
    await expect(at.getByRole('heading', { name: post.title, level: 3 })).toHaveCount(0);
    await expect(at.getByRole('heading', { name: product.name, level: 3 })).toHaveCount(0);

    // The library keeps both, says why, and the file still comes.
    await at.goto('/bibliothek');
    const held = at.getByRole('region', { name: creator.name });
    const keptPost = held.getByRole('listitem').filter({ hasText: post.title });
    await expect(
      keptPost.getByText('Nicht mehr auf der Seite. Er bleibt hier für dich.'),
    ).toBeVisible();
    const keptProduct = held
      .getByRole('listitem')
      .filter({ has: at.getByText(product.name, { exact: true }) });
    await expect(
      keptProduct.getByText('Nicht mehr auf der Seite. Die Dateien bleiben hier für dich.'),
    ).toBeVisible();
    const download = held.getByRole('link', { name: `${product.fileName} herunterladen` });
    await expect(download).toBeVisible();
    const file = await at.request.get((await download.getAttribute('href')) ?? '');
    expect(file.status()).toBe(200);
    expect(file.headers()['content-type']).toContain('application/pdf');
    await expectNoBlockingFindings(at);

    // The post opens on a page of its own in the library, all of it.
    await keptPost.getByRole('link', { name: post.title }).click();
    await expect(at).toHaveURL(`/bibliothek/beitrag/${creator.creatorId}/${post.id}`);
    await expect(at.getByRole('heading', { name: post.title })).toBeVisible();
    await expect(at.getByText(`Gekauft bei ${creator.name}`)).toBeVisible();
    await expect(at.getByText(post.free)).toBeVisible();
    await expect(at.getByText(post.locked)).toBeVisible();
    await expectNoBlockingFindings(at);
    await at.getByRole('link', { name: 'Zurück zur Bibliothek' }).click();
    await expect(at).toHaveURL('/bibliothek');

    // Nobody else reads it there: the creator's own account gets «not found».
    const stranger = await page.goto(`/bibliothek/beitrag/${creator.creatorId}/${post.id}`);
    expect(stranger?.status()).toBe(404);
    await at.context().close();
  });
});
