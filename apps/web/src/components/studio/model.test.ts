import { STUDIO_AREAS } from '@aera/domain';
import { describe, expect, it } from 'vitest';
import {
  areaOfPath,
  areaOfSlugs,
  exportPath,
  featureState,
  membersQuery,
  notePreview,
  shownArea,
  studioPath,
  withMorePeople,
  type MemberView,
} from './model';

function member(userId: string, note: string | null = null): MemberView {
  return {
    userId,
    email: `${userId}@example.test`,
    tier: { id: 'tier', name: 'Fans' },
    since: '2026-12-01T10:00:00.000Z',
    status: 'active',
    endedAt: null,
    note,
  };
}

describe('studio addresses', () => {
  it('gives every area its own path below /studio, the start at /studio', () => {
    expect(studioPath('start')).toBe('/studio');
    expect(studioPath('members')).toBe('/studio/mitglieder');
    expect(studioPath('settings')).toBe('/studio/einstellungen');
    const paths = STUDIO_AREAS.map(studioPath);
    expect(new Set(paths).size).toBe(STUDIO_AREAS.length);
  });

  it('reads the area back from its path, and from its slugs', () => {
    for (const area of STUDIO_AREAS) {
      expect(areaOfPath(studioPath(area))).toBe(area);
      expect(areaOfPath(`${studioPath(area)}/`)).toBe(area);
    }
    expect(areaOfSlugs([])).toBe('start');
    expect(areaOfSlugs(['inhalte'])).toBe('content');
  });

  it('knows no other path as the studio’s', () => {
    expect(areaOfPath('/mein-bereich')).toBeNull();
    expect(areaOfPath('/studios')).toBeNull();
    expect(areaOfPath('/studio/unbekannt')).toBeNull();
    expect(areaOfPath('/studio/mitglieder/mehr')).toBeNull();
    expect(areaOfSlugs([''])).toBeNull();
    expect(areaOfSlugs(['start'])).toBeNull();
    expect(areaOfSlugs(['inhalte', 'x'])).toBeNull();
  });

  it('shows the start while the navigation lacks the area asked for (SN-2)', () => {
    expect(shownArea('members', ['start', 'members', 'settings'])).toBe('members');
    expect(shownArea('members', ['start', 'content', 'settings'])).toBe('start');
  });
});

describe('functions', () => {
  const studio = { areasOn: ['posts', 'tips'], areasOpen: ['posts', 'tips', 'shop'] } as const;

  it('shows a function as on or off while it can be switched', () => {
    expect(featureState('posts', studio)).toBe('on');
    expect(featureState('shop', studio)).toBe('off');
  });

  it('holds back what comes later and the inbox under 18', () => {
    expect(featureState('courses', studio)).toBe('later');
    expect(featureState('forum', studio)).toBe('later');
    expect(featureState('inbox', studio)).toBe('adult');
  });
});

describe('members', () => {
  it('shows a short note whole and cuts a long one by characters', () => {
    expect(notePreview('Kam über den Stream.')).toBe('Kam über den Stream.');
    expect(notePreview('Zeile eins\n\nZeile zwei')).toBe('Zeile eins Zeile zwei');
    const long = 'Mag Live-Sessions und schreibt oft nach Konzerten';
    expect(notePreview(long)).toBe('Mag Live-Sessions und schreibt o…');
    expect([...notePreview('😀'.repeat(40))]).toHaveLength(33);
    expect(notePreview('😀'.repeat(34))).toBe('😀'.repeat(34));
  });

  it('asks for the segment, the search without blanks and the cursor', () => {
    expect(membersQuery('all', '', null)).toBe('segment=all');
    expect(membersQuery('new', '  anna@ ', null)).toBe('segment=new&q=anna%40');
    expect(membersQuery('tier:abc', '', 'next')).toBe('segment=tier%3Aabc&cursor=next');
  });

  it('adds the next page without showing anyone twice', () => {
    const shown = [member('a'), member('b')];
    expect(withMorePeople(shown, [member('b'), member('c')]).map((one) => one.userId)).toEqual([
      'a',
      'b',
      'c',
    ]);
  });
});

describe('exports', () => {
  it('downloads from the API in the language of the page', () => {
    expect(exportPath('c-1', 'members', 'de-CH')).toBe(
      '/v1/creators/c-1/exports/members.csv?locale=de-CH',
    );
    expect(exportPath('c-1', 'content', 'en')).toBe(
      '/v1/creators/c-1/exports/content.json?locale=en',
    );
  });
});
