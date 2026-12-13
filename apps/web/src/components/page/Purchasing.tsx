'use client';

import { MESSAGE_TEXT_MAX, priceLimits } from '@aera/domain';
import { Button, ButtonLink, Dialog, Icon, Spinner, TextAreaField, TextField } from '@aera/ui';
import type { StripeEmbeddedCheckout } from '@stripe/stripe-js';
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
import { CopyKey } from './CopyKey';
import { fileSizeText, priceText } from './offers';
import { browserSocket, followOrder } from './order-follow';
import {
  asksDetails,
  checkForm,
  choosesAmount,
  currencyOf,
  fieldProblemOf,
  fileDownloadPath,
  guestMayBuy,
  initialForm,
  liveOrderUrl,
  orderPath,
  purchaseProblemOf,
  receiptPath,
  returnedOrder,
  returnUrlOf,
  withoutReturnedOrder,
  type CheckoutOpened,
  type CheckoutRequest,
  type FormProblems,
  type OrderFile,
  type OrderView,
  type PurchaseForm,
  type PurchaseItem,
} from './purchase';
import styles from './Page.module.css';

/**
 * Buying once on a page (BAUPLAN section 19, E-3, E-5, E-6; a paid message
 * of section 24): the buttons of the fan view open one dialog with the
 * details, Stripe's embedded checkout and the result. The page follows the order until it is paid and opens a
 * bought post in place, without a reload (F-16); after TWINT it comes back
 * to the same page and picks the order up again. Only the page on its own
 * host sells: without this provider (the preview in «Mein Bereich», a page
 * not yet live) the buttons stay disabled.
 */

/** How often the page looks at an order itself when the socket is not there. */
const POLL_MS = 5_000;
/** The receipt number follows the booking within moments; looked for up to ten times a second apart. */
const RECEIPT_LOOKS = 10;
const RECEIPT_MS = 1_000;
/** After this long without an answer the dialog explains a cancelled payment. */
const SLOW_MS = 15_000;

interface Purchase {
  /** A new purchase starts a new dialog. */
  readonly key: number;
  /** Null after a return from a payment elsewhere: only the order is known. */
  readonly item: PurchaseItem | null;
  readonly orderId: string | null;
}

/** What the page knows of the order it follows. */
interface OrderSeen {
  readonly orderId: string;
  readonly order: OrderView | null;
  /** Not this browser's order, or no longer there. */
  readonly missing: boolean;
}

interface PurchaseContextValue {
  readonly buy: (item: PurchaseItem) => void;
  /** Posts paid on this visit, the latest last; the list opens each in place. */
  readonly paidPosts: readonly string[];
  /** The post the fan asked to see after paying; each request is a new object. */
  readonly shownPost: { readonly postId: string } | null;
}

const PurchaseContext = createContext<PurchaseContextValue | null>(null);

/** Buying on this page; null where nothing is sold (the preview, a draft). */
export function usePurchase(): PurchaseContextValue | null {
  return useContext(PurchaseContext);
}

const NO_CHANGES = () => () => {};
const readReturnedOrder = () => returnedOrder(window.location.href);
const NO_ORDER = () => null;

