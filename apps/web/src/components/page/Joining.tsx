'use client';

import { Button, ButtonLink, ChipGroup, Dialog, Spinner, TextButton, TextField } from '@aera/ui';
import { useLocale, useTranslations } from 'next-intl';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import {
  canPayWithTwint,
  checkJoin,
  initialJoinForm,
  joinFieldProblemOf,
  joinOutcome,
  joinPrice,
  joinProblemOf,
  joinReturnUrlOf,
  liveMembershipUrl,
  membershipPath,
  promoCheckOf,
  promoPrice,
  returnedMembership,
  withoutReturnedMembership,
  type JoinForm,
  type JoinItem,
  type JoinOpened,
  type JoinProblems,
  type JoinRequest,
  type JoinState,
  type PromoQuote,
} from './join';
import type { Interval } from './model';
import { priceText } from './offers';
import { browserSocket, followMembership } from './order-follow';
import { AgeCheck, PaymentStep, type EmbeddedCheckout } from './Purchasing';
import styles from './Page.module.css';

/**
 * Joining a paid tier on a page (BAUPLAN section 20, E-1, criteria 2 and 3):
 * «Mitglied werden» on a tier opens one dialog with month or year, a guest's
 * address, TWINT where the fan has a mandate, Stripe's embedded checkout and
 * the result. The page follows the membership until its first payment and
 * opens the member posts in place, without a reload (M-10); after TWINT it
 * comes back to the same page and picks the membership up again (F-16).
 * Only a live page on its own host takes members; elsewhere the button
 * stays disabled.
 */

/** How often the page looks at the membership itself when the socket is not there. */
const POLL_MS = 5_000;
/** After this long without an answer the dialog explains a cancelled payment. */
const SLOW_MS = 15_000;

interface Started {
  /** A new join starts a new dialog. */
  readonly key: number;
  /** Null after a return from a payment elsewhere: only the membership is known. */
  readonly item: JoinItem | null;
  /** «Monatlich» or «Jährlich» as chosen on the page (F-91). */
  readonly interval: Interval;
  readonly membershipId: string | null;
}

/** What the page knows of the membership it follows. */
interface Seen {
  readonly membershipId: string;
  readonly state: JoinState | null;
  /** Not this browser's, or no longer there. */
  readonly missing: boolean;
}

interface JoinContextValue {
  /** Opens «Mitglied werden»; a year only where the tier has a yearly price. */
  readonly join: (item: JoinItem, interval?: Interval) => void;
  /** The membership this visit made, once paid: its tier says so, its posts open. */
  readonly joined: JoinState | null;
  /** The fan's memberships on the platform; null for a guest. */
  readonly manageUrl: string | null;
}

const JoinContext = createContext<JoinContextValue | null>(null);

/** Joining on this page; null where nobody joins (the preview, a draft). */
export function useJoin(): JoinContextValue | null {
  return useContext(JoinContext);
}

const NO_CHANGES = () => () => {};
const readReturnedMembership = () => returnedMembership(window.location.href);
const NO_MEMBERSHIP = () => null;

