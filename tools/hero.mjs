// Draws the start-page picture from real terrain: the view from Gornergrat to the Matterhorn.
import fs from 'node:fs';
import { Terrain, sharpen } from '../js/terrain.js';
const T = new Terrain(), la = 45.9834, lo = 7.7847, a0 = 236, a1 = 292, W = 800, H = 480;
if (await T.load(la, lo)) throw new Error('tiles missing');
const limits = [5000, 9000, 16000, 250000];
const { bands, step } = sharpen(await T.skylines(la, lo, T.height(la, lo) + 2, 0.2, limits), [{ az: 265.5, el: 7.95, dist: 9800 }], limits);
const k = W / (a1 - a0), y = e => (330 - e * k * 1.15).toFixed(1);
let s = '';
['#8ba3b7', '#64809a', '#3a5570', '#16243a'].forEach((c, i) => {
  const b = bands[3 - i]; let d = `M0 ${H}`;
  for (let j = a0 / step; j <= a1 / step + 0.01; j++) d += `L${((j * step - a0) * k).toFixed(1)} ${Math.min(H, y(b[Math.round(j)]))}`;
  s += `<path fill="${c}" d="${d}L${W} ${H}Z"/>`;
});
const mx = (265.5 - a0) * k, my = +y(7.95);
const svg = `<svg class="hero" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMax slice" role="img" aria-label="Skyline with the Matterhorn labeled"><defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#5f86a8"/><stop offset=".75" stop-color="#dfe3df"/></linearGradient></defs><path fill="url(#sky)" d="M0 0h${W}v${H}H0z"/>${s}<path stroke="#16243a" stroke-width="2" d="M${mx} ${my - 4}v-34"/><circle cx="${mx}" cy="${my}" r="5" fill="#ffd23f" stroke="#16243a" stroke-width="2"/><rect x="${mx - 62}" y="${my - 70}" width="124" height="33" rx="6" fill="#ffd23f"/><text x="${mx}" y="${my - 47}" text-anchor="middle" font-size="20" font-weight="700" fill="#16243a">Matterhorn</text></svg>`;
const f = new URL('../index.html', import.meta.url), t = fs.readFileSync(f, 'utf8');
fs.writeFileSync(f, t.replace(/<!--HERO-->|<svg class="hero"[\s\S]*?<\/svg>/, svg));
