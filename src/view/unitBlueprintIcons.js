/**
 * Stage 2.14-fix: CAD 3/4 Blueprint Roster Sprites (extracted from approved 23.jpeg)
 * + crisp 28x28 white vector pictograms for Orders & HQ Support tiles.
 * Zero external requests; all assets live locally in assets/ui/blueprints/*.png.
 */

export function getRosterBlueprintKind(typeId, classIndex1 = 1, unitMeta = null) {
  const tid = String(typeId || '').toLowerCase();
  const metaBlob = unitMeta
    ? `${unitMeta.subType || ''} ${unitMeta.weapon || ''} ${unitMeta.name || ''}`.toLowerCase()
    : '';
  // Stage 2.19b Node 3.1: Strict class-locked silhouettes (0 index/uid alternation!):
  //   - Assault (`ass` / `assault`, ШТ-1..3) ALWAYS gets dynamic assault stance (`ass_stand`).
  //   - Line Infantry (`inf` / `infantry` / `par` / `eng` / `sni` / `atg`, ПХ-1..2) ALWAYS gets kneeling rifleman (`ass_kneel`).
  if (tid === 'ass' || tid === 'assault') return 'ass_stand';
  if (tid === 'inf' || tid === 'infantry' || tid === 'par' || tid === 'eng' || tid === 'sni' || tid === 'atg') {
    return 'ass_kneel';
  }
  if (tid === 'tnk' || tid === 'tank' || tid === 'mbt') return 'tnk';
  if (tid === 'apc' || tid === 'ifv' || tid === 'btr' || tid === 'supply_truck' || tid === 'tec' || tid === 'technical') return 'apc';
  if (tid === 'mor' || tid === 'mortar' || tid === 'mrl' || tid === 'art' || tid === 'artillery') return 'mor';
  // Stage 2.15c Node 1.2: All FPV / quadcopter drones ALWAYS map to uav_quad.png; uav_wing.png is strictly for fixed-wing recon UAVs.
  if (
    tid === 'fpv' ||
    tid === 'fpv_fiber' ||
    tid === 'bmb' ||
    tid === 'aid' ||
    tid === 'uav_fpv' ||
    tid === 'kamikaze' ||
    tid.includes('fpv') ||
    tid.includes('quad') ||
    metaBlob.includes('fpv') ||
    metaBlob.includes('quad')
  ) {
    return 'uav_quad';
  }
  if (tid === 'rec' || tid === 'uav' || tid === 'uav_recon' || tid === 'drone_recon') return 'uav_wing';
  if (tid === 'ew' || tid === 'rer_station' || tid === 'jammer') return 'ew';
  return 'ass_kneel';
}

export function getRosterBlueprintSpriteUrl(typeId, classIndex1 = 1, unitMeta = null) {
  const kind = getRosterBlueprintKind(typeId, classIndex1, unitMeta);
  return `assets/ui/blueprints/${kind}.png`;
}

export function getCallsignKeyForType(typeId) {
  const tid = String(typeId || '').toLowerCase();
  if (tid === 'ass') return 'roster.cs_ass';
  if (tid === 'inf' || tid === 'par') return 'roster.cs_inf';
  if (tid === 'tnk') return 'roster.cs_tnk';
  if (tid === 'apc' || tid === 'ifv') return 'roster.cs_apc';
  if (tid === 'mor') return 'roster.cs_mor';
  if (tid === 'fpv' || tid === 'fpv_fiber' || tid === 'rec' || tid === 'bmb' || tid === 'uav') return 'roster.cs_uav';
  if (tid === 'ew' || tid === 'rer_station') return 'roster.cs_ew';
  if (tid === 'atg') return 'roster.cs_atg';
  if (tid === 'sni') return 'roster.cs_sni';
  if (tid === 'mrl' || tid === 'art') return 'roster.cs_art';
  if (tid === 'eng') return 'roster.cs_eng';
  if (tid === 'supply_truck') return 'roster.cs_sup';
  return 'roster.cs_inf';
}

/**
 * Crisp 28x28 white technical vector icons for Orders & HQ Support tiles (stroke-width 1.9-2.2).
 * Returns inner SVG markup designed for viewBox="0 0 28 28".
 */
