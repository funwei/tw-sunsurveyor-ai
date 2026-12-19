// 天體位置與升落時間。輸入緯經度及時間，角度單位為度。
function toJulianDate(utcDate) {
  return utcDate.getTime() / 86400000.0 + 2440587.5;
}

function raDecToAltAz(raDeg, decDeg, latDeg, lonDeg, jd) {
  const d = jd - 2451545.0;
  const gmst = (280.46061837 + 360.98564736629 * d) % 360.0;
  const lst = (gmst + lonDeg + 360.0) % 360.0;
  const ha = (((lst - raDeg + 540.0) % 360.0) - 180.0) * RAD;
  const dec = decDeg * RAD,
    lat = latDeg * RAD;
  const sinAlt = Math.sin(dec) * Math.sin(lat) + Math.cos(dec) * Math.cos(lat) * Math.cos(ha);
  const alt = Math.asin(Math.max(-1, Math.min(1, sinAlt))) * DEG;
  const cosAz =
    (Math.sin(dec) - Math.sin(alt * RAD) * Math.sin(lat)) /
    (Math.cos(alt * RAD) * Math.cos(lat) + 1e-12);
  let az = Math.acos(Math.max(-1, Math.min(1, cosAz))) * DEG;
  if (Math.sin(ha) > 0) az = 360.0 - az;
  return { alt, az };
}

function getSunPosition(lat, lon, utcDate) {
  const jd = toJulianDate(utcDate);
  const d = jd - 2451545.0;
  const g = ((357.529 + 0.98560028 * d) % 360) * RAD;
  const q = (280.459 + 0.98564736 * d) % 360;
  const L = ((q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) % 360) * RAD;
  const e = (23.439 - 0.00000036 * d) * RAD;
  const ra = (Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)) * DEG + 360) % 360;
  const dec = Math.asin(Math.sin(e) * Math.sin(L)) * DEG;
  return { ...raDecToAltAz(ra, dec, lat, lon, jd), ra, dec };
}

function getMoonPosition(lat, lon, utcDate) {
  const jd = toJulianDate(utcDate);
  const d = jd - 2451545.0;
  const L = (218.316 + 13.176396 * d) % 360;
  const M = ((134.963 + 13.064993 * d) % 360) * RAD;
  const F = ((93.272 + 13.22935 * d) % 360) * RAD;
  const lonEcl = (L + 6.289 * Math.sin(M)) * RAD;
  const latEcl = 5.128 * Math.sin(F) * RAD;
  const e = (23.439 - 0.00000036 * d) * RAD;
  const ra =
    (Math.atan2(Math.sin(lonEcl) * Math.cos(e) - Math.tan(latEcl) * Math.sin(e), Math.cos(lonEcl)) *
      DEG +
      360) %
    360;
  const dec =
    Math.asin(Math.sin(latEcl) * Math.cos(e) + Math.cos(latEcl) * Math.sin(e) * Math.sin(lonEcl)) * DEG;
  const pos = raDecToAltAz(ra, dec, lat, lon, jd);
  const sun = getSunPosition(lat, lon, utcDate);
  const cosPsi =
    Math.sin(sun.dec * RAD) * Math.sin(dec * RAD) +
    Math.cos(sun.dec * RAD) * Math.cos(dec * RAD) * Math.cos((sun.ra - ra) * RAD);
  const illum = ((1.0 - Math.cos(Math.acos(Math.max(-1, Math.min(1, cosPsi))))) / 2.0) * 100.0;
  const isWaxing = (sun.ra - ra + 360) % 360 > 180;
  return { ...pos, illum, isWaxing };
}

function getGalacticCenterPosition(lat, lon, utcDate) {
  return raDecToAltAz(266.4168, -29.0078, lat, lon, toJulianDate(utcDate));
}

function findDailyCrossing(lat, lon, dateStr, bodyFn, targetAlt) {
  let rise = null,
    set = null,
    prevAlt = null;
  const baseMs = Date.parse(`${dateStr}T00:00:00+08:00`);
  for (let m = 0; m <= 1440; m += 3) {
    const pos = bodyFn(lat, lon, new Date(baseMs + m * 60000));
    if (prevAlt !== null) {
      const hh = String(Math.floor(m / 60)).padStart(2, "0");
      const mm = String(m % 60).padStart(2, "0");
      if (prevAlt < targetAlt && pos.alt >= targetAlt && !rise)
        rise = { time: `${hh}:${mm}`, az: pos.az, alt: pos.alt, min: m };
      if (prevAlt >= targetAlt && pos.alt < targetAlt && !set)
        set = { time: `${hh}:${mm}`, az: pos.az, alt: pos.alt, min: m };
    }
    prevAlt = pos.alt;
  }
  return { rise, set };
}
