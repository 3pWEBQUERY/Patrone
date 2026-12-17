import {
  benefitsFromText,
  benefitsProblem,
  benefitsToText,
  convertPrice,
  descriptionTooLong,
  formatMoney,
  licenseKeysFromText,
  licenseKeysProblem,
  currency,
  minorUnits,
  money,
  normalizeDescription,
  ONBOARDING_CURRENCY,
  parsePrice,
  parseSeatLimit,
  priceFor,
  priceInput,
  PRODUCT_PRICE_SUGGESTED_MAJOR,
  productNameProblem,
  TIER_PRICE_SUGGESTED,
  tierNameProblem,
  toMinorUnitsNumber,
  type BenefitsProblem,
  type ExchangeRates,
  type LicenseKeysProblem,
  type NameProblem,
  type OfferPriceProblem,
  type PriceKind,
  type TierKind,
} from '@aera/domain';
import {
  oneLine,
  type FanSection,
  type Interval,
  type Price,
  type ProductEditView,
  type ProductFile,
  type ProductImage,
  type ProductPrice,
  type PublicPageView,
  type RatesView,
  type TierEditView,
  type TierFanView,
} from './model';

/**
 * The tier and product dialogs of «Mein Bereich» as plain data, and what
 * fans see of the prices. Prices are typed in the creator's main currency;
 * the other currencies follow the conversion suggestion until the creator
 * types an amount of their own (F-10).
 */

/** A price as the page shows it: «CHF 5», «CHF 7.50». */
export function priceText(price: Price, locale: string): string {
  return formatMoney(money(BigInt(price.amount), price.currency), locale, { style: 'price' });
}

// ── Rates ──────────────────────────────────────────────────────────────

/** The rates as the API sends them, made ready for the conversion. */
export function ratesOf(view: RatesView): ExchangeRates | null {
  if (view === null) return null;
  return {
    date: view.date,
    perEuro: new Map(Object.entries(view.perEuro).map(([code, rate]) => [code, BigInt(rate)])),
  };
}

// ── Prices in every currency ───────────────────────────────────────────

export interface AmountField {
  readonly text: string;
  /** Typed by the creator; otherwise the field follows the conversion suggestion. */
  readonly typed: boolean;
}

/**
 * The price fields of one offer: one field per currency and slot. A tier has
 * the slots month and year, a product its price (or minimum) and the
 * suggested price.
 */
export interface PriceGrid<Slot extends string> {
  readonly main: string;
  /** The currencies the platform takes, in their order. */
  readonly currencies: readonly string[];
  readonly cells: Readonly<Record<string, Readonly<Partial<Record<Slot, AmountField>>>>>;
}

const EMPTY: AmountField = { text: '', typed: false };

export function fieldOf<Slot extends string>(
  grid: PriceGrid<Slot>,
  code: string,
  slot: Slot,
): AmountField {
  return grid.cells[code]?.[slot] ?? EMPTY;
}

function withField<Slot extends string>(
  grid: PriceGrid<Slot>,
  code: string,
  slot: Slot,
  field: AmountField,
): PriceGrid<Slot> {
  const cell: Partial<Record<Slot, AmountField>> = { ...grid.cells[code] };
  cell[slot] = field;
  return { ...grid, cells: { ...grid.cells, [code]: cell } };
}

/** The amount typed in the main currency, if it is a valid price. */
function mainAmount<Slot extends string>(grid: PriceGrid<Slot>, slot: Slot): number | null {
  const result = parsePrice(fieldOf(grid, grid.main, slot).text, grid.main);
  return result.ok ? toMinorUnitsNumber(result.price) : null;
}

/** The suggestion for a currency: the main price converted, or null. */
export function suggestedAmount<Slot extends string>(
  grid: PriceGrid<Slot>,
  code: string,
  slot: Slot,
  rates: ExchangeRates | null,
): number | null {
  const amount = mainAmount(grid, slot);
  if (amount === null || rates === null || code === grid.main) return null;
  return convertPrice(amount, grid.main, code, rates);
}

function suggestionText<Slot extends string>(
  grid: PriceGrid<Slot>,
  code: string,
  slot: Slot,
  rates: ExchangeRates | null,
): string {
  const amount = suggestedAmount(grid, code, slot, rates);
  return amount === null ? '' : priceInput(amount, code);
}

