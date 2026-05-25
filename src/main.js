import * as THREE from '../lib/three.module.min.js';
import { OrbitControls } from '../lib/OrbitControls.js';
import { nearestFree, astar, rdp, tspNN, twoOpt } from './pathfinding.js';
import { makeNumSprite, dist3D, dist2DPos } from './utils.js';
import { makeLadder, makeForklift, makeLoosePallet } from './equipment.js';

const G = window;

// ── Load Map Data ───────────────────────────────────────────────────────────
let mapData;
let db = { racks: [], rackTypes: {}, inventory: [] };
try {
  const mapResp = await fetch('data/mapData.json');
  mapData = await mapResp.json();
  const dbResp = await fetch('data/database.json');
  db = await dbResp.json();
} catch (e) {
  console.error("Lỗi tải mapData.json", e);
}

// Ensure editor rack type aliases always exist in rackTypes
if (!db.rackTypes['standard']) db.rackTypes['standard'] = { RW: 2.6, RD: 1.0, RH: 7, RL: 3 };
if (!db.rackTypes['wide'])     db.rackTypes['wide']     = { RW: 3.6, RD: 1.2, RH: 7, RL: 3 };
if (!db.rackTypes['tall'])     db.rackTypes['tall']     = { RW: 2.6, RD: 1.0, RH: 10, RL: 4 };
if (!db.rackTypes['compact'])  db.rackTypes['compact']  = { RW: 2.0, RD: 0.8, RH: 5, RL: 2 };

// ── Seeded RNG ──────────────────────────────────────────────────────────────
let _seed = mapData?.seed || 12345;
function rand() { _seed = (_seed * 1664525 + 1013904223) >>> 0; return _seed / 4294967296; }

// ── Constants ───────────────────────────────────────────────────────────────
const FW = mapData?.warehouse?.FW ?? 80;
const FD = mapData?.warehouse?.FD ?? 60;
const wallH = mapData?.warehouse?.wallH ?? 12;

const rackCfg = mapData?.rack ?? {};
const RH = rackCfg.RH ?? 7, RL = rackCfg.RL ?? 3, RW = rackCfg.RW ?? 2.6, RD = rackCfg.RD ?? 1.0, RSPX = rackCfg.RSPX ?? 3.8;
const COLS = rackCfg.COLS ?? 8;
const rowZs = rackCfg.rowZs ?? [-21, -18, -7, -4, 4, 7, 18, 21];
const ROWS = rowZs.length;
const startX = -(COLS - 1) * RSPX / 2;
const goods = mapData?.categories ?? ['Điện tử', 'Thực phẩm', 'Dược phẩm', 'May mặc', 'Đồ gia dụng', 'Thiết bị', 'Kim khí', 'Nhựa hóa chất'];
const zoneC = { A: 0x34d399, B: 0xfbbf24, C: 0xf87171 };
function getZone(c) {
  const lim = rackCfg.zoneLimits || [2, 4];
  return c <= lim[0] ? 'A' : c <= lim[1] ? 'B' : 'C';
}

// ── Occupancy Grid helpers ──────────────────────────────────────────────────
const CELL = 0.5; // grid cell size in metres
const GW = Math.ceil(FW / CELL) + 2;
const GH = Math.ceil(FD / CELL) + 2;
function wToG(wx, wz) {
  return {
    c: Math.max(0, Math.min(GW - 1, Math.floor((wx + FW / 2) / CELL))),
    r: Math.max(0, Math.min(GH - 1, Math.floor((wz + FD / 2) / CELL)))
  };
}
function gToW(gc, gr) {
  return {
    x: gc * CELL - FW / 2 + CELL / 2,
    z: gr * CELL - FD / 2 + CELL / 2
  };
}

// ── State ───────────────────────────────────────────────────────────────────
let scene, camera, renderer, controls;
let layers = {};
let robots = [];
let animOn = true;
let robotSpeed = 1.0;
let palletData = [];
let totalP = 0, occP = 0, rackCount = 0;
let zoneCounts = { A: 0, B: 0, C: 0 };
const mmctx = document.getElementById('mmc').getContext('2d');
let frameCount = 0;
let proxies = [];    // invisible hit-test meshes, one per rack
let mmRacks = [];    // minimap rack data

// ── Matrix helper ──────────────────────────────────────────────────────────
const _dummy = new THREE.Object3D();
function setIM(im, idx, x, y, z, sy = 1) {
  _dummy.position.set(x, y, z);
  _dummy.scale.set(1, sy, 1);
  _dummy.rotation.set(0, 0, 0);
  _dummy.updateMatrix();
  im.setMatrixAt(idx, _dummy.matrix);
}

// ── Scene ──────────────────────────────────────────────────────────────────
scene = new THREE.Scene();
scene.background = new THREE.Color(0xd6e8f5);  // daylight sky blue
scene.fog = new THREE.FogExp2(0xc8dff0, 0.006); // light haze

camera = new THREE.PerspectiveCamera(52, innerWidth / innerHeight, 0.5, 500);
camera.position.set(42, 32, 42);

// PERF: cap pixelRatio at 1.25 on high-dpi; antialias only at 1× dpi
const dpr = Math.min(devicePixelRatio, 1.25);
renderer = new THREE.WebGLRenderer({ antialias: dpr <= 1, powerPreference: 'high-performance' });
renderer.setPixelRatio(dpr);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;  // PCF not Soft = faster
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
document.getElementById('c').appendChild(renderer.domElement);

controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.dampingFactor = 0.07;
controls.minDistance = 8; controls.maxDistance = 160;
controls.maxPolarAngle = Math.PI / 2.02;
controls.target.set(0, 4, 0); controls.update();

// ── Lights  (Daylight: bright sun + sky fill) ─────────────────────────────
scene.add(new THREE.AmbientLight(0xfff5e0, 1.0));              // warm ambient
scene.add(new THREE.HemisphereLight(0x87ceeb, 0x8fa87a, 0.8)); // sky / ground

const dir = new THREE.DirectionalLight(0xfff8e7, 2.4);         // bright sunlight
dir.position.set(50, 80, 40);
dir.castShadow = true;
dir.shadow.mapSize.set(512, 512);   // PERF: 512 vs 1024 = 4× cheaper shadow map
dir.shadow.camera.left = dir.shadow.camera.bottom = -72;
dir.shadow.camera.right = dir.shadow.camera.top = 72;
dir.shadow.camera.far = 220; dir.shadow.bias = -0.002;
scene.add(dir);

// Fill light from opposite side (soften shadows)
const fill = new THREE.DirectionalLight(0xcce8ff, 0.8);
fill.position.set(-40, 30, -30); scene.add(fill);

// PERF: 2 overhead fills instead of 5; zone accent lights removed (emissive handles them)
[-18, 18].forEach(x => {
  const pl = new THREE.PointLight(0xffffff, 0.5, 55, 1.2);
  pl.position.set(x, 9.5, 0); scene.add(pl);
});
// Total scene lights: AmbientLight + HemisphereLight + DirectionalLight(sun) +
// DirectionalLight(fill) + 2 overhead PointLights = 6 lights (was 23)

// ── Layer groups ──────────────────────────────────────────────────────────
['floor', 'walls', 'racks', 'pallets', 'robots', 'grid', 'equipment'].forEach(k => {
  layers[k] = new THREE.Group(); scene.add(layers[k]);
});

// ── Floor  (PERF: 1×1 flat – no subdivisions needed) ─────────────────────
const floorM = new THREE.Mesh(
  new THREE.PlaneGeometry(FW, FD),
  new THREE.MeshStandardMaterial({ color: 0xd4cfc8, roughness: .85, metalness: .02 }) // light concrete
);
floorM.rotation.x = -Math.PI / 2; floorM.receiveShadow = true;
layers.floor.add(floorM);

// Grid (off by default)
const gh = new THREE.GridHelper(80, 40, 0x2a3255, 0x1c2240);
gh.position.y = 0.015; layers.grid.add(gh); layers.grid.visible = false;

// Aisle yellow stripes
const lm = new THREE.LineBasicMaterial({ color: 0xf59e0b });
[[-40, -10, 40, -10], [-40, 10, 40, 10], [-10, -30, -10, 30], [10, -30, 10, 30]].forEach(p => {
  const g = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(p[0], .025, p[1]), new THREE.Vector3(p[2], .025, p[3])
  ]);
  layers.floor.add(new THREE.Line(g, lm));
});

// Loading dock
const dock = new THREE.Mesh(new THREE.BoxGeometry(18, .3, 5),
  new THREE.MeshStandardMaterial({ color: 0x222d3e, roughness: .8 }));
dock.position.set(0, .15, 28); dock.receiveShadow = true; layers.floor.add(dock);

// ── Walls (shared materials, castShadow only on exterior walls) ───────────
const wm = new THREE.MeshStandardMaterial({ color: 0xdde3ea, roughness: .9, metalness: .04 }); // light grey walls
const cm = new THREE.MeshStandardMaterial({ color: 0x8fa8c0, roughness: .6, metalness: .35 }); // steel-blue columns
const bm2 = new THREE.MeshStandardMaterial({ color: 0xb8c5d0, roughness: .8, metalness: .1 });  // light beams

