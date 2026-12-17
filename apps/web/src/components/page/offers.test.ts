import { describe, expect, it } from 'vitest';
import type { ProductEditView, PublicPageView, TierEditView } from './model';
import {
  changeMainCurrency,
  fanCurrencies,
  fieldOf,
  fileSizeText,
  firstProblem,
  mainMonthPrice,
  priceKey,
  productForm,
  ratesOf,
  readProductForm,
  readTierForm,
  suggestedAmount,
  tierForm,
  tierPrices,
  totalBytes,
  typeAmount,
  typeMainAmount,
  type ProductForm,
  type TierForm,
} from './offers';

const currencies = ['CHF', 'EUR', 'USD'];
// One euro: 0.9365 CHF, 1.0812 USD.
const rates = ratesOf({ date: '2026-12-10', perEuro: { CHF: 936_500, USD: 1_081_200 } });
const settings = { main: 'CHF', currencies, rates };

const text = (form: TierForm | ProductForm, code: string, slot: string) =>
  fieldOf(form.prices as never, code, slot as never).text;

describe('rates', () => {
  it('turns the rates of the API into the conversion table', () => {
    expect(ratesOf(null)).toBeNull();
    expect(rates?.date).toBe('2026-12-10');
    expect(rates?.perEuro.get('CHF')).toBe(936_500n);
  });
});

