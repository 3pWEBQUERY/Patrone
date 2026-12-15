import { describe, expect, it } from 'vitest';
import {
  accentOf,
  alertLines,
  bodyOf,
  colorProblem,
  followSource,
  lookRefreshMs,
  minTipInput,
  parseMinTip,
  socketUrl,
  SOURCE_CLOSE,
  sourceLink,
  sourceMessage,
  testKindAt,
  tokenOfHash,
  triggersOn,
  withQueued,
  type SourceAlert,
  type SourceSocketEvents,
  type StreamSettings,
} from './model';

const SETTINGS: StreamSettings = {
  member: true,
  tip: true,
  purchase: false,
  minTip: 300,
  minTipCurrency: 'CHF',
  seconds: 6,
  showMessage: true,
  paper: '#fbf7ef',
  ink: '#242333',
  accent: null,
  position: 'middle',
  imageMediaId: null,
  soundMediaId: null,
  volume: 100,
};

const TOKEN = 'AbC_def-0123456789abcdefghijklmnopqrstuvwxy';

describe('the link of the browser source', () => {
  it('carries the token behind «#» and reads it back', () => {
    const link = sourceLink('https://aera.ch', TOKEN);
    expect(link).toBe(`https://aera.ch/alerts#${TOKEN}`);
    expect(tokenOfHash(new URL(link).hash)).toBe(TOKEN);
    expect(tokenOfHash(TOKEN)).toBe(TOKEN);
  });

  it('takes no token that is missing, short or not of the link’s letters', () => {
    expect(tokenOfHash('')).toBeNull();
    expect(tokenOfHash('#')).toBeNull();
    expect(tokenOfHash('#kurz')).toBeNull();
    expect(tokenOfHash(`#${TOKEN}&x=1`)).toBeNull();
    expect(tokenOfHash(`#${'a'.repeat(65)}`)).toBeNull();
  });

  it('opens the socket next to the page, without the fragment', () => {
    expect(socketUrl(`https://aera.ch/alerts#${TOKEN}`, '/v1/stream-alerts/live')).toBe(
      'wss://aera.ch/v1/stream-alerts/live',
    );
    expect(socketUrl('http://localhost:3000/alerts', '/v1/stream-alerts/live')).toBe(
      'ws://localhost:3000/v1/stream-alerts/live',
    );
  });
});

describe('the studio’s form', () => {
  it('sends the settings without the currency, which is the page’s', () => {
    const body = bodyOf(SETTINGS);
    expect(body).not.toHaveProperty('minTipCurrency');
    expect(body.minTip).toBe(300);
  });

  it('reads the minimum as the template does, 1 to 500 units', () => {
    expect(parseMinTip('3', 'CHF')).toEqual({ ok: true, amount: 300 });
    expect(parseMinTip(' 7.50 ', 'CHF')).toEqual({ ok: true, amount: 750 });
    expect(parseMinTip('7,5', 'EUR')).toEqual({ ok: true, amount: 750 });
    expect(parseMinTip('1', 'CHF')).toEqual({ ok: true, amount: 100 });
    expect(parseMinTip('500', 'CHF')).toEqual({ ok: true, amount: 50_000 });
    expect(parseMinTip('300', 'JPY')).toEqual({ ok: true, amount: 300 });
    for (const text of ['0.99', '500.01', '', 'drei', '-3', '3.333', '1e3']) {
      expect(parseMinTip(text, 'CHF'), text).toEqual({ ok: false });
    }
    expect(parseMinTip('3.5', 'JPY')).toEqual({ ok: false });
    expect(parseMinTip('3', 'XYZ1')).toEqual({ ok: false });
    expect(minTipInput(300, 'CHF')).toBe('3');
    expect(minTipInput(750, 'CHF')).toBe('7.50');
  });

  it('checks the colours as the server does', () => {
    expect(colorProblem(SETTINGS)).toBeNull();
    expect(colorProblem({ ...SETTINGS, ink: '#f0f0f0' })).toBe('contrast');
    expect(colorProblem({ ...SETTINGS, paper: 'weiss' })).toBe('color');
    expect(colorProblem({ ...SETTINGS, accent: '#12' })).toBe('color');
    expect(colorProblem({ ...SETTINGS, accent: '#FFB38C' })).toBeNull();
    expect(accentOf(SETTINGS, '#ffb38c')).toBe('#ffb38c');
    expect(accentOf({ accent: '#123456' }, '#ffb38c')).toBe('#123456');
  });

  it('tests the triggers that are on in turn, as the template', () => {
    expect(triggersOn(SETTINGS)).toEqual(['member', 'tip']);
    expect([0, 1, 2, 3].map((turn) => testKindAt(SETTINGS, turn))).toEqual([
      'member',
      'tip',
      'member',
      'tip',
    ]);
    const all = { member: true, tip: true, purchase: true };
    expect([0, 1, 2].map((turn) => testKindAt(all, turn))).toEqual(['member', 'tip', 'purchase']);
    expect(testKindAt({ member: false, tip: false, purchase: false }, 0)).toBeNull();
  });
});

