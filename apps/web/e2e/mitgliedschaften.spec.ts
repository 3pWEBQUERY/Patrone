import { expect, test, type Page, type Response } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { pageOrigin } from './support/creator';
import { hydrated } from './support/hydration';
import { mailText } from './support/mail';
import { pollGet } from './support/poll';
import {
  expectTeaserOpen,
  joinOnPage,
  membershipScene,
  moveClock,
  postCard,
  postTeaserCard,
  standInState,
  tierCard,
  untilAera,
} from './support/memberships';
import { newPerson } from './support/staff';
import { PAY_WITH, useStripeStandIn } from './support/stripe-js';

/**
 * Memberships (BAUPLAN section 20, criteria 2, 3 and 6): joining with a card
 * and with TWINT, a second membership paid with the same TWINT mandate at
 * another creator, a pause of one month, changing the tier up and down, and
 * cancelling with the creator's discount. Stripe is the local stand-in of
 * apps/api/test/e2e-stripe.ts with its billing part and its own clock;
 * Stripe.js is swapped for support/stripe-js.ts. The check in Stripe's test
 * mode with test clocks waits for F-26.
 */

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const STRIPE = 'http://127.0.0.1:4466';

/** PRD section 12: access is active within five seconds of the payment. */
const ACCESS_WITHIN_MS = 5_000;

const isJoin = (creatorId: string) => (response: Response) =>
  response.url().endsWith(`/v1/creators/${creatorId}/subscriptions`) &&
  response.request().method() === 'POST';

/** One membership in «Mitgliedschaften», found by the page's name. */
const membershipOf = (page: Page, pageName: string) =>
  page.getByRole('article', { name: pageName });

const toast = (page: Page, text: string | RegExp) =>
  page.getByRole('status').filter({ hasText: text });

/** Marks the document, so that a test can tell it was not loaded again. */
async function markDocument(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { aeraKept: boolean }).aeraKept = true;
  });
}

const documentKept = (page: Page) =>
  page.evaluate(() => (window as unknown as { aeraKept?: boolean }).aeraKept === true);

function note(name: string, value: string): void {
  test.info().annotations.push({ type: name, description: value });
  process.stdout.write(`${name}: ${value}\n`);
}

/** The payments Aera has booked for a membership, once each has its receipt number. */
async function untilReceipts(page: Page, membershipId: string, count: number): Promise<void> {
  await expect
    .poll(
      async () => {
        const response = await pollGet(
          page.request,
          `${WEB_ORIGIN}/v1/me/subscriptions/${membershipId}/payments`,
        );
        if (response === null || !response.ok()) return -1;
        const { payments } = (await response.json()) as {
          payments: { receiptNumber: string | null }[];
        };
        return payments.filter((payment) => payment.receiptNumber !== null).length;
      },
      { message: `${count} receipts`, timeout: 15_000 },
    )
    .toBe(count);
}

