// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Large 2.5D Armor & Strongpoint Impact Cutaway
// Real-angle munition strike, flying ERA bricks / road wheels / sandbags /
// snapped antenna masts, molten-edge armor breach & live X-Ray Battleships HUD.
// ZERO ctx.filter, ZERO shadowBlur, ZERO getImageData/putImageData (< 1.2ms).
// ═══════════════════════════════════════════════════════════════════════

import { UNIT_TYPES } from '../core/config.js?v=6fe11027e5cb';
import { t } from '../i18n.js?v=6fe11027e5cb';
import {
  NODE_DAMAGED,
  NODE_DESTROYED,
  drawDamageSilhouetteDiagram
} from './damageModel.js?v=6fe11027e5cb';
import { soundEngine } from './sound.js?v=6fe11027e5cb';
import { webglStrikeEngine } from './webglStrikeEngine.js?v=6fe11027e5cb';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function drawIsoBox(ctx, ox, oy, lenSW, lenSE, h, cols) {
  const swX = -lenSW;
  const swY = -lenSW * 0.5;
  const seX = lenSE;
  const seY = -lenSE * 0.5;
  const pB = [ox, oy];
  const pL = [ox + swX, oy + swY];
  const pR = [ox + seX, oy + seY];
  const pT = [ox + swX + seX, oy + swY + seY];

  ctx.fillStyle = cols.top;
  ctx.beginPath();
  ctx.moveTo(pB[0], pB[1] - h);
  ctx.lineTo(pL[0], pL[1] - h);
  ctx.lineTo(pT[0], pT[1] - h);
  ctx.lineTo(pR[0], pR[1] - h);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = cols.left;
  ctx.beginPath();
  ctx.moveTo(pL[0], pL[1] - h);
  ctx.lineTo(pB[0], pB[1] - h);
  ctx.lineTo(pB[0], pB[1]);
  ctx.lineTo(pL[0], pL[1]);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = cols.right;
  ctx.beginPath();
  ctx.moveTo(pB[0], pB[1] - h);
  ctx.lineTo(pR[0], pR[1] - h);
  ctx.lineTo(pR[0], pR[1]);
  ctx.lineTo(pB[0], pB[1]);
  ctx.closePath();
  ctx.fill();

  if (cols.outline) {
    ctx.strokeStyle = cols.outline;
    ctx.lineWidth = cols.lw || 1.4;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pL[0], pL[1] - h);
    ctx.lineTo(pL[0], pL[1]);
    ctx.lineTo(pB[0], pB[1]);
    ctx.lineTo(pR[0], pR[1]);
    ctx.lineTo(pR[0], pR[1] - h);
    ctx.lineTo(pT[0], pT[1] - h);
    ctx.closePath();
    ctx.stroke();
  }
  return { pB, pL, pR, pT };
}

function getCutawayPalette(faction) {
  if (faction === 'red') {
    return {
      top: '#6e5645',
      left: '#574336',
      right: '#382a21',
      turretTop: '#7b604e',
      turretLeft: '#614b3c',
      turretRight: '#3f3026',
      era: '#4f3e32',
      eraHi: '#967c66',
      iff: '#ef4444',
      iffHi: '#fecaca',
      outline: '#0d1012'
    };
  }
  return {
    top: '#5c754f',
    left: '#485d3d',
    right: '#2e3e27',
    turretTop: '#69855a',
    turretLeft: '#526946',
    turretRight: '#35462d',
    era: '#445939',
    eraHi: '#85a373',
    iff: '#38bdf8',
    iffHi: '#e0f2fe',
    outline: '#0b100e'
  };
}

/**
 * Resolve exact anchor coordinates of the 4 physical zones inside the large 2.5D hull scene
 * (scene origin is center of the 310x208 left cutaway stage).
 */
function getImpactAnchor(archetype, sectorIdx, side) {
  if (archetype === 'vehicle') {
    if (sectorIdx === 0) return { x: -46, y: 12, inX: -145, inY: -45 }; // Front glacis / VLD
    if (sectorIdx === 1) {
      return side === 'left'
        ? { x: -8, y: 24, inX: -135, inY: -55 } // Left flank / tracks
        : { x: 24, y: 16, inX: 138, inY: -52 }; // Right flank / ERA skirt
    }
    if (sectorIdx === 2) return { x: -6, y: -26, inX: 35, inY: -102 }; // Turret roof / optics
    return { x: 46, y: -8, inX: 142, inY: -78 }; // Rear MTO / engine deck
  }
  // Strongpoint / dugout anchors
  if (sectorIdx === 0) return { x: -24, y: 28, inX: -138, inY: -42 }; // Sandbag parapet
  if (sectorIdx === 1) return { x: 42, y: -30, inX: 135, inY: -92 }; // Comms mast / gun
  if (sectorIdx === 2) return { x: -4, y: -10, inX: 28, inY: -104 }; // Dugout timber shelter
  return { x: 48, y: 16, inX: 142, inY: -48 }; // Field ammo crates / generator
}

