import { RAD, mod, angDiff, distBearing, deviceAxes, cameraBasis, lookBasis, blendBasis, project, focalPx, azOf, HeadingFuser } from './geo.js';
import { Terrain, sharpen } from './terrain.js';
import { loadPeaks, visiblePeaks } from './peaks.js';
import { declination } from './declination.js';
import { readExif } from './exif.js';
import { findRidge, matchRidge } from './match.js';
import { askPlace } from './place.js';

const $ = id => document.getElementById(id);
const view = $('view'), cam = $('cam'), canvas = $('draw'), ctx = canvas.getContext('2d'), labelBox = $('labels');
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

const FOV_DEFAULT = 64; // long side of a typical main phone camera's video frame
let metric = store.get('units') ? store.get('units') === 'm' : !/-(US|LR|MM)$/.test(navigator.language || '');
let fov = +store.get('fov') || FOV_DEFAULT;

const terrain = new Terrain();
const fresh = () => ({
  on: false, demo: false, photo: null, pos: null, decl: 0, peaks: [], sky: null, skyline: null, basis: null, lastEvt: 0, sign: 1,
  fuser: new HeadingFuser(), absolute: false, accuracy: null, yawFix: 0, pitchFix: 0, zoom: 1, aligning: false,
  look: { az: 0, pitch: 3, roll: 0 }, pan: [0, 0], picked: null, stream: null, watch: null, busy: false, pending: null, loadMsg: '', warn: '', started: 0,
});
let S = fresh();

/* ---------- starting up ---------- */
$('start').onclick = async () => {
  $('error').textContent = '';
  if (!window.isSecureContext) return fail('This page needs a secure (https) address to use the camera.');
  // iOS only shows the motion prompt if it is requested directly inside the tap.
  const ask = window.DeviceOrientationEvent?.requestPermission;
  const motion = ask ? DeviceOrientationEvent.requestPermission().catch(() => 'denied') : Promise.resolve('granted');
  const video = openCamera();
  const run = begin(false);
  if ((await motion) !== 'granted') {
    video.then(stop => stop?.getTracks().forEach(t => t.stop()));
    return run === S && leave('Motion access is off, so the compass can\'t be read. Close this tab, open the page again and tap Allow.');
  }
  if (run !== S) return;
  listen();
  startLocation(run);
  const stream = await video;
  if (run !== S) return stream?.getTracks().forEach(t => t.stop());
  if (stream) attach(stream); else run.warn = 'No camera access. Showing drawn terrain instead.';
};

async function openCamera() {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
  } catch { return null; }
}
function attach(stream) {
  S.stream = stream; cam.srcObject = stream; cam.play().catch(() => {});
}
function startLocation(run) {
  if (!navigator.geolocation) return leave('This browser can\'t share a location.');
  run.loadMsg = 'Finding your location…';
  run.watch = navigator.geolocation.watchPosition(g => {
    if (run !== S) return;
    const c = g.coords;
    setPosition({ lat: c.latitude, lon: c.longitude, acc: c.accuracy, alt: c.altitude, altAcc: c.altitudeAccuracy });
  }, e => {
    if (run !== S || run.pos) return;
    if (e.code === 1) leave('Location access is off, so there is no way to tell which mountains are near you. Allow it in your browser settings and try again.');
    else run.loadMsg = 'Still looking for your location. Open sky helps.';
  }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
}
for (const b of document.querySelectorAll('[data-place]')) b.onclick = () => {
  const [lat, lon, az] = b.dataset.place.split(',').map(Number);
  $('error').textContent = '';
  const run = begin(true);
  run.look.az = az; run.warn = '';
  setPosition({ lat, lon, acc: 5 });
};
function begin(demo, photo = null) {
  view.classList.remove('aligning');
  S = fresh(); S.on = true; S.demo = demo; S.photo = photo; S.started = performance.now();
  for (const el of document.querySelectorAll('.photo-only')) el.hidden = !photo;
  $('intro').hidden = true; view.hidden = false; cam.hidden = true;
  $('align').hidden = demo; view.classList.toggle('still', !!photo);
  resize(); requestAnimationFrame(frame); keepAwake();
  return S;
}
function leave(msg = '') {
  S.stream?.getTracks().forEach(t => t.stop());
  if (S.watch !== null) navigator.geolocation.clearWatch(S.watch);
  removeEventListener('deviceorientationabsolute', onOrient); removeEventListener('deviceorientation', onOrient);
  lock?.release?.().catch(() => {}); lock = null;
  cam.srcObject = null; S = fresh(); tags.forEach(t => t.el.remove()); tags.clear();
  $('tuner').hidden = $('info').hidden = true; view.hidden = true; $('intro').hidden = false;
  fail(msg);
}
const fail = msg => { $('error').textContent = msg; if (msg) scrollTo(0, 0); };
$('exit').onclick = () => leave();
let lock = null;
async function keepAwake() { try { lock = await navigator.wakeLock?.request('screen'); } catch {} }
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || !S.on) return;
  keepAwake();
  if (!S.stream) return;
  if (S.stream.getVideoTracks()[0]?.readyState === 'live') return cam.play().catch(() => {});
  const run = S, s = await openCamera();
  if (run === S && s) attach(s); else s?.getTracks().forEach(t => t.stop());
});

