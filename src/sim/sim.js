// The whole game, pure: step(state, inputs) advances exactly one 60 Hz tick.
// No rendering, no DOM, no Date/Math.random — deterministic from (seed, inputs).

import {
  DT, ARENA, COLLIDERS, MOUTHS, BULB, GLOW, PLAYER, WEAPONS, FRIGHTS,
  WAVES, SHOP, SPARK, FREEZE, ENRAGE, DRILL, BOT,
} from './constants.js';
import { rand, randRange, randInt, pickWeighted } from './rng.js';
import { createFright, startWave } from './state.js';

// ---------- small helpers ----------

const HIT = { skitter: { r: 0.55, y: 0.35 }, wailer: { r: 0.7, y: 1.8 }, snatcher: { r: 0.7, y: 1.1 }, target: { r: 0.7, y: 1.0 } };

function dist2D(ax, az, bx, bz) {
  const dx = ax - bx, dz = az - bz;
  return Math.sqrt(dx * dx + dz * dz);
}

export function glowRadius(state) {
  if (state.phase === 'drill') return DRILL.glowRadius;
  return BULB.baseRadius + state.bulb.radiusLevel * BULB.radiusStep;
}

function inGlow(state, x, z) {
  return dist2D(x, z, BULB.x, BULB.z) <= glowRadius(state);
}

function tip(state, key, text) {
  if (state.tipsShown[key]) return;
  state.tipsShown[key] = true;
  state.events.push({ t: 'tip', key, text });
}

function sfx(state, name) {
  state.events.push({ t: 'sfx', name });
}

function alivePlayers(state) {
  return state.players.filter((p) => !p.downed);
}

function hostileFrights(state) {
  return state.frights.filter((f) => f.type !== 'target');
}

function viewDir(p) {
  const cp = Math.cos(p.pitch);
  return { x: -Math.sin(p.yaw) * cp, y: Math.sin(p.pitch), z: -Math.cos(p.yaw) * cp };
}

// ---------- player/bot body physics ----------

function groundHeightAt(x, z) {
  let g = 0;
  for (const c of COLLIDERS) {
    if (x >= c.minX && x <= c.maxX && z >= c.minZ && z <= c.maxZ && c.h > g) g = c.h;
  }
  return g;
}

function horizontalBlocked(x, z, y, r) {
  for (const c of COLLIDERS) {
    if (y >= c.h - 0.01) continue; // walking on top of it
    if (x + r > c.minX && x - r < c.maxX && z + r > c.minZ && z - r < c.maxZ) return true;
  }
  return false;
}

function moveBody(p, wishX, wishZ, speed, jumpPressed, jumpHeld, canJump) {
  // horizontal
  const len = Math.hypot(wishX, wishZ);
  if (len > 1e-6) {
    wishX /= Math.max(1, len);
    wishZ /= Math.max(1, len);
  }
  p.vel.x = wishX * speed;
  p.vel.z = wishZ * speed;

  const r = PLAYER.radius;
  let nx = p.pos.x + p.vel.x * DT;
  if (horizontalBlocked(nx, p.pos.z, p.pos.y, r)) nx = p.pos.x;
  let nz = p.pos.z + p.vel.z * DT;
  if (horizontalBlocked(nx, nz, p.pos.y, r)) nz = p.pos.z;
  p.pos.x = Math.min(ARENA.maxX - r, Math.max(ARENA.minX + r, nx));
  p.pos.z = Math.min(ARENA.maxZ - r, Math.max(ARENA.minZ + r, nz));

  // vertical
  if (canJump && jumpPressed && p.onGround) {
    p.vel.y = PLAYER.jumpVel;
    p.onGround = false;
  }
  p.vel.y += PLAYER.gravity * DT;
  p.parachuting = !p.onGround && jumpHeld && p.vel.y < PLAYER.parachuteFall;
  if (p.parachuting) p.vel.y = PLAYER.parachuteFall;
  p.pos.y += p.vel.y * DT;

  const g = groundHeightAt(p.pos.x, p.pos.z);
  if (p.pos.y <= g && p.vel.y <= 0) {
    p.pos.y = g;
    p.vel.y = 0;
    p.onGround = true;
    p.parachuting = false;
  } else if (p.pos.y > g + 0.02) {
    p.onGround = false;
  }
}

function playerSpeed(p, sprint) {
  let s = PLAYER.speed;
  if (sprint) s *= PLAYER.sprintMult;
  s *= 1 - PLAYER.carrySlowPer10 * Math.floor(p.carrying / 10);
  return Math.max(1.5, s);
}

// ---------- shooting ----------

function spawnProjectile(state, owner, kind, dir) {
  const w = WEAPONS[kind];
  const from = { x: owner.pos.x, y: owner.pos.y + PLAYER.eye - 0.1, z: owner.pos.z };
  state.projectiles.push({
    id: state.nextId++,
    kind,
    owner: owner.id,
    pos: from,
    vel: { x: dir.x * w.speed, y: dir.y * w.speed, z: dir.z * w.speed },
    life: w.life,
  });
  owner.stats.shots++;
  if (state.freeze.active) addNoticed(state, FREEZE.shotPenalty);
  sfx(state, kind === 'dart' ? 'dartShot' : 'peaShot');
}

