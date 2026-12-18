import { describe, expect, it } from 'vitest';
import {
  APPEAL_TEXT_MAX_LENGTH,
  appealExpiresAt,
  appealOpen,
  appealProblem,
  DECISION_MAX_LENGTH,
  isReportReason,
  REPORT_REASONS,
  decisionProblem,
  isOverdue,
  isPlatformRole,
  isPlatformSwitch,
  normalizeModerationText,
  PLATFORM_ROLES,
  REPORT_TEXT_MAX_LENGTH,
  reportDueAt,
  reportProblems,
  reportTextProblem,
  RIGHTS_HOLDER_MAX_LENGTH,
  staffMay,
  SYSTEM_MESSAGE_MAX_LENGTH,
  systemMessageProblems,
  WORK_MAX_LENGTH,
} from './moderation';

const now = new Date('2026-12-11T12:00:00Z');
const HOUR = 3_600_000;

describe('staff roles (PRD «Rollen»)', () => {
  it.each([
    [null, 'moderate', false],
    [null, 'administer', false],
    ['moderator', 'moderate', true],
    ['moderator', 'administer', false],
    ['admin', 'moderate', true],
    ['admin', 'administer', true],
  ] as const)('%s may %s: %s', (role, permission, allowed) => {
    expect(staffMay(role, permission)).toBe(allowed);
  });

  it('knows its roles and no others', () => {
    for (const role of PLATFORM_ROLES) expect(isPlatformRole(role)).toBe(true);
    expect(isPlatformRole('owner')).toBe(false);
    expect(isPlatformRole('Admin')).toBe(false);
  });
});

describe('reports (A-3, A-5)', () => {
  it('needs a description, and for copyright the rights holder and the work', () => {
    expect(reportProblems({ kind: 'report', reason: 'other', description: '  \r\n ' })).toEqual([
      'description_missing',
    ]);
    expect(reportProblems({ kind: 'report', reason: 'other', description: 'Spam' })).toEqual([]);
    expect(
      reportProblems({ kind: 'copyright', description: 'Kopie', rightsHolder: ' ', work: '' }),
    ).toEqual(['rights_holder_missing', 'work_missing']);
    expect(
      reportProblems({
        kind: 'copyright',
        description: 'Mein Foto ohne Erlaubnis',
        rightsHolder: 'Lea Muster',
        work: 'Foto «Rhein im Nebel»',
      }),
    ).toEqual([]);
  });

  it('checks the words of a report alone, for reports without a reason (F-95)', () => {
    expect(reportTextProblem(' \n ')).toBe('description_missing');
    expect(reportTextProblem('🎻'.repeat(REPORT_TEXT_MAX_LENGTH))).toBeNull();
    expect(reportTextProblem('a'.repeat(REPORT_TEXT_MAX_LENGTH + 1))).toBe('description_too_long');
  });

  it('counts characters, not code units, and allows exactly the maximum', () => {
    const emoji = '🎻';
    expect(
      reportProblems({
        kind: 'report',
        reason: 'other',
        description: emoji.repeat(REPORT_TEXT_MAX_LENGTH),
      }),
    ).toEqual([]);
    expect(
      reportProblems({
        kind: 'report',
        reason: 'other',
        description: 'a'.repeat(REPORT_TEXT_MAX_LENGTH + 1),
      }),
    ).toEqual(['description_too_long']);
    expect(
      reportProblems({
        kind: 'copyright',
        description: 'x',
        rightsHolder: 'r'.repeat(RIGHTS_HOLDER_MAX_LENGTH + 1),
        work: 'w'.repeat(WORK_MAX_LENGTH + 1),
      }),
    ).toEqual(['rights_holder_too_long', 'work_too_long']);
  });

  it('keeps lines as typed and trims the ends', () => {
    expect(normalizeModerationText('  Zeile 1\r\nZeile 2\rZeile 3 \n')).toBe(
      'Zeile 1\nZeile 2\nZeile 3',
    );
  });
});

describe('decisions (A-4)', () => {
  it('always carry a reason of at most the maximum', () => {
    expect(decisionProblem(' \n ')).toBe('reason_missing');
    expect(decisionProblem('Verstösst gegen die Inhaltsrichtlinie.')).toBeNull();
    expect(decisionProblem('x'.repeat(DECISION_MAX_LENGTH))).toBeNull();
    expect(decisionProblem('x'.repeat(DECISION_MAX_LENGTH + 1))).toBe('reason_too_long');
  });
});

