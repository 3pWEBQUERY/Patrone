import { describe, expect, it } from 'vitest';
import type { PostFanView, PublicPageView } from './model';
import { lastChange, linkEntries, previewOf, robotsTxt, sitemapXml } from './seo';

const post = (id: string, publishedAt: string | null) => ({ id, publishedAt }) as PostFanView;

const page = (change: Partial<PublicPageView> = {}): PublicPageView => ({
  creatorId: 'c1',
  memberCount: null,
  postCount: null,
  address: 'mira',
  status: 'live',
  publishedAt: '2026-12-01T10:00:00.000Z',
  seo: { title: '', description: '' },
  name: 'Mira',
  tagline: 'Neue Songs jede Woche.',
  accentColor: '#ffb38c',
  avatar: null,
  cover: null,
  logo: null,
  font: 'clear',
  mode: 'light',
  types: ['music'],
  currency: 'CHF',
  closing: false,
  madeWith: true,
  sections: [],
  ...change,
});

const URL_OF_PAGE = 'https://mira.aera.ch/';

describe('previews and search engines', () => {
  it('falls back to the page title and the tagline', () => {
    expect(previewOf(page(), 'Mira – Aera', URL_OF_PAGE)).toEqual({
      title: 'Mira – Aera',
      description: 'Neue Songs jede Woche.',
      image: null,
      large: false,
      index: true,
    });
  });

  it('takes the texts of the creator', () => {
    const own = page({ seo: { title: 'Mira – Musik', description: 'Songs und Samples.' } });
    expect(previewOf(own, 'Mira – Aera', URL_OF_PAGE)).toMatchObject({
      title: 'Mira – Musik',
      description: 'Songs und Samples.',
    });
  });

  it('shows the cover large, else the profile picture', () => {
    const covered = page({ cover: { id: 'm1' }, avatar: { id: 'm2' } });
    expect(previewOf(covered, 'Mira – Aera', URL_OF_PAGE)).toMatchObject({
      image: 'https://mira.aera.ch/v1/creators/c1/media/m1/files/w1800',
      large: true,
    });
    const avatar = page({ avatar: { id: 'm2' } });
    expect(previewOf(avatar, 'Mira – Aera', URL_OF_PAGE)).toMatchObject({
      image: 'https://mira.aera.ch/v1/creators/c1/media/m2/files/s400',
      large: false,
    });
  });

  it('never lets a draft be indexed', () => {
    const draft = page({ status: 'draft', publishedAt: null });
    expect(previewOf(draft, 'Mira – Aera', URL_OF_PAGE).index).toBe(false);
  });

  it('keeps a page that runs out from search engines (section 20a)', () => {
    expect(previewOf(page({ closing: true }), 'Mira – Aera', URL_OF_PAGE).index).toBe(false);
  });
});

describe('sitemap and robots.txt', () => {
  it('dates a page by its newest post or by going live', () => {
    expect(lastChange(page())).toBe('2026-12-01T10:00:00.000Z');
    const posts = page({
      sections: [
        {
          kind: 'posts',
          collections: [],
          next: null,
          posts: [
            post('p1', '2026-12-05T08:00:00.000Z'),
            post('p2', null),
            post('p3', '2026-12-03T08:00:00.000Z'),
          ],
        },
      ],
    });
    expect(lastChange(posts)).toBe('2026-12-05T08:00:00.000Z');
    expect(lastChange(page({ publishedAt: null }))).toBeNull();
  });

  it('lists the addresses, escaped', () => {
    const xml = sitemapXml([
      { loc: 'https://mira.aera.ch/', lastmod: '2026-12-01T10:00:00.000Z' },
      { loc: 'https://mira.aera.ch/links?a=1&b=2', lastmod: null },
    ]);
    expect(xml).toBe(
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        '  <url>\n    <loc>https://mira.aera.ch/</loc>\n' +
        '    <lastmod>2026-12-01T10:00:00.000Z</lastmod>\n  </url>\n' +
        '  <url>\n    <loc>https://mira.aera.ch/links?a=1&amp;b=2</loc>\n  </url>\n' +
        '</urlset>\n',
    );
  });

  it('opens a live page to crawlers and keeps a draft closed', () => {
    expect(robotsTxt(true, 'https://mira.aera.ch/sitemap.xml')).toBe(
      'User-agent: *\nAllow: /\n\nSitemap: https://mira.aera.ch/sitemap.xml\n',
    );
    expect(robotsTxt(false, 'https://mira.aera.ch/sitemap.xml')).toBe(
      'User-agent: *\nDisallow: /\n',
    );
  });
});

