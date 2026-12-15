import type { PayoutInterval, TRANSFER_WAIT_REASONS } from '@aera/domain';

export type TransferWait = (typeof TRANSFER_WAIT_REASONS)[number];

/**
 * Payouts as the web shows them (apps/api/src/payouts.ts; PRD ON-10, ST-5,
 * F-09): the view the API answers with, which step the creator is at, and
 * the way back from the payment provider. The rules are the server's; here
 * they are only shown.
 */

export type PayoutAccountStateView =
  'incomplete' | 'verifying' | 'active' | 'restricted' | 'rejected';

export interface PayoutAccountView {
  readonly holder: 'creator' | 'guardian';
  readonly country: string;
  readonly state: PayoutAccountStateView;
  /** Transfers arrive, but the provider holds them back from the bank. */
  readonly payoutsPaused: boolean;
  /** The provider waits for the holder to give or correct something. */
  readonly actionNeeded: boolean;
  readonly deadline: string | null;
  readonly reasons: readonly string[];
  readonly syncedAt: string | null;
  /** The provider rejected it and an admin allowed a new account (F-53, point 4). */
  readonly newAccountAllowed: boolean;
}

export type PayoutStatus = 'pending' | 'in_transit' | 'paid' | 'failed' | 'canceled';

export interface PayoutView {
  readonly id: string;
  /** Minor units; negative when the provider took money from the bank. */
  readonly amount: number;
  readonly currency: string;
  readonly status: PayoutStatus;
  readonly arrivalAt: string;
  readonly failureCode: string | null;
}

/** GET /v1/creators/:id/payouts and the answers of …/sync and …/interval. */
export interface PayoutsView {
  /** The payment provider is configured on this platform. */
  readonly available: boolean;
  /** Who holds a new account: under 18 the guardian (F-09). */
  readonly holder: 'creator' | 'guardian';
  readonly blocked: 'consent_missing' | null;
  readonly countries: readonly string[];
  readonly account: PayoutAccountView | null;
  /**
   * Under 18 with a given consent: the person the account is in the name
   * of, and the link last sent to them while it works (F-53, point 1).
   */
  readonly guardian: {
    readonly name: string;
    readonly email: string;
    readonly link: { readonly sentAt: string; readonly expiresAt: string } | null;
  } | null;
  /** At 18 with the guardian's account: the creator opens one of their own. */
  readonly ownAccountDue: boolean;
  readonly candidate: PayoutAccountView | null;
  /** Transfers arrive: the checklist's «Auszahlung einrichten» is done. */
  readonly ready: boolean;
  readonly interval: PayoutInterval;
  readonly appliedInterval: PayoutInterval | null;
  /** YYYY-MM-DD in the platform's time zone, once transfers arrive. */
  readonly nextPayoutOn: string | null;
  /**
   * Whether and why Aera's transfers to the account wait (section 27; F-75,
   * points 1 to 3). What is on the account already, the provider pays out.
   */
  readonly control: {
    /** Empty when transfers go. */
    readonly waits: readonly TransferWait[];
    /** An admin's hold with the reason the creator was told by e-mail. */
    readonly hold: { readonly reason: string; readonly since: string } | null;
    /** Where to ask about a hold (F-75, point 7); null while none is configured. */
    readonly supportEmail: string | null;
  };
  readonly payouts: readonly PayoutView[];
}

/** The answer of …/payouts/link and …/payouts/dashboard. */
export interface PayoutLinkView {
  readonly url: string;
  readonly expiresAt: string;
}

/** The answer of …/payouts/guardian-link (F-53, point 1). */
export interface GuardianLinkSent {
  readonly email: string;
  readonly sentAt: string;
  readonly expiresAt: string;
}

/** GET /v1/payout-setup/:token: the page of the guardian's link (F-53, point 1). */
export interface PayoutSetupView {
  readonly pageName: string;
  readonly guardianName: string;
  readonly expiresAt: string;
  readonly available: boolean;
  readonly countries: readonly string[];
  readonly account: PayoutAccountView | null;
  readonly ready: boolean;
}

// ── The step the creator is at ─────────────────────────────────────────

/**
 * What the dialog «Auszahlung einrichten» offers:
 * - `setup`: a new account (none yet, or the own one at 18);
 * - `continue`: the details at the provider are not finished;
 * - `fix`: the provider asks for more or holds the account back;
 * - `check`: the provider is checking; the details can still be changed;
 * - `done`: transfers arrive;
 * - `rejected`: the provider will not work with the holder; support can look
 *   at it, and an admin allow a new account, which is `setup` again (F-53);
 * - `consent`: under 18 the guardian has to consent first;
 * - `unavailable`: the platform has no payment provider yet.
 */
