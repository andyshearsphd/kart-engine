// Track scenery: turns the numbers in trackdata.js into road, curbs, walls, hills, trees and
// signs. A game can add its own landmarks with def.decorate (see buildScene).
import * as THREE from 'three';
import { canvasTexture, lerp, makeRng, mod, smoothstep } from './util.js';
import { TrackData } from './trackdata.js';
import { SURFACES } from './surfaces.js';

const DEFAULT_THEME = {
  fog: 0xcfe8ff,
  fogNear: 90,
  fogFar: 430,
  skyTop: '#2f86ff',
  skyBottom: '#cfe8ff',
  road: null, // overrides the asphalt color
  roadLine: '#fdfdfd',
  centerLine: '#ffd23f',
  curbA: '#e53935',
  curbB: '#ffffff',
  wall: 'block', // block, hay, fence or tires
  wallA: '#8e44ad',
  wallB: '#ffffff',
  grassA: '#58d65f',
  grassB: '#4cc653',
  bannerBg: '#8e44ad',
  bannerText: '#ffffff',
  postColors: [0xffd23f, 0xffffff, 0x8e44ad],
};

const speckle = (ctx, w, h, seed, n, light = 0.1, dark = 0.1) => {
  const rng = makeRng(seed);
  for (let k = 0; k < n; k++) {
    ctx.fillStyle = rng() > 0.5 ? `rgba(255,255,255,${light})` : `rgba(0,0,0,${dark})`;
    ctx.fillRect(Math.floor(rng() * w), Math.floor(rng() * h), 2, 2);
  }
};

export class Track extends TrackData {
  constructor(def) {
    super(def);
    this.theme = { ...DEFAULT_THEME, ...(def.theme || {}) };
  }

  // ---------- placing things ----------

  /** Sit an object on the road, tilted with the hill and the bank. Its -Z faces down the road. */
  pose(obj, i, lat = 0, lift = 0, road = this) {
    if (road !== this) return this._pose(road, obj, i, lat, lift);
    return this._pose(this, obj, mod(i, this.N), lat, lift);
  }

