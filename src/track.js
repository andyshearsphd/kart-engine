// Track: a closed centerline path with a width. Everything else (road mesh, walls,
// props, start grid, progress and lap tracking) is derived from the path data.
import * as THREE from 'three';
import { canvasTexture, clamp, makeRng } from './util.js';

const DEFAULT_THEME = {
  fog: 0xcfe8ff,
  fogNear: 90,
  fogFar: 430,
  skyTop: '#2f86ff',
  skyBottom: '#cfe8ff',
  road: '#8f9bab',
  roadLine: '#fdfdfd',
  centerLine: '#ffd23f',
  curbA: '#e53935',
  curbB: '#ffffff',
  wallA: '#8e44ad',
  wallB: '#ffffff',
  grassA: '#58d65f',
  grassB: '#4cc653',
  bannerBg: '#8e44ad',
  bannerText: '#ffffff',
};

export class Track {
  /**
   * def = {
   *   name, points: [[x, z], ...] (closed loop, in order of travel),
   *   halfWidth (units), laps, samples, seed, trees, bannerText, theme: {...}
   * }
   */
  constructor(def) {
    this.def = def;
    this.name = def.name || 'Track';
    this.halfW = def.halfWidth ?? 8;
    this.curbW = 1.4;
    this.shoulder = 4.5; // grass between curb and wall
    this.wallLat = this.halfW + this.curbW + this.shoulder;
    this.laps = def.laps ?? 3;
    this.theme = { ...DEFAULT_THEME, ...(def.theme || {}) };
    this._sample(def);
  }

