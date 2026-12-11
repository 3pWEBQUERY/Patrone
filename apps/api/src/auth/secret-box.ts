import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { deriveKey } from './tokens.js';

/**
 * Encrypts small secrets before they reach the database (the seed of an
 * authenticator app). AES-256-GCM with a key derived from
 * AUTH_ENCRYPTION_KEY; the owner's id is bound in as associated data, so a
 * sealed secret copied to another account does not open.
 *
 * Layout: 12-byte IV, 16-byte tag, ciphertext.
 */
export interface SecretBox {
  seal(plain: Uint8Array, owner: string): Uint8Array;
  /** Throws if the box was changed or belongs to another owner. */
  open(sealed: Uint8Array, owner: string): Uint8Array;
}

const IV_BYTES = 12;
const TAG_BYTES = 16;

export function createSecretBox(encryptionKey: Buffer, purpose: string): SecretBox {
  const key = deriveKey(encryptionKey, purpose);
  return {
    seal(plain, owner) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(owner));
      const body = Buffer.concat([cipher.update(plain), cipher.final()]);
      return new Uint8Array(Buffer.concat([iv, cipher.getAuthTag(), body]));
    },
    open(sealed, owner) {
      const bytes = Buffer.from(sealed);
      const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, IV_BYTES));
      decipher.setAAD(Buffer.from(owner));
      decipher.setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      return new Uint8Array(
        Buffer.concat([decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]),
      );
    },
  };
}
