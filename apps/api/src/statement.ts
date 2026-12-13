import PDFDocument from 'pdfkit';
import { IntlMessageFormat } from 'intl-messageformat';
import type { BookingCursor, Income, IncomeBooking, PeriodTotal } from '@aera/db';
import {
  REVENUE_KINDS,
  formatMoney,
  money,
  monthBounds,
  monthKey,
  type CalendarDate,
} from '@aera/domain';
import { messages, type Locale } from '@aera/i18n';
import {
  INK,
  MUTED,
  RULE,
  collect,
  printable,
  registerFonts,
  type ReceiptContent,
} from './receipt.js';

/**
 * The monthly statement of a creator as a PDF (PRD section 9, F-71): per
 * currency the payments with tax, fees and the creator's share, refunds and
 * disputes, the net and what went to the creator's Stripe account; then
 * every booking of the month without a fan's name or address. Made anew
 * from the ledger whenever it is fetched; a closed month never changes
 * (F-70, point 2), so neither does the file.
 */

/** Bookings read at a time while the statement pages through the month. */
export const STATEMENT_PAGE = 500;

export interface StatementData {
  readonly totals: PeriodTotal[];
  readonly bookings: IncomeBooking[];
}

/** The sums and every income booking of a month, oldest first, from the ledger. */
export async function statementData(
  income: Pick<Income, 'totals' | 'bookings'>,
  creatorId: string,
  month: CalendarDate,
  timeZone: string,
): Promise<StatementData> {
  const { from, to } = monthBounds(timeZone, month);
  const totals = await income.totals(creatorId, from, to);
  const bookings: IncomeBooking[] = [];
  let after: BookingCursor | null = null;
  for (;;) {
    const page: IncomeBooking[] = await income.bookings({
      creatorId,
      from,
      to,
      revenueKind: null,
      order: 'oldest',
      after,
      limit: STATEMENT_PAGE,
    });
    bookings.push(...page);
    const last = page.at(-1);
    if (last === undefined || page.length < STATEMENT_PAGE) break;
    after = { bookedAt: last.bookedAt, id: last.id };
  }
  return { totals, bookings };
}

export interface StatementContent extends StatementData {
  readonly locale: Locale;
  /** The sender, as on the receipts (F-57). */
  readonly issuer: ReceiptContent['issuer'];
  readonly pageName: string;
  /** The first day of the month. */
  readonly month: CalendarDate;
  /** The time zone the month and the dates are in. */
  readonly timeZone: string;
  /** When the statement became ready; the file's date, so it stays the same. */
  readonly readyAt: Date;
}

/** One line of a currency's summary. */
export interface StatementLine {
  readonly label: string;
  readonly amount: string;
  /** `part` breaks down the line above it; `total` is the share; `after` follows it. */
  readonly level: 'item' | 'part' | 'total' | 'after';
}

export interface StatementSummary {
  readonly heading: string;
  readonly lines: readonly StatementLine[];
}

/** The words and figures of a statement, in the language of its locale. */
export interface StatementText {
  readonly title: string;
  /** The month, e.g. «November 2026». */
  readonly subtitle: string;
  readonly issuer: readonly string[];
  readonly facts: readonly (readonly [string, string])[];
  readonly summaries: readonly StatementSummary[];
  readonly bookingsHeading: string;
  /** Date, receipt, type, gross, tax and fees, share. */
  readonly columns: readonly string[];
  readonly rows: readonly (readonly string[])[];
  /** Said in place of the list when the month has no income booking. */
  readonly none: string | null;
  readonly notes: readonly string[];
  readonly fileName: string;
}

/** The message key of what a booking is (`statement.kind`); the export uses it too. */
export function kindKey(booking: IncomeBooking): string {
  switch (booking.kind) {
    case 'payment':
    case 'refund':
      return booking.kind;
    case 'dispute':
      return booking.disputeFee ? 'disputeFee' : 'dispute';
    case 'reversal':
      if (booking.reverses === 'refund') return 'refundReversed';
      return booking.disputeFee ? 'disputeFeeReversed' : 'disputeReversed';
  }
}