describe('a new tier', () => {
  it('starts at the template price and suggests the other currencies', () => {
    const form = tierForm(null, settings);
    expect(form).toMatchObject({ kind: 'paid', name: '', benefits: '', seatLimit: '' });
    expect(text(form, 'CHF', 'month')).toBe('5');
    // 5 CHF / 0.9365 = 5.339… EUR; × 1.0812 = 5.772… USD.
    expect(text(form, 'EUR', 'month')).toBe('5.34');
    expect(text(form, 'USD', 'month')).toBe('5.77');
    expect(text(form, 'CHF', 'year')).toBe('');
    expect(text(form, 'EUR', 'year')).toBe('');
  });

  it('leaves the other currencies empty without rates', () => {
    const form = tierForm(null, { ...settings, rates: null });
    expect(text(form, 'EUR', 'month')).toBe('');
    expect(readTierForm({ ...form, name: 'Mitglied' }, null)).toEqual({
      ok: true,
      body: {
        kind: 'paid',
        name: 'Mitglied',
        benefits: [],
        seatLimit: null,
        prices: [{ currency: 'CHF', interval: 'month', amount: 500, converted: false }],
      },
    });
  });

  it('puts the main currency in the list if the configuration lacks it', () => {
    const form = tierForm(null, { ...settings, main: 'GBP' });
    expect(form.prices.currencies).toEqual(['GBP', 'CHF', 'EUR', 'USD']);
  });

  it('reads name, benefits, member limit and prices as the API takes them', () => {
    let form: TierForm = {
      ...tierForm(null, settings),
      name: '  Backstage \n Pass ',
      benefits: 'Frühe Demos\n\n  Abstimmungen  \n',
      seatLimit: "1'000",
    };
    form = { ...form, prices: typeMainAmount(form.prices, 'year', '50', rates) };
    form = { ...form, prices: typeAmount(form.prices, 'USD', 'month', '6') };
    const result = readTierForm(form, rates);
    expect(result).toEqual({
      ok: true,
      body: {
        kind: 'paid',
        name: 'Backstage Pass',
        benefits: ['Frühe Demos', 'Abstimmungen'],
        seatLimit: 1000,
        prices: [
          { currency: 'CHF', interval: 'month', amount: 500, converted: false },
          { currency: 'CHF', interval: 'year', amount: 5000, converted: false },
          { currency: 'EUR', interval: 'month', amount: 534, converted: true },
          { currency: 'EUR', interval: 'year', amount: 5339, converted: true },
          { currency: 'USD', interval: 'month', amount: 600, converted: false },
          { currency: 'USD', interval: 'year', amount: 5773, converted: true },
        ],
      },
    });
  });

  it('names every field that is wrong', () => {
    let form: TierForm = { ...tierForm(null, settings), seatLimit: '0' };
    form = { ...form, prices: typeMainAmount(form.prices, 'month', 'fünf', rates) };
    form = { ...form, prices: typeAmount(form.prices, 'EUR', 'month', '1000') };
    const result = readTierForm(form, rates);
    expect(result).toEqual({
      ok: false,
      errors: {
        name: 'empty',
        benefits: null,
        seatLimit: 'too_low',
        prices: { [priceKey('CHF', 'month')]: 'invalid', [priceKey('EUR', 'month')]: 'too_high' },
      },
    });
    if (!result.ok) expect(firstProblem(result.errors, 'CHF')).toBe('name');
  });

  it('needs the monthly price in the main currency, not one in another', () => {
    let form: TierForm = { ...tierForm(null, settings), name: 'Fan' };
    form = { ...form, prices: typeMainAmount(form.prices, 'month', '', rates) };
    // With the main price gone the suggestions are gone too.
    expect(text(form, 'EUR', 'month')).toBe('');
    const result = readTierForm(form, rates);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.prices).toEqual({ [priceKey('CHF', 'month')]: 'invalid' });
      expect(firstProblem(result.errors, 'CHF')).toBe('CHF:month');
    }
  });

  it('leaves yearly prices out while the main currency has none', () => {
    let form: TierForm = { ...tierForm(null, settings), name: 'Fan' };
    form = { ...form, prices: typeAmount(form.prices, 'EUR', 'year', '40') };
    const result = readTierForm(form, rates);
    expect(result.ok && result.body.prices.map((price) => price.interval)).toEqual([
      'month',
      'month',
      'month',
    ]);
  });

  it('counts a typed amount equal to the suggestion as converted', () => {
    let form: TierForm = { ...tierForm(null, settings), name: 'Fan' };
    form = { ...form, prices: typeAmount(form.prices, 'EUR', 'month', '5.34') };
    const result = readTierForm(form, rates);
    expect(result.ok && result.body.prices[1]).toEqual({
      currency: 'EUR',
      interval: 'month',
      amount: 534,
      converted: true,
    });
  });

  it('lets an emptied field in another currency go without a price', () => {
    let form: TierForm = { ...tierForm(null, settings), name: 'Fan' };
    form = { ...form, prices: typeAmount(form.prices, 'USD', 'month', ' ') };
    form = { ...form, prices: typeMainAmount(form.prices, 'month', '7', rates) };
    // A typed field no longer follows the main price.
    expect(text(form, 'USD', 'month')).toBe(' ');
    expect(text(form, 'EUR', 'month')).toBe('7.47');
    const result = readTierForm(form, rates);
    expect(result.ok && result.body.prices.map((price) => price.currency)).toEqual(['CHF', 'EUR']);
  });

  it('keeps a free tier without prices and member limit', () => {
    const form: TierForm = {
      ...tierForm(null, settings),
      kind: 'free',
      name: 'Follower',
      seatLimit: 'x',
    };
    expect(readTierForm(form, rates)).toEqual({
      ok: true,
      body: { kind: 'free', name: 'Follower', benefits: [], seatLimit: null, prices: [] },
    });
  });

  it('names too many characters in the benefits and the name', () => {
    const form: TierForm = {
      ...tierForm(null, settings),
      name: 'x'.repeat(41),
      benefits: 'y'.repeat(601),
    };
    const result = readTierForm(form, rates);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.name).toBe('too_long');
      expect(result.errors.benefits).toBe('too_long');
      expect(firstProblem({ ...result.errors, name: null }, 'CHF')).toBe('benefits');
    }
  });
});

