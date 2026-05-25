import * as THREE from '../lib/three.module.min.js';

export function makeNumSprite(n, color='#2563eb') {
  const cv = document.createElement('canvas'); cv.width=64; cv.height=64;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(32,32,28,0,Math.PI*2); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.font = 'bold 28px Inter,sans-serif';
  ctx.textAlign='center'; ctx.textBaseline='middle';
  ctx.fillText(String(n), 32, 33);
  const tex = new THREE.CanvasTexture(cv);
  const mat = new THREE.SpriteMaterial({ map:tex, depthTest:false });
  const sp  = new THREE.Sprite(mat); sp.scale.set(1.4,1.4,1);
  return sp;
}

export function dist3D(a, b) { return a.distanceTo(b); }

export function dist2DPos(a, b) {
  const dx = a.x - b.x, dz = a.z - b.z; return Math.sqrt(dx*dx + dz*dz);
}
