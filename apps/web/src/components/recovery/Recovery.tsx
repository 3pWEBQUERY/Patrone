'use client';

import { Button, ButtonLink, Dialog, Display, Spinner } from '@aera/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { callApi, type ApiResult } from '../../auth/api';
import { tokenOf } from '../guardian/token';
import { confirmWithStripe } from '../memberships/confirm';
import { MEMBERSHIPS_PATH } from '../library/model';
import type { PaymentToConfirm } from '../memberships/model';
import page from '../onboarding/Onboarding.module.css';
import { useGeneralError } from '../onboarding/steps/common';
import { addressOfHost, pageUrl } from '../page/host';
import { priceText } from '../page/offers';
import { useDay } from '../page/PostCards';
import { PaymentStep } from '../page/Purchasing';
import {
  canPay,
  forgetCheckout,
  isRecoveryReturn,
  isSettled,
  recoveryCall,
  recoveryProblemOf,
  recoveryReturnUrlOf,
  rememberCheckout,
  rememberedCheckout,
  sameAddress,
  withoutRecoveryReturn,
  type PayOutcome,
  type RecoveryAddress,
  type RecoveryCheckout,
  type RecoveryPayView,
  type RecoveryStep,
  type RecoveryView,
  type RememberedCheckout,
} from './model';
import styles from './Recovery.module.css';

/**
 * Payment recovery for the member (BAUPLAN section 21; PRD B-1; F-66):
 * creator, tier, amount and deadline, and the two things the member can do:
 * give a new payment method in the embedded checkout, or try the one the
 * membership has again. Where the bank wants the payment confirmed,
 * Stripe.js asks for it. The page /zahlung shows it for the link of the
 * e-mails; «Mitgliedschaften» shows it in a dialog. The API decides what
 * is open and what paying did.
 */

/** Where the platform lives, for the link to the creator's page. */
export interface Platform {
  readonly domain: string;
  readonly webOrigin: string;
}

/** How paying with a new payment method ended when the member came back from it. */
export type PayTold =
  | { readonly kind: 'outcome'; readonly outcome: PayOutcome }
  | { readonly kind: 'problem'; readonly code: string };

type Loaded =
  | { readonly kind: 'loading' }
  | { readonly kind: 'notFound' }
  | { readonly kind: 'failed'; readonly code: string }
  | { readonly kind: 'ready'; readonly view: RecoveryView; readonly told: PayTold | null };

/** One API call of a recovery, through the link or signed in. */
function recoveryApi<T>(
  address: RecoveryAddress,
  step: RecoveryStep,
  csrfToken: string | undefined,
  input?: Readonly<Record<string, unknown>>,
): Promise<ApiResult<T>> {
  const { path, method, body } = recoveryCall(address, step, input);
  return callApi<T>(path, {
    method,
    ...(body === undefined ? {} : { body }),
    ...(method === 'POST' ? { csrfToken } : {}),
  });
}

/**
 * Reads the recovery; back from a payment method that left the page, it
 * first pays with the checkout the member finished (the worker would do it
 * a few minutes later, with the same idempotency key).
 */
function useLoadedRecovery(
  address: RecoveryAddress | null,
  pendingCheckout: string | null,
  csrfToken: string | undefined,
  attempt: number,
): Loaded {
  const key = address === null ? null : addressKey(address);
  const [answer, setAnswer] = useState<{ key: string; attempt: number; loaded: Loaded } | null>(
    null,
  );
  const latest = useRef(address);
  useEffect(() => {
    latest.current = address;
  });

  useEffect(() => {
    const current = latest.current;
    if (key === null || current === null) return;
    let gone = false;
    void (async () => {
      let told: PayTold | null = null;
      let view: RecoveryView | null = null;
      if (pendingCheckout !== null) {
        const paid = await recoveryApi<RecoveryPayView>(current, 'apply', csrfToken, {
          checkoutId: pendingCheckout,
        });
        forgetCheckout(window.sessionStorage);
        if (paid.ok) {
          view = paid.data.recovery;
          told = { kind: 'outcome', outcome: paid.data.outcome };
        } else told = { kind: 'problem', code: paid.code };
      }
      let loaded: Loaded;
      if (view !== null) loaded = { kind: 'ready', view, told };
      else {
        const read = await recoveryApi<RecoveryView>(current, 'view', csrfToken);
        loaded = read.ok
          ? { kind: 'ready', view: read.data, told }
          : read.status === 404
            ? { kind: 'notFound' }
            : { kind: 'failed', code: read.code };
      }
      if (!gone) setAnswer({ key, attempt, loaded });
    })();
    return () => {
      gone = true;
    };
  }, [key, pendingCheckout, csrfToken, attempt]);

  if (answer === null || answer.key !== key || answer.attempt !== attempt) {
    return { kind: 'loading' };
  }
  return answer.loaded;
}

