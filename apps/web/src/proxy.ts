import { loadPlatformConfig } from '@aera/config';
import { LOCALE_COOKIE, resolveLocale } from '@aera/i18n/locale';
import { NextResponse, type NextRequest } from 'next/server';
import { addressOfHost, PAGE_ADDRESS_HEADER, pagePath } from './components/page/host';
import { ALERTS_PATH, STREAM_SOURCE_SURFACE, SURFACE_HEADER } from './components/stream/surface';
import { isLocalizedPath, localizedHref, LOCALE_HEADER, splitLocalePath } from './i18n/paths';

let platform: { domain: string; webOrigin: string } | undefined;

/**
 * Pages on their own host (PRD S-1): a request for <address>.<domain> is
 * rendered by the page route, which only answers requests marked here. The
 * browser source of stream alerts (section 25) is marked too, so the root
 * layout leaves it bare.
 */
export function proxy(request: NextRequest) {
  platform ??= loadPlatformConfig();
  const headers = new Headers(request.headers);
  // Only this proxy says which page a request is for, and what it is drawn as.
  headers.delete(PAGE_ADDRESS_HEADER);
  headers.delete(SURFACE_HEADER);
  headers.delete(LOCALE_HEADER);
  const address = addressOfHost(request.headers.get('host') ?? '', platform);
  if (address === null) {
    const localized = localize(request, headers);
    if (localized !== null) return localized;
    // The browser source of stream alerts: drawn bare, over the stream.
    if (request.nextUrl.pathname === ALERTS_PATH)
      headers.set(SURFACE_HEADER, STREAM_SOURCE_SURFACE);
    return NextResponse.next({ request: { headers } });
  }
  headers.set(PAGE_ADDRESS_HEADER, address);
  const url = request.nextUrl.clone();
  url.pathname = pagePath(address, request.nextUrl.pathname);
  return NextResponse.rewrite(url, { request: { headers } });
}

/**
 * Addresses per language (F-31): /en and /en/entdecken are the English start
 * page and feed, / and /entdecken the German ones. Whoever chose English, or
 * whose browser asks for it without a choice, is sent from the German address
 * to the English one; an address with /en is always English. Other pages have
 * no /en address and are sent to their only one.
 */
function localize(request: NextRequest, headers: Headers): NextResponse | null {
  const { pathname, search } = request.nextUrl;
  const { locale, path } = splitLocalePath(pathname);
  if (locale !== null) {
    if (!isLocalizedPath(path)) return redirect(request, `${path}${search}`, 308);
    headers.set(LOCALE_HEADER, locale);
    const url = request.nextUrl.clone();
    url.pathname = path;
    return NextResponse.rewrite(url, { request: { headers } });
  }
  if (!isLocalizedPath(pathname)) return null;
  // A form sent to the page (the language switch) is answered where it was sent.
  if (request.method === 'GET' || request.method === 'HEAD') {
    const wanted = resolveLocale(
      request.cookies.get(LOCALE_COOKIE)?.value,
      request.headers.get('accept-language'),
    );
    if (wanted !== 'de-CH') {
      const response = redirect(request, localizedHref(`${pathname}${search}`, wanted), 307);
      response.headers.set('vary', 'accept-language, cookie');
      return response;
    }
  }
  headers.set(LOCALE_HEADER, 'de-CH');
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('vary', 'accept-language, cookie');
  return response;
}

function redirect(request: NextRequest, target: string, status: 307 | 308): NextResponse {
  return NextResponse.redirect(new URL(target, request.nextUrl), status);
}

export const config = {
  // Assets, the app icons (F-68) and the API (next.config.ts forwards /v1 and
  // Stripe's events) are the same on every host; the events pass untouched,
  // signed as they are.
  matcher: [
    '/((?!_next/|v1/|webhooks/|icons/|favicon\\.ico|icon\\.svg|apple-icon\\.png|manifest\\.webmanifest).*)',
  ],
};
