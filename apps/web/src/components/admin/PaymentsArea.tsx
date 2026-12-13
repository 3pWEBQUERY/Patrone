'use client';

import { formatMoney, money } from '@aera/domain';
import { Badge, Button, Card, Dialog, TextField, useToast, type BadgeTone } from '@aera/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { callApi } from '../../auth/api';
import { pageUrl } from '../page/host';
import studio from '../studio/Studio.module.css';
import own from './Admin.module.css';
import {
  Facts,
  Head,
  Lede,
  None,
  ReasonField,
  useAdminError,
  useWhen,
  type AreaProps,
} from './common';
import { PaymentOverview, PaymentTabs } from './PaymentOverviews';
import {
  DOCUMENT_NUMBER_MAX_LENGTH,
  newestFirst,
  paymentBadgesOf,
  refundAmountOf,
  refundBlockOf,
  refundConsequenceOf,
  refundInput,
  refundPath,
  REFUND_REASON_MAX_LENGTH,
  type FoundPayment,
  type PaymentBadge,
  type PaymentRecord,
  type PaymentTab,
  type RefundResult,
} from './model';

const BADGE_TONES: Record<PaymentBadge, BadgeTone> = {
  refunded: 'off',
  partly_refunded: 'draft',
  refund_pending: 'draft',
  dispute_open: 'warn',
  dispute_won: 'live',
  dispute_lost: 'warn',
};

/** Minor units of the payment's currency, always with all decimals («CHF 12.00»). */
function useAmount(currency: string): (amount: number) => string {
  const locale = useLocale();
  return (amount: number) => formatMoney(money(amount, currency), locale);
}

/**
 * Payments (sections 22 and 27; F-67, F-75 point 4): «Zahlung finden» and
 * the overviews across pages, each view with its own path.
 */
export function PaymentsArea({
  heading,
  csrfToken,
  platform,
  tab,
  number,
}: AreaProps & { tab: PaymentTab; number: string }) {
  const t = useTranslations('admin.payments');
  return (
    <>
      <Head heading={heading} title={t('title')} />
      <PaymentTabs current={tab} />
      {tab === 'find' ? (
        <FindPayment csrfToken={csrfToken} platform={platform} initial={number} />
      ) : (
        <>
          <Lede>{t('overviewLede')}</Lede>
          <PaymentOverview tab={tab} />
        </>
      )}
    </>
  );
}

/**
 * One payment found by its receipt or credit note number, with its parts,
 * the transfers to the creator, refunds, disputes and what was asked back.
 * Each look is in the log with its reason; a refund needs its own reason and
 * a confirmation. A list of «Zahlungen» fills the number in.
 */
