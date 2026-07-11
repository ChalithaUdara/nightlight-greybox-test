// Shell: input → fixed-step sim → render/audio/hud. The sim never sees the DOM.

import { createInitialState, startWave, createFright, possessPlayer, releasePlayer } from './sim/state.js';
import { step } from './sim/sim.js';
import { DT } from './sim/constants.js';
import { createRenderer } from './render/render.js';
import { createHud, HUD_CSS } from './hud.js';
import { initAudio, playSfx, setMuted } from './audio.js';
import { connectHost, connectGuest } from './net.js';

const params = new URLSearchParams(location.search);
const SEED = parseInt(params.get('seed') || '1', 10) || 1;
const ATTRACT = params.has('attract');
const SPEED = Math.min(8, Math.max(0.1, parseFloat(params.get('speed') || '1')));
const SKIP_DRILL = params.has('skipdrill');
const NOLOCK = params.has('nolock'); // headless/testing: treat pointer as always locked
const ROOM = (params.get('room') || '').toUpperCase(); // join a co-op room as guest
const HOSTING = params.has('host') && !ATTRACT;        // create a co-op room
const SIGNAL_URL = params.get('signal') || `ws://${location.hostname}:8421`;
const netRole = ROOM ? 'guest' : HOSTING ? 'host' : 'solo';
if (params.has('mute')) setMuted(true);

const style = document.createElement('style');
style.textContent = HUD_CSS;
document.head.appendChild(style);

const canvas = document.getElementById('game');
const hudRoot = document.getElementById('hud');
const view = createRenderer(canvas);
const hud = createHud(hudRoot);

let runIndex = 0;
let state = createInitialState(SEED, { attract: ATTRACT, skipDrill: SKIP_DRILL });
let started = ATTRACT;
let ended = false;
let selfId = 0; // which player is "me" (guests get theirs from the host)

// ---------- co-op networking (host-authoritative, GDD §13) ----------

let hostNet = null;            // host: net handle
let roomCode = null;
const guests = new Map();      // host: gid -> { pid, inputs }
let netOutbox = [];            // host: events awaiting the next snapshot
let lastSnapTick = 0;

let guestNet = null;           // guest: net handle
let snapPrev = null, snapNext = null, displayState = null;
let lastInputSendAt = 0;

const EDGE_FIELDS = ['jumpPressed', 'reloadPressed', 'swapPressed'];

function buildRemoteInputs() {
  const out = {};
  for (const g of guests.values()) {
    if (g.inputs) out[g.pid] = g.inputs;
  }
  return out;
}

function clearRemoteEdges() {
  for (const g of guests.values()) {
    if (!g.inputs) continue;
    for (const f of EDGE_FIELDS) g.inputs[f] = false;
    g.inputs.shopKey = 0;
  }
}

function freeSlotId() {
  for (const p of state.players) {
    if (p.id !== 0 && p.isBot) return p.id;
  }
  return null;
}

function startHosting() {
  hud.setNet('opening a room…');
  hostNet = connectHost(SIGNAL_URL, {
    onCode(code) {
      roomCode = code;
      hud.setNet(`ROOM ${code} — a friend joins with ?room=${code}`);
    },
    onGuestOpen(gid) {
      const slot = freeSlotId();
      if (slot == null) return hostNet.send(gid, { t: 'full' });
      possessPlayer(state, slot);
      guests.set(gid, { pid: slot, inputs: null });
      hostNet.send(gid, { t: 'init', playerId: slot, state });
      hud.setNet(`ROOM ${roomCode} — ${guests.size} friend(s) in the room`);
    },
    onGuestMessage(gid, msg) {
      const g = guests.get(gid);
      if (g && msg.t === 'input') g.inputs = msg.in;
    },
    onGuestClosed(gid) {
      const g = guests.get(gid);
      if (g) {
        releasePlayer(state, g.pid);
        guests.delete(gid);
        hud.setNet(`ROOM ${roomCode} — ${guests.size} friend(s) in the room`);
      }
    },
    onError(text) {
      hud.setNet(`⚠ ${text}`);
    },
  });
}

function startGuesting() {
  hud.setNet(`joining room ${ROOM}…`);
  guestNet = connectGuest(SIGNAL_URL, ROOM, {
    onOpen() {
      hud.setNet(`connected — waiting for the host…`);
    },
    onMessage(msg) {
      if (msg.t === 'init') {
        selfId = msg.playerId;
        state = msg.state;
        displayState = structuredClone(msg.state);
        snapPrev = null;
        snapNext = { state: msg.state, at: performance.now() };
        started = true;
        ended = false;
        hud.hideEnd();
        hud.setNet(`in room ${ROOM} — you are toy #${selfId}`);
      } else if (msg.t === 'snap') {
        snapPrev = snapNext;
        snapNext = { state: msg.state, at: performance.now() };
        state = msg.state;
        displayState = structuredClone(msg.state);
        for (const ev of msg.events || []) routeEvent(ev);
      } else if (msg.t === 'full') {
        hud.setNet('room is full');
      }
    },
    onClosed(reason) {
      hud.setNet(`disconnected — ${reason}`);
    },
    onError(text) {
      hud.setNet(`⚠ ${text}`);
    },
  });
}

