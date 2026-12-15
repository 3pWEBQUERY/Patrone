import { loadPlatformConfig } from '@aera/config';
import { NextResponse, type NextRequest } from 'next/server';
import { addressOfHost, PAGE_ADDRESS_HEADER, pagePath } from './components/page/host';
import { ALERTS_PATH, STREAM_SOURCE_SURFACE, SURFACE_HEADER } from './components/stream/surface';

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
  const address = addressOfHost(request.headers.get('host') ?? '', platform);
  if (address === null) {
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

export const config = {
  // Assets, the app icons (F-68) and the API (next.config.ts forwards /v1 and
  // Stripe's events) are the same on every host; the events pass untouched,
  // signed as they are.
  matcher: [
    '/((?!_next/|v1/|webhooks/|icons/|favicon\\.ico|icon\\.svg|apple-icon\\.png|manifest\\.webmanifest).*)',
  ],
};
