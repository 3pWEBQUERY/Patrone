import { describe, expect, it } from 'vitest';
import {
  cardRules,
  DEFAULT_GLASS,
  effectiveGlass,
  GLASS_TEXT_MAX_LENGTH,
  glassTextProblem,
  glassView,
  isBlurVariant,
  isGlassStrength,
  isPostVisibility,
  type GlassSettings,
} from './glass';

const all: GlassSettings = DEFAULT_GLASS;
const none: GlassSettings = {
  strength: 3,
  showTitle: false,
  showDate: false,
  showMediaCount: false,
  showDuration: false,
  showFileDetails: false,
  showCommentCount: false,
  text: '',
  teaser: 'long',
};

describe('settings (M-7)', () => {
  it('knows three strengths and three visibilities', () => {
    expect([0, 1, 2, 3, 4].filter(isGlassStrength)).toEqual([1, 2, 3]);
    expect(['glass', 'title', 'hidden', 'blur'].filter(isPostVisibility)).toEqual([
      'glass',
      'title',
      'hidden',
    ]);
  });

  it('starts with everything visible at the middle strength', () => {
    expect(DEFAULT_GLASS).toEqual({
      strength: 2,
      showTitle: true,
      showDate: true,
      showMediaCount: true,
      showDuration: true,
      showFileDetails: true,
      showCommentCount: true,
      text: '',
      teaser: 'none',
    });
  });

  it('keeps the own text to one line of at most 120 characters', () => {
    expect(glassTextProblem('')).toBeNull();
    expect(glassTextProblem('x'.repeat(GLASS_TEXT_MAX_LENGTH))).toBeNull();
    expect(glassTextProblem(` ${'x'.repeat(GLASS_TEXT_MAX_LENGTH)}  `)).toBeNull();
    expect(glassTextProblem('x'.repeat(GLASS_TEXT_MAX_LENGTH + 1))).toBe('too_long');
    // Characters, not code units.
    expect(glassTextProblem('🎧'.repeat(GLASS_TEXT_MAX_LENGTH))).toBeNull();
  });

  it('takes a post’s own settings over those of its page', () => {
    expect(effectiveGlass(all, null)).toBe(all);
    expect(effectiveGlass(all, none)).toBe(none);
  });
});

describe('what a refused reader receives (M-2 to M-8)', () => {
  it('shows everything the settings allow behind the glass', () => {
    expect(glassView('glass', all)).toEqual({
      listed: true,
      title: true,
      date: true,
      teaser: true,
      openMedia: true,
      lockedMedia: true,
      duration: true,
      fileDetails: true,
      commentCount: true,
      blur: 'blur-2',
    });
  });

  it('hides each detail the creator turned off', () => {
    expect(glassView('glass', none)).toEqual({
      listed: true,
      title: false,
      date: false,
      teaser: true,
      openMedia: true,
      lockedMedia: false,
      duration: false,
      fileDetails: false,
      commentCount: false,
      blur: 'blur-3',
    });
  });

  it('tells nothing about locked files once their number is hidden', () => {
    const view = glassView('glass', { ...all, showMediaCount: false });
    expect(view).toMatchObject({ lockedMedia: false, duration: false, fileDetails: false });
    expect(glassView('glass', { ...all, showDuration: false }).duration).toBe(false);
    expect(glassView('glass', { ...all, showFileDetails: false }).fileDetails).toBe(false);
  });

  it('shows the number of comments unless turned off (F-46)', () => {
    expect(glassView('glass', all).commentCount).toBe(true);
    expect(glassView('glass', { ...all, showCommentCount: false }).commentCount).toBe(false);
    expect(glassView('hidden', all).commentCount).toBe(false);
  });

  it('shows only the title, with its date if allowed', () => {
    expect(glassView('title', none)).toEqual({
      listed: true,
      title: true,
      date: false,
      teaser: false,
      openMedia: false,
      lockedMedia: false,
      duration: false,
      fileDetails: false,
      commentCount: false,
      blur: 'blur-3',
    });
    expect(glassView('title', all).date).toBe(true);
    expect(glassView('title', all).commentCount).toBe(true);
  });

  it('lists a hidden post not at all', () => {
    expect(glassView('hidden', all)).toMatchObject({
      listed: false,
      title: false,
      date: false,
      teaser: false,
      openMedia: false,
      lockedMedia: false,
    });
  });
});

describe('who sees a post’s card', () => {
  const now = new Date('2026-12-11T12:00:00Z');
  const live = { status: 'published' as const, publishAt: null, visibility: 'glass' as const };

  it('opens it to everyone only for a live post behind the glass on a public page', () => {
    expect(cardRules(live, true, now)).toEqual([{ kind: 'public' }]);
    expect(cardRules(live, false, now)).toEqual([]);
    expect(cardRules({ ...live, visibility: 'title' }, true, now)).toEqual([]);
    expect(cardRules({ ...live, visibility: 'hidden' }, true, now)).toEqual([]);
    expect(cardRules({ ...live, status: 'draft' }, true, now)).toEqual([]);
  });

  it('waits for a scheduled post’s time', () => {
    const later = new Date(now.getTime() + 60_000);
    const scheduled = { ...live, status: 'scheduled' as const, publishAt: later };
    expect(cardRules(scheduled, true, now)).toEqual([]);
    expect(cardRules(scheduled, true, later)).toEqual([{ kind: 'public' }]);
  });

  it('knows the blurred picture variants', () => {
    expect(
      ['blur-1', 'blur-2', 'blur-3', 'blur-4', 'w480', 'original', 'blur-'].filter(isBlurVariant),
    ).toEqual(['blur-1', 'blur-2', 'blur-3']);
  });
});