/** The fields that follow take the suggestion anew from the main price. */
function follow<Slot extends string>(
  grid: PriceGrid<Slot>,
  slots: readonly Slot[],
  rates: ExchangeRates | null,
): PriceGrid<Slot> {
  let next = grid;
  for (const code of grid.currencies) {
    if (code === grid.main) continue;
    for (const slot of slots) {
      if (fieldOf(grid, code, slot).typed) continue;
      next = withField(next, code, slot, {
        text: suggestionText(grid, code, slot, rates),
        typed: false,
      });
    }
  }
  return next;
}

/** The creator types in the main currency; the others follow. */
export function typeMainAmount<Slot extends string>(
  grid: PriceGrid<Slot>,
  slot: Slot,
  text: string,
  rates: ExchangeRates | null,
): PriceGrid<Slot> {
  return follow(withField(grid, grid.main, slot, { text, typed: true }), [slot], rates);
}

/** The creator types in another currency; from then on that field keeps its amount. */
export function typeAmount<Slot extends string>(
  grid: PriceGrid<Slot>,
  code: string,
  slot: Slot,
  text: string,
): PriceGrid<Slot> {
  return withField(grid, code, slot, { text, typed: true });
}

/**
 * Another main currency: its amounts become the typed ones, the amounts of
 * the old main currency stay as typed, and the fields that follow take the
 * suggestion from the new main currency.
 */
export function changeMainCurrency<Slot extends string>(
  grid: PriceGrid<Slot>,
  main: string,
  slots: readonly Slot[],
  rates: ExchangeRates | null,
): PriceGrid<Slot> {
  if (!grid.currencies.includes(main) || main === grid.main) return grid;
  let next: PriceGrid<Slot> = { ...grid, main };
  for (const slot of slots) {
    next = withField(next, main, slot, { text: fieldOf(grid, main, slot).text, typed: true });
  }
  return follow(next, slots, rates);
}

/** Why a price field is not accepted. */
export type PriceFieldProblem = OfferPriceProblem | 'below_minimum';

export function priceKey(code: string, slot: string): string {
  return `${code}:${slot}`;
}

type CellReading =
  | { readonly ok: true; readonly amount: number | null; readonly converted: boolean }
  | { readonly ok: false; readonly problem: OfferPriceProblem };

/** One field as saved: empty means no price, unless the field is required. */
function readField<Slot extends string>(
  grid: PriceGrid<Slot>,
  code: string,
  slot: Slot,
  rates: ExchangeRates | null,
  required: boolean,
): CellReading {
  const field = fieldOf(grid, code, slot);
  if (field.text.trim() === '') {
    return required
      ? { ok: false, problem: 'invalid' }
      : { ok: true, amount: null, converted: false };
  }
  const result = parsePrice(field.text, code);
  if (!result.ok) return result;
  const amount = toMinorUnitsNumber(result.price);
  const converted =
    code !== grid.main && (!field.typed || amount === suggestedAmount(grid, code, slot, rates));
  return { ok: true, amount, converted };
}

/** The other currencies, in the configured order. */
function others<Slot extends string>(grid: PriceGrid<Slot>): string[] {
  return grid.currencies.filter((code) => code !== grid.main);
}

function gridOf<Slot extends string>(
  main: string,
  currencies: readonly string[],
  slots: readonly Slot[],
  stored: (code: string, slot: Slot) => { amount: number; converted: boolean } | null,
  fallback: (slot: Slot) => string,
  rates: ExchangeRates | null,
): PriceGrid<Slot> {
  const all = currencies.includes(main) ? currencies : [main, ...currencies];
  let grid: PriceGrid<Slot> = { main, currencies: all, cells: {} };
  for (const slot of slots) {
    const price = stored(main, slot);
    grid = withField(grid, main, slot, {
      text: price === null ? fallback(slot) : priceInput(price.amount, main),
      typed: true,
    });
  }
  for (const code of others(grid)) {
    for (const slot of slots) {
      const price = stored(code, slot);
      grid = withField(
        grid,
        code,
        slot,
        price === null
          ? { text: suggestionText(grid, code, slot, rates), typed: false }
          : { text: priceInput(price.amount, code), typed: !price.converted },
      );
    }
  }
  return grid;
}

// ── Tiers ──────────────────────────────────────────────────────────────

export const TIER_SLOTS: readonly Interval[] = ['month', 'year'];

/** The template suggests CHF 5 for a tier; the same whole amount in any currency. */
const TIER_PRICE_DEFAULT = String(
  TIER_PRICE_SUGGESTED / 10 ** minorUnits(currency(ONBOARDING_CURRENCY)),
);

