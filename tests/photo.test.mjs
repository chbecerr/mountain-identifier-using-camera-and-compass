import test from 'node:test';
import assert from 'node:assert/strict';
import { readExif } from '../js/exif.js';
import { findRidge, matchRidge } from '../js/match.js';
import { lookBasis, project, angDiff, RAD } from '../js/geo.js';
const near = (a, b, t) => assert.ok(Math.abs(a - b) <= t, `${a} vs ${b}`);

// A small TIFF block with GPS, direction and lens, as cameras write it.
function tiff(le, { south = true, zero = false } = {}) {
  const b = new ArrayBuffer(400), d = new DataView(b); let data = 200;
  const ent = (p, tag, type, n, v) => {
    d.setUint16(p, tag, le); d.setUint16(p + 2, type, le); d.setUint32(p + 4, n, le);
    if (type === 2) d.setUint8(p + 8, v.charCodeAt(0));
    else if (type === 3) d.setUint16(p + 8, v, le);
    else if (type === 4) d.setUint32(p + 8, v, le);
    else { d.setUint32(p + 8, data, le); for (const x of v) { d.setUint32(data, Math.round(x * 100), le); d.setUint32(data + 4, 100, le); data += 8; } }
  };
  d.setUint16(0, le ? 0x4949 : 0x4d4d); d.setUint16(2, 42, le); d.setUint32(4, 8, le);
  d.setUint16(8, 2, le); ent(10, 0x8769, 4, 1, 50); ent(22, 0x8825, 4, 1, 80);
  d.setUint16(50, 1, le); ent(52, 0xa405, 3, 1, 26);
  const z = zero ? [0, 0, 0] : null;
  d.setUint16(80, 7, le); ent(82, 1, 2, 2, south ? 'S' : 'N'); ent(94, 2, 5, 3, z ?? [43, 35, 42]); ent(106, 3, 2, 2, 'E'); ent(118, 4, 5, 3, z ?? [170, 8, 31.8]);
  ent(130, 6, 5, 1, [760.5]); ent(142, 16, 2, 2, 'M'); ent(154, 17, 5, 1, [312.25]);
  return new Uint8Array(b);
}
const wrap = (t, pre = 'Exif\0\0') => { const p = Uint8Array.from('garbage Exif more' + pre, c => c.charCodeAt(0)), o = new Uint8Array(p.length + t.length); o.set(p); o.set(t, p.length); return o.buffer; };

test('photo metadata in both byte orders and other containers', () => {
  for (const le of [true, false]) for (const pre of ['Exif\0\0', 'eXIf', 'EXIF\0\0\0\0']) {
    const m = readExif(wrap(tiff(le), pre));
    near(m.lat, -43.595, 1e-4); near(m.lon, 170.14217, 1e-4); near(m.alt, 760.5, 0.01); near(m.dir, 312.25, 0.01);
    assert.equal(m.magnetic, true); assert.equal(m.f35, 26);
  }
});
test('missing or blank locations are not invented', () => {
  assert.deepEqual(readExif(new Uint8Array(500).buffer), {});
  assert.equal(readExif(wrap(tiff(true, { zero: true }))).lat, undefined);
  assert.deepEqual(readExif(wrap(tiff(true).slice(0, 12))), {});
});

const line = Float32Array.from({ length: 1440 }, (_, i) => { const a = i * 0.25 * RAD; return 4 + 2 * Math.sin(3 * a) + 1.5 * Math.sin(11 * a + 1) + Math.sin(29 * a + 2) + 0.6 * Math.sin(67 * a); });
function picture(az, pitch, roll, f, w = 320, h = 240) {
  const B = lookBasis(az, pitch, roll), V = { w, h, f, yaw: 0, pitch: 0 }, top = new Float32Array(w).fill(h);
  for (let d = -50; d < 50; d += 0.03) { const q = project(B, az + d, line[((Math.round((az + d) * 4) % 1440) + 1440) % 1440], V); if (q && q[0] >= 0 && q[0] < w) { const x = Math.floor(q[0]); top[x] = Math.min(top[x], q[1]); } }
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(y < top[x] ? [150, 180, 220, 255] : [70 + (x * y) % 30, 80, 70, 255], (y * w + x) * 4);
  return { data, width: w, height: h };
}
test('finds direction, tilt and lens from the ridge alone', async () => {
  for (const [az, pitch, roll] of [[40, 2, 0], [213, 5, 2], [355, -1, -2]]) {
    const f = 256, r = await matchRidge(findRidge(picture(az, pitch, roll, f)), { line, step: 0.25 });
    assert.ok(r.sure); near(angDiff(r.fits[0].az, az), 0, 1); near(r.fits[0].pitch, pitch, 1); near(r.fits[0].roll, roll, 1); near(r.fits[0].f / f, 1, 0.08);
  }
});
test('a featureless picture is never called a match', async () => {
  const p = picture(40, 2, 0, 256); for (let i = 0; i < p.data.length; i++) p.data[i] = i % 4 === 3 ? 255 : 120;
  assert.equal((await matchRidge(findRidge(p), { line, step: 0.25 }, { focal: 256 })).sure, false);
});

test('coordinates and map links', async () => {
  const { parseCoords } = await import('../js/coords.js');
  for (const s of ['46.1, 7.8', '46.1 7.8', '46.1N 7.8E', `46°06'00"N 7°48'00"E`, 'https://www.google.com/maps/@46.1,7.8,12z', 'https://maps.google.com/?q=46.1,7.8&x=1', 'https://www.google.com/maps/place/X/data=!3d46.1!4d7.8']) {
    const c = parseCoords(s); assert.ok(c, s); near(c[0], 46.1, 1e-6); near(c[1], 7.8, 1e-6);
  }
  assert.deepEqual(parseCoords('43.5S, 170.1W'), [-43.5, -170.1]);
  for (const s of ['Zermatt', '99, 7', 'https://maps.app.goo.gl/AaJz', 'Highway 46, 7']) assert.equal(parseCoords(s), null, s);
});
