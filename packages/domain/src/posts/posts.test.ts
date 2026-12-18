import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  choiceFromRules,
  earlyAccessEnds,
  isEarlyHours,
  isLive,
  isPostKind,
  joinBody,
  linkUrlProblem,
  needsTiers,
  normalizeBody,
  normalizeLinkUrl,
  pollOptionsFromText,
  pollOptionsProblem,
  postAccessProblem,
  postBodyProblem,
  postMediaProblem,
  postRules,
  postTitleProblem,
  priceTemplateNameProblem,
  rulesInForce,
  scheduleProblem,
  sellsSingly,
  splitBody,
  wholeBody,
  widerAudiences,
  type PostAccessChoice,
  type PostRule,
} from './posts';

const MARK = '[Ab hier gesperrt]';
const A = '0190a6b0-0000-7000-8000-00000000000a';
const B = '0190a6b0-0000-7000-8000-00000000000b';
const at = (iso: string) => new Date(iso);
const choice = (partial: Partial<PostAccessChoice>): PostAccessChoice => ({
  audience: 'public',
  tierIds: [],
  single: false,
  later: null,
  early: null,
  ...partial,
});

describe('texts', () => {
  it('knows the kinds of I-1', () => {
    for (const kind of ['text', 'image', 'video', 'audio', 'file', 'poll', 'link']) {
      expect(isPostKind(kind)).toBe(true);
    }
    expect(isPostKind('story')).toBe(false);
  });

  it('checks the title as the template does', () => {
    expect(postTitleProblem('  ')).toBe('empty');
    expect(postTitleProblem('Neue Demo')).toBeNull();
    expect(postTitleProblem('a'.repeat(120))).toBeNull();
    expect(postTitleProblem('a'.repeat(121))).toBe('too_long');
  });

  it('names price templates briefly', () => {
    expect(priceTemplateNameProblem(' \n ')).toBe('empty');
    expect(priceTemplateNameProblem('Bonus-Track')).toBeNull();
    expect(priceTemplateNameProblem('ü'.repeat(40))).toBeNull();
    expect(priceTemplateNameProblem('a'.repeat(41))).toBe('too_long');
  });

  it('splits the text at the mark and puts it back together', () => {
    const typed = 'Heute im Studio.\r\n\r\n[Ab hier gesperrt]\r\n\r\nDie Spuren im Detail.';
    const body = splitBody(typed, MARK);
    expect(body).toEqual({ free: 'Heute im Studio.', locked: 'Die Spuren im Detail.' });
    expect(joinBody(body, MARK)).toBe(
      'Heute im Studio.\n\n[Ab hier gesperrt]\n\nDie Spuren im Detail.',
    );
    expect(wholeBody(body)).toBe('Heute im Studio.\n\nDie Spuren im Detail.');
  });

  it('keeps a text without a mark as the locked part, as the template locks it all', () => {
    const body = splitBody('Alles für Mitglieder.', MARK);
    expect(body).toEqual({ free: '', locked: 'Alles für Mitglieder.' });
    expect(joinBody(body, MARK)).toBe('Alles für Mitglieder.');
    expect(wholeBody(body)).toBe('Alles für Mitglieder.');
  });

  it('keeps a mark at the end, so the creator can lock media only', () => {
    const body = splitBody('Frei.\n\n[Ab hier gesperrt]', MARK);
    expect(body).toEqual({ free: 'Frei.', locked: '' });
    expect(joinBody(body, MARK)).toBe('Frei.\n\n[Ab hier gesperrt]');
  });

  it('keeps a second mark as text (F-42)', () => {
    expect(splitBody(`a ${MARK} b ${MARK} c`, MARK)).toEqual({ free: 'a', locked: `b ${MARK} c` });
  });

  it('restores what it splits', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (free, locked) => {
        const body = { free: normalizeBody(free), locked: normalizeBody(locked) };
        fc.pre(!body.free.includes(MARK) && !body.locked.includes(MARK));
        const again = splitBody(joinBody(body, MARK), MARK);
        expect(wholeBody(again)).toBe(wholeBody(body));
      }),
    );
  });

  it('wants a few sentences in a text post only', () => {
    const empty = { free: '', locked: '' };
    expect(postBodyProblem(empty, 'text')).toBe('empty');
    expect(postBodyProblem(empty, 'image')).toBeNull();
    expect(postBodyProblem({ free: 'a'.repeat(4000), locked: 'b'.repeat(4000) }, 'text')).toBe(
      null,
    );
    expect(postBodyProblem({ free: 'a'.repeat(4000), locked: 'b'.repeat(4001) }, 'text')).toBe(
      'too_long',
    );
  });
});

