// Tests for api/rewrite.js, the Paul Graham rewriter behind /paulgraham.
// It spends on every model call, so most of these pin that a request is
// refused BEFORE any upstream call: wrong method, foreign origin, kill
// switch, empty or over-long text, and the per-IP cap. The model is faked
// through module.exports.deps (same seam as api/deslop.js); nothing here
// touches the network.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fakeReq, fakeRes, nextIp, forbidNetwork, fakeFetch, sseResponse } from './api-fakes.mjs';
import { rewrite as REPLY } from './api-replies.mjs';

forbidNetwork();

// Env first, then import: PROVIDER is read at module load.
delete process.env.PROVIDER;
delete process.env.REWRITER_DISABLED;
process.env.OPENAI_API_KEY = 'test-openai-key';

const { default: handler } = await import('../api/rewrite.js');
const { deps } = handler;
const originals = { ...deps };
afterEach(() => {
  Object.assign(deps, originals);
  delete process.env.REWRITER_DISABLED;
});

// OpenAI chat-completions stream of the shared deltas (scripts/api-replies.mjs,
// which the smoke tests serve to the page): the last carries the stop, then
// [DONE].
const openaiChunk = (content, finish = null) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: finish }] })}\n\n`;
const happyStream = () => sseResponse([
  ...REPLY.deltas.map((d, i) => openaiChunk(d, i === REPLY.deltas.length - 1 ? 'stop' : null)),
  'data: [DONE]\n\n',
]);

// Upstream that must never be reached: records the call and fails loudly.
let upstreamCalls;
beforeEach(() => {
  upstreamCalls = 0;
  deps.fetch = async () => {
    upstreamCalls++;
    throw new Error('upstream must not be called');
  };
});

const post = (body, opts = {}) => fakeReq({ method: 'POST', body, ...opts });
async function call(req) {
  const res = fakeRes();
  await handler(req, res);
  return res;
}

test('a valid request streams the model deltas, then done', async () => {
  const up = fakeFetch(happyStream());
  deps.fetch = up.impl;
  const res = await call(post({ text: '  Write me something.  ' }, {
    headers: { origin: 'https://mooch.agency' },
  }));

  assert.equal(res.statusCode, 200);
  assert.match(res.headers['content-type'], /^text\/event-stream/);
  assert.equal(res.text(), REPLY.stream);
  assert.equal(res.ended, true);

  // One upstream call, to OpenAI, with the trimmed text and the system prompt.
  assert.equal(up.calls.length, 1);
  assert.equal(up.calls[0].url, 'https://api.openai.com/v1/chat/completions');
  const sent = JSON.parse(up.calls[0].init.body);
  assert.equal(sent.stream, true);
  assert.equal(sent.messages[0].role, 'system');
  assert.ok(sent.messages[0].content.length > 100, 'system prompt is loaded');
  assert.deepEqual(sent.messages[1], { role: 'user', content: 'Write me something.' });
});

test('wrong method: 405, no upstream call', async () => {
  const res = await call(fakeReq({ method: 'GET' }));
  assert.equal(res.statusCode, 405);
  assert.equal(upstreamCalls, 0);
});

test('a foreign origin is refused with 403; own hosts and a missing header pass', async () => {
  const foreign = await call(post({ text: 'hi' }, { headers: { origin: 'https://evil.example' } }));
  assert.equal(foreign.statusCode, 403);
  assert.equal(foreign.body, 'Forbidden');

  const badReferer = await call(post({ text: 'hi' }, { headers: { referer: 'not a url' } }));
  assert.equal(badReferer.statusCode, 403);
  assert.equal(upstreamCalls, 0);

  for (const headers of [
    { origin: 'https://www.mooch.agency' },
    { referer: 'https://mooch-agency-git-x.vercel.app/paulgraham' },
    {},
  ]) {
    deps.fetch = fakeFetch(happyStream()).impl;
    const ok = await call(post({ text: 'hi' }, { headers }));
    assert.equal(ok.statusCode, 200, JSON.stringify(headers));
  }
});

test('kill switch: 503 before the origin or the body is looked at', async () => {
  process.env.REWRITER_DISABLED = '1';
  const res = await call(post({}, { headers: { origin: 'https://evil.example' } }));
  assert.equal(res.statusCode, 503);
  assert.match(res.body, /paused/);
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

// A body of JSON null (as a string, or streamed raw) and a text that is not a
// string used to throw a TypeError on .trim() or on destructuring: a 500.
test('a null body or a non-string text is a 400, not a crash', async () => {
  for (const body of ['null', { text: 5 }, { text: [] }, { text: ['hi'] }, { text: {} }]) {
    const res = await call(post(body));
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.equal(res.body, 'Nothing to rewrite.');
  }
  const req = post(undefined);
  const res = fakeRes();
  const done = handler(req, res);
  req.emit('data', 'null');
  req.emit('end');
  await done;
  assert.equal(res.statusCode, 400);
  assert.equal(upstreamCalls, 0);
});

test('a missing API key answers 500 without calling upstream', async () => {
  delete process.env.OPENAI_API_KEY;
  try {
    const res = await call(post({ text: 'hi' }));
    assert.equal(res.statusCode, 500);
    assert.equal(upstreamCalls, 0);
  } finally {
    process.env.OPENAI_API_KEY = 'test-openai-key';
  }
});

test('the per-IP cap: 8 rewrites a minute, the 9th is 429 with no upstream call', async () => {
  const ip = nextIp();
  for (let i = 0; i < 8; i++) {
    deps.fetch = fakeFetch(happyStream()).impl;
    const ok = await call(post({ text: 'hi' }, { ip }));
    assert.equal(ok.statusCode, 200, `request ${i + 1}`);
  }
  deps.fetch = async () => { upstreamCalls++; throw new Error('no'); };
  const capped = await call(post({ text: 'hi' }, { ip }));
  assert.equal(capped.statusCode, 429);
  assert.equal(capped.body, REPLY.rateLimited);
  assert.equal(upstreamCalls, 0);

  // Another caller is unaffected.
  deps.fetch = fakeFetch(happyStream()).impl;
  assert.equal((await call(post({ text: 'hi' }))).statusCode, 200);
});

test('refused input does not use up the caller\'s quota', async () => {
  const ip = nextIp();
  // Well past the cap of 8: every one is a 400 or 413 and none counts.
  for (let i = 0; i < 12; i++) {
    const bad = await call(post({ text: i % 2 ? '' : Array(600).fill('w').join(' ') }, { ip }));
    assert.ok([400, 413].includes(bad.statusCode));
  }
  deps.fetch = fakeFetch(happyStream()).impl;
  const ok = await call(post({ text: 'hi' }, { ip }));
  assert.equal(ok.statusCode, 200);
});

test('upstream outages end the stream with the endpoint\'s own error event', async () => {
  const cases = [
    [new Error('ECONNRESET'), 'Upstream unreachable.'],
    [new Response('overloaded', { status: 529 }), 'Rewrite failed. Try again.'],
    [sseResponse([`data: ${JSON.stringify({ error: { message: 'boom' } })}\n\n`]), 'Rewrite failed. Try again.'],
  ];
  const errors = console.error;
  console.error = () => {}; // the endpoint logs upstream failures; keep the run quiet
  try {
    for (const [reply, message] of cases) {
      deps.fetch = fakeFetch(reply).impl;
      const res = await call(post({ text: 'hi' }));
      assert.equal(res.ended, true);
      assert.ok(
        res.text().endsWith(`event: error\ndata: ${JSON.stringify(message)}\n\n`),
        res.text(),
      );
      assert.doesNotMatch(res.text(), /event: done/);
    }
  } finally {
    console.error = errors;
  }
});

test('a capped answer is flagged truncated before done', async () => {
  deps.fetch = fakeFetch(sseResponse([openaiChunk('Half', 'length'), 'data: [DONE]\n\n'])).impl;
  const res = await call(post({ text: 'hi' }));
  assert.equal(res.text(), 'data: "Half"\n\nevent: truncated\ndata: end\n\nevent: done\ndata: end\n\n');
});

// Bounded: if the abort is not wired the hung stream never ends, and this
// should fail fast rather than hang the suite.
test('a closed tab aborts the upstream call instead of billing the rest', { timeout: 2000 }, async () => {
  let upstreamSignal;
  deps.fetch = async (url, init) => {
    upstreamSignal = init.signal;
    // A stream that sends one delta, then hangs until it is cancelled.
    return new Response(new ReadableStream({
      start(c) { c.enqueue(new TextEncoder().encode(openaiChunk('Half'))); },
    }), { status: 200 });
  };
  const res = fakeRes();
  const done = handler(post({ text: 'hi' }), res);
  await new Promise((r) => setTimeout(r, 10));
  res.emit('close');
  await done;
  assert.equal(upstreamSignal.aborted, true);
  assert.equal(res.text(), 'data: "Half"\n\n');
});