export interface TierForm {
  readonly kind: TierKind;
  readonly name: string;
  /** The benefits field: one per line. */
  readonly benefits: string;
  /** The member limit as typed; empty means none. */
  readonly seatLimit: string;
  readonly prices: PriceGrid<Interval>;
}

export interface OfferSettings {
  readonly main: string;
  readonly currencies: readonly string[];
  readonly rates: ExchangeRates | null;
}

/** The dialog «Neue Stufe» or «Stufe bearbeiten», filled in. */
export function tierForm(tier: TierEditView | null, settings: OfferSettings): TierForm {
  const prices = gridOf<Interval>(
    settings.main,
    settings.currencies,
    TIER_SLOTS,
    (code, slot) =>
      tier?.prices.find((price) => price.currency === code && price.interval === slot) ?? null,
    (slot) => (tier === null && slot === 'month' ? TIER_PRICE_DEFAULT : ''),
    settings.rates,
  );
  if (tier === null) return { kind: 'paid', name: '', benefits: '', seatLimit: '', prices };
  return {
    kind: tier.kind,
    name: tier.name,
    benefits: benefitsToText(tier.benefits),
    seatLimit: tier.seatLimit === null ? '' : String(tier.seatLimit),
    prices,
  };
}

export interface TierBody {
  readonly kind: TierKind;
  readonly name: string;
  readonly benefits: readonly string[];
  readonly seatLimit: number | null;
  readonly prices: readonly {
    readonly currency: string;
    readonly interval: Interval;
    readonly amount: number;
    readonly converted: boolean;
  }[];
}

export interface TierFormErrors {
  readonly name: NameProblem | null;
  readonly benefits: BenefitsProblem | null;
  readonly seatLimit: 'invalid' | 'too_low' | 'too_high' | null;
  /** By priceKey(currency, slot). */
  readonly prices: Readonly<Record<string, PriceFieldProblem>>;
}

export type FormResult<Body, Errors> =
  { readonly ok: true; readonly body: Body } | { readonly ok: false; readonly errors: Errors };

/**
 * The tier as the API takes it, or what is wrong with the fields. A yearly
 * price in another currency only counts with one in the main currency.
 */
export function readTierForm(
  form: TierForm,
  rates: ExchangeRates | null,
): FormResult<TierBody, TierFormErrors> {
  const name = oneLine(form.name);
  const benefits = benefitsFromText(form.benefits);
  const seats = parseSeatLimit(form.seatLimit);
  const problems: Record<string, PriceFieldProblem> = {};
  const prices: TierBody['prices'][number][] = [];

  if (form.kind === 'paid') {
    const grid = form.prices;
    const yearly = fieldOf(grid, grid.main, 'year').text.trim() !== '';
    for (const code of grid.currencies) {
      for (const interval of TIER_SLOTS) {
        if (interval === 'year' && !yearly) continue;
        const required = code === grid.main && interval === 'month';
        const reading = readField(grid, code, interval, rates, required);
        if (!reading.ok) problems[priceKey(code, interval)] = reading.problem;
        else if (reading.amount !== null) {
          prices.push({
            currency: code,
            interval,
            amount: reading.amount,
            converted: reading.converted,
          });
        }
      }
    }
  }

  const errors: TierFormErrors = {
    name: tierNameProblem(name),
    benefits: benefitsProblem(benefits),
    seatLimit: form.kind === 'paid' && !seats.ok ? seats.problem : null,
    prices: problems,
  };
  if (hasErrors(errors)) return { ok: false, errors };
  return {
    ok: true,
    body: {
      kind: form.kind,
      name,
      benefits,
      seatLimit: form.kind === 'paid' && seats.ok ? seats.limit : null,
      prices,
    },
  };
}

// ── Products ───────────────────────────────────────────────────────────

export type ProductSlot = 'amount' | 'suggested';
export const PRODUCT_SLOTS: readonly ProductSlot[] = ['amount', 'suggested'];

export interface ProductForm {
  readonly name: string;
  readonly description: string;
  /** A fixed price, or fans choose from the minimum (`amount`) with a suggestion. */
  readonly priceKind: PriceKind;
  readonly prices: PriceGrid<ProductSlot>;
  readonly files: readonly ProductFile[];
  /** The picture on its card (F-91); a refused one is not saved. */
  readonly image: ProductImage | null;
  /** One licence key per line. */
  readonly licenseKeys: string;
}

/**
 * The price fields of something sold once (a product, a post, a price
 * template), filled with its prices; without any, the main currency starts
 * at `start` (a whole amount) and the others follow.
 */
