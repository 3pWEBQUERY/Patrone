import { describe, expect, it } from 'vitest';
import {
  canPayWithTwint,
  checkJoin,
  initialJoinForm,
  joinFieldProblemOf,
  joinItem,
  joinOutcome,
  joinPrice,
  joinProblemOf,
  joinReturnUrlOf,
  liveMembershipUrl,
  membershipMessage,
  membershipPath,
  promoCheckOf,
  promoPrice,
  returnedMembership,
  withoutReturnedMembership,
  type JoinItem,
} from './join';
import type { TierFanView } from './model';

const tier: TierFanView = {
  id: 't1',
  kind: 'paid',
  name: 'Studio-Pass',
  benefits: [],
  prices: [
    { currency: 'CHF', interval: 'month', amount: 700 },
    { currency: 'CHF', interval: 'year', amount: 7000 },
    { currency: 'EUR', interval: 'month', amount: 750 },
  ],
};
const chf: JoinItem = {
  tierId: 't1',
  name: 'Studio-Pass',
  month: { currency: 'CHF', amount: 700 },
  year: { currency: 'CHF', amount: 7000 },
};
const context = {
  signedIn: true,
  twint: false,
  locale: 'de-CH',
  returnUrl: 'https://mira.aera.test/',
};
const UUID = '0b0f8e3c-5d1e-4c39-9a62-2b4d1b1e9f10';

describe('what a fan joins (E-1, F-10)', () => {
  it('takes the price in the fan’s currency, the year only beside its month', () => {
    expect(joinItem(tier, 'CHF', 'CHF')).toEqual(chf);
    expect(joinItem(tier, 'EUR', 'CHF')).toEqual({
      tierId: 't1',
      name: 'Studio-Pass',
      month: { currency: 'EUR', amount: 750 },
      year: null,
    });
    // No price in the fan's currency: the main one.
    expect(joinItem(tier, 'USD', 'CHF')?.month.currency).toBe('CHF');
    expect(joinItem({ ...tier, kind: 'free', prices: [] }, 'CHF', 'CHF')).toBeNull();
    expect(joinItem({ ...tier, prices: [] }, 'CHF', 'CHF')).toBeNull();
    expect(joinPrice(chf, 'year')).toEqual({ currency: 'CHF', amount: 7000 });
    expect(joinPrice({ ...chf, year: null }, 'year')).toEqual({ currency: 'CHF', amount: 700 });
  });

  it('offers TWINT to a signed-in fan with a mandate, in francs only (criterion 3)', () => {
    const viewer = { signedIn: true, twintMandate: true };
    expect(canPayWithTwint(chf, viewer)).toBe(true);
    expect(canPayWithTwint(chf, { ...viewer, twintMandate: false })).toBe(false);
    expect(canPayWithTwint(chf, { ...viewer, signedIn: false })).toBe(false);
    const euro = { ...chf, month: { currency: 'EUR', amount: 750 }, year: null };
    expect(canPayWithTwint(euro, viewer)).toBe(false);
    expect(initialJoinForm(true).pay).toBe('twint');
    expect(initialJoinForm(false).pay).toBe('checkout');
  });

  it('opens with the interval chosen on the page, the month at first (F-91)', () => {
    expect(initialJoinForm(false).interval).toBe('month');
    expect(initialJoinForm(true, 'year')).toMatchObject({ interval: 'year', pay: 'twint' });
  });
});

describe('the details of a join (F-64)', () => {
  it('sends a signed-in fan’s choice without an address', () => {
    const form = { ...initialJoinForm(true), interval: 'year' as const };
    expect(checkJoin(chf, form, { ...context, twint: true })).toEqual({
      ok: true,
      request: {
        tierId: 't1',
        interval: 'year',
        currency: 'CHF',
        locale: 'de-CH',
        pay: 'twint',
        returnUrl: 'https://mira.aera.test/',
        email: null,
        ageConfirmed: false,
        promoCode: null,
      },
    });
    // TWINT only where it is offered; a year only where there is one.
    const checked = checkJoin({ ...chf, year: null }, form, context);
    expect(checked.ok && checked.request).toMatchObject({ interval: 'month', pay: 'checkout' });
  });

  it('asks a guest for an address and the age', () => {
    const guest = { ...context, signedIn: false };
    expect(checkJoin(chf, initialJoinForm(false), guest)).toEqual({
      ok: false,
      problems: { email: 'required', age: 'required' },
    });
    const wrong = { ...initialJoinForm(false), email: 'kein-at', ageConfirmed: true };
    expect(checkJoin(chf, wrong, guest)).toEqual({ ok: false, problems: { email: 'invalid' } });
    const right = { ...wrong, email: '  fan@example.test ' };
    const checked = checkJoin(chf, right, guest);
    expect(checked.ok && checked.request).toMatchObject({
      email: 'fan@example.test',
      ageConfirmed: true,
      pay: 'checkout',
    });
  });

  it('knows what the API says about a field and about the join', () => {
    expect(joinFieldProblemOf('email_required')).toEqual({ email: 'required' });
    expect(joinFieldProblemOf('age_not_confirmed')).toEqual({ age: 'required' });
    expect(joinFieldProblemOf('no_seat')).toBeNull();
    expect(joinProblemOf('no_seat')).toBe('no_seat');
    expect(joinProblemOf('already_member')).toBe('already_member');
    expect(joinProblemOf('something_else')).toBeNull();
  });
});

