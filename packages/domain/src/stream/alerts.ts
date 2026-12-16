import { currency, isCurrencyCode, minorUnits } from '../money/currency';
import { contrastRatio, normalizeColor } from '../creator/look';
import { RATE_BASE_CURRENCY, RATE_SCALE, type ExchangeRates } from '../offers/prices';

/**
 * Rules of the stream alerts (section 25; PRD SW-1; F-74).
 *
 * A creator opens a browser source in OBS or Streamlabs; a paid tip, a new
 * member or a single purchase on the page shows there for a few seconds,
 * with the creator's colours, picture and sound. The template's studio area
 * «Live» holds the switches, the minimum tip and the duration; the link,
 * design and sound follow F-74.
 *
 * No alert names a fan until display names exist (F-46): an e-mail address
 * must never reach a stream.
 */

// ── Triggers (template: «Neues Mitglied», «Trinkgeld», «Einzelkauf») ───

export const STREAM_ALERT_KINDS = ['member', 'tip', 'purchase'] as const;
export type StreamAlertKind = (typeof STREAM_ALERT_KINDS)[number];

export function isStreamAlertKind(value: string): value is StreamAlertKind {
  return (STREAM_ALERT_KINDS as readonly string[]).includes(value);
}

/** What a single purchase bought; paid messages and attachments raise no alert (F-74, point 2). */
export const STREAM_PURCHASE_ITEMS = ['post', 'product'] as const;
export type StreamPurchaseItem = (typeof STREAM_PURCHASE_ITEMS)[number];

// ── Duration (template: 4, 6, 8 or 10 seconds, 6 to begin with) ──────

export const STREAM_ALERT_SECONDS = [4, 6, 8, 10] as const;
export type StreamAlertSeconds = (typeof STREAM_ALERT_SECONDS)[number];

export function isStreamAlertSeconds(value: number): value is StreamAlertSeconds {
  return (STREAM_ALERT_SECONDS as readonly number[]).includes(value);
}

// ── Minimum tip (template: 1 to 500 francs, 3 to begin with) ─────────

/** In whole units of the page's main currency, as the limits of prices. */
export const MIN_TIP_MIN_MAJOR = 1;
export const MIN_TIP_MAX_MAJOR = 500;
export const MIN_TIP_DEFAULT_MAJOR = 3;
/** The template's test tip is at least this much (`Math.max(minTip, 5)`). */
export const TEST_TIP_MAJOR = 5;

function unitOf(code: string): number {
  return 10 ** minorUnits(currency(code));
}

/** The range of the minimum tip in minor units of the main currency. */
export function minTipLimits(code: string): { readonly min: number; readonly max: number } {
  const unit = unitOf(code);
  return { min: MIN_TIP_MIN_MAJOR * unit, max: MIN_TIP_MAX_MAJOR * unit };
}

/** A whole number within the limits, and a whole number of units: «Gib einen Betrag von 1 bis 500 Franken ein.» */
export function isMinTip(amount: number, code: string): boolean {
  const { min, max } = minTipLimits(code);
  return Number.isInteger(amount) && amount >= min && amount <= max;
}

/**
 * Whether a tip reaches the minimum. A tip in another currency is compared
 * at the reference rates of the day, exactly, without rounding. Without a
 * rate for either currency the tip counts as reaching it: a fault on our
 * side must not swallow a fan's tip on stream (F-74, point 2).
 */
export function reachesMinTip(
  tip: { readonly amount: number; readonly currency: string },
  minimum: { readonly amount: number; readonly currency: string },
  rates: ExchangeRates | null,
): boolean {
  if (tip.currency === minimum.currency) return tip.amount >= minimum.amount;
  if (rates === null || !isCurrencyCode(tip.currency) || !isCurrencyCode(minimum.currency)) {
    return true;
  }
  const tipRate = rateOf(rates, tip.currency);
  const minRate = rateOf(rates, minimum.currency);
  if (tipRate === null || minRate === null) return true;
  // tip / tipRate ≥ minimum / minRate, both in whole units of their currency.
  const tipDigits = minorUnits(tip.currency);
  const minDigits = minorUnits(minimum.currency);
  const left = BigInt(tip.amount) * minRate * 10n ** BigInt(minDigits);
  const right = BigInt(minimum.amount) * tipRate * 10n ** BigInt(tipDigits);
  return left >= right;
}

