'use client';

import { formatMoney, money } from '@aera/domain';
import { Badge, Button, Dialog, useToast, type BadgeTone } from '@aera/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../../auth/api';
import own from './Admin.module.css';
import { Facts, ReasonField, useAdminError, useWhen } from './common';
import {
  notifiedOf,
  overviewPath,
  payoutDecisionPath,
  withMoreOf,
  type AccountView,
  type ListPage,
  type MoneyView,
  type OverviewList,
  type PayoutControlView,
  type PayoutDecisionResult,
  type PayoutHoldView,
  type TransferWaitReason,
} from './model';

/**
 * The parts of section 27 the queue, «Zahlungen» and the support share
 * (F-75): the state of a page's payouts, holding and releasing them with a
 * reason, and the lists across pages that load page by page.
 */

/** Amounts in their own currencies, «CHF 4.50 · EUR 2.00»; nothing is «–». */
export function useMoneyList(): (amounts: readonly MoneyView[]) => string {
  const locale = useLocale();
  return (amounts) =>
    amounts.length === 0
      ? '–'
      : amounts.map((sum) => formatMoney(money(sum.amount, sum.currency), locale)).join(' · ');
}

const WAIT_TONES: Record<TransferWaitReason, BadgeTone> = {
  review: 'draft',
  hold: 'warn',
  locked: 'warn',
  holder: 'warn',
};

/** Why the transfers wait, one badge per reason; «Gehen hinaus» when they may go. */
export function WaitBadges({ waits }: { waits: readonly TransferWaitReason[] }) {
  const t = useTranslations('admin.payoutControl');
  if (waits.length === 0) return <Badge tone="live">{t('go')}</Badge>;
  return (
    <span className={own.inline}>
      {waits.map((reason) => (
        <Badge key={reason} tone={WAIT_TONES[reason]}>
          {t('wait', { reason })}
        </Badge>
      ))}
    </span>
  );
}

/** The state of a page's payouts: review, lock, hold and what Aera holds back. */
export function ControlFacts({ control }: { control: PayoutControlView }) {
  const t = useTranslations('admin.payoutControl');
  const when = useWhen();
  const amounts = useMoneyList();
  const { hold } = control;
  return (
    <>
      <Facts
        rows={[
          [t('transfers'), <WaitBadges key="waits" waits={control.waits} />],
          [
            t('review'),
            control.reviewedAt === null
              ? t('reviewOpen')
              : t('reviewedAt', { date: when(control.reviewedAt) }),
          ],
          [
            t('lock'),
            t('lockState', {
              page: control.pageLocked ? 'true' : 'false',
              owner: control.ownerLocked ? 'true' : 'false',
            }),
          ],
          hold === null
            ? null
            : [
                t('hold'),
                <span key="hold" className={own.text}>
                  {hold.heldBy === null
                    ? t('heldByGone', { date: when(hold.createdAt) })
                    : t('heldBy', { date: when(hold.createdAt), email: hold.heldBy.email })}
                  <br />
                  {t('reason', { reason: hold.reason })}
                </span>,
              ],
          [t('held'), control.held.length === 0 ? t('heldNone') : amounts(control.held)],
        ]}
      />
      <HoldHistory holds={control.holds.filter((entry) => entry.releasedAt !== null)} />
    </>
  );
}

/** Holds that were released, the latest first: who, when, why. */
function HoldHistory({ holds }: { holds: readonly PayoutHoldView[] }) {
  const t = useTranslations('admin.payoutControl');
  const when = useWhen();
  if (holds.length === 0) return null;
  return (
    <>
      <h3 className={own.subhead}>{t('history')}</h3>
      <ol className={own.history}>
        {holds.map((hold) => (
          <li key={hold.id}>
            <b>
              {hold.heldBy === null
                ? t('heldOnGone', { date: when(hold.createdAt) })
                : t('heldOn', { date: when(hold.createdAt), email: hold.heldBy.email })}
            </b>
            <p>{hold.reason}</p>
            {hold.releasedAt !== null && (
              <>
                <small>
                  {hold.releasedBy === null
                    ? t('releasedOnGone', { date: when(hold.releasedAt) })
                    : t('releasedOn', {
                        date: when(hold.releasedAt),
                        email: hold.releasedBy.email,
                      })}
                </small>
                {hold.releaseReason !== null && <p>{hold.releaseReason}</p>}
              </>
            )}
          </li>
        ))}
      </ol>
    </>
  );
}

/**
 * The payout account of a page and the holder's identity check at Stripe
 * (A-1), as Stripe last reported it; read only.
 */
