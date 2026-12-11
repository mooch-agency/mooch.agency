// Unit tests for unblocked-braille.js, Unblocked's v2 generator: the
// geometry rules, without a browser. A fake measurer stands in for canvas
// text metrics (every glyph 0.5em wide), so these pin down the layout
// logic; e2e/unblocked.spec.mjs checks the real fonts on real pixels.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const B = require('../unblocked-braille.js');

const px = (f) => parseFloat(f.split(' ')[2]);
const M = {
  width: (t, f) => Array.from(t).length * px(f) * 0.5,
  box: (f) => ({ ascent: px(f) * 0.9, descent: px(f) * 0.3 }),
  inkSpan: (runs) => ({ left: 0, right: Math.max(...runs.map((r) => r.x + Array.from(r.t).length * px(r.f) * 0.5)) }),
  capHeight: (f, size) => 0.7 * size,
};

const SIZES = [[1920, 1080], [1456, 816], [2000, 800], [1080, 1080], [1080, 1350], [320, 320], [4000, 320], [320, 4000], [1201, 631]];
const HEADLINES = ['mooch', 'Decide slow.', 'Last week in AI #020', 'How we accidentally became generative artists', '2026', 'Café déjà vu'];

test('the seed: whitespace collapsed, a closing full stop dropped, letters only', () => {
  assert.equal(B.seedOf('  Decide   slow. '), 'Decide slow');
  assert.equal(B.seedOf('Decide slow'), B.seedOf('Decide slow.'));
  assert.equal(B.seedOf(''), 'Mooch');
  assert.equal(B.lettersOf('Café déjà vu'), 'cafe deja vu');
  assert.equal(B.lettersOf('Last week in AI #020'), 'last week in ai');
  assert.equal(B.lettersOf('2026'), 'mooch');
  assert.equal(B.lettersOf('日本語'), 'mooch');
});

test('"Decide slow" keeps the teal ground the rule promises', () => {
  assert.equal(B.art('Decide slow', 1920, 1080).seedGround, 'teal');
});

test('the seed decides the same things at every size (one design)', () => {
  for (const h of HEADLINES) {
    const seed = B.seedOf(h);
    const ref = B.art(seed, 1920, 1080);
    for (const [W, H] of SIZES) {
      const a = B.art(seed, W, H);
      assert.deepEqual([a.seedGround, a.start, a.anchor, a.shift], [ref.seedGround, ref.start, ref.anchor, ref.shift], `${h} at ${W}x${H}`);
    }
  }
});

test('same height, two widths: the narrow frame is the centre of the wide one', () => {
  for (const h of HEADLINES) {
    const seed = B.seedOf(h);
    const narrow = B.art(seed, 1080, 1080), wide = B.art(seed, 1080 + 2 * 437, 1080);
    const key = (m, dx) => `${(m.x + dx).toFixed(6)},${m.y.toFixed(6)},${m.raised}`;
    const wideSet = new Set(wide.marks.map((m) => key(m, -437)));
    for (const m of narrow.marks) assert.ok(wideSet.has(key(m, 0)), `${h}: mark ${key(m, 0)} missing from the wide frame`);
  }
});

test('a taller frame is the same design scaled', () => {
  const a = B.art('Decide slow', 1000, 500), b = B.art('Decide slow', 2000, 1000);
  const norm = (A) => A.marks.map((m) => [((m.x - A.cx) / A.s).toFixed(6), ((m.y - A.cy) / A.s).toFixed(6), m.raised].join()).sort();
  assert.deepEqual(norm(a), norm(b));
});

test('the lattice is mirror symmetric about the frame centre, on every track', () => {
  for (const h of HEADLINES) {
    for (const [W, H] of SIZES) {
      const A = B.art(B.seedOf(h), W, H);
      const pos = new Set(A.marks.map((m) => `${(m.x - A.cx).toFixed(4)},${(m.y - A.cy).toFixed(4)}`));
      for (const m of A.marks) {
        const mx = -(m.x - A.cx), my = -(m.y - A.cy);
        // A mirror partner can only be missing where it falls outside the frame.
        if (Math.abs(mx) + A.r < W / 2) assert.ok(pos.has(`${mx.toFixed(4)},${(m.y - A.cy).toFixed(4)}`), `${h} ${W}x${H}: no mirror across`);
        assert.ok(pos.has(`${(m.x - A.cx).toFixed(4)},${my.toFixed(4)}`), `${h} ${W}x${H}: no mirror down`);
      }
    }
  }
});

