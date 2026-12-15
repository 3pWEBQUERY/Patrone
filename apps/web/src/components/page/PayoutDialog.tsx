'use client';

import { Button, ButtonLink, Dialog, Icon, Spinner, TextButton } from '@aera/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { callApi } from '../../auth/api';
import { securityPathFrom } from '../../auth/return-path';
import { useGeneralError } from '../onboarding/steps/common';
import { MY_AREA_PATH, type LaunchView } from './model';
import {
  accountInMaking,
  asksCountry,
  chosenCountry,
  offersGuardianLink,
  payoutStep,
  type GuardianLinkSent,
  type PayoutLinkView,
  type PayoutsView,
  type PayoutStep,
} from './payouts';
import styles from './LaunchRail.module.css';
import fields from './OfferDialogs.module.css';

/** Where the provider sends the holder back to. */
export type PayoutReturnTo = 'page' | 'studio';

const FACTOR_CODES = new Set(['second_factor_setup_required', 'second_factor_required']);

/**
 * The step «Auszahlung einrichten» (PRD ON-10, MB-5; template stepDialog;
 * F-09): what the provider asks for, then on to Stripe's own pages. The
 * holder gives their details and bank account there; Aera never sees the
 * bank account. Under 18 the guardian holds the account; they do this step
 * together with the creator, or on their own device with a link the
 * creator sends them by e-mail (F-53, point 1).
 */