export function saleGrid(
  prices: readonly ProductPrice[] | null,
  settings: OfferSettings,
  start: number | null,
): PriceGrid<ProductSlot> {
  return gridOf<ProductSlot>(
    settings.main,
    settings.currencies,
    PRODUCT_SLOTS,
    (code, slot) => {
      const price = prices?.find((entry) => entry.currency === code);
      if (price === undefined) return null;
      // A fixed price starts the suggestion at the same amount, should fans get to choose.
      const amount = slot === 'suggested' ? (price.suggestedAmount ?? price.amount) : price.amount;
      return { amount, converted: price.converted };
    },
    () => (prices === null && start !== null ? String(start) : ''),
    settings.rates,
  );
}

/** The dialog «Neues Produkt» or «Produkt bearbeiten», filled in. */
export function productForm(product: ProductEditView | null, settings: OfferSettings): ProductForm {
  const prices = saleGrid(product?.prices ?? null, settings, PRODUCT_PRICE_SUGGESTED_MAJOR);
  if (product === null) {
    return {
      name: '',
      description: '',
      priceKind: 'fixed',
      prices,
      files: [],
      image: null,
      licenseKeys: '',
    };
  }
  return {
    name: product.name,
    description: product.description,
    priceKind: product.priceKind,
    prices,
    files: product.files,
    image: product.image,
    licenseKeys: product.licenseKeys.join('\n'),
  };
}

/** A price of something sold once, as the API takes it. */
export interface SalePriceBody {
  readonly currency: string;
  readonly amount: number;
  readonly suggestedAmount: number | null;
  readonly converted: boolean;
}

export interface ProductBody {
  readonly name: string;
  readonly description: string;
  readonly priceKind: PriceKind;
  readonly prices: readonly SalePriceBody[];
  readonly fileIds: readonly string[];
  readonly licenseKeys: readonly string[];
  readonly imageId: string | null;
}

export interface ProductFormErrors {
  readonly name: NameProblem | null;
  readonly description: 'too_long' | null;
  readonly prices: Readonly<Record<string, PriceFieldProblem>>;
  readonly licenseKeys: LicenseKeysProblem | null;
}

/**
 * The prices of something sold once: a fixed price, or fans choose from a
 * minimum with a suggestion. The main currency needs a price; another
 * currency may stay empty.
 */
export function readSalePrices(
  grid: PriceGrid<ProductSlot>,
  priceKind: PriceKind,
  rates: ExchangeRates | null,
): { prices: SalePriceBody[]; problems: Record<string, PriceFieldProblem> } {
  const flexible = priceKind === 'flexible';
  const problems: Record<string, PriceFieldProblem> = {};
  const prices: SalePriceBody[] = [];

  for (const code of grid.currencies) {
    const main = code === grid.main;
    const amount = readField(grid, code, 'amount', rates, main);
    if (!amount.ok) problems[priceKey(code, 'amount')] = amount.problem;
    if (!flexible) {
      if (amount.ok && amount.amount !== null) {
        prices.push({
          currency: code,
          amount: amount.amount,
          suggestedAmount: null,
          converted: amount.converted,
        });
      }
      continue;
    }
    // Fans choosing need both amounts in every currency that has a price.
    const filled = (slot: ProductSlot) => fieldOf(grid, code, slot).text.trim() !== '';
    const suggested = readField(grid, code, 'suggested', rates, main || filled('amount'));
    if (!suggested.ok) {
      problems[priceKey(code, 'suggested')] = suggested.problem;
      continue;
    }
    if (amount.ok && amount.amount === null && suggested.amount !== null) {
      problems[priceKey(code, 'amount')] = 'invalid';
      continue;
    }
    if (!amount.ok || amount.amount === null || suggested.amount === null) continue;
    if (suggested.amount < amount.amount) {
      problems[priceKey(code, 'suggested')] = 'below_minimum';
      continue;
    }
    prices.push({
      currency: code,
      amount: amount.amount,
      suggestedAmount: suggested.amount,
      converted: amount.converted && suggested.converted,
    });
  }
  return { prices, problems };
}