function buildDebrisPool(report, anchor, rng) {
  const debris = [];
  const isVeh = report.archetype === 'vehicle';
  const sec = report.sectorIdx;

  // 1. Structural large physical fragments tailored to the hit subsystem!
  if (isVeh) {
    if (sec === 0 || sec === 1) {
      // Flying ERA reactive armor bricks ("сбитые кирпичики ДЗ")
      for (let i = 0; i < 9; i++) {
        const ang = -Math.PI * 0.85 + rng() * Math.PI * 0.95;
        const spd = 48 + rng() * 96;
        debris.push({
          kind: 'era',
          x: anchor.x + (rng() - 0.5) * 16,
          y: anchor.y + (rng() - 0.5) * 10,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 38,
          rot: rng() * 6.28,
          vrot: (rng() - 0.5) * 14,
          w: 7 + rng() * 4,
          h: 4.5 + rng() * 2.5
        });
      }
      // Torn steel side-skirt plate ("кусок бортового экрана")
      debris.push({
        kind: 'skirt',
        x: anchor.x,
        y: anchor.y + 4,
        vx: (sec === 1 ? 58 : -54) + (rng() - 0.5) * 24,
        vy: -76 - rng() * 28,
        rot: 0,
        vrot: (rng() > 0.5 ? 1 : -1) * 7.5,
        w: 19,
        h: 8
      });
      // Detached bouncing road wheel ("отлетающий каток") when flank/tracks hit
      if (sec === 1) {
        debris.push({
          kind: 'wheel',
          x: anchor.x + 6,
          y: anchor.y + 16,
          vx: 52 + rng() * 34,
          vy: -62 - rng() * 22,
          rot: 0,
          vrot: 11,
          r: 8.5
        });
      }
    } else if (sec === 2) {
      // Blown turret hatch + optic glass shards + ERA blocks
      debris.push({
        kind: 'hatch',
        x: anchor.x,
        y: anchor.y - 4,
        vx: (rng() - 0.5) * 65,
        vy: -115 - rng() * 30,
        rot: 0,
        vrot: 9.5,
        w: 14,
        h: 5
      });
      for (let i = 0; i < 7; i++) {
        const ang = -Math.PI * 0.95 + rng() * Math.PI * 0.9;
        const spd = 46 + rng() * 90;
        debris.push({
          kind: 'era',
          x: anchor.x + (rng() - 0.5) * 12,
          y: anchor.y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 45,
          rot: rng() * 6.28,
          vrot: (rng() - 0.5) * 16,
          w: 6.5,
          h: 4.5
        });
      }
    } else {
      // Rear MTO louver slats & shattered fuel drum chunks
      for (let i = 0; i < 8; i++) {
        const ang = -Math.PI * 0.8 + rng() * Math.PI * 0.7;
        const spd = 55 + rng() * 88;
        debris.push({
          kind: 'metal',
          x: anchor.x + (rng() - 0.5) * 12,
          y: anchor.y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 52,
          rot: rng() * 6.28,
          vrot: (rng() - 0.5) * 15,
          w: 9,
          h: 3.5
        });
      }
    }
  } else {
    // Strongpoint physical destruction: torn sandbags ("рваные мешки") & splintered timber logs ("доски наката")
    for (let i = 0; i < 8; i++) {
      const ang = -Math.PI * 0.9 + rng() * Math.PI * 0.8;
      const spd = 44 + rng() * 86;
      debris.push({
        kind: i % 2 === 0 ? 'sandbag' : 'plank',
        x: anchor.x + (rng() - 0.5) * 20,
        y: anchor.y + (rng() - 0.5) * 10,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 48,
        rot: rng() * 6.28,
        vrot: (rng() - 0.5) * 13,
        w: i % 2 === 0 ? 11 : 17,
        h: i % 2 === 0 ? 6 : 3.5
      });
    }
  }

  // 2. Incandescent molten armor sparks ("сноп искр")
  const sparkCount = report.killed ? 34 : 24;
  for (let i = 0; i < sparkCount; i++) {
    const ang = rng() * Math.PI * 2;
    const spd = 55 + rng() * 145;
    debris.push({
      kind: 'spark',
      x: anchor.x,
      y: anchor.y,
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd * 0.78 - 55,
      size: 1.8 + rng() * 2.4,
      hot: rng() > 0.35
    });
  }

  // 3. Billowing dark smoke puffs
  for (let i = 0; i < 9; i++) {
    debris.push({
      kind: 'smoke',
      x: anchor.x + (rng() - 0.5) * 16,
      y: anchor.y + (rng() - 0.5) * 8,
      vx: (rng() - 0.5) * 24 + 14,
      vy: -24 - rng() * 34,
      r: 8 + rng() * 12,
      delay: rng() * 0.18
    });
  }

  return debris;
}

/**
 * Draw jagged black penetration breach hole with incandescent orange molten steel edges.
 */
