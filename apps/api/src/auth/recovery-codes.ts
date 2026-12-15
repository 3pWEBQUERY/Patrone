import { createHash, randomInt } from 'node:crypto';

/**
 * Recovery codes for a lost second factor (F-34): ten codes, each usable
 * once. Sixteen characters from an alphabet without look-alikes (no i, l, o,
 * 0, 1), shown in groups of four: about 79 bits each, so even a copy of the
 * database with their SHA-256 hashes does not give one away.
 */
export const RECOVERY_CODE_COUNT = 10;
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const LENGTH = 16;
const GROUP = 4;

export function newRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const chars = Array.from({ length: LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]);
    const groups: string[] = [];
    for (let at = 0; at < LENGTH; at += GROUP) groups.push(chars.slice(at, at + GROUP).join(''));
    return groups.join('-');
  });
}

/**
 * A code as typed: any case, with or without dashes and spaces. Null if it
 * cannot be a code, so nothing else reaches a query.
 */
export function normalizeRecoveryCode(input: string): string | null {
  const plain = input.toLowerCase().replace(/[\s-]/g, '');
  if (plain.length !== LENGTH) return null;
  for (const char of plain) if (!ALPHABET.includes(char)) return null;
  return plain;
}

export function hashRecoveryCode(normalized: string): Uint8Array {
  return createHash('sha256').update(`recovery:${normalized}`).digest();
}

/** The hashes to store for codes as handed out. */
export function hashesOf(codes: readonly string[]): Uint8Array[] {
  return codes.map((code) => {
    const normalized = normalizeRecoveryCode(code);
    if (normalized === null) throw new Error('Not a recovery code');
    return hashRecoveryCode(normalized);
  });
}