// guest render-side interpolation: lerp positions between the last two snapshots
function lerpEntities(prevArr, nextArr, dispArr, a) {
  const prevById = new Map(prevArr.map((e) => [e.id, e]));
  for (let i = 0; i < nextArr.length && i < dispArr.length; i++) {
    const n = nextArr[i], d = dispArr[i], p = prevById.get(n.id);
    if (!p || !d || !d.pos) continue;
    d.pos.x = p.pos.x + (n.pos.x - p.pos.x) * a;
    d.pos.y = p.pos.y + (n.pos.y - p.pos.y) * a;
    d.pos.z = p.pos.z + (n.pos.z - p.pos.z) * a;
  }
}

function interpolated(now) {
  if (!displayState || !snapPrev || !snapNext) return state;
  const span = Math.max(20, snapNext.at - snapPrev.at);
  const a = Math.max(0, Math.min(1, (now - snapNext.at) / span));
  lerpEntities(snapPrev.state.players, snapNext.state.players, displayState.players, a);
  lerpEntities(snapPrev.state.frights, snapNext.state.frights, displayState.frights, a);
  return displayState;
}

// ---------- input ----------

const keys = new Set();
const edge = { jumpPressed: false, reloadPressed: false, swapPressed: false, shopKey: 0 };
let yaw = Math.PI, pitch = 0;
let fireHeld = false;
let locked = false;

function collectInputs() {
  return {
    fwd: (keys.has('KeyW') ? 1 : 0) + (keys.has('KeyS') ? -1 : 0),
    strafe: (keys.has('KeyD') ? 1 : 0) + (keys.has('KeyA') ? -1 : 0),
    yaw, pitch,
    jumpPressed: edge.jumpPressed,
    jumpHeld: keys.has('Space'),
    sprint: keys.has('ShiftLeft') || keys.has('ShiftRight'),
    fireHeld: fireHeld && (locked || NOLOCK),
    reloadPressed: edge.reloadPressed,
    swapPressed: edge.swapPressed,
    interactHeld: keys.has('KeyE'),
    holdStill: keys.has('KeyX'),
    shopKey: edge.shopKey,
  };
}

function clearEdges() {
  edge.jumpPressed = false;
  edge.reloadPressed = false;
  edge.swapPressed = false;
  edge.shopKey = 0;
}

document.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  keys.add(e.code);
  if (e.code === 'Space') { edge.jumpPressed = true; e.preventDefault(); }
  if (e.code === 'KeyR') edge.reloadPressed = true;
  if (e.code === 'KeyQ') edge.swapPressed = true;
  if (e.code === 'Digit1') edge.shopKey = 1;
  if (e.code === 'Digit2') edge.shopKey = 2;
  if (e.code === 'Digit3') edge.shopKey = 3;
  if (e.code === 'Enter' && ended && netRole !== 'guest') restart(); // host authority
});
document.addEventListener('keyup', (e) => keys.delete(e.code));
document.addEventListener('mousedown', (e) => { if (e.button === 0) fireHeld = true; });
document.addEventListener('mouseup', (e) => { if (e.button === 0) fireHeld = false; });
document.addEventListener('mousemove', (e) => {
  if (!locked && !NOLOCK) return;
  yaw -= e.movementX * 0.0023;
  pitch = Math.max(-1.45, Math.min(1.45, pitch - e.movementY * 0.0023));
});
document.addEventListener('wheel', () => { edge.swapPressed = true; }, { passive: true });
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === canvas;
  if (!locked && started && !ended && !ATTRACT) hud.showBanner('PAUSED', 'click to resume', 1.5);
});
document.addEventListener('click', () => {
  initAudio();
  if (ATTRACT) return;
  if (ended) return;
  if (netRole !== 'guest') started = true; // guests start when the host's init arrives
  if (!locked && !NOLOCK) canvas.requestPointerLock();
});

// ---------- run control ----------

