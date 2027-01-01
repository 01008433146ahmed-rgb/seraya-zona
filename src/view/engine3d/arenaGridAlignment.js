// Bakhmut uses metres in world space. The alley and the shoulder share the
// same asphalt triangles. Only whole parcels can raise the walking surface.
import { canTraverseCellEdge, getMoveCost } from '../../core/map.js';
import { buildBuildingCutawayPlanMesh } from './terrain3dMeshes.js';

export const ROAD_Y = .015;
export const APRON_Y = .056;
const CELL = 2;
const DOOR_HALF = .54;
const SIDES = {N:[0,-1], S:[0,1], W:[-1,0], E:[1,0]};

// [west, north, east, south, top]. Leave the southern crossing open.
// The two northern wings, including the SV-95 feet, are behind row zero.
const PAVING = [
  [-.14,26,28,28.04,.134], [30,26,38.88,28.02,.134],
  [.16,-.26,16,0,.132], [20,-.26,36.34,0,.132],
  ...[6,14,22,30].map(x => [x,8,x+6,10,.044])
];

export function arenaOutdoorY(x,z) {
  for (let i=0; i<PAVING.length; i++) {
    const p=PAVING[i];
    if (x>=p[0] && z>=p[1] && x<p[2] && z<p[3]) return p[4];
  }
  return ROAD_Y;
}

// A single watertight top with a 14 cm border, chamfer and vertical skirt.
// The outer ring goes clockwise as seen from above (+Z points south).
function deck(mb, left, north, right, south, y, radius) {
  const paving=[.217,.223,.228], edge=[.325,.332,.34], skirt=[.15,.154,.159];
  const center=[(left+right)/2,y,(north+south)/2];
  const ring=[];
  for (const [sx,sz] of [[1,-1],[1,1],[-1,1],[-1,-1]]) {
    const x=sx>0?right:left, z=sz>0?south:north;
    const angle=sx>0 ? (sz>0?0:-Math.PI/2) : (sz>0?Math.PI/2:Math.PI);
    for (let i=0;i<=4;i++) {
      const a=angle+i*Math.PI/8;
      const pt=(r,h)=>[x-sx*radius+r*Math.cos(a),h,z-sz*radius+r*Math.sin(a)];
      ring.push([pt(radius,-.006),pt(radius,y-.012),pt(radius-.012,y),
        [x-sx*.14,y,z-sz*Math.min(.14,(south-north)*.4)]]);
    }
  }
  for (let i=0;i<ring.length;i++) {
    const a=ring[i], b=ring[(i+1)%ring.length];
    mb.addQuad(a[0],a[1],b[1],b[0],skirt,.08,-14);
    mb.addQuad(a[1],a[2],b[2],b[1],edge,.09,-14);
    if (i%5===4) {
      mb.addQuad(a[2],a[3],b[3],b[2],edge,.09,-14);
      mb.addTri(center,b[3],a[3],paving,.09,-14);
    } else {
      mb.addTri(a[2],a[3],b[2],edge,.09,-14);
    }
  }
}

export function emitArenaDecks(mb, parcels) {
  for (const p of PAVING) deck(mb,...p,.055);
  for (const p of parcels.values()) deck(mb,p.x0,p.z0,p.x1,p.z1,APRON_Y,.11);
}

// Include the two non-anchor bays in each batched eastern ruin. Use the
// building footprint, never the AABB of a balcony or a heap of debris.
export function arenaParcels(buildings, mask, width) {
  const parcels=new Map();
  for (const b of buildings) {
    const plan=b.battlePlan;
    if (!plan) continue;
    const key=plan.cluster.buildingId;
    let p=parcels.get(key);
    if (!p) {
      p={x0:Infinity,z0:Infinity,x1:-Infinity,z1:-Infinity};
      parcels.set(key,p);
    }
    for (const {gx,gy} of plan.planRooms) {
      mask[gy*width+gx]=1;
      p.x0=Math.min(p.x0,gx*CELL);
      p.z0=Math.min(p.z0,gy*CELL);
      p.x1=Math.max(p.x1,(gx+1)*CELL);
      p.z1=Math.max(p.z1,(gy+1)*CELL);
    }
  }
  return parcels;
}

export function fitGroundStorey(data,b,parcels) {
  const p=parcels?.get(b.battlePlan?.cluster.buildingId);
  if (!p || !data) return;
  const l=p.x0-b.wx+.014, r=p.x1-b.wx-.014;
  const n=p.z0-b.wz+.014, s=p.z1-b.wz-.014;
  for (let i=0;i<data.length;i+=11) {
    if (data[i+1]>2.2) continue;
    data[i]=Math.max(l,Math.min(r,data[i]));
    data[i+2]=Math.max(n,Math.min(s,data[i+2]));
  }
}

