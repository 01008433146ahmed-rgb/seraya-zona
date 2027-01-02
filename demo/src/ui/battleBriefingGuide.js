// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Commander Tactical Briefing Tablet & Turn Sequence Bar
// Pure presentation/UI layer module (ZERO src/core/ edits, ZERO emoji — strict tactical SVG)
// ═══════════════════════════════════════════════════════════════════════════

import { isArmyAmmoFull } from './tacticalDirector.js?v=ee37263543a9';
import { getAliveUnits, getTile } from '../core/state.js?v=ee37263543a9';
import { getUnitType } from '../core/config.js?v=ee37263543a9';
import { CombatSystem } from '../core/combat.js?v=ee37263543a9';
import { t } from '../i18n.js?v=ee37263543a9';

const EYES_TYPES = new Set(['rec', 'uav', 'sat', 'rer_station']);
const SHIELD_TYPES = new Set(['tnk', 'apc', 'ifv', 'tec', 'ass', 'inf', 'par', 'eng', 'hel']);
const COVER_TYPES = new Set(['building', 'ruins', 'trench', 'bunker', 'forest']);
const SUPPLY_REAR_TYPES = new Set(['supply_truck', 'ew', 'rer_station']);

/**
 * Monochrome tactical vector SVG icons (strict military HUD style, zero OS emoji).
 */
export function getTacticalSvg(name, size = 18) {
  const s = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"`;
  switch (name) {
    case 'eye':
    case 'recon':
      return `<svg ${s}><path d="M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2"/></svg>`;
    case 'shield':
    case 'cover':
      return `<svg ${s}><path d="M12 3l7.5 3.2v5.4c0 4.8-3.2 8.2-7.5 9.6-4.3-1.4-7.5-4.8-7.5-9.6V6.2L12 3z"/><path d="M9.5 12h5M12 9.5v5"/></svg>`;
    case 'crosshair':
    case 'strike':
      return `<svg ${s}><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>`;
    case 'supply':
    case 'truck':
      return `<svg ${s}><rect x="2.5" y="7" width="12.5" height="9" rx="1.2"/><path d="M15 10h4l2.5 3v3H15"/><circle cx="7" cy="17.5" r="1.8"/><circle cx="17.5" cy="17.5" r="1.8"/><path d="M6.5 11.5h4.5M8.75 9.25v4.5"/></svg>`;
    case 'drone':
      return `<svg ${s}><circle cx="5.5" cy="6.5" r="2.5"/><circle cx="18.5" cy="6.5" r="2.5"/><circle cx="5.5" cy="17.5" r="2.5"/><circle cx="18.5" cy="17.5" r="2.5"/><path d="M7.5 8.5l3 3m6-3l-3 3m-6 4l3-3m6 3l-3-3"/><rect x="10" y="9.5" width="4" height="5" rx="1"/></svg>`;
    case 'tank':
      return `<svg ${s}><rect x="4" y="13.5" width="16" height="4.5" rx="2"/><path d="M7 13.5l1.5-4h6l1.5 4"/><path d="M14.5 10.5h7"/><circle cx="7.5" cy="15.75" r="0.8"/><circle cx="12" cy="15.75" r="0.8"/><circle cx="16.5" cy="15.75" r="0.8"/></svg>`;
    case 'infantry':
      return `<svg ${s}><circle cx="12" cy="6.5" r="2.5"/><path d="M7 19v-5.5c0-1.8 1.5-3 3.2-3h3.6c1.7 0 3.2 1.2 3.2 3V19"/><path d="M16 11l4-2.5"/></svg>`;
    case 'mortar':
      return `<svg ${s}><path d="M5 18.5h14"/><path d="M9 18.5L16.5 6l2 1.3-6 11.2"/><path d="M11 14l4.5 4.5"/><path d="M18 4l2 1"/></svg>`;
    case 'satellite':
      return `<svg ${s}><rect x="9.5" y="9.5" width="5" height="5" rx="0.6"/><path d="M3 7l4.5 4.5M16.5 12.5L21 17"/><rect x="2.5" y="4.5" width="4.5" height="3.5" transform="rotate(-45 4.75 6.25)"/><rect x="17" y="16" width="4.5" height="3.5" transform="rotate(-45 19.25 17.75)"/><path d="M14.5 9.5l3-3"/></svg>`;
    case 'check':
      return `<svg ${s}><path d="M4.5 12.5l5 5 10-10.5"/></svg>`;
    case 'help':
      return `<svg ${s}><circle cx="12" cy="12" r="9"/><path d="M9.5 9.4a2.6 2.6 0 0 1 5 .9c0 1.8-2.5 2.2-2.5 3.7"/><circle cx="12" cy="17.2" r="0.6" fill="currentColor"/></svg>`;
    case 'arrow':
      return `<svg ${s}><path d="M5 12h14M13.5 6.5L19 12l-5.5 5.5"/></svg>`;
    case 'grid':
      return `<svg ${s}><rect x="3" y="3" width="18" height="18" rx="1.5"/><path d="M9 3v18M15 3v18M3 9h18M3 15h18"/></svg>`;
    default:
      return `<svg ${s}><rect x="4" y="4" width="16" height="16" rx="2"/></svg>`;
  }
}

