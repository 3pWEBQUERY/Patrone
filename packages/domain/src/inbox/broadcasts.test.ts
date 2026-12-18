import { describe, expect, it } from 'vitest';
import {
  BROADCAST_TEXT_MAX,
  broadcastAudienceProblem,
  broadcastDayStart,
  broadcastsLeft,
  broadcastTextProblem,
  isBroadcastGroup,
  isBroadcastMemberMonths,
  isBroadcastSegment,
  memberSinceAtMost,
  normalizedBroadcastText,
  type BroadcastAudience,
} from './broadcasts';

const atelier = '0193d5a0-0000-7000-8000-000000000001';
const pass = '0193d5a0-0000-7000-8000-000000000002';

const audience = (more: Partial<BroadcastAudience> = {}): BroadcastAudience => ({
  group: 'members',
  tierIds: [],
  segment: null,
  minMonths: null,
  bought: false,
  ...more,
});

describe('broadcast text (F-93 point 1)', () => {
  it('keeps the text as typed, trimmed, without control characters', () => {
    expect(normalizedBroadcastText('  Hallo\r\nzusammen\u0007 ')).toBe('Hallo\nzusammen');
  });

  it('needs some text and takes up to 2000 characters', () => {
    expect(broadcastTextProblem('   ')).toBe('empty');
    expect(broadcastTextProblem('Hi')).toBeNull();
    expect(broadcastTextProblem('ä'.repeat(BROADCAST_TEXT_MAX))).toBeNull();
    expect(broadcastTextProblem('ä'.repeat(BROADCAST_TEXT_MAX + 1))).toBe('too_long');
    // Characters, not code units.
    expect(broadcastTextProblem('😀'.repeat(BROADCAST_TEXT_MAX))).toBeNull();
  });
});

describe('who gets a broadcast (F-93 point 2)', () => {
  it('knows its groups, segments and months', () => {
    expect(isBroadcastGroup('tiers')).toBe(true);
    expect(isBroadcastGroup('everyone')).toBe(false);
    expect(isBroadcastSegment('past_due')).toBe(true);
    expect(isBroadcastSegment('ended')).toBe(false);
    expect(isBroadcastMemberMonths(6)).toBe(true);
    expect(isBroadcastMemberMonths(2)).toBe(false);
  });

  it('takes all members, some paid tiers or the followers', () => {
    expect(broadcastAudienceProblem(audience(), [atelier])).toBeNull();
    expect(
      broadcastAudienceProblem(audience({ group: 'tiers', tierIds: [pass] }), [atelier, pass]),
    ).toBeNull();
    expect(broadcastAudienceProblem(audience({ group: 'followers', bought: true }), [])).toBeNull();
  });

  it('names the tiers only for the group of tiers, each once and paid', () => {
    expect(broadcastAudienceProblem(audience({ group: 'tiers' }), [atelier])).toBe('tiers_missing');
    expect(broadcastAudienceProblem(audience({ group: 'tiers', tierIds: [pass] }), [atelier])).toBe(
      'tiers_unknown',
    );
    expect(
      broadcastAudienceProblem(audience({ group: 'tiers', tierIds: [atelier, atelier] }), [
        atelier,
      ]),
    ).toBe('tiers_unknown');
    expect(broadcastAudienceProblem(audience({ tierIds: [atelier] }), [atelier])).toBe(
      'tiers_not_allowed',
    );
  });

  it('combines segments and months with members, not with followers', () => {
    expect(
      broadcastAudienceProblem(audience({ segment: 'canceling', minMonths: 3, bought: true }), []),
    ).toBeNull();
    expect(broadcastAudienceProblem(audience({ group: 'followers', segment: 'new' }), [])).toBe(
      'segment_for_followers',
    );
    expect(broadcastAudienceProblem(audience({ group: 'followers', minMonths: 1 }), [])).toBe(
      'months_for_followers',
    );
  });

  it('counts the time as member in calendar months', () => {
    expect(memberSinceAtMost(new Date('2026-12-18T10:00:00Z'), 3)).toEqual(
      new Date('2026-09-18T10:00:00Z'),
    );
    expect(memberSinceAtMost(new Date('2026-03-31T10:00:00Z'), 1)).toEqual(
      new Date('2026-02-28T10:00:00Z'),
    );
  });
});

describe('broadcasts a day (F-93 point 4)', () => {
  it('starts the day at midnight in Zurich', () => {
    expect(broadcastDayStart(new Date('2026-12-18T10:00:00Z'))).toEqual(
      new Date('2026-12-17T23:00:00Z'),
    );
    // Summer time: two hours ahead of UTC; 21:30 UTC is still 1 July in Zurich.
    expect(broadcastDayStart(new Date('2026-07-01T21:30:00Z'))).toEqual(
      new Date('2026-06-30T22:00:00Z'),
    );
  });

  it('says how many are left', () => {
    expect(broadcastsLeft(0, 3)).toBe(3);
    expect(broadcastsLeft(3, 3)).toBe(0);
    expect(broadcastsLeft(5, 3)).toBe(0);
  });
});
