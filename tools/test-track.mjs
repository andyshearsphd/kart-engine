#!/usr/bin/env node
// Robot-drive one or more track files before a push.
//   node tools/test-track.mjs path/to/track.js [more.js ...]
// Each file must export a track definition (any export with a `points` list).
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { checkTrack } from '../src/check.js';
import { TrackData } from '../src/trackdata.js';

let bad = 0;
for (const file of process.argv.slice(2)) {
  const mod = await import(pathToFileURL(resolve(file)));
  for (const def of Object.values(mod)) {
    if (!def || !Array.isArray(def.points)) continue;
    const r = checkTrack(def);
    const m = r.measure;
    const c = r.race;
    console.log(`\n${def.name}  ${r.ok ? 'PASS' : 'NEEDS WORK'}`);
    console.log(`  lap ${m.length.toFixed(0)} units, tightest corner radius ${m.minRadius.toFixed(0)}, height range ${m.climb.toFixed(1)}, steepest ${(m.steepestUp * 100).toFixed(0)}% up and ${(-m.steepestDown * 100).toFixed(0)}% down`);
    console.log(`  surfaces: ${m.surfaces.join(', ')}`);
    console.log(`  robots: ${c.finished}/${c.robots} finished, lap ${c.lapTime?.toFixed(1)}s (${c.fastest?.toFixed(1)} to ${c.slowest?.toFixed(1)}), ${c.wallHits} wall hits, ${c.respawns} rescues, ${c.jumps.toFixed(1)} jumps a lap, longest air ${c.longestAir.toFixed(2)}s, ${c.drifts.toFixed(1)} drift boosts a lap${c.taken.length ? `, shortcuts taken ${c.taken.join('/')}` : ''}`);
    for (const b of new TrackData(def).branches) console.log(`  branch ${b.index + 1}: ${Math.round(b.length)} units in place of ${Math.round(b.span * new TrackData(def).length)}, ${[...new Set(b.surf)].join('/')}`);
    if (c.trouble.length) console.log(`  walls hit most at: ${c.trouble.map((t) => `${(t.f * 100).toFixed(0)}% (${t.hits})`).join(', ')}`);
    for (const n of m.notes) console.log(`  note: ${n}`);
    for (const p of r.problems) console.log(`  problem at ${(p.f * 100).toFixed(0)}%: ${p.text}`);
    if (!r.ok) bad++;
  }
}
process.exit(bad ? 1 : 0);
