#!/usr/bin/env node
// Turn a Google Earth or GIS file into a track file.
//   node tools/import-track.mjs drawing.kmz [--out track.js] [--name "Name"] [--lap 1650] [--width 19] [--reverse]
// And back again, to edit an existing track in Google Earth:
//   node tools/import-track.mjs --to-kml track.js --at 40.2067,-85.3762 --out track.kml
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve, basename } from 'node:path';
import { readGeoFile } from '../src/geofile.js';
import { importTrack, trackToKml } from '../src/import.js';
import { checkTrack } from '../src/check.js';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : args[i + 1]; };
const flags = new Set(['out', 'name', 'lap', 'width', 'at', 'to-kml']);
const file = args.find((a, i) => !a.startsWith('--') && !(i && flags.has(args[i - 1].replace(/^--/, ''))));

if (opt('to-kml')) {
  const mod = await import(pathToFileURL(resolve(opt('to-kml'))));
  const def = Object.values(mod).find((d) => d && Array.isArray(d.points));
  const [lat, lon] = opt('at', '40.1934,-85.3864').split(',').map(Number);
  writeFileSync(opt('out', 'track.kml'), trackToKml(def, { lat, lon }));
  console.log(`Wrote ${opt('out', 'track.kml')}`);
  process.exit(0);
}
if (!file) {
  console.log('Usage: node tools/import-track.mjs drawing.kmz [--out track.js] [--name "Name"] [--lap 1650] [--width 19] [--reverse]');
  process.exit(1);
}
try {
  const { def, report } = importTrack(await readGeoFile(readFileSync(file), basename(file)), {
    name: opt('name'), lap: Number(opt('lap', 1650)), width: Number(opt('width', 19)), reverse: args.includes('--reverse'),
  });
  const r = checkTrack(def);
  console.log(`${def.name}: ${(report.meters / 1609.34).toFixed(2)} miles on the map, ${r.measure.length.toFixed(0)} units in the game, about ${r.race.lapTime?.toFixed(0)} seconds a lap`);
  for (const n of report.notes) console.log(`  ${n}`);
  for (const n of report.ignored) console.log(`  skipped: ${n}`);
  for (const p of r.problems) console.log(`  PROBLEM at ${(p.f * 100).toFixed(0)}% of the lap: ${p.text}`);
  const out = opt('out');
  if (out) {
    writeFileSync(out, `// Imported from ${basename(file)}.\nexport const TRACK = ${JSON.stringify(def, null, 1).replace(/\[\s+([^[\]{}]*?)\s+\]/g, (m, a) => `[${a.replace(/\s+/g, ' ')}]`)};\n`);
    console.log(`Wrote ${out}`);
  }
  process.exit(r.ok ? 0 : 2);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