function handleWeaponInput(state, p, inputs) {
  p.fireCooldown = Math.max(0, p.fireCooldown - DT);
  if (p.reloadTimer > 0) {
    p.reloadTimer -= DT;
    if (p.reloadTimer <= 0) {
      const need = WEAPONS.dart.mag - p.dart.mag;
      const take = Math.min(need, p.dart.reserve);
      p.dart.mag += take;
      p.dart.reserve -= take;
      sfx(state, 'reloadDone');
    }
  }

  if (inputs.swapPressed && state.dartUnlocked) {
    p.activeWeapon = p.activeWeapon === 'pea' ? 'dart' : 'pea';
    sfx(state, 'swap');
  }
  if (inputs.reloadPressed && p.activeWeapon === 'dart' && p.reloadTimer <= 0 && p.dart.mag < WEAPONS.dart.mag && p.dart.reserve > 0) {
    p.reloadTimer = WEAPONS.dart.reload;
    sfx(state, 'reloadStart');
  }

  // dart burst continuation
  if (p.burstLeft > 0 && p.fireCooldown <= 0) {
    if (p.dart.mag > 0) {
      p.dart.mag--;
      spawnProjectile(state, p, 'dart', viewDir(p));
      p.fireCooldown = WEAPONS.dart.burstGap;
    }
    p.burstLeft--;
    return;
  }

  if (!inputs.fireHeld || p.fireCooldown > 0 || p.reloadTimer > 0) return;
  if (p.activeWeapon === 'pea') {
    spawnProjectile(state, p, 'pea', viewDir(p));
    p.fireCooldown = WEAPONS.pea.cooldown;
  } else {
    if (p.dart.mag <= 0) {
      // never leave the player holding a dead gun
      if (p.dart.reserve > 0) {
        p.reloadTimer = WEAPONS.dart.reload; // auto-reload
        sfx(state, 'reloadStart');
      } else {
        p.activeWeapon = 'pea';
        sfx(state, 'swap');
        tip(state, 'dartsOut', "Out of darts — they stick where they land, walk over them to reclaim! (Q swaps guns)");
      }
      p.fireCooldown = 0.3;
      return;
    }
    p.dart.mag--;
    spawnProjectile(state, p, 'dart', viewDir(p));
    p.burstLeft = WEAPONS.dart.burst - 1;
    p.fireCooldown = WEAPONS.dart.burstGap;
  }
}

// Apply one human's input frame to their player — used for the local player
// AND for remote (network) players. Everything a human can do goes through here.
function applyHumanInputs(state, p, inputs) {
  p._interact = !!inputs.interactHeld;
  if (p.downed) {
    moveBody(p, 0, 0, 0, false, false, false);
    return;
  }
  p.yaw = inputs.yaw ?? p.yaw;
  p.pitch = inputs.pitch ?? p.pitch;
  p.holdStill = !!inputs.holdStill;

  const fwd = { x: -Math.sin(p.yaw), z: -Math.cos(p.yaw) };
  const right = { x: Math.cos(p.yaw), z: -Math.sin(p.yaw) };
  let wx = 0, wz = 0;
  if (!p.holdStill) {
    wx = fwd.x * (inputs.fwd || 0) + right.x * (inputs.strafe || 0);
    wz = fwd.z * (inputs.fwd || 0) + right.z * (inputs.strafe || 0);
  }
  moveBody(p, wx, wz, playerSpeed(p, inputs.sprint && !p.holdStill), inputs.jumpPressed, inputs.jumpHeld, true);
  if (p.parachuting) tip(state, 'parachute', 'Parachute! Hold Space in the air, steer with WASD.');
  handleWeaponInput(state, p, inputs);

  // 1/2 quick-select this player's own weapon (shop owns those keys during intermission)
  if (state.phase !== 'intermission' && inputs.shopKey) {
    if (inputs.shopKey === 1 && p.activeWeapon !== 'pea') {
      p.activeWeapon = 'pea';
      sfx(state, 'swap');
    } else if (inputs.shopKey === 2 && state.dartUnlocked && p.activeWeapon !== 'dart') {
      p.activeWeapon = 'dart';
      sfx(state, 'swap');
    }
  }
}

// ---------- damage ----------

function damageFright(state, f, dmg, byPlayer) {
  if (f.type !== 'target' && inGlow(state, f.pos.x, f.pos.z)) dmg *= GLOW.frightDamageTakenMult;
  f.hp -= dmg;
  f.hitFlash = 0.15; // render reads this for the impact punch
  combatPulse(state);
  if (byPlayer) {
    byPlayer.stats.hits++;
    if (byPlayer.id === 0) state.events.push({ t: 'hitmark' });
  }
  sfx(state, 'hit');
  if (f.hp > 0) return;

  // death
  const def = FRIGHTS[f.type];
  if (def.spark > 0) {
    dropSpark(state, f.pos.x, f.pos.z, def.spark);
    tip(state, 'sparkDrop', 'Spark! Grab it from the dark.');
  }
  if (f.carrying > 0) dropSpark(state, f.pos.x, f.pos.z, f.carrying);
  state.frights.splice(state.frights.indexOf(f), 1);
  state.stats.frightsKilled++;
  sfx(state, 'pop');
  state.events.push({ t: 'death', type: f.type, x: f.pos.x, z: f.pos.z });
}

function damagePlayer(state, p, dmg) {
  if (p.downed) return;
  p.hp -= dmg;
  p.lastDamageTime = state.time;
  combatPulse(state);
  sfx(state, p.isBot ? 'botHurt' : 'playerHurt');
  if (!p.isBot) state.events.push({ t: 'flash' });
  if (p.hp <= 0) {
    p.hp = 0;
    p.downed = true;
    p.reviveProgress = 0;
    sfx(state, 'downed');
    if (p.isBot) tip(state, 'botDown', 'A toy is down — get close and hold E to snap them back.');
    else tip(state, 'youDown', 'You popped apart! A teammate can snap you back together.');
  }
}

function damageBulb(state, dmg) {
  state.bulb.hp = Math.max(0, state.bulb.hp - dmg);
  combatPulse(state);
  state.events.push({ t: 'bulbHit' });
  sfx(state, 'bulbHit');
}

function dropSpark(state, x, z, value) {
  // sparks rest on whatever they fell onto (floor, bed, blocks)
  state.sparks.push({ id: state.nextId++, pos: { x, y: groundHeightAt(x, z) + 0.3, z }, value, age: 0 });
}

function combatPulse(state) {
  state.lastCombatAt = state.time;
}

// ---------- fright AI ----------

function frightSpeed(state, f) {
  const def = FRIGHTS[f.type];
  let s = def.speed;
  const glowed = inGlow(state, f.pos.x, f.pos.z);
  const enraged = state.enrageTimer > 0;
  if (glowed && !enraged) s *= GLOW.frightSpeedMult;
  if (enraged) s *= ENRAGE.speedMult;
  if (state.freeze.active) s *= FREEZE.frightSpeedMult;
  return s;
}

