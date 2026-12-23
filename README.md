# kart-engine

A small browser engine for Nintendo 64 era kart racers. It powers Muncie Kart and is meant to be reused by any later kart game.

No build step: plain ES modules plus a vendored copy of Three.js (`vendor/`).

## What it does

- **Low resolution renderer.** Draws small and scales up with sharp pixels, with fog and soft textures.
- **Tracks from data.** A closed centerline path plus width, height, bank and surface along the lap. The engine builds the road, land, curbs, walls, ramps, bridges, trees, signs and sky, and tracks each kart's progress.
- **Tracks from maps.** Reads a lap drawn in Google Earth (KMZ or KML), QGIS or ArcGIS Pro (GeoJSON).
- **Arcade kart physics.** Three weight classes, three drift levels with a boost on release, hills, jumps, tricks, chained boosts, slipstream, sixteen road surfaces, wall bounces, off-road slowdown, kart-to-kart bumps.
- **CPU racers.** Slide through corners for boosts, take shortcuts, dodge hazards and traffic, wait for trains. To keep races close, a CPU drives better or worse. Its kart never gets faster, and the help fades out near the finish.
- **Shortcuts and forks.** Extra roads that leave the lap and rejoin it, some open only on certain laps.
- **Moving things.** Traffic, trains, animals, presses, wrecking balls and flying saucers from a list of paths and timings.
- **Race rules.** Ghosts, pothole filling, rivals, bosses with their own items.
- **Track looks.** Time of day, stars, snow and leaves, lakes and rivers, roofs, and scenery that changes each lap.
- **Items.** Twelve, with a waiting period after the CPUs hit the player.
- **Sound.** Engine, tires, effects and a song per track, all synthesized. No audio files.
- **Sprite racers.** A 3D model of each racer is baked into a 16-angle sprite sheet at startup, then shown as a billboard that turns as you circle it.
- **Race manager.** Countdown, laps, positions, results, chase camera, drift sparks.
- **Input.** Keyboard, plus landscape touch controls (thumb steering on the left, GAS, DRIFT and BRAKE on the right). Holding DRIFT keeps the throttle on, so one thumb can slide from GAS to DRIFT.

## Using it

The game page needs an import map so the engine's `three` import resolves:

```html
<script type="importmap">
{ "imports": { "three": "./engine/vendor/three.module.min.js" } }
</script>
```

Then:

```js
import { LowResRenderer, Input, Track, SpriteBaker, Race, STEP } from './engine/src/index.js';

const renderer = new LowResRenderer({ canvas, internalHeight: 240 });
const input = new Input();
const track = new Track({ name: 'My Track', halfWidth: 8.5, laps: 3, points: [[x, z], ...] });

const baker = new SpriteBaker();
const atlas = baker.bake((THREE) => buildRacerModel(THREE)); // Group facing -Z

const race = new Race({
  renderer, track, input,
  entries: [{ id, name, cls: 'medium', atlas, isPlayer: false }, /* ... player last */],
});

// every frame
race.update(STEP);          // fixed 1/60 step, as many as needed
race.updateVisuals(frameDt);
race.render();
```

Touch control styles live in the game's CSS (see `css/style.css` in Muncie-Kart for the `#touch-ui` rules).

## Layout

| File | Job |
| --- | --- |
| `src/renderer.js` | Low resolution WebGL renderer |
| `src/trackdata.js` | The shape of a track: path, height, width, bank, surface, progress, start grid |
| `src/track.js` | Drawing a track: road, land, walls, bridges, trees, signs |
| `src/surfaces.js` | What each road surface does |
| `src/geofile.js` | Reads KMZ, KML and GeoJSON |
| `src/import.js` | Turns a map drawing into a track, and a track into KML |
| `src/check.js` | Measures a track and has robots drive it |
| `src/physics.js` | Kart state and arcade driving, three weight classes |
| `src/ai.js` | CPU driver |
| `src/items.js` | Items, item boxes, boost pads, coins, road hazards |
| `src/movers.js` | Things that move by themselves. The list of types is at the top of the file |
| `src/extras.js` | Ghosts and potholes |
| `src/audio.js`, `src/songs.js` | Sound effects, engine noise, and songs from short recipes |
| `src/haptics.js` | Vibration |
| `src/sprites.js` | Sprite baking, billboards, drift sparks |
| `src/input.js` | Keyboard and touch input |
| `src/race.js` | Race manager and chase camera |
| `vendor/` | Three.js (MIT licensed), bundled as one file |

## Versioning

Games pin a release by copying it into their own `engine/` folder (Muncie-Kart has `tools/sync-engine.sh` for this). Changes that alter existing behavior ship as options so older games keep working.

## Making a track from a map

```sh
node tools/import-track.mjs drawing.kmz --out my-track.js   # KMZ, KML or GeoJSON in, track file out
node tools/test-track.mjs my-track.js                       # eight robots drive it
node tools/import-track.mjs --to-kml my-track.js --at 40.2067,-85.3762 --out my-track.kml   # and back to Google Earth
node test/import.mjs                                        # importer tests
```

The road is a line, drawn in driving direction. Pins named `start`, `hill 40`, `height 40`, `jump`, `bank 15`, `dirt`, `width 70`, `items`, `boost`, `coins`, `oil`, `cones`, `sign HELLO`, `bridge start`, `bridge end`, `no walls` and `walls` add the rest. Any other named pin becomes a landmark. A second line named `shortcut` (or `shortcut dirt`), with both ends touching the road, becomes a shortcut. The full list is at the top of `src/import.js`. The importer rounds corners that are too sharp for karts and scales the lap to a set length (1 unit is about 1 meter, and heights are never scaled).
