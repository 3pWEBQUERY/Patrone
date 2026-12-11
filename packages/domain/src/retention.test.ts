import { describe, expect, it } from 'vitest';
import { trashCutoff } from './retention.js';

describe('trashCutoff', () => {
  it('lies the retention period before now', () => {
    expect(trashCutoff(new Date('2026-12-31T08:00:00Z'), 30).toISOString()).toBe(
      '2026-12-01T08:00:00.000Z',
    );
  });

  it('rejects periods that are not whole positive days', () => {
    expect(() => trashCutoff(new Date(), 0)).toThrow(RangeError);
    expect(() => trashCutoff(new Date(), 1.5)).toThrow(RangeError);
  });
});