describe('following the join (M-10, F-16)', () => {
  it('reads the outcome of a status', () => {
    expect(joinOutcome('incomplete')).toBe('waiting');
    expect(joinOutcome('active')).toBe('member');
    expect(joinOutcome('past_due')).toBe('member');
    expect(joinOutcome('paused')).toBe('member');
    expect(joinOutcome('canceled')).toBe('failed');
    expect(joinOutcome('expired')).toBe('failed');
  });

  it('builds the addresses and reads the socket', () => {
    expect(membershipPath('c1', 's1')).toBe('/v1/creators/c1/subscriptions/s1');
    expect(liveMembershipUrl('https://mira.aera.test/?x=1', 'c1', 's1')).toBe(
      'wss://mira.aera.test/v1/creators/c1/subscriptions/s1/live',
    );
    expect(liveMembershipUrl('http://mira.localhost:3000/', 'c1', 's1')).toBe(
      'ws://mira.localhost:3000/v1/creators/c1/subscriptions/s1/live',
    );
    expect(membershipMessage('{"type":"membership","status":"active"}')).toBe('active');
    expect(membershipMessage('{"type":"order","status":"paid"}')).toBeNull();
    expect(membershipMessage('{"type":"membership","status":"nope"}')).toBeNull();
    expect(membershipMessage('{not json')).toBeNull();
    expect(membershipMessage('null')).toBeNull();
    expect(membershipMessage(42)).toBeNull();
  });

  it('comes back to the page from TWINT and leaves the address clean', () => {
    expect(
      joinReturnUrlOf(`https://mira.aera.test/?order=${UUID}&membership=${UUID}#beitraege`),
    ).toBe('https://mira.aera.test/');
    expect(returnedMembership(`https://mira.aera.test/?membership=${UUID}`)).toBe(UUID);
    expect(returnedMembership('https://mira.aera.test/?membership=x')).toBeNull();
    expect(returnedMembership('https://mira.aera.test/')).toBeNull();
    expect(withoutReturnedMembership(`https://mira.aera.test/?a=1&membership=${UUID}#top`)).toBe(
      '/?a=1#top',
    );
  });
});

describe('a promo code in the join (F-92)', () => {
  const item = {
    tierId: 't1',
    name: 'Atelier',
    month: { amount: 1200, currency: 'CHF' },
    year: { amount: 12000, currency: 'CHF' },
  };
  const context = {
    signedIn: true,
    twint: false,
    locale: 'de-CH',
    returnUrl: 'https://mira.aera.test/',
  };

  it('sends the code in capitals, refuses one that cannot be a code, and none when empty', () => {
    const form = { ...initialJoinForm(false), promoCode: ' winter20 ' };
    const checked = checkJoin(item, form, context);
    expect(checked.ok && checked.request.promoCode).toBe('WINTER20');
    expect(checkJoin(item, { ...form, promoCode: 'zu kurz!' }, context)).toEqual({
      ok: false,
      problems: { promo: 'unknown' },
    });
    const none = checkJoin(item, initialJoinForm(false), context);
    expect(none.ok && none.request.promoCode).toBeNull();
  });

  it('checks a code for the rhythm the fan chose and reckons the price with it', () => {
    expect(promoCheckOf(item, { interval: 'year', promoCode: 'winter20' })).toEqual({
      code: 'WINTER20',
      tierId: 't1',
      interval: 'year',
      currency: 'CHF',
    });
    expect(
      promoCheckOf({ ...item, year: null }, { interval: 'year', promoCode: 'WINTER' }),
    ).toEqual({ code: 'WINTER', tierId: 't1', interval: 'month', currency: 'CHF' });
    expect(promoCheckOf(item, { interval: 'month', promoCode: 'x' })).toBeNull();
    const quote = {
      code: 'WINTER20',
      kind: 'percent' as const,
      percent: 20,
      months: 3,
      trialDays: null,
    };
    expect(promoPrice(item, 'month', quote)).toEqual({ amount: 960, currency: 'CHF' });
    expect(promoPrice(item, 'year', { ...quote, percent: 33 })).toEqual({
      amount: 8040,
      currency: 'CHF',
    });
    // F-92 point 3: after a trial's free days, the full price.
    expect(
      promoPrice(item, 'month', {
        code: 'TESTEN',
        kind: 'trial',
        percent: null,
        months: null,
        trialDays: 7,
      }),
    ).toEqual(joinPrice(item, 'month'));
  });

  it('knows why the API refuses a code', () => {
    expect(joinFieldProblemOf('promo_used_up')).toEqual({ promo: 'used_up' });
    expect(joinFieldProblemOf('promo_not_new')).toEqual({ promo: 'not_new' });
    expect(joinFieldProblemOf('promo_unavailable')).toEqual({ promo: 'unavailable' });
    expect(joinFieldProblemOf('promo_whatever')).toBeNull();
  });
});
