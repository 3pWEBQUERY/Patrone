import { toDecimalString, type Money } from './money.js';

/**
 * - `amount`: always with all decimal places, e.g. «CHF 1'234.50»
 *   (Studio revenue, receipts).
 * - `price`: whole amounts without decimals, e.g. «CHF 5», otherwise
 *   «CHF 5.50» (tiers, products, posts; as in the templates).
 */
export type MoneyFormatStyle = 'amount' | 'price';

export interface FormatMoneyOptions {
  style?: MoneyFormatStyle;
}

const formatters = new Map<string, Intl.NumberFormat>();

function formatter(locale: string, currency: string, style: MoneyFormatStyle): Intl.NumberFormat {
  const key = `${locale}|${currency}|${style}`;
  let cached = formatters.get(key);
  if (!cached) {
    cached = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      ...(style === 'price' ? { trailingZeroDisplay: 'stripIfInteger' } : {}),
    });
    formatters.set(key, cached);
  }
  return cached;
}

/**
 * Formats money for display in a locale such as `de-CH` or `en`. The amount
 * is handed to Intl as an exact decimal string, so it never passes through a
 * floating-point number.
 */
export function formatMoney(
  value: Money,
  locale: string,
  { style = 'amount' }: FormatMoneyOptions = {},
): string {
  const decimal = toDecimalString(value) as `${number}`;
  return formatter(locale, value.currency, style).format(decimal);
}
