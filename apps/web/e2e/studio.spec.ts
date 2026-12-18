import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import {
  openMyArea,
  openPage,
  setUpSecondFactor,
  STUDIO_START,
  type Creator,
} from './support/creator';
import { addMembers } from './support/fans';

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

function headersOf(creator: Creator) {
  return { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN };
}

async function writePost(
  page: Page,
  creator: Creator,
  title: string,
  status: 'published' | 'draft' | 'scheduled',
  publishAt: Date | null = null,
): Promise<void> {
  const response = await page.request.post(`/v1/creators/${creator.creatorId}/posts`, {
    headers: headersOf(creator),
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
      status,
      publishAt: publishAt?.toISOString() ?? null,
      visibility: 'glass',
      glass: null,
      tags: [],
      collectionIds: [],
      email: false,
    },
  });
  expect(response.status()).toBe(201);
}

/** The id of the tier the onboarding created. */
async function firstTier(page: Page, creator: Creator): Promise<string> {
  const response = await page.request.get(`/v1/creators/${creator.creatorId}/page`);
  expect(response.ok()).toBe(true);
  const { tiers } = (await response.json()) as { tiers: { id: string }[] };
  const [tier] = tiers;
  if (tier === undefined) throw new Error('the onboarding made no tier');
  return tier.id;
}

function title(page: Page, name: string) {
  return page.getByRole('heading', {
    level: 1,
    name: name === 'Start' ? STUDIO_START : name,
    exact: true,
  });
}

/** The studio's navigation as the screen shows it: the side wide, the dock narrow. */
function navigation(page: Page) {
  return page.getByRole('navigation', { name: 'Studio' });
}

/** Wide, the side holds every area; narrow, the dock holds four and «Mehr» the rest. */
const DOCKED = ['Start', 'Inhalte', 'Mitglieder', 'Einnahmen'];

/** Goes to an area: in the side or the dock, else under «Mehr» (phone). */
async function go(page: Page, name: string): Promise<void> {
  const link = navigation(page).getByRole('link', { name, exact: true });
  if ((page.viewportSize()?.width ?? 1440) > 900 || DOCKED.includes(name)) {
    await link.click();
  } else {
    await navigation(page).getByRole('button', { name: 'Mehr' }).click();
    const more = page.getByRole('dialog', { name: 'Mehr' });
    await more.getByRole('link', { name, exact: true }).click();
    await expect(more).toBeHidden();
  }
  await expect(title(page, name)).toBeFocused();
}

function toast(page: Page, text: string) {
  return page.getByRole('status').filter({ hasText: text });
}