test.describe('Mitgliedschaften', () => {
  test('a fan joins with a card; the member post opens without a reload', async ({
    page,
    browser,
  }) => {
    test.slow();
    const scene = await membershipScene(page, 'member-card');
    const { creator, post } = scene;
    const fan = await newPerson(browser, 'member-card-fan', page.viewportSize());
    const at = fan.page;
    const stripeJs = await useStripeStandIn(at.context());
    await at.goto(`${pageOrigin(creator.address)}/beitraege`);
    await expect(postCard(at, post.title).getByText(post.free)).toBeVisible();
    // The server sends nothing of the locked part, not even blurred.
    await expect(at.getByText(post.locked)).toHaveCount(0);
    expect(await at.content()).not.toContain(post.locked);
    // On «Start» the post waits in short behind the glass, beside the tiers (F-91).
    await at.goto(`${pageOrigin(creator.address)}/`);
    const locked = postTeaserCard(at, post.title);
    await expect(locked.getByText('Mitglied werden')).toBeVisible();
    expect(await at.content()).not.toContain(post.locked);

    const join = tierCard(at, 'Fan').getByRole('button', { name: 'Beitreten' });
    await hydrated(join);
    await markDocument(at);
    const opened = at.waitForResponse(isJoin(creator.creatorId));
    await join.click();
    const dialog = at.getByRole('dialog', { name: 'Mitglied werden' });
    await expect(dialog.getByText(`Stufe «Fan» bei ${creator.name}`)).toBeVisible();
    // Signed in with a monthly price only, there is nothing to ask: the dialog opens on the payment.
    const membershipId = ((await (await opened).json()) as { subscriptionId: string })
      .subscriptionId;
    const card = dialog
      .getByRole('group', { name: 'Zahlung' })
      .getByRole('button', { name: PAY_WITH.card, exact: true });
    await expect(card).toBeVisible();
    expect(stripeJs.loads()).toBe(1);
    await expectNoBlockingFindings(at);

    // Paid: the post opens behind the dialog within five seconds.
    const started = Date.now();
    await card.click();
    await expectTeaserOpen(at, post.title, ACCESS_WITHIN_MS);
    const elapsed = Date.now() - started;
    note('Zugriff nach Beitritt (Karte, angemeldet)', `${elapsed} ms`);
    expect(elapsed).toBeLessThan(ACCESS_WITHIN_MS);
    const done = at.getByRole('dialog', { name: 'Willkommen als Mitglied' });
    await expect(
      done.getByText(
        `Du bist jetzt Mitglied bei ${creator.name}. Die Beiträge deiner Stufe sind für dich offen. Die Bestätigung kommt per E-Mail.`,
      ),
    ).toBeVisible();
    await expect(done.getByRole('link', { name: 'Mitgliedschaften verwalten' })).toHaveAttribute(
      'href',
      /\/konto\/mitgliedschaften$/,
    );
    await expectNoBlockingFindings(at);
    await done.getByText('Schliessen', { exact: true }).click();
    await expect(done).toBeHidden();
    // «Beiträge» shows the post open, still without a reload.
    await locked.getByRole('link', { name: post.title }).click();
    await expect(postCard(at, post.title).getByText(post.locked)).toBeVisible();
    expect(await documentKept(at)).toBe(true);
    await at.goBack();

    // The tiers say so at once; the other tier is changed to, not joined (F-61).
    const fanTier = tierCard(at, 'Fan');
    await expect(fanTier.getByText('Du bist Mitglied')).toBeVisible();
    await expect(fanTier.getByRole('link', { name: 'Mitgliedschaft verwalten' })).toBeVisible();
    const backstage = tierCard(at, 'Backstage');
    await expect(backstage.getByRole('link', { name: 'Stufe wechseln' })).toHaveAttribute(
      'href',
      /\/konto\/mitgliedschaften$/,
    );
    await expect(backstage.getByRole('button', { name: 'Beitreten' })).toHaveCount(0);
    expect(await documentKept(at)).toBe(true);
    expect(await standInState(at, membershipId)).toMatchObject({
      status: 'active',
      amount: 500,
      interval: 'month',
      method: 'card',
      cancelAt: null,
    });

    // Loaded again, the page knows the membership from the server.
    await at.reload();
    await expect(tierCard(at, 'Fan').getByText('Du bist Mitglied')).toBeVisible();
    await expectTeaserOpen(at, post.title);
    await at.goto(`${pageOrigin(creator.address)}/beitraege`);
    await expect(postCard(at, post.title).getByText(post.locked)).toBeVisible();
    const mail = await mailText(fan.email, `Willkommen bei ${creator.name}`);
    expect(mail).toContain(`Du bist jetzt Mitglied von ${creator.name} in der Stufe «Fan».`);

    // «Mitgliedschaften»: price, next payment, the way to pay, the actions and the receipt.
    await untilReceipts(at, membershipId, 1);
    await at.goto('/konto/mitgliedschaften');
    const mine = membershipOf(at, creator.name);
    await expect(mine.getByText('Aktiv', { exact: true })).toBeVisible();
    await expect(mine.getByText('CHF 5 im Monat', { exact: true })).toBeVisible();
    await expect(mine.getByText(/^Nächste Zahlung am .+: CHF\s5 im Monat$/)).toBeVisible();
    await expect(mine.getByText('Bezahlt mit Karte', { exact: true })).toBeVisible();
    for (const action of [
      'Stufe wechseln',
      'Mitgliedschaft pausieren',
      'Mitgliedschaft kündigen',
    ]) {
      await expect(mine.getByRole('button', { name: action })).toBeVisible();
    }
    const show = mine.getByRole('button', { name: 'Belege zeigen' });
    await hydrated(show);
    await show.click();
    const receipts = mine.getByRole('list', { name: 'Belege' });
    await expect(receipts.getByRole('listitem')).toHaveCount(1);
    await expect(receipts.getByText(/^Fan, .+ bis .+$/)).toBeVisible();
    const receipt = receipts.getByRole('link', { name: 'Beleg herunterladen' });
    const pdf = await at.request.get((await receipt.getAttribute('href')) ?? '');
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()['content-type']).toContain('application/pdf');
    await expectNoBlockingFindings(at);
    await at.context().close();
  });

  test('TWINT: the mandate of the first membership pays a second one at another creator', async ({
    page,
    browser,
  }) => {
    test.slow();
    const first = await membershipScene(page, 'member-twint-a');
    const elsewhere = await browser.newContext({ baseURL: WEB_ORIGIN, locale: 'de-CH' });
    const second = await membershipScene(await elsewhere.newPage(), 'member-twint-b');
    const fan = await newPerson(browser, 'member-twint-fan', page.viewportSize());
    const at = fan.page;
    await useStripeStandIn(at.context());

    // The first membership: TWINT in the embedded checkout; Stripe sends the browser back.
    await at.goto(`${pageOrigin(first.creator.address)}/`);
    const join = tierCard(at, 'Fan').getByRole('button', { name: 'Beitreten' });
    await hydrated(join);
    const opened = at.waitForResponse(isJoin(first.creator.creatorId));
    await join.click();
    const membershipA = ((await (await opened).json()) as { subscriptionId: string })
      .subscriptionId;
    const dialog = at.getByRole('dialog', { name: 'Mitglied werden' });
    const started = Date.now();
    await dialog
      .getByRole('group', { name: 'Zahlung' })
      .getByRole('button', { name: PAY_WITH.twint, exact: true })
      .click();
    await at.waitForURL((url) => url.searchParams.get('membership') === membershipA);
    const done = at.getByRole('dialog', { name: 'Willkommen als Mitglied' });
    await expect(done).toBeVisible({ timeout: ACCESS_WITHIN_MS });
    const elapsed = Date.now() - started;
    note('Zugriff nach Beitritt (TWINT, angemeldet)', `${elapsed} ms`);
    expect(elapsed).toBeLessThan(ACCESS_WITHIN_MS);
    await expectTeaserOpen(at, first.post.title);
    await expectNoBlockingFindings(at);
    await done.getByText('Schliessen', { exact: true }).click();
    await expect(done).toBeHidden();
    await expect.poll(() => new URL(at.url()).searchParams.has('membership')).toBe(false);
    const stateA = await standInState(at, membershipA);
    expect(stateA).toMatchObject({ status: 'active', method: 'twint' });
    expect(stateA.mandate?.status).toBe('active');
    const mandateId = stateA.mandate?.id;

    // Aera keeps the mandate (criterion 3): the other page offers it.
    await expect
      .poll(
        async () => {
          const view = await pollGet(
            at.request,
            `${WEB_ORIGIN}/v1/pages/${second.creator.address}`,
          );
          return view !== null && view.ok() && (await view.text()).includes('"twintMandate":true');
        },
        { message: 'the other page offers the TWINT mandate', timeout: 15_000 },
      )
      .toBe(true);
    await at.goto(`${pageOrigin(second.creator.address)}/`);
    const joinB = tierCard(at, 'Fan').getByRole('button', { name: 'Beitreten' });
    await hydrated(joinB);
    await joinB.click();
    const details = at.getByRole('dialog', { name: 'Mitglied werden' });
    const payWith = details.getByRole('group', { name: 'Bezahlen mit' });
    await expect(payWith.getByRole('radio', { name: 'TWINT (hinterlegt)' })).toBeChecked();
    await expect(details.getByText('Du bezahlst CHF 5 im Monat.')).toBeVisible();
    await expectNoBlockingFindings(at);
    const openedB = at.waitForResponse(isJoin(second.creator.creatorId));
    const startedB = Date.now();
    await details.getByRole('button', { name: 'Mit TWINT bezahlen', exact: true }).click();
    const answer = (await (await openedB).json()) as { subscriptionId: string; via: string };
    // No checkout: the mandate pays.
    expect(answer.via).toBe('mandate');
    await expectTeaserOpen(at, second.post.title, ACCESS_WITHIN_MS);
    const elapsedB = Date.now() - startedB;
    note('Zugriff nach Beitritt (TWINT-Ermächtigung)', `${elapsedB} ms`);
    expect(elapsedB).toBeLessThan(ACCESS_WITHIN_MS);
    await expect(at.getByRole('dialog', { name: 'Willkommen als Mitglied' })).toBeVisible();

    // One mandate for both; the first membership runs on.
    const stateB = await standInState(at, answer.subscriptionId);
    expect(stateB).toMatchObject({ status: 'active', method: 'twint' });
    expect(stateB.mandate?.id).toBe(mandateId);
    const stateAfter = await standInState(at, membershipA);
    expect(stateAfter).toMatchObject({ status: 'active', method: 'twint' });
    expect(stateAfter.mandate?.id).toBe(mandateId);
    await untilAera(at, answer.subscriptionId, (seen) => seen.status === 'active', 'B active');
    await at.goto('/konto/mitgliedschaften');
    for (const scene of [first, second]) {
      const mine = membershipOf(at, scene.creator.name);
      await expect(mine.getByText('Aktiv', { exact: true })).toBeVisible();
      await expect(mine.getByText('Bezahlt mit TWINT', { exact: true })).toBeVisible();
    }
    await expectNoBlockingFindings(at);
    await elsewhere.close();
    await at.context().close();
  });

  test('a pause of one month costs nothing, then the membership runs on by itself', async ({
    page,
    browser,
  }) => {
    test.slow();
    const scene = await membershipScene(page, 'member-pause');
    const { creator } = scene;
    const fan = await newPerson(browser, 'member-pause-fan', page.viewportSize());
    const at = fan.page;
    await useStripeStandIn(at.context());
    const membershipId = await joinOnPage(at, scene, scene.fan, 'card');
    await untilAera(at, membershipId, (seen) => seen.status === 'active', 'active');

    await at.goto('/konto/mitgliedschaften');
    const mine = membershipOf(at, creator.name);
    const pause = mine.getByRole('button', { name: 'Mitgliedschaft pausieren' });
    await hydrated(pause);
    await pause.click();
    const dialog = at.getByRole('dialog', { name: 'Mitgliedschaft pausieren' });
    await expect(dialog.getByText(`${creator.name}, Stufe «Fan»`)).toBeVisible();
    const months = dialog.getByRole('group', { name: 'Wie lange?' });
    await expect(months.getByRole('radio', { name: '1 Monat' })).toBeChecked();
    await expect(
      dialog.getByText(/^Die Pause beginnt am .+, wenn deine bezahlte Zeit endet\./),
    ).toBeVisible();
    await expect(
      dialog.getByText(/^Danach geht es am .+ mit CHF\s5 im Monat weiter\.$/),
    ).toBeVisible();
    await expectNoBlockingFindings(at);
    await dialog.getByRole('button', { name: 'Pause bestätigen' }).click();
    await expect(dialog).toBeHidden();
    await expect(toast(at, /^Pause geplant\. Sie beginnt am /)).toBeVisible();
    await expect(mine.getByText('Pause geplant', { exact: true })).toBeVisible();
    await expect(
      mine.getByText(/^Pausiert vom .+ bis .+\. In dieser Zeit bezahlst du nichts\.$/),
    ).toBeVisible();
    await expect(mine.getByRole('button', { name: 'Pause aufheben' })).toBeVisible();
    await expect(mine.getByRole('button', { name: 'Mitgliedschaft pausieren' })).toHaveCount(0);
    await expectNoBlockingFindings(at);
    const planned = await standInState(at, membershipId);
    expect(planned.status).toBe('active');
    expect(planned.pause).not.toBeNull();
    const mail = await mailText(fan.email, `Deine Mitgliedschaft bei ${creator.name} pausiert`);
    expect(mail).toContain(`Deine Mitgliedschaft bei ${creator.name} in der Stufe «Fan» pausiert`);

    // The paid month ends: Stripe pauses the membership and bills nothing.
    const paused = await moveClock(at, membershipId, 'period_end');
    expect(paused.status).toBe('paused');
    expect(paused.invoices).toHaveLength(1);
    await untilAera(at, membershipId, (seen) => seen.status === 'paused', 'paused');
    await at.reload();
    await expect(mine.getByText('Pausiert', { exact: true })).toBeVisible();
    await expect(
      mine.getByText(/^Pausiert bis .+\. Danach geht es mit der nächsten Zahlung weiter\.$/),
    ).toBeVisible();
    await expect(mine.getByRole('button', { name: 'Pause beenden' })).toBeVisible();
    await expectNoBlockingFindings(at);
    await page.goto('/studio/mitglieder');
    const row = page.getByRole('row').filter({ hasText: fan.email });
    await expect(row.getByText('Pausiert', { exact: true })).toBeVisible();
    await at.goto(`${pageOrigin(creator.address)}/`);
    await expect(tierCard(at, 'Fan').getByText('Du bist Mitglied')).toBeVisible();
    await expect(tierCard(at, 'Fan').getByText('Pausiert', { exact: true })).toBeVisible();

    // The pause ends: Stripe bills the next month by itself, and the membership is active again.
    const resumed = await moveClock(at, membershipId, 'resume');
    expect(resumed.status).toBe('active');
    expect(resumed.pause).toBeNull();
    expect(resumed.invoices.map((invoice) => invoice.status)).toEqual(['paid', 'paid']);
    await untilAera(
      at,
      membershipId,
      (seen) => seen.status === 'active' && seen.pause === null,
      'active again',
    );
    await untilReceipts(at, membershipId, 2);
    await at.goto('/konto/mitgliedschaften');
    await expect(mine.getByText('Aktiv', { exact: true })).toBeVisible();
    await expect(mine.getByRole('button', { name: 'Mitgliedschaft pausieren' })).toHaveCount(0);
    // One pause a year (F-60): the card says why there is none now.
    await expect(mine.getByText('Du hast in den letzten 12 Monaten schon pausiert.')).toBeVisible();
    const show = mine.getByRole('button', { name: 'Belege zeigen' });
    await hydrated(show);
    await show.click();
    await expect(mine.getByRole('list', { name: 'Belege' }).getByRole('listitem')).toHaveCount(2);
    await page.reload();
    // Aera's own clock did not move: the member joined this week, so the row
    // says «Neu» (images of 16.12.2026), and the member's column «Aktiv».
    const again = page.getByRole('row').filter({ hasText: fan.email });
    await expect(again.getByText('Neu', { exact: true })).toBeVisible();
    await again.getByRole('button', { name: fan.email }).click();
    await expect(
      page
        .getByRole('region', { name: fan.email })
        .getByRole('definition')
        .filter({ hasText: /^Aktiv$/ }),
    ).toBeVisible();
    await at.context().close();
  });

  test('a change up is paid at once after 3-D Secure; a change down waits for the period end', async ({
    page,
    browser,
  }) => {
    test.slow();
    const scene = await membershipScene(page, 'member-change');
    const { creator } = scene;
    const fan = await newPerson(browser, 'member-change-fan', page.viewportSize());
    const at = fan.page;
    await useStripeStandIn(at.context(), 'pass');
    // A card whose bank asks for 3-D Secure on each later payment.
    const membershipId = await joinOnPage(at, scene, scene.fan, 'secureCard');
    await untilAera(at, membershipId, (seen) => seen.status === 'active', 'active');

    await at.goto('/konto/mitgliedschaften');
    const mine = membershipOf(at, creator.name);
    const change = mine.getByRole('button', { name: 'Stufe wechseln' });
    await hydrated(change);
    await change.click();
    const dialog = at.getByRole('dialog', { name: 'Stufe wechseln' });
    await expect(dialog.getByText('Jetzt: «Fan», CHF 5 im Monat')).toBeVisible();
    const up = dialog.getByRole('radio', { name: /^Backstage · CHF\s9 im Monat/ });
    await expect(up).toBeEnabled();
    await expect(
      dialog.getByText('Sofort. Für den Rest der bezahlten Zeit zahlst du nur die Differenz.'),
    ).toBeVisible();
    await up.check();
    await expectNoBlockingFindings(at);

    // The bank wants the payment confirmed: Stripe.js runs the step in a dialog of its own.
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await at.route(`${STRIPE}/e2e/billing/intent/confirm`, async (route) => {
      await held;
      await route.continue();
    });
    await dialog.getByRole('button', { name: 'Wechsel bestätigen' }).click();
    const payment = at.getByRole('dialog', { name: 'Zahlung bestätigen' });
    await expect(
      payment.getByText('Deine Bank möchte die Zahlung von dir bestätigen lassen.'),
    ).toBeVisible();
    await expect(payment.getByRole('status')).toHaveText(/Zahlung wird bestätigt/);
    expect(await standInState(at, membershipId)).toMatchObject({ pending: true, amount: 500 });
    await expectNoBlockingFindings(at);
    release();
    await expect(payment).toBeHidden();
    await expect(toast(at, 'Gewechselt. Die Stufe «Backstage» ist für dich offen.')).toBeVisible();
    await expect(mine.getByText('Backstage', { exact: true })).toBeVisible();
    await expect(mine.getByText('CHF 9 im Monat', { exact: true })).toBeVisible();
    const after = await standInState(at, membershipId);
    expect(after).toMatchObject({ pending: false, amount: 900 });
    expect(after.invoices.map((invoice) => invoice.status)).toEqual(['paid', 'paid']);
    await at.unroute(`${STRIPE}/e2e/billing/intent/confirm`);
    await untilReceipts(at, membershipId, 2);
    const mail = await mailText(fan.email, `Deine Mitgliedschaft bei ${creator.name} ändert sich`);
    expect(mail).toContain(`wechselt in die Stufe «Backstage»`);

    // Down: from the end of the paid period; until then Backstage stays.
    const again = mine.getByRole('button', { name: 'Stufe wechseln' });
    await again.click();
    const down = at.getByRole('dialog', { name: 'Stufe wechseln' });
    await expect(down.getByText('Jetzt: «Backstage», CHF 9 im Monat')).toBeVisible();
    await expect(down.getByText(/^Ab .+\. Bis dahin bleibt deine jetzige Stufe\.$/)).toBeVisible();
    await down.getByRole('radio', { name: /^Fan · CHF\s5 im Monat/ }).check();
    await down.getByRole('button', { name: 'Wechsel bestätigen' }).click();
    await expect(down).toBeHidden();
    const planned = toast(at, /^Wechsel geplant\. Ab .+ gilt die Stufe «Fan»\./);
    await expect(planned).toBeVisible();
    // The toast can take it back at once, like the card.
    await expect(planned.getByRole('button', { name: 'Rückgängig' })).toBeVisible();
    await expect(mine.getByText(/^Ab .+: Stufe «Fan», CHF\s5 im Monat$/)).toBeVisible();
    await expect(mine.getByText('Backstage', { exact: true })).toBeVisible();
    expect((await standInState(at, membershipId)).amount).toBe(900);
    await expectNoBlockingFindings(at);

    // Taken back: nothing changes at the period end.
    await mine.getByRole('button', { name: 'Wechsel zurücknehmen' }).click();
    await expect(toast(at, 'Wechsel zurückgenommen.')).toBeVisible();
    await expect(mine.getByText(/^Ab .+: Stufe «Fan»/)).toHaveCount(0);
    await expect(mine.getByRole('button', { name: 'Wechsel zurücknehmen' })).toHaveCount(0);
    await expect(mine.getByRole('button', { name: 'Stufe wechseln' })).toBeVisible();
    await at.context().close();
  });

  test('cancelling asks why, offers the discount the creator set, and can be taken back', async ({
    page,
    browser,
  }) => {
    test.slow();
    const scene = await membershipScene(page, 'member-cancel');
    const { creator } = scene;

    // The creator sets the discount in the studio: 25 % for 3 months (F-04, F-62).
    await page.goto('/studio/angebote');
    await expect(page.getByRole('switch', { name: 'Rabatt anbieten' })).toBeChecked();
    const percent = page.getByLabel('Rabatt', { exact: true });
    await expect(percent).toHaveValue('30');
    await percent.fill('25');
    const months = page.getByLabel('Dauer', { exact: true });
    await expect(months).toHaveValue('2');
    await months.fill('3');
    const save = page.getByRole('button', { name: 'Rabatt speichern' });
    await hydrated(save);
    await save.click();
    await expect(toast(page, 'Rabatt gespeichert.')).toBeVisible();
    await expectNoBlockingFindings(page);

    const fan = await newPerson(browser, 'member-cancel-fan', page.viewportSize());
    const at = fan.page;
    await useStripeStandIn(at.context());
    const membershipId = await joinOnPage(at, scene, scene.fan, 'card');
    await untilAera(at, membershipId, (seen) => seen.status === 'active', 'active');
    await at.goto('/konto/mitgliedschaften');
    const mine = membershipOf(at, creator.name);

    // Missing content: the discount instead of the end.
    const cancel = mine.getByRole('button', { name: 'Mitgliedschaft kündigen' });
    await hydrated(cancel);
    await cancel.click();
    const dialog = at.getByRole('dialog', { name: 'Mitgliedschaft kündigen' });
    await expect(
      dialog.getByText(
        /^Bis .+ bleibt alles für dich offen\. Bis dahin kannst du die Kündigung zurücknehmen\.$/,
      ),
    ).toBeVisible();
    const reasons = dialog.getByRole('group', { name: 'Magst du uns sagen, warum? (freiwillig)' });
    await reasons.getByRole('radio', { name: 'Mir fehlen Inhalte' }).check();
    const offer = dialog.getByRole('region', { name: 'Bevor du gehst' });
    await expect(offer.getByText(/^Bleib und erhalte 25\s%\sRabatt für 3 Monate\.$/)).toBeVisible();
    await expectNoBlockingFindings(at);
    await offer.getByRole('button', { name: 'Rabatt annehmen' }).click();
    await expect(dialog).toBeHidden();
    await expect(toast(at, 'Danke, dass du bleibst.')).toBeVisible();
    await expect(mine.getByText('Aktiv', { exact: true })).toBeVisible();
    await expect(mine.getByText(/^25\s%\sRabatt bis .+$/)).toBeVisible();
    await expect(
      mine.getByText(/^Nächste Zahlung am .+: CHF\s5 im Monat, mit 25\s%\sRabatt$/),
    ).toBeVisible();
    expect((await standInState(at, membershipId)).discount).toMatchObject({ percentOff: 25 });

    // Another reason without an offer: cancelled to the end of the paid period.
    await mine.getByRole('button', { name: 'Mitgliedschaft kündigen' }).click();
    const again = at.getByRole('dialog', { name: 'Mitgliedschaft kündigen' });
    await again.getByRole('radio', { name: 'Etwas anderes' }).check();
    await expect(again.getByRole('status')).toHaveCount(0);
    await expect(again.getByRole('region', { name: 'Bevor du gehst' })).toHaveCount(0);
    await again.getByRole('button', { name: 'Kündigung bestätigen' }).click();
    await expect(again).toBeHidden();
    const cancelled = toast(at, /^Gekündigt\. Bis .+ bleibt alles für dich offen\./);
    await expect(cancelled).toBeVisible();
    await expect(cancelled.getByRole('button', { name: 'Rückgängig' })).toBeVisible();
    await expect(mine.getByText('Gekündigt', { exact: true })).toBeVisible();
    await expect(
      mine.getByText(/^Endet am .+\. Bis dahin bleibt alles für dich offen\.$/),
    ).toBeVisible();
    await expect(mine.getByRole('button', { name: 'Mitgliedschaft fortsetzen' })).toBeVisible();
    await expectNoBlockingFindings(at);
    expect((await standInState(at, membershipId)).cancelAt).not.toBeNull();
    const mail = await mailText(
      fan.email,
      `Deine Mitgliedschaft bei ${creator.name} ist gekündigt`,
    );
    expect(mail).toContain(
      `Du hast deine Mitgliedschaft bei ${creator.name} in der Stufe «Fan» gekündigt`,
    );
    // The page still opens everything until then and says until when.
    await at.goto(`${pageOrigin(creator.address)}/`);
    await expectTeaserOpen(at, scene.post.title);
    await expect(tierCard(at, 'Fan').getByText(/^Endet am /)).toBeVisible();

    // Taken back: the membership runs on.
    await at.goto('/konto/mitgliedschaften');
    const undo = mine.getByRole('button', { name: 'Mitgliedschaft fortsetzen' });
    await hydrated(undo);
    await undo.click();
    await expect(
      toast(at, 'Kündigung zurückgenommen. Deine Mitgliedschaft läuft weiter.'),
    ).toBeVisible();
    await expect(mine.getByText('Aktiv', { exact: true })).toBeVisible();
    await expect(mine.getByRole('button', { name: 'Mitgliedschaft kündigen' })).toBeVisible();
    expect((await standInState(at, membershipId)).cancelAt).toBeNull();
    await at.context().close();
  });
});
