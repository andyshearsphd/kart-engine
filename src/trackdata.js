// The shape of a track: where the road goes, how high, how wide, how steep, how banked and
// what it is made of. No drawing here, so it also runs in Node for tests and imports.
//
// A track definition:
// {
//   name, points: [[x, z], ...]          closed loop in driving order, about 1 unit per meter
//   halfWidth, laps, shoulder
//   heights:  [[f, y], ...]              hill profile. f is the fraction of the lap, 0 to 1
//   widths:   [[f, halfWidth], ...]      road half width along the lap
//   surfaces: [[f, name], ...]           each entry lasts until the next one
//   ramps:    [{ at, len, h }]           rises to h over len units, then drops off at `at`
//   banks:    [{ at, deg, len }]         banked corner, the outside edge is raised
//   autoBank: deg                        bank every corner, sharper corners more
//   open:     [{ from, to }]             no walls: drive off the edge and you are rescued
//   bridges:  [{ from, to }]             road stands on pillars and the ground ignores it
//   push:     [{ from, to, along, side }] moving floor or wind, in units per second
//   branches: [{ from, to, points, ... }] shortcuts and forks, see the Branch class below
//   byLap:    { 2: { surfaces, ... } }   surfaces that replace the usual ones from that lap on
//   items: { boxes, pads, coins, hazards }  positions, see items.js. Left out = placed for you
// }
import { clamp, lerp, mod, smoothstep } from './math.js';
import { SURFACES } from './surfaces.js';

const STEP_LEN = 1.6; // distance between samples, in units

/** Closed centripetal Catmull-Rom curve through the points, returned as a dense polyline. */
export function smoothLoop(pts, per = 24) {
  const n = pts.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const p0 = pts[mod(i - 1, n)];
    const p1 = pts[i];
    const p2 = pts[mod(i + 1, n)];
    const p3 = pts[mod(i + 2, n)];
    const k = (a, b) => Math.max(1e-4, Math.pow(Math.hypot(b[0] - a[0], b[1] - a[1]), 0.5));
    const t0 = 0;
    const t1 = t0 + k(p0, p1);
    const t2 = t1 + k(p1, p2);
    const t3 = t2 + k(p2, p3);
    for (let s = 0; s < per; s++) {
      const t = t1 + ((t2 - t1) * s) / per;
      const c = [0, 0];
      for (let d = 0; d < 2; d++) {
        const a1 = ((t1 - t) / (t1 - t0)) * p0[d] + ((t - t0) / (t1 - t0)) * p1[d];
        const a2 = ((t2 - t) / (t2 - t1)) * p1[d] + ((t - t1) / (t2 - t1)) * p2[d];
        const a3 = ((t3 - t) / (t3 - t2)) * p2[d] + ((t - t2) / (t3 - t2)) * p3[d];
        const b1 = ((t2 - t) / (t2 - t0)) * a1 + ((t - t0) / (t2 - t0)) * a2;
        const b2 = ((t3 - t) / (t3 - t1)) * a2 + ((t - t1) / (t3 - t1)) * a3;
        c[d] = ((t2 - t) / (t2 - t1)) * b1 + ((t - t1) / (t2 - t1)) * b2;
      }
      out.push(c);
    }
  }
  return out;
}

/**
 * Points for a loop of straight streets with rounded corners. corners: [[x, z, r], ...], where r is
 * the corner radius (or the default). Feed the result to a track's points.
 */
export function streets(corners, radius = 34) {
  const n = corners.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = corners[mod(i - 1, n)];
    const c = corners[i];
    const q = corners[(i + 1) % n];
    const a = [p[0] - c[0], p[1] - c[1]];
    const b = [q[0] - c[0], q[1] - c[1]];
    const la = Math.hypot(...a);
    const lb = Math.hypot(...b);
    const turn = (a[0] * b[0] + a[1] * b[1]) / (la * lb);
    if (turn < -0.995) { out.push([c[0], c[1]]); continue; } // not a corner, just a point on a straight
    const half = Math.acos(clamp((a[0] * b[0] + a[1] * b[1]) / (la * lb), -1, 1)) / 2;
    const d = Math.min((c[2] ?? radius) / Math.tan(half), la * 0.48, lb * 0.48);
    const s = [c[0] + (a[0] / la) * d, c[1] + (a[1] / la) * d];
    const e = [c[0] + (b[0] / lb) * d, c[1] + (b[1] / lb) * d];
    // A quadratic curve through the corner, close enough to an arc.
    const at = (t) => [0, 1].map((k) => (1 - t) ** 2 * s[k] + 2 * t * (1 - t) * lerp((s[k] + e[k]) / 2, c[k], 0.93) + t * t * e[k]);
    out.push(s, at(0.3), at(0.7), e);
    // Keep long straights straight.
    const next = corners[(i + 1) % n];
    const far = lb - d;
    if (far > 120) for (const u of [0.3, 0.62]) out.push([lerp(e[0], next[0], u * 0.8), lerp(e[1], next[1], u * 0.8)]);
  }
  return out;
}

