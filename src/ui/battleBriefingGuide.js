// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Commander Tactical Briefing Tablet & Turn Sequence Bar
// Pure presentation/UI layer module (ZERO src/core/ edits, ZERO emoji — strict tactical SVG)
// ═══════════════════════════════════════════════════════════════════════════

import { getAliveUnits, getTile } from '../core/state.js';
import { getUnitType } from '../core/config.js';
import { CombatSystem } from '../core/combat.js';
import { t } from '../i18n.js';

const EYES_TYPES = new Set(['rec', 'uav', 'sat', 'rer_station']);
const SHIELD_TYPES = new Set(['tnk', 'apc', 'ifv', 'tec', 'ass', 'inf', 'par', 'eng', 'hel']);
const COVER_TYPES = new Set(['building', 'urban_block', 'ruins', 'trench', 'bunker', 'forest']);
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

  // 4. Supply / Logistics step
  const supplyUnits = alive.filter((u) => SUPPLY_REAR_TYPES.has(u.typeId));
  const readySupply = supplyUnits.filter((u) => (u.ap || 0) > 0);
  const supplyDone = Boolean(
    tracker.supplyDone ||
    supplyUnits.length === 0 ||
    readySupply.length === 0
  );
  const supplyTargetUnit =
    readySupply.find((u) => u.typeId === 'supply_truck') ||
    readySupply[0] ||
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
      readyCount: readySupply.length,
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
 * Interactive Commander Tactical Briefing Tablet ("Тактический планшет командира")
 * 3 crisp military screens:
 *   0: Your Force & Roles (3 columns: EYES / SHIELD / FIRE & REAR with real mission counts)
 *   1: Proper Turn Order (4-step horizontal chain)
 *   2: How to Read the Ground Grid (Green move / +35% shield cover / Amber-red strike grid / Scarlet lock)
 */
export class BattleBriefingGuide {
  constructor(opts = {}) {
    this.openState = false;
    this.pageIndex = 0;
    this.totalPages = 3;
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
    this._el('bguide-prev-btn')?.addEventListener('click', () => this.prevPage());
    this._el('bguide-next-btn')?.addEventListener('click', () => this.nextPage());

    this._el('battle-guide-modal')?.addEventListener('click', (e) => {
      if (e.target === this._el('battle-guide-modal')) this.close();
    });

    for (let i = 0; i < this.totalPages; i++) {
      this._el(`bguide-tab-${i}`)?.addEventListener('click', () => this.goToPage(i));
    }
  }

  isOpen() {
    return this.openState;
  }