describe('a tier as stored', () => {
  const tier: TierEditView = {
    id: 't1',
    kind: 'paid',
    name: 'Backstage',
    benefits: ['Demos', 'Abstimmungen'],
    seatLimit: 50,
    prices: [
      { currency: 'CHF', interval: 'month', amount: 700, converted: false },
      { currency: 'EUR', interval: 'month', amount: 700, converted: true },
      { currency: 'USD', interval: 'month', amount: 800, converted: false },
    ],
  };

  it('fills the dialog with what is stored, converted amounts as they were', () => {
    const form = tierForm(tier, settings);
    expect(form).toMatchObject({
      name: 'Backstage',
      benefits: 'Demos\nAbstimmungen',
      seatLimit: '50',
    });
    expect(fieldOf(form.prices, 'CHF', 'month')).toEqual({ text: '7', typed: true });
    // The rates moved since, but an untouched price stays until the main price changes.
    expect(fieldOf(form.prices, 'EUR', 'month')).toEqual({ text: '7', typed: false });
    expect(fieldOf(form.prices, 'USD', 'month')).toEqual({ text: '8', typed: true });
    const result = readTierForm(form, rates);
    expect(result.ok && result.body.prices).toEqual([
      { currency: 'CHF', interval: 'month', amount: 700, converted: false },
      { currency: 'EUR', interval: 'month', amount: 700, converted: true },
      { currency: 'USD', interval: 'month', amount: 800, converted: false },
    ]);
  });

  it('takes the suggestion anew once the main price changes', () => {
    const form = tierForm(tier, settings);
    const prices = typeMainAmount(form.prices, 'month', '10', rates);
    expect(fieldOf(prices, 'EUR', 'month').text).toBe('10.68');
    expect(fieldOf(prices, 'USD', 'month').text).toBe('8');
  });

  it('starts empty in a main currency without a price', () => {
    const form = tierForm({ ...tier, prices: tier.prices.slice(1) }, settings);
    expect(text(form, 'CHF', 'month')).toBe('');
  });

  it('shows the monthly price of the main currency in the editor', () => {
    expect(mainMonthPrice(tier, 'USD')).toEqual(tier.prices[2]);
    expect(mainMonthPrice(tier, 'GBP')).toBeNull();
  });
});

describe('another main currency', () => {
  it('makes its amounts the typed ones and converts the rest from it', () => {
    const form = tierForm(null, settings);
    const grid = changeMainCurrency(form.prices, 'EUR', ['month', 'year'], rates);
    expect(grid.main).toBe('EUR');
    expect(fieldOf(grid, 'EUR', 'month')).toEqual({ text: '5.34', typed: true });
    expect(fieldOf(grid, 'CHF', 'month')).toEqual({ text: '5', typed: true });
    // 5.34 EUR × 1.0812 = 5.773… USD.
    expect(fieldOf(grid, 'USD', 'month')).toEqual({ text: '5.77', typed: false });
    expect(suggestedAmount(grid, 'USD', 'month', rates)).toBe(577);
    expect(suggestedAmount(grid, 'EUR', 'month', rates)).toBeNull();
  });

  it('ignores a currency the platform does not take and the same one', () => {
    const form = tierForm(null, settings);
    expect(changeMainCurrency(form.prices, 'GBP', ['month'], rates)).toBe(form.prices);
    expect(changeMainCurrency(form.prices, 'CHF', ['month'], rates)).toBe(form.prices);
  });
});

