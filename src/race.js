// Race: owns the karts, CPU drivers, countdown, laps, positions, kart bumping and the
// chase camera. The game supplies a track, a list of entries and the player's input.
import * as THREE from 'three';
import { Kart } from './physics.js';
import { CpuDriver } from './ai.js';
import { KartSprite, Sparks } from './sprites.js';
import { ItemSystem } from './items.js';
import { MoverSystem } from './movers.js';
import { Ghost, Potholes, Recorder } from './extras.js';
import { SURFACES } from './surfaces.js';
import { clamp, lerp, wrapAngle, makeRng } from './util.js';

export const STEP = 1 / 60;

export class Race {
  /**
   * entries: [{ id, name, cls: 'light'|'medium'|'heavy', atlas, isPlayer }]
   * The entry order is the grid order (pole position first). An entry can add skill (0 to 1),
   * rival: true, lane and shortcuts to shape its driver.
   * difficulty: 0 to 1, how close and how sharp the CPU field is.
   * models: builders for anything in track.def.movers.
   * boxes: false leaves out the item boxes, for time trials.
   * ghost: { data, atlas, cls } to race against. record: true keeps this run for next time.
   * potholes: { filled: [...], live } shows potholes. When live, the player fills them.
   * An entry can also have scale (a bigger kart) and gear: { every, items } (a boss that never
   * runs out of its favorite items).
   */
  constructor({ renderer, track, entries, input, laps, difficulty = 0.55, seed = 3, speedScale = 1, camera = {}, items = false, itemAggro = 0.55, models = {}, boxes = true, ghost = null, record = false, potholes = null }) {
    this.S = speedScale;
    this.camCfg = { dist: 8.6, height: 4.1, fov: 62, fovSpeed: 6, fovBoost: 8, ...camera };
    this.renderer = renderer;
    this.track = track;
    this.input = input;
    this.laps = laps ?? track.laps;
    this.difficulty = difficulty;
    this.scene = new THREE.Scene();
    track.buildScene(this.scene);
    this.camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.3, 1500);
    this.rng = makeRng(seed);

    this.karts = [];
    this.sprites = [];
    this.drivers = new Map();
    entries.forEach((e, k) => {
      const kart = new Kart({ id: e.id, name: e.name, cls: e.cls, isPlayer: !!e.isPlayer, speedScale: this.S });
      const slot = track.gridSlot(k);
      kart.place(slot.x, slot.z, slot.yaw, track, slot.i);
      kart.frozen = true;
      kart.entry = e;
      this.karts.push(kart);
      const sprite = new KartSprite(e.atlas);
      sprite.size = e.scale ?? 1;
      kart.big = e.scale ?? 1;
      sprite.addTo(this.scene);
      this.sprites.push(sprite);
      if (!e.isPlayer) {
        const skill = e.skill ?? clamp(difficulty * 0.75 + this.rng() * 0.3, 0, 1);
        kart.rival = !!e.rival;
        this.drivers.set(kart, new CpuDriver({ skill, lane: e.lane ?? this.rng() * 1.2 - 0.6, seed: 10 + k + Math.floor(this.rng() * 900), shortcuts: e.shortcuts ?? skill * 0.7 }));
      }
    });
    this.player = this.karts.find((k) => k.isPlayer) || this.karts[0];
    this.autopilot = new CpuDriver({ skill: 0.6, lane: 0, seed: 77 });
    this._spreadField();
    this.sparks = new Sparks();
    this.sparks.addTo(this.scene);
    this.items = items ? new ItemSystem(this, { aggro: itemAggro, seed: seed + 88, boxes }) : null;
    track.setLap(1);
    track.race = this;
    this.movers = track.def.movers?.length ? new MoverSystem(this, track.def.movers, models, THREE) : null;
    this.world = { items: this.items, movers: this.movers };
    this.ghost = ghost ? new Ghost(ghost.data, ghost.atlas, this.scene, ghost.cls) : null;
    this.recorder = record ? new Recorder() : null;
    this.potholes = potholes ? new Potholes(this, potholes.filled, potholes.live) : null;
    this._lapSeen = 1;
    this._prevItem = false;
    this._gasFrom = null; // countdown time when the player pressed gas and held it

