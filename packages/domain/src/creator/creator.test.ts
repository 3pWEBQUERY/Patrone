import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { toDecimalString } from '../money/money';
import {
  addressAlternatives,
  addressFromName,
  addressProblem,
  isReservedAddress,
  toAddress,
} from './address';
import {
  ageOn,
  formatCalendarDate,
  isMinor,
  isOldEnough,
  parseBirthDate,
  parseCalendarDate,
  todayIn,
} from './age';
import { areasOn, isArea, isAreaOn, isAreaOpen, isCreatorType, presetSources } from './areas';
import { normalizeColor, PAGE_COLORS, presetColor, readableOn } from './look';
import {
  checkTierPrice,
  isTipSetId,
  netOfPlatformFee,
  parseTierPrice,
  stepTierPrice,
  tipAmountsIn,
  tipSet,
  tipSetAmounts,
  tipSetOf,
} from './offer';
import {
  canOpenStep,
  initialsOf,
  isOnboardingStep,
  laterStep,
  onboardingFlow,
  pageNameProblem,
  resumeStep,
  stepAfter,
} from './onboarding';

describe('address', () => {
  it('turns names into addresses as the template does', () => {
    expect(toAddress('Mira Vale')).toBe('mira-vale');
    expect(toAddress('Zimmerlautstärke')).toBe('zimmerlautstaerke');
    expect(toAddress('Grüße aus Zürich')).toBe('gruesse-aus-zuerich');
    expect(toAddress('Crème Brûlée')).toBe('creme-brulee');
    expect(toAddress('  --Café!!  ')).toBe('cafe-');
    expect(toAddress('a'.repeat(40))).toHaveLength(30);
    expect(addressFromName('Atelier Kobalt!')).toBe('atelier-kobalt');
  });

  it('only ever produces what the rules accept or still has to be typed on', () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        const address = addressFromName(text);
        const problem = addressProblem(address);
        expect(problem === null || problem === 'missing' || problem === 'too_short').toBe(true);
      }),
    );
  });

  it('checks the form', () => {
    expect(addressProblem('')).toBe('missing');
    expect(addressProblem('ab')).toBe('too_short');
    expect(addressProblem('abc')).toBeNull();
    expect(addressProblem('a'.repeat(30))).toBeNull();
    expect(addressProblem('a'.repeat(31))).toBe('invalid');
    expect(addressProblem('mira-')).toBe('trailing_hyphen');
    expect(addressProblem('-mira')).toBe('invalid');
    expect(addressProblem('mi--ra')).toBe('invalid');
    expect(addressProblem('Mira')).toBe('invalid');
    expect(addressProblem('mira_vale')).toBe('invalid');
    expect(addressProblem('mira-vale-2')).toBeNull();
  });

  it('keeps names back', () => {
    for (const name of [
      'aera',
      'www',
      'admin',
      'studio',
      'api',
      'app',
      'hilfe',
      'support',
      'login',
      'blog',
    ]) {
      expect(isReservedAddress(name)).toBe(true);
    }
    expect(isReservedAddress('mira-vale')).toBe(false);
  });

  it('offers the template alternatives, within the rules', () => {
    expect(addressAlternatives('mira')).toEqual(['mira-studio', 'mira-live', 'mira-original']);
    const long = 'a'.repeat(26);
    expect(addressAlternatives(long)).toEqual([`${long}-stu`, `${long}-liv`, `${long}-ori`]);
    expect(addressAlternatives('a'.repeat(29))).toEqual([]);
  });
});

