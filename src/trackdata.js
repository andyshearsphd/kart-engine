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
    this.surf = new Array(N).fill('asphalt');
    if (def.surfaces && def.surfaces.length) {
      const list = def.surfaces.map(([f, s]) => [mod(f, 1), SURFACES[s] ? s : 'asphalt']).sort((a, b) => a[0] - b[0]);
      for (let i = 0; i < N; i++) {
        let s = list[list.length - 1][1];
        for (const [f, name] of list) if (f * N <= i) s = name;
        this.surf[i] = s;
      }
    }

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
      return { end, start: mod(end - n, N), n, h };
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

    // Open edges and bridges.
    this.open = this._mark(def.open);
    this.bridge = this._mark(def.bridges);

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
    return Math.abs(lat) <= this.hw[i] + this.curbW ? this.surf[i] : 'grass';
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

  // Points for a minimap, every `step` samples.
  mapPoints(step = 8) {
    const out = [];
    for (let i = 0; i < this.N; i += step) out.push([this.px[i], this.pz[i]]);
    return out;
  }
}