function blockingCollider(x, z, r, y = 0) {
  for (const c of COLLIDERS) {
    if (y >= c.h - 0.01) continue; // standing on top
    if (x + r > c.minX && x - r < c.maxX && z + r > c.minZ && z - r < c.maxZ) return c;
  }
  return null;
}

// Overlapping a collider (spawn jitter, edge cases) vetoes EVERY move — the
// destination check can never pass. Step straight out through the nearest
// face instead. Returns true if an escape move was made this tick.
function escapeCollider(pos, r, speed) {
  const box = blockingCollider(pos.x, pos.z, r, pos.y || 0);
  if (!box) return false;
  const exits = [
    { d: pos.x - (box.minX - r), x: box.minX - r - 0.02, z: pos.z },
    { d: (box.maxX + r) - pos.x, x: box.maxX + r + 0.02, z: pos.z },
    { d: pos.z - (box.minZ - r), x: pos.x, z: box.minZ - r - 0.02 },
    { d: (box.maxZ + r) - pos.z, x: pos.x, z: box.maxZ + r + 0.02 },
  ].sort((a, b) => a.d - b.d);
  const e = exits[0];
  const dd = Math.hypot(e.x - pos.x, e.z - pos.z) || 1;
  const stepLen = Math.min(speed * DT, dd);
  pos.x += ((e.x - pos.x) / dd) * stepLen;
  pos.z += ((e.z - pos.z) / dd) * stepLen;
  return true;
}

// Corner waypoint that best rounds the box blocking the way to (tx, tz).
function detourCorner(fromX, fromZ, tx, tz, r, mvx, mvz) {
  const intent = Math.hypot(mvx, mvz) || 1;
  const px = fromX + (mvx / intent) * (r + 0.2);
  const pz = fromZ + (mvz / intent) * (r + 0.2);
  const c = blockingCollider(px, pz, r);
  if (!c) return null;
  const m = r + 0.45;
  let best = null, bestScore = Infinity;
  for (const k of [
    { x: c.minX - m, z: c.minZ - m }, { x: c.minX - m, z: c.maxZ + m },
    { x: c.maxX + m, z: c.minZ - m }, { x: c.maxX + m, z: c.maxZ + m },
  ]) {
    if (k.x < ARENA.minX + 0.5 || k.x > ARENA.maxX - 0.5 || k.z < ARENA.minZ + 0.5 || k.z > ARENA.maxZ - 0.5) continue;
    const score = dist2D(fromX, fromZ, k.x, k.z) + dist2D(k.x, k.z, tx, tz);
    if (score < bestScore) { bestScore = score; best = k; }
  }
  return best ? { x: best.x, z: best.z, t: 2.5 } : null;
}

function moveFright(state, f, tx, tz) {
  const s = frightSpeed(state, f);
  const d = dist2D(f.pos.x, f.pos.z, tx, tz);
  if (d < 1e-4) return;
  let mvx = ((tx - f.pos.x) / d) * s * DT;
  let mvz = ((tz - f.pos.z) / d) * s * DT;

  if (f.type === 'skitter') {
    // skitter-freeze-skitter signature rhythm
    const def = FRIGHTS.skitter;
    f.burstTimer += DT;
    const cycle = def.burstMove + def.burstPause;
    if (f.burstTimer % cycle > def.burstMove) { mvx = 0; mvz = 0; }
  }

  // approach lanes: identical greedy paths made pods march single-file, so
  // each fright approaches along its own slightly rotated line (id-seeded,
  // deterministic; fades out near the target)
  const lane = ((f.id % 5) - 2) * 0.11;
  if (d > 4 && lane !== 0) {
    const ca = Math.cos(lane), sa = Math.sin(lane);
    const rx = mvx * ca - mvz * sa;
    mvz = mvx * sa + mvz * ca;
    mvx = rx;
  }

  // separation: shove away from packed neighbors (anti-conga, anti-stack)
  let sepX = 0, sepZ = 0;
  for (const o of state.frights) {
    if (o === f || o.type === 'target') continue;
    const ox = f.pos.x - o.pos.x, oz = f.pos.z - o.pos.z;
    const od = Math.hypot(ox, oz);
    if (od > 1e-4 && od < 1.4) {
      sepX += (ox / od) * (1.4 - od);
      sepZ += (oz / od) * (1.4 - od);
    }
  }
  mvx += sepX * s * DT * 0.9;
  mvz += sepZ * s * DT * 0.9;
  const mvLen = Math.hypot(mvx, mvz);
  const cap = s * DT * 1.25;
  if (mvLen > cap) {
    mvx = (mvx / mvLen) * cap;
    mvz = (mvz / mvLen) * cap;
  }

  if (f.type === 'wailer') {
    f.pos.x += mvx;
    f.pos.z += mvz;
    f.pos.y = groundHeightAt(f.pos.x, f.pos.z) + FRIGHTS.wailer.hoverY;
  } else {
    const r = 0.3;
    if (escapeCollider(f.pos, r, s)) return; // wedged in furniture: get out first

    // an active detour steers instead of the target until reached or expired
    if (f.detour) {
      f.detour.t -= DT;
      const dd = dist2D(f.pos.x, f.pos.z, f.detour.x, f.detour.z);
      if (f.detour.t <= 0 || dd < 0.35) {
        f.detour = null;
      } else {
        mvx = ((f.detour.x - f.pos.x) / dd) * s * DT;
        mvz = ((f.detour.z - f.pos.z) / dd) * s * DT;
      }
    }

    let nx = f.pos.x + mvx;
    if (horizontalBlocked(nx, f.pos.z, 0, r)) nx = f.pos.x;
    let nz = f.pos.z + mvz;
    if (horizontalBlocked(nx, nz, 0, r)) nz = f.pos.z;
    const moved = Math.hypot(nx - f.pos.x, nz - f.pos.z);
    const intent = Math.hypot(mvx, mvz);
    f.pos.x = nx;
    f.pos.z = nz;

    // pinned head-on against furniture: steer for the corner that best rounds
    // it (greedy per-axis sliding dead-stops when the approach is perpendicular)
    if (!f.detour && intent > 1e-6 && moved < intent * 0.25) {
      f.detour = detourCorner(f.pos.x, f.pos.z, tx, tz, r, mvx, mvz);
    }
  }
  f.pos.x = Math.min(ARENA.maxX, Math.max(ARENA.minX, f.pos.x));
  f.pos.z = Math.min(ARENA.maxZ, Math.max(ARENA.minZ, f.pos.z));
}