  _sample(def) {
    const pts = def.points.map((p) => new THREE.Vector3(p[0], 0, p[1]));
    const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
    const N = def.samples ?? 720;
    const sp = curve.getSpacedPoints(N); // N + 1 points, last equals first
    this.N = N;
    this.px = new Float32Array(N);
    this.pz = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      this.px[i] = sp[i].x;
      this.pz[i] = sp[i].z;
    }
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
      const a = (i - 1 + N) % N;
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
    // Bounds for the minimap.
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < N; i++) {
      minX = Math.min(minX, this.px[i]);
      maxX = Math.max(maxX, this.px[i]);
      minZ = Math.min(minZ, this.pz[i]);
      maxZ = Math.max(maxZ, this.pz[i]);
    }
    this.bounds = { minX, maxX, minZ, maxZ };
  }

  // Nearest point on the centerline. hint = previous index (fast local search).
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
    const frac = clamp(along / this.ds, -0.5, 0.5);
    let s = (i + frac) / N;
    s = ((s % 1) + 1) % 1;
    return { i, lat, s };
  }

  yawAt(i) {
    i = ((i % this.N) + this.N) % this.N;
    return Math.atan2(-this.tx[i], -this.tz[i]);
  }

  // Start grid slot k (0 is pole position). Row spacing and stagger like the original.
  gridSlot(k) {
    const row = Math.floor(k / 2);
    const side = k % 2 === 0 ? -1 : 1;
    const back = 7 + row * 6.5 + (side > 0 ? 3 : 0);
    const i = (Math.round(-back / this.ds) + this.N * 4) % this.N;
    const lat = side * (this.halfW * 0.38);
    return {
      x: this.px[i] + this.nx[i] * lat,
      z: this.pz[i] + this.nz[i] * lat,
      yaw: this.yawAt(i),
    };
  }

  // Angle (radians) the path turns between sample i and `ahead` units further on.
  turnAhead(i, ahead) {
    const k = Math.max(1, Math.round(ahead / this.ds));
    const j = (i + k) % this.N;
    const dot = clamp(this.tx[i] * this.tx[j] + this.tz[i] * this.tz[j], -1, 1);
    return Math.acos(dot);
  }

  // ---------- scene building ----------

  buildScene(scene) {
    const T = this.theme;
    const group = new THREE.Group();
    scene.add(group);
    scene.fog = new THREE.Fog(T.fog, T.fogNear, T.fogFar);
    scene.background = new THREE.Color(T.fog);

    // Sky dome with a vertical gradient. It follows the camera (updateSky).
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
    this._addClouds(group);

    // Ground.
    const grassTex = canvasTexture(
      32, 32,
      (ctx, w, h) => {
        const rng = makeRng(7);
        ctx.fillStyle = T.grassA;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = T.grassB;
        ctx.fillRect(0, 0, w / 2, h / 2);
        ctx.fillRect(w / 2, h / 2, w / 2, h / 2);
        for (let k = 0; k < 40; k++) {
          ctx.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(0,60,0,0.10)';
          ctx.fillRect(Math.floor(rng() * w), Math.floor(rng() * h), 2, 2);
        }
      },
      { repeat: true }
    );
    grassTex.repeat.set(2400 / 14, 2400 / 14);
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(2400, 2400),
      new THREE.MeshBasicMaterial({ map: grassTex })
    );
    ground.rotation.x = -Math.PI / 2;
    group.add(ground);

    // Road, curbs, walls.
    const roadTex = canvasTexture(
      64, 64,
      (ctx, w, h) => {
        const rng = makeRng(11);
        ctx.fillStyle = T.road;
        ctx.fillRect(0, 0, w, h);
        for (let k = 0; k < 220; k++) {
          ctx.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.09)' : 'rgba(0,0,0,0.09)';
          ctx.fillRect(Math.floor(rng() * w), Math.floor(rng() * h), 2, 2);
        }
        ctx.fillStyle = T.roadLine;
        ctx.fillRect(3, 0, 3, h);
        ctx.fillRect(w - 6, 0, 3, h);
        ctx.fillStyle = T.centerLine;
        ctx.fillRect(w / 2 - 1, 0, 2, h / 2);
        // faint seams across the road give the eye something to count at speed
        ctx.fillStyle = 'rgba(0,0,0,0.16)';
        ctx.fillRect(7, 0, w - 14, 2);
        ctx.fillRect(7, h / 2, w - 14, 2);
      },
      { repeat: true }
    );
    this._addRibbon(group, -this.halfW, this.halfW, 0.06, 16, 1, new THREE.MeshBasicMaterial({ map: roadTex, side: THREE.DoubleSide }));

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
    const curbMat = new THREE.MeshBasicMaterial({ map: curbTex, side: THREE.DoubleSide });
    this._addRibbon(group, -this.halfW - this.curbW, -this.halfW, 0.08, 4, 1, curbMat);
    this._addRibbon(group, this.halfW, this.halfW + this.curbW, 0.08, 4, 1, curbMat);

    const wallTex = canvasTexture(
      16, 16,
      (ctx, w, h) => {
        ctx.fillStyle = T.wallA;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = T.wallB;
        ctx.fillRect(0, h / 2, w, h / 2);
      },
      { repeat: true, nearest: true }
    );
    const wallMat = new THREE.MeshBasicMaterial({ map: wallTex, side: THREE.DoubleSide });
    this._addWall(group, -this.wallLat, 1.6, wallMat);
    this._addWall(group, this.wallLat, 1.6, wallMat);

    this._addStartLine(group);
    this._addBanner(group);
    this._addTrees(group, this.def.trees ?? 200, this.def.seed ?? 5);
    if (this.def.posts !== false) this._addPosts(group);
    this._addSigns(group, this.def.signs || ['MUNCIE', 'GO!', 'SOAPBOX RUN']);
    return group;
  }

  updateSky(camPos) {
    if (this.sky) this.sky.position.copy(camPos);
  }

  _addRibbon(group, a, b, y, tile, uRepeat, material) {
    const { N, px, pz, nx, nz, ds } = this;
    const pos = [];
    const uv = [];
    const idx = [];
    for (let i = 0; i <= N; i++) {
      const j = i % N;
      const v = (i * ds) / tile;
      pos.push(px[j] + nx[j] * a, y, pz[j] + nz[j] * a);
      uv.push(0, v);
      pos.push(px[j] + nx[j] * b, y, pz[j] + nz[j] * b);
      uv.push(uRepeat, v);
    }
    for (let i = 0; i < N; i++) {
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

  _addWall(group, lat, height, material) {
    const { N, px, pz, nx, nz, ds } = this;
    const pos = [];
    const uv = [];
    const idx = [];
    for (let i = 0; i <= N; i++) {
      const j = i % N;
      const v = (i * ds) / 3;
      pos.push(px[j] + nx[j] * lat, 0, pz[j] + nz[j] * lat);
      uv.push(0, v);
      pos.push(px[j] + nx[j] * lat, height, pz[j] + nz[j] * lat);
      uv.push(1, v);
    }
    for (let i = 0; i < N; i++) {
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
    const w = this.halfW * 2;
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, 2.4),
      new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide })
    );
    m.rotation.x = -Math.PI / 2;
    // The holder turns the plane so its width runs across the track.
    const holder = new THREE.Group();
    holder.position.set(this.px[0], 0.1, this.pz[0]);
    holder.rotation.y = Math.atan2(-this.tx[0], -this.tz[0]);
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
    const span = this.halfW * 2 + 5;
    const holder = new THREE.Group();
    holder.position.set(this.px[0], 0, this.pz[0]);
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
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, fog: false, transparent: true, depthWrite: false }));
      s.scale.set(140 + rng() * 80, 70 + rng() * 40, 1);
      s.position.set(Math.cos(a) * r, 150 + rng() * 120, Math.sin(a) * r);
      // Clouds ride with the sky dome so they never get closer.
      this.sky.add(s);
    }
  }

  _addTrees(group, count, seed) {
    const rng = makeRng(seed);
    const tex = canvasTexture(64, 96, (ctx) => {
      ctx.fillStyle = '#7a4b24';
      ctx.fillRect(28, 60, 8, 36);
      ctx.fillStyle = '#2b9a43';
      ctx.beginPath(); ctx.arc(32, 38, 26, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#3fbf57';
      ctx.beginPath(); ctx.arc(26, 30, 17, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#6fe07c';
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
    const tints = [0xffffff, 0xe6ffb0, 0xffe3a6, 0xbfffd0];
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const v = new THREE.Vector3();
    const sc = new THREE.Vector3();
    const col = new THREE.Color();
    const minClear = this.wallLat + 2.5;
    let placed = 0;
    let tries = 0;
    while (placed < count && tries < count * 40) {
      tries++;
      const i = Math.floor(rng() * this.N);
      const side = rng() > 0.5 ? 1 : -1;
      const off = this.wallLat + 3 + (rng() < 0.5 ? rng() * 9 : 6 + rng() * 70);
      const x = this.px[i] + this.nx[i] * off * side;
      const z = this.pz[i] + this.nz[i] * off * side;
      let ok = true;
      for (let k = 0; k < this.N; k += 3) {
        const dx = x - this.px[k];
        const dz = z - this.pz[k];
        if (dx * dx + dz * dz < minClear * minClear) { ok = false; break; }
      }
      if (!ok) continue;
      const s = 0.8 + rng() * 0.9;
      e.set(0, rng() * Math.PI, 0);
      q.setFromEuler(e);
      v.set(x, 0, z);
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
    const count = Math.floor(this.N / per) * 2;
    const mesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.7, 2.6, 0.7),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
      count
    );
    mesh.frustumCulled = false;
    const m4 = new THREE.Matrix4();
    const col = new THREE.Color();
    const cols = [0xffd23f, 0xffffff, 0x8e44ad];
    let n = 0;
    for (let i = 0, k = 0; i < this.N && n < count; i += per, k++) {
      for (const side of [-1, 1]) {
        const lat = side * (this.wallLat + 1.4);
        m4.makeTranslation(this.px[i] + this.nx[i] * lat, 1.3, this.pz[i] + this.nz[i] * lat);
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

  // Big signs beside the road, facing oncoming karts.
  _addSigns(group, texts) {
    if (!texts.length) return;
    const every = this.def.signEvery ?? 150;
    const per = Math.round(every / this.ds);
    let k = 0;
    for (let i = Math.round(per / 2); i < this.N; i += per, k++) {
      const side = k % 2 ? 1 : -1;
      const text = texts[k % texts.length];
      const tex = canvasTexture(128, 48, (ctx, w, h) => {
        ctx.fillStyle = k % 3 === 0 ? '#ffd23f' : k % 3 === 1 ? '#8e44ad' : '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#3d1a63';
        ctx.lineWidth = 5;
        ctx.strokeRect(2.5, 2.5, w - 5, h - 5);
        ctx.fillStyle = k % 3 === 0 ? '#3d1a63' : k % 3 === 1 ? '#ffffff' : '#8e44ad';
        ctx.font = 'bold 26px Impact, "Arial Black", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, w / 2, h / 2 + 2);
      });
      const lat = side * (this.wallLat + 5);
      const holder = new THREE.Group();
      holder.position.set(this.px[i] + this.nx[i] * lat, 0, this.pz[i] + this.nz[i] * lat);
      holder.rotation.y = Math.atan2(-this.tx[i], -this.tz[i]) - side * 0.35;
      const board = new THREE.Mesh(new THREE.PlaneGeometry(9, 3.4), new THREE.MeshBasicMaterial({ map: tex }));
      board.position.y = 4.4;
      holder.add(board);
      for (const dx of [-3.6, 3.6]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.4, 4.6, 0.4), new THREE.MeshBasicMaterial({ color: 0x444444 }));
        leg.position.set(dx, 2.3, -0.1);
        holder.add(leg);
      }
      group.add(holder);
    }
  }

  // Points for a minimap, every `step` samples.
  mapPoints(step = 8) {
    const out = [];
    for (let i = 0; i < this.N; i += step) out.push([this.px[i], this.pz[i]]);
    return out;
  }
}