/** Resample a closed polyline to n evenly spaced points. Returns { pts, length }. */
export function resampleLoop(poly, n) {
  const m = poly.length;
  const cum = [0];
  for (let i = 0; i < m; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % m];
    cum.push(cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const length = cum[m];
  const pts = [];
  let j = 0;
  for (let i = 0; i < n; i++) {
    const d = (length * i) / n;
    while (j < m - 1 && cum[j + 1] < d) j++;
    const t = (d - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]);
    const a = poly[j];
    const b = poly[(j + 1) % m];
    pts.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t)]);
  }
  return { pts, length };
}

// Periodic monotone cubic through [f, value] keys: smooth, and it never overshoots a key.
function profile(keys, N, fallback) {
  const out = new Float32Array(N);
  if (!keys || !keys.length) return out.fill(fallback);
  const k = keys.map(([f, v]) => [mod(f, 1), v]).sort((a, b) => a[0] - b[0]);
  if (k.length === 1) return out.fill(k[0][1]);
  const n = k.length;
  const h = [];
  const d = [];
  for (let i = 0; i < n; i++) {
    const a = k[i];
    const b = k[(i + 1) % n];
    h.push(Math.max(1e-6, i === n - 1 ? b[0] + 1 - a[0] : b[0] - a[0]));
    d.push((b[1] - a[1]) / h[i]);
  }
  const m = [];
  for (let i = 0; i < n; i++) {
    const p = d[mod(i - 1, n)];
    const q = d[i];
    if (p * q <= 0) m.push(0);
    else {
      const w1 = 2 * h[i] + h[mod(i - 1, n)];
      const w2 = h[i] + 2 * h[mod(i - 1, n)];
      m.push((w1 + w2) / (w1 / p + w2 / q));
    }
  }
  for (let s = 0; s < N; s++) {
    let f = s / N;
    let i = n - 1;
    for (let q = 0; q < n; q++) if (k[q][0] <= f) i = q;
    if (f < k[0][0]) { i = n - 1; f += 1; }
    const t = clamp((f - k[i][0]) / h[i], 0, 1);
    const t2 = t * t;
    const t3 = t2 * t;
    const y0 = k[i][1];
    const y1 = k[(i + 1) % n][1];
    out[s] = (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h[i] * m[i] + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * h[i] * m[(i + 1) % n];
  }
  return out;
}

export class TrackData {
  constructor(def) {
    this.def = def;
    this.name = def.name || 'Track';
    this.halfW = def.halfWidth ?? 8; // the usual half width. hw[] has the width at each sample
    this.curbW = 1.4;
    this.shoulder = def.shoulder ?? 4.5; // grass between curb and wall
    this.wallLat = this.halfW + this.curbW + this.shoulder;
    this.laps = def.laps ?? 3;
    this.itemDef = def.items || {};
    this._sampleTrack(def);
  }

  _sampleTrack(def) {
    const dense = smoothLoop(def.points);
    const probe = resampleLoop(dense, 16).length;
    const N = def.samples ?? Math.max(120, Math.round(probe / STEP_LEN));
    const { pts } = resampleLoop(dense, N);
    this.N = N;
    this.px = Float32Array.from(pts, (p) => p[0]);
    this.pz = Float32Array.from(pts, (p) => p[1]);
    let len = 0;
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      len += Math.hypot(this.px[j] - this.px[i], this.pz[j] - this.pz[i]);
    }
    this.length = len;
    this.ds = len / N;
    this.tx = new Float32Array(N);
    this.tz = new Float32Array(N);
    this.nx = new Float32Array(N); // right-hand normal
    this.nz = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = mod(i - 1, N);
      const b = (i + 1) % N;
      let dx = this.px[b] - this.px[a];
      let dz = this.pz[b] - this.pz[a];
      const l = Math.hypot(dx, dz) || 1;
      dx /= l;
      dz /= l;
      this.tx[i] = dx;
      this.tz[i] = dz;
      this.nx[i] = -dz;
      this.nz[i] = dx;
    }
    // Signed curvature, positive when the road turns right. Smoothed over a few samples.
    const raw = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      raw[i] = (this.tx[i] * this.tz[j] - this.tz[i] * this.tx[j]) / this.ds;
    }
    this.curv = this._blur(raw, 6);

    // Width.
    this.hw = def.widths ? this._blur(profile(def.widths, N, this.halfW), 4) : new Float32Array(N).fill(this.halfW);

    // Surface.
    this.surf = this._surfaceList(def.surfaces);

    // Height: the hills first (base), then ramps on top (py).
    this.base = profile(def.heights, N, 0);
    this.py = Float32Array.from(this.base);
    this.onRamp = new Uint8Array(N);
    this.ramps = (def.ramps || []).map((r) => {
      const end = Math.round(mod(r.at, 1) * N) % N;
      const n = Math.max(3, Math.round((r.len ?? 14) / this.ds));
      const h = r.h ?? 3;
      for (let k = 0; k <= n; k++) {
        const i = mod(end - n + k, N);
        // Ease in at the foot so the kart does not hit a hard edge, straight to the lip.
        const t = k / n;
        this.py[i] += h * (t < 0.3 ? (t * t) / 0.51 : (t - 0.15) / 0.85);
        this.onRamp[i] = 1;
      }
      return { end, start: mod(end - n, N), n, h, glide: r.glide ?? 1 };
    });
    this.slope = new Float32Array(N); // rise per unit from sample i to i + 1
    for (let i = 0; i < N; i++) this.slope[i] = (this.py[(i + 1) % N] - this.py[i]) / this.ds;

    // Bank, stored as rise per unit to the right.
    const bank = new Float32Array(N);
    if (def.autoBank) {
      const top = Math.tan((def.autoBank * Math.PI) / 180);
      for (let i = 0; i < N; i++) bank[i] = -Math.sign(this.curv[i]) * top * clamp(Math.abs(this.curv[i]) * 45, 0, 1);
    }
    for (const b of def.banks || []) {
      const c = Math.round(mod(b.at, 1) * N);
      const half = Math.max(2, Math.round((b.len ?? 60) / 2 / this.ds));
      const sign = b.side ? b.side : -Math.sign(this.curv[c % N] || 1);
      const t = Math.tan(((b.deg ?? 12) * Math.PI) / 180) * sign;
      for (let k = -half; k <= half; k++) {
        const w = smoothstep((1 - Math.abs(k) / half) * 2);
        const i = mod(c + k, N);
        bank[i] = lerp(bank[i], t, w);
      }
    }
    this.bank = def.autoBank || def.banks ? this._blur(bank, 8) : bank;

    // Moving floors, currents and wind.
    this.pushA = new Float32Array(N);
    this.pushS = new Float32Array(N);
    for (const z of def.push || []) {
      const a = Math.round(mod(z.from, 1) * N);
      const n = Math.round(mod(z.to - z.from, 1) * N);
      for (let k = 0; k <= n; k++) {
        const ease = clamp(Math.min(k, n - k) / 6, 0, 1);
        this.pushA[(a + k) % N] += (z.along || 0) * ease;
        this.pushS[(a + k) % N] += (z.side || 0) * ease;
      }
    }

    // Open edges and bridges.
    this.open = this._mark(def.open);
    this.bridge = this._mark(def.bridges);
    this.hidden = this._mark(def.hide); // driven on as usual, drawn by the game

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < N; i++) {
      minX = Math.min(minX, this.px[i]);
      maxX = Math.max(maxX, this.px[i]);
      minZ = Math.min(minZ, this.pz[i]);
      maxZ = Math.max(maxZ, this.pz[i]);
      minY = Math.min(minY, this.base[i]);
      maxY = Math.max(maxY, this.py[i]);
    }
    this.bounds = { minX, maxX, minZ, maxZ, minY, maxY };
    this.lapNow = 1;
    this._surfFirst = this.surf;
    this.gapL = new Uint8Array(N); // no wall here because a branch joins
    this.gapR = new Uint8Array(N);
    this.branches = (def.branches || []).map((b, k) => new Branch(this, b, k));
    for (const b of this.branches) b._cutWalls();
    for (const b of this.branches) {
      minX = Math.min(minX, ...b.px); maxX = Math.max(maxX, ...b.px);
      minZ = Math.min(minZ, ...b.pz); maxZ = Math.max(maxZ, ...b.pz);
    }
    this.bounds = { minX, maxX, minZ, maxZ, minY, maxY };
  }

  /** The race calls this as the player starts a lap, for tracks that change as they go. */
  setLap(n) {
    this.lapNow = n;
    const by = this.def.byLap;
    if (by) {
      let list = null;
      for (let l = 2; l <= n; l++) if (by[l]?.surfaces) list = by[l].surfaces;
      this.surf = list ? this._surfaceList(list) : this._surfFirst;
    }
    for (const b of this.branches) b.live = !b.def.laps || b.def.laps.includes(n);
  }

  /**
   * Which piece of road is this thing on? o has x, z, tr (the road it was on) and hint. Updates
   * tr and hint, and returns the projection on that road.
   */
  locate(o, margin = 0.9) {
    let tr = o.tr || this;
    let p = tr.project(o.x, o.z, o.hint);
    if (this.branches.length) {
      if (tr === this) {
        const lat = Math.abs(p.lat);
        if (lat > this.hw[p.i] * 0.98) {
          const over = lat > this.wallAt(p.i) - margin;
          for (const b of this.branches) {
            if (!b.live) continue;
            const end = b.nearEnd(p.i);
            if (end < 0) continue;
            const q = b.project(o.x, o.z, end ? b.N - 1 - b.tail : b.head);
            if (q.i < 1 || q.i > b.N - 2) continue;
            const ql = Math.abs(q.lat);
            if (ql < b.hw[q.i] + b.curbW || (over && ql < b.wallAt(q.i) - margin)) { tr = b; p = q; break; }
          }
        }
      } else if (p.i < tr.head + 12 || p.i > tr.N - tr.tail - 12) {
        const q = this.project(o.x, o.z, tr.mainIndex(p.i));
        const ql = Math.abs(q.lat);
        if (ql < this.hw[q.i] * 0.98 || (Math.abs(p.lat) > tr.wallAt(p.i) - margin && ql < this.wallAt(q.i) - margin)) { tr = this; p = q; }
      }
    }
    o.tr = tr;
    o.hint = p.i;
    return p;
  }

  /** Lap fraction of a projection on this road. Branches report where they are on the main lap. */
  lapS(p) {
    return p.s;
  }

  /** Follow the road ahead: dist units past sample i, turning off down `branch` if given. */
  ahead(i, dist, branch = null) {
    const n = Math.round(dist / this.ds);
    if (branch) {
      const past = mod(i - branch.i0, this.N) * this.ds;
      if (past < branch.head * branch.ds + 50) return branch.ahead(Math.round(past / branch.ds), dist);
      const to = mod(branch.i0 - i, this.N);
      if (to <= n) return branch.ahead(0, (n - to) * this.ds);
    }
    return { tr: this, i: (i + n) % this.N };
  }

  _surfaceList(defs) {
    const N = this.N;
    const surf = new Array(N).fill('asphalt');
    if (defs && defs.length) {
      const list = defs.map(([f, s]) => [mod(f, 1), SURFACES[s] ? s : 'asphalt']).sort((a, b) => a[0] - b[0]);
      for (let i = 0; i < N; i++) {
        let s = list[list.length - 1][1];
        for (const [f, name] of list) if (f * N <= i) s = name;
        surf[i] = s;
      }
    }
    return surf;
  }

  _blur(a, r) {
    const N = a.length;
    const out = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += a[mod(i + k, N)];
      out[i] = s / (2 * r + 1);
    }
    return out;
  }

  _mark(ranges) {
    const out = new Uint8Array(this.N);
    for (const r of ranges || []) {
      const a = Math.round(mod(r.from, 1) * this.N);
      const n = Math.round(mod(r.to - r.from, 1) * this.N);
      for (let k = 0; k <= n; k++) out[(a + k) % this.N] = 1;
    }
    return out;
  }

  // Nearest point on the centerline. hint = previous index (fast local search).
  // Returns { i, lat, s, fr }: sample, signed offset to the right, lap fraction, and how
  // far past the sample (-0.5 to 0.5 of a step).
  project(x, z, hint = -1) {
    const N = this.N;
    let best = -1;
    let bd = Infinity;
    if (hint >= 0) {
      for (let k = -30; k <= 30; k++) {
        const i = (hint + k + N) % N;
        const dx = x - this.px[i];
        const dz = z - this.pz[i];
        const d = dx * dx + dz * dz;
        if (d < bd) { bd = d; best = i; }
      }
      if (bd > 60 * 60) { hint = -1; best = -1; bd = Infinity; }
    }
    if (hint < 0) {
      for (let i = 0; i < N; i++) {
        const dx = x - this.px[i];
        const dz = z - this.pz[i];
        const d = dx * dx + dz * dz;
        if (d < bd) { bd = d; best = i; }
      }
    }
    const i = best;
    const dx = x - this.px[i];
    const dz = z - this.pz[i];
    const lat = dx * this.nx[i] + dz * this.nz[i];
    const along = dx * this.tx[i] + dz * this.tz[i];
    const fr = clamp(along / this.ds, -0.5, 0.5);
    return { i, lat, s: mod((i + fr) / N, 1), fr };
  }

  wallAt(i) {
    return this.hw[i] + this.curbW + this.shoulder;
  }

  /** Road height at sample i, fr steps further on, lat units to the right. */
  heightAt(i, fr = 0, lat = 0) {
    const N = this.N;
    let a = i;
    let t = fr;
    if (t < 0) { a = mod(i - 1, N); t += 1; }
    const b = (a + 1) % N;
    const w = this.wallAt(i);
    return lerp(this.py[a], this.py[b], t) + clamp(lat, -w, w) * lerp(this.bank[a], this.bank[b], t);
  }

  /** Road height under a world position. */
  groundY(x, z, hint = -1) {
    const p = this.project(x, z, hint);
    return this.heightAt(p.i, p.fr, p.lat);
  }

  /** Forward slope of the piece of road at sample i, fr steps further on. */
  slopeAt(i, fr = 0) {
    return this.slope[fr < 0 ? mod(i - 1, this.N) : i];
  }

  surfaceAt(i, lat) {
    return Math.abs(lat) <= this.hw[i] + this.curbW ? this.surf[i] : this.def.verge || 'grass';
  }

  yawAt(i) {
    i = mod(i, this.N);
    return Math.atan2(-this.tx[i], -this.tz[i]);
  }

  /** Position on the road at lap fraction f, lat units right of center. */
  at(f, lat = 0) {
    const i = Math.round(mod(f, 1) * this.N) % this.N;
    return { i, x: this.px[i] + this.nx[i] * lat, y: this.heightAt(i, 0, lat), z: this.pz[i] + this.nz[i] * lat, yaw: this.yawAt(i) };
  }

  // Start grid slot k (0 is pole position). Row spacing and stagger like the original.
  gridSlot(k) {
    const row = Math.floor(k / 2);
    const side = k % 2 === 0 ? -1 : 1;
    const back = 7 + row * 6.5 + (side > 0 ? 3 : 0);
    const i = mod(Math.round(-back / this.ds), this.N);
    const lat = side * (this.hw[i] * 0.38);
    return { i, x: this.px[i] + this.nx[i] * lat, z: this.pz[i] + this.nz[i] * lat, yaw: this.yawAt(i) };
  }

  // Angle (radians) the path turns between sample i and `ahead` units further on.
  turnAhead(i, ahead) {
    const k = Math.max(1, Math.round(ahead / this.ds));
    const j = (i + k) % this.N;
    const dot = clamp(this.tx[i] * this.tx[j] + this.tz[i] * this.tz[j], -1, 1);
    return Math.acos(dot);
  }

  /** True within `before` units ahead of a ramp lip or `after` units past it. */
  nearRamp(i, before = 34, after = 75) {
    for (const r of this.ramps) {
      const past = mod(i - r.end, this.N) * this.ds;
      if (past < after || this.length - past < before) return true;
    }
    return false;
  }

  /** Item, pad, coin and hazard spots for a track that did not say where to put them. */
  autoItems() {
    const per = (d) => Math.max(1, Math.round(this.length / d));
    const spots = (n, phase, wantStraight) => {
      const out = [];
      for (let k = 0; k < n; k++) {
        let best = null;
        let score = Infinity;
        for (let o = -6; o <= 6; o++) {
          const f = mod((k + phase) / n + (o * 6) / this.length, 1);
          const i = Math.round(f * this.N) % this.N;
          const fromStart = Math.min(f, 1 - f) * this.length;
          if (this.nearRamp(i) || fromStart < 45) continue;
          const c = Math.abs(o) * 0.004 + (wantStraight ? this.turnAhead(mod(i - 6, this.N), 40) : 0);
          if (c < score) { score = c; best = f; }
        }
        if (best !== null) out.push(Number(best.toFixed(4)));
      }
      return out;
    };
    return {
      boxes: spots(clamp(per(320), 2, 8), 0.5, false),
      pads: spots(clamp(per(340), 2, 7), 0.95, true).map((f, n) => ({ f, lat: n % 2 ? -0.32 : 0.32 })),
      coins: spots(clamp(per(340), 2, 7), 0.72, false),
      hazards: spots(clamp(per(420), 1, 5), 0.25, true).map((f, n) => ({ f, type: n % 2 ? 'cones' : 'oil' })),
    };
  }

  /** Minimap points for each branch. */
  branchPoints(step = 8) {
    return this.branches.map((b) => {
      const out = [];
      for (let i = 0; i < b.N; i += step) out.push([b.px[i], b.pz[i]]);
      out.push([b.px[b.N - 1], b.pz[b.N - 1]]);
      return out;
    });
  }

  // Points for a minimap, every `step` samples.
  mapPoints(step = 8) {
    const out = [];
    for (let i = 0; i < this.N; i += step) out.push([this.px[i], this.pz[i]]);
    return out;
  }
}

