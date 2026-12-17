'use client';

import { addMonths } from '@aera/domain';
import {
  Badge,
  Button,
  ChipGroup,
  Dialog,
  DialogSpacer,
  EmptyState,
  Icon,
  Spinner,
  ToastProvider,
  useToast,
  type BadgeTone,
} from '@aera/ui';
import { useLocale, useTranslations } from 'next-intl';
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from 'react';
import { callApi } from '../../auth/api';
import { useGeneralError } from '../onboarding/steps/common';
import { priceText } from '../page/offers';
import { useDay } from '../page/PostCards';
import { RefundList, RefundState } from '../library/Refunds';
import {
  isRecoveryReturn,
  rememberedCheckout,
  withoutRecoveryReturn,
  type RememberedCheckout,
} from '../recovery/model';
import { RecoveryDialog } from '../recovery/Recovery';
import { confirmWithStripe } from './confirm';
import {
  actionPath,
  actionProblemOf,
  CANCEL_REASONS,
  chosenPlan,
  firstChoice,
  membershipCreditNotePath,
  membershipReceiptPath,
  membershipState,
  MY_MEMBERSHIPS_API,
  offerPath,
  PAUSE_MONTHS,
  paymentsPath,
  planKey,
  planPrice,
  plansPath,
  splitMemberships,
  withMembership,
  type ActionAnswer,
  type CancelReason,
  type MembershipPayment,
  type MembershipState,
  type MyMembership,
  type MyMembershipsView,
  type PauseMonths,
  type PaymentToConfirm,
  type PlanChoice,
  type RetentionOffer,
} from './model';
import styles from './Memberships.module.css';

/**
 * «Mitgliedschaften» in the fan area (BAUPLAN section 20; PRD F-5, B-2,
 * B-3): every membership with its next payment and payment method, and
 * what the member may do with it, each in two clicks (F-60 to F-62):
 * pause, change the tier, cancel with a reason that may bring an offer.
 * A planned pause, a planned change and a cancellation can be taken back.
 * Where the bank wants the member to confirm a payment (3-D Secure),
 * Stripe.js asks for it and the membership is read again afterwards.
 * Receipts come per paid invoice (F-64). The API decides what is allowed.
 */

export interface MembershipsProps {
  readonly initial: MyMembershipsView;
  /** The link to each creator's page, by creator id. */
  readonly pageUrls: Readonly<Record<string, string>>;
  readonly csrfToken: string;
}

export function Memberships(props: MembershipsProps) {
  const common = useTranslations('common');
  return (
    <ToastProvider undoLabel={common('undo')} undoneMessage={common('undone')}>
      <MembershipList {...props} />
    </ToastProvider>
  );
}

type Opened = {
  readonly kind: 'pause' | 'endPause' | 'change' | 'cancel';
  readonly id: string;
} | null;

/** «Zahlung nachholen» (section 21): what a button asked for, or the checkout the member came back from. */
interface Recovering {
  readonly key: number;
  readonly id: string;
  readonly start: 'update' | 'retry' | null;
  readonly pending: string | null;
}

/** The checkout of a recovery this tab came back from (TWINT), read once. */
function readOwnReturn(): RememberedCheckout | null {
  if (typeof window === 'undefined' || !isRecoveryReturn(window.location.href)) return null;
  const remembered = rememberedCheckout(window.sessionStorage);
  return remembered?.address.kind === 'own' ? remembered : null;
}

const NO_CHANGES = () => () => {};
const ON_CLIENT = () => true;
const ON_SERVER = () => false;

/** What a finished action tells the member, and how to take it back. */
interface Told {
  readonly message: string;
  readonly undo?: () => void;
}

/** A payment the bank wants the member to confirm, and what to say once it is through. */
interface Paying {
  readonly key: number;
  readonly id: string;
  readonly payment: PaymentToConfirm;
  readonly told: Told;
}

type Send = (
  id: string,
  path: string,
  method: 'POST' | 'DELETE',
  body: unknown,
  tell: (after: MyMembership) => Told | null,
) => Promise<string | null>;

function useProblemText(): (code: string) => string {
  const t = useTranslations('fanArea.memberships.problems');
  const general = useGeneralError();
  return (code) => {
    const known = actionProblemOf(code);
    return known === null ? general(code) : t(known);
  };
}

function useMoney(): (plan: { amount: number; currency: string }) => string {
  const locale = useLocale();
  return (plan) => priceText(planPrice(plan), locale);
}

function headingIdOf(id: string): string {
  return `membership-${id}`;
}

/** Brings focus back to a membership when the button that had it is gone. */
function focusIfLost(id: string) {
  const active = document.activeElement;
  if (active !== null && active !== document.body) return;
  document.getElementById(headingIdOf(id))?.focus();
}