export function Purchasing({
  creatorId,
  pageName,
  csrfToken,
  inboxUrl,
  onPaid,
  children,
}: {
  creatorId: string;
  pageName: string;
  /** The signed-in visitor's token; a guest buys with an address (F-55). */
  csrfToken: string | null;
  /**
   * The fan's inbox (Konto › Postfach), where a paid message and its answer
   * are; null in the inbox itself, where the dialog only closes.
   */
  inboxUrl: string | null;
  /** Hears each paid order this page follows, for what it shows to change. */
  onPaid?: (order: OrderView) => void;
  children: ReactNode;
}) {
  // Back from TWINT (F-16): the address names the order until the fan leaves the dialog.
  const returned = useSyncExternalStore(NO_CHANGES, readReturnedOrder, NO_ORDER);
  const [returnLeft, setReturnLeft] = useState(false);
  const [returnOpen, setReturnOpen] = useState(true);
  const [started, setStarted] = useState<Purchase | null>(null);
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [seen, setSeen] = useState<OrderSeen | null>(null);
  const [paidPosts, setPaidPosts] = useState<readonly string[]>([]);
  const [shownPost, setShownPost] = useState<{ readonly postId: string } | null>(null);
  const keys = useRef(0);
  const paid = useRef(onPaid);
  useEffect(() => {
    paid.current = onPaid;
  });
  /** A post to show once the dialog has closed and given focus back. */
  const showAfter = useRef<string | null>(null);

  const back = returned !== null && !returnLeft ? returned : null;
  const purchase: Purchase | null =
    started ?? (back === null ? null : { key: 0, item: null, orderId: back });
  const followed = chosen ?? back;

  useEffect(() => {
    if (followed === null) return;
    const orderId = followed;
    return followOrder({
      open: browserSocket(liveOrderUrl(window.location.href, creatorId, orderId)),
      read: () => callApi<OrderView>(orderPath(creatorId, orderId)),
      onOrder: (order) => {
        setSeen({ orderId, order, missing: false });
        if (order.status === 'paid') paid.current?.(order);
        const { postId } = order;
        if (order.status === 'paid' && postId !== null) {
          setPaidPosts((current) => (current.includes(postId) ? current : [...current, postId]));
        }
      },
      onMissing: () => setSeen({ orderId, order: null, missing: true }),
      pollMs: POLL_MS,
      receiptLooks: RECEIPT_LOOKS,
      receiptMs: RECEIPT_MS,
      setTimer: (run, ms) => window.setTimeout(run, ms),
      clearTimer: (timer) => window.clearTimeout(timer as number),
    });
  }, [creatorId, followed]);

  /** The order stays followed; the address loses it, so a reload asks nothing again. */
  const leaveReturn = useCallback(() => {
    if (back === null) return;
    setReturnLeft(true);
    setChosen((current) => current ?? back);
    window.history.replaceState(
      window.history.state,
      '',
      withoutReturnedOrder(window.location.href),
    );
  }, [back]);

  const buy = useCallback(
    (item: PurchaseItem) => {
      leaveReturn();
      keys.current += 1;
      setStarted({ key: keys.current, item, orderId: null });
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
    const postId = showAfter.current;
    showAfter.current = null;
    if (postId !== null) setShownPost({ postId });
  }, [leaveReturn]);

  const value = useMemo<PurchaseContextValue>(
    () => ({ buy, paidPosts, shownPost }),
    [buy, paidPosts, shownPost],
  );

  return (
    <PurchaseContext.Provider value={value}>
      {children}
      {purchase !== null && (
        <PurchaseDialog
          key={purchase.key}
          purchase={purchase}
          open={started === null ? returnOpen : open}
          creatorId={creatorId}
          pageName={pageName}
          csrfToken={csrfToken}
          inboxUrl={inboxUrl}
          seen={seen !== null && seen.orderId === followed ? seen : null}
          onPaying={setChosen}
          onShowPost={(postId) => {
            showAfter.current = postId;
            close();
          }}
          onClose={close}
          onClosed={closed}
        />
      )}
    </PurchaseContext.Provider>
  );
}

type Step =
  | { readonly kind: 'details' }
  | { readonly kind: 'opening'; readonly request: CheckoutRequest }
  | { readonly kind: 'paying'; readonly opened: CheckoutOpened }
  | { readonly kind: 'result'; readonly orderId: string }
  | { readonly kind: 'problem'; readonly message: string; readonly request: CheckoutRequest };

/** A return from TWINT asks nothing: its order is paid or on its way. */
const NO_FORM: PurchaseForm = {
  amount: '',
  email: '',
  ageConfirmed: false,
  message: '',
  text: '',
};

function firstStep(purchase: Purchase, request: CheckoutRequest | null): Step {
  if (purchase.orderId !== null) return { kind: 'result', orderId: purchase.orderId };
  if (request !== null) return { kind: 'opening', request };
  return { kind: 'details' };
}

