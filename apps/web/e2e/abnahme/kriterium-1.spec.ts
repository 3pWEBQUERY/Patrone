import { expect, test, type Locator, type Page } from '@playwright/test';
import { freshName, pageOrigin } from '../support/creator';
import { freshAddress, signInLink } from '../support/mail';
import { authenticatorApp } from '../support/totp';

/**
 * Acceptance criterion 1 (PRD section 13): a new creator publishes a page with
 * a tier and a post in under 15 minutes, Stripe onboarding included.
 *
 * One run through the product's own pages, as a person would go: the e-mail
 * link, the onboarding with its tier, the first post, the second factor, the
 * payout at Stripe and «Seite veröffentlichen». Stripe is the local stand-in
 * of apps/api/test/e2e-stripe.ts; its setup page stands in for Stripe's
 * onboarding (in Stripe's test mode only with F-26).
 *
 * It measures the time and counts what a person enters and clicks, so the
 * report can estimate how long a person needs. The test fails if the run takes
 * longer than 15 minutes.
 */

const LIMIT_MS = 15 * 60_000;

interface Step {
  readonly step: string;
  /** Since the start, when the step was done. */
  readonly atMs: number;
  readonly inputs: number;
  readonly clicks: number;
}

class Run {
  private readonly started = Date.now();
  private inputs = 0;
  private clicks = 0;
  private stepInputs = 0;
  private stepClicks = 0;
  readonly steps: Step[] = [];

  /** A click, a tap, or opening a link from outside the page. */
  async click(target: Locator): Promise<void> {
    this.count('click');
    await target.click();
  }

  async fill(target: Locator, value: string): Promise<void> {
    this.count('input');
    await target.fill(value);
  }

  async choose(target: Locator, label: string): Promise<void> {
    this.count('input');
    await target.selectOption({ label });
  }

  /** Opening an address the person has, e.g. the link from the e-mail. */
  async open(page: Page, url: string): Promise<void> {
    this.count('click');
    await page.goto(url);
  }

  done(step: string): void {
    this.steps.push({
      step,
      atMs: Date.now() - this.started,
      inputs: this.stepInputs,
      clicks: this.stepClicks,
    });
    this.stepInputs = 0;
    this.stepClicks = 0;
  }

  summary() {
    return {
      durationMs: Date.now() - this.started,
      inputs: this.inputs,
      clicks: this.clicks,
      steps: this.steps,
    };
  }

  private count(kind: 'input' | 'click'): void {
    if (kind === 'input') {
      this.inputs += 1;
      this.stepInputs += 1;
    } else {
      this.clicks += 1;
      this.stepClicks += 1;
    }
  }
}