// Low planting against the blind north elevations, fully behind the kerb.
// Keep it in the prop batch so leaves cannot become a walkable surface.
export function emitApronShrubs(mb,parcels) {
  for (const p of parcels.values()) {
    if (p.x1-p.x0<5 || p.z0!==10) continue;
    for (const x of [p.x0+1.35,p.x1-1.22]) {
      for (const k of [-1,0,1]) {
        const h=k===0 ? .105 : .075;
        mb.addSmoothEllipsoid(x+k*.125,APRON_Y+h*.85,p.z0+.175+k*.019,
          .128,h,.108,k===0?[.112,.134,.066]:[.088,.106,.055],{rings:4,segs:6,spec:.02});
      }
    }
  }
}

// Move only the cast iron boxes emitted by emitRoadDetails3D. Other -17
// geometry in that batch includes crater debris and manhole covers.
export function alignGutterGrates(data,start) {
  const runs=[[20.91,20.18,[2.83,11.68,22.38,31.28]],[25.8,25.82,[5.4,26.8]],
    [.74,.18,[4.45,31.55]],[7.44,7.82,[8.2,27]]];
  for (let i=start;i<data.length;i+=33) {
    if (data[i+10]!==-17) continue;
    for (const [oldZ,newZ,xs] of runs) {
      if (Math.abs(data[i+2]-oldZ)>.146 || !xs.some(x=>Math.abs(data[i]-x)<.271)) continue;
      if (![.015,.021,.027].some(y=>Math.abs(data[i+1]-y)<1e-5)) continue;
      for (let j=i;j<i+33;j+=11) {
        data[j+2]+=newZ-oldZ;
        data[j+1]=ROAD_Y+(data[j+1]-.015)*.35;
      }
      break;
    }
  }
}

// Reuse the plan builder's capped wall runs and continuous floor over the
// sill. Only the cut plan sees centred doors. The full shell keeps its own
// door positions, partitions and window occluders.
export function arenaCutaway(state,plan) {
  const infantry={typeId:'inf',maxAp:4};
  const empty=new Int32Array(state.width*state.height);
  const planRooms=plan.planRooms.map(room=>{
    const {gx,gy}=room;
    const walls=room.walls.map(w=>{
      if (!w.exterior) return w;
      const [dx,dz]=SIDES[w.side];
      const x=gx+dx, y=gy+dz;
      const open=canTraverseCellEdge(state,gx,gy,x,y)
        && Number.isFinite(getMoveCost(state,infantry,x,y,empty))
        && Number.isFinite(getMoveCost(state,infantry,gx,gy,empty));
      const gaps=open ? [{wx:(gx+.5)*CELL,wz:(gy+.5)*CELL,width:2*DOOR_HALF}] : [];
      return {...w,gaps};
    });
    return {...room,walls};
  });
  const mesh=buildBuildingCutawayPlanMesh(0,true,{...plan,planRooms});
  // The builder extends the room floor continuously across the opening.
  // Distinguish the exposed concrete riser below that floor from the dark
  // jambs, otherwise the whole plinth reads as an unbroken brown wall.
  for (let i=0;i<mesh.length;i+=33) {
    const top=Math.max(mesh[i+1],mesh[i+12],mesh[i+23]);
    if (Math.abs(top-.318)>.0001 || Math.abs(mesh[i+4])>.1) continue;
    for (let j=i;j<i+33;j+=11) {
      const k=mesh[j+1]>0 ? .38 : .13;
      mesh[j+6]=k;
      mesh[j+7]=k*.99;
      mesh[j+8]=k*.95;
      mesh[j+10]=-14;
    }
  }
  return mesh;
}

export function doorCrossings(path,roomAt) {
  const crossings=[];
  for (let i=1;i<path.length;i++) {
    const a=path[i-1], b=path[i];
    const first=roomAt(a.x,a.y), second=roomAt(b.x,b.y);
    if (!!first===!!second || Math.abs(a.x-b.x)+Math.abs(a.y-b.y)!==1) continue;
    const acrossX=a.x!==b.x;
    crossings.push({
      segment:i-1, bay:first||second,
      normal:acrossX?'wx':'wz', tangent:acrossX?'wz':'wx',
      edge:acrossX?a.x+b.x+1:a.y+b.y+1,
      center:(acrossX?a.y:a.x)*CELL+1
    });
  }
  return crossings;
}

// Ease the squad into two narrow files. With the roof up the route still
// follows the original, off-centre porch of the detailed facade.
export function alignDoorwayPose(sp,crossings,slot=-1) {
  for (const {bay,normal,tangent,edge,center} of crossings) {
    if (!bay.wantCut) continue;
    const d=Math.abs(sp[normal]-edge);
    if (d>=.85) continue;
    const offset=sp[tangent]-center;
    if (Math.abs(offset)>1.45) continue;
    const t=Math.min(1,(.85-d)/.60);
    const inside=slot<0 ? 0 : (slot%2 ? 1 : -1)*(DOOR_HALF-.34);
    sp[tangent]+=(inside-offset)*t*t*(3-2*t);
  }
}
