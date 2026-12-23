/* global document, window, CanvasRenderingContext2D, requestAnimationFrame */
// /unblocked: the v2 (Braille) generator checked on rendered pixels, plus the
// page around it and a byte-for-byte guard on v1 (Bars).
//
// The matrix renders each case in the page with the shipped generator
// (window.UnblockedBraille) on offscreen canvases, then measures pixels:
//   gaps     ink edge to the nearest visible dot, left vs right, and cap top
//            and baseline to the nearest dot above vs below, within 1px
//   cuts     no dot or ring part covered by a plate
//   orphans  never one word alone on the last line
//   contrast 4.5:1 or better, sampled from the rendered glyphs and ground
//   centre   the headline centre within 1px of the frame centre, both axes
//   overlay  text off vs on identical outside the plates
// then size invariance (art alone and with the words), determinism and 2x.
//
// pnpm smoke (and CI) runs the five presets against a handful of headlines,
// with a coarse vertical guard in place of the sub-pixel limits (see DOWN).
// The full matrix, 12 sizes by 25 headlines, is local only, because pixel
// measurements this fine are worth running on one known machine rather
// than gating every PR on another OS's font rasteriser:
//   UNBLOCKED_MATRIX=1 pnpm exec playwright test e2e/unblocked.spec.mjs
// Set UNBLOCKED_REPORT=<file> as well to write every measurement as JSON.
//
// The banner's fonts are self-hosted (fonts/), so like tools.spec.mjs this
// aborts every request that leaves localhost.

import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const FULL = !!process.env.UNBLOCKED_MATRIX;
// The commit that shipped v1 at /unblocked. Bars must still paint exactly
// what it painted: same seeds, same pixels.
const V1_BASE = '9d12f356eef66acbb6f43b6a7f32f4516cecbba9';

const ALL_SIZES = {
  linkedin: [1920, 1080], substack: [1456, 816], x: [2000, 800], square: [1080, 1080], instagram: [1080, 1350],
  'tiny-square': [320, 320], 'wide-strip': [4000, 320], 'tall-strip': [320, 4000], story: [1080, 1920],
  ultrawide: [2560, 1080], odd: [1201, 631], 'three-to-one': [3000, 1000],
};
const PRESETS = ['linkedin', 'substack', 'x', 'square', 'instagram'];
const BESIDE = ['linkedin', 'substack', 'x'];
const SIZES = FULL ? ALL_SIZES : Object.fromEntries(PRESETS.map((k) => [k, ALL_SIZES[k]]));

const FOURTEEN = 'The quiet case for deciding slowly and shipping fast when everyone else is rushing';
const FIFTEEN = FOURTEEN.replace('and shipping', 'and then shipping'); // one over the cap: cut with an ellipsis
const FORTY = Array.from({ length: 40 }, (_, i) => ['words', 'keep', 'coming', 'and', 'the', 'banner', 'must', 'cope'][i % 8]).join(' ');
const HEADLINES = [
  '', 'a', 'mooch', 'Decide slow.', 'Last week in AI #020', FOURTEEN, FIFTEEN, FORTY,
  'Supercalifragilisticexpialidocious', '2026', '...', 'Café déjà vu', '日本語のテキスト', '🎉🚀✨',
  '<script>alert(1)</script>', '   leading and trailing   ', 'multiple    spaces    inside', 'pasted\nnewline',
  'Ends on a stop.', 'Is this a question?', 'Say it loud!', 'ALL CAPS HEADLINE', "Don't stop", 'Don’t stop', '"Quoted" words',
];
// CI's subset leaves out the emoji headline: colour emoji come from the
// system's emoji font, which differs between OSes.
const MATRIX_HEADLINES = FULL ? HEADLINES : ['Decide slow.', 'Last week in AI #020', FOURTEEN, 'Café déjà vu', 'a', 'mooch'];
// Vertical limits. Down is where rasterisers disagree: for the same font
// file drawn at the same y, Chrome on Linux (FreeType) puts a glyph's ink up
// to ~0.75px lower than Chrome on macOS (CoreText), while the dots, pure
// geometry, land identically. GitHub's ubuntu runner measured "Decide slow."
// at 1920x1080 with centre down 0.87px and gap down 1.71px, against 0.31 and
// 0.6 on the Mac (across agreed to 0.04px). So the sub-pixel limits run only
// in the full matrix, on the one known machine; everywhere else (pnpm smoke,
// CI) a coarse guard still fails anything a reader could see, such as the
// probe falling back to another serif, which read 6.5px and 13px.
const DOWN = FULL ? { centre: 0.75, gap: 1.25 } : { centre: 2, gap: 3 };
// Custom frames narrower than the 4:5 reference, where the headline is fitted to the frame itself.
const NARROW = [[1080, 1920], [1080, 1500], [1080, 1440], [900, 1600], [1201, 2000], [600, 1000], [320, 2600], [320, 4000]];
const LABELS = ['', 'Essay', 'A label far longer than seventeen characters', '🎉 Launch'];
const GROUNDS = ['seed', 'purple', 'beige', 'teal', 'blue', 'white', 'black'];

test.beforeEach(async ({ context }) => {
  await context.route((url) => url.hostname !== 'localhost', (route) => route.abort());
  // Vercel's analytics scripts only exist on Vercel.
  await context.route('**/_vercel/**', (route) => route.abort());
});

// Opens the page and waits for the banner to be drawn. Console errors and
// uncaught exceptions are collected for the caller to assert on.
async function open(page, query = '') {
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/net::ERR_FAILED/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/unblocked' + query);
  await page.waitForFunction(() => document.getElementById('art').getAttribute('aria-busy') === 'false');
  return errors;
}

