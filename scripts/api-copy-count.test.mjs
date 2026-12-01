// Tests for api/copy-count.js, the public "copied N times" counter on the
// prompt pages, backed by Notion. A POST changes a public number, so these
// pin who may change it (same-site only, header required), what may be
// counted (the slug allowlist), how often (the per-method caps), and that a
// Notion failure never writes a wrong total. Notion is faked through the
// endpoint's existing module.exports.deps; nothing touches the network.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fakeReq, fakeRes, nextIp, forbidNetwork } from './api-fakes.mjs';
import { timeoutError } from '../api/_notion.js';
import { copyCount as REPLY } from './api-replies.mjs';

forbidNetwork();

delete process.env.COPY_COUNT_KILL;
process.env.NOTION_TOKEN = 'test-token';

const { default: handler } = await import('../api/copy-count.js');
const { deps } = handler;
const originals = { ...deps };
afterEach(() => {
  Object.assign(deps, originals);
  delete process.env.COPY_COUNT_KILL;
  process.env.NOTION_TOKEN = 'test-token';
});

const DESLOP_PAGE = '3cb804529ed08134986cdeb19a30f57a';
const SITE = { origin: 'https://mooch.agency' };

// A Notion fake holding one count per page id, recording every call. The
// starting count is the shared one the smoke tests serve to the page
// (scripts/api-replies.mjs).
const START = REPLY.count;
let notionCalls;
let store;
beforeEach(() => {
  notionCalls = [];
  store = { [DESLOP_PAGE]: START };
  deps.notion = async (path, method, body) => {
    notionCalls.push({ path, method, body });
    const id = path.replace('pages/', '');
    if (method === 'PATCH') store[id] = body.properties.Count.number;
    return { properties: { Count: { type: 'number', number: store[id] } } };
  };
});

const read = (slug, opts = {}) => fakeReq({ method: 'GET', query: { slug }, ...opts });
const copy = (slug, opts = {}) =>
  fakeReq({ method: 'POST', body: { slug }, ...opts, headers: { ...SITE, ...(opts.headers || {}) } });
async function call(req) {
  const res = fakeRes();
  await handler(req, res);
  return res;
}

test('GET returns the live count, uncached', async () => {
  assert.equal(REPLY.slug, 'deslop'); // the page DESLOP_PAGE holds
  const res = await call(read(REPLY.slug));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(JSON.parse(res.body), { count: START });
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.deepEqual(notionCalls.map((c) => c.method), ['GET']);
});

test('POST reads, adds one and writes it back', async () => {
  const res = await call(copy(REPLY.slug));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(JSON.parse(res.body), { count: START + 1 });
  assert.deepEqual(notionCalls.map((c) => `${c.method} ${c.path}`), [
    `GET pages/${DESLOP_PAGE}`,
    `PATCH pages/${DESLOP_PAGE}`,
  ]);
  assert.deepEqual(notionCalls[1].body, { properties: { Count: { number: START + 1 } } });
});

test('wrong method: 405, Notion untouched', async () => {
  const res = await call(fakeReq({ method: 'PUT', body: { slug: 'deslop' }, headers: SITE }));
  assert.equal(res.statusCode, 405);
  assert.equal(notionCalls.length, 0);
});

test('a POST needs a same-site Origin or Referer; a GET does not', async () => {
  const noHeader = await call(fakeReq({ method: 'POST', body: { slug: 'deslop' } }));
  assert.equal(noHeader.statusCode, 403);
  const foreign = await call(copy('deslop', { headers: { origin: 'https://evil.example' } }));
  assert.equal(foreign.statusCode, 403);
  const otherVercel = await call(copy('deslop', { headers: { origin: 'https://someone.vercel.app' } }));
  assert.equal(otherVercel.statusCode, 403);
  assert.equal(notionCalls.length, 0);

  // A bare GET (a privacy browser stripping both headers) still reads.
  assert.equal((await call(read('deslop'))).statusCode, 200);
  // This project's previews may write.
  const preview = await call(copy('deslop', { headers: { origin: 'https://mooch-agency-git-x.vercel.app' } }));
  assert.equal(preview.statusCode, 200);
});

