#!/usr/bin/env node
// ---------------------------------------------------------------------------
// check-site.mjs: deterministic pre-launch checks for the mooch.agency site.
//
// This is the scriptable, CI-gateable version of the `pre-launch-website-check`
// skill (github.com/mooch-agency/skills). It parses every shipped .html page and
// asserts a fixed set of rules, exits non-zero on any failure, and prints each
// violation grouped by discipline with the file and (where feasible) line.
//
// Run:   node scripts/check-site.mjs            (checks this repo)
//        node scripts/check-site.mjs <root-dir> (checks a copy elsewhere, used
//                                                 by the verification harness)
//
// Rules implemented (see AC in Sprint 9 ticket "Add programmatic CI workflow"):
//   SEO & Meta ........... title length, meta-description length, canonical
//   Content hygiene ...... no em dash in prose, copyright year current
//   Trust & contact ...... footer contact (valid mailto:)
//   Mobile ............... viewport meta present
//   Design tokens ........ no hardcoded colours in inline CSS (tokens.css only)
//   Social cards ......... og:title/description/image + image exists ~1200x630
//   Index hygiene ........ sitemap <-> pages bijection, no stray noindex, robots
//   Uniqueness ........... unique titles + descriptions, exactly one <h1>
//   Data ................. every approved Credit Cards project has a valid
//                          category, and so does every baked card; every
//                          perk has its required fields, a baked card and
//                          a count on the Perks pill
//
// Scoping: we check the pages the site actually ships: every *.html at the repo
// root plus prompts/*.html, MINUS a documented exclusion list of templates, dev
// tools, redirect targets and noindex lab pages (see site-files.mjs). We do
// NOT walk audit/, node_modules/, api/, docs/ or pg-rewriter/: those are not
// site pages.
// ---------------------------------------------------------------------------

import { readFileSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { load } from 'cheerio';
import { EXCLUDED, allHtmlFiles, htmlvalidateIgnoreContent, shippedPages } from './site-files.mjs';
import { CATEGORY_SLUGS, categoryProblems } from './creditcards-categories.mjs';
import { capNotice, capProblems, freezeProblems, statusProblems } from './creditcards-cap.mjs';
import { copyrightYearOk } from './copyright-year.mjs';
import { archiveProblems } from './creditcards-archive.mjs';
import { PERK_STATUSES, perkProblems } from './creditcards-perks.mjs';
import { accessProblems } from './creditcards-access.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// CLI: an optional <root-dir> positional plus flags. `--list-pages` prints the
// shipped-page set (one per line) and exits. CI uses it as the single source of
// truth for lychee's input, so the link checker and this checker can never drift
// on which pages ship (and lychee never touches template/dev/lab pages).
const ARGV = process.argv.slice(2);
const LIST_PAGES = ARGV.includes('--list-pages');
const WRITE_IGNORE = ARGV.includes('--write-ignore');
const rootArg = ARGV.find((a) => !a.startsWith('-'));
const ROOT = rootArg ? path.resolve(rootArg) : path.resolve(__dirname, '..');

const SITE_ORIGIN = 'https://mooch.agency';
const CURRENT_YEAR = new Date().getFullYear(); // today; a page dated 2026 passes in 2026, is "stale" in 2027

// ---- Sensible SEO bounds ---------------------------------------------------
// The skill's *ideal* is title 50-60 / description 120-160. mooch uses short,
// punchy brand titles (the homepage is ~26 chars) so the CI gate uses wider
// "sensible" bounds: fail only on genuinely broken lengths (empty / stub titles,
// SERP-truncating titles, thin or rambling descriptions), not on brand voice.
const TITLE_MIN = 15, TITLE_MAX = 70;   // ideal 50-60
const DESC_MIN = 70, DESC_MAX = 165;    // ideal 120-160

// og:image target with a +/-5% tolerance ("roughly 1200x630").
const OG_W = 1200, OG_H = 630, OG_TOL = 0.05;

// ---- Page scoping ----------------------------------------------------------
// The shipped-page set and the EXCLUDED list it filters live in site-files.mjs,
// so check-site and stamp-cards can never disagree on what a page is by accident.

// Pages that legitimately sit in the sitemap AND carry noindex: the prompt
// utility pages are kept discoverable (sitemap + llms.txt) but deliberately not
// indexed. Anything else in the sitemap with noindex is a real bug.
const SITEMAP_NOINDEX_ALLOWED = new Set(['prompts/deslop.html', 'prompts/soundlikeme.html', 'prompts/which-artifact.html']);

// Inline colour literals are never tolerated: every colour must come from a
// token in tokens.css. This set is intentionally empty: the former #2a2a2c
// dark-footer hairline is now the --hairline-dark token. Keep it empty.
const ALLOWED_INLINE_HEX = new Set(); // no exceptions

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------
const findings = []; // { discipline, file, line, message }
function fail(discipline, file, message, line) {
  findings.push({ discipline, file, line: line ?? null, message });
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');
const has = (rel) => existsSync(path.join(ROOT, rel));

function offsetToLine(raw, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < raw.length; i++) if (raw[i] === '\n') line++;
  return line;
}
// First line whose text matches `re` (a RegExp with no global flag).
function lineOf(raw, re) {
  const m = re.exec(raw);
  return m ? offsetToLine(raw, m.index) : null;
}

// Byte ranges of <style>, <script> and <!-- --> so we can tell CSS/JS/comment
// text apart from visible copy.
function excludedTextRanges(raw) {
  const ranges = [];
  const patterns = [/<style\b[^>]*>[\s\S]*?<\/style>/gi, /<script\b[^>]*>[\s\S]*?<\/script>/gi, /<!--[\s\S]*?-->/g];
  for (const p of patterns) {
    let m;
    while ((m = p.exec(raw))) ranges.push([m.index, m.index + m[0].length]);
  }
  return ranges;
}
const inRanges = (ranges, i) => ranges.some(([s, e]) => i >= s && i < e);

// Inner CSS text of every <style> block plus every style="" attribute value,
// each with its absolute start offset (for line numbers).
function inlineCssChunks(raw) {
  const chunks = [];
  const styleTag = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  let m;
  while ((m = styleTag.exec(raw))) chunks.push({ start: m.index + m[0].indexOf(m[1]), text: m[1] });
  const styleAttr = /\bstyle\s*=\s*("([^"]*)"|'([^']*)')/gi;
  while ((m = styleAttr.exec(raw))) {
    const val = m[2] ?? m[3] ?? '';
    chunks.push({ start: m.index + m[0].indexOf(val), text: val });
  }
  return chunks;
}

