import { z } from 'zod';
import type { ApiConfig } from '@aera/config';
import {
  candidatePayoutAccount,
  currentPayoutAccount,
  dropPayoutSetupLink,
  openPayoutAccount,
  openPayoutSetupLink,
  openPayoutSetupLinkOf,
  payoutAccountCount,
  payoutAccountFacts as factsOf,
  payoutIntervalToApply,
  payoutsOf,
  refreshPayoutAccount,
  saveAppliedInterval,
  saveWantedPayoutInterval,
  wantedPayoutInterval,
  type Database,
  type PayoutAccountRow,
  type TenantDb,
} from '@aera/db';
import {
  arePayoutsPaused,
  isPayoutReady,
  needsOwnPayoutAccount,
  nextPayoutDay,
  PAYOUT_HOLDERS,
  PAYOUT_INTERVALS,
  payoutAccountState,
  payoutHolderFor,
  PLATFORM_TIME_ZONE,
  TRANSFER_WAIT_REASONS,
  type PayoutHolder,
  type PayoutInterval,
} from '@aera/domain';
import { ProviderError, type PaymentProvider } from '@aera/payments';
import { hashToken, newToken } from './auth/tokens.js';
import type { EmailOutbox } from './email-outbox.js';
import { ApiError } from './errors.js';
import { creatorIsMinor } from './launch.js';

/**
 * Payout accounts at the payment provider and the payout rhythm (PRD ON-10,
 * A-1, ST-5, section 9; F-09). The holder gives their details and bank
 * account in the provider's own pages; Aera keeps the account's state, as
 * the provider reports it, and never sees the bank account.
 */

export interface PayoutDeps {
  readonly config: ApiConfig;
  readonly db: Database;
  /** Null while no Stripe key is configured: the checklist item waits. */
  readonly provider: PaymentProvider | null;
  readonly now: () => Date;
}

const ACCOUNT_STATES = ['incomplete', 'verifying', 'active', 'restricted', 'rejected'] as const;

const accountView = z.object({
  holder: z.enum(PAYOUT_HOLDERS),
  country: z.string(),
  state: z.enum(ACCOUNT_STATES),
  /** Transfers arrive, but the provider holds them back from the bank. */
  payoutsPaused: z.boolean(),
  /** The provider waits for the holder to give or correct something. */
  actionNeeded: z.boolean(),
  deadline: z.date().nullable(),
  /** The provider's codes, e.g. requirements_past_due; for support. */
  reasons: z.array(z.string()),
  syncedAt: z.date().nullable(),
  /** The provider rejected it and an admin allowed a new account (F-53, point 4). */
  newAccountAllowed: z.boolean(),
});

