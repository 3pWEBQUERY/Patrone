import { Bars, Display } from '@aera/ui';
import { getTranslations } from 'next-intl/server';
import styles from './StartStage.module.css';

const STEPS = ['name', 'types', 'areas', 'look', 'offer'] as const;

/** The stage beside the start step: how the onboarding goes («So läuft es ab»). */
export async function StartStage() {
  const t = await getTranslations('auth.start');
  return (
    <aside className={styles.stage} aria-label={t('stageLabel')}>
      <p className={styles.cap}>
        <span>
          <Bars className={styles.bars} />
          {t('stageTitle')}
        </span>
      </p>
      <div className={styles.mid}>
        <div className={styles.intro}>
          <Display as="p" className={styles.display} second={t('introTitleSecond')}>
            {t('introTitle')}
          </Display>
          <ol>
            {STEPS.map((step) => (
              <li key={step}>
                <b>{t(`steps.${step}.title`)}</b>
                <span>{t(`steps.${step}.text`)}</span>
              </li>
            ))}
          </ol>
          <p>{t('introNote')}</p>
        </div>
      </div>
      <div className={styles.note} aria-hidden="true" />
    </aside>
  );
}
