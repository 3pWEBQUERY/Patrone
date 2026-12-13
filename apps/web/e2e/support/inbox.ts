import { createPrismaClient } from '@aera/db';
import { expect, type Page } from '@playwright/test';
import { openPage, pageOrigin, setUpSecondFactor, type Creator } from './creator';
import { setUpPayout } from './shop';

/**
 * The inbox for the tests (BAUPLAN section 24): a live page with the inbox
 * on and the payout set up at the Stripe stand-in. A fan pays for a message
 * through the API and the stand-in's test route, as the dialog «Nachricht
 * schreiben» does with the embedded checkout; the webhook's worker books it.
 * Only for tests.
 */

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const STRIPE = 'http://127.0.0.1:4466';

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set (see .env)`);
  return value;
}

const headersOf = (csrfToken: string) => ({ 'x-csrf-token': csrfToken, origin: WEB_ORIGIN });

/** The signed-in person on `page`, for further API calls in that browser context. */
export interface Person {
  readonly page: Page;
  readonly userId: string;
  readonly csrfToken: string;
}

export async function personOn(page: Page): Promise<Person> {
  const session = (await (await page.request.get('/v1/auth/session')).json()) as {
    csrfToken: string;
    user: { id: string };
  };
  return { page, userId: session.user.id, csrfToken: session.csrfToken };
}

export interface InboxScene {
  readonly creator: Creator;
  /** The paid tier «Fan», CHF 5 a month: its members may write for free if the page says so. */
  readonly tierId: string;
}

/**
 * A live page with the inbox on: music without shop and tips, the tier
 * «Fan», one public post, the payout set up. The creator stays signed in on
 * `page`.
 */
export async function inboxScene(page: Page, label: string): Promise<InboxScene> {
  const creator = await openPage(page, label, {
    noOffer: true,
    areas: { on: ['inbox'], off: ['tips', 'shop'] },
  });
  await setUpSecondFactor(page, creator);
  await setUpPayout(page, creator);
  const tier = await page.request.post(`/v1/creators/${creator.creatorId}/tiers`, {
    headers: headersOf(creator.csrfToken),
    data: {
      kind: 'paid',
      name: 'Fan',
      benefits: ['Alle Beiträge für Mitglieder'],
      seatLimit: null,
      prices: [{ currency: 'CHF', interval: 'month', amount: 500, converted: false }],
    },
  });
  expect(tier.status(), 'POST tier').toBe(201);
  const tierId = ((await tier.json()) as { id: string }).id;
  const written = await page.request.post(`/v1/creators/${creator.creatorId}/posts`, {
    headers: headersOf(creator.csrfToken),
    data: {
      kind: 'text',
      title: 'Neue Lieder im Frühling',
      body: { free: 'Wir nehmen ab März auf.', locked: '' },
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
  expect(written.status(), 'POST post').toBe(201);
  const publish = await page.request.post(`/v1/creators/${creator.creatorId}/page/publish`, {
    headers: headersOf(creator.csrfToken),
  });
  expect(publish.status(), 'publish').toBe(200);
  return { creator, tierId };
}

export type InboxWriters = 'paid_all' | 'members_free' | 'members_only';

/** Who may write, as the card «Einstellungen» saves it; price and deadline stay. */
export async function setWriters(page: Page, creator: Creator, writers: InboxWriters) {
  const path = `/v1/creators/${creator.creatorId}/inbox/settings`;
  const current = (await (await page.request.get(path)).json()) as {
    deadlineHours: number;
    prices: { currency: string; amount: number; converted: boolean }[];
  };
  const saved = await page.request.put(path, {
    headers: headersOf(creator.csrfToken),
    data: {
      writers,
      deadlineHours: current.deadlineHours,
      prices: current.prices.map((price) => ({ ...price, suggestedAmount: null })),
    },
  });
  expect(saved.status(), 'PUT inbox/settings').toBe(200);
}

interface FanMessage {
  readonly id: string;
  readonly author: 'fan' | 'creator';
  readonly body: string | null;
  readonly paid: { readonly state: string } | null;
}

async function conversationOf(fan: Person, creatorId: string): Promise<FanMessage[]> {
  const response = await fan.page.request.get(`/v1/creators/${creatorId}/inbox/conversation`);
  if (response.status() === 404) return [];
  expect(response.status(), 'GET inbox/conversation').toBe(200);
  return ((await response.json()) as { messages: FanMessage[] }).messages;
}

/**
 * The fan pays for a message with a card at the stand-in and waits until the
 * worker has put it in the conversation. Returns the message's id.
 */
export async function payForMessage(fan: Person, creator: Creator, text: string): Promise<string> {
  const opened = await fan.page.request.post(`/v1/creators/${creator.creatorId}/checkout`, {
    headers: headersOf(fan.csrfToken),
    data: {
      kind: 'message',
      text,
      currency: 'CHF',
      locale: 'de-CH',
      returnUrl: `${pageOrigin(creator.address)}/`,
    },
  });
  expect(opened.status(), `checkout of a message: ${await opened.text()}`).toBe(201);
  const { clientSecret } = (await opened.json()) as { clientSecret: string };
  const paid = await fetch(`${STRIPE}/e2e/checkout/pay`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clientSecret, method: 'card' }),
  });
  expect(paid.status, 'pay at the stand-in').toBe(200);
  let id: string | null = null;
  await expect
    .poll(
      async () => {
        const found = (await conversationOf(fan, creator.creatorId)).find(
          (message) => message.body === text && message.paid !== null,
        );
        id = found?.id ?? null;
        return id !== null;
      },
      { message: `paid message «${text}» in the conversation`, timeout: 20_000 },
    )
    .toBe(true);
  if (id === null) throw new Error('no paid message');
  return id;
}

/** A free message of a fan who may write for free (a member, unless the page says otherwise). */
export async function writeFree(fan: Person, creator: Creator, text: string): Promise<string> {
  const written = await fan.page.request.post(`/v1/creators/${creator.creatorId}/inbox/messages`, {
    headers: headersOf(fan.csrfToken),
    data: { text },
  });
  expect(written.status(), `free message: ${await written.text()}`).toBe(201);
  return ((await written.json()) as { id: string }).id;
}

/** The team's conversation with the fan, found by the fan's account. */
export async function conversationIdOf(creator: Creator, fanId: string): Promise<string> {
  const db = createPrismaClient(env('DATABASE_URL'), { maxConnections: 1 });
  try {
    const row = await db.conversation.findFirstOrThrow({
      where: { creatorId: creator.creatorId, fanId },
      select: { id: true },
    });
    return row.id;
  } finally {
    await db.$disconnect();
  }
}

/** The team answers in the conversation, as the studio's form does. */
export async function answer(
  page: Page,
  creator: Creator,
  conversationId: string,
  text: string,
): Promise<void> {
  const sent = await page.request.post(
    `/v1/creators/${creator.creatorId}/inbox/conversations/${conversationId}/messages`,
    { headers: headersOf(creator.csrfToken), data: { text, attachment: null } },
  );
  expect(sent.status(), `answer: ${await sent.text()}`).toBe(201);
}
