import { expect, test, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { pageOrigin } from './support/creator';
import { hydrated } from './support/hydration';
import { mailText } from './support/mail';
import {
  joinOnPage,
  membershipScene,
  postCard,
  standInState,
  tierCard,
  untilAera,
} from './support/memberships';
import { newPerson } from './support/staff';
import { useStripeStandIn } from './support/stripe-js';

/**
 * A tier deleted while a fan pays for it (F-63): it leaves the page at once,
 * the membership ends with its paid period, and the member gets a message;
 * «Stufe behalten» brings it back, the membership goes on, and the member
 * hears that too. Stripe is the local stand-in (apps/api/test/e2e-stripe-billing.ts).
 */

const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

test.describe('Stufe mit Mitgliedern löschen', () => {
  test('F-63: the tier runs out for its member; kept, the membership goes on', async ({
    page,
    browser,
  }) => {
    test.slow();
    const scene = await membershipScene(page, 'tier-closure');
    const { creator } = scene;
    const fan = await newPerson(browser, 'tier-closure-fan', page.viewportSize());
    const at = fan.page;
    await useStripeStandIn(at.context());
    const membershipId = await joinOnPage(at, scene, scene.fan, 'card');
    await untilAera(at, membershipId, (seen) => seen.status === 'active', 'the membership runs');

    // The dialog says what deleting does to the membership.
    await page.goto('/mein-bereich');
    const membership = page.locator('[data-section=membership]');
    const edit = tierCard(page, 'Fan').getByRole('button', { name: 'Stufe bearbeiten' });
    await hydrated(edit);
    await edit.click();
    const dialog = page.getByRole('dialog', { name: 'Stufe bearbeiten' });
    await dialog.getByRole('button', { name: 'Löschen' }).click();
    await expect(
      dialog.getByText(
        '1 Mitgliedschaft endet am Ende der bezahlten Periode, und die Mitglieder erhalten eine Nachricht. Bis dahin kannst du die Stufe behalten.',
      ),
    ).toBeVisible();
    await expectNoBlockingFindings(page);
    await dialog.getByRole('button', { name: 'Ja, löschen' }).click();
    await expect(dialog).toBeHidden();
    await expect(
      toast(
        page,
        'Stufe gelöscht. 1 Mitgliedschaft endet am Ende der bezahlten Periode; die Mitglieder erhalten eine Nachricht.',
      ),
    ).toBeVisible();

    // «Mein Bereich» keeps it as running out, with «Stufe behalten».
    const closing = membership.locator('[data-closing]');
    await expect(closing.getByText('Läuft aus', { exact: true })).toBeVisible();
    await expect(closing.getByRole('heading', { name: 'Fan', level: 3 })).toBeVisible();
    await expect(
      closing.getByText(
        /^Gelöscht\. 1 Mitgliedschaft läuft noch bis spätestens am .+\. Neu beitreten kann niemand\.$/,
      ),
    ).toBeVisible();
    await expect(membership.getByRole('button', { name: 'Stufe bearbeiten' })).toHaveCount(1);
    await expectNoBlockingFindings(page);

    // The member's e-mail, and Stripe no longer renews the membership.
    const mail = await mailText(fan.email, `Die Stufe «Fan» bei ${creator.name} endet`);
    expect(mail).toContain(`${creator.name} hat die Stufe «Fan» gelöscht.`);
    expect(mail).toContain('Deine Mitgliedschaft verlängert sich nicht mehr');
    await expect
      .poll(async () => (await standInState(at, membershipId)).cancelAt, {
        message: 'the stand-in cancels at the end of the period',
      })
      .not.toBeNull();

    // The page: the tier is gone, the member still reads; no change, no second joining.
    await at.goto(`${pageOrigin(creator.address)}/`);
    await expect(at.getByText(/^Deine Stufe gibt es nicht mehr\./)).toBeVisible();
    await expect(tierCard(at, 'Fan')).toHaveCount(0);
    const backstage = tierCard(at, 'Backstage');
    await expect(backstage).toBeVisible();
    await expect(backstage.getByRole('link', { name: 'Stufe wechseln' })).toHaveCount(0);
    await expect(backstage.getByRole('button', { name: 'Mitglied werden' })).toHaveCount(0);
    await expect(postCard(at, scene.post.title).getByText(scene.post.locked)).toBeVisible();
    await expectNoBlockingFindings(at);

    // «Mitgliedschaften»: it no longer renews; pausing and changing are gone.
    await at.goto('/konto/mitgliedschaften');
    const mine = at.getByRole('article', { name: creator.name });
    await expect(
      mine.getByText(
        `${creator.name} hat die Stufe «Fan» gelöscht. Deine Mitgliedschaft verlängert sich deshalb nicht mehr.`,
      ),
    ).toBeVisible();
    await expect(mine.getByText(/^Nächste Zahlung am/)).toHaveCount(0);
    // The run has cancelled it already: it ends with the paid period, for good.
    await expect(
      mine.getByText(/^Endet am .+\. Bis dahin bleibt alles für dich offen\.$/),
    ).toBeVisible();
    for (const action of [
      'Stufe wechseln',
      'Mitgliedschaft pausieren',
      'Mitgliedschaft fortsetzen',
    ]) {
      await expect(mine.getByRole('button', { name: action })).toHaveCount(0);
    }
    await expectNoBlockingFindings(at);

    // «Stufe behalten»: back on the page, and the membership goes on.
    await page.reload();
    const keep = membership.getByRole('button', { name: 'Stufe behalten' });
    await hydrated(keep);
    await keep.click();
    await expect(toast(page, 'Stufe behalten. Die Mitgliedschaften laufen weiter.')).toBeVisible();
    await expect(membership.locator('[data-closing]')).toHaveCount(0);
    await expect(membership.getByRole('button', { name: 'Stufe bearbeiten' })).toHaveCount(2);

    const stays = await mailText(fan.email, `Die Stufe «Fan» bei ${creator.name} bleibt`);
    expect(stays).toContain(`${creator.name} behält die Stufe «Fan» doch.`);
    expect(stays).toContain('Deine Mitgliedschaft läuft wie bisher weiter.');
    await expect
      .poll(async () => (await standInState(at, membershipId)).cancelAt, {
        message: 'the stand-in renews the membership again',
      })
      .toBeNull();
    await at.goto(`${pageOrigin(creator.address)}/`);
    await expect(at.getByText(/^Deine Stufe gibt es nicht mehr/)).toHaveCount(0);
    await expect(tierCard(at, 'Fan').getByText('Du bist Mitglied')).toBeVisible();
    await expect(
      tierCard(at, 'Backstage').getByRole('link', { name: 'Stufe wechseln' }),
    ).toBeVisible();
    await at.context().close();
  });
});
