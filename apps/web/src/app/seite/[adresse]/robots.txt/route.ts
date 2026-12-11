import { loadPlatformConfig } from '@aera/config';
import { pageUrl } from '../../../../components/page/host';
import { robotsTxt } from '../../../../components/page/seo';
import { loadPage } from '../load';

/**
 * robots.txt of a page's host (PRD S-6): open with the sitemap once the
 * page is live; closed for a draft and for an address without a page.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ adresse: string }> }) {
  const address = (await params).adresse;
  const page = await loadPage(address);
  const live = page !== null && page.status === 'live';
  const sitemap = new URL('sitemap.xml', pageUrl(address, loadPlatformConfig())).href;
  return new Response(robotsTxt(live, sitemap), {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      // Publishing and taking offline change it at once: asked anew each time.
      'cache-control': 'no-cache',
    },
  });
}