function nearestTargetPlayer(state, f) {
  let best = null, bestD = Infinity;
  for (const p of state.players) {
    if (p.downed) continue;
    let d = dist2D(f.pos.x, f.pos.z, p.pos.x, p.pos.z);
    if (p.carrying > 0 && d < PLAYER.carrierAggroRange) d *= 0.65; // carriers shine — but ×0.5 made every wave a deathball on the human
    if (d < bestD) { bestD = d; best = p; }
  }
  return { player: best, dist: best ? dist2D(f.pos.x, f.pos.z, best.pos.x, best.pos.z) : Infinity, weighted: bestD };
}

function frightSystem(state) {
  for (const f of [...state.frights]) {
    if (f.hitFlash > 0) f.hitFlash = Math.max(0, f.hitFlash - DT);
    if (f.type === 'target') continue;
    f.attackCooldown = Math.max(0, f.attackCooldown - DT);
    const def = FRIGHTS[f.type];

    if (f.type === 'skitter') {
      const { player, dist } = nearestTargetPlayer(state, f);
      const bulbD = dist2D(f.pos.x, f.pos.z, BULB.x, BULB.z);
      // furniture campers don't hold aggro AT ALL — skitters go chew the bulb
      // instead of pinning themselves against the bed forever (anti-camp + anti-stall)
      const reachable = player && groundHeightAt(player.pos.x, player.pos.z) < 1.0;
      if (reachable && dist <= 10) {
        if (dist > def.meleeRange) moveFright(state, f, player.pos.x, player.pos.z);
        else if (f.attackCooldown <= 0 && player.pos.y < 1.0) {
          damagePlayer(state, player, def.meleeDmg);
          f.attackCooldown = def.meleeCooldown;
        }
      } else {
        // nobody guarding: chew the bulb
        if (bulbD > 1.2) moveFright(state, f, BULB.x, BULB.z);
        else if (f.attackCooldown <= 0) {
          damageBulb(state, def.bulbDmg);
          f.attackCooldown = def.meleeCooldown;
        }
      }
    } else if (f.type === 'wailer') {
      const { player, dist } = nearestTargetPlayer(state, f);
      const target = player && dist <= def.retargetBulbRange
        ? { x: player.pos.x, y: player.pos.y + 1.0, z: player.pos.z, isBulb: false }
        : { x: BULB.x, y: 0.6, z: BULB.z, isBulb: true };
      const td = dist2D(f.pos.x, f.pos.z, target.x, target.z);
      if (td > def.range) {
        f.inflate = 0;
        moveFright(state, f, target.x, target.z);
      } else if (f.attackCooldown <= 0) {
        f.inflate += DT / def.inflateTime; // the readable tell
        if (f.inflate >= 1) {
          f.inflate = 0;
          f.attackCooldown = def.spitCooldown;
          const from = { x: f.pos.x, y: f.pos.y, z: f.pos.z };
          const dx = target.x - from.x, dy = target.y - from.y, dz = target.z - from.z;
          const dl = Math.hypot(dx, dy, dz) || 1;
          state.projectiles.push({
            id: state.nextId++, kind: 'spit', owner: -1, pos: from,
            vel: { x: (dx / dl) * WEAPONS.spit.speed, y: (dy / dl) * WEAPONS.spit.speed, z: (dz / dl) * WEAPONS.spit.speed },
            life: WEAPONS.spit.life,
          });
          sfx(state, 'spit');
        }
      } else {
        f.inflate = 0;
      }
    } else if (f.type === 'snatcher') {
      if (f.mode === 'flee') {
        // empty-handed and REACHABLE loot appeared? turn back for it
        // (loot on furniture doesn't count — chasing it caused a seek/flee
        // oscillation that froze the snatcher in place)
        if (f.carrying === 0 && (state.teamSpark > 0 ||
            state.sparks.some((sp) => groundHeightAt(sp.pos.x, sp.pos.z) < 1.0))) {
          f.mode = 'seek';
          continue;
        }
        let m = MOUTHS[0], md = Infinity;
        for (const mo of MOUTHS) {
          const d = dist2D(f.pos.x, f.pos.z, mo.x, mo.z);
          if (d < md) { md = d; m = mo; }
        }
        moveFright(state, f, m.x, m.z);
        if (md < 1.0) {
          state.frights.splice(state.frights.indexOf(f), 1);
          combatPulse(state);
          if (f.carrying > 0) {
            state.stats.sparkStolen += f.carrying;
            state.events.push({ t: 'stolen', amount: f.carrying });
            sfx(state, 'stolen');
          }
        }
      } else {
        // seek loot: ground spark first, then the bank — but never loot on
        // furniture a snatcher can't climb (the classic pin-against-the-bed)
        let target = null, td = Infinity;
        for (const s of state.sparks) {
          if (groundHeightAt(s.pos.x, s.pos.z) >= 1.0) continue;
          const d = dist2D(f.pos.x, f.pos.z, s.pos.x, s.pos.z);
          if (d < td) { td = d; target = s; }
        }
        if (target) {
          moveFright(state, f, target.pos.x, target.pos.z);
          if (td < def.grabRange) {
            f.carrying += target.value;
            state.sparks.splice(state.sparks.indexOf(target), 1);
            f.mode = 'flee';
            tip(state, 'snatcher', "Snatcher — it's running off with Spark! Take it down!");
            sfx(state, 'snatch');
          }
        } else if (state.teamSpark > 0) {
          const bd = dist2D(f.pos.x, f.pos.z, BULB.x, BULB.z);
          if (bd > 1.2) moveFright(state, f, BULB.x, BULB.z);
          else {
            const take = Math.min(def.stealCap, state.teamSpark);
            state.teamSpark -= take;
            f.carrying = take;
            f.mode = 'flee';
            tip(state, 'snatcherBank', 'It robbed the bulb bank! Kill it before it escapes!');
            sfx(state, 'snatch');
          }
        } else {
          f.mode = 'flee'; // nothing worth taking — leaves
        }
      }
    }
  }
}

