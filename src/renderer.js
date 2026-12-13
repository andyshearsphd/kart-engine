// Low resolution renderer: draws the 3D scene small and lets CSS scale it up with
// sharp pixels, which gives the chunky Nintendo 64 look.
import * as THREE from 'three';

export class LowResRenderer {
  constructor({ canvas, internalHeight = 240, maxWidth = 480 } = {}) {
    this.canvas = canvas;
    this.internalHeight = internalHeight;
    this.maxWidth = maxWidth;
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.gl.setPixelRatio(1);
    this.aspect = 16 / 9;
    this.resize();
    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    window.addEventListener('orientationchange', this._onResize);
  }

  resize() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const ih = this.internalHeight;
    const iw = Math.max(2, Math.min(this.maxWidth, Math.round((ih * w) / h)));
    this.gl.setSize(iw, ih, false);
    this.aspect = iw / ih;
  }

  render(scene, camera) {
    if (camera.aspect !== this.aspect) {
      camera.aspect = this.aspect;
      camera.updateProjectionMatrix();
    }
    this.gl.render(scene, camera);
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('orientationchange', this._onResize);
    this.gl.dispose();
  }
}
