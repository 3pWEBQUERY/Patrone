import '@aera/ui/global';
import '../i18n/types';
import type { Metadata, Viewport } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages, getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { PAGE_ADDRESS_HEADER } from '../components/page/host';
import { STREAM_SOURCE_SURFACE, SURFACE_HEADER } from '../components/stream/surface';
import { SkipLink } from '../components/system/SkipLink';
import { SystemBand } from '../components/system/SystemBand';
import { PAGE_HOST_NAMESPACES, pickMessages } from '../i18n/client-messages';

export const metadata: Metadata = {
  title: 'Aera',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#fbf7ef',
};

/** OBS and Streamlabs lay the browser source over the stream: nothing behind it. */
const SEE_THROUGH = { background: 'transparent' } as const;

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [locale, t, requestHeaders] = await Promise.all([
    getLocale(),
    getTranslations('common'),
    headers(),
  ]);
  if (requestHeaders.get(SURFACE_HEADER) === STREAM_SOURCE_SURFACE) {
    return (
      <html lang={locale} style={SEE_THROUGH}>
        <body style={SEE_THROUGH}>
          <NextIntlClientProvider>{children}</NextIntlClientProvider>
        </body>
      </html>
    );
  }
  // A creator's page (marked by src/proxy.ts) hands the browser only the texts
  // its client components read; elsewhere the browser gets the whole catalogue.
  const clientMessages =
    requestHeaders.get(PAGE_ADDRESS_HEADER) === null
      ? {}
      : { messages: pickMessages(await getMessages(), PAGE_HOST_NAMESPACES) };
  return (
    <html lang={locale}>
      <body>
        {/* Every page names its main landmark id="main", as in the prototypes. */}
        <SkipLink label={t('skipToContent')} />
        <SystemBand />
        <NextIntlClientProvider {...clientMessages}>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
