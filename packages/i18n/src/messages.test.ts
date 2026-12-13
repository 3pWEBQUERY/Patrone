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

/**
 * The catalog checks below parse thousands of texts. They collect what they find and compare it
 * once, because one `expect` per text made the run several times slower on a busy CI runner.
 * The time limit grows with the catalogs, so the ICU check states its own.
 */
const CATALOG_CHECK_TIMEOUT_MS = 30_000;

describe('message catalogs', () => {
  it('have the same keys in every language', () => {
    for (const locale of locales) {
      expect([...catalog(locale).keys()].sort()).toEqual([...german.keys()].sort());
    }
  });

  it('contain no empty texts', () => {
    const empty: string[] = [];
    for (const locale of locales) {
      for (const [key, value] of catalog(locale))
        if (value.trim() === '') empty.push(`${locale} ${key}`);
    }
    expect(empty).toEqual([]);
  });

  it(
    'parse as ICU messages with the same arguments in every language',
    () => {
      const parsed = (locale: Locale) => {
        const out = new Map<string, string[]>();
        for (const [key, value] of catalog(locale)) {
          try {
            out.set(key, argumentsOf(value, locale));
          } catch (error) {
            throw new Error(`${locale} ${key} is no ICU message`, { cause: error });
          }
        }
        return out;
      };
      const expected = parsed('de-CH');
      const differing: string[] = [];
      for (const locale of locales) {
        const actual = locale === 'de-CH' ? expected : parsed(locale);
        for (const [key, names] of expected) {
          const found = actual.get(key) ?? [];
          if (found.join(',') !== names.join(','))
            differing.push(
              `${locale} ${key}: [${found.join(', ')}] instead of [${names.join(', ')}]`,
            );
        }
      }
      expect(differing).toEqual([]);
    },
    CATALOG_CHECK_TIMEOUT_MS,
  );

  it('use Swiss spelling in German', () => {
    const offenders = [...german].filter(([, value]) => /ß|[„“]/.test(value)).map(([key]) => key);
    expect(offenders).toEqual([]);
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