describe('age', () => {
  const today = { year: 2026, month: 12, day: 11 };

  it('reads the three fields', () => {
    expect(parseBirthDate('7', '3', '2008', today)).toEqual({
      ok: true,
      date: { year: 2008, month: 3, day: 7 },
    });
    expect(parseBirthDate('', '3', '2008', today)).toEqual({ ok: false, problem: 'missing' });
    expect(parseBirthDate('7', '3', '08', today)).toEqual({ ok: false, problem: 'invalid' });
    expect(parseBirthDate('31', '4', '2008', today)).toEqual({ ok: false, problem: 'invalid' });
    expect(parseBirthDate('29', '2', '2009', today)).toEqual({ ok: false, problem: 'invalid' });
    expect(parseBirthDate('29', '2', '2008', today).ok).toBe(true);
    expect(parseBirthDate('12', '12', '2026', today)).toEqual({ ok: false, problem: 'invalid' });
    expect(parseBirthDate('11', '12', '2026', today).ok).toBe(true);
    expect(parseBirthDate('1', '1', '1899', today)).toEqual({ ok: false, problem: 'invalid' });
    expect(parseBirthDate('1', '13', '2000', today)).toEqual({ ok: false, problem: 'invalid' });
    expect(parseBirthDate('1x', '1', '2000', today)).toEqual({ ok: false, problem: 'invalid' });
  });

  it('counts 16 and 18 from the birthday on', () => {
    const born = { year: 2010, month: 12, day: 11 };
    expect(ageOn(born, { year: 2026, month: 12, day: 10 })).toBe(15);
    expect(isOldEnough(born, { year: 2026, month: 12, day: 10 })).toBe(false);
    expect(isOldEnough(born, today)).toBe(true);
    const eighteen = { year: 2008, month: 12, day: 11 };
    expect(isMinor(eighteen, { year: 2026, month: 12, day: 10 })).toBe(true);
    expect(isMinor(eighteen, today)).toBe(false);
    expect(isMinor(eighteen, { year: 2026, month: 11, day: 30 })).toBe(true);
  });

  it('gives someone born on 29 February their birthday on 1 March', () => {
    const leap = { year: 2008, month: 2, day: 29 };
    expect(isOldEnough(leap, { year: 2024, month: 2, day: 28 })).toBe(false);
    expect(isOldEnough(leap, { year: 2024, month: 2, day: 29 })).toBe(true);
    expect(isMinor(leap, { year: 2026, month: 2, day: 28 })).toBe(true);
    expect(isMinor(leap, { year: 2026, month: 3, day: 1 })).toBe(false);
  });

  it('takes the day of a time zone', () => {
    const lateEvening = new Date('2026-12-10T23:30:00Z');
    expect(todayIn('Europe/Zurich', lateEvening)).toEqual({ year: 2026, month: 12, day: 11 });
    expect(todayIn('UTC', lateEvening)).toEqual({ year: 2026, month: 12, day: 10 });
  });

  it('writes and reads dates as stored', () => {
    expect(formatCalendarDate({ year: 2008, month: 3, day: 7 })).toBe('2008-03-07');
    expect(parseCalendarDate('2008-03-07')).toEqual({ year: 2008, month: 3, day: 7 });
    expect(() => parseCalendarDate('2008-02-30')).toThrow(RangeError);
    expect(() => parseCalendarDate('7.3.2008')).toThrow(RangeError);
  });
});

describe('areas', () => {
  it('switches on what the PRD table says for each type', () => {
    const on = (types: Parameters<typeof areasOn>[0]) => areasOn(types, {}, { minor: false });
    expect(on(['streamer'])).toEqual(['posts', 'membership', 'tips', 'stream']);
    expect(on(['video'])).toEqual(['posts', 'membership']);
    expect(on(['music'])).toEqual(['posts', 'tips', 'shop']);
    expect(on(['art'])).toEqual(['posts', 'membership', 'shop']);
    expect(on(['text'])).toEqual(['posts', 'membership']);
    expect(on(['knowledge'])).toEqual(['posts', 'membership', 'inbox']);
    expect(on(['community'])).toEqual(['membership', 'forum']);
    expect(on(['other'])).toEqual(['posts']);
    expect(on([])).toEqual([]);
  });

  it('follows the creator over the suggestion', () => {
    expect(isAreaOn('posts', ['music'], { posts: false }, { minor: false })).toBe(false);
    expect(isAreaOn('inbox', ['music'], { inbox: true }, { minor: false })).toBe(true);
  });

  it('never opens later areas or, under 18, the inbox', () => {
    // The forum came with section 31, part 6 (F-94).
    expect(isAreaOn('forum', ['community'], {}, { minor: false })).toBe(true);
    expect(isAreaOn('forum', ['community'], { forum: false }, { minor: true })).toBe(false);
    expect(isAreaOn('courses', [], { courses: true }, { minor: false })).toBe(false);
    expect(isAreaOn('inbox', ['knowledge'], { inbox: true }, { minor: true })).toBe(false);
    expect(isAreaOpen('inbox', { minor: false })).toBe(true);
    expect(isAreaOpen('inbox', { minor: true })).toBe(false);
  });

  it('names the types behind a suggestion', () => {
    expect(presetSources('posts', ['music', 'streamer'])).toEqual(['streamer', 'music']);
    expect(presetSources('shop', ['streamer'])).toEqual([]);
    expect(isCreatorType('music')).toBe(true);
    expect(isCreatorType('dj')).toBe(false);
    expect(isArea('shop')).toBe(true);
    expect(isArea('store')).toBe(false);
  });
});

