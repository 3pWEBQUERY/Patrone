import { describe, expect, it } from 'vitest';
import {
  filterHits,
  filterWordsProblem,
  FORUM_FILTER_WORD_MAX_LENGTH,
  FORUM_FILTER_WORDS_MAX,
  forumHoldReason,
  forumMuteUntil,
  forumRestraintOf,
  FORUM_MUTE_DAYS,
  isForumMuteDays,
  normalizeFilterWords,
  isForumReportGround,
  FORUM_DESCRIPTION_MAX_LENGTH,
  FORUM_LABEL_MAX_LENGTH,
  FORUM_NAME_MAX_LENGTH,
  FORUM_RULE_MAX_LENGTH,
  FORUM_RULES_MAX,
  forumLabelProblem,
  forumRulesProblem,
  mayChooseAnswer,
  mentionParts,
  mentionsName,
  normalizeForumLabel,
  normalizeForumRules,
  OPEN_FORUM,
  REPLY_DEPTH_MAX,
  REPLY_MAX_LENGTH,
  TOPIC_BODY_MAX_LENGTH,
  TOPIC_IMAGES_MAX,
  TOPIC_TITLE_MAX_LENGTH,
  bestSince,
  controversy,
  forumAccessProblem,
  forumDescriptionProblem,
  forumGateRules,
  forumNameProblem,
  isBestPeriod,
  isForumAudience,
  isForumLocked,
  isReplyOrder,
  isTopicKind,
  isTopicOrder,
  isVoteValue,
  normalizeForumDescription,
  normalizeForumName,
  normalizeReply,
  normalizeTopicBody,
  normalizeTopicTitle,
  popularRank,
  replyDepth,
  replyProblem,
  topicBodyProblem,
  topicImagesProblem,
  topicTitleProblem,
  voteScore,
  type ForumAccess,
  type ForumGate,
} from './forum';

const gate = (audience: ForumGate['audience'], tierIds: string[] = []): ForumGate => ({
  audience,
  tierIds,
});
const access = (read: ForumGate, start: ForumGate, reply: ForumGate): ForumAccess => ({
  read,
  start,
  reply,
});

describe('areas (FO-1)', () => {
  it('keeps the name on one line and asks for 1 to 60 characters', () => {
    expect(normalizeForumName('  Fragen \n an  Mira ')).toBe('Fragen an Mira');
    expect(forumNameProblem(' \n ')).toBe('empty');
    expect(forumNameProblem('x'.repeat(FORUM_NAME_MAX_LENGTH))).toBeNull();
    expect(forumNameProblem('x'.repeat(FORUM_NAME_MAX_LENGTH + 1))).toBe('too_long');
    expect(forumNameProblem('🎸'.repeat(FORUM_NAME_MAX_LENGTH))).toBeNull();
  });

  it('lets the description be empty, on one line, up to 300 characters', () => {
    expect(normalizeForumDescription(' Was  du\nwissen willst ')).toBe('Was du wissen willst');
    expect(forumDescriptionProblem('')).toBeNull();
    expect(forumDescriptionProblem('x'.repeat(FORUM_DESCRIPTION_MAX_LENGTH))).toBeNull();
    expect(forumDescriptionProblem('x'.repeat(FORUM_DESCRIPTION_MAX_LENGTH + 1))).toBe('too_long');
  });
});