function addBox(w, h, d, mat, x, y, z, grp, shadow = true) {
  const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  b.position.set(x, y, z); b.castShadow = shadow; b.receiveShadow = true; grp.add(b);
}
addBox(FW, wallH, .5, wm, 0, wallH / 2, -FD / 2, layers.walls);
addBox(28, wallH, .5, wm, -26, wallH / 2, FD / 2, layers.walls);
addBox(28, wallH, .5, wm, 26, wallH / 2, FD / 2, layers.walls);
addBox(.5, wallH, FD, wm, -FW / 2, wallH / 2, 0, layers.walls);
addBox(.5, wallH, FD, wm, FW / 2, wallH / 2, 0, layers.walls);

// Columns – PERF: InstancedMesh (15 draws → 1)
const colPos = [];
[-40, -22, -4, 4, 22, 40].forEach(x => [-30, 30].forEach(z => colPos.push([x, z])));
[-18, 0, 18].forEach(x => colPos.push([x, 0]));
const colIM = new THREE.InstancedMesh(new THREE.BoxGeometry(.85, wallH, .85), cm, colPos.length);
colIM.castShadow = true; colIM.receiveShadow = true;
colPos.forEach(([x, z], i) => setIM(colIM, i, x, wallH / 2, z));
colIM.instanceMatrix.needsUpdate = true; layers.walls.add(colIM);

// Ceiling beams (no shadow – tiny perf win)
for (let z = -25; z <= 25; z += 10) addBox(FW, .45, .35, bm2, 0, wallH - .25, z, layers.walls, false);

// Ceiling
const ceil = new THREE.Mesh(new THREE.PlaneGeometry(FW, FD),
  new THREE.MeshStandardMaterial({ color: 0xf0f4f8, roughness: .95 })); // white ceiling
ceil.rotation.x = Math.PI / 2; ceil.position.y = wallH; layers.walls.add(ceil);

// Light fixtures – PERF: InstancedMesh (25 draws → 1)
const fixPos = [];
[-28, -14, 0, 14, 28].forEach(x => [-22, -11, 0, 11, 22].forEach(z => fixPos.push([x, z])));
const fixIM = new THREE.InstancedMesh(
  new THREE.BoxGeometry(4.2, .12, .55),
  new THREE.MeshStandardMaterial({ color: 0xfafafa, roughness: .4, metalness: .3 }), // daytime – no emission needed
  fixPos.length);
fixPos.forEach(([x, z], i) => setIM(fixIM, i, x, wallH - .09, z));
fixIM.instanceMatrix.needsUpdate = true; layers.walls.add(fixIM);

// ── Racks, Pallets & Occupancy  ────────────────────────────────────────────
// Variables for racks
let palGeo, proxyMat, boxGeo;
window.occupancy = new Uint8Array(GW * GH); // 0=free 1=blocked


G.buildRacksAndPallets = () => {
  // Clear existing
  layers.racks.children.slice().forEach(c => layers.racks.remove(c));
  layers.pallets.children.slice().forEach(c => layers.pallets.remove(c));
  proxies.length = 0;
  palletData.length = 0;
  totalP = 0; occP = 0; rackCount = 0;
  zoneCounts = { A: 0, B: 0, C: 0 };
  
  if (!palGeo) palGeo = new THREE.BoxGeometry(1.0, .13, .72);
  if (!boxGeo) boxGeo = new THREE.BoxGeometry(.9, 1.0, .68);
  if (!proxyMat) proxyMat = new THREE.MeshBasicMaterial({visible:false});

  const instancedGroups = {};
  const ZONES=['A','B','C'];

  for (const [tKey, tData] of Object.entries(db.rackTypes)) {
    instancedGroups[tKey] = {};
    const uprGeo = new THREE.BoxGeometry(.12, tData.RH, .12);
    const bmGeo  = new THREE.BoxGeometry(tData.RW - 0.12, .12, .08); 
    const footGeo = new THREE.BoxGeometry(.2, .04, .24);
    const braceSteps = Math.floor(tData.RH / 1.0);
    const bLen = Math.hypot(1.0, tData.RD);
    const braceGeo = new THREE.BoxGeometry(.04, bLen, .04);

    const uMat = new THREE.MeshStandardMaterial({color: 0x0f3b7d, roughness: .6, metalness: .4}); 
    const bMat = new THREE.MeshStandardMaterial({color: 0xf97316, roughness: .5, metalness: .2}); 
    const brMat = new THREE.MeshStandardMaterial({color: 0x9ca3af, roughness: .7, metalness: .6}); 
    
    ZONES.forEach(z => {
      const count = Math.max(db.racks.length, 50) + 10; 
      const uIM = new THREE.InstancedMesh(uprGeo, uMat, count * 4);
      const bIM = new THREE.InstancedMesh(bmGeo, bMat, count * 10);
      const fIM = new THREE.InstancedMesh(footGeo, brMat, count * 4);
      const brIM = new THREE.InstancedMesh(braceGeo, brMat, count * braceSteps * 2);
      
      uIM.castShadow = true; uIM.receiveShadow = true;
      bIM.castShadow = true; bIM.receiveShadow = true;
      fIM.castShadow = false; fIM.receiveShadow = true;
      brIM.castShadow = false; brIM.receiveShadow = true;
      
      layers.racks.add(uIM); layers.racks.add(bIM); 
      layers.racks.add(fIM); layers.racks.add(brIM);
      
      instancedGroups[tKey][z] = { uIM, bIM, fIM, brIM, uIdx: 0, bIdx: 0, fIdx: 0, brIdx: 0 };
    });
  }

  const palMatOcc=new THREE.MeshStandardMaterial({color:0xe8d59a,roughness:.85});
  const palMatEmp=new THREE.MeshStandardMaterial({color:0x454555,roughness:.85});
  const MAX_PAL = Math.max(db.racks.length*20, 10000);
  const palIMOcc=new THREE.InstancedMesh(palGeo,palMatOcc,MAX_PAL);
  const palIMEmp=new THREE.InstancedMesh(palGeo,palMatEmp,MAX_PAL);
  palIMOcc.castShadow=true; palIMOcc.receiveShadow=true;
  palIMEmp.castShadow=false; palIMEmp.receiveShadow=true;
  layers.pallets.add(palIMOcc); layers.pallets.add(palIMEmp);
  let piOcc=0, piEmp=0;

  const N_BUCKETS=8;
  const boxIMs=Array.from({length:N_BUCKETS},(_,i)=>{
    const im=new THREE.InstancedMesh(boxGeo,
      new THREE.MeshStandardMaterial({color:new THREE.Color().setHSL(i/N_BUCKETS,.38,.58),roughness:.82}),
      Math.max(db.racks.length*10, 2000));
    im.castShadow=true; im.receiveShadow=true;  
    layers.pallets.add(im); return im;
  });
  const bxC=new Array(N_BUCKETS).fill(0);

  db.racks.forEach(rk => {
    rackCount++; zoneCounts[rk.zone]++;
    const t = db.rackTypes[rk.type] || {RW: 2.6, RD: 1.0, RH: 7, RL: 3};
    const grp = instancedGroups[rk.type] ? instancedGroups[rk.type][rk.zone] : null;
    const rotRad = (rk.rotationY || 0) * Math.PI / 180;
    const {RW, RD, RH, RL} = t;

    if (grp) {
      [[-RW/2,RD/2],[RW/2,RD/2],[-RW/2,-RD/2],[RW/2,-RD/2]].forEach(([ox,oz])=>{
        const lx = ox * Math.cos(rotRad) - oz * Math.sin(rotRad);
        const lz = ox * Math.sin(rotRad) + oz * Math.cos(rotRad);
        _dummy.position.set(rk.position.x + lx, RH/2, rk.position.z + lz);
        _dummy.scale.set(1, 1, 1);
        _dummy.rotation.set(0, rotRad, 0); 
        _dummy.updateMatrix();
        grp.uIM.setMatrixAt(grp.uIdx++, _dummy.matrix);
        // foot
        _dummy.position.set(rk.position.x + lx, .02, rk.position.z + lz);
        _dummy.updateMatrix();
        grp.fIM.setMatrixAt(grp.fIdx++, _dummy.matrix);
      });
      
      const braceSteps = Math.floor(RH / 1.0);
      const ang = Math.atan2(RD, 1.0);
      [-RW/2, RW/2].forEach(ox => {
        for (let i = 0; i < braceSteps; i++) {
            const by = i + 0.5;
            const rotX = (i % 2 === 0) ? ang : -ang;
            const lx = ox * Math.cos(rotRad);
            const lz = ox * Math.sin(rotRad);
            _dummy.position.set(rk.position.x + lx, by, rk.position.z + lz);
            _dummy.rotation.set(0, rotRad, 0);
            _dummy.rotateX(rotX);
            _dummy.updateMatrix();
            grp.brIM.setMatrixAt(grp.brIdx++, _dummy.matrix);
        }
      });
      
      for(let lv=0; lv<=RL; lv++){
        const finalY = lv === 0 ? 0.3 : lv*(RH/RL);
        [RD/2 + 0.06, -RD/2 - 0.06].forEach(oz=>{
          const lx = 0 * Math.cos(rotRad) - oz * Math.sin(rotRad);
          const lz = 0 * Math.sin(rotRad) + oz * Math.cos(rotRad);
          _dummy.position.set(rk.position.x + lx, finalY, rk.position.z + lz);
          _dummy.scale.set(1, 1, 1);
          _dummy.rotation.set(0, rotRad, 0);
          _dummy.updateMatrix();
          grp.bIM.setMatrixAt(grp.bIdx++, _dummy.matrix);
        });
      }
    }

    const isRot = (rk.rotationY || 0) % 180 !== 0;
    const proxy=new THREE.Mesh(new THREE.BoxGeometry(isRot?RD+.3:RW+.3, RH, isRot?RW+.3:RD+.3), proxyMat);
    proxy.position.set(rk.position.x, RH/2, rk.position.z);
    proxy.userData={zone: rk.zone, rack: rk.id};
    layers.racks.add(proxy); proxies.push(proxy);

    for(let lv=0;lv<RL;lv++){
      const finalY = lv === 0 ? 0.3 : lv*(RH/RL);
      const py = finalY + 0.13;
      [-RW/4, RW/4].forEach(px=>{
        const lx = px * Math.cos(rotRad);
        const lz = px * Math.sin(rotRad);
        const slotName = px < 0 ? 'left' : 'right';
        const pos = new THREE.Vector3(rk.position.x + lx, py, rk.position.z + lz);
        
        const item = db.inventory.find(i => i.rackId === rk.id && i.level === lv+1 && i.slot === slotName);
        totalP++;
        if (item) {
          occP++;
          _dummy.position.set(pos.x, pos.y, pos.z);
          _dummy.scale.set(1, 1, 1);
          _dummy.rotation.set(0, rotRad, 0);
          _dummy.updateMatrix();
          palIMOcc.setMatrixAt(piOcc++, _dummy.matrix);
          palletData.push({pos, zone: rk.zone, rack: rk.id, level: lv+1, goods: item.goods, cap: item.capacity});
          
          const bh=item.boxHeight || 0.6;
          const bucket=item.colorBucket || 0;
          if(bxC[bucket] < bxC.length*1000){ // safe
            _dummy.position.set(pos.x, pos.y+.065+bh/2, pos.z);
            _dummy.scale.set(1,bh,1); _dummy.rotation.set(0, rotRad + (Math.random() - .5)*.1, 0); _dummy.updateMatrix();
            boxIMs[bucket].setMatrixAt(bxC[bucket]++, _dummy.matrix);
          }
        } else {
          _dummy.position.set(pos.x, pos.y, pos.z);
          _dummy.scale.set(1, 1, 1);
          _dummy.rotation.set(0, rotRad, 0);
          _dummy.updateMatrix();
          palIMEmp.setMatrixAt(piEmp++, _dummy.matrix);
        }
      });
    }
  });

  for (const tKey in instancedGroups) {
    for (const z in instancedGroups[tKey]) {
      const grp = instancedGroups[tKey][z];
      grp.uIM.count = grp.uIdx; grp.uIM.instanceMatrix.needsUpdate = true;
      grp.bIM.count = grp.bIdx; grp.bIM.instanceMatrix.needsUpdate = true;
      if (grp.fIM) { grp.fIM.count = grp.fIdx; grp.fIM.instanceMatrix.needsUpdate = true; }
      if (grp.brIM) { grp.brIM.count = grp.brIdx; grp.brIM.instanceMatrix.needsUpdate = true; }
    }
  }
  palIMOcc.count=piOcc; palIMOcc.instanceMatrix.needsUpdate=true;
  palIMEmp.count=piEmp; palIMEmp.instanceMatrix.needsUpdate=true;
  boxIMs.forEach((im,i)=>{ im.count=bxC[i]; im.instanceMatrix.needsUpdate=true; });

  // Update occupancy grid
  window.occupancy.fill(0);
  for (let c = 0; c < GW; c++) { window.occupancy[c] = 1; window.occupancy[(GH - 1) * GW + c] = 1; }
  for (let r = 0; r < GH; r++) { window.occupancy[r * GW] = 1; window.occupancy[r * GW + GW - 1] = 1; }
  
  const RACK_MAR = 0.35;
  db.racks.forEach(rk => {
    const rx = rk.position.x;
    const rz = rk.position.z;
    const t = db.rackTypes[rk.type] || {RW: 2.6, RD: 1.0};
    const isRot = (rk.rotationY || 0) % 180 !== 0;
    const w = isRot ? t.RD : t.RW;
    const d = isRot ? t.RW : t.RD;
    const g1=wToG(rx-w/2-RACK_MAR, rz-d/2-RACK_MAR);
    const g2=wToG(rx+w/2+RACK_MAR, rz+d/2+RACK_MAR);
    for(let r=g1.r;r<=g2.r;r++)
      for(let cc=g1.c;cc<=g2.c;cc++)
        if(r*GW+cc < window.occupancy.length) window.occupancy[r*GW+cc]=1;
  });

  // Minimap racks
  mmRacks = [];
  const zco={A:'#34d399',B:'#fbbf24',C:'#f87171'};
  db.racks.forEach(rk => {
    const rx = rk.position.x;
    const rz = rk.position.z;
    const t = db.rackTypes[rk.type] || {RW: 2.6, RD: 1.0};
    const isRot = (rk.rotationY || 0) % 180 !== 0;
    const w = isRot ? t.RD : t.RW;
    const d = isRot ? t.RW : t.RD;
    const x1=((rx-w/2+FW/2)/FW)*132+4, y1=((rz-d/2+FD/2)/FD)*92+4;
    const x2=((rx+w/2+FW/2)/FW)*132+4, y2=((rz+d/2+FD/2)/FD)*92+4;
    mmRacks.push({x:x1,y:y1,w:Math.max(x2-x1,2),h:Math.max(y2-y1,2),c:zco[rk.zone]||'#4a90d9'});
  });

  document.getElementById('sv-racks').textContent = rackCount;
  document.getElementById('sv-pallets').textContent = occP;
  document.getElementById('sv-cap').textContent = (totalP>0 ? Math.round(occP / totalP * 100) : 0) + '%';
  document.getElementById('zk-all').textContent = rackCount + ' kệ';
  document.getElementById('zk-A').textContent = zoneCounts.A + ' kệ';
  document.getElementById('zk-B').textContent = zoneCounts.B + ' kệ';
  document.getElementById('zk-C').textContent = zoneCounts.C + ' kệ';
  syncEditorStats?.(); // keep editor panel stats live (safe call – defined later in file)
};

