/* data.js: SIMULATED data sources.
   In a real deployment each function here is replaced by a feed:
   satellite (INSAT-3DR), Doppler radar (IMD), rain gauges (KSNDMC), NWP (WRF / GFS). */
'use strict';

// Map covers about 48 km x 30 km of Bengaluru. x = km east, y = km north.
const MAP = { lon0: 77.38, lat0: 12.85, w: 48, h: 30 };
const toKm = (lat, lon) => ({ x: (lon - MAP.lon0) * 108.5, y: (lat - MAP.lat0) * 111 });

// Low-lying areas. runoff = share of rain that runs off, drain = mm/h the drains remove,
// pond = how strongly water collects in the low spot.
const AREAS = [
  { name: 'Bellandur & ORR', basin: 'Bellandur Lake sub-basin', lat: 12.930, lon: 77.678, runoff: .88, drain: 4.0, pond: 15, people: 9400, roads: 4, sites: 3 },
  { name: 'Mahadevapura', basin: 'Doddanekundi low-lying zone', lat: 12.990, lon: 77.692, runoff: .84, drain: 4.5, pond: 13, people: 7200, roads: 3, sites: 2 },
  { name: 'Koramangala', basin: 'Koramangala valley sub-basin', lat: 12.935, lon: 77.624, runoff: .85, drain: 5.0, pond: 12, people: 6100, roads: 3, sites: 4 },
  { name: 'HSR Layout', basin: 'Agara Lake low-lying zone', lat: 12.911, lon: 77.645, runoff: .80, drain: 5.0, pond: 10, people: 5200, roads: 2, sites: 2 },
  { name: 'Hebbal', basin: 'Hebbal Lake sub-basin', lat: 13.036, lon: 77.592, runoff: .76, drain: 5.0, pond: 10, people: 4100, roads: 2, sites: 2 },
  { name: 'Yelahanka', basin: 'Yelahanka Lake low-lying zone', lat: 13.100, lon: 77.596, runoff: .70, drain: 5.5, pond: 9, people: 3300, roads: 2, sites: 1 }
].map(a => Object.assign(a, toKm(a.lat, a.lon)));

const LAKES = [[12.935,77.665,1.7,.8],[12.945,77.735,1.6,.9],[12.922,77.640,.6,.5],[12.982,77.620,.6,.5],[13.046,77.587,1,.7],[13.107,77.590,.8,.5],[12.985,77.665,.7,.5],[12.894,77.610,.7,.6]]
  .map(([lat, lon, rx, ry]) => Object.assign(toKm(lat, lon), { rx, ry }));

// Rain cells: position now (x,y km), size (km), peak mm/h, hour of peak, life (h)
const SCENARIOS = {
  monsoon: { label: 'Southwest monsoon: heavy', wind: [-2.2, -.3], cells: [
    [35,11,5,52,0,4],[31,16,4,38,1,3],[37,6,5,44,4,4],[36,16,6,40,7,4],[32,12,7,30,11,5],[28,25,6,26,10,5],[30,9,8,18,17,6],[36,22,5,34,6,4],[41,28,5,26,8,4]] },
  cloudburst: { label: 'Cloudburst: extreme', wind: [-1.5, .4], cells: [
    [34,10,4,95,1,2.5],[32,14,4,80,3,2.5],[28,9,5,60,5,3],[27,22,5,45,8,3],[30,13,8,22,14,6]] },
  light: { label: 'Northeast monsoon: moderate', wind: [-3, .8], cells: [
    [36,10,6,22,1,4],[34,20,7,16,7,5],[33,12,6,19,15,5]] }
};

// Repeatable pseudo-random number so every reload gives the same storm
const rand = (a, b = 0, c = 0) => { const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453; return s - Math.floor(s); };
const smoothNoise = (x, y) => {
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
  const l = (p, q, f) => p + (q - p) * f * f * (3 - 2 * f);
  return l(l(rand(i, j), rand(i + 1, j), fx), l(rand(i, j + 1), rand(i + 1, j + 1), fx), fy);
};

// What actually happens (the "truth"): rain rate in mm/h at place (x,y) and hour t
function truthRain(sc, x, y, t) {
  const [u, v] = sc.wind;
  let r = 0;
  for (const [cx, cy, size, peak, tp, life] of sc.cells) {
    const env = Math.exp(-(((t - tp) / life) ** 2));
    if (env < .02) continue;
    const d2 = (x - cx - u * t) ** 2 + (y - cy - v * t) ** 2;
    r += peak * env * Math.exp(-d2 / (size * size));
  }
  return r * (.25 + .8 * smoothNoise((x - u * t) / 2.2, (y - v * t) / 2.2) + .7 * smoothNoise((x - u * t) / .8, (y - v * t) / .8));
}

// Observations: only meaningful for t <= 0 (the past and now)
const radarRain = (sc, x, y, t) => truthRain(sc, x, y, t) * (.9 + .2 * smoothNoise(x * 1.7, y * 1.7 + t));
const dbz = r => r > .1 ? 10 * Math.log10(200 * r ** 1.6) : 0;          // Marshall-Palmer relation
const cloudTopC = (sc, x, y, t) => 20 - 92 * (1 - Math.exp(-truthRain(sc, x, y, t) / 14)); // colder cloud = more rain
const GAUGES = Array.from({ length: 30 }, (_, i) => ({ id: 'RG-' + String(i + 1).padStart(2, '0'), x: 10 + rand(i, 1) * 34, y: 2 + rand(i, 2) * 26 }));
const gaugeRain = (sc, g, t) => truthRain(sc, g.x, g.y, t) * (.92 + .16 * rand(g.x, g.y, t));

// Numerical weather prediction: a coarse forecast with a position and strength error
function nwpRain(sc, x, y, t) {
  let r = 0;
  for (const [dx, dy] of [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]]) r += truthRain(sc, x + dx - 2.5, y + dy + 1.5, t);
  return r / 5 * .9;
}
