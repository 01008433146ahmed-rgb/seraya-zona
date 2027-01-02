// Bakhmut uses metres in world space. The alley and the shoulder share the
// same asphalt triangles. Only whole parcels can raise the walking surface.
import { canTraverseCellEdge, getMoveCost } from '../../core/map.js?v=ee37263543a9';
import { BAKHMUT_ROADS, buildBuildingCutawayPlanMesh } from './terrain3dMeshes.js?v=ee37263543a9';

export const ROAD_Y = .015;
export const APRON_Y = .056;
const CELL = 2;
const DOOR_HALF = .54;
const SIDES = {N:[0,-1], S:[0,1], W:[-1,0], E:[1,0]};
const NORTH_EXIT_LIMIT_Z = -120;

export const STEP8B_DASH_STYLE = Object.freeze({
  widthM: 0.14,
  lengthM: 1.22,
  pitchM: 2.44
});

// Two existing open-asphalt gaps in the southern concrete sidewalk (wz in [26.00..28.02]):
// 1) SW gap: between outer SW sidewalk vertical curb (wx = -2.18) and PAVING[0] left curb (wx = -0.14);
// 2) SE gap: between PAVING[0] right curb (wx = 28.00) and PAVING[1] left curb (wx = 30.00).
export const STEP8B_SOUTH_SIDEWALK_CROSSWALKS = Object.freeze([
  Object.freeze({
    id: 'sw',
    leftCurbX: -2.18,
    rightCurbX: -0.14,
    x0: -1.96,
    x1: -0.36,
    z0: 26.22,
    z1: 27.78,
    bars: 5,
    barWidthM: 0.208
  }),
  Object.freeze({
    id: 'se',
    leftCurbX: 28.00,
    rightCurbX: 30.00,
    x0: 28.22,
    x1: 29.78,
    z0: 26.22,
    z1: 27.78,
    bars: 5,
    barWidthM: 0.204
  })
]);

// [oldX, oldZ, newX, newZ, curbZ] — every grate sits 0.060 m (in [0.04..0.20] m) from its
// 2.00 m grid curb face (center distance 0.205 m <= 0.28 m), >= 1.60 m (>= 1.25 m) from all
// doorway centers, and 0 overlap with any crosswalk.
export const STEP8_STORM_GRATE_SPECS = Object.freeze([
  [2.83, 20.91,  9.00, 20.205, 20.00],
  [11.68, 20.91, 15.10, 20.205, 20.00],
  [22.38, 20.91, 27.15, 20.205, 20.00],
  [31.28, 20.91, 30.95, 20.205, 20.00],
  [5.40, 25.80, 14.60, 25.795, 26.00],
  [26.80, 25.80, 31.40, 25.795, 26.00],
  [4.45,  0.74,  5.20,  0.205,  0.00],
  [31.55,  0.74, 30.60,  0.205,  0.00],
  [8.20,  7.44, 15.20,  7.795,  8.00],
  [27.00,  7.44, 27.00,  7.795,  8.00]
]);

export function evalNorthExitRoadY(z) {
  if (z >= -3.20) return ROAD_Y;
  if (z <= -8.80) return 0.125;
  const t = (-3.20 - z) / 5.60;
  return ROAD_Y + (0.125 - ROAD_Y) * (t * t * (3 - 2 * t));
}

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
  for (const p of PAVING) {
    const eastP = (p[2] === 36 && p[1] === 8 && p[3] === 10) ? 36.40 : p[2];
    deck(mb, p[0], p[1], eastP, p[3], p[4], .055);
  }
  for (const p of parcels.values()) {
    const eastExt = (p.x1 === 36 && p.z1 === 20)
      ? 37.84
      : ((p.x1 === 36 && p.z1 === 14) ? 36.40 : p.x1);
    deck(mb, p.x0, p.z0, eastExt, p.z1, APRON_Y, .11);
  }
}