export function Joining({
  creatorId,
  pageName,
  csrfToken,
  twintMandate,
  manageUrl,
  children,
}: {
  creatorId: string;
  pageName: string;
  /** The signed-in visitor's token; a guest joins with an address (F-64). */
  csrfToken: string | null;
  /** The signed-in fan can pay with their TWINT mandate (criterion 3). */
  twintMandate: boolean;
  /** «Meine Mitgliedschaften» on the platform. */
  manageUrl: string;
  children: ReactNode;
}) {
  // Back from TWINT (F-16): the address names the membership until the fan leaves the dialog.
  const returned = useSyncExternalStore(NO_CHANGES, readReturnedMembership, NO_MEMBERSHIP);
  const [returnLeft, setReturnLeft] = useState(false);
  const [returnOpen, setReturnOpen] = useState(true);
  const [started, setStarted] = useState<Started | null>(null);
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [seen, setSeen] = useState<Seen | null>(null);
  const [joined, setJoined] = useState<JoinState | null>(null);
  const keys = useRef(0);

  const back = returned !== null && !returnLeft ? returned : null;
  const current: Started | null =
    started ??
    (back === null ? null : { key: 0, item: null, interval: 'month', membershipId: back });
  const followed = chosen ?? back;

  useEffect(() => {
    if (followed === null) return;
    const membershipId = followed;
    return followMembership({
      open: browserSocket(liveMembershipUrl(window.location.href, creatorId, membershipId)),
      read: () => callApi<JoinState>(membershipPath(creatorId, membershipId)),
      onMembership: (state) => {
        setSeen({ membershipId, state, missing: false });
        if (joinOutcome(state.status) === 'member') setJoined(state);
      },
      onMissing: () => setSeen({ membershipId, state: null, missing: true }),
      pollMs: POLL_MS,
      setTimer: (run, ms) => window.setTimeout(run, ms),
      clearTimer: (timer) => window.clearTimeout(timer as number),
    });
  }, [creatorId, followed]);

  /** The membership stays followed; the address loses it, so a reload asks nothing again. */
  const leaveReturn = useCallback(() => {
    if (back === null) return;
    setReturnLeft(true);
    setChosen((current) => current ?? back);
    window.history.replaceState(
      window.history.state,
      '',
      withoutReturnedMembership(window.location.href),
    );
  }, [back]);

  const join = useCallback(
    (item: JoinItem, interval: Interval = 'month') => {
      leaveReturn();
      keys.current += 1;
      setStarted({
        key: keys.current,
        item,
        interval: interval === 'year' && item.year !== null ? 'year' : 'month',
        membershipId: null,
      });
      setOpen(true);
    },
    [leaveReturn],
  );

  /** Asks the dialog to close; the browser closes it and gives focus back. */
  const close = useCallback(() => {
    if (started === null) setReturnOpen(false);
    else setOpen(false);
  }, [started]);

  /** The dialog closed (a button, Escape, the backdrop). */
  const closed = useCallback(() => {
    setOpen(false);
    leaveReturn();
  }, [leaveReturn]);

  const signedInManageUrl = csrfToken === null ? null : manageUrl;
  const value = useMemo<JoinContextValue>(
    () => ({ join, joined, manageUrl: signedInManageUrl }),
    [join, joined, signedInManageUrl],
  );

  return (
    <JoinContext.Provider value={value}>
      {children}
      {current !== null && (
        <JoinDialog
          key={current.key}
          started={current}
          open={started === null ? returnOpen : open}
          creatorId={creatorId}
          pageName={pageName}
          csrfToken={csrfToken}
          twintMandate={twintMandate}
          manageUrl={signedInManageUrl}
          seen={seen !== null && seen.membershipId === followed ? seen : null}
          onPaying={setChosen}
          onClose={close}
          onClosed={closed}
        />
      )}
    </JoinContext.Provider>
  );
}

type Step =
  | { readonly kind: 'details' }
  | { readonly kind: 'opening'; readonly request: JoinRequest }
  | {
      readonly kind: 'paying';
      readonly membershipId: string;
      readonly checkout: EmbeddedCheckout;
    }
  | { readonly kind: 'result'; readonly membershipId: string }
  | { readonly kind: 'problem'; readonly message: string; readonly request: JoinRequest };

/** The page the fan comes back to after a payment elsewhere. */
function currentReturnUrl(): string {
  return typeof window === 'undefined' ? '' : joinReturnUrlOf(window.location.href);
}

