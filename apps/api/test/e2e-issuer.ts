import { startIssuer } from './oidc-issuer.js';

/**
 * The local OpenID provider for the browser tests of apps/web: it stands in for
 * Google, so the whole sign-in runs through a real browser. Whoever signs in
 * with an e-mail address as login gets that address as a verified e-mail.
 *
 *   E2E_ISSUER_PORT=4455 WEB_ORIGIN=http://aera.localhost:3000 tsx test/e2e-issuer.ts
 */
const port = Number(process.env.E2E_ISSUER_PORT ?? '4455');
const webOrigin = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

const issuer = await startIssuer(webOrigin, {
  port,
  accountFor: (subject) =>
    subject.includes('@') ? { email: subject, emailVerified: true } : undefined,
});
process.stdout.write(`test issuer listening at ${issuer.issuer}\n`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void issuer.close().then(() => process.exit(0));
  });
}
