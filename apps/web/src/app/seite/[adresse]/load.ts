import { headers } from 'next/headers';
import { getPublicPage } from '../../../auth/server';
import { PAGE_ADDRESS_HEADER } from '../../../components/page/host';
import type { PublicPageView } from '../../../components/page/model';

/**
 * The page for a request the proxy marked (src/proxy.ts), as the API hands
 * it to the person asking: live for everyone, a draft for its team only.
 * Null when the request did not come through the proxy or there is no
 * such page for this person.
 */
export async function loadPage(address: string): Promise<PublicPageView | null> {
  const marked = (await headers()).get(PAGE_ADDRESS_HEADER);
  if (marked === null || marked !== address) return null;
  return getPublicPage(address);
}
