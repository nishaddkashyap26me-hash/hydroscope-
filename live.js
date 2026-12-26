/* live.js: any city + open AI weather models, served free by Open-Meteo (no API key).
   The simulated Bengaluru storms still work as demo scenarios. */
'use strict';
const MODELS = {
  ecmwf_aifs025_single: 'ECMWF AIFS (AI)',
  gfs_graphcast025: 'GraphCast (AI)',
  best_match: 'Standard NWP (not AI)'
};
const BLR = { name: 'Bengaluru', region: 'Karnataka, India', lat: 12.9716, lon: 77.5946 };
let city = BLR, model = 'ecmwf_aifs025_single', feed = null, request = 0;

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const add = a => a.reduce((s, v) => s + v, 0);
const status = t => { $('#status').textContent = t; };

// Bengaluru has 6 known localities. Any other place is one zone with ASSUMED drainage values.
// people / roads / sites are unknown outside the demo areas, so they stay 0.
const zonesFor = c => c === BLR ? AREAS : [{ name: esc(c.name), basin: 'City centre, assumed drainage values',
  lat: c.lat, lon: c.lon, runoff: .8, drain: 5, pond: 10, people: 0, roads: 0, sites: 0 }];

// Hourly rain for one zone and model: 24 past hours + now + 24 ahead. null if data is missing.
function series(data, id) {
  const h = data.hourly, v = h['precipitation_' + id] || h.precipitation;
  const i = h.time.findIndex(t => t >= Date.now() / 1000);
  if (!v || i < 24) return null;
  const cut = v.slice(i - 24, i + 25);
  if (cut.length < 49 || cut.slice(24).some(x => x == null)) return null;
  return cut.map(x => x || 0);
}

function buildRun() {
  if (!series(feed.data[0], model)) return false;
  const areas = feed.zones.map((z, n) => {
    const all = series(feed.data[n], model), depth = depthSeries(z, all).slice(24), rain = all.slice(24);
    const prob = rain.map((_, h) => floodProbability(z, add(all.slice(h + 22, h + 25)), add(all.slice(h + 1, h + 25))));
    const peak = Math.max(...depth), peakProb = Math.max(...prob);
    return Object.assign({}, z, { rain, depth, prob, peak, peakProb, lead: depth.findIndex(d => d >= FLOOD_M),
      total: add(rain.slice(1)), level: level(peak, peakProb) });
  }).sort((p, q) => q.peak - p.peak || q.total - p.total);
  run = { live: true, key: ['live', city.lat, city.lon, model, new Date().toDateString()].join('|'),
    sc: { label: city === BLR ? 'Live: Bengaluru' : 'Live: ' + esc(city.name) }, areas };
  return true;
}

async function loadCity(c) {
  const id = ++request;
  stop(); status('Loading ' + c.name + '…');
  const zones = (city = c, zonesFor(c));
  try {
    const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + zones.map(z => z.lat) + '&longitude=' + zones.map(z => z.lon) +
      '&hourly=precipitation&models=' + Object.keys(MODELS) + '&past_days=2&forecast_days=3&timeformat=unixtime&timezone=auto';
    const res = await fetch(url);
    if (!res.ok) throw new Error('server replied ' + res.status);
    const json = await res.json();
    if (id !== request) return;              // a newer search replaced this one
    feed = { zones, data: Array.isArray(json) ? json : [json], at: new Date() };
    if (!buildRun()) {                       // chosen model has no data here: try the others
      const other = Object.keys(MODELS).find(k => series(feed.data[0], k));
      if (!other) throw new Error('no forecast data for this place');
      status(MODELS[model] + ' has no data here, showing ' + MODELS[other] + '.');
      model = $('#model').value = other; buildRun();
    } else status('Updated ' + feed.at.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }));
    hour = 0; picked = null; $('#scenario').value = 'live';
    const d = .12;
    $('#osm').src = 'https://www.openstreetmap.org/export/embed.html?layer=mapnik&bbox=' +
      [c.lon - d, c.lat - d, c.lon + d, c.lat + d] + '&marker=' + [c.lat, c.lon];
    render();
  } catch (e) {
    if (id === request) status('Could not load ' + c.name + ' (' + e.message + '). Check your internet. The screen still shows the previous data.');
  }
}

async function findCity(q) {
  const box = $('#results');
  box.textContent = 'Searching…';
  try {
    const res = await fetch('https://geocoding-api.open-meteo.com/v1/search?count=5&language=en&name=' + encodeURIComponent(q));
    if (!res.ok) throw new Error();
    const list = (await res.json()).results || [];
    box.textContent = list.length ? '' : 'No place found. Check the spelling.';
    list.forEach(p => {
      const b = document.createElement('button');
      b.type = 'button';
      const region = [p.admin1, p.country].filter(Boolean).join(', ');
      b.textContent = p.name + (region ? ', ' + region : '');
      b.onclick = () => {
        box.textContent = ''; $('#search').value = '';
        const isBlr = Math.hypot(p.latitude - BLR.lat, p.longitude - BLR.lon) < .1;
        loadCity(isBlr ? BLR : { name: p.name, region, lat: p.latitude, lon: p.longitude });
      };
      box.append(b);
    });
  } catch { box.textContent = 'Search failed. Check your internet.'; }
}