// ---------- projectiles ----------

function projectileSystem(state) {
  for (const pr of [...state.projectiles]) {
    const w = WEAPONS[pr.kind];
    pr.vel.y += (w.gravity || 0) * DT;
    pr.pos.x += pr.vel.x * DT;
    pr.pos.y += pr.vel.y * DT;
    pr.pos.z += pr.vel.z * DT;
    pr.life -= DT;

    let dead = false;
    if (pr.kind === 'spit') {
      for (const p of state.players) {
        if (p.downed) continue;
        if (dist2D(pr.pos.x, pr.pos.z, p.pos.x, p.pos.z) < 0.5 && pr.pos.y > p.pos.y && pr.pos.y < p.pos.y + PLAYER.height + 0.2) {
          damagePlayer(state, p, w.dmg);
          dead = true;
          break;
        }
      }
      if (!dead && dist2D(pr.pos.x, pr.pos.z, BULB.x, BULB.z) < 0.9 && pr.pos.y < 1.2) {
        damageBulb(state, w.bulbDmg);
        dead = true;
      }
    } else {
      const owner = state.players.find((p) => p.id === pr.owner);
      for (const f of state.frights) {
        const h = HIT[f.type];
        const cy = f.type === 'wailer' ? f.pos.y : h.y; // body center height
        const dx = pr.pos.x - f.pos.x, dy = pr.pos.y - cy, dz = pr.pos.z - f.pos.z;
        if (dx * dx + dy * dy + dz * dz < h.r * h.r) {
          damageFright(state, f, w.dmg, owner);
          if (pr.kind === 'dart') state.dartPickups.push({ id: state.nextId++, pos: { x: pr.pos.x, y: groundHeightAt(pr.pos.x, pr.pos.z) + 0.05, z: pr.pos.z } });
          dead = true;
          break;
        }
      }
    }

    // ground / walls / timeout: darts land and persist
    if (!dead && (pr.pos.y <= 0.05 || pr.life <= 0 ||
        pr.pos.x < ARENA.minX || pr.pos.x > ARENA.maxX || pr.pos.z < ARENA.minZ || pr.pos.z > ARENA.maxZ ||
        (pr.kind !== 'spit' && horizontalBlocked(pr.pos.x, pr.pos.z, pr.pos.y, 0.05)))) {
      if (pr.kind === 'dart') {
        const x = Math.min(ARENA.maxX, Math.max(ARENA.minX, pr.pos.x));
        const z = Math.min(ARENA.maxZ, Math.max(ARENA.minZ, pr.pos.z));
        state.dartPickups.push({ id: state.nextId++, pos: { x, y: groundHeightAt(x, z) + 0.05, z } });
      }
      dead = true;
    }
    if (dead) state.projectiles.splice(state.projectiles.indexOf(pr), 1);
  }
}

// ---------- sparks, banking, pickups ----------

function sparkSystem(state) {
  for (const s of [...state.sparks]) {
    s.age += DT;
    if (s.age >= SPARK.fadeTime) {
      state.stats.sparkFaded += s.value;
      state.sparks.splice(state.sparks.indexOf(s), 1);
      continue;
    }
    for (const p of state.players) {
      if (p.downed || p.carrying >= PLAYER.carryCap) continue;
      if (dist2D(s.pos.x, s.pos.z, p.pos.x, p.pos.z) < PLAYER.sparkPickupRange + 0.3 &&
          Math.abs(p.pos.y - (s.pos.y - 0.3)) < 1.6) {
        const take = Math.min(s.value, PLAYER.carryCap - p.carrying);
        p.carrying += take;
        s.value -= take;
        sfx(state, 'sparkPick');
        if (!p.isBot) tip(state, 'carrying', "You're glowing — everything can see you. Bank it at the bulb!");
        if (s.value <= 0) {
          state.sparks.splice(state.sparks.indexOf(s), 1);
          break;
        }
      }
    }
  }

  for (const p of state.players) {
    if (p.downed || p.carrying <= 0) continue;
    if (dist2D(p.pos.x, p.pos.z, BULB.x, BULB.z) < BULB.bankRadius) {
      state.teamSpark += p.carrying;
      state.stats.sparkBanked += p.carrying;
      p.stats.banked += p.carrying;
      p.carrying = 0;
      sfx(state, 'bank');
      if (!p.isBot) tip(state, 'banked', 'Banked! Spend it between waves: repairs, glow, guns.');
    }
  }

  if (state.dartUnlocked) {
    for (const d of [...state.dartPickups]) {
      for (const p of state.players) {
        if (p.isBot || p.downed) continue; // any human reclaims into their own reserve
        if (dist2D(d.pos.x, d.pos.z, p.pos.x, p.pos.z) < PLAYER.dartPickupRange &&
            Math.abs(p.pos.y - (d.pos.y - 0.05)) < 1.6) {
          p.dart.reserve++;
          state.dartPickups.splice(state.dartPickups.indexOf(d), 1);
          sfx(state, 'dartPick');
          break;
        }
      }
    }
  }
}

// ---------- health, downing, reviving ----------

function healthSystem(state) {
  for (const p of state.players) {
    if (p.downed) continue;
    if (inGlow(state, p.pos.x, p.pos.z) && state.time - p.lastDamageTime > GLOW.regenDelay) {
      p.hp = Math.min(PLAYER.hp, p.hp + GLOW.regenRate * DT);
    }
  }

  for (const p of state.players) {
    if (!p.downed) continue;
    let rescuer = null;
    for (const q of state.players) {
      if (q.downed || q === p) continue;
      const near = dist2D(p.pos.x, p.pos.z, q.pos.x, q.pos.z) < PLAYER.reviveRange + 0.4;
      if (!near) continue;
      const trying = q.isBot ? q.ai.mode === 'revive' : !!q._interact;
      if (trying) { rescuer = q; break; }
    }
    if (rescuer) {
      p.reviveProgress += DT;
      if (p.reviveProgress >= PLAYER.reviveTime) {
        p.downed = false;
        p.hp = PLAYER.hp * 0.5;
        p.reviveProgress = 0;
        rescuer.stats.revives++;
        state.stats.revives++;
        sfx(state, 'revived');
        state.events.push({ t: 'revived', id: p.id });
      }
    } else {
      p.reviveProgress = Math.max(0, p.reviveProgress - DT * 0.5);
    }
  }
}

