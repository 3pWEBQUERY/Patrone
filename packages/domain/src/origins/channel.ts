/**
 * Where a fan came from before a purchase (F-48, W-3). A channel is one of
 * three kinds: «Direkt», «Suche», or a name: the channel of a short link the
 * creator made, or the `utm_source` of the address. The last channel before
 * a purchase counts. These rules decide the channel of an arrival on a page;
 * whether it is kept at all is the consent's to say (F-08).
 */

export const CHANNEL_KINDS = ['direct', 'search', 'named'] as const;
export type ChannelKind = (typeof CHANNEL_KINDS)[number];

export interface Channel {
  readonly kind: ChannelKind;
  /** The channel's name; only for `named`. */
  readonly name: string | null;
}

export const DIRECT: Channel = { kind: 'direct', name: null };
export const SEARCH: Channel = { kind: 'search', name: null };

/** Longest name of a channel, as the creator gives it or as `utm_source` says it. */
export const CHANNEL_NAME_MAX = 40;

/**
 * The channels of the studio's template, written as they are known; a
 * `utm_source` of `instagram` is the channel «Instagram».
 */
const KNOWN_NAMES = new Map(
  ['Instagram', 'YouTube', 'Twitch'].map((name) => [name.toLowerCase(), name]),
);

/**
 * A channel's name as it is kept: spaces trimmed and collapsed, the known
 * channels in their own spelling. Null for an empty or too long name, or
 * one with control characters.
 */
export function channelName(raw: string): string | null {
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(raw)) return null;
  const name = raw.trim().replace(/\s+/g, ' ');
  if (name.length === 0 || [...name].length > CHANNEL_NAME_MAX) return null;
  return KNOWN_NAMES.get(name.toLowerCase()) ?? name;
}

export function namedChannel(name: string): Channel {
  const kept = channelName(name);
  if (kept === null) throw new RangeError('Not the name of a channel');
  return { kind: 'named', name: kept };
}

/**
 * Names in the host of a search engine's address (google.ch, www.bing.com,
 * search.brave.com …). Not exhaustive: a search engine not named here is
 * «Direkt», as any other site.
 */
const SEARCH_LABELS = new Set([
  'google',
  'bing',
  'duckduckgo',
  'ecosia',
  'startpage',
  'qwant',
  'yandex',
  'baidu',
  'swisscows',
]);
const SEARCH_HOSTS = ['search.ch', 'search.brave.com', 'search.yahoo.com'];

export function isSearchHost(host: string): boolean {
  const lower = host.toLowerCase().replace(/\.$/, '');
  if (SEARCH_HOSTS.some((known) => lower === known || lower.endsWith(`.${known}`))) return true;
  return lower.split('.').some((label) => SEARCH_LABELS.has(label));
}

export interface Arrival {
  /** `utm_source` of the address; null without one. */
  readonly source: string | null;
  /** The address the browser came from (`document.referrer`); empty or null for none. */
  readonly referrer: string | null;
  /** The host of the page, e.g. `mara.aera.ch`. */
  readonly pageHost: string;
}

/**
 * The channel of an arrival on a page (short links aside, which name their
 * channel themselves): `utm_source`, else the address it came from: a
 * search engine is «Suche», anything else «Direkt». A step within the same
 * page is no arrival: null, the channel stays as it was.
 */
export function arrivalChannel(arrival: Arrival): Channel | null {
  if (arrival.source !== null) {
    const name = channelName(arrival.source);
    if (name !== null) return { kind: 'named', name };
  }
  const referrer = arrival.referrer?.trim() ?? '';
  if (referrer === '') return DIRECT;
  let host: string;
  try {
    host = new URL(referrer).hostname.toLowerCase();
  } catch {
    return DIRECT;
  }
  if (host === arrival.pageHost.toLowerCase()) return null;
  return isSearchHost(host) ? SEARCH : DIRECT;
}

/** The channel as the browser keeps it, in a cookie of the page (F-48). */
export function channelCookieValue(channel: Channel): string {
  if (channel.kind !== 'named') return channel.kind;
  if (channel.name === null) throw new RangeError('A named channel needs its name');
  return `named:${encodeURIComponent(channel.name)}`;
}

/** The channel a cookie holds; null for anything else. */
export function channelOfCookie(value: string | undefined): Channel | null {
  if (value === undefined) return null;
  if (value === 'direct') return DIRECT;
  if (value === 'search') return SEARCH;
  if (!value.startsWith('named:')) return null;
  let raw: string;
  try {
    raw = decodeURIComponent(value.slice('named:'.length));
  } catch {
    return null;
  }
  const name = channelName(raw);
  return name === null || name !== raw ? null : { kind: 'named', name };
}

// ── Short links ──────────────────────────────────────────────────────────

/** Letters and digits of a short link's code, without the ones easily confused. */
export const SHORT_LINK_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export const SHORT_LINK_CODE_LENGTH = 7;
/** Short links one creator keeps at most; a bound against misuse, not a plan. */
export const SHORT_LINKS_PER_CREATOR = 100;

export function isShortLinkCode(code: string): boolean {
  if (code.length !== SHORT_LINK_CODE_LENGTH) return false;
  return [...code].every((char) => SHORT_LINK_ALPHABET.includes(char));
}

/**
 * A new code from random bytes (one per letter). Each byte is taken modulo
 * the alphabet only below the largest multiple of its length, so every
 * letter is as likely; a byte above is skipped and needs another.
 */
export function shortLinkCode(randomBytes: (count: number) => Uint8Array): string {
  const size = SHORT_LINK_ALPHABET.length;
  const limit = 256 - (256 % size);
  let code = '';
  while (code.length < SHORT_LINK_CODE_LENGTH) {
    for (const byte of randomBytes(SHORT_LINK_CODE_LENGTH)) {
      if (byte >= limit) continue;
      code += SHORT_LINK_ALPHABET[byte % size];
      if (code.length === SHORT_LINK_CODE_LENGTH) break;
    }
  }
  return code;
}
