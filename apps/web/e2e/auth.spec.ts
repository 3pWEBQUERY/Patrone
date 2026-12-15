import { expect, test, type Browser, type Page } from '@playwright/test';
import { expectNoBlockingFindings } from './support/axe';
import { freshAddress, signInLink } from './support/mail';
import { addVirtualAuthenticator } from './support/passkey';
import { makeStaff, newPerson, openAdminArea, staffAccount } from './support/staff';
import { authenticatorApp } from './support/totp';

// page.waitForURL also waits for the load event: from then on the page itself
// handles clicks and input (not the browser's plain form submission).
const SECURITY = /\/konto\/sicherheit$/;
const SIGN_IN = /\/anmelden$/;
// A sign-in from «/start» leads to where the onboarding stands; for a new
// account, step 1. From «/anmelden», someone who never began it lands in the
// library (F-50).
const ONBOARDING = /\/start\/name$/;
const LIBRARY = /\/bibliothek$/;

/** After signing in: the onboarding or the library, then on to the account page. */
async function toSecurity(page: Page): Promise<void> {
  await page.waitForURL((url) => ONBOARDING.test(url.pathname) || LIBRARY.test(url.pathname));
  await page.goto('/konto/sicherheit');
  await page.waitForURL(SECURITY);
}

/** Asks for a link on the page that is open (/start or /anmelden). */
async function requestLink(page: Page, address: string): Promise<void> {
  await page.getByLabel('E-Mail').fill(address);
  await page.getByRole('button', { name: 'Link senden' }).click();
  await expect(page.getByText(`Wir haben dir einen Link an ${address} geschickt.`)).toBeVisible();
}

/** Opens a studio with a link and lands on the account page. */
async function signUp(page: Page, label: string): Promise<string> {
  const address = freshAddress(label);
  await page.goto('/start');
  await requestLink(page, address);
  await page.goto(await signInLink(address));
  await toSecurity(page);
  return address;
}

/** Signs in on a second, separate browser with mail number `count`. */
async function signInElsewhere(browser: Browser, address: string, count: number): Promise<Page> {
  const other = await (await browser.newContext({ locale: 'de-CH' })).newPage();
  await other.goto('/anmelden');
  await requestLink(other, address);
  await other.goto(await signInLink(address, count));
  await toSecurity(other);
  return other;
}

async function signOut(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Abmelden', exact: true }).click();
  await page.waitForURL(SIGN_IN);
}

const sessions = (page: Page) => page.getByRole('listitem').filter({ hasText: 'Angemeldet am' });