export function PayoutFacts({ payout }: { payout: AccountView['creators'][number]['payout'] }) {
  const t = useTranslations('admin.support');
  const locale = useLocale();
  const format = useFormatter();
  const regions = new Intl.DisplayNames([locale], { type: 'region' });
  const country = (code: string) => regions.of(code) ?? code;
  const { account, candidate } = payout;
  if (account === null) return <small>{t('payoutNone')}</small>;
  return (
    <>
      <small>
        {t('payoutLine', {
          state: t(`payoutStates.${account.state}`),
          code: account.country,
          country: country(account.country),
          holder: account.holder,
        })}
      </small>
      {account.payoutsPaused && <small>{t('payoutPaused')}</small>}
      {account.deadline !== null && (
        <small>
          {t('payoutDeadline', {
            date: format.dateTime(new Date(account.deadline), { dateStyle: 'medium' }),
          })}
        </small>
      )}
      {account.reasons.length > 0 && (
        <small>{t('payoutReasons', { codes: account.reasons.join(', ') })}</small>
      )}
      {account.newAccountAllowed && <small>{t('payoutNewAllowed')}</small>}
      {candidate !== null && (
        <small>
          {t('payoutCandidate', {
            state: t(`payoutStates.${candidate.state}`),
            code: candidate.country,
            country: country(candidate.country),
          })}
        </small>
      )}
    </>
  );
}

export interface HoldDecision {
  readonly kind: 'hold' | 'release_hold';
  readonly creatorId: string;
  /** The page's name, shown in the dialog. */
  readonly name: string;
}

/**
 * «Auszahlung anhalten» and «Auszahlung freigeben» (F-75, point 2): only
 * the admin, always with a reason that goes word for word to the person who
 * owns the page, and to the guardian who holds the payout account. A
 * failure after the decision was stored (the e-mail) leaves it stored: the
 * caller reloads the state either way.
 */
export function HoldDialog({
  decision,
  csrfToken,
  onClose,
  onDone,
  onFailed,
}: {
  decision: HoldDecision;
  csrfToken: string;
  onClose: () => void;
  onDone: (result: PayoutDecisionResult) => void;
  /** After a refusal or failure: the state may have changed meanwhile. */
  onFailed: () => void;
}) {
  const t = useTranslations('admin.payoutDecision');
  const common = useTranslations('common');
  const toast = useToast();
  const problem = useAdminError();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const holding = decision.kind === 'hold';

  async function confirm() {
    if (reason.trim() === '') {
      setError(problem('reason_missing'));
      return;
    }
    setBusy(true);
    const result = await callApi<PayoutDecisionResult>(
      payoutDecisionPath(decision.kind, decision.creatorId),
      { method: 'POST', body: { reason }, csrfToken },
    );
    setBusy(false);
    if (result.ok) {
      const notified = notifiedOf(result.data.notified);
      toast.show(holding ? t('heldToast', { notified }) : t('releasedToast', { notified }));
      onDone(result.data);
      return;
    }
    if (result.code.startsWith('reason_')) {
      setError(problem(result.code));
      return;
    }
    // Already held or released by someone else, or a failure after storing it.
    toast.show(problem(result.code));
    onFailed();
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={holding ? t('hold') : t('release')}
      lede={holding ? t('holdLede') : t('releaseLede')}
      closeLabel={common('close')}
      actions={
        <>
          <Button variant="line" onClick={onClose}>
            {common('cancel')}
          </Button>
          <Button
            variant="black"
            disabled={busy}
            aria-busy={busy || undefined}
            onClick={() => void confirm()}
          >
            {holding ? t('confirmHold') : t('confirmRelease')}
          </Button>
        </>
      }
    >
      <p className={own.subject}>{decision.name}</p>
      <ReasonField
        label={t('reason')}
        hint={t('reasonHint')}
        value={reason}
        error={error}
        disabled={busy}
        onChange={(value) => {
          setReason(value);
          setError(null);
        }}
      />
    </Dialog>
  );
}

export interface Overview<T> {
  readonly rows: readonly T[] | null;
  readonly total: number;
  readonly failed: boolean;
  readonly loadingMore: boolean;
  readonly retry: () => void;
  readonly more: () => Promise<void>;
}

/**
 * A list across pages (F-75, points 1 and 4), page by page: the API writes
 * each look to the log. `keyOf` keeps a row that moved while paging once.
 */
export function useOverview<T>(list: OverviewList, keyOf: (row: T) => string): Overview<T> {
  const toast = useToast();
  const problem = useAdminError();
  const [page, setPage] = useState<{ rows: readonly T[]; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    let current = true;
    void callApi<ListPage<T>>(overviewPath(list, 0)).then((result) => {
      if (!current) return;
      if (result.ok) setPage({ rows: result.data.items, total: result.data.total });
      else setFailed(true);
    });
    return () => {
      current = false;
    };
  }, [list, attempt]);

  const retry = useCallback(() => {
    setFailed(false);
    setAttempt((count) => count + 1);
  }, []);

  async function more() {
    if (page === null) return;
    setLoadingMore(true);
    const result = await callApi<ListPage<T>>(overviewPath(list, page.rows.length));
    setLoadingMore(false);
    if (!result.ok) {
      toast.show(problem(result.code));
      return;
    }
    setPage({ rows: withMoreOf(page.rows, result.data.items, keyOf), total: result.data.total });
  }

  return {
    rows: page?.rows ?? null,
    total: page?.total ?? 0,
    failed,
    loadingMore,
    retry,
    more,
  };
}