// ---------- bots ----------

function botMove(state, p, tx, tz, sprint) {
  const r = PLAYER.radius;
  if (escapeCollider(p.pos, r, playerSpeed(p, false))) return; // wedged: out first

  // bots use the same corner-detour scheme as frights (they used to pin
  // against furniture on the way to revives/loot and die standing still)
  let gx = tx, gz = tz;
  const ai = p.ai;
  if (ai.detour) {
    ai.detour.t -= DT;
    const dd = dist2D(p.pos.x, p.pos.z, ai.detour.x, ai.detour.z);
    if (ai.detour.t <= 0 || dd < 0.35) ai.detour = null;
    else { gx = ai.detour.x; gz = ai.detour.z; }
  }
  const dx = gx - p.pos.x, dz = gz - p.pos.z;
  const d = Math.hypot(dx, dz);
  if (d < 0.15) {
    moveBody(p, 0, 0, 0, false, false, false);
    return;
  }
  p.yaw = Math.atan2(-dx, -dz);
  const bx = p.pos.x, bz = p.pos.z;
  moveBody(p, dx / d, dz / d, playerSpeed(p, sprint), false, false, false);
  const moved = Math.hypot(p.pos.x - bx, p.pos.z - bz);
  if (!ai.detour && moved < playerSpeed(p, sprint) * DT * 0.25) {
    ai.detour = detourCorner(p.pos.x, p.pos.z, tx, tz, r, dx / d, dz / d);
  }
}

function botShoot(state, p) {
  if (state.freeze.active || state.freeze.warning) return;
  p.fireCooldown = Math.max(0, p.fireCooldown - DT);
  if (p.fireCooldown > 0) return;
  let best = null, bd = BOT.shootRange;
  for (const f of state.frights) {
    if (f.type === 'target') continue;
    const d = dist2D(p.pos.x, p.pos.z, f.pos.x, f.pos.z);
    if (d < bd) { bd = d; best = f; }
  }
  if (!best) return;
  const h = HIT[best.type];
  const cy = best.type === 'wailer' ? best.pos.y : h.y;
  const from = { x: p.pos.x, y: p.pos.y + PLAYER.eye - 0.1, z: p.pos.z };
  // aim with a touch of lead + jitter; solve flat-ish ballistic by aiming slightly up
  const tt = bd / WEAPONS.pea.speed;
  const ax = best.pos.x + best.vel.x * tt * 30 * DT - from.x + (rand(state) - 0.5) * BOT.aimJitter * bd;
  const ay = cy - from.y + 0.5 * -WEAPONS.pea.gravity * tt * tt;
  const az = best.pos.z + best.vel.z * tt * 30 * DT - from.z + (rand(state) - 0.5) * BOT.aimJitter * bd;
  const al = Math.hypot(ax, ay, az) || 1;
  p.yaw = Math.atan2(-ax, -az);
  p.pitch = Math.asin(Math.max(-1, Math.min(1, ay / al)));
  spawnProjectile(state, p, 'pea', { x: ax / al, y: ay / al, z: az / al });
  p.fireCooldown = BOT.fireCooldown;
}

function botSystem(state) {
  const gr = glowRadius(state);
  for (const p of state.players) {
    if (!p.isBot && !state.attract) continue;
    if (!p.ai) continue;
    if (p.downed) continue;

    // freeze discipline: veterans hold still and hold fire
    if (state.freeze.active || state.freeze.warning) {
      p.ai.mode = 'still';
      moveBody(p, 0, 0, 0, false, false, false);
      continue;
    }

    const downedMate = state.players.find((q) => q.downed);
    const threats = hostileFrights(state);
    const nearBulbThreat = threats.filter((f) =>
      dist2D(f.pos.x, f.pos.z, BULB.x, BULB.z) < gr + BOT.guardRadiusPad || f.type === 'snatcher');

    // wounded bots fall back into the glow to heal (health is the game's
    // self-balancing system — standing and dying at 20 HP serves nobody)
    if (p.ai.retreating && p.hp > 65) p.ai.retreating = false;
    else if (!p.ai.retreating && p.hp < 35) p.ai.retreating = true;
    if (p.ai.retreating && !downedMate) {
      p.ai.mode = 'retreat';
      if (dist2D(p.pos.x, p.pos.z, BULB.x, BULB.z) > gr * 0.5) {
        botMove(state, p, BULB.x + (p.id - 1) * 1.4, BULB.z + 1.2, true);
      } else {
        moveBody(p, 0, 0, 0, false, false, false);
      }
      botShoot(state, p); // still defends while stitching itself back up
      continue;
    }

    if (downedMate) {
      p.ai.mode = 'revive';
      botMove(state, p, downedMate.pos.x, downedMate.pos.z, true);
    } else if (nearBulbThreat.length > 0) {
      p.ai.mode = 'combat';
      let f = nearBulbThreat[0], fd = Infinity;
      for (const t of nearBulbThreat) {
        const d = dist2D(t.pos.x, t.pos.z, BULB.x, BULB.z);
        if (d < fd) { fd = d; f = t; }
      }
      // stand between bulb and threat, just inside the glow edge
      const dx = f.pos.x - BULB.x, dz = f.pos.z - BULB.z;
      const dl = Math.hypot(dx, dz) || 1;
      const gx = BULB.x + (dx / dl) * gr * 0.7;
      const gz = BULB.z + (dz / dl) * gr * 0.7;
      if (dist2D(p.pos.x, p.pos.z, gx, gz) > 1.0) botMove(state, p, gx, gz, false);
      else moveBody(p, 0, 0, 0, false, false, false);
    } else if (p.carrying >= BOT.bankAt) {
      p.ai.mode = 'bank';
      botMove(state, p, BULB.x, BULB.z, false);
    } else if (state.sparks.length > 0 && threats.length <= BOT.fetchSparkMaxFrights && p.carrying < 20) {
      p.ai.mode = 'fetch';
      let s = state.sparks[0], sd = Infinity;
      for (const sp of state.sparks) {
        const d = dist2D(p.pos.x, p.pos.z, sp.pos.x, sp.pos.z);
        if (d < sd) { sd = d; s = sp; }
      }
      botMove(state, p, s.pos.x, s.pos.z, true);
    } else if (p.carrying > 0 && threats.length === 0) {
      p.ai.mode = 'bank';
      botMove(state, p, BULB.x, BULB.z, false);
    } else {
      p.ai.mode = 'guard';
      const ang = (p.id * 2.4) + state.time * 0.15;
      botMove(state, p, BULB.x + Math.cos(ang) * gr * 0.75, BULB.z + Math.sin(ang) * gr * 0.75, false);
    }

    botShoot(state, p);
  }
}

