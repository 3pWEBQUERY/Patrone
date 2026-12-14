/**
 * Every error the API returns has the same shape. `code` is stable and is
 * what clients translate into user-facing text; `message` is for developers.
 */
export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    requestId: string;
    details?: readonly { path: string; message: string }[];
  };
}

export function errorBody(
  code: string,
  message: string,
  requestId: string,
  details?: ApiErrorBody['error']['details'],
): ApiErrorBody {
  return { error: { code, message, requestId, ...(details ? { details } : {}) } };
}

// Anything shaped like a Stripe key or signing secret; a provider's message
// may quote one (Stripe masks most of it, the rest still stays out of logs).
const KEY_LIKE = /\b(?:(?:sk|rk|pk)_(?:test|live)_|whsec_)[^\s"'`,;)]*/g;
const MAX_MESSAGE = 500;

function scrubbed(value: string): string {
  const text = value.replace(KEY_LIKE, '[redacted]');
  return text.length > MAX_MESSAGE ? `${text.slice(0, MAX_MESSAGE)}…` : text;
}

function textOf(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? scrubbed(value) : null;
}

/**
 * What the log keeps of why a request failed on the server's side: the
 * failure's name and message and the codes a payment provider attaches
 * (kind, code, type, param, request id, status). Its own cause is read one
 * level deep, which is where the provider's original error sits. Nothing
 * key-like survives, and nothing else of the error object is copied.
 */
export function causeForLog(cause: unknown): Record<string, string | number> | null {
  if (cause === undefined || cause === null) return null;
  if (typeof cause !== 'object') return { message: scrubbed(String(cause)) };
  const out = fieldsOf(cause, '');
  const inner = (cause as { cause?: unknown }).cause;
  if (inner !== undefined && inner !== null && typeof inner === 'object') {
    Object.assign(out, fieldsOf(inner, 'provider.'));
  }
  return out;
}

// Read one by one: an Error's name and message are not own enumerable
// properties, so copying the object would lose them.
function fieldsOf(source: object, prefix: string): Record<string, string | number> {
  const record = source as Record<string, unknown>;
  const out: Record<string, string | number> = {};
  for (const key of ['name', 'message', 'kind', 'code', 'type', 'param', 'requestId'] as const) {
    const text = textOf(record[key]);
    if (text !== null) out[`${prefix}${key}`] = text;
  }
  if (typeof record.statusCode === 'number') out[`${prefix}statusCode`] = record.statusCode;
  return out;
}

/** An error a route throws on purpose; its code and message reach the client. */
export class ApiError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

/** A sign-in limit was reached; the client may try again after `retryAfterSeconds`. */
export class TooManyAttemptsError extends ApiError {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    super(429, 'rate_limited', 'Too many attempts');
    this.name = 'TooManyAttemptsError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