describe('media, polls and links', () => {
  it('counts the files of each kind', () => {
    expect(postMediaProblem('text', 0)).toBeNull();
    expect(postMediaProblem('text', 1)).toBe('too_many');
    expect(postMediaProblem('image', 0)).toBe('too_few');
    expect(postMediaProblem('image', 20)).toBeNull();
    expect(postMediaProblem('image', 21)).toBe('too_many');
    expect(postMediaProblem('video', 2)).toBe('too_many');
    expect(postMediaProblem('audio', 1)).toBeNull();
    expect(postMediaProblem('file', 0)).toBe('too_few');
  });

  it('reads and checks poll options', () => {
    expect(pollOptionsFromText(' Ja \n\n  Nein  \r\nVielleicht später ')).toEqual([
      'Ja',
      'Nein',
      'Vielleicht später',
    ]);
    expect(pollOptionsProblem(['Ja'])).toBe('too_few');
    expect(pollOptionsProblem(['Ja', 'Nein'])).toBeNull();
    expect(pollOptionsProblem(Array.from({ length: 11 }, (_, i) => `Option ${i}`))).toBe(
      'too_many',
    );
    expect(pollOptionsProblem(['Ja', 'x'.repeat(101)])).toBe('too_long');
    expect(pollOptionsProblem(['Ja', 'ja'])).toBe('repeated');
    expect(pollOptionsProblem(['Ja', ' Nein'])).toBe('invalid');
  });

  it('takes web addresses only', () => {
    expect(linkUrlProblem('')).toBe('empty');
    expect(linkUrlProblem('example.com')).toBe('invalid');
    expect(linkUrlProblem('javascript:alert(1)')).toBe('invalid');
    expect(linkUrlProblem('ftp://example.com/a')).toBe('invalid');
    expect(linkUrlProblem('https://user:pw@example.com')).toBe('invalid');
    expect(linkUrlProblem(`https://example.com/${'a'.repeat(2048)}`)).toBe('too_long');
    expect(linkUrlProblem(' https://example.com/mix ')).toBeNull();
    expect(normalizeLinkUrl(' HTTPS://Example.com/mix ')).toBe('https://example.com/mix');
  });
});

