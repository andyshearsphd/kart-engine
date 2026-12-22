// Arcade kart physics. Not a simulation: a heading, a velocity direction that lags the
// heading while drifting, and a speed number. Tuned by feel.
import { clamp, wrapAngle, TAU } from './math.js';
import { SURFACES } from './surfaces.js';

export const KART_CLASSES = {
  light: { max: 33, accel: 28, turn: 2.15, mass: 0.8 },
  medium: { max: 34.5, accel: 23, turn: 1.95, mass: 1.0 },
  heavy: { max: 36, accel: 18.5, turn: 1.7, mass: 1.35 },
};

const HOP_TIME = 0.28;
const GRAVITY = 40;
const AIR_GAP = 0.35; // how far the road must fall away before the kart counts as flying

// Drift levels: hold time needed, and seconds of boost paid out on release.
export const DRIFT_TIERS = [
  { t: 0.8, boost: 0.6 },
  { t: 1.6, boost: 1.1 },
  { t: 2.5, boost: 1.7 },
];

export class Kart {
  constructor({ id, name = id, cls = 'medium', isPlayer = false, speedScale = 1 } = {}) {
    this.S = speedScale; // scales top speed, acceleration and speed thresholds
    this.id = id;
    this.name = name;
    this.clsName = cls;
    this.cls = KART_CLASSES[cls] || KART_CLASSES.medium;
    this.isPlayer = isPlayer;
    this.speedMul = 1; // set by the race for CPU difficulty and catch-up
    this.radius = 1.25;
    this.frozen = false;
    this.reset(0, 0, 0);
  }

  reset(x, z, yaw) {
    this.x = x;
    this.z = z;
    this.psi = yaw; // heading
    this.theta = yaw; // direction of travel
    this.spd = 0;
    this.kx = 0;
    this.kz = 0;
    this.steerSm = 0;
    this.drifting = false;
    this.driftDir = 0;
    this.driftT = 0;
    this.driftTier = 0;
    this.boostT = 0;
    this.hop = 0;
    this.hopY = 0;
    this.hint = -1;
    this.lat = 0;
    this.offroad = false;
    this.braking = false;
    // Items
    this.item = null;
    this.itemCount = 0;
    this.itemRollT = 0;
    this.cpuUseT = 0;
    this.coins = 0;
    this.spinT = 0;
    this.spinAng = 0;
    this.flatT = 0;
    this.invulnT = 0;
    this.goldenT = 0;
    this.padT = 0;
    // Height
    this.y = 0;
    this.ghostY = 0; // where gravity alone would put the kart since it last touched down
    this.ghostV = 0;
    this.air = false;
    this.airT = 0;
    this.lastAirT = 0;
    this.trick = false;
    this.trickA = 0;
    this.falling = 0; // counts up after driving off an open edge
    this.hillBoost = 0;
    this.surface = 'asphalt';
    this.stallT = 0;
    this.rescues = 0;
    this.note = null; // 'takeoff', 'trick', 'land' or 'rescue', read and cleared by the race
    this._driftHeld = false;
    this.wallContact = false;
    this.wallHitFlag = 0; // set to a small timer on impact so the game can play a sound
    this.dist = 0;
    this.lastS = 0;
    this.finished = false;
    this.finishTime = 0;
    this.stuckT = 0;
  }

  // Put the kart on the grid and set its progress so the start line is dist 0.
  place(x, z, yaw, track, hint = -1) {
    this.reset(x, z, yaw);
    const pr = track.project(x, z, hint);
    this.hint = pr.i;
    this.lat = pr.lat;
    this.lastS = pr.s;
    // Grid slots sit behind the line: progress is slightly negative.
    this.dist = pr.s > 0.5 ? pr.s - 1 : pr.s;
    this._sitDown(track, pr);
  }

  _sitDown(track, pr) {
    this.y = this.ghostY = track.heightAt(pr.i, pr.fr, pr.lat);
    this.ghostV = 0;
    this.air = false;
    this.airT = 0;
    this.trick = false;
    this.trickA = 0;
    this.falling = 0;
  }

