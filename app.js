/* app.js: screens, map drawing and user actions */
'use strict';
const $ = s => document.querySelector(s);
const PAGES = {
  overview: ['Overview', 'Rainfall & urban flooding', 'Bengaluru Urban District, Karnataka'],
  gis: ['Live GIS monitor', 'Live GIS monitoring', 'Switch layers on and off, click the map to inspect a point'],
  forecast: ['Rainfall forecast', 'AI / ML rainfall prediction', 'Radar movement blended with numerical weather prediction'],
  inundation: ['Inundation prediction', 'Inundation prediction & impact', 'Water depth and exposure estimates'],
  data: ['Data sources', 'Multi-source data integration', 'Satellite, radar, observations and NWP'],
  warnings: ['Early warnings', 'Early warning & alert management', 'Review, approve, disseminate'],
  models: ['Model analytics', 'AI / ML model performance', 'Test results and forecast skill'],
  reports: ['Reports & decisions', 'Reports & decision support', 'Priorities, impact summary and export']
};
let run = runForecast('monsoon'), hour = 0, timer = null, picked = null;
const layers = { radar: true, satellite: false, nwp: false, gauges: false, flood: true };
const isLocal = ['file:', 'http:'].includes(location.protocol);

// Approved warnings are remembered in this browser only
const store = {
  get() { try { return JSON.parse(localStorage.getItem('hydroscope-approved')) || {}; } catch { return {}; } },
  set(v) { try { localStorage.setItem('hydroscope-approved', JSON.stringify(v)); } catch { /* storage blocked */ } }
};
let approved = store.get();

const f1 = v => v.toFixed(1), f2 = v => v.toFixed(2), pct = v => Math.round(v * 100) + '%';
const when = h => h ? '+' + h + ' h' : 'Now';
const leadText = a => a.lead < 0 ? 'No flooding' : a.lead === 0 ? 'Inundated' : a.lead + ' h';
const tag = l => `<span class="tag ${l}">${l}</span>`;
const kpi = (label, value, note) => `<div class="card kpi"><span>${label}</span><b>${value}</b><em>${note}</em></div>`;
const table = (head, rows) => `<div class="scroll"><table><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</table></div>`;
const bars = (values, labels, sel, unit) => { const m = Math.max(...values, 1e-9);
  return `<div class="bars">${values.map((v, i) => `<div class="${i === sel ? 'sel' : ''}" title="${labels[i]}: ${f1(v)} ${unit}"><i style="height:${v / m * 85}%"></i><small>${labels[i]}</small></div>`).join('')}</div>`; };

// Numbers shared by several screens, for the selected hour
function now() {
  const flooded = run.areas.filter(a => a.depth[hour] >= FLOOD_M);
  const risk = run.areas.filter(a => a.level !== 'GREEN');
  const share = a => Math.min(1, a.depth[hour] / 1.2);
  return { flooded, risk,
    top: run.areas.reduce((p, q) => q.total > p.total ? q : p),
    people: Math.round(flooded.reduce((s, a) => s + a.people * share(a), 0) / 10) * 10,
    roads: flooded.reduce((s, a) => s + Math.ceil(a.roads * share(a)), 0),
    sites: flooded.reduce((s, a) => s + Math.floor(a.sites * share(a)), 0),
    maxDepth: Math.max(...run.areas.map(a => a.depth[hour])) };
}

/* ---------- Map ---------- */
const SCALE = 20; // canvas pixels per km
const px = x => x * SCALE, py = y => (MAP.h - y) * SCALE;
const RAMP = [[1, [30,110,220]], [5, [20,200,210]], [10, [60,200,80]], [20, [250,210,40]], [35, [250,120,30]], [55, [220,30,40]]];
const colour = v => { let c = null; for (const [t, col] of RAMP) if (v >= t) c = col; return c; };
const depthColour = d => d >= 1 ? '#ff6b6b' : d >= .5 ? '#ffa24c' : d >= FLOOD_M ? '#ffd866' : '#37d6a0';

