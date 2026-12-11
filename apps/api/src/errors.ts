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
