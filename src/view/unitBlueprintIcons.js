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
 * Stage 2.26 (?v=226a): Two-layer CAD technical vector drawings for Orders & HQ Support tiles.
 * Designed for viewBox="0 0 40 40" with vector-effect="non-scaling-stroke":
 *   - Outer structural contour: stroke-width 1.6, stroke-opacity 0.96
 *   - Inner constructive detailing: stroke-width 0.95, stroke-opacity 0.55
 * Strictly 0 vehicle/crew silhouettes on weapon buttons (pure ordnance, shells, mortar bombs, drones, masts).
 */
export function getActionIconInnerSvg(iconKey) {
  const ve = 'vector-effect="non-scaling-stroke"';
  switch (iconKey) {
    // АВТОМАТ (АК-74М по диагонали ~28°, без абстрактного кружка прицела)
    case 'rifle':
      return [
        '<g transform="translate(20 20.5) rotate(-28)">',
        // Приклад, ствольная коробка, крышка, цевьё, газоотвод, ствол и ДТК
        `<path ${ve} d="M-17.2 -1.2 L-17.2 4.6 L-9.4 2.2 L-9.4 -1.6 Z" stroke-width="1.55" stroke-opacity="0.96"/>`,
        `<path ${ve} d="M-9.4 -2.2 L2.4 -2.2 L2.4 2.0 L-9.4 2.0 Z" stroke-width="1.6" stroke-opacity="0.96"/>`,
        `<path ${ve} d="M-8.4 -2.2 L-7.2 -3.8 L1.2 -3.8 L2.4 -2.2" stroke-width="1.45" stroke-opacity="0.92"/>`,
        `<path ${ve} d="M2.4 -2.0 L9.6 -2.0 L9.6 1.6 L2.4 1.6 Z" stroke-width="1.55" stroke-opacity="0.96"/>`,
        `<path ${ve} d="M2.4 -3.4 L8.6 -3.4 L9.6 -2.0" stroke-width="1.2" stroke-opacity="0.78"/>`,
        `<line ${ve} x1="9.6" y1="-0.8" x2="14.6" y2="-0.8" stroke-width="1.65" stroke-opacity="0.96"/>`,
        `<path ${ve} d="M12.6 -0.8 L13.2 -4.2 L14.0 -4.2 L14.0 -0.8" stroke-width="1.35" stroke-opacity="0.94"/>`,
        `<rect ${ve} x="14.6" y="-1.7" width="3.0" height="1.8" rx="0.3" stroke-width="1.45" stroke-opacity="0.96"/>`,
        // Пистолетная рукоять, спусковая скоба и рожок 5.45
        `<path ${ve} d="M-7.6 2.0 L-9.2 7.6 L-6.4 8.0 L-5.0 2.0" stroke-width="1.45" stroke-opacity="0.94"/>`,
        `<path ${ve} d="M-5.0 2.0 L-4.8 4.2 L-2.2 4.2 L-2.0 2.0" stroke-width="1.05" stroke-opacity="0.65"/>`,
        `<path ${ve} d="M-1.8 2.0 C-1.4 5.6 0.2 8.6 2.6 10.6 L5.4 9.2 C3.2 7.4 1.8 4.8 1.5 2.0 Z" stroke-width="1.55" stroke-opacity="0.96"/>`,
        // Внутренняя конструктивная расшивка
        `<line ${ve} x1="-7.4" y1="-0.2" x2="0.8" y2="-0.2" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="4.4" y1="-1.8" x2="4.4" y2="1.4" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="7.0" y1="-1.8" x2="7.0" y2="1.4" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="-0.2" y1="5.4" x2="2.6" y2="4.8" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="1.0" y1="7.8" x2="3.8" y2="7.0" stroke-width="0.95" stroke-opacity="0.55"/>`,
        '</g>'
      ].join('');

    // ГРАНАТА (ручная осколочная граната Ф-1 под наклоном ~30° с рубашкой, УЗРГМ, скобой и кольцом)
    case 'grenade':
      return [
        '<g transform="translate(19.5 21.5) rotate(28)">',
        `<ellipse ${ve} cx="0" cy="2.2" rx="7.6" ry="9.6" stroke-width="1.65" stroke-opacity="0.96"/>`,
        `<rect ${ve} x="-2.8" y="-10.2" width="5.6" height="2.8" stroke-width="1.45" stroke-opacity="0.94"/>`,
        `<rect ${ve} x="-2.0" y="-14.6" width="4.0" height="4.4" stroke-width="1.45" stroke-opacity="0.96"/>`,
        // Предохранительная скоба и кольцо
        `<path ${ve} d="M2.0 -14.0 L6.8 -12.6 L10.6 -5.2 L9.4 5.4 L7.6 6.4" stroke-width="1.5" stroke-opacity="0.95"/>`,
        `<circle ${ve} cx="-5.8" cy="-12.6" r="2.7" stroke-width="1.4" stroke-opacity="0.92"/>`,
        `<line ${ve} x1="-3.2" y1="-12.6" x2="2.2" y2="-12.6" stroke-width="1.0" stroke-opacity="0.6"/>`,
        // Ребристая рубашка Ф-1 (пояса насечек)
        `<line ${ve} x1="-6.8" y1="-2.2" x2="6.8" y2="-2.2" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="-7.5" y1="2.2" x2="7.5" y2="2.2" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="-6.8" y1="6.6" x2="6.8" y2="6.6" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<path ${ve} d="M-3.0 -7.0 Q-4.2 2.2 -3.0 11.4" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="0" y1="-7.2" x2="0" y2="11.6" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<path ${ve} d="M3.0 -7.0 Q4.2 2.2 3.0 11.4" stroke-width="0.95" stroke-opacity="0.55"/>`,
        '</g>'
      ].join('');

    // РПГ / ПТРК (кумулятивная граната ПГ-7ВЛ по диагонали ~38° с биконической БЧ и стабилизаторами)
    case 'rpg':
    case 'atgm':
      return [
        '<g transform="translate(20 20) rotate(52)">',
        // Пьезогенератор, надкалиберная биконическая БЧ, реактивный двигатель и перья стабилизатора
        `<line ${ve} x1="0" y1="-17.2" x2="0" y2="-13.6" stroke-width="1.6" stroke-opacity="0.96"/>`,
        `<rect ${ve} x="-1.2" y="-13.6" width="2.4" height="2.0" stroke-width="1.35" stroke-opacity="0.94"/>`,
        `<path ${ve} d="M-1.4 -11.6 L-5.6 -3.8 L-5.6 -1.4 L-1.8 3.6 L-1.8 11.2 L-2.4 13.8 L2.4 13.8 L1.8 11.2 L1.8 3.6 L5.6 -1.4 L5.6 -3.8 L1.4 -11.6 Z" stroke-width="1.6" stroke-opacity="0.96"/>`,
        `<path ${ve} d="M-1.8 9.6 L-6.4 13.2 L-6.0 15.6 L-2.0 13.6" stroke-width="1.45" stroke-opacity="0.94"/>`,
        `<path ${ve} d="M1.8 9.6 L6.4 13.2 L6.0 15.6 L2.0 13.6" stroke-width="1.45" stroke-opacity="0.94"/>`,
        `<line ${ve} x1="0" y1="9.4" x2="0" y2="16.2" stroke-width="1.25" stroke-opacity="0.82"/>`,
        // Внутренняя кумулятивная воронка и пояски
        `<path ${ve} d="M-4.6 -3.2 L0 -9.2 L4.6 -3.2" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="-5.5" y1="-3.4" x2="5.5" y2="-3.4" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="-5.5" y1="-1.4" x2="5.5" y2="-1.4" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="-1.8" y1="6.4" x2="1.8" y2="6.4" stroke-width="0.95" stroke-opacity="0.55"/>`,
        '</g>'
      ].join('');

    // ОРУДИЕ танка (125-мм танковый снаряд / выстрел по диагонали ~38°, 0 силуэтов танка!)
    case 'tank_gun':
      return [
        '<g transform="translate(20 20) rotate(52)">',
        // Головной взрыватель, оживальная БЧ, цилиндрический корпус с поясками и хвостовая гильза/стабилизатор
        `<path ${ve} d="M0 -17.0 L-1.4 -13.8 L1.4 -13.8 Z" stroke-width="1.5" stroke-opacity="0.96"/>`,
        `<path ${ve} d="M-1.4 -13.8 C-3.4 -10.2 -4.4 -6.4 -4.4 -2.2 L-4.4 4.2 L4.4 4.2 L4.4 -2.2 C4.4 -6.4 3.4 -10.2 1.4 -13.8 Z" stroke-width="1.65" stroke-opacity="0.96"/>`,
        `<rect ${ve} x="-4.8" y="4.2" width="9.6" height="9.4" stroke-width="1.55" stroke-opacity="0.94"/>`,
        `<line ${ve} x1="-6.0" y1="13.8" x2="6.0" y2="13.8" stroke-width="1.7" stroke-opacity="0.96"/>`,
        // Ведущие пояски и внутренняя конструктивная расшивка
        `<line ${ve} x1="-4.4" y1="-2.2" x2="4.4" y2="-2.2" stroke-width="1.05" stroke-opacity="0.62"/>`,
        `<line ${ve} x1="-4.4" y1="1.6" x2="4.4" y2="1.6" stroke-width="1.05" stroke-opacity="0.62"/>`,
        `<line ${ve} x1="-4.4" y1="2.8" x2="4.4" y2="2.8" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<path ${ve} d="M-2.6 -2.2 L-2.6 -8.0 L0 -11.4 L2.6 -8.0 L2.6 -2.2" stroke-width="0.95" stroke-opacity="0.52"/>`,
        `<line ${ve} x1="-2.4" y1="6.2" x2="-2.4" y2="12.0" stroke-width="0.95" stroke-opacity="0.52"/>`,
        `<line ${ve} x1="0" y1="6.2" x2="0" y2="12.0" stroke-width="0.95" stroke-opacity="0.52"/>`,
        `<line ${ve} x1="2.4" y1="6.2" x2="2.4" y2="12.0" stroke-width="0.95" stroke-opacity="0.52"/>`,
        '</g>'
      ].join('');

    // АВТОПУШКА БТР (пара 30×165 мм снарядов в звене по диагонали ~38°, 0 силуэтов БТР!)
    case 'autocannon':
      return [
        '<g transform="translate(20 20) rotate(52)">',
        // Левый патрон 30×165 мм
        `<path ${ve} d="M-3.8 -15.0 L-5.6 -8.6 L-5.6 -3.6 L-6.4 -1.2 L-6.4 12.6 L-1.2 12.6 L-1.2 -1.2 L-2.0 -3.6 L-2.0 -8.6 Z" stroke-width="1.55" stroke-opacity="0.96"/>`,
        `<line ${ve} x1="-6.8" y1="13.4" x2="-0.8" y2="13.4" stroke-width="1.55" stroke-opacity="0.96"/>`,
        // Правый патрон 30×165 мм
        `<path ${ve} d="M3.8 -13.6 L2.0 -7.2 L2.0 -2.2 L1.2 0.2 L1.2 14.0 L6.4 14.0 L6.4 0.2 L5.6 -2.2 L5.6 -7.2 Z" stroke-width="1.55" stroke-opacity="0.96"/>`,
        `<line ${ve} x1="0.8" y1="14.8" x2="6.8" y2="14.8" stroke-width="1.55" stroke-opacity="0.96"/>`,
        // Стальное звено ленты + ведущие пояски БТ-снарядов
        `<rect ${ve} x="-6.9" y="3.2" width="13.8" height="4.2" rx="0.6" stroke-width="1.35" stroke-opacity="0.88"/>`,
        `<line ${ve} x1="-5.6" y1="-8.4" x2="-2.0" y2="-8.4" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="-5.6" y1="-4.0" x2="-2.0" y2="-4.0" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="2.0" y1="-7.0" x2="5.6" y2="-7.0" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="2.0" y1="-2.6" x2="5.6" y2="-2.6" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="-0.2" y1="3.2" x2="-0.2" y2="7.4" stroke-width="0.95" stroke-opacity="0.55"/>`,
        '</g>'
      ].join('');

    // МИНОМЁТ / РСЗО (120-мм оперенная миномётная мина по диагонали ~38°, 0 силуэтов лафета/расчёта!)
    case 'mortar':
    case 'mlrs':
      return [
        '<g transform="translate(20 20) rotate(52)">',
        // Головной взрыватель, каплевидный корпус мины, хвостовая трубка и перья стабилизатора
        `<path ${ve} d="M0 -16.8 L-1.5 -13.2 L1.5 -13.2 Z" stroke-width="1.5" stroke-opacity="0.96"/>`,
        `<path ${ve} d="M-1.5 -13.2 C-4.2 -9.8 -5.4 -5.6 -5.4 -1.8 C-5.4 2.0 -3.8 5.2 -1.6 7.4 L-1.6 15.2 L1.6 15.2 L1.6 7.4 C3.8 5.2 5.4 2.0 5.4 -1.8 C5.4 -5.6 4.2 -9.8 1.5 -13.2 Z" stroke-width="1.65" stroke-opacity="0.96"/>`,
        `<path ${ve} d="M-1.6 9.4 L-6.2 12.2 L-6.2 15.8 L-1.6 14.8" stroke-width="1.5" stroke-opacity="0.95"/>`,
        `<path ${ve} d="M1.6 9.4 L6.2 12.2 L6.2 15.8 L1.6 14.8" stroke-width="1.5" stroke-opacity="0.95"/>`,
        `<line ${ve} x1="0" y1="8.2" x2="0" y2="16.2" stroke-width="1.2" stroke-opacity="0.8"/>`,
        // Газодинамические канавки и внутренняя камера
        `<line ${ve} x1="-5.3" y1="-3.4" x2="5.3" y2="-3.4" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="-5.4" y1="-1.6" x2="5.4" y2="-1.6" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="-5.2" y1="0.2" x2="5.2" y2="0.2" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<ellipse ${ve} cx="0" cy="-2.0" rx="2.8" ry="5.6" stroke-width="0.95" stroke-opacity="0.48"/>`,
        '</g>'
      ].join('');

    // FPV / РАЗВЕДКА (квадрокоптер в верхне-изометрической CAD-проекции)
    case 'fpv':
    case 'fpv_fiber':
    case 'recon': {
      const isFiber = iconKey === 'fpv_fiber';
      const isRecon = iconKey === 'recon';
      return [
        // Х-рама, центральный контейнер БЧ/оптики и носовой объектив
        `<line ${ve} x1="10.5" y1="11.5" x2="16.8" y2="16.8" stroke-width="1.6" stroke-opacity="0.95"/>`,
        `<line ${ve} x1="29.5" y1="11.5" x2="23.2" y2="16.8" stroke-width="1.6" stroke-opacity="0.95"/>`,
        `<line ${ve} x1="10.5" y1="28.5" x2="16.8" y2="23.2" stroke-width="1.6" stroke-opacity="0.95"/>`,
        `<line ${ve} x1="29.5" y1="28.5" x2="23.2" y2="23.2" stroke-width="1.6" stroke-opacity="0.95"/>`,
        `<rect ${ve} x="16.4" y="14.0" width="7.2" height="12.0" rx="1.2" stroke-width="1.6" stroke-opacity="0.96"/>`,
        `<path ${ve} d="M18.2 14.0 V11.6 H21.8 V14.0" stroke-width="1.45" stroke-opacity="0.94"/>`,
        // 4 кольца винтов
        `<circle ${ve} cx="10.2" cy="11.2" r="5.2" stroke-width="1.45" stroke-opacity="0.94"/>`,
        `<circle ${ve} cx="29.8" cy="11.2" r="5.2" stroke-width="1.45" stroke-opacity="0.94"/>`,
        `<circle ${ve} cx="10.2" cy="28.8" r="5.2" stroke-width="1.45" stroke-opacity="0.94"/>`,
        `<circle ${ve} cx="29.8" cy="28.8" r="5.2" stroke-width="1.45" stroke-opacity="0.94"/>`,
        // Лопасти винтов и конструктивная расшивка контейнера
        `<line ${ve} x1="6.8" y1="11.2" x2="13.6" y2="11.2" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="26.4" y1="11.2" x2="33.2" y2="11.2" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="6.8" y1="28.8" x2="13.6" y2="28.8" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="26.4" y1="28.8" x2="33.2" y2="28.8" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="16.6" y1="18.2" x2="23.4" y2="18.2" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="16.6" y1="22.0" x2="23.4" y2="22.0" stroke-width="0.95" stroke-opacity="0.55"/>`,
        isFiber
          ? `<path ${ve} d="M20 26.0 V33.5 M18.0 29.5 H22.0" stroke-width="1.05" stroke-opacity="0.62"/>`
          : (isRecon
            ? `<path ${ve} d="M18.2 11.4 L14.5 5.6 M21.8 11.4 L25.5 5.6" stroke-width="1.0" stroke-opacity="0.58" stroke-dasharray="2 1.5"/>`
            : `<line ${ve} x1="20" y1="8.2" x2="20" y2="11.6" stroke-width="1.2" stroke-opacity="0.78"/>`)
      ].join('');
    }

    // РЭБ (направленная антенная мачта РЭБ с концентрическими дугами радиоподавления)
    case 'ew':
      return [
        `<line ${ve} x1="20" y1="7.5" x2="20" y2="32.5" stroke-width="1.65" stroke-opacity="0.96"/>`,
        `<path ${ve} d="M13.5 34.5 L20 27.5 L26.5 34.5 M11.5 34.5 H28.5" stroke-width="1.55" stroke-opacity="0.95"/>`,
        `<line ${ve} x1="16.2" y1="11.5" x2="23.8" y2="11.5" stroke-width="1.45" stroke-opacity="0.94"/>`,
        `<line ${ve} x1="14.8" y1="15.5" x2="25.2" y2="15.5" stroke-width="1.45" stroke-opacity="0.94"/>`,
        `<line ${ve} x1="16.5" y1="19.5" x2="23.5" y2="19.5" stroke-width="1.2" stroke-opacity="0.75"/>`,
        // Концентрические дуги радиоподавления
        `<path ${ve} d="M12.6 10.2 A8.5 8.5 0 0 0 12.6 21.8" stroke-width="1.5" stroke-opacity="0.92"/>`,
        `<path ${ve} d="M27.4 10.2 A8.5 8.5 0 0 1 27.4 21.8" stroke-width="1.5" stroke-opacity="0.92"/>`,
        `<path ${ve} d="M8.4 7.0 A13.8 13.8 0 0 0 8.4 25.0" stroke-width="1.05" stroke-opacity="0.55"/>`,
        `<path ${ve} d="M31.6 7.0 A13.8 13.8 0 0 1 31.6 25.0" stroke-width="1.05" stroke-opacity="0.55"/>`
      ].join('');

    // ОБОРОНА (гранёный бронещит с внутренней фаской усиления и строгим шевроном по центру)
    case 'defend':
      return [
        `<path ${ve} d="M20 4.5 L31.8 8.8 V19.6 C31.8 26.8 26.6 32.0 20 35.5 C13.4 32.0 8.2 26.8 8.2 19.6 V8.8 Z" stroke-width="1.65" stroke-opacity="0.96"/>`,
        `<path ${ve} d="M20 7.8 L28.6 11.0 V19.2 C28.6 24.6 24.8 28.8 20 31.6 C15.2 28.8 11.4 24.6 11.4 19.2 V11.0 Z" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<path ${ve} d="M14.6 20.6 L20 15.2 L25.4 20.6" stroke-width="1.65" stroke-opacity="0.96"/>`,
        `<path ${ve} d="M16.2 24.8 L20 21.0 L23.8 24.8" stroke-width="1.15" stroke-opacity="0.65"/>`,
        `<line ${ve} x1="20" y1="4.8" x2="20" y2="12.2" stroke-width="0.95" stroke-opacity="0.48"/>`
      ].join('');

    // РАССВЕТ (осветительная парашютная мина со строгими геометрическими лучами конуса подсвета вниз — без солнышка-снежинки!)
    case 'hq_satellite':
      return [
        // Купол парашюта и стропы
        `<path ${ve} d="M11.2 11.8 C11.2 5.4 28.8 5.4 28.8 11.8 Z" stroke-width="1.6" stroke-opacity="0.96"/>`,
        `<path ${ve} d="M16.5 6.8 C16.0 8.4 15.8 10.0 15.8 11.8 M23.5 6.8 C24.0 8.4 24.2 10.0 24.2 11.8" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="12.4" y1="11.8" x2="18.2" y2="17.6" stroke-width="0.95" stroke-opacity="0.58"/>`,
        `<line ${ve} x1="20.0" y1="11.8" x2="20.0" y2="17.6" stroke-width="0.95" stroke-opacity="0.58"/>`,
        `<line ${ve} x1="27.6" y1="11.8" x2="21.8" y2="17.6" stroke-width="0.95" stroke-opacity="0.58"/>`,
        // Осветительный факел-цилиндр
        `<rect ${ve} x="17.6" y="17.6" width="4.8" height="5.8" rx="0.8" stroke-width="1.6" stroke-opacity="0.96"/>`,
        // Геометрический конус подсвета вниз
        `<line ${ve} x1="18.0" y1="23.8" x2="8.2" y2="34.2" stroke-width="1.5" stroke-opacity="0.94"/>`,
        `<line ${ve} x1="22.0" y1="23.8" x2="31.8" y2="34.2" stroke-width="1.5" stroke-opacity="0.94"/>`,
        `<line ${ve} x1="20.0" y1="24.2" x2="20.0" y2="34.8" stroke-width="1.2" stroke-opacity="0.72"/>`,
        `<line ${ve} x1="19.0" y1="24.2" x2="14.0" y2="34.5" stroke-width="0.95" stroke-opacity="0.52"/>`,
        `<line ${ve} x1="21.0" y1="24.2" x2="26.0" y2="34.5" stroke-width="0.95" stroke-opacity="0.52"/>`,
        `<line ${ve} x1="7.5" y1="34.8" x2="32.5" y2="34.8" stroke-width="0.95" stroke-opacity="0.55" stroke-dasharray="2.4 1.8"/>`
      ].join('');

    // АРТА (тяжёлый 152-мм артиллерийский снаряд с пунктирной баллистической дугой навесного удара и засечкой цели)
    case 'hq_artillery':
      return [
        '<g transform="translate(13.5 22.5) rotate(34)">',
        `<path ${ve} d="M0 -13.2 L-1.4 -10.2 L1.4 -10.2 Z" stroke-width="1.45" stroke-opacity="0.96"/>`,
        `<path ${ve} d="M-1.4 -10.2 C-3.4 -7.0 -4.2 -3.4 -4.2 0.5 L-4.2 9.4 L4.2 9.4 L4.2 0.5 C4.2 -3.4 3.4 -7.0 1.4 -10.2 Z" stroke-width="1.65" stroke-opacity="0.96"/>`,
        `<line ${ve} x1="-4.6" y1="10.2" x2="4.6" y2="10.2" stroke-width="1.55" stroke-opacity="0.96"/>`,
        `<line ${ve} x1="-4.2" y1="4.8" x2="4.2" y2="4.8" stroke-width="0.95" stroke-opacity="0.58"/>`,
        `<line ${ve} x1="-4.2" y1="6.8" x2="4.2" y2="6.8" stroke-width="0.95" stroke-opacity="0.58"/>`,
        '</g>',
        // Пунктирная баллистическая дуга и засечка цели
        `<path ${ve} d="M19.5 11.5 C25.5 5.2 31.8 9.0 31.8 29.0" stroke-width="1.25" stroke-opacity="0.78" stroke-dasharray="2.4 2.0"/>`,
        `<line ${ve} x1="27.8" y1="31.5" x2="35.8" y2="31.5" stroke-width="1.55" stroke-opacity="0.95"/>`,
        `<line ${ve} x1="31.8" y1="28.2" x2="31.8" y2="34.2" stroke-width="1.35" stroke-opacity="0.88"/>`
      ].join('');

    // РАКЕТА (высокоточная тактическая ракета по диагонали ~40° с обтекателем, рулями, стабилизаторами и вектором сопла)
    case 'hq_missile':
      return [
        '<g transform="translate(20 20) rotate(50)">',
        `<path ${ve} d="M0 -17.0 C-2.2 -13.2 -3.2 -9.4 -3.2 -5.5 L-3.2 10.6 L3.2 10.6 L3.2 -5.5 C3.2 -9.4 2.2 -13.2 0 -17.0 Z" stroke-width="1.65" stroke-opacity="0.96"/>`,
        // Передние рули управления
        `<path ${ve} d="M-3.2 -7.2 L-6.4 -4.6 L-3.2 -4.0" stroke-width="1.4" stroke-opacity="0.92"/>`,
        `<path ${ve} d="M3.2 -7.2 L6.4 -4.6 L3.2 -4.0" stroke-width="1.4" stroke-opacity="0.92"/>`,
        // Хвостовые стабилизаторы и вектор сопла
        `<path ${ve} d="M-3.2 3.8 L-8.2 9.4 L-8.2 11.4 L-3.2 10.2" stroke-width="1.55" stroke-opacity="0.96"/>`,
        `<path ${ve} d="M3.2 3.8 L8.2 9.4 L8.2 11.4 L3.2 10.2" stroke-width="1.55" stroke-opacity="0.96"/>`,
        `<path ${ve} d="M-2.0 10.6 L-2.6 13.0 L2.6 13.0 L2.0 10.6" stroke-width="1.4" stroke-opacity="0.92"/>`,
        `<line ${ve} x1="0" y1="13.2" x2="0" y2="16.8" stroke-width="1.35" stroke-opacity="0.82"/>`,
        // Внутренняя расшивка отсеков ГСН и БЧ
        `<line ${ve} x1="-3.0" y1="-9.2" x2="3.0" y2="-9.2" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="-3.2" y1="-1.2" x2="3.2" y2="-1.2" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="0" y1="4.0" x2="0" y2="10.6" stroke-width="0.95" stroke-opacity="0.55"/>`,
        '</g>'
      ].join('');

    // ПОДВОЗ / СНАБЖЕНИЕ (армейский укладочный ящик боепитания с угловыми стяжками, замками, ручками и маркировкой)
    case 'hq_resupply':
    case 'supply':
      return [
        `<rect ${ve} x="6.5" y="13.0" width="27.0" height="19.5" rx="1.2" stroke-width="1.65" stroke-opacity="0.96"/>`,
        `<rect ${ve} x="5.5" y="10.4" width="29.0" height="3.6" rx="0.8" stroke-width="1.55" stroke-opacity="0.96"/>`,
        // Боковые ручки и замки-защёлки
        `<path ${ve} d="M6.5 19.5 H4.2 V25.5 H6.5 M33.5 19.5 H35.8 V25.5 H33.5" stroke-width="1.35" stroke-opacity="0.88"/>`,
        `<rect ${ve} x="11.6" y="12.6" width="3.4" height="5.2" stroke-width="1.4" stroke-opacity="0.94"/>`,
        `<rect ${ve} x="25.0" y="12.6" width="3.4" height="5.2" stroke-width="1.4" stroke-opacity="0.94"/>`,
        // Угловые стяжки и техническая маркировка отсеков
        `<path ${ve} d="M6.5 28.5 H10.5 V32.5 M33.5 28.5 H29.5 V32.5" stroke-width="0.95" stroke-opacity="0.55"/>`,
        `<line ${ve} x1="9.5" y1="22.8" x2="30.5" y2="22.8" stroke-width="0.95" stroke-opacity="0.52"/>`,
        `<line ${ve} x1="20.0" y1="18.5" x2="20.0" y2="29.5" stroke-width="0.95" stroke-opacity="0.52"/>`,
        `<rect ${ve} x="15.5" y="20.4" width="9.0" height="4.8" stroke-width="0.95" stroke-opacity="0.55"/>`
      ].join('');

    default:
      return `<rect ${ve} x="8" y="8" width="24" height="24" stroke-width="1.6" stroke-opacity="0.95"/>`;
  }
}

