// Elevation from the public "Terrain Tiles" dataset on AWS (terrarium PNGs).
import { RAD, destination, elevAngle } from './geo.js';
const BASE = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
export const MAX_RANGE = 250000;
// Fine tiles close by, coarse ones far away.
const LEVELS = [{ z: 12, r: 9000 }, { z: 10, r: 100000 }, { z: 8, r: MAX_RANGE }];

/** Minimal PNG decoder (8-bit RGB/RGBA). Going through a canvas would let
 *  colour management or anti-fingerprinting noise corrupt the heights. */
export async function decodeTile(buf) {
  const b = new Uint8Array(buf), dv = new DataView(buf);
  let p = 8, w = 0, h = 0, ch = 3; const parts = [];
  while (p < b.length) {
    const len = dv.getUint32(p), type = String.fromCharCode(...b.subarray(p + 4, p + 8));
    if (type === 'IHDR') {
      w = dv.getUint32(p + 8); h = dv.getUint32(p + 12);
      const ct = b[p + 17];
      if (b[p + 16] !== 8 || (ct !== 2 && ct !== 6) || b[p + 20]) throw new Error('unsupported PNG');
      ch = ct === 6 ? 4 : 3;
    } else if (type === 'IDAT') parts.push(b.subarray(p + 8, p + 8 + len));
    p += 12 + len;
  }
  const raw = new Uint8Array(await new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  const stride = w * ch, out = new Float32Array(w * h);
  let prev = new Uint8Array(stride), cur = new Uint8Array(stride);
  for (let y = 0, q = 0; y < h; y++) {
    const f = raw[q++];
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? cur[i - ch] : 0, u = prev[i], c = i >= ch ? prev[i - ch] : 0;
      let add = 0;
      if (f === 1) add = a; else if (f === 2) add = u; else if (f === 3) add = (a + u) >> 1;
      else if (f === 4) {
        const t = a + u - c, pa = Math.abs(t - a), pb = Math.abs(t - u), pc = Math.abs(t - c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? u : c;
      }
      cur[i] = raw[q++] + add;
    }
    for (let x = 0; x < w; x++) out[y * w + x] = cur[x * ch] * 256 + cur[x * ch + 1] + cur[x * ch + 2] / 256 - 32768;
    [prev, cur] = [cur, prev];
  }
  return { w, data: out };
}

const tx = (lon, n) => ((lon + 180) / 360) * n;
const ty = (lat, n) => {
  const s = Math.sin(Math.max(-85, Math.min(85, lat)) * RAD);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
};

export class Terrain {
  constructor(fetcher = u => fetch(u)) { this.tiles = new Map(); this.fetcher = fetcher; this.failed = 0; this.wanted = 0; }

  async load(lat, lon, onProgress = () => {}) {
    const need = new Set();
    for (const { z, r } of LEVELS) {
      const n = 2 ** z, size = (40075016 * Math.cos(lat * RAD)) / n, k = Math.ceil(r / size);
      const cx = Math.floor(tx(lon, n)), cy = Math.floor(ty(lat, n));
      const fx = tx(lon, n), fy = ty(lat, n);
      for (let dy = -k; dy <= k; dy++) for (let dx = -k; dx <= k; dx++) {
        const X = cx + dx, Y = cy + dy;
        const gx = Math.max(X - fx, fx - X - 1, 0), gy = Math.max(Y - fy, fy - Y - 1, 0);
        if (Y >= 0 && Y < n && Math.hypot(gx, gy) * size <= r) need.add(`${z}/${((X % n) + n) % n}/${Y}`);
      }
    }
    for (const key of this.tiles.keys()) if (!need.has(key)) this.tiles.delete(key);
    const todo = [...need].filter(key => !this.tiles.has(key));
    this.wanted = need.size; this.failed = 0;
    let done = 0;
    await Promise.all(Array.from({ length: 10 }, async () => {
      while (todo.length) {
        const key = todo.shift();
        try {
          const r = await this.fetcher(`${BASE}/${key}.png`);
          if (!r.ok) throw new Error(r.status);
          this.tiles.set(key, await decodeTile(await r.arrayBuffer()));
        } catch { this.failed++; }
        onProgress(++done / (done + todo.length));
      }
    }));
    return this.failed;
  }

  sample(z, lat, lon) {
    const n = 2 ** z, x = tx(lon, n), y = ty(lat, n), X = Math.floor(x), Y = Math.floor(y);
    const t = this.tiles.get(`${z}/${((X % n) + n) % n}/${Y}`);
    if (!t) return null;
    const px = (x - X) * t.w - 0.5, py = (y - Y) * t.w - 0.5, m = t.w - 1;
    const x0 = Math.max(0, Math.min(m, Math.floor(px))), y0 = Math.max(0, Math.min(m, Math.floor(py)));
    const x1 = Math.min(m, x0 + 1), y1 = Math.min(m, y0 + 1);
    const ax = Math.max(0, Math.min(1, px - x0)), ay = Math.max(0, Math.min(1, py - y0)), d = t.data, w = t.w;
    return (d[y0 * w + x0] * (1 - ax) + d[y0 * w + x1] * ax) * (1 - ay) + (d[y1 * w + x0] * (1 - ax) + d[y1 * w + x1] * ax) * ay;
  }

  /** Height in metres at a point dist metres from the viewer, or null. */
  height(lat, lon, dist = 0) {
    for (const { z, r } of LEVELS) if (dist <= r) {
      const h = this.sample(z, lat, lon);
      if (h !== null) return h;
    }
    return null;
  }

  /** Highest terrain angle along a bearing, stopping at `until` metres. */
  maxAngle(lat, lon, h0, az, until, from = 60) {
    let best = -90;
    for (let d = from; d < until; d += Math.max(30, d * 0.008)) {
      const [la, lo] = destination(lat, lon, az, d), h = this.height(la, lo, d);
      if (h !== null) { const e = elevAngle(h0, Math.max(h, 0), d); if (e > best) best = e; }
    }
    return best;
  }

  /** Skylines per distance band, nearest first; each holds the angle per azimuth step. */
  async skylines(lat, lon, h0, step = 0.5, bands = [4000, 15000, 45000, MAX_RANGE]) {
    const n = Math.round(360 / step), out = bands.map(() => new Float32Array(n).fill(-90));
    for (let i = 0; i < n; i++) {
      let d = 60;
      for (let b = 0; b < bands.length; b++) for (; d < bands[b]; d += Math.max(30, d * 0.01)) {
        const [la, lo] = destination(lat, lon, i * step, d), h = this.height(la, lo, d);
        if (h === null) continue;
        const e = elevAngle(h0, Math.max(h, 0), d);
        if (e > out[b][i]) out[b][i] = e;
      }
      if (i % 60 === 59) await new Promise(r => setTimeout(r));
    }
    return { step, bands: out };
  }
}

/** Elevation tiles round off sharp summits. Pull each skyline up to the surveyed
 *  height of the peaks on it so drawn mountains meet their markers. */
export function sharpen(sky, peaks, limits = [4000, 15000, 45000, MAX_RANGE]) {
  for (const p of peaks) {
    const line = sky.bands[limits.findIndex(l => p.dist < l)], n = line.length, c = p.az / sky.step;
    const at = i => ((i % n) + n) % n, lift = p.el - line[at(Math.round(c))];
    if (lift <= 0 || lift > 4) continue;
    const reach = Math.max(1, Math.round(lift * 0.6 / sky.step));
    for (let i = Math.round(c) - reach; i <= Math.round(c) + reach; i++)
      line[at(i)] += lift * (1 - Math.abs(i - Math.round(c)) / (reach + 1));
  }
  return sky;
}
