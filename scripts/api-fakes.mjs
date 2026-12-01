// Shared fakes for the endpoint tests (scripts/api-*.test.mjs). Not a test
// file itself: `pnpm test` only runs *.test.mjs.
//
// Why a helper: four endpoint suites need the same request, response and
// fetch fakes. api-deslop and api-guard keep their own inline copies, which
// predate this file and cover only the JSON reply style.
//
// The response fake serves every reply style the endpoints use:
// res.status().json(), res.statusCode = n; res.end(text), and streamed
// res.write() chunks. It is an EventEmitter because the streaming endpoints
// listen for 'close' on it (api/_stream.js clientAbort).

import { EventEmitter } from 'node:events';
import { afterEach } from 'node:test';
import assert from 'node:assert/strict';

// Fresh IP per request keeps the module-level per-IP limiters from coupling
// tests; a test that wants one caller passes the same ip each time.
let ipCounter = 0;
export const nextIp = () => `10.9.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;

export function fakeReq({ method = 'POST', ip, headers = {}, body, query, url = '/' } = {}) {
  const req = new EventEmitter();
  Object.assign(req, {
    method,
    url,
    query,
    body,
    headers: { 'x-forwarded-for': ip || nextIp(), ...headers },
  });
  return req;
}

export function fakeRes() {
  const res = new EventEmitter();
  Object.assign(res, {
    statusCode: 200,
    headers: {},
    body: undefined,
    chunks: [],
    ended: false,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    getHeader(k) { return this.headers[k.toLowerCase()]; },
    flushHeaders() {},
    status(c) { this.statusCode = c; return this; },
    json(o) { this.body = o; this.ended = true; return this; },
    write(chunk) { this.chunks.push(String(chunk)); return true; },
    end(payload) {
      if (payload !== undefined) this.body = payload;
      this.ended = true;
      return this;
    },
    // Everything the client would read: streamed chunks, then any end payload.
    text() { return this.chunks.join('') + (typeof this.body === 'string' ? this.body : ''); },
  });
  return res;
}

// Tests make no network calls. Any fetch an endpoint makes through the real
// global (an unfaked deps.fetch, or a helper the test forgot) is recorded and
// thrown, and the test that made it fails in afterEach. Recording matters as
// much as throwing: the stream pump catches a thrown fetch and reports it as
// "unreachable", which would otherwise pass quietly.
export function forbidNetwork() {
  const stray = [];
  globalThis.fetch = async (url) => {
    stray.push(String(url));
    throw new Error(`unfaked fetch in a test: ${url}`);
  };
  afterEach(() => {
    const seen = stray.splice(0);
    assert.deepEqual(seen, [], `a test reached the network: ${seen.join(', ')}`);
  });
}

// A fake fetch that answers from a queue of replies (Response objects, or
// functions of (url, init) returning one, or errors to throw) and records
// every call. Running past the queue is a test bug, so it throws.
export function fakeFetch(...replies) {
  const calls = [];
  const impl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (!replies.length) throw new Error(`fake fetch ran out of replies at ${url}`);
    let next = replies.shift();
    if (typeof next === 'function') next = await next(String(url), init);
    if (next instanceof Error) throw next;
    return next;
  };
  return { impl, calls };
}

const enc = new TextEncoder();

// An SSE reply from raw event strings, as the model providers stream it.
export function sseResponse(events, { status = 200 } = {}) {
  const body = new ReadableStream({
    start(c) {
      for (const e of events) c.enqueue(enc.encode(e));
      c.close();
    },
  });
  return new Response(body, { status, headers: { 'content-type': 'text/event-stream' } });
}

export const jsonResponse = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
