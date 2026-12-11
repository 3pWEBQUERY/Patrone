import type { InjectOptions } from 'fastify';
import type { RouteAuth, RouteTenancy } from '../../src/tenancy.js';
import type { World } from './world.js';

/**
 * The tenant matrix (criterion 15). Every route of the API has exactly one
 * entry here, keyed `METHOD url` as Fastify registers it; a test fails when
 * a route is missing or an entry has no route left.
 *
 * `probes` are the requests an outsider makes against creator A. The runner
 * sends each of them three times: anonymously, signed in as creator B, and
 * signed in as a fan without any entitlement at A. None of the answers may
 * contain any marker of creator A (see world.ts).
 */
export interface MatrixEntry {
  readonly tenancy: RouteTenancy['kind'];
  readonly auth: RouteAuth;
  readonly probes: (world: World) => readonly InjectOptions[];
}

export const MATRIX: Readonly<Record<string, MatrixEntry>> = {
  'GET /v1/health': {
    tenancy: 'none',
    auth: 'public',
    probes: () => [{ method: 'GET', url: '/v1/health' }],
  },
  'HEAD /v1/health': {
    tenancy: 'none',
    auth: 'public',
    probes: () => [{ method: 'HEAD', url: '/v1/health' }],
  },
  'GET /v1/openapi.json': {
    tenancy: 'none',
    auth: 'public',
    probes: () => [{ method: 'GET', url: '/v1/openapi.json' }],
  },
  'HEAD /v1/openapi.json': {
    tenancy: 'none',
    auth: 'public',
    probes: () => [{ method: 'HEAD', url: '/v1/openapi.json' }],
  },
  'GET /v1/auth/session': {
    tenancy: 'self',
    auth: 'public',
    probes: () => [{ method: 'GET', url: '/v1/auth/session' }],
  },
  'HEAD /v1/auth/session': {
    tenancy: 'self',
    auth: 'public',
    probes: () => [{ method: 'HEAD', url: '/v1/auth/session' }],
  },
  'POST /v1/auth/link': {
    tenancy: 'none',
    auth: 'public',
    // Asking for a link to A's address answers exactly as for any address.
    probes: (world) => [
      {
        method: 'POST',
        url: '/v1/auth/link',
        payload: { email: world.a.ownerEmail, locale: 'de-CH' },
      },
    ],
  },
  'POST /v1/auth/link/verify': {
    tenancy: 'self',
    auth: 'public',
    // A's own pending link, opened in the outsider's browser.
    probes: (world) => [
      { method: 'POST', url: '/v1/auth/link/verify', payload: { token: world.a.pendingLinkToken } },
    ],
  },
  'POST /v1/auth/sign-out': {
    tenancy: 'self',
    auth: 'public',
    probes: () => [{ method: 'POST', url: '/v1/auth/sign-out' }],
  },
  'POST /v1/auth/sign-out-everywhere': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'POST', url: '/v1/auth/sign-out-everywhere' }],
  },
  'GET /v1/auth/sessions': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'GET', url: '/v1/auth/sessions' }],
  },
  'HEAD /v1/auth/sessions': {
    tenancy: 'self',
    auth: 'signed_in',
    probes: () => [{ method: 'HEAD', url: '/v1/auth/sessions' }],
  },
  'DELETE /v1/auth/sessions/:id': {
    tenancy: 'self',
    auth: 'signed_in',
    // Signing out A's device must fail without saying whether it exists.
    probes: (world) => [{ method: 'DELETE', url: `/v1/auth/sessions/${world.a.ownerSessionId}` }],
  },
  'GET /v1/auth/factors': {
    tenancy: 'self',
    auth: 'factor_setup',
    probes: () => [{ method: 'GET', url: '/v1/auth/factors' }],
  },
  'HEAD /v1/auth/factors': {
    tenancy: 'self',
    auth: 'factor_setup',
    probes: () => [{ method: 'HEAD', url: '/v1/auth/factors' }],
  },
  'POST /v1/auth/passkeys/options': {
    tenancy: 'self',
    auth: 'factor_setup',
    probes: () => [{ method: 'POST', url: '/v1/auth/passkeys/options' }],
  },
  'POST /v1/auth/passkeys': {
    tenancy: 'self',
    auth: 'factor_setup',
    // Registering A's credential id for oneself must fail without a word about A.
    probes: (world) => [
      {
        method: 'POST',
        url: '/v1/auth/passkeys',
        payload: registration(world.a.ownerCredentialId),
      },
    ],
  },
  'DELETE /v1/auth/passkeys/:id': {
    tenancy: 'self',
    auth: 'second_factor',
    probes: (world) => [{ method: 'DELETE', url: `/v1/auth/passkeys/${world.a.ownerPasskeyId}` }],
  },
  'POST /v1/auth/passkey/options': {
    tenancy: 'none',
    auth: 'public',
    probes: () => [{ method: 'POST', url: '/v1/auth/passkey/options' }],
  },
  'POST /v1/auth/passkey/verify': {
    tenancy: 'self',
    auth: 'public',
    // Signing in with A's passkey without its key.
    probes: (world) => [
      {
        method: 'POST',
        url: '/v1/auth/passkey/verify',
        payload: assertion(world.a.ownerCredentialId),
      },
    ],
  },
  'POST /v1/auth/second-factor/passkey/options': {
    tenancy: 'self',
    auth: 'pending_ok',
    probes: () => [{ method: 'POST', url: '/v1/auth/second-factor/passkey/options' }],
  },
  'POST /v1/auth/second-factor/passkey': {
    tenancy: 'self',
    auth: 'pending_ok',
    probes: (world) => [
      {
        method: 'POST',
        url: '/v1/auth/second-factor/passkey',
        payload: assertion(world.a.ownerCredentialId),
      },
    ],
  },
  'POST /v1/auth/second-factor/totp': {
    tenancy: 'self',
    auth: 'pending_ok',
    probes: () => [
      { method: 'POST', url: '/v1/auth/second-factor/totp', payload: { code: '123456' } },
    ],
  },
  'POST /v1/auth/totp': {
    tenancy: 'self',
    auth: 'factor_setup',
    probes: () => [{ method: 'POST', url: '/v1/auth/totp' }],
  },
  'POST /v1/auth/totp/confirm': {
    tenancy: 'self',
    auth: 'factor_setup',
    probes: () => [{ method: 'POST', url: '/v1/auth/totp/confirm', payload: { code: '123456' } }],
  },
  'DELETE /v1/auth/totp': {
    tenancy: 'self',
    auth: 'second_factor',
    probes: () => [{ method: 'DELETE', url: '/v1/auth/totp' }],
  },
  'GET /v1/auth/providers': {
    tenancy: 'none',
    auth: 'public',
    probes: () => [{ method: 'GET', url: '/v1/auth/providers' }],
  },
  'HEAD /v1/auth/providers': {
    tenancy: 'none',
    auth: 'public',
    probes: () => [{ method: 'HEAD', url: '/v1/auth/providers' }],
  },
  'GET /v1/auth/oauth/:provider': {
    tenancy: 'none',
    auth: 'public',
    probes: () => [
      { method: 'GET', url: '/v1/auth/oauth/google?locale=de-CH' },
      { method: 'GET', url: '/v1/auth/oauth/apple?locale=de-CH' },
    ],
  },
  'GET /v1/auth/oauth/:provider/callback': {
    tenancy: 'self',
    auth: 'public',
    // An answer from the provider that the outsider did not ask for.
    probes: () => [
      { method: 'GET', url: '/v1/auth/oauth/google/callback?code=fremd&state=fremd' },
      { method: 'GET', url: '/v1/auth/oauth/apple/callback?code=fremd&state=fremd' },
    ],
  },
  'POST /v1/auth/oauth/apple/callback': {
    tenancy: 'none',
    auth: 'public',
    probes: () => [
      {
        method: 'POST',
        url: '/v1/auth/oauth/apple/callback',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: 'code=fremd&state=fremd',
      },
    ],
  },
  'POST /v1/creators/:creatorId/media': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => [
      {
        method: 'POST',
        url: `/v1/creators/${world.a.creatorId}/media`,
        payload: {
          purpose: 'image',
          fileName: 'fremd.jpg',
          contentType: 'image/jpeg',
          byteSize: 10,
        },
      },
    ],
  },
  'GET /v1/creators/:creatorId/media': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => mediaList(world, 'GET'),
  },
  'HEAD /v1/creators/:creatorId/media': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => mediaList(world, 'HEAD'),
  },
  'GET /v1/creators/:creatorId/media/:mediaId': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => mediaOf(world, 'GET', ''),
  },
  'HEAD /v1/creators/:creatorId/media/:mediaId': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => mediaOf(world, 'HEAD', ''),
  },
  'DELETE /v1/creators/:creatorId/media/:mediaId': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => mediaOf(world, 'DELETE', ''),
  },
  'POST /v1/creators/:creatorId/media/:mediaId/complete': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => mediaOf(world, 'POST', '/complete'),
  },
  'POST /v1/creators/:creatorId/media/:mediaId/restore': {
    tenancy: 'creator',
    auth: 'signed_in',
    probes: (world) => mediaOf(world, 'POST', '/restore'),
  },
  'GET /v1/creators/:creatorId/media/:mediaId/files/:variant': {
    tenancy: 'creator',
    auth: 'public',
    probes: (world) => mediaFiles(world, 'GET'),
  },
  'HEAD /v1/creators/:creatorId/media/:mediaId/files/:variant': {
    tenancy: 'creator',
    auth: 'public',
    probes: (world) => mediaFiles(world, 'HEAD'),
  },
};

