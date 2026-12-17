import { expect, test, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { pageOrigin } from './support/creator';
import { hydrated } from './support/hydration';
import { mailText } from './support/mail';
import { pollGet } from './support/poll';
import {
  joinOnPage,
  membershipScene,
  moveClock,
  postCard,
  standInState,
  untilAera,
  type MembershipScene,
} from './support/memberships';
import {
  declinePayments,
  moveDeadline,
  openInvoiceOf,
  recoveryLinkIn,
  untilRecovery,
  untilStandIn,
  startClockBehind,
  sweepRecoveries,
} from './support/recovery';
import { newPerson } from './support/staff';
import { PAY_WITH, useStripeStandIn } from './support/stripe-js';

/**
 * Payment recovery (BAUPLAN section 21, criterion 5): a renewal fails, the
 * member gets the e-mail with the link, the studio shows the task, Stripe's
 * second attempt fails too, and the member pays with a new card through the
 * link without signing in; the membership runs on without a break. The
 * second case lets the grace period run out: reminder, end, access gone,
 * e-mail. Stripe is the local stand-in with its own clock and retries
 * (apps/api/test/e2e-stripe-billing.ts); Aera's deadline runs on real time
 * and is moved in the database (support/recovery.ts). The check in Stripe's
 * test mode with test clocks runs in e2e/testmodus (F-82).
 */

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const DAY_MS = 86_400_000;

const failedSubject = (scene: MembershipScene) =>
  `Deine Zahlung an ${scene.creator.name} ist fehlgeschlagen`;

/** The open payment's task on the studio's start, found by the member's address. */
const recoveryTask = (page: Page, email: string) =>
  page.locator('li[data-recovery]').filter({ hasText: `Zahlung von ${email} ist fehlgeschlagen` });

/** Whether the member post's locked part is on the page for the person signed in on `page`. */
async function memberPostOpen(page: Page, scene: MembershipScene): Promise<boolean> {
  await page.goto(`${pageOrigin(scene.creator.address)}/beitraege`);
  const card = postCard(page, scene.post.title);
  await expect(card.getByText(scene.post.free)).toBeVisible();
  return (await page.content()).includes(scene.post.locked);
}

/** The membership's payments Aera has booked, each with its receipt number. */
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

/**
 * The fan, with the Stripe.js stand-in served, joins with a card whose
 * renewal then fails; returns once Aera has opened the recovery.
 */
async function failedRenewal(scene: MembershipScene, fan: { page: Page; email: string }) {
  const at = fan.page;
  // The first renewal falls on real now: the paid time is over when it fails.
  await startClockBehind(at, fan.email);
  const membershipId = await joinOnPage(at, scene, scene.fan, 'card');
  await untilAera(at, membershipId, (seen) => seen.status === 'active', 'the membership runs');
  const joined = await standInState(at, membershipId);
  expect(await memberPostOpen(at, scene)).toBe(true);

  // The card is blocked from now on; the renewal at the period's end fails.
  await declinePayments(at, membershipId);
  const failed = await moveClock(at, membershipId, 'period_end');
  expect(failed.status).toBe('past_due');
  const invoice = openInvoiceOf(failed);
  expect(invoice).toMatchObject({ billingReason: 'subscription_cycle', attemptCount: 1 });
  expect(invoice.nextAttempt).not.toBeNull();
  await untilAera(at, membershipId, (seen) => seen.status === 'past_due', 'Aera knows of it');
  const recovery = await untilRecovery(
    membershipId,
    (found) => found.status === 'open' && found.failMailedAt !== null,
    'the recovery is open and its e-mail queued',
  );
  expect(recovery.attemptCount).toBe(1);
  // F-66 point 2: seven days from the first failure (DUNNING_GRACE_DAYS).
  const graceDays = Number(process.env.DUNNING_GRACE_DAYS ?? '7');
  const left = recovery.deadline.getTime() - Date.now();
  expect(left).toBeGreaterThan((graceDays - 1) * DAY_MS);
  expect(left).toBeLessThanOrEqual(graceDays * DAY_MS);
  return { at, membershipId, joined, recovery, graceDays };
}

test.describe('Zahlungsrettung', () => {
  test('criterion 5: a new card through the link, without signing in; no break in access', async ({
    page,
    browser,
  }) => {
    test.slow();
    const scene = await membershipScene(page, 'rescue-link');
    const fan = await newPerson(browser, 'rescue-link-fan', page.viewportSize());
    await useStripeStandIn(fan.page.context());
    const { at, membershipId, joined, graceDays } = await failedRenewal(scene, fan);
    const { creator } = scene;

    // The e-mail: amount, tier, deadline, access, and the link to «/zahlung».
    const mail = await mailText(fan.email, failedSubject(scene));
    expect(mail).toContain(`für deine Mitgliedschaft bei ${creator.name} in der Stufe «Fan»`);
    expect(mail).toContain('Bis dahin bleibt alles für dich offen.');
    const link = await recoveryLinkIn(fan.email, failedSubject(scene));
    expect(new URL(link).pathname).toBe('/zahlung');
    expect(new URL(link).search).toBe('');

    // During the grace period the member keeps access.
    expect(await memberPostOpen(at, scene)).toBe(true);

    // The studio's start shows the task first, as the prototype does.
    await page.goto('/studio');
    const task = recoveryTask(page, fan.email);
    await expect(task).toBeVisible();
    await expect(task.getByText(`Noch ${graceDays} Tage`, { exact: true })).toBeVisible();
    await expect(
      task.getByText(/^Fan, CHF\s5\.00\. Danach endet die Mitgliedschaft\.$/),
    ).toBeVisible();
    await expectNoBlockingFindings(page);
    const view = task.getByRole('button', { name: `Mitglied ansehen: ${fan.email}` });
    await hydrated(view);
    await view.click();
    const member = page.getByRole('dialog', { name: fan.email });
    await expect(member.getByText('Zahlung fehlgeschlagen', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(member).toBeHidden();

    // «Mitglieder»: the segment «Zahlung fehlgeschlagen» holds the member.
    await page.goto('/studio/mitglieder');
    const segment = page.getByRole('radio', { name: 'Zahlung fehlgeschlagen 1' });
    await hydrated(segment);
    await segment.check();
    await expect(page.getByRole('button', { name: fan.email, exact: true })).toBeVisible();

    // Stripe's second attempt fails too; Aera counts it.
    const second = await moveClock(at, membershipId, 'next_attempt');
    expect(second.status).toBe('past_due');
    expect(openInvoiceOf(second).attemptCount).toBe(2);
    await untilRecovery(membershipId, (found) => found.attemptCount === 2, 'two attempts');
    expect(await memberPostOpen(at, scene)).toBe(true);

    // The link opens without signing in, in another browser.
    const viewport = page.viewportSize();
    const guest = await browser.newContext({
      baseURL: WEB_ORIGIN,
      locale: 'de-CH',
      ...(viewport === null ? {} : { viewport }),
    });
    await useStripeStandIn(guest);
    const pay = await guest.newPage();
    await pay.goto(link);
    await expect(
      pay.getByRole('heading', {
        level: 1,
        name: `Deine Zahlung an ${creator.name} ist noch offen.`,
      }),
    ).toBeVisible();
    const summary = pay.getByRole('definition');
    await expect(summary.filter({ hasText: /^Fan$/ })).toHaveCount(1);
    await expect(summary.filter({ hasText: /^CHF\s5(\.00)?$/ })).toHaveCount(1);
    await expect(summary.filter({ hasText: `noch ${graceDays} Tage` })).toHaveCount(1);
    await expect(pay.getByText('Bis dahin bleibt alles für dich offen.')).toBeVisible();
    // The token stays in the fragment; the page names no referrer.
    expect(new URL(pay.url()).search).toBe('');
    await expect(pay.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');
    await expectNoBlockingFindings(pay);

    const update = pay.getByRole('button', { name: 'Zahlungsart aktualisieren' });
    await hydrated(update);
    await update.click();
    await expect(pay.getByRole('heading', { level: 2, name: 'Neue Zahlungsart' })).toBeFocused();
    const card = pay
      .getByRole('group', { name: 'Zahlung' })
      .getByRole('button', { name: PAY_WITH.card, exact: true });
    await expect(card).toBeVisible();
    await expectNoBlockingFindings(pay);
    await card.click();

    const thanks = pay.getByRole('heading', { level: 1, name: 'Danke! Deine Zahlung ist da.' });
    await expect(thanks).toBeVisible({ timeout: 15_000 });
    await expect(thanks).toBeFocused();
    await expect(
      pay.getByText(
        `Deine Mitgliedschaft bei ${creator.name} in der Stufe «Fan» läuft ohne Unterbruch weiter.`,
      ),
    ).toBeVisible();
    const open = await pay.getByRole('link', { name: 'Seite öffnen' }).getAttribute('href');
    expect(open?.startsWith(pageOrigin(creator.address))).toBe(true);
    await expectNoBlockingFindings(pay);

    // Stripe: the invoice paid with the new card, which the next payments use.
    const paid = await untilStandIn(
      at,
      membershipId,
      (state) => state.status === 'active' && state.invoices.every((i) => i.status === 'paid'),
      'the stand-in has the invoice paid',
    );
    expect(paid.methodId).not.toBe(joined.methodId);
    expect(paid.declining).toBe(false);
    // Aera: recovered, running, and the access never stopped.
    await untilRecovery(membershipId, (found) => found.status === 'recovered', 'recovered');
    await untilAera(at, membershipId, (seen) => seen.status === 'active', 'running again');
    expect(await memberPostOpen(at, scene)).toBe(true);
    await untilReceipts(at, membershipId, 2);

    // The task is gone from the studio; the link now says the payment is done.
    await page.goto('/studio');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(recoveryTask(page, fan.email)).toHaveCount(0);
    await pay.reload();
    await expect(thanks).toBeVisible();

    // The next renewal takes the new card without a hitch.
    const renewed = await moveClock(at, membershipId, 'period_end');
    expect(renewed.status).toBe('active');
    expect(renewed.invoices.at(-1)).toMatchObject({ status: 'paid', attemptCount: 1 });
    await untilReceipts(at, membershipId, 3);
    expect(await memberPostOpen(at, scene)).toBe(true);
    await guest.close();
    await at.context().close();
  });

  test('the grace period runs out: reminder, the end, access gone, e-mail', async ({
    page,
    browser,
  }) => {
    test.slow();
    const scene = await membershipScene(page, 'rescue-end');
    const fan = await newPerson(browser, 'rescue-end-fan', page.viewportSize());
    await useStripeStandIn(fan.page.context());
    const { at, membershipId, recovery } = await failedRenewal(scene, fan);
    const { creator } = scene;
    const link = await recoveryLinkIn(fan.email, failedSubject(scene));

    // «Mitgliedschaften»: the card names the open payment; trying again is refused again.
    await at.goto('/konto/mitgliedschaften');
    const mine = at.getByRole('article', { name: creator.name });
    await expect(mine.getByText('Zahlung offen', { exact: true })).toBeVisible();
    await expect(
      mine.getByText(
        /^CHF\s5(\.00)? sind offen\. Aktualisiere deine Zahlungsart bis .+, sonst endet die Mitgliedschaft\.$/,
      ),
    ).toBeVisible();
    await expectNoBlockingFindings(at);
    const retry = mine.getByRole('button', { name: 'Erneut versuchen' });
    await hydrated(retry);
    await retry.click();
    const dialog = at.getByRole('dialog', { name: 'Zahlung nachholen' });
    await expect(
      dialog.getByText(
        'Die Zahlung ging wieder nicht durch. Gib eine andere Zahlungsart an oder versuche es später noch einmal.',
      ),
    ).toBeVisible({ timeout: 15_000 });
    await expect(dialog.getByRole('button', { name: 'Zahlungsart aktualisieren' })).toBeVisible();
    await expectNoBlockingFindings(at);
    await at.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    // A try by hand does not count as one of Stripe's attempts.
    expect(openInvoiceOf(await standInState(at, membershipId)).attemptCount).toBe(1);

    // Two days before the deadline (DUNNING_REMINDER_DAYS) the reminder goes out.
    await moveDeadline(recovery.id, new Date(Date.now() + DAY_MS + 3_600_000));
    await sweepRecoveries();
    await untilRecovery(membershipId, (found) => found.remindedAt !== null, 'reminded');
    const reminder = await mailText(fan.email, `Deine Mitgliedschaft bei ${creator.name} endet am`);
    expect(reminder).toContain('Die Zahlung von CHF');
    expect(reminder).toContain(
      `für deine Mitgliedschaft bei ${creator.name} in der Stufe «Fan» ist noch offen.`,
    );
    expect(await memberPostOpen(at, scene)).toBe(true);

    // The deadline passes: Aera voids the invoice and ends the membership now.
    await moveDeadline(recovery.id, new Date(Date.now() - 60_000));
    await sweepRecoveries();
    const lost = await untilRecovery(
      membershipId,
      (found) => found.status === 'lost' && found.endMailedAt !== null,
      'the recovery is lost and its e-mail queued',
    );
    expect(lost.lossReason).toBe('deadline');
    const ended = await untilStandIn(
      at,
      membershipId,
      (state) => state.status === 'canceled',
      'the stand-in has the subscription cancelled',
    );
    expect(ended.invoices.at(-1)?.status).toBe('void');
    await untilAera(at, membershipId, (seen) => seen.status === 'canceled', 'Aera ends it');

    // Access is gone; the server sends nothing of the locked part.
    expect(await memberPostOpen(at, scene)).toBe(false);
    const end = await mailText(fan.email, `Deine Mitgliedschaft bei ${creator.name} ist beendet`);
    expect(end).toContain('Deshalb ist die Mitgliedschaft beendet.');
    expect(end).toContain('Du kannst jederzeit wieder Mitglied werden.');

    // The link says so; nothing can be paid any more.
    const guest = await browser.newContext({ baseURL: WEB_ORIGIN, locale: 'de-CH' });
    const pay = await guest.newPage();
    await pay.goto(link);
    await expect(
      pay.getByRole('heading', { level: 1, name: 'Diese Zahlung ist nicht mehr offen.' }),
    ).toBeVisible();
    await expect(
      pay.getByText(
        `Deine Mitgliedschaft bei ${creator.name} ist beendet. Du kannst jederzeit wieder Mitglied werden.`,
      ),
    ).toBeVisible();
    await expect(pay.getByRole('button', { name: 'Zahlungsart aktualisieren' })).toHaveCount(0);
    await expectNoBlockingFindings(pay);

    // The studio's task is gone.
    await page.goto('/studio');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(recoveryTask(page, fan.email)).toHaveCount(0);
    await guest.close();
    await at.context().close();
  });
});