  open(state, { startPage = 0 } = {}) {
    this.bind();
    this._state = state || this._state;
    this.pageIndex = Math.max(0, Math.min(this.totalPages - 1, startPage));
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

  goToPage(idx) {
    const next = Math.max(0, Math.min(this.totalPages - 1, idx));
    if (next !== this.pageIndex) {
      this.pageIndex = next;
      this._onClickSound?.();
      this.render();
    }
  }

  nextPage() {
    if (this.pageIndex < this.totalPages - 1) {
      this.goToPage(this.pageIndex + 1);
    } else {
      this.close();
    }
  }

  prevPage() {
    if (this.pageIndex > 0) {
      this.goToPage(this.pageIndex - 1);
    }
  }

  handleKeyDown(e) {
    if (!this.openState) return false;
    if (e.code === 'Space' || e.key === 'Escape') {
      e.preventDefault();
      this.close();
      return true;
    }
    if (e.code === 'ArrowRight' || e.code === 'Enter') {
      e.preventDefault();
      this.nextPage();
      return true;
    }
    if (e.code === 'ArrowLeft') {
      e.preventDefault();
      this.prevPage();
      return true;
    }
    if (e.key === '1' || e.key === '2' || e.key === '3') {
      e.preventDefault();
      this.goToPage(Number(e.key) - 1);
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

    const tabKeys = ['bguide.tab_0', 'bguide.tab_1', 'bguide.tab_2'];
    for (let i = 0; i < this.totalPages; i++) {
      const tb = this._el(`bguide-tab-${i}`);
      if (tb) {
        tb.textContent = t(lang, tabKeys[i]);
        tb.classList.toggle('active', i === this.pageIndex);
      }
    }

    const bodyEl = this._el('bguide-body');
    if (bodyEl) {
      if (this.pageIndex === 0) bodyEl.innerHTML = this._renderPageForces(state, lang);
      else if (this.pageIndex === 1) bodyEl.innerHTML = this._renderPageTurnOrder(lang);
      else bodyEl.innerHTML = this._renderPageGridLegend(lang);
    }

    const prevBtn = this._el('bguide-prev-btn');
    const nextBtn = this._el('bguide-next-btn');
    const goBtn = this._el('bguide-battle-btn');
    if (prevBtn) {
      prevBtn.textContent = t(lang, 'bguide.prev');
      prevBtn.disabled = this.pageIndex === 0;
    }
    if (nextBtn) {
      nextBtn.textContent = this.pageIndex < this.totalPages - 1 ? t(lang, 'bguide.next') : t(lang, 'bguide.finish_read');
      nextBtn.classList.toggle('hidden', this.pageIndex === this.totalPages - 1);
    }
    if (goBtn) {
      goBtn.textContent = t(lang, 'bguide.to_battle');
    }
  }

  _renderPageForces(state, lang) {
    const cols = buildMissionForceColumns(state);
    const renderUnitRow = (it) => {
      const name = t(lang, it.nameKey);
      const qty = it.count > 1 ? `<span class="bg-qty">×${it.count}</span>` : '';
      const rng = it.rangeLabel ? `<span class="bg-stat">${it.rangeLabel}</span>` : '';
      const dmg = it.damage > 0 ? `<span class="bg-stat bg-stat-dmg">${t(lang, 'bguide.dmg_short', { n: it.damage })}</span>` : '';
      return `
        <div class="bg-unit-row">
          <span class="bg-unit-ico">${getTacticalSvg(it.icon, 16)}</span>
          <div class="bg-unit-info">
            <div class="bg-unit-name">${name} ${qty}</div>
            <div class="bg-unit-role">${t(lang, it.roleKey)}</div>
          </div>
          <div class="bg-unit-stats">${rng}${dmg}</div>
        </div>`;
    };

    const emptyMsg = `<div class="bg-empty">${t(lang, 'bguide.none_in_mission')}</div>`;

    return `
      <div class="bg-page-lead">${t(lang, 'bguide.p1_lead')}</div>
      <div class="bg-cols-3">
        <div class="bg-col bg-col-eyes">
          <div class="bg-col-head">
            <span class="bg-col-ico">${getTacticalSvg('recon', 18)}</span>
            <div>
              <div class="bg-col-title">${t(lang, 'bguide.col_eyes_title')}</div>
              <div class="bg-col-sub">${t(lang, 'bguide.col_eyes_sub')}</div>
            </div>
          </div>
          <div class="bg-col-desc">${t(lang, 'bguide.col_eyes_desc')}</div>
          <div class="bg-unit-list">${cols.eyes.length ? cols.eyes.map(renderUnitRow).join('') : emptyMsg}</div>
        </div>

        <div class="bg-col bg-col-shield">
          <div class="bg-col-head">
            <span class="bg-col-ico">${getTacticalSvg('shield', 18)}</span>
            <div>
              <div class="bg-col-title">${t(lang, 'bguide.col_shield_title')}</div>
              <div class="bg-col-sub">${t(lang, 'bguide.col_shield_sub')}</div>
            </div>
          </div>
          <div class="bg-col-desc">${t(lang, 'bguide.col_shield_desc')}</div>
          <div class="bg-unit-list">${cols.shield.length ? cols.shield.map(renderUnitRow).join('') : emptyMsg}</div>
        </div>

        <div class="bg-col bg-col-fire">
          <div class="bg-col-head">
            <span class="bg-col-ico">${getTacticalSvg('crosshair', 18)}</span>
            <div>
              <div class="bg-col-title">${t(lang, 'bguide.col_fire_title')}</div>
              <div class="bg-col-sub">${t(lang, 'bguide.col_fire_sub')}</div>
            </div>
          </div>
          <div class="bg-col-desc">${t(lang, 'bguide.col_fire_desc')}</div>
          <div class="bg-unit-list">${cols.fireRear.length ? cols.fireRear.map(renderUnitRow).join('') : emptyMsg}</div>
        </div>
      </div>`;
  }

  _renderPageTurnOrder(lang) {
    const steps = [
      { n: 1, icon: 'recon', cls: 'cyan', tk: 'bguide.s1_title', dk: 'bguide.s1_desc' },
      { n: 2, icon: 'shield', cls: 'emerald', tk: 'bguide.s2_title', dk: 'bguide.s2_desc' },
      { n: 3, icon: 'crosshair', cls: 'amber', tk: 'bguide.s3_title', dk: 'bguide.s3_desc' },
      { n: 4, icon: 'supply', cls: 'steel', tk: 'bguide.s4_title', dk: 'bguide.s4_desc' }
    ];
    return `
      <div class="bg-page-lead">${t(lang, 'bguide.p2_lead')}</div>
      <div class="bg-chain-4">
        ${steps.map((s, idx) => `
          <div class="bg-step-card bg-tone-${s.cls}">
            <div class="bg-step-top">
              <span class="bg-step-badge">0${s.n}</span>
              <span class="bg-step-ico">${getTacticalSvg(s.icon, 20)}</span>
            </div>
            <div class="bg-step-title">${t(lang, s.tk)}</div>
            <div class="bg-step-desc">${t(lang, s.dk)}</div>
          </div>
          ${idx < steps.length - 1 ? `<div class="bg-chain-arrow">${getTacticalSvg('arrow', 18)}</div>` : ''}
        `).join('')}
      </div>
      <div class="bg-tip-strip">
        <span class="bg-tip-ico">${getTacticalSvg('help', 16)}</span>
        <span>${t(lang, 'bguide.p2_tip')}</span>
      </div>`;
  }

  _renderPageGridLegend(lang) {
    return `
      <div class="bg-page-lead">${t(lang, 'bguide.p3_lead')}</div>
      <div class="bg-legend-3">
        <div class="bg-leg-card bg-leg-move">
          <div class="bg-leg-swatch">
            <div class="bg-sw-tile bg-sw-green"></div>
            <div class="bg-sw-tile bg-sw-cover">${getTacticalSvg('shield', 16)}<span>+35%</span></div>
          </div>
          <div class="bg-leg-title">${t(lang, 'bguide.leg_move_title')}</div>
          <div class="bg-leg-desc">${t(lang, 'bguide.leg_move_desc')}</div>
        </div>

        <div class="bg-leg-card bg-leg-range">
          <div class="bg-leg-swatch">
            <div class="bg-sw-tile bg-sw-amber-grid">${getTacticalSvg('grid', 18)}</div>
          </div>
          <div class="bg-leg-title">${t(lang, 'bguide.leg_range_title')}</div>
          <div class="bg-leg-desc">${t(lang, 'bguide.leg_range_desc')}</div>
        </div>

        <div class="bg-leg-card bg-leg-target">
          <div class="bg-leg-swatch">
            <div class="bg-sw-tile bg-sw-crimson">${getTacticalSvg('crosshair', 18)}</div>
          </div>
          <div class="bg-leg-title">${t(lang, 'bguide.leg_target_title')}</div>
          <div class="bg-leg-desc">${t(lang, 'bguide.leg_target_desc')}</div>
        </div>
      </div>
      <div class="bg-tip-strip">
        <span class="bg-tip-ico">${getTacticalSvg('grid', 16)}</span>
        <span>${t(lang, 'bguide.p3_tip')}</span>
      </div>`;
  }
}
