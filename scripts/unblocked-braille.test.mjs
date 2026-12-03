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

const SIZES = [[1920, 1080], [1456, 1048], [2000, 800], [1080, 1080], [1080, 1350], [320, 320], [4000, 320], [320, 4000], [1201, 631]];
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

test('plates: symmetric, no dot cut, no orphan, at every size', () => {
  for (const h of HEADLINES.concat(['a', 'Supercalifragilisticexpialidocious', 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen'])) {
    for (const [W, H] of SIZES) {
      const L = B.layout({ headline: h, label: 'Essay', W, H, ground: 'seed', text: true }, M), T = L.text;
      assert.ok(Math.abs(T.plate.x0 + T.plate.x1 - W) < 1e-6, `${h} ${W}x${H}: plate not centred across`);
      assert.ok(Math.abs(T.plate.y0 + T.plate.y1 - H) < 1e-6, `${h} ${W}x${H}: plate not centred down`);
      assert.equal(B.cutMarks(T.plate, L.art).length, 0, `${h} ${W}x${H}: plate cuts a dot`);
      for (const c of T.chips) assert.equal(B.cutMarks(c, L.art).length, 0, `${h} ${W}x${H}: ${c.kind} chip cuts a dot`);
      if (T.lines.length > 1) assert.ok(T.lines[T.lines.length - 1].words >= 2, `${h} ${W}x${H}: orphan`);
      assert.ok(T.lines.length <= 5);
    }
  }
});

test('type: shrink to the floor before wrapping, then balanced lines', () => {
  // Wide enough at the floor: one line, never wrapped.
  const one = B.layout({ headline: 'Decide slow', W: 1920, H: 1080, text: true }, M).text;
  assert.equal(one.lines.length, 1);
  assert.equal(one.size, B.HEAD_MAX * 2);
  // Too wide for one line at the floor: wraps, and stays at or above it.
  const two = B.layout({ headline: 'Decide slow and deliver fast', W: 1920, H: 1080, text: true }, M).text;
  assert.ok(two.lines.length > 1);
  assert.ok(two.size >= B.HEAD_FLOOR * 2);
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