/**
 * A second road that leaves the main one and comes back: a shortcut, a fork, an alley.
 * { from, to          lap fractions where it leaves and rejoins
 *   points: [[x, z]]  where it goes in between
 *   halfWidth, heights: [[u, y]], surfaces: [[u, name]], ramps, open, bridge    u runs 0 to 1
 *   cpu: 0.4          how often CPU karts take it
 *   laps: [2, 3] }    only open on these laps
 * It answers the same questions as a track, so karts and items do not care which one they are on.
 */
export class Branch {
  constructor(main, def, index) {
    this.main = main;
    this.def = def;
    this.index = index;
    this.isBranch = true;
    this.live = !def.laps || def.laps.includes(1);
    this.halfW = def.halfWidth ?? 6.5;
    this.curbW = main.curbW;
    this.shoulder = def.shoulder ?? 2.6;
    const span = mod(def.to - def.from, 1);
    this.span = span;
    this.i0 = Math.round(mod(def.from, 1) * main.N) % main.N;
    this.i1 = Math.round(mod(def.to, 1) * main.N) % main.N;
    // Leave from the side of the road the branch goes toward.
    const lead = 13 / main.length;
    const sideOf = (f, q) => {
      const p = main.at(f, 0);
      return Math.sign((q[0] - p.x) * main.nx[p.i] + (q[1] - p.z) * main.nz[p.i]) || 1;
    };
    const pts = def.points;
    const l0 = sideOf(def.from, pts[0]) * main.hw[this.i0] * 0.45;
    const l1 = sideOf(def.to, pts[pts.length - 1]) * main.hw[this.i1] * 0.45;
    const m = (f, l) => { const p = main.at(f, l); return [p.x, p.z]; };
    const all = [m(def.from - lead, l0 * 0.6), m(def.from, l0), m(def.from + lead, l0 * 1.25), ...pts, m(def.to - lead, l1 * 1.25), m(def.to, l1), m(def.to + lead, l1 * 0.6)];
    // An open curve: smooth it as a loop, then keep the part between the two joins.
    const per = 20;
    const loop = smoothLoop(all, per);
    const dense = loop.slice(per, (all.length - 2) * per + 1);
    let len = 0;
    const cum = [0];
    for (let i = 1; i < dense.length; i++) { len += Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]); cum.push(len); }
    const N = Math.max(12, Math.round(len / STEP_LEN));
    this.N = N;
    this.length = len;
    this.ds = len / (N - 1);
    const F = () => new Float32Array(N);
    this.px = F(); this.pz = F(); this.tx = F(); this.tz = F(); this.nx = F(); this.nz = F();
    let j = 0;
    for (let i = 0; i < N; i++) {
      const d = (len * i) / (N - 1);
      while (j < dense.length - 2 && cum[j + 1] < d) j++;
      const t = (d - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]);
      this.px[i] = lerp(dense[j][0], dense[j + 1][0], t);
      this.pz[i] = lerp(dense[j][1], dense[j + 1][1], t);
    }
    for (let i = 0; i < N; i++) {
      const a = Math.max(0, i - 1);
      const b = Math.min(N - 1, i + 1);
      const dx = this.px[b] - this.px[a];
      const dz = this.pz[b] - this.pz[a];
      const l = Math.hypot(dx, dz) || 1;
      this.tx[i] = dx / l;
      this.tz[i] = dz / l;
      this.nx[i] = -dz / l;
      this.nz[i] = dx / l;
    }
    this.hw = F().fill(this.halfW);
    this.bank = F();
    this.pushA = F();
    this.pushS = F();
    this.curv = F();
    for (let i = 0; i < N - 1; i++) this.curv[i] = (this.tx[i] * this.tz[i + 1] - this.tz[i] * this.tx[i + 1]) / this.ds;
    this.surf = new Array(N).fill('asphalt');
    for (const [u, name] of def.surfaces || []) for (let i = Math.floor(u * N); i < N; i++) this.surf[i] = SURFACES[name] ? name : 'asphalt';

    // Height: ride on the main road where the two overlap, then our own profile in between.
    this.base = F();
    this.head = 0;
    this.tail = 0;
    let h = this.i0;
    const on = (i, hint) => {
      const p = main.project(this.px[i], this.pz[i], hint);
      return { p, inside: Math.abs(p.lat) < main.wallAt(p.i) };
    };
    for (let i = 0; i < N; i++) {
      const { p, inside } = on(i, h);
      if (!inside) break;
      h = p.i;
      this.base[i] = main.heightAt(p.i, p.fr, p.lat);
      this.head = i + 1;
    }
    h = this.i1;
    for (let i = N - 1; i > this.head; i--) {
      const { p, inside } = on(i, h);
      if (!inside) break;
      h = p.i;
      this.base[i] = main.heightAt(p.i, p.fr, p.lat);
      this.tail = N - i;
    }
    const a = Math.max(0, this.head - 1);
    const b = Math.min(N - 1, N - this.tail);
    const keys = [[a, this.base[a]], ...(def.heights || []).map(([u, y]) => [clamp(u, 0, 1) * (N - 1), y]).filter(([i]) => i > a + 2 && i < b - 2), [b, this.base[b]]];
    for (let k = 0; k < keys.length - 1; k++) {
      const [ia, ya] = keys[k];
      const [ib, yb] = keys[k + 1];
      for (let i = Math.ceil(ia); i <= ib; i++) this.base[i] = lerp(ya, yb, smoothstep((i - ia) / Math.max(1, ib - ia)));
    }
    this.py = Float32Array.from(this.base);
    this.onRamp = new Uint8Array(N);
    this.ramps = [];
    for (const r of def.ramps || []) {
      const end = Math.round(r.at * (N - 1));
      const n = Math.max(3, Math.round((r.len ?? 12) / this.ds));
      for (let k = 0; k <= n; k++) {
        const i = end - n + k;
        if (i < 0) continue;
        const t = k / n;
        this.py[i] += (r.h ?? 2.5) * (t < 0.3 ? (t * t) / 0.51 : (t - 0.15) / 0.85);
        this.onRamp[i] = 1;
      }
      this.ramps.push({ end, start: end - n, n });
    }
    this.slope = F();
    for (let i = 0; i < N - 1; i++) this.slope[i] = (this.py[i + 1] - this.py[i]) / this.ds;
    this.slope[N - 1] = this.slope[N - 2];
    const all1 = (v) => new Uint8Array(N).fill(v ? 1 : 0);
    this.open = all1(def.open);
    this.bridge = all1(def.bridge);
    this.gapL = new Uint8Array(N);
    this.gapR = new Uint8Array(N);
  }

  // Take the walls away where the roads meet, on both roads.
  _cutWalls() {
    const M = this.main;
    const window = Math.round(this.length / M.ds) + 60;
    for (const [end, hint] of [[this.i0, 0], [this.i1, this.N - 1]]) {
      for (let k = -window; k <= window; k++) {
        const i = mod(end + k, M.N);
        for (const s of [-1, 1]) {
          const x = M.px[i] + M.nx[i] * s * M.wallAt(i);
          const z = M.pz[i] + M.nz[i] * s * M.wallAt(i);
          const q = this.project(x, z, -1);
          if (q.i < 2 || q.i > this.N - 3) continue;
          if (Math.abs(q.lat) < this.wallAt(q.i) - 0.4) (s < 0 ? M.gapL : M.gapR)[i] = 1;
        }
      }
      void hint;
    }
    for (let i = 0; i < this.N; i++) {
      for (const s of [-1, 1]) {
        const x = this.px[i] + this.nx[i] * s * this.wallAt(i);
        const z = this.pz[i] + this.nz[i] * s * this.wallAt(i);
        const near = i < this.N / 2 ? this.i0 : this.i1;
        const p = M.project(x, z, mod(near + (i < this.N / 2 ? 1 : -1) * Math.round(Math.min(i, this.N - i) * (this.ds / M.ds)), M.N));
        let cut = Math.abs(p.lat) < M.wallAt(p.i) - 0.4;
        for (const o of M.branches || []) {
          if (o === this) continue;
          const q = o.project(x, z, -1);
          if (q.i > 1 && q.i < o.N - 2 && Math.abs(q.lat) < o.wallAt(q.i) - 0.4) cut = true;
        }
        if (cut) (s < 0 ? this.gapL : this.gapR)[i] = 1;
      }
    }
  }

  /** 0 if main sample i is near where this leaves, 1 if near where it rejoins, else -1. */
  nearEnd(i) {
    const N = this.main.N;
    const r = Math.round((this.length * 0.5 + 60) / this.main.ds);
    const a = mod(i - this.i0 + 14, N);
    const b = mod(this.i1 + 14 - i, N);
    if (a > r && b > r) return -1;
    return a <= b ? 0 : 1;
  }

  /** The matching place on the main road. */
  mainIndex(i) {
    const M = this.main;
    if (i < this.N / 2) return mod(this.i0 + Math.round((i * this.ds) / M.ds), M.N);
    return mod(this.i1 - Math.round(((this.N - 1 - i) * this.ds) / M.ds), M.N);
  }

  project(x, z, hint = -1) {
    const N = this.N;
    let a = 0;
    let b = N - 1;
    if (hint >= 0) { a = Math.max(0, hint - 34); b = Math.min(N - 1, hint + 34); }
    let best = a;
    let bd = Infinity;
    for (let i = a; i <= b; i++) {
      const dx = x - this.px[i];
      const dz = z - this.pz[i];
      const d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = i; }
    }
    const dx = x - this.px[best];
    const dz = z - this.pz[best];
    const fr = clamp((dx * this.tx[best] + dz * this.tz[best]) / this.ds, -0.5, 0.5);
    const u = clamp((best + fr) / (N - 1), 0, 1);
    return { i: best, lat: dx * this.nx[best] + dz * this.nz[best], s: mod(mod(this.def.from, 1) + u * this.span, 1), fr, u };
  }

  wallAt(i) { return this.hw[i] + this.curbW + this.shoulder; }

  heightAt(i, fr = 0, lat = 0) {
    void lat;
    const j = clamp(fr < 0 ? i - 1 : i, 0, this.N - 1);
    const t = fr < 0 ? fr + 1 : fr;
    return lerp(this.py[j], this.py[Math.min(this.N - 1, j + 1)], t);
  }

  groundY(x, z, hint = -1) { const p = this.project(x, z, hint); return this.heightAt(p.i, p.fr); }
  slopeAt(i, fr = 0) { return this.slope[clamp(fr < 0 ? i - 1 : i, 0, this.N - 1)]; }
  surfaceAt(i, lat) { return Math.abs(lat) <= this.hw[i] + this.curbW ? this.surf[i] : this.def.verge || this.main.def.verge || 'grass'; }
  yawAt(i) { i = clamp(i, 0, this.N - 1); return Math.atan2(-this.tx[i], -this.tz[i]); }

  at(u, lat = 0) {
    const i = Math.round(clamp(u, 0, 1) * (this.N - 1));
    return { i, x: this.px[i] + this.nx[i] * lat, y: this.heightAt(i, 0, lat), z: this.pz[i] + this.nz[i] * lat, yaw: this.yawAt(i) };
  }

  turnAhead(i, ahead) {
    const a = this.ahead(i, ahead);
    return Math.acos(clamp(this.tx[i] * a.tr.tx[a.i] + this.tz[i] * a.tr.tz[a.i], -1, 1));
  }

  ahead(i, dist) {
    const n = i + Math.round(dist / this.ds);
    if (n <= this.N - 1) return { tr: this, i: n };
    return this.main.ahead(this.i1, (n - this.N + 1) * this.ds);
  }
}