  respawn(track) {
    const pr = track.project(this.x, this.z, this.hint);
    // Never put a kart back on a ramp: step back to the road before it.
    let i = (pr.i - 4 + track.N) % track.N;
    for (let k = 0; k < 60 && track.onRamp[i]; k++) i = (i - 1 + track.N) % track.N;
    this.x = track.px[i];
    this.z = track.pz[i];
    this.psi = this.theta = track.yawAt(i);
    this.spd = 0;
    this.kx = this.kz = 0;
    this.drifting = false;
    this.boostT = 0;
    this.hint = i;
    this.wallContact = false;
    this.stuckT = 0;
    const p2 = track.project(this.x, this.z, i);
    this.lat = p2.lat;
    let d = p2.s - this.lastS;
    if (d > 0.5) d -= 1;
    else if (d < -0.5) d += 1;
    this.dist += d;
    this.lastS = p2.s;
    this.hillBoost = 0;
    this._sitDown(track, p2);
  }

  // Ending a drift on purpose pays out a boost. A crash (noBoost) cancels it for nothing.
  _endDrift(noBoost = false) {
    if (!this.drifting) return;
    const t = this.driftT;
    if (!noBoost) {
      for (const tier of DRIFT_TIERS) if (t > tier.t) this.boostT = Math.max(this.boostT, tier.boost);
    }
    this.drifting = false;
    this.driftDir = 0;
    this.driftT = 0;
    this.driftTier = 0;
  }