// ── In-page measuring kit. Runs in the browser: no closures over this file.
function kit() {
  const B = window.UnblockedBraille;
  const M = B.measurer(document.createElement('canvas').getContext('2d'));
  const WHITE = '#ffffff', BLACKC = '#000000';

  function render(L, opt) {
    const k = (opt && opt.scale) || 1, c = document.createElement('canvas');
    c.width = Math.round(L.W * k);
    c.height = Math.round(L.H * k);
    const x = c.getContext('2d', { willReadFrequently: true });
    B.draw(x, L, opt || {});
    return { c, w: c.width, h: c.height, d: x.getImageData(0, 0, c.width, c.height).data };
  }
  function bgPixel(css) {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = css;
    x.fillRect(0, 0, 1, 1);
    return Array.from(x.getImageData(0, 0, 1, 1).data.slice(0, 3));
  }
  const diff = (d, i, rgb) => Math.abs(d[i] - rgb[0]) + Math.abs(d[i + 1] - rgb[1]) + Math.abs(d[i + 2] - rgb[2]);
  async function fonts() {
    await B.loadFonts(document);
    return B.FACES.every((f) => document.fonts.check(f));
  }
  function inside(x, y, z, pad) { return x >= z.x0 - pad && x < z.x1 + pad && y >= z.y0 - pad && y < z.y1 + pad; }

  // Every check on one case, measured on pixels.
  async function analyse(inp) {
    const fontsOk = await fonts();
    const L = B.layout(inp, M), T = L.text, W = L.W, H = L.H;
    const bg = bgPixel(L.colours.bg);
    const art = render(L, { text: false }), plates = render(L, { glyphs: false }), full = render(L, {});
    const out = { W, H, ground: L.ground, fontsOk, fontSize: T.size, lines: T.lines.map((l) => l.t + l.e), fallback: !!T.plate.fallback };

    // Cuts: a mark is cut if a plate changed some of its pixels and not others.
    let cut = 0;
    for (const m of L.art.marks) {
      const r = L.art.r + 0.5;
      let ch = 0, un = 0;
      for (let y = Math.max(0, Math.floor(m.y - r)); y <= Math.min(H - 1, Math.ceil(m.y + r)); y++) {
        for (let x = Math.max(0, Math.floor(m.x - r)); x <= Math.min(W - 1, Math.ceil(m.x + r)); x++) {
          if (Math.hypot(x + 0.5 - m.x, y + 0.5 - m.y) > r) continue;
          const i = (y * W + x) * 4;
          if (diff(art.d, i, bg) <= 24) continue;
          if (Math.abs(plates.d[i] - art.d[i]) + Math.abs(plates.d[i + 1] - art.d[i + 1]) + Math.abs(plates.d[i + 2] - art.d[i + 2]) > 8) ch++;
          else un++;
        }
      }
      if (ch && un) cut++;
    }
    out.cut = cut;
    out.orphan = T.lines.length > 1 && T.lines[T.lines.length - 1].words < 2;

    // Overlay: text off vs on, identical outside every plate. 2px are left
    // at a plate's edge: its antialiasing (ground over ground) can round a
    // pixel just past a fractional edge by one level.
    const zones = [T.plate].concat(T.chips);
    let outside = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (zones.some((z) => inside(x, y, z, 2))) continue;
      const i = (y * W + x) * 4;
      if (art.d[i] !== full.d[i] || art.d[i + 1] !== full.d[i + 1] || art.d[i + 2] !== full.d[i + 2]) outside++;
    }
    out.textOutsidePlates = outside;

    // Ink edges, to a fraction of a pixel. Each probe draws one thing on a
    // transparent canvas, so a pixel's alpha is its coverage (colour emoji
    // included), and an edge pixel 30% covered puts the edge 0.3px into it.
    const CLEAR = 'rgba(0, 0, 0, 0)';
    const a = (d, i) => d[i + 3] / 255;
    // Outermost edges of whatever is drawn, scanning rows (across) or columns (down).
    function extent(d, w, x0, x1, y0, y1, across) {
      let lo = Infinity, hi = -Infinity, lo0 = Infinity, hi0 = -Infinity;
      const [n0, n1, m0, m1] = across ? [y0, y1, x0, x1] : [x0, x1, y0, y1];
      for (let p = n0; p < n1; p++) {
        let first = -1, last = -1;
        for (let q = m0; q < m1; q++) if (a(d, (across ? p * w + q : q * w + p) * 4) > 0.02) { if (first < 0) first = q; last = q; }
        if (first < 0) continue;
        lo = Math.min(lo, first + 1 - a(d, (across ? p * w + first : first * w + p) * 4));
        hi = Math.max(hi, last + a(d, (across ? p * w + last : last * w + p) * 4));
        lo0 = Math.min(lo0, first);
        hi0 = Math.max(hi0, last);
      }
      return { lo, hi, lo0, hi0 };
    }
    // The headline alone, inside its plate.
    const probe = render(Object.assign({}, L, { colours: { bg: CLEAR, mark: CLEAR, head: BLACKC, chip: CLEAR } }), {});
    const py0 = Math.max(0, Math.floor(T.plate.y0)), py1 = Math.min(H, Math.ceil(T.plate.y1));
    const px0 = Math.max(0, Math.floor(T.plate.x0)), px1 = Math.min(W, Math.ceil(T.plate.x1));
    const ink = extent(probe.d, W, px0, px1, py0, py1, true);
    const x0 = ink.lo, x1 = ink.hi, ix0 = ink.lo0, ix1 = ink.hi0;
    let solid = -1;
    // A fully inked pixel in the headline's own colour: black when the words
    // are drawn black, white when they are drawn white. Colour emoji keep
    // their colours either way, so they are never sampled.
    const probeW = render(Object.assign({}, L, { colours: { bg: CLEAR, mark: CLEAR, head: WHITE, chip: CLEAR } }), {});
    for (let i = 0; i < probe.d.length && solid < 0; i += 4) {
      if (probe.d[i + 3] === 255 && probe.d[i] + probe.d[i + 1] + probe.d[i + 2] === 0 && probeW.d[i] + probeW.d[i + 1] + probeW.d[i + 2] === 765) solid = i;
    }
    // Cap top and baseline: an H set on the first and last baselines.
    const hc = document.createElement('canvas');
    hc.width = W; hc.height = H;
    const hx = hc.getContext('2d', { willReadFrequently: true });
    hx.fillStyle = BLACKC;
    // The generator's own face string (B.FACES[0], resized), so the H is set
    // in the self-hosted "Unblocked Serif" the words are drawn in. Naming
    // "Instrument Serif" here only worked where that font is installed
    // locally; on CI's Linux it fell back to another serif whose taller cap
    // moved the measured cap top ~13px and failed every centre/gap down check.
    hx.font = B.FACES[0].replace(/\b100px\b/, T.size + 'px');
    hx.fillText('H', W / 2, T.lines[0].y);
    hx.fillText('H', W / 2, T.lines[T.lines.length - 1].y);
    const hv = extent(hx.getImageData(0, 0, W, H).data, W, 0, W, 0, H, false);
    const capTop = hv.lo, base = hv.hi, capRow = hv.lo0, baseRow = hv.hi0;
    out.centre = { dx: (x0 + x1) / 2 - W / 2, dy: (capTop + base) / 2 - H / 2 };

    // Contrast, from rendered pixels: a solid glyph pixel and a chip glyph pixel against the ground.
    const head = solid >= 0 ? Array.from(full.d.slice(solid, solid + 3)) : null;
    const chipProbe = render(Object.assign({}, L, { colours: { bg: CLEAR, mark: CLEAR, head: CLEAR, chip: BLACKC } }), {});
    let chipPx = null;
    for (let i = 0; i < chipProbe.d.length && !chipPx; i += 4) {
      if (chipProbe.d[i + 3] === 255 && chipProbe.d[i] + chipProbe.d[i + 1] + chipProbe.d[i + 2] === 0) chipPx = Array.from(full.d.slice(i, i + 3));
    }
    out.contrast = Math.min(head ? B.contrast(head, bg) : Infinity, chipPx ? B.contrast(chipPx, bg) : Infinity);
    // Chip words: every inked pixel at least a pixel inside the frame.
    let chipOut = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if ((x === 0 || y === 0 || x === W - 1 || y === H - 1) && chipProbe.d[(y * W + x) * 4 + 3] > 0) chipOut++;
    }
    out.chipTextOut = chipOut + T.chips.filter((c) => c.tx < 0 || c.tx + c.w > W).length;

    // Gaps: ink edge to the outline of the nearest visible mark. The marks
    // probe draws every mark solid (a ring's outline is a dot's), then the
    // plates in white over them, so only what the banner shows is left.
    const solidArt = Object.assign({}, L.art, { marks: L.art.marks.map((m) => Object.assign({}, m, { raised: true })) });
    const mp = render(Object.assign({}, L, { art: solidArt, colours: { bg: WHITE, mark: BLACKC, head: WHITE, chip: WHITE } }), { glyphs: false });
    const mc = (x, y) => (255 - mp.d[(y * W + x) * 4]) / 255;
    let left = -Infinity, right = Infinity, top = -Infinity, bottom = Infinity;
    for (let y = capRow; y <= baseRow; y++) {
      for (let x = ix0 - 1; x >= 0; x--) if (mc(x, y) > 0.02) { left = Math.max(left, x + mc(x, y)); break; }
      for (let x = ix1 + 1; x < W; x++) if (mc(x, y) > 0.02) { right = Math.min(right, x + 1 - mc(x, y)); break; }
    }
    // Above and below: the nearest visible row beyond the plate's top and
    // bottom edges. The plate always covers the middle track's rows, so the
    // dots beside the words never count; what is measured is the top
    // track's lowest row against the bottom track's highest. Each side
    // searches every column across the frame that its own corner chip does
    // not cover, so both sides reach the full depth of the dots they find
    // (a narrow slice would read a dot's edge short) and a chip only ever
    // removes columns, never the check.
    const sideChips = (side) => T.chips.filter((c) => (side < 0 ? c.y1 < L.art.cy : c.y0 > L.art.cy));
    const free = (x, side) => !sideChips(side).some((c) => x >= Math.floor(c.x0) - 1 && x <= Math.ceil(c.x1) + 1);
    const pTop = Math.floor(T.plate.y0), pBot = Math.ceil(T.plate.y1);
    for (let x = 0; x < W; x++) {
      if (free(x, -1)) for (let y = pTop - 1; y >= 0; y--) if (mc(x, y) > 0.02) { top = Math.max(top, y + mc(x, y)); break; }
      if (free(x, 1)) for (let y = pBot; y < H; y++) if (mc(x, y) > 0.02) { bottom = Math.min(bottom, y + 1 - mc(x, y)); break; }
    }
    const r2 = (v) => Math.round(v * 100) / 100;
    out.gapX = isFinite(left) && isFinite(right) ? { left: r2(x0 - left), right: r2(right - x1) } : null;
    out.gapY = isFinite(top) && isFinite(bottom) ? { above: r2(capTop - top), below: r2(bottom - base) } : null;
    out.centre = { dx: r2(out.centre.dx), dy: r2(out.centre.dy) };
    return out;
  }

  // Same height, wider frame: the narrow art must be its centre crop.
  async function crop(W, H, headline, extra) {
    const a = render(B.layout({ headline, W, H, text: false }, M), {}), b = render(B.layout({ headline, W: W + 2 * extra, H, text: false }, M), {});
    let n = 0, max = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, j = (y * b.w + x + extra) * 4;
      const d = Math.max(Math.abs(a.d[i] - b.d[j]), Math.abs(a.d[i + 1] - b.d[j + 1]), Math.abs(a.d[i + 2] - b.d[j + 2]));
      if (d) { n++; if (d > max) max = d; }
    }
    return { pixels: n, max };
  }
  // A frame at 2W x 2H against the W x H layout drawn at 2x: the same
  // design at double the pixels, which is also what the 2x PNG is.
  async function doubled(W, H, headline, text) {
    const a = render(B.layout({ headline, label: 'Essay', W, H, text }, M), { scale: 2 });
    const b = render(B.layout({ headline, label: 'Essay', W: 2 * W, H: 2 * H, text: false }, M), {});
    const c = render(B.layout({ headline, label: 'Essay', W, H, text: false }, M), { scale: 2 });
    let n = 0, max = 0;
    for (let i = 0; i < b.d.length; i += 4) {
      const d = Math.max(Math.abs(c.d[i] - b.d[i]), Math.abs(c.d[i + 1] - b.d[i + 1]), Math.abs(c.d[i + 2] - b.d[i + 2]));
      if (d) { n++; if (d > max) max = d; }
    }
    return { pixels: n, max, w: a.w, h: a.h };
  }
  // One design per family, with the words on: at the same height, a preset
  // is the centre crop of its family's narrowest shape (4:5 for Square and
  // Instagram, 16:9 for LinkedIn, Substack and X), words, plate and all.
  // Only the corner chips differ, since they follow the corners.
  async function cropText(W, H, headline, label) {
    await fonts();
    // The narrowest frame in this frame's family: 4:5 or 16:9.
    let Wr = Math.ceil(H * B.reference(W, H).aspect);
    if (Wr % 2 !== W % 2) Wr++;
    const off = (W - Wr) / 2;
    const La = B.layout({ headline, label, W, H, ground: 'seed', text: true }, M), Lr = B.layout({ headline, label, W: Wr, H, ground: 'seed', text: true }, M);
    const a = render(La, {}), r = render(Lr, {});
    const zones = Lr.text.chips.concat(La.text.chips.map((c) => ({ x0: c.x0 - off, x1: c.x1 - off, y0: c.y0, y1: c.y1 })));
    let n = 0, max = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < Wr; x++) {
      if (zones.some((z) => inside(x, y, z, 1))) continue;
      const i = (y * Wr + x) * 4, j = (y * W + x + off) * 4;
      const d = Math.max(Math.abs(r.d[i] - a.d[j]), Math.abs(r.d[i + 1] - a.d[j + 1]), Math.abs(r.d[i + 2] - a.d[j + 2]));
      if (d) { n++; if (d > max) max = d; }
    }
    return { pixels: n, max, ref: Wr };
  }
  // Narrow frames: the headline's size against what the frame allows.
  // zFit is the biggest size at which the headline, in its best
  // arrangement under the line rules (1 to 5 lines, never one word alone
  // on the last), spans the frame's width and its lines fit the frame's
  // height. The headline must be at least half of zFit (capped at the top
  // size), and at least the 76u floor whenever that half reaches it.
  async function fairSize(inp) {
    await fonts();
    const T = B.layout(inp, M).text, hw = B.headlineWords(inp.headline, false), ws = hw.words, N = ws.length;
    const lineW = (a, b) => M.width(ws.slice(a, b === N ? N - 1 : b).join(' ') + (b === N && b - 1 > a ? ' ' : ''), B.FACES[0]) +
      (b === N ? M.width(ws[N - 1] + hw.stop, B.FACES[1]) : 0);
    const refW = B.reference(inp.W, inp.H).refW;
    let zFit = 0;
    for (let n = 1; n <= Math.min(5, N); n++) {
      let best = Infinity;
      (function walk(cuts, from, left) {
        if (left === 1) {
          if (n > 1 && N - from < 2) return;
          const c = cuts.concat([from, N]);
          let m = 0;
          for (let i = 0; i < c.length - 1; i++) m = Math.max(m, lineW(c[i], c[i + 1]));
          best = Math.min(best, m);
          return;
        }
        for (let j = from + 1; j <= N - left + 1; j++) walk(cuts.concat([from]), j, left - 1);
      })([], 0, n);
      if (isFinite(best)) zFit = Math.max(zFit, Math.min(refW / (best / 100), 530 / (n * 1.02)));
    }
    return { units: T.units, need: Math.min(B.HEAD_FLOOR, 0.5 * Math.min(B.HEAD_MAX, zFit)), zFit, lines: T.lines.map((l) => l.t + l.e) };
  }
  // Glyphs sit where the font's own kerning puts them: the banner's first
  // line, roman part, against the same text drawn with one fillText in the
  // same face, size, spacing and start. Compares where each run of ink
  // starts along several rows of the x-height; returns the largest shift.
  async function kerning(headline, W, H) {
    await fonts();
    const L = B.layout({ headline, label: '', W, H, ground: 'white', text: true }, M), T = L.text, ln = T.lines[0];
    const g = document.createElement('canvas'); g.width = W; g.height = H;
    B.draw(g.getContext('2d', { willReadFrequently: true }), Object.assign({}, L, { colours: { bg: 'rgba(0,0,0,0)', mark: 'rgba(0,0,0,0)', head: BLACKC, chip: 'rgba(0,0,0,0)' } }), {});
    const r = document.createElement('canvas'); r.width = W; r.height = H; const rx = r.getContext('2d', { willReadFrequently: true });
    rx.font = B.FACES[0].replace(/\b100px\b/, T.size + 'px'); rx.letterSpacing = (-0.02 * T.size) + 'px'; rx.fillText(ln.t, ln.x, ln.y);
    rx.letterSpacing = '0px';
    const end = Math.ceil(ln.x + rx.measureText(ln.t).width - 0.02 * T.size * Array.from(ln.t).length);
    let worst = 0, runs = 0;
    for (const f of [0.1, 0.2, 0.3, 0.4]) {
      const y = Math.round(ln.y - T.size * f), x0 = Math.max(0, Math.floor(ln.x)), w = end - x0;
      const starts = (cv) => { const d = cv.getContext('2d').getImageData(x0, y, w, 1).data, xs = []; let on = false; for (let x = 0; x < w; x++) { const a = d[x * 4 + 3] > 128; if (a && !on) xs.push(x); on = a; } return xs; };
      const a = starts(g), c = starts(r);
      if (a.length !== c.length) return { worst: Infinity, runs: a.length + ' vs ' + c.length, line: ln.t };
      runs += a.length;
      for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - c[i]));
    }
    return { worst, runs, line: ln.t };
  }
  async function pngHash(inp, scale) {
    await fonts();
    const r = render(B.layout(inp, M), { scale });
    const blob = await new Promise((res) => r.c.toBlob(res, 'image/png'));
    const h = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  window.__ub = { analyse, crop, cropText, doubled, fairSize, kerning, pngHash };
}