  _pose(P, obj, i, lat, lift) {
    const right = new THREE.Vector3(P.nx[i], P.bank[i], P.nz[i]).normalize();
    const s = P.onRamp[i] ? 0 : P.slope[i];
    const back = new THREE.Vector3(-P.tx[i], -s, -P.tz[i]).normalize();
    const up = new THREE.Vector3().crossVectors(back, right).normalize();
    back.crossVectors(right, up).normalize();
    obj.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, back));
    obj.position.set(P.px[i] + P.nx[i] * lat, P.heightAt(i, 0, lat) + lift, P.pz[i] + P.nz[i] * lat);
    return obj;
  }

  /**
   * Stand an object beside the road, upright. f is the lap fraction, lat the distance to the right
   * of center. It turns to face oncoming karts, plus `turn` radians.
   */
  stand(obj, f, lat, turn = 0, lift = 0) {
    const p = this.at(f, lat);
    const beyond = Math.abs(lat) > this.wallAt(p.i);
    obj.position.set(p.x, (beyond ? this.terrainY(p.x, p.z) : p.y) + lift, p.z);
    obj.rotation.set(0, p.yaw + turn, 0);
    return obj;
  }

  // Height of the land away from the road: a blend of the nearby road heights.
  terrainY(x, z) {
    if (!this._land) {
      const out = [];
      const step = Math.max(1, Math.round(10 / this.ds));
      for (let i = 0; i < this.N; i += step) if (!this.bridge[i]) out.push(this.px[i], this.pz[i], this.base[i], this.wallAt(i), this.base[i] - Math.abs(this.bank[i]) * this.wallAt(i));
      for (const B of this.branches) {
        if (B.def.bridge) continue;
        const st = Math.max(1, Math.round(8 / B.ds));
        for (let i = B.head; i < B.N - B.tail; i += st) out.push(B.px[i], B.pz[i], B.base[i], B.wallAt(i), B.base[i]);
      }
      this._land = Float32Array.from(out);
      this._landLow = this.bounds.minY;
    }
    const L = this._land;
    let sw = 1 / (200 * 200 * 200);
    let sy = sw * this._landLow;
    let near = Infinity;
    let nearY = 0;
    let wall = 0;
    for (let k = 0; k < L.length; k += 5) {
      const dx = x - L[k];
      const dz = z - L[k + 1];
      const d2 = dx * dx + dz * dz;
      const w = 1 / (Math.pow(d2, 1.5) + 400);
      sw += w;
      sy += w * L[k + 2];
      if (d2 < near) { near = d2; nearY = L[k + 4]; wall = L[k + 3]; }
    }
    let land = sy / sw;
    // Lakes and rivers cut into the land.
    for (const W of this.def.water || []) {
      let d;
      if (W.path) {
        d = Infinity;
        for (let k = 0; k < W.path.length - 1; k++) {
          const [ax, az] = W.path[k];
          const [bx, bz] = W.path[k + 1];
          const l2 = (bx - ax) ** 2 + (bz - az) ** 2;
          const u = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / l2));
          d = Math.min(d, Math.hypot(x - ax - (bx - ax) * u, z - az - (bz - az) * u));
        }
        d = W.w / 2 - d;
      } else d = (1 - Math.hypot((x - W.x) / W.rx, (z - W.z) / W.rz)) * Math.min(W.rx, W.rz);
      if (d > -14) {
        const y = W.y - 5;
        const cut = smoothstep((d + 14) / 18);
        land = Math.min(land, lerp(Math.max(land, y), y, cut));
        if (d > 2 && Math.sqrt(near) > wall + 2) return Math.min(land, y);
      }
    }
    // Hug the road closely beside it, a little lower so the land never pokes through.
    const t = smoothstep((Math.sqrt(near) - wall - 8) / 70);
    return lerp(nearY - 1, land, t);
  }

  /** True when nothing drivable is within `margin` units of this spot. */
  isClear(x, z, margin = 2.5) {
    for (const P of [this, ...this.branches]) {
      for (let k = 0; k < P.N; k += 3) {
        const dx = x - P.px[k];
        const dz = z - P.pz[k];
        const m = P.wallAt(k) + margin;
        if (dx * dx + dz * dz < m * m) return false;
      }
    }
    // Keep out of the water and off anything the track lists in keepOff (rail lines and so on).
    for (const W of [...(this.def.water || []), ...(this.def.keepOff || [])]) {
      if (W.path) {
        for (let k = 0; k < W.path.length - 1; k++) {
          const [ax, az] = W.path[k];
          const [bx, bz] = W.path[k + 1];
          const u = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2)));
          if (Math.hypot(x - ax - (bx - ax) * u, z - az - (bz - az) * u) < W.w / 2 + margin + 2) return false;
        }
      } else if (Math.hypot((x - W.x) / (W.rx + margin + 2), (z - W.z) / (W.rz + margin + 2)) < 1) return false;
    }
    return true;
  }

  // ---------- scene ----------

  /**
   * def.decorate({ THREE, group, track, rng }) can add landmarks. If it returns a function, that
   * function is called every frame with the time step, for anything that moves.
   */
  buildScene(scene) {
    const T = this.theme;
    const group = new THREE.Group();
    scene.add(group);
    scene.fog = new THREE.Fog(T.fog, T.fogNear, T.fogFar);
    scene.background = new THREE.Color(T.fog);
    this._ticks = [];
    this._lapGroups = [];
    this._tinted = new Set();
    this._rampMat = null;
    this._grassTex = null;

    const skyTex = canvasTexture(4, 256, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, T.skyTop);
      g.addColorStop(0.55, T.skyBottom);
      g.addColorStop(1, T.skyBottom);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(900, 16, 12),
      new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false, depthWrite: false })
    );
    sky.renderOrder = -10;
    sky.frustumCulled = false;
    group.add(sky);
    this.sky = sky;
    if (T.stars) this._addStars();
    if (T.clouds !== false) this._addClouds(group);

    const grass = this._grassTexture();
    this._addLand(group, grass);
    this._roadGroup = new THREE.Group();
    group.add(this._roadGroup);
    this._addRoad(this._roadGroup, grass);
    this._addWalls(group);
    this._addBridges(group);
    this._addWater(group);
    this._addRoofs(group);
    this._addStartLine(group);
    this._addBanner(group);
    if (this.def.decorate) {
      const tick = this.def.decorate({ THREE, group, track: this, rng: makeRng((this.def.seed ?? 5) + 400) });
      if (typeof tick === 'function') this._ticks.push(tick);
    }
    this._addTrees(group, this.def.trees ?? 200, this.def.seed ?? 5);
    if (this.def.posts !== false) this._addPosts(group);
    this._addSigns(group, this.def.signs || ['MUNCIE', 'GO!']);
    if (T.particles) this._addParticles(group, T.particles);
    this._tint(group);
    this.group = group;
    this.showLap(1);
    return group;
  }

  // Sunset, night and so on: everything the light would touch gets multiplied by theme.tint.
  // A material with userData.glow keeps its own color, for lamps, neon and signs.
  _tint(group) {
    const T = this.theme;
    if (!T.tint) return;
    const tint = new THREE.Color(T.tint);
    const seen = this._tinted || (this._tinted = new Set());
    group.traverse((o) => {
      for (const m of [].concat(o.material || [])) {
        if (seen.has(m) || m.userData.glow || m.fog === false || !m.color) continue;
        seen.add(m);
        m.color.multiply(tint);
      }
    });
  }

  /** Tint something added later, like traffic. */
  tint(obj) {
    this._tint(obj);
    return obj;
  }

  /** Swap in whatever this lap changes: surfaces from def.byLap, groups from lapGroup(). */
  showLap(n) {
    for (const g of this._lapGroups || []) g.obj.visible = g.laps.includes(n);
    const by = this.def.byLap;
    if (by && by[n]?.surfaces && n > 1) {
      const old = this._roadGroup;
      old.traverse((o) => o.geometry?.dispose());
      this.group.remove(old);
      this._roadGroup = new THREE.Group();
      this.group.add(this._roadGroup);
      this._addRoad(this._roadGroup, this._grassTex || (this._grassTex = this._grassTexture()));
      this._tint(this._roadGroup);
    }
  }

  /** A group that only shows on these laps. */
  lapGroup(laps) {
    const obj = new THREE.Group();
    this._lapGroups = this._lapGroups || [];
    this._lapGroups.push({ obj, laps });
    return obj;
  }

  // Snow, fireflies, leaves, confetti: a box of points that travels with the camera.
  _addParticles(group, o) {
    const n = o.n ?? 260;
    const R = o.range ?? 46;
    const H = o.height ?? 26;
    const rng = makeRng(31);
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const cols = (o.colors || [0xffffff]).map((c) => new THREE.Color(c));
    for (let k = 0; k < n; k++) {
      pos[k * 3] = (rng() - 0.5) * 2 * R;
      pos[k * 3 + 1] = rng() * H;
      pos[k * 3 + 2] = (rng() - 0.5) * 2 * R;
      const c = cols[k % cols.length];
      col.set([c.r, c.g, c.b], k * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mat = new THREE.PointsMaterial({ size: o.size ?? 0.35, vertexColors: true, transparent: true, opacity: o.opacity ?? 0.95, depthWrite: false });
    mat.userData.glow = true;
    const pts = new THREE.Points(g, mat);
    pts.frustumCulled = false;
    group.add(pts);
    const fall = o.fall ?? 5;
    const drift = o.drift ?? 1.2;
    let t = 0;
    this._ticks.push((dt) => {
      const c = this._cam || { x: this.px[0], y: this.py[0], z: this.pz[0] };
      t += dt;
      const y0 = c.y - 6;
      for (let k = 0; k < n; k++) {
        let x = pos[k * 3] + Math.sin(t * 0.9 + k) * drift * dt;
        let y = pos[k * 3 + 1] - fall * dt + (o.float ? Math.sin(t * 1.3 + k * 1.7) * o.float * dt : 0);
        let z = pos[k * 3 + 2] + Math.cos(t * 0.7 + k * 1.3) * drift * dt;
        x = c.x + mod(x - c.x + R, 2 * R) - R;
        z = c.z + mod(z - c.z + R, 2 * R) - R;
        y = y0 + mod(y - y0, H);
        pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
      }
      if (o.blink) mat.opacity = 0.55 + 0.4 * Math.sin(t * 3);
      g.attributes.position.needsUpdate = true;
    });
  }

  /** Move anything on the track that moves. */
  tick(dt) {
    for (const t of this._ticks || []) t(dt);
  }

  updateSky(camPos) {
    if (this.sky) this.sky.position.copy(camPos);
    this._cam = camPos;
  }

  _grassTexture() {
    const T = this.theme;
    return canvasTexture(
      32, 32,
      (ctx, w, h) => {
        ctx.fillStyle = T.grassA;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = T.grassB;
        ctx.fillRect(0, 0, w / 2, h / 2);
        ctx.fillRect(w / 2, h / 2, w / 2, h / 2);
        speckle(ctx, w, h, 7, 40, 0.1, 0.06);
      },
      { repeat: true }
    );
  }

  // The land is a grid that follows the hills. Past the fog a flat sheet carries on.
  _addLand(group, tex) {
    const b = this.bounds;
    const M = 440;
    const cell = 16;
    const x0 = b.minX - M;
    const z0 = b.minZ - M;
    const cols = Math.ceil((b.maxX - b.minX + 2 * M) / cell);
    const rows = Math.ceil((b.maxZ - b.minZ + 2 * M) / cell);
    const pos = new Float32Array((cols + 1) * (rows + 1) * 3);
    const uv = new Float32Array((cols + 1) * (rows + 1) * 2);
    const idx = [];
    let n = 0;
    for (let r = 0; r <= rows; r++) {
      for (let c = 0; c <= cols; c++) {
        const x = x0 + c * cell;
        const z = z0 + r * cell;
        pos[n * 3] = x;
        pos[n * 3 + 1] = this.terrainY(x, z);
        pos[n * 3 + 2] = z;
        uv[n * 2] = x / 14;
        uv[n * 2 + 1] = z / 14;
        if (r < rows && c < cols) idx.push(n, n + cols + 1, n + 1, n + 1, n + cols + 1, n + cols + 2);
        n++;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    const land = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tex }));
    land.frustumCulled = false;
    group.add(land);
    const far = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshBasicMaterial({ color: this.theme.grassB }));
    far.rotation.x = -Math.PI / 2;
    far.position.set((b.minX + b.maxX) / 2, b.minY - 3, (b.minZ + b.maxZ) / 2);
    group.add(far);
  }

  _surfaceTexture(name) {
    const T = this.theme;
    const S = SURFACES[name];
    return canvasTexture(
      64, 64,
      (ctx, w, h) => {
        const rng = makeRng(11);
        ctx.fillStyle = (name === 'asphalt' && T.road) || S.base;
        ctx.fillRect(0, 0, w, h);
        switch (name) {
          case 'brick':
            for (let r = 0; r < 8; r++) {
              for (let c = 0; c < 5; c++) {
                ctx.fillStyle = ['#b5543f', '#a84a37', '#c2614a', '#9d4331'][Math.floor(rng() * 4)];
                ctx.fillRect(c * 14 - (r % 2) * 7 + 1, r * 8 + 1, 12, 6);
              }
            }
            break;
          case 'wood':
            for (let r = 0; r < 8; r++) {
              ctx.fillStyle = r % 2 ? '#c99658' : '#b57f45';
              ctx.fillRect(0, r * 8, w, 7);
              ctx.fillStyle = 'rgba(60,30,10,0.55)';
              ctx.fillRect(0, r * 8 + 7, w, 1);
            }
            break;
          case 'dirt':
          case 'mud':
            speckle(ctx, w, h, 21, 260, 0.1, 0.13);
            // Tire ruts.
            for (const x of [12, 20, 40, 49]) {
              ctx.fillStyle = 'rgba(50,25,8,0.2)';
              ctx.fillRect(x, 0, 3, h);
              ctx.fillStyle = 'rgba(255,230,190,0.16)';
              ctx.fillRect(x + 3, 0, 1, h);
            }
            for (let y = 4; y < h; y += 16) {
              ctx.fillStyle = 'rgba(50,25,8,0.16)';
              ctx.fillRect(4, y + Math.floor(rng() * 6), w - 8, 2);
            }
            break;
          case 'gravel':
            speckle(ctx, w, h, 23, 700, 0.28, 0.2);
            break;
          case 'belt':
            for (let y = 0; y < h; y += 8) {
              ctx.fillStyle = y % 16 ? '#3c4152' : '#565d72';
              ctx.fillRect(0, y, w, 7);
            }
            ctx.fillStyle = '#ffd23f';
            for (const x of [14, 46]) { ctx.beginPath(); ctx.moveTo(x - 7, 40); ctx.lineTo(x, 26); ctx.lineTo(x + 7, 40); ctx.closePath(); ctx.fill(); }
            break;
          case 'metal':
            for (let y = 0; y < h; y += 8) for (let x = (y % 16) / 2; x < w; x += 8) {
              ctx.fillStyle = 'rgba(255,255,255,0.35)';
              ctx.fillRect(x, y, 4, 2);
              ctx.fillStyle = 'rgba(20,25,45,0.3)';
              ctx.fillRect(x, y + 2, 4, 1);
            }
            break;
          case 'tile':
            for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
              ctx.fillStyle = (x + y) % 2 ? T.tileA || '#f5efe2' : T.tileB || '#e39aa0';
              ctx.fillRect(x * 16, y * 16, 15, 15);
            }
            ctx.fillStyle = 'rgba(255,255,255,0.35)';
            ctx.fillRect(10, 0, 5, h);
            ctx.fillRect(44, 0, 3, h);
            break;
          case 'rubble':
            speckle(ctx, w, h, 29, 300, 0.25, 0.25);
            for (let k = 0; k < 26; k++) {
              ctx.fillStyle = ['#c9c1b5', '#8b8176', '#b5543f', '#e8e0cf'][Math.floor(rng() * 4)];
              ctx.fillRect(rng() * w, rng() * h, 3 + rng() * 6, 2 + rng() * 5);
            }
            break;
          case 'snow':
            speckle(ctx, w, h, 33, 120, 0.5, 0.03);
            for (const x of [13, 21, 41, 49]) { ctx.fillStyle = 'rgba(120,150,190,0.28)'; ctx.fillRect(x, 0, 4, h); }
            break;
          case 'turf':
            for (let y = 0; y < h; y += 16) { ctx.fillStyle = y % 32 ? '#66cf62' : '#50b550'; ctx.fillRect(0, y, w, 16); }
            speckle(ctx, w, h, 27, 160, 0.12, 0.08);
            ctx.fillStyle = 'rgba(255,255,255,0.75)';
            ctx.fillRect(2, 0, 3, h / 2);
            ctx.fillRect(w - 5, 0, 3, h / 2);
            break;
          case 'sand':
            for (let y = 0; y < h; y += 8) {
              ctx.fillStyle = 'rgba(170,125,50,0.25)';
              ctx.fillRect(0, y + Math.floor(rng() * 3), w, 2);
            }
            speckle(ctx, w, h, 25, 120, 0.2, 0.06);
            break;
          case 'ice':
            for (let k = 0; k < 14; k++) {
              ctx.strokeStyle = 'rgba(255,255,255,0.8)';
              ctx.beginPath();
              const x = rng() * w;
              const y = rng() * h;
              ctx.moveTo(x, y);
              ctx.lineTo(x + 10 + rng() * 14, y - 8 - rng() * 10);
              ctx.stroke();
            }
            break;
          case 'water':
            for (let k = 0; k < 18; k++) {
              ctx.fillStyle = 'rgba(255,255,255,0.5)';
              ctx.fillRect(rng() * w, rng() * h, 6 + rng() * 8, 2);
            }
            break;
          default:
            speckle(ctx, w, h, 11, 220, 0.09, 0.09);
        }
        if (S.lines) {
          ctx.fillStyle = T.roadLine;
          ctx.fillRect(3, 0, 3, h);
          ctx.fillRect(w - 6, 0, 3, h);
          ctx.fillStyle = T.centerLine;
          ctx.fillRect(w / 2 - 1, 0, 2, h / 2);
        }
        if (name === 'asphalt') {
          // Faint seams across the road give the eye something to count at speed.
          ctx.fillStyle = 'rgba(0,0,0,0.16)';
          ctx.fillRect(7, 0, w - 14, 2);
          ctx.fillRect(7, h / 2, w - 14, 2);
        }
      },
      { repeat: true }
    );
  }

  // Split the lap into stretches where key(i) stays the same: [{ from, n, key }].
  _runs(key, P = this) {
    if (P.isBranch) {
      const out = [];
      let from = 0;
      for (let i = 1; i < P.N; i++) if (i === P.N - 1 || key(i) !== key(from)) { out.push({ from, n: i - from, key: key(from) }); from = i; }
      return out;
    }
    const N = this.N;
    const first = key(0);
    let start = -1;
    for (let i = 1; i < N; i++) if (key(i) !== key(i - 1)) { start = i; break; }
    if (start < 0) return [{ from: 0, n: N, key: first }];
    const out = [];
    let from = start;
    for (let k = 1; k <= N; k++) {
      const i = (start + k) % N;
      if (k === N || key(i) !== key((i + N - 1) % N)) {
        out.push({ from, n: mod(i - from, N) || N, key: key(from) });
        from = i;
      }
    }
    return out;
  }

  // A strip that follows the road. a and b give the left and right edges at each sample,
  // ya and yb their height above the road.
  _strip(group, run, { a, b, ya = 0, yb = 0, absY = null, tile = 16, u = 1 }, material, P = this) {
    const { N, px, pz, nx, nz, ds } = P;
    const pos = [];
    const uv = [];
    const idx = [];
    for (let k = 0; k <= run.n; k++) {
      const j = (run.from + k) % N;
      const v = ((run.from + k) * ds) / tile;
      const la = a(j);
      const lb = b(j);
      const ha = P.py[j] + la * P.bank[j] + ya;
      const hb = absY ? absY(j, lb) : P.py[j] + lb * P.bank[j] + yb;
      pos.push(px[j] + nx[j] * la, ha, pz[j] + nz[j] * la);
      uv.push(0, v);
      pos.push(px[j] + nx[j] * lb, hb, pz[j] + nz[j] * lb);
      uv.push(u, v);
    }
    for (let i = 0; i < run.n; i++) {
      const k = i * 2;
      idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, material);
    m.frustumCulled = false;
    group.add(m);
    return m;
  }

  _addRoad(group, grass) {
    const T = this.theme;
    const mats = {};
    const matFor = (s) => (mats[s] = mats[s] || new THREE.MeshBasicMaterial({ map: this._surfaceTexture(s), side: THREE.DoubleSide }));
    for (const run of this._runs((i) => (this.hidden[i] ? null : this.onRamp[i] ? 'ramp' : this.surf[i]))) {
      if (!run.key) continue;
      const mat = run.key === 'ramp' ? this._rampMaterial() : matFor(run.key);
      this._strip(group, run, { a: (i) => -this.hw[i], b: (i) => this.hw[i], ya: 0.06, yb: 0.06, tile: run.key === 'ramp' ? 7 : 16 }, mat);
    }
    // Painted curbs on hard roads, bare verge on the rest.
    const curbTex = canvasTexture(
      8, 16,
      (ctx, w, h) => {
        ctx.fillStyle = T.curbA;
        ctx.fillRect(0, 0, w, h / 2);
        ctx.fillStyle = T.curbB;
        ctx.fillRect(0, h / 2, w, h / 2);
      },
      { repeat: true, nearest: true }
    );
    const curb = new THREE.MeshBasicMaterial({ map: curbTex, side: THREE.DoubleSide });
    for (const s of [-1, 1]) {
      const gap = s < 0 ? this.gapL : this.gapR;
      for (const run of this._runs((i) => (gap[i] || this.hidden[i] ? null : SURFACES[this.surf[i]].curb ? 'curb' : this.surf[i]))) {
        if (!run.key) continue;
        const mat = run.key === 'curb' ? curb : matFor(run.key);
        this._strip(group, run, { a: (i) => s * this.hw[i], b: (i) => s * (this.hw[i] + this.curbW), ya: 0.08, yb: run.key === 'curb' ? 0.08 : 0.02, tile: run.key === 'curb' ? 4 : 16, u: run.key === 'curb' ? 1 : 0.1 }, mat);
      }
    }
    // Grass from the curb to the wall, then a bank down to the land outside.
    const g2 = new THREE.MeshBasicMaterial({ map: grass, side: THREE.DoubleSide });
    for (const s of [-1, 1]) {
      for (const run of this._runs((i) => this.hidden[i])) if (!run.key) this._strip(group, run, { a: (i) => s * (this.hw[i] + this.curbW), b: (i) => s * this.wallAt(i), tile: 14, u: 0.32 }, g2);
      const gap = s < 0 ? this.gapL : this.gapR;
      for (const run of this._runs((i) => this.bridge[i] || gap[i])) {
        if (run.key) continue;
        this._strip(group, run, {
          a: (i) => s * this.wallAt(i),
          b: (i) => s * (this.wallAt(i) + 13),
          absY: (i, lat) => Math.min(this.terrainY(this.px[i] + this.nx[i] * lat, this.pz[i] + this.nz[i] * lat), this.base[i] + 0.5) - 0.7,
          tile: 14,
          u: 0.93,
        }, g2);
      }
    }
    for (const B of this.branches) this._addBranchRoad(group, B, matFor, curb, g2);
    // Belts and running water move.
    for (const [name, m] of Object.entries(mats)) {
      const k = this.surf.indexOf(name);
      const v = name === 'water' ? 5 : name === 'belt' && k >= 0 ? this.pushA[Math.min(this.N - 1, k + 12)] : 0;
      if (v) this._ticks.push((dt) => { m.map.offset.y -= (v * dt) / 16; });
    }
  }

  // A branch lies just under the main road where they overlap, and has its own edges elsewhere.
  _addBranchRoad(group, B, matFor, curb, verge) {
    const under = (m) => { const c = m.clone(); c.polygonOffset = true; c.polygonOffsetFactor = 1; c.polygonOffsetUnits = 2; return c; };
    const whole = { from: 0, n: B.N - 1 };
    for (const run of this._runs((i) => (B.onRamp[i] ? 'ramp' : B.surf[i]), B)) {
      const mat = run.key === 'ramp' ? this._rampMaterial() : under(matFor(run.key));
      this._strip(group, run, { a: (i) => -B.hw[i], b: (i) => B.hw[i], ya: 0.045, yb: 0.045, tile: run.key === 'ramp' ? 7 : 16 }, mat, B);
    }
    const low = under(verge);
    for (const s of [-1, 1]) {
      const gap = s < 0 ? B.gapL : B.gapR;
      this._strip(group, whole, { a: (i) => s * (B.hw[i] - 0.05), b: (i) => s * B.wallAt(i), ya: -0.02, yb: -0.02, tile: 14, u: 0.25 }, low, B);
      for (const run of this._runs((i) => (gap[i] ? null : SURFACES[B.surf[i]].curb ? 'curb' : null), B)) {
        if (run.key) this._strip(group, run, { a: (i) => s * B.hw[i], b: (i) => s * (B.hw[i] + B.curbW), ya: 0.07, yb: 0.07, tile: 4 }, curb, B);
      }
      if (B.def.bridge) continue;
      for (const run of this._runs((i) => !!gap[i], B)) {
        if (run.key) continue;
        this._strip(group, run, {
          a: (i) => s * B.wallAt(i),
          b: (i) => s * (B.wallAt(i) + 9),
          absY: (i, lat) => Math.min(this.terrainY(B.px[i] + B.nx[i] * lat, B.pz[i] + B.nz[i] * lat), B.base[i] + 0.5) - 0.7,
          tile: 14,
          u: 0.64,
        }, low, B);
      }
    }
  }

  _rampMaterial() {
    if (!this._rampMat) {
      const tex = canvasTexture(
        64, 32,
        (ctx, w, h) => {
          ctx.fillStyle = '#3d1a63';
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = '#ffd23f';
          for (let k = 0; k < 4; k++) {
            const x = k * 16 + 8;
            ctx.beginPath();
            ctx.moveTo(x - 7, 24);
            ctx.lineTo(x, 6);
            ctx.lineTo(x + 7, 24);
            ctx.lineTo(x + 7, 30);
            ctx.lineTo(x, 12);
            ctx.lineTo(x - 7, 30);
            ctx.closePath();
            ctx.fill();
          }
        },
        { repeat: true }
      );
      this._rampMat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
    }
    return this._rampMat;
  }

  _wallTexture(style) {
    const T = this.theme;
    return canvasTexture(
      32, 32,
      (ctx, w, h) => {
        // The strip runs along v, so "along the road" is up and down in this picture.
        if (style === 'hay') {
          ctx.fillStyle = '#e8b93c';
          ctx.fillRect(0, 0, w, h);
          const rng = makeRng(3);
          for (let k = 0; k < 90; k++) {
            ctx.fillStyle = rng() > 0.5 ? '#f7d873' : '#c9942a';
            ctx.fillRect(rng() * w, rng() * h, 1, 4);
          }
          ctx.fillStyle = '#8a5f16';
          ctx.fillRect(0, 0, w, 2);
          ctx.fillStyle = '#c0392b';
          ctx.fillRect(0, 10, w, 1);
          ctx.fillRect(0, 22, w, 1);
        } else if (style === 'fence') {
          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(9, 0, 4, h);
          ctx.fillRect(21, 0, 4, h);
          for (let y = 0; y < h; y += 8) ctx.fillRect(0, y, 29, 5);
        } else if (style === 'rail') {
          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = T.wallA;
          ctx.fillRect(20, 0, 9, h);
          ctx.fillStyle = T.wallB;
          ctx.fillRect(23, 0, 3, h);
          for (let y = 0; y < h; y += 16) { ctx.fillStyle = '#4a4a58'; ctx.fillRect(0, y, 21, 4); }
        } else if (style === 'glass') {
          ctx.fillStyle = '#bfe9f5';
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(6, 4, 5, 10);
          ctx.fillRect(14, 8, 3, 12);
          ctx.fillStyle = T.wallA;
          ctx.fillRect(27, 0, 5, h);
          ctx.fillRect(0, 0, 4, h);
          ctx.fillRect(0, 0, w, 2);
        } else if (style === 'tires') {
          ctx.fillStyle = '#20202a';
          ctx.fillRect(0, 0, w, h);
          for (let r = 0; r < 3; r++) {
            ctx.fillStyle = r === 1 ? '#f4f4f4' : '#3a3a48';
            ctx.fillRect(r * 11, 0, 9, h);
            ctx.fillStyle = '#15151c';
            ctx.fillRect(r * 11, 0, 9, 3);
            ctx.fillRect(r * 11, 16, 9, 3);
          }
        } else {
          ctx.fillStyle = T.wallA;
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = T.wallB;
          ctx.fillRect(0, h / 2, w, h / 2);
        }
      },
      { repeat: true, nearest: true }
    );
  }

  _addWalls(group) {
    const zones = this.def.walls || [];
    const style = (s) => (i) => {
      if (this.open[i] || (s < 0 ? this.gapL : this.gapR)[i]) return null;
      const f = i / this.N;
      for (const z of zones) if (mod(f - z.from, 1) <= mod(z.to - z.from, 1)) return z.style;
      return this.theme.wall;
    };
    const mats = {};
    const matOf = (key) => (mats[key] = mats[key] || new THREE.MeshBasicMaterial({ map: this._wallTexture(key), side: THREE.DoubleSide, alphaTest: key === 'fence' || key === 'rail' ? 0.5 : 0 }));
    const tileOf = (key) => (key === 'hay' ? 4 : key === 'fence' || key === 'rail' ? 6 : key === 'glass' ? 8 : 3);
    for (const s of [-1, 1]) {
      for (const run of this._runs(style(s))) {
        if (run.key && run.key !== 'none') this._strip(group, run, { a: (i) => s * this.wallAt(i), b: (i) => s * this.wallAt(i), ya: -0.1, yb: 1.6, tile: tileOf(run.key) }, matOf(run.key));
      }
      for (const B of this.branches) {
        const gap = s < 0 ? B.gapL : B.gapR;
        const key = B.def.wall || this.theme.wall;
        for (const run of this._runs((i) => !gap[i] && !B.open[i], B)) {
          if (run.key && key !== 'none') this._strip(group, run, { a: (i) => s * B.wallAt(i), b: (i) => s * B.wallAt(i), ya: -0.1, yb: 1.6, tile: tileOf(key) }, matOf(key), B);
        }
      }
    }
  }

  // Raised road: a deck edge on each side and pillars down to the land.
  _addBridges(group) {
    const side = new THREE.MeshBasicMaterial({ color: 0x7c6f94, side: THREE.DoubleSide });
    for (const run of this._runs((i) => this.bridge[i] && !this.hidden[i])) {
      if (!run.key) continue;
      for (const s of [-1, 1]) this._strip(group, run, { a: (i) => s * this.wallAt(i), b: (i) => s * this.wallAt(i), ya: 0, yb: -1.8 }, side);
      this._strip(group, run, { a: (i) => -this.wallAt(i), b: (i) => this.wallAt(i), ya: -1.8, yb: -1.8 }, side);
      const every = Math.max(2, Math.round(22 / this.ds));
      for (let k = every; k < run.n; k += every) {
        const i = (run.from + k) % this.N;
        for (const s of [-1, 1]) {
          const lat = s * (this.wallAt(i) - 1);
          const x = this.px[i] + this.nx[i] * lat;
          const z = this.pz[i] + this.nz[i] * lat;
          // No pillar where another stretch of road passes underneath.
          let blocked = false;
          for (let j = 0; j < this.N; j += 3) {
            if (this.bridge[j]) continue;
            if (Math.hypot(x - this.px[j], z - this.pz[j]) < this.wallAt(j) + 1.5) { blocked = true; break; }
          }
          if (blocked) continue;
          const y0 = this.terrainY(x, z);
          const h = this.py[i] - 1.8 - y0;
          if (h < 1) continue;
          const p = new THREE.Mesh(new THREE.BoxGeometry(1.6, h, 1.6), side);
          p.position.set(x, y0 + h / 2, z);
          group.add(p);
        }
      }
    }
  }

  _addWater(group) {
    if (!this.def.water?.length) return;
    const T = this.theme;
    const tex = canvasTexture(64, 64, (ctx, w, h) => {
      ctx.fillStyle = T.water || '#3aa0e0';
      ctx.fillRect(0, 0, w, h);
      const rng = makeRng(8);
      for (let k = 0; k < 22; k++) {
        ctx.fillStyle = k % 3 ? 'rgba(255,255,255,0.28)' : 'rgba(0,30,90,0.16)';
        ctx.fillRect(rng() * w, Math.floor(rng() * h), 8 + rng() * 14, 2);
      }
    }, { repeat: true });
    const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
    for (const W of this.def.water) {
      const pos = [];
      const uv = [];
      const idx = [];
      const put = (x, z) => { pos.push(x, W.y, z); uv.push(x / 22, z / 22); };
      if (W.path) {
        W.path.forEach(([x, z], k) => {
          const a = W.path[Math.max(0, k - 1)];
          const b = W.path[Math.min(W.path.length - 1, k + 1)];
          const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
          const nx = (-(b[1] - a[1]) / l) * (W.w / 2 + 6);
          const nz = ((b[0] - a[0]) / l) * (W.w / 2 + 6);
          put(x - nx, z - nz);
          put(x + nx, z + nz);
          if (k) idx.push(k * 2 - 2, k * 2, k * 2 - 1, k * 2 - 1, k * 2, k * 2 + 1);
        });
      } else {
        put(W.x, W.z);
        for (let k = 0; k <= 40; k++) { const a = (k / 40) * Math.PI * 2; put(W.x + Math.cos(a) * W.rx, W.z + Math.sin(a) * W.rz); if (k) idx.push(0, k + 1, k); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      group.add(new THREE.Mesh(g, mat));
    }
    this._ticks.push((dt) => { tex.offset.y += dt * 0.05; tex.offset.x += dt * (T.flow ?? 0.03); });
  }

  // def.roofs: [{ from, to, h, wall, color, light, laps }] puts a stretch indoors.
  _addRoofs(group) {
    for (const R of this.def.roofs || []) {
      const out = R.laps ? this.lapGroup(R.laps) : group;
      if (out !== group) group.add(out);
      const a = Math.round(mod(R.from, 1) * this.N);
      const span = R.from === 0 && R.to === 1 ? this.N : Math.round(mod(R.to - R.from, 1) * this.N);
      const run = { from: a, n: span };
      const h = R.h ?? 14;
      const top = canvasTexture(64, 64, (ctx, w, q) => {
        ctx.fillStyle = R.color || '#e9e4da';
        ctx.fillRect(0, 0, w, q);
        ctx.fillStyle = R.beam || '#b9b2a6';
        ctx.fillRect(0, 0, w, 5);
        ctx.fillRect(0, 32, w, 3);
        ctx.fillStyle = R.light || '#fff9d8';
        ctx.fillRect(22, 10, 20, 18);
        ctx.fillRect(22, 40, 20, 18);
      }, { repeat: true });
      const m = new THREE.MeshBasicMaterial({ map: top, side: THREE.DoubleSide });
      const wide = (i) => this.wallAt(i) + (R.over ?? 10);
      this._strip(out, run, { a: (i) => -wide(i), b: wide, ya: h, yb: h, tile: 24 }, m);
      if (R.wall) {
        const side = new THREE.MeshBasicMaterial({ color: R.wall, side: THREE.DoubleSide });
        for (const s of [-1, 1]) this._strip(out, run, { a: (i) => s * wide(i), b: (i) => s * wide(i), ya: -1, yb: h }, side);
      }
    }
  }

  _addStartLine(group) {
    const tex = canvasTexture(
      32, 8,
      (ctx, w, h) => {
        for (let y = 0; y < 2; y++) {
          for (let x = 0; x < 8; x++) {
            ctx.fillStyle = (x + y) % 2 ? '#111' : '#fff';
            ctx.fillRect(x * 4, y * 4, 4, 4);
          }
        }
      },
      { nearest: true }
    );
    const w = this.hw[0] * 2;
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, 2.4),
      new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide })
    );
    m.rotation.x = -Math.PI / 2;
    // The holder turns the plane so its width runs across the track.
    const holder = new THREE.Group();
    this.pose(holder, 0, 0, 0.12);
    holder.add(m);
    group.add(holder);
  }

  _addBanner(group) {
    const T = this.theme;
    const text = this.def.bannerText || this.name.toUpperCase();
    const tex = canvasTexture(256, 48, (ctx, w, h) => {
      ctx.fillStyle = T.bannerBg;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#ffd23f';
      ctx.fillRect(0, 0, w, 4);
      ctx.fillRect(0, h - 4, w, 4);
      ctx.fillStyle = T.bannerText;
      ctx.font = 'bold 26px Impact, "Arial Black", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, w / 2, h / 2 + 2);
    });
    const span = this.hw[0] * 2 + 5;
    const holder = new THREE.Group();
    holder.position.set(this.px[0], this.py[0], this.pz[0]);
    // Banner face looks back down the track so approaching karts read it.
    holder.rotation.y = Math.atan2(-this.tx[0], -this.tz[0]);
    const board = new THREE.Mesh(
      new THREE.PlaneGeometry(span, span * (48 / 256) * 1.1),
      new THREE.MeshBasicMaterial({ map: tex, side: THREE.FrontSide })
    );
    board.position.set(0, 9, 0);
    holder.add(board);
    // A second board facing the other way so the text never reads mirrored.
    const back = board.clone();
    back.rotation.y = Math.PI;
    back.position.set(0, 9, 0.02);
    holder.add(back);
    const postMat = new THREE.MeshBasicMaterial({ color: 0xffd23f });
    for (const s of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(1.1, 9, 1.1), postMat);
      post.position.set((s * span) / 2, 4.5, 0);
      holder.add(post);
    }
    group.add(holder);
  }

  _addStars() {
    const rng = makeRng(17);
    const pos = [];
    for (let k = 0; k < 420; k++) {
      const a = rng() * Math.PI * 2;
      const e = 0.06 + rng() * 1.3;
      pos.push(Math.cos(a) * Math.cos(e) * 780, Math.sin(e) * 780, Math.sin(a) * Math.cos(e) * 780);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    this.sky.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 4.5, fog: false, transparent: true, depthWrite: false })));
    const moon = new THREE.Mesh(new THREE.CircleGeometry(46, 24), new THREE.MeshBasicMaterial({ color: 0xfff6d5, fog: false, depthWrite: false }));
    moon.position.set(-380, 330, -520);
    moon.lookAt(0, 0, 0);
    this.sky.add(moon);
  }

  _addClouds(group) {
    const tex = canvasTexture(64, 32, (ctx, w, h) => {
      ctx.fillStyle = '#ffffff';
      for (const [x, y, r] of [[18, 20, 11], [32, 14, 14], [46, 20, 11], [30, 22, 12]]) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    });
    const rng = makeRng(99);
    for (let k = 0; k < 14; k++) {
      const a = rng() * Math.PI * 2;
      const r = 520 + rng() * 120;
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: this.theme.cloud ?? 0xffffff, fog: false, transparent: true, depthWrite: false }));
      s.scale.set(140 + rng() * 80, 70 + rng() * 40, 1);
      s.position.set(Math.cos(a) * r, 150 + rng() * 120, Math.sin(a) * r);
      // Clouds ride with the sky dome so they never get closer.
      this.sky.add(s);
    }
  }

  _clearings() {
    // The menu camera circles the start grid, so nothing tall goes there.
    const start = { ...this.at(1 - 14 / this.length, 0), r: 40 };
    return [start, ...(this.def.clearings || []).map((c) => ({ ...this.at(c.f, c.lat), r: c.r }))];
  }

  _addTrees(group, count, seed) {
    if (!count) return;
    const rng = makeRng(seed);
    const tex = canvasTexture(64, 96, (ctx) => {
      ctx.fillStyle = '#7a4b24';
      ctx.fillRect(28, 60, 8, 36);
      const leaf = this.theme.treeLeaf || (this.theme.treeTints ? ['#b8b8b8', '#dcdcdc', '#ffffff'] : ['#2b9a43', '#3fbf57', '#6fe07c']);
      ctx.fillStyle = leaf[0];
      ctx.beginPath(); ctx.arc(32, 38, 26, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = leaf[1];
      ctx.beginPath(); ctx.arc(26, 30, 17, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = leaf[2];
      ctx.beginPath(); ctx.arc(22, 24, 8, 0, Math.PI * 2); ctx.fill();
    });
    // Two crossed planes in one geometry.
    const w = 7;
    const h = 10;
    const pos = [
      -w / 2, 0, 0, w / 2, 0, 0, w / 2, h, 0, -w / 2, h, 0,
      0, 0, -w / 2, 0, 0, w / 2, 0, h, w / 2, 0, h, -w / 2,
    ];
    const uv = [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1];
    const idx = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    const mat = new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide });
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.frustumCulled = false;
    const tints = this.theme.treeTints || [0xffffff, 0xe6ffb0, 0xffe3a6, 0xbfffd0];
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const v = new THREE.Vector3();
    const sc = new THREE.Vector3();
    const col = new THREE.Color();
    const clear = this._clearings();
    let placed = 0;
    let tries = 0;
    while (placed < count && tries < count * 40) {
      tries++;
      const i = Math.floor(rng() * this.N);
      const side = rng() > 0.5 ? 1 : -1;
      const off = this.wallAt(i) + 3 + (rng() < 0.5 ? rng() * 9 : 6 + rng() * 70);
      const x = this.px[i] + this.nx[i] * off * side;
      const z = this.pz[i] + this.nz[i] * off * side;
      let ok = this.isClear(x, z, 2.5);
      for (const c of clear) if (Math.hypot(x - c.x, z - c.z) < c.r) ok = false;
      if (!ok) continue;
      const s = 0.8 + rng() * 0.9;
      e.set(0, rng() * Math.PI, 0);
      q.setFromEuler(e);
      v.set(x, this.terrainY(x, z) - 0.4, z);
      sc.set(s, s, s);
      m4.compose(v, q, sc);
      mesh.setMatrixAt(placed, m4);
      mesh.setColorAt(placed, col.set(tints[Math.floor(rng() * tints.length)]));
      placed++;
    }
    mesh.count = placed;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    group.add(mesh);
  }

  // Short posts just outside the wall, every few steps, so the road edge streaks past.
  _addPosts(group) {
    const gap = this.def.postGap ?? 12;
    const per = Math.max(1, Math.round(gap / this.ds));
    const count = Math.ceil(this.N / per) * 2;
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.7, 2.6, 0.7), new THREE.MeshBasicMaterial({ color: 0xffffff }), count);
    mesh.frustumCulled = false;
    const m4 = new THREE.Matrix4();
    const col = new THREE.Color();
    const cols = this.theme.postColors;
    let n = 0;
    for (let i = 0, k = 0; i < this.N && n < count; i += per, k++) {
      if (this.open[i] || this.bridge[i]) continue;
      for (const side of [-1, 1]) {
        if ((side < 0 ? this.gapL : this.gapR)[i]) continue;
        const lat = side * (this.wallAt(i) + 1.4);
        m4.makeTranslation(this.px[i] + this.nx[i] * lat, this.base[i] + side * this.wallAt(i) * this.bank[i] + 1.2, this.pz[i] + this.nz[i] * lat);
        mesh.setMatrixAt(n, m4);
        mesh.setColorAt(n, col.set(cols[(k + (side > 0 ? 1 : 0)) % cols.length]));
        n++;
      }
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    group.add(mesh);
  }

  _offBranches(x, z, margin = 6) {
    for (const B of this.branches) for (let k = 0; k < B.N; k += 3) if (Math.hypot(x - B.px[k], z - B.pz[k]) < B.wallAt(k) + margin) return false;
    return true;
  }

  /** A roadside billboard as a Group, ready for stand(). */
  makeSign(text, k = 0) {
    const long = text.length > 11;
    const tex = canvasTexture(long ? 192 : 128, 48, (ctx, w, h) => {
      ctx.fillStyle = k % 3 === 0 ? '#ffd23f' : k % 3 === 1 ? '#8e44ad' : '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#3d1a63';
      ctx.lineWidth = 5;
      ctx.strokeRect(2.5, 2.5, w - 5, h - 5);
      ctx.fillStyle = k % 3 === 0 ? '#3d1a63' : k % 3 === 1 ? '#ffffff' : '#8e44ad';
      let size = 26;
      do {
        ctx.font = `bold ${size}px Impact, "Arial Black", sans-serif`;
        size--;
      } while (size > 10 && ctx.measureText(text).width > w - 14);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, w / 2, h / 2 + 2);
    });
    const holder = new THREE.Group();
    const wide = long ? 13.5 : 9;
    const board = new THREE.Mesh(new THREE.PlaneGeometry(wide, 3.4), new THREE.MeshBasicMaterial({ map: tex }));
    board.position.y = 4.4;
    holder.add(board);
    for (const dx of [-wide * 0.4, wide * 0.4]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.4, 5.6, 0.4), new THREE.MeshBasicMaterial({ color: 0x444444 }));
      leg.position.set(dx, 1.8, -0.35);
      holder.add(leg);
    }
    return holder;
  }

  // Big signs beside the road, facing oncoming karts. def.signSpots gives exact places.
  _addSigns(group, texts) {
    const spots = this.def.signSpots;
    if (spots && spots.length) {
      spots.forEach((s, k) => {
        const i = Math.round(mod(s.f, 1) * this.N) % this.N;
        const side = s.side || (k % 2 ? 1 : -1);
        group.add(this.stand(this.makeSign(s.text, k), s.f, side * (this.wallAt(i) + 5), -side * 0.35));
      });
      return;
    }
    if (!texts.length) return;
    const every = this.def.signEvery ?? 150;
    const per = Math.round(every / this.ds);
    let k = 0;
    for (let i = Math.round(per / 2); i < this.N; i += per, k++) {
      const side = k % 2 ? 1 : -1;
      const lat = side * (this.wallAt(i) + 5);
      const p = this.at(i / this.N, lat);
      if (this._clearings().some((c) => Math.hypot(p.x - c.x, p.z - c.z) < c.r) || !this._offBranches(p.x, p.z)) continue;
      group.add(this.stand(this.makeSign(texts[k % texts.length], k), i / this.N, lat, -side * 0.35));
    }
  }
}