function FindPayment({
  csrfToken,
  platform,
  initial,
}: {
  csrfToken: string;
  platform: AreaProps['platform'];
  initial: string;
}) {
  const t = useTranslations('admin.payments');
  const toast = useToast();
  const locale = useLocale();
  const problem = useAdminError();
  const [number, setNumber] = useState(initial);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ number?: string; reason?: string }>({});
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<FoundPayment | null>(null);
  const [missing, setMissing] = useState(false);
  const [refunding, setRefunding] = useState(false);

  async function look(event: FormEvent) {
    event.preventDefault();
    const next = {
      ...(number.trim() === '' ? { number: problem('number_missing') } : {}),
      ...(reason.trim() === '' ? { reason: problem('reason_missing') } : {}),
    };
    setErrors(next);
    if (next.number !== undefined || next.reason !== undefined) return;
    setBusy(true);
    const result = await callApi<FoundPayment>('/v1/admin/payments/lookup', {
      method: 'POST',
      body: { number: number.trim(), reason },
      csrfToken,
    });
    setBusy(false);
    if (result.ok) {
      setFound(result.data);
      setMissing(false);
    } else if (result.status === 404) {
      setFound(null);
      setMissing(true);
    } else if (result.code.startsWith('reason_')) {
      setErrors({ reason: problem(result.code) });
    } else {
      toast.show(problem(result.code));
    }
  }

  return (
    <>
      <Lede>{t('lede')}</Lede>
      <Card title={t('find')}>
        <form className={own.form} noValidate onSubmit={(event) => void look(event)}>
          <TextField
            label={t('number')}
            hint={t('numberHint')}
            error={errors.number}
            value={number}
            autoComplete="off"
            spellCheck={false}
            maxLength={DOCUMENT_NUMBER_MAX_LENGTH}
            required
            onChange={(event) => {
              setNumber(event.target.value);
              setErrors(({ reason: kept }) => (kept === undefined ? {} : { reason: kept }));
            }}
          />
          <ReasonField
            label={t('reason')}
            hint={t('reasonHint')}
            value={reason}
            error={errors.reason ?? null}
            onChange={(value) => {
              setReason(value);
              setErrors(({ number: kept }) => (kept === undefined ? {} : { number: kept }));
            }}
          />
          <div className={own.actions}>
            <Button type="submit" variant="black" disabled={busy} aria-busy={busy || undefined}>
              {t('look')}
            </Button>
          </div>
        </form>
      </Card>
      {missing && (
        <div role="status">
          <Card title={t('number')}>
            <None title={t('notFound')} />
          </Card>
        </div>
      )}
      {found !== null && (
        <PaymentCards payment={found} platform={platform} onRefund={() => setRefunding(true)} />
      )}
      {found !== null && refunding && (
        <RefundDialog
          payment={found}
          csrfToken={csrfToken}
          onClose={() => setRefunding(false)}
          onDone={(result) => {
            setRefunding(false);
            setFound({ ...result.payment, document: found.document });
            toast.show(
              t('refundedToast', {
                amount: formatMoney(money(result.refund.amount, result.payment.currency), locale),
              }),
            );
          }}
        />
      )}
    </>
  );
}

