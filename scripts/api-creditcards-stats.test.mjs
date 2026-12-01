// Tests for api/creditcards-stats.js, the OpenSea proxy behind the live
// floor price on /creditcards. What matters here is the failure path: an
// OpenSea outage, timeout or odd payload must answer the endpoint's own 502
// with no-store, never a crash and never a half-hour cached row of zeros.
// OpenSea is faked through module.exports.deps (same seam as
// api/deslop.js); nothing touches the network.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fakeReq, fakeRes, nextIp, forbidNetwork, fakeFetch, jsonResponse } from './api-fakes.mjs';

forbidNetwork();

delete process.env.CREDITCARDS_STATS_KILL;
delete process.env.OPENSEA_API_KEY;

const { default: handler } = await import('../api/creditcards-stats.js');
const { deps } = handler;
const originals = { ...deps };
afterEach(() => {
  Object.assign(deps, originals);
  delete process.env.CREDITCARDS_STATS_KILL;
  delete process.env.OPENSEA_API_KEY;
});

// The two OpenSea replies the endpoint reads, trimmed to the fields it uses.
const COLLECTION = { total_supply: 1000, pricing_currencies: { listing_currency: { usd_price: '3000.5' } } };
const STATS = { total: { floor_price: 0.25, num_owners: 420 } };

// Answers by path, so the test does not depend on which of the two parallel
// calls starts first.
function opensea({ collection = jsonResponse(COLLECTION), stats = jsonResponse(STATS) } = {}) {
  const pick = (url) => (url.endsWith('/stats') ? stats : collection);
  return fakeFetch(pick, pick);
}

let upstreamCalls;
beforeEach(() => {
  upstreamCalls = 0;
  deps.fetch = async () => {
    upstreamCalls++;
    throw new Error('upstream must not be called');
  };
});

const get = (opts = {}) => fakeReq({ method: 'GET', ...opts });
async function call(req) {
  const res = fakeRes();
  await handler(req, res);
  return res;
}

test('a valid request returns the stats and lets the edge cache them', async () => {
  const up = opensea();
  deps.fetch = up.impl;
  const res = await call(get({ headers: { referer: 'https://mooch.agency/creditcards' } }));

  assert.equal(res.statusCode, 200);
  assert.match(res.headers['content-type'], /^application\/json/);
  assert.match(res.headers['cache-control'], /s-maxage=1800/);
  const body = JSON.parse(res.body);
  assert.equal(body.floorEth, 0.25);
  assert.equal(body.floorUsd, 750); // 0.25 x 3000.5, rounded
  assert.equal(body.supply, 1000);
  assert.equal(body.owners, 420);
  assert.ok(!Number.isNaN(Date.parse(body.updatedAt)));

  assert.deepEqual(up.calls.map((c) => c.url).sort(), [
    'https://api.opensea.io/api/v2/collections/credits',
    'https://api.opensea.io/api/v2/collections/credits/stats',
  ]);
  // Keyless unless the env says otherwise, and always time-boxed.
  for (const c of up.calls) {
    assert.equal(c.init.headers['x-api-key'], undefined);
    assert.ok(c.init.signal instanceof AbortSignal);
  }
});

test('OPENSEA_API_KEY is sent when set', async () => {
  process.env.OPENSEA_API_KEY = 'test-opensea-key';
  const up = opensea();
  deps.fetch = up.impl;
  await call(get());
  for (const c of up.calls) assert.equal(c.init.headers['x-api-key'], 'test-opensea-key');
});

test('wrong method: 405, no upstream call', async () => {
  const res = await call(fakeReq({ method: 'POST' }));
  assert.equal(res.statusCode, 405);
  assert.equal(upstreamCalls, 0);
});

