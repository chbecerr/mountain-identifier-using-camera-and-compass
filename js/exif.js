// Reads where, which way and through what lens a photo was taken. The same TIFF
// block sits inside JPEG, HEIC, PNG and WebP files, so look for it directly.
export function readExif(buf) {
  const b = new Uint8Array(buf);
  for (let i = 0; i + 14 < b.length; i++) {
    if (b[i] !== 0x45 && b[i] !== 0x65) continue; // "Exif", "EXIF" or "eXIf"
    if ((b[i + 1] | 32) !== 0x78 || (b[i + 2] | 32) !== 0x69 || (b[i + 3] | 32) !== 0x66) continue;
    for (const skip of [6, 4, 8]) {
      const o = i + skip, le = b[o] === 0x49 && b[o + 1] === 0x49 && b[o + 2] === 42 && b[o + 3] === 0;
      const be = b[o] === 0x4d && b[o + 1] === 0x4d && b[o + 2] === 0 && b[o + 3] === 42;
      if (le || be) try { return parseTiff(new DataView(buf, o), le); } catch { /* damaged block: keep looking */ }
    }
  }
  return {};
}

const SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
function readIfd(dv, off, le) {
  const out = {}, n = dv.getUint16(off, le);
  for (let i = 0; i < n; i++) {
    const e = off + 2 + i * 12, tag = dv.getUint16(e, le), type = dv.getUint16(e + 2, le), count = dv.getUint32(e + 4, le);
    const size = (SIZE[type] || 0) * count;
    if (!size || size > 65536) continue;
    const p = size <= 4 ? e + 8 : dv.getUint32(e + 8, le);
    if (p + size > dv.byteLength) continue;
    if (type === 2) { let s = ''; for (let k = 0; k < count; k++) { const c = dv.getUint8(p + k); if (!c) break; s += String.fromCharCode(c); } out[tag] = s.trim(); continue; }
    const v = [];
    for (let k = 0; k < Math.min(count, 8); k++) {
      if (type === 3) v.push(dv.getUint16(p + k * 2, le));
      else if (type === 4) v.push(dv.getUint32(p + k * 4, le));
      else if (type === 5) v.push(dv.getUint32(p + k * 8, le) / dv.getUint32(p + k * 8 + 4, le));
      else if (type === 10) v.push(dv.getInt32(p + k * 8, le) / dv.getInt32(p + k * 8 + 4, le));
      else v.push(dv.getUint8(p + k));
    }
    out[tag] = v;
  }
  return out;
}
function parseTiff(dv, le) {
  const main = readIfd(dv, dv.getUint32(4, le), le), out = {};
  const sub = main[0x8769] ? readIfd(dv, main[0x8769][0], le) : {}, gps = main[0x8825] ? readIfd(dv, main[0x8825][0], le) : {};
  const deg = v => v && v.length >= 1 ? v[0] + (v[1] || 0) / 60 + (v[2] || 0) / 3600 : NaN;
  const lat = deg(gps[2]) * (/^S/i.test(gps[1]) ? -1 : 1), lon = deg(gps[4]) * (/^W/i.test(gps[3]) ? -1 : 1);
  // Some apps write 0,0 when they had no fix.
  if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat || lon)) {
    out.lat = lat; out.lon = lon;
    if (Number.isFinite(gps[6]?.[0])) out.alt = gps[6][0] * (gps[5]?.[0] === 1 ? -1 : 1);
    if (gps[17]?.[0] >= 0 && gps[17][0] <= 360) { out.dir = gps[17][0] % 360; out.magnetic = /^M/i.test(gps[16]); }
  }
  if (sub[0xa405]?.[0] > 5) out.f35 = sub[0xa405][0];
  return out;
}
