import { describe, expect, it } from 'vitest';
import {
  EMPTY_CLOSURE_FORM,
  canPlanClosure,
  closureBody,
  closureFormProblems,
  closureMessageOf,
  closureMessageState,
  closureProblemField,
  closureTextLength,
  closureTextOver,
  hasClosureProblems,
  type ClosureStart,
  type ClosureView,
} from './closure';
import { toLocalInput } from './posts';

const now = new Date('2027-03-01T12:00:00');
const minutes = (count: number) => new Date(now.getTime() + count * 60_000);
const start = (latest: Date): ClosureStart => ({
  payingMembers: true,
  runningMembers: 3,
  latestSendAt: latest.toISOString(),
  messageMaxLength: 2000,
});

describe('the message', () => {
  it('is the suggestion or the own words, whichever is chosen', () => {
    expect(closureMessageOf({ ...EMPTY_CLOSURE_FORM, text: 'Kept for later' })).toEqual({
      kind: 'suggested',
    });
    expect(closureMessageOf({ ...EMPTY_CLOSURE_FORM, message: 'custom', text: 'Tschüss' })).toEqual(
      { kind: 'custom', text: 'Tschüss' },
    );
  });

  it('counts the characters as they are kept', () => {
    expect(closureTextLength('  Hallo\r\nWelt  ')).toBe(10);
    expect(closureTextLength('🎵🎵')).toBe(2);
    expect(closureTextLength('   ')).toBe(0);
    expect(closureTextOver('x'.repeat(2003))).toBe(3);
    expect(closureTextOver('  xxxxxxxx  ', 5)).toBe(3);
    expect(closureTextOver('kurz')).toBe(0);
  });
});

describe('planning', () => {
  it('is possible only while the first paid period ends later than the grace', () => {
    expect(canPlanClosure(start(minutes(60 * 24)), now)).toBe(true);
    expect(canPlanClosure(start(minutes(5)), now)).toBe(false);
    expect(canPlanClosure(start(now), now)).toBe(false);
  });
});

describe('the form', () => {
  const latest = minutes(60 * 24 * 10);

  it('asks for own words that fit', () => {
    const custom = { ...EMPTY_CLOSURE_FORM, message: 'custom' as const };
    expect(closureFormProblems({ ...custom, text: ' \n ' }, start(latest), now)).toEqual({
      text: 'empty',
      at: null,
    });
    expect(
      closureFormProblems({ ...custom, text: 'x'.repeat(2001) }, start(latest), now).text,
    ).toBe('too_long');
    const fine = closureFormProblems({ ...custom, text: 'Danke!' }, start(latest), now);
    expect(fine).toEqual({ text: null, at: null });
    expect(hasClosureProblems(fine)).toBe(false);
  });

  it('asks for a time from now to the first end of a paid period', () => {
    const planned = { ...EMPTY_CLOSURE_FORM, when: 'planned' as const };
    const at = (date: Date) =>
      closureFormProblems({ ...planned, at: toLocalInput(date) }, start(latest), now).at;
    expect(closureFormProblems(planned, start(latest), now).at).toBe('invalid');
    expect(at(minutes(-60))).toBe('in_past');
    // A few minutes back counts as now: the form took a while.
    expect(at(minutes(-2))).toBeNull();
    expect(at(minutes(60 * 24))).toBeNull();
    expect(at(latest)).toBeNull();
    expect(at(minutes(60 * 24 * 11))).toBe('too_late');
    expect(hasClosureProblems({ text: null, at: 'too_late' })).toBe(true);
    // «Sofort» needs no time.
    expect(closureFormProblems({ ...planned, when: 'now' }, start(latest), now).at).toBeNull();
  });

  it('sends the trimmed message and the time as the API takes them', () => {
    expect(closureBody(EMPTY_CLOSURE_FORM)).toEqual({
      message: { kind: 'suggested' },
      sendAt: 'now',
    });
    const at = minutes(90);
    expect(
      closureBody({
        message: 'custom',
        text: '  Danke\r\nfür alles ',
        when: 'planned',
        at: toLocalInput(at),
      }),
    ).toEqual({
      message: { kind: 'custom', text: 'Danke\nfür alles' },
      sendAt: at.toISOString(),
    });
    // A planned time that is not one goes out now; the form says so before.
    expect(closureBody({ ...EMPTY_CLOSURE_FORM, when: 'planned', at: '' }).sendAt).toBe('now');
  });
});

describe('the state of the message', () => {
  const closure = (change: Partial<ClosureView>): ClosureView => ({
    id: 'c1',
    requestedAt: now.toISOString(),
    message: { kind: 'suggested' },
    sendAt: minutes(60).toISOString(),
    sentAt: null,
    runningMembers: 2,
    lastEnd: minutes(60 * 24 * 30).toISOString(),
    ...change,
  });

  it('is planned, going out or sent', () => {
    expect(closureMessageState(closure({}), now)).toBe('planned');
    expect(closureMessageState(closure({ sendAt: minutes(-1).toISOString() }), now)).toBe(
      'sending',
    );
    expect(
      closureMessageState(closure({ sentAt: now.toISOString(), sendAt: now.toISOString() }), now),
    ).toBe('sent');
  });
});

describe('problems from the API', () => {
  it('belong to the field they are about', () => {
    expect(closureProblemField('message_empty')).toBe('text');
    expect(closureProblemField('message_too_long')).toBe('text');
    expect(closureProblemField('send_at_in_past')).toBe('at');
    expect(closureProblemField('send_at_too_late')).toBe('at');
    expect(closureProblemField('closing_already')).toBeNull();
  });
});