test('every space is a full cell of six rings, and the loop repeats with one', () => {
  const A = B.art('a b', 1920, 1080);
  const spaces = A.cells.filter((c) => c.ch === ' ');
  assert.ok(spaces.length > 0);
  for (const c of spaces) {
    const inCell = A.marks.filter((m) => Math.abs(m.x - c.x) < A.dp && Math.abs(m.y - c.y) <= A.dp + 1e-9);
    assert.ok(inCell.every((m) => !m.raised));
  }
});

const PRESETS = B.PRESETS.map((p) => [p.w, p.h]);
const TEXTS = HEADLINES.concat(['a', 'Supercalifragilisticexpialidocious', 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen']);
const lay = (h, W, H, label = 'Essay') => B.layout({ headline: h, label, W, H, ground: 'seed', text: true }, M);
// Every mark of a cell is either covered by a box or clear of it: a box
// never hides part of a letter.
function splitCells(L, z) {
  const A = L.art, R = A.r + 2 * A.s;
  return A.cells.filter((c) => {
    const ms = A.marks.filter((m) => Math.abs(m.x - c.x) < A.dp && Math.abs(m.y - c.y) <= A.dp + 1e-6);
    const inside = ms.filter((m) => m.x - R >= z.x0 - 1e-6 && m.x + R <= z.x1 + 1e-6 && m.y - R >= z.y0 - 1e-6 && m.y + R <= z.y1 + 1e-6).length;
    return inside > 0 && inside < ms.length;
  }).length;
}

test('plates: symmetric, no dot cut, no orphan, at every size', () => {
  for (const h of TEXTS) {
    for (const [W, H] of SIZES) {
      const L = lay(h, W, H), T = L.text;
      assert.ok(Math.abs(T.plate.x0 + T.plate.x1 - W) < 1e-6, `${h} ${W}x${H}: plate not centred across`);
      assert.ok(Math.abs(T.plate.y0 + T.plate.y1 - H) < 1e-6, `${h} ${W}x${H}: plate not centred down`);
      assert.equal(B.cutMarks(T.plate, L.art).length, 0, `${h} ${W}x${H}: plate cuts a dot`);
      for (const c of T.chips) assert.equal(B.cutMarks(c, L.art).length, 0, `${h} ${W}x${H}: ${c.kind} chip cuts a dot`);
      if (T.lines.length > 1) assert.ok(T.lines[T.lines.length - 1].words >= 2, `${h} ${W}x${H}: orphan`);
      assert.ok(T.lines.length <= 5);
    }
  }
});

test('one design per family: every preset sets the headline exactly as its family reference does, scaled', () => {
  // Upright and square frames are crops of 4:5 (Instagram); landscape ones of 16:9 (LinkedIn).
  const families = { upright: [1080, 1350], landscape: [1920, 1080] };
  for (const h of TEXTS) {
    for (const [W, H] of PRESETS) {
      const fam = B.reference(W, H).family, [RW, RH] = families[fam];
      assert.equal(B.reference(W, H).ownWidth, false, `${W}x${H}: a preset narrower than its family's shape`);
      const ref = lay(h, RW, RH), r = ref.text, rs = ref.s, L = lay(h, W, H), T = L.text, s = L.s;
      assert.equal(T.units, r.units, `${h} ${W}x${H} (${fam}): size`);
      assert.deepEqual(T.lines.map((l) => l.t + l.e), r.lines.map((l) => l.t + l.e), `${h} ${W}x${H}: line breaks`);
      for (const k of ['x0', 'x1', 'y0', 'y1']) {
        const c = k[0] === 'x' ? L.art.cx : L.art.cy, rc = k[0] === 'x' ? ref.art.cx : ref.art.cy;
        assert.ok(Math.abs((T.plate[k] - c) / s - (r.plate[k] - rc) / rs) < 1e-6, `${h} ${W}x${H}: plate ${k}`);
      }
      assert.ok(Math.abs(T.plate.r / s - r.plate.r / rs) < 1e-6, `${h} ${W}x${H}: plate corner`);
    }
  }
  assert.deepEqual(PRESETS.map(([W, H]) => B.reference(W, H).family), ['landscape', 'landscape', 'landscape', 'upright', 'upright']);
});

test('landscape frames keep a whole dot column of the middle row either side of the plate', () => {
  for (const h of TEXTS) {
    for (const [W, H] of PRESETS.filter(([w, hh]) => B.reference(w, hh).family === 'landscape')) {
      const L = lay(h, W, H), A = L.art, P = L.text.plate;
      // A middle-row dot beside the plate, wholly inside the frame, on each side.
      const whole = (side) => A.marks.some((m) => Math.abs(m.y - A.cy) < 1e-6 && (side > 0 ? m.x - A.r >= P.x1 : m.x + A.r <= P.x0) && m.x - A.r >= 0 && m.x + A.r <= W);
      assert.ok(whole(1) && whole(-1), `${h} ${W}x${H}: no whole dot column beside the plate`);
    }
  }
});

test('the families meet at 5:4: just under it is set on 4:5, at or over it on its own width up to 16:9', () => {
  assert.equal(B.reference(1349, 1080).family, 'upright');
  assert.equal(B.reference(1349, 1080).refW, 432);
  assert.equal(B.reference(1350, 1080).family, 'landscape');
  assert.equal(B.reference(1350, 1080).refW, 675);
  assert.equal(B.reference(1920, 1080).refW, 960);
  assert.equal(B.reference(4000, 320).refW, 960);
});

test('the words breathe: side air at least the air above and below, whole cells, the middle track only', () => {
  // Tahi, 7 Dec: "why so bunched and tight". In a frame wide enough to show
  // the dots beside the words, the nearest one is at least as far from the
  // ink as the outer tracks' dots are from the cap top and the baseline.
  for (const h of TEXTS) {
    const L = lay(h, 4000, 540), A = L.art, T = L.text, P = T.plate, s = L.s;
    assert.equal(splitCells(L, P), 0, `${h}: plate splits a cell`);
    assert.ok((P.y1 - A.cy) / s <= 200 - 48 - 17 + 1e-6, `${h}: plate reaches the outer tracks`);
    // The fake measurer's ink: 0.5em a character from the line's start, the
    // roman part closed up by its -0.02em letter-spacing.
    const inkHalf = Math.max(...T.lines.map((l) => (Array.from(l.t).length * 0.48 + Array.from(l.e).length * 0.5) * T.size / 2)) / s;
    const n = T.lines.length, capHalf = (0.7 * T.size + Math.round((n - 1) * T.size * 1.02)) / 2 / s;
    const dots = A.marks.filter((m) => Math.abs(m.y - A.cy) < 1e-6 && m.x > P.x1).map((m) => (m.x - A.cx - A.r) / s);
    assert.ok(dots.length, `${h}: no dot beside the plate in a wide frame`);
    const side = Math.min(...dots) - inkHalf, down = 200 - 48 - 17 - capHalf;
    assert.ok(side >= down - 1, `${h}: side air ${side.toFixed(1)}u is less than the air above and below, ${down.toFixed(1)}u`);
  }
});

test('chips snap to whole cells and keep their words inside the frame', () => {
  for (const h of ['Decide slow', 'a']) {
    for (const [W, H] of SIZES.concat([[320, 2600], [320, 3200]])) {
      const L = lay(h, W, H, 'A long label here'), T = L.text;
      for (const c of T.chips) {
        assert.equal(splitCells(L, c), 0, `${W}x${H}: ${c.kind} chip splits a cell`);
        assert.ok(c.tx >= 0 && c.tx + c.w <= W, `${W}x${H}: ${c.kind} words run off the frame`);
      }
    }
  }
});

test('type: shrink to the floor before wrapping, balanced, no weak first line', () => {
  const one = lay('ab', 1920, 1080).text;
  assert.equal(one.lines.length, 1);
  assert.ok(one.units >= B.HEAD_FLOOR && one.units <= B.HEAD_MAX);
  const ai = lay('Last week in AI #020', 1920, 1080).text.lines.map((l) => l.t + l.e);
  assert.ok(!/^\S{1,4} ?$/.test(ai[0]), `weak first line: ${ai.join(' / ')}`);
});

test('narrow custom frames fit the words to the frame instead of squeezing them into a gutter', () => {
  // A 9:16 story used to give "Decide slow" 50px: keeping a dot column
  // visible forced the plate into the innermost gutter.
  for (const [W, H] of [[1080, 1920], [1080, 1500], [900, 1600]]) {
    const L = lay('Decide slow', W, H), T = L.text, refW = W * 540 / H;
    const lineU = Array.from('Decide slow.').length * 0.5 * 100; // the fake measurer: 0.5em a character
    // The words span at least 70% of what the frame's width allows for this line.
    assert.ok(T.units >= 0.7 * Math.min(B.HEAD_MAX, refW / (lineU / 100) / (1 + 2 * 0.3 / (lineU / 100))), `${W}x${H}: ${T.units}u`);
    assert.equal(B.cutMarks(T.plate, L.art).length, 0);
    assert.equal(splitCells(L, T.plate), 0, `${W}x${H}: plate splits a cell`);
  }
  // Square is set exactly as Instagram is: these rules never touch a frame at 4:5 or wider.
  assert.equal(lay('Decide slow', 1080, 1350).text.units, lay('Decide slow', 1080, 1080).text.units);
});

test('Chinese and Japanese headlines close on their own full stop', () => {
  const w = B.headlineWords('日本語のテキスト');
  assert.equal(w.stop, '。');
  assert.equal(B.headlineWords('Decide slow').stop, '.');
});

test('a long single word shrinks before it is cut', () => {
  const word = 'Supercalifragilisticexpialidocious';
  const T = lay(word, 1920, 1080).text;
  assert.equal(T.lines[0].e, word + '.', 'cut although it fits at or above the smallest size');
  assert.ok(T.units >= B.HEAD_MIN);
});

test('headline words: one closing full stop, never doubled', () => {
  const end = (h) => { const w = B.headlineWords(h); return w.words[w.words.length - 1] + w.stop; };
  assert.equal(end('Decide slow'), 'slow.');
  assert.equal(end('Decide slow.'), 'slow.');
  assert.equal(end('Really?'), 'Really?');
  assert.equal(end('Go!'), 'Go!');
  assert.equal(end('Wait...'), 'Wait…');
  assert.equal(end('#020'), '#020.');
  assert.equal(B.headlineWords("don't").words[0], 'don’t');
  assert.equal(B.headlineWords('"quoted"').words[0], '“quoted”');
});

test('labels: hidden when empty, cut at 17 characters', () => {
  const none = B.layout({ headline: 'x', label: '   ', W: 1920, H: 1080, text: true }, M).text;
  assert.deepEqual(none.chips.map((c) => c.kind), ['brand']);
  const long = B.layout({ headline: 'x', label: 'a label far longer than seventeen', W: 1920, H: 1080, text: true }, M).text;
  assert.equal(Array.from(long.label).length, 17);
  assert.ok(long.label.endsWith('…'));
});

test('grounds: the seed picks a wash, a pick overrides it, black inverts the marks', () => {
  const seeded = B.layout({ headline: 'mooch', W: 1080, H: 1080, ground: 'seed' }, M);
  assert.ok(['purple', 'beige', 'teal', 'blue'].includes(seeded.ground));
  assert.equal(seeded.groundFromSeed, true);
  const black = B.layout({ headline: 'mooch', W: 1080, H: 1080, ground: 'black' }, M);
  assert.equal(black.colours.mark, '#ffffff');
  assert.equal(black.colours.head, '#ffffff');
  for (const g of B.GROUND_KEYS) {
    const c = B.colours(g);
    assert.ok(B.contrast(c.head, c.bg) >= 4.5 && B.contrast(c.chip, c.bg) >= 4.5, g);
  }
});

test('clearOf and fold: nearest edge outside every gap, both sides at once', () => {
  assert.equal(B.clearOf(10, 5, [[8, 20]], 1), 8);
  assert.equal(B.clearOf(10, 9, [[8, 20]], 1), 20);
  assert.equal(B.clearOf(-10, -5, [[-20, -8]], -1), -8);
  assert.deepEqual(B.fold(-3, 7), [0, 7]);
  assert.deepEqual(B.fold(-9, -4), [4, 9]);
});
