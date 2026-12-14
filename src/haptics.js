// Haptic feedback.
// - Android (Chrome and others): navigator.vibrate.
// - iPhone: Safari has no vibrate. iOS 17.4 and later tick when a hidden "switch" checkbox
//   is toggled, so this clicks one. That path is a best effort and may only fire from inside
//   a touch handler on some iOS versions, so it is unverified until tested on a device.

const PATTERNS = {
  tick: [8],
  hop: [14],
  tier: [10, 40, 12],
  boost: [30, 30, 30, 30, 60],
  bump: [22],
  wall: [48],
  go: [60],
  finish: [40, 60, 40, 60, 120],
  roll: [5],
  get: [14, 30, 14],
  throw: [12],
  drop: [18],
  coin: [6],
  pad: [26, 20, 40],
  hit: [60, 40, 60, 40, 90],
  flat: [120],
  blocked: [18, 20, 18],
  honk: [40, 50, 40],
  golden: [20, 30, 20, 30, 20, 30, 60],
  cone: [20],
  nicehit: [12, 30, 12],
};

export class Haptics {
  constructor({ enabled = true } = {}) {
    this.enabled = enabled;
    this.canVibrate = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
    this._label = null;
    this._lastTick = 0;
    const ua = navigator.userAgent || '';
    const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    if (!this.canVibrate && ios) this._buildSwitch();
  }

  get supported() {
    return this.canVibrate || !!this._label;
  }

  _buildSwitch() {
    const label = document.createElement('label');
    label.style.cssText = 'position:fixed;left:0;top:0;width:44px;height:44px;opacity:0.01;pointer-events:none;z-index:-1;';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    label.appendChild(input);
    document.body.appendChild(label);
    this._label = label;
  }

  _tick() {
    if (!this._label) return;
    const now = performance.now();
    if (now - this._lastTick < 25) return;
    this._lastTick = now;
    this._label.click();
  }

  /** Play a named pattern, or pass an array of ms values [pulse, gap, pulse, ...]. */
  play(nameOrPattern) {
    if (!this.enabled) return;
    const pat = Array.isArray(nameOrPattern) ? nameOrPattern : PATTERNS[nameOrPattern];
    if (!pat) return;
    if (this.canVibrate) {
      try {
        navigator.vibrate(pat);
      } catch (e) {
        /* some browsers refuse outside a gesture */
      }
      return;
    }
    if (this._label) {
      let t = 0;
      pat.forEach((ms, i) => {
        if (i % 2 === 0) setTimeout(() => this._tick(), t);
        t += ms;
      });
    }
  }
}
