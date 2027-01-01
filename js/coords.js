/** "46.1, 7.8", "46.1N 7.8W", "46°06'20"N 7°49'50"E" and full map links all work. */
export function parseCoords(s) {
  const link = /^https?:/i.test(s.trim()) && s.match(/(?:[@=/]|%3D|!3d)(-?\d{1,2}\.\d+)(?:,|%2C|!4d)\+?(-?\d{1,3}\.\d+)/i);
  if (link) s = `${link[1]}, ${link[2]}`;
  const one = `(-?\\d+(?:\\.\\d+)?)\\s*°?\\s*(?:(\\d+(?:\\.\\d+)?)\\s*['′]\\s*)?(?:(\\d+(?:\\.\\d+)?)\\s*(?:["″]|'')\\s*)?`;
  const m = s.trim().match(new RegExp(`^${one}([NS])?[\\s,;]+${one}([EW])?$`, 'i'));
  if (!m) return null;
  const v = (d, mi, sec, h) => { const x = Math.abs(+d) + (+mi || 0) / 60 + (+sec || 0) / 3600; return (d[0] === '-' ? -x : x) * (/[SW]/i.test(h || '') ? -1 : 1); };
  const lat = v(m[1], m[2], m[3], m[4]), lon = v(m[5], m[6], m[7], m[8]);
  return Math.abs(lat) <= 85 && Math.abs(lon) <= 180 ? [lat, lon] : null;
}