export function getActionIconInnerSvg(iconKey) {
  switch (iconKey) {
    // АВТОМАТ: круглое перекрестие прицела с 4 выступающими засечками и центральной точкой
    case 'rifle':
      return '<circle cx="14" cy="14" r="7.5" stroke-width="2"/><line x1="14" y1="2.5" x2="14" y2="8.5" stroke-width="2"/><line x1="14" y1="19.5" x2="14" y2="25.5" stroke-width="2"/><line x1="2.5" y1="14" x2="8.5" y2="14" stroke-width="2"/><line x1="19.5" y1="14" x2="25.5" y2="14" stroke-width="2"/><circle cx="14" cy="14" r="1.6" fill="currentColor" stroke="none"/>';

    // ГРАНАТА: силуэт осколочной гранаты Ф-1 с рубашкой и скобой запала
    case 'grenade':
      return '<rect x="8.5" y="10" width="11" height="14.5" rx="5.2" stroke-width="2"/><path d="M11 10 V6.2 H17 V10" stroke-width="1.9"/><path d="M17 7.2 H21.5 L23 13.5" stroke-width="1.9"/><circle cx="8.2" cy="7.2" r="2.1" stroke-width="1.8"/><line x1="9" y1="15" x2="19" y2="15" stroke-width="1.5"/><line x1="9" y1="19.5" x2="19" y2="19.5" stroke-width="1.5"/><line x1="14" y1="10.5" x2="14" y2="24" stroke-width="1.5"/>';

    // РПГ / ПТРК: горизонтальный силуэт гранатомёта / кумулятивной гранаты РПГ-7
    case 'rpg':
    case 'atgm':
      return '<path d="M2.5 11.5 L6.5 13 H18.5 L22.5 10.5 L26 14 L22.5 17.5 L18.5 15 H6.5 L2.5 16.5 Z" stroke-width="1.9"/><line x1="11" y1="15.2" x2="9.8" y2="21.5" stroke-width="2"/><line x1="15.8" y1="15.2" x2="14.6" y2="20.8" stroke-width="2"/><path d="M12.5 13 V9.5 H16 V13" stroke-width="1.7"/>';

    // ОБОРОНА: тактический щит с внутренним контуром
    case 'defend':
      return '<path d="M14 3.2 L23 6.8 V14.2 C23 19.6 19 23.2 14 25.2 C9 23.2 5 19.6 5 14.2 V6.8 Z" stroke-width="2"/><path d="M14 6.6 L19.8 9 V14.2 C19.8 17.8 17.2 20.4 14 21.8 C10.8 20.4 8.2 17.8 8.2 14.2 V9 Z" stroke-width="1.5"/>';

    // РАССВЕТ: 8-лучевая звезда осветительного снаряда с кольцом
    case 'hq_satellite':
      return '<circle cx="14" cy="14" r="4.6" stroke-width="2"/><circle cx="14" cy="14" r="1.4" fill="currentColor" stroke="none"/><line x1="14" y1="2.5" x2="14" y2="7.2" stroke-width="2"/><line x1="14" y1="20.8" x2="14" y2="25.5" stroke-width="2"/><line x1="2.5" y1="14" x2="7.2" y2="14" stroke-width="2"/><line x1="20.8" y1="14" x2="25.5" y2="14" stroke-width="2"/><line x1="5.8" y1="5.8" x2="9.2" y2="9.2" stroke-width="1.9"/><line x1="18.8" y1="18.8" x2="22.2" y2="22.2" stroke-width="1.9"/><line x1="22.2" y1="5.8" x2="18.8" y2="9.2" stroke-width="1.9"/><line x1="9.2" y1="18.8" x2="5.8" y2="22.2" stroke-width="1.9"/>';

    // АРТА: наклонный ствол гаубицы на опорной плите под углом 45°
    case 'hq_artillery':
      return '<line x1="7.5" y1="20.5" x2="22.5" y2="5.5" stroke-width="2.6"/><path d="M20.5 4.2 L23.8 7.5" stroke-width="2"/><circle cx="12.5" cy="19.5" r="3.4" stroke-width="2"/><path d="M3.5 23.5 H19.5" stroke-width="2"/><line x1="15.5" y1="16.5" x2="19.5" y2="23.5" stroke-width="1.9"/>';

    // РАКЕТА: силуэт тактической ракеты под углом 45° со стабилизаторами
    case 'hq_missile':
      return '<path d="M22.5 5.5 C19.5 5.5 15.8 7.4 13 10.2 L8.2 15 L13 19.8 L17.8 15 C20.6 12.2 22.5 8.5 22.5 5.5 Z" stroke-width="2"/><path d="M9.6 13.6 L5.2 13.8 L7.5 17.5" stroke-width="1.8"/><path d="M14.4 18.4 L14.2 22.8 L10.5 20.5" stroke-width="1.8"/><line x1="4.5" y1="23.5" x2="8.5" y2="19.5" stroke-width="2"/><circle cx="16.4" cy="11.6" r="1.4" fill="currentColor" stroke="none"/>';

    // ПОДВОЗ: армейский ящик боекомплекта с верхней ручкой, крышкой и двумя замками
    case 'hq_resupply':
      return '<rect x="4" y="9" width="20" height="14.5" rx="1.6" stroke-width="2"/><path d="M10 9 V6.2 C10 5.5 10.6 5 11.4 5 H16.6 C17.4 5 18 5.5 18 6.2 V9" stroke-width="2"/><line x1="4" y1="13.5" x2="24" y2="13.5" stroke-width="1.8"/><rect x="8.2" y="12.2" width="2.8" height="3.2" stroke-width="1.6"/><rect x="17" y="12.2" width="2.8" height="3.2" stroke-width="1.6"/>';

    // ОРУДИЕ танка
    case 'tank_gun':
      return '<path d="M3.5 17.5 L6.2 13.8 H18.5 L21.5 17.5" stroke-width="2"/><path d="M7.5 13.8 L9.5 10 H16.5 L18.5 12 V13.8" stroke-width="1.9"/><line x1="18.5" y1="11.6" x2="26" y2="11.6" stroke-width="2.2"/><rect x="4.5" y="17.5" width="16.5" height="4.2" rx="2" stroke-width="1.9"/><circle cx="8" cy="19.6" r="1" fill="currentColor" stroke="none"/><circle cx="12.8" cy="19.6" r="1" fill="currentColor" stroke="none"/><circle cx="17.5" cy="19.6" r="1" fill="currentColor" stroke="none"/>';

    // 30-ММ БТР / БМП
    case 'autocannon':
      return '<path d="M3.5 17 L6 12.8 H18.8 L22 15.2 L21 17.5 H4.5 Z" stroke-width="1.9"/><path d="M11 12.8 L12.5 9.8 H16.5 L17.8 11.2 V12.8" stroke-width="1.8"/><line x1="17.8" y1="11" x2="26" y2="11" stroke-width="2.1"/><circle cx="7" cy="19.8" r="2.1" stroke-width="1.8"/><circle cx="13" cy="19.8" r="2.1" stroke-width="1.8"/><circle cx="18.8" cy="19.8" r="2.1" stroke-width="1.8"/>';

    // МИНОМЕТ / РСЗО
    case 'mortar':
    case 'mlrs':
      return '<line x1="8" y1="22.5" x2="21.5" y2="6" stroke-width="2.6"/><path d="M4 23.5 H12.5" stroke-width="2.2"/><line x1="15.5" y1="13.5" x2="12.5" y2="23.5" stroke-width="1.9"/><line x1="16.5" y1="12.5" x2="22.5" y2="23.5" stroke-width="1.9"/>';

    // БПЛА / ЗАПУСК
    case 'fpv':
    case 'fpv_fiber':
    case 'recon':
      return '<line x1="5.5" y1="8.5" x2="22.5" y2="19.5" stroke-width="2"/><line x1="22.5" y1="8.5" x2="5.5" y2="19.5" stroke-width="2"/><rect x="11" y="10.8" width="6" height="6.4" rx="1.2" stroke-width="1.9"/><circle cx="5.5" cy="8.5" r="2.6" stroke-width="1.7"/><circle cx="22.5" cy="8.5" r="2.6" stroke-width="1.7"/><circle cx="5.5" cy="19.5" r="2.6" stroke-width="1.7"/><circle cx="22.5" cy="19.5" r="2.6" stroke-width="1.7"/>';

    // РЭБ
    case 'ew':
      return '<line x1="14" y1="5.5" x2="14" y2="23.5" stroke-width="2.1"/><path d="M8.5 23.5 H19.5" stroke-width="2"/><circle cx="14" cy="6.2" r="1.6" fill="currentColor" stroke="none"/><path d="M9.6 8.8 A6.5 6.5 0 0 0 9.6 16.2" stroke-width="1.9"/><path d="M18.4 8.8 A6.5 6.5 0 0 1 18.4 16.2" stroke-width="1.9"/><path d="M6 6.2 A11 11 0 0 0 6 18.8" stroke-width="1.8"/><path d="M22 6.2 A11 11 0 0 1 22 18.8" stroke-width="1.8"/>';

    // СНАБЖЕНИЕ / ДЕСАНТ
    case 'supply':
      return '<rect x="4" y="9" width="20" height="14.5" rx="1.6" stroke-width="2"/><line x1="14" y1="12.5" x2="14" y2="20" stroke-width="2"/><line x1="10.2" y1="16.2" x2="17.8" y2="16.2" stroke-width="2"/>';

    default:
      return '<circle cx="14" cy="14" r="7.5" stroke-width="2"/><line x1="14" y1="2.5" x2="14" y2="8.5" stroke-width="2"/><line x1="14" y1="19.5" x2="14" y2="25.5" stroke-width="2"/><line x1="2.5" y1="14" x2="8.5" y2="14" stroke-width="2"/><line x1="19.5" y1="14" x2="25.5" y2="14" stroke-width="2"/>';
  }
}

/* ═══════════════════════════════════════════════════════════════════════════════
   Stage 2.24b (?v=224e): Detailed Engineering CAD Weapon & Munition Blueprints
   on Millimeter Coordinate Grid (`viewBox="0 0 220 56"`, `#121518` + `#ffffff` / `#a0e0ff`).
   Strictly 0 vehicle/human silhouettes — pure ordnance, barrels, warheads & arrays.
   Cached once per weapon key -> 0 per-frame allocations.
   ═══════════════════════════════════════════════════════════════════════════════ */

const CAD_W = '#ffffff';
const CAD_C = 'rgba(160, 224, 255, 0.86)';
const CAD_CDIM = 'rgba(160, 224, 255, 0.62)';
const CAD_CAXIS = 'rgba(160, 224, 255, 0.44)';

function _ln(x1, y1, x2, y2, col = CAD_W, sw = 0.9, dash = '') {
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${col}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
}
function _rc(x, y, w, h, col = CAD_W, sw = 0.9, rx = 0, fill = 'none') {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}"${rx ? ` rx="${rx}"` : ''} fill="${fill}" stroke="${col}" stroke-width="${sw}"/>`;
}
function _ci(cx, cy, r, col = CAD_W, sw = 0.8, fill = 'none', dash = '') {
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" stroke="${col}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
}
function _el(cx, cy, rx, ry, col = CAD_W, sw = 0.8, dash = '') {
  return `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="none" stroke="${col}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
}
function _pth(d, col = CAD_W, sw = 0.95, fill = 'none', dash = '') {
  return `<path d="${d}" fill="${fill}" stroke="${col}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
}
function _dimH(x1, x2, y, extY1, extY2) {
  const s = [];
  s.push(_ln(x1, extY1, x1, y + (y < extY1 ? -1.8 : 1.8), CAD_CDIM, 0.5));
  s.push(_ln(x2, extY2, x2, y + (y < extY2 ? -1.8 : 1.8), CAD_CDIM, 0.5));
  s.push(_ln(x1, y, x2, y, CAD_CDIM, 0.55));
  s.push(_ln(x1, y, x1 + 3.2, y - 1.3, CAD_C, 0.6));
  s.push(_ln(x1, y, x1 + 3.2, y + 1.3, CAD_C, 0.6));
  s.push(_ln(x2, y, x2 - 3.2, y - 1.3, CAD_C, 0.6));
  s.push(_ln(x2, y, x2 - 3.2, y + 1.3, CAD_C, 0.6));
  const mid = +((x1 + x2) * 0.5).toFixed(1);
  s.push(_ln(mid, y - 1.5, mid, y + 1.5, CAD_CDIM, 0.5));
  return s.join('');
}
function _dimV(x, y1, y2, extX1, extX2) {
  const s = [];
  s.push(_ln(extX1, y1, x + (x < extX1 ? -1.8 : 1.8), y1, CAD_CDIM, 0.5));
  s.push(_ln(extX2, y2, x + (x < extX2 ? -1.8 : 1.8), y2, CAD_CDIM, 0.5));
  s.push(_ln(x, y1, x, y2, CAD_CDIM, 0.55));
  s.push(_ln(x, y1, x - 1.2, y1 + 2.8, CAD_C, 0.6));
  s.push(_ln(x, y1, x + 1.2, y1 + 2.8, CAD_C, 0.6));
  s.push(_ln(x, y2, x - 1.2, y2 - 2.8, CAD_C, 0.6));
  s.push(_ln(x, y2, x + 1.2, y2 - 2.8, CAD_C, 0.6));
  return s.join('');
}