/* ═══════════════════════════════════════════════════════════════════════════════
   Stage 2.24b-fix (?v=224e): Full-Width Monochrome White-Steel Engineering CAD
   Weapon & Munition Blueprints (`viewBox="0 0 240 48"`, transparent background).
   - One profile layer on a matte steel card.
     (zero black side boxes, zero embedded opaque rects).
   - Strictly monochrome white-steel palette (`#E8EEF2` / `#AEB6BF` / `#8E969F`),
     ZERO blue/cyan dimension lines, arrows, ticks, or dots.
   - Strictly 0 vehicle/human silhouettes — pure ordnance, barrels, warheads & arrays.
   Cached once per weapon key -> 0 per-frame allocations.
   ═══════════════════════════════════════════════════════════════════════════════ */

const CAD_W = '#c8d2dc';
const CAD_M = '#AEB6BF';
const CAD_D = '#8E969F';

function _ln(x1, y1, x2, y2, col = CAD_W, sw = 1.0, op = 0.94, dash = '') {
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${col}" stroke-width="${sw}" stroke-opacity="${op}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
}
function _rc(x, y, w, h, col = CAD_W, sw = 1.0, op = 0.94, rx = 0) {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}"${rx ? ` rx="${rx}"` : ''} fill="none" stroke="${col}" stroke-width="${sw}" stroke-opacity="${op}"/>`;
}
function _ci(cx, cy, r, col = CAD_W, sw = 0.9, op = 0.92, dash = '') {
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-opacity="${op}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
}
function _el(cx, cy, rx, ry, col = CAD_W, sw = 0.9, op = 0.92, dash = '') {
  return `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-opacity="${op}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
}
function _pth(d, col = CAD_W, sw = 1.05, op = 0.94, dash = '') {
  return `<path d="${d}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-opacity="${op}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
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
  // Solid blued steel under the engraved outlines of the same side profile.
  const p = [`<defs><linearGradient id="uc-blued-steel" x2="0" y2="1">
    <stop stop-color="#8e97a0"/><stop offset=".42" stop-color="#535f69"/>
    <stop offset="1" stop-color="#383f47"/></linearGradient></defs>
    <g stroke="none" fill="url(#uc-blued-steel)">
      <path d="M8 14.5L59 13.8V21L13 31.8H8Z"/>
      <path d="M59 13.5L63.5 9.2H122L126 12.6V21.2H59Z"/>
      <path d="M66 21.2L59.5 40.5L68.8 42L75.5 21.2Z"/>
      <path d="M94.5 21.2C96.2 30.8 102.5 39.8 111.5 45.2L122.2 42C113.8 36.2 108.4 28.8 106.8 21.2Z"/>
      <path d="M126 13.8H171L172.5 19.8L167.5 21.2H129L126 19.6Z"/>
      <path d="M140.5 9.8H170L172 11.6V13.4H140.5Z"/>
      <path d="M172 14H217.5V13H232.5V17.6H217.5V16.6H172Z"/>
    </g>`];
  // 1. Folding polymer buttstock (x=8..58)
  p.push(_pth('M8 14.5 L8 31.0 L13 31.8 L56 21.8 L59 20.4 L59 13.8 L48 14.0 Z', CAD_W, 1.15, 0.96));
  p.push(_ln(10.8, 15.0, 10.8, 31.2, CAD_M, 0.7, 0.65));
  for (let sy = 16.5; sy <= 29.8; sy += 2.2) p.push(_ln(8, +sy.toFixed(1), 10.8, +sy.toFixed(1), CAD_M, 0.6, 0.6));
  p.push(_pth('M17 16.8 L48 16.0 L47 20.8 L17 26.2 Z', CAD_M, 0.65, 0.6));
  for (let hx = 19.5; hx <= 45; hx += 3.6) p.push(_ln(+hx.toFixed(1), 16.8, +(hx - 2.6).toFixed(1), 24.4, CAD_D, 0.5, 0.48));
  p.push(_rc(15, 28.0, 5.0, 2.6, CAD_M, 0.65, 0.6, 0.8));
  p.push(_ci(57.2, 15.2, 1.3, CAD_M, 0.65, 0.65));
  p.push(_ci(57.2, 19.4, 1.1, CAD_M, 0.65, 0.65));
  // 2. Stamped steel receiver & ribbed dust cover (x=59..126)
  p.push(_pth('M59 13.5 L63.5 9.2 H122 L126 12.6 V21.2 H59 Z', CAD_W, 1.15, 0.96));
  p.push(_ln(60, 13.8, 125.5, 13.8, CAD_M, 0.7, 0.62));
  p.push(_rc(57.0, 11.2, 2.0, 2.2, CAD_W, 0.85, 0.92));
  for (const rx of [70, 79, 88, 97, 106]) {
    p.push(_ln(rx, 10.4, rx + 5.2, 10.4, CAD_M, 0.65, 0.62));
    p.push(_ln(rx, 12.0, rx + 5.2, 12.0, CAD_D, 0.55, 0.5));
  }
  p.push(_el(108, 17.8, 6.0, 1.7, CAD_M, 0.6, 0.58));
  p.push(_pth('M100 11.4 H121 V13.6 H100 Z', CAD_M, 0.7, 0.62));
  p.push(_pth('M113 12.0 L117 9.4 H120.5 L118 12.8', CAD_W, 0.95, 0.94));
  p.push(_pth('M77 16.0 L102 15.4 L103 17.0 L77 17.6 Z', CAD_M, 0.7, 0.62));
  p.push(_ci(77.6, 16.8, 1.4, CAD_W, 0.75, 0.9));
  for (const [rvx, rvy] of [[63, 15.8], [63, 19.4], [87, 19.4], [120, 15.8], [120, 19.4]]) {
    p.push(_ci(rvx, rvy, 0.75, CAD_M, 0.6, 0.6));
  }
  // 3. Pistol grip & trigger guard (x=62..94)
  p.push(_pth('M66 21.2 L59.5 40.5 L68.8 42.0 L75.5 21.2', CAD_W, 1.1, 0.95));
  for (let gy = 23.5; gy <= 39.0; gy += 2.4) {
    const dx = (gy - 21.2) * 0.34;
    p.push(_ln(+(67.2 - dx).toFixed(1), gy, +(73.2 - dx).toFixed(1), gy + 0.6, CAD_M, 0.55, 0.52));
  }
  p.push(_pth('M75.5 21.2 L77.2 28.5 H89.5 L91.2 21.2', CAD_W, 0.92, 0.92));
  p.push(_pth('M82.5 21.6 Q81.0 25.4 84.0 27.4', CAD_W, 0.95, 0.92));
  p.push(_ln(91.5, 21.2, 92.8, 24.8, CAD_W, 0.9, 0.92));
  // 4. Curved 30-round 5.45mm magazine (x=94..125, y=21.2..45.2)
  p.push(_pth('M94.5 21.2 C96.2 30.8 102.5 39.8 111.5 45.2 L122.2 42.0 C113.8 36.2 108.4 28.8 106.8 21.2 Z', CAD_W, 1.12, 0.96));
  p.push(_ln(110.4, 45.4, 123.4, 41.7, CAD_W, 1.0, 0.95));
  for (let mi = 0; mi < 6; mi++) {
    const t = (mi + 1) / 7;
    const xL = +(96.0 + t * 14.5).toFixed(1);
    const yL = +(22.2 + t * 20.4).toFixed(1);
    p.push(_ln(xL, yL, +(xL + 8.8).toFixed(1), +(yL - 2.3).toFixed(1), CAD_M, 0.6, 0.58));
  }
  // 5. Rear sight block, gas tube & ribbed handguard (x=126..172)
  p.push(_pth('M126 12.6 L128.5 7.4 H139 L141 11.0 H126', CAD_W, 1.02, 0.94));
  p.push(_ln(127.5, 7.0, 140.5, 6.4, CAD_W, 0.95, 0.94));
  p.push(_rc(133.5, 5.4, 3.0, 2.0, CAD_M, 0.65, 0.62));
  p.push(_pth('M140.5 9.8 H170 L172 11.6 V13.4 H140.5 Z', CAD_W, 0.95, 0.94));
  for (const vx of [145, 151, 157, 163]) p.push(_ln(vx, 10.4, vx + 3.0, 12.8, CAD_M, 0.55, 0.55));
  p.push(_pth('M126 13.8 H171 L172.5 19.8 L167.5 21.2 H129 L126 19.6 Z', CAD_W, 1.08, 0.95));
  p.push(_rc(170.8, 13.0, 2.6, 7.2, CAD_M, 0.7, 0.62));
  for (let rx = 132; rx <= 165; rx += 5.2) p.push(_ln(rx, 15.0, rx, 20.0, CAD_M, 0.58, 0.55));
  // 6. Barrel, 45° gas block, cleaning rod, front sight tower & AK-74 DTK muzzle brake (x=173..232)
  p.push(_rc(173.4, 14.0, 44.0, 2.6, CAD_W, 1.02, 0.95));
  p.push(_pth('M173.4 14.0 L177 9.2 H184 L186.5 14.0', CAD_W, 1.0, 0.95));
  p.push(_pth('M179 16.6 V19.6 H184 V16.6', CAD_M, 0.7, 0.62));
  p.push(_ln(173.4, 18.2, 214.5, 18.2, CAD_M, 0.7, 0.62)); // cleaning rod
  p.push(_pth('M209 14.0 L211.5 3.6 H216 L217.5 14.0', CAD_W, 1.08, 0.96)); // front sight A-tower
  p.push(_ln(213.6, 3.6, 213.6, 8.8, CAD_M, 0.7, 0.62));
  p.push(_ln(212.0, 6.6, 215.2, 6.6, CAD_M, 0.6, 0.6));
  // Two-chamber slotted DTK muzzle brake (x=217.5..232.5)
  p.push(_rc(217.5, 13.0, 15.0, 4.6, CAD_W, 1.1, 0.96, 0.5));
  p.push(_rc(221.2, 13.9, 3.0, 2.8, CAD_M, 0.65, 0.62));
  p.push(_rc(226.4, 13.9, 3.2, 2.8, CAD_M, 0.65, 0.62));
  p.push(_ln(219.8, 13.0, 219.8, 17.6, CAD_M, 0.65, 0.62));
  p.push(_ln(230.6, 13.0, 230.6, 17.6, CAD_M, 0.65, 0.62));
  return p.join('');
}