/* ---------- photos ---------- */
$('pick').onclick = () => { $('error').textContent = ''; $('file').click(); };
$('file').onchange = async e => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  let photo;
  try { photo = await openPhoto(file); } catch { return fail('This browser can\'t open that picture. Try a JPEG.'); }
  const m = photo.meta, hasPlace = m.lat !== undefined, hasDir = m.dir !== undefined;
  if (hasDir && m.magnetic) m.dir = mod(m.dir + declination(m.lat, m.lon), 360);
  if (hasPlace && hasDir) return showPhoto(photo, { lat: m.lat, lon: m.lon, alt: m.alt, dir: m.dir, exact: true });
  const note = hasPlace ? 'The photo has its location, but not which way it faces. Pick a rough direction below.'
    : 'This photo has no location saved. Put the dot where the camera was, as closely as you can.';
  choosePlace(photo, note, hasPlace ? { lat: m.lat, lon: m.lon } : lastPlace(), null);
};
function lastPlace() { try { return JSON.parse(store.get('place')); } catch { return null; } }
async function choosePlace(photo, note, start, dir) {
  $('intro').hidden = true; view.hidden = true;
  const p = await askPlace({ thumb: photo.thumb, start, dir, note });
  if (!p) { $('intro').hidden = false; return; }
  const m = photo.meta, same = m.lat !== undefined && distBearing(m.lat, m.lon, p.lat, p.lon).dist < 30;
  store.set('place', JSON.stringify({ lat: p.lat, lon: p.lon, zoom: p.zoom }));
  // The saved altitude only belongs to the saved spot.
  showPhoto(photo, { ...p, alt: same ? m.alt : undefined });
}
async function openPhoto(file) {
  const meta = readExif(await file.arrayBuffer()), url = URL.createObjectURL(file), img = new Image();
  try { img.src = url; await img.decode(); } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  const shrink = size => {
    const k = Math.min(1, size / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height); return c;
  };
  const pic = shrink(2560), small = shrink(320), w = pic.width, h = pic.height;
  // 35 mm equivalents compare picture diagonals (43.27 mm on film).
  const known = meta.f35 ? (meta.f35 / 43.27) * Math.hypot(w, h) : null;
  return { pic, w, h, meta, known, f: known || fFromFov(w, h, FOV_DEFAULT), thumb: small.toDataURL('image/jpeg', 0.8), small, fits: [], at: 0 };
}
const fFromFov = (w, h, a) => Math.max(w, h) / 2 / Math.tan((a * RAD) / 2);
const fovFromF = (w, h, f) => 2 * Math.atan(Math.max(w, h) / 2 / f) / RAD;
function showPhoto(photo, place) {
  const run = begin(false, photo);
  photo.place = place; photo.fits = []; photo.at = 0;
  run.look = { az: place.dir ?? 0, pitch: 0, roll: 0 };
  setPosition({ lat: place.lat, lon: place.lon, alt: place.alt, altAcc: 10, acc: 5 });
}
async function fitPhoto(run) {
  const ph = run.photo, { small, place } = ph, k = small.width / ph.w;
  run.loadMsg = 'Matching the ridge line…';
  const ridge = findRidge(small.getContext('2d').getImageData(0, 0, small.width, small.height));
  // A direction from the photo is good to a few degrees; one picked by hand is a rough eighth.
  const { fits, sure } = await matchRidge(ridge, { line: run.skyline, step: run.sky.step },
    { focal: ph.known ? ph.known * k : null, dir: place.dir, spread: place.exact ? 25 : 50 });
  if (run !== S) return;
  ph.fits = fits.map(f => ({ ...f, f: f.f / k })); ph.at = 0;
  // An unsure match is worth less than the direction the person gave.
  if (sure || place.dir === null) useFit(0); else ph.at = -1;
  run.loadMsg = '';
  ph.verdict = sure ? 'This looks like a match. Check that the orange line follows the ridge.'
    : `${place.dir === null ? 'This is only a guess.' : 'Starting from the direction you gave.'} Drag the orange line onto the mountains and use Camera width to stretch it. Pinch to zoom in.`;
  alignMode(true);
}
function useFit(i) {
  const ph = S.photo, c = ph.fits[i]; if (!c) return;
  S.look = { az: c.az, pitch: c.pitch, roll: c.roll }; ph.f = c.f; syncSliders();
}