describe('what an alert says', () => {
  const quiet = { test: false, showMessage: true };

  it('names no person without a display name: the tier, the tip with its message, the purchase', () => {
    expect(alertLines({ kind: 'member', tier: 'Gold', name: null }, quiet)).toEqual({
      title: { key: 'member' },
      text: { key: 'tier', tier: 'Gold' },
    });
    expect(alertLines({ kind: 'member', tier: null, name: null }, quiet).text).toEqual({
      key: 'memberNoTier',
    });
    expect(alertLines({ kind: 'purchase', name: null }, quiet)).toEqual({
      title: { key: 'purchase' },
      text: { key: 'purchaseText' },
    });
    expect(
      alertLines(
        { kind: 'tip', amount: 500, currency: 'CHF', message: 'Hallo', name: null },
        quiet,
      ),
    ).toEqual({
      title: { key: 'tip', amount: 500, currency: 'CHF' },
      text: { key: 'message', message: 'Hallo' },
    });
    expect(
      alertLines({ kind: 'tip', amount: 500, currency: 'CHF', message: null, name: null }, quiet)
        .text,
    ).toBeNull();
  });

  it('puts the display name first, as the template does (F-46)', () => {
    expect(alertLines({ kind: 'member', tier: 'Gold', name: 'Lea' }, quiet)).toEqual({
      title: { key: 'memberNamed', name: 'Lea' },
      text: { key: 'tier', tier: 'Gold' },
    });
    expect(
      alertLines(
        { kind: 'tip', amount: 500, currency: 'CHF', message: 'Hallo', name: 'Noah' },
        quiet,
      ),
    ).toEqual({
      title: { key: 'tipNamed', name: 'Noah', amount: 500, currency: 'CHF' },
      text: { key: 'message', message: 'Hallo' },
    });
    expect(alertLines({ kind: 'purchase', name: 'Mia' }, quiet).title).toEqual({
      key: 'purchaseNamed',
      name: 'Mia',
    });
  });

  it('gives a test tip the template’s thanks, only where messages are shown', () => {
    const tip = { kind: 'tip', amount: 500, currency: 'CHF', message: null, name: null } as const;
    expect(alertLines(tip, { test: true, showMessage: true }).text).toEqual({ key: 'testMessage' });
    expect(alertLines(tip, { test: true, showMessage: false }).text).toBeNull();
  });
});

