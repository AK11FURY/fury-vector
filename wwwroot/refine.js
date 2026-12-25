// Precision segmentation by analysis-by-synthesis.
// Every pixel is split into s x s cells. Cells take palette colors, the result is blurred and shrunk back to
// pixels the way the original was, and cells are changed until that picture matches the input with short, clean borders.

import { CHROMA, flatten, measure, segment, tidy } from './engine.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const erf = (x) => { // Abramowitz-Stegun 7.1.26
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x < 0 ? -y : y;
};

// Blur radius (sigma, in pixels) of the input's edges, beyond ordinary anti-aliasing.
export function estimateBlur(px, w, h) {
  const spread = [];
  const lum = new Float32Array(w * h);
  for (let i = 0; i < lum.length; i++) lum[i] = (0.3 * px[i * 4] + 0.59 * px[i * 4 + 1] + 0.11 * px[i * 4 + 2]) * (px[i * 4 + 3] / 255);
  const scan = (n, m, step, side) => {
    for (let r = 1; r + 1 < m; r++) {
      const at = (i) => r * side + i * step;
      for (let i = 2; i + 2 < n;) {
        const d = lum[at(i)] - lum[at(i - 1)];
        if (Math.abs(d) < 3) { i++; continue; }
        const sign = Math.sign(d);
        let j = i, sum = 0, mean = 0, tilt = 0;
        while (j < n && (lum[at(j)] - lum[at(j - 1)]) * sign > 1.5) {
          const v = Math.abs(lum[at(j)] - lum[at(j - 1)]);
          sum += v; mean += v * j; tilt += Math.abs(lum[at(j) + side] - lum[at(j) - side]) / 2;
          j++;
        }
        if (sum > 60 && tilt < sum * 0.25) {
          mean /= sum;
          let v = 0;
          for (let k = i; k < j; k++) v += Math.abs(lum[at(k)] - lum[at(k - 1)]) * (k - mean) ** 2;
          spread.push(v / sum);
        }
        i = j + 1;
      }
    }
  };
  scan(w, h, 1, w); scan(h, w, w, 1);
  if (spread.length < 20) return 0;
  spread.sort((a, b) => a - b);
  const s2 = spread[spread.length >> 1] - 1 / 6; // a sharp edge alone spreads 1/6
  if (s2 > 0.64 && spread[Math.floor(spread.length * 0.2)] - 1 / 6 < 0.06) return 0; // sharp edges beside very soft ones: a shadow, not a blurred picture
  return s2 < 0.06 ? 0 : Math.min(3, Math.sqrt(s2));
}

const step = (x, g) => (g ? (x * (1 + erf(x / (g * Math.SQRT2)))) / 2 + g * 0.39894 * Math.exp((-x * x) / (2 * g * g)) : Math.max(0, x)); // integral of a blurred step

// How far the pixels across clean, isolated edges stray from "a straight edge, square pixels, this much blur", as a
// share of the contrast. About 0.005 for a picture drawn at this size, 0.02 to 0.1 once it was resized or compressed.
export function misfit(px, w, h, sigma) {
  const lum = new Float32Array(w * h), all = [];
  for (let i = 0; i < lum.length; i++) lum[i] = (0.3 * px[i * 4] + 0.59 * px[i * 4 + 1] + 0.11 * px[i * 4 + 2]) * (px[i * 4 + 3] / 255);
  const scan = (n, m, along, side) => {
    for (let r = 3; r + 3 < m; r++) for (let i = 4; i + 5 < n; i++) {
      const at = (q, k) => lum[q * side + k * along], a = at(r, i - 1), d = at(r, i) - a;
      if (Math.abs(d) < 3) continue;
      const first = i;
      while (i + 4 < n && (at(r, i + 1) - at(r, i)) * Math.sign(d) > 1.5) i++;
      const b = at(r, i), C = b - a, lo = first - 3, hi = i + 3, pos = [];
      if (Math.abs(C) < 60 || i - first > 5) continue;
      for (let q = r - 3; q <= r + 3; q++) { // where the edge crosses this row and its neighbours, as an area
        if (Math.abs(at(q, lo) - a) > 0.06 * Math.abs(C) || Math.abs(at(q, hi) - b) > 0.06 * Math.abs(C)) break;
        let x = lo;
        for (let k = lo; k <= hi; k++) x += 1 - (at(q, k) - a) / C;
        pos.push(x);
      }
      if (pos.length < 7) continue;
      const mean = pos.reduce((x, y) => x + y) / 7, bend = pos.reduce((x, y, k) => x + y * ((k - 3) ** 2 - 4), 0) / 84, slope = pos.reduce((x, y, k) => x + y * (k - 3), 0) / 28;
      if (Math.abs(slope) > 1.05) continue;
      let e = 0, mixed = 0;
      for (let k = lo; k <= hi; k++) {
        let t = 0;
        for (let v = 0; v < 8; v++) { const x = mean - 4 * bend + slope * ((v + 0.5) / 8 - 0.5); t += (step(k + 1 - x, sigma) - step(k - x, sigma)) / 8; }
        e += ((at(r, k) - a) / C - t) ** 2;
        if (t > 0.01 && t < 0.99) mixed++;
      }
      if (mixed) all.push(e / mixed);
    }
  };
  scan(w, h, 1, w); scan(h, w, w, 1);
  if (all.length < 20) return null; // no clean edge to judge by
  all.sort((x, y) => x - y);
  const keep = all.slice(0, Math.ceil(all.length * 0.9));
  return Math.sqrt(keep.reduce((x, y) => x + y) / keep.length);
}

