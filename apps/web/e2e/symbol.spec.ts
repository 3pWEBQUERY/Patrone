import { expect, test } from '@playwright/test';
import { pageOrigin } from './support/creator';

/**
 * F-68: Aera has an icon for the browser tab, bookmarks and the home screen
 * of a phone: the four bars of the wordmark in ink on paper. Creator pages on
 * their own host show it too; their paths never reach the page route.
 */

test('the platform names its icons, and the browser finds them', async ({ page, request }) => {
  await page.goto('/');
  await expect(page.locator('link[rel="icon"][type="image/svg+xml"]')).toHaveCount(1);
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'href',
    '/manifest.webmanifest',
  );

  const favicon = await request.get('/favicon.ico');
  expect(favicon.status()).toBe(200);
  expect(favicon.headers()['content-type']).toContain('image/x-icon');

  const svg = await request.get('/icon.svg');
  expect(svg.status()).toBe(200);
  expect(await svg.text()).toContain('#242333');

  const manifest = await request.get('/manifest.webmanifest');
  expect(manifest.status()).toBe(200);
  const body = (await manifest.json()) as { name: string; icons: { src: string }[] };
  expect(body.name).toBe('Aera');
  for (const icon of body.icons) {
    const file = await request.get(icon.src);
    expect(file.status(), icon.src).toBe(200);
    expect(file.headers()['content-type']).toBe('image/png');
  }
});

test('a creator page on its own host serves the same icons', async ({ page }) => {
  // No page has to exist: the icons are the same on every host. The browser
  // opens them, as it resolves the page's host the way the tests elsewhere do.
  const origin = pageOrigin('icons-test');
  for (const path of ['/favicon.ico', '/icon.svg', '/apple-icon.png', '/icons/icon-192.png']) {
    const response = await page.goto(`${origin}${path}`);
    expect(response?.status(), path).toBe(200);
  }
});