function field(ctx, fn, paint) {
  const c = document.createElement('canvas'), W = 192, H = 120;
  c.width = W; c.height = H;
  const g = c.getContext('2d'), img = g.createImageData(W, H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const rgba = paint(fn((i + .5) / W * MAP.w, MAP.h - (j + .5) / H * MAP.h));
    if (rgba) img.data.set(rgba, (j * W + i) * 4);
  }
  g.putImageData(img, 0, 0);
  ctx.drawImage(c, 0, 0, ctx.canvas.width, ctx.canvas.height);
}

function drawMap(canvas) {
  const g = canvas.getContext('2d');
  g.fillStyle = '#0b1721'; g.fillRect(0, 0, canvas.width, canvas.height);
  // schematic base map: streets, ring road, highways, lakes
  g.lineWidth = 1; g.strokeStyle = '#22394f';
  for (let i = 0; i < 1400; i++) {
    const x = 22 + (rand(i, 21) - .5) * 30 * rand(i, 22), y = 14 + (rand(i, 23) - .5) * 28 * rand(i, 24), a = rand(i, 25) * 3.14;
    g.beginPath(); g.moveTo(px(x), py(y)); g.lineTo(px(x + Math.cos(a) * 1.6), py(y + Math.sin(a) * 1.6)); g.stroke();
  }
  const hub = toKm(12.976, 77.59);
  g.strokeStyle = '#2b465f'; g.lineWidth = 3;
  g.beginPath(); g.ellipse(px(hub.x), py(hub.y), 11 * SCALE, 9 * SCALE, 0, 0, 7); g.stroke();
  for (const [x, y] of [[22,30],[48,20],[38,0],[18,0],[0,8],[2,26]]) { g.beginPath(); g.moveTo(px(hub.x), py(hub.y)); g.lineTo(px(x), py(y)); g.stroke(); }
  g.fillStyle = '#14405c';
  for (const l of LAKES) { g.beginPath(); g.ellipse(px(l.x), py(l.y), l.rx * SCALE, l.ry * SCALE, -.3, 0, 7); g.fill(); }

  const rainPaint = alpha => v => { const c = colour(v); return c && [...c, alpha]; };
  if (layers.satellite) field(g, (x, y) => cloudTopC(run.sc, x, y, Math.min(hour, 0)), t => t < 0 && [230, 235, 245, Math.min(200, -t * 3)]);
  if (layers.radar) field(g, (x, y) => forecastRain(run, x, y, hour), rainPaint(150));
  if (layers.nwp) field(g, (x, y) => nwpRain(run.sc, x, y, hour), rainPaint(110));
  if (layers.gauges) for (const s of GAUGES) {
    const v = gaugeRain(run.sc, s, 0);
    g.fillStyle = '#fff'; g.fillRect(px(s.x) - 3, py(s.y) - 3, 6, 6);
    g.font = '12px system-ui'; g.fillText(Math.round(v), px(s.x) + 6, py(s.y) + 4);
  }
  g.font = '600 15px system-ui';
  for (const a of run.areas) {
    const d = a.depth[hour];
    if (layers.flood && d >= FLOOD_M) {
      g.fillStyle = depthColour(d) + '55'; g.strokeStyle = depthColour(d); g.lineWidth = 2;
      g.beginPath(); g.arc(px(a.x), py(a.y), 10 + d * 22, 0, 7); g.fill(); g.stroke();
    }
    g.fillStyle = depthColour(d); g.strokeStyle = '#fff'; g.lineWidth = 2;
    g.beginPath(); g.arc(px(a.x), py(a.y), 6, 0, 7); g.fill(); g.stroke();
    const label = a.name + (d >= FLOOD_M ? ' · ' + f2(d) + ' m' : '');
    g.lineWidth = 4; g.strokeStyle = '#061019'; g.strokeText(label, px(a.x) + 10, py(a.y) - 8);
    g.fillStyle = '#fff'; g.fillText(label, px(a.x) + 10, py(a.y) - 8);
  }
  if (picked) { g.strokeStyle = '#3fd8ee'; g.lineWidth = 3; g.strokeRect(px(picked.x) - 9, py(picked.y) - 9, 18, 18); }
}

