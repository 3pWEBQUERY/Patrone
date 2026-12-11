import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  benefitsFromText,
  benefitsProblem,
  benefitsToText,
  checkSeatLimit,
  descriptionTooLong,
  isTierKind,
  LICENSE_KEY_MAX_LENGTH,
  LICENSE_KEYS_MAX,
  licenseKeysFromText,
  licenseKeysProblem,
  normalizeDescription,
  parseSeatLimit,
  productKind,
  productNameProblem,
  TIER_SEAT_LIMIT_MAX,
  tierNameProblem,
} from './catalog';
import {
  checkPrice,
  convertPrice,
  parsePrice,
  parseRate,
  priceFor,
  priceInput,
  priceLimits,
  priceStep,
  type ExchangeRates,
} from './prices';

const amountOf = (result: ReturnType<typeof parsePrice>) =>
  result.ok ? Number(result.price.amount) : result.problem;

describe('prices per currency (F-10)', () => {
  it('moves CHF in steps of 0.05 and EUR and USD in steps of 0.01', () => {
    expect(priceStep('CHF')).toBe(5);
    expect(priceStep('EUR')).toBe(1);
    expect(priceStep('USD')).toBe(1);
  });

  it('keeps every price between 1 and 999 of its currency', () => {
    for (const code of ['CHF', 'EUR', 'USD']) {
      expect(priceLimits(code)).toEqual({ min: 100, max: 99_900 });
    }
    expect(priceLimits('JPY')).toEqual({ min: 1, max: 999 });
  });

  it('reads prices as typed and rounds half up to the step', () => {
    expect(amountOf(parsePrice('5', 'CHF'))).toBe(500);
    expect(amountOf(parsePrice(' 7,50 ', 'CHF'))).toBe(750);
    expect(amountOf(parsePrice('7.52', 'CHF'))).toBe(750);
    expect(amountOf(parsePrice('7.525', 'CHF'))).toBe(755);
    expect(amountOf(parsePrice('7.53', 'EUR'))).toBe(753);
    expect(amountOf(parsePrice('7.535', 'USD'))).toBe(754);
    expect(amountOf(parsePrice('7.', 'EUR'))).toBe(700);
    expect(amountOf(parsePrice('500', 'JPY'))).toBe(500);
  });

  it('refuses what is not a price', () => {
    for (const text of ['', 'fünf', '-5', '5.0.0', '1e3', 'CHF 5']) {
      expect(amountOf(parsePrice(text, 'CHF'))).toBe('invalid');
    }
    expect(amountOf(parsePrice('5', 'XXQ'))).toBe('invalid');
  });

  it('says when a price is outside the limits', () => {
    expect(amountOf(parsePrice('0.97', 'CHF'))).toBe('too_low');
    expect(amountOf(parsePrice('0.975', 'CHF'))).toBe(100);
    expect(amountOf(parsePrice('0.99', 'EUR'))).toBe('too_low');
    expect(amountOf(parsePrice('999', 'USD'))).toBe(99_900);
    expect(amountOf(parsePrice('999.01', 'USD'))).toBe('too_high');
  });

  it('checks stored amounts against step and limits', () => {
    expect(checkPrice(505, 'CHF').ok).toBe(true);
    expect(checkPrice(503, 'CHF')).toEqual({ ok: false, problem: 'invalid' });
    expect(checkPrice(503, 'EUR').ok).toBe(true);
    expect(checkPrice(5.5, 'EUR')).toEqual({ ok: false, problem: 'invalid' });
    expect(checkPrice(99, 'EUR')).toEqual({ ok: false, problem: 'too_low' });
    expect(checkPrice(100_000, 'CHF')).toEqual({ ok: false, problem: 'too_high' });
    expect(checkPrice(500, 'chf')).toEqual({ ok: false, problem: 'invalid' });
  });

  it('shows prices as the template does', () => {
    expect(priceInput(500, 'CHF')).toBe('5');
    expect(priceInput(750, 'CHF')).toBe('7.50');
    expect(priceInput(705, 'EUR')).toBe('7.05');
    expect(priceInput(99_900, 'USD')).toBe('999');
    expect(priceInput(500, 'JPY')).toBe('500');
    expect(() => priceInput(-5, 'CHF')).toThrow(RangeError);
    expect(() => priceInput(1.5, 'CHF')).toThrow(RangeError);
  });

  it('reads back every price it shows', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('CHF', 'EUR', 'USD'),
        fc.integer({ min: 20, max: 19_980 }),
        (code, steps) => {
          const amount = steps * priceStep(code);
          if (amount < 100 || amount > 99_900) return;
          expect(amountOf(parsePrice(priceInput(amount, code), code))).toBe(amount);
        },
      ),
    );
  });
});

