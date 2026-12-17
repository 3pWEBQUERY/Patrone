import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { pageOrigin } from './support/creator';
import { openTab } from './support/hydration';
import { pngPicture } from './support/image';
import { shopScene } from './support/shop';

/**
 * The picture of a product (F-91, Bild 3; BAUPLAN section 32 part 2c): chosen
 * in the product dialog, checked by the worker, and shown on the card in
 * the shop and on «Start». Its file is opened by the one access check, as
 * the card is; taken off, it is gone for fans.
 */

/** The picture loaded: the access check let it through and the browser decoded it. */
async function expectLoaded(picture: Locator): Promise<void> {
  await expect(picture).toBeVisible();
  await expect
    .poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth), {
      timeout: 30_000,
    })
    .toBeGreaterThan(0);
}

function startTile(page: Page, name: string): Locator {
  return page.locator('[data-product]').filter({ hasText: name }).locator('img');
}

test('a product shows its picture on its cards', async ({ page, browser }) => {
  test.slow();
  const { creator, product } = await shopScene(page, 'produktbild');

  // «Mein Bereich»: the dialog takes a picture, which the worker checks.
  await page.goto('/mein-bereich');
  const shop = page.locator('[data-section=shop]');
  await shop.getByRole('button', { name: 'Bearbeiten', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Produkt bearbeiten' });
  const field = dialog.getByRole('group', { name: 'Bild' });
  await expect(field.getByText('Erscheint auf der Karte im Shop und auf «Start».')).toBeVisible();
  // Not a picture: refused before anything is uploaded.
  await field.getByLabel('Bild wählen').setInputFiles({
    name: 'notizen.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Keine Bilddatei'),
  });
  await expect(field.getByRole('alert')).toHaveText(
    'Dieses Format geht nicht. Nimm JPG, PNG oder WebP.',
  );
  await field.getByLabel('Bild wählen').setInputFiles({
    name: 'notenheft.png',
    mimeType: 'image/png',
    buffer: pngPicture(960, 540, [200, 120, 90]),
  });
  await expect(field.getByRole('img', { name: 'Bild des Produkts' })).toBeVisible({
    timeout: 60_000,
  });
  await expect(field.getByText('Wird geprüft …')).toHaveCount(0, { timeout: 60_000 });
  await expect(field.getByLabel('Bild ersetzen')).toBeAttached();
  await expectNoBlockingFindings(page);
  await dialog.getByRole('button', { name: 'Produkt speichern' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Produkt gespeichert.')).toBeVisible();
  await expectLoaded(shop.locator('img'));

  // A visitor sees it on «Start» and in the shop, opened by the access check.
  const context = await browser.newContext({ viewport: page.viewportSize() });
  const at = await context.newPage();
  const origin = pageOrigin(creator.address);
  await at.goto(`${origin}/`);
  await expectLoaded(startTile(at, product.name));
  await expectNoBlockingFindings(at);
  await openTab(at, 'Shop');
  const card = at.locator('#sec-shop').locator(`[id^="produkt-"]`);
  await expect(card.getByRole('heading', { name: product.name })).toBeVisible();
  await expectLoaded(card.locator('img'));
  await expectNoBlockingFindings(at);

  // Taken off, it goes to the trash: fans no longer get it.
  const src = await card.locator('img').getAttribute('src');
  expect(src).not.toBeNull();
  await shop.getByRole('button', { name: 'Bearbeiten', exact: true }).click();
  const again = page.getByRole('dialog', { name: 'Produkt bearbeiten' });
  await expect(again.getByRole('img', { name: 'Bild des Produkts' })).toBeVisible();
  await again.getByRole('button', { name: 'Bild entfernen' }).click();
  await expect(again.getByRole('img', { name: 'Bild des Produkts' })).toHaveCount(0);
  await expect(again.getByLabel('Bild wählen')).toBeFocused();
  await again.getByRole('button', { name: 'Produkt speichern' }).click();
  await expect(again).toBeHidden();
  await expect(shop.locator('img')).toHaveCount(0);

  await at.goto(`${origin}/shop`);
  await expect(card.getByRole('heading', { name: product.name })).toBeVisible();
  await expect(card.locator('img')).toHaveCount(0);
  // The file itself answers as if it were not there (the request context
  // cannot reach the page's own host, so the page asks).
  const status = await at.evaluate(async (url) => (await fetch(url)).status, src ?? '');
  expect(status).toBe(404);
  await context.close();
});