describe('the frames of the socket', () => {
  const alert = {
    type: 'alert',
    id: 'a1',
    test: false,
    createdAt: '2026-12-13T10:00:00.000Z',
    shown: { kind: 'tip', amount: 300, currency: 'CHF', message: null, name: 'Noah' },
  };

  it('reads ready, settings and alerts', () => {
    expect(sourceMessage('{"type":"ready"}')).toEqual({ type: 'ready' });
    expect(sourceMessage('{"type":"settings"}')).toEqual({ type: 'settings' });
    expect(sourceMessage(JSON.stringify(alert))).toEqual(alert);
    for (const shown of [
      { kind: 'member', tier: 'Gold', name: null },
      { kind: 'purchase', name: 'Mia' },
    ]) {
      expect(sourceMessage(JSON.stringify({ ...alert, shown }))).toEqual({ ...alert, shown });
    }
    // A name that is not text names nobody.
    expect(
      sourceMessage(JSON.stringify({ ...alert, shown: { kind: 'purchase', name: 7 } })),
    ).toEqual({ ...alert, shown: { kind: 'purchase', name: null } });
  });

  it('lets go of anything else', () => {
    for (const data of [
      42,
      'kein JSON',
      'null',
      '{"type":"other"}',
      JSON.stringify({ ...alert, id: 1 }),
      JSON.stringify({
        ...alert,
        shown: { kind: 'tip', amount: 1.5, currency: 'CHF', message: null },
      }),
      JSON.stringify({ ...alert, shown: { kind: 'member', tier: 3 } }),
      JSON.stringify({ ...alert, shown: null }),
    ]) {
      expect(sourceMessage(data), String(data)).toBeNull();
    }
  });
});

describe('reading the look again', () => {
  const now = Date.parse('2026-12-13T10:00:00Z');
  const look = {
    seconds: 6,
    showMessage: true,
    paper: '#fbf7ef',
    ink: '#242333',
    accent: '#ffb38c',
    position: 'middle',
    volume: 100,
  } as const;

  it('happens a minute before the first link ends, not sooner than after 30 s', () => {
    const file = (minutes: number) => ({
      url: 'https://s3/x',
      expiresAt: new Date(now + minutes * 60_000).toISOString(),
    });
    expect(lookRefreshMs({ look, image: null, sound: null }, now)).toBeNull();
    expect(lookRefreshMs({ look, image: file(15), sound: file(10) }, now)).toBe(9 * 60_000);
    expect(lookRefreshMs({ look, image: file(1), sound: null }, now)).toBe(30_000);
  });
});

