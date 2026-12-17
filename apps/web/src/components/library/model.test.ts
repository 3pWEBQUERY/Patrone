import { describe, expect, it } from 'vitest';
import {
  clockText,
  downloadPath,
  linkedPostId,
  ordersPath,
  pendingExport,
  percentOf,
  positionPath,
  postLink,
  shopLink,
  spotOf,
  withMoreOrders,
  type BoughtOrderView,
  type ExportView,
} from './model';

const exportOf = (id: string, status: ExportView['status']): ExportView => ({
  id,
  status,
  locale: 'de-CH',
  requestedAt: '2026-12-11T10:00:00.000Z',
  finishedAt: null,
  expiresAt: null,
  byteSize: null,
  available: status === 'ready',
  fileName: null,
});

describe('fan area model', () => {
  it('builds the API paths with encoded ids', () => {
    expect(positionPath({ creatorId: 'c1', postId: 'p/1', mediaId: 'm 1' })).toBe(
      '/v1/creators/c1/posts/p%2F1/media/m%201/position',
    );
    expect(downloadPath('e/1')).toBe('/v1/me/exports/e%2F1/download');
  });

  it('finds the export being written, if any', () => {
    expect(pendingExport([])).toBeNull();
    expect(pendingExport([exportOf('a', 'ready'), exportOf('b', 'failed')])).toBeNull();
    expect(pendingExport([exportOf('a', 'ready'), exportOf('b', 'queued')])?.id).toBe('b');
    expect(pendingExport([exportOf('c', 'running'), exportOf('d', 'expired')])?.id).toBe('c');
  });

  it('saves whole milliseconds, never past the known length', () => {
    expect(spotOf(12.3456, null)).toBe(12_345);
    expect(spotOf(12.3456, 10_000)).toBe(10_000);
    expect(spotOf(0, 10_000)).toBe(0);
    expect(spotOf(-1, null)).toBe(0);
    expect(spotOf(Number.NaN, 10_000)).toBe(0);
    expect(spotOf(Number.POSITIVE_INFINITY, null)).toBe(0);
  });

  it('writes spots and lengths as a clock', () => {
    expect(clockText(0)).toBe('0:00');
    expect(clockText(5_999)).toBe('0:05');
    expect(clockText(245_000)).toBe('4:05');
    expect(clockText(3_723_000)).toBe('1:02:03');
    expect(clockText(-5)).toBe('0:00');
  });

  it('turns a share into a whole percentage from 0 to 100', () => {
    expect(percentOf(0)).toBe(0);
    expect(percentOf(0.426)).toBe(43);
    expect(percentOf(1.2)).toBe(100);
    expect(percentOf(-0.1)).toBe(0);
  });

  it('links a post on its page and reads such a link back', () => {
    const link = postLink('https://mara.aera.ch/', 'post_1');
    expect(link).toBe('https://mara.aera.ch/beitraege#beitrag-post_1');
    expect(shopLink('https://mara.aera.ch/')).toBe('https://mara.aera.ch/shop');
    expect(linkedPostId(new URL(link).hash)).toBe('post_1');
    expect(linkedPostId('#beitrag-0b6f-4c2e')).toBe('0b6f-4c2e');
    expect(linkedPostId('')).toBeNull();
    expect(linkedPostId('#sec-shop')).toBeNull();
    expect(linkedPostId('#beitrag-')).toBeNull();
    expect(linkedPostId('#beitrag-a<b')).toBeNull();
  });
});

describe('purchases in the library', () => {
  const order = (id: string): BoughtOrderView => ({
    id,
    creatorId: 'c1',
    pageName: 'Mara',
    kind: 'tip',
    title: null,
    amount: 500,
    currency: 'CHF',
    paidAt: '2026-12-11T10:00:00.000Z',
    receiptNumber: null,
    licenseKey: null,
    refunds: [],
    refundedInFull: false,
  });

  it('asks for the purchases page by page', () => {
    expect(ordersPath(null)).toBe('/v1/me/orders');
    expect(ordersPath('a+b/c')).toBe('/v1/me/orders?cursor=a%2Bb%2Fc');
  });

  it('adds the next page after the purchases shown, each once', () => {
    const shown = [order('o1'), order('o2')];
    expect(withMoreOrders(shown, [order('o2'), order('o3')]).map((entry) => entry.id)).toEqual([
      'o1',
      'o2',
      'o3',
    ]);
    expect(withMoreOrders([], [])).toEqual([]);
  });
});