// Seamless dark wet-asphalt northern exit carriageway (wx in [16.00..20.00], welded 1:1
// to cleanStreets at wz = -0.26, Y = ROAD_Y) + flush east alley floor under 36.34 PO-2 wall.
export function emitStep8SeamlessRoadExitsAndSeams(mb) {
  const roadCol = [0.5, 0.5, 0.5];
  const roadSlab = (x0, x1, z0, z1, y0, y1) => {
    mb.addQuad([x0, y0, z0], [x0, y1, z1], [x1, y1, z1], [x1, y0, z0], roadCol, 0.22, 0.08);
  };
  // 1) Northern road exit [16.00 .. 20.00]: flush at ROAD_Y through gate (-0.26 .. -3.20),
  //    smooth 8-segment transition (-3.20 .. -8.80 -> 0.125), then continuous to NORTH_EXIT_LIMIT_Z.
  roadSlab(16.00, 20.00, -3.20, -0.26, ROAD_Y, ROAD_Y);
  const N_RAMP = 8;
  for (let s = 0; s < N_RAMP; s++) {
    const zA = -3.20 - (5.60 * (s + 1)) / N_RAMP;
    const zB = -3.20 - (5.60 * s) / N_RAMP;
    roadSlab(16.00, 20.00, zA, zB, evalNorthExitRoadY(zA), evalNorthExitRoadY(zB));
  }
  roadSlab(16.00, 20.00, NORTH_EXIT_LIMIT_Z, -8.80, 0.125, 0.125);

  // 2) Flush ROAD_Y = 0.015 asphalt floor across [36.26..36.44] x [13.92..16.08] under the 36.34 alley PO-2 wall
  //    (SHT-3's wz = 20.00 plinth & NE block plinth extend monolithically in emitArenaDecks).
  roadSlab(36.26, 36.44, 13.92, 16.08, ROAD_Y, ROAD_Y);
}

