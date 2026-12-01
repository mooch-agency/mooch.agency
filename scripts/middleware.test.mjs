// Characterization tests for middleware.js, the Markdown-for-agents content
// negotiation that sits in front of every page. They pin what it does today,
// including two cases that look questionable (flagged below), so any change
// to them is a decision rather than an accident.
//
// The middleware answers with @vercel/functions' rewrite() or next(), both
// plain Responses: a rewrite carries its target in the x-middleware-rewrite
// header, a pass-through carries x-middleware-next: 1.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import middleware, { config } from '../middleware.js';
import slugs from '../md/slugs.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MD = 'text/markdown';

function run(pathname, accept) {
  const headers = accept === undefined ? {} : { accept };
  return middleware(new Request(`https://mooch.agency${pathname}`, { headers }));
}

function assertMarkdown(res, file) {
  assert.equal(res.headers.get('x-middleware-rewrite'), `https://mooch.agency/md/${file}`);
  assert.equal(res.headers.get('content-type'), 'text/markdown; charset=utf-8');
  assert.equal(res.headers.get('vary'), 'Accept');
  assert.equal(res.headers.get('x-middleware-next'), null);
}

function assertPassThrough(res) {
  assert.equal(res.headers.get('x-middleware-next'), '1');
  assert.equal(res.headers.get('x-middleware-rewrite'), null);
  assert.equal(res.headers.get('vary'), 'Accept');
  assert.equal(res.headers.get('content-type'), null);
}

test('Markdown asked for a known page rewrites to its md/ copy', () => {
  assertMarkdown(run('/axbeat', MD), 'axbeat.md');
  assertMarkdown(run('/prompts/deslop', MD), 'prompts/deslop.md');
  assertMarkdown(run('/say-less', 'TEXT/MARKDOWN'), 'say-less.md');
  assertMarkdown(run('/creditcards', 'text/markdown, text/html;q=0.5'), 'creditcards.md');
});

test('the homepage maps to md/index.md', () => {
  assertMarkdown(run('/', MD), 'index.md');
});

test('every slug the middleware serves has its md/ file on disk', () => {
  for (const slug of slugs) {
    const file = path.join(root, 'md', `${slug === '' ? 'index' : slug}.md`);
    assert.ok(fs.existsSync(file), `md copy missing for "${slug}"`);
  }
});

test('a browser, or no Accept at all, passes through with Vary: Accept', () => {
  assertPassThrough(run('/axbeat', 'text/html,application/xhtml+xml,*/*;q=0.8'));
  assertPassThrough(run('/axbeat'));
  assertPassThrough(run('/'));
  // A wildcard is not a Markdown request.
  assertPassThrough(run('/axbeat', '*/*'));
});

test('Markdown asked for an unknown page falls through to the normal 404', () => {
  assertPassThrough(run('/no-such-page', MD));
  assertPassThrough(run('/prompts/no-such-prompt', MD));
  // Case matters: the copies are keyed by the lowercase slug.
  assertPassThrough(run('/AXBEAT', MD));
});

test('a trailing slash or doubled slashes still find the page', () => {
  assertMarkdown(run('/axbeat/', MD), 'axbeat.md');
  assertMarkdown(run('//axbeat//', MD), 'axbeat.md');
});

test('/index is not the homepage here: it falls through (cleanUrls redirects it)', () => {
  assertPassThrough(run('/index', MD));
});

// Flagged, not changed: the check is "does Accept mention text/markdown",
// not content negotiation, so a client that says it prefers HTML (or that
// Markdown is unacceptable, q=0) still gets Markdown. Pinned so a fix is a
// deliberate change with its own test, not drift.
test('FLAGGED: Markdown at a low or zero q-value still wins over HTML', () => {
  assertMarkdown(run('/axbeat', 'text/html, text/markdown;q=0.1'), 'axbeat.md');
  assertMarkdown(run('/axbeat', 'text/html, text/markdown;q=0'), 'axbeat.md');
});

test('the matcher sends page paths here and keeps api, md, .well-known and files out', () => {
  // Vercel compiles each matcher with path-to-regexp; these patterns use no
  // named parameters, so the string is the same expression as a RegExp.
  const matchers = config.matcher.map((m) => new RegExp(`^${m}$`));
  const matches = (p) => matchers.some((re) => re.test(p));

  for (const p of ['/', '/axbeat', '/prompts/deslop', '/axbeat/', '/no-such-page']) {
    assert.ok(matches(p), `${p} should reach the middleware`);
  }
  for (const p of [
    '/api/rewrite',
    '/api/copy-count',
    '/md/axbeat.md',
    '/md/prompts/deslop',
    '/.well-known/agent-skills/index.json',
    '/tokens.css',
    '/og-image.png',
    '/llms.txt',
    '/prompts/deslop.html',
  ]) {
    assert.ok(!matches(p), `${p} should not reach the middleware`);
  }
});