test.describe('Studio', () => {
  test('opens as the third mode and goes through its areas', async ({ page }) => {
    test.slow();
    const creator = await openMyArea(page, 'studio');
    await page.getByRole('radio', { name: 'Studio' }).check();
    await expect(page).toHaveURL(/\/studio$/);
    await expect(title(page, 'Start')).toBeVisible();
    await expect(page).toHaveTitle(`Studio · ${creator.name} – Aera`);
    await expect(
      navigation(page).getByRole('link', { name: 'Start', exact: true }),
    ).toHaveAttribute('aria-current', 'page');

    // Music with a tier: no live (SN-2); «Community» for the broadcasts (F-93 point 4).
    await expect(navigation(page).getByRole('link', { name: 'Live' })).toHaveCount(0);
    if ((page.viewportSize()?.width ?? 1440) > 900) {
      await expect(navigation(page).getByRole('link', { name: 'Community' })).toHaveCount(1);
    }

    // The figures come from the ledger: nothing booked yet is CHF 0.00.
    await expect(page.getByText('Umsatz heute').locator('..')).toContainText('CHF 0.00');
    await expect(page.getByText('Aktive Mitglieder').locator('..')).toContainText('0');
    await expect(page.getByText('Noch keine Zahlungen')).toBeVisible();

    // The checklist's open tasks: the post opens the editor in the studio (image 6).
    await page.getByRole('button', { name: 'Erledigen: Ersten Beitrag veröffentlichen' }).click();
    await expect(page).toHaveURL(/\/studio\/inhalte\/neu$/);
    await expect(title(page, 'Neuer Beitrag')).toBeFocused();
    await page
      .getByRole('navigation', { name: 'Pfad' })
      .getByRole('link', { name: 'Inhalte' })
      .click();
    await expect(title(page, 'Inhalte')).toBeFocused();
    await go(page, 'Start');
    await expectNoBlockingFindings(page);

    // The areas, each at its own address.
    await go(page, 'Mitglieder');
    await expect(page).toHaveURL(/\/studio\/mitglieder$/);
    await expect(page.getByText('Noch keine Mitglieder')).toBeVisible();
    await go(page, 'Einnahmen');
    await expect(page).toHaveURL(/\/studio\/einnahmen$/);
    await expect(page.getByText('Noch keine Zahlungen')).toBeVisible();
    await go(page, 'Auswertungen');
    await expect(page.getByText('Noch keine Zahlen')).toBeVisible();
    await go(page, 'Einstellungen');
    await expect(page).toHaveURL(/\/studio\/einstellungen$/);
    await expectNoBlockingFindings(page);

    // Back and forward follow the areas; a reload stays.
    await page.goBack();
    await expect(page).toHaveURL(/\/studio\/auswertungen$/);
    await expect(title(page, 'Auswertungen')).toBeVisible();
    await page.goForward();
    await expect(title(page, 'Einstellungen')).toBeVisible();
    await page.reload();
    await expect(title(page, 'Einstellungen')).toBeVisible();
    await expect(page.getByRole('radio', { name: 'Studio' })).toBeChecked();

    // An area that does not show, or none at all, leads to the start.
    await page.goto('/studio/live');
    await expect(page).toHaveURL(/\/studio$/);
    await expect(title(page, 'Start')).toBeVisible();
    await page.goto('/studio/gibt-es-nicht');
    await expect(page).toHaveURL(/\/studio$/);

    // «Profilbild und Titelbild» is done on the page.
    await page.getByRole('button', { name: /^Erledigen: Profilbild und Titelbild/ }).click();
    await expect(page).toHaveURL(/\/mein-bereich$/);
    await expect(page.getByRole('radio', { name: 'Seite' })).toBeChecked();
    await expect(page.getByLabel('Titelbild hochladen')).toBeFocused();

    // Back in the studio, then on the page again.
    await page.getByRole('radio', { name: 'Studio' }).check();
    await expect(title(page, 'Start')).toBeVisible();
    await page.getByRole('radio', { name: 'Seite' }).check();
    await expect(page).toHaveURL(/\/mein-bereich$/);
    await expect(page.getByRole('textbox', { name: 'Name deiner Seite' })).toHaveText(creator.name);
  });

  test('hides a function without deleting what it holds', async ({ page }) => {
    const creator = await openPage(page, 'studio-functions');
    await writePost(page, creator, 'Der erste Ton', 'published');
    await page.goto('/studio/einstellungen');
    await expect(title(page, 'Einstellungen')).toBeVisible();

    const posts = page.getByRole('switch', { name: 'Beiträge' });
    await expect(posts).toBeChecked();
    await posts.uncheck();
    await expect(posts).not.toBeChecked();
    await expect(navigation(page).getByRole('link', { name: 'Inhalte' })).toHaveCount(0);

    // What is switched off stays off after a reload.
    await page.reload();
    await expect(page.getByRole('switch', { name: 'Beiträge' })).not.toBeChecked();
    await page.getByRole('switch', { name: 'Beiträge' }).check();
    await expect(page.getByRole('switch', { name: 'Beiträge' })).toBeChecked();
    await expect(navigation(page).getByRole('link', { name: 'Inhalte' })).toBeVisible();
    await go(page, 'Inhalte');
    await expect(page.getByRole('button', { name: 'Der erste Ton', exact: true })).toBeVisible();

    // What comes later cannot be switched on; the forum can (F-94).
    await go(page, 'Einstellungen');
    await expect(page.getByRole('switch', { name: 'Kurse' })).toBeDisabled();
    await expect(page.getByRole('switch', { name: 'Forum' })).toBeEnabled();
  });

  test('lists, finds and notes the members and exports them', async ({ page }) => {
    test.slow();
    const creator = await openPage(page, 'studio-members');
    const tier = await firstTier(page, creator);
    const emails = await addMembers(creator.creatorId, tier, [
      { label: 'ruth' },
      { label: 'bea', displayName: 'Bea Muster' },
      ...Array.from({ length: 50 }, () => ({ label: 'fan' })),
      { label: 'otto', ended: true },
    ]);
    const [ruth] = emails;
    const otto = emails[52];
    const firstOfMore = emails[50];
    if (ruth === undefined || otto === undefined || firstOfMore === undefined) {
      throw new Error('members missing');
    }

    await page.goto('/studio');
    await expect(page.getByText('Aktive Mitglieder').locator('..')).toContainText('52');

    await go(page, 'Mitglieder');
    await expect(page.getByText('1 bis 50 von 53')).toBeVisible();
    // The segments with their sizes (images of 16.12.2026); the members joined a moment ago.
    for (const name of [
      'Alle 53',
      'Neu diese Woche 52',
      'Zahlung fehlgeschlagen 0',
      'Kündigung vorgemerkt 0',
      'Gekündigt 1',
    ]) {
      await expect(page.getByRole('radio', { name })).toBeVisible();
    }
    // The first member is open on the right, as in the images.
    await expect(page.getByRole('region', { name: ruth })).toBeVisible();
    await expect(page.getByRole('button', { name: ruth, exact: true })).toHaveAttribute(
      'aria-current',
      'true',
    );
    await page.getByRole('button', { name: 'Mehr laden' }).click();
    await expect(page.getByText('1 bis 53 von 53')).toBeVisible();
    await expect(page.getByRole('button', { name: firstOfMore, exact: true })).toBeFocused();
    await expect(page.getByRole('button', { name: 'Mehr laden' })).toHaveCount(0);
    const ended = page.getByRole('row').filter({ hasText: otto });
    await expect(ended.getByText('Gekündigt', { exact: true })).toBeVisible();
    const fresh = page.getByRole('row').filter({ hasText: ruth });
    await expect(fresh.getByText('Neu', { exact: true })).toBeVisible();
    if ((page.viewportSize()?.width ?? 1440) > 900) {
      await expect(page.getByRole('columnheader', { name: 'Gesamtumsatz' })).toBeVisible();
      await expect(fresh.getByRole('cell', { name: /^CHF\s0\.00$/ })).toBeVisible();
    }

    // The search finds by address; the segments narrow the list.
    const search = page.getByRole('searchbox', { name: 'Mitglieder durchsuchen' });
    await expect(search).toHaveAttribute('placeholder', 'Mitglied suchen');
    await search.fill('ruth-');
    await expect(page.getByText('1 bis 1 von 1')).toBeVisible();
    // A fan with a display name (F-46): the name, the address small below; found by both.
    const bea = page.getByRole('row').filter({ hasText: 'Bea Muster' });
    await search.fill('bea m');
    await expect(page.getByText('1 bis 1 von 1')).toBeVisible();
    await expect(bea.getByRole('button', { name: 'Bea Muster', exact: true })).toBeVisible();
    await expect(bea.getByText(/^bea-1-.*@example\.test$/)).toBeVisible();
    await expect(bea.getByText('BM', { exact: true })).toBeVisible();
    await search.fill('niemand-hier');
    await expect(page.getByText('Niemand gefunden')).toBeVisible();
    await search.fill('');
    await page.getByRole('radio', { name: 'Gekündigt 1' }).check();
    await expect(page.getByText('1 bis 1 von 1')).toBeVisible();
    await expect(page.getByRole('button', { name: otto, exact: true })).toBeVisible();
    await page.getByRole('radio', { name: 'Alle 53' }).check();
    await expect(page.getByText('1 bis 50 von 53')).toBeVisible();
    await expectNoBlockingFindings(page);

    // The member's column: figures, origin, note and history.
    await page.getByRole('button', { name: ruth, exact: true }).click();
    const column = page.getByRole('region', { name: ruth });
    const fact = (name: string) =>
      column.locator('dl > div').filter({ hasText: name }).locator('dd');
    await expect(fact('Gesamtumsatz')).toHaveText(/^CHF\s0\.00$/);
    await expect(fact('Käufe')).toHaveText('0');
    await expect(fact('Bezahlte Nachrichten')).toHaveText('0');
    await expect(fact('Status')).toHaveText('Aktiv');
    await expect(column.locator('[data-member-origin] dd')).toHaveText('Unbekannt');
    await expect(column.getByText('Noch keine Zahlung.')).toBeVisible();
    // No conversation with the member yet: nothing to write in.
    await expect(column.getByRole('button', { name: 'Nachricht schreiben' })).toHaveCount(0);

    // A note: at most 600 characters, then saved.
    const note = column.getByLabel('Notiz');
    await note.fill('x'.repeat(601));
    await column.getByRole('button', { name: 'Notiz speichern' }).click();
    await expect(column.getByText('Eine Notiz hat höchstens 600 Zeichen.')).toBeVisible();
    await note.fill('Spielt selbst Bratsche.');
    await column.getByRole('button', { name: 'Notiz speichern' }).click();
    await expect(toast(page, 'Notiz gespeichert.')).toBeVisible();
    if ((page.viewportSize()?.width ?? 1440) <= 900) {
      // Template: on the phone the toast sits above the dock.
      const dock = await navigation(page).boundingBox();
      await expect
        .poll(async () => {
          const box = await toast(page, 'Notiz gespeichert.').boundingBox();
          return box === null || dock === null ? null : dock.y - (box.y + box.height);
        })
        .toBeGreaterThanOrEqual(0);
    }
    await page.reload();
    await page.getByRole('button', { name: ruth, exact: true }).click();
    await expect(page.getByRole('region', { name: ruth }).getByLabel('Notiz')).toHaveValue(
      'Spielt selbst Bratsche.',
    );

    // Exports need a second factor (PRD 12).
    await go(page, 'Einstellungen');
    await expect(
      page.getByText(/Für Exporte brauchst du einen zweiten Faktor/).first(),
    ).toBeVisible();
    await page.getByRole('link', { name: 'CSV laden: Mitglieder exportieren' }).click();
    await expect(toast(page, 'Für Exporte brauchst du einen zweiten Faktor')).toBeVisible();

    await setUpSecondFactor(page, creator);
    await page.reload();
    await expect(page.getByText(/Für Exporte brauchst du/)).toHaveCount(0);
    const csv = page.waitForEvent('download');
    await page.getByRole('link', { name: 'CSV laden: Mitglieder exportieren' }).click();
    const members = await csv;
    expect(members.suggestedFilename()).toMatch(/^aera-mitglieder-\d{4}-\d{2}-\d{2}\.csv$/);
    const rows = (await readFile(await members.path(), 'utf8')).split('\r\n');
    expect(rows[0]).toBe('﻿Name;E-Mail;Stufe;Mitglied seit;Status;Herkunft;Notiz');
    // Without consent to the measurement, the origin stays empty (F-48).
    expect(rows.find((row) => row.startsWith(`;${ruth};`))).toMatch(
      /;Mitglied;\d{4}-\d{2}-\d{2};Aktiv;;Spielt selbst Bratsche\.$/,
    );
    expect(rows.find((row) => row.startsWith(`;${otto};`))).toContain(';Gekündigt;');
    expect(rows.find((row) => row.startsWith('Bea Muster;'))).toMatch(/^Bea Muster;bea-1-/);
    await expect(toast(page, 'Export gestartet.')).toBeVisible();

    // Nothing paid yet: the payments export says so instead of an empty file.
    await page.getByRole('link', { name: 'CSV laden: Zahlungen exportieren' }).click();
    await expect(toast(page, 'Es gibt noch keine Zahlungen zum Exportieren.')).toBeVisible();

    const json = page.waitForEvent('download');
    await page.getByRole('link', { name: 'JSON laden' }).click();
    const content = await json;
    expect(content.suggestedFilename()).toMatch(/^aera-inhalte-\d{4}-\d{2}-\d{2}\.json$/);
    const data = JSON.parse(await readFile(await content.path(), 'utf8')) as {
      page: { name: string };
    };
    expect(data.page.name).toBe(creator.name);
  });

  test('shows the posts and offers and opens them for editing', async ({ page }) => {
    const creator = await openPage(page, 'studio-content');
    await writePost(page, creator, 'Der erste Ton', 'published');
    await writePost(page, creator, 'Noch geheim', 'draft');
    await writePost(
      page,
      creator,
      'Studio-Tagebuch 12',
      'scheduled',
      new Date(Date.now() + 2 * 86_400_000),
    );

    await page.goto('/studio/inhalte');
    await expect(title(page, 'Inhalte')).toBeVisible();
    // Images of 16.12.2026 (F-87): four filters with their counts above the cards.
    await expect(page.getByRole('radio', { name: 'Alle 3' })).toBeChecked();
    await expect(page.getByRole('radio', { name: 'Veröffentlicht 1' })).toBeVisible();
    await expect(page.getByRole('radio', { name: 'Geplant 1' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Der erste Ton', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Noch geheim', exact: true })).toBeVisible();
    const posts = page.getByRole('region', { name: 'Beiträge', exact: true });
    // On the phone, access, views and sales give way to the title (as the members).
    const wide = (test.info().project.use.viewport?.width ?? 1440) > 900;
    await expect(posts.getByRole('columnheader')).toHaveText(
      wide
        ? ['Beitrag', 'Zugang', 'Status', 'Aufrufe', 'Käufe', 'Umsatz']
        : ['Beitrag', 'Status', 'Umsatz'],
    );
    await expect(posts.locator('tr', { hasText: 'Studio-Tagebuch 12' })).toContainText(/Geplant, /);
    await expect(posts.locator('tr', { hasText: 'Der erste Ton' })).toContainText('Text');
    await page.getByRole('radio', { name: 'Entwürfe 1' }).check();
    await expect(page.getByRole('button', { name: 'Der erste Ton', exact: true })).toHaveCount(0);
    await expect(posts.getByRole('button', { name: 'Studio-Tagebuch 12' })).toHaveCount(0);
    await page.getByRole('radio', { name: 'Geplant 1' }).check();
    await expect(posts.getByRole('button', { name: 'Studio-Tagebuch 12' })).toBeVisible();
    await expect(posts.getByRole('button', { name: 'Noch geheim' })).toHaveCount(0);

    // «Beitrag suchen»: a part of the title, in the chosen filter.
    await page.getByRole('radio', { name: 'Alle 3' }).check();
    const search = page.getByRole('searchbox', { name: 'Beiträge nach Titel suchen' });
    await search.fill('ERSTE');
    await expect(posts.getByRole('button', { name: 'Noch geheim' })).toHaveCount(0);
    await expect(posts.getByRole('button', { name: 'Der erste Ton', exact: true })).toBeVisible();
    await search.fill('Gibt es nicht');
    await expect(posts.getByText('Kein Beitrag gefunden')).toBeVisible();
    await search.fill('');
    await expect(posts.getByRole('button', { name: 'Noch geheim', exact: true })).toBeVisible();

    // «Geplant»: the week from Monday with a mark on the day, the post opens from there.
    const planned = page.getByRole('region', { name: 'Geplant', exact: true });
    await expect(
      planned.getByRole('list', { name: 'Diese Woche' }).getByRole('listitem'),
    ).toHaveCount(7);
    await planned.getByRole('button', { name: 'Studio-Tagebuch 12' }).click();
    await expect(title(page, 'Beitrag bearbeiten')).toBeFocused();
    await expect(page).toHaveURL(/\/studio\/inhalte\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('textbox', { name: 'Titel', exact: true })).toHaveValue(
      'Studio-Tagebuch 12',
    );
    await page.goBack();
    await expect(title(page, 'Inhalte')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Sammlungen', exact: true })).toContainText(
      'Noch keine Sammlung.',
    );
    await page.getByRole('radio', { name: 'Entwürfe 1' }).check();

    // A title opens the post as on the page.
    await page.getByRole('button', { name: 'Noch geheim', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Titel', exact: true })).toHaveValue(
      'Noch geheim',
    );
    await page
      .getByRole('navigation', { name: 'Pfad' })
      .getByRole('link', { name: 'Inhalte' })
      .click();
    await expect(title(page, 'Inhalte')).toBeFocused();
    await page.getByRole('button', { name: 'Beitrag schreiben' }).click();
    await expect(title(page, 'Neuer Beitrag')).toBeFocused();
    await page
      .getByRole('navigation', { name: 'Pfad' })
      .getByRole('link', { name: 'Inhalte' })
      .click();
    await expectNoBlockingFindings(page);

    // The offers: the tier from the onboarding, an empty shop, the tip amounts.
    await go(page, 'Angebote');
    await expect(page).toHaveURL(/\/studio\/angebote$/);
    await page.getByRole('button', { name: 'Bearbeiten: Mitglied', exact: true }).click();
    const tier = page.getByRole('dialog', { name: 'Stufe bearbeiten' });
    await expect(tier.getByLabel('Name')).toHaveValue('Mitglied');
    await page.keyboard.press('Escape');
    await expect(tier).toBeHidden();
    await page.getByRole('button', { name: 'Stufe anlegen' }).click();
    await expect(page.getByRole('dialog', { name: 'Neue Stufe' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText('Noch kein Produkt')).toBeVisible();
    await expect(page.getByRole('radio', { name: /^CHF 3/ })).toBeChecked();
    // The choice is saved in the background: reload once the server has it.
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' && response.url().endsWith('/tips') && response.ok(),
    );
    await page.getByRole('radio', { name: /^CHF 5/ }).check();
    await expect(page.getByRole('radio', { name: /^CHF 5/ })).toBeChecked();
    await saved;
    await page.reload();
    await expect(page.getByRole('radio', { name: /^CHF 5/ })).toBeChecked();
    await expectNoBlockingFindings(page);
  });
});
