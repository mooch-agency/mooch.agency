// Tests for api/say-less.js, the two-arm live demo behind /say-less. One ask
// is two Anthropic calls, so most of these pin that a request is refused
// BEFORE any upstream call: wrong method, foreign origin, kill switch, a
// missing or over-long question, and the per-IP cap. The model is faked
// through module.exports.deps (same seam as api/deslop.js); LangSmith
// tracing is off because its key is unset; nothing touches the network.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fakeReq, fakeRes, nextIp, forbidNetwork, fakeFetch, sseResponse } from './api-fakes.mjs';
import { sayLess as REPLY } from './api-replies.mjs';

forbidNetwork();

delete process.env.SAYLESS_DISABLED;
delete process.env.SAYLESS_MODEL;
delete process.env.LANGSMITH_API_KEY; // tracing on would POST to LangSmith
process.env.ANTHROPIC_API_KEY = 'test-anthropic-key';

const { default: handler } = await import('../api/say-less.js');
const { deps } = handler;
const originals = { ...deps };
afterEach(() => {
  Object.assign(deps, originals);
  delete process.env.SAYLESS_DISABLED;
});

// Anthropic messages stream for one arm.
const delta = (text) =>
  `data: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text } })}\n\n`;
const STOP = `data: ${JSON.stringify({ type: 'message_stop' })}\n\n`;
const armStream = (...words) => sseResponse([...words.map(delta), STOP]);

// The two arms run concurrently; answer each by its system prompt so the
// test does not depend on which fetch starts first. By default each arm
// streams its shared deltas (scripts/api-replies.mjs, which the smoke tests
// serve to the page).
function twoArms({
  plain = armStream(...REPLY.deltas.default),
  terse = armStream(...REPLY.deltas.sayless),
} = {}) {
  return fakeFetch(
    (url, init) => (JSON.parse(init.body).system ? terse : plain),
    (url, init) => (JSON.parse(init.body).system ? terse : plain),
  );
}

let upstreamCalls;
beforeEach(() => {
  upstreamCalls = 0;
  deps.fetch = async () => {
    upstreamCalls++;
    throw new Error('upstream must not be called');
  };
});

const ask = (q, opts = {}) =>
  fakeReq({ method: 'GET', query: q === undefined ? {} : { q }, url: '/api/say-less', ...opts });
async function call(req) {
  const res = fakeRes();
  await handler(req, res);
  return res;
}
// The SSE data events, parsed, ignoring keep-alive pings.
const events = (res) =>
  res.text().split('\n\n').filter((e) => e.startsWith('data: ')).map((e) => JSON.parse(e.slice(6)));

test('a valid ask streams both arms and closes each with its word count', async () => {
  const up = twoArms();
  deps.fetch = up.impl;
  const res = await call(ask(REPLY.question, { headers: { referer: 'https://mooch.agency/say-less' } }));

  assert.equal(res.statusCode, 200);
  assert.match(res.headers['content-type'], /^text\/event-stream/);
  assert.equal(res.ended, true);

  // Each arm's events, in order, are exactly the shared ones: its deltas,
  // then done with its word count.
  const evts = events(res);
  for (const arm of ['default', 'sayless']) {
    assert.deepEqual(evts.filter((e) => e.arm === arm), REPLY.events.filter((e) => e.arm === arm), arm);
  }
  assert.equal(evts.length, REPLY.events.length);

  // Two upstream calls to Anthropic: one plain, one with the Say Less style.
  assert.equal(up.calls.length, 2);
  for (const c of up.calls) {
    assert.equal(c.url, 'https://api.anthropic.com/v1/messages');
    assert.deepEqual(JSON.parse(c.init.body).messages, [{ role: 'user', content: REPLY.question }]);
  }
  assert.equal(up.calls.filter((c) => JSON.parse(c.init.body).system).length, 1);
});

test('wrong method: 405, no upstream call', async () => {
  const res = await call(fakeReq({ method: 'POST', body: { q: 'hi' } }));
  assert.equal(res.statusCode, 405);
  assert.equal(upstreamCalls, 0);
});

