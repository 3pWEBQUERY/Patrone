import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  decodeStreamAlertEvent,
  decodeStreamAlertRaised,
  encodeStreamAlertRaised,
  encodeStreamSourceChanged,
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

  it('tells a new alert from a changed link or changed settings', () => {
    const creatorId = randomUUID();
    const alertId = randomUUID();
    expect(decodeStreamAlertEvent(encodeStreamAlertRaised({ creatorId, alertId }))).toEqual({
      type: 'raised',
      creatorId,
      alertId,
    });
    for (const change of ['link', 'settings'] as const) {
      const message = encodeStreamSourceChanged({
        creatorId,
        change,
        token: 'geheim',
      } as { creatorId: string; change: typeof change });
      expect(JSON.parse(message)).toEqual({ creatorId, change });
      expect(decodeStreamAlertEvent(message)).toEqual({ type: 'changed', creatorId, change });
      // A change is no new alert.
      expect(decodeStreamAlertRaised(message)).toBeNull();
    }
  });

  it('turns away a message that is neither', () => {
    const id = randomUUID();
    for (const message of [
      'kein json',
      '[]',
      JSON.stringify({ creatorId: id }),
      JSON.stringify({ creatorId: id, change: 'colour' }),
      JSON.stringify({ creatorId: 'keine-uuid', change: 'link' }),
      JSON.stringify({ creatorId: id, alertId: id, change: 'link' }),
      JSON.stringify({ creatorId: id, alertId: 7 }),
    ]) {
      expect(decodeStreamAlertEvent(message), message).toBeNull();
    }
  });
});
