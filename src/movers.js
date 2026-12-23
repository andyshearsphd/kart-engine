// Things on the track that move by themselves: traffic, trains, animals, presses, wrecking balls
// and flying saucers. All of them come from def.movers, a list of:
//
//   { type: 'lane', model, n, speed, dir, lat: [..], range }    drives along the road. lat is -1 to 1.
//        range: [from, to] keeps it to one stretch
//   { type: 'path', model, path: [[f, lat, h], ...], speed, every, count, gap, loop }
//        follows points given as lap fraction, units right of center, and height. With `every` it
//        makes one run every so many seconds. count and gap make a train. through: [3] makes
//        car 3 of it harmless, so a kart can drive through it.
//        Give line: [[x, z, h], ...] in place of path to use map coordinates. solid: true makes
//        CPU karts stop and wait for it where it crosses the road
//   { type: 'beat', model, at, lat, period, on, phase, anim: 'stomp' | 'swing' | 'jet', reach }
//        stays put and is dangerous for part of each beat
//   { type: 'still', model, at, lat }                          just sits there, something to go around or over
//   { type: 'ufo', model, speed, carry: [min, max] }            hunts along the road and lifts karts
//
// Shared: r (radius), hl (half length), hit: 'bounce' | 'spin' | 'flat' | 'slow' | null,
//   laps: [2, 3], warn: true (rings a crossing bell), scale, tint
import { clamp, lerp, mod, wrapAngle, makeRng, TAU } from './math.js';

export class MoverSystem {
  /** models: { name: (THREE, options) => Group facing +Z }. */
  constructor(race, defs, models, THREE) {
    this.race = race;
    this.track = race.track;
    this.S = race.S;
    this.list = [];
    this.t = 0;
    this.rng = makeRng((race.track.def.seed ?? 5) + 900);
    this.bell = false;
    this.THREE = THREE;
    for (const d of defs) this._add(d, models);
  }

