// Renders the start page's pictures from real elevation data, lit by a low morning sun.
// node tools/panorama.mjs <out dir> [tile cache dir]; writes raw RGBA plus a size in each name.
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { Terrain } from '../js/terrain.js';
import { destination, elevAngle, RAD } from '../js/geo.js';
const [out, cache = out] = process.argv.slice(2);
const get = u => new Promise((ok, no) => {
  const p = `${cache}/${u.split('terrarium/')[1].replaceAll('/', '_')}`, done = () => ok(new Response(fs.readFileSync(p)));
  if (fs.existsSync(p) && fs.statSync(p).size) done(); else execFile('curl', ['-sf', '-o', p, u], e => (e ? no(e) : done()));
});
const LEVELS = [{ z: 13, r: 12500 }, { z: 11, r: 32000 }, { z: 10, r: 100000 }, { z: 8, r: 250000 }];
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t), clamp = v => Math.max(0, Math.min(1, v));
const ROCK = [92, 78, 104], SNOW = [214, 208, 232], MEADOW = [52, 50, 78], GLOW = [255, 150, 108], SHADE = [62, 62, 118], HAZE = [201, 172, 200];

async function render(name, { lat, lon, az, span, w, h, base, sun, snow, haze = 42000, levels = LEVELS }) {
  const T = new Terrain(get, levels); if (await T.load(lat, lon)) throw new Error('tiles missing');
  const h0 = T.height(lat, lon) + 12, px = new Uint8ClampedArray(w * h * 4), deg = span / w;
  const s = [Math.sin(sun[0] * RAD) * Math.cos(sun[1] * RAD), Math.cos(sun[0] * RAD) * Math.cos(sun[1] * RAD), Math.sin(sun[1] * RAD)];
  for (let x = 0; x < w; x++) {
    const a = az - span / 2 + (x + 0.5) * deg; let top = h; // lowest row not yet covered
    for (let d = 150; d < 180000 && top > 0; d += Math.max(7, d * 0.0016)) {
      const [la, lo] = destination(lat, lon, a, d), z = T.height(la, lo, d); if (z === null) continue;
      const y = Math.round(h - (elevAngle(h0, z, d) - base) / deg); if (y >= top) continue;
      const e = Math.max(22, d * 0.004), dLat = e / 111195, dLon = dLat / Math.cos(la * RAD);
      const gx = (T.height(la, lo + dLon, d) - T.height(la, lo - dLon, d)) / (2 * e), gy = (T.height(la + dLat, lo, d) - T.height(la - dLat, lo, d)) / (2 * e);
      const k = 1 / Math.hypot(gx, gy, 1), lit = clamp((-gx * s[0] - gy * s[1] + s[2]) * k * 1.25), steep = Math.hypot(gx, gy);
      const white = clamp((z - snow) / 500) * clamp(1.9 - steep), high = clamp((z - snow + 900) / 900);
      let c = mix(mix(MEADOW, ROCK, high), SNOW, white);
      c = mix(mix(c, SHADE, 0.45), mix(c, GLOW, 0.42 * clamp((z - snow + 1200) / 1500)).map(v => v * 1.08), lit ** 0.8); // valleys still in shadow
      c = mix(c, HAZE, 1 - Math.exp(-d / haze));
      for (let r = Math.max(0, y); r < top; r++) { const i = (r * w + x) * 4; px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; px[i + 3] = 255; }
      top = Math.max(0, y);
    }
  }
  fs.writeFileSync(`${out}/${name}_${w}x${h}.raw`, px); console.log(name);
}
const jobs = {
  hero: { lat: 45.9834, lon: 7.7847, az: 266, span: 76, w: 3600, h: 1260, base: -12, sun: [152, 11], snow: 2900 },
  gornergrat: { lat: 45.9834, lon: 7.7847, az: 265, span: 24, w: 640, h: 400, base: -2.5, sun: [152, 11], snow: 2900 },
  seattle: { lat: 47.6295, lon: -122.3599, az: 152, span: 10, w: 640, h: 400, base: -2.3, sun: [70, 14], snow: 1900, haze: 160000 },
  kala: { lat: 27.9956, lon: 86.8285, az: 103, span: 44, w: 640, h: 400, base: 1, sun: [200, 20], snow: 5600 },
};
for (const [n, j] of Object.entries(jobs)) if (!process.argv[4] || process.argv[4].split(',').includes(n)) await render(n, j);
