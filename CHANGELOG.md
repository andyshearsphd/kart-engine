# Changelog

## 0.10.1

- Fixed: a kart hugging the wall right where a shortcut begins or ends could slip past the wall for a moment. Checked with 14 deliberately bad drivers on every track.
- Presses and boots cast a shadow that darkens before they land.
- An Eviction Notice or Sewer Bill headed for the player sends an `incoming` event.

## 0.10.0

- **Importer:** a second line named `shortcut`, `alley`, `fork` or `cut through` becomes a branch. Tracks with branches write them back out to KML.

## 0.9.0

- CPU karts that end up pointing the wrong way brake, turn around, and are put back on the road if that fails.
- New surface: snow. Tree leaf colors (`theme.treeLeaf`, `theme.treeTints`) for fall and winter.
- Glider ramps (`glide` on a ramp) float farther after takeoff.

## 0.8.0

- Moving things can use map coordinates (`line`), stay on one stretch (`range`), or have harmless cars in a train (`through`). CPU karts find every place a train crosses the road and wait there.
- The track tester drives shortcuts that only open on later laps, and allows a few falls on tracks with open edges.
- CPU karts stop sliding and stay off the outside line beside an open edge.
- `isClear` keeps trees and roadside things out of water and off `keepOff` lines.

## 0.5.0

- **Shortcuts and forks.** `branches` on a track: a second road with its own width, height, surface, ramps and laps. Karts, items, shots and CPUs all follow whichever road they are on (`track.locate`, `kart.tr`).
- **Moving things.** `src/movers.js`: traffic, trains, animals, presses, wrecking balls and flying saucers from a `movers` list. The game supplies the models.
- **CPU drivers rewritten.** They slide for boosts, take shortcuts, dodge hazards and moving things, and wait for trains. Catch-up changes how well they drive (`pace`), never their top speed, and fades out over the last fifth of the race.
- **Driving.** Chained boosts, slipstream, glider ramps, moving floors and wind (`push`).
- **Race rules.** Ghost and recorder, pothole filling, bosses with their own gear, entries with `rival`, `skill` and `scale`.
- **Track looks.** Time of day tint, stars, particles, lakes and rivers, roofs, hidden road, lap-by-lap changes (`byLap`, `lapGroup`), rail and glass walls.
- **Four new items:** Sewer Bill, Power Outage, Scratch-Off, Orange Barrels.
- **Music.** `src/songs.js` turns a short recipe into a song, with a faster last lap. Engine note depends on kart weight. New sounds.
- New surfaces: turf, belt, metal, tile, rubble. `streets()` makes city blocks with rounded corners.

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