// How far mixed edge pixels stray from the line between the colors around them, as a share of the contrast:
// next to nothing in clean pictures, 0.03 with JPEG color noise, 0.1 when a small palette replaced the mixtures.
function tint(px, w, h) {
  const all = [], gap = (a, b) => (px[a] - px[b]) ** 2 + (px[a + 1] - px[b + 1]) ** 2 + (px[a + 2] - px[b + 2]) ** 2, W = w * 4, ring = [-4, 4, -W, W, -W - 4, -W + 4, W - 4, W + 4];
  for (let y = 1; y + 1 < h; y++) for (let x = 1; x + 1 < w; x++) {
    const i = (y * w + x) * 4;
    if (gap(i, i + 4) + gap(i, i - 4) + gap(i, i + W) + gap(i, i - W) < 2000) continue;
    let far = 0, P = 0, Q = 0;
    for (const a of ring) for (const b of ring) if (a < b) { const d = gap(i + a, i + b); if (d > far) { far = d; P = i + a; Q = i + b; } }
    let along = 0;
    for (let k = 0; k < 3; k++) along += (px[i + k] - px[P + k]) * (px[Q + k] - px[P + k]);
    if (far > 8000 && along > 0.1 * far && along < 0.9 * far) all.push(Math.max(0, gap(i, P) - (along * along) / far) / far);
  }
  return all.length < 20 ? 0 : Math.sqrt(all.sort((a, b) => a - b)[all.length >> 1]);
}

// How each cell column inside a pixel contributes to the pixels -R..R around it.
function kernel(s, sigma) {
  const R = sigma ? Math.ceil(2.2 * sigma + 0.2) : 0, K = 2 * R + 1, k = new Float32Array(s * K);
  for (let u = 0; u < s; u++) {
    const c = (u + 0.5) / s - 0.5;
    let sum = 0;
    for (let d = -R; d <= R; d++) {
      const v = sigma ? 0.5 * (erf((d + 0.5 - c) / (sigma * Math.SQRT2)) - erf((d - 0.5 - c) / (sigma * Math.SQRT2))) : 1;
      k[u * K + d + R] = v; sum += v;
    }
    for (let d = 0; d < K; d++) k[u * K + d] /= sum * s;
  }
  return { R, K, k };
}

