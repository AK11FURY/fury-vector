import test from 'node:test';
import assert from 'node:assert/strict';
import { bounds, combine, fromNodes, inside, mapLoops, move, rotate, scale, SHAPES, times, toNodes } from '../wwwroot/geometry.js';
import { flattenLoop, FORMATS } from '../wwwroot/export.js';

const place = (kind, x, y, w, h, deg = 0) => mapLoops(SHAPES[kind](), times(rotate(deg, x + w / 2, y + h / 2), times(move(x, y), scale(w, h))));
const polys = (loops) => loops.map((l) => flattenLoop(l, 40));
const RULE = { union: (a, b) => a || b, subtract: (a, b) => a && !b, intersect: (a, b) => a && b, exclude: (a, b) => a !== b };

function same(A, B, kind, what) { // compares the result with the rule itself, point by point
  const a = polys(A), b = polys(B), r = polys(combine(A, B, kind));
  let bad = 0, n = 0;
  for (let y = 0.37; y < 100; y += 1.7) for (let x = 0.41; x < 100; x += 1.7) { n++; if (RULE[kind](inside(a, x, y), inside(b, x, y)) !== inside(r, x, y)) bad++; }
  assert.ok(bad <= n * 0.001, `${what} ${kind}: ${bad} of ${n} points wrong`);
}

test('boolean operations agree with their definition', () => {
  let seed = 7;
  const rnd = (a, b) => a + (b - a) * ((seed = (seed * 16807) % 2147483647) / 2147483647), names = Object.keys(SHAPES);
  for (let i = 0; i < 60; i++) {
    const make = () => place(names[Math.floor(rnd(0, 4))], rnd(5, 40), rnd(5, 40), rnd(15, 50), rnd(15, 50), rnd(0, 360));
    let A = make(), B = make();
    if (i % 3 === 0) A = combine(A, make(), 'subtract'); // holes and bites
    if (i % 5 === 0) B = combine(B, make(), 'exclude');
    for (const kind of Object.keys(RULE)) if (A.length && B.length) same(A, B, kind, `pair ${i}`);
  }
});

test('boolean operations on shapes that touch, share sides or are identical', () => {
  const L = place('rect', 10, 10, 30, 40), cases = {
    'side by side': [L, place('rect', 40, 10, 30, 40)], 'partly shared side': [L, place('rect', 40, 25, 30, 60)], identical: [L, L],
    'inside, sharing a side': [L, place('rect', 10, 20, 12, 12)], 'one in the other': [L, place('ellipse', 15, 15, 10, 10)], apart: [L, place('star', 60, 60, 20, 20)],
    'same circle': [place('ellipse', 20, 20, 50, 50), place('ellipse', 20, 20, 50, 50)],
  };
  for (const [what, [A, B]] of Object.entries(cases)) for (const kind of Object.keys(RULE)) same(A, B, kind, what);
  assert.equal(combine(...cases['side by side'], 'union').length, 1, 'neighbours become one outline');
  assert.equal(combine(L, L, 'subtract').length, 0);
});

test('uniting many neighbours that share curved borders stays fast', () => {
  // A ring of 200 slices, each drawn from the same curves as its neighbours.
  const at = (r, a) => [500 + r * Math.cos(a), 500 + r * Math.sin(a)], N = 200;
  const side = (i) => { const a = (i * 2 * Math.PI) / N, p = at(200, a), q = at(400, a); return [p, [...at(260, a + 0.01), ...at(340, a - 0.01), ...q], [...at(340, a - 0.01), ...at(260, a + 0.01), ...p]]; };
  const slices = Array.from({ length: N }, (_, i) => { const [p, out] = side(i), [, , back] = side(i + 1), q = side(i + 1)[1].slice(-2); return [{ start: p, segs: [out, q, back, p] }]; });
  const t = performance.now(), join = (l) => (l.length === 1 ? l[0] : combine(join(l.slice(0, l.length >> 1)), join(l.slice(l.length >> 1)), 'union')), r = join(slices);
  assert.equal(r.length, 2, 'an outer and an inner outline are left');
  assert.ok(performance.now() - t < 3000, `${Math.round(performance.now() - t)} ms`);
});

test('bounds are exact and anchor points survive a round trip', () => {
  const c = place('ellipse', 10, 20, 30, 40), near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-6, `${a} is not ${b}`));
  near(bounds(c), [10, 20, 40, 60]);
  near(bounds(place('star', 5, 6, 20, 22)), [5, 6, 25, 28]);
  for (const kind of Object.keys(SHAPES)) { const s = place(kind, 3, 4, 50, 30, 20); near(polys([fromNodes(toNodes(s[0]))]).flat(2), polys(s).flat(2)); }
});

test('every format writes fills, outlines and opacity of edited objects', () => {
  const base = { loops: place('rect', 10, 10, 30, 40), color: [200, 0, 0], line: null, width: 0, opacity: 1 };
  const doc = { w: 100, h: 100, objects: [base, { ...base, color: null, line: [0, 0, 255], width: 3 }, { ...base, line: [0, 128, 0], width: 2, opacity: 0.5 }, { ...base, color: [9, 9, 9], hidden: true }, { ...base, color: null }] };
  const o = { mode: 'grouped', stroke: 0.3, dxf: 'splines' }, svg = FORMATS.svg.write(doc, o), pdf = FORMATS.pdf.write(doc, o), eps = FORMATS.eps.write(doc, o);
  assert.equal(svg.match(/<path/g).length, 3, 'hidden and invisible objects are left out');
  assert.match(svg, /fill="none" stroke="#0000ff" stroke-width="3"/);
  assert.match(svg, /fill="#c80000" stroke="#008000" stroke-width="2"[^>]* opacity="0.5"/);
  assert.match(pdf, /\/ca 0.5 \/CA 0.5/); assert.match(pdf, /\nS\n/);
  assert.match(eps, /0.894 0.502 0.502 setrgbcolor/, 'EPS has no opacity: mixed with white');
  assert.ok(FORMATS.dxf.write(doc, o).includes('C0000FF')); assert.ok(FORMATS.emf.write(doc, o).length > 200);
});