let _cachedGridLayer = '';
function _getCadGridLayer() {
  if (_cachedGridLayer) return _cachedGridLayer;
  const g = [];
  g.push('<g class="cad-grid-layer" data-cad-grid="1">');
  g.push('<rect x="0.5" y="0.5" width="219" height="55" rx="1.5" fill="#121518" stroke="rgba(160, 224, 255, 0.18)" stroke-width="0.8"/>');
  for (let x = 5; x < 220; x += 5) {
    const major = x % 20 === 0;
    g.push(_ln(x, 1, x, 55, major ? 'rgba(160, 224, 255, 0.10)' : 'rgba(160, 224, 255, 0.055)', major ? 0.55 : 0.4));
  }
  for (let y = 5; y < 56; y += 5) {
    const major = y % 20 === 0;
    g.push(_ln(1, y, 219, y, major ? 'rgba(160, 224, 255, 0.10)' : 'rgba(160, 224, 255, 0.055)', major ? 0.55 : 0.4));
  }
  // Corner CAD registration brackets & ruler calibration ticks
  g.push(_pth('M3 9 V3 H9 M211 3 H217 V9 M3 47 V53 H9 M211 53 H217 V47', 'rgba(160, 224, 255, 0.46)', 0.7));
  for (let x = 20; x <= 200; x += 20) {
    g.push(_ln(x, 1, x, 3.2, 'rgba(160, 224, 255, 0.34)', 0.55));
    g.push(_ln(x, 52.8, x, 55, 'rgba(160, 224, 255, 0.34)', 0.55));
  }
  g.push('</g>');
  _cachedGridLayer = g.join('');
  return _cachedGridLayer;
}

export function normalizeWeaponCadKey(rawKey) {
  const k = String(rawKey || 'rifle').toLowerCase();
  if (k === 'grenade') return 'grenade';
  if (k === 'rpg' || k === 'atgm') return 'rpg';
  if (k === 'tank_gun') return 'tank_gun';
  if (k === 'autocannon') return 'autocannon';
  if (k === 'mortar' || k === 'mlrs') return 'mortar';
  if (k === 'fpv_fiber') return 'fpv_fiber';
  if (k === 'fpv' || k === 'recon') return 'fpv';
  if (k === 'ew') return 'ew';
  if (k === 'supply') return 'supply';
  return 'rifle';
}

function _buildAk74mCad() {
  const p = [];
  // Bore & receiver axis
  p.push(_ln(8, 21.5, 213, 21.5, CAD_CAXIS, 0.5, '6 2 1.3 2'));
  // 1. Folding polymer buttstock (x=14..58)
  p.push(_pth('M14 21.5 L14 35.5 L18 36.2 L55 27.5 L57.5 26.2 L57.5 20.5 L48 20.8 Z', CAD_W, 1.05));
  p.push(_ln(14, 21.5, 16.5, 21.5, CAD_W, 0.9));
  p.push(_ln(16.2, 22, 16.2, 35.6, CAD_C, 0.65));
  for (let sy = 23.5; sy <= 34.5; sy += 2.2) p.push(_ln(14, +sy.toFixed(1), 16.2, +sy.toFixed(1), CAD_C, 0.55));
  // Stock lightening recess + technical hatching + sling swivel + hinge pin
  p.push(_pth('M22 23.5 L47 22.8 L46 26.8 L22 31.2 Z', CAD_C, 0.6));
  for (let hx = 24; hx <= 44; hx += 3.3) p.push(_ln(+hx.toFixed(1), 23.4, +(hx - 2.4).toFixed(1), 29.2, CAD_CDIM, 0.45));
  p.push(_rc(20, 32.8, 4.5, 2.4, CAD_C, 0.6, 0.8));
  p.push(_ci(56.2, 21.8, 1.2, CAD_C, 0.6));
  p.push(_ci(56.2, 25.4, 1.0, CAD_C, 0.6));
  // 2. Stamped receiver & ribbed dust cover (x=58..116)
  p.push(_pth('M58 20.2 L62 16.4 H113 L116 19.4 V26.8 H58 Z', CAD_W, 1.08));
  p.push(_ln(59, 20.4, 115.5, 20.4, CAD_C, 0.65));
  p.push(_rc(56.3, 18.2, 1.8, 2.0, CAD_W, 0.75));
  // Dust cover stiffening ribs & magazine dimple
  for (const rx of [68, 76, 84, 92]) {
    p.push(_ln(rx, 17.5, rx + 4.5, 17.5, CAD_C, 0.6));
    p.push(_ln(rx, 18.9, rx + 4.5, 18.9, CAD_C, 0.5));
  }
  p.push(_el(101, 23.8, 5.2, 1.5, CAD_C, 0.55));
  // Bolt carrier, charging handle, fire selector & rivets
  p.push(_pth('M94 18.2 H112 V20.2 H94 Z', CAD_C, 0.65));
  p.push(_pth('M105 18.8 L108.5 16.6 H111.5 L109.5 19.6', CAD_W, 0.9));
  p.push(_pth('M74 22.4 L96 21.8 L97 23.3 L74 23.8 Z', CAD_C, 0.65));
  p.push(_ci(74.5, 23.1, 1.3, CAD_W, 0.7));
  for (const [rvx, rvy] of [[61.5, 22.2], [61.5, 25.2], [82, 25.3], [111.5, 22.0], [111.5, 25.2]]) {
    p.push(_ci(rvx, rvy, 0.7, CAD_C, 0.55));
  }
  // 3. Pistol grip & trigger group (x=62..88)
  p.push(_pth('M64 26.8 L58.5 43.8 L66.8 45.2 L72.5 26.8', CAD_W, 1.0));
  for (let gy = 29; gy <= 42; gy += 2.1) {
    const dx = (gy - 27) * 0.34;
    p.push(_ln(+(65.2 - dx).toFixed(1), gy, +(70.4 - dx).toFixed(1), gy + 0.6, CAD_C, 0.5));
  }
  p.push(_pth('M72.5 26.8 L74 33.2 H84.5 L86 26.8', CAD_W, 0.85));
  p.push(_pth('M78.5 27.2 Q77.2 30.5 79.8 32.2', CAD_W, 0.9));
  p.push(_ln(86.2, 26.8, 87.2, 29.8, CAD_W, 0.85));
  // 4. Curved 30-round 5.45mm magazine with ribs (x=88..116, y=26.8..50)
  p.push(_pth('M88.5 26.8 C90 35.5 95.5 44.2 103.5 50.2 L113.2 47.4 C105.6 41.8 100.8 34.2 99.5 26.8 Z', CAD_W, 1.05));
  p.push(_ln(102.5, 50.4, 114.2, 47.1, CAD_W, 0.95));
  for (let mi = 0; mi < 6; mi++) {
    const t = (mi + 1) / 7;
    const xL = +(89.8 + t * 13.2).toFixed(1);
    const yL = +(27.6 + t * 20.4).toFixed(1);
    p.push(_ln(xL, yL, +(xL + 7.8).toFixed(1), +(yL - 2.1).toFixed(1), CAD_C, 0.55));
  }
  p.push(_ci(107.8, 45.2, 0.75, CAD_C, 0.55));
  // 5. Rear sight block, corrugated gas tube & ribbed handguard (x=116..156)
  p.push(_pth('M116 19.2 L118 14.5 H127.5 L129 17.6 H116', CAD_W, 0.95));
  p.push(_ln(117, 14.2, 128.5, 13.6, CAD_W, 0.9));
  p.push(_rc(122.5, 12.8, 2.6, 1.8, CAD_C, 0.6));
  // Gas tube + lower polymer handguard
  p.push(_pth('M128.5 16.6 H154.5 L156 18.2 V19.8 H128.5 Z', CAD_W, 0.9));
  for (const vx of [133, 138, 143, 148]) p.push(_ln(vx, 17.2, vx + 2.5, 19.2, CAD_C, 0.55));
  p.push(_pth('M116 20.2 H155.5 L156.5 25.4 L152 26.6 H118.5 L116 25.2 Z', CAD_W, 1.0));
  p.push(_rc(155.2, 19.5, 2.2, 6.2, CAD_C, 0.65));
  for (let rx = 122; rx <= 149; rx += 4.5) p.push(_ln(rx, 21.2, rx, 25.6, CAD_C, 0.55));
  // 6. Barrel, 45° gas block, cleaning rod, front sight tower & AK-74 DTK muzzle brake (x=157..206)
  p.push(_rc(157.4, 20.4, 36.6, 2.3, CAD_W, 0.95));
  p.push(_pth('M157.4 20.4 L160.5 16.2 H166.5 L168.5 20.4', CAD_W, 0.95));
  p.push(_pth('M162 22.7 V25.2 H166.5 V22.7', CAD_C, 0.65));
  p.push(_ln(157.4, 24.0, 191.5, 24.0, CAD_C, 0.65)); // cleaning rod
  // Front sight A-tower
  p.push(_pth('M186.5 20.4 L188.5 11.2 H192.5 L193.8 20.4', CAD_W, 1.0));
  p.push(_ln(190.5, 11.2, 190.5, 15.8, CAD_C, 0.65));
  p.push(_ln(189.2, 13.8, 191.8, 13.8, CAD_C, 0.55));
  // Slotted 2-chamber DTK muzzle brake (x=194..206)
  p.push(_rc(194, 19.5, 12.2, 4.1, CAD_W, 1.02, 0.5));
  p.push(_rc(197.2, 20.3, 2.4, 2.5, CAD_C, 0.6));
  p.push(_rc(201.4, 20.3, 2.6, 2.5, CAD_C, 0.6));
  p.push(_ln(196, 19.5, 196, 23.6, CAD_C, 0.6));
  p.push(_ln(204.8, 19.5, 204.8, 23.6, CAD_C, 0.6));
  // 7. CAD Dimension callouts
  p.push(_dimH(14, 206.2, 6.5, 19.5, 18.0));
  p.push(_dimH(157.4, 206.2, 33.5, 25.0, 25.0));
  p.push(_dimV(8.5, 16.4, 45.2, 58, 58));
  return p.join('');
}