// px: RGBA of this tile. colors: [r,g,b,a] list. o: { s, sigma, noise, border, sweeps, seed }
// Returns cell labels and how settled each cell is (255 = never changed while sampling).
export function solve(px, w, h, colors, o) {
  const { s, sigma } = o, W = w * s, H = h * s, n = colors.length;
  const { R, K, k } = kernel(s, sigma);
  const pal = new Float32Array(n * 4);
  colors.forEach((c, i) => pal.set(measure(...c, o.chroma), i * 4));
  const goal = new Float32Array(w * h * 4);
  for (let i = 0; i < goal.length; i += 4) goal.set(measure(px[i], px[i + 1], px[i + 2], px[i + 3], o.chroma), i);

  // Start: closest palette color to the smoothly enlarged input.
  const lab = o.start ? o.start.slice() : new Uint16Array(W * H);
  if (!o.start) for (let y = 0; y < H; y++) {
    const fy = clamp((y + 0.5) / s - 0.5, 0, h - 1), y0 = Math.min(fy | 0, Math.max(0, h - 2)), ty = fy - y0, y1 = Math.min(h - 1, y0 + 1);
    for (let x = 0; x < W; x++) {
      const fx = clamp((x + 0.5) / s - 0.5, 0, w - 1), x0 = Math.min(fx | 0, Math.max(0, w - 2)), tx = fx - x0, x1 = Math.min(w - 1, x0 + 1);
      const a = (y0 * w + x0) * 4, b = (y0 * w + x1) * 4, c = (y1 * w + x0) * 4, d = (y1 * w + x1) * 4;
      const v = (q) => (goal[a + q] * (1 - tx) + goal[b + q] * tx) * (1 - ty) + (goal[c + q] * (1 - tx) + goal[d + q] * tx) * ty;
      const r = v(0), g = v(1), bl = v(2), al = v(3);
      let best = 0, bd = Infinity;
      for (let i = 0; i < n; i++) {
        const e = (pal[i * 4] - r) ** 2 + (pal[i * 4 + 1] - g) ** 2 + (pal[i * 4 + 2] - bl) ** 2 + (pal[i * 4 + 3] - al) ** 2;
        if (e < bd) { bd = e; best = i; }
      }
      lab[y * W + x] = best;
    }
  }

  // err = rendered - goal. Outside the tile the picture is assumed to continue, so weights are renormalized there.
  const err = new Float32Array(w * h * 4), wx = new Float32Array(w).fill(0), wy = new Float32Array(h).fill(0);
  for (let x = 0; x < W; x++) for (let d = 0; d < K; d++) { const q = ((x / s) | 0) + d - R; if (q >= 0 && q < w) wx[q] += k[(x % s) * K + d]; }
  for (let y = 0; y < H; y++) for (let d = 0; d < K; d++) { const q = ((y / s) | 0) + d - R; if (q >= 0 && q < h) wy[q] += k[(y % s) * K + d]; }
  const kx = new Float32Array(W * K), ky = new Float32Array(H * K);
  for (let x = 0; x < W; x++) for (let d = 0; d < K; d++) { const q = ((x / s) | 0) + d - R; if (q >= 0 && q < w) kx[x * K + d] = k[(x % s) * K + d] / wx[q]; }
  for (let y = 0; y < H; y++) for (let d = 0; d < K; d++) { const q = ((y / s) | 0) + d - R; if (q >= 0 && q < h) ky[y * K + d] = k[(y % s) * K + d] / wy[q]; }
  const add = (x, y, dr, dg, db, da) => {
    const cx = (x / s | 0) - R, cy = (y / s | 0) - R;
    for (let j = 0; j < K; j++) {
      const vy = ky[y * K + j];
      if (!vy) continue;
      for (let i = 0, p = ((cy + j) * w + cx) * 4; i < K; i++, p += 4) {
        const v = vy * kx[x * K + i];
        if (v) { err[p] += v * dr; err[p + 1] += v * dg; err[p + 2] += v * db; err[p + 3] += v * da; }
      }
    }
  };
  const render = () => {
    err.fill(0);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = lab[y * W + x] * 4; add(x, y, pal[c], pal[c + 1], pal[c + 2], pal[c + 3]); }
    for (let i = 0; i < err.length; i++) err[i] -= goal[i];
  };
  render();

  // An edge that sits a fraction of a pixel off moves a pixel's color along the line between the two sides, and only
  // there. So the picture may stray by `slack` of the local contrast in that direction, by `tint` in others.
  const slack = o.slack || 0, wide = o.tint || 0, axis = new Float32Array(w * h * 4), strict = new Float32Array(w * h).fill(1 / (2 * o.noise * o.noise)), ease = new Float32Array(w * h);
  if (slack) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let far = 0, P = 0, Q = 0;
    const near9 = [], i = y * w + x;
    for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) near9.push((v * w + u) * 4);
    for (const a of near9) for (const b of near9) if (a < b) { const d = (goal[a] - goal[b]) ** 2 + (goal[a + 1] - goal[b + 1]) ** 2 + (goal[a + 2] - goal[b + 2]) ** 2 + (goal[a + 3] - goal[b + 3]) ** 2; if (d > far) { far = d; P = a; Q = b; } }
    if (!far) continue;
    for (let q = 0; q < 4; q++) axis[i * 4 + q] = (goal[P + q] - goal[Q + q]) / Math.sqrt(far);
    strict[i] = 1 / (2 * (o.noise * o.noise + wide * wide * far)); ease[i] = Math.max(0, strict[i] - 1 / (2 * (o.noise * o.noise + slack * slack * far)));
  }
  const dataCost = (x, y, dr, dg, db, da) => { // change in squared error if the cell's color changes by d
    const cx = (x / s | 0) - R, cy = (y / s | 0) - R;
    let lin = 0, sq = 0, back = 0;
    for (let j = 0; j < K; j++) {
      const vy = ky[y * K + j];
      if (!vy) continue;
      for (let i = 0, p = ((cy + j) * w + cx) * 4; i < K; i++, p += 4) {
        const v = vy * kx[x * K + i];
        if (!v) continue;
        const f = ease[p >> 2], g = v * strict[p >> 2];
        lin += g * (err[p] * dr + err[p + 1] * dg + err[p + 2] * db + err[p + 3] * da); sq += g * v;
        if (f) { const c = v * (dr * axis[p] + dg * axis[p + 1] + db * axis[p + 2] + da * axis[p + 3]); back += f * c * (2 * (err[p] * axis[p] + err[p + 1] * axis[p + 1] + err[p + 2] * axis[p + 2] + err[p + 3] * axis[p + 3]) + c); }
      }
    }
    return 2 * lin + sq * (dr * dr + dg * dg + db * db + da * da) - back;
  };
  const B = o.border / s, D = B * Math.SQRT1_2; // border price per pixel of length, nearly the same in every direction
  const around = (i, x, y, l) => {
    let e = 0;
    const L = x > 0, Q = x + 1 < W;
    if (L && lab[i - 1] !== l) e += B;
    if (Q && lab[i + 1] !== l) e += B;
    if (y > 0) { if (lab[i - W] !== l) e += B; if (L && lab[i - W - 1] !== l) e += D; if (Q && lab[i - W + 1] !== l) e += D; }
    if (y + 1 < H) { if (lab[i + W] !== l) e += B; if (L && lab[i + W - 1] !== l) e += D; if (Q && lab[i + W + 1] !== l) e += D; }
    return e;
  };
  let rnd = (o.seed || 1) * 2654435761 >>> 0 || 1;
  const random = () => { rnd ^= rnd << 13; rnd ^= rnd >>> 17; rnd ^= rnd << 5; return (rnd >>> 0) / 4294967296; };
  const near = [-1, 1, -W, W, -W - 1, -W + 1, W - 1, W + 1];

  const sweep = (T) => {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, l = lab[i];
      let c = -1;
      const start = (random() * 8) | 0;
      for (let q = 0; q < 8; q++) {
        const e = (start + q) & 7, d = near[e];
        if ((x === 0 && (e === 0 || e === 4 || e === 6)) || (x === W - 1 && (e === 1 || e === 5 || e === 7)) || i + d < 0 || i + d >= lab.length) continue;
        if (lab[i + d] !== l) { c = lab[i + d]; break; }
      }
      if (c < 0) continue;
      const a = l * 4, b = c * 4, dr = pal[b] - pal[a], dg = pal[b + 1] - pal[a + 1], db = pal[b + 2] - pal[a + 2], da = pal[b + 3] - pal[a + 3];
      const e = around(i, x, y, c) - around(i, x, y, l) + dataCost(x, y, dr, dg, db, da);
      if (e <= 0 || random() < Math.exp(-e / T)) { lab[i] = c; add(x, y, dr, dg, db, da); }
    }
  };
  // Swap two cells of one pixel: straightens a border without changing how much of the pixel each color covers.
  const swap = (T) => {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, l = lab[i];
      if (!((x && lab[i - 1] !== l) || (x + 1 < W && lab[i + 1] !== l) || (y && lab[i - W] !== l) || (y + 1 < H && lab[i + W] !== l))) continue;
      const u = x - (x % s) + ((random() * s) | 0), v = y - (y % s) + ((random() * s) | 0), j = v * W + u, c = lab[j];
      if (c === l) continue;
      const a = l * 4, b = c * 4, dr = pal[b] - pal[a], dg = pal[b + 1] - pal[a + 1], db = pal[b + 2] - pal[a + 2], da = pal[b + 3] - pal[a + 3];
      let e = around(i, x, y, c) - around(i, x, y, l);
      lab[i] = c;
      e += around(j, u, v, l) - around(j, u, v, c);
      lab[i] = l;
      if (R) { e += dataCost(x, y, dr, dg, db, da); add(x, y, dr, dg, db, da); e += dataCost(u, v, -dr, -dg, -db, -da); }
      if (e <= 0 || random() < Math.exp(-e / T)) { lab[i] = c; lab[j] = l; if (R) add(u, v, -dr, -dg, -db, -da); }
      else if (R) add(x, y, -dr, -dg, -db, -da);
    }
  };
  // Where the picture is still wrong, try giving a whole pixel (or a quarter) another color: brings back lost details.
  const plant = () => {
    for (const size of s > 1 ? [s, s >> 1] : [1]) for (let y0 = 0; y0 < H; y0 += size) for (let x0 = 0; x0 < W; x0 += size) {
      const p = ((y0 / s | 0) * w + (x0 / s | 0)) * 4;
      if ((err[p] ** 2 + err[p + 1] ** 2 + err[p + 2] ** 2 + err[p + 3] ** 2) * strict[p >> 2] - ease[p >> 2] * (err[p] * axis[p] + err[p + 1] * axis[p + 1] + err[p + 2] * axis[p + 2] + err[p + 3] * axis[p + 3]) ** 2 < 3.1) continue;
      const old = [], x1 = Math.min(W, x0 + size), y1 = Math.min(H, y0 + size);
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) old.push(lab[y * W + x]);
      const put = (get) => { // applies labels cell by cell, returns the total cost change
        let e = 0, q = 0;
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++, q++) {
          const i = y * W + x, l = lab[i], c = get(q);
          if (l === c) continue;
          const a = l * 4, b = c * 4, dr = pal[b] - pal[a], dg = pal[b + 1] - pal[a + 1], db = pal[b + 2] - pal[a + 2], da = pal[b + 3] - pal[a + 3];
          e += around(i, x, y, c) - around(i, x, y, l) + dataCost(x, y, dr, dg, db, da);
          lab[i] = c; add(x, y, dr, dg, db, da);
        }
        return e;
      };
      let best = -1, be = -0.5;
      for (let c = 0; c < n; c++) { const e = put(() => c); if (e < be) { be = e; best = c; } put((q) => old[q]); }
      if (best >= 0) put(() => best);
    }
  };

  const N = o.sweeps;
  for (let t = 0; t < N; t++) {
    const T = (o.start ? 1 : 3) * (1 - t / N) ** 2 + 0.05;
    sweep(T); if (s > 1) { swap(T); swap(T); }
    if (t === (N >> 2) || t === (N >> 1) || t === N - 4) plant();
  }
  for (let t = 0; t < 3; t++) { sweep(0.01); if (s > 1) swap(0.01); }
  // Sample small fluctuations around the solution: their average places borders finer than one cell.
  const final = lab.slice(), same = new Uint8Array(lab.length), S = 15;
  for (let t = 0; t < S; t++) { sweep(0.6); if (s > 1) swap(0.6); for (let i = 0; i < lab.length; i++) if (lab[i] === final[i]) same[i]++; }
  for (let i = 0; i < same.length; i++) same[i] = Math.round((same[i] * 255) / S);
  return { lab: final, sure: same };
}

