import type { FastifyInstance, RouteOptions } from 'fastify';
import type { StaffPermission } from '@aera/domain';

/**
 * Every route declares whose data it serves (criterion 15). A route without
 * a declaration stops the API from starting, and the tenant matrix in
 * test/tenancy/ must hold an entry for it, or the tests fail.
 *
 * - `none`: serves no creator or account data at all (health, API description).
 * - `creator`: data of the creator the caller acts for; the matrix calls it
 *   with another creator's ids and expects nothing.
 * - `self`: the caller's own account data.
 * - `platform`: platform staff with the given permission only (src/staff.ts);
 *   every action, and every look at an account or at content, is written to
 *   the audit log.
 * - `link`: data of one creator that only a secret link opens, handed to one
 *   person by e-mail (the consent of a person with parental responsibility).
 *   The matrix sends links that do not exist and expects nothing.
 */
export type RouteTenancy =
  | { readonly kind: 'none'; readonly reason: string }
  | { readonly kind: 'creator' }
  | { readonly kind: 'self' }
  | { readonly kind: 'platform'; readonly may: StaffPermission }
  | { readonly kind: 'link'; readonly reason: string };

/**
 * Every route also declares which sign-in it needs (src/auth/session.ts):
 *
 * - `public`: anyone; a session, if present, is read but not required.
 * - `pending_ok`: signed in, even if the second factor still has to be
 *   entered (to enter it, or to see the own session).
 * - `factor_setup`: signed in, and not waiting for a factor the account
 *   already has. Adding a factor needs this: otherwise a stolen sign-in link
 *   could add its own passkey and step around the existing one. Platform
 *   staff without a factor get here to set one up.
 * - `signed_in`: signed in, and the second factor entered if the account
 *   has one. Platform staff without a factor are refused.
 * - `second_factor`: signed in with a second factor (publishing, payouts,
 *   platform staff).
 */
export type RouteAuth = 'public' | 'pending_ok' | 'factor_setup' | 'signed_in' | 'second_factor';

declare module 'fastify' {
  interface FastifyContextConfig {
    tenancy?: RouteTenancy;
    auth?: RouteAuth;
    /**
     * Why this route takes POSTs from other sites, such as Apple's form post
     * after sign-in. Such a route reads no session, skips the origin and
     * CSRF checks, must be public and changes nothing.
     */
    crossSitePost?: string;
  }
}

export class MissingTenancyError extends Error {
  constructor(method: string, url: string) {
    super(`Route ${method} ${url} declares no tenancy (config.tenancy); see src/tenancy.ts`);
    this.name = 'MissingTenancyError';
  }
}

export class MissingAuthError extends Error {
  constructor(method: string, url: string, problem = 'declares no sign-in (config.auth)') {
    super(`Route ${method} ${url} ${problem}; see src/tenancy.ts`);
    this.name = 'MissingAuthError';
  }
}

export interface RegisteredRoute {
  readonly method: string;
  readonly url: string;
  readonly tenancy: RouteTenancy;
  readonly auth: RouteAuth;
}

const STAFF_PERMISSIONS: ReadonlySet<string> = new Set<StaffPermission>(['moderate', 'administer']);

const registered = new WeakMap<FastifyInstance, RegisteredRoute[]>();

/** All routes of an app with their declarations (for the tenant matrix). */
export function registeredRoutes(app: FastifyInstance): readonly RegisteredRoute[] {
  return registered.get(app) ?? [];
}

function methods(route: RouteOptions): string[] {
  return (Array.isArray(route.method) ? route.method : [route.method]).map(String);
}

/** Refuses to register a route that does not say whose data it serves and who may call it. */
export function requireRouteDeclarations(app: FastifyInstance): void {
  const routes: RegisteredRoute[] = [];
  registered.set(app, routes);
  app.addHook('onRoute', (route) => {
    const name = methods(route).join(',');
    const tenancy = route.config?.tenancy;
    if (
      tenancy === undefined ||
      ((tenancy.kind === 'none' || tenancy.kind === 'link') && tenancy.reason.trim() === '')
    ) {
      throw new MissingTenancyError(name, route.url);
    }
    const auth = route.config?.auth;
    if (auth === undefined) throw new MissingAuthError(name, route.url);
    if (tenancy.kind === 'platform' && auth !== 'second_factor') {
      throw new MissingAuthError(name, route.url, 'serves platform staff without a second factor');
    }
    if (tenancy.kind === 'platform' && !STAFF_PERMISSIONS.has(tenancy.may)) {
      throw new MissingAuthError(name, route.url, 'serves platform staff without a permission');
    }
    const crossSite = route.config?.crossSitePost;
    if (crossSite !== undefined && (auth !== 'public' || crossSite.trim() === '')) {
      throw new MissingAuthError(
        name,
        route.url,
        'takes cross-site posts without being public or without a reason',
      );
    }
    for (const method of methods(route)) routes.push({ method, url: route.url, tenancy, auth });
  });
}
