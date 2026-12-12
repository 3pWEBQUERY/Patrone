import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  decodeMembershipChanged,
  encodeMembershipChanged,
  MEMBERSHIP_EVENTS_CHANNEL,
} from '../src/membership-events.js';
import { ORDER_EVENTS_CHANNEL } from '../src/order-events.js';

describe('the word that a membership changed', () => {
  it('names the membership and its creator, and nothing else', () => {
    const event = { creatorId: randomUUID(), subscriptionId: randomUUID() };
    const message = encodeMembershipChanged({ ...event, status: 'active' } as typeof event);
    expect(JSON.parse(message)).toEqual(event);
    expect(decodeMembershipChanged(message)).toEqual(event);
  });

  it('goes over its own channel, not the one for orders', () => {
    expect(MEMBERSHIP_EVENTS_CHANNEL).not.toBe(ORDER_EVENTS_CHANNEL);
  });

  it('turns away a message that is not one', () => {
    const id = randomUUID();
    for (const message of [
      'kein json',
      'null',
      '"text"',
      '[]',
      JSON.stringify({ creatorId: id }),
      JSON.stringify({ creatorId: id, orderId: id }),
      JSON.stringify({ creatorId: id, subscriptionId: 'keine-uuid' }),
      JSON.stringify({ creatorId: 7, subscriptionId: id }),
    ]) {
      expect(decodeMembershipChanged(message), message).toBeNull();
    }
  });
});