export const payoutsView = z.object({
  /** The provider is configured; without it the button waits. */
  available: z.boolean(),
  /** Who holds a new account: under 18 the guardian (F-09). */
  holder: z.enum(PAYOUT_HOLDERS),
  /** Why no account can be opened now, if so. */
  blocked: z.enum(['consent_missing']).nullable(),
  /** Countries an account can be opened in. */
  countries: z.array(z.string()),
  /** Where transfers go; null before the first account. */
  account: accountView.nullable(),
  /**
   * Under 18 with a given consent: the person the account is in the name
   * of, and the link last sent to them, while it works (F-53, point 1).
   */
  guardian: z
    .object({
      name: z.string(),
      email: z.string(),
      link: z.object({ sentAt: z.date(), expiresAt: z.date() }).nullable(),
    })
    .nullable(),
  /** At 18 with the guardian's account: the creator opens one of their own. */
  ownAccountDue: z.boolean(),
  /** The own account in the making, while payouts still go to the guardian. */
  candidate: accountView.nullable(),
  /** Checklist item «Auszahlung einrichten»: transfers arrive. */
  ready: z.boolean(),
  /** How often the creator wants to be paid out. */
  interval: z.enum(PAYOUT_INTERVALS),
  /** What the provider confirmed; null until then or without an account. */
  appliedInterval: z.enum(PAYOUT_INTERVALS).nullable(),
  /** The next payout day (YYYY-MM-DD in Zurich), once transfers arrive. */
  nextPayoutOn: z.string().nullable(),
  /**
   * Whether and why Aera's transfers to the account wait (section 27; F-75,
   * points 1 to 3). What is on the account already, the provider pays out.
   */
  control: z.object({
    /** Empty when transfers go; `review` before the first payout, `hold`, `locked`. */
    waits: z.array(z.enum(TRANSFER_WAIT_REASONS)),
    /** An admin's hold with the reason the creator was told by e-mail. */
    hold: z.object({ reason: z.string(), since: z.date() }).nullable(),
    /** Where to ask about a hold (F-75, point 7); null while none is configured. */
    supportEmail: z.string().nullable(),
  }),
  payouts: z.array(
    z.object({
      id: z.string(),
      /** Minor units; negative when the provider took money from the bank. */
      amount: z.number().int(),
      currency: z.string(),
      status: z.enum(['pending', 'in_transit', 'paid', 'failed', 'canceled']),
      arrivalAt: z.date(),
      failureCode: z.string().nullable(),
    }),
  ),
});
export type PayoutsView = z.infer<typeof payoutsView>;

/** How many payouts the Studio shows (the latest; ST-5 export comes with section 23). */
const PAYOUTS_SHOWN = 12;

function accountOf(row: PayoutAccountRow) {
  const facts = factsOf(row);
  return {
    holder: row.holder,
    country: row.country,
    state: payoutAccountState(facts),
    payoutsPaused: arePayoutsPaused(facts),
    actionNeeded: row.actionNeeded,
    deadline: row.actionDeadline,
    reasons: [...row.statusReasons],
    syncedAt: row.syncedAt,
    newAccountAllowed: row.newAccountAllowedAt !== null,
  };
}

/** Support (A-1): the identity check at the provider, read only. */
export const supportPayoutView = z.object({
  /** Where transfers go; null before the first account. */
  account: accountView.nullable(),
  /** The own account at 18, while payouts still go to the guardian. */
  candidate: accountView.nullable(),
});
export type SupportPayoutView = z.infer<typeof supportPayoutView>;

export async function supportPayoutOf(tenant: TenantDb): Promise<SupportPayoutView> {
  const [current, candidate] = await Promise.all([
    currentPayoutAccount(tenant),
    candidatePayoutAccount(tenant),
  ]);
  return {
    account: current === null ? null : accountOf(current),
    candidate: candidate === null ? null : accountOf(candidate),
  };
}

interface GivenConsent {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  /** The creator under 18 who asked for it. */
  readonly userId: string;
}

/** The consent that a guardian's account rests on: the latest one, if given. */
async function givenConsentOf(tenant: TenantDb): Promise<GivenConsent | null> {
  const consent = await tenant.guardianConsent.findFirst({
    where: { replacedAt: null },
    orderBy: { requestedAt: 'desc' },
    select: { id: true, status: true, guardianName: true, guardianEmail: true, userId: true },
  });
  return consent?.status === 'given'
    ? {
        id: consent.id,
        name: consent.guardianName,
        email: consent.guardianEmail,
        userId: consent.userId,
      }
    : null;
}

/** The link sent to the person of this consent, while it works (F-53, point 1). */
async function workingLinkOf(
  tenant: TenantDb,
  consent: GivenConsent,
  at: Date,
): Promise<{ sentAt: Date; expiresAt: Date } | null> {
  const link = await openPayoutSetupLinkOf(tenant);
  if (link === null || link.consentId !== consent.id || link.expiresAt <= at) return null;
  return { sentAt: link.createdAt, expiresAt: link.expiresAt };
}

/**
 * Whether the current account fits the creator: under 18 it must be held
 * by the guardian whose consent is given now; from 18 on the guardian's
 * account keeps working until the creator's own takes over (F-09).
 */