export function statementText(content: StatementContent): StatementText {
  const words = messages[content.locale].statement;
  const receipt = messages[content.locale].receipt;
  const format = (message: string, values: Record<string, string | number> = {}) =>
    String(new IntlMessageFormat(message, content.locale).format(values));
  const amount = (value: bigint, currency: string) =>
    formatMoney(money(value, currency), content.locale);
  const { from, to } = monthBounds(content.timeZone, content.month);
  const long = new Intl.DateTimeFormat(content.locale, {
    dateStyle: 'long',
    timeZone: content.timeZone,
  });
  const short = new Intl.DateTimeFormat(content.locale, {
    dateStyle: 'medium',
    timeZone: content.timeZone,
  });
  const subtitle = new Intl.DateTimeFormat(content.locale, {
    month: 'long',
    year: 'numeric',
    timeZone: content.timeZone,
  }).format(from);

  const summaries = content.totals.map((total): StatementSummary => {
    const c = total.currency;
    const gross = REVENUE_KINDS.reduce((sum, kind) => sum + total.gross[kind], 0n);
    return {
      heading: format(words.currency, { currency: c }),
      lines: [
        {
          label: format(words.payments, { count: total.payments }),
          amount: amount(gross, c),
          level: 'item',
        },
        ...REVENUE_KINDS.filter((kind) => total.gross[kind] !== 0n).map((kind): StatementLine => ({
          label: format(words.gross, { kind }),
          amount: amount(total.gross[kind], c),
          level: 'part',
        })),
        { label: words.refunded, amount: amount(total.refunded, c), level: 'item' },
        { label: words.disputed, amount: amount(total.disputed, c), level: 'item' },
        { label: words.tax, amount: amount(-total.tax, c), level: 'item' },
        { label: words.paymentFees, amount: amount(-total.paymentFees, c), level: 'item' },
        { label: words.platformFees, amount: amount(-total.platformFees, c), level: 'item' },
        { label: words.net, amount: amount(total.net, c), level: 'total' },
        { label: words.transferred, amount: amount(total.transferred, c), level: 'after' },
      ],
    };
  });

  const rows = content.bookings.map((booking) => {
    const { gross, tax, paymentFee, platformFee, net } = booking.figures;
    const c = gross.currency;
    return [
      short.format(booking.bookedAt),
      booking.documentNumber ?? '–',
      `${format(words.kind, { kind: kindKey(booking) })} · ${format(words.revenue, { kind: booking.revenueKind })}`,
      amount(gross.amount, c),
      amount(-(tax.amount + paymentFee.amount + platformFee.amount), c),
      amount(net.amount, c),
    ];
  });

  return {
    title: words.title,
    subtitle,
    issuer: [
      content.issuer.name,
      ...content.issuer.address,
      ...(content.issuer.vatId === null
        ? []
        : [format(receipt.vatId, { vatId: content.issuer.vatId })]),
    ],
    facts: [
      [words.page, content.pageName],
      [words.period, long.formatRange(from, new Date(to.getTime() - 1))],
      [words.readyAt, long.format(content.readyAt)],
    ],
    summaries,
    bookingsHeading: words.bookings,
    columns: [
      words.columns.date,
      words.columns.number,
      words.columns.kind,
      words.columns.gross,
      words.columns.deductions,
      words.columns.net,
    ],
    rows,
    none: rows.length === 0 ? words.none : null,
    notes: [words.counted, words.payouts, words.notVat],
    fileName: format(words.fileName, { month: monthKey(content.month) }),
  };
}

/** Widths of the columns of the list of bookings, in points; they fill the A4 page. */
const COLUMNS = [56, 66, 128, 68, 90, 75] as const;
const NUMERIC_FROM = 3;
const MARGIN = 56;

