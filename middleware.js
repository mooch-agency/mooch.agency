// ---------------------------------------------------------------------------
// middleware.js: Markdown for agents (content negotiation).
//
// When a request for a page prefers Markdown (its Accept header names
// text/markdown with a q above 0 and at least as high as HTML's), serve that
// page's Markdown copy (md/<slug>.md) instead of the HTML. Everyone else gets
// the page as normal. This is the check Cloudflare's agent-readiness scan calls
// "Markdown for Agents"; without it mooch.agency sat at 2/5 on the very scan
// AXBeat publishes.
//
// Why middleware and not a vercel.json rewrite: Vercel serves an existing file
// before it applies rewrites, and every page here is an existing .html file,
// so a header-matched rewrite would never fire. Routing Middleware runs first.
//
// The copies are generated and committed by scripts/markdown-pages.mjs, which
// also writes md/slugs.js; only those slugs are rewritten, so an unknown path
// asked for as Markdown falls through to the normal 404 rather than a broken
// rewrite. Both pages and the Markdown copies send `Vary: Accept`, so a cache
// never hands a browser the Markdown or an agent the HTML.
// ---------------------------------------------------------------------------

import { next, rewrite } from '@vercel/functions';
import slugs from './md/slugs.js';

const PAGES = new Set(slugs);

export const config = {
  // Page paths only: no file extensions, no API routes, nothing already in md/
  // or .well-known/. Assets never reach this function.
  matcher: ['/', '/((?!api/|md/|\\.well-known/)[^.]*)'],
};

// Accept as [{ range, q }], lowercased. A range whose q is not a number from
// 0 to 1 is dropped, as if the client had not sent it.
function parseAccept(header) {
  const ranges = [];
  for (const part of header.split(',')) {
    const [range, ...params] = part.split(';').map((s) => s.trim().toLowerCase());
    if (!range) continue;
    let q = 1;
    for (const param of params) {
      const [name, value] = param.split('=').map((s) => s.trim());
      if (name === 'q') q = value === '' ? NaN : Number(value);
    }
    if (q >= 0 && q <= 1) ranges.push({ range, q });
  }
  return ranges;
}

// Markdown only when the client names text/markdown with q > 0 and ranks it
// at least as high as text/html. Until Dec 2026 any mention of text/markdown
// won, so `text/html, text/markdown;q=0` got Markdown. HTML's q comes from the
// most specific range covering it (text/html, then text/*, then */*); a
// wildcard never asks for Markdown; a tie goes to Markdown, since naming it
// at all is a deliberate ask (Cloudflare's scan sends plain text/markdown).
function prefersMarkdown(header) {
  const ranges = parseAccept(header);
  const qOf = (range) => ranges.find((r) => r.range === range)?.q;
  const markdown = qOf('text/markdown') ?? 0;
  const html = qOf('text/html') ?? qOf('text/*') ?? qOf('*/*') ?? 0;
  return markdown > 0 && markdown >= html;
}

export default function middleware(request) {
  const url = new URL(request.url);
  const slug = url.pathname.replace(/^\/+|\/+$/g, '');
  const wantsMarkdown = prefersMarkdown(request.headers.get('accept') || '');

  if (wantsMarkdown && PAGES.has(slug)) {
    return rewrite(new URL(`/md/${slug === '' ? 'index' : slug}.md`, request.url), {
      headers: { 'content-type': 'text/markdown; charset=utf-8', vary: 'Accept' },
    });
  }
  return next({ headers: { vary: 'Accept' } });
}
