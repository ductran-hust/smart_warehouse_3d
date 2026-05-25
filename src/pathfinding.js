export function nearestFree(x, z, occupancy, GW, GH, wToG) {
  const g = wToG(x, z);
  if (!occupancy[g.r*GW+g.c]) return g;
  for (let rad=1; rad<20; rad++) {
    for (let dr=-rad; dr<=rad; dr++) {
      for (let dc=-rad; dc<=rad; dc++) {
        if (Math.abs(dr)!==rad && Math.abs(dc)!==rad) continue;
        const nr=g.r+dr, nc=g.c+dc;
        if (nr>=0&&nr<GH&&nc>=0&&nc<GW&&!occupancy[nr*GW+nc]) return {c:nc,r:nr};
      }
    }
  }
  return g;
}

export function astar(sg, eg, occupancy, GW, GH, gToW) {
  if (sg.c===eg.c && sg.r===eg.r) return [gToW(sg.c, sg.r)];
  const heur = (c,r) => Math.sqrt((c-eg.c)**2+(r-eg.r)**2);
  const IDX = (c,r) => r*GW+c;

  const N = GW*GH;
  const gScore   = new Float32Array(N).fill(1e9);
  const inOpen   = new Uint8Array(N);
  const closed   = new Uint8Array(N);
  const cameFrom = new Int32Array(N).fill(-1);

  const startK = IDX(sg.c, sg.r);
  gScore[startK] = 0;

  const heap = [[heur(sg.c,sg.r), startK]];
  inOpen[startK] = 1;

  const DIRS = [[-1,0,1],[1,0,1],[0,-1,1],[0,1,1],[-1,-1,1.414],[1,-1,1.414],[-1,1,1.414],[1,1,1.414]];

  function heapPush(f, k) {
    heap.push([f,k]); let i=heap.length-1;
    while(i>0){const p=Math.floor((i-1)/2);if(heap[p][0]<=heap[i][0])break;[heap[p],heap[i]]=[heap[i],heap[p]];i=p;}
  }
  function heapPop() {
    const top=heap[0]; heap[0]=heap[heap.length-1]; heap.pop();
    let i=0;
    while(true){const l=2*i+1,r=2*i+2;let s=i;
      if(l<heap.length&&heap[l][0]<heap[s][0])s=l;
      if(r<heap.length&&heap[r][0]<heap[s][0])s=r;
      if(s===i)break;[heap[i],heap[s]]=[heap[s],heap[i]];i=s;}
    return top;
  }

  while(heap.length) {
    const [, cur] = heapPop();
    if(closed[cur]) continue;
    closed[cur]=1;
    const cr=Math.floor(cur/GW), cc=cur%GW;
    if(cc===eg.c&&cr===eg.r){
      const path=[];
      let k=cur;
      while(k!==-1){const rk=Math.floor(k/GW),ck=k%GW;path.unshift(gToW(ck,rk));k=cameFrom[k];}
      return path;
    }
    for(const [dr,dc,cost] of DIRS){
      const nc=cc+dc, nr=cr+dr;
      if(nc<0||nc>=GW||nr<0||nr>=GH) continue;
      if(occupancy[nr*GW+nc]||closed[nr*GW+nc]) continue;
      const nk=IDX(nc,nr);
      const ng=gScore[cur]+cost;
      if(ng<gScore[nk]){
        gScore[nk]=ng;
        cameFrom[nk]=cur;
        heapPush(ng+heur(nc,nr), nk);
      }
    }
  }
  return [gToW(sg.c,sg.r), gToW(eg.c,eg.r)];
}

export function rdp(pts, eps) {
  if (pts.length <= 2) return pts;
  let maxD=0, maxI=0;
  const p0=pts[0], pn=pts[pts.length-1];
  const dx=pn.x-p0.x, dz=pn.z-p0.z, len=Math.sqrt(dx*dx+dz*dz);
  for(let i=1;i<pts.length-1;i++){
    const d = len>1e-9
      ? Math.abs((pts[i].x-p0.x)*dz-(pts[i].z-p0.z)*dx)/len
      : Math.hypot(pts[i].x-p0.x, pts[i].z-p0.z);
    if(d>maxD){maxD=d;maxI=i;}
  }
  if(maxD>eps)
    return [...rdp(pts.slice(0,maxI+1),eps),...rdp(pts.slice(maxI),eps).slice(1)];
  return [p0,pn];
}

export function tspNN(pts) {
  const n = pts.length;
  const visited = new Array(n).fill(false);
  const route = [0]; visited[0] = true;
  for (let s = 1; s < n; s++) {
    const last = route[route.length - 1];
    let bestD = Infinity, bestJ = -1;
    for (let j = 1; j < n; j++) {
      if (!visited[j]) {
        const d = pts[last].distanceTo(pts[j]);
        if (d < bestD) { bestD = d; bestJ = j; }
      }
    }
    visited[bestJ] = true; route.push(bestJ);
  }
  route.push(0);
  return route;
}

export function twoOpt(route, pts) {
  let improved = true;
  while (improved) {
    improved = false;
    for (let i = 1; i < route.length - 2; i++) {
      for (let j = i + 1; j < route.length - 1; j++) {
        const d1 = pts[route[i-1]].distanceTo(pts[route[i]])   + pts[route[j]].distanceTo(pts[route[j+1]]);
        const d2 = pts[route[i-1]].distanceTo(pts[route[j]])   + pts[route[i]].distanceTo(pts[route[j+1]]);
        if (d2 < d1 - 0.01) {
          const seg = route.slice(i, j+1).reverse();
          seg.forEach((v, k) => route[i+k] = v);
          improved = true;
        }
      }
    }
  }
  return route;
}