function _buildGrenadeF1Cad() {
  const p = [];
  // Wide dual-projection CAD sheet (x=18..224):
  // Left (x=18..118): Diagonal ~42° F-1 Fragmentation Grenade with UZRGM fuze, spoon & pull ring
  p.push('<g transform="translate(46 27) scale(0.92) rotate(42)">');
  p.push(_el(0, 4, 14.8, 17.5, CAD_W, 1.18, 0.96));
  p.push(_el(0, 4, 12.6, 15.2, CAD_D, 0.55, 0.48, '2.5 2'));
  for (const gy of [-7.5, -2.0, 3.5, 9.0, 14.5]) {
    const dy = (gy - 4) / 17.5;
    const hw = Math.sqrt(Math.max(0, 1 - dy * dy)) * 14.5;
    p.push(_ln(+(-hw).toFixed(1), gy, +hw.toFixed(1), gy, CAD_M, 0.68, 0.62));
  }
  for (const off of [-9.5, -4.8, 0, 4.8, 9.5]) {
    p.push(_pth(`M${+(off * 0.45).toFixed(1)} -13.2 Q${+(off * 1.15).toFixed(1)} 4 ${+(off * 0.45).toFixed(1)} 21.2`, CAD_M, 0.65, 0.6));
  }
  for (const ny of [-7.5, -2.0, 3.5, 9.0]) {
    p.push(_ln(-15.8, ny - 0.8, -13.6, ny, CAD_W, 0.85, 0.9));
    p.push(_ln(15.8, ny - 0.8, 13.6, ny, CAD_W, 0.85, 0.9));
  }
  // Neck & UZRGM fuze + safety lever (spoon) + cotter pin & double pull ring
  p.push(_rc(-4.8, -16.8, 9.6, 3.6, CAD_W, 1.0, 0.95));
  p.push(_rc(-3.4, -24.8, 6.8, 8.0, CAD_W, 1.0, 0.95));
  p.push(_rc(-5.2, -21.5, 10.4, 2.2, CAD_M, 0.7, 0.65));
  p.push(_ln(-2.0, -26.4, 2.0, -26.4, CAD_W, 0.95, 0.94));
  p.push(_pth('M2.2 -25.8 H12.0 L21.0 -16.0 L25.2 4.5 L22.0 10.2 L19.8 8.8 L22.2 4.0 L18.4 -14.8 L10.4 -23.4 H3.4', CAD_W, 1.05, 0.96));
  p.push(_ln(-10.5, -22.8, 4.5, -22.8, CAD_M, 0.75, 0.68));
  p.push(_ci(-14.2, -21.4, 5.4, CAD_W, 1.0, 0.95));
  p.push(_ci(-14.2, -21.4, 4.0, CAD_M, 0.6, 0.6));
  p.push('</g>');

  // Right (x=126..224): Large Horizontal Longitudinal Section Cutaway of F-1 & UZRGM Striker Assembly
  // Cast-iron segmented outer shell + inner TNT cavity + central detonator sleeve + striker spring
  p.push(_pth('M130 24 C130 12.5 144 6.5 162 6.5 C177 6.5 190 11.5 195 19.0 H214 V29.0 H195 C190 36.5 177 41.5 162 41.5 C144 41.5 130 35.5 130 24 Z', CAD_W, 1.15, 0.96));
  p.push(_pth('M138 24 C138 15.8 148 11.2 162 11.2 C174 11.2 184 14.8 188 20.4 V27.6 C184 33.2 174 36.8 162 36.8 C148 36.8 138 32.2 138 24 Z', CAD_M, 0.78, 0.68));
  // External cast-iron fragmentation grooves along top & bottom of longitudinal cutaway
  for (const gx of [144, 153, 162, 171, 180]) {
    p.push(_ln(gx, 6.8, gx, 11.4, CAD_W, 0.85, 0.88));
    p.push(_ln(gx, 36.6, gx, 41.2, CAD_W, 0.85, 0.88));
    p.push(_ln(gx + 4.5, 11.8, gx + 1.5, 20.5, CAD_D, 0.48, 0.45));
    p.push(_ln(gx + 4.5, 27.5, gx + 1.5, 36.2, CAD_D, 0.48, 0.45));
  }
  // Central detonator tube & striker spring inside UZRGM neck
  p.push(_rc(150, 21.4, 46, 5.2, CAD_W, 0.95, 0.92));
  p.push(_rc(195, 17.2, 4.2, 13.6, CAD_W, 0.95, 0.94)); // threaded boss
  p.push(_rc(214, 20.4, 4.5, 7.2, CAD_W, 0.95, 0.94)); // striker cap
  for (let sx = 199.5; sx <= 212; sx += 2.4) p.push(_ln(+sx.toFixed(1), 21.4, +(sx + 1.2).toFixed(1), 26.6, CAD_M, 0.62, 0.6));
  // Pull ring & horizontal lever profile on right cutaway
  p.push(_ci(221, 14.5, 4.5, CAD_W, 0.95, 0.94));
  p.push(_ci(221, 14.5, 3.2, CAD_M, 0.55, 0.58));
  p.push(_pth('M216 28.8 L206 38.0 L176 42.5', CAD_W, 0.95, 0.92));
  return p.join('');
}

