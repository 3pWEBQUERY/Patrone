/**
 * Which page a request is for (PRD S-1): every page lives at
 * <address>.<domain>; the domain itself and the web origin's host are the
 * platform. Own domains come with BAUPLAN section 17.
 */

/** Set by the proxy on requests for a page, and only by it. */
export const PAGE_ADDRESS_HEADER = 'x-aera-page-address';

/** Where pages are rendered inside the app; the proxy rewrites to it. */
export const PAGE_ROUTE = '/seite';

const ADDRESS = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

/** The address of the page a host belongs to; null for the platform and other hosts. */
export function addressOfHost(
  host: string,
  platform: { domain: string; webOrigin: string },
): string | null {
  const name = host.trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  const domain = platform.domain.toLowerCase();
  if (name === domain || name === new URL(platform.webOrigin).hostname.toLowerCase()) return null;
  const suffix = `.${domain}`;
  if (!name.endsWith(suffix)) return null;
  const label = name.slice(0, -suffix.length);
  return ADDRESS.test(label) ? label : null;
}

/** The address of a page as a link: the web origin's scheme and port on <address>.<domain>. */
export function pageUrl(address: string, platform: { domain: string; webOrigin: string }): string {
  const origin = new URL(platform.webOrigin);
  const port = origin.port === '' ? '' : `:${origin.port}`;
  return `${origin.protocol}//${address}.${platform.domain}${port}/`;
}

/** The path inside the app that renders a page and what lies below it. */
export function pagePath(address: string, pathname: string): string {
  const rest = pathname === '/' ? '' : pathname;
  return `${PAGE_ROUTE}/${address}${rest}`;
}
