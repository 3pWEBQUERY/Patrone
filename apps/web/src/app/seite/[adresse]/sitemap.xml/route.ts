import { loadPlatformConfig } from '@aera/config';
import { pageUrl } from '../../../../components/page/host';
import { lastChange, sitemapXml } from '../../../../components/page/seo';
import { loadPage } from '../load';

/**
 * The sitemap of a page's host (PRD S-6): the page and its link page, only
 * once the page is live. Posts have no address of their own; they are part
 * of the page, so nothing locked can get into the sitemap.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ adresse: string }> }) {
  const page = await loadPage((await params).adresse);
  if (page === null || page.status !== 'live') {
    return new Response('Not found\n', {
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
    });
  }
  const url = pageUrl(page.address, loadPlatformConfig());
  const lastmod = lastChange(page);
  const body = sitemapXml([
    { loc: url, lastmod },
    { loc: new URL('links', url).href, lastmod },
  ]);
  return new Response(body, {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      // Taken offline, the page leaves the sitemap at once.
      'cache-control': 'no-cache',
    },
  });
}
