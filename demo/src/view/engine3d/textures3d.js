// Draw once in the existing metre-space road atlas. Fine scratches stay
// flush with the pavement and inherit the road normal map and track wear.
export function paintWornBoulevard3D(ctx,xMin,xMax,noise,roads) {
  ctx.save();
  for (const [cx,cz,r,a,b] of [[10.4,23.1,2.74,-.58,1.02],[24.8,21.78,3.94,1.96,3.36]]) {
    for (const side of [-.45,.45]) {
      ctx.strokeStyle='rgba(138,119,89,.23)';
      ctx.lineWidth=.156;
      ctx.beginPath();
      ctx.arc(cx,cz,r+side,a,b);
      ctx.stroke();
      ctx.setLineDash([.028,.059]);
      ctx.strokeStyle='rgba(55,46,31,.24)';
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  // Queue 6/6: Procedural dusty-ash & dark-oily paired automobile tire ruts, smooth turning arcs into
  // intra-quarter passages & NW T-junction, ribbed tank track cleats (`ТНК-1`, `ТНК-2`), and BTR lug treads (ZERO new sampler2D!).
  ctx.lineCap = 'round';
  // 1) Paired longitudinal automobile tire wear ruts along all 4 avenue lanes (`5..10` luma contrast, no bright stripes)
  const laneCentersZ = [21.38, 22.76, 24.36, 25.18, 2.32, 5.88];
  for (let li = 0; li < laneCentersZ.length; li++) {
    const lz = laneCentersZ[li];
    const halfG = 0.74;
    for (const side of [-1, 1]) {
      const rz = lz + side * halfG;
      const north = li >= 4;
      for (let x = north ? 1.8 : xMin; x < (north ? 35 : xMax); x += 2.2) {
        const n = noise(Math.round((x + 40) * 5), li * 17 + (side > 0 ? 9 : 3), 741);
        const segW = 1.92 + n * 0.26;
        // Dark-oily rubber compaction core + dusty-ash shoulder polish
        ctx.fillStyle = `rgba(18, 20, 24, ${(0.096 + n * 0.026).toFixed(3)})`;
        ctx.fillRect(x, rz - 0.105, segW, 0.21);
        ctx.fillStyle = `rgba(128, 126, 120, ${(0.08 + n * 0.06).toFixed(3)})`;
        ctx.fillRect(x, rz - 0.155, segW, 0.042);
        ctx.fillRect(x, rz + 0.113, segW, 0.042);
        // Fine 2-groove longitudinal tire tread ribbing
        ctx.fillStyle = 'rgba(116, 115, 110, 0.085)';
        ctx.fillRect(x, rz - 0.032, segW, 0.018);
        ctx.fillRect(x, rz + 0.018, segW, 0.018);
      }
    }
  }

  // Helper: draw paired tire-tread arc (`cx, cz, rMid, a0, a1`) with subtle dark-oil core & dusty-ash tread ribs
  // Continue multi-vehicle paired wheel paths down both outgoing & incoming halves of the 6.74m SE arterial ramp
  // (matching the 4-lane tire-wear density of the Main Avenue so asphalt tone & texture transition with zero seam!).
  for (const [laneBaseX, aveZ, uOff] of [
    [34.2, 24.18, -2.10],
    [35.0, 24.86, -1.12],
    [48.8, 24.12,  1.12],
    [49.8, 24.82,  2.10]
  ]) {
    const laneX30 = roads.seX + uOff + (30 - 28.02) * roads.seGrade;
    for (const offset of [-0.56, 0.56]) {
      ctx.strokeStyle = 'rgba(18, 20, 24, 0.082)';
      ctx.lineWidth = 0.21;
      ctx.beginPath();
      ctx.moveTo(laneBaseX, aveZ + offset * 0.45);
      ctx.bezierCurveTo((laneBaseX + laneX30) * 0.5 + offset * 0.45, 25.2, laneX30 - 0.75 * roads.seGrade + offset, 28.2, laneX30 + offset, 30);
      ctx.lineTo(laneX30 + offset + (55.5 - 30) * roads.seGrade, 55.5);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(124, 122, 116, 0.052)';
      ctx.lineWidth = 0.05;
      for (const sh of [-0.11, 0.11]) {
        ctx.beginPath();
        ctx.moveTo(laneBaseX, aveZ + (offset + sh) * 0.45);
        ctx.bezierCurveTo((laneBaseX + laneX30) * 0.5 + (offset + sh) * 0.45, 25.2, laneX30 - 0.75 * roads.seGrade + offset + sh, 28.2, laneX30 + offset + sh, 30);
        ctx.lineTo(laneX30 + offset + sh + (55.5 - 30) * roads.seGrade, 55.5);
        ctx.stroke();
      }
    }
  }
  const drawPairedTireArc = (cx, cz, rMid, a0, a1, halfGauge = 0.74, alphaScale = 1.0) => {
    for (const side of [-1, 1]) {
      const rad = rMid + side * halfGauge;
      if (rad < 0.6) continue;
      ctx.strokeStyle = `rgba(19, 21, 25, ${(0.20 * alphaScale).toFixed(3)})`;
      ctx.lineWidth = 0.21;
      ctx.beginPath();
      ctx.arc(cx, cz, rad, a0, a1);
      ctx.stroke();

      ctx.strokeStyle = `rgba(126, 124, 118, ${(0.11 * alphaScale).toFixed(3)})`;
      ctx.lineWidth = 0.055;
      for (const off of [-0.085, 0.085]) {
        ctx.beginPath();
        ctx.arc(cx, cz, rad + off, a0, a1);
        ctx.stroke();
      }
      ctx.setLineDash([0.075, 0.065]);
      ctx.strokeStyle = `rgba(118, 115, 108, ${(0.13 * alphaScale).toFixed(3)})`;
      ctx.lineWidth = 0.13;
      ctx.beginPath();
      ctx.arc(cx, cz, rad, a0, a1);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  };

  // 2) Smooth turning arcs of paired tire treads from Main Avenue into BOTH transverse intra-quarter passages (`gx = 6` at wx=13.0, `gx = 10` at wx=21.0)
  //    plus NW T-junction (`wx = -10.15`) and straight N-S passage tire ruts (`wz = 14.4..19.8`)!
  drawPairedTireArc( 9.55, 19.35, 3.35, 0.05, Math.PI * 0.48, 0.66, 1.0);   // Westbound/Eastbound turn into Passage #1 (`wx = 13.0`)
  drawPairedTireArc(16.45, 19.35, 3.35, Math.PI * 0.52, Math.PI * 0.95, 0.66, 0.92);
  drawPairedTireArc(17.55, 19.35, 3.35, 0.05, Math.PI * 0.48, 0.66, 1.0);   // Smooth turn into Passage #2 (`wx = 21.0`)
  drawPairedTireArc(24.45, 19.35, 3.35, Math.PI * 0.52, Math.PI * 0.95, 0.66, 0.92);
  drawPairedTireArc(-14.35, 18.20, 4.10, 0.04, Math.PI * 0.47, 0.72, 1.05); // NW street T-junction west turn
  drawPairedTireArc( -5.95, 18.20, 4.10, Math.PI * 0.53, Math.PI * 0.96, 0.72, 1.05); // NW street T-junction east turn

  // Feathered prints in the metre-space asphalt atlas. Draw the two offsets
  // of a rounded bend separately, keeping an even pitch on the inside track.
  ctx.lineCap='round';
  const print = (x,z,sign,length,gauge,w,tank) => {
    const R=1.92, end=length-R;
    for(const side of [-1,1]) {
      const r=R+side*gauge, turn=r*Math.PI/2, total=end+turn+.72;
      const point=s=>{
        const a=Math.min(Math.PI/2,Math.max(0,(s-end)/r));
        return [x+sign*(Math.min(s,end)+r*Math.sin(a)),
          z-R+r*Math.cos(a)-Math.max(0,s-end-turn),Math.cos(a)*sign,-Math.sin(a)];
      };
      for (let i=0;i<total/.04;i++) {
        const s=i*.04, [u,v,tx,tz]=point(s);
        const opacity=Math.min(1,s/1.7,(total-s)/.95)*(.75+.25*noise(i,side,43));
        const stroke=(l,h,offset,width,color,alpha)=>{
          ctx.strokeStyle='rgba('+color+','+alpha*opacity+')';
          ctx.lineWidth=width;
          ctx.beginPath();
          ctx.moveTo(u+tz*l+tx*offset,v-tx*l+tz*offset);
          ctx.lineTo(u+tz*h+tx*offset,v-tx*h+tz*offset);
          ctx.stroke();
        };
        stroke(-w*.4,w*.4,0,.095,'49,50,51',.10);
        stroke(-w*.35,w*.35,0,.052,'28,30,32',.21);
        if (i%4===0) {
          if (tank) stroke(-w*.38,w*.38,0,.051,'134,132,125',.27);
          else {
            stroke(-w*.36,-w*.08,0,.053,'123,121,116',.22);
            stroke(w*.08,w*.36,.047,.053,'123,121,116',.22);
          }
        }
      }
    }
  };
  print(6.8,25,1,6.2,.79,.35,true);
  print(27.4,25,-1,6.4,.79,.35,true);
  print(-.42,24.91,1,6.9,.72,.24,false);
  ctx.restore();
}

// Draw in world metres so the same knockout works for rotated crossings and dashes.
// Completely destroys road paint inside 1.08x ragged blast contour while leaving outer dashes to be dusted by ejecta rays.
export function clipRoadPaint3D(ctx, craters, radiusAt = null) {
  ctx.beginPath();
  ctx.rect(-512, -512, 1024, 1024);
  const N_SEG = 64;
  for (const cr of craters) {
    const { cx, cz, rad } = cr;
    for (let s = 0; s <= N_SEG; s++) {
      const a = (s / N_SEG) * Math.PI * 2;
      const r = 1.08 * (radiusAt ? radiusAt(cr, a) : rad);
      const px = cx + Math.cos(a) * r;
      const pz = cz + Math.sin(a) * r;
      if (s === 0) ctx.moveTo(px, pz);
      else ctx.lineTo(px, pz);
    }
    ctx.closePath();
  }
  ctx.clip('evenodd');
}

export function paintImpactScars3D(ctx, craters, radiusAt, noise) {
  // Rasterise at atlas resolution. Multiplication preserves the existing wear,
  // joints and lane paint. No readback or overdraw of the exposed aggregate.
  const tr = ctx.getTransform();
  const mask = document.createElement('canvas');
  const brush = mask.getContext('2d');
  const smooth = (lo, hi, x) => {
    const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
    return t * t * (3 - 2 * t);
  };
  ctx.save();
  ctx.resetTransform();
  ctx.globalCompositeOperation = 'multiply';
  for (const [i, cr] of craters.entries()) {
    const reach = 2.35 * Math.max(cr.rad, ...cr.polyRadii);
    const x0 = Math.floor((cr.cx - reach) * tr.a + tr.e);
    const z0 = Math.floor((cr.cz - reach) * tr.d + tr.f);
    mask.width = Math.ceil(2 * reach * tr.a) + 2;
    mask.height = Math.ceil(2 * reach * tr.d) + 2;
    const img = brush.createImageData(mask.width, mask.height);
    for (let j = 0; j < mask.height; j++) {
      const dz = (z0 + j + 0.5 - tr.f) / tr.d - cr.cz;
      for (let k = 0; k < mask.width; k++) {
        const dx = (x0 + k + 0.5 - tr.e) / tr.a - cr.cx;
        const a = Math.atan2(dz, dx);
        const r = Math.hypot(dx, dz) / radiusAt(cr, a);
        if (r < 1 || r >= 2.35) continue;
        const phi = a - cr.blastDir + 0.08 * Math.sin(5 * r + i);
        const plume = 0.5 + 0.30 * Math.cos(3 * phi) + 0.20 * Math.sin(7 * phi + i);
        const grain = 0.96 + 0.08 * noise(k, j, 611 + i);
        const fade = 0.74 * smooth(1.44 + 0.54 * plume, 2.35, r) + 0.26 * smooth(2.12, 2.35, r);
        const opacity = smooth(1, 1.04, r) * (1 - fade);
        const p = (j * mask.width + k) * 4;
        img.data[p] = 132;
        img.data[p + 1] = 113;
        img.data[p + 2] = 94;
        img.data[p + 3] = 255 * opacity * grain * (0.44 + 0.29 * plume);
      }
    }
    brush.putImageData(img, 0, 0);
    ctx.drawImage(mask, x0, z0);
  }
  ctx.restore();
}

// Crossings and stop lines are baked after the kerbs. Bars share the same
// dimensions, paint and chips on the avenue and both angled approaches.
export function paintJunctions3D(ctx, noise, roads, craters = [], radiusAt = null) {
  ctx.save();
  clipRoadPaint3D(ctx, craters, radiusAt);
  const stripe = (x,z,w,h,i) => {
    ctx.fillStyle='rgba(158,146,125,.86)';
    ctx.fillRect(x,z,w,h);
    for (let j=0;j<8;j++) {
      ctx.fillStyle='rgba(58,56,53,.44)';
      ctx.fillRect(x+(w-.055)*noise(i,j,377),z+(h-.052)*noise(i,j,33),.055,.052);
    }
  };
  const {halfCrossing:w, northAxis, alleyStripeEnd} = roads;
  for (const x of roads.alleyCrossings) {
    for (let i=0;i<4;i++) stripe(x-.63+i*.35,alleyStripeEnd-1.36,.21,1.36,i);
  }
  const cross = (x,z,n) => {
    for (let i=0;i<n;i++) stripe(x-w,z+(i-(n-1)*.5)*.624-.15,2*w,.30,10+i);
  };
  for (const x of roads.crossings) cross(x,23.26,8);
  // Keep the southernmost bar inside the 7.66 m kerb.
  for (const x of roads.northCrossings) cross(x,northAxis+1.20,8);
  const mouth = (x,z,angle) => {
    ctx.save();
    ctx.translate(x,z);
    ctx.rotate(angle);
    for (let i=0;i<10;i++) stripe((i-4.5)*.624-.15,-.86,.30,1.72,30+i);
    ctx.restore();
  };
  const {seX,seGrade,nwFrameAtZ,nwEndZ} = roads;
  const seZ = 29.85, seAngle = Math.atan(seGrade);
  const seMid = seX+(seZ-28.02)*seGrade;
  mouth(seMid,seZ,-seAngle);
  mouth(-10.15,19.05,0);
  ctx.lineCap='butt';
  const stroke = (points,w,dashes=[]) => {
    ctx.strokeStyle='rgba(130,127,120,.87)';
    ctx.lineWidth=w;
    ctx.setLineDash(dashes);
    ctx.beginPath();
    for (const [x,z] of points) ctx.lineTo(x,z);
    ctx.stroke();
  };
  let northDashes=0;
  // The centreline stops at the gate and resumes in phase on the other side.
  for (const s of [5.7,8.8,11.9,15,21,24.1,27.2,30.3,36.5]) {
    stripe(s-.725,northAxis-.0525,1.45,.105,60+northDashes++);
  }
  ctx.save();
  ctx.translate(seMid,seZ);
  ctx.rotate(-seAngle);
  stroke([[0,1.2],[0,34]],.098,[1.45,1.65]);
  ctx.restore();
  const curve=[];
  for (let i=0;i<=48;i++) curve.push(nwFrameAtZ(17.85+(nwEndZ-17.85)*i/48));
  curve.push(nwFrameAtZ(-20));
  stroke(curve,.098,[1.45,1.65]);
  stroke([[-8.2,7.78],[-.25,7.78]],.096,[1.15,1.35]);
  ctx.restore();
  return northDashes;
}

// Procedural material atlas
// Rolled Armor Steel, Concrete/Brick Facades, Wet Asphalt, Donbas Soil/Grass),
// 512x512 Alpha-Cutout Foliage Branch Atlas, and 512x512 GPU VFX Sprite Atlas.
// ZERO external files/CDNs, ZERO getImageData/putImageData/ctx.filter/shadowBlur!
// ═══════════════════════════════════════════════════════════════════════════

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampByte(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

// Fast seamless tileable 2D value noise (integer hash, exact periodicity `period`)
function hash2(ix, iy, seed) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function tileNoise(u, v, period, seed) {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const x0 = ((ix % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y0 = ((iy % period) + period) % period;
  const y1 = (y0 + 1) % period;
  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}

function tileFbm(u, v, basePeriod, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let per = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += tileNoise(u, v, per, seed + o * 31) * amp;
    norm += amp;
    amp *= 0.5;
    per *= 2;
  }
  return sum / norm;
}

/**
 * Convert a 512x512 scalar heightfield + roughness array into Sobel tangent-space Normal + Roughness RGBA.
 */
function bakeNormalTile512(tileSize, heightArr, roughArr, strength) {
  const out = new Uint8Array(tileSize * tileSize * 4);
  const mask = tileSize - 1;
  for (let y = 0; y < tileSize; y++) {
    const ym = (y - 1) & mask;
    const yp = (y + 1) & mask;
    const rowC = y * tileSize;
    const rowM = ym * tileSize;
    const rowP = yp * tileSize;
    for (let x = 0; x < tileSize; x++) {
      const xm = (x - 1) & mask;
      const xp = (x + 1) & mask;
      const hL = heightArr[rowC + xm];
      const hR = heightArr[rowC + xp];
      const hU = heightArr[rowM + x];
      const hD = heightArr[rowP + x];
      const hLU = heightArr[rowM + xm];
      const hRU = heightArr[rowM + xp];
      const hLD = heightArr[rowP + xm];
      const hRD = heightArr[rowP + xp];

      const dx = ((hRU + 2 * hR + hRD) - (hLU + 2 * hL + hLD)) * strength;
      const dy = ((hLD + 2 * hD + hRD) - (hLU + 2 * hU + hRU)) * strength;
      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const inv = 1.0 / Math.hypot(nx, ny, nz);
      nx *= inv;
      ny *= inv;
      nz *= inv;

      const idx = (rowC + x) * 4;
      out[idx]     = clampByte((nx * 0.5 + 0.5) * 255);
      out[idx + 1] = clampByte((ny * 0.5 + 0.5) * 255);
      out[idx + 2] = clampByte((nz * 0.5 + 0.5) * 255);
      out[idx + 3] = clampByte(roughArr[rowC + x] * 255);
    }
  }
  return out;
}

/**
 * Generate 4 seamless 512x512 REPEAT Albedo + Normal/Roughness PBR material pairs
 * (zero fract() mipmap seam artifacts, full hardware LINEAR_MIPMAP_LINEAR + 8x Anisotropy!):
 *   armor    — Rolled Military Armor Steel: weld seams, bolts, paint chips, oil streaks & dust
 *   concrete — Soviet Reinforced Concrete Panels: slab joints, cracks, shrapnel spalls & rain soot
 *   asphalt  — Wet Frontline Asphalt: aggregate grain, tar patches, cracks & damp sheen
 *   soil     — Raw Donbas Soil & Autumn Stubble: damp chernozem, clay clumps & dried grass
 */
function buildMaterialTextures512() {
  const T = 512;
  const hBuf = new Float32Array(T * T);
  const rBuf = new Float32Array(T * T);

  // ── 1. ROLLED ARMOR STEEL (Neutral modulated base so vertex hull camo tint shines cleanly!) ──
  const armorAlbedo = new Uint8Array(T * T * 4);
  for (let y = 0; y < T; y++) {
    const v = y / T;
    const row = y * T;
    for (let x = 0; x < T; x++) {
      const u = x / T;
      const fine = tileFbm(u, v, 32, 3, 101);
      const grime = tileFbm(u, v, 8, 3, 137);
      const streak = tileFbm(u * 2.5, v * 0.5, 12, 2, 173);

      // Armor plate grid weld seams (every 128px)
      const gx = x & 127;
      const gy = y & 127;
      const dSeamX = Math.min(gx, 128 - gx);
      const dSeamY = Math.min(gy, 128 - gy);
      const dSeam = Math.min(dSeamX, dSeamY);
      const isWeldGroove = dSeam < 2;
      const isWeldBead = dSeam >= 2 && dSeam <= 5;

      // Recessed armor bolts near plate corners
      const bx = Math.min(Math.abs(gx - 12), Math.abs(gx - 116));
      const by = Math.min(Math.abs(gy - 12), Math.abs(gy - 116));
      const bDist = Math.hypot(bx, by);
      const isBolt = bDist < 3.6;

      // Subtle chipped paint / bare steel edge wear along weld seams & scattered scratches
      const scratchNoise = tileNoise(u, v, 64, 211);
      const edgeWear = (dSeam < 9 && fine > 0.62) || scratchNoise > 0.965;
      // Vertical oil / diesel grime streaks running below seams
      const oilLeak = (gy > 4 && gy < 46 && dSeamX < 30 && streak > 0.68) ? (1 - gy / 46) * (streak - 0.68) * 2.2 : 0;

      // Neutral-tinted PBR modulation centered around ~0.88 so faction olive/dark steel stays rich & dark
      let lum = 0.84 + (fine - 0.5) * 0.18 - (grime - 0.5) * 0.16;
      let r = lum, g = lum, b = lum * 0.98;
      let h = 0.50 + (fine - 0.5) * 0.16;
      let rough = 0.68 + (grime - 0.5) * 0.22;

      if (isWeldGroove) {
        r *= 0.46; g *= 0.46; b *= 0.46;
        h = 0.18;
        rough = 0.90;
      } else if (isWeldBead) {
        const ripple = Math.sin((x + y) * 0.85) * 0.08;
        r *= 0.92; g *= 0.92; b *= 0.92;
        h = 0.78 + ripple;
        rough = 0.54;
      }
      if (isBolt) {
        const bRim = bDist < 2.2 ? 0.92 : 0.56;
        r *= bRim; g *= bRim; b *= bRim;
        h = bDist < 2.2 ? 0.86 : 0.30;
        rough = 0.42;
      }
      if (edgeWear) {
        // Exposed cold gunmetal steel chip!
        r = 1.04; g = 1.05; b = 1.08;
        h += 0.06;
        rough = 0.24;
      }
      if (oilLeak > 0.02) {
        const k = clamp01(oilLeak);
        r *= 1 - k * 0.52;
        g *= 1 - k * 0.54;
        b *= 1 - k * 0.56;
        rough = Math.max(0.22, rough - k * 0.38); // Oily sheen!
      }
      // Subtle dried mud speckle
      if (grime > 0.72) {
        const m = (grime - 0.72) * 1.4;
        r = r * (1 - m * 0.35) + 0.54 * m * 0.35;
        g = g * (1 - m * 0.35) + 0.45 * m * 0.35;
        b = b * (1 - m * 0.35) + 0.34 * m * 0.35;
        rough = Math.min(0.96, rough + m * 0.25);
      }

      const idx = (row + x) * 4;
      armorAlbedo[idx]     = clampByte(r * 255);
      armorAlbedo[idx + 1] = clampByte(g * 255);
      armorAlbedo[idx + 2] = clampByte(b * 255);
      armorAlbedo[idx + 3] = 255;
      hBuf[row + x] = h;
      rBuf[row + x] = rough;
    }
  }
  const armorNorm = bakeNormalTile512(T, hBuf, rBuf, 3.4);

  // ── 2. CONCRETE PANELS, ARCHITECTURAL JOINTS, EDGE SPALLS & RARE HAIRLINE CRACKS (Step 2b) ──
  const concreteAlbedo = new Uint8Array(T * T * 4);
  for (let y = 0; y < T; y++) {
    const v = y / T;
    const row = y * T;
    for (let x = 0; x < T; x++) {
      const u = x / T;
      const grain = tileFbm(u, v, 32, 3, 307);
      const micro = tileNoise(u, v, 128, 331);
      const stain = tileFbm(u, v, 6, 3, 353);
      const drip = tileFbm(u * 6.0, v * 0.5, 8, 2, 389);
      const peelMask = tileFbm(u, v, 4, 3, 401);

      // Prefab Soviet concrete panel joints (128x128 grid -> 100% periodic seamless!)
      const px = x & 127;
      const py = y & 127;
      const distX = px < 64 ? px : 127 - px;
      const distY = py < 64 ? py : 127 - py;
      const edgeDist = distX < distY ? distX : distY;
      const isPrimaryJoint = distX < 2 || distY < 2;
      const isJointBevel = !isPrimaryJoint && (py === 2 || py === 3 || px === 2 || px === 3);
      const isJoint = isPrimaryJoint;
      // Subtle horizontal formwork aggregate micro-ribbing inside concrete panels
      const course = (y & 31) < 2 ? 0.965 : 1.0;

      // Localized chipped plaster & exposed aggregate chips STRICTLY along panel seams & corners (no mid-panel blobs!)
      const nearCorner = distX < 16 && distY < 16;
      const nearSeam = edgeDist < 8;
      const isEdgeBrickChip = !isJoint && (
        (nearCorner && peelMask > 0.54 && stain > 0.38) ||
        (nearSeam && peelMask > 0.66 && stain > 0.44)
      );
      const brickRow = (y >> 3) & 1;
      const bx = (x + brickRow * 10) % 20;
      const by = y & 7;
      const isMortar = bx < 2 || by < 2;
      const brickTintNoise = hash2(((x + brickRow * 10) / 20) | 0, y >> 3, 433);

      // Fine localized edge/corner spall chips (no meandering fBm worm loops!)
      const pit = tileNoise(u, v, 48, 461);
      const isSpall = !isJoint && edgeDist < 14 && pit > 0.946;

      // Vertical damp rain streaks & rust oxide runoff below horizontal slab joints / sills
      const localPy = py & 63;
      const waterStain = localPy < 40 && drip > 0.48 ? (1 - localPy / 40) * (drip - 0.48) * 1.85 : 0;
      const rustRunoff = localPy < 15 && drip > 0.64 && (px > 18 && px < 110)
        ? (1 - localPy / 15) * (drip - 0.64) * 2.15
        : 0;

      // Subtle recessed dark louver/vent shadow band inside every 2nd panel for architectural depth
      const isRecessedFrame = (px >= 24 && px <= 44 && py >= 16 && py <= 38) && ((x >> 7) ^ (y >> 7)) & 1;
      const isFrameEdge = isRecessedFrame && (px <= 26 || px >= 42 || py <= 18 || py >= 36);

      // Ash-grey cement, exposed aggregate and broad cloudy mineral variation.
      const lum = (0.90 + (grain - 0.5) * 0.32 + (micro - 0.5) * 0.12 - (stain - 0.5) * 0.24) * course;
      let r = lum, g = lum, b = lum * 1.003;
      let h = 0.54 + (grain - 0.5) * 0.19 + (micro - 0.5) * 0.06;
      let rough = 0.88 + (grain - 0.5) * 0.09;

      if (isEdgeBrickChip) {
        const edgeBoost = peelMask < 0.58 ? 1.02 : 1.0;
        if (isMortar) {
          r = 0.55; g = 0.56; b = 0.575;
          h = 0.30;
          rough = 0.95;
        } else {
          const bt = 0.78 + (brickTintNoise - 0.5) * 0.12;
          r = clamp01(0.69 * bt * edgeBoost);
          g = clamp01(0.70 * bt * edgeBoost);
          b = clamp01(0.715 * bt * edgeBoost);
          h = 0.44 + (grain - 0.5) * 0.12;
          rough = 0.92;
        }
      }
      void isRecessedFrame;
      void isFrameEdge;
      if (isPrimaryJoint) {
        r *= 0.54; g *= 0.55; b *= 0.565;
        h = 0.14;
        rough = 0.97;
      } else if (isJointBevel) {
        r = clamp01(r * 1.045); g = clamp01(g * 1.045); b = clamp01(b * 1.048);
        h = Math.min(0.86, h + 0.10);
        rough = 0.87;
      }
      if (isSpall) {
        r *= 0.72; g *= 0.73; b *= 0.745;
        h = 0.28;
        rough = 0.95;
      }
      if (waterStain > 0.02) {
        const k = clamp01(waterStain);
        r *= 1 - k * 0.28;
        g *= 1 - k * 0.27;
        b *= 1 - k * 0.25;
        rough = Math.max(0.62, rough - k * 0.12);
      }
      if (rustRunoff > 0.02) {
        const rk = clamp01(rustRunoff);
        r *= 1 - rk * 0.10;
        g *= 1 - rk * 0.23;
        b *= 1 - rk * 0.34;
      }

      // Step 2.3 (feat/v1.2-panel-city): Pack high-frequency vertical rainwater rivulet + concrete pore wear mask
      // into concreteAlbedo alpha (`uTex0.a` -> 0 new sampler2D uniforms!) for shader-driven drips, plinth dampness & stencil seam erosion!
      const fineRivulet = tileFbm(u * 18.0, v * 0.30, 8, 3, 521);
      const streakMicro = tileNoise(u * 14.0, v, 16, 547);
      const wearAlpha = clamp01(
        0.42 + (fineRivulet - 0.5) * 1.19 + (streakMicro - 0.5) * 0.41 +
        (drip - .5) * .38 + Math.max(0, streakMicro - .62) * (.6 + waterStain) +
        (pit - 0.5) * 0.35 + waterStain * 0.54 + rustRunoff * 0.67 +
        (isJoint ? 0.16 : 0.0)
      );

      const idx = (row + x) * 4;
      concreteAlbedo[idx]     = clampByte(r * 255);
      concreteAlbedo[idx + 1] = clampByte(g * 255);
      concreteAlbedo[idx + 2] = clampByte(b * 255);
      concreteAlbedo[idx + 3] = clampByte(wearAlpha * 255);
      hBuf[row + x] = h;
      rBuf[row + x] = rough;
    }
  }

  // Rare, razor-thin (1 px) straight angular stress micro-cracks anchored strictly at panel joints/corners (0 loops/worms!)
  const drawHairlineCrack = (x0, y0, dx1, dy1, len1, dx2, dy2, len2) => {
    const traceSeg = (sx, sy, dx, dy, steps, fadeStart) => {
      const n = Math.max(1, Math.round(steps));
      for (let i = 0; i <= n; i++) {
        const ix = (Math.round(sx + dx * i) & (T - 1));
        const iy = (Math.round(sy + dy * i) & (T - 1));
        const pIdx = iy * T + ix;
        const cIdx = pIdx * 4;
        const t = i / n;
        const atten = fadeStart + (1 - fadeStart) * (1 - t);
        const dark = 1.0 - 0.34 * atten;
        concreteAlbedo[cIdx]     = clampByte(concreteAlbedo[cIdx] * dark);
        concreteAlbedo[cIdx + 1] = clampByte(concreteAlbedo[cIdx + 1] * dark);
        concreteAlbedo[cIdx + 2] = clampByte(concreteAlbedo[cIdx + 2] * (dark + 0.01));
        hBuf[pIdx] = Math.max(0.10, hBuf[pIdx] - 0.16 * atten);
        rBuf[pIdx] = Math.min(0.98, rBuf[pIdx] + 0.08 * atten);
      }
      return [sx + dx * n, sy + dy * n];
    };
    const [mx, my] = traceSeg(x0, y0, dx1, dy1, len1, 0.55);
    if (len2 > 0) traceSeg(mx, my, dx2, dy2, len2, 0.15);
  };
  const hairlineSpecs = [
    [2, 2, 0.72, 0.69, 16, 0.32, 0.95, 10],
    [125, 2, -0.68, 0.73, 14, -0.25, 0.97, 9],
    [130, 64, 0.88, 0.47, 15, 0.45, 0.89, 8],
    [254, 126, -0.78, -0.62, 13, -0.92, -0.39, 9],
    [258, 258, 0.62, 0.78, 17, 0.20, 0.98, 10],
    [382, 192, -0.85, 0.52, 14, -0.35, 0.94, 8],
    [386, 386, 0.76, 0.65, 15, 0.38, 0.92, 9],
    [509, 320, -0.74, -0.67, 14, -0.95, -0.31, 8],
    [44, 38, 0.70, 0.71, 13, 0.25, 0.97, 7],
    [172, 166, 0.66, 0.75, 12, 0.92, 0.38, 7],
    [300, 294, 0.78, 0.62, 13, 0.28, 0.96, 8],
    [428, 422, 0.72, 0.69, 12, 0.90, 0.44, 7]
  ];
  for (let hi = 0; hi < hairlineSpecs.length; hi++) {
    const s = hairlineSpecs[hi];
    drawHairlineCrack(s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7]);
  }
  const concreteNorm = bakeNormalTile512(T, hBuf, rBuf, 3.6);

  // ── 3. WET FRONTLINE ASPHALT — SHARP CRACKS, CURB BRICK RUBBLE & GLOSSY RAINWATER PUDDLES (TLoU2 + SH2) ──
  const asphaltAlbedo = new Uint8Array(T * T * 4);
  for (let y = 0; y < T; y++) {
    const v = y / T;
    const row = y * T;
    for (let x = 0; x < T; x++) {
      const u = x / T;
      const grit = tileFbm(u, v, 64, 3, 503);
      const microGrit = tileNoise(u, v, 128, 521);
      const patch = tileFbm(u, v, 4, 3, 547);
      const wet = tileFbm(u, v, 5, 3, 593);
      const crk1 = Math.abs(tileFbm(u, v, 8, 3, 617) - 0.5);
      const crk2 = Math.abs(tileFbm(u * 2.0, v * 2.0, 10, 2, 641) - 0.5);
      const rubbleNoise = tileNoise(u, v, 64, 659);
      const dustDrift = tileFbm(u * 1.5, v * 1.5, 6, 3, 673);
      const trackDust = tileFbm(u * 0.5, v * 4.0, 8, 2, 683);

      // Step 4.5: Shift wet frontline asphalt from sterile blue-lead to dirty wet-dusty graphite with subtle clay-ochre track & curb dust
      let lum = 0.73 + (grit - 0.5) * 0.34 + (microGrit - 0.5) * 0.10;
      let r = lum * 1.035, g = lum * 0.990, b = lum * 0.946;
      let h = 0.52 + (grit - 0.5) * 0.36 + (microGrit - 0.5) * 0.08;
      let rough = 0.82 + (grit - 0.5) * 0.15;

      // Muted earthy-brown / dry clay dust tracks & roadside silt drift
      const curbProx = u < 0.18 ? (1.0 - u / 0.18) : (u > 0.82 ? ((u - 0.82) / 0.18) : 0.0);
      const clayMask = clamp01(curbProx * 0.68 * (0.45 + dustDrift * 0.75) + Math.max(0, trackDust - 0.56) * 0.75);
      if (clayMask > 0.03 && wet < 0.53) {
        const ck = clamp01(clayMask * 0.38);
        r = r * (1 - ck) + 0.58 * ck;
        g = g * (1 - ck) + 0.556 * ck;
        b = b * (1 - ck) + 0.521 * ck;
        rough = Math.min(0.96, rough + ck * 0.14);
      }

      // Dark repaired tar patches
      if (patch > 0.60) {
        const pk = clamp01((patch - 0.60) * 3.8);
        r *= 1 - pk * 0.30;
        g *= 1 - pk * 0.30;
        b *= 1 - pk * 0.28;
        h += pk * 0.08;
        rough -= pk * 0.18;
      }
      // Broken brick, ochre clay clods & concrete rubble scattered near curb edges (u near 0 or 1)
      const nearCurb = u < 0.15 || u > 0.85;
      if (nearCurb && rubbleNoise > 0.80 && wet < 0.54) {
        const isBrickChip = rubbleNoise > 0.89;
        if (isBrickChip) {
          r = 0.60; g = 0.37; b = 0.25;
        } else {
          r = 0.57; g = 0.50; b = 0.41;
        }
        h = 0.74 + (rubbleNoise - 0.80) * 0.9;
        rough = 0.95;
      }
      // High-contrast branching asphalt cracks
      if (crk1 < 0.019 || (crk2 < 0.011 && patch < 0.55)) {
        r *= 0.24; g *= 0.24; b *= 0.26;
        h = 0.04;
        rough = 0.96;
      } else if (crk1 < 0.028) {
        r *= 1.08; g *= 1.08; b *= 1.06;
        h += 0.04;
      }
      // Glossy rainwater puddles (low roughness 0.07..0.15 + flat water normal -> vivid flashlight & gunfire glints!)
      if (wet > 0.54) {
        const wk = clamp01((wet - 0.54) * 3.6);
        r *= 1 - wk * 0.30;
        g *= 1 - wk * 0.28;
        b *= 1 - wk * 0.23;
        rough = Math.max(0.07, rough - wk * 0.72);
        h = h * (1 - wk * 0.82) + 0.44 * (wk * 0.82);
      } else if (wet > 0.48) {
        // Damp dark halo ringing each rainwater puddle
        const dk = (wet - 0.48) / 0.06;
        r *= 1 - dk * 0.14;
        g *= 1 - dk * 0.14;
        b *= 1 - dk * 0.12;
        rough = Math.max(0.32, rough - dk * 0.26);
      }

      const idx = (row + x) * 4;
      asphaltAlbedo[idx]     = clampByte(r * 255);
      asphaltAlbedo[idx + 1] = clampByte(g * 255);
      asphaltAlbedo[idx + 2] = clampByte(b * 255);
      asphaltAlbedo[idx + 3] = 255;
      hBuf[row + x] = h;
      rBuf[row + x] = rough;
    }
  }
  const asphaltNorm = bakeNormalTile512(T, hBuf, rBuf, 4.5);

  // ── 4. RAW DONBAS SOIL, DEAD AUTUMN STUBBLE, CLUMPS & WET CLAY ──
  const soilAlbedo = new Uint8Array(T * T * 4);
  for (let y = 0; y < T; y++) {
    const v = y / T;
    const row = y * T;
    for (let x = 0; x < T; x++) {
      const u = x / T;
      const clod = tileFbm(u, v, 32, 3, 701);
      const macro = tileFbm(u, v, 6, 3, 743);
      const stubble = tileNoise(u * 2, v * 0.5, 48, 787);
      const pebble = tileNoise(u, v, 64, 823);

      let r = 0.84, g = 0.82, b = 0.76;
      const soilMix = clamp01((macro - 0.32) * 2.2);
      r *= 0.74 + soilMix * 0.34;
      g *= 0.72 + soilMix * 0.35;
      b *= 0.68 + soilMix * 0.32;

      const clodDelta = (clod - 0.5) * 0.36;
      r += clodDelta * 0.62;
      g += clodDelta * 0.60;
      b += clodDelta * 0.48;

      let h = 0.48 + (clod - 0.5) * 0.48 + (macro - 0.5) * 0.24;
      let rough = 0.90 - (1 - soilMix) * 0.28;

      if (stubble > 0.74 && macro > 0.42) {
        const sk = (stubble - 0.74) * 3.2;
        r = r * (1 - sk * 0.45) + 0.98 * sk * 0.45;
        g = g * (1 - sk * 0.45) + 0.90 * sk * 0.45;
        b = b * (1 - sk * 0.45) + 0.62 * sk * 0.45;
        h += sk * 0.14;
        rough = 0.94;
      }
      if (pebble > 0.96) {
        r *= 0.85; g *= 0.84; b *= 0.82;
        h += 0.18;
      }

      const idx = (row + x) * 4;
      soilAlbedo[idx]     = clampByte(r * 255);
      soilAlbedo[idx + 1] = clampByte(g * 255);
      soilAlbedo[idx + 2] = clampByte(b * 255);
      soilAlbedo[idx + 3] = 255;
      hBuf[row + x] = h;
      rBuf[row + x] = rough;
    }
  }
  const soilNorm = bakeNormalTile512(T, hBuf, rBuf, 4.8);

  return {
    size: T,
    armor: { albedo: armorAlbedo, norm: armorNorm },
    concrete: { albedo: concreteAlbedo, norm: concreteNorm },
    asphalt: { albedo: asphaltAlbedo, norm: asphaltNorm },
    soil: { albedo: soilAlbedo, norm: soilNorm }
  };
}

/**
 * Generate 512x512 Alpha-Cutout Realistic Frontline Tree & Branch Cards Atlas (2x2 quadrants)
 * via clean offscreen Canvas2D drawing (ZERO getImageData/putImageData/ctx.filter/shadowBlur!):
 *   (0,0): Battered autumn Donbas poplar/birch canopy (sparse olive-brown leaf clusters & gnarled twigs)
 *   (1,0): Scorched frontline pine boughs (muted dark pine needles & broken limbs)
 *   (0,1): Artillery-splintered dead/burnt snag tree (dark charred branches, minimal dead leaves)
 *   (1,1): Muddy riverbank reeds & tangled dry brushwood
 */
function buildFoliageAtlasCanvas() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, 512, 512);

  let seed = 4242;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const drawBranch = (x0, y0, len, ang, width, depth, leafPalette, leafDensity) => {
    const x1 = x0 + Math.cos(ang) * len;
    const y1 = y0 + Math.sin(ang) * len;
    ctx.strokeStyle = depth > 2 ? '#231f1b' : '#2d2822';
    ctx.lineWidth = Math.max(1.2, width);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();

    if (depth <= 2 && leafPalette.length > 0) {
      const count = Math.floor(leafDensity * (3 - depth));
      for (let i = 0; i < count; i++) {
        const t = 0.25 + rnd() * 0.85;
        const lx = x0 + (x1 - x0) * t + (rnd() - 0.5) * 26;
        const ly = y0 + (y1 - y0) * t + (rnd() - 0.5) * 22;
        const rx = 5 + rnd() * 11;
        const ry = 3 + rnd() * 6;
        ctx.fillStyle = leafPalette[Math.floor(rnd() * leafPalette.length)];
        ctx.beginPath();
        ctx.ellipse(lx, ly, rx, ry, rnd() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (depth <= 0) return;
    const forks = depth === 3 ? 3 : 2;
    for (let f = 0; f < forks; f++) {
      const spread = (f - (forks - 1) * 0.5) * (0.58 + rnd() * 0.26) + (rnd() - 0.5) * 0.22;
      drawBranch(x1, y1, len * (0.64 + rnd() * 0.14), ang + spread, width * 0.64, depth - 1, leafPalette, leafDensity);
    }
  };

  // Q0 (0,0): Sparse olive-brown battered deciduous frontline tree
  ctx.save();
  ctx.beginPath(); ctx.rect(4, 4, 248, 248); ctx.clip();
  drawBranch(128, 250, 74, -Math.PI * 0.5, 11, 3, ['#3a3e28', '#4a462b', '#2e3322', '#5b4d30', '#25291c'], 10);
  ctx.restore();

  // Q1 (256,0): Weathered dark steppe pine / windbreak boughs
  ctx.save();
  ctx.beginPath(); ctx.rect(260, 4, 248, 248); ctx.clip();
  ctx.strokeStyle = '#251e18';
  ctx.lineWidth = 10;
  ctx.beginPath(); ctx.moveTo(384, 252); ctx.lineTo(384, 34); ctx.stroke();
  const pineCols = ['#222b1e', '#2b3423', '#1c2319', '#383a27', '#2f2d20'];
  for (let tier = 0; tier < 11; tier++) {
    const ty = 44 + tier * 17;
    const span = 18 + (tier / 10) * 86;
    for (const side of [-1, 1]) {
      const bx = 384 + side * span * (0.75 + rnd() * 0.35);
      const by = ty + 8 + rnd() * 12;
      ctx.strokeStyle = '#27211b';
      ctx.lineWidth = Math.max(1.5, 4.5 - (10 - tier) * 0.25);
      ctx.beginPath(); ctx.moveTo(384, ty); ctx.lineTo(bx, by); ctx.stroke();
      for (let k = 0; k < 14; k++) {
        const u = 0.15 + rnd() * 0.9;
        const nx = 384 + (bx - 384) * u + (rnd() - 0.5) * 18;
        const ny = ty + (by - ty) * u + (rnd() - 0.5) * 14;
        ctx.fillStyle = pineCols[Math.floor(rnd() * pineCols.length)];
        ctx.beginPath();
        ctx.ellipse(nx, ny, 7 + rnd() * 9, 3 + rnd() * 4, (rnd() - 0.5) * 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();

  // Q2 (0,256): Artillery-splintered burnt snag tree (charred bare branches, dark wartime silhouette!)
  ctx.save();
  ctx.beginPath(); ctx.rect(4, 260, 248, 248); ctx.clip();
  drawBranch(128, 506, 82, -Math.PI * 0.5 + 0.08, 12, 3, ['#362d24', '#26211d'], 2);
  ctx.restore();

  // Q3 (256,256): Riverbank dry brown-olive brushwood & reeds cluster
  ctx.save();
  ctx.beginPath(); ctx.rect(260, 260, 248, 248); ctx.clip();
  const reedCols = ['#4d452c', '#3c3a25', '#5e5234', '#2e2d1e', '#6a5b3b'];
  for (let i = 0; i < 48; i++) {
    const rx = 285 + rnd() * 198;
    const h = 70 + rnd() * 150;
    const bend = (rnd() - 0.5) * 48;
    ctx.strokeStyle = reedCols[Math.floor(rnd() * reedCols.length)];
    ctx.lineWidth = 2 + rnd() * 2.5;
    ctx.beginPath();
    ctx.moveTo(rx, 508);
    ctx.quadraticCurveTo(rx + bend * 0.5, 508 - h * 0.55, rx + bend, 508 - h);
    ctx.stroke();
    if (i % 4 === 0) {
      // Cattail head
      ctx.fillStyle = '#332419';
      ctx.beginPath();
      ctx.ellipse(rx + bend * 0.88, 508 - h * 0.86, 4, 11, bend * 0.008, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  return c;
}

/**
 * Generate 512x512 RGBA Soft GPU Billboard VFX Sprite Atlas (2x2 quadrants, pure Uint8Array!):
 *   Q0 (0,   0): Billowing oily soot smoke puff (organic ragged fBm alpha, ZERO spheres!)
 *   Q1 (256, 0): Ragged incandescent fireball / explosion flame burst (additive)
 *   Q2 (0, 256): Sharp star-cross muzzle flash & shock glare (additive)
 *   Q3 (256,256): Stretched glowing ricochet spark / flying dirt clod silhouette
 */
function buildVfxAtlas512() {
  const S = 512;
  const Q = 256;
  const data = new Uint8Array(S * S * 4);

  // Q0 (0, 0): Organic Ragged Billowing Smoke Puff
  for (let y = 0; y < Q; y++) {
    const ny = (y / (Q - 1)) * 2 - 1;
    for (let x = 0; x < Q; x++) {
      const nx = (x / (Q - 1)) * 2 - 1;
      const dist = Math.hypot(nx, ny);
      const u = x / Q, v = y / Q;
      const n1 = tileFbm(u, v, 5, 4, 911);
      const n2 = tileFbm(u, v, 12, 3, 947);
      const edge = dist + (n1 - 0.5) * 0.44 + (n2 - 0.5) * 0.18;
      const a = clamp01(1.0 - Math.max(0, (edge - 0.20) / 0.62));
      const softA = a * a * (3 - 2 * a);
      // Strict circular radial alpha fadeout well before quad border so decals & puffs NEVER show square edges
      const radFade = clamp01(1.0 - Math.max(0, (dist - 0.34) / 0.56));
      const cleanA = softA * radFade * radFade;
      // Subtle top-lit volumetric shading baked into the smoke sprite so puffs look 3D!
      const shade = clamp01(0.62 - ny * 0.22 + (n1 - 0.45) * 0.42);
      const idx = (y * S + x) * 4;
      data[idx]     = clampByte(shade * 255);
      data[idx + 1] = clampByte(shade * 252);
      data[idx + 2] = clampByte(shade * 248);
      data[idx + 3] = clampByte(cleanA * 245);
    }
  }

  // Q1 (256, 0): Ragged Incandescent Explosion Fireball (Hot white core -> fiery orange ragged tongues)
  for (let y = 0; y < Q; y++) {
    const ny = (y / (Q - 1)) * 2 - 1;
    for (let x = 0; x < Q; x++) {
      const nx = (x / (Q - 1)) * 2 - 1;
      const dist = Math.hypot(nx, ny);
      const ang = Math.atan2(ny, nx);
      const tongue = Math.sin(ang * 7 + dist * 4) * 0.12 + Math.cos(ang * 11 - dist * 6) * 0.08;
      const turb = tileFbm(x / Q, y / Q, 7, 3, 977);
      const d = dist + (turb - 0.5) * 0.46 + tongue;
      const core = clamp01(1.0 - d / 0.88);
      const a = Math.pow(core, 1.45);
      const r = clamp01(core * 2.2);
      const g = clamp01(Math.pow(core, 1.35) * 1.45);
      const b = clamp01(Math.pow(core, 2.8) * 1.15);
      const idx = (y * S + Q + x) * 4;
      data[idx]     = clampByte(r * 255);
      data[idx + 1] = clampByte(g * 255);
      data[idx + 2] = clampByte(b * 255);
      data[idx + 3] = clampByte(a * 255);
    }
  }

  // Q2 (0, 256): Sharp Cross-Star Muzzle Flash + Powder Gas Ring
  for (let y = 0; y < Q; y++) {
    const ny = (y / (Q - 1)) * 2 - 1;
    for (let x = 0; x < Q; x++) {
      const nx = (x / (Q - 1)) * 2 - 1;
      const dist = Math.hypot(nx, ny);
      const core = Math.exp(-dist * dist * 16.0);
      const rayH = Math.exp(-Math.abs(ny) * 18.0) * Math.exp(-Math.abs(nx) * 2.6);
      const rayV = Math.exp(-Math.abs(nx) * 18.0) * Math.exp(-Math.abs(ny) * 2.6);
      const rayD1 = Math.exp(-Math.abs(nx - ny) * 20.0) * Math.exp(-dist * 3.8) * 0.55;
      const rayD2 = Math.exp(-Math.abs(nx + ny) * 20.0) * Math.exp(-dist * 3.8) * 0.55;
      const ring = Math.exp(-Math.pow((dist - 0.52) * 8.5, 2)) * 0.32;
      const inten = clamp01(core * 1.4 + rayH * 0.95 + rayV * 0.95 + rayD1 + rayD2 + ring);
      const r = clamp01(inten * 1.35);
      const g = clamp01(Math.pow(inten, 1.25) * 1.15);
      const b = clamp01(Math.pow(inten, 2.2) * 0.95);
      const idx = ((Q + y) * S + x) * 4;
      data[idx]     = clampByte(r * 255);
      data[idx + 1] = clampByte(g * 255);
      data[idx + 2] = clampByte(b * 255);
      data[idx + 3] = clampByte(inten * 255);
    }
  }

  // Q3 (256, 256): Stretched Incandescent Spark / Tracer Streak & Dirt Clod Silhouette
  for (let y = 0; y < Q; y++) {
    const ny = (y / (Q - 1)) * 2 - 1;
    for (let x = 0; x < Q; x++) {
      const nx = (x / (Q - 1)) * 2 - 1;
      // Sharp tapered glowing streak along X axis
      const sx = Math.abs(nx);
      const sy = Math.abs(ny) / Math.max(0.12, 1.0 - sx * 0.72);
      const g = Math.exp(-sy * sy * 22.0) * clamp01(1.0 - sx * 1.04);
      const idx = ((Q + y) * S + Q + x) * 4;
      data[idx]     = clampByte(clamp01(g * 1.4) * 255);
      data[idx + 1] = clampByte(clamp01(Math.pow(g, 1.15) * 1.2) * 255);
      data[idx + 2] = clampByte(clamp01(Math.pow(g, 1.8) * 1.0) * 255);
      data[idx + 3] = clampByte(clamp01(g * 1.15) * 255);
    }
  }

  return { size: S, data };
}

function uploadRgbaTexture(gl, size, pixels, repeat = true, mipmap = true) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
  if (mipmap) {
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic')
      || gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic')
      || gl.getExtension('MOZ_EXT_texture_filter_anisotropic');
    if (aniso) {
      const maxA = Math.min(16, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 8);
      gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, maxA);
    }
  } else {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  }
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return tex;
}

function uploadCanvasTexture(gl, canvas) {
  if (!canvas) return null;
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  const anisoC = gl.getExtension('EXT_texture_filter_anisotropic')
    || gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic')
    || gl.getExtension('MOZ_EXT_texture_filter_anisotropic');
  if (anisoC) {
    const maxAC = Math.min(16, gl.getParameter(anisoC.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 8);
    gl.texParameterf(gl.TEXTURE_2D, anisoC.TEXTURE_MAX_ANISOTROPY_EXT, maxAC);
  }
  gl.bindTexture(gl.TEXTURE_2D, null);
  return tex;
}

// Module-level cached pixel arrays so multiple contexts (Main 3D + Title Diorama) reuse CPU baking instantly!
let _cachedMatAtlas = null;
let _cachedVfxAtlas = null;
let _cachedFoliageCanvas = null;

export class TextureSuite3D {
  constructor(gl) {
    this.gl = gl;
    if (!_cachedMatAtlas) _cachedMatAtlas = buildMaterialTextures512();
    if (!_cachedVfxAtlas) _cachedVfxAtlas = buildVfxAtlas512();
    if (!_cachedFoliageCanvas) _cachedFoliageCanvas = buildFoliageAtlasCanvas();

    const sz = _cachedMatAtlas.size;
    this.armorTex    = uploadRgbaTexture(gl, sz, _cachedMatAtlas.armor.albedo, true, true);
    this.armorNorm   = uploadRgbaTexture(gl, sz, _cachedMatAtlas.armor.norm, true, true);
    this.concreteTex = uploadRgbaTexture(gl, sz, _cachedMatAtlas.concrete.albedo, true, true);
    this.concreteNorm= uploadRgbaTexture(gl, sz, _cachedMatAtlas.concrete.norm, true, true);
    this.asphaltTex  = uploadRgbaTexture(gl, sz, _cachedMatAtlas.asphalt.albedo, true, true);
    this.asphaltNorm = uploadRgbaTexture(gl, sz, _cachedMatAtlas.asphalt.norm, true, true);
    this.soilTex     = uploadRgbaTexture(gl, sz, _cachedMatAtlas.soil.albedo, true, true);
    this.soilNorm    = uploadRgbaTexture(gl, sz, _cachedMatAtlas.soil.norm, true, true);
    this.vfxAtlas    = uploadRgbaTexture(gl, _cachedVfxAtlas.size, _cachedVfxAtlas.data, false, false);
    this.foliageAtlas= uploadCanvasTexture(gl, _cachedFoliageCanvas);
  }

  dispose() {
    const gl = this.gl;
    if (!gl) return;
    const list = [
      'armorTex', 'armorNorm', 'concreteTex', 'concreteNorm',
      'asphaltTex', 'asphaltNorm', 'soilTex', 'soilNorm',
      'vfxAtlas', 'foliageAtlas'
    ];
    for (const k of list) {
      if (this[k]) {
        gl.deleteTexture(this[k]);
        this[k] = null;
      }
    }
  }
}
