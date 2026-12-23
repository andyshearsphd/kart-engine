// CPU drivers. A driver follows the road ahead, picks a line, slides through long corners for a
// boost, turns off down shortcuts, dodges what is in the way, and brakes for trains.
//
// Nobody gets a faster kart. `pace` (0 to 1) says how well this driver is driving right now, and
// the race moves it to keep the field interesting. A low pace means lazy throttle, few slides and
// missed pads. A high pace means clean corners and big boosts.
import { clamp, lerp, wrapAngle, makeRng } from './math.js';

export class CpuDriver {
  constructor({ skill = 0.6, lane = 0, seed = 1, shortcuts = 0.4 } = {}) {
    this.skill = skill; // how good this driver is on an ordinary day, 0 to 1
    this.pace = skill;
    this.lane = lane; // -1 to 1, where on the road it likes to be
    this.shortcuts = shortcuts;
    this.rng = makeRng(seed * 7919 + 13);
    this.phase = this.rng() * 6.28;
    this.t = 0;
    this.shift = 0;
    this.line = lane;
    this.plan = null; // the branch it means to take next
    this.asked = -1;
    this.slide = 0; // drift level it is holding out for
    this.wait = 0;
  }

  /**
   * world = { items, movers } (both optional). Returns an input object for the kart.
   */
  drive(kart, dt, main, karts, world = null) {
    this.t += dt;
    const track = kart.tr || main;
    const i = kart.hint >= 0 ? kart.hint : track.project(kart.x, kart.z, -1).i;
    const S = kart.S;
    const pace = clamp(this.pace, 0, 1);

    this._choose(main, track, i);
    const branch = this.plan;
    const spd = Math.abs(kart.spd);
    const look = 11 + spd * 0.4;
    const A = track.isBranch ? track.ahead(i, look) : track.ahead(i, look, branch);
    const road = A.tr;
    const j = A.i;

    const fx = -Math.sin(kart.psi);
    const fz = -Math.cos(kart.psi);
    const rx = -fz;
    const rz = fx;

    // What is in the way: karts, and anything that moves or trips you up.
    let push = 0;
    let stop = false;
    const seen = (x, z, y, r, reach) => {
      const dx = x - kart.x;
      const dz = z - kart.z;
      const ahead = dx * fx + dz * fz;
      if (ahead < 0.5 || ahead > reach || Math.abs(y - kart.y) > 3) return;
      const side = dx * rx + dz * rz;
      const room = r + 1.6;
      if (Math.abs(side) < room) push += (side >= 0 ? -1 : 1) * (1 - ahead / reach) * (1.3 - Math.abs(side) / room) * 1.6;
    };
    for (const o of karts) if (o !== kart && !(o.carry)) seen(o.x, o.z, o.y, 1.3, 11);
    if (world) {
      const care = 0.45 + pace * 0.55;
      if (world.items) {
        for (const h of world.items.hazards) if (!(h.back > 0)) seen(h.x, h.z, h.y, h.r, 34 * care);
        for (const h of world.items.holes) seen(h.x, h.z, h.y, 2, 28 * care);
      }
      if (world.movers) {
        for (const m of world.movers.list) {
          if (!m.on) continue;
          const eta = clamp(Math.hypot(m.x - kart.x, m.z - kart.z) / Math.max(12, spd), 0, 1.4);
          seen(m.x + m.vx * eta, m.z + m.vz * eta, m.y, m.r + m.hl * 0.6, 44 * care);
        }
        stop = world.movers.blocked(kart, track, i, spd);
      }
    }
    this.shift += (clamp(push, -1.4, 1.4) - this.shift) * Math.min(1, dt * 6);

    // Aim for a boost pad if one is coming up and not too far out of the way.
    let aim = this.lane;
    if (world?.items) {
      for (const p of world.items.pads) {
        if ((p.tr || main) !== track || p.lat === undefined) continue;
        const dx = p.x - kart.x;
        const dz = p.z - kart.z;
        const ahead = dx * fx + dz * fz;
        if (ahead > 4 && ahead < 62 && Math.abs(p.lat - kart.lat) < 3 + pace * 7) aim = p.lat / (road.hw[j] * 0.8);
      }
    }
    this.line += (aim - this.line) * Math.min(1, dt * 2.5);
    const wobble = Math.sin(this.t * 0.9 + this.phase) * 0.2 * (1 - pace);
    const width = road.hw[j];
    const lateral = clamp((this.line + Math.sin(this.t * 0.35 + this.phase) * 0.1 + wobble) * width * 0.8 + this.shift * 5.5, -width * 0.88, width * 0.88);

    const tx = road.px[j] + road.nx[j] * lateral;
    const tz = road.pz[j] + road.nz[j] * lateral;
    const err = wrapAngle(Math.atan2(-(tx - kart.x), -(tz - kart.z)) - kart.psi);
    let steer = clamp(-err * 2.4, -1, 1);

    const corner = track.turnAhead(i, 38);
    let drift = false;
    // Slides: only in a real corner with room, and only as good as the driver.
    if (kart.drifting) {
      const yaw = track.yawAt(i);
      const e = 0.35 * wrapAngle(kart.theta - yaw) + 0.65 * wrapAngle(kart.psi - yaw) + kart.driftDir * 0.12;
      const want = kart.driftDir * track.hw[i] * 0.2;
      steer = clamp(-0.1 * (kart.lat - want) + e * 2.2 + kart.driftDir * 0.1, -1, 1);
      const here = Math.abs(this._bend(track, i, 26));
      const wide = Math.abs(kart.lat) > track.hw[i] * 0.9;
      drift = !(kart.driftTier >= this.slide || wide || (here < 0.12 && kart.driftT > 0.4)) && Math.abs(push) < 1;
    } else if (!kart.air && !kart.offroad && !track.isBranch && !branch && spd > kart.cls.max * S * 0.72 && Math.abs(push) < 0.4) {
      const bend = this._bend(track, i + Math.round(6 / track.ds), 62);
      if (Math.abs(bend) > 0.55 && Math.abs(bend) < 1.9 && track.hw[i] > 7.5 && Math.abs(kart.lat) < track.hw[i] * 0.7) {
        if (this.wait <= 0) {
          this.wait = 1.6;
          this.slide = this.rng() < pace * 1.15 ? (this.rng() < pace * 0.7 ? 2 : 1) : 0;
        }
        if (this.slide > 0) { drift = true; steer = Math.sign(bend) * 0.6; }
      }
    }
    this.wait -= dt;
    // Show off on a jump. Good drivers do it more.
    if (kart.air && kart.airT < 0.05) this.show = this.rng() < 0.2 + pace * 0.6;
    if (kart.air) drift = !!this.show;

    const lazy = lerp(0.885, 1, pace);
    const target = kart.cls.max * S * kart.speedMul * lazy * (1 - lerp(0.34, 0.2, pace) * clamp(corner / 1.1, 0, 1)) * (1 + Math.max(0, kart.hillBoost));
    // Careful near an edge with nothing beyond it.
    const edge = !track.isBranch && (track.open[i] || track.open[j % track.N]);
    if (edge && !kart.air) drift = false;
    if (edge && Math.abs(kart.lat) > track.hw[i] * 0.72) steer = clamp(steer - Math.sign(kart.lat) * 0.35, -1, 1);
    let gas = kart.spd < target || kart.boostT > 0;
    let brake = kart.spd > target * 1.2 && kart.spd > 12 * S && !kart.boostT;
    // Pointing the wrong way after a bad landing: slow down and turn, and if that fails get help.
    const off = Math.abs(wrapAngle(kart.psi - track.yawAt(i)));
    if (off > 1.4 && !kart.air && !kart.spinT) {
      drift = false;
      if (kart.spd > 5 * S) { gas = false; brake = true; }
      this.lost = (this.lost || 0) + dt;
      if (this.lost > 1.5) { kart.stuckT = 99; this.lost = 0; }
    } else this.lost = 0;
    if (stop) { gas = false; brake = kart.spd > 1.5 * S; drift = false; }
    return { steer, gas, brake, drift };
  }

  // Signed turn of the road over the next `dist` units. Positive bends right.
  _bend(track, i, dist) {
    const a = track.isBranch ? Math.min(i, track.N - 1) : ((i % track.N) + track.N) % track.N;
    const q = track.ahead(a, dist);
    return wrapAngle(track.yawAt(a) - q.tr.yawAt(q.i));
  }

  // Decide about each fork once, a little before it.
  _choose(main, track, i) {
    if (track.isBranch) { this.plan = null; return; }
    if (this.plan) {
      const past = (i - this.plan.i0 + main.N) % main.N;
      if (past * main.ds > this.plan.head * this.plan.ds + 45 && past < main.N / 2) this.plan = null;
      return;
    }
    let near = -1;
    for (const b of main.branches) {
      const to = ((b.i0 - i + main.N) % main.N) * main.ds;
      if (to < 75) {
        near = b.index;
        if (this.asked !== b.index && b.live) {
          const want = (b.def.cpu ?? 0.4) * (0.5 + this.shortcuts);
          if (this.rng() < want) this.plan = b;
        }
      }
    }
    this.asked = near;
  }
}
