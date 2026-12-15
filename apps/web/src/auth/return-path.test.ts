import { describe, expect, it } from 'vitest';
import { returnTarget, securityPathFrom } from './return-path';

describe('the way back after the second factor (F-77)', () => {
  it('names where the link came from', () => {
    expect(securityPathFrom('/mein-bereich')).toBe('/konto/sicherheit?zurueck=%2Fmein-bereich');
    expect(securityPathFrom('/studio/einstellungen')).toBe(
      '/konto/sicherheit?zurueck=%2Fstudio%2Feinstellungen',
    );
  });

  it('leads back to «Mein Bereich» and the studio', () => {
    expect(returnTarget('/mein-bereich')).toEqual({ href: '/mein-bereich', kind: 'myArea' });
    expect(returnTarget('/studio')).toEqual({ href: '/studio', kind: 'studio' });
    expect(returnTarget('/studio/einnahmen')).toEqual({
      href: '/studio/einnahmen',
      kind: 'studio',
    });
  });

  it('never leads anywhere else', () => {
    for (const value of [
      undefined,
      ['/mein-bereich'],
      '',
      '/',
      '/konto',
      '/studio/unbekannt',
      '/studio/einnahmen/mehr',
      '/studio/',
      '//evil.example/studio',
      'https://evil.example/mein-bereich',
      '/mein-bereich?x=1',
      '/studio/einnahmen#x',
      '/studio\\evil',
      '/mein-bereich/../admin',
    ]) {
      expect(returnTarget(value), String(value)).toBeNull();
    }
  });
});
