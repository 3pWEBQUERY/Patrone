import { expect, type Page } from '@playwright/test';
import { freshAddress, signInLink } from './mail';
import { authenticatorApp } from './totp';

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

/** Opens an account with a link and lands in step 1 of the onboarding. */
export async function signUp(page: Page, label: string): Promise<string> {
  const address = freshAddress(label);
  await page.goto('/start');
  await page.getByLabel('E-Mail').fill(address);
  await page.getByRole('button', { name: 'Link senden' }).click();
  await expect(page.getByText(`Wir haben dir einen Link an ${address} geschickt.`)).toBeVisible();
  await page.goto(await signInLink(address));
  await page.waitForURL(/\/start\/name$/);
  return address;
}

/** A page name no other test uses; its address follows from it. */
export function freshName(): string {
  return `Mara ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export interface Creator {
  readonly email: string;
  readonly name: string;
  readonly address: string;
  readonly creatorId: string;
  /** For further API calls in the same browser context. */
  readonly csrfToken: string;
}

export interface PageOptions {
  /** The page's name; its address gets a suffix no other test uses. */
  readonly name?: string;
  readonly accentColor?: string;
  readonly tier?: { readonly name: string; readonly amount: number };
  /** Creator types; music unless told otherwise. */
  readonly types?: readonly string[];
  /** Areas switched against the types' suggestion. */
  readonly areas?: { readonly on?: readonly string[]; readonly off?: readonly string[] };
  /** No first offer: the page sells nothing, so it needs no payout. */
  readonly noOffer?: boolean;
  /** Under 18: the consent step asks this person (F-09). */
  readonly guardian?: { readonly name: string; readonly email: string };
}

/**
 * Opens an account and goes through the onboarding with the API, as the
 * onboarding's own pages do (they are tested in onboarding.spec.ts): unless
 * told otherwise music, the suggested areas, cobalt and a tier at CHF 5.
 */
export async function openPage(
  page: Page,
  label: string,
  options: PageOptions = {},
): Promise<Creator> {
  const email = await signUp(page, label);
  const session = (await (await page.request.get('/v1/auth/session')).json()) as {
    csrfToken: string;
  };
  const headers = { 'x-csrf-token': session.csrfToken, origin: WEB_ORIGIN };
  const put = async (step: string, data: object) => {
    const response = await page.request.put(`/v1/onboarding/${step}`, { headers, data });
    expect(response.status(), `PUT /v1/onboarding/${step}`).toBe(200);
    return (await response.json()) as { creator: { id: string; address: string } };
  };
  const name = options.name ?? freshName();
  const address =
    options.name === undefined
      ? name.toLowerCase().replace(/\s+/g, '-')
      : `${name.toLowerCase().replace(/\s+/g, '-')}-${Math.random().toString(36).slice(2, 8)}`;
  const state = await put('name', {
    name,
    address,
    birthDate: {
      day: '07',
      month: '03',
      year: options.guardian === undefined ? '1990' : String(new Date().getFullYear() - 16),
    },
    measurementConsent: false,
    patreonMovePlanned: false,
  });
  if (options.guardian !== undefined) {
    await put('consent', {
      guardianName: options.guardian.name,
      guardianEmail: options.guardian.email,
      locale: 'de-CH',
    });
  }
  await put('types', { types: options.types ?? ['music'] });
  await put('areas', { on: options.areas?.on ?? [], off: options.areas?.off ?? [] });
  await put('look', {
    accentColor: options.accentColor ?? '#2c46b8',
    avatarId: null,
    coverId: null,
  });
  await put(
    'offer',
    options.noOffer
      ? { kind: 'none', continue: true }
      : { kind: 'tier', ...(options.tier ?? { name: 'Mitglied', amount: 500 }) },
  );
  return { email, name, address, creatorId: state.creator.id, csrfToken: session.csrfToken };
}

/** The page's own host, e.g. http://mara-x.aera.localhost:3000. */
export function pageOrigin(address: string): string {
  const url = new URL(WEB_ORIGIN);
  url.hostname = `${address}.${url.hostname}`;
  return url.origin;
}

/** Opens a page as in {@link openPage} and goes to «Mein Bereich». */
export async function openMyArea(
  page: Page,
  label: string,
  options: PageOptions = {},
): Promise<Creator> {
  const creator = await openPage(page, label, options);
  await page.goto('/mein-bereich');
  await expect(page.getByRole('textbox', { name: 'Name deiner Seite' })).toHaveText(creator.name);
  return creator;
}

/** Sets up an authenticator app for the signed-in account, as /konto/sicherheit does. */
export async function setUpSecondFactor(page: Page, creator: Creator): Promise<void> {
  const headers = { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN };
  const setup = await page.request.post('/v1/auth/totp', { headers });
  expect(setup.status()).toBe(200);
  const { secret } = (await setup.json()) as { secret: string };
  const confirm = await page.request.post('/v1/auth/totp/confirm', {
    headers,
    data: { code: authenticatorApp(secret).codeAt(Date.now()) },
  });
  expect(confirm.ok()).toBe(true);
}

/** The studio's «Start» greets by the time of day (images of 16.12.2026, F-87). */
export const STUDIO_START = /^Guten (Morgen|Tag|Abend), /;
