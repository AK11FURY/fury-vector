// node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, defaults, segment, trace, zap, fill } from '../wwwroot/engine.js';
import { preciseSegment, solve } from '../wwwroot/refine.js';
import { readPSD } from '../wwwroot/psd.js';
import { FORMATS, flattenLoop, toDXF, toEMF, toPDF, toSVG } from '../wwwroot/export.js';

// Rasterize inside(x,y) -> color|null with 8x8 supersampling (or none, for jagged edges).
export function raster(w, h, bg, paint, ss = 8) {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = [0, 0, 0, 0];
    for (let v = 0; v < ss; v++) for (let u = 0; u < ss; u++) {
      const c = paint(x + (u + 0.5) / ss, y + (v + 0.5) / ss) || bg;
      const a = c[3] ?? 255;
      s[0] += c[0] * a; s[1] += c[1] * a; s[2] += c[2] * a; s[3] += a;
    }
    const i = (y * w + x) * 4;
    if (s[3]) { px[i] = s[0] / s[3]; px[i + 1] = s[1] / s[3]; px[i + 2] = s[2] / s[3]; }
    px[i + 3] = s[3] / (ss * ss);
  }
  return px;
}
const circle = (cx, cy, r, c) => (x, y) => (Math.hypot(x - cx, y - cy) < r ? c : null);
const opts = (type, quality, extra) => ({ type, quality, colorMode: 'flex', nColors: 2, alpha: 'keep', removeBg: 'none', ...defaults(type, quality), ...extra });
const run = (px, w, h, o) => { const seg = segment(px, w, h, o); return { seg, vec: trace(px, seg, o) }; };
const precise = async (px, w, h, o) => { const seg = await preciseSegment(px, w, h, o, async (args) => solve(...args)); return { seg, vec: trace(px, seg, o) }; };
const area = (l) => { const p = flattenLoop(l, 16); let s = 0; p.forEach((a, i) => { const b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; }); return Math.abs(s / 2); };
const WHITE = [255, 255, 255], RED = [220, 30, 40], BLUE = [20, 60, 200], BLACK = [0, 0, 0];

test('anti-aliased circle is recovered with subpixel accuracy and few nodes', () => {
  const px = raster(100, 100, WHITE, circle(50.3, 49.6, 30, RED));
  assert.equal(analyze(px, 100, 100).type, 'aa');
  const { vec } = run(px, 100, 100, opts('aa', 'high'));
  assert.equal(vec.shapes.length, 2);
  const c = vec.shapes[1];
  assert.deepEqual(c.color, RED);
  for (const [x, y] of flattenLoop(c.loops[0], 8)) assert.ok(Math.abs(Math.hypot(x - 50.3, y - 49.6) - 30) < 0.25, `off by ${Math.hypot(x - 50.3, y - 49.6) - 30}`);
  assert.ok(c.loops[0].segs.length <= 14, `${c.loops[0].segs.length} nodes`);
});

test('small circle does not get false corners', () => {
  const px = raster(24, 24, WHITE, circle(12, 12, 5, BLACK));
  const { vec } = run(px, 24, 24, opts('aa', 'high'));
  for (const [x, y] of flattenLoop(vec.shapes[1].loops[0], 8)) assert.ok(Math.abs(Math.hypot(x - 12, y - 12) - 5) < 0.35);
});

test('rectangle keeps four exact corners, smooth and jagged input', () => {
  const rect = (x, y) => (x > 20 && x < 70 && y > 15 && y < 60 ? BLUE : null);
  for (const type of ['aa', 'alias']) {
    const { vec } = run(raster(100, 80, WHITE, rect, type === 'aa' ? 8 : 1), 100, 80, opts(type, 'high'));
    const l = vec.shapes[1].loops[0];
    assert.equal(l.segs.length, 4, type);
    for (const s of l.segs) assert.ok([20, 70].some((v) => Math.abs(s.at(-2) - v) < 0.1) && [15, 60].some((v) => Math.abs(s.at(-1) - v) < 0.1), `${type} ${s}`);
  }
});

