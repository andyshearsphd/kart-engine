// Sound and music, synthesized live with Web Audio. No audio files.
// Browsers (and iPhones in particular) only allow audio after a tap, so call unlock()
// from a click or touch handler. On iPhone the silent switch also mutes web audio.

import { makeSong, VOICES } from './songs.js';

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
const BPM = 132;
// Chord tones for the pad, one chord per bar (matches CHORD_ROOTS).
const CHORD_TYPES = [[0, 4, 7, 11], [0, 4, 7, 10], [0, 3, 7, 10], [0, 4, 7, 11], [0, 4, 7, 11], [0, 4, 7, 10], [0, 3, 7, 10], [0, 4, 7, 14]];

const THEME = { bpm: BPM, roots: CHORD_ROOTS, types: CHORD_TYPES, lead: LEAD, bars: 8, voice: VOICES.brass, swing: 0.14, pad: 1, band: { bass: [0, null, null, 0, null, 12, null, null, 0, null, 7, null, null, 12, null, 5], kick: 'x...x...x...x...', snare: '....x.......x...', hat: 'x.oxx.oxx.oxx.ox', stab: [6, 14] } };

const clampNote = (v) => Math.max(0.78, Math.min(1.3, v));

export class Sfx {
  constructor({ sound = true, music = true } = {}) {
    this.soundOn = sound;
    this.musicOn = music;
    this.ctx = null;
    this.engine = null;
    this.musicPlaying = false;
    this.song = THEME;
    this.hurry = false;
    this._songs = new Map();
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
      this.musicBus.gain.value = this.musicOn ? 0.2 : 0;
      this.musicBus.connect(this.master);
      // Music goes through a small generated reverb and a soft echo so it sounds like a room, not a chip.
      this.musicIn = c.createGain();
      this.musicIn.connect(this.musicBus);
      const verb = c.createConvolver();
      const rl = Math.floor(c.sampleRate * 1.4);
      const ir = c.createBuffer(2, rl, c.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        for (let i = 0; i < rl; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / rl, 2.6);
      }
      verb.buffer = ir;
      const vg = c.createGain();
      vg.gain.value = 0.28;
      this.musicIn.connect(verb);
      verb.connect(vg);
      vg.connect(this.musicBus);
      const dly = c.createDelay(1);
      this._delay = dly;
      dly.delayTime.value = (60 / this.song.bpm) * 0.75;
      const fb = c.createGain();
      fb.gain.value = 0.28;
      const dlp = c.createBiquadFilter();
      dlp.type = 'lowpass';
      dlp.frequency.value = 2400;
      this.delayIn = c.createGain();
      this.delayIn.gain.value = 0.35;
      this.delayIn.connect(dly);
      dly.connect(dlp);
      dlp.connect(fb);
      fb.connect(dly);
      dlp.connect(this.musicBus);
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
    if (this.ctx) this.musicBus.gain.setTargetAtTime(on ? 0.2 : 0, this.ctx.currentTime, 0.05);
  }