// Bake Step 8b final GOST markings directly into the 4096x4096 road megatexture:
// - ZERO crosswalks on main South Avenue (wz in [20..26]), North Street (wz in [0..8]), or vertical alleys;
// - ZERO directional arrows, ZERO solid stop/center lines, ZERO diagonal hatching or bay outlines;
// - Continuous rhythmic dashed markings (width 0.14 m, dash 1.22..1.24 m, pitch 2.42..2.48 m):
//     * Two parallel lane-divider lines on South Avenue along wz = 22.00 & wz = 24.00 (wx = 3.45..32.55);
//     * Continuous axial dashed centerlines through all 4 vertical passages (wx = 1.0, 13.0, 21.0, 29.0, wz = 8.55..19.45);
//     * Continuous axial dashed centerline on North Street (wz = 4.00) tied into the wx = 18.00 northern exit gate;
// - Strictly TWO small 5-bar GOST crosswalks inside the SW [-2.18..-0.14] and SE [28.00..30.00] southern sidewalk asphalt gaps.
export function paintStep8BakhmutMarkings(ctx, noise, craters = [], evalCraterRadius = null) {
  const { seX, seGrade, nwFrameAtZ, nwEndZ } = BAKHMUT_ROADS;
  const dashW = STEP8B_DASH_STYLE.widthM;
  let southMarkingCount = 0;
  let northMarkingCount = 0;
  let southLaneDashCount = 0;
  const verticalAlleyDashCounts = { 1: 0, 13: 0, 21: 0, 29: 0 };

  const paintThermoplasticBar = (x, z, w, h, seedIdx) => {
    ctx.fillStyle = ['#96928A', '#8E8A83', '#9A968E', '#918D86'][seedIdx & 3];
    ctx.fillRect(x, z, w, h);
    const chipW = Math.min(0.048, w * 0.28);
    const chipH = Math.min(0.042, h * 0.28);
    if (w > chipW * 1.5 && h > chipH * 1.5) {
      ctx.fillStyle = 'rgba(56,55,53,.42)';
      for (let j = 0; j < 6; j++) {
        ctx.fillRect(
          x + (w - chipW) * noise(seedIdx, j, 377),
          z + (h - chipH) * noise(seedIdx, j, 33),
          chipW,
          chipH
        );
      }
    }
  };

  const isInsideCrater = (px, pz) => {
    if (!Array.isArray(craters) || !craters.length) return false;
    for (let ci = 0; ci < craters.length; ci++) {
      const cr = craters[ci];
      const dx = px - cr.cx;
      const dz = pz - cr.cz;
      if (Math.abs(dx) > cr.rad * 1.65 || Math.abs(dz) > cr.rad * 1.65) continue;
      const rLim = 1.14 * (typeof evalCraterRadius === 'function' ? evalCraterRadius(cr, Math.atan2(dz, dx)) : cr.rad);
      if (dx * dx + dz * dz < rLim * rLim) return true;
    }
    return false;
  };

  const trim1DSegment = (s0, s1, fixedCoord, isHoriz, gapCenters = [], gapHalf = 0.50, minSegLen = 0.44) => {
    const step = 0.04;
    const out = [];
    let curStart = null;
    for (let s = s0; s <= s1 + 1e-6; s += step) {
      const sv = Math.min(s1, s);
      const px = isHoriz ? sv : fixedCoord;
      const pz = isHoriz ? fixedCoord : sv;
      let blocked = isInsideCrater(px, pz);
      if (!blocked && gapCenters.length) {
        for (let gi = 0; gi < gapCenters.length; gi++) {
          if (Math.abs(sv - gapCenters[gi]) < gapHalf) {
            blocked = true;
            break;
          }
        }
      }
      if (!blocked) {
        if (curStart === null) curStart = sv;
      } else if (curStart !== null) {
        if (sv - curStart >= minSegLen) out.push([curStart, sv]);
        curStart = null;
      }
      if (sv >= s1 - 1e-6) break;
    }
    if (curStart !== null && s1 - curStart >= minSegLen) {
      out.push([curStart, s1]);
    }
    return out;
  };

  // 1) South Avenue (wz in [20.00..26.00]): TWO parallel horizontal dashed lane dividers at wz = 22.00 & wz = 24.00
  //    Continuous from wx = 3.70 (just past west hedgehogs < 3.35) to wx = 32.22 (just before east hedgehogs > 32.65).
  {
    const southDashLen = 1.24;
    const southPitch = 2.48;
    const alleyJunctionsOn22 = [13.00, 21.00, 29.00];
    for (const [li, laneZ] of [22.00, 24.00].entries()) {
      const tGaps = laneZ === 22.00 ? alleyJunctionsOn22 : [];
      for (let i = 0, x0 = 3.70; x0 + southDashLen <= 32.55; x0 += southPitch, i++) {
        const segs = trim1DSegment(x0, x0 + southDashLen, laneZ, true, tGaps, 0.50, 0.46);
        for (let si = 0; si < segs.length; si++) {
          const [a, b] = segs[si];
          paintThermoplasticBar(a, laneZ - dashW * 0.5, b - a, dashW, 100 + li * 31 + i * 3 + si);
          southMarkingCount++;
          southLaneDashCount++;
        }
      }
    }
    // Exterior West & East South Avenue 2-lane-divider continuations (>= 1.75 m clear of junctions & walls)
    for (const [li, laneZ] of [22.15, 24.15].entries()) {
      for (let i = 0, x1 = -16.40; x1 - 1.22 >= -46.80; x1 -= 2.44, i++) {
        paintThermoplasticBar(x1 - 1.22, laneZ - dashW * 0.5, 1.22, dashW, 200 + li * 29 + i);
      }
      for (let i = 0, x0 = 48.20; x0 + 1.22 <= 71.50; x0 += 2.44, i++) {
        paintThermoplasticBar(x0, laneZ - dashW * 0.5, 1.22, dashW, 260 + li * 29 + i);
      }
    }
  }

  // 2) All 4 Vertical Passages (wx = 1.00, 13.00, 21.00, 29.00): continuous axial dashed line wz = 8.55 .. 19.45
  //    Runs cleanly through both northern [8.4..10.2] and southern [17.8..19.6] mouths without bare patches.
  {
    const alleyAxesX = [1.00, 13.00, 21.00, 29.00];
    const vDashLen = 1.22;
    const vPitch = 2.42; // 4 * 2.42 + 1.22 = 10.90 m -> exact [8.55 .. 19.45]!
    for (let ai = 0; ai < alleyAxesX.length; ai++) {
      const ax = alleyAxesX[ai];
      for (let i = 0; i < 5; i++) {
        const z0 = 8.55 + i * vPitch;
        const segs = trim1DSegment(z0, z0 + vDashLen, ax, false, [], 0.0, 0.46);
        for (let si = 0; si < segs.length; si++) {
          const [a, b] = segs[si];
          paintThermoplasticBar(ax - dashW * 0.5, a, dashW, b - a, 320 + ai * 19 + i * 3 + si);
          if ((a + b) * 0.5 < 14.0) northMarkingCount++;
          else southMarkingCount++;
          verticalAlleyDashCounts[ax] = (verticalAlleyDashCounts[ax] || 0) + 1;
        }
      }
    }
  }

  // 3) Northern Horizontal Street (wz = 4.00) + seamless Northern Exit tie-in (wx = 18.00 through PO-2 gate)
  {
    const nDashLen = 1.24;
    const nPitch = 2.48;
    // West half (wx = 1.36 .. 17.48) and East half (wx = 18.52 .. 34.64), symmetric 0.52 m T-gap around wx = 18.00
    for (let i = 0; i < 7; i++) {
      const wX1 = 17.48 - i * nPitch;
      const wSegs = trim1DSegment(wX1 - nDashLen, wX1, 4.00, true, [], 0.0, 0.46);
      for (let si = 0; si < wSegs.length; si++) {
        const [a, b] = wSegs[si];
        paintThermoplasticBar(a, 4.00 - dashW * 0.5, b - a, dashW, 420 + i * 3 + si);
        northMarkingCount++;
      }
      const eX0 = 18.52 + i * nPitch;
      const eSegs = trim1DSegment(eX0, eX0 + nDashLen, 4.00, true, [], 0.0, 0.46);
      for (let si = 0; si < eSegs.length; si++) {
        const [a, b] = eSegs[si];
        paintThermoplasticBar(a, 4.00 - dashW * 0.5, b - a, dashW, 460 + i * 3 + si);
        northMarkingCount++;
      }
    }
    // Northern exit road centerline dashes through PO-2 gate on flat ROAD_Y slab (continuing at zTop = -3.87 in exteriorPerimeter.js)
    for (const [gi, [z0, z1]] of [[2.23, 3.45], [-0.21, 1.01], [-2.65, -1.43]].entries()) {
      paintThermoplasticBar(18.00 - dashW * 0.5, z0, dashW, z1 - z0, 500 + gi);
      northMarkingCount++;
    }
  }

  // 4) Strictly TWO small 5-bar GOST crosswalks inside the SW [-2.18..-0.14] and SE [28.00..30.00] southern sidewalk gaps
  for (let ci = 0; ci < STEP8B_SOUTH_SIDEWALK_CROSSWALKS.length; ci++) {
    const cw = STEP8B_SOUTH_SIDEWALK_CROSSWALKS[ci];
    const barLenZ = cw.z1 - cw.z0;
    const pitchX = (cw.x1 - cw.x0 - cw.barWidthM) / Math.max(1, cw.bars - 1);
    for (let bi = 0; bi < cw.bars; bi++) {
      const bx = cw.x0 + bi * pitchX;
      paintThermoplasticBar(bx, cw.z0, cw.barWidthM, barLenZ, 540 + ci * 17 + bi);
      southMarkingCount++;
    }
  }

  // 5) Exterior two-lane approaches (SE diagonal, NW curved road, West side-street) with unified 0.14 m / 1.22 m dashes
  const strokeDashed = (points, w, dashPattern) => {
    ctx.save();
    ctx.strokeStyle = 'rgba(138,134,126,.86)';
    ctx.lineCap = 'butt';
    ctx.lineWidth = w;
    ctx.setLineDash(dashPattern);
    ctx.beginPath();
    for (let i = 0; i < points.length; i++) {
      const [px, pz] = points[i];
      if (i === 0) ctx.moveTo(px, pz);
      else ctx.lineTo(px, pz);
    }
    ctx.stroke();
    ctx.restore();
  };

  // SE diagonal road: start >= 2.2 m south of wz = 28.02 junction, zero zebra
  {
    const seAngle = -Math.atan(seGrade);
    const zStart = 30.35;
    const xStart = seX + (zStart - 28.02) * seGrade;
    ctx.save();
    ctx.translate(xStart, zStart);
    ctx.rotate(seAngle);
    strokeDashed([[0, 0], [0, 32.0]], dashW, [1.22, 1.22]);
    ctx.restore();
  }

  // NW curved road: start at z = 17.40 (>= 3.25 m north of 20.65 T-junction, zero 11-stripe comb!)
  {
    const curve = [];
    for (let i = 0; i <= 48; i++) {
      const f = nwFrameAtZ(17.40 + (nwEndZ - 17.40) * (i / 48));
      curve.push([f[0], f[1]]);
    }
    const far = nwFrameAtZ(-20);
    curve.push([far[0], far[1]]);
    strokeDashed(curve, dashW, [1.22, 1.22]);
  }

  // West side-street (wz = 7.78): stop >= 1.80 m short of both wx = 0.00 gate and NW curve (-7.05)
  strokeDashed([[-5.20, 7.78], [-1.85, 7.78]], dashW, [1.22, 1.22]);

  return {
    northMarkingCount,
    southMarkingCount,
    southLaneDashCount,
    verticalAlleyDashCounts,
    southSidewalkGapSmallCrosswalkCount: STEP8B_SOUTH_SIDEWALK_CROSSWALKS.length,
    sideStreetMouthZebraCount: 0
  };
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
// Shifts both X and Z so every storm grate sits 0.06 m from its 2.00 m grid curb,
// >= 1.60 m from every doorway center, and completely clear of all crosswalks.
export function alignGutterGrates(data,start) {
  for (let i=start;i<data.length;i+=33) {
    if (data[i+10]!==-17) continue;
    const cx = (data[i] + data[i+11] + data[i+22]) / 3;
    const cz = (data[i+2] + data[i+13] + data[i+24]) / 3;
    for (const [oldX, oldZ, newX, newZ] of STEP8_STORM_GRATE_SPECS) {
      if (Math.abs(cz - oldZ) > .16 || Math.abs(cx - oldX) > .29) continue;
      if (![.015,.021,.027].some(y=>Math.abs(data[i+1]-y)<1e-5)) continue;
      const dx = newX - oldX;
      const dz = newZ - oldZ;
      for (let j=i;j<i+33;j+=11) {
        data[j] += dx;
        data[j+2] += dz;
        data[j+1] = ROAD_Y + (data[j+1] - .015) * .35;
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