function _buildGrenadeF1Cad() {
  const p = [];
  // Left view: F-1 elevation profile with UZRGM fuze (cx=84, cy=32)
  p.push(_ln(84, 3, 84, 52, CAD_CAXIS, 0.5, '5 2 1.2 2'));
  p.push(_ln(58, 32.5, 114, 32.5, CAD_CAXIS, 0.5, '5 2 1.2 2'));
  // Serrated cast-iron pineapple body outline & fragmentation bosses
  p.push(_el(84, 33, 14.8, 16.2, CAD_W, 1.12));
  p.push(_el(84, 33, 12.6, 14.0, CAD_C, 0.5, '2.5 2'));
  // Horizontal fragmentation grooves (4 latitude bands)
  for (const gy of [22.5, 28.0, 33.5, 39.0, 44.2]) {
    const dy = (gy - 33) / 16.2;
    const hw = Math.sqrt(Math.max(0, 1 - dy * dy)) * 14.6;
    p.push(_ln(+(84 - hw).toFixed(1), gy, +(84 + hw).toFixed(1), gy, CAD_C, 0.65));
  }
  // Longitudinal curved meridian grooves (5 meridians)
  for (const off of [-9.5, -4.8, 0, 4.8, 9.5]) {
    p.push(_pth(`M${+(84 + off * 0.45).toFixed(1)} 17.2 Q${+(84 + off * 1.15).toFixed(1)} 33 ${+(84 + off * 0.45).toFixed(1)} 48.8`, CAD_C, 0.6));
  }
  // Serration notches on left & right silhouettes
  for (const ny of [22.5, 28.0, 33.5, 39.0]) {
    p.push(_ln(68.2, ny - 0.8, 70.2, ny, CAD_W, 0.75));
    p.push(_ln(99.8, ny - 0.8, 97.8, ny, CAD_W, 0.75));
  }
  // Neck & UZRGM fuze assembly + striker collar + safety spoon + pin ring
  p.push(_rc(79.2, 13.8, 9.6, 3.4, CAD_W, 0.95));
  p.push(_rc(80.6, 6.2, 6.8, 7.6, CAD_W, 0.95));
  p.push(_rc(78.8, 9.2, 10.4, 2.0, CAD_C, 0.65));
  p.push(_ln(82, 4.6, 86, 4.6, CAD_W, 0.9));
  p.push(_ln(82, 4.6, 82, 6.2, CAD_W, 0.85));
  p.push(_ln(86, 4.6, 86, 6.2, CAD_W, 0.85));
  // Curved safety lever (spoon) hugging right contour
  p.push(_pth('M86 5.2 H95.5 L104.5 14.5 L108.5 34.5 L105.5 39.5 L103.5 38.2 L105.8 33.8 L102 15.6 L94 7.4 H87.4', CAD_W, 0.98));
  // Safety cotter pin & double pull ring on left
  p.push(_ln(74, 8.2, 88.5, 8.2, CAD_C, 0.7));
  p.push(_ci(70.5, 9.6, 5.2, CAD_W, 0.95));
  p.push(_ci(70.5, 9.6, 3.9, CAD_C, 0.55));

  // Right view: Cross-section fragmentation plan view (cx=166, cy=29, r=16)
  p.push(_ln(144, 29, 188, 29, CAD_CAXIS, 0.5, '4 2 1.2 2'));
  p.push(_ln(166, 7, 166, 51, CAD_CAXIS, 0.5, '4 2 1.2 2'));
  p.push(_ci(166, 29, 16.0, CAD_W, 1.05));
  p.push(_ci(166, 29, 11.2, CAD_C, 0.7));
  p.push(_ci(166, 29, 4.0, CAD_W, 0.85));
  p.push(_ci(166, 29, 2.2, CAD_C, 0.6));
  // 8 radial fragmentation grooves & cast-iron wall hatching
  for (let a = 0; a < 8; a++) {
    const rad = (a * Math.PI) / 4;
    const c = Math.cos(rad), s = Math.sin(rad);
    p.push(_ln(+(166 + c * 11.2).toFixed(1), +(29 + s * 11.2).toFixed(1), +(166 + c * 16.8).toFixed(1), +(29 + s * 16.8).toFixed(1), CAD_W, 0.75));
    const rad2 = rad + Math.PI / 8;
    const c2 = Math.cos(rad2), s2 = Math.sin(rad2);
    p.push(_ln(+(166 + c2 * 11.6).toFixed(1), +(29 + s2 * 11.6).toFixed(1), +(166 + c2 * 15.6).toFixed(1), +(29 + s2 * 15.6).toFixed(1), CAD_CDIM, 0.45));
  }
  // Explosive charge cross-hatching inside cavity
  for (const off of [-6, -3, 3, 6]) {
    p.push(_ln(158, 29 + off, 174, 29 + off, CAD_CDIM, 0.42, '2 2'));
  }
  // Dimension lines
  p.push(_dimV(46, 4.6, 49.2, 78, 76));
  p.push(_dimH(69.2, 98.8, 52.2, 40, 40));
  p.push(_dimH(150, 182, 8.2, 22, 22));
  return p.join('');
}

function _buildRpg7Cad() {
  const p = [];
  // Bore centerline
  p.push(_ln(8, 23, 212, 23, CAD_CAXIS, 0.5, '6 2 1.3 2'));
  // 1. PG-7VL 93mm over-caliber HEAT warhead loaded in muzzle (x=13..82)
  p.push(_rc(13, 21.8, 7.5, 2.4, CAD_W, 0.9)); // VP-7M piezo nose fuze
  p.push(_ln(11, 23, 13, 23, CAD_W, 1.0));
  p.push(_pth('M20.5 21.4 L45 12.6 H54.5 L70 20.4 H82 V25.6 H70 L54.5 33.4 H45 L20.5 24.6 Z', CAD_W, 1.08));
  // Internal shaped-charge copper Monroe cone liner (cyan cutaway!)
  p.push(_pth('M45.5 13.4 L28.5 23 L45.5 32.6', CAD_C, 0.75, 'none', '2.5 1.5'));
  p.push(_pth('M48.5 13.4 L32 23 L48.5 32.6', CAD_CDIM, 0.55));
  p.push(_ln(45, 12.6, 45, 33.4, CAD_C, 0.65));
  p.push(_ln(54.5, 12.6, 54.5, 33.4, CAD_C, 0.65));
  for (let hx = 47; hx <= 53; hx += 2) p.push(_ln(hx, 13.5, hx, 32.5, CAD_CDIM, 0.42));
  // Stabilizer collar & jet nozzle rings on PG-7 tail
  for (const tx of [72, 75, 78]) p.push(_ln(tx, 20.4, tx, 25.6, CAD_C, 0.6));
  // 2. RPG-7V launcher barrel, blast chamber, wooden heat shield & Venturi nozzle (x=82..206)
  p.push(_rc(82, 19.4, 3.2, 7.2, CAD_W, 0.95)); // muzzle collar
  p.push(_rc(85.2, 20.2, 48.8, 5.6, CAD_W, 1.02)); // forward 40mm barrel
  // Expanded blast chamber + heat shield (x=134..172)
  p.push(_pth('M134 20.2 L139 18.4 H168 L173 20.2 V25.8 L168 27.6 H139 L134 25.8 Z', CAD_W, 1.05));
  for (const bx of [141, 153, 165]) {
    p.push(_rc(bx, 17.8, 2.2, 10.4, CAD_C, 0.65));
  }
  for (let wx = 144.5; wx <= 163; wx += 3.2) p.push(_ln(+wx.toFixed(1), 19.2, +(wx - 1.5).toFixed(1), 26.8, CAD_CDIM, 0.45));
  // Rear tube & flared Venturi exhaust bell (x=173..206)
  p.push(_rc(173, 20.2, 20, 5.6, CAD_W, 1.0));
  p.push(_pth('M193 20.2 L204.5 15.8 V30.2 L193 25.8 Z', CAD_W, 1.08));
  p.push(_rc(204.5, 15.2, 2.0, 15.6, CAD_W, 0.95));
  for (let vy = 17.5; vy <= 28.5; vy += 2.2) p.push(_ln(195, 23, 204.2, +vy.toFixed(1), CAD_CDIM, 0.45));
  // 3. PGO-7V optical sight + iron sights + twin grips & trigger mechanism
  p.push(_pth('M87 20.2 L88.5 13.5 H91.5 L92.5 20.2', CAD_W, 0.85)); // front iron sight
  p.push(_pth('M146 18.4 V14.2 H149.5 V18.4', CAD_W, 0.85)); // rear sight leaf
  // PGO-7V scope on dovetail bracket
  p.push(_pth('M116 20.2 L118 14.5 H125 L126.5 20.2', CAD_C, 0.7));
  p.push(_rc(111, 9.2, 18.5, 5.3, CAD_W, 0.95, 0.8));
  p.push(_rc(108.2, 9.8, 2.8, 4.1, CAD_C, 0.65));
  p.push(_rc(129.5, 8.8, 3.2, 6.1, CAD_C, 0.65));
  p.push(_rc(118.5, 7.2, 3.6, 2.0, CAD_C, 0.6));
  p.push(_ln(114, 11.8, 126, 11.8, CAD_C, 0.5));
  // Front trigger grip & hammer + rear steadying grip
  p.push(_pth('M97 25.8 L93.5 44.5 L100.5 45.6 L104.2 25.8', CAD_W, 0.98));
  for (let gy = 29; gy <= 42; gy += 2.5) p.push(_ln(95.5, gy, 101.5, gy + 0.5, CAD_C, 0.5));
  p.push(_pth('M104.2 25.8 L105.5 31.8 H113.5 L114.5 25.8', CAD_W, 0.85));
  p.push(_pth('M108.5 26.2 Q107.5 29.2 109.8 30.8', CAD_W, 0.85));
  p.push(_pth('M95.5 25.8 L93.2 28.2 L95.8 29.2', CAD_C, 0.65)); // hammer spur
  p.push(_pth('M127.5 25.8 L124.8 43.8 L131.2 44.8 L134.2 25.8', CAD_W, 0.95));
  for (let gy = 29; gy <= 41; gy += 2.5) p.push(_ln(126.5, gy, 132.0, gy + 0.5, CAD_C, 0.5));
  // Dimension lines
  p.push(_dimH(13, 206.5, 50.5, 34, 31));
  p.push(_dimH(13, 82, 5.2, 12, 18));
  p.push(_dimV(7.2, 12.6, 33.4, 44, 44));
  return p.join('');
}

