import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The rules of CLAUDE.md, checked in the source of every app and package:
 * a rule that only lives in a document is eventually broken by accident.
 * Each allowance names the file and why it may do what others may not.
 */

const root = fileURLToPath(new URL('../../../', import.meta.url));
const SOURCE = /\.(ts|tsx|mts|cts)$/;

function sourceFiles(): { path: string; text: string }[] {
  const files: { path: string; text: string }[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'generated' || entry.name === 'node_modules') continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (SOURCE.test(entry.name) && !entry.name.endsWith('.d.ts')) {
        files.push({
          path: relative(root, full).replaceAll('\\', '/'),
          text: readFileSync(full, 'utf8'),
        });
      }
    }
  };
  for (const group of ['apps', 'packages']) {
    for (const project of readdirSync(join(root, group), { withFileTypes: true })) {
      if (!project.isDirectory()) continue;
      const src = join(root, group, project.name, 'src');
      try {
        walk(src);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
  }
  return files;
}

interface Rule {
  readonly pattern: RegExp;
  /** Files (or folders, ending in `/`) that may match, with the reason. */
  readonly allowed: Readonly<Record<string, string>>;
}

function offenders(rule: Rule, files: { path: string; text: string }[]): string[] {
  const allowed = Object.keys(rule.allowed);
  return files
    .filter(
      ({ path }) =>
        !allowed.some((entry) => (entry.endsWith('/') ? path.startsWith(entry) : path === entry)),
    )
    .flatMap(({ path, text }) =>
      text
        .split('\n')
        .map((line, index) => ({ line, index }))
        .filter(({ line }) => rule.pattern.test(line))
        .map(({ index }) => `${path}:${index + 1}`),
    );
}

const files = sourceFiles();

const ENTITLEMENTS: Rule = {
  pattern:
    /\.entitlement\b|\[\s*['"]entitlement['"]\s*\]|\b(from|join|update|into)\s+"?entitlements\b/i,
  allowed: {
    'packages/access/src/': 'the one access check (canAccess)',
    'packages/db/src/fans.ts':
      'lists the creators of a fan for the access check; ends what a deleted person holds (F-15); counts who also chose what for the recommendation (F-29)',
    'packages/db/src/members.ts': 'lists the members of a creator for the access check',
    'packages/db/src/broadcasts.ts':
      'lists whom a broadcast reaches for the access check, as the members of a creator (F-93)',
    'packages/db/src/forum-mentions.ts':
      'lists whom a creator’s forum may mention for the access check, as the members of a creator (F-96)',
    'packages/db/src/orders.ts':
      'grants the entitlement of a paid order, in the transaction that books the payment',
    'packages/db/src/follows.ts':
      'grants and ends the entitlement of a follow of the free tier, with the follow (F-41)',
    'packages/db/src/reversals.ts':
      'ends the entitlement of a refunded or lost purchase and grants it again after a won dispute, in the transaction that books it (section 22)',
    'packages/db/src/subscriptions.ts':
      'moves the entitlement of a membership with the payment and the provider’s state (section 20)',
  },
};

const LEDGER_WRITES: Rule = {
  pattern:
    /\.(ledgerTransaction|ledgerEntry)\s*\.\s*(create|createMany|createManyAndReturn|upsert|update|updateMany|delete|deleteMany)\b|\b(insert\s+into|update|delete\s+from|truncate(\s+table)?)\s+"?ledger_(transactions|entries)\b/i,
  allowed: { 'packages/db/src/ledger.ts': 'postJournal and reverseJournal' },
};

const RAW_SQL: Rule = {
  pattern: /\$(queryRaw|executeRaw)(Unsafe)?\b/,
  allowed: {
    'packages/db/src/trash.ts': 'purge by table name, checked against a pattern',
    'packages/db/src/sign-in-records.ts': 'batched purge with constant statements',
    'packages/db/src/posts.ts': 'the cron publication of due posts, one bound statement',
    'packages/db/src/search.ts': 'the full-text search of one creator, one bound statement',
    'packages/db/src/forum-search.ts':
      'the full-text search of one creator’s forum, in the areas the access check names; one bound statement, every word a parameter (F-96)',
    'packages/db/src/forum-mentions.ts':
      'whom one creator’s forum may mention, from its entitlements and forum authors, filtered on creator_id; one bound statement (F-96)',
    'packages/db/src/members.ts': 'the members of one creator, one bound statement per call',
    'packages/db/src/broadcasts.ts':
      'whom a broadcast of one creator reaches, filtered on creator_id; «Von {Seite}» of one fan, filtered on their user_id and joined on creator_id; the lock per creator while a broadcast is written within the day’s limit; one bound statement each (F-93)',
    'packages/db/src/accounts.ts':
      'the lock on one account while its recovery codes change (F-34), one bound statement',
    'packages/db/src/pages.ts':
      'the lock on one page that publishing and a withdrawn consent take turns on, one bound statement',
    'packages/db/src/moderation.ts':
      'the random draw of spot checks across creators (A-2), one bound statement',
    'packages/db/src/payments.ts':
      'the sent transfers of all creators for the reconciliation, joined on creator_id, one bound statement',
    'packages/db/src/reversals.ts':
      'the share reversals still to make across creators for the sweep, joined on creator_id, one bound statement',
    'packages/db/src/discovery.ts':
      'the pages listed in the feed with their owner and newest public post, joined on creator_id, one bound statement (F-29)',
    'packages/db/src/fans.ts':
      'counts who also chose what across creators for the recommendation, only numbers, one bound statement (F-29)',
    'packages/db/src/income.ts':
      'the income figures of one creator from the ledger, each statement bound and filtered on creator_id; the daily summary under a lock per creator; the creators behind and the statements of a month across creators for the worker, only ids (section 23)',
    'packages/db/src/stream.ts':
      'the cron purge of stream alerts past STREAM_ALERT_KEEP_HOURS across creators, batched constant statement with bound values, under platform access with an audit entry (F-74)',
    'packages/db/src/origins.ts':
      'short links with their clicks, the channels of purchases and memberships, the revenue by channel; every statement bound and filtered on creator_id, the lock per creator while a link is made (F-48)',
    'packages/db/src/post-views.ts':
      'the views of posts by day, counted in one statement per report and summed with the purchases since the first counted day; both bound and filtered on creator_id (F-72)',
    'packages/db/src/payout-control.ts':
      'the queue before the first payout for staff, like the queue of reports; the overview of disputes, refunds, fraud warnings and held pages and the figures from the ledger across creators under platform access with an audit entry; every statement bound and joined on creator_id (section 27, F-75)',
  },
};

const SIGN_IN_RECORDS: Rule = {
  pattern:
    /\.(session|signInLink|passkey|totpFactor|oAuthIdentity)\s*\.\s*(find|create|update|upsert|delete|count|aggregate|groupBy)\w*\b|\b(from|join|into|update)\s+"?(sessions|sign_in_links|passkeys|totp_factors|oauth_identities)\b/i,
  allowed: {
    'packages/db/src/accounts.ts': 'the one module for accounts and sign-in',
    'packages/db/src/sign-in-records.ts': 'the cron purge of ended links and sessions (F-35)',
  },
};

const CREATOR_TEAM: Rule = {
  pattern: /\.creatorMember\b|\b(from|join|update|into)\s+"?creator_members\b/i,
  allowed: {
    'packages/access/src/': 'actsFor and the team rule of canAccess',
    'packages/db/src/onboarding.ts':
      'adds the owner when a creator is opened; lists the creators of a user for access-control',
    'packages/db/src/discovery.ts':
      'reads whether the owner of a page may be listed in the feed (18, not locked, not deleted; F-29)',
  },
};

/**
 * Criterion 15 (section 28): the web app holds no data of its own. Pages and
 * its route handlers (the sitemap and robots.txt of a page, /health) ask the
 * API, which filters on creator_id and runs the one access check; nothing in
 * apps/web/src reaches the database, the queues, the file storage or the
 * payment provider. Tests may compare against the rules of other packages.
 */
const WEB_DATA_ACCESS =
  /\b(from|import)\s*\(?\s*['"](@aera\/(db|access|payments|storage|email|media)|pg|@prisma\/[^'"]*|bullmq|ioredis|redis|stripe)(\/[^'"]*)?['"]|\brequire\(\s*['"](@aera\/(db|access|payments|storage|email|media)|pg|bullmq|ioredis|redis|stripe)\b|process\.env\.(DATABASE_URL|REDIS_URL|STRIPE_SECRET_KEY|S3_)/;

function webDataAccess(sources: { path: string; text: string }[]): string[] {
  return sources
    .filter(({ path }) => path.startsWith('apps/web/src/') && !/\.test\.tsx?$/.test(path))
    .flatMap(({ path, text }) =>
      text
        .split('\n')
        .map((line, index) => ({ line, index }))
        .filter(({ line }) => WEB_DATA_ACCESS.test(line))
        .map(({ index }) => `${path}:${index + 1}`),
    );
}

const RULES: Readonly<Record<string, Rule>> = {
  'rule 1: only the access check reads entitlements': ENTITLEMENTS,
  'rule 1: only the access check decides who acts for a creator': CREATOR_TEAM,
  'rule 2: only the ledger module writes bookings': LEDGER_WRITES,
  'rule 4: hand-written SQL only where it is reviewed': RAW_SQL,
  'sign-in records only through the accounts module': SIGN_IN_RECORDS,
};

describe('architecture rules (CLAUDE.md)', () => {
  it('scans the sources of every app and package', () => {
    const projects = new Set(files.map(({ path }) => path.split('/').slice(0, 2).join('/')));
    expect([...projects].sort()).toEqual(
      expect.arrayContaining(['apps/api', 'apps/web', 'packages/db', 'packages/domain']),
    );
  });

  for (const [name, rule] of Object.entries(RULES)) {
    it(name, () => {
      expect(offenders(rule, files)).toEqual([]);
      // Every allowance must still be needed; stale ones hide future breaks.
      for (const entry of Object.keys(rule.allowed)) {
        const used = files.some(
          ({ path, text }) =>
            (entry.endsWith('/') ? path.startsWith(entry) : path === entry) &&
            text.split('\n').some((line) => rule.pattern.test(line)),
        );
        expect(used, `${name}: allowance for ${entry} is no longer used`).toBe(true);
      }
    });
  }

  it('the web app reaches data only through the API (criterion 15)', () => {
    const handlers = files
      .map(({ path }) => path)
      .filter((path) => path.startsWith('apps/web/src/') && /\/route\.tsx?$/.test(path));
    expect(handlers.length).toBeGreaterThan(0);
    expect(webDataAccess(files)).toEqual([]);
  });

  it('would notice a break', () => {
    const fake = [
      { path: 'apps/api/src/routes/posts.ts', text: 'await tenant.entitlement.findMany()' },
    ];
    expect(offenders(ENTITLEMENTS, fake)).toEqual(['apps/api/src/routes/posts.ts:1']);
    const team = [
      { path: 'apps/api/src/routes/media.ts', text: 'await tenant.creatorMember.findFirst()' },
    ];
    expect(offenders(CREATOR_TEAM, team)).toEqual(['apps/api/src/routes/media.ts:1']);
    const sql = [
      { path: 'apps/cron/src/x.ts', text: "await c.query('INSERT INTO ledger_entries …')" },
    ];
    expect(offenders(LEDGER_WRITES, sql)).toEqual(['apps/cron/src/x.ts:1']);
    const web = [
      {
        path: 'apps/web/src/app/x/route.ts',
        text: "import { createPrismaClient } from '@aera/db';",
      },
      { path: 'apps/web/src/app/y/page.tsx', text: "const pg = await import('pg');" },
      { path: 'apps/web/src/app/z/route.ts', text: 'const url = process.env.DATABASE_URL;' },
      { path: 'apps/web/src/auth/a.test.ts', text: "import { X } from '@aera/email/jobs';" },
      {
        path: 'apps/web/src/app/b/page.tsx',
        text: "import { loadStripe } from '@stripe/stripe-js';",
      },
    ];
    expect(webDataAccess(web)).toEqual([
      'apps/web/src/app/x/route.ts:1',
      'apps/web/src/app/y/page.tsx:1',
      'apps/web/src/app/z/route.ts:1',
    ]);
  });
});