// ---------- waves & spawning ----------

function playerCanSee(p, x, z) {
  const dx = x - p.pos.x, dz = z - p.pos.z;
  const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
  const d = Math.hypot(dx, dz) || 1;
  const dot = (dx / d) * fx + (dz / d) * fz;
  return dot > Math.cos(WAVES.viewConeHalfAngle);
}

function pickMouth(state) {
  const humans = state.players.filter((p) => !p.isBot && !p.downed);
  const watchers = humans.length ? humans : alivePlayers(state);
  const gr = glowRadius(state);
  const unseen = MOUTHS.filter((m) =>
    dist2D(m.x, m.z, BULB.x, BULB.z) > gr &&
    !watchers.some((p) => playerCanSee(p, m.x, m.z)));
  const pool = unseen.length ? unseen : MOUTHS;
  return pool[randInt(state, 0, pool.length - 1)];
}

function affordableTypes(state, mix) {
  const out = {};
  for (const [type, w] of Object.entries(mix)) {
    if (FRIGHTS[type].cost <= state.budgetLeft) out[type] = w;
  }
  return out;
}

function spawnPod(state) {
  const mix = WAVES.mix[state.wave - 1];
  const mouth = pickMouth(state);
  const podMax = state.wave <= WAVES.earlyWaves ? WAVES.earlyPodMax : WAVES.podMax;
  const size = randInt(state, WAVES.podMin, podMax);
  let spawned = 0;
  for (let i = 0; i < size; i++) {
    if (hostileFrights(state).length >= WAVES.maxActiveFrights) break;
    const pool = affordableTypes(state, mix);
    if (Object.keys(pool).length === 0) break;
    const type = pickWeighted(state, pool);
    state.budgetLeft -= FRIGHTS[type].cost;
    // jittered spawn must not overlap furniture — a fright born inside a
    // collider footprint is wedged for life (every move gets vetoed)
    let sx = mouth.x, sz = mouth.z;
    for (let attempt = 0; attempt < 5; attempt++) {
      const jx = Math.min(ARENA.maxX - 0.5, Math.max(ARENA.minX + 0.5, mouth.x + randRange(state, -1, 1)));
      const jz = Math.min(ARENA.maxZ - 0.5, Math.max(ARENA.minZ + 0.5, mouth.z + randRange(state, -1, 1)));
      if (!blockingCollider(jx, jz, 0.4)) { sx = jx; sz = jz; break; }
    }
    const f = createFright(state, type, sx, sz);
    state.frights.push(f);
    spawned++;
    if (type === 'wailer') tip(state, 'wailer', 'Wailer — it inflates before it spits. Dodge!');
  }
  if (spawned > 0) {
    state.events.push({ t: 'pod', x: mouth.x, z: mouth.z, size: spawned });
    combatPulse(state);
  }
  // a remainder too small to buy the cheapest fright would stall the wave forever
  const minCost = Math.min(...Object.keys(mix).map((t) => FRIGHTS[t].cost));
  if (state.budgetLeft > 0 && state.budgetLeft < minCost) state.budgetLeft = 0;
  return spawned;
}

function waveSystem(state) {
  if (state.phase === 'drill') {
    state.phaseTimer -= DT;
    tip(state, 'drill', 'Parade drill: WASD move · mouse aim · click shoot. Hit the 3 targets!');
    const targetsLeft = state.frights.filter((f) => f.type === 'target').length;
    if (targetsLeft === 0 || state.phaseTimer <= 0) {
      state.frights = state.frights.filter((f) => f.type !== 'target');
      // teach the whole loop hands-on: the targets leave Spark to grab and bank
      for (const tg of DRILL.targets) dropSpark(state, tg.x, tg.z, 2);
      tip(state, 'drillLoot', 'They dropped Spark! Grab it and BANK it at the nightlight.');
      tip(state, 'wave1', "Lights to battle stations. Don't let the Frights reach the bulb!");
      startWave(state, 1);
    }
    return;
  }

  if (state.phase === 'intermission') {
    state.phaseTimer -= DT;
    if (state.phaseTimer <= 0) startWave(state, state.wave + 1);
    return;
  }

  if (state.phase !== 'wave') return;
  state.phaseTimer += DT;

  // Anti-stall watchdog: a wave with no spawns, hits, or steals for 25s is
  // wedged (frights pinned on geometry, unreachable loot, any future bug).
  // The Dark recalls its stragglers — they dissolve into Spark where they
  // stand, and the wave moves on. Waves must ALWAYS end.
  if (state.time - state.lastCombatAt > 25 && hostileFrights(state).length > 0) {
    for (const f of hostileFrights(state)) {
      const worth = (FRIGHTS[f.type].spark || 0) + (f.carrying || 0);
      if (worth > 0) dropSpark(state, f.pos.x, f.pos.z, worth);
      state.frights.splice(state.frights.indexOf(f), 1);
    }
    state.events.push({ t: 'dissolve' });
    sfx(state, 'dissolve');
    combatPulse(state);
  }

  if (state.budgetLeft > 0) {
    state.spawnTimer -= DT;
    if (state.spawnTimer <= 0) {
      const spawned = spawnPod(state);
      const gapMult = state.wave <= WAVES.earlyWaves ? WAVES.earlyGapMult : 1;
      state.spawnTimer = spawned > 0 ? randRange(state, WAVES.spawnGapMin, WAVES.spawnGapMax) * gapMult : 1.0;
    }
  } else if (hostileFrights(state).length === 0) {
    if (state.wave >= WAVES.budgets.length) {
      state.phase = 'won';
      state.outcome = 'won';
      sfx(state, 'dawn');
      state.events.push({ t: 'won' });
    } else {
      state.phase = 'intermission';
      state.phaseTimer = WAVES.intermission;
      sfx(state, 'waveClear');
      tip(state, 'shop', 'Spend Spark — 1: Repair bulb (10) · 2: Brighter glow (15) · 3: Dart Blaster (20)');
      state.events.push({ t: 'intermission', wave: state.wave });
    }
  }
}