function drawMoltenBreach(ctx, x, y, radius, heatAlpha, seed = 1) {
  const rng = makeRng(seed * 733 + 19);
  ctx.save();
  ctx.translate(x, y);

  // Outer soot halo
  ctx.fillStyle = 'rgba(8, 7, 6, 0.72)';
  ctx.beginPath();
  ctx.ellipse(0, 0, radius * 1.55, radius * 1.08, -0.25, 0, Math.PI * 2);
  ctx.fill();

  // Jagged black hole polygon
  const pts = [];
  const count = 11;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const r = radius * (0.68 + rng() * 0.5);
    pts.push([Math.cos(a) * r, Math.sin(a) * r * 0.72]);
  }

  ctx.beginPath();
  pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
  ctx.closePath();

  // Glowing incandescent orange rim ("раскалённые оранжевые края")
  ctx.strokeStyle = `rgba(249, 115, 22, ${clamp(0.45 + heatAlpha * 0.55, 0.3, 1).toFixed(2)})`;
  ctx.lineWidth = 3.2;
  ctx.stroke();

  ctx.strokeStyle = `rgba(254, 240, 138, ${clamp(heatAlpha * 0.95, 0.15, 0.95).toFixed(2)})`;
  ctx.lineWidth = 1.3;
  ctx.stroke();

  ctx.fillStyle = '#090707';
  ctx.fill();

  // Molten interior glow embers
  if (heatAlpha > 0.1) {
    ctx.fillStyle = `rgba(251, 146, 60, ${(heatAlpha * 0.75).toFixed(2)})`;
    ctx.beginPath();
    ctx.ellipse(-radius * 0.18, radius * 0.1, radius * 0.34, radius * 0.22, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawIncomingMunition(ctx, report, x, y, vx, vy, timeSec) {
  const ang = Math.atan2(vy, vx);
  ctx.save();
  ctx.translate(x, y);

  if (report.attackerSprite === 'fpv' || report.attackerSprite === 'fpv_fiber' || report.attackerSprite === 'aid') {
    const isFiber = report.attackerSprite === 'fpv_fiber';
    ctx.rotate(ang * 0.28);
    // Optical fiber tether trailing back
    if (isFiber) {
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.85)';
      ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-vx * 0.35, -vy * 0.35); ctx.stroke();
    }
    // Carbon quadcopter X-frame + PG-7 shaped-charge warhead
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(-12, -6); ctx.lineTo(12, 6);
    ctx.moveTo(-12, 6); ctx.lineTo(12, -6);
    ctx.stroke();
    ctx.fillStyle = isFiber ? '#38bdf8' : '#334155';
    ctx.fillRect(-7, -3.5, 14, 7);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(-5, 3.2, 11, 4.2);
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(6, 4.0, 3.5, 2.4);
    ctx.strokeStyle = 'rgba(241, 245, 249, 0.88)';
    ctx.lineWidth = 1.3;
    const rot = timeSec * 28;
    for (const [rx, ry] of [[-12, -6], [12, -6], [-12, 6], [12, 6]]) {
      ctx.beginPath(); ctx.arc(rx, ry, 4.6, rot, rot + 2.8); ctx.stroke();
    }
  } else if (report.attackerSprite === 'bmb' || report.attackerSprite === 'mor') {
    // Diving finned mortar shell
    ctx.rotate(ang);
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.ellipse(3, 0, 8, 3.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(-9, -4.5, 5, 9);
    ctx.strokeStyle = '#111827'; ctx.lineWidth = 1.0; ctx.strokeRect(-9, -4.5, 5, 9);
  } else {
    // Streaking ATGM / tank APFSDS / rocket with bright plasma trail
    ctx.rotate(ang);
    ctx.strokeStyle = 'rgba(251, 146, 60, 0.72)';
    ctx.lineWidth = 5.5;
    ctx.beginPath(); ctx.moveTo(-34, 0); ctx.lineTo(2, 0); ctx.stroke();
    ctx.strokeStyle = '#fef9c3';
    ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.moveTo(-22, 0); ctx.lineTo(8, 0); ctx.stroke();
    ctx.fillStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.moveTo(12, 0); ctx.lineTo(-4, -3.2); ctx.lineTo(-4, 3.2);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

export class ImpactCutawayController {
  constructor() {
    this._wrap = null;
    this._canvas = null;
    this._ctx = null;
    this._titleEl = null;
    this._skipEl = null;
    this._active = null;
    this._bound = false;
  }

  _bindDom() {
    if (typeof document === 'undefined') return false;
    if (!this._wrap) {
      this._wrap = document.getElementById('impact-cutaway-wrap');
      this._canvas = document.getElementById('impact-cutaway-canvas');
      this._ctx = this._canvas ? this._canvas.getContext('2d') : null;
      this._titleEl = document.getElementById('impact-cutaway-title');
      this._skipEl = document.getElementById('impact-cutaway-skip');
    }
    if (this._wrap && !this._bound) {
      this._bound = true;
      this._wrap.addEventListener('click', (e) => {
        e.stopPropagation();
        this.dismiss();
      });
    }
    return Boolean(this._wrap && this._ctx);
  }

  isActive() {
    return Boolean(this._active);
  }

  dismiss() {
    if (this._active) {
      soundEngine.stopCamAudio();
      webglStrikeEngine.sleep();
    }
    this._active = null;
    if (this._wrap) {
      this._wrap.classList.add('hidden');
      this._wrap.classList.remove('ic-kill');
    }
  }

  /**
   * Launch a dramatic 2.5D Armor/Strongpoint Destruction Cutaway (~1.15s, ~1.4s on kill).
   */
  trigger(report, lang = 'ru') {
    // RC4.2: Globally disabled top-right impactCutaway PiP inset for ALL units (keep clean 3D map VFX + damage numbers)
    this.dismiss();
    return;
    if (!report) return;
    if (!this._bindDom()) return;

    const anchor = getImpactAnchor(report.archetype, report.sectorIdx, report.side);
    const seed = (report.targetUid || 1) * 977 + report.sectorIdx * 131 + (report.damage || 17) * 19;
    const rng = makeRng(seed);
    const debris = buildDebrisPool(report, anchor, rng);
    const duration = report.killed ? 1750 : 1450;
    const def = UNIT_TYPES[report.targetTypeId];

    // Pre-existing sector state BEFORE this strike (so earlier hits stay visibly scarred)
    const beforeSectors = [...report.sectors];
    beforeSectors[report.sectorIdx] = report.prevState;

    this._active = {
      report,
      lang,
      anchor,
      debris,
      seed,
      beforeSectors,
      targetName: def ? t(lang, def.nameKey) : report.targetTypeId,
      breachSfxPlayed: false,
      elapsed: 0,
      duration
    };

    if (this._titleEl) {
      this._titleEl.textContent = `${t(lang, 'dmg.cutaway_title')} • ${this._active.targetName.toUpperCase()}`;
    }
    if (this._skipEl) {
      this._skipEl.textContent = t(lang, 'dmg.cutaway_skip');
    }
    this._wrap.classList.remove('hidden');
    this._wrap.classList.toggle('ic-kill', Boolean(report.killed));
  }

  updateAndRender(dtMs, timeSec) {
    if (!this._active || !this._ctx || !this._canvas) return;
    const st = this._active;
    st.elapsed += dtMs;
    if (st.elapsed >= st.duration) {
      this.dismiss();
      return;
    }

    const ctx = this._ctx;
    const W = this._canvas.width || 490;
    const H = this._canvas.height || 204;
    const p = clamp(st.elapsed / st.duration, 0, 1);
    const impactP = 0.24;
    const postP = p > impactP ? clamp((p - impactP) / (1 - impactP), 0, 1) : 0;
    const impacted = p >= impactP;
    if (impacted && !st.breachSfxPlayed) {
      st.breachSfxPlayed = true;
      soundEngine.playImpactBreach(st.report);
    }
    const rep = st.report;
    const pal = getCutawayPalette(rep.targetFaction);
    const leftW = 308;

    ctx.save();
    ctx.clearRect(0, 0, W, H);

    // ── LEFT STAGE (308×204): True 3D WebGL Cutaway (with automatic 2D Canvas fallback) ──
    const rendered3d = webglStrikeEngine.renderImpactCutaway(
      ctx,
      0,
      0,
      leftW,
      H,
      { ...rep, sectorsAfter: rep.sectors, hitSeq: st.seed },
      p,
      timeSec
    );

    if (rendered3d) {
      // Crisp tactical 3D HUD corner brackets + WebGL telemetry tag
      ctx.save();
      ctx.strokeStyle = rep.killed ? 'rgba(239, 68, 68, 0.55)' : 'rgba(251, 191, 36, 0.48)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(8, 22); ctx.lineTo(8, 8); ctx.lineTo(22, 8);
      ctx.moveTo(leftW - 22, 8); ctx.lineTo(leftW - 8, 8); ctx.lineTo(leftW - 8, 22);
      ctx.moveTo(8, H - 22); ctx.lineTo(8, H - 8); ctx.lineTo(22, H - 8);
      ctx.moveTo(leftW - 22, H - 8); ctx.lineTo(leftW - 8, H - 8); ctx.lineTo(leftW - 8, H - 22);
      ctx.stroke();

      ctx.fillStyle = 'rgba(8, 13, 21, 0.78)';
      ctx.fillRect(10, 10, 62, 14);
      ctx.fillStyle = '#38bdf8';
      ctx.font = 'bold 8.5px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('3D WebGL', 15, 20);

      // Brief impact flash pulse right at detonation
      if (impacted && postP < 0.16) {
        const fp = 1 - postP / 0.16;
        ctx.fillStyle = `rgba(255, 232, 165, ${(fp * 0.42).toFixed(2)})`;
        ctx.fillRect(0, 0, leftW, H);
      }
      ctx.restore();
    } else {
      // ── Dark Armored Military Cutaway Backdrop (2D Fallback) ──
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#0d131a');
      bg.addColorStop(0.6, '#141a21');
      bg.addColorStop(1, '#1d1c19');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, leftW, H);

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
      ctx.lineWidth = 0.8;
      for (let i = -3; i <= 4; i++) {
        ctx.beginPath();
        ctx.moveTo(0, 118 + i * 24);
        ctx.lineTo(leftW, 42 + i * 24);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, 42 + i * 24);
        ctx.lineTo(leftW, 118 + i * 24);
        ctx.stroke();
      }

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, leftW, H);
      ctx.clip();

      let shakeX = 0;
      let shakeY = 0;
      if (impacted && postP < 0.35) {
        const mag = (1 - postP / 0.35) * (rep.killed ? 7.5 : 4.8);
        shakeX = Math.sin(st.elapsed * 0.095) * mag;
        shakeY = Math.cos(st.elapsed * 0.12) * mag * 0.7;
      }

      const cx = leftW * 0.5 + shakeX;
      const cy = H * 0.58 + shakeY;
      ctx.translate(cx, cy);

      ctx.fillStyle = 'rgba(4, 6, 9, 0.62)';
      ctx.beginPath();
      ctx.ellipse(4, 34, 88, 34, 0, 0, Math.PI * 2);
      ctx.fill();

      const activeSectors = impacted ? rep.sectors : st.beforeSectors;
      if (rep.archetype === 'vehicle') {
        this._drawLargeVehicle25D(ctx, rep, pal, activeSectors, impacted, postP);
      } else {
        this._drawLargeStrongpoint25D(ctx, rep, pal, activeSectors, impacted, postP);
      }

      if (!impacted) {
        const flyP = clamp(p / impactP, 0, 1);
        const mx = st.anchor.inX + (st.anchor.x - st.anchor.inX) * flyP;
        const my = st.anchor.inY + (st.anchor.y - st.anchor.inY) * flyP;
        drawIncomingMunition(
          ctx,
          rep,
          mx,
          my,
          st.anchor.x - st.anchor.inX,
          st.anchor.y - st.anchor.inY,
          timeSec
        );
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
        ctx.lineWidth = 1.0;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(mx, my);
        ctx.lineTo(st.anchor.x, st.anchor.y);
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        const heatAlpha = clamp(1.15 - postP * 0.65, 0.28, 1);
        const breachR = rep.killed ? 19 : 13.5;
        drawMoltenBreach(ctx, st.anchor.x, st.anchor.y, breachR, heatAlpha, st.seed);

        const tPost = postP * ((st.duration * (1 - impactP)) * 0.001);
        this._drawDebrisPhysics(ctx, st.debris, pal, tPost, postP);

        if (postP < 0.24) {
          const fp = 1 - postP / 0.24;
          ctx.save();
          ctx.translate(st.anchor.x, st.anchor.y);
          const flashGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, 28 * (0.7 + fp * 0.45));
          flashGrad.addColorStop(0, `rgba(255, 245, 210, ${(fp * 0.72).toFixed(2)})`);
          flashGrad.addColorStop(0.55, `rgba(249, 115, 22, ${(fp * 0.32).toFixed(2)})`);
          flashGrad.addColorStop(1, 'rgba(249, 115, 22, 0)');
          ctx.fillStyle = flashGrad;
          ctx.beginPath();
          ctx.arc(0, 0, 28 * (0.7 + fp * 0.45), 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        if (rep.killed && postP > 0.14) {
          const kp = clamp((postP - 0.14) / 0.86, 0, 1);
          const fireH = 32 + Math.sin(kp * Math.PI) * 58;
          ctx.fillStyle = `rgba(249, 115, 22, ${(0.78 * (1 - kp * 0.55)).toFixed(2)})`;
          ctx.beginPath();
          ctx.moveTo(-22, -16);
          ctx.quadraticCurveTo(-8, -16 - fireH, 2, -24 - fireH);
          ctx.quadraticCurveTo(18, -14 - fireH * 0.8, 26, -14);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = `rgba(254, 240, 138, ${(0.88 * (1 - kp * 0.65)).toFixed(2)})`;
          ctx.beginPath();
          ctx.ellipse(2, -22 - fireH * 0.3, 12 * (1 - kp * 0.3), fireH * 0.4, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore(); // end left 2.5D fallback stage
    }

    // ── RIGHT PANEL (182×204): Live X-Ray "Battleships" Node Diagram + Verdict ──
    const rx = leftW;
    const rw = W - leftW;
    ctx.fillStyle = '#0a0f15';
    ctx.fillRect(rx, 0, rw, H);
    ctx.strokeStyle = rep.killed ? 'rgba(239, 68, 68, 0.65)' : 'rgba(245, 158, 11, 0.5)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(rx + 0.5, 0);
    ctx.lineTo(rx + 0.5, H);
    ctx.stroke();

    // X-Ray header
    ctx.font = 'bold 9px monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'center';
    ctx.fillText(t(st.lang, 'dmg.cutaway_xray'), rx + rw * 0.5, 16);

    // Live 4-sector silhouette diagram with blinding impact flash -> crimson-black KO transition!
    const flashAlpha = impacted && postP < 0.36 ? Math.max(0, 1 - postP / 0.36) : 0;
    const diagRecord = {
      archetype: rep.archetype,
      flankSide: rep.side,
      sectors: impacted ? rep.sectors : st.beforeSectors
    };
    drawDamageSilhouetteDiagram(ctx, diagRecord, {
      x: rx + (rw - 110) * 0.5,
      y: 22,
      w: 110,
      h: 94,
      highlightSectorIdx: !impacted ? rep.sectorIdx : -1,
      flashSectorIdx: impacted ? rep.sectorIdx : -1,
      flashAlpha,
      showNumbers: true
    });

    // Verdict Stamp Box
    const verdictStr = t(st.lang, rep.verdictKey, rep.verdictParams || {});
    const subStr = rep.killed
      ? t(st.lang, 'dmg.nodes_all_destroyed')
      : t(st.lang, 'dmg.nodes_remaining', { n: rep.remainingNodes });

    const boxY = 120;
    ctx.fillStyle = rep.killed ? 'rgba(127, 29, 29, 0.45)' : 'rgba(120, 53, 15, 0.36)';
    ctx.fillRect(rx + 8, boxY, rw - 16, 50);
    ctx.strokeStyle = rep.killed ? '#ef4444' : '#f59e0b';
    ctx.lineWidth = 1.1;
    ctx.strokeRect(rx + 8, boxY, rw - 16, 50);

    // Wrap verdict cleanly into 2 crisp lines
    ctx.font = 'bold 9.5px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = rep.killed ? '#fecaca' : '#fde68a';
    ctx.textAlign = 'center';
    const parts = verdictStr.split('•').map((s) => s.trim());
    if (parts.length >= 2) {
      ctx.fillText(parts[0], rx + rw * 0.5, boxY + 16, rw - 24);
      ctx.fillText(parts[1], rx + rw * 0.5, boxY + 30, rw - 24);
    } else {
      ctx.fillText(verdictStr, rx + rw * 0.5, boxY + 23, rw - 24);
    }

    ctx.font = 'bold 8.8px monospace';
    ctx.fillStyle = rep.killed ? '#f87171' : '#fbbf24';
    ctx.fillText(subStr, rx + rw * 0.5, boxY + 44, rw - 22);

    // Compact armor HP readout bar at very bottom of right panel
    const hpPct = clamp((rep.hpAfter || 0) / Math.max(1, rep.maxHp || 1), 0, 1);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(rx + 12, H - 13, rw - 24, 5.5);
    ctx.fillStyle = rep.killed ? '#dc2626' : hpPct > 0.5 ? '#22c55e' : hpPct > 0.25 ? '#f59e0b' : '#ef4444';
    ctx.fillRect(rx + 12, H - 13, (rw - 24) * hpPct, 5.5);
    ctx.font = 'bold 8.5px monospace';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(`HP ${rep.hpAfter}/${rep.maxHp}`, rx + rw * 0.5, H - 18);

    ctx.restore();
  }

  _drawLargeVehicle25D(ctx, rep, pal, sectors, impacted, postP) {
    const isTank = rep.targetTypeId === 'tnk';
    const isTruck = rep.targetTypeId === 'supply_truck' || rep.targetTypeId === 'mrl' || rep.targetTypeId === 'bal';
    const flankGone = sectors[1] >= NODE_DAMAGED;
    const frontGone = sectors[0] >= NODE_DAMAGED;
    const turretGone = sectors[2] >= NODE_DAMAGED;
    const rearGone = sectors[3] >= NODE_DAMAGED;

    // 1. Track belt / wheels along visible SE flank
    if (isTank) {
      ctx.fillStyle = '#16191d';
      ctx.beginPath();
      ctx.moveTo(-16, 36); ctx.lineTo(66, -4); ctx.lineTo(66, -15); ctx.lineTo(-16, 25);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = pal.outline; ctx.lineWidth = 1.6; ctx.stroke();

      // 6 large road wheels (wheel #4 missing when flank/tracks blown!)
      for (let i = 0; i < 6; i++) {
        if (flankGone && i === 3) continue;
        const wx = -7 + i * 12.6;
        const wy = 27 - i * 6.2;
        ctx.fillStyle = '#2b2824';
        ctx.beginPath(); ctx.arc(wx, wy, 6.2, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#0e1012'; ctx.lineWidth = 1.3; ctx.stroke();
        ctx.fillStyle = '#555852';
        ctx.beginPath(); ctx.arc(wx, wy, 2.7, 0, Math.PI * 2); ctx.fill();
      }
      // Snapped dangling track strip when flank destroyed
      if (flankGone) {
        ctx.strokeStyle = '#0f1215';
        ctx.lineWidth = 3.2;
        ctx.beginPath(); ctx.moveTo(22, 16); ctx.lineTo(36, 23); ctx.lineTo(48, 12); ctx.stroke();
      }
    } else {
      // 4 rugged armored tires (8x8 APC / 6x6 truck)
      for (let i = 0; i < 4; i++) {
        if (flankGone && i === 2) continue;
        const wx = -10 + i * 21;
        const wy = 31 - i * 10.5;
        ctx.fillStyle = '#14171a';
        ctx.beginPath(); ctx.ellipse(wx, wy, 8.2, 9.6, 0.22, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = pal.outline; ctx.lineWidth = 1.4; ctx.stroke();
        ctx.fillStyle = '#52473a';
        ctx.beginPath(); ctx.ellipse(wx, wy, 4.0, 4.8, 0.22, 0, Math.PI * 2); ctx.fill();
      }
    }

    // 2. Main 2.5D Isometric Armored Hull
    drawIsoBox(ctx, -14, 24, 48, 76, isTruck ? 18 : 22, {
      top: pal.top,
      left: pal.left,
      right: pal.right,
      outline: pal.outline,
      lw: 1.8
    });

    // Rear engine deck louvers (MTO)
    ctx.fillStyle = rearGone ? '#120c0a' : '#242923';
    ctx.beginPath();
    ctx.moveTo(16, -24); ctx.lineTo(52, -42); ctx.lineTo(28, -54); ctx.lineTo(-8, -36);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#0f1210'; ctx.lineWidth = 1.1; ctx.stroke();

    // Glacis VLD ERA bricks (front bricks blown away if front hit!)
    for (let i = 0; i < 4; i++) {
      if (frontGone && (i === 1 || i === 2)) continue;
      const gx = -54 + i * 10.5;
      const gy = -3 + i * 5.2;
      ctx.fillStyle = pal.era;
      ctx.fillRect(gx, gy - 7, 8.8, 7.2);
      ctx.strokeStyle = pal.eraHi; ctx.lineWidth = 1.0; ctx.strokeRect(gx, gy - 7, 8.8, 7.2);
    }

    // Side-skirt reactive armor ERA panels along SE flank (stripped bare where hit!)
    for (let i = 0; i < 6; i++) {
      if (flankGone && (i === 2 || i === 3)) continue;
      const ex = -6 + i * 11.4;
      const ey = 17 - i * 5.7;
      ctx.fillStyle = pal.era;
      ctx.beginPath();
      ctx.moveTo(ex, ey);
      ctx.lineTo(ex + 9.4, ey - 4.7);
      ctx.lineTo(ex + 9.4, ey - 12.6);
      ctx.lineTo(ex, ey - 7.9);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = pal.eraHi; ctx.lineWidth = 0.95; ctx.stroke();
    }

    // Tactical faction flank stripe
    ctx.fillStyle = pal.iff;
    ctx.beginPath();
    ctx.moveTo(36, -6); ctx.lineTo(52, -14); ctx.lineTo(52, -9); ctx.lineTo(36, -1);
    ctx.closePath();
    ctx.fill();

    // 3. Upper Structure: Tank Wedge Turret (pops/tilts on ammo cook-off!) OR APC Combat Module / Canopy
    const popY = rep.killed && impacted ? -Math.sin(clamp(postP * 1.6, 0, 1) * Math.PI) * 18 - postP * 8 : 0;
    const popRot = rep.killed && impacted ? postP * 0.24 : 0;
    ctx.save();
    ctx.translate(0, popY);
    ctx.rotate(popRot);
    if (isTank) {
      drawIsoBox(ctx, -6, -4, 32, 36, 18, {
        top: pal.turretTop, left: pal.turretLeft, right: pal.turretRight, outline: pal.outline, lw: 1.7
      });
      // Main 125mm gun + bore evacuator
      ctx.strokeStyle = pal.outline; ctx.lineWidth = 9.5; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-22, -22); ctx.lineTo(-82, -52); ctx.stroke();
      ctx.strokeStyle = pal.turretTop; ctx.lineWidth = 5.4;
      ctx.beginPath(); ctx.moveTo(-22, -22); ctx.lineTo(-82, -52); ctx.stroke();
      ctx.strokeStyle = pal.eraHi; ctx.lineWidth = 7.4;
      ctx.beginPath(); ctx.moveTo(-45, -33.5); ctx.lineTo(-58, -40); ctx.stroke();
    } else if (isTruck) {
      // Ribbed cargo canopy / MLRS rocket pod
      drawIsoBox(ctx, 10, 4, 34, 48, 28, {
        top: pal.turretTop, left: pal.turretLeft, right: pal.turretRight, outline: pal.outline, lw: 1.6
      });
    } else {
      // APC remote 30mm combat module
      drawIsoBox(ctx, -6, -8, 20, 22, 14, {
        top: pal.turretTop, left: pal.turretLeft, right: pal.turretRight, outline: pal.outline, lw: 1.5
      });
      ctx.strokeStyle = pal.outline; ctx.lineWidth = 6.2; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-18, -20); ctx.lineTo(-66, -44); ctx.stroke();
      ctx.strokeStyle = '#64748b'; ctx.lineWidth = 3.2;
      ctx.beginPath(); ctx.moveTo(-18, -20); ctx.lineTo(-66, -44); ctx.stroke();
    }
    ctx.restore();

    // Persistent prior scars on other sectors (if already damaged on earlier turns)
    if (frontGone && rep.sectorIdx !== 0) drawMoltenBreach(ctx, -46, 12, 9, 0.25, 11);
    if (flankGone && rep.sectorIdx !== 1) drawMoltenBreach(ctx, 20, 12, 9.5, 0.25, 22);
    if (turretGone && rep.sectorIdx !== 2) drawMoltenBreach(ctx, -6, -24, 9, 0.25, 33);
    if (rearGone && rep.sectorIdx !== 3) drawMoltenBreach(ctx, 44, -10, 9.5, 0.28, 44);
  }

  _drawLargeStrongpoint25D(ctx, rep, pal, sectors, impacted, postP) {
    const parapetGone = sectors[0] >= NODE_DAMAGED;
    const mastGone = sectors[1] >= NODE_DAMAGED;
    const shelterGone = sectors[2] >= NODE_DAMAGED;
    const ammoGone = sectors[3] >= NODE_DAMAGED;

    // 1. Earthen dugout mound + reinforced timber/concrete bunker body
    ctx.fillStyle = '#3c3022';
    ctx.beginPath(); ctx.ellipse(0, 26, 82, 34, 0, 0, Math.PI * 2); ctx.fill();

    drawIsoBox(ctx, 0, 26, 48, 48, 32, {
      top: '#6e7377', left: '#5f6468', right: '#3d4145', outline: '#111417', lw: 1.7
    });

    // Timber log roof layer ("накат брёвен") + camo netting
    ctx.strokeStyle = '#6b4f31';
    ctx.lineWidth = 5.4;
    for (let l = -20; l <= 20; l += 7.5) {
      if (shelterGone && Math.abs(l) < 8) continue;
      ctx.beginPath();
      ctx.moveTo(-34 + l, -22 + l * 0.5);
      ctx.lineTo(12 + l, -45 + l * 0.5);
      ctx.stroke();
    }
    if (!shelterGone) {
      ctx.fillStyle = 'rgba(64, 80, 48, 0.72)';
      ctx.beginPath();
      ctx.moveTo(0, -10); ctx.lineTo(-42, -31); ctx.lineTo(0, -52); ctx.lineTo(42, -31);
      ctx.closePath();
      ctx.fill();
    }

    // 2. Stacked burlap sandbag parapet along front ("бруствер и мешки")
    const bags = [
      [-44, 10], [-32, 16], [-20, 22], [-8, 28],
      [8, 28], [20, 22], [32, 16], [44, 10]
    ];
    bags.forEach(([bx, by], idx) => {
      if (parapetGone && (idx === 1 || idx === 2 || idx === 3)) return;
      ctx.fillStyle = '#ad986b';
      ctx.beginPath(); ctx.ellipse(bx, by, 9, 4.8, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#262016'; ctx.lineWidth = 1.1; ctx.stroke();
    });

    // 3. Field Ammo Crates & Power Generator ("полевой БК / генератор") on right flank
    if (!ammoGone) {
      drawIsoBox(ctx, 52, 24, 14, 14, 12, {
        top: '#8a7445', left: '#6e5c36', right: '#4a3d24', outline: '#15130f', lw: 1.2
      });
    } else {
      drawMoltenBreach(ctx, 48, 16, 11, 0.4, 71);
    }

    // 4. Tall Lattice Comms/DF Antenna Mast — physically SNAPS & TOPPLES when mast hit!
    const snapFall =
      mastGone && rep.sectorIdx === 1 && impacted
        ? clamp(postP * 2.1, 0, 1) * 1.18
        : mastGone
          ? 1.12
          : 0;
    ctx.save();
    ctx.translate(36, -16);
    ctx.rotate(snapFall);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-3, 0); ctx.lineTo(-3, -52);
    ctx.moveTo(3, 0); ctx.lineTo(3, -52);
    for (let y = -6; y >= -48; y -= 8) {
      ctx.moveTo(-3, y); ctx.lineTo(3, y - 5);
      ctx.moveTo(3, y); ctx.lineTo(-3, y - 5);
    }
    ctx.stroke();
    // Faction pennant on mast
    ctx.fillStyle = pal.iff;
    ctx.beginPath(); ctx.moveTo(3, -52); ctx.lineTo(22, -46); ctx.lineTo(3, -40); ctx.closePath(); ctx.fill();
    ctx.restore();

    if (parapetGone && rep.sectorIdx !== 0) drawMoltenBreach(ctx, -24, 24, 9.5, 0.25, 51);
    if (shelterGone && rep.sectorIdx !== 2) drawMoltenBreach(ctx, -4, -12, 10, 0.28, 61);
  }

  _drawDebrisPhysics(ctx, debris, pal, tPost, postP) {
    const gravity = 215;
    for (const d of debris) {
      if (d.kind === 'smoke') {
        if (postP < d.delay) continue;
        const sp = clamp((postP - d.delay) / (1 - d.delay), 0, 1);
        const sx = d.x + d.vx * tPost;
        const sy = d.y + d.vy * tPost;
        const rad = d.r * (0.7 + sp * 1.65);
        ctx.fillStyle = `rgba(22, 24, 28, ${(0.55 * (1 - sp)).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, rad, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }

      const px = d.x + d.vx * tPost;
      const py = d.y + d.vy * tPost + 0.5 * gravity * tPost * tPost;

      if (d.kind === 'spark') {
        const a = clamp(1 - postP * 1.25, 0, 1);
        if (a <= 0.02) continue;
        ctx.strokeStyle = d.hot
          ? `rgba(254, 240, 138, ${a.toFixed(2)})`
          : `rgba(249, 115, 22, ${a.toFixed(2)})`;
        ctx.lineWidth = d.size;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px - d.vx * 0.045, py - (d.vy + gravity * tPost) * 0.045);
        ctx.stroke();
        continue;
      }

      ctx.save();
      ctx.translate(px, Math.min(py, 58));
      ctx.rotate((d.rot || 0) + (d.vrot || 0) * tPost);
      if (d.kind === 'wheel') {
        ctx.fillStyle = '#1f2326';
        ctx.beginPath(); ctx.arc(0, 0, d.r, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#090b0d'; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.fillStyle = '#5c605a';
        ctx.beginPath(); ctx.arc(0, 0, d.r * 0.45, 0, Math.PI * 2); ctx.fill();
      } else if (d.kind === 'era') {
        ctx.fillStyle = pal.era;
        ctx.fillRect(-d.w * 0.5, -d.h * 0.5, d.w, d.h);
        ctx.strokeStyle = pal.eraHi; ctx.lineWidth = 0.9;
        ctx.strokeRect(-d.w * 0.5, -d.h * 0.5, d.w, d.h);
      } else if (d.kind === 'skirt' || d.kind === 'hatch' || d.kind === 'metal') {
        ctx.fillStyle = pal.right;
        ctx.fillRect(-d.w * 0.5, -d.h * 0.5, d.w, d.h);
        ctx.strokeStyle = '#fb923c'; ctx.lineWidth = 0.9;
        ctx.strokeRect(-d.w * 0.5, -d.h * 0.5, d.w, d.h);
      } else if (d.kind === 'sandbag') {
        ctx.fillStyle = '#ad986b';
        ctx.beginPath(); ctx.ellipse(0, 0, d.w * 0.55, d.h * 0.55, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#262016'; ctx.lineWidth = 0.9; ctx.stroke();
      } else if (d.kind === 'plank') {
        ctx.fillStyle = '#7c5934';
        ctx.fillRect(-d.w * 0.5, -d.h * 0.5, d.w, d.h);
        ctx.strokeStyle = '#2b1e11'; ctx.lineWidth = 0.8;
        ctx.strokeRect(-d.w * 0.5, -d.h * 0.5, d.w, d.h);
      }
      ctx.restore();
    }
  }
}

export const impactCutaway = new ImpactCutawayController();
