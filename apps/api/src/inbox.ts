import { z } from 'zod';
import type { AccessControl } from '@aera/access';
import type { ApiConfig } from '@aera/config';
import {
  InboxError,
  inboxSettingsOf,
  isUuid,
  saveInboxSettings,
  type InboxSettingsView,
  type MessageCursor,
  type MessageRow,
  type TenantDb,
} from '@aera/db';
import {
  INBOX_WRITERS_DEFAULT,
  MESSAGE_AUTHORS,
  messageTextProblem,
  normalizedMessageText,
  PAID_MESSAGE_STATES,
  type Viewer,
} from '@aera/domain';
import { ApiError } from './errors.js';
import { mainCurrencyOf } from './income.js';

/**
 * What the fan's and the team's routes of the inbox share (section 24,
 * F-73): how a message and its attachment are shown, the settings in force
 * and the text a fan or the team writes.
 *
 * - A message the moderation locked shows neither its text nor its
 *   attachment, to anyone (rule 4; F-73 point 11).
 * - An attachment shows its kind, size and prices; its file (`mediaId`)
 *   only where the one access check lets the viewer open it (D-3).
 */

const unprocessable = (code: string, message: string) => new ApiError(422, code, message);

/** Messages per page of a conversation. */
export const MESSAGES_PAGE = 50;
/** Conversations per page of a list. */
export const CONVERSATIONS_PAGE = 30;

const ATTACHMENT_PURPOSES = ['image', 'video', 'audio', 'file'] as const;

export const amountView = z.object({ currency: z.string(), amount: z.number().int() });

export const attachmentView = z.object({
  id: z.string(),
  purpose: z.enum(ATTACHMENT_PURPOSES),
  byteSize: z.number().int(),
  paid: z.boolean(),
  /** The prices of a paid attachment, by currency; they never change. */
  prices: z.array(amountView),
  /** The viewer may open it: the team, the fan of a free one, its buyer. */
  open: z.boolean(),
  /** For /v1/creators/:creatorId/media/:mediaId/…, only when open. */
  mediaId: z.string().nullable(),
});

export const messageView = z.object({
  id: z.string(),
  author: z.enum(MESSAGE_AUTHORS),
  /** Null once the sender's account is deleted, or while the moderation locks it. */
  body: z.string().nullable(),
  /** The account that wrote it is deleted (F-73 point 12). */
  senderDeleted: z.boolean(),
  locked: z.boolean(),
  createdAt: z.date(),
  /** A paid message (D-2): what was paid, its deadline and state. */
  paid: z
    .object({
      amount: z.number().int(),
      currency: z.string(),
      state: z.enum(PAID_MESSAGE_STATES),
      paidAt: z.date(),
      deadlineAt: z.date(),
      answeredAt: z.date().nullable(),
    })
    .nullable(),
  attachment: attachmentView.nullable(),
});

export type MessageView = z.infer<typeof messageView>;

/** Where the next (older) page of a conversation starts. */
export function encodeMessageCursor(cursor: MessageCursor): string {
  return Buffer.from(`${cursor.createdAt.toISOString()}|${cursor.id}`).toString('base64url');
}

export function decodeMessageCursor(value: string): MessageCursor {
  const [time, id, ...rest] = Buffer.from(value, 'base64url').toString('utf8').split('|');
  const createdAt = new Date(time ?? '');
  if (rest.length > 0 || id === undefined || !isUuid(id) || Number.isNaN(createdAt.getTime())) {
    throw new ApiError(400, 'cursor_invalid', 'The cursor is not valid');
  }
  return { createdAt, id };
}

/** Amount and currency of the orders of paid messages, by order. */
async function paidAmounts(
  tenant: TenantDb,
  rows: readonly MessageRow[],
): Promise<Map<string, { amount: number; currency: string }>> {
  const ids = rows.flatMap((row) => (row.paid === null ? [] : [row.paid.orderId]));
  if (ids.length === 0) return new Map();
  const orders = await tenant.order.findMany({
    where: { id: { in: ids } },
    select: { id: true, amount: true, currency: true },
  });
  return new Map(
    orders.map((order) => [order.id, { amount: order.amount, currency: order.currency.trim() }]),
  );
}

function byteCount(value: bigint): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) throw new RangeError('The size is out of range');
  return result;
}