describe('the link page (S-5)', () => {
  it('lists every offer in the page order, with its price in the main currency', () => {
    const offers = page({
      sections: [
        { kind: 'about', text: 'Hallo' },
        {
          kind: 'tips',
          amounts: [300],
          currency: 'CHF',
          currencies: ['CHF'],
          messageMaxLength: 200,
        },
        {
          kind: 'membership',
          tiers: [
            {
              id: 'f',
              kind: 'free',
              name: 'Follower',
              benefits: [],
              prices: [],
              seatsLeft: null,
            },
            {
              id: 't1',
              kind: 'paid',
              name: 'Fan',
              benefits: [],
              prices: [
                { currency: 'USD', interval: 'month', amount: 600 },
                { currency: 'CHF', interval: 'year', amount: 5000 },
                { currency: 'CHF', interval: 'month', amount: 500 },
              ],
              seatsLeft: null,
            },
          ],
          membership: null,
          twintMandate: false,
          following: false,
          popularTierId: null,
        },
        {
          kind: 'shop',
          products: [
            {
              id: 'p1',
              name: 'Kit',
              description: '',
              kind: 'file',
              priceKind: 'flexible',
              prices: [
                { currency: 'EUR', amount: 900, suggestedAmount: null },
                { currency: 'CHF', amount: 800, suggestedAmount: 1200 },
              ],
              files: [],
              imageId: null,
              buyable: true,
            },
          ],
        },
        { kind: 'posts', collections: [], next: null, posts: [post('p1', null)] },
      ],
    });
    // A page that runs out offers nothing new; its posts stay (section 20a).
    expect(linkEntries({ ...offers, closing: true })).toEqual([
      { kind: 'posts', href: 'beitraege' },
    ]);
    expect(linkEntries(offers)).toEqual([
      { kind: 'tips', href: '#sec-tips' },
      { kind: 'tier', id: 'f', name: 'Follower', price: null, href: '#sec-membership' },
      {
        kind: 'tier',
        id: 't1',
        name: 'Fan',
        price: { currency: 'CHF', interval: 'month', amount: 500 },
        href: '#sec-membership',
      },
      {
        kind: 'product',
        id: 'p1',
        name: 'Kit',
        price: { currency: 'CHF', amount: 800, suggestedAmount: 1200 },
        flexible: true,
        href: 'shop#produkt-p1',
      },
      { kind: 'posts', href: 'beitraege' },
    ]);
    // In the fan's currency where an offer has a price in it, else the main one (F-39).
    const inDollars = linkEntries(offers, 'USD');
    expect(inDollars[2]).toMatchObject({ price: { currency: 'USD', amount: 600 } });
    expect(inDollars[3]).toMatchObject({ price: { currency: 'CHF', amount: 800 } });
    const inEuros = linkEntries(offers, 'EUR');
    expect(inEuros[2]).toMatchObject({ price: { currency: 'CHF', amount: 500 } });
    expect(inEuros[3]).toMatchObject({ price: { currency: 'EUR', amount: 900 } });
  });

  it('leaves out posts nobody sees', () => {
    const empty = page({
      sections: [{ kind: 'posts', collections: [], next: null, posts: [] }],
    });
    expect(linkEntries(empty)).toEqual([]);
  });
});
