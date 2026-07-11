// Greybox renderer: flat colors carry ALL meaning.
// amber = safety/interactable · violet-black = danger · white = toys · ember = Fright accents

import * as THREE from 'three';
import { GLTFLoader } from '../../lib/GLTFLoader.js';
import { ARENA, COLLIDERS, MOUTHS, BULB, PLAYER, FRIGHTS } from '../sim/constants.js';
import { glowRadius } from '../sim/sim.js';

// Decimated image_to_3d meshes (see design/art/MANIFEST.md). Loaded async;
// primitives render until they arrive, then pools rebuild.
const ASSET_V = '?v=2'; // bump to defeat stale browser cache of .glb subresources
const HERO_GLB = './assets/patch-lowpoly.glb' + ASSET_V;
const NIGHTLIGHT_GLB = './assets/prop-nightlight-lowpoly.glb' + ASSET_V;
const DART_GLB = './assets/prop-dart-blaster-lowpoly.glb' + ASSET_V;
const HERO_MODEL_YAW = Math.PI; // source mesh faces +Z; game convention is -Z at yaw 0

// Normalize a loaded model to a target height with feet at y=0 using OBJECT
// transforms only — these GLBs use quantized (int16) position attributes, so
// mutating geometry via geo.scale()/translate() overflows and shatters them.
// yaw is applied BEFORE centering so each model's source axis can be corrected.
function prepareTemplate(gltf, targetHeight, yaw = 0) {
  const root = gltf.scene;
  root.rotation.y = yaw;
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const s = targetHeight / (box.max.y - box.min.y);
  root.scale.setScalar(s);
  root.updateMatrixWorld(true);
  const box2 = new THREE.Box3().setFromObject(root);
  root.position.set(-(box2.min.x + box2.max.x) / 2, -box2.min.y, -(box2.min.z + box2.max.z) / 2);
  const wrap = new THREE.Group();
  wrap.add(root);
  return wrap;
}

// Converted concept meshes for the bestiary (design/art/MANIFEST.md).
// heights in world units; yaw corrects each model's source axis to -Z-facing.
const FRIGHT_GLBS = {
  skitter:  { file: './assets/fright-skitter-lowpoly.glb', height: 0.9, yaw: Math.PI, yOff: 0 },
  wailer:   { file: './assets/fright-wailer-lowpoly.glb', height: 1.5, yaw: Math.PI, yOff: 0.75 },
  snatcher: { file: './assets/fright-snatcher-lowpoly.glb', height: 2.4, yaw: Math.PI, yOff: 0 },
};
const frightTemplates = {};

function applyMaterial(obj, mat) {
  obj.traverse((o) => {
    if (o.isMesh) o.material = mat;
  });
}

const COL = {
  bg: 0x0a0714,
  bgFreeze: 0x131a2e,
  bgEnrage: 0x1a0a12,
  floor: 0x171226,
  furniture: 0x4a4456,
  wall: 0x120d1f,
  glow: 0xffb347,
  bulb: 0xffd27a,
  toy: 0xe9e4d4,
  toyHelmet: 0x7fae6b,
  fright: 0x17111f,
  ember: 0x8a3cff,
  spark: 0xffd76a,
  pea: 0xd8f5c0,
  dart: 0x9adfff,
  spit: 0xb46aff,
  target: 0xf5f0e0,
};

function radialTexture(inner = 'rgba(255,179,71,0.85)', outer = 'rgba(255,179,71,0)') {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  return tex;
}

// Fright bestiary meshes, matched to the approved concepts (design/art/concepts-1k):
// unified shadow material, one violet ember accent, one signature silhouette each.
// The shadow material self-glows faintly violet — pure matte black is invisible
// in a dark scene and fails the readable-silhouette rule (playtest finding).
const FRIGHT_MAT = new THREE.MeshLambertMaterial({
  color: 0x2a2038, emissive: 0x2a1657, emissiveIntensity: 0.55, flatShading: true,
});
const EMBER_MAT = new THREE.MeshBasicMaterial({ color: 0xa25dff });

