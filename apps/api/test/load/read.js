/**
 * k6 load test for PRD section 12: «95 % der Lesezugriffe unter 300 ms» on a
 * page with 10'000 members (built by test/load/seed.ts).
 *
 *   k6 run -e API=http://127.0.0.1:4100 -e SEED=/path/to/seed-output.json test/load/read.js
 *
 * Three groups of readers at a constant arrival rate: visitors without an
 * account (page, posts, one public post), a signed-in member (page, a post
 * for members, library, orders) and the owner in the studio (start, members,
 * posts, income, balance, insights). Every route has its own threshold.
 */
/* global open, __ENV -- k6 runtime globals */
import http from 'k6/http';
import { check } from 'k6';

const seed = JSON.parse(open(__ENV.SEED));
const API = __ENV.API || 'http://127.0.0.1:4100';
const DURATION = __ENV.DURATION || '2m';
const RATE = Number(__ENV.RATE || '1');

const ROUTES = {
  page: `/v1/pages/${seed.address}`,
  posts: `/v1/pages/${seed.address}/posts`,
  post_public: `/v1/pages/${seed.address}/posts/${seed.postIds[0]}`,
  post_members: `/v1/pages/${seed.address}/posts/${seed.memberPostId}`,
  library: '/v1/me/library',
  orders: '/v1/me/orders',
  studio: `/v1/creators/${seed.creatorId}/studio`,
  members: `/v1/creators/${seed.creatorId}/members`,
  studio_posts: `/v1/creators/${seed.creatorId}/studio/posts`,
  income: `/v1/creators/${seed.creatorId}/income`,
  balance: `/v1/creators/${seed.creatorId}/income/balance`,
  insights: `/v1/creators/${seed.creatorId}/insights`,
};

const thresholds = { http_req_failed: ['rate<0.001'], checks: ['rate>0.999'] };
for (const name of Object.keys(ROUTES)) {
  thresholds[`http_req_duration{name:${name}}`] = ['p(95)<300'];
}

function scenario(exec, perSecond) {
  return {
    executor: 'constant-arrival-rate',
    exec,
    rate: Math.max(1, Math.round(perSecond * RATE)),
    timeUnit: '1s',
    duration: DURATION,
    preAllocatedVUs: 50,
    maxVUs: 400,
  };
}

export const options = {
  discardResponseBodies: false,
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max', 'count'],
  scenarios: {
    visitors: scenario('visitor', 40),
    members: scenario('member', 20),
    studio: scenario('owner', 6),
  },
  thresholds,
};

function get(name, cookie) {
  const params = { tags: { name }, headers: { accept: 'application/json' } };
  if (cookie) params.headers.cookie = `aera_session=${cookie}`;
  const response = http.get(`${API}${ROUTES[name]}`, params);
  check(response, { [`${name} 200`]: (r) => r.status === 200 });
  return response;
}

function pick(names) {
  return names[Math.floor(Math.random() * names.length)];
}

export function visitor() {
  get(pick(['page', 'posts', 'post_public']));
}

export function member() {
  const name = pick(['page', 'post_members', 'library', 'orders']);
  const response = get(name, seed.memberSession);
  if (name === 'post_members') {
    // The member must get the part for members, not the glass view.
    check(response, {
      'member reads the locked part': (r) =>
        r.status === 200 && r.body.includes('nur für Mitglieder'),
    });
  }
}

export function owner() {
  get(
    pick(['studio', 'members', 'studio_posts', 'income', 'balance', 'insights']),
    seed.ownerSession,
  );
}
