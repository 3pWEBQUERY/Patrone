import { loadPlatformConfig } from '@aera/config';
import { NextResponse, type NextRequest } from 'next/server';
import { addressOfHost, PAGE_ADDRESS_HEADER, pagePath } from './components/page/host';

let platform: { domain: string; webOrigin: string } | undefined;

/**
 * Pages on their own host (PRD S-1): a request for <address>.<domain> is
 * rendered by the page route, which only answers requests marked here.
 */
export function proxy(request: NextRequest) {
  platform ??= loadPlatformConfig();
  const headers = new Headers(request.headers);
  // Only this proxy says which page a request is for.
  headers.delete(PAGE_ADDRESS_HEADER);
  const address = addressOfHost(request.headers.get('host') ?? '', platform);
  if (address === null) return NextResponse.next({ request: { headers } });
  headers.set(PAGE_ADDRESS_HEADER, address);
  const url = request.nextUrl.clone();
  url.pathname = pagePath(address, request.nextUrl.pathname);
  return NextResponse.rewrite(url, { request: { headers } });
}

export const config = {
  // Assets and the API (next.config.ts forwards /v1) are the same on every host.
  matcher: ['/((?!_next/|v1/|favicon\\.ico).*)'],
};
