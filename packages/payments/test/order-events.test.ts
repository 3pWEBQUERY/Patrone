import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decodeOrderChanged, encodeOrderChanged } from '../src/order-events.js';

describe('the word that an order changed', () => {
  it('names the order and its creator, and nothing else', () => {
    const event = { creatorId: randomUUID(), orderId: randomUUID() };
    const message = encodeOrderChanged({ ...event, status: 'paid' } as typeof event);
    expect(JSON.parse(message)).toEqual(event);
    expect(decodeOrderChanged(message)).toEqual(event);
  });

  it('turns away a message that is not one', () => {
    const id = randomUUID();
    for (const message of [
      'kein json',
      'null',
      '"text"',
      '[]',
      JSON.stringify({ creatorId: id }),
      JSON.stringify({ creatorId: id, orderId: 'keine-uuid' }),
      JSON.stringify({ creatorId: 7, orderId: id }),
    ]) {
      expect(decodeOrderChanged(message), message).toBeNull();
    }
  });
});