function fits(account: PayoutAccountRow, minor: boolean, consentId: string | null): boolean {
  if (!minor) return true;
  return account.holder === 'guardian' && account.guardianConsentId === consentId;
}

/** «Auszahlung einrichten» is done: transfers reach an account that fits the creator. */
export async function payoutReadyOf(tenant: TenantDb, minor: boolean): Promise<boolean> {
  const current = await currentPayoutAccount(tenant);
  if (current === null || !isPayoutReady(factsOf(current))) return false;
  const consent = minor ? await givenConsentOf(tenant) : null;
  return fits(current, minor, consent?.id ?? null);
}

/**
 * The birth date is fixed once the payout is set up: the provider has
 * checked the holder by then (F-37, point 2). Support can allow one more
 * change.
 */
export async function birthDateLockedOf(tenant: TenantDb, unlocked: boolean): Promise<boolean> {
  if (unlocked) return false;
  const current = await currentPayoutAccount(tenant);
  return current !== null && isPayoutReady(factsOf(current));
}

function day(date: { year: number; month: number; day: number }): string {
  const pad = (value: number, length: number) => String(value).padStart(length, '0');
  return `${pad(date.year, 4)}-${pad(date.month, 2)}-${pad(date.day, 2)}`;
}

export async function payoutsViewOf(deps: PayoutDeps, tenant: TenantDb): Promise<PayoutsView> {
  const at = deps.now();
  const [minor, current, candidate, interval, payouts, control] = await Promise.all([
    creatorIsMinor(deps.db, tenant.creatorId, at),
    currentPayoutAccount(tenant),
    candidatePayoutAccount(tenant),
    wantedPayoutInterval(tenant),
    payoutsOf(tenant, PAYOUTS_SHOWN),
    deps.db.payoutControl.stateOf(tenant.creatorId),
  ]);
  // The creator is the tenant of this request: it exists while the request runs.
  if (control === null) throw new Error(`No creator ${tenant.creatorId} for its payouts`);
  const consent = minor ? await givenConsentOf(tenant) : null;
  const ready =
    current !== null &&
    isPayoutReady(factsOf(current)) &&
    fits(current, minor, consent?.id ?? null);
  return {
    available: deps.provider !== null,
    holder: payoutHolderFor(minor),
    blocked: minor && consent === null ? 'consent_missing' : null,
    countries: [...deps.config.payoutCountries],
    account: current === null ? null : accountOf(current),
    guardian:
      consent === null
        ? null
        : {
            name: consent.name,
            email: consent.email,
            link: await workingLinkOf(tenant, consent, at),
          },
    ownAccountDue: current !== null && needsOwnPayoutAccount(current.holder, minor),
    candidate: candidate === null ? null : accountOf(candidate),
    ready,
    interval,
    appliedInterval: current?.appliedInterval ?? null,
    nextPayoutOn: ready ? day(nextPayoutDay(interval, PLATFORM_TIME_ZONE, at)) : null,
    control: {
      waits: [...control.waits],
      hold:
        control.hold === null
          ? null
          : { reason: control.hold.reason, since: control.hold.createdAt },
      supportEmail: deps.config.supportEmail,
    },
    payouts: payouts.map((payout) => ({
      id: payout.id,
      amount: Number(payout.amount),
      currency: payout.currency,
      status: payout.status,
      arrivalAt: payout.arrivalAt,
      failureCode: payout.failureCode,
    })),
  };
}

function providerOf(deps: PayoutDeps): PaymentProvider {
  if (deps.provider === null) {
    throw new ApiError(503, 'payments_unavailable', 'Payouts are not set up on this platform yet');
  }
  return deps.provider;
}

/** The provider failed: the creator may try again; the reason stays in the log. */
export function providerFailure(error: unknown): ApiError {
  if (error instanceof ProviderError && error.kind === 'rejected') {
    return new ApiError(502, 'provider_rejected', 'The payment provider refused the request');
  }
  return new ApiError(502, 'provider_unavailable', 'The payment provider did not answer');
}

