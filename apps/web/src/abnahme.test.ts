import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PAGES } from '../e2e/abnahme/seiten';

/**
 * Criterion 16 (section 28): every page of the web app is listed in
 * e2e/abnahme/seiten.ts, and every test named there exists and runs an axe
 * check (expectNoBlockingFindings), itself or through a helper of its file.
 */

const APP = join(dirname(fileURLToPath(import.meta.url)), 'app');
const E2E = join(dirname(fileURLToPath(import.meta.url)), '..', 'e2e');
const AXE = 'expectNoBlockingFindings';

/** The page files under src/app: every page.tsx and the page for unknown addresses. */
function pageFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return pageFiles(path);
    return entry.name === 'page.tsx' || entry.name === 'not-found.tsx'
      ? [relative(APP, path).split(sep).join('/')]
      : [];
  });
}

/** Functions of a spec file, at its top level, that run an axe check. */
function axeHelpers(source: string): string[] {
  const helpers: string[] = [];
  for (const match of source.matchAll(
    /^(?:export\s+)?(?:async\s+)?function\s+(\w+)[\s\S]*?^\}/gm,
  )) {
    if (match[0].includes(`${AXE}(`)) helpers.push(match[1] ?? '');
  }
  return helpers;
}

/**
 * The body of the test with this title: up to the next test with a title (not
 * test.skip(…) or test.slow() inside it) or the end of its block.
 */
function testBody(source: string, title: string): string | null {
  const quoted = ["'", '"', '`'].map((quote) => `${quote}${title}${quote}`);
  const at = quoted.map((text) => source.indexOf(text)).find((index) => index >= 0);
  if (at === undefined) return null;
  const opening = source.lastIndexOf('test(', at);
  if (opening < 0 || source.slice(opening + 'test('.length, at).trim() !== '') return null;
  const rest = source.slice(at);
  const ends = [
    rest.search(/\n\s*test(?:\.(?:only|fixme|fail))?\(\s*['"`]/),
    // A test's describe block, or a test at the top level, closes at column 0.
    rest.search(/\n\}\);?/),
  ].filter((index) => index >= 0);
  return ends.length === 0 ? rest : rest.slice(0, Math.min(...ends));
}

/** Whether the test runs an axe check: null when there is no such test. */
function checksWithAxe(spec: string, title: string): boolean | null {
  const path = join(E2E, spec);
  if (!existsSync(path)) return null;
  const source = readFileSync(path, 'utf8');
  const body = testBody(source, title);
  if (body === null) return null;
  return [AXE, ...axeHelpers(source)].some((name) => new RegExp(`\\b${name}\\(`).test(body));
}

describe('criterion 16: every page and its states are checked with axe', () => {
  it('lists every page of the app, once, and no page that is gone', () => {
    const files = pageFiles(APP).sort();
    const listed = PAGES.map((entry) => entry.page);
    expect(new Set(listed).size).toBe(listed.length);
    expect([...listed].sort()).toEqual(files);
  });

  it('names for each page a state or, for a page that only sends on, the test that follows it', () => {
    for (const entry of PAGES) {
      if (entry.sendsOn === undefined) {
        expect(entry.states.length, entry.page).toBeGreaterThan(0);
      } else {
        expect(entry.states, entry.page).toEqual([]);
        expect(checksWithAxe(entry.sendsOn.spec, entry.sendsOn.test), entry.page).not.toBeNull();
        const source = readFileSync(join(APP, entry.page), 'utf8');
        expect(source, entry.page).not.toMatch(/return\s*\(?\s*</);
      }
    }
  });

  it('names only tests that exist and check their page with axe', () => {
    const missing: string[] = [];
    for (const entry of PAGES) {
      for (const state of entry.states) {
        const result = checksWithAxe(state.spec, state.test);
        if (result !== true) {
          missing.push(
            `${entry.page} (${state.state}): ${state.spec} › ${state.test} ${
              result === null ? 'does not exist' : 'runs no axe check'
            }`,
          );
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('would notice a test without axe, a helper with it and a title that does not exist', () => {
    expect(checksWithAxe('gallery.spec.ts', 'serves the self-hosted fonts')).toBe(false);
    expect(
      checksWithAxe('gallery.spec.ts', 'has no serious or critical accessibility findings'),
    ).toBe(true);
    // auszahlungskontrolle.spec.ts checks the admin area through a helper of its own.
    expect(
      checksWithAxe(
        'auszahlungskontrolle.spec.ts',
        'the moderation looks at a page before its first payout and releases it (A-1)',
      ),
    ).toBe(true);
    expect(checksWithAxe('gallery.spec.ts', 'a test nobody wrote')).toBeNull();
    expect(checksWithAxe('gibt-es-nicht.spec.ts', 'anything')).toBeNull();
  });
});