test('jagged slanted edges and circles come out straight and round, not wavy', () => {
  for (const slope of [0.07, 0.31, 0.77]) {
    const px = raster(120, 120, WHITE, (x, y) => (y > 20 + slope * x ? BLACK : null), 1);
    const { vec } = run(px, 120, 120, opts('alias', 'high'));
    for (const s of vec.shapes) for (const [x, y] of flattenLoop(s.loops[0], 8))
      if (x > 6 && x < 114 && y > 0 && y < 120) assert.ok(Math.abs(y - 20 - slope * x) / Math.hypot(1, slope) < 0.45, `slope ${slope} at ${x},${y}`);
    assert.ok(vec.nodes < 16, `slope ${slope}: ${vec.nodes} nodes`);
  }
  const { vec } = run(raster(100, 100, WHITE, circle(50, 50, 32, BLACK), 1), 100, 100, opts('alias', 'high'));
  for (const [x, y] of flattenLoop(vec.shapes[1].loops[0], 8)) assert.ok(Math.abs(Math.hypot(x - 50, y - 50) - 32) < 0.7);
});

test('blend pixels never become a third color, even when it exists elsewhere', () => {
  const gray = [128, 128, 128];
  const px = raster(120, 60, WHITE, (x, y) => circle(30, 30, 20, BLACK)(x, y) || circle(90, 30, 20, gray)(x, y));
  const { vec } = run(px, 120, 60, opts('aa', 'high'));
  assert.equal(vec.shapes.length, 3);
});

test('thin line survives', () => {
  const px = raster(80, 80, WHITE, (x, y) => (Math.abs(x - y) / Math.SQRT2 < 0.6 && x > 10 && x < 70 ? BLACK : null));
  const { vec } = run(px, 80, 80, opts('aa', 'high'));
  assert.equal(vec.shapes.length, 2, 'one unbroken line');
});

test('thin outline between two solid colors stays in one piece at every subpixel offset', () => {
  const gray = [64, 64, 64]; // black also exists as a solid color elsewhere
  const px = raster(120, 120, WHITE, (x, y) => { if (y > 100) return BLACK; const d = x - 40 - y * 0.21; return d < 0 ? null : d < 1.05 ? BLACK : gray; });
  const { vec } = run(px, 120, 120, opts('aa', 'high'));
  assert.ok(vec.shapes.length <= 4, `${vec.shapes.length} shapes`);
});

test('shapes tile the image exactly: neighbours share their boundary', () => {
  const px = raster(90, 90, WHITE, (x, y) => (Math.hypot(x - 45, y - 45) < 32 ? (x + 0.3 * y < 58 ? RED : BLUE) : null));
  const { vec } = run(px, 90, 90, opts('aa', 'high'));
  assert.equal(vec.shapes.length, 3);
  const net = vec.shapes.reduce((s, k) => s + k.loops.reduce((t, l, i) => t + (i ? -1 : 1) * area(l), 0), 0);
  assert.ok(Math.abs(net - 8100) < 0.01, String(net));
});

test('transparency, background removal, and stacked holes', () => {
  const ring = (x, y) => { const r = Math.hypot(x - 40, y - 40); return r < 30 && r > 14 ? RED : null; };
  const t = run(raster(80, 80, [0, 0, 0, 0], ring), 80, 80, opts('aa', 'high')).vec;
  assert.equal(t.shapes.length, 1);
  assert.equal(t.shapes[0].loops.length, 2);
  assert.equal(t.shapes[0].loops[1].solid, false, 'see-through hole must stay in stacked mode');
  const white = raster(80, 80, WHITE, ring);
  assert.equal(run(white, 80, 80, opts('aa', 'high')).vec.shapes.at(-2).loops[1]?.solid, true);
  assert.equal(run(white, 80, 80, opts('aa', 'high', { removeBg: 'edge' })).vec.shapes.length, 2);
  assert.equal(run(white, 80, 80, opts('aa', 'high', { removeBg: 'all' })).vec.shapes.length, 1);
});

