'use client';

import { Button, Display, Icon, Spinner } from '@aera/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import {
  chosenCountry,
  payoutReturnOf,
  setupStepOf,
  withoutPayoutReturn,
  type PayoutLinkView,
  type PayoutReturn,
  type PayoutSetupView,
  type PayoutStep,
} from '../page/payouts';
import styles from '../onboarding/Onboarding.module.css';
import rail from '../page/LaunchRail.module.css';
import fields from '../page/OfferDialogs.module.css';
import { tokenOf } from './token';

/**
 * The page of the person with parental responsibility for the payout
 * account (F-53, point 1). The creator under 18 sends them the link by
 * e-mail; here they go on to Stripe and set up the account in their name on
 * their own device. The token stays in the browser: in the fragment of the
 * link, and in the tab's session storage for the way back from Stripe,
 * whose return address carries no token.
 */

const STORED = 'aera.payout-setup';

type Loaded =
  | { readonly kind: 'loading' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'notFound' }
  | { readonly kind: 'gone' }
  | { readonly kind: 'failed'; readonly code: string }
  | { readonly kind: 'view'; readonly view: PayoutSetupView };

const setupPath = (token: string) => `/v1/payout-setup/${encodeURIComponent(token)}`;

/** Steps Stripe may still change a few seconds after the way back. */
const MOVING: ReadonlySet<PayoutStep> = new Set(['continue', 'fix', 'check']);
const FOLLOW_EVERY_MS = 3000;
const FOLLOW_LIMIT_MS = 30_000;

/** What the page was opened with: the token, and whether it is the way back from Stripe. */
interface Entry {
  readonly token: string | null;
  readonly returned: PayoutReturn | null;
}

let entered: { readonly href: string; readonly entry: Entry } | null = null;

/**
 * Reads the token from the link, or the one kept for the way back from
 * Stripe, once per address; the way back's `?auszahlung=` is then taken
 * out of the address, so a reload does not count as coming back again.
 */
function readEntry(): Entry {
  if (entered !== null && entered.href === window.location.href) return entered.entry;
  const fromLink = tokenOf(window.location.hash);
  if (fromLink !== null) window.sessionStorage.setItem(STORED, fromLink);
  const returned = payoutReturnOf(
    new URLSearchParams(window.location.search).get('auszahlung') ?? undefined,
  );
  if (returned !== null) {
    window.history.replaceState(null, '', withoutPayoutReturn(window.location.href));
  }
  const entry = { token: fromLink ?? window.sessionStorage.getItem(STORED), returned };
  entered = { href: window.location.href, entry };
  return entry;
}

function subscribeToHash(changed: () => void): () => void {
  window.addEventListener('hashchange', changed);
  return () => window.removeEventListener('hashchange', changed);
}

function loadedOf(result: Awaited<ReturnType<typeof callApi<PayoutSetupView>>>): Loaded {
  if (result.ok) return { kind: 'view', view: result.data };
  if (result.status === 404) return { kind: 'notFound' };
  if (result.status === 410) return { kind: 'gone' };
  return { kind: 'failed', code: result.code };
}