function getUnitSilhouetteKind(typeId) {
  if (typeId === 'hq_satellite' || typeId === 'sat') return 'satellite';
  if (typeId === 'rec' || typeId === 'uav' || typeId === 'fpv' || typeId === 'fpv_fiber' || typeId === 'bmb' || typeId === 'aid') return 'drone';
  if (typeId === 'tnk' || typeId === 'apc' || typeId === 'ifv' || typeId === 'tec') return 'tank';
  if (typeId === 'mor' || typeId === 'mrl' || typeId === 'atg') return 'mortar';
  if (typeId === 'supply_truck' || typeId === 'ew' || typeId === 'rer_station') return 'supply';
  return 'infantry';
}

function formatRangeSpec(def, lang) {
  if (!def) return '';
  if (def.id === 'rec' || def.id === 'uav') {
    const rad = def.reconRadius || 4;
    return lang === 'en' ? `Sight ${rad}t` : `Обзор ${rad} кл.`;
  }
  if (def.id === 'supply_truck') {
    const rad = def.supplyRadius || 3;
    return lang === 'en' ? `Ammo ${rad}t` : `БК ${rad} кл.`;
  }
  if (def.id === 'ew') {
    const rad = def.ewRadius || 4;
    return lang === 'en' ? `Jam ${rad}t` : `РЭБ ${rad} кл.`;
  }
  if (def.id === 'rer_station') {
    const rad = def.rerRadius || 8;
    return lang === 'en' ? `SIGINT ${rad}t` : `РЭР ${rad} кл.`;
  }
  const minR = def.minRange || 1;
  const maxR = def.range || 0;
  if (maxR <= 0) return '';
  if (maxR >= 90) return lang === 'en' ? 'Global' : 'Вся карта';
  return lang === 'en'
    ? (minR > 1 ? `Rng ${minR}–${maxR}t` : `Rng ${maxR}t`)
    : (minR > 1 ? `Дальн. ${minR}–${maxR} кл.` : `Дальн. ${maxR} кл.`);
}

function getUnitShortRoleKey(typeId) {
  const map = {
    hq_satellite: 'bguide.role.hq_satellite',
    rec: 'bguide.role.rec',
    uav: 'bguide.role.rec',
    rer_station: 'bguide.role.rer_station',
    tnk: 'bguide.role.tnk',
    apc: 'bguide.role.apc',
    ifv: 'bguide.role.apc',
    ass: 'bguide.role.ass',
    inf: 'bguide.role.inf',
    par: 'bguide.role.ass',
    eng: 'bguide.role.eng',
    fpv: 'bguide.role.fpv',
    fpv_fiber: 'bguide.role.fpv_fiber',
    bmb: 'bguide.role.fpv',
    aid: 'bguide.role.fpv_fiber',
    mor: 'bguide.role.mor',
    mrl: 'bguide.role.mor',
    atg: 'bguide.role.atg',
    ew: 'bguide.role.ew',
    supply_truck: 'bguide.role.supply_truck'
  };
  return map[typeId] || 'bguide.role.generic';
}

/**
 * Pure helper (Node-testable): group the player's actual live units in this mission
 * into the 3 tactical pillars:
 *   - eyes: HQ Satellite + Recon UAVs + SIGINT
 *   - shield: 1st Echelon (Tanks, APCs, Assault, Infantry, Engineers)
 *   - fireRear: 2nd Echelon & Fire Support (FPVs, Mortar, ATGM, MLRS, EW, Supply Truck)
 */