/**
 * The messages as this viewer may see them, in the order given. Whether an
 * attachment opens is asked of the access check, once for all of them.
 */
export async function messageViews(
  access: AccessControl,
  viewer: Viewer,
  tenant: TenantDb,
  rows: readonly MessageRow[],
): Promise<MessageView[]> {
  const shown = rows.flatMap((row) =>
    row.attachment !== null && row.lockedAt === null ? [row.attachment.id] : [],
  );
  const [amounts, decisions] = await Promise.all([
    paidAmounts(tenant, rows),
    shown.length === 0
      ? Promise.resolve(new Map<string, { allowed: boolean }>())
      : access.canAccessMany(viewer, tenant.creatorId, 'attachment', shown),
  ]);
  return rows.map((row) => {
    const locked = row.lockedAt !== null;
    const amount = row.paid === null ? undefined : amounts.get(row.paid.orderId);
    const open = row.attachment !== null && decisions.get(row.attachment.id)?.allowed === true;
    return {
      id: row.id,
      author: row.author,
      body: locked ? null : row.body,
      senderDeleted: row.body === null && !locked,
      locked,
      createdAt: row.createdAt,
      paid:
        row.paid === null || amount === undefined
          ? null
          : {
              amount: amount.amount,
              currency: amount.currency,
              state: row.paid.state,
              paidAt: row.paid.paidAt,
              deadlineAt: row.paid.deadlineAt,
              answeredAt: row.paid.answeredAt,
            },
      attachment:
        row.attachment === null || locked
          ? null
          : {
              id: row.attachment.id,
              purpose: row.attachment.purpose,
              byteSize: byteCount(row.attachment.byteSize),
              paid: row.attachment.paid,
              prices: row.attachment.prices.map((price) => ({ ...price })),
              open,
              mediaId: open ? row.attachment.mediaId : null,
            },
    };
  });
}

/** The text of a message as it is kept, or 422. */
export function messageText(raw: string): string {
  const problem = messageTextProblem(raw);
  if (problem !== null) throw unprocessable(`text_${problem}`, 'The text is too short or too long');
  return normalizedMessageText(raw);
}

/**
 * The settings in force (F-73 points 1 and 3; F-11): those the creator
 * saved, else the start values of the configuration, unsaved: everyone
 * writes against payment, at the start price in the page's main currency,
 * with the start deadline.
 */
export async function inboxTermsOf(
  tenant: TenantDb,
  config: ApiConfig,
): Promise<{ readonly settings: InboxSettingsView; readonly saved: boolean }> {
  const saved = await inboxSettingsOf(tenant);
  if (saved !== null) return { settings: saved, saved: true };
  const currency = await mainCurrencyOf(tenant);
  return {
    saved: false,
    settings: {
      writers: INBOX_WRITERS_DEFAULT,
      deadlineHours: config.paidMessage.defaultDeadlineHours,
      prices: [
        { id: '', currency, amount: config.paidMessage.defaultPriceMinor, converted: false },
      ],
    },
  };
}

/**
 * The saved settings, saving the start values first where the creator has
 * not saved any yet: a paid message needs a price to point at. Two first
 * checkouts at the same moment save once; the other reads what was saved.
 */
export async function savedInboxSettings(
  tenant: TenantDb,
  config: ApiConfig,
  at: Date,
): Promise<InboxSettingsView> {
  const { settings, saved } = await inboxTermsOf(tenant, config);
  if (saved) return settings;
  try {
    return await saveInboxSettings(tenant, {
      writers: settings.writers,
      deadlineHours: settings.deadlineHours,
      prices: settings.prices.map((price) => ({
        currency: price.currency,
        interval: null,
        kind: 'fixed',
        amount: price.amount,
        suggestedAmount: null,
        converted: false,
      })),
      at,
    });
  } catch (error) {
    const now = await inboxSettingsOf(tenant);
    if (now !== null) return now;
    throw error;
  }
}

/** An InboxError as the API answers it. */
export function inboxFailure(error: unknown): unknown {
  if (!(error instanceof InboxError)) return error;
  switch (error.code) {
    case 'not_found':
      return new ApiError(404, 'not_found', 'Not found');
    case 'attachment_used':
      return new ApiError(
        409,
        'attachment_used',
        'This upload is attached to another message; upload the file again to send it',
      );
    case 'price_invalid':
      return unprocessable('price_invalid', 'The price is not valid');
  }
}
