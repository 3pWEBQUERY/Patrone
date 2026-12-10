import { loadPlatformConfig } from '@aera/config';
import { Wordmark } from '@aera/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { LanguageSwitch } from '../../components/LanguageSwitch';
import { galleryEnabled } from './enabled';
import { Gallery } from './Gallery';
import styles from './page.module.css';

export const metadata: Metadata = {
  title: 'Bauteile – Aera',
  robots: { index: false, follow: false },
};

// Development tool: shows every component of packages/ui in every state.
// Headings of this page are German only; product texts come from the catalogs.
export default async function ComponentsPage() {
  if (!galleryEnabled(process.env.NODE_ENV)) notFound();
  const { domain } = loadPlatformConfig();
  return (
    <main id="main" className={styles.page}>
      <header className={styles.head}>
        <Wordmark size={26} />
        <p className={styles.title}>Bauteile</p>
        <LanguageSwitch />
      </header>
      <Gallery address={`beispiel.${domain}`} />
    </main>
  );
}
