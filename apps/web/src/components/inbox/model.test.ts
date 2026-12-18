import { describe, expect, it, vi } from 'vitest';
import type { OrderSocket, SocketEvents } from '../page/order-follow';
import {
  attachmentPurposeOf,
  bodyShown,
  CLOSE_GONE,
  fanInboxHref,
  CLOSE_TOO_MANY,
  followInbox,
  inboxPaths,
  inboxSocketMessage,
  inboxTask,
  liveUrl,
  paidStanding,
  priceFor,
  quickReplies,
  daysUntil,
  soonestHours,
  soonestOpenPaid,
  textState,
  withFirstPage,
  withMore,
  withNewest,
  withOlder,
  withSent,
  withTemplate,
  type InboxChange,
  type MessageView,
  type PaidView,
  type ReplyTemplate,
  pageMessagePaths,
  pageMessagesHref,
  withOlderPageMessages,
  withPageRead,
  type PageMessageView,
  type PageSenderView,
} from './model';

const NOW = new Date('2026-12-13T12:00:00.000Z');
const hoursFromNow = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000).toISOString();

function message(id: string, minute: number, over: Partial<MessageView> = {}): MessageView {
  return {
    id,
    author: 'fan',
    body: `Text ${id}`,
    senderDeleted: false,
    locked: false,
    createdAt: new Date(Date.UTC(2026, 11, 13, 10, minute)).toISOString(),
    paid: null,
    attachment: null,
    ...over,
  };
}

function paid(over: Partial<PaidView> = {}): PaidView {
  return {
    amount: 500,
    currency: 'CHF',
    state: 'open',
    paidAt: hoursFromNow(-10),
    deadlineAt: hoursFromNow(38),
    answeredAt: null,
    ...over,
  };
}

describe('the addresses of the inbox', () => {
  it('names the fan’s and the team’s routes, with their queries only when set', () => {
    expect(inboxPaths.terms('c1')).toBe('/v1/creators/c1/inbox/terms');
    expect(inboxPaths.conversation('c1')).toBe('/v1/creators/c1/inbox/conversation');
    expect(inboxPaths.conversation('c1', 'abc')).toBe(
      '/v1/creators/c1/inbox/conversation?before=abc',
    );
    expect(inboxPaths.write('c1')).toBe('/v1/creators/c1/inbox/messages');
    expect(inboxPaths.read('c1')).toBe('/v1/creators/c1/inbox/read');
    expect(inboxPaths.report('c1', 'm 1')).toBe('/v1/creators/c1/inbox/messages/m%201/report');
    expect(inboxPaths.mine()).toBe('/v1/me/inbox');
    expect(inboxPaths.mine('n1')).toBe('/v1/me/inbox?cursor=n1');
    expect(inboxPaths.studio('c1', 'all')).toBe('/v1/creators/c1/inbox');
    expect(inboxPaths.studio('c1', 'expiring', 'n2')).toBe(
      '/v1/creators/c1/inbox?filter=expiring&cursor=n2',
    );
    expect(inboxPaths.teamConversation('c1', 'v1', 'b')).toBe(
      '/v1/creators/c1/inbox/conversations/v1?before=b',
    );
    expect(inboxPaths.answer('c1', 'v1')).toBe('/v1/creators/c1/inbox/conversations/v1/messages');
    expect(inboxPaths.teamRead('c1', 'v1')).toBe('/v1/creators/c1/inbox/conversations/v1/read');
    expect(inboxPaths.settings('c1')).toBe('/v1/creators/c1/inbox/settings');
    expect(inboxPaths.emails('c1')).toBe('/v1/creators/c1/inbox/emails');
    expect(inboxPaths.templates('c1')).toBe('/v1/creators/c1/inbox/templates');
    expect(inboxPaths.template('c1', 't1')).toBe('/v1/creators/c1/inbox/templates/t1');
    expect(inboxPaths.block('c1', 'f1')).toBe('/v1/creators/c1/inbox/blocks/f1');
    expect(inboxPaths.teamLive('c1')).toBe('/v1/creators/c1/inbox/live');
    expect(inboxPaths.myLive).toBe('/v1/me/inbox/live');
  });

  it('links the fan’s inbox, opened on one page when one is named', () => {
    expect(fanInboxHref(null)).toBe('/konto/postfach');
    expect(fanInboxHref('c1')).toBe('/konto/postfach?seite=c1');
    expect(fanInboxHref('a b&c')).toBe('/konto/postfach?seite=a+b%26c');
  });

  it('turns a path into a socket address on the page’s own origin', () => {
    expect(liveUrl('https://aera.test/konto/postfach', inboxPaths.myLive)).toBe(
      'wss://aera.test/v1/me/inbox/live',
    );
    expect(liveUrl('http://localhost:3000/studio', inboxPaths.teamLive('c1'))).toBe(
      'ws://localhost:3000/v1/creators/c1/inbox/live',
    );
  });
});