  /**
   * Change the music. recipe is a song recipe (see songs.js), or null for the main theme.
   * hurry plays it faster and higher, for the last lap.
   */
  setSong(recipe, hurry = false) {
    let song = THEME;
    if (recipe && typeof recipe === 'object') {
      const key = JSON.stringify(recipe);
      if (!this._songs.has(key)) this._songs.set(key, makeSong(recipe));
      song = this._songs.get(key);
    }
    if (song !== this.song) this._step = 0;
    this.song = song;
    this.hurry = hurry;
    if (this.ctx && this._delay) this._delay.delayTime.value = (60 / (song.bpm * (hurry ? 1.14 : 1))) * 0.75;
    if (this.ctx && this.musicPlaying) this._next = Math.max(this._next, this.ctx.currentTime + 0.05);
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
    // Engine: a soft low motor. Two detuned saws through a low filter, no harsh square buzz.
    const out = c.createGain();
    out.gain.value = 0;
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 400;
    filter.Q.value = 2;
    const o1 = c.createOscillator();
    o1.type = 'sawtooth';
    const o2 = c.createOscillator();
    o2.type = 'sawtooth';
    o2.detune.value = 9;
    const o3 = c.createOscillator();
    o3.type = 'triangle';
    const g3 = c.createGain();
    g3.gain.value = 0.9;
    o1.connect(filter);
    o2.connect(filter);
    o3.connect(g3);
    g3.connect(filter);
    filter.connect(out);
    out.connect(this.sfxBus);
    o1.start();
    o2.start();
    o3.start();

    // Tire squeal while drifting: a wobbling band of noise plus a thin singing tone.
    const sn = c.createBufferSource();
    sn.buffer = this.noise;
    sn.loop = true;
    const sf = c.createBiquadFilter();
    sf.type = 'bandpass';
    sf.frequency.value = 2100;
    sf.Q.value = 9;
    const sg = c.createGain();
    sg.gain.value = 0;
    sn.connect(sf);
    sf.connect(sg);
    sg.connect(this.sfxBus);
    sn.start();
    const sq = c.createOscillator();
    sq.type = 'triangle';
    sq.frequency.value = 1180;
    const sqg = c.createGain();
    sqg.gain.value = 0;
    const lfo = c.createOscillator();
    lfo.frequency.value = 7.5;
    const lfoG = c.createGain();
    lfoG.gain.value = 55;
    lfo.connect(lfoG);
    lfoG.connect(sq.frequency);
    sq.connect(sqg);
    sqg.connect(this.sfxBus);
    sq.start();
    lfo.start();

    // Brake squeal: a falling high tone with a rubbery noise bed.
    const bn = c.createBufferSource();
    bn.buffer = this.noise;
    bn.loop = true;
    const bf = c.createBiquadFilter();
    bf.type = 'bandpass';
    bf.frequency.value = 3000;
    bf.Q.value = 5;
    const bg = c.createGain();
    bg.gain.value = 0;
    bn.connect(bf);
    bf.connect(bg);
    bg.connect(this.sfxBus);
    bn.start();
    const bo = c.createOscillator();
    bo.type = 'sawtooth';
    bo.frequency.value = 1500;
    const bof = c.createBiquadFilter();
    bof.type = 'bandpass';
    bof.frequency.value = 1700;
    bof.Q.value = 12;
    const bog = c.createGain();
    bog.gain.value = 0;
    bo.connect(bof);
    bof.connect(bog);
    bog.connect(this.sfxBus);
    bo.start();

    // Off-road: a quiet crunchy hush.
    const rn = c.createBufferSource();
    rn.buffer = this.noise;
    rn.loop = true;
    const rf = c.createBiquadFilter();
    rf.type = 'lowpass';
    rf.frequency.value = 380;
    const rg = c.createGain();
    rg.gain.value = 0;
    rn.connect(rf);
    rf.connect(rg);
    rg.connect(this.sfxBus);
    rn.start();

    this.engine = { out, filter, o1, o2, o3, sg, sf, sq, sqg, bg, bf, bog, bo, rg };
    this._brakeT = 0;
  }

