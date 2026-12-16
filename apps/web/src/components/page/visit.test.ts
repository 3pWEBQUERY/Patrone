import { describe, expect, it } from 'vitest';
import { arrivalOf, reportsArrival, shortLinkTarget, visitPath, withoutShortLink } from './visit';

const platform = { domain: 'aera.test', webOrigin: 'http://aera.test:3000' };

describe('short links and arrivals (F-48)', () => {
  it('sends a short link on to the page, with the code only when it is one', () => {
    expect(shortLinkTarget('mira', 'abc2345', platform)).toBe(
      'http://mira.aera.test:3000/?k=abc2345',
    );
    expect(shortLinkTarget('mira', null, platform)).toBe('http://mira.aera.test:3000/');
  });

  it('reads the short link, utm_source and the referrer, leaving out what does not fit', () => {
    expect(
      arrivalOf('https://mira.aera.ch/?k=abc2345&utm_source=newsletter', 'https://www.google.com/'),
    ).toEqual({ link: 'abc2345', source: 'newsletter', referrer: 'https://www.google.com/' });
    expect(arrivalOf('https://mira.aera.ch/?k=ABC%3Bx', '')).toEqual({
      link: null,
      source: null,
      referrer: null,
    });
    expect(arrivalOf(`https://mira.aera.ch/?utm_source=${'x'.repeat(201)}`, '').source).toBeNull();
  });

  it('reports a short link for anybody and the rest only for a signed-in visitor', () => {
    const plain = { link: null, source: 'ig', referrer: null };
    expect(reportsArrival(plain, false)).toBe(false);
    expect(reportsArrival(plain, true)).toBe(true);
    expect(reportsArrival({ ...plain, link: 'abc2345' }, false)).toBe(true);
  });

  it('takes the code out of the address and keeps the rest', () => {
    expect(withoutShortLink('https://mira.aera.ch/?k=abc2345&utm_source=ig#beitraege')).toBe(
      '/?utm_source=ig#beitraege',
    );
    expect(withoutShortLink('https://mira.aera.ch/?k=abc2345')).toBe('/');
    expect(withoutShortLink('https://mira.aera.ch/')).toBeNull();
  });

  it('reports to the page address', () => {
    expect(visitPath('mira')).toBe('/v1/pages/mira/visit');
  });
});