test('a foreign origin is refused with 403; own hosts and a missing header pass', async () => {
  const foreign = await call(ask('hi', { headers: { referer: 'https://evil.example/' } }));
  assert.equal(foreign.statusCode, 403);
  assert.equal(foreign.body, 'Forbidden');
  assert.equal(upstreamCalls, 0);

  for (const headers of [{ origin: 'https://www.mooch.agency' }, { origin: 'http://localhost:3000' }, {}]) {
    deps.fetch = twoArms().impl;
    const ok = await call(ask('hi', { headers }));
    assert.equal(ok.statusCode, 200, JSON.stringify(headers));
  }
});

test('kill switch: 503 before the origin or the question is looked at', async () => {
  process.env.SAYLESS_DISABLED = '1';
  const res = await call(ask(undefined, { headers: { origin: 'https://evil.example' } }));
  assert.equal(res.statusCode, 503);
  assert.match(res.body, /paused/);
  assert.equal(upstreamCalls, 0);
});

test('a missing, over-long or wordy question is refused before any upstream call', async () => {
  const missing = await call(ask(undefined));
  assert.equal(missing.statusCode, 400);
  assert.equal(missing.body, 'Missing q.');

  const blank = await call(ask('   '));
  assert.equal(blank.statusCode, 400);

  const tooLong = await call(ask('x'.repeat(1201)));
  assert.equal(tooLong.statusCode, 413);
  assert.equal(tooLong.body, 'Question too long.');

  const wordy = await call(ask(Array(201).fill('w').join(' ')));
  assert.equal(wordy.statusCode, 413);
  assert.match(wordy.body, /under 200 words\. That was 201/);

  // ?q= repeated arrives as an array; the first value is the question.
  deps.fetch = twoArms().impl;
  const repeated = await call(ask(['first', 'second']));
  assert.equal(repeated.statusCode, 200);

  assert.equal(upstreamCalls, 0);
});

test('the question is read from the URL when the platform gives no req.query', async () => {
  const up = twoArms();
  deps.fetch = up.impl;
  const res = await call(fakeReq({ method: 'GET', url: '/api/say-less?q=From%20the%20URL' }));
  assert.equal(res.statusCode, 200);
  assert.equal(JSON.parse(up.calls[0].init.body).messages[0].content, 'From the URL');
});

test('the per-IP cap: 4 asks a minute, the 5th is 429 with no upstream call', async () => {
  const ip = nextIp();
  for (let i = 0; i < 4; i++) {
    deps.fetch = twoArms().impl;
    assert.equal((await call(ask('hi', { ip }))).statusCode, 200, `ask ${i + 1}`);
  }
  deps.fetch = async () => { upstreamCalls++; throw new Error('no'); };
  const capped = await call(ask('hi', { ip }));
  assert.equal(capped.statusCode, 429);
  assert.equal(upstreamCalls, 0);

  deps.fetch = twoArms().impl;
  assert.equal((await call(ask('hi'))).statusCode, 200, 'another caller is unaffected');
});

test('refused questions do not use up the caller\'s quota', async () => {
  const ip = nextIp();
  for (let i = 0; i < 10; i++) {
    const bad = await call(ask(i % 2 ? undefined : 'x'.repeat(1300), { ip }));
    assert.ok([400, 413].includes(bad.statusCode));
  }
  deps.fetch = twoArms().impl;
  assert.equal((await call(ask('hi', { ip }))).statusCode, 200);
});

test('an upstream outage reaches the page as each arm\'s own error event', async () => {
  const errors = console.error;
  console.error = () => {}; // the endpoint logs upstream failures; keep the run quiet
  try {
    deps.fetch = fakeFetch(
      new Response('overloaded', { status: 529 }),
      new Response('overloaded', { status: 529 }),
    ).impl;
    const res = await call(ask('hi'));
    assert.equal(res.ended, true);
    const evts = events(res);
    assert.deepEqual(
      evts.filter((e) => e.error).map((e) => e.arm).sort(),
      ['default', 'sayless'],
    );
    assert.ok(evts.every((e) => !e.done), 'a failed arm never reports done');

    // One arm unreachable, the other erroring mid-stream.
    deps.fetch = fakeFetch(
      new Error('ECONNRESET'),
      sseResponse([delta('Par'), `data: ${JSON.stringify({ type: 'error', error: { message: 'Overloaded' } })}\n\n`]),
    ).impl;
    const mixed = events(await call(ask('hi')));
    const errs = mixed.filter((e) => e.error).map((e) => e.error).sort();
    assert.deepEqual(errs, ['Overloaded', 'Upstream unreachable.']);
  } finally {
    console.error = errors;
  }
});