test('flattened transparency takes the chosen background, also when regions keep their own color', () => {
  const px = raster(60, 60, [0, 0, 0, 0], circle(30, 30, 15, RED));
  for (const type of ['aa', 'photo']) for (const cluster of [true, false])
    assert.deepEqual(run(px, 60, 60, opts(type, 'high', { alpha: 'flat', background: WHITE, cluster })).vec.shapes[0].color, WHITE, `${type} ${cluster}`);
});

test('PSD composite: raw and packed, transparency, CMYK', () => {
  globalThis.ImageData ??= class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
  const psd = (mode, planes, w, h, packed, alpha) => {
    const b = [], u16 = (v) => b.push((v >> 8) & 255, v & 255), u32 = (v) => { u16(v >>> 16); u16(v & 65535); };
    u32(0x38425053); u16(1); u32(0); u16(0); u16(planes.length); u32(h); u32(w); u16(8); u16(mode); u32(0); u32(0);
    if (alpha) { u32(8); u32(4); u16(65535); u16(0); } else u32(0);
    u16(packed ? 1 : 0);
    if (packed) {
      const rows = planes.flatMap((p) => Array.from({ length: h }, (_, y) => p.slice(y * w, y * w + w)))
        .map((r) => (r.every((v) => v === r[0]) ? [257 - w, r[0]] : [w - 1, ...r])); // repeat run or literal run
      rows.forEach((r) => u16(r.length)); rows.forEach((r) => b.push(...r));
    } else planes.forEach((p) => b.push(...p));
    return new Uint8Array(b).buffer;
  };
  const planes = [[255, 0, 10, 7, 7, 7], [1, 2, 3, 4, 5, 6], [9, 8, 7, 6, 5, 4], [255, 128, 0, 255, 255, 255]];
  for (const packed of [false, true]) {
    const { data } = readPSD(psd(3, planes, 3, 2, packed, true));
    for (let i = 0; i < 6; i++) assert.deepEqual([...data.slice(i * 4, i * 4 + 4)], planes.map((p) => p[i]));
  }
  assert.deepEqual([...readPSD(psd(4, [[255, 255], [255, 255], [255, 255], [255, 0]], 2, 1)).data], [255, 255, 255, 255, 0, 0, 0, 255]);
});

test('fixed palette limits colors; user palette is used as given', () => {
  const px = raster(120, 60, WHITE, (x, y) => circle(30, 30, 20, RED)(x, y) || circle(90, 30, 20, BLUE)(x, y));
  const n = (o) => new Set(run(px, 120, 60, o).vec.shapes.map((s) => s.color.join())).size;
  assert.equal(n(opts('aa', 'high', { colorMode: 'fixed', nColors: 2 })), 2);
  const mine = run(px, 120, 60, opts('aa', 'high', { colorMode: 'fixed', palette: [[250, 250, 250], [200, 0, 0], [0, 0, 180]] })).vec;
  assert.deepEqual(new Set(mine.shapes.map((s) => s.color.join())), new Set(['250,250,250', '200,0,0', '0,0,180']));
});

test('photo mode copes with noise and detail levels reduce shapes', () => {
  let s = 7; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 16;
  const px = raster(160, 120, WHITE, (x, y) => [x * 1.5, y * 2, 128 + 90 * Math.sin(x / 20)], 1);
  for (let i = 0; i < px.length; i++) if (i % 4 < 3) px[i] += rnd();
  assert.equal(analyze(px, 160, 120).type, 'photo');
  const count = (q) => run(px, 160, 120, opts('photo', q)).vec.shapes.length;
  const [hi, lo] = [count('high'), count('low')];
  assert.ok(hi > lo && lo > 3, `${hi} vs ${lo}`);
});

test('editing tools', () => {
  const px = raster(60, 60, WHITE, circle(30, 30, 10, RED));
  const seg = segment(px, 60, 60, opts('aa', 'high')), at = 30 * 60 + 30;
  const edited = { ...seg, lab: seg.lab.slice() };
  fill(edited, 0, seg.lab[at]);
  assert.equal(new Set(edited.lab).size, 1);
  assert.equal(zap(seg, px, at), true);
  assert.equal(new Set(seg.lab).size, 1);
  assert.equal(zap(seg, px, at), false, 'a lone region has nothing to merge into');
});

