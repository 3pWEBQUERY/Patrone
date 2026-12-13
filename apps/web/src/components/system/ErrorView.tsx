import { Button, ButtonLink, Display, Wordmark } from '@aera/ui';
import { useTranslations } from 'next-intl';
import styles from '../auth/auth.module.css';
import shell from '../auth/AuthShell.module.css';

/**
 * What a page shows when it fails to render (app/error.tsx): the frame of
 * the sign-in pages, without the language switch, which needs the server.
 * It names no cause; the server has logged it. «Startseite öffnen» leads to
 * the start of the host the person is on.
 */
export function ErrorView({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations('errorPage');
  return (
    <div className={shell.single}>
      <title>{`${t('pageTitle')} – Aera`}</title>
      <div className={shell.panel}>
        <header className={shell.top}>
          <Wordmark size={27} />
        </header>
        <main id="main" className={shell.main}>
          <Display second={t('titleSecond')}>{t('title')}</Display>
          <p className={styles.lede}>{t('lede')}</p>
          <div className={styles.actions}>
            <Button onClick={onRetry}>{t('retry')}</Button>
            <ButtonLink href="/" variant="line">
              {t('home')}
            </ButtonLink>
          </div>
        </main>
      </div>
    </div>
  );
}
