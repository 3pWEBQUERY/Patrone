import '@aera/ui/global';
import '../i18n/types';
import type { Metadata, Viewport } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { SystemBand } from '../components/system/SystemBand';

export const metadata: Metadata = {
  title: 'Aera',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#fbf7ef',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [locale, t] = await Promise.all([getLocale(), getTranslations('common')]);
  return (
    <html lang={locale}>
      <body>
        {/* Every page names its main landmark id="main", as in the prototypes. */}
        <a href="#main" className="skip-link">
          {t('skipToContent')}
        </a>
        <SystemBand />
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