G.buildRacksAndPallets();

// ── Equipment: Ladders, Forklifts, Floor Pallets ─────────────────────────
// Ladders leaning near rack ends
makeLadder(layers.equipment, -36, -21, 0);
makeLadder(layers.equipment, -36,  21, 0);
makeLadder(layers.equipment,  36, -21, Math.PI);
makeLadder(layers.equipment,  36,  21, Math.PI);

// Static forklifts parked at loading dock area
const fk1 = makeForklift(layers.equipment, -12, 22, Math.PI * 0.08, 0);
const fk2 = makeForklift(layers.equipment,  12, 22, -Math.PI * 0.05, 0);

// Animated forklift – patrols along the main aisle
const fk3 = makeForklift(layers.equipment, -8, 0, 0, 1.2);
const _fk3State = { t: 0, dir: 1, speed: 0.0008, pathX: [[-8, 0], [8, 0]] };
G._forklifts = [{ ...fk3, state: _fk3State }];
// Raise/lower forks gently on fk1 over time (cosmetic)
G._staticForklifts = [fk1, fk2];

// Floor pallets scattered near dock
const palletPositions = [
  [-7, 24, 0], [-4, 24, Math.PI / 6],
  [4, 24, 0],  [7, 24, -Math.PI / 8],
  [-14, 24, Math.PI / 4, false],  // empty pallet (no boxes)
  [14, 24, 0, false],
];
palletPositions.forEach(([px, pz, pRot, boxes = true]) =>
  makeLoosePallet(layers.equipment, px, pz, pRot, boxes)
);

// ── Minimap Function ────────────────────────────────────────────────────────

// ── Robots  (PERF: shared geometries/materials, fewer segments) ───────────
const rpaths = mapData?.robotPaths ?? [
  [[-38, 0, 0], [38, 0, 0]], [[0, 0, -28], [0, 0, 28]], [[-38, 0, -10], [38, 0, -10]],
  [[5, 0, -26], [5, 0, 26]], [[-26, 0, 13], [26, 0, 13]], [[-38, 0, 10], [38, 0, 10]],
];
const rbGeo = new THREE.BoxGeometry(.95, .32, .72);
const rdGeo = new THREE.SphereGeometry(.22, 8, 6, 0, Math.PI * 2, 0, Math.PI * .55);
const rwGeo = new THREE.CylinderGeometry(.13, .13, .1, 8);
const rbM = new THREE.MeshStandardMaterial({ color: 0x22d3ee, roughness: .28, metalness: .72, emissive: new THREE.Color(0x0a6070), emissiveIntensity: .45 });
const rdM = new THREE.MeshStandardMaterial({ color: 0x38bbdd, roughness: .2, metalness: .8 });
const rwM = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: .9 });

rpaths.forEach(path => {
  const g = new THREE.Group();
  const base = new THREE.Mesh(rbGeo, rbM); base.castShadow = false; g.add(base);
  const top = new THREE.Mesh(rdGeo, rdM); top.position.y = .28; g.add(top);
  [[-0.36, -0.3], [0.36, -0.3], [-0.36, 0.3], [0.36, 0.3]].forEach(([wx, wz]) => {
    const w = new THREE.Mesh(rwGeo, rwM); w.position.set(wx, -.17, wz); w.rotation.z = Math.PI / 2; g.add(w);
  });
  // PERF: removed per-robot PointLight (was 6 lights); emissive material still glows
  g.position.set(path[0][0], .23, path[0][2]);
  layers.robots.add(g);
  robots.push({ mesh: g, s: path[0], e: path[1], t: rand(), sp: .0015 + rand() * .002, d: 1 });
});

