import type { FastifyInstance, RouteOptions } from 'fastify';

/**
 * Every route declares whose data it serves (criterion 15). A route without
 * a declaration stops the API from starting, and the tenant matrix in
 * test/tenancy/ must hold an entry for it, or the tests fail.
 *
 * - `none`: serves no creator or account data at all (health, API description).
 * - `creator`: data of the creator the caller acts for; the matrix calls it
 *   with another creator's ids and expects nothing.
 * - `self`: the caller's own account data.
 * - `platform`: platform staff only; every call is written to the audit log.
 */
export type RouteTenancy =
  | { readonly kind: 'none'; readonly reason: string }
  | { readonly kind: 'creator' }
  | { readonly kind: 'self' }
  | { readonly kind: 'platform' };

declare module 'fastify' {
  interface FastifyContextConfig {
    tenancy?: RouteTenancy;
  }
}

export class MissingTenancyError extends Error {
  constructor(method: string, url: string) {
    super(`Route ${method} ${url} declares no tenancy (config.tenancy); see src/tenancy.ts`);
    this.name = 'MissingTenancyError';
  }
}

export interface RegisteredRoute {
  readonly method: string;
  readonly url: string;
  readonly tenancy: RouteTenancy;
}

const registered = new WeakMap<FastifyInstance, RegisteredRoute[]>();

/** All routes of an app with their declaration (for the tenant matrix). */
export function registeredRoutes(app: FastifyInstance): readonly RegisteredRoute[] {
  return registered.get(app) ?? [];
}

function methods(route: RouteOptions): string[] {
  return (Array.isArray(route.method) ? route.method : [route.method]).map(String);
}

/** Refuses to register a route that does not say whose data it serves. */
export function requireTenancy(app: FastifyInstance): void {
  const routes: RegisteredRoute[] = [];
  registered.set(app, routes);
  app.addHook('onRoute', (route) => {
    const tenancy = route.config?.tenancy;
    if (tenancy === undefined) {
      throw new MissingTenancyError(methods(route).join(','), route.url);
    }
    if (tenancy.kind === 'none' && tenancy.reason.trim() === '') {
      throw new MissingTenancyError(methods(route).join(','), route.url);
    }
    for (const method of methods(route)) routes.push({ method, url: route.url, tenancy });
  });
}