/* ---------- where am I, what can I see ---------- */
function setPosition(p) {
  const old = S.pos;
  if (old && distBearing(old.lat, old.lon, p.lat, p.lon).dist < Math.max(60, p.acc || 0)
    && !((old.acc || 0) > 150 && p.acc < old.acc / 3)) return;
  S.pos = p; S.pending = p;
  S.decl = declination(p.lat, p.lon);
  if (!S.busy) survey(S);
}
async function getJSON(u) { const r = await fetch(u); if (!r.ok) throw new Error(u); return r.json(); }

async function survey(run) {
  run.busy = true;
  while (run.pending && run === S) {
    const p = run.pending; run.pending = null;
    try {
      const first = !run.peaks.length;
      if (first) run.loadMsg = 'Loading the terrain around you…';
      const [all, failed] = await Promise.all([
        loadPeaks(p.lat, p.lon, getJSON),
        terrain.load(p.lat, p.lon, f => { if (first && run === S) run.loadMsg = `Loading the terrain around you… ${Math.round(f * 100)}%`; }),
      ]);
      if (run !== S) return;
      let ground = terrain.height(p.lat, p.lon);
      if (ground === null || ground < 0) ground = Math.max(ground ?? 0, p.alt ?? 0);
      // GPS altitude is noisy, so only trust it when it is clearly above ground.
      const up = p.alt != null && p.altAcc != null && p.altAcc < 30 && p.alt > ground + 150 ? p.alt : ground;
      const h0 = up + 2;
      const seen = await visiblePeaks(all, terrain, p.lat, p.lon, h0);
      const sky = sharpen(await terrain.skylines(p.lat, p.lon, h0, run.photo ? 0.1 : 0.25), seen);
      if (run !== S) return;
      run.peaks = seen; run.sky = sky;
      run.skyline = sky.bands[0].map((_, i) => Math.max(...sky.bands.map(b => b[i])));
      const note = failed > terrain.wanted / 4 ? 'Some terrain didn\'t load. Hidden peaks may be labeled too.'
        : seen.length ? '' : 'No notable mountains are in view from here.';
      if (run.photo) await fitPhoto(run);
      if (run !== S) return;
      run.loadMsg = note;
    } catch {
      run.loadMsg = 'Mountain data didn\'t load. Retrying when you\'re back online.';
      await new Promise(r => setTimeout(r, 6000));
      run.pending ??= p;
    }
  }
  run.busy = false;
}

