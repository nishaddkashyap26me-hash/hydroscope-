/* model.js: the prediction chain.
   1) Nowcast: find how the radar echoes are moving, push them forward, blend with NWP.
   2) Inundation: water balance for each low-lying area (rain in, drains out).
   3) ML: logistic regression that estimates flood probability.
   4) Warning level from depth and probability. */
'use strict';
const FLOOD_M = 0.15;   // water deeper than this counts as inundated

// 1a. Motion vector: the shift that best matches radar one hour ago with radar now
function estimateMotion(sc) {
  const pts = [];
  for (let x = 10; x <= 46; x += 2) for (let y = 2; y <= 28; y += 2) pts.push([x, y, radarRain(sc, x, y, 0)]);
  let best = { u: 0, v: 0, err: Infinity };
  for (let u = -5; u <= 5; u += .25) for (let v = -3; v <= 3; v += .25) {
    let err = 0;
    for (const [x, y, now] of pts) err += (now - radarRain(sc, x - u, y - v, -1)) ** 2;
    if (err < best.err) best = { u, v, err };
  }
  return best;
}
// 1b. Gauge correction: scale radar so that it agrees with the rain gauges
function gaugeBias(sc) {
  let g = 0, r = 0;
  for (const s of GAUGES) { g += gaugeRain(sc, s, 0); r += radarRain(sc, s.x, s.y, 0); }
  return r > 1 ? g / r : 1;
}
// 1c. Blend: trust radar movement for the first hours, the weather model later
function forecastRain(run, x, y, t) {
  if (t <= 0) return radarRain(run.sc, x, y, t) * run.bias;
  const w = Math.exp(-t / 3);
  const moved = radarRain(run.sc, x - run.motion.u * t, y - run.motion.v * t, 0) * run.bias;
  return w * moved + (1 - w) * nwpRain(run.sc, x, y, t);
}

// 2. Water balance. rain[] is hourly mm/h; returns depth in metres after each hour
function depthSeries(area, rain, start = 0) {
  let water = start;
  return rain.map(r => {
    water = Math.max(0, water * .94 + r * area.runoff - area.drain);
    return Math.min(2.5, water * area.pond / 1000);
  });
}

// 3. Logistic regression trained in the browser on synthetic past storms
const features = (rain3, rain24, drain, pond) => [1, rain3 / 60, rain24 / 150, drain / 5, pond / 12];
const sigmoid = z => 1 / (1 + Math.exp(-z));
function trainModel() {
  const rows = [];
  for (let i = 0; i < 1500; i++) {
    const area = { runoff: .7 + .2 * rand(i, 3), drain: 3 + 3 * rand(i, 4), pond: 8 + 8 * rand(i, 5) };
    const size = rand(i, 6) ** 1.5 * 25;
    const rain = Array.from({ length: 24 }, (_, h) => size * rand(i, h, 9) * (rand(i, Math.floor(h / 4), 11) * 1.8));
    const t = 2 + Math.floor(rand(i, 12) * 22);
    const depth = depthSeries(area, rain)[t] * (.7 + .6 * rand(i, 13));   // noise: real reports are imperfect
    const sum = n => rain.slice(Math.max(0, t - n + 1), t + 1).reduce((a, b) => a + b, 0);
    rows.push({ f: features(sum(3), sum(24), area.drain, area.pond), y: depth >= FLOOD_M ? 1 : 0 });
  }
  const train = rows.slice(0, 1200), test = rows.slice(1200), w = [0, 0, 0, 0, 0];
  for (let epoch = 0; epoch < 500; epoch++) {
    const grad = [0, 0, 0, 0, 0];
    for (const r of train) {
      const e = sigmoid(r.f.reduce((s, v, k) => s + v * w[k], 0)) - r.y;
      r.f.forEach((v, k) => grad[k] += e * v);
    }
    w.forEach((_, k) => w[k] -= .8 * grad[k] / train.length);
  }
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const r of test) {
    const p = sigmoid(r.f.reduce((s, v, k) => s + v * w[k], 0)) >= .5;
    if (p && r.y) tp++; else if (p) fp++; else if (r.y) fn++; else tn++;
  }
  return { w, tp, fp, fn, tn, n: test.length, accuracy: (tp + tn) / test.length, precision: tp / (tp + fp || 1), recall: tp / (tp + fn || 1), csi: tp / (tp + fp + fn || 1) };
}
const ML = trainModel();
const floodProbability = (area, rain3, rain24) => sigmoid(features(rain3, rain24, area.drain, area.pond).reduce((s, v, k) => s + v * ML.w[k], 0));

// 4. Warning level
function level(depth, prob) {
  if (depth >= 1) return 'RED';
  if (depth >= .5) return 'ORANGE';
  if (depth >= FLOOD_M || prob >= .5) return 'YELLOW';
  return 'GREEN';
}

// Run the whole chain once for a scenario
function runForecast(key) {
  const sc = SCENARIOS[key];
  const run = { key, sc, motion: estimateMotion(sc), bias: gaugeBias(sc) };
  const sum = a => a.reduce((s, v) => s + v, 0);
  run.areas = AREAS.map(a => {
    const series = [];                                   // index 0..30 = hour -6..+24
    for (let t = -6; t <= 24; t++) series.push(forecastRain(run, a.x, a.y, t));
    const depth = depthSeries(a, series).slice(6);
    const rain = series.slice(6);
    const prob = rain.map((_, h) => floodProbability(a, sum(series.slice(h + 4, h + 7)), sum(series.slice(Math.max(0, h + 7 - 24), h + 7))));
    const peak = Math.max(...depth);
    const lead = depth.findIndex(d => d >= FLOOD_M);
    return Object.assign({}, a, { rain, depth, prob, peak, lead, peakProb: Math.max(...prob), total: sum(rain.slice(1)),
      level: level(peak, Math.max(...prob)) });
  }).sort((p, q) => q.peak - p.peak || p.lead - q.lead);
  return run;
}

// Forecast skill: compare the nowcast with what "really" happens later
function skill(run, lead) {
  let abs = 0, n = 0, hit = 0, miss = 0, fa = 0;
  for (let x = 10; x <= 46; x += 2) for (let y = 2; y <= 28; y += 2) {
    const f = forecastRain(run, x, y, lead), o = truthRain(run.sc, x, y, lead);
    abs += Math.abs(f - o); n++;
    if (f >= 7.5 && o >= 7.5) hit++; else if (o >= 7.5) miss++; else if (f >= 7.5) fa++;
  }
  return { mae: abs / n, csi: hit + miss + fa ? hit / (hit + miss + fa) : null };
}