/* ---------- whole image, tile by tile ---------- */

const HALO = 10; // pixels of overlap, so a tile's result barely depends on where it was cut

async function solveAll(px, w, h, colors, o, start, runTile, progress) {
  const { s } = o, W = w * s, lab = new Uint16Array(W * h * s), sure = new Uint8Array(lab.length);
  const nx = Math.max(1, Math.round(w / 160)), ny = Math.max(1, Math.round(h / 160)), jobs = [];
  let done = 0;
  for (let ty = 0; ty < ny; ty++) for (let tx = 0; tx < nx; tx++) {
    const x0 = Math.floor((w * tx) / nx), x1 = Math.floor((w * (tx + 1)) / nx), y0 = Math.floor((h * ty) / ny), y1 = Math.floor((h * (ty + 1)) / ny);
    const X0 = Math.max(0, x0 - HALO), X1 = Math.min(w, x1 + HALO), Y0 = Math.max(0, y0 - HALO), Y1 = Math.min(h, y1 + HALO), tw = X1 - X0, th = Y1 - Y0;
    const part = new Uint8ClampedArray(tw * th * 4);
    for (let y = 0; y < th; y++) part.set(px.subarray(((Y0 + y) * w + X0) * 4, ((Y0 + y) * w + X1) * 4), y * tw * 4);
    let from;
    if (start) { from = new Uint16Array(tw * th * s * s); for (let y = 0; y < th * s; y++) from.set(start.subarray((Y0 * s + y) * W + X0 * s, (Y0 * s + y) * W + X1 * s), y * tw * s); }
    jobs.push(runTile([part, tw, th, colors, { ...o, start: from, seed: ty * nx + tx + 1 }]).then((r) => {
      for (let y = y0 * s; y < y1 * s; y++) {
        const a = (y - Y0 * s) * tw * s + (x0 - X0) * s, b = a + (x1 - x0) * s;
        lab.set(r.lab.subarray(a, b), y * W + x0 * s); sure.set(r.sure.subarray(a, b), y * W + x0 * s);
      }
      progress('refine', ++done / (nx * ny));
    }));
  }
  await Promise.all(jobs);
  return { lab, sure };
}

