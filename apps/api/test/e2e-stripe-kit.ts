import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { signTestEvent, thinEvent } from '@aera/payments/testing';

/**
 * What the parts of the local Stripe stand-in share (see e2e-stripe.ts):
 * the shape of a call and its reply, Stripe's error shape, form fields,
 * and the signed thin events it sends to the API's webhook.
 */

export interface Call {
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  readonly headers: IncomingMessage['headers'];
  readonly json: Record<string, unknown>;
  readonly form: URLSearchParams;
}

export type Reply = { status: number; body: unknown };

export const id = (prefix: string) => `${prefix}_e2e${randomBytes(8).toString('hex')}`;

export const seconds = (at: Date) => Math.floor(at.getTime() / 1000);

export function stripeError(status: number, type: string, message: string, code?: string): Reply {
  return { status, body: { error: { type, message, ...(code === undefined ? {} : { code }) } } };
}

export const missing = (what: string) =>
  stripeError(404, 'invalid_request_error', `No such ${what}`, 'resource_missing');

export const invalid = (message: string) => stripeError(400, 'invalid_request_error', message);

export const emptyList = (url: string) => ({ object: 'list', data: [], has_more: false, url });

/** Form fields under a prefix, e.g. metadata[aera_order_id] as aera_order_id. */
export function fieldsUnder(form: URLSearchParams, prefix: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const [key, value] of form.entries()) {
    if (key.startsWith(`${prefix}[`) && key.endsWith(']') && !key.includes('][')) {
      found[key.slice(prefix.length + 1, -1)] = value;
    }
  }
  return found;
}

/** A form value, or an object of them, as Stripe's nested keys (a[b][0]=…) build it. */
export type Field = string | { [key: string]: Field };

/** Stripe's form data as nested objects; an array is an object with keys 0, 1, … */
export function nestedForm(form: URLSearchParams): Record<string, Field> {
  const root: Record<string, Field> = {};
  for (const [key, value] of form.entries()) {
    const parts = key.replace(/\]/g, '').split('[');
    let node = root;
    parts.forEach((part, index) => {
      if (index === parts.length - 1) {
        node[part] = value;
        return;
      }
      if (typeof node[part] !== 'object') node[part] = {};
      node = node[part] as Record<string, Field>;
    });
  }
  return root;
}

/** The text values of an object of nested form data, e.g. metadata. */
export function stringsOf(field: Field | undefined): Record<string, string> {
  const found: Record<string, string> = {};
  if (field === undefined || typeof field === 'string') return found;
  for (const [key, value] of Object.entries(field)) {
    if (typeof value === 'string') found[key] = value;
  }
  return found;
}

/** The value at a path of nested form data, if it is one. */
export function text(field: Field | undefined, ...path: string[]): string | undefined {
  let node = field;
  for (const part of path) {
    if (node === undefined || typeof node === 'string') return undefined;
    node = node[part];
  }
  return typeof node === 'string' ? node : undefined;
}

/** The object at a path of nested form data, if it is one. */
export function part(
  field: Field | undefined,
  ...path: string[]
): Record<string, Field> | undefined {
  let node = field;
  for (const key of path) {
    if (node === undefined || typeof node === 'string') return undefined;
    node = node[key];
  }
  return node === undefined || typeof node === 'string' ? undefined : node;
}

/** The entries of an encoded array, in order. */
export function entries(field: Field | undefined): Field[] {
  if (field === undefined || typeof field === 'string') return [];
  return Object.keys(field)
    .filter((key) => /^\d+$/.test(key))
    .sort((a, b) => Number(a) - Number(b))
    .map((key) => field[key] as Field);
}

/** What a call asks Stripe to expand, from its query or its form. */
export function expandsOf(call: Call): Set<string> {
  const found = new Set<string>();
  for (const source of [call.query, call.form]) {
    for (const [key, value] of source.entries()) {
      if (key.startsWith('expand')) found.add(value);
    }
  }
  return found;
}

/**
 * Stripe's fee for the stand-in: a fixed test value per payment (2.9 % and
 * 30 minor units), booked in the payment's own currency.
 */
export const testFee = (amount: number) => Math.round(amount * 0.029) + 30;

export async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

export function json(response: ServerResponse, status: number, body: unknown): void {
  // The stand-in's Stripe.js pays from the page's origin.
  response.writeHead(status, {
    'content-type': 'application/json',
    'access-control-allow-origin': '*',
  });
  response.end(JSON.stringify(body));
}

export interface Webhook {
  readonly url: string;
  readonly secret: string;
}

/** Pauses before each new send of an event whose connection failed. */
const RESEND_AFTER_MS = [200, 600] as const;

/**
 * Sends Stripe's thin events to the API's webhook, signed as Stripe signs
 * them, one after the other in the order they were queued. A call that
 * queues events answers first; Stripe too tells of a change after it.
 */
export function createOutbox(webhook: Webhook) {
  let chain: Promise<void> = Promise.resolve();
  const queued: { type: string; related: { id: string; type: string } }[] = [];

  async function deliver(type: string, related: { id: string; type: string }): Promise<void> {
    const payload = thinEvent({ id: id('evt_test'), type, relatedObject: related });
    const response = await post(payload);
    if (!response.ok) throw new Error(`The webhook answered ${response.status} to ${type}`);
  }

  /**
   * Posts one event. When the connection fails before an answer comes (the
   * web server dropped a kept-alive socket), the same event goes again, as
   * Stripe too sends an event again; the webhook takes an event once by its
   * id. An answer, even an error, is final.
   */
  async function post(payload: string): Promise<Response> {
    for (const wait of RESEND_AFTER_MS) {
      try {
        return await send(payload);
      } catch (error) {
        if (!(error instanceof TypeError)) throw error;
        await delay(wait);
      }
    }
    return send(payload);
  }

  function send(payload: string): Promise<Response> {
    return fetch(webhook.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': signTestEvent(payload, webhook.secret),
      },
      body: payload,
    });
  }

  return {
    /** Notes an event, to be sent at the next flush. */
    queue(type: string, related: { id: string; type: string }): void {
      queued.push({ type, related });
    },
    /** Sends what was queued; resolves once the webhook took all of it. */
    flush(): Promise<void> {
      const batch = queued.splice(0);
      chain = chain
        .catch(() => undefined)
        .then(async () => {
          for (const event of batch) await deliver(event.type, event.related);
        });
      return chain;
    },
  };
}

export type Outbox = ReturnType<typeof createOutbox>;
