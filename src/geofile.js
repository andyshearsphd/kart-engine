// Reads map files into plain features. No dependencies, works in browsers and Node.
//   .kmz        Google Earth (a zip with a KML inside)
//   .kml        Google Earth, QGIS, ArcGIS
//   .geojson    QGIS, ArcGIS Pro, Google Earth web
//
// readGeoFile(bytes, fileName) resolves to { title, features }, each feature being
//   { kind: 'line' | 'point' | 'polygon', name, props, coords: [[lon, lat, height], ...] }

// ---------- zip ----------

async function inflate(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser is too old to open a KMZ. Save the file as KML in Google Earth and try that.');
  }
  const ds = new DecompressionStream('deflate-raw');
  const out = new Response(new Blob([bytes]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}

/** List and unpack a zip. Returns [{ name, read() }]. */
export function openZip(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= 0 && i > bytes.length - 66000; i--) {
    if (v.getUint32(i, true) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error('That KMZ looks damaged: no file list inside.');
  const count = v.getUint16(end + 10, true);
  let p = v.getUint32(end + 16, true);
  const files = [];
  for (let k = 0; k < count; k++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('That KMZ looks damaged: the file list does not add up.');
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extra = v.getUint16(p + 30, true);
    const comment = v.getUint16(p + 32, true);
    const at = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    files.push({
      name,
      async read() {
        const start = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
        const raw = bytes.subarray(start, start + size);
        if (method === 0) return raw;
        if (method === 8) return inflate(raw);
        throw new Error('That KMZ uses a kind of compression this tool cannot open.');
      },
    });
    p += 46 + nameLen + extra + comment;
  }
  return files;
}

// ---------- xml ----------

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const unescape = (s) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
  if (e[0] === '#') {
    const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
  }
  return ENT[e] ?? m;
});

/** A small XML reader: { tag, attrs, text, kids }. Namespace prefixes are dropped. */
export function parseXml(src) {
  const root = { tag: '#', attrs: {}, text: '', kids: [] };
  const stack = [root];
  let i = 0;
  while (i < src.length) {
    const here = stack[stack.length - 1];
    const lt = src.indexOf('<', i);
    if (lt < 0) break;
    if (lt > i) here.text += unescape(src.slice(i, lt));
    if (src.startsWith('<!--', lt)) { const e = src.indexOf('-->', lt); i = e < 0 ? src.length : e + 3; continue; }
    if (src.startsWith('<![CDATA[', lt)) {
      const e = src.indexOf(']]>', lt);
      here.text += src.slice(lt + 9, e < 0 ? src.length : e);
      i = e < 0 ? src.length : e + 3;
      continue;
    }
    if (src[lt + 1] === '?' || src[lt + 1] === '!') { const e = src.indexOf('>', lt); i = e < 0 ? src.length : e + 1; continue; }
    // Find the end of the tag, minding quotes.
    let e = lt + 1;
    let q = null;
    while (e < src.length && (q || src[e] !== '>')) {
      if (q) { if (src[e] === q) q = null; } else if (src[e] === '"' || src[e] === "'") q = src[e];
      e++;
    }
    const body = src.slice(lt + 1, e);
    i = e + 1;
    if (body[0] === '/') {
      const tag = body.slice(1).trim().replace(/^.*:/, '');
      for (let k = stack.length - 1; k > 0; k--) if (stack[k].tag === tag) { stack.length = k; break; }
      continue;
    }
    const selfClose = body.endsWith('/');
    const m = /^([^\s/]+)/.exec(body);
    if (!m) continue;
    const node = { tag: m[1].replace(/^.*:/, ''), attrs: {}, text: '', kids: [] };
    for (const a of body.slice(m[1].length).matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) node.attrs[a[1].replace(/^.*:/, '')] = unescape(a[3] ?? a[4] ?? '');
    here.kids.push(node);
    if (!selfClose) stack.push(node);
  }
  return root;
}

const kid = (n, tag) => n.kids.find((k) => k.tag === tag);
const kidText = (n, tag) => (kid(n, tag)?.text || '').trim();
const plain = (html) => unescape(String(html || '').replace(/<br\s*\/?>|<\/(p|div|tr|li)>/gi, '\n').replace(/<[^>]+>/g, ' ')).trim();

// "surface: dirt" lines in a description become properties.
function propsFromText(text, into) {
  for (const line of plain(text).split(/[\n;]+/)) {
    const m = /^\s*([a-z][a-z _]{1,18}?)\s*[:=]\s*(.+?)\s*$/i.exec(line);
    if (m) into[m[1].trim().toLowerCase()] = m[2];
  }
}

const parseCoords = (text) => text.trim().split(/\s+/).map((c) => c.split(',').map(Number)).filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1])).map((c) => [c[0], c[1], Number.isFinite(c[2]) ? c[2] : 0]);