// Colors that exist only as a rim between two others are leftovers of blur, not part of the artwork.
function realColors(colors, lab, W, H, s, sigma, chroma) {
  const n = colors.length, all = new Float64Array(n), deep = new Float64Array(n), touch = new Set();
  const r = Math.max(2, Math.round(s * (1.25 + sigma)));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, l = lab[i];
    all[l]++;
    if (x >= r && x + r < W && y >= r && y + r < H && lab[i - r] === l && lab[i + r] === l && lab[i - r * W] === l && lab[i + r * W] === l) deep[l]++;
    if (x + 1 < W && lab[i + 1] !== l) touch.add(Math.min(l, lab[i + 1]) * n + Math.max(l, lab[i + 1]));
  }
  // Rims are a pixel or two wide. Many such colors side by side over a wide area are a soft shadow or a glow.
  const rim = colors.map((_, i) => deep[i] <= 0.2 * all[i]), wide = new Float64Array(n);
  for (let y = 2 * r; y + 2 * r < H; y++) for (let x = 2 * r; x + 2 * r < W; x++) {
    const i = y * W + x;
    if (rim[lab[i]] && [r, 2 * r].every((d) => rim[lab[i - d]] && rim[lab[i + d]] && rim[lab[i - d * W]] && rim[lab[i + d * W]])) wide[lab[i]]++;
  }
  const prem = (c) => measure(...c, chroma);
  const keep = colors.map((c, i) => {
    if (!all[i]) return false;
    if (!rim[i] || wide[i] > 0.2 * all[i]) return true;
    const C = prem(c);
    // A scarce near-copy of a common color is compression noise.
    if (colors.some((b, k) => k !== i && all[k] > all[i] * 8 && prem(b).reduce((e, v, q) => e + (v - C[q]) ** 2, 0) < 55 ** 2 && deep[k] / all[k] > 0.5)) return false;
    const big = colors.map((_, k) => k).filter((k) => k !== i && all[k] > all[i] && touch.has(Math.min(i, k) * n + Math.max(i, k)));
    for (const a of big) for (const b of big) {
      if (a >= b) continue;
      const A = prem(colors[a]), B = prem(colors[b]);
      let dot = 0, len = 0, d = 0;
      for (let q = 0; q < 4; q++) { dot += (C[q] - A[q]) * (B[q] - A[q]); len += (B[q] - A[q]) ** 2; }
      const t = dot / len;
      if (!(t > 0.04 && t < 0.96)) continue;
      for (let q = 0; q < 4; q++) d += (C[q] - A[q] - (B[q] - A[q]) * t) ** 2;
      if (d < 45 ** 2) return false;
    }
    return true;
  });
  return keep.some(Boolean) ? keep : colors.map(() => true);
}

