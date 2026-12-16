import { describe, expect, it } from 'vitest';
import { isLikelyBot, purchaseRatePermille } from './views';

describe('views of posts (F-72)', () => {
  it('leaves out programs that announce themselves, and requests without a user agent', () => {
    for (const agent of [
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'Mozilla/5.0 (compatible; bingbot/2.0)',
      'facebookexternalhit/1.1',
      'WhatsApp/2.23.20.0',
      'Slackbot-LinkExpanding 1.0',
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/120.0',
      'curl/8.4.0',
      'python-requests/2.31',
      'UptimeRobot/2.0',
      '',
      '   ',
      undefined,
    ]) {
      expect(isLikelyBot(agent), String(agent)).toBe(true);
    }
  });

  it('counts browsers of people', () => {
    for (const agent of [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.1; rv:121.0) Gecko/20100101 Firefox/121.0',
    ]) {
      expect(isLikelyBot(agent)).toBe(false);
    }
  });

  it('gives the purchase rate in per mille, rounded, at most 1000', () => {
    expect(purchaseRatePermille(0, 0)).toBeNull();
    expect(purchaseRatePermille(3, 0)).toBeNull();
    expect(purchaseRatePermille(0, 40)).toBe(0);
    expect(purchaseRatePermille(1, 40)).toBe(25);
    expect(purchaseRatePermille(1, 3)).toBe(333);
    expect(purchaseRatePermille(2, 3)).toBe(667);
    expect(purchaseRatePermille(5, 5)).toBe(1000);
    expect(purchaseRatePermille(7, 5)).toBe(1000);
    expect(() => purchaseRatePermille(-1, 5)).toThrow(RangeError);
    expect(() => purchaseRatePermille(1, 2.5)).toThrow(RangeError);
  });
});
