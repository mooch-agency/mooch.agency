// Tests for api/rewrite.js, the Paul Graham rewriter behind /paulgraham.
// They pin the fix for the shadowed guard(): until it, the handler's own
// `const guard` was read in its temporal dead zone on the first line, so
// every request threw a ReferenceError and answered 500, even a GET or an
// empty body. Both cases here are refused before any model call, so they
// need no fake model: the global fetch records and throws instead, and the
// tests assert it was never called.
//
// The fuller suite (streaming, origin, kill switch, rate limit, outages)
// comes with the CI port (branch moochbot/ci-port) and supersedes this file.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/rewrite.js';

// The kill switch is checked before the method and the body, so an env that
// has it set would answer 503 and hide what these tests check.
delete process.env.REWRITER_DISABLED;

let upstreamCalls;
beforeEach(() => {
  upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls++;
    throw new Error('upstream must not be called');
  };
});

// Fresh IP per request keeps the module-level per-IP limiter out of the way.
let ipCounter = 0;
const fakeReq = ({ method = 'POST', body } = {}) => ({
  method,
  url: '/',
  body,
  headers: { 'x-forwarded-for': `10.9.0.${++ipCounter}` },
});

function fakeRes() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    end(payload) { if (payload !== undefined) this.body = payload; return this; },
  };
}

async function call(req) {
  const res = fakeRes();
  await handler(req, res);
  return res;
}

const post = (body) => fakeReq({ method: 'POST', body });

test('wrong method: 405, no upstream call', async () => {
  const res = await call(fakeReq({ method: 'GET' }));
  assert.equal(res.statusCode, 405);
  assert.equal(upstreamCalls, 0);
});

test('empty or over-long text is refused before any upstream call', async () => {
  for (const body of [{}, { text: '' }, { text: '   ' }, 'not json']) {
    const res = await call(post(body));
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.equal(res.body, 'Nothing to rewrite.');
  }
  const long = await call(post({ text: Array(501).fill('word').join(' ') }));
  assert.equal(long.statusCode, 413);
  assert.match(long.body, /under 500 words\. That was 501/);
  assert.equal(upstreamCalls, 0);
});