async function callProvider<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw Object.assign(providerFailure(error), { cause: error });
  }
}

/**
 * Where the provider sends the holder back to, on the platform's web
 * origin: the creator's page or Studio, or the page of the guardian's link
 * (F-53, point 1), whose token stays in the browser and never goes to the
 * provider.
 */
export type ReturnTo = 'page' | 'studio' | 'guardian';

const RETURN_PATHS: Record<ReturnTo, string> = {
  page: '/mein-bereich',
  studio: '/studio/einnahmen',
  guardian: '/auszahlung-einrichten',
};

function webUrl(config: ApiConfig, returnTo: ReturnTo, state: 'zurueck' | 'erneuern'): string {
  const url = new URL(RETURN_PATHS[returnTo], config.webOrigin);
  url.searchParams.set('auszahlung', state);
  return url.toString();
}

/** Which account a link is for, opened at the provider first where needed. */
async function accountForLink(
  deps: PayoutDeps,
  tenant: TenantDb,
  provider: PaymentProvider,
  input: { country: string | null; userId: string },
): Promise<PayoutAccountRow> {
  const at = deps.now();
  const minor = await creatorIsMinor(deps.db, tenant.creatorId, at);
  const consent = minor ? await givenConsentOf(tenant) : null;
  if (minor && consent === null) {
    throw new ApiError(409, 'consent_required', 'The guardian has to consent first');
  }
  const [current, candidate] = await Promise.all([
    currentPayoutAccount(tenant),
    candidatePayoutAccount(tenant),
  ]);
  const holder: PayoutHolder = payoutHolderFor(minor);
  /**
   * The account the holder works on; null where a new one is made instead.
   * One the provider rejected stays: a new account for the same holder
   * would go around the provider's decision. Only after an admin looked at
   * the case and allowed it is a new one made (F-53, point 4).
   */
  const kept = (row: PayoutAccountRow): PayoutAccountRow | null => {
    if (payoutAccountState(factsOf(row)) !== 'rejected') return row;
    if (row.newAccountAllowedAt !== null) return null;
    throw new ApiError(409, 'payout_account_rejected', 'The payment provider rejected the account');
  };

  // At 18 the creator's own account is made beside the guardian's (F-09).
  const ownDue = current !== null && needsOwnPayoutAccount(current.holder, minor);
  // Under 18 an account of another guardian does not fit: theirs is made.
  const working =
    ownDue && candidate !== null
      ? kept(candidate)
      : !ownDue && current !== null && fits(current, minor, consent?.id ?? null)
        ? kept(current)
        : null;
  if (working !== null) return working;

  const { country } = input;
  if (country === null) {
    throw new ApiError(400, 'country_required', 'Choose the country of the payout account');
  }
  if (!deps.config.payoutCountries.includes(country)) {
    throw new ApiError(400, 'country_unavailable', 'Payouts are not offered in this country');
  }
  const [page, user] = await Promise.all([
    tenant.page.findUniqueOrThrow({
      where: { creatorId: tenant.creatorId },
      select: { name: true },
    }),
    deps.db.accounts.findUser(input.userId),
  ]);
  if (user === null) throw new ApiError(404, 'not_found', 'Not found');
  const opened = await payoutAccountCount(tenant);
  const account = await callProvider(() =>
    provider.createAccount({
      creatorId: tenant.creatorId,
      holder,
      country,
      // The guardian gets the provider's e-mails; the creator does not see them.
      email: consent?.email ?? user.email,
      displayName: page.name,
      locale: user.locale,
      // The n-th account of this creator in this country: a double click
      // opens one account, a later new account another.
      idempotencyKey: `payout-account/${tenant.creatorId}/${opened + 1}/${country}`,
    }),
  );
  const { account: row } = await openPayoutAccount(tenant, {
    providerAccountId: account.id,
    holder,
    guardianConsentId: holder === 'guardian' ? (consent?.id ?? null) : null,
    country,
    candidate: ownDue && current !== null && isPayoutReady(factsOf(current)),
    state: account,
    at,
  });
  return row;
}