export function PayoutSetup({ csrfToken }: { csrfToken: string | undefined }) {
  const t = useTranslations('payoutSetup');
  const d = useTranslations('page.launch.payoutDialog');
  const general = useGeneralError();
  const format = useFormatter();
  const locale = useLocale();
  const countryId = useId();
  const countryField = useRef<HTMLSelectElement>(null);
  // Only the browser knows the token; on the server it is not known yet.
  const entry = useSyncExternalStore(subscribeToHash, readEntry, () => undefined);
  const token = entry?.token;
  const returned = entry?.returned ?? null;
  const [answer, setAnswer] = useState<{ token: string; loaded: Loaded } | null>(null);
  const [country, setCountry] = useState('');
  const [countryMissing, setCountryMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (typeof token !== 'string') return;
    let current = true;
    const setLoaded = (loaded: Loaded) => setAnswer({ token, loaded });
    // Back from Stripe: read the account there first, then keep looking a
    // little while Stripe takes in what was just given.
    const read = () =>
      returned === 'back'
        ? callApi<PayoutSetupView>(`${setupPath(token)}/sync`, { method: 'POST', csrfToken })
        : callApi<PayoutSetupView>(setupPath(token));
    void (async () => {
      const first = loadedOf(await read());
      if (!current) return;
      setLoaded(first);
      if (returned !== 'back' || first.kind !== 'view') return;
      const step = setupStepOf(first.view);
      for (let waited = 0; MOVING.has(step) && waited < FOLLOW_LIMIT_MS;) {
        await new Promise((resolve) => setTimeout(resolve, FOLLOW_EVERY_MS));
        waited += FOLLOW_EVERY_MS;
        if (!current) return;
        const next = loadedOf(
          await callApi<PayoutSetupView>(`${setupPath(token)}/sync`, {
            method: 'POST',
            csrfToken,
          }),
        );
        if (!current) return;
        if (next.kind !== 'view' || setupStepOf(next.view) !== step) {
          setLoaded(next);
          return;
        }
      }
    })();
    return () => {
      current = false;
    };
  }, [token, returned, csrfToken]);

  const loaded: Loaded =
    token === null
      ? { kind: 'missing' }
      : answer !== null && answer.token === token
        ? answer.loaded
        : { kind: 'loading' };

  if (loaded.kind === 'loading') {
    return (
      <p className={styles.lede}>
        <Spinner label={t('loading')} />
      </p>
    );
  }
  if (loaded.kind !== 'view' || typeof token !== 'string') {
    const message =
      loaded.kind === 'missing'
        ? t('missing')
        : loaded.kind === 'notFound'
          ? t('notFound')
          : loaded.kind === 'gone'
            ? t('gone')
            : general(loaded.kind === 'failed' ? loaded.code : 'unknown');
    return (
      <>
        <Display>{t('title')}</Display>
        <p className={styles.errorBlock} role="alert">
          {message}
        </p>
      </>
    );
  }

  const { view } = loaded;
  const step = setupStepOf(view);
  const leads = step === 'setup' || step === 'continue' || step === 'fix' || step === 'check';
  const asksCountry = step === 'setup' && view.countries.length > 1;
  const regions = new Intl.DisplayNames([locale], { type: 'region' });
  const day = (iso: string) => format.dateTime(new Date(iso), { dateStyle: 'long' });

  async function toStripe() {
    if (busy || leaving || typeof token !== 'string') return;
    const picked = step === 'setup' ? chosenCountry(view.countries, country) : null;
    if (step === 'setup' && picked === null) {
      setCountryMissing(true);
      countryField.current?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    const result = await callApi<PayoutLinkView>(`${setupPath(token)}/link`, {
      method: 'POST',
      csrfToken,
      body: { country: picked },
    });
    if (result.ok) {
      setLeaving(true);
      window.location.assign(result.data.url);
      return;
    }
    setBusy(false);
    if (result.status === 410) setAnswer({ token, loaded: { kind: 'gone' } });
    else setProblem(result.code);
  }

  function message(code: string): string {
    switch (code) {
      case 'provider_unavailable':
        return d('providerUnavailable');
      case 'provider_rejected':
        return d('providerRejected');
      case 'country_unavailable':
        return d('countryUnavailable');
      case 'payout_account_rejected':
        return d('rejectedNote');
      default:
        return general(code);
    }
  }

  let note: string | null = null;
  if (step === 'unavailable') note = t('unavailable');
  else if (step === 'continue') note = d('continueNote');
  else if (step === 'check') note = d('checkNote');
  else if (step === 'fix') {
    const deadline = view.account?.deadline ?? null;
    note = deadline === null ? d('fixNote') : d('fixNoteBy', { date: day(deadline) });
  } else if (step === 'rejected') note = t('rejected');
  else if (step === 'setup' && view.account?.newAccountAllowed === true) {
    note = d('newAllowedNote');
  }

  return (
    <>
      <Display second={t('titleSecond', { pageName: view.pageName })}>{t('title')}</Display>
      <p className={styles.lede}>
        {t('lede', { guardianName: view.guardianName, pageName: view.pageName })}
      </p>
      {step === 'done' ? (
        <p className={styles.note} role="status" data-setup="done">
          {t('done')}
        </p>
      ) : (
        <>
          {leads && (
            <ul className={rail.plain}>
              {(['pointPerson', 'pointId', 'pointBank'] as const).map((point) => (
                <li key={point}>
                  <Icon name="tick" />
                  <span>{d(point)}</span>
                </li>
              ))}
            </ul>
          )}
          {asksCountry && (
            <div className={`${fields.field} ${rail.payoutCountry}`}>
              <label className={fields.label} htmlFor={countryId}>
                {d('country')}
              </label>
              <select
                ref={countryField}
                id={countryId}
                className={fields.select}
                value={country}
                aria-invalid={countryMissing}
                aria-describedby={`${countryId}-hint${countryMissing ? ` ${countryId}-error` : ''}`}
                onChange={(event) => {
                  setCountry(event.target.value);
                  setCountryMissing(false);
                }}
              >
                <option value="" disabled>
                  {d('countryChoose')}
                </option>
                {view.countries.map((code) => (
                  <option key={code} value={code}>
                    {regions.of(code) ?? code}
                  </option>
                ))}
              </select>
              <p className={fields.hint} id={`${countryId}-hint`}>
                {d('countryHint')}
              </p>
              {countryMissing && (
                <p className={fields.error} id={`${countryId}-error`}>
                  {d('countryMissing')}
                </p>
              )}
            </div>
          )}
          {note !== null && (
            <p className={styles.note} role={returned === 'back' ? 'status' : undefined}>
              {note}
            </p>
          )}
          {returned === 'renew' && leads && <p className={styles.note}>{t('renew')}</p>}
          {leads && (
            <div className={styles.actions}>
              <Button
                size="large"
                className={styles.primary}
                loading={busy || leaving}
                onClick={() => void toStripe()}
              >
                {d(step)}
              </Button>
            </div>
          )}
          {leaving && (
            <p className={styles.note} role="status">
              {d('opening')}
            </p>
          )}
          {problem !== null && (
            <p className={styles.errorBlock} role="alert">
              {message(problem)}
            </p>
          )}
          <p className={rail.note}>{t('valid', { date: day(view.expiresAt) })}</p>
        </>
      )}
    </>
  );
}
