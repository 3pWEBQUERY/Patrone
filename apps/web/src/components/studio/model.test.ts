import { STUDIO_AREAS } from '@aera/domain';
import { describe, expect, it } from 'vitest';
import {
  greetingOf,
  channelKey,
  channelText,
  checkDiscount,
  discountFormOf,
  areaOfPath,
  areaOfSlugs,
  exportPath,
  featureState,
  memberEventText,
  memberHistory,
  memberInitials,
  memberRowStatus,
  membersQuery,
  notePreview,
  placeOfPath,
  placeOfSlugs,
  placePath,
  plannedWeek,
  postEditorPath,
  postPictureOf,
  postsQuery,
  postStateAt,
  shownArea,
  studioPath,
  withMorePeople,
  type MemberEventView,
  type MemberView,
  searchGroupsOf,
  searchTextOf,
  studioSearchPath,
} from './model';

function member(userId: string, note: string | null = null): MemberView {
  return {
    userId,
    email: `${userId}@example.test`,
    name: null,
    tier: { id: 'tier', name: 'Fans' },
    since: '2026-12-01T10:00:00.000Z',
    status: 'active',
    endedAt: null,
    endsAt: null,
    canceledAt: null,
    resumesAt: null,
    note,
    origin: null,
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

  it('gives the post editor its own path below «Inhalte» (F-87, image 6)', () => {
    const id = '0193f2a4-7c1e-7d55-9a0b-1c2d3e4f5a6b';
    expect(postEditorPath('new')).toBe('/studio/inhalte/neu');
    expect(postEditorPath({ id })).toBe(`/studio/inhalte/${id}`);
    expect(placeOfPath('/studio/inhalte/neu')).toEqual({ area: 'content', post: 'new' });
    expect(placeOfPath(`/studio/inhalte/${id}/`)).toEqual({ area: 'content', post: { id } });
    expect(placeOfSlugs(['inhalte', id])).toEqual({ area: 'content', post: { id } });
    expect(placeOfPath('/studio')).toEqual({ area: 'start', post: null });
    expect(placeOfPath('/studio/mitglieder')).toEqual({ area: 'members', post: null });
    for (const area of STUDIO_AREAS) {
      expect(placeOfPath(placePath({ area, post: null }))).toEqual({ area, post: null });
    }
    expect(placePath({ area: 'content', post: { id } })).toBe(`/studio/inhalte/${id}`);
  });

  it('knows no other editor path', () => {
    expect(placeOfPath('/studio/inhalte/x')).toBeNull();
    expect(placeOfPath('/studio/inhalte/NEU')).toBeNull();
    expect(placeOfPath('/studio/mitglieder/neu')).toBeNull();
    expect(placeOfPath('/studio/inhalte/neu/mehr')).toBeNull();
    expect(placeOfPath('/studio/inhalte/0193F2A4-7C1E-7D55-9A0B-1C2D3E4F5A6B')).toBeNull();
    expect(placeOfPath('/mein-bereich')).toBeNull();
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

  it('takes two letters for the round picture (images of 16.12.2026)', () => {
    expect(memberInitials('Noah B.')).toBe('NB');
    expect(memberInitials('élif sahin')).toBe('ÉS');
    expect(memberInitials('Mira')).toBe('M');
    expect(memberInitials('anna-k3x@example.test')).toBe('AK');
    expect(memberInitials('ben.muster+aera@example.test')).toBe('BM');
    expect(memberInitials('«Lea» M.')).toBe('LM');
    expect(memberInitials('')).toBe('');
  });

  it('shows «Neu» for an active member who joined this week, Monday in Zurich', () => {
    // Wednesday, 16 December 2026: the week began on Monday the 14th at 00:00 CET.
    const now = new Date('2026-12-16T12:00:00Z');
    expect(memberRowStatus({ status: 'active', since: '2026-12-13T23:00:00Z' }, now)).toBe('new');
    expect(memberRowStatus({ status: 'active', since: '2026-12-13T22:59:59Z' }, now)).toBe(
      'active',
    );
    expect(memberRowStatus({ status: 'past_due', since: '2026-12-15T10:00:00Z' }, now)).toBe(
      'past_due',
    );
    expect(memberRowStatus({ status: 'canceled', since: '2026-12-15T10:00:00Z' }, now)).toBe(
      'canceled',
    );
  });

  it('puts the months given among the bookings of the history, the newest first', () => {
    const booking = (id: string, bookedAt: string): MemberEventView => ({
      id,
      kind: 'payment',
      reverses: null,
      bookedAt,
      revenueKind: 'membership',
      subject: 'Studio-Pass',
      previousTier: null,
    });
    const gift = {
      id: 'g',
      givenAt: '2026-12-10T09:00:00Z',
      dueBefore: '2027-01-01T00:00:00Z',
      dueAfter: '2027-02-01T00:00:00Z',
    };
    const entries = memberHistory({
      history: [booking('new', '2026-12-12T10:00:00Z'), booking('old', '2026-12-01T10:00:00Z')],
      gifts: [gift],
    });
    expect(
      entries.map((entry) => (entry.kind === 'gift' ? entry.gift.id : entry.event.id)),
    ).toEqual(['new', 'g', 'old']);
    expect(entries[1]).toEqual({ kind: 'gift', at: gift.givenAt, gift });
    expect(memberHistory({ history: [], gifts: [] })).toEqual([]);
  });

  it('tells each booking of the history', () => {
    const event = (more: Partial<MemberEventView>): MemberEventView => ({
      id: 'e',
      kind: 'payment',
      reverses: null,
      bookedAt: '2026-12-12T10:00:00Z',
      revenueKind: 'membership',
      subject: 'Studio-Pass',
      previousTier: null,
      ...more,
    });
    expect(memberEventText(event({}))).toEqual({ kind: 'payment', tier: 'Studio-Pass' });
    expect(memberEventText(event({ previousTier: 'Atelier' }))).toEqual({
      kind: 'change',
      from: 'Atelier',
      to: 'Studio-Pass',
    });
    expect(memberEventText(event({ revenueKind: 'product', subject: 'Preset-Paket' }))).toEqual({
      kind: 'purchase',
      subject: 'Preset-Paket',
    });
    expect(memberEventText(event({ revenueKind: 'tip', subject: null }))).toEqual({
      kind: 'paid',
      revenueKind: 'tip',
    });
    expect(
      memberEventText(event({ kind: 'refund', revenueKind: 'post', subject: 'Demo' })),
    ).toEqual({ kind: 'refund', subject: 'Demo', revenueKind: 'post' });
    expect(
      memberEventText(event({ kind: 'reversal', reverses: 'dispute', revenueKind: 'post' })),
    ).toMatchObject({ kind: 'disputeWon' });
    expect(
      memberEventText(event({ kind: 'reversal', reverses: 'refund', revenueKind: 'post' })),
    ).toMatchObject({ kind: 'refundFailed' });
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
    // All payments: the server's default period.
    expect(exportPath('c-1', 'payments', 'de-CH')).toBe(
      '/v1/creators/c-1/exports/payments.csv?locale=de-CH',
    );
  });
});

describe('the discount on cancelling (F-04, F-62)', () => {
  const view = {
    on: true,
    percent: 30,
    months: 2,
    percentMin: 5,
    percentMax: 90,
    monthsMin: 1,
    monthsMax: 12,
  };

  it('starts from what is saved', () => {
    expect(discountFormOf(view)).toEqual({ on: true, percent: '30', months: '2' });
  });

  it('saves whole numbers within the bounds', () => {
    expect(checkDiscount({ on: false, percent: ' 90 ', months: '1' }, view)).toEqual({
      ok: true,
      body: { on: false, percent: 90, months: 1 },
    });
    expect(checkDiscount({ on: true, percent: '5', months: '12' }, view)).toMatchObject({
      ok: true,
    });
  });

  it('names the field out of its bounds or not a whole number', () => {
    expect(checkDiscount({ on: true, percent: '4', months: '13' }, view)).toEqual({
      ok: false,
      percent: true,
      months: true,
    });
    expect(checkDiscount({ on: true, percent: '12.5', months: '' }, view)).toEqual({
      ok: false,
      percent: true,
      months: true,
    });
    expect(checkDiscount({ on: true, percent: '91', months: '3' }, view)).toEqual({
      ok: false,
      percent: true,
      months: false,
    });
  });
});

describe('channels (F-48)', () => {
  const t = (key: 'direct' | 'search' | 'unknown') =>
    ({ direct: 'Direkt', search: 'Suche', unknown: 'Unbekannt' })[key];

  it('names a channel by its name, else «Direkt», «Suche» or «Unbekannt»', () => {
    expect(channelText({ kind: 'named', name: 'Instagram' }, t)).toBe('Instagram');
    expect(channelText({ kind: 'direct', name: null }, t)).toBe('Direkt');
    expect(channelText({ kind: 'search', name: null }, t)).toBe('Suche');
    expect(channelText(null, t)).toBe('Unbekannt');
  });

  it('keys each channel apart', () => {
    const keys = [
      channelKey({ kind: 'named', name: 'Instagram' }),
      channelKey({ kind: 'named', name: 'Newsletter' }),
      channelKey({ kind: 'direct', name: null }),
      channelKey({ kind: 'search', name: null }),
      channelKey(null),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('the greeting on «Start» (F-87)', () => {
  it('says good morning, good day or good evening by the hour', () => {
    expect([4, 5, 10].map(greetingOf)).toEqual(['evening', 'morning', 'morning']);
    expect([11, 17].map(greetingOf)).toEqual(['day', 'day']);
    expect([18, 23, 0].map(greetingOf)).toEqual(['evening', 'evening', 'evening']);
  });
});

describe('the posts of «Inhalte» (images of 16.12.2026, F-87)', () => {
  it('asks for a filter, a trimmed part of the title and the next page', () => {
    expect(postsQuery('all', '', null)).toBe('filter=all');
    expect(postsQuery('scheduled', '  Tagebuch ', 'c1')).toBe(
      'filter=scheduled&q=Tagebuch&cursor=c1',
    );
    expect(new URLSearchParams(postsQuery('live', 'x'.repeat(150), null)).get('q')).toHaveLength(
      100,
    );
  });

  it('tells live, coming and draft posts apart, a due scheduled post being live', () => {
    const now = new Date('2026-12-16T12:00:00Z');
    expect(postStateAt({ status: 'published', publishAt: null }, now)).toBe('live');
    expect(postStateAt({ status: 'draft', publishAt: null }, now)).toBe('draft');
    expect(postStateAt({ status: 'scheduled', publishAt: '2026-12-18T17:00:00Z' }, now)).toBe(
      'scheduled',
    );
    expect(postStateAt({ status: 'scheduled', publishAt: '2026-12-16T11:59:00Z' }, now)).toBe(
      'live',
    );
  });

  it('shows the first ready picture of a post, and none without one', () => {
    const media = (id: string, purpose: 'image' | 'video', status: 'ready' | 'processing') => ({
      id,
      purpose,
      status,
      fileName: `${id}.jpg`,
      byteSize: 1,
      locked: false,
      description: null,
    });
    expect(
      postPictureOf({
        media: [
          media('v', 'video', 'ready'),
          media('a', 'image', 'processing'),
          media('b', 'image', 'ready'),
        ],
      }),
    ).toBe('b');
    expect(postPictureOf({ media: [media('v', 'video', 'ready')] })).toBeNull();
  });

  it('lays out the week in Zurich from Monday, with the posts planned on each day', () => {
    // Wednesday 16.12.2026, 23:30 in Zurich.
    const now = new Date('2026-12-16T22:30:00Z');
    const week = plannedWeek(
      [
        { postId: 'p1', title: 'Studio-Tagebuch 12', publishAt: '2026-12-18T17:00:00Z' },
        // 00:30 on Saturday in Zurich, still Friday in UTC.
        { postId: 'p2', title: 'Spät', publishAt: '2026-12-18T23:30:00Z' },
        { postId: 'p3', title: 'Nächste Woche', publishAt: '2026-12-22T09:00:00Z' },
      ],
      now,
    );
    expect(week.map((day) => day.key)).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
    ]);
    expect(week.filter((day) => day.today).map((day) => day.key)).toEqual(['2026-12-16']);
    expect(week.map((day) => day.posts.map((post) => post.postId))).toEqual([
      [],
      [],
      [],
      [],
      ['p1'],
      ['p2'],
      [],
    ]);
  });
});

describe('the search in the side panel (F-87)', () => {
  it('takes two characters and more, trimmed', () => {
    expect(searchTextOf(' a ')).toBeNull();
    expect(searchTextOf('')).toBeNull();
    expect(searchTextOf('  Mondlicht ')).toBe('Mondlicht');
    expect(searchTextOf('x'.repeat(300))).toHaveLength(254);
  });

  it('asks the API with the text in the address', () => {
    expect(studioSearchPath('c1', 'anna & ben')).toBe(
      '/v1/creators/c1/studio/search?q=anna+%26+ben',
    );
  });

  it('shows only the groups of areas the navigation has', () => {
    expect(searchGroupsOf(['start', 'content', 'members', 'income'])).toEqual([
      'posts',
      'members',
      'payments',
    ]);
    expect(searchGroupsOf(['start', 'members'])).toEqual(['members']);
  });
});
