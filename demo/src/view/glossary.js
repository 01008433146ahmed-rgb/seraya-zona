// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Plain-Language Glossary, Unit Matchups
// ("Кто кого бьёт") & 30-Second Visual 2.5D Cheat Sheet Diagrams.
// Zero core changes, zero external assets, zero banned Canvas APIs.
// ═══════════════════════════════════════════════════════════════════════════

import { t } from '../i18n.js?v=ee37263543a9';
import { hdAtlas } from './hdAssets.js?v=ee37263543a9';

export const GLOSSARY_TERM_IDS = [
  'hp',
  'ap',
  'ammo',
  'range',
  'dmg',
  'hq',
  'ew',
  'rer',
  'atgm',
  'fpv_fiber',
  'uav',
  'era',
  'vld',
  'mto',
  'mlrs',
  'aoe',
  'flir',
  'pip'
];

export function getGlossaryEntry(termId, lang = 'ru') {
  if (!termId) return null;
  const label = t(lang, `gloss.${termId}.label`);
  const title = t(lang, `gloss.${termId}.title`);
  const desc = t(lang, `gloss.${termId}.desc`);
  if (!title || title === `gloss.${termId}.title`) return null;
  return { id: termId, label, title, desc };
}

/**
 * Deterministic 2-row "Who Beats Whom" table covering all 26 unit types.
 */
export const UNIT_MATCHUPS = {
  inf: { strong: ['houses', 'close_assault', 'ew'], weak: ['tanks', 'arty', 'apc'] },
  ass: { strong: ['houses', 'infantry', 'fortifications'], weak: ['tanks', 'arty', 'top_drones'] },
  atg: { strong: ['tanks', 'apc', 'fortifications'], weak: ['arty', 'top_drones', 'close_assault'] },
  mor: { strong: ['infantry', 'houses', 'ew'], weak: ['top_drones', 'close_assault', 'arty'] },
  fpv: { strong: ['tanks', 'apc', 'arty'], weak: ['ew', 'buggy_aa'] },
  fpv_fiber: { strong: ['ew', 'tanks', 'apc'], weak: ['buggy_aa', 'close_assault'] },
  rec: { strong: ['recon_intel', 'arty'], weak: ['ew', 'buggy_aa'] },
  bmb: { strong: ['tanks', 'houses', 'fortifications'], weak: ['ew', 'buggy_aa'] },
  ew: { strong: ['drones', 'air'], weak: ['fiber_drone', 'arty', 'close_assault'] },
  rer_station: { strong: ['recon_intel', 'ew'], weak: ['top_drones', 'arty', 'close_assault'] },
  supply_truck: { strong: ['supply_support'], weak: ['top_drones', 'arty', 'tanks'] },
  eng: { strong: ['mines', 'fortifications'], weak: ['tanks', 'arty', 'top_drones'] },
  apc: { strong: ['infantry', 'trucks', 'close_assault'], weak: ['atgm', 'top_drones', 'tanks'] },
  tec: { strong: ['drones', 'air', 'trucks'], weak: ['tanks', 'apc', 'arty'] },
  tnk: { strong: ['apc', 'infantry', 'fortifications'], weak: ['top_drones', 'atgm', 'fiber_drone'] },
  crm: { strong: ['ew', 'arty', 'fortifications'], weak: ['buggy_aa', 'ew'] },
  for: { strong: ['infantry', 'apc'], weak: ['arty', 'top_drones', 'close_assault'] },
  hq_bunker: { strong: ['hq_vital'], weak: ['arty', 'top_drones', 'close_assault'] },
  sat: { strong: ['recon_intel'], weak: ['ew'] },
  bal: { strong: ['houses', 'fortifications', 'arty'], weak: ['buggy_aa'] },
  mrl: { strong: ['houses', 'infantry', 'ew'], weak: ['top_drones', 'arty', 'close_assault'] },
  hel: { strong: ['tanks', 'apc', 'trucks'], weak: ['buggy_aa', 'ew'] },
  par: { strong: ['trucks', 'arty', 'ew'], weak: ['tanks', 'apc', 'buggy_aa'] },
  sbm: { strong: ['houses', 'fortifications', 'tanks'], weak: ['buggy_aa'] },
  aid: { strong: ['tanks', 'ew', 'arty'], weak: ['buggy_aa'] },
  usv: { strong: ['boats', 'fortifications', 'trucks'], weak: ['top_drones', 'atgm'] }
};

