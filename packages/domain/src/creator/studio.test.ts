import { describe, expect, it } from 'vitest';
import {
  csvCell,
  memberNoteTooLong,
  memberSegmentKey,
  newMembersSince,
  normalizeMemberNote,
  parseMemberSegment,
  startOfMonthIn,
  studioDock,
  studioNav,
  toCsv,
} from './studio';

describe('the navigation of the studio (SN-1, SN-2)', () => {
  it.each([
    {
      on: [],
      nav: ['start', 'income', 'insights', 'settings'],
      dock: ['start', 'income', 'insights'],
    },
    {
      on: ['posts'],
      nav: ['start', 'content', 'income', 'insights', 'settings'],
      dock: ['start', 'content', 'income', 'insights'],
    },
    {
      on: ['posts', 'membership', 'tips'],
      nav: ['start', 'content', 'offers', 'community', 'members', 'income', 'insights', 'settings'],
      dock: ['start', 'content', 'members', 'income'],
    },
    {
      on: ['shop', 'tips'],
      nav: ['start', 'offers', 'income', 'insights', 'settings'],
      dock: ['start', 'offers', 'income', 'insights'],
    },
    {
      on: ['posts', 'membership', 'shop', 'tips', 'inbox', 'stream'],
      nav: [
        'start',
        'content',
        'offers',
        'community',
        'live',
        'members',
        'income',
        'insights',
        'settings',
      ],
      dock: ['start', 'content', 'members', 'income'],
    },
    {
      on: ['inbox'],
      nav: ['start', 'community', 'income', 'insights', 'settings'],
      dock: ['start', 'community', 'income', 'insights'],
    },
  ] as const)('shows only what is switched on: $on', ({ on, nav, dock }) => {
    const shown = studioNav(on);
    expect(shown).toEqual(nav);
    expect(studioDock(shown)).toEqual(dock);
  });

  it('never puts the settings into the dock, and at most four areas', () => {
    expect(studioDock(['start', 'settings'])).toEqual(['start']);
    expect(studioDock(studioNav(['posts', 'membership', 'shop', 'inbox']))).toHaveLength(4);
  });
});

describe('the members (ST-4)', () => {
  it('reads a segment from the list, and nothing else', () => {
    expect(parseMemberSegment('all')).toEqual({ kind: 'all' });
    expect(parseMemberSegment('new')).toEqual({ kind: 'new' });
    expect(parseMemberSegment('ended')).toEqual({ kind: 'ended' });
    expect(parseMemberSegment('past_due')).toEqual({ kind: 'past_due' });
    expect(parseMemberSegment('canceling')).toEqual({ kind: 'canceling' });
    expect(memberSegmentKey({ kind: 'past_due' })).toBe('past_due');
    const id = '0192c3a4-5b6c-7d8e-9f01-23456789abcd';
    expect(parseMemberSegment(`tier:${id.toUpperCase()}`)).toEqual({ kind: 'tier', tierId: id });
    expect(memberSegmentKey({ kind: 'tier', tierId: id })).toBe(`tier:${id}`);
    expect(memberSegmentKey({ kind: 'new' })).toBe('new');
    for (const wrong of [
      '',
      'pastdue',
      'PAST_DUE',
      'cancelling',
      'tier:',
      'tier:abc',
      `tier:${id}x`,
      'ALL',
    ]) {
      expect(parseMemberSegment(wrong)).toBeNull();
    }
  });

  it('counts members since Monday at midnight in Zurich as new («Neu diese Woche»)', () => {
    // Wednesday, 16 December 2026: the week began on Monday the 14th, CET.
    expect(newMembersSince(new Date('2026-12-16T12:00:00Z'))).toEqual(
      new Date('2026-12-13T23:00:00Z'),
    );
    // Sunday evening still belongs to the week that began on Monday the 7th.
    expect(newMembersSince(new Date('2026-12-13T22:30:00Z'))).toEqual(
      new Date('2026-12-06T23:00:00Z'),
    );
    // Monday at 00:30 in Zurich (Sunday 23:30 UTC) is the new week.
    expect(newMembersSince(new Date('2026-12-13T23:30:00Z'))).toEqual(
      new Date('2026-12-13T23:00:00Z'),
    );
    // Summer time: Monday 6 July 2026 begins at 22:00 UTC the day before.
    expect(newMembersSince(new Date('2026-07-08T08:00:00Z'))).toEqual(
      new Date('2026-07-05T22:00:00Z'),
    );
  });

  it('keeps a note as typed, without blank space around it, up to 600 characters', () => {
    expect(normalizeMemberNote('  Mag Vinyl.\r\nKommt ans Konzert. \r ')).toBe(
      'Mag Vinyl.\nKommt ans Konzert.',
    );
    expect(memberNoteTooLong('ü'.repeat(600))).toBe(false);
    expect(memberNoteTooLong('😀'.repeat(600))).toBe(false);
    expect(memberNoteTooLong('a'.repeat(601))).toBe(true);
  });
});

