// The "where was this taken, and which way?" screen.
import { RAD, destination } from './geo.js';
import { parseCoords } from './coords.js';
const $ = id => document.getElementById(id);
let L, map, resolve, dir = null, wedge, searchedAt = 0;

export const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const NAMES = ['North', 'Northeast', 'East', 'Southeast', 'South', 'Southwest', 'West', 'Northwest'];

function setDir(d) {
  dir = d;
  for (const b of $('dirs').children) b.setAttribute('aria-pressed', String(b.dataset.dir === (d === null ? '' : String(d))));
  drawWedge();
}
function drawWedge() {
  wedge?.remove(); wedge = null;
  if (!map || dir === null) return;
  const c = map.getCenter(), reach = 40075016 * Math.cos(c.lat * RAD) / 2 ** (map.getZoom() + 8) * 95;
  const pts = [[c.lat, c.lng]];
  for (let a = -30; a <= 30; a += 6) { const [la, lo] = destination(c.lat, c.lng, dir + a, reach); pts.push([la, c.lng + ((lo - c.lng + 540) % 360) - 180]); }
  wedge = L.polygon(pts, { color: '#232147', weight: 2, fillColor: '#ff8f6b', fillOpacity: 0.55, interactive: false }).addTo(map);
}

for (const [i, name] of [...NAMES.entries(), [-1, 'Not sure']]) {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = name; b.dataset.dir = i < 0 ? '' : i * 45;
  b.onclick = () => setDir(i < 0 ? null : i * 45);
  $('dirs').append(b);
}

async function openMap(start) {
  if (!L) {
    const css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: 'vendor/leaflet.css' });
    await Promise.all([new Promise(r => { css.onload = css.onerror = r; document.head.append(css); }), import('../vendor/leaflet.js').then(m => { L = m; })]);
  }
  if (!map) {
    map = L.map('map', { zoomControl: false, worldCopyJump: true });
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
    map.on('move zoomend', drawWedge);
    map.on('click', e => map.panTo(e.latlng));
  }
  map.invalidateSize();
  if (start) map.setView([start.lat, start.lon], start.zoom || 13); else map.setView([30, 0], 1);
  drawWedge();
}
const say = t => { $('place-msg').textContent = t; };

/** Ask for a viewpoint. Resolves to {lat, lon, dir} or null if cancelled. */
export function askPlace({ thumb, start, dir: d = null, note }) {
  $('placer').hidden = false; scrollTo(0, 0); $('thumb').src = thumb; $('place-note').textContent = note;
  $('results').replaceChildren(); $('q').value = ''; say(''); setDir(d === null ? null : (Math.round(d / 45) % 8) * 45);
  openMap(start).catch(() => say('The map didn\'t load. Type coordinates instead, such as 46.1, 7.8.'));
  return new Promise(r => { resolve = r; });
}
const close = v => { $('placer').hidden = true; resolve?.(v); resolve = null; };
export const cancelPlace = () => close(null);
$('place-cancel').onclick = cancelPlace;

$('place-ok').onclick = () => {
  const typed = parseCoords($('q').value);
  if (typed) return close({ lat: typed[0], lon: typed[1], dir, zoom: 13 });
  if (!map || map.getZoom() < 9) return say('Zoom in on the spot where the photo was taken first.');
  const c = map.getCenter().wrap(); close({ lat: c.lat, lon: c.lng, dir, zoom: map.getZoom() });
};
$('search').onsubmit = async e => {
  e.preventDefault(); $('q').blur(); $('results').replaceChildren();
  const q = $('q').value.trim(); if (!q) return;
  const c = parseCoords(q);
  if (c) { say(''); if (map) map.setView(c, 14); return; }
  if (/^https?:/i.test(q)) return say('Short map links can\'t be read here. Open the link, then copy the coordinates or the full address.');
  if (Date.now() - searchedAt < 1100) return; // the free search service allows one request a second
  searchedAt = Date.now(); say('Searching…');
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(q)}`);
    if (!r.ok) throw new Error(r.status);
    const hits = await r.json();
    say(hits.length ? '' : 'Nothing found. Try a town, trail or viewpoint nearby.');
    hits.forEach((h, i) => {
      const go = () => { const b = h.boundingbox?.map(Number); if (b?.length === 4) map?.fitBounds([[b[0], b[2]], [b[1], b[3]]], { maxZoom: 14 }); else map?.setView([+h.lat, +h.lon], 13); };
      if (!i) go();
      if (hits.length < 2) return;
      const b = document.createElement('button'); b.type = 'button'; b.textContent = h.display_name; b.onclick = () => { go(); $('results').replaceChildren(); };
      $('results').append(b);
    });
  } catch { say('Search isn\'t available right now. Move the map, or type coordinates such as 46.1, 7.8.'); }
};
