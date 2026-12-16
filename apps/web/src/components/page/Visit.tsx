'use client';

import { useEffect } from 'react';
import { arrivalOf, visitPath, withoutShortLink } from './visit';

/**
 * The pages reported since the document loaded: once per load, however
 * often the reporter mounts (twice in React's strict mode, again after a
 * step inside the app). A second report without the short link's code
 * would otherwise race the first and could name «Direkt» instead.
 */
const reported = new Set<string>();

/**
 * Reports every visitor's arrival on the page once (F-48): it counts for
 * «Vom Besuch zum Mitglied» (F-87) and, through a short link, as a click.
 * A lost report is a lost count, nothing more. Drawn only on the page itself, never in the
 * team's preview.
 */
export function VisitReport({ address, csrfToken }: { address: string; csrfToken: string | null }) {
  useEffect(() => {
    if (reported.has(address)) return;
    reported.add(address);
    const arrival = arrivalOf(window.location.href, document.referrer);
    const cleaned = withoutShortLink(window.location.href);
    if (cleaned !== null) window.history.replaceState(window.history.state, '', cleaned);
    void fetch(visitPath(address), {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'content-type': 'application/json',
        ...(csrfToken === null ? {} : { 'x-csrf-token': csrfToken }),
      },
      body: JSON.stringify(arrival),
    }).catch(() => undefined);
  }, [address, csrfToken]);
  return null;
}
