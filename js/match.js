// Works out which way a photo faces by fitting its ridge line to the terrain's.
import { RAD, mod, angDiff, lookBasis, project } from './geo.js';

/** Find the sky/land boundary: the path across the picture with a strong edge
 *  on it and little going on above it. Returns a y per column, and how clear it is. */
export function findRidge({ data, width: w, height: h }) {
  const lum = new Float32Array(w * h), blue = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) { const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2]; lum[i] = (r + 2 * g + b) / 4; blue[i] = b - r; }
  const edge = new Float32Array(w * h), cost = new Float32Array(w * h);
  const at = (a, x, y) => a[Math.max(0, Math.min(h - 1, y)) * w + x];
  for (let x = 0; x < w; x++) {
    let busy = 0;
    for (let y = 0; y < h; y++) {
      // Three rows either side, so grain averages out.
      let dl = 0, db = 0;
      for (let k = 0; k < 3; k++) { dl += at(lum, x, y - 1 - k) - at(lum, x, y + k); db += at(blue, x, y - 1 - k) - at(blue, x, y + k); }
      const e = Math.min(60, Math.hypot(dl / 3, db / 3)); // either side may be brighter: snow beats blue sky
      edge[y * w + x] = e;
      cost[y * w + x] = y < 2 || y > h - 3 ? 60 : 40 - e + Math.min(45, busy * 0.12);
      if (y > 2) busy += Math.max(0, edge[(y - 3) * w + x] - 9);
    }
  }
  const J = 6, best = new Float32Array(cost), from = new Int16Array(w * h);
  for (let x = 1; x < w; x++) for (let y = 0; y < h; y++) {
    let m = 1e9, k = y;
    for (let d = -J; d <= J; d++) {
      const q = y + d; if (q < 0 || q >= h) continue;
      const c = best[q * w + x - 1] + Math.abs(d) * 1.5; if (c < m) { m = c; k = q; }
    }
    best[y * w + x] += m; from[y * w + x] = k;
  }
  const ys = new Float32Array(w), sure = new Float32Array(w);
  let y = 0; for (let q = 1; q < h; q++) if (best[q * w + w - 1] < best[y * w + w - 1]) y = q;
  for (let x = w - 1; x >= 0; x--) { ys[x] = y; sure[x] = Math.min(1, edge[y * w + x] / 18); y = from[y * w + x]; }
  return { ys, sure, w, h };
}

/** Compare a ridge with the surrounding skyline. Focal lengths are in units of
 *  the ridge image's pixels. Returns the best few fits, best first. */
