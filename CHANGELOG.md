# Changelog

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