describe('first offer', () => {
  const amount = (text: string) => {
    const result = parseTierPrice(text);
    return result.ok ? toDecimalString(result.price) : result.problem;
  };

  it('reads prices and rounds to 0.05 as the template does', () => {
    expect(amount('5')).toBe('5.00');
    expect(amount('7.50')).toBe('7.50');
    expect(amount('7,5')).toBe('7.50');
    expect(amount('7.53')).toBe('7.55');
    expect(amount('7.52')).toBe('7.50');
    expect(amount('7.525')).toBe('7.55');
    expect(amount(' 12 ')).toBe('12.00');
    expect(amount('5.')).toBe('5.00');
  });

  it('keeps prices between 1 and 999', () => {
    expect(amount('1')).toBe('1.00');
    expect(amount('0.98')).toBe('1.00');
    expect(amount('0.97')).toBe('too_low');
    expect(amount('0.95')).toBe('too_low');
    expect(amount('999')).toBe('999.00');
    expect(amount('999.02')).toBe('999.00');
    expect(amount('999.03')).toBe('too_high');
    expect(amount('')).toBe('invalid');
    expect(amount('fünf')).toBe('invalid');
    expect(amount('-5')).toBe('invalid');
    expect(amount('5.5.5')).toBe('invalid');
  });

  it('checks stored amounts', () => {
    expect(checkTierPrice(500).ok).toBe(true);
    expect(checkTierPrice(503)).toEqual({ ok: false, problem: 'invalid' });
    expect(checkTierPrice(5.5)).toEqual({ ok: false, problem: 'invalid' });
    expect(checkTierPrice(95)).toEqual({ ok: false, problem: 'too_low' });
    expect(checkTierPrice(100_000)).toEqual({ ok: false, problem: 'too_high' });
  });

  it('steps by one franc within the limits', () => {
    expect(stepTierPrice(500, 1)).toBe(600);
    expect(stepTierPrice(755, -1)).toBe(655);
    expect(stepTierPrice(null, 1)).toBe(600);
    expect(stepTierPrice(100, -1)).toBe(100);
    expect(stepTierPrice(99_900, 1)).toBe(99_900);
  });

  it('subtracts the platform fee to the Rappen', () => {
    const price = parseTierPrice('5');
    if (!price.ok) throw new Error('price');
    expect(toDecimalString(netOfPlatformFee(price.price, 500))).toBe('4.75');
    const odd = parseTierPrice('7.55');
    if (!odd.ok) throw new Error('price');
    // 5 % of 7.55 is 0.3775, rounded to 0.38.
    expect(toDecimalString(netOfPlatformFee(odd.price, 500))).toBe('7.17');
  });

  it('knows the three tip sets', () => {
    expect(isTipSetId('3-5-10')).toBe(true);
    expect(isTipSetId('1-2-3')).toBe(false);
    expect(tipSet('5-10-20').amounts).toEqual([500, 1000, 2000]);
  });

  it('names the same whole amounts of a tip set in every currency', () => {
    expect(tipSetAmounts('3-5-10', 'CHF')).toEqual([300, 500, 1000]);
    expect(tipSetAmounts('10-25-50', 'EUR')).toEqual([1000, 2500, 5000]);
    expect(tipSetAmounts('5-10-20', 'JPY')).toEqual([5, 10, 20]);
    expect(tipSetOf([500, 1000, 2000], 'USD')).toBe('5-10-20');
    expect(tipSetOf([3, 5, 10], 'JPY')).toBe('3-5-10');
    expect(tipSetOf([300, 500, 1000], 'JPY')).toBeNull();
    expect(tipSetOf([300, 500], 'CHF')).toBeNull();
  });

  it("keeps the numbers of a page's tips in another currency (F-40)", () => {
    expect(tipAmountsIn([300, 500, 1000], 'CHF', 'EUR')).toEqual([300, 500, 1000]);
    expect(tipAmountsIn([500, 1000, 2000], 'EUR', 'USD')).toEqual([500, 1000, 2000]);
    expect(tipAmountsIn([300, 500, 1000], 'CHF', 'JPY')).toEqual([3, 5, 10]);
    expect(tipAmountsIn([3, 5, 10], 'JPY', 'CHF')).toEqual([300, 500, 1000]);
  });
});

