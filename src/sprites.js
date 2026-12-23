// Racers are drawn as flat sprites that turn as you circle them, like the original game.
// Instead of hand-drawing every angle, a small 3D model of each racer is rendered once at
// startup from 16 angles into a sprite sheet, then shown as a billboard in the race.
import * as THREE from 'three';
import { TAU, wrapAngle, makeRng } from './util.js';
import { SURFACES } from './surfaces.js';

const PITCH = (20 * Math.PI) / 180;
const VIEW_HALF = 2.7; // half height of the baked view, in world units
const LOOK_Y = 1.2;

export class SpriteBaker {
  constructor({ size = 64, frames = 16, cols = 4 } = {}) {
    this.size = size;
    this.frames = frames;
    this.cols = cols;
    this.rows = Math.ceil(frames / cols);
    this.gl = new THREE.WebGLRenderer({ alpha: true, antialias: false, preserveDrawingBuffer: true });
    this.gl.setPixelRatio(1);
    this.gl.setSize(size, size, false);
    this.gl.setClearColor(0x000000, 0);
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.AmbientLight(0xffffff, 2.3));
    const sun = new THREE.DirectionalLight(0xffffff, 1.5);
    sun.position.set(3, 6, 5);
    this.scene.add(sun);
    const h = VIEW_HALF;
    this.cam = new THREE.OrthographicCamera(-h, h, h, -h, 0.1, 60);
    this.cam.position.set(0, LOOK_Y + 14 * Math.sin(PITCH), 14 * Math.cos(PITCH));
    this.cam.lookAt(0, LOOK_Y, 0);
  }

  /** factory(THREE) returns a Group facing -Z (the front of the kart points toward -Z). */
  bake(factory) {
    const model = factory(THREE);
    this.scene.add(model);
    const canvas = document.createElement('canvas');
    canvas.width = this.cols * this.size;
    canvas.height = this.rows * this.size;
    const ctx = canvas.getContext('2d');
    for (let f = 0; f < this.frames; f++) {
      model.rotation.y = (f * TAU) / this.frames;
      this.gl.render(this.scene, this.cam);
      ctx.drawImage(this.gl.domElement, (f % this.cols) * this.size, Math.floor(f / this.cols) * this.size);
    }
    this.scene.remove(model);
    model.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    return {
      canvas,
      texture,
      frames: this.frames,
      cols: this.cols,
      rows: this.rows,
      size: this.size,
      // A copy of one frame, for menus. Frame 0 is the back view, frame 8 the front.
      frameCanvas: (i) => {
        const c = document.createElement('canvas');
        c.width = c.height = this.size;
        c.getContext('2d').drawImage(canvas, (i % this.cols) * this.size, Math.floor(i / this.cols) * this.size, this.size, this.size, 0, 0, this.size, this.size);
        return c;
      },
    };
  }

  dispose() {
    this.gl.dispose();
    if (this.gl.forceContextLoss) this.gl.forceContextLoss();
  }
}

export class KartSprite {
  constructor(atlas) {
    this.atlas = atlas;
    this.tex = atlas.texture.clone();
    this.tex.needsUpdate = true;
    this.tex.repeat.set(1 / atlas.cols, 1 / atlas.rows);
    const size = VIEW_HALF * 2;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size),
      new THREE.MeshBasicMaterial({ map: this.tex, alphaTest: 0.5, side: THREE.DoubleSide })
    );
    this.mesh.frustumCulled = false;
    this.yOff = LOOK_Y * Math.cos(PITCH);
    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(1, 14),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false, fog: false })
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.scale.set(1.45, 1.9, 1);
    this.shadow.renderOrder = 1;
  }

  addTo(scene) {
    scene.add(this.mesh);
    scene.add(this.shadow);
  }

  removeFrom(scene) {
    scene.remove(this.mesh);
    scene.remove(this.shadow);
  }

  /** groundY is the road height under the kart, for the shadow. roll tilts it on banked road. */
  update(kart, camPos, groundY = 0, roll = 0, tint = null) {
    const a = this.atlas;
    const dx = kart.x - camPos.x;
    const dz = kart.z - camPos.z;
    const phi = Math.atan2(-dx, -dz);
    const rel = wrapAngle(kart.psi + (kart.spinAng || 0) + (kart.trickA || 0) - phi);
    let f = Math.round(rel / (TAU / a.frames));
    f = ((f % a.frames) + a.frames) % a.frames;
    const col = f % a.cols;
    const row = Math.floor(f / a.cols);
    this.tex.offset.set(col / a.cols, 1 - (row + 1) / a.rows);
    const flat = kart.flatT > 0 ? 0.42 : 1;
    const big = (this.size ?? 1) * (kart.outT > 0 ? 0.82 : 1);
    this.mesh.scale.set((flat < 1 ? 1.25 : 1) * big, flat * big, 1);
    this.mesh.position.set(kart.x, kart.y + kart.hopY + this.yOff * big - (1 - flat) * VIEW_HALF * 0.78, kart.z);
    // Blink while recovering from a hit, gold while the Golden Hippo is active.
    const blink = kart.invulnT > 0 && !(kart.goldenT > 0) && Math.floor(performance.now() / 70) % 2 === 0;
    this.mesh.visible = !blink;
    this.mesh.material.color.set(kart.goldenT > 0 ? 0xffe27a : tint ?? 0xffffff);
    if (kart.outT > 0) this.mesh.material.color.multiplyScalar(0.55);
    if (this.ghost) { this.mesh.material.opacity = 0.45; this.mesh.material.color.set(0xbfe4ff); }
    this.mesh.rotation.y = Math.atan2(camPos.x - kart.x, camPos.z - kart.z);
    this.mesh.rotation.z = kart.air ? 0 : roll;
    this.shadow.visible = !(kart.falling > 0);
    this.shadow.position.set(kart.x, groundY + 0.14, kart.z);
    const s = Math.max(0.45, 1 - (kart.hopY + kart.y - groundY) * 0.12);
    this.shadow.scale.set(1.45 * s, 1.9 * s, 1);
    this.shadow.rotation.z = kart.psi;
  }
}

