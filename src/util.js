// Small shared helpers for kart-engine. The pure math lives in math.js.
import * as THREE from 'three';
export * from './math.js';

// Draw into a canvas and return a Three texture. Used for every texture in the engine,
// so no image files are needed.
export function canvasTexture(w, h, draw, opts = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = false;
  t.minFilter = opts.nearest ? THREE.NearestFilter : THREE.LinearFilter;
  t.magFilter = opts.nearest ? THREE.NearestFilter : THREE.LinearFilter;
  if (opts.repeat) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
  }
  t.needsUpdate = true;
  return t;
}
