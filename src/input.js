// Player input: keyboard on desktop, landscape touch controls on a phone.
// Left half of the screen steers like a thumb stick. Right side has GAS, DRIFT and BRAKE.
import { clamp } from './util.js';

export class Input {
  constructor({ root = document.body, touch = 'auto' } = {}) {
    this.state = { steer: 0, gas: false, brake: false, drift: false, item: false };
    this.keys = new Set();
    this._kbd();
    const wantTouch = touch === true || (touch === 'auto' && (navigator.maxTouchPoints > 0 || 'ontouchstart' in window));
    this.ui = null;
    if (wantTouch) this._buildTouch(root);
    this._touchSteer = 0;
    this._touch = { gas: false, brake: false, drift: false, item: false };
  }

  _kbd() {
    const map = (e) => e.code;
    window.addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
      this.keys.add(map(e));
    });
    window.addEventListener('keyup', (e) => this.keys.delete(map(e)));
    window.addEventListener('blur', () => this.keys.clear());
  }

  _buildTouch(root) {
    const wrap = document.createElement('div');
    wrap.id = 'touch-ui';
    wrap.innerHTML = `
      <div class="t-steer" data-role="steer"><div class="t-ring"><div class="t-knob"></div></div><span class="t-hint">STEER</span></div>
      <div class="t-btn t-brake" data-role="brake">BRAKE</div>
      <div class="t-btn t-drift" data-role="drift">DRIFT</div>
      <div class="t-btn t-gas" data-role="gas">GAS</div>
      <div class="t-btn t-item" data-role="item"><canvas class="t-item-ic" width="96" height="96"></canvas><span class="t-item-n"></span></div>`;
    root.appendChild(wrap);
    this.ui = wrap;
    this.itemCanvas = wrap.querySelector('.t-item-ic');
    this.itemCount = wrap.querySelector('.t-item-n');
    const steerEl = wrap.querySelector('.t-steer');
    const ring = wrap.querySelector('.t-ring');
    const knob = wrap.querySelector('.t-knob');
    const hint = wrap.querySelector('.t-hint');
    let steerId = null;
    let ox = 0;
    const R = 70;
    const move = (x) => {
      const dx = clamp(x - ox, -R, R);
      this._touchSteer = dx / R;
      knob.style.transform = `translate(${dx}px, 0)`;
    };
    steerEl.addEventListener('pointerdown', (e) => {
      if (steerId !== null) return;
      steerId = e.pointerId;
      steerEl.setPointerCapture(e.pointerId);
      ox = e.clientX;
      ring.style.left = `${e.clientX - steerEl.getBoundingClientRect().left}px`;
      ring.style.top = `${e.clientY - steerEl.getBoundingClientRect().top}px`;
      ring.classList.add('on');
      hint.style.display = 'none';
      move(e.clientX);
      e.preventDefault();
    });
    steerEl.addEventListener('pointermove', (e) => {
      if (e.pointerId === steerId) move(e.clientX);
    });
    const endSteer = (e) => {
      if (e.pointerId !== steerId) return;
      steerId = null;
      this._touchSteer = 0;
      ring.classList.remove('on');
      ring.style.left = '';
      ring.style.top = '';
      hint.style.display = '';
      knob.style.transform = 'translate(0,0)';
    };
    steerEl.addEventListener('pointerup', endSteer);
    steerEl.addEventListener('pointercancel', endSteer);

    for (const el of wrap.querySelectorAll('.t-btn')) {
      const role = el.dataset.role;
      let id = null;
      el.addEventListener('pointerdown', (e) => {
        id = e.pointerId;
        el.setPointerCapture(e.pointerId);
        this._touch[role] = true;
        el.classList.add('down');
        e.preventDefault();
      });
      const up = (e) => {
        if (e.pointerId !== id) return;
        id = null;
        this._touch[role] = false;
        el.classList.remove('down');
      };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    }
    wrap.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  showTouch(on) {
    if (this.ui) this.ui.style.display = on ? 'block' : 'none';
  }

  poll() {
    const k = this.keys;
    let steer = 0;
    if (k.has('ArrowLeft') || k.has('KeyA')) steer -= 1;
    if (k.has('ArrowRight') || k.has('KeyD')) steer += 1;
    if (this._touchSteer) steer = this._touchSteer;
    const s = this.state;
    s.steer = clamp(steer, -1, 1);
    s.gas = k.has('ArrowUp') || k.has('KeyW') || this._touch.gas;
    s.brake = k.has('ArrowDown') || k.has('KeyS') || this._touch.brake;
    s.item = k.has('KeyE') || k.has('KeyF') || k.has('ControlLeft') || k.has('ControlRight') || this._touch.item;
    s.drift = k.has('Space') || k.has('ShiftLeft') || k.has('ShiftRight') || this._touch.drift;
    return s;
  }
}