/** A's files, asked for directly and through B's address. */
function mediaOf(world: World, method: 'GET' | 'HEAD' | 'POST' | 'DELETE', suffix: string) {
  return [world.a.creatorId, world.b.creatorId].map((creatorId) => ({
    method,
    url: `/v1/creators/${creatorId}/media/${world.a.mediaId}${suffix}`,
  }));
}

function mediaList(world: World, method: 'GET' | 'HEAD') {
  const url = `/v1/creators/${world.a.creatorId}/media`;
  return [
    { method, url },
    { method, url: `${url}?in=trash` },
  ];
}

/** Every stored version of A's protected file, and A's public profile picture. */
function mediaFiles(world: World, method: 'GET' | 'HEAD') {
  const file = (creatorId: string, mediaId: string, variant: string) => ({
    method,
    url: `/v1/creators/${creatorId}/media/${mediaId}/files/${variant}`,
  });
  return [
    file(world.a.creatorId, world.a.mediaId, 'original'),
    file(world.a.creatorId, world.a.mediaId, 'w480'),
    file(world.a.creatorId, world.a.mediaId, 'blur-3'),
    file(world.b.creatorId, world.a.mediaId, 'original'),
    file(world.a.creatorId, world.a.avatarId, 's400'),
    file(world.a.creatorId, world.a.avatarId, 'original'),
  ];
}

/** A passkey answer that names a credential but proves nothing. */
function assertion(credentialId: string) {
  const junk = Buffer.from('nicht signiert').toString('base64url');
  return {
    id: credentialId,
    rawId: credentialId,
    type: 'public-key',
    response: { clientDataJSON: junk, authenticatorData: junk, signature: junk },
    clientExtensionResults: {},
  };
}

function registration(credentialId: string) {
  const junk = Buffer.from('nicht signiert').toString('base64url');
  return {
    id: credentialId,
    rawId: credentialId,
    type: 'public-key',
    response: { clientDataJSON: junk, attestationObject: junk },
    clientExtensionResults: {},
  };
}
