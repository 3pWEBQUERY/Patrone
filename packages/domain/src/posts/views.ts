import { divideRounded } from '../money/money';

/**
 * Views of posts and their purchase rate (F-72, V-8). A view is counted as
 * a number per post and day, with nothing that names a person; these rules
 * decide which views count and what the rate says.
 */

/** Post ids one report of views may name: about two pages of the feed. */
export const POST_VIEWS_PER_REPORT = 50;

/**
 * Words in the user agent of crawlers, link previews, monitors and headless
 * browsers. A view from them is not counted. Not exhaustive: a bot that
 * says nothing about itself counts like a person.
 */
const BOT_WORDS =
  /bot\b|bot\/|crawl|spider|slurp|scrap|fetch|preview|monitor|uptime|headless|phantomjs|lighthouse|pingdom|facebookexternalhit|embedly|whatsapp|curl\/|wget\/|python-|httpclient|okhttp|go-http-client|java\//i;

/** Whether a request comes from a program that announces itself, or says nothing at all. */
export function isLikelyBot(userAgent: string | undefined): boolean {
  if (userAgent === undefined || userAgent.trim() === '') return true;
  return BOT_WORDS.test(userAgent);
}

/**
 * The share of preview views that ended in a purchase, in per mille, at
 * most 1000; null without preview views. Purchases and views are of the
 * same period but not of the same person, so it is an approximation: a
 * purchase without a counted view (a link straight to the post, a browser
 * that reports no views) would push it over 100 %, where it stops.
 */
export function purchaseRatePermille(purchases: number, previewViews: number): number | null {
  if (!Number.isInteger(purchases) || !Number.isInteger(previewViews)) {
    throw new RangeError('Counts are whole numbers');
  }
  if (purchases < 0 || previewViews < 0) throw new RangeError('Counts are not negative');
  if (previewViews === 0) return null;
  const rate = Number(divideRounded(BigInt(purchases) * 1000n, BigInt(previewViews), 'half-up'));
  return Math.min(rate, 1000);
}
