import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient, type PrismaClient } from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { EXIT } from '../src/cli.js';
import { runStaffCli, STAFF_OPERATOR, type StaffCliDeps } from '../src/staff.js';

let testDb: TestDatabase;
let client: PrismaClient;

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 2 });
});
afterAll(async () => {
  await client.$disconnect();
  await testDb.drop();
});

function harness(overrides: Partial<StaffCliDeps> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const deps: StaffCliDeps = {
    env: { ...process.env, DATABASE_URL: testDb.url },
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    now: () => new Date('2026-12-11T12:00:00.000Z'),
    ...overrides,
  };
  return { deps, out, err };
}

let counter = 0;
const address = () => `staff-${Date.now().toString(36)}-${counter++}@example.test`;

describe('aera-staff', () => {
  it('shows its usage on --help, and refuses arguments it cannot use', async () => {
    const help = harness();
    expect(await runStaffCli(['--help'], help.deps)).toBe(EXIT.ok);
    expect(help.out.join('')).toContain('Usage: aera-staff');
    for (const argv of [
      [],
      ['lea@example.test', 'admin'],
      ['lea@example.test', 'owner', 'Grund'],
      ['lea@example.test', 'admin', '  '],
      ['lea@example.test', 'admin', 'Neue', 'Admin'],
      ['lea@example.test', '__proto__', 'Grund'],
    ]) {
      const { deps, err } = harness();
      expect(await runStaffCli(argv, deps), argv.join(' ')).toBe(EXIT.usage);
      expect(err.join('')).toContain('Usage: aera-staff');
    }
  });

  it('refuses to run without its configuration', async () => {
    const { deps, err } = harness({ env: { DATABASE_URL: 'nicht-gesetzt' } });
    expect(await runStaffCli(['lea@example.test', 'admin', 'Grund'], deps)).toBe(EXIT.config);
    expect(err.join('')).not.toBe('');
  });

  it('gives and takes a role, with the reason in the audit log', async () => {
    const email = address();
    const user = await client.user.create({ data: { email } });

    const given = harness();
    expect(await runStaffCli([email, 'moderator', 'Moderation ab Januar'], given.deps)).toBe(
      EXIT.ok,
    );
    expect(given.out.join('')).toContain('Role set to moderator (was none)');
    expect((await client.user.findUniqueOrThrow({ where: { id: user.id } })).platformRole).toBe(
      'moderator',
    );

    const again = harness();
    expect(await runStaffCli([email, 'moderator', 'Nochmals'], again.deps)).toBe(EXIT.ok);
    expect(again.out.join('')).toContain('Nothing to change');

    const taken = harness();
    expect(await runStaffCli([email.toUpperCase(), 'none', 'Verlässt das Team'], taken.deps)).toBe(
      EXIT.ok,
    );
    expect(taken.out.join('')).toContain('Role set to none (was moderator)');

    const log = await client.auditLog.findMany({
      where: { action: 'staff.role_set', targetId: user.id },
      orderBy: { occurredAt: 'asc' },
    });
    expect(log.map((row) => [row.actorService, row.reason])).toEqual([
      [STAFF_OPERATOR, 'Moderation ab Januar'],
      [STAFF_OPERATOR, 'Verlässt das Team'],
    ]);
  });

  it('fails for an address without an account', async () => {
    const { deps, err } = harness();
    expect(await runStaffCli([address(), 'admin', 'Neue Admin'], deps)).toBe(EXIT.failed);
    expect(err.join('')).toContain('No account with this e-mail address');
  });
});
