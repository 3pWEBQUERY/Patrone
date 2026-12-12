import { describe, expect, it } from 'vitest';
import {
  cardCategory,
  cardPicture,
  DEVICE_WATCHLIST_KEY,
  DEVICE_WATCHLIST_MAX,
  discoverHref,
  feedPath,
  NO_FILTER,
  queryFromSearch,
  readDeviceWatchlist,
  searchText,
  toggled,
  writeDeviceWatchlist,
  type DeviceStorage,
} from './model';

function memoryStorage(initial: Record<string, string> = {}): DeviceStorage & {
  readonly data: Map<string, string>;
} {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

const A = '0193f1e2-0000-7000-8000-00000000000a';
const B = '0193f1e2-0000-7000-8000-00000000000b';

describe('the feed’s addresses', () => {
  it('asks the API with the filter and leaves out defaults', () => {
    expect(feedPath(NO_FILTER, 0, 8)).toBe('/v1/discover?limit=8');
    expect(feedPath({ q: '  Mira   Vale ', category: 'music' }, 12, 12)).toBe(
      '/v1/discover?q=Mira+Vale&category=music&offset=12&limit=12',
    );
    expect(searchText('x'.repeat(150))).toHaveLength(100);
  });

  it('shares /entdecken with the filter and reads it back', () => {
    expect(discoverHref(NO_FILTER)).toBe('/entdecken');
    const href = discoverHref({ q: 'Zürich', category: 'art' });
    expect(href).toBe('/entdecken?suche=Z%C3%BCrich&kategorie=art');
    const params = Object.fromEntries(new URL(href, 'https://aera.test').searchParams);
    expect(queryFromSearch(params)).toEqual({ q: 'Zürich', category: 'art' });
    // «Etwas anderes» is only under «Alle»; unknown values are ignored.
    expect(queryFromSearch({ kategorie: 'other' })).toEqual(NO_FILTER);
    expect(queryFromSearch({ suche: ['a', 'b'], kategorie: ['music'] })).toEqual({
      q: 'a',
      category: 'music',
    });
  });
});

describe('a card', () => {
  const card = { creatorId: A, types: ['music', 'art'] as const, avatar: null, cover: null };

  it('shows the first type and the cover before the profile picture', () => {
    expect(cardCategory(card)).toBe('music');
    expect(cardCategory({ types: [] })).toBeNull();
    expect(cardPicture(card)).toBeNull();
    expect(cardPicture({ ...card, avatar: { id: 'p' } })).toEqual({
      src: `/v1/creators/${A}/media/p/files/s400`,
    });
    expect(cardPicture({ ...card, avatar: { id: 'p' }, cover: { id: 'c' } })?.src).toBe(
      `/v1/creators/${A}/media/c/files/w900`,
    );
  });
});

describe('the watch list on the device', () => {
  it('keeps ids only, without doubles, the newest first', () => {
    const storage = memoryStorage({
      [DEVICE_WATCHLIST_KEY]: JSON.stringify([A, 'nope', 3, A.toUpperCase(), B]),
    });
    expect(readDeviceWatchlist(storage)).toEqual([A, B]);
    expect(readDeviceWatchlist(memoryStorage({ [DEVICE_WATCHLIST_KEY]: '{' }))).toEqual([]);
    expect(readDeviceWatchlist(memoryStorage({ [DEVICE_WATCHLIST_KEY]: '{}' }))).toEqual([]);
    expect(readDeviceWatchlist(null)).toEqual([]);
  });

  it('saves and removes, with a limit', () => {
    expect(toggled([A], B, true)).toEqual([B, A]);
    expect(toggled([B, A], B, false)).toEqual([A]);
    expect(toggled([A], A, true)).toEqual([A]);
    const many = Array.from(
      { length: DEVICE_WATCHLIST_MAX },
      (_, i) => `0193f1e2-0000-7000-8000-${String(i).padStart(12, '0')}`,
    );
    const next = toggled(many, B, true);
    expect(next).toHaveLength(DEVICE_WATCHLIST_MAX);
    expect(next[0]).toBe(B);
  });

  it('writes the list, removes it when empty and survives a refusing browser', () => {
    const storage = memoryStorage();
    expect(writeDeviceWatchlist(storage, [A])).toBe(true);
    expect(storage.data.get(DEVICE_WATCHLIST_KEY)).toBe(JSON.stringify([A]));
    expect(writeDeviceWatchlist(storage, [])).toBe(true);
    expect(storage.data.has(DEVICE_WATCHLIST_KEY)).toBe(false);
    expect(writeDeviceWatchlist(null, [A])).toBe(false);
    const refusing: DeviceStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => undefined,
    };
    expect(writeDeviceWatchlist(refusing, [A])).toBe(false);
  });
});