// ── Raycasting  (PERF: intersect proxy list, no traverse) ─────────────────
const ray = new THREE.Raycaster();
const mouse = new THREE.Vector2();
const tt = document.getElementById('tt');

window.addEventListener('mousemove', e => {
  mouse.x = (e.clientX / innerWidth) * 2 - 1;
  mouse.y = -(e.clientY / innerHeight) * 2 + 1;
});
window.addEventListener('click', e => {
  if (editMode) return;
  if (e.target.closest('#sb') || e.target.closest('#topbar') || e.target.closest('#route-panel')) return;
  ray.setFromCamera(mouse, camera);
  const hits = ray.intersectObjects(proxies, false);
  if (hits.length) {
    const hitProxy = hits[0].object;
    const hp = hitProxy.position;
    // ── Route selection mode ──
    if (routeSelMode) {
      toggleRackSelection(hitProxy);
      return;
    }
    // ── Tooltip mode ──
    let best = null, bestD = 1e9;
    palletData.forEach(p => {
      const d = Math.abs(p.pos.x - hp.x) + Math.abs(p.pos.z - hp.z);
      if (d < bestD) { bestD = d; best = p; }
    });
    if (best && bestD < 5) {
      document.getElementById('tt-name').textContent = 'Kệ ' + best.zone + '-' + String(best.rack).padStart(2, '0');
      document.getElementById('tt-zone').textContent = 'Khu ' + best.zone;
      document.getElementById('tt-lv').textContent = 'Tầng ' + best.level;
      document.getElementById('tt-st').textContent = 'Có hàng ✓';
      document.getElementById('tt-g').textContent = best.goods;
      document.getElementById('tt-cp').textContent = best.cap;
      tt.style.left = (e.clientX + 16) + 'px'; tt.style.top = (e.clientY - 8) + 'px';
      tt.className = 'show'; return;
    }
  }
  tt.className = '';
});

// ── Camera presets ────────────────────────────────────────────────────────
const camP = {
  iso: { p: [42, 32, 42], t: [0, 4, 0] }, top: { p: [0, 90, .01], t: [0, 0, 0] },
  front: { p: [0, 18, 62], t: [0, 5, 0] }, side: { p: [62, 18, 0], t: [0, 5, 0] },
};
G.camView = k => {
  document.querySelectorAll('.acts .btn').forEach(b => b.classList.remove('on'));
  document.getElementById('bv-' + k)?.classList.add('on');
  const v = camP[k]; if (!v) return;
  const ps = camera.position.clone(), pe = new THREE.Vector3(...v.p);
  const ts = controls.target.clone(), te = new THREE.Vector3(...v.t);
  let t = 0;
  const af = () => { t += .04; const k2 = 1 - Math.pow(1 - Math.min(t, 1), 3); camera.position.lerpVectors(ps, pe, k2); controls.target.lerpVectors(ts, te, k2); controls.update(); if (t < 1) requestAnimationFrame(af); };
  af();
};
G.toggleAnim = () => { animOn = !animOn; document.getElementById('b-anim').textContent = (animOn ? '⏸' : '▶') + ' Robots'; };
G.layerToggle = k => { if (layers[k]) layers[k].visible = !layers[k].visible; };
G.filterZone = z => { document.querySelectorAll('.zc').forEach(el => el.classList.remove('on')); document.getElementById('z-' + z)?.classList.add('on'); };
G.setBright = v => { document.getElementById('vbright').textContent = v + '%'; renderer.toneMappingExposure = .25 + (v / 100) * 1.5; };
G.setFog = v => { document.getElementById('vfog').textContent = v + '%'; scene.fog.density = .001 + (v / 100) * .035; };
G.setSpeed = v => { robotSpeed = v / 5; document.getElementById('vspeed').textContent = robotSpeed.toFixed(1) + 'x'; };
let sbOpen = window.innerWidth > 640; // start closed on phone
G.toggleSb = () => {
  sbOpen = !sbOpen;
  document.getElementById('sb').classList.toggle('hide', !sbOpen);
  const t = document.getElementById('sb-tog');
  t.textContent = sbOpen ? '❮' : '❯'; t.classList.toggle('hide', !sbOpen);
  // Show/hide overlay on mobile
  const overlay = document.getElementById('sb-overlay');
  if (overlay) overlay.classList.toggle('show', sbOpen);
};
// Apply initial sidebar state on mobile
if (!sbOpen) {
  document.getElementById('sb')?.classList.add('hide');
  document.getElementById('sb-tog')?.classList.add('hide');
}


function drawMinimap() {
  mmctx.fillStyle = '#e8f0f7'; mmctx.fillRect(0, 0, 140, 100);
  mmctx.strokeStyle = 'rgba(37,99,235,.25)'; mmctx.lineWidth = 1; mmctx.strokeRect(2, 2, 136, 96);
  mmRacks.forEach(r => { mmctx.fillStyle = r.c; mmctx.fillRect(r.x, r.y, r.w, r.h); });
  const pt = (wx, wz) => ({
    x: Math.max(4, Math.min(136, ((wx + FW / 2) / FW) * 132 + 4)),
    y: Math.max(4, Math.min(96, ((wz + FD / 2) / FD) * 92 + 4))
  });
  robots.forEach(r => {
    const p = pt(r.mesh.position.x, r.mesh.position.z);
    mmctx.fillStyle = '#22d3ee'; mmctx.beginPath(); mmctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2); mmctx.fill();
  });
  const cp = pt(camera.position.x, camera.position.z);
  mmctx.strokeStyle = '#fff'; mmctx.lineWidth = 1.5;
  mmctx.beginPath(); mmctx.arc(cp.x, cp.y, 3.5, 0, Math.PI * 2); mmctx.stroke();
}

// ── Resize ────────────────────────────────────────────────────────────────
window.addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ════════════════════════════════════════════════════════════════════════════
// ROUTE PLANNER – TSP (Nearest Neighbour + 2-opt) with 3D visualisation
// ════════════════════════════════════════════════════════════════════════════

// ── A* helpers (uses occupancy grid built above) ─────────────────────────


const DEPOT = new THREE.Vector3(0, 0.3, 28); // loading dock

// State
let routeSelMode = false;
let selectedProxies = [];    // proxies chosen by user
let computedRouteOrder = []; // ordered indices into selectedProxies (after TSP)
let routePoints3D = [];     // THREE.Vector3[] of full route including depot
let routeLayer = new THREE.Group();
scene.add(routeLayer);

// Worker avatar – human-like character (body + head group)
const workerGroup = new THREE.Group();
// Body (torso)
const wBodyMat = new THREE.MeshStandardMaterial({ color: 0xff6b35, roughness: .4, metalness: .1, emissive: new THREE.Color(0xff3300), emissiveIntensity: .3 });
const wHeadMat = new THREE.MeshStandardMaterial({ color: 0xffd9b3, roughness: .5, metalness: .0 });
const wLegMat = new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: .6, metalness: .0 });
const wBody = new THREE.Mesh(new THREE.BoxGeometry(.55, .8, .35), wBodyMat);
const wHead = new THREE.Mesh(new THREE.SphereGeometry(.23, 10, 8), wHeadMat);
const wLegL = new THREE.Mesh(new THREE.BoxGeometry(.2, .5, .22), wLegMat);
const wLegR = new THREE.Mesh(new THREE.BoxGeometry(.2, .5, .22), wLegMat);
wHead.position.y = .65;
wLegL.position.set(-.15, -.65, 0);
wLegR.position.set(.15, -.65, 0);
workerGroup.add(wBody, wHead, wLegL, wLegR);
workerGroup.position.y = 1.1; // raised so legs touch floor
workerGroup.visible = false;
workerGroup.castShadow = true;
const workerMesh = workerGroup; // alias for compat
const workerLight = new THREE.PointLight(0xff6b35, 1.8, 7);
workerLight.visible = false;
scene.add(workerGroup); scene.add(workerLight);

// Path tube material – stored globally for pulsing animation
let routeTubeMat = null;

let workerAnimating = false;
let workerPaused = false;
let workerSegIdx = 0;   // which waypoint segment
let workerSegT = 0;   // 0..1 within segment
let workerPickIdx = 0;   // which stop we're heading to (in computedRouteOrder)
let workerPickTimer = 0;   // countdown for picking animation (seconds)
let workerPicking = false; // true while paused for picking
const WORKER_SPEED = 4.0;  // m/s comfortable warehouse walk
const PICK_TIME = 1.8;  // seconds to "pick" at each rack
// Track which routePoints3D index corresponds to each stop
let stopWaypointIdx = []; // filled in calcRoute

// Selection indicator meshes: glowing ring per selected rack
const selIndicators = new Map(); // proxy → {ring, label}
const ringGeo = new THREE.TorusGeometry(1.6, 0.12, 8, 32);
const ringMat = new THREE.MeshStandardMaterial({
  color: 0x2563eb, emissive: new THREE.Color(0x2563eb), emissiveIntensity: 1.2,
  roughness: .1, metalness: .5
});





// ── Toggle route panel ────────────────────────────────────────────────────
G.toggleRoutePanel = () => {
  const panel = document.getElementById('route-panel');
  const btn = document.getElementById('b-route');
  panel.classList.toggle('open');
  btn.classList.toggle('on', panel.classList.contains('open'));
};