function _build125mmShellCad() {
  const p = [];
  // Common 125mm bore axis (STRICTLY 0 tank hull/turret/tracks!)
  p.push(_ln(6, 28, 214, 28, CAD_CAXIS, 0.5, '6 2 1.3 2'));

  // 1. Left: 125mm 2A46M smoothbore muzzle cutaway section (x=10..48)
  p.push(_pth('M10 15.5 L12.5 19.5 L9.5 24 L12 28 L9.5 32.5 L12.5 36.5 L10 40.5', CAD_C, 0.65)); // break line
  p.push(_rc(11, 16.8, 35, 4.2, CAD_W, 0.98)); // upper barrel wall
  p.push(_rc(11, 35.0, 35, 4.2, CAD_W, 0.98)); // lower barrel wall
  p.push(_ln(46, 21.0, 46, 35.0, CAD_W, 0.95)); // muzzle face
  p.push(_rc(43.2, 15.6, 3.6, 24.8, CAD_C, 0.7)); // muzzle collar & MRS boss
  p.push(_rc(40.5, 12.6, 4.5, 3.0, CAD_W, 0.85)); // muzzle reference sensor
  for (let hx = 13; hx <= 41; hx += 3.5) {
    p.push(_ln(hx, 16.8, hx + 2.6, 21.0, CAD_C, 0.5));
    p.push(_ln(hx, 35.0, hx + 2.6, 39.2, CAD_C, 0.5));
  }

  // 2. Center: 4Zh40 Separate-Loading Propellant Charge Case (x=56..108)
  p.push(_rc(55.5, 17.6, 3.8, 20.8, CAD_W, 1.05)); // brass stub base flange
  p.push(_rc(53.8, 25.5, 1.7, 5.0, CAD_C, 0.7)); // primer boss
  p.push(_rc(59.3, 19.0, 46.5, 18.0, CAD_W, 1.02, 0.8)); // combustible charge case
  p.push(_ln(102.5, 19.0, 102.5, 37.0, CAD_C, 0.65));
  p.push(_pth('M105.8 19.6 C108.6 22 108.6 34 105.8 36.4', CAD_W, 0.9));
  // Internal tubular propellant grain bundle hatching
  for (let py = 21.5; py <= 34.5; py += 2.6) {
    p.push(_ln(62, +py.toFixed(1), 100, +py.toFixed(1), CAD_CDIM, 0.48, '5 2'));
  }
  for (const cx of [70, 82, 94]) p.push(_ln(cx, 19.0, cx, 37.0, CAD_C, 0.55));

  // 3. Right: 125mm 3OF26 Fin-Stabilized HE-FRAG Projectile (x=116..207)
  // Tail fin hub & 4 stabilizer blades
  p.push(_rc(118, 25.2, 18, 5.6, CAD_W, 0.95));
  p.push(_pth('M118 25.2 L115.5 16.4 H123.5 L131 25.2', CAD_W, 0.95));
  p.push(_pth('M118 30.8 L115.5 39.6 H123.5 L131 30.8', CAD_W, 0.95));
  p.push(_ln(117.5, 19.5, 127, 25.2, CAD_C, 0.55));
  p.push(_ln(117.5, 36.5, 127, 30.8, CAD_C, 0.55));
  p.push(_ln(116, 28, 134, 28, CAD_W, 0.75)); // horizontal fin blade edge
  // Boat-tail, copper driving/obturating bands & cylindrical steel shell body
  p.push(_pth('M136 25.2 L141 19.2 H175 C186 19.2 195.5 22.8 200.5 25.8 L206.5 26.8 V29.2 L200.5 30.2 C195.5 33.2 186 36.8 175 36.8 H141 L136 30.8 Z', CAD_W, 1.1));
  // Driving bands (x=143..148)
  p.push(_rc(143, 18.5, 2.2, 19.0, CAD_C, 0.7));
  p.push(_rc(146.5, 18.5, 2.2, 19.0, CAD_C, 0.7));
  // Internal A-IX-2 explosive cavity & booster cutaway (cyan dashed)
  p.push(_pth('M150.5 21.4 H174.5 C183 21.4 190.5 24.0 194.5 26.2 V29.8 C190.5 32.0 183 34.6 174.5 34.6 H150.5 Z', CAD_C, 0.65, 'none', '3 1.8'));
  for (let sx = 154; sx <= 174; sx += 4) p.push(_ln(sx, 21.8, sx - 2.5, 34.2, CAD_CDIM, 0.42));
  // V-429 point-detonating nose fuze collar & wrench slot
  p.push(_ln(194.5, 23.0, 194.5, 33.0, CAD_C, 0.65));
  p.push(_ln(200.5, 25.8, 200.5, 30.2, CAD_W, 0.8));

  // Dimension lines (caliber & separate-loading lengths)
  p.push(_dimH(55.5, 107.8, 7.2, 17, 19));
  p.push(_dimH(115.5, 206.5, 7.2, 16, 25));
  p.push(_dimH(11, 206.5, 49.5, 40, 31));
  p.push(_dimV(212, 19.2, 36.8, 178, 178));
  return p.join('');
}