let mapCard = title => `<div class="card map"><h2>${title}</h2>
  <canvas id="map" width="${MAP.w * SCALE}" height="${MAP.h * SCALE}" role="img" aria-label="Rainfall and flood map of Bengaluru"></canvas>
  <div class="legend">Rain mm/h ${RAMP.map(([t, c]) => `<span><i style="background:rgb(${c})"></i>${t}+</span>`).join('')}<span>Schematic map, not to survey accuracy</span></div></div>`;

const areaList = () => run.areas.map(a => `<div class="item">${tag(a.level)} <b>${a.name}</b>
  <div class="muted small">${a.depth[hour] >= FLOOD_M ? 'Water about ' + f2(a.depth[hour]) + ' m' : 'No standing water at this hour'} · peak ${f2(a.peak)} m · ${a.lead > 0 ? 'floods in ' + a.lead + ' h' : leadText(a)}</div></div>`).join('');

const riskTable = () => table(['#', 'Area', 'Level', 'Depth ' + when(hour), 'Lead time', 'Peak depth', 'Peak ML probability'],
  run.areas.map((a, i) => [i + 1, `<b>${a.name}</b><div class="muted small">${a.basin}</div>`, tag(a.level), f2(a.depth[hour]) + ' m', leadText(a), f2(a.peak) + ' m', pct(a.peakProb)]));

