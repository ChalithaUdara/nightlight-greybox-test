// Deterministic RNG (mulberry32). The generator state lives on the sim state
// object so a serialized state replays identically.

export function rand(state) {
  let t = (state.rngState += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function randRange(state, min, max) {
  return min + rand(state) * (max - min);
}

export function randInt(state, min, max) {
  return Math.floor(randRange(state, min, max + 1));
}

export function pickWeighted(state, weights) {
  const entries = Object.entries(weights);
  let total = 0;
  for (const [, w] of entries) total += w;
  let r = rand(state) * total;
  for (const [key, w] of entries) {
    r -= w;
    if (r <= 0) return key;
  }
  return entries[entries.length - 1][0];
}