// ── Toggle selection mode ────────────────────────────────────────────────
G.toggleSelMode = () => {
  routeSelMode = !routeSelMode;
  const btn = document.getElementById('btn-sel-mode');
  const hint = document.getElementById('rp-hint');
  if (routeSelMode) {
    btn.textContent = '✅ Đang chọn kệ (bấm lại để tắt)';
    btn.style.background = 'rgba(22,163,74,.12)';
    btn.style.color = '#16a34a';
    btn.style.borderColor = 'rgba(22,163,74,.3)';
    hint.textContent = '🖱️ Click vào kệ hàng để thêm/xoá điểm dừng';
    hint.style.background = 'rgba(22,163,74,.1)';
    hint.style.color = '#16a34a';
    hint.style.borderColor = 'rgba(22,163,74,.25)';
    document.body.style.cursor = 'crosshair';
  } else {
    btn.textContent = '🎯 Bật chế độ chọn kệ';
    btn.style.cssText = '';
    hint.textContent = 'Bật chế độ chọn rồi click vào kệ để thêm điểm dừng';
    hint.style.cssText = '';
    document.body.style.cursor = '';
  }
};

// ── Toggle rack selection ────────────────────────────────────────────────
function toggleRackSelection(proxy) {
  const idx = selectedProxies.indexOf(proxy);
  if (idx === -1) {
    // Add
    selectedProxies.push(proxy);
    const ring = new THREE.Mesh(ringGeo, ringMat.clone());
    ring.position.set(proxy.position.x, RH + 0.3, proxy.position.z);
    ring.rotation.x = Math.PI / 2;
    routeLayer.add(ring);
    const sp = makeNumSprite(selectedProxies.length);
    sp.position.set(proxy.position.x, RH + 1.8, proxy.position.z);
    routeLayer.add(sp);
    selIndicators.set(proxy, { ring, sprite: sp });
  } else {
    // Remove
    selectedProxies.splice(idx, 1);
    const ind = selIndicators.get(proxy);
    if (ind) { routeLayer.remove(ind.ring); routeLayer.remove(ind.sprite); selIndicators.delete(proxy); }
    // Re-number remaining
    selectedProxies.forEach((p, i) => {
      const ind2 = selIndicators.get(p);
      if (ind2) {
        routeLayer.remove(ind2.sprite);
        const newSp = makeNumSprite(i + 1);
        newSp.position.set(p.position.x, RH + 1.8, p.position.z);
        routeLayer.add(newSp);
        ind2.sprite = newSp;
      }
    });
  }
  updateRouteUI();
}

// ── Update UI list ────────────────────────────────────────────────────────
function updateRouteUI() {
  const container = document.getElementById('rp-items');
  const count = document.getElementById('rp-count');
  count.textContent = selectedProxies.length;
  document.getElementById('btn-calc').disabled = selectedProxies.length < 1;

  if (selectedProxies.length === 0) {
    container.innerHTML = '<div class="rp-empty">Chưa có điểm dừng nào</div>';
    return;
  }
  container.innerHTML = selectedProxies.map((p, i) => {
    const zone = p.userData.zone;
    const rack = p.userData.rack;
    // find goods at this rack
    const pd = palletData.find(d => Math.abs(d.pos.x - p.position.x) < .5 && Math.abs(d.pos.z - p.position.z) < .5);
    const goods = pd ? pd.goods : 'Hàng hóa';
    return `<div class="rp-item">
      <div class="rp-num">${i + 1}</div>
      <div class="rp-item-info">
        <div class="rp-item-name">Kệ ${zone}-${String(rack).padStart(2, '0')}</div>
        <div class="rp-item-sub">Khu ${zone} · ${goods}</div>
      </div>
      <button class="rp-del" onclick="removeStop(${i})" title="Xoá">✕</button>
    </div>`;
  }).join('');
}

G.removeStop = (i) => {
  const proxy = selectedProxies[i];
  selectedProxies.splice(i, 1);
  const ind = selIndicators.get(proxy);
  if (ind) { routeLayer.remove(ind.ring); routeLayer.remove(ind.sprite); selIndicators.delete(proxy); }
  // Re-number
  selectedProxies.forEach((p, j) => {
    const ind2 = selIndicators.get(p);
    if (ind2) {
      routeLayer.remove(ind2.sprite);
      const newSp = makeNumSprite(j + 1);
      newSp.position.set(p.position.x, RH + 1.8, p.position.z);
      routeLayer.add(newSp);
      ind2.sprite = newSp;
    }
  });
  updateRouteUI();
  clearRouteViz();
};





// ── Calculate route ───────────────────────────────────────────────────────
G.calcRoute = () => {
  if (selectedProxies.length === 0) return;

  // Build points: depot + each selected rack
  const pts = [DEPOT.clone()];
  selectedProxies.forEach(p => pts.push(new THREE.Vector3(p.position.x, 0.3, p.position.z)));

  // Run TSP
  let route = tspNN(pts);
  if (selectedProxies.length <= 12) route = twoOpt(route, pts); // 2-opt for small sets

  // Compute total distance
  let total = 0;
  for (let i = 0; i < route.length - 1; i++) total += pts[route[i]].distanceTo(pts[route[i + 1]]);

  // Store ordered stop indices
  computedRouteOrder = route.slice(1, -1).map(i => i - 1);

  // Build A* path for each segment (worker walks through aisles)
  routePoints3D = [];
  let totalAisle = 0;
  const segLengths = [];
  for (let i = 0; i < route.length - 1; i++) {
    const fromW = pts[route[i]];
    const toW = pts[route[i + 1]];
    const fromG = nearestFree(fromW.x, fromW.z, window.occupancy, GW, GH, wToG);
    const toG = nearestFree(toW.x, toW.z, window.occupancy, GW, GH, wToG);
    const rawPath = astar(fromG, toG, window.occupancy, GW, GH, gToW);
    // Simplify the grid path (removes collinear steps, keeps turns)
    const simplified = rdp(rawPath, 0.25);
    // Compute segment aisle distance
    let segD = 0;
    for (let k = 0; k < simplified.length - 1; k++)
      segD += Math.hypot(simplified[k + 1].x - simplified[k].x, simplified[k + 1].z - simplified[k].z);
    segLengths.push(segD);
    totalAisle += segD;
    // Append to route (skip first point of each segment except first to avoid duplicates)
    simplified.forEach((p, j) => {
      if (i === 0 || j > 0) routePoints3D.push(new THREE.Vector3(p.x, 0.3, p.z));
    });
  }

  // Visualise path in 3D
  drawRoutePath();

  // UI – use actual aisle distance
  const timeMin = Math.round((totalAisle / WORKER_SPEED) / 60 * 10) / 10;
  document.getElementById('r-dist').textContent = totalAisle.toFixed(1) + ' m (đường đi thực)';
  document.getElementById('r-time').textContent = timeMin < 1
    ? Math.round(totalAisle / WORKER_SPEED) + ' giây'
    : timeMin + ' phút';
  document.getElementById('r-stops').textContent = selectedProxies.length + ' kệ';

  // Steps – use aisle segment lengths
  const stepsEl = document.getElementById('rp-steps');
  stepsEl.innerHTML = '';
  for (let i = 0; i < route.length - 1; i++) {
    const fromLabel = i === 0 ? 'Cửa xuất hàng' : (() => {
      const pi = route[i] - 1; const p = selectedProxies[pi]; if (!p) return '–';
      return `Kệ ${p.userData.zone}-${String(p.userData.rack).padStart(2, '0')}`;
    })();
    const toLabel = i === route.length - 2 ? 'Cửa xuất hàng' : (() => {
      const pi = route[i + 1] - 1; const p = selectedProxies[pi]; if (!p) return '–';
      return `Kệ ${p.userData.zone}-${String(p.userData.rack).padStart(2, '0')}`;
    })();
    const div = document.createElement('div'); div.className = 'rp-step';
    div.innerHTML = `<div class="rp-step-n">${i + 1}</div>
      <div class="rp-step-info">
        <div class="rp-step-name">${fromLabel} → ${toLabel}</div>
        <div class="rp-step-d">${(segLengths[i] || 0).toFixed(1)} m qua lối đi</div>
      </div>`;
    stepsEl.appendChild(div);
  }

  document.getElementById('rp-result').style.display = 'block';
  document.getElementById('btn-anim-route').disabled = false;
};

