import { describe, expect, it } from 'vitest';
import {
  answeredBy,
  deadlineChoices,
  deadlineOf,
  EXPIRING_WITHIN_HOURS,
  hasExpired,
  hoursLeft,
  INBOX_FILTERS,
  INBOX_WRITERS,
  INBOX_WRITERS_DEFAULT,
  isDeadlineChoice,
  isExpiring,
  isInboxFilter,
  isInboxWriters,
  isPaidMessageState,
  matchesFilter,
  MESSAGE_TEXT_MAX,
  MESSAGE_TEXT_MIN,
  messageTextProblem,
  nextDeadline,
  normalizedMessageText,
  normalizedTemplateName,
  reminderDueAt,
  TEMPLATE_NAME_MAX,
  templateProblem,
  transferDueAfterAnswer,
  writeTermsOf,
  type ConversationFacts,
} from './inbox';

const now = new Date('2026-12-13T12:00:00Z');
const hour = 3_600_000;
const at = (hours: number) => new Date(now.getTime() + hours * hour);
const bounds = { minHours: 24, maxHours: 168 };

describe('who may write', () => {
  it('knows the three settings and starts with payment for everyone', () => {
    expect(INBOX_WRITERS).toEqual(['paid_all', 'members_free', 'members_only']);
    expect(INBOX_WRITERS_DEFAULT).toBe('paid_all');
    expect(isInboxWriters('members_free')).toBe(true);
    expect(isInboxWriters('everyone')).toBe(false);
  });

  it('lets every fan write against payment by default', () => {
    expect(writeTermsOf('paid_all', { member: false, blocked: false })).toBe('paid');
    expect(writeTermsOf('paid_all', { member: true, blocked: false })).toBe('paid');
  });

  it('lets members write free and everybody else against payment', () => {
    expect(writeTermsOf('members_free', { member: true, blocked: false })).toBe('free');
    expect(writeTermsOf('members_free', { member: false, blocked: false })).toBe('paid');
  });

  it('lets only members write, free of charge', () => {
    expect(writeTermsOf('members_only', { member: true, blocked: false })).toBe('free');
    expect(writeTermsOf('members_only', { member: false, blocked: false })).toBe('closed');
  });

  it('closes the inbox to a blocked fan whatever the setting', () => {
    for (const writers of INBOX_WRITERS) {
      expect(writeTermsOf(writers, { member: true, blocked: true })).toBe('closed');
      expect(writeTermsOf(writers, { member: false, blocked: true })).toBe('closed');
    }
  });
});

describe('the text', () => {
  it('keeps line breaks and tabs, drops other control characters and trims', () => {
    expect(normalizedMessageText('  Hallo\r\nwie\rgeht es\u0007?\t \n')).toBe(
      'Hallo\nwie\ngeht es?',
    );
    expect(normalizedMessageText('A\tB')).toBe('A\tB');
    expect(normalizedMessageText('\u0000\u001f\u007f')).toBe('');
  });

  it('needs 2 to 1200 characters after normalising', () => {
    expect(MESSAGE_TEXT_MIN).toBe(2);
    expect(MESSAGE_TEXT_MAX).toBe(1200);
    expect(messageTextProblem('')).toBe('too_short');
    expect(messageTextProblem('  a \n')).toBe('too_short');
    expect(messageTextProblem('ab')).toBeNull();
    expect(messageTextProblem('x'.repeat(1200))).toBeNull();
    expect(messageTextProblem('x'.repeat(1201))).toBe('too_long');
  });

  it('counts characters, not code units', () => {
    expect(messageTextProblem('🙂')).toBe('too_short');
    expect(messageTextProblem('🙂🙂')).toBeNull();
    expect(messageTextProblem('🙂'.repeat(1200))).toBeNull();
    expect(messageTextProblem('🙂'.repeat(1201))).toBe('too_long');
  });
});

describe('the deadline', () => {
  it('offers whole days within the bounds', () => {
    expect(deadlineChoices(bounds)).toEqual([24, 48, 72, 96, 120, 144, 168]);
    expect(deadlineChoices({ minHours: 48, maxHours: 48 })).toEqual([48]);
    expect(isDeadlineChoice(72, bounds)).toBe(true);
    expect(isDeadlineChoice(36, bounds)).toBe(false);
    expect(isDeadlineChoice(192, bounds)).toBe(false);
    expect(isDeadlineChoice(0, bounds)).toBe(false);
  });

  it('refuses bounds that are not whole days in order', () => {
    expect(() => deadlineChoices({ minHours: 12, maxHours: 168 })).toThrow(RangeError);
    expect(() => deadlineChoices({ minHours: 24, maxHours: 100 })).toThrow(RangeError);
    expect(() => deadlineChoices({ minHours: 72, maxHours: 48 })).toThrow(RangeError);
    expect(() => deadlineChoices({ minHours: 24.5, maxHours: 48 })).toThrow(RangeError);
  });

  it('runs from the booked payment', () => {
    expect(deadlineOf(now, 72)).toEqual(at(72));
    expect(() => deadlineOf(now, 0)).toThrow(RangeError);
    expect(() => deadlineOf(now, 1.5)).toThrow(RangeError);
  });

  it('is about to run out within the last 24 hours', () => {
    expect(EXPIRING_WITHIN_HOURS).toBe(24);
    expect(isExpiring(at(25), now)).toBe(false);
    expect(isExpiring(at(24), now)).toBe(false);
    expect(isExpiring(at(23.9), now)).toBe(true);
    expect(isExpiring(at(0.01), now)).toBe(true);
    expect(isExpiring(now, now)).toBe(false);
    expect(isExpiring(at(-1), now)).toBe(false);
  });

  it('shows whole hours left, at least one while it runs', () => {
    expect(hoursLeft(at(72), now)).toBe(72);
    expect(hoursLeft(at(5.4), now)).toBe(5);
    expect(hoursLeft(at(5.6), now)).toBe(6);
    expect(hoursLeft(at(0.2), now)).toBe(1);
    expect(hoursLeft(now, now)).toBe(0);
    expect(hoursLeft(at(-3), now)).toBe(0);
  });

  it('reminds the creator a set time before it ends', () => {
    expect(reminderDueAt(at(72), 12)).toEqual(at(60));
    expect(reminderDueAt(at(72), 0)).toEqual(at(72));
    expect(() => reminderDueAt(at(72), -1)).toThrow(RangeError);
    expect(() => reminderDueAt(at(72), 0.5)).toThrow(RangeError);
  });
});

