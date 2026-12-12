import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { IntlMessageFormat } from 'intl-messageformat';
import type { ReceiptIssuer } from '@aera/config';
import { formatMoney, money } from '@aera/domain';
import { messages, type Locale } from '@aera/i18n';

/**
 * The receipt of a paid order or of a membership's payment as a PDF (PRD
 * section 9, F-57, F-64).
 *
 * The words come from the messages of the order's locale; the layout
 * follows the templates: Instrument Sans, and the second title line in
 * Instrument Serif italic. The fonts lie in apps/api/assets/fonts. This
 * module sits directly in src/ so that `../assets` is the same folder from
 * the sources and from the bundle in dist/.
 */
const FONTS = fileURLToPath(new URL('../assets/fonts/', import.meta.url));

export interface ReceiptContent {
  readonly locale: Locale;
  readonly issuer: ReceiptIssuer & { readonly name: string };
  readonly number: string;
  readonly paidAt: Date;
  /** The time zone the date is shown in. */
  readonly timeZone: string;
  /** The buyer's address; null once the account is deleted (F-15). */
  readonly buyerEmail: string | null;
  readonly pageName: string;
  /** What was bought; a title only where the buyer may still see it. */
  readonly item:
    | { readonly kind: 'post' | 'product'; readonly title: string | null }
    | { readonly kind: 'tip' }
    | {
        readonly kind: 'membership';
        /** The tier the payment was for. */
        readonly title: string;
        /** The period it pays, from its start to the start of the next. */
        readonly periodStart: Date;
        readonly periodEnd: Date;
      };
  readonly amount: number;
  readonly currency: string;
  /** The provider's name of the payment method, e.g. card or twint. */
  readonly paymentMethod: string | null;
}

/** The lines of a receipt, in the words of its locale. */
export interface ReceiptText {
  readonly title: string;
  readonly number: string;
  readonly issuer: readonly string[];
  /** Label and value, in order. */
  readonly facts: readonly (readonly [string, string])[];
  readonly line: { readonly label: string; readonly description: string; readonly amount: string };
  readonly total: { readonly label: string; readonly amount: string };
  readonly fileName: string;
}

function itemKind(item: ReceiptContent['item']): string {
  if (item.kind === 'tip' || item.kind === 'membership') return item.kind;
  if (item.title === null) return item.kind === 'post' ? 'untitledPost' : 'untitledProduct';
  return item.kind;
}

export function receiptText(content: ReceiptContent): ReceiptText {
  const words = messages[content.locale].receipt;
  const format = (message: string, values: Record<string, string> = {}) =>
    String(new IntlMessageFormat(message, content.locale).format(values));
  const amount = formatMoney(money(content.amount, content.currency), content.locale);
  const dates = new Intl.DateTimeFormat(content.locale, {
    dateStyle: 'long',
    timeZone: content.timeZone,
  });
  const { item } = content;
  const title = item.kind === 'tip' ? '' : (item.title ?? '');

  const facts: [string, string][] = [
    [words.number, content.number],
    [words.date, dates.format(content.paidAt)],
  ];
  if (item.kind === 'membership') {
    facts.push([words.period, dates.formatRange(item.periodStart, item.periodEnd)]);
  }
  if (content.buyerEmail !== null) facts.push([words.buyer, content.buyerEmail]);
  if (content.paymentMethod !== null) {
    facts.push([words.paidWith, format(words.method, { method: content.paymentMethod })]);
  }
  return {
    title: words.title,
    number: content.number,
    issuer: [
      content.issuer.name,
      ...content.issuer.address,
      ...(content.issuer.vatId === null
        ? []
        : [format(words.vatId, { vatId: content.issuer.vatId })]),
    ],
    facts,
    line: {
      label: words.description,
      description: format(words.item, {
        kind: itemKind(item),
        item: title,
        page: content.pageName,
      }),
      amount,
    },
    total: { label: words.total, amount },
    fileName: format(words.fileName, { number: content.number }),
  };
}

/**
 * Spaces Intl puts in dates and ranges that Instrument Sans has no glyph
 * for (thin and narrow no-break space): the PDF prints a plain space.
 */
const SPACES_WITHOUT_GLYPH = /[\u2009\u202f]/g;

/** The text as the receipt's fonts can print it. */
export function printable(text: string): string {
  return text.replace(SPACES_WITHOUT_GLYPH, ' ');
}

const INK = '#16151a';
const MUTED = '#6b6873';
const RULE = '#dcd9e0';

/** Renders the receipt on one A4 page. */
export async function renderReceipt(content: ReceiptContent): Promise<Buffer> {
  const words = receiptText(content);
  const text: ReceiptText = {
    ...words,
    issuer: words.issuer.map(printable),
    facts: words.facts.map(([label, value]) => [printable(label), printable(value)] as const),
    line: { ...words.line, description: printable(words.line.description) },
  };
  const doc = new PDFDocument({
    size: 'A4',
    margin: 56,
    info: {
      Title: `${text.title} ${text.number}`,
      Author: content.issuer.name,
      // The same receipt is the same file, whenever it is fetched.
      CreationDate: content.paidAt,
      ModDate: content.paidAt,
    },
  });
  doc.registerFont('sans', `${FONTS}InstrumentSans-Regular.ttf`);
  doc.registerFont('sans-strong', `${FONTS}InstrumentSans-SemiBold.ttf`);
  doc.registerFont('serif-italic', `${FONTS}InstrumentSerif-Italic.ttf`);

  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;

  doc.fillColor(INK).font('sans-strong').fontSize(28).text(text.title, left, 56);
  doc.font('serif-italic').fontSize(28).text(text.number);
  doc.moveDown(1.5);

  doc.font('sans').fontSize(10).fillColor(MUTED);
  for (const line of text.issuer) doc.text(line);
  doc.moveDown(1.5);

  const labelWidth = 120;
  for (const [label, value] of text.facts) {
    const y = doc.y;
    doc.font('sans').fillColor(MUTED).text(label, left, y, { width: labelWidth });
    doc.fillColor(INK).text(value, left + labelWidth, y, { width: width - labelWidth });
    doc.moveDown(0.4);
  }
  doc.moveDown(1.5);

  const amountWidth = 120;
  const rule = () => {
    doc
      .moveTo(left, doc.y)
      .lineTo(left + width, doc.y)
      .lineWidth(0.75)
      .strokeColor(RULE)
      .stroke();
    doc.moveDown(0.6);
  };
  doc.font('sans').fillColor(MUTED).fontSize(9).text(text.line.label, left, doc.y);
  doc.moveDown(0.3);
  rule();
  let y = doc.y;
  doc
    .font('sans')
    .fontSize(11)
    .fillColor(INK)
    .text(text.line.description, left, y, { width: width - amountWidth - 16 });
  const below = doc.y;
  doc.text(text.line.amount, left + width - amountWidth, y, { width: amountWidth, align: 'right' });
  doc.y = Math.max(below, doc.y);
  doc.moveDown(0.6);
  rule();
  y = doc.y;
  doc.font('sans-strong').text(text.total.label, left, y);
  doc.text(text.total.amount, left + width - amountWidth, y, {
    width: amountWidth,
    align: 'right',
  });

  doc.end();
  return done;
}
