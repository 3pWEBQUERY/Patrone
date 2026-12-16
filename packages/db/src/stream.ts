import {
  defaultStreamAlertSettings,
  isStreamAlertSeconds,
  shownTipMessage,
  testAlert,
  type StreamAlertKind,
  type StreamAlertSettings,
  type StreamAlertShown,
} from '@aera/domain';
import type { Prisma, PrismaClient } from './generated/prisma/client.js';
import type { Database } from './database.js';
import { isUniqueViolation, translateDbError } from './errors.js';
import type { TenantDb, TenantModels } from './tenant.js';

/**
 * Stream alerts (section 25; PRD C-11, F-74): the settings of a page's
 * alerts, the secret link of its browser source and the alerts themselves.
 *
 * - Whether a source may follow a page (its link, the page not locked) is
 *   decided by `@aera/access`, never here.
 * - The worker raises an alert once per booked payment (`raiseStreamAlert`)
 *   after asking the domain whether the payment raises one; a test of the
 *   studio raises one without a payment.
 * - An alert keeps no copy of what it shows: it reads the tier, the tip and
 *   its message from its payment when a source shows it, so a fan's words
 *   that are gone (account deleted, F-15) do not reach a stream.
 * - Everything about one creator goes through the creator's TenantDb;
 *   `createStreamAlerts` holds the one lookup that spans creators: the page
 *   behind a link.
 */

export class StreamAlertError extends Error {
  readonly code:
    /** The picture is not a ready picture of the page, or too large. */
    | 'image_invalid'
    /** The sound is not ready audio of the page, too large or too long. */
    | 'sound_invalid';

  constructor(code: StreamAlertError['code'], message: string) {
    super(message);
    this.name = 'StreamAlertError';
    this.code = code;
  }
}

// ── Settings ────────────────────────────────────────────────────────────

export interface StreamAlertSettingsView {
  readonly settings: StreamAlertSettings;
  /** False until the creator saved them: the template's start values. */
  readonly saved: boolean;
  /** When the browser source's link in use was made; null: no link yet. */
  readonly linkIssuedAt: Date | null;
}

const MEDIA = { status: true, deletedAt: true } as const;

const SETTINGS = {
  member: true,
  tip: true,
  purchase: true,
  minTip: true,
  minTipCurrency: true,
  seconds: true,
  showMessage: true,
  paper: true,
  ink: true,
  accent: true,
  position: true,
  imageMediaId: true,
  soundMediaId: true,
  volume: true,
  tokenIssuedAt: true,
  image: { select: MEDIA },
  sound: { select: MEDIA },
} as const;

type SettingsRow = Prisma.StreamAlertSettingsGetPayload<{ select: typeof SETTINGS }>;

/** A picture or sound in the trash, or not ready, plays no part. */
function usable(id: string | null, media: { status: string; deletedAt: Date | null } | null) {
  return id !== null && media !== null && media.status === 'ready' && media.deletedAt === null
    ? id
    : null;
}

function viewOf(row: SettingsRow): StreamAlertSettingsView {
  if (!isStreamAlertSeconds(row.seconds)) {
    throw new RangeError(`Stream alerts stored with ${row.seconds} seconds`);
  }
  return {
    settings: {
      member: row.member,
      tip: row.tip,
      purchase: row.purchase,
      minTip: row.minTip,
      minTipCurrency: row.minTipCurrency.trim(),
      seconds: row.seconds,
      showMessage: row.showMessage,
      paper: row.paper,
      ink: row.ink,
      accent: row.accent,
      position: row.position,
      imageMediaId: usable(row.imageMediaId, row.image),
      soundMediaId: usable(row.soundMediaId, row.sound),
      volume: row.volume,
    },
    saved: true,
    linkIssuedAt: row.tokenIssuedAt,
  };
}

/**
 * The settings of the page's alerts; the template's start values in the
 * main currency until the creator saves any.
 */
export async function streamAlertSettingsOf(
  tenant: Pick<TenantModels, 'streamAlertSettings'>,
  mainCurrency: string,
): Promise<StreamAlertSettingsView> {
  const row = await tenant.streamAlertSettings.findFirst({ select: SETTINGS });
  if (row !== null) return viewOf(row);
  return { settings: defaultStreamAlertSettings(mainCurrency), saved: false, linkIssuedAt: null };
}

/** The limits of a picture and a sound (configuration, F-74 points 5 and 6). */
export interface StreamAlertMediaLimits {
  readonly imageMaxBytes: number;
  readonly soundMaxBytes: number;
  readonly soundMaxSeconds: number;
}

