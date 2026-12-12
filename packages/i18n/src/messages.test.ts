import { IntlMessageFormat } from 'intl-messageformat';
import { describe, expect, it } from 'vitest';
import { locales, messages, type Locale } from './index';

/** Texts, groups of texts and lists of them (read with `t.raw`, e.g. home.ticker.words). */
type Node = string | Tree | readonly Node[];
type Tree = { readonly [key: string]: Node };

function flatten(tree: Tree | readonly Node[], prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') out.set(path, value);
    else for (const [inner, text] of flatten(value, path)) out.set(inner, text);
  }
  return out;
}

/** Names of ICU arguments and rich-text tags used in a message. */
function argumentsOf(text: string, locale: string): string[] {
  const names = new Set<string>();
  const walk = (nodes: unknown[]) => {
    for (const node of nodes as {
      type: number;
      value?: string;
      children?: unknown[];
      options?: Record<string, { value: unknown[] }>;
    }[]) {
      if (node.type !== 0 && node.value !== undefined) names.add(node.value);
      if (node.children) walk(node.children);
      if (node.options) for (const option of Object.values(node.options)) walk(option.value);
    }
  };
  walk(new IntlMessageFormat(text, locale).getAst());
  return [...names].sort();
}

const flat = new Map(locales.map((locale) => [locale, flatten(messages[locale] as Tree)]));

function catalog(locale: Locale): Map<string, string> {
  const found = flat.get(locale);
  if (!found) throw new Error(`No catalog for ${locale}`);
  return found;
}

function text(locale: Locale, key: string): string {
  const found = catalog(locale).get(key);
  if (found === undefined) throw new Error(`${locale} has no text for ${key}`);
  return found;
}

const german = catalog('de-CH');

describe('message catalogs', () => {
  it('have the same keys in every language', () => {
    for (const locale of locales) {
      expect([...catalog(locale).keys()].sort()).toEqual([...german.keys()].sort());
    }
  });

  it('contain no empty texts', () => {
    for (const locale of locales) {
      for (const [key, value] of catalog(locale))
        expect(value.trim(), `${locale} ${key}`).not.toBe('');
    }
  });

  it('parse as ICU messages with the same arguments in every language', () => {
    for (const [key, value] of german) {
      const expected = argumentsOf(value, 'de-CH');
      for (const locale of locales) {
        expect(argumentsOf(text(locale, key), locale), `${locale} ${key}`).toEqual(expected);
      }
    }
  });

  it('use Swiss spelling in German', () => {
    for (const [key, value] of german) {
      expect(value, key).not.toMatch(/ß/);
      expect(value, key).not.toMatch(/[„“]/);
    }
  });

  it('format the progress label', () => {
    const format = (locale: Locale, state: string) =>
      new IntlMessageFormat(text(locale, 'onboarding.progress.segment'), locale).format({
        step: 2,
        label: 'Profil',
        state,
      });
    expect(format('de-CH', 'current')).toBe('Schritt 2: Profil, aktuell');
    expect(format('de-CH', 'done')).toBe('Schritt 2: Profil, erledigt');
    expect(format('de-CH', 'reachable')).toBe('Schritt 2: Profil');
    expect(format('de-CH', 'open')).toBe('Schritt 2: Profil, noch offen');
    expect(format('en', 'open')).toBe('Step 2: Profil, not yet reached');
  });
});
