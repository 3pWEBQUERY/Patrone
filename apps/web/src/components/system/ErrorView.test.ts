import { messages } from '@aera/i18n';
import { NextIntlClientProvider } from 'next-intl';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ErrorView } from './ErrorView';

/**
 * The page for a failed render (app/error.tsx). The browser tests cannot
 * make a page fail without a route only for tests, so its markup is checked
 * here: a title, one heading, the main landmark the skip link leads to, and
 * the two ways on as a button and a link.
 */
function render(locale: 'de-CH' | 'en'): string {
  return renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale,
      messages: messages[locale],
      children: createElement(ErrorView, { onRetry: () => undefined }),
    }),
  );
}

describe('ErrorView', () => {
  it('says that the page failed and offers to try again, in German', () => {
    const html = render('de-CH');
    expect(html).toContain('<title>Fehler – Aera</title>');
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).toMatch(/<h1\b[^>]*>.*Das hat.*nicht geklappt\..*<\/h1>/s);
    expect(html).toContain('<main id="main"');
    expect(html).toMatch(/<button\b[^>]*type="button"[^>]*>.*Noch einmal versuchen.*<\/button>/s);
    expect(html).toMatch(/<a\b[^>]*href="\/"[^>]*>.*Startseite öffnen.*<\/a>/s);
    expect(html).toContain('Versuch es noch einmal oder fang auf der Startseite an.');
  });

  it('speaks English for an English visitor', () => {
    const html = render('en');
    expect(html).toContain('<title>Error – Aera</title>');
    expect(html).toContain('didn’t work.');
    expect(html).toContain('Try again');
    expect(html).toContain('Open the home page');
  });
});