export function PayoutDialog({
  creatorId,
  launch,
  csrfToken,
  secondFactor,
  returnTo,
  problem: firstProblem = null,
  onClosed,
}: {
  creatorId: string;
  launch: LaunchView;
  csrfToken: string;
  /** Everything about money needs a passkey or an authenticator app (PRD 12). */
  secondFactor: boolean;
  returnTo: PayoutReturnTo;
  /** A code of the API from before the dialog opened, e.g. a link that could not be renewed. */
  problem?: string | null;
  onClosed: () => void;
}) {
  const t = useTranslations('page.launch.payoutDialog');
  const l = useTranslations('page.launch');
  const common = useTranslations('common');
  const general = useGeneralError();
  const format = useFormatter();
  const locale = useLocale();
  const countryId = useId();
  const [open, setOpen] = useState(true);
  const [view, setView] = useState<PayoutsView | null>(null);
  const [loadFailed, setLoadFailed] = useState<string | null>(null);
  const [country, setCountry] = useState('');
  const [countryMissing, setCountryMissing] = useState(false);
  /** The server asks for a country although the view did not (e.g. the account no longer fits). */
  const [countryAsked, setCountryAsked] = useState(false);
  const [needsFactor, setNeedsFactor] = useState(!secondFactor);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(firstProblem);
  const [sending, setSending] = useState(false);
  /** The link just sent to the guardian. */
  const [sent, setSent] = useState<GuardianLinkSent | null>(null);
  const go = useRef<HTMLButtonElement>(null);
  const setUp = useRef<HTMLAnchorElement>(null);
  const later = useRef<HTMLButtonElement>(null);
  const countryField = useRef<HTMLSelectElement>(null);
  /** Counts the times the server asked for the country; the field takes the focus once drawn. */
  const [countryTurn, setCountryTurn] = useState(0);

  useEffect(() => {
    if (countryTurn > 0) countryField.current?.focus();
  }, [countryTurn]);

  useEffect(() => {
    let current = true;
    void callApi<PayoutsView>(`/v1/creators/${creatorId}/payouts`).then((result) => {
      if (!current) return;
      if (result.ok) setView(result.data);
      else setLoadFailed(result.code);
    });
    return () => {
      current = false;
    };
  }, [creatorId]);

  const step: PayoutStep | null = view === null ? null : payoutStep(view);
  const minor = view?.holder === 'guardian';
  const name = view?.guardian?.name ?? launch.guardian?.name ?? t('guardianFallback');
  const account = view === null ? null : accountInMaking(view);
  const countries = view?.countries ?? [];
  const showsCountry = step !== null && (asksCountry(step) || countryAsked) && countries.length > 1;
  const regions = new Intl.DisplayNames([locale], { type: 'region' });
  const leads = step === 'setup' || step === 'continue' || step === 'fix' || step === 'check';

  function message(code: string): string {
    switch (code) {
      case 'provider_unavailable':
        return t('providerUnavailable');
      case 'provider_rejected':
        return t('providerRejected');
      case 'country_unavailable':
        return t('countryUnavailable');
      case 'consent_required':
        return t('consentNote', { name });
      case 'payout_account_rejected':
        return t('rejectedNote');
      default:
        return general(code);
    }
  }

  /** Sends the guardian the link to set up the account on their own device (F-53, point 1). */
  async function sendLink() {
    if (sending) return;
    setSending(true);
    setProblem(null);
    const result = await callApi<GuardianLinkSent>(
      `/v1/creators/${creatorId}/payouts/guardian-link`,
      { method: 'POST', csrfToken, body: { locale } },
    );
    setSending(false);
    if (result.ok) setSent(result.data);
    else if (FACTOR_CODES.has(result.code)) setNeedsFactor(true);
    else setProblem(result.code);
  }

  const day = (iso: string) => format.dateTime(new Date(iso), { dateStyle: 'long' });
  const linkOffered = view !== null && step !== null && offersGuardianLink(view, step);
  const lastLink = sent ?? view?.guardian?.link ?? null;

  async function toStripe() {
    if (busy || leaving || view === null || step === null) return;
    const needsCountry = asksCountry(step) || countryAsked;
    const picked = needsCountry ? chosenCountry(countries, country) : null;
    if (needsCountry && picked === null) {
      setCountryMissing(true);
      countryField.current?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    const result = await callApi<PayoutLinkView>(`/v1/creators/${creatorId}/payouts/link`, {
      method: 'POST',
      csrfToken,
      body: { country: picked, returnTo },
    });
    if (result.ok) {
      setLeaving(true);
      window.location.assign(result.data.url);
      return;
    }
    setBusy(false);
    if (FACTOR_CODES.has(result.code)) setNeedsFactor(true);
    else if (result.code === 'country_required') {
      setCountryAsked(true);
      setCountryMissing(true);
      setCountryTurn((turn) => turn + 1);
    } else setProblem(result.code);
  }

  const lede =
    view === null
      ? undefined
      : view.ownAccountDue
        ? t('ledeOwn')
        : minor
          ? t('ledeMinor', { name })
          : t('lede');

  let note: string | null = null;
  if (step === 'consent') note = t('consentNote', { name });
  else if (step === 'continue') note = t('continueNote');
  else if (step === 'check') note = t('checkNote');
  else if (step === 'fix') {
    note =
      account?.deadline == null
        ? t('fixNote')
        : t('fixNoteBy', {
            date: format.dateTime(new Date(account.deadline), { dateStyle: 'long' }),
          });
  } else if (step === 'rejected') {
    note =
      view?.control.supportEmail == null
        ? t('rejectedNote')
        : t('rejectedSupport', { email: view.control.supportEmail });
  } else if (step === 'setup' && account?.newAccountAllowed === true) note = t('newAllowedNote');

  const primary = leads && step !== null && (
    <Button ref={go} loading={busy || leaving} onClick={() => void toStripe()}>
      {t(step)}
    </Button>
  );

  return (
    <Dialog
      open={open}
      onClose={onClosed}
      title={t('title')}
      lede={lede}
      closeLabel={common('close')}
      initialFocusRef={view === null || !leads ? later : needsFactor ? setUp : go}
      actions={
        <>
          {view !== null &&
            leads &&
            (needsFactor ? (
              <ButtonLink ref={setUp} href={securityPathFrom(MY_AREA_PATH)}>
                {l('secondFactorAction')}
              </ButtonLink>
            ) : (
              primary
            ))}
          <TextButton ref={later} onClick={() => setOpen(false)}>
            {t('later')}
          </TextButton>
        </>
      }
    >
      {view === null ? (
        loadFailed === null ? (
          <Spinner label={t('title')} />
        ) : (
          <p className={styles.problem} role="alert">
            {general(loadFailed)}
          </p>
        )
      ) : (
        <>
          {leads && (
            <ul className={styles.plain}>
              {(['pointPerson', 'pointId', 'pointBank'] as const).map((point) => (
                <li key={point}>
                  <Icon name="tick" />
                  <span>{t(point)}</span>
                </li>
              ))}
            </ul>
          )}
          {leads && minor && !view.ownAccountDue && (
            <p className={styles.note}>{t('together', { name })}</p>
          )}
          {showsCountry && (
            <div className={`${fields.field} ${styles.payoutCountry}`}>
              <label className={fields.label} htmlFor={countryId}>
                {t('country')}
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
                  {t('countryChoose')}
                </option>
                {countries.map((code) => (
                  <option key={code} value={code}>
                    {regions.of(code) ?? code}
                  </option>
                ))}
              </select>
              <p className={fields.hint} id={`${countryId}-hint`}>
                {t('countryHint')}
              </p>
              {countryMissing && (
                <p className={fields.error} id={`${countryId}-error`}>
                  {t('countryMissing')}
                </p>
              )}
            </div>
          )}
          {note !== null && <p className={styles.note}>{note}</p>}
          {needsFactor && leads && <p className={styles.note}>{t('secondFactor')}</p>}
          {linkOffered && !needsFactor && (
            <div className={styles.guardianLink} data-guardian-link>
              <p className={styles.note}>{t('linkLede', { name })}</p>
              {lastLink !== null && (
                <p className={styles.note} role={sent === null ? undefined : 'status'}>
                  {sent === null
                    ? t('linkSentBefore', {
                        sent: day(lastLink.sentAt),
                        until: day(lastLink.expiresAt),
                      })
                    : t('linkSent', { email: sent.email, until: day(sent.expiresAt) })}
                </p>
              )}
              <Button variant="line" size="small" loading={sending} onClick={() => void sendLink()}>
                {lastLink === null ? t('linkSend', { name }) : t('linkSendAgain')}
              </Button>
            </div>
          )}
          {leaving && (
            <p className={styles.note} role="status">
              {t('opening')}
            </p>
          )}
        </>
      )}
      {problem !== null && (
        <p className={styles.problem} role="alert">
          {message(problem)}
        </p>
      )}
    </Dialog>
  );
}