function PaymentCards({
  payment,
  platform,
  onRefund,
}: {
  payment: FoundPayment;
  platform: AreaProps['platform'];
  onRefund: () => void;
}) {
  const t = useTranslations('admin.payments');
  const when = useWhen();
  const amount = useAmount(payment.currency);
  const badges = paymentBadgesOf(payment);
  const block = refundBlockOf(payment);
  const blockId = useId();
  const title = payment.itemName ?? t(`kindGone.${payment.kind}`);
  const pageName = payment.creator.pageName ?? payment.creator.slug;

  let payer: ReactNode;
  if (payment.payer === null) payer = t('guest');
  else if (payment.payer.deleted || payment.payer.email === null) {
    payer = (
      <span className={own.inline}>
        {t('payerDeleted')}
        <Badge tone="off">{t('deleted')}</Badge>
      </span>
    );
  } else payer = payment.payer.email;

  return (
    <div className={studio.cols}>
      <div className={own.stack}>
        <Card
          title={title}
          sub={t(`kind.${payment.kind}`)}
          action={
            <Button
              variant="black"
              size="small"
              disabled={block !== null}
              aria-describedby={block === null ? undefined : blockId}
              onClick={onRefund}
            >
              {t('refund')}
            </Button>
          }
        >
          {badges.length > 0 && (
            <p className={`${own.inline} ${own.badges}`}>
              {badges.map((badge) => (
                <Badge key={badge} tone={BADGE_TONES[badge]}>
                  {t(`badge.${badge}`)}
                </Badge>
              ))}
            </p>
          )}
          {block !== null && (
            <p id={blockId} className={`${own.quiet} ${own.badges}`}>
              {t(`block.${block}`)}
            </p>
          )}
          <Facts
            rows={[
              [
                t('page'),
                <a
                  key="page"
                  className={studio.link}
                  href={pageUrl(payment.creator.slug, platform)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {pageName}
                </a>,
              ],
              [t('payer'), payer],
              [t('paidAt'), when(payment.paidAt)],
              payment.period === null
                ? null
                : [
                    t('period'),
                    t('periodRange', {
                      from: when(payment.period.start),
                      until: when(payment.period.end),
                    }),
                  ],
              [
                t('receiptNumber'),
                payment.receiptNumber === null ? (
                  t('noReceipt')
                ) : (
                  <span key="receipt" className={own.code}>
                    {payment.receiptNumber}
                  </span>
                ),
              ],
              [
                t('method'),
                payment.paymentMethod === null
                  ? t('unknown')
                  : t('methods', { method: payment.paymentMethod }),
              ],
              [
                t('providerPayment'),
                payment.providerPaymentId === null ? (
                  t('unknown')
                ) : (
                  <span key="provider" className={own.code}>
                    {payment.providerPaymentId}
                  </span>
                ),
              ],
            ]}
          />
        </Card>
        <Card title={t('money')}>
          <Facts
            rows={[
              [t('gross'), amount(payment.gross)],
              [t('parts.tax'), amount(payment.parts.tax)],
              [t('parts.platformFee'), amount(payment.parts.platformFee)],
              [t('parts.paymentFee'), amount(payment.parts.paymentFee)],
              [t('parts.creatorShare'), amount(payment.parts.creatorShare)],
              [t('refundable'), <b key="refundable">{amount(payment.refundable)}</b>],
            ]}
          />
        </Card>
      </div>
      <div className={own.stack}>
        <Refunds payment={payment} />
        <Disputes payment={payment} />
        <Transfers payment={payment} />
      </div>
    </div>
  );
}

const REFUND_TONES: Record<PaymentRecord['refunds'][number]['status'], BadgeTone> = {
  pending: 'draft',
  succeeded: 'live',
  failed: 'warn',
  canceled: 'off',
};

function Refunds({ payment }: { payment: PaymentRecord }) {
  const t = useTranslations('admin.payments');
  const when = useWhen();
  const amount = useAmount(payment.currency);
  const refunds = newestFirst(payment.refunds);
  return (
    <Card title={t('refunds')}>
      {refunds.length === 0 ? (
        <p className={own.quiet}>{t('noRefunds')}</p>
      ) : (
        <ul className={own.files}>
          {refunds.map((refund) => (
            <li key={refund.id}>
              <b>
                {amount(refund.amount)}
                <Badge tone={REFUND_TONES[refund.status]}>
                  {t(`refundStatus.${refund.status}`)}
                </Badge>
                {refund.full === true && <Badge tone="off">{t('full')}</Badge>}
              </b>
              <small>
                {refund.requestedBy === null
                  ? t(`origin.${refund.origin}`, { date: when(refund.createdAt) })
                  : t('requestedBy', {
                      email: refund.requestedBy.email,
                      date: when(refund.createdAt),
                    })}
              </small>
              {refund.reason !== null && (
                <small>{t('refundReason', { reason: refund.reason })}</small>
              )}
              {refund.succeededAt !== null && (
                <small>{t('succeededAt', { date: when(refund.succeededAt) })}</small>
              )}
              {refund.creditNoteNumber !== null && (
                <small>{t('creditNote', { number: refund.creditNoteNumber })}</small>
              )}
              {refund.endsAccess === true && <small>{t('endsAccess')}</small>}
              {refund.failureReason !== null && (
                <small>{t('failure', { reason: refund.failureReason })}</small>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Disputes({ payment }: { payment: PaymentRecord }) {
  const t = useTranslations('admin.payments');
  const when = useWhen();
  const amount = useAmount(payment.currency);
  const disputes = newestFirst(payment.disputes);
  return (
    <Card title={t('disputes')}>
      {disputes.length === 0 ? (
        <p className={own.quiet}>{t('noDisputes')}</p>
      ) : (
        <ul className={own.files}>
          {disputes.map((dispute) => (
            <li key={dispute.id}>
              <b>
                {amount(dispute.amount)}
                <Badge
                  tone={
                    dispute.outcome === null ? 'warn' : dispute.outcome === 'won' ? 'live' : 'off'
                  }
                >
                  {t(`outcome.${dispute.outcome ?? 'open'}`)}
                </Badge>
              </b>
              <small>
                {t('disputeLine', {
                  reason: dispute.reason,
                  status: dispute.providerStatus,
                  date: when(dispute.createdAt),
                })}
              </small>
              {dispute.evidenceDueBy !== null && dispute.outcome === null && (
                <small>{t('evidenceDue', { date: when(dispute.evidenceDueBy) })}</small>
              )}
              <small>{dispute.withdrawn ? t('withdrawn') : t('notWithdrawn')}</small>
              {dispute.fee !== null && (
                <small>{t('disputeFee', { amount: amount(dispute.fee) })}</small>
              )}
              <small className={own.code}>{dispute.providerDisputeId}</small>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const TRANSFER_TONES: Record<PaymentRecord['transfers'][number]['status'], BadgeTone> = {
  scheduled: 'draft',
  sent: 'live',
  failed: 'warn',
  settled: 'off',
};

/** What went to the creator, and what was asked back from it. */
function Transfers({ payment }: { payment: PaymentRecord }) {
  const t = useTranslations('admin.payments');
  const when = useWhen();
  const amount = useAmount(payment.currency);
  const transfers = [...payment.transfers].sort(
    (a, b) => Date.parse(b.dueAt) - Date.parse(a.dueAt) || b.id.localeCompare(a.id),
  );
  const recoveries = newestFirst(payment.recoveries);
  return (
    <Card title={t('transfers')} sub={t('transfersSub')}>
      {transfers.length === 0 ? (
        <p className={own.quiet}>{t('noTransfers')}</p>
      ) : (
        <ul className={own.files}>
          {transfers.map((transfer) => (
            <li key={transfer.id}>
              <b>
                {amount(transfer.amount - transfer.withheld)}
                <Badge tone={TRANSFER_TONES[transfer.status]}>
                  {t(`transferStatus.${transfer.status}`)}
                </Badge>
              </b>
              <small>{t(`transferKind.${transfer.kind}`)}</small>
              {transfer.withheld > 0 && (
                <small>
                  {t('offset', {
                    amount: amount(transfer.amount),
                    kept: amount(transfer.withheld),
                  })}
                </small>
              )}
              <small>
                {transfer.sentAt === null
                  ? t('dueAt', { date: when(transfer.dueAt) })
                  : t('sentAt', { date: when(transfer.sentAt) })}
              </small>
              {transfer.lastError !== null && (
                <small>{t('failure', { reason: transfer.lastError })}</small>
              )}
              {transfer.providerTransferId !== null && (
                <small className={own.code}>{transfer.providerTransferId}</small>
              )}
            </li>
          ))}
        </ul>
      )}
      {recoveries.length > 0 && (
        <>
          <h3 className={own.subhead}>{t('recoveries')}</h3>
          <ul className={own.files}>
            {recoveries.map((recovery) => (
              <li key={recovery.id}>
                <b>
                  {amount(recovery.amount)}
                  <Badge
                    tone={
                      recovery.status === 'open'
                        ? 'warn'
                        : recovery.status === 'settled'
                          ? 'live'
                          : 'off'
                    }
                  >
                    {t(`recoveryStatus.${recovery.status}`)}
                  </Badge>
                </b>
                <small>{t(`recoveryKind.${recovery.kind}`)}</small>
                {recovery.reverseAmount > 0 && (
                  <small>
                    {t('reversal', {
                      amount: amount(recovery.reverseAmount),
                      done: recovery.reversed ? 'true' : 'false',
                    })}
                  </small>
                )}
                {recovery.reversalError !== null && (
                  <small>{t('failure', { reason: recovery.reversalError })}</small>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

/**
 * «Erstatten» (F-67, point 1): the amount starts at all that can still be
 * refunded; a smaller amount refunds a part. The confirmation names the
 * amount and what it does to access. A request key made once per dialog
 * keeps a repeated click from refunding twice.
 */
function RefundDialog({
  payment,
  csrfToken,
  onClose,
  onDone,
}: {
  payment: PaymentRecord;
  csrfToken: string;
  onClose: () => void;
  onDone: (result: RefundResult) => void;
}) {
  const t = useTranslations('admin.payments');
  const common = useTranslations('common');
  const problem = useAdminError();
  const amountText = useAmount(payment.currency);
  const [typed, setTyped] = useState(() => refundInput(payment.refundable, payment.currency));
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ amount?: string; reason?: string; other?: string }>({});
  const [busy, setBusy] = useState(false);
  const [requestKey] = useState(() => crypto.randomUUID());
  const parsed = refundAmountOf(typed, payment.currency, payment.refundable);
  const consequence = parsed.ok
    ? refundConsequenceOf(payment.kind, parsed.amount === payment.refundable)
    : null;

  function amountProblem(code: 'amount_invalid' | 'too_much'): string {
    return code === 'too_much'
      ? t('tooMuch', { amount: amountText(payment.refundable) })
      : problem(code);
  }

  async function confirm() {
    const next: { amount?: string; reason?: string } = {
      ...(parsed.ok ? {} : { amount: amountProblem(parsed.problem) }),
      ...(reason.trim() === '' ? { reason: problem('reason_missing') } : {}),
      ...([...reason.trim()].length > REFUND_REASON_MAX_LENGTH
        ? { reason: problem('refund_reason_too_long') }
        : {}),
    };
    setErrors(next);
    if (!parsed.ok || next.reason !== undefined) return;
    setBusy(true);
    const result = await callApi<RefundResult>(refundPath(payment), {
      method: 'POST',
      body: { amount: parsed.amount, reason, requestKey },
      csrfToken,
    });
    setBusy(false);
    if (result.ok) {
      onDone(result.data);
      return;
    }
    switch (result.code) {
      case 'too_much':
      case 'amount_invalid':
        setErrors({ amount: amountProblem(result.code) });
        break;
      case 'unanswered_in_full':
        setErrors({ amount: problem(result.code) });
        break;
      case 'reason_missing':
        setErrors({ reason: problem('reason_missing') });
        break;
      case 'reason_too_long':
        setErrors({ reason: problem('refund_reason_too_long') });
        break;
      default:
        setErrors({ other: problem(result.code) });
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('dialogTitle')}
      lede={t('dialogLede')}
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
            {parsed.ok ? t('confirm', { amount: amountText(parsed.amount) }) : t('refund')}
          </Button>
        </>
      }
    >
      <p className={own.subject}>{payment.itemName ?? t(`kindGone.${payment.kind}`)}</p>
      <TextField
        label={t('amount', { currency: payment.currency })}
        hint={t('amountHint', { amount: amountText(payment.refundable) })}
        error={errors.amount}
        value={typed}
        inputMode="decimal"
        autoComplete="off"
        disabled={busy}
        required
        onChange={(event) => {
          setTyped(event.target.value);
          setErrors(({ reason: kept }) => (kept === undefined ? {} : { reason: kept }));
        }}
      />
      <ReasonField
        label={t('refundReasonLabel')}
        hint={t('refundReasonHint')}
        value={reason}
        error={errors.reason ?? null}
        maxLength={REFUND_REASON_MAX_LENGTH}
        disabled={busy}
        onChange={(value) => {
          setReason(value);
          setErrors(({ amount: kept }) => (kept === undefined ? {} : { amount: kept }));
        }}
      />
      {consequence !== null && (
        <p className={own.quiet} aria-live="polite">
          {t(`consequence.${consequence}`)}
        </p>
      )}
      {errors.other !== undefined && (
        <p className={own.problem} role="alert">
          {errors.other}
        </p>
      )}
    </Dialog>
  );
}