function restart() {
  runIndex++;
  state = createInitialState(SEED + runIndex * 1013, { attract: ATTRACT, skipDrill: SKIP_DRILL });
  yaw = Math.PI; pitch = 0;
  ended = false;
  hud.hideEnd();
  netOutbox = [];
  lastSnapTick = 0;
  // connected guests keep their slots across restarts
  if (netRole === 'host' && hostNet) {
    for (const [gid, g] of guests) {
      possessPlayer(state, g.pid);
      hostNet.send(gid, { t: 'init', playerId: g.pid, state });
    }
  }
  if (!ATTRACT && !locked && !NOLOCK) canvas.requestPointerLock();
}

function routeEvent(ev) {
  if (ev.t === 'sfx') playSfx(ev.name);
  else hud.onEvent(ev, state);
  if (ev.t === 'won' || ev.t === 'lost') {
    ended = true;
    if (document.pointerLockElement) document.exitPointerLock();
    if (ATTRACT) setTimeout(restart, 5000);
  }
}

function drainEvents() {
  if (!state.events.length) return;
  const evs = state.events.splice(0, state.events.length);
  for (const ev of evs) routeEvent(ev);
  if (netRole === 'host') netOutbox.push(...evs); // guests get them with the next snapshot
}

// ---------- fps meter ----------

const fpsEl = document.createElement('div');
fpsEl.style.cssText = 'position:fixed;top:14px;right:16px;font:11px ui-monospace,monospace;color:#6f6884;pointer-events:none;';
hudRoot.appendChild(fpsEl);
let frames = 0, fpsLast = performance.now();

// ---------- main loop ----------

let last = performance.now();
let acc = 0;
let simLast = performance.now();

// Fixed-step advance with its own clock, callable from RAF *and* a timer:
// whichever fires first consumes the elapsed time, so they never double-step.
// The timer keeps a hosted game alive when the host's tab is hidden.
function advanceSim(now) {
  const dt = Math.min(0.1, (now - simLast) / 1000);
  simLast = now;
  if (started && !ended) {
    acc += dt * SPEED;
    let ticks = 0;
    while (acc >= DT && ticks < 6) {
      step(state, collectInputs(), netRole === 'host' ? buildRemoteInputs() : null);
      clearEdges();
      clearRemoteEdges();
      acc -= DT;
      ticks++;
    }
    if (ticks === 6) acc = 0; // dropped frames: don't spiral
  }
  drainEvents();
  if (netRole === 'host' && hostNet && state.tick - lastSnapTick >= 3) {
    hostNet.broadcast({ t: 'snap', state, events: netOutbox }); // ~20 Hz at 60 tps
    netOutbox = [];
    lastSnapTick = state.tick;
  }
}

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;

  if (netRole === 'guest') {
    // guests never simulate: inputs go up on a timer (survives tab throttling,
    // see the interval below), snapshots render here
    const disp = interpolated(now);
    view.sync(disp, { attract: false, selfId, localAim: { yaw, pitch } });
    hud.update(disp, dt, { started, attract: false, selfId });
  } else {
    advanceSim(now);
    view.sync(state, { attract: ATTRACT, selfId });
    hud.update(state, dt, { started, attract: ATTRACT, selfId });
  }

  frames++;
  if (now - fpsLast > 1000) {
    fpsEl.textContent = `${frames} fps`;
    frames = 0;
    fpsLast = now;
  }
  requestAnimationFrame(frame);
}
if (netRole === 'host') {
  startHosting();
  setInterval(() => advanceSim(performance.now()), 50); // sim survives a hidden host tab
} else if (netRole === 'guest') {
  startGuesting();
  // input pump on a timer, not RAF: keeps a backgrounded guest's held keys
  // flowing to the host (browsers clamp timers to ~1 Hz when hidden — enough)
  setInterval(() => {
    if (started && !ended && guestNet) {
      guestNet.send({ t: 'input', in: collectInputs() });
      clearEdges();
    }
  }, 33);
}
requestAnimationFrame(frame);

// ---------- debug hooks (harness/testing only) ----------

window.NL = {
  get state() { return state; },
  get net() { return { role: netRole, selfId, roomCode, guests: guests.size, hasLink: !!(hostNet || guestNet) }; },
  view,
  step: (inputs) => step(state, { ...collectInputs(), ...inputs }),
  skipToWave(n) { state.frights.length = 0; startWave(state, n); },
  give(n) { state.teamSpark += n; },
  winNow() { state.frights.length = 0; state.budgetLeft = 0; startWave(state, 5); state.budgetLeft = 0; },
  spawn(type = 'skitter', dist = 5, side = 0) {
    const p = state.players[0];
    const f = createFright(state, type,
      p.pos.x - Math.sin(p.yaw) * dist + Math.cos(p.yaw) * side,
      p.pos.z - Math.cos(p.yaw) * dist - Math.sin(p.yaw) * side);
    state.frights.push(f);
    return f.id;
  },
  loseNow() { state.bulb.hp = 0; },
  start() { started = true; },
  restart,
};
