import type { InjectOptions } from 'fastify';
import type { RouteTenancy } from '../../src/tenancy.js';
import type { World } from './world.js';

/**
 * The tenant matrix (criterion 15). Every route of the API has exactly one
 * entry here, keyed `METHOD url` as Fastify registers it; a test fails when
 * a route is missing or an entry has no route left.
 *
 * `probes` are the requests an outsider makes against creator A: anonymous
 * for now, and once sign-in exists (section 3) also signed in as creator B
 * and as a fan without entitlement. None of the answers may contain any
 * marker of creator A (see world.ts).
 */
export interface MatrixEntry {
  readonly tenancy: RouteTenancy['kind'];
  readonly probes: (world: World) => readonly InjectOptions[];
}

export const MATRIX: Readonly<Record<string, MatrixEntry>> = {
  'GET /v1/health': {
    tenancy: 'none',
    probes: () => [{ method: 'GET', url: '/v1/health' }],
  },
  'HEAD /v1/health': {
    tenancy: 'none',
    probes: () => [{ method: 'HEAD', url: '/v1/health' }],
  },
  'GET /v1/openapi.json': {
    tenancy: 'none',
    probes: () => [{ method: 'GET', url: '/v1/openapi.json' }],
  },
  'HEAD /v1/openapi.json': {
    tenancy: 'none',
    probes: () => [{ method: 'HEAD', url: '/v1/openapi.json' }],
  },
};