function rateOf(rates: ExchangeRates, code: string): bigint | null {
  if (code === RATE_BASE_CURRENCY) return RATE_SCALE;
  return rates.perEuro.get(code) ?? null;
}

// ── Design and sound (F-74, points 5 and 6) ───────────────────────────

export const STREAM_ALERT_POSITIONS = ['top', 'middle', 'bottom'] as const;
export type StreamAlertPosition = (typeof STREAM_ALERT_POSITIONS)[number];

export function isStreamAlertPosition(value: string): value is StreamAlertPosition {
  return (STREAM_ALERT_POSITIONS as readonly string[]).includes(value);
}

/** The template's alert: paper behind ink (`.alert-pop`). */
export const STREAM_ALERT_PAPER = '#fbf7ef';
export const STREAM_ALERT_INK = '#242333';
/** Text on the alert reads at least this well against its surface (WCAG AA). */
export const STREAM_ALERT_MIN_CONTRAST = 4.5;

export const STREAM_ALERT_VOLUME_MAX = 100;

// ── Settings ──────────────────────────────────────────────────────────

export interface StreamAlertSettings {
  readonly member: boolean;
  readonly tip: boolean;
  readonly purchase: boolean;
  /** Minor units of `minTipCurrency`, the page's main currency when it was set. */
  readonly minTip: number;
  readonly minTipCurrency: string;
  readonly seconds: StreamAlertSeconds;
  /** Whether a tip's message shows (F-58; F-74, point 3). */
  readonly showMessage: boolean;
  /** `#rrggbb` */
  readonly paper: string;
  readonly ink: string;
  /** Null: the page's own colour, as the template's `--accent`. */
  readonly accent: string | null;
  readonly position: StreamAlertPosition;
  /** A picture in place of the four bars; null for the bars. */
  readonly imageMediaId: string | null;
  /** A sound for every alert; null for silence (Aera brings none). */
  readonly soundMediaId: string | null;
  /** 0 to 100 percent. */
  readonly volume: number;
}

/** The template's start: member and tip on, purchase off, 3 francs, 6 seconds. */
export function defaultStreamAlertSettings(mainCurrency: string): StreamAlertSettings {
  return {
    member: true,
    tip: true,
    purchase: false,
    minTip: MIN_TIP_DEFAULT_MAJOR * unitOf(mainCurrency),
    minTipCurrency: mainCurrency,
    seconds: 6,
    showMessage: true,
    paper: STREAM_ALERT_PAPER,
    ink: STREAM_ALERT_INK,
    accent: null,
    position: 'middle',
    imageMediaId: null,
    soundMediaId: null,
    volume: STREAM_ALERT_VOLUME_MAX,
  };
}

export type StreamAlertSettingsProblem =
  'min_tip' | 'seconds' | 'color' | 'contrast' | 'position' | 'volume';

/**
 * Everything wrong with settings a creator sent, in a fixed order; empty
 * when they hold. The minimum is set in the page's main currency.
 */
export function streamAlertSettingsProblems(
  settings: StreamAlertSettings,
  mainCurrency: string,
): StreamAlertSettingsProblem[] {
  const problems: StreamAlertSettingsProblem[] = [];
  if (settings.minTipCurrency !== mainCurrency || !isMinTip(settings.minTip, mainCurrency)) {
    problems.push('min_tip');
  }
  if (!isStreamAlertSeconds(settings.seconds)) problems.push('seconds');
  const paper = normalizeColor(settings.paper);
  const ink = normalizeColor(settings.ink);
  const accentOk = settings.accent === null || normalizeColor(settings.accent) !== null;
  if (paper === null || ink === null || !accentOk) {
    problems.push('color');
  } else if (contrastRatio(paper, ink) < STREAM_ALERT_MIN_CONTRAST) {
    problems.push('contrast');
  }
  if (!isStreamAlertPosition(settings.position)) problems.push('position');
  if (
    !Number.isInteger(settings.volume) ||
    settings.volume < 0 ||
    settings.volume > STREAM_ALERT_VOLUME_MAX
  ) {
    problems.push('volume');
  }
  return problems;
}

