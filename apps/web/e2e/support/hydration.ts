import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Waits until React has taken the element over. Until then a click or a play
 * reaches no handler and is lost, which on a busy development server can take
 * a while after the page shows.
 */
export async function hydrated(locator: Locator): Promise<void> {
  await expect
    .poll(
      () =>
        locator.evaluate((node) =>
          Object.keys(node).some((key) => key.startsWith('__reactProps$')),
        ),
      { timeout: 30_000 },
    )
    .toBe(true);
}

/**
 * Opens a tab of the page as fans see it (F-91 point 3): on the page's own
 * host and in «Als Fan ansehen», without loading the page again.
 */
export async function openTab(page: Page, name: string): Promise<void> {
  const tab = page
    .getByRole('navigation', { name: 'Bereiche der Seite' })
    .getByRole('link', { name, exact: true });
  await hydrated(tab);
  await tab.click();
  await expect(tab).toHaveAttribute('aria-current', 'page');
}