/* ---------- compass and motion ---------- */
function listen() {
  addEventListener('deviceorientationabsolute', onOrient);
  addEventListener('deviceorientation', onOrient);
}
function onOrient(e) {
  if (e.alpha === null || e.beta === null || e.gamma === null) return;
  const ios = Number.isFinite(e.webkitCompassHeading);
  const abs = e.type === 'deviceorientationabsolute' || e.absolute === true;
  if (abs) S.absolute = true;
  if (!ios && !abs) return; // direction from an unknown zero is no use
  if (!ios && S.absolute && !abs) return;
  const now = performance.now(), dt = Math.min(0.2, (now - S.lastEvt) / 1000 || 0.016);
  const ax = deviceAxes(e.alpha, e.beta, e.gamma);
  let north = 0;
  if (ios) {
    S.accuracy = e.webkitCompassAccuracy;
    north = S.fuser.update(ax, e.webkitCompassHeading, e.webkitCompassAccuracy, dt);
    if (north === null) return;
  }
  S.north = north;
  const angle = screen.orientation?.angle ?? window.orientation ?? 0;
  const b = cameraBasis(ax, Math.abs(angle) % 180 === 90, S.sign);
  S.sign = b.sign;
  // Smooth hard when still, hardly at all when moving fast.
  if (S.basis && now - S.lastEvt < 500) {
    const turn = Math.acos(Math.min(1, b.fwd.reduce((s, v, i) => s + v * S.basis.fwd[i], 0))) / RAD;
    S.basis = blendBasis(S.basis, b, Math.min(1, dt * (5 + turn * 9)));
  } else S.basis = b;
  S.lastEvt = now;
}

/* ---------- drawing ---------- */
let W = 0, H = 0;
function resize() {
  W = innerWidth; H = innerHeight;
  const d = Math.min(3, devicePixelRatio || 1);
  canvas.width = W * d; canvas.height = H * d; ctx.setTransform(d, 0, 0, d, 0, 0);
}
addEventListener('resize', () => S.on && resize());

const tags = new Map();
const key = p => `${p.name}|${p.lat}|${p.lon}`;
function tagFor(p) {
  let t = tags.get(key(p));
  if (!t) {
    const el = document.createElement('button');
    el.type = 'button'; el.className = 'tag'; el.textContent = p.name;
    el.onclick = () => { S.picked = S.picked === key(p) ? null : key(p); };
    labelBox.append(el);
    t = { el, w: el.offsetWidth, h: el.offsetHeight, row: 0 };
    tags.set(key(p), t);
  }
  return t;
}
const hits = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

function frame(now) {
  if (!S.on) return;
  requestAnimationFrame(frame);
  ctx.clearRect(0, 0, W, H);
  const haveVideo = S.stream && cam.videoWidth > 0;
  cam.hidden = !haveVideo;
  if (haveVideo) cam.style.transform = `scale(${S.zoom})`;
  const ph = S.photo, free = S.demo || ph;
  const basis = free ? lookBasis(S.look.az, S.look.pitch, S.look.roll) : S.basis;
  const V = {
    w: W, h: H,
    f: haveVideo ? focalPx(cam.videoWidth, cam.videoHeight, W, H, fov, S.zoom) : focalPx(16, 9, W, H, S.demo ? 64 : fov, S.zoom),
    yaw: free ? 0 : (S.north || 0) + S.decl + S.yawFix, pitch: free ? 0 : S.pitchFix,
  };
  if (ph) Object.assign(V, placePhoto(ph));
  S.f = V.f;
  status(now, basis);
  if (!basis) { place([]); $('heading').textContent = '–'; return; }
  const az = mod(azOf(basis.fwd) + V.yaw, 360);
  $('heading').textContent = `${['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(az / 45) % 8]} ${Math.round(az) % 360}°`;
  if (ph) ctx.drawImage(ph.pic, V.rect[0], V.rect[1], V.rect[2] - V.rect[0], V.rect[3] - V.rect[1]);
  else if (!haveVideo) backdrop(basis, V, az);
  if (S.aligning && S.skyline) {
    ctx.save(); ctx.lineJoin = 'round';
    if (V.rect) { ctx.beginPath(); ctx.rect(V.rect[0], V.rect[1], V.rect[2] - V.rect[0], V.rect[3] - V.rect[1]); ctx.clip(); }
    ridge(basis, V, az, S.skyline); ctx.strokeStyle = '#fff'; ctx.lineWidth = 6; ctx.stroke();
    ctx.strokeStyle = '#ff8f6b'; ctx.lineWidth = 3; ctx.stroke(); ctx.restore();
  }
  labels(basis, V);
}

