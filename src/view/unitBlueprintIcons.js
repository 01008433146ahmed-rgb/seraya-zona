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
