'use client';

import { Badge, Icon } from '@aera/ui';
import { useLocale, useTranslations } from 'next-intl';
import { priceText } from '../page/offers';
import { useDay } from '../page/PostCards';
import { refundsInOrder, refundStateOf, type Refunded } from './refunds';
import styles from './Refunds.module.css';

/** «Erstattet» or «Teilweise erstattet» beside a payment; nothing without a refund. */
export function RefundState({ payment }: { payment: Refunded }) {
  const t = useTranslations('fanArea.refunds');
  const state = refundStateOf(payment);
  if (state === null) return null;
  return (
    <span className={styles.state}>
      <Badge tone={state === 'refunded' ? 'off' : 'draft'}>
        {state === 'refunded' ? t('refunded') : t('partlyRefunded')}
      </Badge>
    </span>
  );
}

/**
 * The refunds of a payment, oldest first, each with its credit note once
 * it is numbered (F-57). The link is named by the payment it belongs to.
 */
export function RefundList({
  payment,
  creditNotePath,
  describedBy,
}: {
  payment: Refunded;
  creditNotePath: (refundId: string) => string;
  /** The id of the payment's title. */
  describedBy: string;
}) {
  const t = useTranslations('fanArea.refunds');
  const locale = useLocale();
  const day = useDay();
  if (payment.refunds.length === 0) return null;
  return (
    <ul className={styles.refunds}>
      {refundsInOrder(payment.refunds).map((refund) => (
        <li key={refund.id}>
          <small>
            {t('refundLine', {
              amount: priceText({ amount: refund.amount, currency: refund.currency }, locale),
              date: day(refund.refundedAt),
            })}
          </small>
          {refund.creditNoteNumber === null ? (
            <small>{t('creditNotePending')}</small>
          ) : (
            <>
              <a href={creditNotePath(refund.id)} aria-describedby={describedBy}>
                <Icon name="file" />
                {t('creditNote')}
              </a>
              <small>{refund.creditNoteNumber}</small>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