/** Fit the whole photo on screen, then apply zoom and pan. */
function placePhoto(ph) {
  const t = $('tuner'), open = !t.hidden, beside = open && t.offsetLeft > W * 0.4 && W > H;
  const wide = beside ? t.offsetLeft - 12 : W, room = open && !beside ? H - t.offsetHeight - 20 : H, s = Math.min(wide / ph.w, room / ph.h) * S.zoom;
  const hw = ph.w * s / 2, hh = ph.h * s / 2, mx = Math.max(0, hw - wide / 2), my = Math.max(0, hh - room / 2);
  S.pan = [Math.max(-mx, Math.min(mx, S.pan[0])), Math.max(-my, Math.min(my, S.pan[1]))];
  const cx = wide / 2 + S.pan[0], head = $('top').offsetTop + 120, spare = Math.max(0, room - 2 * hh);
  const cy = Math.min(spare, Math.max(spare / 2, head)) + Math.min(hh, room / 2) + S.pan[1]; // leave room for names above
  return { f: ph.f * s, cx, cy, rect: [cx - hw, cy - hh, cx + hw, cy + hh] };
}

/** Trace one skyline across the field of view as the current path. */
function ridge(basis, V, az, line, close = false) {
  const { step } = S.sky, n = line.length, span = Math.min(85, Math.atan(Math.hypot(W, H) / (V.rect ? 1 : 2) / V.f) / RAD + 4);
  ctx.beginPath(); let first = null, last = null;
  for (let i = Math.floor((az - span) / step); i <= Math.ceil((az + span) / step); i++) {
    const e = line[mod(i, n)];
    const q = project(basis, i * step, Math.max(e, close ? -60 : -20), V);
    if (!q) { continue; }
    if (first) ctx.lineTo(q[0], q[1]); else { ctx.moveTo(q[0], q[1]); first = q; }
    last = q;
  }
  if (close && first) { ctx.lineTo(last[0], last[1] + 4 * H); ctx.lineTo(first[0], first[1] + 4 * H); ctx.closePath(); }
}
function backdrop(basis, V, az) {
  const hz = project(basis, az, 0, V)?.[1] ?? H / 2;
  const g = ctx.createLinearGradient(0, hz - H * 0.6, 0, hz);
  g.addColorStop(0, '#8298d3'); g.addColorStop(0.55, '#c9b9dc'); g.addColorStop(1, '#ffd9c4');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  if (!S.sky) return;
  ['#a79cc9', '#8079b0', '#575390', '#2f2c5a'].forEach((c, i) => {
    ridge(basis, V, az, S.sky.bands[3 - i], true); ctx.fillStyle = c; ctx.fill();
  });
}