// ── Draw 3D path ──────────────────────────────────────────────────────────
function drawRoutePath() {
  clearRouteViz();
  if (routePoints3D.length < 2) return;

  // ─ Main glowing tube (TubeGeometry – visible 3D path)
  const curve = new THREE.CatmullRomCurve3(routePoints3D, false, 'centripetal', 0.5);
  const segments = Math.max(60, routePoints3D.length * 12);

  // Outer halo tube (translucent, wider)
  const haloMat = new THREE.MeshStandardMaterial({
    color: 0xfbbf24, emissive: new THREE.Color(0xf59e0b), emissiveIntensity: 1.0,
    transparent: true, opacity: .35, roughness: .3, metalness: .2, side: THREE.DoubleSide
  });
  const haloMesh = new THREE.Mesh(new THREE.TubeGeometry(curve, segments, 0.28, 8, false), haloMat);
  haloMesh.userData.routeViz = true; routeLayer.add(haloMesh);

  // Inner solid tube (orange, bright)
  routeTubeMat = new THREE.MeshStandardMaterial({
    color: 0xff6b35, emissive: new THREE.Color(0xff4400), emissiveIntensity: 1.2,
    roughness: .25, metalness: .3
  });
  const tubeMesh = new THREE.Mesh(new THREE.TubeGeometry(curve, segments, 0.14, 6, false), routeTubeMat);
  tubeMesh.userData.routeViz = true; routeLayer.add(tubeMesh);

  // ─ Direction arrows (cones) every ~3 metres along the curve
  const arrowMat = new THREE.MeshStandardMaterial({
    color: 0xfbbf24, emissive: new THREE.Color(0xf59e0b), emissiveIntensity: 1.0, roughness: .2
  });
  const arrowGeo = new THREE.ConeGeometry(0.22, 0.55, 6);
  const totalLen = curve.getLength();
  const arrowStep = 3.5; // place arrow every 3.5 m
  const arrowCount = Math.max(1, Math.floor(totalLen / arrowStep));
  for (let ai = 1; ai <= arrowCount; ai++) {
    const t = ai / (arrowCount + 1);
    const pos = curve.getPointAt(t);
    const tan = curve.getTangentAt(t);
    const arrow = new THREE.Mesh(arrowGeo, arrowMat);
    arrow.position.set(pos.x, 0.5, pos.z);
    // Align cone to direction of travel (in XZ plane)
    const angle = Math.atan2(tan.x, tan.z);
    arrow.rotation.x = Math.PI / 2;   // point horizontal
    arrow.rotation.z = -angle + Math.PI;
    arrow.userData.routeViz = true; routeLayer.add(arrow);
  }

  // ─ Waypoint stop markers (big glowing rings + numbered labels)
  computedRouteOrder.forEach((selIdx, orderPos) => {
    const proxy = selectedProxies[selIdx];
    if (!proxy) return;

    // Pulsing ring on floor at each stop
    const stopRingGeo = new THREE.TorusGeometry(1.1, 0.15, 8, 32);
    const stopRingMat = new THREE.MeshStandardMaterial({
      color: 0xff6b35, emissive: new THREE.Color(0xff4400), emissiveIntensity: 1.2, roughness: .1
    });
    const stopRing = new THREE.Mesh(stopRingGeo, stopRingMat);
    stopRing.position.set(proxy.position.x, 0.18, proxy.position.z);
    stopRing.rotation.x = Math.PI / 2;
    stopRing.userData.routeViz = true;
    stopRing.userData.stopRing = orderPos; // for picking highlight
    routeLayer.add(stopRing);

    // Big numbered sprite above
    const numSp = makeNumSprite(orderPos + 1, '#ff6b35');
    numSp.scale.set(2.0, 2.0, 1);
    numSp.position.set(proxy.position.x, RH + 2.4, proxy.position.z);
    numSp.userData.routeViz = true; routeLayer.add(numSp);
  });

  // ─ Start / End depot marker
  const depotSp = makeNumSprite('🏁', '#2563eb');
  depotSp.scale.set(2.2, 2.2, 1);
  depotSp.position.set(DEPOT.x, 3.5, DEPOT.z);
  depotSp.userData.routeViz = true; routeLayer.add(depotSp);
}

function clearRouteViz() {
  const toRemove = [];
  routeLayer.traverse(o => { if (o.userData.routeViz) toRemove.push(o); });
  toRemove.forEach(o => routeLayer.remove(o));
  workerGroup.visible = false; workerLight.visible = false;
  workerAnimating = false; workerPaused = false; workerPicking = false;
  routeTubeMat = null;
  document.getElementById('rp-sim').style.display = 'none';
  document.getElementById('btn-anim-route').textContent = '▶ Bắt đầu mô phỏng';
  document.getElementById('btn-anim-route').disabled = false;
  document.getElementById('btn-pause').style.display = 'none';
}

// ── Animate worker ────────────────────────────────────────────────────────
G.animRoute = () => {
  if (routePoints3D.length < 2) return;
  buildStopWaypointIdx();
  workerSegIdx = 0; workerSegT = 0;
  workerPickIdx = 0; workerPicking = false; workerPickTimer = 0; workerPaused = false;
  workerGroup.position.copy(routePoints3D[0]);
  workerGroup.position.y = 1.1;
  workerGroup.visible = true; workerLight.visible = true;
  workerAnimating = true;
  document.getElementById('rp-sim').style.display = 'block';
  document.getElementById('btn-anim-route').textContent = '↺ Chạy lại';
  document.getElementById('btn-pause').style.display = '';
  document.getElementById('btn-pause').textContent = '⏸ Tạm';
  updateSimHUD();
  G.camView('iso');
};

G.pauseRoute = () => {
  if (!workerAnimating) return;
  workerPaused = !workerPaused;
  document.getElementById('btn-pause').textContent = workerPaused ? '▶ Tiếp' : '⏸ Tạm';
};

// Build lookup: for each route stop, which routePoints3D index is closest to that rack?
function buildStopWaypointIdx() {
  stopWaypointIdx = [];
  computedRouteOrder.forEach((selIdx) => {
    const proxy = selectedProxies[selIdx];
    if (!proxy) { stopWaypointIdx.push(0); return; }
    let best = 0, bestD = Infinity;
    routePoints3D.forEach((pt, i) => {
      const d = Math.hypot(pt.x - proxy.position.x, pt.z - proxy.position.z);
      if (d < bestD) { bestD = d; best = i; }
    });
    stopWaypointIdx.push(best);
  });
  stopWaypointIdx.push(routePoints3D.length - 1); // depot return
}

function updateSimHUD() {
  const total = computedRouteOrder.length;
  const current = Math.min(workerPickIdx, total);
  const pct = total > 0 ? (current / (total + 1)) * 100 : 0;
  document.getElementById('rp-sim-pbar').style.width = pct + '%';
  document.getElementById('rp-sim-stops').textContent = `${current} / ${total} điểm đã lấy`;

  if (workerPicking) {
    const selIdx = computedRouteOrder[current - 1];
    const proxy = selIdx !== undefined ? selectedProxies[selIdx] : null;
    const name = proxy ? `Kệ ${proxy.userData.zone}-${String(proxy.userData.rack).padStart(2, '0')}` : '–';
    document.getElementById('rp-sim-status').textContent = '📦 Đang lấy hàng...';
    document.getElementById('rp-sim-rack').textContent = name;
    document.getElementById('rp-sim-sub').textContent = '☕ Chuẩn bị kiện hàng';
  } else if (!workerAnimating && workerSegIdx >= routePoints3D.length - 1) {
    document.getElementById('rp-sim-status').textContent = '✅ Hoàn thành!';
    document.getElementById('rp-sim-rack').textContent = 'Quay về cửa xuất hàng';
    document.getElementById('rp-sim-sub').textContent = `Đã lấy được ${total} kiện hàng`;
    document.getElementById('rp-sim-pbar').style.width = '100%';
  } else {
    const nextSelIdx = current < total ? computedRouteOrder[current] : null;
    const nextProxy = nextSelIdx !== null ? selectedProxies[nextSelIdx] : null;
    const nextName = nextProxy
      ? `Kệ ${nextProxy.userData.zone}-${String(nextProxy.userData.rack).padStart(2, '0')}`
      : 'Cửa xuất';
    document.getElementById('rp-sim-status').textContent = workerPaused ? '⏸ Đã tạm dừng' : '🚶 Đang di chuyển...';
    document.getElementById('rp-sim-rack').textContent = `→ Đến: ${nextName}`;
    document.getElementById('rp-sim-sub').textContent = `Còn ${total - current} điểm dừng`;
  }
}

let lastTime = performance.now();
function updateWorker(nowMs) {
  if (!workerAnimating || workerPaused) { lastTime = nowMs; return; }
  const dt = Math.min((nowMs - lastTime) / 1000, 0.05);

  // ─ Picking pause at rack ─
  if (workerPicking) {
    workerPickTimer -= dt;
    // Pulse the stop ring for current rack
    const cur = workerPickIdx - 1;
    routeLayer.traverse(o => {
      if (o.userData.stopRing === cur) {
        o.material.emissiveIntensity = 0.8 + Math.sin(nowMs * 0.015) * 0.7;
        o.scale.setScalar(1 + Math.sin(nowMs * 0.012) * 0.05);
      }
    });
    if (workerPickTimer <= 0) {
      workerPicking = false;
      // Reset ring
      routeLayer.traverse(o => { if (o.userData.stopRing === cur) { o.material.emissiveIntensity = 1.2; o.scale.setScalar(1); } });
    }
    lastTime = nowMs; updateSimHUD(); return;
  }

  // ─ Finished all waypoints ─
  if (workerSegIdx >= routePoints3D.length - 1) {
    workerAnimating = false;
    workerGroup.visible = false; workerLight.visible = false;
    document.getElementById('btn-pause').style.display = 'none';
    updateSimHUD();
    lastTime = nowMs; return;
  }

  // ─ Move along path ─
  const from = routePoints3D[workerSegIdx];
  const to = routePoints3D[workerSegIdx + 1];
  const segLen = from.distanceTo(to);
  if (segLen < 0.001) { workerSegIdx++; lastTime = nowMs; return; }

  workerSegT += (WORKER_SPEED * dt) / segLen;

  // Face direction of travel
  const dx = to.x - from.x, dz = to.z - from.z;
  if (Math.abs(dx) + Math.abs(dz) > 0.01) workerGroup.rotation.y = Math.atan2(dx, dz);

  if (workerSegT >= 1) {
    workerSegT = 0;
    workerSegIdx++;
    if (workerSegIdx < routePoints3D.length)
      workerGroup.position.copy(routePoints3D[workerSegIdx]);

    // ─ Arrived at a rack stop? ─
    if (workerPickIdx < stopWaypointIdx.length - 1) {
      const targetIdx = stopWaypointIdx[workerPickIdx];
      if (workerSegIdx >= targetIdx) {
        workerPickIdx++;
        workerPicking = true;
        workerPickTimer = PICK_TIME;
      }
    }
  } else {
    workerGroup.position.lerpVectors(from, to, workerSegT);
  }

  // Stay above floor; walking bob
  workerGroup.position.y = 1.1 + Math.abs(Math.sin(nowMs * 0.016)) * 0.08;
  workerLight.position.copy(workerGroup.position);

  // Leg swing animation
  const swing = Math.sin(nowMs * 0.016) * 0.4;
  wLegL.rotation.x = swing;
  wLegR.rotation.x = -swing;

  lastTime = nowMs;
  updateSimHUD();
}

