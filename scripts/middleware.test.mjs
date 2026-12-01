// Tests for middleware.js, the Markdown-for-agents content negotiation that
// sits in front of every page. They started as characterization tests of
// what it did; the q-value cases were then changed on purpose (Dec 2026) so
// a client that prefers HTML, or refuses Markdown with q=0, gets HTML.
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

// Until Dec 2026 the check was "does Accept mention text/markdown", so a
// client that preferred HTML, or said Markdown was unacceptable (q=0), still
// got Markdown. Now the q-values decide.
test('Markdown at a zero q, or ranked below HTML, gets the HTML page', () => {
  assertPassThrough(run('/axbeat', 'text/html, text/markdown;q=0.1'));
  assertPassThrough(run('/axbeat', 'text/html, text/markdown;q=0'));
  assertPassThrough(run('/axbeat', 'text/markdown;q=0'));
  assertPassThrough(run('/axbeat', 'text/markdown;q=0.5, text/html;q=0.9'));
});

// HTML's q comes from the most specific range that covers it: text/html,
// then text/*, then */*. Markdown has to be named outright (a wildcard is
// not a Markdown request), and a tie goes to Markdown: naming it at all is
// a deliberate ask.
test('Markdown wins when it ranks at least as high as HTML, wildcards included', () => {
  assertMarkdown(run('/axbeat', 'text/markdown, text/html'), 'axbeat.md');
  assertMarkdown(run('/axbeat', 'text/html;q=0.9, text/markdown'), 'axbeat.md');
  assertMarkdown(run('/axbeat', 'text/markdown;q=0.5'), 'axbeat.md');
  assertMarkdown(run('/axbeat', 'text/markdown, */*;q=0.8'), 'axbeat.md');
  assertMarkdown(run('/axbeat', 'text/markdown; charset=utf-8; q=0.5, text/html;q=0.5'), 'axbeat.md');
  assertMarkdown(run('/axbeat', 'text/markdown;q=0.7, text/*;q=0.6, */*'), 'axbeat.md');

  assertPassThrough(run('/axbeat', 'text/markdown;q=0.5, */*'));
  assertPassThrough(run('/axbeat', 'text/markdown;q=0.5, text/*;q=0.6, */*;q=0.1'));
  // A malformed q drops that range, so this is no Markdown request at all.
  assertPassThrough(run('/axbeat', 'text/markdown;q=abc'));
  assertPassThrough(run('/axbeat', 'text/markdown;q=2'));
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