export function buildMissionForceColumns(state) {
  const lang = state?.lang || 'ru';
  const alive = getAliveUnits(state, 'player').filter((u) => {
    const def = getUnitType(u.typeId);
    return def && !def.staticObj;
  });

  const groupMap = new Map();
  for (const u of alive) {
    const key = u.typeId;
    if (!groupMap.has(key)) {
      const def = getUnitType(key);
      groupMap.set(key, {
        typeId: key,
        count: 0,
        nameKey: def?.nameKey || `unit.${key}.name`,
        hp: def?.hp || u.maxHp || 0,
        damage: def?.damage || 0,
        minRange: def?.minRange || 0,
        range: def?.range || 0,
        rangeLabel: formatRangeSpec(def, lang),
        roleKey: getUnitShortRoleKey(key),
        icon: getUnitSilhouetteKind(key)
      });
    }
    groupMap.get(key).count += 1;
  }

  const eyes = [];
  const shield = [];
  const fireRear = [];

  // Always include HQ Satellite in EYES if available in HQ support
  const satCfg = state?.hqSupport?.player?.hq_satellite;
  if (satCfg && (satCfg.charges == null || satCfg.charges > 0 || satCfg.maxCharges > 0)) {
    eyes.push({
      typeId: 'hq_satellite',
      count: Math.max(1, satCfg.charges ?? 1),
      nameKey: 'hq.hq_satellite.name',
      hp: 0,
      damage: 0,
      minRange: 0,
      range: 99,
      rangeLabel: lang === 'en' ? 'Any sector' : 'Любая точка',
      roleKey: 'bguide.role.hq_satellite',
      icon: 'satellite'
    });
  }

  for (const item of groupMap.values()) {
    if (EYES_TYPES.has(item.typeId)) {
      eyes.push(item);
    } else if (SHIELD_TYPES.has(item.typeId)) {
      shield.push(item);
    } else {
      fireRear.push(item);
    }
  }

  return { eyes, shield, fireRear };
}

/**
 * Pure helper (Node-testable): evaluate the 4-step Turn Sequence indicator
 *   1) Recon (Satellite / Recon UAV)
 *   2) Cover Frontline (1st Echelon Tanks/Infantry/Assault)
 *   3) Fire Strike (Combat units with ammo & AP — prefer those with valid targets)
 *   4) Supply / Rear (Supply Truck / EW)
 * Returns structured status + clickable target unit / HQ order for each step!
 */
