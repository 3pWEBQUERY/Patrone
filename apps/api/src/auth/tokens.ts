import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Secrets handed to a browser (session cookie, sign-in link, link nonce) are
 * 32 random bytes in base64url. Only their SHA-256 reaches the database, so
 * a copy of the database signs nobody in.
 */
const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function newToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

/** Rejects anything that cannot be a token before it reaches a query. */
export function isWellFormedToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN_PATTERN.test(value);
}

export function hashToken(token: string): Uint8Array {
  return createHash('sha256').update(token).digest();
}

/** A short, stable stand-in for personal data in Redis keys (address, IP). */
export function digest(value: string): string {
  return createHash('sha256').update(value).digest('base64url');
}

/** Derives a key for one purpose, so the stored key never signs anything directly. */
export function deriveKey(key: Buffer, purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', key, Buffer.alloc(0), `aera ${purpose}`, 32));
}

/**
 * The CSRF token of a session: an HMAC of the session cookie. Only a page of
 * the platform can read it (GET /v1/auth/session, same origin), and it is
 * worthless without the cookie it belongs to.
 */
export function csrfTokenFor(sessionToken: string, csrfKey: Buffer): string {
  return createHmac('sha256', csrfKey).update(sessionToken).digest('base64url');
}

/** Compares two strings in constant time (for their common length). */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