function settingsData(settings: StreamAlertSettings) {
  return {
    member: settings.member,
    tip: settings.tip,
    purchase: settings.purchase,
    minTip: settings.minTip,
    minTipCurrency: settings.minTipCurrency,
    seconds: settings.seconds,
    showMessage: settings.showMessage,
    paper: settings.paper,
    ink: settings.ink,
    accent: settings.accent,
    position: settings.position,
    imageMediaId: settings.imageMediaId,
    soundMediaId: settings.soundMediaId,
    volume: settings.volume,
  };
}

/**
 * Checks a picture or sound that is newly chosen: ready media of the page,
 * of its purpose, within the limits. One already in use is not checked
 * again, so lower limits later do not lock the creator's other settings.
 */
async function checkMedia(
  tx: TenantModels,
  wanted: StreamAlertSettings,
  before: { imageMediaId: string | null; soundMediaId: string | null } | null,
  limits: StreamAlertMediaLimits,
): Promise<void> {
  if (wanted.imageMediaId !== null && wanted.imageMediaId !== before?.imageMediaId) {
    const image = await tx.media.findFirst({
      where: { id: wanted.imageMediaId },
      select: { purpose: true, status: true, byteSize: true },
    });
    if (
      image === null ||
      image.purpose !== 'image' ||
      image.status !== 'ready' ||
      image.byteSize > BigInt(limits.imageMaxBytes)
    ) {
      throw new StreamAlertError('image_invalid', 'The picture is not usable for stream alerts');
    }
  }
  if (wanted.soundMediaId !== null && wanted.soundMediaId !== before?.soundMediaId) {
    const sound = await tx.media.findFirst({
      where: { id: wanted.soundMediaId },
      select: { purpose: true, status: true, byteSize: true, durationMs: true },
    });
    if (
      sound === null ||
      sound.purpose !== 'audio' ||
      sound.status !== 'ready' ||
      sound.byteSize > BigInt(limits.soundMaxBytes) ||
      sound.durationMs === null ||
      sound.durationMs > limits.soundMaxSeconds * 1000
    ) {
      throw new StreamAlertError('sound_invalid', 'The sound is not usable for stream alerts');
    }
  }
}

/**
 * Saves the settings. The caller checked them with
 * `streamAlertSettingsProblems`; the database checks the ranges once more.
 * A picture or sound newly chosen is checked here, in the same transaction.
 */
export async function saveStreamAlertSettings(
  tenant: TenantDb,
  settings: StreamAlertSettings,
  limits: StreamAlertMediaLimits,
): Promise<StreamAlertSettingsView> {
  const { creatorId } = tenant;
  const data = settingsData(settings);
  try {
    return await tenant.transaction(async (tx) => {
      const before = await tx.streamAlertSettings.findFirst({
        select: { imageMediaId: true, soundMediaId: true },
      });
      await checkMedia(tx, settings, before, limits);
      await tx.streamAlertSettings.upsert({
        where: { creatorId },
        create: { creatorId, ...data },
        update: data,
      });
      return viewOf(await tx.streamAlertSettings.findFirstOrThrow({ select: SETTINGS }));
    });
  } catch (error) {
    if (error instanceof StreamAlertError) throw error;
    throw translateDbError(error);
  }
}

/**
 * Makes a new link for the browser source (F-74 point 1): the hash of the
 * token is stored, the token itself only shown once. The link in use before
 * ends at once; sources opened with it close at their next check. Saves the
 * start values with it when the creator saved no settings yet.
 */
export async function renewStreamAlertLink(
  tenant: TenantDb,
  input: { readonly tokenHash: Uint8Array; readonly at: Date; readonly mainCurrency: string },
): Promise<{ readonly issuedAt: Date }> {
  if (input.tokenHash.byteLength !== 32) throw new RangeError('A link token hash is 32 bytes');
  const { creatorId } = tenant;
  const link = { tokenHash: bytes(input.tokenHash), tokenIssuedAt: input.at };
  try {
    const row = await tenant.streamAlertSettings.upsert({
      where: { creatorId },
      create: {
        creatorId,
        ...settingsData(defaultStreamAlertSettings(input.mainCurrency)),
        ...link,
      },
      update: link,
      select: { tokenIssuedAt: true },
    });
    if (row.tokenIssuedAt === null) throw new Error('The link was not stored');
    return { issuedAt: row.tokenIssuedAt };
  } catch (error) {
    throw translateDbError(error);
  }
}

function bytes(value: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(value);
}

// ── Alerts ──────────────────────────────────────────────────────────────