    this.phase = 'countdown'; // countdown, racing, finished
    this.countT = 3.2;
    this.time = 0;
    this.finishCount = 0;
    this.events = [];
    this._pd = false;
    this._pt = 0;
    this._pb = 0;
    this._camInit = false;
    this.camYaw = this.player.psi;
    this.camSlope = 0;
    this.camPos = new THREE.Vector3();
    this._wrong = 0;
    this._snapCamera();
    this.updateVisuals();
  }

  // ---------- state ----------

  get countdownText() {
    if (this.phase !== 'countdown') return this.time < 1.0 && this.phase === 'racing' ? 'GO!' : '';
    const n = Math.ceil(this.countT - 0.2);
    return n > 0 ? String(Math.min(3, n)) : '';
  }

  ranking() {
    const list = this.karts.slice();
    list.sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.dist - a.dist;
    });
    return list;
  }

  placeOf(kart) {
    return this.ranking().indexOf(kart) + 1;
  }

  get lap() {
    return clamp(Math.floor(this.player.dist) + 1, 1, this.laps);
  }

  get wrongWay() {
    return this._wrong > 1.0;
  }

  takeEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }

  // ---------- simulation ----------

  update(dt) {
    const input = this.input.poll();
    if (this.phase === 'countdown') {
      this.countT -= dt;
      if (!input.gas) this._gasFrom = null;
      else if (this._gasFrom === null) this._gasFrom = this.countT;
      if (this.countT <= 0.2 && this.karts[0].frozen) {
        for (const k of this.karts) k.frozen = false;
        this._launch();
        this.phase = 'racing';
        this.time = 0;
        this.events.push({ type: 'go' });
      }
    } else {
      this.time += dt;
    }

    for (const kart of this.karts) {
      let inp;
      if (kart.isPlayer && !kart.finished) inp = input;
      else if (kart.isPlayer && kart.finished) inp = this.autopilot.drive(kart, dt, this.track, this.karts, this.world);
      else inp = this.drivers.get(kart).drive(kart, dt, this.track, this.karts, this.world);
      this._slipstream(kart, dt);
      if (this.items && this.phase !== 'countdown') {
        if (kart.isPlayer && !kart.finished) {
          // A fresh press uses the item. Holding BRAKE throws or drops it backward.
          if (inp.item && !this._prevItem) this.items.use(kart, !!inp.brake);
          this._prevItem = !!inp.item;
        } else if (!kart.isPlayer) {
          const d = this.items.cpuDecide(kart, dt);
          if (d) this.items.use(kart, d.back);
        }
      }
      kart.step(dt, inp, this.track);
      if (kart.stuckT > 2.5) kart.respawn(this.track);
      if (!kart.finished && kart.dist >= this.laps) {
        kart.finished = true;
        kart.finishTime = this.time;
        kart.finishRank = ++this.finishCount;
        if (kart.isPlayer) {
          this.events.push({ type: 'player-finish', place: this.placeOf(kart) });
          this.phase = 'finished';
          this.finishedAt = this.time;
        }
      }
      if (kart.wallHitFlag > 0.24 && kart.isPlayer) this.events.push({ type: 'wall' });
      if (kart.isPlayer) {
        if (kart.drifting && !this._pd) this.events.push({ type: 'hop' });
        if (kart.drifting && kart.driftTier > this._pt) this.events.push({ type: 'tier', tier: kart.driftTier });
        if (kart.boostT > 0 && !(this._pb > 0)) this.events.push({ type: 'boost' });
        if (kart.chain > (this._pc || 1)) this.events.push({ type: 'chain', n: kart.chain });
        this._pc = Math.max(1, kart.chain);
        if (kart.note === 'trick') this.events.push({ type: 'trick' });
        if (kart.note === 'takeoff') this.events.push({ type: 'takeoff' });
        if (kart.note === 'rescue') this.events.push({ type: 'rescue' });
        if (kart.note === 'land' && kart.lastAirT > 0.12) {
          this.events.push({ type: 'land', airT: kart.lastAirT, trick: kart.landTrick });
          const d = SURFACES[kart.surface]?.dust || [0.9, 0.9, 0.95];
          this.sparks.burst(kart, 12, d);
        }
        this._pd = kart.drifting;
        this._pt = kart.drifting ? kart.driftTier : 0;
        this._pb = kart.boostT;
      }
      kart.note = null;
    }
    if (this.phase !== 'countdown') {
      this._pace(dt);
      const lap = this.lap;
      if (lap !== this._lapSeen) {
        this._lapSeen = lap;
        this.track.setLap(lap);
        this.track.showLap?.(lap);
        this.events.push({ type: 'lap', lap, last: lap === this.laps });
      }
    }
    this._collide();
    if (this.items && this.phase !== 'countdown') this.items.update(dt);
    if (this.movers) this.movers.update(dt);
    if (this.potholes) this.potholes.update(dt);
    if (this.recorder && this.phase === 'racing') this.recorder.sample(this.player, this.time);
    if (this.items && this.phase !== 'countdown') this._gear(dt);
    this._wrongWay(dt);
    this.sparks.dust(dt, this.karts, this.player);
    this.sparks.update(dt, this.player);
  }

  // Start boost. Press gas while the 1 is showing and hold it. The closer to GO, the bigger the
  // boost. Holding gas since the 3 or the 2 floods the engine for a moment.
  _launch() {
    const S = this.S;
    const p = this.player;
    if (this._gasFrom !== null) {
      const early = this._gasFrom - 0.2; // seconds before GO
      let kind = 'stall';
      if (early <= 0.45) kind = 'perfect';
      else if (early <= 1.02) kind = 'good';
      if (kind === 'stall') p.stallT = 0.6;
      else {
        p.boost(kind === 'perfect' ? 1.3 : 0.7);
        p.spd = p.cls.max * S * (kind === 'perfect' ? 0.5 : 0.3);
      }
      this.events.push({ type: 'launch', kind });
    }
    for (const k of this.karts) {
      if (k.isPlayer) continue;
      if (this.rng() < 0.35) {
        k.boost(0.6);
        k.spd = k.cls.max * S * 0.28;
      }
    }
  }

  // A boss keeps getting its favorite items.
  _gear(dt) {
    for (const k of this.karts) {
      const g = k.entry.gear;
      if (!g || k.finished || k.item || k.itemRollT > 0) continue;
      k.gearT = (k.gearT ?? g.every * 0.6) - dt;
      if (k.gearT > 0) continue;
      k.gearT = g.every;
      this.items._give(k, g.items[Math.floor(this.rng() * g.items.length)]);
    }
  }

  // ---------- keeping it interesting ----------

  // Each CPU gets a spot it would like to hold, in seconds ahead of or behind the player. Rivals
  // want to be right there. The rest string out behind them.
  _spreadField() {
    const cpus = this.karts.filter((k) => !k.isPlayer);
    const rivals = cpus.filter((k) => k.rival);
    const rest = cpus.filter((k) => !k.rival);
    const D = clamp(this.difficulty, 0, 1);
    rivals.forEach((k, n) => { k.spot = lerp(-1.2, 1.1, D) - n * 1.1; });
    rest.forEach((k, n) => { k.spot = lerp(-2.2, 0.2, D) - (n + 1) * lerp(1.5, 0.95, D); });
  }

  // Move each driver's pace toward what would put it on its spot. Help and handicap both fade out
  // over the last fifth of the race, so the finish is honest.
  _pace(dt) {
    const p = this.player;
    const lapTime = this.track.length / (34 * this.S);
    const done = clamp(p.dist / this.laps, 0, 1);
    const fade = clamp((1 - done) / 0.2, 0, 1);
    for (const k of this.karts) {
      const d = this.drivers.get(k);
      if (!d) continue;
      const ahead = (k.dist - p.dist) * lapTime; // seconds ahead of the player
      const want = clamp(d.skill + ((k.spot ?? 0) - ahead) * 0.22, 0, 1);
      const goal = lerp(d.skill, want, 0.25 + 0.75 * fade);
      d.pace += (goal - d.pace) * Math.min(1, dt * 0.8);
    }
  }

  // Tuck in close behind another kart for a moment to be pulled along, then sling past.
  _slipstream(k, dt) {
    k.draftWait = Math.max(0, k.draftWait - dt);
    let on = false;
    if (!k.air && !k.carry && !k.offroad && k.spd > 22 * this.S && k.draftWait <= 0 && this.phase !== 'countdown') {
      const fx = -Math.sin(k.theta);
      const fz = -Math.cos(k.theta);
      for (const o of this.karts) {
        if (o === k || o.spd < 18 * this.S || o.carry) continue;
        const dx = o.x - k.x;
        const dz = o.z - k.z;
        const a = dx * fx + dz * fz;
        if (a > 3 && a < 17 && Math.abs(dx * -fz + dz * fx) < 1.9 && Math.abs(o.y - k.y) < 2.5) { on = true; break; }
      }
    }
    k.draftT = on ? k.draftT + dt : Math.max(0, k.draftT - dt * 2);
    if (k.draftT > 1.15) {
      k.draftT = 0;
      k.draftWait = 2.5;
      k.boost(0.75);
      if (k.isPlayer) this.events.push({ type: 'slipstream' });
    }
  }

  /** Spin, flatten or bounce a kart, whatever did it. Returns false if it was protected. */
  hitKart(kart, kind, by = null) {
    if (this.items) return this.items._hit(kart, kind, by);
    if (kart.finished || kart.invulnT > 0 || kart.spinT > 0 || kart.flatT > 0) return false;
    if (kind === 'flat') { kart.flatT = 1.5; kart.invulnT = 3.7; kart.spd *= 0.3; } else { kart.spinT = 1.1; kart.spinAng = 0; kart.invulnT = 3.3; }
    kart._endDrift(true);
    kart.boostT = 0;
    if (kart.isPlayer) this.events.push({ type: 'hit', kind });
    return true;
  }

  hitByMover(kart, m, nx, nz) {
    const golden = kart.goldenT > 0;
    if (m.hit === 'spin' || m.hit === 'flat') {
      if (golden) return;
      this.hitKart(kart, m.hit);
      if (m.d.solid) { kart.kx += nx * 16; kart.kz += nz * 16; }
      return;
    }
    if (m.hit === 'slow') {
      if (golden) return;
      kart.spd *= 0.55;
      kart._endDrift(true);
      if (kart.isPlayer) this.events.push({ type: 'cone', what: m.d.model });
      return;
    }
    // Bounce off something bigger than you, and pick up some of its speed.
    const heavy = golden ? 0.3 : 1;
    kart.kx += nx * 20 * heavy + m.vx * 0.35 * heavy;
    kart.kz += nz * 20 * heavy + m.vz * 0.35 * heavy;
    kart.spd *= golden ? 0.95 : 0.42;
    kart._endDrift(true);
    if (!golden) { kart.boostT = 0; if (kart.coins > 0 && kart.invulnT <= 0) kart.coins--; }
    if (kart.isPlayer) this.events.push({ type: 'crash', what: m.d.model });
  }

  _collide() {
    const ks = this.karts;
    for (let a = 0; a < ks.length; a++) {
      for (let b = a + 1; b < ks.length; b++) {
        const A = ks[a];
        const B = ks[b];
        const dx = B.x - A.x;
        const dz = B.z - A.z;
        if (Math.abs(A.y - B.y) > 2.2 || A.falling > 0 || B.falling > 0 || A.carry || B.carry) continue;
        const min = A.radius * (A.big || 1) + B.radius * (B.big || 1);
        const d2 = dx * dx + dz * dz;
        if (d2 >= min * min || d2 < 1e-6) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d;
        const nz = dz / d;
        const overlap = min - d;
        const ia = 1 / A.cls.mass;
        const ib = 1 / B.cls.mass;
        const sum = ia + ib;
        A.x -= nx * overlap * (ia / sum);
        A.z -= nz * overlap * (ia / sum);
        B.x += nx * overlap * (ib / sum);
        B.z += nz * overlap * (ib / sum);
        // Push apart with a small knock, heavier karts shove lighter ones.
        const push = 4.5;
        A.kx -= nx * push * (ia / sum) * 2;
        A.kz -= nz * push * (ia / sum) * 2;
        B.kx += nx * push * (ib / sum) * 2;
        B.kz += nz * push * (ib / sum) * 2;
        // Rear-end contact costs the kart behind a little speed.
        const rel = (A.spd * -Math.sin(A.theta) - B.spd * -Math.sin(B.theta)) * nx + (A.spd * -Math.cos(A.theta) - B.spd * -Math.cos(B.theta)) * nz;
        if (rel > 3 * this.S) {
          A.spd *= 1 - 0.05 * (ib / sum) * 2;
          B.spd *= 1 + 0.01;
        } else if (rel < -3 * this.S) {
          B.spd *= 1 - 0.05 * (ia / sum) * 2;
          A.spd *= 1 + 0.01;
        }
        if (A.isPlayer || B.isPlayer) this.events.push({ type: 'bump' });
      }
    }
  }

  _wrongWay(dt) {
    const p = this.player;
    const i = p.hint >= 0 ? p.hint : 0;
    const t = p.tr || this.track;
    const dot = -Math.sin(p.psi) * t.tx[i] + -Math.cos(p.psi) * t.tz[i];
    if (dot < -0.35 && p.spd > 4 * this.S) this._wrong += dt;
    else this._wrong = Math.max(0, this._wrong - dt * 2);
  }

  // ---------- camera and drawing ----------

  _snapCamera() {
    const p = this.player;
    this.camYaw = p.psi;
    const fx = -Math.sin(this.camYaw);
    const fz = -Math.cos(this.camYaw);
    this.camSlope = p.air ? 0 : (p.tr || this.track).slopeAt(p.hint >= 0 ? p.hint : 0);
    this.camPos.set(p.x - fx * this.camCfg.dist, 0, p.z - fz * this.camCfg.dist);
    this.camPos.y = this._cameraHeight(p);
    this._placeCamera(p, 1);
  }

  // Ride above the road behind the kart, so hills tilt the view without hiding the kart.
  _cameraHeight(p) {
    if (p.carry || p.falling > 0) return p.y + this.camCfg.height;
    const behind = (p.tr || this.track).groundY(this.camPos.x, this.camPos.z, p.hint);
    return Math.max(lerp(behind, p.y, 0.45) + this.camCfg.height, behind + 1.5);
  }

  _placeCamera(p, dtScale) {
    this.camera.position.copy(this.camPos);
    const fx = -Math.sin(this.camYaw);
    const fz = -Math.cos(this.camYaw);
    this.camera.lookAt(p.x + fx * 6, p.y + 1.6 + this.camSlope * 6, p.z + fz * 6);
  }

  updateVisuals(dt = STEP) {
    const p = this.player;
    // Camera follows the heading with some lag, so drifting shows the kart's side.
    const yawK = 1 - Math.exp(-6.5 * dt);
    this.camYaw += wrapAngle(p.psi - this.camYaw) * yawK;
    const fx = -Math.sin(this.camYaw);
    const fz = -Math.cos(this.camYaw);
    const boost = p.boostT > 0 ? 1 : 0;
    const cc = this.camCfg;
    const fovTarget = cc.fov + clamp(Math.abs(p.spd) / (36 * this.S), 0, 1) * cc.fovSpeed + boost * cc.fovBoost;
    this._fov = (this._fov ?? cc.fov) + (fovTarget - (this._fov ?? cc.fov)) * (1 - Math.exp(-4 * dt));
    this.camera.fov = this._fov;
    this.camera.updateProjectionMatrix();
    const dist = cc.dist + (boost ? 1.4 : 0);
    const tx = p.x - fx * dist;
    const tz = p.z - fz * dist;
    const posK = 1 - Math.exp(-14 * dt);
    this.camPos.x += (tx - this.camPos.x) * posK;
    this.camPos.z += (tz - this.camPos.z) * posK;
    this.camPos.y += (this._cameraHeight(p) - this.camPos.y) * (1 - Math.exp(-11 * dt));
    const i = p.hint >= 0 ? p.hint : 0;
    const T = p.tr || this.track;
    const back = Math.cos(wrapAngle(p.psi - T.yawAt(i))) < 0 ? -1 : 1;
    const want = p.air || p.carry || T.onRamp[i] ? this.camSlope * 0.96 : T.slopeAt(i) * back;
    this.camSlope += (clamp(want, -0.45, 0.45) - this.camSlope) * (1 - Math.exp(-5 * dt));
    this._placeCamera(p, 1);
    // Small rumble while boosting or rolling on the grass.
    const rough = (boost ? 0.09 : 0) + (p.spd > 8 * this.S && !p.air ? (p.offroad ? 0.06 : SURFACES[p.surface]?.rough || 0) : 0);
    if (rough > 0) {
      this.camera.position.x += (Math.random() - 0.5) * rough;
      this.camera.position.y += (Math.random() - 0.5) * rough;
    }
    this.track.updateSky(this.camera.position);
    this.track.tick(dt);
    this._drawKarts();
  }

  _drawKarts() {
    if (this.ghost) this.ghost.update(this.phase === 'countdown' ? 0 : this.time, this.camera.position);
    const tint = this.track.theme.kartTint;
    this.karts.forEach((k, n) => {
      const t = k.tr || this.track;
      const i = k.hint >= 0 ? k.hint : 0;
      const ground = k.carry ? k.y - 8 : k.air ? t.heightAt(i, k._fr || 0, k.lat) : k.y;
      // Lean with the bank, as seen from behind or in front.
      const facing = Math.cos(wrapAngle(this.camYaw - t.yawAt(i)));
      this.sprites[n].update(k, this.camera.position, ground, Math.atan(t.bank[i]) * facing, tint);
    });
  }

  // Slow orbit around the start grid, for title and menu backgrounds.
  attractCamera(t, radius = 30, height = 9, dt = STEP) {
    const tr = this.track;
    const i = (tr.N - Math.round(14 / tr.ds)) % tr.N;
    const cx = tr.px[i];
    const cz = tr.pz[i];
    const a = t * 0.22 + 0.6;
    this.camera.fov = 56;
    this.camera.updateProjectionMatrix();
    const y = tr.py[i];
    this.camera.position.set(cx + Math.cos(a) * radius, y + height, cz + Math.sin(a) * radius);
    this.camera.lookAt(cx, y + 1.8, cz);
    this.camYaw = this.player.psi;
    tr.updateSky(this.camera.position);
    tr.tick(dt);
    this._drawKarts();
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  // Results for the end screen. Karts still racing are ranked by progress.
  results() {
    return this.ranking().map((k, i) => ({
      place: i + 1,
      id: k.id,
      name: k.name,
      isPlayer: k.isPlayer,
      finished: k.finished,
      time: k.finished ? k.finishTime : null,
    }));
  }

  dispose() {
    if (this.items) this.items.dispose();
    this.scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const m = Array.isArray(o.material) ? o.material : [o.material];
        for (const x of m) {
          if (x.map) x.map.dispose();
          x.dispose();
        }
      }
    });
  }
}
