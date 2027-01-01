// Pure geometry: no DOM, so it can be unit-tested in Node.
export const RAD = Math.PI / 180;
export const EARTH = 6371000;
const K = 0.13; // standard atmospheric refraction coefficient
export const mod = (a, n) => ((a % n) + n) % n;
/** Signed smallest angle a-b in degrees, in [-180, 180). */
export const angDiff = (a, b) => mod(a - b + 180, 360) - 180;

/** Great-circle distance (m) and initial bearing (deg true). */
export function distBearing(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * RAD, p2 = lat2 * RAD, dl = (lon2 - lon1) * RAD;
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return { dist: 2 * EARTH * Math.asin(Math.min(1, Math.sqrt(h))), az: mod(Math.atan2(y, x) / RAD, 360) };
}

/** Point reached by travelling dist metres on a bearing. */
export function destination(lat, lon, az, dist) {
  const d = dist / EARTH, p = lat * RAD, a = az * RAD;
  const s = Math.sin(p) * Math.cos(d) + Math.cos(p) * Math.sin(d) * Math.cos(a);
  const l = Math.atan2(Math.sin(a) * Math.sin(d) * Math.cos(p), Math.cos(d) - Math.sin(p) * s);
  return [Math.asin(s) / RAD, mod(lon + l / RAD + 180, 360) - 180];
}

/** Apparent elevation angle (deg), allowing for earth curvature and refraction. */
export const elevAngle = (h0, h, dist) =>
  Math.atan2(h - h0 - (dist * dist * (1 - K)) / (2 * EARTH), dist) / RAD;

/** W3C DeviceOrientation angles -> device axes in the world (x east, y north, z up).
 *  Returns three column vectors: x = device right, y = device top, z = out of screen. */
export function deviceAxes(alpha, beta, gamma) {
  const a = alpha * RAD, b = beta * RAD, g = gamma * RAD;
  const cA = Math.cos(a), sA = Math.sin(a), cB = Math.cos(b), sB = Math.sin(b), cG = Math.cos(g), sG = Math.sin(g);
  return {
    x: [cA * cG - sA * sB * sG, sA * cG + cA * sB * sG, -cB * sG],
    y: [-sA * cB, cA * cB, sB],
    z: [cA * sG + sA * sB * cG, sA * sG - cA * sB * cG, cB * cG],
  };
}

const scale = (v, k) => [v[0] * k, v[1] * k, v[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = v => scale(v, 1 / (Math.hypot(...v) || 1));
export const azOf = v => mod(Math.atan2(v[0], v[1]) / RAD, 360);

/** Camera basis for the way the page is currently laid out. Which way up the
 *  page is comes from gravity, so platform sign conventions don't matter. */
export function cameraBasis(ax, sideways, prevSign = 1) {
  const u = sideways ? ax.x : ax.y;
  const sign = Math.abs(u[2]) < 0.15 ? prevSign : Math.sign(u[2]);
  const up = scale(u, sign), fwd = scale(ax.z, -1);
  return { fwd, up, right: cross(fwd, up), sign };
}

/** Camera basis from heading, pitch and sideways tilt (viewpoints and photos).
 *  Positive roll lowers the right-hand side of the scene in the picture. */
export function lookBasis(az, pitch, roll = 0) {
  const a = az * RAD, p = pitch * RAD;
  const fwd = [Math.sin(a) * Math.cos(p), Math.cos(a) * Math.cos(p), Math.sin(p)];
  const r0 = [Math.cos(a), -Math.sin(a), 0], u0 = cross(r0, fwd), c = Math.cos(roll * RAD), s = Math.sin(roll * RAD);
  const right = r0.map((v, i) => v * c + u0[i] * s);
  return { fwd, right, up: cross(right, fwd) };
}

/** Blend two bases and make the result orthonormal again. */
export function blendBasis(a, b, t) {
  const mix = (p, q) => p.map((v, i) => v + (q[i] - v) * t);
  const fwd = norm(mix(a.fwd, b.fwd));
  let up = mix(a.up, b.up);
  const k = dot(up, fwd);
  up = norm(up.map((v, i) => v - k * fwd[i]));
  return { fwd, up, right: cross(fwd, up), sign: b.sign };
}

/** Project azimuth/elevation (deg) to screen pixels; null if behind the camera.
 *  yaw is added to sensor azimuths to get true azimuths; pitch to sensor pitch. */
export function project(basis, az, el, view) {
  const a = (az - view.yaw) * RAD, e = (el - view.pitch) * RAD, c = Math.cos(e);
  const d = [Math.sin(a) * c, Math.cos(a) * c, Math.sin(e)];
  const z = dot(d, basis.fwd);
  if (z < 0.05) return null;
  return [(view.cx ?? view.w / 2) + (dot(d, basis.right) / z) * view.f, (view.cy ?? view.h / 2) - (dot(d, basis.up) / z) * view.f];
}

/** Focal length in CSS px for a video drawn with object-fit: cover. */
export function focalPx(vw, vh, w, h, fovLong, zoom = 1) {
  const s = Math.max(w / vw, h / vh);
  return ((Math.max(vw, vh) * s) / 2 / Math.tan((fovLong * RAD) / 2)) * zoom;
}

/** iOS gives alpha from an arbitrary zero plus a separate compass heading.
 *  The heading refers to the phone's top edge, which is meaningless when the
 *  phone is upright (there it follows the camera). Tracks heading - gyro yaw. */
export class HeadingFuser {
  constructor() { this.offset = null; this.misses = 0; }
  update(ax, heading, accuracy, dt = 1 / 60) {
    if (!(accuracy >= 0) || accuracy > 60 || !Number.isFinite(heading)) return this.offset;
    const fwd = scale(ax.z, -1);
    const topH = Math.hypot(ax.y[0], ax.y[1]), camH = Math.hypot(fwd[0], fwd[1]);
    const cands = [];
    if (topH > 0.3) cands.push(heading - azOf(ax.y));
    if (camH > 0.3 && Math.abs(ax.y[2]) > 0.5) cands.push(heading - azOf(fwd));
    if (!cands.length) return this.offset;
    if (this.offset === null) {
      this.offset = mod(cands[cands.length - 1], 360);
      return this.offset;
    }
    const best = cands.map(c => angDiff(c, this.offset)).sort((p, q) => Math.abs(p) - Math.abs(q))[0];
    if (Math.abs(best) > 50) {
      // Persistent disagreement means the first fix was wrong: start over.
      this.misses += dt;
      if (this.misses > 2.5) { this.misses = 0; this.offset = mod(cands[cands.length - 1], 360); }
      return this.offset;
    }
    this.misses = 0;
    this.offset = mod(this.offset + best * Math.min(1, dt / 0.8), 360);
    return this.offset;
  }
}
