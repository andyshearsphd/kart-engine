// What the road is made of. Each stretch of track has one of these.
//   grip  how tightly the kart follows its nose (1 is asphalt, near 0 is ice)
//   max   top speed multiplier
//   accel acceleration multiplier
//   drift how fast a slide charges its boost
//   rough camera shake, dust: particle color or null, lines: painted road lines
export const SURFACES = {
  asphalt: { grip: 1, max: 1, accel: 1, drift: 1, rough: 0, dust: null, lines: true, curb: true, base: '#8f9bab' },
  brick: { grip: 0.85, max: 0.98, accel: 1, drift: 1.05, rough: 0.025, dust: null, lines: false, curb: true, base: '#b5543f' },
  wood: { grip: 0.9, max: 1, accel: 1, drift: 1, rough: 0.02, dust: null, lines: false, curb: false, base: '#c08a4f' },
  dirt: { grip: 0.42, max: 0.97, accel: 0.95, drift: 1.25, rough: 0.03, dust: [0.76, 0.56, 0.36], lines: false, curb: false, base: '#b98552' },
  gravel: { grip: 0.5, max: 0.92, accel: 0.85, drift: 1.1, rough: 0.05, dust: [0.8, 0.78, 0.72], lines: false, curb: false, base: '#b9b2a4' },
  grass: { grip: 0.6, max: 0.86, accel: 0.8, drift: 1, rough: 0.04, dust: [0.42, 0.72, 0.32], lines: false, curb: false, base: '#66cf5e' },
  sand: { grip: 0.45, max: 0.8, accel: 0.75, drift: 1.05, rough: 0.03, dust: [0.95, 0.85, 0.6], lines: false, curb: false, base: '#f0d48a' },
  mud: { grip: 0.34, max: 0.74, accel: 0.65, drift: 1.1, rough: 0.05, dust: [0.42, 0.28, 0.17], lines: false, curb: false, base: '#6e4a2e' },
  ice: { grip: 0.12, max: 1.03, accel: 0.6, drift: 1.2, rough: 0, dust: [0.9, 0.97, 1], lines: false, curb: true, base: '#cdeefb' },
  turf: { grip: 0.85, max: 0.99, accel: 0.97, drift: 1.2, rough: 0.012, dust: [0.45, 0.8, 0.4], lines: false, curb: false, base: '#5cc45a' },
  snow: { grip: 0.62, max: 0.96, accel: 0.92, drift: 1.2, rough: 0.012, dust: [1, 1, 1], lines: false, curb: false, base: '#e2ebf6' },
  belt: { grip: 0.95, max: 1, accel: 1, drift: 1, rough: 0.012, dust: null, lines: false, curb: false, base: '#4b5162' },
  metal: { grip: 0.8, max: 1.02, accel: 1, drift: 1.1, rough: 0.015, dust: null, lines: false, curb: false, base: '#8b95a8' },
  tile: { grip: 0.8, max: 1, accel: 1, drift: 1.15, rough: 0, dust: null, lines: false, curb: false, base: '#e8e0cf' },
  rubble: { grip: 0.6, max: 0.93, accel: 0.9, drift: 1.1, rough: 0.05, dust: [0.75, 0.72, 0.68], lines: false, curb: false, base: '#a39a8e' },
  water: { grip: 0.7, max: 0.72, accel: 0.7, drift: 1, rough: 0.03, dust: [0.75, 0.92, 1], lines: false, curb: false, base: '#4fb4ea' },
};

export const SURFACE_NAMES = Object.keys(SURFACES);

const ALIASES = {
  asphalt: ['road', 'street', 'pavement', 'paved', 'concrete', 'blacktop', 'tarmac'],
  brick: ['bricks', 'cobble', 'cobblestone'],
  wood: ['boardwalk', 'planks', 'deck', 'boards'],
  dirt: ['clay', 'earth', 'soil'],
  gravel: ['stone', 'stones', 'rocks', 'ballast', 'limestone'],
  grass: ['lawn', 'field', 'turf'],
  sand: ['beach'],
  mud: ['muddy'],
  ice: ['icy', 'snow', 'snowy'],
  belt: ['conveyor', 'conveyor belt'],
  metal: ['steel', 'iron', 'grate'],
  tile: ['tiles', 'floor', 'marble'],
  rubble: ['debris', 'ruins'],
  water: ['shallows', 'creek', 'puddle', 'stream'],
};

/** Turn a loose word such as "Beach" or "boardwalk" into a surface name, or null. */
export function surfaceFromWord(word) {
  const w = String(word || '').toLowerCase().trim();
  if (SURFACES[w]) return w;
  for (const [name, list] of Object.entries(ALIASES)) if (list.includes(w)) return name;
  return null;
}