describe('who may read', () => {
  const offers = { paidTierIds: [A, B], freeTier: true };
  const publishAt = at('2026-12-11T10:00:00Z');

  it('accepts the choices of the template', () => {
    expect(postAccessProblem(choice({ audience: 'public' }), offers, publishAt)).toBeNull();
    expect(postAccessProblem(choice({ audience: 'members' }), offers, publishAt)).toBeNull();
    expect(
      postAccessProblem(choice({ audience: 'members', single: true }), offers, publishAt),
    ).toBeNull();
    expect(postAccessProblem(choice({ audience: 'purchase' }), offers, publishAt)).toBeNull();
  });

  it('needs a tier for members, as the template says «Lege zuerst eine Stufe an.»', () => {
    const none = { paidTierIds: [], freeTier: false };
    expect(postAccessProblem(choice({ audience: 'members' }), none, publishAt)).toBe('no_tiers');
    expect(postAccessProblem(choice({ audience: 'followers' }), none, publishAt)).toBe('no_tiers');
    expect(
      postAccessProblem(
        choice({ audience: 'followers' }),
        { paidTierIds: [], freeTier: true },
        publishAt,
      ),
    ).toBeNull();
  });

  it('checks chosen tiers', () => {
    expect(postAccessProblem(choice({ audience: 'tiers' }), offers, publishAt)).toBe('no_tiers');
    expect(
      postAccessProblem(choice({ audience: 'tiers', tierIds: [B] }), offers, publishAt),
    ).toBeNull();
    const unknown = '0190a6b0-0000-7000-8000-0000000000ff';
    expect(
      postAccessProblem(choice({ audience: 'tiers', tierIds: [unknown] }), offers, publishAt),
    ).toBe('no_tiers');
    expect(
      postAccessProblem(choice({ audience: 'tiers', tierIds: [A, A] }), offers, publishAt),
    ).toBe('no_tiers');
    expect(
      postAccessProblem(choice({ audience: 'members', tierIds: [A] }), offers, publishAt),
    ).toBe('tiers_not_allowed');
  });

  it('sells singly only what is not public or sold anyway', () => {
    expect(postAccessProblem(choice({ single: true }), offers, publishAt)).toBe(
      'single_not_allowed',
    );
    expect(
      postAccessProblem(choice({ audience: 'purchase', single: true }), offers, publishAt),
    ).toBe('single_not_allowed');
    expect(sellsSingly({ audience: 'purchase', single: false })).toBe(true);
    expect(sellsSingly({ audience: 'members', single: true })).toBe(true);
    expect(sellsSingly({ audience: 'members', single: false })).toBe(false);
  });

  it('opens later only to a wider audience, after the publication', () => {
    const later = (audience: 'public' | 'followers' | 'members', from: string) =>
      choice({ audience: 'tiers', tierIds: [B], later: { audience, from: at(from) } });
    expect(postAccessProblem(later('members', '2026-12-18T10:00:00Z'), offers, publishAt)).toBe(
      null,
    );
    expect(
      postAccessProblem(
        choice({ audience: 'members', later: { audience: 'members', from: at('2026-12-18') } }),
        offers,
        publishAt,
      ),
    ).toBe('later_not_wider');
    expect(postAccessProblem(later('public', '2026-12-11T10:00:00Z'), offers, publishAt)).toBe(
      'later_too_early',
    );
    expect(widerAudiences('purchase')).toEqual(['members', 'followers', 'public']);
    expect(widerAudiences('tiers')).toEqual(['members', 'followers', 'public']);
    expect(widerAudiences('members')).toEqual(['followers', 'public']);
    expect(widerAudiences('followers')).toEqual(['public']);
    expect(widerAudiences('public')).toEqual([]);
  });

  it('stores rules and reads the choice back', () => {
    const choices: PostAccessChoice[] = [
      choice({ audience: 'public' }),
      choice({ audience: 'followers', single: true }),
      choice({ audience: 'members' }),
      choice({ audience: 'tiers', tierIds: [B], single: true }),
      choice({ audience: 'purchase' }),
      choice({
        audience: 'tiers',
        tierIds: [A, B],
        later: { audience: 'public', from: at('2026-12-20T00:00:00Z') },
      }),
    ];
    for (const each of choices) expect(choiceFromRules(postRules(each))).toEqual(each);
    expect(postRules(choice({ audience: 'members', single: true }))).toEqual([
      { kind: 'members', tierIds: [], availableFrom: null },
      { kind: 'purchase', tierIds: [], availableFrom: null },
    ]);
  });

  it('decides with the rules in force and the tiers there are now', () => {
    const rules: PostRule[] = [
      { kind: 'tiers', tierIds: [B], availableFrom: null },
      { kind: 'purchase', tierIds: [], availableFrom: null },
      { kind: 'members', tierIds: [], availableFrom: at('2026-12-18T00:00:00Z') },
    ];
    expect(rulesInForce(rules, [A, B], at('2026-12-12T00:00:00Z'), null)).toEqual([
      { kind: 'tiers', tierIds: [B] },
      { kind: 'purchase' },
    ]);
    expect(rulesInForce(rules, [A, B], at('2026-12-18T00:00:00Z'), null)).toEqual([
      { kind: 'tiers', tierIds: [B] },
      { kind: 'purchase' },
      { kind: 'tiers', tierIds: [A, B] },
    ]);
    // A deleted tier opens nothing.
    expect(rulesInForce(rules, [A], at('2026-12-12T00:00:00Z'), null)).toEqual([
      { kind: 'purchase' },
    ]);
    expect(
      rulesInForce([{ kind: 'members', tierIds: [], availableFrom: null }], [], at('2026'), null),
    ).toEqual([]);
    expect(
      rulesInForce(
        [
          { kind: 'public', tierIds: [], availableFrom: null },
          { kind: 'followers', tierIds: [], availableFrom: null },
        ],
        [],
        at('2026'),
        null,
      ),
    ).toEqual([{ kind: 'public' }, { kind: 'followers' }]);
  });

  describe('early access (V-10, image 6 of 16.12.2026)', () => {
    const C = '0190a6b0-0000-7000-8000-00000000000c';
    const three = { paidTierIds: [A, B, C], freeTier: true };

    it('is for a part of the tiers the post is for, for a time on the list', () => {
      const early = (hours: number, tierIds: string[]) => ({
        tierIds,
        hours: hours as 48,
      });
      // «Ab Stufe A» with early access for B and C.
      const fromA = (tierIds: string[], hours = 48) =>
        choice({ audience: 'tiers', tierIds: [A, B, C], early: early(hours, tierIds) });
      expect(postAccessProblem(fromA([B, C]), three, publishAt)).toBeNull();
      expect(postAccessProblem(fromA([B, C], 5), three, publishAt)).toBe('early_hours');
      expect(postAccessProblem(fromA([]), three, publishAt)).toBe('early_no_tiers');
      expect(postAccessProblem(fromA([B, B]), three, publishAt)).toBe('early_no_tiers');
      expect(
        postAccessProblem(fromA(['0190a6b0-0000-7000-8000-0000000000ff']), three, publishAt),
      ).toBe('early_no_tiers');
      expect(postAccessProblem(fromA([A, B, C]), three, publishAt)).toBe('early_not_narrower');
      expect(
        postAccessProblem(
          choice({ audience: 'tiers', tierIds: [B, C], early: early(48, [A]) }),
          three,
          publishAt,
        ),
      ).toBe('early_not_narrower');
      // Every paid tier for members: early access for fewer of them.
      expect(
        postAccessProblem(choice({ audience: 'members', early: early(24, [C]) }), three, publishAt),
      ).toBeNull();
      expect(
        postAccessProblem(
          choice({ audience: 'members', early: early(24, [A, B, C]) }),
          three,
          publishAt,
        ),
      ).toBe('early_not_narrower');
      // Followers: early access for members.
      expect(
        postAccessProblem(
          choice({ audience: 'followers', early: early(168, [A, B, C]) }),
          three,
          publishAt,
        ),
      ).toBeNull();
      for (const audience of ['public', 'purchase'] as const) {
        expect(
          postAccessProblem(choice({ audience, early: early(48, [C]) }), three, publishAt),
        ).toBe('early_not_allowed');
      }
      expect(isEarlyHours(48)).toBe(true);
      expect(isEarlyHours(47)).toBe(false);
    });

    it('stores the early tiers now and the audience some hours later', () => {
      const withEarly = choice({
        audience: 'tiers',
        tierIds: [A, B, C],
        single: true,
        early: { tierIds: [B, C], hours: 48 },
      });
      const rules = postRules(withEarly);
      expect(rules).toEqual([
        { kind: 'tiers', tierIds: [B, C], availableFrom: null },
        { kind: 'tiers', tierIds: [A, B, C], availableFrom: null, afterHours: 48 },
        { kind: 'purchase', tierIds: [], availableFrom: null },
      ]);
      expect(choiceFromRules(rules)).toEqual(withEarly);
      const both = choice({
        audience: 'followers',
        early: { tierIds: [A], hours: 24 },
        later: { audience: 'public', from: at('2026-12-30T00:00:00Z') },
      });
      expect(choiceFromRules(postRules(both))).toEqual(both);
      const members = choice({ audience: 'members', early: { tierIds: [C], hours: 12 } });
      expect(choiceFromRules(postRules(members))).toEqual(members);
    });

    it('opens to the audience once the hours after the publication are over', () => {
      const rules = postRules(
        choice({ audience: 'tiers', tierIds: [A, B], early: { tierIds: [B], hours: 48 } }),
      );
      const published = at('2026-12-18T10:00:00Z');
      expect(rulesInForce(rules, [A, B], at('2026-12-19T10:00:00Z'), published)).toEqual([
        { kind: 'tiers', tierIds: [B] },
      ]);
      expect(rulesInForce(rules, [A, B], at('2026-12-20T10:00:00Z'), published)).toEqual([
        { kind: 'tiers', tierIds: [B] },
        { kind: 'tiers', tierIds: [A, B] },
      ]);
      // Not live yet: the delayed rule waits.
      expect(rulesInForce(rules, [A, B], at('2027-01-01'), null)).toEqual([
        { kind: 'tiers', tierIds: [B] },
      ]);
      expect(earlyAccessEnds(rules, published, at('2026-12-19T10:00:00Z'))).toEqual(
        at('2026-12-20T10:00:00Z'),
      );
      expect(earlyAccessEnds(rules, published, at('2026-12-20T10:00:00Z'))).toBeNull();
      expect(earlyAccessEnds(rules, null, at('2026-12-19'))).toBeNull();
      expect(
        earlyAccessEnds(postRules(choice({ audience: 'members' })), published, published),
      ).toBeNull();
    });

    it('keeps a post with early access among the posts that need tiers', () => {
      const rules = postRules(
        choice({ audience: 'followers', early: { tierIds: [A], hours: 24 } }),
      );
      expect(needsTiers(rules, { paidTierIds: [], freeTier: true })).toBe(false);
      expect(needsTiers(rules, { paidTierIds: [], freeTier: false })).toBe(true);
    });
  });

  it('knows which posts lose their readers with the last tier, as the template', () => {
    const none = { paidTierIds: [], freeTier: false };
    const members: PostRule = { kind: 'members', tierIds: [], availableFrom: null };
    const purchase: PostRule = { kind: 'purchase', tierIds: [], availableFrom: null };
    expect(needsTiers([members], none)).toBe(true);
    expect(needsTiers([members], { paidTierIds: [A], freeTier: false })).toBe(false);
    // Template: a members post sold singly becomes a draft as well.
    expect(needsTiers([members, purchase], none)).toBe(true);
    expect(needsTiers([purchase], none)).toBe(false);
    expect(needsTiers([{ kind: 'tiers', tierIds: [B], availableFrom: null }], none)).toBe(true);
    expect(
      needsTiers([{ kind: 'tiers', tierIds: [B], availableFrom: null }], {
        paidTierIds: [B],
        freeTier: false,
      }),
    ).toBe(false);
    expect(needsTiers([{ kind: 'public', tierIds: [], availableFrom: null }], none)).toBe(false);
    expect(needsTiers([{ kind: 'followers', tierIds: [], availableFrom: null }], none)).toBe(true);
    expect(
      needsTiers([{ kind: 'followers', tierIds: [], availableFrom: null }], {
        paidTierIds: [],
        freeTier: true,
      }),
    ).toBe(false);
    // A rule that opens the post later keeps it readable.
    expect(
      needsTiers([members, { kind: 'public', tierIds: [], availableFrom: at('2027-01-01') }], none),
    ).toBe(false);
  });
});

describe('publication', () => {
  const now = at('2026-12-11T10:00:00Z');

  it('schedules into the future, at most a year ahead', () => {
    expect(scheduleProblem(now, now)).toBe('in_past');
    expect(scheduleProblem(at('2026-12-11T10:01:00Z'), now)).toBeNull();
    expect(scheduleProblem(at('2027-12-11T10:00:00Z'), now)).toBeNull();
    expect(scheduleProblem(at('2027-12-11T10:00:01Z'), now)).toBe('too_far');
  });

  it('shows published and due posts only', () => {
    expect(isLive({ status: 'draft', publishAt: null }, now)).toBe(false);
    expect(isLive({ status: 'published', publishAt: null }, now)).toBe(true);
    expect(isLive({ status: 'scheduled', publishAt: at('2026-12-11T10:00:00Z') }, now)).toBe(true);
    expect(isLive({ status: 'scheduled', publishAt: at('2026-12-11T10:00:01Z') }, now)).toBe(false);
    expect(isLive({ status: 'scheduled', publishAt: null }, now)).toBe(false);
  });
});