test('only this project\'s previews count as trusted, not all of vercel.app', async () => {
  for (const referer of ['https://evil.example/', 'https://someone-else.vercel.app/']) {
    const res = await call(get({ headers: { referer } }));
    assert.equal(res.statusCode, 403, referer);
  }
  assert.equal(upstreamCalls, 0);

  for (const headers of [
    { referer: 'https://mooch-agency-git-ci.vercel.app/creditcards' },
    { origin: 'https://www.mooch.agency' },
    {}, // a privacy browser stripping both headers still gets the stats
  ]) {
    deps.fetch = opensea().impl;
    assert.equal((await call(get({ headers }))).statusCode, 200, JSON.stringify(headers));
  }
});

test('kill switch: 503 before the origin is looked at', async () => {
  process.env.CREDITCARDS_STATS_KILL = '1';
  const res = await call(get({ headers: { referer: 'https://evil.example/' } }));
  assert.equal(res.statusCode, 503);
  assert.equal(upstreamCalls, 0);
});

test('the per-IP cap: 60 a minute, the 61st is 429 with no upstream call', async () => {
  const ip = nextIp();
  for (let i = 0; i < 60; i++) {
    deps.fetch = opensea().impl;
    assert.equal((await call(get({ ip }))).statusCode, 200, `request ${i + 1}`);
  }
  deps.fetch = async () => { upstreamCalls++; throw new Error('no'); };
  const capped = await call(get({ ip }));
  assert.equal(capped.statusCode, 429);
  assert.equal(upstreamCalls, 0);
});

test('a refused request does not use up the caller\'s quota', async () => {
  const ip = nextIp();
  // Past the cap of 60, all refused at the origin check.
  for (let i = 0; i < 65; i++) {
    const res = await call(get({ ip, headers: { referer: 'https://evil.example/' } }));
    assert.equal(res.statusCode, 403);
  }
  deps.fetch = opensea().impl;
  assert.equal((await call(get({ ip }))).statusCode, 200);
});

test('an OpenSea outage answers 502 with no-store, never a cached failure', async () => {
  const cases = {
    'OpenSea 500': { stats: new Response('oops', { status: 500 }) },
    'OpenSea 401': { collection: new Response('{}', { status: 401 }) },
    'timeout': { stats: Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }) },
    'unreachable': { collection: new Error('ECONNRESET') },
    'missing floor': { stats: jsonResponse({ total: { num_owners: 1 } }) },
    'not JSON': { collection: new Response('<html>', { status: 200 }) },
  };
  const errors = console.error;
  console.error = () => {}; // the endpoint logs each failure; keep the run quiet
  try {
    for (const [name, replies] of Object.entries(cases)) {
      deps.fetch = opensea(replies).impl;
      const res = await call(get());
      assert.equal(res.statusCode, 502, name);
      assert.equal(res.headers['cache-control'], 'no-store', name);
      assert.deepEqual(JSON.parse(res.body), { error: 'Stats unavailable.' }, name);
    }
  } finally {
    console.error = errors;
  }
});

test('a missing USD price still returns the floor, with floorUsd null', async () => {
  deps.fetch = opensea({ collection: jsonResponse({ total_supply: 1000 }) }).impl;
  const res = await call(get());
  assert.equal(res.statusCode, 200);
  assert.equal(JSON.parse(res.body).floorUsd, null);
});

// Number(null), Number('') and Number('0') are all 0, which used to give a
// $0 floor that the edge then cached for half an hour. No real ETH price is
// zero or negative, so any of these means "no USD price".
test('a null, empty, zero or negative USD price gives floorUsd null, never $0', async () => {
  for (const usd_price of [null, '', '0', 0, -1, 'abc']) {
    deps.fetch = opensea({
      collection: jsonResponse({ total_supply: 1000, pricing_currencies: { listing_currency: { usd_price } } }),
    }).impl;
    const res = await call(get());
    assert.equal(res.statusCode, 200, JSON.stringify(usd_price));
    const body = JSON.parse(res.body);
    assert.equal(body.floorUsd, null, JSON.stringify(usd_price));
    assert.equal(body.floorEth, 0.25);
  }
});