test('degenerate sizes', () => {
  for (const [w, h] of [[1, 1], [2, 1], [3, 3]]) for (const type of ['aa', 'alias', 'photo'])
    assert.ok(run(raster(w, h, WHITE, () => null), w, h, opts(type, 'medium')).vec.shapes.length === 1);
});

test('every export format is well formed', () => {
  const px = raster(100, 100, WHITE, circle(50, 50, 30, RED));
  const { vec } = run(px, 100, 100, opts('aa', 'high'));
  for (const mode of ['stacked', 'cutout', 'grouped']) for (const stroke of [0, 0.3]) for (const dxf of ['splines', 'lines'])
    for (const [k, { write }] of Object.entries(FORMATS)) {
      const out = write(vec, { mode, stroke, dxf, dxfDetail: 8 });
      assert.ok(out.length > 200, k);
      if (typeof out === 'string') assert.ok(!/NaN|undefined|Infinity/.test(out), k);
    }
  const o = { mode: 'stacked', stroke: 0, dxf: 'lines', dxfDetail: 8 };
  assert.equal((toSVG(vec, o).match(/<path/g)).length, 2);
  const pdf = toPDF(vec, o);
  assert.ok(pdf.slice(+pdf.match(/startxref\n(\d+)/)[1]).startsWith('xref'));
  assert.equal(+pdf.match(/Length (\d+)/)[1], pdf.match(/stream\n([^]*)\nendstream/)[1].length);
  const emf = new DataView(toEMF(vec, o).buffer);
  let p = 0, n = 0;
  while (p < emf.byteLength) { p += emf.getUint32(p + 4, true); n++; }
  assert.equal(p, emf.getUint32(48, true)); assert.equal(n, emf.getUint32(52, true));
  assert.ok(toDXF(vec, o).endsWith('EOF\r\n'));
});

test('precise: circle, thin line and corners land where they were drawn', async () => {
  const shape = (x, y) => (Math.hypot(x - 30.3, y - 29.6) < 18 ? RED : Math.abs(y - 60.4) < 1.05 && x > 10 && x < 90 ? BLUE : x > 60.3 && x < 85.6 && y > 12.7 && y < 40.2 ? BLACK : null);
  const { vec } = await precise(raster(100, 80, WHITE, shape), 100, 80, opts('aa', 'high'));
  const of = (c) => vec.shapes.filter((s) => s.color.every((v, k) => Math.abs(v - c[k]) < 4));
  assert.equal(vec.shapes.length, 4);
  for (const [x, y] of flattenLoop(of(RED)[0].loops[0], 8)) assert.ok(Math.abs(Math.hypot(x - 30.3, y - 29.6) - 18) < 0.12);
  assert.equal(of(BLUE).length, 1, 'the line is one piece');
  assert.ok(Math.abs(area(of(BLUE)[0].loops[0]) - 168) < 6, 'and keeps its width');
  const box = flattenLoop(of(BLACK)[0].loops[0], 8);
  for (const [x, y] of [[60.3, 12.7], [85.6, 12.7], [85.6, 40.2], [60.3, 40.2]]) assert.ok(box.some((p) => Math.hypot(p[0] - x, p[1] - y) < 0.35), `corner ${x},${y}`);
});

test('precise: an enlarged picture comes back at full size, clear background stays clear, edits still trace', async () => {
  const small = raster(60, 50, [0, 0, 0, 0], circle(30, 25, 15, RED)), W = 180, H = 150, px = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { // bilinear, 3 times larger
    const fx = Math.max(0, Math.min(59, (x + 0.5) / 3 - 0.5)), fy = Math.max(0, Math.min(49, (y + 0.5) / 3 - 0.5)), x0 = Math.min(58, fx | 0), y0 = Math.min(48, fy | 0), u = fx - x0, v = fy - y0;
    const a = (i, j) => small[((y0 + j) * 60 + x0 + i) * 4 + 3];
    px.set([...RED, (a(0, 0) * (1 - u) + a(1, 0) * u) * (1 - v) + (a(0, 1) * (1 - u) + a(1, 1) * u) * v], (y * W + x) * 4);
  }
  const o = opts('aa', 'high'), { seg, vec } = await precise(px, W, H, o);
  assert.ok(seg.full, 'recognized as enlarged');
  assert.deepEqual([vec.w, vec.h, vec.shapes.length], [W, H, 1]);
  assert.ok(Math.abs(area(vec.shapes[0].loops[0]) / (Math.PI * 45 ** 2) - 1) < 0.02);
  zap(seg, px, Math.floor(seg.h / 2) * seg.w + Math.floor(seg.w / 2));
  assert.equal(trace(px, seg, o).shapes.length, 0);
});