/** On narrow screens the checklist starts folded, as in the template. */
async function unfold(run: Run, page: Page, rail: Locator): Promise<void> {
  if ((page.viewportSize()?.width ?? 1440) > 1020) return;
  const toggle = rail.getByRole('button', { name: 'Checkliste ein- oder ausklappen' });
  if ((await toggle.getAttribute('aria-expanded')) === 'true') return;
  await run.click(toggle);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

const next = (page: Page) => page.getByRole('button', { name: 'Weiter' });

test.describe('Abnahme Stufe 1', () => {
  test('criterion 1: a new creator publishes a page with a tier and a post in under 15 minutes', async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(LIMIT_MS);
    const run = new Run();
    const email = freshAddress('kriterium1');
    const name = freshName();

    // The account: the address, the link from the e-mail.
    await page.goto('/start');
    await run.fill(page.getByLabel('E-Mail'), email);
    await run.click(page.getByRole('button', { name: 'Link senden' }));
    await expect(page.getByText(`Wir haben dir einen Link an ${email} geschickt.`)).toBeVisible();
    await run.open(page, await signInLink(email));
    await page.waitForURL(/\/start\/name$/);
    run.done('Konto mit E-Mail-Link');

    // Onboarding step 1: the name, which suggests the address, and the birth date.
    await run.fill(page.getByLabel('Name', { exact: true }), name);
    const free = page.getByText(/ist frei\.$/);
    await expect(free).toBeVisible({ timeout: 15_000 });
    const address = /^([a-z0-9-]+)\./.exec(await free.innerText())?.[1];
    expect(address, 'the address shown as free').toBeDefined();
    await run.fill(page.getByLabel('Tag'), '07');
    await run.fill(page.getByLabel('Monat'), '03');
    await run.fill(page.getByLabel('Jahr'), '1990');
    await run.click(next(page));
    await page.waitForURL(/\/start\/typ$/);
    run.done('Onboarding: Name, Adresse, Geburtsdatum');

    // Step 2 and 3: one type; the suggested areas as they are.
    await run.click(page.getByRole('checkbox', { name: /^Musik/ }));
    await run.click(next(page));
    await page.waitForURL(/\/start\/bereiche$/);
    await run.click(next(page));
    await page.waitForURL(/\/start\/aussehen$/);
    run.done('Onboarding: Typ und Bereiche');

    // Step 4: a colour. Pictures are optional and can follow later.
    await run.click(page.getByRole('radio', { name: 'Kobalt' }));
    await run.click(next(page));
    await page.waitForURL(/\/start\/angebot$/);
    run.done('Onboarding: Aussehen');

    // Step 5: the first tier at the suggested name and price.
    await expect(page.getByLabel('Name der Stufe')).toHaveValue('Mitglied');
    await expect(page.getByLabel('Preis', { exact: true })).toHaveValue('5');
    await run.click(page.getByRole('button', { name: 'Entwurf ansehen' }));
    await page.waitForURL(/\/start\/fertig$/);
    await expect(page.getByRole('listitem').filter({ hasText: 'Erstes Angebot' })).toContainText(
      /Mitglied, CHF.5 im Monat/,
    );
    await run.click(page.getByRole('link', { name: 'Zu meiner Seite' }));
    await page.waitForURL(/\/mein-bereich$/);
    run.done('Onboarding: erste Stufe, Entwurf');

    // The first post, from the checklist.
    const rail = page.getByRole('complementary', { name: 'Checkliste' });
    await expect(rail.getByRole('heading', { name: /Bis deine Seite\s*live ist\./ })).toBeVisible();
    await unfold(run, page, rail);
    await run.click(rail.getByRole('button', { name: /Ersten Beitrag veröffentlichen/ }));
    const post = page.getByRole('dialog', { name: 'Neuer Beitrag' });
    await run.fill(post.getByLabel('Titel', { exact: true }), 'Der erste Ton');
    await run.fill(post.getByLabel('Text', { exact: true }), 'Hallo zusammen.');
    await run.click(post.getByRole('button', { name: 'Veröffentlichen' }));
    await expect(post).toBeHidden();
    run.done('Erster Beitrag');

    // The payout asks for a second factor first; the dialog leads to it.
    await unfold(run, page, rail);
    await run.click(rail.getByRole('button', { name: /Auszahlung einrichten/ }));
    const payout = page.getByRole('dialog', { name: 'Auszahlung einrichten' });
    await run.click(payout.getByRole('link', { name: 'Zweiten Faktor einrichten' }));
    await page.waitForURL(/\/konto\/sicherheit\?zurueck=%2Fmein-bereich$/);
    await run.click(page.getByRole('button', { name: 'Authenticator-App einrichten' }));
    await expect(
      page.getByRole('img', { name: 'QR-Code für die Authenticator-App' }),
    ).toBeVisible();
    // The phone reads the key; the person types the code it shows.
    const app = authenticatorApp(await page.locator('code').innerText());
    await run.fill(page.getByLabel('Code aus der App'), app.codeAt(Date.now()));
    await run.click(page.getByRole('button', { name: 'App bestätigen' }));
    await expect(page.getByText('Authenticator-App eingerichtet.')).toBeVisible();
    // The page then reads its state again, as a person sees it. Firefox and
    // WebKit cancel a navigation that starts while that refresh commits.
    await expect(page.getByText(/^Eingerichtet am /)).toBeVisible();
    // The account page leads back to «Mein Bereich» (F-77).
    await run.click(page.getByRole('link', { name: 'Zurück zu Mein Bereich' }));
    await page.waitForURL(/\/mein-bereich$/);
    run.done('Zweiter Faktor (Authenticator-App)');

    // The payout at Stripe and back.
    await unfold(run, page, rail);
    await run.click(rail.getByRole('button', { name: /Auszahlung einrichten/ }));
    await run.choose(payout.getByLabel('Land des Bankkontos'), 'Schweiz');
    await run.click(payout.getByRole('button', { name: 'Bei Stripe einrichten' }));
    await expect(
      page.getByRole('heading', { name: 'Stripe-Einrichtung (Testersatz)' }),
    ).toBeVisible();
    await run.click(page.getByRole('button', { name: 'Angaben bestätigen' }));
    await expect(
      page.getByRole('status').filter({ hasText: 'Auszahlung eingerichtet.' }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/mein-bereich$/);
    run.done('Auszahlung bei Stripe');

    // Publish.
    await unfold(run, page, rail);
    await expect(rail.getByText('Bereit zum Start')).toBeVisible();
    await run.click(rail.getByRole('button', { name: 'Seite veröffentlichen' }));
    const publish = page.getByRole('dialog', { name: 'Seite veröffentlichen?' });
    await run.click(publish.getByRole('button', { name: 'Jetzt veröffentlichen' }));
    await expect(page.getByText('Deine Seite ist live.', { exact: true }).last()).toBeVisible();
    run.done('Seite veröffentlicht');
    const result = run.summary();

    // Everyone sees the page with its tier and its post.
    const visitor = await browser.newContext();
    try {
      const fan = await visitor.newPage();
      await fan.goto(pageOrigin(address ?? ''));
      await expect(fan.getByRole('heading', { name, level: 1 })).toBeVisible();
      await expect(fan.getByText('Mitglied', { exact: true }).first()).toBeVisible();
      await expect(fan.getByText('Der erste Ton').first()).toBeVisible();
    } finally {
      await visitor.close();
    }

    await testInfo.attach('kriterium-1.json', {
      body: JSON.stringify({ project: testInfo.project.name, ...result }, null, 2),
      contentType: 'application/json',
    });
    testInfo.annotations.push({
      type: 'kriterium-1',
      description:
        `${(result.durationMs / 1000).toFixed(1)} s, ${result.inputs} Eingaben, ` +
        `${result.clicks} Klicks, ${result.steps.length} Schritte`,
    });
    expect(result.durationMs).toBeLessThan(LIMIT_MS);
  });
});