export async function matchRidge(ridge, sky, { focal = null, dir = null, spread = 180 } = {}) {
  const { ys, sure, w, h } = ridge, { line, step } = sky, n = line.length, long = Math.max(w, h);
  const el = az => { const c = mod(az / step, n), i = Math.floor(c), t = c - i; return line[i] * (1 - t) + line[(i + 1) % n] * t; };
  const all = []; for (let x = 2; x < w - 2; x++) all.push(x);
  const every = Math.max(1, Math.round(all.length / 90)), cols = all.filter((_, i) => i % every === 0);
  const m = cols.length; if (m < 12) return { fits: [], sure: false, relief: 0 };
  const fs = [];
  if (focal) fs.push(...[0.94, 0.97, 1, 1.03, 1.06].map(k => k * focal));
  else for (let f = long / 2 / Math.tan(38 * RAD), end = long / 2 / Math.tan(5 * RAD); f < end; f *= 1.12) fs.push(f);
  const weight = cols.map(x => 0.15 + sure[x]), total = weight.reduce((a, b) => a + b);
  const u = cols.map(x => (x - w / 2) / w), obs = cols.map(x => ys[x]);
  // How far the ridge strays from a straight line: the shape there is to match.
  let s0 = 0, s1 = 0, s2 = 0, r0 = 0, r1 = 0;
  for (let i = 0; i < m; i++) { const k = weight[i]; s0 += k; s1 += k * u[i]; s2 += k * u[i] * u[i]; r0 += k * obs[i]; r1 += k * obs[i] * u[i]; }
  const sl = (s0 * r1 - s1 * r0) / (s0 * s2 - s1 * s1 + 1e-9), ic = (r0 - sl * s1) / s0;
  const relief = Math.sqrt(obs.reduce((s, y, i) => s + weight[i] * (y - ic - sl * u[i]) ** 2, 0) / total);
  const cap = h * 0.06, res = new Float32Array(m), found = [];
  let tick = performance.now();
  for (const f of fs) {
    const off = cols.map(x => Math.atan((x - w / 2) / f) / RAD), sec = off.map(o => 1 / Math.cos(o * RAD));
    const daz = Math.max(step, Math.min(0.5, 6 * (w / 320) / f / RAD));
    const from = dir === null ? 0 : dir - spread, to = dir === null ? 360 - daz : dir + spread;
    for (let az = from; az <= to; az += daz) {
      for (let i = 0; i < m; i++) res[i] = obs[i] - (h / 2 - f * Math.tan(Math.max(-10, el(az + off[i])) * RAD) * sec[i]);
      // Height offset and tilt are free; start from the median so trees don't drag it.
      let a = Float32Array.from(res).sort()[m >> 1], b = 0;
      for (let pass = 0; pass < 4; pass++) {
        let t0 = 0, t1 = 0, t2 = 0, q0 = 0, q1 = 0; const lim = cap * (pass < 2 ? 2 : 1);
        for (let i = 0; i < m; i++) {
          if (Math.abs(res[i] - a - b * u[i]) > lim) continue;
          const k = weight[i]; t0 += k; t1 += k * u[i]; t2 += k * u[i] * u[i]; q0 += k * res[i]; q1 += k * res[i] * u[i];
        }
        if (t0 < total * 0.2) break;
        b = Math.max(-0.1 * w, Math.min(0.1 * w, (t0 * q1 - t1 * q0) / (t0 * t2 - t1 * t1 + 1e-9))); a = (q0 - b * t1) / t0;
      }
      if (Math.abs(a) > f * 0.55) continue; // would need an extreme up or down tilt
      let err = 0, wiggle = 0, mean = 0;
      for (let i = 0; i < m; i++) { err += weight[i] * Math.min(cap, Math.abs(res[i] - a - b * u[i])); mean += res[i] - obs[i]; }
      mean /= m;
      for (let i = 0; i < m; i++) wiggle += (res[i] - obs[i] - mean) ** 2;
      // A flat stretch of terrain fits anything a bit, so ask it to explain some shape.
      const flat = Math.max(0, 1 - Math.sqrt(wiggle / m) / (relief + 1));
      found.push({ az: mod(az, 360), f, a, b, score: err / total + flat * relief * 0.35 + Math.abs(b / w) * cap * 1.5 });
      if (performance.now() - tick > 30) { await new Promise(r => setTimeout(r)); tick = performance.now(); }
    }
  }
  found.sort((p, q) => p.score - q.score);
  const apart = (t, c) => Math.abs(angDiff(t.az, c.az)) > Math.max(1.5, Math.min(6, 0.15 * w / c.f / RAD));
  const top = [];
  for (const c of found) { if (top.every(t => apart(t, c))) top.push(c); if (top.length === 8) break; }

  // Polish each with the exact camera projection.
  const out = top.map(c => {
    const V = { w, h, yaw: 0, pitch: 0 };
    const cost = p => {
      const B = lookBasis(p[0], p[1], p[2]), span = Math.atan(w / 2 / p[3]) / RAD + 3; V.f = p[3];
      const pts = [];
      for (let d = -span; d <= span; d += Math.max(step, span / 200)) { const q = project(B, p[0] + d, Math.max(-10, el(p[0] + d)), V); if (q) pts.push(q); }
      let s = 0, j = 0;
      for (let i = 0; i < m; i++) {
        while (j < pts.length - 2 && pts[j + 1][0] < cols[i]) j++;
        const [x0, y0] = pts[j], [x1, y1] = pts[j + 1], t = Math.max(0, Math.min(1, (cols[i] - x0) / (x1 - x0 || 1)));
        s += weight[i] * Math.min(cap, Math.abs(obs[i] - (y0 + (y1 - y0) * t)));
      }
      return s / total + Math.abs(p[2]) * cap * 0.01;
    };
    let p = [c.az, Math.atan(c.a / c.f) / RAD, Math.atan(c.b / w) / RAD, c.f], e = Infinity;
    for (const r of [p[2], -p[2], 0]) { const q = [p[0], p[1], r, p[3]], v = cost(q); if (v < e) { e = v; p = q; } }
    const px = (w / 320) / c.f / RAD;
    for (let size = [px * 4, px * 4, 1, c.f * 0.04], it = 0; it < 9; it++, size = size.map(v => v * 0.62))
      for (let k = 0; k < 4; k++) for (const s of [-1, 1]) for (let hop = 0; hop < 4; hop++) {
        const q = [...p]; q[k] += s * size[k];
        if (Math.abs(q[2]) > 10 || (focal && Math.abs(q[3] / focal - 1) > 0.1)) break;
        const v = cost(q); if (v < e) { e = v; p = q; } else break;
      }
    return { az: mod(p[0], 360), pitch: p[1], roll: p[2], f: p[3], err: e };
  }).sort((p, q) => p.err - q.err);
  const fits = [];
  for (const c of out) if (fits.length < 5 && fits.every(t => apart(t, c))) fits.push(c);
  const [one, two] = fits;
  // Trust it only if the line fits tightly, has shape, and beats the runner-up.
  const sureFit = !!one && relief > h * 0.012 && one.err < Math.min(h * 0.022, relief * 0.5) && (!two || one.err < two.err * 0.72);
  return { fits, sure: sureFit, relief };
}
