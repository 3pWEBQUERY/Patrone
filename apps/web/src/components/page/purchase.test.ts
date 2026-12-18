import { describe, expect, it } from 'vitest';
import {
  amountOf,
  asksDetails,
  checkForm,
  fileDownloadPath,
  fieldProblemOf,
  initialForm,
  liveOrderUrl,
  orderMessage,
  postPurchase,
  productPurchase,
  purchaseProblemOf,
  receiptPath,
  returnedOrder,
  returnUrlOf,
  withoutReturnedOrder,
  type PurchaseItem,
} from './purchase';

const ORDER = '7d5b1c2e-3f4a-4b6c-8d9e-0a1b2c3d4e5f';

const fixedPost: PurchaseItem = {
  kind: 'post',
  postId: 'p1',
  title: 'Studio-Session',
  price: { amount: 500, currency: 'CHF' },
  flexible: false,
  suggested: null,
};
const flexibleProduct: PurchaseItem = {
  kind: 'product',
  productId: 'x1',
  name: 'Sample-Paket',
  price: { amount: 300, currency: 'CHF' },
  flexible: true,
  suggested: 800,
};
const tip: PurchaseItem = { kind: 'tip', currency: 'CHF', preset: 500, messageMaxLength: 20 };
const message: PurchaseItem = {
  kind: 'message',
  price: { amount: 500, currency: 'CHF' },
  deadlineHours: 72,
};
const attachment: PurchaseItem = {
  kind: 'attachment',
  attachmentId: 'a1',
  price: { amount: 300, currency: 'EUR' },
};
const context = { signedIn: false, locale: 'de-CH', returnUrl: 'https://mara.aera.test/' };

describe('what a fan buys', () => {
  it('takes a post’s price in the fan’s currency, or the main one', () => {
    const post = {
      id: 'p1',
      title: 'Studio-Session',
      unlock: {
        tierPrices: [],
        followers: false,
        later: null,
        early: null,
        single: {
          priceKind: 'flexible' as const,
          prices: [
            { amount: 300, currency: 'CHF', suggestedAmount: 500 },
            { amount: 350, currency: 'EUR', suggestedAmount: null },
          ],
        },
      },
    };
    expect(postPurchase(post, 'EUR', 'CHF')).toEqual({
      kind: 'post',
      postId: 'p1',
      title: 'Studio-Session',
      price: { amount: 350, currency: 'EUR' },
      flexible: true,
      suggested: null,
    });
    expect(postPurchase(post, 'USD', 'CHF')).toMatchObject({
      price: { amount: 300, currency: 'CHF' },
      suggested: 500,
    });
    expect(postPurchase({ ...post, unlock: null }, 'CHF', 'CHF')).toBeNull();
    expect(
      postPurchase({ ...post, unlock: { ...post.unlock, single: null } }, 'CHF', 'CHF'),
    ).toBeNull();
    expect(
      postPurchase(
        { ...post, unlock: { ...post.unlock, single: { priceKind: 'fixed', prices: [] } } },
        'CHF',
        'CHF',
      ),
    ).toBeNull();
  });

  it('takes a product’s price the same way', () => {
    const product = {
      id: 'x1',
      name: 'Sample-Paket',
      priceKind: 'fixed' as const,
      prices: [{ amount: 1500, currency: 'CHF', suggestedAmount: null }],
    };
    expect(productPurchase(product, 'CHF', 'CHF')).toEqual({
      kind: 'product',
      productId: 'x1',
      name: 'Sample-Paket',
      price: { amount: 1500, currency: 'CHF' },
      flexible: false,
      suggested: null,
    });
    expect(productPurchase({ ...product, prices: [] }, 'CHF', 'CHF')).toBeNull();
  });

  it('asks a signed-in fan nothing before paying a fixed price', () => {
    expect(asksDetails(fixedPost, true)).toBe(false);
    expect(asksDetails(fixedPost, false)).toBe(true);
    expect(asksDetails(flexibleProduct, true)).toBe(true);
    expect(asksDetails(tip, true)).toBe(true);
  });

  it('starts with the suggested amount, the minimum, or the chosen tip', () => {
    expect(initialForm(fixedPost).amount).toBe('');
    expect(initialForm(flexibleProduct).amount).toBe('8');
    expect(initialForm({ ...flexibleProduct, suggested: null }).amount).toBe('3');
    expect(initialForm(tip).amount).toBe('5');
    expect(initialForm({ ...tip, preset: null }).amount).toBe('');
    expect(initialForm(tip)).toMatchObject({ email: '', ageConfirmed: false, message: '' });
  });
});