describe('a new product', () => {
  it('starts at CHF 12 with a fixed price and no file', () => {
    const form = productForm(null, settings);
    expect(form).toMatchObject({
      name: '',
      description: '',
      priceKind: 'fixed',
      files: [],
      image: null,
      licenseKeys: '',
    });
    expect(text(form, 'CHF', 'amount')).toBe('12');
    expect(text(form, 'CHF', 'suggested')).toBe('12');
    expect(text(form, 'EUR', 'amount')).toBe('12.81');
  });

  it('reads a fixed price, files and licence keys', () => {
    const form: ProductForm = {
      ...productForm(null, settings),
      name: 'Sample-Paket',
      description: '  Zwölf Loops \r\n mit Stems  ',
      files: [{ id: 'f1', fileName: 'loops.zip', byteSize: 2_000_000, status: 'ready' }],
      licenseKeys: 'A-1\n\nB-2\nA-1\n',
    };
    expect(readProductForm(form, rates)).toEqual({
      ok: true,
      body: {
        name: 'Sample-Paket',
        description: 'Zwölf Loops \n mit Stems',
        priceKind: 'fixed',
        prices: [
          { currency: 'CHF', amount: 1200, suggestedAmount: null, converted: false },
          { currency: 'EUR', amount: 1281, suggestedAmount: null, converted: true },
          { currency: 'USD', amount: 1385, suggestedAmount: null, converted: true },
        ],
        fileIds: ['f1'],
        licenseKeys: ['A-1', 'B-2'],
        imageId: null,
      },
    });
  });

  it('saves the picture of the card, but not one the check refused (F-91)', () => {
    const form: ProductForm = { ...productForm(null, settings), name: 'Kit' };
    const read = (image: ProductForm['image']) => {
      const result = readProductForm({ ...form, image }, rates);
      return result.ok ? result.body.imageId : 'refused';
    };
    expect(read({ id: 'm1', status: 'processing' })).toBe('m1');
    expect(read({ id: 'm1', status: 'ready' })).toBe('m1');
    expect(read({ id: 'm1', status: 'rejected' })).toBeNull();
    expect(read(null)).toBeNull();
  });

  it('lets fans choose from a minimum with a suggestion in every currency', () => {
    let form: ProductForm = { ...productForm(null, settings), name: 'Beat', priceKind: 'flexible' };
    form = { ...form, prices: typeMainAmount(form.prices, 'amount', '5', rates) };
    form = { ...form, prices: typeAmount(form.prices, 'USD', 'suggested', '15') };
    const result = readProductForm(form, rates);
    expect(result.ok && result.body.prices).toEqual([
      { currency: 'CHF', amount: 500, suggestedAmount: 1200, converted: false },
      { currency: 'EUR', amount: 534, suggestedAmount: 1281, converted: true },
      { currency: 'USD', amount: 577, suggestedAmount: 1500, converted: false },
    ]);
  });

  it('names a suggestion below the minimum and a half-filled currency', () => {
    let form: ProductForm = { ...productForm(null, settings), name: 'Beat', priceKind: 'flexible' };
    form = { ...form, prices: typeMainAmount(form.prices, 'suggested', '3', rates) };
    form = { ...form, prices: typeAmount(form.prices, 'EUR', 'amount', '') };
    form = { ...form, prices: typeAmount(form.prices, 'USD', 'suggested', '') };
    const result = readProductForm(form, rates);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.prices).toEqual({
        [priceKey('CHF', 'suggested')]: 'below_minimum',
        [priceKey('EUR', 'amount')]: 'invalid',
        [priceKey('USD', 'suggested')]: 'invalid',
      });
      expect(firstProblem(result.errors, 'CHF')).toBe('CHF:suggested');
    }
  });

  it('names a missing main price, a long description and bad licence keys', () => {
    let form: ProductForm = {
      ...productForm(null, settings),
      name: 'P',
      description: 'z'.repeat(401),
      licenseKeys: 'k'.repeat(201),
    };
    form = { ...form, prices: typeMainAmount(form.prices, 'amount', '', rates) };
    const result = readProductForm(form, rates);
    expect(result).toEqual({
      ok: false,
      errors: {
        name: null,
        description: 'too_long',
        prices: { [priceKey('CHF', 'amount')]: 'invalid' },
        licenseKeys: 'too_long',
      },
    });
    if (!result.ok) {
      const rest = { ...result.errors, prices: {} };
      expect(firstProblem(rest, 'CHF')).toBe('description');
      expect(firstProblem({ ...rest, description: null }, 'CHF')).toBe('licenseKeys');
      expect(firstProblem({ ...rest, description: null, licenseKeys: null }, 'CHF')).toBeNull();
      expect(
        firstProblem({ ...rest, description: null, prices: { 'EUR:amount': 'invalid' } }, 'CHF'),
      ).toBe('EUR:amount');
    }
  });
});

describe('a product as stored', () => {
  const product: ProductEditView = {
    id: 'p1',
    name: 'Drumkit',
    description: 'Kicks und Snares',
    kind: 'file',
    priceKind: 'flexible',
    prices: [
      { currency: 'CHF', amount: 400, suggestedAmount: 900, converted: false },
      { currency: 'EUR', amount: 430, suggestedAmount: 960, converted: true },
    ],
    files: [{ id: 'f1', fileName: 'kit.zip', byteSize: 10, status: 'processing' }],
    image: { id: 'm1', status: 'ready' },
    licenseKeys: ['K-1', 'K-2'],
    lockedAt: null,
    sold: false,
  };

  it('fills the dialog with what is stored', () => {
    const form = productForm(product, settings);
    expect(form).toMatchObject({
      name: 'Drumkit',
      description: 'Kicks und Snares',
      priceKind: 'flexible',
      files: product.files,
      image: { id: 'm1', status: 'ready' },
      licenseKeys: 'K-1\nK-2',
    });
    expect(text(form, 'CHF', 'suggested')).toBe('9');
    expect(fieldOf(form.prices, 'EUR', 'suggested')).toEqual({ text: '9.60', typed: false });
    // No stored USD price: the suggestion from the stored main price.
    expect(text(form, 'USD', 'amount')).toBe('4.62');
  });

  it('starts the suggestion of a fixed price at the price', () => {
    const fixed = productForm(
      {
        ...product,
        priceKind: 'fixed',
        prices: [{ currency: 'CHF', amount: 400, suggestedAmount: null, converted: false }],
      },
      { ...settings, rates: null },
    );
    expect(text(fixed, 'CHF', 'suggested')).toBe('4');
    expect(text(fixed, 'EUR', 'amount')).toBe('');
    expect(productForm({ ...product, prices: [] }, settings).prices.cells.CHF).toEqual({
      amount: { text: '', typed: true },
      suggested: { text: '', typed: true },
    });
  });
});

