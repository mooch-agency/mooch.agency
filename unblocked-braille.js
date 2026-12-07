/* Unblocked v2, "Braille": the generator behind /unblocked's default style.
   F4-01 "Original, centred", picked by Tahi on 1 Dec 2026. The rule it
   implements is written up in Notion (Unblocked v2 generator rule, F4-01).

   In one breath:
   1. Art first. The headline's letters are spelled in six-dot braille along
      3 staggered tracks that bleed off both sides. Raised dots are solid ink,
      unraised positions are faint rings, and a space is a whole empty cell
      (six rings). The art is complete before any text exists.
   2. One design at every size. The art is an infinite strip of cells laid
      out from the frame centre in units of s = H / 540, so the height sets
      the scale and the width only reveals more or fewer cells either side.
      The seed picks the centre letter, the anchor and the ground; nothing
      the seed decides depends on the frame.
   3. Text second. The headline is set once, in design units, on the
      narrowest preset shape (Instagram, 4:5) and reused at every size: its
      size, line breaks and plate are an exact scale of that reference, and
      a wider frame only shows more cells either side. It sits on a solid
      plate in the ground colour, its ink centred on the frame on both axes.
      Plates (and the corner chips) snap to whole cells, so no letter is
      ever half hidden, and the lattice is mirror symmetric about the frame
      centre, so the plate is too: the gap from the words to the nearest dot
      is the same left and right, above and below.

   Layout (art, type fit, plates) is pure: it takes a text measurer and
   returns numbers. draw() is the only function that touches a canvas.
   Classic script like state.js: it sets window.UnblockedBraille in the page
   and module.exports under node, so scripts/unblocked-braille.test.mjs can
   test the geometry without a browser. */