function addressKey(address: RecoveryAddress): string {
  return address.kind === 'link' ? `link:${address.token}` : `own:${address.subscriptionId}`;
}

/** The checkout kept in this tab, read once, when the page is the checkout's return. */
function readReturn(): RememberedCheckout | null {
  if (typeof window === 'undefined' || !isRecoveryReturn(window.location.href)) return null;
  return rememberedCheckout(window.sessionStorage);
}

function subscribeToHash(changed: () => void): () => void {
  window.addEventListener('hashchange', changed);
  return () => window.removeEventListener('hashchange', changed);
}

function useMoney(): (view: { amount: number; currency: string }) => string {
  const locale = useLocale();
  return (view) => priceText({ amount: view.amount, currency: view.currency }, locale);
}

function useProblemText(): (code: string) => string {
  const t = useTranslations('recovery.problems');
  const general = useGeneralError();
  return (code) => {
    const known = recoveryProblemOf(code);
    return known === null ? general(code) : t(known);
  };
}

// ── The page of the link ──────────────────────────────────────────────

/**
 * /zahlung#token=…: the link of the e-mails, without signing in. The token
 * stays in the fragment; back from a payment method that left the page, it
 * comes from this tab's session storage and goes back into the fragment.
 */
export function RecoveryPage({
  csrfToken,
  platform,
}: {
  csrfToken: string | undefined;
  platform: Platform;
}) {
  const t = useTranslations('recovery');
  const general = useGeneralError();
  const token = useSyncExternalStore(
    subscribeToHash,
    () => tokenOf(window.location.hash),
    () => undefined,
  );
  const [returned] = useState(readReturn);
  const [attempt, setAttempt] = useState(0);

  const address: RecoveryAddress | null =
    typeof token === 'string'
      ? { kind: 'link', token }
      : returned?.address.kind === 'link'
        ? returned.address
        : null;
  const pending =
    returned !== null && address !== null && sameAddress(returned.address, address)
      ? returned.checkoutId
      : null;
  const loaded = useLoadedRecovery(address, pending, csrfToken, attempt);

  // Once back, the address is the link's again: no mark of the return, the token in the fragment.
  const ready = loaded.kind !== 'loading';
  const linkToken = address?.kind === 'link' ? address.token : null;
  useEffect(() => {
    if (!ready || returned === null) return;
    const href = window.location.href;
    if (!isRecoveryReturn(href)) return;
    const path = withoutRecoveryReturn(href).replace(/#.*$/, '');
    const fragment =
      linkToken === null ? '' : `#${new URLSearchParams({ token: linkToken }).toString()}`;
    window.history.replaceState(window.history.state, '', `${path}${fragment}`);
  }, [ready, returned, linkToken]);

  if (token === undefined) return <Waiting />;
  if (address === null || loaded.kind === 'notFound') return <Broken />;
  if (loaded.kind === 'loading') return <Waiting />;
  if (loaded.kind === 'failed') {
    return (
      <>
        <Display second={t('broken.second')}>{t('broken.title')}</Display>
        <p className={page.errorBlock} role="alert">
          {t('loadFailed')} {general(loaded.code)}
        </p>
        <div className={styles.actions}>
          <Button variant="line" size="large" onClick={() => setAttempt((count) => count + 1)}>
            {t('tryAgain')}
          </Button>
        </div>
      </>
    );
  }
  const host = addressOfHost(loaded.view.pageHost, platform);
  return (
    <RecoveryPanel
      address={address}
      csrfToken={csrfToken}
      initial={loaded.view}
      told={loaded.told}
      layout="page"
      pageUrl={host === null ? null : pageUrl(host, platform)}
    />
  );
}

function Waiting() {
  const t = useTranslations('recovery');
  return (
    <p className={page.lede}>
      <Spinner label={t('loading')} />
    </p>
  );
}

function Broken() {
  const t = useTranslations('recovery');
  return (
    <>
      <Display second={t('broken.second')}>{t('broken.title')}</Display>
      <p className={page.lede}>{t('broken.text')}</p>
      <div className={styles.actions}>
        <ButtonLink href={MEMBERSHIPS_PATH} variant="line" size="large">
          {t('memberships')}
        </ButtonLink>
      </div>
    </>
  );
}

// ── The dialog in «Mitgliedschaften» ──────────────────────────────────

/**
 * The recovery of one of the signed-in member's memberships. A button of
 * the card opens it and starts its action at once; back from a payment
 * method that left the page, it pays with the finished checkout.
 */
export function RecoveryDialog({
  subscriptionId,
  csrfToken,
  start,
  pendingCheckout,
  pageUrl: creatorPage,
  onClose,
}: {
  subscriptionId: string;
  csrfToken: string;
  start: 'update' | 'retry' | null;
  pendingCheckout: string | null;
  pageUrl: string | null;
  /** The list reads the membership again: paying may have changed it. */
  onClose: () => void;
}) {
  const t = useTranslations('recovery');
  const common = useTranslations('common');
  const general = useGeneralError();
  const [attempt, setAttempt] = useState(0);
  const address: RecoveryAddress = { kind: 'own', subscriptionId };
  const loaded = useLoadedRecovery(address, pendingCheckout, csrfToken, attempt);

  return (
    <Dialog open onClose={onClose} title={t('dialogTitle')} closeLabel={common('close')}>
      {loaded.kind === 'loading' && (
        <p className={styles.wait} role="status">
          <Spinner /> {t('loading')}
        </p>
      )}
      {loaded.kind === 'notFound' && (
        <p className={styles.problem} role="alert">
          {t('problems.not_found')}
        </p>
      )}
      {loaded.kind === 'failed' && (
        <>
          <p className={styles.problem} role="alert">
            {t('loadFailed')} {general(loaded.code)}
          </p>
          <div className={styles.actions}>
            <Button variant="line" size="small" onClick={() => setAttempt((count) => count + 1)}>
              {t('tryAgain')}
            </Button>
          </div>
        </>
      )}
      {loaded.kind === 'ready' && (
        <RecoveryPanel
          address={address}
          csrfToken={csrfToken}
          initial={loaded.view}
          told={loaded.told}
          layout="dialog"
          start={loaded.told === null ? start : null}
          pageUrl={creatorPage}
        />
      )}
    </Dialog>
  );
}

// ── What both show ────────────────────────────────────────────────────

type Step =
  | { readonly kind: 'idle' }
  | { readonly kind: 'opening' }
  | { readonly kind: 'checkout'; readonly checkout: RecoveryCheckout }
  | { readonly kind: 'paying' }
  | { readonly kind: 'confirming' }
  | { readonly kind: 'checking' };

const IDLE: Step = { kind: 'idle' };

function RecoveryPanel({
  address,
  csrfToken,
  initial,
  told,
  layout,
  start = null,
  pageUrl: creatorPage,
}: {
  address: RecoveryAddress;
  csrfToken: string | undefined;
  initial: RecoveryView;
  told: PayTold | null;
  layout: 'page' | 'dialog';
  start?: 'update' | 'retry' | null;
  pageUrl: string | null;
}) {
  const t = useTranslations('recovery');
  const locale = useLocale();
  const day = useDay();
  const money = useMoney();
  const problemText = useProblemText();
  const [view, setView] = useState(initial);
  const [step, setStep] = useState<Step>(IDLE);
  const [problem, setProblem] = useState<string | null>(() =>
    told === null
      ? null
      : told.kind === 'problem'
        ? problemText(told.code)
        : told.outcome === 'declined'
          ? t('declinedNew')
          : null,
  );
  const heading = useRef<HTMLHeadingElement>(null);
  const checkoutHeading = useRef<HTMLHeadingElement>(null);
  const began = useRef(false);
  const shownStatus = useRef(initial.status);

  const call = <T,>(name: RecoveryStep, input?: Readonly<Record<string, unknown>>) =>
    recoveryApi<T>(address, name, csrfToken, input);

  function failed(code: string, status: number) {
    setProblem(problemText(status === 404 ? 'not_found' : code));
  }

  /** Reads the recovery again; the API asks the provider where the invoice stands. */
  async function reread(): Promise<void> {
    const result = await call<RecoveryView>('view');
    if (result.ok) setView(result.data);
    else failed(result.code, result.status);
  }

  async function confirm(payment: PaymentToConfirm) {
    setStep({ kind: 'confirming' });
    const confirmed = await confirmWithStripe(payment);
    await reread();
    setStep(IDLE);
    if (confirmed === 'failed') setProblem(t('notConfirmed'));
    if (confirmed === 'unavailable') setProblem(t('confirmUnavailable'));
  }

  async function settle(result: ApiResult<RecoveryPayView>, fresh: boolean) {
    if (!result.ok) {
      failed(result.code, result.status);
      // Paid or ended meanwhile: the page says which.
      if (result.code === 'recovery_closed') await reread();
      setStep(IDLE);
      return;
    }
    setView(result.data.recovery);
    const { outcome, recovery } = result.data;
    if (outcome === 'requires_action' && recovery.payment !== null) {
      await confirm(recovery.payment);
      return;
    }
    setStep(IDLE);
    if (outcome === 'declined') setProblem(fresh ? t('declinedNew') : t('declined'));
  }

  async function update() {
    setProblem(null);
    setStep({ kind: 'opening' });
    const result = await call<RecoveryCheckout>('checkout', {
      returnUrl: recoveryReturnUrlOf(window.location.href),
      locale: locale === 'en' ? 'en' : 'de-CH',
    });
    if (!result.ok) {
      failed(result.code, result.status);
      if (result.code === 'recovery_closed') await reread();
      setStep(IDLE);
      return;
    }
    rememberCheckout(window.sessionStorage, { address, checkoutId: result.data.checkoutId });
    setStep({ kind: 'checkout', checkout: result.data });
  }

  async function apply(checkoutId: string) {
    setStep({ kind: 'paying' });
    const result = await call<RecoveryPayView>('apply', { checkoutId });
    forgetCheckout(window.sessionStorage);
    await settle(result, true);
  }

  async function retry() {
    setProblem(null);
    setStep({ kind: 'paying' });
    await settle(await call<RecoveryPayView>('retry'), false);
  }

  async function check() {
    setProblem(null);
    setStep({ kind: 'checking' });
    await reread();
    setStep(IDLE);
  }

  function back() {
    forgetCheckout(window.sessionStorage);
    setStep(IDLE);
  }

  // What came before the panel: a button of the card, or the bank's check after a return.
  const run = useRef({ update, retry, confirm });
  useEffect(() => {
    run.current = { update, retry, confirm };
  });
  useEffect(() => {
    if (began.current) return;
    began.current = true;
    const waiting = told?.kind === 'outcome' && told.outcome === 'requires_action';
    if (waiting && initial.payment !== null) void run.current.confirm(initial.payment);
    else if (start === 'update' && canPay(initial)) void run.current.update();
    else if (start === 'retry' && canPay(initial)) void run.current.retry();
  }, [told, start, initial]);

  // A new state takes the focus to its title, as the template does after a step.
  useEffect(() => {
    if (shownStatus.current === view.status) return;
    shownStatus.current = view.status;
    heading.current?.focus({ preventScroll: false });
  }, [view.status]);

  useEffect(() => {
    if (step.kind === 'checkout') checkoutHeading.current?.focus();
  }, [step.kind]);

  const amount = money(view);
  const busy = step.kind !== 'idle' && step.kind !== 'checkout';
  const inDialog = layout === 'dialog';

  function title(first: string, second: string): ReactNode {
    if (inDialog) {
      return (
        <h3 ref={heading} tabIndex={-1} className={styles.checkoutHead}>
          {first} {second}
        </h3>
      );
    }
    return (
      <Display ref={heading} tabIndex={-1} second={second}>
        {first}
      </Display>
    );
  }

  const lede = (text: string) => <p className={inDialog ? styles.text : page.lede}>{text}</p>;

  const problemLine = problem !== null && (
    <p className={styles.problem} role="alert">
      {problem}
    </p>
  );

  const openPage = creatorPage !== null && (
    <div className={styles.actions}>
      <ButtonLink href={creatorPage} variant={inDialog ? 'line' : 'black'} size="large">
        {t('openPage')}
      </ButtonLink>
    </div>
  );

  let body: ReactNode;
  if (isSettled(view.status)) {
    body = (
      <>
        {title(t('paid.title'), t('paid.second'))}
        {lede(t('paid.lede', { page: view.pageName, tier: view.tierName }))}
        {openPage}
      </>
    );
  } else if (view.status === 'lost') {
    body = (
      <>
        {title(t('lost.title'), t('lost.second'))}
        {lede(t('lost.lede', { page: view.pageName }))}
        {problemLine}
        {openPage}
      </>
    );
  } else if (view.status === 'processing') {
    body = (
      <>
        {title(t('processing.title'), t('processing.second'))}
        {lede(t('processing.lede', { amount, page: view.pageName }))}
        {problemLine}
        <div className={styles.actions}>
          <Button
            variant="line"
            size={inDialog ? 'small' : 'large'}
            loading={step.kind === 'checking'}
            onClick={() => void check()}
          >
            {t('check')}
          </Button>
        </div>
      </>
    );
  } else {
    body = (
      <>
        {!inDialog && title(t('open.title', { page: view.pageName }), t('open.second'))}
        {!inDialog && lede(t('open.lede', { amount, tier: view.tierName }))}
        <dl className={styles.summary} aria-label={t('summary.label')}>
          {inDialog && (
            <>
              <dt>{t('summary.page')}</dt>
              <dd>{view.pageName}</dd>
            </>
          )}
          <dt>{t('summary.tier')}</dt>
          <dd>{view.tierName}</dd>
          <dt>{t('summary.amount')}</dt>
          <dd>{amount}</dd>
          <dt>{t('summary.deadline')}</dt>
          <dd>{t('summary.deadlineValue', { date: day(view.deadline), days: view.daysLeft })}</dd>
        </dl>
        <p className={styles.text}>
          {t('deadlineText', { date: day(view.deadline) })}{' '}
          {view.keepsAccess ? t('access') : t('noAccess')}
        </p>
        {step.kind === 'checkout' ? (
          <>
            <h2 ref={checkoutHeading} tabIndex={-1} className={styles.checkoutHead}>
              {t('checkoutTitle')}
            </h2>
            <p className={styles.text}>{t('checkoutText', { amount })}</p>
            <PaymentStep
              opened={step.checkout}
              onComplete={() => void apply(step.checkout.checkoutId)}
            />
            <div className={styles.actions}>
              <Button variant="line" size="small" onClick={back}>
                {t('back')}
              </Button>
            </div>
          </>
        ) : (
          <>
            {problemLine}
            {step.kind === 'confirming' ? (
              <>
                <p className={styles.text}>{t('confirmText')}</p>
                <p className={styles.wait} role="status">
                  <Spinner /> {t('confirming')}
                </p>
              </>
            ) : busy ? (
              <p className={styles.wait} role="status">
                <Spinner /> {step.kind === 'opening' ? t('opening') : t('paying')}
              </p>
            ) : (
              <div className={styles.actions}>
                {view.payment !== null && (
                  <Button
                    size={inDialog ? 'small' : 'large'}
                    onClick={() => {
                      const payment = view.payment;
                      if (payment !== null) {
                        setProblem(null);
                        void confirm(payment);
                      }
                    }}
                  >
                    {t('confirm')}
                  </Button>
                )}
                <Button
                  variant={view.payment === null ? 'black' : 'line'}
                  size={inDialog ? 'small' : 'large'}
                  onClick={() => void update()}
                >
                  {t('update')}
                </Button>
                <Button
                  variant="line"
                  size={inDialog ? 'small' : 'large'}
                  onClick={() => void retry()}
                >
                  {t('retry')}
                </Button>
              </div>
            )}
          </>
        )}
        {!inDialog && address.kind === 'link' && <p className={styles.note}>{t('note')}</p>}
      </>
    );
  }

  return <div className={inDialog ? styles.inDialog : undefined}>{body}</div>;
}