  /** Call every frame with the player's kart while racing. */
  update(kart, S = 1, active = true) {
    if (!this.ctx || !this.engine) return;
    const e = this.engine;
    const t = this.ctx.currentTime;
    if (!active || !kart) {
      for (const g of [e.out, e.sg, e.sqg, e.bg, e.bog, e.rg]) g.gain.setTargetAtTime(0, t, 0.05);
      return;
    }
    const frac = Math.min(1.2, Math.abs(kart.spd) / (36 * S));
    const boost = kart.boostT > 0 ? 1 : 0;
    // Light karts buzz, heavy ones rumble.
    const note = kart.cls === undefined || !kart.cls.mass ? 1 : clampNote(1.18 - (kart.cls.mass - 1) * 0.55);
    const f = (44 + frac * 95 + boost * 28) * note;
    e.o1.frequency.setTargetAtTime(f, t, 0.05);
    e.o2.frequency.setTargetAtTime(f, t, 0.05);
    e.o3.frequency.setTargetAtTime(f * 0.5, t, 0.05);
    e.filter.frequency.setTargetAtTime(260 + frac * 520 + boost * 350, t, 0.08);
    e.out.gain.setTargetAtTime(0.035 + frac * 0.035, t, 0.06);

    // Drift squeal grows with the drift tier, and fades in as the slide builds.
    const dr = kart.drifting ? 1 : 0;
    e.sg.gain.setTargetAtTime(dr * (0.07 + kart.driftTier * 0.015), t, 0.06);
    e.sf.frequency.setTargetAtTime(1900 + kart.driftTier * 350 + Math.sin(t * 9) * 120, t, 0.05);
    e.sqg.gain.setTargetAtTime(dr * (0.03 + kart.driftTier * 0.008), t, 0.08);
    e.sq.frequency.setTargetAtTime(1050 + kart.driftTier * 160, t, 0.1);

    // Braking: squeal that drops in pitch as the kart slows.
    const br = kart.braking ? Math.min(1, frac * 1.6) : 0;
    e.bg.gain.setTargetAtTime(br * 0.05, t, 0.04);
    e.bf.frequency.setTargetAtTime(1800 + frac * 1800, t, 0.05);
    e.bog.gain.setTargetAtTime(br * 0.03, t, 0.04);
    e.bo.frequency.setTargetAtTime(700 + frac * 1100, t, 0.05);
    if (kart.braking && this._brakeT <= 0 && frac > 0.25) {
      this._brakeT = 1;
      this._burst(0.09, 1800, 600, 0.06, 'bandpass'); // initial bite of the pads
    }
    if (!kart.braking) this._brakeT = 0;

    // Loose ground hisses under the tires. Quiet, and silent in the air.
    const loose = { dirt: 0.6, gravel: 0.9, sand: 0.6, mud: 0.7, grass: 0.8, water: 0.9, brick: 0.35, wood: 0.35 };
    const kind = kart.offroad ? 1 : loose[kart.surface] || 0;
    const rough = !kart.air && frac > 0.1 ? 0.028 * kind * Math.min(1, frac * 1.5) : 0;
    e.rg.gain.setTargetAtTime(rough, t, 0.06);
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
    const gap = { bump: 0.18, wall: 0.2, coin: 0.03, roll: 0.04, cone: 0.1 }[name] ?? 0;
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
      case 'launch':
        this._burst(0.5, 300, 4600, 0.24, 'bandpass');
        this._tone(200, 0.5, 'sawtooth', 0.12, arg === 'perfect' ? 1100 : 700);
        break;
      case 'stall':
        for (const d of [0, 0.13, 0.26]) this._tone(110, 0.1, 'sawtooth', 0.2, 55, d);
        this._burst(0.4, 500, 120, 0.2);
        break;
      case 'takeoff':
        this._burst(0.35, 500, 1800, 0.1, 'bandpass');
        break;
      case 'trick':
        [660, 880, 1175, 1568].forEach((f, i) => this._tone(f, 0.09, 'triangle', 0.14, null, i * 0.045));
        break;
      case 'land':
        this._burst(0.14, 700, 90, Math.min(0.34, 0.14 + (arg || 0) * 0.2));
        this._tone(120, 0.12, 'sine', 0.24, 55);
        break;
      case 'tier':
        if (arg >= 3) {
          [1175, 1568, 2093].forEach((f, i) => this._tone(f, 0.12, 'triangle', 0.16, null, i * 0.07));
        } else if (arg === 2) {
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
      case 'roll':
        this._tone(660 + (arg || 0) * 90, 0.05, 'triangle', 0.08);
        break;
      case 'get':
        [784, 988, 1319].forEach((f, i) => this._tone(f, 0.16, 'triangle', 0.13, null, i * 0.07));
        break;
      case 'throw':
        this._burst(0.22, 400, 2600, 0.14, 'bandpass');
        this._tone(300, 0.15, 'triangle', 0.1, 120);
        break;
      case 'drop':
        this._burst(0.1, 600, 120, 0.2);
        this._tone(160, 0.14, 'sine', 0.22, 70);
        break;
      case 'coin':
        this._tone(1568, 0.06, 'square', 0.07);
        this._tone(2093, 0.14, 'square', 0.07, null, 0.05);
        break;
      case 'pad':
        this._burst(0.45, 500, 4200, 0.2, 'bandpass');
        this._tone(260, 0.4, 'sawtooth', 0.08, 900);
        break;
      case 'hit':
        // A cartoon spin-out: a falling wobble plus a clunk.
        this._tone(900, 0.7, 'triangle', 0.16, 140);
        this._tone(700, 0.7, 'sine', 0.1, 90, 0.05);
        this._burst(0.15, 1500, 200, 0.3);
        break;
      case 'flat':
        this._burst(0.3, 1800, 90, 0.4);
        this._tone(220, 0.5, 'sawtooth', 0.14, 40);
        this._tone(1200, 0.2, 'square', 0.06, 200, 0.1);
        break;
      case 'blocked':
        this._burst(0.12, 3000, 800, 0.2, 'bandpass');
        this._tone(1500, 0.1, 'triangle', 0.14, 600);
        break;
      case 'honk':
        // Two-tone horn, then a short echo.
        for (const d of [0, 0.24]) {
          this._tone(311, 0.2, 'sawtooth', 0.16, null, d);
          this._tone(392, 0.2, 'sawtooth', 0.14, null, d);
        }
        break;
      case 'golden':
        [523, 659, 784, 1047, 1319, 1568].forEach((f, i) => this._tone(f, 0.18, 'triangle', 0.13, null, i * 0.06));
        break;
      case 'cone':
        this._tone(420, 0.1, 'square', 0.12, 160);
        this._burst(0.08, 1800, 500, 0.15);
        break;
      case 'nicehit':
        [988, 1319].forEach((f, i) => this._tone(f, 0.12, 'square', 0.1, null, i * 0.07));
        break;
      case 'lap':
        [784, 1047].forEach((f, i) => this._tone(f, 0.14, 'triangle', 0.14, null, i * 0.09));
        break;
      case 'lastlap':
        [784, 988, 1175, 1568, 1175, 1568].forEach((f, i) => this._tone(f, 0.13, 'square', 0.1, null, i * 0.1));
        break;
      case 'win':
        [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => this._tone(f, 0.2, 'triangle', 0.15, null, i * 0.12));
        break;
      case 'stomp':
        this._tone(90, 0.4, 'sine', 0.5 * (arg ?? 1), 28);
        this._burst(0.35, 500, 60, 0.4 * (arg ?? 1));
        break;
      case 'ufo':
        for (let k = 0; k < 6; k++) this._tone(500 + k * 90, 0.2, 'sine', 0.13, 900 + k * 120, k * 0.12);
        break;
      case 'outage':
        this._tone(420, 1.1, 'sawtooth', 0.16, 40);
        this._burst(0.12, 4000, 900, 0.24);
        break;
      case 'incoming':
        for (const d of [0, 0.22, 0.44]) this._tone(1250, 0.12, 'square', 0.1, 1700, d);
        break;
      case 'bell':
        for (const [f, v] of [[392, 0.2], [788, 0.1], [1180, 0.05]]) this._tone(f, 1.8, 'sine', v);
        break;
      case 'crossing':
        this._tone(740, 0.14, 'triangle', 0.09);
        this._tone(1110, 0.14, 'sine', 0.05);
        break;
      case 'horn': {
        // Every racer has a horn of their own: two notes and a voice, picked by number.
        const n = arg || 0;
        const base = [220, 262, 294, 330, 349, 392, 440, 494][n % 8] * (n > 7 ? 0.75 : 1);
        const wave = ['sawtooth', 'square', 'triangle'][n % 3];
        const second = [1.25, 1.5, 1.335, 0.75, 2][n % 5];
        this._tone(base, 0.12, wave, 0.13);
        this._tone(base * second, n % 2 ? 0.26 : 0.14, wave, 0.13, null, 0.13);
        if (n % 4 === 3) this._tone(base, 0.2, wave, 0.13, null, 0.28);
        break;
      }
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

  // A plucked or held synth voice: detuned saws through a filter with its own envelope.
  _voice(m, t, dur, { vol = 0.3, cutoff = 1800, peak = 4000, atk = 0.01, rel = 0.1, detune = 7, type = 'sawtooth', dest = null, sendDelay = 0 } = {}) {
    const c = this.ctx;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 1.5;
    f.frequency.setValueAtTime(peak, t);
    f.frequency.exponentialRampToValueAtTime(cutoff, t + Math.min(dur, 0.35));
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + atk);
    g.gain.setValueAtTime(vol, t + Math.max(atk, dur - rel));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + rel);
    for (const d of [-detune, detune]) {
      const o = c.createOscillator();
      o.type = type;
      o.frequency.value = midiHz(m);
      o.detune.value = d;
      o.connect(f);
      o.start(t);
      o.stop(t + dur + rel + 0.05);
    }
    f.connect(g);
    g.connect(dest || this.musicIn);
    if (sendDelay) {
      const s = c.createGain();
      s.gain.value = sendDelay;
      g.connect(s);
      s.connect(this.delayIn);
    }
  }