function _buildAutocannon2A72Cad() {
  const p = [];
  // Bore axis (STRICTLY 0 APC/BTR wheels or hull!)
  p.push(_ln(8, 22, 213, 22, CAD_CAXIS, 0.5, '6 2 1.3 2'));

  // 1. Milled 2A72 receiver, dual-feed shuttle & trunnion cradle (x=14..78)
  p.push(_rc(18, 15.2, 58, 13.6, CAD_W, 1.08, 0.6));
  p.push(_rc(13.5, 18.0, 4.5, 8.0, CAD_W, 0.95)); // rear hydraulic buffer
  p.push(_ln(22, 15.2, 22, 28.8, CAD_C, 0.6));
  p.push(_rc(25, 17.6, 24, 4.2, CAD_C, 0.6)); // bolt carrier guide slot
  p.push(_rc(32, 28.8, 18, 5.8, CAD_W, 0.9)); // solenoid sear & trigger unit
  p.push(_ci(28, 25.5, 1.3, CAD_C, 0.6));
  p.push(_ci(46, 25.5, 1.3, CAD_C, 0.6));
  // Dual-belt feed selector block (x=53..74)
  p.push(_rc(53, 12.6, 20, 17.2, CAD_W, 1.0));
  p.push(_ci(59, 17.5, 2.2, CAD_C, 0.65));
  p.push(_ci(67, 17.5, 2.2, CAD_C, 0.65));
  p.push(_ln(53, 21.8, 73, 21.8, CAD_C, 0.6));

  // 2. Coaxial recoil return spring shroud around breech end of barrel (x=76..112)
  p.push(_rc(76, 17.8, 34, 8.4, CAD_W, 0.98));
  for (let cx = 78.5; cx <= 107.5; cx += 2.9) {
    p.push(_ln(+cx.toFixed(1), 18.2, +(cx + 1.4).toFixed(1), 25.8, CAD_C, 0.55));
  }
  p.push(_rc(110, 16.8, 3.2, 10.4, CAD_W, 0.95)); // front trunnion collar

  // 3. Long slender 30mm barrel + barrel support clamp + cooling/fluting ribs + slotted muzzle brake (x=113..207)
  p.push(_rc(113.2, 20.3, 79.8, 3.4, CAD_W, 1.02));
  p.push(_rc(138, 19.0, 4.2, 6.0, CAD_C, 0.7)); // barrel guide collar
  p.push(_ln(118, 21.3, 190, 21.3, CAD_C, 0.45)); // barrel fluting line
  p.push(_ln(118, 22.7, 190, 22.7, CAD_C, 0.45)); // lower barrel fluting line
  for (let bx = 116; bx <= 134; bx += 2.5) p.push(_ln(bx, 20.3, bx, 23.7, CAD_CDIM, 0.45)); // breech cooling fins
  // Slotted 30mm muzzle brake (x=193..207)
  p.push(_pth('M193 19.2 H205.5 L207 20.2 V23.8 L205.5 24.8 H193 Z', CAD_W, 1.05));
  for (const mx of [196, 199.5, 203]) p.push(_rc(mx, 20.1, 1.8, 3.8, CAD_C, 0.6));

  // 4. Linked 30x165mm ammunition belt feeding into receiver (5 detailed rounds, x=52..90, y=29..51)
  p.push(_pth('M57 29.8 C57 38 64 44 76 47', CAD_C, 0.6, 'none', '2 1.5'));
  const rounds = [
    [55, 32.5],
    [57.5, 37.0],
    [61.5, 41.2],
    [67.0, 44.8],
    [73.5, 47.6]
  ];
  for (let i = 0; i < rounds.length; i++) {
    const [rx, ry] = rounds[i];
    // Brass case + link clip + bottleneck + 30mm AP/HEI projectile cone
    p.push(_rc(rx, ry - 1.5, 11.5, 3.0, CAD_W, 0.8));
    p.push(_rc(rx + 3.8, ry - 1.9, 3.4, 3.8, CAD_C, 0.6));
    p.push(_pth(`M${rx + 11.5} ${+(ry - 1.4).toFixed(1)} L${rx + 14} ${+(ry - 1.0).toFixed(1)} L${rx + 19.5} ${ry} L${rx + 14} ${+(ry + 1.0).toFixed(1)} L${rx + 11.5} ${+(ry + 1.4).toFixed(1)}`, CAD_W, 0.8));
    p.push(_ln(rx + 0.8, ry - 1.5, rx + 0.8, ry + 1.5, CAD_C, 0.55));
  }

  // Dimension lines
  p.push(_dimH(13.5, 207, 6.2, 17, 18));
  p.push(_dimH(113.2, 207, 33.5, 25, 26));
  p.push(_dimV(8.5, 12.6, 34.6, 52, 32));
  return p.join('');
}

function _buildMortar82mmCad() {
  const p = [];
  // STRICTLY 0 human/crew silhouettes!
  // Left Panel (x=12..114): Large Detailed Profile of 82mm O-832DU Finned Mortar Bomb
  p.push(_ln(10, 27, 116, 27, CAD_CAXIS, 0.5, '5 2 1.2 2'));
  // Stabilizer tail fins & perforated ignition boom (x=15..48)
  p.push(_rc(17, 25.0, 31, 4.0, CAD_W, 0.92));
  p.push(_pth('M17 25.0 L15 16.5 H28 L34 25.0', CAD_W, 0.98));
  p.push(_pth('M17 29.0 L15 37.5 H28 L34 29.0', CAD_W, 0.98));
  p.push(_ln(16, 20.5, 31, 25.0, CAD_C, 0.55));
  p.push(_ln(16, 33.5, 31, 29.0, CAD_C, 0.55));
  p.push(_ln(15, 27.0, 33, 27.0, CAD_W, 0.75));
  // Vent holes & supplementary ring propellant increments on tail boom
  for (const vx of [36.5, 40.5, 44.5]) {
    p.push(_ci(vx, 27, 0.85, CAD_C, 0.55));
    p.push(_rc(vx - 1.0, 22.8, 2.0, 8.4, CAD_C, 0.55, 0.5));
  }
  // Teardrop 82mm cast-iron fragmentation body + gas-check bourrelet rings + M-6 nose fuze (x=48..111)
  p.push(_pth('M48 25.0 C55 18.2 66 15.6 77 15.6 C87 15.6 96 19.2 101.5 24.2 L109.5 25.4 L111.5 27 L109.5 28.6 L101.5 29.8 C96 34.8 87 38.4 77 38.4 C66 38.4 55 35.8 48 29.0 Z', CAD_W, 1.1));
  // 4 machined gas-check obturating grooves at max diameter
  for (const gx of [73, 75.2, 77.4, 79.6]) p.push(_ln(gx, 15.7, gx, 38.3, CAD_C, 0.6));
  // Internal TNT cavity cutaway + M-6 fuze collar
  p.push(_pth('M55 24.5 C61 19.8 70 18.2 78 18.2 C86 18.2 93 20.8 97.5 24.6 V29.4 C93 33.2 86 35.8 78 35.8 C70 35.8 61 34.2 55 29.5 Z', CAD_C, 0.6, 'none', '3 1.8'));
  p.push(_ln(101.5, 24.2, 101.5, 29.8, CAD_W, 0.85));
  p.push(_ln(106.5, 24.9, 106.5, 29.1, CAD_C, 0.65));
  for (let hx = 60; hx <= 90; hx += 6) p.push(_ln(hx, 18.6, hx - 3, 35.4, CAD_CDIM, 0.4));

  // Center CAD sheet divider
  p.push(_ln(122, 5, 122, 51, 'rgba(160, 224, 255, 0.22)', 0.55, '2 2'));

  // Right Panel (x=130..208): 82mm 2B14 "Podnos" Mortar Tube, Bipod & Baseplate Schematic
  // Stamped circular baseplate with ground spades
  p.push(_pth('M131 47.5 L136 44.5 H153 L158 47.5 Z', CAD_W, 1.0));
  p.push(_ln(129, 47.5, 206, 47.5, CAD_CDIM, 0.55));
  p.push(_ln(135, 47.5, 133.5, 50.2, CAD_C, 0.65));
  p.push(_ln(144.5, 47.5, 144.5, 50.5, CAD_C, 0.65));
  p.push(_ln(154, 47.5, 155.5, 50.2, CAD_C, 0.65));
  p.push(_ci(144.5, 44.2, 2.2, CAD_W, 0.85)); // ball socket
  // Inclined 82mm mortar barrel ((144.5,44) -> (191,8))
  p.push(_pth('M143 42.6 L188.5 7.2 L192.2 11.4 L146.7 46.8 Z', CAD_W, 1.08));
  p.push(_ln(141, 46.8, 195, 4.8, CAD_CAXIS, 0.5, '5 2 1.2 2'));
  p.push(_el(190.4, 9.3, 1.6, 2.9, CAD_C, 0.7)); // muzzle ring
  // Barrel clamp collar, shock absorbers, traverse mechanism & MPM-44M optical sight
  p.push(_pth('M169 21.6 L173.2 26.4', CAD_W, 1.1));
  p.push(_rc(165.5, 16.5, 5.0, 4.4, CAD_C, 0.7)); // MPM-44M sight
  p.push(_ln(171.5, 24.5, 177.5, 28.5, CAD_C, 0.75)); // shock absorber
  // Bipod legs, elevation screw & cross chain
  p.push(_ln(177.5, 28.5, 165, 47.5, CAD_W, 0.98));
  p.push(_ln(177.5, 28.5, 196, 47.5, CAD_W, 0.98));
  p.push(_ln(177.5, 28.5, 180.5, 43.5, CAD_C, 0.65)); // elevation screw column
  p.push(_ln(169.5, 40.5, 189.2, 40.5, CAD_C, 0.55, '2 1.5')); // bipod chain
  // Elevation sector arc + degree ticks + traverse handwheel + shock-spring coils
  p.push(_pth('M168 47.5 A23 23 0 0 0 162.5 32.8', CAD_C, 0.6, 'none', '2.5 1.8'));
  for (let ti = 0; ti < 6; ti++) {
    const ang = (-0.2 - ti * 0.12);
    const rx1 = +(145 + Math.cos(ang) * 21.5).toFixed(1);
    const ry1 = +(47.5 + Math.sin(ang) * 21.5).toFixed(1);
    const rx2 = +(145 + Math.cos(ang) * 24.0).toFixed(1);
    const ry2 = +(47.5 + Math.sin(ang) * 24.0).toFixed(1);
    p.push(_ln(rx1, ry1, rx2, ry2, CAD_CDIM, 0.5));
  }
  p.push(_ci(181.2, 34.0, 2.1, CAD_C, 0.6)); // traverse handwheel
  for (let ci = 0; ci < 7; ci++) {
    const sx = +(153 + ci * 2.5).toFixed(1);
    const sy = +(34.8 - ci * 1.95).toFixed(1);
    p.push(_ln(sx, sy, +(sx + 2.2).toFixed(1), +(sy + 2.6).toFixed(1), CAD_CDIM, 0.45)); // barrel cooling bands
  }
  for (let fi = 0; fi < 5; fi++) {
    const fx = +(18 + fi * 3.2).toFixed(1);
    p.push(_ln(fx, 16.5, fx, 25.0, CAD_CDIM, 0.42)); // upper fin stiffeners
    p.push(_ln(fx, 29.0, fx, 37.5, CAD_CDIM, 0.42)); // lower fin stiffeners
  }

  // Dimension lines
  p.push(_dimH(15, 111.5, 7.2, 16, 25));
  p.push(_dimV(8, 15.6, 38.4, 72, 72));
  p.push(_dimV(204, 7.2, 47.5, 191, 196));
  return p.join('');
}