export function computeTurnSequenceState(state, tracker = {}) {
  if (!state || state.over) {
    return { steps: [], activeIndex: -1, allDone: true };
  }
  const alive = getAliveUnits(state, 'player').filter((u) => {
    const def = getUnitType(u.typeId);
    return def && !def.staticObj;
  });

  // 1. Recon step
  const reconUnits = alive.filter((u) => u.typeId === 'rec' || u.typeId === 'uav');
  const readyRecon = reconUnits.filter((u) => (u.ap || 0) > 0);
  const satObj = state.hqSupport?.player?.hq_satellite;
  const satReady = Boolean(satObj && (satObj.cooldown || 0) <= 0 && (satObj.charges == null || satObj.charges > 0));
  const reconDone = Boolean(
    tracker.reconDone ||
    (reconUnits.length > 0 && readyRecon.length === 0) ||
    (reconUnits.length === 0 && !satReady)
  );
  const reconTargetUnit = readyRecon[0] || reconUnits[0] || null;

  // 2. Cover / 1st Echelon step
  const shieldUnits = alive.filter((u) => SHIELD_TYPES.has(u.typeId));
  const readyShield = shieldUnits.filter((u) => (u.ap || 0) > 0);
  const inCoverShield = shieldUnits.filter((u) => {
    const tl = getTile(state, u.x, u.y);
    return tl && COVER_TYPES.has(tl.type);
  });
  const shieldMovedOrCovered = Boolean(
    tracker.coverDone ||
    shieldUnits.length === 0 ||
    readyShield.length === 0 ||
    (inCoverShield.length >= Math.min(2, shieldUnits.length) && readyShield.length < shieldUnits.length)
  );
  // Prefer a 1st-echelon unit that still has AP and is NOT yet in cover
  const shieldTargetUnit =
    readyShield.find((u) => {
      const tl = getTile(state, u.x, u.y);
      return !(tl && COVER_TYPES.has(tl.type));
    }) ||
    readyShield[0] ||
    shieldUnits[0] ||
    null;

  // 3. Fire Strike step
  const fireUnits = alive.filter((u) => {
    const def = getUnitType(u.typeId);
    return def && (def.damage || 0) > 0 && !u.fired;
  });
  const readyFire = fireUnits.filter((u) => (u.ap || 0) > 0 && (u.maxAmmo == null || (u.ammo || 0) > 0));
  let fireWithTargets = null;
  for (const u of readyFire) {
    const tgs = CombatSystem.getValidAttackTargets(state, u) || [];
    if (tgs.length > 0) {
      fireWithTargets = u;
      break;
    }
  }
  const strikeDone = Boolean(
    tracker.strikeDone ||
    readyFire.length === 0
  );
  const strikeTargetUnit = fireWithTargets || readyFire[0] || fireUnits[0] || null;

  // 4. Supply / Logistics step (skip Supply Truck standby when ALL friendly units have full ammo >= 95%!)
  const armyAmmoFull = isArmyAmmoFull(state, 'player', 0.95);
  const supplyUnits = alive.filter((u) => SUPPLY_REAR_TYPES.has(u.typeId));
  const actionableSupply = supplyUnits.filter((u) => {
    if ((u.ap || 0) <= 0) return false;
    if (u.typeId === 'supply_truck' && armyAmmoFull) return false;
    return true;
  });
  const supplyDone = Boolean(
    tracker.supplyDone ||
    supplyUnits.length === 0 ||
    actionableSupply.length === 0
  );
  const supplyTargetUnit =
    actionableSupply.find((u) => u.typeId === 'supply_truck') ||
    actionableSupply[0] ||
    supplyUnits[0] ||
    null;

  const rawSteps = [
    {
      id: 'recon',
      index: 1,
      icon: 'recon',
      labelKey: 'tseq.step1',
      done: reconDone,
      hasAssets: reconUnits.length > 0 || satReady,
      readyCount: readyRecon.length + (satReady ? 1 : 0),
      targetUnitId: reconTargetUnit ? reconTargetUnit.uid : null,
      hqActionId: (!reconTargetUnit && satReady) ? 'hq_satellite' : null
    },
    {
      id: 'cover',
      index: 2,
      icon: 'cover',
      labelKey: 'tseq.step2',
      done: shieldMovedOrCovered,
      hasAssets: shieldUnits.length > 0,
      readyCount: readyShield.length,
      targetUnitId: shieldTargetUnit ? shieldTargetUnit.uid : null,
      hqActionId: null
    },
    {
      id: 'strike',
      index: 3,
      icon: 'strike',
      labelKey: 'tseq.step3',
      done: strikeDone,
      hasAssets: fireUnits.length > 0,
      readyCount: readyFire.length,
      hasLiveTargets: Boolean(fireWithTargets),
      targetUnitId: strikeTargetUnit ? strikeTargetUnit.uid : null,
      hqActionId: null
    },
    {
      id: 'supply',
      index: 4,
      icon: 'supply',
      labelKey: 'tseq.step4',
      done: supplyDone,
      hasAssets: supplyUnits.length > 0,
      readyCount: actionableSupply.length,
      targetUnitId: supplyTargetUnit ? supplyTargetUnit.uid : null,
      hqActionId: null
    }
  ];

  // Determine the single highlighted current step (first incomplete step; if enemy turn -> none)
  const isPlayerTurn = state.activeTeam === 'player';
  let activeIndex = -1;
  if (isPlayerTurn) {
    // If we have live enemies in sights right now and recon is done, promote strike if cover is already started
    for (let i = 0; i < rawSteps.length; i++) {
      if (!rawSteps[i].done) {
        activeIndex = i;
        break;
      }
    }
  }

  const steps = rawSteps.map((st, idx) => ({
    ...st,
    status: !isPlayerTurn
      ? (st.done ? 'done' : 'pending')
      : st.done
        ? 'done'
        : idx === activeIndex
          ? 'active'
          : 'pending'
  }));

  return {
    steps,
    activeIndex,
    allDone: steps.every((st) => st.done)
  };
}

/**
 * Render the compact 4-step live Turn Sequence Bar inside `#turn-sequence-bar`.
 */
export function renderTurnSequenceBar(container, state, seqState, lang = 'ru', onStepClick = null) {
  if (!container) return;
  if (!state || state.over || !seqState || !seqState.steps.length) {
    container.classList.add('hidden');
    return;
  }

  const isPlayerTurn = state.activeTeam === 'player';
  container.classList.remove('hidden');
  container.classList.toggle('tseq-enemy', !isPlayerTurn);

  const html = seqState.steps.map((st, idx) => {
    const cls = `tseq-pill tseq-${st.status}${st.hasLiveTargets ? ' tseq-hot' : ''}`;
    const iconSvg = st.status === 'done' ? getTacticalSvg('check', 13) : getTacticalSvg(st.icon, 13);
    const arrow = idx < seqState.steps.length - 1
      ? `<span class="tseq-sep" aria-hidden="true">${getTacticalSvg('arrow', 12)}</span>`
      : '';
    const titleTip = t(lang, `tseq.tip_${st.id}`);
    return `
      <button type="button" class="${cls}" data-step-id="${st.id}" title="${titleTip}">
        <span class="tseq-ico">${iconSvg}</span>
        <span class="tseq-num">${st.index}</span>
        <span class="tseq-lbl">${t(lang, st.labelKey)}</span>
      </button>${arrow}`;
  }).join('');

  if (container.dataset.lastHtml !== html) {
    container.innerHTML = html;
    container.dataset.lastHtml = html;
  }
  container._latestSteps = seqState.steps;
  container._onStepClick = onStepClick;
  if (!container._delegatedBound) {
    container._delegatedBound = true;
    container.addEventListener('click', (e) => {
      const btn = e.target?.closest?.('.tseq-pill');
      if (!btn || !container._latestSteps || typeof container._onStepClick !== 'function') return;
      const found = container._latestSteps.find((s) => s.id === btn.dataset.stepId);
      if (found) container._onStepClick(found);
    });
  }
}

