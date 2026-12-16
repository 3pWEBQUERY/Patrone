import { isShortLinkCode } from '@aera/domain';
import { pageUrl } from './host';

/**
 * Where a visitor came from (F-48): what the page reports on arrival. The
 * API counts a short link's click and, only for a signed-in fan who
 * consents to the measurement, keeps the channel in a cookie of its own.
 * Nothing here is stored in the browser.
 */

/** The parameter a short link hands its code to the page with. */
export const SHORT_LINK_PARAM = 'k';

/** Where a short link sends the visitor: the page, with its code if valid. */
export function shortLinkTarget(
  address: string,
  code: string | null,
  platform: { domain: string; webOrigin: string },
): string {
  const url = new URL(pageUrl(address, platform));
  if (code !== null) url.searchParams.set(SHORT_LINK_PARAM, code);
  return url.href;
}

export function visitPath(address: string): string {
  return `/v1/pages/${encodeURIComponent(address)}/visit`;
}

/** What the page reports: the short link, `utm_source` and the referrer. */
export interface Arrival {
  readonly link: string | null;
  readonly source: string | null;
  readonly referrer: string | null;
}

const SOURCE_MAX = 200;
const REFERRER_MAX = 2000;

/** The arrival in an address and a referrer; what the API would refuse is left out. */
export function arrivalOf(href: string, referrer: string): Arrival {
  const params = new URL(href).searchParams;
  const link = params.get(SHORT_LINK_PARAM);
  const source = params.get('utm_source');
  return {
    link: link !== null && isShortLinkCode(link) ? link : null,
    source: source !== null && source.length <= SOURCE_MAX ? source : null,
    referrer: referrer !== '' && referrer.length <= REFERRER_MAX ? referrer : null,
  };
}

/**
 * Whether the arrival is worth reporting: a short link always (its click
 * counts for anybody), the rest only for a signed-in visitor, the only one
 * whose channel can be kept.
 */
export function reportsArrival(arrival: Arrival, signedIn: boolean): boolean {
  return arrival.link !== null || signedIn;
}

/** The address without the short link's code, so a copied or reloaded link does not count again. */
export function withoutShortLink(href: string): string | null {
  const url = new URL(href);
  if (!url.searchParams.has(SHORT_LINK_PARAM)) return null;
  url.searchParams.delete(SHORT_LINK_PARAM);
  return `${url.pathname}${url.search}${url.hash}`;
}
