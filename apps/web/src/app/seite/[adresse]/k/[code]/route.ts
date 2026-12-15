import { loadPlatformConfig } from '@aera/config';
import { isShortLinkCode } from '@aera/domain';
import { headers } from 'next/headers';
import { PAGE_ADDRESS_HEADER } from '../../../../../components/page/host';
import { shortLinkTarget } from '../../../../../components/page/visit';

/**
 * A short link of a page, <address>.<domain>/k/<code> (F-48): sends the
 * visitor on to the page with the code, where the page reports the arrival
 * (`components/page/visit.ts`). Nothing is counted here, so a link preview
 * that only asks for the address counts as nothing. An unknown code still
 * leads to the page.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ adresse: string; code: string }> },
) {
  const { adresse: address, code } = await params;
  // Only requests for a page's host, as the proxy marks them.
  if ((await headers()).get(PAGE_ADDRESS_HEADER) !== address) {
    return new Response(null, { status: 404 });
  }
  const target = shortLinkTarget(
    address,
    isShortLinkCode(code) ? code : null,
    loadPlatformConfig(),
  );
  return new Response(null, {
    status: 302,
    headers: { location: target, 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
  });
}