function MembershipList({ initial, pageUrls, csrfToken }: MembershipsProps) {
  const t = useTranslations('fanArea.memberships');
  const toast = useToast();
  const day = useDay();
  const problemText = useProblemText();
  const [list, setList] = useState(initial.memberships);
  const [opened, setOpened] = useState<Opened>(null);
  const [paying, setPaying] = useState<Paying | null>(null);
  const [recovering, setRecovering] = useState<Recovering | null>(null);
  const [returned] = useState(readOwnReturn);
  const [returnClosed, setReturnClosed] = useState(false);
  // The return's dialog opens once the page is hydrated: the server knows nothing of it.
  const hydrated = useSyncExternalStore(NO_CHANGES, ON_CLIENT, ON_SERVER);
  const [busy, setBusy] = useState<string | null>(null);
  const [problems, setProblems] = useState<Readonly<Record<string, string>>>({});
  const keys = useRef(0);
  /** A membership whose button went away with its action. */
  const refocus = useRef<string | null>(null);

  useEffect(() => {
    if (refocus.current === null) return;
    focusIfLost(refocus.current);
    refocus.current = null;
  });

  // Back from a payment method that left the page: the address loses the mark, the dialog pays.
  useEffect(() => {
    const href = window.location.href;
    if (isRecoveryReturn(href)) {
      window.history.replaceState(window.history.state, '', withoutRecoveryReturn(href));
    }
  }, []);

  const update = (changed: MyMembership) => setList((current) => withMembership(current, changed));

  const showProblem = (id: string, text: string | null) =>
    setProblems((current) =>
      text === null
        ? Object.fromEntries(Object.entries(current).filter(([key]) => key !== id))
        : { ...current, [id]: text },
    );

  /** Runs an action; a payment the bank wants confirmed opens its own dialog. */
  const send: Send = async (id, path, method, body, tell) => {
    const result = await callApi<ActionAnswer>(path, {
      method,
      csrfToken,
      ...(body === undefined ? {} : { body }),
    });
    if (!result.ok) return problemText(result.code);
    update(result.data.membership);
    showProblem(id, null);
    const told = tell(result.data.membership);
    if (result.data.payment !== null) {
      keys.current += 1;
      setPaying({
        key: keys.current,
        id,
        payment: result.data.payment,
        told: told ?? { message: t('changeDialog.pending') },
      });
      return null;
    }
    if (told !== null) toast.show(told.message, told.undo === undefined ? {} : { undo: told.undo });
    return null;
  };

  /** Takes something back from a toast; only a problem is told. */
  const takeBack = (id: string, path: string) => () => {
    void (async () => {
      const result = await callApi<ActionAnswer>(path, { method: 'DELETE', csrfToken });
      if (!result.ok) {
        toast.show(problemText(result.code));
        return;
      }
      update(result.data.membership);
    })();
  };

  /** A one-click action on the card: taking something back, or a payment to confirm. */
  async function quick(
    id: string,
    path: string,
    method: 'POST' | 'DELETE',
    tell: (after: MyMembership) => Told | null,
  ) {
    if (busy !== null) return;
    setBusy(id);
    showProblem(id, null);
    const problem = await send(id, path, method, undefined, tell);
    setBusy(null);
    refocus.current = id;
    if (problem !== null) showProblem(id, problem);
  }

  const quickActions: QuickActions = {
    liftPause: (m) =>
      quick(m.id, actionPath(m.id, 'pause'), 'DELETE', () => ({ message: t('liftDone') })),
    takeBackChange: (m) =>
      quick(m.id, actionPath(m.id, 'change'), 'DELETE', () => ({ message: t('takeBackDone') })),
    undoCancel: (m) =>
      quick(m.id, actionPath(m.id, 'cancel'), 'DELETE', () => ({ message: t('undoDone') })),
    confirmPending: (m) =>
      quick(m.id, actionPath(m.id, 'refresh'), 'POST', (after) =>
        after.pending === null
          ? { message: t('changeDialog.doneNow', { tier: after.tierName }) }
          : { message: t('changeDialog.pending') },
      ),
  };

  /** Reads the list again once «Zahlung nachholen» closes: paying may have changed the membership. */
  async function reload() {
    const result = await callApi<MyMembershipsView>(MY_MEMBERSHIPS_API);
    if (result.ok) setList(result.data.memberships);
  }

  const backFrom =
    hydrated &&
    !returnClosed &&
    returned !== null &&
    returned.address.kind === 'own' &&
    list.some((m) => returned.address.kind === 'own' && m.id === returned.address.subscriptionId)
      ? {
          key: 0,
          id: returned.address.subscriptionId,
          start: null,
          pending: returned.checkoutId,
        }
      : null;
  const recovery: Recovering | null = recovering ?? backFrom;

  const { running, ended } = splitMemberships(list);
  const current = opened === null ? undefined : list.find((m) => m.id === opened.id);
  const close = () => {
    if (opened !== null) focusIfLost(opened.id);
    setOpened(null);
  };

  if (list.length === 0) {
    return (
      <div className={styles.list}>
        <EmptyState title={t('emptyTitle')}>{t('emptyText')}</EmptyState>
      </div>
    );
  }

  const card = (membership: MyMembership, level: 'h2' | 'h3') => (
    <MembershipCard
      key={membership.id}
      membership={membership}
      level={level}
      pageUrl={pageUrls[membership.creatorId] ?? null}
      busy={busy === membership.id}
      problem={problems[membership.id] ?? null}
      onOpen={(kind) => setOpened({ kind, id: membership.id })}
      onRecover={(start) => {
        keys.current += 1;
        setReturnClosed(true);
        setRecovering({ key: keys.current, id: membership.id, start, pending: null });
      }}
      quick={quickActions}
    />
  );

  return (
    <>
      {running.length > 0 && <div className={styles.list}>{running.map((m) => card(m, 'h2'))}</div>}
      {ended.length > 0 && (
        <section className={styles.ended} aria-labelledby="memberships-ended">
          <h2 id="memberships-ended">{t('endedTitle')}</h2>
          <p>{t('endedSub')}</p>
          <div className={styles.list}>{ended.map((m) => card(m, 'h3'))}</div>
        </section>
      )}
      {current !== undefined && opened?.kind === 'pause' && (
        <PauseDialog
          membership={current}
          onClose={close}
          onConfirm={(months) =>
            send(current.id, actionPath(current.id, 'pause'), 'POST', { months }, (after) => ({
              message: t('pauseDialog.done', { from: dayOf(after.pause?.at) }),
              ...(after.actions.endPause === 'lift'
                ? { undo: takeBack(after.id, actionPath(after.id, 'pause')) }
                : {}),
            }))
          }
        />
      )}
      {current !== undefined && opened?.kind === 'endPause' && (
        <EndPauseDialog
          membership={current}
          onClose={close}
          onConfirm={() =>
            send(current.id, actionPath(current.id, 'pause'), 'DELETE', undefined, () => ({
              message: t('endPauseDialog.done'),
            }))
          }
        />
      )}
      {current !== undefined && opened?.kind === 'change' && (
        <ChangeDialog
          membership={current}
          onClose={close}
          onConfirm={(plan) =>
            send(
              current.id,
              actionPath(current.id, 'change'),
              'POST',
              { tierId: plan.tierId, interval: plan.interval },
              (after) => changeTold(after),
            )
          }
        />
      )}
      {current !== undefined && opened?.kind === 'cancel' && (
        <CancelDialog
          membership={current}
          onClose={close}
          onCancel={(reason, declined) =>
            send(
              current.id,
              actionPath(current.id, 'cancel'),
              'POST',
              { reason, declined },
              (after) =>
                after.cancelAt === null || after.status === 'canceled' || after.status === 'expired'
                  ? { message: t('cancelDialog.doneNow') }
                  : {
                      message: t('cancelDialog.done', { date: dayOf(after.cancelAt) }),
                      ...(after.actions.undoCancel
                        ? { undo: takeBack(after.id, actionPath(after.id, 'cancel')) }
                        : {}),
                    },
            )
          }
          onAccept={(reason, offer) =>
            send(
              current.id,
              actionPath(current.id, 'offer'),
              'POST',
              { reason, kind: offer.kind, months: 1 },
              () => ({ message: t('cancelDialog.accepted') }),
            )
          }
        />
      )}
      {recovery !== null && (
        <RecoveryDialog
          key={recovery.key}
          subscriptionId={recovery.id}
          csrfToken={csrfToken}
          start={recovery.start}
          pendingCheckout={recovery.pending}
          pageUrl={pageUrlOf(recovery.id)}
          onClose={() => {
            focusIfLost(recovery.id);
            setRecovering(null);
            setReturnClosed(true);
            void reload();
          }}
        />
      )}
      {paying !== null && (
        <PaymentDialog
          key={paying.key}
          paying={paying}
          csrfToken={csrfToken}
          onSettled={(after) => {
            if (after !== null) update(after);
            toast.show(
              paying.told.message,
              paying.told.undo === undefined ? {} : { undo: paying.told.undo },
            );
          }}
          onFailed={(after) => {
            if (after !== null) update(after);
          }}
          onClose={() => {
            focusIfLost(paying.id);
            setPaying(null);
          }}
        />
      )}
    </>
  );

  function changeTold(after: MyMembership): Told {
    if (after.change !== null) {
      return {
        message: t('changeDialog.doneLater', {
          tier: after.change.tierName,
          date: dayOf(after.change.at),
        }),
        ...(after.actions.takeBackChange
          ? { undo: takeBack(after.id, actionPath(after.id, 'change')) }
          : {}),
      };
    }
    return {
      message: t('changeDialog.doneNow', { tier: after.pending?.tierName ?? after.tierName }),
    };
  }

  function dayOf(iso: string | null | undefined): string {
    return iso === null || iso === undefined ? '' : day(iso);
  }

  function pageUrlOf(id: string): string | null {
    const membership = list.find((m) => m.id === id);
    return membership === undefined ? null : (pageUrls[membership.creatorId] ?? null);
  }
}

