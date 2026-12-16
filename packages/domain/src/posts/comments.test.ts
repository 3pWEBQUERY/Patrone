import { describe, expect, it } from 'vitest';
import {
  COMMENT_MAX_LENGTH,
  DISPLAY_NAME_MAX_LENGTH,
  commentProblem,
  displayNameProblem,
  normalizeComment,
  normalizeDisplayName,
} from './comments';

describe('display names (F-46)', () => {
  it('keeps one line, with spaces collapsed', () => {
    expect(normalizeDisplayName('  Mia \n  Muster  ')).toBe('Mia Muster');
  });

  it('asks for 2 to 40 characters', () => {
    expect(displayNameProblem(' M ')).toBe('too_short');
    expect(displayNameProblem('Mi')).toBeNull();
    expect(displayNameProblem('x'.repeat(DISPLAY_NAME_MAX_LENGTH))).toBeNull();
    expect(displayNameProblem('x'.repeat(DISPLAY_NAME_MAX_LENGTH + 1))).toBe('too_long');
  });

  it('counts characters, not code units', () => {
    expect(displayNameProblem('🎸'.repeat(DISPLAY_NAME_MAX_LENGTH))).toBeNull();
  });
});

describe('comments (F-46)', () => {
  it('keeps paragraphs, with at most one empty line between them', () => {
    expect(normalizeComment('  Toll!\r\n\r\n\r\n\r\nDanke  ')).toBe('Toll!\n\nDanke');
  });

  it('refuses an empty comment and one that is too long', () => {
    expect(commentProblem(' \n ')).toBe('empty');
    expect(commentProblem('x'.repeat(COMMENT_MAX_LENGTH))).toBeNull();
    expect(commentProblem('x'.repeat(COMMENT_MAX_LENGTH + 1))).toBe('too_long');
  });
});
