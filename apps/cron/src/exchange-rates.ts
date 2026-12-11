import { parseRate, RATE_BASE_CURRENCY, type ExchangeRates } from '@aera/domain';

/**
 * The daily reference rates of the European Central Bank (F-10): one euro
 * in each currency, as published in eurofxref-daily.xml.
 *
 *   <Cube time='2026-12-10'>
 *     <Cube currency='USD' rate='1.0512'/>
 *     ...
 *
 * Only the first day of the file is read; the daily file holds one. A file
 * that holds no day, no rate or a rate that is not a positive number is
 * refused as a whole: the conversion suggestion keeps the last good day.
 */

export class ExchangeRatesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExchangeRatesError';
  }
}

const DAY = /<Cube\s+time\s*=\s*(['"])(\d{4}-\d{2}-\d{2})\1\s*>/g;
const RATE = /<Cube\s+currency\s*=\s*(['"])([^'"]*)\1\s+rate\s*=\s*(['"])([^'"]*)\3\s*\/>/g;
const CODE = /^[A-Z]{3}$/;

export function parseEcbRates(xml: string): ExchangeRates {
  const days = [...xml.matchAll(DAY)];
  const [first, second] = days;
  if (first === undefined) throw new ExchangeRatesError('No day in the file');
  const date = first[2] ?? '';
  if (Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
    throw new ExchangeRatesError(`Not a day: ${date}`);
  }
  const start = (first.index ?? 0) + first[0].length;
  const body = xml.slice(start, second?.index ?? xml.length);

  const perEuro = new Map<string, bigint>();
  for (const match of body.matchAll(RATE)) {
    const code = match[2] ?? '';
    const text = match[4] ?? '';
    if (!CODE.test(code)) throw new ExchangeRatesError(`Not a currency: ${code}`);
    if (code === RATE_BASE_CURRENCY) continue;
    const rate = parseRate(text);
    if (rate === null) throw new ExchangeRatesError(`Not a rate for ${code}: ${text}`);
    if (perEuro.has(code)) throw new ExchangeRatesError(`${code} twice`);
    perEuro.set(code, rate);
  }
  if (perEuro.size === 0) throw new ExchangeRatesError(`No rates for ${date}`);
  return { date, perEuro };
}

export interface FetchedRates {
  readonly date: string;
  readonly currencies: number;
  /** Rates that were new; a day fetched twice stores nothing the second time. */
  readonly stored: number;
}

/** Fetches the file and stores its day. Throws when either fails. */
export async function fetchExchangeRates(
  url: string,
  fetcher: typeof fetch,
  store: (rates: ExchangeRates) => Promise<number>,
): Promise<FetchedRates> {
  const response = await fetcher(url, {
    headers: { accept: 'application/xml, text/xml' },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new ExchangeRatesError(`The rates answered ${response.status}`);
  const rates = parseEcbRates(await response.text());
  const stored = await store(rates);
  return { date: rates.date, currencies: rates.perEuro.size, stored };
}