describe('who may read, start and answer (FO-2)', () => {
  const paid = ['t1', 't2'];

  it('knows its audiences', () => {
    expect(isForumAudience('members')).toBe(true);
    expect(isForumAudience('anyone')).toBe(false);
  });

  it('accepts the open default and narrower writing', () => {
    expect(forumAccessProblem(OPEN_FORUM, paid)).toBeNull();
    expect(
      forumAccessProblem(access(gate('followers'), gate('members'), gate('tiers', ['t2'])), paid),
    ).toBeNull();
    expect(
      forumAccessProblem(
        access(gate('tiers', ['t1', 't2']), gate('tiers', ['t1']), gate('tiers', ['t2', 't1'])),
        paid,
      ),
    ).toBeNull();
    // Everyone signed in may write where everyone reads.
    expect(
      forumAccessProblem(access(gate('public'), gate('public'), gate('public')), []),
    ).toBeNull();
  });

  it('never opens writing to more people than reading', () => {
    expect(
      forumAccessProblem(access(gate('members'), gate('followers'), gate('members')), paid),
    ).toBe('wider_than_read');
    expect(
      forumAccessProblem(access(gate('followers'), gate('followers'), gate('public')), paid),
    ).toBe('wider_than_read');
    expect(
      forumAccessProblem(
        access(gate('tiers', ['t1']), gate('tiers', ['t1']), gate('tiers', ['t2'])),
        paid,
      ),
    ).toBe('wider_than_read');
    // Some tiers do not cover all members.
    expect(
      forumAccessProblem(
        access(gate('tiers', ['t1']), gate('members'), gate('tiers', ['t1'])),
        paid,
      ),
    ).toBe('wider_than_read');
  });

  it('asks for paid tiers of the page where tiers are chosen', () => {
    expect(forumAccessProblem(access(gate('tiers'), gate('tiers'), gate('tiers')), paid)).toBe(
      'tiers_missing',
    );
    expect(
      forumAccessProblem(
        access(gate('tiers', ['t1', 't1']), gate('tiers', ['t1']), gate('tiers', ['t1'])),
        paid,
      ),
    ).toBe('tiers_missing');
    expect(
      forumAccessProblem(
        access(gate('tiers', ['tx']), gate('tiers', ['tx']), gate('tiers', ['tx'])),
        paid,
      ),
    ).toBe('tier_unknown');
    expect(
      forumAccessProblem(
        access(gate('public', ['t1']), gate('followers'), gate('followers')),
        paid,
      ),
    ).toBe('tiers_unexpected');
  });

  it('has no members on a page without a paid tier', () => {
    expect(forumAccessProblem(access(gate('members'), gate('members'), gate('members')), [])).toBe(
      'no_paid_tier',
    );
    expect(
      forumAccessProblem(
        access(gate('tiers', ['t1']), gate('tiers', ['t1']), gate('tiers', ['t1'])),
        [],
      ),
    ).toBe('no_paid_tier');
  });

  it('turns each audience into the rules of the one access check', () => {
    expect(forumGateRules(gate('public'), paid)).toEqual([{ kind: 'public' }]);
    expect(forumGateRules(gate('followers'), paid)).toEqual([{ kind: 'followers' }]);
    expect(forumGateRules(gate('members'), paid)).toEqual([{ kind: 'tiers', tierIds: paid }]);
    expect(forumGateRules(gate('members'), [])).toEqual([]);
    expect(forumGateRules(gate('tiers', ['t2']), paid)).toEqual([
      { kind: 'tiers', tierIds: ['t2'] },
    ]);
    expect(forumGateRules(gate('tiers'), paid)).toEqual([]);
  });

  it('shows a lock where not everyone may read', () => {
    expect(isForumLocked(OPEN_FORUM)).toBe(false);
    expect(isForumLocked(access(gate('followers'), gate('followers'), gate('followers')))).toBe(
      true,
    );
  });
});

describe('topics (FO-3)', () => {
  it('knows its kinds; videos wait for the video service', () => {
    expect(isTopicKind('poll')).toBe(true);
    expect(isTopicKind('video')).toBe(false);
  });

  it('asks for a title of one line, as a post', () => {
    expect(normalizeTopicTitle('  Licht  für\nkleine Zimmer ')).toBe('Licht für kleine Zimmer');
    expect(topicTitleProblem('  ')).toBe('empty');
    expect(topicTitleProblem('x'.repeat(TOPIC_TITLE_MAX_LENGTH))).toBeNull();
    expect(topicTitleProblem('x'.repeat(TOPIC_TITLE_MAX_LENGTH + 1))).toBe('too_long');
  });

  it('needs a text only for a text topic', () => {
    expect(normalizeTopicBody(' Hallo\r\n\r\n\r\nDu ')).toBe('Hallo\n\nDu');
    expect(topicBodyProblem('text', ' ')).toBe('empty');
    expect(topicBodyProblem('image', ' ')).toBeNull();
    expect(topicBodyProblem('poll', 'x'.repeat(TOPIC_BODY_MAX_LENGTH))).toBeNull();
    expect(topicBodyProblem('link', 'x'.repeat(TOPIC_BODY_MAX_LENGTH + 1))).toBe('too_long');
  });

  it('takes 1 to 10 pictures, and only on a picture topic', () => {
    expect(topicImagesProblem('image', 0)).toBe('too_few');
    expect(topicImagesProblem('image', 1)).toBeNull();
    expect(topicImagesProblem('image', TOPIC_IMAGES_MAX)).toBeNull();
    expect(topicImagesProblem('image', TOPIC_IMAGES_MAX + 1)).toBe('too_many');
    expect(topicImagesProblem('text', 0)).toBeNull();
    expect(topicImagesProblem('poll', 1)).toBe('too_many');
  });
});