// ── Clear everything ──────────────────────────────────────────────────────
G.clearRoute = () => {
  selectedProxies.forEach(p => {
    const ind = selIndicators.get(p);
    if (ind) { routeLayer.remove(ind.ring); routeLayer.remove(ind.sprite); }
  });
  selIndicators.clear();
  selectedProxies = [];
  routePoints3D = []; computedRouteOrder = [];
  clearRouteViz();
  updateRouteUI();
  document.getElementById('rp-result').style.display = 'none';
  document.getElementById('btn-anim-route').disabled = true;
  document.getElementById('btn-calc').disabled = true;

  // Turn off selection mode
  if (routeSelMode) G.toggleSelMode();
};

// ── Loop  (PERF: minimap every 6th frame = ~10 fps) ──────────────────────
function loop() {
  requestAnimationFrame(loop);
  frameCount++;
  if (animOn) {
    robots.forEach(r => {
      r.t += r.sp * robotSpeed;
      if (r.t >= 1) { r.t = 0; r.d *= -1; }
      const s = r.d > 0 ? r.s : r.e, e = r.d > 0 ? r.e : r.s;
      r.mesh.position.x = s[0] + (e[0] - s[0]) * r.t;
      r.mesh.position.z = s[2] + (e[2] - s[2]) * r.t;
      const dx = e[0] - s[0], dz = e[2] - s[2];
      if (Math.abs(dx) + Math.abs(dz) > .01) r.mesh.rotation.y = Math.atan2(dx, dz);
    });

    // ── Forklift animation ─────────────────────────────────────────────────
    if (G._forklifts) {
      G._forklifts.forEach(({ group, forkGroup, state }) => {
        state.t += state.speed * robotSpeed;
        if (state.t >= 1) { state.t = 0; state.dir *= -1; }
        const s0 = state.dir > 0 ? state.pathX[0] : state.pathX[1];
        const e0 = state.dir > 0 ? state.pathX[1] : state.pathX[0];
        group.position.x = s0[0] + (e0[0] - s0[0]) * state.t;
        group.position.z = s0[1] + (e0[1] - s0[1]) * state.t;
        const adx = e0[0] - s0[0], adz = e0[1] - s0[1];
        if (Math.abs(adx) + Math.abs(adz) > 0.01)
          group.rotation.y = Math.atan2(adx, adz);
        // Gently bob the forks up/down while driving
        if (forkGroup) forkGroup.position.y = 1.2 + Math.sin(frameCount * 0.04) * 0.18;
      });
    }
    // Stationary forklifts: slowly raise/lower forks
    if (G._staticForklifts) {
      G._staticForklifts.forEach((fk, i) => {
        if (fk.forkGroup)
          fk.forkGroup.position.y = 0.5 + Math.abs(Math.sin(frameCount * 0.018 + i * 1.2)) * 1.6;
      });
    }
  }
  controls.update();  // OrbitControls damping
  updateKeyboardNav(); // RTS keyboard navigation
  if (frameCount % 8 === 0) drawMinimap(); // PERF: throttle minimap to ~7.5 fps
  // Pulse route tube emissive to make it glow/breathe
  if (routeTubeMat) routeTubeMat.emissiveIntensity = 0.9 + Math.sin(frameCount * 0.08) * 0.5;
  // Worker route animation
  const nowMs = performance.now();
  updateWorker(nowMs);
  lastTime = nowMs;
  renderer.render(scene, camera);
}

// ── Loading screen ────────────────────────────────────────────────────────
function dismissLoading() {
  const ld = document.getElementById('loading');
  if (!ld) return;
  ld.classList.add('out');
  setTimeout(() => ld.remove(), 700);
}

let prog = 0;
const bar = document.getElementById('ld-bar');
const ldInt = setInterval(() => {
  prog += 12 + Math.random() * 15;
  if (prog >= 100) { prog = 100; clearInterval(ldInt); }
  if (bar) bar.style.width = prog + '%';
  if (prog >= 100) {
    setTimeout(dismissLoading, 250);
  }
}, 120);

// Hard fallback: always dismiss after 4 s no matter what
setTimeout(dismissLoading, 4000);

// ════════════════════════════════════════════════════════════════════════════
// MAP EDITOR (BUILDER) LOGIC
// ════════════════════════════════════════════════════════════════════════════
var editMode = false;
var editTool = 'add'; // 'add' | 'del'
var ghostType = 'standard';
var ghostZone = 'A';
var ghostRot = 0;
var editHistory = [];

function saveEditState() {
  editHistory.push({
    racks: JSON.parse(JSON.stringify(db.racks)),
    inventory: JSON.parse(JSON.stringify(db.inventory))
  });
  if (editHistory.length > 50) editHistory.shift();
}

const ghostMat = new THREE.MeshBasicMaterial({color: 0x10b981, transparent: true, opacity: 0.6, wireframe: true});
const ghostMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), ghostMat);
ghostMesh.visible = false;
scene.add(ghostMesh);

function updateGhostGeo() {
  if (ghostMesh.geometry) ghostMesh.geometry.dispose();
  const rt = db.rackTypes[ghostType];
  if (!rt) return;
  const isRot = ghostRot % 180 !== 0;
  const w = isRot ? rt.RD : rt.RW;
  const d = isRot ? rt.RW : rt.RD;
  ghostMesh.geometry = new THREE.BoxGeometry(w, rt.RH, d);
}

G.toggleEditMode = () => {
  editMode = !editMode;
  document.getElementById('editor-panel').classList.toggle('hide', !editMode);
  document.getElementById('b-edit').classList.toggle('on', editMode);
  document.getElementById('hint-edit-mode').style.display = editMode ? '' : 'none';
  
  if (editMode) {
    if (routeSelMode) G.toggleSelMode(); // turn off route mode
    document.body.style.cursor = 'crosshair';
    updateGhostGeo();
    syncEditorStats();
  } else {
    ghostMesh.visible = false;
    document.body.style.cursor = '';
  }
};

// Zone button UI updater
G.setEdZone = (z) => {
  ghostZone = z;
  ['A','B','C'].forEach(k => {
    document.getElementById('ez-' + k)?.classList.toggle('on', k === z);
  });
};

// Sync stats in editor panel
function syncEditorStats() {
  if (typeof editMode === 'undefined' || !editMode) return;
  const total = db.racks.length;
  const cA = db.racks.filter(r => r.zone === 'A').length;
  const cB = db.racks.filter(r => r.zone === 'B').length;
  const cC = db.racks.filter(r => r.zone === 'C').length;
  document.getElementById('ed-st-racks').textContent = total;
  document.getElementById('ed-st-a').textContent = cA;
  document.getElementById('ed-st-b').textContent = cB;
  document.getElementById('ed-st-c').textContent = cC;
}

document.getElementById('btn-ed-add')?.addEventListener('click', () => {
  editTool = 'add';
  document.getElementById('btn-ed-add').classList.add('on');
  document.getElementById('btn-ed-del').classList.remove('on');
  document.getElementById('ed-add-cfg').style.display = '';
  document.getElementById('ed-del-hint').style.display = 'none';
  document.body.style.cursor = 'crosshair';
});
document.getElementById('btn-ed-del')?.addEventListener('click', () => {
  editTool = 'del';
  document.getElementById('btn-ed-add').classList.remove('on');
  document.getElementById('btn-ed-del').classList.add('on');
  document.getElementById('ed-add-cfg').style.display = 'none';
  document.getElementById('ed-del-hint').style.display = '';
  ghostMesh.visible = false;
  document.body.style.cursor = 'not-allowed';
});
document.getElementById('ed-type')?.addEventListener('change', e => { ghostType = e.target.value; updateGhostGeo(); });
document.getElementById('ed-zone')?.addEventListener('change', e => { ghostZone = e.target.value; });

window.addEventListener('keydown', e => {
  if (editMode && editTool === 'add' && (e.key === 'r' || e.key === 'R')) {
    ghostRot = (ghostRot + 90) % 360;
    updateGhostGeo();
    const el = document.getElementById('ed-rot-label');
    if (el) el.textContent = `Góc xoay: ${ghostRot}°`;
  }
});