const report = [];
test.afterAll(() => {
  if (process.env.UNBLOCKED_REPORT) fs.writeFileSync(process.env.UNBLOCKED_REPORT + '.' + process.pid + '.json', JSON.stringify(report, null, 1));
});

test.describe('unblocked v2 matrix', () => {
  for (const [name, [W, H]] of Object.entries(SIZES)) {
    test(`${name} ${W}x${H}: every headline`, async ({ page }) => {
      test.setTimeout(300_000);
      await open(page);
      await page.evaluate(kit);
      const rows = [];
      for (let i = 0; i < MATRIX_HEADLINES.length; i++) {
        const inp = { headline: MATRIX_HEADLINES[i], label: LABELS[i % LABELS.length], W, H, ground: GROUNDS[i % GROUNDS.length], text: true };
        const r = await page.evaluate((x) => window.__ub.analyse(x), inp);
        rows.push(Object.assign({ size: name, headline: inp.headline, label: inp.label }, r));
      }
      report.push(...rows);
      const where = (r) => `${name} "${r.headline}"`;
      for (const r of rows) {
        expect.soft(r.fontsOk, where(r) + ' fonts').toBe(true);
        expect.soft(r.cut, where(r) + ' cut dots').toBe(0);
        expect.soft(r.orphan, where(r) + ' orphan').toBe(false);
        expect.soft(r.contrast, where(r) + ' contrast').toBeGreaterThanOrEqual(4.5);
        // Measured on this machine the centre is within 0.5px and the gaps
        // within 0.4px across and 1px down (whole-pixel baselines). The
        // limits leave room for another OS's antialiasing across; down, see
        // DOWN above.
        expect.soft(Math.abs(r.centre.dx), where(r) + ' centre across').toBeLessThanOrEqual(0.75);
        expect.soft(Math.abs(r.centre.dy), where(r) + ' centre down').toBeLessThanOrEqual(DOWN.centre);
        expect.soft(r.textOutsidePlates, where(r) + ' text off vs on').toBe(0);
        expect.soft(r.chipTextOut, where(r) + ' chip words inside the frame').toBe(0);
        // Above and below, a dot is always visible on the presets, so a gap
        // that cannot be measured there is a failure, not a skip. Across, on
        // the landscape presets: their family keeps a whole dot column of
        // the middle row visible either side (Tahi, 7 Dec: "keep the dots").
        // On Square and Instagram a wide headline's plate may cover the
        // middle row, which is what gives it its air.
        if (PRESETS.includes(name)) expect.soft(r.gapY, where(r) + ' no dot to measure to, down').not.toBeNull();
        if (BESIDE.includes(name)) expect.soft(r.gapX, where(r) + ' no dot to measure to, across').not.toBeNull();
        // The words breathe: the dots beside them are no nearer than the
        // dots above and below (2px for antialiasing on both measurements).
        if (r.gapX && r.gapY) {
          expect.soft(Math.min(r.gapX.left, r.gapX.right), where(r) + ` side air ${JSON.stringify(r.gapX)} below the air down ${JSON.stringify(r.gapY)}`)
            .toBeGreaterThanOrEqual(Math.max(r.gapY.above, r.gapY.below) - 2);
        }
        if (r.gapX) expect.soft(Math.abs(r.gapX.left - r.gapX.right), where(r) + ` gap across ${JSON.stringify(r.gapX)}`).toBeLessThanOrEqual(1);
        if (r.gapY) expect.soft(Math.abs(r.gapY.above - r.gapY.below), where(r) + ` gap down ${JSON.stringify(r.gapY)}`).toBeLessThanOrEqual(DOWN.gap);
      }
      if (PRESETS.includes(name)) {
        if (BESIDE.includes(name)) expect(rows.filter((r) => r.gapX).length, `${name}: cases measurable across`).toBe(MATRIX_HEADLINES.length);
        expect(rows.filter((r) => r.gapY).length, `${name}: cases measurable down`).toBe(MATRIX_HEADLINES.length);
      }
      const worst = (f) => Math.max(0, ...rows.map(f).filter((v) => v != null));
      console.log(`${name}: ${rows.length} cases, worst gap across ${worst((r) => r.gapX && Math.abs(r.gapX.left - r.gapX.right))}px, ` +
        `down ${worst((r) => r.gapY && Math.abs(r.gapY.above - r.gapY.below))}px, centre ${worst((r) => Math.max(Math.abs(r.centre.dx), Math.abs(r.centre.dy)))}px, ` +
        `lowest contrast ${Math.min(...rows.map((r) => r.contrast)).toFixed(2)}, gap n/a ${rows.filter((r) => !r.gapX).length} across / ${rows.filter((r) => !r.gapY).length} down`);
    });
  }

  test('narrow frames: the headline never collapses below a fair share of the frame', async ({ page }) => {
    test.setTimeout(120_000);
    await open(page);
    await page.evaluate(kit);
    for (const [W, H] of NARROW) {
      for (const h of MATRIX_HEADLINES.concat(['Decide slow', 'mooch'])) {
        const r = await page.evaluate((x) => window.__ub.fairSize(x), { headline: h, label: 'Essay', W, H, ground: 'seed', text: true });
        expect.soft(r.units, `${W}x${H} "${h}" is ${r.units}u, needs ${r.need.toFixed(1)}u (${r.lines.join(' / ')})`).toBeGreaterThanOrEqual(r.need - 0.5);
      }
    }
  });

  test("glyphs keep the font's kerning (the pinched ee after a capital W)", async ({ page }) => {
    // Tahi, 7 Dec: "why are the es like this. When I dont have a capital W
    // they look normal". Each kern landed one glyph late; W to e is -6.2% em.
    await open(page);
    await page.evaluate(kit);
    for (const h of ['Last Week in AI #021', 'Last week in AI #021', 'AVAILABLE TODAY now', 'Yes, To Water We go', 'Wave after wave']) {
      for (const [W, H] of [[1920, 1080], [1080, 1350]]) {
        const r = await page.evaluate(([t, w, hh]) => window.__ub.kerning(t, w, hh), [h, W, H]);
        expect.soft(r.worst, `${W}x${H} "${r.line}": glyph starts off by up to ${r.worst}px over ${r.runs} runs`).toBeLessThanOrEqual(1);
      }
    }
  });

  test('every ground, text on and off, every label', async ({ page }) => {
    test.setTimeout(120_000);
    await open(page);
    await page.evaluate(kit);
    for (const ground of GROUNDS) {
      for (const label of LABELS) {
        const r = await page.evaluate((x) => window.__ub.analyse(x), { headline: 'Decide slow', label, W: 1456, H: 816, ground, text: true });
        expect.soft(r.cut, `${ground} "${label}" cut`).toBe(0);
        expect.soft(r.contrast, `${ground} "${label}" contrast`).toBeGreaterThanOrEqual(4.5);
        expect.soft(r.textOutsidePlates, `${ground} "${label}" text off vs on`).toBe(0);
      }
    }
  });

  test('one design: each preset is the centre crop of a wider frame at the same height', async ({ page }) => {
    test.setTimeout(120_000);
    await open(page);
    await page.evaluate(kit);
    for (const key of PRESETS) {
      const [W, H] = SIZES[key];
      for (const extra of [200, 777]) {
        const r = await page.evaluate(([w, h, e]) => window.__ub.crop(w, h, 'Decide slow', e), [W, H, extra]);
        expect.soft(r.pixels, `${key} + ${extra}px either side`).toBe(0);
      }
    }
  });

  test('one design per family with the words on: each preset is the centre crop of its family reference (4:5 or 16:9)', async ({ page }) => {
    test.setTimeout(180_000);
    await open(page);
    await page.evaluate(kit);
    for (const key of PRESETS) {
      const [W, H] = SIZES[key];
      for (const h of ['Decide slow', 'Last week in AI #020', FOURTEEN]) {
        const r = await page.evaluate(([w, hh, t]) => window.__ub.cropText(w, hh, t, 'Essay'), [W, H, h]);
        expect.soft(r.pixels, `${key} "${h}" vs ${r.ref} x ${H}, max ${r.max} levels`).toBe(0);
      }
    }
  });

  test('taller frames and 2x PNGs are the same design at more pixels', async ({ page }) => {
    test.setTimeout(120_000);
    await open(page);
    await page.evaluate(kit);
    for (const key of PRESETS) {
      const [W, H] = SIZES[key];
      const r = await page.evaluate(([w, h]) => window.__ub.doubled(w, h, 'Decide slow', true), [W, H]);
      expect(r.w).toBe(2 * W);
      expect(r.h).toBe(2 * H);
      expect.soft(r.pixels, `${key} 2x vs 2W x 2H, max ${r.max} levels`).toBe(0);
    }
  });

  test('determinism: same inputs, byte-identical PNGs across reloads', async ({ page }) => {
    const cases = [
      { headline: 'Decide slow', label: 'Essay', W: 1920, H: 1080, ground: 'seed', text: true },
      { headline: 'Café déjà vu', label: '🎉 Launch', W: 1201, H: 631, ground: 'black', text: true },
      { headline: FOURTEEN, label: '', W: 1080, H: 1350, ground: 'white', text: false },
    ];
    const hashes = [];
    for (let round = 0; round < 2; round++) {
      await open(page);
      await page.evaluate(kit);
      const h = [];
      for (const c of cases) for (const s of [1, 2]) h.push(await page.evaluate(([x, k]) => window.__ub.pngHash(x, k), [c, s]));
      hashes.push(h);
      await page.reload();
    }
    expect(hashes[1]).toEqual(hashes[0]);
  });
});

