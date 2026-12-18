import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { openMyArea, type Creator } from './support/creator';
import { openTab } from './support/hydration';

/**
 * «Früher Zugang für …» (BAUPLAN §31 part 5a, PRD V-10, image 6 of
 * 16.12.2026): a post «ab Stufe Atelier» goes to «Studio-Pass» first; for
 * the hours chosen, Atelier members find it locked with the time it opens
 * to them. A single sale is open from the start.
 */

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

function heading(page: Page, name: string) {
  return page.getByRole('heading', { level: 1, name, exact: true });
}

function preview(page: Page) {
  return page.getByRole('region', { name: 'So sehen es Nicht-Mitglieder' });
}

function toast(page: Page, text: string) {
  return page.getByRole('status').filter({ hasText: text });
}

const fanPosts = (page: Page) => page.locator('#sec-posts');

/** The card of a post, found by its title. */
const card = (scope: Locator, title: string) =>
  scope.locator('article', {
    has: scope.page().getByRole('heading', { name: title, level: 3, exact: true }),
  });

/** A dearer tier, «Studio-Pass» at CHF 12 a month. */
async function addStudioPass(page: Page, creator: Creator): Promise<void> {
  const response = await page.request.post(`/v1/creators/${creator.creatorId}/tiers`, {
    headers: { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN },
    data: {
      kind: 'paid',
      name: 'Studio-Pass',
      benefits: ['48 Stunden früher Zugang'],
      seatLimit: null,
      prices: [{ currency: 'CHF', interval: 'month', amount: 1200, converted: false }],
    },
  });
  expect(response.status(), 'POST tier Studio-Pass').toBe(201);
}

test.describe('Früher Zugang', () => {
  test('gives the dearer tier a post first and tells the others when it opens', async ({
    page,
  }) => {
    test.slow();
    const creator = await openMyArea(page, 'frueher-zugang', {
      tier: { name: 'Atelier', amount: 500 },
    });
    await addStudioPass(page, creator);

    await page.goto('/studio/inhalte/neu');
    await expect(heading(page, 'Neuer Beitrag')).toBeVisible();
    await page.getByRole('textbox', { name: 'Titel', exact: true }).fill('Studio-Tagebuch 12');
    await page
      .getByLabel('Text', { exact: true })
      .fill('Diese Woche habe ich das Set umgebaut.\n\n[Ab hier gesperrt]\n\nDer Aufbauplan.');
    await page.getByRole('radio', { name: 'Mitglieder oder Einzelkauf', exact: true }).check();
    await page.getByLabel('Ab Stufe').selectOption({ label: 'Atelier' });
    await page.getByLabel('Einzelpreis').fill('9');

    // Image 6: «Früher Zugang für Studio-Pass», «48 Stunden».
    const early = page.getByLabel('Früher Zugang für Studio-Pass');
    await expect(early).toHaveValue('');
    await expect(
      page.getByText('Alle Stufen des Beitrags lesen ihn ab der Veröffentlichung.'),
    ).toBeVisible();
    await early.selectOption({ label: '48 Stunden' });
    await expect(page.getByText(/^Ab der Veröffentlichung gezählt\./)).toBeVisible();
    const guest = preview(page).locator('[data-post-preview]');
    await expect(guest).toContainText('Früher Zugang für höhere Stufen. Ab');
    await expectNoBlockingFindings(page);

    // From the dearest tier on, no tier comes first: the field goes, and so does the setting.
    await page.getByLabel('Ab Stufe').selectOption({ label: 'Studio-Pass' });
    await expect(page.getByLabel(/^Früher Zugang/)).toHaveCount(0);
    await expect(guest).not.toContainText('Früher Zugang');
    await page.getByLabel('Ab Stufe').selectOption({ label: 'Atelier' });
    await page.getByLabel('Früher Zugang für Studio-Pass').selectOption({ label: '48 Stunden' });

    await page.getByRole('button', { name: 'Veröffentlichen', exact: true }).click();
    await expect(toast(page, 'Beitrag veröffentlicht.')).toBeVisible();
    await expect(page).toHaveURL(/\/studio\/inhalte$/);

    // The setting is kept with the post.
    await page.getByRole('button', { name: 'Studio-Tagebuch 12', exact: true }).click();
    await expect(heading(page, 'Beitrag bearbeiten')).toBeVisible();
    await expect(page.getByLabel('Früher Zugang für Studio-Pass')).toHaveValue('48');

    // As fans see it: Atelier waits, Studio-Pass reads.
    await page.goto('/mein-bereich');
    await page.getByRole('radio', { name: /Als Fan/ }).check();
    await openTab(page, 'Beiträge');
    const viewAs = page.getByLabel('Ansehen als');
    await viewAs.selectOption({ label: 'Mitglied, Atelier' });
    const post = card(fanPosts(page), 'Studio-Tagebuch 12');
    await expect(post.getByText('Diese Woche habe ich das Set umgebaut.')).toBeVisible();
    await expect(post.getByText('Der Aufbauplan.')).toHaveCount(0);
    await expect(
      post.getByText(/^Früher Zugang für höhere Stufen\. Ab .+ für alle Stufen des Beitrags\.$/),
    ).toBeVisible();
    await expectNoBlockingFindings(page);
    await viewAs.selectOption({ label: 'Mitglied, Studio-Pass' });
    await expect(post.getByText('Der Aufbauplan.')).toBeVisible();
    await expect(post.getByText(/^Früher Zugang/)).toHaveCount(0);
  });
});