export function buildMatchupHtml(typeId, lang = 'ru', compact = false) {
  const m = UNIT_MATCHUPS[typeId];
  if (!m) return '';
  const strongChips = m.strong
    .map((k) => `<span class="match-chip strong">${t(lang, `match.${k}`)}</span>`)
    .join('');
  const weakChips = m.weak
    .map((k) => `<span class="match-chip weak">${t(lang, `match.${k}`)}</span>`)
    .join('');
  if (compact) {
    return `
      <div class="matchup-box compact">
        <div class="matchup-row"><span class="match-lbl strong">▲ ${t(lang, 'match.strong')}:</span>${strongChips}</div>
        <div class="matchup-row"><span class="match-lbl weak">▼ ${t(lang, 'match.weak')}:</span>${weakChips}</div>
      </div>`;
  }
  return `
    <div class="matchup-box">
      <div class="matchup-head">${t(lang, 'match.title')}</div>
      <div class="matchup-row"><span class="match-lbl strong">▲ ${t(lang, 'match.strong')}:</span><div class="match-chips">${strongChips}</div></div>
      <div class="matchup-row"><span class="match-lbl weak">▼ ${t(lang, 'match.weak')}:</span><div class="match-chips">${weakChips}</div></div>
    </div>`;
}

function drawIsoDiamond(ctx, cx, cy, rx, ry, fill, stroke, lineWidth = 1.5, dash = null) {
  ctx.save();
  if (dash) ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(cx, cy - ry);
  ctx.lineTo(cx + rx, cy);
  ctx.lineTo(cx, cy + ry);
  ctx.lineTo(cx - rx, cy);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
  ctx.restore();
}

function drawArrow(ctx, x1, y1, x2, y2, color, curved = false, dash = null) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.2;
  if (dash) ctx.setLineDash(dash);
  ctx.beginPath();
  let ang;
  if (curved) {
    const mx = (x1 + x2) * 0.5;
    const my = Math.min(y1, y2) - 26;
    ctx.moveTo(x1, y1);
    ctx.quadraticCurveTo(mx, my, x2, y2);
    ctx.stroke();
    ang = Math.atan2(y2 - my, x2 - mx);
  } else {
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ang = Math.atan2(y2 - y1, x2 - x1);
  }
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - 8 * Math.cos(ang - 0.45), y2 - 8 * Math.sin(ang - 0.45));
  ctx.lineTo(x2 - 8 * Math.cos(ang + 0.45), y2 - 8 * Math.sin(ang + 0.45));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawUnitMini(ctx, spriteType, faction, x, y, scale = 0.85) {
  const sp = hdAtlas.getUnitSprite(spriteType, faction, false, false);
  if (!sp) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  hdAtlas.blit(ctx, sp, 0, 0, 1);
  ctx.restore();
}

function drawPill(ctx, x, y, text, bg, border, fg = '#f8fafc') {
  ctx.save();
  ctx.font = 'bold 9.5px Consolas, monospace';
  const tw = ctx.measureText(text).width;
  const w = tw + 12;
  const h = 17;
  const rx = x - w * 0.5;
  const ry = y - h * 0.5;
  ctx.fillStyle = bg;
  ctx.strokeStyle = border;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(rx, ry, w, h, 3);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 0.5);
  ctx.restore();
}

/**
 * Draw 1 of 4 illustrated 2.5D cheat-sheet diagrams (zero ctx.filter / shadowBlur).
 */
