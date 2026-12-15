/**
 * Which currency people of a country pay in (F-39): Switzerland and
 * Liechtenstein CHF, the euro area EUR, the United States USD. Other
 * countries have none here; they see the creator's main currency.
 *
 * The euro area as of 1 January 2026 (21 members, Bulgaria the newest),
 * with the four states that use the euro by agreement with the EU.
 */
const EURO_AREA: ReadonlySet<string> = new Set([
  'AT',
  'BE',
  'BG',
  'CY',
  'DE',
  'EE',
  'ES',
  'FI',
  'FR',
  'GR',
  'HR',
  'IE',
  'IT',
  'LT',
  'LU',
  'LV',
  'MT',
  'NL',
  'PT',
  'SI',
  'SK',
  // By monetary agreement with the EU.
  'AD',
  'MC',
  'SM',
  'VA',
]);

/** The currency of a country (ISO 3166-1 alpha-2), or null if Aera names none. */
export function currencyOfCountry(country: string): 'CHF' | 'EUR' | 'USD' | null {
  const code = country.trim().toUpperCase();
  if (code === 'CH' || code === 'LI') return 'CHF';
  if (code === 'US') return 'USD';
  return EURO_AREA.has(code) ? 'EUR' : null;
}

/**
 * The regions an Accept-Language header names, the most wanted first:
 * `de-CH, en-US;q=0.8` gives CH, then US. Tags without a region are skipped.
 */
export function regionsOfLanguages(acceptLanguage: string | null | undefined): string[] {
  if (!acceptLanguage) return [];
  return acceptLanguage
    .split(',')
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.map((param) => param.trim()).find((param) => param.startsWith('q='));
      const quality = q === undefined ? 1 : Number(q.slice(2));
      return { tag: tag.trim(), quality: Number.isFinite(quality) ? quality : 0, index };
    })
    .filter((entry) => entry.tag !== '' && entry.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index)
    .flatMap(({ tag }) => {
      // language[-script][-region]: the region is two letters (or three digits, skipped).
      const region = tag
        .split('-')
        .slice(1)
        .find((part) => /^[A-Za-z]{2}$/.test(part));
      return region === undefined ? [] : [region.toUpperCase()];
    });
}

/**
 * The currency a fan first sees on a page (F-39): what they picked before
 * (a cookie), else the currency of the region of their browser language,
 * else the creator's main currency. Only currencies the page has prices in.
 */
export function fanCurrencyOf(input: {
  readonly available: readonly string[];
  readonly main: string;
  readonly picked: string | null | undefined;
  readonly acceptLanguage: string | null | undefined;
}): string {
  const { available, main } = input;
  const picked = input.picked?.trim().toUpperCase();
  if (picked !== undefined && available.includes(picked)) return picked;
  for (const region of regionsOfLanguages(input.acceptLanguage)) {
    const currency = currencyOfCountry(region);
    if (currency !== null) return available.includes(currency) ? currency : main;
  }
  return main;
}