  _drum(t, kind) {
    const c = this.ctx;
    if (kind === 'kick') {
      const o = c.createOscillator();
      const g = c.createGain();
      o.frequency.setValueAtTime(130, t);
      o.frequency.exponentialRampToValueAtTime(42, t + 0.09);
      g.gain.setValueAtTime(0.85, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      o.connect(g);
      g.connect(this.musicBus);
      o.start(t);
      o.stop(t + 0.25);
      return;
    }
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = c.createBiquadFilter();
    const snare = kind === 'snare';
    f.type = snare ? 'bandpass' : 'highpass';
    f.frequency.value = snare ? 2200 : 7500;
    f.Q.value = snare ? 0.8 : 0.7;
    const g = c.createGain();
    const dur = snare ? 0.16 : kind === 'ohat' ? 0.14 : 0.04;
    g.gain.setValueAtTime(snare ? 0.55 : kind === 'ohat' ? 0.1 : 0.07, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f);
    f.connect(g);
    g.connect(snare ? this.musicIn : this.musicBus);
    s.start(t, Math.random() * 0.5);
    s.stop(t + dur + 0.02);
    if (snare) {
      // A short body under the snare so it has some weight.
      const o = c.createOscillator();
      const og = c.createGain();
      o.frequency.setValueAtTime(220, t);
      o.frequency.exponentialRampToValueAtTime(130, t + 0.08);
      og.gain.setValueAtTime(0.3, t);
      og.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
      o.connect(og);
      og.connect(this.musicBus);
      o.start(t);
      o.stop(t + 0.12);
    }
  }

  _schedule() {
    if (!this.ctx || !this.musicPlaying) return;
    while (this._next < this.ctx.currentTime + 0.35) {
      const G = this.song;
      const up = this.hurry ? 1 : 0;
      const sixteenth = 60 / (G.bpm * (this.hurry ? 1.14 : 1)) / 4;
      const eighth = sixteenth * 2;
      const B = G.band;
      const bar = Math.floor(this._step / 16) % G.bars;
      const s = this._step % 16;
      const root = G.roots[bar] + up;
      const t = this._next + (s % 2 ? sixteenth * G.swing : 0);
      // Pad: one soft chord per bar.
      if (s === 0 && G.pad) {
        for (const iv of G.types[bar]) {
          this._voice(root + 12 + iv, t, eighth * 7, { vol: 0.07 * G.pad, cutoff: 900, peak: 1300, atk: 0.25, rel: 0.5, detune: 11, type: 'sawtooth' });
        }
      }
      if (B.bass[s] !== null) {
        this._voice(root - 12 + B.bass[s], t, sixteenth * 1.6, { vol: 0.34, cutoff: 380, peak: 1400, atk: 0.005, rel: 0.05, detune: 3 });
      }
      // Lead: the tune, on every other 16th slot, with echo.
      if (s % 2 === 0) {
        const n = G.lead[bar][s / 2];
        const v = G.voice;
        if (n !== null) this._voice(n + up, t, eighth * v.len, { vol: v.vol, cutoff: v.cutoff, peak: v.peak, atk: v.atk, rel: v.rel, detune: v.detune, type: v.type, sendDelay: v.send });
      }
      if (B.stab.includes(s)) {
        for (const iv of G.types[bar].slice(1, 4)) {
          this._voice(root + 24 + iv, t, sixteenth * 1.2, { vol: 0.045, cutoff: 1400, peak: 3600, atk: 0.004, rel: 0.05, detune: 8, type: 'square' });
        }
      }
      if (B.kick[s] === 'x') this._drum(t, 'kick');
      if (B.snare[s] === 'x') this._drum(t, 'snare');
      if (B.hat[s] === 'o') this._drum(t, 'ohat');
      else if (B.hat[s] === 'x') this._drum(t, 'hat');
      this._step++;
      this._next += sixteenth;
    }
  }
}
