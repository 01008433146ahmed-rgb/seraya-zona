// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Application Bootstrap & GameLoop Controller
// ═══════════════════════════════════════════════════════════════════════

import { t, SUPPORTED_LANGS } from './i18n.js';
import {
  GAME_CONSTANTS,
  PHASES,
  FACTIONS,
  TERRAIN,
  UNIT_TYPES,
  HQ_SUPPORT,
  getUnitType
} from './core/config.js';
import {
  createInitialState,
  getAliveUnits,
  getSelectedUnit,
  getUnitAt,
  getUnitById,
  getTile,
  setSelectedUnit,
  setHoverTile,
  setActionMode,
  setPhase,
  clearHighlights,
  clearTurnSummary
} from './core/state.js';
import { MapEngine } from './core/map.js';
import { UnitManager } from './core/units.js';
import { CombatSystem } from './core/combat.js';
import { AIController } from './core/ai.js';
import { Renderer } from './view/renderer.js';
import { soundEngine } from './view/sound.js';
import { UIManager } from './view/ui.js';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class GameLoop {
  constructor() {
    this.state = null;
    this.ui = new UIManager();
    this.renderer = null;
    this.inGame = false;
    this.aiRunning = false;
    this.tutorialShown = false;
    this.lastLaunchConfig = null;
    this.rafId = null;

    this.uiState = {
      showThreatMap: false,
      showSupplyLines: false,
      showEwOverlay: true,
      cameraMode: 'optic',
      pipEnabled: true,
      guideEnabled: true,
      guideStep: null,
      activeIntelContact: null,
      hoverPath: null,
      hoverSafety: null,
      priorityTarget: null,
      relationships: null,
      moveCostMap: null,
      canUseHq: (id) => this._canUseHq(id)
    };

    this._lastHoverKey = '';
  }

  init() {
    const canvas = document.getElementById('game-canvas');
    const minimap = document.getElementById('minimap-canvas');
    this.renderer = new Renderer(canvas, minimap);

    this.ui.bindHandlers({
      onUiClick: () => soundEngine.playUiClick(),
      onStartScenario: (cfg) => this.startMatch(cfg),
      onToggleLang: () => this.toggleLanguage(),
      onToggleMute: () => this.toggleMute(),
      onSelectUnit: (uid) => this.selectUnitById(uid),
      onCycleActiveUnit: () => this.cycleActiveUnit(),
      onSkipPhase: () => this.skipPhase(),
      onEndTurn: () => this.endPlayerTurn(),
      onToggleOverlay: (which) => this.toggleOverlay(which),
      onToggleCameraMode: () => this.toggleCameraMode(),
      onTogglePip: () => this.togglePip(),
      onClosePip: () => this.renderer?.hidePipCam(),
      onToggleGuide: () => this.toggleGuide(),
      onReconIntelContact: (contact) => this.reconIntelContact(contact),
      onCloseIntelPopover: () => {
        this.uiState.activeIntelContact = null;
      },
      onActivateHq: (supportId) => this.toggleHqMode(supportId),
      onCancelMode: () => this.cancelActionMode(),
      onUnitAction: (actionId) => this.handleUnitActionButton(actionId),
      onConfirmCombat: () => this.confirmCombat(),
      onCancelCombat: () => this.cancelCombat(),
      onZoom: (factor) => this.renderer?.zoomBy(factor),
      onCenterCamera: () => this.centerOnPlayerArmy(false),
      onCenterTile: (x, y) => this.renderer?.centerOn(this.state, x, y, false),
      onReturnMenu: () => this.returnToMenu(),
      onReplayScenario: () => this.replayMatch()
    });

    this._bindCanvasInput(canvas);
    this._bindMinimapInput(minimap);
    window.addEventListener('resize', () => this.renderer?.resize());
    window.addEventListener('keydown', (e) => this._handleKeyDown(e));

    this.ui.showTitle();
    this._startRenderLoop();
  }

  startMatch(launchConfig) {
    soundEngine.init();
    this.lastLaunchConfig = launchConfig;

    this.state = createInitialState({
      scenarioId: launchConfig.scenarioId,
      aiDifficulty: launchConfig.difficulty,
      weather: launchConfig.weather,
      playerFaction: launchConfig.playerFaction,
      loadoutAttachments: launchConfig.attachments || {},
      lang: this.ui.lang
    });

    MapEngine.generateMap(this.state);
    UnitManager.spawnScenarioForces(
      this.state,
      launchConfig.customSelection || null,
      {
        commander: launchConfig.commander || null,
        attachments: launchConfig.attachments || {}
      }
    );
    UnitManager.startTeamTurn(this.state, 'player');
    this.renderer?.hidePipCam();

    this.inGame = true;
    this.aiRunning = false;
    this.uiState.hoverPath = null;
    this.uiState.hoverSafety = null;
    this.uiState.priorityTarget = null;
    this.uiState.relationships = null;
    this.uiState.activeIntelContact = null;
    this.ui.hideIntelPopover();

    this.ui.showGameScreen();
    this.renderer.resize();
    this.renderer.zoom = 1.38;
    this.centerOnPlayerArmy(true);
    this._recomputeHighlights();
    this.ui.updateHud(this.state, this.uiState);
    this.ui.announcePhase(this.state);

    if (!this.tutorialShown) {
      this.tutorialShown = true;
      this.ui.showTutorial();
    }
  }

  replayMatch() {
    if (this.lastLaunchConfig) {
      this.startMatch(this.lastLaunchConfig);
    } else {
      this.returnToMenu();
    }
  }

  returnToMenu() {
    this.inGame = false;
    this.aiRunning = false;
    this.state = null;
    this.ui.showTitle();
  }

  toggleLanguage() {
    const idx = SUPPORTED_LANGS.indexOf(this.ui.lang);
    const next = SUPPORTED_LANGS[(idx + 1) % SUPPORTED_LANGS.length];
    this.ui.setLanguage(next);
    if (this.state) {
      this.state.lang = next;
      this._computeGuideStep();
      this.ui.updateHud(this.state, this.uiState);
    }
  }

  toggleGuide() {
    this.uiState.guideEnabled = !this.uiState.guideEnabled;
    this._computeGuideStep();
    if (this.state) this.ui.updateHud(this.state, this.uiState);
  }

  reconIntelContact(contact) {
    const s = this.state;
    if (!s || s.over || s.activeTeam !== 'player' || this.aiRunning || !contact) return;
    const lang = s.lang || 'ru';
    this.uiState.activeIntelContact = null;
    this.ui.hideIntelPopover();

    // Prefer HQ Satellite if online & ready; otherwise dispatch a ready Recon UAV
    if (this._canUseHq('hq_satellite')) {
      const res = CombatSystem.executeHqSupport(s, 'player', 'hq_satellite', contact.x, contact.y);
      if (res?.ok) {
        soundEngine.playRadioClick();
        if (res.events?.length) this.renderer?.spawnCombatEvents(res.events, lang);
        this.renderer?.centerOn(s, contact.x, contact.y, false);
        setActionMode(s, 'normal');
        this._recomputeHighlights();
        this.ui.updateHud(s, this.uiState);
        return;
      }
    }

    const reconUnit = getAliveUnits(s, 'player').find((u) => {
      const d = getUnitType(u.typeId);
      const ab = d?.abilities || [];
      return (
        (ab.includes('recon_drone') || ab.includes('global_recon')) &&
        !u.acted &&
        (u.ap || 0) >= GAME_CONSTANTS.RECON_AP_COST &&
        (u.battery == null || u.battery > 0)
      );
    });
    if (reconUnit) {
      const res = CombatSystem.executeRecon(s, reconUnit, contact.x, contact.y);
      if (res?.ok) {
        const d = getUnitType(reconUnit.typeId);
        soundEngine.playDrone(d?.controlLink === 'fiber_optic');
        if (res.events?.length) this.renderer?.spawnCombatEvents(res.events, lang);
        if (res.jammed) {
          soundEngine.playEwHum();
          this.renderer?.spawnFloatingText(contact.x, contact.y, t(lang, 'hud.jammed'), '#ff6b6b');
        }
        this.renderer?.centerOn(s, contact.x, contact.y, false);
        setActionMode(s, 'normal');
        this._recomputeHighlights();
        this.ui.updateHud(s, this.uiState);
      }
    }
  }

  toggleMute() {
    soundEngine.init();
    const muted = soundEngine.toggleMute();
    this.ui.setMuted(muted);
  }

  toggleOverlay(which) {
    if (which === 'threat') this.uiState.showThreatMap = !this.uiState.showThreatMap;
    if (which === 'supply') this.uiState.showSupplyLines = !this.uiState.showSupplyLines;
    if (which === 'sigint') this.uiState.showEwOverlay = !this.uiState.showEwOverlay;
    if (this.state) this.ui.updateHud(this.state, this.uiState);
  }

  toggleCameraMode() {
    this.uiState.cameraMode = this.uiState.cameraMode === 'flir' ? 'optic' : 'flir';
    soundEngine.playRadioClick();
    if (this.state) this.ui.updateHud(this.state, this.uiState);
  }

  togglePip() {
    this.uiState.pipEnabled = !this.uiState.pipEnabled;
    if (!this.uiState.pipEnabled) {
      this.renderer?.hidePipCam();
    }
    soundEngine.playUiClick();
    if (this.state) this.ui.updateHud(this.state, this.uiState);
  }

  _maybeTriggerPipCam(attacker, targetTypeId, tx, ty, res) {
    if (!this.uiState.pipEnabled || !this.renderer || !attacker || !this.state) return;
    const aDef = getUnitType(attacker.typeId);
    if (!aDef) return;
    const dist = Math.abs(attacker.x - tx) + Math.abs(attacker.y - ty);

    let mode = null;
    if (aDef.id === 'fpv_fiber') {
      mode = 'fpv_fiber';
    } else if (aDef.id === 'bmb') {
      mode = 'bomber_flir';
    } else if (aDef.id === 'fpv' || aDef.id === 'aid' || aDef.id === 'usv') {
      mode = 'fpv_radio';
    } else if (aDef.category === 'infantry' && dist <= 3 && aDef.warhead === 'small_arms') {
      mode = 'assault';
    }

    if (!mode) return;

    const ewCheck = CombatSystem.isTargetJammedByEw(this.state, attacker, tx, ty);
    this.renderer.triggerPipCam({
      mode,
      attackerType: aDef.id,
      targetType: targetTypeId || 'inf',
      jammed: Boolean(res?.jammed),
      inEwZone: Boolean(res?.jammed || ewCheck?.jammed),
      lang: this.state.lang || 'ru',
      durationMs: mode === 'assault' ? 2100 : 2300
    });
  }

  centerOnPlayerArmy(immediate = false) {
    if (!this.state || !this.renderer) return;
    const alive = getAliveUnits(this.state, 'player').filter(
      (u) => u.embarkedInId == null && u.x >= 0 && u.y >= 0
    );
    if (!alive.length) {
      this.renderer.centerOn(
        this.state,
        Math.floor(this.state.width / 2),
        Math.floor(this.state.height / 2),
        immediate
      );
      return;
    }
    const hq = alive.find((u) => u.typeId === 'hq_bunker');
    const mobile = alive.filter((u) => u.typeId !== 'hq_bunker');
    if (hq && mobile.length) {
      // Focus on the frontline (ЛБС) + player HQ balance point
      const mx = mobile.reduce((sum, u) => sum + u.x, 0) / mobile.length;
      const my = mobile.reduce((sum, u) => sum + u.y, 0) / mobile.length;
      const fx = hq.x * 0.35 + mx * 0.65;
      const fy = hq.y * 0.35 + my * 0.65;
      this.renderer.centerOn(this.state, fx, fy, immediate);
      return;
    }
    const ax = alive.reduce((sum, u) => sum + u.x, 0) / alive.length;
    const ay = alive.reduce((sum, u) => sum + u.y, 0) / alive.length;
    this.renderer.centerOn(this.state, ax, ay, immediate);
  }

  selectUnitById(uid) {
    if (!this.state || this.state.activeTeam !== 'player' || this.aiRunning) return;
    const u = setSelectedUnit(this.state, uid);
    setActionMode(this.state, 'normal');
    if (u) {
      this.renderer?.centerOn(this.state, u.x, u.y, false);
    }
    this._recomputeHighlights();
    this._updateHoverContext();
    this.ui.updateHud(this.state, this.uiState);
  }

  cycleActiveUnit() {
    if (!this.state || this.state.activeTeam !== 'player' || this.aiRunning || this.state.over) return;
    const ready = getAliveUnits(this.state, 'player').filter((u) => {
      const def = getUnitType(u.typeId);
      return def && !def.staticObj && u.embarkedInId == null && (u.ap || 0) >= 1;
    });
    if (!ready.length) return;
    const curIdx = ready.findIndex((u) => u.uid === this.state.selectedUnitId);
    const next = ready[(curIdx + 1) % ready.length];
    this.selectUnitById(next.uid);
  }

  cancelActionMode() {
    if (!this.state) return;
    setActionMode(this.state, 'normal');
    this._recomputeHighlights();
    this._updateHoverContext();
    this.ui.updateHud(this.state, this.uiState);
  }

  _canUseHq(supportId) {
    if (!this.state || this.state.activeTeam !== 'player' || this.state.over) return false;
    return CombatSystem.canUseHqSupport(this.state, 'player', supportId);
  }

  toggleHqMode(supportId) {
    if (!this.state || this.aiRunning || this.state.activeTeam !== 'player') return;
    const def = HQ_SUPPORT[supportId];
    if (!def) return;
    if (this.state.activeActionMode === def.actionMode) {
      this.cancelActionMode();
      return;
    }
    if (!this._canUseHq(supportId)) return;
    setActionMode(this.state, def.actionMode);
    soundEngine.playRadioClick();
    this._recomputeHighlights();
    this.ui.updateHud(this.state, this.uiState);
  }

  handleUnitActionButton(actionId) {
    if (!this.state || this.aiRunning || this.state.activeTeam !== 'player') return;
    const su = getSelectedUnit(this.state);
    if (!su || !su.alive) return;

    if (actionId === 'activate_ew') {
      const res = CombatSystem.activateEw(this.state, su);
      if (res?.ok) {
        soundEngine.playEwHum();
        this.renderer?.spawnFloatingText(su.x, su.y, t(this.state.lang, 'hud.ew_active'), '#48b0d1');
      }
      this._recomputeHighlights();
      this.ui.updateHud(this.state, this.uiState);
      return;
    }

    if (actionId === 'sigint_scan') {
      const res = CombatSystem.executeRecon(this.state, su, su.x, su.y);
      if (res?.ok) {
        soundEngine.playRadioClick();
        if (res.events?.length) this.renderer?.spawnCombatEvents(res.events, this.state.lang);
      }
      this._recomputeHighlights();
      this.ui.updateHud(this.state, this.uiState);
      return;
    }

    if (actionId === 'engineer_trench' || actionId === 'engineer_bunker' || actionId === 'engineer_fort') {
      const res = UnitManager.executeEngineerAction(this.state, su, su.x, su.y, actionId);
      if (res?.ok) {
        soundEngine.playSupply();
      }
      setActionMode(this.state, 'normal');
      this._recomputeHighlights();
      this.ui.updateHud(this.state, this.uiState);
      return;
    }

    if (actionId === 'disembark') {
      const pUid = su.cargoIds?.[su.cargoIds.length - 1];
      const passenger = pUid != null ? getUnitById(this.state, pUid) : null;
      const adj = this._findAdjacentEmptyTile(su.x, su.y, passenger);
      if (adj) {
        UnitManager.disembarkUnit(this.state, su, adj.x, adj.y);
        soundEngine.playUiClick();
      }
      this._recomputeHighlights();
      this.ui.updateHud(this.state, this.uiState);
      return;
    }

    // Target-click modes: paradrop, resupply, engineer_mine, engineer_disarm, repair
    if (this.state.activeActionMode === actionId) {
      this.cancelActionMode();
    } else {
      setActionMode(this.state, actionId);
      this._recomputeHighlights();
      this.ui.updateHud(this.state, this.uiState);
    }
  }

  _findAdjacentEmptyTile(cx, cy, unitForCost = null) {
    for (const [dx, dy] of [[0, 1], [1, 0], [-1, 0], [0, -1]]) {
      const nx = cx + dx;
      const ny = cy + dy;
      const tile = getTile(this.state, nx, ny);
      if (!tile || getUnitAt(this.state, nx, ny)) continue;
      if (unitForCost) {
        if (!Number.isFinite(MapEngine.getMoveCost(this.state, unitForCost, nx, ny))) continue;
      } else if (tile.type === 'water') {
        continue;
      }
      return { x: nx, y: ny };
    }
    return null;
  }

  skipPhase() {
    if (!this.state || this.state.activeTeam !== 'player' || this.aiRunning || this.state.over) return;
    setActionMode(this.state, 'normal');
    if (this.state.phase < PHASES.length - 1) {
      setPhase(this.state, this.state.phase + 1);
      this._recomputeHighlights();
      this._updateHoverContext();
      this.ui.updateHud(this.state, this.uiState);
      this.ui.announcePhase(this.state);
    } else {
      this.endPlayerTurn();
    }
  }

  async endPlayerTurn() {
    if (!this.state || this.state.activeTeam !== 'player' || this.aiRunning || this.state.over) return;
    this.aiRunning = true;
    this.state.activeTeam = 'enemy';
    setSelectedUnit(this.state, null);
    setActionMode(this.state, 'normal');
    clearHighlights(this.state);
    clearTurnSummary(this.state);
    this.uiState.hoverPath = null;
    this.uiState.hoverSafety = null;
    this.uiState.priorityTarget = null;
    this.uiState.relationships = null;
    this.uiState.activeIntelContact = null;
    this.uiState.guideStep = null;
    this.ui.hideIntelPopover();
    this.ui.updateHud(this.state, this.uiState);

    UnitManager.startTeamTurn(this.state, 'enemy');
    AIController.resetAiQueue(this.state);

    let safetyCounter = 0;
    while (safetyCounter++ < 120 && !this.state.over && this.inGame) {
      const step = AIController.executeNextAiAction(this.state);
      if (!step || step.done) break;
      const act = step.action;
      if (act) {
        const fx = act.toX ?? act.fromX;
        const fy = act.toY ?? act.fromY;
        if (fx !== undefined && fy !== undefined) {
          this.renderer?.centerOn(this.state, fx, fy, false);
        }
        this._playStepEffects(act);
        this.ui.updateHud(this.state, this.uiState);
        await sleep(act.type === 'fire' || act.type === 'hq' ? 520 : 240);
      }
    }

    if (!this.inGame) return;

    const vic = CombatSystem.checkVictory(this.state);
    if (vic?.over || this.state.over) {
      this.aiRunning = false;
      this.ui.updateHud(this.state, this.uiState);
      this._finishMatch();
      return;
    }

    // Begin next player turn
    this.state.turn += 1;
    this.state.activeTeam = 'player';
    setPhase(this.state, 0);
    UnitManager.startTeamTurn(this.state, 'player');
    this.aiRunning = false;

    this.ui.showTurnSummary(this.state);
    this.centerOnPlayerArmy(false);
    this._recomputeHighlights();
    this.ui.updateHud(this.state, this.uiState);
    this.ui.announcePhase(this.state);
  }

  _playStepEffects(act) {
    if (!act) return;
    const events = act.events || [];
    if (events.length) {
      this.renderer?.spawnCombatEvents(events, this.state.lang);
      for (const ev of events) {
        if (ev.type === 'projectile') soundEngine.playShot(ev.warhead, ev.spriteType);
        else if (ev.type === 'explosion') soundEngine.playExplosion(ev.scale || 1);
        else if (ev.type === 'jam') soundEngine.playEwHum();
      }
    }
    if (act.type === 'fire' && act.unitId != null) {
      const att = getUnitById(this.state, act.unitId);
      const tgt = getUnitAt(this.state, act.toX, act.toY);
      const jammed = events.some((e) => e.type === 'jam');
      if (att) {
        this._maybeTriggerPipCam(att, tgt?.typeId || 'inf', act.toX, act.toY, { jammed });
      }
    }
    if (act.type === 'ew') soundEngine.playEwHum();
    else if (act.type === 'recon') soundEngine.playDrone(false);
    else if (act.type === 'resupply') soundEngine.playSupply();
  }

  confirmCombat() {
    if (!this.state || !this.state.pendingCombat) return;
    const pending = this.state.pendingCombat;
    this.state.pendingCombat = null;
    this.ui.hideCombatPreview();

    const attacker = getUnitById(this.state, pending.attackerId);
    if (!attacker || !attacker.alive) return;
    const def = getUnitType(attacker.typeId);
    const defenderBefore = pending.defenderId ? getUnitById(this.state, pending.defenderId) : getUnitAt(this.state, pending.tx, pending.ty);
    const targetTypeId = defenderBefore?.typeId || 'inf';

    const res = CombatSystem.resolveAttack(this.state, attacker, pending.tx, pending.ty);
    if (def?.category === 'drone') {
      soundEngine.playDrone(def.controlLink === 'fiber_optic');
    }
    soundEngine.playShot(def?.warhead || 'small_arms', def?.spriteType || attacker.typeId);
    this._maybeTriggerPipCam(attacker, targetTypeId, pending.tx, pending.ty, res);

    if (res?.events?.length) {
      this.renderer?.spawnCombatEvents(res.events, this.state.lang);
      if (res.events.some((ev) => ev.type === 'explosion')) {
        soundEngine.playExplosion(def?.aoe > 0 ? 1.4 : 1);
      }
      if (res.jammed) {
        soundEngine.playEwHum();
      }
    }

    this._recomputeHighlights();
    this._updateHoverContext();
    this.ui.updateHud(this.state, this.uiState);

    const vic = CombatSystem.checkVictory(this.state);
    if (vic?.over || this.state.over) {
      this._finishMatch();
    }
  }

  cancelCombat() {
    if (this.state) this.state.pendingCombat = null;
    this.ui.hideCombatPreview();
  }

  _finishMatch() {
    if (!this.state) return;
    if (this.state.winner === 'player') {
      soundEngine.playVictory();
    } else {
      soundEngine.playDefeat();
    }
    this.ui.showGameOver(this.state);
  }

  // ── Map Interaction ──

  _findIntelContactAt(x, y) {
    const contacts = this.state?.intelContacts || [];
    const exact = contacts.find((c) => c && c.team === 'player' && c.x === x && c.y === y);
    if (exact) return exact;
    return (
      contacts.find(
        (c) => c && c.team === 'player' && Math.abs(c.x - x) <= 1 && Math.abs(c.y - y) <= 1
      ) || null
    );
  }

  _handleMapClick(x, y, screenX = null, screenY = null) {
    const s = this.state;
    if (!s || s.over || s.activeTeam !== 'player' || this.aiRunning || s.pendingCombat) return;
    if (this.renderer?.hasActiveAnimations()) return;

    const lang = s.lang;
    const mode = s.activeActionMode || 'normal';
    const su = getSelectedUnit(s);
    const clickedUnit = getUnitAt(s, x, y);

    // 1. HQ Off-Map Support Modes
    if (mode === 'hq_satellite' || mode === 'hq_artillery' || mode === 'hq_missile') {
      const res = CombatSystem.executeHqSupport(s, 'player', mode, x, y);
      if (res?.ok) {
        if (mode === 'hq_satellite') soundEngine.playRadioClick();
        else {
          soundEngine.playShot('he_area', 'crm');
          soundEngine.playExplosion(mode === 'hq_artillery' ? 1.5 : 1.2);
        }
        if (res.events?.length) this.renderer?.spawnCombatEvents(res.events, lang);
        this.uiState.activeIntelContact = null;
        this.ui.hideIntelPopover();
        setActionMode(s, 'normal');
        this._recomputeHighlights();
        this.ui.updateHud(s, this.uiState);
        const vic = CombatSystem.checkVictory(s);
        if (vic?.over || s.over) this._finishMatch();
      }
      return;
    }

    // 2. Unit Special Target Modes
    if (su && su.alive && mode !== 'normal') {
      if (mode === 'recon_scan') {
        const res = CombatSystem.executeRecon(s, su, x, y);
        if (res?.ok) {
          const suDef = getUnitType(su.typeId);
          soundEngine.playDrone(suDef?.controlLink === 'fiber_optic');
          if (res.events?.length) this.renderer?.spawnCombatEvents(res.events, lang);
          if (res.jammed) {
            soundEngine.playEwHum();
            this.renderer?.spawnFloatingText(x, y, t(lang, 'hud.jammed'), '#ff6b6b');
          }
          setActionMode(s, 'normal');
          this._recomputeHighlights();
          this.ui.updateHud(s, this.uiState);
        }
        return;
      }
      if (mode === 'paratroop') {
        const res = UnitManager.deployParatrooper(s, su, x, y);
        if (res?.ok) {
          soundEngine.playDrone(false);
          setActionMode(s, 'normal');
          this._recomputeHighlights();
          this.ui.updateHud(s, this.uiState);
        }
        return;
      }
      if (mode === 'embark') {
        if (clickedUnit && clickedUnit.team === 'player') {
          const res = UnitManager.embarkUnit(s, su, clickedUnit);
          if (res?.ok) {
            soundEngine.playUiClick();
            setSelectedUnit(s, clickedUnit.uid);
            setActionMode(s, 'normal');
            this._recomputeHighlights();
            this.ui.updateHud(s, this.uiState);
          }
        }
        return;
      }
      if (mode === 'resupply') {
        if (clickedUnit && clickedUnit.team === 'player') {
          const res = UnitManager.resupplyUnit(s, su, clickedUnit);
          if (res?.ok) {
            soundEngine.playSupply();
            this.renderer?.spawnCombatEvents([{ type: 'supply', x: clickedUnit.x, y: clickedUnit.y }], lang);
            if (res.woundedEvacuated) {
              this.renderer?.spawnFloatingText(clickedUnit.x, clickedUnit.y, t(lang, 'hud.evac_float'), '#4ade80', 120);
            }
            setActionMode(s, 'normal');
            this._recomputeHighlights();
            this.ui.updateHud(s, this.uiState);
          }
        }
        return;
      }
      if (mode.startsWith('engineer_') || mode === 'repair') {
        const res = UnitManager.executeEngineerAction(s, su, x, y, mode);
        if (res?.ok) {
          soundEngine.playSupply();
          setActionMode(s, 'normal');
          this._recomputeHighlights();
          this.ui.updateHud(s, this.uiState);
        }
        return;
      }
    }

    // 3. Selecting a Friendly Unit
    if (clickedUnit && clickedUnit.team === 'player' && clickedUnit.alive) {
      this.uiState.activeIntelContact = null;
      this.ui.hideIntelPopover();
      setSelectedUnit(s, clickedUnit.uid);
      soundEngine.playUiClick();
      this._recomputeHighlights();
      this._updateHoverContext();
      this.ui.updateHud(s, this.uiState);
      return;
    }

    // 3.5. Clicking a Fog-of-War Intel Contact ('? КП', '? РАЦИЯ', '? БРОНЯ')
    const foggedTile = s.fog?.player?.[y]?.[x] === 1;
    const isMoveOrAttackTile =
      (s.highlights?.move || []).some((m) => m.x === x && m.y === y) ||
      (s.highlights?.attack || []).some((a) => a.x === x && a.y === y);
    if (mode === 'normal' && foggedTile && !isMoveOrAttackTile) {
      const contact = this._findIntelContactAt(x, y);
      if (contact) {
        this.uiState.activeIntelContact = contact;
        soundEngine.playRadioClick();
        this.ui.showIntelPopover(s, contact, screenX, screenY, this.uiState);
        return;
      }
    }
    this.uiState.activeIntelContact = null;
    this.ui.hideIntelPopover();

    if (!su || !su.alive || su.team !== 'player') return;
    const suDef = getUnitType(su.typeId);
    const fogged = s.fog?.player?.[y]?.[x] === 1;
    const targetEnemy =
      clickedUnit && clickedUnit.team === 'enemy' && clickedUnit.alive ? clickedUnit : null;
    const targetVisible = Boolean(
      targetEnemy && (targetEnemy.spotted || (!fogged && targetEnemy.concealedFor?.player !== true))
    );

    // 4. FREE TURN — Direct Attack on Enemy (or explicit floating refusal feedback!)
    const validHit = (s.highlights?.attack || []).find((tg) => tg.x === x && tg.y === y);
    if (validHit || targetVisible) {
      const preview = CombatSystem.previewAttack(s, su, x, y);
      if (preview && preview.valid) {
        if (targetEnemy && targetVisible && validHit) {
          s.pendingCombat = {
            attackerId: su.uid,
            defenderId: targetEnemy.uid,
            tx: x,
            ty: y,
            preview
          };
          soundEngine.playUiClick();
          this.ui.showCombatPreview(s, su, targetEnemy, preview);
          return;
        }
        if (validHit && (preview.destroysCover || suDef?.abilities?.includes('destroy_bridge') || validHit.targetId != null)) {
          const targetTypeId = targetEnemy?.typeId || 'for';
          const res = CombatSystem.resolveAttack(s, su, x, y);
          if (suDef?.category === 'drone') {
            soundEngine.playDrone(suDef.controlLink === 'fiber_optic');
          }
          soundEngine.playShot(suDef.warhead, suDef.spriteType);
          this._maybeTriggerPipCam(su, targetTypeId, x, y, res);
          if (res?.jammed) soundEngine.playEwHum();
          else soundEngine.playExplosion((suDef?.aoe || 0) > 0 ? 1.3 : 1.1);
          if (res?.events?.length) this.renderer?.spawnCombatEvents(res.events, lang);
          this._recomputeHighlights();
          this._updateHoverContext();
          this.ui.updateHud(s, this.uiState);
          const vic = CombatSystem.checkVictory(s);
          if (vic?.over || s.over) this._finishMatch();
          return;
        }
      } else if (targetEnemy && targetVisible && preview?.reasonKey) {
        // Show clear floating refusal reason directly above clicked enemy tile!
        soundEngine.playAlert('warn');
        const reasonText = t(lang, preview.reasonKey, preview.reasonParams || {});
        this.renderer?.spawnFloatingText(x, y, reasonText, '#ff6b6b', 0);
        return;
      }
    }

    // 5. FREE TURN — Movement on any reachable tile
    const reachable = (s.highlights?.move || []).find((m) => m.x === x && m.y === y);
    if (reachable) {
      const moveRes = UnitManager.moveUnit(s, su, x, y, reachable.path || null);
      if (moveRes?.ok) {
        soundEngine.playUiClick();
        if (moveRes.bogged) {
          soundEngine.playAlert('warn');
          this.renderer?.spawnCombatEvents([{ type: 'bog', x: su.x, y: su.y }], lang);
        }
        if (moveRes.mineTriggered) {
          soundEngine.playExplosion(1);
          this.renderer?.spawnCombatEvents([{ type: 'mine', x: su.x, y: su.y, damage: moveRes.mineDamage }], lang);
        }
        if (moveRes.evacuated) {
          soundEngine.playSupply();
          this.renderer?.spawnFloatingText(su.x, su.y, t(lang, 'hud.evac_float'), '#4ade80', 0);
        }
        this._recomputeHighlights();
        this._updateHoverContext();
        this.ui.updateHud(s, this.uiState);
        const vic = CombatSystem.checkVictory(s);
        if (vic?.over || s.over) this._finishMatch();
        return;
      }
    }

    // 6. FREE TURN — Recon UAV clicking fogged/distant sector launches recon pass directly
    const ab = suDef?.abilities || [];
    if ((ab.includes('recon_drone') || ab.includes('global_recon')) && !su.acted && su.ap >= GAME_CONSTANTS.RECON_AP_COST) {
      const res = CombatSystem.executeRecon(s, su, x, y);
      if (res?.ok) {
        soundEngine.playDrone(suDef?.controlLink === 'fiber_optic');
        if (res.events?.length) this.renderer?.spawnCombatEvents(res.events, lang);
        if (res.jammed) {
          soundEngine.playEwHum();
          this.renderer?.spawnFloatingText(x, y, t(lang, 'hud.jammed'), '#ff6b6b');
        }
        this._recomputeHighlights();
        this.ui.updateHud(s, this.uiState);
        return;
      }
    }

    // 7. FREE TURN — Indirect AOE ground fire on spotted/RER/destructible tile
    if ((suDef?.aoe || 0) > 0) {
      const preview = CombatSystem.previewAttack(s, su, x, y);
      if (preview && preview.valid) {
        const res = CombatSystem.resolveAttack(s, su, x, y);
        soundEngine.playShot(suDef.warhead, suDef.spriteType);
        soundEngine.playExplosion(1.3);
        if (res?.events?.length) this.renderer?.spawnCombatEvents(res.events, lang);
        this._recomputeHighlights();
        this._updateHoverContext();
        this.ui.updateHud(s, this.uiState);
        const vic = CombatSystem.checkVictory(s);
        if (vic?.over || s.over) this._finishMatch();
      }
    }
  }

  _recomputeHighlights() {
    const s = this.state;
    if (!s) return;
    clearHighlights(s);
    this.uiState.priorityTarget = null;
    this.uiState.moveCostMap = null;
    this.uiState.threatMap = MapEngine.computeThreatMap(s, 'player');

    if (s.activeTeam !== 'player' || s.over) {
      this.uiState.guideStep = null;
      return;
    }
    const su = getSelectedUnit(s);
    if (!su || !su.alive || su.team !== 'player') {
      this._computeGuideStep();
      return;
    }
    const def = getUnitType(su.typeId);
    const mode = s.activeActionMode || 'normal';

    if (mode === 'recon_scan') {
      for (let y = 0; y < s.height; y++) {
        for (let x = 0; x < s.width; x++) {
          s.highlights.recon.push({ x, y });
        }
      }
      this._computeGuideStep();
      return;
    }

    if (mode === 'paratroop') {
      for (let y = 0; y < s.height; y++) {
        for (let x = 0; x < s.width; x++) {
          const tile = getTile(s, x, y);
          if (tile && tile.type !== 'water' && tile.type !== 'urban_block' && !getUnitAt(s, x, y)) {
            s.highlights.move.push({ x, y });
          }
        }
      }
      return;
    }

    if (mode === 'embark') {
      for (const ally of getAliveUnits(s, 'player')) {
        if (
          (ally.typeId === 'apc' || ally.typeId === 'hel') &&
          (ally.cargoIds?.length || 0) < 2 &&
          Math.abs(ally.x - su.x) + Math.abs(ally.y - su.y) <= 1
        ) {
          s.highlights.resupply.push({ x: ally.x, y: ally.y });
        }
      }
      return;
    }

    if (mode === 'resupply') {
      const r = def?.supplyRadius || 2;
      for (const ally of getAliveUnits(s, 'player')) {
        if (ally.uid !== su.uid && Math.abs(ally.x - su.x) + Math.abs(ally.y - su.y) <= r) {
          s.highlights.resupply.push({ x: ally.x, y: ally.y });
        }
      }
      return;
    }

    if (mode === 'engineer_mine' || mode === 'engineer_disarm' || mode === 'repair' || mode === 'engineer_repair') {
      for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0], [0, 0]]) {
        const nx = su.x + dx;
        const ny = su.y + dy;
        const tile = getTile(s, nx, ny);
        if (!tile) continue;
        if (mode === 'engineer_mine' && (tile.type === 'grass' || tile.type === 'crater' || tile.type === 'road') && !getUnitAt(s, nx, ny) && (dx || dy)) {
          s.highlights.engineer.push({ x: nx, y: ny });
        } else if (mode === 'engineer_disarm' && tile.type === 'minefield') {
          s.highlights.engineer.push({ x: nx, y: ny });
        } else if (mode === 'repair' || mode === 'engineer_repair') {
          const ally = getUnitAt(s, nx, ny);
          if (ally && ally.team === 'player' && ally.status === 'immobilized') {
            s.highlights.engineer.push({ x: nx, y: ny });
          }
        }
      }
      return;
    }

    // FREE TURN: simultaneously highlight reachable move tiles AND valid attack targets!
    const reachable = MapEngine.getReachableTiles(s, su) || [];
    s.highlights.move = reachable;
    const costMap = {};
    for (const item of reachable) {
      costMap[`${item.x},${item.y}`] = item.cost;
    }
    this.uiState.moveCostMap = costMap;

    const targets = CombatSystem.getValidAttackTargets(s, su) || [];
    s.highlights.attack = targets.map((tg) => ({ x: tg.x, y: tg.y, targetId: tg.targetId }));
    const pri = CombatSystem.getPriorityTarget(s, su);
    if (pri) {
      const pv = CombatSystem.previewAttack(s, su, pri.x, pri.y);
      this.uiState.priorityTarget = {
        ...pri,
        expectedDamage: pv?.expectedDamage,
        isLethal: pv?.isLethal
      };
    }

    this._computeGuideStep();
  }

  _isTileExposedToEnemies(s, x, y, threatMap) {
    if (threatMap?.[y]?.[x] > 0) return true;
    const enemies = getAliveUnits(s, 'enemy').filter((e) => e.embarkedInId == null);
    for (const e of enemies) {
      const visible = e.spotted || s.fog?.player?.[e.y]?.[e.x] === 0;
      if (!visible) continue;
      const eDef = getUnitType(e.typeId);
      if (!eDef || eDef.damage <= 0) continue;
      const dist = Math.abs(e.x - x) + Math.abs(e.y - y);
      const dangerRange = Math.max(4, (eDef.range || 3) + 2);
      if (dist <= dangerRange) {
        // Direct fire / armor / infantry LoS check: strictly forbid rear support from stepping into enemy sightline!
        if (MapEngine.hasLos(s, e.x, e.y, x, y)) return true;
      }
    }
    return false;
  }

  _hasCoverShieldTowardEnemy(s, x, y, enemyRefY = 2) {
    const stepY = enemyRefY <= y ? -1 : 1;
    for (const [dx, dy] of [[0, stepY], [-1, stepY], [1, stepY], [-1, 0], [1, 0]]) {
      const nb = getTile(s, x + dx, y + dy);
      if (nb && (nb.type === 'urban_block' || nb.type === 'building' || nb.type === 'forest')) {
        return true;
      }
    }
    return false;
  }

  _findSafeTruckSupportSpot(s, truck, playerUnits, threatMap) {
    const reachable = MapEngine.getReachableTiles(s, truck) || [];
    if (!reachable.length) return null;

    const combatAllies = playerUnits.filter(
      (u) => u.uid !== truck.uid && u.typeId !== 'hq_bunker' && u.typeId !== 'supply_truck'
    );
    if (!combatAllies.length) return null;

    const needyAllies = combatAllies.filter(
      (u) =>
        !u.inSupply ||
        u.hasWounded ||
        (u.maxAmmo !== null && u.ammo < u.maxAmmo) ||
        (u.maxBattery !== null && u.battery < u.maxBattery)
    );

    const frontY = Math.min(...combatAllies.map((u) => u.y));
    const frontX = Math.round(combatAllies.reduce((sum, u) => sum + u.x, 0) / combatAllies.length);
    const { truckRadius } = MapEngine.getSupplyParams(s, 'player');

    const scoreSpot = (x, y) => {
      // STRICT ANTI-SUICIDE: never put Supply Truck inside enemy threat OR direct LoS!
      if (this._isTileExposedToEnemies(s, x, y, threatMap)) return -1e9;
      const leash = MapEngine.getTruckHqDistance(s, 'player', x, y);
      if (!leash.connected) return -1e9;

      let sc = 0;
      // Strongly prefer sitting behind a building / warehouse / forest screen
      if (this._hasCoverShieldTowardEnemy(s, x, y, 2)) sc += 45;
      // Prefer staying 2-3 tiles BEHIND our frontline units (higher y is south/rear)
      const behindDelta = y - frontY;
      if (behindDelta >= 2 && behindDelta <= 3) sc += 32;
      else if (behindDelta === 1 || behindDelta === 4) sc += 14;
      else if (behindDelta <= 0) sc -= 80; // Never push ahead of the frontline!

      // Prefer covering needy/forward squads within truck aura (4t) & resupply range (2t)
      for (const a of needyAllies) {
        const d = Math.abs(a.x - x) + Math.abs(a.y - y);
        if (d <= 2) sc += 35;
        else if (d <= truckRadius) sc += 20;
      }
      for (const a of combatAllies) {
        const d = Math.abs(a.x - x) + Math.abs(a.y - y);
        if (d <= truckRadius) sc += 6;
      }
      sc -= Math.abs(x - frontX) * 2.5;
      return sc;
    };

    const currentScore = scoreSpot(truck.x, truck.y);
    let best = null;
    let bestScore = currentScore;

    for (const m of reachable) {
      const sc = scoreSpot(m.x, m.y);
      if (sc > bestScore) {
        bestScore = sc;
        best = m;
      }
    }

    // Only recommend moving the truck if it is exposed OR meaningfully improves support for needy squads
    const truckExposed = this._isTileExposedToEnemies(s, truck.x, truck.y, threatMap);
    if (!best) return null;
    if (!truckExposed && needyAllies.length === 0) return null;
    if (!truckExposed && bestScore < currentScore + 18) return null;
    return best;
  }

  _computeGuideStep() {
    const s = this.state;
    if (!this.uiState.guideEnabled || !s || s.over || s.activeTeam !== 'player') {
      this.uiState.guideStep = null;
      return;
    }
    const lang = s.lang || 'ru';
    const sel = getSelectedUnit(s);
    const mode = s.activeActionMode || 'normal';
    const threatMap = this.uiState.threatMap || MapEngine.computeThreatMap(s, 'player');

    const REAR_SUPPORT_TYPES = new Set([
      'supply_truck',
      'mor',
      'fpv',
      'fpv_fiber',
      'ew',
      'rer_station',
      'mrl',
      'bmb',
      'rec'
    ]);
    const FRONTLINE_TYPES = new Set(['ass', 'inf', 'apc', 'tnk', 'tec', 'atg', 'eng', 'hel', 'par']);

    // Step 1: Honest Fog of War — highlight Satellite button WITHOUT spoiling enemy coordinates on Turn 1
    const enemyHq = (s.units || []).find((u) => u.team === 'enemy' && u.typeId === 'hq_bunker' && u.alive);
    const enemyHqVisible = Boolean(
      enemyHq && (enemyHq.spotted || s.fog?.player?.[enemyHq.y]?.[enemyHq.x] === 0)
    );
    const dynContact = (s.intelContacts || []).find((c) => c && c.team === 'player');
    if (!enemyHqVisible && this._canUseHq('hq_satellite')) {
      const targetTile = dynContact
        ? { x: dynContact.x, y: dynContact.y }
        : { x: Math.floor(s.width * 0.5), y: 2 };
      if (mode === 'hq_satellite') {
        this.uiState.guideStep = {
          text: t(lang, 'guide.step_sat_target'),
          tile: targetTile,
          accent: '#38bdf8',
          highlightBtnId: null
        };
      } else {
        this.uiState.guideStep = {
          text: t(lang, 'guide.step_sat'),
          tile: dynContact ? targetTile : null,
          accent: '#fbbf24',
          highlightBtnId: 'hq-btn-hq_satellite'
        };
      }
      return;
    }

    const playerUnits = getAliveUnits(s, 'player').filter((u) => {
      const d = getUnitType(u.typeId);
      return d && !d.staticObj && u.embarkedInId == null;
    });

    // Step 2: Best available strike against a visible enemy
    let bestStrike = null;
    for (const u of playerUnits) {
      if (u.acted || (u.ap || 0) < GAME_CONSTANTS.ATTACK_AP_COST) continue;
      const targets = CombatSystem.getValidAttackTargets(s, u) || [];
      for (const tg of targets) {
        const enemy = getUnitAt(s, tg.x, tg.y);
        if (!enemy || !enemy.alive || enemy.team !== 'enemy') continue;
        const visible = enemy.spotted || s.fog?.player?.[enemy.y]?.[enemy.x] === 0;
        if (!visible) continue;
        const eDef = getUnitType(enemy.typeId);
        const uDef = getUnitType(u.typeId);
        let score = (eDef?.cost || 2) * 10;
        if (enemy.typeId === 'hq_bunker') score += 200;
        if (enemy.typeId === 'tnk' || enemy.typeId === 'ew' || enemy.typeId === 'mrl') score += 45;
        if (u.typeId === 'fpv' || u.typeId === 'fpv_fiber' || u.typeId === 'atg') score += 25;
        if (sel && sel.uid === u.uid) score += 15;
        if (!bestStrike || score > bestStrike.score) {
          bestStrike = { unit: u, enemy, uDef, eDef, score };
        }
      }
    }

    if (bestStrike) {
      if (sel && sel.uid === bestStrike.unit.uid) {
        this.uiState.guideStep = {
          text: t(lang, 'guide.step_fire_target', {
            target: t(lang, bestStrike.eDef?.nameKey || 'unit.inf.name')
          }),
          tile: { x: bestStrike.enemy.x, y: bestStrike.enemy.y },
          accent: '#ef4444',
          highlightBtnId: null
        };
      } else {
        this.uiState.guideStep = {
          text: t(lang, 'guide.step_select_strike', {
            unit: t(lang, bestStrike.uDef?.nameKey || 'unit.inf.name')
          }),
          tile: { x: bestStrike.unit.x, y: bestStrike.unit.y },
          accent: '#fbbf24',
          highlightBtnId: null
        };
      }
      return;
    }

    // Step 2.4: Pull exposed rear/unarmored support unit OUT of enemy fire / LoS!
    const exposedRear = playerUnits.find(
      (u) => REAR_SUPPORT_TYPES.has(u.typeId) && (u.ap || 0) >= 1 && this._isTileExposedToEnemies(s, u.x, u.y, threatMap)
    );
    if (exposedRear) {
      const reach = MapEngine.getReachableTiles(s, exposedRear) || [];
      const safeRetreats = reach.filter((m) => !this._isTileExposedToEnemies(s, m.x, m.y, threatMap));
      if (safeRetreats.length > 0) {
        safeRetreats.sort((a, b) => {
          const sa = (this._hasCoverShieldTowardEnemy(s, a.x, a.y) ? 20 : 0) + a.y * 3;
          const sb = (this._hasCoverShieldTowardEnemy(s, b.x, b.y) ? 20 : 0) + b.y * 3;
          return sb - sa;
        });
        const rDef = getUnitType(exposedRear.typeId);
        this.uiState.guideStep = {
          text: t(lang, 'guide.step_retreat_support', { unit: t(lang, rDef?.nameKey || 'unit.inf.name') }),
          tile:
            sel && sel.uid === exposedRear.uid
              ? { x: safeRetreats[0].x, y: safeRetreats[0].y }
              : { x: exposedRear.x, y: exposedRear.y },
          accent: '#f59e0b',
          highlightBtnId: null
        };
        return;
      }
    }

    // Step 2.5: Evacuate wounded squad ("300-e") if possible
    const wounded = playerUnits.find((u) => u.hasWounded && (u.ap || 0) >= 1);
    if (wounded) {
      const evacPoint = getAliveUnits(s, 'player').find(
        (a) => a.uid !== wounded.uid && ['supply_truck', 'apc', 'hel', 'hq_bunker'].includes(a.typeId)
      );
      this.uiState.guideStep = {
        text: t(lang, 'guide.step_evac'),
        tile:
          sel && sel.uid === wounded.uid && evacPoint
            ? { x: evacPoint.x, y: evacPoint.y }
            : { x: wounded.x, y: wounded.y },
        accent: '#f59e0b',
        highlightBtnId: null
      };
      return;
    }

    // Step 2.8: If player specifically selected a Supply Truck, give safe cover/resupply guidance (NEVER suicide!)
    if (sel && sel.alive && sel.typeId === 'supply_truck' && (sel.ap || 0) >= 1) {
      const nearNeedy = playerUnits.find(
        (a) =>
          a.uid !== sel.uid &&
          Math.abs(a.x - sel.x) + Math.abs(a.y - sel.y) <= (GAME_CONSTANTS.TRUCK_RESUPPLY_RADIUS || 2) &&
          (a.hasWounded ||
            !a.inSupply ||
            (a.maxAmmo !== null && a.ammo < a.maxAmmo) ||
            (a.maxBattery !== null && a.battery < a.maxBattery))
      );
      if (nearNeedy && (sel.resupplyCharges || 0) > 0) {
        this.uiState.guideStep = {
          text: t(lang, 'guide.step_truck_resupply'),
          tile: { x: nearNeedy.x, y: nearNeedy.y },
          accent: '#4ade80',
          highlightBtnId: null
        };
        return;
      }
      const safeSpot = this._findSafeTruckSupportSpot(s, sel, playerUnits, threatMap);
      if (safeSpot) {
        this.uiState.guideStep = {
          text: t(lang, 'guide.step_truck_cover'),
          tile: { x: safeSpot.x, y: safeSpot.y },
          accent: '#4ade80',
          highlightBtnId: null
        };
        return;
      }
    }

    // Step 3: Advance ONLY FRONTLINE combat units (NEVER send trucks/mortars/FPV/EW into tank fire!)
    const readyFrontliner =
      (sel && sel.alive && (sel.ap || 0) >= 1 && FRONTLINE_TYPES.has(sel.typeId) ? sel : null) ||
      playerUnits.find((u) => (u.ap || 0) >= 1 && FRONTLINE_TYPES.has(u.typeId) && !u.moved);

    if (readyFrontliner) {
      const rDef = getUnitType(readyFrontliner.typeId);
      const reach =
        sel && sel.uid === readyFrontliner.uid
          ? s.highlights?.move || []
          : MapEngine.getReachableTiles(s, readyFrontliner) || [];
      const goalX = enemyHqVisible && enemyHq ? enemyHq.x : Math.floor(s.width * 0.5);
      const goalY = enemyHqVisible && enemyHq ? enemyHq.y : 2;
      const isSquishy = ['atg', 'eng'].includes(readyFrontliner.typeId);

      let bestTile = null;
      let bestScore = -1e9;
      for (const m of reach) {
        const exposed = this._isTileExposedToEnemies(s, m.x, m.y, threatMap);
        if (isSquishy && exposed) continue;
        const tile = getTile(s, m.x, m.y);
        const distToGoal = Math.abs(m.x - goalX) + Math.abs(m.y - goalY);
        let sc = -distToGoal * 6;
        if (tile?.type === 'building') sc += 30;
        else if (tile?.type === 'trench' || tile?.type === 'bunker') sc += 18;
        else if (tile?.type === 'ruins' || tile?.type === 'forest') sc += 12;
        if (MapEngine.isTileInSupply(s, 'player', m.x, m.y, readyFrontliner)) sc += 10;
        else sc -= 14;
        if (exposed) sc -= (tile?.type === 'building' || tile?.type === 'trench' ? 12 : 42);
        if (sc > bestScore) {
          bestScore = sc;
          bestTile = m;
        }
      }

      if (bestTile) {
        if (sel && sel.uid === readyFrontliner.uid) {
          this.uiState.guideStep = {
            text: t(lang, 'guide.step_advance'),
            tile: { x: bestTile.x, y: bestTile.y },
            accent: '#4ade80',
            highlightBtnId: null
          };
        } else {
          this.uiState.guideStep = {
            text: t(lang, 'guide.step_select_advance', {
              unit: t(lang, rDef?.nameKey || 'unit.inf.name')
            }),
            tile: { x: readyFrontliner.x, y: readyFrontliner.y },
            accent: '#38bdf8',
            highlightBtnId: null
          };
        }
        return;
      }
    }

    // Step 3.5: After combat squads acted, check if a Supply Truck actually needs to move safely behind cover
    const readyTruck = playerUnits.find((u) => u.typeId === 'supply_truck' && (u.ap || 0) >= 1);
    if (readyTruck) {
      const safeSpot = this._findSafeTruckSupportSpot(s, readyTruck, playerUnits, threatMap);
      if (safeSpot) {
        this.uiState.guideStep = {
          text:
            sel && sel.uid === readyTruck.uid
              ? t(lang, 'guide.step_truck_cover')
              : t(lang, 'guide.step_truck_select'),
          tile:
            sel && sel.uid === readyTruck.uid
              ? { x: safeSpot.x, y: safeSpot.y }
              : { x: readyTruck.x, y: readyTruck.y },
          accent: '#4ade80',
          highlightBtnId: null
        };
        return;
      }
    }

    // Step 4: Combat squads done & rear units safe -> End Turn!
    this.uiState.guideStep = {
      text: t(lang, 'guide.step_end_turn'),
      tile: null,
      accent: '#fbbf24',
      highlightBtnId: 'btn-end-turn'
    };
  }

  _updateHoverContext() {
    const s = this.state;
    if (!s || !s.hoverTile) {
      this.uiState.hoverPath = null;
      this.uiState.hoverSafety = null;
      this.uiState.relationships = null;
      return;
    }

    const { x, y } = s.hoverTile;
    const su = getSelectedUnit(s);

    // Show tactical relationship arrows whenever a friendly unit is selected
    if (su && su.alive) {
      this.uiState.relationships = CombatSystem.getUnitRelationships(s, su) || null;
    } else {
      this.uiState.relationships = null;
    }

    // Hover movement path + danger/mud safety indicator anytime a reachable tile is hovered (Free Turn!)
    if (s.activeTeam === 'player' && su && su.alive && s.activeActionMode === 'normal') {
      const reach = (s.highlights?.move || []).find((m) => m.x === x && m.y === y);
      if (reach) {
        const pathRes = reach.path ? { reachable: true, path: reach.path } : MapEngine.findPath(s, su, x, y);
        this.uiState.hoverPath = pathRes?.path || null;
        const threats = this.uiState.threatMap || MapEngine.computeThreatMap(s, 'player');
        const safe = !(threats?.[y]?.[x] > 0);
        const def = getUnitType(su.typeId);
        const tile = getTile(s, x, y);
        const mudRisk =
          s.weather === 'mud_thaw' &&
          def?.chassis === 'wheeled' &&
          tile &&
          !TERRAIN[tile.type]?.isRoad;
        let outOfSupply = false;
        let truckLeashBroken = false;
        let truckLeashMax = GAME_CONSTANTS.TRUCK_HQ_LEASH || 7;
        if (su.typeId === 'supply_truck') {
          const leash = MapEngine.getTruckHqDistance(s, 'player', x, y);
          truckLeashMax = leash.maxLeash;
          truckLeashBroken = !leash.connected;
          outOfSupply = !leash.connected;
        } else {
          outOfSupply = !MapEngine.isTileInSupply(s, 'player', x, y, su);
        }
        this.uiState.hoverSafety = {
          safe,
          bogRisk: mudRisk,
          mudRisk,
          outOfSupply,
          truckLeashBroken,
          truckLeashMax
        };
      } else {
        this.uiState.hoverPath = null;
        this.uiState.hoverSafety = null;
      }
    } else {
      this.uiState.hoverPath = null;
      this.uiState.hoverSafety = null;
    }
  }

  // ── Canvas Mouse / Keyboard Input ──

  _bindCanvasInput(canvas) {
    if (!canvas) return;
    let dragging = false;
    let dragged = false;
    let lastX = 0;
    let lastY = 0;

    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 1 || e.button === 2) {
        dragging = true;
        dragged = false;
        lastX = e.clientX;
        lastY = e.clientY;
        e.preventDefault();
      }
    });

    canvas.addEventListener('mousemove', (e) => {
      if (!this.state || !this.renderer) return;
      if (dragging) {
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        if (Math.abs(dx) > 2 || Math.abs(dy) > 2) dragged = true;
        this.renderer.panBy(-dx, -dy);
        lastX = e.clientX;
        lastY = e.clientY;
        return;
      }

      const rect = canvas.getBoundingClientRect();
      const tile = this.renderer.screenToMapTile(
        this.state,
        e.clientX - rect.left,
        e.clientY - rect.top
      );
      const key = tile ? `${tile.x},${tile.y}` : '';
      if (key !== this._lastHoverKey) {
        this._lastHoverKey = key;
        setHoverTile(this.state, tile);
        this._updateHoverContext();
        this.ui.updateHud(this.state, this.uiState);
      }
    });

    window.addEventListener('mouseup', () => {
      dragging = false;
    });

    canvas.addEventListener('mouseleave', () => {
      dragging = false;
      if (this.state) {
        this._lastHoverKey = '';
        setHoverTile(this.state, null);
        this._updateHoverContext();
        this.ui.updateHud(this.state, this.uiState);
      }
    });

    canvas.addEventListener('click', (e) => {
      if (!this.state || !this.renderer || dragged) return;
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const tile = this.renderer.screenToMapTile(this.state, sx, sy);
      if (tile) {
        this._handleMapClick(tile.x, tile.y, sx, sy);
      }
    });

    canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (dragged || !this.state) {
        dragged = false;
        return;
      }
      this.uiState.activeIntelContact = null;
      this.ui.hideIntelPopover();
      if (this.state.pendingCombat) {
        this.cancelCombat();
        return;
      }
      if (this.state.activeActionMode !== 'normal') {
        this.cancelActionMode();
        return;
      }
      setSelectedUnit(this.state, null);
      clearHighlights(this.state);
      this._computeGuideStep();
      this._updateHoverContext();
      this.ui.updateHud(this.state, this.uiState);
    });

    canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.renderer || !this.inGame) return;
        e.preventDefault();
        const rect = canvas.getBoundingClientRect();
        const factor = e.deltaY < 0 ? 1.1 : 0.91;
        this.renderer.zoomBy(factor, e.clientX - rect.left, e.clientY - rect.top);
      },
      { passive: false }
    );
  }

  _bindMinimapInput(minimap) {
    if (!minimap) return;
    let mmDragging = false;
    const panToMinimapEvent = (e, immediate = false) => {
      if (!this.state || !this.renderer || !this.inGame) return;
      const rect = minimap.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const pt = this.renderer.minimapPixelToTile(this.state, mx, my);
      if (pt) {
        this.renderer.centerOn(this.state, pt.x, pt.y, immediate);
      }
    };

    minimap.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      mmDragging = true;
      panToMinimapEvent(e, false);
    });
    minimap.addEventListener('mousemove', (e) => {
      if (!mmDragging) return;
      e.stopPropagation();
      panToMinimapEvent(e, true);
    });
    window.addEventListener('mouseup', () => {
      mmDragging = false;
    });
  }

  _handleKeyDown(e) {
    if (!this.inGame || !this.state) return;
    if (e.code === 'KeyV') {
      this.toggleCameraMode();
      return;
    }
    if (e.code === 'Tab') {
      e.preventDefault();
      this.togglePip();
      return;
    }
    if (e.key === 'Escape') {
      this.uiState.activeIntelContact = null;
      this.ui.hideIntelPopover();
      if (this.state.pendingCombat) this.cancelCombat();
      else if (this.state.activeActionMode !== 'normal') this.cancelActionMode();
      else {
        setSelectedUnit(this.state, null);
        clearHighlights(this.state);
        this._computeGuideStep();
        this.ui.updateHud(this.state, this.uiState);
      }
    } else if (e.key === 'w' || e.key === 'ArrowUp') {
      this.renderer?.panBy(0, -28);
    } else if (e.key === 's' || e.key === 'ArrowDown') {
      this.renderer?.panBy(0, 28);
    } else if (e.key === 'a' || e.key === 'ArrowLeft') {
      this.renderer?.panBy(-28, 0);
    } else if (e.key === 'd' || e.key === 'ArrowRight') {
      this.renderer?.panBy(28, 0);
    }
  }

  _startRenderLoop() {
    const tick = () => {
      if (this.inGame && this.state && this.renderer) {
        this.renderer.render(this.state, this.uiState);
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  const loop = new GameLoop();
  loop.init();
});
