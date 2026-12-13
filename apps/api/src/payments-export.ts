import { IntlMessageFormat } from 'intl-messageformat';
import type { BookingCursor, Income, IncomeBooking } from '@aera/db';
import {
  monthBounds,
  monthKey,
  parseMonthKey,
  startOfDayIn,
  toCsv,
  toDecimalString,
  type CalendarDate,
} from '@aera/domain';
import { messages, type Locale } from '@aera/i18n';
import { kindKey } from './statement.js';
import { isoDay } from './studio.js';

/**
 * The export «Zahlungen» for the creator's bookkeeping (PRD ST-6; F-70,
 * point 10): one row per income booking of the ledger (payment, refund,
 * dispute, the reversal of either), each in its own currency and exactly.
 */

/** Which bookings the export holds: by the day Aera booked them, in Zurich. */
export type ExportPeriod =
  | { readonly kind: 'all' }
  | { readonly kind: 'year'; readonly year: number }
  | { readonly kind: 'month'; readonly month: CalendarDate };

/** Reads `all`, `YYYY` or `YYYY-MM`; null for anything else. */
export function parseExportPeriod(text: string): ExportPeriod | null {
  if (text === 'all') return { kind: 'all' };
  if (/^\d{4}$/.test(text)) {
    const year = Number(text);
    return year >= 2000 ? { kind: 'year', year } : null;
  }
  const month = parseMonthKey(text);
  return month === null ? null : { kind: 'month', month };
}

/** The instants a period begins and ends; the end is excluded. */
export function periodBounds(
  period: ExportPeriod,
  timeZone: string,
): { from: Date | null; to: Date | null } {
  switch (period.kind) {
    case 'all':
      return { from: null, to: null };
    case 'year':
      return {
        from: startOfDayIn(timeZone, { year: period.year, month: 1, day: 1 }),
        to: startOfDayIn(timeZone, { year: period.year + 1, month: 1, day: 1 }),
      };
    case 'month':
      return monthBounds(timeZone, period.month);
  }
}

/** Bookings read per query while the export is written. */
export const PAYMENTS_EXPORT_PAGE = 1000;

/** Every income booking of the period, oldest first. */
export async function exportBookings(
  income: Pick<Income, 'bookings'>,
  creatorId: string,
  period: ExportPeriod,
  timeZone: string,
): Promise<IncomeBooking[]> {
  const { from, to } = periodBounds(period, timeZone);
  const found: IncomeBooking[] = [];
  let after: BookingCursor | null = null;
  for (;;) {
    const page: IncomeBooking[] = await income.bookings({
      creatorId,
      from,
      to,
      revenueKind: null,
      order: 'oldest',
      after,
      limit: PAYMENTS_EXPORT_PAGE,
    });
    found.push(...page);
    const last = page.at(-1);
    if (last === undefined || page.length < PAYMENTS_EXPORT_PAGE) break;
    after = { bookedAt: last.bookedAt, id: last.id };
  }
  return found;
}

/** The file name: the period, or the day of the export for everything. */
export function paymentsFileName(locale: Locale, period: ExportPeriod, now: Date): string {
  const texts = messages[locale].studio.export;
  switch (period.kind) {
    case 'all':
      return texts.paymentsAllFile.replace('{day}', isoDay(now));
    case 'year':
      return texts.paymentsFile.replace('{period}', String(period.year));
    case 'month':
      return texts.paymentsFile.replace('{period}', monthKey(period.month));
  }
}

/**
 * The bookings as CSV: booked on, paid on (days in Zurich), document
 * number, type, fan, item, currency, gross, tax, payment fee, platform fee,
 * net (signed, as decimals of the currency), payment method, Stripe ID.
 */
export function paymentsCsv(locale: Locale, bookings: readonly IncomeBooking[]): string {
  const texts = messages[locale].studio.export;
  const words = messages[locale].statement;
  const format = (message: string, values: Record<string, string>) =>
    String(new IntlMessageFormat(message, locale).format(values));
  return toCsv([
    [
      texts.columnBookedOn,
      texts.columnPaidOn,
      texts.columnDocument,
      texts.columnKind,
      texts.columnFan,
      texts.columnSubject,
      texts.columnCurrency,
      texts.columnGross,
      texts.columnTax,
      texts.columnPaymentFee,
      texts.columnPlatformFee,
      texts.columnNet,
      texts.columnMethod,
      texts.columnReference,
    ],
    ...bookings.map((booking) => {
      const { figures } = booking;
      const kind = format(words.revenue, { kind: booking.revenueKind });
      return [
        isoDay(booking.bookedAt),
        isoDay(booking.occurredAt),
        booking.documentNumber ?? '',
        format(words.kind, { kind: kindKey(booking) }),
        // Without an address the account was deleted (F-15).
        booking.fan.email ?? texts.deletedAccount,
        booking.subject === null ? kind : `${kind}: ${booking.subject}`,
        figures.gross.currency,
        toDecimalString(figures.gross),
        toDecimalString(figures.tax),
        toDecimalString(figures.paymentFee),
        toDecimalString(figures.platformFee),
        toDecimalString(figures.net),
        booking.paymentMethod === null
          ? ''
          : format(messages[locale].receipt.method, { method: booking.paymentMethod }),
        booking.providerReference ?? '',
      ];
    }),
  ]);
}
