import { describe, expect, it } from 'vitest';
import {
  arrivalChannel,
  channelCookieValue,
  channelName,
  channelOfCookie,
  DIRECT,
  isSearchHost,
  isShortLinkCode,
  namedChannel,
  SEARCH,
  SHORT_LINK_CODE_LENGTH,
  shortLinkCode,
} from './channel';

const page = { pageHost: 'mara.aera.test' };

describe('channels (F-48)', () => {
  it('keeps names tidy and writes the known channels their way', () => {
    expect(channelName('  instagram ')).toBe('Instagram');
    expect(channelName('YOUTUBE')).toBe('YouTube');
    expect(channelName('Newsletter   Dezember')).toBe('Newsletter Dezember');
    expect(channelName('   ')).toBeNull();
    expect(channelName('a\u0000b')).toBeNull();
    expect(channelName('x'.repeat(40))).toHaveLength(40);
    expect(channelName('x'.repeat(41))).toBeNull();
    expect(() => namedChannel('')).toThrow(RangeError);
  });

  it('knows search engines by their host', () => {
    for (const host of [
      'www.google.ch',
      'google.com',
      'www.bing.com',
      'duckduckgo.com',
      'search.brave.com',
      'www.search.ch',
      'www.ecosia.org',
    ]) {
      expect(isSearchHost(host)).toBe(true);
    }
    for (const host of ['www.instagram.com', 'example.org', 'googleusercontent.example']) {
      expect(isSearchHost(host)).toBe(false);
    }
  });

  it('takes utm_source first, then where the browser came from', () => {
    expect(
      arrivalChannel({ ...page, source: 'twitch', referrer: 'https://www.google.ch/' }),
    ).toEqual({
      kind: 'named',
      name: 'Twitch',
    });
    expect(arrivalChannel({ ...page, source: '  ', referrer: 'https://www.google.ch/' })).toEqual(
      SEARCH,
    );
    expect(
      arrivalChannel({ ...page, source: null, referrer: 'https://www.instagram.com/' }),
    ).toEqual(DIRECT);
    expect(arrivalChannel({ ...page, source: null, referrer: '' })).toEqual(DIRECT);
    expect(arrivalChannel({ ...page, source: null, referrer: null })).toEqual(DIRECT);
    expect(arrivalChannel({ ...page, source: null, referrer: 'not a url' })).toEqual(DIRECT);
    // Another page on Aera is an arrival; a step on the same page is not.
    expect(arrivalChannel({ ...page, source: null, referrer: 'https://lea.aera.test/' })).toEqual(
      DIRECT,
    );
    expect(
      arrivalChannel({ ...page, source: null, referrer: 'https://MARA.aera.test/x' }),
    ).toBeNull();
  });

  it('keeps a channel in a cookie and reads back only what it wrote', () => {
    for (const channel of [DIRECT, SEARCH, namedChannel('Rätsel & Co; =1')]) {
      expect(channelOfCookie(channelCookieValue(channel))).toEqual(channel);
    }
    expect(channelOfCookie(undefined)).toBeNull();
    expect(channelOfCookie('other')).toBeNull();
    expect(channelOfCookie('named:%E0')).toBeNull();
    expect(channelOfCookie('named:')).toBeNull();
    expect(channelOfCookie('named:%20Instagram')).toBeNull();
    expect(channelOfCookie(`named:${'x'.repeat(41)}`)).toBeNull();
  });

  it('makes short link codes of the alphabet, every letter as likely', () => {
    let calls = 0;
    const code = shortLinkCode((count) => {
      calls += 1;
      // The first round is all above the limit and skipped.
      return new Uint8Array(count).fill(calls === 1 ? 255 : 0);
    });
    expect(code).toBe('aaaaaaa');
    expect(calls).toBe(2);
    const random = shortLinkCode((count) => crypto.getRandomValues(new Uint8Array(count)));
    expect(random).toHaveLength(SHORT_LINK_CODE_LENGTH);
    expect(isShortLinkCode(random)).toBe(true);
    expect(isShortLinkCode('aaaaaa1')).toBe(false);
    expect(isShortLinkCode('aaaaaa')).toBe(false);
    expect(isShortLinkCode('AAAAAAA')).toBe(false);
  });
});
