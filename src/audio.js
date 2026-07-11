// Placeholder WebAudio: synthesized clicks and chimes, no assets.
// Every sim sfx event maps to one tiny synth recipe.

let ctx = null;
let muted = false;

export function initAudio() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
}

export function setMuted(m) { muted = m; }

function tone(freq, dur, { type = 'sine', to = null, gain = 0.12, delay = 0 } = {}) {
  if (!ctx || muted) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur);
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

function noise(dur, { gain = 0.08, delay = 0, low = false } = {}) {
  if (!ctx || muted) return;
  const t0 = ctx.currentTime + delay;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  let node = src;
  if (low) {
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 400;
    src.connect(f);
    node = f;
  }
  node.connect(g).connect(ctx.destination);
  src.start(t0);
}

const RECIPES = {
  peaShot: () => tone(420, 0.07, { type: 'square', to: 200, gain: 0.07 }),
  dartShot: () => tone(820, 0.05, { type: 'square', to: 320, gain: 0.06 }),
  dryFire: () => tone(1100, 0.03, { type: 'square', gain: 0.04 }),
  swap: () => tone(500, 0.04, { type: 'triangle', gain: 0.05 }),
  reloadStart: () => { tone(300, 0.04, { type: 'square', gain: 0.05 }); tone(240, 0.04, { type: 'square', gain: 0.05, delay: 0.09 }); },
  reloadDone: () => tone(600, 0.05, { type: 'square', gain: 0.06 }),
  hit: () => tone(170, 0.05, { type: 'triangle', gain: 0.09 }),
  pop: () => { tone(320, 0.12, { to: 60, gain: 0.11 }); noise(0.08, { gain: 0.05 }); },
  sparkPick: () => tone(880, 0.05, { gain: 0.05 }),
  bank: () => { tone(660, 0.12, { gain: 0.08 }); tone(880, 0.12, { gain: 0.08, delay: 0.08 }); tone(1100, 0.2, { gain: 0.08, delay: 0.16 }); },
  dartPick: () => tone(640, 0.04, { gain: 0.04 }),
  bulbHit: () => { tone(90, 0.2, { type: 'sine', gain: 0.16 }); tone(420, 0.06, { type: 'square', gain: 0.05 }); },
  playerHurt: () => tone(220, 0.15, { type: 'sawtooth', to: 90, gain: 0.1 }),
  botHurt: () => tone(200, 0.1, { type: 'sawtooth', to: 100, gain: 0.05 }),
  downed: () => tone(400, 0.45, { type: 'sawtooth', to: 80, gain: 0.12 }),
  revived: () => { tone(300, 0.1, { gain: 0.08 }); tone(500, 0.1, { gain: 0.08, delay: 0.09 }); tone(700, 0.15, { gain: 0.08, delay: 0.18 }); },
  spit: () => tone(260, 0.12, { type: 'sawtooth', to: 180, gain: 0.06 }),
  snatch: () => tone(500, 0.09, { to: 950, gain: 0.09 }),
  stolen: () => { tone(400, 0.12, { to: 300, gain: 0.1 }); tone(300, 0.18, { to: 180, gain: 0.1, delay: 0.1 }); },
  dissolve: () => { tone(600, 0.45, { to: 140, gain: 0.07 }); tone(420, 0.55, { to: 90, gain: 0.06, delay: 0.12 }); noise(0.4, { gain: 0.03, low: true }); },
  creak: () => tone(130, 1.1, { type: 'sawtooth', to: 55, gain: 0.06 }),
  gasp: () => { noise(0.35, { gain: 0.14 }); tone(700, 0.3, { to: 250, gain: 0.07 }); },
  freezeEnd: () => tone(520, 0.15, { gain: 0.05 }),
  waveHorn: () => { tone(220, 0.25, { type: 'triangle', gain: 0.1 }); tone(330, 0.35, { type: 'triangle', gain: 0.1, delay: 0.2 }); },
  waveClear: () => { tone(523, 0.12, { gain: 0.09 }); tone(659, 0.12, { gain: 0.09, delay: 0.1 }); tone(784, 0.25, { gain: 0.09, delay: 0.2 }); },
  purchase: () => { tone(700, 0.07, { gain: 0.08 }); tone(1000, 0.1, { gain: 0.08, delay: 0.07 }); },
  deny: () => tone(140, 0.15, { type: 'square', gain: 0.07 }),
  dawn: () => { tone(392, 0.9, { gain: 0.07 }); tone(494, 0.9, { gain: 0.07, delay: 0.05 }); tone(587, 1.4, { gain: 0.07, delay: 0.1 }); tone(784, 1.8, { gain: 0.05, delay: 0.2 }); },
  lose: () => { tone(110, 1.6, { type: 'sawtooth', to: 45, gain: 0.1 }); noise(1.2, { gain: 0.04, low: true }); },
};

export function playSfx(name) {
  const r = RECIPES[name];
  if (r) r();
}
