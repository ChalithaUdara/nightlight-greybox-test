// Game state is a single plain JSON-serializable object: no classes, no
// closures, no renderer references. This is the contract that lets a future
// milestone hand the whole sim to a WebRTC host untouched.

import { PLAYER, BULB, BOT, WEAPONS, DRILL, FRIGHTS, WAVES } from './constants.js';

export function createPlayer(id, isBot, x, z, yaw) {
  return {
    id, isBot,
    pos: { x, y: 0, z },
    vel: { x: 0, y: 0, z: 0 },
    yaw, pitch: 0,
    hp: PLAYER.hp,
    downed: false,
    reviveProgress: 0,
    lastDamageTime: -Infinity,
    carrying: 0,
    onGround: true,
    parachuting: false,
    holdStill: false,
    activeWeapon: 'pea',
    _interact: false,
    fireCooldown: 0,
    burstLeft: 0,
    reloadTimer: 0,
    dart: { mag: WEAPONS.dart.mag, reserve: WEAPONS.dart.reserve },
    stats: { shots: 0, hits: 0, revives: 0, banked: 0 },
    ai: isBot ? { mode: 'guard', targetId: 0, goal: null, repath: 0, detour: null, retreating: false } : null,
  };
}

export function createFright(state, type, x, z) {
  const def = FRIGHTS[type];
  return {
    id: state.nextId++,
    type,
    pos: { x, y: type === 'wailer' ? def.hoverY : 0, z },
    vel: { x: 0, y: 0, z: 0 },
    hp: def.hp,
    mode: type === 'snatcher' ? 'seek' : 'hunt', // snatcher: seek|flee ; others: hunt
    modeTimer: 0,
    burstTimer: 0,     // skitter stop-start rhythm
    inflate: 0,        // wailer 0..1 pre-spit tell
    hitFlash: 0,       // impact feedback timer, render-facing
    attackCooldown: 0,
    carrying: 0,       // snatcher loot
    detour: null,      // corner waypoint while rounding furniture {x, z, t}
    scatterTimer: 0,   // panic after a leader dies (unused until Dreads)
    targetPlayer: -1,
  };
}

export function createInitialState(seed = 1, opts = {}) {
  const players = [createPlayer(0, !!opts.attract, 0, 3, Math.PI)];
  for (let i = 0; i < BOT.count; i++) {
    players.push(createPlayer(i + 1, true, i === 0 ? -1.5 : 1.5, 2, Math.PI));
  }
  const state = {
    seed,
    rngState: seed >>> 0 || 1,
    tick: 0,
    time: 0,
    phase: opts.skipDrill ? 'wave' : 'drill',
    phaseTimer: opts.skipDrill ? 0 : DRILL.duration,
    wave: opts.skipDrill ? 1 : 0,          // 1-indexed during waves
    budgetLeft: 0,
    budgetMult: 1,
    spawnTimer: 0,
    bulb: { hp: BULB.maxHp, radiusLevel: 0 },
    teamSpark: 0,
    dartUnlocked: false,
    freeze: { done: false, warning: false, active: false, timer: 0, meter: 0, at: 0 },
    enrageTimer: 0,
    lastCombatAt: 0, // anti-stall watchdog: waves must show signs of life
    players,
    frights: [],
    sparks: [],
    projectiles: [],
    dartPickups: [],
    nextId: 1,
    events: [],
    tipsShown: {},
    stats: { sparkBanked: 0, sparkFaded: 0, sparkStolen: 0, revives: 0, frightsKilled: 0, waveReached: 0 },
    attract: !!opts.attract,
    outcome: null, // 'won' | 'lost-bulb' | 'lost-team'
  };
  if (state.phase === 'drill') {
    for (const t of DRILL.targets) {
      state.frights.push(createFright(state, 'target', t.x, t.z));
    }
  } else {
    startWave(state, 1);
  }
  return state;
}

// Network possession: a joining guest takes over a bot slot; a leaving guest
// hands it back. The sim itself never knows about the network — only isBot.
export function possessPlayer(state, id) {
  const p = state.players.find((pp) => pp.id === id && pp.isBot);
  if (!p) return null;
  p.isBot = false;
  p._interact = false;
  if (p.downed) { p.downed = false; p.hp = PLAYER.hp * 0.5; } // joiners arrive functional
  return p.id;
}

export function releasePlayer(state, id) {
  const p = state.players.find((pp) => pp.id === id && !pp.isBot);
  if (!p || p.id === 0) return;
  p.isBot = true;
  p._interact = false;
  if (!p.ai) p.ai = { mode: 'guard', targetId: 0, goal: null, repath: 0, detour: null, retreating: false };
}

// Placed here (not sim.js) so createInitialState can start mid-wave for tests.
export function startWave(state, waveNumber) {
  state.phase = 'wave';
  state.wave = waveNumber;
  state.stats.waveReached = Math.max(state.stats.waveReached, waveNumber);
  state.budgetLeft = Math.round(WAVES.budgets[waveNumber - 1] * state.budgetMult);
  state.spawnTimer = WAVES.firstSpawnDelay;
  state.lastCombatAt = state.time;
  state.phaseTimer = 0;
  state.freeze.at = 0;
  state.events.push({ t: 'wave', wave: waveNumber });
  state.events.push({ t: 'sfx', name: 'waveHorn' });
}
