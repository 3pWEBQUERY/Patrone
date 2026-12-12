import { MailRefusedError, type Mailer } from './mailer.js';

/**
 * Sends through the HTTP API of Resend (F-18), behind the same interface as
 * SMTP. Built from Resend's official Node SDK (`resend` 6.44 on npm): the
 * request is `POST /emails` with a bearer key, the body has `from`, `to`,
 * `subject`, `html`, `text` and `headers`, the answer carries the `id`, and
 * the `Idempotency-Key` header makes a repeated attempt of one e-mail a
 * no-op. The SDK is not a dependency: one request does not need it.
 *
 * The EU region is a property of the sending domain at Resend (eu-west-1),
 * chosen when the domain is added; the API address is the same for every
 * region.
 */

export interface ResendMailerOptions {
  readonly apiKey: string;
  /** `https://api.resend.com`; tests point it at a stand-in. */
  readonly apiUrl: string;
  /** Sender, e.g. `Aera <hallo@example.ch>`, on a domain verified at Resend. */
  readonly from: string;
  /** How long one request may take before it counts as failed. */
  readonly timeoutMs?: number;
  /** Tests pass their own; defaults to the global fetch. */
  readonly fetch?: typeof fetch;
}

const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * Errors that a later attempt can get past: too many requests or the daily
 * limit (429), a fault at Resend (5xx), a request that timed out (408), and
 * a first attempt with the same key still in progress.
 */
function retryable(status: number, name: string | undefined): boolean {
  return (
    status === 408 || status === 429 || status >= 500 || name === 'concurrent_idempotent_requests'
  );
}

/** Resend's error name, if the body is the JSON its API answers with. */
async function errorName(response: Response): Promise<string | undefined> {
  try {
    const body: unknown = await response.json();
    if (typeof body === 'object' && body !== null && 'name' in body) {
      const { name } = body as { name: unknown };
      if (typeof name === 'string' && /^[a-z_]{1,64}$/.test(name)) return name;
    }
  } catch {
    // Not JSON: the status alone decides.
  }
  return undefined;
}

export function createResendMailer(options: ResendMailerOptions): Mailer {
  const send = options.fetch ?? fetch;
  const endpoint = new URL('/emails', options.apiUrl).toString();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return {
    async send(to, email, sendOptions) {
      let response: Response;
      try {
        response = await send(endpoint, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${options.apiKey}`,
            'content-type': 'application/json',
            'user-agent': 'aera-worker',
            ...(sendOptions?.idempotencyKey === undefined
              ? {}
              : { 'idempotency-key': sendOptions.idempotencyKey }),
          },
          body: JSON.stringify({
            from: options.from,
            to: [to],
            subject: email.subject,
            html: email.html,
            text: email.text,
            ...(email.headers === undefined ? {} : { headers: { ...email.headers } }),
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        // Unreachable or too slow: the same key makes the next attempt safe.
        const reason =
          error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network';
        throw new Error(`e-mail service not reached (${reason})`, { cause: error });
      }
      if (!response.ok) {
        const name = await errorName(response);
        if (retryable(response.status, name)) {
          throw new Error(`e-mail service failed: ${name ?? 'error'} (${response.status})`);
        }
        throw new MailRefusedError(name ?? 'error', response.status);
      }
      let id: unknown;
      try {
        ({ id } = (await response.json()) as { id?: unknown });
      } catch {
        id = undefined;
      }
      if (typeof id !== 'string' || id === '') {
        // Accepted, but without the answer it promises: trying again with
        // the same key does not send it twice.
        throw new Error(`e-mail service answered without an id (${response.status})`);
      }
      return { messageId: id };
    },
    close: () => {},
  };
}