function _buildRpg7Cad() {
  const p = [];
  // Full-width RPG-7V launcher with loaded PG-7VL warhead (x=8..232, y=4..44)
  // 1. PG-7VL 93mm over-caliber HEAT warhead (x=8..88)
  p.push(_rc(10, 20.4, 8.5, 2.8, CAD_W, 1.0, 0.95)); // piezo nose fuze
  p.push(_ln(7.5, 21.8, 10, 21.8, CAD_W, 1.1, 0.96));
  p.push(_pth('M18.5 20.0 L47 9.6 H58 L76 18.8 H89 V24.8 H76 L58 34.0 H47 L18.5 23.6 Z', CAD_W, 1.18, 0.96));
  // Internal shaped-charge cone cutaway (monochrome steel!)
  p.push(_pth('M47.5 10.6 L28 21.8 L47.5 33.0', CAD_M, 0.78, 0.66, '2.8 1.6'));
  p.push(_pth('M51.0 10.6 L32 21.8 L51.0 33.0', CAD_D, 0.55, 0.5));
  p.push(_ln(47, 9.6, 47, 34.0, CAD_M, 0.7, 0.62));
  p.push(_ln(58, 9.6, 58, 34.0, CAD_M, 0.7, 0.62));
  for (let hx = 49.5; hx <= 56.5; hx += 2.2) p.push(_ln(+hx.toFixed(1), 10.6, +hx.toFixed(1), 33.0, CAD_D, 0.48, 0.45));
  for (const tx of [78, 81.5, 85]) p.push(_ln(tx, 18.8, tx, 24.8, CAD_M, 0.65, 0.6));
  // 2. Launcher tube, heat shield & flared Venturi nozzle (x=89..232)
  p.push(_rc(89, 17.6, 3.6, 8.4, CAD_W, 1.05, 0.95));
  p.push(_rc(92.6, 18.6, 55.4, 6.4, CAD_W, 1.1, 0.96));
  // Blast chamber + wooden heat shield + 3 steel bands (x=148..192)
  p.push(_pth('M148 18.6 L154 16.4 H187 L193 18.6 V25.0 L187 27.2 H154 L148 25.0 Z', CAD_W, 1.15, 0.96));
  for (const bx of [156, 170, 184]) p.push(_rc(bx, 15.8, 2.5, 12.0, CAD_M, 0.72, 0.65));
  for (let wx = 160; wx <= 182; wx += 3.5) p.push(_ln(+wx.toFixed(1), 17.4, +(wx - 1.8).toFixed(1), 26.2, CAD_D, 0.48, 0.46));
  // Rear tube & Venturi bell (x=193..232)
  p.push(_rc(193, 18.6, 23, 6.4, CAD_W, 1.08, 0.95));
  p.push(_pth('M216 18.6 L229.5 13.4 V30.2 L216 25.0 Z', CAD_W, 1.15, 0.96));
  p.push(_rc(229.5, 12.6, 2.5, 18.4, CAD_W, 1.05, 0.96));
  for (let vy = 15.2; vy <= 28.4; vy += 2.6) p.push(_ln(218, 21.8, 229.0, +vy.toFixed(1), CAD_D, 0.48, 0.46));
  // 3. PGO-7V optical sight + backup iron sights + dual grips
  p.push(_pth('M95 18.6 L96.8 11.0 H100.2 L101.5 18.6', CAD_W, 0.92, 0.92));
  p.push(_pth('M162 16.4 V11.6 H166 V16.4', CAD_W, 0.92, 0.92));
  p.push(_pth('M127 18.6 L129.5 12.0 H137.5 L139.2 18.6', CAD_M, 0.75, 0.65));
  p.push(_rc(121.5, 6.0, 21.0, 6.0, CAD_W, 1.02, 0.95, 0.8));
  p.push(_rc(118.2, 6.8, 3.3, 4.4, CAD_M, 0.7, 0.65));
  p.push(_rc(142.5, 5.5, 3.6, 7.0, CAD_M, 0.7, 0.65));
  p.push(_rc(130, 3.8, 4.2, 2.2, CAD_M, 0.65, 0.62));
  // Front trigger grip & rear steadying grip
  p.push(_pth('M106 25.0 L102 43.2 L110 44.4 L114.2 25.0', CAD_W, 1.08, 0.95));
  for (let gy = 28; gy <= 41; gy += 2.6) p.push(_ln(104.2, gy, 111.0, gy + 0.5, CAD_M, 0.55, 0.55));
  p.push(_pth('M114.2 25.0 L115.6 31.6 H124.8 L126.0 25.0', CAD_W, 0.92, 0.92));
  p.push(_pth('M119.2 25.4 Q118.0 28.8 120.6 30.6', CAD_W, 0.92, 0.92));
  p.push(_pth('M140.5 25.0 L137.5 42.6 L144.8 43.8 L148.2 25.0', CAD_W, 1.05, 0.95));
  for (let gy = 28; gy <= 40; gy += 2.6) p.push(_ln(139.2, gy, 145.6, gy + 0.5, CAD_M, 0.55, 0.55));
  return p.join('');
}

