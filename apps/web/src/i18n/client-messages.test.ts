import { locales, messages } from '@aera/i18n';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PAGE_HOST_NAMESPACES, pickMessages } from './client-messages';

/**
 * Section 28, part 4: a creator's page hands the browser only the message
 * namespaces of PAGE_HOST_NAMESPACES. A client component that reads another
 * one would show «namespace.key» instead of its text, so this test reads
 * every module the page host's routes reach and collects what the client
 * components among them pass to useTranslations.
 */

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(SRC, 'app');

type Read = (path: string) => string | null;

interface Usage {
  /** Namespace → client modules that read it. */
  namespaces: Map<string, Set<string>>;
  /** Client modules with a call whose namespace cannot be read from the source. */
  unreadable: Set<string>;
}

const CLIENT_DIRECTIVE = /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*['"]use client['"]/;
const SPECIFIERS =
  /\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s*['"]([^'"]+)['"]/gm;
const LITERAL_CALL = /\buseTranslations\(\s*(['"])([\w.-]+)\1\s*\)/g;
const ANY_CALL = /\buse(?:Translations|Messages)\s*\(/g;
const EXTENSIONS = ['', '.tsx', '.ts', '/index.tsx', '/index.ts'];

const readFile: Read = (path) => {
  try {
    return statSync(path).isFile() ? readFileSync(path, 'utf8') : null;
  } catch {
    return null;
  }
};

/** The file a relative import names; packages are left out (none of them reads messages). */
function resolveImport(from: string, specifier: string, read: Read): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = resolve(dirname(from), specifier);
  for (const extension of EXTENSIONS) {
    if (read(base + extension) !== null) return base + extension;
  }
  return null;
}

/**
 * What the client modules reachable from these entries read: a module is a
 * client module when it says 'use client' or a client module imports it.
 */
function clientUsage(entries: readonly string[], read: Read = readFile): Usage {
  const usage: Usage = { namespaces: new Map(), unreadable: new Set() };
  const seen = new Set<string>();
  const walk = (file: string, inClient: boolean) => {
    const key = `${file}\0${inClient}`;
    if (seen.has(key)) return;
    seen.add(key);
    const source = read(file);
    if (source === null) throw new Error(`cannot read ${file}`);
    const client = inClient || CLIENT_DIRECTIVE.test(source);
    if (client) {
      const name = relative(SRC, file).split(sep).join('/');
      const literal = [...source.matchAll(LITERAL_CALL)];
      for (const match of literal) {
        const namespace = (match[2] ?? '').split('.')[0] ?? '';
        const readers = usage.namespaces.get(namespace) ?? new Set<string>();
        readers.add(name);
        usage.namespaces.set(namespace, readers);
      }
      if ([...source.matchAll(ANY_CALL)].length > literal.length) usage.unreadable.add(name);
    }
    for (const match of source.matchAll(SPECIFIERS)) {
      const target = resolveImport(file, match[1] ?? match[2] ?? match[3] ?? '', read);
      if (target !== null) walk(target, client);
    }
  };
  for (const entry of entries) walk(entry, false);
  return usage;
}

/** Every .tsx file below a folder, tests left out. */
function tsxFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return tsxFiles(path);
    return entry.name.endsWith('.tsx') && !entry.name.includes('.test.') ? [path] : [];
  });
}

/**
 * What the page host renders: the root layout, the error and 404 pages, and
 * the routes under app/seite, where src/proxy.ts sends every path of the host.
 * The platform's home page (app/page.tsx) is never served there.
 */
const PAGE_HOST_ENTRIES = [
  join(APP, 'layout.tsx'),
  join(APP, 'error.tsx'),
  join(APP, 'not-found.tsx'),
  ...tsxFiles(join(APP, 'seite')),
];

describe('messages on a creator page (section 28, part 4)', () => {
  const usage = clientUsage(PAGE_HOST_ENTRIES);
  const read = [...usage.namespaces.keys()].sort();
  const listed: string[] = [...PAGE_HOST_NAMESPACES];

  it('reaches the routes of the page host', () => {
    const entries = PAGE_HOST_ENTRIES.map((path) => relative(APP, path).split(sep).join('/'));
    expect(entries).toContain('seite/[adresse]/page.tsx');
    expect(entries).toContain('seite/[adresse]/links/page.tsx');
    // The fan view and its dialogs are among the client modules.
    expect(usage.namespaces.get('page')).toContain('components/page/FanPage.tsx');
    expect(usage.namespaces.get('checkout')).toContain('components/page/Purchasing.tsx');
    expect(usage.namespaces.get('errorPage')).toContain('components/system/ErrorView.tsx');
  });

  it('hands the browser every namespace its client components read', () => {
    expect(read.filter((namespace) => !listed.includes(namespace))).toEqual([]);
  });

  it('hands the browser no namespace that nothing there reads', () => {
    expect(listed.filter((namespace) => !read.includes(namespace))).toEqual([]);
  });

  it('can tell the namespace of every call', () => {
    expect([...usage.unreadable]).toEqual([]);
  });

  it('picks those namespaces from both catalogues', () => {
    for (const locale of locales) {
      const picked = pickMessages(messages[locale], PAGE_HOST_NAMESPACES);
      expect(Object.keys(picked).sort()).toEqual([...listed].sort());
      for (const namespace of PAGE_HOST_NAMESPACES) {
        expect(picked[namespace]).toBe(messages[locale][namespace]);
      }
    }
  });

  it('would notice a break', () => {
    const files: Record<string, string> = {
      '/v/page.tsx': [
        "import { Shell } from './Shell';",
        "import { useTranslations } from 'next-intl';",
        // A server component may read anything: its texts stay on the server.
        "export default function Page() { const t = useTranslations('admin'); return null; }",
      ].join('\n'),
      '/v/Shell.tsx': [
        "'use client';",
        "import { Inner } from './inner';",
        "const Later = () => import('./Later');",
        "export function Shell() { const t = useTranslations('studio.members'); return null; }",
      ].join('\n'),
      // No directive, but imported by a client module: it runs in the browser too.
      '/v/inner.ts': "export function Inner() { const t = useTranslations('email'); }",
      '/v/Later.tsx': [
        "'use client';",
        'export default function Later({ ns }) { const t = useTranslations(ns); return null; }',
      ].join('\n'),
    };
    const found = clientUsage(['/v/page.tsx'], (path) => files[path] ?? null);
    expect([...found.namespaces.keys()].sort()).toEqual(['email', 'studio']);
    expect([...found.unreadable]).toEqual([relative(SRC, '/v/Later.tsx').split(sep).join('/')]);
  });
});
