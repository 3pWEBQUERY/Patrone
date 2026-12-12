/**
 * Health check of the web service for the hosting platform: answers once
 * Next.js serves requests. It does not ask the API, so a web deploy does not
 * wait on the API; the API has its own check at /v1/health.
 */
export const dynamic = 'force-dynamic';

export function GET(): Response {
  return new Response('ok', {
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}
