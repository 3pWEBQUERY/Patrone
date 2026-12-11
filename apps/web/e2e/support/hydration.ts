import { expect, type Locator } from '@playwright/test';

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
