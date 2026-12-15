/**
 * Stream alerts in the web (BAUPLAN section 25, F-74): what the API answers
 * with, the link of the browser source, the order of the studio's tests, and
 * how a browser source follows the alerts of its page. Pure rules; the
 * studio and the page /alerts word and show them.
 */
import {
  currency,
  divideRounded,
  isCurrencyCode,
  minorUnits,
  minTipLimits,
  normalizeColor,
  contrastRatio,
  priceInput,
  STREAM_ALERT_KINDS,
  STREAM_ALERT_MIN_CONTRAST,
  type StreamAlertKind,
  type StreamAlertPosition,
  type StreamAlertShown,
} from '@aera/domain';
import { ALERTS_PATH } from './surface';

export { ALERTS_PATH } from './surface';

// ── What the API answers with ─────────────────────────────────────────

export interface StreamSettings {
  readonly member: boolean;
  readonly tip: boolean;
  readonly purchase: boolean;
  /** Minor units of `minTipCurrency`, the page's main currency. */
  readonly minTip: number;
  readonly minTipCurrency: string;
  readonly seconds: number;
  readonly showMessage: boolean;
  readonly paper: string;
  readonly ink: string;
  /** Null: the page's own colour. */
  readonly accent: string | null;
  readonly position: StreamAlertPosition;
  readonly imageMediaId: string | null;
  readonly soundMediaId: string | null;
  /** 0 to 100 percent. */
  readonly volume: number;
}

/** What the studio sends: the settings without the currency, which is the page's. */
export type StreamSettingsBody = Omit<StreamSettings, 'minTipCurrency'>;

export interface StreamStudioView {
  /** The area «Stream» is on: the sources show alerts. */
  readonly on: boolean;
  /** The page is locked (A-4): the sources show nothing. */
  readonly locked: boolean;
  readonly mainCurrency: string;
  readonly pageColor: string;
  readonly settings: StreamSettings;
  readonly saved: boolean;
  /** The link in use; the link itself is shown only when it is made. */
  readonly link: { readonly issuedAt: string } | null;
  readonly limits: {
    readonly minTip: { readonly min: number; readonly max: number };
    readonly seconds: readonly number[];
    readonly volumeMax: number;
    readonly imageMaxBytes: number;
    readonly soundMaxBytes: number;
    readonly soundMaxSeconds: number;
    readonly replaySeconds: number;
  };
  readonly firstTier: string | null;
  readonly image: { readonly id: string; readonly fileName: string } | null;
  readonly sound: {
    readonly id: string;
    readonly fileName: string;
    readonly durationMs: number | null;
  } | null;
}

export interface StreamLinkView {
  /** Shown this once: only its hash is kept. */
  readonly token: string;
  readonly issuedAt: string;
}

export interface StreamTestView {
  readonly shown: StreamAlertShown;
  /** A link exists: the open sources show the test too. */
  readonly sentToSources: boolean;
}

export interface SignedFile {
  readonly url: string;
  readonly expiresAt: string;
}

export interface SourceLook {
  readonly seconds: number;
  readonly showMessage: boolean;
  readonly paper: string;
  readonly ink: string;
  /** Resolved: the page's colour when the creator chose none. */
  readonly accent: string;
  readonly position: StreamAlertPosition;
  readonly volume: number;
}

export interface SourceView {
  readonly look: SourceLook;
  readonly image: SignedFile | null;
  readonly sound: SignedFile | null;
}

export interface SourceAlert {
  readonly id: string;
  readonly test: boolean;
  readonly createdAt: string;
  readonly shown: StreamAlertShown;
}

export type SourceMessage =
  | { readonly type: 'ready' }
  | ({ readonly type: 'alert' } & SourceAlert)
  | { readonly type: 'settings' };

// ── Where things are ──────────────────────────────────────────────────

export const streamPaths = {
  studio: (creatorId: string) => `/v1/creators/${creatorId}/stream-alerts`,
  link: (creatorId: string) => `/v1/creators/${creatorId}/stream-alerts/link`,
  test: (creatorId: string) => `/v1/creators/${creatorId}/stream-alerts/test`,
  /** A picture or sound of the team's own page, through the access check. */
  file: (creatorId: string, mediaId: string, variant: 'w480' | 'original') =>
    `/v1/creators/${creatorId}/media/${mediaId}/files/${variant}`,
  source: '/v1/stream-alerts/source',
  live: '/v1/stream-alerts/live',
} as const;