// A color that only occurs in thin strokes was picked from mixtures with its ground. Its purest pixels show it better.
function deepen(colors, lab, px, w, h, s) {
  const W = w * s, mid = (x, y) => lab[(y * s + (s >> 1)) * W + x * s + (s >> 1)], n = colors.length;
  const own = colors.map(() => []), solid = new Float64Array(n), beside = new Float64Array(n * n);
  for (let y = 1; y + 1 < h; y++) for (let x = 1; x + 1 < w; x++) {
    const l = mid(x, y), around = [mid(x - 1, y), mid(x + 1, y), mid(x, y - 1), mid(x, y + 1)];
    own[l].push((y * w + x) * 4);
    if (around.every((k) => k === l)) solid[l]++;
    for (const k of around) if (k !== l) beside[l * n + k]++;
  }
  const thin = colors.map((_, l) => solid[l] < 0.5 * own[l].length);
  return colors.map((c, l) => {
    if (!c[3] || own[l].length < 30 || !thin[l]) return c;
    const row = beside.subarray(l * n, l * n + n).map((v, k) => (thin[k] ? 0 : v)), g = colors[row.indexOf(Math.max(...row))], far = (p) => (px[p] - g[0]) ** 2 + (px[p + 1] - g[1]) ** 2 + (px[p + 2] - g[2]) ** 2;
    if (!g[3]) return c;
    const pure = own[l].sort((a, b) => far(b) - far(a)).slice(0, own[l].length >> 4);
    return [0, 1, 2].map((k) => Math.round(pure.reduce((t, p) => t + px[p + k], 0) / pure.length)).concat(255);
  });
}

