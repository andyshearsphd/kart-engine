// Items: item boxes, things to throw and drop, boost pads, coins and road hazards.
// Everything is drawn from small canvas pictures, so there are no image files.
//
// Hold one item at a time. Press the item button to use it. Hold BRAKE while pressing to
// throw or drop it backward.
//   jar      Fruit Jar: thrown forward, bounces off the walls, spins out the first kart it hits.
//   jar3     Triple Jars: three jars orbit you as a shield, then fire one at a time.
//   notice   Eviction Notice: homes in on the kart ahead and flattens it.
//   pothole  Pothole: dropped behind you, spins out a kart that drives in.
//   boost    Soapbox Boost: a short burst of speed.
//   boost3   Triple Boost: three boosts, one at a time.
//   honk     Honk: shoves nearby karts and wipes out nearby throws and potholes.
//   golden   Golden Hippo: unlimited boosts for a few seconds.
//   bill     Sewer Bill: flies to whoever is in first, spins them out and collects their coins.
//   outage   Power Outage: everyone ahead of you slows down for a few seconds.
//   scratch  Scratch-Off: a gamble. Coins, a boost, the Golden Hippo, or nothing at all.
//   barrels  Orange Barrels: a row of three dropped across the road behind you.
import * as THREE from 'three';
import { clamp, lerp, mod, makeRng, canvasTexture } from './util.js';

export const ITEM_LABEL = {
  jar: 'Fruit Jar',
  jar3: 'Triple Jars',
  notice: 'Eviction Notice',
  pothole: 'Pothole',
  boost: 'Soapbox Boost',
  boost3: 'Triple Boost',
  honk: 'Honk',
  golden: 'Golden Hippo',
  bill: 'Sewer Bill',
  outage: 'Power Outage',
  scratch: 'Scratch-Off',
  barrels: 'Orange Barrels',
};
export const ITEM_NAMES = Object.keys(ITEM_LABEL);

// Odds for first place and last place. Everyone in between gets a blend of the two.
const ODDS_FIRST = { jar: 28, jar3: 8, notice: 0, pothole: 22, boost: 18, boost3: 0, honk: 13, golden: 0, bill: 0, outage: 0, scratch: 14, barrels: 20 };
const ODDS_LAST = { jar: 6, jar3: 10, notice: 24, pothole: 2, boost: 12, boost3: 20, honk: 8, golden: 14, bill: 9, outage: 9, scratch: 9, barrels: 2 };

// ---------- pictures ----------