export interface StreamAlertRow {
  readonly id: string;
  readonly kind: StreamAlertKind;
  readonly test: boolean;
  readonly paymentId: string | null;
  readonly createdAt: Date;
}

const ALERT = { id: true, kind: true, test: true, paymentId: true, createdAt: true } as const;

/**
 * Raises the alert of a booked payment, once: the same payment again
 * returns the alert it raised before (a provider event delivered twice).
 * The caller asked `raisesAlert` first; the database checks that the
 * payment is of the alert's kind.
 */
export async function raiseStreamAlert(
  tenant: Pick<TenantDb, 'creatorId' | 'streamAlert'>,
  input: { readonly kind: StreamAlertKind; readonly paymentId: string; readonly at: Date },
): Promise<{ readonly alert: StreamAlertRow; readonly created: boolean }> {
  try {
    const alert = await tenant.streamAlert.create({
      data: {
        creatorId: tenant.creatorId,
        kind: input.kind,
        paymentId: input.paymentId,
        createdAt: input.at,
      },
      select: ALERT,
    });
    return { alert, created: true };
  } catch (error) {
    if (isUniqueViolation(error, 'stream_alerts_payment_id_creator_id_key')) {
      const alert = await tenant.streamAlert.findFirstOrThrow({
        where: { paymentId: input.paymentId },
        select: ALERT,
      });
      return { alert, created: false };
    }
    throw translateDbError(error);
  }
}

/** A test of the studio (F-74 point 7): shown by the open sources, with no person. */
export async function raiseTestStreamAlert(
  tenant: Pick<TenantDb, 'creatorId' | 'streamAlert'>,
  input: { readonly kind: StreamAlertKind; readonly at: Date },
): Promise<StreamAlertRow> {
  try {
    return await tenant.streamAlert.create({
      data: { creatorId: tenant.creatorId, kind: input.kind, test: true, createdAt: input.at },
      select: ALERT,
    });
  } catch (error) {
    throw translateDbError(error);
  }
}

/** Where a source stands in the alerts of its page: the last one it got. */
export interface StreamAlertCursor {
  readonly createdAt: Date;
  readonly id: string;
}

export const STREAM_ALERTS_PAGE = 50;

/**
 * The alerts after a cursor, or since a moment (the replay of a source that
 * connects, F-74 point 4), oldest first: a source shows them one after the
 * other.
 */
export async function streamAlertsAfter(
  tenant: Pick<TenantModels, 'streamAlert'>,
  from: Date | StreamAlertCursor,
  limit = STREAM_ALERTS_PAGE,
): Promise<StreamAlertRow[]> {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('limit must be positive');
  const where: Prisma.StreamAlertWhereInput =
    from instanceof Date
      ? { createdAt: { gte: from } }
      : {
          OR: [
            { createdAt: { gt: from.createdAt } },
            { createdAt: from.createdAt, id: { gt: from.id } },
          ],
        };
  return tenant.streamAlert.findMany({
    where,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: limit,
    select: ALERT,
  });
}

/**
 * What the sources show of these alerts (F-74 point 3), in their order: the
 * tier of a membership (null when it is gone), the tip with its message as
 * the settings show it, a purchase. A test is shown as the template's with
 * the settings of now; a test of a trigger now off, and an alert whose
 * payment cannot be read, is left out. Of the fan only the display name
 * (F-46): no account, no address.
 */