/* ---------- Screens ---------- */
const VIEWS = {
  overview() {
    const s = now();
    return `<div class="grid k3">
      ${kpi('Peak rainfall, next 24 h', Math.round(s.top.total) + ' mm', s.top.name)}
      ${kpi('Inundated zones ' + when(hour), s.flooded.length + ' of ' + run.areas.length, 'Water deeper than ' + FLOOD_M + ' m')}
      ${kpi('Areas at risk, next 24 h', s.risk.length, 'Yellow level or higher')}</div>
    <div class="grid side">${mapCard('Bengaluru flood map')}<div class="card"><h2>Flood-affected areas</h2>${areaList()}</div></div>
    <div class="card"><h2>Inundation progression & basin risk</h2><p class="muted">Deepest first. Move the forecast hour slider or press Play.</p>${riskTable()}</div>`;
  },
  gis() {
    const names = { radar: 'Radar + AI nowcast rain', satellite: 'Satellite cloud tops (observed)', nwp: 'NWP precipitation', gauges: 'Rain gauges (mm/h now)', flood: 'Predicted inundation' };
    const p = picked || run.areas[0], r = forecastRain(run, p.x, p.y, hour);
    return `<div class="grid side">${mapCard('Live geospatial view')}<div>
      <div class="card layers"><h2>Map layers</h2>${Object.entries(names).map(([k, n]) => `<label><input type="checkbox" data-layer="${k}" ${layers[k] ? 'checked' : ''}>${n}</label>`).join('')}</div>
      <div class="card" style="margin-top:14px"><h2>Selected location</h2><p><b>${p.name || 'Map point'}</b></p>
      ${table(['Measure', 'Value'], [['Rain ' + when(hour), f1(r) + ' mm/h'], ['Radar equivalent', Math.round(dbz(r)) + ' dBZ'], ['Cloud top (now)', Math.round(cloudTopC(run.sc, p.x, p.y, 0)) + ' °C'], ['NWP rain', f1(nwpRain(run.sc, p.x, p.y, hour)) + ' mm/h']])}</div></div></div>`;
  },
  forecast() {
    const h = [...Array(25).keys()];
    const mean = h.map(t => run.areas.reduce((s, a) => s + a.rain[t], 0) / run.areas.length);
    const peak = Math.max(...mean), at = mean.indexOf(peak);
    return `<div class="grid k3">${kpi('Peak area-average rain', f1(peak) + ' mm/h', 'Expected ' + when(at))}
      ${kpi('Storm movement', f1(Math.hypot(run.motion.u, run.motion.v)) + ' km/h', run.motion.u < 0 ? 'Moving westward' : 'Moving eastward')}
      ${kpi('Gauge correction factor', f2(run.bias), 'Applied to radar rain')}</div>
    <div class="card" style="margin-bottom:14px"><h2>Predicted rainfall, average of the six areas (mm/h)</h2>${bars(mean, h.map(t => t ? '+' + t : 'Now'), hour, 'mm/h')}</div>
    <div class="grid side">${mapCard('Forecast rain ' + when(hour))}<div class="card"><h2>Compare sources ${when(hour)}</h2>
      ${table(['Area', 'AI blend', 'NWP only'], run.areas.map(a => [a.name, f1(a.rain[hour]), f1(nwpRain(run.sc, a.x, a.y, hour))]))}<p class="muted small">Values in mm/h.</p></div></div>`;
  },
  inundation() {
    const s = now(), worst = run.areas[0];
    return `<div class="grid k4">${kpi('Maximum water depth', f2(s.maxDepth) + ' m', when(hour))}
      ${kpi('People exposed', s.people.toLocaleString('en-IN'), 'Estimate for ' + s.flooded.length + ' zones')}
      ${kpi('Road segments hit', s.roads, when(hour))}${kpi('Critical sites', s.sites, 'Hospitals, schools, substations')}</div>
    <div class="grid side">${mapCard('Flood extent ' + when(hour))}<div class="card"><h2>Water depth bands</h2>
      ${[[FLOOD_M, .5, 'Low'], [.5, 1, 'High'], [1, 9, 'Severe']].map(([lo, hi, n]) => `<div class="item"><i style="display:inline-block;width:12px;height:12px;background:${depthColour(lo)}"></i> ${n}: ${lo}${hi < 9 ? ' to ' + hi : '+'} m <b style="float:right">${run.areas.filter(a => a.depth[hour] >= lo && a.depth[hour] < hi).length} zones</b></div>`).join('')}</div></div>
    <div class="card" style="margin-bottom:14px"><h2>Depth over 24 h: ${worst.name} (m)</h2>${bars(worst.depth, worst.depth.map((_, t) => t ? '+' + t : 'Now'), hour, 'm')}</div>
    <div class="card"><h2>Ranked risk areas</h2>${riskTable()}</div>`;
  },
  data() {
    const SIM = '<span class="tag GREEN">Simulated</span>';
    const t = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
    const max = fn => { let m = 0; for (let x = 0; x <= MAP.w; x += 1.5) for (let y = 0; y <= MAP.h; y += 1.5) m = Math.max(m, fn(x, y)); return m; };
    return `<div class="card" style="margin-bottom:14px"><h2>Input feeds</h2>${table(['Source', 'Latest reading (simulated)', 'Planned real source', 'Status'], [
      ['Satellite', 'Coldest cloud top ' + Math.round(-max((x, y) => -cloudTopC(run.sc, x, y, 0))) + ' °C', 'INSAT-3DR (MOSDAC)', SIM],
      ['Doppler radar', 'Max ' + Math.round(dbz(max((x, y) => radarRain(run.sc, x, y, 0)))) + ' dBZ', 'IMD radar', SIM],
      ['Rain gauges', GAUGES.length + ' stations, max ' + f1(Math.max(...GAUGES.map(s => gaugeRain(run.sc, s, 0)))) + ' mm/h', 'KSNDMC / IMD AWS', SIM],
      ['NWP model', 'Max next hour ' + f1(max((x, y) => nwpRain(run.sc, x, y, 1))) + ' mm/h', 'WRF / GFS', SIM]])}</div>
    <div class="card" style="margin-bottom:14px"><h2>Real NWP forecast (optional)</h2><p class="muted">Fetches today's actual rainfall forecast from the free Open-Meteo service and runs the flood model on it. Needs internet and works when you run the files on your computer.</p>
      <button class="primary" id="live" type="button">Fetch live forecast</button><div id="liveOut" aria-live="polite"></div></div>
    <div class="card"><h2>Processing chain</h2><p>Collect → gauge-correct radar (factor ${f2(run.bias)}) → estimate storm motion → blend with NWP → water balance → ML probability → warning. Last run ${t}.</p></div>`;
  },
  warnings() {
    const list = run.areas.filter(a => a.level !== 'GREEN');
    const done = list.filter(a => approved[run.key + a.name]).length;
    return `<div class="grid k3">${kpi('Active warnings', list.length, run.sc.label)}${kpi('Red level', list.filter(a => a.level === 'RED').length, 'Immediate action')}${kpi('Approved', done + ' of ' + list.length, 'Demo only, no message is sent')}</div>
    <div class="grid half">${list.map(a => { const id = run.key + a.name, ok = approved[id];
      const msg = `${a.level} ALERT: ${a.name}. ${a.lead > 0 ? 'Flooding expected in about ' + a.lead + ' h.' : a.lead === 0 ? 'Flooding now.' : 'Waterlogging possible.'} Peak water depth ${f2(a.peak)} m. Avoid underpasses and low roads.`;
      return `<div class="card">${tag(a.level)} <span class="tag">${ok ? 'Approved ' + ok : 'Awaiting approval'}</span><h2 style="margin-top:10px">${a.name}</h2><p class="muted">ML flood probability ${pct(a.peakProb)} · ${a.basin}</p><p>${msg}</p>
      <button class="primary" type="button" data-approve="${id}" ${ok ? 'disabled' : ''}>${ok ? 'Approved' : 'Approve warning'}</button></div>`; }).join('') || '<div class="card">No warnings for this scenario.</div>'}</div>`;
  },
  models() {
    const leads = [1, 2, 3, 6, 9, 12], s = leads.map(l => skill(run, l));
    return `<div class="grid k4">${kpi('Accuracy', pct(ML.accuracy), ML.n + ' unseen test samples')}${kpi('Precision', pct(ML.precision), 'Alarms that were right')}${kpi('Recall', pct(ML.recall), 'Floods that were caught')}${kpi('CSI', f2(ML.csi), 'Critical success index')}</div>
    <div class="grid half"><div class="card"><h2>Confusion matrix</h2>${table(['', 'Flood happened', 'No flood'], [['Predicted flood', ML.tp, ML.fp], ['Predicted no flood', ML.fn, ML.tn]])}<p class="muted small">Logistic regression trained on 1,200 synthetic storms. These scores show the method works, not real-world accuracy.</p></div>
      <div class="card"><h2>Learned weights</h2>${table(['Input', 'Weight'], ['Bias', 'Rain, last 3 h', 'Rain, last 24 h', 'Drain capacity', 'Ponding factor'].map((n, i) => [n, f2(ML.w[i])]))}</div></div>
    <div class="card"><h2>Rain forecast skill by lead time, this scenario</h2>${table(['Lead time', 'Mean absolute error (mm/h)', 'CSI for rain ≥ 7.5 mm/h'], leads.map((l, i) => ['+' + l + ' h', f2(s[i].mae), s[i].csi === null ? 'no heavy rain' : f2(s[i].csi)]))}</div>`;
  },
  reports() {
    const s = now();
    const actions = { RED: 'Pre-position rescue teams and start evacuation checks', ORANGE: 'Warn residents and close low underpasses', YELLOW: 'Monitor drains and keep teams on standby', GREEN: 'Routine monitoring' };
    return `<div class="grid k3">${kpi('People exposed', s.people.toLocaleString('en-IN'), when(hour))}${kpi('Road segments hit', s.roads, when(hour))}${kpi('Areas at risk', s.risk.length, 'Next 24 h')}</div>
    <div class="card" style="margin-bottom:14px"><h2>Recommended actions, highest priority first</h2>${run.areas.map((a, i) => `<div class="item">${tag(a.level)} <b>${i + 1}. ${a.name}</b><div class="muted">${actions[a.level]}</div></div>`).join('')}</div>
    <div class="card"><h2>Situation report</h2><p class="muted">${run.sc.label}. 24-hour outlook for six areas.</p>
      <button class="primary" type="button" id="copy">Copy CSV</button> ${isLocal ? '<button type="button" id="csv">Download CSV</button> <button type="button" id="print">Print / save PDF</button>' : ''} <span id="copied" aria-live="polite"></span>
      <textarea id="csvBox" hidden rows="8" style="width:100%;margin-top:10px;background:var(--panel2);color:var(--text)"></textarea></div>`;
  }
};