function _build125mmShellCad() {
  const p = [];
  // Full-width 125mm 3VOF36 separate-loading tank round + 2A46M muzzle cutaway (x=8..232, ZERO tank silhouette!)
  // 1. Left: 125mm 2A46M smoothbore muzzle section cutaway (x=8..52)
  p.push(_pth('M8 10.5 L11 15.2 L7.5 20 L10.5 24 L7.5 28.5 L11 33.2 L8 37.8', CAD_M, 0.72, 0.65));
  p.push(_rc(9.5, 11.8, 40.5, 4.8, CAD_W, 1.08, 0.95));
  p.push(_rc(9.5, 31.4, 40.5, 4.8, CAD_W, 1.08, 0.95));
  p.push(_ln(50, 16.6, 50, 31.4, CAD_W, 1.02, 0.95));
  p.push(_rc(46.8, 10.4, 4.2, 27.2, CAD_M, 0.75, 0.65));
  p.push(_rc(43.5, 6.8, 5.2, 3.6, CAD_W, 0.95, 0.94)); // MRS bracket
  for (let hx = 12; hx <= 44; hx += 4.0) {
    p.push(_ln(hx, 11.8, hx + 3.0, 16.6, CAD_M, 0.55, 0.55));
    p.push(_ln(hx, 31.4, hx + 3.0, 36.2, CAD_M, 0.55, 0.55));
  }

  // 2. Center: 4Zh40 Propellant Charge Case (x=60..120)
  p.push(_rc(60, 12.6, 4.5, 22.8, CAD_W, 1.12, 0.96)); // brass stub base
  p.push(_rc(58.0, 21.2, 2.0, 5.6, CAD_M, 0.75, 0.68)); // primer boss
  p.push(_rc(64.5, 14.2, 53.5, 19.6, CAD_W, 1.1, 0.96, 0.8)); // combustible case
  p.push(_ln(114, 14.2, 114, 33.8, CAD_M, 0.7, 0.62));
  p.push(_pth('M118 14.8 C121.2 17.5 121.2 30.5 118 33.2', CAD_W, 0.98, 0.94));
  for (let py = 16.8; py <= 31.2; py += 2.8) p.push(_ln(67.5, +py.toFixed(1), 111.5, +py.toFixed(1), CAD_D, 0.52, 0.5, '6 2'));
  for (const cx of [77, 91, 105]) p.push(_ln(cx, 14.2, cx, 33.8, CAD_M, 0.6, 0.58));

  // 3. Right: 125mm 3OF26 Fin-Stabilized HE-FRAG Projectile (x=128..232)
  p.push(_rc(131, 20.8, 20.5, 6.4, CAD_W, 1.05, 0.95)); // tail fin hub
  p.push(_pth('M131 20.8 L128 11.0 H137.5 L146 20.8', CAD_W, 1.05, 0.95));
  p.push(_pth('M131 27.2 L128 37.0 H137.5 L146 27.2', CAD_W, 1.05, 0.95));
  p.push(_ln(130.5, 14.4, 141.5, 20.8, CAD_M, 0.62, 0.6));
  p.push(_ln(130.5, 33.6, 141.5, 27.2, CAD_M, 0.62, 0.6));
  p.push(_ln(128.5, 24.0, 149.5, 24.0, CAD_W, 0.85, 0.9));
  // Boat-tail, driving bands, cylindrical body, ogive & V-429 fuze
  p.push(_pth('M151.5 20.8 L157.5 14.2 H196 C209 14.2 219.5 18.2 225.5 21.6 L232 22.8 V25.2 L225.5 26.4 C219.5 29.8 209 33.8 196 33.8 H157.5 L151.5 27.2 Z', CAD_W, 1.18, 0.96));
  p.push(_rc(160, 13.4, 2.6, 21.2, CAD_M, 0.75, 0.68));
  p.push(_rc(164, 13.4, 2.6, 21.2, CAD_M, 0.75, 0.68));
  p.push(_pth('M168.5 16.6 H195.5 C205.5 16.6 214 19.6 218.5 22.0 V26.0 C214 28.4 205.5 31.4 195.5 31.4 H168.5 Z', CAD_M, 0.7, 0.62, '3.2 1.8'));
  for (let sx = 172; sx <= 196; sx += 4.5) p.push(_ln(sx, 17.0, sx - 2.8, 31.0, CAD_D, 0.46, 0.45));
  p.push(_ln(218.5, 18.4, 218.5, 29.6, CAD_M, 0.72, 0.65));
  p.push(_ln(225.5, 21.6, 225.5, 26.4, CAD_W, 0.9, 0.92));
  return p.join('');
}

