// Turns a map drawing into a track definition.
//
// The road is a line. Pins (placemarks) with the right names add everything else:
//   start                      where the lap begins
//   hill 40                    a hill 40 feet high here (add m for meters: hill 12m)
//   height 40                  the road is 40 feet up here, blending to the next height pin
//   jump, jump 12              a ramp here (12 feet high)
//   bank 15                    banked corner, 15 degrees
//   dirt, brick, sand, ...     the road changes to this here, until the next surface pin
//   width 70                   the road is 70 feet wide from here on
//   items, boost, coins, oil, cones
//   sign FUNNEL CAKE           a billboard
//   bridge start, bridge end   raised road (drawn over another stretch)
//   no walls, walls            open edges from here, then closed again
// Any other named pin becomes a landmark. A second line named "shortcut" (or alley, fork, cut
// through) whose ends touch the road becomes a way through. Add a surface to its name: shortcut dirt.
// In QGIS or ArcGIS the same things can be fields on the
// line: surface, width, height, bank, bridge, name.
import { clamp, mod } from './math.js';
import { smoothLoop, resampleLoop, TrackData } from './trackdata.js';
import { surfaceFromWord } from './surfaces.js';

const FT = 0.3048;
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'track';
const r3 = (v) => Number(v.toFixed(4));
const r1 = (v) => Number(v.toFixed(1));