test.describe('unblocked page', () => {
  test('loads clean, fonts land before the first draw, nothing typed reaches the DOM', async ({ page }) => {
    // Record, at every glyph drawn on a canvas, whether the banner's three
    // self-hosted faces were all ready.
    await page.addInitScript(() => {
      window.__early = 0;
      window.__glyphs = 0;
      const fill = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function () {
        window.__glyphs++;
        if (!window.UnblockedBraille.FACES.every((f) => document.fonts.check(f))) window.__early++;
        return fill.apply(this, arguments);
      };
    });
    const dialogs = [];
    page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
    const errors = await open(page);
    const scripts = await page.locator('script').count();
    await page.locator('#seed').fill('<script>alert(1)</script><img src=x onerror=alert(2)>');
    await page.locator('#tag').fill('<b>x</b>');
    await page.waitForFunction(() => document.getElementById('art').getAttribute('aria-busy') === 'false');
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => window.__glyphs)).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.__early)).toBe(0);
    expect(await page.locator('script').count()).toBe(scripts);
    expect(await page.locator('img, b').count()).toBe(0);
    expect(dialogs).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('links: bare opens Braille, every old v1 link opens Bars, Copy link round-trips', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const style = () => page.locator('input[name="style"]:checked').getAttribute('value');
    for (const [q, want] of [['', 'v2'], ['?seed=hello', 'v1'], ['?clusters=3', 'v1'], ['?n=4', 'v1'], ['?scale=1.5&darkness=0.7', 'v1'],
      ['?style=v1', 'v1'], ['?style=v2&seed=hello', 'v2'], ['?style=nonsense&seed=hello', 'v1']]) {
      await open(page, q);
      expect(await style(), q).toBe(want);
    }
    // A v2 link with every parameter set opens with those settings...
    await open(page, '?style=v2&seed=Mind%20the%20gap&label=Field%20notes&size=1201x631&ground=black&text=0');
    expect(await page.locator('#seed').inputValue()).toBe('Mind the gap');
    expect(await page.locator('#tag').inputValue()).toBe('Field notes');
    expect(await page.locator('input[name="size"]:checked').getAttribute('value')).toBe('custom');
    expect(await page.locator('#words').isChecked()).toBe(false);
    expect(await page.evaluate(() => [document.getElementById('art').width, document.getElementById('art').height])).toEqual([1201, 631]);
    const before = await page.evaluate(() => document.getElementById('art').toDataURL());
    // ...and Copy link hands back a link that paints the same banner.
    await page.locator('#copy').click();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    expect(link).toContain('style=v2');
    await open(page, link.replace(/^https?:\/\/[^/]+\/unblocked/, ''));
    expect(await page.evaluate(() => document.getElementById('art').toDataURL())).toBe(before);
    // A preset named in the link, and WxH that matches one, select it.
    await open(page, '?style=v2&size=1080x1350');
    expect(await page.locator('input[name="size"]:checked').getAttribute('value')).toBe('instagram');
    // A label in a link is kept to 40 characters, never cut through an emoji.
    await open(page, '?style=v2&label=' + encodeURIComponent('🎉'.repeat(50)));
    expect(await page.locator('#tag').inputValue()).toBe('🎉'.repeat(40));
  });

  test('custom size: typing waits for a pause, 2x is off when too big for a phone', async ({ page }) => {
    await open(page);
    await page.locator('input[name="size"][value="custom"]').check({ force: true });
    await page.waitForFunction(() => document.getElementById('art').getAttribute('aria-busy') === 'false');
    // Every width the canvas takes while 1500 is typed.
    await page.evaluate(() => {
      window.__widths = [];
      new window.MutationObserver(() => window.__widths.push(document.getElementById('art').width))
        .observe(document.getElementById('art'), { attributes: true, attributeFilter: ['width'] });
    });
    await page.locator('#w').fill('');
    await page.locator('#w').pressSequentially('1500', { delay: 60 });
    await page.waitForTimeout(700);
    await page.waitForFunction(() => document.getElementById('art').getAttribute('aria-busy') === 'false');
    expect(await page.evaluate(() => document.getElementById('art').width)).toBe(1500);
    expect(await page.evaluate(() => window.__widths.filter((w) => w !== 1500))).toEqual([]);
    // 4000 x 4000 at 2x is 64 million pixels, past what iOS Safari allows.
    await page.locator('#w').fill('4000');
    await page.locator('#w').press('Tab');
    await page.locator('#h').fill('4000');
    await page.locator('#h').press('Tab');
    await expect(page.locator('input[name="res"][value="2"]')).toBeDisabled();
    await expect(page.locator('#spec')).toHaveText('4000 × 4000 PNG');
    await page.locator('#w').fill('1920');
    await page.locator('#w').press('Tab');
    await page.locator('#h').fill('1080');
    await page.locator('#h').press('Tab');
    await expect(page.locator('input[name="res"][value="2"]')).toBeEnabled();
    // A 2x choice that a big size switched off comes back with a smaller one.
    await page.locator('input[name="res"][value="2"]').check({ force: true });
    await page.locator('#w').fill('4000');
    await page.locator('#w').press('Tab');
    await page.locator('#h').fill('4000');
    await page.locator('#h').press('Tab');
    await expect(page.locator('input[name="res"][value="1"]')).toBeChecked();
    await page.locator('#h').fill('1000');
    await page.locator('#h').press('Tab');
    await expect(page.locator('input[name="res"][value="2"]')).toBeChecked();
    await expect(page.locator('#spec')).toHaveText('8000 × 2000 PNG');
  });

  test('phones: Braille controls are 44px touch targets and nothing scrolls sideways', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
    await ctx.route((url) => url.hostname !== 'localhost', (route) => route.abort());
    const page = await ctx.newPage();
    await page.goto('/unblocked');
    await page.waitForFunction(() => document.getElementById('art').getAttribute('aria-busy') === 'false');
    const small = await page.evaluate(() => [...document.querySelectorAll(
      '#v2-controls label, .seg-style label, .switch, .res label, #download, #copy')]
      // Field captions (label.label) name a control; they are not targets themselves.
      .filter((el) => el.offsetParent && !el.classList.contains('label'))
      .map((el) => { const r = el.getBoundingClientRect(); return { el: el.textContent.trim().slice(0, 20) || el.className, w: r.width, h: r.height }; })
      .filter((b) => b.h < 44 || b.w < 44));
    expect(small).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
    await ctx.close();
  });

  // Real presses at real points, never check({ force: true }): forcing sets the
  // input directly, which is how a switch nobody could press once passed.
  test('Show the words: every part of the switch turns it off and on again', async ({ page }) => {
    await open(page);
    const words = page.locator('#words');
    const settled = () => page.waitForFunction(() => document.getElementById('art').getAttribute('aria-busy') === 'false');
    const paint = async () => {
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await settled();
      return page.evaluate(() => document.getElementById('art').toDataURL());
    };
    const withWords = await paint();
    for (const part of ['.switch', '.switch .track', '#words-label']) {
      await page.locator(part).scrollIntoViewIfNeeded();
      const b = await page.locator(part).boundingBox();
      for (const [fx, fy] of [[0.5, 0.5], [0.1, 0.5], [0.9, 0.5], [0.5, 0.1], [0.5, 0.9]]) {
        const at = `${part} at ${fx}, ${fy}`;
        await page.mouse.click(b.x + b.width * fx, b.y + b.height * fy);
        expect(await words.isChecked(), `${at}: off`).toBe(false);
        expect(await paint() === withWords, `${at}: words gone`).toBe(false);
        await page.mouse.click(b.x + b.width * fx, b.y + b.height * fy);
        expect(await words.isChecked(), `${at}: on`).toBe(true);
        expect(await paint() === withWords, `${at}: words back`).toBe(true);
      }
    }
    // The keyboard, then presses faster than the banner can draw.
    await words.focus();
    await page.keyboard.press('Space');
    await expect(words).not.toBeChecked();
    await page.keyboard.press('Space');
    await expect(words).toBeChecked();
    const b = await page.locator('.switch').boundingBox();
    for (let i = 0; i < 7; i++) await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await expect(words).not.toBeChecked();
    expect(await paint() === withWords).toBe(false);
  });

  test('every control answers a real press and repaints, there and back', async ({ page }) => {
    const errors = await open(page);
    const paint = async () => {
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await page.waitForFunction(() => document.getElementById('art').getAttribute('aria-busy') === 'false');
      return page.evaluate(() => document.getElementById('art').toDataURL());
    };
    // Presses the middle of what is on screen for a radio: its label.
    const press = async (name, value) => {
      const input = page.locator(`input[name="${name}"][value="${value}"]`);
      const label = page.locator('label', { has: input });
      await label.scrollIntoViewIfNeeded();
      const b = await label.boundingBox();
      await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
      await expect(input, `${name} ${value}`).toBeChecked();
    };
    // Out to each value and back to the first: the first look returns exactly.
    const cycle = async (name, values, distinct) => {
      const first = await paint(), looks = new Set([first]);
      for (const v of values.slice(1)) { await press(name, v); looks.add(await paint()); }
      if (distinct) expect(looks.size, `${name} looks`).toBe(values.length);
      await press(name, values[0]);
      expect(await paint() === first, `${name} back to ${values[0]}`).toBe(true);
    };

    // Braille.
    await cycle('size', ['linkedin', 'substack', 'x', 'square', 'instagram'], true);
    await cycle('ground', GROUNDS, false); // Auto matches one of the named grounds
    await press('ground', 'black');
    await expect(page.locator('#ground-out')).toHaveText('Black');
    await press('ground', 'seed');
    await expect(page.locator('#ground-out')).toHaveText('Auto');
    await press('res', '2');
    await expect(page.locator('#spec')).toHaveText('3840 × 2160 PNG');
    await press('res', '1');
    await expect(page.locator('#spec')).toHaveText('1920 × 1080 PNG');
    for (const [id, value] of [['#seed', 'Mind the gap'], ['#tag', ''], ['#tag', 'Notes']]) {
      const box = page.locator(id), was = await box.inputValue(), before = await paint();
      await box.click();
      await box.fill(value);
      expect(await paint() === before, `${id} "${value}"`).toBe(false);
      await box.fill(was);
      expect(await paint() === before, `${id} back`).toBe(true);
    }
    await expect(page.locator('#custom-size')).toBeHidden();
    await press('size', 'custom');
    for (const [id, typed, kept] of [['#w', '1500', '1500'], ['#h', '900', '900'], ['#w', '10', '320'], ['#h', '9999', '4000']]) {
      await page.locator(id).fill(typed);
      await page.locator(id).press('Tab');
      await expect(page.locator(id)).toHaveValue(kept);
    }
    await paint();
    expect(await page.evaluate(() => [document.getElementById('art').width, document.getElementById('art').height])).toEqual([320, 4000]);
    await press('size', 'linkedin');
    await expect(page.locator('#custom-size')).toBeHidden();

    // Bars.
    await press('style', 'v1');
    await expect(page.locator('#v1-controls')).toBeVisible();
    const bars = await paint();
    await cycle('clusters', ['2', '1', '3', '4', '5', '6'], true);
    for (const id of ['#scale', '#darkness']) {
      const slider = page.locator(id), b = await slider.boundingBox();
      await page.mouse.click(b.x + b.width * 0.2, b.y + b.height / 2);
      const low = Number(await slider.inputValue()), lowLook = await paint();
      expect(lowLook === bars, `${id} low`).toBe(false);
      await page.mouse.click(b.x + b.width * 0.95, b.y + b.height / 2);
      expect(Number(await slider.inputValue()), id).toBeGreaterThan(low);
      expect(await paint() === lowLook, `${id} high`).toBe(false);
      await page.locator('#reset').click();
      expect(await paint() === bars, `${id} reset`).toBe(true);
    }
    await page.locator('#next').click();
    await expect(page.locator('#variation')).toHaveText('N° 2');
    expect(await paint() === bars).toBe(false);
    await page.locator('#prev').click();
    await expect(page.locator('#variation')).toHaveText('N° 1');
    expect(await paint() === bars).toBe(true);
    await press('style', 'v2');
    await expect(page.locator('#v2-controls')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('switching style keeps your words and swaps untouched defaults', async ({ page }) => {
    await open(page);
    await page.locator('input[name="style"][value="v1"]').check({ force: true });
    await page.waitForFunction(() => document.getElementById('art').getAttribute('aria-busy') === 'false');
    expect(await page.locator('#seed').inputValue()).toBe('How we accidentally became generative artists');
    await expect(page.locator('#stepper')).toBeVisible();
    await expect(page.locator('#v2-controls')).toBeHidden();
    await page.locator('#seed').fill('My own words');
    await page.locator('input[name="style"][value="v2"]').check({ force: true });
    expect(await page.locator('#seed').inputValue()).toBe('My own words');
    await expect(page.locator('#stepper')).toBeHidden();
  });

  test('analytics: every event says its style and never carries the words', async ({ page }) => {
    await page.addInitScript(() => {
      window.__events = [];
      window.va = function () { window.__events.push(Array.from(arguments)); };
    });
    await open(page);
    await page.locator('#seed').fill('Secret unpublished headline');
    await page.locator('#tag').fill('Private label');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#download').click()]);
    expect(dl.suggestedFilename()).toBe('unblocked-secret-unpublished-headline-1920x1080.png');
    await page.locator('input[name="res"][value="2"]').check({ force: true });
    await expect(page.locator('#spec')).toHaveText('3840 × 2160 PNG');
    const [dl2] = await Promise.all([page.waitForEvent('download'), page.locator('#download').click()]);
    expect(dl2.suggestedFilename()).toBe('unblocked-secret-unpublished-headline-1920x1080@2x.png');
    const png = fs.readFileSync(await dl2.path());
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([3840, 2160]);
    await page.locator('input[name="style"][value="v1"]').check({ force: true });
    await Promise.all([page.waitForEvent('download'), page.locator('#download').click()]);
    await page.waitForTimeout(100);
    const events = await page.evaluate(() => window.__events.filter((e) => e[0] === 'event').map((e) => e[1]));
    expect(events.map((e) => e.name)).toEqual(['unblocked_play', 'unblocked_download', 'unblocked_download', 'unblocked_style', 'unblocked_download']);
    for (const e of events) {
      expect(['v1', 'v2']).toContain(e.data.style);
      for (const v of Object.values(e.data)) expect(['string', 'number', 'boolean']).toContain(typeof v);
    }
    const sent = JSON.stringify(events);
    expect(sent).not.toMatch(/Secret|Private/i);
  });

  test('v1 regression: Bars paints the same bytes as the page that shipped it', async ({ page }) => {
    let base;
    try { base = execFileSync('git', ['show', `${V1_BASE}:unblocked.html`], { encoding: 'utf8' }); } catch { base = null; }
    test.skip(!base, `needs git history for ${V1_BASE}`);
    await page.route('**/unblocked-v1-base*', (route) => route.fulfill({ contentType: 'text/html', body: base }));
    const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50))));
    const pixels = () => page.evaluate(async () => {
      const a = document.getElementById('art');
      const d = a.getContext('2d').getImageData(0, 0, a.width, a.height).data;
      const h = await crypto.subtle.digest('SHA-256', d);
      return [a.width, a.height, Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, '0')).join(''), a.toDataURL()];
    });
    const cases = ['', '?seed=hello', '?seed=Decide%20slow&clusters=4&scale=1.3&darkness=0.65', '?n=7', '?seed=x&n=12&clusters=6&scale=3.6',
      '?clusters=1&darkness=1', '?seed=Caf%C3%A9%20d%C3%A9j%C3%A0%20vu&scale=0.6'];
    const seen = new Set();
    for (const q of cases) {
      await page.goto('/unblocked-v1-base' + q);
      await settle();
      const old = await pixels();
      // A bare link opened v1 then and opens Braille now, so it is compared as style=v1.
      await open(page, q ? q : '?style=v1');
      const now = await pixels();
      expect(now.slice(0, 3), `pixels for "${q}"`).toEqual(old.slice(0, 3));
      expect(now[3] === old[3], `PNG bytes for "${q}"`).toBe(true);
      seen.add(old[2]);
    }
    // Every case painted something of its own: two blank canvases would also match.
    expect(seen.size).toBe(cases.length);
    // And Bars sits on the page as it did: same banner box at phone,
    // tablet and desktop widths, never pinned.
    for (const [w, h] of [[375, 812], [768, 1024], [1440, 900]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.goto('/unblocked-v1-base?seed=hello');
      await settle();
      const was = await page.evaluate(() => { const r = document.getElementById('art').getBoundingClientRect(); return [r.width, r.height]; });
      await open(page, '?seed=hello');
      const box = await page.evaluate(() => { const r = document.getElementById('art').getBoundingClientRect(); return [r.width, r.height, window.getComputedStyle(document.querySelector('.stage')).position]; });
      expect(box.slice(0, 2), `banner box at ${w}x${h}`).toEqual(was);
      expect(box[2]).not.toBe('sticky');
    }
  });
});
