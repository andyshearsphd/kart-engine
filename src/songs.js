// Songs, written as short recipes. Each has a tempo, a chord loop, a band style and a seed for the
// tune. The tune is built from a two-bar riff that comes back, so every song has a hook, and the
// same recipe always gives the same song.
//
//   { bpm, key, chords: 'I vi IV V ...', minor, style, lead, seed, swing }
//   style: funk, rock, country, surf, synth, march, spooky, factory, boogie, dream
import { makeRng, mod } from './math.js';

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
const DEGREE = { i: 0, ii: 1, iii: 2, iv: 3, v: 4, vi: 5, vii: 6 };
const _ = null;

const STYLES = {
  funk: { bass: [0, _, _, 0, _, 12, _, _, 0, _, 7, _, _, 12, _, 5], kick: 'x...x...x...x...', snare: '....x.......x...', hat: 'x.o.x.oxx.o.x.ox', stab: [6, 14] },
  rock: { bass: [0, _, 0, _, 0, _, 0, _, 0, _, 0, _, 7, _, 5, _], kick: 'x.....x.x.x.....', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.o.', stab: [0, 6, 10] },
  country: { bass: [0, _, _, _, 7, _, _, _, 0, _, _, _, 7, _, 9, _], kick: 'x.......x.......', snare: '..xx..xx..xx.xxx', hat: '....x.......x...', stab: [4, 12] },
  surf: { bass: [0, _, 0, _, 0, _, 7, _, 0, _, 0, _, 5, _, 7, _], kick: 'x...x..xx...x...', snare: '....x.x.....x.x.', hat: 'x.x.x.x.x.x.x.x.', stab: [2, 6, 10, 14] },
  synth: { bass: [0, 0, 12, 0, 0, 0, 12, 0, 0, 0, 12, 0, 0, 0, 12, 7], kick: 'x...x...x...x...', snare: '....x.......x...', hat: '..o...o...o...o.', stab: [] },
  march: { bass: [0, _, _, _, 7, _, _, _, 0, _, _, _, 7, _, _, _], kick: 'x...x...x...x...', snare: 'x.xxx.x.x.xxx.xx', hat: '................', stab: [4, 6, 12, 14] },
  spooky: { bass: [0, _, _, _, _, _, 1, _, 0, _, _, _, 6, _, _, _], kick: 'x.......x..x....', snare: '........x.......', hat: 'x...x...x...x.x.', stab: [8] },
  factory: { bass: [0, 0, _, 0, _, 0, 0, _, 0, 0, _, 0, _, 3, 5, _], kick: 'x..x..x.x..x..x.', snare: '....x..x....x...', hat: 'xxxxxxxxxxxxxxxx', stab: [3, 11] },
  boogie: { bass: [0, _, 4, _, 7, _, 9, _, 10, _, 9, _, 7, _, 4, _], kick: 'x...x...x...x...', snare: '....x.......x..x', hat: 'x..xx..xx..xx..x', stab: [6, 14] },
  dream: { bass: [0, _, _, _, _, _, _, _, 7, _, _, _, _, _, 12, _], kick: 'x.......x.......', snare: '....x.......x...', hat: '..x...x...x...x.', stab: [] },
};

export const VOICES = {
  brass: { type: 'sawtooth', vol: 0.16, cutoff: 1500, peak: 5200, atk: 0.006, rel: 0.12, detune: 6, len: 1.4, send: 0.6 },
  twang: { type: 'sawtooth', vol: 0.15, cutoff: 700, peak: 6500, atk: 0.003, rel: 0.09, detune: 4, len: 0.8, send: 0.35 },
  organ: { type: 'triangle', vol: 0.2, cutoff: 2600, peak: 2800, atk: 0.012, rel: 0.05, detune: 12, len: 1.7, send: 0.25 },
  chip: { type: 'square', vol: 0.1, cutoff: 2400, peak: 4200, atk: 0.004, rel: 0.06, detune: 3, len: 1.1, send: 0.5 },
  bell: { type: 'sine', vol: 0.2, cutoff: 5000, peak: 6000, atk: 0.004, rel: 0.5, detune: 9, len: 0.7, send: 0.8 },
  growl: { type: 'sawtooth', vol: 0.15, cutoff: 900, peak: 2600, atk: 0.01, rel: 0.08, detune: 16, len: 1.3, send: 0.3 },
};

export function makeSong(o) {
  const scale = o.minor ? MINOR : MAJOR;
  const key = o.key ?? 48;
  const rng = makeRng((o.seed ?? 1) * 97 + 5);
  const degrees = o.chords.trim().split(/\s+/).map((c) => DEGREE[c.replace(/[^iv]/gi, '').toLowerCase()] ?? 0);
  const bars = degrees.length;
  const note = (d) => key + scale[mod(d, 7)] + 12 * Math.floor(d / 7);
  const roots = degrees.map((d) => { const n = note(d); return n > key + 7 ? n - 12 : n; });
  const types = degrees.map((d) => [0, 2, 4, 6].map((k) => note(d + k) - note(d)));
  // The riff: a rhythm for two bars and steps around the chord.
  const rhythm = Array.from({ length: 16 }, (__, k) => (k % 8 === 0 ? true : rng() < (k % 2 ? 0.42 : 0.68)));
  rhythm[15] = false;
  const shape = Array.from({ length: 16 }, () => [0, 2, 4, 7, 2, 4, 1, 6][Math.floor(rng() * 8)]);
  const alt = Array.from({ length: 16 }, () => [4, 2, 7, 9, 5, 4, 0, 2][Math.floor(rng() * 8)]);
  const lead = [];
  let prev = 74;
  for (let b = 0; b < bars; b++) {
    const row = [];
    const second = Math.floor(b / 4) % 2 === 1;
    for (let s = 0; s < 8; s++) {
      const k = (b % 2) * 8 + s;
      let on = rhythm[k];
      let d = (second && b % 4 >= 2 ? alt : shape)[k];
      if (b % 4 === 3 && s >= 5) on = s === 5 ? true : on && rng() < 0.4;
      if (b % 8 === 7 && s >= 4) { on = true; d = [7, 6, 5, 4][s - 4]; }
      let n = on ? note(degrees[b] + d) + 24 : null;
      if (n !== null) {
        // Keep the tune singable: stay close to the last note, in the middle of the keyboard.
        while (n - prev > 6) n -= 12;
        while (prev - n > 7) n += 12;
        while (n > 86) n -= 12;
        while (n < 65) n += 12;
        prev = n;
      }
      row.push(n);
    }
    lead.push(row);
  }
  return { bpm: o.bpm ?? 132, roots, types, lead, bars, band: STYLES[o.style] || STYLES.funk, voice: VOICES[o.lead] || VOICES.brass, swing: o.swing ?? 0.14, pad: o.pad ?? 1 };
}
