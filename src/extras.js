// Race rules that plug into a Race: a ghost to chase, and potholes to fill.
import * as THREE from 'three';
import { Kart } from './physics.js';
import { KartSprite } from './sprites.js';
import { canvasTexture, lerp, mod, wrapAngle } from './util.js';

const RATE = 0.1; // seconds between samples
const FIELDS = 4;

/** Records where a kart goes, small enough to keep in localStorage. */
export class Recorder {
  constructor() {
    this.data = [];
    this.next = 0;
  }

  sample(kart, time) {
    if (time < this.next) return;
    this.next += RATE;
    this.data.push(Math.round(kart.x * 10), Math.round(kart.y * 10), Math.round(kart.z * 10), Math.round((kart.psi + (kart.trickA || 0)) * 50));
  }
}

/** Plays a recording back as a see-through kart. */
export class Ghost {
  constructor(data, atlas, scene, cls = 'medium') {
    this.data = data;
    this.n = Math.floor(data.length / FIELDS);
    this.kart = new Kart({ id: 'ghost', name: 'Ghost', cls });
    this.sprite = new KartSprite(atlas);
    this.sprite.ghost = true;
    this.sprite.mesh.material.transparent = true;
    this.sprite.mesh.material.depthWrite = false;
    this.sprite.mesh.material.alphaTest = 0.1;
    this.sprite.addTo(scene);
    this.sprite.shadow.visible = false;
  }

  update(time, camPos) {
    const f = Math.max(0, Math.min(this.n - 1.001, time / RATE));
    const i = Math.floor(f);
    const t = f - i;
    const D = this.data;
    const k = this.kart;
    const a = i * FIELDS;
    const b = a + FIELDS;
    k.x = lerp(D[a], D[b], t) / 10;
    k.y = lerp(D[a + 1], D[b + 1], t) / 10;
    k.z = lerp(D[a + 2], D[b + 2], t) / 10;
    k.psi = (D[a + 3] + wrapAngle((D[b + 3] - D[a + 3]) / 50) * 50 * t) / 50;
    this.sprite.update(k, camPos, k.y);
    this.sprite.shadow.visible = false;
    if (time / RATE >= this.n) this.sprite.mesh.visible = false;
  }
}

/** Where the eight potholes are on a track. Same every time, so filled ones stay filled. */
export function potholeSpots(track, n = 8) {
  if (track.def.potholes) return track.def.potholes;
  const out = [];
  for (let k = 0; k < n; k++) {
    let f = (k + 0.55) / n;
    for (let q = 0; q < 12 && (track.nearRamp(Math.round(f * track.N) % track.N, 30, 60) || Math.min(f, 1 - f) * track.length < 40); q++) f = mod(f + 0.008, 1);
    out.push({ f, lat: [0.5, -0.45, 0.1, 0.62, -0.62, 0.3, -0.2, 0.55][k % 8] });
  }
  return out;
}

export class Potholes {
  /** filled: array of true or false. live: drive over one to fill it. */
  constructor(race, filled = [], live = false) {
    this.race = race;
    this.live = live;
    const tr = race.track;
    const tex = (patched) => canvasTexture(64, 64, (c) => {
      c.clearRect(0, 0, 64, 64);
      if (patched) {
        c.fillStyle = '#3a3d4a';
        c.beginPath(); c.roundRect(6, 8, 52, 48, 8); c.fill();
        c.strokeStyle = '#22242e'; c.lineWidth = 4; c.stroke();
        c.fillStyle = 'rgba(255,255,255,0.12)';
        for (let k = 0; k < 40; k++) c.fillRect((k * 23) % 46 + 9, (k * 31) % 40 + 12, 2, 2);
      } else {
        c.strokeStyle = 'rgba(30,20,35,0.75)'; c.lineWidth = 2.5;
        for (let k = 0; k < 9; k++) { const a = k * 0.7; c.beginPath(); c.moveTo(32 + Math.cos(a) * 12, 32 + Math.sin(a) * 10); c.lineTo(32 + Math.cos(a + 0.2) * 22, 32 + Math.sin(a + 0.2) * 20); c.lineTo(32 + Math.cos(a) * 31, 32 + Math.sin(a) * 29); c.stroke(); }
        c.fillStyle = '#5b4a3f'; c.beginPath(); c.ellipse(32, 32, 19, 16, 0.3, 0, 7); c.fill();
        c.fillStyle = '#2a1d24'; c.beginPath(); c.ellipse(32, 33, 14, 11, 0.3, 0, 7); c.fill();
      }
    }, {});
    const mat = (t) => new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    this.open = mat(tex(false));
    this.done = mat(tex(true));
    const geo = new THREE.PlaneGeometry(4, 4);
    geo.rotateX(-Math.PI / 2);
    const flag = new THREE.SpriteMaterial({ map: canvasTexture(64, 64, (c) => {
      c.fillStyle = '#ffd23f'; c.strokeStyle = '#2b1245'; c.lineWidth = 5;
      c.beginPath(); c.moveTo(32, 5); c.lineTo(59, 32); c.lineTo(32, 59); c.lineTo(5, 32); c.closePath(); c.fill(); c.stroke();
      c.fillStyle = '#2b1245'; c.beginPath(); c.moveTo(32, 47); c.lineTo(20, 31); c.lineTo(28, 31); c.lineTo(28, 17); c.lineTo(36, 17); c.lineTo(36, 31); c.lineTo(44, 31); c.closePath(); c.fill();
    }, {}), transparent: true, depthWrite: false });
    this.list = potholeSpots(tr).map(({ f, lat }, k) => {
      const l = lat * tr.hw[tr.at(f).i];
      const p = tr.at(f, l);
      const mesh = new THREE.Mesh(geo, filled[k] ? this.done : this.open);
      tr.pose(mesh, p.i, l, 0.1);
      race.scene.add(mesh);
      let sign = null;
      if (live && !filled[k]) { sign = new THREE.Sprite(flag); sign.scale.set(2.4, 2.4, 1); race.scene.add(sign); }
      return { ...p, mesh, sign, filled: !!filled[k] };
    });
    this.t = 0;
  }

  get count() { return this.list.filter((h) => h.filled).length; }
  get flags() { return this.list.map((h) => h.filled); }

  update(dt) {
    if (!this.live) return;
    this.t += dt;
    const k = this.race.player;
    for (const h of this.list) {
      if (h.filled) continue;
      h.sign.position.set(h.x, h.y + 4.2 + Math.sin(this.t * 5) * 0.4, h.z);
      if (k.finished || Math.hypot(k.x - h.x, k.z - h.z) > 3.1 || Math.abs(k.y - h.y) > 2) continue;
      h.filled = true;
      h.mesh.material = this.done;
      this.race.scene.remove(h.sign);
      this.race.events.push({ type: 'fill', n: this.count, of: this.list.length });
    }
  }
}