describe('reference rates', () => {
  it('reads rates into millionths', () => {
    expect(parseRate('0.9365')).toBe(936_500n);
    expect(parseRate('162.39')).toBe(162_390_000n);
    expect(parseRate('1')).toBe(1_000_000n);
    expect(parseRate('0.12345678')).toBe(123_457n);
    expect(parseRate('0.0000001')).toBeNull();
    expect(parseRate('-1.2')).toBeNull();
    expect(parseRate('1,2')).toBeNull();
    expect(parseRate('')).toBeNull();
  });

  const rates: ExchangeRates = {
    date: '2026-12-10',
    perEuro: new Map([
      ['CHF', 936_500n],
      ['USD', 1_051_200n],
      ['JPY', 162_390_000n],
    ]),
  };

  it('suggests a price in another currency, rounded to its step', () => {
    // CHF 5 = EUR 5.339…, rounded to the cent.
    expect(convertPrice(500, 'CHF', 'EUR', rates)).toBe(534);
    // CHF 5 = USD 5.612…
    expect(convertPrice(500, 'CHF', 'USD', rates)).toBe(561);
    // EUR 10 = CHF 9.365, to the nearest 0.05: CHF 9.35.
    expect(convertPrice(1000, 'EUR', 'CHF', rates)).toBe(935);
    // EUR 10.03 = CHF 9.393…, CHF 9.40.
    expect(convertPrice(1003, 'EUR', 'CHF', rates)).toBe(940);
    // Into a currency without minor units and back.
    expect(convertPrice(1000, 'EUR', 'JPY', rates)).toBe(999);
    expect(convertPrice(500, 'JPY', 'EUR', rates)).toBe(308);
    expect(convertPrice(500, 'CHF', 'CHF', rates)).toBe(500);
  });

  it('keeps a suggestion within the limits of the target currency', () => {
    expect(convertPrice(99_900, 'CHF', 'USD', rates)).toBe(99_900);
    expect(convertPrice(100, 'USD', 'CHF', rates)).toBe(100);
  });

  it('makes no suggestion without a rate', () => {
    expect(convertPrice(500, 'CHF', 'GBP', rates)).toBeNull();
    expect(convertPrice(500, 'GBP', 'CHF', rates)).toBeNull();
    expect(
      convertPrice(500, 'XXQ', 'EUR', { date: '', perEuro: new Map([['XXQ', 1n]]) }),
    ).toBeNull();
  });

  it('turns every valid price into a valid price', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('CHF', 'EUR', 'USD'),
        fc.constantFrom('CHF', 'EUR', 'USD'),
        fc.integer({ min: 20, max: 19_980 }),
        (from, to, steps) => {
          const amount = Math.min(99_900, Math.max(100, steps * priceStep(from)));
          const suggested = convertPrice(amount, from, to, rates);
          expect(suggested).not.toBeNull();
          expect(checkPrice(suggested ?? 0, to).ok).toBe(true);
        },
      ),
    );
  });

  it('picks the price a fan sees', () => {
    const prices = [
      { amount: 500, currency: 'CHF' },
      { amount: 534, currency: 'EUR' },
    ];
    expect(priceFor(prices, 'EUR', 'CHF')).toEqual({ amount: 534, currency: 'EUR' });
    expect(priceFor(prices, 'USD', 'CHF')).toEqual({ amount: 500, currency: 'CHF' });
    expect(priceFor(prices, 'USD', 'USD')).toEqual({ amount: 500, currency: 'CHF' });
    expect(priceFor([], 'USD', 'USD')).toBeNull();
  });
});