/**
 * 4 large, colorful military SVG tactical dioramas for the single-screen Commander Briefing Tablet.
 * Zero external assets, zero emoji, instant 3-second visual comprehension.
 */
export function getVisualGuideDioramaSvg(kind) {
  switch (kind) {
    case 'recon':
      // 1. СВЕТИ ТУМАН: drone/satellite silhouette illuminates red target in grey urban blocks
      return `<svg class="bg-diorama-svg" viewBox="0 0 280 148" fill="none" aria-hidden="true">
        <defs>
          <radialGradient id="bgRecBeam" cx="62%" cy="62%" r="48%">
            <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.48"/>
            <stop offset="58%" stop-color="#0284c7" stop-opacity="0.16"/>
            <stop offset="100%" stop-color="#0f172a" stop-opacity="0"/>
          </radialGradient>
          <linearGradient id="bgFog" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#1e293b" stop-opacity="0.92"/>
            <stop offset="100%" stop-color="#0f172a" stop-opacity="0.96"/>
          </linearGradient>
        </defs>
        <rect width="280" height="148" rx="8" fill="url(#bgFog)"/>
        <!-- Grey city grid & fogged blocks -->
        <g stroke="#334155" stroke-width="1" opacity="0.6">
          <path d="M24 128L140 72L256 128M60 144L176 88M104 144L220 88"/>
          <path d="M40 94L156 144M92 78L208 134"/>
        </g>
        <!-- Fogged grey buildings -->
        <g fill="#334155" stroke="#475569" stroke-width="1.2">
          <polygon points="34,94 64,80 90,92 60,106"/>
          <polygon points="34,94 60,106 60,122 34,110" fill="#1e293b"/>
          <polygon points="90,92 60,106 60,122 90,108" fill="#273449"/>
          <polygon points="196,62 228,48 254,60 222,74"/>
          <polygon points="196,62 222,74 222,92 196,80" fill="#1e293b"/>
        </g>
        <!-- Cleared recon spotlight cone -->
        <polygon points="64,34 126,120 236,104 188,52" fill="#38bdf8" opacity="0.13"/>
        <ellipse cx="176" cy="92" rx="64" ry="34" fill="url(#bgRecBeam)" stroke="#38bdf8" stroke-width="1.8" stroke-dasharray="6 4"/>
        <ellipse cx="176" cy="92" rx="34" ry="18" stroke="#7dd3fc" stroke-width="1.2" opacity="0.75"/>
        <!-- Exposed Red Enemy Target inside cleared fog -->
        <g transform="translate(176,92)">
          <polygon points="-14,-4 4,-12 18,-4 0,4" fill="#ef4444" stroke="#fecaca" stroke-width="1.4"/>
          <line x1="6" y1="-8" x2="22" y2="-15" stroke="#fca5a5" stroke-width="2.4" stroke-linecap="round"/>
          <circle cx="0" cy="-3" r="18" stroke="#f43f5e" stroke-width="2"/>
          <path d="M0 -25v8M0 11v8M-24 -3h8M16 -3h8" stroke="#fb7185" stroke-width="2" stroke-linecap="round"/>
        </g>
        <!-- Friendly Recon UAV Silhouette top-left -->
        <g transform="translate(62,32)">
          <circle cx="-18" cy="-8" r="7" stroke="#7dd3fc" stroke-width="1.6" fill="#0c4a6e" fill-opacity="0.55"/>
          <circle cx="18" cy="-8" r="7" stroke="#7dd3fc" stroke-width="1.6" fill="#0c4a6e" fill-opacity="0.55"/>
          <circle cx="-16" cy="10" r="7" stroke="#7dd3fc" stroke-width="1.6" fill="#0c4a6e" fill-opacity="0.55"/>
          <circle cx="16" cy="10" r="7" stroke="#7dd3fc" stroke-width="1.6" fill="#0c4a6e" fill-opacity="0.55"/>
          <path d="M-14 -5L14 7M14 -5L-14 7" stroke="#bae6fd" stroke-width="2.2"/>
          <rect x="-7" y="-5" width="14" height="11" rx="3" fill="#38bdf8" stroke="#e0f2fe" stroke-width="1.4"/>
          <circle cx="0" cy="1" r="2.2" fill="#0f172a"/>
        </g>
        <text x="176" y="136" text-anchor="middle" fill="#fda4af" font-family="system-ui,sans-serif" font-size="11" font-weight="800" letter-spacing="0.06em">КОНТАКТ!</text>
      </svg>`;

    case 'cover':
      // 2. ЗАЙМИ ДОМА ПЕХОТОЙ: soldiers enter building cutaway -> +35% armor shield
      return `<svg class="bg-diorama-svg" viewBox="0 0 280 148" fill="none" aria-hidden="true">
        <rect width="280" height="148" rx="8" fill="#0f1a1b"/>
        <!-- Street & green reachable highlight under building -->
        <polygon points="104,88 188,50 250,78 166,116" fill="#10b981" fill-opacity="0.22" stroke="#34d399" stroke-width="2"/>
        <!-- Cutaway 3D building walls + interior rooms -->
        <g>
          <!-- Interior dark floor -->
          <polygon points="122,86 184,58 232,80 170,108" fill="#1e293b"/>
          <!-- Interior cross partitions -->
          <line x1="153" y1="72" x2="201" y2="94" stroke="#475569" stroke-width="3"/>
          <line x1="146" y1="97" x2="208" y2="69" stroke="#475569" stroke-width="3"/>
          <!-- Outer cutaway concrete-brick rim -->
          <polygon points="122,86 184,58 232,80 170,108" fill="none" stroke="#cbd5e1" stroke-width="4.5" stroke-linejoin="round"/>
          <polygon points="122,86 170,108 170,122 122,100" fill="#475569" stroke="#64748b" stroke-width="1.2"/>
          <polygon points="232,80 170,108 170,122 232,94" fill="#334155" stroke="#64748b" stroke-width="1.2"/>
          <!-- Door entrance glow -->
          <polygon points="134,94 148,100 148,112 134,106" fill="#34d399" fill-opacity="0.65"/>
        </g>
        <!-- Friendly Infantry entering building with curved green arrow -->
        <g transform="translate(56,94)">
          <circle cx="-10" cy="-12" r="5" fill="#60a5fa"/>
          <path d="M-16 2c0-5 3-8 6-8s6 3 6 8v6h-12v-6z" fill="#3b82f6" stroke="#bfdbfe" stroke-width="1.2"/>
          <circle cx="8" cy="-7" r="5" fill="#60a5fa"/>
          <path d="M2 7c0-5 3-8 6-8s6 3 6 8v6H2V7z" fill="#2563eb" stroke="#bfdbfe" stroke-width="1.2"/>
        </g>
        <path d="M78 96 Q102 82 132 95" stroke="#34d399" stroke-width="3" stroke-linecap="round" stroke-dasharray="5 4"/>
        <polygon points="136,97 125,89 127,101" fill="#34d399"/>
        <!-- Emerald Shield +35% Badge -->
        <g transform="translate(184,36)">
          <path d="M0 -22 L20 -14 V0 C20 13 11 21 0 25 C-11 21 -20 13 -20 0 V-14 Z" fill="#065f46" stroke="#34d399" stroke-width="2.4"/>
          <text x="0" y="5" text-anchor="middle" fill="#ecfdf5" font-family="system-ui,sans-serif" font-size="13" font-weight="900">+35%</text>
        </g>
      </svg>`;

    case 'strike':
      // 3. БЕЙ ПО ЖЁЛТОЙ СЕТКЕ: mortar/FPV strikes enemy inside bright yellow attack range grid
      return `<svg class="bg-diorama-svg" viewBox="0 0 280 148" fill="none" aria-hidden="true">
        <rect width="280" height="148" rx="8" fill="#18130d"/>
        <!-- Yellow Attack Range Grid (preserved signature mechanic!) -->
        <g transform="translate(128,82)">
          <polygon points="0,-46 106,0 0,46 -106,0" fill="#facc15" fill-opacity="0.14" stroke="#facc15" stroke-width="2.4"/>
          <line x1="-53" y1="-23" x2="53" y2="23" stroke="#fde047" stroke-width="1.1" stroke-opacity="0.5"/>
          <line x1="-53" y1="23" x2="53" y2="-23" stroke="#fde047" stroke-width="1.1" stroke-opacity="0.5"/>
          <line x1="-26" y1="-34" x2="80" y2="12" stroke="#fde047" stroke-width="0.9" stroke-opacity="0.35"/>
          <line x1="-80" y1="-12" x2="26" y2="34" stroke="#fde047" stroke-width="0.9" stroke-opacity="0.35"/>
        </g>
        <!-- Friendly Mortar / FPV crew left -->
        <g transform="translate(46,104)">
          <circle cx="0" cy="0" r="14" fill="#1e3a8a" fill-opacity="0.7" stroke="#60a5fa" stroke-width="2"/>
          <path d="M-8 6h16M-4 6L6 -9l4 2.5L0 6" stroke="#93c5fd" stroke-width="2.2" stroke-linecap="round"/>
        </g>
        <!-- High parabolic strike arc over house -->
        <path d="M54 94 Q138 4 202 74" stroke="#fbbf24" stroke-width="3" stroke-linecap="round" stroke-dasharray="6 4"/>
        <!-- FPV / Shell silhouette mid-arc -->
        <g transform="translate(136,42) rotate(12)">
          <polygon points="-9,-4 10,0 -9,4 -5,0" fill="#fef08a" stroke="#f59e0b" stroke-width="1.2"/>
        </g>
        <!-- Crimson Target + Blast inside Yellow Grid -->
        <g transform="translate(204,80)">
          <polygon points="0,-24 7,-9 23,-10 11,2 16,18 0,9 -16,18 -11,2 -23,-10 -7,-9" fill="#f97316" fill-opacity="0.45" stroke="#fbbf24" stroke-width="1.5"/>
          <rect x="-13" y="-11" width="26" height="22" rx="3" fill="none" stroke="#f43f5e" stroke-width="2.4"/>
          <circle cx="0" cy="0" r="6" fill="#ef4444" stroke="#fecaca" stroke-width="1.6"/>
        </g>
      </svg>`;

    case 'supply':
    default:
      // 4. ПОДВЕЗИ ПАТРОНЫ: supply truck tucked behind building refills blue ammo bar
      return `<svg class="bg-diorama-svg" viewBox="0 0 280 148" fill="none" aria-hidden="true">
        <rect width="280" height="148" rx="8" fill="#0d1522"/>
        <!-- Blue Supply Aura Ring -->
        <ellipse cx="146" cy="86" rx="84" ry="40" fill="#38bdf8" fill-opacity="0.11" stroke="#38bdf8" stroke-width="2" stroke-dasharray="7 5"/>
        <!-- Protective Building between Truck and Front -->
        <g>
          <polygon points="108,74 146,56 178,70 140,88" fill="#475569" stroke="#94a3b8" stroke-width="1.6"/>
          <polygon points="108,74 140,88 140,108 108,94" fill="#334155"/>
          <polygon points="178,70 140,88 140,108 178,90" fill="#1e293b"/>
        </g>
        <!-- Friendly Supply Truck safely behind building (left-bottom) -->
        <g transform="translate(66,94)">
          <rect x="-24" y="-14" width="32" height="20" rx="2.5" fill="#0284c7" stroke="#bae6fd" stroke-width="1.6"/>
          <path d="M8 -8h13l6 7v7H8V-8z" fill="#0369a1" stroke="#bae6fd" stroke-width="1.6"/>
          <circle cx="-14" cy="9" r="4.5" fill="#0f172a" stroke="#7dd3fc" stroke-width="2"/>
          <circle cx="16" cy="9" r="4.5" fill="#0f172a" stroke="#7dd3fc" stroke-width="2"/>
          <path d="M-12 -4h8M-8 -8v8" stroke="#e0f2fe" stroke-width="2.2" stroke-linecap="round"/>
        </g>
        <!-- Resupply Link to Frontline Squad -->
        <path d="M98 92 Q150 116 198 88" stroke="#38bdf8" stroke-width="2.6" stroke-dasharray="5 3" stroke-linecap="round"/>
        <polygon points="203,85 191,84 196,94" fill="#38bdf8"/>
        <!-- Frontline Squad + Blue Refilling Ammo Bar -->
        <g transform="translate(216,80)">
          <circle cx="0" cy="-2" r="14" fill="#1e3a8a" stroke="#60a5fa" stroke-width="2"/>
          <path d="M-6 4l6-12 6 12z" fill="#93c5fd"/>
          <!-- Blue Ammo Bar -->
          <rect x="-28" y="-34" width="56" height="13" rx="3" fill="#0f172a" stroke="#38bdf8" stroke-width="1.5"/>
          <rect x="-25" y="-31" width="11" height="7" rx="1.2" fill="#38bdf8"/>
          <rect x="-12" y="-31" width="11" height="7" rx="1.2" fill="#38bdf8"/>
          <rect x="1" y="-31" width="11" height="7" rx="1.2" fill="#38bdf8"/>
          <rect x="14" y="-31" width="11" height="7" rx="1.2" fill="#7dd3fc"/>
          <text x="0" y="-40" text-anchor="middle" fill="#bae6fd" font-family="system-ui,sans-serif" font-size="10.5" font-weight="800">БК 100%</text>
        </g>
      </svg>`;
  }
}