// "40", "40 ft", "12m", "12 meters" to meters. Bare numbers are feet.
function toMeters(text) {
  const m = /(-?\d+(?:\.\d+)?)\s*(m\b|meters?|metres?|ft|feet|foot|')?/i.exec(String(text));
  if (!m) return null;
  return Number(m[1]) * (/^m/i.test(m[2] || '') ? 1 : FT);
}

const lineLen = (p) => p.reduce((s, c, i) => (i ? s + Math.hypot(c[0] - p[i - 1][0], c[1] - p[i - 1][1]) : 0), 0);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// Work out what a pin means from its name (and description).
function readPin(f) {
  const name = f.name.trim();
  const n = name.toLowerCase().replace(/[_:]+/g, ' ').replace(/\s+/g, ' ');
  const num = (d) => { const m = /(-?\d+(?:\.\d+)?)/.exec(n); return m ? Number(m[1]) : d; };
  if (/^(start|start line|finish|start\/finish|start finish|finish line)$/.test(n)) return { type: 'start' };
  if (/^(hill|hilltop|bump)\b/.test(n)) return { type: 'hill', h: toMeters(n.replace(/^\D*/, '')) ?? 9 };
  if (/^(height|elevation|elev|level)\b.*\d/.test(n)) return { type: 'height', h: toMeters(n.replace(/^[^\d-]*/, '')) ?? 0 };
  if (/^(low|flat|ground)$/.test(n)) return { type: 'height', h: 0 };
  if (/^(jump|ramp|kicker)\b/.test(n)) return { type: 'jump', h: clamp(toMeters(n.replace(/^\D*/, '')) ?? 3, 1, 7) };
  if (/^bank(ed)?\b/.test(n)) return { type: 'bank', deg: clamp(num(13), 0, 28) };
  if (/^width\b.*\d/.test(n)) return { type: 'width', w: toMeters(n.replace(/^\D*/, '')) };
  if (/^(item|items|item box|item boxes|box|boxes|\?)( \d+)?$/.test(n)) return { type: 'boxes' };
  if (/^(boost|boost pad|pad|pads|boost pads|speed pad|arrow|arrows)( \d+)?$/.test(n)) return { type: 'pads' };
  if (/^(coin|coins)( \d+)?$/.test(n)) return { type: 'coins' };
  if (/^(oil|oil slick|slick)( \d+)?$/.test(n)) return { type: 'oil' };
  if (/^(cone|cones|barrel|barrels)( \d+)?$/.test(n)) return { type: 'cones' };
  if (/^bridge (start|begin|begins|on)$/.test(n)) return { type: 'bridge', on: true };
  if (/^bridge (end|ends|stop|off)$/.test(n)) return { type: 'bridge', on: false };
  if (/^(no walls?|open|open edge|walls? off)$/.test(n)) return { type: 'open', on: true };
  if (/^(walls?|walls? on|closed)$/.test(n)) return { type: 'open', on: false };
  if (/^(sign|billboard)\b/.test(n)) return { type: 'sign', text: name.replace(/^\s*(sign|billboard)\s*:?\s*/i, '').trim() || 'MUNCIE' };
  const word = n.replace(/^(surface|road)\s+/, '').replace(/\s+(road|surface|start|starts|begin|begins)$/, '');
  const s = surfaceFromWord(word);
  if (s) return { type: 'surface', s };
  if (!n || /^untitled/.test(n) || /^(placemark|new placemark|point|pin)?\s*\d*$/.test(n)) return { type: 'skip' };
  return { type: 'landmark', name: name.replace(/^landmark\s*:?\s*/i, '') };
}

// Link separate street pieces end to end into one road.
function chain(lines, tol) {
  const left = lines.map((l) => ({ ...l, xy: l.xy.slice() }));
  left.sort((a, b) => lineLen(b.xy) - lineLen(a.xy));
  const road = [left.shift()];
  let grew = true;
  while (grew && left.length) {
    grew = false;
    const head = road[0].xy[0];
    const last = road[road.length - 1].xy;
    const tail = last[last.length - 1];
    let best = null;
    left.forEach((l, k) => {
      const a = l.xy[0];
      const b = l.xy[l.xy.length - 1];
      for (const [d, end, flip] of [[dist(tail, a), 'tail', false], [dist(tail, b), 'tail', true], [dist(head, b), 'head', false], [dist(head, a), 'head', true]]) {
        if (d < tol && (!best || d < best.d)) best = { d, end, flip, k };
      }
    });
    if (best) {
      const l = left.splice(best.k, 1)[0];
      if (best.flip) l.xy.reverse();
      if (best.end === 'tail') road.push(l);
      else road.unshift(l);
      grew = true;
    }
  }
  return { road, left };
}

// Round corners until none is tighter than minR, moving the rest of the line as little as possible.
function roundCorners(poly, minR) {
  const STEP = 4;
  let n = Math.max(40, Math.round(resampleLoop(poly, 16).length / STEP));
  let p = resampleLoop(poly, n).pts;
  const W = 3;
  for (let pass = 0; pass < 900; pass++) {
    if (pass % 15 === 14) {
      n = Math.max(40, Math.round(resampleLoop(p, 16).length / STEP));
      p = resampleLoop(p, n).pts;
    }
    const need = new Float32Array(n);
    let worst = 0;
    for (let i = 0; i < n; i++) {
      const a = p[mod(i - W, n)];
      const b = p[i];
      const c = p[mod(i + W, n)];
      const ab = dist(a, b);
      const bc = dist(b, c);
      const ca = dist(c, a);
      const area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
      const k = ca < 1e-3 ? 1 : (4 * area) / Math.max(1e-6, ab * bc * ca);
      const over = k * minR - 1;
      worst = Math.max(worst, over);
      if (over > 0) for (let d = -5; d <= 5; d++) need[mod(i + d, n)] = Math.max(need[mod(i + d, n)], clamp(0.35 + over, 0, 1) * (1 - Math.abs(d) / 7));
    }
    if (worst < 0.03) break;
    p = p.map((q, i) => {
      const w = need[i] * 0.5;
      if (!w) return q;
      const a = p[mod(i - 1, n)];
      const c = p[mod(i + 1, n)];
      return [q[0] + ((a[0] + c[0]) / 2 - q[0]) * w, q[1] + ((a[1] + c[1]) / 2 - q[1]) * w];
    });
  }
  return p;
}

/**
 * geo: the result of readGeoFile.
 * opts: { lap: length of a lap in units (default 1650, about 40 seconds), width: road width in
 *   units (default 19), reverse, name }
 * Returns { def, report } where report = { road, notes: [], ignored: [], pins, meters }.
 */
export function importTrack(geo, opts = {}) {
  const notes = [];
  const ignored = [];
  const allLines = geo.features.filter((f) => f.kind === 'line' && f.coords.length > 1);
  const isCut = (f) => /^(short ?cut|cut ?through|alley|fork|branch|detour)\b/i.test(f.name || '');
  // Unless every line is called that, in which case they are the road.
  const some = allLines.some((f) => !isCut(f));
  const cuts = some ? allLines.filter(isCut) : [];
  const lines = some ? allLines.filter((f) => !isCut(f)) : allLines;
  const polys = geo.features.filter((f) => f.kind === 'polygon' && f.coords.length > 3);
  const points = geo.features.filter((f) => f.kind === 'point');
  if (!lines.length && !polys.length) throw new Error('There is no line in that file. Draw the road as a path (or a polygon around the lap) and save again.');

  // Flatten the globe around the middle of the drawing. x is east, z is south, in meters.
  const src = lines.length ? lines : polys;
  let la = 0;
  let lo = 0;
  let cnt = 0;
  for (const f of src) for (const c of f.coords) { lo += c[0]; la += c[1]; cnt++; }
  lo /= cnt;
  la /= cnt;
  const kx = 111320 * Math.cos((la * Math.PI) / 180);
  const kz = 110540;
  const flat = (c) => [(c[0] - lo) * kx, -(c[1] - la) * kz, c[2] || 0];
  if (Math.abs(la) > 85 || Math.abs(lo) > 180.01) throw new Error('Those coordinates are not latitude and longitude. Export again in WGS 84 (EPSG:4326).');

  // Pick the road.
  const isRoad = (f) => /^(track|road|course|lap|route|circuit|race ?track)\b/i.test(f.name);
  let pieces;
  let roadName = '';
  if (lines.length) {
    const named = lines.filter(isRoad);
    const pool = (named.length ? named : lines).map((f) => ({ f, xy: f.coords.map(flat) }));
    const total = pool.reduce((s, l) => s + lineLen(l.xy), 0);
    const { road, left } = chain(pool, Math.max(12, total * 0.01));
    pieces = road;
    for (const l of left) ignored.push(`line "${l.f.name || 'unnamed'}" does not connect to the road`);
    if (named.length) for (const l of lines) if (!named.includes(l)) ignored.push(`line "${l.name || 'unnamed'}"`);
    if (road.length > 1) notes.push(`Joined ${road.length} pieces of road end to end.`);
    roadName = road.length === 1 && !isRoad(road[0].f) && !/^(untitled|path|line)\b/i.test(road[0].f.name) ? road[0].f.name : '';
  } else {
    const biggest = polys.map((f) => ({ f, xy: f.coords.map(flat) })).sort((a, b) => lineLen(b.xy) - lineLen(a.xy))[0];
    pieces = [biggest];
    roadName = biggest.f.name;
    notes.push('No path in the file, so the outline of the polygon is the road.');
  }
  let raw = [];
  const segs = []; // where each piece starts along the raw road, for its fields
  for (const l of pieces) {
    segs.push({ from: raw.length, props: l.f.props });
    for (const c of l.xy) if (!raw.length || dist(c, raw[raw.length - 1]) > 0.05) raw.push(c);
  }
  let closed = false;
  while (raw.length > 3 && dist(raw[0], raw[raw.length - 1]) < 2.5) { raw.pop(); closed = true; }
  if (raw.length < 3) throw new Error('That road is too short. It needs at least three points.');
  const open = lineLen(raw);
  const gap = dist(raw[0], raw[raw.length - 1]);
  if (!closed && gap > open * 0.03) notes.push(`The ends of the road were ${Math.round(gap / FT)} feet apart, so I joined them with a straight line.`);
  const meters = open + gap;
  if (meters < 40) throw new Error('That road is only a few steps long. Check that you exported the right path.');
  if (opts.reverse) {
    raw.reverse();
    for (const s of segs) s.from = raw.length - 1 - s.from;
  }

  // Scale to a good lap, round the corners, and correct for what the rounding took off.
  const halfWidth = clamp((opts.width ?? 19) / 2, 5, 16);
  const want = clamp(opts.lap ?? 1650, 500, 6000);
  const minR = halfWidth + 5.9 + 9;
  let scale = want / meters;
  let path = null;
  for (let pass = 0; pass < 4; pass++) {
    path = roundCorners(raw.map((c) => [c[0] * scale, c[1] * scale]), minR);
    const got = resampleLoop(path, 16).length;
    if (Math.abs(got / want - 1) < 0.02) break;
    scale *= clamp(want / got, 0.6, 1.8);
  }
  const N = Math.max(200, Math.round(resampleLoop(path, 16).length / 2));
  let { pts: road, length } = resampleLoop(path, N);
  const nearest = (xy) => {
    let bi = 0;
    let bd = Infinity;
    for (let i = 0; i < N; i++) {
      const d = (road[i][0] - xy[0]) ** 2 + (road[i][1] - xy[1]) ** 2;
      if (d < bd) { bd = d; bi = i; }
    }
    const a = road[mod(bi - 1, N)];
    const b = road[mod(bi + 1, N)];
    const l = dist(a, b) || 1;
    const nx = -(b[1] - a[1]) / l;
    const nz = (b[0] - a[0]) / l;
    return { i: bi, d: Math.sqrt(bd), lat: (xy[0] - road[bi][0]) * nx + (xy[1] - road[bi][1]) * nz };
  };

  // Read the pins.
  const pins = [];
  for (const f of points) {
    const c = flat(f.coords[0]);
    const pin = readPin(f);
    const at = nearest([c[0] * scale, c[1] * scale]);
    if (pin.type === 'skip') { ignored.push(`pin "${f.name || 'unnamed'}"`); continue; }
    if (at.d > 260) { ignored.push(`pin "${f.name}" is too far from the road`); continue; }
    pins.push({ ...pin, ...at });
  }
  for (const p of polys) if (lines.length) ignored.push(`shape "${p.name || 'unnamed'}"`);

  // Start line: the start pin, else the first point drawn, nudged onto a straight if needed.
  const bend = (i) => {
    // How much the road turns from 45 units before i to 30 after.
    let s = 0;
    const u = length / N;
    for (let k = -Math.round(45 / u); k < Math.round(30 / u); k++) {
      const a = road[mod(i + k - 1, N)];
      const b = road[mod(i + k, N)];
      const c = road[mod(i + k + 1, N)];
      s += Math.abs(Math.atan2((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])));
    }
    return s;
  };
  const startPin = pins.find((p) => p.type === 'start');
  let i0 = startPin ? startPin.i : nearest([raw[0][0] * scale, raw[0][1] * scale]).i;
  if (bend(i0) > 0.45) {
    let best = i0;
    let score = Infinity;
    for (let k = -N / 2; k < N / 2; k += 2) {
      const s = bend(mod(i0 + Math.round(k), N)) + (Math.abs(k) / N) * 1.2;
      if (s < score) { score = s; best = mod(i0 + Math.round(k), N); }
    }
    if (best !== i0) {
      const moved = Math.min(mod(best - i0, N), mod(i0 - best, N)) * (length / N);
      if (moved > 12) notes.push(`The start line was on a bend, so I moved it ${Math.round(moved)} units to a straighter spot.`);
      i0 = best;
    }
  }
  road = road.map((_, i) => road[(i + i0) % N]);
  const fOf = (i) => mod(i - i0, N) / N;
  for (const p of pins) p.f = fOf(p.i);

  // Control points: close enough together to keep every corner.
  const every = Math.max(3, Math.round(18 / (length / N)));
  const points2 = [];
  for (let i = 0; i < N; i += every) if (N - i > every / 2 || i === 0) points2.push([r1(road[i][0]), r1(road[i][1])]);

  // Fields on the pieces of road.
  const heights = [];
  const surfaces = [];
  const widths = [];
  const bridges = [];
  const banks = [];
  const segF = segs.map((s) => ({ ...s, f: fOf(nearestRaw(s.from)) }));
  function nearestRaw(k) {
    const c = raw[clamp(k, 0, raw.length - 1)];
    // Look the point up on the rotated road, then undo the rotation.
    let bi = 0;
    let bd = Infinity;
    for (let i = 0; i < N; i++) {
      const d = (road[i][0] - c[0] * scale) ** 2 + (road[i][1] - c[1] * scale) ** 2;
      if (d < bd) { bd = d; bi = i; }
    }
    return mod(bi + i0, N);
  }
  const anyField = segF.some((s) => ['surface', 'width', 'height', 'elevation', 'bank', 'bridge'].some((k) => s.props[k] !== undefined));
  if (anyField) {
    const ordered = segF.slice().sort((a, b) => a.f - b.f);
    ordered.forEach((s, k) => {
      const next = ordered[(k + 1) % ordered.length];
      const span = ordered.length > 1 ? mod(next.f - s.f, 1) : 1;
      const mid = mod(s.f + span / 2, 1);
      const p = s.props;
      if (p.surface !== undefined) {
        const w = surfaceFromWord(p.surface);
        if (w) surfaces.push([r3(s.f), w]);
        else ignored.push(`surface "${p.surface}"`);
      } else if (ordered.some((o) => o.props.surface !== undefined)) surfaces.push([r3(s.f), 'asphalt']);
      const w = p.width !== undefined ? toMeters(p.width) : null;
      if (w) widths.push([r3(mid), r1(clamp(w / 2, 5, 16))]);
      const h = p.height ?? p.elevation;
      if (h !== undefined && toMeters(h) !== null) heights.push([r3(mid), r1(toMeters(h))]);
      if (Number(p.bank)) banks.push({ at: r3(mid), deg: clamp(Number(p.bank), 0, 28), len: Math.round(span * length) });
      if (/^(1|y|yes|true|t)$/i.test(String(p.bridge ?? ''))) bridges.push({ from: r3(s.f), to: r3(mod(s.f + span, 1)) });
    });
  }

  // Heights drawn into the line itself.
  const zs = raw.map((c) => c[2]);
  const zMin = Math.min(...zs);
  const zMax = Math.max(...zs);
  if (!heights.length && zMax - zMin > 1.5) {
    for (let k = 0; k < 40; k++) {
      const c = road[Math.floor((k / 40) * N)];
      let best = 0;
      let bd = Infinity;
      raw.forEach((q, j) => { const d = (q[0] * scale - c[0]) ** 2 + (q[1] * scale - c[1]) ** 2; if (d < bd) { bd = d; best = j; } });
      heights.push([r3(k / 40), r1(raw[best][2] - zMin)]);
    }
    notes.push(`Used the heights in the file: ${Math.round((zMax - zMin) / FT)} feet from low to high.`);
  }

  // Pins that change the road.
  const by = (type) => pins.filter((p) => p.type === type).sort((a, b) => a.f - b.f);
  for (const p of by('height')) heights.push([r3(p.f), r1(p.h)]);
  const hills = by('hill');
  if (hills.length) {
    const reach = clamp(190 / length, 0.04, 0.16);
    const solid = heights.slice();
    for (const p of hills) heights.push([r3(p.f), r1(p.h)]);
    // Come back to the ground between hills, unless another height is already close by.
    for (const p of hills) {
      for (const s of [-1, 1]) {
        const f = mod(p.f + s * reach, 1);
        const close = [...solid, ...hills.map((h) => [h.f, 0])].some(([g]) => g !== p.f && Math.min(mod(g - f, 1), mod(f - g, 1)) < reach * 0.8);
        if (!close) heights.push([r3(f), 0]);
      }
    }
  }
  heights.sort((a, b) => a[0] - b[0]);
  const sp = by('surface');
  if (sp.length) for (const p of sp) surfaces.push([r3(p.f), p.s]);
  surfaces.sort((a, b) => a[0] - b[0]);
  const wp = by('width');
  wp.forEach((p, k) => {
    const w = r1(clamp(p.w / 2, 5, 16));
    const next = wp[(k + 1) % wp.length];
    widths.push([r3(p.f), w]);
    if (wp.length > 1) widths.push([r3(mod(p.f + mod(next.f - p.f, 1) - Math.min(0.02, mod(next.f - p.f, 1) / 3), 1)), w]);
  });
  widths.sort((a, b) => a[0] - b[0]);
  for (const p of by('bank')) banks.push({ at: r3(p.f), deg: p.deg, len: 130 });
  const toggles = (type) => {
    const list = by(type);
    const out = [];
    list.forEach((p, k) => {
      if (!p.on) return;
      let end = null;
      for (let q = 1; q <= list.length; q++) { const o = list[(k + q) % list.length]; if (!o.on) { end = o; break; } }
      out.push({ from: r3(p.f), to: r3(end ? end.f : mod(p.f + 100 / length, 1)) });
    });
    return out;
  };
  bridges.push(...toggles('bridge'));
  // A height pin right where the road crosses itself could mean either level. If one of them is
  // the bridge, that is the one.
  const inBridge = (f) => bridges.some((b) => mod(f - b.from, 1) <= mod(b.to - b.from, 1));
  for (const h of heights) {
    const p = [...by('height'), ...hills].find((q) => r3(q.f) === h[0]);
    if (!p || h[1] < 2 || inBridge(h[0])) continue;
    const c = road[mod(Math.round(p.f * N), N)];
    for (let i = 0; i < N; i++) {
      const f = i / N;
      if (inBridge(f) && dist(road[i], c) < 14) { h[0] = r3(f); break; }
    }
  }
  // A bridge with no height of its own lifts itself clear of the road below.
  for (const b of bridges) {
    const span = mod(b.to - b.from, 1);
    const run = 100 / length;
    const reach = (f) => mod(f - (b.from - run), 1) <= span + 2 * run;
    if (heights.some(([f, y]) => reach(f) && y > 2)) continue;
    const mid = b.from + span / 2;
    for (let k = heights.length - 1; k >= 0; k--) if (reach(heights[k][0])) heights.splice(k, 1);
    heights.push([r3(mod(b.from - run, 1)), 0], [r3(mod(mid - 14 / length, 1)), 8.5], [r3(mod(mid + 14 / length, 1)), 8.5], [r3(mod(b.to + run, 1)), 0]);
  }
  heights.sort((a, b) => a[0] - b[0]);
  const ramps = by('jump').map((p) => ({ at: r3(p.f), len: r1(p.h * 4.4 + 2), h: r1(p.h) }));

  const def = {
    id: slug(opts.name || roadName || geo.title || 'my track'),
    name: opts.name || roadName || geo.title || 'My Track',
    halfWidth: r1(halfWidth),
    laps: 3,
    seed: 7,
    trees: 320,
    points: points2,
  };
  def.short = def.name;
  def.bannerText = def.name.toUpperCase().slice(0, 18);
  if (heights.length) def.heights = heights;
  if (widths.length) def.widths = widths;
  if (surfaces.length) def.surfaces = surfaces;
  if (banks.length) def.banks = banks;
  if (ramps.length) def.ramps = ramps;
  if (bridges.length) def.bridges = bridges;
  const openEdges = toggles('open');
  if (openEdges.length) def.open = openEdges;
  const items = {};
  const lane = (p) => clamp(p.lat / halfWidth, -0.75, 0.75);
  if (by('boxes').length) items.boxes = by('boxes').map((p) => r3(p.f));
  if (by('pads').length) items.pads = by('pads').map((p) => ({ f: r3(p.f), lat: r3(lane(p)) }));
  if (by('coins').length) items.coins = by('coins').map((p) => r3(p.f));
  const hz = [...by('oil'), ...by('cones')];
  if (hz.length) items.hazards = hz.map((p) => ({ f: r3(p.f), type: p.type, lat: r3(lane(p)) }));
  if (Object.keys(items).length) def.items = items;
  const signs = by('sign');
  if (signs.length) def.signSpots = signs.map((p) => ({ f: r3(p.f), side: p.lat < 0 ? -1 : 1, text: p.text }));
  else def.signs = ['MUNCIE', 'GO!', def.bannerText];
  const marks = by('landmark');
  if (marks.length) {
    def.landmarks = marks.map((p) => ({ f: r3(p.f), lat: r1(Math.sign(p.lat || 1) * Math.max(Math.abs(p.lat), halfWidth + 22)), name: p.name }));
    def.clearings = def.landmarks.map((m) => ({ f: m.f, lat: m.lat, r: 16 }));
  }

  // Shortcuts: where each end meets the road, and the points in between.
  if (cuts.length) {
    const main = new TrackData(def);
    const list = [];
    for (const c of cuts) {
      let pts = c.coords.map(flat).map((q) => [q[0] * scale, q[1] * scale]);
      const end = (q) => main.project(q[0], q[1], -1);
      let a = end(pts[0]);
      let b = end(pts[pts.length - 1]);
      const near = (q) => Math.abs(q.lat) < main.wallAt(q.i) + 14;
      if (!near(a) || !near(b)) { ignored.push(`"${c.name}" because its ends do not both touch the road`); continue; }
      // Drive it in the direction that skips the shorter stretch of road.
      if (mod(b.s - a.s, 1) > 0.5) { pts.reverse(); [a, b] = [b, a]; }
      const span = mod(b.s - a.s, 1) * main.length;
      const dense = [];
      for (let k = 0; k < pts.length - 1; k++) for (let u = 0; u < 1; u += 0.1) dense.push([pts[k][0] + (pts[k + 1][0] - pts[k][0]) * u, pts[k][1] + (pts[k + 1][1] - pts[k][1]) * u]);
      const clear = dense.filter((q) => { const p = end(q); return Math.abs(p.lat) > main.wallAt(p.i) + 6; });
      if (span < 90 || clear.length < 2) { ignored.push(`"${c.name}" because it is too short or too close to the road`); continue; }
      const keep = [clear[0]];
      for (const q of clear) { const l = keep[keep.length - 1]; if (Math.hypot(q[0] - l[0], q[1] - l[1]) > 34) keep.push(q); }
      const word = (c.name || '').replace(/^\s*[a-z]+( ?cut| ?through)?/i, '').split(/[\s,]+/).map((w) => surfaceFromWord(w)).find(Boolean);
      const branch = { from: r3(a.s), to: r3(b.s), halfWidth: r1(Math.max(5.6, halfWidth * 0.7)), cpu: 0.4, points: keep.map((q) => [r1(q[0]), r1(q[1])]) };
      if (word && word !== 'asphalt') branch.surfaces = [[0, word]];
      list.push(branch);
    }
    if (list.length) {
      def.branches = list;
      notes.push(`Found ${list.length} shortcut${list.length > 1 ? 's' : ''}.`);
    }
  }

  // Make sure the start grid sits on level, solid road.
  const t = new TrackData(def);
  for (const r of t.ramps) {
    const past = mod(r.end, t.N) * t.ds;
    if (past < 25 || t.length - past < 40) notes.push('There is a jump right at the start line. Move the start pin or the jump pin.');
  }
  return {
    def,
    report: {
      notes,
      ignored,
      meters,
      pieces: pieces.length,
      scale,
      pins: pins.map((p) => ({ type: p.type, f: p.f, lat: p.lat })),
      origin: { lon: lo, lat: la, kx, kz },
      raw: raw.map((c) => [c[0] * scale, c[1] * scale]),
    },
  };
}

