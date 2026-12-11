import { getLocale, getTranslations } from 'next-intl/server';
import { getSystemMessages } from '../../auth/server';
import styles from './SystemBand.module.css';

/**
 * The band of the platform's system messages (A-9), on top of every page,
 * creator pages included, in the visitor's language.
 */
export async function SystemBand() {
  const [messages, locale, t] = await Promise.all([
    getSystemMessages(),
    getLocale(),
    getTranslations('moderation'),
  ]);
  if (messages.length === 0) return null;
  return (
    <aside className={styles.band} aria-label={t('band')}>
      {messages.map((message) => (
        <p key={message.id} lang={locale === 'de-CH' ? 'de-CH' : 'en'}>
          {locale === 'de-CH' ? message.textDe : message.textEn}
        </p>
      ))}
    </aside>
  );
}