// ── One membership ────────────────────────────────────────────────────

interface QuickActions {
  readonly liftPause: (membership: MyMembership) => Promise<void>;
  readonly takeBackChange: (membership: MyMembership) => Promise<void>;
  readonly undoCancel: (membership: MyMembership) => Promise<void>;
  readonly confirmPending: (membership: MyMembership) => Promise<void>;
}

const TONES: Record<MembershipState, BadgeTone> = {
  active: 'live',
  canceling: 'warn',
  pause_planned: 'default',
  paused: 'off',
  past_due: 'warn',
  incomplete: 'draft',
  ended: 'off',
};

function MembershipCard({
  membership,
  level: Heading,
  pageUrl,
  busy,
  problem,
  onOpen,
  onRecover,
  quick,
}: {
  membership: MyMembership;
  level: 'h2' | 'h3';
  pageUrl: string | null;
  busy: boolean;
  problem: string | null;
  onOpen: (kind: 'pause' | 'endPause' | 'change' | 'cancel') => void;
  onRecover: (start: 'update' | 'retry') => void;
  quick: QuickActions;
}) {
  const t = useTranslations('fanArea.memberships');
  const r = useTranslations('recovery');
  const day = useDay();
  const money = useMoney();
  const state = membershipState(membership);
  const { actions } = membership;
  const headingId = headingIdOf(membership.id);
  const perInterval = (plan: {
    amount: number;
    currency: string;
    interval: MyMembership['interval'];
  }) => t('price', { price: money(plan), interval: plan.interval });

  const facts: ReactNode[] = [];
  // The page goes offline (section 20a) or its tier was deleted (F-63): said
  // first, and nothing more is charged.
  const runsOut = membership.pageClosing || membership.tierClosing;
  if (membership.pageClosing) facts.push(t('pageClosing', { page: membership.pageName }));
  else if (membership.tierClosing) {
    facts.push(t('tierClosing', { page: membership.pageName, tier: membership.tierName }));
  }
  const next = runsOut ? null : membership.nextPayment;
  // F-92 point 3: in a trial the next payment is the first one.
  if (membership.trial !== null) {
    facts.push(t('trialRuns', { date: day(membership.trial.until) }));
  }
  // F-92 point 4: the creator gave a month; the next payment is moved.
  if (membership.gift !== null) {
    facts.push(t('giftRuns', { page: membership.pageName, date: day(membership.gift.until) }));
  }
  if (next !== null) {
    facts.push(
      membership.trial !== null
        ? t('firstPayment', { date: day(next.at), price: perInterval(next) })
        : next.discountPercent === null
          ? t('next', { date: day(next.at), price: perInterval(next) })
          : t('nextDiscount', {
              date: day(next.at),
              price: perInterval(next),
              percent: next.discountPercent,
            }),
    );
  }
  if (membership.paymentMethod !== null && state !== 'ended') {
    facts.push(t('method', { method: methodName(membership.paymentMethod) }));
  }
  if (state === 'canceling' && membership.cancelAt !== null) {
    facts.push(t('endsOn', { date: day(membership.cancelAt) }));
  } else if (runsOut && membership.periodEnd !== null && state !== 'ended') {
    // Until the run cancels it, the end of the paid period is the latest end.
    facts.push(t('closingEnds', { date: day(membership.periodEnd) }));
  }
  if (state === 'pause_planned' && membership.pause !== null) {
    facts.push(
      membership.pause.resumeAt === null
        ? t('pausedOpen')
        : t('pausePlanned', {
            from: day(membership.pause.at),
            until: day(membership.pause.resumeAt),
          }),
    );
  }
  if (state === 'paused') {
    const resumeAt = membership.pause?.resumeAt ?? null;
    facts.push(resumeAt === null ? t('pausedOpen') : t('pausedUntil', { date: day(resumeAt) }));
  }
  const { recovery } = membership;
  if (recovery !== null) {
    facts.push(r('card.due', { amount: money(recovery), date: day(recovery.deadline) }));
    facts.push(recovery.keepsAccess ? r('access') : r('noAccess'));
  } else if (state === 'past_due') facts.push(t('pastDue'));
  if (state === 'incomplete') facts.push(t('incompleteText'));
  if (membership.change !== null) {
    facts.push(
      t('changeAt', {
        date: day(membership.change.at),
        tier: membership.change.tierName,
        price: perInterval(membership.change),
      }),
    );
  }
  if (membership.pending !== null) {
    facts.push(
      t('pendingChange', {
        tier: membership.pending.tierName,
        date: day(membership.pending.until),
      }),
    );
  }
  if (membership.discount !== null) {
    facts.push(
      t('discountRuns', {
        percent: membership.discount.percent,
        date: day(membership.discount.until),
      }),
    );
  }
  if (membership.promo !== null) {
    const { code, percent, until } = membership.promo;
    facts.push(
      until === null
        ? t('promoForever', { code, percent })
        : t('promoRuns', { code, percent, date: day(until) }),
    );
  }
  if (state === 'ended') {
    const endedAt = membership.endedAt ?? membership.cancelAt;
    if (endedAt !== null) facts.push(t('endedOn', { date: day(endedAt) }));
  }

  const buttons: ReactNode[] = [];
  const quickButton = (label: string, run: () => Promise<void>) => (
    <Button
      key={label}
      variant="line"
      size="small"
      disabled={busy}
      aria-busy={busy || undefined}
      onClick={() => void run()}
    >
      {label}
    </Button>
  );
  const openButton = (label: string, kind: 'pause' | 'endPause' | 'change' | 'cancel') => (
    <Button
      key={label}
      variant="line"
      size="small"
      disabled={busy}
      aria-haspopup="dialog"
      onClick={() => onOpen(kind)}
    >
      {label}
    </Button>
  );
  if (recovery !== null) {
    buttons.push(
      <Button
        key="recovery-update"
        size="small"
        disabled={busy}
        aria-haspopup="dialog"
        onClick={() => onRecover('update')}
      >
        {r('update')}
      </Button>,
      <Button
        key="recovery-retry"
        variant="line"
        size="small"
        disabled={busy}
        aria-haspopup="dialog"
        onClick={() => onRecover('retry')}
      >
        {r('retry')}
      </Button>,
    );
  }
  if (membership.pending !== null) {
    buttons.push(quickButton(t('confirmPayment'), () => quick.confirmPending(membership)));
  }
  if (actions.undoCancel)
    buttons.push(quickButton(t('undoCancel'), () => quick.undoCancel(membership)));
  if (actions.endPause === 'lift')
    buttons.push(quickButton(t('liftPause'), () => quick.liftPause(membership)));
  if (actions.endPause === 'resume') buttons.push(openButton(t('resumePause'), 'endPause'));
  if (actions.takeBackChange) {
    buttons.push(quickButton(t('takeBackChange'), () => quick.takeBackChange(membership)));
  }
  if (actions.change) buttons.push(openButton(t('change'), 'change'));
  if (actions.pause.allowed) buttons.push(openButton(t('pause'), 'pause'));
  if (actions.cancel !== null) buttons.push(openButton(t('cancel'), 'cancel'));

  // Why there is no «Pausieren» where the reason is not plain from the card (F-60).
  const pauseHint =
    !actions.pause.allowed &&
    (actions.pause.problem === 'not_monthly' ||
      actions.pause.problem === 'pause_limit' ||
      actions.pause.problem === 'trial' ||
      actions.pause.problem === 'gift') &&
    state === 'active'
      ? t(`pauseProblem.${actions.pause.problem}`)
      : null;

  return (
    <article className={styles.card} aria-labelledby={headingId}>
      <header className={styles.head}>
        <div className={styles.name}>
          <Heading id={headingId} tabIndex={-1}>
            {membership.pageName}
          </Heading>
          <small>{membership.pageHost}</small>
        </div>
        <Badge tone={TONES[state]}>{t(`state.${state}`)}</Badge>
        {pageUrl !== null && (
          <a className={styles.open} href={pageUrl}>
            {t('openPage')}
          </a>
        )}
      </header>
      <p className={styles.plan}>
        <b>{membership.tierName}</b>
        <span>{perInterval(membership)}</span>
      </p>
      {facts.length > 0 && (
        <ul className={styles.facts}>
          {facts.map((fact, index) => (
            <li key={index}>{fact}</li>
          ))}
        </ul>
      )}
      {buttons.length > 0 && <div className={styles.actions}>{buttons}</div>}
      {pauseHint !== null && <p className={styles.hint}>{pauseHint}</p>}
      {problem !== null && (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      )}
      <Receipts membership={membership} headingId={headingId} />
    </article>
  );
}