describe('answering', () => {
  const open = [
    { id: 'a', deadlineAt: at(10) },
    { id: 'b', deadlineAt: at(-1) },
    { id: 'c', deadlineAt: at(48) },
    { id: 'd', deadlineAt: now },
  ];

  it('answers every open paid message whose deadline has not passed', () => {
    expect(answeredBy(open, now).map((message) => message.id)).toEqual(['a', 'c']);
    expect(answeredBy(open, at(20)).map((message) => message.id)).toEqual(['c']);
    expect(answeredBy([], now)).toEqual([]);
  });

  it('counts a message as run out from the second its deadline ends', () => {
    expect(hasExpired({ id: 'd', deadlineAt: now }, now)).toBe(true);
    expect(hasExpired({ id: 'a', deadlineAt: at(1) }, now)).toBe(false);
  });

  it('pays the share out at the answer, but not before the usual delay', () => {
    expect(transferDueAfterAnswer(now, at(-48))).toEqual(now);
    expect(transferDueAfterAnswer(now, at(120))).toEqual(at(120));
    expect(transferDueAfterAnswer(now, now)).toEqual(now);
  });

  it('knows the four states of a paid message', () => {
    expect(isPaidMessageState('open')).toBe(true);
    expect(isPaidMessageState('answered')).toBe(true);
    expect(isPaidMessageState('expired')).toBe(true);
    expect(isPaidMessageState('refunded')).toBe(true);
    expect(isPaidMessageState('pending')).toBe(false);
  });
});

describe('filters', () => {
  const facts = (over: Partial<ConversationFacts>): ConversationFacts => ({
    lastAuthor: 'creator',
    hasPaid: false,
    openDeadlines: [],
    ...over,
  });

  it('knows the four filters', () => {
    expect(INBOX_FILTERS).toEqual(['all', 'paid', 'unanswered', 'expiring']);
    expect(isInboxFilter('expiring')).toBe(true);
    expect(isInboxFilter('archived')).toBe(false);
  });

  it('shows everything under «Alle»', () => {
    expect(matchesFilter('all', facts({}), now)).toBe(true);
  });

  it('shows conversations with a paid message under «Bezahlt»', () => {
    expect(matchesFilter('paid', facts({ hasPaid: true }), now)).toBe(true);
    expect(matchesFilter('paid', facts({}), now)).toBe(false);
  });

  it('shows conversations whose last message is the fan’s under «Unbeantwortet»', () => {
    expect(matchesFilter('unanswered', facts({ lastAuthor: 'fan' }), now)).toBe(true);
    expect(matchesFilter('unanswered', facts({ lastAuthor: 'creator' }), now)).toBe(false);
  });

  it('shows conversations with a deadline under 24 hours under «Frist läuft ab»', () => {
    expect(matchesFilter('expiring', facts({ openDeadlines: [at(30), at(5)] }), now)).toBe(true);
    expect(matchesFilter('expiring', facts({ openDeadlines: [at(30)] }), now)).toBe(false);
    expect(matchesFilter('expiring', facts({ openDeadlines: [at(-2)] }), now)).toBe(false);
  });

  it('finds the next deadline still running', () => {
    expect(nextDeadline([at(30), at(5), at(-1)], now)).toEqual(at(5));
    expect(nextDeadline([at(-1), now], now)).toBeNull();
    expect(nextDeadline([], now)).toBeNull();
  });
});

describe('reply templates', () => {
  it('puts a name on one trimmed line', () => {
    expect(normalizedTemplateName('  Danke\nfürs\tSchreiben ')).toBe('Danke fürs Schreiben');
  });

  it('needs a name of up to 60 characters and a text of up to 1200', () => {
    expect(TEMPLATE_NAME_MAX).toBe(60);
    expect(templateProblem({ name: 'Danke', text: 'Danke für deine Nachricht!' })).toBeNull();
    expect(templateProblem({ name: ' \n ', text: 'Hallo' })).toBe('name_empty');
    expect(templateProblem({ name: 'x'.repeat(61), text: 'Hallo' })).toBe('name_too_long');
    expect(templateProblem({ name: 'x'.repeat(60), text: 'Hallo' })).toBeNull();
    expect(templateProblem({ name: 'Danke', text: '  ' })).toBe('text_too_short');
    expect(templateProblem({ name: 'Ok', text: 'k' })).toBe('text_too_short');
    expect(templateProblem({ name: 'Danke', text: 'x'.repeat(1201) })).toBe('text_too_long');
  });
});