// ════════════════════════════════════════════════════════════════════════════
// KEYBOARD NAVIGATION  (RTS / 3D-map style)
// ════════════════════════════════════════════════════════════════════════════
// Inspired by: CesiumJS, Three.js Editor, Blender walk-mode, Sketchfab viewer
//
// Controls:
//   W / ↑         – pan forward  (camera-relative, XZ plane)
//   S / ↓         – pan backward
//   A / ←         – pan left
//   D / →         – pan right
//   Q             – orbit camera LEFT around target
//   E             – orbit camera RIGHT around target
//   Z / PageUp    – zoom in  (move camera toward target)
//   X / PageDown  – zoom out
//   Shift (held)  – 3× speed boost
//   Space         – snap back to Isometric preset view
// ════════════════════════════════════════════════════════════════════════════

const _keys = new Set();

window.addEventListener('keydown', e => {
  // Ignore when user is typing in a text input / textarea
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  _keys.add(e.code);

  // Space → Iso view snap
  if (e.code === 'Space' && !editMode) {
    e.preventDefault();
    G.camView('iso');
  }
});

window.addEventListener('keyup', e => {
  _keys.delete(e.code);
});

// Reusable vectors (allocated once, avoids GC pressure)
const _kFwd   = new THREE.Vector3();
const _kRight  = new THREE.Vector3();
const _kDelta  = new THREE.Vector3();
const _kOffset = new THREE.Vector3();
const _kUp     = new THREE.Vector3(0, 1, 0);

function updateKeyboardNav() {
  if (_keys.size === 0) return;

  const fast  = _keys.has('ShiftLeft') || _keys.has('ShiftRight');
  const pan   = fast ? 0.55 : 0.18;   // metres per frame at 60 fps
  const orbit = fast ? 0.045 : 0.018; // radians per frame
  const zoomF = fast ? 0.93  : 0.97;  // zoom factor toward / away from target

  // ── Build camera-relative axes projected onto XZ ──
  _kFwd.subVectors(controls.target, camera.position);
  _kFwd.y = 0;
  if (_kFwd.lengthSq() < 0.0001) return; // camera directly above target – skip
  _kFwd.normalize();
  _kRight.crossVectors(_kFwd, _kUp).normalize();

  _kDelta.set(0, 0, 0);

  // Pan (WASD + Arrow keys)
  if (_keys.has('KeyW') || _keys.has('ArrowUp'))    _kDelta.addScaledVector(_kFwd,   pan);
  if (_keys.has('KeyS') || _keys.has('ArrowDown'))  _kDelta.addScaledVector(_kFwd,  -pan);
  if (_keys.has('KeyA') || _keys.has('ArrowLeft'))  _kDelta.addScaledVector(_kRight, -pan);
  if (_keys.has('KeyD') || _keys.has('ArrowRight')) _kDelta.addScaledVector(_kRight,  pan);

  // Clamp pan so camera stays inside warehouse bounds + some margin
  if (_kDelta.lengthSq() > 0) {
    camera.position.add(_kDelta);
    controls.target.add(_kDelta);
    // Keep target inside floor area (soft clamp)
    controls.target.x = Math.max(-FW / 2 + 2, Math.min(FW / 2 - 2, controls.target.x));
    controls.target.z = Math.max(-FD / 2 + 2, Math.min(FD / 2 - 2, controls.target.z));
  }

  // ── Orbit (Q / E) ──
  const orbitAngle =
    (_keys.has('KeyQ') ? orbit : 0) - (_keys.has('KeyE') ? orbit : 0);
  if (orbitAngle !== 0) {
    _kOffset.subVectors(camera.position, controls.target);
    _kOffset.applyAxisAngle(_kUp, orbitAngle);
    camera.position.copy(controls.target).add(_kOffset);
  }

  // ── Zoom (Z / X, PageUp / PageDown) ──
  const zoomIn  = _keys.has('KeyZ') || _keys.has('PageUp')   || _keys.has('Equal') || _keys.has('NumpadAdd');
  const zoomOut = _keys.has('KeyX') || _keys.has('PageDown') || _keys.has('Minus')  || _keys.has('NumpadSubtract');
  if (zoomIn || zoomOut) {
    const factor = zoomIn ? zoomF : (1 / zoomF);
    _kOffset.subVectors(camera.position, controls.target);
    const newDist = Math.max(controls.minDistance, Math.min(controls.maxDistance, _kOffset.length() * factor));
    _kOffset.setLength(newDist);
    camera.position.copy(controls.target).add(_kOffset);
  }
}

const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

window.addEventListener('mousemove', e => {
  if (!editMode) return;
  ray.setFromCamera(mouse, camera);
  
  if (editTool === 'add') {
    const pt = new THREE.Vector3();
    ray.ray.intersectPlane(floorPlane, pt);
    if (pt) {
      pt.x = Math.round(pt.x / 0.5) * 0.5; // Snap 0.5m grid
      pt.z = Math.round(pt.z / 0.5) * 0.5;
      
      // Prevent outside FW/FD limits
      if (Math.abs(pt.x) > FW/2 - 1 || Math.abs(pt.z) > FD/2 - 1) { ghostMesh.visible = false; return; }
      
      const rt = db.rackTypes[ghostType];
      ghostMesh.position.set(pt.x, rt ? rt.RH/2 : 3.5, pt.z);
      ghostMesh.visible = true;
      
      // Color ghost red if overlapping
      const overlap = db.racks.some(r => Math.hypot(r.position.x - pt.x, r.position.z - pt.z) < 1.0);
      ghostMesh.material.color.setHex(overlap ? 0xef4444 : 0x10b981);
    }
  }
});

window.addEventListener('click', e => {
  if (!editMode) return;
  if (e.target.closest('#sb') || e.target.closest('#topbar') || e.target.closest('#editor-panel') || e.target.closest('#route-panel')) return;
  
  if (editTool === 'add' && ghostMesh.visible) {
    if (ghostMesh.material.color.getHex() === 0xef4444) return; // Disallow overlap
    saveEditState();
    const maxIdStr = Math.max(...db.racks.map(r => parseInt(String(r.id).replace(/\D/g, '')) || 0));
    const newId = ghostZone + '-' + String(maxIdStr + 1).padStart(2, '0');
    db.racks.push({
      id: newId,
      type: ghostType,
      zone: ghostZone,
      position: { x: ghostMesh.position.x, y: 0, z: ghostMesh.position.z },
      rotationY: ghostRot
    });
    G.buildRacksAndPallets();
    showEditorNotif(`✅ Đã thêm kệ #${newId} (Khu ${ghostZone})`);
  } 
  else if (editTool === 'del') {
    ray.setFromCamera(mouse, camera);
    const hits = ray.intersectObjects(proxies, false);
    if (hits.length > 0) {
      const hitRackId = hits[0].object.userData.rack;
      if (hitRackId !== undefined) {
        saveEditState();
        db.racks = db.racks.filter(r => r.id !== hitRackId);
        db.inventory = db.inventory.filter(i => i.rackId !== hitRackId);
        G.buildRacksAndPallets();
        showEditorNotif(`🗑 Đã xóa kệ #${hitRackId}`);
      }
    }
  }
}, {capture: true}); // capture to run before tooltip/route logic

// ── Editor notifications ──────────────────────────────────────────────────
function showEditorNotif(msg) {
  const el = document.getElementById('ed-notif');
  if (!el) return;
  el.textContent = msg;
  el.style.opacity = '1';
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.style.opacity = '0'; }, 2200);
}

// ── Export database (racks + inventory) ──────────────────────────────────
document.getElementById('btn-ed-export')?.addEventListener('click', () => {
  const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(db, null, 2));
  const el = document.createElement('a');
  el.setAttribute('href', dataStr);
  el.setAttribute('download', 'database.json');
  document.body.appendChild(el);
  el.click();
  el.remove();
  showEditorNotif('💾 Đã xuất database.json');
});

// ── Export mapData (warehouse layout) ────────────────────────────────────
document.getElementById('btn-ed-export-map')?.addEventListener('click', () => {
  // Build layout from current map state
  const layoutData = {
    seed: mapData?.seed ?? 12345,
    warehouse: { FW, FD, wallH },
    rack: rackCfg,
    categories: goods,
    robotPaths: mapData?.robotPaths ?? []
  };
  const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(layoutData, null, 2));
  const el = document.createElement('a');
  el.setAttribute('href', dataStr);
  el.setAttribute('download', 'mapData.json');
  document.body.appendChild(el);
  el.click();
  el.remove();
  showEditorNotif('🗺 Đã xuất mapData.json');
});

// ── Undo last action ──────────────────────────────────────────────────────
document.getElementById('btn-ed-undo')?.addEventListener('click', () => {
  if (editHistory.length === 0) {
    showEditorNotif('⚠ Không còn thao tác nào để hoàn tác');
    return;
  }
  const prevState = editHistory.pop();
  db.racks = prevState.racks;
  db.inventory = prevState.inventory;
  G.buildRacksAndPallets();
  showEditorNotif('↩ Đã hoàn tác thao tác cuối');
});

// ── Clear all racks ───────────────────────────────────────────────────────
document.getElementById('btn-ed-clear')?.addEventListener('click', () => {
  if (!confirm('Xóa toàn bộ kệ hàng? Hành động này không thể hoàn tác!')) return;
  saveEditState();
  db.racks = [];
  db.inventory = [];
  G.buildRacksAndPallets();
  showEditorNotif('🧹 Đã xóa toàn bộ kệ hàng');
});

// Start the loop at the very end to prevent Temporal Dead Zone errors
loop();