// Decode the handful of entities we compare against as visible text.
const decode = (s) => s
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&mdash;/g, '—')
  .replace(/&#8212;/g, '—').replace(/&#x2014;/gi, '—');

// ---------------------------------------------------------------------------
// Image dimensions (PNG + JPEG), avoiding an image-size dependency.
// ---------------------------------------------------------------------------
function imageSize(buf) {
  // PNG: 8-byte signature, then IHDR with width@16 height@20 (big-endian).
  if (buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // JPEG: scan segment markers for a Start-Of-Frame (SOFn).
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let o = 2;
    while (o < buf.length) {
      if (buf[o] !== 0xff) { o++; continue; }
      const marker = buf[o + 1];
      // SOF0..SOF15 hold the dimensions; skip DHT/DAC/RSTn (0xc4/0xc8/0xcc).
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: buf.readUInt16BE(o + 5), width: buf.readUInt16BE(o + 7) };
      }
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) { o += 2; continue; }
      const len = buf.readUInt16BE(o + 2);
      o += 2 + len;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// URL <-> file mapping (Vercel cleanUrls: /gov-uk serves gov-uk.html).
// ---------------------------------------------------------------------------
// Canonical key for a page file:  index.html -> '',  gov-uk.html -> 'gov-uk',
// prompts/deslop.html -> 'prompts/deslop'.
function fileToKey(rel) {
  const noExt = rel.replace(/\.html$/i, '');
  return noExt === 'index' ? '' : noExt;
}
// Canonical key for a sitemap <loc>: strip origin + surrounding slashes.
function locToKey(loc) {
  let p = loc.trim().replace(/^https?:\/\/[^/]+/i, '').replace(/^\/+|\/+$/g, '');
  return p; // '' == home
}
// Resolve a sitemap key back to a file on disk, honouring cleanUrls.
function keyToFile(key) {
  if (key === '') return 'index.html';
  for (const cand of [`${key}.html`, `${key}/index.html`, key]) if (has(cand)) return cand;
  return null;
}

// ---------------------------------------------------------------------------
// Discover shipped pages
// ---------------------------------------------------------------------------
const discoverPages = () => shippedPages(ROOT);


// ---------------------------------------------------------------------------
// Lead forms: explicit lifecycle
// ---------------------------------------------------------------------------
// A form that feeds a lead endpoint must wire the shared lifecycle in
// form-state.js: the state lives on the form's own data-state, so the page can
// neither double-submit silently nor strand a form in a half-state CSS cannot
// see. A lead form may be static markup (the audit band) or a JS template
// string (AXBeat's rowCta), so this reads the raw page text, not the DOM.
// Deterministic on committed files only (the ci:check rule in CLAUDE.md).
const LEAD_ENDPOINTS = ['/api/audit', '/api/axbeat-lead'];
// The classes lead forms carry today. A new lead form joins this list (and
// form-state.js) rather than inventing a third lifecycle.
const LEAD_FORM_TAG = /<form\b[^>]*class=["'][^"']*\b(?:audit-form|mail)\b[^"']*["'][^>]*>/g;
function checkLeadForms(rel, raw) {
  if (!LEAD_ENDPOINTS.some((e) => raw.includes(e))) return;
  if (!/src=["']\/form-state\.js["']/.test(raw)) {
    fail('Lead forms', rel, 'page posts to a lead endpoint but does not load /form-state.js', null);
  }
  LEAD_FORM_TAG.lastIndex = 0;
  let m;
  let found = 0;
  while ((m = LEAD_FORM_TAG.exec(raw))) {
    found++;
    if (!/\bdata-state=/.test(m[0])) {
      fail('Lead forms', rel, 'lead form without data-state (the shared lifecycle in form-state.js)', offsetToLine(raw, m.index));
    }
  }
  if (!found) {
    fail('Lead forms', rel, 'page posts to a lead endpoint but no lead form (class audit-form or mail) was found: if the form was renamed, update LEAD_FORM_TAG in check-site.mjs', null);
  }
}

// ---------------------------------------------------------------------------
// Per-page checks
// ---------------------------------------------------------------------------
function checkPage(rel, seenTitles, seenDescs) {
  const raw = read(rel);
  const $ = load(raw);

  // --- SEO & Meta ---
  const title = $('title').first().text().trim();
  if (!title) {
    fail('SEO & Meta', rel, 'missing <title>', lineOf(raw, /<title/i));
  } else if (title.length < TITLE_MIN || title.length > TITLE_MAX) {
    fail('SEO & Meta', rel, `title is ${title.length} chars (want ${TITLE_MIN}-${TITLE_MAX}): "${title}"`, lineOf(raw, /<title/i));
  }

  const descEl = $('meta[name="description"]').first();
  const desc = (descEl.attr('content') || '').trim();
  if (!descEl.length || !desc) {
    fail('SEO & Meta', rel, 'missing <meta name="description">', lineOf(raw, /name=["']description["']/i));
  } else if (desc.length < DESC_MIN || desc.length > DESC_MAX) {
    fail('SEO & Meta', rel, `meta description is ${desc.length} chars (want ${DESC_MIN}-${DESC_MAX})`, lineOf(raw, /name=["']description["']/i));
  }

  const canonical = $('link[rel="canonical"]').first();
  if (!canonical.length || !(canonical.attr('href') || '').trim()) {
    fail('SEO & Meta', rel, 'missing <link rel="canonical"> with an href', lineOf(raw, /rel=["']canonical["']/i));
  }

  // --- Content hygiene: no em dash in visible prose ---
  // An em dash is flagged only when used as sentence punctuation (its text run
  // also contains a word character). A lone em dash in its own element (e.g. a
  // "not included" table cell) is a UI glyph, not prose, so it is allowed.
  const skip = excludedTextRanges(raw);
  const dash = /—|&mdash;|&#8212;|&#x2014;/gi;
  let dm;
  while ((dm = dash.exec(raw))) {
    if (inRanges(skip, dm.index)) continue;               // inside <style>/<script>/comment
    const runStart = raw.lastIndexOf('>', dm.index) + 1;  // start of this text run
    let runEnd = raw.indexOf('<', dm.index);
    if (runEnd === -1) runEnd = raw.length;
    const before = raw.slice(runStart, dm.index);
    const after = raw.slice(dm.index + dm[0].length, runEnd);
    if (/[A-Za-z0-9]/.test(before) || /[A-Za-z0-9]/.test(after)) {
      const ctx = decode((before.slice(-20) + '—' + after.slice(0, 20)).replace(/\s+/g, ' ')).trim();
      fail('Content hygiene', rel, `em dash in copy: "…${ctx}…" (mooch house style: never use em dashes)`, offsetToLine(raw, dm.index));
    }
  }

  // --- Content hygiene: copyright year current ---
  const cy = /(?:©|&copy;|copyright)\s*(?:&copy;\s*)?(\d{4}(?:\s*[–—-]\s*\d{4})?)/i.exec(raw);
  if (cy) {
    const years = cy[1].match(/\d{4}/g);
    const last = Number(years[years.length - 1]);
    // copyrightYearOk lets January keep last year: the Credit Cards daily job
    // runs ci:check on master, so an exact-year check stops its bakes on
    // 1 January until every footer is bumped.
    if (!copyrightYearOk(last)) {
      fail('Content hygiene', rel, `copyright year is ${cy[1]} (current year is ${CURRENT_YEAR})`, offsetToLine(raw, cy.index));
    }
  }

  // --- Trust & contactability: footer contact (valid mailto:) ---
  const mailtos = $('a[href^="mailto:"]');
  let validMail = false;
  mailtos.each((_, a) => {
    const addr = ($(a).attr('href') || '').slice('mailto:'.length).split('?')[0];
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) validMail = true;
  });
  if (!validMail) {
    fail('Trust & contactability', rel, 'no footer contact: expected a valid mailto: link', null);
  }

  // --- Mobile: viewport meta ---
  const vp = $('meta[name="viewport"]').first();
  if (!vp.length || !/width=device-width/i.test(vp.attr('content') || '')) {
    fail('Mobile', rel, 'missing <meta name="viewport" content="width=device-width, ...">', lineOf(raw, /name=["']viewport["']/i));
  }

  // --- Design tokens: no hardcoded colours in inline CSS ---
  checkColours(rel, raw);
  checkStaleComments(rel, raw);

  // --- Social cards ---
  checkSocial(rel, raw, $);

  // --- Lead forms: explicit lifecycle ---
  checkLeadForms(rel, raw);

  // --- Uniqueness bookkeeping (evaluated site-wide later) ---
  if (title) (seenTitles[title] ||= []).push(rel);
  if (desc) (seenDescs[desc] ||= []).push(rel);

  // exactly one <h1>
  const h1s = $('h1');
  if (h1s.length !== 1) {
    fail('Uniqueness & structure', rel, `expected exactly one <h1>, found ${h1s.length}`, lineOf(raw, /<h1[\s>]/i));
  }

  return { title, desc };
}

// ---------------------------------------------------------------------------
// Stale comments. This codebase carries its reasoning in comments rather than
// in a wiki, which is the point, but a comment that names something the file no
// longer has is worse than no comment: it sends the next reader looking for a
// rule that was deleted. Four of them went false in one afternoon's work on
// /axbeat (a removed pip ladder, a retired gate derivation, a renamed column, a
// custom property that no longer exists), and nothing caught any of them.
//
// Only identifiers are checked, never prose: a --custom-property or a fn() named
// in a comment has to still exist in this page or in the shared stylesheets it
// links. That catches the mechanical half of the drift and is silent about the
// rest, which no linter can see. Names are resolved against the page plus
// tokens/ui/motion, so a comment pointing at a shared class is fine.
// ---------------------------------------------------------------------------
const SHARED_CSS = ['tokens.css', 'ui.css', 'motion.css']
  .map((f) => path.join(ROOT, f))
  .filter((f) => existsSync(f))
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n');

function checkStaleComments(rel, raw) {
  // Comments only, and only the ones this repo writes by hand: /* */ in CSS and
  // JS. The baked <script type="application/json"> block carries none.
  const comments = [];
  const block = /\/\*[\s\S]*?\*\//g;
  let m;
  while ((m = block.exec(raw))) comments.push({ start: m.index, text: m[0] });

  const body = raw + SHARED_CSS;
  for (const { start, text } of comments) {
    const named = new Set();
    for (const t of text.match(/--[a-z][a-z0-9-]*/g) || []) named.add(t);
    for (const t of text.match(/\b[a-zA-Z_$][\w$]*\(\)/g) || []) named.add(t.slice(0, -2));
    for (const name of named) {
      // A property is live if it is declared or read anywhere; a function is
      // live if it is declared or called. Either way: does the name appear
      // outside the comments at all?
      const bare = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const uses = (body.match(new RegExp(bare, 'g')) || []).length;
      const inComments = comments.reduce(
        (n, c) => n + (c.text.match(new RegExp(bare, 'g')) || []).length, 0);
      if (uses <= inComments) {
        fail('Stale comments', rel,
          `a comment names \`${name}\`, which this page and the shared stylesheets no longer have`,
          offsetToLine(raw, start));
      }
    }
  }
}

// Colour literals in inline CSS, minus documented exceptions.
function checkColours(rel, raw) {
  const chunks = inlineCssChunks(raw);
  const colour = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})\b|(?:rgba?|hsla?)\([^)]*\)/g;
  const isBlackWhite = (v) => {
    const s = v.toLowerCase().replace(/\s+/g, '');
    return ['#000', '#000000', '#fff', '#ffffff', 'rgb(0,0,0)', 'rgba(0,0,0,1)', 'rgb(255,255,255)', 'rgba(255,255,255,1)'].includes(s);
  };
  // Comments are blanked (same length, so offsets still map to lines): a
  // contrast table or a "was #ccc" note documents a colour, it doesn't ship one.
  const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  for (const { start, text: withComments } of chunks) {
    const text = stripComments(withComments);
    // Ranges of `@media print { ... }` inside this chunk are exempt (print
    // stylesheets legitimately hardcode black/white).
    const printRanges = [];
    const pm = /@media\s+print[^{]*\{/gi;
    let p;
    while ((p = pm.exec(text))) {
      let depth = 1, i = pm.lastIndex;
      for (; i < text.length && depth > 0; i++) {
        if (text[i] === '{') depth++;
        else if (text[i] === '}') depth--;
      }
      printRanges.push([p.index, i]);
    }
    let m;
    while ((m = colour.exec(text))) {
      const val = m[0];
      const norm = val.toLowerCase();
      // Token composition: an rgb()/hsl() built from a var() reference, e.g.
      // `rgb(var(--brand))`, `rgba(var(--brand-rgb), .5)`, `rgb(var(--x) / 50%)`.
      // These are token-based, not hardcoded literals, so they must not be
      // flagged. A literal like `rgb(51,102,255)` (no var()) still is.
      if (/var\(/i.test(val)) continue;
      if (isBlackWhite(val)) continue;
      if (ALLOWED_INLINE_HEX.has(norm)) continue;
      if (printRanges.some(([s, e]) => m.index >= s && m.index < e)) continue;
      // Custom-property definition (`--name: <colour>`) is a legit token (re)definition.
      const declStart = Math.max(text.lastIndexOf(';', m.index), text.lastIndexOf('{', m.index)) + 1;
      if (/^\s*--[\w-]+\s*:/.test(text.slice(declStart, m.index))) continue;
      fail('Design tokens', rel, `hardcoded colour "${val}" in inline CSS: use a var(--token) from tokens.css`, offsetToLine(raw, start + m.index));
    }
  }
}

// og:title / og:description / og:image present; image resolves and is ~1200x630.
function checkSocial(rel, raw, $) {
  for (const prop of ['og:title', 'og:description', 'og:image']) {
    const el = $(`meta[property="${prop}"]`).first();
    if (!el.length || !(el.attr('content') || '').trim()) {
      fail('Social cards', rel, `missing <meta property="${prop}">`, lineOf(raw, new RegExp(`property=["']${prop}["']`, 'i')));
    }
  }
  const ogImage = ($('meta[property="og:image"]').first().attr('content') || '').trim();
  if (!ogImage) return;
  // Card URLs carry a ?v=<content-hash> cache-busting stamp (scripts/stamp-cards.mjs),
  // so strip the query before resolving the URL to a file on disk. The stamp's
  // freshness is a separate check: `node scripts/stamp-cards.mjs --check`.
  const imgRel = ogImage
    .replace(/^https?:\/\/[^/]+/i, '')
    .replace(/[?#].*$/, '')
    .replace(/^\/+/, '');
  // Every shipped page owns its card. og-image.png is the brand card: it IS the
  // homepage's own (the `home` block in mooch-cards/og-site.sh writes it, with
  // the homepage hero deck as its subtitle) and the fallback nowhere else. A new
  // page gets a card block in og-site.sh and `pnpm cards:build` in the same
  // change (CLAUDE.md, "New page").
  if (rel !== 'index.html' && imgRel === 'og-image.png') {
    fail('Social cards', rel, 'og:image is the brand fallback og-image.png; every shipped page owns its card (add a block to mooch-cards/og-site.sh and run pnpm cards:build)', lineOf(raw, /property=["']og:image["']/i));
  }
  if (!has(imgRel)) {
    fail('Social cards', rel, `og:image "${ogImage}" does not resolve to a file on disk`, lineOf(raw, /property=["']og:image["']/i));
    return;
  }
  const dim = imageSize(readFileSync(path.join(ROOT, imgRel)));
  if (!dim) {
    // TODO: imageSize() only decodes PNG and JPEG. The site ships PNG/JPG
    // og:images today, so a null here means a genuinely unreadable/corrupt
    // image. If we ever adopt SVG/WebP/AVIF og:images, add a decoder for them
    // (or skip the dimension assertion for those types) rather than failing.
    fail('Social cards', rel, `og:image ${imgRel}: could not read dimensions (expected PNG/JPEG ~${OG_W}x${OG_H})`, null);
  } else {
    const okW = Math.abs(dim.width - OG_W) <= OG_W * OG_TOL;
    const okH = Math.abs(dim.height - OG_H) <= OG_H * OG_TOL;
    if (!okW || !okH) {
      fail('Social cards', rel, `og:image ${imgRel} is ${dim.width}x${dim.height} (want ~${OG_W}x${OG_H})`, null);
    }
  }
}

// ---------------------------------------------------------------------------
// Site-wide checks (index hygiene, uniqueness)
// ---------------------------------------------------------------------------
function checkIndexHygiene(pages) {
  if (!has('sitemap.xml')) {
    fail('Index hygiene', 'sitemap.xml', 'sitemap.xml is missing', null);
    return;
  }
  const sitemapRaw = read('sitemap.xml');
  const locs = [...sitemapRaw.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gi)].map((m) => m[1]);
  const sitemapKeys = new Set(locs.map(locToKey));
  const pageKeys = new Set(pages.map(fileToKey));

  // 1. Every sitemap <loc> resolves to a real file (catches stale entries /
  //    broken internal links in the sitemap).
  for (const loc of locs) {
    if (keyToFile(locToKey(loc)) === null) {
      fail('Index hygiene', 'sitemap.xml', `sitemap entry does not resolve to a page: ${loc}`,
        lineOf(sitemapRaw, new RegExp(loc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))));
    }
  }
  // 2. Every shipped page is listed in the sitemap (catches a new page that was
  //    forgotten). Excluded/dev pages are already filtered out of `pages`.
  for (const rel of pages) {
    if (!sitemapKeys.has(fileToKey(rel))) {
      fail('Index hygiene', rel, 'shipped page is missing from sitemap.xml', null);
    }
  }
  // 3. No stray noindex or dev/lab page in the sitemap. Iterate the sitemap
  //    entries (not just the shipped `pages`): a <loc> that resolves to an
  //    EXCLUDED template/dev/lab page, or to any page carrying a noindex robots
  //    meta, is a bug: it must not be advertised for indexing. The only
  //    exception is the deliberate sitemap+noindex utility allowlist (prompts/*).
  //    Iterating `pages` (as before) silently passed such entries, because
  //    EXCLUDED/dev pages are filtered out of `pages` and were never inspected.
  for (const loc of locs) {
    const file = keyToFile(locToKey(loc));
    if (file === null) continue;                     // unresolved: already reported by check 1
    if (SITEMAP_NOINDEX_ALLOWED.has(file)) continue; // deliberately-listed noindex utility page
    const locLine = lineOf(sitemapRaw, new RegExp(loc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    if (EXCLUDED.has(file)) {
      fail('Index hygiene', 'sitemap.xml', `sitemap lists non-shipped page ${loc} (resolves to excluded ${file})`, locLine);
      continue;
    }
    const raw = read(file);
    if (/<meta[^>]+name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(raw)) {
      fail('Index hygiene', file, `page is in the sitemap but marked noindex (${loc})`, lineOf(raw, /name=["']robots["']/i));
    }
  }
  // 4. robots.txt must not Disallow any indexable page.
  if (has('robots.txt')) {
    const disallows = [...read('robots.txt').matchAll(/^\s*Disallow:\s*(\S+)/gim)].map((m) => m[1]).filter((p) => p && p !== '/');
    for (const rel of pages) {
      if (SITEMAP_NOINDEX_ALLOWED.has(rel)) continue;
      const url = '/' + fileToKey(rel);
      for (const d of disallows) {
        if (url === d || url.startsWith(d.endsWith('/') ? d : d + '/')) {
          fail('Index hygiene', 'robots.txt', `robots.txt Disallow "${d}" blocks indexable page ${url}`, null);
        }
      }
    }
  }
}

function checkUniqueness(seenTitles, seenDescs) {
  for (const [title, rels] of Object.entries(seenTitles)) {
    if (rels.length > 1) fail('Uniqueness & structure', rels.join(', '), `duplicate <title> across pages: "${title}"`, null);
  }
  for (const [, rels] of Object.entries(seenDescs)) {
    if (rels.length > 1) fail('Uniqueness & structure', rels.join(', '), `duplicate meta description across pages: ${rels.join(', ')}`, null);
  }
}

// ---------------------------------------------------------------------------
// Fragments: every same-origin fragment link on a shipped page must resolve to
// a real id on its target shipped page. We own this check (rather than lychee)
// because lychee can't reliably resolve root-relative fragments: `/#work`
// resolves `/` to a directory, so `--include-fragments` reports "Cannot find
// fragment" on every clean page. Handled link forms: `#id`, `/#id`, `/page#id`,
// `/page.html#id`, relative `page.html#id`, and same-origin absolute
// `https://mooch.agency/page#id`. Skipped (out of scope): external origins,
// non-http schemes (mailto:/tel:), and fragments whose target is not a shipped
// page (their existence is lychee's job, not ours).
// ---------------------------------------------------------------------------
function checkFragments(pages) {
  const shipped = new Set(pages);
  const idCache = new Map(); // rel -> Set<id>
  const idsOf = (rel) => {
    if (!idCache.has(rel)) {
      const $$ = load(read(rel));
      const ids = new Set();
      $$('[id]').each((_, el) => { const v = $$(el).attr('id'); if (v) ids.add(v); });
      $$('a[name]').each((_, el) => { const v = $$(el).attr('name'); if (v) ids.add(v); }); // legacy anchors
      idCache.set(rel, ids);
    }
    return idCache.get(rel);
  };

  for (const rel of pages) {
    const raw = read(rel);
    const $ = load(raw);
    $('a[href]').each((_, a) => {
      const href = ($(a).attr('href') || '').trim();
      const hashIdx = href.indexOf('#');
      if (hashIdx === -1) return;                 // no fragment at all
      let pathPart = href.slice(0, hashIdx);
      const frag = href.slice(hashIdx + 1);
      if (!frag) return;                          // `#` or `path#`, top-of-page, nothing to resolve

      // Same-origin absolute -> reduce to its path; skip external / non-http.
      if (/^[a-zA-Z][\w+.-]*:/.test(pathPart)) {
        const m = /^https?:\/\/([^/]+)([^#]*)$/i.exec(pathPart);
        if (!m) return;                           // mailto:, tel:, or other scheme
        const host = m[1].toLowerCase().replace(/^www\./, '');
        if (host !== 'mooch.agency') return;      // external host
        pathPart = m[2] || '/';
      }

      // Resolve the fragment's target page to a file on disk.
      let targetRel;
      if (pathPart === '') {
        targetRel = rel;                          // same-page fragment
      } else {
        let key;
        if (pathPart.startsWith('/')) {
          key = pathPart.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.html$/i, '');
        } else {
          const dir = path.posix.dirname(rel);
          const joined = path.posix.normalize(path.posix.join(dir === '.' ? '' : dir, pathPart));
          key = joined.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.html$/i, '');
        }
        targetRel = keyToFile(key);
      }
      if (!targetRel || !shipped.has(targetRel)) return; // unresolved or non-shipped target -> skip

      if (!idsOf(targetRel).has(frag)) {
        const loc = lineOf(raw, new RegExp('href=["\']' + href.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '["\']', 'i'));
        fail('Fragments', rel, `fragment link "${href}" has no matching id "#${frag}" on ${targetRel}`, loc);
      }
    });
  }
}

// ---------------------------------------------------------------------------
// Data: data/creditcards.json is baked into /creditcards, and the category
// filter needs a category on every approved project, and every perk needs
// its required fields (creditcards-perks.mjs). The bake refuses to run
// without them; this catches a hand edit in a PR before the daily job does.
// ---------------------------------------------------------------------------
function checkCreditCardsData() {
  const dataRel = 'data/creditcards.json';
  if (!has(dataRel)) return;
  let data;
  try {
    data = JSON.parse(read(dataRel));
  } catch (e) {
    fail('Data', dataRel, `not valid JSON: ${e.message}`);
    return;
  }
  for (const msg of categoryProblems(data.projects || [])) fail('Data', dataRel, msg);
  for (const msg of accessProblems(data.projects || [])) fail('Data', dataRel, msg);
  for (const msg of capProblems(data.projects || [])) fail('Data', dataRel, msg);
  for (const msg of statusProblems(data.projects || [])) fail('Data', dataRel, msg);
  for (const msg of freezeProblems(data)) fail('Data', dataRel, msg);
  for (const msg of archiveProblems(data.projects || [])) fail('Data', dataRel, msg);
  // Not a failure at exactly 50: the PR that approves the 50th says so on CI.
  const notice = capNotice(data.projects || [], data.meta && data.meta.frozenOn);
  if (notice) console.log(process.env.GITHUB_ACTIONS ? `::warning file=${dataRel}::${notice}` : `! ${notice}`);
  const perkMsgs = perkProblems(data.perks);
  for (const msg of perkMsgs) fail('Data', dataRel, msg);
  if (!has('creditcards.html')) return;
  const raw = read('creditcards.html');
  const $ = load(raw);
  $('#project-list > li:not(.cc-list-head):not(.cc-type-head)').each((_, li) => {
    const cat = $(li).attr('data-category');
    const ok = $(li).hasClass('proj-sponsor') ? cat === 'all' : CATEGORY_SLUGS.includes(cat);
    if (!ok) fail('Data', 'creditcards.html', `card "${$(li).find('.proj-name').text() || 'sponsor line'}" has data-category "${cat ?? ''}"; re-run node scripts/creditcards-update.mjs --bake-only`);
  });
  // Perks: one baked card per perk in the data, and a Perks pill whose count
  // matches. Status is left alone here: it depends on the day, and the
  // twice-daily bake keeps it current.
  if (perkMsgs.length) return;
  const rebake = 're-run node scripts/creditcards-update.mjs --bake-only';
  const want = (data.perks || []).map((p) => p.id).sort();
  const got = $('#perk-list li[data-perk]').map((_, li) => $(li).attr('data-perk')).get().sort();
  if (want.join('|') !== got.join('|')) fail('Data', 'creditcards.html', `perk cards (${got.length}) don't match data.perks (${want.length}); ${rebake}`);
  // The pill reads "N open" with the live dot while a baked card is open,
  // else the total with no dot.
  const pill = $('.cc-filter [data-filter="perks"]');
  const open = $('#perk-list li[data-perk][data-status="open"]').length;
  const label = open ? `${open} open` : String(want.length);
  if (want.length && (!pill.length || pill.find('.cc-filter-n').text() !== label)) fail('Data', 'creditcards.html', `the Perks pill is missing or doesn't read "${label}"; ${rebake}`);
  if (pill.length && pill.find('.cc-filter-dot').length !== (open ? 1 : 0)) fail('Data', 'creditcards.html', `the Perks pill ${open ? 'needs' : 'must not have'} the live dot with ${open} perk${open === 1 ? '' : 's'} open; ${rebake}`);
  if (pill.length && (pill.prev().length || !pill.next().is('.cc-filter-sep') || pill.next().next().attr('data-filter') !== 'all')) fail('Data', 'creditcards.html', `the Perks pill must come first, then the divider, then All; ${rebake}`);
  // One divider, and only with a Perks pill to set apart.
  const seps = $('.cc-filter .cc-filter-sep').length;
  if (seps !== (pill.length ? 1 : 0)) fail('Data', 'creditcards.html', `the filter row has ${seps} divider(s); it needs ${pill.length ? 'exactly one, after Perks' : 'none without a Perks pill'}; ${rebake}`);
  $('#perk-list li[data-perk]').each((_, li) => {
    const s = $(li).attr('data-status');
    if (!PERK_STATUSES.includes(s)) fail('Data', 'creditcards.html', `perk card "${$(li).attr('data-perk')}" has data-status "${s ?? ''}"; ${rebake}`);
  });
}

// ---------------------------------------------------------------------------
// Registry: the one list of shipped pages, and the cards that go with them.
// Everything here is a pure function of committed files (CLAUDE.md: ci:check
// stays deterministic, the Credit Cards daily job runs it on master).
// ---------------------------------------------------------------------------
function checkRegistry() {
  // .htmlvalidateignore is generated from EXCLUDED (site-files.mjs), so
  // html-validate and this checker can never drift on what a page is. The
  // file stays committed; this check keeps it honest.
  const ignoreRel = '.htmlvalidateignore';
  const want = htmlvalidateIgnoreContent();
  if (!has(ignoreRel) || read(ignoreRel) !== want) {
    fail('Registry', ignoreRel, 'out of step with EXCLUDED in scripts/site-files.mjs; regenerate with `node scripts/check-site.mjs --write-ignore`');
  }

  // Cards: every root og-*.png is pointed at by some page's og:image or
  // twitter:image, or kept alive as a vercel.json redirect destination; and
  // every card a page points at exists, or is a redirect source (a retired
  // card per CLAUDE.md, "Retiring a card"). ready.html and friends count:
  // non-shipped pages still carry card URLs that must stay resolvable.
  let redirects = [];
  try { redirects = JSON.parse(read('vercel.json')).redirects || []; } catch { /* vercel.json has its own failure modes elsewhere */ }
  const toPath = (u) => (u || '').replace(/^https?:\/\/(www\.)?mooch\.agency/i, '').replace(/[?#].*$/, '').replace(/^\/+/, '');
  const redirectSources = new Set(redirects.map((r) => toPath(r.source)).filter((p) => p.endsWith('.png')));
  const redirectDests = new Set(redirects.map((r) => toPath(r.destination)).filter((p) => p.endsWith('.png')));

  const referenced = new Map(); // card path -> first page that points at it
  for (const rel of allHtmlFiles(ROOT)) {
    const $ = load(read(rel));
    for (const sel of ['meta[property="og:image"]', 'meta[name="twitter:image"]']) {
      const url = ($(sel).first().attr('content') || '').trim();
      if (!url) continue;
      const p = toPath(url);
      if (!/^og-.*\.png$/.test(p)) continue;
      // Templates carry og-[slug].png on purpose: a placeholder for the page
      // that gets made from them, not a card that could resolve.
      if (/[\[\]]/.test(p)) continue;
      if (!referenced.has(p)) referenced.set(p, rel);
      if (!has(p) && !redirectSources.has(p)) {
        fail('Registry', rel, `card "${p}" is neither a file nor a vercel.json redirect source; a card URL must never 404 (CLAUDE.md, "Retiring a card")`);
      }
    }
  }
  for (const file of readdirSync(ROOT).filter((f) => /^og-.*\.png$/.test(f))) {
    if (!referenced.has(file) && !redirectDests.has(file)) {
      fail('Registry', file, 'orphan card: no page og:image/twitter:image and no vercel.json redirect points at it; wire it up or retire it behind a redirect');
    }
  }
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

// `--write-ignore`: regenerate .htmlvalidateignore from EXCLUDED and exit.
if (WRITE_IGNORE) {
  writeFileSync(path.join(ROOT, '.htmlvalidateignore'), htmlvalidateIgnoreContent());
  console.log('wrote .htmlvalidateignore from EXCLUDED and VALIDATION_GRANDFATHERED in scripts/site-files.mjs');
  process.exit(0);
}

const pages = discoverPages();

// `--list-pages`: print the shipped-page set and exit. CI feeds this straight to
// lychee so both tools check exactly the same pages (see the CLI note up top).
if (LIST_PAGES) {
  process.stdout.write(pages.join('\n') + '\n');
  process.exit(0);
}

const seenTitles = {}, seenDescs = {};
for (const rel of pages) checkPage(rel, seenTitles, seenDescs);
checkUniqueness(seenTitles, seenDescs);
checkIndexHygiene(pages);
checkFragments(pages);
checkCreditCardsData();
checkRegistry();

// ---------------------------------------------------------------------------
// Output, grouped by discipline, file + line where feasible.
// ---------------------------------------------------------------------------
const DISCIPLINES = ['SEO & Meta', 'Content hygiene', 'Trust & contactability', 'Mobile', 'Design tokens', 'Stale comments', 'Social cards', 'Fragments', 'Index hygiene', 'Uniqueness & structure', 'Data', 'Registry'];
console.log(`check-site: ${pages.length} shipped pages under ${ROOT}`);
console.log(pages.map((p) => `  - ${p}`).join('\n'));
console.log('');

if (findings.length === 0) {
  console.log('PASS: all disciplines clean.');
  process.exit(0);
}

for (const d of DISCIPLINES) {
  const group = findings.filter((f) => f.discipline === d);
  if (!group.length) continue;
  console.log(`✗ ${d} (${group.length})`);
  for (const f of group) {
    const loc = f.line ? `${f.file}:${f.line}` : f.file;
    console.log(`  ${loc}  ${f.message}`);
  }
  console.log('');
}
console.log(`FAIL: ${findings.length} problem(s) across ${new Set(findings.map((f) => f.discipline)).size} discipline(s).`);
process.exit(1);