export async function shownStreamAlerts(
  tenant: Pick<TenantModels, 'order' | 'subscriptionPayment'>,
  alerts: readonly StreamAlertRow[],
  settings: StreamAlertSettings,
  page: { readonly firstTier: string | null },
): Promise<{ readonly alert: StreamAlertRow; readonly shown: StreamAlertShown }[]> {
  const paymentsOf = (kind: StreamAlertKind) =>
    alerts.flatMap((alert) =>
      alert.kind === kind && alert.paymentId !== null ? [alert.paymentId] : [],
    );
  const tipIds = paymentsOf('tip');
  const memberIds = paymentsOf('member');
  const purchaseIds = paymentsOf('purchase');
  // Of the fan only the name they chose for comments (F-46).
  const NAME = { select: { displayName: true } } as const;
  const [tips, members, purchases] = await Promise.all([
    tipIds.length === 0
      ? []
      : tenant.order.findMany({
          where: { paymentId: { in: tipIds }, kind: 'tip' },
          select: {
            paymentId: true,
            amount: true,
            currency: true,
            tipMessage: true,
            buyer: NAME,
          },
        }),
    memberIds.length === 0
      ? []
      : tenant.subscriptionPayment.findMany({
          where: { paymentId: { in: memberIds } },
          select: {
            paymentId: true,
            tier: { select: { name: true, deletedAt: true } },
            user: NAME,
          },
        }),
    purchaseIds.length === 0
      ? []
      : tenant.order.findMany({
          where: { paymentId: { in: purchaseIds } },
          select: { paymentId: true, buyer: NAME },
        }),
  ]);
  const tipBy = new Map(tips.map((order) => [order.paymentId, order]));
  const memberBy = new Map(members.map((payment) => [payment.paymentId, payment]));
  const purchaseBy = new Map(purchases.map((order) => [order.paymentId, order]));

  return alerts.flatMap((alert) => {
    const shown = shownOf(alert);
    return shown === null ? [] : [{ alert, shown }];
  });

  function shownOf(alert: StreamAlertRow): StreamAlertShown | null {
    if (alert.test || alert.paymentId === null) return testAlert(alert.kind, settings, page);
    switch (alert.kind) {
      case 'member': {
        const payment = memberBy.get(alert.paymentId);
        if (payment === undefined) return null;
        return {
          kind: 'member',
          tier: payment.tier.deletedAt === null ? payment.tier.name : null,
          name: payment.user.displayName,
        };
      }
      case 'tip': {
        const order = tipBy.get(alert.paymentId);
        if (order === undefined) return null;
        return {
          kind: 'tip',
          name: order.buyer?.displayName ?? null,
          amount: order.amount,
          currency: order.currency.trim(),
          message: shownTipMessage(order.tipMessage, settings.showMessage),
        };
      }
      case 'purchase':
        return {
          kind: 'purchase',
          name: purchaseBy.get(alert.paymentId)?.buyer?.displayName ?? null,
        };
    }
  }
}

// ── Across creators ─────────────────────────────────────────────────────

/** The page a browser source follows, found by the hash of its token. */
export interface StreamAlertSource {
  readonly creatorId: string;
  /** When its link was made; a source opened with an older link has ended. */
  readonly issuedAt: Date;
}

export interface StreamAlerts {
  /** The page whose link in use has this token; null for any other token. */
  sourceByToken(tokenHash: Uint8Array): Promise<StreamAlertSource | null>;
}

export function createStreamAlerts(client: PrismaClient): StreamAlerts {
  return {
    async sourceByToken(tokenHash) {
      if (tokenHash.byteLength !== 32) return null;
      const row = await client.streamAlertSettings.findUnique({
        where: { tokenHash: bytes(tokenHash) },
        select: { creatorId: true, tokenIssuedAt: true },
      });
      if (row === null || row.tokenIssuedAt === null) return null;
      return { creatorId: row.creatorId, issuedAt: row.tokenIssuedAt };
    },
  };
}

export interface StreamAlertPurgeOptions {
  readonly now: Date;
  /** STREAM_ALERT_KEEP_HOURS */
  readonly keepHours: number;
  /** Rows per DELETE statement, so no statement holds locks for long. */
  readonly batchSize?: number;
}

/**
 * Removes the alerts older than STREAM_ALERT_KEEP_HOURS (F-74 point 4):
 * past the replay no source shows them, and the payments stay in the books.
 * One entry in the audit log per run.
 */
export async function purgeStreamAlerts(
  db: Database,
  options: StreamAlertPurgeOptions,
): Promise<number> {
  if (!Number.isSafeInteger(options.keepHours) || options.keepHours < 1) {
    throw new RangeError('keepHours must be a positive integer');
  }
  const batchSize = options.batchSize ?? 1000;
  if (!Number.isSafeInteger(batchSize) || batchSize < 1) {
    throw new RangeError('batchSize must be a positive integer');
  }
  const cutoff = new Date(options.now.getTime() - options.keepHours * 3_600_000);
  return db.withPlatformAccess(
    {
      actor: { kind: 'service', name: 'cron.stream-alerts' },
      action: 'stream_alerts.purge',
      target: { type: 'table', id: 'stream_alerts' },
      reason: `Alte Stream-Alerts löschen: entstanden vor ${cutoff.toISOString()}`,
      metadata: { cutoff: cutoff.toISOString(), keepHours: options.keepHours },
    },
    async (client) => {
      let deleted = 0;
      for (;;) {
        const count = await client.$executeRawUnsafe(
          `DELETE FROM stream_alerts WHERE ctid IN (
             SELECT ctid FROM stream_alerts WHERE created_at < $1 LIMIT $2
           )`,
          cutoff,
          batchSize,
        );
        deleted += count;
        if (count < batchSize) return deleted;
      }
    },
  );
}