function readKml(text) {
  const xml = parseXml(text);
  const features = [];
  let title = '';
  const geoms = (n, out) => {
    for (const g of n.kids) {
      if (g.tag === 'Point') out.push(['point', parseCoords(kidText(g, 'coordinates'))]);
      else if (g.tag === 'LineString' || g.tag === 'LinearRing') out.push(['line', parseCoords(kidText(g, 'coordinates')), kidText(g, 'altitudeMode')]);
      else if (g.tag === 'Polygon') {
        const ring = kid(kid(g, 'outerBoundaryIs') || g, 'LinearRing');
        if (ring) out.push(['polygon', parseCoords(kidText(ring, 'coordinates')), kidText(g, 'altitudeMode')]);
      } else if (g.tag === 'Track') {
        out.push(['line', g.kids.filter((k) => k.tag === 'coord').map((k) => k.text.trim().split(/\s+/).map(Number)).map((c) => [c[0], c[1], c[2] || 0]), kidText(g, 'altitudeMode')]);
      } else if (g.tag === 'MultiGeometry' || g.tag === 'MultiTrack') geoms(g, out);
    }
    return out;
  };
  const walk = (n) => {
    for (const k of n.kids) {
      if (k.tag === 'Document' || k.tag === 'Folder' || k.tag === 'kml') {
        if (!title && k.tag !== 'kml') title = kidText(k, 'name');
        walk(k);
      } else if (k.tag === 'Placemark') {
        const props = {};
        propsFromText(kidText(k, 'description'), props);
        const ext = kid(k, 'ExtendedData');
        if (ext) {
          for (const d of ext.kids) {
            if (d.tag === 'Data') props[(d.attrs.name || '').toLowerCase()] = kidText(d, 'value');
            if (d.tag === 'SchemaData') for (const s of d.kids) props[(s.attrs.name || '').toLowerCase()] = s.text.trim();
          }
        }
        const name = plain(kidText(k, 'name'));
        for (const [kind, coords, mode] of geoms(k, [])) {
          if (!coords.length) continue;
          // Heights only count when the drawing says they do. Paths draped on the ground carry junk.
          const useZ = kind === 'point' ? false : /absolute|relative/i.test(mode || '');
          features.push({ kind, name, props, coords: useZ ? coords : coords.map((c) => [c[0], c[1], 0]) });
        }
      }
    }
  };
  walk(xml);
  return { title, features };
}

// ---------- geojson ----------

function readGeoJson(text) {
  const doc = JSON.parse(text);
  const features = [];
  const c3 = (c) => [Number(c[0]), Number(c[1]), Number(c[2]) || 0];
  const add = (g, props) => {
    if (!g) return;
    const lower = {};
    for (const [k, v] of Object.entries(props || {})) if (v !== null && v !== '') lower[k.toLowerCase()] = v;
    const name = String(lower.name ?? lower.title ?? lower.label ?? '');
    const push = (kind, coords) => features.push({ kind, name, props: lower, coords: coords.map(c3) });
    switch (g.type) {
      case 'Point': push('point', [g.coordinates]); break;
      case 'MultiPoint': for (const p of g.coordinates) push('point', [p]); break;
      case 'LineString': push('line', g.coordinates); break;
      case 'MultiLineString': for (const l of g.coordinates) push('line', l); break;
      case 'Polygon': push('polygon', g.coordinates[0]); break;
      case 'MultiPolygon': for (const p of g.coordinates) push('polygon', p[0]); break;
      case 'GeometryCollection': for (const x of g.geometries) add(x, props); break;
      default: break;
    }
  };
  if (doc.type === 'FeatureCollection') for (const f of doc.features || []) add(f.geometry, f.properties);
  else if (doc.type === 'Feature') add(doc.geometry, doc.properties);
  else if (doc.type) add(doc, {});
  else throw new Error('That JSON file is not GeoJSON.');
  const crs = doc.crs?.properties?.name || '';
  if (crs && !/CRS84|4326/.test(crs)) throw new Error(`That GeoJSON uses ${crs}. Export it again in WGS 84 (EPSG:4326).`);
  return { title: doc.name || '', features };
}

/** Open a KMZ, KML or GeoJSON file. */
export async function readGeoFile(bytes, fileName = '') {
  if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
  if (!bytes.length) throw new Error('That file is empty.');
  let text;
  let inner = fileName;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const files = openZip(bytes).filter((f) => !/(^|\/)(__MACOSX|\.)/.test(f.name));
    const pick = files.find((f) => /^doc\.kml$/i.test(f.name)) || files.find((f) => /\.kml$/i.test(f.name)) || files.find((f) => /\.(geo)?json$/i.test(f.name));
    if (!pick) throw new Error(files.some((f) => /\.shp$/i.test(f.name)) ? 'That is a zipped shapefile. Export it as GeoJSON or KML instead.' : 'There is no KML inside that KMZ.');
    text = new TextDecoder().decode(await pick.read());
    inner = pick.name;
  } else {
    const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
    text = new TextDecoder(utf16 ? (bytes[0] === 0xff ? 'utf-16le' : 'utf-16be') : 'utf-8').decode(bytes);
  }
  text = text.replace(/^\uFEFF/, '').trimStart();
  let out;
  if (text[0] === '{') out = readGeoJson(text);
  else if (/<kml|<Placemark|<Document/i.test(text)) out = readKml(text);
  else throw new Error('That does not look like a KMZ, KML or GeoJSON file.');
  if (!out.title) out.title = fileName.replace(/^.*[\\/]/, '').replace(/\.(kmz|kml|geojson|json)$/i, '').replace(/[_-]+/g, ' ');
  out.inner = inner;
  return out;
}