  /** input = { steer: -1..1 (positive is right), gas, brake, drift } */
  step(dt, inp, track) {
    const c = this.cls;
    const live = !this.frozen;
    // Spun out: no control, speed bleeds off, and the kart turns round and round.
    if (this.spinT > 0) {
      this.spinT -= dt;
      this.spinAng += dt * (Math.PI * 4 / 1.1);
      this.spd *= Math.exp(-2.4 * dt);
      inp = { steer: 0, gas: false, brake: false, drift: false };
      if (this.spinT <= 0) this.spinAng = 0;
    }
    if (this.flatT > 0) this.flatT -= dt;
    if (this.stallT > 0) {
      this.stallT -= dt;
      inp = { ...inp, gas: false, drift: false };
    }
    // Off an open edge: drop for a moment, then come back on the road.
    if (this.falling > 0) {
      this.falling += dt;
      this.ghostV -= GRAVITY * dt;
      this.ghostY += this.ghostV * dt;
      this.y = this.ghostY;
      this.x += -Math.sin(this.theta) * this.spd * dt;
      this.z += -Math.cos(this.theta) * this.spd * dt;
      this.spd *= Math.exp(-1.5 * dt);
      if (this.falling > 0.9) {
        this.respawn(track);
        this.invulnT = Math.max(this.invulnT, 1.6);
        this.rescues++;
        this.note = 'rescue';
      }
      return;
    }
    const surf = SURFACES[this.surface] || SURFACES.asphalt;
    const steerIn = live ? clamp(inp.steer || 0, -1, 1) : 0;
    let gas = live && !!inp.gas;
    const brake = live && !!inp.brake;
    this.braking = brake && !gas && this.spd > 6 * this.S;
    const driftBtn = live && !!inp.drift;
    this.steerSm += (steerIn - this.steerSm) * Math.min(1, dt * 12);
    if (this.wallHitFlag > 0) this.wallHitFlag = Math.max(0, this.wallHitFlag - dt);

    // Drift: hop into a slide while steering, hold it, release for a boost.
    const freshDrift = driftBtn && !this._driftHeld;
    this._driftHeld = driftBtn;
    // A press just before the lip counts too, so the timing is forgiving.
    this._trickT = freshDrift ? 0.22 : Math.max(0, (this._trickT || 0) - dt);
    if (this.air && this._trickT > 0 && !this.trick) {
      this.trick = true;
      this._trickT = 0;
      this.note = 'trick';
    }
    if (this.trick) this.trickA = Math.min(TAU, this.trickA + dt * (TAU / 0.45));
    if (driftBtn && !this.air && !this.drifting && this.spd > 12 * this.S && Math.abs(this.steerSm) > 0.25 && !this.offroad) {
      this.drifting = true;
      this.driftDir = Math.sign(this.steerSm);
      this.driftT = 0;
      this.hop = HOP_TIME;
    }
    if (this.drifting) {
      if (!driftBtn || this.spd < 8 * this.S) {
        this._endDrift();
      } else {
        this.driftT += dt * surf.drift;
        this.driftTier = 0;
        for (const tier of DRIFT_TIERS) if (this.driftT > tier.t) this.driftTier++;
      }
    }
    if (this.hop > 0) {
      this.hop = Math.max(0, this.hop - dt);
      this.hopY = Math.sin(Math.PI * (1 - this.hop / HOP_TIME)) * 0.9;
    } else {
      this.hopY = 0;
    }

    // Drifting holds the throttle, so a thumb can slide from GAS to DRIFT.
    // So does a boost, so a trick does not need a second thumb on GAS.
    if (this.drifting || (this.boostT > 0 && live && !brake)) gas = true;

    // Heading.
    // While drifting, steering toward the slide tightens it and steering away widens it.
    let eff = this.steerSm;
    if (this.drifting) {
      const t = clamp(this.steerSm * this.driftDir, -1, 1);
      eff = this.driftDir * (t < 0 ? 0.45 + 0.6 * t : 0.45 + 0.55 * t);
    }
    const sp = Math.abs(this.spd);
    const S = this.S;
    const tr = c.turn * clamp(0.3 + sp / (10 * S), 0, 1) * (1 - 0.18 * clamp(sp / (c.max * S), 0, 1)) * (this.drifting ? 1.3 : 1);
    const rev = this.spd < -0.5 ? -1 : 1;
    this.psi -= eff * tr * (this.air ? 0.35 : 1) * dt * rev;

    // Direction of travel follows the heading, loosely while drifting.
    if (this.spd >= 0) {
      const k = this.air ? 2 : this.drifting ? 4.5 * (0.6 + 0.4 * surf.grip) : this.offroad ? 10 : 22 * surf.grip;
      this.theta += wrapAngle(this.psi - this.theta) * (1 - Math.exp(-k * dt));
    } else {
      this.theta = this.psi;
    }

    // Speed.
    const coinMul = 1 + this.coins * 0.01;
    // Hills: pick up speed going down, lose some going up. The gain lingers at the bottom.
    const yawT = track.yawAt(this.hint);
    const dirT = Math.cos(wrapAngle(this.theta - yawT));
    const dirN = -Math.sin(wrapAngle(this.theta - yawT)); // positive when moving right
    const frNow = this._fr || 0;
    const rise = (track.onRamp[this.hint] ? 0 : track.slopeAt(this.hint, frNow)) * dirT + track.bank[this.hint] * dirN;
    const hillWant = this.air ? this.hillBoost : clamp(-rise * 1.6, -0.2, 0.3);
    this.hillBoost += (hillWant - this.hillBoost) * Math.min(1, dt * (hillWant > this.hillBoost ? 4 : 0.9));
    if (!this.air && live) this.spd -= clamp(rise, -0.4, 0.4) * GRAVITY * 0.5 * dt;
    let maxS = c.max * S * this.speedMul * coinMul * (1 + this.hillBoost) * (this.offroad ? 1 : surf.max);
    if (this.flatT > 0) maxS *= 0.45;
    if (this.boostT > 0) maxS = c.max * S * this.speedMul * coinMul * (1 + Math.max(0, this.hillBoost)) * 1.38 * (this.offroad ? 0.85 : 1);
    else if (this.offroad) maxS *= 0.55;
    const boosting = this.boostT > 0;
    if (this.boostT > 0) this.boostT = Math.max(0, this.boostT - dt);

    if (this.air) {
      // Wheels off the ground: keep the speed you left with.
    } else if (gas) {
      if (this.spd < maxS) {
        const room = clamp(1 - this.spd / maxS, 0, 1);
        this.spd = Math.min(maxS, this.spd + c.accel * surf.accel * S * (boosting ? 2.4 : 1) * (0.2 + 0.8 * room) * dt);
      }
    } else if (brake) {
      this.spd -= (this.spd > 0.5 ? 38 : 14) * S * dt;
      this.spd = Math.max(-9 * S, this.spd);
    } else if (this.spd > 0) {
      this.spd = Math.max(0, this.spd - (3 + this.spd * 0.06) * S * dt);
    } else {
      this.spd = Math.min(0, this.spd + 8 * dt);
    }
    if (this.spd > maxS && !this.air) this.spd = Math.max(maxS, this.spd - 22 * S * dt);

    // Move.
    this.x += (-Math.sin(this.theta) * this.spd + this.kx) * dt;
    this.z += (-Math.cos(this.theta) * this.spd + this.kz) * dt;
    const kd = Math.exp(-6 * dt);
    this.kx *= kd;
    this.kz *= kd;

    // Walls and off-road, from the new position.
    const pr = track.project(this.x, this.z, this.hint);
    this.hint = pr.i;
    const lim = track.wallAt(pr.i) - 0.9;
    if (Math.abs(pr.lat) > lim && track.open[pr.i]) {
      if (!this.air || this.ghostY < track.heightAt(pr.i, pr.fr, pr.lat)) {
        this.falling = dt;
        this.air = false;
        this.ghostY = this.y;
        this.ghostV = Math.min(0, this.ghostV);
        this._endDrift(true);
        this.boostT = 0;
      }
    } else if (Math.abs(pr.lat) > lim) {
      const sgn = Math.sign(pr.lat);
      const over = Math.abs(pr.lat) - lim;
      this.x -= track.nx[pr.i] * sgn * over;
      this.z -= track.nz[pr.i] * sgn * over;
      if (!this.wallContact) {
        this.spd *= 0.72;
        this.kx = -track.nx[pr.i] * sgn * 7 * S;
        this.kz = -track.nz[pr.i] * sgn * 7 * S;
        this.wallHitFlag = 0.25;
        this._endDrift(true);
      } else {
        this.spd *= 1 - 1.2 * dt;
      }
      this.wallContact = true;
      const yaw = track.yawAt(pr.i);
      const along = Math.cos(wrapAngle(yaw - this.theta)) >= 0 ? yaw : yaw + Math.PI;
      this.theta += wrapAngle(along - this.theta) * Math.min(1, dt * 8);
      this.psi += wrapAngle(along - this.psi) * Math.min(1, dt * 2.5);
    } else {
      this.wallContact = false;
    }
    const pf = track.project(this.x, this.z, this.hint);
    this.hint = pf.i;
    this.lat = pf.lat;
    this._fr = pf.fr;
    this.offroad = Math.abs(pf.lat) > track.hw[pf.i] + track.curbW;
    this.surface = track.surfaceAt(pf.i, pf.lat);
    this._vertical(dt, track, pf);

    // Race progress.
    let d = pf.s - this.lastS;
    if (d > 0.5) d -= 1;
    else if (d < -0.5) d += 1;
    this.dist += d;
    this.lastS = pf.s;

    // Stuck detection (gas held but not moving).
    if (gas && Math.abs(this.spd) < 1.5 * S) this.stuckT += dt;
    else this.stuckT = Math.max(0, this.stuckT - dt);
  }

