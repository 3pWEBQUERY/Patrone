import { createPrismaClient } from '@aera/db';
import { expect, type Browser, type Page } from '@playwright/test';
import { openPage, setUpSecondFactor, signUp, type Creator } from './creator';
import { authenticatorApp } from './totp';

/**
 * Platform staff for the tests. The role comes from the command line
 * (`pnpm --filter @aera/cron staff`, tested in apps/cron); here it is set
 * in the database, as that command does, without ending the session.
 * Only for tests.
 */

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set (see .env)`);
  return value;
}

export interface Staff {
  readonly page: Page;
  readonly email: string;
  readonly userId: string;
  readonly csrfToken: string;
}

async function setRole(email: string, role: 'admin' | 'moderator'): Promise<void> {
  const db = createPrismaClient(env('DATABASE_URL'), { maxConnections: 1 });
  try {
    await db.user.update({ where: { email }, data: { platformRole: role } });
  } finally {
    await db.$disconnect();
  }
}

/**
 * An account that holds a platform role before its first sign-in, as the
 * command line leaves one that is made staff before signing in.
 */
export async function staffAccount(email: string, role: 'admin' | 'moderator'): Promise<void> {
  const db = createPrismaClient(env('DATABASE_URL'), { maxConnections: 1 });
  try {
    await db.user.create({ data: { email, platformRole: role } });
  } finally {
    await db.$disconnect();
  }
}

/** Signs a new person in, in its own browser context of the given size. */
export async function newPerson(
  browser: Browser,
  label: string,
  viewport: { width: number; height: number } | null,
  /** The browser's name; a context of its own says «HeadlessChrome», which counts as a program. */
  userAgent?: string,
): Promise<{ page: Page; email: string }> {
  const context = await browser.newContext({
    baseURL: WEB_ORIGIN,
    locale: 'de-CH',
    ...(viewport === null ? {} : { viewport }),
    ...(userAgent === undefined ? {} : { userAgent }),
  });
  const page = await context.newPage();
  const email = await signUp(page, label);
  return { page, email };
}

/**
 * Makes the signed-in person on `page` staff with a confirmed authenticator
 * app: a platform role needs a second factor (F-07).
 */
export async function makeStaff(
  page: Page,
  email: string,
  role: 'admin' | 'moderator',
): Promise<Staff> {
  await setRole(email, role);
  const session = (await (await page.request.get('/v1/auth/session')).json()) as {
    csrfToken: string;
    user: { id: string };
  };
  const headers = { 'x-csrf-token': session.csrfToken, origin: WEB_ORIGIN };
  const setup = await page.request.post('/v1/auth/totp', { headers });
  expect(setup.status()).toBe(200);
  const { secret } = (await setup.json()) as { secret: string };
  const confirm = await page.request.post('/v1/auth/totp/confirm', {
    headers,
    data: { code: authenticatorApp(secret).codeAt(Date.now()) },
  });
  expect(confirm.ok()).toBe(true);
  return { page, email, userId: session.user.id, csrfToken: session.csrfToken };
}

function headersOf(csrfToken: string) {
  return { 'x-csrf-token': csrfToken, origin: WEB_ORIGIN };
}

async function writePost(page: Page, creator: Creator, title: string): Promise<void> {
  const response = await page.request.post(`/v1/creators/${creator.creatorId}/posts`, {
    headers: headersOf(creator.csrfToken),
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
      status: 'published',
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

/** A live page with one public post: only live content can be reported. */
export async function livePage(page: Page, label: string, post: string): Promise<Creator> {
  // Without tips and a shop the page sells nothing, so it needs no payout.
  const creator = await openPage(page, label, { noOffer: true, areas: { off: ['tips', 'shop'] } });
  await setUpSecondFactor(page, creator);
  await writePost(page, creator, post);
  const publish = await page.request.post(`/v1/creators/${creator.creatorId}/page/publish`, {
    headers: headersOf(creator.csrfToken),
  });
  expect(publish.status()).toBe(200);
  return creator;
}

/**
 * Goes to an area of the admin, as the screen shows its navigation: the side
 * when wide, the dock when narrow, where «Systemmeldungen» reads «System».
 */
export async function openAdminArea(page: Page, name: string): Promise<void> {
  const narrow = (page.viewportSize()?.width ?? 1440) <= 900;
  const link = narrow && name === 'Systemmeldungen' ? 'System' : name;
  await page
    .getByRole('navigation', { name: 'Admin-Bereich' })
    .getByRole('link', { name: link, exact: true })
    .click();
  await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
}
