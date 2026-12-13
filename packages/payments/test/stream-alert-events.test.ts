import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  decodeStreamAlertRaised,
  encodeStreamAlertRaised,
  STREAM_ALERT_EVENTS_CHANNEL,
} from '../src/stream-alert-events.js';

describe('the word that a page has a new stream alert', () => {
  it('names the page and the alert, and nothing else', () => {
    const event = { creatorId: randomUUID(), alertId: randomUUID() };
    const message = encodeStreamAlertRaised({
      ...event,
      amount: 500,
      message: 'Hallo',
    } as typeof event);
    expect(JSON.parse(message)).toEqual(event);
    expect(decodeStreamAlertRaised(message)).toEqual(event);
    expect(STREAM_ALERT_EVENTS_CHANNEL).toBe('aera:stream-alerts:changed');
  });

  it('turns away a message that is not one', () => {
    const id = randomUUID();
    for (const message of [
      'kein json',
      'null',
      '"text"',
      '[]',
      JSON.stringify({ creatorId: id }),
      JSON.stringify({ creatorId: id, alertId: 'keine-uuid' }),
      JSON.stringify({ creatorId: 7, alertId: id }),
    ]) {
      expect(decodeStreamAlertRaised(message), message).toBeNull();
    }
  });
});
