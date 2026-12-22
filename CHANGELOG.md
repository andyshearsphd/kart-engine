# Changelog

## 0.4.0

- **Height.** Tracks have hills, ramps, banked corners, bridges and open edges. Karts speed up downhill, leave the ground when the road drops away, land, and are put back if they drive off an open edge.
- **Surfaces.** asphalt, brick, wood, dirt, gravel, grass, sand, mud, ice and water, each with its own grip, speed, dust and sound.
- **Importer.** Reads KMZ and KML from Google Earth and GeoJSON from QGIS or ArcGIS Pro (`src/geofile.js`, `src/import.js`, `tools/import-track.mjs`). Pins or fields set hills, jumps, surfaces, widths, items, signs and landmarks. Writes a track back out as KML too.
- **Track tester.** `tools/test-track.mjs` measures a track and has eight robots drive it. `test/import.mjs` checks the importer.
- **Driving.** Start boost, a third drift level, tricks on jumps, stronger counter-steer in a slide. A boost now holds the throttle.
- **CPUs.** Closer pack, and they aim for boost pads.
- Track data (`src/trackdata.js`), physics and AI no longer need Three.js, so they run in Node.
- `Track` takes `heights`, `widths`, `surfaces`, `ramps`, `banks`, `autoBank`, `open`, `bridges`, `walls`, `items`, `signSpots`, `clearings` and `decorate`. Older track files still work.

## 0.3.0

- Added items (`Race` option `items: true`): item boxes, Fruit Jar, Triple Jars, Eviction Notice, Pothole, Soapbox Boost, Triple Boost, Honk, Golden Hippo, boost pads, coins, oil slicks and cones. CPUs use items, gently (`itemAggro`).
- Hit effects on `Kart`: spin out, flatten, recovery blink, coin loss.
- `Input` has an item button (touch) and E, F or Ctrl (keyboard). Hold BRAKE with it to throw or drop backward.
- New sounds and haptics for items.

## 0.2.1

- Road sounds are about 5x quieter: softer engine, quieter gravel.
- New drift squeal (wobbling noise plus a singing tone that rises with the drift tier) and a brake squeal that drops in pitch as the kart slows. `Kart.braking` added.
- Music rewritten: slower funk groove, pad, filtered bass, plucked lead with echo, stabs, reverb, fuller drums.

## 0.2.0

- Added `speedScale` and `camera` options to `Race` so a game can run faster with a wider, closer camera. Defaults keep 0.1.0 behavior.
- Added speed-aware camera: field of view widens with speed and boost, boost pulls the camera back, rumble when boosting or off-road.
- Added `Sfx` (engine, drift, gravel, one-shot effects and an original music loop, all made with Web Audio, no asset files).
- Added `Haptics` (vibration patterns, with an unverified iPhone workaround).
- Added roadside posts, billboard signs and closer trees to `Track`, plus road seam lines.
- New race events: `hop`, `tier`, `boost`.

## 0.1.0

First version, built for Muncie Kart.

- Low resolution renderer, tracks from centerline data, arcade kart physics with drift boosts
- CPU drivers, sprite baking from 3D models, race manager with countdown, laps and results
- Keyboard and landscape touch controls