function _buildAutocannon2A72Cad() {
  const p = [];
  // Full-width 30mm 2A72 autocannon + 30x165mm linked ammo belt (x=8..232, ZERO APC silhouette!)
  // 1. Heavy milled receiver, buffer & dual-belt feed block (x=8..82)
  p.push(_rc(13, 10.6, 67, 15.2, CAD_W, 1.15, 0.96, 0.6));
  p.push(_rc(8.0, 13.8, 5.0, 8.8, CAD_W, 1.02, 0.95));
  p.push(_ln(17.5, 10.6, 17.5, 25.8, CAD_M, 0.65, 0.6));
  p.push(_rc(21, 13.2, 28, 4.8, CAD_M, 0.68, 0.62));
  p.push(_rc(29, 25.8, 21, 6.4, CAD_W, 0.98, 0.94));
  p.push(_ci(24.5, 22.2, 1.4, CAD_M, 0.65, 0.62));
  p.push(_ci(45.5, 22.2, 1.4, CAD_M, 0.65, 0.62));
  p.push(_rc(54, 7.6, 23, 19.4, CAD_W, 1.08, 0.95)); // dual-feed housing
  p.push(_ci(61, 13.2, 2.5, CAD_M, 0.7, 0.65));
  p.push(_ci(70, 13.2, 2.5, CAD_M, 0.7, 0.65));
  p.push(_ln(54, 18.2, 77, 18.2, CAD_M, 0.65, 0.6));

  // 2. Coaxial recoil return spring shroud (x=80..122)
  p.push(_rc(80, 13.4, 40, 9.6, CAD_W, 1.05, 0.95));
  for (let cx = 82.8; cx <= 117.2; cx += 3.2) p.push(_ln(+cx.toFixed(1), 13.8, +(cx + 1.6).toFixed(1), 22.6, CAD_M, 0.62, 0.6));
  p.push(_rc(120, 12.2, 3.8, 12.0, CAD_W, 1.02, 0.95));

  // 3. Long slender 30mm fluted barrel + support collar + slotted muzzle brake (x=124..232)
  p.push(_rc(123.8, 16.2, 92.2, 4.0, CAD_W, 1.1, 0.96));
  p.push(_rc(152, 14.8, 5.0, 6.8, CAD_M, 0.75, 0.65));
  p.push(_ln(128, 17.4, 213, 17.4, CAD_M, 0.5, 0.52));
  p.push(_ln(128, 19.0, 213, 19.0, CAD_M, 0.5, 0.52));
  for (let bx = 126; bx <= 148; bx += 2.8) p.push(_ln(+bx.toFixed(1), 16.2, +bx.toFixed(1), 20.2, CAD_D, 0.5, 0.48));
  // Slotted 30mm muzzle brake (x=216..232.5)
  p.push(_pth('M216 15.0 H230.8 L232.5 16.2 V20.2 L230.8 21.4 H216 Z', CAD_W, 1.12, 0.96));
  for (const mx of [219.5, 223.8, 228.0]) p.push(_rc(mx, 16.0, 2.2, 4.4, CAD_M, 0.68, 0.65));

  // 4. Linked 30x165mm ammunition belt (5 cartridges feeding into receiver, x=56..102, y=27..45)
  const rounds = [
    [57, 29.0],
    [60.5, 33.2],
    [65.5, 37.0],
    [71.5, 40.4],
    [78.5, 43.2]
  ];
  for (const [rx, ry] of rounds) {
    p.push(_rc(rx, ry - 1.6, 13.0, 3.2, CAD_W, 0.88, 0.92));
    p.push(_rc(rx + 4.2, ry - 2.0, 3.8, 4.0, CAD_M, 0.65, 0.62));
    p.push(_pth(`M${rx + 13.0} ${+(ry - 1.5).toFixed(1)} L${rx + 16.0} ${+(ry - 1.0).toFixed(1)} L${rx + 22.0} ${ry} L${rx + 16.0} ${+(ry + 1.0).toFixed(1)} L${rx + 13.0} ${+(ry + 1.5).toFixed(1)}`, CAD_W, 0.88, 0.92));
    p.push(_ln(rx + 1.0, ry - 1.6, rx + 1.0, ry + 1.6, CAD_M, 0.58, 0.58));
  }
  return p.join('');
}