describe('the amount', () => {
  it('is the fixed price, whatever was typed', () => {
    expect(amountOf(fixedPost, '')).toEqual({ ok: true, amount: 500 });
    expect(amountOf(fixedPost, '1')).toEqual({ ok: true, amount: 500 });
  });

  it('takes what the fan chose from the minimum on, in the steps of the currency', () => {
    expect(amountOf(flexibleProduct, '3')).toEqual({ ok: true, amount: 300 });
    expect(amountOf(flexibleProduct, '12.50')).toEqual({ ok: true, amount: 1250 });
    // Francs go in steps of 5 rappen.
    expect(amountOf(flexibleProduct, '3.33')).toEqual({ ok: true, amount: 335 });
    expect(amountOf(flexibleProduct, '2.95')).toEqual({ ok: false, problem: 'below_minimum' });
    expect(amountOf(flexibleProduct, ' ')).toEqual({ ok: false, problem: 'required' });
    expect(amountOf(flexibleProduct, 'zehn')).toEqual({ ok: false, problem: 'invalid' });
    expect(amountOf(flexibleProduct, '1000')).toEqual({ ok: false, problem: 'too_high' });
  });

  it('takes any tip within the limits of a price (F-58)', () => {
    expect(amountOf(tip, '1')).toEqual({ ok: true, amount: 100 });
    expect(amountOf(tip, '0.50')).toEqual({ ok: false, problem: 'too_low' });
    expect(amountOf(tip, '999')).toEqual({ ok: true, amount: 99_900 });
  });
});

describe('the details', () => {
  const guest = {
    amount: '',
    email: ' fan@example.test ',
    ageConfirmed: true,
    message: '',
    text: '',
  };

  it('sends a guest’s address and age, and no amount for a fixed price', () => {
    expect(checkForm(fixedPost, guest, context)).toEqual({
      ok: true,
      amount: 500,
      request: {
        kind: 'post',
        postId: 'p1',
        amount: null,
        currency: 'CHF',
        locale: 'de-CH',
        returnUrl: 'https://mara.aera.test/',
        email: 'fan@example.test',
        ageConfirmed: true,
      },
    });
  });

  it('sends a signed-in fan’s purchase without an address', () => {
    const typed = { ...guest, amount: '9', ageConfirmed: false };
    expect(checkForm(flexibleProduct, typed, { ...context, signedIn: true })).toEqual({
      ok: true,
      amount: 900,
      request: {
        kind: 'product',
        productId: 'x1',
        amount: 900,
        currency: 'CHF',
        locale: 'de-CH',
        returnUrl: 'https://mara.aera.test/',
        email: null,
        ageConfirmed: false,
      },
    });
  });

  it('sends a tip with its message in one line, or none', () => {
    const typed = { ...guest, amount: '5', message: '  Danke!  ' };
    expect(checkForm(tip, typed, context)).toMatchObject({
      ok: true,
      request: { kind: 'tip', amount: 500, message: 'Danke!' },
    });
    expect(checkForm(tip, { ...typed, message: '   ' }, context)).toMatchObject({
      ok: true,
      request: { message: null },
    });
  });

  it('names every problem at once', () => {
    expect(
      checkForm(
        tip,
        { amount: '0', email: '', ageConfirmed: false, message: 'Zeile 1\nZeile 2', text: '' },
        context,
      ),
    ).toEqual({
      ok: false,
      problems: { amount: 'too_low', email: 'required', age: 'required', message: 'not_one_line' },
    });
    expect(
      checkForm(tip, { ...guest, amount: '5', email: 'kein-at', message: 'x'.repeat(21) }, context),
    ).toEqual({ ok: false, problems: { email: 'invalid', message: 'too_long' } });
    expect(
      checkForm(fixedPost, { ...guest, email: `${'a'.repeat(250)}@example.test` }, context),
    ).toEqual({ ok: false, problems: { email: 'invalid' } });
  });
});