test('kill switch: 503 before the origin or the slug is looked at', async () => {
  process.env.COPY_COUNT_KILL = '1';
  const res = await call(fakeReq({ method: 'POST', body: { slug: 'nope' } }));
  assert.equal(res.statusCode, 503);
  assert.equal(notionCalls.length, 0);
});

test('an unknown slug is a 404 and never reaches Notion', async () => {
  for (const req of [
    read('nope'),
    read(''),
    // Names every plain object inherits: the allowlist is own keys only.
    read('constructor'),
    copy('__proto__'),
    copy('toString'),
    fakeReq({ method: 'POST', body: 'not json', headers: SITE }),
  ]) {
    const res = await call(req);
    assert.equal(res.statusCode, 404);
    assert.equal(res.body, 'Unknown page.');
  }
  assert.equal(notionCalls.length, 0);
});

// A slug is a string or nothing. String() used to turn ["deslop"] into
// "deslop" and count it, and a body of JSON null threw (500). Anything else
// is no slug, which is the 404 every unknown page gets.
test('a null body or a non-string slug is a 404 that never reaches Notion', async () => {
  for (const req of [
    fakeReq({ method: 'POST', body: 'null', headers: SITE }),
    copy(5),
    copy([]),
    copy(['deslop']),
    copy({ toString: 'deslop' }),
    read(['deslop']),
  ]) {
    const res = await call(req);
    assert.equal(res.statusCode, 404, JSON.stringify(req.body ?? req.query));
    assert.equal(res.body, 'Unknown page.');
  }
  const req = fakeReq({ method: 'POST', headers: SITE });
  const res = fakeRes();
  const done = handler(req, res);
  req.emit('data', 'null');
  req.emit('end');
  await done;
  assert.equal(res.statusCode, 404);
  assert.equal(notionCalls.length, 0);
});

test('the POST cap: 5 copies a minute per caller, the 6th is 429 and writes nothing', async () => {
  const ip = nextIp();
  for (let i = 0; i < 5; i++) {
    assert.equal((await call(copy('deslop', { ip }))).statusCode, 200, `copy ${i + 1}`);
  }
  notionCalls = [];
  const capped = await call(copy('deslop', { ip }));
  assert.equal(capped.statusCode, 429);
  assert.equal(notionCalls.length, 0);
  assert.equal(store[DESLOP_PAGE], START + 5);

  // Reads have their own, looser cap: the same caller can still read.
  assert.equal((await call(read('deslop', { ip }))).statusCode, 200);
  // An unknown slug still answers 404 before the 429, as it always has.
  assert.equal((await call(copy('nope', { ip }))).statusCode, 404);
});

test('unknown slugs do not use up the caller\'s quota', async () => {
  const ip = nextIp();
  for (let i = 0; i < 10; i++) assert.equal((await call(copy('nope', { ip }))).statusCode, 404);
  assert.equal((await call(copy('deslop', { ip }))).statusCode, 200);
});

test('a Notion timeout answers 504, a refusal 502, both as JSON', async () => {
  const errors = console.error;
  console.error = () => {}; // the endpoint logs each failure; keep the run quiet
  try {
    deps.notion = async () => { throw timeoutError(); };
    const slow = await call(copy('deslop'));
    assert.equal(slow.statusCode, 504);
    assert.deepEqual(JSON.parse(slow.body), { error: 'Copy count unavailable.' });

    deps.notion = async () => { throw new Error('Notion 500'); };
    const down = await call(read('deslop'));
    assert.equal(down.statusCode, REPLY.outage.status);
    assert.deepEqual(JSON.parse(down.body), REPLY.outage.body);
  } finally {
    console.error = errors;
  }
});

test('a missing Count property fails loudly and never overwrites the total', async () => {
  const errors = console.error;
  console.error = () => {};
  try {
    deps.notion = async (path, method, body) => {
      notionCalls.push({ path, method, body });
      return { properties: {} };
    };
    const res = await call(copy('deslop'));
    assert.equal(res.statusCode, 502);
    assert.deepEqual(notionCalls.map((c) => c.method), ['GET'], 'no PATCH after a bad read');
  } finally {
    console.error = errors;
  }
});

test('a missing Notion token answers 500 without calling Notion', async () => {
  delete process.env.NOTION_TOKEN;
  const res = await call(read('deslop'));
  assert.equal(res.statusCode, 500);
  assert.equal(notionCalls.length, 0);
});
