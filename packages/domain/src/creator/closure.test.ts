import { describe, expect, it } from 'vitest';
import {
  CLOSURE_MESSAGE_MAX,
  CLOSURE_SEND_GRACE_MS,
  closureMessageDue,
  closureMessageProblem,
  closureSendAt,
  closureSendProblem,
  latestClosureSendAt,
  normalizedClosureMessage,
  pageStateOf,
} from './closure';

const now = new Date('2026-12-12T12:00:00Z');
const day = 86_400_000;
const at = (days: number) => new Date(now.getTime() + days * day);

describe('pageStateOf', () => {
  it('is a draft until published, then live, and runs out with an open closure', () => {
    expect(pageStateOf({ publishedAt: null, closing: false })).toBe('draft');
    expect(pageStateOf({ publishedAt: null, closing: true })).toBe('draft');
    expect(pageStateOf({ publishedAt: at(-3), closing: false })).toBe('live');
    expect(pageStateOf({ publishedAt: at(-3), closing: true })).toBe('closing');
  });
});

describe('the message', () => {
  it('takes the suggestion as it is', () => {
    expect(normalizedClosureMessage({ kind: 'suggested' })).toEqual({ kind: 'suggested' });
    expect(closureMessageProblem({ kind: 'suggested' })).toBeNull();
  });

  it('trims an own text, keeps line breaks and drops other control characters', () => {
    expect(
      normalizedClosureMessage({ kind: 'custom', text: '  Danke!\r\nBis bald\u0007.\r ' }),
    ).toEqual({ kind: 'custom', text: 'Danke!\nBis bald.' });
    expect(normalizedClosureMessage({ kind: 'custom', text: 'A\tB' })).toEqual({
      kind: 'custom',
      text: 'A\tB',
    });
  });

  it('needs words, at most CLOSURE_MESSAGE_MAX characters', () => {
    expect(closureMessageProblem({ kind: 'custom', text: '  \n ' })).toBe('empty');
    expect(closureMessageProblem({ kind: 'custom', text: 'x'.repeat(CLOSURE_MESSAGE_MAX) })).toBe(
      null,
    );
    expect(
      closureMessageProblem({ kind: 'custom', text: 'x'.repeat(CLOSURE_MESSAGE_MAX + 1) }),
    ).toBe('too_long');
    // Characters, not UTF-16 units: an emoji is one.
    expect(closureMessageProblem({ kind: 'custom', text: '🌙'.repeat(CLOSURE_MESSAGE_MAX) })).toBe(
      null,
    );
    // Surrounding blanks do not count.
    expect(
      closureMessageProblem({ kind: 'custom', text: ` ${'x'.repeat(CLOSURE_MESSAGE_MAX)} ` }),
    ).toBeNull();
  });
});

describe('latestClosureSendAt', () => {
  it('is the earliest end of a paid period among active memberships', () => {
    expect(
      latestClosureSendAt(
        [
          { status: 'active', periodEnd: at(20) },
          { status: 'active', periodEnd: at(5) },
          { status: 'active', periodEnd: at(300) },
        ],
        now,
      ),
    ).toEqual(at(5));
  });

  it('leaves out paused, unpaid and ended memberships, and periods already over (F-69)', () => {
    expect(
      latestClosureSendAt(
        [
          { status: 'paused', periodEnd: at(1) },
          { status: 'past_due', periodEnd: at(2) },
          { status: 'canceled', periodEnd: at(3) },
          { status: 'incomplete', periodEnd: at(4) },
          { status: 'active', periodEnd: null },
          { status: 'active', periodEnd: at(-1) },
          { status: 'active', periodEnd: at(9) },
        ],
        now,
      ),
    ).toEqual(at(9));
  });

  it('is now without an active membership', () => {
    expect(latestClosureSendAt([], now)).toEqual(now);
    expect(latestClosureSendAt([{ status: 'paused', periodEnd: at(30) }], now)).toEqual(now);
  });
});

describe('the time of the message', () => {
  const latest = at(10);

  it('lies between now and the latest time', () => {
    expect(closureSendProblem(now, now, latest)).toBeNull();
    expect(closureSendProblem(at(4), now, latest)).toBeNull();
    expect(closureSendProblem(latest, now, latest)).toBeNull();
    expect(closureSendProblem(new Date(latest.getTime() + 1), now, latest)).toBe('too_late');
    expect(closureSendProblem(at(-1), now, latest)).toBe('in_past');
  });

  it('allows a time within the grace before now, which goes out now', () => {
    const justBefore = new Date(now.getTime() - CLOSURE_SEND_GRACE_MS);
    expect(closureSendProblem(justBefore, now, latest)).toBeNull();
    expect(closureSendProblem(new Date(justBefore.getTime() - 1), now, latest)).toBe('in_past');
    expect(closureSendAt(justBefore, now)).toEqual(now);
  });

  it('is now when the latest time is now', () => {
    expect(closureSendProblem(now, now, now)).toBeNull();
    expect(closureSendProblem(at(1), now, now)).toBe('too_late');
  });

  it('closureSendAt takes now or the planned time', () => {
    expect(closureSendAt('now', now)).toEqual(now);
    expect(closureSendAt(at(3), now)).toEqual(at(3));
  });
});

describe('closureMessageDue', () => {
  it('is due from its time on, never after the closure was withdrawn', () => {
    expect(closureMessageDue({ sendAt: at(1), withdrawnAt: null }, now)).toBe(false);
    expect(closureMessageDue({ sendAt: now, withdrawnAt: null }, now)).toBe(true);
    expect(closureMessageDue({ sendAt: at(-1), withdrawnAt: null }, now)).toBe(true);
    expect(closureMessageDue({ sendAt: at(-1), withdrawnAt: at(-0.5) }, now)).toBe(false);
  });
});
