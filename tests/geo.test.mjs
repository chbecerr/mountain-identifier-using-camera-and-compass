import test from 'node:test';
import assert from 'node:assert/strict';
import { distBearing, destination, elevAngle, deviceAxes, cameraBasis, lookBasis, project, focalPx, HeadingFuser, azOf, angDiff } from '../js/geo.js';
import { declination } from '../js/declination.js';
import { cellsAround } from '../js/peaks.js';
const near = (a, b, t, m) => assert.ok(Math.abs(a - b) <= t, `${m ?? ''} ${a} vs ${b}`);
const V = { w: 400, h: 800, f: 600, yaw: 0, pitch: 0 };

test('distance, bearing and their inverse', () => {
  const r = distBearing(47.6295, -122.3599, 46.8522, -121.7575);
  near(r.dist, 97600, 500); near(r.az, 152, 0.5);
  const [la, lo] = destination(47.6295, -122.3599, r.az, r.dist);
  near(la, 46.8522, 1e-6); near(lo, -121.7575, 1e-6);
});
test('the earth hides distant low things', () => {
  near(elevAngle(0, 0, 100000), -0.391, 0.01);
  assert.ok(elevAngle(0, 500, 100000) < 0);
});
test('portrait, upright, facing north and east', () => {
  const n = cameraBasis(deviceAxes(0, 90, 0), false);
  near(angDiff(azOf(n.fwd), 0), 0, 1e-6);
  const c = project(n, 0, 0, V); near(c[0], 200, 1e-6); near(c[1], 400, 1e-6);
  assert.ok(project(n, 10, 0, V)[0] > 200, 'east of north is to the right');
  assert.ok(project(n, 0, 5, V)[1] < 400, 'higher is up');
  assert.equal(project(n, 180, 0, V), null);
  near(azOf(cameraBasis(deviceAxes(270, 90, 0), false).fwd), 90, 1e-6);
});
test('both landscape directions keep the horizon level', () => {
  for (const gamma of [-90, 90]) {
    const ax = deviceAxes(40, 0, gamma), b = cameraBasis(ax, true), az = azOf(b.fwd);
    near(b.up[2], 1, 1e-6);
    assert.ok(project(b, az + 10, 0, V)[0] > 200); assert.ok(project(b, az, 5, V)[1] < 400);
  }
});
test('demo camera agrees with the sensor camera', () => {
  const a = lookBasis(90, 0), b = cameraBasis(deviceAxes(270, 90, 0), false);
  for (const k of ['fwd', 'up', 'right']) a[k].forEach((v, i) => near(v, b[k][i], 1e-9, k));
});
test('compass correction shifts labels the right way', () => {
  const b = lookBasis(0, 0); // sensor says north, truth is 15 deg east of that
  near(project(b, 15, 0, { ...V, yaw: 15 })[0], 200, 1e-6);
});
test('focal length with a cropped portrait video', () => {
  const f = focalPx(1080, 1920, 400, 800, 64); // height drives the scale
  near(2 * Math.atan(400 / f) * 180 / Math.PI, 64, 1e-6);
});
test('iOS heading fusion: same answer for any gyro zero, survives tilting past vertical', () => {
  for (const zero of [0, 77, 200]) {
    const F = new HeadingFuser(), truth = 130; // camera faces 130
    for (const beta of [45, 70, 85, 90, 95, 110]) {
      const ax = deviceAxes(360 - truth + zero, beta, 0);
      // the phone's reading may flip with its top edge once past vertical
      for (const h of beta > 90 ? [truth, truth + 180] : [truth]) {
        F.update(ax, h % 360, 10, 0.1);
        near(angDiff(azOf(ax.z.map(v => -v)) + F.offset, truth), 0, 0.5, `zero ${zero} beta ${beta}`);
      }
    }
  }
});
test('iOS heading fusion in landscape uses the top edge', () => {
  const ax = deviceAxes(30, 0, -90), F = new HeadingFuser();
  F.update(ax, azOf(ax.y) + 50, 10, 0.1); near(angDiff(F.offset, 50), 0, 0.01);
});
test('magnetic declination (WMM2025) is plausible', () => {
  const d = new Date('2026-06-01');
  near(declination(47.6, -122.3, d), 15, 0.7); near(declination(46, 7.7, d), 3.4, 0.6);
});
test('peak cells wrap at the date line', () => {
  const c = cellsAround(-17, 179.5); assert.ok(c.includes('7_35') && c.includes('7_0'));
});

test('false towers in the terrain are flattened, real slopes are not', async () => {
  const { removeSpikes } = await import('../js/terrain.js'), w = 64, at = (x, y) => y * w + x;
  const sea = new Float32Array(w * w); for (let y = 30; y < 35; y++) sea[at(20, y)] = [115, 142, 351, 323, 129][y - 30];
  assert.ok(removeSpikes({ w, data: sea }, 123) >= 5); assert.ok(Math.max(...sea) < 1);
  const peak = Float32Array.from({ length: w * w }, (_, i) => Math.max(0, 3000 - 123 * Math.hypot(i % w - 32, Math.floor(i / w) - 32))); // a 45 degree cone
  assert.equal(removeSpikes({ w, data: peak }, 123), 0);
});