/**
 * Pure helper (Node-testable): 4 visual cards with colorful SVG dioramas and concise 5-6 word captions.
 */
export function buildVisualGuideCards(lang = 'ru') {
  const specs = [
    { id: 'recon', accent: 'cyan', titleKey: 'bguide.card1.title', subKey: 'bguide.card1.sub' },
    { id: 'cover', accent: 'emerald', titleKey: 'bguide.card2.title', subKey: 'bguide.card2.sub' },
    { id: 'strike', accent: 'amber', titleKey: 'bguide.card3.title', subKey: 'bguide.card3.sub' },
    { id: 'supply', accent: 'blue', titleKey: 'bguide.card4.title', subKey: 'bguide.card4.sub' }
  ];
  return specs.map((sp) => ({
    ...sp,
    title: t(lang, sp.titleKey),
    sub: t(lang, sp.subKey),
    svg: getVisualGuideDioramaSvg(sp.id)
  }));
}

export function renderVisualGuideHtml(lang = 'ru') {
  const cards = buildVisualGuideCards(lang);
  return `
    <div class="bg-visual-4">
      ${cards.map((c) => `
        <article class="bg-vcard bg-vcard-${c.accent}" data-guide-card="${c.id}">
          <div class="bg-vcard-art">${c.svg}</div>
          <div class="bg-vcard-caption">
            <div class="bg-vcard-title">${c.title}</div>
            <div class="bg-vcard-sub">${c.sub}</div>
          </div>
        </article>
      `).join('')}
    </div>`;
}

