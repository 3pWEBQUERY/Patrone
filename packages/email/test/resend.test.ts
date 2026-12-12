import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createResendMailer, MailRefusedError, renderEmail, type EmailJob } from '../src/index.js';

/**
 * The Resend mailer against a stand-in on localhost: what it sends, and how
 * it reads each answer. The real service is not reachable from tests (and
 * must not be: a test never sends real e-mail).
 */

interface Received {
  method: string | undefined;
  url: string | undefined;
  headers: IncomingMessage['headers'];
  body: Record<string, unknown>;
}

type Answer = { status: number; body: string; delayMs?: number };

let server: Server;
let apiUrl: string;
let received: Received[] = [];
let answers: Answer[] = [];

beforeAll(async () => {
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      received.push({
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>,
      });
      const answer = answers.shift() ?? { status: 200, body: '{"id":"re-id-1"}' };
      setTimeout(() => {
        response.writeHead(answer.status, { 'content-type': 'application/json' });
        response.end(answer.body);
      }, answer.delayMs ?? 0);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  received = [];
  answers = [];
});

const KEY = 're_test_0123456789';
const TO = 'lea@example.test';
const LINK = 'http://aera.localhost:3000/anmelden/link#token=geheim';

const job: EmailJob = {
  kind: 'sign_in_link',
  to: TO,
  locale: 'de-CH',
  url: LINK,
  validMinutes: 15,
};

const mailer = (timeoutMs?: number) =>
  createResendMailer({
    apiKey: KEY,
    apiUrl,
    from: 'Aera <hallo@aera.localhost>',
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });

/** The error a failed send throws, checked never to name the recipient, link or key. */
async function failure(send: Promise<unknown>): Promise<Error> {
  const error = await send.then(
    () => {
      throw new Error('expected the send to fail');
    },
    (reason: unknown) => reason as Error,
  );
  for (const secret of [TO, LINK, 'geheim', KEY]) expect(error.message).not.toContain(secret);
  return error;
}

describe('sending through Resend (F-18)', () => {
  it('posts the e-mail to /emails with the key, and gives back Resend’s id', async () => {
    const email = renderEmail(job);
    const result = await mailer().send(TO, email, { idempotencyKey: 'email-key-1' });
    expect(result).toEqual({ messageId: 're-id-1' });
    expect(received).toHaveLength(1);
    const [request] = received;
    expect(request).toMatchObject({ method: 'POST', url: '/emails' });
    expect(request?.headers).toMatchObject({
      authorization: `Bearer ${KEY}`,
      'content-type': 'application/json',
      'idempotency-key': 'email-key-1',
    });
    expect(request?.body).toEqual({
      from: 'Aera <hallo@aera.localhost>',
      to: [TO],
      subject: 'Dein Link zum Anmelden',
      html: email.html,
      text: email.text,
    });
  });

  it('passes on header lines such as List-Unsubscribe, and sends no key it was not given', async () => {
    const unsubscribeUrl = 'http://aera.localhost:3000/v1/notifications/unsubscribe?t=abc';
    await mailer().send(
      TO,
      renderEmail({
        kind: 'new_post',
        to: TO,
        locale: 'de-CH',
        pageName: 'Mara',
        title: 'Neue Demo',
        text: 'Heute im Studio.',
        whole: true,
        postUrl: 'http://mara.aera.localhost:3000/',
        unsubscribeUrl,
      }),
    );
    expect(received[0]?.headers['idempotency-key']).toBeUndefined();
    expect(received[0]?.body['headers']).toEqual({
      'List-Unsubscribe': `<${unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
  });

  it.each([
    [
      422,
      '{"name":"validation_error","message":"Invalid `to` field: lea@example.test"}',
      'validation_error',
    ],
    [403, '{"name":"invalid_from_address","message":"…"}', 'invalid_from_address'],
    [401, '{"name":"invalid_api_key","message":"…"}', 'invalid_api_key'],
    [409, '{"name":"invalid_idempotent_request","message":"…"}', 'invalid_idempotent_request'],
    [400, 'not json', 'error'],
    [400, '{"name":"Some Name With Spaces"}', 'error'],
  ])('takes %i %s as a refusal that no retry gets past', async (status, body, reason) => {
    answers = [{ status, body }];
    const error = await failure(mailer().send(TO, renderEmail(job), { idempotencyKey: 'k' }));
    expect(error).toBeInstanceOf(MailRefusedError);
    expect(error).toMatchObject({ reason, status });
    expect(error.message).toBe(`e-mail refused: ${reason} (${status})`);
  });

  it.each([
    [429, '{"name":"rate_limit_exceeded","message":"…"}'],
    [429, '{"name":"daily_quota_exceeded","message":"…"}'],
    [500, '{"name":"application_error","message":"…"}'],
    [503, '<html>Service Unavailable</html>'],
    [408, ''],
    [409, '{"name":"concurrent_idempotent_requests","message":"…"}'],
  ])('takes %i %s as a failure to try again', async (status, body) => {
    answers = [{ status, body }];
    const error = await failure(mailer().send(TO, renderEmail(job), { idempotencyKey: 'k' }));
    expect(error).not.toBeInstanceOf(MailRefusedError);
    expect(error.message).toMatch(new RegExp(`^e-mail service failed: [a-z_]+ \\(${status}\\)$`));
  });

  it('tries again when the answer has no id, as the e-mail may be on its way', async () => {
    answers = [
      { status: 200, body: '{}' },
      { status: 200, body: 'not json' },
    ];
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const error = await failure(mailer().send(TO, renderEmail(job), { idempotencyKey: 'k' }));
      expect(error).not.toBeInstanceOf(MailRefusedError);
      expect(error.message).toBe('e-mail service answered without an id (200)');
    }
  });

  it('gives up on a slow answer after its time and on a service it cannot reach', async () => {
    answers = [{ status: 200, body: '{"id":"late"}', delayMs: 1_000 }];
    const slow = await failure(mailer(100).send(TO, renderEmail(job)));
    expect(slow.message).toBe('e-mail service not reached (timeout)');

    const nowhere = createResendMailer({
      apiKey: KEY,
      // Port 1 on localhost: nothing listens there.
      apiUrl: 'http://127.0.0.1:1',
      from: 'Aera <hallo@aera.localhost>',
    });
    const unreachable = await failure(nowhere.send(TO, renderEmail(job)));
    expect(unreachable.message).toBe('e-mail service not reached (network)');
    nowhere.close();
  });
});
