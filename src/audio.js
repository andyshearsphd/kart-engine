// Sound and music, synthesized live with Web Audio. No audio files.
// Browsers (and iPhones in particular) only allow audio after a tap, so call unlock()
// from a click or touch handler. On iPhone the silent switch also mutes web audio.

const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

// An original 8 bar loop: bright, C major, built from four chords.
const CHORD_ROOTS = [48, 43, 45, 41, 48, 43, 45, 41];
const LEAD = [
  [72, null, 76, null, 79, 76, 72, null],
  [74, null, 79, null, 83, 79, 74, null],
  [76, null, 81, null, 84, 81, 76, null],
  [77, null, 81, null, 84, null, 81, 77],
  [79, 79, null, 76, 72, null, 76, 79],
  [79, 79, null, 74, 71, null, 74, 79],
  [81, 81, null, 76, 72, null, 76, 81],
  [84, 81, null, 77, 81, null, 84, null],
];
const BPM = 152;

export class Sfx {
  constructor({ sound = true, music = true } = {}) {
    this.soundOn = sound;
    this.musicOn = music;
    this.ctx = null;
    this.engine = null;
    this.musicPlaying = false;
    this._step = 0;
    this._next = 0;
    this._timer = null;
    this._last = {};
  }

  get ready() {
    return !!this.ctx;
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        this.ctx = new AC();
      } catch (e) {
        return;
      }
      const c = this.ctx;
      this.master = c.createGain();
      this.master.gain.value = 0.9;
      const comp = c.createDynamicsCompressor();
      this.master.connect(comp);
      comp.connect(c.destination);
      this.sfxBus = c.createGain();
      this.sfxBus.gain.value = this.soundOn ? 1 : 0;
      this.sfxBus.connect(this.master);
      this.musicBus = c.createGain();
      this.musicBus.gain.value = this.musicOn ? 0.16 : 0;
      this.musicBus.connect(this.master);
      // One second of white noise, reused everywhere.
      const len = c.sampleRate;
      this.noise = c.createBuffer(1, len, c.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this._buildEngine();
      // iOS wants a sound started inside the tap.
      const b = c.createBufferSource();
      b.buffer = c.createBuffer(1, 1, 22050);
      b.connect(c.destination);
      b.start(0);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  setSound(on) {
    this.soundOn = on;
    if (this.ctx) this.sfxBus.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.02);
  }

  setMusic(on) {
    this.musicOn = on;
    if (this.ctx) this.musicBus.gain.setTargetAtTime(on ? 0.16 : 0, this.ctx.currentTime, 0.05);
  }

  suspend() {
    if (this.ctx && this.ctx.state === 'running') this.ctx.suspend();
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }

  // ---------- continuous sounds ----------

  _buildEngine() {
    const c = this.ctx;
    const out = c.createGain();
    out.gain.value = 0;
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 600;
    const o1 = c.createOscillator();
    o1.type = 'sawtooth';
    const o2 = c.createOscillator();
    o2.type = 'square';
    const g2 = c.createGain();
    g2.gain.value = 0.5;
    o1.connect(filter);
    o2.connect(g2);
    g2.connect(filter);
    filter.connect(out);
    out.connect(this.sfxBus);
    o1.start();
    o2.start();

    // Tire screech while drifting.
    const sn = c.createBufferSource();
    sn.buffer = this.noise;
    sn.loop = true;
    const sf = c.createBiquadFilter();
    sf.type = 'bandpass';
    sf.frequency.value = 1800;
    sf.Q.value = 7;
    const sg = c.createGain();
    sg.gain.value = 0;
    sn.connect(sf);
    sf.connect(sg);
    sg.connect(this.sfxBus);
    sn.start();

    // Gravel rumble when off the road.
    const rn = c.createBufferSource();
    rn.buffer = this.noise;
    rn.loop = true;
    const rf = c.createBiquadFilter();
    rf.type = 'lowpass';
    rf.frequency.value = 500;
    const rg = c.createGain();
    rg.gain.value = 0;
    rn.connect(rf);
    rf.connect(rg);
    rg.connect(this.sfxBus);
    rn.start();

    this.engine = { out, filter, o1, o2, sg, sf, rg };
  }

  /** Call every frame with the player's kart while racing. */
  update(kart, S = 1, active = true) {
    if (!this.ctx || !this.engine) return;
    const e = this.engine;
    const t = this.ctx.currentTime;
    if (!active || !kart) {
      e.out.gain.setTargetAtTime(0, t, 0.05);
      e.sg.gain.setTargetAtTime(0, t, 0.05);
      e.rg.gain.setTargetAtTime(0, t, 0.05);
      return;
    }
    const frac = Math.min(1.2, Math.abs(kart.spd) / (36 * S));
    const boost = kart.boostT > 0 ? 1 : 0;
    const f = 52 + frac * 130 + boost * 35;
    e.o1.frequency.setTargetAtTime(f, t, 0.05);
    e.o2.frequency.setTargetAtTime(f * 0.5, t, 0.05);
    e.filter.frequency.setTargetAtTime(380 + frac * 900 + boost * 500, t, 0.08);
    e.out.gain.setTargetAtTime(0.1 + frac * 0.07, t, 0.06);
    const drift = kart.drifting ? 0.07 + kart.driftTier * 0.02 : 0;
    e.sg.gain.setTargetAtTime(drift, t, 0.04);
    e.sf.frequency.setTargetAtTime(1500 + kart.driftTier * 500, t, 0.1);
    const rough = kart.offroad && frac > 0.1 ? 0.1 * Math.min(1, frac * 1.5) : 0;
    e.rg.gain.setTargetAtTime(rough, t, 0.05);
  }

