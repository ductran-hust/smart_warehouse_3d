/**
 * equipment.js  – OPTIMISED
 * ─────────────────────────────────────────────────────────────────────────────
 * Performance changes vs original:
 *  • NO PointLights – use emissive-only headlights (saves 6 lights per call)
 *  • castShadow = false on ALL parts (decorative objects don't need shadow casting)
 *  • receiveShadow = false on most small parts
 *  • Shared BoxGeometry instances for repeated parts (rails, rungs, blocks)
 *  • Wheel CylinderGeometry shared across all forklifts
 *  • Pallet carton boxes built with per-color InstancedMesh (5 IM instead of
 *    up to 72 individual Meshes when 6 pallets are spawned)
 *  • All new THREE.BoxGeometry calls are keyed so identical sizes are reused
 * ─────────────────────────────────────────────────────────────────────────────
 */

import * as THREE from '../lib/three.module.min.js';

// ── Geometry cache (avoid duplicating identical BufferGeometries) ─────────────
const _geoCache = new Map();
function geo(w, h, d) {
  const k = `${w}|${h}|${d}`;
  if (!_geoCache.has(k)) _geoCache.set(k, new THREE.BoxGeometry(w, h, d));
  return _geoCache.get(k);
}

// ── Shared materials ──────────────────────────────────────────────────────────
const _mat = {
  ladderRail : new THREE.MeshStandardMaterial({ color: 0xc0c8d0, roughness: .4, metalness: .75 }),
  ladderRung : new THREE.MeshStandardMaterial({ color: 0xa8b0b8, roughness: .5, metalness: .65 }),

  fkBody  : new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: .35, metalness: .4,
                                              emissive: new THREE.Color(0x7a4a00), emissiveIntensity: .12 }),
  fkCabin : new THREE.MeshStandardMaterial({ color: 0x1e2d3d, roughness: .3, metalness: .5,
                                              transparent: true, opacity: .72 }),
  fkMast  : new THREE.MeshStandardMaterial({ color: 0x374151, roughness: .5, metalness: .65 }),
  fkFork  : new THREE.MeshStandardMaterial({ color: 0x4b5563, roughness: .45, metalness: .80 }),
  fkWheel : new THREE.MeshStandardMaterial({ color: 0x111827, roughness: .9,  metalness: .05 }),
  // Headlight – emissive only, NO PointLight
  fkLight : new THREE.MeshStandardMaterial({ color: 0xfefce8, roughness: .1,  metalness: .0,
                                              emissive: new THREE.Color(0xfff176), emissiveIntensity: 2.2 }),
  fkGlass : new THREE.MeshStandardMaterial({ color: 0x93c5fd, roughness: .1,  metalness: .0,
                                              transparent: true, opacity: .45 }),

  palWood : new THREE.MeshStandardMaterial({ color: 0xc8a96e, roughness: .9, metalness: .0 }),
  palDark : new THREE.MeshStandardMaterial({ color: 0xa07840, roughness: .9, metalness: .0 }),
};

// Shared wheel geometry for all forklifts
const _wheelGeo = new THREE.CylinderGeometry(0.3, 0.3, 0.22, 10);
const _hubGeo   = new THREE.CylinderGeometry(0.13, 0.13, 0.24, 8);

// Per-color InstancedMesh pool for pallet cartons (5 colors × N boxes max)
const BOX_COLORS = [0x3b82f6, 0xef4444, 0x10b981, 0xf59e0b, 0x8b5cf6];
const _cartonGeo = new THREE.BoxGeometry(0.51, 0.37, 0.35);
let   _cartonIMs   = null;  // created lazily on first pallet
const _cartonIdx   = [];    // index per color

function _ensureCartonIMs(parentGroup, maxPerColor) {
  if (_cartonIMs) return;
  _cartonIMs = BOX_COLORS.map((c, i) => {
    const im = new THREE.InstancedMesh(
      _cartonGeo,
      new THREE.MeshStandardMaterial({ color: c, roughness: .82, metalness: 0 }),
      maxPerColor
    );
    im.castShadow  = false;
    im.receiveShadow = false;
    im.count = 0;
    parentGroup.add(im);
    _cartonIdx[i] = 0;
    return im;
  });
}

// ── Helper: fast box mesh (shadows OFF for equipment) ────────────────────────
function box(w, h, d, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow    = false;
  m.receiveShadow = false;
  return m;
}

