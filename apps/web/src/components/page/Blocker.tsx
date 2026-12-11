import { ButtonLink, Display } from '@aera/ui';
import { useTranslations } from 'next-intl';
import { CreatorBar } from './CreatorBar';
import styles from './MyArea.module.css';

/**
 * «Mein Bereich» while the onboarding is still open (template: #blocker):
 * the page only exists once the five steps are done.
 */
export function Blocker({ resumePath }: { resumePath: string }) {
  const t = useTranslations('page.blocker');
  return (
    <div className={styles.area}>
      <CreatorBar mode="page" saved={false} locked />
      <main id="main" className={styles.blocker}>
        <Display as="h1" second={t('titleSecond')}>
          {t('title')}
        </Display>
        <p>{t('text')}</p>
        <ButtonLink href={resumePath}>{t('action')}</ButtonLink>
      </main>
    </div>
  );
}