function labels(basis, V) {
  const cand = [];
  for (const p of S.peaks) {
    const q = project(basis, p.az, p.el, V);
    const r = V.rect;
    if (r && q && (q[0] < r[0] || q[0] > r[2] || q[1] < r[1] - 10 || q[1] > r[3])) continue;
    if (q && q[0] > 6 && q[0] < W - 6 && q[1] > 60 && q[1] < H + 30) cand.push([p, q]);
  }
  // A tapped peak always gets its label.
  if (S.picked) cand.sort((a, b) => (key(b[0]) === S.picked) - (key(a[0]) === S.picked));
  const hint = $('status'), safe = hint.textContent ? hint.offsetTop + hint.offsetHeight + 6 : $('top').offsetTop + 50;
  const panel = ($('tuner').hidden ? $('info') : $('tuner')).getBoundingClientRect();
  const boxes = [], stems = [], shown = [], max = Math.round(7 + (W * H) / 60000);
  for (const [p, q] of cand) {
    if (shown.length >= max) break;
    // Two summits on the same few pixels are one mountain to the eye.
    if (shown.some(s => Math.hypot(s.q[0] - q[0], s.q[1] - q[1]) < 12)) continue;
    const t = tagFor(p), x = Math.max(6, Math.min(W - t.w - 6, q[0] - t.w / 2));
    // Above the summit if there is room, otherwise hanging below it.
    const fit = (below = false) => {
      for (let k = -1; k < 9; k++) {
        const row = k < 0 ? t.row : k, gap = 30 + row * (t.h + 7), y = below ? q[1] + gap : q[1] - gap - t.h;
        const box = [x, y, x + t.w, y + t.h], stem = below ? [q[0] - 2, q[1], q[0] + 2, y] : [q[0] - 2, y + t.h, q[0] + 2, q[1]];
        if (y < safe || y + t.h > H - 6 || (panel.height && y + t.h > panel.top && y < panel.bottom && x < panel.right && x + t.w > panel.left)) continue;
        const pad = [box[0] - 4, box[1] - 3, box[2] + 4, box[3] + 3];
        if (boxes.some(b => hits(pad, b) || hits(stem, b)) || stems.some(s => hits(pad, s))) continue;
        t.row = row; boxes.push(box); stems.push(stem); shown.push({ p, q, t, box, below });
        return true;
      }
    };
    if (fit()) continue;
    // Neighbors' labels crowd this summit: slide them aside, each still over its own stem.
    const undo = [];
    for (const s of shown.filter(o => !o.below && o.box[0] - 6 < q[0] && o.box[2] + 6 > q[0] && o.box[1] < q[1])) {
      const nx = q[0] > s.q[0] ? q[0] - 9 - s.t.w : q[0] + 9, moved = [nx, s.box[1], nx + s.t.w, s.box[3]];
      if (nx < 6 || moved[2] > W - 6 || s.q[0] < nx + 5 || s.q[0] > moved[2] - 5) continue;
      if (boxes.some(b => b !== s.box && hits(moved, b)) || stems.some((m, n) => shown[n] !== s && hits(moved, m))) continue;
      undo.push([s, s.box[0]]); s.box[0] = nx; s.box[2] = nx + s.t.w; // same array as in boxes
    }
    if (undo.length && fit()) continue;
    for (const [s, x0] of undo) { s.box[0] = x0; s.box[2] = x0 + s.t.w; }
    if (q[1] - safe < 30 + 3 * (t.h + 7)) fit(true); // only when the top of the screen is the problem
  }
  const aim = S.picked ? shown.find(s => key(s.p) === S.picked) : shown.reduce((m, s, i) => {
    // Nearest the middle wins, but a minor shoulder shouldn't outbid the famous summit beside it.
    const away = Math.abs(s.q[0] - W / 2), d = away + i * 30; return away < W * 0.22 && (!m || d < m.d) ? { ...s, d } : m;
  }, null);
  for (const s of shown) {
    const on = aim && s.p === aim.p;
    ctx.beginPath(); ctx.moveTo(s.q[0], s.below ? s.box[1] : s.box[3]); ctx.lineTo(s.q[0], s.q[1] + (s.below ? 5 : -5));
    ctx.strokeStyle = 'rgb(35 33 71/.55)'; ctx.lineWidth = 4; ctx.stroke();
    ctx.strokeStyle = on ? '#ff8f6b' : '#fff'; ctx.lineWidth = 1.75; ctx.stroke();
    ctx.beginPath(); ctx.arc(s.q[0], s.q[1], 4, 0, 7); ctx.fillStyle = on ? '#ff8f6b' : '#fff'; ctx.fill();
    ctx.strokeStyle = 'rgb(35 33 71/.7)'; ctx.lineWidth = 1.5; ctx.stroke();
    s.t.el.classList.toggle('on', !!on);
  }
  place(shown);
  if (aim) info(aim.p); else if (!S.picked || !S.peaks.some(p => key(p) === S.picked)) $('info').hidden = true;
}
function place(shown) {
  const live = new Set(shown.map(s => key(s.p)));
  for (const s of shown) { s.t.el.style.transform = `translate(${s.box[0].toFixed(1)}px,${s.box[1].toFixed(1)}px)`; s.t.el.style.visibility = ''; }
  for (const [k, t] of tags) if (!live.has(k)) t.el.style.visibility = 'hidden';
  if (!shown.length && !S.picked) $('info').hidden = true;
}