// ── LADDER ───────────────────────────────────────────────────────────────────
export function makeLadder(parentGroup, x, z, rotY = 0, height = 2.4) {
  const g = new THREE.Group();
  const rw = 0.05, spread = 0.5, lean = Math.PI / 12;

  for (const side of [-spread, spread]) {
    const rail = box(rw, height, rw, _mat.ladderRail, side, height / 2, 0);
    rail.rotation.x = -lean;
    g.add(rail);
  }

  const rungCount = Math.floor(height / 0.3);
  for (let i = 1; i <= rungCount; i++) {
    const ry = (i / (rungCount + 1)) * height;
    const rung = box(spread * 2, 0.05, 0.09, _mat.ladderRung, 0, ry, 0);
    rung.rotation.x = -lean;
    g.add(rung);
  }

  for (const side of [-spread * 0.7, spread * 0.7]) {
    const leg = box(rw, height * 0.85, rw, _mat.ladderRail, side, height * 0.85 / 2, 0.35);
    leg.rotation.x = lean * 1.8;
    g.add(leg);
  }

  g.position.set(x, 0, z);
  g.rotation.y = rotY;
  parentGroup.add(g);
  return g;
}

// ── FORKLIFT ─────────────────────────────────────────────────────────────────
export function makeForklift(parentGroup, x, z, rotY = 0, forkHeight = 1.2) {
  const g = new THREE.Group();

  // Body + counterweight
  g.add(box(1.4, 0.75, 2.0, _mat.fkBody, 0,  0.55,  0));
  g.add(box(1.3, 0.55, 0.6, _mat.fkBody, 0,  0.75, -0.95));

  // Cabin (transparent – 1 draw call with blending)
  const cabin = box(1.35, 0.85, 1.4, _mat.fkCabin, 0, 1.35, 0.1);
  g.add(cabin);

  // ROPS pillars (4 corners) – consolidated into 1 InstancedMesh
  const ropsPillarGeo = geo(0.06, 1.0, 0.06);
  const ropsIM = new THREE.InstancedMesh(ropsPillarGeo, _mat.fkMast, 4);
  ropsIM.castShadow = false; ropsIM.receiveShadow = false;
  const _d = new THREE.Object3D();
  [[-0.6, 0.65], [0.6, 0.65], [-0.6, -0.45], [0.6, -0.45]].forEach(([px, pz], i) => {
    _d.position.set(px, 1.55, pz); _d.updateMatrix();
    ropsIM.setMatrixAt(i, _d.matrix);
  });
  ropsIM.instanceMatrix.needsUpdate = true;
  g.add(ropsIM);

  // ROPS top bar + mast beams
  g.add(box(1.36, 0.06, 1.3,  _mat.fkMast, 0, 2.02, 0.1));
  const mastH = 3.5;
  g.add(box(0.08, mastH, 0.08, _mat.fkMast, -0.28, mastH / 2, 1.08));
  g.add(box(0.08, mastH, 0.08, _mat.fkMast,  0.28, mastH / 2, 1.08));
  g.add(box(0.56, 0.07, 0.07,  _mat.fkMast, 0, mastH * 0.5, 1.08));

  // Windshield (PlaneGeometry – still 1 draw)
  const ws = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.75), _mat.fkGlass);
  ws.position.set(0, 1.35, 0.81); ws.castShadow = false; ws.receiveShadow = false;
  g.add(ws);

  // Wheels – InstancedMesh (4 draws → 1)
  const wheelIM = new THREE.InstancedMesh(_wheelGeo, _mat.fkWheel, 4);
  wheelIM.castShadow = false; wheelIM.receiveShadow = false;
  const hubIM = new THREE.InstancedMesh(_hubGeo, _mat.ladderRail, 4);
  hubIM.castShadow = false; hubIM.receiveShadow = false;
  [[-0.65, 0.3, 0.7], [0.65, 0.3, 0.7], [-0.65, 0.3, -0.7], [0.65, 0.3, -0.7]]
    .forEach(([wx, wy, wz], i) => {
      _d.position.set(wx, wy, wz); _d.rotation.set(0, 0, Math.PI / 2); _d.updateMatrix();
      wheelIM.setMatrixAt(i, _d.matrix);
      hubIM.setMatrixAt(i, _d.matrix);
    });
  wheelIM.instanceMatrix.needsUpdate = true;
  hubIM.instanceMatrix.needsUpdate = true;
  g.add(wheelIM); g.add(hubIM);

  // Fork carriage group (animated in main.js)
  const forkGroup = new THREE.Group();
  forkGroup.position.set(0, forkHeight, 1.12);
  g.add(forkGroup);

  forkGroup.add(box(0.72, 0.45, 0.07, _mat.fkMast, 0, 0.22, 0));
  for (const fx of [-0.2, 0.2]) {
    forkGroup.add(box(0.1, 0.055, 1.4,  _mat.fkFork, fx, 0,    0.65));
    forkGroup.add(box(0.1, 0.55,  0.055, _mat.fkFork, fx, 0.22, -0.07));
  }

  // Headlights – emissive quad ONLY (no PointLight)
  for (const lx of [-0.48, 0.48])
    g.add(box(0.14, 0.1, 0.06, _mat.fkLight, lx, 0.78, 1.04));

  // Seat
  g.add(box(0.55, 0.08, 0.55, _mat.fkBody, 0,  0.96, -0.08));
  g.add(box(0.55, 0.52, 0.07, _mat.fkBody, 0,  1.22, -0.34));

  g.position.set(x, 0, z);
  g.rotation.y = rotY;
  parentGroup.add(g);
  return { group: g, forkGroup };
}