function shopSystem(state, inputs) {
  if (state.phase !== 'intermission' || !inputs.shopKey) return;
  const deny = () => sfx(state, 'deny');
  if (inputs.shopKey === 1) {
    if (state.teamSpark >= SHOP.repair.cost && state.bulb.hp < BULB.maxHp) {
      state.teamSpark -= SHOP.repair.cost;
      state.bulb.hp = Math.min(BULB.maxHp, state.bulb.hp + SHOP.repair.amount);
      sfx(state, 'purchase');
      state.events.push({ t: 'bought', what: 'repair' });
    } else deny();
  } else if (inputs.shopKey === 2) {
    if (state.teamSpark >= SHOP.radius.cost && state.bulb.radiusLevel < BULB.maxRadiusLevel) {
      state.teamSpark -= SHOP.radius.cost;
      state.bulb.radiusLevel++;
      state.budgetMult += SHOP.radius.budgetMultPerLevel; // the Dark notices the light
      sfx(state, 'purchase');
      state.events.push({ t: 'bought', what: 'radius' });
    } else deny();
  } else if (inputs.shopKey === 3) {
    if (!state.dartUnlocked && state.teamSpark >= SHOP.dart.cost) {
      state.teamSpark -= SHOP.dart.cost;
      state.dartUnlocked = true;
      state.players[0].activeWeapon = 'dart';
      sfx(state, 'purchase');
      tip(state, 'dart', 'Dart Blaster! R to reload — spent darts stay on the floor. Walk over them to reclaim.');
      state.events.push({ t: 'bought', what: 'dart' });
    } else deny();
  }
}

// ---------- freeze events ----------

function addNoticed(state, amount) {
  state.freeze.meter = Math.min(1, state.freeze.meter + amount);
  if (state.freeze.meter >= 1) {
    // Sam gasps
    damageBulb(state, BULB.maxHp * FREEZE.bulbPenaltyFraction);
    state.enrageTimer = FREEZE.enrageTime;
    state.freeze.active = false;
    state.freeze.done = true;
    sfx(state, 'gasp');
    state.events.push({ t: 'gasp' });
  }
}

function freezeSystem(state) {
  state.enrageTimer = Math.max(0, state.enrageTimer - DT);
  const fz = state.freeze;

  if (state.phase === 'wave' && !fz.done && !fz.active && !fz.warning && state.wave >= FREEZE.minWave) {
    if (fz.at === 0) fz.at = FREEZE.earliest + rand(state) * 10;
    if (state.phaseTimer >= fz.at) {
      fz.warning = true;
      fz.timer = FREEZE.warnTime;
      sfx(state, 'creak');
      tip(state, 'freeze', 'SAM IS STIRRING — HOLD STILL! (stop, or hold X)');
      state.events.push({ t: 'freezeWarn' });
    }
  }

  if (fz.warning) {
    fz.timer -= DT;
    if (fz.timer <= 0) {
      fz.warning = false;
      fz.active = true;
      fz.timer = FREEZE.duration;
      state.events.push({ t: 'freezeStart' });
    }
    return;
  }

  if (!fz.active) return;
  fz.timer -= DT;
  for (const p of state.players) {
    if (p.downed) continue;
    const speed = Math.hypot(p.vel.x, p.vel.z);
    if (speed > FREEZE.moveThreshold) addNoticed(state, speed * FREEZE.fillPerSpeed * DT);
    if (!fz.active) return; // gasp ended it mid-loop
  }
  if (fz.timer <= 0) {
    fz.active = false;
    fz.done = true;
    fz.meter = 0;
    sfx(state, 'freezeEnd');
    state.events.push({ t: 'freezeEnd' });
  }
}

// ---------- outcome ----------

function outcomeSystem(state) {
  if (state.bulb.hp <= 0) {
    state.phase = 'lost';
    state.outcome = 'lost-bulb';
    sfx(state, 'lose');
    state.events.push({ t: 'lost', why: 'bulb' });
    return;
  }
  if (state.players.every((p) => p.downed)) {
    state.phase = 'lost';
    state.outcome = 'lost-team';
    sfx(state, 'lose');
    state.events.push({ t: 'lost', why: 'team' });
  }
}

// ---------- main step ----------

// remoteInputs: { [playerId]: inputFrame } for network-controlled players.
// The host applies guests' frames here; guests never call step at all.
export function step(state, inputs, remoteInputs = null) {
  if (state.phase === 'won' || state.phase === 'lost') return state;

  state.tick++;
  state.time += DT;

  if (!state.attract) applyHumanInputs(state, state.players[0], inputs);
  if (remoteInputs) {
    for (const [idStr, rIn] of Object.entries(remoteInputs)) {
      const p = state.players.find((pp) => pp.id === +idStr);
      if (p && !p.isBot && rIn) applyHumanInputs(state, p, rIn);
    }
  }

  botSystem(state);
  frightSystem(state);
  projectileSystem(state);
  sparkSystem(state);
  healthSystem(state);
  shopSystem(state, inputs);
  if (remoteInputs) {
    for (const rIn of Object.values(remoteInputs)) {
      if (rIn) shopSystem(state, rIn); // any teammate can spend the team pool
    }
  }
  waveSystem(state);
  freezeSystem(state);
  outcomeSystem(state);

  if (state.events.length > 64) state.events.splice(0, state.events.length - 64);
  return state;
}

export const _internals = {
  spawnPod, damageFright, damagePlayer, damageBulb, moveBody, playerSpeed,
  frightSystem, sparkSystem, freezeSystem, waveSystem, groundHeightAt, inGlow,
  blockingCollider, escapeCollider, detourCorner,
};
