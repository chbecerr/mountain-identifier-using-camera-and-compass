// Notable peaks, stored in 10-degree cells: [name, lat, lon, ele, score, wiki, localName]
import { RAD, distBearing, elevAngle } from './geo.js';
import { MAX_RANGE } from './terrain.js';

export function cellsAround(lat, lon, range = MAX_RANGE) {
  const dLat = range / 111000, out = new Set();
  const la0 = Math.max(-90, lat - dLat), la1 = Math.min(89.99, lat + dLat);
  const c = Math.cos(Math.min(89, Math.max(Math.abs(la0), Math.abs(la1))) * RAD);
  const dLon = Math.min(180, dLat / c);
  for (let a = Math.floor((la0 + 90) / 10); a <= Math.floor((la1 + 90) / 10); a++)
    for (let b = Math.floor((lon - dLon + 180) / 10); b <= Math.floor((lon + dLon + 180) / 10); b++)
      out.add(`${a}_${((b % 36) + 36) % 36}`);
  return [...out];
}

export async function loadPeaks(lat, lon, getJSON) {
  const index = new Set(await getJSON('data/index.json'));
  const cells = await Promise.all(cellsAround(lat, lon).filter(c => index.has(c)).map(c => getJSON(`data/${c}.json`)));
  const out = [];
  for (const [name, la, lo, ele, score, wiki, local] of cells.flat()) {
    if (Math.abs(la - lat) > 2.5) continue;
    const { dist, az } = distBearing(lat, lon, la, lo);
    if (dist < 150 || dist > MAX_RANGE) continue;
    out.push({ name, lat: la, lon: lo, ele, score, wiki, local, dist, az });
  }
  return out;
}

/** Keep the peaks that can be seen from here and give each an apparent angle. */
export async function visiblePeaks(peaks, terrain, lat, lon, h0) {
  const out = []; let n = 0;
  for (const p of peaks) {
    // A minor hill is not worth a label from very far away.
    if (p.dist > 60000 + p.score * 12000) continue;
    const g = terrain.height(p.lat, p.lon, p.dist);
    let ele = p.ele;
    if (ele === null || (g !== null && p.dist < 45000 && Math.abs(ele - g) > 400)) ele = g;
    if (ele === null) continue;
    const el = elevAngle(h0, ele, p.dist);
    if (++n % 150 === 0) await new Promise(r => setTimeout(r));
    // Terrain just below a summit belongs to the same mountain, so stop short of it.
    const until = p.dist - Math.max(250, p.dist * 0.02);
    const block = terrain.maxAngle(lat, lon, h0, p.az, until);
    if (block > el + 0.06) continue;
    // On open water or plains with no data, the horizon still hides things.
    const dip = -Math.sqrt(Math.max(0, h0) * 2 / 6371000) / RAD;
    if (el < dip - 0.05) continue;
    out.push({ ...p, ele, el });
  }
  // Prefer famous, tall-looking and near.
  for (const p of out) p.rank = p.score + Math.max(0, p.el) * 2.5 + Math.min(10, (p.ele / p.dist) * 60) - p.dist / 40000;
  return out.sort((a, b) => b.rank - a.rank);
}