function _buildFpvDroneCad(isFiberOptic = false) {
  const p = [];
  // STRICTLY 0 human/operator silhouettes! 3/4 Tactical Strike FPV Quadcopter + Underslung PG-7V Warhead
  p.push(_ln(22, 24, 198, 24, CAD_CAXIS, 0.45, '5 2 1.2 2'));
  p.push(_ln(110, 4, 110, 52, CAD_CAXIS, 0.45, '5 2 1.2 2'));

  // 1. 4 Carbon X-frame arms & 4 Brushless motors + propellers + rotor tip-path envelopes
  const motors = [
    { x: 48, y: 14, rx: 22, ry: 5.0 },  // front-left
    { x: 158, y: 12, rx: 21, ry: 4.8 }, // rear-left
    { x: 60, y: 31, rx: 23, ry: 5.4 },  // front-right
    { x: 172, y: 29, rx: 22, ry: 5.2 }  // rear-right
  ];
  // Carbon arms from central stack (108, 21)
  p.push(_pth('M96 19.5 L48 14 L50 16.2 L98 22', CAD_W, 0.95));
  p.push(_pth('M120 19.0 L158 12 L159 14.2 L121 21.2', CAD_W, 0.95));
  p.push(_pth('M98 22.8 L60 31 L63 32.6 L102 24.5', CAD_W, 1.0));
  p.push(_pth('M120 22.5 L172 29 L170 31.2 L118 24.6', CAD_W, 1.0));

  for (const m of motors) {
    // Rotor disc envelope (cyan dashed ellipse) + inner hub ring + stator spokes
    p.push(_el(m.x, m.y - 2.2, m.rx, m.ry, CAD_C, 0.6, '3 2'));
    p.push(_el(m.x, m.y - 2.2, +(m.rx * 0.45).toFixed(1), +(m.ry * 0.45).toFixed(1), CAD_CDIM, 0.42, '1.5 2'));
    // Motor bell & stator windings
    p.push(_rc(m.x - 3.6, m.y - 2.0, 7.2, 4.2, CAD_W, 0.9, 0.6));
    p.push(_ln(m.x - 1.8, m.y - 2.0, m.x - 1.8, m.y + 2.2, CAD_C, 0.5));
    p.push(_ln(m.x + 1.8, m.y - 2.0, m.x + 1.8, m.y + 2.2, CAD_C, 0.5));
    p.push(_ln(m.x, m.y - 4.4, m.x, m.y - 2.0, CAD_W, 0.9));
    // Swept 2-blade propeller
    p.push(_pth(`M${m.x - m.rx + 2} ${+(m.y - 2.6).toFixed(1)} Q${m.x - 7} ${+(m.y - 5.2).toFixed(1)} ${m.x} ${+(m.y - 2.3).toFixed(1)} Q${m.x + 7} ${+(m.y + 0.4).toFixed(1)} ${m.x + m.rx - 2} ${+(m.y - 1.8).toFixed(1)}`, CAD_W, 0.85));
    p.push(_ci(m.x, m.y - 2.3, 1.1, CAD_C, 0.6));
  }
  // Arm ESC wiring harness ticks along 4 arms
  for (let ai = 1; ai <= 4; ai++) {
    const t = ai / 5;
    p.push(_ln(+(96 - t * 44).toFixed(1), +(19.5 - t * 5).toFixed(1), +(97 - t * 44).toFixed(1), +(21.5 - t * 5).toFixed(1), CAD_CDIM, 0.48));
    p.push(_ln(+(120 + t * 34).toFixed(1), +(19.0 - t * 6).toFixed(1), +(121 + t * 34).toFixed(1), +(21.0 - t * 6).toFixed(1), CAD_CDIM, 0.48));
  }

  // 2. Central carbon sandwich frame, FC stack, top LiPo battery & front FPV gimbal camera
  p.push(_pth('M92 18.8 L125 17.6 L130 22.5 L97 23.8 Z', CAD_W, 1.05));
  p.push(_pth('M92 23.2 L125 22.0 L130 26.5 L97 27.8 Z', CAD_W, 0.95));
  for (const sx of [95, 106, 117, 126]) p.push(_ln(sx, 19, sx, 26.5, CAD_C, 0.6));
  // Top LiPo battery pack + strap + XT60 lead
  p.push(_pth('M99 12.6 L121 11.8 L124 17.6 L102 18.4 Z', CAD_W, 0.95));
  p.push(_ln(109, 12.1, 111.5, 18.1, CAD_C, 0.7));
  p.push(_ln(115, 11.9, 117.5, 17.9, CAD_C, 0.7));
  p.push(_pth('M123 14.5 C128 13 129 17 125 19.5', CAD_C, 0.6));
  // Front FPV camera + lens cone
  p.push(_rc(88.5, 19.4, 5.2, 4.8, CAD_W, 0.95));
  p.push(_rc(85.5, 20.4, 3.0, 2.8, CAD_C, 0.75));
  p.push(_ln(85, 21.2, 74, 17.5, CAD_CDIM, 0.45, '2 2'));
  p.push(_ln(85, 22.4, 74, 25.5, CAD_CDIM, 0.45, '2 2'));
  // Rear VTX RHCP lollipop antenna (or fiber-optic spool on БПЛА-2!)
  p.push(_ln(126, 18.2, 136, 6.5, CAD_W, 0.9));
  p.push(_ci(137, 5.5, 2.0, CAD_C, 0.75));
  if (isFiberOptic) {
    // Underslung rear cylindrical fiber-optic micro-spool + paying-out filament
    p.push(_rc(127, 27.5, 18, 6.2, CAD_C, 0.85, 1.0));
    for (let fx = 130; fx <= 142; fx += 2.4) p.push(_ln(fx, 27.6, fx, 33.6, CAD_CDIM, 0.5));
    p.push(_pth('M145 30.6 C160 32 178 39 204 36', CAD_C, 0.75));
  }

  // 3. Underslung PG-7V Cumulative Warhead + Mounting Straps + Nose Contact Fuze Whiskers (x=62..128, y=28..45)
  p.push(_ln(98, 26.8, 98, 39.8, CAD_C, 0.75)); // front clamp strap
  p.push(_ln(116, 26.2, 116, 38.2, CAD_C, 0.75)); // rear clamp strap
  p.push(_pth('M72 36.2 L91 29.8 H102 L119 33.5 H127 V37.8 H119 L102 42.6 H91 Z', CAD_W, 1.08));
  p.push(_pth('M91 30.5 L78 36.2 L91 41.9', CAD_C, 0.65, 'none', '2.5 1.5')); // internal HEAT cone
  p.push(_ln(91, 29.8, 91, 42.6, CAD_C, 0.6));
  p.push(_ln(102, 29.8, 102, 42.6, CAD_C, 0.6));
  // Nose piezo probe & twin contact-wire loop whiskers
  p.push(_ln(64, 36.2, 72, 36.2, CAD_W, 0.95));
  p.push(_el(63.5, 34.0, 2.8, 1.8, CAD_C, 0.7));
  p.push(_el(63.5, 38.4, 2.8, 1.8, CAD_C, 0.7));

  // Dimension lines
  p.push(_dimH(26, 194, 50.5, 18, 33));
  p.push(_dimV(16, 9.0, 42.6, 42, 88));
  return p.join('');
}

