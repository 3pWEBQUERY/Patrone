import { expect, test, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import type { Creator } from './support/creator';
import { addMembers } from './support/fans';
import { inboxScene, payForMessage, personOn } from './support/inbox';
import { newPerson } from './support/staff';

/**
 * The search at the foot of the studio's side panel (images of 16.12.2026,
 * F-87; BAUPLAN section 31, part 2e): posts by title, members by address or
 * name, payments by fan, subject or receipt number. On the phone it sits in
 * «Mehr».
 */

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

async function writeDraft(page: Page, creator: Creator, title: string): Promise<void> {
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
      status: 'draft',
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

const wide = (page: Page) => (page.viewportSize()?.width ?? 1440) > 900;

/** Searches from the side panel, or from «Mehr» on the phone. */
async function search(page: Page, text: string, sent = true): Promise<void> {
  if (wide(page)) {
    const field = page
      .getByRole('complementary', { name: 'Deine Seite im Studio' })
      .getByRole('searchbox', { name: 'Im Studio suchen' });
    await field.fill(text);
    await field.press('Enter');
  } else {
    await page
      .getByRole('navigation', { name: 'Studio' })
      .getByRole('button', { name: 'Mehr' })
      .click();
    const more = page.getByRole('dialog', { name: 'Mehr' });
    const field = more.getByRole('searchbox', { name: 'Im Studio suchen' });
    await field.fill(text);
    await field.press('Enter');
    // «Mehr» closes once the search is sent; a text too short keeps it open.
    if (sent) await expect(more).toBeHidden();
  }
}

test.describe('Studio › Suchen', () => {
  test('finds posts, members and payments and opens them', async ({ page, browser }) => {
    test.slow();
    const { creator, tierId } = await inboxScene(page, 'studio-suche');
    const word = `mondlicht${Date.now().toString(36)}`;
    await writeDraft(page, creator, `Session ${word}`);
    const [member] = await addMembers(creator.creatorId, tierId, [
      { label: word, displayName: `Mona ${word}` },
    ]);
    if (member === undefined) throw new Error('member missing');
    const person = await newPerson(browser, 'suche-fan', page.viewportSize());
    const fan = await personOn(person.page);
    await payForMessage(fan, creator, 'Spielst du im Sommer auch in Basel?');

    await page.goto('/studio');
    await page.emulateMedia({ reducedMotion: 'reduce' });

    // Too short: the field says so and nothing is searched.
    await search(page, ' x ', false);
    if (wide(page)) {
      await expect(page.getByText('Gib mindestens zwei Zeichen ein.')).toBeVisible();
    } else {
      // «Mehr» stays open with the hint.
      const more = page.getByRole('dialog', { name: 'Mehr' });
      await expect(more.getByText('Gib mindestens zwei Zeichen ein.')).toBeVisible();
      await more.getByRole('button', { name: 'Schliessen' }).click();
    }

    // A post and a member by one word.
    await search(page, word.toUpperCase());
    await expect(page.getByRole('heading', { level: 1, name: 'Suche', exact: true })).toBeFocused();
    await expect(page.getByText(`Treffer für «${word.toUpperCase()}»`)).toBeVisible();
    const posts = page.locator('[data-search-group="posts"]');
    const members = page.locator('[data-search-group="members"]');
    await expect(posts.getByRole('button', { name: `Session ${word}` })).toBeVisible();
    await expect(posts.getByText('Entwurf')).toBeVisible();
    await expect(members.getByText(member)).toBeVisible();
    await expect(page.getByText('Keine Zahlung mit dieser Belegnummer')).toBeVisible();
    await expectNoBlockingFindings(page);

    // The member opens in «Mitglieder», found and chosen.
    await members.getByRole('button', { name: `Mona ${word} in Mitglieder öffnen` }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Mitglieder', exact: true }),
    ).toBeFocused();
    await expect(page.getByRole('searchbox', { name: /Mitglied/ })).toHaveValue(member);
    await expect(page.getByRole('region', { name: `Mona ${word}` })).toBeVisible();

    // The post opens in the editor, as from «Inhalte».
    await search(page, word);
    await posts.getByRole('button', { name: `Session ${word}` }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Beitrag bearbeiten', exact: true }),
    ).toBeFocused();
    await expect(page.getByRole('textbox', { name: 'Titel', exact: true })).toHaveValue(
      `Session ${word}`,
    );
    await page
      .getByRole('navigation', { name: 'Pfad' })
      .getByRole('link', { name: 'Inhalte' })
      .click();

    // The paid message by the fan's address, with its deductions.
    await search(page, person.email);
    const payments = page.locator('[data-search-group="payments"]');
    const hit = payments.getByRole('button', { name: 'Bezahlte Nachricht' });
    await expect(hit).toBeVisible();
    await expect(payments).toContainText('CHF 5.00');
    await expect(page.getByText('Kein Beitrag mit diesem Titel.')).toBeVisible();
    await hit.click();
    const payment = page.getByRole('dialog');
    await expect(payment.getByText('Netto für dich')).toBeVisible();
    await expectNoBlockingFindings(page);
    await page.keyboard.press('Escape');
    await expect(payment).toBeHidden();

    // Nothing found.
    await search(page, 'nichtsdergleichen');
    await expect(page.getByText('Nichts gefunden')).toBeVisible();

    // The navigation leaves the hits.
    await page
      .getByRole('navigation', { name: 'Studio' })
      .getByRole('link', { name: 'Start' })
      .click();
    await expect(page.locator('[data-search-results]')).toHaveCount(0);
    await expect(page.getByText('Nichts gefunden')).toHaveCount(0);
    await person.page.context().close();
  });
});
