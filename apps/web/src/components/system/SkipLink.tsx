'use client';

import type { MouseEvent } from 'react';

/**
 * Leads past the header into the main landmark (id="main" on every page).
 * Following the fragment would replace the address's own fragment, and the
 * pages opened from an e-mail keep their token there (/zahlung#token=…,
 * /zustimmung#token=…, /abmelden#token=…). So the link moves the focus into
 * the landmark itself: the address stays, and the next Tab starts inside the
 * main content in every browser. Without script the fragment still works.
 */
export function SkipLink({ label }: { label: string }) {
  function skip(event: MouseEvent<HTMLAnchorElement>) {
    const main = document.getElementById('main');
    if (main === null) return;
    event.preventDefault();
    if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
    main.focus();
  }
  return (
    <a href="#main" className="skip-link" onClick={skip}>
      {label}
    </a>
  );
}