test('a closed shape with a single corner does not vanish', () => {
  const drop = (x, y) => (Math.hypot(x - 40, y - 50) < 16 || (y > 14 && y < 46 && Math.abs(x - 40) < (y - 14) * 0.42) ? RED : null);
  assert.equal(run(raster(80, 80, WHITE, drop), 80, 80, opts('aa', 'high')).vec.shapes.length, 2);
});

test('precise: resized pictures give the same few clean shapes as the original', async () => {
  const paint = (x, y) => (Math.hypot(x - 60.3, y - 58.6) < 41 && Math.hypot(x - 74, y - 50) > 33 ? RED : Math.abs(x - 100 - y * 0.1) < 2.5 ? BLUE : null), W = 120, small = raster(W, W, WHITE, paint);
  const resize = (S, at) => { const px = new Uint8ClampedArray(S * S * 4); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) px.set(at(((x + 0.5) * W) / S, ((y + 0.5) * W) / S), (y * S + x) * 4); return px; };
  const copy = (x, y) => small.subarray(((y | 0) * W + (x | 0)) * 4, ((y | 0) * W + (x | 0)) * 4 + 4);
  const mix = (x, y) => { x = Math.min(W - 1.01, Math.max(0, x - 0.5)); y = Math.min(W - 1.01, Math.max(0, y - 0.5)); const i = x | 0, j = y | 0, u = x - i, v = y - j, q = (a, b, k) => small[((j + b) * W + i + a) * 4 + k]; return [0, 1, 2, 3].map((k) => (q(0, 0, k) * (1 - u) + q(1, 0, k) * u) * (1 - v) + (q(0, 1, k) * (1 - u) + q(1, 1, k) * u) * v); };
  for (const [name, S, at] of [['pixels repeated', 150, copy], ['pixels tripled', 360, copy], ['enlarged smoothly', 180, mix], ['reduced smoothly', 90, mix]]) {
    const { seg, vec } = await precise(resize(S, at), S, S, opts('aa', 'high'));
    assert.equal(seg.px?.length ?? 0, at === copy ? W * W * 4 : 0, `${name}: only repeated pixels are undone`);
    assert.deepEqual([vec.w, vec.h, vec.shapes.length], [S, S, 4], name);
  }
});