describe('writing', () => {
  it('measures the text as the server keeps it: 2 to 1200 characters, trimmed', () => {
    expect(textState(' a ')).toEqual({ length: 1, problem: 'too_short' });
    expect(textState('Hallo')).toEqual({ length: 5, problem: null });
    expect(textState('😀😀')).toEqual({ length: 2, problem: null });
    expect(textState('x'.repeat(1201))).toEqual({ length: 1201, problem: 'too_long' });
  });

  it('puts a template at the end, on a line of its own, and sends nothing', () => {
    expect(withTemplate('', 'Danke!')).toBe('Danke!');
    expect(withTemplate('  \n', 'Danke!')).toBe('Danke!');
    expect(withTemplate('Hallo Mara\n', 'Danke!')).toBe('Hallo Mara\n\nDanke!');
  });

  it('lists the quick replies by their place, without the other templates', () => {
    const template = (id: string, quickSlot: number | null): ReplyTemplate => ({
      id,
      name: id,
      text: id,
      quickSlot,
      updatedAt: NOW.toISOString(),
    });
    const listed = quickReplies([template('a', 3), template('b', null), template('c', 1)]);
    expect(listed.map((entry) => entry.id)).toEqual(['c', 'a']);
  });

  it('picks the fan’s currency, else the main one, else any', () => {
    const prices = [
      { currency: 'CHF', amount: 500 },
      { currency: 'EUR', amount: 550 },
    ];
    expect(priceFor(prices, 'EUR', 'CHF')).toEqual({ currency: 'EUR', amount: 550 });
    expect(priceFor(prices, 'USD', 'CHF')).toEqual({ currency: 'CHF', amount: 500 });
    expect(priceFor(prices, null, 'GBP')).toEqual({ currency: 'CHF', amount: 500 });
    expect(priceFor([], 'CHF', 'CHF')).toBeNull();
  });

  it('tells an attachment by the type the browser reports', () => {
    expect(attachmentPurposeOf('image/jpeg')).toBe('image');
    expect(attachmentPurposeOf('image/webp')).toBe('image');
    // Pictures the worker does not turn into pictures go as files.
    expect(attachmentPurposeOf('image/gif')).toBe('file');
    expect(attachmentPurposeOf('video/mp4')).toBe('video');
    expect(attachmentPurposeOf('audio/mpeg')).toBe('audio');
    expect(attachmentPurposeOf('application/pdf')).toBe('file');
    expect(attachmentPurposeOf('')).toBe('file');
  });
});