function JoinDialog({
  started,
  open,
  creatorId,
  pageName,
  csrfToken,
  twintMandate,
  manageUrl,
  seen,
  onPaying,
  onClose,
  onClosed,
}: {
  started: Started;
  open: boolean;
  creatorId: string;
  pageName: string;
  csrfToken: string | null;
  twintMandate: boolean;
  manageUrl: string | null;
  seen: Seen | null;
  /** The fan paid, or the mandate pays: the page follows this membership from now on. */
  onPaying: (membershipId: string) => void;
  /** Asks the dialog to close. */
  onClose: () => void;
  /** The dialog has closed. */
  onClosed: () => void;
}) {
  const t = useTranslations('join');
  const checkout = useTranslations('checkout');
  const common = useTranslations('common');
  const general = useGeneralError();
  const locale = useLocale();
  const formId = useId();
  const { item } = started;
  const signedIn = csrfToken !== null;
  const twint = item !== null && canPayWithTwint(item, { signedIn, twintMandate });
  // A signed-in fan with nothing to choose goes to the payment at once,
  // unless they ask to enter a promo code there (F-92).
  const [wantsDetails, setWantsDetails] = useState(false);
  const details = item !== null && (!signedIn || twint || item.year !== null || wantsDetails);
  const [form, setForm] = useState<JoinForm>(() => initialJoinForm(twint, started.interval));
  const [problems, setProblems] = useState<JoinProblems>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [step, setStep] = useState<Step>(() => {
    if (started.membershipId !== null) {
      return { kind: 'result', membershipId: started.membershipId };
    }
    if (item !== null && !details) {
      const checked = checkJoin(item, initialJoinForm(false), {
        signedIn,
        twint: false,
        locale,
        returnUrl: currentReturnUrl(),
      });
      if (checked.ok) return { kind: 'opening', request: checked.request };
    }
    return { kind: 'details' };
  });
  const [slow, setSlow] = useState(false);
  const [promoOpen, setPromoOpen] = useState(false);
  const [quote, setQuote] = useState<PromoQuote | null>(null);
  const [checking, setChecking] = useState(false);
  const promoField = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  /** The step whose join was asked for; React may run an effect twice. */
  const asked = useRef<Step | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  /** The form's first field takes the focus when the dialog opens on it. */
  const firstField = useRef<HTMLInputElement>(null);
  const focusError = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (step.kind !== 'opening' || asked.current === step) return;
    asked.current = step;
    const { request } = step;
    void callApi<JoinOpened>(`/v1/creators/${creatorId}/subscriptions`, {
      method: 'POST',
      body: request,
      ...(csrfToken === null ? {} : { csrfToken }),
    }).then((result) => {
      if (!alive.current) return;
      if (result.ok) {
        const opened = result.data;
        if (opened.via === 'checkout' && opened.clientSecret !== null) {
          setStep({
            kind: 'paying',
            membershipId: opened.subscriptionId,
            checkout: { publishableKey: opened.publishableKey, clientSecret: opened.clientSecret },
          });
          return;
        }
        // The mandate pays: the page follows the membership until the payment is in.
        onPaying(opened.subscriptionId);
        setStep({ kind: 'result', membershipId: opened.subscriptionId });
        return;
      }
      const field = details ? joinFieldProblemOf(result.code) : null;
      if (field !== null) {
        focusError.current = true;
        setProblems(field);
        setStep({ kind: 'details' });
        return;
      }
      const whole = joinProblemOf(result.code);
      const message = whole === null ? general(result.code) : t(`problems.${whole}`);
      if (details) {
        setProblem(message);
        setStep({ kind: 'details' });
      } else setStep({ kind: 'problem', message, request });
    });
  }, [step, creatorId, csrfToken, details, general, onPaying, t]);

  useEffect(() => {
    if (!focusError.current) return;
    focusError.current = false;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  });

  const state =
    step.kind === 'result' && seen?.membershipId === step.membershipId ? seen.state : null;
  const missing =
    step.kind === 'result' && seen?.membershipId === step.membershipId && seen.missing;
  const outcome = state === null ? 'waiting' : joinOutcome(state.status);
  const waiting = step.kind === 'result' && !missing && outcome === 'waiting';

  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setSlow(true), SLOW_MS);
    return () => window.clearTimeout(timer);
  }, [waiting]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (item === null || step.kind !== 'details') return;
    const checked = checkJoin(item, form, {
      signedIn,
      twint,
      locale,
      returnUrl: currentReturnUrl(),
    });
    setProblem(null);
    if (!checked.ok) {
      focusError.current = true;
      setProblems(checked.problems);
      return;
    }
    setProblems({});
    setStep({ kind: 'opening', request: checked.request });
  }

  function again() {
    setSlow(false);
    if (item === null) return;
    if (details) {
      setStep({ kind: 'details' });
      return;
    }
    const checked = checkJoin(item, form, {
      signedIn,
      twint: false,
      locale,
      returnUrl: currentReturnUrl(),
    });
    if (checked.ok) setStep({ kind: 'opening', request: checked.request });
  }

  function edit(change: Partial<JoinForm>, clears?: keyof JoinProblems) {
    setForm((current) => ({ ...current, ...change }));
    if (clears !== undefined) setProblems(({ [clears]: _gone, ...rest }) => rest);
  }

  /** «Einlösen»: checks the code for this tier and shows the price with it (F-92). */
  async function checkPromo() {
    if (item === null || checking) return;
    const request = promoCheckOf(item, form);
    if (request === null) {
      setProblems((current) => ({ ...current, promo: 'unknown' }));
      promoField.current?.focus();
      return;
    }
    setChecking(true);
    const result = await callApi<PromoQuote>(`/v1/creators/${creatorId}/promo-codes/check`, {
      method: 'POST',
      body: request,
      ...(csrfToken === null ? {} : { csrfToken }),
    });
    if (!alive.current) return;
    setChecking(false);
    if (result.ok) {
      setQuote({
        code: result.data.code,
        kind: result.data.kind,
        percent: result.data.percent,
        months: result.data.months,
        trialDays: result.data.trialDays,
      });
      setProblems(({ promo: _gone, ...rest }) => rest);
      return;
    }
    const promo = joinFieldProblemOf(result.code)?.promo;
    if (promo !== undefined) {
      setProblems((current) => ({ ...current, promo }));
      promoField.current?.focus();
    } else setProblem(general(result.code));
  }

  /** From the payment a signed-in fan went to at once, back to enter a code. */
  function enterPromo() {
    setWantsDetails(true);
    setPromoOpen(true);
    setStep({ kind: 'details' });
  }

  const close = (
    <Button variant="black" onClick={onClose}>
      {common('close')}
    </Button>
  );
  const per = (interval: Interval) =>
    item === null ? '' : priceText(joinPrice(item, interval), locale);

  let title: string;
  let lede: string | undefined;
  let body: ReactNode;
  let actions: ReactNode;

  if (step.kind === 'result') {
    if (missing) {
      title = t('missingTitle');
      body = <p className={styles.purchaseText}>{t('missing')}</p>;
      actions = close;
    } else if (state === null || outcome === 'waiting') {
      title = checkout('dialog.waitingTitle');
      body = (
        <>
          <p className={styles.purchaseWait} role="status">
            <Spinner /> {checkout('dialog.waiting')}
          </p>
          {slow && <p className={styles.purchaseText}>{checkout('dialog.waitingLong')}</p>}
        </>
      );
      actions = close;
    } else if (outcome === 'member') {
      title = t('doneTitle');
      body = (
        <p className={styles.purchaseText} role="status">
          {t('done', { page: pageName })}
        </p>
      );
      actions =
        manageUrl === null ? (
          close
        ) : (
          <>
            <ButtonLink variant="line" href={manageUrl}>
              {t('manage')}
            </ButtonLink>
            {close}
          </>
        );
    } else {
      title = checkout('dialog.failedTitle', { status: state.status });
      body = <p className={styles.purchaseText}>{checkout('dialog.failed')}</p>;
      actions =
        item === null ? (
          close
        ) : (
          <>
            <Button variant="line" onClick={onClose}>
              {common('close')}
            </Button>
            <Button variant="black" onClick={again}>
              {checkout('dialog.tryAgain')}
            </Button>
          </>
        );
    }
  } else {
    // Every other step has the item: only a return starts without it.
    const joining = item as JoinItem;
    title = t('title');
    lede = t('lede', { tier: joining.name, page: pageName });

    if (step.kind === 'paying') {
      body = (
        <>
          {!details && (
            <p className={styles.joinPromoLater}>
              <TextButton data-promo-open onClick={enterPromo}>
                {t('promoOpen')}
              </TextButton>
            </p>
          )}
          <PaymentStep
            opened={step.checkout}
            onComplete={() => {
              onPaying(step.membershipId);
              setStep({ kind: 'result', membershipId: step.membershipId });
            }}
          />
        </>
      );
      actions = undefined;
    } else if (step.kind === 'problem') {
      body = (
        <p className={styles.purchaseProblem} role="alert">
          {step.message}
        </p>
      );
      actions = (
        <>
          <Button variant="line" onClick={onClose}>
            {common('close')}
          </Button>
          <Button
            variant="black"
            onClick={() => setStep({ kind: 'opening', request: step.request })}
          >
            {checkout('dialog.tryAgain')}
          </Button>
        </>
      );
    } else if (!details) {
      body = (
        <p className={styles.purchaseWait} role="status">
          <Spinner /> {checkout('dialog.preparing')}
        </p>
      );
      actions = undefined;
    } else {
      const busy = step.kind === 'opening';
      const interval = form.interval === 'year' && joining.year !== null ? 'year' : 'month';
      const byTwint = twint && form.pay === 'twint';
      body = (
        <form
          ref={formRef}
          id={formId}
          className={styles.purchaseForm}
          noValidate
          onSubmit={submit}
        >
          {joining.year !== null && (
            <ChipGroup<Interval>
              legend={t('interval')}
              value={interval}
              onChange={(chosen) => edit({ interval: chosen })}
              options={[
                { value: 'month', label: t('perMonth', { price: per('month') }) },
                { value: 'year', label: t('perYear', { price: per('year') }) },
              ]}
            />
          )}
          <div>
            <p className={styles.purchaseTotal} data-join-total>
              {quote === null
                ? t('total', { price: per(interval), interval })
                : quote.trialDays !== null
                  ? t('totalTrial', { days: quote.trialDays, price: per(interval), interval })
                  : t('totalPromo', {
                      price: priceText(promoPrice(joining, interval, quote), locale),
                      list: per(interval),
                      interval,
                    })}
            </p>
            <p className={styles.joinNote}>{t('cancelNote')}</p>
          </div>
          {promoOpen || quote !== null || form.promoCode !== '' ? (
            <div className={styles.joinPromo}>
              <div className={styles.joinPromoRow}>
                <TextField
                  ref={promoField}
                  label={t('promoCode')}
                  error={
                    problems.promo === undefined ? undefined : t(`promoProblems.${problems.promo}`)
                  }
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  maxLength={20}
                  disabled={busy}
                  data-promo-code
                  value={form.promoCode}
                  onChange={(event) => {
                    setQuote(null);
                    edit({ promoCode: event.target.value.toUpperCase() }, 'promo');
                  }}
                />
                <Button
                  variant="line"
                  disabled={busy || checking || form.promoCode.trim() === ''}
                  aria-busy={checking || undefined}
                  data-promo-apply
                  onClick={() => void checkPromo()}
                >
                  {checking && <Spinner />}
                  {t('promoApply')}
                </Button>
              </div>
              {quote !== null && (
                <p className={styles.joinPromoApplied} role="status" data-promo-applied>
                  {quote.trialDays !== null
                    ? t('trialApplied', { code: quote.code, days: quote.trialDays })
                    : t('promoApplied', {
                        code: quote.code,
                        percent: quote.percent ?? 0,
                        months: quote.months === null ? 'forever' : 'some',
                        count: quote.months ?? 0,
                      })}
                </p>
              )}
            </div>
          ) : (
            <p>
              <TextButton
                data-promo-open
                onClick={() => {
                  setPromoOpen(true);
                  window.requestAnimationFrame(() => promoField.current?.focus());
                }}
              >
                {t('promoOpen')}
              </TextButton>
            </p>
          )}
          {twint && (
            <ChipGroup<JoinForm['pay']>
              legend={t('payWith')}
              value={form.pay}
              onChange={(pay) => edit({ pay })}
              options={[
                { value: 'twint', label: t('payTwint') },
                { value: 'checkout', label: t('payOther') },
              ]}
            />
          )}
          {!signedIn && (
            <>
              <TextField
                ref={firstField}
                type="email"
                label={checkout('dialog.email')}
                hint={t('emailHint')}
                error={
                  problems.email === undefined
                    ? undefined
                    : checkout(`problems.email.${problems.email}`)
                }
                autoComplete="email"
                maxLength={254}
                required
                disabled={busy}
                value={form.email}
                onChange={(event) => edit({ email: event.target.value }, 'email')}
              />
              <AgeCheck
                checked={form.ageConfirmed}
                disabled={busy}
                error={problems.age === undefined ? null : checkout('problems.age')}
                onChange={(ageConfirmed) => edit({ ageConfirmed }, 'age')}
              />
            </>
          )}
          {problem !== null && (
            <p className={styles.purchaseProblem} role="alert">
              {problem}
            </p>
          )}
        </form>
      );
      actions = (
        <>
          <Button variant="line" onClick={onClose}>
            {common('cancel')}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="black"
            disabled={busy}
            aria-busy={busy || undefined}
          >
            {busy && <Spinner />}
            {byTwint ? t('toTwint') : checkout('dialog.toPayment')}
          </Button>
        </>
      );
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClosed}
      initialFocusRef={firstField}
      title={title}
      {...(lede === undefined ? {} : { lede })}
      closeLabel={common('close')}
      {...(actions === undefined ? {} : { actions })}
    >
      {body}
    </Dialog>
  );
}