describe('files', () => {
  it('shows sizes as the template does', () => {
    expect(fileSizeText(10, 'de-CH')).toBe('1 KB');
    expect(fileSizeText(300_000, 'de-CH')).toBe('293 KB');
    expect(fileSizeText(5_400_000, 'de-CH')).toBe('5.1 MB');
    expect(fileSizeText(5_400_000, 'en')).toBe('5.1 MB');
    expect(totalBytes([{ byteSize: 3 }, { byteSize: 4 }])).toBe(7);
    expect(totalBytes([])).toBe(0);
  });
});

describe('prices for fans', () => {
  const page: PublicPageView = {
    creatorId: 'c1',
    memberCount: null,
    postCount: null,
    address: 'mira',
    status: 'live',
    publishedAt: '2026-12-01T10:00:00.000Z',
    seo: { title: '', description: '' },
    name: 'Mira',
    tagline: '',
    accentColor: '#ffb38c',
    avatar: null,
    cover: null,
    logo: null,
    font: 'clear',
    mode: 'light',
    types: [],
    currency: 'CHF',
    closing: false,
    madeWith: true,
    sections: [
      { kind: 'about', text: 'Hallo' },
      {
        kind: 'membership',
        tiers: [
          {
            id: 't1',
            kind: 'paid',
            name: 'Fan',
            benefits: [],
            prices: [
              { currency: 'CHF', interval: 'month', amount: 500 },
              { currency: 'CHF', interval: 'year', amount: 5000 },
              { currency: 'USD', interval: 'month', amount: 600 },
            ],
            seatsLeft: null,
          },
        ],
        membership: null,
        twintMandate: false,
        following: false,
        popularTierId: null,
      },
      {
        kind: 'shop',
        products: [
          {
            id: 'p1',
            name: 'Kit',
            description: '',
            kind: 'file',
            priceKind: 'fixed',
            prices: [{ currency: 'EUR', amount: 900, suggestedAmount: null }],
            files: [],
            imageId: null,
            buyable: true,
          },
        ],
      },
      {
        kind: 'tips',
        amounts: [300],
        currency: 'CHF',
        currencies: ['CHF'],
        messageMaxLength: 200,
      },
    ],
  };

  it('offers the main currency first and every other one with a price', () => {
    expect(fanCurrencies(page)).toEqual(['CHF', 'USD', 'EUR']);
    expect(fanCurrencies({ ...page, sections: [] })).toEqual(['CHF']);
  });

  it('offers every currency a tip may be in (F-40)', () => {
    const tipsOnly: PublicPageView = {
      ...page,
      sections: [
        {
          kind: 'tips',
          amounts: [300],
          currency: 'CHF',
          currencies: ['CHF', 'EUR', 'USD'],
          messageMaxLength: 200,
        },
      ],
    };
    expect(fanCurrencies(tipsOnly)).toEqual(['CHF', 'EUR', 'USD']);
  });

  it('shows the yearly price only in the currency of the monthly one', () => {
    const [, membership] = page.sections;
    if (membership?.kind !== 'membership') throw new Error('membership expected');
    const [tier] = membership.tiers;
    if (tier === undefined) throw new Error('tier expected');
    expect(tierPrices(tier, 'CHF', 'CHF')).toEqual({
      month: { currency: 'CHF', interval: 'month', amount: 500 },
      year: { currency: 'CHF', interval: 'year', amount: 5000 },
    });
    expect(tierPrices(tier, 'USD', 'CHF')).toEqual({
      month: { currency: 'USD', interval: 'month', amount: 600 },
      year: null,
    });
    expect(tierPrices(tier, 'EUR', 'CHF').month?.currency).toBe('CHF');
    expect(tierPrices({ prices: [] }, 'CHF', 'CHF')).toEqual({ month: null, year: null });
  });
});