describe('answers (FO-5)', () => {
  it('asks for 1 to 2000 characters, as a comment', () => {
    expect(normalizeReply(' Danke!\r\n ')).toBe('Danke!');
    expect(replyProblem(' \n')).toBe('empty');
    expect(replyProblem('x'.repeat(REPLY_MAX_LENGTH))).toBeNull();
    expect(replyProblem('x'.repeat(REPLY_MAX_LENGTH + 1))).toBe('too_long');
  });

  it('nests answers down to the deepest level', () => {
    expect(replyDepth(null)).toBe(0);
    expect(replyDepth(0)).toBe(1);
    expect(replyDepth(REPLY_DEPTH_MAX - 1)).toBe(REPLY_DEPTH_MAX);
    expect(replyDepth(REPLY_DEPTH_MAX)).toBeNull();
  });
});

describe('votes (FO-4)', () => {
  it('counts up or down, one each', () => {
    expect(isVoteValue(1)).toBe(true);
    expect(isVoteValue(-1)).toBe(true);
    expect(isVoteValue(0)).toBe(false);
    expect(isVoteValue(2)).toBe(false);
    expect(voteScore({ up: 250, down: 2 })).toBe(248);
  });
});

describe('order (FO-6)', () => {
  const now = new Date('2026-12-18T12:00:00Z');

  it('knows its orders and periods', () => {
    expect(isTopicOrder('unanswered')).toBe(true);
    expect(isTopicOrder('hot')).toBe(false);
    expect(isBestPeriod('week')).toBe(true);
    expect(isBestPeriod('year')).toBe(false);
    expect(isReplyOrder('old')).toBe(true);
    expect(isReplyOrder('top')).toBe(false);
  });

  it('counts «Beste» over a day, a week, a month or all of it', () => {
    expect(bestSince(now, 'day')).toEqual(new Date('2026-12-17T12:00:00Z'));
    expect(bestSince(now, 'week')).toEqual(new Date('2026-12-11T12:00:00Z'));
    expect(bestSince(now, 'month')).toEqual(new Date('2026-11-18T12:00:00Z'));
    expect(bestSince(now, 'all')).toBeNull();
  });

  it('weighs votes against age for «Beliebt»', () => {
    const older = new Date(now.getTime() - 45_000_000);
    // Ten times the votes make up for 12.5 hours.
    expect(popularRank({ up: 100, down: 0 }, older)).toBeCloseTo(
      popularRank({ up: 10, down: 0 }, now),
    );
    expect(popularRank({ up: 5, down: 0 }, now)).toBeGreaterThan(
      popularRank({ up: 5, down: 0 }, older),
    );
    expect(popularRank({ up: 0, down: 10 }, now)).toBeLessThan(
      popularRank({ up: 0, down: 0 }, now),
    );
    expect(popularRank({ up: 1, down: 0 }, now)).toBe(popularRank({ up: 0, down: 0 }, now));
  });

  it('finds the most even, most voted topics for «Umstritten»', () => {
    expect(controversy({ up: 10, down: 0 })).toBe(0);
    expect(controversy({ up: 0, down: 3 })).toBe(0);
    expect(controversy({ up: 50, down: 50 })).toBe(100);
    expect(controversy({ up: 10, down: 10 })).toBeGreaterThan(controversy({ up: 18, down: 2 }));
    expect(controversy({ up: 2, down: 4 })).toBeCloseTo(6 ** 0.5);
  });
});

