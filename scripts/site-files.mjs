// ---------------------------------------------------------------------------
// site-files.mjs: one answer to "which HTML files does this repo have, and
// which of them are shipped pages?", shared by every script under scripts/.
//
// It lives here because two scripts need the question answered differently and
// the difference is deliberate:
//
//   shippedPages()  the indexable site: what check-site.mjs asserts SEO, copy
//                   and structure rules against.
//   allHtmlFiles()  every file that could carry a share-card URL, excluded ones
//                   included. stamp-cards.mjs uses this on purpose: a retired
//                   page like ready.html still points at a card, and that URL
//                   must stay correctly stamped even though nothing indexes it.
//
// Keeping both in one file means the two scripts can never drift on what a page
// is by accident, only on purpose.
// ---------------------------------------------------------------------------

import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

// Non-shipped pages, excluded from the indexable-site checks.
// Kept explicit so a genuinely NEW page (not listed here, not in the sitemap)
// trips the index-hygiene check instead of slipping through silently.
export const EXCLUDED = new Set([
  '404.html',                       // error page (noindex, not indexable content)
  'case-study-template.html',       // template, not a page
  'prompt-template.html',           // template, not a page
  'stagger-tuner.html',             // internal motion-tuning dev tool (noindex)
  'styleguide.html',                // internal design reference (noindex)
  'ready.html',                     // redirected to / in vercel.json (/ready -> /)
  'portfolio-all.html',             // portfolio index / lab page (noindex, not in sitemap)
  'portfolio-explorations.html',    // portfolio lab page (noindex, not in sitemap)
  'portfolio-explorations-2.html',  // portfolio lab page (noindex, not in sitemap)
  'og-explorations.html',           // share-card review page (noindex, not in sitemap)
]);

// The subfolders that hold pages: prompts/ (the prompt pages) and axbeat/
// (pages that hang off the board, like /axbeat/task-test).
export const PAGE_DIRS = ['prompts', 'axbeat'];

// Every .html at the repo root plus in PAGE_DIRS, sorted. We do NOT walk
// audit/, node_modules/, api/, docs/ or pg-rewriter/: those are not site pages.
export function allHtmlFiles(root) {
  const rootHtml = readdirSync(root).filter((f) => f.endsWith('.html'));
  const nested = PAGE_DIRS.flatMap((dir) => {
    const abs = path.join(root, dir);
    return existsSync(abs)
      ? readdirSync(abs).filter((f) => f.endsWith('.html')).map((f) => `${dir}/${f}`)
      : [];
  });
  return [...rootHtml, ...nested].sort();
}

// The pages the site actually ships: everything above minus EXCLUDED.
export function shippedPages(root) {
  return allHtmlFiles(root).filter((rel) => !EXCLUDED.has(rel));
}

// Shipped pages that html-validate skips anyway, each with a reason and a
// date. This list only shrinks: fix the page, then delete its line here and
// regenerate the ignore file.
export const VALIDATION_GRANDFATHERED = new Set([
  // TODO (8 Nov 2026): 12 errors (implicit button types, aria-hidden on
  // focusable mobile-hero controls, one inline style, one div-for-section).
  // Shipped and should validate; fix in its own change.
  'paulgraham.html',
]);

// .htmlvalidateignore, generated from the two lists above so html-validate and
// the shipped-page checks can never disagree on scope by accident (they had:
// paulgraham.html skipped with no stated reason, og-explorations.html
// validated while internal). check-site compares the committed file against
// this; regenerate with `node scripts/check-site.mjs --write-ignore`.
export function htmlvalidateIgnoreContent() {
  return [
    '# GENERATED from EXCLUDED and VALIDATION_GRANDFATHERED in',
    '# scripts/site-files.mjs. Do not hand-edit: regenerate with',
    '# `node scripts/check-site.mjs --write-ignore`.',
    ...[...EXCLUDED, ...VALIDATION_GRANDFATHERED].sort(),
    '',
  ].join('\n');
}