/**
 * Single-screen visual Commander Tactical Briefing Tablet ("Тактический планшет командира")
 * 4 large colorful SVG dioramas + concise 5-6 word captions + 1-click "НАЧАТЬ БОЙ [Пробел]".
 */
export class BattleBriefingGuide {
  constructor(opts = {}) {
    this.openState = false;
    this.pageIndex = 0;
    this.totalPages = 1;
    this._state = null;
    this._onClose = opts.onClose || null;
    this._onClickSound = opts.onClickSound || null;
    this._bound = false;
  }

  _el(id) {
    return typeof document !== 'undefined' ? document.getElementById(id) : null;
  }

  bind() {
    if (this._bound || typeof document === 'undefined') return;
    this._bound = true;

    this._el('bguide-close-top')?.addEventListener('click', () => this.close());
    this._el('bguide-battle-btn')?.addEventListener('click', () => this.close());

    this._el('battle-guide-modal')?.addEventListener('click', (e) => {
      if (e.target === this._el('battle-guide-modal')) this.close();
    });
  }

  isOpen() {
    return this.openState;
  }

  open(state) {
    this.bind();
    this._state = state || this._state;
    this.pageIndex = 0;
    this.openState = true;
    this.render();
    this._el('battle-guide-modal')?.classList.remove('hidden');
    return true;
  }