function _buildMortar82mmCad() {
  const p = [];
  // Full-width 82mm mortar bomb + 2B14 tube/bipod/baseplate (x=8..232, ZERO human silhouettes!)
  // Left Panel (x=8..126): Large 82mm O-832DU Fin-Stabilized Mortar Bomb
  p.push(_rc(11, 21.8, 36, 4.4, CAD_W, 1.0, 0.95)); // perforated tail boom
  p.push(_pth('M11 21.8 L8.5 11.8 H24 L31.5 21.8', CAD_W, 1.08, 0.96));
  p.push(_pth('M11 26.2 L8.5 36.2 H24 L31.5 26.2', CAD_W, 1.08, 0.96));
  p.push(_ln(10, 16.4, 28, 21.8, CAD_M, 0.62, 0.6));
  p.push(_ln(10, 31.6, 28, 26.2, CAD_M, 0.62, 0.6));
  p.push(_ln(8.5, 24.0, 30.5, 24.0, CAD_W, 0.85, 0.92));
  for (let fi = 0; fi < 5; fi++) {
    const fx = +(12 + fi * 3.6).toFixed(1);
    p.push(_ln(fx, 12.0, fx, 21.8, CAD_D, 0.48, 0.45));
    p.push(_ln(fx, 26.2, fx, 36.0, CAD_D, 0.48, 0.45));
  }
  for (const vx of [34, 38.5, 43]) {
    p.push(_ci(vx, 24.0, 0.95, CAD_M, 0.6, 0.6));
    p.push(_rc(vx - 1.1, 19.2, 2.2, 9.6, CAD_M, 0.6, 0.58, 0.5));
  }
  // Teardrop cast-iron fragmentation body + gas-check grooves + M-6 nose fuze (x=47..124)
  p.push(_pth('M47 21.8 C55 13.8 68 10.8 81 10.8 C93 10.8 104 15.0 111 20.8 L121 22.2 L124 24.0 L121 25.8 L111 27.2 C104 33.0 93 37.2 81 37.2 C68 37.2 55 34.2 47 26.2 Z', CAD_W, 1.18, 0.96));
  for (const gx of [77, 79.6, 82.2, 84.8]) p.push(_ln(gx, 11.0, gx, 37.0, CAD_M, 0.68, 0.64));
  p.push(_pth('M55 21.4 C62 15.8 73 13.8 82.5 13.8 C92 13.8 100.5 16.8 106 21.2 V26.8 C100.5 31.2 92 34.2 82.5 34.2 C73 34.2 62 32.2 55 26.6 Z', CAD_M, 0.68, 0.6, '3.2 1.8'));
  p.push(_ln(111, 20.8, 111, 27.2, CAD_W, 0.95, 0.94));
  p.push(_ln(117.5, 21.6, 117.5, 26.4, CAD_M, 0.7, 0.65));
  for (let hx = 61; hx <= 98; hx += 6.2) p.push(_ln(+hx.toFixed(1), 14.2, +(hx - 3.2).toFixed(1), 33.8, CAD_D, 0.45, 0.45));

  // Right Panel (x=140..232): 82mm 2B14 Mortar Tube, Bipod & Baseplate
  p.push(_pth('M142 43.2 L148 39.8 H168 L174 43.2 Z', CAD_W, 1.08, 0.95));
  p.push(_ln(140, 43.2, 232, 43.2, CAD_D, 0.6, 0.52));
  p.push(_ln(147, 43.2, 145.5, 46.0, CAD_M, 0.7, 0.62));
  p.push(_ln(158, 43.2, 158, 46.2, CAD_M, 0.7, 0.62));
  p.push(_ln(169, 43.2, 170.5, 46.0, CAD_M, 0.7, 0.62));
  p.push(_ci(158, 39.4, 2.5, CAD_W, 0.92, 0.94));
  // Inclined barrel ((158,39) -> (214,4.5))
  p.push(_pth('M156 37.8 L211 4.2 L215.2 8.8 L160.2 42.4 Z', CAD_W, 1.15, 0.96));
  p.push(_el(213.2, 6.5, 1.8, 3.2, CAD_M, 0.75, 0.68));
  for (let ci = 0; ci < 7; ci++) {
    const sx = +(166 + ci * 3.0).toFixed(1);
    const sy = +(31.8 - ci * 1.85).toFixed(1);
    p.push(_ln(sx, sy, +(sx + 2.4).toFixed(1), +(sy + 2.8).toFixed(1), CAD_D, 0.48, 0.48));
  }
  p.push(_rc(182.5, 13.4, 5.8, 4.8, CAD_M, 0.75, 0.68)); // MPM-44M sight
  p.push(_ln(189.5, 21.0, 196.5, 25.0, CAD_M, 0.82, 0.68));
  p.push(_ln(196.5, 25.0, 181, 43.2, CAD_W, 1.08, 0.95));
  p.push(_ln(196.5, 25.0, 218, 43.2, CAD_W, 1.08, 0.95));
  p.push(_ln(196.5, 25.0, 200, 39.5, CAD_M, 0.7, 0.62));
  p.push(_ln(186.5, 36.8, 210.5, 36.8, CAD_M, 0.6, 0.58, '2.5 1.5'));
  p.push(_ci(201, 30.2, 2.3, CAD_M, 0.65, 0.62));
  return p.join('');
}

function _buildFpvDroneCad(isFiberOptic = false) {
  const p = [];
  // Wide 3/4 Strike FPV Quadcopter + Underslung PG-7V Warhead (x=14..226, ZERO operator silhouettes!)
  const motors = [
    { x: 44, y: 12, rx: 28, ry: 5.8 },  // front-left
    { x: 180, y: 10, rx: 27, ry: 5.5 }, // rear-left
    { x: 58, y: 30, rx: 29, ry: 6.0 },  // front-right
    { x: 196, y: 28, rx: 28, ry: 5.8 }  // rear-right
  ];
  // 4 wide carbon X-frame arms
  p.push(_pth('M102 18.0 L44 12 L46 14.6 L104 20.8', CAD_W, 1.05, 0.95));
  p.push(_pth('M132 17.4 L180 10 L181 12.6 L133 20.0', CAD_W, 1.05, 0.95));
  p.push(_pth('M104 21.8 L58 30 L61 32.0 L108 23.8', CAD_W, 1.08, 0.96));
  p.push(_pth('M132 21.4 L196 28 L194 30.6 L130 23.8', CAD_W, 1.08, 0.96));

  for (const m of motors) {
    p.push(_el(m.x, m.y - 2.2, m.rx, m.ry, CAD_M, 0.65, 0.6, '3.5 2.2'));
    p.push(_el(m.x, m.y - 2.2, +(m.rx * 0.44).toFixed(1), +(m.ry * 0.44).toFixed(1), CAD_D, 0.48, 0.45, '1.8 2'));
    p.push(_rc(m.x - 4.2, m.y - 2.0, 8.4, 4.6, CAD_W, 0.98, 0.94, 0.6));
    p.push(_ln(m.x - 2.0, m.y - 2.0, m.x - 2.0, m.y + 2.6, CAD_M, 0.55, 0.58));
    p.push(_ln(m.x + 2.0, m.y - 2.0, m.x + 2.0, m.y + 2.6, CAD_M, 0.55, 0.58));
    p.push(_ln(m.x, m.y - 4.8, m.x, m.y - 2.0, CAD_W, 0.95, 0.94));
    p.push(_pth(`M${m.x - m.rx + 2} ${+(m.y - 2.6).toFixed(1)} Q${m.x - 9} ${+(m.y - 5.6).toFixed(1)} ${m.x} ${+(m.y - 2.3).toFixed(1)} Q${m.x + 9} ${+(m.y + 0.6).toFixed(1)} ${m.x + m.rx - 2} ${+(m.y - 1.8).toFixed(1)}`, CAD_W, 0.95, 0.94));
    p.push(_ci(m.x, m.y - 2.3, 1.3, CAD_M, 0.65, 0.65));
  }
  for (let ai = 1; ai <= 4; ai++) {
    const t = ai / 5;
    p.push(_ln(+(102 - t * 54).toFixed(1), +(18.0 - t * 5.6).toFixed(1), +(103 - t * 54).toFixed(1), +(20.2 - t * 5.6).toFixed(1), CAD_D, 0.52, 0.5));
    p.push(_ln(+(132 + t * 44).toFixed(1), +(17.4 - t * 6.8).toFixed(1), +(133 + t * 44).toFixed(1), +(19.6 - t * 6.8).toFixed(1), CAD_D, 0.52, 0.5));
  }

  // Central carbon sandwich deck, FC stack, top LiPo battery & front FPV camera
  p.push(_pth('M98 17.2 L138 15.8 L144 21.4 L104 22.8 Z', CAD_W, 1.15, 0.96));
  p.push(_pth('M98 22.2 L138 20.8 L144 26.0 L104 27.4 Z', CAD_W, 1.05, 0.95));
  for (const sx of [102, 114, 126, 138]) p.push(_ln(sx, 17.4, sx, 26.0, CAD_M, 0.65, 0.62));
  p.push(_pth('M106 10.2 L132 9.2 L136 15.8 L110 16.8 Z', CAD_W, 1.02, 0.95));
  p.push(_ln(118, 9.6, 121, 16.4, CAD_M, 0.72, 0.65));
  p.push(_ln(125, 9.4, 128, 16.2, CAD_M, 0.72, 0.65));
  // Front camera
  p.push(_rc(93.5, 18.0, 6.2, 5.4, CAD_W, 1.02, 0.95));
  p.push(_rc(90.0, 19.2, 3.5, 3.2, CAD_M, 0.8, 0.68));
  // Rear VTX antenna (+ fiber-optic micro-spool on БПЛА-2)
  p.push(_ln(139, 16.6, 151, 4.2, CAD_W, 0.98, 0.94));
  p.push(_ci(152.2, 3.4, 2.2, CAD_M, 0.8, 0.68));
  if (isFiberOptic) {
    p.push(_rc(140, 26.6, 22, 7.2, CAD_M, 0.9, 0.78, 1.0));
    for (let fx = 143.5; fx <= 158.5; fx += 2.8) p.push(_ln(+fx.toFixed(1), 26.8, +fx.toFixed(1), 33.6, CAD_D, 0.55, 0.52));
    p.push(_pth('M162 30.2 C180 31.8 200 40.0 226 36.8', CAD_M, 0.82, 0.72));
  }

  // Underslung PG-7V cumulative warhead + mounting straps + nose contact whiskers
  p.push(_ln(106, 26.2, 106, 40.8, CAD_M, 0.8, 0.68));
  p.push(_ln(126, 25.6, 126, 39.2, CAD_M, 0.8, 0.68));
  p.push(_pth('M74 36.8 L97 29.6 H110 L130 33.8 H140 V38.6 H130 L110 44.0 H97 Z', CAD_W, 1.18, 0.96));
  p.push(_pth('M97 30.5 L81 36.8 L97 43.1', CAD_M, 0.7, 0.62, '2.8 1.6'));
  p.push(_ln(97, 29.6, 97, 44.0, CAD_M, 0.68, 0.62));
  p.push(_ln(110, 29.6, 110, 44.0, CAD_M, 0.68, 0.62));
  p.push(_ln(64, 36.8, 74, 36.8, CAD_W, 1.05, 0.95));
  p.push(_el(63.2, 34.4, 3.2, 2.0, CAD_M, 0.75, 0.68));
  p.push(_el(63.2, 39.2, 3.2, 2.0, CAD_M, 0.75, 0.68));
  return p.join('');
}

