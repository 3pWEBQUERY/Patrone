import { describe, expect, it } from 'vitest';
import { printable, receiptText, renderReceipt, type ReceiptContent } from '../src/receipt.js';

const content: ReceiptContent = {
  locale: 'de-CH',
  issuer: {
    name: 'Aera (lokal)',
    address: ['Musterweg 1', '8000 Zürich'],
    vatId: 'CHE-123.456.789 MWST',
  },
  number: '2026-000123',
  paidAt: new Date('2026-12-12T22:30:00Z'),
  timeZone: 'Europe/Zurich',
  buyerEmail: 'fan@example.test',
  pageName: 'Mara Lindqvist',
  item: { kind: 'post', title: 'Studio-Session' },
  amount: 1500,
  currency: 'CHF',
  paymentMethod: 'twint',
};

describe('the words of a receipt (F-57)', () => {
  it('names issuer, number, date, buyer, payment, item and amount', () => {
    expect(receiptText(content)).toEqual({
      title: 'Beleg',
      number: '2026-000123',
      issuer: ['Aera (lokal)', 'Musterweg 1', '8000 Zürich', 'MWST-Nr. CHE-123.456.789 MWST'],
      facts: [
        ['Nummer', '2026-000123'],
        // Paid at 23:30 in Zurich: still the 12th there.
        ['Datum', '12. Dezember 2026'],
        ['Für', 'fan@example.test'],
        ['Bezahlt mit', 'TWINT'],
      ],
      line: {
        label: 'Beschreibung',
        description: '«Studio-Session» von Mara Lindqvist',
        amount: 'CHF\u00a015.00',
      },
      total: { label: 'Total', amount: 'CHF\u00a015.00' },
      fileName: 'Beleg-2026-000123.pdf',
    });
  });

  it('speaks English, and leaves out what is not known', () => {
    const text = receiptText({
      ...content,
      locale: 'en',
      issuer: { name: 'Aera', address: [], vatId: null },
      paidAt: new Date('2026-12-31T23:30:00Z'),
      buyerEmail: null,
      paymentMethod: null,
      item: { kind: 'product', title: null },
      amount: 2900,
      currency: 'EUR',
    });
    expect(text.issuer).toEqual(['Aera']);
    expect(text.facts).toEqual([
      ['Number', '2026-000123'],
      ['Date', 'January 1, 2027'],
    ]);
    expect(text.line.description).toBe('Product by Mara Lindqvist');
    expect(text.total.amount).toBe('€29.00');
    expect(text.fileName).toBe('Receipt-2026-000123.pdf');
  });

  it('names a tip, a post it may no longer show, and a method it does not know', () => {
    expect(receiptText({ ...content, item: { kind: 'tip' } }).line.description).toBe(
      'Trinkgeld für Mara Lindqvist',
    );
    expect(receiptText({ ...content, item: { kind: 'post', title: null } }).line.description).toBe(
      'Beitrag von Mara Lindqvist',
    );
    expect(receiptText({ ...content, paymentMethod: 'card' }).facts.at(-1)).toEqual([
      'Bezahlt mit',
      'Karte',
    ]);
    expect(receiptText({ ...content, paymentMethod: 'klarna' }).facts.at(-1)).toEqual([
      'Bezahlt mit',
      'klarna',
    ]);
  });
});

describe('the receipt of a membership’s payment (F-64)', () => {
  const membership = {
    kind: 'membership',
    title: 'Studio-Pass',
    periodStart: new Date('2026-12-12T22:30:00Z'),
    periodEnd: new Date('2027-01-12T22:30:00Z'),
  } as const;

  it('names the tier and the period it pays', () => {
    const text = receiptText({ ...content, item: membership, amount: 500 });
    expect(text.facts).toEqual([
      ['Nummer', '2026-000123'],
      ['Datum', '12. Dezember 2026'],
      ['Zeitraum', '12. Dezember 2026\u2009–\u200912. Januar 2027'],
      ['Für', 'fan@example.test'],
      ['Bezahlt mit', 'TWINT'],
    ]);
    expect(text.line).toEqual({
      label: 'Beschreibung',
      description: 'Mitgliedschaft «Studio-Pass» bei Mara Lindqvist',
      amount: 'CHF\u00a05.00',
    });
  });

  it('speaks English', () => {
    const text = receiptText({ ...content, locale: 'en', item: membership });
    expect(text.facts[2]).toEqual(['Period', 'December 12, 2026\u2009–\u2009January 12, 2027']);
    expect(text.line.description).toBe('Membership “Studio-Pass” at Mara Lindqvist');
  });
});

describe('the receipt as a PDF', () => {
  it('is one A4 page with the Instrument fonts, the same for the same receipt', async () => {
    const pdf = await renderReceipt(content);
    const raw = pdf.toString('latin1');
    expect(raw.startsWith('%PDF-')).toBe(true);
    expect(raw.match(/\/Type \/Page\b/g)).toHaveLength(1);
    expect(raw).toContain('/MediaBox [0 0 595.28 841.89]');
    expect(raw).toMatch(/\/BaseFont \/[A-Z]{6}\+InstrumentSans-Regular/);
    expect(raw).toMatch(/\/BaseFont \/[A-Z]{6}\+InstrumentSans-SemiBold/);
    expect(raw).toMatch(/\/BaseFont \/[A-Z]{6}\+InstrumentSerif-Italic/);
    expect(raw).toMatch(/\/Title (\d+) 0 R/);
    expect(raw).toContain('(Beleg 2026-000123)');
    expect((await renderReceipt(content)).equals(pdf)).toBe(true);
  });

  it('prints the spaces of a period in a glyph its font has', async () => {
    expect(printable('12. Dezember 2026\u2009–\u200912. Januar 2027')).toBe(
      '12. Dezember 2026 – 12. Januar 2027',
    );
    expect(printable('10:30\u202fPM')).toBe('10:30 PM');
    const pdf = await renderReceipt({
      ...content,
      item: {
        kind: 'membership',
        title: 'Studio-Pass',
        periodStart: new Date('2026-12-12T22:30:00Z'),
        periodEnd: new Date('2027-01-12T22:30:00Z'),
      },
    });
    expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(1);
  });
});