/** The header the browser source sends its token in: never in an address. */
export const STREAM_TOKEN_HEADER = 'x-stream-alert-token';

/**
 * The link of the browser source. The token stands behind «#», so it reaches
 * no server log and no proxy (F-74 point 1).
 */
export function sourceLink(webOrigin: string, token: string): string {
  return `${new URL(ALERTS_PATH, webOrigin).toString()}#${token}`;
}

const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

/** The token in the address's fragment, or null when there is none. */
export function tokenOfHash(hash: string): string | null {
  const token = hash.startsWith('#') ? hash.slice(1) : hash;
  return TOKEN.test(token) ? token : null;
}

/** The socket's address next to the page, with the scheme of the page. */
export function socketUrl(pageUrl: string, path: string): string {
  const url = new URL(path, pageUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.hash = '';
  return url.toString();
}

// ── The studio's form ─────────────────────────────────────────────────

export function bodyOf(settings: StreamSettings): StreamSettingsBody {
  return {
    member: settings.member,
    tip: settings.tip,
    purchase: settings.purchase,
    minTip: settings.minTip,
    seconds: settings.seconds,
    showMessage: settings.showMessage,
    paper: settings.paper,
    ink: settings.ink,
    accent: settings.accent,
    position: settings.position,
    imageMediaId: settings.imageMediaId,
    soundMediaId: settings.soundMediaId,
    volume: settings.volume,
  };
}

/** The minimum as the field shows it: «3», «7.50». */
export function minTipInput(amount: number, code: string): string {
  return priceInput(amount, code);
}

export type MinTipResult = { readonly ok: true; readonly amount: number } | { readonly ok: false };

/**
 * Reads the minimum as typed, «3», «7.50» or «7,50», in minor units of the
 * main currency, within 1 to 500 units (template: «Gib einen Betrag von 1
 * bis 500 Franken ein.»). More decimals than the currency has are refused.
 */
export function parseMinTip(text: string, code: string): MinTipResult {
  if (!isCurrencyCode(code)) return { ok: false };
  const match = /^(\d{1,6})(?:[.,](\d*))?$/.exec(text.trim());
  if (!match) return { ok: false };
  const [, whole = '0', fraction = ''] = match;
  const digits = minorUnits(currency(code));
  if (fraction.length > digits) return { ok: false };
  const typed = BigInt(whole + fraction);
  const amount = Number(
    divideRounded(typed * 10n ** BigInt(digits), 10n ** BigInt(fraction.length), 'half-up'),
  );
  const { min, max } = minTipLimits(code);
  return amount >= min && amount <= max ? { ok: true, amount } : { ok: false };
}

export type ColorProblem = 'color' | 'contrast';

/** What is wrong with the colours, as the server would say it; null when they hold. */
export function colorProblem(settings: Pick<StreamSettings, 'paper' | 'ink' | 'accent'>) {
  const paper = normalizeColor(settings.paper);
  const ink = normalizeColor(settings.ink);
  const accentOk = settings.accent === null || normalizeColor(settings.accent) !== null;
  if (paper === null || ink === null || !accentOk) return 'color' as const;
  return contrastRatio(paper, ink) < STREAM_ALERT_MIN_CONTRAST ? ('contrast' as const) : null;
}

/** The accent an alert shows: the creator's, else the page's colour. */
export function accentOf(settings: Pick<StreamSettings, 'accent'>, pageColor: string): string {
  return settings.accent ?? pageColor;
}

/** The triggers that are on, in the template's order. */
export function triggersOn(settings: Pick<StreamSettings, StreamAlertKind>): StreamAlertKind[] {
  return STREAM_ALERT_KINDS.filter((kind) => settings[kind]);
}

/**
 * The trigger the next test shows: the template takes the triggers that are
 * on in turn. Null when none is on (the template's hint instead).
 */
export function testKindAt(
  settings: Pick<StreamSettings, StreamAlertKind>,
  turn: number,
): StreamAlertKind | null {
  const on = triggersOn(settings);
  if (on.length === 0) return null;
  return on[turn % on.length] ?? null;
}

// ── What an alert says ────────────────────────────────────────────────

/** The words of an alert, as keys of `studio.live.pop` and the values they take. */
export type AlertLine =
  | { readonly key: 'member' | 'memberNoTier' | 'purchase' | 'purchaseText' | 'testMessage' }
  | { readonly key: 'memberNamed' | 'purchaseNamed'; readonly name: string }
  | { readonly key: 'tip'; readonly amount: number; readonly currency: string }
  | {
      readonly key: 'tipNamed';
      readonly name: string;
      readonly amount: number;
      readonly currency: string;
    }
  | { readonly key: 'tier'; readonly tier: string }
  | { readonly key: 'message'; readonly message: string };

/**
 * The two lines of an alert (template: title and small text). With the
 * fan's display name (F-46) as the template words it: «Lea ist jetzt
 * Mitglied», «Noah schickt CHF 5», «Mia hat etwas gekauft»; without one
 * «Neues Mitglied», «CHF 5 Trinkgeld», «Neuer Kauf». The small line holds
 * the tier, the message or «Einzelkauf auf deiner Seite». A test's tip
 * shows the template's «Danke für den Stream!» where messages are shown.
 */
export function alertLines(
  shown: StreamAlertShown,
  options: { readonly test: boolean; readonly showMessage: boolean },
): { readonly title: AlertLine; readonly text: AlertLine | null } {
  switch (shown.kind) {
    case 'member':
      return {
        title: shown.name === null ? { key: 'member' } : { key: 'memberNamed', name: shown.name },
        text: shown.tier === null ? { key: 'memberNoTier' } : { key: 'tier', tier: shown.tier },
      };
    case 'purchase':
      return {
        title:
          shown.name === null ? { key: 'purchase' } : { key: 'purchaseNamed', name: shown.name },
        text: { key: 'purchaseText' },
      };
    case 'tip': {
      const money = { amount: shown.amount, currency: shown.currency };
      const title: AlertLine =
        shown.name === null
          ? { key: 'tip', ...money }
          : { key: 'tipNamed', name: shown.name, ...money };
      if (shown.message !== null)
        return { title, text: { key: 'message', message: shown.message } };
      return { title, text: options.test && options.showMessage ? { key: 'testMessage' } : null };
    }
  }
}

// ── The browser source ────────────────────────────────────────────────

/** Close codes of the source's socket (API: stream-follow.ts, routes/stream-alerts.ts). */
export const SOURCE_CLOSE = {
  done: 1000,
  failed: 1011,
  badHello: 4400,
  gone: 4404,
  tooMany: 4429,
} as const;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function shownOf(value: unknown): StreamAlertShown | null {
  if (!isObject(value)) return null;
  // The fan's display name (F-46); anything but text names nobody.
  const name = typeof value.name === 'string' ? value.name : null;
  if (value.kind === 'member' && (value.tier === null || typeof value.tier === 'string')) {
    return { kind: 'member', tier: value.tier, name };
  }
  if (value.kind === 'purchase') return { kind: 'purchase', name };
  if (
    value.kind === 'tip' &&
    typeof value.amount === 'number' &&
    Number.isSafeInteger(value.amount) &&
    typeof value.currency === 'string' &&
    (value.message === null || typeof value.message === 'string')
  ) {
    return {
      kind: 'tip',
      amount: value.amount,
      currency: value.currency,
      message: value.message,
      name,
    };
  }
  return null;
}

/** A frame of the socket, or null for anything else. */
export function sourceMessage(data: unknown): SourceMessage | null {
  if (typeof data !== 'string') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  if (!isObject(parsed)) return null;
  if (parsed.type === 'ready') return { type: 'ready' };
  if (parsed.type === 'settings') return { type: 'settings' };
  if (
    parsed.type === 'alert' &&
    typeof parsed.id === 'string' &&
    typeof parsed.test === 'boolean' &&
    typeof parsed.createdAt === 'string'
  ) {
    const shown = shownOf(parsed.shown);
    if (shown === null) return null;
    return { type: 'alert', id: parsed.id, test: parsed.test, createdAt: parsed.createdAt, shown };
  }
  return null;
}

/** When the look is read again: a minute before its links end, at the earliest after 30 s. */
export function lookRefreshMs(look: SourceView, now: number): number | null {
  const ends = [look.image, look.sound]
    .filter((file): file is SignedFile => file !== null)
    .map((file) => Date.parse(file.expiresAt))
    .filter((ms) => Number.isFinite(ms));
  if (ends.length === 0) return null;
  return Math.max(30_000, Math.min(...ends) - now - 60_000);
}

export interface SourceSocket {
  send(text: string): void;
  close(): void;
}

export interface SourceSocketEvents {
  readonly opened: () => void;
  readonly message: (data: unknown) => void;
  readonly closed: (code?: number) => void;
}

export interface SourceFollowDeps {
  readonly token: string;
  /** Opens the socket; may throw where the browser has none. */
  readonly open: (events: SourceSocketEvents) => SourceSocket;
  /** A new alert, each once, in the order they came. */
  readonly onAlert: (alert: SourceAlert) => void;
  /** The look changed: read it again. */
  readonly onSettings: () => void;
  /** The link holds no more, for now: nothing to show. */
  readonly onGone: () => void;
  /** The socket is open and the link holds. */
  readonly onReady: () => void;
  /** Waits before opening again after the socket ended early, growing to the last. */
  readonly retryMs: readonly number[];
  /** Waits this long before asking again after the link held no more. */
  readonly goneMs: number;
  readonly setTimer: (run: () => void, ms: number) => unknown;
  readonly clearTimer: (timer: unknown) => void;
}

/** How many ids of alerts shown a source remembers, so none shows twice. */
const SEEN_KEPT = 200;

/**
 * Follows the alerts of a page as a browser source (F-74 point 4). The token
 * goes as the first message, with the last alert shown: the server then
 * sends what came after it, else the alerts of the replay. A socket that
 * ends after its time opens again at once; one that ends early, after a
 * growing wait. A link that holds no more (renewed, page locked, «Stream»
 * off) shows nothing and is asked again after `goneMs`, so a page unlocked
 * comes back without anyone touching OBS. A malformed token stops.
 */
export function followSource(deps: SourceFollowDeps): () => void {
  let stopped = false;
  let socket: SourceSocket | null = null;
  let timer: unknown = null;
  let failures = 0;
  let last: string | null = null;
  const seen: string[] = [];

  function later(run: () => void, ms: number) {
    if (timer !== null) deps.clearTimer(timer);
    timer = deps.setTimer(() => {
      timer = null;
      run();
    }, ms);
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    if (timer !== null) deps.clearTimer(timer);
    timer = null;
    socket?.close();
    socket = null;
  }

  function retry() {
    const wait = deps.retryMs[Math.min(failures, deps.retryMs.length - 1)] ?? deps.goneMs;
    failures += 1;
    later(connect, wait);
  }

  function connect() {
    if (stopped) return;
    let ready = false;
    let current: SourceSocket | null = null;
    try {
      current = deps.open({
        opened: () => {
          current?.send(JSON.stringify({ type: 'hello', token: deps.token, after: last }));
        },
        message: (data) => {
          const frame = sourceMessage(data);
          if (frame === null || stopped) return;
          if (frame.type === 'ready') {
            ready = true;
            failures = 0;
            deps.onReady();
            return;
          }
          if (frame.type === 'settings') {
            deps.onSettings();
            return;
          }
          if (seen.includes(frame.id)) return;
          seen.push(frame.id);
          if (seen.length > SEEN_KEPT) seen.shift();
          last = frame.id;
          deps.onAlert({
            id: frame.id,
            test: frame.test,
            createdAt: frame.createdAt,
            shown: frame.shown,
          });
        },
        closed: (code) => {
          if (socket === current) socket = null;
          if (stopped) return;
          if (code === SOURCE_CLOSE.badHello) {
            stop();
            deps.onGone();
            return;
          }
          if (code === SOURCE_CLOSE.gone) {
            deps.onGone();
            later(connect, deps.goneMs);
            return;
          }
          if (ready && code === SOURCE_CLOSE.done) {
            connect();
            return;
          }
          if (code === SOURCE_CLOSE.tooMany) failures = deps.retryMs.length;
          retry();
        },
      });
      socket = current;
    } catch {
      socket = null;
      retry();
    }
  }

  connect();
  return stop;
}

/** The alerts still to show after one more arrived; each shows once. */
export function withQueued(
  queue: readonly SourceAlert[],
  alert: SourceAlert,
): readonly SourceAlert[] {
  return queue.some((entry) => entry.id === alert.id) ? queue : [...queue, alert];
}