describe('look', () => {
  it('stores colours as lower-case hex', () => {
    expect(normalizeColor('#FFB38C')).toBe('#ffb38c');
    expect(normalizeColor('ffb38c')).toBeNull();
    expect(normalizeColor('#fff')).toBeNull();
    expect(presetColor('#2C46B8')?.id).toBe('cobalt');
    expect(presetColor('#123456')).toBeUndefined();
  });

  it('picks ink or white as the template does', () => {
    expect(readableOn('#ffb38c')).toBe('#242333');
    expect(readableOn('#2c46b8')).toBe('#ffffff');
    expect(readableOn('#242333')).toBe('#ffffff');
    expect(readableOn('#ffffff')).toBe('#242333');
    expect(PAGE_COLORS).toHaveLength(6);
  });
});

describe('onboarding flow', () => {
  it('puts the consent after step 1 only under 18', () => {
    expect(onboardingFlow({ minor: false })).toEqual([
      'name',
      'types',
      'areas',
      'look',
      'offer',
      'done',
    ]);
    expect(onboardingFlow({ minor: true })).toEqual([
      'name',
      'consent',
      'types',
      'areas',
      'look',
      'offer',
      'done',
    ]);
    expect(stepAfter('name', { minor: true })).toBe('consent');
    expect(stepAfter('name', { minor: false })).toBe('types');
    expect(stepAfter('consent', { minor: false })).toBe('types');
    expect(stepAfter('done', { minor: false })).toBe('done');
  });

  it('opens only steps already reached', () => {
    expect(canOpenStep('types', 'areas', { minor: false })).toBe(true);
    expect(canOpenStep('look', 'areas', { minor: false })).toBe(false);
    expect(canOpenStep('consent', 'types', { minor: false })).toBe(false);
    expect(canOpenStep('types', 'consent', { minor: false })).toBe(true);
    expect(canOpenStep('types', 'consent', { minor: true })).toBe(false);
    expect(resumeStep('consent', { minor: false })).toBe('types');
    expect(resumeStep('look', { minor: true })).toBe('look');
    expect(laterStep('look', 'types')).toBe('look');
    expect(laterStep('name', 'done')).toBe('done');
    expect(isOnboardingStep('fertig')).toBe(false);
  });

  it('checks the page name', () => {
    expect(pageNameProblem(' ')).toBe('missing');
    expect(pageNameProblem('M')).toBe('too_short');
    expect(pageNameProblem('Mi')).toBeNull();
    expect(pageNameProblem('x'.repeat(61))).toBe('too_long');
    expect(initialsOf('mira vale studio', 'de-CH')).toBe('MV');
    expect(initialsOf('ÉLA', 'de-CH')).toBe('É');
    expect(initialsOf('  ', 'de-CH')).toBe('');
  });
});