/** Whether any trigger is on; the template's test needs one. */
export function anyTriggerOn(settings: Pick<StreamAlertSettings, StreamAlertKind>): boolean {
  return STREAM_ALERT_KINDS.some((kind) => settings[kind]);
}

// ── What raises an alert (F-74, point 2) ──────────────────────────────

/**
 * A booked payment as far as an alert cares:
 * - `member`: the first payment of a membership, not its renewals;
 * - `tip`: a paid tip;
 * - `purchase`: a paid post or product.
 */
export type StreamAlertSource =
  | { readonly kind: 'member' }
  | { readonly kind: 'tip'; readonly amount: number; readonly currency: string }
  | { readonly kind: 'purchase'; readonly item: StreamPurchaseItem };

/** Whether the payment raises an alert under the creator's settings. */
export function raisesAlert(
  settings: StreamAlertSettings,
  source: StreamAlertSource,
  rates: ExchangeRates | null,
): boolean {
  switch (source.kind) {
    case 'member':
      return settings.member;
    case 'purchase':
      return settings.purchase;
    case 'tip':
      return (
        settings.tip &&
        reachesMinTip(source, { amount: settings.minTip, currency: settings.minTipCurrency }, rates)
      );
  }
}

/**
 * A membership's first payment: the one that set its start, as the e-mail
 * about joining counts it (F-64). Renewals and changes of tier come later.
 */
export function isFirstMembershipPayment(payment: {
  readonly paidAt: Date;
  readonly startedAt: Date | null;
}): boolean {
  return payment.startedAt?.getTime() === payment.paidAt.getTime();
}

// ── What an alert shows (F-74, point 3) ───────────────────────────────

/**
 * The facts a browser source gets for one alert; the page words them. Of the
 * fan only the display name they chose (F-46), never an account or an
 * address.
 */
export type StreamAlertShown = (
  | {
      readonly kind: 'member';
      /** The tier's name; null when the tier is gone (template: «Neue Mitgliedschaft»). */
      readonly tier: string | null;
    }
  | {
      readonly kind: 'tip';
      readonly amount: number;
      readonly currency: string;
      /** The fan's message, as text; null when there is none or it is not shown. */
      readonly message: string | null;
    }
  | { readonly kind: 'purchase' }
) & {
  /**
   * The display name of the fan who paid (F-46, F-74 point 3); null without
   * one, for a guest, a deleted account and a test.
   */
  readonly name: string | null;
};

/** The message as the source shows it: only when the creator shows messages, and only text. */
export function shownTipMessage(message: string | null, showMessage: boolean): string | null {
  if (!showMessage || message === null) return null;
  const text = message.trim();
  return text.length === 0 ? null : text;
}

/**
 * The test alert of a trigger, as the template's: the first tier, a tip of
 * at least five units with «Danke für den Stream!» (worded by the page), a
 * purchase. Null when the trigger is off: the template tests only what is
 * on.
 */
export function testAlert(
  kind: StreamAlertKind,
  settings: StreamAlertSettings,
  page: { readonly firstTier: string | null },
): StreamAlertShown | null {
  if (!settings[kind]) return null;
  switch (kind) {
    case 'member':
      return { kind, tier: page.firstTier, name: null };
    case 'purchase':
      return { kind, name: null };
    case 'tip':
      return {
        kind,
        name: null,
        amount: Math.max(settings.minTip, TEST_TIP_MAJOR * unitOf(settings.minTipCurrency)),
        currency: settings.minTipCurrency,
        // A test carries no fan's words; the source shows the template's
        // «Danke für den Stream!» in its language when messages are shown.
        message: null,
      };
  }
}

// ── Replay (F-74, point 4) ────────────────────────────────────────────

/** Alerts a source that connects anew still gets: those of the last `replaySeconds`. */
export function replaySince(now: Date, replaySeconds: number): Date {
  if (!Number.isInteger(replaySeconds) || replaySeconds < 0) {
    throw new RangeError('The replay is a whole number of seconds, at least zero');
  }
  return new Date(now.getTime() - replaySeconds * 1000);
}
