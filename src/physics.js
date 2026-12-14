// Arcade kart physics. Not a simulation: a heading, a velocity direction that lags the
// heading while drifting, and a speed number. Tuned by feel.
import { clamp, wrapAngle } from './util.js';

export const KART_CLASSES = {
  light: { max: 33, accel: 28, turn: 2.15, mass: 0.8 },
  medium: { max: 34.5, accel: 23, turn: 1.95, mass: 1.0 },
  heavy: { max: 36, accel: 18.5, turn: 1.7, mass: 1.35 },
};

const HOP_TIME = 0.28;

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
    this.wallContact = false;
    this.wallHitFlag = 0; // set to a small timer on impact so the game can play a sound
    this.dist = 0;
    this.lastS = 0;
    this.finished = false;
    this.finishTime = 0;
    this.stuckT = 0;
  }

  // Put the kart on the grid and set its progress so the start line is dist 0.
  place(x, z, yaw, track) {
    this.reset(x, z, yaw);
    const pr = track.project(x, z, -1);
    this.hint = pr.i;
    this.lat = pr.lat;
    this.lastS = pr.s;
    // Grid slots sit behind the line: progress is slightly negative.
    this.dist = pr.s > 0.5 ? pr.s - 1 : pr.s;
  }

  respawn(track) {
    const pr = track.project(this.x, this.z, -1);
    const i = (pr.i - 4 + track.N) % track.N;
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
    this.lastS = p2.s;
  }

  // Ending a drift on purpose pays out a boost. A crash (noBoost) cancels it for nothing.
  _endDrift(noBoost = false) {
    if (!this.drifting) return;
    const t = this.driftT;
    if (!noBoost) {
      if (t > 1.6) this.boostT = Math.max(this.boostT, 1.1);
      else if (t > 0.8) this.boostT = Math.max(this.boostT, 0.6);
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
    const steerIn = live ? clamp(inp.steer || 0, -1, 1) : 0;
    let gas = live && !!inp.gas;
    const brake = live && !!inp.brake;
    this.braking = brake && !gas && this.spd > 6 * this.S;
    const driftBtn = live && !!inp.drift;
    this.steerSm += (steerIn - this.steerSm) * Math.min(1, dt * 12);
    if (this.wallHitFlag > 0) this.wallHitFlag = Math.max(0, this.wallHitFlag - dt);

    // Drift: hop into a slide while steering, hold it, release for a boost.
    if (driftBtn && !this.drifting && this.spd > 12 * this.S && Math.abs(this.steerSm) > 0.25 && !this.offroad) {
      this.drifting = true;
      this.driftDir = Math.sign(this.steerSm);
      this.driftT = 0;
      this.hop = HOP_TIME;
    }
    if (this.drifting) {
      if (!driftBtn || this.spd < 8 * this.S) {
        this._endDrift();
      } else {
        this.driftT += dt;
        this.driftTier = this.driftT > 1.6 ? 2 : this.driftT > 0.8 ? 1 : 0;
      }
    }
    if (this.hop > 0) {
      this.hop = Math.max(0, this.hop - dt);
      this.hopY = Math.sin(Math.PI * (1 - this.hop / HOP_TIME)) * 0.9;
    } else {
      this.hopY = 0;
    }

    // Drifting holds the throttle, so a thumb can slide from GAS to DRIFT.
    if (this.drifting) gas = true;

    // Heading.
    // While drifting, steering toward the slide tightens it and steering away widens it.
    let eff = this.steerSm;
    if (this.drifting) {
      const t = clamp(this.steerSm * this.driftDir, -1, 1);
      eff = this.driftDir * (t < 0 ? 0.45 + 0.4 * t : 0.45 + 0.55 * t);
    }
    const sp = Math.abs(this.spd);
    const S = this.S;
    const tr = c.turn * clamp(0.3 + sp / (10 * S), 0, 1) * (1 - 0.18 * clamp(sp / (c.max * S), 0, 1)) * (this.drifting ? 1.3 : 1);
    const rev = this.spd < -0.5 ? -1 : 1;
    this.psi -= eff * tr * dt * rev;

    // Direction of travel follows the heading, loosely while drifting.
    if (this.spd >= 0) {
      const k = this.drifting ? 4.5 : this.offroad ? 10 : 22;
      this.theta += wrapAngle(this.psi - this.theta) * (1 - Math.exp(-k * dt));
    } else {
      this.theta = this.psi;
    }

    // Speed.
    const coinMul = 1 + this.coins * 0.01;
    let maxS = c.max * S * this.speedMul * coinMul;
    if (this.flatT > 0) maxS *= 0.45;
    if (this.boostT > 0) maxS = c.max * S * this.speedMul * coinMul * 1.38 * (this.offroad ? 0.85 : 1);
    else if (this.offroad) maxS *= 0.55;
    const boosting = this.boostT > 0;
    if (this.boostT > 0) this.boostT = Math.max(0, this.boostT - dt);

    if (gas) {
      if (this.spd < maxS) {
        const room = clamp(1 - this.spd / maxS, 0, 1);
        this.spd = Math.min(maxS, this.spd + c.accel * S * (boosting ? 2.4 : 1) * (0.2 + 0.8 * room) * dt);
      }
    } else if (brake) {
      this.spd -= (this.spd > 0.5 ? 38 : 14) * S * dt;
      this.spd = Math.max(-9 * S, this.spd);
    } else if (this.spd > 0) {
      this.spd = Math.max(0, this.spd - (3 + this.spd * 0.06) * S * dt);
    } else {
      this.spd = Math.min(0, this.spd + 8 * dt);
    }
    if (this.spd > maxS) this.spd = Math.max(maxS, this.spd - 22 * S * dt);

    // Move.
    this.x += (-Math.sin(this.theta) * this.spd + this.kx) * dt;
    this.z += (-Math.cos(this.theta) * this.spd + this.kz) * dt;
    const kd = Math.exp(-6 * dt);
    this.kx *= kd;
    this.kz *= kd;

    // Walls and off-road, from the new position.
    const pr = track.project(this.x, this.z, this.hint);
    this.hint = pr.i;
    const lim = track.wallLat - 0.9;
    if (Math.abs(pr.lat) > lim) {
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
    this.offroad = Math.abs(pf.lat) > track.halfW + track.curbW;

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

  get kmh() {
    return Math.round((Math.abs(this.spd) / this.S) * 4);
  }
}