export type PayoutStep =
  'setup' | 'continue' | 'fix' | 'check' | 'done' | 'rejected' | 'consent' | 'unavailable';

/** The account a link leads into: at 18 the own one beside the guardian's. */
export function accountInMaking(view: PayoutsView): PayoutAccountView | null {
  return view.ownAccountDue ? view.candidate : view.account;
}

export function payoutStep(view: PayoutsView): PayoutStep {
  if (!view.available) return 'unavailable';
  if (view.ready && !view.ownAccountDue) return 'done';
  if (view.blocked === 'consent_missing') return 'consent';
  const account = accountInMaking(view);
  if (account === null) return 'setup';
  switch (account.state) {
    case 'rejected':
      return account.newAccountAllowed ? 'setup' : 'rejected';
    case 'incomplete':
      return 'continue';
    case 'restricted':
      return 'fix';
    case 'verifying':
      return account.actionNeeded ? 'fix' : 'check';
    case 'active':
      // Transfers arrive but the account does not fit the creator any more
      // (another guardian consented): a new account is needed.
      return account.actionNeeded ? 'fix' : 'setup';
  }
}

/**
 * The one reason a page's transfers wait that is worth saying first: an
 * admin's hold (it has a reason and outlasts the rest), then a lock, then
 * an account of a person whose consent was replaced (F-53, point 3), then
 * the review before the first payout (F-75); null when they may go.
 */
export function mainWaitOf(waits: readonly TransferWait[]): TransferWait | null {
  if (waits.includes('hold')) return 'hold';
  if (waits.includes('locked')) return 'locked';
  if (waits.includes('holder')) return 'holder';
  return waits.includes('review') ? 'review' : null;
}

/**
 * The guardian can get a link to set up the account on their own device
 * (F-53, point 1): under 18, while the account in their name is still to
 * be set up or finished. At 18 the creator's own account is made instead.
 */
export function offersGuardianLink(view: PayoutsView, step: PayoutStep): boolean {
  return (
    view.guardian !== null &&
    view.holder === 'guardian' &&
    !view.ownAccountDue &&
    (step === 'setup' || step === 'continue' || step === 'fix' || step === 'check')
  );
}

/**
 * The step on the page of the guardian's link (F-53, point 1): the same
 * steps as in the dialog, for the account in their name; no consent to wait
 * for, as the link only works with one.
 */
export function setupStepOf(view: PayoutSetupView): PayoutStep {
  if (!view.available) return 'unavailable';
  if (view.ready) return 'done';
  const account = view.account;
  if (account === null) return 'setup';
  switch (account.state) {
    case 'rejected':
      return account.newAccountAllowed ? 'setup' : 'rejected';
    case 'incomplete':
      return 'continue';
    case 'restricted':
      return 'fix';
    case 'verifying':
    case 'active':
      return account.actionNeeded ? 'fix' : 'check';
  }
}

/** A new account is opened: the provider needs to know its country. */
export function asksCountry(step: PayoutStep): boolean {
  return step === 'setup';
}

/**
 * The country a new account is opened in, as chosen in the dialog: one of
 * the platform's countries, or null until one is chosen. With only one
 * country there is nothing to choose.
 */
export function chosenCountry(countries: readonly string[], chosen: string): string | null {
  if (countries.length === 1) return countries[0] ?? null;
  return countries.includes(chosen) ? chosen : null;
}

// ── The way back from the provider ─────────────────────────────────────

/**
 * The provider sends the holder back with `?auszahlung=zurueck` once they
 * leave its pages, and with `?auszahlung=erneuern` when the link ran out
 * or was used before.
 */
export type PayoutReturn = 'back' | 'renew';

export function payoutReturnOf(value: string | readonly string[] | undefined): PayoutReturn | null {
  const first = Array.isArray(value) ? value[0] : value;
  if (first === 'zurueck') return 'back';
  if (first === 'erneuern') return 'renew';
  return null;
}

/** The address without `auszahlung`, as it stays once the return is handled. */
export function withoutPayoutReturn(href: string): string {
  const url = new URL(href);
  url.searchParams.delete('auszahlung');
  return `${url.pathname}${url.search}${url.hash}`;
}

/** What the toast says after the way back, by the step the creator is at now. */
export type ReturnNotice = 'ready' | 'checking' | 'unfinished' | 'needed';

export function returnNotice(view: PayoutsView): ReturnNotice {
  switch (payoutStep(view)) {
    case 'done':
      return 'ready';
    case 'check':
      return 'checking';
    case 'fix':
      return 'needed';
    default:
      return 'unfinished';
  }
}

