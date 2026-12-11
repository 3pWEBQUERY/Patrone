'use client';

import { AREAS, formatMoney, money } from '@aera/domain';
import { ButtonLink, Icon, TextButton } from '@aera/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { MY_AREA_PATH } from '../../page/model';
import { checklistOf, tipAmountsText, type ChecklistItem } from '../model';
import type { StepContext } from '../OnboardingFlow';
import styles from '../Onboarding.module.css';
import { StepTitle } from './common';

/**
 * The end of the onboarding: the draft exists and is not public, and the
 * checklist shows what is done and what is missing before it can go live
 * (template: renderDone; MB-5, MB-6).
 */
export function DoneStep({ state, go }: StepContext) {
  const t = useTranslations('onboarding');
  const format = useFormatter();
  const locale = useLocale();
  const items = checklistOf(state);
  const done = items.filter((item) => item.done).length;

  function textOf(item: ChecklistItem): { text: string; sub: string } {
    switch (item.id) {
      case 'nameAddress':
        return { text: t('done.nameAddress'), sub: item.host };
      case 'areas':
        return {
          text: t('done.areas'),
          sub: AREAS.filter((area) => item.areas.includes(area))
            .map((area) => t(`areas.${area}Name`))
            .join(', '),
        };
      case 'look':
        return {
          text: t('done.look'),
          sub: t('done.lookParts', { avatar: String(item.avatar), cover: String(item.cover) }),
        };
      case 'offerTier':
        return {
          text: t('done.offer'),
          sub: t('done.offerTier', {
            name: item.name,
            price: formatMoney(money(BigInt(item.amount), item.currency), locale, {
              style: 'price',
            }),
          }),
        };
      case 'offerTip':
        return {
          text: t('done.offer'),
          sub: t('done.offerTip', { amounts: tipAmountsText(item.amounts, item.currency) }),
        };
      case 'consent': {
        const { guardian } = item;
        const date = (value: string | null) =>
          value === null ? '' : format.dateTime(new Date(value), { dateStyle: 'long' });
        const sub =
          guardian.status === 'given'
            ? t('done.consentGiven', { date: date(guardian.givenAt) })
            : guardian.status === 'revoked'
              ? t('done.consentRevoked', { date: date(guardian.revokedAt) })
              : t('done.consentRequested', { email: guardian.email });
        return { text: t('done.consent', { name: guardian.name }), sub };
      }
      case 'pictures':
        return { text: t('done.pictures'), sub: t('done.picturesSub') };
      case 'tiers':
        return { text: t('done.tiers'), sub: t('done.tiersSub') };
      case 'firstOffer':
        return { text: t('done.firstOffer'), sub: t('done.firstOfferSub') };
      case 'payout':
        return {
          text: t('done.payout'),
          sub: item.minor ? t('done.payoutSubMinor') : t('done.payoutSub'),
        };
      case 'patreon':
        return { text: t('done.patreon'), sub: t('done.patreonSub') };
      case 'firstPost':
        return { text: t('done.firstPost'), sub: '' };
      case 'publish':
        return { text: t('done.publish'), sub: '' };
    }
  }

  return (
    <section>
      <StepTitle first={t('done.title')} second={t('done.titleSecond')} />
      <p className={styles.lede}>{t('done.lede')}</p>
      <p className={styles.tally}>{t('done.tally', { done, open: items.length - done })}</p>
      <ul className={styles.check}>
        {items.map((item) => {
          const { text, sub } = textOf(item);
          return (
            <li key={item.id} data-done={item.done}>
              <span className={styles.mark} aria-hidden="true">
                {item.done && <Icon name="tick" />}
              </span>
              <b>
                <span className="sr-only">{item.done ? t('done.isDone') : t('done.isOpen')}</span>
                {text}
              </b>
              {sub !== '' && <small>{sub}</small>}
            </li>
          );
        })}
      </ul>
      <div className={styles.actions}>
        <ButtonLink href={MY_AREA_PATH}>{t('done.toPage')}</ButtonLink>
        <TextButton onClick={() => go('name')}>{t('done.edit')}</TextButton>
      </div>
    </section>
  );
}