/** Renders the statement on as many A4 pages as its bookings need, numbered. */
export async function renderStatement(content: StatementContent): Promise<Buffer> {
  const words = statementText(content);
  const doc = new PDFDocument({
    size: 'A4',
    margin: MARGIN,
    bufferPages: true,
    info: {
      Title: `${words.title} ${words.subtitle}`,
      Author: content.issuer.name,
      CreationDate: content.readyAt,
      ModDate: content.readyAt,
    },
  });
  registerFonts(doc);
  const done = collect(doc);

  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const bottom = () => doc.page.height - doc.page.margins.bottom;
  /** Starts a new page unless `height` points still fit on this one. */
  const room = (height: number): boolean => {
    if (doc.y + height <= bottom()) return false;
    doc.addPage();
    return true;
  };
  const rule = (color = RULE) => {
    doc
      .moveTo(left, doc.y)
      .lineTo(left + width, doc.y)
      .lineWidth(0.75)
      .strokeColor(color)
      .stroke();
  };

  doc.fillColor(INK).font('sans-strong').fontSize(28).text(words.title, left, MARGIN);
  doc.font('serif-italic').fontSize(28).text(printable(words.subtitle));
  doc.moveDown(1.2);
  doc.font('sans').fontSize(10).fillColor(MUTED);
  for (const line of words.issuer) doc.text(printable(line));
  doc.moveDown(1.2);

  const labelWidth = 120;
  for (const [label, value] of words.facts) {
    const y = doc.y;
    doc.font('sans').fontSize(10).fillColor(MUTED).text(printable(label), left, y, {
      width: labelWidth,
    });
    doc.fillColor(INK).text(printable(value), left + labelWidth, y, { width: width - labelWidth });
    doc.moveDown(0.4);
  }

  const amountWidth = 120;
  for (const summary of words.summaries) {
    doc.moveDown(1.2);
    room(14 * (summary.lines.length + 2));
    doc.font('sans-strong').fontSize(12).fillColor(INK).text(printable(summary.heading), left);
    doc.moveDown(0.3);
    rule();
    doc.moveDown(0.5);
    for (const line of summary.lines) {
      if (line.level === 'total') {
        rule(INK);
        doc.moveDown(0.4);
      }
      const y = doc.y;
      const strong = line.level === 'total';
      const indent = line.level === 'part' ? 14 : 0;
      doc
        .font(strong ? 'sans-strong' : 'sans')
        .fontSize(line.level === 'part' ? 9 : 10)
        .fillColor(line.level === 'part' || line.level === 'after' ? MUTED : INK)
        .text(printable(line.label), left + indent, y, { width: width - amountWidth - indent });
      const below = doc.y;
      doc.text(printable(line.amount), left + width - amountWidth, y, {
        width: amountWidth,
        align: 'right',
      });
      doc.y = Math.max(below, doc.y);
      doc.moveDown(line.level === 'total' ? 0.6 : 0.25);
    }
  }

  const header = () => {
    const y = doc.y;
    let x = left;
    doc.font('sans').fontSize(8).fillColor(MUTED);
    words.columns.forEach((column, index) => {
      const columnWidth = COLUMNS[index] ?? 0;
      doc.text(printable(column), x, y, {
        width: columnWidth - 4,
        align: index >= NUMERIC_FROM ? 'right' : 'left',
        lineBreak: false,
      });
      x += columnWidth;
    });
    doc.y = y + 12;
    rule();
    doc.y += 5;
  };

  doc.moveDown(1.6);
  room(60);
  doc.font('sans-strong').fontSize(12).fillColor(INK).text(printable(words.bookingsHeading), left);
  doc.moveDown(0.5);
  if (words.none !== null) {
    doc.font('sans').fontSize(10).fillColor(MUTED).text(printable(words.none), left, doc.y, {
      width,
    });
  } else {
    header();
    const rowHeight = 13;
    for (const row of words.rows) {
      if (room(rowHeight)) header();
      const y = doc.y;
      let x = left;
      doc.font('sans').fontSize(8).fillColor(INK);
      row.forEach((cell, index) => {
        const columnWidth = COLUMNS[index] ?? 0;
        doc.text(printable(cell), x, y, {
          width: columnWidth - 4,
          align: index >= NUMERIC_FROM ? 'right' : 'left',
          lineBreak: false,
          ellipsis: true,
        });
        x += columnWidth;
      });
      doc.y = y + rowHeight;
    }
  }

  doc.moveDown(1.5);
  for (const note of words.notes) {
    room(30);
    doc.font('sans').fontSize(9).fillColor(MUTED).text(printable(note), left, doc.y, { width });
    doc.moveDown(0.4);
  }

  // The page numbers sit in the bottom margin, where text would start a new page.
  const range = doc.bufferedPageRange();
  for (let index = range.start; index < range.start + range.count; index += 1) {
    doc.switchToPage(index);
    const margin = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc
      .font('sans')
      .fontSize(8)
      .fillColor(MUTED)
      .text(
        String(
          new IntlMessageFormat(messages[content.locale].statement.pages, content.locale).format({
            page: index - range.start + 1,
            pages: range.count,
          }),
        ),
        left,
        doc.page.height - margin / 2 - 4,
        { width, align: 'right', lineBreak: false },
      );
    doc.page.margins.bottom = margin;
  }

  doc.end();
  return done;
}