/** Draws an item picture into a 2d context, filling a size x size square. */
export function drawItemIcon(ctx, name, size = 64) {
  const s = size / 64;
  ctx.save();
  ctx.scale(s, s);
  ctx.clearRect(0, 0, 64, 64);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const outline = '#2b1245';
  const jar = (cx, cy, k = 1) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(k, k);
    ctx.fillStyle = '#d9f1ff';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(-13, -14, 26, 32, 7);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#e63946';
    ctx.beginPath();
    ctx.arc(-4, 6, 6.5, 0, 7);
    ctx.arc(5, 8, 6.5, 0, 7);
    ctx.arc(0, 0, 6.5, 0, 7);
    ctx.fill();
    ctx.fillStyle = '#ffd23f';
    ctx.fillRect(-11, -22, 22, 9);
    ctx.strokeRect(-11, -22, 22, 9);
    ctx.restore();
  };
  switch (name) {
    case 'jar':
      jar(32, 34, 1.15);
      break;
    case 'jar3':
      jar(18, 40, 0.7);
      jar(46, 40, 0.7);
      jar(32, 26, 0.7);
      break;
    case 'notice': {
      ctx.fillStyle = '#fff8e0';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(12, 6, 40, 52, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#b8a98a';
      for (let y = 30; y < 50; y += 6) ctx.fillRect(18, y, 28, 2.5);
      ctx.fillStyle = '#d62839';
      ctx.fillRect(18, 13, 28, 11);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 9px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('EVICT', 32, 22);
      break;
    }
    case 'pothole':
      ctx.fillStyle = '#6b5b4b';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(32, 38, 26, 15, 0, 0, 7);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#1c1426';
      ctx.beginPath();
      ctx.ellipse(32, 38, 18, 9, 0, 0, 7);
      ctx.fill();
      ctx.fillStyle = '#ffd23f';
      ctx.fillRect(28, 8, 8, 14);
      ctx.fillRect(28, 25, 8, 6);
      break;
    case 'boost':
    case 'boost3': {
      const arrow = (cx, cy, k) => {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(k, k);
        ctx.fillStyle = '#ffd23f';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(0, -24);
        ctx.lineTo(20, 2);
        ctx.lineTo(8, 2);
        ctx.lineTo(8, 22);
        ctx.lineTo(-8, 22);
        ctx.lineTo(-8, 2);
        ctx.lineTo(-20, 2);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      };
      if (name === 'boost') {
        arrow(32, 34, 1.05);
      } else {
        arrow(32, 38, 0.6);
        arrow(32, 28, 0.6);
        arrow(32, 18, 0.6);
      }
      break;
    }
    case 'honk':
      ctx.fillStyle = '#ff9f1c';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(8, 26);
      ctx.lineTo(24, 26);
      ctx.lineTo(48, 10);
      ctx.lineTo(48, 54);
      ctx.lineTo(24, 38);
      ctx.lineTo(8, 38);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#ffd23f';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(50, 32, 8, -1, 1);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(50, 32, 15, -1, 1);
      ctx.stroke();
      break;
    case 'golden':
      ctx.fillStyle = '#ffd23f';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(32, 34, 24, 0, 7);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(18, 14, 7, 0, 7);
      ctx.arc(46, 14, 7, 0, 7);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fff3b0';
      ctx.beginPath();
      ctx.ellipse(32, 42, 15, 10, 0, 0, 7);
      ctx.fill();
      ctx.fillStyle = outline;
      ctx.beginPath();
      ctx.arc(24, 30, 3, 0, 7);
      ctx.arc(40, 30, 3, 0, 7);
      ctx.arc(27, 42, 2, 0, 7);
      ctx.arc(37, 42, 2, 0, 7);
      ctx.fill();
      break;
    case 'bill':
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(8, 10, 48, 44, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#2e7dd1';
      ctx.fillRect(10, 12, 44, 9);
      ctx.beginPath();
      ctx.moveTo(24, 25);
      ctx.bezierCurveTo(36, 38, 34, 50, 24, 50);
      ctx.bezierCurveTo(14, 50, 12, 38, 24, 25);
      ctx.fill();
      ctx.fillStyle = '#d62839';
      ctx.font = 'bold 22px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('$', 44, 46);
      break;
    case 'outage':
      ctx.fillStyle = '#26345e';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(32, 26, 19, 0, 7);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#9aa3b8';
      ctx.fillRect(24, 44, 16, 13);
      ctx.strokeRect(24, 44, 16, 13);
      ctx.fillStyle = '#ffd23f';
      ctx.beginPath();
      ctx.moveTo(36, 8); ctx.lineTo(22, 29); ctx.lineTo(31, 29); ctx.lineTo(27, 44); ctx.lineTo(43, 22); ctx.lineTo(33, 22);
      ctx.closePath();
      ctx.fill();
      break;
    case 'scratch':
      ctx.fillStyle = '#35b36a';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(8, 8, 48, 48, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffd23f';
      ctx.font = 'bold 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('LUCKY', 32, 23);
      for (let k = 0; k < 3; k++) {
        ctx.fillStyle = k === 1 ? '#ffffff' : '#b9c0cc';
        ctx.fillRect(13 + k * 13.5, 29, 11, 19);
      }
      ctx.fillStyle = '#d62839';
      ctx.font = 'bold 17px sans-serif';
      ctx.fillText('7', 32, 45);
      break;
    case 'barrels': {
      const barrel = (cx, cy, k) => {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(k, k);
        ctx.fillStyle = '#ff7a1a';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.roundRect(-11, -20, 22, 40, 4);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.fillRect(-11, -11, 22, 7);
        ctx.fillRect(-11, 5, 22, 7);
        ctx.stroke();
        ctx.restore();
      };
      barrel(17, 38, 0.85);
      barrel(47, 38, 0.85);
      barrel(32, 30, 1.05);
      break;
    }
    case 'coin':
      ctx.fillStyle = '#ffd23f';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(32, 32, 26, 0, 7);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#d99a00';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(32, 32, 17, 0, 7);
      ctx.stroke();
      ctx.fillStyle = '#d99a00';
      ctx.font = 'bold 22px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('M', 32, 40);
      break;
    default:
      ctx.fillStyle = '#8e44ad';
      ctx.fillRect(14, 14, 36, 36);
  }
  ctx.restore();
}

function iconTexture(name, size = 64) {
  const t = canvasTexture(size, size, (ctx) => drawItemIcon(ctx, name, size), {});
  return t;
}

// Same height, give or take: keeps bridges and big jumps from triggering things below.
const level = (k, o, tol = 2.2) => Math.abs(k.y - o.y) < tol;

// ---------- the item system ----------

export class ItemSystem {
  /**
   * race: the Race that owns this.
   * opts: { aggro: 0..1 how hard CPUs use items on you (0.55 is gentle), seed }
   */
  constructor(race, opts = {}) {
    this.race = race;
    this.track = race.track;
    this.S = race.S;
    this.aggro = opts.aggro ?? 0.55;
    this.rng = makeRng(opts.seed ?? 91);
    this.scene = race.scene;
    this.t = 0;
    this.boxes = [];
    this.pads = [];
    this.coins = [];
    this.hazards = [];
    this.shots = []; // jars and notices in flight
    this.holes = []; // potholes on the road
    this.fx = []; // honk rings
    this.orbitSprites = new Map();
    this._tex = {};
    this._mat = {};
    this.noBoxes = opts.boxes === false;
    this._buildWorld(race.track.itemDef || {});
  }

  _icon(name) {
    if (!this._tex[name]) this._tex[name] = iconTexture(name);
    return this._tex[name];
  }

  _spriteMat(name) {
    if (!this._mat[name]) {
      this._mat[name] = new THREE.SpriteMaterial({ map: this._icon(name), transparent: true, alphaTest: 0.35, fog: true, depthWrite: false });
    }
    return this._mat[name];
  }

  _at(f, lat) {
    const tr = this.track;
    return tr.at(f, lat);
  }

  // ---------- world objects ----------

  _buildWorld(def) {
    // Each entry is a lap fraction, or { f, lat } with lat from -1 (left edge) to 1 (right edge).
    // Hazards also take type: 'oil' or 'cones'. Anything the track leaves out is placed for it.
    // Add b: 0 to put it on the first branch instead of the main road (f then runs along the branch).
    const tr = this.track;
    const rng = this.rng;
    const auto = tr.autoItems();
    const spot = (e) => (typeof e === 'number' ? { f: e } : e);
    const list = (key) => (def[key] ?? auto[key]).map(spot);
    const road = (b) => (b === undefined ? tr : tr.branches[b] || tr);
    const put = (b, f, lat) => road(b).at(f, lat);
    const hwAt = (f, b) => road(b).hw[road(b).at(f).i];

    // Item boxes: a row of three across the road.
    const boxGeo = new THREE.BoxGeometry(1.7, 1.7, 1.7);
    const boxTex = canvasTexture(64, 64, (ctx) => {
      const g = ctx.createLinearGradient(0, 0, 64, 64);
      g.addColorStop(0, '#b66cff');
      g.addColorStop(1, '#6a2fb0');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 64, 64);
      ctx.strokeStyle = '#ffd23f';
      ctx.lineWidth = 5;
      ctx.strokeRect(3, 3, 58, 58);
      ctx.fillStyle = '#ffd23f';
      ctx.font = 'bold 48px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('?', 32, 36);
    }, {});
    const boxMat = new THREE.MeshBasicMaterial({ map: boxTex });
    for (const { f, b } of this.noBoxes ? [] : list('boxes')) {
      for (const k of [-1, 0, 1]) {
        const p = put(b, f, k * hwAt(f, b) * 0.5);
        const mesh = new THREE.Mesh(boxGeo, boxMat);
        mesh.position.set(p.x, p.y + 1.6, p.z);
        this.scene.add(mesh);
        this.boxes.push({ x: p.x, y: p.y, z: p.z, mesh, back: 0, phase: rng() * 6 });
      }
    }

    // Boost pads.
    const padTex = canvasTexture(64, 96, (ctx) => {
      ctx.fillStyle = '#3d1a63';
      ctx.fillRect(0, 0, 64, 96);
      ctx.fillStyle = '#ffd23f';
      for (let k = 0; k < 3; k++) {
        const y = 12 + k * 28;
        ctx.beginPath();
        ctx.moveTo(32, y);
        ctx.lineTo(54, y + 20);
        ctx.lineTo(42, y + 20);
        ctx.lineTo(32, y + 10);
        ctx.lineTo(22, y + 20);
        ctx.lineTo(10, y + 20);
        ctx.closePath();
        ctx.fill();
      }
      ctx.strokeStyle = '#ffd23f';
      ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, 60, 92);
    }, {});
    const padGeo = new THREE.PlaneGeometry(6.2, 11);
    padGeo.rotateX(-Math.PI / 2);
    const padMat = new THREE.MeshBasicMaterial({ map: padTex, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    list('pads').forEach(({ f, b, lat: side }, n) => {
      const lat = (side ?? (n % 2 ? -0.32 : 0.32)) * hwAt(f, b);
      const p = put(b, f, lat);
      const mesh = new THREE.Mesh(padGeo, padMat);
      tr.pose(mesh, p.i, lat, 0.12, road(b));
      this.scene.add(mesh);
      this.pads.push({ lat, tr: road(b), x: p.x, y: p.y, z: p.z, mesh, r: 4.6 });
    });

    // Coins: short wavy lines.
    const coinMat = this._spriteMat('coin');
    list('coins').forEach(({ f, b, lat: side }, n) => {
      for (let k = 0; k < 6; k++) {
        const lat = (side ?? Math.sin(k * 0.7 + n * 1.7) * 0.45) * hwAt(f, b);
        const p = put(b, f + k * 5 / road(b).length, lat);
        const spr = new THREE.Sprite(coinMat);
        spr.scale.set(1.5, 1.5, 1);
        spr.position.set(p.x, p.y + 1.3, p.z);
        this.scene.add(spr);
        this.coins.push({ x: p.x, y: p.y, z: p.z, spr, back: 0, phase: k });
      }
    });

    // Hazards: oil slicks and cones.
    const oilTex = canvasTexture(64, 64, (ctx) => {
      const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
      g.addColorStop(0, 'rgba(20,10,35,0.95)');
      g.addColorStop(0.7, 'rgba(40,20,70,0.85)');
      g.addColorStop(1, 'rgba(60,30,100,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 64, 64);
      ctx.fillStyle = 'rgba(120,200,255,0.35)';
      ctx.beginPath();
      ctx.ellipse(24, 24, 9, 4, -0.6, 0, 7);
      ctx.fill();
    }, {});
    const oilMat = new THREE.MeshBasicMaterial({ map: oilTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    const oilGeo = new THREE.PlaneGeometry(5.2, 5.2);
    oilGeo.rotateX(-Math.PI / 2);
    const coneTex = canvasTexture(32, 64, (ctx) => {
      ctx.fillStyle = '#ff7a1a';
      ctx.fillRect(0, 0, 32, 64);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 20, 32, 9);
      ctx.fillRect(0, 40, 32, 9);
    }, {});
    const coneGeo = new THREE.ConeGeometry(0.85, 1.7, 10);
    const coneMat = new THREE.MeshBasicMaterial({ map: coneTex });
    list('hazards').forEach(({ f, b, type, lat: at }, n) => {
      const hw = hwAt(f, b);
      if ((type ?? (n % 2 ? 'cones' : 'oil')) === 'oil') {
        const lat = (at ?? (rng() - 0.5) * 1.1) * hw;
        const p = put(b, f, lat);
        const mesh = new THREE.Mesh(oilGeo, oilMat);
        tr.pose(mesh, p.i, lat, 0.1, road(b));
        this.scene.add(mesh);
        this.hazards.push({ type: 'oil', x: p.x, y: p.y, z: p.z, r: 2.4, mesh, back: 0 });
      } else {
        const side = at ? Math.sign(at) : rng() < 0.5 ? -1 : 1;
        for (let k = 0; k < 3; k++) {
          const p = put(b, f + k * 4 / road(b).length, side * (hw * 0.55 - k * 1.4));
          const mesh = new THREE.Mesh(coneGeo, coneMat);
          mesh.position.set(p.x, p.y + 0.85, p.z);
          this.scene.add(mesh);
          this.hazards.push({ type: 'cone', x: p.x, y: p.y, z: p.z, r: 1.5, mesh, back: 0 });
        }
      }
    });
  }

  // ---------- picking and using items ----------

  _roll(kart) {
    const n = this.race.karts.length;
    const place = this.race.placeOf(kart);
    const t = n > 1 ? (place - 1) / (n - 1) : 0;
    let total = 0;
    const w = {};
    for (const k of ITEM_NAMES) {
      w[k] = lerp(ODDS_FIRST[k], ODDS_LAST[k], t);
      total += w[k];
    }
    let r = this.rng() * total;
    for (const k of ITEM_NAMES) {
      r -= w[k];
      if (r <= 0) return k;
    }
    return 'jar';
  }

  _give(kart, name) {
    kart.item = name;
    kart.itemCount = name === 'jar3' || name === 'boost3' ? 3 : 1;
    kart.cpuUseT = 1.6 + this.rng() * 3.2;
    if (kart.isPlayer) this.race.events.push({ type: 'item-get', item: name });
  }

  /** The picture to show in the item slot right now: the held item, or a shuffling one while rolling. */
  slotIcon(kart) {
    if (kart.itemRollT > 0) return ITEM_NAMES[Math.floor(this.t * 12) % ITEM_NAMES.length];
    return kart.item || null;
  }

  _forward(kart) {
    return [-Math.sin(kart.psi), -Math.cos(kart.psi)];
  }

  /** Use the held item. back = throw or drop it behind. */
  use(kart, back = false) {
    if (!kart.item || kart.itemRollT > 0 || kart.finished) return false;
    const name = kart.item;
    const S = this.S;
    const [fx, fz] = this._forward(kart);
    const ev = (type, extra) => kart.isPlayer && this.race.events.push({ type, item: name, ...extra });
    const consume = () => {
      kart.itemCount--;
      if (kart.itemCount <= 0) {
        kart.item = null;
        kart.itemCount = 0;
      } else {
        kart.cpuUseT = 0.8 + this.rng() * 1.6;
      }
    };
    switch (name) {
      case 'jar':
      case 'jar3': {
        const dir = back ? -1 : 1;
        this._shoot('jar', kart, fx * dir, fz * dir, 46 * S);
        ev('item-use');
        consume();
        break;
      }
      case 'notice':
        this._shoot('notice', kart, fx, fz, 38 * S);
        ev('item-use');
        consume();
        break;
      case 'pothole': {
        const px = kart.x - fx * 3.4;
        const pz = kart.z - fz * 3.4;
        const mesh = new THREE.Mesh(this._holeGeo(), this._holeMat());
        const road = kart.tr || this.track;
        const pr = road.project(px, pz, kart.hint);
        this.track.pose(mesh, pr.i, pr.lat, 0, road);
        const py = road.heightAt(pr.i, pr.fr, pr.lat);
        mesh.position.set(px, py + 0.13, pz);
        this.scene.add(mesh);
        this.holes.push({ x: px, y: py, z: pz, owner: kart, age: 0, mesh });
        ev('item-use');
        consume();
        break;
      }
      case 'boost':
      case 'boost3':
        kart.boost(1.0);
        kart.spd = Math.max(kart.spd, kart.cls.max * S * 0.7);
        ev('item-use');
        consume();
        break;
      case 'honk':
        this._honk(kart);
        ev('item-use');
        consume();
        break;
      case 'bill':
        this._shoot('bill', kart, fx, fz, 62 * S);
        ev('item-use');
        consume();
        break;
      case 'outage': {
        const rank = this.race.ranking();
        for (const o of rank.slice(0, rank.indexOf(kart))) {
          if (o.finished || o.goldenT > 0) continue;
          o.outT = 3.2;
          o._endDrift(true);
          o.boostT = 0;
          if (o.isPlayer) this.race.events.push({ type: 'outage' });
        }
        ev('item-use');
        consume();
        break;
      }
      case 'scratch': {
        const r = this.rng();
        const prize = r < 0.4 ? 'coins' : r < 0.68 ? 'boost' : r < 0.8 ? 'golden' : 'nothing';
        consume();
        if (prize === 'coins') kart.coins = Math.min(10, kart.coins + 5);
        else if (prize === 'boost') { kart.boost(1.8); kart.spd = Math.max(kart.spd, kart.cls.max * S * 0.8); } else if (prize === 'golden') kart.goldenT = 6;
        if (kart.isPlayer) this.race.events.push({ type: 'scratch', prize, item: name });
        break;
      }
      case 'barrels': {
        const road = kart.tr || this.track;
        const pr = road.project(kart.x - fx * 4, kart.z - fz * 4, kart.hint);
        for (const k of [-1, 0, 1]) {
          const lat = clamp(pr.lat + k * 3.4, -road.hw[pr.i], road.hw[pr.i]);
          const x = road.px[pr.i] + road.nx[pr.i] * lat;
          const z = road.pz[pr.i] + road.nz[pr.i] * lat;
          const y = road.heightAt(pr.i, 0, lat);
          const mesh = new THREE.Mesh(this._barrelGeo(), this._barrelMat());
          mesh.position.set(x, y + 1.05, z);
          this.scene.add(mesh);
          this.holes.push({ type: 'barrel', x, y, z, owner: kart, age: 0, mesh });
        }
        ev('item-use');
        consume();
        break;
      }
      case 'golden':
        kart.goldenT = 6;
        ev('item-use');
        consume();
        break;
      default:
        consume();
    }
    return true;
  }

  _barrelGeo() {
    return (this._bg = this._bg || new THREE.CylinderGeometry(0.75, 0.9, 2.1, 10));
  }

  _barrelMat() {
    if (!this._bm) {
      this._bm = new THREE.MeshBasicMaterial({ map: canvasTexture(16, 64, (ctx) => {
        ctx.fillStyle = '#ff7a1a';
        ctx.fillRect(0, 0, 16, 64);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 12, 16, 11);
        ctx.fillRect(0, 36, 16, 11);
      }, {}) });
    }
    return this._bm;
  }

  _holeGeo() {
    if (!this._hg) {
      this._hg = new THREE.CircleGeometry(1.7, 16);
      this._hg.rotateX(-Math.PI / 2);
    }
    return this._hg;
  }

  _holeMat() {
    if (!this._hm) {
      const tex = canvasTexture(64, 64, (ctx) => {
        const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
        g.addColorStop(0, '#0e0816');
        g.addColorStop(0.7, '#241636');
        g.addColorStop(0.82, '#6b5b4b');
        g.addColorStop(1, 'rgba(107,91,75,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 64, 64);
      }, {});
      this._hm = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    }
    return this._hm;
  }

  _shoot(type, owner, dx, dz, speed) {
    const sp = new THREE.Sprite(this._spriteMat(type));
    sp.scale.set(2.2, 2.2, 1);
    const x = owner.x + dx * 3;
    const z = owner.z + dz * 3;
    const road = owner.tr || this.track;
    const y = road.groundY(x, z, owner.hint);
    sp.position.set(x, y + 1.2, z);
    this.scene.add(sp);
    const shot = { type, x, y, z, vx: dx * speed, vz: dz * speed, owner, spr: sp, age: 0, bounces: 0, tr: road, hint: owner.hint, target: null, lat: 0, i: owner.hint, speed };
    if (type === 'bill') {
      const lead = this.race.ranking()[0];
      shot.target = lead === owner ? null : lead;
      shot.lift = 0;
      if (lead.isPlayer) this.race.events.push({ type: 'incoming', item: 'bill' });
    }
    if (type !== 'jar') {
      // Aim at the kart one place ahead. In first place it just runs down the road.
      const rank = this.race.ranking();
      const idx = rank.indexOf(owner);
      if (type === 'notice') {
        shot.target = idx > 0 ? rank[idx - 1] : null;
        if (shot.target?.isPlayer) this.race.events.push({ type: 'incoming', item: 'notice' });
      }
      const pr = road.project(x, z, owner.hint);
      shot.i = pr.i;
      shot.lat = pr.lat;
      shot.fi = pr.i;
    }
    this.shots.push(shot);
  }

  _honk(kart) {
    const geo = new THREE.RingGeometry(0.85, 1, 28);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(kart.x, kart.y + 0.5, kart.z);
    this.scene.add(mesh);
    this.fx.push({ mesh, geo, mat, age: 0, owner: kart });
    const R = 13;
    for (const o of this.race.karts) {
      if (o === kart) continue;
      const dx = o.x - kart.x;
      const dz = o.z - kart.z;
      const d = Math.hypot(dx, dz);
      if (d < R && d > 0.01) {
        const k = (1 - d / R);
        o.kx += (dx / d) * 22 * k;
        o.kz += (dz / d) * 22 * k;
        o.spd *= 1 - 0.2 * k;
        if (o.isPlayer) this.race.events.push({ type: 'honked' });
      }
    }
    for (const s of this.shots.slice()) {
      if (s.owner !== kart && Math.hypot(s.x - kart.x, s.z - kart.z) < R + 2) this._removeShot(s);
    }
    for (const h of this.holes.slice()) {
      if (Math.hypot(h.x - kart.x, h.z - kart.z) < R) this._removeHole(h);
    }
  }

  _removeShot(s) {
    this.scene.remove(s.spr);
    const i = this.shots.indexOf(s);
    if (i >= 0) this.shots.splice(i, 1);
  }

  _removeHole(h) {
    this.scene.remove(h.mesh);
    const i = this.holes.indexOf(h);
    if (i >= 0) this.holes.splice(i, 1);
  }

  // ---------- hits ----------

  /**
   * Hit a kart. kind: 'spin' or 'flat'. Returns false if the kart was protected
   * (recovering, golden, or a shield jar took the hit).
   */
  _hit(kart, kind, by = null) {
    if (kart.finished || kart.falling > 0 || kart.invulnT > 0 || kart.goldenT > 0 || kart.spinT > 0 || kart.flatT > 0) return false;
    if (kart.item === 'jar3' && kart.itemCount > 0) {
      kart.itemCount--;
      if (kart.itemCount <= 0) kart.item = null;
      if (kart.isPlayer) this.race.events.push({ type: 'blocked' });
      return false;
    }
    if (kind === 'flat') {
      kart.flatT = 1.5;
      kart.invulnT = 1.5 + 2.2;
      kart.spd *= 0.3;
    } else {
      kart.spinT = 1.1;
      kart.spinAng = 0;
      kart.invulnT = 1.1 + 2.2;
    }
    kart.coins = Math.max(0, kart.coins - 2);
    kart._endDrift && kart._endDrift(true);
    kart.boostT = 0;
    if (kart.isPlayer) {
      this.race.events.push({ type: 'hit', kind });
      this.mercyT = 10; // CPUs hold their fire for a while after a hit on the player
    }
    if (!kart.isPlayer && by && by.isPlayer) this.race.events.push({ type: 'nice-hit' });
    return true;
  }

  // ---------- per-frame ----------

  update(dt) {
    this.t += dt;
    if (this.mercyT > 0) this.mercyT -= dt;
    const karts = this.race.karts;
    const tr = this.track;

    for (const k of karts) {
      if (k.itemRollT > 0) {
        k.itemRollT -= dt;
        if (k.itemRollT <= 0) {
          k.itemRollT = 0;
          this._give(k, this._roll(k));
        }
      }
      if (k.invulnT > 0) k.invulnT = Math.max(0, k.invulnT - dt);
      if (k.goldenT > 0) {
        k.goldenT = Math.max(0, k.goldenT - dt);
        k.boostT = Math.max(k.boostT, 0.3);
      }
      if (k.outT > 0) k.outT = Math.max(0, k.outT - dt);
    }

    // Item boxes.
    for (const b of this.boxes) {
      if (b.back > 0) {
        b.back -= dt;
        b.mesh.visible = b.back <= 0;
      } else {
        b.mesh.rotation.y += dt * 2.2;
        b.mesh.rotation.x = 0.35;
        b.mesh.position.y = b.y + 1.6 + Math.sin(this.t * 2.6 + b.phase) * 0.3;
        for (const k of karts) {
          if (k.item || k.itemRollT > 0 || k.finished || !level(k, b, 3.4)) continue;
          const dx = k.x - b.x;
          const dz = k.z - b.z;
          if (dx * dx + dz * dz < 2.7 * 2.7) {
            b.back = 4.5;
            b.mesh.visible = false;
            k.itemRollT = k.isPlayer ? 1.6 : 1.1;
            if (k.isPlayer) this.race.events.push({ type: 'item-roll' });
            break;
          }
        }
      }
    }

    // Boost pads.
    for (const p of this.pads) {
      for (const k of karts) {
        const dx = k.x - p.x;
        const dz = k.z - p.z;
        if (dx * dx + dz * dz < p.r * p.r && !(k.padT > 0) && !k.air && level(k, p)) {
          k.padT = 0.8;
          k.boost(1.0);
          k.spd = Math.max(k.spd, k.cls.max * this.S * 0.85);
          if (k.isPlayer) this.race.events.push({ type: 'pad' });
        }
      }
    }
    for (const k of karts) if (k.padT > 0) k.padT -= dt;

    // Coins.
    for (const c of this.coins) {
      if (c.back > 0) {
        c.back -= dt;
        c.spr.visible = c.back <= 0;
        continue;
      }
      c.spr.position.y = c.y + 1.3 + Math.sin(this.t * 3 + c.phase) * 0.18;
      c.spr.scale.x = 1.5 * (0.35 + 0.65 * Math.abs(Math.cos(this.t * 3.2 + c.phase)));
      for (const k of karts) {
        if (k.coins >= 10 || k.finished || !level(k, c, 3.4)) continue;
        const dx = k.x - c.x;
        const dz = k.z - c.z;
        if (dx * dx + dz * dz < 2.2 * 2.2) {
          k.coins++;
          c.back = 12;
          c.spr.visible = false;
          if (k.isPlayer) this.race.events.push({ type: 'coin', n: k.coins });
          break;
        }
      }
    }

    // Hazards.
    for (const h of this.hazards) {
      if (h.back > 0) {
        h.back -= dt;
        h.mesh.visible = h.back <= 0;
        continue;
      }
      for (const k of karts) {
        const dx = k.x - h.x;
        const dz = k.z - h.z;
        if (dx * dx + dz * dz > h.r * h.r || k.air || !level(k, h)) continue;
        if (h.type === 'oil') {
          if (this._hit(k, 'spin')) k.spinT = 0.8;
        } else if (!k.finished) {
          h.back = 8;
          h.mesh.visible = false;
          if (!(k.goldenT > 0)) k.spd *= 0.6;
          if (k.isPlayer) this.race.events.push({ type: 'cone' });
          break;
        }
      }
    }

    // Potholes.
    for (const h of this.holes.slice()) {
      h.age += dt;
      if (h.age > 30) {
        this._removeHole(h);
        continue;
      }
      for (const k of karts) {
        if ((h.age < 0.7 && k === h.owner) || k.air || !level(k, h)) continue;
        const dx = k.x - h.x;
        const dz = k.z - h.z;
        if (h.type === 'barrel') {
          if (dx * dx + dz * dz > 1.9 * 1.9) continue;
          this._removeHole(h);
          if (k.goldenT > 0) break;
          k.spd *= 0.35;
          k._endDrift(true);
          k.boostT = 0;
          if (k.isPlayer) this.race.events.push({ type: 'crash', what: 'barrel' });
          break;
        }
        if (dx * dx + dz * dz < 2.3 * 2.3) {
          if (this._hit(k, 'spin', h.owner)) this._removeHole(h);
          else if (k.item === 'jar3' || k.goldenT > 0) this._removeHole(h);
          break;
        }
      }
    }

    // Jars and notices.
    for (const s of this.shots.slice()) {
      s.age += dt;
      if (s.age > (s.type === 'jar' ? 8 : 14)) {
        this._removeShot(s);
        continue;
      }
      if (s.type === 'jar') this._moveJar(s, dt);
      else this._moveNotice(s, dt);
      s.spr.position.set(s.x, s.y + 1.2 + (s.lift || 0) + Math.abs(Math.sin(s.age * 9)) * (s.type === 'jar' ? 0.5 : 0.1), s.z);
      for (const k of karts) {
        if ((k === s.owner && s.age < 0.6) || !level(k, s, 2.8)) continue;
        const dx = k.x - s.x;
        const dz = k.z - s.z;
        if (dx * dx + dz * dz < 2.3 * 2.3) {
          if (s.type === 'bill' && (k !== s.target || s.lift > 1.5)) continue;
          if (s.type === 'notice' && k.invulnT > 0) continue;
          if (s.type === 'bill') {
            const take = k.coins;
            if (this._hit(k, 'spin', s.owner)) {
              k.coins = 0;
              s.owner.coins = Math.min(10, s.owner.coins + take);
            }
          } else this._hit(k, s.type === 'notice' ? 'flat' : 'spin', s.owner);
          this._removeShot(s);
          if (k.isPlayer) this.race.events.push({ type: 'thud' });
          break;
        }
      }
    }

    // Honk rings.
    for (const f of this.fx.slice()) {
      f.age += dt;
      const r = 1 + f.age * 28;
      f.mesh.scale.set(r, r, 1);
      f.mat.opacity = Math.max(0, 0.9 - f.age * 2.2);
      f.mesh.position.set(f.owner.x, f.owner.y + 0.5, f.owner.z);
      if (f.age > 0.4) {
        this.scene.remove(f.mesh);
        f.geo.dispose();
        f.mat.dispose();
        this.fx.splice(this.fx.indexOf(f), 1);
      }
    }

    this._orbit(dt);
  }

  _moveJar(s, dt) {
    s.x += s.vx * dt;
    s.z += s.vz * dt;
    const pr = this.track.locate(s, 1.4);
    const tr = s.tr;
    s.y = tr.heightAt(pr.i, pr.fr, pr.lat);
    const lim = tr.wallAt(pr.i) - 1.4;
    if (Math.abs(pr.lat) > lim) {
      const sg = Math.sign(pr.lat);
      const nx = tr.nx[pr.i] * sg;
      const nz = tr.nz[pr.i] * sg;
      const dot = s.vx * nx + s.vz * nz;
      if (dot > 0) {
        s.vx -= 2 * dot * nx;
        s.vz -= 2 * dot * nz;
        s.bounces++;
      }
      const over = Math.abs(pr.lat) - lim;
      s.x -= nx * over;
      s.z -= nz * over;
      if (s.bounces > 5) this._removeShot(s);
    }
  }

  // Notices and bills follow the road, taking the same fork as whoever they are after.
  _moveNotice(s, dt) {
    const main = this.track;
    let tr = s.tr;
    s.fi += (s.speed * dt) / tr.ds;
    if (tr.isBranch && s.fi >= tr.N - 1) { s.tr = tr = main; s.fi = this._rejoin(s.from); }
    const goal = s.target?.tr;
    if (!tr.isBranch && goal?.isBranch && mod(Math.floor(s.fi) - goal.i0, main.N) < 6) { s.tr = tr = goal; s.from = goal; s.fi = 0; }
    if (tr.isBranch) s.from = tr;
    const i = tr.isBranch ? clamp(Math.floor(s.fi), 0, tr.N - 1) : Math.floor(s.fi) % tr.N;
    s.i = s.hint = i;
    const base = (s.type === 'bill' ? 62 : 38) * this.S;
    if (s.target) {
      const want = clamp(s.target.lat, -tr.hw[i], tr.hw[i]);
      const k = 1 - Math.exp(-3 * dt);
      s.lat += (want - s.lat) * k;
      // Close the gap: it runs faster when far behind its target.
      const gap = (s.target.dist - (s.owner.dist)) * main.length;
      s.speed = base * (1 + clamp(gap / 120, 0, 0.35));
    }
    s.x = tr.px[i] + tr.nx[i] * s.lat;
    s.z = tr.pz[i] + tr.nz[i] * s.lat;
    s.y = tr.heightAt(i, 0, s.lat);
    if (s.type === 'bill') {
      const near = s.target && Math.hypot(s.target.x - s.x, s.target.z - s.z) < 34;
      s.lift += ((near ? 0 : 6) - s.lift) * Math.min(1, dt * 6);
    }
  }

  _rejoin(branch) {
    return branch ? branch.i1 : 0;
  }

  _orbit(dt) {
    // Jars that circle a kart holding Triple Jars.
    for (const k of this.race.karts) {
      const have = k.item === 'jar3' ? k.itemCount : 0;
      let list = this.orbitSprites.get(k);
      if (!list) {
        list = [];
        this.orbitSprites.set(k, list);
      }
      while (list.length < have) {
        const sp = new THREE.Sprite(this._spriteMat('jar'));
        sp.scale.set(1.5, 1.5, 1);
        this.scene.add(sp);
        list.push(sp);
      }
      while (list.length > have) this.scene.remove(list.pop());
      list.forEach((sp, n) => {
        const a = this.t * 4.5 + (n / Math.max(1, have)) * Math.PI * 2;
        sp.position.set(k.x + Math.cos(a) * 2.5, k.y + 1.2 + (k.hopY || 0), k.z + Math.sin(a) * 2.5);
      });
    }
  }

  // ---------- CPU use ----------

  /** Decide whether a CPU kart should use its item now. Returns { use, back } or null. */
  cpuDecide(kart, dt) {
    if (!kart.item || kart.itemRollT > 0 || kart.finished) return null;
    kart.cpuUseT -= dt;
    if (kart.cpuUseT > 0) return null;
    const tr = kart.tr || this.track;
    const karts = this.race.karts;
    const [fx, fz] = this._forward(kart);
    const rx = Math.cos(kart.psi);
    const rz = -Math.sin(kart.psi);
    const ahead = (maxD, maxSide) =>
      karts.some((o) => {
        if (o === kart) return false;
        const dx = o.x - kart.x;
        const dz = o.z - kart.z;
        const a = dx * fx + dz * fz;
        return a > 6 && a < maxD && Math.abs(dx * rx + dz * rz) < maxSide;
      });
    const behind = (maxD, maxSide) =>
      karts.some((o) => {
        if (o === kart) return false;
        const dx = o.x - kart.x;
        const dz = o.z - kart.z;
        const a = -(dx * fx + dz * fz);
        return a > 4 && a < maxD && Math.abs(dx * rx + dz * rz) < maxSide;
      });
    // Targeting the player is dialed down so racing against the CPUs stays fun.
    const gentle = () => !(this.mercyT > 0) && this.rng() < this.aggro;
    const wait = () => {
      kart.cpuUseT = 0.4;
      kart.cpuHeld = (kart.cpuHeld || 0) + 0.4;
      return kart.cpuHeld > 14 ? { use: true, back: false } : null;
    };
    switch (kart.item) {
      case 'jar':
      case 'jar3':
        if (ahead(45, 4) && gentle()) return { use: true, back: false };
        if (behind(22, 3.2) && gentle()) return { use: true, back: true };
        return wait();
      case 'notice':
        if (kart !== this.race.ranking()[0] && gentle()) return { use: true, back: false };
        return wait();
      case 'bill':
      case 'outage':
        if (this.race.placeOf(kart) > 2 && gentle()) return { use: true, back: false };
        return wait();
      case 'scratch':
        return { use: true, back: false };
      case 'barrels':
      case 'pothole':
        if (behind(26, 5) && gentle()) return { use: true, back: true };
        return wait();
      case 'boost':
      case 'boost3': {
        const i = kart.hint >= 0 ? kart.hint : 0;
        if (tr.turnAhead(i, 38) < 0.3) return { use: true, back: false };
        return wait();
      }
      case 'honk': {
        const near = karts.some((o) => o !== kart && Math.hypot(o.x - kart.x, o.z - kart.z) < 9);
        if (near && gentle()) return { use: true, back: false };
        return wait();
      }
      default:
        return { use: true, back: false };
    }
  }

  dispose() {
    for (const t of Object.values(this._tex)) t.dispose();
    for (const m of Object.values(this._mat)) m.dispose();
  }
}