const csvText = () => ['Area,Level,Peak depth (m),Lead time,Rain next 24h (mm),ML probability', ...run.areas.map(a => [`"${a.name}"`, a.level, f2(a.peak), leadText(a), Math.round(a.total), pct(a.peakProb)].join(','))].join('\n');

async function fetchLive() {
  const out = $('#liveOut'), btn = $('#live');
  btn.disabled = true; out.textContent = 'Fetching…';
  try {
    const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + AREAS.map(a => a.lat) + '&longitude=' + AREAS.map(a => a.lon) + '&hourly=precipitation&forecast_hours=24&timezone=Asia%2FKolkata';
    const res = await fetch(url);
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();
    out.innerHTML = table(['Area', 'Rain next 24 h', 'Peak depth', 'Level'], AREAS.map((a, i) => {
      const rain = data[i].hourly.precipitation.map(v => v || 0), peak = Math.max(...depthSeries(a, rain));
      return [a.name, f1(rain.reduce((x, y) => x + y, 0)) + ' mm', f2(peak) + ' m', tag(level(peak, 0))];
    })) + '<p class="muted small">Weather data: Open-Meteo.com</p>';
  } catch {
    out.textContent = 'Could not reach Open-Meteo. Check your internet and open index.html from your computer.';
  }
  btn.disabled = false;
}

