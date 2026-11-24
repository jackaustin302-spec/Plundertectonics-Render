// Solar position (NOAA algorithm) for the site.
// Site: Yiwu, Zhejiang, China. Rhino +Y is treated as true north.
window.SITE = {
  name: "Yiwu, China",
  latitude: 29.3069,
  longitude: 120.0753,
  utcOffsetHours: 8
};

// Returns { azimuth, elevation } in degrees. Azimuth is clockwise from north.
window.solarPosition = function (dateStr, minutesLocal, site) {
  site = site || window.SITE;
  const [y, m, d] = dateStr.split("-").map(Number);
  const utcMinutes = minutesLocal - site.utcOffsetHours * 60;
  const date = new Date(Date.UTC(y, m - 1, d, 0, 0, 0) + utcMinutes * 60000);

  const jd = date.getTime() / 86400000 + 2440587.5;
  const t = (jd - 2451545.0) / 36525.0;
  const rad = Math.PI / 180, deg = 180 / Math.PI;

  const L0 = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
  const M = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const C = Math.sin(M * rad) * (1.914602 - t * (0.004817 + 0.000014 * t))
          + Math.sin(2 * M * rad) * (0.019993 - 0.000101 * t)
          + Math.sin(3 * M * rad) * 0.000289;
  const trueLong = L0 + C;
  const omega = 125.04 - 1934.136 * t;
  const lambda = trueLong - 0.00569 - 0.00478 * Math.sin(omega * rad);
  const eps0 = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
  const eps = eps0 + 0.00256 * Math.cos(omega * rad);
  const decl = Math.asin(Math.sin(eps * rad) * Math.sin(lambda * rad)) * deg;

  const yv = Math.tan((eps / 2) * rad) ** 2;
  const eqTime = 4 * deg * (yv * Math.sin(2 * L0 * rad) - 2 * e * Math.sin(M * rad)
      + 4 * e * yv * Math.sin(M * rad) * Math.cos(2 * L0 * rad)
      - 0.5 * yv * yv * Math.sin(4 * L0 * rad) - 1.25 * e * e * Math.sin(2 * M * rad));

  const utcMin = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;
  let trueSolarTime = (utcMin + eqTime + 4 * site.longitude) % 1440;
  if (trueSolarTime < 0) trueSolarTime += 1440;
  let hourAngle = trueSolarTime / 4 - 180;

  const latR = site.latitude * rad, declR = decl * rad, haR = hourAngle * rad;
  const cosZen = Math.sin(latR) * Math.sin(declR) + Math.cos(latR) * Math.cos(declR) * Math.cos(haR);
  const zenith = Math.acos(Math.min(1, Math.max(-1, cosZen)));
  const elevation = 90 - zenith * deg;

  let azimuth = Math.atan2(
    Math.sin(haR),
    Math.cos(haR) * Math.sin(latR) - Math.tan(declR) * Math.cos(latR)
  ) * deg + 180;
  azimuth = (azimuth + 360) % 360;
  return { azimuth, elevation };
};

// Unit vector pointing FROM the scene TOWARD the sun, in scene coordinates
// (glTF / right-handed: +X east, +Y up, -Z north).
window.sunVector = function (azimuthDeg, elevationDeg) {
  const a = azimuthDeg * Math.PI / 180, e = elevationDeg * Math.PI / 180;
  const east = Math.sin(a) * Math.cos(e);
  const north = Math.cos(a) * Math.cos(e);
  const up = Math.sin(e);
  return new BABYLON.Vector3(east, up, -north);
};