function _buildEwArrayCad() {
  const p = [];
  // STRICTLY 0 vehicle/truck silhouettes! Pure Directional EW Phased-Array + Yagi Boom + RF Lobes
  // 1. Pedestal mounting flange, pan-tilt azimuth/elevation gimbal & armored RF transceiver unit (x=24..82, y=28..50)
  p.push(_rc(44, 47.2, 34, 2.6, CAD_W, 1.0)); // mounting baseplate flange (no wheels/chassis!)
  p.push(_ln(48, 45.8, 48, 49.8, CAD_C, 0.65));
  p.push(_ln(74, 45.8, 74, 49.8, CAD_C, 0.65));
  p.push(_rc(54, 42.5, 14, 4.7, CAD_W, 0.95)); // azimuth turntable collar
  p.push(_pth('M57 42.5 L59 26.5 H65 L67 42.5', CAD_W, 1.0)); // gimbal yoke mast
  p.push(_ci(62, 26.5, 3.2, CAD_W, 0.95)); // elevation pivot hub
  p.push(_ci(62, 26.5, 1.2, CAD_C, 0.65));
  p.push(_pth('M54 29.5 A9.5 9.5 0 0 0 69.5 32.5', CAD_C, 0.6, 'none', '2 1.5')); // elevation gear arc
  // Armored RF amplifier junction box with heatsink fins + braided coax feeder loop
  p.push(_rc(24, 32.5, 24, 14.5, CAD_W, 0.98, 0.8));
  for (let fx = 27; fx <= 45; fx += 3) p.push(_ln(fx, 34.5, fx, 45.0, CAD_C, 0.55));
  p.push(_rc(28, 29.8, 5, 2.7, CAD_C, 0.65));
  p.push(_pth('M48 37.5 C55 37.5 54 22 65 21.5', CAD_C, 0.8)); // coax feed cable

  // 2. Directional Planar MIMO Patch Emitter Panel + Multi-Element Log-Periodic/Yagi Boom (x=48..148, y=9..33)
  // Inclined main waveguide boom ((48,29.5) -> (146,14.5))
  p.push(_ln(46, 29.8, 208, 5.0, CAD_CAXIS, 0.5, '6 2 1.3 2'));
  p.push(_pth('M48 28.4 L145.5 13.5 L146.2 16.0 L48.7 30.9 Z', CAD_W, 1.05));
  // Planar phased-array patch emitter box near hub + 3x3 microstrip dipole elements
  p.push(_pth('M64 16.8 L92 12.6 L95 25.4 L67 29.6 Z', CAD_W, 1.0));
  p.push(_ln(73.5, 15.4, 76.5, 28.2, CAD_C, 0.55));
  p.push(_ln(83.0, 14.0, 86.0, 26.8, CAD_C, 0.55));
  p.push(_ln(65.5, 23.2, 93.5, 19.0, CAD_C, 0.55));
  for (const [px, py] of [[69.5, 19.2], [79.0, 17.8], [88.2, 16.4], [71.0, 25.4], [80.5, 24.0], [89.8, 22.6]]) {
    p.push(_rc(px - 1.6, py - 1.2, 3.2, 2.4, CAD_CDIM, 0.48));
    p.push(_ci(px, py, 0.45, CAD_C, 0.45));
  }
  // Azimuth vernier graduation ticks on turntable collar & elevation arc ticks
  for (let gx = 55.5; gx <= 66.5; gx += 2.2) p.push(_ln(+gx.toFixed(1), 42.5, +gx.toFixed(1), 44.6, CAD_C, 0.5));
  for (let ri = 0; ri < 6; ri++) {
    const rx = +(154 + ri * 8.5).toFixed(1);
    const ry = +(13.5 - ri * 1.3).toFixed(1);
    p.push(_ln(rx, +(ry - 1.6).toFixed(1), rx, +(ry + 1.6).toFixed(1), CAD_CDIM, 0.48)); // range/dBi ticks along beam axis
  }
  // Rear reflector dipole + 7 graduated Yagi director elements perpendicular to boom
  const yagi = [
    [52, 29.0, 14.5],
    [99, 21.8, 11.8],
    [107, 20.6, 10.6],
    [115, 19.4, 9.5],
    [123, 18.1, 8.5],
    [131, 16.9, 7.6],
    [138.5, 15.8, 6.8],
    [145, 14.8, 6.0]
  ];
  for (const [bx, by, halfLen] of yagi) {
    // Perpendicular to (-15.3 deg) boom: dx = -sin*L, dy = cos*L (sin ~ -0.151, cos ~ 0.988)
    const dx = +(halfLen * 0.152).toFixed(1);
    const dy = +(halfLen * 0.988).toFixed(1);
    p.push(_ln(+(bx - dx).toFixed(1), +(by - dy).toFixed(1), +(bx + dx).toFixed(1), +(by + dy).toFixed(1), CAD_W, 0.92));
    p.push(_ci(bx, by, 0.9, CAD_C, 0.55));
  }

  // 3. Conical RF Jamming Beam Envelope, Wavefront Arcs & Carrier Modulation Sine (x=148..208)
  p.push(_ln(146, 14.8, 206, 2.8, CAD_CDIM, 0.5, '3 2'));
  p.push(_ln(146, 14.8, 206, 26.5, CAD_CDIM, 0.5, '3 2'));
  for (let wi = 0; wi < 5; wi++) {
    const r = 12 + wi * 11;
    const yTop = +(14.8 - r * 0.22).toFixed(1);
    const yBot = +(14.8 + r * 0.20).toFixed(1);
    const xArc = +(146 + r * 0.96).toFixed(1);
    p.push(_pth(`M${+(xArc - 2.2).toFixed(1)} ${yTop} A${r} ${r} 0 0 1 ${xArc} ${yBot}`, CAD_C, wi % 2 === 0 ? 0.85 : 0.6));
  }
  // High-frequency jamming carrier waveform along beam axis
  p.push(_pth('M150 14.2 Q154 10.2 158 13.0 T166 11.8 T174 10.5 T182 9.3 T190 8.1 T198 6.8', CAD_W, 0.72));

  // Dimension lines
  p.push(_dimH(24, 146, 52.0, 47.5, 22));
  p.push(_dimV(14, 12.6, 49.8, 50, 44));
  return p.join('');
}

function _buildSupplyCrateCad() {
  const p = [];
  p.push(_ln(16, 28, 204, 28, CAD_CAXIS, 0.45, '5 2 1.2 2'));
  p.push(_rc(44, 13, 132, 29, CAD_W, 1.08, 1.0));
  p.push(_rc(41, 11, 138, 4.5, CAD_W, 0.95));
  p.push(_ln(44, 21, 176, 21, CAD_C, 0.6));
  p.push(_ln(44, 36, 176, 36, CAD_C, 0.6));
  for (const lx of [64, 110, 156]) {
    p.push(_rc(lx - 4, 14.5, 8, 8.5, CAD_W, 0.85));
    p.push(_ci(lx, 18.8, 1.4, CAD_C, 0.6));
  }
  for (let rx = 52; rx <= 168; rx += 8) p.push(_ln(rx, 23, rx, 34, CAD_CDIM, 0.5));
  for (const px of [48, 84, 128, 164]) p.push(_rc(px, 42, 10, 3.5, CAD_W, 0.85));
  p.push(_pth('M36 27 H44 M176 27 H184', CAD_W, 0.95));
  p.push(_dimH(41, 179, 6.2, 11, 11));
  p.push(_dimV(26, 11, 45.5, 41, 48));
  return p.join('');
}

const _WEAPON_CAD_CACHE = Object.create(null);

/**
 * Returns full inner SVG markup (`viewBox="0 0 220 56"`) for the bottom-left Weapon Card:
 * dark `#121518` millimeter coordinate CAD grid + intricate `#ffffff`/`#a0e0ff` technical drawing.
 */
export function getWeaponCadBlueprintSvg(weaponKey) {
  const norm = normalizeWeaponCadKey(weaponKey);
  if (_WEAPON_CAD_CACHE[norm]) return _WEAPON_CAD_CACHE[norm];
  let wpn = '';
  switch (norm) {
    case 'grenade':
      wpn = _buildGrenadeF1Cad();
      break;
    case 'rpg':
      wpn = _buildRpg7Cad();
      break;
    case 'tank_gun':
      wpn = _build125mmShellCad();
      break;
    case 'autocannon':
      wpn = _buildAutocannon2A72Cad();
      break;
    case 'mortar':
      wpn = _buildMortar82mmCad();
      break;
    case 'fpv_fiber':
      wpn = _buildFpvDroneCad(true);
      break;
    case 'fpv':
      wpn = _buildFpvDroneCad(false);
      break;
    case 'ew':
      wpn = _buildEwArrayCad();
      break;
    case 'supply':
      wpn = _buildSupplyCrateCad();
      break;
    case 'rifle':
    default:
      wpn = _buildAk74mCad();
      break;
  }
  const full = `${_getCadGridLayer()}<g class="cad-wpn-layer" data-cad-weapon="${norm}" stroke-linecap="round" stroke-linejoin="round">${wpn}</g>`;
  _WEAPON_CAD_CACHE[norm] = full;
  return full;
}