describe('the CSV of the exports (ST-6)', () => {
  it('stops spreadsheets from running a cell as a formula', () => {
    for (const formula of [
      '=HYPERLINK("http://evil.example","Klick")',
      '+41 79 000 00 00',
      '-2+3',
      '@SUM(A1)',
      '\t=1+1',
      '\r=1+1',
    ]) {
      expect(csvCell(formula).replace(/^"/, '')).toMatch(/^'/);
    }
    expect(csvCell('mira@example.test')).toBe('mira@example.test');
    expect(csvCell('a=b')).toBe('a=b');
    // A refund's amount stays a number for the spreadsheet.
    expect(csvCell('-12.30')).toBe('-12.30');
    expect(csvCell('-1234')).toBe('-1234');
    for (const formula of ['-12.30+1', '-1e5', '-.5', '-12.']) {
      expect(csvCell(formula)).toBe(`'${formula}`);
    }
  });

  it('quotes separators, quotes and line breaks', () => {
    expect(csvCell('Gold; Silber')).toBe('"Gold; Silber"');
    expect(csvCell('Sagt «hallo» und "tschüss"')).toBe('"Sagt «hallo» und ""tschüss"""');
    expect(csvCell('zwei\nZeilen')).toBe('"zwei\nZeilen"');
    expect(csvCell('=1;2')).toBe('"\'=1;2"');
  });

  it('writes semicolons, CR LF and a byte-order mark', () => {
    const csv = toCsv([
      ['E-Mail', 'Stufe'],
      ['mira@example.test', 'Gold'],
    ]);
    expect(csv).toBe('﻿E-Mail;Stufe\r\nmira@example.test;Gold');
  });
});

describe('the figures of the start (ST-2)', () => {
  it('starts the month at midnight in Zurich, in winter and in summer', () => {
    expect(startOfMonthIn('Europe/Zurich', new Date('2026-12-11T17:00:00Z'))).toEqual(
      new Date('2026-11-30T23:00:00Z'),
    );
    expect(startOfMonthIn('Europe/Zurich', new Date('2026-07-15T08:00:00Z'))).toEqual(
      new Date('2026-06-30T22:00:00Z'),
    );
    // Late on the last day in UTC is already the next month in Zurich.
    expect(startOfMonthIn('Europe/Zurich', new Date('2026-12-31T23:30:00Z'))).toEqual(
      new Date('2026-12-31T23:00:00Z'),
    );
    // The month of the switch to summer time began in winter time.
    expect(startOfMonthIn('Europe/Zurich', new Date('2027-03-31T12:00:00Z'))).toEqual(
      new Date('2027-02-28T23:00:00Z'),
    );
    expect(startOfMonthIn('UTC', new Date('2026-12-11T17:00:00Z'))).toEqual(
      new Date('2026-12-01T00:00:00Z'),
    );
  });
});