test.describe('sign-in', () => {
  test('opens a studio with a link by e-mail', async ({ page }) => {
    await page.goto('/start');
    await expect(page.getByText('5 Schritte, rund 5 Minuten')).toBeVisible();
    await expectNoBlockingFindings(page);

    await page.getByRole('button', { name: 'Link senden' }).click();
    await expect(page.getByText('Gib deine E-Mail-Adresse ein.')).toBeVisible();
    await page.getByLabel('E-Mail').fill('name@');
    await page.getByRole('button', { name: 'Link senden' }).click();
    await expect(page.getByText('Diese Adresse sieht unvollständig aus.')).toBeVisible();

    const address = freshAddress('start');
    await requestLink(page, address);
    await expectNoBlockingFindings(page);

    await page.goto(await signInLink(address));
    await toSecurity(page);
    await expect(page.getByText(`Angemeldet als ${address}`)).toBeVisible();
    await expect(
      page.getByText('Richte einen Passkey oder eine Authenticator-App ein.'),
    ).toBeVisible();
    await expect(sessions(page)).toHaveCount(1);
    await expect(sessions(page)).toContainText('mit Link per E-Mail');
    await expectNoBlockingFindings(page);
  });

  test('leads a fan from «/anmelden» into the library, not the onboarding (F-50)', async ({
    page,
  }) => {
    const address = freshAddress('fan-weg');
    await page.goto('/anmelden');
    await requestLink(page, address);
    await page.goto(await signInLink(address));
    await page.waitForURL(LIBRARY);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Bibliothek');
    await expectNoBlockingFindings(page);

    // From «/start», the same account goes on to the onboarding.
    await page.goto('/konto/sicherheit');
    await signOut(page);
    await page.goto('/start');
    await requestLink(page, address);
    await page.goto(await signInLink(address, 2));
    await page.waitForURL(ONBOARDING);
  });

  test('keeps an address entered before the page is ready', async ({ page }) => {
    // Hold back the scripts, as on a slow phone or when the browser fills in the field.
    let release = () => {};
    const ready = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/_next/static/chunks/**', async (route) => {
      await ready;
      await route.continue();
    });
    await page.goto('/anmelden', { waitUntil: 'commit' });
    const address = freshAddress('early');
    await page.getByLabel('E-Mail').fill(address);
    release();
    await page.waitForLoadState('load');
    await page.getByRole('button', { name: 'Link senden' }).click();
    await expect(page.getByText(`Wir haben dir einen Link an ${address} geschickt.`)).toBeVisible();
    await expect(page).not.toHaveURL(/@/);
  });

  test('uses a link once, and asks first in another browser (F-33)', async ({ page, browser }) => {
    const address = await signUp(page, 'once');
    await page.goto(await signInLink(address));
    await expect(page.getByRole('heading', { name: 'Dieser Link ist verbraucht.' })).toBeVisible();

    // A link asked for in one browser does not sign in another one by itself:
    // that one shows the address first, and opening it changes nothing.
    const asking = await (await browser.newContext({ locale: 'de-CH' })).newPage();
    await asking.goto('/anmelden');
    await requestLink(asking, address);
    const link = await signInLink(address, 2);
    const question = { name: `Als ${address} anmelden?` };
    const scanner = await (await browser.newContext({ locale: 'de-CH' })).newPage();
    await scanner.goto(link);
    await expect(scanner.getByRole('heading', question)).toBeVisible();
    const elsewhere = await (await browser.newContext({ locale: 'de-CH' })).newPage();
    await elsewhere.goto(link);
    await expect(elsewhere.getByRole('heading', question)).toBeVisible();
    await expect(elsewhere).not.toHaveURL(/token/);
    await expectNoBlockingFindings(elsewhere);

    // «Hier anmelden» signs in there; then the link is used up everywhere.
    await elsewhere.getByRole('button', { name: 'Hier anmelden' }).click();
    await elsewhere.waitForURL((url) => !url.pathname.startsWith('/anmelden/link'));
    await expect(
      await elsewhere.request.get('/v1/auth/session').then((r) => r.json()),
    ).toMatchObject({ signedIn: true, user: { email: address } });
    await asking.goto(link);
    await expect(
      asking.getByRole('heading', { name: 'Dieser Link ist verbraucht.' }),
    ).toBeVisible();
  });

  test('shows a broken link as broken', async ({ page }) => {
    await page.goto('/anmelden/link#token=kaputt');
    await expect(page.getByRole('heading', { name: 'Dieser Link passt nicht.' })).toBeVisible();
    await expect(page).not.toHaveURL(/token/);
    await expectNoBlockingFindings(page);
  });

  test('keeps signed-out visitors out of the account', async ({ page }) => {
    await page.goto('/konto/sicherheit');
    await page.waitForURL(SIGN_IN);
    await page.goto('/anmelden/bestaetigen');
    await page.waitForURL(SIGN_IN);
    await expectNoBlockingFindings(page);
  });

  test('signs in with a passkey in one step', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'The virtual authenticator exists only in Chromium.');
    await addVirtualAuthenticator(context, page);
    await signUp(page, 'passkey');

    await page.getByRole('button', { name: 'Passkey hinzufügen' }).click();
    await expect(page.getByText('Passkey hinzugefügt.')).toBeVisible();
    await expect(page.getByText('Passkey 1')).toBeVisible();
    await expect(page.getByText('Dein Konto ist geschützt.')).toBeVisible();

    await signOut(page);
    await page.getByRole('button', { name: 'Mit Passkey anmelden' }).click();
    await toSecurity(page);
    await expect(sessions(page)).toContainText('mit Passkey');

    await page.getByRole('button', { name: 'Passkey 1 entfernen' }).click();
    const dialog = page.getByRole('dialog', { name: 'Passkey entfernen?' });
    await expect(dialog).toBeVisible();
    await expectNoBlockingFindings(page);
    await dialog.getByRole('button', { name: 'Passkey entfernen' }).click();
    await expect(page.getByText('Passkey entfernt.')).toBeVisible();
    await expect(page.getByText('Noch kein Passkey.')).toBeVisible();
  });

  test('leads back to where the person came from once a factor is set up (F-77)', async ({
    page,
  }) => {
    await signUp(page, 'back');
    await page.goto('/konto/sicherheit?zurueck=%2Fstudio%2Feinstellungen');
    await page.waitForURL(/zurueck=%2Fstudio%2Feinstellungen$/);
    const back = page.getByRole('link', { name: 'Zurück zum Studio' });
    // Only after a factor is added.
    await expect(page.getByRole('button', { name: 'Authenticator-App einrichten' })).toBeVisible();
    await expect(back).toHaveCount(0);

    await page.getByRole('button', { name: 'Authenticator-App einrichten' }).click();
    const app = authenticatorApp(await page.locator('code').innerText());
    await page.getByLabel('Code aus der App').fill(app.codeAt(Date.now()));
    await page.getByRole('button', { name: 'App bestätigen' }).click();
    await expect(page.getByText('Authenticator-App eingerichtet.')).toBeVisible();
    await expect(back).toHaveAttribute('href', '/studio/einstellungen');
    await expectNoBlockingFindings(page);
  });

  test('ignores a way back that leads elsewhere (F-77)', async ({ page }) => {
    await signUp(page, 'elsewhere');
    await page.goto('/konto/sicherheit?zurueck=%2F%2Fevil.example%2Fmein-bereich');
    await page.waitForURL(/\/konto\/sicherheit\?/);
    await page.getByRole('button', { name: 'Authenticator-App einrichten' }).click();
    const app = authenticatorApp(await page.locator('code').innerText());
    await page.getByLabel('Code aus der App').fill(app.codeAt(Date.now()));
    await page.getByRole('button', { name: 'App bestätigen' }).click();
    await expect(page.getByText(/^Eingerichtet am/)).toBeVisible();
    await expect(page.getByRole('link', { name: /^Zurück/ })).toHaveCount(0);
  });

  test('asks for the app code after a link', async ({ page }) => {
    const address = await signUp(page, 'app');

    await page.getByRole('button', { name: 'Authenticator-App einrichten' }).click();
    await expect(
      page.getByRole('img', { name: 'QR-Code für die Authenticator-App' }),
    ).toBeVisible();
    await expectNoBlockingFindings(page);
    const app = authenticatorApp(await page.locator('code').innerText());
    const setUpAt = Date.now();
    await page.getByLabel('Code aus der App').fill(app.codeAt(setUpAt));
    await page.getByRole('button', { name: 'App bestätigen' }).click();
    await expect(page.getByText('Authenticator-App eingerichtet.')).toBeVisible();
    await expect(page.getByText(/^Eingerichtet am/)).toBeVisible();

    await signOut(page);
    await requestLink(page, address);
    await page.goto(await signInLink(address, 2));
    await page.waitForURL(/\/anmelden\/bestaetigen(\?|$)/);
    await expect(page.getByRole('heading', { name: 'Bestätige, dass du es bist.' })).toBeVisible();
    await expectNoBlockingFindings(page);

    // The account page stays closed until the second factor is confirmed.
    await page.goto('/konto/sicherheit');
    await page.waitForURL(/\/anmelden\/bestaetigen(\?|$)/);

    const code = page.getByLabel('Code aus der Authenticator-App');
    await code.fill('000000');
    await page.getByRole('button', { name: 'Code bestätigen' }).click();
    await expect(page.getByText('Dieser Code stimmt nicht.')).toBeVisible();
    // A code is accepted once: the next time step's code is new and still valid.
    await code.fill(app.codeAt(setUpAt + 30_000));
    await page.getByRole('button', { name: 'Code bestätigen' }).click();
    await toSecurity(page);
  });

  test('signs in with a recovery code once both factors are lost (F-34)', async ({
    page,
    browser,
  }) => {
    const address = await signUp(page, 'codes');
    await page.getByRole('button', { name: 'Authenticator-App einrichten' }).click();
    const app = authenticatorApp(await page.locator('code').innerText());
    await page.getByLabel('Code aus der App').fill(app.codeAt(Date.now()));
    await page.getByRole('button', { name: 'App bestätigen' }).click();

    // The first factor brings ten codes, shown once.
    const list = page.getByRole('list', { name: 'Deine Wiederherstellungscodes' });
    await expect(list.getByRole('listitem')).toHaveCount(10);
    await expect(
      page.getByText('Noch 10 von 10 übrig. Jeder Code funktioniert einmal.'),
    ).toBeVisible();
    await expectNoBlockingFindings(page);
    const codes = await list.getByRole('listitem').allInnerTexts();
    await page.getByRole('button', { name: 'Ich habe sie gespeichert' }).click();
    await expect(list).toHaveCount(0);

    await signOut(page);
    await requestLink(page, address);
    await page.goto(await signInLink(address, 2));
    await page.waitForURL(/\/anmelden\/bestaetigen(\?|$)/);
    await page.getByRole('button', { name: 'Wiederherstellungscode verwenden' }).click();
    const field = page.getByLabel('Wiederherstellungscode');
    await expect(field).toBeFocused();
    await page.getByRole('button', { name: 'Mit Code bestätigen' }).click();
    await expect(page.getByText('Gib einen Wiederherstellungscode ein.')).toBeVisible();
    await field.fill('abcd-efgh-jkmn-pqrs');
    await page.getByRole('button', { name: 'Mit Code bestätigen' }).click();
    await expect(
      page.getByText('Dieser Code passt nicht oder wurde schon verwendet.'),
    ).toBeVisible();
    await expectNoBlockingFindings(page);
    // Typed in capitals and without dashes, it still works.
    await field.fill((codes[0] ?? '').replaceAll('-', '').toUpperCase());
    await page.getByRole('button', { name: 'Mit Code bestätigen' }).click();
    await toSecurity(page);
    await expect(
      page.getByText('Noch 9 von 10 übrig. Jeder Code funktioniert einmal.'),
    ).toBeVisible();

    // New codes replace the old ones, after a question.
    await page.getByRole('button', { name: 'Neue Codes erzeugen' }).click();
    const renew = page.getByRole('dialog', { name: 'Neue Codes erzeugen?' });
    await renew.getByRole('button', { name: 'Codes erzeugen' }).click();
    await expect(list.getByRole('listitem')).toHaveCount(10);
    await expect(list).not.toContainText(codes[1] ?? '');
    await expect(
      page.getByText('Noch 10 von 10 übrig. Jeder Code funktioniert einmal.'),
    ).toBeVisible();

    // Without codes, support resets the factor after checking who it is.
    const person = await newPerson(browser, 'codes-support', page.viewportSize());
    const admin = await makeStaff(person.page, person.email, 'admin');
    await admin.page.goto('/admin');
    await openAdminArea(admin.page, 'Support');
    await admin.page.getByRole('textbox', { name: 'Konto' }).fill(address);
    await admin.page.getByLabel('Grund der Einsicht').fill('Gerät verloren');
    await admin.page.getByRole('button', { name: 'Konto ansehen' }).click();
    await expect(admin.page.getByText('10 Codes übrig')).toBeVisible();
    await admin.page.getByRole('button', { name: 'Zweiten Faktor zurücksetzen' }).click();
    const reset = admin.page.getByRole('dialog', { name: 'Zweiten Faktor zurücksetzen' });
    await reset.getByRole('button', { name: 'Zurücksetzen' }).click();
    await expect(reset.getByText('Gib eine Begründung an.')).toBeVisible();
    await reset.getByLabel('Grund und Prüfung').fill('Ausweis im Videoanruf geprüft');
    await expectNoBlockingFindings(admin.page);
    await reset.getByRole('button', { name: 'Zurücksetzen' }).click();
    await expect(reset).toBeHidden();
    await expect(
      admin.page.getByRole('status').filter({
        hasText: 'Zweiter Faktor zurückgesetzt. Die Person ist überall abgemeldet.',
      }),
    ).toBeVisible();
    await expect(
      admin.page.getByRole('button', { name: 'Zweiten Faktor zurücksetzen' }),
    ).toHaveCount(0);
    await admin.page.context().close();

    // The person is signed out and gets in with a link alone.
    await page.reload();
    await page.waitForURL(SIGN_IN);
    await requestLink(page, address);
    await page.goto(await signInLink(address, 3));
    await toSecurity(page);
    await expect(
      page.getByText(
        'Noch keine. Du bekommst sie mit deinem ersten Passkey oder der Authenticator-App.',
      ),
    ).toBeVisible();
  });

  test('leads staff without a factor to set one up, then into the admin area', async ({ page }) => {
    const address = freshAddress('admin-ohne-faktor');
    await staffAccount(address, 'admin');
    await page.goto('/anmelden');
    await requestLink(page, address);
    await page.goto(await signInLink(address));
    // The API answers staff without a factor nowhere but here (F-07).
    await page.waitForURL(SECURITY);
    await expect(
      page.getByText(
        'Als Admin brauchst du einen zweiten Faktor. Richte jetzt einen Passkey oder eine Authenticator-App ein.',
      ),
    ).toBeVisible();
    await expect(sessions(page)).toHaveCount(0);
    await expectNoBlockingFindings(page);

    // Every other page behind the sign-in sends them back here.
    for (const path of ['/anmelden/weiter', '/konto/daten', '/admin']) {
      await page.goto(path);
      await page.waitForURL(SECURITY);
    }

    await page.getByRole('button', { name: 'Authenticator-App einrichten' }).click();
    const app = authenticatorApp(await page.locator('code').innerText());
    await page.getByLabel('Code aus der App').fill(app.codeAt(Date.now()));
    await page.getByRole('button', { name: 'App bestätigen' }).click();
    await expect(page.getByText('Authenticator-App eingerichtet.')).toBeVisible();
    // The session that set up the factor counts as confirmed: the devices show.
    await expect(sessions(page)).toHaveCount(1);

    await page.goto('/admin');
    await expect(page.getByRole('navigation', { name: 'Admin-Bereich' })).toBeVisible();
  });

  test('signs in with Google', async ({ page }) => {
    const address = freshAddress('google');
    await page.goto('/anmelden');
    await page.getByRole('link', { name: 'Weiter mit Google' }).click();

    // The local test provider in place of Google: sign in, then agree.
    await page.locator('input[name="login"]').fill(address);
    await page.locator('input[name="password"]').fill('test');
    await page.getByRole('button', { name: 'Sign-in' }).click();
    await page.getByRole('button', { name: 'Continue' }).click();

    await toSecurity(page);
    await expect(page.getByText(`Angemeldet als ${address}`)).toBeVisible();
    await expect(sessions(page)).toContainText('mit Google');
  });

  test('says so when the Google sign-in is cancelled', async ({ page }) => {
    await page.goto('/anmelden');
    await page.getByRole('link', { name: 'Weiter mit Google' }).click();
    await page.getByRole('link', { name: '[ Cancel ]' }).click();

    await page.waitForURL(/\/anmelden\?error=oauth_cancelled$/);
    await expect(page.getByText('Du hast die Anmeldung abgebrochen.')).toBeVisible();
    await expectNoBlockingFindings(page);
  });

  test('ends the session of another device', async ({ page, browser }) => {
    const address = await signUp(page, 'device');
    const other = await signInElsewhere(browser, address, 2);

    await page.reload();
    await expect(sessions(page)).toHaveCount(2);
    await sessions(page).filter({ hasNotText: 'Dieses Gerät' }).getByRole('button').click();
    await expect(page.getByText('Gerät abgemeldet.')).toBeVisible();
    await expect(sessions(page)).toHaveCount(1);

    await other.reload();
    await other.waitForURL(SIGN_IN);
  });

  test('signs out on every device', async ({ page, browser }) => {
    const address = await signUp(page, 'everywhere');
    const other = await signInElsewhere(browser, address, 2);

    await page.reload();
    await page.getByRole('button', { name: 'Auf allen Geräten abmelden' }).click();
    const dialog = page.getByRole('dialog', { name: 'Auf allen Geräten abmelden?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Überall abmelden' }).click();
    await page.waitForURL(SIGN_IN);

    await other.reload();
    await other.waitForURL(SIGN_IN);
  });
});