// ── LOOSE FLOOR PALLET ───────────────────────────────────────────────────────
const _palletDummy = new THREE.Object3D();

export function makeLoosePallet(parentGroup, x, z, rotY = 0, withBoxes = true) {
  const g = new THREE.Group();

  const PW = 1.2, PD = 0.8, PT = 0.145;
  const plankW = 0.1, plankH = 0.022;
  const blockH = 0.11, blockW = 0.145;

  // Top deck – 9 planks as single InstancedMesh (9 draws → 1)
  const boardGeo = geo(plankW, plankH, PD);
  const boardIM  = new THREE.InstancedMesh(boardGeo, _mat.palWood, 9);
  boardIM.castShadow = false; boardIM.receiveShadow = false;
  for (let i = 0; i < 9; i++) {
    _palletDummy.position.set(-PW / 2 + (PW / 8) * i, PT - plankH / 2, 0);
    _palletDummy.rotation.set(0, 0, 0); _palletDummy.scale.set(1, 1, 1);
    _palletDummy.updateMatrix();
    boardIM.setMatrixAt(i, _palletDummy.matrix);
  }
  boardIM.instanceMatrix.needsUpdate = true;
  g.add(boardIM);

  // Bottom runners – 3 planks (3 draws → 1)
  const runnerGeo = geo(PW, plankH, 0.1);
  const runnerIM  = new THREE.InstancedMesh(runnerGeo, _mat.palWood, 3);
  runnerIM.castShadow = false; runnerIM.receiveShadow = false;
  [-PD / 2 + 0.07, 0, PD / 2 - 0.07].forEach((rz, i) => {
    _palletDummy.position.set(0, plankH / 2, rz);
    _palletDummy.updateMatrix();
    runnerIM.setMatrixAt(i, _palletDummy.matrix);
  });
  runnerIM.instanceMatrix.needsUpdate = true;
  g.add(runnerIM);

  // 9 wooden blocks (9 draws → 1)
  const blockGeo = geo(blockW, blockH, blockW);
  const blockIM  = new THREE.InstancedMesh(blockGeo, _mat.palDark, 9);
  blockIM.castShadow = false; blockIM.receiveShadow = false;
  let bi = 0;
  for (const bx of [-PW / 2 + 0.1, 0, PW / 2 - 0.1]) {
    for (const bz of [-PD / 2 + 0.1, 0, PD / 2 - 0.1]) {
      _palletDummy.position.set(bx, blockH / 2 + plankH, bz);
      _palletDummy.updateMatrix();
      blockIM.setMatrixAt(bi++, _palletDummy.matrix);
    }
  }
  blockIM.instanceMatrix.needsUpdate = true;
  g.add(blockIM);

  // ── Carton boxes using global InstancedMesh pool ──
  if (withBoxes) {
    // Ensure global InstancedMesh pool exists (max 80 boxes per color across all pallets)
    _ensureCartonIMs(parentGroup, 80);

    const bw = 0.52, bd = 0.36, bh = 0.38;
    const stackRows = 2, stackCols = 2, stackLayers = 3;

    for (let ly = 0; ly < stackLayers; ly++) {
      for (let row = 0; row < stackRows; row++) {
        for (let col = 0; col < stackCols; col++) {
          const ci = (ly + row + col) % BOX_COLORS.length;
          const im = _cartonIMs[ci];
          if (im && _cartonIdx[ci] < im.instanceMatrix.array.length / 16) {
            // Compute world transform manually
            const wx = x + (-bw / 2 + col * bw + bw * 0.02) * Math.cos(rotY)
                       - (0) * Math.sin(rotY);
            const wz = z + (-bw / 2 + col * bw + bw * 0.02) * Math.sin(rotY)
                       + (0) * Math.cos(rotY);
            // Simplified: store position relative to pallet group, then compensate
            _palletDummy.position.set(
              x + (-bw / 2 + col * bw + bw * 0.02),
              bh / 2 + PT + ly * bh,
              z + (-bd / 2 + row * bd + bd * 0.02)
            );
            _palletDummy.rotation.set(0, rotY + (ly === stackLayers - 1 ? (col - 0.5) * 0.06 : 0), 0);
            _palletDummy.scale.set(1, 1, 1);
            _palletDummy.updateMatrix();
            im.setMatrixAt(_cartonIdx[ci], _palletDummy.matrix);
            _cartonIdx[ci]++;
            im.count = _cartonIdx[ci];
            im.instanceMatrix.needsUpdate = true;
          }
        }
      }
    }
  }

  g.position.set(x, 0, z);
  g.rotation.y = rotY;
  parentGroup.add(g);
  return g;
}