/** The product as the API takes it, or what is wrong with the fields. */
export function readProductForm(
  form: ProductForm,
  rates: ExchangeRates | null,
): FormResult<ProductBody, ProductFormErrors> {
  const name = oneLine(form.name);
  const { prices, problems } = readSalePrices(form.prices, form.priceKind, rates);

  const licenseKeys = licenseKeysFromText(form.licenseKeys);
  const errors: ProductFormErrors = {
    name: productNameProblem(name),
    description: descriptionTooLong(form.description) ? 'too_long' : null,
    prices: problems,
    licenseKeys: licenseKeysProblem(licenseKeys),
  };
  if (hasErrors(errors)) return { ok: false, errors };
  return {
    ok: true,
    body: {
      name,
      description: normalizeDescription(form.description),
      priceKind: form.priceKind,
      prices,
      fileIds: form.files.map((file) => file.id),
      imageId: form.image === null || form.image.status === 'rejected' ? null : form.image.id,
      licenseKeys,
    },
  };
}

export function hasErrors(errors: object): boolean {
  return Object.values(errors).some((value) =>
    value !== null && typeof value === 'object' ? Object.keys(value).length > 0 : value !== null,
  );
}

/**
 * The fields in the order the dialog shows them, to focus the first one that
 * is wrong: name, prices of the main currency, then the rest.
 */
export function firstProblem(
  errors: TierFormErrors | ProductFormErrors,
  main: string,
): string | null {
  if (errors.name !== null) return 'name';
  const keys = Object.keys(errors.prices);
  const mainKey = keys.find((key) => key.startsWith(`${main}:`));
  if (mainKey !== undefined) return mainKey;
  if ('benefits' in errors && errors.benefits !== null) return 'benefits';
  if ('description' in errors && errors.description !== null) return 'description';
  if ('seatLimit' in errors && errors.seatLimit !== null) return 'seatLimit';
  if (keys[0] !== undefined) return keys[0];
  if ('licenseKeys' in errors && errors.licenseKeys !== null) return 'licenseKeys';
  return null;
}

// ── Files ──────────────────────────────────────────────────────────────

const MB = 1024 * 1024;

/** A file size as the template shows it: KB below one megabyte, else MB with one decimal. */
export function fileSizeText(bytes: number, locale: string): string {
  if (bytes < MB) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const size = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(bytes / MB);
  return `${size} MB`;
}

export function totalBytes(files: readonly { readonly byteSize: number }[]): number {
  return files.reduce((sum, file) => sum + file.byteSize, 0);
}

// ── What fans see ──────────────────────────────────────────────────────

/**
 * The currencies a fan can pick: the main one first, then any other with a
 * price, and with a tips section every currency a tip may be in (F-40).
 */
/** The currency a fan picked on a page; it holds for every page of the domain (F-39). */
export const CURRENCY_COOKIE = 'aera-currency';

/** Remembers the fan's currency for a year, on the platform's domain and all pages under it. */
export function rememberCurrency(code: string, domain: string): void {
  const secure = window.location.protocol === 'https:' ? '; secure' : '';
  document.cookie = `${CURRENCY_COOKIE}=${encodeURIComponent(code)}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax; domain=${domain}${secure}`;
}

export function fanCurrencies(page: PublicPageView): string[] {
  const codes = new Set<string>([page.currency]);
  for (const section of page.sections) {
    for (const price of pricesOf(section)) codes.add(price.currency);
  }
  for (const code of tipCurrenciesOf(page)) codes.add(code);
  return [...codes];
}

function pricesOf(section: FanSection): readonly Price[] {
  if (section.kind === 'membership') return section.tiers.flatMap((tier) => tier.prices);
  if (section.kind === 'shop') return section.products.flatMap((product) => product.prices);
  return [];
}

/** The currencies of the tips section (F-40); none without one. */
function tipCurrenciesOf(page: PublicPageView): readonly string[] {
  return page.sections.flatMap((section) => (section.kind === 'tips' ? section.currencies : []));
}

/**
 * The monthly price of a tier in the wanted currency (or the main one), and
 * the yearly price in the same currency if there is one.
 */
export function tierPrices(
  tier: Pick<TierFanView, 'prices'>,
  wanted: string,
  main: string,
): { readonly month: Price | null; readonly year: Price | null } {
  const month = priceFor(
    tier.prices.filter((price) => price.interval === 'month'),
    wanted,
    main,
  );
  const year =
    month === null
      ? null
      : (tier.prices.find(
          (price) => price.interval === 'year' && price.currency === month.currency,
        ) ?? null);
  return { month, year };
}

/** The monthly price in the main currency, as the editor shows a tier. */
export function mainMonthPrice(tier: Pick<TierFanView, 'prices'>, main: string): Price | null {
  return tier.prices.find((price) => price.interval === 'month' && price.currency === main) ?? null;
}