  // ---------- one shots ----------

  _tone(freq, dur, type = 'square', vol = 0.18, slideTo = null, delay = 0) {
    const c = this.ctx;
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g);
    g.connect(this.sfxBus);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  _burst(dur, f0, f1, vol = 0.3, type = 'lowpass', delay = 0) {
    const c = this.ctx;
    const t = c.currentTime + delay;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    f.Q.value = type === 'bandpass' ? 2 : 0.7;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f);
    f.connect(g);
    g.connect(this.sfxBus);
    s.start(t);
    s.stop(t + dur + 0.02);
  }

  play(name, arg) {
    if (!this.ctx || !this.soundOn || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    // Don't let repeated events stack into noise.
    const gap = { bump: 0.18, wall: 0.2 }[name] ?? 0;
    if (gap && now - (this._last[name] ?? -9) < gap) return;
    this._last[name] = now;
    switch (name) {
      case 'beep':
        this._tone(440, 0.2, 'square', 0.16);
        break;
      case 'go':
        this._tone(880, 0.6, 'square', 0.18);
        this._tone(1320, 0.6, 'triangle', 0.12);
        break;
      case 'hop':
        this._tone(380, 0.09, 'square', 0.1, 760);
        break;
      case 'tier':
        if (arg === 2) {
          this._tone(1175, 0.1, 'triangle', 0.16);
          this._tone(1568, 0.14, 'triangle', 0.16, null, 0.09);
        } else {
          this._tone(880, 0.12, 'triangle', 0.16);
        }
        break;
      case 'boost':
        this._burst(0.7, 300, 3500, 0.35, 'bandpass');
        this._tone(180, 0.6, 'sawtooth', 0.12, 700);
        break;
      case 'bump':
        this._burst(0.12, 800, 150, 0.3);
        this._tone(140, 0.12, 'sine', 0.25, 60);
        break;
      case 'wall':
        this._burst(0.22, 1200, 120, 0.45);
        this._tone(100, 0.25, 'sine', 0.35, 40);
        break;
      case 'finish':
        [523, 659, 784, 1047].forEach((f, i) => this._tone(f, 0.22, 'square', 0.14, null, i * 0.11));
        this._tone(1047, 0.7, 'triangle', 0.14, null, 0.46);
        break;
      default:
        break;
    }
  }

  // ---------- music ----------

  startMusic() {
    if (!this.ctx || this.musicPlaying) return;
    this.musicPlaying = true;
    this._step = 0;
    this._next = this.ctx.currentTime + 0.1;
    this._timer = setInterval(() => this._schedule(), 90);
  }

  stopMusic() {
    this.musicPlaying = false;
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
  }

  _note(m, t, dur, type, vol) {
    const c = this.ctx;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.value = midiHz(m);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g);
    g.connect(this.musicBus);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  _drum(t, kind) {
    const c = this.ctx;
    if (kind === 'kick') {
      const o = c.createOscillator();
      const g = c.createGain();
      o.frequency.setValueAtTime(150, t);
      o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
      g.gain.setValueAtTime(0.9, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      o.connect(g);
      g.connect(this.musicBus);
      o.start(t);
      o.stop(t + 0.2);
      return;
    }
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = kind === 'snare' ? 1500 : 6000;
    const g = c.createGain();
    const dur = kind === 'snare' ? 0.12 : 0.03;
    g.gain.setValueAtTime(kind === 'snare' ? 0.5 : 0.12, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f);
    f.connect(g);
    g.connect(this.musicBus);
    s.start(t);
    s.stop(t + dur + 0.02);
  }

  _schedule() {
    if (!this.ctx || !this.musicPlaying) return;
    const eighth = 60 / BPM / 2;
    while (this._next < this.ctx.currentTime + 0.35) {
      const bar = Math.floor(this._step / 8) % 8;
      const s = this._step % 8;
      const root = CHORD_ROOTS[bar];
      const t = this._next;
      // Bass.
      const bass = [0, null, 12, null, 0, null, 12, 7][s];
      if (bass !== null) this._note(root + bass, t, eighth * 1.7, 'square', 0.32);
      // Lead.
      const n = LEAD[bar][s];
      if (n !== null) this._note(n, t, eighth * 1.5, 'triangle', 0.55);
      // Drums.
      if (s === 0 || s === 4) this._drum(t, 'kick');
      if (s === 2 || s === 6) this._drum(t, 'snare');
      this._drum(t, 'hat');
      this._step++;
      this._next += eighth;
    }
  }
}
