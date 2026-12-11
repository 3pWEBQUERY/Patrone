'use client';

import {
  CREATOR_TYPES,
  formatMoney,
  initialsOf,
  LATER_AREAS,
  money,
  ONBOARDING_CURRENCY,
  readableOn,
  tipSet,
  type Area,
  type OnboardingStep,
} from '@aera/domain';
import { Bars, Icon } from '@aera/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { areaOn, readPrice, stageTone, type Drafts } from './model';
import styles from './Stage.module.css';

/** Areas that appear as a tab of the page, in this order. */
const TAB_AREAS: readonly Area[] = ['posts', 'membership', 'shop', 'courses', 'forum'];

export interface StagePictures {
  readonly avatar: string | null;
  readonly cover: string | null;
}

export interface StageProps {
  step: OnboardingStep;
  drafts: Drafts;
  minor: boolean;
  domain: string;
  pictures: StagePictures;
}

/**
 * The stage beside the questions: the page as it will look, updated with
 * every answer, on the colour of the step (template: renderStage, renderPreview).
 */
export function Stage({ step, drafts, minor, domain, pictures }: StageProps) {
  const t = useTranslations('onboarding');
  const locale = useLocale();
  const ready = useRef(false);
  useEffect(() => {
    ready.current = true;
  }, []);

  const tone = stageTone(step, drafts.color);
  const on = (area: Area) => areaOn(area, drafts, minor);
  const name = drafts.name.name.trim();
  const letters = initialsOf(name, locale);
  const address = `${drafts.name.address === '' ? t('stage.address') : drafts.name.address}.${domain}`;
  const types = CREATOR_TYPES.filter((type) => type !== 'other' && drafts.types.includes(type))
    .map((type) => t(`types.${type}.name`))
    .join(', ');

  const calls: { id: string; text: string; main: boolean }[] = [];
  if (on('membership')) calls.push({ id: 'join', text: t('stage.join'), main: true });
  if (on('tips')) calls.push({ id: 'tip', text: t('stage.tip'), main: !on('membership') });
  if (on('inbox')) calls.push({ id: 'write', text: t('stage.write'), main: false });

  const tabs = TAB_AREAS.filter(on);
  const style = {
    '--stage': tone,
    '--stage-fg': readableOn(tone),
  } as CSSProperties;
  const previewStyle = {
    '--accent': drafts.color,
    '--on-accent': readableOn(drafts.color),
  } as CSSProperties;

  return (
    <aside className={styles.stage} id="stage" aria-label={t('stage.label')} style={style}>
      <p className={styles.cap}>
        <span>
          <Bars className={styles.capBars} />
          {t('stage.title')}
        </span>
      </p>
      <div className={styles.mid}>
        <div className={styles.preview} style={previewStyle}>
          <div className={styles.bar}>
            <p className={styles.addr}>
              <Icon name="lock" />
              <span>{address}</span>
            </p>
            <span className={styles.draft}>{t('stage.draft')}</span>
          </div>
          <div className={styles.cover}>
            {pictures.cover !== null && <img src={pictures.cover} alt="" />}
          </div>
          <div className={styles.head}>
            <div className={styles.avatar}>
              {letters === '' ? <Bars className={styles.avatarBars} /> : <span>{letters}</span>}
              {pictures.avatar !== null && <img src={pictures.avatar} alt="" />}
            </div>
            <p className={name === '' ? `${styles.name} ${styles.ghost}` : styles.name}>
              {name === '' ? t('stage.pageName') : name}
            </p>
            <p className={styles.types}>{types}</p>
            <div className={styles.cta}>
              {calls.map((call) => (
                <Appear key={call.id} ready={ready} className={call.main ? styles.main : undefined}>
                  {call.text}
                </Appear>
              ))}
            </div>
          </div>
          <div className={styles.tabs}>
            {tabs.map((area) => (
              <Appear key={area} ready={ready}>
                {t(`areas.${area}Name`)}
                {LATER_AREAS.has(area) && <sup>{t('stage.soon')}</sup>}
              </Appear>
            ))}
          </div>
          <div className={styles.body}>
            <OfferPreview drafts={drafts} ready={ready} />
            <p className={styles.empty}>{on('posts') ? t('stage.firstPost') : t('stage.empty')}</p>
          </div>
        </div>
      </div>
      <p className={styles.note}>{step === 'areas' && on('stream') ? t('stage.streamNote') : ''}</p>
    </aside>
  );
}

function OfferPreview({ drafts, ready }: { drafts: Drafts; ready: RefObject<boolean> }) {
  const t = useTranslations('onboarding');
  const locale = useLocale();
  const offer = drafts.offer;
  const format = (amount: number) =>
    formatMoney(money(BigInt(amount), ONBOARDING_CURRENCY), locale, { style: 'price' });
  if (offer.kind === 'tier') {
    const price = readPrice(offer.priceText);
    return (
      <Appear key="tier" ready={ready} as="div" className={styles.offer}>
        <div>
          <small>{t('stage.tierLabel')}</small>
          <b>{offer.tierName.trim() === '' ? t('offer.tierNameSuggested') : offer.tierName}</b>
        </div>
        {price.ok && (
          <span className={styles.amount}>
            {t('stage.perMonth', { price: format(price.amount) })}
          </span>
        )}
      </Appear>
    );
  }
  if (offer.kind === 'tip') {
    return (
      <Appear key="tip" ready={ready} as="div" className={`${styles.offer} ${styles.tipOffer}`}>
        <small>{t('stage.tipLabel')}</small>
        <div className={styles.chips}>
          {tipSet(offer.tipSet).amounts.map((amount) => (
            <span key={amount}>{format(amount)}</span>
          ))}
          <span>{t('stage.ownAmount')}</span>
        </div>
      </Appear>
    );
  }
  return null;
}

/** A part of the preview that rises into place when it is added (template: syncList). */
function Appear({
  ready,
  as: Tag = 'span',
  className,
  children,
}: {
  ready: RefObject<boolean>;
  as?: 'span' | 'div';
  className?: string | undefined;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!ready.current || node === null || typeof node.animate !== 'function') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    node.animate(
      [
        { opacity: 0, transform: 'translateY(8px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 380, easing: 'cubic-bezier(.16,1,.3,1)' },
    );
  }, [ready]);
  return Tag === 'div' ? (
    <div ref={ref as RefObject<HTMLDivElement>} className={className}>
      {children}
    </div>
  ) : (
    <span ref={ref as RefObject<HTMLSpanElement>} className={className}>
      {children}
    </span>
  );
}