test('edges stay one clean curve however the picture was resized', async () => {
  // Long gentle arcs, reduced 1.25 times without filtering (its pixels jump by 0.4 px), with bilinear mixing, or drawn without anti-aliasing.
  const S = 160, R = [300, 262], paint = (x, y) => { const r = Math.hypot(x + 190.3, y - 71.7); return r < R[0] && r > R[1] ? WHITE : null; };
  const big = raster(S * 1.25, S * 1.25, BLACK, (x, y) => paint(x / 1.25, y / 1.25)), B = S * 1.25;
  const make = (at) => { const px = new Uint8ClampedArray(S * S * 4); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) px.set(at((x + 0.5) * 1.25, (y + 0.5) * 1.25), (y * S + x) * 4); return px; };
  const pixel = (x, y, k) => big[(Math.min(B - 1, Math.max(0, Math.floor(y))) * B + Math.min(B - 1, Math.max(0, Math.floor(x)))) * 4 + k];
  const near = (x, y) => [0, 1, 2, 3].map((k) => pixel(x, y, k)), mix = (x, y) => { const u = x - 0.5 - Math.floor(x - 0.5), v = y - 0.5 - Math.floor(y - 0.5); return [0, 1, 2, 3].map((k) => (pixel(x - 0.5, y - 0.5, k) * (1 - u) + pixel(x + 0.5, y - 0.5, k) * u) * (1 - v) + (pixel(x - 0.5, y + 0.5, k) * (1 - u) + pixel(x + 0.5, y + 0.5, k) * u) * v); };
  for (const [name, px, type, far, tilt] of [['unfiltered', make(near), 'aa', 0.5, 7], ['mixed', make(mix), 'aa', 0.12, 1.5], ['hard', raster(S, S, BLACK, paint, 1), 'alias', 0.2, 1.5]]) {
    const { vec } = await precise(px, S, S, opts(type, 'high'));
    assert.ok(vec.nodes <= 60, `${name}: ${vec.nodes} nodes`);
    for (const s of vec.shapes) for (const l of s.loops) {
      const p = flattenLoop(l, 12), inside = ([x, y]) => x > 4 && y > 4 && x < S - 4 && y < S - 4;
      for (let i = 1; i < p.length; i++) {
        const [a, b] = [p[i - 1], p[i]];
        if (!inside(a) || !inside(b)) continue;
        const r = Math.hypot(b[0] + 190.3, b[1] - 71.7), d = Math.min(...R.map((q) => Math.abs(r - q))), len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        assert.ok(d < far, `${name}: ${d.toFixed(2)} px off`);
        if (len < 0.2) continue;
        const slip = Math.abs(((b[0] - a[0]) * (b[0] + 190.3) + (b[1] - a[1]) * (b[1] - 71.7)) / (len * r)) - len / (2 * r); // direction against the true arc
        assert.ok((Math.asin(Math.max(0, slip)) * 180) / Math.PI < tilt, `${name}: bent by ${((Math.asin(slip) * 180) / Math.PI).toFixed(1)} degrees`);
      }
    }
  }
});

const disc = (v, color) => { // how far the shape of this color reaches from the middle
  const l = v.shapes.filter((q) => q.color.every((c, k) => Math.abs(c - color[k]) < 6)).map((q) => q.loops[0]).sort((a, b) => b.area - a.area)[0];
  const r = flattenLoop(l, 12).map(([x, y]) => Math.hypot(x - 60, y - 60));
  return [Math.min(...r), Math.max(...r)];
};

test('precise: removing the background does not move the edges', async () => {
  const { vec } = await precise(raster(120, 120, [240, 200, 40], (x, y) => (Math.hypot(x - 60, y - 60) < 40 ? BLUE : null)), 120, 120, { ...opts('aa', 'high'), removeBg: 'edge' });
  assert.equal(vec.shapes.length, 1);
  for (const r of disc(vec, BLUE)) assert.ok(Math.abs(r - 40) < 0.15, `radius ${r.toFixed(2)}, not 40`);
});

test('precise: a see-through area becomes one flat shape on a transparent ground', async () => {
  const px = raster(120, 120, [0, 0, 0, 0], (x, y) => (Math.hypot(x - 60, y - 60) < 40 ? BLUE : null));
  for (let i = 3; i < px.length; i += 4) px[i] /= 2;
  const { vec } = await precise(px, 120, 120, opts('aa', 'high'));
  assert.equal(vec.shapes.length, 1);
  for (const r of disc(vec, BLUE.map((v) => (v + 255) / 2))) assert.ok(Math.abs(r - 40) < 0.2, `radius ${r.toFixed(2)}, not 40`);
});

test('precise: a soft shadow turns into grays and leaves the shape round', async () => {
  const shade = (x, y) => 255 - 130 / (1 + Math.exp((Math.hypot(x - 66, y - 66) - 40) / 3));
  const { vec } = await precise(raster(120, 120, WHITE, (x, y) => (Math.hypot(x - 60, y - 60) < 40 ? BLUE : [shade(x, y), shade(x, y), shade(x, y)])), 120, 120, opts('aa', 'medium'));
  for (const r of disc(vec, BLUE)) assert.ok(Math.abs(r - 40) < 0.5, `radius ${r.toFixed(2)}, not 40`);
  assert.ok(new Set(vec.shapes.filter(({ color: [r, g, b] }) => r === g && g === b && r < 250).map((q) => q.color[0])).size >= 3, 'grays kept');
});