/* ---------- Page switching and events ---------- */
const page = () => PAGES[location.hash.slice(1)] ? location.hash.slice(1) : 'overview';
function render() {
  const p = page();
  $('#title').textContent = PAGES[p][1];
  $('#subtitle').textContent = PAGES[p][2];
  $('#nav').innerHTML = Object.entries(PAGES).map(([k, v]) => `<a href="#${k}" class="${k === p ? 'on' : ''}" ${k === p ? 'aria-current="page"' : ''}>${v[0]}</a>`).join('');
  $('#view').innerHTML = VIEWS[p]();
  $('#hourOut').textContent = when(hour);
  $('#hour').value = hour;
  $('#bellCount').textContent = run.areas.filter(a => a.level !== 'GREEN' && !approved[run.key + a.name]).length || '';
  const c = $('#map');
  if (c) drawMap(c);
}
function stop() { clearInterval(timer); timer = null; $('#play').textContent = '▶ Play'; }

$('#scenario').innerHTML = Object.entries(SCENARIOS).map(([k, s]) => `<option value="${k}">${s.label}</option>`).join('');
$('#places').innerHTML = AREAS.map(a => `<option value="${a.name}">`).join('');
$('#scenario').onchange = e => { run = runForecast(e.target.value); picked = null; render(); };
$('#hour').oninput = e => { stop(); hour = +e.target.value; render(); };
$('#play').onclick = () => {
  if (timer) return stop();
  $('#play').textContent = '⏸ Pause';
  timer = setInterval(() => { hour = (hour + 1) % 25; render(); }, 800);
};
$('#search').onchange = e => {
  const q = e.target.value.trim().toLowerCase();
  const a = q && run.areas.find(x => x.name.toLowerCase().includes(q));
  if (!a) return;
  picked = a; e.target.value = '';
  if (page() === 'gis') render(); else location.hash = 'gis';
};
$('#view').addEventListener('change', e => { const k = e.target.dataset.layer; if (k) { layers[k] = e.target.checked; render(); } });
$('#view').addEventListener('click', e => {
  const t = e.target;
  if (t.id === 'map') {
    const r = t.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * MAP.w, y = MAP.h - (e.clientY - r.top) / r.height * MAP.h;
    picked = run.areas.find(a => Math.hypot(a.x - x, a.y - y) < 1.2) || { x, y };
    if (page() === 'gis') render(); else location.hash = 'gis';
  }
  if (t.dataset.approve) { approved[t.dataset.approve] = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }); store.set(approved); render(); }
  if (t.id === 'live') fetchLive();
  if (t.id === 'print') window.print();
  if (t.id === 'csv') { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csvText()], { type: 'text/csv' })); a.download = 'flood-report.csv'; a.click(); }
  if (t.id === 'copy') {
    const fallback = () => { const b = $('#csvBox'); b.hidden = false; b.value = csvText(); b.select(); $('#copied').textContent = 'Select and copy the text below.'; };
    navigator.clipboard ? navigator.clipboard.writeText(csvText()).then(() => $('#copied').textContent = 'Copied', fallback) : fallback();
  }
});
addEventListener('hashchange', () => { stop(); render(); });
render();