const num = n => Math.round(n).toLocaleString();
let infoKey = '';
function info(p) {
  $('info').hidden = S.aligning;
  const k = key(p) + p.dist + metric; if (k === infoKey) return; infoKey = k;
  const d = metric ? p.dist / 1000 : p.dist / 1609.344;
  $('p-name').textContent = p.name; $('p-local').textContent = p.local || '';
  $('p-facts').textContent = `${metric ? num(p.ele) + ' m' : num(p.ele / 0.3048) + ' ft'} high, ${d < 10 ? d.toFixed(1) : num(d)} ${metric ? 'km' : 'mi'} away`;
  const a = $('p-link'), w = p.wiki; a.hidden = !w;
  if (w) a.href = /^Q\d/.test(w) ? `https://www.wikidata.org/wiki/${w}`
    : /^eQ\d/.test(w) ? `https://www.wikidata.org/wiki/Special:GoToLinkedPage/enwiki/${w.slice(1)}`
      : `https://${w.split(':')[0]}.wikipedia.org/wiki/${encodeURIComponent(w.slice(w.indexOf(':') + 1).replace(/ /g, '_'))}`;
}
let hinted = false, hintFrom = 0;
function status(now, basis) {
  let m = S.loadMsg || S.warn;
  if (!hinted && !m && basis && S.peaks.length) { hintFrom ||= now; if (now - hintFrom > 9000) hinted = true; }
  if (!basis && now - S.started > 6000) m = 'No compass reading from this device. This needs a phone with a compass. Exit to look around from a famous viewpoint instead.';
  else if (!m && S.accuracy > 25) m = 'The compass is unsure. Move your phone in a figure eight, away from metal.';
  else if (!m && S.demo && !hinted) m = 'Drag to look around. Pinch or scroll to zoom.';
  else if (!m && !S.demo && !S.photo && !hinted && S.peaks.length) m = 'Names a little off? Tap Align.';
  if ($('status').textContent !== m) $('status').textContent = m;
}