  // Height. ghostY falls under gravity from the last touch. While the road rises to meet it the
  // kart is on the ground. When the road drops away faster than gravity, the kart flies.
  _vertical(dt, track, p) {
    const g = track.heightAt(p.i, p.fr, p.lat);
    const yawT = track.yawAt(p.i);
    const rel = wrapAngle(this.theta - yawT);
    const roadV = this.spd * (track.slopeAt(p.i, p.fr) * Math.cos(rel) - track.bank[p.i] * Math.sin(rel));
    this.ghostV -= GRAVITY * dt;
    this.ghostY += this.ghostV * dt;
    if (this.ghostY <= g) {
      if (this.air) {
        this.air = false;
        this.lastAirT = this.airT;
        this.landTrick = this.trick && this.airT > 0.25;
        if (this.landTrick) this.boostT = Math.max(this.boostT, 0.8);
        this.trick = false;
        this.trickA = 0;
        this.note = 'land';
      }
      this.ghostY = g;
      this.ghostV = clamp(roadV, -40, 40);
      this.y = g;
    } else if (this.air) {
      this.airT += dt;
      this.y = this.ghostY;
    } else if (this.ghostY - g > AIR_GAP) {
      this.air = true;
      this.airT = 0;
      this.y = this.ghostY;
      if (this.drifting) this._endDrift();
      this.note = 'takeoff';
    } else {
      this.y = g;
    }
  }

  get kmh() {
    return Math.round((Math.abs(this.spd) / this.S) * 4);
  }
}