function makeFrightMesh(type) {
  // converted concept mesh + ember overlay tells (primitives below are the fallback)
  const cfg = FRIGHT_GLBS[type];
  if (cfg && frightTemplates[type]) {
    const wrap = new THREE.Group();
    const inner = frightTemplates[type].clone();
    wrap.add(inner);
    if (type === 'skitter') {
      const ember = new THREE.Mesh(new THREE.OctahedronGeometry(0.11), EMBER_MAT);
      ember.position.set(0, cfg.height * 0.45, cfg.height * 0.38);
      wrap.add(ember);
    } else if (type === 'wailer') {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.055, 6, 14), EMBER_MAT);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = cfg.height * 0.38;
      wrap.add(ring);
    } else if (type === 'snatcher') {
      const ember = new THREE.Mesh(new THREE.OctahedronGeometry(0.11), EMBER_MAT);
      ember.position.set(0, cfg.height * 0.72, 0.24);
      wrap.add(ember);
    }
    wrap.userData.inner = inner;
    wrap.userData.yOff = cfg.yOff;
    return wrap;
  }

  let mesh;
  if (type === 'skitter') {
    // ragged dust-ball on five angular legs, ember core up front
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.DodecahedronGeometry(0.34, 0), FRIGHT_MAT);
    body.position.y = 0.34;
    body.scale.y = 0.78;
    const crumb = new THREE.Mesh(new THREE.DodecahedronGeometry(0.16, 0), FRIGHT_MAT);
    crumb.position.set(0.18, 0.5, -0.12);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const leg = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.55, 4), FRIGHT_MAT);
      leg.position.set(Math.cos(a) * 0.34, 0.26, Math.sin(a) * 0.34);
      leg.rotation.z = Math.cos(a) * 0.85;
      leg.rotation.x = Math.PI - Math.sin(a) * 0.85;
      g.add(leg);
    }
    const ember = new THREE.Mesh(new THREE.OctahedronGeometry(0.12), EMBER_MAT);
    ember.position.set(0, 0.34, 0.32);
    g.add(body, crumb, ember);
    mesh = g;
  } else if (type === 'wailer') {
    // drooping sock-ghost: puffed body, glowing mouth-ring girdle, ragged tail
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.32, 0.5, 4, 8), FRIGHT_MAT);
    body.position.y = 0.1;
    const mouth = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.06, 6, 14), EMBER_MAT);
    mouth.rotation.x = Math.PI / 2;
    mouth.position.y = -0.08;
    for (let i = 0; i < 3; i++) {
      const tat = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.34, 4), FRIGHT_MAT);
      tat.position.set((i - 1) * 0.14, -0.55, (i % 2) * 0.1 - 0.05);
      tat.rotation.x = Math.PI;
      g.add(tat);
    }
    g.add(body, mouth);
    mesh = g;
  } else if (type === 'snatcher') {
    // tall hunched column, too-long arms, huge flat pan-hands, ember heart
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.3, 2.0, 0.26), FRIGHT_MAT);
    body.position.y = 1.15;
    body.rotation.x = 0.14; // the hunch
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.3, 0.3), FRIGHT_MAT);
    head.position.set(0, 2.3, 0.16);
    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.09, 1.5, 0.09), FRIGHT_MAT);
      arm.position.set(side * 0.42, 1.15, 0.1);
      arm.rotation.z = side * -0.28;
      const hand = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.06, 10), FRIGHT_MAT);
      hand.position.set(side * 0.62, 0.32, 0.18);
      hand.rotation.x = 0.3;
      g.add(arm, hand);
    }
    const ember = new THREE.Mesh(new THREE.OctahedronGeometry(0.11), EMBER_MAT);
    ember.position.set(0, 1.75, 0.2);
    g.add(body, head, ember);
    mesh = g;
  } else { // drill target
    mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.5, 0.5, 1.4, 10),
      new THREE.MeshLambertMaterial({ color: COL.target, emissive: 0xffb347, emissiveIntensity: 0.3 }),
    );
    mesh.position.y = 0.7;
  }
  const wrap = new THREE.Group();
  wrap.add(mesh);
  wrap.userData.inner = mesh;
  return wrap;
}

const assets = { heroTemplate: null };

function makeToyMesh(isPlayerZero) {
  const g = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ color: isPlayerZero ? 0xd7ecc2 : COL.toy, flatShading: true });
  if (assets.heroTemplate) {
    const body = assets.heroTemplate.clone();
    applyMaterial(body, mat);
    body.rotation.y = HERO_MODEL_YAW;
    g.add(body);
  } else {
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(PLAYER.radius, PLAYER.height - 0.7, 3, 8), mat);
    body.position.y = PLAYER.height / 2;
    const helmet = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.42), new THREE.MeshLambertMaterial({ color: COL.toyHelmet }));
    helmet.position.y = PLAYER.height - 0.05;
    g.add(body, helmet);
  }
  g.userData.mat = mat;
  return g;
}