/* ---------- touch ---------- */
const fingers = new Map(); let pinch = 0;
const setZoom = z => { const k = Math.max(1, Math.min(8, z)) / S.zoom; S.zoom *= k; S.pan = [S.pan[0] * k, S.pan[1] * k]; };
view.addEventListener('pointerdown', e => {
  if (e.target.closest('button,a,input,#tuner,#info')) return;
  fingers.set(e.pointerId, [e.clientX, e.clientY]);
  try { view.setPointerCapture(e.pointerId); } catch {}
  S.picked = null; if (S.peaks.length) hinted = true;
});
view.addEventListener('pointermove', e => {
  const old = fingers.get(e.pointerId); if (!old) return;
  const dx = e.clientX - old[0], dy = e.clientY - old[1];
  fingers.set(e.pointerId, [e.clientX, e.clientY]);
  if (fingers.size === 2) {
    const [a, b] = [...fingers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (pinch) setZoom(S.zoom * d / pinch);
    S.pan[0] += dx / 2; S.pan[1] += dy / 2; // two fingers also slide a zoomed photo
    pinch = d; return;
  }
  const ax = dx / S.f / RAD, ay = dy / S.f / RAD;
  if (S.photo && !S.aligning) { S.pan[0] += dx; S.pan[1] += dy; }
  else if (S.demo || S.photo) { S.look.az = mod(S.look.az - ax, 360); S.look.pitch = Math.max(-40, Math.min(60, S.look.pitch + ay)); }
  else if (S.aligning) { S.yawFix = angDiff(S.yawFix - ax, 0); S.pitchFix = Math.max(-20, Math.min(20, S.pitchFix + ay)); }
});
for (const t of ['pointerup', 'pointercancel']) view.addEventListener(t, e => { fingers.delete(e.pointerId); pinch = 0; });
view.addEventListener('wheel', e => { e.preventDefault(); setZoom(S.zoom * Math.exp(-e.deltaY / 500)); }, { passive: false });
addEventListener('keydown', e => {
  if (!S.on || !S.demo) return;
  const d = 4 / S.zoom;
  if (e.key === 'ArrowLeft') S.look.az -= d; else if (e.key === 'ArrowRight') S.look.az += d;
  else if (e.key === 'ArrowUp') S.look.pitch = Math.min(60, S.look.pitch + d / 2); else if (e.key === 'ArrowDown') S.look.pitch = Math.max(-40, S.look.pitch - d / 2);
  else if (e.key === 'Escape') leave();
});

/* ---------- alignment and units ---------- */
function syncSliders() {
  $('fov').min = Math.log(S.photo ? 4 : 40);
  $('fov').value = Math.log(S.photo ? fovFromF(S.photo.w, S.photo.h, S.photo.f) : fov); $('roll').value = S.look.roll;
}
function alignMode(on) {
  S.aligning = on; hinted = true; view.classList.toggle('aligning', on); $('tuner').hidden = !on; $('align').hidden = on; syncSliders();
  $('tuner-text').textContent = S.photo?.verdict || 'Drag the picture until the orange line sits on the real ridge.';
  $('next').hidden = !(S.photo?.fits.length > (S.photo?.at < 0 ? 0 : 1));
  if (on) $('info').hidden = true;
}
$('align').onclick = () => alignMode(true);
$('done').onclick = () => alignMode(false);
$('fov').oninput = e => {
  if (S.photo) S.photo.f = fFromFov(S.photo.w, S.photo.h, Math.exp(+e.target.value));
  else { fov = Math.exp(+e.target.value); store.set('fov', fov); }
};
$('roll').oninput = e => { S.look.roll = +e.target.value; };
$('next').onclick = () => { const p = S.photo; p.at = (p.at + 1) % p.fits.length; useFit(p.at); $('tuner-text').textContent = `Match ${p.at + 1} of ${p.fits.length}. Keep the one where the orange line follows the ridge.`; };
$('move').onclick = () => {
  const ph = S.photo, p = ph.place; leave();
  choosePlace(ph, 'Move the map so the dot is where the camera was.', { lat: p.lat, lon: p.lon, zoom: p.zoom }, p.dir);
};
$('reset').onclick = () => {
  S.zoom = 1;
  if (S.photo) { const ph = S.photo; S.pan = [0, 0]; S.look = { az: ph.place.dir ?? 0, pitch: 0, roll: 0 }; ph.f = ph.known || fFromFov(ph.w, ph.h, FOV_DEFAULT); ph.at = -1; if (ph.place.dir === null) { ph.at = 0; useFit(0); } }
  else { S.yawFix = S.pitchFix = 0; fov = FOV_DEFAULT; store.set('fov', fov); }
  syncSliders();
};
const showUnits = () => { $('units').textContent = metric ? 'Show feet and miles' : 'Show meters and kilometers'; };
$('units').onclick = () => { metric = !metric; store.set('units', metric ? 'm' : 'ft'); showUnits(); };
showUnits();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