function PurchaseDialog({
  purchase,
  open,
  creatorId,
  pageName,
  csrfToken,
  inboxUrl,
  seen,
  onPaying,
  onShowPost,
  onClose,
  onClosed,
}: {
  purchase: Purchase;
  open: boolean;
  creatorId: string;
  pageName: string;
  csrfToken: string | null;
  inboxUrl: string | null;
  seen: OrderSeen | null;
  /** The fan paid in the checkout: the page follows this order from now on. */
  onPaying: (orderId: string) => void;
  onShowPost: (postId: string) => void;
  /** Asks the dialog to close. */
  onClose: () => void;
  /** The dialog has closed. */
  onClosed: () => void;
}) {
  const t = useTranslations('checkout');
  const common = useTranslations('common');
  const general = useGeneralError();
  const locale = useLocale();
  const formId = useId();
  const { item } = purchase;
  const signedIn = csrfToken !== null;
  const details = item !== null && asksDetails(item, signedIn);
  const [form, setForm] = useState<PurchaseForm>(() =>
    item === null ? NO_FORM : initialForm(item),
  );
  const [problems, setProblems] = useState<FormProblems>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [step, setStep] = useState<Step>(() =>
    firstStep(
      purchase,
      // A signed-in fan at a fixed price is asked nothing: the payment opens at once.
      item !== null && !details
        ? requestOf(item, initialForm(item), { signedIn, locale, returnUrl: currentReturnUrl() })
        : null,
    ),
  );
  const [slow, setSlow] = useState(false);
  const alive = useRef(true);
  /** The step whose checkout was asked for; React may run an effect twice. */
  const asked = useRef<Step | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  /** The form's first field takes the focus when the dialog opens on it. */
  const firstField = useRef<HTMLInputElement>(null);
  /** A message's text is its first field. */
  const textField = useRef<HTMLTextAreaElement>(null);
  const itemKind = item?.kind ?? 'post';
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
    void callApi<CheckoutOpened>(`/v1/creators/${creatorId}/checkout`, {
      method: 'POST',
      body: request,
      ...(csrfToken === null ? {} : { csrfToken }),
    }).then((result) => {
      if (!alive.current) return;
      if (result.ok) {
        setStep({ kind: 'paying', opened: result.data });
        return;
      }
      const field = details ? fieldProblemOf(result.code) : null;
      if (field !== null) {
        focusError.current = true;
        setProblems(field);
        setStep({ kind: 'details' });
        return;
      }
      const whole = purchaseProblemOf(result.code);
      const message =
        whole === null ? general(result.code) : t(`problems.${whole}`, { kind: itemKind });
      if (details) {
        setProblem(message);
        setStep({ kind: 'details' });
      } else setStep({ kind: 'problem', message, request });
    });
  }, [step, creatorId, csrfToken, details, general, t, itemKind]);

  useEffect(() => {
    if (!focusError.current) return;
    focusError.current = false;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  });

  const order = step.kind === 'result' && seen?.orderId === step.orderId ? seen.order : null;
  const missing = step.kind === 'result' && seen?.orderId === step.orderId && seen.missing;
  const waiting = step.kind === 'result' && !missing && (order === null || order.status === 'open');

  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setSlow(true), SLOW_MS);
    return () => window.clearTimeout(timer);
  }, [waiting]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (item === null || step.kind !== 'details') return;
    const checked = checkForm(item, form, { signedIn, locale, returnUrl: currentReturnUrl() });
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
    const request = requestOf(item, form, { signedIn, locale, returnUrl: currentReturnUrl() });
    if (request !== null) setStep({ kind: 'opening', request });
  }

  function edit(change: Partial<PurchaseForm>, clears: keyof FormProblems) {
    setForm((current) => ({ ...current, ...change }));
    setProblems(({ [clears]: _gone, ...rest }) => rest);
  }

  const kind = item?.kind ?? order?.kind ?? 'post';
  const money = (amount: number, currency: string) => priceText({ amount, currency }, locale);
  const close = (
    <Button variant="black" onClick={onClose}>
      {common('close')}
    </Button>
  );

  let title: string;
  let lede: string | undefined;
  let body: ReactNode;
  let actions: ReactNode;

  if (step.kind === 'result') {
    if (missing) {
      title = t('dialog.missingTitle');
      body = <p className={styles.purchaseText}>{t('dialog.missing')}</p>;
      actions = close;
    } else if (order === null || order.status === 'open') {
      title = t('dialog.waitingTitle');
      body = (
        <>
          <p className={styles.purchaseWait} role="status">
            <Spinner /> {t('dialog.waiting')}
          </p>
          {slow && <p className={styles.purchaseText}>{t('dialog.waitingLong')}</p>}
        </>
      );
      actions = close;
    } else if (order.status === 'processing') {
      title = t('dialog.processingTitle');
      body = (
        <p className={styles.purchaseText} role="status">
          {t('dialog.processing', { kind })}
        </p>
      );
      actions = close;
    } else if (order.status === 'paid') {
      title = t('dialog.doneTitle', { kind });
      const postId = order.postId;
      body = (
        <>
          <p className={styles.purchaseText} role="status">
            {t('dialog.done', { kind })}
          </p>
          {order.files.length > 0 && <BoughtFiles creatorId={creatorId} files={order.files} />}
          {order.licenseKey !== null && <LicenseKey value={order.licenseKey} />}
          {order.receiptNumber !== null && (
            <p className={styles.purchaseReceipt}>
              <a href={receiptPath(creatorId, order.id)}>
                <Icon name="file" />
                {t('dialog.receipt')}
              </a>
            </p>
          )}
        </>
      );
      if (postId !== null) {
        actions = (
          <>
            <Button variant="line" onClick={onClose}>
              {common('close')}
            </Button>
            <Button variant="black" onClick={() => onShowPost(postId)}>
              {t('dialog.showPost')}
            </Button>
          </>
        );
      } else if (order.kind === 'message' && inboxUrl !== null) {
        // The answer comes to the fan's inbox, on the platform's host.
        actions = (
          <>
            <Button variant="line" onClick={onClose}>
              {common('close')}
            </Button>
            <ButtonLink variant="black" href={inboxUrl}>
              {t('dialog.toInbox')}
            </ButtonLink>
          </>
        );
      } else actions = close;
    } else {
      title = t('dialog.failedTitle', { status: order.status });
      body = <p className={styles.purchaseText}>{t('dialog.failed')}</p>;
      actions =
        item === null ? (
          close
        ) : (
          <>
            <Button variant="line" onClick={onClose}>
              {common('close')}
            </Button>
            <Button variant="black" onClick={again}>
              {t('dialog.tryAgain')}
            </Button>
          </>
        );
    }
  } else {
    // Every other step has the item: only a return starts without it.
    const bought = item as PurchaseItem;
    const name =
      bought.kind === 'product' ? bought.name : bought.kind === 'post' ? (bought.title ?? '') : '';
    title = t('dialog.title', { kind: bought.kind, name });
    lede =
      bought.kind === 'post' && bought.title === null
        ? t('dialog.ledeUntitled', { page: pageName })
        : t('dialog.lede', { kind: bought.kind, name, page: pageName });

    if (step.kind === 'paying') {
      body = (
        <PaymentStep
          opened={step.opened}
          onComplete={() => {
            onPaying(step.opened.orderId);
            setStep({ kind: 'result', orderId: step.opened.orderId });
          }}
        />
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
            {t('dialog.tryAgain')}
          </Button>
        </>
      );
    } else if (!details) {
      body = (
        <p className={styles.purchaseWait} role="status">
          <Spinner /> {t('dialog.preparing')}
        </p>
      );
      actions = undefined;
    } else {
      const busy = step.kind === 'opening';
      const currency = currencyOf(bought);
      body = (
        <form
          ref={formRef}
          id={formId}
          className={styles.purchaseForm}
          noValidate
          onSubmit={submit}
        >
          {bought.kind === 'message' && (
            <TextAreaField
              ref={textField}
              label={t('dialog.text')}
              hint={t('dialog.textHint', { max: MESSAGE_TEXT_MAX, page: pageName })}
              error={
                problems.text === undefined
                  ? undefined
                  : t(`problems.text.${problems.text}`, { max: MESSAGE_TEXT_MAX })
              }
              rows={5}
              required
              disabled={busy}
              value={form.text}
              onChange={(event) => edit({ text: event.target.value }, 'text')}
            />
          )}
          {choosesAmount(bought) ? (
            <TextField
              ref={firstField}
              label={t('dialog.amount', { kind: bought.kind === 'tip' ? 'tip' : 'other' })}
              hint={
                bought.kind === 'tip'
                  ? t('dialog.amountTip', {
                      min: money(priceLimits(currency).min, currency),
                      max: money(priceLimits(currency).max, currency),
                    })
                  : t('dialog.amountMin', { price: money(bought.price.amount, currency) })
              }
              error={
                problems.amount === undefined
                  ? undefined
                  : t(`problems.amount.${problems.amount}`, {
                      min: money(
                        problems.amount === 'below_minimum' && bought.kind !== 'tip'
                          ? bought.price.amount
                          : priceLimits(currency).min,
                        currency,
                      ),
                      max: money(priceLimits(currency).max, currency),
                    })
              }
              prefix={currency}
              inputMode="decimal"
              autoComplete="off"
              required
              disabled={busy}
              value={form.amount}
              onChange={(event) => edit({ amount: event.target.value }, 'amount')}
            />
          ) : (
            bought.kind !== 'tip' && (
              <div>
                <p className={styles.purchaseTotal}>
                  {t('dialog.total', { price: money(bought.price.amount, currency) })}
                </p>
                {bought.kind === 'message' && (
                  <p className={styles.purchaseDeadline}>
                    {t('dialog.deadline', { hours: bought.deadlineHours, page: pageName })}
                  </p>
                )}
              </div>
            )
          )}
          {!signedIn && guestMayBuy(bought) && (
            <>
              <TextField
                ref={choosesAmount(bought) ? null : firstField}
                type="email"
                label={t('dialog.email')}
                hint={t('dialog.emailHint')}
                error={
                  problems.email === undefined ? undefined : t(`problems.email.${problems.email}`)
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
                error={problems.age === undefined ? null : t('problems.age')}
                onChange={(ageConfirmed) => edit({ ageConfirmed }, 'age')}
              />
            </>
          )}
          {bought.kind === 'tip' && (
            <TextField
              label={t('dialog.message')}
              hint={t('dialog.messageHint', { max: bought.messageMaxLength, page: pageName })}
              error={
                problems.message === undefined
                  ? undefined
                  : t(`problems.message.${problems.message}`, { max: bought.messageMaxLength })
              }
              maxLength={bought.messageMaxLength}
              autoComplete="off"
              disabled={busy}
              value={form.message}
              onChange={(event) => edit({ message: event.target.value }, 'message')}
            />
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
            {t('dialog.toPayment')}
          </Button>
        </>
      );
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClosed}
      initialFocusRef={item?.kind === 'message' ? textField : firstField}
      title={title}
      {...(lede === undefined ? {} : { lede })}
      closeLabel={common('close')}
      {...(actions === undefined ? {} : { actions })}
    >
      {body}
    </Dialog>
  );
}

/** The page the fan comes back to after a payment elsewhere. */
function currentReturnUrl(): string {
  return typeof window === 'undefined' ? '' : returnUrlOf(window.location.href);
}

function requestOf(
  item: PurchaseItem,
  form: PurchaseForm,
  context: { readonly signedIn: boolean; readonly locale: string; readonly returnUrl: string },
): CheckoutRequest | null {
  const checked = checkForm(item, form, context);
  return checked.ok ? checked.request : null;
}

/** «Ich bin mindestens 16 Jahre alt.» for a guest (proposal F-14); joining asks it too. */
export function AgeCheck({
  checked,
  disabled,
  error,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  error: string | null;
  onChange: (checked: boolean) => void;
}) {
  const t = useTranslations('checkout');
  const errorId = useId();
  return (
    <div className={styles.purchaseCheckField}>
      <label className={styles.purchaseCheck}>
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          required
          aria-invalid={error !== null || undefined}
          aria-describedby={error === null ? undefined : errorId}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span>{t('dialog.age')}</span>
      </label>
      {error !== null && (
        <p id={errorId} className={styles.purchaseFieldError}>
          {error}
        </p>
      )}
    </div>
  );
}

/** What Stripe.js needs to show the embedded checkout. */
export interface EmbeddedCheckout {
  readonly publishableKey: string;
  readonly clientSecret: string;
}

/**
 * Stripe's embedded checkout in the dialog, for a purchase or a membership.
 * Stripe.js loads only here, when a fan pays, not with every page view.
 */
export function PaymentStep({
  opened,
  onComplete,
}: {
  opened: EmbeddedCheckout;
  onComplete: () => void;
}) {
  const t = useTranslations('checkout');
  const mount = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  const completed = useRef(onComplete);

  useEffect(() => {
    completed.current = onComplete;
  });

  useEffect(() => {
    let gone = false;
    let checkout: StripeEmbeddedCheckout | null = null;
    void (async () => {
      try {
        const { loadStripe } = await import('@stripe/stripe-js/pure');
        if (gone) return;
        const stripe = await loadStripe(opened.publishableKey);
        if (gone) return;
        if (stripe === null) throw new Error('Stripe.js is not available');
        const made = await stripe.createEmbeddedCheckoutPage({
          clientSecret: opened.clientSecret,
          onComplete: () => completed.current(),
        });
        if (gone || mount.current === null) {
          made.destroy();
          return;
        }
        checkout = made;
        made.mount(mount.current);
        setState('ready');
      } catch {
        if (!gone) setState('failed');
      }
    })();
    return () => {
      gone = true;
      checkout?.destroy();
    };
  }, [opened, attempt]);

  return (
    <>
      {state === 'loading' && (
        <p className={styles.purchaseWait} role="status">
          <Spinner /> {t('dialog.preparing')}
        </p>
      )}
      {state === 'failed' && (
        <div className={styles.purchaseFailed}>
          <p className={styles.purchaseProblem} role="alert">
            {t('dialog.loadFailed')}
          </p>
          <Button
            variant="line"
            size="small"
            onClick={() => {
              setState('loading');
              setAttempt((current) => current + 1);
            }}
          >
            {t('dialog.tryAgain')}
          </Button>
        </div>
      )}
      <div
        ref={mount}
        className={styles.checkout}
        role="group"
        aria-label={t('dialog.paymentLabel')}
      />
    </>
  );
}

/** The files of a bought product, each to download through the access check. */
function BoughtFiles({ creatorId, files }: { creatorId: string; files: readonly OrderFile[] }) {
  const t = useTranslations('checkout');
  const locale = useLocale();
  const headingId = useId();
  return (
    <section className={styles.purchaseBlock} aria-labelledby={headingId}>
      <h3 id={headingId}>{t('dialog.files')}</h3>
      <ul className={styles.purchaseFiles}>
        {files.map((file) => (
          <li key={file.mediaId}>
            <Icon name="file" />
            <span>
              {file.fileName}, {fileSizeText(file.byteSize, locale)}
            </span>
            <ButtonLink
              variant="line"
              size="small"
              href={fileDownloadPath(creatorId, file.mediaId)}
              aria-label={t('dialog.downloadLabel', { file: file.fileName })}
            >
              {t('dialog.download')}
            </ButtonLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A product's licence key, to copy or select by hand. */
function LicenseKey({ value }: { value: string }) {
  const t = useTranslations('checkout');
  const headingId = useId();
  return (
    <section className={styles.purchaseBlock} aria-labelledby={headingId}>
      <h3 id={headingId}>{t('dialog.licenseKey')}</h3>
      <CopyKey value={value} className={styles.purchaseKey} />
    </section>
  );
}
