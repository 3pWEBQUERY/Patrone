import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { pageOrigin } from './support/creator';
import { hydrated } from './support/hydration';
import { mailText } from './support/mail';
import {
  joinOnPage,
  membershipScene,
  expectTeaserOpen,
  postCard,
  standInState,
  tierCard,
  untilAera,
} from './support/memberships';
import { newPerson } from './support/staff';
import { useStripeStandIn } from './support/stripe-js';

/**
 * A page that runs out (BAUPLAN section 20a; F-13, F-69): the creator takes
 * the page offline while a fan still pays. The page stays for its members
 * only, no membership renews, the members get the creator's own message,
 * and the creator takes it all back; the member hears that the page stays.
 * Stripe is the local stand-in (apps/api/test/e2e-stripe-billing.ts).
 */

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

const OWN_MESSAGE =
  'Ich mache eine lange Pause vom Musikmachen. Danke für eure Unterstützung, wir sehen uns!';

/** On a narrow screen the rail starts folded; opens it. */
async function unfold(page: Page, rail: Locator): Promise<void> {
  if ((page.viewportSize()?.width ?? 1440) > 1020) return;
  const toggle = rail.getByRole('button', { name: 'Checkliste ein- oder ausklappen' });
  if ((await toggle.getAttribute('aria-expanded')) === 'true') return;
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

/** What a visitor without an account gets at the page's own host. */
async function anonymousStatus(page: Page, address: string): Promise<number> {
  const viewport = page.viewportSize();
  const context = await page
    .context()
    .browser()
    ?.newContext({ locale: 'de-CH', ...(viewport === null ? {} : { viewport }) });
  if (context === undefined) throw new Error('no browser');
  try {
    const visitor = await context.newPage();
    const response = await visitor.goto(`${pageOrigin(address)}/`);
    return response?.status() ?? 0;
  } finally {
    await context.close();
  }
}

const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

test.describe('Seite auslaufen lassen', () => {
  test('F-13: the page runs out for its members, with the own message; taken back, it stays', async ({
    page,
    browser,
  }) => {
    test.slow();
    const scene = await membershipScene(page, 'closure');
    const { creator } = scene;
    const fan = await newPerson(browser, 'closure-fan', page.viewportSize());
    const at = fan.page;
    await useStripeStandIn(at.context());
    const membershipId = await joinOnPage(at, scene, scene.fan, 'card');
    await untilAera(at, membershipId, (seen) => seen.status === 'active', 'the membership runs');
    expect((await standInState(at, membershipId)).cancelAt).toBeNull();

    // «Seite offline nehmen» asks first: a fan still pays.
    await page.goto('/mein-bereich');
    const overview = page.getByRole('complementary', { name: 'Übersicht' });
    await unfold(page, overview);
    const unpublish = overview.getByRole('button', { name: 'Seite offline nehmen' });
    await hydrated(unpublish);
    await unpublish.click();
    const dialog = page.getByRole('dialog', { name: 'Seite offline nehmen?' });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText('Ab sofort sehen nur noch deine Mitglieder die Seite.', { exact: false }),
    ).toBeVisible();
    await expect(dialog.getByRole('radio', { name: 'Vorschlag von Aera' })).toBeChecked();
    await expect(
      dialog.getByText(
        `${creator.name} geht offline. Danke, dass du die Seite als Mitglied unterstützt hast!`,
      ),
    ).toBeVisible();
    await expect(dialog.getByRole('radio', { name: 'Sofort' })).toBeChecked();
    await expectNoBlockingFindings(page);

    // An own message that is empty, a planned time without a date: both are named.
    await dialog.getByRole('radio', { name: 'Eigene Nachricht' }).check();
    const text = dialog.getByRole('textbox', { name: 'Deine Nachricht' });
    await expect(text).toBeVisible();
    await dialog.getByRole('radio', { name: 'Geplant' }).check();
    const confirm = dialog.getByRole('button', { name: 'Seite auslaufen lassen' });
    await confirm.click();
    await expect(
      dialog.getByText('Schreib eine Nachricht oder nimm den Vorschlag von Aera.'),
    ).toBeVisible();
    await expect(dialog.getByText('Gib Datum und Uhrzeit vollständig an.')).toBeVisible();
    await expectNoBlockingFindings(page);

    // The own message goes out at once.
    await text.fill(OWN_MESSAGE);
    await expect(dialog.getByText(`${OWN_MESSAGE.length} von 2000 Zeichen`)).toBeVisible();
    await dialog.getByRole('radio', { name: 'Sofort' }).check();
    await confirm.click();
    await expect(dialog).toBeHidden();
    await expect(
      toast(page, 'Deine Seite läuft aus. Nur deine Mitglieder sehen sie noch.'),
    ).toBeVisible();

    // The rail tells how far it has run out.
    const rail = page.getByRole('complementary', { name: 'Auslaufen' });
    await expect(rail.getByRole('heading', { name: /Deine Seite\s*läuft aus\./ })).toBeVisible();
    await expect(rail.getByRole('definition').first()).toHaveText('1');
    await expect(
      rail.getByText(/^Deine Nachricht (geht gerade|ging am .+) an deine Mitglieder\.$/),
    ).toBeVisible();
    await expectNoBlockingFindings(page);

    // The member's e-mail: the own message, and that nothing renews.
    const mail = await mailText(fan.email, `${creator.name} geht offline`);
    expect(mail).toContain(`${creator.name} geht offline und schreibt dir:`);
    expect(mail).toContain(OWN_MESSAGE);
    expect(mail).toContain('Deine Mitgliedschaft verlängert sich nicht mehr');
    // Opened again, the rail says when it went out.
    await page.reload();
    await unfold(page, rail);
    await expect(
      rail.getByText(/^Deine Nachricht ging am .+ an deine Mitglieder\.$/),
    ).toBeVisible();

    // Stripe no longer renews the membership.
    await expect
      .poll(async () => (await standInState(at, membershipId)).cancelAt, {
        message: 'the stand-in cancels at the end of the period',
      })
      .not.toBeNull();

    // The studio's start shows that the page runs out.
    await page.goto('/studio');
    const closing = page.locator('li[data-closure]');
    await expect(closing.getByText('Deine Seite läuft aus', { exact: true })).toBeVisible();
    await expect(closing.getByText('Eine Mitgliedschaft läuft noch.')).toBeVisible();
    await expect(closing.getByRole('link', { name: 'In «Mein Bereich» ansehen' })).toHaveAttribute(
      'href',
      '/mein-bereich',
    );
    await expectNoBlockingFindings(page);

    // The member still sees the page and the post; nobody can join any more.
    await at.goto(`${pageOrigin(creator.address)}/`);
    await expect(at.getByText(/^Diese Seite geht offline\. Deine Mitgliedschaft/)).toBeVisible();
    await expect(at.getByRole('link', { name: 'Mitgliedschaft ansehen' })).toHaveAttribute(
      'href',
      `${WEB_ORIGIN}/konto/mitgliedschaften`,
    );
    await expect(tierCard(at, 'Fan').getByText('Du bist Mitglied')).toBeVisible();
    await expect(at.getByRole('button', { name: 'Beitreten' })).toHaveCount(0);
    await expect(at.getByRole('link', { name: 'Stufe wechseln' })).toHaveCount(0);
    await expectTeaserOpen(at, scene.post.title);
    await at.goto(`${pageOrigin(creator.address)}/beitraege`);
    await expect(postCard(at, scene.post.title).getByText(scene.post.locked)).toBeVisible();
    await expectNoBlockingFindings(at);

    // Without an account the page is gone.
    expect(await anonymousStatus(page, creator.address)).toBe(404);

    // «Mitgliedschaften»: it no longer renews; pausing and changing are gone.
    await at.goto('/konto/mitgliedschaften');
    const mine = at.getByRole('article', { name: creator.name });
    await expect(
      mine.getByText(
        `${creator.name} geht offline. Deine Mitgliedschaft verlängert sich deshalb nicht mehr.`,
      ),
    ).toBeVisible();
    await expect(mine.getByText(/^Nächste Zahlung am/)).toHaveCount(0);
    for (const action of ['Stufe wechseln', 'Mitgliedschaft pausieren']) {
      await expect(mine.getByRole('button', { name: action })).toHaveCount(0);
    }
    await expectNoBlockingFindings(at);

    // The creator takes it back: the member hears that the page stays.
    await page.goto('/mein-bereich');
    await unfold(page, rail);
    const withdraw = rail.getByRole('button', { name: 'Offline-Nehmen zurücknehmen' });
    await hydrated(withdraw);
    await withdraw.click();
    const back = page.getByRole('dialog', { name: 'Seite online lassen?' });
    await expect(
      back.getByText(
        'Deine Mitglieder haben die Nachricht schon bekommen. Sie bekommen jetzt eine E-Mail, dass die Seite online bleibt.',
      ),
    ).toBeVisible();
    await expectNoBlockingFindings(page);
    await back.getByRole('button', { name: 'Seite online lassen' }).click();
    await expect(back).toBeHidden();
    await expect(toast(page, 'Deine Seite bleibt online.')).toBeVisible();
    await expect(page.getByRole('complementary', { name: 'Übersicht' })).toBeVisible();

    const stays = await mailText(fan.email, `${creator.name} bleibt online`);
    expect(stays).toContain(`${creator.name} bleibt doch online.`);
    expect(stays).toContain('Deine Mitgliedschaft läuft wie bisher weiter.');
    await expect
      .poll(async () => (await standInState(at, membershipId)).cancelAt, {
        message: 'the stand-in renews the membership again',
      })
      .toBeNull();
    expect(await anonymousStatus(page, creator.address)).toBe(200);
    await at.goto(`${pageOrigin(creator.address)}/`);
    await expect(at.getByText(/^Diese Seite geht offline/)).toHaveCount(0);
    await expect(
      tierCard(at, 'Backstage').getByRole('link', { name: 'Stufe wechseln' }),
    ).toBeVisible();
    await at.context().close();
  });
});