export function createRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(COL.bg);
  scene.fog = new THREE.FogExp2(COL.bg, 0.035);

  const camera = new THREE.PerspectiveCamera(75, 1, 0.05, 120);
  camera.rotation.order = 'YXZ';
  scene.add(camera); // so the viewmodel (a camera child) renders

  // first-person viewmodel: pea-shooter primitive + dart blaster GLB
  const viewmodel = new THREE.Group();
  viewmodel.position.set(0.35, -0.32, -0.55);
  camera.add(viewmodel);

  const vmPea = new THREE.Group();
  {
    const orange = new THREE.MeshLambertMaterial({ color: 0xe07b39, flatShading: true });
    const blue = new THREE.MeshLambertMaterial({ color: 0x4a7fd4, flatShading: true });
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 0.38, 8), orange);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.z = -0.12;
    const chamber = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 6), blue);
    chamber.position.set(0, 0.015, 0.06);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 0.09), orange);
    grip.position.set(0, -0.12, 0.1);
    grip.rotation.x = 0.25;
    vmPea.add(barrel, chamber, grip);
  }
  viewmodel.add(vmPea);
  let vmDart = null;

  scene.add(new THREE.HemisphereLight(0x3a2f55, 0x0d0a16, 0.5));
  const bulbLight = new THREE.PointLight(COL.glow, 60, 60, 1.7);
  bulbLight.position.set(BULB.x, 2.2, BULB.z);
  scene.add(bulbLight);

  // floor
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(ARENA.maxX - ARENA.minX, ARENA.maxZ - ARENA.minZ),
    new THREE.MeshLambertMaterial({ color: COL.floor }),
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  // glow disc — the territory of safety
  const glowDisc = new THREE.Mesh(
    new THREE.CircleGeometry(1, 48),
    new THREE.MeshBasicMaterial({ map: radialTexture(), transparent: true, depthWrite: false, opacity: 0.5 }),
  );
  glowDisc.rotation.x = -Math.PI / 2;
  glowDisc.position.set(BULB.x, 0.03, BULB.z);
  scene.add(glowDisc);

  // the bulb
  const bulb = new THREE.Mesh(
    new THREE.SphereGeometry(0.55, 16, 12),
    new THREE.MeshBasicMaterial({ color: COL.bulb }),
  );
  bulb.position.set(BULB.x, 1.15, BULB.z);
  const bulbBase = new THREE.Mesh(
    new THREE.CylinderGeometry(0.42, 0.6, 0.9, 10),
    new THREE.MeshLambertMaterial({ color: 0x8c7f5e }),
  );
  bulbBase.position.set(BULB.x, 0.45, BULB.z);
  scene.add(bulb, bulbBase);

  // furniture colliders
  const furnMat = new THREE.MeshLambertMaterial({ color: COL.furniture });
  for (const c of COLLIDERS) {
    const w = c.maxX - c.minX, d = c.maxZ - c.minZ;
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, c.h, d), furnMat);
    m.position.set((c.minX + c.maxX) / 2, c.h / 2, (c.minZ + c.maxZ) / 2);
    scene.add(m);
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(m.geometry),
      new THREE.LineBasicMaterial({ color: 0x2a2438 }),
    );
    edges.position.copy(m.position);
    scene.add(edges);
  }

  // arena walls (skirting shadows)
  const wallMat = new THREE.MeshLambertMaterial({ color: COL.wall });
  const mkWall = (w, d, x, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 3, d), wallMat);
    m.position.set(x, 1.5, z);
    scene.add(m);
  };
  mkWall(ARENA.maxX - ARENA.minX + 2, 1, 0, ARENA.minZ - 0.5);
  mkWall(ARENA.maxX - ARENA.minX + 2, 1, 0, ARENA.maxZ + 0.5);
  mkWall(1, ARENA.maxZ - ARENA.minZ + 2, ARENA.minX - 0.5, 0);
  mkWall(1, ARENA.maxZ - ARENA.minZ + 2, ARENA.maxX + 0.5, 0);

  // shadow mouths
  for (const mo of MOUTHS) {
    const m = new THREE.Mesh(
      new THREE.CylinderGeometry(1.1, 1.3, 0.12, 12),
      new THREE.MeshBasicMaterial({ color: 0x050308 }),
    );
    m.position.set(mo.x, 0.06, mo.z);
    scene.add(m);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.15, 0.05, 6, 24),
      new THREE.MeshBasicMaterial({ color: COL.ember }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(mo.x, 0.1, mo.z);
    scene.add(ring);
  }

  // entity pools
  const pools = { frights: new Map(), players: new Map(), sparks: new Map(), projectiles: new Map(), darts: new Map(), glows: new Map() };

  // async model upgrades (primitives render until these arrive)
  let nightlightProp = null;
  let nightlightMat = null;
  const loader = new GLTFLoader();
  loader.load(HERO_GLB, (gltf) => {
    assets.heroTemplate = prepareTemplate(gltf, PLAYER.height);
    for (const mesh of pools.players.values()) scene.remove(mesh);
    pools.players.clear(); // rebuild with the real model
  }, undefined, (e) => console.warn('hero glb failed', e));
  for (const [ftype, fcfg] of Object.entries(FRIGHT_GLBS)) {
    loader.load(fcfg.file + ASSET_V, (gltf) => {
      const tpl = prepareTemplate(gltf, fcfg.height, fcfg.yaw);
      applyMaterial(tpl, FRIGHT_MAT);
      frightTemplates[ftype] = tpl;
      for (const mesh of pools.frights.values()) scene.remove(mesh);
      pools.frights.clear(); // rebuild with the concept mesh
    }, undefined, () => {}); // missing fright GLBs are fine — primitives cover
  }
  loader.load(DART_GLB, (gltf) => {
    vmDart = prepareTemplate(gltf, 0.26);
    applyMaterial(vmDart, new THREE.MeshLambertMaterial({ color: 0xe07b39, flatShading: true }));
    vmDart.rotation.y = -Math.PI / 2; // source muzzle points -X; -90° aims it down -Z
    vmDart.position.set(0, -0.13, -0.05);
    vmDart.visible = false;
    viewmodel.add(vmDart);
  }, undefined, (e) => console.warn('dart glb failed', e));
  loader.load(NIGHTLIGHT_GLB, (gltf) => {
    bulb.visible = false;
    bulbBase.visible = false;
    nightlightProp = prepareTemplate(gltf, 2.0);
    nightlightMat = new THREE.MeshLambertMaterial({
      color: 0xe8dfc8, flatShading: true, emissive: 0xffb347, emissiveIntensity: 0.6,
    });
    applyMaterial(nightlightProp, nightlightMat);
    nightlightProp.position.set(BULB.x, 0, BULB.z);
    scene.add(nightlightProp);
  }, undefined, (e) => console.warn('nightlight glb failed', e));
  const glowSpriteTex = radialTexture('rgba(255,215,106,0.9)', 'rgba(255,215,106,0)');

  const sparkGeo = new THREE.OctahedronGeometry(0.22);
  const sparkMat = new THREE.MeshBasicMaterial({ color: COL.spark });
  const projGeo = new THREE.SphereGeometry(0.14, 6, 5);
  const projMats = {
    pea: new THREE.MeshBasicMaterial({ color: COL.pea }),
    dart: new THREE.MeshBasicMaterial({ color: COL.dart }),
    spit: new THREE.MeshBasicMaterial({ color: COL.spit }),
  };
  const dartPickGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.5, 5);
  const dartPickMat = new THREE.MeshBasicMaterial({ color: COL.dart });

  function syncPool(map, list, make, update) {
    const seen = new Set();
    for (const item of list) {
      seen.add(item.id);
      let mesh = map.get(item.id);
      if (!mesh) {
        mesh = make(item);
        map.set(item.id, mesh);
        scene.add(mesh);
      }
      update(item, mesh);
    }
    for (const [id, mesh] of map) {
      if (!seen.has(id)) {
        scene.remove(mesh);
        map.delete(id);
      }
    }
  }

  function resize() {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  resize();

  let orbitAngle = 0;
  const vmState = { lastShots: 0, recoil: 0 };

  function sync(state, opts = {}) {
    const t = state.time;
    const gr = glowRadius(state);

    // mood: background reacts to freeze / enrage
    const bg = state.freeze.active || state.freeze.warning ? COL.bgFreeze : state.enrageTimer > 0 ? COL.bgEnrage : COL.bg;
    scene.background.setHex(bg);
    scene.fog.color.setHex(bg);

    // bulb brightness IS the HP readout
    const hpFrac = state.bulb.hp / 100;
    const flicker = hpFrac < 0.35 ? 0.85 + Math.sin(t * 30) * 0.15 : 1;
    bulbLight.intensity = (8 + 52 * hpFrac) * flicker;
    if (nightlightProp) {
      nightlightMat.emissiveIntensity = (0.15 + 0.85 * hpFrac) * flicker;
      nightlightProp.scale.setScalar(1 + Math.sin(t * 2.2) * 0.015);
    } else {
      bulb.material.color.setHex(COL.bulb).multiplyScalar(0.35 + 0.65 * hpFrac * flicker);
      bulb.scale.setScalar(0.85 + 0.15 * hpFrac + Math.sin(t * 2.2) * 0.03);
    }
    glowDisc.scale.setScalar(gr);
    glowDisc.material.opacity = 0.28 + 0.3 * hpFrac * flicker;

    const selfId = opts.selfId ?? 0;
    const pSelf = state.players.find((p) => p.id === selfId) || state.players[0];

    // players (skip mesh for the first-person self)
    syncPool(
      pools.players,
      state.players.filter((p) => (opts.attract ? true : p.id !== selfId)),
      (p) => makeToyMesh(p.id === 0),
      (p, mesh) => {
        mesh.position.set(p.pos.x, p.pos.y, p.pos.z);
        // plain yaw: the GLB's forward axis is already corrected inside the
        // template — the old +PI (capsule-era leftover) made toys walk and
        // shoot with their backs to the enemy
        mesh.rotation.y = p.yaw;
        if (p.downed) {
          mesh.rotation.z = Math.PI / 2;
          mesh.position.y += 0.2;
          mesh.userData.mat.color.setHex(0x8a8478);
        } else {
          mesh.rotation.z = 0;
          mesh.userData.mat.color.setHex(p.id === 0 ? 0xd7ecc2 : COL.toy);
        }
      },
    );

    // carrier glow halos (the "you are visible" tell)
    const carriers = state.players.filter((p) => p.carrying > 0 && !p.downed);
    syncPool(
      pools.glows,
      carriers,
      () => {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowSpriteTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
        return s;
      },
      (p, s) => {
        s.position.set(p.pos.x, p.pos.y + 0.9, p.pos.z);
        const sc = 1.2 + p.carrying * 0.06 + Math.sin(t * 6) * 0.08;
        s.scale.set(sc, sc, 1);
      },
    );

    // frights
    syncPool(
      pools.frights,
      state.frights,
      (f) => makeFrightMesh(f.type),
      (f, mesh) => {
        // face movement direction (meshes are built facing +Z)
        const lp = mesh.userData.lastPos;
        if (lp) {
          const dx = f.pos.x - lp.x, dz = f.pos.z - lp.z;
          if (dx * dx + dz * dz > 1e-6) mesh.rotation.y = Math.atan2(dx, dz);
        }
        mesh.userData.lastPos = { x: f.pos.x, z: f.pos.z };
        mesh.position.set(f.pos.x, f.pos.y - (mesh.userData.yOff || 0), f.pos.z);
        // impact punch: quick squash driven by the sim's hitFlash timer
        const punch = 1 + (f.hitFlash || 0) * 1.6;
        mesh.scale.set(punch, 2 - punch, punch);
        const inner = mesh.userData.inner;
        if (f.type === 'wailer') {
          const s = 1 + f.inflate * 0.7;
          inner.scale.set(s, s, s);
        } else if (f.type === 'snatcher') {
          mesh.rotation.z = Math.sin(t * 8) * 0.06; // the lope
          // a thief carrying Spark is unmissable: amber loot halo
          let halo = mesh.userData.lootHalo;
          if (!halo) {
            halo = new THREE.Sprite(new THREE.SpriteMaterial({
              map: glowSpriteTex, color: 0xffd76a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
            }));
            halo.position.y = 1.6;
            mesh.add(halo);
            mesh.userData.lootHalo = halo;
          }
          halo.visible = f.carrying > 0;
          if (halo.visible) {
            const sc = 1.4 + Math.sin(t * 7) * 0.18;
            halo.scale.set(sc, sc, 1);
          }
        } else if (f.type === 'skitter') {
          inner.position.y = Math.abs(Math.sin(t * 9 + f.id)) * 0.05; // scuttle jitter
        }
      },
    );

    // sparks: shrink as they fade — urgency without text
    syncPool(
      pools.sparks,
      state.sparks,
      () => new THREE.Mesh(sparkGeo, sparkMat),
      (s, mesh) => {
        const left = Math.max(0, 1 - s.age / 20);
        const sc = (0.7 + 0.3 * Math.min(1, s.value / 5)) * (left < 0.25 ? 0.4 + left * 2.4 : 1);
        mesh.scale.setScalar(sc);
        mesh.position.set(s.pos.x, s.pos.y + 0.05 + Math.sin(t * 4 + s.id) * 0.1, s.pos.z);
        mesh.rotation.y = t * 3 + s.id;
      },
    );

    // projectiles
    syncPool(
      pools.projectiles,
      state.projectiles,
      (pr) => new THREE.Mesh(projGeo, projMats[pr.kind]),
      (pr, mesh) => mesh.position.set(pr.pos.x, pr.pos.y, pr.pos.z),
    );

    // reclaimable darts
    syncPool(
      pools.darts,
      state.dartPickups,
      () => {
        const m = new THREE.Mesh(dartPickGeo, dartPickMat);
        m.rotation.z = Math.PI / 2;
        return m;
      },
      (d, mesh) => {
        mesh.position.set(d.pos.x, d.pos.y + 0.03, d.pos.z);
        mesh.rotation.y = d.id * 1.7;
        mesh.scale.setScalar(1 + Math.sin(t * 5 + d.id) * 0.25); // findable pulse
      },
    );

    // first-person viewmodel: weapon select, bob, recoil, reload dip
    const p0v = pSelf;
    const showVm = !opts.attract && !p0v.downed && state.phase !== 'won' && state.phase !== 'lost';
    viewmodel.visible = showVm;
    if (showVm) {
      const dartOut = p0v.activeWeapon === 'dart' && vmDart;
      vmPea.visible = !dartOut;
      if (vmDart) vmDart.visible = !!dartOut;
      if (p0v.stats.shots > vmState.lastShots) vmState.recoil = 1;
      vmState.lastShots = p0v.stats.shots; // unconditional: also resets after a restart
      vmState.recoil *= 0.86;
      const moveAmt = Math.min(1, Math.hypot(p0v.vel.x, p0v.vel.z) / 7);
      const dip = p0v.reloadTimer > 0 ? 0.5 : 0;
      viewmodel.position.set(
        0.35 + Math.cos(t * 5.1) * 0.008 * moveAmt,
        -0.32 + Math.sin(t * 10.2) * 0.011 * moveAmt - dip * 0.18,
        -0.55 + vmState.recoil * 0.085,
      );
      viewmodel.rotation.set(vmState.recoil * 0.14 - dip * 0.8, 0, Math.sin(t * 5.1) * 0.01 * moveAmt);
    }

    // camera
    const p0 = pSelf;
    if (opts.attract) {
      orbitAngle += 0.0018;
      camera.position.set(Math.cos(orbitAngle) * 17, 13, Math.sin(orbitAngle) * 17);
      camera.lookAt(BULB.x, 0.6, BULB.z);
    } else {
      // guests aim locally (no snapshot round-trip on the camera)
      const aimYaw = opts.localAim ? opts.localAim.yaw : p0.yaw;
      const aimPitch = opts.localAim ? opts.localAim.pitch : p0.pitch;
      camera.position.set(p0.pos.x, p0.pos.y + PLAYER.eye, p0.pos.z);
      camera.rotation.set(aimPitch, aimYaw, 0);
      if (p0.downed) {
        camera.position.y = p0.pos.y + 0.35;
        camera.rotation.z = 0.6;
      }
      // speed reads as FOV: sprinting stretches the world slightly
      const speedNow = Math.hypot(p0.vel.x, p0.vel.z);
      const targetFov = speedNow > 7.5 ? 82 : 75;
      if (Math.abs(camera.fov - targetFov) > 0.1) {
        camera.fov += (targetFov - camera.fov) * 0.12;
        camera.updateProjectionMatrix();
      }
    }

    renderer.render(scene, camera);
  }

  return { sync, resize, renderer, scene, camera };
}