function _buildEwArrayCad() {
  const p = [];
  // Full-width directional EW phased-array + multi-element Yagi boom + monochrome RF arcs (x=12..228, ZERO vehicle silhouettes!)
  // 1. Armored RF transceiver junction box + gimbal mount pedestal (x=12..82, y=22..45)
  p.push(_rc(12, 27.5, 29, 16.5, CAD_W, 1.08, 0.95, 0.8)); // RF amp unit
  for (let fx = 15.5; fx <= 37.5; fx += 3.6) p.push(_ln(+fx.toFixed(1), 29.6, +fx.toFixed(1), 41.8, CAD_M, 0.6, 0.58));
  p.push(_rc(17, 24.4, 6.2, 3.1, CAD_M, 0.72, 0.65));
  p.push(_rc(44, 41.6, 38, 2.8, CAD_W, 1.08, 0.95)); // mounting baseplate flange
  p.push(_rc(55, 36.4, 16, 5.2, CAD_W, 1.02, 0.95)); // azimuth turntable collar
  for (let gx = 57; gx <= 69; gx += 2.4) p.push(_ln(+gx.toFixed(1), 36.4, +gx.toFixed(1), 38.8, CAD_M, 0.55, 0.58));
  p.push(_pth('M58.5 36.4 L60.5 21.2 H67.5 L69.5 36.4', CAD_W, 1.08, 0.95)); // gimbal mast
  p.push(_ci(64, 21.2, 3.5, CAD_W, 1.02, 0.95));
  p.push(_ci(64, 21.2, 1.3, CAD_M, 0.7, 0.65));
  p.push(_pth('M41 33.2 C50 33.2 49 17.5 64 17.0', CAD_M, 0.85, 0.68)); // braided coax feed

  // 2. Planar MIMO phased-array panel + multi-element Yagi boom (x=48..162, y=7..32)
  p.push(_pth('M48 25.0 L160 11.2 L160.8 14.0 L48.8 27.8 Z', CAD_W, 1.15, 0.96));
  p.push(_pth('M66 13.0 L98 9.0 L101 23.0 L69 27.0 Z', CAD_W, 1.08, 0.95)); // patch emitter box
  p.push(_ln(77, 11.6, 80, 25.6, CAD_M, 0.62, 0.6));
  p.push(_ln(87.5, 10.3, 90.5, 24.3, CAD_M, 0.62, 0.6));
  p.push(_ln(67.5, 20.0, 99.5, 16.0, CAD_M, 0.62, 0.6));
  for (const [px, py] of [[72.5, 15.6], [83.2, 14.2], [93.5, 13.0], [74.0, 22.4], [84.8, 21.0], [95.0, 19.8]]) {
    p.push(_rc(px - 1.8, py - 1.3, 3.6, 2.6, CAD_D, 0.52, 0.5));
    p.push(_ci(px, py, 0.5, CAD_M, 0.5, 0.55));
  }
  const yagi = [
    [52, 25.8, 15.2],
    [106, 19.2, 12.6],
    [115, 18.0, 11.4],
    [124, 16.9, 10.2],
    [133, 15.8, 9.2],
    [142, 14.6, 8.2],
    [151, 13.5, 7.2],
    [159.5, 12.5, 6.4]
  ];
  for (const [bx, by, halfLen] of yagi) {
    const dx = +(halfLen * 0.122).toFixed(1);
    const dy = +(halfLen * 0.992).toFixed(1);
    p.push(_ln(+(bx - dx).toFixed(1), +(by - dy).toFixed(1), +(bx + dx).toFixed(1), +(by + dy).toFixed(1), CAD_W, 1.0, 0.95));
    p.push(_ci(bx, by, 1.0, CAD_M, 0.6, 0.6));
  }

  // 3. Conical monochrome RF jamming wavefront arcs & carrier waveform (x=162..230)
  p.push(_ln(160.5, 12.5, 228, 3.2, CAD_D, 0.55, 0.48, '3.5 2.2'));
  p.push(_ln(160.5, 12.5, 228, 28.5, CAD_D, 0.55, 0.48, '3.5 2.2'));
  for (let wi = 0; wi < 5; wi++) {
    const r = 13 + wi * 12.5;
    const yTop = +(12.5 - r * 0.16).toFixed(1);
    const yBot = +(12.5 + r * 0.24).toFixed(1);
    const xArc = +(160.5 + r * 0.96).toFixed(1);
    p.push(_pth(`M${+(xArc - 2.4).toFixed(1)} ${yTop} A${r} ${r} 0 0 1 ${xArc} ${yBot}`, wi % 2 === 0 ? CAD_W : CAD_M, wi % 2 === 0 ? 0.95 : 0.72, wi % 2 === 0 ? 0.88 : 0.62));
  }
  p.push(_pth('M165 12.4 Q170 8.0 175 11.4 T185 10.6 T195 9.8 T205 9.0 T215 8.2 T225 7.4', CAD_W, 0.82, 0.88));
  return p.join('');
}

function _buildSupplyCrateCad() {
  const p = [];
  p.push(_rc(34, 9, 172, 30, CAD_W, 1.12, 0.96, 1.0));
  p.push(_rc(30, 7, 180, 5.0, CAD_W, 1.02, 0.95));
  p.push(_ln(34, 18, 206, 18, CAD_M, 0.68, 0.62));
  p.push(_ln(34, 32, 206, 32, CAD_M, 0.68, 0.62));
  for (const lx of [60, 120, 180]) {
    p.push(_rc(lx - 5, 11.5, 10, 9.0, CAD_W, 0.92, 0.94));
    p.push(_ci(lx, 16.0, 1.6, CAD_M, 0.65, 0.62));
  }
  for (let rx = 44; rx <= 196; rx += 9) p.push(_ln(rx, 20, rx, 30, CAD_D, 0.55, 0.5));
  for (const px of [40, 88, 142, 188]) p.push(_rc(px, 39, 12, 4.0, CAD_W, 0.92, 0.94));
  return p.join('');
}

const _WEAPON_CAD_CACHE = Object.create(null);

/**
 * Returns full inner SVG markup (`viewBox="0 0 240 48"`, transparent background) for `#hud6a-unit-card`:
 * strictly monochrome white-steel CAD linework (`#E8EEF2` / `#AEB6BF` / `#8E969F`), 0 blue pixels, 0 opaque side boxes.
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
  const full = `<g class="cad-wpn-layer" data-cad-weapon="${norm}" stroke-linecap="round" stroke-linejoin="round">${wpn}</g>`;
  _WEAPON_CAD_CACHE[norm] = full;
  return full;
}