// ── Following the account after the way back ───────────────────────────

/**
 * Stripe takes in what the holder just gave a few seconds after sending them
 * back (on the preview, 14.12.2026: eight seconds), and only then its
 * account says that transfers arrive. A single look on the way back can
 * catch the state from before; so the page keeps looking while the step is
 * one Stripe may still change.
 */
export function followsAfterReturn(step: PayoutStep): boolean {
  return step === 'continue' || step === 'fix' || step === 'check';
}

export interface ReturnFollowing {
  /** Reads the account at the provider again; null when that failed. */
  read(): Promise<PayoutsView | null>;
  wait(ms: number): Promise<void>;
  /** The step changed: the page takes over this state. */
  show(view: PayoutsView): void;
  /** Says how it stands (the toast). */
  say(notice: ReturnNotice): void;
  /** False once the page is gone: then nothing more is read or said. */
  alive(): boolean;
}

export interface ReturnTiming {
  /** Between two looks. */
  readonly everyMs: number;
  /**
   * How long «needs more» or «not finished» must stand before it is said:
   * until then it may be the state from before the holder gave the details.
   */
  readonly settleMs: number;
  /** After this the page stops looking; the worker keeps the state current. */
  readonly limitMs: number;
}

export const RETURN_TIMING: ReturnTiming = { everyMs: 3000, settleMs: 15_000, limitMs: 60_000 };

/**
 * After the way back, from the first look `first` (already shown): says at
 * once that payouts are set up or that Stripe is checking, holds back
 * «needs more» and «not finished» until they stood `settleMs`, and shows
 * each change of the step. Ends once the step is final, the held notice was
 * said, the page is gone, or `limitMs` passed.
 */
export async function followReturn(
  f: ReturnFollowing,
  first: PayoutsView,
  timing: ReturnTiming = RETURN_TIMING,
): Promise<void> {
  let current = first;
  let step = payoutStep(first);
  let said: ReturnNotice | null = null;
  const sayOnce = (notice: ReturnNotice) => {
    if (said === notice) return;
    said = notice;
    f.say(notice);
  };
  const saidAtOnce = (notice: ReturnNotice) => notice === 'ready' || notice === 'checking';

  if (!followsAfterReturn(step)) {
    sayOnce(returnNotice(first));
    return;
  }
  if (saidAtOnce(returnNotice(first))) sayOnce(returnNotice(first));

  let elapsed = 0;
  let stoodSince = 0;
  while (elapsed < timing.limitMs) {
    await f.wait(timing.everyMs);
    elapsed += timing.everyMs;
    if (!f.alive()) return;
    const next = await f.read();
    if (!f.alive()) return;
    if (next !== null && payoutStep(next) !== step) {
      current = next;
      step = payoutStep(next);
      stoodSince = elapsed;
      f.show(next);
      if (!followsAfterReturn(step)) {
        sayOnce(returnNotice(next));
        return;
      }
      if (saidAtOnce(returnNotice(next))) sayOnce(returnNotice(next));
    } else if (!saidAtOnce(returnNotice(current)) && elapsed - stoodSince >= timing.settleMs) {
      // It stood long enough to be what Stripe really asks for.
      sayOnce(returnNotice(current));
      return;
    }
  }
  sayOnce(returnNotice(current));
}

// ── The studio's card «Auszahlungen» ───────────────────────────────────

/** How the account's state reads in the studio. */
export type AccountNote =
  | 'active'
  | 'paused'
  | 'verifying'
  | 'incomplete'
  | 'needed'
  | 'neededBy'
  | 'restricted'
  | 'rejected';

export function accountNote(account: PayoutAccountView): AccountNote {
  if (account.state === 'rejected') return 'rejected';
  if (account.actionNeeded) return account.deadline === null ? 'needed' : 'neededBy';
  switch (account.state) {
    case 'active':
      return account.payoutsPaused ? 'paused' : 'active';
    case 'verifying':
      return 'verifying';
    case 'incomplete':
      return 'incomplete';
    case 'restricted':
      return 'restricted';
  }
}

/** The provider's own overview opens once the holder has given their details. */
export function hasDashboard(account: PayoutAccountView | null): boolean {
  return account !== null && account.state !== 'incomplete' && account.state !== 'rejected';
}

/** The day of a payout or of the next one, without a time zone shift. */
export function calendarDay(isoDay: string): Date {
  const [year, month, day] = isoDay.split('-').map(Number);
  return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1, 12));
}
