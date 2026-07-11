// All tuning numbers for the greybox. Playtest owns these values.
// Units: "toy meters"; sim steps at fixed 60 Hz.

export const DT = 1 / 60;

export const ARENA = { minX: -20, maxX: 20, minZ: -15, maxZ: 15 };

// Static colliders sit on the floor: axis-aligned boxes {minX,maxX,minZ,maxZ,h}.
// The bed is the two-tier climbable monument; chest and book stair are cover/vantage.
export const COLLIDERS = [
  { name: 'bedLow',  minX: 8,    maxX: 18,  minZ: -13,  maxZ: -5,   h: 1.2 },
  { name: 'bedHigh', minX: 9.5,  maxX: 18,  minZ: -13,  maxZ: -6.8, h: 2.4 },
  { name: 'chest',   minX: -14,  maxX: -10, minZ: 6,    maxZ: 9,    h: 1.4 },
  { name: 'book1',   minX: -9.5, maxX: -7,  minZ: 7,    maxZ: 9,    h: 0.5 },
  { name: 'book2',   minX: -12,  maxX: -10, minZ: 10,   maxZ: 11.5, h: 0.9 },
  { name: 'blockA',  minX: -4,   maxX: -1,  minZ: -10,  maxZ: -8,   h: 1.0 },
  { name: 'blockB',  minX: 2,    maxX: 5,   minZ: 9,    maxZ: 12,   h: 1.0 },
];

// Fright spawn points ("shadow mouths"), at arena edges, all far outside max glow.
export const MOUTHS = [
  { x: -19, z: -14 },
  { x: -19, z: 14 },
  { x: 19, z: 14 },
  { x: 16, z: -14.2 }, // under the bed
];

export const BULB = {
  x: 0, z: 0,
  maxHp: 100,
  baseRadius: 8,
  radiusStep: 1,
  maxRadiusLevel: 3, // 8 -> 11 m
  bankRadius: 1.4,
};

export const GLOW = {
  frightDamageTakenMult: 1.5,
  frightSpeedMult: 0.7,
  regenDelay: 3.5,  // tuning pass 2: pass 1 (4/3.5) starved recovery — deaths in wave 2
  regenRate: 4.5,
};

export const PLAYER = {
  hp: 100,
  radius: 0.35,
  height: 1.6,
  eye: 1.5,
  speed: 7,
  sprintMult: 1.45,
  jumpVel: 6.5,
  gravity: -16,
  parachuteFall: -2,
  carryCap: 30,
  carrySlowPer10: 0.1,
  carrierAggroRange: 12,
  reviveTime: 3,
  reviveRange: 1.0,
  interactRange: 1.0,
  dartPickupRange: 1.15,
  sparkPickupRange: 0.5,
};

export const WEAPONS = {
  pea:  { dmg: 6, speed: 16, gravity: -7, cooldown: 0.4, life: 2.5 },
  dart: { dmg: 8, speed: 26, gravity: -1.5, cooldown: 0.09, burst: 3, burstGap: 0.09, mag: 12, reserve: 18, reload: 1.5, life: 2.0 },
  spit: { dmg: 14, speed: 10, gravity: 0, life: 3.0, bulbDmg: 6 }, // punishing but with reaction time
};

export const FRIGHTS = {
  skitter:  { hp: 10, speed: 5.5, cost: 2, spark: 1, meleeDmg: 6, meleeRange: 0.9, meleeCooldown: 0.8, bulbDmg: 4, burstMove: 0.55, burstPause: 0.3 },
  wailer:   { hp: 25, speed: 2.5, cost: 5, spark: 3, hoverY: 1.8, range: 9, inflateTime: 1.0, spitCooldown: 3.0, retargetBulbRange: 14 },
  snatcher: { hp: 40, speed: 6, cost: 8, spark: 5, stealCap: 10, grabRange: 0.9 },
  target:   { hp: 10, speed: 0, cost: 0, spark: 0 },
};

export const WAVES = {
  // tuning pass 2: the CURVE is the difficulty — first two waves teach, the
  // back half bites (pass 1 raised everything uniformly and wave 2 turned lethal)
  budgets: [40, 60, 95, 140, 185],
  // type weights per wave (index 0 = wave 1)
  mix: [
    { skitter: 1 },
    { skitter: 0.7, wailer: 0.3 },
    { skitter: 0.55, wailer: 0.3, snatcher: 0.15 },
    { skitter: 0.5, wailer: 0.3, snatcher: 0.2 },
    { skitter: 0.45, wailer: 0.35, snatcher: 0.2 },
  ],
  podMin: 3, podMax: 7,
  spawnGapMin: 4.5, spawnGapMax: 7, // late-wave pressure; early waves stretched below
  earlyWaves: 2,       // waves 1..N spawn gentler:
  earlyGapMult: 1.35,  //   pods arrive slower…
  earlyPodMax: 5,      //   …and smaller
  firstSpawnDelay: 2.0,
  maxActiveFrights: 20,
  viewConeHalfAngle: (60 * Math.PI) / 180,
  intermission: 25,
};

export const SHOP = {
  repair: { cost: 10, amount: 25 },
  radius: { cost: 15, budgetMultPerLevel: 0.1 },
  dart: { cost: 20 },
};

export const SPARK = {
  fadeTime: 20,
  downedDropFraction: 0, // greybox: downed toys keep carried spark
};

export const FREEZE = {
  minWave: 3, // 1-indexed
  warnTime: 2,
  duration: 6,
  moveThreshold: 0.2,   // m/s
  fillPerSpeed: 0.06,   // meter/sec per m/s of speed
  shotPenalty: 0.15,
  bulbPenaltyFraction: 0.10,
  enrageTime: 10,
  frightSpeedMult: 0.4,
  earliest: 5,          // seconds into an eligible wave
};

export const ENRAGE = { speedMult: 1.35 };

export const DRILL = {
  duration: 10,
  glowRadius: 14,
  targets: [
    { x: -4, z: 4 },
    { x: 4, z: 4 },
    { x: 0, z: 6.5 },
  ],
};

export const BOT = {
  count: 2,
  shootRange: 14,
  aimJitter: 0.075,   // helpers, not carries — but pass 1 (0.09/0.8) left the player alone
  fireCooldown: 0.7,
  fetchSparkMaxFrights: 3, // bots hold fire-position more, leave the Spark runs (the fun) to players
  bankAt: 10,
  guardRadiusPad: 1.5,
};