// ---------- the other way: a track as KML, to open and edit in Google Earth ----------

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Write a track definition as KML centered on a place, with a pin for everything on it. */
export function trackToKml(def, { lon, lat, metersPerUnit = 1 }) {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180);
  const kz = 110540;
  const t = new TrackData(def);
  const cx = (t.bounds.minX + t.bounds.maxX) / 2;
  const cz = (t.bounds.minZ + t.bounds.maxZ) / 2;
  const ll = (x, z) => `${(lon + ((x - cx) * metersPerUnit) / kx).toFixed(7)},${(lat - ((z - cz) * metersPerUnit) / kz).toFixed(7)},0`;
  const pin = (name, f, side = 0) => {
    const p = t.at(f, side);
    return `    <Placemark><name>${esc(name)}</name><Point><coordinates>${ll(p.x, p.z)}</coordinates></Point></Placemark>`;
  };
  const ft = (m) => Math.round(m / FT);
  const out = [pin('start', 0)];
  for (const [f, y] of def.heights || []) out.push(pin(`height ${ft(y)}`, f));
  for (const [f, s] of def.surfaces || []) out.push(pin(s, f));
  for (const [f, w] of def.widths || []) out.push(pin(`width ${ft(w * 2)}`, f));
  for (const r of def.ramps || []) out.push(pin(`jump ${ft(r.h)}`, r.at));
  for (const b of def.banks || []) out.push(pin(`bank ${b.deg}`, b.at));
  const line = [];
  const n = Math.max(24, Math.round(t.length / 22));
  for (let k = 0; k <= n; k++) { const p = t.at((k % n) / n); line.push(ll(p.x, p.z)); }
  const cutLines = t.branches.map((b, n) => {
    const at = [];
    for (let q = 0; q <= 24; q++) { const p = b.at(q / 24); at.push(ll(p.x, p.z)); }
    const on = b.surf[Math.floor(b.N / 2)];
    return `<Placemark><name>shortcut${on === 'asphalt' ? '' : ` ${on}`}${t.branches.length > 1 ? ` ${n + 1}` : ''}</name><LineString><tessellate>1</tessellate><coordinates>${at.join(' ')}</coordinates></LineString></Placemark>`;
  }).join('\n    ');
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${esc(def.name)}</name>
    <Style id="road"><LineStyle><color>ffad448e</color><width>6</width></LineStyle></Style>
    <Placemark><name>track</name><styleUrl>#road</styleUrl><LineString><tessellate>1</tessellate><coordinates>${line.join(' ')}</coordinates></LineString></Placemark>
    ${cutLines}
${out.join('\n')}
  </Document>
</kml>
`;
}