describe('showing a conversation', () => {
  it('says how many hours are left, at least 1, and when the deadline is near', () => {
    expect(paidStanding(paid(), NOW)).toEqual({ kind: 'due', hours: 38, soon: false });
    expect(paidStanding(paid({ deadlineAt: hoursFromNow(5) }), NOW)).toEqual({
      kind: 'due',
      hours: 5,
      soon: true,
    });
    expect(paidStanding(paid({ deadlineAt: hoursFromNow(0.1) }), NOW)).toEqual({
      kind: 'due',
      hours: 1,
      soon: true,
    });
    expect(paidStanding(paid({ deadlineAt: hoursFromNow(-1) }), NOW)).toEqual({ kind: 'overdue' });
    expect(paidStanding(paid({ state: 'answered' }), NOW)).toEqual({ kind: 'answered' });
    expect(paidStanding(paid({ state: 'expired' }), NOW)).toEqual({ kind: 'expired' });
    expect(paidStanding(paid({ state: 'refunded' }), NOW)).toEqual({ kind: 'refunded' });
  });

  it('finds the soonest deadline still running', () => {
    expect(soonestHours([], NOW)).toBeNull();
    expect(soonestHours([hoursFromNow(-2)], NOW)).toBeNull();
    expect(soonestHours([hoursFromNow(30), hoursFromNow(-2), hoursFromNow(4)], NOW)).toBe(4);
  });

  it('names the soonest open paid message still in time with its price (images of 16.12.2026)', () => {
    const paid = (hours: number, amount: number) => ({
      deadlineAt: hoursFromNow(hours),
      amount,
      currency: 'CHF',
    });
    expect(soonestOpenPaid([], NOW)).toBeNull();
    expect(soonestOpenPaid([paid(-1, 500)], NOW)).toBeNull();
    expect(soonestOpenPaid([paid(-1, 500), paid(30, 700), paid(4, 650)], NOW)).toEqual(
      paid(4, 650),
    );
  });

  it('counts the days to a deadline in Zurich: «Frist heute», «noch 2 Tage»', () => {
    // 16.12.2026, 10:00 in Zurich.
    const now = new Date('2026-12-16T09:00:00Z');
    expect(daysUntil(new Date('2026-12-16T22:59:00Z'), now)).toBe(0);
    expect(daysUntil(new Date('2026-12-16T23:00:00Z'), now)).toBe(1);
    expect(daysUntil(new Date('2026-12-18T12:00:00Z'), now)).toBe(2);
    // Across the change to summer time a day is still one day.
    expect(daysUntil(new Date('2027-03-29T10:00:00Z'), new Date('2027-03-27T10:00:00Z'))).toBe(2);
  });

  it('shows a locked message as locked and a deleted sender’s as deleted, never their text', () => {
    expect(bodyShown({ body: 'Hallo', locked: false })).toEqual({ kind: 'text', text: 'Hallo' });
    expect(bodyShown({ body: null, locked: true })).toEqual({ kind: 'locked' });
    expect(bodyShown({ body: null, locked: false })).toEqual({ kind: 'deleted' });
  });

  it('keeps older messages before the newest page read again, the newest page’s version winning', () => {
    const shown = [message('a', 1), message('b', 2), message('c', 3)];
    const newest = [message('c', 3, { body: 'geändert' }), message('d', 4)];
    expect(withNewest(shown, newest).map((entry) => entry.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(withNewest(shown, newest)[2]?.body).toBe('geändert');
    expect(withNewest(shown, [])).toEqual([]);
  });

  it('puts an older page before, and a sent message at the end, each once', () => {
    const shown = [message('c', 3), message('d', 4)];
    expect(withOlder(shown, [message('a', 1), message('c', 3)]).map((entry) => entry.id)).toEqual([
      'a',
      'c',
      'd',
    ]);
    expect(withSent(shown, message('e', 5)).map((entry) => entry.id)).toEqual(['c', 'd', 'e']);
    const again = withSent(shown, message('d', 4, { body: 'neu' }));
    expect(again.map((entry) => entry.body)).toEqual(['Text c', 'neu']);
  });

  it('adds the next page of a list without repeating an entry', () => {
    expect(withMore([{ id: 'a' }, { id: 'b' }], [{ id: 'b' }, { id: 'c' }])).toEqual([
      { id: 'a' },
      { id: 'b' },
      { id: 'c' },
    ]);
  });

  it('reads the first page again and keeps the later pages after it', () => {
    const at = (id: string, minute: number) => ({
      id,
      lastMessageAt: `2026-12-13T10:${String(minute).padStart(2, '0')}:00.000Z`,
    });
    const shown = {
      entries: [at('d', 40), at('c', 30), at('b', 20), at('a', 10)],
      next: 'after-a',
    };
    // A new conversation pushes «c» off the first page; «b» moved up with a new message.
    const first = { entries: [at('b', 50), at('e', 45), at('d', 40)], next: 'after-d' };
    expect(withFirstPage(shown, first)).toEqual({
      entries: [at('b', 50), at('e', 45), at('d', 40), at('c', 30), at('a', 10)],
      next: 'after-a',
    });
    // Nothing loaded beyond the first page: the first page is the list.
    const only = { entries: [at('d', 40)], next: 'after-d' };
    expect(withFirstPage({ entries: [at('d', 40)], next: 'after-d' }, only)).toBe(only);
    // The whole list on one page now.
    const all = { entries: [at('b', 50)], next: null };
    expect(withFirstPage(shown, all)).toBe(all);
    // The same instant: the id decides, as in the API.
    const tie = { entries: [at('x', 30)], next: 'after-x' };
    expect(
      withFirstPage({ entries: [at('x', 30), at('w', 30), at('z', 30)], next: 'n' }, tie),
    ).toEqual({
      entries: [at('x', 30), at('w', 30)],
      next: 'n',
    });
  });

  it('makes the task on «Start» only when something waits', () => {
    expect(inboxTask({ open: 0, nextDeadline: null }, NOW)).toBeNull();
    expect(inboxTask({ open: 2, nextDeadline: hoursFromNow(14) }, NOW)).toEqual({
      count: 2,
      hours: 14,
    });
    expect(inboxTask({ open: 1, nextDeadline: hoursFromNow(-1) }, NOW)).toEqual({
      count: 1,
      hours: null,
    });
    expect(inboxTask({ open: 1, nextDeadline: null }, NOW)).toEqual({ count: 1, hours: null });
  });
});

describe('the frames of the inbox socket', () => {
  it('knows «ready» and a changed conversation, and nothing else', () => {
    expect(inboxSocketMessage('{"type":"ready"}')).toEqual({ type: 'ready' });
    expect(
      inboxSocketMessage('{"type":"conversation","creatorId":"c1","conversationId":"v1"}'),
    ).toEqual({ type: 'conversation', creatorId: 'c1', conversationId: 'v1' });
    expect(inboxSocketMessage('{"type":"conversation","creatorId":"c1"}')).toBeNull();
    expect(inboxSocketMessage('{"type":"order"}')).toBeNull();
    expect(inboxSocketMessage('null')).toBeNull();
    expect(inboxSocketMessage('kein json')).toBeNull();
    expect(inboxSocketMessage(new ArrayBuffer(2))).toBeNull();
  });
});

describe('hearing an inbox (F-73 point 10)', () => {
  function follow(options: { throws?: boolean } = {}) {
    vi.useFakeTimers();
    const sockets: { events: SocketEvents; socket: OrderSocket & { close: () => void } }[] = [];
    const changes: InboxChange[] = [];
    const gone = vi.fn();
    const stop = followInbox({
      open: (events) => {
        if (options.throws === true) throw new Error('no WebSocket');
        const socket = { close: vi.fn() };
        sockets.push({ events, socket });
        return socket;
      },
      onChange: (change) => changes.push(change),
      onGone: gone,
      retryMs: [1_000, 5_000],
      pollMs: 30_000,
      setTimer: (run, ms) => setTimeout(run, ms),
      clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
    });
    const last = () => {
      const entry = sockets.at(-1);
      if (entry === undefined) throw new Error('no socket');
      return entry;
    };
    return { sockets, changes, gone, stop, last };
  }

  const READY = '{"type":"ready"}';
  const changed = (conversationId: string) =>
    JSON.stringify({ type: 'conversation', creatorId: 'c1', conversationId });

  it('reads all once the first socket hears, then passes each changed conversation on', () => {
    const f = follow();
    try {
      // A change between the page's own first read and the socket's «ready»
      // is heard by nobody: the page reads again then.
      f.last().events.message(READY);
      f.last().events.message(changed('v1'));
      f.last().events.message('{"type":"other"}');
      expect(f.changes).toEqual([null, { creatorId: 'c1', conversationId: 'v1' }]);
    } finally {
      f.stop();
      vi.useRealTimers();
    }
  });

  it('opens again at once after a socket’s time and reads all again on «ready»', () => {
    const f = follow();
    try {
      f.last().events.message(READY);
      f.last().events.closed(1000);
      expect(f.sockets).toHaveLength(2);
      f.last().events.message(READY);
      expect(f.changes).toEqual([null, null]);
    } finally {
      f.stop();
      vi.useRealTimers();
    }
  });

  it('waits longer after each early end, reading meanwhile only at the longest wait', async () => {
    const f = follow();
    try {
      f.last().events.closed(1006);
      await vi.advanceTimersByTimeAsync(999);
      expect(f.sockets).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(f.sockets).toHaveLength(2);
      expect(f.changes).toEqual([]);
      f.last().events.closed(1006);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(f.sockets).toHaveLength(3);
      expect(f.changes).toEqual([null]);
      f.last().events.closed(1011);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(f.sockets).toHaveLength(4);
      expect(f.changes).toEqual([null, null]);
      // Heard again: the waits start over and the missed changes are read.
      f.last().events.message(READY);
      expect(f.changes).toEqual([null, null, null]);
      f.last().events.closed(1006);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(f.sockets).toHaveLength(5);
    } finally {
      f.stop();
      vi.useRealTimers();
    }
  });

  it('stops for good once the person may no longer hear it', async () => {
    const f = follow();
    try {
      f.last().events.message(READY);
      f.last().events.closed(CLOSE_GONE);
      expect(f.gone).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(f.sockets).toHaveLength(1);
      // Only the read on «ready»; nothing after the end.
      expect(f.changes).toEqual([null]);
    } finally {
      f.stop();
      vi.useRealTimers();
    }
  });

  it('reads on its own when too many sockets are open, or the browser has none', async () => {
    const many = follow();
    try {
      many.last().events.closed(CLOSE_TOO_MANY);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(many.sockets).toHaveLength(1);
      expect(many.changes).toEqual([null, null]);
    } finally {
      many.stop();
      vi.useRealTimers();
    }
    const none = follow({ throws: true });
    try {
      await vi.advanceTimersByTimeAsync(30_000);
      expect(none.changes).toEqual([null]);
    } finally {
      none.stop();
      vi.useRealTimers();
    }
  });

  it('closes its socket and its timer when stopped, and hears nothing after', async () => {
    const f = follow();
    const first = f.last();
    f.stop();
    expect(first.socket.close).toHaveBeenCalledTimes(1);
    first.events.message(changed('v1'));
    first.events.closed(1006);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(f.changes).toEqual([]);
    expect(f.sockets).toHaveLength(1);
    f.stop();
    vi.useRealTimers();
  });
});

describe('«Von {Seite}» (F-93)', () => {
  const broadcast = (id: string, read = false): PageMessageView => ({
    kind: 'broadcast',
    id,
    text: 'Hallo',
    attachment: null,
    at: '2026-12-18T10:00:00.000Z',
    read,
  });
  const post = (id: string): PageMessageView => ({
    kind: 'post',
    id,
    title: 'Neue Folge',
    path: `/beitraege#beitrag-${id}`,
    at: '2026-12-18T09:00:00.000Z',
    read: false,
  });

  it('links the inbox with one page’s messages open', () => {
    expect(pageMessagesHref(null)).toBe('/konto/postfach');
    expect(pageMessagesHref('c-1')).toBe('/konto/postfach?von=c-1');
    expect(pageMessagePaths.from('c 1', 'abc')).toBe('/v1/me/page-messages/c%201?cursor=abc');
    expect(pageMessagePaths.read('c-1')).toBe('/v1/me/page-messages/c-1/read');
  });

  it('adds older messages once each; a post and a broadcast may share no id', () => {
    expect(
      withOlderPageMessages([broadcast('a'), post('b')], [post('b'), broadcast('b'), post('c')]),
    ).toEqual([broadcast('a'), post('b'), broadcast('b'), post('c')]);
  });

  it('marks one page read and leaves the others', () => {
    const pages: PageSenderView[] = [
      { creatorId: 'c-1', pageName: 'A', pageHost: 'a.aera.ch', unread: 2, last: broadcast('a') },
      { creatorId: 'c-2', pageName: 'B', pageHost: 'b.aera.ch', unread: 1, last: post('b') },
    ];
    const read = withPageRead(pages, 'c-1');
    expect(read[0]).toMatchObject({ unread: 0, last: { read: true } });
    expect(read[1]).toBe(pages[1]);
  });
});
