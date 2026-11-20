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
      showSupplyLines: true,
      showEwOverlay: true,
      cameraMode: 'optic',
      pipEnabled: true,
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
      onSkipPhase: () => this.skipPhase(),
      onEndTurn: () => this.endPlayerTurn(),
      onToggleOverlay: (which) => this.toggleOverlay(which),
      onToggleCameraMode: () => this.toggleCameraMode(),
      onTogglePip: () => this.togglePip(),
      onClosePip: () => this.renderer?.hidePipCam(),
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

    this.ui.showGameScreen();
    this.renderer.resize();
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
      this.ui.updateHud(this.state, this.uiState);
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

  _handleMapClick(x, y) {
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

    // 3. Selecting a Friendly Unit (or clicking self on Phase 0 EW/RER / Phase 3 Engineer)
    if (clickedUnit && clickedUnit.team === 'player' && clickedUnit.alive) {
      if (s.phase === 0 && su && clickedUnit.uid === su.uid) {
        const def = getUnitType(su.typeId);
        const ab = def?.abilities || [];
        if (ab.includes('jam_drones')) {
          const res = CombatSystem.activateEw(s, su);
          if (res?.ok) {
            soundEngine.playEwHum();
            this.renderer?.spawnCombatEvents([{ type: 'ew', x: su.x, y: su.y }], lang);
            this._recomputeHighlights();
            this.ui.updateHud(s, this.uiState);
            return;
          }
        } else if (ab.includes('sigint_scan')) {
          const res = CombatSystem.executeRecon(s, su, x, y);
          if (res?.ok) {
            soundEngine.playRadioClick();
            if (res.events?.length) this.renderer?.spawnCombatEvents(res.events, lang);
            this._recomputeHighlights();
            this.ui.updateHud(s, this.uiState);
            return;
          }
        }
      }

      if (s.phase === 3 && su && clickedUnit.uid === su.uid) {
        const def = getUnitType(su.typeId);
        const ab = def?.abilities || [];
        const selfMode = ab.includes('build_bunker')
          ? 'engineer_bunker'
          : ab.includes('build_trench')
            ? 'engineer_trench'
            : ab.includes('deploy_bunker')
              ? 'engineer_fort'
              : null;
        if (selfMode) {
          const res = UnitManager.executeEngineerAction(s, su, x, y, selfMode);
          if (res?.ok) {
            soundEngine.playSupply();
            this._recomputeHighlights();
            this.ui.updateHud(s, this.uiState);
            return;
          }
        }
      }

      setSelectedUnit(s, clickedUnit.uid);
      soundEngine.playUiClick();
      this._recomputeHighlights();
      this._updateHoverContext();
      this.ui.updateHud(s, this.uiState);
      return;
    }

    if (!su || !su.alive || su.team !== 'player') return;
    const suDef = getUnitType(su.typeId);

    // 4. Phase 0: RECON / EW
    if (s.phase === 0) {
      if ((suDef?.abilities || []).includes('jam_drones')) {
        const res = CombatSystem.activateEw(s, su);
        if (res?.ok) {
          soundEngine.playEwHum();
          this.renderer?.spawnCombatEvents([{ type: 'ew', x: su.x, y: su.y }], lang);
          this._recomputeHighlights();
          this.ui.updateHud(s, this.uiState);
        }
        return;
      }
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
      }
      return;
    }

    // 5. Phase 1: FIRE
    if (s.phase === 1) {
      const validHit = (s.highlights?.attack || []).find((tg) => tg.x === x && tg.y === y);
      const isAoeGroundFire = (suDef?.aoe || 0) > 0;
      if (!validHit && !isAoeGroundFire) return;

      const preview = CombatSystem.previewAttack(s, su, x, y);
      if (preview && preview.valid) {
        const fogged = s.fog?.player?.[y]?.[x] === 1;
        const target = clickedUnit && clickedUnit.team === 'enemy' && clickedUnit.alive ? clickedUnit : null;
        const targetVisible = Boolean(
          target && (target.spotted || (!fogged && target.concealedFor?.player !== true))
        );

        if (target && targetVisible && validHit) {
          s.pendingCombat = {
            attackerId: su.uid,
            defenderId: target.uid,
            tx: x,
            ty: y,
            preview
          };
          soundEngine.playUiClick();
          this.ui.showCombatPreview(s, su, target, preview);
        } else if (isAoeGroundFire || (validHit && (preview.destroysCover || suDef?.abilities?.includes('destroy_bridge') || validHit.targetId != null))) {
          const targetTypeId = target?.typeId || 'for';
          const res = CombatSystem.resolveAttack(s, su, x, y);
          if (suDef?.category === 'drone') {
            soundEngine.playDrone(suDef.controlLink === 'fiber_optic');
          }
          soundEngine.playShot(suDef.warhead, suDef.spriteType);
          this._maybeTriggerPipCam(su, targetTypeId, x, y, res);
          if (res?.jammed) soundEngine.playEwHum();
          else soundEngine.playExplosion(isAoeGroundFire ? 1.3 : 1.1);
          if (res?.events?.length) this.renderer?.spawnCombatEvents(res.events, lang);
          this._recomputeHighlights();
          this._updateHoverContext();
          this.ui.updateHud(s, this.uiState);
          const vic = CombatSystem.checkVictory(s);
          if (vic?.over || s.over) this._finishMatch();
        }
      }
      return;
    }

    // 6. Phase 2: MANEUVER
    if (s.phase === 2) {
      if ((suDef?.abilities || []).includes('paradrop') && !su.moved && s.turn === 1) {
        const dropRes = UnitManager.deployParatrooper(s, su, x, y);
        if (dropRes?.ok) {
          soundEngine.playDrone(false);
          this._recomputeHighlights();
          this._updateHoverContext();
          this.ui.updateHud(s, this.uiState);
          return;
        }
      }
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
        }
      }
      return;
    }

    // 7. Phase 3: ENGINEER quick context actions
    if (s.phase === 3) {
      const tile = getTile(s, x, y);
      const ab = suDef?.abilities || [];
      let engMode = null;
      if (tile?.type === 'minefield' && ab.includes('clear_mine')) engMode = 'engineer_disarm';
      else if (ab.includes('lay_mine') && (tile?.type === 'grass' || tile?.type === 'crater' || tile?.type === 'road') && !clickedUnit && Math.abs(su.x - x) + Math.abs(su.y - y) === 1) {
        engMode = 'engineer_mine';
      }
      if (engMode) {
        const res = UnitManager.executeEngineerAction(s, su, x, y, engMode);
        if (res?.ok) {
          soundEngine.playSupply();
          this._recomputeHighlights();
          this.ui.updateHud(s, this.uiState);
        }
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

    if (s.activeTeam !== 'player' || s.over) return;
    const su = getSelectedUnit(s);
    if (!su || !su.alive || su.team !== 'player') return;
    const def = getUnitType(su.typeId);
    const mode = s.activeActionMode || 'normal';

    if (mode === 'paratroop') {
      for (let y = 0; y < s.height; y++) {
        for (let x = 0; x < s.width; x++) {
          const tile = getTile(s, x, y);
          if (tile && tile.type !== 'water' && !getUnitAt(s, x, y)) {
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

    if (s.phase === 0) {
      const ab = def?.abilities || [];
      if (ab.includes('jam_drones')) {
        const ewRad = (def?.ewRadius || 4) + (FACTIONS[s.playerFaction]?.modifiers?.ewRadiusBonus || 0);
        for (let y = 0; y < s.height; y++) {
          for (let x = 0; x < s.width; x++) {
            if (Math.abs(x - su.x) + Math.abs(y - su.y) <= ewRad) {
              s.highlights.recon.push({ x, y });
            }
          }
        }
      } else if (ab.includes('sigint_scan')) {
        const rerRad = (def?.rerRadius || 9) + (s.playerFaction === 'blue' ? 1 : 0);
        for (let y = 0; y < s.height; y++) {
          for (let x = 0; x < s.width; x++) {
            if (Math.abs(x - su.x) + Math.abs(y - su.y) <= rerRad) {
              s.highlights.recon.push({ x, y });
            }
          }
        }
      } else if ((def?.reconRadius || 0) > 0 || ab.includes('recon_drone') || ab.includes('global_recon')) {
        for (let y = 0; y < s.height; y++) {
          for (let x = 0; x < s.width; x++) {
            s.highlights.recon.push({ x, y });
          }
        }
      }
    } else if (s.phase === 1) {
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
    } else if (s.phase === 2) {
      const reachable = MapEngine.getReachableTiles(s, su) || [];
      s.highlights.move = reachable;
      const costMap = {};
      for (const item of reachable) {
        costMap[`${item.x},${item.y}`] = item.cost;
      }
      this.uiState.moveCostMap = costMap;
    } else if (s.phase === 3) {
      const ab = def?.abilities || [];
      if (ab.includes('build_trench') || ab.includes('build_bunker') || ab.includes('deploy_bunker')) {
        s.highlights.engineer.push({ x: su.x, y: su.y });
      }
      if (ab.includes('lay_mine')) {
        for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
          const nx = su.x + dx;
          const ny = su.y + dy;
          const tile = getTile(s, nx, ny);
          if (tile && (tile.type === 'grass' || tile.type === 'crater' || tile.type === 'road') && !getUnitAt(s, nx, ny)) {
            s.highlights.engineer.push({ x: nx, y: ny });
          }
        }
      }
    }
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
    const hoveredUnit =
      s.fog?.player?.[y]?.[x] === 0 ? getUnitAt(s, x, y) : null;

    // Hover relationship arrows (anchored cleanly at selected unit per renderer)
    if (su && su.alive && ((hoveredUnit && hoveredUnit.uid === su.uid) || s.phase === 1)) {
      this.uiState.relationships = CombatSystem.getUnitRelationships(s, su) || null;
    } else {
      this.uiState.relationships = null;
    }

    // Hover movement path + danger/mud safety indicator
    if (s.phase === 2 && s.activeTeam === 'player' && su && su.alive && s.activeActionMode === 'normal') {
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
        this.uiState.hoverSafety = { safe, bogRisk: mudRisk, mudRisk };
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
      const tile = this.renderer.screenToMapTile(
        this.state,
        e.clientX - rect.left,
        e.clientY - rect.top
      );
      if (tile) {
        this._handleMapClick(tile.x, tile.y);
      }
    });

    canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (dragged || !this.state) {
        dragged = false;
        return;
      }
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
      if (this.state.pendingCombat) this.cancelCombat();
      else if (this.state.activeActionMode !== 'normal') this.cancelActionMode();
      else {
        setSelectedUnit(this.state, null);
        clearHighlights(this.state);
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