describe('following the alerts as a browser source', () => {
  function harness(options: { throws?: boolean } = {}) {
    const sockets: { events: SourceSocketEvents; sent: string[]; closed: boolean }[] = [];
    const timers: { run: () => void; ms: number; id: number }[] = [];
    const seen: { alerts: SourceAlert[]; settings: number; gone: number; ready: number } = {
      alerts: [],
      settings: 0,
      gone: 0,
      ready: 0,
    };
    let next = 0;
    const stop = followSource({
      token: TOKEN,
      open: (events) => {
        if (options.throws === true) throw new Error('no WebSocket');
        const socket = { events, sent: [] as string[], closed: false };
        sockets.push(socket);
        return { send: (text) => socket.sent.push(text), close: () => (socket.closed = true) };
      },
      onAlert: (alert) => seen.alerts.push(alert),
      onSettings: () => (seen.settings += 1),
      onGone: () => (seen.gone += 1),
      onReady: () => (seen.ready += 1),
      retryMs: [1_000, 5_000],
      goneMs: 60_000,
      setTimer: (run, ms) => {
        next += 1;
        timers.push({ run, ms, id: next });
        return next;
      },
      clearTimer: (id) => {
        const index = timers.findIndex((timer) => timer.id === id);
        if (index >= 0) timers.splice(index, 1);
      },
    });
    const fire = () => {
      const timer = timers.shift();
      if (timer === undefined) throw new Error('no timer');
      timer.run();
      return timer.ms;
    };
    return { sockets, timers, seen, stop, fire };
  }

  const frame = (id: string) =>
    JSON.stringify({
      type: 'alert',
      id,
      test: false,
      createdAt: '2026-12-13T10:00:00.000Z',
      shown: { kind: 'purchase' },
    });

  it('says hello with the token, shows each alert once and asks after the last on return', () => {
    const h = harness();
    const first = h.sockets[0];
    if (first === undefined) throw new Error('no socket');
    first.events.opened();
    expect(JSON.parse(first.sent[0] ?? '')).toEqual({ type: 'hello', token: TOKEN, after: null });
    first.events.message('{"type":"ready"}');
    first.events.message(frame('a1'));
    first.events.message(frame('a1'));
    first.events.message(frame('a2'));
    first.events.message('{"type":"settings"}');
    first.events.message('Unsinn');
    expect(h.seen.alerts.map((a) => a.id)).toEqual(['a1', 'a2']);
    expect(h.seen).toMatchObject({ settings: 1, ready: 1 });

    // The server ends the socket after its time: a new one at once, after a2.
    first.events.closed(SOURCE_CLOSE.done);
    const second = h.sockets[1];
    if (second === undefined) throw new Error('no second socket');
    second.events.opened();
    expect(JSON.parse(second.sent[0] ?? '')).toMatchObject({ after: 'a2' });
    second.events.message(frame('a2'));
    expect(h.seen.alerts).toHaveLength(2);
    h.stop();
    expect(second.closed).toBe(true);
  });

  it('waits longer after each early end, and from the start again once ready', () => {
    const h = harness();
    h.sockets[0]?.events.closed(1006);
    expect(h.fire()).toBe(1_000);
    h.sockets[1]?.events.closed(SOURCE_CLOSE.failed);
    expect(h.fire()).toBe(5_000);
    h.sockets[2]?.events.closed(1006);
    expect(h.fire()).toBe(5_000);
    h.sockets[3]?.events.message('{"type":"ready"}');
    h.sockets[3]?.events.closed(1006);
    expect(h.fire()).toBe(1_000);
    // Ended early before it was ready: not «after its time».
    h.sockets[4]?.events.closed(SOURCE_CLOSE.done);
    expect(h.timers).toHaveLength(1);
    h.stop();
  });

  it('shows nothing for a link that no longer holds and asks again later', () => {
    const h = harness();
    h.sockets[0]?.events.closed(SOURCE_CLOSE.gone);
    expect(h.seen.gone).toBe(1);
    expect(h.fire()).toBe(60_000);
    expect(h.sockets).toHaveLength(2);
    // Too many sources open: the longest wait.
    h.sockets[1]?.events.closed(SOURCE_CLOSE.tooMany);
    expect(h.fire()).toBe(5_000);
    h.stop();
  });

  it('stops for good on a malformed token', () => {
    const h = harness();
    h.sockets[0]?.events.closed(SOURCE_CLOSE.badHello);
    expect(h.seen.gone).toBe(1);
    expect(h.timers).toHaveLength(0);
    expect(h.sockets[0]?.closed).toBe(false);
  });

  it('keeps trying where the browser has no socket, and hears nothing after the stop', () => {
    const h = harness({ throws: true });
    expect(h.timers.map((t) => t.ms)).toEqual([1_000]);
    h.stop();
    expect(h.timers).toHaveLength(0);
    h.stop();

    const quiet = harness();
    quiet.stop();
    quiet.sockets[0]?.events.message(frame('a9'));
    quiet.sockets[0]?.events.closed(1006);
    expect(quiet.seen.alerts).toHaveLength(0);
    expect(quiet.timers).toHaveLength(0);
  });
});

describe('the queue of a source', () => {
  it('shows each alert once, in the order they came', () => {
    const alert = (id: string): SourceAlert => ({
      id,
      test: true,
      createdAt: '2026-12-13T10:00:00.000Z',
      shown: { kind: 'purchase', name: null },
    });
    const queue = withQueued(withQueued([], alert('a')), alert('b'));
    expect(withQueued(queue, alert('a')).map((a) => a.id)).toEqual(['a', 'b']);
  });
});
