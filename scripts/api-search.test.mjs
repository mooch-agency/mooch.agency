// Search for Agents endpoint (api/search.js): Markdown results off md/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const handler = require('../api/search.js');

function call(query, method = 'GET') {
  const res = { headers: {}, code: 0, body: '' };
  res.setHeader = (k, v) => { res.headers[k.toLowerCase()] = v; };
  res.status = (c) => { res.code = c; return res; };
  res.send = (b) => { res.body = b; return res; };
  res.end = () => res;
  handler({ method, query }, res);
  return res;
}

test('a query returns Markdown results with page links', () => {
  const r = call({ q: 'AXBeat' });
  assert.equal(r.code, 200);
  assert.match(r.headers['content-type'], /^text\/markdown/);
  assert.match(r.body, /^# Search results for: "AXBeat"/);
  assert.match(r.body, /\(https:\/\/mooch\.agency\/axbeat\)/);
});

test('no query answers with instructions, not a page', () => {
  const r = call({});
  assert.equal(r.code, 200);
  assert.match(r.body, /\?q=/);
  assert.doesNotMatch(r.body, /<html/i);
});

test('no match says so', () => {
  assert.match(call({ q: 'zzqxjv' }).body, /No results on mooch\.agency/);
});

test('homepage maps to the root URL and nested copies keep their path', () => {
  const urls = handler.loadPages().map((p) => p.url);
  assert.ok(urls.includes('https://mooch.agency/'));
  assert.ok(urls.includes('https://mooch.agency/prompts/deslop'));
});

test('only GET and HEAD', () => {
  assert.equal(call({ q: 'x' }, 'POST').code, 405);
});