/**
 * A link into the provider's pages where the holder gives their details:
 * for a new account (opened here), to go on with one, or what the provider
 * asks for later. It is the same form each time: Stripe allows no other for
 * accounts with its Express dashboard, where given details are changed.
 */
export async function onboardingLink(
  deps: PayoutDeps,
  tenant: TenantDb,
  input: { country: string | null; userId: string; returnTo: ReturnTo },
): Promise<{ url: string; expiresAt: Date }> {
  const provider = providerOf(deps);
  const account = await accountForLink(deps, tenant, provider, input);
  return callProvider(() =>
    provider.link({
      accountId: account.providerAccountId,
      purpose: 'onboarding',
      refreshUrl: webUrl(deps.config, input.returnTo, 'erneuern'),
      returnUrl: webUrl(deps.config, input.returnTo, 'zurueck'),
      // A link is used once and runs out soon: each request gets a new one.
      idempotencyKey: `payout-link/${account.id}/${deps.now().getTime()}`,
    }),
  );
}

/** The provider's own overview of the account: payouts, bank account, tax forms. */
export async function dashboardLink(
  deps: PayoutDeps,
  tenant: TenantDb,
): Promise<{ url: string; expiresAt: Date }> {
  const provider = providerOf(deps);
  const current = await currentPayoutAccount(tenant);
  if (current === null || payoutAccountState(factsOf(current)) === 'incomplete') {
    throw new ApiError(409, 'payout_account_incomplete', 'Set up the payout account first');
  }
  return callProvider(() =>
    provider.link({
      accountId: current.providerAccountId,
      purpose: 'dashboard',
      refreshUrl: webUrl(deps.config, 'studio', 'erneuern'),
      returnUrl: webUrl(deps.config, 'studio', 'zurueck'),
      idempotencyKey: `payout-dashboard/${current.id}/${deps.now().getTime()}`,
    }),
  );
}

/**
 * Reads the creator's accounts from the provider and keeps what it says;
 * after the holder comes back from the provider's pages, the Studio shows
 * the new state at once instead of waiting for the webhook. A candidate
 * that may receive transfers takes over.
 */
export async function syncPayoutAccounts(deps: PayoutDeps, tenant: TenantDb): Promise<void> {
  const provider = providerOf(deps);
  const at = deps.now();
  const rows = (
    await Promise.all([currentPayoutAccount(tenant), candidatePayoutAccount(tenant)])
  ).filter((row): row is PayoutAccountRow => row !== null);
  for (const row of rows) {
    const account = await callProvider(() => provider.retrieveAccount(row.providerAccountId));
    await refreshPayoutAccount(tenant, row.id, account, at);
  }
  // The rhythm of a new current account; the worker's reconciliation mends a failure here.
  const pending = await payoutIntervalToApply(tenant);
  if (pending === null) return;
  const applied = await callProvider(() =>
    provider.setPayoutInterval(
      pending.providerAccountId,
      pending.interval,
      `payout-interval/${pending.accountId}/${pending.interval}/${at.getTime()}`,
    ),
  );
  await saveAppliedInterval(tenant, pending.accountId, applied);
}

/**
 * The creator chose a rhythm. With an account, the provider takes it first;
 * if it fails, nothing changes and the creator tries again. Without one,
 * the wish waits for the first account.
 */
export async function choosePayoutInterval(
  deps: PayoutDeps,
  tenant: TenantDb,
  interval: PayoutInterval,
): Promise<void> {
  const current = await currentPayoutAccount(tenant);
  if (current !== null && current.closedAt === null && deps.provider !== null) {
    const provider = deps.provider;
    const applied = await callProvider(() =>
      provider.setPayoutInterval(
        current.providerAccountId,
        interval,
        `payout-interval/${current.id}/${interval}/${deps.now().getTime()}`,
      ),
    );
    await saveWantedPayoutInterval(tenant, interval);
    await saveAppliedInterval(tenant, current.id, applied);
    return;
  }
  await saveWantedPayoutInterval(tenant, interval);
}

