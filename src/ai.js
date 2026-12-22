// CPU driver: follows the track centerline with a lane offset, slows for corners,
// and nudges around slower karts.
import { clamp, wrapAngle, makeRng } from './math.js';

export class CpuDriver {
  constructor({ skill = 0.93, lane = 0, seed = 1 } = {}) {
    this.skill = skill; // fraction of the kart's top speed it aims for
    this.lane = lane; // -1..1 preferred lane across the road
    this.phase = makeRng(seed)() * 6.28;
    this.t = 0;
    this.avoid = 0;
  }

  /** Returns an input object for the kart. */
  drive(kart, dt, track, karts, items = null) {
    this.t += dt;
    const N = track.N;
    const i = kart.hint >= 0 ? kart.hint : track.project(kart.x, kart.z, -1).i;
    const look = 12 + Math.abs(kart.spd) * 0.42;
    const j = (i + Math.round(look / track.ds)) % N;

    // Avoid a slower kart directly ahead by shifting lane.
    let want = 0;
    const fx = -Math.sin(kart.psi);
    const fz = -Math.cos(kart.psi);
    const rx = Math.cos(kart.psi);
    const rz = -Math.sin(kart.psi);
    for (const o of karts) {
      if (o === kart) continue;
      const dx = o.x - kart.x;
      const dz = o.z - kart.z;
      const ahead = dx * fx + dz * fz;
      if (ahead > 1 && ahead < 11) {
        const side = dx * rx + dz * rz;
        if (Math.abs(side) < 2.8) want = side >= 0 ? -1 : 1;
      }
    }
    // Drift toward a boost pad if one is coming up and not too far out of the way.
    let aim = this.lane;
    if (items) {
      for (const p of items.pads) {
        const dx = p.x - kart.x;
        const dz = p.z - kart.z;
        const ahead = dx * fx + dz * fz;
        if (ahead > 4 && ahead < 60 && p.lat !== undefined && Math.abs(p.lat - kart.lat) < 7) aim = p.lat / (track.hw[j] * 0.8);
      }
    }
    this.line = (this.line ?? this.lane) + (aim - (this.line ?? this.lane)) * Math.min(1, dt * 2.5);
    // A little showing off on the jumps.
    if (kart.air && kart.airT < 0.05) this.show = Math.sin(this.t * 7.3 + this.phase) > 0.2;
    this.avoid += (want - this.avoid) * Math.min(1, dt * 3);

    const lateral = clamp(this.line + Math.sin(this.t * 0.35 + this.phase) * 0.12 + this.avoid * 0.45, -0.85, 0.85) * track.hw[j] * 0.8;
    const tx = track.px[j] + track.nx[j] * lateral;
    const tz = track.pz[j] + track.nz[j] * lateral;
    const desired = Math.atan2(-(tx - kart.x), -(tz - kart.z));
    const err = wrapAngle(desired - kart.psi);
    const steer = clamp(-err * 2.4, -1, 1);

    const corner = track.turnAhead(i, 38);
    const target = kart.cls.max * kart.S * kart.speedMul * this.skill * (1 - 0.28 * clamp(corner / 1.1, 0, 1));
    const gas = kart.spd < target;
    const brake = kart.spd > target * 1.18 && kart.spd > 12 * kart.S;
    return { steer, gas, brake, drift: kart.air && !!this.show };
  }
}