describe('deadlines (A-3, F-49)', () => {
  const deadlines = { reportHours: 24, spotCheckHours: 168 };

  it('give reports and copyright one deadline and spot checks another', () => {
    expect(reportDueAt('report', now, deadlines)).toEqual(new Date(now.getTime() + 24 * HOUR));
    expect(reportDueAt('copyright', now, deadlines)).toEqual(new Date(now.getTime() + 24 * HOUR));
    expect(reportDueAt('spot_check', now, deadlines)).toEqual(new Date(now.getTime() + 168 * HOUR));
  });

  it('are overdue from the deadline on', () => {
    expect(isOverdue({ dueAt: new Date(now.getTime() + 1) }, now)).toBe(false);
    expect(isOverdue({ dueAt: now }, now)).toBe(true);
    expect(isOverdue({ dueAt: new Date(now.getTime() - HOUR) }, now)).toBe(true);
  });
});

describe('system messages (A-9)', () => {
  const message = {
    textDe: 'Heute ab 22 Uhr Wartung.',
    textEn: 'Maintenance tonight from 10 pm.',
    startsAt: now,
    endsAt: new Date(now.getTime() + HOUR),
  };

  it('need one line in each language and an end after the start', () => {
    expect(systemMessageProblems(message)).toEqual([]);
    expect(systemMessageProblems({ ...message, endsAt: null })).toEqual([]);
    expect(
      systemMessageProblems({
        textDe: ' ',
        textEn: 'two\nlines',
        startsAt: now,
        endsAt: now,
      }),
    ).toEqual(['text_de_missing', 'text_en_too_long', 'ends_before_start']);
    expect(
      systemMessageProblems({
        ...message,
        textDe: 'x'.repeat(SYSTEM_MESSAGE_MAX_LENGTH + 1),
        textEn: '',
      }),
    ).toEqual(['text_de_too_long', 'text_en_missing']);
  });
});

describe('switches (A-9, F-49)', () => {
  it('knows the platform switches', () => {
    expect(isPlatformSwitch('uploads')).toBe(true);
    expect(isPlatformSwitch('checkout')).toBe(false);
  });
});

describe('report reasons (F-49, point 1)', () => {
  it('asks for a reason on a report of a person, with the description', () => {
    expect(reportProblems({ kind: 'report', reason: null, description: '' })).toEqual([
      'reason_missing',
      'description_missing',
    ]);
    expect(reportProblems({ kind: 'report', reason: 'fraud', description: 'Spam' })).toEqual([]);
  });

  it('knows the five reasons of the proposal and no others', () => {
    expect(REPORT_REASONS).toEqual(['illegal', 'harassment', 'sexual', 'fraud', 'other']);
    for (const reason of REPORT_REASONS) expect(isReportReason(reason)).toBe(true);
    expect(isReportReason('spam')).toBe(false);
  });
});

describe('appeals (F-49, point 5)', () => {
  it('asks for a text of at most 2000 characters', () => {
    expect(appealProblem(' \n ')).toBe('text_missing');
    expect(appealProblem('Das ist ein Missverständnis.')).toBeNull();
    expect(appealProblem('😀'.repeat(APPEAL_TEXT_MAX_LENGTH))).toBeNull();
    expect(appealProblem('a'.repeat(APPEAL_TEXT_MAX_LENGTH + 1))).toBe('text_too_long');
  });

  it.each([
    ['2026-12-11T12:00:00.000Z', 6, '2027-06-11T12:00:00.000Z'],
    ['2026-08-31T08:30:00.000Z', 6, '2027-02-28T08:30:00.000Z'],
    ['2027-08-31T08:30:00.000Z', 6, '2028-02-29T08:30:00.000Z'],
    ['2026-03-31T00:00:00.000Z', 1, '2026-04-30T00:00:00.000Z'],
    ['2026-07-15T23:59:59.999Z', 12, '2027-07-15T23:59:59.999Z'],
  ])('runs from %s for %i months to %s', (from, months, until) => {
    expect(appealExpiresAt(new Date(from), months).toISOString()).toBe(until);
  });

  it('can be filed once, in time, while the lock holds', () => {
    const appeal = { expiresAt: new Date(now.getTime() + HOUR), filedAt: null };
    expect(appealOpen(appeal, true, now)).toBe(true);
    expect(appealOpen(appeal, false, now)).toBe(false);
    expect(appealOpen(appeal, true, appeal.expiresAt)).toBe(false);
    expect(appealOpen({ ...appeal, filedAt: now }, true, now)).toBe(false);
  });
});