export function drawCheatSheetCanvas(canvas, cardType, lang = 'ru') {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  // Subtle tactical slate backdrop + grid
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0f1724');
  bg.addColorStop(1, '#090e16');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
  ctx.lineWidth = 1;
  for (let gx = 0; gx < W; gx += 26) {
    ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, H); ctx.stroke();
  }
  for (let gy = 0; gy < H; gy += 22) {
    ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(W, gy); ctx.stroke();
  }

  if (cardType === 'turn_flow') {
    // 3 visual steps: Select blue squad -> Green move / Amber shoot -> Red End Turn
    drawIsoDiamond(ctx, 56, 78, 30, 15, 'rgba(56, 189, 248, 0.22)', '#38bdf8', 1.8);
    drawUnitMini(ctx, 'inf', 'blue', 56, 76, 0.92);
    drawPill(ctx, 56, 20, t(lang, 'cheat.cv_step1'), 'rgba(14, 116, 144, 0.45)', '#38bdf8', '#e0f2fe');

    drawIsoDiamond(ctx, 148, 84, 28, 14, 'rgba(34, 197, 94, 0.26)', '#4ade80', 1.8);
    drawIsoDiamond(ctx, 198, 62, 28, 14, 'rgba(245, 158, 11, 0.25)', '#fbbf24', 1.8);
    drawUnitMini(ctx, 'tnk', 'red', 198, 59, 0.78);
    drawArrow(ctx, 84, 80, 126, 84, '#4ade80', false);
    drawArrow(ctx, 74, 62, 174, 54, '#fbbf24', true);
    drawPill(ctx, 166, 20, t(lang, 'cheat.cv_step2'), 'rgba(120, 53, 15, 0.5)', '#fbbf24', '#fef3c7');

    // Red End Turn icon
    ctx.fillStyle = 'rgba(185, 28, 28, 0.85)';
    ctx.strokeStyle = '#f87171';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(246, 58, 62, 30, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 12px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('⏩', 277, 73);
    drawPill(ctx, 277, 20, t(lang, 'cheat.cv_step3'), 'rgba(127, 29, 29, 0.6)', '#f87171', '#fee2e2');
    return;
  }

  if (cardType === 'modern_triangle') {
    // Left: Tank | Top-Center: Radio FPV | Right: EW Jammer | Bottom-Center: Fiber Drone beating EW!
    drawIsoDiamond(ctx, 56, 72, 28, 14, 'rgba(239, 68, 68, 0.16)', '#ef4444', 1.4);
    drawUnitMini(ctx, 'tnk', 'red', 56, 69, 0.84);
    drawPill(ctx, 56, 108, t(lang, 'cheat.cv_tank'), 'rgba(127, 29, 29, 0.55)', '#ef4444', '#fecaca');

    // Radio FPV
    drawUnitMini(ctx, 'fpv', 'blue', 156, 36, 0.84);
    drawPill(ctx, 156, 14, t(lang, 'cheat.cv_fpv'), 'rgba(14, 116, 144, 0.5)', '#38bdf8', '#e0f2fe');

    // EW Jammer with violet dome
    ctx.save();
    ctx.fillStyle = 'rgba(168, 85, 247, 0.14)';
    ctx.strokeStyle = '#c084fc';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.ellipse(264, 68, 36, 22, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    drawUnitMini(ctx, 'ew', 'red', 264, 68, 0.8);
    drawPill(ctx, 264, 108, t(lang, 'cheat.cv_ew'), 'rgba(88, 28, 135, 0.65)', '#c084fc', '#f3e8ff');

    // Fiber-Optic Drone piercing EW dome from bottom
    drawUnitMini(ctx, 'fpv_fiber', 'blue', 160, 94, 0.84);
    drawArrow(ctx, 132, 40, 82, 56, '#4ade80', true);
    drawArrow(ctx, 232, 54, 184, 38, '#c084fc', false, [4, 3]);
    drawArrow(ctx, 186, 88, 236, 74, '#38bdf8', false);
    drawPill(ctx, 160, 120, t(lang, 'cheat.cv_fiber'), 'rgba(12, 74, 110, 0.75)', '#38bdf8', '#bae6fd');
    return;
  }

  if (cardType === 'supply_truck') {
    // Blue supply ring + truck + tank refilling ammo
    ctx.save();
    ctx.fillStyle = 'rgba(34, 197, 94, 0.12)';
    ctx.strokeStyle = '#4ade80';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 3]);
    ctx.beginPath();
    ctx.ellipse(104, 72, 66, 30, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    drawIsoDiamond(ctx, 92, 74, 30, 15, 'rgba(34, 197, 94, 0.22)', '#4ade80', 1.6);
    drawUnitMini(ctx, 'supply_truck', 'blue', 92, 71, 0.92);

    drawIsoDiamond(ctx, 214, 74, 30, 15, 'rgba(56, 189, 248, 0.2)', '#38bdf8', 1.6);
    drawUnitMini(ctx, 'tnk', 'blue', 214, 71, 0.9);

    drawArrow(ctx, 124, 68, 182, 68, '#4ade80', true);
    drawPill(ctx, 162, 24, t(lang, 'cheat.cv_ammo'), 'rgba(20, 83, 45, 0.72)', '#4ade80', '#dcfce7');
    return;
  }

  if (cardType === 'buildings_cover') {
    // Fortified building with garrison + blocked direct tank shot + top drone strike
    const pack = hdAtlas.getWeatherPack('clear');
    const bldg = pack?.buildingIntact?.[0];
    const gar = hdAtlas.getGarrisonOverlay('atg', 'blue', false);
    drawIsoDiamond(ctx, 164, 86, 34, 17, 'rgba(56, 189, 248, 0.2)', '#38bdf8', 1.6);
    if (bldg) {
      ctx.save();
      ctx.translate(164, 82);
      ctx.scale(0.82, 0.82);
      hdAtlas.blit(ctx, bldg, 0, 0, 1);
      if (gar) hdAtlas.blit(ctx, gar, 0, 0, 1);
      ctx.restore();
    }
    drawPill(ctx, 164, 118, t(lang, 'cheat.cv_cover'), 'rgba(12, 74, 110, 0.75)', '#38bdf8', '#e0f2fe');

    // Left enemy tank trying direct shot -> blocked X
    drawUnitMini(ctx, 'tnk', 'red', 48, 82, 0.8);
    drawArrow(ctx, 76, 78, 126, 78, '#ef4444', false, [4, 3]);
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(120, 70); ctx.lineTo(134, 84);
    ctx.moveTo(134, 70); ctx.lineTo(120, 84);
    ctx.stroke();
    drawPill(ctx, 68, 22, t(lang, 'cheat.cv_blocked'), 'rgba(127, 29, 29, 0.65)', '#ef4444', '#fecaca');

    // Right drone diving from above -> succeeds!
    drawUnitMini(ctx, 'fpv', 'red', 274, 40, 0.82);
    drawArrow(ctx, 250, 38, 186, 46, '#fbbf24', true);
    drawPill(ctx, 246, 20, t(lang, 'cheat.cv_top'), 'rgba(120, 53, 15, 0.65)', '#fbbf24', '#fef3c7');
  }
}
