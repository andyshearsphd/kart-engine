// Importer tests: node test/import.mjs
import { readFileSync, readdirSync } from 'node:fs';
import { readGeoFile, importTrack, trackToKml } from './load.mjs';
import { checkTrack } from '../src/check.js';
import { TrackData } from '../src/trackdata.js';

const dir = new URL('./fixtures/', import.meta.url);
let fails = 0;
const ok = (cond, msg) => { if (!cond) { fails++; console.log(`  FAIL ${msg}`); } };
const load = async (name, opts) => importTrack(await readGeoFile(readFileSync(new URL(name, dir)), name), opts);

// Where the road crosses itself, the bridge has to be the upper road and leave room below.
function clears(d) {
  const t = new TrackData(d);
  let seen = 0;
  for (let i = 0; i < t.N; i++) {
    if (!t.bridge[i]) continue;
    for (let j = 0; j < t.N; j++) {
      if (t.bridge[j] || Math.hypot(t.px[i] - t.px[j], t.pz[i] - t.pz[j]) > 4 || Math.abs(i - j) < 60) continue;
      seen++;
      if (t.py[i] - t.py[j] < 6.5) { ok(false, `only ${(t.py[i] - t.py[j]).toFixed(1)} of headroom`); return; }
    }
  }
  ok(seen > 0, 'finds the crossing');
}

const expect = {
  'blocks.kmz': (d, r) => {
    ok(d.name === 'Downtown lap', `name ${d.name}`);
    ok(d.ramps?.length === 1 && Math.abs(d.ramps[0].h - 3) < 0.1, 'one 10 ft jump');
    ok(JSON.stringify(d.surfaces.map((s) => s[1])) === '["brick","asphalt"]', `surfaces ${JSON.stringify(d.surfaces)}`);
    ok(d.items?.boxes?.length === 2 && d.items.pads.length === 1, 'items and pads');
    ok(d.signSpots?.[0].text === 'ROYAL PIZZA & MORE', `sign ${JSON.stringify(d.signSpots)}`);
    ok(d.landmarks?.[0].name === 'Cornerstone', 'landmark');
    ok(d.heights.some((h) => Math.abs(h[1] - 12.2) < 0.1), 'hill 40 ft');
    ok(r.ignored.length === 1, `ignored ${r.ignored}`);
    ok(Math.abs(d.points[0][0] - d.points[1][0]) > 5 && Math.abs(d.points[0][1] - d.points[1][1]) < 4 && d.points[1][0] > d.points[0][0], 'starts heading east');
  },
  'stored.kmz': (d) => ok(d.name === 'Stored', d.name),
  'segments.geojson': (d, r) => {
    ok(r.pieces === 4, `pieces ${r.pieces}`);
    ok(new Set(d.surfaces.map((s) => s[1])).size === 4, `surfaces ${JSON.stringify(d.surfaces)}`);
    ok(d.heights?.length && d.widths?.length, 'height and width fields');
    ok(r.ignored.some((s) => /elsewhere/.test(s)), 'reports the stray line');
  },
  'polygon.kml': (d) => ok(d.name === 'Reservoir', d.name),
  'open.kml': (d, r) => ok(r.notes.some((n) => /feet apart/.test(n)), 'mentions the gap'),
  'eight.kml': (d) => { ok(d.bridges?.length === 1, 'bridge'); clears(d); },
  'eight-plain.kml': (d) => clears(d),
  'tiny.kml': () => {},
  'heights.kml': (d, r) => ok(d.heights && Math.max(...d.heights.map((h) => h[1])) > 20, 'heights from the line'),
};
for (const [name, test] of Object.entries(expect)) {
  const { def, report } = await load(name);
  const c = checkTrack(def);
  console.log(`${name}: "${def.name}" lap ${c.measure.length.toFixed(0)}, tightest ${c.measure.minRadius.toFixed(0)}, robots ${c.race.finished}/8 in ${c.race.lapTime?.toFixed(1)}s, walls ${c.race.wallHits}, jumps ${c.race.jumps}`);
  for (const n of report.notes) console.log(`   note: ${n}`);
  for (const p of c.problems) console.log(`   problem ${(p.f * 100).toFixed(0)}%: ${p.text}`);
  if (name !== 'open.kml') ok(!report.notes.some((n) => /feet apart/.test(n)), 'closed loops are not called open');
  ok(c.race.finished === 8 && !c.race.broken, 'all robots finish');
  if (name !== 'tiny.kml') ok(c.ok, 'passes the track check');
  test(def, report);
}
for (const name of readdirSync(dir).filter((f) => f.startsWith('bad-'))) {
  let msg = null;
  try { await load(name); } catch (e) { msg = e.message; }
  console.log(`${name}: ${msg}`);
  ok(msg && !/undefined|not a function|Cannot read/.test(msg), 'gives a plain error');
}
// Out to KML and back again.
const { def } = await load('blocks.kmz');
const back = importTrack(await readGeoFile(new TextEncoder().encode(trackToKml(def, { lon: -85.4, lat: 40.2 })), 'x.kml'));
ok(back.def.ramps.length === def.ramps.length && back.def.surfaces.length === def.surfaces.length, 'round trip');
const rev = (await load('blocks.kmz', { reverse: true })).def;
ok(rev.points[1][0] < rev.points[0][0], 'reverse drives the other way');
// Shortcuts drawn as a second line, out to KML and back.
const cut = { ...def, branches: [{ from: 0.1, to: 0.35, halfWidth: 6, points: null, surfaces: [[0, 'dirt']] }] };
{
  const m = checkTrack(def).track;
  const a = m.at(0.1);
  const b = m.at(0.35);
  const far = m.at(0.225);
  cut.branches[0].points = [0.3, 0.7].map((u) => [a.x + (b.x - a.x) * u + ((a.x + b.x) / 2 - far.x) * 0.25, a.z + (b.z - a.z) * u + ((a.z + b.z) / 2 - far.z) * 0.25]);
}
const kml = trackToKml(cut, { lon: -85.4, lat: 40.2 });
ok(/<name>shortcut dirt/.test(kml), 'shortcut goes out to KML');
const cutBack = importTrack(await readGeoFile(new TextEncoder().encode(kml), 'cut.kml'));
ok(cutBack.def.branches?.length === 1 && cutBack.def.branches[0].surfaces?.[0][1] === 'dirt', 'shortcut comes back');
const cutRace = checkTrack(cutBack.def, { laps: 3 });
console.log(`shortcut: ${JSON.stringify(cutBack.def.branches?.map((b) => [b.from, b.to, b.points.length]))}, robots took it ${cutRace.race.taken} times, ${cutRace.race.finished}/8 finished`);
ok(cutRace.race.finished === 8, 'robots finish with a shortcut');
const off = kml.replace(/(<name>shortcut dirt<\/name><LineString><tessellate>1<\/tessellate><coordinates>)[^<]*/, '$1-85.41,40.21,0 -85.40,40.215,0');
const offBack = importTrack(await readGeoFile(new TextEncoder().encode(off), 'off.kml'));
ok(!offBack.def.branches && offBack.report.ignored.some((x) => /shortcut/.test(x)), 'a loose shortcut is reported, not used');
console.log(fails ? `\n${fails} FAILED` : '\nAll importer tests passed');
process.exit(fails ? 1 : 0);