// ── The link of the person with parental responsibility (F-53, point 1) ──

/** How often a creator may send the link in an hour. */
export const PAYOUT_SETUP_LINKS_PER_HOUR = 5;

/** The page of the link; the token stays in the fragment, which no server sees. */
function payoutSetupUrl(config: ApiConfig, token: string): string {
  const url = new URL('/auszahlung-einrichten', config.webOrigin);
  url.hash = `token=${token}`;
  return url.href;
}

/**
 * Sends the person with parental responsibility a link to set up the payout
 * account on their own device. A link sent before stops working. The way
 * together on the creator's device stays.
 */
export async function sendPayoutSetupLink(
  deps: PayoutDeps & { readonly emails: EmailOutbox },
  tenant: TenantDb,
  input: { readonly locale: 'de-CH' | 'en' },
): Promise<{ email: string; sentAt: Date; expiresAt: Date }> {
  providerOf(deps);
  const at = deps.now();
  if (!(await creatorIsMinor(deps.db, tenant.creatorId, at))) {
    throw new ApiError(409, 'guardian_not_needed', 'The payout account is in the own name');
  }
  const consent = await givenConsentOf(tenant);
  if (consent === null) {
    throw new ApiError(409, 'consent_required', 'The guardian has to consent first');
  }
  const [page, requester] = await Promise.all([
    tenant.page.findUniqueOrThrow({
      where: { creatorId: tenant.creatorId },
      select: { name: true },
    }),
    // The person under 18 who asked for the consent: the one the guardian knows.
    deps.db.accounts.findUser(consent.userId),
  ]);
  if (requester === null) throw new Error(`No user ${consent.userId} behind a consent`);
  const days = deps.config.payoutSetupLinkDays;
  const token = newToken();
  const link = await openPayoutSetupLink(tenant, {
    consentId: consent.id,
    tokenHash: hashToken(token),
    at,
    expiresAt: new Date(at.getTime() + days * 24 * 60 * 60 * 1000),
  });
  try {
    await deps.emails.send({
      kind: 'payout_setup',
      to: consent.email,
      locale: input.locale,
      url: payoutSetupUrl(deps.config, token),
      pageName: page.name,
      requester: requester.email,
      validDays: days,
    });
  } catch (error) {
    // Without its e-mail the link reaches nobody: the next attempt sends a fresh one.
    await dropPayoutSetupLink(tenant, link.id, deps.now());
    throw error;
  }
  return { email: consent.email, sentAt: link.createdAt, expiresAt: link.expiresAt };
}

/** What the page of the guardian's link shows (F-53, point 1). */
export const payoutSetupView = z.object({
  pageName: z.string(),
  /** As the creator entered it. */
  guardianName: z.string(),
  /** When the link stops working. */
  expiresAt: z.date(),
  /** The provider is configured; without it the button waits. */
  available: z.boolean(),
  countries: z.array(z.string()),
  /** The account in their name, once it is opened. */
  account: accountView.nullable(),
  /** Transfers arrive at it. */
  ready: z.boolean(),
});
export type PayoutSetupView = z.infer<typeof payoutSetupView>;

/** The account a link's person works on: the current one, if it rests on their consent. */
export async function payoutSetupAccountOf(
  tenant: TenantDb,
  consentId: string,
): Promise<Pick<PayoutSetupView, 'account' | 'ready'>> {
  const current = await currentPayoutAccount(tenant);
  if (current === null || current.guardianConsentId !== consentId) {
    return { account: null, ready: false };
  }
  return { account: accountOf(current), ready: isPayoutReady(factsOf(current)) };
}