// Drift sparks and boost flames, as a small pool of colored points.
export class Sparks {
  constructor(max = 140) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.floor = new Float32Array(max);
    this.next = 0;
    this.acc = 0;
    this.rng = makeRng(31);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.points = new THREE.Points(
      g,
      new THREE.PointsMaterial({ size: 5, sizeAttenuation: false, vertexColors: true, fog: false, depthWrite: false })
    );
    this.points.frustumCulled = false;
    for (let i = 0; i < max; i++) this.pos[i * 3 + 1] = -900;
  }

  addTo(scene) {
    scene.add(this.points);
  }

  _spawn(x, y, z, vx, vy, vz, r, g, b, floor = 0) {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.col.set([r, g, b], i * 3);
    this.life[i] = 0.35 + this.rng() * 0.15;
    this.floor[i] = floor + 0.1;
  }

  /** Dust behind every kart near the player on loose ground, or a burst on landing. */
  dust(dt, karts, player) {
    const r = this.rng;
    for (const k of karts) {
      if (k.air || k.falling > 0) continue;
      const c = SURFACES[k.offroad ? 'grass' : k.surface]?.dust;
      if (!c || Math.abs(k.spd) < 10 * k.S) continue;
      if (Math.abs(k.x - player.x) + Math.abs(k.z - player.z) > 70) continue;
      if (r() > dt * (k.isPlayer ? 34 : 14)) continue;
      const side = r() > 0.5 ? 1 : -1;
      const sh = 0.85 + r() * 0.2;
      this._spawn(
        k.x + Math.sin(k.psi) * 1.6 + Math.cos(k.psi) * 0.9 * side, k.y + 0.3, k.z + Math.cos(k.psi) * 1.6 - Math.sin(k.psi) * 0.9 * side,
        (r() - 0.5) * 6, 3 + r() * 4, (r() - 0.5) * 6, c[0] * sh, c[1] * sh, c[2] * sh, k.y
      );
    }
  }

  burst(kart, n, color) {
    const r = this.rng;
    for (let i = 0; i < n; i++) {
      const a = r() * TAU;
      this._spawn(kart.x + Math.cos(a), kart.y + 0.3, kart.z + Math.sin(a), Math.cos(a) * 7, 3 + r() * 4, Math.sin(a) * 7, color[0], color[1], color[2], kart.y);
    }
  }

  update(dt, kart) {
    const r = this.rng;
    if (kart && (kart.drifting || kart.boostT > 0)) {
      this.acc += dt * 70;
      while (this.acc >= 1) {
        this.acc -= 1;
        const side = r() > 0.5 ? 1 : -1;
        const bx = Math.sin(kart.psi) * 1.5 + Math.cos(kart.psi) * 0.85 * side;
        const bz = Math.cos(kart.psi) * 1.5 - Math.sin(kart.psi) * 0.85 * side;
        let c = [1, 0.95, 0.6];
        if (kart.boostT > 0) c = [1, 0.55, 0.12];
        else if (kart.driftTier === 1) c = [0.3, 0.65, 1];
        else if (kart.driftTier === 2) c = [1, 0.55, 0.12];
        else if (kart.driftTier >= 3) c = [0.85, 0.35, 1];
        this._spawn(kart.x + bx, kart.y + 0.35 + kart.hopY, kart.z + bz, (r() - 0.5) * 5 + Math.cos(kart.psi) * side * 2, 2 + r() * 3, (r() - 0.5) * 5 - Math.sin(kart.psi) * side * 2, c[0], c[1], c[2], kart.y);
      }
    }
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) {
        this.pos[i * 3 + 1] = -900;
        continue;
      }
      this.life[i] -= dt;
      this.vel[i * 3 + 1] -= 14 * dt;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.pos[i * 3 + 1] < this.floor[i]) this.pos[i * 3 + 1] = this.floor[i];
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.color.needsUpdate = true;
  }
}
