import { priceFor, TAB_PATHS } from '@aera/domain';
import {
  avatarSource,
  coverSources,
  productAnchor,
  sectionAnchor,
  type Price,
  type PublicPageView,
} from './model';
import { mainMonthPrice } from './offers';

/**
 * What a page tells search engines and link previews (PRD S-6), and the
 * compact link page for social networks (S-5). Everything here comes from
 * what the API hands to anyone: nothing locked can get in.
 */

export interface Preview {
  readonly title: string;
  readonly description: string;
  /** An absolute link to the cover, else to the profile picture. */
  readonly image: string | null;
  /** A cover is wide enough for a large preview. */
  readonly large: boolean;
  /** Only a page that is live may be indexed; a draft never. */
  readonly index: boolean;
}

/** The page's own texts where the creator left the fields empty. */
export function previewOf(
  page: Pick<
    PublicPageView,
    'creatorId' | 'status' | 'closing' | 'tagline' | 'seo' | 'cover' | 'avatar'
  >,
  fallbackTitle: string,
  url: string,
): Preview {
  const picture =
    page.cover !== null
      ? coverSources(page.creatorId, page.cover.id).src.replace(/\/w900$/, '/w1800')
      : page.avatar !== null
        ? avatarSource(page.creatorId, page.avatar.id)
        : null;
  return {
    title: page.seo.title === '' ? fallbackTitle : page.seo.title,
    description: page.seo.description === '' ? page.tagline : page.seo.description,
    image: picture === null ? null : new URL(picture, url).href,
    large: page.cover !== null,
    // A page that runs out is seen by its members only (section 20a).
    index: page.status === 'live' && !page.closing,
  };
}

/** The newest date the page changed for fans: going live or its newest post. */
export function lastChange(page: Pick<PublicPageView, 'publishedAt' | 'sections'>): string | null {
  const dates = [page.publishedAt];
  for (const section of page.sections) {
    if (section.kind === 'posts') dates.push(...section.posts.map((post) => post.publishedAt));
  }
  const known = dates.filter((date): date is string => date !== null);
  if (known.length === 0) return null;
  return known.reduce((newest, date) => (Date.parse(date) > Date.parse(newest) ? date : newest));
}

const XML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

function xml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => XML_ESCAPES[character] ?? character);
}

/** A sitemap (sitemaps.org 0.9) of the given addresses. */
export function sitemapXml(
  entries: readonly { readonly loc: string; readonly lastmod: string | null }[],
): string {
  const urls = entries.map(
    (entry) =>
      `  <url>\n    <loc>${xml(entry.loc)}</loc>\n` +
      (entry.lastmod === null ? '' : `    <lastmod>${xml(entry.lastmod)}</lastmod>\n`) +
      '  </url>\n',
  );
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.join('') +
    '</urlset>\n'
  );
}

/** robots.txt of a page's host: a live page with its sitemap, a draft closed. */
export function robotsTxt(live: boolean, sitemap: string): string {
  return live ? `User-agent: *\nAllow: /\n\nSitemap: ${sitemap}\n` : 'User-agent: *\nDisallow: /\n';
}

/** One link of the link page, to its place on the page. */
export type LinkEntry =
  | {
      readonly kind: 'tier';
      readonly id: string;
      readonly name: string;
      /** Null for the free tier. */
      readonly price: Price | null;
      readonly href: string;
    }
  | {
      readonly kind: 'product';
      readonly id: string;
      readonly name: string;
      readonly price: Price | null;
      readonly flexible: boolean;
      readonly href: string;
    }
  | { readonly kind: 'tips' | 'posts'; readonly href: string };

/**
 * Everything the page offers, in the page's order (S-5): each tier and
 * product with its price in the main currency, tips and the posts.
 */
export function linkEntries(
  page: Pick<PublicPageView, 'sections' | 'currency' | 'closing'>,
  /** The fan's currency (F-39); a price without it shows in the main one. */
  currency: string = page.currency,
): LinkEntry[] {
  // A page that runs out offers nothing new (section 20a): only its posts stay.
  const sections = page.closing
    ? page.sections.filter((section) => section.kind === 'posts')
    : page.sections;
  return sections.flatMap((section): LinkEntry[] => {
    // Where the entry leads, below the page's address: «Start» or the tab (F-91).
    const anchor = `#${sectionAnchor(section.kind)}`;
    switch (section.kind) {
      case 'membership':
        return section.tiers.map((tier) => ({
          kind: 'tier',
          id: tier.id,
          name: tier.name,
          price:
            tier.kind === 'free'
              ? null
              : (mainMonthPrice(tier, currency) ?? mainMonthPrice(tier, page.currency)),
          href: anchor,
        }));
      case 'shop':
        return section.products.map((product) => ({
          kind: 'product',
          id: product.id,
          name: product.name,
          price: priceFor(product.prices, currency, page.currency),
          flexible: product.priceKind === 'flexible',
          href: `${TAB_PATHS.shop}#${productAnchor(product.id)}`,
        }));
      case 'tips':
        return [{ kind: 'tips', href: anchor }];
      case 'posts':
        return section.posts.length > 0 ? [{ kind: 'posts', href: TAB_PATHS.posts }] : [];
      case 'about':
      case 'faq':
      case 'forum':
      case 'channels':
        return [];
    }
  });
}