// Turns a picture and its candidate colors into { w, h, s, lab, sure, colors } at cell resolution.
async function refine(px, w, h, colors, { photo, fixed, quality }, runTile, progress) {
  const chroma = CHROMA[quality];
  const size = w * h, sigma = photo ? 0 : estimateBlur(px, w, h);
  let s = size <= 1e6 ? 4 : 3;
  if (sigma > 0.9) s = Math.min(s, 2);
  if (photo) s = Math.min(s, 3);
  const stain = photo ? 0 : Math.min(0.1, tint(px, w, h)), clean = quality === 'high' || (quality === 'medium' && !photo && stain < 0.008); // ringing from a sharp resize is not color noise
  // Noise: how far flat areas stray from the palette.
  const prem = colors.map((c) => measure(...c, chroma)), miss = [];
  for (let i = 0, step = Math.max(1, Math.floor(size / 40000)); i < size; i += step) {
    const p = i * 4, q = measure(px[p], px[p + 1], px[p + 2], px[p + 3], chroma);
    let m = Infinity;
    for (const c of prem) m = Math.min(m, (c[0] - q[0]) ** 2 + (c[1] - q[1]) ** 2 + (c[2] - q[2]) ** 2 + (c[3] - q[3]) ** 2);
    miss.push(m);
  }
  miss.sort((a, b) => a - b);
  const noise = clamp(Math.sqrt(miss[Math.floor(miss.length * 0.6)] / 3) * 1.6, clean ? (s === 4 ? 4 : 9) : { medium: 11, low: 16 }[quality], 18); // coarser cells cannot match a pixel as exactly
  const off = photo ? 0 : misfit(px, w, h, sigma) ?? (quality === 'high' ? 0 : 0.08), slack = off < 0.01 ? 0 : Math.min(0.1, off * 3); // neighbouring pixels stray together, so more than one alone would
  const o = { s, chroma, sigma, noise, slack, tint: slack && stain, border: photo ? 2.5 : slack ? 3 : 4 };
  let r = await solveAll(px, w, h, colors, { ...o, sweeps: 10 }, null, runTile, (k, v) => progress(k, v * 0.4));
  let use = colors, start = r.lab;
  if (!fixed) {
    const keep = realColors(colors, r.lab, w * s, h * s, s, sigma, chroma);
    use = (photo || quality !== 'high' ? colors : deepen(colors, r.lab, px, w, h, s)).filter((_, i) => keep[i]);
    if (use.length < colors.length) start = null; // the freed rims must be divided again from scratch
  }
  r = await solveAll(px, w, h, use, { ...o, sweeps: 45 }, start, runTile, (k, v) => progress(k, 0.4 + v * 0.6));
  return { w: w * s, h: h * s, s, lab: Int32Array.from(r.lab), sure: r.sure, colors: use, sigma, slack, noise };
}

// Area average.
function shrink(px, w, h, W, H) {
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const x0 = (x * w) / W, x1 = ((x + 1) * w) / W, y0 = (y * h) / H, y1 = ((y + 1) * h) / H, s = [0, 0, 0, 0];
    let area = 0;
    for (let v = Math.floor(y0); v < Math.min(h, y1); v++) for (let u = Math.floor(x0); u < Math.min(w, x1); u++) {
      const c = (Math.min(u + 1, x1) - Math.max(u, x0)) * (Math.min(v + 1, y1) - Math.max(v, y0)), p = (v * w + u) * 4, a = c * px[p + 3];
      s[0] += a * px[p]; s[1] += a * px[p + 1]; s[2] += a * px[p + 2]; s[3] += a; area += c;
    }
    const q = (y * W + x) * 4;
    if (s[3]) { out[q] = s[0] / s[3]; out[q + 1] = s[1] / s[3]; out[q + 2] = s[2] / s[3]; }
    out[q + 3] = s[3] / area;
  }
  return out;
}

// A picture enlarged by repeating pixels changes only where a new source pixel starts. Finds, for each source pixel,
// one copy of it: [columns, rows], or null for other pictures.
function repeated(px, w, h) {
  const data = new Uint32Array(px.buffer, px.byteOffset, w * h);
  const find = (n, m, along, side) => {
    const change = [];
    for (let i = 1; i < n; i++) for (let k = 0; k < m; k++) if (data[k * side + i * along] !== data[k * side + (i - 1) * along]) { change.push(i); break; }
    for (let K = Math.max(1, n >> 4); K < n * 0.95 && change.length > Math.max(12, K * 0.3); K++) for (const c of [0.5, 0]) { // resizers sample pixel centers or corners
      let used = 0; // every change begins another source pixel; a start on a half may be rounded either way
      if (change.every((i) => (used = Math.max(used + 1, Math.floor(((i + c - 1) * K) / n - 1e-4) + 1)) <= ((i + c) * K) / n + 1e-4))
        return Array.from({ length: K }, (_, y) => clamp(Math.round(((y + 0.5) * n) / K - c), 0, n - 1));
    }
    return null;
  };
  const X = find(w, h, 1, w), Y = X && find(h, w, w, 1);
  return Y && Math.abs(X.length / w - Y.length / h) < 0.02 ? [X, Y] : null;
}