describe('a paid message and an attachment (section 24)', () => {
  const signedIn = { ...context, signedIn: true };
  const empty = initialForm(message);

  it('always asks for a message’s text, never for an address', () => {
    expect(empty).toEqual({ amount: '', email: '', ageConfirmed: false, message: '', text: '' });
    expect(asksDetails(message, true)).toBe(true);
    expect(asksDetails(message, false)).toBe(true);
    // An attachment is bought in the fan's own conversation: straight to the payment.
    expect(asksDetails(attachment, true)).toBe(false);
    expect(asksDetails(attachment, false)).toBe(false);
  });

  it('pays the price the terms name', () => {
    expect(amountOf(message, '')).toEqual({ ok: true, amount: 500 });
    expect(amountOf(attachment, '99')).toEqual({ ok: true, amount: 300 });
  });

  it('sends the text as written, without an address', () => {
    expect(checkForm(message, { ...empty, text: '  Welche Gitarre?  ' }, signedIn)).toEqual({
      ok: true,
      amount: 500,
      request: {
        kind: 'message',
        text: '  Welche Gitarre?  ',
        currency: 'CHF',
        locale: 'de-CH',
        returnUrl: 'https://mara.aera.test/',
        email: null,
        ageConfirmed: false,
      },
    });
    expect(checkForm(attachment, empty, signedIn)).toEqual({
      ok: true,
      amount: 300,
      request: {
        kind: 'attachment',
        attachmentId: 'a1',
        currency: 'EUR',
        locale: 'de-CH',
        returnUrl: 'https://mara.aera.test/',
        email: null,
        ageConfirmed: false,
      },
    });
  });

  it('holds the text to 2 to 1200 characters, and asks a guest for nothing else', () => {
    expect(checkForm(message, { ...empty, text: ' a ' }, signedIn)).toEqual({
      ok: false,
      problems: { text: 'too_short' },
    });
    expect(checkForm(message, { ...empty, text: 'a'.repeat(1201) }, signedIn)).toEqual({
      ok: false,
      problems: { text: 'too_long' },
    });
    // Signed out, the server answers 401: the inbox is for signed-in fans (F-73).
    expect(checkForm(message, { ...empty, text: 'Hallo' }, context)).toMatchObject({
      ok: true,
      request: { email: null, ageConfirmed: false },
    });
  });

  it('knows the problems of the inbox', () => {
    expect(fieldProblemOf('text_too_short')).toEqual({ text: 'too_short' });
    expect(fieldProblemOf('text_too_long')).toEqual({ text: 'too_long' });
    expect(purchaseProblemOf('message_free')).toBe('message_free');
    expect(purchaseProblemOf('inbox_closed')).toBe('inbox_closed');
  });
});

describe('the order', () => {
  it('is followed on the page’s own origin', () => {
    expect(liveOrderUrl('https://mara.aera.test/?x=1#beitrag', 'c1', ORDER)).toBe(
      `wss://mara.aera.test/v1/creators/c1/orders/${ORDER}/live`,
    );
    expect(liveOrderUrl('http://mara.aera.localhost:3000/', 'c1', ORDER)).toBe(
      `ws://mara.aera.localhost:3000/v1/creators/c1/orders/${ORDER}/live`,
    );
  });

  it('has its receipt and its files on the API', () => {
    expect(receiptPath('c1', ORDER)).toBe(`/v1/creators/c1/orders/${ORDER}/receipt`);
    expect(fileDownloadPath('c1', 'm1')).toBe('/v1/creators/c1/media/m1/files/original');
  });

  it('reads the status from a message and nothing else', () => {
    expect(orderMessage('{"type":"order","status":"paid"}')).toBe('paid');
    expect(orderMessage('{"type":"order","status":"processing"}')).toBe('processing');
    expect(orderMessage('{"type":"order","status":"refunded"}')).toBeNull();
    expect(orderMessage('{"type":"other","status":"paid"}')).toBeNull();
    expect(orderMessage('{"type":"order","status":1}')).toBeNull();
    expect(orderMessage('null')).toBeNull();
    expect(orderMessage('kaputt')).toBeNull();
    expect(orderMessage(new ArrayBuffer(2))).toBeNull();
  });

  it('comes back to the same page after TWINT (F-16)', () => {
    expect(returnUrlOf(`https://mara.aera.test/?order=${ORDER}&x=1#beitrag-p1`)).toBe(
      'https://mara.aera.test/?x=1',
    );
    expect(returnedOrder(`https://mara.aera.test/?order=${ORDER}`)).toBe(ORDER);
    expect(returnedOrder('https://mara.aera.test/?order=kaputt')).toBeNull();
    expect(returnedOrder('https://mara.aera.test/')).toBeNull();
    expect(withoutReturnedOrder(`https://mara.aera.test/?order=${ORDER}&x=1#oben`)).toBe(
      '/?x=1#oben',
    );
  });

  it('sorts the API’s problems into fields and the purchase as a whole', () => {
    expect(fieldProblemOf('amount_too_low')).toEqual({ amount: 'too_low' });
    expect(fieldProblemOf('amount_too_high')).toEqual({ amount: 'too_high' });
    expect(fieldProblemOf('amount_invalid')).toEqual({ amount: 'invalid' });
    expect(fieldProblemOf('amount_not_allowed')).toEqual({ amount: 'invalid' });
    expect(fieldProblemOf('amount_required')).toEqual({ amount: 'required' });
    expect(fieldProblemOf('email_required')).toEqual({ email: 'required' });
    expect(fieldProblemOf('age_not_confirmed')).toEqual({ age: 'required' });
    expect(fieldProblemOf('message_not_one_line')).toEqual({ message: 'not_one_line' });
    expect(fieldProblemOf('message_too_long')).toEqual({ message: 'too_long' });
    expect(fieldProblemOf('sold_out')).toBeNull();
    expect(purchaseProblemOf('sold_out')).toBe('sold_out');
    expect(purchaseProblemOf('own_page')).toBe('own_page');
    expect(purchaseProblemOf('rate_limited')).toBeNull();
  });
});
