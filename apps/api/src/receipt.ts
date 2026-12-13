import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { IntlMessageFormat } from 'intl-messageformat';
import type { ReceiptIssuer } from '@aera/config';
import { formatMoney, money } from '@aera/domain';
import { messages, type Locale } from '@aera/i18n';

/**
 * The receipt of a paid order or of a membership's payment as a PDF (PRD
 * section 9, F-57, F-64), and the credit note of a refund of it (section
 * 22): the same page, with the refund's own number from the same counter.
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
    /** A tip, or in the inbox a paid message or attachment (section 24): no title. */
    | { readonly kind: 'tip' | 'message' | 'attachment' }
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
  /** A sentence under the total; a credit note says how much of the payment it refunds. */
  readonly note: string | null;
  readonly fileName: string;
}

function itemKind(item: ReceiptContent['item']): string {
  if (item.kind !== 'post' && item.kind !== 'product') return item.kind;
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
  const title = 'title' in item ? (item.title ?? '') : '';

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
    note: null,
    fileName: format(words.fileName, { number: content.number }),
  };
}

/** The credit note of a refund that went through (section 22, F-57). */
export interface CreditNoteContent {
  readonly locale: Locale;
  readonly issuer: ReceiptIssuer & { readonly name: string };
  /** The credit note's own number. */
  readonly number: string;
  readonly refundedAt: Date;
  readonly timeZone: string;
  /** The receipt of the payment it refunds; null if that never got a number. */
  readonly receiptNumber: string | null;
  readonly buyerEmail: string | null;
  readonly pageName: string;
  readonly item: ReceiptContent['item'];
  /** What was refunded, positive. */
  readonly amount: number;
  readonly currency: string;
  /** Whether it took all that was left of the payment. */
  readonly full: boolean;
  /** The payment method the money went back to. */
  readonly paymentMethod: string | null;
}

export function creditNoteText(content: CreditNoteContent): ReceiptText {
  const words = messages[content.locale].receipt;
  const note = messages[content.locale].creditNote;
  const format = (message: string, values: Record<string, string> = {}) =>
    String(new IntlMessageFormat(message, content.locale).format(values));
  const amount = formatMoney(money(content.amount, content.currency), content.locale);
  const dates = new Intl.DateTimeFormat(content.locale, {
    dateStyle: 'long',
    timeZone: content.timeZone,
  });
  const { item } = content;
  const title = 'title' in item ? (item.title ?? '') : '';

  const facts: [string, string][] = [
    [words.number, content.number],
    [words.date, dates.format(content.refundedAt)],
  ];
  if (content.receiptNumber !== null) facts.push([note.receipt, content.receiptNumber]);
  if (item.kind === 'membership') {
    facts.push([words.period, dates.formatRange(item.periodStart, item.periodEnd)]);
  }
  if (content.buyerEmail !== null) facts.push([words.buyer, content.buyerEmail]);
  if (content.paymentMethod !== null) {
    facts.push([note.refundedTo, format(words.method, { method: content.paymentMethod })]);
  }
  return {
    title: note.title,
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
      description: format(note.item, {
        item: format(words.item, { kind: itemKind(item), item: title, page: content.pageName }),
      }),
      amount,
    },
    total: { label: note.total, amount },
    note: content.full ? note.full : note.part,
    fileName: format(note.fileName, { number: content.number }),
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

export const INK = '#16151a';
export const MUTED = '#6b6873';
export const RULE = '#dcd9e0';

/** The fonts of the templates, as `sans`, `sans-strong` and `serif-italic`. */
export function registerFonts(doc: PDFKit.PDFDocument): void {
  doc.registerFont('sans', `${FONTS}InstrumentSans-Regular.ttf`);
  doc.registerFont('sans-strong', `${FONTS}InstrumentSans-SemiBold.ttf`);
  doc.registerFont('serif-italic', `${FONTS}InstrumentSerif-Italic.ttf`);
}

/** Collects the bytes of a document until it ends. */
export function collect(doc: PDFKit.PDFDocument): Promise<Buffer> {
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  return new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}

/** Renders the receipt on one A4 page. */
export function renderReceipt(content: ReceiptContent): Promise<Buffer> {
  return renderDocument(receiptText(content), content.issuer.name, content.paidAt);
}

/** Renders the credit note on one A4 page, laid out as the receipt. */
export function renderCreditNote(content: CreditNoteContent): Promise<Buffer> {
  return renderDocument(creditNoteText(content), content.issuer.name, content.refundedAt);
}

/** One document on one A4 page; `issuedAt` keeps the file the same whenever it is fetched. */
async function renderDocument(words: ReceiptText, author: string, issuedAt: Date): Promise<Buffer> {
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
      Author: author,
      CreationDate: issuedAt,
      ModDate: issuedAt,
    },
  });
  registerFonts(doc);
  const done = collect(doc);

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
  if (text.note !== null) {
    doc.moveDown(1.2);
    doc
      .font('sans')
      .fontSize(10)
      .fillColor(MUTED)
      .text(printable(text.note), left, doc.y, { width });
  }

  doc.end();
  return done;
}