// Shapes are solid, so see-through areas (glass, soft shadows) are painted as they look on white. Null when only
// the edges are see-through, as usual.
function onWhite(px, w, h) {
  let n = 0;
  for (let y = 1; y + 1 < h; y++) for (let x = 1; x + 1 < w; x++) {
    const i = (y * w + x) * 4 + 3;
    if (px[i] < 8 || px[i] > 247) continue;
    let lo = 255, hi = 0;
    for (let v = -1; v < 2; v++) for (let u = -1; u < 2; u++) { const a = px[i + (v * w + u) * 4]; lo = Math.min(lo, a); hi = Math.max(hi, a); }
    if (hi - lo < 40) n++;
  }
  return n > Math.max(20, w * h * 0.0005) ? flatten(px, [255, 255, 255]) : null;
}
// What is white only because nothing was there becomes transparent again.
function reopen(seg, px, w, h) {
  const { lab, colors, s } = seg, W = seg.w, white = colors.map((c) => c[3] && Math.min(c[0], c[1], c[2]) > 247), clear = colors.push([255, 255, 255, 0, 255]) - 1;
  for (let y = 0; y < seg.h; y++) for (let x = 0; x < W; x++) if (white[lab[y * W + x]]) {
    const u = clamp((x + 0.5) / s - 0.5, 0, w - 1), v = clamp((y + 0.5) / s - 0.5, 0, h - 1), i = u | 0, j = v | 0, a = (p, q) => px[(Math.min(h - 1, j + q) * w + Math.min(w - 1, i + p)) * 4 + 3];
    if ((a(0, 0) * (1 - u + i) + a(1, 0) * (u - i)) * (1 - v + j) + (a(0, 1) * (1 - u + i) + a(1, 1) * (u - i)) * (v - j) < 128) lab[y * W + x] = clear;
  }
}

// The slow, faithful replacement for segment(). runTile(args) runs solve(...args) somewhere, e.g. on another core.
export async function preciseSegment(src, w, h, o, runTile, progress = () => {}) {
  let px = o.alpha === 'flat' ? flatten(src, o.background || [255, 255, 255]) : src, full;
  const real = repeated(px, w, h);
  if (real) {
    const [X, Y] = real, small = new Uint8ClampedArray(X.length * Y.length * 4);
    Y.forEach((y, j) => X.forEach((x, i) => small.set(px.subarray((y * w + x) * 4, (y * w + x) * 4 + 4), (j * X.length + i) * 4)));
    px = small; full = [w, h]; w = X.length; h = Y.length;
  }
  if (!o.aa && o.type !== 'photo') { const seg = segment(px, w, h, o, progress); return full ? { ...seg, px, full } : seg; } // hard edges hold nothing finer than a pixel
  const blurred = o.type === 'photo' ? 0 : estimateBlur(px, w, h);
  // Enlarged or out of focus: fewer pixels hold everything there is to see.
  // shortcut: above 2 MP the picture is reduced to 2 MP, for memory and time; raise it if hairlines in huge scans matter.
  const f = Math.max(blurred > 0.8 ? Math.min(4, blurred / 0.42) : 1, Math.sqrt((w * h) / 2e6));
  if (f > 1) {
    const lw = Math.max(1, Math.round(w / f)), lh = Math.max(1, Math.round(h / f));
    px = shrink(px, w, h, lw, lh); full ||= [w, h]; w = lw; h = lh;
  }
  const glass = px, solid = onWhite(px, w, h);
  if (solid) px = solid;
  const g = segment(px, w, h, { ...o, removeBg: 'none', cluster: true, minPixels: 0, sensitivity: Math.min(2, o.sensitivity + 1), complexity: Math.min(100, o.complexity + 20) }, progress);
  const fixed = o.colorMode === 'fixed', used = new Set(g.lab), colors = g.colors.filter((_, i) => fixed || used.has(i));
  const fine = await refine(px, w, h, colors, { photo: o.type === 'photo', fixed, quality: o.quality }, runTile, progress);
  if (solid) reopen(fine, glass, w, h);
  const seg = tidy(fine, px, o);
  return full || solid ? { ...seg, px, full } : seg;
}