describe('tiers', () => {
  it('knows the paid and the free tier', () => {
    expect(isTierKind('paid')).toBe(true);
    expect(isTierKind('free')).toBe(true);
    expect(isTierKind('gold')).toBe(false);
  });

  it('wants a name of at most 40 characters', () => {
    expect(tierNameProblem('  ')).toBe('empty');
    expect(tierNameProblem('Studio-Pass')).toBeNull();
    expect(tierNameProblem('é'.repeat(40))).toBeNull();
    expect(tierNameProblem('x'.repeat(41))).toBe('too_long');
  });

  it('reads benefits as the template does', () => {
    expect(benefitsFromText(' Frühe Demos \r\n\nAbstimmungen\n')).toEqual([
      'Frühe Demos',
      'Abstimmungen',
    ]);
    const ten = Array.from({ length: 10 }, (_, index) => `Vorteil ${index + 1}`);
    expect(benefitsFromText(ten.join('\n'))).toEqual(ten.slice(0, 8));
    expect(benefitsToText(['a', 'b'])).toBe('a\nb');
  });

  it('checks benefits as stored', () => {
    expect(benefitsProblem([])).toBeNull();
    expect(benefitsProblem(['Frühe Demos'])).toBeNull();
    expect(benefitsProblem(Array.from({ length: 9 }, () => 'x'))).toBe('too_many');
    expect(benefitsProblem([' x'])).toBe('invalid');
    expect(benefitsProblem([''])).toBe('invalid');
    expect(benefitsProblem(['a\nb'])).toBe('invalid');
    expect(benefitsProblem(['x'.repeat(300), 'y'.repeat(299)])).toBeNull();
    expect(benefitsProblem(['x'.repeat(300), 'y'.repeat(300)])).toBe('too_long');
  });

  it('reads the member limit, empty meaning none', () => {
    expect(parseSeatLimit('')).toEqual({ ok: true, limit: null });
    expect(parseSeatLimit(" 1'000 ")).toEqual({ ok: true, limit: 1000 });
    expect(parseSeatLimit('0')).toEqual({ ok: false, problem: 'too_low' });
    expect(parseSeatLimit('2.5')).toEqual({ ok: false, problem: 'invalid' });
    expect(parseSeatLimit(String(TIER_SEAT_LIMIT_MAX + 1))).toEqual({
      ok: false,
      problem: 'too_high',
    });
    expect(checkSeatLimit(null)).toEqual({ ok: true, limit: null });
    expect(checkSeatLimit(25)).toEqual({ ok: true, limit: 25 });
    expect(checkSeatLimit(2.5)).toEqual({ ok: false, problem: 'invalid' });
  });
});

describe('products', () => {
  it('names what a product delivers', () => {
    expect(productKind({ files: 0, licenseKeys: 0 })).toBe('file');
    expect(productKind({ files: 1, licenseKeys: 0 })).toBe('file');
    expect(productKind({ files: 3, licenseKeys: 0 })).toBe('bundle');
    expect(productKind({ files: 1, licenseKeys: 5 })).toBe('license_key');
  });

  it('wants a name of at most 80 characters', () => {
    expect(productNameProblem('')).toBe('empty');
    expect(productNameProblem('Sample-Paket')).toBeNull();
    expect(productNameProblem('x'.repeat(81))).toBe('too_long');
  });

  it('keeps the description to 400 characters with its line breaks', () => {
    expect(normalizeDescription('  Eins\r\nZwei\rDrei  ')).toBe('Eins\nZwei\nDrei');
    expect(descriptionTooLong('x'.repeat(400))).toBe(false);
    expect(descriptionTooLong(` ${'x'.repeat(400)} `)).toBe(false);
    expect(descriptionTooLong('x'.repeat(401))).toBe(true);
  });

  it('reads licence keys one per line, without repeats', () => {
    expect(licenseKeysFromText(' AAAA-1 \n\nBBBB-2\r\nAAAA-1\n')).toEqual(['AAAA-1', 'BBBB-2']);
  });

  it('checks licence keys as stored', () => {
    expect(licenseKeysProblem(['AAAA-1', 'BBBB-2'])).toBeNull();
    expect(licenseKeysProblem(['AAAA-1', 'AAAA-1'])).toBe('repeated');
    expect(licenseKeysProblem([' AAAA'])).toBe('invalid');
    expect(licenseKeysProblem(['x'.repeat(LICENSE_KEY_MAX_LENGTH + 1)])).toBe('too_long');
    expect(
      licenseKeysProblem(Array.from({ length: LICENSE_KEYS_MAX + 1 }, (_, index) => `K${index}`)),
    ).toBe('too_many');
  });
});