  _add(d, models) {
    const make = (k) => {
      const f = models?.[d.model];
      if (!f) return null;
      const g = this.track.tint(f(this.THREE, { k, n: d.count ?? d.n ?? 1, through: !!d.through?.includes(k), ...(d.options || {}) }));
      if (d.scale) g.scale.setScalar(d.scale);
      this.race.scene.add(g);
      return g;
    };
    const base = { d, x: 0, y: -99, z: 0, vx: 0, vz: 0, r: d.r ?? 1.6, hl: d.hl ?? 0, tall: d.tall ?? 3, yaw: 0, on: true, hit: d.hit === undefined ? 'bounce' : d.hit };
    if (d.type === 'lane') {
      const n = d.n ?? 4;
      for (let k = 0; k < n; k++) {
        const lats = d.lat ?? [0.5];
        this.list.push({ ...base, obj: make(k), kind: 'lane', k, s: mod((k + (d.offset ?? 0.5)) / n + (this.rng() - 0.5) * 0.4 / n, 1) * (d.range ? mod(d.range[1] - d.range[0], 1) : 1) * this.track.length, latF: lats[k % lats.length], dir: d.dir ?? 1, speed: (d.speed ?? 14) * (0.9 + this.rng() * 0.2) });
      }
    } else if (d.type === 'path') {
      const pts = d.line ? d.line.map(([x, z, h = 0]) => [x, h, z]) : d.path.map(([f, lat, h = 0]) => {
        const p = this.track.at(f, lat);
        const far = Math.abs(lat) > this.track.wallAt(p.i) + 3;
        return [p.x, (d.level !== undefined ? d.level : far && this.track.terrainY ? Math.max(this.track.terrainY(p.x, p.z), d.level ?? -1e9) : p.y) + h, p.z];
      });
      if (d.flat) { const y = Math.max(...pts.map((q) => q[1])); for (const q of pts) q[1] = y; }
      const cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]));
      const cross = d.solid ? this._crossings(pts) : [];
      const count = d.count ?? 1;
      const gap = d.gap ?? 8;
      const run = { len: cum[cum.length - 1], pts, cum, every: d.every ?? 0, loop: !!d.loop };
      for (let k = 0; k < count; k++) this.list.push({ ...base, hit: d.through?.includes(k) ? null : base.hit, obj: make(k), kind: 'path', run, k, back: k * gap, speed: d.speed ?? 14, t0: d.offset ?? 0, cross });
    } else if (d.type === 'still') {
      const p = this.track.at(d.at, (d.lat ?? 0) * this.track.hw[this.track.at(d.at).i]);
      const g = make(0);
      this.list.push({ ...base, obj: g, kind: 'still', x: p.x, y: p.y + (d.lift ?? 0), z: p.z, yaw: p.yaw + (d.turn ?? 0) });
    } else if (d.type === 'beat') {
      const p = this.track.at(d.at, (d.lat ?? 0) * this.track.hw[this.track.at(d.at).i]);
      const m = { ...base, obj: make(0), kind: 'beat', p, x: p.x, z: p.z, y: p.y, yaw: p.yaw };
      if ((d.anim ?? 'stomp') === 'stomp') {
        // A shadow that darkens as it is about to come down, so it never lands without warning.
        const T = this.THREE;
        const g = new T.PlaneGeometry(m.r * 2, (m.r + m.hl) * 2);
        g.rotateX(-Math.PI / 2);
        m.shade = new T.Mesh(g, new T.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.2, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
        this.track.pose(m.shade, p.i, (d.lat ?? 0) * this.track.hw[p.i], 0.14);
        this.race.scene.add(m.shade);
      }
      this.list.push(m);
    } else if (d.type === 'ufo') {
      this.list.push({ ...base, r: d.r ?? 4, hit: null, obj: make(0), kind: 'ufo', s: (d.from ?? 0.5) * this.track.length, latF: 0, speed: d.speed ?? 16, cool: 3, dir: 1 });
    }
  }

  // Where a line of points crosses the main road, as sample numbers.
  _crossings(pts) {
    const tr = this.track;
    const out = [];
    for (let i = 0; i < tr.N; i++) {
      for (let k = 0; k < pts.length - 1; k++) {
        const [ax, , az] = pts[k];
        const [bx, , bz] = pts[k + 1];
        const l2 = (bx - ax) ** 2 + (bz - az) ** 2 || 1;
        const u = clamp(((tr.px[i] - ax) * (bx - ax) + (tr.pz[i] - az) * (bz - az)) / l2, 0, 1);
        if (Math.hypot(tr.px[i] - ax - (bx - ax) * u, tr.pz[i] - az - (bz - az) * u) < 1.6) {
          const last = out[out.length - 1];
          if (last === undefined || i - last > 12) out.push(i);
        }
      }
    }
    return out;
  }

  /** Is something about to block the road in front of this kart? */
  blocked(kart, track, i, spd) {
    if (track !== this.track) return false;
    for (const m of this.list) {
      if (!m.cross?.length || !m.on) continue;
      for (const ci of m.cross) {
        const to = mod(ci - i, track.N) * track.ds;
        if (to < 10 || to > 16 + spd * 0.6) continue;
        const dx = track.px[ci] - m.x;
        const dz = track.pz[ci] - m.z;
        const d = Math.hypot(dx, dz);
        const near = track.hw[ci] + m.hl + 5;
        if (d < near || (dx * m.vx + dz * m.vz > 0 && d < near + Math.hypot(m.vx, m.vz) * 1.1)) return true;
      }
    }
    return false;
  }

  update(dt) {
    this.t += dt;
    const tr = this.track;
    const lap = tr.lapNow;
    const p = this.race.player;
    this.bell = false;
    for (const m of this.list) {
      const d = m.d;
      const awake = !d.laps || d.laps.includes(lap);
      if (!awake) {
        m.on = false;
        if (m.obj) m.obj.visible = false;
        continue;
      }
      m.on = true;
      const ox = m.x;
      const oz = m.z;
      if (m.kind === 'lane') this._lane(m, dt);
      else if (m.kind === 'path') this._path(m);
      else if (m.kind === 'beat') this._beat(m);
      else if (m.kind === 'ufo') this._ufo(m, dt);
      if (m.fresh) { m.vx = (m.x - ox) / dt; m.vz = (m.z - oz) / dt; }
      m.fresh = true;
      if (Math.hypot(m.vx, m.vz) > 160) { m.vx = 0; m.vz = 0; }
      if (m.obj) {
        if (m.obj.userData.tick) m.obj.userData.tick(dt);
        m.obj.visible = m.on;
        m.obj.position.set(m.x, m.y, m.z);
        m.obj.rotation.set(m.pitch || 0, m.yaw + Math.PI, m.roll || 0, 'YXZ');
      }
      if (d.warn && m.on && Math.hypot(m.x - p.x, m.z - p.z) < 130) this.bell = true;
      if (m.on && m.hit) this._touch(m);
    }
  }

  _lane(m, dt) {
    const tr = this.track;
    const go = m.speed * (m.halt > 0 ? 0.15 : 1);
    if (m.halt > 0) m.halt -= dt;
    m.s = mod(m.s + go * m.dir * dt, tr.length);
    let at = m.s;
    m.grow = 1;
    if (m.d.range) {
      // Squeeze the whole lap of motion into this stretch, shrinking in and out at the ends.
      const [a, b] = m.d.range;
      const len = mod(b - a, 1) * tr.length;
      m.s = mod(m.s, len);
      at = mod(a * tr.length + m.s, tr.length);
      m.grow = clamp(Math.min(m.s, len - m.s) / 12, 0.01, 1);
    }
    if (m.obj) m.obj.scale.setScalar((m.d.scale ?? 1) * m.grow);
    const fi = at / tr.ds;
    const i = Math.floor(fi) % tr.N;
    const fr = fi - Math.floor(fi);
    const j = (i + 1) % tr.N;
    const lat = m.latF * tr.hw[i];
    m.x = lerp(tr.px[i], tr.px[j], fr) + tr.nx[i] * lat;
    m.z = lerp(tr.pz[i], tr.pz[j], fr) + tr.nz[i] * lat;
    m.y = tr.heightAt(i, fr, lat);
    m.yaw = tr.yawAt(i) + (m.dir < 0 ? Math.PI : 0);
    m.pitch = Math.atan(tr.onRamp[i] ? 0 : tr.slope[i]) * m.dir;
    if (m.d.bob) m.y += Math.abs(Math.sin(this.t * 9 + m.s)) * m.d.bob;
  }

  _path(m) {
    const R = m.run;
    let at = (this.t + m.t0) * m.speed - m.back;
    if (R.every) {
      at = mod(this.t + m.t0, R.every) * m.speed - m.back;
      if (at < 0 || at > R.len) { m.on = false; m.fresh = false; m.y = -99; return; }
    } else if (R.loop) at = mod(at, R.len);
    else {
      // There and back again.
      const q = mod(at, R.len * 2);
      m.turn = q > R.len;
      at = m.turn ? R.len * 2 - q : q;
    }
    let i = 0;
    while (i < R.cum.length - 2 && R.cum[i + 1] < at) i++;
    const a = R.pts[i];
    const b = R.pts[i + 1];
    const t = clamp((at - R.cum[i]) / Math.max(1e-6, R.cum[i + 1] - R.cum[i]), 0, 1);
    m.x = lerp(a[0], b[0], t);
    m.y = lerp(a[1], b[1], t);
    m.z = lerp(a[2], b[2], t);
    const yaw = Math.atan2(-(b[0] - a[0]), -(b[2] - a[2])) + (m.turn ? Math.PI : 0);
    m.yaw = m.fresh ? m.yaw + wrapAngle(yaw - m.yaw) * 0.12 : yaw;
    if (m.d.bob) m.y += Math.abs(Math.sin(this.t * 8 + m.back)) * m.d.bob;
    if (m.d.wave) m.y += Math.sin(this.t * 1.6 + m.back) * m.d.wave;
  }

  _beat(m) {
    const d = m.d;
    const T = d.period ?? 3;
    const u = mod(this.t / T + (d.phase ?? 0), 1);
    const p = m.p;
    if (d.anim === 'swing') {
      const a = Math.sin(u * TAU);
      const reach = d.reach ?? 14;
      const i = p.i;
      m.x = p.x + this.track.nx[i] * a * reach;
      m.z = p.z + this.track.nz[i] * a * reach;
      m.y = p.y + (1 - Math.cos(a * 0.9)) * reach * 0.6;
      m.roll = 0;
      m.danger = true;
    } else if (d.anim === 'jet') {
      const on = d.on ?? 0.4;
      m.danger = u < on;
      if (m.obj) m.obj.scale.setScalar(m.danger ? (d.scale ?? 1) * (0.9 + Math.random() * 0.2) : 0.001);
    } else {
      // Stomp: hangs up high, trembles, drops, rests, lifts.
      const up = d.reach ?? 9;
      let h = up;
      if (u < 0.5) h = up + (u > 0.4 ? Math.sin(this.t * 60) * 0.15 : 0);
      else if (u < 0.56) h = up * (1 - ((u - 0.5) / 0.06) ** 2);
      else if (u < 0.74) h = 0;
      else h = up * ((u - 0.74) / 0.26);
      m.y = p.y + h;
      m.danger = h < 2.6;
      if (u >= 0.56 && !m.down) {
        m.down = true;
        const k = this.race.player;
        if (Math.hypot(k.x - m.x, k.z - m.z) < 70) this.race.events.push({ type: 'stomp', near: 1 - Math.hypot(k.x - m.x, k.z - m.z) / 70 });
      }
      if (u < 0.5) m.down = false;
      if (m.shade) m.shade.material.opacity = u < 0.5 ? 0.12 + 0.5 * (u / 0.5) ** 2 : u < 0.74 ? 0.62 : 0.12;
    }
  }

  _ufo(m, dt) {
    const tr = this.track;
    m.cool -= dt;
    m.s = mod(m.s + m.speed * dt, tr.length);
    const i = Math.floor(m.s / tr.ds) % tr.N;
    const lat = Math.sin(this.t * 0.7) * tr.hw[i] * 0.7;
    m.x = tr.px[i] + tr.nx[i] * lat;
    m.z = tr.pz[i] + tr.nz[i] * lat;
    m.y = tr.heightAt(i, 0, lat) + 11 + Math.sin(this.t * 2) * 0.6;
    m.yaw = this.t * 1.5;
    const beam = m.obj?.userData.beam;
    if (beam) beam.visible = m.cool <= 0 || m.hold > 0;
    if (m.hold > 0) m.hold -= dt;
    if (m.cool > 0) return;
    for (const k of this.race.karts) {
      if (k.carry || k.finished || k.invulnT > 0 || k.goldenT > 0 || k.falling > 0) continue;
      if (Math.hypot(k.x - m.x, k.z - m.z) > m.r) continue;
      const [a, b] = m.d.carry ?? [0.06, 0.12];
      const back = this.rng() < 0.25;
      const f = k.lastS + (back ? -0.04 : lerp(a, b, this.rng()));
      k.carryTo(tr, clamp(f, 0.01, 0.985), 0, 1.9, 13);
      m.cool = 5;
      m.hold = 0.8;
      if (k.isPlayer) this.race.events.push({ type: 'ufo', back });
      break;
    }
  }

  _touch(m) {
    if ((m.kind === 'beat' && !m.danger) || m.grow < 0.5) return;
    // A capsule along the way it faces.
    const fx = -Math.sin(m.yaw);
    const fz = -Math.cos(m.yaw);
    for (const k of this.race.karts) {
      if (k.carry || k.falling > 0) continue;
      const dx = k.x - m.x;
      const dz = k.z - m.z;
      const along = clamp(dx * fx + dz * fz, -m.hl, m.hl);
      const cx = dx - fx * along;
      const cz = dz - fz * along;
      const d = Math.hypot(cx, cz);
      if (d > m.r + 1.1 || k.y - m.y > m.tall || m.y - k.y > 3) continue;
      if ((k._bumpT || 0) > this.t) continue;
      k._bumpT = this.t + (m.hit === 'slow' ? 0.5 : 0.9);
      if (m.kind === 'lane') m.halt = 0.7;
      this.race.hitByMover(k, m, d > 0.01 ? cx / d : fz, d > 0.01 ? cz / d : -fx);
    }
  }
}