  close() {
    if (!this.openState) return false;
    this.openState = false;
    this._el('battle-guide-modal')?.classList.add('hidden');
    this._onClickSound?.();
    this._onClose?.();
    return true;
  }

  closeSilent() {
    this.openState = false;
    this._el('battle-guide-modal')?.classList.add('hidden');
  }

  goToPage() {
    this.pageIndex = 0;
  }

  nextPage() {
    this.close();
  }

  prevPage() {
    this.pageIndex = 0;
  }

  handleKeyDown(e) {
    if (!this.openState) return false;
    if (e.code === 'Space' || e.key === 'Escape' || e.code === 'Enter') {
      e.preventDefault();
      this.close();
      return true;
    }
    return false;
  }

  render() {
    const modal = this._el('battle-guide-modal');
    if (!modal) return;
    const state = this._state;
    const lang = state?.lang || 'ru';

    const titleEl = this._el('bguide-title');
    if (titleEl) titleEl.textContent = t(lang, 'bguide.title');
    const subEl = this._el('bguide-sub');
    if (subEl) {
      const scName = state?.scenario?.nameKey ? t(lang, state.scenario.nameKey) : '';
      subEl.textContent = scName ? `${t(lang, 'bguide.sub')} — ${scName}` : t(lang, 'bguide.sub');
    }

    const bodyEl = this._el('bguide-body');
    if (bodyEl) {
      bodyEl.innerHTML = renderVisualGuideHtml(lang);
    }

    const goBtn = this._el('bguide-battle-btn');
    if (goBtn) {
      goBtn.textContent = t(lang, 'bguide.to_battle');
    }
  }
}