describe('labels, rules and answers (FO-7, FO-8; F-94, F-95)', () => {
  it('keeps a label on one line, short, and once per page whatever the case', () => {
    expect(normalizeForumLabel('  Zeig  deine\nArbeit ')).toBe('Zeig deine Arbeit');
    expect(forumLabelProblem(' ', [])).toBe('empty');
    expect(forumLabelProblem('x'.repeat(FORUM_LABEL_MAX_LENGTH), [])).toBeNull();
    expect(forumLabelProblem('x'.repeat(FORUM_LABEL_MAX_LENGTH + 1), [])).toBe('too_long');
    expect(forumLabelProblem('🎨'.repeat(FORUM_LABEL_MAX_LENGTH), [])).toBeNull();
    expect(forumLabelProblem(' frage ', ['Feedback', 'Frage'])).toBe('taken');
    expect(forumLabelProblem('Fragen', ['Frage'])).toBeNull();
  });

  it('keeps up to 10 rules of one line each, and leaves out empty ones', () => {
    expect(normalizeForumRules([' Bleib  freundlich. ', '', '  ', 'Keine\nWerbung.'])).toEqual([
      'Bleib freundlich.',
      'Keine Werbung.',
    ]);
    expect(forumRulesProblem([])).toBeNull();
    expect(forumRulesProblem(Array.from({ length: FORUM_RULES_MAX }, () => 'Regel'))).toBeNull();
    expect(forumRulesProblem(Array.from({ length: FORUM_RULES_MAX + 1 }, () => 'Regel'))).toBe(
      'too_many',
    );
    // Empty lines do not count.
    expect(
      forumRulesProblem([...Array.from({ length: FORUM_RULES_MAX }, () => 'Regel'), ' ']),
    ).toBeNull();
    expect(forumRulesProblem(['x'.repeat(FORUM_RULE_MAX_LENGTH)])).toBeNull();
    expect(forumRulesProblem(['x'.repeat(FORUM_RULE_MAX_LENGTH + 1)])).toBe('too_long');
  });

  it('lets whoever started the topic and the team choose its answer', () => {
    expect(mayChooseAnswer({ team: false, isAuthor: true })).toBe(true);
    expect(mayChooseAnswer({ team: true, isAuthor: false })).toBe(true);
    expect(mayChooseAnswer({ team: false, isAuthor: false })).toBe(false);
  });
});

describe('reports in the forum (F-95 point 1)', () => {
  it('knows the two grounds: the rules of the page and illegal content', () => {
    expect(isForumReportGround('rules')).toBe(true);
    expect(isForumReportGround('illegal')).toBe(true);
    expect(isForumReportGround('harassment')).toBe(false);
  });
});

describe('held back for the team (F-95 points 2 and 3)', () => {
  it('keeps the word list as typed, one line each, without empties and repeats', () => {
    expect(normalizeFilterWords(['  Werbung ', '', 'werbung', 'Gratis\n Geld', 'WERBUNG'])).toEqual(
      ['Werbung', 'Gratis Geld'],
    );
    expect(normalizeFilterWords(['Straße', 'strasse'])).toEqual(['Straße']);
  });

  it('refuses too many, too long and entries without letters or digits', () => {
    expect(filterWordsProblem([])).toBeNull();
    expect(filterWordsProblem(['Werbung', 'f*ck'])).toBeNull();
    const many = Array.from({ length: FORUM_FILTER_WORDS_MAX }, (_, index) => `wort${index}`);
    expect(filterWordsProblem(many)).toBeNull();
    expect(filterWordsProblem([...many, 'noch eins'])).toBe('too_many');
    expect(filterWordsProblem(['a'.repeat(FORUM_FILTER_WORD_MAX_LENGTH)])).toBeNull();
    expect(filterWordsProblem(['a'.repeat(FORUM_FILTER_WORD_MAX_LENGTH + 1)])).toBe('too_long');
    expect(filterWordsProblem(['!!!'])).toBe('not_a_word');
  });

  it('finds whole words whatever the case, and several words in a row', () => {
    const words = ['Werbung', 'gratis Geld', 'Straße', 'f*ck'];
    expect(filterHits(['Keine WERBUNG!'], words)).toEqual(['Werbung']);
    expect(filterHits(['Werbungen sind ok'], words)).toEqual([]);
    expect(filterHits(['Hier gibt es Gratis   Geld.'], words)).toEqual(['gratis Geld']);
    expect(filterHits(['Gratis, viel Geld'], words)).toEqual([]);
    expect(filterHits(['Titel', 'in der STRASSE'], words)).toEqual(['Straße']);
    expect(filterHits(['so ein F-CK'], words)).toEqual(['f*ck']);
    expect(filterHits(['Ｗｅｒｂｕｎｇ'], words)).toEqual(['Werbung']);
    expect(filterHits(['Werbung'], ['', '?'])).toEqual([]);
    expect(filterHits([], words)).toEqual([]);
  });

  it('holds what has a word of the filter, or the first post of a person', () => {
    const base = {
      team: false,
      filter: true,
      words: ['Werbung'],
      texts: ['Hallo'],
      firstPostReview: true,
      shownBefore: true,
    };
    expect(forumHoldReason(base)).toBeNull();
    expect(forumHoldReason({ ...base, texts: ['Werbung hier'] })).toBe('filter');
    expect(forumHoldReason({ ...base, filter: false, texts: ['Werbung hier'] })).toBeNull();
    expect(forumHoldReason({ ...base, shownBefore: false })).toBe('first_post');
    expect(forumHoldReason({ ...base, shownBefore: false, firstPostReview: false })).toBeNull();
    // The filter comes first, as it names the words.
    expect(forumHoldReason({ ...base, shownBefore: false, texts: ['Werbung'] })).toBe('filter');
    // What the team writes never waits.
    expect(
      forumHoldReason({ ...base, team: true, shownBefore: false, texts: ['Werbung'] }),
    ).toBeNull();
  });
});

