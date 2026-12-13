import { createPrismaClient } from '@aera/db';
import { expect, type Page } from '@playwright/test';
import type { Creator } from './creator';
import type { SoldPostScene } from './reversals';

/**
 * The income in the browser tests (BAUPLAN section 23, criteria 8 and 14):
 * what Aera booked, read straight from the database, to compare the
 * studio's figures and the exports with. Only for tests.
 */

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set (see .env)`);
  return value;
}

const database = () => createPrismaClient(env('DATABASE_URL'), { maxConnections: 1 });

/**
 * Puts a post sold on its own for CHF 3 on a live page, so that one page
 * takes purchases and memberships alike.
 */
export async function sellPost(page: Page, creator: Creator): Promise<SoldPostScene['post']> {
  const post = {
    title: 'Die Demo zum neuen Album',
    free: 'Wie der erste Song entstanden ist.',
    locked: 'Erst kam die Bassline, dann drei Nächte lang nichts.',
  };
  const written = await page.request.post(`/v1/creators/${creator.creatorId}/posts`, {
    headers: { 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN },
    data: {
      kind: 'text',
      title: post.title,
      body: { free: post.free, locked: post.locked },
      media: [],
      pollOptions: [],
      linkUrl: null,
      access: { audience: 'purchase', tierIds: [], single: false, later: null },
      priceKind: 'fixed',
      prices: [{ currency: 'CHF', amount: 300, suggestedAmount: null, converted: false }],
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
  return { id: ((await written.json()) as { id: string }).id, ...post };
}

/** The kinds of booking the income lists; transfers and payouts are not income. */
const INCOME_KINDS = ['payment', 'refund', 'dispute', 'reversal'] as const;

/** One income booking as the ledger holds it: the sums of its lines by account. */
export interface LedgerBooking {
  readonly id: string;
  readonly kind: (typeof INCOME_KINDS)[number];
  readonly bookedAt: Date;
  readonly currency: string;
  /** The lines of the booking add up to this; zero for every booking. */
  readonly balance: bigint;
  /** What the fan paid or got back: the processor's balance. */
  readonly gross: bigint;
  /** Credits to the platform's and the creator's accounts, as positive figures. */
  readonly tax: bigint;
  readonly paymentFee: bigint;
  readonly platformFee: bigint;
  readonly net: bigint;
}

/** The creator's income bookings, the oldest first, each summed by account. */
export async function ledgerBookingsOf(creatorId: string): Promise<LedgerBooking[]> {
  const db = database();
  try {
    const bookings = await db.ledgerTransaction.findMany({
      where: { creatorId, kind: { in: [...INCOME_KINDS] } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        kind: true,
        createdAt: true,
        entries: { select: { account: true, amount: true, currency: true } },
      },
    });
    return bookings.map((booking) => {
      const sum = (account: string) =>
        booking.entries
          .filter((entry) => entry.account === account)
          .reduce((total, entry) => total + entry.amount, 0n);
      const currencies = new Set(booking.entries.map((entry) => entry.currency));
      const [currency] = currencies;
      if (currency === undefined || currencies.size !== 1) {
        throw new Error(`booking ${booking.id} has ${currencies.size} currencies`);
      }
      return {
        id: booking.id,
        kind: booking.kind as LedgerBooking['kind'],
        bookedAt: booking.createdAt,
        currency,
        balance: booking.entries.reduce((total, entry) => total + entry.amount, 0n),
        gross: sum('processor_balance'),
        tax: -sum('tax_payable'),
        paymentFee: -sum('payment_fee'),
        platformFee: -sum('platform_fee'),
        net: -sum('creator_payable'),
      };
    });
  } finally {
    await db.$disconnect();
  }
}

/** The calendar day of an instant in Zurich, as `YYYY-MM-DD`. */
export function zurichDay(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Zurich',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

/** Rappen as the studio writes them, e.g. «CHF 3.00» or «− CHF 1.00», with a plain space. */
export function chfPlain(minor: bigint): string {
  const abs = minor < 0n ? -minor : minor;
  const text = `CHF ${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
  return minor < 0n ? `− ${text}` : text;
}

/** {@link chfPlain} as a whole text, with any space between currency and amount. */
export function chfText(minor: bigint): RegExp {
  return new RegExp(`^${chfPlain(minor).replace('CHF ', 'CHF\\s').replace('.', '\\.')}$`);
}

/** Rappen as the CSV writes them, e.g. `3.00` or `-1.00`. */
export function csvAmount(minor: bigint): string {
  const abs = minor < 0n ? -minor : minor;
  return `${minor < 0n ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

/**
 * Reads a CSV as Aera writes it: a byte order mark, `;` between cells,
 * CRLF between rows, quotes around cells that need them.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const body = text.startsWith('﻿') ? text.slice(1) : text;
  for (let at = 0; at < body.length; at += 1) {
    const char = body[at];
    if (quoted) {
      if (char === '"' && body[at + 1] === '"') {
        cell += '"';
        at += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ';') {
      row.push(cell);
      cell = '';
    } else if (char === '\r' && body[at + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      at += 1;
    } else cell += char;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** What the content export must hold: the page's posts and tiers. */
export async function contentOf(creatorId: string): Promise<{ posts: string[]; tiers: string[] }> {
  const db = database();
  try {
    const posts = await db.post.findMany({
      where: { creatorId, deletedAt: null },
      select: { id: true },
    });
    const tiers = await db.tier.findMany({
      where: { creatorId, deletedAt: null },
      select: { id: true },
    });
    return {
      posts: posts.map((post) => post.id).sort(),
      tiers: tiers.map((tier) => tier.id).sort(),
    };
  } finally {
    await db.$disconnect();
  }
}

/** The page's memberships with the member's address and the tier's name. */
export async function membershipsOf(
  creatorId: string,
): Promise<{ email: string | null; tier: string; status: string }[]> {
  const db = database();
  try {
    const rows = await db.subscription.findMany({
      where: { creatorId },
      select: { status: true, tier: { select: { name: true } }, user: { select: { email: true } } },
    });
    return rows.map((row) => ({
      email: row.user?.email ?? null,
      tier: row.tier.name,
      status: row.status,
    }));
  } finally {
    await db.$disconnect();
  }
}
