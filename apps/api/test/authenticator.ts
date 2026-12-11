import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { isoBase64URL, isoCBOR } from '@simplewebauthn/server/helpers';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';

/**
 * A software passkey for the API tests: an ES256 key pair that answers
 * WebAuthn challenges like a platform authenticator, with attestation
 * "none". Its answers are real (signed, CBOR-encoded), so the server checks
 * them in full. The web tests use the virtual authenticator of Chromium.
 */
export class SoftAuthenticator {
  readonly credentialId = new Uint8Array(randomBytes(32));
  counter = 0;
  private readonly privateKey: KeyObject;
  private readonly publicKey: KeyObject;

  constructor(
    private readonly options: {
      origin: string;
      rpId: string;
      /** Whether the "user" passes a PIN or biometric check. */
      userVerified?: boolean;
    },
  ) {
    const keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.privateKey = keys.privateKey;
    this.publicKey = keys.publicKey;
  }

  get id(): string {
    return isoBase64URL.fromBuffer(this.credentialId);
  }

  /** Answers navigator.credentials.create(options). */
  create(
    challenge: { challenge: string },
    overrides: { origin?: string; userVerified?: boolean } = {},
  ): RegistrationResponseJSON {
    const clientDataJSON = this.clientData(
      'webauthn.create',
      challenge.challenge,
      overrides.origin,
    );
    const authData = this.authenticatorData(true, overrides.userVerified);
    const attestation = new Map<string, string | Uint8Array | Map<string, never>>();
    attestation.set('fmt', 'none');
    attestation.set('attStmt', new Map<string, never>());
    attestation.set('authData', new Uint8Array(authData));
    const attestationObject = isoCBOR.encode(attestation);
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      response: {
        clientDataJSON: isoBase64URL.fromBuffer(clientDataJSON),
        attestationObject: isoBase64URL.fromBuffer(attestationObject),
        transports: ['internal'],
      },
      clientExtensionResults: {},
      authenticatorAttachment: 'platform',
    };
  }

  /** Answers navigator.credentials.get(options). */
  get(
    challenge: { challenge: string },
    overrides: { origin?: string; userVerified?: boolean } = {},
  ): AuthenticationResponseJSON {
    this.counter += 1;
    const clientDataJSON = this.clientData('webauthn.get', challenge.challenge, overrides.origin);
    const authData = this.authenticatorData(false, overrides.userVerified);
    const clientHash = createHash('sha256').update(clientDataJSON).digest();
    const signature = sign('sha256', Buffer.concat([authData, clientHash]), this.privateKey);
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      response: {
        clientDataJSON: isoBase64URL.fromBuffer(clientDataJSON),
        authenticatorData: isoBase64URL.fromBuffer(new Uint8Array(authData)),
        signature: isoBase64URL.fromBuffer(new Uint8Array(signature)),
      },
      clientExtensionResults: {},
      authenticatorAttachment: 'platform',
    };
  }

  private clientData(type: string, challenge: string, origin?: string): Uint8Array<ArrayBuffer> {
    const json = JSON.stringify({
      type,
      challenge,
      origin: origin ?? this.options.origin,
      crossOrigin: false,
    });
    return new Uint8Array(Buffer.from(json));
  }

  private authenticatorData(attested: boolean, userVerified?: boolean): Buffer {
    const UP = 0x01;
    const UV = 0x04;
    const AT = 0x40;
    const verified = userVerified ?? this.options.userVerified ?? true;
    const flags = UP | (verified ? UV : 0) | (attested ? AT : 0);
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(this.counter);
    const parts: Uint8Array[] = [
      createHash('sha256').update(this.options.rpId).digest(),
      Buffer.from([flags]),
      counter,
    ];
    if (attested) {
      const length = Buffer.alloc(2);
      length.writeUInt16BE(this.credentialId.length);
      parts.push(Buffer.alloc(16), length, Buffer.from(this.credentialId), this.cosePublicKey());
    }
    return Buffer.concat(parts);
  }

  private cosePublicKey(): Buffer {
    const jwk = this.publicKey.export({ format: 'jwk' });
    const coordinate = (value: string | undefined) =>
      new Uint8Array(Buffer.from(value ?? '', 'base64url'));
    // kty EC2, alg ES256, crv P-256, x, y
    const key = new Map<number, number | Uint8Array>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, coordinate(jwk.x)],
      [-3, coordinate(jwk.y)],
    ]);
    return Buffer.from(isoCBOR.encode(key));
  }
}