describe('kept out of the forum (F-95 point 4)', () => {
  const now = new Date('2026-12-18T12:00:00.000Z');

  it('mutes for 1, 7 or 30 days of 24 hours, and no other number', () => {
    expect(FORUM_MUTE_DAYS).toEqual([1, 7, 30]);
    expect([1, 7, 30, 0, 2, 31, -1, 1.5].map(isForumMuteDays)).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(forumMuteUntil(now, 1).toISOString()).toBe('2026-12-19T12:00:00.000Z');
    expect(forumMuteUntil(now, 7).toISOString()).toBe('2026-12-25T12:00:00.000Z');
    expect(forumMuteUntil(now, 30).toISOString()).toBe('2027-01-17T12:00:00.000Z');
  });

  it('keeps out by the block first, by a mute only until its end', () => {
    const later = new Date('2026-12-19T12:00:00.000Z');
    expect(forumRestraintOf({ blocked: false, mutedUntil: null }, now)).toBeNull();
    expect(forumRestraintOf({ blocked: true, mutedUntil: later }, now)).toEqual({
      kind: 'blocked',
    });
    expect(forumRestraintOf({ blocked: false, mutedUntil: later }, now)).toEqual({
      kind: 'muted',
      until: later,
    });
    // Over at its very end.
    expect(forumRestraintOf({ blocked: false, mutedUntil: now }, now)).toBeNull();
    expect(forumRestraintOf({ blocked: false, mutedUntil: later }, later)).toBeNull();
  });
});

describe('mentions with «@» (FO-11, F-96 point 4)', () => {
  it('finds a name only as a whole, after «@»', () => {
    expect(mentionsName('Hallo @Anna!', 'Anna')).toBe(true);
    expect(mentionsName('@Anna', 'Anna')).toBe(true);
    expect(mentionsName('(@Anna Muster), danke', 'Anna Muster')).toBe(true);
    expect(mentionsName('Hallo @Annalena', 'Anna')).toBe(false);
    expect(mentionsName('mail@Anna', 'Anna')).toBe(false);
    expect(mentionsName('Hallo Anna', 'Anna')).toBe(false);
    expect(mentionsName('Hallo @anna', 'Anna')).toBe(false);
    expect(mentionsName('Hallo @', '')).toBe(false);
    // Found later in the text, past a near miss.
    expect(mentionsName('@Annalena und @Anna', 'Anna')).toBe(true);
  });

  it('parts a text so that the mentions stand apart, the longest name first', () => {
    expect(mentionParts('Danke @Anna Muster und @Anna!', ['Anna', 'Anna Muster'])).toEqual([
      { text: 'Danke ', mention: false },
      { text: '@Anna Muster', mention: true },
      { text: ' und ', mention: false },
      { text: '@Anna', mention: true },
      { text: '!', mention: false },
    ]);
    expect(mentionParts('@Ben', ['Ben', 'Ben'])).toEqual([{ text: '@Ben', mention: true }]);
    expect(mentionParts('Ohne Namen', ['Ben'])).toEqual([{ text: 'Ohne Namen', mention: false }]);
    expect(mentionParts('', ['Ben'])).toEqual([]);
  });
});
