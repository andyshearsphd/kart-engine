# kart-engine

A small browser engine for Nintendo 64 era kart racers. It powers Muncie Kart and is meant to be reused by any later kart game.

Version 0.1.0. No build step: plain ES modules plus a vendored copy of Three.js (`vendor/`).

## What it does

- **Low resolution renderer.** Draws small and scales up with sharp pixels, with fog and soft textures.
- **Tracks from data.** A closed centerline path plus a width. The engine builds the road, curbs, walls, start line, banner, trees, sky and clouds, and tracks each kart's progress around the lap.
- **Arcade kart physics.** Three weight classes, drift hop with a boost on release, wall bounces, off-road slowdown, kart-to-kart bumps.
- **CPU racers.** Follow the track, slow for corners, shift lanes around slower karts, mild catch-up.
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
| `src/track.js` | Centerline path, road and scenery, progress, start grid |
| `src/physics.js` | Kart state and arcade driving, three weight classes |
| `src/ai.js` | CPU driver |
| `src/sprites.js` | Sprite baking, billboards, drift sparks |
| `src/input.js` | Keyboard and touch input |
| `src/race.js` | Race manager and chase camera |
| `vendor/` | Three.js (MIT licensed), bundled as one file |

## Versioning

Games pin a release by copying it into their own `engine/` folder (Muncie-Kart has `tools/sync-engine.sh` for this). Changes that alter existing behavior ship as options so older games keep working.