/** The provider's names of the ways to pay that have a word of their own. */
function methodName(method: string): 'card' | 'twint' | 'other' {
  return method === 'card' || method === 'twint' ? method : 'other';
}

// ── Receipts ──────────────────────────────────────────────────────────

function Receipts({ membership, headingId }: { membership: MyMembership; headingId: string }) {
  const t = useTranslations('fanArea.memberships');
  const day = useDay();
  const money = useMoney();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [payments, setPayments] = useState<readonly MembershipPayment[] | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');

  async function load() {
    setState('loading');
    const result = await callApi<{ payments: MembershipPayment[] }>(paymentsPath(membership.id));
    if (!result.ok) {
      setState('failed');
      return;
    }
    setPayments(result.data.payments);
    setState('idle');
  }

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next && payments === null && state !== 'loading') void load();
  }

  return (
    <>
      <button
        type="button"
        className={styles.receiptsToggle}
        aria-expanded={open}
        aria-controls={listId}
        aria-describedby={headingId}
        onClick={toggle}
      >
        {open ? t('hideReceipts') : t('showReceipts')}
        <Icon name="chev" />
      </button>
      <div id={listId} hidden={!open}>
        {state === 'loading' && (
          <p className={styles.wait} role="status">
            <Spinner /> {t('receipts.loading')}
          </p>
        )}
        {state === 'failed' && (
          <div>
            <p className={styles.problem} role="alert">
              {t('receipts.loadFailed')}
            </p>
            <Button variant="line" size="small" onClick={() => void load()}>
              {t('payment.tryAgain')}
            </Button>
          </div>
        )}
        {payments !== null && payments.length === 0 && (
          <p className={styles.hint}>{t('receipts.none')}</p>
        )}
        {payments !== null && payments.length > 0 && (
          <ul className={styles.receipts} aria-label={t('receipts.title')}>
            {payments.map((payment) => (
              <ReceiptRow
                key={payment.id}
                membershipId={membership.id}
                payment={payment}
                text={{
                  period: t('receipts.period', {
                    tier: payment.tierName,
                    from: day(payment.periodStart),
                    until: day(payment.periodEnd),
                  }),
                  paid: t('receipts.paidOn', { date: day(payment.paidAt) }),
                  amount: money(payment),
                }}
              />
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

function ReceiptRow({
  membershipId,
  payment,
  text,
}: {
  membershipId: string;
  payment: MembershipPayment;
  text: { period: string; paid: string; amount: string };
}) {
  const t = useTranslations('fanArea.memberships.receipts');
  const titleId = useId();
  return (
    <li className={styles.receiptRow}>
      <div className={styles.receiptText}>
        <b id={titleId}>{text.period}</b>
        <small>{text.paid}</small>
        <RefundState payment={payment} />
      </div>
      <span className={styles.receiptAmount}>{text.amount}</span>
      <div className={styles.receiptMore}>
        {payment.receiptNumber === null ? (
          <small>{t('pending')}</small>
        ) : (
          <>
            <a href={membershipReceiptPath(membershipId, payment.id)} aria-describedby={titleId}>
              <Icon name="file" />
              {t('receipt')}
            </a>
            <small>{payment.receiptNumber}</small>
          </>
        )}
        <RefundList
          payment={payment}
          creditNotePath={(refundId) =>
            membershipCreditNotePath(membershipId, payment.id, refundId)
          }
          describedBy={titleId}
        />
      </div>
    </li>
  );
}

// ── Dialogs ───────────────────────────────────────────────────────────

/** A dialog's form: sends once, keeps the problem, closes once done. */
function useConfirm(onClose: () => void) {
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  async function confirm(action: () => Promise<string | null>) {
    if (saving) return;
    setSaving(true);
    setProblem(null);
    const answer = await action();
    setSaving(false);
    if (answer === null) onClose();
    else setProblem(answer);
  }
  return { problem, saving, confirm };
}

function DialogProblem({ problem }: { problem: string | null }) {
  if (problem === null) return null;
  return (
    <p className={styles.problem} role="alert">
      {problem}
    </p>
  );
}

function PauseDialog({
  membership,
  onClose,
  onConfirm,
}: {
  membership: MyMembership;
  onClose: () => void;
  onConfirm: (months: PauseMonths) => Promise<string | null>;
}) {
  const t = useTranslations('fanArea.memberships');
  const common = useTranslations('common');
  const day = useDay();
  const money = useMoney();
  const formId = useId();
  const [months, setMonths] = useState<`${PauseMonths}`>('1');
  const { problem, saving, confirm } = useConfirm(onClose);
  const count = Number(months) as PauseMonths;
  const from = membership.periodEnd;
  const until = from === null ? null : addMonths(new Date(from), count).toISOString();

  function submit(event: FormEvent) {
    event.preventDefault();
    void confirm(() => onConfirm(count));
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('pauseDialog.title')}
      lede={t('pauseDialog.lede', { page: membership.pageName, tier: membership.tierName })}
      closeLabel={common('close')}
      actions={
        <>
          <DialogSpacer />
          <Button type="submit" form={formId} disabled={saving} aria-busy={saving || undefined}>
            {t('pauseDialog.confirm')}
          </Button>
        </>
      }
    >
      <form id={formId} className={styles.form} noValidate onSubmit={submit}>
        <ChipGroup<`${PauseMonths}`>
          legend={t('pauseDialog.months')}
          value={months}
          onChange={setMonths}
          options={PAUSE_MONTHS.map((value) => ({
            value: `${value}`,
            label: t('pauseDialog.monthsOption', { months: value }),
          }))}
        />
        {from !== null && until !== null && (
          <div className={styles.note}>
            <p>{t('pauseDialog.from', { from: day(from) })}</p>
            <p>
              {t('pauseDialog.until', {
                until: day(until),
                price: t('price', { price: money(membership), interval: membership.interval }),
              })}
            </p>
          </div>
        )}
        <DialogProblem problem={problem} />
      </form>
    </Dialog>
  );
}

function EndPauseDialog({
  membership,
  onClose,
  onConfirm,
}: {
  membership: MyMembership;
  onClose: () => void;
  onConfirm: () => Promise<string | null>;
}) {
  const t = useTranslations('fanArea.memberships');
  const common = useTranslations('common');
  const money = useMoney();
  const { problem, saving, confirm } = useConfirm(onClose);
  const charged = membership.nextPayment ?? membership;
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('endPauseDialog.title')}
      lede={`${membership.pageName}, ${membership.tierName}`}
      closeLabel={common('close')}
      actions={
        <>
          <DialogSpacer />
          <Button
            disabled={saving}
            aria-busy={saving || undefined}
            onClick={() => void confirm(onConfirm)}
          >
            {t('endPauseDialog.confirm')}
          </Button>
        </>
      }
    >
      <p className={styles.note}>{t('endPauseDialog.text', { price: money(charged) })}</p>
      <DialogProblem problem={problem} />
    </Dialog>
  );
}

function ChangeDialog({
  membership,
  onClose,
  onConfirm,
}: {
  membership: MyMembership;
  onClose: () => void;
  onConfirm: (plan: PlanChoice) => Promise<string | null>;
}) {
  const t = useTranslations('fanArea.memberships');
  const common = useTranslations('common');
  const day = useDay();
  const money = useMoney();
  const formId = useId();
  const [plans, setPlans] = useState<readonly PlanChoice[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [chosen, setChosen] = useState<string | null>(null);
  const { problem, saving, confirm } = useConfirm(onClose);
  const plan = plans === null ? null : chosenPlan(plans, chosen);

  useEffect(() => {
    let gone = false;
    void (async () => {
      const result = await callApi<{ plans: PlanChoice[] }>(plansPath(membership.id));
      if (gone) return;
      if (!result.ok) {
        setLoadFailed(true);
        return;
      }
      setPlans(result.data.plans);
      setChosen(firstChoice(result.data.plans));
    })();
    return () => {
      gone = true;
    };
  }, [membership.id, attempt]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (plan === null) return;
    void confirm(() => onConfirm(plan));
  }

  const others = plans?.filter((choice) => choice.problem !== 'same_plan') ?? [];
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('changeDialog.title')}
      lede={t('changeDialog.lede', {
        tier: membership.tierName,
        price: t('price', { price: money(membership), interval: membership.interval }),
      })}
      closeLabel={common('close')}
      actions={
        <>
          <DialogSpacer />
          <Button
            type="submit"
            form={formId}
            disabled={saving || plan === null}
            aria-busy={saving || undefined}
          >
            {t('changeDialog.confirm')}
          </Button>
        </>
      }
    >
      <form id={formId} className={styles.form} noValidate onSubmit={submit}>
        {plans === null && !loadFailed && (
          <p className={styles.wait} role="status">
            <Spinner /> {t('changeDialog.loading')}
          </p>
        )}
        {loadFailed && (
          <div>
            <p className={styles.problem} role="alert">
              {t('changeDialog.loadFailed')}
            </p>
            <Button
              variant="line"
              size="small"
              onClick={() => {
                setLoadFailed(false);
                setAttempt((current) => current + 1);
              }}
            >
              {t('payment.tryAgain')}
            </Button>
          </div>
        )}
        {plans !== null && others.length === 0 && (
          <p className={styles.note}>{t('changeDialog.none')}</p>
        )}
        {others.length > 0 && (
          <fieldset className={styles.plans}>
            <legend>{t('changeDialog.plans')}</legend>
            {others.map((choice) => {
              const key = planKey(choice);
              let detail: string;
              if (choice.problem !== null) detail = t(`changeDialog.problem.${choice.problem}`);
              else if (choice.timing === 'now') detail = t('changeDialog.now');
              else {
                detail = t('changeDialog.periodEnd', {
                  date: membership.periodEnd === null ? '' : day(membership.periodEnd),
                });
              }
              return (
                <label key={key} className={styles.planOption}>
                  <input
                    type="radio"
                    name={`${formId}-plan`}
                    value={key}
                    checked={chosen === key}
                    disabled={choice.problem !== null}
                    onChange={() => setChosen(key)}
                  />
                  <b>
                    {choice.tierName} ·{' '}
                    {t('price', { price: money(choice), interval: choice.interval })}
                  </b>
                  <small>{detail}</small>
                </label>
              );
            })}
          </fieldset>
        )}
        <DialogProblem problem={problem} />
      </form>
    </Dialog>
  );
}

function CancelDialog({
  membership,
  onClose,
  onCancel,
  onAccept,
}: {
  membership: MyMembership;
  onClose: () => void;
  onCancel: (
    reason: CancelReason | null,
    declined: RetentionOffer['kind'] | null,
  ) => Promise<string | null>;
  onAccept: (reason: CancelReason, offer: RetentionOffer) => Promise<string | null>;
}) {
  const t = useTranslations('fanArea.memberships');
  const common = useTranslations('common');
  const day = useDay();
  const money = useMoney();
  const formId = useId();
  const [reason, setReason] = useState<CancelReason | ''>('');
  const [offer, setOffer] = useState<RetentionOffer | null>(null);
  const [offerLoading, setOfferLoading] = useState(false);
  const asked = useRef(0);
  const { problem, saving, confirm } = useConfirm(onClose);

  async function choose(chosen: CancelReason | '') {
    setReason(chosen);
    setOffer(null);
    if (chosen === '') return;
    const ticket = ++asked.current;
    setOfferLoading(true);
    const result = await callApi<{ offer: RetentionOffer | null }>(
      offerPath(membership.id, chosen),
    );
    if (ticket !== asked.current) return;
    setOfferLoading(false);
    // Without an answer the member still cancels; the offer is a courtesy.
    setOffer(result.ok ? result.data.offer : null);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void confirm(() => onCancel(reason === '' ? null : reason, offer?.kind ?? null));
  }

  const perInterval = (plan: {
    amount: number;
    currency: string;
    interval: MyMembership['interval'];
  }) => t('price', { price: money(plan), interval: plan.interval });
  let offerText: string | null = null;
  if (offer !== null) {
    switch (offer.kind) {
      case 'lower_tier':
        offerText = t('cancelDialog.offer.lower_tier', {
          tier: offer.plan.tierName,
          price: perInterval(offer.plan),
        });
        break;
      case 'yearly':
        offerText = t('cancelDialog.offer.yearly', { price: perInterval(offer.plan) });
        break;
      case 'pause':
        offerText = t('cancelDialog.offer.pause');
        break;
      case 'discount':
        offerText = t('cancelDialog.offer.discount', {
          percent: offer.percent,
          months: offer.months,
        });
        break;
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('cancelDialog.title')}
      lede={t('cancelDialog.lede', { page: membership.pageName, tier: membership.tierName })}
      closeLabel={common('close')}
      actions={
        <>
          <DialogSpacer />
          <Button type="submit" form={formId} disabled={saving} aria-busy={saving || undefined}>
            {t('cancelDialog.confirm')}
          </Button>
        </>
      }
    >
      <form id={formId} className={styles.form} noValidate onSubmit={submit}>
        <ChipGroup<CancelReason | ''>
          legend={t('cancelDialog.reason')}
          value={reason}
          onChange={(chosen) => void choose(chosen)}
          options={CANCEL_REASONS.map((value) => ({
            value,
            label: t(`cancelDialog.reasons.${value}`),
          }))}
        />
        {offerLoading && (
          <p className={styles.wait} role="status">
            <Spinner /> {t('cancelDialog.offerLoading')}
          </p>
        )}
        {offer !== null && offerText !== null && reason !== '' && (
          <section className={styles.offer} aria-labelledby={`${formId}-offer`}>
            <h3 id={`${formId}-offer`}>{t('cancelDialog.offerTitle')}</h3>
            <p>{offerText}</p>
            <div>
              <Button
                variant="peach"
                size="small"
                disabled={saving}
                onClick={() => void confirm(() => onAccept(reason, offer))}
              >
                {t(`cancelDialog.accept.${offer.kind}`)}
              </Button>
            </div>
          </section>
        )}
        <p className={styles.note}>
          {membership.actions.cancel === 'now' || membership.periodEnd === null
            ? t('cancelDialog.now')
            : t('cancelDialog.periodEnd', { date: day(membership.periodEnd) })}
        </p>
        <DialogProblem problem={problem} />
      </form>
    </Dialog>
  );
}

// ── A payment the bank wants confirmed ────────────────────────────────

function PaymentDialog({
  paying,
  csrfToken,
  onSettled,
  onFailed,
  onClose,
}: {
  paying: Paying;
  csrfToken: string;
  onSettled: (after: MyMembership | null) => void;
  onFailed: (after: MyMembership | null) => void;
  onClose: () => void;
}) {
  const t = useTranslations('fanArea.memberships.payment');
  const common = useTranslations('common');
  const [state, setState] = useState<'working' | 'failed' | 'unavailable'>('working');
  const [attempt, setAttempt] = useState(0);
  const settled = useRef(onSettled);
  const failed = useRef(onFailed);
  const closed = useRef(onClose);

  useEffect(() => {
    settled.current = onSettled;
    failed.current = onFailed;
    closed.current = onClose;
  });

  useEffect(() => {
    let gone = false;
    void (async () => {
      const outcome = await confirmWithStripe(paying.payment);
      if (gone) return;
      if (outcome === 'unavailable') {
        setState('unavailable');
        return;
      }
      // Whatever the bank said, the membership is read again from the provider.
      const result = await callApi<ActionAnswer>(actionPath(paying.id, 'refresh'), {
        method: 'POST',
        csrfToken,
      });
      if (gone) return;
      const after = result.ok ? result.data.membership : null;
      if (outcome === 'settled') {
        settled.current(after);
        closed.current();
        return;
      }
      failed.current(after);
      setState('failed');
    })();
    return () => {
      gone = true;
    };
  }, [paying, csrfToken, attempt]);

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('title')}
      closeLabel={common('close')}
      {...(state === 'working'
        ? {}
        : {
            actions: (
              <>
                <DialogSpacer />
                <Button
                  variant="line"
                  onClick={() => {
                    setState('working');
                    setAttempt((current) => current + 1);
                  }}
                >
                  {t('tryAgain')}
                </Button>
              </>
            ),
          })}
    >
      {state === 'working' && (
        <>
          <p className={styles.note}>{t('text')}</p>
          <p className={styles.wait} role="status">
            <Spinner /> {t('working')}
          </p>
        </>
      )}
      {state !== 'working' && (
        <p className={styles.problem} role="alert">
          {state === 'failed' ? t('failed') : t('loadFailed')}
        </p>
      )}
    </Dialog>
  );
}
