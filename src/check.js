// Track checks that need no screen: measure the road, then let eight robot karts drive it.
// Used by tools/test-track.mjs and by the track builder page.
import { mod } from './math.js';
import { TrackData } from './trackdata.js';
import { Kart } from './physics.js';
import { CpuDriver } from './ai.js';

const DT = 1 / 60;

/** Measure the road and list anything that will not race well. */
export function measureTrack(t) {
  const problems = [];
  const notes = [];
  let tight = 0;
  let tightAt = 0;
  for (let i = 0; i < t.N; i++) {
    const c = Math.abs(t.curv[i]);
    if (c > tight) { tight = c; tightAt = i; }
  }
  const minRadius = tight > 0 ? 1 / tight : Infinity;
  if (minRadius < t.wallAt(tightAt) + 1) {
    problems.push({ f: tightAt / t.N, text: `This corner is too sharp for a road this wide (radius ${minRadius.toFixed(0)}, needs ${(t.wallAt(tightAt) + 1).toFixed(0)}). Round it off or narrow the road.` });
  }
  // Two parts of the road that sit on top of each other.
  const step = 4;
  const gapN = Math.round(70 / t.ds);
  let worst = null;
  for (let i = 0; i < t.N; i += step) {
    for (let j = i + gapN; j < t.N; j += step) {
      if (t.N - (j - i) < gapN) continue;
      const need = t.wallAt(i) + t.wallAt(j);
      const dx = t.px[i] - t.px[j];
      const dz = t.pz[i] - t.pz[j];
      if (Math.abs(dx) > need || Math.abs(dz) > need) continue;
      const d = Math.hypot(dx, dz);
      const dy = Math.abs(t.py[i] - t.py[j]);
      if (d < need && dy < 6.5 && (!worst || need - d > worst.by)) worst = { by: need - d, f: i / t.N, g: j / t.N };
    }
  }
  if (worst) problems.push({ f: worst.f, f2: worst.g, text: `Two stretches of road overlap by ${worst.by.toFixed(0)} units. Spread them apart, make the lap longer, narrow the road, or lift one over the other as a bridge.` });
  let up = 0;
  let down = 0;
  for (let i = 0; i < t.N; i++) {
    if (t.onRamp[i]) continue;
    up = Math.max(up, t.slope[i]);
    down = Math.min(down, t.slope[i]);
  }
  if (up > 0.3) notes.push(`Steepest climb is ${(up * 100).toFixed(0)}%. Karts will crawl up it.`);
  const surfaces = [...new Set(t.surf)];
  return { length: t.length, minRadius, climb: t.bounds.maxY - t.bounds.minY, steepestUp: up, steepestDown: down, surfaces, problems, notes };
}

/** Drive the track with eight CPU karts and report what happened. */
export function robotRace(t, { speedScale = 1.4, laps = 2, maxTime = 400 } = {}) {
  const classes = ['light', 'medium', 'heavy', 'medium', 'light', 'heavy', 'medium', 'light'];
  const taken = t.branches.map(() => 0);
  for (const b of t.branches) b.live = true;
  const karts = classes.map((cls, k) => {
    const kart = new Kart({ id: `robot${k}`, cls, speedScale });
    const s = t.gridSlot(k);
    kart.place(s.x, s.z, s.yaw, t, s.i);
    kart.log = { walls: 0, wallAt: [], respawns: 0, air: 0, maxAir: 0, lapTimes: [], lapStart: 0, bad: false };
    kart.driver = new CpuDriver({ skill: 0.35 + k * 0.08, lane: ((k * 0.37) % 1.2) - 0.6, seed: 10 + k });
    return kart;
  });
  let time = 0;
  while (time < maxTime && karts.some((k) => k.dist < laps)) {
    time += DT;
    for (const k of karts) {
      if (k.dist >= laps) continue;
      const before = Math.floor(k.dist);
      const was = k.tr;
      const slid = k.drifting;
      k.step(DT, k.driver.drive(k, DT, t, karts), t);
      if (slid && !k.drifting && k.boostT > 0) k.log.boosts = (k.log.boosts || 0) + 1;
      if (was?.isBranch && k.tr === t && k.lastS > 0 && Math.abs(k.hint - was.i1) < 60) taken[was.index]++;
      if (k.wallHitFlag > 0.24) { k.log.walls++; k.log.wallAt.push(mod(k.dist, 1)); }
      if (k.note === 'land') { k.log.air++; k.log.maxAir = Math.max(k.log.maxAir, k.lastAirT); }
      if (k.note === 'rescue') k.log.respawns++;
      k.note = null;
      if (k.stuckT > 2.5) { k.respawn(t); k.log.respawns++; }
      if (!Number.isFinite(k.x + k.y + k.z + k.spd)) { k.log.bad = true; k.dist = laps; }
      if (Math.floor(k.dist) > before && k.dist >= 1) { k.log.lapTimes.push(time - k.log.lapStart); k.log.lapStart = time; }
    }
  }
  const all = karts.flatMap((k) => k.log.lapTimes.slice(-1));
  const wallSpots = karts.flatMap((k) => k.log.wallAt);
  // Where the robots hit walls most, in twentieths of a lap.
  const bins = new Array(20).fill(0);
  for (const f of wallSpots) bins[Math.min(19, Math.floor(f * 20))]++;
  const hot = bins.map((n, i) => [n, i / 20]).filter((b) => b[0] >= 8).sort((a, b) => b[0] - a[0]);
  return {
    taken,
    drifts: karts.reduce((a, k) => a + (k.log.boosts || 0), 0) / karts.length / laps,
    finished: karts.filter((k) => k.dist >= laps && !k.log.bad).length,
    robots: karts.length,
    lapTime: all.length ? all.reduce((a, b) => a + b, 0) / all.length : null,
    fastest: all.length ? Math.min(...all) : null,
    slowest: all.length ? Math.max(...all) : null,
    wallHits: wallSpots.length,
    respawns: karts.reduce((a, k) => a + k.log.respawns, 0),
    jumps: karts.reduce((a, k) => a + k.log.air, 0) / karts.length / laps,
    longestAir: Math.max(...karts.map((k) => k.log.maxAir)),
    trouble: hot.map(([n, f]) => ({ f, hits: n })),
    broken: karts.some((k) => k.log.bad),
  };
}

/** Measure and drive a definition. Returns { ok, measure, race, problems }. */
export function checkTrack(def, opts = {}) {
  const t = new TrackData(def);
  const measure = measureTrack(t);
  const race = robotRace(t, opts);
  const problems = measure.problems.slice();
  t.branches.forEach((b, k) => {
    if (!race.taken[k]) problems.push({ f: b.def.from, text: `No robot kart made it through shortcut ${k + 1}.` });
  });
  if (race.broken) problems.push({ f: 0, text: 'A robot kart broke the physics here. That is an engine bug, not your drawing.' });
  if (race.finished < race.robots) problems.push({ f: 0, text: `Only ${race.finished} of ${race.robots} robot karts finished.` });
  if (race.respawns > (def.open?.length ? race.robots : 0)) problems.push({ f: 0, text: `Robot karts got stuck or fell off ${race.respawns} times.` });
  const items = { ...t.autoItems(), ...(def.items || {}) };
  if (!items.boxes.length) problems.push({ f: 0, text: 'There is no room for item boxes on this lap.' });
  return { ok: problems.length === 0, track: t, measure, race, problems };
}
