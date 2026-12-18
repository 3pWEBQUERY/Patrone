import { describe, expect, it } from 'vitest';
import {
  ALL_MEMBERS,
  BROADCAST_TEXT_MAX,
  audienceBody,
  broadcastPaths,
  broadcastTextProblem,
  withGroup,
  withOlderBroadcasts,
  withSentBroadcast,
  withTier,
  type BroadcastView,
} from './broadcasts';

function broadcast(id: string): BroadcastView {
  return {
    id,
    text: `Text ${id}`,
    audience: ALL_MEMBERS,
    attachment: null,
    state: 'sent',
    sentAt: '2026-12-18T10:00:00.000Z',
    recipients: 3,
    createdAt: '2026-12-18T10:00:00.000Z',
  };
}

describe('the audience of a broadcast (F-93 point 2)', () => {
  it('keeps segment and months for members and drops them for followers', () => {
    const narrowed = { ...ALL_MEMBERS, segment: 'new' as const, minMonths: 3 as const };
    expect(withGroup(narrowed, 'tiers')).toMatchObject({ segment: 'new', minMonths: 3 });
    expect(withGroup(narrowed, 'followers')).toMatchObject({
      group: 'followers',
      segment: null,
      minMonths: null,
    });
  });

  it('keeps the chosen tiers only while «Einzelne Stufen» is chosen', () => {
    const tiers = withTier(withGroup(ALL_MEMBERS, 'tiers'), 'b', true, ['a', 'b']);
    expect(tiers.tierIds).toEqual(['b']);
    expect(withGroup(tiers, 'members').tierIds).toEqual([]);
  });

  it('lists the tiers in the order of the page, each once', () => {
    let audience = withGroup(ALL_MEMBERS, 'tiers');
    audience = withTier(audience, 'c', true, ['a', 'b', 'c']);
    audience = withTier(audience, 'a', true, ['a', 'b', 'c']);
    audience = withTier(audience, 'a', true, ['a', 'b', 'c']);
    expect(audience.tierIds).toEqual(['a', 'c']);
    expect(withTier(audience, 'a', false, ['a', 'b', 'c']).tierIds).toEqual(['c']);
  });

  it('goes to the API as a plain copy', () => {
    const audience = { ...ALL_MEMBERS, group: 'tiers' as const, tierIds: ['a'], bought: true };
    const body = audienceBody(audience);
    expect(body).toEqual({
      group: 'tiers',
      tierIds: ['a'],
      segment: null,
      minMonths: null,
      bought: true,
    });
    expect(body.tierIds).not.toBe(audience.tierIds);
  });
});

describe('the text of a broadcast (F-93 point 1)', () => {
  it('needs something besides spaces', () => {
    expect(broadcastTextProblem('  \n ')).toBe('empty');
    expect(broadcastTextProblem(' Hallo ')).toBeNull();
  });

  it('counts characters, not code units, up to the limit', () => {
    expect(broadcastTextProblem('😀'.repeat(BROADCAST_TEXT_MAX))).toBeNull();
    expect(broadcastTextProblem('a'.repeat(BROADCAST_TEXT_MAX + 1))).toBe('too_long');
  });
});

describe('the history of broadcasts (F-93 point 4)', () => {
  it('puts a sent broadcast on top, once', () => {
    const shown = [broadcast('a'), broadcast('b')];
    expect(withSentBroadcast(shown, broadcast('c')).map((one) => one.id)).toEqual(['c', 'a', 'b']);
    expect(withSentBroadcast(shown, broadcast('b')).map((one) => one.id)).toEqual(['b', 'a']);
  });

  it('adds older ones below, none twice', () => {
    const shown = [broadcast('a'), broadcast('b')];
    const older = [broadcast('b'), broadcast('c')];
    expect(withOlderBroadcasts(shown, older).map((one) => one.id)).toEqual(['a', 'b', 'c']);
  });

  it('asks the API for the page after a cursor', () => {
    expect(broadcastPaths.history('c 1')).toBe('/v1/creators/c%201/broadcasts');
    expect(broadcastPaths.history('c', 'x=1')).toBe('/v1/creators/c/broadcasts?cursor=x%3D1');
    expect(broadcastPaths.audience('c')).toBe('/v1/creators/c/broadcasts/audience');
  });
});
