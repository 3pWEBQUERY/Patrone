import { expect, test, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { pageOrigin } from './support/creator';
import { hydrated } from './support/hydration';
import { mailText } from './support/mail';
import {
  membershipScene,
  moveClock,
  standInState,
  tierCard,
  untilAera,
} from './support/memberships';
import { sweepTrials } from './support/recovery';
import { newPerson } from './support/staff';
// Not a React hook: the alias keeps the hooks rule off the helpers below.
import { PAY_WITH, useStripeStandIn as serveStripeJs } from './support/stripe-js';

/**
 * Promo codes (F-92, PRD E-10): the creator makes «WINTER20», 20 % on «Fan»
 * for three months, under «Angebote». A signed-in fan, who would go to the
 * payment at once, goes back to enter the code, sees the lower price and
 * pays it. The member sees the discount on the next payment; the studio
 * counts the redemption, and the creator ends the code.
 */

const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

/** A card of the studio by its title: a region named by its heading. */
const card = (page: Page, title: string) => page.getByRole('region', { name: title, exact: true });

test.describe('Aktionen', () => {
  test('a code made in the studio lowers the price of a new member, and is counted', async ({
    page,
    browser,
  }) => {
    test.slow();
    const scene = await membershipScene(page, 'promo');
    const { creator } = scene;

    // «Aktionen» under «Angebote», empty at first.
    await page.goto('/studio/angebote');
    const promos = card(page, 'Aktionen');
    await expect(promos.getByText('Noch keine Aktion')).toBeVisible();
    const add = promos.getByRole('button', { name: 'Aktion anlegen' });
    await hydrated(add);
    await add.click();
    const dialog = page.getByRole('dialog', { name: 'Aktion anlegen' });
    const code = dialog.getByRole('textbox', { name: 'Code' });
    await expect(code).toBeFocused();
    // A code that cannot be one is named.
    await code.fill('w!');
    await dialog.getByRole('button', { name: 'Aktion anlegen' }).click();
    await expect(dialog.getByText('Gib 3 bis 20 Buchstaben (A–Z) oder Ziffern ein.')).toBeVisible();
    await code.fill('winter20');
    await expect(code).toHaveValue('WINTER20');
    await expect(dialog.getByRole('textbox', { name: 'Rabatt' })).toHaveValue('20');
    await expect(dialog.getByRole('combobox', { name: 'Dauer' })).toHaveValue('3');
    await dialog.getByRole('combobox', { name: 'Stufe' }).selectOption({ label: 'Fan' });
    await dialog.getByRole('textbox', { name: 'Höchstens einlösbar' }).fill('50');
    await expectNoBlockingFindings(page);
    await dialog.getByRole('button', { name: 'Aktion anlegen' }).click();
    await expect(toast(page, 'WINTER20 ist angelegt.')).toBeVisible();
    await expect(dialog).toBeHidden();
    const row = promos.locator('tr[data-promo="WINTER20"]');
    await expect(row).toContainText('20 % auf Fan');
    await expect(row).toContainText('für 3 Monate');
    await expect(row).toContainText('laufend');
    await expect(row).toContainText('0 von 50 Einlösungen');

    // The same code again is refused at its field.
    await add.click();
    await dialog.getByRole('textbox', { name: 'Code' }).fill('WINTER20');
    await dialog.getByRole('button', { name: 'Aktion anlegen' }).click();
    await expect(dialog.getByText('Diesen Code hast du schon.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Abbrechen' }).click();
    await expectNoBlockingFindings(page);

    // A signed-in fan goes to the payment at once, and back to enter the code.
    const fan = await newPerson(browser, 'promo-fan', page.viewportSize());
    const at = fan.page;
    await serveStripeJs(at.context());
    await at.goto(`${pageOrigin(creator.address)}/`);
    const join = tierCard(at, scene.fan.name).getByRole('button', { name: 'Beitreten' });
    await hydrated(join);
    await join.click();
    const joining = at.getByRole('dialog', { name: 'Mitglied werden' });
    await expect(joining.getByRole('group', { name: 'Zahlung' })).toBeVisible();
    await joining.getByRole('button', { name: 'Aktionscode eingeben' }).click();
    const field = joining.getByRole('textbox', { name: 'Aktionscode' });
    await field.fill('nix');
    await joining.getByRole('button', { name: 'Einlösen' }).click();
    await expect(joining.getByText('Diesen Code gibt es auf dieser Seite nicht.')).toBeVisible();
    await field.fill('winter20');
    await joining.getByRole('button', { name: 'Einlösen' }).click();
    await expect(joining.getByText('WINTER20: 20 % Rabatt für 3 Monate.')).toBeVisible();
    await expect(
      joining.getByText('Du bezahlst CHF 4 statt CHF 5 im Monat.', { exact: true }),
    ).toBeVisible();
    await expectNoBlockingFindings(at);
    const opened = at.waitForResponse(
      (response) =>
        response.url().endsWith(`/v1/creators/${creator.creatorId}/subscriptions`) &&
        response.request().method() === 'POST',
    );
    await joining.getByRole('button', { name: 'Weiter zur Zahlung' }).click();
    const answer = (await (await opened).json()) as {
      subscriptionId: string;
      promo: { code: string; amount: number } | null;
    };
    expect(answer.promo).toMatchObject({ code: 'WINTER20', amount: 400 });
    await joining
      .getByRole('group', { name: 'Zahlung' })
      .getByRole('button', { name: PAY_WITH.card, exact: true })
      .click();
    await expect(at.getByRole('dialog', { name: 'Willkommen als Mitglied' })).toBeVisible();
    await untilAera(at, answer.subscriptionId, (seen) => seen.status === 'active', 'active');

    // The member sees the code and the discount on the next payment.
    await at.goto('/konto/mitgliedschaften');
    const mine = at.getByRole('article', { name: creator.name });
    await expect(mine.getByText(/^WINTER20: 20 % Rabatt bis /)).toBeVisible();
    await expect(mine.getByText(/^Nächste Zahlung am .+, mit 20 % Rabatt$/)).toBeVisible();
    await expectNoBlockingFindings(at);
    await at.context().close();

    // The studio counts the redemption; «Beenden» ends the code.
    await page.reload();
    await expect(row).toContainText('1 von 50 Einlösungen');
    const end = row.getByRole('button', { name: 'WINTER20 beenden' });
    await hydrated(end);
    await end.click();
    const confirm = page.getByRole('dialog', { name: 'WINTER20 beenden?' });
    await confirm.getByRole('button', { name: 'Code beenden' }).click();
    await expect(toast(page, 'WINTER20 ist beendet.')).toBeVisible();
    await expect(row).toContainText('beendet');
    await expect(row.getByRole('button', { name: 'WINTER20 beenden' })).toHaveCount(0);
  });

  test('a trial code opens the tier for free days, reminds before their end and then charges (F-92, point 3)', async ({
    page,
    browser,
  }) => {
    test.slow();
    const scene = await membershipScene(page, 'trial');
    const { creator } = scene;

    // «Aktion anlegen» with «Probezeit»: two days, so that the reminder is due at once.
    await page.goto('/studio/angebote');
    const promos = card(page, 'Aktionen');
    const add = promos.getByRole('button', { name: 'Aktion anlegen' });
    await hydrated(add);
    await add.click();
    const dialog = page.getByRole('dialog', { name: 'Aktion anlegen' });
    await dialog.getByRole('textbox', { name: 'Code' }).fill('testen');
    await dialog.getByRole('radio', { name: 'Probezeit' }).check();
    await expect(dialog.getByRole('textbox', { name: 'Rabatt' })).toHaveCount(0);
    const days = dialog.getByRole('textbox', { name: 'Probezeit' });
    await expect(days).toHaveValue('7');
    await days.fill('31');
    await dialog.getByRole('button', { name: 'Aktion anlegen' }).click();
    await expect(dialog.getByText('Gib eine ganze Zahl von 1 bis 30 ein.')).toBeVisible();
    await expect(days).toBeFocused();
    await days.fill('2');
    await expectNoBlockingFindings(page);
    await dialog.getByRole('button', { name: 'Aktion anlegen' }).click();
    await expect(toast(page, 'TESTEN ist angelegt.')).toBeVisible();
    const row = promos.locator('tr[data-promo="TESTEN"]');
    await expect(row).toContainText('2 Tage gratis auf alle Stufen');
    await expect(row).toContainText('mit Zahlungsart, danach voller Preis');
    await expect(row).toContainText('0 Einlösungen');

    // The fan enters the code, sees the free days and the price after them, and gives a card.
    const fan = await newPerson(browser, 'trial-fan', page.viewportSize());
    const at = fan.page;
    await serveStripeJs(at.context());
    await at.goto(`${pageOrigin(creator.address)}/`);
    const join = tierCard(at, scene.fan.name).getByRole('button', { name: 'Beitreten' });
    await hydrated(join);
    await join.click();
    const joining = at.getByRole('dialog', { name: 'Mitglied werden' });
    await joining.getByRole('button', { name: 'Aktionscode eingeben' }).click();
    await joining.getByRole('textbox', { name: 'Aktionscode' }).fill('testen');
    await joining.getByRole('button', { name: 'Einlösen' }).click();
    await expect(
      joining.getByText(
        'TESTEN: 2 Tage gratis testen. Du gibst eine Zahlungsart an und bezahlst erst danach. Kündigst du vorher, bezahlst du nichts.',
      ),
    ).toBeVisible();
    await expect(
      joining.getByText('2 Tage gratis, danach CHF 5 im Monat.', { exact: true }),
    ).toBeVisible();
    await expectNoBlockingFindings(at);
    const opened = at.waitForResponse(
      (response) =>
        response.url().endsWith(`/v1/creators/${creator.creatorId}/subscriptions`) &&
        response.request().method() === 'POST',
    );
    await joining.getByRole('button', { name: 'Weiter zur Zahlung' }).click();
    const answer = (await (await opened).json()) as {
      subscriptionId: string;
      promo: { code: string; trialDays: number | null; amount: number } | null;
    };
    expect(answer.promo).toMatchObject({ code: 'TESTEN', trialDays: 2, amount: 500 });
    await joining
      .getByRole('group', { name: 'Zahlung' })
      .getByRole('button', { name: PAY_WITH.card, exact: true })
      .click();
    await expect(at.getByRole('dialog', { name: 'Willkommen als Mitglied' })).toBeVisible();
    await untilAera(at, answer.subscriptionId, (seen) => seen.status === 'active', 'active');
    // Nothing was charged: the trial's invoice is over nothing.
    const trialing = await standInState(at, answer.subscriptionId);
    expect(trialing.status).toBe('trialing');
    expect(trialing.invoices.map((invoice) => invoice.total)).toEqual([0]);
    const welcome = await mailText(fan.email, `Willkommen bei ${creator.name}`);
    expect(welcome).toContain('Deine Probezeit läuft bis');
    expect(welcome).toContain('Kündigst du vorher, bezahlst du nichts.');

    // The member sees the trial and the first payment; pausing waits for it.
    await at.goto('/konto/mitgliedschaften');
    const mine = at.getByRole('article', { name: creator.name });
    await expect(
      mine.getByText(/^Probezeit bis .+\. Kündigst du vorher, bezahlst du nichts\.$/),
    ).toBeVisible();
    await expect(mine.getByText(/^Erste Zahlung am .+: CHF\s5 im Monat$/)).toBeVisible();
    await expect(mine.getByText('In der Probezeit kannst du nicht pausieren.')).toBeVisible();
    await expect(mine.getByRole('button', { name: 'Pausieren' })).toHaveCount(0);
    await expect(mine.getByRole('button', { name: 'Stufe wechseln' })).toHaveCount(0);
    await expect(mine.getByRole('button', { name: 'Kündigen' })).toBeVisible();
    await expectNoBlockingFindings(at);

    // Three days before the end (TRIAL_REMINDER_DAYS): the reminder, once.
    await sweepTrials();
    const reminder = await mailText(fan.email, `Deine Probezeit bei ${creator.name} endet bald`);
    expect(reminder).toContain(`Deine Probezeit bei ${creator.name} in der Stufe «Fan» endet am`);
    expect(reminder).toMatch(/bezahlst du CHF\s5\.00 im Monat\./);

    // The trial ends: the full price is charged, and the trial is over.
    await moveClock(at, answer.subscriptionId, 'period_end');
    await untilAera(
      at,
      answer.subscriptionId,
      (seen) => seen.status === 'active',
      'active after the first payment',
    );
    const charged = await standInState(at, answer.subscriptionId);
    expect(charged.status).toBe('active');
    expect(charged.invoices.map((invoice) => [invoice.total, invoice.status])).toEqual([
      [0, 'paid'],
      [500, 'paid'],
    ]);
    await expect
      .poll(
        async () => {
          await at.reload();
          return mine.getByText(/^Probezeit bis /).count();
        },
        { message: 'the trial is over in the view', timeout: 20_000 },
      )
      .toBe(0);
    await expect(mine.getByText(/^Nächste Zahlung am .+: CHF\s5 im Monat$/)).toBeVisible();
    await at.context().close();

    // The studio counts the redemption.
    await page.reload();
    await expect(row).toContainText('1 Einlösung');
  });
});