/* ---------- Screens in live mode (demo mode keeps the original ones) ---------- */
const hourLabels = [...Array(25).keys()].map(t => t ? '+' + t : 'Now');
const rainChart = () => `<div class="card" style="margin-bottom:14px"><h2>${MODELS[model]}: rain, average of zones (mm/h)</h2>${bars(hourLabels.map((_, t) => add(run.areas.map(a => a.rain[t])) / run.areas.length), hourLabels, hour, 'mm/h')}</div>`;
const compare = () => `<div class="card"><h2>Model comparison, next 24 h</h2>${table(['Model', 'Zone', 'Total rain', 'Peak depth'],
  Object.entries(MODELS).flatMap(([k, n]) => feed.zones.map((z, i) => {
    const all = series(feed.data[i], k);
    return all ? [n, z.name, f1(add(all.slice(25))) + ' mm', f2(Math.max(...depthSeries(z, all).slice(24))) + ' m'] : [n, z.name, 'No data', '-'];
  })))}<p class="muted small">Weather data: Open-Meteo.com. AI models run on a coarse grid (about 25 km) and can understate short, intense bursts.</p></div>`;

const demoMapCard = mapCard;
mapCard = title => !run.live ? demoMapCard(title) : `<div class="card"><h2>Predicted water depth ${when(hour)}</h2>${run.areas.map(a =>
  `<div class="item">${tag(level(a.depth[hour], a.prob[hour]))} <b>${a.name}</b><span style="float:right">${f2(a.depth[hour])} m</span></div>`).join('')}</div>`;

const liveViews = {
  gis: () => `<div class="card"><h2>Zones ${when(hour)}</h2>${riskTable()}</div>`,
  forecast: () => rainChart() + compare(),
  data: () => `<div class="card" style="margin-bottom:14px"><h2>Live input</h2>${table(['Item', 'Value'], [
    ['Location', city.lat.toFixed(3) + ', ' + city.lon.toFixed(3)], ['Model in use', MODELS[model]],
    ['Source', 'Open-Meteo forecast API'], ['Fetched', feed.at.toLocaleString('en-IN')],
    ['Past 24 h rain', 'Model estimate, not gauge readings'], ['Satellite, radar, gauges', 'Not connected (demo scenarios only)']])}</div>
    <div class="card"><h2>Processing chain</h2><p>AI weather model rain → water balance → ML flood probability → warning level.</p></div>`
};
for (const [name, view] of Object.entries(liveViews)) {
  const demo = VIEWS[name];
  VIEWS[name] = () => run.live ? view() : demo();
}
const demoModels = VIEWS.models;
VIEWS.models = () => {
  if (!run.live) return demoModels();
  // skill() needs the simulated "truth", so draw the demo page with a demo run and swap the last card
  const liveRun = run; run = runForecast('monsoon');
  const html = demoModels(); run = liveRun;
  return html.slice(0, html.lastIndexOf('<div class="card"><h2>Rain forecast skill')) + compare();
};

const demoRender = render;
render = () => {
  demoRender();
  const live = !!run.live, p = page();
  $('#livemap').hidden = !(live && ['overview', 'gis', 'inundation'].includes(p));
  $('.eyebrow').textContent = live ? '● ' + city.name.toUpperCase() + ' · ' + MODELS[model].toUpperCase() : '● BENGALURU · SIMULATED STORM DATA';
  $('footer').textContent = 'Student prototype' + (live ? ' with live model forecasts and uncalibrated flood settings.' : ' with simulated data.') + ' Decision support only. Follow official IMD / KSNDMC guidance.';
  if (live) {
    if (p === 'overview') $('#subtitle').textContent = city.region;
    if (p === 'forecast') $('#subtitle').textContent = 'Open AI weather models, next 24 hours';
    $('#view').innerHTML = $('#view').innerHTML.replace('Bengaluru flood map', '').replace('for six areas', 'for ' + run.areas.length + ' zone(s)');
    if (city !== BLR && (p === 'inundation' || p === 'reports'))
      $('#view').insertAdjacentHTML('afterbegin', '<p class="muted">People, road and site counts are not available for this city, so they show 0.</p>');
  }
};

/* ---------- Controls ---------- */
$('#scenario').insertAdjacentHTML('afterbegin', '<option value="live">Live forecast</option>');
$('#model').innerHTML = Object.entries(MODELS).map(([k, n]) => `<option value="${k}">${n}</option>`).join('');
$('#model').onchange = e => {
  const old = model; model = e.target.value;
  if (!feed || !run.live) return loadCity(city);
  stop();
  if (buildRun()) { status(''); render(); } else { status(MODELS[model] + ' has no data here.'); model = e.target.value = old; }
};
const demoScenario = $('#scenario').onchange;
$('#scenario').onchange = e => {
  if (e.target.value === 'live') return loadCity(city);
  request++; status(''); demoScenario(e);
};
$('#search').onchange = null;
$('#search').onkeydown = e => { if (e.key === 'Enter' && e.target.value.trim()) findCity(e.target.value.trim()); };
$('#find').onclick = () => { const q = $('#search').value.trim(); if (q) findCity(q); };
$('#scenario').value = 'monsoon';
loadCity(BLR);