(function () {
  'use strict';

  /* ── Seeded randomness ─────────────────────────────────────────────────
     v1's dual hash and sfc32, warmed up 20 draws the same way. Every draw
     happens before anything about the frame is known, so the same seed
     consumes the same numbers at any size. */
  function hash(s) {
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return [h1 >>> 0, h2 >>> 0];
  }
  function rng(seed) {
    var h = hash(seed), a = h[0], b = h[1], c = h[0] ^ 0x12345678, d = h[1] ^ 0x9abcdef0;
    function next() {
      a |= 0; b |= 0; c |= 0; d |= 0;
      var t = (a + b | 0) + d | 0;
      d = d + 1 | 0;
      a = b ^ b >>> 9;
      b = c + (c << 3) | 0;
      c = (c << 21 | c >>> 11);
      c = c + t | 0;
      return (t >>> 0) / 4294967296;
    }
    for (var i = 0; i < 20; i++) next();
    return next;
  }
  function mod(a, n) { return ((a % n) + n) % n; }
  // Mark geometry, from design units (the 540-tall board) to pixels at
  // height H, snapped to 2^-20 of the height. H times that fraction is
  // exact in binary, so a wider frame moves every mark by exactly a whole
  // number of pixels, and a frame twice as tall puts every mark at exactly
  // twice the position: the browser then rasterises them identically, with
  // no float rounding to nudge an antialiased edge by a level.
  function px(units, H) { return H * Math.round(units / UNIT_H * 1048576) / 1048576; }
  function q64(v) { return Math.round(v * 64) / 64; }

  /* ── Proportions, in units of s = H / 540 ──────────────────────────────
     At 960 x 540 these are the F4-01 board. The three track centres sit at
     H/2 - 200, H/2 and H/2 + 200, so the outermost dot edge is 265.6 from the
     centre and the rows fill the height with the same margin top and bottom. */
  var UNIT_H = 540;
  var DOT_R = 17;        // dot radius
  var DOT_PITCH = 48;    // between dot centres, across and down a cell
  var CELL_PITCH = 150;  // between cell centres along a track
  var TRACK_GAP = 200;   // between track centres
  var RING_W = 1.2;      // ring stroke, drawn inside the dot's edge so a ring and a dot have the same outline
  var RING_ALPHA = 0.3;
  var AIR = 2;           // between a plate edge and any dot it leaves visible
  // The headline is set on a reference frame, one per family of shapes
  // (see reference() below): Instagram's 4:5 for upright and square frames,
  // 16:9 (LinkedIn, Substack) for landscape ones, which start at 5:4.
  var REF_ASPECT = 0.8, LANDSCAPE_ASPECT = 16 / 9, LANDSCAPE_FROM = 1.25;
  var STRIP = 600;       // how far past the reference's edges the headline's plate may look, in u

  // Six-dot braille, dots 1-2-3 down the left column and 4-5-6 down the right.
  var BRAILLE = {
    a: '1', b: '12', c: '14', d: '145', e: '15', f: '124', g: '1245', h: '125', i: '24',
    j: '245', k: '13', l: '123', m: '134', n: '1345', o: '135', p: '1234', q: '12345',
    r: '1235', s: '234', t: '2345', u: '136', v: '1236', w: '2456', x: '1346', y: '13456', z: '1356'
  };

  /* ── Palette ───────────────────────────────────────────────────────────
     Banner colours are part of the art, like v1's grey ramp, so they live
     here with the generator rather than in tokens.css: a PNG must never
     change because a page stylesheet did. The four washes are the site's
     category hues (--cat-* in tokens.css), deepened so dots read on them. */
  var INK = '#1d1d1f', PAPER = '#ffffff', BLACK = '#000000';
  var GROUNDS = {
    purple: { name: 'Purple', bg: 'hsl(270, 38%, 85%)' },
    beige: { name: 'Orangey beige', bg: 'hsl(35, 62%, 82%)' },
    teal: { name: 'Teal', bg: 'hsl(200, 45%, 82%)' },
    blue: { name: 'Blue', bg: 'hsl(220, 45%, 84%)' },
    white: { name: 'White', bg: PAPER },
    black: { name: 'Black', bg: BLACK }
  };
  var GROUND_KEYS = ['purple', 'beige', 'teal', 'blue', 'white', 'black'];
  // The seed's first draw picks a wash: floor(R() * 4) indexes this list.
  // The order is the prototype's, so a headline keeps the ground it had there.
  var SEED_WASHES = ['blue', 'purple', 'beige', 'teal'];

  function rgbOf(c) {
    if (c[0] === '#') {
      var n = parseInt(c.slice(1), 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    var m = c.match(/hsl\(\s*([\d.]+),\s*([\d.]+)%,\s*([\d.]+)%/);
    var h = +m[1] / 360, s = +m[2] / 100, l = +m[3] / 100;
    var q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    function t(x) {
      if (x < 0) x += 1;
      if (x > 1) x -= 1;
      return x < 1 / 6 ? p + (q - p) * 6 * x : x < 1 / 2 ? q : x < 2 / 3 ? p + (q - p) * (2 / 3 - x) * 6 : p;
    }
    return [t(h + 1 / 3) * 255, t(h) * 255, t(h - 1 / 3) * 255].map(Math.round);
  }
  function luminance(rgb) {
    var a = rgb.map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
  }
  // WCAG contrast of two colours, each a CSS string or an [r, g, b] triple.
  function contrast(a, b) {
    var x = luminance(Array.isArray(a) ? a : rgbOf(a)), y = luminance(Array.isArray(b) ? b : rgbOf(b));
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }
  function inkOn(bg) { return contrast(INK, bg) >= contrast(PAPER, bg) ? INK : PAPER; }

  // Every colour a banner uses, from its ground. Black inverts the marks.
  function colours(groundKey) {
    var bg = GROUNDS[groundKey].bg, chip = inkOn(bg);
    return { bg: bg, mark: groundKey === 'black' ? PAPER : INK, head: chip === INK ? BLACK : PAPER, chip: chip };
  }

  /* ── Sizes ── */
  var PRESETS = [
    { key: 'linkedin', name: 'LinkedIn', w: 1920, h: 1080 },
    { key: 'substack', name: 'Substack', w: 1456, h: 816 },
    { key: 'x', name: 'X Articles', w: 2000, h: 800 },
    { key: 'square', name: 'Square', w: 1080, h: 1080 },
    { key: 'instagram', name: 'Instagram post', w: 1080, h: 1350 }
  ];
  var MIN_SIDE = 320, MAX_SIDE = 4000;

  /* ── Seed ──────────────────────────────────────────────────────────────
     The seed is the headline as typed, whitespace collapsed and any closing
     full stop dropped, so "Decide slow" and "Decide slow." make the same
     banner. The art spells its letters only: accents are folded to their
     base letter, everything that is not a-z or a space is dropped, and a
     headline with no letters at all ("2026") spells mooch. */
  function seedOf(headline) {
    return String(headline == null ? '' : headline).replace(/\s+/g, ' ').trim().replace(/\.+$/, '').trim() || 'Mooch';
  }
  function lettersOf(seed) {
    var t = String(seed).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim();
    return t || 'mooch';
  }

  /* ── The art ───────────────────────────────────────────────────────────
     Four seeded draws, in this order, and nothing else:
       1. the ground (one of the four washes),
       2. which letter of the headline sits in the middle track's centre cell,
       3. the anchor: a cell centred on the frame centre, or a gutter,
       4. how far the outer tracks are shifted along the text from the middle.
     Track t's cell k holds loop[start + k + (t - 1) * shift], where loop is
     the letters plus one space, so repeats read "mooch mooch". Cell k of the
     middle track is centred at cx + (k + anchor) * cell pitch, and the outer
     tracks sit half a cell along. With the anchor at 0 or 0.5 every column is
     mirrored about cx on all three tracks, which is what makes the gaps
     either side of the words equal. Rows are at cy + (t - 1) * 200 + {-48, 0,
     48}, mirrored about cy. Only cells that reach the frame are listed. */
  function art(seed, W, H) {
    var s = H / UNIT_H, R = rng(seed);
    var ground = SEED_WASHES[Math.floor(R() * 4)];
    var letters = lettersOf(seed), loop = letters + ' ', n = loop.length, at = [];
    for (var i = 0; i < n; i++) if (loop[i] !== ' ') at.push(i);
    var start = at[Math.floor(R() * at.length)];
    var anchor = R() < 0.5 ? 0 : 0.5;
    var shift = 1 + Math.floor(R() * (n - 1));

    var cx = W / 2, cy = H / 2, r = px(DOT_R, H), dp = DOT_PITCH * s, cp = CELL_PITCH * s;
    var reach = dp / 2 + r, cells = [], marks = [];
    for (var t = 0; t < 3; t++) {
      var phase = t === 1 ? anchor : anchor + 0.5, ty = cy + px((t - 1) * TRACK_GAP, H);
      var k0 = Math.floor((-cx - reach) / cp - phase), k1 = Math.ceil((W - cx + reach) / cp - phase);
      for (var k = k0; k <= k1; k++) {
        var off = (k + phase) * CELL_PITCH, x = cx + px(off, H);
        if (x + reach <= 0 || x - reach >= W) continue;
        var ch = loop[mod(start + k + (t - 1) * shift, n)], code = BRAILLE[ch] || '';
        var cell = { x: x, y: ty, ch: ch };
        cells.push(cell);
        for (var dot = 1; dot <= 6; dot++) {
          var mx = cx + px(off + (dot > 3 ? DOT_PITCH : -DOT_PITCH) / 2, H);
          var my = cy + px((t - 1) * TRACK_GAP + ((dot - 1) % 3 - 1) * DOT_PITCH, H);
          if (mx + r <= 0 || mx - r >= W) continue;
          marks.push({ x: mx, y: my, raised: code.indexOf(String(dot)) >= 0 });
        }
      }
    }
    return {
      W: W, H: H, s: s, cx: cx, cy: cy, r: r, ring: px(RING_W, H), dp: dp, cp: cp,
      seed: seed, letters: letters, start: start, anchor: anchor, shift: shift, seedGround: ground,
      cells: cells, marks: marks
    };
  }

  /* ── Type ──────────────────────────────────────────────────────────────
     Instrument Serif headline, last word italic and closed by a full stop
     (unless it already ends on punctuation), curly quotes. Sizes are in
     design units (u, a 540-tall board): at most 104u, shrinking to a floor
     of 76u (the 27 Nov review's range; at 76u a capital is still about two
     dots tall) before it wraps, and never below 20u before a long word is
     cut. designText() below sets all of it once. */
  var SERIF = '"Unblocked Serif", "Instrument Serif", "Times New Roman", serif';
  var MONO = '"Unblocked Mono", "IBM Plex Mono", ui-monospace, monospace';
  var HEAD_MAX = 104, HEAD_FLOOR = 76, HEAD_MIN = 20, HEAD_LINES = 3, HEAD_LINES_MAX = 5;
  var HEAD_LH = 1.02, HEAD_LS = -0.02;
  var MAX_WORDS = 14, MAX_WORD = 22, MAX_LABEL = 17;
  var PAD_X = 0.55, PAD_Y = 0.32, PAD_X_MIN = 0.3, PAD_Y_MIN = 0.18; // plate padding, in ems

  function font(style, size, family) { return style + ' 400 ' + size + 'px ' + family; }
  function chars(t) { return Array.from(t); }

  /* A measurer over a canvas context. Layout asks it for four things:
     advance widths, the font's ascent and descent (CSS line boxes), and
     two measured on rendered pixels: where a line's ink starts and ends,
     and how tall a capital H is. Those two are read off a scratch canvas
     rather than measureText's boxes, because what the eye centres is the
     drawn ink, and Chrome's text antialiasing sits about half a pixel
     outside the outline measureText reports. Edges are read to a fraction
     of a pixel from coverage (an edge pixel 30% inked puts the edge 0.3px
     into it). The node tests pass a fake with the same four methods. */
  function measurer(ctx) {
    var doc = ctx.canvas && ctx.canvas.ownerDocument, sheet = null;
    function scratch(w, h) {
      if (!sheet) sheet = doc.createElement('canvas').getContext('2d', { willReadFrequently: true });
      sheet.canvas.width = w;
      sheet.canvas.height = h;
      sheet.fillStyle = BLACK;
      sheet.textBaseline = 'alphabetic';
      return sheet;
    }
    // Inked extent of the alpha channel: per row (or column) the first and
    // last pixel above a whisker of coverage, refined by that pixel's own coverage.
    function edges(sx, w, h, across) {
      var d = sx.getImageData(0, 0, w, h).data, lo = Infinity, hi = -Infinity, n = across ? h : w, m = across ? w : h;
      for (var a = 0; a < n; a++) {
        var first = -1, last = -1;
        for (var b = 0; b < m; b++) {
          if (d[((across ? a * w + b : b * w + a) * 4) + 3] > 5) { if (first < 0) first = b; last = b; }
        }
        if (first < 0) continue;
        lo = Math.min(lo, first + 1 - d[((across ? a * w + first : first * w + a) * 4) + 3] / 255);
        hi = Math.max(hi, last + d[((across ? a * w + last : last * w + a) * 4) + 3] / 255);
      }
      return { lo: lo, hi: hi };
    }
    var M = {
      width: function (text, f) { ctx.font = f; return ctx.measureText(text).width; },
      box: function (f) {
        ctx.font = f;
        var m = ctx.measureText('Hg'), a = m.fontBoundingBoxAscent, d = m.fontBoundingBoxDescent;
        if (!(a > 0)) { a = m.actualBoundingBoxAscent * 1.1; d = m.actualBoundingBoxDescent * 1.4; }
        return { ascent: a, descent: d };
      },
      // runs: [{ t, f, ls, x }], set from x = phase on one baseline, as
      // draw() sets them. phase is the line's fractional pixel position:
      // glyphs land on a sub-pixel grid (colour emoji on whole pixels), so
      // ink is measured where it will be drawn.
      inkSpan: function (runs, size, phase) {
        var pad = Math.ceil(size), adv = 0, at = pad + (phase || 0);
        runs.forEach(function (r) { adv = Math.max(adv, r.x + spacedWidth(M, r.t, r.f, r.ls)); });
        var w = Math.ceil(adv) + 2 * pad + 1, h = Math.ceil(2 * size) + 2, base = Math.ceil(1.4 * size), sx = scratch(w, h);
        runs.forEach(function (r) { drawSpaced(sx, M, r.t, at + r.x, base, r.f, r.ls); });
        var e = edges(sx, w, h, true);
        return e.lo > e.hi ? { left: 0, right: 0 } : { left: e.lo - at, right: e.hi - at };
      },
      capHeight: function (f, size) {
        var w = Math.ceil(2 * size), h = Math.ceil(2 * size), base = Math.ceil(1.5 * size), sx = scratch(w, h);
        sx.font = f;
        sx.fillText('H', Math.ceil(size / 4), base);
        var e = edges(sx, w, h, false);
        return e.lo > e.hi ? 0.7 * size : base - e.lo;
      }
    };
    return M;
  }

  // Letter-spacing by hand, from prefix widths so kerning survives: every
  // browser that draws a canvas gets the same advances. Width counts the
  // trailing spacing, as CSS does.
  function spacedWidth(M, t, f, ls) { return t ? M.width(t, f) + chars(t).length * ls : 0; }
  // Where glyph i starts: the width of the text up to and including it,
  // less its own width. That carries the kern between glyph i - 1 and glyph
  // i onto glyph i. (Until 7 Dec this was the width of the text before it,
  // which leaves that kern out, so each kern landed one glyph late: after a
  // capital W, whose kern to "e" is -6.2% of the size, the first e of "Week"
  // sat 12px right at 208px, against the second. Tahi: "why are the es like
  // this".)
  function glyphX(M, cs, i, f, ls) {
    return (i ? M.width(cs.slice(0, i + 1).join(''), f) - M.width(cs[i], f) : 0) + i * ls;
  }

  function smartQuotes(s) {
    return s.replace(/\.\.\./g, '…')
      .replace(/(^|[\s([{-])"/g, '$1“').replace(/"/g, '”')
      .replace(/(^|[\s([{-])'/g, '$1‘').replace(/'/g, '’');
  }
  // The headline as words: smart punctuation, a headline over 14 words cut
  // there with an ellipsis, and the closing full stop decided. Words over
  // 22 characters are cut only when `cut` is set, which designText() does
  // only if the headline would otherwise go below HEAD_MIN: a long word
  // shrinks first.
  function headlineWords(headline, cut) {
    var str = smartQuotes(String(headline == null ? '' : headline)).replace(/\s+/g, ' ').trim() || 'Mooch';
    var words = str.split(' ');
    if (cut) {
      words = words.map(function (w) {
        var c = chars(w);
        return c.length > MAX_WORD ? c.slice(0, MAX_WORD - 1).join('') + '…' : w;
      });
    }
    if (words.length > MAX_WORDS) {
      words = words.slice(0, MAX_WORDS);
      words[MAX_WORDS - 1] = words[MAX_WORDS - 1].replace(/[,;:.]+$/, '') + '…';
    }
    // Chinese and Japanese close on their own full stop, not a Latin one.
    var end = words[words.length - 1];
    var stop = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u.test(end) ? '。' : /[\p{L}\p{N}]$/u.test(end) ? '.' : '';
    return { words: words, stop: stop };
  }

  // Balanced line breaks into n lines: the narrowest widest line, and on a
  // near tie the evener set. With n > 1 the last line always has 2+ words.
  // A line that is one short word (four characters or fewer, like "Last"
  // in "Last / week in / AI #020.") is a weak break, used only when no
  // other break exists.
  function breakLines(words, n, widthOf) {
    var N = words.length;
    if (n > N || (n > 1 && N < n + 1)) return null;
    function search(strict) {
      var best = null;
      (function walk(cuts, from, left) {
        if (left === 1) {
          if (n > 1 && N - from < 2) return;
          var c = cuts.concat([from, N]), m = 0, v = 0, i;
          if (strict && n > 1) {
            for (i = 0; i < c.length - 2; i++) if (c[i + 1] - c[i] === 1 && chars(words[c[i]]).length <= 4) return;
          }
          for (i = 0; i < c.length - 1; i++) m = Math.max(m, widthOf(c[i], c[i + 1]));
          for (i = 0; i < c.length - 1; i++) v += Math.pow(m - widthOf(c[i], c[i + 1]), 2);
          if (!best || m < best.m - 1 || (m < best.m + 1 && v < best.v)) best = { m: m, v: v, c: c, weak: !strict };
          return;
        }
        for (var j = from + 1; j <= N - left + 1; j++) walk(cuts.concat([from]), j, left - 1);
      })([], 0, n);
      return best;
    }
    return search(true) || search(false);
  }

  // Ink extents of one headline line relative to its start x, with the
  // roman part and the italic last word placed exactly as draw() places them.
  function lineInk(ln, size, M, phase) {
    var ls = HEAD_LS * size, fN = font('normal', size, SERIF), wr = q64(spacedWidth(M, ln.t, fN, ls));
    var k = M.inkSpan([{ t: ln.t, f: fN, ls: ls, x: 0 }, { t: ln.e, f: font('italic', size, SERIF), ls: ls, x: wr }], size, phase);
    return { wr: wr, left: k.left, right: k.right };
  }

  /* ── Plates ────────────────────────────────────────────────────────────
     A plate edge may never cross a dot or ring: each edge moves to the
     nearest gap, in or out, but never closer to the words than a padding
     floor. Obstacles are boxes around each mark, grown by AIR. */

  // The edge position nearest `want` that is at or beyond `floor` (outward
  // is dir: +1 for right and bottom edges, -1 for left and top), no further
  // out than `most` if given, and outside every open interval in `blocked`.
  // Ties go outward. Null if there is none.
  function clearOf(want, floor, blocked, dir, most) {
    var w = want * dir, f = floor * dir, cap = most == null ? Infinity : most * dir;
    var iv = blocked.map(function (b) { return dir > 0 ? b : [-b[1], -b[0]]; });
    var cands = [w, f], best = null;
    iv.forEach(function (b) { cands.push(b[0], b[1]); });
    cands.forEach(function (e) {
      if (e < f - 1e-9 || e > cap + 1e-9) return;
      if (iv.some(function (b) { return e > b[0] + 1e-9 && e < b[1] - 1e-9; })) return;
      var d = Math.abs(e - w), bd = best === null ? Infinity : Math.abs(best - w);
      if (d < bd - 1e-9 || (Math.abs(d - bd) <= 1e-9 && e > best)) best = e;
    });
    return best === null ? null : best * dir;
  }
  // Fold a span along the centre line: where an edge at distance d from the
  // centre would cross it, on either side.
  function fold(a, b) {
    if (a < 0 && b > 0) return [0, Math.max(-a, b)];
    return a >= 0 ? [a, b] : [-b, -a];
  }
  function markBoxes(A, ox, oy) {
    var R = A.r + AIR * A.s;
    return A.marks.map(function (m) { return { x0: m.x - ox - R, x1: m.x - ox + R, y0: m.y - oy - R, y1: m.y - oy + R }; });
  }
  // Whole cells (two columns, three rows) as obstacles: edges then land
  // only in the gutters between cells and the gaps between tracks. The
  // hundredth of a pixel covers the snapping of dot positions (see px()).
  function cellBoxes(A, ox, oy) {
    var hx = A.dp / 2 + A.r + AIR * A.s + 0.01, hy = A.dp + A.r + AIR * A.s + 0.01;
    return A.cells.map(function (c) { return { x0: c.x - ox - hx, x1: c.x - ox + hx, y0: c.y - oy - hy, y1: c.y - oy + hy }; });
  }

  // Signed distance from (x, y) to a rounded box (negative inside).
  function sdBox(x, y, z) {
    var hx = (z.x1 - z.x0) / 2 - z.r, hy = (z.y1 - z.y0) / 2 - z.r;
    var qx = Math.abs(x - (z.x0 + z.x1) / 2) - hx, qy = Math.abs(y - (z.y0 + z.y1) / 2) - hy;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - z.r;
  }
  // Marks a box would cut: neither fully covered nor fully clear (with AIR).
  function cutMarks(z, A) {
    var R = A.r + AIR * A.s - 1e-6;
    return A.marks.filter(function (m) { var d = sdBox(m.x, m.y, z); return d > -R && d < R; });
  }

  // A plate mirror symmetric about the centre: half-width hw and
  // half-height hh, each chosen against both sides at once and kept within
  // `most`. Boxes are relative to the centre.
  function settleSymmetric(boxes, want, floor, most) {
    var hw = want.hw, hh = want.hh;
    for (var it = 0; it < 16; it++) {
      var nhw = clearOf(want.hw, floor.hw, boxes.filter(function (o) { return o.y0 < hh && o.y1 > -hh; })
        .map(function (o) { return fold(o.x0, o.x1); }), 1, most.hw);
      if (nhw === null) return null;
      var nhh = clearOf(want.hh, floor.hh, boxes.filter(function (o) { return o.x0 < nhw && o.x1 > -nhw; })
        .map(function (o) { return fold(o.y0, o.y1); }), 1, most.hh);
      if (nhh === null) return null;
      if (nhw === hw && nhh === hh) return { hw: hw, hh: hh };
      hw = nhw; hh = nhh;
    }
    return null;
  }
  // Last resort: grow outward to the next gap until nothing is cut.
  function growSymmetric(boxes, hw, hh) {
    for (var moved = true; moved;) {
      moved = false;
      boxes.forEach(function (o) {
        var f;
        if (o.y0 < hh && o.y1 > -hh && hw > (f = fold(o.x0, o.x1))[0] && hw < f[1]) { hw = f[1]; moved = true; }
        if (o.x0 < hw && o.x1 > -hw && hh > (f = fold(o.y0, o.y1))[0] && hh < f[1]) { hh = f[1]; moved = true; }
      });
    }
    return { hw: hw, hh: hh };
  }

  // A corner chip: each edge to its nearest gutter, no symmetry needed.
  // Chips snap to whole cells, like the headline plate: a cell with some of
  // its dots hidden reads as a different letter. The chip may grow well past
  // its words (over a whole track, or off the frame edge); the words stay
  // where they were set, inside the frame margins.
  function solveChip(A, want, floor) {
    var boxes = cellBoxes(A, 0, 0), z = { x0: want.x0, x1: want.x1, y0: want.y0, y1: want.y1, r: 0 };
    for (var it = 0; it < 16; it++) {
      var ix = boxes.filter(function (o) { return o.y0 < z.y1 && o.y1 > z.y0; }).map(function (o) { return [o.x0, o.x1]; });
      var x0 = clearOf(want.x0, floor.x0, ix, -1), x1 = clearOf(want.x1, floor.x1, ix, 1);
      if (x0 === null || x1 === null) break;
      var iy = boxes.filter(function (o) { return o.x0 < x1 && o.x1 > x0; }).map(function (o) { return [o.y0, o.y1]; });
      var y0 = clearOf(want.y0, floor.y0, iy, -1), y1 = clearOf(want.y1, floor.y1, iy, 1);
      if (y0 === null || y1 === null) break;
      var same = x0 === z.x0 && x1 === z.x1 && y0 === z.y0 && y1 === z.y1;
      z = { x0: x0, x1: x1, y0: y0, y1: y1, r: 0 };
      if (same) break;
    }
    if (!cutMarks(z, A).length) return z;
    for (var moved = true; moved;) {
      moved = false;
      boxes.forEach(function (o) {
        if (o.y0 < z.y1 && o.y1 > z.y0) {
          if (z.x0 > o.x0 && z.x0 < o.x1) { z.x0 = o.x0; moved = true; }
          if (z.x1 > o.x0 && z.x1 < o.x1) { z.x1 = o.x1; moved = true; }
        }
        if (o.x0 < z.x1 && o.x1 > z.x0) {
          if (z.y0 > o.y0 && z.y0 < o.y1) { z.y0 = o.y0; moved = true; }
          if (z.y1 > o.y0 && z.y1 < o.y1) { z.y1 = o.y1; moved = true; }
        }
      });
    }
    z.fallback = true;
    return z;
  }
  // With straight edges in gaps, only a rounded corner can still cut a dot.
  // Ease the radius off until it does not (0 is always clean).
  function settleRadius(z, r, A) {
    r = Math.min(r, (z.x1 - z.x0) / 2, (z.y1 - z.y0) / 2);
    while (r > 0 && cutMarks({ x0: z.x0, x1: z.x1, y0: z.y0, y1: z.y1, r: r }, A).length) r = Math.max(0, r - 1);
    z.r = r;
    return z;
  }

  /* ── The headline, set once in design units ────────────────────────────
     One design per family of shapes (Tahi, 4 Dec 2026; two families since
     7 Dec): the headline's size, its line breaks and its plate are set on a
     reference frame and reused unchanged at every size in the family,
     scaled by s. A wider frame only shows more cells either side.
       - Upright and square frames (narrower than 5:4) use Instagram's 4:5,
         432 x 540u. Square and Instagram are crops of it.
       - Landscape frames (5:4 and wider) use 16:9, 960 x 540u, the
         narrowest landscape preset: LinkedIn and Substack are 16:9, X
         Articles (5:2) a crop. So short headlines get the room for one line.
       - A frame narrower than its family's shape (under 4:5, or between 5:4
         and 16:9) is its own reference, so the words fit it.
     The step between families is at 5:4: a frame just narrower is set on
     4:5, one just wider on its own width, about 675u.
     On the reference:
       - the words fit its width, 0.3em clear of each edge;
       - the words breathe (Tahi, 7 Dec: "why so bunched and tight"): the
         nearest visible dot beside them is at least as far from their ink
         as the dots above and below are from their cap and baseline. The
         plate covers whole cells out to that distance, past the reference
         frame if it must, so on Square and Instagram a wide headline's
         plate covers the middle row. (Until 7 Dec the plate had to keep a dot
         column inside the 4:5 frame, which capped it at the innermost
         gutter: "Last Week in AI #021" got 107px on LinkedIn, two lines,
         19u from the dots beside it against 89u above and below.)
       - on landscape frames the plate leaves at least one whole dot column
         of the middle track visible either side, inside the reference frame
         (Tahi, 7 Dec: "keep the dots"), and the words shrink, then wrap,
         to keep both that and their air;
       - the plate stays inside the middle track (off the top and bottom
         ones) unless the lines cannot otherwise reach the floor;
       - the size is the largest that allows, up to 104u: one line shrinks to
         the 76u floor first, then 2 or 3 balanced lines (fewest first, no
         orphan, no weak break) are tried the same way;
       - if nothing fits at the floor, the biggest size below it wins (up to
         5 lines), and only below 20u are words over 22 characters cut.
     Ink widths are measured once at 100px and scaled, so nothing here
     depends on the frame's pixel size. Sizes step in half units. */
  // The reference a frame's headline is set on: its family's shape, or the
  // frame itself if it is narrower than that shape. ownWidth marks the
  // latter, and tall the frames narrower than 4:5, the only ones where the
  // plate may cover the outer tracks.
  function reference(W, H) {
    var aspect = W / H, family = aspect >= LANDSCAPE_FROM - 1e-9 ? LANDSCAPE_ASPECT : REF_ASPECT;
    var refAspect = Math.min(family, aspect);
    return { family: family === LANDSCAPE_ASPECT ? 'landscape' : 'upright', aspect: refAspect, refW: refAspect * UNIT_H,
      ownWidth: aspect < family - 1e-9, tall: aspect < REF_ASPECT - 1e-9, keepCell: family === LANDSCAPE_ASPECT };
  }

  function designText(seed, headline, ref, M) {
    var refW = ref.refW;
    // The reference's own lattice, run on past its edges: the plate may
    // reach beyond the reference frame, and the dots there are the ones a
    // wider frame in the family shows beside the words. Positions about the centre do not
    // depend on the frame, so this is the same lattice every preset crops.
    var R = art(seed, refW + 2 * STRIP, UNIT_H), ls = HEAD_LS * 100;
    var fN = font('normal', 100, SERIF), fI = font('italic', 100, SERIF), fb = M.box(fN), cap = M.capHeight(fN, 100);
    // Whole cells as obstacles, and the middle track's cells folded about
    // the centre: [inner edge, outer edge] of each, AIR included.
    var cells = cellBoxes(R, R.cx, R.cy);
    var middle = cells.filter(function (o) { return o.y0 < 0 && o.y1 > 0; }).map(function (o) { return fold(o.x0, o.x1); });
    // The band the plate keeps to, and the edge of the outer tracks' nearest
    // dots, both measured from the centre.
    var OUTER = TRACK_GAP - DOT_PITCH - DOT_R, HH = OUTER - AIR;
    // Landscape banners keep their dots (Tahi, 7 Dec): at least one whole
    // dot column of the middle track stays visible either side of the
    // plate, inside the reference frame. The plate covers whole cells, so
    // it stops at the inner edge of the outermost middle cell whose inner
    // column sits wholly inside the frame (its outer column may run off the
    // edge, as at 4:5).
    var keep = Infinity;
    if (ref.keepCell) {
      middle.forEach(function (b) {
        var innerColumnOut = b[0] + AIR + 0.01 + 2 * R.r;
        if (b[0] > 0 && innerColumnOut <= refW / 2) keep = keep === Infinity ? b[0] : Math.max(keep, b[0]);
      });
    }
    function box(p) { return { x0: R.cx - p.hw, x1: R.cx + p.hw, y0: R.cy - p.hh, y1: R.cy + p.hh, r: 0 }; }
    var tall = false;

    function attempt(cut, lowest) {
      var hw = headlineWords(headline, cut), words = hw.words, N = words.length, last = N - 1, cache = {};
      function parts(a, b) {
        var isLast = b === N;
        return { t: words.slice(a, isLast ? last : b).join(' ') + (isLast && last > a ? ' ' : ''), e: isLast ? words[last] + hw.stop : '' };
      }
      function widthOf(a, b) {
        var k = a + ',' + b;
        if (!(k in cache)) { var p = parts(a, b); cache[k] = spacedWidth(M, p.t, fN, ls) + spacedWidth(M, p.e, fI, ls); }
        return cache[k];
      }
      // n lines at 100px: the lines, the widest ink half-width, and the
      // half-height of the line boxes about the cap-to-baseline centre.
      function shape(n) {
        var b = breakLines(words, n, widthOf);
        if (!b) return null;
        var lines = [], half = 0;
        for (var i = 0; i < b.c.length - 1; i++) {
          var p = parts(b.c[i], b.c[i + 1]), wr = spacedWidth(M, p.t, fN, ls);
          var k = M.inkSpan([{ t: p.t, f: fN, ls: ls, x: 0 }, { t: p.e, f: fI, ls: ls, x: wr }], 100);
          half = Math.max(half, (k.right - k.left) / 2);
          lines.push({ t: p.t, e: p.e, words: b.c[i + 1] - b.c[i] });
        }
        var weak = b.weak && n > 1;
        var lh = 100 * HEAD_LH, b1 = (cap - (n - 1) * lh) / 2, top = b1 - ((lh - (fb.ascent + fb.descent)) / 2 + fb.ascent);
        // capHalf: half the span from the first cap top to the last baseline.
        return { lines: lines, half: half, halfH: Math.max(-top, top + n * lh), capHalf: (cap + (n - 1) * lh) / 2, weak: weak };
      }
      function plateAt(sh, z) {
        var k = z / 100, ink = sh.half * k;
        if (ink + PAD_X_MIN * z > refW / 2) return null;
        var hh = { want: sh.halfH * k + PAD_Y * z, floor: sh.halfH * k + PAD_Y_MIN * z };
        if (!tall && hh.floor > HH) return null;
        // Side air no less than the air above and below: every middle-row
        // cell with a dot nearer the ink than that is covered, whole.
        var air = tall ? PAD_X * z : Math.max(PAD_X * z, OUTER - sh.capHalf * k), cover = 0;
        middle.forEach(function (b) { if (b[0] + AIR + 0.01 < ink + air) cover = Math.max(cover, b[1]); });
        var floor = { hw: Math.max(ink + PAD_X_MIN * z, cover), hh: hh.floor };
        if (floor.hw > keep) return null;
        var want = { hw: Math.min(keep, Math.max(floor.hw, ink + PAD_X * z)), hh: hh.want };
        var p = settleSymmetric(cells, want, floor, { hw: keep, hh: tall ? Infinity : HH });
        return p && !cutMarks(box(p), R).length ? p : null;
      }
      function largest(sh, hi, lo) {
        for (var z = Math.floor(hi * 2) / 2; z >= lo; z -= 0.5) { var p = plateAt(sh, z); if (p) return { size: z, plate: p, lines: sh.lines }; }
        return null;
      }
      function ceiling(sh) {
        return Math.min(HEAD_MAX, Math.min(refW / 2, keep) / (sh.half / 100 + PAD_X_MIN), tall ? Infinity : HH / (sh.halfH / 100 + PAD_Y_MIN));
      }
      var shapes = [], n, r;
      for (n = 1; n <= HEAD_LINES_MAX; n++) shapes[n] = shape(n);
      // At the floor or above: fewest lines first, never a weak break.
      for (n = 1; n <= HEAD_LINES; n++) {
        if (shapes[n] && !shapes[n].weak && (r = largest(shapes[n], ceiling(shapes[n]), HEAD_FLOOR))) return r;
      }
      // Below it: the biggest size. A weak break wins only if it is at least
      // a quarter bigger than the best break that is not weak (in a very
      // narrow frame "Café / déjà vu." beats one line at half the size).
      var best = [null, null];
      [false, true].forEach(function (weak, w) {
        for (n = 1; n <= HEAD_LINES_MAX; n++) {
          var sh = shapes[n];
          if (!sh || sh.weak !== weak) continue;
          // Weak breaks were not tried above the floor, so they may go up to the top size.
          if ((r = largest(sh, Math.min(ceiling(sh), weak ? HEAD_MAX : HEAD_FLOOR - 0.5), lowest)) && (!best[w] || r.size > best[w].size)) best[w] = r;
        }
      });
      return best[1] && (!best[0] || best[1].size >= 1.25 * best[0].size) ? best[1] : best[0];
    }
    // Inside the middle track first. Only on a custom frame narrower than
    // 4:5, and only if that cannot reach the floor, may the plate cover the
    // outer tracks too: on the presets it never blanks the art. The first
    // to reach the floor wins, failing that whichever gives bigger words.
    var d = null;
    (ref.tall ? [false, true] : [false]).forEach(function (t) {
      if (d && d.size >= HEAD_FLOOR) return;
      tall = t;
      var got = attempt(false, HEAD_MIN) || attempt(true, HEAD_MIN) || attempt(true, 0.5);
      if (got && (!d || got.size > d.size)) d = got;
    });
    if (!d) {
      // A custom frame so narrow that no plate can snap inside it: one line
      // at HEAD_MIN on a plate grown out to the next gaps, wherever they are.
      var hw = headlineWords(headline, true), ws = hw.words, ln = {
        t: ws.slice(0, -1).join(' ') + (ws.length > 1 ? ' ' : ''), e: ws[ws.length - 1] + hw.stop, words: ws.length
      };
      var half = (spacedWidth(M, ln.t, fN, ls) + spacedWidth(M, ln.e, fI, ls)) * HEAD_MIN / 200;
      d = { size: HEAD_MIN, lines: [ln], fallback: true,
        plate: growSymmetric(markBoxes(R, R.cx, R.cy), half + PAD_X * HEAD_MIN, (cap / 100 + 2 * PAD_Y) * HEAD_MIN) };
    }
    // Corner radius from the prototype's padding, eased off wherever it would cut a dot.
    var z0 = box(d.plate), padW = PAD_X * d.size, pyE = (PAD_Y - 0.14) * d.size;
    settleRadius(z0, Math.round(Math.min(d.plate.hh, 0.9 * (padW + pyE + Math.sqrt(2 * padW * pyE)))), R);
    return { size: d.size, lines: d.lines, hw: d.plate.hw, hh: d.plate.hh, r: z0.r, fallback: !!d.fallback };
  }

  /* ── Layout: art plus text geometry, no drawing ────────────────────────
     inp: { headline, label, W, H, ground: 'seed' or a GROUNDS key, text }.
     M: a measurer. The text layer reads the art, never the other way. */
  function layout(inp, M) {
    var W = inp.W, H = inp.H, seed = seedOf(inp.headline), A = art(seed, W, H), s = A.s;
    var ground = inp.ground && GROUNDS[inp.ground] ? inp.ground : A.seedGround;
    var out = { W: W, H: H, s: s, seed: seed, art: A, ground: ground, groundFromSeed: !GROUNDS[inp.ground], colours: colours(ground), text: null };
    if (!inp.text) return out;

    // The headline: set once in design units, scaled by s.
    var D = designText(seed, inp.headline, reference(W, H), M);
    var cx = A.cx, cy = A.cy, size = D.size * s, lines = D.lines.map(function (l) { return { t: l.t, e: l.e, words: l.words }; });

    // Centre the words at this pixel size. Across: each line's drawn ink on
    // cx. Down: the first line's cap height to the last line's baseline on
    // cy. Browsers draw text on whole-pixel baselines, so baselines are
    // whole pixels, as near centre as that allows. Positions are kept to
    // 1/64 px, which is exact for the browser at any distance from the
    // canvas origin, so a wider frame moves the words by whole pixels only.
    var lh = size * HEAD_LH, n = lines.length, fN = font('normal', size, SERIF);
    var capH = M.capHeight(fN, size), drop = Math.round((n - 1) * lh), b1 = Math.round(cy - (drop - capH) / 2);
    lines.forEach(function (ln, i) {
      // Centre, then re-measure at the position found (glyphs land on a
      // sub-pixel grid, colour emoji on whole pixels) and keep whichever
      // candidate's own measurement sits nearest the centre.
      var best = null, x = cx;
      for (var pass = 0; pass < 3; pass++) {
        var k = lineInk(ln, size, M, x - Math.floor(x)), err = Math.abs(x + (k.left + k.right) / 2 - cx);
        if (pass && (!best || err < best.err)) best = { x: x, err: err, wr: k.wr };
        x = q64(cx - (k.left + k.right) / 2);
      }
      ln.x = best.x;
      ln.wr = best.wr;
      ln.y = b1 + Math.round(i * lh);
    });
    var plate = { x0: cx - D.hw * s, x1: cx + D.hw * s, y0: cy - D.hh * s, y1: cy + D.hh * s, r: D.r * s, fallback: D.fallback };

    // Corner chips scale with height, capped by width so narrow frames keep
    // room. Their words sit at fixed corner positions inside the frame
    // margins; the chip behind them grows out to whole cells.
    var cs = Math.min(s, W / 600), C0 = 26 * cs, chipH = 48 * cs, padX = 18 * cs, monoSize = 24 * cs, padY = 10 * cs, lineH = 28 * cs;
    var fMono = font('normal', monoSize, MONO);
    var label = String(inp.label == null ? '' : inp.label).replace(/\s+/g, ' ').trim();
    if (chars(label).length > MAX_LABEL) label = chars(label).slice(0, MAX_LABEL - 1).join('') + '…';
    label = label.toUpperCase();
    var labelW = label ? 28 * cs + 14 * cs + spacedWidth(M, label, fMono, 0.12 * monoSize) : 0;
    var brandW = spacedWidth(M, 'mooch.agency', fMono, 0.02 * monoSize);
    function chip(kind, w, x0, y0) {
      var z = solveChip(A,
        { x0: x0, y0: y0, x1: x0 + w + 2 * padX, y1: y0 + chipH },
        { x0: x0 + padX - 10 * cs, x1: x0 + padX + w + 10 * cs, y0: y0 + padY - 6 * cs, y1: y0 + padY + lineH + 6 * cs });
      return Object.assign(settleRadius(z, 22 * cs, A), { kind: kind, w: w, tx: x0 + padX, ty: y0 + chipH / 2 });
    }
    var chips = [];
    if (label) chips.push(chip('label', labelW, C0, C0));
    chips.push(chip('brand', brandW, W - C0 - brandW - 2 * padX, H - C0 - chipH));

    out.text = { size: size, units: D.size, lines: lines, cs: cs, monoSize: monoSize, label: label, plate: plate, chips: chips };
    return out;
  }

  /* ── Drawing ───────────────────────────────────────────────────────────
     opt.scale: device pixels per layout pixel (2 for the 2x PNG).
     opt.text: draw the text layer (default: when the layout has one).
     opt.glyphs === false: plates without words, used by the tests. */
  function draw(ctx, L, opt) {
    opt = opt || {};
    var C = L.colours, k = opt.scale || 1;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, L.W, L.H);
    drawMarks(ctx, L, k);
    var T = L.text;
    if (opt.text === false || !T) return;

    drawHeadline(ctx, L, k, opt.glyphs !== false);
    ctx.fillStyle = C.bg;
    T.chips.forEach(function (z) { roundedBox(ctx, z); ctx.fill(); });
    if (opt.glyphs === false) return;

    var M = measurer(ctx);

    // Chip content at its corner position (tx, ty: left edge and middle),
    // whatever size the chip behind it grew to.
    var fMono = font('normal', T.monoSize, MONO), fb = M.box(fMono), cs = T.cs;
    ctx.fillStyle = C.chip;
    T.chips.forEach(function (c) {
      var x = c.tx, my = c.ty, y = my - 14 * cs + (28 * cs - (fb.ascent + fb.descent)) / 2 + fb.ascent;
      if (c.kind === 'label') {
        ctx.fillRect(x, my - cs, 28 * cs, 2 * cs);
        drawSpaced(ctx, M, T.label, x + 42 * cs, y, fMono, 0.12 * T.monoSize);
      } else {
        drawSpaced(ctx, M, 'mooch.agency', x, y, fMono, 0.02 * T.monoSize);
      }
    });
  }
  function markPath(ctx, A, C, m, x, y) {
    ctx.fillStyle = C.mark;
    ctx.beginPath();
    ctx.arc(x, y, A.r, 0, Math.PI * 2);
    if (m.raised) {
      ctx.globalAlpha = 1;
      ctx.fill();
    } else {
      ctx.moveTo(x + A.r - A.ring, y);
      ctx.arc(x, y, A.r - A.ring, 0, Math.PI * 2);
      ctx.globalAlpha = RING_ALPHA;
      ctx.fill('evenodd');
    }
  }
  /* Each mark is drawn alone on a small tile, in the tile's own
     coordinates, then copied in at a whole device pixel. Browsers rasterise
     in single precision, so the same circle drawn 200px further from the
     canvas origin, or cut by the canvas edge, can come out a level
     different at its antialiased rim. On a tile every mark is drawn near
     the origin and whole, so a narrow frame is an exact crop of a wide one
     and the 2x PNG is exactly the frame twice as tall. The tile is opaque
     (ground plus mark) and a few pixels bigger than the mark, never enough
     to reach a neighbour. */
  /* The headline's plate and words, drawn the same way as a mark: on their
     own canvas in its own coordinates, then copied in at a whole device
     pixel, so at the same height they come out identical in any frame. */
  var plateTile = null;
  function drawHeadline(ctx, L, k, glyphs) {
    var T = L.text, P = T.plate, C = L.colours;
    var ox = Math.floor(P.x0 * k) - 2, oy = Math.floor(P.y0 * k) - 2;
    var w = Math.ceil(P.x1 * k) - ox + 2, h = Math.ceil(P.y1 * k) - oy + 2, dx = ox / k, dy = oy / k;
    if (!plateTile) plateTile = ctx.canvas.ownerDocument.createElement('canvas').getContext('2d', { willReadFrequently: true });
    var t = plateTile;
    t.canvas.width = w;
    t.canvas.height = h;
    t.setTransform(k, 0, 0, k, 0, 0);
    t.fillStyle = C.bg;
    roundedBox(t, { x0: P.x0 - dx, x1: P.x1 - dx, y0: P.y0 - dy, y1: P.y1 - dy, r: P.r });
    t.fill();
    if (glyphs) {
      var M = measurer(t), ls = HEAD_LS * T.size, fN = font('normal', T.size, SERIF), fI = font('italic', T.size, SERIF);
      t.fillStyle = C.head;
      t.textBaseline = 'alphabetic';
      t.textAlign = 'left';
      T.lines.forEach(function (ln) {
        drawSpaced(t, M, ln.t, ln.x - dx, ln.y - dy, fN, ls);
        drawSpaced(t, M, ln.e, ln.x - dx + ln.wr, ln.y - dy, fI, ls);
      });
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.drawImage(t.canvas, ox, oy);
    ctx.restore();
    t.canvas.width = 0;
  }
  var tile = null;
  function drawMarks(ctx, L, k) {
    var A = L.art, C = L.colours, R = A.r * k, size = Math.ceil(2 * R) + 4;
    if (!tile) tile = ctx.canvas.ownerDocument.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (tile.canvas.width !== size) { tile.canvas.width = size; tile.canvas.height = size; }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    A.marks.forEach(function (m) {
      var ox = Math.floor(m.x * k - R) - 2, oy = Math.floor(m.y * k - R) - 2;
      tile.setTransform(1, 0, 0, 1, 0, 0);
      tile.globalAlpha = 1;
      tile.clearRect(0, 0, size, size);
      tile.fillStyle = C.bg;
      tile.fillRect(0, 0, size, size);
      tile.setTransform(k, 0, 0, k, 0, 0);
      markPath(tile, A, C, m, m.x - ox / k, m.y - oy / k);
      ctx.drawImage(tile.canvas, ox, oy);
    });
    ctx.restore();
  }
  function drawSpaced(ctx, M, t, x, y, f, ls) {
    var cs = chars(t);
    for (var i = 0; i < cs.length; i++) {
      var gx = x + q64(glyphX(M, cs, i, f, ls));
      ctx.font = f;
      ctx.fillText(cs[i], gx, y);
    }
  }
  function roundedBox(ctx, z) {
    var r = z.r || 0, x0 = z.x0, y0 = z.y0, x1 = z.x1, y1 = z.y1;
    ctx.beginPath();
    ctx.moveTo(x0 + r, y0);
    ctx.lineTo(x1 - r, y0);
    ctx.arcTo(x1, y0, x1, y0 + r, r);
    ctx.lineTo(x1, y1 - r);
    ctx.arcTo(x1, y1, x1 - r, y1, r);
    ctx.lineTo(x0 + r, y1);
    ctx.arcTo(x0, y1, x0, y1 - r, r);
    ctx.lineTo(x0, y0 + r);
    ctx.arcTo(x0, y0, x0 + r, y0, r);
    ctx.closePath();
  }

  /* ── Fonts ─────────────────────────────────────────────────────────────
     The banner's faces are self-hosted (fonts/, SIL Open Font License 1.1,
     licences alongside) under their own family names, so a PNG never
     changes because Google updated its copy, and the page's own UI fonts
     never mix with them. Instrument Serif is WOFF2, converted losslessly
     from the TTFs mooch-cards vendors. IBM Plex Mono is IBM's TTF as
     published: its licence reserves the name "Plex", so we do not re-encode
     it ourselves. vercel.json serves fonts/ with a one-year immutable
     cache, so to change a font, give the file a new name. */
  // fonts/ beside this script, wherever it is served from: /fonts/ on the
  // site, and the artifact's own fonts/ folder in Tahi's playground copy.
  var FONT_DIR = (function () {
    try {
      var src = typeof document !== 'undefined' && document.currentScript && document.currentScript.src;
      if (src) return new URL('fonts/', src).href;
    } catch (e) {}
    return '/fonts/';
  })();
  var FONT_FILES = [
    { family: 'Unblocked Serif', style: 'normal', url: FONT_DIR + 'InstrumentSerif-Regular.woff2' },
    { family: 'Unblocked Serif', style: 'italic', url: FONT_DIR + 'InstrumentSerif-Italic.woff2' },
    { family: 'Unblocked Mono', style: 'normal', url: FONT_DIR + 'IBMPlexMono-Regular.ttf' }
  ];
  var fontsLoading = null;
  // Registers the three faces once and resolves when they are ready. If
  // they cannot load (offline) the failure is kept, so a redraw neither
  // waits again nor adds more faces; a page reload tries afresh.
  function loadFonts(doc) {
    if (!fontsLoading) {
      fontsLoading = Promise.all(FONT_FILES.map(function (f) {
        var face = new doc.defaultView.FontFace(f.family, 'url(' + f.url + ')', { style: f.style, weight: '400', display: 'block' });
        doc.fonts.add(face);
        return face.load();
      }));
    }
    return fontsLoading;
  }
  // The faces a banner needs, as document.fonts.check() strings.
  var FACES = [font('normal', 100, SERIF), font('italic', 100, SERIF), font('normal', 24, MONO)];

  var api = {
    PRESETS: PRESETS, GROUNDS: GROUNDS, GROUND_KEYS: GROUND_KEYS, MIN_SIDE: MIN_SIDE, MAX_SIDE: MAX_SIDE,
    HEAD_MAX: HEAD_MAX, HEAD_FLOOR: HEAD_FLOOR, HEAD_MIN: HEAD_MIN, REF_ASPECT: REF_ASPECT,
    LANDSCAPE_ASPECT: LANDSCAPE_ASPECT, LANDSCAPE_FROM: LANDSCAPE_FROM, reference: reference,
    seedOf: seedOf, lettersOf: lettersOf, headlineWords: headlineWords, art: art, layout: layout,
    draw: draw, measurer: measurer, colours: colours, contrast: contrast, loadFonts: loadFonts, FACES: FACES,
    // For the tests: the plate geometry's building blocks.
    cutMarks: cutMarks, clearOf: clearOf, fold: fold
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.UnblockedBraille = api;
})();
