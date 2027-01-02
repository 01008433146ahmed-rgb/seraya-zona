// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Application Bootstrap & GameLoop Controller
// ═══════════════════════════════════════════════════════════════════════

import { isDropCrew } from './view/engine3d/ballistics3d.js?v=ee37263543a9';

// These slots change presentation only. Availability, ammunition, range and
// damage still come from the crew's standard attack in the simulation.
function hasFragPresentation(u) {
  return u && (u.typeId === 'inf' || isDropCrew(u.typeId, getUnitType(u.typeId)));
}
import { t, SUPPORTED_LANGS } from './i18n.js?v=ee37263543a9';
import { getCallsignKeyForType } from './view/unitBlueprintIcons.js?v=ee37263543a9';
import {
  GAME_CONSTANTS,
  PHASES,
  FACTIONS,
  TERRAIN,
  UNIT_TYPES,
  HQ_SUPPORT,
  SCENARIO_MAP,
  ETALON_SEEDS,
  getUnitDrillPips,
  getUtilityAp, getAvailableMoveAp, getAvailableCombatAp, spendCombatAp, finishActivation,
  getUnitType
} from './core/config.js?v=ee37263543a9';
import {
  createInitialState,
  serializeState,
  deserializeState,
  getAliveUnits,
  getSelectedUnit,
  getUnitAt,
  getUnitById,
  getTile,
  getElevation,
  isInBounds,
  setSelectedUnit,
  setHoverTile,
  setActionMode,
  setPhase,
  clearHighlights,
  clearTurnSummary,
  initSecondaryObjective,
  evaluateSecondaryObjective
} from './core/state.js?v=ee37263543a9';
import { revealSector, visibleToPlayer } from './view/visibility.js?v=ee37263543a9';
import { MapEngine } from './core/map.js?v=ee37263543a9';
import { UnitManager, unitNeedsAmmoResupply } from './core/units.js?v=ee37263543a9';
import { CombatSystem } from './core/combat.js?v=ee37263543a9';
import { AIController } from './core/ai.js?v=ee37263543a9';
import { Renderer } from './view/renderer.js?v=ee37263543a9';
import { CompositeHudRecorder } from './view/compositeRecorder.js?v=ee37263543a9';
import { soundEngine } from './view/sound.js?v=ee37263543a9';
import { radioQueue, RADIO_CLIP_META, stripDuplicateRadioPrefix } from './view/radioQueue.js?v=ee37263543a9';
import { UIManager, isUnitExhaustedForTurn, getOrderedRosterPlayerUnits } from './view/ui.js?v=ee37263543a9';
import { damageTracker } from './view/damageModel.js?v=ee37263543a9';
import {
  loadVeteranRoster,
  saveVeteranRosterFromVictory,
  clearVeteranRoster,
  recordFpvKills,
  recordHqStrikeKill,
  evaluateVictoryAchievements
} from './view/metaProgression.js?v=ee37263543a9';
import { hangar3d } from './view/hangar3d.js?v=ee37263543a9';
import { titleDiorama3d } from './view/titleDiorama3d.js?v=ee37263543a9';
import { tacticalPuzzles } from './ui/tacticalPuzzles.js?v=ee37263543a9';
import {
  getReconCastRange,
  getUnitSpecialAbilityZone,
  resolveDirectAbilityClick,
  sanitizeGuideStepOneClick,
  getReconHoverPreviewTiles,
  computeReconHoverInfo,
  isUnarmedReconScout,
  resolveReconDroneEnemyClick
} from './ui/interactionRules.js?v=ee37263543a9';
import {
  getHommHqState,
  resetHommHqTurnSlot,
  canIssueHommHqOrder,
  consumeHommHqOrder,
  exportHommHqSnapshot,
  restoreHommHqSnapshot,
  computeHoMMStepTrail,
  shouldRequireAntiGrailConfirm
} from './ui/hommLoopHud.js?v=ee37263543a9';
import {
  initTacticalPickups,
  getActivePickups,
  getPickupAt,
  collectPickupsAlongPath,
  computeArtifactAttackBonus,
  applyArtifactAttackPostResolve,
  interceptIncomingWithDefenseArtifact,
  runEnemyCacheCompetition,
  exportPickupsSnapshot,
  restorePickupsSnapshot,
  getArmorPickupCopyKeys
} from './ui/tacticalPickups.js?v=ee37263543a9';
import { filterRearEchelonAdvice, enforceTacticalPriorityAdvice } from './view/adviceGuard.js?v=ee37263543a9';
import {
  annotateReachableMoves,
  evaluateSecondEchelonMove,
  findCursorCoverMagnet,
  planVanguardCoverDeployment,
  findSupplyFollowCoverTile,
  auditEndTurnSafety,
  isSecondEchelonUnit,
  computeAttackTargetCallouts,
  computeAttackRangeGrid,
  radioLinkBlocked,
  classifyFpvTargetProfile,
  pickFirstTurnSquad,
  pickNextPrioritySquad,
  sortSquadsByTacticalPriority,
  diagnoseBuildingClick,
  buildCenterAbilityBarSpecs,
  isPrimaryReady,
  isCleanupReady,
  hasMeaningfulActions,
  getAttackDenialReason,
  getWeaponActionApCost,
  canUnitUseWeaponSlot,
  evaluateUnitAutoSwitchEligibility,
  shouldSkipSupplyTruckInQueue,
  isFireSupportCrew,
  shouldBlockSecondaryStrikeCam,
  AI_UNIT_STEP_WATCHDOG_MS,
  AUTO_BATTLE_STEP_WATCHDOG_MS,
  AUTO_BATTLE_SPEEDS,
  getAutoBattleStepTimings,
  computeAutoBattlePostStrikeHoldMs,
  computeFpvStrikeFlightMs,
  computeFpvPostStrikeHoldMs,
  computeMortarStrikeFlightMs,
  isActiveAutoBattleCameraOrder,
  computeAutoBattleSquadCamMinDwellMs,
  planFpvCorridorCameraFrame,
  planMortarCorridorCameraFrame,
  planAutoBattleSquadCamPose,
  planEnemyTurnSquadCamObserver,
  planAutoBattleCameraFrame,
  AUTO_BATTLE_DOCTRINES,
  getAutoBattleDoctrine,
  evaluateBestAutoMove,
  runWithStepWatchdog,
  TACT_STEPS,
  CONVEYOR_MODES,
  getUnitBaseTact,
  getEffectiveUnitTact,
  canUnitActInTact,
  canDeferToAmbushTact4,
  planSafeAutoSupplyTurn,
  applySafeTruckResupply,
  evaluateSectorCollapseVictory,
  findRecommendedReconTile,
  hasUnspottedEnemies,
  isReconDroneDoneForPrimary,
  getFieldRecoveryVerbKind, smokeObservation, describeSmoke
} from './ui/tacticalDirector.js?v=ee37263543a9';
import { computeTurnSequenceState } from './ui/battleBriefingGuide.js?v=ee37263543a9';
import {
  DEMO_LOOP_SEC,
  DEMO_SCENES,
  DEMO_SCENE2_LAUNCH_OFFSET_SEC,
  DEMO_SCENE2_FLIGHT_SEC,
  DEMO_SCENE3_MIN_TANK_APC_TILES,
  resolveScene3CleanAvenueDuel,
  resolveScene4StreetStage,
  resolveScene5OpenAvenueCorridor,
  selectDemoActors,
  evaluateDemoFrame,
  resolveScene3ApcPosition,
  hasFriendlyOnFireLine,
  clearFriendlyFireCorridor
} from './view/demoDirector.js?v=ee37263543a9';
import {
  loadProfile,
  updateSavedSettings,
  recordMissionVictory,
  recordPuzzleSolved,
  recordHangarInspect,
  recordEwDestroyed,
  resetTutorialProgress,
  saveActiveMatch,
  loadActiveMatch,
  clearActiveMatch
} from './view/storage.js?v=ee37263543a9';
import { vkPlayBridge, updateDebugPlatformTelemetry } from './platform/vkplayBridge.js?v=ee37263543a9';
import {
  BAKHMUT_POLYGON_ID,
  applyBakhmutPolygonLayout,
  isBakhmutPolygonScenario,
  isInsidePolygonQuarter
} from './data/bakhmutPolygon.js?v=ee37263543a9';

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
    this._tabVisitedThisTurn = new Set();
    this._heldUnitIdsThisTurn = new Set();

    this._lastExplicitSelectedUid = null;
    this._pointerOverAbilityBar = false;
    this._autoBattleActive = false;
    this._autobattleMode = 'off';
    this._autoBattleRunId = 0;
    this._autoBattleInspection = new Map();
    this._autoBattleTelemetry = this._createFreshAutoBattleTelemetry();
    this._autoBattle = {
      active: false,
      mode: 'off',
      pendingAfterFlyover: false,
      doctrineId: 'urban_assault',
      cycleAll: false,
      paused: false,
      speed: 1,
      runningLoop: false,
      token: 0,
      statusText: ''
    };
    this._tactState = {
      enabled: true,
      mode: 'flexible',
      currentTact: 1,
      ambushWaitIds: new Set(),
      suppressedMap: new Map(),
      runningTact5: false,
      tact1Exited: false
    };

    this.profile = loadProfile();
    vkPlayBridge.init().catch(() => {});
    updateDebugPlatformTelemetry({
      runtime: vkPlayBridge.runtime,
      storageBackend: vkPlayBridge.storageBackendName,
      loopPaused: false,
      audioSuspended: false,
      saveCloudSlot: (slot, payload) => vkPlayBridge.saveSlot(slot, payload),
      loadCloudSlot: (slot) => vkPlayBridge.loadSlot(slot),
      syncBridge: () => vkPlayBridge.syncRuntime(),
      getSnapshot: () => ({
        runtime: vkPlayBridge.runtime,
        storageBackend: vkPlayBridge.storageBackendName,
        lastSaveChunkSizes: window.__gzDebugPlatform?.lastSaveChunkSizes || [],
        lastSaveMaxChunkBytes: window.__gzDebugPlatform?.lastSaveMaxChunkBytes || 0,
        lastSaveCrc32: window.__gzDebugPlatform?.lastSaveCrc32 || '',
        lastLoadCrcValid: window.__gzDebugPlatform?.lastLoadCrcValid ?? null,
        lastLoadError: window.__gzDebugPlatform?.lastLoadError ?? null,
        lastLoadRecoveredFrom: window.__gzDebugPlatform?.lastLoadRecoveredFrom ?? null,
        loopPaused: Boolean(this._bgPaused),
        audioSuspended: Boolean(soundEngine._bgSuspended || (soundEngine.ctx && soundEngine.ctx.state === 'suspended'))
      })
    });
    const saved = this.profile.settings;
    this._savedGfxMode = saved.graphicsMode || '3d';
    this._savedBeginnerMode = saved.beginnerMode !== false;

    this.uiState = {
      showThreatMap: false,
      showSupplyLines: false,
      showEwOverlay: true,
      cameraMode: 'optic',
      graphicsMode: this._savedGfxMode,
      strikeCamMode: saved.strikeCamMode || 'full',
      pipEnabled: (saved.strikeCamMode || 'full') !== 'off',
      beginnerMode: this._savedBeginnerMode,
      demo3dMode: 'all',
      guideEnabled: saved.guideEnabled === true,
      flyoverEnabled: saved.flyoverEnabled !== false,
      introCamera: saved.flyoverEnabled !== false,
      autoCycleUnit: saved.autoCycleUnit !== false,
      duelCamEnabled: saved.duelCamV2Enabled === true,
      impactCutawayEnabled: saved.impactCutawayEnabled === true,
      moveCamMode: saved.moveCamMode || 'hq',
      smartHqAuto: saved.smartHqAuto !== false,
      animSpeed: saved.animSpeed === 1.5 || saved.animSpeed === 2 ? saved.animSpeed : 1,
      buildingCutawayMode: saved.buildingCutawayMode || 'auto',
      roofCutMode: saved.buildingCutawayMode || 'auto',
      globalCutawayActive: (saved.buildingCutawayMode || 'auto') === 'always_low',
      squadCamActive: false,
      stage3Weather: 'snow',
      assaultWeaponMode: 'mg',
      weaponSelectActive: false,
      streetOverwatchIds: new Set(),
      spotterAimMode: false,
      spotterTarget: null,
      trophyChargeUnitIds: new Set(),
      spentAmbushUnitIds: new Set(),
      repeatActedClickTile: null,
      pois: [],
      unitVeterancy: new Map(),
      immersionCamMode: false,
      recommendedReconTile: null,
      coverMagnetTile: null,
      vanguardDeployAvailable: false,
      supplyFollowAvailable: false,
      liveFps: 60,
      liveFrameMs: 16,
      readySquadCount: 0,
      guideStep: null,
      activeIntelContact: null,
      hoverPath: null,
      hoverSafety: null,
      hoveredEnemy: null,
      hoverSwapTarget: null,
      hoverSwapRefusal: null,
      combatLog: [],
      hasLastStrike: false,
      canUndoStep: false,
      undoBlockedReason: 'undo.blocked_empty',
      priorityTarget: null,
      relationships: null,
      moveCostMap: null,
      turnStepTracker: { reconDone: false, coverDone: false, strikeDone: false, supplyDone: false },
      turnSequenceState: null,
      heldUnitIds: this._heldUnitIdsThisTurn,
      altHeld: false,
      tactState: this._tactState,
      conveyorMode: 'flexible',
      rearSupplyAuto: true,
      autoSupply: true,
      suppressedTiles: [],
      isDemoMode: false,
      autoBattleActive: false,
      autobattleMode: 'off',
      isSpectatorAutoBattle: false,
      autoBattleDoctrine: 'urban_assault',
      autoBattlePaused: false,
      autoBattleSpeed: 1,
      autoBattleStatus: '',
      autoBattleCycleAll: false,
      onboarding: { active: false, step: 0, coverTile: null },
      canUseHq: (id) => this._canUseHq(id)
    };
    this._lockDarkNightPreset();

    this._battleGuideShownThisMatch = false;

    this._lastHoverKey = '';
    this._lastHoverScreen = { x: 0, y: 0 };
    this._compositeRecorder = new CompositeHudRecorder();
    this._undoStep = null;
    this._lastStrikeReplay = null;
    this._turnHistory = [];
    this._unitBreachStats = new Map();
  }

  init() {
    const canvas = document.getElementById('game-canvas');
    this.renderer = new Renderer(canvas, null);
    if (this.renderer?.renderer3d) {
      this.renderer.renderer3d._onManualSquadCamRotate = () => this.clearHoverOnCameraRotate();
    }
    if (this.ui && typeof this.ui.updateHud === 'function' && !this.ui._uavSquadCamWrapped) {
      const origUpdateHud = this.ui.updateHud.bind(this.ui);
      this.ui.updateHud = (st, uiSt) => {
        const res = origUpdateHud(st, uiSt);
        this._syncUavSquadCamButtonState(st, uiSt);
        return res;
      };
      this.ui._uavSquadCamWrapped = true;
    }

    this.ui.bindHandlers({
      onAudioUnlock: () => soundEngine.resumeAudio(),
      onUiClick: (opts) => soundEngine.playUiClick(opts),
      onStartScenario: (cfg) => this.startMatch(cfg),
      onContinueSavedMatch: () => this.continueSavedMatch(),
      onQuickStartCampaign: (scId = 'bakhmut', prestartOpts = {}) => this.startMatch({
        scenarioId: scId,
        operationDifficulty: prestartOpts.operationDifficulty || (scId === BAKHMUT_POLYGON_ID ? 'advantage' : (this.ui.briefOperationDifficulty || 'advantage')),
        combatDifficulty: prestartOpts.combatDifficulty || (scId === BAKHMUT_POLYGON_ID ? 'standard' : (this.ui.briefCombatDifficulty || 'standard')),
        secondaryObjectiveId: scId === BAKHMUT_POLYGON_ID ? null : (this.ui.briefSecondaryObjective || null),
        difficulty: prestartOpts.difficulty || 'medium',
        enemyArmorTier: prestartOpts.enemyArmorTier || prestartOpts.difficulty || null,
        rngSeed: prestartOpts.rngSeed,
        initialCameraMode: prestartOpts.initialCameraMode || 'overview',
        initialCutaway: Boolean(prestartOpts.initialCutaway),
        layoutMode: prestartOpts.layoutMode || 'dynamic',
        weather: 'clear',
        playerFaction: 'blue',
        seamlessFromMenu: false,
        skipFlyover: Boolean(prestartOpts.skipFlyover),
        skipOpsBrief: true
      }),
      onQuickStartTraining: () => this.startMatch({
        scenarioId: 'training_ground',
        difficulty: 'easy',
        weather: 'clear',
        playerFaction: 'blue',
        seamlessFromMenu: false,
        skipFlyover: false,
        skipOpsBrief: true
      }),
      onOpenSettings: () => {
        this.ui._lastGfxMode = this.uiState.graphicsMode || this._savedGfxMode || '3d';
        this.ui.showSettingsModal(this.ui._lastGfxMode, this.uiState.moveCamMode || 'mini_film', {
          animSpeed: this.uiState.animSpeed || 1,
          autoCycleUnit: this.uiState.autoCycleUnit !== false,
          smartHqAuto: this.uiState.smartHqAuto !== false,
          guideEnabled: this.uiState.guideEnabled !== false,
          masterVol: soundEngine.masterVolume ?? 0.85,
          radioVol: soundEngine.radioVolume ?? 0.90
        });
      },
      onSetAnimSpeed: (spd) => this.setAnimSpeed(spd),
      onSetGraphicsMode: (mode) => this.setGraphicsMode(mode),
      onSetMoveCamMode: (mode) => this.setMoveCamMode(mode),
      onCycleMoveCamMode: () => this.cycleMoveCamMode(),
      onSetMasterVolume: (vol) => {
        soundEngine.setMasterVolume(vol);
      },
      onSetRadioVolume: (vol) => {
        this._radioVolume = Math.max(0, Math.min(1, vol));
        soundEngine.setRadioVolume(this._radioVolume);
      },
      onToggleLang: () => this.toggleLanguage(),
      onToggleMute: () => this.toggleMute(),
      onCycleAudioMode: () => this.cycleAudioMode(),
      onSelectUnit: (uid, opts) => this.selectUnitById(uid, opts),
      onCycleActiveUnit: () => this.cycleActiveUnit(),
      onSkipPhase: () => this.skipPhase(),
      onEndTurn: () => this.requestEndPlayerTurn(),
      onSkipOnboarding: () => this.skipOnboarding(),
      onForceEndTurn: () => this.endPlayerTurn(),
      onFocusIdleSquad: () => this.focusIdleSquad(),
      onUndoStep: () => this.undoLastStep(),
      onToggleOverlay: (which) => this.toggleOverlay(which),
      onToggleGraphicsMode: () => this.toggleGraphicsMode(),
      onToggleCameraMode: () => this.toggleCameraMode(),
      onFpvAutoStrike: () => {
        if (this.renderer?.renderer3d?.triggerFpvAutoStrike?.()) {
          soundEngine.playRadioClick();
        }
      },
      onTogglePip: () => this.togglePip(),
      onClosePip: () => this.renderer?.hidePipCam(),
      onFocusTile: (gx, gy) => this.renderer?.glideTo(this.state, gx, gy, 240),
      onReplayLastStrike: () => this.replayLastStrike(),
      onToggleGuide: () => this.toggleGuide(),
      onToggleFlyover: () => this.toggleFlyover(),
      onToggleAutoCycle: () => this.toggleAutoCycle(),
      onToggleDuelCam: () => this.toggleDuelCam(),
      onToggleSmartHq: () => this.toggleSmartHqAuto(),
      onCycleConveyorMode: () => this.cycleConveyorMode(),
      onToggleRearSupplyAuto: () => this.toggleRearSupplyAuto(),
      onToggleDevFreeUnlock: () => this.toggleDevFreeUnlock(),
      onInitiativeTactClick: (tactNum) => this.handleInitiativeTactClick(tactNum),
      onAdvanceTact: () => this.advanceToNextTact(),
      onStartDevAutoBattle: (docId, opts) => this.startAutoBattleDevMatch(docId, opts),
      onAutoTurn: () => this.toggleAutoBattleMode('turn'),
      onToggleAutoBattle: () => this.toggleAutoBattleMode('overview'),
      onToggleAutoBattleMode: (mode) => this.toggleAutoBattleMode(mode),
      onSelectEtalonSeed: (etalonId) => this.startEtalonSeed(etalonId),
      onSelectDefensePreset: (presetId) => this.selectDefensePreset(presetId),
      onSelectOperationDifficulty: (opDiffId) => this.selectOperationDifficulty(opDiffId),
      onSelectCombatDifficulty: (cDiffId) => this.selectCombatDifficulty(cDiffId),
      onSelectSecondaryObjective: (secId) => this.selectSecondaryObjective(secId),
      onResetVeteranRoster: () => this.resetVeteranRoster(),
      onOpsBriefingStart: () => this.onOpsBriefingStart(),
      onTestPauseToggle: () => this.toggleTestPause(),
      onTestStepOnce: () => this.stepTestOnce(),
      onToggleRunRecording: () => this.toggleRunRecording(),
      onSelectAutoBattleDoctrine: (docId) => this.setAutoBattleDoctrine(docId),
      onToggleAutoBattlePause: () => this.toggleAutoBattlePause(),
      onSetAutoBattleSpeed: (spd) => this.setAutoBattleSpeed(spd),
      onCycleAutoBattleDoctrine: () => this.cycleAutoBattleDoctrine(),
      onTakeoverAutoBattle: () => this.takeoverFromAutoBattle(),
      onOpenBattleGuide: () => this.openBattleBriefingGuide(),
      onBattleGuideClosed: () => {
        if (this.state) this.ui.updateHud(this.state, this.uiState);
      },
      onTurnSequenceStepClick: (step) => this.handleTurnSequenceStepClick(step),
      onDeployVanguard: () => this.deployVanguardToCover(),
      onSupplyFollow: () => this.pullSupplyTruckBehindInfantry(),
      onSkipFlyover: () => this.skipPreBattleFlyover(),
      onToggleBeginnerMode: () => this.toggleBeginnerMode(),
      onFocusGuideStep: (allowToggleOff = false) => this.focusGuideStep(allowToggleOff),
      onExecuteGuideStep: () => this.executeGuideStep(),
      onDismissGuide: () => this.dismissGuide(),
      onReconIntelContact: (contact) => this.reconIntelContact(contact),
      onCloseIntelPopover: () => {
        this.uiState.activeIntelContact = null;
      },
      onActivateHq: (supportId) => this.toggleHqMode(supportId),
      onTriggerSatellitePulse: () => this.triggerSectorSatellitePulse(),
      onCancelMode: () => this.cancelActionMode(),
      onUnitAction: (actionId) => this.handleUnitActionButton(actionId),
      onConfirmCombat: () => this.confirmCombat(),
      onCancelCombat: () => this.cancelCombat(),
      onZoom: (factor) => this.renderer?.zoomBy(factor),
      onCenterCamera: () => {
        if (this.uiState.graphicsMode === '3d') this.renderer?.resetCamera3D(this.state);
        else this.centerOnPlayerArmy(false);
      },
      onOrbit3D: (dYaw, dPitch = 0) => this.renderer?.orbit3D(dYaw, dPitch),
      onCycleTilt3D: () => {
        const preset = this.renderer?.cycleTilt3D() || 'std';
        this.uiState.tilt3dPreset = preset;
        this.uiState.squadEyeActive = false;
        if (this.state) this.ui.updateHud(this.state, this.uiState);
      },
      onCycleCutaway3D: () => this.cycleBuildingCutawayMode(),
      onToggleSquadEye3D: () => {
        if (!this.state || this.uiState.graphicsMode !== '3d') return;
        const active = this.renderer?.toggleSquadEyeCamera3D(this.state, getSelectedUnit(this.state)) || false;
        this.uiState.squadEyeActive = active;
        this.uiState.tilt3dPreset = active ? 'low' : 'std';
        soundEngine.playUiClick();
        this.ui.updateHud(this.state, this.uiState);
      },
      onToggleSquadCam: () => this.toggleSquadCam(),
      onToggleGlobalCutaway: () => this.toggleGlobalBuildingCutaway(),
      onRotateCamera: (dir) => this.rotateCameraStep(dir),
      onZoomCamera: (factor, opts) => this.zoomCameraStep(factor, opts),
      onToggleImmersionCam: () => this.toggleImmersionCamMode(),
      onSelectAssaultWeapon: (mode) => this.setAssaultWeaponMode(mode),
      onWeaponSlotHover: (mode) => this.setHoveredWeaponSlot(mode),
      onSquadClassSlot: (slotNum, actionId, slotId) => this.triggerSquadClassSlot(slotNum, actionId, slotId),
      onAssaultKnifeCut: () => this.armAssaultKnifeMode(),
      onAssaultOverwatch: () => this.activateAssaultOverwatch(),
      onToggleAssaultSpotter: () => this.toggleAssaultSpotter(),
      onToggleDockSmoke: () => this.toggleDockUtilityMode('smoke'),
      onSearchPoi: () => this.searchCurrentPoi(),
      onOpenIntelMap: (payload) => this.openIntelMap(payload),
      onCloseIntelMap: () => this.closeIntelMap(),
      onSquadDockDefend: () => this.holdCurrentUnitPosition(),
      onSquadDockNextSquad: () => this.cycleActiveUnit(),
      onSquadDockEndTurn: () => this._autoBattleActive ? this.stopAutoBattleWithCleanReturn() : this.endPlayerTurn(),
      onSquadOrbitStep: (deltaRad) => this.renderer?.orbit3D(deltaRad, 0),
      onSquadOrbitHold: (dir) => this.renderer?.setSquadCamOrbitHold?.(dir),
      onSquadOrbitReset: () => this.renderer?.resetSquadCamOrbit?.(),
      onResetCam3D: () => {
        this.exitSquadCam(true, { manual: true });
        this.uiState.tilt3dPreset = 'std';
        this.uiState.squadEyeActive = false;
        this.renderer?.resetCamera3D(this.state);
        if (this.state) this.ui.updateHud(this.state, this.uiState);
      },
      onCenterTile: (x, y) => this.renderer?.centerOn(this.state, x, y, false),
      onOpenHangar: (opts) => this.openHangar3D(opts),
      onOpenPuzzles: (opts) => this.openTacticalPuzzles(opts),
      onStartCinemaDemo: () => this.startCinemaDemo(),
      onDemoTakeover: () => this.takeoverCinemaDemo(),
      onResetTutorialProgress: () => {
        this.profile = resetTutorialProgress();
        this.ui.setProgress?.(this.profile);
      },
      onReturnMenu: () => this.returnToMenu(),
      onReplayScenario: () => this.replayMatch()
    });

    this._bindCanvasInput(canvas);
    // Stage 2.13a-fix Node 3: Route showTacticalAlert on HUD-6A strictly into the centered DOM banner below #hud6a-compass
    // (`top: 80px` on 1080p / `77px` on 720p -> `compassBannerOverlapPx === 0`, zero Canvas y=46 compass overlap!).
    if (this.renderer && typeof this.renderer.showTacticalAlert === 'function' && !this.renderer._hud6aAlertWrapped) {
      const origAlert = this.renderer.showTacticalAlert.bind(this.renderer);
      const origClear = this.renderer.clearTacticalAlert?.bind(this.renderer);
      this.renderer._hud6aAlertWrapped = true;
      this.renderer.showTacticalAlert = (text, severity = 'danger', durationMs = 2600, opts = {}) => {
        const gs = typeof document !== 'undefined' ? document.getElementById('game-screen') : null;
        if (gs && gs.classList.contains('hud-6a') && this.ui?.showTacticalAlertBanner) {
          this.renderer._tacticalAlert = null;
          this.ui.showTacticalAlertBanner(text, severity, durationMs, opts);
          return;
        }
        return origAlert(text, severity, durationMs, opts);
      };
      this.renderer.clearTacticalAlert = () => {
        if (origClear) origClear();
        this.ui?.hideClickFeedback?.();
      };
    }
    const trackAbilityHover = (el) => {
      if (!el) return;
      el.addEventListener('mouseenter', () => { this._pointerOverAbilityBar = true; });
      el.addEventListener('mouseleave', () => { this._pointerOverAbilityBar = false; });
    };
    trackAbilityHover(document.getElementById('center-ability-bar'));
    trackAbilityHover(document.getElementById('unit-actions'));
    trackAbilityHover(document.getElementById('unit-actions-secondary'));
    window.addEventListener('resize', () => this.renderer?.resize());
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Alt' && !this.uiState.altHeld) {
        this.uiState.altHeld = true;
        if (this.inGame && this.state) this.ui._renderTileTelemetry?.(this.state, this.uiState);
      }
      this._handleKeyDown(e);
    });
    window.addEventListener('keyup', (e) => {
      if (e.key === 'Alt' && this.uiState.altHeld) {
        this.uiState.altHeld = false;
        if (this.inGame && this.state) this.ui._renderTileTelemetry?.(this.state, this.uiState);
      }
      if (e.code === 'KeyQ' || e.code === 'KeyE') {
        this.renderer?.setSquadCamOrbitHold?.(0);
      }
    });
    window.addEventListener('blur', () => {
      this.renderer?.setSquadCamOrbitHold?.(0);
      if (this.uiState.altHeld) {
        this.uiState.altHeld = false;
        if (this.inGame && this.state) this.ui._renderTileTelemetry?.(this.state, this.uiState);
      }
    });
    this._bindLifecyclePauseGuards();

    this.ui.setProgress?.(this.profile);
    if (this.profile.settings?.lang) {
      this.ui.setLanguage(this.profile.settings.lang);
    }
    if (this.profile.settings?.audioMode) {
      soundEngine.setAudioMode(this.profile.settings.audioMode);
      this.ui.setAudioMode(this.profile.settings.audioMode);
    } else if (this.profile.settings?.muted) {
      soundEngine.setAudioMode('off');
      this.ui.setAudioMode('off');
    } else {
      soundEngine.setAudioMode('all');
      this.ui.setAudioMode('all');
    }
    if (typeof window !== 'undefined') {
      window.__gzSound = soundEngine;
    }
    this.ui.setBeginnerMode(this.uiState.beginnerMode);
    const direct = this._readBattleUrl();
    if (direct) {
      // Renderer, localization and the saved profile are ready. Measure the
      // synchronous replay and first full render independently of WebGL boot.
      performance.mark('battle-engine-ready');
      this.startMatch(direct);
    } else {
      this.ui.showTitle();
      soundEngine.setMusicState?.('menu');
    }
    this.ui.completeBootLoadingScreen?.();
    this._startRenderLoop();
    // RC3 VK Play: resend VKWebAppInit postMessage once scene/menu is mounted inside iframe
    vkPlayBridge.notifySceneReady();
  }

  _readBattleUrl() {
    const q = new URLSearchParams(window.location.search);
    const scenarioId = q.get('scenario');
    if (q.get('skipIntro') !== '1' || !q.has('autoTurns') ||
        !Object.hasOwn(SCENARIO_MAP, scenarioId)) return null;
    const integer = (name, lo, hi, fallback) => {
      const raw = q.get(name);
      if (!/^-?\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) return fallback;
      return Math.max(lo, Math.min(hi, Number(raw)));
    };
    return {
      scenarioId, directBattle: true, skipFlyover: true, skipOpsBrief: true, skipSeamless: true,
      rngSeed: integer('seed', -2147483648, 4294967295, 1) >>> 0,
      autoTurns: integer('autoTurns', 0, 18, 0),
      maxTurns: integer('maxTurns', 12, 24, null),
      autoBattleDoctrine: q.get('autoBattle') === '1' ? 'balanced' : null,
      speed: q.get('speed') === '2' ? 2 : 1
    };
  }

  _advanceBattleRounds(s, { autoTurns, maxTurns, ordersPerTeam = Infinity }) {
    if (maxTurns != null) {
      s.scenario = { ...s.scenario, victoryCondition: { ...s.scenario.victoryCondition, maxTurns } };
    }
    // createScenarioBattle has already run the first player upkeep.
    for (let round = 0; round < autoTurns && !s.over; round++) {
      for (const team of ['player', 'enemy']) {
        const player = team === 'player';
        const plan = { difficulty: player ? 'hard' : s.aiDifficulty,
          doctrine: player ? s.autoDoctrine || 'balanced' : 'balanced', allowSatellite: player };
        // Direct battle drills can ration orders to keep small tutorial squads in play.
        for (let n = 0; n < ordersPerTeam && !s.over; n++) {
          const order = AIController.planNextTeamAction(s, team, plan);
          if (!order || !AIController.applyTeamAction(s, team, order)) break;
        }
        if (s.over) break;
        UnitManager.endTeamTurn(s, team);
        CombatSystem.checkVictory(s);
        if (s.over) break;
        if (!player) s.turn++;
        s.activeTeam = player ? 'enemy' : 'player';
        setPhase(s, 0);
        UnitManager.startTeamTurn(s, s.activeTeam);
        CombatSystem.checkVictory(s);
        if (s.over) break;
      }
    }
  }

  _tilePan(gx, gy) {
    if (!this.renderer || gx == null || gy == null) return 0;
    return this.renderer.getTileAudioPan?.(this.state, gx, gy) || 0;
  }

  startMatch(launchConfig) {
    const tStartMatch0 = performance.now();
    const isDemoLaunch = Boolean(launchConfig?.isDemo);
    this._clearDemo3dBurstTimer?.();
    const isMainPlayableLaunch = Boolean(
      !isDemoLaunch &&
      launchConfig?.scenarioId &&
      !String(launchConfig.scenarioId).startsWith('tut_') &&
      !String(launchConfig.scenarioId).startsWith('puzzle_')
    );
    // Stage 2.66 (?v=266a): 3D PiP adapter initializes lazily on first combat shot (zero startup stall or post-start frame spike)
    if (this._demo3dWarmupTimer) {
      clearTimeout(this._demo3dWarmupTimer);
      this._demo3dWarmupTimer = null;
    }
    this.stopRunRecordingIfActive();
    this.stopCinemaDemo();
    this._endTurnInFlight = false;
    this._demoMode = isDemoLaunch;
    this.stopAutoBattle({ keepDoctrine: true });
    this.uiState.squadCamActive = false;
    this.uiState.globalCutawayActive = false;
    this.uiState.buildingCutawayMode = 'auto';
    this.uiState.roofCutMode = 'auto';
    this._lockDarkNightPreset();
    this.uiState.assaultWeaponMode = 'mg';
    this.uiState.weaponSelectActive = false;
    this.uiState.weaponExplicitUid = null;
    this.uiState.weaponExplicitSlot = null;
    this.uiState.hoverWeaponPreview = null;
    this.ui?.clearOffscreenThreats?.();
    this._lastMoveAckAtMs = 0;
    this._lastMoveAck = null;
    this._lastSquadIncomingFireMs = 0;
    soundEngine.setSquadCamFilter(false, true);
    soundEngine.setCanyonAtmosphereAudio(false, 0, 0, true);
    this.ui?.setSquadCamVignette?.(false);
    soundEngine.resumeAudio();
    const resolvedRngSeed = launchConfig.rngSeed ?? ((Date.now() ^ 0x5bd1e995) >>> 0);
    this.lastLaunchConfig = { ...launchConfig, rngSeed: resolvedRngSeed };
    // Reset staff rotation attempts (5/5) for the next battle preparation session!
    this.ui.resetCommanderRerolls?.();

    // Single Source of Truth battle creation — 100% identical to scripts/sim_core_batch.mjs!
    const resolvedCombatDiff = launchConfig.combatDifficulty || this.ui?.briefCombatDifficulty || 'standard';
    const resolvedSecObj = launchConfig.secondaryObjectiveId ?? this.ui?.briefSecondaryObjective ?? null;
    const savedVeterans = isMainPlayableLaunch && !launchConfig.directBattle && !launchConfig?.autoBattleDoctrine
      ? loadVeteranRoster().veterans
      : [];
    const isPolygonLaunch = launchConfig.scenarioId === BAKHMUT_POLYGON_ID;
    this.state = UnitManager.createScenarioBattle({
      scenarioId: isPolygonLaunch ? 'bakhmut' : launchConfig.scenarioId,
      operationDifficulty: launchConfig.directBattle ? undefined : launchConfig.operationDifficulty || 'advantage',
      combatDifficulty: resolvedCombatDiff,
      secondaryObjectiveId: resolvedSecObj,
      veteranRoster: savedVeterans,
      aiDifficulty: launchConfig.difficulty,
      aiDifficultyOverride: launchConfig.difficulty || null,
      enemyArmorTier: launchConfig.enemyArmorTier || null,
      weather: launchConfig.weather,
      playerFaction: launchConfig.playerFaction,
      customSelection: launchConfig.customSelection || null,
      enemySelection: launchConfig.enemySelection || null,
      useFieldBenchDefaults: Boolean(launchConfig.useFieldBenchDefaults),
      commander: launchConfig.commander || null,
      attachments: launchConfig.attachments || {},
      rngSeed: resolvedRngSeed,
      defensePreset: launchConfig.defensePreset || (launchConfig.etalonSeedId ? 'etalon' : 'auto'),
      lang: this.ui.lang
    });
    if (isPolygonLaunch) {
      applyBakhmutPolygonLayout(this.state);
    }
    const initialSceneSeed = this.state.rngSeed;
    if (launchConfig.directBattle) this._advanceBattleRounds(this.state, launchConfig);
    this._assignDemoSquadCallsigns(this.state);
    this._lastSectorClearTurn = -1;
    this._lastRadioEvents = [];
    this._autoBattle.prevPosByUnit = new Map();
    this._autoBattle.prevPrevPosByUnit = new Map();
    this._autoBattle.recentPosByUnit = new Map();
    this._autoBattle.turnStartPos = new Map();
    this._autoBattle.trackedTurn = 0;
    this.uiState.activeEtalonSeed = launchConfig.etalonSeedId || '';
    this.uiState.manualTestPaused = false;
    resetHommHqTurnSlot(this.state);
    this._resetTurnStepTracker();
    this._tabVisitedThisTurn = new Set();
    this._heldUnitIdsThisTurn = new Set();

    this._lastExplicitSelectedUid = null;
    this.uiState.heldUnitIds = this._heldUnitIdsThisTurn;
    this.uiState.spentAmbushUnitIds = new Set();
    this.uiState.repeatActedClickTile = null;
    this._initMatchTactConveyor(launchConfig);
    this._selectTurnStartSquad(this.state);
    const main3dPipOn = this._isMain3dPipEnabled();
    if (main3dPipOn) {
      this._demo3dAudioStats = {
        shotCount: 0,
        impactCount: 0,
        impactExplosionCount: 0,
        directFireExplosionCount: 0,
        lastLaunchUnitId: null,
        lastLaunchAudioKind: 'none',
        lastImpactAudioKind: 'none'
      };
      if (typeof window !== 'undefined') {
        window.__gzDemo3dStatus = {
          ...(window.__gzDemo3dStatus || {}),
          scenarioId: this.state?.scenarioId || 'bakhmut',
          mode: 'selective_4'
        };
      }
      // Lazy init: _ensureDemo3dController(true) is invoked on-demand when a PiP shot plays (lines 6296/6352/6441)
    } else if (this._demo3dCtrl) {
      this._demo3dCtrl.stop();
    }
    this._clearAntiGrailConfirm();
    this._lastSupplyRadioTurn = -99;
    this._lastEnemyTurnRadioTurn = -99;
    radioQueue.reset();
    soundEngine.stopAll();
    this.renderer?.hidePipCam();
    this.renderer?.resetMatchVisuals?.();
    this.renderer?.clearTacticalAlert?.();
    if (this.renderer?.renderer3d) {
      this.renderer.renderer3d._unitMarches?.clear?.();
      if (Array.isArray(this.renderer.renderer3d._fx3d)) this.renderer.renderer3d._fx3d.length = 0;
      if (Array.isArray(this.renderer.renderer3d._blastFlashes)) this.renderer.renderer3d._blastFlashes.length = 0;
      // Stage 2.66 (?v=266a): resetMatchVisuals() above already called renderer3d.resetMatch();
      // avoid destroying & recreating post-processing FBOs on every match start.
    }
    this.ui?.hideClickFeedback?.();
    this.ui?.updateHoverWarning?.(0, 0, '');
    this.ui.hideCombatPreview?.();

    this.uiState.visualHpOverrides?.clear();
    this.uiState.graphicsMode = launchConfig.directBattle ? '3d' : this._savedGfxMode || '3d';
    if (!this._combatJitWarmed) {
      this._combatJitWarmed = true;
      setTimeout(() => {
        try {
          if (!this.state) return;
          const warmS = deserializeState(serializeState(this.state));
          const warmAtk = warmS.units?.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'mor' || u.typeId === 'inf'));
          const warmDef = warmS.units?.find((u) => u && u.alive && u.team === 'enemy');
          if (warmAtk && warmDef) {
            warmDef.x = warmAtk.x;
            warmDef.y = Math.max(0, warmAtk.y - 2);
            warmDef.spotted = true;
            if (warmS.fog?.player?.[warmDef.y]) warmS.fog.player[warmDef.y][warmDef.x] = 0;
            CombatSystem.previewAttack(warmS, warmAtk, warmDef.x, warmDef.y);
            CombatSystem.resolveAttack(warmS, warmAtk, warmDef.x, warmDef.y);
          }
        } catch {}
      }, 24);
    }
    this.uiState.cameraMode = 'optic';
    this.uiState.guideOnDemand = false;
    this.uiState.cinemaDemoActive = isDemoLaunch;
    this.uiState.isDemoMode = isDemoLaunch;
    this.uiState.squadEyeActive = false;
    this.uiState.squadCamActive = false;
    this._resetStreetTacticalState();
    this._initScenarioPois(this.state);
    this._immersionManualOverrideUid = null;
    this._radioDispatchCooldowns = new Map();
    this.clearHqRadioDispatch();
    this.renderer?.setSquadCamAutoExitHandler?.(() => {
      this.uiState.squadCamActive = false;
      this.uiState.inLabyrinthQuarter = false;
      this.uiState.assaultWeaponMode = 'mg';
      this.uiState.weaponSelectActive = false;
    this.uiState.weaponExplicitUid = null;
    this.uiState.weaponExplicitSlot = null;
      this.uiState.spotterAimMode = false;
      this._lastSquadIncomingFireMs = 0;
      soundEngine.setSquadCamFilter(false, false);
      soundEngine.setLabyrinthAmbient(false, false);
      soundEngine.setCanyonAtmosphereAudio(false, 0, 0, false);
      this.ui?.clearSquadCamHitVignette?.();
      this.ui?.clearSquadCamFocusPulse?.();
      this.ui?.setSquadCamVignette?.(false, false);
      this.clearHqRadioDispatch();
      this._purgeDeadUnitSelectionAndHover();
      if (this.state) this.ui.updateHud(this.state, this.uiState);
    });
    if (this._radioBannerTimer) {
      clearTimeout(this._radioBannerTimer);
      this._radioBannerTimer = null;
    }
    if (typeof document !== 'undefined') {
      const rBox = document.getElementById('radio-comms-banner');
      if (rBox) {
        rBox.classList.add('hidden');
        rBox.style.bottom = '';
      }
      const rTx = document.getElementById('radio-comms-text');
      if (rTx) rTx.textContent = '';
    }
    if (this.state.scenario?.isTutorial) {
      // Fix 1: Always force-enable Advisor & Simple UI when starting any Tutorial Lesson!
      this.uiState.beginnerMode = true;
      this.uiState.guideEnabled = true;
      this.ui.setBeginnerMode(true);
    }

    this.inGame = true;
    this.aiRunning = false;
    this.uiState.aiRunning = false;
    this._demo3dCtrl?.stop?.();
    if (this._demo3dAutoCloseTimer) {
      clearTimeout(this._demo3dAutoCloseTimer);
      this._demo3dAutoCloseTimer = null;
    }
    this.uiState.holdTerrain = null;
    this._matchSession = (this._matchSession || 0) + 1;
    this.uiState.hoverPath = null;
    this.uiState.hoverSafety = null;
    this.uiState.hoveredEnemy = null;
    this.uiState.combatLog = [];
    this.uiState.hasLastStrike = false;
    this._battleGuideShownThisMatch = false;
    this._matchStartRadioPlayed = false;
    this._pendingMatchStartRadio = false;
    this._resetTurnStepTracker();
    this.ui.hideBattleGuide?.();
    this._clearUndo('undo.blocked_empty');
    this._lastStrikeReplay = null;
    this._turnHistory = [];
    this._unitBreachStats = new Map();
    this._recordTurnSnapshot();
    this.uiState.priorityTarget = null;
    this.uiState.relationships = null;
    this.uiState.activeIntelContact = null;
    this.ui.hideIntelPopover();

    this._cleanupFlyoverUi();
    this._cancelAutoCycleTimer();
    this.renderer?.cancelPreBattleFlyover?.();
    this.ui?._clearTurnPhaseBanner?.(true);
    if (typeof document !== 'undefined') {
      document.getElementById('turn-summary')?.classList.add('hidden');
    }

    // Capture live Frostpunk panorama camera pose BEFORE dissolving title screen for zero-cut handoff!
    // RC4.3: Tutorials open immediately on crisp normal tactical zoom with ZERO diorama sweep/drift.
    const fromTitle = !document.getElementById('title-screen')?.classList.contains('hidden');
    const isTutorialMatch = Boolean(this.state.scenario?.isTutorial);
    const handoffPose = (fromTitle && !launchConfig?.skipSeamless && !isTutorialMatch)
      ? titleDiorama3d.getCameraPose?.()
      : null;

    this.ui.showGameScreen({ seamless: Boolean(fromTitle && !launchConfig?.skipSeamless && !isTutorialMatch) });
    this.renderer.resize();
    this.renderer.zoom = 1.12;
    this.centerOnPlayerArmy(true);
    this.uiState.tilt3dPreset = 'std';
    if (this.state.scenarioId === 'free_battle' && this.renderer?.renderer3d?.camera) {
      this.renderer.renderer3d.camera.userCameraDistance = null;
    }
    if (handoffPose && this.uiState.graphicsMode === '3d') {
      // Seamless Frostpunk 0.7s camera lift: start from exact diorama pose & smoothly rise into full open front overview!
      this.renderer.adoptCamera3DPose(handoffPose);
      this.renderer.alignCamera3DToFullOverview(this.state, false);
      this.renderer?.renderer3d?.applyScenarioInitialOverviewPose?.(this.state, false);
    } else {
      this.renderer.alignCamera3DToFullOverview(this.state, true);
      this.renderer?.renderer3d?.applyScenarioInitialOverviewPose?.(this.state, true);
    }
    if (isTutorialMatch && this.uiState.graphicsMode === '3d' && this.renderer?.renderer3d?.camera) {
      const cam = this.renderer.renderer3d.camera;
      const tutDist = 29.0;
      cam.setUserCameraDistance?.(tutDist);
      const cx = ((this.state.width || 12) - 1) * 0.5;
      const cy = ((this.state.height || 10) - 1) * 0.5 + 0.5;
      cam.centerOnTile(cx, cy, 0.3, true);
      cam.snapToGoal(this.renderer.viewW || 866, this.renderer.viewH || 676);
    }
    if (!launchConfig.directBattle) this._initTurn1Onboarding(launchConfig);
    this.uiState.directBattle = this.uiState.hydratingBattle = Boolean(launchConfig.directBattle);
    this._recomputeHighlights();
    if (launchConfig?.initialCutaway === true) {
      this.toggleGlobalBuildingCutaway(true);
    }
    if (launchConfig?.initialCameraMode === 'squad' && !this.uiState.squadCamActive) {
      this.toggleSquadCam();
    }
    this.ui.updateHud(this.state, this.uiState);
    if (this.uiState.graphicsMode === '3d') {
      const scene = this.renderer?.renderer3d;
      if (scene) scene._initialSceneSeed = initialSceneSeed;
      scene?._ensureTerrainBuffers?.(this.state);
      if (launchConfig.autoTurns > 0) scene?.hydrateBattle?.(this.state);
    }
    const matchWeather = this.state.weather || 'clear';
    const matchSess = this._matchSession;
    setTimeout(() => {
      if (!this.inGame || this._matchSession !== matchSess) return;
      this._autosaveActiveMatch();
      soundEngine.startAmbient(matchWeather);
      soundEngine.setMusicState?.('combat');
    }, 80);
    if (this.renderer?.renderer3d) {
      this.renderer.renderer3d._perfStartup = this.renderer.renderer3d._perfStartup || {};
      this.renderer.renderer3d._perfStartup.startMatchSyncMs = +(performance.now() - tStartMatch0).toFixed(1);
    }

    // Auto-start slow cinematic Pre-Battle "Who's Who" Flyover in Campaign, Free Battle & Dev Auto-Battle!
    const wantAutoBattle = Boolean(launchConfig?.autoBattleDoctrine);
    if (wantAutoBattle) {
      const doc = getAutoBattleDoctrine(launchConfig.autoBattleDoctrine);
      this._autoBattle.doctrineId = doc.id;
      this._autoBattle.cycleAll = Boolean(launchConfig.autoBattleCycleAll);
      this._autoBattle.paused = false;
      this._syncAutoBattleUiState();
    }

    const wantOpsBrief =
      !launchConfig?.skipOpsBrief &&
      !wantAutoBattle &&
      !isDemoLaunch &&
      !this.state.scenario?.isTutorial &&
      !this.state.scenario?.isPuzzle &&
      this.state.scenarioId !== 'training_ground';
    this._pendingOpsBriefAfterFlyover = false;

    const urlParams = typeof window !== 'undefined' && window.location?.search
      ? new URLSearchParams(window.location.search)
      : null;
    const skipIntroByEnv = Boolean(
      (typeof window !== 'undefined' && window.__skipIntroFlyover === true) ||
      (urlParams && (
        urlParams.get('skipIntro') === '1' ||
        urlParams.get('skipIntro') === 'true' ||
        urlParams.get('skipFlyover') === '1'
      ))
    );

    const shouldFlyover =
      !launchConfig?.skipFlyover &&
      (!skipIntroByEnv || launchConfig?.forceFlyover) &&
      !isDemoLaunch &&
      !this.state.scenario?.isPuzzle &&
      !this.state.scenario?.isTutorial &&
      this.uiState.graphicsMode === '3d' &&
      Boolean(this.renderer?.renderer3d?.available) &&
      this.uiState.flyoverEnabled !== false;

    if (shouldFlyover) {
      this.renderer.resize();
      const flyDur = 2.6;
      const started = this.renderer.startPreBattleFlyover(this.state, {
        durationSec: flyDur,
        onFinalPhase: () => {
          if (!this.inGame || !this.state) return;
          this.ui.updateHud(this.state, this.uiState);
        },
        onSwap: () => this._onFlyoverSwapToBattle(),
        onComplete: (skipped) => this._onFlyoverComplete(skipped)
      });
      if (started) {
        this.ui.updateHud(this.state, this.uiState);
        this.renderer?.render?.(this.state, this.uiState);
        if (wantAutoBattle) {
          this._autoBattle.pendingAfterFlyover = true;
          this._autoBattle.active = true;
          this._syncAutoBattleUiState();
        }
        this._pendingOpsBriefAfterFlyover = Boolean(wantOpsBrief && !wantAutoBattle);
        this.ui.hideOpsBriefing?.();
        return;
      }
      this._cleanupFlyoverUi();
      this.renderer.resize();
      this.renderer.alignCamera3DToFullOverview(this.state, true);
      this.renderer?.renderer3d?.applyScenarioInitialOverviewPose?.(this.state, true);
    }

    // Ensure Turn 1 HUD banner [ ХОД 1 • СЕКТОР С-4 ] triggers immediately when flyover is bypassed
    this.ui.updateHud(this.state, this.uiState);

    if (this.state.scenarioId !== 'training_ground' && !wantAutoBattle && !launchConfig.directBattle) {
      this.ui.announcePhase(this.state);
    }
    if (!wantAutoBattle && !wantOpsBrief && !launchConfig.directBattle) soundEngine.playAdvisorPtt();
    if (wantOpsBrief) {
      this._pendingMatchStartRadio = true;
    } else if (!launchConfig.directBattle) {
      this._playMatchStartRadio();
    }
    // Focus camera squarely on the starting Turn 1 squad (except tutorials, Steppe Breakthrough,
    // and Maximum Difficulty `minority`, which keep full player-formation overview so 100% of player troops fit in viewport!)
    const startLead = getSelectedUnit(this.state);
    const keepFullArmyOverview =
      this.state.scenarioId === 'free_battle' ||
      this.state.scenarioId === 'bakhmut' ||
      this.state.operationDifficulty === 'minority';
    if (keepFullArmyOverview && this.uiState.graphicsMode === '3d') {
      this.renderer?.alignCamera3DToFullOverview?.(this.state, true);
      if (launchConfig.directBattle) this.renderer.renderer3d?.clearOverviewFollowUnit?.();
      else this.renderer?.renderer3d?.applyScenarioInitialOverviewPose?.(this.state, true);
    } else if (startLead && !this.state.scenario?.isTutorial) {
      this.panToUnitWithRadius(startLead, [], true);
    }
    // RC4.1 Instant Frame-1 Render: snap 3D camera & render immediately so all visible 2D unit badges appear with ZERO delay!
    if (this.uiState.graphicsMode === '3d' && this.renderer?.renderer3d?.camera) {
      this.renderer.renderer3d.camera.snapToGoal(this.renderer.viewW || 866, this.renderer.viewH || 676);
    }
    this.renderer?.render?.(this.state, this.uiState);
    if (wantOpsBrief) {
      this.ui.showOpsBriefing?.(this.state);
    } else {
      this.ui.hideOpsBriefing?.();
    }
    if (launchConfig.directBattle) performance.mark('battle-hydrated');
    this.uiState.hydratingBattle = false;
    if (this.state.over) return this._finishMatch();
    if (wantAutoBattle) {
      if (launchConfig.directBattle) this.setAutoBattleSpeed(launchConfig.speed);
      this._beginAutoBattleLoop();
    }
  }

  _resetTurnStepTracker() {
    this.uiState.turnStepTracker = {
      reconDone: false,
      coverDone: false,
      strikeDone: false,
      supplyDone: false
    };
  }

  _markTurnStep(stepName) {
    if (!this.uiState.turnStepTracker) this._resetTurnStepTracker();
    if (stepName === 'recon') this.uiState.turnStepTracker.reconDone = true;
    else if (stepName === 'cover') this.uiState.turnStepTracker.coverDone = true;
    else if (stepName === 'strike') this.uiState.turnStepTracker.strikeDone = true;
    else if (stepName === 'supply') this.uiState.turnStepTracker.supplyDone = true;
  }

  openBattleBriefingGuide() {
    // Stage 2.47 (?v=247a): Legacy tutorial / battle guide modal permanently disabled.
    return false;
  }

  handleTurnSequenceStepClick(step) {
    if (!step || !this.state || !this.inGame || this.state.activeTeam !== 'player' || this.state.over) return;
    if (step.hqActionId) {
      this.toggleHqMode(step.hqActionId);
      return;
    }
    if (step.targetUnitId != null) {
      const u = getUnitById(this.state, step.targetUnitId);
      if (u && u.alive && u.team === 'player') {
        this.selectUnitById(u.uid);
        if (this.state.scenarioId !== 'bakhmut' || this.isSquadCamActive()) {
          this.renderer?.glideTo(this.state, u.x, u.y, 260);
        }
        return;
      }
    }
    if (step.id === 'recon' && this._canUseHq?.('hq_satellite')) {
      this.toggleHqMode('hq_satellite');
    }
  }

  _cleanupFlyoverUi() {
    if (typeof document === 'undefined') return;
    document.getElementById('game-screen')?.classList.remove('flyover-active');
    document.getElementById('btn-skip-flyover')?.classList.add('hidden');
  }

  _onFlyoverSwapToBattle() {
    this._cleanupFlyoverUi();
    if (!this.inGame || !this.state || !this.renderer) return;
    this.renderer.resize();
    this.uiState.tilt3dPreset = 'std';
    // Select Recon UAV first on Turn 1 & smoothly center camera directly on it between sidebars!
    this._selectTurnStartSquad(this.state);
    this.renderer.alignCamera3DToFullOverview(this.state, true);
    this.renderer?.renderer3d?.applyScenarioInitialOverviewPose?.(this.state, true);
    const lead = getSelectedUnit(this.state);
    if (lead && this.state.scenarioId !== 'free_battle' && this.state.scenarioId !== 'bakhmut' && this.state.operationDifficulty !== 'minority') {
      this.panToUnitWithRadius(lead, [], false);
    }
    this._recomputeHighlights();
    this.ui.updateHud(this.state, this.uiState);
  }

  _onFlyoverComplete(skipped = false) {
    this._cleanupFlyoverUi();
    if (!this.inGame || !this.state) return;
    // Lock Overview camera dead-still at exact landing pose (hoverEyeDrift === 0)
    if (this.uiState.graphicsMode === '3d' && this.renderer?.renderer3d) {
      if (this.state.scenarioId === 'bakhmut') {
        this.renderer.renderer3d.applyScenarioInitialOverviewPose(this.state, true);
      } else {
        this.renderer.alignCamera3DToFullOverview(this.state, true);
      }
      this.renderer.renderer3d.camera?.snapToGoal?.(this.renderer.viewW || 1920, this.renderer.viewH || 1080);
    }
    const autoPending = Boolean(this._autoBattle?.pendingAfterFlyover);
    const showOpsAfter = Boolean(this._pendingOpsBriefAfterFlyover && !autoPending && !this._autoBattle?.active && !skipped);
    this._pendingOpsBriefAfterFlyover = false;
    this.ui.updateHud(this.state, this.uiState);
    if (!autoPending && !this._autoBattle?.active) {
      soundEngine.playAdvisorPtt();
      this.ui.announcePhase(this.state);
    }
    if (showOpsAfter) {
      this._pendingMatchStartRadio = true;
    } else {
      this._playMatchStartRadio();
    }
    const lead = getSelectedUnit(this.state);
    if (lead && this.state.scenarioId !== 'bakhmut') {
      this.panToUnitWithRadius(lead, [], false);
    }
    if (showOpsAfter) {
      this.ui.showOpsBriefing?.(this.state);
    }
    if (autoPending) {
      this._autoBattle.pendingAfterFlyover = false;
      this._beginAutoBattleLoop();
    }
  }

  skipPreBattleFlyover() {
    if (!this.renderer?.isPreBattleFlyoverActive?.()) {
      this._cleanupFlyoverUi();
      return;
    }
    this.renderer.skipPreBattleFlyover();
  }

  toggleFlyover() {
    this.uiState.flyoverEnabled = this.uiState.flyoverEnabled !== true;
    this.uiState.introCamera = this.uiState.flyoverEnabled;
    this.profile = updateSavedSettings({
      flyoverEnabled: this.uiState.flyoverEnabled,
      introCamera: this.uiState.introCamera
    });
    soundEngine.playRadioClick();
    if (this.state) this.ui.updateHud(this.state, this.uiState);
  }

  cycleBuildingCutawayMode() {
    const order = ['auto', 'always_low', 'full'];
    const cur = this.uiState.buildingCutawayMode || 'auto';
    const next = order[(order.indexOf(cur) + 1) % order.length];
    this.uiState.buildingCutawayMode = next;
    this.uiState.roofCutMode = next;
    this.uiState.globalCutawayActive = next === 'always_low';
    this.profile = updateSavedSettings({ buildingCutawayMode: next });
    soundEngine.playUiClick();
    if (this.state) this.ui.updateHud(this.state, this.uiState);
    return next;
  }

  toggleGlobalBuildingCutaway(forceVal = null) {
    const cur = Boolean(
      this.uiState.globalCutawayActive ||
      this.uiState.buildingCutawayMode === 'always_low' ||
      this.uiState.roofCutMode === 'always_low'
    );
    const nextOn = typeof forceVal === 'boolean' ? forceVal : !cur;
    const nextMode = nextOn ? 'always_low' : 'auto';
    this.uiState.globalCutawayActive = nextOn;
    this.uiState.buildingCutawayMode = nextMode;
    this.uiState.roofCutMode = nextMode;
    if (this.renderer?.renderer3d) {
      this.renderer.renderer3d._overlaySig = '';
    }
    soundEngine.playUiClick();
    if (this.state) {
      this.ui?.invalidateHud6aCache?.();
      this.ui.updateHud(this.state, this.uiState);
    }
    return nextOn;
  }

  _syncSettingsModalState() {
    this.ui.syncSettingsModal?.(this.ui._lastGfxMode || this.uiState.graphicsMode || '3d', this.uiState.moveCamMode || 'mini_film', {
      animSpeed: this.uiState.animSpeed || 1,
      autoCycleUnit: this.uiState.autoCycleUnit !== false,
      smartHqAuto: this.uiState.smartHqAuto !== false,
      guideEnabled: this.uiState.guideEnabled !== false,
      masterVol: soundEngine.masterVolume ?? 0.85,
      radioVol: soundEngine.radioVolume ?? 0.90
    });
  }

  setAnimSpeed(spd) {
    const val = spd === 1.5 || spd === 2 ? spd : 1;
    this.uiState.animSpeed = val;
    this.profile = updateSavedSettings({ animSpeed: val });
    soundEngine.playRadioClick();
    if (this.state) this.ui.updateHud(this.state, this.uiState);
    this._syncSettingsModalState();
  }

  toggleAutoCycle() {
    this.uiState.autoCycleUnit = this.uiState.autoCycleUnit === false;
    this.profile = updateSavedSettings({ autoCycleUnit: this.uiState.autoCycleUnit });
    soundEngine.playRadioClick();
    if (!this.uiState.autoCycleUnit) this._cancelAutoCycleTimer();
    if (this.state) this.ui.updateHud(this.state, this.uiState);
    this._syncSettingsModalState();
  }

  toggleDuelCam() {
    this.uiState.duelCamEnabled = !this.uiState.duelCamEnabled;
    this.profile = updateSavedSettings({
      duelCamV2Enabled: this.uiState.duelCamEnabled,
      duelCamEnabled: this.uiState.duelCamEnabled
    });
    soundEngine.playRadioClick();
    if (!this.uiState.duelCamEnabled) this.renderer?.skipDuelCam?.();
    if (this.state) this.ui.updateHud(this.state, this.uiState);
  }

  setMoveCamMode(mode) {
    if (mode !== 'mini_film' && mode !== 'assault_only' && mode !== 'hq') return;
    this.uiState.moveCamMode = mode;
    this.profile = updateSavedSettings({ moveCamMode: mode });
    soundEngine.playRadioClick();
    if (mode === 'hq') this.renderer?.skipStoryMoveCam?.();
    if (this.state) this.ui.updateHud(this.state, this.uiState);
  }

  cycleMoveCamMode() {
    const order = ['mini_film', 'assault_only', 'hq'];
    const cur = this.uiState.moveCamMode || 'mini_film';
    const next = order[(order.indexOf(cur) + 1) % order.length];
    this.setMoveCamMode(next);
  }

  _capturePreStrikeTarget(defender, tx, ty) {
    if (!this.state) return null;
    const u = defender || getUnitAt(this.state, tx, ty);
    const tile = getTile(this.state, tx, ty);
    if (!u) {
      if (tile && (tile.type === 'building' || tile.type === 'urban_block' || tile.type === 'ruins' || tile.type === 'bunker' || tile.type === 'bridge')) {
        return {
          uid: null,
          typeId: 'for',
          faction: 'red',
          team: 'enemy',
          x: tx,
          y: ty,
          yaw: 0,
          sectors: [0, 0, 0, 0],
          isGarrisonTile: true,
          isStructureOnly: true
        };
      }
      return null;
    }
    const prevRec = damageTracker.getRecord(u);
    const liveOri = this.renderer?.renderer3d?.getUnitOrientation?.(u.uid);
    const fallbackYaw = u.team === 'player' ? Math.PI * 0.5 : -Math.PI * 0.5;
    return {
      uid: u.uid,
      typeId: u.typeId,
      faction: u.faction || (u.team === 'player' ? 'blue' : 'red'),
      team: u.team,
      x: u.x,
      y: u.y,
      yaw: liveOri?.hullYaw ?? u.facingYaw ?? fallbackYaw,
      hp: u.hp,
      wasVisible: u.team === 'player' || visibleToPlayer(this.state, u),
      ewZone: u.ewActive && this.state.ewZones?.find(z => z.active && z.unitUid === u.uid),
      sectors: prevRec?.sectors ? [...prevRec.sectors] : [0, 0, 0, 0],
      isGarrisonTile: Boolean(tile && (tile.type === 'building' || tile.type === 'urban_block' || tile.type === 'ruins'))
    };
  }

  _capturePreStrikeArea(tx, ty, radius = 1) {
    if (!this.state || tx == null || ty == null) return [];
    const r = Math.max(0, radius || 0);
    const out = [];
    for (const u of this.state.units || []) {
      if (!u || !u.alive || u.embarkedInId != null) continue;
      if (Math.abs(u.x - tx) <= r && Math.abs(u.y - ty) <= r) {
        const snap = this._capturePreStrikeTarget(u, u.x, u.y);
        if (snap) out.push(snap);
      }
    }
    return out;
  }

  _registerAreaPreStrikeGhosts(snaps, res, delayMs = 560, opts = null) {
    if (!Array.isArray(snaps) || !snaps.length || !this.renderer) return;
    const killedIds = new Set(Array.isArray(res?.killedIds) ? res.killedIds : []);
    for (const ev of res?.events || []) {
      if (ev && ev.type === 'damage' && ev.killed && (ev.targetId != null || ev.uid != null)) {
        killedIds.add(ev.targetId ?? ev.uid);
      }
    }
    for (const snap of snaps) {
      const liveU = snap.uid != null ? getUnitById(this.state, snap.uid) : null;
      const killed = killedIds.has(snap.uid) || Boolean(liveU && (!liveU.alive || liveU.hp <= 0));
      this.renderer.registerPreStrikeTarget({ ...snap, killed }, delayMs, opts);
    }
  }

  _triggerDuelOrSnapshot(attacker, snap, res, tx, ty, opts = {}) {
    if (!this.renderer || !attacker || !this.state || !snap) return;
    const killed = Boolean(
      res?.killed ||
      (snap.uid != null && (() => { const lu = getUnitById(this.state, snap.uid); return Boolean(lu && (!lu.alive || (lu.hp || 0) <= 0)); })()) ||
      (res?.events || []).some((e) => e && e.type === 'damage' && e.killed)
    );
    const fullSnap = { ...snap, killed };
    const is3d = this.uiState.graphicsMode === '3d';
    const fpvActive = Boolean(this.renderer.renderer3d?.isFpvCamActive?.());
    const blockSecondary = Boolean(this._autoBattle?.active) || Boolean(opts?.suppressDuelCam) || shouldBlockSecondaryStrikeCam(attacker, {
      fpvCamActive: fpvActive,
      handledByInWorldFpv: Boolean(opts?.handledByInWorldFpv)
    });
    if (is3d && !blockSecondary && this.uiState.duelCamEnabled === true && attacker.team === 'player') {
      const triggered = this.renderer.triggerActionDuelCam(this.state, attacker, fullSnap, { killed });
      if (triggered) return;
    }
    // Always preserve live 3D enemy model until exact projectile detonation millisecond (ZERO empty-tile hits!)
    const aDef = getUnitType(attacker.typeId);
    const delayMs = Number.isFinite(opts?.preStrikeDelayMs)
      ? opts.preStrikeDelayMs
      : (fpvActive ? 2100 : (aDef?.aoe || 0) > 0 ? 540 : 420);
    this.renderer.registerPreStrikeTarget(fullSnap, delayMs, {
      suppressExplosion: Boolean(opts?.suppressExplosion)
    });
  }

  _cancelAutoCycleTimer() {
    if (this._autoCycleTimer) {
      clearTimeout(this._autoCycleTimer);
      this._autoCycleTimer = null;
    }
    this._pendingAutoAdvance = null;
  }

  _isPointerOverEnemyTile() {
    const s = this.state;
    const hov = s?.hoverTile;
    if (!s || !hov) return false;
    const hu = getUnitAt(s, hov.x, hov.y);
    if (!hu || !hu.alive || hu.team === 'player') return false;
    const fogged = s.fog?.player?.[hu.y]?.[hu.x] === 1;
    return Boolean(hu.spotted || (!fogged && hu.concealedFor?.player !== true));
  }

  _isConveyor5Active(s = this.state) {
    return Boolean(
      s &&
      !s.over &&
      !this._cinemaDemo?.active &&
      this._tactState?.enabled &&
      this._tactState.mode !== 'free'
    );
  }

  _unitHasUsefulActionLeft(s, u) {
    if (!s || !u) return false;
    return hasMeaningfulActions(u, s, {
      ...this.uiState,
      heldUnitIds: this._heldUnitIdsThisTurn,
      tactState: this._tactState
    });
  }

  _getActionableSquadsForTact(s, tactNum) {
    if (!s) return [];
    if (this._autoBattle?.active) {
      const allReady = this._getActionablePlayerSquads(s);
      return allReady.filter(
        (u) =>
          getEffectiveUnitTact(u, this._tactState?.ambushWaitIds) === tactNum &&
          !(tactNum === 2 && u.acted && (u.ap || 0) <= 1)
      );
    }
    this._autoCloseDeadEndUnits(s);
    const ctx = {
      ...this.uiState,
      heldUnitIds: this._heldUnitIdsThisTurn,
      tactState: this._tactState
    };
    const pool = getAliveUnits(s, 'player').filter((u) => {
      if (!u || !u.alive || u.embarkedInId != null) return false;
      const def = getUnitType(u.typeId);
      if (!def || def.staticObj || u.typeId === 'supply_truck') return false;
      if (this._heldUnitIdsThisTurn?.has(u.uid)) return false;
      if (getEffectiveUnitTact(u, this._tactState?.ambushWaitIds) !== tactNum) return false;
      if (tactNum === 1 && (u.typeId === 'rec' || u.typeId === 'uav')) {
        if (this._isSkippingReconDrone(s, u)) return false;
        if (isReconDroneDoneForPrimary(s, u)) return false;
        if (this._tactState?.tact1Exited && Number(this._tactState?.currentTact) !== 1) return false;
      }
      if (tactNum === 2 && u.acted && (u.ap || 0) <= 1) return false;
      return hasMeaningfulActions(s, u, ctx);
    });
    return sortSquadsByTacticalPriority(pool);
  }

  _getConveyorTactScanOrder(curTact) {
    const cur = Math.max(1, Math.min(4, Number(curTact) || 1));
    if (this._autoBattle?.active) {
      const seq = [];
      for (let n = cur + 1; n <= 4; n++) seq.push(n);
      return seq;
    }
    // Step 7.2 Human player progression:
    // From Tact 1 (Recon) -> [3, 2, 4]. Once Tact 1 is left, auto-queue NEVER loops back to Tact 1!
    if (cur === 1) return [3, 2, 4];
    if (cur === 3) return [2, 4];
    if (cur === 2) return [4, 3];
    return [3, 2];
  }

  _getAllConveyorActionableSquads(s) {
    if (!s) return [];
    const order = this._autoBattle?.active ? [1, 2, 3, 4] : [1, 3, 2, 4];
    const combined = [];
    const seen = new Set();
    for (let i = 0; i < order.length; i++) {
      const pool = this._getActionableSquadsForTact(s, order[i]);
      for (let j = 0; j < pool.length; j++) {
        const u = pool[j];
        if (!seen.has(u.uid)) {
          seen.add(u.uid);
          combined.push(u);
        }
      }
    }
    return combined;
  }

  _presentSmoke(u, result, observation = null) {
    if (!u || !result?.ok) return;
    const s = this.state;
    const role = t(s.lang, getCallsignKeyForType(u.typeId));
    const callsign = (u.team === 'player' && this.ui?._sqcamCallsignMap?.get(u.uid)) ||
      (u.callsignKey ? this._formatUnitCallsign(u, s.lang) : role);
    const cue = describeSmoke(s, u, result, callsign, role, observation);
    if (!cue) return;
    const fts = this.renderer?.floatingTexts;
    if (Array.isArray(fts) && fts.length) {
      for (let i = fts.length - 1; i >= 0; i--) {
        const ft = fts[i];
        const fx = ft?.x ?? ft?.gx, fy = ft?.y ?? ft?.gy;
        const onDeployer = (fx === u.x && fy === u.y) ||
          (cue.fromTile && fx === cue.fromTile.x && fy === cue.fromTile.y);
        if (ft && onDeployer && ft.kind !== 'damage_hp' && ft.kind !== 'ambush_intercept') {
          fts.splice(i, 1);
        }
      }
    }
    this.renderer?.renderer3d?.launchSmoke(s, cue);
    this._pushCombatLog({ kind: 'smoke', text: cue.label });
    if (u.team !== 'player' || this._autoBattle?.active) {
      this.ui?.showSmokeStatus(s, this.uiState, cue.status);
    }
    const pan = this._tilePan(cue.target.x, cue.target.y);
    this.renderer?.scheduleMatchAudio?.(cue.impactMs, () => soundEngine.playExplosion(0.55, { pan }));
  }

  holdCurrentUnitPosition(unitId = null) {
    const s = this.state;
    if (!s || s.over || s.activeTeam !== 'player' || this.aiRunning) return false;
    const u = unitId != null ? getUnitById(s, unitId) : getSelectedUnit(s);
    if (!u || !u.alive || u.team !== 'player') return false;
    const def = getUnitType(u.typeId);
    if (!def || def.staticObj) return false;

    const isHumanManualOrder = Boolean(!this._autoBattleActive && !this._autoBattle?.active && !this.aiRunning && s.activeTeam === 'player');
    const isAlreadyDefending = Boolean(
      this._heldUnitIdsThisTurn?.has?.(u.uid) ||
      (u.entrenched && (u.ap || 0) <= 0)
    );
    const activeScUid = this.renderer?.renderer3d?._squadCam?.unitId ?? this.uiState.squadCamUnitId;
    const inSquadCamForUnit = Boolean(this.isSquadCamActive() && activeScUid === u.uid);
    if (inSquadCamForUnit) {
      this.uiState.squadCamUnitId = u.uid;
    }

    if (isAlreadyDefending) {
      if (isHumanManualOrder) {
        const lang = s.lang || 'ru';
        soundEngine.playAlert('warn');
        this.ui?.pulseBlockedFeedback?.('hud6a-tact-defend', u.uid);
        this.ui?.showClickFeedback?.(null, null, t(lang, 'hud6a.already_defending_toast'), '', 'warn', 2400, { anchor: 'dock' });
      }
      return false;
    }

    if (!UnitManager.canUnitActivateDefend(s, u)) {
      if (isHumanManualOrder) {
        const lang = s.lang || 'ru';
        const curAp = Math.max(0, Math.floor((u.ap || 0) + 1e-6));
        const maxAp = Math.max(1, Math.round(u.maxMoveAp || def?.maxMoveAp || u.maxAp || def?.ap || 3));
        soundEngine.playAlert('warn');
        this.ui?.pulseBlockedFeedback?.('hud6a-tact-defend', u.uid);
        let msg;
        if (curAp <= 0) {
          msg = t(lang, 'hud6a.no_ap_exact_toast', { max: maxAp });
        } else if (curAp < 1) {
          msg = t(lang, 'hud6a.not_enough_ap_exact_toast', { ap: curAp, max: maxAp });
        } else if (u.typeId === 'ew' || u.typeId === 'rer_station') {
          msg = t(lang, 'hud6a.ew_passive_toast');
        } else {
          msg = t(lang, 'hud6a.no_ap_defend_toast');
        }
        this.ui?.showClickFeedback?.(null, null, msg, '', 'warn', 2400, { anchor: 'dock' });
      }
      return false;
    }
    if (s.pendingCombat) {
      s.pendingCombat = null;
      this.ui.hideCombatPreview?.();
    }
    this.uiState.spotterAimMode = false;
    if (this._isConveyor5Active(s) && !canUnitActInTact(s, u, this._tactState)) {
      const targetTact = getEffectiveUnitTact(u, this._tactState?.ambushWaitIds);
      if (targetTact >= 1 && targetTact <= 4) {
        if (this._tactState.currentTact === 1 && targetTact !== 1) this._tactState.tact1Exited = true;
        this._tactState.currentTact = targetTact;
      }
    }

    this._cancelAutoCycleTimer();
    if (this.isSquadCamActive() && !inSquadCamForUnit) this.renderer?.resetSquadCamOrbit?.();
    const isBotDrivenDefend = Boolean(this._autoBattleActive || this._autoBattle?.active || this.aiRunning || s.activeTeam !== 'player');
    if (s.scenarioId !== 'bakhmut' && !isBotDrivenDefend) {
      this.renderer?.spawnSquadCallout?.(u.x, u.y, t(s.lang || 'ru', 'callout.overwatch'), 'overwatch', 1450);
    }
    const recPreviewBeforeHold = UnitManager.previewIdleRecovery?.(u, s);
    if (!this._heldUnitIdsThisTurn) this._heldUnitIdsThisTurn = new Set();
    this._heldUnitIdsThisTurn.add(u.uid);
    UnitManager.executeDefend(s, u);
    const r3dDef = this.renderer?.renderer3d;
    if (r3dDef) {
      // Stage 3.6: Orient Defend (F) STRICTLY along current SquadCam gaze direction (CARDINAL_YAWS[cardinalIdx & 3])!
      // Note: src/core/ `u.entrenched` is omnidirectional without a facing argument (src/core/ untouched);
      // visual squad orientation, sandbag parapet & UI defend-facing vector sync strictly to camera gaze.
      const CARDINAL_YAWS_DEF = [0, Math.PI * 0.5, Math.PI, -Math.PI * 0.5];
      let defendYaw = r3dDef._unitFacingYaw?.has?.(u.uid) ? r3dDef._unitFacingYaw.get(u.uid) : (Math.PI * 0.5);
      if (this.isSquadCamActive() && r3dDef._squadCam && r3dDef._squadCam.phase !== 'exiting') {
        const scDef = r3dDef._squadCam;
        const cIdx = Number.isInteger(scDef.cardinalIdx)
          ? ((scDef.cardinalIdx % 4) + 4) % 4
          : (((Math.round((Number(scDef.curForwardYaw) || (Math.PI * 0.5)) / (Math.PI * 0.5)) % 4) + 4) % 4);
        defendYaw = CARDINAL_YAWS_DEF[cIdx];
      } else if (r3dDef.camera && Number.isFinite(r3dDef.camera.yaw)) {
        // Overview mode: align facing with camera forward horizontal vector (-sin(camYaw), -cos(camYaw))
        const cy = r3dDef.camera.yaw;
        defendYaw = Math.atan2(Math.cos(cy), -Math.sin(cy));
      }
      r3dDef._unitFacingYaw?.set?.(u.uid, defendYaw);
      r3dDef._unitPostMoveYawLock?.set?.(u.uid, defendYaw);
      r3dDef.setSquadVisualFacing?.(u.uid, defendYaw, true);
      r3dDef._lastDefendFacingYaw = defendYaw;
      this.uiState.lastDefendFacingYaw = defendYaw;
      this.uiState.lastDefendUnitId = u.uid;
      r3dDef._unitAimYaw?.delete?.(u.uid);
      r3dDef._overlaySig = '';
      // Grounded 300ms defensive crouch-in animation (fromX=null -> ZERO SquadCam anchor drift or angle jerk!)
      r3dDef.triggerUnitActionAnim?.(u.uid, 'defend', null, null, null, null, 300, { activeIdx: -1 });
    }
    UnitManager.syncUnitTacticalStatuses?.(s);
    this.uiState.heldUnitIds = this._heldUnitIdsThisTurn;
    // Stage 3.5: Immediately clear stale hover badges/crosshair/aim lines on entering Defend!
    this.uiState.hoverBlockedTile = null;
    this.uiState.hoverInaccessibleBuilding = null;
    this.uiState.hoverFireLine = null;
    this.uiState.hoverWeaponPreview = null;
    this.uiState.hoverIncomingFireFan = null;
    this.uiState.hoverOverwatchThreats = null;
    this.uiState.weaponSelectActive = false;
    this.uiState.weaponExplicitUid = null;
    this.uiState.weaponExplicitSlot = null;
    this.uiState.hoverRpgBreach = null;
    this.uiState.hoverReachableMove = false;
    this.uiState.hoveredEnemy = null;
    this.uiState._cursorApPillActive = false;
    this.uiState._cursorApPillText = '';
    this.ui.updateHoverWarning?.(0, 0, '');
    if (this.renderer?.canvas) this.renderer.canvas.style.cursor = '';
    setActionMode(s, 'normal');
    if (!isBotDrivenDefend) {
      soundEngine.playUiClick();
      if (recPreviewBeforeHold?.reason === 'no_truck') {
        const noTruckTxt = t(s.lang || 'ru', 'recovery.preview_none_no_truck');
        this.ui.showClickFeedback?.(null, null, t(s.lang || 'ru', 'hud.hold_position_float'), noTruckTxt, 'warn');
      } else {
        this.renderer?.spawnFloatingText?.(
          u.x,
          u.y,
          t(s.lang || 'ru', 'hud.hold_position_float'),
          s.scenarioId === 'bakhmut' ? '#F5B942' : '#38bdf8',
          0
        );
      }
    }

    this._recomputeHighlights();
    this._restorePlayerTurnHudAndInputs();
    this.ui?.invalidateHud6aCache?.();
    this.ui.updateHud(s, this.uiState);
    if (this.uiState.autoCycleUnit !== false && !this._autoBattle?.active && !isBakhmutPolygonScenario(s)) {
      this._scheduleAutoNextSquad(u.uid, 370, { afterDefend: true });
      return true;
    }
    return true;
  }

  /**
   * Key Ambush `[W]` Mechanic in Tact 2:
   * Defers the selected fire-support crew (`mor`, `fpv_fiber`, `fpv`, `atg`) NOT to the end of Tact 2,
   * but straight into **Tact 4 (Fire Finisher)** so it can finish off tanks/strongpoints revealed by Tact 3 infantry!
   */
  deferUnitToTact4Ambush(unitId = null) {
    const s = this.state;
    if (!s || s.over || s.activeTeam !== 'player' || this.aiRunning) return false;
    const u = unitId != null ? getUnitById(s, unitId) : getSelectedUnit(s);
    if (!u || !canDeferToAmbushTact4(s, u, this._tactState)) return false;

    this._cancelAutoCycleTimer();
    this._tactState.ambushWaitIds.add(u.uid);
    setActionMode(s, 'normal');
    soundEngine.playRadioClick();
    this.renderer?.spawnFloatingText?.(
      u.x,
      u.y,
      t(s.lang || 'ru', 'hud.ambush_wait_float'),
      '#fbbf24',
      0,
      1650
    );

    if (!this._autoBattle?.active) {
      const tact2Left = this._getActionableSquadsForTact(s, 2);
      if (tact2Left.length > 0) {
        const nextU = tact2Left[0];
        this.selectUnitById(nextU.uid, { noCamera: true, fromTactSync: true });
        this.panToUnitWithRadius(nextU, [], false);
        this.renderer?.renderer3d?.camera?.restoreUserCameraDistance?.();
        this.ui.updateHud(s, this.uiState);
      } else {
        this.advanceToNextTact();
      }
    } else {
      this._recomputeHighlights();
      this.ui.updateHud(s, this.uiState);
    }
    return true;
  }

  _autoCloseDeadEndUnits(s) {
    if (!s || s.over || s.activeTeam !== 'player') return 0;
    if (!this._heldUnitIdsThisTurn) this._heldUnitIdsThisTurn = new Set();
    if (!this._autoClosedDeadEndIds) this._autoClosedDeadEndIds = new Set();
    if (this._heldUnitIdsThisTurn.size === 0 && this._autoClosedDeadEndIds.size > 0) {
      this._autoClosedDeadEndIds.clear();
    }
    const ctx = {
      ...this.uiState,
      heldUnitIds: this._heldUnitIdsThisTurn,
      tactState: this._tactState
    };
    const allies = getAliveUnits(s, 'player');
    let closed = 0;
    for (let i = 0; i < allies.length; i++) {
      const u = allies[i];
      if (!u || !u.alive || u.embarkedInId != null) continue;
      const def = getUnitType(u.typeId);
      if (!def || def.staticObj || u.typeId === 'supply_truck') continue;
      if ((u.ap || 0) <= 0) {
        this._autoClosedDeadEndIds.delete(u.uid);
        continue;
      }
      const actionableNow = hasMeaningfulActions(s, u, ctx);
      // Re-open any unit that was only auto-closed temporarily (e.g. FPV Fiber before allies moved or enemies were revealed)
      if (this._autoClosedDeadEndIds.has(u.uid)) {
        if (actionableNow) {
          this._autoClosedDeadEndIds.delete(u.uid);
          this._heldUnitIdsThisTurn.delete(u.uid);
        }
        continue;
      }
      if (this._heldUnitIdsThisTurn.has(u.uid)) continue;
      if (!actionableNow) {
        this._heldUnitIdsThisTurn.add(u.uid);
        this._autoClosedDeadEndIds.add(u.uid);
        closed++;
      }
    }
    this.uiState.heldUnitIds = this._heldUnitIdsThisTurn;
    return closed;
  }

  _getPrimaryPlayerSquads(s) {
    if (!s) return [];
    this._autoCloseDeadEndUnits(s);
    const ctx = {
      ...this.uiState,
      heldUnitIds: this._heldUnitIdsThisTurn,
      tactState: this._tactState
    };
    return sortSquadsByTacticalPriority(
      getAliveUnits(s, 'player').filter((u) => isPrimaryReady(u, s, ctx))
    );
  }

  _getCleanupPlayerSquads(s) {
    if (!s) return [];
    this._autoCloseDeadEndUnits(s);
    const ctx = {
      ...this.uiState,
      heldUnitIds: this._heldUnitIdsThisTurn,
      tactState: this._tactState
    };
    return sortSquadsByTacticalPriority(
      getAliveUnits(s, 'player').filter((u) => isCleanupReady(u, s, ctx))
    );
  }

  _getActionablePlayerSquads(s) {
    return this._getPrimaryPlayerSquads(s);
  }

  /**
   * Returns true if `unit` is a Recon Drone (`rec`/`uav`) that is skipping its turn
   * (either exhausted/held, or already illuminating all remaining live enemy units/HQ nodes).
   */
  _isSkippingReconDrone(s, unit) {
    if (!s || !unit || !unit.alive) return false;
    if (unit.typeId !== 'rec' && unit.typeId !== 'uav') return false;
    if ((unit.ap || 0) <= 0 || unit.acted || this._heldUnitIdsThisTurn?.has(unit.uid)) return true;
    return !hasUnspottedEnemies(s);
  }

  /**
   * Auto-select the opening squad at the start of Turn 1 and every new Player Turn (Step 7.2):
   * Opens on Tact 1 (`Разведдрон`) whenever a live, active Recon UAV exists AND unspotted enemies remain in fog,
   * then seamlessly flows [1 -> 3 -> 2 -> 4] without ever returning to Tact 1 in Round 2.
   * If all live enemies are already discovered (no hidden enemies in fog) or Recon UAV is dead,
   * opens immediately on Tact 3 (`Штурмовая группа` / active ground squad).
   */
  _selectTurnStartSquad(s) {
    if (!s || s.over || s.activeTeam !== 'player') return null;
    const isReconType = (tId) => tId === 'rec' || tId === 'uav' || tId === 'sat';
    if (this._isConveyor5Active(s)) {
      // Preserve validated 5-tact 1->2->3->4->5 order during Auto-Battle!
      if (this._autoBattle?.active) {
        for (let tact = 1; tact <= 4; tact++) {
          const pool = this._getActionableSquadsForTact(s, tact);
          if (pool.length > 0) {
            this._tactState.currentTact = tact;
            const lead = pool[0];
            setSelectedUnit(s, lead.uid);
            setActionMode(s, 'normal');
            return lead;
          }
        }
        this._tactState.currentTact = 1;
      } else {
        // Step 7.2 Human player turn start: Tact 1 only while hidden enemies remain in fog; otherwise jump straight to Tact 3
        this._tactState.tact1Exited = false;
        for (const tact of [1, 3, 2, 4]) {
          const pool = this._getActionableSquadsForTact(s, tact);
          if (pool.length > 0) {
            if (tact === 1) {
              const activeRecon = pool.filter((u) => !this._isSkippingReconDrone(s, u));
              if (activeRecon.length === 0) {
                this._tactState.tact1Exited = true;
                continue;
              }
              this._tactState.currentTact = 1;
              this._tactState.tact1Exited = false;
              const lead = pickFirstTurnSquad(s, activeRecon) || activeRecon[0];
              setSelectedUnit(s, lead.uid);
              setActionMode(s, 'normal');
              return lead;
            }
            this._tactState.currentTact = tact;
            this._tactState.tact1Exited = true;
            const lead = pickFirstTurnSquad(s, pool) || pool[0];
            setSelectedUnit(s, lead.uid);
            setActionMode(s, 'normal');
            return lead;
          }
        }
        this._tactState.currentTact = 3;
        this._tactState.tact1Exited = true;
      }
    }
    const ready = this._getActionablePlayerSquads(s);
    // RC4.7 Lesson 1 (tut_1_fpv): No Recon Drone — HQ Spy Satellite spots tank; focus FPV when enemy spotted, else Infantry!
    if (s.scenarioId === 'tut_1_fpv') {
      const anyEnemySpotted = getAliveUnits(s, 'enemy').some(
        (e) => e && (e.spotted || s.fog?.player?.[e.y]?.[e.x] === 0)
      );
      const fpvReady = ready.find(
        (u) => u && u.alive && (u.typeId === 'fpv' || u.typeId === 'fpv_fiber') && !u.acted && getAvailableCombatAp(u) >= 2 && (u.ammo == null || u.ammo > 0)
      );
      const infReady = ready.find(
        (u) => u && u.alive && u.typeId === 'inf' && !u.acted && (u.ap || 0) >= 1
      );
      const pick = anyEnemySpotted ? (fpvReady || infReady) : (infReady || fpvReady);
      if (pick) {
        setSelectedUnit(s, pick.uid);
        setActionMode(s, 'normal');
        return pick;
      }
    }
    // RC4.6 Lesson 2: Multi-step focus order — Step 1 Fiber-FPV vs EW -> Step 2 Mortar vs building garrison -> Step 3 Assault
    if (s.scenarioId === 'tut_2_ew_supply') {
      const enemyEwAlive = (s.units || []).some((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'ew');
      if (enemyEwAlive) {
        const fiberReady = ready.find(
          (u) => u && u.alive && u.typeId === 'fpv_fiber' && !u.acted && getAvailableCombatAp(u) >= 2 && (u.ammo == null || u.ammo > 0)
        );
        if (fiberReady) {
          setSelectedUnit(s, fiberReady.uid);
          setActionMode(s, 'normal');
          return fiberReady;
        }
      } else {
        const morReady = ready.find(
          (u) => u && u.alive && u.typeId === 'mor' && !u.acted && getAvailableCombatAp(u) >= 2 && (u.ammo == null || u.ammo > 0)
        );
        if (morReady) {
          setSelectedUnit(s, morReady.uid);
          setActionMode(s, 'normal');
          return morReady;
        }
        const assReady = ready.find(
          (u) => u && u.alive && u.typeId === 'ass' && !u.acted && (u.ap || 0) >= 1
        );
        if (assReady) {
          setSelectedUnit(s, assReady.uid);
          setActionMode(s, 'normal');
          return assReady;
        }
      }
    }
    const activeReady = ready.filter((u) => !isReconType(u.typeId) || !this._isSkippingReconDrone(s, u));
    const lead = pickFirstTurnSquad(s, activeReady.length > 0 ? activeReady : ready);
    if (lead) {
      setSelectedUnit(s, lead.uid);
      setActionMode(s, 'normal');
      return lead;
    }
    return null;
  }

  _handleNewlyRevealedEnemies(beforeIds, sourceTile = null, opts = null) {
    const s = this.state;
    if (!s || !Array.isArray(beforeIds)) return 0;
    const beforeSet = new Set(beforeIds);
    const afterIds = this._getVisibleEnemyIds(s);
    const newlyFound = [];
    for (let i = 0; i < afterIds.length; i++) {
      const uid = afterIds[i];
      if (!beforeSet.has(uid)) {
        const enemy = getUnitById(s, uid);
        if (enemy && enemy.alive) {
          newlyFound.push({ uid: enemy.uid, x: enemy.x, y: enemy.y, typeId: enemy.typeId });
        }
      }
    }
    if (!newlyFound.length) return 0;

    const lang = s.lang || 'ru';
    soundEngine.playAlert('warn');
    this.renderer?.spawnEnemyContactReveal?.(newlyFound, sourceTile, lang, {
      duringPlayerTurn: s.activeTeam === 'player'
    });
    // Single clean top-bar / radio feed summary instead of stacked huge "ОБНАРУЖЕНО!" plates on every enemy
    const detectedMsg = t(lang, 'hud.targets_detected_count', { count: newlyFound.length });
    this._showRadioSubtitleBanner(t(lang, 'hud.recon_channel'), detectedMsg, {
      durationMs: 2600
    });
    this._pushCombatLog({
      x: newlyFound[0].x,
      y: newlyFound[0].y,
      kind: 'intercept',
      key: 'hud.targets_detected_count',
      params: { count: newlyFound.length },
      isTurningPoint: false
    });

    // Never yank tactical camera when explicitly suppressed (e.g. Dawn Satellite pulse), in Auto-Battle, SquadCam, or Bakhmut Polygon!
    if (opts?.noCamera) {
      return newlyFound.length;
    }
    if (this._autoBattle?.active) {
      this.renderer?.renderer3d?.camera?.restoreUserCameraDistance?.();
      return newlyFound.length;
    }
    if (this.isSquadCamActive() || isBakhmutPolygonScenario(s)) {
      return newlyFound.length;
    }

    const lead = newlyFound[0];
    const cx = newlyFound.reduce((acc, e) => acc + e.x, 0) / newlyFound.length;
    const cy = newlyFound.reduce((acc, e) => acc + e.y, 0) / newlyFound.length;
    if (sourceTile && Math.hypot(cx - sourceTile.x, cy - sourceTile.y) <= 8.5) {
      this.renderer?.frameTwoTiles3D?.(s, sourceTile, { x: Math.round(cx), y: Math.round(cy) }, false);
    } else if (this.renderer?.focusSingleTile3D) {
      this.renderer.focusSingleTile3D(s, lead.x, lead.y, 3.6, false);
    } else {
      this.renderer?.centerOn?.(s, lead.x, lead.y, false);
    }
    this.renderer?.renderer3d?.camera?.restoreUserCameraDistance?.();
    return newlyFound.length;
  }

  isUnitExhaustedForTurn(unit) {
    if (!this.state || !unit) return false;
    return isUnitExhaustedForTurn(this.state, unit, {
      ...this.uiState,
      heldUnitIds: this._heldUnitIdsThisTurn
    });
  }

  _hasActiveModalOrAimLock(state = this.state) {
    if (!state) return true;
    if ((state.activeActionMode || 'normal') !== 'normal') return true;
    if (state.pendingCombat) return true;
    if (this.uiState?.weaponSelectActive || this.uiState?.weaponExplicitUid != null || this.uiState?.spotterAimMode) {
      return true;
    }
    if (this.ui?._dossierOpenUid != null) return true;
    if (typeof document !== 'undefined') {
      const openBackdrop = document.querySelector('.modal-backdrop:not(.hidden)');
      if (openBackdrop) return true;
      const setModal = document.getElementById('settings-modal');
      if (setModal && !setModal.classList.contains('hidden')) return true;
    }
    return false;
  }

  _isActionCameraOrProjectileBusy(originUnitId = null, opts = null) {
    if (this._demo3dCtrl?.isActive?.()) return true;
    const r = this.renderer;
    const r3d = r?.renderer3d;
    if (r3d?.isFpvCamActive?.()) return true;
    if (r?.isDuelCamActive?.() || r3d?.isDuelCamActive?.() || r3d?._reelShotCam) return true;
    if (r?.isStoryMoveCamActive?.() || r3d?.isStoryMoveCamActive?.()) return true;
    if (r?.isCutawayActive?.() || r?.isPipCamActive?.()) return true;
    if (r3d?.hasActiveOutgoingAttackFx?.()) return true;
    if ((r3d?._squadCam?.shotHoldMs || 0) > 0) return true;
    if (r3d?._enemyDirectorActive || (r3d?._enemyDirectorQueue?.length || 0) > 0) return true;
    if (r3d?._unitMarches?.size > 0) return true;
    if (originUnitId != null && r3d) {
      // Wait strictly until full march completion (`arrivingSettle -> idle`, i.e. deletion from `_unitMarches`)
      const m = r3d._unitMarches?.get?.(originUnitId);
      if (m) return true;
      if (!opts?.afterMove && !opts?.afterDefend) {
        const actAnim = r3d._unitActionAnims?.get?.(originUnitId);
        if (actAnim) return true;
      }
    }
    const vOvr = this.uiState?.visualHpOverrides;
    if (vOvr && vOvr.size > 0) {
      for (const entry of vOvr.values()) {
        if (entry && entry.holdPreImpact) return true;
      }
    }
    return false;
  }

  /**
   * Stage 2.23d Node 1.3: Cyclically pick the next alive friendly mobile squad with
   * `isUnitExhaustedForTurn === false`, strictly in left-to-right 13-card bottom roster order
   * starting after `originUnitId`.
   */
  _findNextCyclicFreePlayerSquad(state, originUnitId) {
    if (!state || !Array.isArray(state.units)) return null;
    const rosterAll = getOrderedRosterPlayerUnits(state, { aliveOnly: false });
    const n = rosterAll.length;
    if (n === 0) return null;
    const curIdx = rosterAll.findIndex((u) => u.uid === originUnitId);
    const startIdx = curIdx >= 0 ? curIdx : 0;
    const uiCtx = {
      ...this.uiState,
      heldUnitIds: this._heldUnitIdsThisTurn
    };
    for (let step = 1; step <= n; step++) {
      const cand = rosterAll[(startIdx + step) % n];
      if (!cand || cand.uid === originUnitId || !cand.alive || (cand.hp ?? 0) <= 0) continue;
      if (isUnitExhaustedForTurn(state, cand, uiCtx)) continue;
      return cand;
    }
    return null;
  }

  /**
   * Stage 2.23e Node 3: Reliable state-driven `_pendingAutoAdvance` trigger evaluated strictly on full idle
   * (zero active `_unitMarches`, projectiles, ambushes, or modals) with a readable ~260ms pause.
   * Handles regular unit actions, HQ `ПОДВОЗ БК`, and one-shot Turn-End Central Pullback when all squads finish!
   */
  _scheduleAutoNextSquad(originUnitId, delayMs = 260, opts = {}) {
    this._cancelAutoCycleTimer();
    if (this._autoBattle?.active) return;
    if (this.uiState.autoCycleUnit === false || !this.inGame || !this.state || this.aiRunning) return;
    if (opts?.ambushIntercepted) return;
    const s = this.state;
    if (isBakhmutPolygonScenario(s)) return;
    if (s.over || s.activeTeam !== 'player') return;
    this._pendingAutoAdvance = {
      originUnitId,
      delayMs: Math.max(220, Math.min(420, Number(delayMs) || 260)),
      afterMove: Boolean(opts?.afterMove),
      afterDefend: Boolean(opts?.afterDefend),
      afterHqResupply: Boolean(opts?.afterHqResupply),
      resuppliedUnitId: opts?.resuppliedUnitId ?? null,
      prevSelectedUnitId: opts?.prevSelectedUnitId ?? null,
      idleSinceMs: 0,
      session: this._matchSession
    };
  }

  _areAllPlayerSquadsExhausted(state = this.state) {
    if (!state || !Array.isArray(state.units)) return false;
    let mobileCount = 0;
    for (let i = 0; i < state.units.length; i++) {
      const pu = state.units[i];
      if (!pu || !pu.alive || (pu.hp ?? 0) <= 0 || pu.team !== 'player' || pu.embarkedInId != null) continue;
      const puDef = getUnitType(pu.typeId);
      if (puDef?.staticObj) continue;
      mobileCount++;
      if (!this.isUnitExhaustedForTurn(pu)) return false;
    }
    return mobileCount > 0;
  }

  _triggerTurnEndCentralPullbackIfAllDone(cur = this.state) {
    if (!cur || cur.over || cur.activeTeam !== 'player' || this.aiRunning || this._autoBattle?.active) return false;
    if (isBakhmutPolygonScenario(cur)) return false;
    if (!this._areAllPlayerSquadsExhausted(cur)) {
      this._turnEndPullbackDone = false;
      return false;
    }
    if (this._turnEndPullbackDone) {
      this.uiState.readySquadCount = 0;
      this.ui?.invalidateHud6aCache?.();
      this.ui?.updateHud?.(cur, this.uiState);
      return false;
    }
    this._turnEndPullbackDone = true;
    this.uiState.readySquadCount = 0;
    if (this.isSquadCamActive() || this.uiState.squadCamActive) {
      this.uiState.squadCamActive = false;
      this.uiState.squadCamUnitId = null;
      soundEngine.setSquadCamFilter?.(false, false);
      this.ui?.clearSquadCamHitVignette?.();
      this.ui?.clearSquadCamFocusPulse?.();
      this.ui?.setSquadCamVignette?.(false, false);
    }
    // Stage 2.23g Node 3.2: Decouple turn-end central pullback from left-flank ШТ-1 and lock onto exact symmetric
    // sector center over the main avenue & HQ (targetX = 21.0m, targetZ = 20.0m, yaw = 0°, dist = 22.40m).
    const worldW = Math.max(8, cur.width || 18) * 2.0;
    const worldH = Math.max(8, cur.height || 14) * 2.0;
    const symTargetX = worldW * 0.5;
    const symTargetZ = cur.scenarioId === 'bakhmut' ? (worldH * 0.5 + 1.0) : (worldH * 0.5);
    this.renderer?.renderer3d?.startTurnEndCentralPullback?.(cur, 620, {
      targetX: symTargetX,
      targetZ: symTargetZ,
      yaw: 0,
      dist: 22.40
    });
    // Stage 2.23f Node 3.3: Refresh HUD AFTER clearing squadCamActive & starting pullback so #hud6a-cam-mode-btn
    // immediately syncs from "ОБЗОР СЕКТОРА / НАЗАД К КАРТЕ" -> "ВИД ОТ ОТРЯДА / ПОГРУЖЕНИЕ"!
    this.ui?.invalidateHud6aCache?.();
    this.ui?.updateHud?.(cur, this.uiState);
    this.ui?.showClickFeedback?.(null, null, t(cur.lang || 'ru', 'hud6a.all_squads_done_toast'), '', 'info', 2800, { anchor: 'dock' });
    return true;
  }

  _tickPendingAutoAdvance(nowTs) {
    const req = this._pendingAutoAdvance;
    if (!req) return;
    if (this._autoBattle?.active || !this.inGame || this._matchSession !== req.session || !this.state || this.aiRunning) {
      this._pendingAutoAdvance = null;
      return;
    }
    const cur = this.state;
    if (cur.over || cur.activeTeam !== 'player') {
      this._pendingAutoAdvance = null;
      return;
    }
    if (this._hasActiveModalOrAimLock(cur)) {
      req.idleSinceMs = 0;
      return;
    }
    if (this._isActionCameraOrProjectileBusy(req.originUnitId, { afterMove: req.afterMove, afterDefend: req.afterDefend })) {
      req.idleSinceMs = 0;
      return;
    }
    if (!req.idleSinceMs) {
      req.idleSinceMs = nowTs;
      return;
    }
    if (nowTs - req.idleSinceMs < req.delayMs) return;

    this._pendingAutoAdvance = null;

    // Stage 2.23f Node 3.2: Strict 3-step focus rule after HQ ПОДВОЗ БК:
    //   a) if resupplied unit U can act -> select U & smoothly center camera on U;
    //   b) else if previous active unit S can act -> select/keep S & smoothly center camera on S;
    //   c) else -> switch & smoothly center camera on next ready alive squad (or run turn-end pullback if all done).
    if (req.afterHqResupply) {
      const resU = req.resuppliedUnitId != null ? getUnitById(cur, req.resuppliedUnitId) : null;
      if (resU && resU.alive && (resU.hp ?? 0) > 0 && !this.isUnitExhaustedForTurn(resU)) {
        this._turnEndPullbackDone = false;
        this.selectUnitById(resU.uid, { fromAutoSwitch: true, forceCenter: true });
        return;
      }
      const prevS = req.prevSelectedUnitId != null ? getUnitById(cur, req.prevSelectedUnitId) : null;
      if (prevS && prevS.alive && (prevS.hp ?? 0) > 0 && !this.isUnitExhaustedForTurn(prevS)) {
        this._turnEndPullbackDone = false;
        this.selectUnitById(prevS.uid, { fromAutoSwitch: true, forceCenter: true });
        return;
      }
      const nextFreeRes = this._findNextCyclicFreePlayerSquad(cur, req.resuppliedUnitId ?? req.prevSelectedUnitId ?? cur.selectedUnitId);
      if (nextFreeRes) {
        this._turnEndPullbackDone = false;
        this.selectUnitById(nextFreeRes.uid, { fromAutoSwitch: true, forceCenter: true });
        return;
      }
      this._triggerTurnEndCentralPullbackIfAllDone(cur);
      return;
    }

    const orig = getUnitById(cur, req.originUnitId);
    const origConsumed = Boolean(!orig || !orig.alive || (orig.hp || 0) <= 0);
    if (this._areAllPlayerSquadsExhausted(cur)) {
      this._triggerTurnEndCentralPullbackIfAllDone(cur);
      return;
    }
    if (cur.selectedUnitId !== req.originUnitId && !(cur.selectedUnitId == null && origConsumed)) return;

    // Strict turn-exhausted gate: switch ONLY if unit is expended/dead OR truly exhausted
    if (!origConsumed && !this.isUnitExhaustedForTurn(orig)) {
      this._turnEndPullbackDone = false;
      this.ui?.invalidateHud6aCache?.();
      this.ui.updateHud(cur, this.uiState);
      return;
    }

    const nextFree = this._findNextCyclicFreePlayerSquad(cur, req.originUnitId);
    if (!nextFree) {
      this._triggerTurnEndCentralPullbackIfAllDone(cur);
      return;
    }
    this._turnEndPullbackDone = false;
    if (req.afterDefend && !this.isSquadCamActive()) {
      const r3d = this.renderer?.renderer3d;
      let inComfortZone = false;
      if (r3d?.camera?.projectToScreen && r3d.viewW > 0 && r3d.viewH > 0) {
        const p = r3d.camera.projectToScreen(nextFree.x * 2 + 1, 0.5, nextFree.y * 2 + 1, r3d.viewW, r3d.viewH, {});
        inComfortZone = Boolean(
          p && p.visible &&
          p.x >= r3d.viewW * 0.16 && p.x <= r3d.viewW * 0.84 &&
          p.y >= r3d.viewH * 0.16 && p.y <= r3d.viewH * 0.82
        );
      }
      this.selectUnitById(nextFree.uid, { fromAutoSwitch: true, noCamera: inComfortZone, forceCenter: false });
      return;
    }
    this.selectUnitById(nextFree.uid, { fromAutoSwitch: true, forceCenter: true });
  }

  replayMatch() {
    if (this.lastLaunchConfig) {
      this.startMatch({
        ...this.lastLaunchConfig,
        skipFlyover: false
      });
    } else {
      this.returnToMenu();
    }
  }

  resetMatch() {
    this.ui?.clearSquadCamHitVignette?.();
    this.ui?.clearSquadCamFocusPulse?.();
    this._resetStreetTacticalState();
    this.replayMatch();
  }

  returnToMenu() {
    this.stopRunRecordingIfActive();
    this._clearDemo3dBurstTimer?.();
    this._demo3dCtrl?.stop?.();
    this.uiState.squadCamActive = false;
    this.uiState.squadCamUnitId = null;
    this.uiState.inLabyrinthQuarter = false;
    this.uiState.assaultWeaponMode = 'mg';
    this.uiState.weaponSelectActive = false;
    this.uiState.weaponExplicitUid = null;
    this.uiState.weaponExplicitSlot = null;
    this.uiState.squadHqPickerOpen = false;
    this._clearRecommendedWeaponSlot();
    this._resetStreetTacticalState();
    this._lastMoveAck = null;
    this._lastSquadIncomingFireMs = 0;
    soundEngine.setSquadCamFilter(false, true);
    soundEngine.setLabyrinthAmbient(false, true);
    soundEngine.setCanyonAtmosphereAudio(false, 0, 0, true);
    this.ui?.setSquadCamVignette?.(false, false);
    this.ui?._renderAssaultWeaponDock?.(null, this.uiState);
    if (this.inGame && this.state && !this.state.over && !this._demoMode) {
      this._autosaveActiveMatch();
    }
    this.stopCinemaDemo();
    this.stopAutoBattle({ keepDoctrine: true });
    this._cancelAutoCycleTimer();
    if (this._radioBannerTimer) {
      clearTimeout(this._radioBannerTimer);
      this._radioBannerTimer = null;
    }
    if (typeof document !== 'undefined') {
      const rBox = document.getElementById('radio-comms-banner');
      if (rBox) {
        rBox.classList.add('hidden');
        rBox.style.bottom = '';
      }
      const rTx = document.getElementById('radio-comms-text');
      if (rTx) rTx.textContent = '';
    }
    this.uiState.squadEyeActive = false;
    this.ui.hideBattleGuide?.();
    this.renderer?.cancelPreBattleFlyover?.();
    this._cleanupFlyoverUi();
    this._demo3dCtrl?.stop?.();
    if (this._demo3dAutoCloseTimer) {
      clearTimeout(this._demo3dAutoCloseTimer);
      this._demo3dAutoCloseTimer = null;
    }
    this._matchSession = (this._matchSession || 0) + 1;
    this.inGame = false;
    this.aiRunning = false;
    this.uiState.aiRunning = false;
    this.state = null;
    this.uiState.hoveredEnemy = null;
    this.uiState.hoverPath = null;
    this.uiState.hoverSafety = null;
    this.uiState.activeIntelContact = null;
    this.uiState.combatLog = [];
    this.uiState.hasLastStrike = false;
    this._battleGuideShownThisMatch = false;
    this._matchStartRadioPlayed = false;
    this._pendingMatchStartRadio = false;
    this._resetTurnStepTracker();
    this.ui.hideBattleGuide?.();
    this._clearUndo('undo.blocked_empty');
    this._lastStrikeReplay = null;
    this._turnHistory = [];
    this._unitBreachStats = new Map();
    radioQueue.reset();
    soundEngine.stopAll();
    this.renderer?.hidePipCam();
    this.renderer?.resetMatchVisuals?.();
    this.renderer?.clearTacticalAlert?.();
    if (this.renderer?.renderer3d) {
      this.renderer.renderer3d._unitMarches?.clear?.();
      if (Array.isArray(this.renderer.renderer3d._fx3d)) this.renderer.renderer3d._fx3d.length = 0;
      if (Array.isArray(this.renderer.renderer3d._blastFlashes)) this.renderer.renderer3d._blastFlashes.length = 0;
      // Stage 2.66 (?v=266a): resetMatchVisuals() above already called renderer3d.resetMatch();
      // avoid destroying & recreating post-processing FBOs on every match start.
    }
    this.ui?.hideClickFeedback?.();
    this.ui?.updateHoverWarning?.(0, 0, '');
    this.ui.hideCombatPreview?.();
    this.ui.hideIntelPopover?.();
    this.ui.hideEndTurnGuard?.();
    this.ui.hideClickFeedback?.();
    this.ui.updateHoverWarning?.(0, 0, '');
    this._clearUndo('undo.blocked_empty');
    this.ui.setBeginnerMode(this.uiState.beginnerMode);
    this.ui.showTitle();
    this.ui.completeBootLoadingScreen?.();
    soundEngine.setMusicState?.('menu');
  }

  toggleLanguage() {
    const idx = SUPPORTED_LANGS.indexOf(this.ui.lang);
    const next = SUPPORTED_LANGS[(idx + 1) % SUPPORTED_LANGS.length];
    this.profile = updateSavedSettings({ lang: next });
    this.ui.setLanguage(next);
    if (this.state) {
      this.state.lang = next;
      this._computeGuideStep();
      this.ui.updateHud(this.state, this.uiState);
    }
    this._syncSettingsModalState();
  }

  toggleGuide() {
    this.uiState.guideEnabled = !this.uiState.guideEnabled;
    this.uiState.guideOnDemand = false;
    this.profile = updateSavedSettings({ guideEnabled: this.uiState.guideEnabled });
    if (!this.uiState.guideEnabled) {
      this.uiState.guideStep = null;
      this.uiState.guideArc3D = null;
    } else {
      this._computeGuideStep();
    }
    if (this.state) this.ui.updateHud(this.state, this.uiState);
    this._syncSettingsModalState();
  }

  _getReadyMobilePlayerUnits(s) {
    if (!s) return [];
    return getAliveUnits(s, 'player').filter((u) => {
      const def = getUnitType(u.typeId);
      return def && !def.staticObj && u.embarkedInId == null && (u.ap || 0) >= 1 && !u.acted;
    });
  }

  _showPraise(key, icon = '✨') {
    if (!this.uiState.beginnerMode || !this.state) return;
    // Stage 2.18b Node 3.2: Zero tutorial praise banners on non-tutorial battle maps (`bakhmut`, etc.)
    if (!this.state.scenario?.isTutorial && key !== 'praise.demo_takeover') {
      return;
    }
    this.renderer?.clearTacticalAlert?.();
    const lang = this.state.lang || 'ru';
    this.ui.showPraiseToast?.(t(lang, key), icon);
  }

  _autoFrameSimpleCamera(immediate = false) {
    const s = this.state;
    if (!this.uiState.beginnerMode || !s || s.over || s.activeTeam !== 'player') return;
    if (this.renderer?.renderer3d?.isFpvCamActive?.() || this._demo3dCtrl?.isActive?.()) return;
    const step = this.uiState.guideStep;
    if (!step) return;
    const u = step.unitId != null ? getUnitById(s, step.unitId) : null;
    const advOpts = { adviceMode: true };
    if (u && u.alive) {
      const moves = MapEngine.getReachableTiles(s, u) || [];
      this.renderer?.frameUnitEnvelope3D(s, u, moves, step.toTile ? [step.toTile] : [], immediate, advOpts);
    } else if (step.fromTile && step.toTile) {
      this.renderer?.frameTwoTiles3D(s, step.fromTile, step.toTile, immediate, advOpts);
    } else if (step.toTile) {
      this.renderer?.focusSingleTile3D(s, step.toTile.x, step.toTile.y, 3.5, immediate, advOpts);
    } else if (step.fromTile) {
      this.renderer?.focusSingleTile3D(s, step.fromTile.x, step.fromTile.y, 3.5, immediate, advOpts);
    }
  }

  _captureGuideCameraSnapshot() {
    const r = this.renderer;
    const cam3d = r?.renderer3d?.camera;
    return {
      cam3d: cam3d
        ? {
            goalX: cam3d.goalX,
            goalY: cam3d.goalY,
            goalZ: cam3d.goalZ,
            goalYaw: cam3d.goalYaw,
            goalPitch: cam3d.goalPitch,
            goalDistance: cam3d.goalDistance
          }
        : null,
      cam2d: r ? { camX: r.camX, camY: r.camY, zoom: r.zoom } : null
    };
  }

  _restoreGuidePreSnapshot(s) {
    const snap = this._guidePreSnapshot;
    this._guidePreSnapshot = null;
    if (!snap || !s) return;
    const prevU = snap.selectedUnitId != null ? getUnitById(s, snap.selectedUnitId) : null;
    if (prevU && prevU.alive && prevU.team === 'player') {
      setSelectedUnit(s, prevU.uid);
    } else if (snap.selectedUnitId == null) {
      setSelectedUnit(s, null);
    }
    const cam3d = this.renderer?.renderer3d?.camera;
    if (cam3d && snap.cam?.cam3d) {
      cam3d.goalX = snap.cam.cam3d.goalX;
      cam3d.goalY = snap.cam.cam3d.goalY;
      cam3d.goalZ = snap.cam.cam3d.goalZ;
      cam3d.goalYaw = snap.cam.cam3d.goalYaw;
      cam3d.goalPitch = snap.cam.cam3d.goalPitch;
      cam3d.goalDistance = snap.cam.cam3d.goalDistance;
    } else if (this.renderer && snap.cam?.cam2d) {
      this.renderer.camX = snap.cam.cam2d.camX;
      this.renderer.camY = snap.cam.cam2d.camY;
      this.renderer.zoom = snap.cam.cam2d.zoom;
    } else if (prevU && prevU.alive) {
      this.panToUnitWithRadius(prevU, [], false);
    }
  }

  dismissGuide() {
    const s = this.state;
    const wasOnDemand = Boolean(this.uiState.guideOnDemand || this._guidePreSnapshot);
    this.uiState.guideOnDemand = false;
    this.uiState.guideEnabled = false;
    this.uiState.guideStep = null;
    this.uiState.guideArc3D = null;
    this.uiState.trainingBeamTile = null;
    if (s) {
      if (s.activeActionMode && s.activeActionMode !== 'normal') {
        setActionMode(s, 'normal');
      }
      if (wasOnDemand) {
        this._restoreGuidePreSnapshot(s);
      }
      this.uiState.hoverAttackRangeGrid = null;
      this._recomputeHighlights();
      this._updateHoverContext();
      this.ui.updateHud(s, this.uiState);
    }
  }

  focusGuideStep(allowToggleOff = false) {
    const s = this.state;
    if (!s || s.over || s.activeTeam !== 'player') return;
    this._cancelAutoCycleTimer();

    // Instant toggle-OFF on repeated click of "СОВЕТ ШТАБА" while advice strip is already visible!
    const alreadyShowing = Boolean(this.uiState.guideStep && this.uiState.guideOnDemand);
    if (allowToggleOff && alreadyShowing) {
      soundEngine.playRadioClick();
      this.dismissGuide();
      return;
    }

    // Snapshot pre-advice selection and camera pose so closing "Совет штаба" returns cleanly!
    if (!alreadyShowing) {
      this._guidePreSnapshot = {
        selectedUnitId: s.selectedUnitId ?? null,
        cam: this._captureGuideCameraSnapshot()
      };
    }

    // Compute fresh Advisor move without dropping matching HQ targeting mode!
    const prevMode = s.activeActionMode || 'normal';
    this.uiState.guideOnDemand = true;
    this._computeGuideStep(true);
    const step = this.uiState.guideStep;
    const isHqStep = Boolean(
      step && (step.kind === 'hq_satellite' || step.kind === 'hq_artillery' || step.kind === 'hq_missile')
    );
    if (prevMode !== 'normal' && (!isHqStep || prevMode !== step.kind)) {
      setActionMode(s, 'normal');
      this._computeGuideStep(true);
    }

    const activeStep = this.uiState.guideStep;
    const readyMobile = this._getActionablePlayerSquads(s);
    soundEngine.playAdvisorPtt();
    if (!activeStep) {
      // NEVER show "All squads done!" while ready mobile squads still have actions!
      if (readyMobile.length > 0) {
        const u = readyMobile[0];
        this.selectUnitById(u.uid, { fromGuide: true, noCamera: true });
        const moves = MapEngine.getReachableTiles(s, u) || [];
        this.renderer?.frameUnitEnvelope3D(s, u, moves, [], false, { adviceMode: true });
        this.ui.updateHud(s, this.uiState);
        return;
      }
      this._showPraise('praise.turn_done', '✅');
      return;
    }
    if (activeStep.kind === 'toggle_flir') {
      // NEVER auto-enable fullscreen FLIR on regular Staff Advice click! Just highlight the optics toggle gently.
      this.ui.updateHud(s, this.uiState);
      return;
    }
    if (
      activeStep.kind === 'hq_satellite' ||
      activeStep.kind === 'hq_artillery' ||
      activeStep.kind === 'hq_missile'
    ) {
      // Immediately disarm/deselect unrelated unit (e.g. supply truck), ARM the advised HQ ability,
      // and focus camera + 3D golden beacon straight onto the target tile for 1-click execution!
      setSelectedUnit(s, null);
      if (this._canUseHq(activeStep.kind)) {
        setActionMode(s, activeStep.kind);
      }
      this.uiState.guideOnDemand = true;
      this._recomputeHighlights();
      const tx = activeStep.toTile?.x ?? activeStep.toX;
      const ty = activeStep.toTile?.y ?? activeStep.toY;
      if (tx != null && ty != null) {
        this.uiState.trainingBeamTile = { x: tx, y: ty };
        const rad = activeStep.kind === 'hq_satellite' ? 4.0 : activeStep.kind === 'hq_artillery' ? 2.5 : 2.2;
        this.renderer?.focusSingleTile3D(s, tx, ty, rad, false, { adviceMode: true });
      }
      this.ui.updateHud(s, this.uiState);
      return;
    }
    if (activeStep.unitId) {
      const u = getUnitById(s, activeStep.unitId);
      // Sync 5-tact conveyor to advised unit's tact so strict mode NEVER blocks Staff Advice (e.g. Mortar in Tact 2)!
      if (u && u.alive && u.team === 'player' && u.typeId !== 'supply_truck' && this._tactState?.enabled) {
        const advTact = getEffectiveUnitTact(u, this._tactState.ambushWaitIds);
        if (advTact >= 1 && advTact <= 4) {
          if (this._tactState.currentTact === 1 && advTact !== 1) {
            this._tactState.tact1Exited = true;
          }
          this._tactState.currentTact = advTact;
        }
      }
      this.selectUnitById(activeStep.unitId, { fromGuide: true, noCamera: true, skipHud: true, fromTactSync: true });
      this.uiState.guideOnDemand = true;
      const freshStep = this.uiState.guideStep || activeStep;
      const uDef = u ? getUnitType(u.typeId) : null;
      const isMortarOrIndirect = Boolean(
        u && (u.typeId === 'mor' || u.typeId === 'mrl' || uDef?.abilities?.includes('indirect'))
      );
      const isFpvAdv = Boolean(u && (u.typeId === 'fpv' || u.typeId === 'fpv_fiber'));
      const fireApCost = uDef?.attackApCost ?? GAME_CONSTANTS.ATTACK_AP_COST ?? 2;
      const canArmFire = Boolean(
        u && u.alive && !u.acted && getAvailableCombatAp(u) >= fireApCost && (u.ammo == null || u.ammo > 0)
      );
      // Immediately activate mortar / indirect / FPV firing & targeting mode when Staff Advice recommends a strike!
      if (canArmFire && (freshStep.kind === 'attack' || freshStep.kind === 'fpv' || (isMortarOrIndirect && (s.highlights?.attack?.length || 0) > 0))) {
        if (isFpvAdv) {
          setActionMode(s, 'fpv_launch');
          this._recomputeHighlights();
        } else if (isMortarOrIndirect) {
          setActionMode(s, 'fire_mode');
          this._recomputeHighlights();
        }
      }
      if (u && u.alive) {
        const toT = freshStep.toTile || (freshStep.toX != null && freshStep.toY != null ? { x: freshStep.toX, y: freshStep.toY } : null);
        if (this._isRangedOverviewUnit(u)) {
          // Smooth pan without zoom jump/bounce for Mortar & long-range fire support!
          const midX = toT ? Math.round((u.x + toT.x) * 0.5) : u.x;
          const midY = toT ? Math.round((u.y + toT.y) * 0.5) : u.y;
          this.renderer?.centerOn?.(s, midX, midY, false);
        } else {
          const moves = Array.isArray(s.highlights?.move) ? s.highlights.move : [];
          const extras = toT ? [toT] : [];
          this.renderer?.frameUnitEnvelope3D(s, u, moves, extras, false, { adviceMode: true });
        }
      } else if (freshStep.fromTile && freshStep.toTile) {
        this.renderer?.frameTwoTiles3D(s, freshStep.fromTile, freshStep.toTile, false, { adviceMode: true });
      } else if (freshStep.fromTile) {
        this.renderer?.focusSingleTile3D(s, freshStep.fromTile.x, freshStep.fromTile.y, 3.5, false, { adviceMode: true });
      }
      this._updateHoverContext();
      this.ui.updateHud(s, this.uiState);
      return;
    }
    if (activeStep.toTile) {
      this.renderer?.focusSingleTile3D(s, activeStep.toTile.x, activeStep.toTile.y, 3.5, false, { adviceMode: true });
    }
    this.ui.updateHud(s, this.uiState);
  }

  /**
   * Inspect active visible Staff Advice step and return target tile + armed state for
   * magnetic 32px click/beacon capture & false friendly-unit switch protection.
   */
  _getActiveAdviceTarget(s = this.state) {
    if (!s || s.over || s.activeTeam !== 'player') return null;
    const visible = this.uiState.guideEnabled !== false || Boolean(this.uiState.guideOnDemand);
    const step = this.uiState.guideStep;
    if (!visible || !step) return null;
    const tx = step.toTile?.x ?? step.toX;
    const ty = step.toTile?.y ?? step.toY;
    if (tx == null || ty == null) return null;
    const isHq =
      step.kind === 'hq_satellite' || step.kind === 'hq_artillery' || step.kind === 'hq_missile';
    const mode = s.activeActionMode || 'normal';
    const armed = isHq
      ? mode === step.kind
      : step.unitId != null && s.selectedUnitId === step.unitId;
    return { step, target: { x: tx, y: ty }, isHq, armed };
  }

  /**
   * Resolve canvas screen coordinates (sx, sy) into map tile with:
   *  1. Exact 3D continuous-terrain raycast prioritizing the advised target tile over adjacent unit AABBs.
   *  2. 32px magnetic capture around BOTH the ground center AND the floating 3D beacon/marker of the advised tile.
   *  3. False unit-switch guard: when clicking within <=1 tile (or <=38px) of the advised target tile and
   *     accidentally grazing a neighboring friendly squad, redirect the action strictly onto the advised target!
   */
  _resolveAdviceAwareTile(sx, sy, isHover = false) {
    const s = this.state;
    if (!s || !this.renderer) return null;
    // Stage 2.23g Node 2.1: Complete mouse/hover/click isolation for non-playable 76m outskirts beyond the PO-2 fence!
    const r3dIso = this.renderer.renderer3d;
    if (this.uiState?.graphicsMode !== '2d' && r3dIso?.available && r3dIso.isScreenPointOutsidePlayableSector?.(s, sx, sy)) {
      return null;
    }
    const actMode = s.activeActionMode || 'normal';
    const isGroundAreaMode =
      actMode === 'hq_satellite' ||
      actMode === 'hq_artillery' ||
      actMode === 'hq_missile' ||
      actMode === 'smoke' ||
      actMode === 'paratroop';

    // Stage 2.13a-fix Node 1: In `hq_resupply` unit-targeting mode, prioritize 3D projected screen hit & 2D badge hit
    // on eligible friendly squads so clicking a soldier's 3D body on canvas never misses onto the ground tile behind them!
    if (actMode === 'hq_resupply') {
      const eligible = (CombatSystem.getHqResupplyTargets(s, 'player') || []).filter((u) => u && this._isWithinHqResupplyZone(s, u.x, u.y));
      let bestU = null;
      let bestD = 46;
      for (let i = 0; i < eligible.length; i++) {
        const eu = eligible[i];
        if (!eu || !eu.alive) continue;
        const p0 = this.renderer.projectTileToScreen?.(s, eu.x, eu.y, 0.15);
        const p1 = this.renderer.projectTileToScreen?.(s, eu.x, eu.y, 1.05);
        const p2 = this.renderer.projectTileToScreen?.(s, eu.x, eu.y, 1.85);
        for (const p of [p0, p1, p2]) {
          if (!p || !p.visible) continue;
          const d = Math.hypot(sx - p.x, sy - p.y);
          if (d < bestD) {
            bestD = d;
            bestU = eu;
          }
        }
      }
      if (bestU) {
        return { x: bestU.x, y: bestU.y, uid: bestU.uid, fromResupplySnap: true };
      }
      const plateHitSup = this.renderer.pickUnitPlateAt?.(sx, sy, { pad: isHover ? 2 : 8 });
      if (plateHitSup && isInBounds(s, plateHitSup.x, plateHitSup.y)) {
        return { x: plateHitSup.x, y: plateHitSup.y, uid: plateHitSup.uid, fromPlate: true };
      }
    }

    const adv = this._getActiveAdviceTarget(s);
    const rayOpts = adv?.armed ? { priorityTile: adv.target } : null;
    const rawTile = this.renderer.screenToMapTile(s, sx, sy, rayOpts);

    // Grid-first priority: if exact ground raycast hit a highlighted move/attack/ability tile
    // OR a tile occupied by a live visible unit, NEVER let an overhanging neighbor 2D unit plate hijack it!
    const hl = s.highlights || {};
    const isRawHighlighted = Boolean(
      rawTile &&
      s.selectedUnitId != null &&
      (
        (Array.isArray(hl.move) && hl.move.some((c) => c && c.x === rawTile.x && c.y === rawTile.y)) ||
        (Array.isArray(hl.swap) && hl.swap.some((c) => c && c.x === rawTile.x && c.y === rawTile.y)) ||
        (Array.isArray(hl.attack) && hl.attack.some((c) => c && c.x === rawTile.x && c.y === rawTile.y)) ||
        (Array.isArray(hl.ability) && hl.ability.some((c) => c && c.x === rawTile.x && c.y === rawTile.y))
      )
    );
    const rawOcc = rawTile ? getUnitAt(s, rawTile.x, rawTile.y) : null;
    const rawFog = rawTile ? s.fog?.player?.[rawTile.y]?.[rawTile.x] : 1;
    const isRawVisibleUnit = Boolean(
      rawOcc &&
      rawOcc.alive &&
      rawOcc.embarkedInId == null &&
      (rawOcc.team === 'player' || rawOcc.spotted || (rawFog === 0 && rawOcc.concealedFor?.player !== true))
    );

    // Stage 2.23m Node 2.4: On non-hover map click in normal mode, prioritize direct clicks on a non-selected friendly
    // unit's 2D callsign plaque or 3D body so clicking e.g. `МН-1` right after rotation NEVER marches `ТНК-1` onto a move tile behind it!
    if (!isHover && !isGroundAreaMode && actMode === 'normal') {
      const plateClick = this.renderer.pickUnitPlateAt?.(sx, sy, { pad: 2 });
      if (
        plateClick &&
        isInBounds(s, plateClick.x, plateClick.y) &&
        plateClick.uid !== s.selectedUnitId &&
        plateClick.typeId !== 'supply_truck'
      ) {
        const occPlate = getUnitAt(s, plateClick.x, plateClick.y);
        if (occPlate && occPlate.alive && occPlate.team === 'player') {
          return { x: occPlate.x, y: occPlate.y, uid: occPlate.uid, fromPlate: true };
        }
      }
    }

    if (rawTile && (isRawHighlighted || isRawVisibleUnit)) {
      return rawTile;
    }

    // Fallback 2D unit plaque hit-test ONLY on empty non-highlighted cells
    // (never hijack when a selected combat unit has active move tiles nearby via supply_truck plaque!)
    if (!isGroundAreaMode) {
      const plateHit = this.renderer.pickUnitPlateAt?.(sx, sy, { pad: isHover ? 0 : 1 });
      if (plateHit && isInBounds(s, plateHit.x, plateHit.y)) {
        const isSupplyDistraction = Boolean(
          plateHit.typeId === 'supply_truck' &&
          s.selectedUnitId != null &&
          s.selectedUnitId !== plateHit.uid
        );
        const isAlreadySelectedSelfPlate = Boolean(
          s.selectedUnitId != null &&
          plateHit.uid === s.selectedUnitId &&
          rawTile &&
          (rawTile.x !== plateHit.x || rawTile.y !== plateHit.y)
        );
        const allowPlate =
          !isSupplyDistraction &&
          !isAlreadySelectedSelfPlate &&
          (
            !adv?.armed ||
            !adv?.target ||
            (plateHit.x === adv.target.x && plateHit.y === adv.target.y)
          );
        if (allowPlate) {
          return { x: plateHit.x, y: plateHit.y, uid: plateHit.uid, fromPlate: true };
        }
      }
    }

    if (adv && adv.armed && adv.target) {
      const tx = adv.target.x;
      const ty = adv.target.y;
      const markerLift = adv.isHq ? 2.25 : 1.95;
      const probes = [
        this.renderer.projectTileToScreen(s, tx, ty, 0.08),
        this.renderer.projectTileToScreen(s, tx, ty, 1.05),
        this.renderer.projectTileToScreen(s, tx, ty, markerLift)
      ];
      let minPx = Infinity;
      for (let i = 0; i < probes.length; i++) {
        const p = probes[i];
        if (!p || !p.visible) continue;
        const d = Math.hypot(sx - p.x, sy - p.y);
        if (d < minPx) minPx = d;
      }

      // 1) Magnetic 32px capture on target ground center, vertical beacon beam, or floating marker!
      if (minPx <= 32) {
        return { x: tx, y: ty, snappedToAdvice: true };
      }

      // 2) False friendly-unit switch guard near the advised target tile (<=1 tile or <=38px on screen)
      if (rawTile && (rawTile.x !== tx || rawTile.y !== ty)) {
        const otherUnit = getUnitAt(s, rawTile.x, rawTile.y);
        if (
          otherUnit &&
          otherUnit.alive &&
          otherUnit.team === 'player' &&
          otherUnit.uid !== adv.step.unitId
        ) {
          const chebDist = Math.max(Math.abs(rawTile.x - tx), Math.abs(rawTile.y - ty));
          if (chebDist <= 1 || minPx <= 38) {
            return { x: tx, y: ty, snappedToAdvice: true };
          }
        }
      }
    }

    if (adv && !adv.armed && !adv.isHq && adv.step?.unitId != null) {
      // Step 1 magnetic capture: when advice asks to select a specific unit, clicking within 32px
      // of that unit or its floating Step-1 beacon locks cleanly onto that unit's tile!
      const u = getUnitById(s, adv.step.unitId);
      if (u && u.alive) {
        const uProbes = [
          this.renderer.projectTileToScreen(s, u.x, u.y, 0.35),
          this.renderer.projectTileToScreen(s, u.x, u.y, 1.85)
        ];
        for (let i = 0; i < uProbes.length; i++) {
          const p = uProbes[i];
          if (p && p.visible && Math.hypot(sx - p.x, sy - p.y) <= 32) {
            return { x: u.x, y: u.y, snappedToAdvice: true };
          }
        }
      }
    }

    return rawTile;
  }

  /**
   * 1-Click execution for the slim top advice strip "▶ Выполнить" button:
   * cleanly arms/selects the recommended unit or HQ ability and executes the advised step without misclicks!
   */
  executeGuideStep() {
    const s = this.state;
    if (!s || s.over || s.activeTeam !== 'player' || this.aiRunning) return;
    if (this.renderer?.hasActiveAnimations?.()) return;
    this._cancelAutoCycleTimer();

    if (s.pendingCombat) {
      this.confirmCombat();
      return;
    }

    const step = this.uiState.guideStep;
    if (!step) return;

    if (step.kind === 'end_turn') {
      this.requestEndPlayerTurn();
      return;
    }
    if (step.kind === 'toggle_flir') {
      this.toggleCameraMode();
      return;
    }

    const tx = step.toTile?.x ?? step.toX;
    const ty = step.toTile?.y ?? step.toY;

    if (
      step.kind === 'hq_satellite' ||
      step.kind === 'hq_artillery' ||
      step.kind === 'hq_missile'
    ) {
      if (!this._canUseHq(step.kind) || tx == null || ty == null) return;
      setSelectedUnit(s, null);
      setActionMode(s, step.kind);
      this._recomputeHighlights();
      this._handleMapClick(tx, ty);
      return;
    }

    if (step.unitId != null) {
      const u = getUnitById(s, step.unitId);
      if (!u || !u.alive) return;
      if (u.team === 'player' && u.typeId !== 'supply_truck' && this._tactState?.enabled) {
        const execTact = getEffectiveUnitTact(u, this._tactState.ambushWaitIds);
        if (execTact >= 1 && execTact <= 4) {
          if (this._tactState.currentTact === 1 && execTact !== 1) this._tactState.tact1Exited = true;
          this._tactState.currentTact = execTact;
        }
      }
      const uDefExec = getUnitType(u.typeId);
      const isIndirectExec = Boolean(u.typeId === 'mor' || u.typeId === 'mrl' || uDefExec?.abilities?.includes('indirect'));
      setActionMode(s, (isIndirectExec && step.kind === 'attack') ? 'fire_mode' : 'normal');
      if (s.selectedUnitId !== u.uid || (isIndirectExec && step.kind === 'attack')) {
        setSelectedUnit(s, u.uid);
        this._recomputeHighlights();
      }
      if (step.kind === 'ew') {
        this.handleUnitActionButton('activate_ew');
        return;
      }
      if (step.kind === 'sigint') {
        this.handleUnitActionButton('sigint_scan');
        return;
      }
      if (step.kind === 'drill') {
        this.handleUnitActionButton('drill_entrench');
        return;
      }
      if (step.kind === 'trench' || step.kind === 'engineer_trench') {
        this.handleUnitActionButton('engineer_trench');
        return;
      }
      if (step.kind === 'bunker' || step.kind === 'engineer_bunker') {
        this.handleUnitActionButton('engineer_bunker');
        return;
      }
      if (tx != null && ty != null) {
        this._handleMapClick(tx, ty);
        // For guided 1-click attack via "▶ Выполнить", auto-confirm the combat modal immediately!
        if (this.state?.pendingCombat) {
          this.confirmCombat();
        }
      }
    }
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
        consumeHommHqOrder(s, 'hq_satellite');
        soundEngine.playSatelliteRadarScan({ pan: this._tilePan(contact.x, contact.y) });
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
        getAvailableCombatAp(u) >= GAME_CONSTANTS.RECON_AP_COST &&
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
    soundEngine.resumeAudio();
    const muted = soundEngine.toggleMute();
    const audioMode = soundEngine.getAudioMode();
    this.profile = updateSavedSettings({ muted, audioMode });
    this.ui.setAudioMode(audioMode);
  }

  cycleAudioMode() {
    soundEngine.resumeAudio();
    const audioMode = soundEngine.cycleAudioMode();
    const muted = audioMode === 'off';
    this.profile = updateSavedSettings({ muted, audioMode });
    this.ui.setAudioMode(audioMode);
    if (!muted) soundEngine.playUiClick();
  }

  toggleOverlay(which) {
    if (which === 'threat') this.uiState.showThreatMap = !this.uiState.showThreatMap;
    if (which === 'supply') this.uiState.showSupplyLines = !this.uiState.showSupplyLines;
    if (which === 'sigint') this.uiState.showEwOverlay = !this.uiState.showEwOverlay;
    if (this.state) this.ui.updateHud(this.state, this.uiState);
  }

  _autosaveActiveMatch() {
    if (this.lastLaunchConfig?.directBattle) return;
    if (!this.state || this.state.over || this._demoMode) return;
    try {
      saveActiveMatch(serializeState(this.state), {
        scenarioId: this.state.scenarioId,
        turn: this.state.turn,
        stage: this.state.operationStage || 1
      });
    } catch (_) {
      // ignore storage quota issues
    }
  }

  continueSavedMatch() {
    const saved = loadActiveMatch();
    if (!saved || !saved.stateJson) return;
    try {
      const restored = deserializeState(saved.stateJson);
      this.stopCinemaDemo();
      soundEngine.init();
      const fromTitle = !document.getElementById('title-screen')?.classList.contains('hidden');
      const handoffPose = fromTitle ? titleDiorama3d.getCameraPose?.() : null;

      this.state = restored;
      this.state.lang = this.ui.lang;
      this.inGame = true;
      this.aiRunning = false;
      this.uiState.aiRunning = false;
      this._demo3dCtrl?.stop?.();
    if (this._demo3dAutoCloseTimer) {
      clearTimeout(this._demo3dAutoCloseTimer);
      this._demo3dAutoCloseTimer = null;
    }
    this._matchSession = (this._matchSession || 0) + 1;
      this.uiState.graphicsMode = this._savedGfxMode || '3d';
      this.uiState.cameraMode = 'optic';
      this.uiState.hoverPath = null;
      this.uiState.hoveredEnemy = null;
      this._resetStreetTacticalState();
      this._initScenarioPois(this.state);
      this.renderer?.resetMatchVisuals?.();

      this.ui.showGameScreen({ seamless: Boolean(fromTitle) });
      this.renderer.resize();
      if (handoffPose && this.uiState.graphicsMode === '3d') {
        this.renderer.adoptCamera3DPose(handoffPose);
        this.renderer.alignCamera3DToFullOverview(this.state, false);
        this.renderer?.renderer3d?.applyScenarioInitialOverviewPose?.(this.state, false);
      } else {
        this.renderer.alignCamera3DToFullOverview(this.state, true);
        this.renderer?.renderer3d?.applyScenarioInitialOverviewPose?.(this.state, true);
      }
      this._recomputeHighlights();
      this.ui.updateHud(this.state, this.uiState);
      soundEngine.startAmbient(this.state.weather || 'clear');
    soundEngine.setMusicState?.('combat');
      soundEngine.playAdvisorPtt();
      this.ui.announcePhase(this.state);
    } catch (_) {
      clearActiveMatch();
      this.ui.renderTitleScreen();
    }
  }

  setGraphicsMode(mode) {
    if (mode !== 'schematic' && mode !== 'hd25d' && mode !== '3d') return;
    // Safely settle any active action cameras before switching renderer backend so camera never locks at ground level!
    if (this.renderer?.isPreBattleFlyoverActive?.()) {
      this.skipPreBattleFlyover();
    }
    this.renderer?.skipDuelCam?.();
    this.renderer?.skipStoryMoveCam?.();
    this.renderer?.renderer3d?.stopInWorldFpvStrike?.();
    this.uiState.squadEyeActive = false;
    this.uiState.graphicsMode = mode;
    this._savedGfxMode = mode;
    this.ui._lastGfxMode = mode;
    this.profile = updateSavedSettings({ graphicsMode: mode });
    soundEngine.playRadioClick();
    if (this.state) {
      if (mode === '3d') {
        this.renderer?.resize();
        this.uiState.tilt3dPreset = 'std';
        this.renderer?.alignCamera3DToFullOverview(this.state, false);
        this.renderer?.renderer3d?.applyScenarioInitialOverviewPose?.(this.state, false);
        const cam = this.renderer?.renderer3d?.camera;
        if (cam && cam.goalPitch < 0.663) {
          cam.goalPitch = 0.698; // Keep >= 38° readable tactical pitch
        }
      }
      this.ui.updateHud(this.state, this.uiState);
      if (this.inGame && this.renderer) {
        this.renderer.render(this.state, this.uiState);
      }
    }
  }

  toggleGraphicsMode() {
    const order = ['schematic', 'hd25d', '3d'];
    const cur = this.uiState.graphicsMode || '3d';
    const next = order[(order.indexOf(cur) + 1) % order.length];
    this.setGraphicsMode(next);
  }

  toggleBeginnerMode() {
    const next = !this.uiState.beginnerMode;
    this.uiState.beginnerMode = next;
    this._savedBeginnerMode = next;
    this.profile = updateSavedSettings({ beginnerMode: next });
    soundEngine.playRadioClick();
    this.ui.setBeginnerMode(next);
  }

  toggleCameraMode() {
    const order = ['optic', 'flir_green', 'flir'];
    const cur = this.uiState.cameraMode || 'optic';
    this.uiState.cameraMode = order[(order.indexOf(cur) + 1) % order.length];
    soundEngine.playRadioClick();
    if (this.state) {
      this._computeGuideStep();
      this.ui.updateHud(this.state, this.uiState);
    }
  }

  isSquadCamActive() {
    return Boolean(this.uiState.squadCamActive || this.renderer?.isSquadCamActive?.());
  }

  /**
   * Immersion Mode rule: frontline infantry & ground armor are eligible for street-level Squad Cam.
   * UAVs/drones/recon aircraft, mortars/artillery/MLRS, static HQ/fortifications, and rear logistics
   * always keep full tactical overview.
   */
  isImmersionEligibleUnit(unit) {
    if (!unit || !unit.alive || unit.team !== 'player' || unit.embarkedInId != null) return false;
    const def = getUnitType(unit.typeId);
    if (!def || def.staticObj) return false;
    const tid = unit.typeId;
    if (tid === 'fpv' || tid === 'fpv_fiber' || tid === 'mor' || tid === 'mortar') {
      return true;
    }
    if (
      tid === 'rec' || tid === 'uav' ||
      tid === 'bmb' || tid === 'aid' || tid === 'sbm' || tid === 'hel' ||
      tid === 'art' || tid === 'mrl' || tid === 'mlrs' ||
      tid === 'hq_bunker' || tid === 'supply_truck' || tid === 'rer_station' || tid === 'ew' ||
      tid === 'for' || tid === 'sam'
    ) {
      return false;
    }
    if (
      def.category === 'drone' || def.category === 'recon' ||
      def.category === 'artillery' || def.category === 'support' ||
      def.chassis === 'air_low' || def.chassis === 'air_high' || def.chassis === 'naval' ||
      def.abilities?.includes('indirect')
    ) {
      return false;
    }
    return true;
  }

  /**
   * Immersion Mode terrain rule: returns true when unit is inside dense urban terrain:
   *  - Directly on `building`, `urban_block`, or `ruins` tile; OR
   *  - On a street/courtyard tile surrounded by urban blocks/ruins within radius 1–2:
   *    (adj1 >= 2) OR (road && adj1 >= 1 && adj2 >= 3) OR (adj2 >= 5).
   */
  isUnitInUrbanZone(state, unit) {
    if (!state || !unit || !Array.isArray(state.grid)) return false;
    const gx = unit.x;
    const gy = unit.y;
    const tile = getTile(state, gx, gy);
    if (!tile) return false;
    const isUrbanTile = (tt) => tt === 'building' || tt === 'urban_block' || tt === 'ruins';
    if (isUrbanTile(tile.type)) return true;

    let adj1 = 0;
    let adj2 = 0;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = gx + dx;
        const ny = gy + dy;
        if (!isInBounds(state, nx, ny)) continue;
        const nt = state.grid[ny]?.[nx];
        if (!nt || !isUrbanTile(nt.type)) continue;
        const cheb = Math.max(Math.abs(dx), Math.abs(dy));
        if (cheb <= 1) adj1++;
        if (cheb <= 2) adj2++;
      }
    }
    if (adj1 >= 2) return true;
    if (tile.type === 'road' && adj1 >= 1 && adj2 >= 3) return true;
    if (adj2 >= 5) return true;
    return false;
  }

  setImmersionCamMode(enabled, opts = {}) {
    // Stage 2 (v1.2-unified-3d): Forced auto-dive on urban entry is disabled; SquadCam is strictly manual (#hud6a-btn-cam / [V]).
    const next = false;
    this.uiState.immersionCamMode = next;
    this._immersionManualOverrideUid = null;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('gz_immersion_cam_v1', '0');
      }
    } catch {}
    if (!enabled && this.isSquadCamActive() && !opts.keepSquadCam) {
      this.exitSquadCam(Boolean(opts.immediate));
    }
    if (this.state) {
      this.ui.updateHud(this.state, this.uiState);
    }
    return next;
  }

  toggleImmersionCamMode() {
    return this.setImmersionCamMode(false);
  }

  _syncImmersionCameraForContext(opts = {}) {
    if (!this.state || !this.renderer || this.uiState.graphicsMode !== '3d' || this.uiState.cinemaDemoActive) {
      return;
    }
    const actMode = this.state.activeActionMode || 'normal';
    const isHqMode = actMode === 'hq_satellite' || actMode === 'hq_artillery' || actMode === 'hq_missile' || actMode === 'hq_resupply';
    if (isHqMode) {
      this.uiState.spotterAimMode = false;
      if (this.isSquadCamActive()) {
        this.exitSquadCam(false);
      }
    }
  }

  clearHqRadioDispatch() {
    if (this._radioDispatchTimer) {
      clearTimeout(this._radioDispatchTimer);
      this._radioDispatchTimer = null;
    }
    this._activeRadioDispatch = null;
    this.ui?.hideHqRadioDispatch?.();
  }

  _evaluateSquadCamRadioDispatch(opts = {}) {
    const s = this.state;
    if (!s || s.over || !this.isSquadCamActive()) {
      this.clearHqRadioDispatch();
      return null;
    }
    const su = getSelectedUnit(s);
    if (!su || !su.alive || su.team !== 'player') return null;

    const lang = s.lang || this.ui?.lang || 'ru';
    const suDef = getUnitType(su.typeId);
    const suVision = suDef?.vision || 4;
    const nowMs = Date.now();
    if (!opts.force && this._activeRadioDispatch && (nowMs - (this._activeRadioDispatch.shownAt || 0)) < 4500) {
      return null;
    }
    if (!this._radioDispatchCooldowns) this._radioDispatchCooldowns = new Map();

    const dirKeyFromDelta = (dx, dy) => {
      const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (ang >= -22.5 && ang < 22.5) return 'radio_disp.dir_e';
      if (ang >= 22.5 && ang < 67.5) return 'radio_disp.dir_se';
      if (ang >= 67.5 && ang < 112.5) return 'radio_disp.dir_s';
      if (ang >= 112.5 && ang < 157.5) return 'radio_disp.dir_sw';
      if (ang >= 157.5 || ang < -157.5) return 'radio_disp.dir_w';
      if (ang >= -157.5 && ang < -112.5) return 'radio_disp.dir_nw';
      if (ang >= -112.5 && ang < -67.5) return 'radio_disp.dir_n';
      return 'radio_disp.dir_ne';
    };

    const alliedRecons = (s.units || []).filter((u) => {
      if (!u || !u.alive || u.team !== 'player' || u.uid === su.uid || u.embarkedInId != null) return false;
      const d = getUnitType(u.typeId);
      return Boolean(
        u.typeId === 'rec' || u.typeId === 'uav' || u.typeId === 'fpv' || u.typeId === 'fpv_fiber' ||
        d?.category === 'recon' || d?.category === 'drone'
      );
    });

    let bestCandidate = null;
    const enemies = (s.units || []).filter((e) => e && e.alive && e.team === 'enemy' && e.embarkedInId == null);
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      const revealed = Boolean(e.spotted || s.fog?.player?.[e.y]?.[e.x] === 0) && e.concealedFor?.player !== true;
      if (!revealed) continue;
      const hasDirectLos = MapEngine.hasLos(s, su.x, su.y, e.x, e.y);
      const distTiles = Math.hypot(e.x - su.x, e.y - su.y);
      const beyondDirectVision = Math.abs(e.x - su.x) + Math.abs(e.y - su.y) > suVision;
      // Only report enemies occluded around corners / outside squad's direct line of sight
      if (hasDirectLos && !beyondDirectVision) continue;

      const byReconDrone = alliedRecons.some((rc) => {
        const rcDef = getUnitType(rc.typeId);
        return Math.abs(rc.x - e.x) + Math.abs(rc.y - e.y) <= (rcDef?.vision || 5) + 2;
      }) || (s.spottedTiles || []).some((st) => st && st.team === 'player' && Math.abs(st.x - e.x) + Math.abs(st.y - e.y) <= (st.radius || 2));

      const eDef = getUnitType(e.typeId);
      const clsKey =
        (eDef?.category === 'armor' || eDef?.category === 'artillery' || eDef?.chassis === 'tracked' || eDef?.chassis === 'wheeled')
          ? 'radio_disp.cls_armor'
          : (eDef?.category === 'drone' || eDef?.chassis === 'air_low' || eDef?.chassis === 'air_high')
            ? 'radio_disp.cls_drone'
            : (eDef?.category === 'infantry' || eDef?.chassis === 'foot')
              ? 'radio_disp.cls_infantry'
              : 'radio_disp.cls_enemy';

      const source = byReconDrone ? 'recon' : 'hq';
      const dirKey = dirKeyFromDelta(e.x - su.x, e.y - su.y);
      const distMeters = Math.max(100, Math.round((distTiles * 75) / 50) * 50);
      const cooldownKey = `${source}:${e.uid}:${dirKey}`;
      const lastAt = this._radioDispatchCooldowns.get(cooldownKey) || 0;
      if (!opts.force && nowMs - lastAt < 18000) continue;

      if (!bestCandidate || distTiles < bestCandidate.distTiles) {
        bestCandidate = {
          source,
          clsKey,
          dirKey,
          distMeters,
          distTiles,
          hasDirectLos,
          cooldownKey,
          targetUid: e.uid
        };
      }
    }

    // Fallback to SIGINT / RER bearing if no spotted occluded enemy matched
    if (!bestCandidate && Array.isArray(s.rerBearings) && s.rerBearings.length > 0) {
      for (let i = 0; i < s.rerBearings.length; i++) {
        const b = s.rerBearings[i];
        if (!b || (b.team && b.team !== 'player')) continue;
        const bx = b.targetX ?? b.x;
        const by = b.targetY ?? b.y;
        if (!Number.isFinite(bx) || !Number.isFinite(by)) continue;
        if (MapEngine.hasLos(s, su.x, su.y, bx, by)) continue;
        const dirKey = dirKeyFromDelta(bx - su.x, by - su.y);
        const cooldownKey = `rer:${Math.round(bx)},${Math.round(by)}:${dirKey}`;
        const lastAt = this._radioDispatchCooldowns.get(cooldownKey) || 0;
        if (!opts.force && nowMs - lastAt < 18000) continue;
        bestCandidate = {
          source: 'rer',
          clsKey: 'radio_disp.cls_enemy',
          dirKey,
          distMeters: Math.max(150, Math.round((Math.hypot(bx - su.x, by - su.y) * 75) / 50) * 50),
          distTiles: Math.hypot(bx - su.x, by - su.y),
          hasDirectLos: false,
          cooldownKey,
          targetUid: null
        };
        break;
      }
    }

    if (!bestCandidate) return null;

    const srcKey = bestCandidate.source === 'rer'
      ? 'radio_disp.src_rer'
      : bestCandidate.source === 'recon'
        ? 'radio_disp.src_recon'
        : 'radio_disp.src_hq';
    const tplKey = bestCandidate.source === 'rer'
      ? 'radio_disp.tpl_rer'
      : (bestCandidate.source === 'recon' && !bestCandidate.hasDirectLos)
        ? 'radio_disp.tpl_corner'
        : 'radio_disp.tpl_dist';
    const text = t(lang, tplKey, {
      src: t(lang, srcKey),
      cls: t(lang, bestCandidate.clsKey),
      dist: bestCandidate.distMeters,
      dir: t(lang, bestCandidate.dirKey)
    });

    this._radioDispatchCooldowns.set(bestCandidate.cooldownKey, nowMs);
    this._activeRadioDispatch = {
      source: bestCandidate.source,
      text,
      dirKey: bestCandidate.dirKey,
      targetUid: bestCandidate.targetUid,
      shownAt: nowMs
    };
    this.ui?.showHqRadioDispatch?.(text, bestCandidate.source);

    if (this._radioDispatchTimer) clearTimeout(this._radioDispatchTimer);
    const sessionSnap = this._matchSession;
    this._radioDispatchTimer = setTimeout(() => {
      if (this._matchSession !== sessionSnap) return;
      this.clearHqRadioDispatch();
    }, 4500);

    return this._activeRadioDispatch;
  }

  enterSquadCam(uid = null, opts = {}) {
    this._cancelAutoCycleTimer();
    if (!this.state || !this.renderer || this.uiState.graphicsMode !== '3d' || this.uiState.cinemaDemoActive) return false;
    let targetUnit = uid != null
      ? (this.state.units || []).find((u) => u && u.alive && u.team === 'player' && u.uid === uid) || null
      : getSelectedUnit(this.state);
    const prevSelUid = this.state?.selectedUnitId ?? null;
    if (!targetUnit || !targetUnit.alive || targetUnit.team !== 'player') {
      targetUnit = (this.state.units || []).find((u) => u && u.alive && u.team === 'player' && !this._isRearOverviewOnlyUnit(u))
        || null;
      if (targetUnit) {
        setSelectedUnit(this.state, targetUnit.uid);
        this._recomputeHighlights();
      }
    }
    // Stage 2.18b Node 2.2: Rear support crews (`РЭБ`, `МН-1`, `МН-2`, `supply_truck`, `hq_bunker`) are strictly Overview-only
    // in manual mode, while Stage 2.23p Auto-Battle inspection may pass `{ allowRearSupport: true }` (except static `hq_bunker`).
    const allowRearSupport = Boolean(opts?.allowRearSupport);
    if (!targetUnit || targetUnit.typeId === 'hq_bunker' || (!allowRearSupport && this._isRearOverviewOnlyUnit(targetUnit))) return false;
    if (this.renderer?.renderer3d) {
      this.renderer.renderer3d._onManualSquadCamRotate = () => this.clearHoverOnCameraRotate();
      this.renderer.renderer3d._onSquadCamAutoExit = () => {
        this.uiState.squadCamActive = false;
        this.uiState.squadCamUnitId = null;
        if (this.state) this.ui?.updateHud?.(this.state, this.uiState);
      };
    }
    this._manualSquadCamRearUid = null;
    const wasAlreadyInSquadCam = this.isSquadCamActive();
    const ok = allowRearSupport || opts?.transitionMs != null
      ? Boolean(this.renderer?.renderer3d?.enterSquadCam?.(this.state, targetUnit.uid, this.uiState, {
          allowRearSupport,
          transitionMs: opts?.transitionMs
        }))
      : this.renderer.enterSquadCam(this.state, targetUnit.uid, this.uiState, opts);
    if (!ok) return false;
    this.uiState.squadCamActive = true;
    this.uiState.squadCamUnitId = targetUnit.uid;
    const isLabyrinthIn = Boolean(
      isBakhmutPolygonScenario(this.state) ||
      this.isUnitInUrbanZone?.(this.state, targetUnit)
    );
    const isUavSqCam = Boolean(this.renderer?.renderer3d?._isUavSquadCamUnit?.(targetUnit));
    this.uiState.inLabyrinthQuarter = isLabyrinthIn && !isUavSqCam;
    // Defer WebAudio graph unlock/filter transitions off the click frame (0ms click lag!)
    const wantDiveSfx = !wasAlreadyInSquadCam && !opts?.noDiveSfx;
    const wantRadioClick = !opts?.silent;
    const wantLabAmb = isLabyrinthIn && !isUavSqCam;
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        soundEngine.resumeAudio?.();
        soundEngine.setSquadCamFilter(true, false);
        soundEngine.setLabyrinthAmbient(wantLabAmb, false);
        this._syncCanyonAtmosphereAudio(false);
        if (wantDiveSfx) soundEngine.playSquadCamDiveSfx?.();
        if (wantRadioClick) soundEngine.playRadioClick();
      });
    }
    this.ui?.setSquadCamVignette?.(!isUavSqCam, isLabyrinthIn && !isUavSqCam);
    this.ui?.noteSquadHudActivity?.();
    if (targetUnit.uid !== prevSelUid) {
      this._recomputeHighlights();
    }
    this._updateHoverContext();
    if (!wasAlreadyInSquadCam && targetUnit.uid === prevSelUid && typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        if (this.state && this.ui) this.ui.updateHud(this.state, this.uiState);
      });
    } else {
      this.ui.updateHud(this.state, this.uiState);
    }
    this._evaluateSquadCamRadioDispatch();
    return true;
  }

  exitSquadCam(immediate = false, opts = {}) {
    this._cancelAutoCycleTimer();
    this._manualSquadCamRearUid = null;
    const wasActive = this.isSquadCamActive() || Boolean(this.renderer?.renderer3d?.isSquadCamEngaged?.());
    this.uiState.squadCamActive = false;
    this.uiState.squadCamUnitId = null;
    this.uiState.inLabyrinthQuarter = false;
    this.uiState.assaultWeaponMode = 'mg';
    this.uiState.weaponSelectActive = false;
    this.uiState.weaponExplicitUid = null;
    this.uiState.weaponExplicitSlot = null;
    this.uiState.spotterAimMode = false;
    this.uiState.squadHqPickerOpen = false;
    this.uiState.squadRosterOpen = false;
    this._clearRecommendedWeaponSlot();
    this._lastSquadIncomingFireMs = 0;
    soundEngine.setSquadCamFilter(false, Boolean(immediate));
    soundEngine.setLabyrinthAmbient(false, Boolean(immediate));
    soundEngine.setCanyonAtmosphereAudio(false, 0, 0, Boolean(immediate));
    if (immediate) soundEngine.stopDiveSfx?.();
    this.ui?.clearSquadCamHitVignette?.();
    this.ui?.clearSquadCamFocusPulse?.();
    this.ui?.syncSquadEdgeThreats?.(null, false);
    this.ui?.setSquadCamVignette?.(false, false);
    this.clearHqRadioDispatch();
    if (opts?.manual && this.state?.selectedUnitId != null) {
      this._immersionManualOverrideUid = this.state.selectedUnitId;
    }
    const selExit = this.state ? getSelectedUnit(this.state) : null;
    if (this.state && selExit && selExit.alive && selExit.team === 'player') {
      const scSaved = this.renderer?.renderer3d?._squadCam?.savedCam;
      const camHome = this.renderer?.renderer3d?.camera;
      if (scSaved && camHome) {
        const mapW = Math.max(2, this.state.width || 18);
        const mapH = Math.max(2, this.state.height || 14);
        const uDefEx = getUnitType(selExit.typeId);
        const centerH = uDefEx?.chassis === 'air_high' ? 2.15 : (uDefEx?.chassis === 'air_low' ? 1.25 : 0.45);
        const uElev = isInBounds(this.state, selExit.x, selExit.y) ? (getElevation(this.state, selExit.x, selExit.y) || 0) : 0;
        const distEx = Number.isFinite(camHome.userCameraDistance)
          ? camHome.userCameraDistance
          : (Number.isFinite(scSaved.goalDistance) ? scSaved.goalDistance : (scSaved.distance || 24.0));
        const pitchEx = Number.isFinite(scSaved.goalPitch) ? scSaved.goalPitch : (scSaved.pitch || 0.72);
        const yawEx = Number.isFinite(scSaved.goalYaw) ? scSaved.goalYaw : (scSaved.yaw || 0);
        const tanHalf = Math.tan(((scSaved.fovDeg || camHome.fovDeg || 42) * 0.5) * (Math.PI / 180));
        const sinP = Math.max(0.35, Math.sin(pitchEx));
        const hudShift = (0.092 * distEx * tanHalf) / sinP;
        const optX = Math.max(1.6, Math.min(mapW * 2.0 - 1.6, (selExit.x + 0.5) * 2.0 + Math.sin(yawEx) * hudShift));
        const optZ = Math.max(1.8, Math.min(mapH * 2.0 + 1.15, (selExit.y + 0.5) * 2.0 + Math.cos(yawEx) * hudShift));
        const optY = uElev * 0.55 + centerH;
        scSaved.targetX = optX;
        scSaved.goalX = optX;
        scSaved.targetY = optY;
        scSaved.goalY = optY;
        scSaved.targetZ = optZ;
        scSaved.goalZ = optZ;
        scSaved.distance = distEx;
        scSaved.goalDistance = distEx;
        scSaved.pitch = pitchEx;
        scSaved.goalPitch = pitchEx;
        scSaved.yaw = yawEx;
        scSaved.goalYaw = yawEx;
        const horizEx = distEx * Math.cos(pitchEx);
        scSaved.eyeX = optX + Math.sin(yawEx) * horizEx;
        scSaved.eyeY = optY + distEx * Math.sin(pitchEx);
        scSaved.eyeZ = optZ + Math.cos(yawEx) * horizEx;
      }
    }
    if (this.renderer) {
      this.renderer.exitSquadCam(immediate);
    }
    if (wasActive && immediate && this.state && selExit && selExit.alive && selExit.team === 'player') {
      this.panToUnitWithRadius(selExit, [], true, { forceCenter: true, manualOverrideHqLock: true });
    }
    if (wasActive && !immediate) {
      soundEngine.playRadioClick();
    }
    if (this.state) {
      if (immediate) this._recomputeHighlights();
      this._updateHoverContext();
      this.ui.updateHud(this.state, this.uiState);
    }
    return wasActive;
  }

  toggleSquadCam() {
    if (this.isSquadCamActive()) {
      return this.exitSquadCam(false, { manual: true });
    }
    const autoActive = Boolean(this._autoBattle?.active || this._autoBattleActive);
    let sel = this.state ? getSelectedUnit(this.state) : null;
    if ((!sel || !sel.alive || sel.team !== 'player' || sel.typeId === 'hq_bunker' || (!autoActive && this._isRearOverviewOnlyUnit(sel))) && this.state?.units) {
      // During Auto-Battle, prefer any currently marching friendly unit first!
      const r3dLive = this.renderer?.renderer3d;
      const marchingAlly = autoActive
        ? this.state.units.find((u) => u && u.alive && u.team === 'player' && u.embarkedInId == null && u.typeId !== 'hq_bunker' && r3dLive?._unitMarches?.has?.(u.uid))
        : null;
      const firstCombat = marchingAlly || this.state.units.find(
        (u) => u && u.alive && u.team === 'player' && u.embarkedInId == null && u.typeId !== 'hq_bunker' && (autoActive || !this._isRearOverviewOnlyUnit(u))
      );
      if (firstCombat) {
        if (!autoActive) {
          this.selectUnit(firstCombat.uid, false);
        } else {
          setSelectedUnit(this.state, firstCombat.uid);
        }
        sel = firstCombat;
      }
    }
    if (!sel || !sel.alive || sel.team !== 'player' || sel.typeId === 'hq_bunker' || (!autoActive && this._isRearOverviewOnlyUnit(sel))) {
      return false;
    }
    this._immersionManualOverrideUid = null;
    const entered = this.enterSquadCam(sel.uid, { allowRearSupport: autoActive });
    if (entered) {
      this._lastSquadCamCutAtMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    }
    if (entered && autoActive) {
      const r3dSq = this.renderer?.renderer3d;
      const liveMarch = r3dSq?._unitMarches?.get?.(sel.uid);
      if (liveMarch && Number.isFinite(liveMarch.curYaw)) {
        r3dSq.directAutoBattleSquadCam?.(this.state, sel.uid, this.uiState, {
          desiredYaw: liveMarch.curYaw,
          transitionMs: 0
        });
      }
    }
    return entered;
  }

  rotateCameraStep(dir = 1) {
    if (!this.inGame || this.uiState.graphicsMode !== '3d') return false;
    const step = dir < 0 ? -1 : 1;
    this.clearHoverOnCameraRotate();
    this.ui?.updateHoverWarning?.(0, 0, '');
    if (this.isSquadCamActive()) {
      this.renderer?.stepSquadCamCardinal?.(step);
    } else {
      const r3d = this.renderer?.renderer3d;
      if (r3d?.camera && typeof r3d.stepOverviewCardinal === 'function') {
        const selU = (!this._turnEndPullbackDone && this.state) ? getSelectedUnit(this.state) : null;
        r3d.stepOverviewCardinal(step, this.state, selU);
      } else {
        this.renderer?.orbit3D?.(step * (Math.PI * 0.5), 0);
      }
    }
    return true;
  }

  zoomCameraStep(factor = 1.095, opts = null) {
    if (!this.inGame || !this.renderer) return false;
    this.clearHoverOnCameraRotate?.();
    this.ui?.updateHoverWarning?.(0, 0, '');
    const r3d = this.renderer?.renderer3d;
    if (this.uiState.graphicsMode === '3d' && r3d?.available) {
      let changed = false;
      if (this.isSquadCamActive()) {
        changed = Boolean(r3d.adjustSquadCamZoom?.(factor));
      } else {
        changed = Boolean(r3d.zoomOverviewAtCursor?.(factor, null, null, this.state, {
          fromDock: opts?.fromDock !== false,
          fromHold: Boolean(opts?.fromHold)
        }));
      }
      this.ui?.syncCamDockZoomLimits?.(r3d.getCameraZoomLimitState?.(this.state));
      return changed;
    }
    const rect = this.renderer.canvas?.getBoundingClientRect?.();
    const cx = rect ? rect.width * 0.5 : 640;
    const cy = rect ? rect.height * 0.5 : 360;
    this.renderer.zoomBy?.(factor, cx, cy, this.state);
    return true;
  }

  _lockDarkNightPreset() {
    if (typeof localStorage !== 'undefined') {
      const legacyKeys = [
        'gz_stage3_weather',
        'gz_weather_preset',
        'gz_lighting_preset',
        'gz_time_of_day',
        'stage3Weather',
        'weatherPreset',
        'lightingPreset',
        'timeOfDay'
      ];
      for (let i = 0; i < legacyKeys.length; i++) {
        try { localStorage.removeItem(legacyKeys[i]); } catch {}
      }
    }
    if (this.uiState) this.uiState.stage3Weather = 'snow';
    this.renderer?.setStage3Weather?.('snow');
    return 'snow';
  }

  getStage3Weather() {
    return 'snow';
  }

  setStage3Weather(_preset = 'snow') {
    return this._lockDarkNightPreset();
  }

  cycleStage3Weather() {
    return this._lockDarkNightPreset();
  }

  getSquadCamAudioState() {
    return soundEngine.getSquadCamAudioState();
  }

  getCanyonAudioState() {
    return soundEngine.getCanyonAudioState();
  }

  _clearRecommendedWeaponSlot() {
    if (this._recWeaponTimer) {
      clearTimeout(this._recWeaponTimer);
      this._recWeaponTimer = null;
    }
    if (this.uiState) {
      this.uiState.recommendedWeaponSlotId = null;
      this.uiState.recommendedWeaponUntilMs = 0;
    }
  }

  /**
   * Gently highlight a recommended available weapon slot on #assault-weapon-dock for 1.5s
   * after an incompatible-target click (zero selection loss, auto-clears cleanly).
   */
  _recommendWeaponSlot(slotDomId, durationMs = 1500) {
    this._clearRecommendedWeaponSlot();
    if (!slotDomId || !this.uiState) return;
    this.uiState.recommendedWeaponSlotId = slotDomId;
    this.uiState.recommendedWeaponUntilMs = Date.now() + durationMs;
    if (this.state) this.ui.updateHud(this.state, this.uiState);
    this._recWeaponTimer = setTimeout(() => {
      this._recWeaponTimer = null;
      if (this.uiState && this.uiState.recommendedWeaponSlotId === slotDomId) {
        this.uiState.recommendedWeaponSlotId = null;
        this.uiState.recommendedWeaponUntilMs = 0;
        if (this.state) this.ui.updateHud(this.state, this.uiState);
      }
    }, durationMs + 40);
  }

  /**
   * Switch Assault (`ass`) street-combat weapon tool inside Squad Cam ('mg' | 'grenade' | 'rpg').
   * Triggers ~220ms 3D equipment-swap animation & procedural weapon-swap SFX (0 GC, 0 anchor drift).
   * Strictly presentation/controller layer (zero edits to src/core/).
   */
  _rejectJammedRadio(u, x = null, y = null) {
    const s = this.state;
    if (u?.team !== 'player' || !u.alive || !radioLinkBlocked(s, u, this.uiState, x ?? u.x, y ?? u.y)) return false;
    this.ui.showClickFeedback(null, null, t(s.lang, 'fail.ew_jammed'), t(s.lang, 'hud6a.radio_jammed_hint'), 'warn', 2200);
    return true;
  }

  setAssaultWeaponMode(mode, opts = {}) {
    const valid = mode === 'grenade' || mode === 'rpg' || mode === 'knife' ? mode : 'mg';
    const su = this.state ? getSelectedUnit(this.state) : null;
    if (this.state && su && su.alive && su.team === 'player' && !opts?.force) {
      if (!opts.silent && !opts.clearExplicit && this._rejectJammedRadio(su)) return this.uiState.assaultWeaponMode || 'mg';
      if ((valid === 'grenade' || valid === 'rpg') && su.typeId !== 'ass' &&
          !(valid === 'grenade' && hasFragPresentation(su) && this.renderer?.renderer3d?.available)) {
        return this.uiState.assaultWeaponMode || 'mg';
      }
      const isSupportDock = su.typeId === 'ew' || su.typeId === 'rer_station' || su.typeId === 'supply_truck';
      // Stage 2.16b Node 3.1: Clicking an already-armed manual weapon tile (`2 ГРАНАТА` / `3 РПГ` / explicit `1 АВТОМАТ`) toggles it back OFF cleanly!
      if (!opts?.clearExplicit && !opts?.silent) {
        if ((valid === 'grenade' || valid === 'rpg') && this.uiState.assaultWeaponMode === valid && this.uiState.weaponSelectActive) {
          soundEngine.playUiClick();
          this.uiState.hoverWeaponPreview = null;
          return this.setAssaultWeaponMode('mg', { clearExplicit: true });
        }
        if (valid === 'mg' && !isSupportDock && this.uiState.weaponExplicitUid === su.uid && this.uiState.weaponExplicitSlot === 'mg') {
          soundEngine.playUiClick();
          this.uiState.hoverWeaponPreview = null;
          if (this.state.activeActionMode === 'fpv_launch' || this.state.activeActionMode === 'fire_mode') {
            setActionMode(this.state, 'normal');
          }
          return this.setAssaultWeaponMode('mg', { clearExplicit: true });
        }
      }
      // A deployed dome stays online through the opposing activation.
      if (valid === 'mg' && (su.typeId === 'ew' || su.typeId === 'rer_station') && !opts?.clearExplicit) {
        if (!opts?.silent && !this.aiRunning && !this._autoBattleActive && !this._autoBattle?.active) {
          if (su.typeId === 'ew' && !su.ewActive) return this.handleUnitActionButton('activate_ew');
          soundEngine.playRadioClick?.();
          this.ui?.showClickFeedback?.(null, null, t(this.state.lang || 'ru', 'hud6a.ew_passive_toast'), '', 'ok', 2400);
        }
        return this.uiState.assaultWeaponMode || 'mg';
      }
      const outOfBat = Boolean(su.maxBattery != null && su.maxBattery > 0 && (su.battery ?? 0) <= 0);
      if (valid === 'grenade' || valid === 'rpg' || (valid === 'mg' && !isSupportDock && !opts?.clearExplicit)) {
        const chk = canUnitUseWeaponSlot(this.state, su, valid === 'grenade' && hasFragPresentation(su) ? 'mg' : valid);
        if (!chk.ok || outOfBat) {
          if (!opts?.silent) {
            soundEngine.playAlert('warn');
            const lang = this.state.lang || 'ru';
            const suDef = getUnitType(su.typeId);
            const curAp = Math.max(0, Math.floor((su.ap || 0) + 1e-6));
            const maxAp = Math.max(1, Math.round(su.maxMoveAp || suDef?.maxMoveAp || su.maxAp || suDef?.ap || 3));
            const msg = outOfBat
              ? t(lang, 'fail.no_battery')
              : (chk.reason === 'no_ammo'
                ? t(lang, 'hud6a.out_of_ammo_toast')
                : (curAp <= 0
                  ? t(lang, 'hud6a.no_ap_exact_toast', { max: maxAp })
                  : t(lang, 'hud6a.not_enough_ap_exact_toast', { ap: curAp, max: maxAp })));
            this.ui?.pulseBlockedFeedback?.(`hud6a-w-${valid}`, su.uid);
            this.ui?.showClickFeedback?.(null, null, msg, '', 'warn', 2400, { anchor: 'dock' });
          }
          this.ui?.invalidateHud6aCache?.();
          this.ui.updateHud(this.state, this.uiState);
          return this.uiState.assaultWeaponMode || 'mg';
        }
        if (valid === 'mg' && (su.typeId === 'mor' || su.typeId === 'mortar') && !opts?.silent && !opts?.clearExplicit) {
          const mortarHint = this.ui?._computeMortarNoSpotBannerText?.(this.state, this.uiState, this.state.lang || 'ru');
          if (mortarHint) {
            soundEngine.playAlert('warn');
            this.ui?.showClickFeedback?.(null, null, mortarHint, '', 'warn', 2600, { anchor: 'dock' });
          }
        }
      }
    }
    this.uiState.assaultWeaponMode = valid;
    this.uiState.weaponSelectActive = valid !== 'mg' && !opts?.clearExplicit;
    if (!opts?.silent && !opts?.clearExplicit && su) {
      this.uiState.weaponExplicitUid = su.uid;
      this.uiState.weaponExplicitSlot = valid;
      if ((valid === 'mg' || valid === 'grenade') && (su.typeId === 'fpv' || su.typeId === 'fpv_fiber')) {
        setActionMode(this.state, 'fpv_launch');
      }
    } else if (opts?.clearExplicit) {
      this.uiState.weaponExplicitUid = null;
      this.uiState.weaponExplicitSlot = null;
    }
    this._clearRecommendedWeaponSlot();
    if (this.state && (valid === 'grenade' || valid === 'rpg')) {
      const hovNow = this.state.hoverTile;
      let keepInitialHover = false;
      if (
        hovNow &&
        !this._pointerOverHudOverlay &&
        su &&
        su.alive &&
        isInBounds(this.state, hovNow.x, hovNow.y) &&
        !(hovNow.x === su.x && hovNow.y === su.y)
      ) {
        const effR = CombatSystem.getEffectiveAttackRange(this.state, su, su.typeId === 'ass' ? { weaponMode: valid } : null);
        const maxR = effR?.maxRange || (valid === 'rpg' ? 3 : 2);
        const minR = effR?.minRange || 1;
        const dHov = MapEngine.manhattanDist(su.x, su.y, hovNow.x, hovNow.y);
        const losBlocker = MapEngine.findLosBlocker?.(this.state, su.x, su.y, hovNow.x, hovNow.y) || null;
        const losOk = !losBlocker && MapEngine.hasLos(this.state, su.x, su.y, hovNow.x, hovNow.y);
        const occU = getUnitAt(this.state, hovNow.x, hovNow.y);
        const allyOcc = Boolean(occU && occU.alive && occU.team === 'player');
        const tlObj = getTile(this.state, hovNow.x, hovNow.y);
        const solidBlind = Boolean(tlObj && tlObj.type === 'urban_block' && !(valid === 'rpg' && CombatSystem.canRpgBreachTile?.(this.state, su, hovNow.x, hovNow.y)));
        keepInitialHover = dHov >= minR && dHov <= maxR && !allyOcc &&
          (isDropCrew(su.typeId, getUnitType(su.typeId)) || (losOk && !solidBlind));
      }
      if (!keepInitialHover) {
        this._lastHoverKey = '';
        setHoverTile(this.state, null);
      }
    }
    if (!opts?.silent) {
      this.uiState.lastWeaponSelectId = valid;
      this.uiState.lastWeaponSelectTs = Date.now();
      const camUid = this.uiState.squadCamUnitId ?? su?.uid ?? null;
      if (camUid != null && this.isSquadCamActive()) {
        this.renderer?.triggerWeaponSwapAnim3D?.(camUid, valid);
      }
      soundEngine.playWeaponSwap?.(valid);
    }
    if (this.state) {
      this._recomputeHighlights();
      this._updateHoverContext();
      this.ui?.invalidateHud6aCache?.();
      this.ui.updateHud(this.state, this.uiState);
    }
    return valid;
  }

  /**
   * Explicitly arm close-quarters Knife mode from the weapon dock or hotkey [4].
   * NEVER auto-triggers on movement or proximity — player must arm Knife AND click the target!
   */
  armAssaultKnifeMode() {
    const s = this.state;
    if (!s || s.over || s.activeTeam !== 'player' || this.aiRunning) return false;
    const su = getSelectedUnit(s);
    if (!su || !su.alive || su.team !== 'player' || (su.typeId !== 'ass' && su.typeId !== 'inf')) return false;
    const lang = s.lang || this.ui?.lang || 'ru';
    const adjFpv = this.findAdjacentEnemyFpvFiber(s, su);
    if (!adjFpv || getAvailableCombatAp(su) < 1) {
      soundEngine.playWeaponSwap?.('knife');
      if (this.isSquadCamActive()) this.renderer?.triggerWeaponSwapAnim3D?.(su.uid, 'knife');
      const hasNearArmor = (s.units || []).some(
        (eu) => eu && eu.alive && eu.team !== su.team &&
          Math.max(Math.abs(eu.x - su.x), Math.abs(eu.y - su.y)) <= 3 &&
          (eu.typeId === 'tnk' || eu.typeId === 'apc' || eu.typeId === 'ifv' || (getUnitType(eu.typeId)?.armor || 0) >= 20)
      );
      this.ui.showClickFeedback(
        null,
        null,
        t(lang, 'weapon_hint.knife_only_fpv_t'),
        t(lang, 'weapon_hint.knife_only_fpv_a'),
        'info'
      );
      this._recommendWeaponSlot(
        su.typeId === 'inf' ? 'btn-class-slot-inf_fire' : (hasNearArmor ? 'btn-ass-weapon-rpg' : 'btn-ass-weapon-mg'),
        1500
      );
      return false;
    }
    this.setAssaultWeaponMode('knife');
    return true;
  }

  /**
   * Execute a context-aware Dota/Lineage 74×74 slot (1-4) for Infantry, Tank, APC/IFV, MANPADS, or FPV in SquadCam.
   */
  triggerSquadClassSlot(slotNum, explicitActionId = null, explicitSlotId = null) {
    const s = this.state;
    if (!s || s.over || s.activeTeam !== 'player' || this.aiRunning) return false;
    const su = getSelectedUnit(s);
    if (!su || !su.alive || su.team !== 'player') return false;
    if (su.typeId === 'ass') {
      if (slotNum === 1) { this.setAssaultWeaponMode('mg'); return true; }
      if (slotNum === 2) { this.setAssaultWeaponMode('grenade'); return true; }
      if (slotNum === 3) { this.setAssaultWeaponMode('rpg'); return true; }
      if (slotNum === 4) {
        this.armAssaultKnifeMode();
        return true;
      }
      return false;
    }
    if (su.typeId === 'inf' && slotNum === 4) {
      this.armAssaultKnifeMode();
      return true;
    }
    let actionId = explicitActionId;
    let slotId = explicitSlotId;
    if (!actionId && typeof document !== 'undefined') {
      const btn = document.querySelector(`#assault-weapon-dock button[data-slot-num="${slotNum}"]`);
      if (btn) {
        actionId = btn.dataset.actionId || null;
        slotId = btn.dataset.slotId || null;
      }
    }
    if (!actionId) return false;
    const swapKind = slotId === 'tnk_smoke' || actionId === 'smoke'
      ? 'smoke'
      : (slotId === 'manpads_fire' ? 'manpads' : (slotId === 'tnk_main' ? 'cannon' : (slotId === 'apc_cannon' ? 'autocannon' : 'mg')));
    if (this.isSquadCamActive()) {
      this.renderer?.triggerWeaponSwapAnim3D?.(su.uid, swapKind);
    }
    soundEngine.playWeaponSwap?.(swapKind);
    this._clearRecommendedWeaponSlot();
    this.uiState.lastWeaponSelectId = slotId || actionId;
    this.uiState.lastWeaponSelectTs = Date.now();
    this.uiState.classSubMode = slotId || null;
    this.handleUnitActionButton(actionId);
    return true;
  }

  _computeAssaultWeaponProfile(state, attacker, tx, ty, baseDamage, baseCoverPct, mode) {
    const dmg0 = Math.max(1, Math.round(Number(baseDamage) || 0));
    const cov0 = Math.max(0, Math.round(Number(baseCoverPct) || 0));
    const m = mode === 'grenade' || mode === 'rpg' ? mode : 'mg';
    const defUnit = getUnitAt(state, tx, ty);
    const defType = defUnit ? getUnitType(defUnit.typeId) : null;
    const tgtTile = getTile(state, tx, ty);
    const distM = Math.abs((attacker?.x ?? 0) - tx) + Math.abs((attacker?.y ?? 0) - ty);
    const grenMaxRange = GAME_CONSTANTS.ASSAULT_GRENADE_MAX_RANGE || 2;
    const rpgMaxRange = GAME_CONSTANTS.ASSAULT_RPG_MAX_RANGE || 3;
    const isCoverFort = Boolean(
      defUnit?.entrenched ||
      (tgtTile && (tgtTile.type === 'building' || tgtTile.type === 'urban_block' || tgtTile.type === 'ruins' || tgtTile.type === 'trench' || tgtTile.type === 'bunker'))
    );
    const isHeavyTankArmor = Boolean(
      defUnit && defType && !defType.staticObj && (defUnit.typeId === 'tnk' || (defType.armor || 0) >= 2)
    );
    const isArmorOrVeh = Boolean(
      defUnit &&
      defType &&
      (
        defUnit.typeId === 'tnk' ||
        defUnit.typeId === 'ifv' ||
        defUnit.typeId === 'apc' ||
        defUnit.typeId === 'art' ||
        defUnit.typeId === 'mrl' ||
        defUnit.typeId === 'aa' ||
        defUnit.typeId === 'supply_truck' ||
        (defType.armor || 0) >= 1 ||
        defType.chassis === 'tracked' ||
        defType.chassis === 'wheeled'
      )
    );
    const isFortUnit = Boolean(defUnit && (defUnit.typeId === 'for' || defUnit.typeId === 'hq_bunker' || tgtTile?.type === 'bunker'));
    const hasTrophyCharge = Boolean(attacker && this.uiState?.trophyChargeUnitIds?.has?.(attacker.uid));
    const trophyBonus = hasTrophyCharge ? 14 : 0;

    if (m === 'grenade') {
      const outOfRange = distM > grenMaxRange;
      if (outOfRange) {
        return {
          mode: 'grenade',
          labelKey: 'ass_weapon.grenade',
          bonusDmg: 0,
          expectedDamage: dmg0,
          coverPct: cov0,
          outOfRange: true,
          trophyBoosted: false
        };
      }
      if (isHeavyTankArmor) {
        const gMax = GAME_CONSTANTS.ASSAULT_GRENADE_TANK_MAX_DMG || 14;
        const gMin = GAME_CONSTANTS.ASSAULT_GRENADE_TANK_MIN_DMG || 10;
        const clampedDmg = Math.max(gMin, Math.min(gMax, dmg0));
        return {
          mode: 'grenade',
          labelKey: 'ass_weapon.grenade',
          bonusDmg: 0,
          expectedDamage: clampedDmg,
          coverPct: cov0,
          outOfRange: false,
          trophyBoosted: false
        };
      }
      const bonusDmg = (isCoverFort
        ? Math.max(10, Math.round(dmg0 * 0.45) + 8)
        : 6) + trophyBonus;
      const effCoverPct = isCoverFort ? Math.round(cov0 * 0.25) : cov0;
      return {
        mode: 'grenade',
        labelKey: 'ass_weapon.grenade',
        bonusDmg,
        expectedDamage: dmg0 + bonusDmg,
        coverPct: effCoverPct,
        outOfRange: false,
        trophyBoosted: trophyBonus > 0
      };
    }

    if (m === 'rpg') {
      const outOfRange = distM > rpgMaxRange;
      // Core CombatSystem already applies full PG-7V shaped-charge damage against armor (2-hit tank kill);
      // avoid double-adding extra armor bonus on top of core damage!
      const isCoreRpgArmor = Boolean(defUnit && defType && !defType.staticObj && (defUnit.typeId === 'tnk' || (defType.armor || 0) >= 1));
      const bonusDmg = (isCoreRpgArmor
        ? 0
        : isArmorOrVeh
          ? Math.max(18, Math.round(dmg0 * 1.15) + 18)
          : (isFortUnit || isCoverFort)
            ? 12
            : 4) + trophyBonus;
      const effCoverPct = (isFortUnit || isCoverFort) ? Math.round(cov0 * 0.5) : cov0;
      return {
        mode: 'rpg',
        labelKey: 'ass_weapon.rpg',
        bonusDmg,
        expectedDamage: dmg0 + bonusDmg,
        coverPct: effCoverPct,
        outOfRange,
        trophyBoosted: trophyBonus > 0
      };
    }

    return {
      mode: 'mg',
      labelKey: 'ass_weapon.mg',
      bonusDmg: 0,
      expectedDamage: dmg0,
      coverPct: cov0,
      outOfRange: false,
      trophyBoosted: false
    };
  }

  _applyAssaultWeaponToCallouts(state, su, callouts, opts = null) {
    if (!state || !callouts || !Array.isArray(callouts.available)) return callouts;
    const isAssStreet = Boolean(su && this.isSquadCamActive() && su.typeId === 'ass' && su.team === 'player');
    const isFireSupport = Boolean(
      opts?.hqMode === 'hq_artillery' ||
      (su && su.team === 'player' && (su.typeId === 'mor' || su.typeId === 'mrl' || su.typeId === 'art'))
    );
    const mode = this.uiState.assaultWeaponMode || 'mg';
    for (let i = 0; i < callouts.available.length; i++) {
      const item = callouts.available[i];
      if (isAssStreet) {
        const prof = this._computeAssaultWeaponProfile(state, su, item.x, item.y, item.expectedDamage, item.coverPct, mode);
        item.expectedDamage = prof.expectedDamage;
        item.coverPct = prof.coverPct;
        item.weaponMode = prof.mode;
        item.weaponLabelKey = prof.labelKey;
        item.weaponOutOfRange = prof.outOfRange;
        item.trophyBoosted = Boolean(prof.trophyBoosted);
      }
      if (isFireSupport && this._isTileSpotterDesignated(item.x, item.y, item.unitId)) {
        const spotBonus = this._computeSpotterBonusDamage(item.expectedDamage);
        item.expectedDamage = (Number(item.expectedDamage) || 0) + spotBonus;
        item.spotterDesignated = true;
        item.spotterBonusDmg = spotBonus;
      }
      if (su && su.team === 'player') {
        const guardBonus = this._computeGuardDamageBonus(su.uid, item.expectedDamage);
        if (guardBonus > 0) {
          item.expectedDamage = (Number(item.expectedDamage) || 0) + guardBonus;
          item.guardBoosted = true;
          item.guardBonusDmg = guardBonus;
        }
      }
      const defU = item.unitId != null ? getUnitById(state, item.unitId) : getUnitAt(state, item.x, item.y);
      if (defU) {
        item.isLethal = item.expectedDamage >= (defU.hp || 0);
      }
    }
    return callouts;
  }

  /**
   * Reset all Шаг 2 street tactical statuses (Overwatch, Spotter designation, Trophy charges, POIs).
   */
  _resetStreetTacticalState() {
    if (!this.uiState) return;
    this.uiState.streetOverwatchIds = new Set();
    this.uiState.spotterAimMode = false;
    this.uiState.spotterTarget = null;
    this.uiState.trophyChargeUnitIds = new Set();
    this.uiState.pois = [];
    this.uiState.foundIntelMap = null;
    this.ui?.closeIntelMapModal?.(true);
    this.uiState.unitVeterancy = new Map();
    this.uiState.assaultSpecialAmmo = new Map();
    this.uiState.inLabyrinthQuarter = false;
    this._lastStreetOverwatchIntercept = null;
    this._lastSectorClearTurn = -1;
    this._lastRadioEvents = [];
    this._lastPoiSearchResult = null;
    this._lastRankUpEvent = null;
    this._lastCoverMitigation = null;
    this._lastKnifeCutResult = null;
    soundEngine.setLabyrinthAmbient(false, true);
    if (this.renderer?.canvas) {
      this.renderer.canvas.style.cursor = '';
    }
  }

  /**
   * Assign named tactical callsigns («Алмаз-1»…«Алмаз-4» / "Diamond-1"…"Diamond-4")
   * to player Assault squads strictly in controller/presentation layer (zero edits to src/core/).
   */
  _assignDemoSquadCallsigns(state) {
    if (!state || !Array.isArray(state.units)) return;
    if (!this.uiState.assaultSpecialAmmo) this.uiState.assaultSpecialAmmo = new Map();
    this.uiState.assaultSpecialAmmo.clear();
    const assUnits = state.units
      .filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass')
      .sort((a, b) => (a.x - b.x) || (a.uid - b.uid));
    for (let i = 0; i < assUnits.length; i++) {
      const u = assUnits[i];
      u.callsignKey = 'callsign.diamond';
      u.callsignNum = i + 1;
      u.callsignForceNum = true;
      this.uiState.assaultSpecialAmmo.set(u.uid, { grenade: 2, rpg: 2 });
    }
  }

  /**
   * Manual-camera-preserving labyrinth HUD/ambient sync for `bakhmut_polygon`:
   * Stage 2 (v1.2-unified-3d): NEVER auto-enters or auto-exits SquadCam on y <= 9 / y >= 10.
   * Only syncs vignette, ambient, and active squad follow when the player is already manually in SquadCam.
   */
  /**
   * Stage 2.10b Node 2: Mortar & rear/support echelon units stay in Overview on selection
   * (card click, map click, Tab, or auto-switch) without unsolicited SquadCam jumps.
   * Manual SquadCam toggle via [V] / camera button remains 100% available.
   */
  _syncUavSquadCamButtonState(state, uiState) {
    if (typeof document === 'undefined' || !state || state.over) return;
    const sel = getSelectedUnit(state);
    if (!sel || !sel.alive || sel.team !== 'player') return;
    if (sel.typeId !== 'fpv' && sel.typeId !== 'fpv_fiber' && sel.typeId !== 'mor' && sel.typeId !== 'mortar') return;
    const sqOn = Boolean(uiState?.squadCamActive);
    if (sqOn) return;
    const dockBtn = document.getElementById('hud6a-cam-mode-btn') || document.getElementById('hud6a-dock-immersion');
    if (dockBtn && dockBtn.disabled) {
      dockBtn.disabled = false;
      dockBtn.classList.remove('is-disabled');
      dockBtn.setAttribute('aria-disabled', 'false');
    }
    const topBtn = document.getElementById('hud6a-btn-cam');
    if (topBtn && topBtn.disabled) {
      topBtn.disabled = false;
      topBtn.classList.remove('is-disabled');
      topBtn.setAttribute('aria-disabled', 'false');
    }
  }

  _isRearOverviewOnlyUnit(u) {
    if (!u) return true;
    const tid = u.typeId;
    if (
      tid === 'mrl' ||
      tid === 'mlrs' ||
      tid === 'art' ||
      tid === 'ew' ||
      tid === 'rer_station' ||
      tid === 'supply_truck' ||
      tid === 'hq_bunker' ||
      tid === 'uav' ||
      tid === 'rec'
    ) {
      return true;
    }
    return Boolean(getUnitType(tid)?.staticObj);
  }

  _syncPolygonLabyrinthCamera(opts = {}) {
    const s = this.state;
    if (!s || !isBakhmutPolygonScenario(s) || s.over || s.activeTeam !== 'player' || this.uiState.graphicsMode !== '3d') {
      return false;
    }
    const su = getSelectedUnit(s);
    const hasAlivePlayerSel = Boolean(su && su.alive && su.team === 'player');
    const inside = Boolean(hasAlivePlayerSel && isInsidePolygonQuarter(s, su.x, su.y));
    const sqActive = Boolean(this.isSquadCamActive());
    if (sqActive && hasAlivePlayerSel && this._isRearOverviewOnlyUnit(su)) {
      this.exitSquadCam(false, { silent: Boolean(opts?.silent) });
      return false;
    }
    this.uiState.inLabyrinthQuarter = Boolean(sqActive && inside);
    if (sqActive && hasAlivePlayerSel) {
      if (this.renderer?.getSquadCamTelemetry?.()?.unitId !== su.uid || this.uiState.squadCamUnitId !== su.uid) {
        this.uiState.squadCamActive = true;
        this.uiState.squadCamUnitId = su.uid;
        this.renderer.enterSquadCam(s, su.uid, this.uiState);
        soundEngine.setLabyrinthAmbient(inside, false);
        if (!opts?.silent) {
          soundEngine.playContactFocusTick(this._tilePan(su.x, su.y), 'sector');
        }
        this.ui?.setSquadCamVignette?.(true, inside);
        this._recomputeHighlights();
        this._updateHoverContext();
        this.ui.updateHud(s, this.uiState);
      } else {
        this.renderer?.renderer3d?.ensureSquadCamInwardOnTileChange?.(s, su, this.uiState);
        soundEngine.setLabyrinthAmbient(inside, false);
        this.ui?.setSquadCamVignette?.(true, inside);
      }
      return true;
    }
    soundEngine.setLabyrinthAmbient(false, false);
    this.ui?.setSquadCamVignette?.(false, false);
    return false;
  }

  /**
   * Context close-quarters Knife / Fiber-Optic Cut (`ass` vs adjacent enemy `fpv_fiber`, cheb <= 1).
   * Silently neutralizes the drone at point-blank range (1 AP, +100 XP).
   */
  findAdjacentEnemyFpvFiber(s, u) {
    if (!s || !u || !u.alive || u.team !== 'player' || (u.typeId !== 'ass' && u.typeId !== 'inf')) return null;
    return (s.units || []).find(
      (eu) => eu && eu.alive && eu.embarkedInId == null && eu.team === 'enemy' && eu.typeId === 'fpv_fiber' &&
        Math.max(Math.abs(eu.x - u.x), Math.abs(eu.y - u.y)) <= 1
    ) || null;
  }

  executeAssaultKnifeCut(uid = null, targetX = null, targetY = null) {
    const s = this.state;
    if (!s || s.over || s.activeTeam !== 'player' || this.aiRunning) return { ok: false };
    const u = uid != null ? getUnitById(s, uid) : getSelectedUnit(s);
    if (!u || !u.alive || u.team !== 'player' || (u.typeId !== 'ass' && u.typeId !== 'inf')) return { ok: false };
    if (getUtilityAp(u) < 1) return { ok: false, reason: 'no_ap' };
    let tgt = null;
    if (targetX != null && targetY != null) {
      const chk = CombatSystem.canKnifeCutFiber(s, u, targetX, targetY);
      if (!chk.ok) {
        return { ok: false, reason: 'fiber_only', reasonKey: chk.reasonKey || 'weapon_hint.knife_fiber_only_short' };
      }
      if (chk.kind === 'tile_fiber') {
        const ft = getTile(s, targetX, targetY);
        if (ft) ft.hasFiberCable = false;
        this.uiState.assaultWeaponMode = 'mg';
        spendCombatAp(u, 1);
        const langT = s.lang || this.ui?.lang || 'ru';
        const tileKnifeFx = this.renderer?.renderer3d?.spawnAssaultWeaponFx3D?.(s, 'knife', u.x, u.y, targetX, targetY, {
          attackerUid: u.uid,
          kind: 'tile_fiber'
        });
        const tileCutMs = tileKnifeFx?.impactDelayMs ?? 110;
        this.renderer?.scheduleMatchAudio?.(tileCutMs, () => soundEngine.playKnifeCut(this._tilePan(targetX, targetY)));
        this.renderer?.spawnFloatingText?.(targetX, targetY, t(langT, 'combat.fiber_cut_float'), '#fca5a5', tileCutMs + 10, 1900);
        this._lastKnifeCutResult = { ok: true, shooterId: u.uid, targetId: null, x: targetX, y: targetY, kind: 'tile_fiber' };
        this._recomputeHighlights();
        this._updateHoverContext();
        this.ui.updateHud(s, this.uiState);
        return this._lastKnifeCutResult;
      }
      tgt = chk.target;
    } else {
      tgt = this.findAdjacentEnemyFpvFiber(s, u);
    }
    if (!tgt) return { ok: false, reason: 'fiber_only', reasonKey: 'weapon_hint.knife_fiber_only_short' };
    this.uiState.assaultWeaponMode = 'mg';

    const lang = s.lang || this.ui?.lang || 'ru';
    if (this.isSquadCamActive()) this.renderer?.resetSquadCamOrbit?.();
    spendCombatAp(u, 1);
    const dealt = tgt.hp || tgt.maxHp || 35;
    tgt.hp = 0;
    tgt.alive = false;
    u.kills = (u.kills || 0) + 1;

    const knifeFx = this.renderer?.renderer3d?.spawnAssaultWeaponFx3D?.(s, 'knife', u.x, u.y, tgt.x, tgt.y, {
      attackerUid: u.uid,
      targetUid: tgt.uid,
      kind: 'fpv_fiber'
    });
    const knifeImpactMs = knifeFx?.impactDelayMs ?? 110;
    this.renderer?.scheduleMatchAudio?.(knifeImpactMs, () => soundEngine.playKnifeCut(this._tilePan(tgt.x, tgt.y)));
    this.renderer?.spawnCombatEvents?.([{ type: 'damage', x: tgt.x, y: tgt.y, damage: dealt, killed: true }], lang, {
      fixedImpactMs: knifeImpactMs,
      immediate: true,
      skipGenericProjectile: true
    });
    if (this.isSquadCamActive()) {
      this.renderer?.spawnHitMarker?.(tgt.x, tgt.y, { killed: true, weaponMode: 'knife', delayMs: knifeImpactMs, durationMs: 220 });
    }
    this.renderer?.spawnFloatingText?.(tgt.x, tgt.y, t(lang, 'combat.fiber_cut_float'), '#fca5a5', knifeImpactMs + 10, 2100);
    const csKnife = this._formatUnitCallsign(u, lang);
    this._emitStreetTacticalRadio('radio.fiber_cut_cs', { callsign: csKnife }, 2400, { pan: this._tilePan(tgt.x, tgt.y) });
    this._checkSectorClearRitual(u, { deferTextOnly: true });
    this._pushCombatLog({
      x: tgt.x,
      y: tgt.y,
      kind: 'kill',
      key: 'log.ev.fiber_cut',
      params: {
        unit: t(lang, getUnitType(u.typeId)?.nameKey || 'unit.ass.name'),
        x: u.x,
        y: u.y,
        tx: tgt.x,
        ty: tgt.y
      }
    });
    this.awardUnitXp(u.uid, 100, 'knife_fiber_cut');
    this._lastKnifeCutResult = { ok: true, shooterId: u.uid, targetId: tgt.uid, x: tgt.x, y: tgt.y };
    this._recomputeHighlights();
    if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
    this._updateHoverContext();
    this.ui.updateHud(s, this.uiState);
    const vic = this._checkVictoryWithSectorCollapse(s);
    if (vic?.over || s.over) this._finishMatch();
    return this._lastKnifeCutResult;
  }

  /**
   * Step 4: Execute RPG Wall / Locked Compound Gate Breach at `(targetX, targetY)`.
   * Converts `urban_block` / `building` / `barricade` into a passable breached opening (`ruins`),
   * plays 3D rocket launch + dense concrete breach burst + instant terrain mesh rebuild & LoS/nav refresh!
   */
  executeRpgWallBreach(uid = null, targetX = null, targetY = null) {
    const s = this.state;
    if (!s || s.over || s.activeTeam !== 'player' || this.aiRunning) return { ok: false };
    const u = uid != null ? getUnitById(s, uid) : getSelectedUnit(s);
    if (!u || !u.alive || u.team !== 'player') return { ok: false };
    const rpgChk = canUnitUseWeaponSlot(s, u, 'rpg');
    if (!rpgChk.ok) {
      soundEngine.playAlert('warn');
      this.uiState.assaultWeaponMode = 'mg';
      this.ui?.invalidateHud6aCache?.();
      this.ui.updateHud(s, this.uiState);
      return { ok: false, reason: rpgChk.reason || 'no_ap', need: rpgChk.cost };
    }
    if (!CombatSystem.canRpgBreachTile(s, u, targetX, targetY)) return { ok: false, reason: 'not_breachable' };

    const lang = s.lang || this.ui?.lang || 'ru';
    if (u.typeId === 'ass') {
      if (!this.uiState.assaultSpecialAmmo) this.uiState.assaultSpecialAmmo = new Map();
      let pool = this.uiState.assaultSpecialAmmo.get(u.uid);
      if (!pool) {
        pool = { grenade: u.grenadeAmmo ?? 2, rpg: u.rpgAmmo ?? 2 };
        this.uiState.assaultSpecialAmmo.set(u.uid, pool);
      } else if (u.maxRpgAmmo != null) {
        pool.rpg = Math.max(0, u.rpgAmmo ?? 0);
      }
      if ((pool.rpg || 0) <= 0) {
        soundEngine.playAlert('warn');
        this.ui?.showClickFeedback?.(null, null, t(lang, 'combat.rpg_no_ammo'), '', 'warn', 1800);
        return { ok: false, reason: 'no_rpg_ammo' };
      }
      pool.rpg = Math.max(0, (pool.rpg || 0) - 1);
      if (pool.rpg === 1) {
        const atkCs = this._formatUnitCallsign(u, lang);
        this._emitStreetTacticalRadio('radio.last_rpg', { callsign: atkCs }, 2300, { pan: this._tilePan(u.x, u.y) });
      }
    }

    const tileBefore = getTile(s, targetX, targetY);
    const wasGate = Boolean(tileBefore && (tileBefore.type === 'urban_block' || tileBefore.type === 'barricade'));
    const breachRes = CombatSystem.resolveRpgWallBreach(s, u, targetX, targetY);
    if (!breachRes?.ok) return { ok: false };

    this._clearUndo('undo.blocked_intel');
    this.ui.hideClickFeedback?.();
    this._clearAimLinesForShot(760);

    const atkPan = this._tilePan(u.x, u.y);
    const hitPan = this._tilePan(targetX, targetY);
    const rpgFx = this.renderer?.renderer3d?.spawnAssaultWeaponFx3D?.(
      s,
      'rpg',
      u.x,
      u.y,
      targetX,
      targetY,
      { attackerUid: u.uid, isWallBreach: true }
    );
    const impactMs = rpgFx?.impactDelayMs ?? 240;
    if (this.isSquadCamActive()) {
      this.renderer?.renderer3d?.triggerSquadCamShotHold?.(Math.max(460, impactMs + 200), targetX, targetY);
    }
    soundEngine.playShot('top_attack', 'atg', { pan: atkPan });
    this.renderer?.renderer3d?.spawnWallBreach3D?.(targetX, targetY, u.x, u.y, impactMs);
    if (!this.renderer?.renderer3d?.available) {
      this.renderer?.triggerCameraShake?.(0.38, 195, impactMs);
    }
    this.renderer?.scheduleMatchAudio?.(impactMs, () => {
      soundEngine.playExplosion(1.18, { pan: hitPan });
      soundEngine.playStructureCollapse(false, hitPan);
    });
    this.renderer?.spawnSquadCallout?.(u.x, u.y, t(lang, 'callout.breach'), 'amber', 1500);
    this.renderer?.spawnFloatingText?.(
      targetX,
      targetY,
      t(lang, wasGate ? 'combat.gate_breached_float' : 'combat.wall_breached_float'),
      '#fb923c',
      impactMs,
      2100
    );
    this._pushCombatLog({
      x: targetX,
      y: targetY,
      kind: 'collapse',
      key: wasGate ? 'log.ev.gate_breach' : 'log.ev.wall_breach',
      params: { x: targetX, y: targetY },
      isTurningPoint: true
    });
    this._lastWallBreachLock = { uid: u.uid, x: targetX, y: targetY, untilMs: Date.now() + 950 };
    if (s.pendingCombat) {
      s.pendingCombat = null;
      this.ui.hideCombatPreview?.();
    }
    this.uiState.spotterAimMode = false;
    this.uiState.hoverRpgBreach = null;
    if (u.typeId === 'ass') {
      this.uiState.assaultWeaponMode = 'mg';
    }
    setActionMode(s, 'normal');
    if (this.renderer?.renderer3d) {
      this.renderer.renderer3d._overlaySig = '';
    }
    this.awardUnitXp(u.uid, 35, 'wall_breach');
    this._lastWallBreachResult = { ok: true, shooterId: u.uid, x: targetX, y: targetY, oldType: breachRes.oldType, newType: breachRes.newType };
    this._recomputeHighlights();
    if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
    this._updateHoverContext();
    this.ui.updateHud(s, this.uiState);
    this._scheduleAutoNextSquad(u.uid, 280, { afterAttack: true });
    return this._lastWallBreachResult;
  }

  /**
   * Шаг 3 Node 1 — 4-rank Veterancy & Perks (strictly controller/presentation layer, zero edits to src/core/).
   * Ranks: 0 recruit (0 XP), 1 seasoned (100 XP), 2 veteran (220 XP), 3 guard (360 XP).
   */
  _computeVeterancyRank(xp) {
    const v = Math.max(0, Math.round(Number(xp) || 0));
    if (v >= 360) return { rank: 3, id: 'guard', nameKey: 'vet.rank_3', perks: ['resilience', 'agility', 'stealth', 'guard'] };
    if (v >= 220) return { rank: 2, id: 'veteran', nameKey: 'vet.rank_2', perks: ['resilience', 'agility', 'stealth'] };
    if (v >= 100) return { rank: 1, id: 'seasoned', nameKey: 'vet.rank_1', perks: ['resilience'] };
    return { rank: 0, id: 'recruit', nameKey: 'vet.rank_0', perks: [] };
  }

  getUnitVeterancy(uid) {
    const map = this.uiState?.unitVeterancy;
    const existing = map?.get?.(uid);
    if (existing) return existing;
    return { xp: 0, rank: 0, id: 'recruit', nameKey: 'vet.rank_0', perks: [] };
  }

  awardUnitXp(uid, amount, reason = '') {
    const s = this.state;
    const add = Math.max(0, Math.round(Number(amount) || 0));
    if (!s || uid == null || add <= 0) return null;
    const u = getUnitById(s, uid);
    // Stage 2.21b Node 1.1: NEVER award XP or spawn rank-up banners (`★ Обстрелянный` / `★ Ветеран`) for single-use FPV drones or dead units!
    if (
      !u ||
      u.team !== 'player' ||
      !u.alive ||
      (u.hp ?? 0) <= 0 ||
      u._expendedBySelfFpv ||
      u.typeId === 'fpv' ||
      u.typeId === 'fpv_fiber' ||
      u.typeId === 'uav' ||
      getUnitType(u.typeId)?.staticObj
    ) {
      return null;
    }
    if (!this.uiState.unitVeterancy) this.uiState.unitVeterancy = new Map();
    const prev = this.uiState.unitVeterancy.get(uid) || { xp: 0, rank: 0, id: 'recruit', nameKey: 'vet.rank_0', perks: [] };
    const nextXp = prev.xp + add;
    const rankInfo = this._computeVeterancyRank(nextXp);
    const rec = {
      xp: nextXp,
      rank: rankInfo.rank,
      id: rankInfo.id,
      nameKey: rankInfo.nameKey,
      perks: rankInfo.perks
    };
    this.uiState.unitVeterancy.set(uid, rec);

    const promoted = rec.rank > prev.rank;
    let presentPromotion = null;
    if (promoted) {
      const lang = s.lang || this.ui?.lang || 'ru';
      const unitName = t(lang, getUnitType(u.typeId)?.nameKey || 'unit.ass.name');
      const rankLabel = t(lang, rec.nameKey);
      const perkKey = rec.rank === 3
        ? 'vet.perk_guard'
        : rec.rank === 2
          ? 'vet.perk_agility'
          : 'vet.perk_resilience';
      const ux = u.x;
      const uy = u.y;
      presentPromotion = () => {
        soundEngine.playSupply(this._tilePan(ux, uy));
        soundEngine.playRadioClick();
        this.ui.invalidateHud6aCache?.();
        this._emitStreetTacticalRadio('radio.rank_up', { unit: unitName, rank: rankLabel }, 2600);
        this._pushCombatLog({
          x: ux,
          y: uy,
          kind: 'supply',
          key: 'log.ev.rank_up',
          params: { unit: unitName, x: ux, y: uy, rank: rankLabel, perk: t(lang, perkKey) }
        });
      };
      this._lastRankUpEvent = { uid, fromRank: prev.rank, toRank: rec.rank, rankId: rec.id, xp: rec.xp, reason };
      if (rec.rank >= 2) this._applyVeterancyUrbanStealth(s);
      if (!reason || !String(reason).endsWith('_deferred')) {
        presentPromotion();
        presentPromotion = null;
      }
    }
    return { ...rec, promoted, presentPromotion };
  }

  _computeGuardDamageBonus(uid, baseDamage) {
    if (uid == null) return 0;
    const rec = this.getUnitVeterancy(uid);
    if (!rec || rec.rank < 3) return 0;
    return Math.max(2, Math.round((Number(baseDamage) || 0) * 0.10));
  }

  _applyVeterancyTurnStartBonuses(s) {
    if (!s || !Array.isArray(s.units)) return;
    this._applyVeterancyUrbanStealth(s);
  }

  _applyVeterancyUrbanStealth(s) {
    if (!s || !Array.isArray(s.units)) return;
    const enemies = s.units.filter((e) => e && e.alive && e.team === 'enemy');
    for (let i = 0; i < s.units.length; i++) {
      const u = s.units[i];
      if (!u || !u.alive || u.team !== 'player') continue;
      const rec = this.getUnitVeterancy(u.uid);
      if (rec.rank < 2) continue;
      const tile = getTile(s, u.x, u.y);
      const inUrban = Boolean(tile && (tile.type === 'building' || tile.type === 'urban_block' || tile.type === 'ruins'));
      if (!inUrban) continue;
      // Perk «Маскировка»: enemy must be 1 tile closer to spot Veteran/Guard inside buildings & ruins
      let minDist = 999;
      for (let ei = 0; ei < enemies.length; ei++) {
        const d = Math.abs(enemies[ei].x - u.x) + Math.abs(enemies[ei].y - u.y);
        if (d < minDist) minDist = d;
      }
      if (minDist > 2) {
        u.concealedFor = { ...(u.concealedFor || {}), enemy: true };
      }
    }
  }

  _applyVeterancyCoverMitigation(s, targetUnit, rawDamage) {
    if (!s || !targetUnit || targetUnit.team !== 'player') return 0;
    const dmg = Math.max(0, Math.round(Number(rawDamage) || 0));
    if (dmg <= 0) return 0;
    const rec = this.getUnitVeterancy(targetUnit.uid);
    if (!rec || rec.rank < 1) return 0;
    const tile = getTile(s, targetUnit.x, targetUnit.y);
    const inCover = Boolean(
      targetUnit.entrenched ||
      (tile && (tile.type === 'building' || tile.type === 'urban_block' || tile.type === 'ruins' || tile.type === 'trench' || tile.type === 'bunker'))
    );
    if (!inCover) return 0;
    const mitigated = Math.max(1, Math.round(dmg * 0.15));
    if (!targetUnit.alive && (targetUnit.hp || 0) <= 0) {
      targetUnit.alive = true;
      targetUnit.hp = Math.min(targetUnit.maxHp || mitigated, mitigated);
    } else {
      targetUnit.hp = Math.min(targetUnit.maxHp || ((targetUnit.hp || 0) + mitigated), (targetUnit.hp || 0) + mitigated);
    }
    const lang = s.lang || this.ui?.lang || 'ru';
    this.renderer?.spawnFloatingText?.(targetUnit.x, targetUnit.y, t(lang, 'vet.resilience_float', { hp: mitigated }), '#fbbf24', 115, 1900);
    this._lastCoverMitigation = { uid: targetUnit.uid, rawDamage: dmg, mitigated, hpAfter: targetUnit.hp };
    return mitigated;
  }

  _computeSpotterBonusDamage(baseDamage) {
    return Math.max(15, Math.round((Number(baseDamage) || 0) * 0.25));
  }

  _isTileSpotterDesignated(x, y, unitId = null) {
    const st = this.uiState?.spotterTarget;
    if (!st) return false;
    if (st.x === x && st.y === y) return true;
    if (unitId != null && st.unitId != null && st.unitId === unitId) return true;
    return false;
  }

  _emitStreetTacticalRadio(textKey, params = {}, durationMs = 2400, opts = null) {
    if (!this.state || this._demoMode) return '';
    const lang = this.state.lang || this.ui?.lang || 'ru';
    const text = t(lang, textKey, params);
    const nowMs = Date.now();
    const sessionSnap = this._matchSession;
    this._lastStreetRadio = { key: textKey, text, atMs: nowMs };
    if (!Array.isArray(this._lastRadioEvents)) this._lastRadioEvents = [];
    this._lastRadioEvents.push({ key: textKey, text, atMs: nowMs });
    if (this._lastRadioEvents.length > 24) this._lastRadioEvents.shift();
    this._activeRadioDispatch = { source: 'hq', text, shownAt: nowMs };
    this.renderer?.clearTacticalAlert?.();
    this.ui?.dismissCompetingBanners?.('hq-radio-dispatch');
    this.ui?.showHqRadioDispatch?.(text, 'hq');
    if (!opts?.silentClick) {
      soundEngine.playContactFocusTick?.(opts?.pan ?? 0, 'sector');
    }
    const effDur = isBakhmutPolygonScenario(this.state) ? Math.min(durationMs, 2000) : durationMs;
    if (this._radioDispatchTimer) clearTimeout(this._radioDispatchTimer);
    this._radioDispatchTimer = setTimeout(() => {
      if (this._matchSession !== sessionSnap) return;
      this.clearHqRadioDispatch();
    }, effDur);
    return text;
  }

  /**
   * Micro-ritual «Сектор чист» / Sector Clear:
   * When after a kill no active enemy contacts remain in direct LOS or the immediate sector (cheb <= 4),
   * gently lift alley mist by +14% for 1.2s (0 camera/anchor drift), play dry radio chirp & emit short report.
   */
  _checkSectorClearRitual(actorUnit, opts = null) {
    const s = this.state;
    if (!s || s.over || !actorUnit || !actorUnit.alive || actorUnit.team !== 'player') return false;
    const turnNow = s.turn || 1;
    if (!opts?.force && this._lastSectorClearTurn === turnNow) return false;
    const enemies = (s.units || []).filter((e) => e && e.alive && e.team === 'enemy');
    for (let i = 0; i < enemies.length; i++) {
      const eu = enemies[i];
      const cheb = Math.max(Math.abs(eu.x - actorUnit.x), Math.abs(eu.y - actorUnit.y));
      const inDirectLos = cheb <= 6 && MapEngine.hasLos(s, actorUnit.x, actorUnit.y, eu.x, eu.y);
      const visibleNearby = cheb <= 4 && (eu.spotted || s.fog?.player?.[eu.y]?.[eu.x] === 0);
      if (inDirectLos || visibleNearby) return false;
    }
    this._lastSectorClearTurn = turnNow;
    this.renderer?.renderer3d?.triggerSectorClearPulse?.(1200);
    soundEngine.playSectorClearChirp?.();
    const lang = s.lang || this.ui?.lang || 'ru';
    const cs = this._formatUnitCallsign(actorUnit, lang);
    if (!opts?.deferTextOnly) {
      this._emitStreetTacticalRadio(
        cs ? 'radio.sector_clear' : 'radio.sector_clear_plain',
        { callsign: cs },
        2100,
        { silentClick: true }
      );
    }
    return true;
  }

  /**
   * Node 1A — «Крою сектор» (Overwatch): spend remaining AP of `ass`, set sector overwatch,
   * emit dry radio ack; auto-intercepts enemy entering cheb <= 2 with LOS during enemy turn.
   */
  activateAssaultOverwatch(uid = null) {
    const s = this.state;
    if (!s || s.over || s.activeTeam !== 'player' || this.aiRunning) return false;
    const u = uid != null ? getUnitById(s, uid) : getSelectedUnit(s);
    if (!u || !u.alive || u.team !== 'player' || u.typeId !== 'ass' || getAvailableCombatAp(u) <= 0) return false;
    this.uiState.spotterAimMode = false;
    finishActivation(u);
    u.acted = true;
    if (!this.uiState.streetOverwatchIds) this.uiState.streetOverwatchIds = new Set();
    this.uiState.streetOverwatchIds.add(u.uid);
    this._heldUnitIdsThisTurn?.add?.(u.uid);
    this.uiState.heldUnitIds = this._heldUnitIdsThisTurn;
    soundEngine.playRadioClick();
    this._emitStreetTacticalRadio('radio.fsw_covering_sector', {}, 2400);
    const lang = s.lang || this.ui?.lang || 'ru';
    this.renderer?.spawnFloatingText?.(u.x, u.y, t(lang, 'pill.street_overwatch'), '#2dd4bf', 80, 1800);
    this._pushCombatLog({
      x: u.x,
      y: u.y,
      kind: 'move',
      key: 'log.ev.street_overwatch',
      params: { unit: t(lang, getUnitType(u.typeId)?.nameKey || 'unit.ass.name'), x: u.x, y: u.y }
    });
    this._recomputeHighlights();
    if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
    this._updateHoverContext();
    this.ui.updateHud(s, this.uiState);
    return true;
  }

  /**
   * Execute intercepting overwatch burst when an enemy unit moves within cheb <= 2 & direct LOS
   * of any allied Assault squad holding «Крою сектор». Clears overwatch after firing.
   */
  _checkStreetOverwatchIntercept(s, movingEnemy) {
    if (!s || !movingEnemy || !movingEnemy.alive || movingEnemy.team !== 'enemy') return null;
    const owSet = this.uiState?.streetOverwatchIds;
    if (!owSet || owSet.size === 0) return null;
    const lang = s.lang || this.ui?.lang || 'ru';
    const enemyDef = getUnitType(movingEnemy.typeId);
    const isHeavy = Boolean(enemyDef && ((enemyDef.armor || 0) >= 25 || enemyDef.chassis === 'tracked'));
    let triggered = null;
    const owIds = Array.from(owSet);
    for (let i = 0; i < owIds.length; i++) {
      if (!movingEnemy.alive || (movingEnemy.hp || 0) <= 0) break;
      const shooter = getUnitById(s, owIds[i]);
      if (!shooter || !shooter.alive || shooter.team !== 'player') {
        owSet.delete(owIds[i]);
        continue;
      }
      const cheb = Math.max(Math.abs(shooter.x - movingEnemy.x), Math.abs(shooter.y - movingEnemy.y));
      if (cheb > 2) continue;
      if (!MapEngine.hasLos(s, shooter.x, shooter.y, movingEnemy.x, movingEnemy.y)) continue;

      const dmg = isHeavy ? 18 : 24;
      movingEnemy.hp = Math.max(0, (movingEnemy.hp || 0) - dmg);
      const killed = movingEnemy.hp <= 0;
      if (killed) {
        movingEnemy.alive = false;
        shooter.kills = (shooter.kills || 0) + 1;
      }
      owSet.delete(shooter.uid);

      this.renderer?.renderer3d?.spawnAssaultWeaponFx3D?.(s, 'mg', shooter.x, shooter.y, movingEnemy.x, movingEnemy.y);
      this.renderer?.spawnCombatEvents?.([
        {
          type: 'projectile',
          fromX: shooter.x,
          fromY: shooter.y,
          toX: movingEnemy.x,
          toY: movingEnemy.y,
          warhead: 'small_arms',
          spriteType: 'ass'
        },
        {
          type: 'damage',
          x: movingEnemy.x,
          y: movingEnemy.y,
          damage: dmg,
          killed
        }
      ], lang);
      soundEngine.playAlert?.('ambush');
      soundEngine.playShot('small_arms', 'ass', { pan: this._tilePan(shooter.x, shooter.y), ambush: true });
      soundEngine.playTacticalVoice?.('ambush');
      const roundedOwDmg = Math.max(0, Math.round(Number(dmg) || 0));
      this.renderer?.spawnFloatingText?.(
        movingEnemy.x,
        movingEnemy.y,
        roundedOwDmg > 0 ? `${t(lang, 'pill.street_overwatch')} -${roundedOwDmg}` : t(lang, 'pill.street_overwatch'),
        '#2dd4bf',
        110,
        1900
      );
      const csOw = this._formatUnitCallsign(shooter, lang);
      this._emitStreetTacticalRadio('radio.overwatch_intercept_cs', { callsign: csOw }, 2400, { pan: this._tilePan(shooter.x, shooter.y) });
      if (killed) {
        this._checkSectorClearRitual(shooter, { deferTextOnly: true });
      }
      this._pushCombatLog({
        x: movingEnemy.x,
        y: movingEnemy.y,
        kind: killed ? 'kill' : 'hit',
        key: 'log.ev.street_ow_intercept',
        params: {
          attacker: t(lang, getUnitType(shooter.typeId)?.nameKey || 'unit.ass.name'),
          ax: shooter.x,
          ay: shooter.y,
          target: t(lang, enemyDef?.nameKey || 'unit.inf.name'),
          tx: movingEnemy.x,
          ty: movingEnemy.y,
          dmg
        }
      });
      triggered = {
        triggered: true,
        shooterId: shooter.uid,
        targetId: movingEnemy.uid,
        damage: dmg,
        killed,
        x: movingEnemy.x,
        y: movingEnemy.y
      };
      this._lastStreetOverwatchIntercept = triggered;
      this.awardUnitXp(shooter.uid, 60 + (killed ? 100 : 0), killed ? 'overwatch_kill' : 'overwatch_intercept');
    }
    if (triggered) {
      this._recomputeHighlights();
      this.ui.updateHud(s, this.uiState);
    }
    return triggered;
  }

  /**
   * Node 1B — «Целеуказание» (Spotter): toggle target designation mode for `ass`.
   */
  toggleAssaultSpotter() {
    const s = this.state;
    if (!s || s.over || s.activeTeam !== 'player' || this.aiRunning) return false;
    const su = getSelectedUnit(s);
    if (!su || !su.alive || su.team !== 'player' || su.typeId !== 'ass' || getAvailableCombatAp(su) < 1) {
      this.uiState.spotterAimMode = false;
      return false;
    }
    this.uiState.spotterAimMode = !this.uiState.spotterAimMode;
    soundEngine.playUiClick();
    if (this.renderer?.canvas) {
      this.renderer.canvas.style.cursor = this.uiState.spotterAimMode ? 'crosshair' : '';
    }
    this.ui.updateHud(s, this.uiState);
    return this.uiState.spotterAimMode;
  }

  /**
   * Step 11/12: Toggle icon-only Illumination Flare (`flare`) or Smoke Grenade (`smoke`)
   * targeting mode directly from the bottom-right SquadCam weapon dock.
   */
  toggleDockUtilityMode(mode) {
    if (mode === 'flare') return false; // Flare slot removed in /demo/
    const s = this.state;
    if (!s || s.over || s.activeTeam !== 'player' || this.aiRunning) return false;
    const su = getSelectedUnit(s);
    if (!su || !su.alive || su.team !== 'player') return false;
    const nextMode = s.activeActionMode === mode ? 'normal' : mode;
    if (nextMode === 'smoke' && !CombatSystem.canUseSmoke(s, su)) return false;
    this.uiState.spotterAimMode = false;
    this.uiState.hoverSmokeTiles = null;
    setActionMode(s, nextMode);
    if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
    this._recomputeHighlights();
    if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
    this._updateHoverContext();
    if (this.renderer?.canvas) {
      this.renderer.canvas.style.cursor = nextMode === 'normal' ? '' : 'crosshair';
    }
    this.ui.updateHud(s, this.uiState);
    return nextMode === mode;
  }

  /**
   * Designate a visible enemy/tile within sight of the selected Assault squad so the next
   * Mortar (`mor`), MRL (`mrl`), Artillery (`art`), or HQ Artillery (`hq_artillery`) strike deals +25% (min +15) damage.
   */
  designateSpotterTarget(x, y) {
    const s = this.state;
    if (!s || s.over || s.activeTeam !== 'player' || this.aiRunning) return { ok: false };
    const su = getSelectedUnit(s);
    if (!su || !su.alive || su.team !== 'player' || su.typeId !== 'ass' || getUtilityAp(su) < 1) {
      this.uiState.spotterAimMode = false;
      this.ui.updateHud(s, this.uiState);
      return { ok: false };
    }
    if (!isInBounds(s, x, y)) {
      this.uiState.spotterAimMode = false;
      this.ui.updateHud(s, this.uiState);
      return { ok: false };
    }
    const clickedUnit = getUnitAt(s, x, y);
    if (clickedUnit && clickedUnit.team === 'player' && clickedUnit.alive) {
      this.uiState.spotterAimMode = false;
      if (this.renderer?.canvas) this.renderer.canvas.style.cursor = '';
      this.ui.updateHud(s, this.uiState);
      return { ok: false, cancelled: true };
    }
    const fog = s.fog?.player;
    const isVisibleTile = Boolean(
      fog?.[y]?.[x] === 0 ||
      (clickedUnit && clickedUnit.alive && clickedUnit.team === 'enemy' && clickedUnit.spotted)
    );
    const visRange = Math.max(5, (getUnitType(su.typeId)?.vision || 4) + 2);
    const manh = Math.abs(su.x - x) + Math.abs(su.y - y);
    const losOk = MapEngine.hasLos(s, su.x, su.y, x, y);
    if (!isVisibleTile || (manh > visRange && !losOk)) {
      soundEngine.playAlert?.('warn');
      this.uiState.spotterAimMode = false;
      if (this.renderer?.canvas) this.renderer.canvas.style.cursor = '';
      this.ui.updateHud(s, this.uiState);
      return { ok: false, reason: 'out_of_sight' };
    }
    spendCombatAp(su, 1);
    const targetEnemy = (clickedUnit && clickedUnit.alive && clickedUnit.team === 'enemy') ? clickedUnit : null;
    this.uiState.spotterTarget = {
      x,
      y,
      unitId: targetEnemy ? targetEnemy.uid : null,
      designatedByUid: su.uid,
      turn: s.turn
    };
    this.uiState.spotterAimMode = false;
    if (this.renderer?.canvas) this.renderer.canvas.style.cursor = '';
    soundEngine.playRadioClick();
    this._emitStreetTacticalRadio('radio.spotter_marked', {}, 2600);
    const lang = s.lang || this.ui?.lang || 'ru';
    this.renderer?.spawnFloatingText?.(x, y, t(lang, 'pill.spotter_marked'), '#fb923c', 90, 2100);
    this._pushCombatLog({
      x,
      y,
      kind: 'recon',
      key: 'log.ev.spotter_marked',
      params: { unit: t(lang, getUnitType(su.typeId)?.nameKey || 'unit.ass.name'), x: su.x, y: su.y, tx: x, ty: y }
    });
    this._recomputeHighlights();
    if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
    this._updateHoverContext();
    this.ui.updateHud(s, this.uiState);
    return { ok: true, spotterTarget: { ...this.uiState.spotterTarget } };
  }

  /**
   * Node 2 — Deterministic Points of Interest (2–4 POIs in buildings/ruins at match start).
   * Strictly presentation/controller layer (zero edits to src/core/, zero Math.random()).
   */
  _initScenarioPois(s) {
    this.uiState.pois = [];
    this.uiState.foundIntelMap = null;
    this.ui?.closeIntelMapModal?.(true);
    // Stage 5.9 Node 3.3: HUD 6A minimal on bakhmut_polygon hides legacy #squad-action-dock (onSearchPoi),
    // so spawning unsearchable scenario POIs left a dead golden marker on the left street. Skip on bakhmut_polygon!
    if (!s || !Array.isArray(s.grid) || s.scenario?.isTutorial || isBakhmutPolygonScenario(s)) return [];
    const W = s.width || s.grid[0]?.length || 0;
    const H = s.height || s.grid.length || 0;
    let scenHash = 2166136261 >>> 0;
    const scenKey = String(s.scenarioId || 'bakhmut');
    for (let i = 0; i < scenKey.length; i++) {
      scenHash ^= scenKey.charCodeAt(i);
      scenHash = Math.imul(scenHash, 16777619) >>> 0;
    }
    const candidates = [];
    const playerInf = (s.units || []).filter(
      (u) => u && u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf')
    );
    const anchor = playerInf[0] || { x: Math.floor(W * 0.25), y: Math.floor(H * 0.5) };
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const tile = s.grid[y]?.[x];
        if (!tile || (tile.type !== 'building' && tile.type !== 'ruins')) continue;
        const occ = getUnitAt(s, x, y);
        if (occ && (occ.typeId === 'hq_bunker' || occ.typeId === 'for')) continue;
        const hVal = Math.imul((scenHash ^ ((x + 11) * 73856093) ^ ((y + 17) * 19349663)) >>> 0, 2654435761) >>> 0;
        const distToAnchor = Math.abs(x - anchor.x) + Math.abs(y - anchor.y);
        candidates.push({ x, y, terrain: tile.type, hVal, distToAnchor });
      }
    }
    if (candidates.length === 0) return [];
    const targetCount = candidates.length >= 12 ? 4 : candidates.length >= 6 ? 3 : Math.min(2, candidates.length);
    const chosen = [];
    const nearPool = candidates
      .filter((c) => c.distToAnchor >= 1 && c.distToAnchor <= 6)
      .sort((a, b) => (a.distToAnchor - b.distToAnchor) || (a.hVal - b.hVal));
    if (nearPool.length > 0) {
      chosen.push(nearPool[0]);
    }
    const restPool = candidates
      .slice()
      .sort((a, b) => (a.hVal - b.hVal) || (a.x - b.x) || (a.y - b.y));
    const pickWithSpacing = (minDist) => {
      for (let i = 0; i < restPool.length && chosen.length < targetCount; i++) {
        const cand = restPool[i];
        if (chosen.some((p) => p.x === cand.x && p.y === cand.y)) continue;
        if (chosen.some((p) => Math.abs(p.x - cand.x) + Math.abs(p.y - cand.y) < minDist)) continue;
        chosen.push(cand);
      }
    };
    pickWithSpacing(4);
    if (chosen.length < targetCount) pickWithSpacing(2);
    if (chosen.length < targetCount) pickWithSpacing(1);

    const templates = [
      { kind: 'trophy', nameKey: 'poi.ammo_cache' },
      { kind: 'intel', nameKey: 'poi.knp' },
      { kind: 'medkit', nameKey: 'poi.med_cache' },
      { kind: 'sigint', nameKey: 'poi.radio_post' }
    ];
    this.uiState.pois = chosen.map((c, idx) => {
      const tpl = templates[idx % templates.length];
      return {
        id: `poi_${idx + 1}_${c.x}_${c.y}`,
        x: c.x,
        y: c.y,
        terrain: c.terrain,
        kind: tpl.kind,
        nameKey: tpl.nameKey,
        searched: false
      };
    });
    return this.uiState.pois;
  }

  getPoiAt(x, y) {
    const list = this.uiState?.pois;
    if (!Array.isArray(list)) return null;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (p && !p.searched && p.x === x && p.y === y) return p;
    }
    return null;
  }

  /**
   * Search active building/ruins POI under the selected Assault/Infantry squad.
   * Consumes POI, emits click + radio line + RU/EN combat log, and grants 1 of 4 bonuses:
   * intel (fog reveal), medkit (HP heal), sigint (HQ cooldown -1), trophy (+14 next Grenade/RPG dmg).
   */
  searchCurrentPoi(uid = null) {
    const s = this.state;
    if (!s || s.over || s.activeTeam !== 'player' || this.aiRunning) return { ok: false };
    const u = uid != null ? getUnitById(s, uid) : getSelectedUnit(s);
    if (!u || !u.alive || u.team !== 'player' || (u.typeId !== 'ass' && u.typeId !== 'inf')) return { ok: false };
    if (getAvailableCombatAp(u) < 1) return { ok: false, reason: 'no_ap' };
    const poi = this.getPoiAt(u.x, u.y);
    if (!poi) return { ok: false, reason: 'no_poi' };

    poi.searched = true;
    const lang = s.lang || this.ui?.lang || 'ru';
    const poiName = t(lang, poi.nameKey);
    const unitName = t(lang, getUnitType(u.typeId)?.nameKey || 'unit.ass.name');
    soundEngine.playRadioClick();
    soundEngine.playSupply(this._tilePan(u.x, u.y));

    let floatText = '';
    let floatColor = '#facc15';
    let logKey = 'poi.log_intel';
    let logParams = { name: poiName, unit: unitName };
    const details = { kind: poi.kind, poiId: poi.id, x: poi.x, y: poi.y };

    if (poi.kind === 'intel') {
      const fog = s.fog?.player;
      let cx = Math.min((s.width || 12) - 2, poi.x + 3);
      let cy = poi.y;
      if (fog && fog[cy]?.[cx] === 0) {
        let bestD = 999;
        for (let fy = 0; fy < (s.height || 0); fy++) {
          for (let fx = 0; fx < (s.width || 0); fx++) {
            if (fog[fy]?.[fx] !== 0) {
              const d = Math.abs(fx - poi.x) + Math.abs(fy - poi.y);
              if (d < bestD) {
                bestD = d;
                cx = fx;
                cy = fy;
              }
            }
          }
        }
      }
      let cleared = 0;
      if (fog) {
        for (let dy = -3; dy <= 3; dy++) {
          for (let dx = -3; dx <= 3; dx++) {
            if (Math.abs(dx) + Math.abs(dy) > 4) continue;
            const nx = cx + dx;
            const ny = cy + dy;
            if (!isInBounds(s, nx, ny)) continue;
            if (fog[ny][nx] !== 0) {
              fog[ny][nx] = 0;
              cleared++;
            }
            const eu = getUnitAt(s, nx, ny);
            if (eu && eu.alive && eu.team === 'enemy') {
              eu.spotted = true;
            }
          }
        }
      }
      details.revealedTiles = cleared;
      details.centerX = cx;
      details.centerY = cy;
      floatText = t(lang, 'poi.float_intel');
      floatColor = '#38bdf8';
      logKey = 'poi.log_intel';
      logParams = { name: poiName, tiles: cleared };
      this.uiState.foundIntelMap = {
        poiId: poi.id,
        nameKey: poi.nameKey,
        x: poi.x,
        y: poi.y,
        centerX: cx,
        centerY: cy,
        revealedTiles: cleared
      };
    } else if (poi.kind === 'medkit') {
      const healAmt = Math.max(22, Math.round((u.maxHp || 80) * 0.25));
      const beforeHp = u.hp || 0;
      u.hp = Math.min(u.maxHp || beforeHp, beforeHp + healAmt);
      const actualHeal = Math.max(0, u.hp - beforeHp);
      details.healedHp = actualHeal;
      details.potentialHeal = healAmt;
      floatText = t(lang, 'poi.float_medkit', { hp: actualHeal > 0 ? actualHeal : healAmt });
      floatColor = '#4ade80';
      logKey = 'poi.log_medkit';
      logParams = { name: poiName, unit: unitName, hp: actualHeal > 0 ? actualHeal : healAmt };
    } else if (poi.kind === 'sigint') {
      const hq = s.hqSupport?.player || s.hqSupport || {};
      let reduced = 0;
      for (const hqKey of ['hq_artillery', 'hq_satellite', 'hq_missile']) {
        const entry = hq[hqKey];
        if (entry && typeof entry.cooldownLeft === 'number' && entry.cooldownLeft > 0) {
          entry.cooldownLeft = Math.max(0, entry.cooldownLeft - 1);
          reduced++;
        }
      }
      details.cooldownsReduced = reduced;
      floatText = t(lang, 'poi.float_sigint');
      floatColor = '#a78bfa';
      logKey = 'poi.log_sigint';
      logParams = { name: poiName };
    } else {
      if (!this.uiState.trophyChargeUnitIds) this.uiState.trophyChargeUnitIds = new Set();
      this.uiState.trophyChargeUnitIds.add(u.uid);
      details.trophyBonusDmg = 14;
      floatText = t(lang, 'poi.float_trophy', { dmg: 14 });
      floatColor = '#fb923c';
      logKey = 'poi.log_trophy';
      logParams = { name: poiName, dmg: 14 };
    }

    this.renderer?.spawnFloatingText?.(u.x, u.y, floatText, floatColor, 95, 2200);
    this._emitStreetTacticalRadio('radio.poi_searched', { bonus: floatText }, 2600);
    this._pushCombatLog({
      x: u.x,
      y: u.y,
      kind: 'supply',
      key: logKey,
      params: logParams
    });
    this._lastPoiSearchResult = { ok: true, ...details };
    this.awardUnitXp(u.uid, 50, 'poi_search');
    this._recomputeHighlights();
    if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
    this._updateHoverContext();
    this.ui.updateHud(s, this.uiState);
    if (poi.kind === 'intel' && this.uiState.foundIntelMap && !this._demoMode) {
      this.openIntelMap(this.uiState.foundIntelMap);
    }
    return this._lastPoiSearchResult;
  }

  /**
   * Open handheld crumpled staff-map inspection overlay (Silent Hill 2 style) with procedural paper rustle SFX.
   */
  openIntelMap(payload = null) {
    const s = this.state;
    if (!s) return { ok: false };
    const docData = payload || this.uiState.foundIntelMap || {
      poiId: 'sector_map_manual',
      nameKey: 'poi.knp',
      x: getSelectedUnit(s)?.x ?? 2,
      y: getSelectedUnit(s)?.y ?? 8,
      centerX: Math.min((s.width || 14) - 2, (getSelectedUnit(s)?.x ?? 2) + 3),
      centerY: Math.max(1, (getSelectedUnit(s)?.y ?? 8) - 2),
      revealedTiles: 18
    };
    this.uiState.foundIntelMap = docData;
    const sfx = soundEngine.playPaperMapRustleSfx('open');
    this.ui?.openIntelMapModal?.(docData, s, this.uiState);
    this.ui?.updateHud?.(s, this.uiState);
    return { ok: true, sfx, data: docData };
  }

  /**
   * Fold away handheld staff-map inspection overlay cleanly (blur, paper fold SFX, zero SquadCam loss!).
   */
  closeIntelMap({ silent = false } = {}) {
    const wasOpen = Boolean(this.ui?.isIntelMapOpen?.());
    this.ui?.closeIntelMapModal?.(true);
    if (typeof document !== 'undefined' && document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    let sfx = null;
    if (wasOpen && !silent) {
      sfx = soundEngine.playPaperMapRustleSfx('close');
    }
    return { ok: true, wasOpen, sfx };
  }

  /**
   * Full Spectrum Warrior style dry radio arrival confirmation after sprint in Squad Cam.
   */
  _triggerFswMoveArrivalAck(state, unit, delayMs = 0) {
    if (!state || !unit || !unit.alive || unit.team !== 'player' || this._demoMode) return null;
    const nowMs = Date.now();
    const minCooldownMs = isBakhmutPolygonScenario(state) ? 4800 : 2200;
    if (this._lastMoveAckAtMs && (nowMs - this._lastMoveAckAtMs) < minCooldownMs) return null;
    const sessionSnap = this._matchSession;
    const lang = state.lang || this.ui?.lang || 'ru';
    const uDefAck = getUnitType(unit.typeId);
    const isArmorAck = Boolean(uDefAck && (uDefAck.chassis === 'tracked' || uDefAck.chassis === 'wheeled') && unit.typeId !== 'mor' && unit.typeId !== 'mrl');
    const isArtyAck = unit.typeId === 'mor' || unit.typeId === 'mrl' || unit.typeId === 'art';
    const keys = isArtyAck
      ? ['radio.fsw_arty_deployed', 'radio.fsw_arty_ready']
      : isArmorAck
        ? ['radio.fsw_armor_position', 'radio.fsw_armor_hull']
        : ['radio.fsw_on_position', 'radio.fsw_covering_sector', 'radio.fsw_sector_clear'];
    const key = keys[(this._fswAckCycle || 0) % keys.length];
    this._fswAckCycle = ((this._fswAckCycle || 0) + 1) % keys.length;
    const fireAck = () => {
      if (this._matchSession !== sessionSnap || !this.state || !unit.alive || !this.isSquadCamActive()) return;
      const txt = t(lang, key);
      this._lastMoveAckAtMs = Date.now();
      this._lastMoveAck = { unitId: unit.uid, key, text: txt, atMs: this._lastMoveAckAtMs };
      soundEngine.playRadioClick();
      this._pushCombatLog({
        x: unit.x,
        y: unit.y,
        kind: 'radio',
        text: `${t(lang, 'radio.callsign_platoon')}: ${txt}`
      });
      if (!this._activeRadioDispatch) {
        this._activeRadioDispatch = { source: 'hq', text: txt, shownAt: this._lastMoveAckAtMs };
        this.renderer?.clearTacticalAlert?.();
        this.ui?.showHqRadioDispatch?.(txt, 'hq');
        const ackDurMs = isBakhmutPolygonScenario(state) ? 1750 : 2400;
        if (this._radioDispatchTimer) clearTimeout(this._radioDispatchTimer);
        this._radioDispatchTimer = setTimeout(() => {
          if (this._matchSession !== sessionSnap) return;
          this.clearHqRadioDispatch();
        }, ackDurMs);
      }
    };
    if (delayMs > 0) {
      setTimeout(fireAck, delayMs);
    } else {
      fireAck();
    }
    return { key, scheduledDelayMs: delayMs };
  }

  getFswMoveAckState() {
    return this._lastMoveAck ? { ...this._lastMoveAck } : null;
  }

  _isHqStrikeCamLocked() {
    if (!this._hqStrikeCamLock) return false;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (nowMs >= this._hqStrikeCamLock.untilMs) {
      this._hqStrikeCamLock = null;
      return false;
    }
    return true;
  }

  _clearHqStrikeCamLock() {
    this._hqStrikeCamLock = null;
  }

  /**
   * Stage 2.15b Node 1: Smoothly pan 3D Overview camera so world tile (gx, gy) projects
   * into the optical center of the free map viewport ABOVE the bottom HUD
   * (`screenX ≈ 0.50 * viewW`, `screenY ≈ 0.45 * viewH`), strictly preserving current zoom & pitch.
   */
  _focusOverviewOnTileOptical(state, gx, gy, immediate = false, centerHeightOff = 0.45, screenUpBias = 0.092, glideMs = 540, followUnitId = null) {
    void glideMs;
    if (!state || !this.renderer || !Number.isFinite(gx) || !Number.isFinite(gy)) return false;
    if (this.isSquadCamActive()) return false;
    const r3d = this.renderer.renderer3d;
    const cam3d = r3d?.camera || null;
    if (!cam3d) {
      this.renderer.centerOn?.(state, gx, gy, immediate);
      return true;
    }
    const mapW = Math.max(2, state.width || 18);
    const mapH = Math.max(2, state.height || 14);
    const ix = Math.max(0, Math.min(mapW - 1, Math.round(gx)));
    const iy = Math.max(0, Math.min(mapH - 1, Math.round(gy)));
    const uElev = isInBounds(state, ix, iy) ? (getElevation(state, ix, iy) || 0) : 0;
    const rawGoalX = (gx + 0.5) * 2.0;
    const rawGoalZ = (gy + 0.5) * 2.0;
    const rawLockedDist = Number.isFinite(cam3d.userCameraDistance)
      ? cam3d.userCameraDistance
      : (Number.isFinite(cam3d.goalDistance) ? cam3d.goalDistance : (cam3d.distance || 22.4));
    const lockedDist = this.aiRunning ? Math.max(19.5, Math.min(23.5, rawLockedDist)) : rawLockedDist;
    const lockedPitch = Number.isFinite(cam3d.goalPitch) ? cam3d.goalPitch : (cam3d.pitch || 0.72);
    const goalY = uElev * 0.55 + centerHeightOff;

    cam3d.bypassBoundsClamp = true;
    r3d?.retargetSavedOverviewOnTile?.(state, gx, gy, immediate);
    if (typeof r3d?.setOverviewOpticalAnchor === 'function') {
      const selNow = getSelectedUnit(state);
      const effFollowUid = followUnitId != null
        ? followUnitId
        : ((selNow && selNow.alive && selNow.team === 'player' && Math.abs(selNow.x - gx) < 0.05 && Math.abs(selNow.y - gy) < 0.05)
          ? selNow.uid
          : -1);
      r3d.setOverviewOpticalAnchor(rawGoalX, goalY, rawGoalZ, {
        immediate,
        dist: lockedDist,
        pitch: lockedPitch,
        screenUpBias,
        followUnitId: effFollowUid
      });
      return true;
    }
    return true;
  }

  /**
   * Smoothly pan the tactical camera onto an HQ artillery / cruise-missile target tile,
   * locking optical center on the strike epicenter so all 5 salvo bursts & craters stay centered.
   */
  _ensureTileFramedForHqImpact(state, x, y) {
    if (!state || !this.renderer || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    return this._focusOverviewOnTileOptical(state, x, y, false, 0.45, 0.088);
  }

  /**
   * Phase 5: Live Commander Radio Comms (spoken PTT callout + live HUD radio subtitle ticker!).
   */
  speakRadio(kind) {
    if (!this.state || this._demoMode) return;
    const lang = this.state.lang || this.ui.lang || 'ru';
    const map = {
      start:      { cs: 'radio.callsign_hq',      line: 'radio.line_start' },
      drill:      { cs: 'radio.callsign_platoon', line: 'radio.line_drill' },
      fpv_launch: { cs: 'radio.callsign_platoon', line: 'radio.line_fpv_launch' },
      fpv_warn:   { cs: 'radio.callsign_air',     line: 'radio.line_fpv_warn' },
      bridge:     { cs: 'radio.callsign_eng',     line: 'radio.line_bridge_down' },
      pontoon:    { cs: 'radio.callsign_eng',     line: 'radio.line_pontoon_up' },
      supply_cut: { cs: 'radio.callsign_hq',      line: 'radio.line_supply_cut' },
      night:      { cs: 'radio.callsign_hq',      line: 'radio.line_night_phase' },
      stage2:     { cs: 'radio.callsign_hq',      line: 'radio.line_stage2' },
      stage3:     { cs: 'radio.callsign_hq',      line: 'radio.line_stage3' }
    };
    const spec = map[kind];
    if (!spec) return;
    this.speakRadioCustom(spec.cs, spec.line);
  }

  onOpsBriefingStart() {
    if (!this.inGame || !this.state || this._demoMode) return;
    if (this._pendingMatchStartRadio && !this._matchStartRadioPlayed) {
      this._pendingMatchStartRadio = false;
      soundEngine.playAdvisorPtt();
      this._playMatchStartRadio();
    }
    this._advanceOnboarding('sync');
    this.ui.updateHud(this.state, this.uiState);
  }

  // ── Turn-1 Non-Blocking Interactive Onboarding (4 short steps, localStorage-persisted) ──

  _isOnboardingDone() {
    try {
      return typeof localStorage !== 'undefined' && localStorage.getItem('gz_onboarding_v1_done') === '1';
    } catch {
      return false;
    }
  }

  _markOnboardingDone() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('gz_onboarding_v1_done', '1');
      }
    } catch {
      // ignore storage restrictions
    }
  }

  _initTurn1Onboarding(launchConfig = {}) {
    const s = this.state;
    const eligible = Boolean(
      s &&
      (s.turn || 1) === 1 &&
      !this._demoMode &&
      !launchConfig?.autoBattleDoctrine &&
      !this._autoBattle?.active &&
      !s.scenario?.isTutorial &&
      !s.scenario?.isPuzzle &&
      s.scenarioId !== 'training_ground' &&
      s.scenarioId !== 'bakhmut_polygon' &&
      !this._isOnboardingDone()
    );
    this.uiState.onboarding = eligible
      ? { active: true, step: 1, coverTile: null }
      : { active: false, step: 0, coverTile: null };
  }

  _finishOnboarding() {
    this._markOnboardingDone();
    this.uiState.onboarding = { active: false, step: 0, coverTile: null };
  }

  skipOnboarding() {
    this._finishOnboarding();
    if (this.state) {
      this.ui.updateHud(this.state, this.uiState);
    }
  }

  _computeOnboardingCoverTile(s) {
    if (!s) return null;
    const moves = Array.isArray(s.highlights?.move) ? s.highlights.move : [];
    if (!moves.length) return null;
    const coverRank = { bunker: 6, building: 5, trench: 4, ruins: 3, forest: 2, crater: 1 };
    let best = null;
    let bestScore = -1;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const tile = getTile(s, m.x, m.y);
      const score = tile ? (coverRank[tile.type] || 0) : 0;
      if (score > bestScore) {
        bestScore = score;
        best = { x: m.x, y: m.y, hasCover: score > 0 };
      }
    }
    return best || { x: moves[0].x, y: moves[0].y, hasCover: false };
  }

  _hasAnyStep3StrikeOrHq(s) {
    if (!s || s.over) return false;
    const hqReady = ['hq_satellite', 'hq_artillery', 'hq_missile'].some((id) => this._canUseHq(id));
    if (hqReady) return true;
    const allies = getAliveUnits(s, 'player');
    for (let i = 0; i < allies.length; i++) {
      const u = allies[i];
      if (!u || u.typeId === 'supply_truck' || (u.ap || 0) <= 0 || u.acted) continue;
      const targets = CombatSystem.getValidAttackTargets(s, u);
      if (Array.isArray(targets) && targets.length > 0) return true;
    }
    return false;
  }

  _advanceOnboarding(trigger) {
    const onb = this.uiState?.onboarding;
    if (!onb || !onb.active) return;
    const s = this.state;
    if (!s || s.over || (s.turn || 1) > 1) {
      this._finishOnboarding();
      return;
    }

    if (trigger === 'end_turn') {
      this._finishOnboarding();
      return;
    }

    if (trigger === 'select_or_recon') {
      if (onb.step === 1) {
        onb.step = 2;
      }
      onb.coverTile = onb.step === 2 ? this._computeOnboardingCoverTile(s) : null;
      return;
    }

    if (trigger === 'moved') {
      if (onb.step === 1 || onb.step === 2) {
        onb.coverTile = null;
        onb.step = this._hasAnyStep3StrikeOrHq(s) ? 3 : 4;
      }
      return;
    }

    if (trigger === 'attack_or_hq') {
      if (onb.step === 3) {
        onb.step = 4;
        onb.coverTile = null;
      }
      return;
    }

    if (trigger === 'sync') {
      if (onb.step === 2) {
        onb.coverTile = this._computeOnboardingCoverTile(s);
      } else if (onb.step === 3 && !this._hasAnyStep3StrikeOrHq(s)) {
        onb.step = 4;
        onb.coverTile = null;
      }
    }
  }

  _playMatchStartRadio() {
    if (!this.state || this._demoMode) return;
    if (this._matchStartRadioPlayed) return;
    this._matchStartRadioPlayed = true;
    this._pendingMatchStartRadio = false;
    const scId = this.state.scenarioId;
    const lang = this.state.lang || 'ru';
    const turn1Ms = 5400;
    if (scId === 'bridgehead_2026') {
      this.speakRadio('start');
    } else if (scId === 'bakhmut') {
      const played = this.playTacticalRadio('bakhmut_start', { durationMs: turn1Ms });
      if (!played) {
        const meta = RADIO_CLIP_META?.bakhmut_start;
        if (meta) {
          this._showRadioSubtitleBanner(lang === 'en' ? meta.csEn : meta.csRu, lang === 'en' ? meta.en : meta.ru, { durationMs: turn1Ms });
        }
      }
    } else if (scId === 'free_battle') {
      this.speakRadioCustom('radio.callsign_hq', 'radio.open_sector_start', {}, { durationMs: turn1Ms });
    } else if (this.state.scenario?.tipsKey) {
      this._showRadioSubtitleBanner(t(lang, 'radio.callsign_hq'), t(lang, this.state.scenario.tipsKey), { durationMs: turn1Ms });
    }
  }

  _showRadioSubtitleBanner(csText, lineText, opts = {}) {
    if (typeof document === 'undefined' || this._demoMode) return;
    if (this.ui?._isBlockedSpamToastText?.(lineText) || this.ui?._isBlockedSpamToastText?.(csText)) return;
    const box = document.getElementById('radio-comms-banner');
    const csEl = document.getElementById('radio-comms-callsign');
    const txEl = document.getElementById('radio-comms-text');
    if (box && csEl && txEl) {
      // Single-banner coordinator: dismiss competing DOM & Canvas alerts so banners NEVER stack!
      this.ui?.dismissCompetingBanners?.('radio-comms-banner');
      this.renderer?.clearTacticalAlert?.();
      csEl.textContent = csText;
      txEl.textContent = stripDuplicateRadioPrefix(csText, lineText);
      box.classList.toggle('radio-lost', opts?.tone === 'lost');
      box.classList.toggle('radio-crit', opts?.tone === 'crit');
      box.classList.toggle('radio-vet', opts?.tone === 'vet');
      box.classList.remove('hidden');
      // Guarantee 0 bounding-box overlap with #center-ability-bar, its .cbar-role-head badge, and #cam3d-bar
      const cvEl = document.getElementById('cv-wrap');
      const cbarEl = document.getElementById('center-ability-bar');
      const camBarEl = document.getElementById('cam3d-bar');
      let minBottomPx = 156;
      if (cvEl) {
        const cvR = cvEl.getBoundingClientRect();
        if (cvR.height > 0) {
          if (cbarEl && !cbarEl.classList.contains('hidden')) {
            const barR = cbarEl.getBoundingClientRect();
            if (barR.height > 0) {
              minBottomPx = Math.max(minBottomPx, Math.ceil(cvR.bottom - barR.top) + 12);
            }
          }
          if (camBarEl && !camBarEl.classList.contains('hidden')) {
            const camR = camBarEl.getBoundingClientRect();
            if (camR.height > 0) {
              minBottomPx = Math.max(minBottomPx, Math.ceil(cvR.bottom - camR.top) + 12);
            }
          }
        }
      }
      box.style.bottom = `${minBottomPx}px`;
      const isPolySq = Boolean(isBakhmutPolygonScenario(this.state) && this.isSquadCamActive());
      const showDurationMs = isPolySq
        ? Math.min(2200, Math.max(1600, Number(opts?.durationMs) || 2000))
        : Math.max(
            2200,
            Number(opts?.durationMs) || ((Number(this.state?.turn) || 1) === 1 ? 4600 : 2600)
          );
      if (this._radioBannerTimer) clearTimeout(this._radioBannerTimer);
      this._radioBannerTimer = setTimeout(() => {
        box.classList.add('hidden');
        box.classList.remove('radio-lost', 'radio-crit', 'radio-vet');
        box.style.bottom = '';
        this._radioBannerTimer = null;
      }, showDurationMs);
    }
  }

  _formatUnitCallsign(unitOrEv, lang = 'ru') {
    if (!unitOrEv) return t(lang, 'radio.callsign_platoon');
    if (unitOrEv.callsignKey) {
      const base = t(lang, unitOrEv.callsignKey);
      return (unitOrEv.callsignForceNum || unitOrEv.callsignKey === 'callsign.diamond' || unitOrEv.callsignNum >= 2)
        ? `${base}-${unitOrEv.callsignNum || 1}`
        : base;
    }
    const unit = unitOrEv.unitId != null ? getUnitById(this.state, unitOrEv.unitId) : null;
    if (unit?.callsignKey) {
      const base = t(lang, unit.callsignKey);
      return (unit.callsignForceNum || unit.callsignKey === 'callsign.diamond' || unit.callsignNum >= 2)
        ? `${base}-${unit.callsignNum || 1}`
        : base;
    }
    if (unitOrEv.unitTypeKey) return t(lang, unitOrEv.unitTypeKey);
    const uDef = unit ? getUnitType(unit.typeId) : null;
    return uDef ? t(lang, uDef.nameKey) : t(lang, 'radio.callsign_platoon');
  }

  _handleSquadRadioEvents(events) {
    if (!Array.isArray(events) || !events.length || !this.state || this._demoMode) return;
    const radioEvents = events.filter((e) => e && e.type === 'squad_radio');
    if (!radioEvents.length) return;
    const lang = this.state.lang || this.ui?.lang || 'ru';
    const priority = {
      unit_lost: 5,
      veteran_promoted: 4,
      critical_hp: 3,
      ammo_empty: 2,
      kill: 1
    };

    let playedLostStatic = false;
    let topEv = null;
    let topPrio = -1;

    for (const ev of radioEvents) {
      const cs = this._formatUnitCallsign(ev, lang);
      const prio = priority[ev.trigger] || 0;
      if (prio > topPrio) {
        topPrio = prio;
        topEv = ev;
      }

      if (ev.trigger === 'unit_lost') {
        if (!playedLostStatic) {
          playedLostStatic = true;
          soundEngine.playLostContactStatic();
        }
        this._pushCombatLog({
          x: ev.x,
          y: ev.y,
          kind: 'kill',
          key: 'radio.trig.unit_lost',
          params: { callsign: cs },
          isTurningPoint: true
        });
      } else if (ev.trigger === 'veteran_promoted') {
        const line = t(lang, ev.lineKey);
        this._pushCombatLog({
          x: ev.x,
          y: ev.y,
          kind: 'vet',
          key: 'log.ev.squad_radio',
          params: { callsign: `★ ${cs}`, line },
          isTurningPoint: true
        });
        if (ev.x != null && ev.y != null) {
          this.renderer?.spawnFloatingText?.(
            ev.x,
            ev.y,
            `★ ${t(lang, 'squad.veteran_badge')}`,
            '#fbbf24',
            120
          );
        }
      } else if (ev.trigger === 'critical_hp' || ev.trigger === 'ammo_empty' || ev.trigger === 'kill') {
        const line = t(lang, ev.lineKey);
        this._pushCombatLog({
          x: ev.x,
          y: ev.y,
          kind: ev.trigger === 'kill' ? 'kill' : 'breach',
          key: 'log.ev.squad_radio',
          params: { callsign: cs, line },
          isTurningPoint: ev.trigger !== 'kill'
        });
      }
    }

    if (!topEv) return;
    const topCs = this._formatUnitCallsign(topEv, lang);
    if (topEv.trigger === 'unit_lost') {
      const lostLine = t(lang, 'radio.trig.unit_lost', { callsign: topCs });
      this._showRadioSubtitleBanner(t(lang, 'radio.trig.lost_channel'), lostLine, {
        durationMs: 3800,
        tone: 'lost'
      });
    } else if (topEv.trigger === 'veteran_promoted') {
      const line = t(lang, topEv.lineKey);
      soundEngine.playRadioClick?.();
      this._showRadioSubtitleBanner(`★ ${topCs} • ${t(lang, 'squad.veteran_badge')}`, line, {
        durationMs: 3600,
        tone: 'vet'
      });
    } else if (topEv.trigger === 'critical_hp') {
      const line = t(lang, topEv.lineKey);
      soundEngine.playRadioClick?.();
      this._showRadioSubtitleBanner(topCs, line, {
        durationMs: 3400,
        tone: 'crit'
      });
    } else if (topEv.trigger === 'ammo_empty') {
      const line = t(lang, topEv.lineKey);
      soundEngine.playRadioClick?.();
      this._showRadioSubtitleBanner(topCs, line, {
        durationMs: 3000,
        tone: 'crit'
      });
    } else if (topEv.trigger === 'kill') {
      const line = t(lang, topEv.lineKey);
      soundEngine.playRadioClick?.();
      this._showRadioSubtitleBanner(topCs, line, {
        durationMs: 2800
      });
    }
  }

  /**
   * Stage 4: Play offline walkie-talkie clip via anti-spam `RadioQueue`
   * (<= 1 active voice, >= 3.5s unit cooldown, 4x plays only start / HQ strikes / Victory).
   */
  playTacticalRadio(clipId, opts = {}) {
    if (!clipId) return false;
    if (!opts.isDemo && this.state?.scenario?.isPuzzle) return false;
    const isDemo = Boolean(opts.isDemo || this._demoMode || this.uiState?.isDemoMode);
    // RC3.5 HARD GUARD: NEVER play friendly radio commands during Enemy Turn ("ХОД ПРОТИВНИКА")!
    if (!isDemo && clipId !== 'bakhmut_victory' && (this.aiRunning || this.state?.activeTeam !== 'player')) {
      return false;
    }
    // Strict friendly-team enforcement on ALL unit voice triggers (enemy units NEVER trigger player voices!)
    if (!isDemo && opts.unit && opts.unit.team !== 'player') return false;
    if (!isDemo && opts.team && opts.team !== 'player') return false;

    const lang = this.state?.lang || this.ui.lang || 'ru';
    const autoBattleSpeed = this._autoBattle?.active ? (this._autoBattle.speed || 1) : 1;

    // Never say "on strongpoint / defensive node" when HQ strikes enemy vehicles/armor!
    let resolvedClipId = clipId;
    if (clipId === 'tact2_hq_arty' || clipId === 'tact2_hq_missile') {
      const tgtU = opts.targetUnit || null;
      const vehSet = new Set(['tnk', 'apc', 'ifv', 'mrl', 'mlrs', 'ew', 'supply_truck', 'tec']);
      if (tgtU && vehSet.has(tgtU.typeId)) {
        resolvedClipId = clipId === 'tact2_hq_arty' ? 'tact2_hq_arty_veh' : 'tact2_hq_missile_veh';
      }
    }

    // Supply truck radio report has a strict >= 3 full rounds cooldown
    if (!isDemo && resolvedClipId === 'tact5_supply') {
      const curTurn = Number(this.state?.turn) || 1;
      if (curTurn - (this._lastSupplyRadioTurn ?? -99) < 3) {
        return false;
      }
    }

    // Enemy-turn warning plays ONLY on Turn 1 or real enemy HQ strikes (arty/missile) with strict >= 5 rounds cooldown!
    if (!isDemo && resolvedClipId === 'enemy_turn') {
      const curTurn = Number(this.state?.turn) || 1;
      const isTurn1 = curTurn === 1;
      const isEnemyHqStrike = Boolean(opts.enemyHqStrike);
      if (!isTurn1 && !isEnemyHqStrike) {
        return false;
      }
      if (curTurn - (this._lastEnemyTurnRadioTurn ?? -99) < 5) {
        return false;
      }
    }

    const played = radioQueue.play(resolvedClipId, {
      lang,
      autoBattleSpeed,
      isDemo,
      volume: this._radioVolume ?? 0.65,
      ttlMs: opts.ttlMs ?? null,
      team: opts.team || opts.unit?.team || 'player',
      onSubtitle: (cs, txt) => this._showRadioSubtitleBanner(cs, txt, { durationMs: opts.durationMs })
    });
    if (played && !isDemo && resolvedClipId === 'tact5_supply') {
      this._lastSupplyRadioTurn = Number(this.state?.turn) || 1;
    }
    if (played && !isDemo && resolvedClipId === 'enemy_turn') {
      this._lastEnemyTurnRadioTurn = Number(this.state?.turn) || 1;
    }
    return played;
  }

  /**
   * Play `tact3_assault_bldg` ("Штурмовая в здании! Этажи зачищены!") ONLY when securing a building
   * in the central/northern combat zone or knocking an enemy out of a strongpoint — NEVER for
   * line infantry stepping into an empty rear southern house on Turns 1–2!
   */
  _maybePlayBuildingSecuredRadio(state, unit, destTile, { clearedEnemy = false } = {}) {
    if (!state || !unit || unit.team !== 'player' || this._demoMode) return false;
    if (clearedEnemy) {
      return this.playTacticalRadio('tact3_assault_bldg', { unit, team: 'player' });
    }
    if (!destTile || (destTile.type !== 'building' && destTile.type !== 'urban_block')) return false;
    const H = state.height || 14;
    const turn = state.turn || 1;
    const inCombatZone = unit.y <= Math.floor(H * 0.55);
    if (!inCombatZone) return false;
    if (unit.typeId === 'inf' && turn <= 2) return false;
    if (unit.typeId === 'ass' || unit.typeId === 'inf') {
      return this.playTacticalRadio('tact3_assault_bldg', { unit, team: 'player' });
    }
    return false;
  }

  _playUnitAttackRadio(attacker, target = null, opts = {}) {
    if (!attacker || attacker.team !== 'player' || this._demoMode) return false;
    const isAmbush =
      this._tactState?.currentTact === 4 ||
      Boolean(this._tactState?.ambushWaitIds?.has?.(attacker.uid));
    const ttlMs = opts.ttlMs ?? 1100;
    const tgtType = target?.typeId || opts.targetTypeId || '';
    const isArmorTarget = ['tnk', 'apc', 'ifv', 'mrl', 'mlrs'].includes(tgtType);
    if (isAmbush) {
      return this.playTacticalRadio('tact4_ambush', { unit: attacker, team: 'player', ttlMs });
    } else if (attacker.typeId === 'mor') {
      return this.playTacticalRadio('tact2_mortar', { unit: attacker, team: 'player', ttlMs });
    } else if (attacker.typeId === 'fpv' || attacker.typeId === 'fpv_fiber') {
      // Neutral combat callout without "с кормы" (fiber uses `tact2_fpv` -> "Оптоволокно в воздухе, веду на цель!", audio `tact2_fpv_pos.mp3`)
      const fpvClip = attacker.typeId === 'fpv_fiber' ? 'tact2_fpv' : 'tact2_fpv_pos';
      return this.playTacticalRadio(fpvClip, { unit: attacker, team: 'player', ttlMs });
    } else if (attacker.typeId === 'tnk') {
      return this.playTacticalRadio('tact3_tank_fire', { unit: attacker, team: 'player', ttlMs });
    }
    return false;
  }

  speakRadioCustom(callsignKey, lineKey, params = {}, opts = {}) {
    if (!this.state || this._demoMode) return;
    if (this.aiRunning || this.state.activeTeam !== 'player') return;
    const lang = this.state.lang || this.ui.lang || 'ru';
    const csText = t(lang, callsignKey || 'radio.callsign_platoon');
    const lineText = stripDuplicateRadioPrefix(csText, t(lang, lineKey, params));
    soundEngine.playRadioCallout(lineText, lang, this._radioVolume ?? 0.65);
    this._showRadioSubtitleBanner(csText, lineText, opts);
  }

  togglePip() {
    const order = ['full', 'pip', 'off'];
    const cur = this.uiState.strikeCamMode || 'full';
    const next = order[(order.indexOf(cur) + 1) % order.length];
    this.uiState.strikeCamMode = next;
    this.uiState.pipEnabled = next !== 'off';
    this.profile = updateSavedSettings({ strikeCamMode: next });
    if (next === 'off') {
      this.renderer?.hidePipCam();
      this.renderer?.dismissCutaway?.();
    } else if (next === 'pip') {
      this.renderer?.dismissCutaway?.();
    }
    soundEngine.playUiClick();
    if (this.state) this.ui.updateHud(this.state, this.uiState);
  }

  replayLastStrike() {
    if (!this._lastStrikeReplay || !this.state || !this.renderer) return;
    this.renderer.replayStrike(this.state, this._lastStrikeReplay);
  }

  _recordTurnSnapshot() {
    if (!this.state) return;
    const pUnits = getAliveUnits(this.state, 'player');
    const eUnits = getAliveUnits(this.state, 'enemy');
    const pHp = pUnits.reduce((s, u) => s + (u.hp || 0), 0);
    const eHp = eUnits.reduce((s, u) => s + (u.hp || 0), 0);
    const turn = this.state.turn || 1;
    const last = this._turnHistory[this._turnHistory.length - 1];
    const snap = {
      turn,
      playerAlive: pUnits.length,
      enemyAlive: eUnits.length,
      playerHp: pHp,
      enemyHp: eHp
    };
    if (last && last.turn === turn) {
      this._turnHistory[this._turnHistory.length - 1] = snap;
    } else {
      this._turnHistory.push(snap);
    }
  }

  _getCompassDirKey(fromX, fromY, toX, toY) {
    // True battlefield compass: y=0 is North (top/enemy rear), y=H-1 is South (bottom/player rear), x+ is East, x- is West.
    // Guarantees shooter.y < target.y -> 'log.dir.n' (С СЕВЕРА) and shooter.y > target.y -> 'log.dir.s' (С ЮГА)!
    const dx = (fromX ?? toX) - (toX ?? 0);
    const dy = (fromY ?? toY) - (toY ?? 0);
    const ang = Math.atan2(dy, dx); // 0 = East, +PI/2 = South, PI = West, -PI/2 = North
    const dirs = ['e', 'se', 's', 'sw', 'w', 'nw', 'n', 'ne'];
    const idx = ((Math.round(ang / (Math.PI / 4)) % 8) + 8) % 8;
    return `log.dir.${dirs[idx]}`;
  }

  /**
   * Direct-LOS incoming enemy fire feedback in SquadCam (AI turn fire or enemy overwatch intercept):
   * - Strictly gated by `hasLos` (zero X-ray muzzle flash through walls!)
   * - Enemy barrel flash + incoming tracers + subtle additive micro-shake (80-120ms, 0 anchor drift)
   *   + brief restrained red edge hit-vignette (~260ms, guaranteed cleared on exitSquadCam/resetMatch).
   */
  _triggerSquadCamIncomingFireFeedback(attacker, target, fromX, fromY, toX, toY, opts = {}) {
    const s = this.state;
    if (!s) return { ok: false, reason: 'no_state' };
    if (!target || target.team !== 'player') return { ok: false, reason: 'not_player_target' };
    if (attacker && attacker.team === 'player') return { ok: false, reason: 'friendly_attacker' };
    const inSqCamNow = this.isSquadCamActive();
    if (inSqCamNow) {
      const camUid = this.renderer?.getSquadCamTelemetry?.()?.unitId;
      if (camUid != null && camUid !== target.uid && s.selectedUnitId !== target.uid) {
        return { ok: false, reason: 'different_squad' };
      }
    }
    const fx = Number.isFinite(fromX) ? fromX : attacker?.x;
    const fy = Number.isFinite(fromY) ? fromY : attacker?.y;
    const tx = Number.isFinite(toX) ? toX : target.x;
    const ty = Number.isFinite(toY) ? toY : target.y;
    if (!Number.isFinite(fx) || !Number.isFinite(fy) || !Number.isFinite(tx) || !Number.isFinite(ty)) {
      return { ok: false, reason: 'bad_coords' };
    }
    // Pin persistent ambush marker on enemy firing tile/window (stays in 3D + minimap until inspected/cleared!)
    this.renderer?.markAmbushTile?.(s, fx, fy);
    if (inSqCamNow) {
      this.ui?.registerOffscreenThreatAlert?.(fx, fy, { kind: 'incoming_fire', ttlMs: 3800 });
    }
    const directLos = Math.max(Math.abs(fx - tx), Math.abs(fy - ty)) <= 1 || MapEngine.hasLos(s, fx, fy, tx, ty);
    if (!directLos) {
      return { ok: false, reason: 'no_los' };
    }
    const fxRes = this.renderer?.spawnIncomingFireFx3D?.(s, fx, fy, tx, ty, {
      heavy: Boolean(opts.heavy),
      durationMs: opts.heavy ? 115 : 96
    });
    if (fxRes?.ok) {
      this._lastSquadIncomingFireMs = performance.now();
      if (inSqCamNow) {
        this.ui?.triggerSquadCamHitVignette?.(260);
        // Stage 5.14 Node 3.1: Removed acid-yellow floating "В укрытие!" street plaque (cover status lives calmly in #hud6a-bl).
        this._syncCanyonAtmosphereAudio(false);
      }
    }
    return { ok: Boolean(fxRes?.ok), directLos: true, fxRes };
  }

  /**
   * Compute tactical breathing stress (0..1) for the active SquadCam unit:
   * - Recent incoming enemy fire (< 12s)
   * - Low squad HP (<= 55%) or suppressed status
   * - Concealed / wall-occluded enemy within 1-2 tiles behind a wall
   */
  _computeSquadBreathStress(state, uRef) {
    if (!state || !uRef || !uRef.alive) return 0;
    let stress = 0;
    const nowMs = performance.now();
    const fireAgeMs = this._lastSquadIncomingFireMs > 0 ? (nowMs - this._lastSquadIncomingFireMs) : 999999;
    if (fireAgeMs >= 0 && fireAgeMs < 12000) {
      stress += 0.58 * (1 - fireAgeMs / 12000);
    }
    const uDef = getUnitType(uRef.typeId);
    const maxHp = Math.max(1, uRef.maxHp || uDef?.hp || 100);
    const hpRatio = Math.max(0, Math.min(1, (uRef.hp ?? maxHp) / maxHp));
    if (hpRatio <= 0.55) {
      stress += 0.34 + ((0.55 - hpRatio) / 0.55) * 0.36;
    }
    if (uRef.status === 'suppressed' || uRef.suppressed) {
      stress += 0.45;
    }
    const units = state.units;
    if (Array.isArray(units)) {
      for (let i = 0; i < units.length; i++) {
        const e = units[i];
        if (!e || !e.alive || e.team === uRef.team) continue;
        const cheb = Math.max(Math.abs(e.x - uRef.x), Math.abs(e.y - uRef.y));
        if (cheb <= 2) {
          const directLos = MapEngine.hasLos(state, uRef.x, uRef.y, e.x, e.y);
          stress += directLos ? 0.28 : 0.48;
          break;
        }
      }
    }
    return Math.max(0, Math.min(1, stress));
  }

  _syncCanyonAtmosphereAudio(immediate = false) {
    if (!this.inGame || !this.state || !this.isSquadCamActive()) {
      return soundEngine.setCanyonAtmosphereAudio(false, 0, 0, Boolean(immediate), 0, null);
    }
    const s = this.state;
    const camUid = this.renderer?.renderer3d?._squadCam?.unitId ?? this.uiState.squadCamUnitId ?? s.selectedUnitId;
    const uRef = camUid != null ? getUnitById(s, camUid) : getSelectedUnit(s);
    const cf = this.renderer?.renderer3d?.getCanyonFactor?.()
      ?? this.renderer?.renderer3d?._computeSquadCanyonFactor?.(s, uRef)
      ?? 0;
    const stress = this._computeSquadBreathStress(s, uRef);
    // Silent Hill proximity radio static (purely audio tension within 1-2 tiles; ZERO fog reveal & ZERO X-ray!)
    let minEnemyDist = 99;
    const units = s.units;
    if (uRef && uRef.alive && Array.isArray(units)) {
      for (let i = 0; i < units.length; i++) {
        const e = units[i];
        if (!e || !e.alive || e.team === uRef.team) continue;
        const cheb = Math.max(Math.abs(e.x - uRef.x), Math.abs(e.y - uRef.y));
        if (cheb < minEnemyDist) minEnemyDist = cheb;
      }
    }
    const proximityThreat = minEnemyDist <= 1 ? 1.0 : (minEnemyDist === 2 ? 0.55 : 0.0);
    const enemyDistOut = minEnemyDist <= 2 ? minEnemyDist : null;
    return soundEngine.setCanyonAtmosphereAudio(true, cf, stress, Boolean(immediate), proximityThreat, enemyDistOut);
  }

  _recordMoveOverwatchEvents(overwatchEvents, movingUnit = null) {
    if (!this.state || !Array.isArray(overwatchEvents) || overwatchEvents.length === 0) return;
    const s = this.state;
    const lang = s.lang || 'ru';
    for (let i = 0; i < overwatchEvents.length; i++) {
      const ow = overwatchEvents[i];
      if (!ow) continue;
      const watcher = ow.watcherId != null ? getUnitById(s, ow.watcherId) : null;
      if (watcher && watcher.uid != null) {
        if (!this.uiState.spentAmbushUnitIds) this.uiState.spentAmbushUnitIds = new Set();
        this.uiState.spentAmbushUnitIds.add(watcher.uid);
        this.renderer?.renderer3d?.invalidateAmbushOverlays?.();
      }
      const target = movingUnit || (ow.targetId != null ? getUnitById(s, ow.targetId) : null);
      const wTypeId = watcher?.typeId || ow.watcherTypeId || 'inf';
      const tTypeId = target?.typeId || 'inf';
      const wDef = getUnitType(wTypeId);
      const tDef = getUnitType(tTypeId);
      const dmg = (ow.hpBefore != null && ow.hpAfter != null)
        ? Math.max(0, Math.round(ow.hpBefore - ow.hpAfter))
        : Math.max(0, Math.round(ow.damage || 0));
      const hpAfterEv = ow.hpAfter != null ? ow.hpAfter : (target?.hp ?? 0);
      const hpBefOw = Number.isFinite(ow.hpBefore) ? ow.hpBefore : ((target?.hp ?? 0) + dmg);
      if (target && target.uid != null && dmg > 0) {
        if (!this.uiState.recentDamageFlashes) this.uiState.recentDamageFlashes = new Map();
        this.uiState.recentDamageFlashes.set(target.uid, {
          hpBefore: hpBefOw,
          hpAfter: hpAfterEv,
          dmg,
          expiresAtMs: (typeof performance !== 'undefined' ? performance.now() : Date.now()) + 2200
        });
      }
      const killed = ow.killed != null
        ? Boolean(ow.killed)
        : Boolean(target && (!target.alive || hpAfterEv <= 0));
      const report = target
        ? damageTracker.recordHit({
            attacker: watcher,
            target,
            fromX: ow.fromX ?? watcher?.x ?? 0,
            fromY: ow.fromY ?? watcher?.y ?? 0,
            toX: ow.toX ?? target.x,
            toY: ow.toY ?? target.y,
            warhead: wDef?.warhead || 'kinetic',
            attackerSprite: wDef?.spriteType || wTypeId,
            damage: dmg,
            killed,
            hpAfter: hpAfterEv,
            maxHp: target.maxHp ?? tDef?.hp ?? 100
          })
        : null;
      if (target?.team === 'player' && (!watcher || watcher.team !== 'player')) {
        const heavyOw = Boolean(wDef && (wDef.warhead === 'he_area' || wDef.warhead === 'top_attack' || wTypeId === 'tnk' || wTypeId === 'apc'));
        const owFx = ow.fromX ?? watcher?.x;
        const owFy = ow.fromY ?? watcher?.y;
        const owTx = ow.toX ?? target.x;
        const owTy = ow.toY ?? target.y;
        const fastTestOw = typeof window !== 'undefined' && Boolean(window.__gzFastAutoBattle);
        const validOwCoords = Number.isFinite(owFx) && Number.isFinite(owFy) && Number.isFinite(owTx) && Number.isFinite(owTy);
        const isEnemyTurnOw = Boolean(this.aiRunning || this.state?.activeTeam !== 'player');
        const owClassProjectile = ['tnk', 'apc', 'ifv', 'atg', 'atgm', 'mor', 'mortar', 'mrl', 'art', 'fpv', 'fpv_fiber'].includes(wTypeId);
        let handledBy3dDirector = false;
        if (
          !fastTestOw &&
          validOwCoords &&
          this.uiState?.graphicsMode === '3d' &&
          typeof this.renderer?.renderer3d?.queueEnemyDirectorEvent === 'function'
        ) {
          handledBy3dDirector = true;
          this.renderer?.markAmbushTile?.(s, owFx, owFy);
          if (this.isSquadCamActive()) {
            this.ui?.registerOffscreenThreatAlert?.(owFx, owFy, { kind: 'incoming_fire', ttlMs: 3800 });
          }
          const hpBefOw = Number.isFinite(ow.hpBefore) ? ow.hpBefore : ((target.hp ?? 0) + dmg);
          this.renderer.renderer3d.queueEnemyDirectorEvent(s, {
            kind: 'ambush',
            attackerUid: watcher?.uid ?? null,
            targetUid: target.uid,
            fromX: owFx,
            fromY: owFy,
            toX: owTx,
            toY: owTy,
            heavy: heavyOw,
            attackerTypeId: wTypeId,
            damage: dmg,
            hpBefore: hpBefOw,
            hpAfter: hpAfterEv,
            killed,
            waitMarchUid: target.uid,
            onFire: (dirEv) => {
              soundEngine.playShot(wDef?.warhead || 'small_arms', wDef?.spriteType || wTypeId, {
                pan: this._tilePan(owFx, owFy)
              });
              if (owClassProjectile) {
                const owProjEv = [{
                  type: 'projectile',
                  attackerId: watcher?.uid ?? null,
                  warhead: wDef?.warhead || 'kinetic',
                  animType: wTypeId === 'atg' ? 'missile' : 'tracer',
                  spriteType: wDef?.spriteType || wTypeId,
                  fromX: owFx,
                  fromY: owFy,
                  toX: owTx,
                  toY: owTy,
                  team: watcher?.team || 'enemy'
                }];
                const owTiming = this.renderer?.spawnCombatEvents?.(owProjEv, lang, {
                  preSlewed: true,
                  deferDamageToContact: true,
                  onProjectileContact: () => dirEv?.triggerContactNow?.()
                }) || { impactDelayMs: 220 };
                this.renderer?.scheduleMatchAudio?.(Math.max(180, (owTiming.impactDelayMs || 220) + 140), () => {
                  dirEv?.triggerContactNow?.();
                });
              }
            },
            onImpactSync: () => {
              this._lastSquadIncomingFireMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
              const hitPanOw = this._tilePan(owTx, owTy);
              if (owClassProjectile && (wTypeId === 'tnk' || wTypeId === 'atg' || wTypeId === 'apc' || wTypeId === 'ifv')) {
                soundEngine.playExplosion(wTypeId === 'apc' || wTypeId === 'ifv' ? 0.78 : 1.18, { pan: hitPanOw });
              } else {
                soundEngine.playBulletImpact?.(hitPanOw);
              }
              if (!isEnemyTurnOw) {
                this.renderer?.spawnAmbushInterceptCue?.({
                  fromX: owFx,
                  fromY: owFy,
                  toX: owTx,
                  toY: owTy,
                  label: t(lang, 'hud.ambush_intercept_float'),
                  dmg,
                  unitId: target?.uid ?? ow.targetId ?? null,
                  lang
                });
              } else {
                const impEvs = [];
                if (dmg > 0 || killed) {
                  impEvs.push({
                    type: 'damage',
                    unitId: target?.uid ?? ow.targetId,
                    x: owTx,
                    y: owTy,
                    amount: dmg,
                    killed
                  });
                } else {
                  impEvs.push({
                    type: 'miss',
                    unitId: target?.uid ?? ow.targetId,
                    x: owTx,
                    y: owTy
                  });
                }
                this.renderer?.spawnCombatEvents?.(impEvs, lang, {
                  skipGenericProjectile: true,
                  fixedImpactMs: 0,
                  immediate: true
                });
              }
              if (this.isSquadCamActive()) {
                this.ui?.triggerSquadCamHitVignette?.(260);
                this._syncCanyonAtmosphereAudio(false);
              }
              this.ui?.invalidateHud6aCache?.();
              this.ui?.updateHud?.(this.state, this.uiState);
            }
          }, this.uiState);
        } else {
          this._triggerSquadCamIncomingFireFeedback(
            watcher,
            target,
            owFx,
            owFy,
            owTx,
            owTy,
            { heavy: heavyOw }
          );
        }
        ow._handledBy3dDirector = handledBy3dDirector;
      }
      if (killed && target?.team === 'player') {
        radioQueue.interruptOnUnitLost?.(target.typeId, target.uid);
        this._handleSquadRadioEvents([{
          type: 'squad_radio',
          trigger: 'unit_lost',
          unitId: target.uid,
          callsignKey: target.callsignKey || null,
          callsignNum: target.callsignNum || 0,
          unitTypeKey: tDef?.nameKey || target.typeId,
          lineKey: 'radio.trig.unit_lost',
          x: ow.toX ?? target.x,
          y: ow.toY ?? target.y,
          urgent: true
        }]);
      } else if (!killed && target?.team === 'player' && target.alive && target.maxHp > 0 && (hpAfterEv / target.maxHp) < 0.35 && !target.critRadioSent) {
        target.critRadioSent = true;
        const isArm = Boolean((tDef?.armor || 0) > 0 || tDef?.category === 'armor' || tDef?.chassis === 'tracked' || tDef?.chassis === 'wheeled');
        this._handleSquadRadioEvents([{
          type: 'squad_radio',
          trigger: 'critical_hp',
          unitId: target.uid,
          callsignKey: target.callsignKey || null,
          callsignNum: target.callsignNum || 0,
          unitTypeKey: tDef?.nameKey || target.typeId,
          lineKey: isArm ? 'radio.trig.crit_armor_1' : 'radio.trig.crit_inf_1',
          x: ow.toX ?? target.x,
          y: ow.toY ?? target.y
        }]);
      }
      this._pushCombatLog({
        x: ow.toX ?? target?.x ?? 0,
        y: ow.toY ?? target?.y ?? 0,
        kind: killed ? 'kill' : 'breach',
        key: 'log.ev.overwatch_hit',
        params: {
          attackerKey: wDef?.nameKey || wTypeId,
          ax: ow.fromX ?? watcher?.x ?? 0,
          ay: ow.fromY ?? watcher?.y ?? 0,
          targetKey: tDef?.nameKey || tTypeId,
          tx: ow.toX ?? target?.x ?? 0,
          ty: ow.toY ?? target?.y ?? 0,
          dmg,
          detailKey: report?.badgeKey || (killed ? 'dmg.badge.inf.destroyed' : 'dmg.badge.inf.direct')
        },
        isTurningPoint: true
      });
      const fromX = ow.fromX ?? watcher?.x ?? 0;
      const fromY = ow.fromY ?? watcher?.y ?? 0;
      const toX = ow.toX ?? target?.x ?? 0;
      const toY = ow.toY ?? target?.y ?? 0;
      // Stage 2.18c Node 3.3: "ПЕРЕХВАТ ЗАСАДЫ" banner is ONLY allowed when an enemy ambush intercepts
      // a player move/action during the PLAYER'S turn — NEVER during Enemy Turn (`ХОД ПРОТИВНИКА`)!
      // Queue 15: When handled by Three-Beat 3D Director (`ow._handledBy3dDirector`), shot VFX, SFX, and
      // `◈ ПЕРЕХВАТ ЗАСАДЫ · -XX ОЗ` badge fire strictly on Beat 2 shot & projectile/tracer arrival (zero premature t=0 popups!).
      if (target?.team === 'player' && this.isSquadCamActive()) {
        this.ui?.registerOffscreenThreatAlert?.(fromX, fromY, { kind: 'ambush', ttlMs: 3800 });
      }
      if (!ow._handledBy3dDirector) {
        const isEnemyTurnPhase = Boolean(this.aiRunning || this.state?.activeTeam !== 'player');
        if (!isEnemyTurnPhase) {
          this.renderer?.spawnAmbushInterceptCue?.({
            fromX,
            fromY,
            toX,
            toY,
            label: t(lang, 'hud.ambush_intercept_float'),
            dmg,
            unitId: target?.uid ?? ow.targetId ?? null,
            lang
          });
        }
        const owCombatEvents = [
          {
            type: 'projectile',
            warhead: wDef?.warhead || 'kinetic',
            animType: wTypeId === 'atg' ? 'missile' : 'tracer',
            spriteType: wDef?.spriteType || wTypeId,
            fromX,
            fromY,
            toX,
            toY,
            team: watcher?.team || 'enemy'
          }
        ];
        if (isEnemyTurnPhase) {
          if (dmg > 0 || killed) {
            owCombatEvents.push({
              type: 'damage',
              unitId: target?.uid ?? ow.targetId,
              x: toX,
              y: toY,
              amount: dmg,
              killed
            });
          } else {
            owCombatEvents.push({
              type: 'miss',
              unitId: target?.uid ?? ow.targetId,
              x: toX,
              y: toY
            });
          }
        }
        this.renderer?.spawnCombatEvents?.(owCombatEvents, lang);
        soundEngine.playShot(wDef?.warhead || 'kinetic', wDef?.spriteType || wTypeId, {
          pan: this._tilePan(ow.fromX ?? watcher?.x, ow.fromY ?? watcher?.y)
        });
      }
    }
    // Immediately synchronize DOM AP counters & status after Ambush Intercept / suppression / concussion!
    if (this.state) {
      this.ui?.invalidateHud6aCache?.();
      this.ui.updateHud(this.state, this.uiState);
    }
  }

  _pushCombatLog(entry) {
    if (!entry || !this.state) return;
    this.uiState.combatLog.push({
      turn: this.state.turn || 1,
      ...entry
    });
    if (this.uiState.combatLog.length > 60) {
      this.uiState.combatLog.shift();
    }
  }

  _isMain3dPipEnabled() {
    if (!this.state || this.state.over) return false;
    if (this.state.scenario?.isTutorial || this.state.scenario?.isPuzzle) return false;
    if (this._demoMode || this.uiState?.cinemaDemoActive || this._autoBattle?.active) return false;
    return true;
  }

  _isUnitEligibleFor3dPip(unitOrType) {
    if (!(typeof window !== 'undefined' && window.__forceDemo3dPip)) return false;
    const tid = typeof unitOrType === 'string' ? unitOrType : unitOrType?.typeId;
    return tid === 'fpv' || tid === 'fpv_fiber';
  }

  _isHqEligibleFor3dPip(supportId) {
    return supportId === 'hq_satellite' || supportId === 'hq_artillery' || supportId === 'hq_missile';
  }

  async _ensureDemo3dController(preload = false, opts = null) {
    const forcedLoad = Boolean(opts?.force);
    if (!forcedLoad && !this._isMain3dPipEnabled()) return null;
    if (this._demo3dCtrl) {
      if (preload) this._demo3dCtrl.warmupInIdle?.();
      return this._demo3dCtrl;
    }
    if (!this._demo3dLoading) {
      this._demo3dLoading = import('./view/demo3d/demo3dPipAdapter.js?v=ee37263543a9')
        .then((mod) => {
          this._demo3dMod = mod;
          this._demo3dCtrl = preload ? mod.preloadDemo3dPip() : mod.getDemo3dPipController();
          if (typeof window !== 'undefined') {
            window.__gzDemo3dStatus = {
              ...(window.__gzDemo3dStatus || {}),
              ...this._demo3dCtrl.getStatus(),
              mode: 'selective_4',
              scenarioId: this.state?.scenarioId || 'bakhmut'
            };
          }
          return this._demo3dCtrl;
        })
        .catch((err) => {
          this._demo3dLoading = null;
          console.error('[demo3d] Failed to load isolated 3D PiP adapter:', err);
          return null;
        });
    }
    return this._demo3dLoading;
  }

  _shouldTriggerDemo3dShot(attacker) {
    if (!this._isMain3dPipEnabled()) return false;
    return this._isUnitEligibleFor3dPip(attacker);
  }

  _clearDemo3dBurstTimer() {
    if (this._demo3dBurstTimer) {
      clearTimeout(this._demo3dBurstTimer);
      this._demo3dBurstTimer = null;
    }
  }

  _flushDemo3dPreStrikeGhosts() {
    const r3d = this.renderer?.renderer3d;
    if (r3d && Array.isArray(r3d._preStrikeGhosts)) {
      r3d._preStrikeGhosts = [];
    }
  }

  _ensureDemo3dAudioStats() {
    if (!this._demo3dAudioStats) {
      this._demo3dAudioStats = {
        shotCount: 0,
        impactCount: 0,
        impactExplosionCount: 0,
        directFireExplosionCount: 0,
        lastLaunchUnitId: null,
        lastLaunchAudioKind: 'none',
        lastImpactAudioKind: 'none'
      };
    }
    return this._demo3dAudioStats;
  }

  _publishDemo3dAudioStats() {
    if (typeof window === 'undefined') return;
    const st = this._ensureDemo3dAudioStats();
    window.__gzDemo3dStatus = {
      ...(window.__gzDemo3dStatus || {}),
      shotAudioCount: st.shotCount,
      impactAudioCount: st.impactCount,
      impactExplosionCount: st.impactExplosionCount,
      directFireExplosionCount: st.directFireExplosionCount,
      lastLaunchUnitId: st.lastLaunchUnitId,
      lastLaunchAudioKind: st.lastLaunchAudioKind,
      lastImpactAudioKind: st.lastImpactAudioKind
    };
  }

  _playDemo3dLaunchAudio(def, pan = 0) {
    const st = this._ensureDemo3dAudioStats();
    this._clearDemo3dBurstTimer();
    const id = String(def?.id || def?.spriteType || 'inf');
    st.lastLaunchUnitId = id;

    if (def?.category === 'drone') {
      if (id === 'fpv' || id === 'fpv_fiber' || id === 'bmb') {
        soundEngine.playFpvApproach({ isFiber: def.controlLink === 'fiber_optic', durationSec: 1.75, pan });
      } else {
        soundEngine.playDrone(def.controlLink === 'fiber_optic', pan);
      }
      st.lastLaunchAudioKind = 'drone';
    } else if (id === 'inf') {
      // PKP Pecheneg: crisp sustained 8-round machine-gun burst (4+4 rounds) synced to inf.js 7-round burst
      soundEngine.playShot('small_arms', 'ass', { pan });
      st.lastLaunchAudioKind = 'mg_burst';
      const burstSession = this._matchSession;
      this._demo3dBurstTimer = setTimeout(() => {
        this._demo3dBurstTimer = null;
        if (this._matchSession === burstSession && this._demo3dCtrl?.isActive?.()) {
          soundEngine.playShot('small_arms', 'ass', { pan });
        }
      }, 250);
    } else if (id === 'ass' || id === 'par' || id === 'tec') {
      soundEngine.playShot('small_arms', def?.spriteType || id, { pan });
      st.lastLaunchAudioKind = 'rifle_burst';
    } else {
      soundEngine.playShot(def?.warhead || 'small_arms', def?.spriteType || id, { pan });
      st.lastLaunchAudioKind = 'ordnance';
    }
    st.shotCount += 1;
    this._publishDemo3dAudioStats();
  }

  _playDemo3dImpactAudio(def, res, pan = 0, _meta = null) {
    const st = this._ensureDemo3dAudioStats();
    this._clearDemo3dBurstTimer();
    const id = String(def?.id || '');
    // Full two-stage (launch + detonation) cycle ONLY for indirect/loitering/long-range ordnance
    const delayedImpactUnits = new Set(['mor', 'mrl', 'fpv', 'fpv_fiber', 'bmb', 'aid', 'crm', 'bal', 'sbm']);
    const isDelayed = delayedImpactUnits.has(id);

    if (res?.jammed) {
      soundEngine.playEwHum(pan);
      st.lastImpactAudioKind = 'ew_hum';
    } else if (isDelayed) {
      const impactScale = (def?.aoe || 0) > 0 ? 1.35 : 1.05;
      soundEngine.playExplosion(impactScale, { pan });
      st.impactExplosionCount += 1;
      st.lastImpactAudioKind = 'explosion';
    } else {
      // ALL fast direct fire (tnk, apc, ass, inf, par, tec, atg): strictly silent on onImpact!
      // Only the crisp shot/burst sound on onFire plays (zero bird-chirp snap, zero double boom).
      st.lastImpactAudioKind = 'silent';
    }
    st.impactCount += 1;
    this._publishDemo3dAudioStats();
  }

  _classifyDemo3dReconTag(typeId) {
    const id = String(typeId || '');
    if (id === 'tnk' || id === 'apc') return 'ARMOR';
    if (id === 'mor' || id === 'mrl' || id === 'crm' || id === 'bal' || id === 'sbm') return 'ARTY';
    if (id === 'atg') return 'ATGM';
    if (id === 'ew' || id === 'rer_station') return 'EW';
    if (id === 'sam') return 'SAM';
    if (id === 'fpv' || id === 'fpv_fiber' || id === 'bmb' || id === 'aid' || id === 'rec' || id === 'uav') return 'UAV';
    if (id === 'hel') return 'AIR';
    if (id === 'tec' || id === 'supply_truck') return 'VEH';
    if (id === 'hq_bunker') return 'HQ';
    return 'INF';
  }

  _collectDemo3dReconTargets(s, tx, ty, radius = 4, res = null) {
    if (!s || res?.jammed) return [];
    const r = Math.max(1, Number(radius) || 4);
    const spottedSet = new Set(Array.isArray(res?.spottedUnitIds) ? res.spottedUnitIds : []);
    const found = [];
    for (const u of s.units || []) {
      if (!u || !u.alive || u.team !== 'enemy' || u.embarkedInId != null) continue;
      const dx = u.x - tx;
      const dy = u.y - ty;
      const dist = Math.abs(dx) + Math.abs(dy);
      const visibleNow = s.fog?.player?.[u.y]?.[u.x] === 0;
      if (spottedSet.has(u.uid) || (dist <= r && visibleNow)) {
        found.push({ u, dx, dy, dist });
      }
    }
    found.sort((a, b) => a.dist - b.dist || a.u.y - b.u.y || a.u.x - b.u.x);
    return found.slice(0, 6).map((item, idx) => ({
      id: `TGT-${String(idx + 1).padStart(2, '0')}`,
      tag: this._classifyDemo3dReconTag(item.u.typeId),
      typeId: item.u.typeId,
      gx: item.u.x,
      gy: item.u.y,
      nx: Math.max(-0.85, Math.min(0.85, item.dx / r)),
      ny: Math.max(-0.85, Math.min(0.85, item.dy / r))
    }));
  }

  _snapshotFogState(s) {
    if (!s) return null;
    const playerFog = Array.isArray(s.fog?.player)
      ? s.fog.player.map((row) => (Array.isArray(row) ? [...row] : row))
      : null;
    const spottedByUid = new Map();
    for (const u of s.units || []) {
      if (u && u.team === 'enemy') {
        spottedByUid.set(u.uid, {
          spotted: Boolean(u.spotted),
          concealedPlayer: u.concealedFor ? u.concealedFor.player : undefined
        });
      }
    }
    return {
      playerFog,
      spottedTiles: Array.isArray(s.spottedTiles) ? s.spottedTiles.map((pt) => (pt ? { ...pt } : pt)) : [],
      spottedByUid
    };
  }

  _restoreFogState(s, snap) {
    if (!s || !snap) return;
    if (Array.isArray(snap.playerFog) && s.fog) {
      s.fog.player = snap.playerFog.map((row) => (Array.isArray(row) ? [...row] : row));
    }
    if (Array.isArray(snap.spottedTiles)) {
      s.spottedTiles = snap.spottedTiles.map((pt) => (pt ? { ...pt } : pt));
    }
    if (snap.spottedByUid) {
      for (const u of s.units || []) {
        if (u && u.team === 'enemy' && snap.spottedByUid.has(u.uid)) {
          const rec = snap.spottedByUid.get(u.uid);
          u.spotted = rec.spotted;
          if (u.concealedFor && rec.concealedPlayer !== undefined) {
            u.concealedFor.player = rec.concealedPlayer;
          }
        }
      }
    }
  }

  _triggerDemo3dReconPip(kind, opts = {}) {
    if (!this._isMain3dPipEnabled() || kind !== 'sat_recon') return false;
    const lang = this.state?.lang || 'ru';
    const title = opts.title || t(lang, 'demo3d.pip_rassvet_title');
    const shotSpec = {
      attackerTypeId: 'sat_recon',
      attackerName: title,
      isRecon: true,
      jammed: Boolean(opts.jammed),
      gridX: opts.tx,
      gridY: opts.ty,
      detectedTargets: Array.isArray(opts.detectedTargets) ? opts.detectedTargets : [],
      entrenched: false,
      onImpact: typeof opts.onImpact === 'function' ? opts.onImpact : null,
      onFinish: typeof opts.onFinish === 'function' ? opts.onFinish : null,
      lang
    };
    const runWithCtrl = (ctrl) => {
      if (!ctrl || !this._isMain3dPipEnabled()) {
        shotSpec.onImpact?.({ skipped: true, fallback: true });
        return;
      }
      ctrl.playShot(shotSpec);
      if (this._bgPaused) {
        ctrl.pause('background');
      }
      if (typeof window !== 'undefined') {
        window.__gzDemo3dStatus = {
          ...(window.__gzDemo3dStatus || {}),
          ...ctrl.getStatus(),
          mode: 'selective_4',
          scenarioId: this.state?.scenarioId || 'bakhmut'
        };
      }
    };
    if (this._demo3dCtrl) {
      runWithCtrl(this._demo3dCtrl);
    } else {
      void this._ensureDemo3dController(true).then(runWithCtrl);
    }
    return true;
  }

  _triggerDemo3dHqStrikePip(supportId, tx, ty, res, targetUnit = null, hooks = null) {
    if (!this._isMain3dPipEnabled()) return false;
    if (supportId !== 'hq_artillery' && supportId !== 'hq_missile') return false;
    const lang = this.state?.lang || 'ru';
    const builderId = supportId === 'hq_artillery' ? 'mrl' : 'crm';
    const title = t(lang, supportId === 'hq_artillery' ? 'hq.hq_artillery.name' : 'hq.hq_missile.name');
    const dmgEvents = (res?.events || []).filter((e) => e && e.type === 'damage');
    const primaryDmg =
      dmgEvents.reduce((sum, e) => sum + Math.max(0, Math.round(e.amount ?? e.damage ?? 0)), 0) ||
      Math.max(0, Math.round(res?.damageDealt || 0));
    const killedNow = Boolean(
      res?.killed ||
      dmgEvents.some((e) => e.killed) ||
      (targetUnit && !targetUnit.alive)
    );
    const shotSpec = {
      attackerTypeId: builderId,
      attackerName: title,
      targetTypeId: targetUnit?.typeId || 'inf',
      killed: killedNow,
      jammed: false,
      damageDealt: primaryDmg,
      entrenched: false,
      gridX: tx,
      gridY: ty,
      onFire: typeof hooks?.onFire === 'function' ? hooks.onFire : null,
      onImpact: typeof hooks?.onImpact === 'function' ? hooks.onImpact : null,
      onFinish: typeof hooks?.onFinish === 'function' ? hooks.onFinish : null,
      lang
    };
    const runWithCtrl = (ctrl) => {
      if (!ctrl || !this._isMain3dPipEnabled()) {
        shotSpec.onImpact?.({ skipped: true, fallback: true });
        return;
      }
      ctrl.playShot(shotSpec);
      if (this._bgPaused) {
        ctrl.pause('background');
      }
      if (typeof window !== 'undefined') {
        window.__gzDemo3dStatus = {
          ...(window.__gzDemo3dStatus || {}),
          ...ctrl.getStatus(),
          mode: 'selective_4',
          scenarioId: this.state?.scenarioId || 'bakhmut'
        };
      }
    };
    if (this._demo3dCtrl) {
      runWithCtrl(this._demo3dCtrl);
    } else {
      void this._ensureDemo3dController(true).then(runWithCtrl);
    }
    return true;
  }

  _maybeTriggerDemo3dPip(attacker, targetTypeId, tx, ty, res, defenderBefore = null, hooks = null) {
    if (!this._isMain3dPipEnabled() || !attacker || attacker.team !== 'player') {
      return false;
    }
    if (!hooks?.syncedFlight && !this._shouldTriggerDemo3dShot(attacker)) {
      return false;
    }
    const lang = this.state?.lang || 'ru';
    const aDef = getUnitType(attacker.typeId);
    const killedNow = Boolean(
      res?.killed ||
      (res?.events || []).some((e) => e && e.type === 'damage' && e.killed) ||
      (defenderBefore && !defenderBefore.alive)
    );
    const dmgEvents = (res?.events || []).filter((e) => e && e.type === 'damage');
    const primaryDmg =
      dmgEvents.reduce((sum, e) => sum + Math.max(0, Math.round(e.amount ?? e.damage ?? 0)), 0) ||
      Math.max(0, Math.round(res?.damageDealt || 0));

    const attackerTile = getTile(this.state, attacker.x, attacker.y);
    const isEntrenched = Boolean(
      attacker.entrenched ||
      attacker.fortified ||
      attackerTile?.type === 'trench' ||
      attackerTile?.type === 'bunker'
    );

    const pipShortName = attacker.typeId === 'fpv_fiber'
      ? (lang === 'en' ? 'UAV-2 · FIBER' : 'БПЛА-2 · ОПТ')
      : attacker.typeId === 'fpv'
        ? (lang === 'en' ? 'UAV-1 · FPV' : 'БПЛА-1 · FPV')
        : (aDef?.nameKey ? t(lang, aDef.nameKey) : attacker.typeId);
    const shotSpec = {
      flight: hooks?.flight,
      attackerTypeId: attacker.typeId,
      attackerName: pipShortName,
      targetTypeId: targetTypeId || defenderBefore?.typeId || 'inf',
      killed: killedNow,
      jammed: Boolean(res?.jammed),
      damageDealt: primaryDmg,
      entrenched: isEntrenched,
      durationSec: hooks?.durationSec ?? ((attacker.typeId === 'fpv' || attacker.typeId === 'fpv_fiber') ? 1.72 : undefined),
      onFire: typeof hooks?.onFire === 'function' ? hooks.onFire : null,
      onImpact: (meta) => {
        if (typeof hooks?.onImpact === 'function') hooks.onImpact(meta);
        // Stage 2.21b Node 1.2: Guarantee Demo3D FPV PiP auto-closes cleanly 980ms after impact (never lingers into Enemy Turn!)
        if (hooks?.syncedFlight) return;
        if (this._demo3dAutoCloseTimer) clearTimeout(this._demo3dAutoCloseTimer);
        this._demo3dAutoCloseTimer = setTimeout(() => {
          this._demo3dAutoCloseTimer = null;
          this._demo3dCtrl?.stop?.();
        }, 980);
      },
      onFinish: typeof hooks?.onFinish === 'function' ? hooks.onFinish : null,
      lang
    };

    const runWithCtrl = (ctrl) => {
      if (shotSpec.flight?.contact) return;
      if (!ctrl || !this._isMain3dPipEnabled()) {
        shotSpec.onImpact?.({ skipped: true, fallback: true });
        return;
      }
      ctrl.playShot(shotSpec);
      // Stage 2.21b Node 1.2: Wrap opticOverlay.drawStaticNoise AFTER playShot() lazily creates opticOverlay (0 grey TV-snow / NO VIDEO SIGNAL!)
      if (ctrl.opticOverlay && !ctrl.opticOverlay._noTvSnowWrapped) {
        ctrl.opticOverlay._noTvSnowWrapped = true;
        const noopStatic = () => {};
        ctrl.opticOverlay.drawStaticNoise = noopStatic;
        if (typeof ctrl.opticOverlay.drawNoSignal === 'function') ctrl.opticOverlay.drawNoSignal = noopStatic;
      }
      if (this._bgPaused) {
        ctrl.pause('background');
      }
      if (typeof window !== 'undefined') {
        window.__gzDemo3dStatus = {
          ...(window.__gzDemo3dStatus || {}),
          ...ctrl.getStatus(),
          mode: 'selective_4',
          scenarioId: this.state?.scenarioId || 'bakhmut'
        };
      }
    };

    if (this._demo3dCtrl) {
      runWithCtrl(this._demo3dCtrl);
    } else {
      void this._ensureDemo3dController(true).then(runWithCtrl);
    }
    return true;
  }

  _maybeTriggerPipCam(attacker, targetTypeId, tx, ty, res, defenderBefore = null, hooks = null) {
    if (!this.renderer || !attacker || attacker.team !== 'player' || !this.state) return null;
    // Stage 2.19a Node 2.2: Always focus Overview camera on FPV strike epicenter so explosion is centered in main viewport
    if ((attacker.typeId === 'fpv' || attacker.typeId === 'fpv_fiber') && !this.renderer.renderer3d?.isSquadCamActive?.()) {
      this._focusOverviewOnTileOptical?.(this.state, tx, ty, false, 0.45, 0.08);
    }
    // Main battle selective 3D PiP strictly for FPV drones (`fpv`, `fpv_fiber`)
    if (this._isMain3dPipEnabled() && this._isUnitEligibleFor3dPip(attacker)) {
      const pipSession = this._matchSession;
      const origOnFinish = typeof hooks?.onFinish === 'function' ? hooks.onFinish : null;
      const wrappedHooks = {
        ...(hooks || {}),
        onFinish: (meta) => {
          origOnFinish?.(meta);
          if (
            this._matchSession === pipSession &&
            this.uiState.autoCycleUnit !== false &&
            this.state &&
            !this.state.over &&
            (this.state.selectedUnitId === attacker.uid || (this.state.selectedUnitId == null && (!attacker.alive || (attacker.hp || 0) <= 0)))
          ) {
            this._scheduleAutoNextSquad(attacker.uid, 480, { afterAttack: true });
          }
        }
      };
      const triggered = this._maybeTriggerDemo3dPip(attacker, targetTypeId, tx, ty, res, defenderBefore, wrappedHooks);
      return triggered ? { _usedDemo3dPip: true, _usedInWorldFpv: true } : null;
    }
    // RC4.3: Never pop up 3D FPV cutaway / AUTO-STRIKE inset inside Training lessons.
    if (this.state.scenario?.isTutorial) return null;
    const aDef = getUnitType(attacker.typeId);
    if (!aDef) return null;
    const dist = Math.abs(attacker.x - tx) + Math.abs(attacker.y - ty);

    let mode = null;
    if (aDef.id === 'fpv_fiber') {
      mode = 'fpv_fiber';
    } else if (aDef.id === 'bmb') {
      mode = 'bomber_flir';
    } else if (aDef.id === 'fpv' || aDef.id === 'aid' || aDef.id === 'usv' || aDef.id === 'crm' || aDef.id === 'bal') {
      mode = 'fpv_radio';
    } else if (aDef.id === 'mor') {
      // Stage 2.21 Node 2.1: Instant frame-0 Mortar PiP (`ЗАЛП МН`, 820ms dynamic fall to impact, 0 dead wait!)
      mode = 'mortar_salvo';
    }

    if (!mode) return null;

    const ewCheck = CombatSystem.isTargetJammedByEw(this.state, attacker, tx, ty);
    const attackYaw = Math.atan2(ty - attacker.y, tx - attacker.x);
    const tgtUnit = defenderBefore || getUnitAt(this.state, tx, ty);
    const tgtDef = getUnitType(targetTypeId || tgtUnit?.typeId || 'inf');
    const tileHere = getTile(this.state, tx, ty);
    const prevRec = tgtUnit ? damageTracker.getRecord(tgtUnit) : null;
    const killedNow = Boolean(
      res?.killed ||
      (res?.events || []).some((e) => e && e.type === 'damage' && e.killed) ||
      (tgtUnit && !tgtUnit.alive)
    );
    const resolvedTargetType = targetTypeId || tgtUnit?.typeId || 'inf';
    const fpvProfile = classifyFpvTargetProfile(resolvedTargetType, this.state);
    const dmgEvents = (res?.events || []).filter((e) => e && e.type === 'damage');
    const primaryDmg =
      dmgEvents.reduce((sum, e) => sum + Math.max(0, Math.round(e.amount ?? e.damage ?? 0)), 0) ||
      Math.max(0, Math.round(res?.damageDealt || 0));
    const remainingHp = tgtUnit && tgtUnit.alive ? Math.max(0, Math.round(tgtUnit.hp || 0)) : 0;
    const targetSuppressedNow = Boolean(
      tgtUnit?.suppressed ||
      tgtUnit?.status === 'suppressed' ||
      tgtUnit?.status === 'concussed' ||
      (Array.isArray(res?.suppressedIds) && tgtUnit && res.suppressedIds.includes(tgtUnit.uid))
    );
    const maxHpVal = Math.max(1, Math.round(tgtUnit?.maxHp || tgtDef?.hp || 100));
    let finishFloaterShown = false;
    const showPostFpvDamageFloater = () => {
      if (finishFloaterShown || !this.state || res?.jammed) return;
      finishFloaterShown = true;
      const lang = this.state.lang || 'ru';
      const roundedFpvDmg = Math.max(0, Math.round(Number(primaryDmg) || 0));
      if (!killedNow && roundedFpvDmg <= 0) return;
      const txt = killedNow
        ? t(lang, 'fpv3d.result_killed_float')
        : t(lang, 'fpv3d.result_dmg_float', { dmg: roundedFpvDmg, hp: remainingHp, maxHp: maxHpVal });
      this.renderer?.spawnFloatingText?.(tx, ty, txt, killedNow ? '#f87171' : '#fbbf24', 0, 2250);
    };

    const spec = {
      mode,
      attackerType: aDef.id,
      targetType: resolvedTargetType,
      targetFaction: tgtUnit?.faction || (attacker.faction === 'blue' ? 'red' : 'blue'),
      targetUid: tgtUnit?.uid ?? null,
      fromX: attacker.x,
      fromY: attacker.y,
      toX: tx,
      toY: ty,
      killed: killedNow,
      damageDealt: primaryDmg,
      targetHpAfter: remainingHp,
      targetSuppressed: targetSuppressedNow,
      isVehicleTarget: fpvProfile.targetClass !== 'infantry',
      terrainType: tileHere?.type || 'grass',
      sectorsBefore: prevRec?.sectors ? [...prevRec.sectors] : [0, 0, 0, 0],
      attackYaw,
      jammed: Boolean(res?.jammed),
      isFiber: mode === 'fpv_fiber',
      inEwZone: Boolean(res?.jammed || ewCheck?.jammed),
      lang: this.state.lang || 'ru',
      durationMs: mode === 'mortar_salvo' ? 1120 : mode === 'assault' ? 2100 : 1720,
      onFinish: () => {
        if (aDef.id === 'fpv' || aDef.id === 'fpv_fiber') {
          showPostFpvDamageFloater();
        }
        if (
          this.uiState.autoCycleUnit !== false &&
          (aDef.id === 'fpv' || aDef.id === 'fpv_fiber') &&
          (this.state?.selectedUnitId === attacker.uid || (this.state?.selectedUnitId == null && (!attacker.alive || (attacker.hp || 0) <= 0)))
        ) {
          this._scheduleAutoNextSquad(attacker.uid, 480, { afterAttack: true });
        }
      },
      onHitZone: (zone) => {
        if (!this.state) return;
        if (zone === 'tracks') {
          if (fpvProfile.targetClass === 'armor' && tgtUnit && tgtUnit.alive) {
            tgtUnit.status = 'immobilized';
            tgtUnit._recoverTurn = (this.state.turn || 1) + 2;
          }
        } else if (zone === 'rear_turret') {
          if (fpvProfile.targetClass === 'armor') {
            const wr = (this.state.wrecks || []).find((w) => w && w.x === tx && w.y === ty);
            if (wr) wr.turretOff = true;
          }
        }
        this.ui.updateHud(this.state, this.uiState);
      }
    };
    if (!this._demoMode && attacker.team === 'player' && (mode === 'fpv_radio' || mode === 'fpv_fiber') && !radioQueue.isBusy()) {
      this.speakRadioCustom('radio.callsign_fpv', fpvProfile.radioKey);
    }
    this._lastStrikeReplay = {
      ...(this._lastStrikeReplay || {}),
      pipSpec: spec,
      tx,
      ty,
      lang: spec.lang
    };
    this.uiState.hasLastStrike = true;

    const isInWorld3dFpv = Boolean(
      this.renderer?.renderer3d?.available && (aDef.id === 'fpv' || aDef.id === 'fpv_fiber')
    );
    if (!isInWorld3dFpv && this.uiState.strikeCamMode !== 'off' && this.uiState.pipEnabled && !this._autoBattle?.active) {
      this.renderer.triggerPipCam(spec);
    }
    return spec;
  }

  openHangar3D(_opts = {}) {
    // Stage 2.39 (?v=239a): Vehicle Hangar section removed from UI
    return;
  }

  openTacticalPuzzles(opts = {}) {
    soundEngine.init();
    const lang = this.state?.lang || this.ui?.lang || 'ru';
    tacticalPuzzles.onPuzzleSolved = (puzzleId) => {
      this.profile = recordPuzzleSolved(puzzleId);
      this.ui?.setProgress?.(this.profile);
    };
    tacticalPuzzles.open({
      lang,
      solvedMap: this.profile?.puzzlesSolved || {},
      puzzleIdx: opts?.puzzleIdx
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

  get isDemoMode() {
    return Boolean(this._demoMode || this._cinemaDemo?.active || this.uiState?.isDemoMode || this.uiState?.cinemaDemoActive);
  }

  /**
   * Unified steady-camera pan onto any friendly unit + its full green movement radius (+ optional target tile).
   * Enforces the 60% central viewport deadzone, skips camera jumps to loitering Recon Drones,
   * and strictly preserves `userCameraDistance`!
   */
  panToUnitWithRadius(unit, extraTiles = [], immediate = false, opts = {}) {
    if (!this.state || !unit || !unit.alive) return;
    if (this.isSquadCamActive()) return;
    if (this._isHqStrikeCamLocked() && !opts?.fromSquadStrip && !opts?.manualOverrideHqLock && !opts?.forceCenter) {
      return;
    }
    if (opts?.fromSquadStrip || opts?.manualOverrideHqLock || opts?.forceCenter) {
      this._clearHqStrikeCamLock();
    }
    const cam3d = this.renderer?.renderer3d?.camera || null;
    const lockedDist = cam3d
      ? (Number.isFinite(cam3d.userCameraDistance) ? cam3d.userCameraDistance : cam3d.goalDistance)
      : null;
    const lockedPitch = cam3d ? cam3d.goalPitch : null;
    // Stage 2.15b Node 1.1: In Overview, smoothly center camera focus onto the selected active unit's 3D optical center
    // ABOVE the bottom HUD (`screenX ≈ 0.50 * viewW`, `screenY ≈ 0.45 * viewH`) without jerking zoom/pitch.
    const isBakhmutOverview = this.state.scenarioId === 'bakhmut';
    if ((isBakhmutOverview || opts?.forceCenter) && (!Array.isArray(extraTiles) || extraTiles.length === 0)) {
      if (cam3d) {
        // Stage 2.23m Node 2.1..2.3: Always smoothly center camera onto the selected unit via continuous optical spring!
        this.renderer?.renderer3d?.markOverviewManualPan?.(false);
        const uDef = getUnitType(unit.typeId);
        const centerH = uDef?.chassis === 'air_high' ? 2.15 : (uDef?.chassis === 'air_low' ? 1.25 : 0.45);
        if (Number.isFinite(lockedDist)) {
          this.renderer?.renderer3d?.setOverviewGoalDistanceSmooth?.(lockedDist, this.state);
        }
        this._focusOverviewOnTileOptical(this.state, unit.x, unit.y, immediate, centerH, 0.092, 540, unit.uid);
        if (Number.isFinite(lockedDist)) {
          this.renderer?.renderer3d?.setOverviewGoalDistanceSmooth?.(lockedDist, this.state);
        }
      }
      return;
    }
    cam3d?.restoreUserCameraDistance?.();
    if (!opts?.forceCenter && this._isSkippingReconDrone(this.state, unit)) {
      return;
    }
    const isFpvFocus = unit.typeId === 'fpv' || unit.typeId === 'fpv_fiber';
    const deadzoneRatio = (opts?.softFocus || isFpvFocus) ? 0.72 : 0.60;
    const allowDeadzoneHold = !immediate && (!opts?.forceCenter || Boolean(opts?.softFocus));
    if (
      allowDeadzoneHold &&
      (!Array.isArray(extraTiles) || extraTiles.length === 0) &&
      this.renderer?.isTileInCentralDeadzone?.(this.state, unit.x, unit.y, deadzoneRatio)
    ) {
      if (cam3d && Number.isFinite(lockedDist)) cam3d.goalDistance = lockedDist;
      if (cam3d && Number.isFinite(lockedPitch)) cam3d.goalPitch = lockedPitch;
      this._applyUnitCameraDistance(unit);
      return;
    }
    const directExactCenter = Boolean(
      opts?.forceCenter &&
      !opts?.softFocus &&
      (!Array.isArray(extraTiles) || extraTiles.length === 0)
    );
    if (directExactCenter) {
      this.renderer?.centerOn?.(this.state, unit.x, unit.y, immediate);
    } else {
      const moves = MapEngine.getReachableTiles(this.state, unit) || [];
      this.renderer?.frameUnitEnvelope3D(this.state, unit, moves, extraTiles, immediate);
    }
    // Strictly preserve commander camera height/zoom in manual 3D (never zoom in tightly on step or Tab!)
    if (cam3d && !immediate && !opts?.allowZoom) {
      if (Number.isFinite(lockedDist)) {
        cam3d.goalDistance = lockedDist;
        if (!Number.isFinite(cam3d.userCameraDistance)) cam3d.userCameraDistance = lockedDist;
      }
      if (Number.isFinite(lockedPitch)) cam3d.goalPitch = lockedPitch;
    } else {
      cam3d?.restoreUserCameraDistance?.();
    }
    this._applyUnitCameraDistance(unit);
    if (isBakhmutOverview && cam3d) {
      const mapW = Math.max(2, this.state.width || 18);
      const mapH = Math.max(2, this.state.height || 14);
      cam3d.bypassBoundsClamp = true;
      cam3d.goalX = Math.max(1.0, Math.min(mapW * 2.0 - 1.0, cam3d.goalX));
      cam3d.goalZ = Math.max(1.0, Math.min(mapH * 2.0 - 1.0, cam3d.goalZ));
      if (immediate) {
        cam3d.targetX = cam3d.goalX;
        cam3d.targetZ = cam3d.goalZ;
      }
    }
  }

  /**
   * RC4.12: True for long-range / indirect-fire units (Mortar `mor`, MLRS `mrl`, Artillery `art`, range >= 7)
   * whose firing envelope extends beyond tight close-up zoom.
   */
  _isRangedOverviewUnit(unit) {
    if (!unit || !unit.alive) return false;
    const def = getUnitType(unit.typeId);
    if (!def || def.staticObj) return false;
    if (unit.typeId === 'mor' || unit.typeId === 'mortar' || unit.typeId === 'mrl' || unit.typeId === 'art') {
      return true;
    }
    if (def.abilities?.includes('indirect')) return true;
    const effR = this.state
      ? (CombatSystem.getEffectiveAttackRange(this.state, unit)?.maxRange ?? def.range ?? 0)
      : (def.range ?? 0);
    return effR >= 7 && def.category !== 'recon' && unit.typeId !== 'sat';
  }

  _hasValidVisibleAttackTarget(state, unit) {
    if (!state || !unit || !unit.alive || getAvailableCombatAp(unit) < 2 || unit.acted) return false;
    const def = getUnitType(unit.typeId);
    if (!def || def.damage <= 0 || def.range <= 0) return false;
    const fogPlayer = state.fog?.player;
    const hiAtk = state.selectedUnitId === unit.uid && Array.isArray(state.highlights?.attack)
      ? state.highlights.attack
      : null;
    if (hiAtk) {
      for (let i = 0; i < hiAtk.length; i++) {
        const a = hiAtk[i];
        const e = a?.targetId != null ? getUnitById(state, a.targetId) : getUnitAt(state, a.x, a.y);
        if (!e || !e.alive || e.team === unit.team) continue;
        const vis = Boolean(e.spotted || (fogPlayer?.[e.y]?.[e.x] === 0 && e.concealedFor?.player !== true));
        if (vis) return true;
      }
      return false;
    }
    const validTargets = CombatSystem.getValidAttackTargets(state, unit) || [];
    for (let i = 0; i < validTargets.length; i++) {
      const vt = validTargets[i];
      const e = vt?.targetId != null ? getUnitById(state, vt.targetId) : getUnitAt(state, vt.x, vt.y);
      if (!e || !e.alive || e.team === unit.team) continue;
      const vis = Boolean(e.spotted || (fogPlayer?.[e.y]?.[e.x] === 0 && e.concealedFor?.player !== true));
      if (vis) return true;
    }
    return false;
  }

  /**
   * Smart Non-Bouncing Camera Distance:
   * - Preserves the commander's current zoom across ALL squad switches (ZERO spring-back bounce!).
   * - Mortar (`mor`) strictly preserves the player's current zoom without auto-zooming out.
   */
  _applyUnitCameraDistance(unit) {
    if (this.isSquadCamActive()) return;
    const cam3d = this.renderer?.renderer3d?.camera;
    if (!cam3d || !this.state || !unit) return;
    // Stage 2.15b Node 1.3: Strictly preserve current tactical zoom on Bakhmut and for all mortars/UAVs
    // (never auto-yank zoom out to 36.0 after ПОДВОЗ resupply or squad switch!).
    if (
      this.state.scenarioId === 'bakhmut' ||
      unit.typeId === 'mor' ||
      unit.typeId === 'mortar' ||
      unit.typeId === 'fpv' ||
      unit.typeId === 'fpv_fiber' ||
      unit.typeId === 'uav' ||
      unit.typeId === 'rec'
    ) {
      return;
    }
    if (!this._isRangedOverviewUnit(unit)) {
      return;
    }
    if (!this._hasValidVisibleAttackTarget(this.state, unit)) {
      return;
    }

    const s = this.state;
    const vw = this.renderer?.viewW || 1280;
    const vh = this.renderer?.viewH || 720;
    if (typeof cam3d.ensureComfortZoomOnce === 'function') {
      cam3d.ensureComfortZoomOnce(34.0, 36.0);
    }
    cam3d.clampGoalToBattlefield?.(s.width, s.height, vw, vh);
  }

  /**
   * Keep camera focused on the target / impact zone after a player attack without pulling back
   * or altering the player's current zoom, so status badges («ПОДАВЛЕН») & floating damage stay legible.
   */
  _focusImpactZoneAfterAttack(tx, ty) {
    this._cancelHqReturnTimer();
    if (this.isSquadCamActive()) return;
    const s = this.state;
    const cam3d = this.renderer?.renderer3d?.camera;
    if (!s || tx == null || ty == null || !isInBounds(s, tx, ty)) return;
    if (!cam3d || this.renderer?.renderer3d?.isFpvCamActive?.()) return;
    const lockedDist = Number.isFinite(cam3d.userCameraDistance) ? cam3d.userCameraDistance : cam3d.goalDistance;
    const lockedPitch = cam3d.goalPitch;
    const vw = this.renderer?.viewW || 1280;
    const vh = this.renderer?.viewH || 720;
    const elev = getElevation(s, tx, ty);
    if (!cam3d.isTileInCentralDeadzone?.(tx, ty, elev, vw, vh, 0.60)) {
      this.renderer?.centerOn?.(s, tx, ty, false);
    }
    if (Number.isFinite(lockedDist)) {
      cam3d.goalDistance = lockedDist;
      cam3d.userCameraDistance = lockedDist;
    }
    if (Number.isFinite(lockedPitch)) {
      cam3d.goalPitch = lockedPitch;
    }
    cam3d.clampGoalToBattlefield?.(s.width, s.height, vw, vh);
  }

  _cancelHqReturnTimer() {
    if (this._hqReturnTimer) {
      clearTimeout(this._hqReturnTimer);
      this._hqReturnTimer = null;
    }
  }

  _scheduleCameraReturnToUnit(unitId, delayMs = 900) {
    this._cancelHqReturnTimer();
    if (unitId == null || !this.inGame || !this.state) return;
    if (this._isHqStrikeCamLocked()) return;
    const session = this._matchSession;
    const tryReturn = () => {
      this._hqReturnTimer = null;
      if (!this.inGame || this._matchSession !== session || !this.state || this.aiRunning) return;
      if (this._isHqStrikeCamLocked()) return;
      if (this._demo3dCtrl?.isActive?.()) {
        this._hqReturnTimer = setTimeout(tryReturn, 100);
        return;
      }
      const s = this.state;
      if (s.over || s.activeTeam !== 'player' || (s.activeActionMode || 'normal') !== 'normal') return;
      if (s.selectedUnitId != null && s.selectedUnitId !== unitId) return;
      const u = getUnitById(s, unitId);
      if (!u || !u.alive || u.team !== 'player' || u.embarkedInId != null) return;
      if (s.scenarioId !== 'bakhmut') {
        this.renderer?.centerOn?.(s, u.x, u.y, false);
      }
      this.panToUnitWithRadius(u, [], false, { forceCenter: true });
      this.renderer?.renderer3d?.camera?.restoreUserCameraDistance?.();
    };
    this._hqReturnTimer = setTimeout(tryReturn, Math.max(200, delayMs));
  }

  _scheduleHqReturnToPrevUnit(prevUid, delayMs = 900, opts = null) {
    this._cancelHqReturnTimer();
    if (!this.inGame || !this.state) return;
    const allowDuringLockWait = Boolean(opts?.allowDuringLockWait);
    if (!allowDuringLockWait && this._isHqStrikeCamLocked()) return;
    const session = this._matchSession;
    const tryHqReturn = () => {
      this._hqReturnTimer = null;
      if (!this.inGame || this._matchSession !== session || !this.state || this.aiRunning) return;
      if (this._isHqStrikeCamLocked()) {
        if (allowDuringLockWait) {
          this._hqReturnTimer = setTimeout(tryHqReturn, 120);
        }
        return;
      }
      if (this._demo3dCtrl?.isActive?.() || this.uiState?.executingHqId === 'hq_artillery' || this.uiState?.executingHqId === 'hq_missile') {
        this._hqReturnTimer = setTimeout(tryHqReturn, 120);
        return;
      }
      const s = this.state;
      if (s.over || s.activeTeam !== 'player' || (s.activeActionMode || 'normal') !== 'normal') return;
      const prevU = prevUid != null ? getUnitById(s, prevUid) : null;
      const prevReady = Boolean(prevU && prevU.alive && prevU.team === 'player' && prevU.embarkedInId == null && (prevU.ap || 0) > 0);
      const fallbackReady = !prevReady
        ? (s.units || []).find((u) => u && u.alive && u.team === 'player' && u.embarkedInId == null && !getUnitType(u.typeId)?.staticObj && (u.ap || 0) > 0)
        : null;
      const targetU = prevReady ? prevU : (fallbackReady || (prevU && prevU.alive && prevU.team === 'player' && prevU.embarkedInId == null ? prevU : null));
      if (!targetU) return;
      setSelectedUnit(s, targetU.uid);
      this._recomputeHighlights();
      if (s.scenarioId !== 'bakhmut') {
        this.renderer?.centerOn?.(s, targetU.x, targetU.y, false);
      }
      this.panToUnitWithRadius(targetU, [], false, { forceCenter: true, preserveZoom: true });
      this._updateHoverContext();
      this.ui.updateHud(s, this.uiState);
    };
    this._hqReturnTimer = setTimeout(tryHqReturn, Math.max(200, delayMs));
  }

  /**
   * Immediately transfer command focus to the next actionable player squad after Spy Satellite completes
   * (zero delay after PiP closes). Prefers `preferredUid` only if it can still act right now.
   */
  _focusNextActionableUnitAfterSatellite(preferredUid = null) {
    this._cancelHqReturnTimer();
    this._cancelAutoCycleTimer();
    if (!this.inGame || !this.state || this.aiRunning) return false;
    const s = this.state;
    if (s.over || s.activeTeam !== 'player' || (s.activeActionMode || 'normal') !== 'normal') return false;

    let nextU = null;
    if (this._isConveyor5Active(s)) {
      const curTact = Math.max(1, Math.min(4, Number(this._tactState?.currentTact) || 1));
      const scanOrder = [curTact, ...this._getConveyorTactScanOrder(curTact)];
      const curPool = this._getActionableSquadsForTact(s, curTact);
      if (preferredUid != null) {
        const prefHit = curPool.find((u) => u.uid === preferredUid);
        if (prefHit) nextU = prefHit;
      }
      if (!nextU) {
        for (let i = 0; i < scanOrder.length; i++) {
          const tact = scanOrder[i];
          const pool = tact === curTact ? curPool : this._getActionableSquadsForTact(s, tact);
          if (pool.length > 0) {
            if (curTact === 1 && tact !== 1) this._tactState.tact1Exited = true;
            this._tactState.currentTact = tact;
            nextU = pool[0];
            break;
          }
        }
      }
      if (!nextU) {
        const allReady = this._getAllConveyorActionableSquads(s);
        if (allReady.length > 0) {
          nextU = allReady[0];
          const tNum = getEffectiveUnitTact(nextU, this._tactState?.ambushWaitIds);
          if (tNum >= 1 && tNum <= 4) this._tactState.currentTact = tNum;
        }
      }
    } else {
      const primary = this._getPrimaryPlayerSquads(s);
      const cleanup = primary.length > 0 ? primary : this._getCleanupPlayerSquads(s);
      let pool = cleanup;
      if (!pool.length) {
        const ctx = {
          ...this.uiState,
          heldUnitIds: this._heldUnitIdsThisTurn,
          tactState: this._tactState
        };
        pool = sortSquadsByTacticalPriority(
          getAliveUnits(s, 'player').filter(
            (u) =>
              u &&
              u.alive &&
              u.embarkedInId == null &&
              u.typeId !== 'supply_truck' &&
              !this._heldUnitIdsThisTurn?.has(u.uid) &&
              hasMeaningfulActions(s, u, ctx)
          )
        );
      }
      if (preferredUid != null) {
        nextU = pool.find((u) => u.uid === preferredUid) || null;
      }
      if (!nextU && pool.length > 0) {
        nextU = pickNextPrioritySquad(s, pool, null, null) || pool[0];
      }
    }

    if (!nextU && preferredUid != null) {
      const prefAlive = getUnitById(s, preferredUid);
      if (prefAlive && prefAlive.alive && prefAlive.team === 'player') nextU = prefAlive;
    }
    if (!nextU) return false;
    this.selectUnitById(nextU.uid, { noCamera: true, fromTactSync: true });
    // Stage 2.19a Node 2.1: Always return Overview camera smoothly back to active squad after РАССВЕТ (including bakhmut!)
    if (!this.isSquadCamActive()) {
      this.panToUnitWithRadius(nextU, [], false, { forceCenter: true });
      if (s.scenarioId !== 'bakhmut') {
        this._applyUnitCameraDistance(nextU);
      }
    }
    this._updateHoverContext();
    this.ui.updateHud(s, this.uiState);
    return true;
  }

  /**
   * Deterministically clears all transient input locks, phase overlays, and HUD hiding classes
   * whenever control returns to the player (end of enemy turn, Defend cancelled, unit switch, match start).
   */
  _restorePlayerTurnHudAndInputs() {
    this._canvasDragged = false;
    this._pointerOverAbilityBar = false;
    if (this.state && this.state.activeTeam === 'player' && !this.state.over) {
      this.aiRunning = false;
      this.uiState.aiRunning = false;
      this._endTurnInFlight = false;
    }
    this.renderer?.hidePipCam?.();
    this._cleanupFlyoverUi?.();
    this.renderer?.renderer3d?.clearTransientCameraLocks?.();
    if (typeof document !== 'undefined') {
      const gs = document.getElementById('game-screen');
      if (gs && this.inGame && this.state && !this.state.over && this.state.activeTeam === 'player') {
        gs.classList.remove('flyover-active', 'fpv3d-active', 'enemy-turn-active');
        if (!this.uiState?.cinemaDemoActive && !this._cinemaDemo?.active) {
          gs.classList.remove('cinema-demo-mode');
        }
      }
      document.getElementById('cv-wrap')?.classList.remove('is-squad-hud-dim');
      document.getElementById('enemy-turn-banner')?.classList.add('hidden');
      document.getElementById('phase-announce')?.classList.add('hidden');
      if (!this.state?.activeActionMode || this.state.activeActionMode === 'normal') {
        document.getElementById('mode-banner')?.classList.add('hidden');
      }
      const hud6a = document.getElementById('hud-6a');
      if (hud6a && !this.uiState?.cinemaDemoActive && !this._cinemaDemo?.active) {
        hud6a.classList.remove('hidden');
        hud6a.style.display = '';
        hud6a.style.opacity = '';
        for (const id of ['hud6a-tl', 'hud6a-tr', 'hud6a-bl', 'hud6a-bc', 'hud6a-br']) {
          const part = document.getElementById(id);
          if (part) {
            part.classList.remove('hidden');
            part.style.display = '';
            part.style.opacity = '';
            part.style.visibility = '';
          }
        }
      }
    }
  }

  /**
   * Centralized input-lock watchdog: guarantees stale combat previews, dead targeting modes,
   * or lingering blocking VFX/action cams NEVER paralyze unit selection or map clicks.
   */
  _sanitizePlayerInputLocks({ allowInterruptVfx = false } = {}) {
    const s = this.state;
    if (!s) return;
    this._canvasDragged = false;
    this._pointerOverAbilityBar = false;
    if (s.pendingCombat) {
      const pAtt = s.pendingCombat.attackerId != null ? getUnitById(s, s.pendingCombat.attackerId) : null;
      const pTgt = s.pendingCombat.targetId != null
        ? getUnitById(s, s.pendingCombat.targetId)
        : (s.pendingCombat.defenderId != null ? getUnitById(s, s.pendingCombat.defenderId) : null);
      if (allowInterruptVfx || !pAtt || !pAtt.alive || (pTgt && !pTgt.alive)) {
        s.pendingCombat = null;
        this.ui.hideCombatPreview?.();
      }
    }
    if (this.uiState?.spotterAimMode) {
      const suCheck = getSelectedUnit(s);
      if (allowInterruptVfx || !suCheck || !suCheck.alive || suCheck.team !== 'player' || (suCheck.ap || 0) <= 0) {
        this.uiState.spotterAimMode = false;
        if (this.renderer?.canvas) this.renderer.canvas.style.cursor = '';
      }
    }
    // Never leave a 0-AP or dead squad trapped in targeting mode (and strip removed flare/sandbag modes)!
    if (s.activeActionMode === 'flare' || s.activeActionMode === 'engineer_sandbag') {
      setActionMode(s, 'normal');
      this.uiState.hoverEngPreview = null;
      if (this.renderer?.canvas) this.renderer.canvas.style.cursor = '';
    }
    if (s.activeActionMode && s.activeActionMode !== 'normal') {
      const isHqActMode = s.activeActionMode === 'hq_satellite' || s.activeActionMode === 'hq_artillery' || s.activeActionMode === 'hq_missile' || s.activeActionMode === 'hq_resupply';
      if (!isHqActMode) {
        const suModeChk = getSelectedUnit(s);
        if (!suModeChk || !suModeChk.alive || suModeChk.team !== 'player' || getAvailableCombatAp(suModeChk) < 1) {
          setActionMode(s, 'normal');
          this.uiState.hoverSmokeTiles = null;
          this.uiState.hoverEngPreview = null;
          this.uiState.hoverRpgBreach = null;
          if (this.renderer?.canvas) this.renderer.canvas.style.cursor = '';
        }
      }
    }
    if (allowInterruptVfx) {
      this.renderer?.clearBlockingAnimations?.();
      if (this.renderer?.isStoryMoveCamActive?.()) this.renderer.skipStoryMoveCam();
      if (this.renderer?.isDuelCamActive?.()) this.renderer.skipDuelCam();
      if (this.renderer?.renderer3d?.isFpvCamActive?.()) this.renderer.hidePipCam?.();
      this.renderer?.renderer3d?.clearTransientCameraLocks?.();
    }
  }

  _getPlayerHqBase(s = this.state) {
    if (!s || !Array.isArray(s.units)) return null;
    return s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'hq_bunker' || getUnitType(u.typeId)?.isHq)) || null;
  }

  _isWithinHqResupplyZone(s = this.state, x, y) {
    const hqBase = this._getPlayerHqBase(s);
    if (!hqBase) return true;
    const maxR = (HQ_SUPPORT.hq_resupply?.range || 28) + 0.05;
    return Math.hypot(x - hqBase.x, y - hqBase.y) <= maxR;
  }

  selectUnitById(uid, opts = {}) {
    if (opts.fromSquadStrip && this._autoBattleActive) {
      this.stopAutoBattleWithCleanReturn();
      opts = { ...opts, forceCenter:false, noCamera:true };
    }
    if (!this.state || this.state.activeTeam !== 'player' || this.aiRunning) return;
    if (this._autoBattleActive && !opts?.fromAutoBattle) return;
    // Stage 2.19b Node 1.3: Clicking a dead/self-destructed UAV slot NEVER clears selectedUnitId to null!
    const preCand = getUnitById(this.state, uid);
    if (!preCand || !preCand.alive || (preCand.hp || 0) <= 0) return;
    // Stage 2.19b Node 2.2: Clicking a highlighted .is-resupply-target roster card during active ПОДВОЗ
    // immediately delivers HQ ammo resupply to that frontline squad (even >= 9 tiles from HQ)!
    if (
      this.state.activeActionMode === 'hq_resupply' &&
      opts?.fromSquadStrip &&
      preCand.team === 'player' &&
      unitNeedsAmmoResupply(preCand)
    ) {
      const lang = this.state.lang || 'ru';
      const res = CombatSystem.executeHqSupport(this.state, 'player', 'hq_resupply', preCand.x, preCand.y);
      if (res?.ok) {
        this._cancelHqReturnTimer();
        this._cancelAutoCycleTimer();
        this._prevSelectedUnitIdBeforeHq = null;
        consumeHommHqOrder(this.state, 'hq_resupply');
        if (preCand.typeId === 'ass' && this.uiState.assaultSpecialAmmo) {
          this.uiState.assaultSpecialAmmo.set(preCand.uid, {
            grenade: preCand.grenadeAmmo ?? 2,
            rpg: preCand.rpgAmmo ?? 2
          });
        }
        soundEngine.playResupply?.();
        this.renderer?.spawnSquadCallout?.(preCand.x, preCand.y, t(lang, 'callout.hq_resupplied'), 'green', 1700);
        this.ui?.showClickFeedback?.(null, null, t(lang, 'callout.hq_resupplied'), '', 'ok', 2000);
        this.uiState.abilityZone = null;
        setActionMode(this.state, 'normal');
        this._recomputeHighlights();
        this._updateHoverContext();
        const prevSelBeforeResupply = this.state.selectedUnitId;
        this.ui?.invalidateHud6aCache?.();
        this.ui?.updateHud?.(this.state, this.uiState);
        this._scheduleAutoNextSquad(preCand.uid, 240, {
          afterHqResupply: true,
          resuppliedUnitId: preCand.uid,
          prevSelectedUnitId: prevSelBeforeResupply
        });
        return;
      }
    }
    // Stage 2.16b Node 2.1: Clicking a roster squad card during ANY `hq_*` mode cleanly exits `hq_*` -> `normal`
    // and restores normal selection highlight on that squad!
    if (this.state.activeActionMode && this.state.activeActionMode.startsWith('hq_') && opts?.fromSquadStrip) {
      setActionMode(this.state, 'normal');
      this.uiState.abilityZone = null;
      this.ui?.hideClickFeedback?.();
      this.ui?.updateHoverWarning?.(0, 0, '');
    }
    const wasInSquadCam = this.isSquadCamActive();
    if (!opts?.fromAutoSwitch && !opts?.fromTactSync && !opts?.fromGuide) {
      this._clearHqStrikeCamLock();
    }
    if (this._manualSquadCamRearUid != null && this._manualSquadCamRearUid !== uid) {
      this._manualSquadCamRearUid = null;
    }
    this._sanitizePlayerInputLocks({ allowInterruptVfx: true });
    this.renderer?.renderer3d?.clearTransientCameraLocks?.();
    this.uiState.spotterAimMode = false;
    this._cancelAutoCycleTimer();
    this._cancelHqReturnTimer();
    this._clearAntiGrailConfirm();
    const cand = getUnitById(this.state, uid);
    // Stage 2.21 Node 1.1: Clicking a dead/expended roster card pans Overview to its loss tile without clearing selectedUnitId!
    if (cand && (!cand.alive || (cand.hp ?? 0) <= 0) && opts?.fromSquadStrip) {
      if (this.isSquadCamActive()) {
        this.exitSquadCam?.({ smooth: true });
      }
      this.renderer?.glideTo?.(this.state, cand.x, cand.y, 480);
      return;
    }
    // Step 9: Manually clicking a ready Recon Drone (`rec`/`uav`, AP>=1, !acted) ALWAYS unlocks Tact 1
    // even on Turn 4+ in strict mode so the player never loses recon aiming while fog remains!
    if (
      cand &&
      cand.alive &&
      cand.team === 'player' &&
      !opts?.fromTactSync &&
      this._tactState?.enabled &&
      (cand.typeId === 'rec' || cand.typeId === 'uav') &&
      !cand.acted &&
      getAvailableCombatAp(cand) >= GAME_CONSTANTS.RECON_AP_COST
    ) {
      this._tactState.currentTact = 1;
      this._tactState.tact1Exited = false;
    }
    // Manually selecting ANY ready friendly combat squad (including FPV drones & Mortar!)
    // ALWAYS aligns the conveyor tact to that squad during human play so it is NEVER locked out of move/attack!
    if (
      cand &&
      cand.alive &&
      cand.team === 'player' &&
      cand.typeId !== 'supply_truck' &&
      !getUnitType(cand.typeId)?.staticObj &&
      (!opts?.fromTactSync || !this._autoBattle?.active) &&
      this._tactState?.enabled
    ) {
      const targetTact = getEffectiveUnitTact(cand, this._tactState.ambushWaitIds);
      if (this._tactState.currentTact === 1 && targetTact !== 1) {
        this._tactState.tact1Exited = true;
      }
      if (targetTact >= 1 && targetTact <= 4) {
        this._tactState.currentTact = targetTact;
      }
    }
    const isStrictLocked = Boolean(
      cand &&
      this._isConveyor5Active(this.state) &&
      !canUnitActInTact(this.state, cand, this._tactState)
    );
    const prevSelId = this.state?.selectedUnitId ?? null;
    if (this.state.pendingCombat) {
      this.state.pendingCombat = null;
      this.ui.hideCombatPreview?.();
    }
    this.uiState.inspectedUnitId = null;
    const u = setSelectedUnit(this.state, uid);
    if (u && u.team === 'player' && u.alive) {
      this.renderer?.renderer3d?.markOverviewManualPan?.(false);
    }
    if (u && u.team === 'player' && u.alive && !opts?.fromTactSync && !opts?.fromAutoSwitch) {
      this._lastExplicitSelectedUid = u.uid;
    }
    setActionMode(this.state, 'normal');
    // Clear transient hover/range/threat overlays on unit switch so no parasitic orange highlight lingers!
    if (u && u.uid !== prevSelId) {
      this.uiState.hoverAttackRangeGrid = null;
      this.uiState.hoverFireLine = null;
      this.uiState.hoverIncomingFireFan = null;
      this.uiState.hoverOverwatchThreats = null;
    this.uiState.weaponSelectActive = false;
    this.uiState.weaponExplicitUid = null;
    this.uiState.weaponExplicitSlot = null;
      this.uiState.coverMagnetTile = null;
      this.uiState.hoverBlockedTile = null;
      this.uiState.hoverRpgBreach = null;
      this.uiState.hoverEngPreview = null;
      this.uiState.hoverSwapTarget = null;
      this.uiState.hoverSwapRefusal = null;
      this.uiState.repeatActedClickTile = null;
    }
    if (u && (u.uid !== prevSelId || (!opts?.fromTactSync && !opts?.fromGuide && !opts?.preserveWeaponMode) || (u.ap || 0) <= 0)) {
      this.uiState.weaponAimMode = false;
      this.uiState.assaultWeaponMode = 'mg';
      this.uiState.weaponSelectActive = false;
    this.uiState.weaponExplicitUid = null;
    this.uiState.weaponExplicitSlot = null;
      this.uiState.weaponExplicitUid = null;
      this.uiState.weaponExplicitSlot = null;
      this.uiState.hoveredWeaponSlot = null;
      if (u.uid !== prevSelId) this.uiState.classSubMode = null;
    }
    // Release any lingering post-shot camera hold immediately when switching to another squad
    const scHold = this.renderer?.renderer3d?._squadCam;
    if (scHold && u && u.uid !== prevSelId) {
      scHold.shotHoldMs = 0;
      scHold.hasShotHoldTarget = false;
    }
    if (u && this._immersionManualOverrideUid !== u.uid) {
      this._immersionManualOverrideUid = null;
    }
    if (u && u.team === 'player' && !opts?.fromTactSync && !opts?.silent) {
      this.renderer?.triggerUnitFeedback?.(u.uid, 'select', { x: u.x, y: u.y });
    }
    if (!opts?.fromGuide) {
      const matchesGuide = Boolean(this.uiState.guideStep && this.uiState.guideStep.unitId === uid);
      if (!matchesGuide) {
        this.uiState.guideOnDemand = false;
        if (!this.state.scenario?.isTutorial) {
          this.uiState.guideEnabled = false;
          this.uiState.guideStep = null;
        }
        this.uiState.guideArc3D = null;
        this.uiState.trainingBeamTile = null;
      }
    }
    this._checkBridgeheadOperationStage();
    if (u && u.team === 'player' && !opts?.fromTactSync && !opts?.fromGuide) {
      this._advanceOnboarding('select_or_recon');
    }
    this._recomputeHighlights();
    const switchedSelUnit = Boolean(u && u.uid !== prevSelId);
    const blockBgPanAfterTurnEnd = Boolean(
      this._turnEndPullbackDone && (opts?.fromTactSync || opts?.fromAutoSwitch || opts?.fromGuide)
    );
    if (u && !opts?.noCamera && !blockBgPanAfterTurnEnd && !this.isSquadCamActive()) {
      const useSoftFocus = Boolean(opts?.softFocus && !opts?.forceCenter);
      if (opts?.forceCenter || opts?.fromAutoSwitch) {
        this.panToUnitWithRadius(u, [], false, { forceCenter: true });
        if (opts?.fromAutoSwitch) {
          this.renderer?.renderer3d?.camera?.restoreUserCameraDistance?.();
        }
      } else if (useSoftFocus) {
        this.panToUnitWithRadius(u, [], false, { softFocus: true });
        this.renderer?.renderer3d?.camera?.restoreUserCameraDistance?.();
      } else {
        this.panToUnitWithRadius(u, [], false);
      }
      if (!useSoftFocus && !opts?.fromAutoSwitch) {
        this._applyUnitCameraDistance(u);
      }
      if (switchedSelUnit && !opts?.fromTactSync && !opts?.silent && this.state.scenarioId !== 'bakhmut') {
        this.renderer?.renderer3d?.ensureOverviewCameraClearUnitLos?.(this.state, u);
      }
    }
    const sqCamActiveOrWas = Boolean(wasInSquadCam || this.isSquadCamActive());
    const isRearOvOnly = Boolean(u && u.team === 'player' && this._isRearOverviewOnlyUnit(u));
    this._manualSquadCamRearUid = null;
    if (opts?.fromAutoBattle) {
      if (this.isSquadCamActive() && u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker') {
        this.uiState.squadCamActive = true;
        this.uiState.squadCamUnitId = u.uid;
      }
    } else if (isRearOvOnly) {
      // Stage 2.18b Node 2.2: Rear support crews (`РЭБ`, `МН-1`, `МН-2`, `supply_truck`) NEVER enter SquadCam;
      // clicking their card in `#hud6a-squad-strip` while inside SquadCam smoothly exits to Overview centered on that unit!
      if (sqCamActiveOrWas) {
        this.exitSquadCam(false, { silent: Boolean(opts?.silent) });
      }
      if (u && !opts?.noCamera) {
        this.panToUnitWithRadius(u, [], false, {
          forceCenter: true,
          softFocus: false,
          manualOverrideHqLock: true
        });
        if (!opts?.fromAutoSwitch) {
          this._applyUnitCameraDistance(u);
        }
      }
    } else if (isBakhmutPolygonScenario(this.state)) {
      if (!opts?.noCamera || sqCamActiveOrWas) {
        const stayedInSquadCam = this._syncPolygonLabyrinthCamera({
          silent: Boolean(opts?.silent),
          preserveActiveSquadCam: sqCamActiveOrWas && !opts?.allowExitSquadCam
        });
        // Guarantee camera & focus ALWAYS move onto u when switching in Overview or SquadCam!
        if (!stayedInSquadCam && u && !opts?.noCamera) {
          this.panToUnitWithRadius(u, [], false, { forceCenter: !opts?.fromAutoSwitch, softFocus: Boolean(opts?.fromAutoSwitch) });
          if (!opts?.fromAutoSwitch) {
            this._applyUnitCameraDistance(u);
          }
          if (switchedSelUnit && !opts?.fromTactSync && !opts?.silent) {
            this.renderer?.renderer3d?.ensureOverviewCameraClearUnitLos?.(this.state, u);
          }
        }
      }
    } else if (sqCamActiveOrWas && !opts?.allowExitSquadCam) {
      if (this.uiState.immersionCamMode) {
        this._syncImmersionCameraForContext({ silent: Boolean(opts?.silent) });
      }
      if (u && u.alive && u.team === 'player') {
        this.uiState.squadCamActive = true;
        this.uiState.squadCamUnitId = u.uid;
        const isUavSw = Boolean(this.renderer?.renderer3d?._isUavSquadCamUnit?.(u));
        this.ui?.setSquadCamVignette?.(!isUavSw, Boolean(this.uiState.inLabyrinthQuarter && !isUavSw));
        this.renderer?.enterSquadCam?.(this.state, u.uid, this.uiState);
      }
      this._evaluateSquadCamRadioDispatch();
    } else if (this.uiState.immersionCamMode) {
      if (!opts?.noCamera) {
        this._syncImmersionCameraForContext({ silent: Boolean(opts?.silent) });
      }
    }
    if (!opts?.skipHud) {
      this._updateHoverContext();
    }
    // Stage 2.19a Node 2.3: When selecting EW (`РЭБ`) on tight Overview zoom (< 17.0m), smoothly zoom out
    // to ~18.5m centered on РЭБ so the entire R=4 cyan EW dome & move perimeter fit cleanly inside the viewport!
    if (
      u &&
      u.alive &&
      u.team === 'player' &&
      (u.typeId === 'ew' || u.typeId === 'rer_station') &&
      !this.isSquadCamActive() &&
      !opts?.noCamera &&
      this.renderer?.renderer3d?.camera
    ) {
      const camEw = this.renderer.renderer3d.camera;
      const curD = Number.isFinite(camEw.goalDistance) ? camEw.goalDistance : (camEw.distance || 20);
      if (curD < 17.0) {
        const targetEwDist = 18.8;
        camEw.goalDistance = targetEwDist;
        camEw.userCameraDistance = targetEwDist;
        this._focusOverviewOnTileOptical?.(this.state, u.x, u.y, false, 0.45, 0.092);
        this.panToUnitWithRadius(u, [], false, { forceCenter: true });
      }
    }
    // Always invalidate 3D tactical overlay sig, HUD AP cache & keep move plates freshly computed after camera sync!
    if (this.renderer?.renderer3d) {
      this.renderer.renderer3d._overlaySig = '';
      this.renderer.renderer3d._flatLinesForceRefresh = true;
    }
    if (u?.team === 'player' && MapEngine.getRemainingMoveApBudget(u) > 0 && !this.state.highlights?.move?.length) {
      this._recomputeHighlights();
    }
    if (!opts?.skipHud) {
      this.ui?.invalidateHud6aCache?.();
      this.ui.updateHud(this.state, this.uiState);
    }
  }

  cycleActiveUnit() {
    if (!this.state || this.state.activeTeam !== 'player' || this.aiRunning || this.state.over) return;
    this._sanitizePlayerInputLocks({ allowInterruptVfx: true });
    if (this.state.pendingCombat) {
      this.state.pendingCombat = null;
      this.ui.hideCombatPreview?.();
    }
    this.uiState.spotterAimMode = false;
    setActionMode(this.state, 'normal');
    this._cancelAutoCycleTimer();

    // Stage 2.23d Node 1.3: Physical Tab cycles in canonical left-to-right 13-card roster order
    // to the next alive allied squad with `isUnitExhaustedForTurn === false`, or across all alive squads if all are done.
    const orderedAlive = getOrderedRosterPlayerUnits(this.state, { aliveOnly: true });
    if (orderedAlive.length === 0) {
      this._recomputeHighlights();
      if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
      this._updateHoverContext();
      this.ui.updateHud(this.state, this.uiState);
      return;
    }

    const curUid = this.state.selectedUnitId;
    const curIdx = orderedAlive.findIndex((u) => u.uid === curUid);
    const startIdx = curIdx >= 0 ? curIdx : -1;
    const n = orderedAlive.length;
    let nextUnit = null;
    for (let step = 1; step <= n; step++) {
      const cand = orderedAlive[(startIdx + step + n) % n];
      if (!cand) continue;
      if (!this.isUnitExhaustedForTurn(cand)) {
        nextUnit = cand;
        break;
      }
    }
    if (!nextUnit) {
      nextUnit = orderedAlive[(startIdx + 1 + n) % n];
    }
    if (!nextUnit) return;

    if (!this._tabVisitedThisTurn) this._tabVisitedThisTurn = new Set();
    this._tabVisitedThisTurn.add(nextUnit.uid);
    this.selectUnitById(nextUnit.uid, { fromTabCycle: true, forceCenter: true });
    setActionMode(this.state, 'normal');
    this._recomputeHighlights();
    if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
    this._updateHoverContext();
    this.ui.updateHud(this.state, this.uiState);
  }

  _clearSelectionAndPreviews() {
    if (!this.state) return;
    setSelectedUnit(this.state, null);
    setActionMode(this.state, 'normal');
    clearHighlights(this.state);
    this.uiState.attackRangeGrid = null;
    this.uiState.hoverAttackRangeGrid = null;
    this.uiState.targetCallouts = { available: [], blocked: [], all: [] };
    this.uiState.abilityZone = null;
    this.uiState.coverMagnetTile = null;
    this.uiState.hoverPath = null;
    this.uiState.hommStepTrail = null;
    this.uiState.hoverSafety = null;
    this.uiState.reconHoverTiles = null;
    this._recomputeHighlights();
    if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
    this._updateHoverContext();
    this.ui?.invalidateHud6aCache?.();
    this.ui.updateHud(this.state, this.uiState);
  }

  cancelActionMode() {
    if (!this.state) return;
    setActionMode(this.state, 'normal');
    this.uiState.guideOnDemand = false;
    this.uiState.hoverAttackRangeGrid = null;
    this.uiState.hoveredWeaponSlot = null;
    this.uiState.weaponExplicitUid = null;
    this.uiState.weaponExplicitSlot = null;
    this.uiState.weaponSelectActive = false;
    this.uiState.weaponExplicitUid = null;
    this.uiState.weaponExplicitSlot = null;
    this.uiState.abilityZone = null;
    this._checkBridgeheadOperationStage();
    this._recomputeHighlights();
    if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
    this._updateHoverContext();
    if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
    this.ui?.invalidateHud6aCache?.();
    this.ui.updateHud(this.state, this.uiState);
  }

  _clearAntiGrailConfirm() {
    this._antiGrailConfirmUid = null;
    if (this.uiState) this.uiState.antiGrailArmedUid = null;
    if (this._antiGrailTimer) {
      clearTimeout(this._antiGrailTimer);
      this._antiGrailTimer = null;
    }
  }

  _canUseHq(supportId) {
    if (!this.state || this.state.activeTeam !== 'player' || this.state.over) return false;
    return canIssueHommHqOrder(this.state, supportId, this._tactState);
  }

  setHoveredWeaponSlot(mode) {
    if (!this.uiState) return;
    const next = (mode === 'mg' || mode === 'grenade' || mode === 'rpg') ? mode : null;
    if (this.uiState.hoveredWeaponSlot === next) return;
    this.uiState.hoveredWeaponSlot = next;
  }

  triggerSectorSatellitePulse(order = null, point = null) {
    const s = this.state;
    if (!s || s.over || this.aiRunning || s.activeTeam !== 'player') return false;
    if (s.scenario?.isTutorial) {
      this.toggleHqMode('hq_satellite');
      return true;
    }
    const lang = s.lang || 'ru';
    if (!CombatSystem.isHqCommsOnline?.(s, 'player', 'hq_satellite')) {
      soundEngine.playUiClick?.();
      this.ui?.showClickFeedback?.(null, null, t(lang, 'hud6a.top_sat_hq_lost'), '', 'warn', 2400);
      return false;
    }
    if (!this._canUseHq('hq_satellite')) {
      const hqSt = s.hqSupport?.player?.hq_satellite || {};
      const cd = Math.max(0, hqSt.cooldownLeft || 0);
      const ch = Math.max(0, hqSt.charges || 0);
      soundEngine.playUiClick?.();
      if (cd > 0) {
        this.ui?.showClickFeedback?.(null, null, t(lang, 'hud6a.hq_cd_refusal', { n: cd }), '', 'warn', 2200);
      } else if (ch <= 0) {
        this.ui?.showClickFeedback?.(null, null, t(lang, 'hud6a.hq_no_charges'), '', 'warn', 2200);
      }
      return false;
    }

    const w = Math.max(1, s.width || s.grid?.[0]?.length || 18);
    const h = Math.max(1, s.height || s.grid?.length || 14);
    const plan = planAutoBattleCameraFrame(s, order || { type: 'satellite' });
    const centerX = point?.x ?? plan.focusGx;
    const centerY = point?.y ?? plan.focusGy;
    const satRad = Math.max(HQ_SUPPORT.hq_satellite?.radius || 32, w + h);
    const prevSelectedUnitId = s.selectedUnitId;
    const beforeVisibleIds = this._getVisibleEnemyIds(s);

    if (s.activeActionMode === 'hq_satellite') {
      setActionMode(s, 'normal');
    }
    const res = order ? AIController.applyTeamAction(s,'player',order)?.result :
      CombatSystem.executeHqSupport(s, 'player', 'hq_satellite', centerX, centerY);
    if (!res?.ok) return false;

    // Preserve active player unit selection (and its movement/attack grid) without ever panning or resetting camera!
    if (prevSelectedUnitId != null) {
      s.selectedUnitId = prevSelectedUnitId;
    }

    consumeHommHqOrder(s, 'hq_satellite');
    this._processHqStrikeAchievements?.('hq_satellite', res);
    this._markTurnStep?.('recon');
    this._clearUndo?.('undo.blocked_intel');
    revealSector(s);
    const r3d = this.renderer?.renderer3d;
    const contacts = s.units.filter(u => u.team === 'enemy' && u.alive &&
      visibleToPlayer(s, u) && !beforeVisibleIds.includes(u.uid));
    const onScan = () => {
      if (this.state !== s) return;
      soundEngine.playSatelliteRadarScan?.({ pan: 0 });
      this.ui?.triggerMinimapSatelliteScan?.(plan.scanMs);
    };
    const onContact = () => {
      if (this.state !== s) return;
      this.playTacticalRadio?.('tact1_satellite');
      this._handleNewlyRevealedEnemies?.(beforeVisibleIds, null, { noCamera: true });
      this.ui?.invalidateHud6aCache?.();
      this.ui?.updateHud(s, this.uiState);
      const n = res.spottedUnitIds?.length ?? contacts.length;
      const msg = n > 0 ? t(lang, 'hud6a.sat_pulse_toast', { n }) : t(lang, 'hud6a.sat_pulse_clear_toast');
      this.ui?.showClickFeedback?.(null, null, msg, '', 'info', 2500);
    };
    if (this.uiState.graphicsMode !== '3d' || !r3d?.available ||
        !r3d.triggerSatelliteRevealWave?.(centerX, centerY, satRad, plan.scanMs,
      { plan, contacts, onScan, onContact })) {
      onScan();
      onContact();
      this._triggerDemo3dReconPip('sat_recon', {
        tx: centerX, ty: centerY, detectedTargets: this._collectDemo3dReconTargets(s, centerX, centerY, satRad, res)
      });
    } else {
      // The order is spent immediately. Contact feedback still waits for the scan.
      this.ui?.invalidateHud6aCache?.();
      this.ui?.updateHud(s, this.uiState);
    }
    this._recomputeHighlights();
    return true;
  }

  toggleHqMode(supportId) {
    if (!this.state || this.aiRunning || this.state.activeTeam !== 'player') return;
    const def = HQ_SUPPORT[supportId];
    if (!def) return;
    this._cancelAutoCycleTimer();
    this._cancelHqReturnTimer();
    const hadGuide = this.uiState.guideEnabled !== false || Boolean(this.uiState.guideOnDemand);
    const prevGuideStep = this.uiState.guideStep;
    if (this.state.activeActionMode === def.actionMode) {
      this.cancelActionMode();
      return;
    }
    if (!this._canUseHq(supportId)) {
      // Stage 2.15a Node 2: Clicking a dimmed/unavailable HQ button emits a clear localized reason in the single top slot!
      const lang = this.state.lang || 'ru';
      const hqSt = this.state.hqSupport?.player?.[supportId] || {};
      const cd = Math.max(0, hqSt.cooldownLeft || 0);
      const ch = Math.max(0, hqSt.charges || 0);
      soundEngine.playUiClick?.();
      if (cd > 0) {
        this.ui?.showClickFeedback?.(null, null, t(lang, 'hud6a.hq_cd_refusal', { n: cd }), '', 'warn', 2200);
      } else if (supportId === 'hq_resupply') {
        this.ui?.showClickFeedback?.(null, null, t(lang, 'hud6a.hq_sup_full'), '', 'warn', 2200);
      } else if (!def.unlimited && ch <= 0) {
        this.ui?.showClickFeedback?.(null, null, t(lang, 'hud6a.hq_no_charges'), '', 'warn', 2200);
      }
      return;
    }
    let resupplyEligibleTargets = null;
    if (supportId === 'hq_resupply') {
      resupplyEligibleTargets = CombatSystem.getHqResupplyTargets(this.state, 'player');
      if (resupplyEligibleTargets.length === 0) {
        soundEngine.playUiClick();
        const lang = this.state.lang || 'ru';
        this.ui.showClickFeedback?.(null, null, t(lang, 'hq.resupply_none'), '', 'warn');
        this._recomputeHighlights();
        this.ui.updateHud(this.state, this.uiState);
        return;
      }
    }
    this._clearHqStrikeCamLock();
    if (this._isHqEligibleFor3dPip(supportId)) {
      void this._ensureDemo3dController(true);
    }
    // Remember the active unit before switching to HQ support so we auto-return after Satellite!
    if (this.state.selectedUnitId != null) {
      this._prevSelectedUnitIdBeforeHq = this.state.selectedUnitId;
    }
    this.uiState.attackRangeGrid = null;
    this.uiState.hoverAttackRangeGrid = null;
    this.uiState.hoverFireLine = null;
    this.uiState.hoverWeaponPreview = null;
    this.uiState.hoverApPreview = null;
    this.uiState.hoverPath = null;
    this.uiState.hommStepTrail = null;
    this.uiState.trainingBeamTile = null;
    this.uiState.guideArc3D = null;
    this._lastHoverKey = '';
    setHoverTile(this.state, null);
    setActionMode(this.state, def.actionMode);
    const cam3d = this.renderer?.renderer3d?.camera || null;
    if (this.isSquadCamActive()) {
      // Stage 2.13a-fix Node 1B + Stage 2.15b Node 1.3: Instant clean transition from SquadCam to comfortable tactical Overview!
      this.exitSquadCam(true);
      if (cam3d && supportId === 'hq_resupply' && cam3d.userCameraDistance == null && (cam3d.goalDistance || 34.5) > 25.5) {
        cam3d.distance = 21.5;
        cam3d.goalDistance = 21.5;
        cam3d.pitch = 0.70;
        cam3d.goalPitch = 0.70;
        cam3d.velDist = 0;
        cam3d.velPitch = 0;
      }
    } else if (cam3d) {
      cam3d.goalX = cam3d.targetX;
      cam3d.goalY = cam3d.targetY;
      cam3d.goalZ = cam3d.targetZ;
      cam3d.goalDistance = cam3d.distance;
      cam3d.goalPitch = cam3d.pitch;
      cam3d.goalYaw = cam3d.yaw;
      cam3d.velX = 0;
      cam3d.velY = 0;
      cam3d.velZ = 0;
      cam3d.velDist = 0;
      cam3d.velPitch = 0;
      cam3d.velYaw = 0;
    }
    // Stage 2.15b Node 1.3: On arming ПОДВОЗ (`hq_resupply`), smoothly pan Overview (preserving current zoom!)
    // onto the eligible needy allied squad closest to HQ (or onto `hq_bunker` itself if none).
    if (supportId === 'hq_resupply') {
      const hqBunker = (this.state.units || []).find(
        (u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker'
      ) || null;
      const refX = hqBunker ? hqBunker.x : ((this.state.width || 16) - 1) * 0.5;
      const refY = hqBunker ? hqBunker.y : Math.max(0, (this.state.height || 12) - 1);
      let focusTile = hqBunker ? { x: hqBunker.x, y: hqBunker.y } : null;
      if (Array.isArray(resupplyEligibleTargets) && resupplyEligibleTargets.length > 0) {
        let bestU = null;
        let bestD2 = Infinity;
        for (let i = 0; i < resupplyEligibleTargets.length; i++) {
          const eu = resupplyEligibleTargets[i];
          if (!eu || !Number.isFinite(eu.x) || !Number.isFinite(eu.y)) continue;
          const dx = eu.x - refX;
          const dy = eu.y - refY;
          const d2 = dx * dx + dy * dy;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestU = eu;
          }
        }
        if (bestU) focusTile = { x: bestU.x, y: bestU.y };
      }
      if (focusTile) {
        this._focusOverviewOnTileOptical(this.state, focusTile.x, focusTile.y, false, 0.45, 0.092);
      }
    }
    this.ui?.hideClickFeedback?.();
    soundEngine.playRadioClick();
    // Preserve Advisor guide ONLY if it is recommending THIS exact HQ support action!
    if (!hadGuide || (prevGuideStep && prevGuideStep.kind !== supportId)) {
      this.uiState.guideOnDemand = false;
    }
    this._recomputeHighlights();
    if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
    this._updateHoverContext();
    if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
    this.ui?.invalidateHud6aCache?.();
    this.ui.updateHud(this.state, this.uiState);
  }

  handleUnitActionButton(actionId) {
    if (!this.state || this.aiRunning || this.state.activeTeam !== 'player') return;
    const su = getSelectedUnit(this.state);
    if (!su || !su.alive) return;
    if (this._isConveyor5Active(this.state) && !canUnitActInTact(this.state, su, this._tactState)) {
      if (!this._autoBattle?.active && su.typeId !== 'supply_truck' && !getUnitType(su.typeId)?.staticObj) {
        const targetTact = getEffectiveUnitTact(su, this._tactState?.ambushWaitIds);
        if (targetTact >= 1 && targetTact <= 4) {
          if (this._tactState.currentTact === 1 && targetTact !== 1) this._tactState.tact1Exited = true;
          this._tactState.currentTact = targetTact;
        }
      } else {
        return;
      }
    }

    if (actionId === 'hold_position') {
      this.holdCurrentUnitPosition(su.uid);
      return;
    }

    if (actionId === 'ambush_wait') {
      this.deferUnitToTact4Ambush(su.uid);
      return;
    }

    if (actionId === 'activate_ew') {
      const res = CombatSystem.activateEw(this.state, su);
      if (res?.ok) {
        soundEngine.playEwHum();
      }
      this._recomputeHighlights();
      this.ui.updateHud(this.state, this.uiState);
      if (res?.ok) this._scheduleAutoNextSquad(su.uid, 380);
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
      if (res?.ok) this._scheduleAutoNextSquad(su.uid, 380);
      return;
    }

    if (actionId === 'drill_entrench') {
      if (shouldRequireAntiGrailConfirm(this.state, su) && this._antiGrailConfirmUid !== su.uid) {
        this._clearAntiGrailConfirm();
        this._antiGrailConfirmUid = su.uid;
        this.uiState.antiGrailArmedUid = su.uid;
        soundEngine.playAlert('warn');
        this.ui.showClickFeedback(
          null,
          null,
          t(this.state.lang, 'homm.antigrail_warn_title'),
          t(this.state.lang, 'homm.antigrail_warn_body'),
          'warn'
        );
        this._antiGrailTimer = setTimeout(() => {
          this._clearAntiGrailConfirm();
          if (this.state) this.ui.updateHud(this.state, this.uiState);
        }, 5200);
        this.ui.updateHud(this.state, this.uiState);
        return;
      }
      this._clearAntiGrailConfirm();
      const res = UnitManager.executeDrill(this.state, su);
      if (res?.ok) {
        soundEngine.playSupply();
        const floatMsg = res.gainedPip
          ? t(this.state.lang, 'drill.pip_float', { pips: res.newPips })
          : t(this.state.lang, 'drill.gained_float', { drill: res.drill });
        this.renderer?.spawnFloatingText(su.x, su.y, floatMsg, '#facc15', 0);
        this.renderer?.renderer3d?.spawnSupplyDrop3D?.(su.x, su.y);
        this.speakRadio?.('drill');
        this._autosaveActiveMatch();
      }
      setActionMode(this.state, 'normal');
      this._recomputeHighlights();
      this.ui.updateHud(this.state, this.uiState);
      const vic = this._checkVictoryWithSectorCollapse(this.state);
      if (vic?.over || this.state.over) {
        this._finishMatch();
      } else if (res?.ok) {
        this._scheduleAutoNextSquad(su.uid, 400);
      }
      return;
    }

    if (actionId === 'engineer_trench' || actionId === 'engineer_bunker' || actionId === 'engineer_fort') {
      const res = UnitManager.executeEngineerAction(this.state, su, su.x, su.y, actionId);
      if (res?.ok) {
        soundEngine.playTrenchDig(this._tilePan(su.x, su.y));
      soundEngine.playTacticalVoice?.('defend');
      }
      setActionMode(this.state, 'normal');
      this._recomputeHighlights();
      this.ui.updateHud(this.state, this.uiState);
      if (res?.ok) this._scheduleAutoNextSquad(su.uid, 380);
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

    if (actionId === 'fpv_launch' || actionId === 'fire_mode') {
      if (this.state.activeActionMode === actionId) {
        this.cancelActionMode();
        return;
      }
      const fireApCost = GAME_CONSTANTS.ATTACK_AP_COST || 2;
      if (su.acted || getAvailableCombatAp(su) < fireApCost || (su.ammo != null && su.ammo <= 0)) {
        soundEngine.playAlert('warn');
        return;
      }
      setActionMode(this.state, actionId);
      this._recomputeHighlights();
      const rangeInfo = CombatSystem.getEffectiveAttackRange(this.state, su);
      if ((this.state.highlights?.attack?.length || 0) === 0) {
        soundEngine.playAlert('warn');
        this.renderer?.spawnFloatingText(
          su.x,
          su.y,
          t(this.state.lang, 'fpv.no_targets_in_range', { max: rangeInfo.maxRange }),
          '#fbbf24',
          0
        );
      } else {
        soundEngine.playRadioClick();
        if (su.typeId === 'mor') {
          const firstAtk = this.state.highlights.attack[0] || null;
          this.renderer?.pullBackForMortarTarget?.(this.state, su, firstAtk);
        }
      }
      this.ui.updateHud(this.state, this.uiState);
      return;
    }

    // Step 5: Immediate Field Bandage & 1-click/target Field Stabilize
    if (actionId === 'field_bandage') {
      const bRes = CombatSystem.useMedkit(this.state, su);
      if (bRes?.ok) {
        const langB = this.state.lang || this.ui?.lang || 'ru';
        this._clearUndo('undo.blocked_intel');
        soundEngine.playSupply(this._tilePan(su.x, su.y));
        this.renderer?.spawnSquadCallout?.(su.x, su.y, t(langB, 'callout.bandaged'), 'green', 1500);
        this._pushCombatLog({ x: su.x, y: su.y, kind: 'heal', key: 'log.ev.bandaged', params: { unit: t(langB, getUnitType(su.typeId)?.nameKey || su.typeId) } });
        this._recomputeHighlights();
        this._updateHoverContext();
        this.ui.updateHud(this.state, this.uiState);
      } else {
        soundEngine.playAlert('warn');
      }
      return;
    }
    if (actionId === 'field_stabilize') {
      const adjCrit = (this.state.units || []).filter(
        (a) => a && a.alive && a.critWounded && a.team === su.team && a.uid !== su.uid && Math.abs(a.x - su.x) + Math.abs(a.y - su.y) === 1
      );
      if (adjCrit.length === 1) {
        const stRes = UnitManager.executeFieldStabilize(this.state, su, adjCrit[0].x, adjCrit[0].y);
        if (stRes?.ok) {
          const langSt = this.state.lang || this.ui?.lang || 'ru';
          this._clearUndo('undo.blocked_intel');
          soundEngine.playSupply(this._tilePan(adjCrit[0].x, adjCrit[0].y));
          this.renderer?.spawnSquadCallout?.(adjCrit[0].x, adjCrit[0].y, t(langSt, 'callout.stabilized'), 'green', 1600);
          this._pushCombatLog({ x: adjCrit[0].x, y: adjCrit[0].y, kind: 'heal', key: 'log.ev.stabilized', params: { unit: t(langSt, getUnitType(adjCrit[0].typeId)?.nameKey || adjCrit[0].typeId) } });
          this._recomputeHighlights();
          this._updateHoverContext();
          this.ui.updateHud(this.state, this.uiState);
          return;
        }
      }
    }

    if (actionId === 'engineer_sandbag' || actionId === 'flare') return; // Removed in /demo/

    // Target-click modes: paradrop, resupply, engineer_mine, engineer_ap_mine, engineer_disarm, repair, field_stabilize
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

  _clearUndo(reasonKey = 'undo.blocked_empty') {
    this._undoStep = null;
    this.uiState.canUndoStep = false;
    this.uiState.undoBlockedReason = reasonKey;
  }

  _countRevealedFog(state) {
    const fog = state?.fog?.player;
    if (!Array.isArray(fog)) return 0;
    let count = 0;
    for (let y = 0; y < fog.length; y++) {
      const row = fog[y];
      if (!row) continue;
      for (let x = 0; x < row.length; x++) {
        if (row[x] === 0) count++;
      }
    }
    return count;
  }

  _getVisibleEnemyIds(state) {
    const out = [];
    if (!state?.units) return out;
    const fog = state.fog?.player;
    for (const u of state.units) {
      if (!u || !u.alive || u.team === 'player') continue;
      if (u.spotted || (fog?.[u.y]?.[u.x] === 0 && u.concealedFor?.player !== true)) {
        out.push(u.uid);
      }
    }
    return out;
  }

  undoLastStep() {
    if (!this.state || this.state.activeTeam !== 'player' || this.aiRunning || this.state.over) return;
    if (!this._undoStep?.snapshot) {
      soundEngine.playAlert('warn');
      this.ui.showClickFeedback(
        null,
        null,
        t(this.state.lang, this.uiState.undoBlockedReason || 'undo.blocked_empty'),
        '',
        'info'
      );
      return;
    }
    const { snapshot, ruts, unitId, hommSnap, pickupsSnap } = this._undoStep;
    const lang = this.state.lang;
    this.state = deserializeState(snapshot);
    this.state.lang = lang;
    if (hommSnap) restoreHommHqSnapshot(this.state, hommSnap);
    if (pickupsSnap) restorePickupsSnapshot(this.state, pickupsSnap);
    if (this.renderer && Array.isArray(ruts)) {
      this.renderer._trackMarks = new Map(ruts);
    }
    this._clearUndo('undo.blocked_empty');
    if (unitId != null) setSelectedUnit(this.state, unitId);
    soundEngine.playUiClick();
    this.ui.hideClickFeedback();
    this.uiState.guideOnDemand = false;
    this._purgeDeadUnitSelectionAndHover();
    this._recomputeHighlights();
    if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
    this._updateHoverContext();
    this.ui?.invalidateHud6aCache?.();
    this.ui.updateHud(this.state, this.uiState);
    this.ui.showClickFeedback(null, null, t(lang, 'undo.done'), '', 'ok');
  }

  _getIdleCombatSquads() {
    if (!this.state || this.state.activeTeam !== 'player' || this.state.over) return [];
    return getAliveUnits(this.state, 'player').filter((u) => {
      if (this._heldUnitIdsThisTurn?.has(u.uid)) return false;
      if (u.typeId === 'supply_truck' || u.autoMode || shouldSkipSupplyTruckInQueue(this.state, u)) return false;
      const def = getUnitType(u.typeId);
      if (!def || def.staticObj || u.embarkedInId != null) return false;
      if ((u.ap || 0) < 1 || u.acted) return false;
      // Only flag untouched squads (full AP) so partial moves don't nag endlessly
      return (u.ap || 0) >= (u.maxAp || 1) - 0.01;
    });
  }

  toggleSmartHqAuto() {
    this.uiState.smartHqAuto = !this.uiState.smartHqAuto;
    this.profile = updateSavedSettings({ smartHqAuto: this.uiState.smartHqAuto });
    this.uiState.coverMagnetTile = null;
    soundEngine.playUiClick();
    if (this.state) {
      this._recomputeHighlights();
      this.ui.updateHud(this.state, this.uiState);
    }
    this._syncSettingsModalState();
  }

  deployVanguardToCover() {
    const s = this.state;
    if (!s || s.activeTeam !== 'player' || this.aiRunning || s.over) return;
    const plan = planVanguardCoverDeployment(s, 'player');
    if (!plan.length) {
      soundEngine.playAlert('warn');
      return;
    }
    const lang = s.lang || 'ru';
    let movedCount = 0;
    for (const step of plan) {
      const u = getUnitById(s, step.unitId);
      if (!u || !u.alive || (u.ap || 0) <= 0) continue;
      const startPos = { x: u.x, y: u.y };
      const res = UnitManager.moveUnit(s, u, step.toX, step.toY, step.path || null);
      if (res?.ok) {
        this._recordMoveOverwatchEvents(res.overwatchEvents, u);
        movedCount++;
        const def = getUnitType(u.typeId);
        const path = Array.isArray(res.path) && res.path.length >= 2 ? res.path : [startPos, { x: u.x, y: u.y }];
        this.renderer?.startUnitMarch(u, path, def?.chassis || 'foot', s, {
          moveCamMode: 'hq',
          cinemaDemoActive: false
        });
        if (def && (def.chassis === 'tracked' || def.chassis === 'wheeled')) {
          this.renderer?.recordTrackPath(path, def.chassis);
        }
      }
    }
    if (movedCount > 0) {
      soundEngine.playRadioClick();
      this.speakRadioCustom('radio.callsign_hq', 'smart_hq.vanguard_deployed_radio');
      this._showPraise('smart_hq.vanguard_deployed_toast', '⚡');
      this._recomputeHighlights();
      this.ui.updateHud(s, this.uiState);
    }
  }

  pullSupplyTruckBehindInfantry() {
    const s = this.state;
    if (!s || s.activeTeam !== 'player' || this.aiRunning || s.over) return;
    const su = getSelectedUnit(s);
    const truck = (su && su.alive && su.typeId === 'supply_truck')
      ? su
      : getAliveUnits(s, 'player').find((u) => u.typeId === 'supply_truck' && (u.ap || 0) > 0);
    if (!truck) return;
    const best = findSupplyFollowCoverTile(s, truck);
    if (!best) {
      soundEngine.playAlert('warn');
      this.renderer?.spawnFloatingText?.(truck.x, truck.y, t(s.lang || 'ru', 'smart_hq.supply_no_safe_tile'), '#fbbf24', 0);
      return;
    }
    const startPos = { x: truck.x, y: truck.y };
    const res = UnitManager.moveUnit(s, truck, best.x, best.y, best.path || null);
    if (res?.ok) {
      this._recordMoveOverwatchEvents(res.overwatchEvents, truck);
      const path = Array.isArray(res.path) && res.path.length >= 2 ? res.path : [startPos, { x: truck.x, y: truck.y }];
      this.renderer?.startUnitMarch(truck, path, 'wheeled', s, { moveCamMode: 'hq', cinemaDemoActive: false });
      this.renderer?.recordTrackPath(path, 'wheeled');
      soundEngine.playUiClick();
      this.renderer?.spawnFloatingText?.(truck.x, truck.y, t(s.lang || 'ru', 'hud.supply_maneuver_badge'), '#38bdf8', 120, 2400);
      this._recomputeHighlights();
      this.ui.updateHud(s, this.uiState);
    }
  }

  requestEndPlayerTurn() {
    if (!this.state || this.state.activeTeam !== 'player' || this.aiRunning || this.state.over) return;
    this._advanceOnboarding('end_turn');
    // Smart HQ End-Turn Safety Guard: warn if fragile 2nd-echelon units are exposed ahead of frontline or < 3 tiles from fog!
    const safety = auditEndTurnSafety(this.state, 'player', this.uiState.smartHqAuto !== false);
    if (!safety.safe && safety.exposedRearUnits.length > 0 && !this._confirmedExposedEndTurn) {
      this._confirmedExposedEndTurn = true;
      const first = safety.exposedRearUnits[0];
      const u = getUnitById(this.state, first.uid);
      if (u) {
        this.selectUnitById(u.uid);
        this.renderer?.spawnFloatingText?.(
          u.x,
          u.y,
          t(this.state.lang || 'ru', 'smart_hq.end_turn_rear_warn'),
          '#f87171',
          0
        );
      }
      soundEngine.playAlert('warn');
      this.ui.showEndTurnGuard(safety.exposedRearUnits.length);
      return;
    }
    this._confirmedExposedEndTurn = false;
    if (this.uiState.beginnerMode) {
      const idle = this._getIdleCombatSquads();
      if (idle.length > 0) {
        soundEngine.playAlert('warn');
        this.ui.showEndTurnGuard(idle.length);
        return;
      }
    }
    this.endPlayerTurn();
  }

  focusIdleSquad() {
    const idle = this._getIdleCombatSquads();
    if (!idle.length) return;
    this.selectUnitById(idle[0].uid);
    if (this.state.scenarioId !== 'bakhmut' || this.isSquadCamActive()) {
      this.renderer?.glideTo(this.state, idle[0].x, idle[0].y, 240);
    }
  }

  /**
   * Stage 2.36 (?v=236a): Unified VisualActionBarrier check & rAF waiter (real-time 1.0x pacing).
   */
  async _waitForTurnBanner(session) {
    while (this.uiState.turnBannerVisible && this.inGame && this._matchSession === session) {
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
    return this._matchSession === session && this.inGame;
  }

  isVisualBusy() {
    return Boolean(this.renderer?.isVisualBusy?.() || this.renderer?.renderer3d?.isVisualBusy?.());
  }

  waitForVisualSettle({ postQuietMs = 0, minElapsedMs = 0, maxWaitMs = 14000, fastTest = false, shouldAbort = null } = {}) {
    if (fastTest || (typeof window !== 'undefined' && Boolean(window.__gzFastAutoBattle))) {
      return Promise.resolve(true);
    }
    const useRaf = typeof requestAnimationFrame === 'function' && !(typeof document !== 'undefined' && document.hidden);
    const scheduleTick = useRaf
      ? (cb) => requestAnimationFrame(cb)
      : (cb) => setTimeout(() => cb(typeof performance !== 'undefined' ? performance.now() : Date.now()), 16);
    const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let quietSinceMs = 0;
    return new Promise((resolve) => {
      const step = () => {
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (typeof shouldAbort === 'function' && shouldAbort()) {
          resolve(false);
          return;
        }
        const totalElapsed = now - startMs;
        if (totalElapsed >= maxWaitMs) {
          resolve(true);
          return;
        }
        const busy = this.isVisualBusy();
        if (busy) {
          quietSinceMs = 0;
          scheduleTick(step);
          return;
        }
        if (quietSinceMs === 0) quietSinceMs = now;
        const quietElapsed = now - quietSinceMs;
        if (totalElapsed >= minElapsedMs && quietElapsed >= postQuietMs) {
          resolve(true);
          return;
        }
        scheduleTick(step);
      };
      scheduleTick(step);
    });
  }

  _yieldToBrowserFrame(fastTest = false) {
    if (fastTest || (typeof document !== 'undefined' && document.hidden) || typeof requestAnimationFrame !== 'function') {
      return new Promise((res) => setTimeout(res, 0));
    }
    return new Promise((res) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        res();
      };
      const fallback = setTimeout(done, 32);
      requestAnimationFrame(() => {
        clearTimeout(fallback);
        done();
      });
    });
  }

  _forceCloseAiStepAnims() {
    try {
      this.renderer?.skipPreBattleFlyover?.();
      this.renderer?.skipDuelCam?.();
      this.renderer?.skipStoryMoveCam?.();
      this.renderer?.renderer3d?.stopInWorldFpvStrike?.();
      this.renderer?.renderer3d?.clearEnemyDirectorQueue?.(this.uiState);
      this.renderer?.clearBlockingAnimations?.();
    } catch (_) {
      // ignore cleanup errors during forced watchdog recovery
    }
  }

  _handleRecoveryEvents(recoveryEvents) {
    const s = this.state;
    if (!s || !Array.isArray(recoveryEvents) || recoveryEvents.length === 0) return;
    const fogP = s.fog?.player;
    for (let i = 0; i < recoveryEvents.length; i++) {
      const ev = recoveryEvents[i];
      if (!ev) continue;
      const unit = getUnitById(s, ev.unitId);
      const isVisible =
        ev.team === 'player' ||
        Boolean(unit?.spotted || (fogP?.[ev.y]?.[ev.x] === 0 && unit?.concealedFor?.player !== true));
      if (!isVisible) continue;
      const uDef = getUnitType(ev.typeId);
      const healedRounded = Math.round(Number(ev.healed) || 0);
      if (ev.type === 'field_dressing' && healedRounded > 0) {
        const verbKind = getFieldRecoveryVerbKind(ev.typeId);
        const floatCol = verbKind === 'dressing' ? '#4ade80' : '#38bdf8';
        this.renderer?.spawnFloatingText?.(ev.x, ev.y, `+${healedRounded} ${t(s.lang || 'ru', 'hud6a.hp_unit')}`, floatCol, 0, 1700);
        const hasCharges = ev.dressingsAfter != null && ev.maxDressings != null;
        const logKey =
          verbKind === 'maintenance'
            ? (hasCharges ? 'log.ev.field_maintenance_charges' : 'log.ev.field_maintenance')
            : verbKind === 'repair'
              ? (hasCharges ? 'log.ev.field_repair_self_charges' : 'log.ev.field_repair_self')
              : (hasCharges ? 'log.ev.field_dressing_charges' : 'log.ev.field_dressing');
        this._pushCombatLog({
          x: ev.x,
          y: ev.y,
          kind: verbKind === 'dressing' ? 'heal' : 'repair',
          key: logKey,
          params: {
            unitKey: uDef?.nameKey || ev.typeId,
            x: ev.x,
            y: ev.y,
            hpBefore: ev.hpBefore,
            hpAfter: ev.hpAfter,
            healed: ev.healed,
            left: ev.dressingsAfter,
            max: ev.maxDressings
          },
          isTurningPoint: false
        });
      } else if (ev.type === 'field_repair' && healedRounded > 0) {
        this.renderer?.spawnFloatingText?.(ev.x, ev.y, `+${healedRounded} ${t(s.lang || 'ru', 'hud6a.hp_unit')}`, '#38bdf8', 0, 1700);
        this._pushCombatLog({
          x: ev.x,
          y: ev.y,
          kind: 'repair',
          key: 'log.ev.field_repair',
          params: {
            unitKey: uDef?.nameKey || ev.typeId,
            x: ev.x,
            y: ev.y,
            hpBefore: ev.hpBefore,
            hpAfter: ev.hpAfter,
            healed: ev.healed,
            poolBefore: ev.poolBefore,
            poolAfter: ev.poolAfter,
            maxPool: ev.maxPool
          },
          isTurningPoint: false
        });
      }
    }
  }

  async endPlayerTurn() {
    if (!this.state || this.state.activeTeam !== 'player' || this.aiRunning || this.state.over || this._endTurnInFlight) return;
    if (this.state.pendingCombat) {
      this.state.pendingCombat = null;
      this.ui.hideCombatPreview?.();
    }
    const fastEndTurn = typeof window !== 'undefined' && Boolean(window.__gzFastAutoBattle);
    const sessionAtEntry = this._matchSession;
    this._endTurnInFlight = true;
    // Stage 2.36 (?v=236a): Let any in-flight player march, РАССВЕТ wave, FPV dive, or shell impact finish before switching to Enemy Turn!
    if (!fastEndTurn && this.isVisualBusy()) {
      await this.waitForVisualSettle({
        postQuietMs: 220,
        maxWaitMs: 12000,
        shouldAbort: () => this._matchSession !== sessionAtEntry || !this.inGame || !this.state || this.state.over
      });
      if (this._matchSession !== sessionAtEntry || !this.inGame || !this.state || this.state.activeTeam !== 'player' || this.aiRunning || this.state.over) {
        if (this._matchSession === sessionAtEntry) this._endTurnInFlight = false;
        return;
      }
    }
    // Clear hoverTile, active aiming, splash contours, stale refusal banners, residual recon circles & expired telegraphs
    this.state.hoverTile = null;
    this._clearAimLinesForShot(400);
    this.uiState.assaultWeaponMode = 'mg';
    this.renderer?.clearTacticalAlert?.();
    this.renderer?.clearReconWaveAnimations?.();
    this.renderer?.renderer3d?.clearSatelliteRevealWave?.();
    this._endTurnReconLockSeq = (this._endTurnReconLockSeq || 0) + 1;
    if (Array.isArray(this.state.pendingTelegraphs) && this.state.pendingTelegraphs.length > 0) {
      const curT = this.state.turn || 1;
      this.state.pendingTelegraphs = this.state.pendingTelegraphs.filter((tg) => tg && (!Number.isFinite(tg.impactTurn) || tg.impactTurn >= curT));
    }
    this.ui.hideTacticalAlertBanner?.();
    setActionMode(this.state, 'normal');
    clearHighlights(this.state);
    this._advanceOnboarding('end_turn');
    this._cancelAutoCycleTimer();
    this._cancelHqReturnTimer?.();
    if (!this._autoSupplyRanThisTurn) {
      this._autoSupplyRanThisTurn = true;
      try {
        const spd = this._autoBattle?.active ? (this._autoBattle.speed || 1) : 1;
        await this._executeAutonomousSupplyTact5({ speed: spd });
      } catch (_) {
        // ignore auto-supply hiccups during turn transition
      }
      if (this._matchSession !== sessionAtEntry || !this.inGame || !this.state || this.state.activeTeam !== 'player' || this.aiRunning || this.state.over) {
        if (this._matchSession === sessionAtEntry) this._endTurnInFlight = false;
        return;
      }
    }
    this._clearUndo('undo.blocked_empty');
    this.ui.hideEndTurnGuard?.();
    this.ui.hideClickFeedback?.();
    this.ui.updateHoverWarning?.(0, 0, '');
    // Stage 2.21b Node 1.2: Immediately close any open FPV/Mortar PiP upon starting Enemy Turn (`stalePipOpenDuringEnemyTurn === false`)!
    if (this._demo3dAutoCloseTimer) {
      clearTimeout(this._demo3dAutoCloseTimer);
      this._demo3dAutoCloseTimer = null;
    }
    this._demo3dCtrl?.stop?.();
    this.renderer?.hidePipCam?.();
    this._forceCloseAiStepAnims();
    this.aiRunning = true;
    this.uiState.aiRunning = true;
    const wasSquadCamBeforeTurn = this.isSquadCamActive();
    // Stage 2.23l Node 2.2: Immediately cancel any active turn-end pullback / old smooth overview glide
    // and ensure tactical Overview starts at >= 22.4m (yaw=0°) when zoomed in or exiting SquadCam!
    const keepSquadCamAcrossTurn = Boolean(wasSquadCamBeforeTurn && (this._autoBattle?.active || this._autoBattleActive));
    this.renderer?.renderer3d?.cancelSmoothOverviewGlide?.();
    if (wasSquadCamBeforeTurn && !keepSquadCamAcrossTurn) {
      this.renderer?.renderer3d?.smoothPrepareOverviewForEnemyTurn?.(this.state);
      this.exitSquadCam(false, { silent: true });
      this.ui?.updateHud?.(this.state, this.uiState);
    } else if (keepSquadCamAcrossTurn) {
      const r3dKeep = this.renderer?.renderer3d;
      if (r3dKeep?._squadCam) {
        r3dKeep._squadCam.allowRearSupport = true;
        const curSqU = getUnitById(this.state, r3dKeep._squadCam.unitId);
        if (!curSqU || !curSqU.alive || curSqU.typeId === 'hq_bunker') {
          const obsInit = planEnemyTurnSquadCamObserver(this.state, { type: 'fire' }, r3dKeep._squadCam.unitId);
          if (obsInit) {
            r3dKeep.directAutoBattleSquadCam?.(this.state, obsInit.allyUnitId, this.uiState, {
              desiredYaw: obsInit.desiredYaw ?? Math.PI * 0.5,
              transitionMs: 240
            });
            this._lastSquadCamCutAtMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
          }
        }
      }
      this.uiState.squadCamActive = true;
      this.ui?.updateHud?.(this.state, this.uiState);
    } else {
      this.renderer?.renderer3d?.smoothPrepareOverviewForEnemyTurn?.(this.state, {
        minDist: 19.5,
        maxDist: 23.5,
        preserveYaw: Boolean(this._autoBattleActive)
      });
    }
    const enemyTurnStartedAtMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this._lastEnemyTurnTelemetry = {
      turn: this.state?.turn || 1,
      currentAiPhase: 0,
      exitedSquadCamToOverview: wasSquadCamBeforeTurn,
      actions: [],
      fowCameraPanCount: 0,
      visibleStrikeHoldsMs: [],
      visibleMoveCalmHeldCount: 0,
      visibleMovePanCount: 0,
      strikeScreenSamples: [],
      maxCameraDriftDuringInFrameMarchM: 0,
      watchdogTimeoutsTriggered: 0
    };
    const prevSelectedUidBeforeTurn =
      this.state.selectedUnitId ??
      this._lastExplicitSelectedUid ??
      null;
    const prevSquadCamUid = null;
    this.state.activeTeam = 'enemy';
    // RC3.5: Strictly silence friendly radio commands during Enemy Turn (weapons & explosions only!)
    radioQueue.clearAllForEnemyTurn?.();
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
    this.uiState.guideArc3D = null;
    this.uiState.trainingBeamTile = null;
    this.uiState.guideOnDemand = false;
    this.ui.hideIntelPopover?.();

    const session = this._matchSession || 0;
    const cam3dBeforeTurn = this.renderer?.renderer3d?.camera || null;
    const savedPlayerZoomDist = cam3dBeforeTurn
      ? (Number.isFinite(cam3dBeforeTurn.userCameraDistance) ? cam3dBeforeTurn.userCameraDistance : cam3dBeforeTurn.goalDistance)
      : null;
    // Prompt 3/5: Smoothly damp Overview zoom into [19.5..23.5 m] via `_ovSpring` WITHOUT a 1-frame `cam.distance` snap onto rooftops!
    if (!wasSquadCamBeforeTurn && !this.isSquadCamActive() && !this.renderer?.renderer3d?.isSquadCamEngaged?.()) {
      this.renderer?.renderer3d?.smoothPrepareOverviewForEnemyTurn?.(this.state, {
        minDist: 19.5,
        maxDist: 23.5,
        preserveYaw: Boolean(this._autoBattleActive)
      });
    }
    let handedBackToPlayer = false;
    let turnIncremented = false;
    try {
      const playerEndRes = UnitManager.endTeamTurn(this.state, 'player');
      this._handleRecoveryEvents(playerEndRes?.recoveryEvents);
      try {
        this.ui.updateHud(this.state, this.uiState);
      } catch (hudErr) {
        console.warn('[AI Turn] Initial HUD update error:', hudErr);
      }

      const wasReserveTriggered = Boolean(this.state.reserveTriggered);
      UnitManager.startTeamTurn(this.state, 'enemy');
      this.ui.updateHud(this.state,this.uiState);
      if (!await this._waitForTurnBanner(session)) return;
      this._applyVeterancyUrbanStealth(this.state);
      if (this.state.lastTurnDamageEvents?.length) {
        const turnDmgEvs = this.state.lastTurnDamageEvents.filter(
          (ev) => !ev || ev.type !== 'damage' || Math.round(Number(ev.amount ?? ev.damage ?? 0)) > 0
        );
        if (turnDmgEvs.length) {
          const fastMortarCheck = typeof window !== 'undefined' && Boolean(window.__gzFastAutoBattle);
          const impactEv = turnDmgEvs.find((ev) => ev && Number.isFinite(ev.x) && Number.isFinite(ev.y));
          if (impactEv && !wasSquadCamBeforeTurn && !this.isSquadCamActive() && !fastMortarCheck) {
            this.renderer?.glideTo?.(this.state, impactEv.x, impactEv.y, 340);
            if (cam3dBeforeTurn && Number.isFinite(cam3dBeforeTurn.goalDistance)) {
              // Stage 2.21b Node 3.2: Keep steady tactical Overview altitude strictly inside [19.5..23.5m] during AI turn!
              cam3dBeforeTurn.goalDistance = Math.max(19.5, Math.min(23.5, cam3dBeforeTurn.goalDistance));
            }
          }
          this.renderer?.spawnCombatEvents(turnDmgEvs, this.state.lang);
          if (impactEv && !wasSquadCamBeforeTurn && !this.isSquadCamActive() && !fastMortarCheck) {
            await sleep(460);
          }
        }
      }
      if (!wasReserveTriggered && this.state.reserveTriggered) {
        const sp0 = this.state.reserveSpawnCoords?.[0] || { x: 0, y: 2 };
        const langNow = this.state.lang || this.ui.lang || 'ru';
        this._pushCombatLog({
          x: sp0.x,
          y: sp0.y,
          kind: 'kill',
          key: 'log.ev.enemy_reserve',
          params: { x: sp0.x, y: sp0.y },
          isTurningPoint: true
        });
        // RC4.9: Keep reserve arrival in log cleanly without cluttering battlefield with `РЕЗЕРВ ВРАГА` pins/banners.
        try {
          this.ui.updateHud(this.state, this.uiState);
        } catch (_) {}
      }
      AIController.resetAiQueue(this.state);

      let actionSteps = 0;
      let visibleActionCount = 0;
      let tickCounter = 0;
      let lastActKey = '';
      let repeatActCount = 0;
      let lastHudUpdateMs = 0;
      const maxAiSteps = isBakhmutPolygonScenario(this.state) ? 0 : 64;
      const maxAiTicks = 320;
      while (actionSteps < maxAiSteps && tickCounter++ < maxAiTicks && this._matchSession === session && this.state && !this.state.over && this.inGame) {
        if (this._checkVictoryWithSectorCollapse(this.state)?.over || this.state.over) break;
        const fastTestNow = typeof window !== 'undefined' && Boolean(window.__gzFastAutoBattle);
        // Stage 2.36 + 2.67 (?v=267a): Guarantee strictly 1 active moving/shooting unit on screen before pulling next AI action!
        if (!fastTestNow && this.isVisualBusy()) {
          await this.waitForVisualSettle({
            postQuietMs: 40,
            maxWaitMs: 4800,
            shouldAbort: () => this._matchSession !== session || !this.inGame || !this.state || this.state.over
          });
        }
        if (this._matchSession !== session || !this.inGame || !this.state || this.state.over) break;
        const prevPlayerHps = !fastTestNow ? new Map() : null;
        if (prevPlayerHps && Array.isArray(this.state.units)) {
          for (let pi = 0; pi < this.state.units.length; pi++) {
            const pu = this.state.units[pi];
            if (pu && pu.team === 'player') prevPlayerHps.set(pu.uid, pu.hp);
          }
        }
        let step = null;
        const beforeSmoke = smokeObservation(this.state);
        try {
          step = AIController.executeNextAiAction(this.state, null, { maxUnitsPerTick: fastTestNow ? 8 : 1 });
        } catch (aiErr) {
          console.warn('[AI Turn] executeNextAiAction error, advancing queue:', aiErr);
          this._forceCloseAiStepAnims();
          break;
        }
        if (!step || step.done) break;
        if (step.yielded && !step.action) continue;
        const act = step.action;
        if (act) {
          actionSteps++;
          // Stage 2.67 (?v=267a): Determine visibility upfront — hidden FoW moves NEVER start 3D marches or stall Enemy Turn!
          const fxPre = act.toX ?? act.fromX;
          const fyPre = act.toY ?? act.fromY;
          const actUnitPre = act.unitId != null ? getUnitById(this.state, act.unitId) : null;
          if (act.type === 'smoke') {
            this._presentSmoke(actUnitPre, act.result, beforeSmoke);
          }
          const mvPathPre = act.type === 'move' && act.fromX != null && act.toX != null
            ? (act.path?.length >= 2 ? act.path : [{x:act.fromX,y:act.fromY},{x:act.toX,y:act.toY}]) : null;
          const sourceVisible = visibleToPlayer(this.state,actUnitPre,act.fromX,act.fromY);
          const destinationVisible = act.type === 'move' && visibleToPlayer(this.state,actUnitPre,fxPre,fyPre);
          const isPreVisibleToPlayer = Boolean(
            sourceVisible || destinationVisible ||
            (Array.isArray(act.overwatchEvents) && act.overwatchEvents.length > 0) ||
            (act.type === 'fire' && act.toX != null && act.toY != null && getUnitAt(this.state, act.toX, act.toY)?.team === 'player') ||
            act.type === 'hq'
          );

          // Hidden FoW action fast-path: apply silently in 0 ms (no march, no camera pan, no sleep/rAF stalls!)
          if (!isPreVisibleToPlayer && !fastTestNow) {
            act._marchAlreadyStarted = true;
            try {
              this._playStepEffects(act, { skipHiddenVisuals: true });
            } catch (_) {}
            if (this._lastEnemyTurnTelemetry) {
              this._lastEnemyTurnTelemetry.actions.push({
                type: act.type,
                aiPhase: act.aiPhase ?? 2,
                unitId: act.unitId ?? null,
                fromX: act.fromX ?? null,
                fromY: act.fromY ?? null,
                toX: act.toX ?? null,
                toY: act.toY ?? null,
                visible: false
              });
            }
            continue;
          }

          visibleActionCount++;
          // Yield 1 browser frame only before visible actions so FPS stays silky smooth without adding latency to hidden FoW turns
          await this._yieldToBrowserFrame(fastTestNow);
          if (this._matchSession !== session || !this.inGame || !this.state || this.state.over) break;

          if (act.type === 'move' && actUnitPre && mvPathPre) {
            const mvDefNow = getUnitType(actUnitPre.typeId);
            this.renderer?.startUnitMarch?.(actUnitPre, mvPathPre, mvDefNow?.chassis || 'foot', this.state, {
              moveCamMode: 'hq',
              reverseGear: Boolean(act.reverseGear || actUnitPre.reverseGear),
              threatMap: this.uiState.threatMap
            });
            if (sourceVisible) this.renderer?.renderer3d?.followCommanderMarch?.(this.state,actUnitPre,mvPathPre);
            act._marchAlreadyStarted = true;
          }
          const actKey = `${act.type || ''}:${act.unitId ?? 'hq'}:${act.fromX ?? ''},${act.fromY ?? ''}->${act.toX ?? ''},${act.toY ?? ''}`;
          repeatActCount = actKey === lastActKey ? repeatActCount + 1 : 0;
          lastActKey = actKey;
          if (repeatActCount >= 5) {
            console.warn('[AI Turn] Breaking repeated AI loop cleanly:', actKey);
            this._forceCloseAiStepAnims();
            break;
          }
          const stepWork = (async () => {
            let isVisibleToPlayer = false;
            let usedThreeBeatDirector = false;
            try {
              const fx = act.toX ?? act.fromX;
              const fy = act.toY ?? act.fromY;
              const actUnit = act.unitId != null ? getUnitById(this.state, act.unitId) : null;
              isVisibleToPlayer = Boolean(
                sourceVisible || destinationVisible ||
                (Array.isArray(act.overwatchEvents) && act.overwatchEvents.length > 0) ||
                (act.type === 'fire' && act.toX != null && act.toY != null && getUnitAt(this.state, act.toX, act.toY)?.team === 'player') ||
                act.type === 'hq'
              );
              const jammedStep = Array.isArray(act.events) && act.events.some((e) => e && e.type === 'jam');
              const canUseThreeBeat = Boolean(
                !fastTestNow &&
                isVisibleToPlayer &&
                act.type === 'fire' &&
                !jammedStep &&
                actUnit &&
                actUnit.team !== 'player' &&
                (act.fromX ?? actUnit.x) != null &&
                (act.fromY ?? actUnit.y) != null &&
                act.toX != null &&
                act.toY != null &&
                this.uiState?.graphicsMode === '3d' &&
                typeof this.renderer?.renderer3d?.queueEnemyDirectorEvent === 'function'
              );
              if (canUseThreeBeat) {
                usedThreeBeatDirector = true;
                this._playStepEffects(act, { deferVisualFireToDirector: true });
                const dmgEv = (act.events || []).find((e) => e && e.type === 'damage');
                const tgtDir = (dmgEv?.targetId != null ? getUnitById(this.state, dmgEv.targetId) : null) ||
                  getUnitAt(this.state, act.toX, act.toY);
                const dmgVal = Math.max(0, Math.round(dmgEv?.amount ?? dmgEv?.damage ?? 0));
                const hpBefVal = tgtDir
                  ? (prevPlayerHps?.get(tgtDir.uid) ?? ((tgtDir.hp ?? 0) + dmgVal))
                  : null;
                const hpAftVal = tgtDir ? (tgtDir.hp ?? 0) : null;
                const attDefDir = getUnitType(actUnit.typeId);
                const heavyDir = Boolean(
                  attDefDir &&
                  (attDefDir.warhead === 'he_area' ||
                    attDefDir.warhead === 'top_attack' ||
                    actUnit.typeId === 'tnk' ||
                    actUnit.typeId === 'apc' ||
                    actUnit.typeId === 'atg' ||
                    actUnit.typeId === 'mor')
                );
                const sFx = act.fromX ?? actUnit.x;
                const sFy = act.fromY ?? actUnit.y;
                if (this.isSquadCamActive()) {
                  const curObsUid = this.renderer?.renderer3d?._squadCam?.unitId ?? this.uiState.squadCamUnitId;
                  const obsPlan = planEnemyTurnSquadCamObserver(this.state, act, curObsUid);
                  if (obsPlan) {
                    if (obsPlan.allyUnitId !== curObsUid) {
                      await this._waitForSquadCamCalmCadence(obsPlan.allyUnitId, () => this._matchSession !== session || !this.inGame || !this.state || this.state.over);
                      this._lastSquadCamCutAtMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
                    }
                    this.renderer?.renderer3d?.directAutoBattleSquadCam?.(this.state, obsPlan.allyUnitId, this.uiState, {
                      desiredYaw: obsPlan.desiredYaw ?? undefined,
                      transitionMs: 240
                    });
                  }
                }
                this.renderer?.markAmbushTile?.(this.state, sFx, sFy);
                this.renderer.renderer3d.queueEnemyDirectorEvent(this.state, {
                  kind: 'ai_fire',
                  attackerUid: actUnit.uid,
                  targetUid: tgtDir?.uid ?? null,
                  fromX: sFx,
                  fromY: sFy,
                  toX: act.toX,
                  toY: act.toY,
                  heavy: heavyDir,
                  attackerTypeId: actUnit.typeId,
                  damage: dmgVal,
                  hpBefore: hpBefVal,
                  hpAfter: hpAftVal,
                  killed: Boolean(dmgEv?.killed || (tgtDir && (!tgtDir.alive || tgtDir.hp <= 0))),
                  onFire: (dirEv) => {
                    const r3dS = this.renderer?.renderer3d;
                    if (this._lastEnemyTurnTelemetry) {
                      this._lastEnemyTurnTelemetry.currentAiPhase = act.aiPhase ?? 1;
                    }
                    if (r3dS?.projectTileToScreen && this._lastEnemyTurnTelemetry) {
                      const spT = r3dS.projectTileToScreen(this.state, act.toX, act.toY, 0.35);
                      if (spT && spT.visible) {
                        const vw = r3dS.viewW || 1920;
                        const vh = r3dS.viewH || 1080;
                        this._lastEnemyTurnTelemetry.strikeScreenSamples.push({
                          aiPhase: act.aiPhase ?? 1,
                          attackerUid: actUnit.uid,
                          targetUid: tgtDir?.uid ?? null,
                          targetTypeId: tgtDir?.typeId ?? null,
                          toX: act.toX,
                          toY: act.toY,
                          xNorm: +(spT.x / vw).toFixed(4),
                          yNorm: +(spT.y / vh).toFixed(4),
                          via: 'director'
                        });
                      }
                    }
                    this._fireDeferredAiCombatVisuals(act, dirEv);
                  },
                  onImpactSync: (dirEv) => {
                    if (dirEv?._emitDeferredImpactEvents) {
                      try { dirEv._emitDeferredImpactEvents(); } catch {}
                    }
                    this._lastSquadIncomingFireMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
                    if (tgtDir?.team === 'player') {
                      if (this.isSquadCamActive()) {
                        this.ui?.triggerSquadCamHitVignette?.(260);
                        this._syncCanyonAtmosphereAudio(false);
                      }
                      if (!tgtDir.alive || (tgtDir.hp ?? 0) <= 0) {
                        const langLoss = this.state?.lang || 'ru';
                        const isUavLoss = Boolean(tgtDir.typeId === 'fpv' || tgtDir.typeId === 'fpv_fiber' || tgtDir.typeId === 'uav' || tgtDir.typeId === 'rec' || tgtDir.typeId === 'bmb');
                        const csLoss = this._formatUnitCallsign?.(tgtDir, langLoss) || tgtDir.typeId;
                        const lossLbl = isUavLoss
                          ? (langLoss === 'en' ? `✕ DOWN: ${csLoss}` : `✕ СБИТ: ${csLoss}`)
                          : (langLoss === 'en' ? `✕ LOST: ${csLoss}` : `✕ ПОТЕРЯН: ${csLoss}`);
                        this.renderer?.spawnFloatingText?.(tgtDir.x, tgtDir.y, lossLbl, '#f87171', 0, 2400);
                      }
                    }
                    this.ui?.invalidateHud6aCache?.();
                    this.ui?.updateHud?.(this.state, this.uiState);
                  }
                }, this.uiState);
                lastHudUpdateMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
                this.ui.updateHud(this.state, this.uiState);
              } else {
                let calmMoveCamAnchor = null;
                if (this._lastEnemyTurnTelemetry) {
                  this._lastEnemyTurnTelemetry.currentAiPhase = act.aiPhase ?? (act.type === 'fire' || act.type === 'hq' ? 1 : 2);
                }
                if (this.isSquadCamActive() && isVisibleToPlayer) {
                  const curObsUid2 = this.renderer?.renderer3d?._squadCam?.unitId ?? this.uiState.squadCamUnitId;
                  const obsPlan2 = planEnemyTurnSquadCamObserver(this.state, act, curObsUid2);
                  if (obsPlan2 && (obsPlan2.allyUnitId === curObsUid2 || obsPlan2.isDirectTargetAlly || !getUnitById(this.state, curObsUid2)?.alive)) {
                    if (obsPlan2.allyUnitId !== curObsUid2) {
                      await this._waitForSquadCamCalmCadence(obsPlan2.allyUnitId, () => this._matchSession !== session || !this.inGame || !this.state || this.state.over);
                      this._lastSquadCamCutAtMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
                    }
                    this.renderer?.renderer3d?.directAutoBattleSquadCam?.(this.state, obsPlan2.allyUnitId, this.uiState, {
                      desiredYaw: obsPlan2.desiredYaw ?? undefined,
                      transitionMs: 260
                    });
                  }
                }
                if (isVisibleToPlayer && fx != null && fy != null &&
                    (act.type !== 'move' || (sourceVisible && destinationVisible))) {
                  // Stage 2.23k Node 3: Strict split between narrow combat strike centering (`[0.38..0.62] x [0.36..0.62]`)
                  // and wide calm maneuver hold (`[0.24..0.76] x [0.24..0.74]`) with 0 per-step camera drift!
                  const shooterTileVis = sourceVisible;
                  const projectNorm = (tx, ty) => {
                    const r3dC = this.renderer?.renderer3d;
                    if (!r3dC?.projectTileToScreen || tx == null || ty == null) return null;
                    const spC = r3dC.projectTileToScreen(this.state, tx, ty, 0.35);
                    if (!spC || !spC.visible) return null;
                    const vw = r3dC.viewW || 1920;
                    const vh = r3dC.viewH || 1080;
                    return { xn: spC.x / vw, yn: spC.y / vh };
                  };
                  const isInStrikeCenterFrame = (tx, ty) => {
                    const p = projectNorm(tx, ty);
                    return Boolean(p && p.xn >= 0.38 && p.xn <= 0.62 && p.yn >= 0.36 && p.yn <= 0.62);
                  };
                  const isInCalmMoveFrame = (tx, ty) => {
                    const p = projectNorm(tx, ty);
                    return Boolean(p && p.xn >= 0.24 && p.xn <= 0.76 && p.yn >= 0.24 && p.yn <= 0.74);
                  };
                  let camX = act.toX ?? fx;
                  let camY = act.toY ?? fy;
                  let needsPan = !isInStrikeCenterFrame(camX, camY);
                  if (act.type === 'fire') {
                    if (shooterTileVis && act.fromX != null && act.fromY != null && act.toX != null && act.toY != null) {
                      // Stage 2.23l Node 2.2: Clamp offset from targetPos to <= 3.8m (1.9 tiles) so attacked squad stays centered!
                      const offX = (act.fromX - act.toX) * 0.42;
                      const offY = (act.fromY - act.toY) * 0.42;
                      const offLenT = Math.hypot(offX, offY);
                      const scaleT = offLenT > 1.9 ? (1.9 / offLenT) : 1.0;
                      camX = act.toX + offX * scaleT;
                      camY = act.toY + offY * scaleT;
                    }
                    needsPan = !isInStrikeCenterFrame(camX, camY) || !isInStrikeCenterFrame(act.toX ?? camX, act.toY ?? camY);
                  } else if (act.type === 'move') {
                    // Calm maneuver observation: hold camera completely immobile inside `[0.24..0.76] x [0.24..0.74]`;
                    // otherwise perform ONE smooth proactive pan to the midpoint of the visible route segment.
                    const startInFrame = isInCalmMoveFrame(act.fromX ?? camX, act.fromY ?? camY);
                    const endInFrame = isInCalmMoveFrame(camX, camY);
                    needsPan = !(startInFrame && endInFrame);
                    if (needsPan && act.fromX != null && act.fromY != null) {
                      camX = (act.fromX + camX) * 0.5;
                      camY = (act.fromY + camY) * 0.5;
                    } else if (!needsPan && cam3dBeforeTurn) {
                      calmMoveCamAnchor = { x: cam3dBeforeTurn.targetX, z: cam3dBeforeTurn.targetZ };
                    }
                    if (this._lastEnemyTurnTelemetry) {
                      if (needsPan) this._lastEnemyTurnTelemetry.visibleMovePanCount++;
                      else this._lastEnemyTurnTelemetry.visibleMoveCalmHeldCount++;
                    }
                  } else if (act.type === 'hq') {
                    needsPan = !isInStrikeCenterFrame(camX, camY);
                  }
                  if (act.type === 'fire' || (act.type === 'hq' && act.supportId !== 'hq_satellite')) {
                    this.renderer?.renderer3d?.notifyAiVisibleCombatFocus?.(
                      this.state,
                      act.toX ?? fx,
                      act.toY ?? fy,
                      shooterTileVis ? act.fromX : null,
                      shooterTileVis ? act.fromY : null,
                      act.type === 'hq' ? 1100 : 920
                    );
                  }
                  if (needsPan && !this.isSquadCamActive()) {
                    let aiStrikeDist = null;
                    let aiStrikeBias = 0.035;
                    if (act.type === 'fire' || act.type === 'hq') {
                      const r3dAi = this.renderer?.renderer3d;
                      const zBoundsAi = r3dAi?.getOverviewZoomBounds?.(this.state);
                      const aiCamPlan = planAutoBattleCameraFrame(this.state, {
                        type: act.type,
                        supportId: act.supportId,
                        unitId: actUnit?.uid,
                        fromX: shooterTileVis ? act.fromX : null,
                        fromY: shooterTileVis ? act.fromY : null,
                        toX: act.toX ?? fx,
                        toY: act.toY ?? fy
                      }, {
                        speed: this._autoBattleActive ? this._autoBattle.speed : (this.uiState.animSpeed || 1),
                        curDist: Number(cam3dBeforeTurn?.goalDistance) || 22.4,
                        minDist: zBoundsAi?.minDist || 21.6,
                        maxDist: zBoundsAi?.maxDist || 30.8,
                        projectNorm
                      });
                      if (!aiCamPlan.skipCamera) {
                        camX = aiCamPlan.focusGx;
                        camY = aiCamPlan.focusGy;
                        aiStrikeDist = aiCamPlan.dist;
                        aiStrikeBias = aiCamPlan.screenUpBias;
                      }
                    }
                    if (cam3dBeforeTurn) {
                      const curD = Number(cam3dBeforeTurn.goalDistance) || 22.4;
                      cam3dBeforeTurn.goalDistance = Number.isFinite(aiStrikeDist)
                        ? aiStrikeDist
                        : (curD < 21.5 ? 22.4 : Math.max(21.5, Math.min(24.5, curD)));
                      cam3dBeforeTurn.userCameraDistance = cam3dBeforeTurn.goalDistance;
                      cam3dBeforeTurn.goalYaw = 0;
                    }
                    if (act.type === 'move' && actUnit && act.fromX != null && act.toX != null && !act._marchAlreadyStarted) {
                      const mvPathEarly = Array.isArray(act.path) && act.path.length >= 2
                        ? act.path
                        : [{ x: act.fromX, y: act.fromY }, { x: act.toX, y: act.toY }];
                      const mvDefEarly = getUnitType(actUnit.typeId);
                      this.renderer?.startUnitMarch?.(actUnit, mvPathEarly, mvDefEarly?.chassis || 'foot', this.state, {
                        moveCamMode: 'hq',
                        reverseGear: Boolean(act.reverseGear || actUnit.reverseGear),
                        threatMap: this.uiState.threatMap
                      });
                      act._marchAlreadyStarted = true;
                    }
                    if (this.uiState?.graphicsMode === '3d') {
                      const glideDurMs = (act.type === 'fire' || act.type === 'hq') ? 280 : 300;
                      this._focusOverviewOnTileOptical(this.state, camX, camY, false, 0.45, aiStrikeBias, glideDurMs);
                    } else {
                      const glideDur = act.type === 'fire' || act.type === 'hq' ? 280 : 300;
                      this.renderer?.glideTo(this.state, camX, camY, glideDur);
                    }
                    if (!fastTestNow && (act.type === 'fire' || act.type === 'hq')) {
                      await sleep(260);
                    }
                  }
                  if ((act.type === 'fire' || act.type === 'hq') && this._lastEnemyTurnTelemetry) {
                    const pT = projectNorm(act.toX ?? fx, act.toY ?? fy);
                    if (pT) {
                      this._lastEnemyTurnTelemetry.strikeScreenSamples.push({
                        aiPhase: act.aiPhase ?? 1,
                        attackerUid: actUnit?.uid ?? null,
                        targetUid: null,
                        toX: act.toX ?? fx,
                        toY: act.toY ?? fy,
                        xNorm: +pT.xn.toFixed(4),
                        yNorm: +pT.yn.toFixed(4),
                        via: 'overview'
                      });
                    }
                  }
                }
                const beatStartMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
                this._playStepEffects(act, { prevPlayerHps });
                if (calmMoveCamAnchor && cam3dBeforeTurn && this._lastEnemyTurnTelemetry) {
                  const driftM = Math.hypot(
                    (cam3dBeforeTurn.targetX || 0) - calmMoveCamAnchor.x,
                    (cam3dBeforeTurn.targetZ || 0) - calmMoveCamAnchor.z
                  );
                  if (driftM > this._lastEnemyTurnTelemetry.maxCameraDriftDuringInFrameMarchM) {
                    this._lastEnemyTurnTelemetry.maxCameraDriftDuringInFrameMarchM = +driftM.toFixed(4);
                  }
                }
                if (this._lastEnemyTurnTelemetry) {
                  this._lastEnemyTurnTelemetry.actions.push({
                    type: act.type,
                    aiPhase: act.aiPhase ?? 2,
                    unitId: act.unitId ?? null,
                    fromX: act.fromX ?? null,
                    fromY: act.fromY ?? null,
                    toX: act.toX ?? null,
                    toY: act.toY ?? null,
                    visible: isVisibleToPlayer
                  });
                }
                if (isVisibleToPlayer && !fastTestNow) {
                  if (!Array.isArray(this._lastAiTurnBeats)) this._lastAiTurnBeats = [];
                  this._lastAiTurnBeats.push({
                    type: act.type,
                    unitId: act.unitId,
                    fromX: act.fromX,
                    fromY: act.fromY,
                    toX: act.toX,
                    toY: act.toY,
                    framedBeforeImpact: true,
                    startMs: beatStartMs
                  });
                }
                // Throttle full DOM HUD rebuilds during AI turn to eliminate micro-stutters!
                const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
                const isMajorEvent = act.type === 'fire' || act.type === 'hq' || Boolean(act.overwatchTriggered);
                const hudThrottleMs = isVisibleToPlayer ? 280 : 650;
                if (isMajorEvent || nowMs - lastHudUpdateMs >= hudThrottleMs) {
                  lastHudUpdateMs = nowMs;
                  this.ui.updateHud(this.state, this.uiState);
                }
              }
            } catch (fxErr) {
              console.warn('[AI Turn] Step visual/HUD error:', fxErr);
              this._forceCloseAiStepAnims();
            }
            const abSpd = this._commanderTempo();
            const stepWatchdogMs = Math.max(5000, Math.round(5200 / abSpd));
            if (fastTestNow) {
              await sleep(2);
            } else if (!isVisibleToPlayer && !this.isVisualBusy()) {
              // 0 ms delay for hidden FoW step
            } else {
              // Stage 2.67 (?v=267a): Crisp 180..260 ms inter-unit pause between visible enemy actions (no 14s stalls!)
              const postPauseMs = Math.round((act.type === 'fire' || act.type === 'hq' ? 240 : 210) / abSpd);
              const tWait0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
              await this.waitForVisualSettle({
                postQuietMs: postPauseMs,
                maxWaitMs: stepWatchdogMs - 300,
                shouldAbort: () => this._matchSession !== session || !this.inGame || !this.state || this.state.over
              });
              const heldMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - tWait0);
              if (isVisibleToPlayer && (act.type === 'fire' || act.type === 'hq') && this._lastEnemyTurnTelemetry) {
                this._lastEnemyTurnTelemetry.visibleStrikeHoldsMs.push(heldMs);
              }
            }
            if (usedThreeBeatDirector && this._lastEnemyTurnTelemetry) {
              this._lastEnemyTurnTelemetry.actions.push({
                type: act.type,
                aiPhase: act.aiPhase ?? 1,
                unitId: act.unitId ?? null,
                fromX: act.fromX ?? null,
                fromY: act.fromY ?? null,
                toX: act.toX ?? null,
                toY: act.toY ?? null,
                visible: true
              });
            }
            if (isVisibleToPlayer && !fastTestNow && Array.isArray(this._lastAiTurnBeats) && this._lastAiTurnBeats.length > 0) {
              const lastB = this._lastAiTurnBeats[this._lastAiTurnBeats.length - 1];
              if (lastB && lastB.durationMs == null) {
                lastB.durationMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - lastB.startMs);
              }
            }
          })();
          const aiStepLimit = Math.max(6000, this._autoBattle?.active && (this._autoBattle.speed || 1) < 1
            ? Math.round(6000 / 0.5)
            : 6000);
          await runWithStepWatchdog(stepWork, aiStepLimit, () => {
            if (this._lastEnemyTurnTelemetry) this._lastEnemyTurnTelemetry.watchdogTimeoutsTriggered++;
            console.warn('[AI Turn] Step watchdog forced animation close for action:', act.type, act.unitId);
            this._forceCloseAiStepAnims();
          });
          if (this._matchSession !== session || !this.inGame || !this.state) return;
          if (this._checkVictoryWithSectorCollapse(this.state)?.over || this.state.over) break;
        }
      }

      if (this._matchSession !== session || !this.inGame || !this.state) return;

      // Block 3: Enemy AI actively competes for neutral crossroads caches!
      let enemyCacheSteps = [];
      if (!this.state.over) {
        try {
          enemyCacheSteps = runEnemyCacheCompetition(this.state) || [];
        } catch (cacheErr) {
          console.warn('[AI Turn] Cache competition error:', cacheErr);
        }
      }
      for (const cStep of enemyCacheSteps) {
        if (this._matchSession !== session || !this.inGame || !this.state || this.state.over) break;
        const cacheWork = (async () => {
          try {
            const cVisible = Boolean(
              cStep.toX != null &&
              cStep.toY != null &&
              visibleToPlayer(this.state,cStep.unit,cStep.toX,cStep.toY)
            );
            if (cVisible) {
              visibleActionCount++;
              if (!wasSquadCamBeforeTurn && !this.isSquadCamActive()) {
                this.renderer?.glideTo(this.state, cStep.toX, cStep.toY, 220);
              }
              const uDef = getUnitType(cStep.unit.typeId);
              this.renderer?.startUnitMarch(cStep.unit, cStep.path, uDef?.chassis || 'foot', this.state, {
                moveCamMode: 'hq',
                threatMap: this.uiState.threatMap
              });
            }
            if (cStep.unit?.team === 'enemy' && cStep.toX != null && cStep.toY != null) {
              this._tryTriggerAlleyEchoForEnemyMove(cStep.unit, cStep.toX, cStep.toY);
              this._tryTriggerHiddenAcousticPing(cStep.unit, cStep.toX, cStep.toY, false);
            }
            for (const ev of cStep.collected || []) {
              if (cVisible) {
                this.renderer?.renderer3d?.triggerPickupScene?.(ev, 280);
              }
              soundEngine.playAlert('warn');
              const cName = t(this.state.lang, ev.def?.nameKey || 'pickup.atgm_cache.name');
              this.renderer?.showTacticalAlert(
                t(this.state.lang, 'pickup.enemy_captured', { name: cName }),
                'warn',
                2800
              );
            }
            this.uiState.tacticalPickups = getActivePickups(this.state);
            this.ui.updateHud(this.state, this.uiState);
          } catch (cFxErr) {
            console.warn('[AI Turn] Cache step error:', cFxErr);
            this._forceCloseAiStepAnims();
          }
          const fastTestCache = typeof window !== 'undefined' && Boolean(window.__gzFastAutoBattle);
          const abSpdCache = this._commanderTempo();
          if (!fastTestCache && this.isVisualBusy()) {
            await this.waitForVisualSettle({
              postQuietMs: Math.round(220 / abSpdCache),
              maxWaitMs: 4500,
              shouldAbort: () => this._matchSession !== session || !this.inGame || !this.state || this.state.over
            });
          }
        })();
        await runWithStepWatchdog(cacheWork, 15000, () => {
          this._forceCloseAiStepAnims();
        });
      }

      if (this._matchSession !== session || !this.inGame || !this.state) return;

      const vic = this._checkVictoryWithSectorCollapse(this.state);
      if (vic?.over || this.state.over) {
        this.aiRunning = false;
        this.uiState.aiRunning = false;
        this.ui.updateHud(this.state, this.uiState);
        this._finishMatch();
        handedBackToPlayer = true;
        return;
      }

      // Stage 2.67 (?v=267a) Turn Transition Barrier:
      // If all enemy actions happened silently in Fog of War, hold a crisp 520 ms staff beat and hand control straight back;
      // otherwise wait for active visible animations to settle + 220 ms readability hold.
      const fastPreFlip = typeof window !== 'undefined' && Boolean(window.__gzFastAutoBattle);
      if (!fastPreFlip) {
        if (visibleActionCount === 0 && !this.isVisualBusy()) {
          const elapsedTurnMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - enemyTurnStartedAtMs;
          const remainingBeat = Math.max(0, 520 - elapsedTurnMs);
          if (remainingBeat > 16) await sleep(remainingBeat);
        } else {
          await this.waitForVisualSettle({
            postQuietMs: 220,
            maxWaitMs: 4500,
            shouldAbort: () => this._matchSession !== session || !this.inGame || !this.state
          });
        }
      }
      if (this._matchSession !== session || !this.inGame || !this.state) return;

      // Finalize enemy end-of-turn idle recovery before advancing turn counter
      const enemyEndRes = UnitManager.endTeamTurn(this.state, 'enemy');
      this._handleRecoveryEvents(enemyEndRes?.recoveryEvents);

      // Snapshot exact VisualActionBarrier state right at turn-number increment for audit verification
      const flipTel = this.renderer?.renderer3d?.getVisualBarrierTelemetry?.() || null;
      if (flipTel) {
        const premature = (flipTel.activeProjectilesCount > 0 || flipTel.activeMovingUnitsCount > 0 || flipTel.msSinceLastImpact < 350);
        this._lastTurnFlipBarrierAudit = {
          nextTurn: (this.state.turn || 1) + 1,
          atMs: typeof performance !== 'undefined' ? performance.now() : Date.now(),
          activeProjectilesCount: flipTel.activeProjectilesCount,
          activeMovingUnitsCount: flipTel.activeMovingUnitsCount,
          msSinceLastEnemyImpact: flipTel.msSinceLastImpact,
          premature
        };
        if (this._autoBattleTelemetry) {
          this._autoBattleTelemetry.turnFlipAudits = this._autoBattleTelemetry.turnFlipAudits || [];
          this._autoBattleTelemetry.turnFlipAudits.push(this._lastTurnFlipBarrierAudit);
          if (premature) {
            this._autoBattleTelemetry.prematureTurnFlipCount = (this._autoBattleTelemetry.prematureTurnFlipCount || 0) + 1;
          }
        }
      }

      // Begin next player turn
      this.state.turn += 1;
      turnIncremented = true;
      this.state.activeTeam = 'player';
      setPhase(this.state, 0);
      UnitManager.startTeamTurn(this.state, 'player');
      CombatSystem.checkVictory(this.state);
      if (this.state.over) {
        handedBackToPlayer = true;
        this.aiRunning = false;
        this.uiState.aiRunning = false;
        this._handleGameOver();
        return;
      }
      // Stage 5.8 Node 1.2: Preserve proving-ground open-tile visibility on Turn 2+ (matching applyBakhmutPolygonLayout)
      // while leaving untouched ambush houses' `spotted`/`ambushRevealed` false so un-triggered ambushes still intercept!
      if (isBakhmutPolygonScenario(this.state) && this.state.fog?.player) {
        const pFog = this.state.fog.player;
        for (let py = 0; py < pFog.length; py++) {
          const row = pFog[py];
          if (!row) continue;
          for (let px = 0; px < row.length; px++) row[px] = 0;
        }
        const polyUnits = this.state.units || [];
        for (let ui = 0; ui < polyUnits.length; ui++) {
          const pu = polyUnits[ui];
          if (!pu || !pu.alive || pu.team === 'player') continue;
          if (!pu.concealedFor) pu.concealedFor = { player: false, enemy: false };
          pu.concealedFor.player = false;
        }
      }
      this.renderer?.renderer3d?.vfx?.decayCraterEmbersOnTurn?.();
      if (this.state.lastTurnDamageEvents?.length) {
        const turnDmgEvs = this.state.lastTurnDamageEvents.filter(
          (ev) => !ev || ev.type !== 'damage' || Math.round(Number(ev.amount ?? ev.damage ?? 0)) > 0
        );
        if (turnDmgEvs.length) {
          const fastMortarCheck = typeof window !== 'undefined' && Boolean(window.__gzFastAutoBattle);
          const impactEv = turnDmgEvs.find((ev) => ev && Number.isFinite(ev.x) && Number.isFinite(ev.y));
          if (impactEv && !wasSquadCamBeforeTurn && !this.isSquadCamActive() && !fastMortarCheck) {
            this.renderer?.glideTo?.(this.state, impactEv.x, impactEv.y, 340);
            if (cam3dBeforeTurn && Number.isFinite(cam3dBeforeTurn.goalDistance)) {
              // Stage 2.21b Node 3.2: Keep steady tactical Overview altitude strictly inside [19.5..23.5m] during AI turn!
              cam3dBeforeTurn.goalDistance = Math.max(19.5, Math.min(23.5, cam3dBeforeTurn.goalDistance));
            }
          }
          this.renderer?.spawnCombatEvents(turnDmgEvs, this.state.lang);
          if (impactEv && !wasSquadCamBeforeTurn && !this.isSquadCamActive() && !fastMortarCheck) {
            await sleep(460);
          }
        }
      }
      resetHommHqTurnSlot(this.state);
      this._resetTurnStepTracker();
      this._tabVisitedThisTurn = new Set();
      this._heldUnitIdsThisTurn = new Set();
      this._turnEndPullbackDone = false;
      this._pendingAutoAdvance = null;

      this.uiState.spentAmbushUnitIds = new Set();
      this.uiState.repeatActedClickTile = null;
      this.uiState.heldUnitIds = this._heldUnitIdsThisTurn;
      this.uiState.streetOverwatchIds?.clear?.();
      this.uiState.spotterAimMode = false;
      this.uiState.spotterTarget = null;
      this.uiState.assaultWeaponMode = 'mg';
      this.uiState.weaponSelectActive = false;
    this.uiState.weaponExplicitUid = null;
    this.uiState.weaponExplicitSlot = null;
      this.uiState.hoverEngPreview = null;
      this.uiState.hoverRpgBreach = null;
      if (this.state.pendingCombat) {
        this.state.pendingCombat = null;
        this.ui.hideCombatPreview?.();
      }
      // Stage 2.21b Node 3.1: Let active enemy marches finish smoothly before closing AI step anims (0 end-of-turn snap!)
      const activeMarchesEnd = this.renderer?.renderer3d?._unitMarches;
      if (activeMarchesEnd && activeMarchesEnd.size > 0 && !(typeof window !== 'undefined' && window.__gzFastAutoBattle)) {
        for (let mw = 0; mw < 24 && activeMarchesEnd.size > 0; mw++) {
          await sleep(24);
        }
      }
      this._forceCloseAiStepAnims();
      // Stage 2.21b Node 3.2: Restore savedPlayerZoomDist smoothly AFTER aiRunning=false (at line 8564), never mid-AI-turn!
      if (Array.isArray(this.renderer?.animations)) {
        this.renderer.animations.length = 0;
      }
      this._applyVeterancyTurnStartBonuses(this.state);
      this._resetRoundTactConveyor();
      this.renderer?.renderer3d?.clearTransientCameraLocks?.();
      setActionMode(this.state, 'normal');
      // Stage 2.13a-fix Node 2B: Always start a new player turn on a frontline vanguard combat squad (never rear EW/support!);
      // only preserve previous selection if the player ended turn actively inside SquadCam on a combat squad.
      const preferredStartUid = wasSquadCamBeforeTurn ? (prevSquadCamUid ?? prevSelectedUidBeforeTurn) : null;
      const prevSqUnit = preferredStartUid != null
        ? getUnitById(this.state, preferredStartUid)
        : null;
      const isRearSupportType = (tid) => tid === 'ew' || tid === 'rer_station' || tid === 'supply_truck';
      const canRestorePrevSquad = Boolean(
        wasSquadCamBeforeTurn &&
        prevSqUnit &&
        prevSqUnit.alive &&
        !prevSqUnit.critWounded &&
        prevSqUnit.team === 'player' &&
        !isRearSupportType(prevSqUnit.typeId) &&
        (prevSqUnit.ap || 0) > 0
      );
      if (canRestorePrevSquad) {
        setSelectedUnit(this.state, prevSqUnit.uid);
      } else {
        this._selectTurnStartSquad(this.state);
      }
      this._clearAntiGrailConfirm();
      this._checkBridgeheadOperationStage();
      this._recordTurnSnapshot();
      this.aiRunning = false;
      this.uiState.aiRunning = false;
      if (this._autoBattle.singleTurn) this.stopAutoBattleWithCleanReturn();
      handedBackToPlayer = true;

      let leadSquad = getSelectedUnit(this.state);
      if (
        !leadSquad ||
        !leadSquad.alive ||
        leadSquad.critWounded ||
        leadSquad.team !== 'player' ||
        (leadSquad.ap || 0) <= 0 ||
        (isRearSupportType(leadSquad.typeId) && (this.state.units || []).some((u) => u && u.alive && !u.critWounded && u.team === 'player' && !getUnitType(u.typeId)?.staticObj && !isRearSupportType(u.typeId) && (u.ap || 0) > 0))
      ) {
        leadSquad = (this.state.units || []).find((u) => u && u.alive && !u.critWounded && u.team === 'player' && !getUnitType(u.typeId)?.staticObj && !isRearSupportType(u.typeId) && (u.ap || 0) > 0)
          || (this.state.units || []).find((u) => u && u.alive && !u.critWounded && u.team === 'player' && u.typeId !== 'hq_bunker' && (u.ap || 0) > 0)
          || (this.state.units || []).find((u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker')
          || (this.state.units || []).find((u) => u && u.alive && u.team === 'player')
          || null;
        if (leadSquad) setSelectedUnit(this.state, leadSquad.uid);
      }
      // Always align conveyor tact to the turn-start lead squad during human play so Turn 2+ NEVER locks out Assault/Infantry in Tact 1!
      if (leadSquad && !this._autoBattle?.active && this._tactState?.enabled && !getUnitType(leadSquad.typeId)?.staticObj && leadSquad.typeId !== 'supply_truck') {
        const leadTact = getEffectiveUnitTact(leadSquad, this._tactState.ambushWaitIds);
        if (leadTact >= 1 && leadTact <= 4) {
          this._tactState.currentTact = leadTact;
          if (leadTact !== 1) this._tactState.tact1Exited = true;
        }
      }
      try {
        if (!this._autoBattle?.active && !this._isConveyor5Active(this.state)) {
          this.ui.showTurnSummary(this.state);
        }
        setActionMode(this.state, 'normal');
        this._recomputeHighlights();
        if (this.renderer?.renderer3d) {
          this.renderer.renderer3d._overlaySig = '';
        }
        const cam3dAfterTurn = this.renderer?.renderer3d?.camera || null;
        if (!this.isSquadCamActive() && !this.renderer?.renderer3d?.isSquadCamEngaged?.()) {
          if (Number.isFinite(savedPlayerZoomDist)) {
            this.renderer?.renderer3d?.setOverviewGoalDistanceSmooth?.(savedPlayerZoomDist, this.state);
          } else {
            cam3dAfterTurn?.restoreUserCameraDistance?.();
          }
        }
        if (this.isSquadCamActive() && leadSquad && this.uiState.graphicsMode === '3d') {
          const autoKeepSq = Boolean(this._autoBattle?.active || this._autoBattleActive);
          const curSqId = this.renderer?.renderer3d?._squadCam?.unitId ?? this.uiState.squadCamUnitId;
          const curSqAlive = curSqId != null ? getUnitById(this.state, curSqId) : null;
          const handoffUnit = (autoKeepSq && curSqAlive && curSqAlive.alive && curSqAlive.team === 'player' && curSqAlive.typeId !== 'hq_bunker')
            ? curSqAlive
            : leadSquad;
          if (handoffUnit.uid !== this.state.selectedUnitId) {
            setSelectedUnit(this.state, handoffUnit.uid);
          }
          const isPoly = isBakhmutPolygonScenario(this.state);
          const insideQuarterNow = !isPoly || isInsidePolygonQuarter(this.state, handoffUnit.x, handoffUnit.y);
          this.uiState.squadCamActive = true;
          this.uiState.squadCamUnitId = handoffUnit.uid;
          this.uiState.inLabyrinthQuarter = insideQuarterNow;
          if (!autoKeepSq || handoffUnit.uid !== curSqId) {
            this.renderer?.recoverSquadCamAfterTurn?.(this.state, handoffUnit.uid, this.uiState);
            this._lastSquadCamCutAtMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
          }
          this.ui?.setSquadCamVignette?.(true, insideQuarterNow);
          this.ui?.noteSquadHudActivity?.();
        } else if (isBakhmutPolygonScenario(this.state) && this.isSquadCamActive()) {
          this._syncPolygonLabyrinthCamera({ silent: true, preserveActiveSquadCam: true });
        } else if (leadSquad) {
          this.panToUnitWithRadius(leadSquad, [], false, { forceCenter: true });
        } else {
          this.centerOnPlayerArmy(false);
        }
        this._restorePlayerTurnHudAndInputs();
        this.ui?.invalidateHud6aCache?.();
        this.ui.updateHud(this.state, this.uiState);
        if (!this._autoBattle?.active) {
          this.ui.announcePhase(this.state);
        }
      } catch (handoffErr) {
        console.warn('[AI Turn] Player handoff UI error:', handoffErr);
        this._restorePlayerTurnHudAndInputs();
        try { this.ui.updateHud(this.state, this.uiState); } catch (_) {}
      }
    } catch (fatalErr) {
      console.error('[AI Turn] Fatal error, recovering to player turn:', fatalErr);
      this._forceCloseAiStepAnims();
    } finally {
      if (this._matchSession === session) {
        this._endTurnInFlight = false;
      }
      // Guarantee End-Turn button, blocking VFX, and turn queue NEVER hang stuck even on abrupt session reset/error
      if (!handedBackToPlayer && this._matchSession === session) {
        this._forceCloseAiStepAnims();
        this.aiRunning = false;
        this.uiState.aiRunning = false;
        if (this.state && !this.state.over && this.inGame && this.state.activeTeam === 'enemy') {
          if (!turnIncremented) {
            this.state.turn += 1;
            UnitManager.startTeamTurn(this.state, 'player');
            this.renderer?.renderer3d?.vfx?.decayCraterEmbersOnTurn?.();
            resetHommHqTurnSlot(this.state);
          }
          this.state.activeTeam = 'player';
          this.state.pendingCombat = null;
          this.ui.hideCombatPreview?.();
          this._autoSupplyRanThisTurn = false;
          this._heldUnitIdsThisTurn?.clear?.();

          this.uiState.heldUnitIds = this._heldUnitIdsThisTurn;
          this.uiState.streetOverwatchIds?.clear?.();
          this.uiState.spotterAimMode = false;
          this.uiState.spotterTarget = null;
          setPhase(this.state, 0);
          setActionMode(this.state, 'normal');
          this._selectTurnStartSquad(this.state);
          try {
            // Stage 2.15a Node 3: Clear stale previous-turn refusal banners on Turn 2+ start and refresh hover with restored AP!
            this.ui?.hideClickFeedback?.();
            this.ui?.updateHoverWarning?.(0, 0, '');
            this._lastHoverKey = '';
            this._recomputeHighlights();
            this._updateHoverContext();
            this._restorePlayerTurnHudAndInputs();
            this.ui.updateHud(this.state, this.uiState);
          } catch (_) {}
        }
      } else if (this._matchSession === session && this.state?.activeTeam === 'player' && !this.state.over) {
        this._restorePlayerTurnHudAndInputs();
      }
    }
  }

  /**
   * Enrich damage/mine combat events with deterministic Battleships node impact reports
   * purely in the presentation layer (ZERO state mutation).
   */
  _enrichDamageEvents(events, attacker = null, fallbackTarget = null, forcedMeta = null) {
    if (!Array.isArray(events) || !this.state) return events;
    const proj = events.find((e) => e && e.type === 'projectile') || null;
    const aDef = attacker ? getUnitType(attacker.typeId) : null;
    const fromX = forcedMeta?.fromX ?? proj?.fromX ?? attacker?.x ?? null;
    const fromY = forcedMeta?.fromY ?? proj?.fromY ?? attacker?.y ?? null;
    const warhead = forcedMeta?.warhead ?? proj?.warhead ?? aDef?.warhead ?? 'kinetic';
    const attackerSprite = forcedMeta?.attackerSprite ?? proj?.spriteType ?? aDef?.spriteType ?? attacker?.typeId ?? 'inf';

    // Block 3: Gold Defense Artifact (`armor_trophy`) cuts first incoming FPV/artillery/missile hit by 75%!
    const shieldIntercepts = interceptIncomingWithDefenseArtifact(this.state, attackerSprite, warhead, events);
    for (const sh of shieldIntercepts) {
      this.renderer?.spawnFloatingText(
        sh.x,
        sh.y,
        t(this.state.lang || 'ru', 'pickup.shield_triggered', { dmg: sh.prevented }),
        '#fbbf24',
        80
      );
    }

    let triggeredCutaway = false;
    for (const ev of events) {
      if (!ev || (ev.type !== 'damage' && ev.type !== 'mine')) continue;
      let target = null;
      if (ev.targetId != null || ev.uid != null) {
        target = getUnitById(this.state, ev.targetId ?? ev.uid);
      }
      if (!target && fallbackTarget && fallbackTarget.x === ev.x && fallbackTarget.y === ev.y) {
        target = fallbackTarget;
      }
      if (!target && ev.x !== undefined && ev.y !== undefined) {
        target = getUnitAt(this.state, ev.x, ev.y);
        if (!target && Array.isArray(this.state.units)) {
          const deadHere = this.state.units.filter((u) => u.x === ev.x && u.y === ev.y && (!u.alive || u.hp <= 0));
          target =
            deadHere.find((u) => !damageTracker.isRecordedKilled(u)) ||
            deadHere[deadHere.length - 1] ||
            null;
        }
      }
      if (!target) target = fallbackTarget;
      if (!target) continue;

      const isVisible = visibleToPlayer(this.state,target);
      const tileAtTarget = getTile(this.state, ev.x ?? target.x, ev.y ?? target.y);
      const prevRec = damageTracker.getRecord(target);
      const sectorsBefore = prevRec?.sectors ? [...prevRec.sectors] : [0, 0, 0, 0];
      const report = damageTracker.recordHit({
        attacker,
        target,
        fromX,
        fromY,
        toX: ev.x ?? target.x,
        toY: ev.y ?? target.y,
        warhead: ev.type === 'mine' ? 'he_area' : warhead,
        attackerSprite: ev.type === 'mine' ? 'mor' : attackerSprite,
        damage: ev.amount ?? ev.damage ?? 0,
        killed: Boolean(ev.killed || !target.alive || target.hp <= 0),
        hpAfter: target.hp,
        maxHp: target.maxHp
      });
      if (report) {
        report.terrainType = tileAtTarget?.type || 'grass';
        report.sectorsBefore = sectorsBefore;
        report.targetFaction = target.faction || (target.team === 'player' ? 'blue' : 'red');
      }
      if (report && isVisible) {
        const tgtDef = getUnitType(target.typeId);
        if (report.killed && target.team !== 'player' && target.typeId === 'ew') {
          this.profile = recordEwDestroyed();
          this.ui?.setProgress?.(this.profile);
        }
        // Track per-attacker enemy breached nodes for Stage 4 Staff AAR MVP card
        if (attacker && attacker.team === 'player' && target.team !== 'player') {
          const prevList = this._unitBreachStats.get(attacker.uid) || [];
          prevList.push(report.sectorNameKey);
          this._unitBreachStats.set(attacker.uid, prevList);
        }
        if (report.killed && target.team === 'player') {
          // Step 2 16+ Dry Casualty Cut: dry PTT click + 180 ms narrowband white noise & СВЯЗЬ ПОТЕРЯНА log!
          radioQueue.interruptOnUnitLost?.(target.typeId, target.uid);
        }
        const hasSquadLostRadio = Boolean(
          report.killed &&
          target.team === 'player' &&
          events.some((re) => re && re.type === 'squad_radio' && re.trigger === 'unit_lost' && re.unitId === target.uid)
        );
        if (!hasSquadLostRadio) {
          this._pushCombatLog({
            x: ev.x ?? target.x,
            y: ev.y ?? target.y,
            kind: report.killed ? 'kill' : 'breach',
            key: report.killed ? (target.team === 'player' ? 'log.ev.contact_lost' : 'log.ev.kill') : 'log.ev.breach',
            params: {
              targetKey: tgtDef?.nameKey || target.typeId,
              x: ev.x ?? target.x,
              y: ev.y ?? target.y,
              detailKey: report.badgeKey
            },
            isTurningPoint: Boolean(report.killed || target.typeId === 'tnk' || target.typeId === 'hq_bunker' || target.typeId === 'ew')
          });
        }
        // Only open 1 primary 2.5D cutaway per salvo (largest/primary target), while ALL damaged targets get scars & breach tags!
        if (!triggeredCutaway) {
          ev.impactReport = report;
          triggeredCutaway = true;
          this._lastStrikeReplay = {
            pipSpec: this._lastStrikeReplay?.tx === (ev.x ?? target.x) && this._lastStrikeReplay?.ty === (ev.y ?? target.y)
              ? this._lastStrikeReplay.pipSpec
              : null,
            impactReport: report,
            tx: ev.x ?? target.x,
            ty: ev.y ?? target.y,
            lang: this.state.lang || 'ru'
          };
          this.uiState.hasLastStrike = true;
        } else {
          // Keep badge tag without stacking overlapping cutaways on multi-target AOE
          ev.impactReport = null;
        }
      }
    }
    for (const ev of events) {
      if (!ev) continue;
      if (ev.type === 'jam') {
        this._pushCombatLog({
          x: ev.x,
          y: ev.y,
          kind: 'jam',
          key: 'log.ev.jam',
          params: { x: ev.x, y: ev.y },
          isTurningPoint: false
        });
      } else if (ev.type === 'explosion' && ev.ammoCookoff) {
        this._pushCombatLog({
          x: ev.x,
          y: ev.y,
          kind: 'kill',
          key: 'log.ev.supply_detonated',
          params: { x: ev.x, y: ev.y },
          isTurningPoint: true
        });
      } else if (ev.type === 'hq_intercept') {
        this._pushCombatLog({
          x: ev.x,
          y: ev.y,
          kind: 'intercept',
          key: 'log.ev.intercept',
          params: { x: ev.x, y: ev.y },
          isTurningPoint: true
        });
      }
    }
    this._handleSquadRadioEvents(events);
    return events;
  }

  /**
   * Trigger expressive building collapse / bridge demolition visuals whenever terrain degrades.
   */
  _triggerTerrainCollapses(terrainChanges) {
    if (!Array.isArray(terrainChanges) || !terrainChanges.length) return;
    for (const tc of terrainChanges) {
      if (!tc || !tc.degraded) continue;
      if (tc.oldType === 'building' && tc.newType === 'ruins') {
        this.renderer?.spawnStructureCollapse(tc.x, tc.y, false);
        soundEngine.playStructureCollapse(false, this._tilePan(tc.x, tc.y));
        this._pushCombatLog({
          x: tc.x,
          y: tc.y,
          kind: 'collapse',
          key: 'log.ev.collapse_bldg',
          params: { x: tc.x, y: tc.y },
          isTurningPoint: true
        });
      } else if (tc.oldType === 'bridge' && tc.newType === 'water') {
        this.renderer?.spawnStructureCollapse(tc.x, tc.y, true);
        soundEngine.playStructureCollapse(true, this._tilePan(tc.x, tc.y));
        this._pushCombatLog({
          x: tc.x,
          y: tc.y,
          kind: 'collapse',
          key: 'log.ev.collapse_bridge',
          params: { x: tc.x, y: tc.y },
          isTurningPoint: true
        });
      }
    }
  }

  _describeSector(x, y, lang = 'ru') {
    const s = this.state;
    const W = s?.width || 18;
    const H = s?.height || 14;
    const gx = Number(x);
    const gy = Number(y);
    if (s && Number.isFinite(gx) && Number.isFinite(gy)) {
      const nearStronghold = (s.units || []).some(
        (u) => u && u.alive && (u.typeId === 'hq_bunker' || u.typeId === 'for') && Math.abs(u.x - gx) + Math.abs(u.y - gy) <= 3
      );
      if (nearStronghold) return t(lang, 'sector.strongpoint');
      if (gy <= Math.floor(H * 0.34)) return t(lang, 'sector.north_block');
      if (gy >= Math.ceil(H * 0.68)) return t(lang, 'sector.south_flank');
      if (gx < Math.floor(W * 0.35)) return t(lang, 'sector.west_flank');
      if (gx > Math.ceil(W * 0.65)) return t(lang, 'sector.east_flank');
    }
    return t(lang, 'sector.central_block');
  }

  /**
   * «Эхо переулка»: when an unseen enemy (!hasLos) moves 1-2 tiles behind a solid wall
   * from the active squad in SquadCam, emit a subtle ~900ms acoustic corner bearing +
   * muffled stereo footsteps behind the wall (strictly NO enemy X-ray / fog reveal!).
   */
  _tryTriggerAlleyEchoForEnemyMove(enemyUnit, toX, toY) {
    const s = this.state;
    if (!s || !enemyUnit || !enemyUnit.alive || enemyUnit.team !== 'enemy') return null;
    if (!this.isSquadCamActive() || toX == null || toY == null) return null;
    const scTel = this.renderer?.getSquadCamTelemetry?.();
    const activeUnit = (scTel?.unitId != null ? getUnitById(s, scTel.unitId) : null) || getSelectedUnit(s);
    if (!activeUnit || !activeUnit.alive || activeUnit.team !== 'player') return null;
    const cheb = Math.max(Math.abs(toX - activeUnit.x), Math.abs(toY - activeUnit.y));
    if (cheb < 1 || cheb > 2) return null;
    // Strictly behind a solid wall / obstacle — never fire on enemies with direct LOS!
    if (MapEngine.hasLos(s, activeUnit.x, activeUnit.y, toX, toY)) return null;
    const echo = this.renderer?.renderer3d?.triggerAlleyEcho?.(s, activeUnit, toX, toY);
    if (echo?.ok) {
      soundEngine.playAlleyEchoFootsteps(echo.pan, echo.distTiles);
    }
    return echo;
  }

  /**
   * Step 10/12: Short dull-red acoustic ground ring when a HIDDEN/UNSPOTTED enemy moves or acts
   * in fog/smoke (strictly without showing the enemy model or silhouette!).
   */
  _tryTriggerHiddenAcousticPing(enemyUnit, gx, gy, loud = false) {
    const s = this.state;
    if (!s || !enemyUnit || !enemyUnit.alive || enemyUnit.team !== 'enemy') return null;
    if (gx == null || gy == null) return null;
    const fogCell = s.fog?.player?.[gy]?.[gx];
    const isSmoked = Array.isArray(s.smokeTiles) && s.smokeTiles.some(
      (st) => st && (st.expiresTurn ?? (s.turn || 1)) >= (s.turn || 1) && st.x === gx && st.y === gy
    );
    const isVisibleToPlayer = Boolean(
      enemyUnit.spotted ||
      (fogCell === 0 && enemyUnit.concealedFor?.player !== true && !isSmoked)
    );
    if (isVisibleToPlayer) return null;
    return this.renderer?.renderer3d?.triggerHiddenAcousticRing?.(s, gx, gy, { loud }) || null;
  }

  _fireDeferredAiCombatVisuals(act, directorEv = null) {
    if (!act || !this.state) return;
    const events = act.events || [];
    const att = act.unitId != null ? getUnitById(this.state, act.unitId) : null;
    const attDef = att ? getUnitType(att.typeId) : null;
    const jammed = events.some((e) => e && e.type === 'jam');
    const shotPan = this._tilePan(act.fromX ?? att?.x, act.fromY ?? att?.y);
    const hitPan = this._tilePan(act.toX, act.toY);
    const isClassProjectile = Boolean(
      directorEv?.useClassProjectile &&
      att &&
      ['tnk', 'apc', 'ifv', 'atg', 'atgm', 'mor', 'mortar', 'mrl', 'art', 'fpv', 'fpv_fiber', 'bmb'].includes(att.typeId)
    );

    if (directorEv) {
      let impactEmitted = false;
      const emitImpactEventsNow = () => {
        if (impactEmitted || !this.state) return;
        impactEmitted = true;
        const impactOnly = events.filter((ev) => ev && ev.type !== 'projectile' && ev.type !== 'explosion');
        if (impactOnly.length > 0) {
          this.renderer?.spawnCombatEvents(impactOnly, this.state.lang, {
            skipGenericProjectile: true,
            fixedImpactMs: 0,
            immediate: true
          });
        }
        if (!jammed) {
          if (isClassProjectile) {
            const expScale = att?.typeId === 'mor' || att?.typeId === 'mrl'
              ? 1.44
              : att?.typeId === 'tnk'
                ? 1.32
                : (att?.typeId === 'apc' || att?.typeId === 'ifv')
                  ? 0.78
                  : 1.18;
            soundEngine.playExplosion(expScale, { pan: hitPan });
          } else {
            soundEngine.playBulletImpact?.(hitPan);
          }
        }
      };
      directorEv._emitDeferredImpactEvents = emitImpactEventsNow;

      if (isClassProjectile) {
        const aiSpdNow = this._autoBattle?.active ? (this._autoBattle.speed || 1) : (Number(this.uiState?.animSpeed) || 1);
        const isAiFpv = att?.typeId === 'fpv' || att?.typeId === 'fpv_fiber';
        const isAiMortar = att?.typeId === 'mor' || att?.typeId === 'mortar';
        const aiFpvDist = Math.hypot((act.toX ?? att?.x ?? 0) - (act.fromX ?? att?.x ?? 0), (act.toY ?? att?.y ?? 0) - (act.fromY ?? att?.y ?? 0));
        const aiFpvMs = isAiFpv ? computeFpvStrikeFlightMs(aiFpvDist, aiSpdNow) : undefined;
        const aiMortarMs = isAiMortar ? computeMortarStrikeFlightMs(aiFpvDist, aiSpdNow) : undefined;
        const isAiGatedArmor = att?.typeId === 'tnk' || att?.typeId === 'apc' || att?.typeId === 'ifv';
        let aiArmorShotPlayed = false;
        const onAiArmorLaunch = (!jammed && isAiGatedArmor && attDef)
          ? () => {
              if (aiArmorShotPlayed || !this.state) return;
              aiArmorShotPlayed = true;
              soundEngine.playShot(attDef.warhead || 'he_area', attDef.spriteType || att.typeId, { pan: shotPan });
            }
          : undefined;
        if (!jammed && !onAiArmorLaunch) {
          if (isAiFpv) {
            soundEngine.playFpvApproach?.({
              isFiber: attDef?.controlLink === 'fiber_optic',
              durationSec: Math.max(1.15, (aiFpvMs || 1520) * 0.001),
              pan: shotPan
            });
          } else if (attDef) {
            soundEngine.playShot(attDef.warhead || 'he_area', attDef.spriteType || att.typeId, { pan: shotPan });
          }
        }
        const onClassContact = () => {
          directorEv.triggerContactNow?.();
        };
        const aiTiming = this.renderer?.spawnCombatEvents(events, this.state.lang, {
          fpvFlightMs: aiFpvMs,
          mortarFlightMs: aiMortarMs,
          preSlewed: true,
          deferDamageToContact: true,
          onProjectileLaunch: onAiArmorLaunch,
          onProjectileContact: onClassContact
        }) || { impactDelayMs: 320 };
        if (!aiTiming.impactDelayMs) onClassContact();
      } else {
        // Small-arms (`inf`, `ass`, `for`, `eng`, `par`, `tec`, `aa`): Beat 2 already fired directional window/stance
        // muzzle flash, tracer burst & concrete/asphalt spall via `spawnIncomingFireFx3D`; play shot SFX now and
        // emit `-HP` / status badges strictly in `onImpactSync` when the first tracers arrive!
        if (attDef && !jammed) {
          soundEngine.playShot(attDef.warhead || 'small_arms', attDef.spriteType || att.typeId, { pan: shotPan });
        }
      }
      return;
    }

    let playedShotSfx = false;
    let playedExplosionSfx = false;
    if (events.length) {
      const aiSpdFallback = this._autoBattle?.active ? (this._autoBattle.speed || 1) : (Number(this.uiState?.animSpeed) || 1);
      const hasFpvEv = events.some((ev) => ev && ev.type === 'projectile' && (ev.spriteType === 'fpv' || ev.spriteType === 'fpv_fiber'));
      const hasMorEv = events.some((ev) => ev && ev.type === 'projectile' && (ev.spriteType === 'mor' || ev.spriteType === 'mortar'));
      const fpvEvDist = (hasFpvEv || hasMorEv) ? Math.hypot((act.toX ?? 0) - (act.fromX ?? 0), (act.toY ?? 0) - (act.fromY ?? 0)) : 6;
      const aiTiming = this.renderer?.spawnCombatEvents(events, this.state.lang, (hasFpvEv || hasMorEv) ? {
        fpvFlightMs: hasFpvEv ? computeFpvStrikeFlightMs(fpvEvDist, aiSpdFallback) : undefined,
        mortarFlightMs: hasMorEv ? computeMortarStrikeFlightMs(fpvEvDist, aiSpdFallback) : undefined
      } : undefined) || { preFireDelayMs: 0, impactDelayMs: 0 };
      const aiShotDelay = aiTiming.preFireDelayMs || 0;
      const aiImpactDelay = aiTiming.impactDelayMs || 0;
      for (const ev of events) {
        const evPan = this._tilePan(ev.toX ?? ev.x ?? act.toX, ev.toY ?? ev.y ?? act.toY);
        if (ev.type === 'projectile') {
          if (act.type !== 'hq') {
            this.renderer?.scheduleMatchAudio?.(aiShotDelay, () => {
              soundEngine.playShot(ev.warhead, ev.spriteType, { pan: evPan });
            });
            playedShotSfx = true;
          }
        } else if (ev.type === 'explosion') {
          if (act.type !== 'hq') {
            this.renderer?.scheduleMatchAudio?.(aiImpactDelay, () => {
              soundEngine.playExplosion(ev.scale || 1.2, { pan: evPan });
            });
            playedExplosionSfx = true;
          }
        }
      }
    }
    if (act.type === 'fire' && act.unitId != null) {
      if (attDef && !playedShotSfx && !jammed) {
        soundEngine.playShot(attDef.warhead || 'small_arms', attDef.spriteType || att.typeId, { pan: shotPan });
      }
      const isHeavyFire = Boolean(
        attDef &&
        (attDef.warhead === 'he_area' ||
          attDef.warhead === 'top_attack' ||
          att.typeId === 'tnk' ||
          att.typeId === 'mor' ||
          att.typeId === 'mrl' ||
          att.typeId === 'atg' ||
          att.typeId === 'fpv' ||
          att.typeId === 'fpv_fiber')
      );
      if (!playedExplosionSfx && !jammed && (isHeavyFire || events.some((e) => e && e.type === 'damage' && e.killed))) {
        const delayMs = att?.typeId === 'mor' ? 430 : att?.typeId === 'tnk' ? 130 : att?.typeId === 'fpv' || att?.typeId === 'fpv_fiber' ? 300 : 220;
        const scale = att?.typeId === 'mor' || att?.typeId === 'mrl' ? 1.48 : att?.typeId === 'tnk' ? 1.35 : 1.22;
        setTimeout(() => {
          if (this.inGame && !this._bgPaused) {
            soundEngine.resumeAudio();
            soundEngine.playExplosion(scale, { pan: hitPan });
          }
        }, delayMs);
      }
    }
  }

  _playStepEffects(act, opts = null) {
    if (!act) return;
    if ((act.type === 'fire' || (act.type === 'hq' && act.supportId !== 'hq_satellite')) && !opts?.skipHiddenVisuals) {
      const stepAtt = act.unitId != null ? getUnitById(this.state, act.unitId) : null;
      this.renderer?.renderer3d?.openCombatCutaways?.(this.state, stepAtt, act.toX, act.toY, {
        fromX: act.fromX ?? stepAtt?.x,
        fromY: act.fromY ?? stepAtt?.y,
        isIndirectArc: Boolean(act.type === 'hq' || stepAtt?.typeId === 'mor' || stepAtt?.typeId === 'art' || stepAtt?.typeId === 'mrl'),
        isFpv: Boolean(stepAtt?.typeId === 'fpv' || stepAtt?.typeId === 'fpv_fiber')
      });
    }
    const deferVisualFire = Boolean(opts?.deferVisualFireToDirector);
    if (act.type === 'swap' && !opts?.skipHiddenVisuals) {
      for (const [uid,path] of [[act.unitId,act.pathA],[act.targetId,act.pathB]]) {
        const squad = getUnitById(this.state,uid);
        this.renderer?.startUnitMarch?.(squad,path,getUnitType(squad.typeId).chassis,this.state,{isSwap:true,moveCamMode:'hq'});
      }
    }
    if (act.type === 'move' && act.unitId != null && act.fromX != null && act.toX != null) {
      const mvUnit = getUnitById(this.state, act.unitId);
      const mvDef = mvUnit ? getUnitType(mvUnit.typeId) : null;
      const path = Array.isArray(act.path) && act.path.length >= 2
        ? act.path
        : [{ x: act.fromX, y: act.fromY }, { x: act.toX, y: act.toY }];
      if (mvUnit) {
        if (!act._marchAlreadyStarted) {
          this.renderer?.startUnitMarch(mvUnit, path, mvDef?.chassis || 'foot', this.state, {
            moveCamMode: 'hq',
            reverseGear: Boolean(act.reverseGear || mvUnit.reverseGear),
            threatMap: this.uiState.threatMap
          });
          if (this.uiState.autoBattleActive || this.aiRunning) {
            this.renderer?.renderer3d?.followCommanderMarch?.(this.state,mvUnit,path);
          }
        }
        if (mvUnit.team === 'enemy') {
          this._tryTriggerAlleyEchoForEnemyMove(mvUnit, act.toX, act.toY);
          this._tryTriggerHiddenAcousticPing(mvUnit, act.toX, act.toY, false);
        }
        // Clarify AI / rear supply truck maneuvers with an explicit tactical badge above the vehicle
        if (mvUnit.typeId === 'supply_truck') {
          const fog = this.state.fog?.player;
          const visible = visibleToPlayer(this.state,mvUnit);
          if (visible) {
            this.renderer?.spawnFloatingText?.(
              mvUnit.x,
              mvUnit.y,
              t(this.state.lang || 'ru', 'hud.supply_maneuver_badge'),
              '#38bdf8',
              80,
              2400
            );
          }
        }
        const aiPicked = collectPickupsAlongPath(this.state, mvUnit, path);
        for (const ev of aiPicked) {
          this.renderer?.renderer3d?.triggerPickupScene?.(ev, 260);
          soundEngine.playAlert('warn');
          this.renderer?.showTacticalAlert(
            t(this.state.lang, 'pickup.enemy_captured', { name: t(this.state.lang, ev.def?.nameKey || 'pickup.atgm_cache.name') }),
            'warn',
            2600
          );
        }
        if (aiPicked.length > 0) {
          this.uiState.tacticalPickups = getActivePickups(this.state);
        }
      }
      if (mvDef && (mvDef.chassis === 'tracked' || mvDef.chassis === 'wheeled')) {
        this.renderer?.recordTrackPath(path, mvDef.chassis);
      }
      if (Array.isArray(act.overwatchEvents) && act.overwatchEvents.length > 0) {
        this._recordMoveOverwatchEvents(act.overwatchEvents, mvUnit);
      }
      if (mvUnit && mvUnit.alive && mvUnit.team === 'enemy') {
        this._checkStreetOverwatchIntercept(this.state, mvUnit);
      }
    } else if (Array.isArray(act.overwatchEvents) && act.overwatchEvents.length > 0) {
      const owTarget = act.unitId != null ? getUnitById(this.state, act.unitId) : null;
      this._recordMoveOverwatchEvents(act.overwatchEvents, owTarget);
    }
    this._triggerTerrainCollapses(act.terrainChanges);
    const events = act.events || [];
    let playedShotSfx = false;
    let playedExplosionSfx = false;
    if (events.length) {
      const att = act.unitId != null ? getUnitById(this.state, act.unitId) : null;
      if (att && att.alive && att.team === 'enemy') {
        this._tryTriggerHiddenAcousticPing(att, att.x, att.y, true);
      }
      const tgt = act.toX != null && act.toY != null ? getUnitAt(this.state, act.toX, act.toY) : null;
      const meta =
        act.type === 'hq'
          ? {
              warhead: 'he_area',
              attackerSprite: act.supportId === 'hq_missile' ? 'crm' : 'mrl'
            }
          : null;
      this._enrichDamageEvents(events, att, tgt, meta);
      // Perk «Стойкость» (Rank 1+): -15% incoming damage to allied units in cover
      if (att?.team === 'enemy' || act.type === 'hq') {
        for (let ei = 0; ei < events.length; ei++) {
          const dev = events[ei];
          if (!dev || dev.type !== 'damage' || !(dev.damage > 0)) continue;
          const victim = (dev.targetId != null ? getUnitById(this.state, dev.targetId) : null) ||
            (dev.x != null && dev.y != null ? getUnitAt(this.state, dev.x, dev.y) : null) ||
            tgt;
          if (victim && victim.team === 'player') {
            this._applyVeterancyCoverMitigation(this.state, victim, dev.damage);
          }
        }
      }
      const isSyncedEnemyHqStrike = Boolean(
        !deferVisualFire &&
        !opts?.skipHiddenVisuals &&
        act.type === 'hq' &&
        (act.supportId === 'hq_artillery' || (act.supportId === 'hq_missile' && !act.intercepted)) &&
        this.uiState?.graphicsMode === '3d' &&
        this.renderer?.renderer3d?.available
      );
      if (isSyncedEnemyHqStrike) {
        const heldHqUids = [];
        const pHps = opts?.prevPlayerHps;
        if (!this.uiState.visualHpOverrides) this.uiState.visualHpOverrides = new Map();
        for (let ei = 0; ei < events.length; ei++) {
          const dev = events[ei];
          if (!dev || dev.type !== 'damage') continue;
          const rawD = Math.max(0, Math.round(Number(dev.amount ?? dev.damage ?? 0)));
          const vic = (dev.targetId != null ? getUnitById(this.state, dev.targetId) : null) ||
            (dev.x != null && dev.y != null ? getUnitAt(this.state, dev.x, dev.y) : null);
          if (vic && vic.team === 'player' && rawD > 0) {
            const hpB = pHps?.has?.(vic.uid) ? pHps.get(vic.uid) : ((vic.hp ?? 0) + rawD);
            if (!this.uiState.visualHpOverrides.has(vic.uid)) {
              this.uiState.visualHpOverrides.set(vic.uid, { hp: hpB, holdPreImpact: true, holdTerrain: true });
            }
            heldHqUids.push(vic.uid);
          }
        }
        let hqImpactApplied = false;
        act._onEnemyHqImpact = () => {
          if (hqImpactApplied || !this.state) return;
          hqImpactApplied = true;
          for (let hi = 0; hi < heldHqUids.length; hi++) {
            this.uiState?.visualHpOverrides?.delete?.(heldHqUids[hi]);
          }
          const impEvs = events.filter((ev) => ev && ev.type !== 'projectile' && ev.type !== 'explosion');
          if (impEvs.length > 0) {
            this.renderer?.spawnCombatEvents(impEvs, this.state.lang, {
              skipGenericProjectile: true,
              fixedImpactMs: 0,
              immediate: true
            });
          }
          this.ui?.invalidateHud6aCache?.();
          this.ui?.updateHud?.(this.state, this.uiState);
        };
        this.renderer?.spawnCombatEvents(events, this.state.lang, {
          hqArtillerySalvo: act.supportId === 'hq_artillery',
          hqCruiseMissile: act.supportId === 'hq_missile',
          deferDamageToContact: true
        });
      } else if (!deferVisualFire && !opts?.skipHiddenVisuals) {
        const aiSpdStep = this._autoBattle?.active ? (this._autoBattle.speed || 1) : (Number(this.uiState?.animSpeed) || 1);
        const hasFpvStep = events.some((ev) => ev && ev.type === 'projectile' && (ev.spriteType === 'fpv' || ev.spriteType === 'fpv_fiber'));
        const fpvStepDist = hasFpvStep ? Math.hypot((act.toX ?? 0) - (act.fromX ?? 0), (act.toY ?? 0) - (act.fromY ?? 0)) : 6;
        const aiTiming = this.renderer?.spawnCombatEvents(events, this.state.lang, hasFpvStep ? {
          fpvFlightMs: computeFpvStrikeFlightMs(fpvStepDist, aiSpdStep)
        } : undefined) || { preFireDelayMs: 0, impactDelayMs: 0 };
        const aiShotDelay = aiTiming.preFireDelayMs || 0;
        const aiImpactDelay = aiTiming.impactDelayMs || 0;
        for (const ev of events) {
          const evPan = this._tilePan(ev.toX ?? ev.x ?? act.toX, ev.toY ?? ev.y ?? act.toY);
          if (ev.type === 'projectile') {
            if (act.type !== 'hq') {
              this.renderer?.scheduleMatchAudio?.(aiShotDelay, () => {
                soundEngine.playShot(ev.warhead, ev.spriteType, { pan: evPan });
              });
              playedShotSfx = true;
            }
          } else if (ev.type === 'explosion') {
            if (act.type !== 'hq') {
              this.renderer?.scheduleMatchAudio?.(aiImpactDelay, () => {
                soundEngine.playExplosion(ev.scale || 1.2, { pan: evPan });
              });
              playedExplosionSfx = true;
            }
          } else if (ev.type === 'jam') {
            soundEngine.playEwHum(evPan);
          }
        }
      }
    }
    if (act.type === 'fire' && act.unitId != null) {
      const att = getUnitById(this.state, act.unitId);
      const dmgEvTgtId = events.find((e) => e && e.type === 'damage' && e.targetId != null)?.targetId;
      const tgt = getUnitAt(this.state, act.toX, act.toY) || (dmgEvTgtId != null ? getUnitById(this.state, dmgEvTgtId) : null);
      const jammed = events.some((e) => e.type === 'jam');
      const attDef = att ? getUnitType(att.typeId) : null;
      const isSyncedEnemyHqStrike = Boolean(
        !deferVisualFire &&
        !opts?.skipHiddenVisuals &&
        act.type === 'hq' &&
        (act.supportId === 'hq_artillery' || (act.supportId === 'hq_missile' && !act.intercepted)) &&
        this.uiState?.graphicsMode === '3d' &&
        this.renderer?.renderer3d?.available
      );
      if (isSyncedEnemyHqStrike) {
        const heldHqUids = [];
        const pHps = opts?.prevPlayerHps;
        if (!this.uiState.visualHpOverrides) this.uiState.visualHpOverrides = new Map();
        for (let ei = 0; ei < events.length; ei++) {
          const dev = events[ei];
          if (!dev || dev.type !== 'damage') continue;
          const rawD = Math.max(0, Math.round(Number(dev.amount ?? dev.damage ?? 0)));
          const vic = (dev.targetId != null ? getUnitById(this.state, dev.targetId) : null) ||
            (dev.x != null && dev.y != null ? getUnitAt(this.state, dev.x, dev.y) : null);
          if (vic && vic.team === 'player' && rawD > 0) {
            const hpB = pHps?.has?.(vic.uid) ? pHps.get(vic.uid) : ((vic.hp ?? 0) + rawD);
            if (!this.uiState.visualHpOverrides.has(vic.uid)) {
              this.uiState.visualHpOverrides.set(vic.uid, { hp: hpB, holdPreImpact: true, holdTerrain: true });
            }
            heldHqUids.push(vic.uid);
          }
        }
        let hqImpactApplied = false;
        act._onEnemyHqImpact = () => {
          if (hqImpactApplied || !this.state) return;
          hqImpactApplied = true;
          for (let hi = 0; hi < heldHqUids.length; hi++) {
            this.uiState?.visualHpOverrides?.delete?.(heldHqUids[hi]);
          }
          const impEvs = events.filter((ev) => ev && ev.type !== 'projectile' && ev.type !== 'explosion');
          if (impEvs.length > 0) {
            this.renderer?.spawnCombatEvents(impEvs, this.state.lang, {
              skipGenericProjectile: true,
              fixedImpactMs: 0,
              immediate: true
            });
          }
          this.ui?.invalidateHud6aCache?.();
          this.ui?.updateHud?.(this.state, this.uiState);
        };
        this.renderer?.spawnCombatEvents(events, this.state.lang, {
          hqArtillerySalvo: act.supportId === 'hq_artillery',
          hqCruiseMissile: act.supportId === 'hq_missile',
          deferDamageToContact: true
        });
      } else if (!deferVisualFire && !opts?.skipHiddenVisuals) {
        if (!jammed && att && att.team !== 'player' && tgt && tgt.team === 'player') {
          const heavyInc = Boolean(
            attDef &&
            (attDef.warhead === 'he_area' ||
              attDef.warhead === 'top_attack' ||
              att.typeId === 'tnk' ||
              att.typeId === 'apc' ||
              att.typeId === 'atg' ||
              att.typeId === 'mor')
          );
          this._triggerSquadCamIncomingFireFeedback(
            att,
            tgt,
            act.fromX ?? att.x,
            act.fromY ?? att.y,
            act.toX,
            act.toY,
            { heavy: heavyInc }
          );
        }
        const shotPan = this._tilePan(act.fromX ?? att?.x, act.fromY ?? att?.y);
        const hitPan = this._tilePan(act.toX, act.toY);
        if (attDef && !playedShotSfx && !jammed) {
          soundEngine.playShot(attDef.warhead || 'small_arms', attDef.spriteType || att.typeId, { pan: shotPan });
        }
        const isHeavyFire = Boolean(
          attDef &&
          (attDef.warhead === 'he_area' ||
            attDef.warhead === 'top_attack' ||
            att.typeId === 'tnk' ||
            att.typeId === 'mor' ||
            att.typeId === 'mrl' ||
            att.typeId === 'atg' ||
            att.typeId === 'fpv' ||
            att.typeId === 'fpv_fiber')
        );
        if (!playedExplosionSfx && !jammed && (isHeavyFire || events.some((e) => e && e.type === 'damage' && e.killed))) {
          const delayMs = att?.typeId === 'mor' ? 430 : att?.typeId === 'tnk' ? 130 : att?.typeId === 'fpv' || att?.typeId === 'fpv_fiber' ? 300 : 220;
          const scale = att?.typeId === 'mor' || att?.typeId === 'mrl' ? 1.48 : att?.typeId === 'tnk' ? 1.35 : 1.22;
          setTimeout(() => {
            if (this.inGame && !this._bgPaused) {
              soundEngine.resumeAudio();
              soundEngine.playExplosion(scale, { pan: hitPan });
            }
          }, delayMs);
        }
      }
      // If an enemy fires at our unit from Fog of War, show directional compass launch bearing!
      const fromX = act.fromX ?? att?.x;
      const fromY = act.fromY ?? att?.y;
      const fromFog =
        att &&
        att.team !== 'player' &&
        fromX != null &&
        fromY != null &&
        (this.state.fog?.player?.[fromY]?.[fromX] || !att.spotted);
      if (fromFog && act.toX != null && act.toY != null) {
        const dirKey = this._getCompassDirKey(fromX, fromY, act.toX, act.toY);
        const tDef = tgt ? getUnitType(tgt.typeId) : null;
        this._pushCombatLog({
          x: act.toX,
          y: act.toY,
          kind: 'fog_strike',
          key: 'log.ev.fog_strike',
          params: {
            dirKey,
            targetKey: tDef?.nameKey || tgt?.typeId || 'unit.inf.name',
            x: act.toX,
            y: act.toY
          },
          isTurningPoint: false
        });
      }
      if (att && att.team === 'player') {
        this._maybeTriggerPipCam(att, tgt?.typeId || 'inf', act.toX, act.toY, { jammed });
      }
    }
    if (act.type === 'hq' && act.supportId) {
      soundEngine.resumeAudio();
      const lang = this.state?.lang || 'ru';
      const hqPan = this._tilePan(act.toX, act.toY);
      const sector = this._describeSector(act.toX, act.toY, lang);
      if (act.supportId === 'hq_artillery') {
        // RC3.5: Enemy HQ artillery plays synchronized 5-burst cascade & SFX ONLY (zero friendly radio voice!)
        const salMeta = this.renderer?.triggerHqArtillerySalvo?.(act.toX, act.toY, {
          count: 5,
          firstDelayMs: 60,
          onFirstImpact: act._onEnemyHqImpact
        });
        if (act._onEnemyHqImpact) {
          this.renderer?.scheduleMatchAudio?.((salMeta?.firstImpactDelayMs ?? 480) + 150, act._onEnemyHqImpact);
        }
        setTimeout(() => {
          if (this.inGame && !this._bgPaused) {
            soundEngine.playHqArtillerySalvo({ pan: hqPan, count: 5, firstImpactDelaySec: 0.04 });
          }
        }, 16);
        this.renderer?.showTacticalAlert(
          t(lang, 'alert.enemy_hq_arty', { sector }),
          'danger',
          3600
        );
      } else if (act.supportId === 'hq_missile') {
        if (act.intercepted) {
          soundEngine.playExplosion(1.25, { pan: hqPan });
        } else {
          // RC3.5: Enemy HQ missile plays 3D low-altitude cruise missile dive & weapon/impact SFX ONLY (zero friendly radio voice!)
          if (act._onEnemyHqImpact) {
            const cmMeta = this.renderer?.triggerHqCruiseMissile?.(act.toX, act.toY, {
              team: 'enemy',
              onImpact: act._onEnemyHqImpact
            });
            this.renderer?.scheduleMatchAudio?.((cmMeta?.impactDelayMs ?? 1120) + 150, act._onEnemyHqImpact);
          }
          soundEngine.playHqCruiseStrike({ pan: hqPan });
        }
        this.renderer?.showTacticalAlert(
          t(lang, act.intercepted ? 'alert.missile_intercepted' : 'alert.enemy_hq_missile', {
            sector
          }),
          act.intercepted ? 'intercept' : 'danger',
          3800
        );
      }
    }
    if (act.type === 'ew') soundEngine.playEwHum();
    else if (act.type === 'recon') soundEngine.playDrone(false);
    else if (act.type === 'resupply') soundEngine.playSupply();
  }

  _purgeDeadUnitSelectionAndHover() {
    const s = this.state;
    if (!s) return;
    const r3d = this.renderer?.renderer3d;
    // Stage 2.19f Node 2.1: Immediately purge dead-owner EW zones & cleared ambush tiles on contact frame
    // so `ov:enemyEwDome` (`enemyEwDomeVerticesAfterDestroy === 0`) and `ov:ambushHex` + 2D ambush diamond clear synchronously!
    if (Array.isArray(s.ewZones) && s.ewZones.length > 0) {
      const prevEwLen = s.ewZones.length;
      s.ewZones = s.ewZones.filter((ew) => {
        if (!ew || ew.active === false) return false;
        const oUid = ew.unitUid ?? ew.unitId ?? null;
        if (oUid == null) return true;
        const owner = (s.units || []).find((u) => u && (u.uid === oUid || u.id === oUid));
        return Boolean(!owner || (owner.alive && (owner.hp || 0) > 0));
      });
      if (s.ewZones.length !== prevEwLen && r3d) {
        r3d._enemyEwDomeSig = '';
        r3d._overlaySig = '';
        r3d._ensureEnemyEwDomeBuffer?.(s, this.uiState);
      }
    }
    if (Array.isArray(s.grid)) {
      let clearedAnyAmbush = false;
      for (let gy = 0; gy < s.grid.length; gy++) {
        const row = s.grid[gy];
        if (!row) continue;
        for (let gx = 0; gx < row.length; gx++) {
          const tl = row[gx];
          if (tl && tl.hasAmbush) {
            const liveE = (s.units || []).some((u) => u && u.alive && (u.hp || 0) > 0 && u.team === 'enemy' && u.x === gx && u.y === gy);
            if (!liveE) {
              tl.hasAmbush = false;
              clearedAnyAmbush = true;
            }
          }
        }
      }
      if (clearedAnyAmbush && r3d) {
        r3d._ambushHexHash = -1;
        r3d._ensureAmbushHexBuffer?.(s, this.uiState);
      }
    }
    if (s.selectedUnitId != null) {
      const su = getUnitById(s, s.selectedUnitId);
      if (!su || !su.alive || (su.hp || 0) <= 0) {
        setSelectedUnit(s, null);
        setActionMode(s, 'normal');
        clearHighlights(s);
        // After one-shot FPV self-destruct (or unit loss on player turn), select the closest-to-frontline
        // live combat unit with AP > 0 (never rear stationary РЭБ/ШТАБ) so selection never drops to null!
        if (s.activeTeam === 'player' && !s.over) {
          const livePlayer = (s.units || []).filter((u) => u && u.alive && (u.hp || 0) > 0 && u.team === 'player' && u.embarkedInId == null && u.typeId !== 'hq_bunker');
          const frontlineReady = livePlayer
            .filter((u) => (u.ap || 0) > 0 && u.typeId !== 'ew' && u.typeId !== 'rer_station' && u.typeId !== 'mor' && u.typeId !== 'supply_truck')
            .sort((a, b) => (a.y - b.y) || ((b.ap || 0) - (a.ap || 0)));
          const fallbackReady = livePlayer
            .filter((u) => (u.ap || 0) > 0)
            .sort((a, b) => a.y - b.y);
          const nextPick = frontlineReady[0] || fallbackReady[0] || livePlayer[0] || null;
          if (nextPick) {
            setSelectedUnit(s, nextPick.uid);
          }
        }
      }
    }
    const he = this.uiState.hoveredEnemy;
    if (he && (!he.alive || (he.hp || 0) <= 0)) {
      this.uiState.hoveredEnemy = null;
      this.uiState.hoverFireLine = null;
      if (s.hoverTile && s.hoverTile.x === he.x && s.hoverTile.y === he.y) {
        setHoverTile(s, null);
      }
    }
    if (s.hoverTile) {
      const uAtHov = (s.units || []).find((u) => u && u.x === s.hoverTile.x && u.y === s.hoverTile.y && (!u.alive || (u.hp || 0) <= 0));
      const aliveAtHov = getUnitAt(s, s.hoverTile.x, s.hoverTile.y);
      if (uAtHov && !aliveAtHov) {
        setHoverTile(s, null);
        this.uiState.hoveredEnemy = null;
        this.uiState.hoverFireLine = null;
        this.uiState.hoverPath = null;
      }
    }
    if (Array.isArray(s.highlights?.attack)) {
      s.highlights.attack = s.highlights.attack.filter((a) => {
        if (a.targetId == null) return true;
        const u = getUnitById(s, a.targetId);
        return Boolean(u && u.alive && (u.hp || 0) > 0);
      });
    }
    if (this.uiState.targetCallouts) {
      if (Array.isArray(this.uiState.targetCallouts.available)) {
        this.uiState.targetCallouts.available = this.uiState.targetCallouts.available.filter((a) => {
          const u = a.unitId != null ? getUnitById(s, a.unitId) : getUnitAt(s, a.x, a.y);
          return Boolean(u && u.alive && (u.hp || 0) > 0);
        });
      }
      if (Array.isArray(this.uiState.targetCallouts.blocked)) {
        this.uiState.targetCallouts.blocked = this.uiState.targetCallouts.blocked.filter((a) => {
          const u = a.unitId != null ? getUnitById(s, a.unitId) : getUnitAt(s, a.x, a.y);
          return Boolean(u && u.alive && (u.hp || 0) > 0);
        });
      }
    }
    if (this.renderer?.renderer3d) {
      this.renderer.renderer3d._overlaySig = '';
    }
  }

  /**
   * Immediately clear and suppress all aiming/targeting lines (fireLine, ballistic arc, recon line, 2D aim arrow)
   * when an attack order is issued so no targeting line ever hangs on the battlefield during slew or shell flight.
   */
  _clearAimLinesForShot(suppressMs = 600) {
    this.uiState.fireLine = null;
    this.uiState.hoverFireLine = null;
    this.uiState.hoverWeaponPreview = null;
    this.uiState.hoverLosBlocker = null;
    this.uiState.reconHoverInfo = null;
    this.uiState.reconHoverTiles = null;
    this.uiState.hoveredEnemy = null;
    this.uiState.hoverIncomingFireFan = null;
    this.uiState.hoverOverwatchThreats = null;
    this.uiState.targetCallouts = null;
    this.uiState.guideArc3D = null;
    this.uiState.weaponSelectActive = false;
    this.uiState.weaponExplicitUid = null;
    this.uiState.weaponExplicitSlot = null;
    this.uiState.hoverReachableMove = false;
    this.renderer?.clearTacticalAlert?.();
    this.ui?.hideTacticalAlertBanner?.();
    this.renderer?.suppressAimLines?.(suppressMs);
  }

  confirmCombat(order = null) {
    if (!this.state || !this.state.pendingCombat) return;
    if (this.uiState.turnBannerVisible) {
      const pending = this.state.pendingCombat;
      return this._waitForTurnBanner(this._matchSession).then(ok => {
        if (ok && this.state?.pendingCombat === pending) return this.confirmCombat(order);
      });
    }
    this._clearUndo('undo.blocked_intel');
    this.ui.hideClickFeedback?.();
    const pending = this.state.pendingCombat;
    this.state.pendingCombat = null;
    this.ui.hideCombatPreview();

    const attacker = getUnitById(this.state, pending.attackerId);
    if (!attacker || !attacker.alive) return;
    const def = getUnitType(attacker.typeId);
    const isLongFlight = attacker.typeId === 'fpv' || attacker.typeId === 'fpv_fiber' || attacker.typeId === 'bmb';
    const isHighArcOrdnance = attacker.typeId === 'mor' || attacker.typeId === 'mortar' || attacker.typeId === 'art' || attacker.typeId === 'mrl';
    this.uiState.repeatActedClickTile = null;
    this._clearAimLinesForShot(isLongFlight ? 2600 : isHighArcOrdnance ? 1850 : 1180);
    const defenderBefore = pending.defenderId ? getUnitById(this.state, pending.defenderId) : getUnitAt(this.state, pending.tx, pending.ty);
    const preSnap = this._capturePreStrikeTarget(defenderBefore, pending.tx, pending.ty);
    const areaSnaps = (def?.aoe || 0) > 0 ? this._capturePreStrikeArea(pending.tx, pending.ty, def.aoe) : [];
    const targetTypeId = defenderBefore?.typeId || 'inf';
    const defTypePre = defenderBefore ? getUnitType(defenderBefore.typeId) : null;
    const isAirTargetPre = Boolean(
      defenderBefore && (
        defenderBefore.typeId === 'hel' ||
        defenderBefore.typeId === 'fpv' ||
        defenderBefore.typeId === 'fpv_fiber' ||
        defenderBefore.typeId === 'rec' ||
        defenderBefore.typeId === 'bmb' ||
        defenderBefore.typeId === 'aid' ||
        defTypePre?.chassis === 'air_low' ||
        defTypePre?.chassis === 'air_high'
      )
    );
    const isPreShotAmbushReady = (eu) => {
      if (!eu || !eu.alive || eu.team !== 'enemy' || eu.embarkedInId != null) return false;
      if (this.uiState.spentAmbushUnitIds?.has?.(eu.uid)) return false;
      if (eu.overwatchUsedThisTurn || eu.suppressed || eu.status === 'suppressed' || eu.status === 'concussed') return false;
      if (this.state.scenarioId === 'bakhmut_polygon' && (this.state.turn || 1) === 1 && eu.polygonPassiveGuard) {
        const mHp = eu.maxHp || getUnitType(eu.typeId)?.hp || 100;
        return (eu.hp ?? mHp) >= mHp;
      }
      return visibleToPlayer(this.state, eu) && Boolean(MapEngine.isOverwatchUnitReady?.(this.state, eu));
    };
    const preHoldEntries = [];
    if (defenderBefore && defenderBefore.uid != null && (defenderBefore.hp ?? 0) > 0) {
      preHoldEntries.push({
        uid: defenderBefore.uid,
        hp: defenderBefore.hp,
        ewZone: defenderBefore.ewActive && this.state.ewZones?.find(z => z.active && z.unitUid === defenderBefore.uid),
        team: defenderBefore.team,
        wasVisible: visibleToPlayer(this.state, defenderBefore),
        wasAmbushReady: isPreShotAmbushReady(defenderBefore)
      });
    }
    for (let ai = 0; ai < areaSnaps.length; ai++) {
      const as = areaSnaps[ai];
      if (as && as.uid != null && Number.isFinite(as.hp) && as.hp > 0 && !preHoldEntries.some((e) => e.uid === as.uid)) {
        const liveAreaU = getUnitById(this.state, as.uid);
        preHoldEntries.push({
          uid: as.uid,
          hp: as.hp,
          team: liveAreaU?.team || as.team || null,
          wasVisible: liveAreaU && visibleToPlayer(this.state, liveAreaU),
          wasAmbushReady: isPreShotAmbushReady(liveAreaU)
        });
      }
    }

    // The commander issues standard FPV attack orders. Represent anti-personnel
    // sorties as drops, keeping the dedicated dive for armour and slot one.
    const fragSelected = (order?.weaponMode ?? this.uiState.assaultWeaponMode) === 'grenade';
    const vog = Boolean(this.renderer?.renderer3d?.available && isDropCrew(attacker.typeId, def) &&
      (fragSelected || (order && defTypePre?.chassis === 'foot' && !defTypePre.armor && !defTypePre.staticObj)));
    const infantryFrag = Boolean(this.renderer?.renderer3d?.available && attacker.typeId === 'inf' && fragSelected);
    const isGrenadeAttack = vog || infantryFrag || (attacker.typeId === 'ass' && fragSelected);
    const activeAssWpnCore = (attacker.team === 'player' && attacker.typeId === 'ass')
      ? (this.uiState.assaultWeaponMode || 'mg')
      : null;
    const isSyncedOrdnance3D = Boolean(
      this.renderer?.renderer3d?.available && (
        isGrenadeAttack ||
        activeAssWpnCore === 'rpg' ||
        attacker.typeId === 'mor' ||
        attacker.typeId === 'art' ||
        attacker.typeId === 'mrl' ||
        attacker.typeId === 'tnk' ||
        attacker.typeId === 'apc' ||
        attacker.typeId === 'ifv' ||
        attacker.typeId === 'atg' ||
        attacker.typeId === 'fpv' ||
        attacker.typeId === 'fpv_fiber'
      )
    );
    let deferredContactHighlightRefresh = false;
    const res = order ? AIController.applyTeamAction(this.state,'player',order)?.result : CombatSystem.resolveAttack(
      this.state,
      attacker,
      pending.tx,
      pending.ty,
      activeAssWpnCore ? { weaponMode: activeAssWpnCore } : null
    );
    // Stage 2.21 Node 1.1: Tag single-use FPV self-detonation so its fixed roster card shows `ПУСК` (not `СБИТ`)!
    if (res?.ok && (attacker.typeId === 'fpv' || attacker.typeId === 'fpv_fiber') && (!attacker.alive || (attacker.hp ?? 0) <= 0)) {
      attacker._expendedBySelfFpv = true;
    }
    if (res?.ok) {
      const isFpvLaunchFocus = !vog && (attacker.typeId === 'fpv' || attacker.typeId === 'fpv_fiber');
      const isMortarLaunchFocus = attacker.typeId === 'mor' || attacker.typeId === 'mortar';
      const curSpdForShot = this._autoBattle?.active ? (this._autoBattle.speed || 1) : (Number(this.uiState?.animSpeed) || 1);
      const shotTileDist = Math.hypot(pending.tx - attacker.x, pending.ty - attacker.y);
      const estShotFlightMs = isFpvLaunchFocus
        ? computeFpvStrikeFlightMs(shotTileDist, curSpdForShot)
        : isMortarLaunchFocus
          ? computeMortarStrikeFlightMs(shotTileDist, 1)
          : Math.max(320, Math.round(280 + shotTileDist * 18));
      if (!order && isFpvLaunchFocus && !this.isSquadCamActive() && this.uiState?.graphicsMode === '3d') {
        const r3dFpv = this.renderer?.renderer3d;
        const zbFpv = r3dFpv?.getOverviewZoomBounds?.(this.state);
        const fpvCamPlan = planFpvCorridorCameraFrame(this.state, attacker.x, attacker.y, pending.tx, pending.ty, {
          minDist: zbFpv?.minDist || 21.6,
          maxDist: zbFpv?.maxDist || 30.8,
          shooterVisible: true,
          speed: curSpdForShot
        });
        if (r3dFpv && Number.isFinite(fpvCamPlan.dist)) {
          const curGoalD = Number(r3dFpv.camera?.goalDistance) || 22.4;
          if (fpvCamPlan.dist > curGoalD + 0.4) {
            r3dFpv.setOverviewGoalDistanceSmooth?.(fpvCamPlan.dist, this.state);
          }
        }
        this._focusOverviewOnTileOptical(
          this.state,
          fpvCamPlan.focusGx,
          fpvCamPlan.focusGy,
          false,
          0.45,
          fpvCamPlan.screenUpBias ?? 0.024,
          320,
          -1
        );
      } else {
        // Keep squad & camera anchored in place after grenade throw or short-range RPG-7 (no secondary camera jump!)
        const skipShortRpgFocus = Boolean(
          activeAssWpnCore === 'rpg' && (
            this.isSquadCamActive() ||
            this.renderer?.renderer3d?.camera?.isTileInSafeDeadzone?.(
              pending.tx,
              pending.ty,
              getElevation(this.state, pending.tx, pending.ty),
              this.renderer.renderer3d.viewW,
              this.renderer.renderer3d.viewH,
              0.84
            )
          )
        );
        if (!order && !isGrenadeAttack && !skipShortRpgFocus) {
          this._focusImpactZoneAfterAttack(pending.tx, pending.ty);
        }
      }
      this.renderer?.renderer3d?.openCombatCorridorCutaways?.(this.state, {
        shooter: attacker,
        fromX: attacker.x,
        fromY: attacker.y,
        toX: pending.tx,
        toY: pending.ty,
        flightMs: estShotFlightMs,
        isIndirectArc: isGrenadeAttack || attacker.typeId === 'mor' || attacker.typeId === 'art' || attacker.typeId === 'mrl',
        isFpv: isFpvLaunchFocus
      });
      this._advanceOnboarding('attack_or_hq');
      this._processCombatAchievements(attacker, res);
      this._markTurnStep('strike');
      if (!res.jammed && (this._tactState?.currentTact === 2 || getUnitBaseTact(attacker) === 2)) {
        this._recordTact2Suppression(pending.tx, pending.ty, def?.aoe || 0);
      }
    }
    const artBoost = applyArtifactAttackPostResolve(this.state, attacker, pending.tx, pending.ty, res);
    const atkPan = this._tilePan(attacker.x, attacker.y);
    const hitPan = this._tilePan(pending.tx, pending.ty);
    const use3dPip1 = !isSyncedOrdnance3D && this._isMain3dPipEnabled() && this._isUnitEligibleFor3dPip(attacker);
    const sprite1 = def?.spriteType || attacker.typeId;
    if (!use3dPip1 && def?.category === 'drone' && sprite1 !== 'fpv' && sprite1 !== 'fpv_fiber' && sprite1 !== 'bmb') {
      soundEngine.playDrone(def.controlLink === 'fiber_optic', atkPan);
    }
    this._playUnitAttackRadio(attacker, defenderBefore, { ttlMs: 1100 });

    const matchSessionAtShot = this._matchSession;
    const isFpvStrike = attacker.typeId === 'fpv' || attacker.typeId === 'fpv_fiber';
    const inSquadCamShot = Boolean(this.isSquadCamActive() && attacker.team === 'player');
    const activeAssaultWeapon = (attacker.team === 'player' && attacker.typeId === 'ass')
      ? (this.uiState.assaultWeaponMode || 'mg')
      : null;
    const assaultProfile = activeAssaultWeapon
      ? this._computeAssaultWeaponProfile(this.state, attacker, pending.tx, pending.ty, res?.damageDealt || pending.preview?.expectedDamage || 18, 0, activeAssaultWeapon)
      : null;
    if (assaultProfile?.trophyBoosted && attacker) {
      this.uiState.trophyChargeUnitIds?.delete?.(attacker.uid);
    }
    // Spotter Target Designation payoff for Mortar (`mor`), MRL (`mrl`), and Artillery (`art`)
    let spotterStrikeBonus = 0;
    let spotterHitTarget = null;
    let spotterDesignatorUid = null;
    if (
      res?.ok &&
      !res?.jammed &&
      attacker.team === 'player' &&
      (attacker.typeId === 'mor' || attacker.typeId === 'mrl' || attacker.typeId === 'art') &&
      this.uiState.spotterTarget
    ) {
      const st = this.uiState.spotterTarget;
      const aoeR = Math.max(0, def?.aoe || 0);
      const hitSpotTile = Math.max(Math.abs(st.x - pending.tx), Math.abs(st.y - pending.ty)) <= aoeR;
      const hitSpotUnit = Boolean(defenderBefore && st.unitId != null && st.unitId === defenderBefore.uid);
      if (hitSpotTile || hitSpotUnit) {
        spotterDesignatorUid = st.designatedByUid ?? null;
        spotterStrikeBonus = this._computeSpotterBonusDamage(res?.damageDealt || pending.preview?.expectedDamage || 30);
        const spotVictim = (st.unitId != null ? getUnitById(this.state, st.unitId) : null) ||
          defenderBefore ||
          getUnitAt(this.state, st.x, st.y);
        if (spotVictim && spotVictim.alive && spotVictim.team === 'enemy' && (spotVictim.hp || 0) > 0) {
          spotVictim.hp = Math.max(0, spotVictim.hp - spotterStrikeBonus);
          if (spotVictim.hp <= 0) {
            spotVictim.alive = false;
            attacker.kills = (attacker.kills || 0) + 1;
          }
          spotterHitTarget = { x: spotVictim.x, y: spotVictim.y };
        } else {
          spotterHitTarget = { x: st.x, y: st.y };
        }
        this.uiState.spotterTarget = null;
      }
    }
    // Perk «Гвардия» (Rank 3): +10% outgoing damage applied in actual combat resolution
    let guardStrikeBonus = 0;
    let deferredRankUpFns = [];
    if (res?.ok && !res?.jammed && attacker.team === 'player') {
      guardStrikeBonus = this._computeGuardDamageBonus(attacker.uid, res?.damageDealt || pending.preview?.expectedDamage || 20);
      if (guardStrikeBonus > 0 && defenderBefore && defenderBefore.alive && (defenderBefore.hp || 0) > 0) {
        defenderBefore.hp = Math.max(0, defenderBefore.hp - guardStrikeBonus);
        if (defenderBefore.hp <= 0) {
          defenderBefore.alive = false;
          attacker.kills = (attacker.kills || 0) + 1;
        }
      }
      const killedNow = Boolean(res?.killed || (defenderBefore && !defenderBefore.alive));
      const xpReason = (killedNow ? 'combat_kill' : 'combat_hit') + (isSyncedOrdnance3D ? '_deferred' : '');
      const xpOut = this.awardUnitXp(attacker.uid, 35 + (killedNow ? 100 : 0), xpReason);
      if (xpOut?.presentPromotion) deferredRankUpFns.push(xpOut.presentPromotion);
      if (spotterStrikeBonus > 0 && spotterDesignatorUid != null) {
        const spOut = this.awardUnitXp(spotterDesignatorUid, 40, isSyncedOrdnance3D ? 'spotter_hit_deferred' : 'spotter_hit');
        if (spOut?.presentPromotion) deferredRankUpFns.push(spOut.presentPromotion);
      }
    }
    // Hold target visual HP & ambush building alive state until exact projectile contact frame for Grenade & RPG-7!
    if (isSyncedOrdnance3D && preHoldEntries.length > 0) {
      if (!this.uiState.visualHpOverrides) this.uiState.visualHpOverrides = new Map();
      for (let hi = 0; hi < preHoldEntries.length; hi++) {
        const he = preHoldEntries[hi];
        this.uiState.visualHpOverrides.set(he.uid, {
          hp: he.hp,
            ewZone: he.ewZone,
          holdPreImpact: true,
          holdTerrain: res?.terrainChanges?.some(change => change.degraded),
          holdAmbushReady: Boolean(he.wasAmbushReady),
          wasVisible: he.wasVisible
        });
      }
    } else if (res?.ok && !res?.jammed && preHoldEntries.length > 0) {
      if (!this.uiState.spentAmbushUnitIds) this.uiState.spentAmbushUnitIds = new Set();
      for (let hi = 0; hi < preHoldEntries.length; hi++) {
        if (preHoldEntries[hi].team === 'enemy') {
          this.uiState.spentAmbushUnitIds.add(preHoldEntries[hi].uid);
        }
      }
      this.renderer?.renderer3d?.invalidateAmbushOverlays?.();
    }
    if (inSquadCamShot) {
      // Stage 2.21 Node 2.1: Crisp 480ms post-shot SquadCam hold (no sluggish 1.1s stall!)
      const holdMs = activeAssaultWeapon === 'rpg'
        ? 520
        : (isSyncedOrdnance3D ? 480 : 460);
      this.renderer?.renderer3d?.triggerSquadCamShotHold?.(holdMs, pending.tx, pending.ty);
    }
    let impactDelivered = false;
    let syncedFpvLaunched1 = false;
    let lastImpactDelayMs = 0;
    const deliverCombatImpact = (meta = null) => {
      if (impactDelivered || this._matchSession !== matchSessionAtShot || !this.state) return;
      impactDelivered = true;
      if (use3dPip1) {
        this._flushDemo3dPreStrikeGhosts();
      }
      if (syncedFpvLaunched1) {
        this.renderer?.renderer3d?.finishSyncedFpvFlights?.(pending.tx, pending.ty);
      }
      if (artBoost) {
        this.renderer?.spawnFloatingText(
          pending.tx,
          pending.ty,
          t(this.state.lang, 'pickup.atgm_boost_float', { dmg: artBoost.bonusDmg }),
          '#fb7185',
          90
        );
      }
      if (spotterStrikeBonus > 0 && spotterHitTarget) {
        this.renderer?.spawnFloatingText(
          spotterHitTarget.x,
          spotterHitTarget.y,
          t(this.state.lang, 'target.spotter_tag', { bonus: spotterStrikeBonus }),
          '#fb923c',
          125,
          2100
        );
      }
      if (guardStrikeBonus > 0) {
        this.renderer?.spawnFloatingText(
          pending.tx,
          pending.ty,
          t(this.state.lang, 'vet.guard_tag', { bonus: guardStrikeBonus }),
          '#facc15',
          135,
          1900
        );
      }
      // Street-combat Assault weapon mode payoff (MG burst / Grenade urban breach / RPG / MANPADS vs air targets)
      const defenderType = defenderBefore ? getUnitType(defenderBefore.typeId) : null;
      const isAirTarget = Boolean(
        defenderBefore && (
          defenderBefore.typeId === 'hel' ||
          defenderBefore.typeId === 'fpv' ||
          defenderBefore.typeId === 'fpv_fiber' ||
          defenderBefore.typeId === 'rec' ||
          defenderBefore.typeId === 'bmb' ||
          defenderBefore.typeId === 'aid' ||
          defenderType?.chassis === 'air_low' ||
          defenderType?.chassis === 'air_high'
        )
      );
      let handledWeaponAudio = false;
      let dedicatedImpactMs = null;
      let syncedContactHandled = false;
      const useDedicatedManpads = Boolean(!activeAssaultWeapon && attacker.typeId === 'atg' && isAirTarget);
      const fragPresentation = (vog || infantryFrag) && !res?.jammed;
      if ((activeAssaultWeapon && assaultProfile) || useDedicatedManpads || fragPresentation) {
        const fxMode = fragPresentation ? 'grenade' : useDedicatedManpads
          ? 'manpads'
          : (activeAssaultWeapon === 'rpg' && isAirTarget ? 'manpads' : activeAssaultWeapon);
        let appliedBonusDmg = 0;
        // applyTeamAction already resolved the weapon profile for commander orders.
        if (!order && activeAssaultWeapon && assaultProfile && assaultProfile.bonusDmg > 0 && defenderBefore && defenderBefore.alive && (defenderBefore.hp || 0) > 0) {
          appliedBonusDmg = assaultProfile.bonusDmg;
          defenderBefore.hp = Math.max(0, defenderBefore.hp - appliedBonusDmg);
          if (defenderBefore.hp <= 0) {
            defenderBefore.alive = false;
            attacker.kills = (attacker.kills || 0) + 1;
            if (!isSyncedOrdnance3D) {
              this.renderer?.renderer3d?.invalidateAmbushOverlays?.();
              this._recomputeHighlights();
              this.ui?.invalidateHud6aCache?.();
            }
          }
        }
        const totalBonusDmg = appliedBonusDmg + guardStrikeBonus;
        if (totalBonusDmg > 0 && Array.isArray(res?.events)) {
          let folded = false;
          for (let ei = 0; ei < res.events.length; ei++) {
            const ev = res.events[ei];
            if (ev && ev.type === 'damage' && ((defenderBefore && (ev.unitId === defenderBefore.uid || ev.targetId === defenderBefore.uid || ev.uid === defenderBefore.uid)) || (ev.x === pending.tx && ev.y === pending.ty))) {
              if (ev.amount != null) ev.amount = Math.round(Number(ev.amount || 0) + totalBonusDmg);
              if (ev.damage != null) ev.damage = Math.round(Number(ev.damage || 0) + totalBonusDmg);
              if (defenderBefore && !defenderBefore.alive) ev.killed = true;
              folded = true;
              break;
            }
          }
          if (!folded && !isSyncedOrdnance3D && appliedBonusDmg > 0) {
            this.renderer?.spawnFloatingText(
              pending.tx,
              pending.ty,
              `${t(this.state.lang, assaultProfile.labelKey)} -${appliedBonusDmg}`,
              activeAssaultWeapon === 'rpg' ? '#fb923c' : '#34d399',
              220
            );
          }
        }

        const isContactBoundOrdnance = Boolean(isSyncedOrdnance3D && (fxMode === 'grenade' || fxMode === 'rpg' || fxMode === 'manpads'));
        let onOrdnanceContact = null;
        if (isContactBoundOrdnance) {
          syncedContactHandled = true;
          deferredContactHighlightRefresh = true;
          handledWeaponAudio = true;
          if (fxMode === 'grenade') {
            if (vog) soundEngine.playDrone(def.controlLink === 'fiber_optic', atkPan);
            else soundEngine.playGrenadeThrow?.(atkPan);
            soundEngine.playTacticalVoice?.('grenade');
          } else {
            soundEngine.playShot('top_attack', 'atg', { pan: atkPan });
            soundEngine.playTacticalVoice?.('rpg');
          }
          let contactApplied = false;
          onOrdnanceContact = (contactY) => {
            if (contactApplied || this._matchSession !== matchSessionAtShot || !this.state) return;
            contactApplied = true;
            if (!this.uiState.spentAmbushUnitIds) this.uiState.spentAmbushUnitIds = new Set();
            for (let hi = 0; hi < preHoldEntries.length; hi++) {
              const he = preHoldEntries[hi];
              this.uiState?.visualHpOverrides?.delete?.(he.uid);
              if (he.team === 'enemy' && res?.ok && !res?.jammed) {
                this.uiState.spentAmbushUnitIds.add(he.uid);
              }
            }
            const r3dNow = this.renderer?.renderer3d;
            if (r3dNow && Array.isArray(r3dNow._preStrikeGhosts)) {
              for (let gi = 0; gi < r3dNow._preStrikeGhosts.length; gi++) {
                const g = r3dNow._preStrikeGhosts[gi];
                if (!g) continue;
                const matchHold = (g.uid != null && preHoldEntries.some((e) => e.uid === g.uid)) || (g.x === pending.tx && g.y === pending.ty);
                if (matchHold) {
                  g.elapsed = g.impactMs;
                }
              }
            }
            r3dNow?.invalidateAmbushOverlays?.();
            this._triggerTerrainCollapses(res?.terrainChanges);
            const has3dImpulse = Boolean(r3dNow?.available);
            if (fxMode === 'grenade') {
              if (!has3dImpulse) this.renderer?.triggerCameraShake?.(0.28, 165, 0);
              soundEngine.playExplosion(0.88, { pan: hitPan, kind: 'grenade' });
            } else {
              if (!has3dImpulse) this.renderer?.triggerCameraShake?.(0.38, 195, 0);
              soundEngine.playExplosion(1.18, { pan: hitPan, kind: 'rpg' });
            }
            if (inSquadCamShot && !res?.jammed && ((res?.damageDealt || res?.damage || 0) > 0 || totalBonusDmg > 0 || (defenderBefore && !defenderBefore.alive))) {
              this.renderer?.spawnHitMarker?.(pending.tx, pending.ty, {
                killed: Boolean(res?.killed || (defenderBefore && !defenderBefore.alive)),
                weaponMode: activeAssaultWeapon || (useDedicatedManpads ? 'rpg' : 'mg'),
                delayMs: 0,
                durationMs: 210
              });
            }
            if (res?.events?.length) {
              this._enrichDamageEvents(res.events, attacker, defenderBefore);
              this.renderer?.spawnCombatEvents(res.events, this.state.lang, {
                skipGenericProjectile: true,
                fixedImpactMs: 0,
                immediate: true,
                targetIsAir: isAirTarget,
                groundImpact: fxMode === 'grenade' ? { x: pending.tx, y: pending.ty, contactY } : null
              });
            }
            if (artBoost) {
              this.renderer?.spawnFloatingText(pending.tx, pending.ty, t(this.state.lang, 'pickup.atgm_boost_float', { dmg: artBoost.bonusDmg }), '#fb7185', 0);
            }
            for (let ri = 0; ri < deferredRankUpFns.length; ri++) {
              try { deferredRankUpFns[ri](); } catch {}
            }
            deferredRankUpFns.length = 0;
            this._recomputeHighlights();
            this._updateHoverContext();
            this.ui?.updateHud(this.state, this.uiState);
          };
        }

        const assFxMeta = this.renderer?.renderer3d?.spawnAssaultWeaponFx3D?.(
          this.state,
          fxMode,
          attacker.x,
          attacker.y,
          pending.tx,
          pending.ty,
          {
            attackerUid: attacker.uid,
            targetIsAir: isAirTarget,
            targetTypeId: defenderBefore?.typeId || null,
            penetration: res?.penetration || null,
            onContact: onOrdnanceContact
          }
        );
        dedicatedImpactMs = assFxMeta?.impactDelayMs ?? (
          fxMode === 'grenade' ? 940 : fxMode === 'rpg' ? 980 : fxMode === 'manpads' ? 980 : 178
        );
        if (isContactBoundOrdnance && onOrdnanceContact) {
          lastImpactDelayMs = Math.max(lastImpactDelayMs, dedicatedImpactMs);
          this.renderer?.suppressAimLines?.(Math.max(420, dedicatedImpactMs + 140));
          if (!assFxMeta) onOrdnanceContact();
        } else if (fxMode === 'grenade') {
          handledWeaponAudio = true;
          soundEngine.playGrenadeThrow?.(atkPan);
          soundEngine.playTacticalVoice?.('grenade');
          this.renderer?.triggerCameraShake?.(0.28, 165, dedicatedImpactMs);
          this.renderer?.scheduleMatchAudio?.(dedicatedImpactMs, () => soundEngine.playExplosion(0.88, { pan: hitPan, kind: 'grenade' }));
        } else if (fxMode === 'rpg' || fxMode === 'manpads') {
          handledWeaponAudio = true;
          this.renderer?.triggerCameraShake?.(0.38, 195, dedicatedImpactMs);
          soundEngine.playShot('top_attack', 'atg', { pan: atkPan });
          soundEngine.playTacticalVoice?.('rpg');
          this.renderer?.scheduleMatchAudio?.(dedicatedImpactMs, () => soundEngine.playExplosion(1.18, { pan: hitPan, kind: 'rpg' }));
        } else if (fxMode === 'mg') {
          handledWeaponAudio = true;
          soundEngine.playShot('small_arms', 'ass', { pan: atkPan });
          soundEngine.playTacticalVoice?.('fire');
          this.renderer?.scheduleMatchAudio?.(Math.max(120, dedicatedImpactMs || 178), () => soundEngine.playBulletImpact?.(hitPan));
        }
      }
      let combatTiming1 = { preFireDelayMs: 0, impactDelayMs: dedicatedImpactMs || 0 };
      const isMortar3dContactSync = Boolean(
        !syncedContactHandled &&
        isSyncedOrdnance3D &&
        (
          attacker.typeId === 'mor' ||
          attacker.typeId === 'mortar' ||
          attacker.typeId === 'tnk' ||
          attacker.typeId === 'apc' ||
          attacker.typeId === 'ifv' ||
          attacker.typeId === 'fpv' ||
          attacker.typeId === 'fpv_fiber'
        ) &&
        this.renderer?.renderer3d?.available &&
        res?.events?.length &&
        !res?.jammed
      );
      if (isMortar3dContactSync) {
        this._enrichDamageEvents(res.events, attacker, defenderBefore);
        const flight = isFpvStrike && attacker.team === 'player' && this._isMain3dPipEnabled()
          ? {
              contact: false,
              progress: () => {
                const fx = this.renderer?.renderer3d?._fx3d?.find(f => f.kind === 'fpv_dive' && f.attackerUid === attacker.uid);
                return fx ? Math.max(0, Math.min(.999, fx.elapsed / fx.duration)) : 0;
              }
            } : null;
        let mortarContactApplied = false;
        const onMortarContact = (contactY) => {
          if (mortarContactApplied || this._matchSession !== matchSessionAtShot || !this.state) return;
          mortarContactApplied = true;
          if (flight) {
            flight.contact = true;
            this._demo3dCtrl?.syncFlightImpact?.(flight);
          }
          if (!this.uiState.spentAmbushUnitIds) this.uiState.spentAmbushUnitIds = new Set();
          for (let hi = 0; hi < preHoldEntries.length; hi++) {
            const he = preHoldEntries[hi];
            this.uiState?.visualHpOverrides?.delete?.(he.uid);
            if (he.team === 'enemy' && res?.ok && !res?.jammed) {
              this.uiState.spentAmbushUnitIds.add(he.uid);
            }
          }
          const r3dNow = this.renderer?.renderer3d;
          if (r3dNow && Array.isArray(r3dNow._preStrikeGhosts)) {
            for (let gi = 0; gi < r3dNow._preStrikeGhosts.length; gi++) {
              const g = r3dNow._preStrikeGhosts[gi];
              if (!g) continue;
              const matchHold = (g.uid != null && preHoldEntries.some((e) => e.uid === g.uid)) || (g.x === pending.tx && g.y === pending.ty);
              if (matchHold) g.elapsed = g.impactMs;
            }
          }
          r3dNow?.invalidateAmbushOverlays?.();
          this._triggerTerrainCollapses(res?.terrainChanges);
          if (!use3dPip1) {
            if (attacker.typeId === 'apc' || attacker.typeId === 'ifv') {
              soundEngine.playExplosion(0.78, { pan: hitPan });
            } else if (attacker.typeId === 'tnk') {
              soundEngine.playExplosion(1.22, { pan: hitPan });
            } else {
              soundEngine.playExplosion(1.36, { pan: hitPan });
            }
          }
          if (inSquadCamShot && ((res?.damageDealt || res?.damage || 0) > 0 || (defenderBefore && !defenderBefore.alive))) {
            this.renderer?.spawnHitMarker?.(pending.tx, pending.ty, {
              killed: Boolean(res?.killed || (defenderBefore && !defenderBefore.alive)),
              weaponMode: 'mg',
              delayMs: 0,
              durationMs: 210
            });
          }
          const impactOnlyEvents = res.events.filter((ev) => ev && ev.type !== 'projectile' && ev.type !== 'explosion');
          if (impactOnlyEvents.length > 0) {
            this.renderer?.spawnCombatEvents(impactOnlyEvents, this.state.lang, {
              skipGenericProjectile: true,
              fixedImpactMs: 0,
              immediate: true,
              targetIsAir: isAirTarget,
              groundImpact: attacker.typeId === 'mor' || attacker.typeId === 'mortar'
                ? { x: pending.tx, y: pending.ty, contactY } : null
            });
          }
          for (let ri = 0; ri < deferredRankUpFns.length; ri++) {
            try { deferredRankUpFns[ri](); } catch {}
          }
          deferredRankUpFns.length = 0;
          this.ui?.updateHud(this.state, this.uiState);
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => {
              if (this._matchSession !== matchSessionAtShot || !this.state) return;
              this._recomputeHighlights();
              this._updateHoverContext();
            });
          } else {
            this._recomputeHighlights();
            this._updateHoverContext();
          }
        };
        syncedContactHandled = true;
        deferredContactHighlightRefresh = true;
        handledWeaponAudio = true;
        const fpvSpeedNow = this._autoBattle?.active ? (this._autoBattle.speed || 1) : (Number(this.uiState?.animSpeed) || 1);
        const fpvTileDistNow = Math.hypot(pending.tx - attacker.x, pending.ty - attacker.y);
        const isMortarStrikeNow = attacker.typeId === 'mor' || attacker.typeId === 'mortar';
        const resolvedFpvFlightMs = isFpvStrike
          ? computeFpvStrikeFlightMs(fpvTileDistNow, fpvSpeedNow)
          : undefined;
        const resolvedMortarFlightMs = isMortarStrikeNow
          ? computeMortarStrikeFlightMs(fpvTileDistNow, fpvSpeedNow)
          : undefined;
        const isGated3dArmorShot = Boolean(attacker.typeId === 'tnk' || attacker.typeId === 'apc' || attacker.typeId === 'ifv');
        let gatedArmorLaunchAudioFired = false;
        const onGatedArmorLaunch = (!use3dPip1 && isGated3dArmorShot)
          ? () => {
              if (gatedArmorLaunchAudioFired || this._matchSession !== matchSessionAtShot || !this.state) return;
              gatedArmorLaunchAudioFired = true;
              soundEngine.playShot(def?.warhead || 'he_area', sprite1, { pan: atkPan });
            }
          : undefined;
        // Readable 1.46..1.62 s 3D strike drone flight & 0.64..0.77 s 82-mm mortar arc (at 1x); scene projectile owns contact.
        combatTiming1 = this.renderer?.spawnCombatEvents(res.events, this.state.lang, {
          fpvFlightMs: resolvedFpvFlightMs,
          mortarFlightMs: resolvedMortarFlightMs,
          immediate: Boolean(inSquadCamShot || attacker.team === 'player'),
          targetIsAir: isAirTarget,
          onProjectileLaunch: onGatedArmorLaunch,
          onProjectileContact: onMortarContact,
          deferDamageToContact: true
        }) || combatTiming1;
        dedicatedImpactMs = Math.max(160, Math.round(combatTiming1.impactDelayMs || 520));
        if (flight) {
          // The scene projectile owns contact. The isolated optic can never apply damage.
          this._maybeTriggerDemo3dPip(attacker, defenderBefore?.typeId, pending.tx, pending.ty, res,
            defenderBefore, { syncedFlight: true, flight, durationSec: 2.5 });
        }
        lastImpactDelayMs = Math.max(lastImpactDelayMs, dedicatedImpactMs);
        this.renderer?.suppressAimLines?.(Math.max(520, dedicatedImpactMs + 220));
        if (!use3dPip1 && !onGatedArmorLaunch) {
          this.renderer?.scheduleMatchAudio?.(combatTiming1.preFireDelayMs || 0, () => {
            if (attacker.typeId === 'fpv' || attacker.typeId === 'fpv_fiber') {
              soundEngine.playFpvApproach?.({
                isFiber: def?.controlLink === 'fiber_optic',
                durationSec: Math.max(1.05, dedicatedImpactMs * 0.001),
                pan: atkPan
              });
            } else {
              soundEngine.playShot(def?.warhead || 'he_area', sprite1, { pan: atkPan });
            }
          });
        }
        // Idempotent safety fallback if tab backgrounded
        // Never race a GPU contact callback with a wall-clock timer on a slow frame.
        if (!res.events.some(ev=>ev.type==='projectile') || !combatTiming1.impactDelayMs) onMortarContact();
      }
      if (!syncedContactHandled) {
        if (inSquadCamShot && !res?.jammed && ((res?.damageDealt || res?.damage || 0) > 0 || (assaultProfile?.bonusDmg || 0) > 0 || (defenderBefore && !defenderBefore.alive))) {
          const hmDelay = dedicatedImpactMs != null ? dedicatedImpactMs : 95;
          this.renderer?.spawnHitMarker?.(pending.tx, pending.ty, {
            killed: Boolean(res?.killed || (defenderBefore && !defenderBefore.alive)),
            weaponMode: activeAssaultWeapon || (useDedicatedManpads ? 'rpg' : 'mg'),
            delayMs: hmDelay,
            durationMs: 210
          });
        }
        this._triggerTerrainCollapses(res?.terrainChanges);
      }
      if (!syncedContactHandled && res?.events?.length) {
        this._enrichDamageEvents(res.events, attacker, defenderBefore);
        const evsToSpawn = syncedFpvLaunched1
          ? res.events.filter((ev) => !(ev && ev.type === 'projectile' && (ev.spriteType === 'fpv' || ev.spriteType === 'fpv_fiber')))
          : res.events;
        const spawnOpts = dedicatedImpactMs != null
          ? { skipGenericProjectile: true, fixedImpactMs: dedicatedImpactMs, immediate: true, targetIsAir: isAirTarget }
          : { immediate: Boolean(inSquadCamShot || attacker.team === 'player'), targetIsAir: isAirTarget };
        combatTiming1 = this.renderer?.spawnCombatEvents(evsToSpawn, this.state.lang, spawnOpts) || combatTiming1;
        lastImpactDelayMs = Math.max(lastImpactDelayMs, dedicatedImpactMs != null ? dedicatedImpactMs : (combatTiming1.impactDelayMs || 0));
        this.renderer?.suppressAimLines?.(Math.max(420, lastImpactDelayMs + 140));
        // Stage 2.13d Node 2: Release pre-impact visual HP hold strictly at exact projectile impact frame for art/mrl/tnk/atg!
        if (isSyncedOrdnance3D && preHoldEntries.length > 0) {
          const relMs = Math.max(120, Math.round(combatTiming1.impactDelayMs || lastImpactDelayMs || 520));
          this.renderer?.scheduleMatchAudio?.(relMs, () => {
            if (this._matchSession !== matchSessionAtShot || !this.state) return;
            if (!this.uiState.spentAmbushUnitIds) this.uiState.spentAmbushUnitIds = new Set();
            for (let hi = 0; hi < preHoldEntries.length; hi++) {
              const he = preHoldEntries[hi];
              this.uiState?.visualHpOverrides?.delete?.(he.uid);
              if (he.team === 'enemy' && res?.ok && !res?.jammed) {
                this.uiState.spentAmbushUnitIds.add(he.uid);
              }
            }
            this.renderer?.renderer3d?.invalidateAmbushOverlays?.();
            this.ui?.invalidateHud6aCache?.();
            this.ui?.updateHud(this.state, this.uiState);
          });
        }
      }
      if (use3dPip1) {
        this._playDemo3dImpactAudio(def, res, hitPan, meta);
        if (res?.jammed) {
          this.renderer?.spawnEwJamBanner?.(pending.tx, pending.ty, this.state.lang);
        }
      } else {
        if (!handledWeaponAudio) {
          this.renderer?.scheduleMatchAudio?.(combatTiming1.preFireDelayMs || 0, () => {
            soundEngine.playShot(def?.warhead || 'small_arms', sprite1, { pan: atkPan });
          });
        }
        if (res?.events?.length) {
          if (!handledWeaponAudio && res.events.some((ev) => ev.type === 'explosion')) {
            this.renderer?.scheduleMatchAudio?.(combatTiming1.impactDelayMs || 0, () => {
              soundEngine.playExplosion(def?.aoe > 0 ? 1.4 : 1, { pan: hitPan });
            });
          }
          if (res.jammed) {
            soundEngine.playEwHum(hitPan);
            this.renderer?.spawnEwJamBanner?.(pending.tx, pending.ty, this.state.lang);
          }
        }
      }
      if (!res?.jammed && !isFpvStrike) {
        const anyKill = Boolean(res?.killed || (defenderBefore && !defenderBefore.alive) || (res?.events || []).some((e) => e && e.type === 'damage' && e.killed));
        const defTile = getTile(this.state, pending.tx, pending.ty);
        const isGarrisonTile = Boolean(
          defTile && (defTile.type === 'building' || defTile.type === 'urban_block' || defTile.type === 'ruins' || defTile.type === 'bunker')
        );
        const langNow = this.state.lang || this.ui?.lang || 'ru';
        if (res?.penetration) {
          const pen = res.penetration;
          const penLogKey = pen.kind === 'vehicle'
            ? 'log.ev.penetration_vehicle'
            : pen.kind === 'wreck'
              ? 'log.ev.penetration_wreck'
              : 'log.ev.penetration_barricade';
          this._pushCombatLog({
            x: pen.x,
            y: pen.y,
            kind: 'breach',
            key: penLogKey,
            params: { pct: pen.penaltyPct, x: pen.x, y: pen.y }
          });
        }
        if (res?.crossfire) {
          const cf = res.crossfire;
          this._pushCombatLog({
            x: pending.tx,
            y: pending.ty,
            kind: 'breach',
            key: cf.isFlankOnly ? 'log.ev.flank_hit' : 'log.ev.crossfire_hit',
            params: { pct: cf.bonusPct, x: pending.tx, y: pending.ty }
          });
        }
        const atkCs = this._formatUnitCallsign(attacker, langNow);
        let specialRadioFired = false;
        // Contextual Radio #1: last RPG or last Grenade remaining
        if (attacker.typeId === 'ass' && (activeAssaultWeapon === 'rpg' || activeAssaultWeapon === 'grenade')) {
          if (!this.uiState.assaultSpecialAmmo) this.uiState.assaultSpecialAmmo = new Map();
          let pool = this.uiState.assaultSpecialAmmo.get(attacker.uid);
          if (!pool) {
            pool = { grenade: 2, rpg: 2 };
            this.uiState.assaultSpecialAmmo.set(attacker.uid, pool);
          }
          if (activeAssaultWeapon === 'rpg') {
            pool.rpg = Math.max(0, (pool.rpg || 0) - 1);
            if (pool.rpg === 1) {
              this._emitStreetTacticalRadio('radio.last_rpg', { callsign: atkCs }, 2300, { pan: atkPan });
              specialRadioFired = true;
            }
          } else if (activeAssaultWeapon === 'grenade') {
            pool.grenade = Math.max(0, (pool.grenade || 0) - 1);
            if (pool.grenade === 1) {
              this._emitStreetTacticalRadio('radio.last_grenade', { callsign: atkCs }, 2300, { pan: atkPan });
              specialRadioFired = true;
            }
          }
        }
        // Contextual Radio #3, Sector Clear & Praise: defer until contact for synced Grenade / RPG-7 shots!
        const firePostImpactRadioAndPraise = () => {
          if (this._matchSession !== matchSessionAtShot || !this.state) return;
          if (anyKill && isGarrisonTile) {
            this._emitStreetTacticalRadio('radio.garrison_cleared', { callsign: atkCs }, 2300, { pan: hitPan });
            specialRadioFired = true;
          }
          if (anyKill) {
            const clearedNow = this._checkSectorClearRitual(attacker, { deferTextOnly: specialRadioFired });
      if (res?.killed || clearedNow) {
        soundEngine.playTacticalVoice?.('kill');
      }
            if (clearedNow && !specialRadioFired) specialRadioFired = true;
          }
          if (!specialRadioFired) {
            this._showPraise(anyKill ? 'praise.kill_great' : 'praise.hit_good', anyKill ? '★' : '◎');
          }
        };
        const postImpactWaitMs = dedicatedImpactMs || lastImpactDelayMs || 0;
        if (isSyncedOrdnance3D && postImpactWaitMs > 0) {
          this.renderer?.scheduleMatchAudio?.(postImpactWaitMs, firePostImpactRadioAndPraise);
        } else {
          firePostImpactRadioAndPraise();
        }
      }
      if (usedDemo3dPip) {
        this.ui.updateHud(this.state, this.uiState);
      }
    };

    // Stage 2.21b Node 1.1: NEVER emit `Перезарядка!` or `Контакт!` callouts for single-use FPV drones or dead units!
    const isExpendedOrDeadAttacker = Boolean(
      !attacker ||
      !attacker.alive ||
      (attacker.hp ?? 0) <= 0 ||
      attacker._expendedBySelfFpv ||
      attacker.typeId === 'fpv' ||
      attacker.typeId === 'fpv_fiber' ||
      attacker.typeId === 'uav'
    );
    if (attacker && attacker.team === 'player' && !isExpendedOrDeadAttacker) {
      this.renderer?.triggerUnitFeedback?.(attacker.uid, 'attack', { x: pending.tx, y: pending.ty });
      if (!isSyncedOrdnance3D) {
        this.renderer?.spawnSquadCallout?.(attacker.x, attacker.y, t(this.state?.lang || 'ru', 'callout.contact'), 'contact', 1400);
      }
    }
    const pipSpec1 = isSyncedOrdnance3D ? null : this._maybeTriggerPipCam(attacker, targetTypeId, pending.tx, pending.ty, res, defenderBefore, {
      onFire: use3dPip1
        ? () => {
            if (this._matchSession === matchSessionAtShot && this.state) {
              this._playDemo3dLaunchAudio(def, atkPan);
            }
          }
        : null,
      onImpact: deliverCombatImpact
    });
    const usedDemo3dPip = Boolean(pipSpec1?._usedDemo3dPip);
    if (usedDemo3dPip && (attacker.typeId === 'fpv' || attacker.typeId === 'fpv_fiber')) {
      const pipImpactMs = Math.max(1400, Math.round(((this._demo3dCtrl?.lastImpactSec || 2.85) * 1000)));
      syncedFpvLaunched1 = true;
      this.renderer?.renderer3d?.recordUnitFire(attacker.uid, attacker.x, attacker.y, pending.tx, pending.ty, {
        spriteType: attacker.typeId,
        warhead: def?.warhead,
        team: attacker.team,
        flightDurationMs: pipImpactMs,
        syncedWithPip: true
      });
    }
    const syncedGhostDelayMs = isSyncedOrdnance3D ? (vog ? 3000 : 1200) : undefined;
    this._triggerDuelOrSnapshot(attacker, preSnap, res, pending.tx, pending.ty, {
      handledByInWorldFpv: Boolean(pipSpec1?._usedInWorldFpv),
      preStrikeDelayMs: usedDemo3dPip ? 3200 : syncedGhostDelayMs,
      suppressExplosion: isSyncedOrdnance3D,
      suppressDuelCam: isSyncedOrdnance3D
    });
    if (areaSnaps.length > 0) {
      this._registerAreaPreStrikeGhosts(
        areaSnaps,
        res,
        usedDemo3dPip ? 3200 : (syncedGhostDelayMs || 580),
        { suppressExplosion: isSyncedOrdnance3D }
      );
    }

    if (!usedDemo3dPip) {
      if (use3dPip1) this._playDemo3dLaunchAudio(def, atkPan);
      deliverCombatImpact();
    }

    this.uiState.guideOnDemand = false;
    if (res?.urbanBreached && defenderBefore) {
      const aDef = getUnitType(attacker.typeId);
      const dDef = getUnitType(defenderBefore.typeId);
      const killedTarget = !defenderBefore.alive || (defenderBefore.hp || 0) <= 0;
      this._pushCombatLog({
        kind: 'breach',
        text: t(this.state.lang, killedTarget ? 'log.urban_breach_kill' : 'log.urban_breach', {
          attacker: t(this.state.lang, aDef?.nameKey || attacker.typeId),
          target: t(this.state.lang, dDef?.nameKey || defenderBefore.typeId),
          damage: res.damageDealt || 0
        })
      });
    }
    this._purgeDeadUnitSelectionAndHover();
    setActionMode(this.state, 'normal');
    this.uiState.hoverWeaponPreview = null;
    this.uiState.weaponExplicitSlot = null;
    this.uiState.weaponExplicitUid = null;
    // Always cleanly disarm grenade/rpg/knife sub-modes after throwing/firing or when AP reaches 0
    if (vog || infantryFrag || (attacker.typeId === 'ass' && (activeAssaultWeapon === 'grenade' || activeAssaultWeapon === 'knife' || (attacker.ap || 0) <= 0))) {
      this.uiState.assaultWeaponMode = 'mg';
    }
    this.uiState.weaponSelectActive = false;
    this.uiState.weaponExplicitUid = null;
    this.uiState.weaponExplicitSlot = null;
    this.uiState.hoverSmokeTiles = null;
    this.uiState.hoverEngPreview = null;
    this.uiState.hoverRpgBreach = null;
    this._checkBridgeheadOperationStage();
    if (deferredContactHighlightRefresh) {
      if (this.state?.highlights) {
        this.state.highlights.move = [];
        this.state.highlights.attack = [];
      }
      if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
    } else {
      this._recomputeHighlights();
      if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
      this._updateHoverContext();
      this.ui.updateHud(this.state, this.uiState);
    }
    if (!order && !inSquadCamShot && !this.isSquadCamActive() && attacker && attacker.alive && attacker.team === 'player') {
      if (lastImpactDelayMs > 180) {
        if (!this.isUnitExhaustedForTurn(attacker)) {
          this._scheduleCameraReturnToUnit(attacker.uid, lastImpactDelayMs + 720);
        }
      } else {
        this.panToUnitWithRadius(attacker, [], false, { forceCenter: true, manualOverrideHqLock: true });
      }
    }

    const vic = this._checkVictoryWithSectorCollapse(this.state);
    if (vic?.over || this.state.over) {
      if (
        this.renderer?.renderer3d?.isFpvCamActive?.() ||
        this.renderer?.isDuelCamActive?.() ||
        this._demo3dCtrl?.isActive?.()
      ) {
        // Let the player enjoy the live In-World 3D FPV / Action Duel / Demo-3D PiP payoff before showing Victory modal!
        this._pendingVictoryAfterFpv = true;
      } else {
        this._finishMatch();
      }
    } else {
      const postReadHoldMs = isFpvStrike
        ? computeFpvPostStrikeHoldMs(this._autoBattle?.active ? (this._autoBattle.speed || 1) : (Number(this.uiState?.animSpeed) || 1))
        : (inSquadCamShot ? 700 : 560);
      const nextDelayMs = lastImpactDelayMs > 0
        ? Math.max(postReadHoldMs, lastImpactDelayMs + postReadHoldMs)
        : postReadHoldMs;
      this._scheduleAutoNextSquad(attacker.uid, nextDelayMs, { afterAttack: true });
    }
  }

  cancelCombat() {
    if (this.state) this.state.pendingCombat = null;
    this.ui.hideCombatPreview();
  }

  _checkVictoryWithSectorCollapse(s = this.state) {
    if (!s) return { over: false, status: 'ongoing', winner: null, reason: null, winReasonKey: null };
    evaluateSectorCollapseVictory(s, damageTracker);
    return CombatSystem.checkVictory(s);
  }

  _handleGameOver() {
    this._finishMatch();
  }

  _processCombatAchievements(attacker, res) {
    if (!attacker || !res || !res.ok || attacker.team !== 'player' || this._demoMode || this.lastLaunchConfig?.directBattle) return;
    if (this.state?.scenario?.isTutorial || this.state?.scenario?.isPuzzle || this.state?.scenarioId === 'training_ground') return;
    const isFpv = ['fpv', 'fpv_fiber', 'bmb', 'aid'].includes(attacker.typeId);
    if (!isFpv) return;
    const evKills = (res.events || []).filter((e) => e && e.type === 'damage' && e.killed).length;
    const kills = Math.max(res.killed ? 1 : 0, evKills);
    if (kills > 0) {
      const out = recordFpvKills(kills);
      if (Array.isArray(out.newlyUnlocked)) {
        for (const def of out.newlyUnlocked) {
          this.ui?.showAchievementToast?.(def, this.state?.lang);
        }
      }
      this.ui?.refreshMetaWidgets?.();
    }
  }

  _processHqStrikeAchievements(mode, res) {
    if (!res || !res.ok || this._demoMode) return;
    if (mode !== 'hq_missile' && mode !== 'hq_artillery') return;
    if (this.state?.scenario?.isTutorial || this.state?.scenario?.isPuzzle || this.state?.scenarioId === 'training_ground') return;
    const evKills = (res.events || []).filter((e) => e && e.type === 'damage' && e.killed).length;
    const kills = Math.max(res.killed ? 1 : 0, evKills);
    if (kills > 0) {
      const out = recordHqStrikeKill(kills);
      if (Array.isArray(out.newlyUnlocked)) {
        for (const def of out.newlyUnlocked) {
          this.ui?.showAchievementToast?.(def, this.state?.lang);
        }
      }
      this.ui?.refreshMetaWidgets?.();
    }
  }

  resetVeteranRoster() {
    clearVeteranRoster();
    this.ui?.refreshMetaWidgets?.();
    return true;
  }

  _finishMatch() {
    if (this._autoBattleActive) this.stopAutoBattle();
    this._pendingVictoryAfterFpv = false;
    if (!this.state) return;
    this.ui.hideAllTransientOverlays?.();
    this._recordTurnSnapshot();
    soundEngine.stopCamAudio();
    evaluateSecondaryObjective(this.state);
    let earnedStars = 0;
    if (this.lastLaunchConfig?.directBattle) {
      return this.ui.showGameOver(this.state, { turnHistory: this._turnHistory, combatLog: this.uiState.combatLog, earnedStars });
    }
    if (this.state.winner === 'player') {
      soundEngine.playVictory();
      this.playTacticalRadio('bakhmut_victory');
      const rec = recordMissionVictory(this.state);
      this.profile = rec.profile;
      earnedStars = rec.stars;
      this.ui.setProgress?.(this.profile);
      if (!this._demoMode) {
        saveVeteranRosterFromVictory(this.state);
        const newlyUnlocked = evaluateVictoryAchievements(this.state);
        for (const def of newlyUnlocked) {
          this.ui?.showAchievementToast?.(def, this.state.lang);
        }
        this.ui?.refreshMetaWidgets?.();
      }
    } else {
      soundEngine.playDefeat();
    }
    this.ui.showGameOver(this.state, {
      turnHistory: this._turnHistory,
      combatLog: this.uiState.combatLog,
      unitBreachStats: this._unitBreachStats,
      earnedStars
    });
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

  /**
   * Perform friendly squad rotation (atomic swap) with smooth dual animations and SquadCam preservation.
   */
  swapAdjacentUnits(unitOrIdA, unitOrIdB, order = null) {
    const s = this.state;
    if (!s || s.over) return { ok: false, reason: 'invalid', reasonKey: 'swap.err_invalid' };
    const uA = typeof unitOrIdA === 'object' ? unitOrIdA : getUnitById(s, unitOrIdA);
    const uB = typeof unitOrIdB === 'object' ? unitOrIdB : getUnitById(s, unitOrIdB);
    const res = order ? AIController.applyTeamAction(s,'player',order)?.result : UnitManager.swapUnits(s, uA, uB);
    if (!res?.ok) return res;

    const lang = s.lang || 'ru';
    const defA = getUnitType(uA.typeId);
    const defB = getUnitType(uB.typeId);

    this._clearUndo('undo.blocked_intel');
    this.uiState.activeIntelContact = null;
    this.ui.hideIntelPopover();
    this.ui.hideClickFeedback?.();
    this._advanceOnboarding('moved');

    this.renderer?.triggerUnitFeedback?.(uA.uid, 'move', res.toA);
    this.renderer?.triggerUnitFeedback?.(uB.uid, 'move', res.toB);

    // Both marches use the same clock. Reversing the path also reverses its
    // normal, so the same lateral offset makes the units pass on opposite sides.
    const march = { isSwap: true, moveCamMode: 'hq', cinemaDemoActive: false };
    this.renderer?.startUnitMarch?.(uA, res.pathA, defA?.chassis || 'foot', s, march);
    this.renderer?.startUnitMarch?.(uB, res.pathB, defB?.chassis || 'foot', s, march);

    if (defA && (defA.chassis === 'tracked' || defA.chassis === 'wheeled')) {
      this.renderer?.recordTrackPath?.(res.pathA, defA.chassis);
    }
    if (defB && (defB.chassis === 'tracked' || defB.chassis === 'wheeled')) {
      this.renderer?.recordTrackPath?.(res.pathB, defB.chassis);
    }

    soundEngine.playUiClick();
    // Stage 2.23k Node 1: Do NOT spawn a lingering teal `⇄ РОТАЦИЯ` floating pill over rotated units
    // (dual shoulder-pass arc animation + SFX confirm the swap; prevents stale badge after rotation!).
    this.uiState.hoverSwapTarget = null;
    this.uiState.hoverSwapRefusal = null;

    // Keep unitA selected so squadCam (if active) glides smoothly with it without exiting or breaking
    if (s.selectedUnitId !== uA.uid) {
      setSelectedUnit(s, uA.uid);
    }
    this._recomputeHighlights();
    if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
    this._updateHoverContext();
    this.ui.updateHud(s, this.uiState);
    if (this.uiState.immersionCamMode) {
      this._syncImmersionCameraForContext({ silent: true });
    } else if (this.isSquadCamActive()) {
      this._evaluateSquadCamRadioDispatch();
    }
    return res;
  }

  _handleMapClick(x, y, screenX = null, screenY = null, opts = {}) {
    const s = this.state;
    if (!s || s.over || s.activeTeam !== 'player' || this.aiRunning) return;
    this._sanitizePlayerInputLocks();
    if (s.pendingCombat) {
      return;
    }
    const clickedUnitEarly = getUnitAt(s, x, y);
    if (this.renderer?.hasActiveAnimations()) {
      // NEVER let non-fatal lingering VFX animations block switching to an alive friendly squad!
      if (clickedUnitEarly && clickedUnitEarly.team === 'player' && clickedUnitEarly.alive) {
        this._sanitizePlayerInputLocks({ allowInterruptVfx: true });
      } else {
        return;
      }
    }

    const lang = s.lang;
    const mode = s.activeActionMode || 'normal';
    const su = getSelectedUnit(s);
    const clickedUnit = getUnitAt(s, x, y);
    this.uiState.inspectedUnitId = mode === 'normal' && clickedUnit?.typeId === 'ew' &&
      clickedUnit.team === 'enemy' && visibleToPlayer(s, clickedUnit) ? clickedUnit.uid : null;

    // 0. Assault Spotter Target Designation click handler
    if (this.uiState.spotterAimMode) {
      this.designateSpotterTarget(x, y);
      return;
    }

    // 1a. HQ Off-Map Ammo Drop (`hq_resupply`): click a highlighted friendly squad with spent ammo within 4-tile HQ zone
    if (mode === 'hq_resupply') {
      const lang = s.lang || 'ru';
      if (!this._isWithinHqResupplyZone(s, x, y)) {
        soundEngine.playAlert('warn');
        this.ui?.showClickFeedback?.(null, null, t(lang, 'hq.resupply_out_of_range'), '', 'warn', 2100);
        return;
      }
      if (clickedUnit && clickedUnit.alive && clickedUnit.team === 'player' && unitNeedsAmmoResupply(clickedUnit)) {
        const cam3dRes = this.renderer?.renderer3d?.camera || null;
        const keepResDist = cam3dRes ? cam3dRes.distance : null;
        const keepResGoalDist = cam3dRes ? cam3dRes.goalDistance : null;
        const keepResUserDist = cam3dRes ? cam3dRes.userCameraDistance : null;
        const keepResPitch = cam3dRes ? cam3dRes.pitch : null;
        const keepResGoalPitch = cam3dRes ? cam3dRes.goalPitch : null;
        const res = CombatSystem.executeHqSupport(s, 'player', 'hq_resupply', x, y);
        if (res?.ok) {
          this._cancelHqReturnTimer();
          this._cancelAutoCycleTimer();
          this._prevSelectedUnitIdBeforeHq = null;
          consumeHommHqOrder(s, 'hq_resupply');
          if (clickedUnit.typeId === 'ass' && this.uiState.assaultSpecialAmmo) {
            this.uiState.assaultSpecialAmmo.set(clickedUnit.uid, {
              grenade: clickedUnit.grenadeAmmo ?? 2,
              rpg: clickedUnit.rpgAmmo ?? 2
            });
          }
          soundEngine.playResupply?.();
          this.renderer?.spawnSquadCallout?.(x, y, t(lang, 'callout.hq_resupplied'), 'green', 1700);
          const csKey = getCallsignKeyForType(clickedUnit.typeId);
          const sameGroup = (s.units || [])
            .filter((pu) => pu && pu.alive && pu.team === 'player' && !getUnitType(pu.typeId)?.staticObj && getCallsignKeyForType(pu.typeId) === csKey)
            .sort((a, b) => (a.uid || 0) - (b.uid || 0));
          const csIdx1 = Math.max(1, sameGroup.findIndex((pu) => pu.uid === clickedUnit.uid) + 1);
          const csBase = t(lang, csKey);
          const csTag = sameGroup.length > 1 ? `${csBase}-${csIdx1}` : csBase;
          const uClass = t(lang, getUnitType(clickedUnit.typeId)?.nameKey || clickedUnit.typeId);
          const uName = `${csTag} (${uClass})`;
          this.ui?.showClickFeedback?.(null, null, t(lang, 'log.ev.hq_resupply', { unit: uName }), '', 'ok', 2200);
          this._pushCombatLog({ x, y, kind: 'heal', key: 'log.ev.hq_resupply', params: { unit: uName } });
          this.uiState.abilityZone = null;
          setActionMode(s, 'normal');
          this._recomputeHighlights();
          this._updateHoverContext();
          if (cam3dRes) {
            if (Number.isFinite(keepResDist)) cam3dRes.distance = keepResDist;
            if (Number.isFinite(keepResGoalDist)) cam3dRes.goalDistance = keepResGoalDist;
            cam3dRes.userCameraDistance = keepResUserDist;
            if (Number.isFinite(keepResPitch)) cam3dRes.pitch = keepResPitch;
            if (Number.isFinite(keepResGoalPitch)) cam3dRes.goalPitch = keepResGoalPitch;
            cam3dRes.velDist = 0;
            cam3dRes.velPitch = 0;
          }
          const prevSelBeforeResupplyMap = s.selectedUnitId;
          if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
          this.ui?.invalidateHud6aCache?.();
          this.ui.updateHud(s, this.uiState);
          this._scheduleAutoNextSquad(clickedUnit.uid, 240, {
            afterHqResupply: true,
            resuppliedUnitId: clickedUnit.uid,
            prevSelectedUnitId: prevSelBeforeResupplyMap
          });
          return;
        }
      }
      // Keep `hq_resupply` armed on a stray click (only second click on ПОДВОЗ, Esc, Cancel, or RMB cancels mode!)
      soundEngine.playAlert('warn');
      const hintMsg = clickedUnit && clickedUnit.alive && clickedUnit.team === 'player'
        ? t(lang, 'hq.resupply_full')
        : t(lang, 'cbar.prompt.hq_resupply');
      this.ui?.showClickFeedback?.(null, null, hintMsg, '', 'warn', 1900);
      return;
    }

    // 1. HQ Off-Map Support Modes
    if (mode === 'hq_satellite' || mode === 'hq_artillery' || mode === 'hq_missile') {
      // If player manually clicks their OWN friendly squad on the map while HQ targeting is armed
      // (and it's NOT the fogged Satellite target tile), drop HQ aim + stale advice and select that squad!
      const isTargetTile = Boolean(
        this.uiState.guideStep?.kind === mode &&
        this.uiState.guideStep?.toTile &&
        this.uiState.guideStep.toTile.x === x &&
        this.uiState.guideStep.toTile.y === y
      );
      if (clickedUnit && clickedUnit.team === 'player' && clickedUnit.alive && !isTargetTile) {
        setActionMode(s, 'normal');
        this.uiState.guideOnDemand = false;
        if (!s.scenario?.isTutorial) {
          this.uiState.guideEnabled = false;
          this.uiState.guideStep = null;
        }
        this.uiState.guideArc3D = null;
        this.uiState.trainingBeamTile = null;
        setSelectedUnit(s, clickedUnit.uid);
        if (clickedUnit.team === 'player') soundEngine.playTacticalVoice?.('select');
        soundEngine.playUiClick();
        this._recomputeHighlights();
        this._updateHoverContext();
        this.ui.updateHud(s, this.uiState);
        if (isBakhmutPolygonScenario(s)) {
          this._syncPolygonLabyrinthCamera({ silent: false });
        } else if (this.uiState.immersionCamMode) {
          this._syncImmersionCameraForContext({ silent: true });
        } else if (this.isSquadCamActive()) {
          this._evaluateSquadCamRadioDispatch();
        }
        return;
      }
      if (mode === 'hq_satellite' && s.scenarioId === 'bakhmut' && !s.scenario?.isTutorial && !this.uiState.onboarding?.active) {
        this.triggerSectorSatellitePulse(null, { x, y });
        return;
      }
      const hqAreaSnaps = mode === 'hq_artillery'
        ? this._capturePreStrikeArea(x, y, 1)
        : mode === 'hq_missile'
          ? this._capturePreStrikeArea(x, y, 0)
          : [];
      const beforeVisibleIds = this._getVisibleEnemyIds(s);
      const useHq3dPip = this._isMain3dPipEnabled() && this._isHqEligibleFor3dPip(mode);
      const beforeFogSnap = mode === 'hq_satellite' && useHq3dPip ? this._snapshotFogState(s) : null;
      const res = CombatSystem.executeHqSupport(s, 'player', mode, x, y);
      if (res?.ok) {
        consumeHommHqOrder(s, mode);
        this._processHqStrikeAchievements(mode, res);
        if (mode === 'hq_satellite' && this.uiState?.onboarding?.active && this.uiState.onboarding.step === 1) {
          this._advanceOnboarding('select_or_recon');
        } else {
          this._advanceOnboarding('attack_or_hq');
        }
        this.uiState.executingHqId = mode;
        const clearExecutingHq = (sessAtLaunch) => {
          if (this._matchSession !== sessAtLaunch || !this.state) return;
          if (this.uiState.executingHqId === mode) {
            this.uiState.executingHqId = null;
            if (mode === 'hq_satellite') {
              this.renderer?.clearReconWaveAnimations?.();
            }
            this.ui.updateHud(this.state, this.uiState);
          }
        };
        this._clearUndo('undo.blocked_intel');
        this.ui.hideClickFeedback?.();
        let deferredHqPip = false;
        if (mode === 'hq_satellite') {
          this._markTurnStep('recon');
          soundEngine.playSatelliteRadarScan({ pan: this._tilePan(x, y) });
          const afterFogSnap = beforeFogSnap ? this._snapshotFogState(s) : null;
          const satSession = this._matchSession;
          const satReturnUid = this._prevSelectedUnitIdBeforeHq ?? s.selectedUnitId ?? null;
          const satEndTurnSeq = this._endTurnReconLockSeq || 0;
          let satRevealed = false;
          const finishSatReveal = () => {
            if (
              satRevealed ||
              this._matchSession !== satSession ||
              !this.state ||
              this._endTurnInFlight ||
              this.state.activeTeam !== 'player' ||
              (this._endTurnReconLockSeq || 0) !== satEndTurnSeq
            ) return;
            satRevealed = true;
            revealSector(s);
            this.renderer?.renderer3d?.triggerSatelliteRevealWave?.(x, y, HQ_SUPPORT.hq_satellite?.radius || 4, 520);
            if (afterFogSnap) this._restoreFogState(this.state, afterFogSnap);
            // Synchronize radio status ("Спутниковый снимок принят") with the exact instant enemy positions reveal!
            this.playTacticalRadio('tact1_satellite');
            if (res.events?.length) {
              this._enrichDamageEvents(res.events, null, clickedUnit, {
                warhead: 'he_area',
                attackerSprite: 'sat'
              });
              this.renderer?.spawnCombatEvents(res.events, lang);
            }
            this._handleNewlyRevealedEnemies(beforeVisibleIds, null, { noCamera: true });
            this._recomputeHighlights();
            this.ui.updateHud(this.state, this.uiState);
            this._showPraise('praise.sat_good', '🛰');
          };
          const satTargets = beforeFogSnap
            ? this._collectDemo3dReconTargets(s, x, y, HQ_SUPPORT.hq_satellite?.radius || 4, res)
            : [];
          if (beforeFogSnap && afterFogSnap && useHq3dPip) {
            this._restoreFogState(s, beforeFogSnap);
            deferredHqPip = this._triggerDemo3dReconPip('sat_recon', {
              tx: x,
              ty: y,
              detectedTargets: satTargets,
              title: t(lang, 'demo3d.pip_rassvet_title'),
              onImpact: finishSatReveal,
              onFinish: () => {
                if (this._matchSession !== satSession || !this.state) return;
                finishSatReveal();
                clearExecutingHq(satSession);
                if (!this.state.over) {
                  this._focusNextActionableUnitAfterSatellite(satReturnUid);
                }
              }
            });
            if (!deferredHqPip) {
              finishSatReveal();
              setTimeout(() => {
                clearExecutingHq(satSession);
                if (this._matchSession === satSession && this.state && !this.state.over) {
                  this._focusNextActionableUnitAfterSatellite(satReturnUid);
                }
              }, 1150);
            }
          } else {
            this.playTacticalRadio('tact1_satellite');
            this._handleNewlyRevealedEnemies(beforeVisibleIds, null, { noCamera: true });
            setTimeout(() => {
              clearExecutingHq(satSession);
              if (this._matchSession === satSession && this.state && !this.state.over) {
                this._focusNextActionableUnitAfterSatellite(satReturnUid);
              }
            }, 1150);
          }
        }
        else if (res.intercepted) {
          this.uiState.executingHqId = null;
          soundEngine.playAlert('warn');
          this.renderer?.showTacticalAlert(t(lang, 'hq.airdef_intercept'), 'intercept', 3200);
        } else {
          this._recordTact2Suppression(x, y, mode === 'hq_artillery' ? 1 : 0);
          // Spotter Target Designation payoff for HQ Artillery (`hq_artillery`)
          let hqSpotBonus = 0;
          let hqSpotPos = null;
          if (mode === 'hq_artillery' && this.uiState.spotterTarget) {
            const st = this.uiState.spotterTarget;
            if (Math.max(Math.abs(st.x - x), Math.abs(st.y - y)) <= 1) {
              const hqSpotterUid = st.designatedByUid ?? null;
              hqSpotBonus = this._computeSpotterBonusDamage(HQ_SUPPORT.hq_artillery?.damage || 45);
              const spotVictim = (st.unitId != null ? getUnitById(s, st.unitId) : null) || getUnitAt(s, st.x, st.y);
              if (spotVictim && spotVictim.alive && spotVictim.team === 'enemy' && (spotVictim.hp || 0) > 0) {
                spotVictim.hp = Math.max(0, spotVictim.hp - hqSpotBonus);
                if (spotVictim.hp <= 0) {
                  spotVictim.alive = false;
                }
                hqSpotPos = { x: spotVictim.x, y: spotVictim.y };
              } else {
                hqSpotPos = { x: st.x, y: st.y };
              }
              this.uiState.spotterTarget = null;
              if (hqSpotterUid != null) {
                this.awardUnitXp(hqSpotterUid, 40, 'spotter_hq_hit');
              }
            }
          }
          // Stage 2.15b Node 1.2 + 2.16a Node 2.4: Lock camera focus on HQ strike epicenter through flight,
          // all 5 artillery bursts / missile detonation, and +650ms post-impact (`artyCameraSnapBackFramesDuringStrike === 0`),
          // then smoothly return Overview camera (preserving current zoom!) back to active squad with AP > 0!
          const prevSelUidForHq = this._prevSelectedUnitIdBeforeHq ?? s.selectedUnitId;
          this._cancelHqReturnTimer();
          this._cancelAutoCycleTimer();
          this.ui?.updateHoverWarning?.(0, 0, '');
          const hqNowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
          this._hqStrikeCamLock = { x, y, untilMs: hqNowMs + 5400 };
          this._ensureTileFramedForHqImpact(s, x, y);
          const hqPan = this._tilePan(x, y);
          const hqSession = this._matchSession;
          // Core resolves immediately. Keep each visible victim in the regular rig pass
          // until the first world-space contact, including survivors in adjacent rooms.
          // Unoccupied buildings have no victim HP entry to carry the hold.
          const terrainHold = res.terrainChanges?.some(change => change.degraded) ? {} : null;
          if (terrainHold) this.uiState.holdTerrain = terrainHold;
          const holds = this.uiState.visualHpOverrides ||= new Map();
          const victims = hqAreaSnaps.filter(snap => snap.wasVisible &&
            (getUnitById(s, snap.uid)?.hp ?? 0) < snap.hp);
          for (const snap of victims) {
            snap.hold = { hp: snap.hp, wasVisible: true, holdPreImpact: true, ewZone: snap.ewZone,
              holdTerrain: res.terrainChanges?.some(change => change.degraded) };
            holds.set(snap.uid, snap.hold);
          }
          const revealImpact = () => {
            if (this.uiState.holdTerrain === terrainHold) this.uiState.holdTerrain = null;
            for (const snap of victims) {
              if (holds.get(snap.uid) === snap.hold) holds.delete(snap.uid);
            }
            this._triggerTerrainCollapses(res?.terrainChanges);
            this._purgeDeadUnitSelectionAndHover();
            this.ui.invalidateHud6aCache?.();
            this.ui.updateHud(s, this.uiState);
          };
          const hqDefStub = mode === 'hq_artillery'
            ? { id: 'mrl', aoe: 1, warhead: 'he_area', spriteType: 'mrl' }
            : { id: 'crm', aoe: 0, warhead: 'he_area', spriteType: 'crm' };
          let hqImpactDone = false;
          const deliverHqStrikeImpact = (meta = null) => {
            if (hqImpactDone || this._matchSession !== hqSession || !this.state) return;
            hqImpactDone = true;
            const impNowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
            const firstDelayMs = deferredHqPip ? 0 : (mode === 'hq_artillery' ? 60 : 30);
            const salvoSpanMs = mode === 'hq_artillery' ? (firstDelayMs + 340 + 230) : (firstDelayMs + 1120);
            this._hqStrikeCamLock = { x, y, untilMs: impNowMs + salvoSpanMs + 650 };
            this._ensureTileFramedForHqImpact(this.state, x, y);
            this._scheduleHqReturnToPrevUnit(prevSelUidForHq, salvoSpanMs + 700, { allowDuringLockWait: true });
            this.renderer?.renderer3d?.openCombatCorridorCutaways?.(s, {
              toX: x,
              toY: y,
              flightMs: salvoSpanMs,
              isIndirectArc: true
            });
            // Stage 2.19a Node 2.2: Glide main Overview camera to HQ artillery / cruise missile strike epicenter
          if (!this.renderer?.renderer3d?.isSquadCamActive?.()) {
            this._focusOverviewOnTileOptical?.(this.state, x, y, false, 0.45, 0.08);
          }
          if (mode === 'hq_artillery') {
              const onFirstImpact = () => {
                if (this._matchSession !== hqSession || !this.state) return;
                revealImpact();
                if (res.events?.length) {
                  this._enrichDamageEvents(res.events, null, clickedUnit, { warhead: 'he_area', attackerSprite: 'mrl' });
                  this.renderer.spawnCombatEvents(res.events, lang, { hqArtillerySalvo: true, immediate: true, firstDelayMs: 0 });
                }
              };
              const salvoMeta = this.renderer?.triggerHqArtillerySalvo?.(x, y, { count: 3, firstDelayMs, onFirstImpact });
              const firstImpactMs = salvoMeta?.firstImpactMs ?? (firstDelayMs + 340);
              if (!salvoMeta) this.renderer?.scheduleMatchAudio?.(firstImpactMs, onFirstImpact);
              soundEngine.playHqArtillerySalvo({
                pan: hqPan,
                count: 3,
                firstImpactDelaySec: firstImpactMs * 0.001
              });
              if (hqSpotBonus > 0 && hqSpotPos) {
                this.renderer?.spawnFloatingText?.(
                  hqSpotPos.x,
                  hqSpotPos.y,
                  t(lang, 'target.spotter_tag', { bonus: hqSpotBonus }),
                  '#fb923c',
                  firstImpactMs + 40,
                  2200
                );
              }
              this.renderer?.scheduleMatchAudio?.(firstImpactMs, () => {
                if (this._matchSession === hqSession && this.state) {
                  this._showPraise('praise.hit_good', '◎');
                }
              });
            } else {
              let cmContactApplied = false;
              const onCruiseContact = () => {
                if (cmContactApplied || this._matchSession !== hqSession || !this.state) return;
                cmContactApplied = true;
                revealImpact();
                if (res.events?.length) {
                  this._enrichDamageEvents(res.events, null, clickedUnit, {
                    warhead: 'he_area',
                    attackerSprite: 'crm'
                  });
                  this.renderer?.spawnCombatEvents(res.events, lang, {
                    hqCruiseMissile: true,
                    skipGenericProjectile: true,
                    fixedImpactMs: 0,
                    immediate: true
                  });
                }
                soundEngine.playExplosion(1.65, { pan: hqPan });
                this._recomputeHighlights();
                this.ui.updateHud(this.state, this.uiState);
                this._showPraise('praise.hit_good', '◎');
              };
              const cmMeta = this.renderer?.triggerHqCruiseMissile?.(x, y, {
                team: 'player',
                firstDelayMs,
                flightDurationMs: 1120,
                onImpact: onCruiseContact
              });
              const cmImpactMs = cmMeta?.impactDelayMs ?? (firstDelayMs + 1120);
              if (!this.renderer?.renderer3d?.available) this.renderer?.scheduleMatchAudio?.(cmImpactMs, onCruiseContact);
            }
            if (useHq3dPip && mode !== 'hq_artillery' && mode !== 'hq_missile') {
              this._playDemo3dImpactAudio(hqDefStub, res, hqPan, meta);
            }
            this._recomputeHighlights();
            this.ui.updateHud(this.state, this.uiState);
          };
          // Stage 2.19a Node 2.2: Glide main Overview camera to HQ artillery / cruise missile strike epicenter
          if (!this.renderer?.renderer3d?.isSquadCamActive?.()) {
            this._focusOverviewOnTileOptical?.(this.state, x, y, false, 0.45, 0.08);
          }
          if (mode === 'hq_artillery') {
            this.playTacticalRadio('tact2_hq_arty', { team: 'player', targetUnit: clickedUnit, ttlMs: 1100 });
          } else {
            this.playTacticalRadio('tact2_hq_missile', { team: 'player', targetUnit: clickedUnit, ttlMs: 1100 });
          }
          if (useHq3dPip) {
            deferredHqPip = this._triggerDemo3dHqStrikePip(mode, x, y, res, clickedUnit, {
              onFire: () => {
                if (this._matchSession !== hqSession || !this.state) return;
                if (mode === 'hq_missile') {
                  soundEngine.playHqCruiseStrike({ pan: hqPan });
                } else {
                  soundEngine.playShot('he_area', 'mrl', { pan: hqPan });
                }
                const st = this._ensureDemo3dAudioStats();
                st.shotCount += 1;
                st.lastLaunchUnitId = hqDefStub.id;
                st.lastLaunchAudioKind = 'ordnance';
                this._publishDemo3dAudioStats();
              },
              onImpact: deliverHqStrikeImpact,
              onFinish: () => {
                clearExecutingHq(hqSession);
              }
            });
          }
          if (!deferredHqPip) {
            if (mode === 'hq_missile') {
              soundEngine.playHqCruiseStrike({ pan: hqPan });
            }
            deliverHqStrikeImpact();
            setTimeout(() => clearExecutingHq(hqSession), 1100);
          }
        }
        if (!deferredHqPip && mode === 'hq_satellite') {
          this._triggerTerrainCollapses(res?.terrainChanges);
          if (res.events?.length) {
            this._enrichDamageEvents(res.events, null, clickedUnit, {
              warhead: 'he_area',
              attackerSprite: 'sat'
            });
            this.renderer?.spawnCombatEvents(res.events, lang);
          }
        } else if (res.intercepted && res.events?.length) {
          this._enrichDamageEvents(res.events, null, clickedUnit, {
            warhead: 'he_area',
            attackerSprite: mode === 'hq_missile' ? 'crm' : 'mrl'
          });
          this.renderer?.spawnCombatEvents(res.events, lang);
        }
        this.uiState.activeIntelContact = null;
        this.ui.hideIntelPopover();
        this.uiState.guideOnDemand = false;
        this.uiState.trainingBeamTile = null;
        this.uiState.guideArc3D = null;
        if (!s.scenario?.isTutorial) {
          this.uiState.guideEnabled = false;
          this.uiState.guideStep = null;
        }
        setActionMode(s, 'normal');
        this._recomputeHighlights();
        this.ui.updateHud(s, this.uiState);
        if (!deferredHqPip) {
          if (mode === 'hq_satellite') this._showPraise('praise.sat_good', '🛰');
          else if (!res.intercepted && mode !== 'hq_artillery' && mode !== 'hq_missile') this._showPraise('praise.hit_good', '◎');
        }
        const vic = this._checkVictoryWithSectorCollapse(s);
        if (vic?.over || s.over) {
          if (this._demo3dCtrl?.isActive?.()) {
            this._pendingVictoryAfterFpv = true;
          } else {
            this._finishMatch();
          }
        } else {
          const returnUid = this._prevSelectedUnitIdBeforeHq ?? s.selectedUnitId ?? null;
          this._prevSelectedUnitIdBeforeHq = null;
          if (mode === 'hq_satellite') {
            if (!deferredHqPip) {
              this._focusNextActionableUnitAfterSatellite(returnUid);
            }
          }
          // Stage 2.15b Node 1.2: For `hq_artillery` and `hq_missile`, NEVER snap camera back to previous unit!
        }
      } else if (res?.reasonKey) {
        soundEngine.playAlert('warn');
        this.ui?.showClickFeedback?.(screenX, screenY, t(lang, res.reasonKey), '', 'warn', 2200);
      }
      return;
    }

    // 2. Unit Special Target Modes
    if ((!clickedUnit || clickedUnit.team === 'enemy') &&
        (mode === 'normal' || mode === 'fpv_launch' || mode === 'fire_mode') && this._rejectJammedRadio(su, x, y)) return;
    if (su && su.alive && mode !== 'normal') {
      if (mode === 'fpv_launch' || mode === 'fire_mode') {
        const isFpvSquad = su.typeId === 'fpv' || su.typeId === 'fpv_fiber';
        const fogged = s.fog?.player?.[y]?.[x] === 1;
        const targetEnemy =
          clickedUnit && clickedUnit.team === 'enemy' && clickedUnit.alive ? clickedUnit : null;
        const targetVisible = Boolean(
          targetEnemy && visibleToPlayer(s,targetEnemy)
        );
        const validHit = (s.highlights?.attack || []).find((tg) => tg.x === x && tg.y === y);

        // RC3.8: FPV squads (radio / fiber) with AP > 0 can ALWAYS click a reachable green/orange tile
        // to relocate even while fire mode is armed and an enemy is in range!
        if (isFpvSquad && !targetEnemy && !clickedUnit && getAvailableMoveAp(su) > 0) {
          let moveCandidate = (s.highlights?.move || []).find((m) => m.x === x && m.y === y);
          if (!moveCandidate) {
            const rawReach = MapEngine.getReachableTiles(s, su) || [];
            const { annotated } = annotateReachableMoves(s, su, rawReach, {
              smartHqAuto: this.uiState.smartHqAuto !== false
            });
            moveCandidate = annotated.find((m) => m.x === x && m.y === y);
            if (moveCandidate) {
              s.highlights.move = annotated;
            }
          }
          if (moveCandidate) {
            setActionMode(s, 'normal');
            // Fall through cleanly to Step 5 (Movement) below!
          } else {
            const rangeInfo = CombatSystem.getEffectiveAttackRange(s, su);
            if ((s.highlights?.attack?.length || 0) === 0) {
              soundEngine.playAlert('warn');
              this.ui?.showClickFeedback?.(
                screenX,
                screenY,
                t(lang, 'fpv.no_targets_in_range', { max: rangeInfo.maxRange }),
                '',
                'warn',
                1900
              );
            } else {
              this.cancelActionMode();
            }
            return;
          }
        } else if (targetEnemy && (validHit || targetVisible)) {
          const gateOpts1 = su.typeId === 'ass'
            ? { rejectJammed: false, weaponMode: this.uiState.assaultWeaponMode || 'mg' }
            : { rejectJammed: false };
          const gate = CombatSystem.canExecutePlayerAttack(s, su, x, y, gateOpts1);
          const preview = gate.preview;
          if (gate.valid && preview) {
            // Instant 1-click FPV launch — NO blocking "Combat Preview" modal!
            s.pendingCombat = {
              attackerId: su.uid,
              defenderId: targetEnemy.uid,
              tx: x,
              ty: y,
              preview
            };
            setActionMode(s, 'normal');
            soundEngine.playUiClick();
            const suDefFpv = getUnitType(su.typeId);
            const isRadioUavFpv = Boolean(
              (su.typeId === 'fpv' || su.typeId === 'uav' || su.typeId === 'rec') &&
              !su.fiberOptic && !su.ewImmune && suDefFpv?.controlLink === 'radio'
            );
            if (isRadioUavFpv && preview.jammed) {
              this.ui.showClickFeedback(screenX, screenY, t(lang, 'click.ew_warn_t'), t(lang, 'click.ew_warn_a'), 'danger');
            } else {
              this.ui.hideClickFeedback?.();
            }
            this.confirmCombat();
            return;
          } else if (gate.reasonKey) {
            soundEngine.playAlert('warn');
            this.ui?.showClickFeedback?.(screenX, screenY, t(lang, gate.reasonKey, gate.reasonParams || {}), '', 'warn', 1900);
            return;
          }
        } else if (!isFpvSquad && (validHit || targetVisible)) {
          const gateOpts2 = su.typeId === 'ass'
            ? { rejectJammed: false, weaponMode: this.uiState.assaultWeaponMode || 'mg' }
            : { rejectJammed: false };
          const gate = CombatSystem.canExecutePlayerAttack(s, su, x, y, gateOpts2);
          const preview = gate.preview;
          if (gate.valid && preview && targetEnemy) {
            s.pendingCombat = {
              attackerId: su.uid,
              defenderId: targetEnemy.uid,
              tx: x,
              ty: y,
              preview
            };
            setActionMode(s, 'normal');
            soundEngine.playUiClick();
            const suDefFpv = getUnitType(su.typeId);
            const isRadioUavFpv = Boolean(
              (su.typeId === 'fpv' || su.typeId === 'uav' || su.typeId === 'rec') &&
              !su.fiberOptic && !su.ewImmune && suDefFpv?.controlLink === 'radio'
            );
            if (isRadioUavFpv && preview.jammed) {
              this.ui.showClickFeedback(screenX, screenY, t(lang, 'click.ew_warn_t'), t(lang, 'click.ew_warn_a'), 'danger');
            } else {
              this.ui.hideClickFeedback?.();
            }
            this.confirmCombat();
            return;
          } else if (gate.reasonKey) {
            soundEngine.playAlert('warn');
            this.ui?.showClickFeedback?.(screenX, screenY, t(lang, gate.reasonKey, gate.reasonParams || {}), '', 'warn', 1900);
            return;
          }
        } else if (clickedUnit && clickedUnit.team === 'player' && clickedUnit.alive && clickedUnit.uid !== su.uid) {
          setActionMode(s, 'normal');
          // Fall through cleanly to Step 3 (Select Friendly Unit)
        } else {
          const rangeInfo = CombatSystem.getEffectiveAttackRange(s, su);
          if ((s.highlights?.attack?.length || 0) === 0) {
            soundEngine.playAlert('warn');
            this.ui?.showClickFeedback?.(
              screenX,
              screenY,
              t(lang, 'fpv.no_targets_in_range', { max: rangeInfo.maxRange }),
              '',
              'warn',
              1900
            );
          } else {
            this.cancelActionMode();
          }
          return;
        }
      }
      if (mode === 'smoke') {
        if ((su.ap || 0) <= 0 || (clickedUnit && clickedUnit.team === 'player' && clickedUnit.alive && clickedUnit.uid !== su.uid)) {
          setActionMode(s, 'normal');
          this.uiState.hoverSmokeTiles = null;
          if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
          // Fall through cleanly to Step 3 (Select Friendly Unit) or normal click!
        } else {
          const res = CombatSystem.executeSmoke(s, su, x, y);
          if (res?.ok) {
            this._clearUndo('undo.blocked_intel');
            this.ui.hideClickFeedback?.();
            soundEngine.playUiClick?.();
            this._presentSmoke(su, res);
            setActionMode(s, 'normal');
            this.uiState.hoverSmokeTiles = null;
            if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
            this._recomputeHighlights();
            this._updateHoverContext();
            this.ui.updateHud(s, this.uiState);
            this._scheduleAutoNextSquad(su.uid, 280, { afterAttack: true });
          } else {
            setActionMode(s, 'normal');
            this.uiState.hoverSmokeTiles = null;
            if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
            soundEngine.playAlert('warn');
            this.ui.showClickFeedback(screenX, screenY, t(lang, 'click.mode_invalid_t'), t(lang, 'click.mode_invalid_a'), 'warn');
            this._recomputeHighlights();
            this.ui.updateHud(s, this.uiState);
          }
          return;
        }
      }
      if (mode === 'flare') {
        setActionMode(s, 'normal');
        if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
      }
      if (mode === 'recon_scan') {
        const castRange = getReconCastRange(s, su);
        const dist = Math.abs(su.x - x) + Math.abs(su.y - y);
        if (dist > castRange) {
          soundEngine.playAlert('warn');
          this.ui.showClickFeedback(
            screenX,
            screenY,
            t(lang, 'click.recon_too_far_t', { need: dist - castRange }),
            t(lang, 'click.recon_too_far_a'),
            'warn'
          );
          return;
        }
        const beforeVisScan = this._getVisibleEnemyIds(s);
        const res = CombatSystem.executeRecon(s, su, x, y);
        if (res?.ok) {
          this._clearUndo('undo.blocked_intel');
          this.ui.hideClickFeedback?.();
          const suDef = getUnitType(su.typeId);
          soundEngine.playDrone(suDef?.controlLink === 'fiber_optic', this._tilePan(x, y));
          this.playTacticalRadio('tact1_recon');
          if (res.events?.length) this.renderer?.spawnCombatEvents(res.events, lang);
          if (res.jammed) {
            soundEngine.playEwHum();
            this.renderer?.spawnFloatingText(x, y, t(lang, 'hud.jammed'), '#ff6b6b');
          }
          const revealedN = res.jammed ? 0 : this._handleNewlyRevealedEnemies(beforeVisScan, { x: su.x, y: su.y });
          if (!res.jammed) {
            if (revealedN > 0) this._showPraise('praise.recon_found', '🔭');
            else this._showPraise('praise.recon_clear', '🛰');
          }
          setActionMode(s, 'normal');
          this.uiState.guideOnDemand = false;
          this._recomputeHighlights();
          this.ui.updateHud(s, this.uiState);
          if ((su.ap || 0) > 1e-6) {
            this._scheduleCameraReturnToUnit(su.uid, 750);
          } else {
            this._scheduleAutoNextSquad(su.uid, 350);
          }
        } else {
          soundEngine.playAlert('warn');
          this.ui.showClickFeedback(screenX, screenY, t(lang, 'click.mode_invalid_t'), t(lang, 'click.mode_invalid_a'), 'warn');
        }
        return;
      }
      if (mode === 'paratroop') {
        const res = UnitManager.deployParatrooper(s, su, x, y);
        if (res?.ok) {
          this._clearUndo('undo.blocked_intel');
          this.ui.hideClickFeedback?.();
          soundEngine.playDrone(false);
          setActionMode(s, 'normal');
          this._recomputeHighlights();
          this.ui.updateHud(s, this.uiState);
          this._showPraise('praise.move_good', '🪂');
          this._autoFrameSimpleCamera(false);
        } else {
          soundEngine.playAlert('warn');
          this.ui.showClickFeedback(screenX, screenY, t(lang, 'click.mode_invalid_t'), t(lang, 'click.mode_invalid_a'), 'warn');
        }
        return;
      }
      if (mode === 'embark') {
        let embarked = false;
        if (clickedUnit && clickedUnit.team === 'player') {
          const res = UnitManager.embarkUnit(s, su, clickedUnit);
          if (res?.ok) {
            embarked = true;
            this._clearUndo('undo.blocked_intel');
            this.ui.hideClickFeedback?.();
            soundEngine.playUiClick();
            setSelectedUnit(s, clickedUnit.uid);
        if (clickedUnit.team === 'player') soundEngine.playTacticalVoice?.('select');
            setActionMode(s, 'normal');
            this._recomputeHighlights();
            this.ui.updateHud(s, this.uiState);
            this._showPraise('praise.move_good', '🛡');
          }
        }
        if (!embarked) {
          soundEngine.playAlert('warn');
          this.ui.showClickFeedback(screenX, screenY, t(lang, 'click.mode_invalid_t'), t(lang, 'click.mode_invalid_a'), 'warn');
        }
        return;
      }
      if (mode === 'resupply') {
        let resupplied = false;
        if (clickedUnit && clickedUnit.team === 'player') {
          const areaRes = UnitManager.resupplyArea(s, su, { radius: 3 });
          if (areaRes?.ok && areaRes.targets?.length > 0) {
            resupplied = true;
            const restoredAmmoOrBat = (areaRes.totalAmmoRestored || 0) > 0 || (areaRes.totalBatteryRestored || 0) > 0;
            this._clearUndo('undo.blocked_intel');
            this.ui.hideClickFeedback?.();
            soundEngine.playSupply(this._tilePan(su.x, su.y));
            if (restoredAmmoOrBat) {
              this.playTacticalRadio('tact5_supply');
            }
            for (let ti = 0; ti < areaRes.targets.length; ti++) {
              const tg = areaRes.targets[ti];
              const tgAmmoBat = (tg.ammoRestored || 0) > 0 || (tg.batteryRestored || 0) > 0;
              if (tgAmmoBat) {
                this.renderer?.spawnSupplyArc?.(su.x, su.y, tg.x, tg.y, t(lang, 'rear.resupply_aoe_unit_float'), 850);
                this.renderer?.spawnCombatEvents([{ type: 'supply', x: tg.x, y: tg.y }], lang);
              } else if (Math.round(Number(tg.hpRestored) || 0) > 0) {
                this.renderer?.spawnFloatingText(tg.x, tg.y, `+${Math.round(Number(tg.hpRestored) || 0)} ${t(lang, 'hud6a.hp_unit')}`, '#4ade80', 0);
              }
              if (tg.woundedEvacuated) {
                this.renderer?.spawnFloatingText(tg.x, tg.y, t(lang, 'hud.evac_float'), '#4ade80', 120);
              }
            }
            if (areaRes.resuppliedCount >= 1) {
              this.renderer?.showTacticalAlert?.(
                t(lang, 'rear.resupply_aoe_toast', { n: areaRes.resuppliedCount }),
                'info',
                2400
              );
            }
            setActionMode(s, 'normal');
            this._recomputeHighlights();
            this.ui.updateHud(s, this.uiState);
            if (restoredAmmoOrBat) {
              this._showPraise('praise.supply_good', '📦');
            }
          }
        }
        if (!resupplied) {
          soundEngine.playAlert('warn');
          this.ui.showClickFeedback(screenX, screenY, t(lang, 'click.mode_invalid_t'), t(lang, 'click.mode_invalid_a'), 'warn');
        }
        return;
      }
      if (mode === 'field_stabilize') {
        const stRes = UnitManager.executeFieldStabilize(s, su, x, y);
        if (stRes?.ok) {
          this._clearUndo('undo.blocked_intel');
          this.ui.hideClickFeedback?.();
          soundEngine.playSupply(this._tilePan(x, y));
          this.renderer?.spawnSquadCallout?.(x, y, t(lang, 'callout.stabilized'), 'green', 1600);
          this._pushCombatLog({ x, y, kind: 'heal', key: 'log.ev.stabilized', params: { unit: t(lang, getUnitType(getUnitAt(s, x, y)?.typeId)?.nameKey || 'unit.inf.name') } });
          setActionMode(s, 'normal');
          this._recomputeHighlights();
          this._updateHoverContext();
          this.ui.updateHud(s, this.uiState);
        } else {
          soundEngine.playAlert('warn');
          this.ui.showClickFeedback(screenX, screenY, t(lang, 'click.mode_invalid_t'), t(lang, 'click.mode_invalid_a'), 'warn');
        }
        return;
      }
      if (mode.startsWith('engineer_') || mode === 'repair') {
        const res = UnitManager.executeEngineerAction(s, su, x, y, mode);
        if (res?.ok) {
          this._clearUndo('undo.blocked_intel');
          this.ui.hideClickFeedback?.();
          const engPan = this._tilePan(x, y);
          if (mode === 'engineer_mine' || mode === 'engineer_ap_mine' || mode === 'engineer_disarm') {
            soundEngine.playMineArm(engPan);
            if (mode === 'engineer_mine') this.playTacticalRadio('tact3_sapper_mine');
            if (mode === 'engineer_ap_mine') {
              if (this.renderer?.renderer3d) this.renderer.renderer3d._terrainSig = '';
              this.renderer?.spawnSquadCallout?.(x, y, t(lang, 'callout.ap_mine'), 'amber', 1500);
              this._pushCombatLog({ x, y, kind: 'breach', key: 'log.ev.ap_mine_laid', params: { x, y } });
            }
          } else if (mode === 'engineer_trench' || mode === 'engineer_bunker' || mode === 'engineer_fort') {
            soundEngine.playTrenchDig(engPan);
          } else {
            soundEngine.playSupply(engPan);
          }
          setActionMode(s, 'normal');
          this._recomputeHighlights();
          this._updateHoverContext();
          this.ui.updateHud(s, this.uiState);
          this._showPraise('praise.supply_good', '🛠');
          this._autoFrameSimpleCamera(false);
        } else {
          soundEngine.playAlert('warn');
          this.ui.showClickFeedback(screenX, screenY, t(lang, 'click.mode_invalid_t'), t(lang, 'click.mode_invalid_a'), 'warn');
        }
        return;
      }
    }

    // 2.9. FREE TURN — Direct 1-Click Special Ability on Support/Recon/Engineer units
    // (Allows Recon UAV clicking visible enemy [6,2] or fogged sector inside cyan scanner range,
    // Supply Truck clicking needy ally inside supply range, Sapper clicking adjacent mine/broken tank!)
    if (mode === 'normal' && su && su.alive && su.team === 'player') {
      if (clickedUnit?.uid === su.uid) return;
      if (clickedUnit && s.highlights?.swap?.some(m => m.unitId === clickedUnit.uid && m.x === x && m.y === y)) {
        if (this.swapAdjacentUnits(su, clickedUnit).ok) return;
      }
      const direct = resolveDirectAbilityClick(s, su, x, y, this.uiState.guideStep);
      const isClickingOtherLiveAlly = Boolean(
        clickedUnit &&
        clickedUnit.alive &&
        clickedUnit.team === 'player' &&
        clickedUnit.uid !== su.uid &&
        clickedUnit.typeId !== 'hq_bunker' &&
        !getUnitType(clickedUnit.typeId)?.staticObj
      );
      if (
        direct &&
        (!isClickingOtherLiveAlly || direct.action === 'resupply' || direct.action === 'repair')
      ) {
        if (direct.action === 'recon') {
          const beforeVis = this._getVisibleEnemyIds(s);
          const res = CombatSystem.executeRecon(s, su, x, y);
          if (res?.ok) {
            this._clearUndo('undo.blocked_intel');
            this.uiState.activeIntelContact = null;
            this.ui.hideIntelPopover();
            this.ui.hideClickFeedback?.();
            const suDef2 = getUnitType(su.typeId);
            soundEngine.playDrone(suDef2?.controlLink === 'fiber_optic', this._tilePan(x, y));
            this.playTacticalRadio('tact1_recon');
            if (res.events?.length) this.renderer?.spawnCombatEvents(res.events, lang);
            if (res.jammed) {
              soundEngine.playEwHum();
              this.renderer?.spawnFloatingText(x, y, t(lang, 'hud.jammed'), '#ff6b6b');
            }
            const revealedN = res.jammed ? 0 : this._handleNewlyRevealedEnemies(beforeVis, { x: su.x, y: su.y });
            if (!res.jammed) {
              if (revealedN > 0) this._showPraise('praise.recon_found', '🔭');
              else this._showPraise('praise.recon_clear', '🛰');
            }
            this.uiState.guideOnDemand = false;
            this._recomputeHighlights();
            this._updateHoverContext();
            this.ui.updateHud(s, this.uiState);
            if ((su.ap || 0) > 1e-6) {
              this._scheduleCameraReturnToUnit(su.uid, 750);
            } else {
              this._scheduleAutoNextSquad(su.uid, 450);
            }
            return;
          }
        } else if (direct.action === 'recon_out_of_range') {
          const targetAtClick = getUnitAt(s, x, y);
          if (targetAtClick && targetAtClick.alive && targetAtClick.team === 'enemy' && isUnarmedReconScout(su)) {
            if (this._handleReconDroneEnemyClick(su, targetAtClick, screenX, screenY)) return;
          }
          soundEngine.playAlert('warn');
          this.ui.showClickFeedback(
            screenX,
            screenY,
            t(lang, 'click.recon_too_far_t', { need: direct.need }),
            t(lang, 'click.recon_too_far_a'),
            'warn'
          );
          return;
        } else if (direct.action === 'resupply' && direct.targetUnit) {
          const areaRes = UnitManager.resupplyArea(s, su, { radius: 3 });
          if (areaRes?.ok && areaRes.targets?.length > 0) {
            const restoredAmmoOrBat = (areaRes.totalAmmoRestored || 0) > 0 || (areaRes.totalBatteryRestored || 0) > 0;
            this._clearUndo('undo.blocked_intel');
            this.ui.hideClickFeedback?.();
            soundEngine.playSupply(this._tilePan(su.x, su.y));
            if (restoredAmmoOrBat) {
              this.playTacticalRadio('tact5_supply');
            }
            for (let ti = 0; ti < areaRes.targets.length; ti++) {
              const tg = areaRes.targets[ti];
              const tgAmmoBat = (tg.ammoRestored || 0) > 0 || (tg.batteryRestored || 0) > 0;
              if (tgAmmoBat) {
                this.renderer?.spawnSupplyArc?.(su.x, su.y, tg.x, tg.y, t(lang, 'rear.resupply_aoe_unit_float'), 850);
                this.renderer?.spawnCombatEvents([{ type: 'supply', x: tg.x, y: tg.y }], lang);
              } else if (Math.round(Number(tg.hpRestored) || 0) > 0) {
                this.renderer?.spawnFloatingText(tg.x, tg.y, `+${Math.round(Number(tg.hpRestored) || 0)} ${t(lang, 'hud6a.hp_unit')}`, '#4ade80', 0);
              }
              if (tg.woundedEvacuated) {
                this.renderer?.spawnFloatingText(tg.x, tg.y, t(lang, 'hud.evac_float'), '#4ade80', 120);
              }
            }
            if (areaRes.resuppliedCount >= 1) {
              this.renderer?.showTacticalAlert?.(
                t(lang, 'rear.resupply_aoe_toast', { n: areaRes.resuppliedCount }),
                'info',
                2400
              );
            }
            this.uiState.guideOnDemand = false;
            this._recomputeHighlights();
            this._updateHoverContext();
            this.ui.updateHud(s, this.uiState);
            if (restoredAmmoOrBat) {
              this._showPraise('praise.supply_good', '📦');
            }
            this._scheduleAutoNextSquad(su.uid, 450);
            return;
          }
        } else if (direct.action === 'engineer_disarm' || direct.action === 'repair') {
          const res = UnitManager.executeEngineerAction(s, su, x, y, direct.action);
          if (res?.ok) {
            this._clearUndo('undo.blocked_intel');
            this.ui.hideClickFeedback?.();
            if (direct.action === 'engineer_disarm') {
              soundEngine.playMineArm(this._tilePan(x, y));
            } else {
              soundEngine.playSupply(this._tilePan(x, y));
            }
            this.uiState.guideOnDemand = false;
            this._recomputeHighlights();
            this._updateHoverContext();
            this.ui.updateHud(s, this.uiState);
            this._showPraise('praise.supply_good', '🛠');
            this._autoFrameSimpleCamera(false);
            this._scheduleAutoNextSquad(su.uid, 450);
            return;
          }
        }
      }
      // Also allow 1-click self-tap on selected EW unit to activate jammer dome when guided
      if (
        su.typeId === 'ew' &&
        x === su.x &&
        y === su.y &&
        !su.acted &&
        getAvailableCombatAp(su) >= GAME_CONSTANTS.EW_AP_COST &&
        this.uiState.guideStep?.kind === 'ew' &&
        this.uiState.guideStep?.unitId === su.uid
      ) {
        this.handleUnitActionButton('activate_ew');
        return;
      }
    }

    // 3. An ally outside the legal rotation set is still selectable.
    if (clickedUnit && clickedUnit.team === 'player' && clickedUnit.alive) {
      this.uiState.hoverSwapTarget = null;
      this.uiState.hoverSwapRefusal = null;
      this.uiState.activeIntelContact = null;
      this.ui.hideIntelPopover();
      this.ui.hideClickFeedback?.();
      if (
        this._tactState?.enabled &&
        (clickedUnit.typeId === 'rec' || clickedUnit.typeId === 'uav') &&
        !clickedUnit.acted &&
        (clickedUnit.ap || 0) >= 1
      ) {
        this._tactState.currentTact = 1;
        this._tactState.tact1Exited = false;
      } else if (
        this._tactState?.enabled &&
        clickedUnit.typeId !== 'supply_truck' &&
        !getUnitType(clickedUnit.typeId)?.staticObj
      ) {
        const jumpTact = getEffectiveUnitTact(clickedUnit, this._tactState.ambushWaitIds);
        if (this._tactState.currentTact === 1 && jumpTact !== 1) {
          this._tactState.tact1Exited = true;
        }
        if (jumpTact >= 1 && jumpTact <= 4) {
          this._tactState.currentTact = jumpTact;
        }
      }
      const isStrictOutOfTact = Boolean(
        this._isConveyor5Active(s) && !canUnitActInTact(s, clickedUnit, this._tactState)
      );
      const matchesGuideUnit = Boolean(this.uiState.guideStep && this.uiState.guideStep.unitId === clickedUnit.uid);
      if (mode !== 'normal') setActionMode(s, 'normal');
      if (!matchesGuideUnit) {
        this.uiState.guideOnDemand = false;
        if (!s.scenario?.isTutorial) {
          this.uiState.guideEnabled = false;
          this.uiState.guideStep = null;
        }
        this.uiState.guideArc3D = null;
        this.uiState.trainingBeamTile = null;
      }
      const isUavSelect = clickedUnit.typeId === 'fpv_fiber' || clickedUnit.typeId === 'fpv' || clickedUnit.typeId === 'rec' || clickedUnit.typeId === 'uav';
      soundEngine.playUiClick({ softUav: isUavSelect });
      this.selectUnitById(clickedUnit.uid, { forceCenter: true, fromGuide: matchesGuideUnit });
      if (!isStrictOutOfTact && s.scenario?.isTutorial) {
        const cDef = getUnitType(clickedUnit.typeId);
        if (this.uiState.beginnerMode && cDef?.staticObj) {
          this.ui.showClickFeedback(screenX, screenY, t(lang, 'click.static_t'), t(lang, 'click.static_a'), 'info');
        } else if (this.uiState.beginnerMode && !cDef?.staticObj && (clickedUnit.ap || 0) < 1) {
          this.ui.showClickFeedback(screenX, screenY, t(lang, 'click.no_ap_t'), t(lang, 'click.no_ap_a'), 'info');
        }
      }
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

    if (!su || !su.alive || su.team !== 'player') {
      soundEngine.playAlert('warn');
      this.ui.showClickFeedback(screenX, screenY, t(lang, 'click.no_unit_t'), t(lang, 'click.no_unit_a'), 'info');
      return;
    }
    // Strict Conveyor Guard: in human play, align tact to the selected ready combat squad instead of swallowing clicks!
    if (this._isConveyor5Active(s) && !canUnitActInTact(s, su, this._tactState)) {
      if (!this._autoBattle?.active && su.typeId !== 'supply_truck' && !getUnitType(su.typeId)?.staticObj && getAvailableMoveAp(su) > 0) {
        const alignTact = getEffectiveUnitTact(su, this._tactState?.ambushWaitIds);
        if (alignTact >= 1 && alignTact <= 4) {
          if (this._tactState.currentTact === 1 && alignTact !== 1) this._tactState.tact1Exited = true;
          this._tactState.currentTact = alignTact;
          if (!s.highlights?.attack?.length && !s.highlights?.move?.length) {
            this._recomputeHighlights();
          }
        }
      } else {
        const tactLead = this._getActionableSquadsForTact(s, this._tactState.currentTact)[0];
        if (tactLead) {
          this.selectUnitById(tactLead.uid, { fromTactSync: true });
        }
        return;
      }
    }
    const suDef = getUnitType(su.typeId);
    const fogged = s.fog?.player?.[y]?.[x] === 1;
    const targetEnemy =
      clickedUnit && clickedUnit.team === 'enemy' && clickedUnit.alive ? clickedUnit : null;
    const targetVisible = Boolean(
      targetEnemy && visibleToPlayer(s,targetEnemy)
    );

    // 3.9. Unarmed Recon Drone (`rec` / `uav`) clicking a visible enemy: NEVER show combat range error!
    if (targetEnemy && targetVisible && isUnarmedReconScout(su)) {
      if (this._handleReconDroneEnemyClick(su, targetEnemy, screenX, screenY)) return;
    }

    // 3.95. Explicit manual Knife / Fiber-Optic Cut (strictly ONLY fiber-optic cables / fiber FPV <= 1 tile;
    // useless against enemy infantry, vehicles, and obstacles!)
    if (this.uiState.assaultWeaponMode === 'knife' && (su.typeId === 'ass' || su.typeId === 'inf')) {
      const knifeRes = this.executeAssaultKnifeCut(su.uid, x, y);
      if (!knifeRes?.ok) {
        soundEngine.playAlert('warn');
        this.ui.showClickFeedback(
          screenX,
          screenY,
          t(lang, 'weapon_hint.knife_fiber_only_short'),
          t(lang, 'weapon_hint.knife_only_fpv_a'),
          'info'
        );
        this._recommendWeaponSlot(su.typeId === 'inf' ? 'btn-class-slot-inf_fire' : 'btn-ass-weapon-mg', 1500);
      }
      return;
    }

    // 3.96. Step 4: Explicit RPG Wall / Locked Compound Gate Breach (when RPG is armed on `ass` or using `atg`!)
    // Guard against duplicate/double-click auto-entry into a freshly breached tile during RPG rocket flight!
    if (
      this._lastWallBreachLock &&
      this._lastWallBreachLock.uid === su.uid &&
      this._lastWallBreachLock.x === x &&
      this._lastWallBreachLock.y === y &&
      Date.now() < this._lastWallBreachLock.untilMs
    ) {
      return;
    }
    const rpgBreachArmed = Boolean(
      !targetEnemy &&
      ((su.typeId === 'ass' && this.uiState.assaultWeaponMode === 'rpg') || su.typeId === 'atg')
    );
    if (rpgBreachArmed) {
      if (CombatSystem.canRpgBreachTile(s, su, x, y)) {
        this.executeRpgWallBreach(su.uid, x, y);
        return;
      }
      const clickTileChk = getTile(s, x, y);
      const isStructTile = Boolean(
        clickTileChk &&
        (clickTileChk.type === 'urban_block' || clickTileChk.type === 'building' || clickTileChk.type === 'barricade' || clickTileChk.hasBarricade)
      );
      if (isStructTile && su.typeId === 'ass' && this.uiState.assaultWeaponMode === 'rpg') {
        soundEngine.playAlert('warn');
        this.uiState.assaultWeaponMode = 'mg';
        this._recomputeHighlights();
        this._updateHoverContext();
        this.ui.updateHud(s, this.uiState);
        return;
      }
    }

    // 4. FREE TURN — Direct Attack on Enemy (or explicit plain-language refusal feedback!)
    const isFpvNormal = su.typeId === 'fpv' || su.typeId === 'fpv_fiber';
    const isIndirectUnitClick = Boolean(
      su.typeId === 'mor' || su.typeId === 'mortar' || su.typeId === 'art' || su.typeId === 'mrl' || suDef?.abilities?.includes('indirect')
    );
    const isExplicitMortarAimClick = Boolean(
      mode === 'fire_mode' ||
      (this.uiState.weaponExplicitUid === su.uid && this.uiState.weaponExplicitSlot === 'mg')
    );
    // Stage 2.16a Node 2.1: In normal mode without explicit `1 МИНОМЁТ` aim, empty street tiles are STRICTLY for movement (never ground-fire!)
    const suppressEmptyIndirectGroundFire = Boolean(
      isIndirectUnitClick &&
      mode === 'normal' &&
      !isExplicitMortarAimClick &&
      !targetEnemy
    );
    const isEmptyReachableForFpv = Boolean(
      isFpvNormal &&
      !targetEnemy &&
      getAvailableMoveAp(su) > 0 &&
      (s.highlights?.move || []).some((m) => m.x === x && m.y === y)
    );
    const validHit = (isEmptyReachableForFpv || suppressEmptyIndirectGroundFire)
      ? null
      : (s.highlights?.attack || []).find((tg) => tg.x === x && tg.y === y);
    if (validHit || targetVisible) {
      const clickWpnOpts = su.typeId === 'ass' ? { weaponMode: this.uiState.assaultWeaponMode || 'mg' } : null;
      const preview = CombatSystem.previewAttack(s, su, x, y, clickWpnOpts);
      if (preview && preview.valid) {
        const artBonus = computeArtifactAttackBonus(s, su, preview.expectedDamage || suDef?.damage || 24);
        if (artBonus > 0) {
          preview.expectedDamage = (preview.expectedDamage || 0) + artBonus;
          if (preview.minDamage != null) preview.minDamage += artBonus;
          if (preview.maxDamage != null) preview.maxDamage += artBonus;
          if (su.typeId === 'mor' && targetEnemy) {
            const tDefCap = getUnitType(targetEnemy.typeId);
            if (tDefCap && !tDefCap.staticObj) {
              const hardCap = (tDefCap.id === 'tnk' || (tDefCap.armor || 0) >= 2)
                ? Math.min(11, GAME_CONSTANTS.MORTAR_VS_TANK_MAX_DMG || 11)
                : ((tDefCap.id === 'apc' || tDefCap.id === 'ifv' || tDefCap.armor === 1)
                    ? (GAME_CONSTANTS.MORTAR_VS_APC_MAX_DMG || 25)
                    : null);
              if (hardCap != null) {
                preview.expectedDamage = Math.min(hardCap, preview.expectedDamage);
                if (preview.minDamage != null) preview.minDamage = Math.min(hardCap, preview.minDamage);
                if (preview.maxDamage != null) preview.maxDamage = Math.min(hardCap, preview.maxDamage);
              }
            }
          }
        }
        if (targetEnemy && targetVisible && validHit) {
          // Unobtrusive weapon-target compatibility check:
          // Enforce unified per-weapon AP cost (mg=2, grenade=2, rpg=3) so slot & combat never contradict!
          let postShotRecommendArmorRpg = false;
          if (su.typeId === 'ass') {
            const curWpn = this.uiState.assaultWeaponMode || 'mg';
            const wpnChk = canUnitUseWeaponSlot(s, su, curWpn);
            if (!wpnChk.ok) {
              soundEngine.playAlert('warn');
              this.uiState.assaultWeaponMode = 'mg';
              this.ui?.invalidateHud6aCache?.();
              this.ui.updateHud(s, this.uiState);
              this.ui.showClickFeedback(
                screenX,
                screenY,
                t(lang, 'click.no_ap_fire_t', { need: wpnChk.cost }),
                t(lang, 'click.no_ap_fire_a', { left: wpnChk.left }),
                'danger'
              );
              return;
            }
          }
          if (this.isSquadCamActive() && su.typeId === 'ass') {
            const curWpn = this.uiState.assaultWeaponMode || 'mg';
            const distTgt = Math.abs(su.x - x) + Math.abs(su.y - y);
            const tDefChk = getUnitType(targetEnemy.typeId);
            const isHeavyArmorTgt = Boolean(
              targetEnemy.typeId === 'tnk' || (tDefChk?.armor || 0) >= 2
            );
            if (curWpn === 'grenade' && distTgt > (GAME_CONSTANTS.ASSAULT_GRENADE_MAX_RANGE || 2)) {
              soundEngine.playAlert('warn');
              this.ui.showClickFeedback(
                screenX,
                screenY,
                t(lang, 'weapon_hint.grenade_oor_t'),
                t(lang, 'weapon_hint.grenade_oor_a'),
                'info'
              );
              this._recommendWeaponSlot(isHeavyArmorTgt ? 'btn-ass-weapon-rpg' : 'btn-ass-weapon-mg', 1500);
              return;
            }
            if (curWpn === 'mg' && isHeavyArmorTgt) {
              postShotRecommendArmorRpg = true;
            }
          }
          // Instant 1-click combat execution — NO blocking "Combat Preview" modal!
          s.pendingCombat = {
            attackerId: su.uid,
            defenderId: targetEnemy.uid,
            tx: x,
            ty: y,
            preview
          };
          soundEngine.playUiClick();
          const isRadioUavDirect = Boolean(
            (su.typeId === 'fpv' || su.typeId === 'uav' || su.typeId === 'rec') &&
            !su.fiberOptic && !su.ewImmune && suDef?.controlLink === 'radio'
          );
          if (isRadioUavDirect && preview.jammed) {
            this.ui.showClickFeedback(screenX, screenY, t(lang, 'click.ew_warn_t'), t(lang, 'click.ew_warn_a'), 'danger');
          } else {
            this.ui.hideClickFeedback?.();
          }
          this.confirmCombat();
          if (postShotRecommendArmorRpg) {
            this.ui.showClickFeedback(
              screenX,
              screenY,
              t(lang, 'weapon_hint.mg_vs_armor_t'),
              t(lang, 'weapon_hint.mg_vs_armor_a'),
              'info'
            );
            this._recommendWeaponSlot('btn-ass-weapon-rpg', 1500);
          }
          return;
        }
        if (validHit && (preview.destroysCover || suDef?.abilities?.includes('destroy_bridge') || validHit.targetId != null)) {
          // Stage 5.16b Node 2.2 & 3.2: Route assault (`ass`), armor, mortar & FPV drone attacks on buildings / cover / unspotted ambush tiles
          // through `confirmCombat()` so 3D contact-synced flight & detonation ALWAYS fire!
          if (
            su.typeId === 'mor' ||
            su.typeId === 'mortar' ||
            su.typeId === 'tnk' ||
            su.typeId === 'apc' ||
            su.typeId === 'ifv' ||
            su.typeId === 'fpv' ||
            su.typeId === 'fpv_fiber'
          ) {
            s.pendingCombat = {
              attackerId: su.uid,
              defenderId: targetEnemy?.uid ?? validHit.targetId ?? null,
              tx: x,
              ty: y,
              preview
            };
            soundEngine.playUiClick();
            this.ui.hideClickFeedback?.();
            this.confirmCombat();
            return;
          }
          if (su.typeId === 'ass') {
            const curWpn = this.uiState.assaultWeaponMode || 'mg';
            const wpnChk = canUnitUseWeaponSlot(s, su, curWpn);
            if (!wpnChk.ok) {
              soundEngine.playAlert('warn');
              this.uiState.assaultWeaponMode = 'mg';
              this.ui?.invalidateHud6aCache?.();
              this.ui.updateHud(s, this.uiState);
              this.ui.showClickFeedback(
                screenX,
                screenY,
                t(lang, 'click.no_ap_fire_t', { need: wpnChk.cost }),
                t(lang, 'click.no_ap_fire_a', { left: wpnChk.left }),
                'danger'
              );
              return;
            }
            const distTgt = Math.abs(su.x - x) + Math.abs(su.y - y);
            if (curWpn === 'grenade' && distTgt > (GAME_CONSTANTS.ASSAULT_GRENADE_MAX_RANGE || 2)) {
              soundEngine.playAlert('warn');
              this.ui.showClickFeedback(
                screenX,
                screenY,
                t(lang, 'weapon_hint.grenade_oor_t'),
                t(lang, 'weapon_hint.grenade_oor_a'),
                'info'
              );
              this._recommendWeaponSlot('btn-ass-weapon-mg', 1500);
              return;
            }
            s.pendingCombat = {
              attackerId: su.uid,
              defenderId: targetEnemy?.uid ?? validHit.targetId ?? null,
              tx: x,
              ty: y,
              preview
            };
            soundEngine.playUiClick();
            this.ui.hideClickFeedback?.();
            this.confirmCombat();
            return;
          }
          this._clearUndo('undo.blocked_intel');
          this.ui.hideClickFeedback?.();
          const isLongFlight2 = su.typeId === 'fpv' || su.typeId === 'fpv_fiber' || su.typeId === 'bmb';
          this._clearAimLinesForShot(isLongFlight2 ? 2600 : 720);
          const targetTypeId = targetEnemy?.typeId || 'for';
          const preSnap = this._capturePreStrikeTarget(targetEnemy, x, y);
          const areaSnaps = (suDef?.aoe || 0) > 0 ? this._capturePreStrikeArea(x, y, suDef.aoe) : [];
          const res = CombatSystem.resolveAttack(s, su, x, y);
          if (res?.ok) {
            this._focusImpactZoneAfterAttack(x, y);
            this.renderer?.renderer3d?.openCombatCutaways?.(s, su, x, y);
            this._advanceOnboarding('attack_or_hq');
            this._processCombatAchievements(su, res);
            this._markTurnStep('strike');
            if (!res.jammed && (this._tactState?.currentTact === 2 || getUnitBaseTact(su) === 2)) {
              this._recordTact2Suppression(x, y, suDef?.aoe || 0);
            }
          }
          const artBoost2 = applyArtifactAttackPostResolve(s, su, x, y, res);
          const use3dPip2 = this._isMain3dPipEnabled() && this._isUnitEligibleFor3dPip(su);
          const sprite2 = suDef?.spriteType || su.typeId;
          if (!use3dPip2 && suDef?.category === 'drone' && sprite2 !== 'fpv' && sprite2 !== 'fpv_fiber' && sprite2 !== 'bmb') {
            soundEngine.playDrone(suDef.controlLink === 'fiber_optic');
          }
          const sessionAtShot2 = this._matchSession;
          let impactDelivered2 = false;
          const deliverMapImpact2 = (meta = null) => {
            if (impactDelivered2 || this._matchSession !== sessionAtShot2 || !this.state) return;
            impactDelivered2 = true;
            if (targetEnemy && targetEnemy.team === 'enemy' && targetEnemy.uid != null && res?.ok && !res?.jammed) {
              if (!this.uiState.spentAmbushUnitIds) this.uiState.spentAmbushUnitIds = new Set();
              this.uiState.spentAmbushUnitIds.add(targetEnemy.uid);
              this.renderer?.renderer3d?.invalidateAmbushOverlays?.();
            }
            if (use3dPip2) {
              this._flushDemo3dPreStrikeGhosts();
            }
            if (artBoost2) {
              this.renderer?.spawnFloatingText(x, y, t(lang, 'pickup.atgm_boost_float', { dmg: artBoost2.bonusDmg }), '#fb7185', 90);
            }
            if (syncedFpvLaunched2) {
              this.renderer?.renderer3d?.finishSyncedFpvFlights?.(x, y);
            }
            this._triggerTerrainCollapses(res?.terrainChanges);
            let combatTiming2 = { preFireDelayMs: 0, impactDelayMs: 0 };
            if (res?.events?.length) {
              this._enrichDamageEvents(res.events, su, targetEnemy);
              const evsToSpawn2 = syncedFpvLaunched2
                ? res.events.filter((ev) => !(ev && ev.type === 'projectile' && (ev.spriteType === 'fpv' || ev.spriteType === 'fpv_fiber')))
                : res.events;
              combatTiming2 = this.renderer?.spawnCombatEvents(evsToSpawn2, lang) || combatTiming2;
              this.renderer?.suppressAimLines?.(Math.max(420, (combatTiming2.impactDelayMs || 0) + 140));
            }
            if (use3dPip2) {
              this._playDemo3dImpactAudio(suDef, res, this._tilePan(x, y), meta);
            } else {
              this.renderer?.scheduleMatchAudio?.(combatTiming2.preFireDelayMs || 0, () => {
                soundEngine.playShot(suDef.warhead, sprite2, { pan: this._tilePan(su.x, su.y) });
              });
              if (res?.jammed) {
                soundEngine.playEwHum();
              } else {
                this.renderer?.scheduleMatchAudio?.(combatTiming2.impactDelayMs || 0, () => {
                  soundEngine.playExplosion((suDef?.aoe || 0) > 0 ? 1.3 : 1.1, { pan: this._tilePan(x, y) });
                });
              }
            }
            this.ui.updateHud(this.state, this.uiState);
          };
          if (su && su.team === 'player') {
            this.renderer?.triggerUnitFeedback?.(su.uid, 'attack', { x, y });
          }
          let syncedFpvLaunched2 = false;
          const pipSpec2 = this._maybeTriggerPipCam(su, targetTypeId, x, y, res, targetEnemy, {
            onFire: use3dPip2
              ? () => {
                  if (this._matchSession === sessionAtShot2 && this.state) {
                    this._playDemo3dLaunchAudio(suDef, this._tilePan(su.x, su.y));
                  }
                }
              : null,
            onImpact: deliverMapImpact2
          });
          const usedDemo3d2 = Boolean(pipSpec2?._usedDemo3dPip);
          if (usedDemo3d2 && (su.typeId === 'fpv' || su.typeId === 'fpv_fiber')) {
            const pipImpactMs2 = Math.max(1400, Math.round(((this._demo3dCtrl?.lastImpactSec || 2.85) * 1000)));
            syncedFpvLaunched2 = true;
            this.renderer?.renderer3d?.recordUnitFire(su.uid, su.x, su.y, x, y, {
              spriteType: su.typeId,
              warhead: suDef?.warhead,
              team: su.team,
              flightDurationMs: pipImpactMs2,
              syncedWithPip: true
            });
          }
          this._triggerDuelOrSnapshot(su, preSnap, res, x, y, {
            handledByInWorldFpv: Boolean(pipSpec2?._usedInWorldFpv),
            preStrikeDelayMs: usedDemo3d2 ? 3200 : undefined
          });
          if (areaSnaps.length > 0) {
            this._registerAreaPreStrikeGhosts(areaSnaps, res, usedDemo3d2 ? 3200 : 580);
          }
          if (!usedDemo3d2) {
            if (use3dPip2) this._playDemo3dLaunchAudio(suDef, this._tilePan(su.x, su.y));
            deliverMapImpact2();
          }
          this.uiState.guideOnDemand = false;
          this.uiState.trainingBeamTile = null;
          setActionMode(s, 'normal');
          this._recomputeHighlights();
          this._updateHoverContext();
          this.ui.updateHud(s, this.uiState);
          const vic = this._checkVictoryWithSectorCollapse(s);
          if (vic?.over || s.over) {
            if (
              this.renderer?.renderer3d?.isFpvCamActive?.() ||
              this.renderer?.isDuelCamActive?.() ||
              this._demo3dCtrl?.isActive?.()
            ) {
              this._pendingVictoryAfterFpv = true;
            } else {
              this._finishMatch();
            }
          } else {
            this._scheduleAutoNextSquad(su.uid, 480, { afterAttack: true });
          }
          return;
        }
      } else if (targetEnemy && targetVisible) {
        this._explainInvalidAttack(su, suDef, targetEnemy, preview, x, y, screenX, screenY);
        return;
      }
    }

    // 4.5. Guard: When Assault Grenade is armed and player clicks an empty/non-enemy tile,
    // NEVER march/teleport the squad onto that tile — disarm grenade back to MG cleanly!
    if (
      !targetEnemy &&
      !validHit &&
      su.typeId === 'ass' &&
      this.uiState.assaultWeaponMode === 'grenade'
    ) {
      this.uiState.assaultWeaponMode = 'mg';
      this.uiState.weaponSelectActive = false;
    this.uiState.weaponExplicitUid = null;
    this.uiState.weaponExplicitSlot = null;
      setActionMode(s, 'normal');
      soundEngine.playUiClick();
      this._recomputeHighlights();
      this._updateHoverContext();
      this.ui.updateHud(s, this.uiState);
      return;
    }

    // 5. FREE TURN — Movement on any reachable tile (with Smart HQ 2nd-echelon click guard + safe Undo snapshot!)
    // RC4.4: Supply Truck is permanently autonomous — never accept manual movement clicks!
    const moveBudget = su.typeId === 'supply_truck' ? 0 : MapEngine.getRemainingMoveApBudget(su);
    const matchesMove = (m) => m.x === x && m.y === y && m.cost <= moveBudget + 1e-6;
    let reachable = moveBudget > 0 && s.highlights?.move?.find(matchesMove);
    if (!reachable && !clickedUnit && moveBudget > 0) {
      // A stale hover may require a fresh flood. Never synthesize a tile from unrestricted A*.
      this._refreshMovementHighlights(s, su);
      reachable = s.highlights.move.find(matchesMove);
    }
    if (reachable) {
      // Smart HQ [Auto] physical block for fragile 2nd-echelon units (Alt+Click intentionally overrides!)
      const echelonGuard = evaluateSecondEchelonMove(s, su, x, y, {
        smartHqAuto: this.uiState.smartHqAuto !== false,
        altOverride: Boolean(opts?.altKey)
      });
      if (echelonGuard.forbidden) {
        soundEngine.playAlert('warn');
        const reasonKey = echelonGuard.reason === 'too_close_to_fog'
          ? 'smart_hq.block_fog'
          : 'smart_hq.block_frontline';
        this.ui.showClickFeedback?.(
          screenX,
          screenY,
          t(lang, 'smart_hq.block_title'),
          t(lang, reasonKey),
          'warn'
        );
        return;
      }
      this._confirmedExposedEndTurn = false;
      this._clearAntiGrailConfirm();
      const beforeSnapshot = serializeState(s);
      const beforeHommSnap = exportHommHqSnapshot(s);
      const beforePickupsSnap = exportPickupsSnapshot(s);
      const beforeFogCount = this._countRevealedFog(s);
      const beforeVisibleIds = this._getVisibleEnemyIds(s).join(',');
      const beforeRuts = this.renderer?._trackMarks ? Array.from(this.renderer._trackMarks.entries()) : [];
      const startPos = { x: su.x, y: su.y };
      const rp = reachable.path;
      const isParadropJump = Array.isArray(rp) && rp.length === 2 &&
        (Math.abs(rp[1].x - rp[0].x) + Math.abs(rp[1].y - rp[0].y)) > 1;
      const moveRes = UnitManager.moveUnit(s, su, x, y, isParadropJump ? null : (rp || null));
      if (moveRes?.ok) {
        // Stage 2: Extinguish hover danger cones immediately upon committing a move!
        this.uiState.hoverIncomingFireFan = null;
        this.uiState.hoverOverwatchThreats = null;
    this.uiState.weaponSelectActive = false;
    this.uiState.weaponExplicitUid = null;
    this.uiState.weaponExplicitSlot = null;
        this.uiState.hoverReachableMove = false;
        this.uiState.hoverFireLine = null;
        this.uiState.hoveredEnemy = null;
        let marchRes = null;
        let revealedN = 0;
        let beforeVisibleList = [];
        try {
          this._advanceOnboarding('moved');
          // RC4.12: Non-blocking contact-zone heads-up for Mortar (NEVER prevents move!)
          if (echelonGuard.warning === 'contact_zone') {
            this.renderer?.spawnFloatingText?.(su.x, su.y, t(lang, 'mortar.contact_warn_float'), '#fbbf24', 80, 1900);
          }
          this._recordMoveOverwatchEvents(moveRes.overwatchEvents, su);
          this.ui.hideClickFeedback?.();
          if (su.typeId === 'rec' || su.typeId === 'uav') {
            this._markTurnStep('recon');
          } else if (su.typeId === 'supply_truck' || su.typeId === 'ew' || su.typeId === 'rer_station') {
            this._markTurnStep('supply');
          } else {
            const destTile = getTile(s, su.x, su.y);
            if (destTile && ['building', 'urban_block', 'ruins', 'trench', 'bunker', 'forest'].includes(destTile.type)) {
              this._markTurnStep('cover');
              this._maybePlayBuildingSecuredRadio(s, su, destTile);
              if (destTile.type === 'forest' && su.inForestStealth) {
                this.renderer?.spawnFloatingText?.(su.x, su.y, t(lang, 'pill.forest_stealth'), '#4ade80', 120, 1750);
              }
            }
          }
          const usedPath = Array.isArray(moveRes.path) && moveRes.path.length >= 2
            ? moveRes.path
            : Array.isArray(reachable.path) && reachable.path.length >= 2
              ? reachable.path
              : [startPos, { x: su.x, y: su.y }];
          const hasPickupOnPath = usedPath.some((pt) => Boolean(getPickupAt(s, pt.x, pt.y)));
          if (su && su.team === 'player') {
            this.renderer?.triggerUnitFeedback?.(su.uid, 'move', { x: su.x, y: su.y });
          }
          marchRes = this.renderer?.startUnitMarch(su, usedPath, suDef?.chassis || 'foot', s, {
            moveCamMode: this._cinemaDemo?.active ? (this.uiState.moveCamMode || 'mini_film') : 'hq',
            reverseGear: Boolean(moveRes.reverseGear || su.reverseGear),
            threatMap: this.uiState.threatMap,
            isPickupMove: hasPickupOnPath,
            cinemaDemoActive: Boolean(this._cinemaDemo?.active)
          });
          const pickedEvents = collectPickupsAlongPath(s, su, usedPath);
          if (pickedEvents.length > 0) {
            const arrivalDelay = Math.max(140, Math.round(((marchRes?.durationMs || 920) * 0.84)));
            for (const pEv of pickedEvents) {
              this.renderer?.renderer3d?.triggerPickupScene?.(pEv, arrivalDelay);
              const isArmorCache = pEv.pickup?.typeId === 'armor_trophy';
              const armorCopy = isArmorCache ? getArmorPickupCopyKeys(su) : null;
              this.renderer?.spawnFloatingText(
                pEv.x,
                pEv.y,
                t(lang, armorCopy?.descKey || pEv.def?.descKey || 'pickup.ammo_pallet.desc'),
                pEv.def?.colorHex || '#38bdf8',
                arrivalDelay + 120
              );
            }
            const leadEv = pickedEvents[pickedEvents.length - 1];
            const leadArmorCopy = leadEv?.pickup?.typeId === 'armor_trophy' ? getArmorPickupCopyKeys(su) : null;
            setTimeout(() => {
              soundEngine.playCrowbarCrateOpen();
              if (this.inGame && this.state === s) {
                this.speakRadioCustom('radio.callsign_platoon', leadArmorCopy?.radioKey || leadEv.def?.radioKey || 'radio.move_pickup');
              }
            }, arrivalDelay);
          } else if (marchRes?.trigger?.triggerCam && marchRes.trigger.radioLineKey) {
            this.speakRadioCustom(marchRes.trigger.radioCallsignKey, marchRes.trigger.radioLineKey);
          }
          if (suDef && (suDef.chassis === 'tracked' || suDef.chassis === 'wheeled')) {
            this.renderer?.recordTrackPath(usedPath, suDef.chassis);
          }
          soundEngine.playUiClick();
          if (moveRes.bogged) {
            soundEngine.playAlert('warn');
            this.renderer?.spawnCombatEvents([{ type: 'bog', x: su.x, y: su.y }], lang);
          }
          if (moveRes.mineTriggered) {
            soundEngine.playExplosion(1);
            const mineEvs = [{ type: 'mine', x: su.x, y: su.y, damage: moveRes.mineDamage, targetId: su.uid }];
            this._enrichDamageEvents(mineEvs, null, su, { warhead: 'he_area', attackerSprite: 'mor' });
            this.renderer?.spawnCombatEvents(mineEvs, lang);
          }
          if (moveRes.halted && moveRes.haltReasonKey) {
            const haltTxt = moveRes.ambushApZeroed
              ? t(lang, 'halt.ambush_no_ap')
              : t(lang, moveRes.haltReasonKey);
            this.renderer?.spawnMoveHaltBanner?.(su.x, su.y, haltTxt, moveRes.haltReason, 2500);
            if (moveRes.ambushApZeroed) {
              this.renderer?.spawnFloatingText?.(su.x, su.y, t(lang, 'halt.ambush_no_ap'), '#fbbf24', 80);
            }
            this._pushCombatLog({
              x: su.x,
              y: su.y,
              kind: moveRes.haltReason === 'mine_hit' ? 'kill' : 'breach',
              key: 'log.ev.move_halted',
              params: {
                unit: t(lang, suDef?.nameKey || su.typeId),
                reason: haltTxt,
                x: su.x,
                y: su.y
              },
              isTurningPoint: true
            });
            if (!this._demoMode) {
              this.speakRadioCustom('radio.callsign_platoon', `radio.halt.${moveRes.haltReason}`);
            }
          }
          if (moveRes.evacuated) {
            soundEngine.playSupply();
            this.renderer?.spawnFloatingText(su.x, su.y, t(lang, 'hud.evac_float'), '#4ade80', 0);
          }

          // Strict anti-cheat Undo check: allow Undo ONLY if ZERO new fog/enemies revealed and no mine/bog/evac!
          const afterFogCount = this._countRevealedFog(s);
          const afterVisibleIds = this._getVisibleEnemyIds(s).join(',');
          const intelOrCombatOccurred =
            pickedEvents.length > 0 ||
            afterFogCount > beforeFogCount ||
            afterVisibleIds !== beforeVisibleIds ||
            Boolean(moveRes.mineTriggered || moveRes.bogged || moveRes.evacuated);
          if (intelOrCombatOccurred) {
            this._clearUndo('undo.blocked_intel');
          } else {
            this._undoStep = {
              snapshot: beforeSnapshot,
              ruts: beforeRuts,
              unitId: su.uid,
              hommSnap: beforeHommSnap,
              pickupsSnap: beforePickupsSnap
            };
            this.uiState.canUndoStep = true;
            this.uiState.undoBlockedReason = 'undo.btn';
          }

          this.uiState.guideOnDemand = false;
          this._checkBridgeheadOperationStage();
          beforeVisibleList = beforeVisibleIds ? beforeVisibleIds.split(',').filter(Boolean).map(Number) : [];
          revealedN = this._handleNewlyRevealedEnemies(beforeVisibleList, { x: su.x, y: su.y });
          if (revealedN > 0) {
            this._showPraise('praise.recon_found', '◎');
          } else if (!(s.scenarioId === 'bakhmut_polygon' && this.isSquadCamActive())) {
            this._showPraise('praise.move_good', '◆');
          }
          // Stage 2.23m Node 2.3: Smooth live Overview spring follow of unit's interpolated visual position during march
          // (no freeze during step, no single-frame stop jerk, and immediate velocity-preserving glide to next squad if exhausted!)
          const r3dMoveFollow = this.renderer?.renderer3d;
          const suExhaustedAfterMove = Boolean(!su || !su.alive || this.isUnitExhaustedForTurn(su));
          if (!this._cinemaDemo?.active && !this.isSquadCamActive() && su && su.alive) {
            if (r3dMoveFollow?._ovSpring && s.scenarioId === 'bakhmut') {
              r3dMoveFollow.markOverviewManualPan(false);
              r3dMoveFollow._ovSpring.followUnitId = su.uid;
              if (!r3dMoveFollow._unitMarches?.has?.(su.uid) && !suExhaustedAfterMove) {
                this.panToUnitWithRadius(su, [], false, { forceCenter: true, manualOverrideHqLock: true });
              }
            } else if (!suExhaustedAfterMove) {
              this.panToUnitWithRadius(su, [], false, { forceCenter: true, manualOverrideHqLock: true });
            }
          }
          this._applyVeterancyUrbanStealth(s);
          if (this.isSquadCamActive() && !suDef?.staticObj) {
            if (suDef?.chassis === 'foot') {
              const destTile = s.grid?.[su.y]?.[su.x];
              const isGarrisonDest = Boolean(
                destTile && (destTile.type === 'building' || destTile.type === 'urban_block' || destTile.type === 'bunker')
              );
              const stepCount = Math.max(3, Math.min(4, (moveRes?.path?.length || 2) + 1));
              soundEngine.playSquadFootsteps(isGarrisonDest ? 'garrison' : 'street', this._tilePan(su.x, su.y), stepCount);
        soundEngine.playTacticalVoice?.('move');

              // Smoothly orient stormtrooper hull toward a newly discovered direct-LOS enemy upon arrival (zero SquadCam jerk!)
              if (revealedN > 0) {
                const losScanRadius = Math.max(6, (suDef?.vision || 4) + 2);
                let nearestThreat = null;
                let bestThreatDist = Infinity;
                const fogGrid = s.fog?.player;
                for (const eu of s.units || []) {
                  if (!eu || !eu.alive || eu.team === 'player' || eu.embarkedInId != null) continue;
                  if (beforeVisibleList.includes(eu.uid)) continue;
                  const vis = visibleToPlayer(s,eu);
                  if (!vis) continue;
                  const d = Math.hypot(eu.x - su.x, eu.y - su.y);
                  if (d > losScanRadius || d >= bestThreatDist) continue;
                  const direct = Math.max(Math.abs(eu.x - su.x), Math.abs(eu.y - su.y)) <= 1
                    || MapEngine.hasLos(s, su.x, su.y, eu.x, eu.y);
                  if (direct) {
                    bestThreatDist = d;
                    nearestThreat = eu;
                  }
                }
                if (nearestThreat) {
                  const threatYaw = Math.atan2(-(nearestThreat.y - su.y), nearestThreat.x - su.x);
                  this.renderer?.slewUnitFacingToward?.(su.uid, threatYaw, 280);
                  this.ui?.registerOffscreenThreatAlert?.(nearestThreat.x, nearestThreat.y, { kind: 'contact', ttlMs: 3800 });
                  // Restrained visual-audio focus micro-response on first direct-LOS enemy contact (0 banners, 0 anchor drift)
                  soundEngine.playContactFocusTick(this._tilePan(nearestThreat.x, nearestThreat.y), 'contact');
                  this.ui?.triggerSquadCamFocusPulse?.(220);
                }
              }
            }
            const ackDelay = Math.max(160, Math.round((marchRes?.durationMs || 420) * 0.85));
            this._triggerFswMoveArrivalAck(s, su, ackDelay);
          }
        } catch (movePostErr) {
          console.warn('[Move] Post-move presentation recovery:', movePostErr);
        } finally {
          // Guaranteed post-move unlock: highlights, HUD, camera sync & overlay sig ALWAYS refresh cleanly!
          setActionMode(s, 'normal');
          this._sanitizePlayerInputLocks();
          this._recomputeHighlights();
          this._updateHoverContext();
          this.ui?.invalidateHud6aCache?.();
          this.ui.updateHud(s, this.uiState);
          if (isBakhmutPolygonScenario(s)) {
            this._syncPolygonLabyrinthCamera({ silent: false, preserveActiveSquadCam: true });
          } else if (this.uiState.immersionCamMode) {
            this._syncImmersionCameraForContext({ silent: true });
          } else if (this.isSquadCamActive()) {
            this.renderer?.renderer3d?.ensureSquadCamInwardOnTileChange?.(s, su, this.uiState);
            this._evaluateSquadCamRadioDispatch();
          } else if (s.scenarioId === 'bakhmut' && su && su.alive) {
            const r3dFin = this.renderer?.renderer3d;
            const suExhFin = this.isUnitExhaustedForTurn(su);
            if (r3dFin?._ovSpring && r3dFin._unitMarches?.has?.(su.uid)) {
              r3dFin.markOverviewManualPan(false);
              r3dFin._ovSpring.followUnitId = su.uid;
            } else if (!suExhFin) {
              this.panToUnitWithRadius(su, [], false, { forceCenter: true, manualOverrideHqLock: true });
            }
          }
          if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
        }
        const vic = this._checkVictoryWithSectorCollapse(s);
        if (vic?.over || s.over) this._finishMatch();
        else {
          const ambushIntercepted = Boolean(
            moveRes?.haltReason === 'ambush' ||
            moveRes?.ambushTriggered ||
            moveRes?.overwatchTriggered ||
            moveRes?.mineTriggered
          );
          if (!ambushIntercepted) {
            const fastExhSwitch = Boolean(su && su.alive && this.isUnitExhaustedForTurn(su));
            this._scheduleAutoNextSquad(su.uid, fastExhSwitch ? 40 : 240, { afterMove: true });
          }
        }
        return;
      }
    }

    // 6. FREE TURN — Recon UAV clicking fogged/distant sector launches recon pass directly
    const ab = suDef?.abilities || [];
    if ((ab.includes('recon_drone') || ab.includes('global_recon')) && !su.acted && getAvailableCombatAp(su) >= GAME_CONSTANTS.RECON_AP_COST) {
      const beforeVis = this._getVisibleEnemyIds(s);
      const res = CombatSystem.executeRecon(s, su, x, y);
      if (res?.ok) {
        this._clearUndo('undo.blocked_intel');
        this.ui.hideClickFeedback?.();
        soundEngine.playDrone(suDef?.controlLink === 'fiber_optic');
        if (res.events?.length) this.renderer?.spawnCombatEvents(res.events, lang);
        if (res.jammed) {
          soundEngine.playEwHum();
          this.renderer?.spawnFloatingText(x, y, t(lang, 'hud.jammed'), '#ff6b6b');
        }
        const revealedN = res.jammed ? 0 : this._handleNewlyRevealedEnemies(beforeVis, { x: su.x, y: su.y });
        if (!res.jammed) {
          if (revealedN > 0) this._showPraise('praise.recon_found', '🔭');
          else this._showPraise('praise.recon_clear', '🛰');
        }
        this._recomputeHighlights();
        this.ui.updateHud(s, this.uiState);
        if ((su.ap || 0) > 1e-6) {
          this._scheduleCameraReturnToUnit(su.uid, 750);
        } else {
          this._scheduleAutoNextSquad(su.uid, 450);
        }
        return;
      }
    }

    // 7. FREE TURN — Indirect AOE ground fire on spotted/RER/destructible tile
    if ((suDef?.aoe || 0) > 0) {
      const preview = CombatSystem.previewAttack(s, su, x, y);
      if (preview && preview.valid) {
        this._clearUndo('undo.blocked_intel');
        this.ui.hideClickFeedback?.();
        const preSnap = this._capturePreStrikeTarget(clickedUnit, x, y);
        const res = CombatSystem.resolveAttack(s, su, x, y);
        if (res?.ok) {
          this._focusImpactZoneAfterAttack(x, y);
          this.renderer?.renderer3d?.openCombatCutaways?.(s, su, x, y, {
            isIndirectArc: true
          });
        }
        const use3dPip3 = this._isMain3dPipEnabled() && this._isUnitEligibleFor3dPip(su);
        if (!use3dPip3) {
          soundEngine.playShot(suDef.warhead, suDef.spriteType);
        }
        const sessionAtShot3 = this._matchSession;
        let impactDelivered3 = false;
        const deliverMapImpact3 = (meta = null) => {
          if (impactDelivered3 || this._matchSession !== sessionAtShot3 || !this.state) return;
          impactDelivered3 = true;
          if (res?.ok && !res?.jammed) {
            if (!this.uiState.spentAmbushUnitIds) this.uiState.spentAmbushUnitIds = new Set();
            const rAoe = Math.max(0, suDef?.aoe || 0);
            for (const eu of this.state.units || []) {
              if (eu && eu.team === 'enemy' && eu.uid != null && Math.max(Math.abs(eu.x - x), Math.abs(eu.y - y)) <= rAoe) {
                this.uiState.spentAmbushUnitIds.add(eu.uid);
              }
            }
            this.renderer?.renderer3d?.invalidateAmbushOverlays?.();
          }
          if (use3dPip3) {
            this._flushDemo3dPreStrikeGhosts();
            this._playDemo3dImpactAudio(suDef, res, this._tilePan(x, y), meta);
          } else {
            soundEngine.playExplosion(1.3);
          }
          this._triggerTerrainCollapses(res?.terrainChanges);
          if (res?.events?.length) {
            this._enrichDamageEvents(res.events, su, clickedUnit);
            this.renderer?.spawnCombatEvents(res.events, lang);
          }
          this._showPraise('praise.hit_good', '◎');
          this.ui.updateHud(this.state, this.uiState);
        };
        const pipSpec3 = this._maybeTriggerPipCam(su, clickedUnit?.typeId || 'inf', x, y, res, clickedUnit, {
          onFire: use3dPip3
            ? () => {
                if (this._matchSession === sessionAtShot3 && this.state) {
                  this._playDemo3dLaunchAudio(suDef, this._tilePan(su.x, su.y));
                }
              }
            : null,
          onImpact: deliverMapImpact3
        });
        const usedDemo3d3 = Boolean(pipSpec3?._usedDemo3dPip);
        this._triggerDuelOrSnapshot(su, preSnap, res, x, y, {
          handledByInWorldFpv: Boolean(pipSpec3?._usedInWorldFpv),
          preStrikeDelayMs: usedDemo3d3 ? 3200 : undefined
        });
        if (!usedDemo3d3) {
          if (use3dPip3) this._playDemo3dLaunchAudio(suDef, this._tilePan(su.x, su.y));
          deliverMapImpact3();
        }
        this._recomputeHighlights();
        this._updateHoverContext();
        this.ui.updateHud(s, this.uiState);
        if (isBakhmutPolygonScenario(s)) {
          this._syncPolygonLabyrinthCamera({ silent: false });
        } else if (this.uiState.immersionCamMode) {
          this._syncImmersionCameraForContext({ silent: true });
        } else if (this.isSquadCamActive()) {
          this._evaluateSquadCamRadioDispatch();
        }
        const vic = this._checkVictoryWithSectorCollapse(s);
        if (vic?.over || s.over) {
          if (
            this.renderer?.renderer3d?.isFpvCamActive?.() ||
            this.renderer?.isDuelCamActive?.() ||
            this._demo3dCtrl?.isActive?.()
          ) {
            this._pendingVictoryAfterFpv = true;
          } else {
            this._finishMatch();
          }
        } else {
          this._scheduleAutoNextSquad(su.uid, 480, { afterAttack: true });
        }
        return;
      }
    }

    // 8. ZERO-SILENT-CLICK GUARANTEE: Explain why this click couldn't execute + concrete advice!
    this._explainInvalidMoveOrTerrain(su, suDef, x, y, fogged, screenX, screenY);
  }

  _handleReconDroneEnemyClick(su, targetEnemy, screenX, screenY) {
    const s = this.state;
    if (!s || !su || !targetEnemy || !isUnarmedReconScout(su)) return false;
    const lang = s.lang || 'ru';
    const decision = resolveReconDroneEnemyClick(s, su, targetEnemy);
    if (!decision) return false;

    if (decision.kind === 'already_illuminated') {
      soundEngine.playRadioClick();
      this.renderer?.spawnFloatingText?.(targetEnemy.x, targetEnemy.y, '+20% 👁', '#22d3ee', 0);
      this.ui.showClickFeedback(
        screenX,
        screenY,
        t(lang, 'recon.already_illuminated_t'),
        t(lang, 'recon.already_illuminated_a'),
        'info'
      );
      return true;
    }

    if (decision.kind === 'fly_to_illuminate' && decision.tile) {
      const startPos = { x: su.x, y: su.y };
      const beforeVis = this._getVisibleEnemyIds(s);
      const moveRes = UnitManager.moveUnit(s, su, decision.tile.x, decision.tile.y, decision.tile.path || null);
      if (moveRes?.ok) {
        this._recordMoveOverwatchEvents(moveRes.overwatchEvents, su);
        this._clearUndo('undo.blocked_intel');
        this.ui.hideClickFeedback?.();
        const usedPath = Array.isArray(moveRes.path) && moveRes.path.length >= 2
          ? moveRes.path
          : [startPos, { x: su.x, y: su.y }];
        const suDef = getUnitType(su.typeId);
        this.renderer?.startUnitMarch?.(su, usedPath, suDef?.chassis || 'air_low', s, {
          moveCamMode: 'hq',
          cinemaDemoActive: Boolean(this._cinemaDemo?.active)
        });
        soundEngine.playDrone(suDef?.controlLink === 'fiber_optic');
        this._markTurnStep('recon');
        this._recomputeHighlights();
        this._updateHoverContext();
        this.ui.updateHud(s, this.uiState);
        if (isBakhmutPolygonScenario(s)) {
          this._syncPolygonLabyrinthCamera({ silent: false });
        } else if (this.uiState.immersionCamMode) {
          this._syncImmersionCameraForContext({ silent: true });
        } else if (this.isSquadCamActive()) {
          this._evaluateSquadCamRadioDispatch();
        }
        const revealedN = this._handleNewlyRevealedEnemies(beforeVis, { x: su.x, y: su.y });
        if (revealedN > 0) {
          this._showPraise('praise.recon_found', '🔭');
        } else {
          this.ui.showClickFeedback(
            screenX,
            screenY,
            t(lang, 'recon.fly_illuminate_t'),
            t(lang, 'recon.fly_illuminate_a'),
            'ok'
          );
        }
        this._scheduleAutoNextSquad(su.uid, revealedN > 0 ? 1150 : 450);
        return true;
      }
    }

    soundEngine.playUiClick();
    this.ui.showClickFeedback(
      screenX,
      screenY,
      t(lang, 'recon.cannot_reach_illum_t'),
      t(lang, 'recon.cannot_reach_illum_a'),
      'info'
    );
    return true;
  }

  _explainInvalidAttack(su, suDef, targetEnemy, preview, x, y, screenX, screenY) {
    // Hard guard: unarmed Recon UAV (`rec` / `uav`) NEVER receives a combat attack-range error!
    if (isUnarmedReconScout(su)) {
      if (targetEnemy && this._handleReconDroneEnemyClick(su, targetEnemy, screenX, screenY)) return;
      return;
    }
    const s = this.state;
    const lang = s.lang;
    let hasHoldPreImpactNow = false;
    if (this.uiState?.visualHpOverrides && this.uiState.visualHpOverrides.size > 0) {
      this.uiState.visualHpOverrides.forEach((ov) => {
        if (ov && ov.holdPreImpact) hasHoldPreImpactNow = true;
      });
    }
    const hasOutgoingFlight = Boolean(
      (this.renderer?._aimLineSuppressMs || 0) > 0 ||
      this.renderer?.renderer3d?.hasActiveOutgoingAttackFx?.() ||
      hasHoldPreImpactNow
    );

    // Unified strict-priority denial reason shared 1:1 with hover tooltip (no false "too far" at 0 AP & zero duplicate floating+toast spam!)
    const activeWpnMode = su?.typeId === 'ass' ? (this.uiState.assaultWeaponMode || 'mg') : 'mg';
    const denial = getAttackDenialReason(s, su, x, y, preview, activeWpnMode);
    const isRadioUavDenial = Boolean(
      su &&
      (su.typeId === 'fpv' || su.typeId === 'uav' || su.typeId === 'rec') &&
      !su.fiberOptic &&
      !su.ewImmune &&
      suDef?.controlLink === 'radio'
    );
    // Stage 2.19c Node 1.1: Ground units & Fiber-Optic UAV-2 NEVER receive hostile EW jamming denial!
    const effDenial = (denial.reason === 'ew_jammed' && !isRadioUavDenial)
      ? {
        reason: 'out_of_range',
        reasonParams: {
          ...(denial.reasonParams || {}),
          need: Math.max(1, Math.abs((su?.x || 0) - x) + Math.abs((su?.y || 0) - y) - (suDef?.range || 3))
        },
        titleKey: 'click.out_of_range_t',
        adviceKey: 'click.out_of_range_a'
      }
      : denial;
    if (hasOutgoingFlight) {
      return;
    }
    if (!hasOutgoingFlight && effDenial.reason === 'already_acted' && su) {
      this.uiState.repeatActedClickTile = { uid: su.uid, x, y, turn: s.turn };
    }
    soundEngine.playAlert('warn');
    let title = t(lang, effDenial.titleKey, effDenial.reasonParams || {});
    let advice = Boolean(s.scenario?.isTutorial) ? t(lang, effDenial.adviceKey, effDenial.reasonParams || {}) : '';
    if (this.isSquadCamActive() && su.ammo != null && su.ammo <= 0) {
      title = t(lang, 'weapon_hint.no_ammo_t');
      advice = t(lang, 'weapon_hint.no_ammo_a');
      const hasAdjFpv = (su.typeId === 'ass' || su.typeId === 'inf') && this.findAdjacentEnemyFpvFiber(s, su);
      this._recommendWeaponSlot(hasAdjFpv ? 'btn-ass-weapon-knife' : 'btn-squad-defend', 1500);
      this.ui.showClickFeedback(screenX, screenY, title, advice, 'info');
      return;
    }
    if (this.isSquadCamActive() && denial.reason === 'out_of_range' && su.typeId === 'ass' && (this.uiState.assaultWeaponMode || 'mg') === 'grenade') {
      const tDefOor = targetEnemy ? getUnitType(targetEnemy.typeId) : null;
      const isArmorOor = Boolean(targetEnemy && (targetEnemy.typeId === 'tnk' || targetEnemy.typeId === 'apc' || (tDefOor?.armor || 0) >= 20));
      this._recommendWeaponSlot(isArmorOor ? 'btn-ass-weapon-rpg' : 'btn-ass-weapon-mg', 1500);
      this.ui.showClickFeedback(screenX, screenY, t(lang, 'weapon_hint.grenade_oor_t'), t(lang, 'weapon_hint.grenade_oor_a'), 'info');
      return;
    }
    if (denial.reason === 'no_los' && targetEnemy?.typeId === 'hq_bunker' && preview?.reasonKey !== 'fail.no_los') {
      title = t(lang, 'click.hq_capture_t');
      advice = t(lang, 'click.hq_capture_a');
    }
    this.ui.showClickFeedback(screenX, screenY, title, advice, 'danger');
  }

  _explainInvalidMoveOrTerrain(su, suDef, x, y, fogged, screenX, screenY) {
    const s = this.state;
    // Stage 2.22 Node 1.3: Clicking an empty unreachable asphalt tile in SquadCam never deselects or spams refusal toasts.
    if (this.isSquadCamActive() && (s?.activeActionMode || 'normal') === 'normal') {
      const occ = getUnitAt(s, x, y);
      if (!occ || !occ.alive) return;
    }
    const lang = s.lang;
    const isTut = Boolean(s.scenario?.isTutorial);
    soundEngine.playAlert('warn');
    const emitDenial = (title, advice, tone = 'warn') => {
      // Stage 2.16b Node 3.2 + Stage 2.18b Node 3.2: Single concise top DOM status line on non-tutorial battle maps
      // (ZERO 2D-Canvas duplicate pills, ZERO multi-sentence tutorial coaching paragraphs on `bakhmut`!).
      this.ui.showClickFeedback(screenX, screenY, title, isTut ? advice : '', tone);
    };
    if (suDef?.staticObj) {
      emitDenial(t(lang, 'click.static_t'), t(lang, 'click.static_a'), 'info');
      return;
    }
    if (MapEngine.getRemainingMoveApBudget(su) < 1) {
      emitDenial(t(lang, 'click.no_ap_t'), t(lang, 'click.no_ap_a'), 'info');
      return;
    }
    const tile = getTile(s, x, y);
    if (!tile) return;

    const occUnit = getUnitAt(s, x, y);
    if (occUnit && occUnit.alive && occUnit.uid !== su.uid) {
      emitDenial(t(lang, 'click.impassable_t'), t(lang, 'click.impassable_a'), 'warn');
      return;
    }

    // Honest building / urban_block diagnosis using src/core/ passability truth (never lies about "Vehicles" for Infantry/Sappers!)
    if (tile.type === 'building' || tile.type === 'urban_block') {
      const diag = diagnoseBuildingClick(s, su, x, y);
      if (diag) {
        // Stage 2.19c Node 1.3: Never display absurd multi-turn AP totals like "нужно 14 ОД" on distant buildings!
        const needApVal = Number(diag.params?.need || 0);
        const maxUnitAp = Number(su.maxAp || suDef?.ap || 5);
        if (diag.titleKey === 'click.bldg_need_ap_t' && needApVal > maxUnitAp) {
          emitDenial(t(lang, 'click.too_far_move_t'), '', 'warn');
          return;
        }
        emitDenial(
          t(lang, diag.titleKey, diag.params || {}),
          t(lang, diag.adviceKey, diag.params || {}),
          diag.level || 'warn'
        );
        return;
      }
    }

    if (su && (su.typeId === 'mor' || su.typeId === 'mortar') && Math.floor((su.ap || 0) + 1e-6) > 0) {
      const effR = CombatSystem.getEffectiveAttackRange(s, su, null);
      const dMor = MapEngine.manhattanDist(su.x, su.y, x, y);
      if (dMor >= (effR?.minRange ?? 2) && dMor <= (effR?.maxRange ?? 6)) {
        const curTurn = s.turn || 1;
        const activeSmoke = (s.smokeTiles || []).filter((sm) => sm && (sm.expiresTurn == null || sm.expiresTurn >= curTurn));
        const smokedHere = Boolean(MapEngine.isTileSmoked?.(s, x, y));
        if (smokedHere || activeSmoke.length > 0) {
          this.ui?.showClickFeedback?.(screenX, screenY, t(lang, 'hud6a.mortar_tile_smoke_no_spot'), '', 'warn', 2400, { anchor: 'dock' });
          return;
        }
        if (fogged) {
          this.ui?.showClickFeedback?.(screenX, screenY, t(lang, 'hud6a.mortar_tile_unspotted'), '', 'warn', 2400, { anchor: 'dock' });
          return;
        }
      }
    }
    if (fogged && (s.highlights?.move?.length || 0) > 0 && !Number.isFinite(MapEngine.getMoveCost(s, su, x, y))) {
      emitDenial(t(lang, 'click.fog_t'), t(lang, 'click.fog_a'), 'info');
      return;
    }
    const moveCost = MapEngine.getMoveCost(s, su, x, y);
    const isSmokedHere = Boolean(MapEngine.isTileSmoked?.(s, x, y));
    if (!Number.isFinite(moveCost)) {
      if (tile.type === 'water') {
        emitDenial(t(lang, 'click.impassable_water_t'), t(lang, 'click.impassable_water_a'), 'warn');
      } else if (isSmokedHere && (suDef?.chassis === 'tracked' || suDef?.chassis === 'wheeled')) {
        emitDenial(t(lang, 'click.smoke_blocked_t'), t(lang, 'click.impassable_a'), 'warn');
      } else {
        emitDenial(t(lang, 'click.impassable_t'), t(lang, 'click.impassable_a'), 'warn');
      }
      return;
    }
    if (fogged) {
      emitDenial(t(lang, 'click.too_far_move_t'), t(lang, 'click.too_far_move_a'), 'warn');
      return;
    }
    emitDenial(t(lang, 'click.too_far_move_t'), t(lang, 'click.too_far_move_a'), 'warn');
  }

  _refreshMovementHighlights(s, su) {
    const { moves, swaps } = UnitManager.getMovementOptions(s, su);
    const reachable = (m) => !radioLinkBlocked(s, su, this.uiState, m.x, m.y);
    const { annotated } = annotateReachableMoves(s, su, su.typeId === 'fpv' ? moves.filter(reachable) : moves, {
      smartHqAuto: this.uiState.smartHqAuto !== false
    });
    const allowedSwaps = su.typeId === 'fpv' ? swaps.filter(reachable) : swaps;
    s.highlights.swap = allowedSwaps.map(m => ({ x: m.x, y: m.y, unitId: m.swapUnitId }));
    s.highlights.move = annotated.concat(allowedSwaps);
    const costs = {};
    for (const m of s.highlights.move) costs[`${m.x},${m.y}`] = m.cost;
    this.uiState.moveCostMap = costs;
  }

  _recomputeHighlights() {
    const s = this.state;
    if (!s) return;
    clearHighlights(s);
    this.uiState.priorityTarget = null;
    this.uiState.targetCallouts = { available: [], blocked: [], all: [] };
    this.uiState.attackRangeGrid = null;
    this.uiState.hoverAttackRangeGrid = null;
    this.uiState.moveCostMap = null;
    this.uiState.abilityZone = null;
    this.uiState.reconHoverTiles = null;
    this.uiState.reconHoverInfo = null;
    this.uiState.recommendedReconTile = null;
    this.uiState.threatMap = MapEngine.computeThreatMap(s, 'player');
    initTacticalPickups(s);
    this.uiState.tacticalPickups = getActivePickups(s);
    this.uiState.readySquadCount = s.activeTeam === 'player' && !s.over
      ? this._getPrimaryPlayerSquads(s).length
      : 0;
    this.uiState.cleanupSquadCount = s.activeTeam === 'player' && !s.over
      ? this._getCleanupPlayerSquads(s).length
      : 0;
    this.uiState.turnSequenceState = computeTurnSequenceState(s, this.uiState.turnStepTracker || {});

    // Smart HQ [Auto] Turn 1–2 Vanguard Cover Deployment & Supply Truck Follow availability
    this.uiState.vanguardDeployAvailable = Boolean(
      this.uiState.smartHqAuto !== false &&
      (s.turn || 1) <= 2 &&
      !this._cinemaDemo?.active &&
      planVanguardCoverDeployment(s, 'player').length > 0
    );
    const selNow = getSelectedUnit(s);
    this.uiState.supplyFollowAvailable = Boolean(
      this.uiState.smartHqAuto !== false &&
      !this._cinemaDemo?.active &&
      selNow &&
      selNow.alive &&
      selNow.team === 'player' &&
      selNow.typeId === 'supply_truck' &&
      (selNow.ap || 0) > 0 &&
      Boolean(findSupplyFollowCoverTile(s, selNow))
    );

    if (s.activeTeam !== 'player' || s.over) {
      this.uiState.guideStep = null;
      return;
    }
    const mode = s.activeActionMode || 'normal';
    if (mode === 'hq_satellite') {
      this._computeGuideStep();
      return;
    }
    if (mode === 'hq_artillery') {
      for (let y = 0; y < s.height; y++) {
        for (let x = 0; x < s.width; x++) {
          if (CombatSystem.hasLiveSpotterForZone(s, 'player', x, y, 1)) {
            s.highlights.attack.push({ x, y });
          }
        }
      }
      this.uiState.targetCallouts = this._applyAssaultWeaponToCallouts(
        s,
        null,
        computeAttackTargetCallouts(s, null, { hqMode: 'hq_artillery' }),
        { hqMode: 'hq_artillery' }
      );
      this._computeGuideStep();
      return;
    }
    if (mode === 'hq_missile') {
      const fog = s.fog?.player;
      for (let y = 0; y < s.height; y++) {
        for (let x = 0; x < s.width; x++) {
          const u = getUnitAt(s, x, y);
          if (fog?.[y]?.[x] === 0 || (u && u.alive && u.spotted)) {
            s.highlights.attack.push({ x, y });
          }
        }
      }
      this.uiState.targetCallouts = computeAttackTargetCallouts(s, null, { hqMode: 'hq_missile' });
      this._computeGuideStep();
      return;
    }
    if (mode === 'hq_resupply') {
      const targets = (CombatSystem.getHqResupplyTargets(s, 'player') || []).filter((u) => u && this._isWithinHqResupplyZone(s, u.x, u.y));
      const coords = targets.map((u) => ({ x: u.x, y: u.y }));
      s.highlights.resupply = coords;
      this.uiState.abilityZone = {
        kind: 'resupply',
        castRange: 4,
        tiles: [],
        borderTiles: [],
        targetTiles: coords,
        needyAllies: targets.map((u) => ({ uid: u.uid, x: u.x, y: u.y }))
      };
      this._computeGuideStep();
      return;
    }

    const su = getSelectedUnit(s);
    if (!su || !su.alive || su.team !== 'player') {
      this._computeGuideStep();
      return;
    }
    // RC4.4 Permanent Autonomous Rear Supply: Supply Truck is auto-managed (show supply aura only, no manual move/action tiles)
    if (su.typeId === 'supply_truck') {
      this.uiState.abilityZone = getUnitSpecialAbilityZone(s, su);
    this._advanceOnboarding('sync');
      this._computeGuideStep();
      return;
    }
    if (this._isConveyor5Active(s) && !canUnitActInTact(s, su, this._tactState)) {
      if (!this._autoBattle?.active && !getUnitType(su.typeId)?.staticObj && getAvailableMoveAp(su) > 0) {
        const hlTact = getEffectiveUnitTact(su, this._tactState?.ambushWaitIds);
        if (hlTact >= 1 && hlTact <= 4) {
          if (this._tactState.currentTact === 1 && hlTact !== 1) this._tactState.tact1Exited = true;
          this._tactState.currentTact = hlTact;
        }
      } else {
        return;
      }
    }
    const def = getUnitType(su.typeId);

    if (su.typeId === 'fpv' ? radioLinkBlocked(s, su, this.uiState) : CombatSystem.isUnitJammedByEnemyEw(s, su).jammed) {
      s.highlights.fpvRange = [];
      this.uiState.moveCostMap = {};
      this._computeGuideStep();
      return;
    }
    const hasLink = ({ x, y }) => !radioLinkBlocked(s, su, this.uiState, x, y);
    if (mode === 'fpv_launch' || mode === 'fire_mode') {
      const { minRange, maxRange } = CombatSystem.getEffectiveAttackRange(s, su);
      s.highlights.fpvRange = [];
      for (let y = 0; y < s.height; y++) {
        for (let x = 0; x < s.width; x++) {
          const d = Math.abs(su.x - x) + Math.abs(su.y - y);
          if (d >= minRange && d <= maxRange && hasLink({ x, y })) {
            s.highlights.fpvRange.push({ x, y });
          }
        }
      }
      // RC3.8: Keep reachable green/orange movement tiles highlighted for FPV squads even while fire mode is armed!
      if ((su.typeId === 'fpv' || su.typeId === 'fpv_fiber') && getAvailableMoveAp(su) > 0) {
        const rawReachFpv = MapEngine.getReachableTiles(s, su) || [];
        const { annotated: reachFpv } = annotateReachableMoves(s, su, rawReachFpv, {
          smartHqAuto: this.uiState.smartHqAuto !== false
        });
        s.highlights.move = reachFpv.filter(hasLink);
        const costMapFpv = {};
        for (const item of s.highlights.move) {
          costMapFpv[`${item.x},${item.y}`] = item.cost;
        }
        this.uiState.moveCostMap = costMapFpv;
      }
      const fireWpnOpts = su.typeId === 'ass' ? { weaponMode: this.uiState.assaultWeaponMode || 'mg' } : null;
      const targets = (CombatSystem.getValidAttackTargets(s, su, fireWpnOpts) || []).filter(hasLink);
      s.highlights.attack = targets.map((tg) => ({ x: tg.x, y: tg.y, targetId: tg.targetId }));
      this.uiState.targetCallouts = this._applyAssaultWeaponToCallouts(
        s,
        su,
        computeAttackTargetCallouts(s, su, {
          weaponMode: fireWpnOpts?.weaponMode,
          computeArtifactBonusFn: (dmg) => computeArtifactAttackBonus(s, su, dmg)
        })
      );
      this.uiState.attackRangeGrid = computeAttackRangeGrid(s, su, null, fireWpnOpts);
      this._computeGuideStep();
      return;
    }

    if (mode === 'smoke') {
      const smRange = CombatSystem.getSmokeRange(s, su);
      s.highlights.smoke = [];
      if (smRange && CombatSystem.canUseSmoke(s, su)) {
        for (let y = 0; y < s.height; y++) {
          for (let x = 0; x < s.width; x++) {
            const d = Math.abs(x - su.x) + Math.abs(y - su.y);
            if (d >= smRange.minRange && d <= smRange.maxRange) {
              if (CombatSystem.getSmokeAffectedTiles(s, x, y).length > 0) {
                s.highlights.smoke.push({ x, y });
              }
            }
          }
        }
      }
      s.highlights.flare = [];
      this._computeGuideStep();
      return;
    }

    if (mode === 'recon_scan') {
      const castRange = getReconCastRange(s, su);
      for (let y = 0; y < s.height; y++) {
        for (let x = 0; x < s.width; x++) {
          if (Math.abs(x - su.x) + Math.abs(y - su.y) <= castRange) {
            s.highlights.recon.push({ x, y });
          }
        }
      }
      this.uiState.abilityZone = getUnitSpecialAbilityZone(s, su);
    this._advanceOnboarding('sync');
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
        const needsHelp =
          allyNeedsResupply(ally) ||
          (ally.maxHp > 0 && (ally.hp || 0) < ally.maxHp);
        if (ally.uid !== su.uid && needsHelp && Math.abs(ally.x - su.x) + Math.abs(ally.y - su.y) <= r) {
          s.highlights.resupply.push({ x: ally.x, y: ally.y });
        }
      }
      return;
    }

    if (mode === 'engineer_mine' || mode === 'engineer_disarm' || mode === 'repair' || mode === 'engineer_repair' || mode === 'engineer_pontoon') {
      for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0], [0, 0]]) {
        const nx = su.x + dx;
        const ny = su.y + dy;
        const tile = getTile(s, nx, ny);
        if (!tile) continue;
        if (mode === 'engineer_pontoon' && tile.type === 'water' && (dx || dy)) {
          s.highlights.engineer.push({ x: nx, y: ny });
        } else if (mode === 'engineer_mine' && (tile.type === 'grass' || tile.type === 'crater' || tile.type === 'road') && !getUnitAt(s, nx, ny) && (dx || dy)) {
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
    this._refreshMovementHighlights(s, su);

    const freeWpnOpts = su.typeId === 'ass' ? { weaponMode: this.uiState.assaultWeaponMode || 'mg' } : null;
    const targets = (CombatSystem.getValidAttackTargets(s, su, freeWpnOpts) || []).filter(hasLink);
    s.highlights.attack = targets.map((tg) => ({ x: tg.x, y: tg.y, targetId: tg.targetId }));
    // Instant target acquisition callouts across ALL discovered enemies (available + EW/range blocked!)
    this.uiState.targetCallouts = this._applyAssaultWeaponToCallouts(
      s,
      su,
      computeAttackTargetCallouts(s, su, {
        weaponMode: freeWpnOpts?.weaponMode,
        computeArtifactBonusFn: (dmg) => computeArtifactAttackBonus(s, su, dmg)
      })
    );
    // Immediate weapon strike range grid from current tile (minRange..maxRange ring!)
    this.uiState.attackRangeGrid = computeAttackRangeGrid(s, su, null, freeWpnOpts);
    // Always display special-ability ground envelope (cyan dashed ring) for Recon UAV, RER, Supply Truck & Sappers!
    this.uiState.abilityZone = getUnitSpecialAbilityZone(s, su);
    this._advanceOnboarding('sync');
    // RC4.7: Yellow recon waypoint marker removed from combat maps
    this.uiState.recommendedReconTile = null;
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

  /**
   * Find best immediate combat strike on an already-visible enemy (preferring FPV drones / heavy targets).
   * Used when Satellite Recon already cleared Fog of War so Advisor immediately switches to FPV strike!
   */
  _findImmediateVisibleStrike(s, readyUnits) {
    if (!s || !readyUnits?.length) return null;
    const fog = s.fog?.player;
    const priorityOrder = (u) => {
      if (u.typeId === 'fpv_fiber') return 0;
      if (u.typeId === 'fpv') return 1;
      if (u.typeId === 'aid' || u.typeId === 'bmb') return 2;
      if (u.typeId === 'atg' || u.typeId === 'tnk' || u.typeId === 'mrl' || u.typeId === 'mor') return 3;
      return 4;
    };
    const sorted = [...readyUnits].sort((a, b) => priorityOrder(a) - priorityOrder(b));
    let bestStrike = null;
    for (const u of sorted) {
      const uDef = getUnitType(u.typeId);
      if (!uDef || (uDef.damage || 0) <= 0) continue;
      const targets = CombatSystem.getValidAttackTargets(s, u) || [];
      for (const tg of targets) {
        const enemy = getUnitAt(s, tg.x, tg.y);
        if (!enemy || !enemy.alive || enemy.team === 'player') continue;
        const vis = enemy.spotted || (fog?.[enemy.y]?.[enemy.x] === 0 && enemy.concealedFor?.player !== true);
        if (!vis) continue;
        const pv = CombatSystem.previewAttack(s, u, tg.x, tg.y);
        if (!pv || !pv.valid || pv.jammed || (pv.expectedDamage || 0) <= 0) continue;
        const eDef = getUnitType(enemy.typeId);
        const weight =
          (priorityOrder(u) <= 2 ? 120 : 0) +
          (eDef?.category === 'armor' || enemy.typeId === 'ew' ? 80 : 30) +
          (pv.expectedDamage || 0) +
          (pv.isLethal ? 60 : 0);
        if (!bestStrike || weight > bestStrike.weight) {
          bestStrike = {
            weight,
            kind: uDef.category === 'drone' ? 'fpv' : 'attack',
            unitId: u.uid,
            fromX: u.x,
            fromY: u.y,
            toX: tg.x,
            toY: tg.y,
            accent: '#fbbf24',
            moveKey: 'coach.move_attack',
            whyKey: 'coach.why_attack_revealed',
            params: {
              unit: uDef.nameKey,
              target: eDef?.nameKey || enemy.typeId,
              x: tg.x,
              y: tg.y,
              dmg: Math.round(pv.expectedDamage || 0)
            }
          };
        }
      }
    }
    return bestStrike;
  }

  /**
   * Fallback step generator when ready mobile squads still have AP > 0 (e.g. Turn 1 enemies in Fog of War):
   * guarantees Advisor NEVER falsely claims "All squads done!" while Recon UAV or combat units can act!
   */
  _buildFallbackReadyStep(s, readyUnits) {
    if (!s || !readyUnits?.length) return null;
    const fog = s.fog?.player;

    // 1. Any immediate strike on a visible enemy
    const strike = this._findImmediateVisibleStrike(s, readyUnits);
    if (strike) return strike;

    // 2. Prioritize ready Recon UAV moving toward the nearest fogged tile / enemy half of the map
    const scouts = readyUnits.filter((u) => {
      const d = getUnitType(u.typeId);
      return d && (d.category === 'recon' || d.abilities?.includes('recon_drone') || d.abilities?.includes('global_recon'));
    });
    const candidates = scouts.length ? scouts : readyUnits;

    // Locate center of fogged area (or map far center)
    let fogSumX = 0, fogSumY = 0, fogN = 0;
    if (fog) {
      for (let y = 0; y < s.height; y++) {
        for (let x = 0; x < s.width; x++) {
          if (fog[y]?.[x] === 1) {
            fogSumX += x;
            fogSumY += y;
            fogN++;
          }
        }
      }
    }
    const goalX = fogN > 0 ? fogSumX / fogN : Math.floor((s.width || 12) * 0.65);
    const goalY = fogN > 0 ? fogSumY / fogN : Math.floor((s.height || 10) * 0.35);

    for (const u of candidates) {
      const def = getUnitType(u.typeId);
      const reach = MapEngine.getReachableTiles(s, u) || [];
      if (reach.length > 0) {
        let bestTile = reach[0];
        let bestDist = Infinity;
        for (const r of reach) {
          const d = Math.hypot(r.x - goalX, r.y - goalY);
          if (d < bestDist) {
            bestDist = d;
            bestTile = r;
          }
        }
        return {
          kind: scouts.includes(u) ? 'recon' : 'move',
          unitId: u.uid,
          fromX: u.x,
          fromY: u.y,
          toX: bestTile.x,
          toY: bestTile.y,
          accent: '#38bdf8',
          moveKey: 'coach.move_scout_fog',
          whyKey: 'coach.why_scout_fog',
          params: {
            unit: def?.nameKey || u.typeId,
            x: bestTile.x,
            y: bestTile.y
          }
        };
      }
    }
    return null;
  }

  _checkBridgeheadOperationStage() {
    const s = this.state;
    if (!s || s.scenarioId !== 'bridgehead_2026' || s.over) return;
    const res = UnitManager.advanceBridgeheadStage(s);
    if (!res?.changed) return;
    const lang = s.lang || 'ru';
    soundEngine.playAdvisorPtt();
    if (res.stage === 2) {
      this.speakRadio?.('stage2');
      this.ui.showPraiseToast?.(
        t(lang, 'op.stage_pill', { n: 2, title: t(lang, 'op.stage2_title') }),
        '⚡'
      );
    } else if (res.stage === 3) {
      this.speakRadio?.('stage3');
      this.ui.showPraiseToast?.(
        t(lang, 'op.stage_pill', { n: 3, title: t(lang, 'op.stage3_title') }),
        '🌙'
      );
    }
    this._autosaveActiveMatch();
  }

  _computeTrainingGroundStep(s) {
    const lang = s.lang || 'ru';
    const lead = (s.units || []).find((u) => u.alive && u.trainingRole === 'lead_inf');
    const fpv = (s.units || []).find((u) => u.alive && u.trainingRole === 'fpv_striker');
    const res = (s.units || []).find((u) => u.alive && u.trainingRole === 'reserve_inf');
    const tank = (s.units || []).find((u) => u.alive && u.trainingRole === 'target_tank');
    const sel = getSelectedUnit(s);

    if (lead && (lead.x !== 6 || lead.y !== 6)) {
      if (sel?.uid !== lead.uid) {
        this.uiState.trainingBeamTile = { x: lead.x, y: lead.y };
        this.uiState.guideArc3D = null;
        this.uiState.guideStep = {
          kind: 'move',
          unitId: lead.uid,
          fromTile: { x: lead.x, y: lead.y },
          toTile: { x: 6, y: 6 },
          moveText: t(lang, 'training.ground.step1_title'),
          whyText: t(lang, 'training.ground.step1_sub'),
          accent: '#f5b942'
        };
      } else {
        this.uiState.trainingBeamTile = { x: 6, y: 6 };
        this.uiState.guideArc3D = { fromX: lead.x, fromY: lead.y, toX: 6, toY: 6, kind: 'move' };
        this.uiState.guideStep = {
          kind: 'move',
          unitId: lead.uid,
          fromTile: { x: lead.x, y: lead.y },
          toTile: { x: 6, y: 6 },
          moveText: t(lang, 'training.ground.step2_title'),
          whyText: t(lang, 'training.ground.step2_sub'),
          accent: '#4caf50'
        };
      }
      return true;
    }

    if (tank && tank.alive) {
      tank.spotted = true;
      if (fpv && sel?.uid !== fpv.uid) {
        this.uiState.trainingBeamTile = { x: fpv.x, y: fpv.y };
        this.uiState.guideArc3D = null;
        this.uiState.guideStep = {
          kind: 'attack',
          unitId: fpv.uid,
          fromTile: { x: fpv.x, y: fpv.y },
          toTile: { x: tank.x, y: tank.y },
          moveText: t(lang, 'training.ground.step3a_title'),
          whyText: t(lang, 'training.ground.step3a_sub'),
          accent: '#f5b942'
        };
      } else {
        this.uiState.trainingBeamTile = { x: tank.x, y: tank.y };
        this.uiState.guideArc3D = fpv
          ? { fromX: fpv.x, fromY: fpv.y, toX: tank.x, toY: tank.y, kind: 'attack' }
          : null;
        this.uiState.guideStep = {
          kind: 'attack',
          unitId: fpv?.uid ?? null,
          fromTile: fpv ? { x: fpv.x, y: fpv.y } : null,
          toTile: { x: tank.x, y: tank.y },
          moveText: t(lang, 'training.ground.step3b_title'),
          whyText: t(lang, 'training.ground.step3b_sub'),
          accent: '#ef4444'
        };
      }
      return true;
    }

    const drilledAny = getAliveUnits(s, 'player').some((u) => getUnitDrillPips(u).totalPips >= 1);
    if (res && !drilledAny) {
      this.uiState.trainingBeamTile = { x: res.x, y: res.y };
      this.uiState.guideArc3D = null;
      if (sel?.uid !== res.uid) {
        this.uiState.guideStep = {
          kind: 'drill',
          unitId: res.uid,
          fromTile: { x: res.x, y: res.y },
          toTile: { x: res.x, y: res.y },
          moveText: t(lang, 'training.ground.step4a_title'),
          whyText: t(lang, 'training.ground.step4a_sub'),
          accent: '#f5b942'
        };
      } else {
        this.uiState.guideStep = {
          kind: 'drill',
          unitId: res.uid,
          fromTile: { x: res.x, y: res.y },
          toTile: { x: res.x, y: res.y },
          moveText: t(lang, 'training.ground.step4b_title'),
          whyText: t(lang, 'training.ground.step4b_sub'),
          accent: '#eab308',
          highlightBtnId: 'btn-action-drill_entrench'
        };
      }
      return true;
    }

    this.uiState.trainingBeamTile = null;
    this.uiState.guideArc3D = null;
    this.uiState.guideStep = null;
    return true;
  }

  _computeGuideStep(force = false) {
    const s = this.state;
    const mode = s?.activeActionMode || 'normal';
    const isHqTargeting = mode === 'hq_satellite' || mode === 'hq_artillery' || mode === 'hq_missile' || mode === 'hq_resupply';
    const allowed = force || this.uiState.guideEnabled !== false || this.uiState.guideOnDemand;
    if (!allowed || !s || s.over || s.activeTeam !== 'player') {
      this.uiState.guideStep = null;
      this.uiState.guideArc3D = null;
      this.uiState.trainingBeamTile = null;
      return;
    }
    if (s.scenarioId === 'training_ground') {
      this._computeTrainingGroundStep(s);
      return;
    }
    const lang = s.lang || 'ru';
    // Lesson 3 ("Night Raid on HQ"): First micro-step on Turn 1 is switching UAV optics to FLIR thermal mode (V key / button)
    if (s.scenarioId === 'tut_3_night_hq' && s.turn === 1 && this.uiState.cameraMode !== 'flir') {
      this.uiState.guideArc3D = null;
      this.uiState.guideStep = {
        kind: 'toggle_flir',
        unitId: null,
        fromTile: null,
        toTile: null,
        moveText: t(lang, 'coach.move_flir'),
        whyText: t(lang, 'coach.why_flir'),
        accent: '#f59e0b',
        highlightBtnId: 'btn-cam-mode'
      };
      return;
    }

    const readyMobile = this._getReadyMobilePlayerUnits(s);
    let best = AIController.computeBestPlayerMove(s);

    // RC4.7 Lesson 1 (tut_1_fpv): Step 1 HQ Spy Satellite reveals hidden tank -> Step 2 Infantry takes cover -> Step 3 FPV strikes tank
    if (s.scenarioId === 'tut_1_fpv') {
      const hiddenTank = getAliveUnits(s, 'enemy').find(
        (e) => e && !e.spotted && s.fog?.player?.[e.y]?.[e.x] === 1
      );
      if (hiddenTank && this._canUseHq('hq_satellite')) {
        best = {
          kind: 'hq_satellite',
          unitId: null,
          fromX: null,
          fromY: null,
          toX: hiddenTank.x,
          toY: hiddenTank.y,
          moveKey: 'coach.move_hq_sat',
          whyKey: 'coach.why_hq_sat',
          params: { x: hiddenTank.x, y: hiddenTank.y },
          accent: '#38bdf8',
          highlightBtnId: 'hq-btn-hq_satellite'
        };
      }
    }

    // RC4.8 Lesson 3 (tut_3_night_hq): No Recon UAV — night recon runs via HQ Spy Satellite!
    if (s.scenarioId === 'tut_3_night_hq' && this._canUseHq('hq_satellite')) {
      const hiddenEnemyL3 = getAliveUnits(s, 'enemy').find(
        (e) => e && !e.spotted && s.fog?.player?.[e.y]?.[e.x] === 1
      );
      if (hiddenEnemyL3) {
        const satTarget = hiddenEnemyL3.typeId === 'hq_bunker'
          ? { x: hiddenEnemyL3.x, y: Math.min(s.height - 1, hiddenEnemyL3.y + 1) }
          : { x: 6, y: 4 };
        best = {
          kind: 'hq_satellite',
          unitId: null,
          fromX: null,
          fromY: null,
          toX: satTarget.x,
          toY: satTarget.y,
          moveKey: 'coach.move_hq_sat',
          whyKey: 'coach.why_hq_sat',
          params: { x: satTarget.x, y: satTarget.y },
          accent: '#38bdf8',
          highlightBtnId: 'hq-btn-hq_satellite'
        };
      }
    }

    // RC4.6 Lesson 2 multi-step guide: strictly highlight ONLY the single active step's target
    // Step 1: Fiber-FPV destroys EW [4,4] -> Step 2: Mortar bombards fortified garrison [6,4] -> Step 3: Assault clears garrison
    if (s.scenarioId === 'tut_2_ew_supply') {
      const sel = getSelectedUnit(s);
      const enemyEw = getAliveUnits(s, 'enemy').find((e) => e.typeId === 'ew') || null;
      const garrison = getAliveUnits(s, 'enemy').find((e) => e.typeId !== 'ew') || null;
      const fiber = getAliveUnits(s, 'player').find((u) => u.typeId === 'fpv_fiber') || null;
      const mor = getAliveUnits(s, 'player').find((u) => u.typeId === 'mor') || null;
      const ass = getAliveUnits(s, 'player').find((u) => u.typeId === 'ass') || null;
      const selIsAss = Boolean(sel && ass && sel.uid === ass.uid && !ass.acted && getAvailableCombatAp(ass) >= 2 && garrison);
      const selIsMor = Boolean(sel && mor && sel.uid === mor.uid && !mor.acted && getAvailableCombatAp(mor) >= 2 && (mor.ammo == null || mor.ammo > 0) && garrison);
      if (!selIsAss && !selIsMor && enemyEw && fiber && !fiber.acted && getAvailableCombatAp(fiber) >= 2 && (fiber.ammo == null || fiber.ammo > 0)) {
        const fDef = getUnitType(fiber.typeId);
        const eDef = getUnitType(enemyEw.typeId);
        best = {
          kind: 'fpv',
          unitId: fiber.uid,
          fromX: fiber.x,
          fromY: fiber.y,
          toX: enemyEw.x,
          toY: enemyEw.y,
          moveKey: 'coach.move_attack',
          whyKey: 'coach.why_attack_revealed',
          params: {
            unit: fDef?.nameKey || 'unit.fpv_fiber.name',
            target: eDef?.nameKey || 'unit.ew.name',
            x: enemyEw.x,
            y: enemyEw.y,
            dmg: Math.round(fDef?.damage || 75)
          },
          accent: '#ef4444'
        };
      } else if (garrison) {
        const gDef = getUnitType(garrison.typeId);
        if (!selIsAss && mor && !mor.acted && getAvailableCombatAp(mor) >= 2 && (mor.ammo == null || mor.ammo > 0)) {
          const mDef = getUnitType(mor.typeId);
          best = {
            kind: 'attack',
            unitId: mor.uid,
            fromX: mor.x,
            fromY: mor.y,
            toX: garrison.x,
            toY: garrison.y,
            moveKey: 'coach.move_attack',
            whyKey: 'coach.why_attack_revealed',
            params: {
              unit: mDef?.nameKey || 'unit.mor.name',
              target: gDef?.nameKey || 'unit.inf.name',
              x: garrison.x,
              y: garrison.y,
              dmg: Math.round(mDef?.damage || 55)
            },
            accent: '#f59e0b'
          };
        } else if (ass && !ass.acted && getAvailableCombatAp(ass) >= 2) {
          const aDef = getUnitType(ass.typeId);
          const assTargets = getAvailableCombatAp(ass) >= 2 ? (CombatSystem.getValidAttackTargets(s, ass) || []) : [];
          const canHitGarrison = assTargets.find((tg) => tg && tg.x === garrison.x && tg.y === garrison.y);
          if (canHitGarrison) {
            best = {
              kind: 'attack',
              unitId: ass.uid,
              fromX: ass.x,
              fromY: ass.y,
              toX: garrison.x,
              toY: garrison.y,
              moveKey: 'coach.move_attack',
              whyKey: 'coach.why_attack_revealed',
              params: {
                unit: aDef?.nameKey || 'unit.ass.name',
                target: gDef?.nameKey || 'unit.inf.name',
                x: garrison.x,
                y: garrison.y,
                dmg: Math.round(canHitGarrison.expectedDamage || aDef?.damage || 55)
              },
              accent: '#ef4444'
            };
          } else {
            const reach = MapEngine.getReachableTiles(s, ass) || [];
            const closestTile = [...reach].sort(
              (a, b) =>
                (Math.abs(a.x - garrison.x) + Math.abs(a.y - garrison.y)) -
                (Math.abs(b.x - garrison.x) + Math.abs(b.y - garrison.y))
            )[0];
            if (closestTile) {
              best = {
                kind: 'move',
                unitId: ass.uid,
                fromX: ass.x,
                fromY: ass.y,
                toX: closestTile.x,
                toY: closestTile.y,
                moveKey: 'coach.move_pos',
                whyKey: 'coach.why_approach',
                params: { unit: aDef?.nameKey || 'unit.ass.name', x: closestTile.x, y: closestTile.y },
                accent: '#38bdf8'
              };
            }
          }
        }
      }
    }

    // Strictly guard rear-echelon units (supply_truck, ew, rer_station, hq_bunker):
    // NEVER advise advancing logistics ahead of frontline, within <3 tiles of fog, or on Turns 1-2!
    best = filterRearEchelonAdvice(s, best, { threatMap: this.uiState.threatMap });
    // Enforce tactical priority order: never loop a half-moved squad while fresh 4/4 AP squads await orders!
    best = enforceTacticalPriorityAdvice(s, best, { threatMap: this.uiState.threatMap });

    // HoMM HQ Castle 1/1 Order Slot & Budget guard: never recommend an HQ support strike
    // if the HQ 1/1 slot was already spent this turn or HQ Supply Points are insufficient!
    if (
      best &&
      (best.kind === 'hq_satellite' || best.kind === 'hq_artillery' || best.kind === 'hq_missile') &&
      !this._canUseHq(best.kind)
    ) {
      best = this._findImmediateVisibleStrike(s, readyMobile) || this._buildFallbackReadyStep(s, readyMobile);
    }

    // Fix 2B: If player ALREADY cleared Fog of War (e.g. via HQ Satellite!), don't tell Recon UAV to
    // "clear fog" on an already open tile! Immediately switch to FPV combat strike if a target is in range,
    // or honestly explain "+20% target painting bonus" if recon only paints an already visible target.
    if (best && best.kind === 'recon' && best.toX != null && best.toY != null) {
      const fog = s.fog?.player;
      const targetUnit = getUnitAt(s, best.toX, best.toY);
      const targetIsVisibleEnemy = Boolean(
        targetUnit && targetUnit.alive && targetUnit.team !== 'player' &&
        (targetUnit.spotted || fog?.[best.toY]?.[best.toX] === 0)
      );
      let fogAround = 0;
      if (fog) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const ny = best.toY + dy, nx = best.toX + dx;
            if (ny >= 0 && ny < s.height && nx >= 0 && nx < s.width && fog[ny]?.[nx] === 1) {
              fogAround++;
            }
          }
        }
      }
      const tileAlreadyOpen = fog?.[best.toY]?.[best.toX] === 0 && (fogAround === 0 || targetIsVisibleEnemy);
      if (tileAlreadyOpen) {
        const directStrike = this._findImmediateVisibleStrike(s, readyMobile);
        if (directStrike) {
          best = directStrike;
        } else {
          const rUnit = best.unitId != null ? getUnitById(s, best.unitId) : null;
          const rDef = rUnit ? getUnitType(rUnit.typeId) : null;
          best = {
            ...best,
            alreadyRevealed: true,
            moveKey: 'coach.move_spot_visible',
            whyKey: 'coach.why_spot_visible',
            params: {
              ...(best.params || {}),
              unit: rDef?.nameKey || best.params?.unit || 'unit.uav.name',
              x: best.toX,
              y: best.toY
            }
          };
        }
      }
    }

    // Strict 1-click validation: NEVER point STEP 2 to an unreachable/invalid tile or blocked-LOS target!
    best = sanitizeGuideStepOneClick(s, best);
    if (best && !AIController.validateStaffAdvice(s, best)) {
      best = null;
    }

    // Fix 1: Never yield empty/end_turn recommendation while ready mobile squads still have AP > 0!
    if ((!best || best.kind === 'end_turn') && readyMobile.length > 0) {
      const fallback = this._buildFallbackReadyStep(s, readyMobile);
      const sanitizedFb = fallback ? sanitizeGuideStepOneClick(s, fallback) : null;
      if (sanitizedFb && AIController.validateStaffAdvice(s, sanitizedFb)) {
        best = sanitizedFb;
      }
    }

    // RC3.9 Final Core Gate: if no valid order exists after filtering, offer clean end_turn rather than an impossible command!
    if (best && !AIController.validateStaffAdvice(s, best)) {
      best = {
        kind: 'end_turn',
        unitId: null,
        fromX: null,
        fromY: null,
        toX: null,
        toY: null,
        moveKey: 'coach.move_end_turn',
        whyKey: 'coach.why_end_turn',
        params: {},
        accent: '#fbbf24',
        highlightBtnId: 'btn-end-turn'
      };
    }

    if (!best) {
      this.uiState.guideStep = null;
      this.uiState.guideArc3D = null;
      return;
    }
    // If player armed an HQ support mode manually that does NOT match Advisor's recommendation,
    // keep the map clean (no distracting unrelated squad arrows!). If it MATCHES Advisor's HQ step, KEEP IT!
    if (isHqTargeting && !force && (!best || best.kind !== mode)) {
      this.uiState.guideStep = null;
      this.uiState.guideArc3D = null;
      return;
    }

    const resolved = {};
    for (const [k, v] of Object.entries(best.params || {})) {
      if (typeof v === 'string' && v.startsWith('unit.')) {
        resolved[k] = t(lang, v);
      } else {
        resolved[k] = v;
      }
    }
    const isHqBest =
      best.kind === 'hq_satellite' || best.kind === 'hq_artillery' || best.kind === 'hq_missile';
    // Strictly synchronize fromTile with live coordinates of best.unitId (ZERO Step-1 desync!)
    const liveGuideUnit = best.unitId != null ? getUnitById(s, best.unitId) : null;
    const liveFromTile =
      liveGuideUnit && liveGuideUnit.alive
        ? { x: liveGuideUnit.x, y: liveGuideUnit.y }
        : best.fromX !== null && best.fromY !== null
          ? { x: best.fromX, y: best.fromY }
          : null;
    this.uiState.guideStep = {
      ...best,
      fromX: liveFromTile ? liveFromTile.x : best.fromX,
      fromY: liveFromTile ? liveFromTile.y : best.fromY,
      moveText: t(lang, best.moveKey, resolved),
      whyText: t(lang, best.whyKey, resolved),
      fromTile: liveFromTile,
      toTile:
        (isHqBest || !best.needsBtnFirst) && best.toX !== null && best.toY !== null
          ? { x: best.toX, y: best.toY }
          : null
    };

    // Stage 4: Build glowing 3D airborne Step-2 arrow strictly for 1-click executable tiles!
    const gs = this.uiState.guideStep;
    const isSelectedStep = gs.unitId != null && s.selectedUnitId === gs.unitId;
    if (
      !gs.needsBtnFirst &&
      isSelectedStep &&
      gs.fromTile &&
      gs.toTile &&
      (gs.fromTile.x !== gs.toTile.x || gs.fromTile.y !== gs.toTile.y)
    ) {
      this.uiState.guideArc3D = {
        fromX: gs.fromTile.x,
        fromY: gs.fromTile.y,
        toX: gs.toTile.x,
        toY: gs.toTile.y,
        kind: gs.kind === 'attack' || gs.kind === 'fpv' ? 'attack' : gs.kind === 'recon' ? 'recon' : 'move'
      };
    } else {
      this.uiState.guideArc3D = null;
    }
    // When player requests "СОВЕТ ШТАБА", draw the soft golden 3D vertical beam directly onto the plan tile!
    if (this.uiState.guideOnDemand) {
      const beamTarget = (isSelectedStep ? gs.toTile : null) || gs.toTile || gs.fromTile;
      this.uiState.trainingBeamTile = beamTarget ? { x: beamTarget.x, y: beamTarget.y } : null;
    } else {
      this.uiState.trainingBeamTile = null;
    }
  }

  _updateHoverContext() {
    const s = this.state;
    if (!s || !s.hoverTile) {
      this.uiState.hoverPath = null;
      this.uiState.hommStepTrail = null;
      this.uiState.hoverSafety = null;
      this.uiState.hoveredEnemy = null;
      this.uiState.hoverAttackRangeGrid = null;
      this.uiState.hoverOverwatchThreats = null;
    const suForWpnNoHov = s ? getSelectedUnit(s) : null;
    this.uiState.weaponSelectActive = Boolean(
      suForWpnNoHov &&
      suForWpnNoHov.alive &&
      suForWpnNoHov.team === 'player' &&
      (suForWpnNoHov.typeId === 'ass' || hasFragPresentation(suForWpnNoHov)) &&
      (this.uiState.assaultWeaponMode === 'grenade' || this.uiState.assaultWeaponMode === 'rpg' || this.uiState.assaultWeaponMode === 'knife')
    );
      this.uiState.hoverIncomingFireFan = null;
      this.uiState.hoverArmorShieldProvider = null;
      this.uiState.hoverReachableMove = false;
      this.uiState.hoverSprintNoFire = false;
      this.uiState.hoverApPreview = null;
      this.uiState.hoverArmorShielded = false;
      this.uiState.hoverFireLine = null;
      this.uiState.hoverWeaponPreview = null;
      this.uiState.hoverLosBlocker = null;
      this.uiState.hoverSmokeTiles = null;
      this.uiState.hoverInaccessibleBuilding = null;
      this.uiState.hoverBlockedTile = null;
      this.uiState.hoverRpgBreach = null;
      this.uiState.hoverEngPreview = null;
      this.uiState.hoverSwapTarget = null;
      this.uiState.hoverSwapRefusal = null;
      this.uiState.relationships = null;
      return;
    }

    const { x, y } = s.hoverTile;
    const su = getSelectedUnit(s);
    const hu = getUnitAt(s, x, y);
    const isVisibleEnemy =
      hu &&
      hu.alive &&
      (hu.hp || 0) > 0 &&
      hu.team !== 'player' &&
      visibleToPlayer(s,hu);
    this.uiState.hoveredEnemy = isVisibleEnemy ? hu : null;
    this.uiState.reconHoverTiles = null;
    this.uiState.reconHoverInfo = null;
    this.uiState.hoverOverwatchThreats = null;
    this.uiState.weaponSelectActive = Boolean(
      su &&
      su.alive &&
      su.team === 'player' &&
      (su.typeId === 'ass' || hasFragPresentation(su)) &&
      (this.uiState.assaultWeaponMode === 'grenade' || this.uiState.assaultWeaponMode === 'rpg' || this.uiState.assaultWeaponMode === 'knife')
    );
    this.uiState.hoverIncomingFireFan = null;
    this.uiState.hoverArmorShieldProvider = null;
    this.uiState.hoverReachableMove = false;
    this.uiState.hoverSprintNoFire = false;
    this.uiState.hoverApPreview = null;
    this.uiState.hoverArmorShielded = false;
    this.uiState.hoverFireLine = null;
    this.uiState.hoverWeaponPreview = null;
    this.uiState.hoverLosBlocker = null;
    this.uiState.hoverSmokeTiles = null;
    this.uiState.hoverInaccessibleBuilding = null;
    this.uiState.hoverBlockedTile = null;
    this.uiState.hoverSwapTarget = null;
    this.uiState.hoverSwapRefusal = null;

    // Stage 3.5: When active player squad has 0 AP or is in Defend (F) with no available actions (outside HQ strike modes),
    // completely suppress sticky red "✕ ПРЕГРАДА (Сквозь стену)" plates, aim hover highlights, danger cones & hover tooltips!
    const isHqTargetModeEarly = Boolean(
      this.uiState.spotterAimMode ||
      s.activeActionMode === 'hq_satellite' ||
      s.activeActionMode === 'hq_artillery' ||
      s.activeActionMode === 'hq_missile'
    );
    const isSuNoActionMode = Boolean(
      s.activeTeam === 'player' &&
      su &&
      su.alive &&
      !isHqTargetModeEarly &&
      ((su.ap || 0) <= 0 || Boolean(su.entrenched) || this._heldUnitIdsThisTurn?.has?.(su.uid))
    );
    if (isSuNoActionMode) {
      this.uiState.hoverPath = null;
      this.uiState.hommStepTrail = null;
      this.uiState.hoverSafety = null;
      this.uiState.hoverAttackRangeGrid = null;
      this.uiState.hoverRpgBreach = null;
      this.uiState.hoverEngPreview = null;
      this.uiState.hoveredEnemy = null;
      this.uiState.relationships = null;
      this.uiState._cursorApPillActive = false;
      this.uiState._cursorApPillText = '';
      this.ui.updateHoverWarning?.(0, 0, '');
      if (this.renderer?.canvas) this.renderer.canvas.style.cursor = '';
      return;
    }

    // Smoke target radius-1 preview when in 'smoke' action mode (impassable buildings clipped/skipped!)
    if (s.activeTeam === 'player' && su && su.alive && s.activeActionMode === 'smoke') {
      const inSmokeRange = (s.highlights?.smoke || []).some((pt) => pt.x === x && pt.y === y);
      if (inSmokeRange) {
        const smTiles = CombatSystem.getSmokeAffectedTiles(s, x, y);
        this.uiState.hoverSmokeTiles = smTiles.length > 0 ? smTiles : null;
      }
      if (this.renderer?.canvas) this.renderer.canvas.style.cursor = inSmokeRange ? 'crosshair' : '';
    }

    // Strictly suppressed while an outgoing shot is slewing or in flight!
    const aimLinesSuppressedNow = Boolean(
      (this.renderer?._aimLineSuppressMs || 0) > 0 ||
      this.renderer?.renderer3d?.hasActiveOutgoingAttackFx?.()
    );

    // Stage 5.2 Node 3: Grenade (2, max 2t) & RPG-7 (3, max 3t) 3D Trajectory Preview on Hover
    // Strictly backed by src/core/combat.js & src/core/map.js validation (0 duplicated formulas, 0 cost when rifle/idle!)
    const activeWpnPreviewMode = (
      !aimLinesSuppressedNow &&
      s.activeTeam === 'player' &&
      su &&
      su.alive &&
      su.team === 'player' &&
      (su.typeId === 'ass' || (hasFragPresentation(su) && this.uiState.assaultWeaponMode === 'grenade')) &&
      !su.acted &&
      !su.entrenched &&
      getAvailableCombatAp(su) > 0 &&
      !this.renderer?.renderer3d?._unitMarches?.has?.(su.uid) &&
      (s.activeActionMode === 'normal' || s.activeActionMode === 'fire_mode' || s.activeActionMode === 'fpv_launch') &&
      (this.uiState.assaultWeaponMode === 'grenade' || this.uiState.assaultWeaponMode === 'rpg') &&
      !(x === su.x && y === su.y) &&
      isInBounds(s, x, y)
    ) ? this.uiState.assaultWeaponMode : null;
    if (activeWpnPreviewMode) {
      const wpnOpts = su.typeId === 'ass' ? { weaponMode: activeWpnPreviewMode } : {};
      const aerial = isDropCrew(su.typeId, getUnitType(su.typeId));
      const pvCore = CombatSystem.previewAttack(s, su, x, y, wpnOpts);
      const effRange = CombatSystem.getEffectiveAttackRange(s, su, wpnOpts);
      const maxRange = effRange?.maxRange || (activeWpnPreviewMode === 'rpg' ? 3 : 2);
      const minRange = effRange?.minRange || 1;
      const dist = MapEngine.manhattanDist(su.x, su.y, x, y);
      const hasEnemyTarget = Boolean(isVisibleEnemy);
      const coreExec = hasEnemyTarget ? CombatSystem.canExecutePlayerAttack(s, su, x, y, wpnOpts) : null;
      const losBlocker = aerial ? null : MapEngine.findLosBlocker?.(s, su.x, su.y, x, y) || null;
      const losOk = aerial || (!losBlocker && MapEngine.hasLos(s, su.x, su.y, x, y));
      const apNeed = getWeaponActionApCost(s, su, wpnOpts?.weaponMode || 'mg');
      const hasEnoughAp = getAvailableCombatAp(su) >= apNeed;
      const targetTileObj = getTile(s, x, y);
      const isRpgBreachable = Boolean(
        activeWpnPreviewMode === 'rpg' &&
        CombatSystem.canRpgBreachTile?.(s, su, x, y)
      );
      const isAllyOccupied = Boolean(hu && hu.alive && hu.team === 'player' && hu.uid !== su.uid);
      const isEmptySolidWall = Boolean(
        !hasEnemyTarget &&
        !isRpgBreachable &&
        targetTileObj &&
        (
          targetTileObj.type === 'urban_block' ||
          (activeWpnPreviewMode !== 'grenade' && targetTileObj.type === 'building' && !pvCore?.valid)
        )
      );
      const rangeOk = dist >= minRange && dist <= maxRange;
      const coreValidForTile = hasEnemyTarget
        ? Boolean(coreExec?.valid && pvCore?.valid)
        : Boolean(rangeOk && losOk && !isAllyOccupied && !isEmptySolidWall && pvCore?.reasonKey !== 'fail.too_far' && pvCore?.reasonKey !== 'fail.no_los' && pvCore?.reasonKey !== 'fail.no_ammo');
      const isValidPreview = Boolean(coreValidForTile && hasEnoughAp);
      let blockReason = null;
      let blockerX = -1;
      let blockerY = -1;
      let hasBlocker = false;
      if (!isValidPreview) {
        if (isAllyOccupied) {
          blockReason = 'ally_occupied';
        } else if (!losOk || pvCore?.reasonKey === 'fail.no_los') {
          blockReason = 'los_blocked';
          if (losBlocker && Number.isFinite(losBlocker.x) && Number.isFinite(losBlocker.y)) {
            blockerX = losBlocker.x;
            blockerY = losBlocker.y;
            hasBlocker = true;
          }
        } else if (isEmptySolidWall) {
          blockReason = 'wall_blocked';
          blockerX = x;
          blockerY = y;
          hasBlocker = true;
        } else if (!rangeOk || pvCore?.reasonKey === 'fail.too_far') {
          blockReason = 'out_of_range';
        } else if (!hasEnoughAp || pvCore?.reasonKey === 'fail.no_ap') {
          blockReason = 'no_ap';
        } else {
          blockReason = pvCore?.reasonKey || 'blocked';
        }
      }
      this.uiState.hoverWeaponPreview = {
        weaponMode: activeWpnPreviewMode,
        unitId: su.uid,
        fromX: su.x,
        fromY: su.y,
        toX: x,
        toY: y,
        valid: isValidPreview,
        coreValid: coreValidForTile,
        blockReason,
        dist,
        maxRange,
        minRange,
        losOk,
        rangeOk,
        hasBlocker,
        blockerX,
        blockerY,
        hasEnemyTarget,
        coreReasonKey: hasEnemyTarget ? (coreExec?.reasonKey || pvCore?.reasonKey || null) : (pvCore?.reasonKey || null)
      };
    }

    // Single crisp color-coded line of fire when hovering any alive visible enemy
    // (or any valid indirect-fire target tile for mortars / indirect artillery!)
    if (!aimLinesSuppressedNow && !isBakhmutPolygonScenario(s) && s.activeTeam === 'player' && su && su.alive && (s.activeActionMode === 'normal' || s.activeActionMode === 'fpv_launch' || s.activeActionMode === 'fire_mode')) {
      const suDef = getUnitType(su.typeId);
      const isIndirectArty = Boolean(
        su.typeId === 'mor' ||
        su.typeId === 'mortar' ||
        su.typeId === 'art' ||
        su.typeId === 'mrl' ||
        suDef?.category === 'artillery' ||
        suDef?.abilities?.includes('indirect')
      );
      const isExplicitIndirectAimHover = Boolean(
        s.activeActionMode === 'fire_mode' ||
        (this.uiState.weaponExplicitUid === su.uid && this.uiState.weaponExplicitSlot === 'mg')
      );
      // Stage 2.16a Node 2.1: Empty road tiles in `normal` mode NEVER arm mortar splash/fire unless `1 МИНОМЁТ` is explicitly activated!
      const isValidIndirectTile = Boolean(
        isIndirectArty &&
        !isVisibleEnemy &&
        isExplicitIndirectAimHover
      );
      if (isVisibleEnemy || isValidIndirectTile) {
        const hoverWpnOpts = su.typeId === 'ass' ? { weaponMode: this.uiState.assaultWeaponMode || 'mg' } : null;
        const pv = CombatSystem.previewAttack(s, su, x, y, hoverWpnOpts);
        const eTile = getTile(s, x, y);
        const eCover = eTile ? (TERRAIN[eTile.type]?.cover || 0) : 0;
        const isIndirect = Boolean(
          isIndirectArty ||
          CombatSystem.unitBypassesLos?.(suDef) ||
          su.typeId === 'fpv' ||
          su.typeId === 'fpv_fiber' ||
          suDef?.abilities?.includes('drone') ||
          suDef?.category === 'drone'
        );
        const losOk = isIndirect || MapEngine.hasLos(s, su.x, su.y, x, y);
        const effRange = CombatSystem.getEffectiveAttackRange(s, su, hoverWpnOpts);
        const hoverDist = Math.abs(su.x - x) + Math.abs(su.y - y);
        const inMaxRange = hoverDist >= (effRange?.minRange ?? suDef?.minRange ?? 0) && hoverDist <= (effRange?.maxRange ?? suDef?.range ?? 0);
        if (isVisibleEnemy || inMaxRange) {
          const losBlocker = (!losOk && inMaxRange) ? (MapEngine.findLosBlocker?.(s, su.x, su.y, x, y) || null) : null;
          this.uiState.hoverLosBlocker = losBlocker;
          const assWeaponMode = (this.isSquadCamActive() && (su.typeId === 'ass' || su.typeId === 'inf'))
            ? (this.uiState.assaultWeaponMode || 'mg')
            : null;
          if (assWeaponMode === 'knife') {
            const knifeChkHov = CombatSystem.canKnifeCutFiber(s, su, x, y);
            const langH = s.lang || this.ui?.lang || 'ru';
            this.uiState.hoverFireLine = {
              fromX: su.x,
              fromY: su.y,
              toX: x,
              toY: y,
              status: knifeChkHov.ok ? 'clear' : 'blocked',
              expectedDamage: knifeChkHov.ok ? (this.uiState.hoveredEnemy?.hp || 35) : 0,
              spotterDesignated: false,
              spotterBonusDmg: 0,
              guardBoosted: false,
              guardBonusDmg: 0,
              isUrbanBreach: false,
              isIndirect: false,
              aoeRadius: 0,
              allowGroundTile: false,
              assaultWeaponMode: 'knife',
              weaponOutOfRange: !knifeChkHov.ok,
              knifeFiberOnlyBlocked: !knifeChkHov.ok,
              blockReasonText: knifeChkHov.ok ? null : t(langH, 'weapon_hint.knife_fiber_only_short'),
              blockerTile: null,
              penetration: null
            };
          } else {
          const assProfHover = (assWeaponMode && su.typeId === 'ass')
            ? this._computeAssaultWeaponProfile(s, su, x, y, pv?.expectedDamage || 0, eCover, assWeaponMode)
            : null;
          const inAttackHighlights = Array.isArray(s.highlights?.attack) && s.highlights.attack.some((a) => a && a.x === x && a.y === y);
          const hasApToFire = !(su.acted || su.attacked) && getAvailableCombatAp(su) >= getWeaponActionApCost(s, su, assWeaponMode || 'mg');
          const canFireValidTarget = Boolean(
            hasApToFire &&
            inMaxRange &&
            !assProfHover?.outOfRange &&
            (
              (isValidIndirectTile && pv && pv.valid) ||
              (pv && pv.valid && !pv.jammed && !pv.ewJammed && losOk && inAttackHighlights)
            )
          );
          if (canFireValidTarget) {
            const lineStatus = isValidIndirectTile
              ? 'clear'
              : ((eCover > 0 && !pv.isUrbanBreach) ? 'cover' : 'clear');
            const isFireSupHover = su.typeId === 'mor' || su.typeId === 'mrl' || su.typeId === 'art';
            const spotDesignatedHover = Boolean(isFireSupHover && this._isTileSpotterDesignated(x, y, this.uiState.hoveredEnemy?.uid));
            const baseHoverDmg = assProfHover ? assProfHover.expectedDamage : (pv?.expectedDamage || 0);
            const spotHoverBonus = spotDesignatedHover ? this._computeSpotterBonusDamage(baseHoverDmg) : 0;
            const guardHoverBonus = this._computeGuardDamageBonus(su.uid, baseHoverDmg + spotHoverBonus);
            this.uiState.hoverFireLine = {
              fromX: su.x,
              fromY: su.y,
              toX: x,
              toY: y,
              status: lineStatus,
              expectedDamage: baseHoverDmg + spotHoverBonus + guardHoverBonus,
              spotterDesignated: spotDesignatedHover,
              spotterBonusDmg: spotHoverBonus,
              guardBoosted: guardHoverBonus > 0,
              guardBonusDmg: guardHoverBonus,
              isUrbanBreach: Boolean(pv?.isUrbanBreach || (assWeaponMode === 'grenade' && !assProfHover?.outOfRange)),
              isIndirect: isIndirectArty,
              aoeRadius: isIndirectArty ? Math.max(1, suDef?.aoe || 1) : (suDef?.aoe || 0),
              allowGroundTile: isValidIndirectTile,
              assaultWeaponMode: assWeaponMode,
              weaponOutOfRange: false,
              blockerTile: null,
              penetration: pv?.penetration || null
            };
          }
          }
        }
      }
    }

    // Step 5: 3D Green/Red Field Engineering Placement Preview (`engineer_ap_mine`)
    if (
      s.activeTeam === 'player' &&
      su &&
      su.alive &&
      s.activeActionMode === 'engineer_ap_mine'
    ) {
      const engChk = UnitManager.canPlaceFieldEngineering(s, su, x, y, s.activeActionMode);
      this.uiState.hoverEngPreview = {
        x,
        y,
        valid: Boolean(engChk?.ok),
        mode: s.activeActionMode
      };
      if (this.renderer?.canvas) this.renderer.canvas.style.cursor = engChk?.ok ? 'crosshair' : 'not-allowed';
    }

    // Step 4: Tactical hover marker «[РПГ] ПРОЛОМ» / «[RPG] BREACH» when aiming RPG at destructible wall/gate
    if (
      !aimLinesSuppressedNow &&
      !isVisibleEnemy &&
      s.activeTeam === 'player' &&
      su &&
      su.alive &&
      (s.activeActionMode === 'normal' || s.activeActionMode === 'fire_mode') &&
      ((su.typeId === 'ass' && this.uiState.assaultWeaponMode === 'rpg') || su.typeId === 'atg') &&
      CombatSystem.canRpgBreachTile(s, su, x, y)
    ) {
      const hovTileB = getTile(s, x, y);
      this.uiState.hoverRpgBreach = {
        x,
        y,
        tileType: hovTileB?.type || 'urban_block',
        isGate: Boolean(hovTileB && (hovTileB.type === 'urban_block' || hovTileB.type === 'barricade'))
      };
      if (this.renderer?.canvas) this.renderer.canvas.style.cursor = 'crosshair';
    }

    // Show crosshair cursor in HQ support targeting modes (Satellite / Artillery / Missile) or Spotter Aim mode
    const isHqTargetMode =
      this.uiState.spotterAimMode ||
      s.activeActionMode === 'hq_satellite' ||
      s.activeActionMode === 'hq_artillery' ||
      s.activeActionMode === 'hq_missile';
    if (isHqTargetMode && this.renderer?.canvas) {
      this.renderer.canvas.style.cursor = 'crosshair';
    } else if (!aimLinesSuppressedNow && s.activeTeam === 'player' && su && su.alive && (s.activeActionMode === 'normal' || s.activeActionMode === 'recon_scan')) {
      const reconInfo = isUnarmedReconScout(su) ? computeReconHoverInfo(s, su, x, y) : null;
      if (reconInfo) {
        this.uiState.reconHoverInfo = reconInfo;
        this.uiState.reconHoverTiles = reconInfo.inRange && reconInfo.previewTiles.length > 0
          ? reconInfo.previewTiles
          : null;
      }
      const directPreview = s.activeActionMode === 'recon_scan'
        ? { action: 'recon' }
        : resolveDirectAbilityClick(s, su, x, y, this.uiState.guideStep);
      if (!this.uiState.reconHoverTiles && directPreview && directPreview.action === 'recon') {
        this.uiState.reconHoverTiles = getReconHoverPreviewTiles(s, su, x, y);
      }
      const cv = this.renderer?.canvas;
      if (cv) {
        cv.style.cursor =
          (reconInfo && reconInfo.inRange) ||
          (directPreview && (directPreview.action === 'recon' || directPreview.action === 'resupply' || directPreview.action === 'engineer_disarm' || directPreview.action === 'repair'))
            ? 'crosshair'
            : '';
      }
    }

    // Show tactical relationship arrows whenever a friendly unit is selected
    if (su && su.alive) {
      this.uiState.relationships = CombatSystem.getUnitRelationships(s, su) || null;
    } else {
      this.uiState.relationships = null;
    }

    // Hover movement path + HoMM multi-turn step boots + danger/mud safety indicator (Free Turn!)
    if (s.activeTeam === 'player' && su && su.alive && s.activeActionMode === 'normal') {
      this.uiState.coverMagnetTile = findCursorCoverMagnet(
        s,
        su,
        s.hoverTile,
        s.highlights?.move || [],
        this.uiState.smartHqAuto !== false
      );
      this.uiState.hommStepTrail = computeHoMMStepTrail(s, su, x, y, {
        getPickupAt: (gx, gy) => this._getPickupAt?.(gx, gy) || null
      });
      const reach = (s.highlights?.move || []).find((m) => m.x === x && m.y === y);
      if (reach && reach.swapUnitId == null) {
        // Dynamic Move-and-Fire Preview: compute weapon strike grid FROM this hovered green move tile
        // (STRICTLY disabled when unit already fired this turn: acted/attacked === true!)
        const hasFiredThisTurn = Boolean(su.acted || su.attacked);
        const hoverRangeWpnOpts = su.typeId === 'ass' ? { weaponMode: this.uiState.assaultWeaponMode || 'mg' } : null;
        this.uiState.hoverAttackRangeGrid = (reach.smartTier !== 'forbidden' && !hasFiredThisTurn)
          ? computeAttackRangeGrid(s, su, { x, y }, hoverRangeWpnOpts)
          : null;
        const pathRes = reach.path ? { reachable: true, path: reach.path } : MapEngine.findPath(s, su, x, y);
        const weaponAimSuppressesPath = Boolean(
          this.uiState.weaponSelectActive ||
          this.uiState.hoverWeaponPreview ||
          this.uiState.assaultWeaponMode === 'grenade' ||
          this.uiState.assaultWeaponMode === 'rpg' ||
          this.uiState.assaultWeaponMode === 'knife'
        );
        this.uiState.hoverPath = weaponAimSuppressesPath ? null : (pathRes?.path || null);
        if (weaponAimSuppressesPath) {
          this.uiState.coverMagnetTile = null;
          this.uiState.hommStepTrail = null;
          this.uiState.hoverAttackRangeGrid = null;
        }
        // Pre-click blueprint telemetry: Full Incoming Fire Fan, path-synced Overwatch danger, AP deduction preview & Armor Shielding link!
        this.uiState.hoverReachableMove = !weaponAimSuppressesPath && reach.smartTier !== 'forbidden';
        this.uiState.hoverSprintNoFire = !weaponAimSuppressesPath && Boolean(reach.isSprintNoFire);
        const fullMovePath = Array.isArray(pathRes?.path) && pathRes.path.length >= 2
          ? pathRes.path
          : [{ x: su.x, y: su.y }, { x, y }];
        let crossesObstacle = false;
        let climbCost = 0;
        for (let pi = 1; pi < fullMovePath.length; pi++) {
          const pTile = getTile(s, fullMovePath[pi].x, fullMovePath[pi].y);
          const pTerr = pTile ? TERRAIN[pTile.type] : null;
          if (pTerr?.isHeavyObstacle || pTile?.hasWreck || pTile?.hasBarricade) {
            crossesObstacle = true;
            climbCost = Math.max(climbCost, Number(pTile?.hasBarricade ? 2 : (pTerr?.footMoveCost ?? pTerr?.moveCost ?? 2)));
          }
        }
        const curApNow = Math.max(0, Math.floor(su.ap || 0));
        const nextApNow = Math.max(0, Math.floor(reach.apAfter != null ? reach.apAfter : ((su.ap || 0) - (reach.cost || 0))));
        this.uiState.hoverApPreview = (!weaponAimSuppressesPath && reach.smartTier !== 'forbidden')
          ? {
            cur: curApNow,
            next: nextApNow,
            cost: reach.cost || 0,
            isSprint: Boolean(reach.isSprintNoFire),
            crossesObstacle,
            climbCost,
            consumesFullTurn: nextApNow <= 0
          }
          : null;
        const owThreats = MapEngine.getOverwatchThreatsForPath(s, su, fullMovePath, { visibleOnly: true }) || [];
        this.uiState.hoverOverwatchThreats = owThreats.length > 0 ? owThreats : null;
        const owWatcherIds = new Set(owThreats.map((w) => w.watcherId));
        const armorShieldedHere = MapEngine.isArmorShieldedAt(s, su, x, y);
        this.uiState.hoverArmorShielded = armorShieldedHere;
        let shieldProvider = null;
        if (armorShieldedHere) {
          const prov = getAliveUnits(s, 'player').find(
            (a) => a.uid !== su.uid && a.embarkedInId == null && (a.typeId === 'tnk' || a.typeId === 'apc') && Math.abs(a.x - x) + Math.abs(a.y - y) === 1
          );
          if (prov) shieldProvider = { unitId: prov.uid, typeId: prov.typeId, x: prov.x, y: prov.y };
        }
        this.uiState.hoverArmorShieldProvider = shieldProvider;

        // Compute ALL visible/discovered enemies whose firing envelope (range + clear LOS) covers (x, y)!
        const fan = [];
        const visEnemiesAll = getAliveUnits(s, 'enemy').filter((e) => {
          if (!e || !e.alive || e.embarkedInId != null) return false;
          const eFog = s.fog?.player?.[e.y]?.[e.x] === 1;
          return Boolean(e.spotted || (!eFog && e.concealedFor?.player !== true));
        });
        for (let ei = 0; ei < visEnemiesAll.length; ei++) {
          const e = visEnemiesAll[ei];
          const ed = getUnitType(e.typeId);
          if (!ed || (ed.damage || 0) <= 0 || (ed.range || 0) <= 0 || (ed.range || 0) >= 50) continue;
          if (e.ammo != null && e.ammo <= 0) continue;
          if (e.battery != null && e.battery <= 0) continue;
          const rEff = CombatSystem.getEffectiveAttackRange(s, e);
          const distE = Math.abs(e.x - x) + Math.abs(e.y - y);
          if (distE < (rEff.minRange || 0) || distE > (rEff.maxRange || ed.range || 1)) continue;
          const isIndirect = Boolean(
            ed.abilities?.includes('indirect') ||
            ed.chassis === 'air_low' ||
            ed.chassis === 'air_high' ||
            (ed.category === 'drone' && ed.chassis !== 'naval')
          );
          if (!isIndirect && !MapEngine.hasLos(s, e.x, e.y, x, y)) continue;
          const isHeavy = e.typeId === 'tnk' || e.typeId === 'atg' || e.typeId === 'mrl' || e.typeId === 'hel';
          fan.push({
            unitId: e.uid,
            typeId: e.typeId,
            x: e.x,
            y: e.y,
            dist: distE,
            isHeavy,
            isIndirect,
            isOverwatch: owWatcherIds.has(e.uid)
          });
        }
        fan.sort((a, b) => Number(b.isOverwatch) - Number(a.isOverwatch) || Number(b.isHeavy) - Number(a.isHeavy) || a.dist - b.dist);
        this.uiState.hoverIncomingFireFan = fan.length > 0 ? fan : null;
        // RC4.2: Base hover danger warning STRICTLY on actual visible enemies with real range & LOS (`fan`),
        // never triggering false "Опасно: клетка под прицелом" on empty/safe tiles!
        const safe = fan.length === 0;
        const def = getUnitType(su.typeId);
        const tile = getTile(s, x, y);

        let threatEnemyName = '';
        if (!safe && fan[0]) {
          const leadDef = getUnitType(fan[0].typeId);
          threatEnemyName = leadDef ? t(s.lang, leadDef.nameKey) : '';
        }
        const ewDanger =
          def?.controlLink === 'radio' &&
          Boolean(CombatSystem.isTargetJammedByEw(s, su, x, y)?.jammed);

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
          threatEnemyName,
          ewDanger,
          bogRisk: mudRisk,
          mudRisk,
          outOfSupply,
          truckLeashBroken,
          truckLeashMax
        };
      } else if (s.activeActionMode === 'smoke') {
        this.uiState.hoverPath = null;
        this.uiState.hoverSafety = null;
        this.uiState.hoverAttackRangeGrid = null;
      } else {
        this.uiState.hoverPath = null;
        this.uiState.hoverSafety = null;
        this.uiState.hoverAttackRangeGrid = null;
        // Step 6.3 Strict Hover Tooltip Priority:
        //   1. Occupied by friendly squad -> "Занято союзником (<имя>)" / "Здание занято союзником (<имя>)" (NEVER ✕ НЕПРОХОДИМО / ✕ ПРЕГРАДА!)
        //   2. Blocked / impassable tile -> explicit reason in parentheses + suppress any conflicting cover bonus plate (e.g. ЗАНЯТЬ РУИНЫ)!
        const hovTileObj = getTile(s, x, y);
        const notFogged = s.fog?.player?.[y]?.[x] !== 1;
        const occAlly = getUnitAt(s, x, y);
        const isFriendlyOccupied = Boolean(
          occAlly && occAlly.alive && occAlly.team === 'player' && occAlly.uid !== su.uid
        );
        if (isFriendlyOccupied && hovTileObj) {
          const allyDef = getUnitType(occAlly.typeId);
          const allyName = allyDef ? t(s.lang, allyDef.nameKey) : '';
          this.uiState.hommStepTrail = null;
          const nearby = Math.abs(su.x - x) + Math.abs(su.y - y) <= 3;
          const swapCheck = nearby ? UnitManager.canSwapUnits(s, su, occAlly) : null;
          if (swapCheck?.ok && reach?.swapUnitId === occAlly.uid) {
            this.uiState.hoverSwapTarget = {
              x,
              y,
              unitId: occAlly.uid,
              allyName,
              costA: swapCheck.costA,
              costB: swapCheck.costB
            };
            if (this.renderer?.canvas) this.renderer.canvas.style.cursor = 'pointer';
          } else if (swapCheck && !swapCheck.ok) {
            this.uiState.hoverSwapRefusal = {
              x,
              y,
              unitId: occAlly.uid,
              allyName,
              reason: swapCheck.reason || 'invalid',
              reasonKey: swapCheck.reasonKey || 'swap.err_invalid'
            };
          } else if (hovTileObj.type === 'building') {
            this.uiState.hoverInaccessibleBuilding = {
              x,
              y,
              kind: 'building_ally',
              textKey: 'hover.bldg_occupied_ally',
              params: { unit: allyName }
            };
          } else {
            this.uiState.hoverBlockedTile = {
              x,
              y,
              kind: 'ally_occupied',
              reasonKey: 'hover.tile_occupied_ally',
              params: { unit: allyName },
              isImpassable: false,
              isAdjacentOrDiag: false,
              tileType: hovTileObj.type
            };
          }
        } else {
          if (
            notFogged &&
            !this.uiState.hoveredEnemy &&
            hovTileObj &&
            (hovTileObj.type === 'building' || hovTileObj.type === 'urban_block') &&
            !(su.x === x && su.y === y)
          ) {
            const diag = diagnoseBuildingClick(s, su, x, y);
            if (diag) {
              const keyMap = {
                vehicle_building: 'hover.bldg_vehicle',
                building_need_ap: 'hover.bldg_need_ap',
                building_ally: 'hover.bldg_occupied',
                building_enemy: 'hover.bldg_occupied',
                urban_block_sealed: 'hover.bldg_impassable',
                sapper_street: 'hover.bldg_impassable',
                building_blocked: 'hover.bldg_blocked'
              };
              this.uiState.hoverInaccessibleBuilding = {
                x,
                y,
                kind: diag.kind,
                textKey: keyMap[diag.kind] || 'hover.bldg_blocked',
                params: diag.params || {}
              };
            }
          }
          // Explicit RED ground-level blocked cut-off before click on impassable or adjacent/diagonal obstacle tiles
          // RC4.4: FPV / Fiber-FPV strike over buildings — NEVER emit `✕ ПРЕГРАДА (Угол здания)` on diagonal corners or attackable tiles!
          const isSelectedFpvUnit = su.typeId === 'fpv' || su.typeId === 'fpv_fiber';
          const isValidAttackHere = (s.highlights?.attack || []).some((a) => a.x === x && a.y === y);
          if (notFogged && !this.uiState.hoveredEnemy && !isValidAttackHere && hovTileObj && !(su.x === x && su.y === y)) {
            const stepCostHere = MapEngine.getMoveCost(s, su, x, y);
            const dxS = Math.abs(x - su.x);
            const dyS = Math.abs(y - su.y);
            const chebS = Math.max(dxS, dyS);
            const isImpassable = !Number.isFinite(stepCostHere);
            // RC4.5: Never falsely flag bare passable asphalt/road as blocked just because remaining AP < 2-step diagonal cost.
            let isAdjOrDiagBlocked = false;
            if (!isSelectedFpvUnit && dxS === 1 && dyS === 1) {
              const cA = MapEngine.getMoveCost(s, su, su.x, y);
              const cB = MapEngine.getMoveCost(s, su, x, su.y);
              const tA = getTile(s, su.x, y);
              const tB = getTile(s, x, su.y);
              const cornerObstructed =
                !Number.isFinite(cA) ||
                !Number.isFinite(cB) ||
                tA?.type === 'building' || tA?.type === 'urban_block' || tA?.type === 'water' ||
                tB?.type === 'building' || tB?.type === 'urban_block' || tB?.type === 'water';
              if (cornerObstructed) isAdjOrDiagBlocked = true;
            } else if (!isSelectedFpvUnit && chebS === 1 && isImpassable) {
              isAdjOrDiagBlocked = true;
            }
            if (isImpassable || isAdjOrDiagBlocked) {
              let reasonKey = this.uiState.hoverInaccessibleBuilding?.textKey || null;
              if (!reasonKey) {
                if (hovTileObj.type === 'water') {
                  reasonKey = 'hover.tile_impassable_water';
                } else if (!isSelectedFpvUnit && dxS === 1 && dyS === 1) {
                  const tA = getTile(s, su.x, y);
                  const tB = getTile(s, x, su.y);
                  const hasCornerBldg = Boolean(
                    (tA && (tA.type === 'building' || tA.type === 'urban_block')) ||
                    (tB && (tB.type === 'building' || tB.type === 'urban_block'))
                  );
                  const hasCornerWater = Boolean(tA?.type === 'water' || tB?.type === 'water');
                  reasonKey = hasCornerBldg
                    ? 'hover.tile_blocked_corner'
                    : (hasCornerWater ? 'hover.tile_blocked_water_corner' : 'hover.tile_blocked_diag');
                } else if (isImpassable) {
                  reasonKey = 'hover.tile_blocked';
                } else {
                  reasonKey = 'hover.tile_blocked_wall';
                }
              }
              this.uiState.hoverBlockedTile = {
                x,
                y,
                kind: 'blocked',
                reasonKey,
                params: this.uiState.hoverInaccessibleBuilding?.params || {},
                isImpassable,
                isAdjacentOrDiag: isAdjOrDiagBlocked,
                tileType: hovTileObj.type
              };
            }
          }
          // Step 6.3 Strict Exclusivity: NEVER show a cover bonus tip ("ЗАНЯТЬ РУИНЫ") on a blocked tile!
          if (this.uiState.hoverBlockedTile || this.uiState.hoverInaccessibleBuilding) {
            const tip = this.uiState.hommStepTrail?.tip;
            if (tip && tip.x === x && tip.y === y) {
              this.uiState.hommStepTrail = null;
            }
          }
        }
      }
    } else {
      this.uiState.hoverPath = null;
      this.uiState.hommStepTrail = null;
      this.uiState.hoverSafety = null;
      this.uiState.hoverAttackRangeGrid = null;
    }

    // Stage 5.11 Node 2.3: Single compact tactical route badge anchored cleanly at target tile
    // (clear AP cost e.g. "2 ОД" / "2 AP", plus ONE muted crimson warning icon when passing through intercept — zero yellow triangle, zero duplicate plaques!)
    if (su && su.alive && s.activeTeam === 'player') {
      const suDef = getUnitType(su.typeId);
      const projTile = this.renderer?.renderer3d?.projectTileToScreen?.(s, x, y, 0.05);
      const sx = (projTile && projTile.visible) ? Math.round(projTile.x) : (this._lastHoverScreen?.x ?? 200);
      const sy = (projTile && projTile.visible) ? Math.round(projTile.y) : (this._lastHoverScreen?.y ?? 180);
      const hs = this.uiState.hoverSafety;
      const radioAttackJammed = Boolean(
        this.uiState.hoveredEnemy &&
        suDef?.controlLink === 'radio' &&
        (s.highlights?.attack || []).some((a) => a.x === x && a.y === y) &&
        CombatSystem.isTargetJammedByEw(s, su, x, y)?.jammed
      );
      const apPrev = this.uiState.hoverApPreview;
      const routeApCost = Number(apPrev?.cost) || 0;
      const showCursorAp = Boolean(
        this.uiState.hoverReachableMove &&
        apPrev &&
        routeApCost > 0
      );
      const hPath = Array.isArray(this.uiState.hoverPath) ? this.uiState.hoverPath : null;
      const pathUnderIntercept = Boolean(
        hPath && hPath.length >= 2 &&
        hPath.some((p, pi) => pi >= 1 && this.renderer?.renderer3d?._isTileUnderEnemyIntercept?.(s, p.x, p.y))
      );
      const routeDangerous = Boolean(
        (hs && !hs.safe) ||
        (Array.isArray(this.uiState.hoverOverwatchThreats) && this.uiState.hoverOverwatchThreats.length > 0) ||
        pathUnderIntercept
      );
      const inaccHov = this.uiState.hoverInaccessibleBuilding;
      const blkHov = this.uiState.hoverBlockedTile;
      const hoverRefusalTxt = (inaccHov && inaccHov.x === x && inaccHov.y === y && inaccHov.textKey)
        ? t(s.lang, inaccHov.textKey, inaccHov.params || {})
        : (blkHov && blkHov.x === x && blkHov.y === y && blkHov.kind !== 'ally_occupied')
          ? t(s.lang, blkHov.reasonKey || 'hover.tile_blocked', blkHov.params || {})
          : '';
      this.uiState._cursorApPillActive = false;
      this.uiState._cursorApPillDanger = false;
      // Stage 2.16a Node 3.2 + Stage 2.18a Node 2.3: Total silence for hover step/refusal pills during HQ strike cam lock, HQ modes,
      // projectile flight, marches, enemy turn, AND whenever the 3D ray `camEye -> tileCenter` is occluded by a building wall in SquadCam!
      const hovOccludedByWallInSq = Boolean(
        this.isSquadCamActive() &&
        this.renderer?.renderer3d?.isSquadCamTileBadgeOccludedByWall?.(s, x, y, 0.40)
      );
      const suppressHoverPillNow = Boolean(
        hovOccludedByWallInSq ||
        this.aiRunning ||
        s.activeTeam !== 'player' ||
        this._isHqStrikeCamLocked() ||
        this.uiState?.executingHqId ||
        s.activeActionMode === 'hq_resupply' ||
        s.activeActionMode === 'hq_artillery' ||
        s.activeActionMode === 'hq_missile' ||
        s.activeActionMode === 'hq_satellite' ||
        this.renderer?.renderer3d?.hasActiveOutgoingAttackFx?.() ||
        (su && this.renderer?.renderer3d?._unitMarches?.has?.(su.uid))
      );
      if (suppressHoverPillNow) {
        this.uiState._cursorApPillText = '';
        this.ui.updateHoverWarning(0, 0, '');
      } else if (radioAttackJammed) {
        this.ui.updateHoverWarning(0, 0, t(s.lang, 'warn.ew_attack'), 'ew', { dangerIcon: false, anchorAtTile: false });
      } else if (this.uiState.beginnerMode && hs?.ewDanger) {
        this.ui.updateHoverWarning(0, 0, t(s.lang, 'warn.ew_dome'), 'ew', { dangerIcon: false, anchorAtTile: false });
      } else if (showCursorAp && projTile && projTile.visible) {
        const displayCost = Number.isInteger(routeApCost) ? routeApCost : Number(routeApCost.toFixed(1));
        const pillText = t(s.lang, 'telemetry.move_cost_hint', { cost: displayCost });
        // Stage 2.13b-fix3 Node 3: Short AP price pill ("1–5 ОД") anchored strictly above the projected 3D tile center (0 cursor jitter!)
        const pillTone = 'ap';
        this.ui.updateHoverWarning(sx, sy, pillText, pillTone, { dangerIcon: routeDangerous, anchorAtTile: true });
        this.uiState._cursorApPillActive = true;
        this.uiState._cursorApPillText = pillText;
        this.uiState._cursorApPillTone = pillTone;
        this.uiState._cursorApPillDanger = routeDangerous;
      } else if (hoverRefusalTxt) {
        // Stage 2.13b-fix3 Node 3: All hover refusal/blocked messages go strictly to the fixed top slot below the compass!
        this.uiState._cursorApPillText = '';
        this.ui.updateHoverWarning(0, 0, hoverRefusalTxt, 'danger', { dangerIcon: false, anchorAtTile: false });
      } else if (su && (su.typeId === 'mor' || su.typeId === 'mortar') && Math.floor((su.ap || 0) + 1e-6) > 0 && !this.uiState.hoverFireLine) {
        const effRM = CombatSystem.getEffectiveAttackRange(s, su, null);
        const dMorH = MapEngine.manhattanDist(su.x, su.y, x, y);
        const fogH = s.fog?.player?.[y]?.[x] === 1;
        const smH = Boolean(MapEngine.isTileSmoked?.(s, x, y));
        const hasAnySmokeH = Array.isArray(s.smokeTiles) && s.smokeTiles.some((sm) => sm && (sm.expiresTurn == null || sm.expiresTurn >= (s.turn || 1)));
        if (dMorH >= (effRM?.minRange ?? 2) && dMorH <= (effRM?.maxRange ?? 6) && (smH || (fogH && hasAnySmokeH) || fogH)) {
          const mHoverMsg = (smH || hasAnySmokeH)
            ? t(s.lang, 'hud6a.mortar_tile_smoke_no_spot')
            : t(s.lang, 'hud6a.mortar_tile_unspotted');
          this.uiState._cursorApPillText = '';
          this.ui.updateHoverWarning(0, 0, mHoverMsg, 'warn', { dangerIcon: false, anchorAtTile: false });
        } else {
          this.uiState._cursorApPillText = '';
          this.ui.updateHoverWarning(0, 0, '');
        }
      } else {
        this.uiState._cursorApPillText = '';
        this.ui.updateHoverWarning(0, 0, '');
      }
    } else {
      this.uiState._cursorApPillActive = false;
      this.uiState._cursorApPillDanger = false;
      this.ui.updateHoverWarning(0, 0, '');
    }
  }

  /**
   * Stage 2.18a Node 2.3: Auto-clear hovered tile, route/AP/swap/fire previews, and DOM `#hover-warn-pill`
   * on every manual camera rotation (`Q/E`, HUD rotate buttons, or orbit step) so 2D badges never stick to blind building facades!
   */
  clearHoverOnCameraRotate() {
    const s = this.state;
    const hadAnyHover = Boolean(
      s?.hoverTile != null ||
      this._lastHoverScreen != null ||
      this.uiState?.hoverPath != null ||
      this.uiState?.hommStepTrail != null ||
      this.uiState?.hoverReachableMove ||
      this.uiState?.hoverAttackRangeGrid != null ||
      this.uiState?.hoverIncomingFireFan != null ||
      this.uiState?.hoverOverwatchThreats != null ||
      this.uiState?.hoverSwapTarget != null ||
      this.uiState?.hoverSwapRefusal != null ||
      this.uiState?.hoverBlockedTile != null ||
      this.uiState?.hoverFireLine != null ||
      this.uiState?.hoverWeaponPreview != null ||
      this.uiState?.hoverRpgBreach != null ||
      this.uiState?.hoveredEnemy != null
    );
    if (s) {
      setHoverTile(s, null);
    }
    this._lastHoverScreen = null;
    if (this.uiState) {
      this.uiState.hoverPath = null;
      this.uiState.hommStepTrail = null;
      this.uiState.hoverReachableMove = false;
      this.uiState.hoverApPreview = null;
      this.uiState.hoverSafety = null;
      this.uiState.hoverAttackRangeGrid = null;
      this.uiState.hoverIncomingFireFan = null;
      this.uiState.hoverOverwatchThreats = null;
      this.uiState.hoverSwapTarget = null;
      this.uiState.hoverSwapRefusal = null;
      this.uiState.hoverBlockedTile = null;
      this.uiState.hoverInaccessibleBuilding = null;
      this.uiState.hoverFireLine = null;
      this.uiState.hoverWeaponPreview = null;
      this.uiState.hoverRpgBreach = null;
      this.uiState.hoveredEnemy = null;
      this.uiState._cursorApPillActive = false;
      this.uiState._cursorApPillText = '';
      this.uiState._cursorApPillDanger = false;
    }
    this.ui?.updateHoverWarning?.(0, 0, '');
    if (hadAnyHover && this.renderer?.renderer3d) {
      this.renderer.renderer3d._overlaySig = '';
    }
  }

  // ── Canvas Mouse / Keyboard Input ──

  _bindCanvasInput(canvas) {
    if (!canvas) return;
    let dragging = false;
    let dragged = false;
    let dragResetTimer = null;
    let lastX = 0;
    let lastY = 0;

    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0) {
        // Guarantee a fresh left-click is NEVER swallowed by a prior MMB/RMB camera orbit drag!
        dragging = false;
        dragged = false;
        if (dragResetTimer) {
          clearTimeout(dragResetTimer);
          dragResetTimer = null;
        }
        return;
      }
      if (e.button === 1 || e.button === 2) {
        dragging = true;
        dragged = false;
        if (dragResetTimer) {
          clearTimeout(dragResetTimer);
          dragResetTimer = null;
        }
        lastX = e.clientX;
        lastY = e.clientY;
        this.renderer?.setSquadCamEdgePointer?.(0.5, 0.5, false);
        e.preventDefault();
      }
    });

    // Stage 2.23m Node 2.4: Strict HUD Hover Shield — clear stale map hoverTile & hide #hover-warn-pill immediately
    // whenever pointer is over ANY HUD element (`e.target !== canvas`, including `#hud6a-cam-dock`, roster, cards, buttons)!
    const clearMapHoverForHud = () => {
      this._pointerOverHudOverlay = true;
      if (this.ui) this.ui._pointerOverHudOverlay = true;
      if (this._hoverMoveRafId) {
        cancelAnimationFrame(this._hoverMoveRafId);
        this._hoverMoveRafId = 0;
      }
      this._pendingHoverPt = null;
      this.uiState.hoverPointerActive = false;
      this.uiState._cursorApPillActive = false;
      this.uiState._cursorApPillText = '';
      this.ui?.updateHoverWarning?.(0, 0, '');
      const hwp = typeof document !== 'undefined' ? document.getElementById('hover-warn-pill') : null;
      if (hwp) hwp.classList.add('hidden');
      if (this.state && this.state.hoverTile) {
        this._lastHoverKey = '';
        setHoverTile(this.state, null);
        this._updateHoverContext();
        this.ui?.updateHud?.(this.state, this.uiState);
      } else {
        this.ui?.syncHud6aUnitHoverCard?.(this.state, this.uiState, this.renderer?.renderer3d || null);
      }
    };
    if (typeof document !== 'undefined' && !this._hudOverlayHoverBound) {
      this._hudOverlayHoverBound = true;
      for (const hudId of [
        'hud6a-cam-dock', 'hud6a-top-bar', 'hud6a-minimap-box', 'hud6a-bottom-left',
        'hud6a-bottom-actions', 'hud6a-squad-strip', 'hud6a-end-turn',
        'hud6a-bc', 'hud6a-br', 'hud6a-tr', 'hud6a-tc', 'hud6a-minimap'
      ]) {
        const el = document.getElementById(hudId);
        if (el) {
          el.addEventListener('pointerenter', clearMapHoverForHud);
          el.addEventListener('pointermove', clearMapHoverForHud);
          el.addEventListener('mousemove', clearMapHoverForHud);
          el.addEventListener('pointerdown', clearMapHoverForHud);
        }
      }
      window.addEventListener('pointermove', (ev) => {
        if (!this.inGame) return;
        if (ev.target && ev.target !== canvas) {
          clearMapHoverForHud();
        }
      }, { passive: true, capture: true });
      window.addEventListener('mousemove', (ev) => {
        if (!this.inGame) return;
        if (ev.target && ev.target !== canvas) {
          clearMapHoverForHud();
        }
      }, { passive: true, capture: true });
    }

    canvas.addEventListener('mousemove', (e) => {
      if (!this.state || !this.renderer) return;
      if (e.target && e.target !== canvas) {
        clearMapHoverForHud();
        return;
      }
      this._pointerOverHudOverlay = false;
      if (this.ui) this.ui._pointerOverHudOverlay = false;
      if (dragging) {
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        if (Math.abs(dx) > 2 || Math.abs(dy) > 2) dragged = true;
        if (this.uiState.graphicsMode === '3d' && (e.buttons & 2) !== 0) {
          if (this.isSquadCamActive()) {
            // Stage 2.18b Node 1.1: Smooth continuous 360° free SquadCam RMB turntable for infantry, tanks & UAVs (0 angle block, 0 90° snap!)
            this.renderer?.adjustSquadCamOrbit?.(-dx * 0.0075, 0);
          } else {
            this.renderer.orbit3D(-dx * 0.0075, dy * 0.0055, true);
          }
        } else if (!this.isSquadCamActive()) {
          this.renderer.panBy(-dx, -dy, this.state);
          this.renderer?.renderer3d?.markOverviewManualPan?.(true);
        }
        lastX = e.clientX;
        lastY = e.clientY;
        return;
      }

      const nowRectMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      let rect = this._cachedCanvasRect;
      if (!rect || (nowRectMs - (this._cachedCanvasRectTs || 0)) > 250) {
        rect = canvas.getBoundingClientRect();
        this._cachedCanvasRect = rect;
        this._cachedCanvasRectTs = nowRectMs;
      }
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      // Mouse cursor & screen-edge movement NEVER drifts SquadCam yaw!
      this._compositeRecorder?.setCursorPosition(
        sx / Math.max(1, rect.width),
        sy / Math.max(1, rect.height),
        true
      );
      // Stage 3: Gentle optional mouse steering during live In-World 3D FPV Strike Cam!
      if (this.renderer.renderer3d?.isFpvCamActive?.()) {
        const nx = (sx / Math.max(1, rect.width)) * 2 - 1;
        const ny = (sy / Math.max(1, rect.height)) * 2 - 1;
        this.renderer.renderer3d.setFpvSteer(nx, ny);
        return;
      }
      if (this.ui?._rosterHoveredUid != null) {
        this.ui.clearRosterHoverCard?.();
      }
      this._lastHoverScreen = { x: sx, y: sy };
      this.uiState.hoverClientX = e.clientX;
      this.uiState.hoverClientY = e.clientY;
      this.uiState.hoverPointerActive = true;
      // Stage 2.12z Node 1: Coalesce high-frequency mousemove raycast + hover context + HUD updates to 1x per animation frame
      // (and never re-run full _updateHoverContext on every pixel when tile key has not changed!).
      this._pendingHoverPt = { sx, sy, clientX: e.clientX, clientY: e.clientY };
      if (!this._hoverMoveRafId) {
        this._hoverMoveRafId = requestAnimationFrame(() => {
          this._hoverMoveRafId = 0;
          const pt = this._pendingHoverPt;
          if (!pt || !this.state || !this.renderer || this._pointerOverHudOverlay) return;
          const tile = this._resolveAdviceAwareTile(pt.sx, pt.sy, true);
          const key = tile ? `${tile.x},${tile.y}` : '';
          if (key !== this._lastHoverKey) {
            this._lastHoverKey = key;
            setHoverTile(this.state, tile);
            this._updateHoverContext();
            this.ui.updateHud(this.state, this.uiState);
          } else {
            this.ui?.syncHud6aUnitHoverCardPosition?.(pt.clientX, pt.clientY);
          }
        });
      }
    });

    window.addEventListener('mouseup', () => {
      const wasDragging3d = Boolean(dragging && dragged && this.uiState?.graphicsMode === '3d');
      dragging = false;
      this._squadRmbOrbitAccum = 0;
      if (wasDragging3d) {
        this.renderer?.renderer3d?.freezeManualCameraPoseOnRelease?.(this.state, this.uiState);
      }
      if (dragged) {
        if (dragResetTimer) clearTimeout(dragResetTimer);
        dragResetTimer = setTimeout(() => {
          dragged = false;
          dragResetTimer = null;
        }, 120);
      }
    });

    canvas.addEventListener('mouseleave', () => {
      dragging = false;
      if (this._hoverMoveRafId) {
        cancelAnimationFrame(this._hoverMoveRafId);
        this._hoverMoveRafId = 0;
      }
      this._pendingHoverPt = null;
      this.uiState.hoverPointerActive = false;
      if (dragged) {
        if (dragResetTimer) clearTimeout(dragResetTimer);
        dragResetTimer = setTimeout(() => {
          dragged = false;
          dragResetTimer = null;
        }, 120);
      }
      this.renderer?.setSquadCamEdgePointer?.(0.5, 0.5, false);
      this.ui.updateHoverWarning?.(0, 0, '');
      if (this.state) {
        this._lastHoverKey = '';
        setHoverTile(this.state, null);
        this._updateHoverContext();
        this.ui.updateHud(this.state, this.uiState);
      }
    });

    canvas.addEventListener('click', (e) => {
      if (!this.state || !this.renderer) return;
      if (this._autoBattleActive && this.state.activeTeam === 'player') return;
      if (dragged) {
        dragged = false;
        return;
      }
      if (this.renderer.isPreBattleFlyoverActive?.()) {
        this.skipPreBattleFlyover();
        return;
      }
      if (this.renderer.isDuelCamActive?.()) {
        this.renderer.skipDuelCam();
        return;
      }
      if (this.renderer.isStoryMoveCamActive?.()) {
        this.renderer.skipStoryMoveCam();
        return;
      }
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      this._compositeRecorder?.setCursorPosition(
        sx / Math.max(1, rect.width),
        sy / Math.max(1, rect.height),
        true
      );
      // Clickable off-screen enemy edge marker: gently pan to off-screen enemies without changing zoom!
      const edgeHit = this.renderer?.hitTestEdgeEnemyMarker?.(sx, sy);
      if (edgeHit) {
        soundEngine.playUiClick();
        const cam3d = this.renderer?.renderer3d?.camera;
        const prevDist = cam3d?.userCameraDistance ?? cam3d?.goalDistance ?? null;
        this.renderer.centerOn(edgeHit.targetX, edgeHit.targetY, this.state, false);
        if (cam3d && prevDist != null && Number.isFinite(prevDist)) {
          cam3d.goalDistance = prevDist;
          cam3d.restoreUserCameraDistance?.();
        }
        return;
      }
      const tile = this._resolveAdviceAwareTile(sx, sy, false);
      if (tile) {
        this._handleMapClick(tile.x, tile.y, sx, sy, { altKey: Boolean(e.altKey) });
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
      if (this.uiState.spotterAimMode) {
        this.uiState.spotterAimMode = false;
        if (this.renderer?.canvas) this.renderer.canvas.style.cursor = '';
        this.ui.updateHud(this.state, this.uiState);
        return;
      }
      if (this.state.pendingCombat) {
        this.cancelCombat();
        return;
      }
      if (this.state.activeActionMode !== 'normal' || this.uiState.guideOnDemand) {
        this.dismissGuide();
        return;
      }
      // In SquadCam, RMB is reserved for camera orbit/look-around: never deselect active squad & hide dock/Knife slot!
      if (this.isSquadCamActive()) {
        return;
      }
      this._clearSelectionAndPreviews();
    });

    window.addEventListener(
      'wheel',
      (e) => {
        if (!this.renderer || !this.inGame) return;
        // Never zoom map while scrolling inside an open settings/briefing/help modal or scrollable overlay
        if (typeof document !== 'undefined') {
          const openModal = document.querySelector('.modal-backdrop:not(.hidden), #settings-modal:not(.hidden)');
          if (openModal) return;
          const targetEl = e.target;
          if (targetEl?.closest?.('.modal-backdrop, .modal-card, #settings-modal, #briefing-modal, #help-modal, .combat-log-drawer, textarea, select')) {
            return;
          }
        }
        e.preventDefault();
        // Stage 2.23m Node 2.4: Clear hoverTile & hide #hover-warn-pill immediately during active wheel zoom or over HUD!
        clearMapHoverForHud();
        if (e.target === canvas) {
          this._pointerOverHudOverlay = false;
          if (this.ui) this.ui._pointerOverHudOverlay = false;
        }
        // Stage 2.23e Node 1: Wheel ALWAYS scales strictly axially within active camera mode (Overview or SquadCam),
        // 100% independent of mouse cursor clientX/clientY and NEVER switching modes!
        const r3d = this.renderer?.renderer3d;
        const notches = Math.max(0.5, Math.min(3.0, Math.abs(e.deltaY || 0) / 120));
        const stepF = Math.pow(1.095, notches);
        const factor = e.deltaY < 0 ? stepF : (1 / stepF);
        if (this.uiState.graphicsMode === '3d' && r3d?.available) {
          if (this.isSquadCamActive()) {
            r3d.adjustSquadCamZoom?.(factor);
          } else {
            r3d.zoomOverviewAtCursor?.(factor, null, null, this.state, { fromDock: false });
          }
          this.ui?.syncCamDockZoomLimits?.(r3d.getCameraZoomLimitState?.(this.state));
          return;
        }
        const rect = canvas.getBoundingClientRect();
        this.renderer.zoomBy(factor, e.clientX - rect.left, e.clientY - rect.top, this.state);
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
        this.renderer?.renderer3d?.markOverviewManualPan?.(true);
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
    if (this._autoBattleActive && (e.key === 'Escape' || e.code === 'Space')) {
      e.preventDefault();
      this.stopAutoBattleWithCleanReturn();
      return;
    }
    if (this.ui?.isIntelMapOpen?.()) {
      if (e.key === 'Escape' || e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        this.closeIntelMap();
      }
      return;
    }
    if (e.key === 'Escape' && this._cinemaDemo?.active) {
      e.preventDefault();
      this.returnToMenu();
      return;
    }
    if (this.ui.isSettingsOpen?.()) {
      if (e.key === 'Escape') {
        e.preventDefault();
        this.ui.hideSettingsModal();
      }
      return;
    }
    if (e.code === 'F3' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      this.ui.toggleDevTopBar?.();
      return;
    }
    if (this.ui.isCheatSheetOpen?.()) {
      if (e.key === 'Escape' || e.code === 'KeyH') {
        e.preventDefault();
        this.ui.hideCheatSheet();
      }
      return;
    }
    if (this.ui?.isCareerOpen?.()) {
      if (e.key === 'Escape') {
      if (this._autoBattleActive) {
        e.preventDefault();
        this.stopAutoBattleWithCleanReturn();
        return;
      }
      if (this._cinemaDemo?.active) {
        this.returnToMenu();
        return;
      }
        e.preventDefault();
        this.ui.hideCareerProfile();
      }
      return;
    }
    if (hangar3d.isOpen) {
      if (e.key === 'Escape') {
      if (this._autoBattleActive) {
        e.preventDefault();
        this.stopAutoBattleWithCleanReturn();
        return;
      }
      if (this._cinemaDemo?.active) {
        this.returnToMenu();
        return;
      }
        e.preventDefault();
        hangar3d.close();
      }
      return;
    }
    if (tacticalPuzzles.isOpen) {
      if (e.key === 'Escape') {
      if (this._autoBattleActive) {
        e.preventDefault();
        this.stopAutoBattleWithCleanReturn();
        return;
      }
      if (this._cinemaDemo?.active) {
        this.returnToMenu();
        return;
      }
        e.preventDefault();
        tacticalPuzzles.close();
      } else if (e.code === 'KeyV') {
        e.preventDefault();
        tacticalPuzzles.toggleFlir();
      }
      return;
    }
    if (e.code === 'KeyH' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (this.inGame && this.state && !this.state.over && this.state.activeTeam === 'player' && !this.aiRunning && !this._cinemaDemo?.active) {
        const selH = getSelectedUnit(this.state);
        if (selH && selH.alive && selH.team === 'player' && !selH.critWounded) {
          if (UnitManager.canUseMedkit(selH)) {
            e.preventDefault();
            this.handleUnitActionButton('field_bandage');
            return;
          }
          const hasAdjCritH = (this.state.units || []).some(
            (a) => a && a.alive && a.critWounded && a.team === selH.team && a.uid !== selH.uid && Math.abs(a.x - selH.x) + Math.abs(a.y - selH.y) === 1
          );
          if (hasAdjCritH) {
            e.preventDefault();
            this.handleUnitActionButton('field_stabilize');
            return;
          }
        }
      }
      // Stage 2.47 (?v=247a): Legacy KeyH tutorial/cheatsheet popup disabled; KeyH remains combat bandage/stabilize only.
      return;
    }
    if (!this.inGame || !this.state) return;
    if (this._demo3dCtrl?.isActive?.()) {
      if (e.code === 'Space' || e.key === ' ' || e.key === 'Escape') {
        e.preventDefault();
        this._demo3dCtrl.skip(e.key === 'Escape' ? 'escape' : 'space');
        return;
      }
    }
    if (this.renderer?.isPreBattleFlyoverActive?.()) {
      if (e.code === 'Space' || e.key === ' ' || e.code === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        this.skipPreBattleFlyover();
      }
      return;
    }
    if (this.renderer?.isDuelCamActive?.()) {
      if (e.code === 'Space' || e.code === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        this.renderer.skipDuelCam();
      }
      return;
    }
    if (this.renderer?.isStoryMoveCamActive?.()) {
      if (e.code === 'Space' || e.code === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        this.renderer.skipStoryMoveCam();
      }
      return;
    }
    if (this.ui.isBattleGuideOpen?.()) {
      this.ui.handleBattleGuideKeyDown(e);
      return;
    }
    if (this.ui.isOpsBriefingOpen?.()) {
      if (e.code === 'Space' || e.code === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        soundEngine.playAdvisorPtt();
        this.ui.hideOpsBriefing();
      }
      return;
    }
    if (this.ui.isEndTurnGuardOpen?.()) {
      if (e.key === 'Escape') {
      if (this._autoBattleActive) {
        e.preventDefault();
        this.stopAutoBattleWithCleanReturn();
        return;
      }
      if (this._cinemaDemo?.active) {
        this.returnToMenu();
        return;
      }
        e.preventDefault();
        this.ui.hideEndTurnGuard();
      }
      return;
    }
    // Stage 3: Strict Enemy Turn anti-spam guard — block Space, Esc, Tab, Enter & Z during AI turn
    // so turn queue NEVER desyncs and End Turn button NEVER hangs!
    if (this.aiRunning || this.state.activeTeam !== 'player') {
      if (e.key === 'Escape' && this._autoBattleActive) {
        e.preventDefault();
        this.stopAutoBattleWithCleanReturn();
        return;
      }
      if (e.code === 'Space' || e.key === 'Escape' || e.code === 'Tab' || e.code === 'Enter' || e.code === 'KeyZ') {
        e.preventDefault();
        return;
      }
    }
    if (e.code === 'KeyZ' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      this.undoLastStep();
      return;
    }
    if ((e.code === 'KeyF' || e.code === 'KeyG') && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const selF = !this._cinemaDemo?.active && this.state.activeTeam === 'player' && !this.aiRunning && !this.state.over
        ? getSelectedUnit(this.state)
        : null;
      if (
        selF &&
        selF.alive &&
        selF.team === 'player' &&
        !getUnitType(selF.typeId)?.staticObj &&
        selF.typeId !== 'fpv' &&
        selF.typeId !== 'fpv_fiber' &&
        getUnitType(selF.typeId)?.category !== 'drone'
      ) {
        e.preventDefault();
        this.holdCurrentUnitPosition(selF.uid);
      }
      return;
    }
    if ((e.code === 'KeyM' || e.code === 'KeyH') && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const selE = !this._cinemaDemo?.active && this.state.activeTeam === 'player' && !this.aiRunning && !this.state.over
        ? getSelectedUnit(this.state)
        : null;
      if (selE && selE.alive && selE.team === 'player' && !selE.critWounded) {
        if (e.code === 'KeyM' && (selE.apMineCharges || 0) > 0) {
          e.preventDefault();
          this.handleUnitActionButton('engineer_ap_mine');
          return;
        }
        if (e.code === 'KeyH') {
          if (UnitManager.canUseMedkit(selE)) {
            e.preventDefault();
            this.handleUnitActionButton('field_bandage');
            return;
          }
          const hasAdjC = (this.state.units || []).some((a) => a && a.alive && a.critWounded && a.team === selE.team && a.uid !== selE.uid && Math.abs(a.x - selE.x) + Math.abs(a.y - selE.y) === 1);
          if (hasAdjC) {
            e.preventDefault();
            this.handleUnitActionButton('field_stabilize');
            return;
          }
        }
      }
    }
    if (e.code === 'KeyV' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      if (e.shiftKey) {
        this.toggleCameraMode();
      } else {
        this.toggleSquadCam();
      }
      return;
    }
    if (e.code === 'KeyB' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && this.uiState.graphicsMode === '3d') {
      e.preventDefault();
      this.toggleGlobalBuildingCutaway();
      return;
    }
    if (e.code === 'KeyX' && !e.ctrlKey && !e.altKey && !e.metaKey && this.uiState.graphicsMode === '3d') {
      e.preventDefault();
      this.cycleBuildingCutawayMode();
      return;
    }
    if (e.code === 'Tab') {
      e.preventDefault();
      if (typeof document !== 'undefined' && document.activeElement?.blur) {
        document.activeElement.blur();
      }
      if (this.state.pendingCombat) {
        this.cancelCombat();
      }
      this.cycleActiveUnit();
      return;
    }
    if (!e.ctrlKey && !e.altKey && !e.metaKey && this.state.activeTeam === 'player' && !this.aiRunning && !this.state.over) {
      const selHot = getSelectedUnit(this.state);
      const hasSelPlayer = Boolean(selHot && selHot.alive && selHot.team === 'player');
      if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3' || e.code === 'Digit4' || e.code === 'Digit5') {
        e.preventDefault();
        const slotIdx = Number(e.code.slice(-1));
        if (hasSelPlayer) {
          const isDroneHot = selHot.typeId === 'fpv' || selHot.typeId === 'fpv_fiber' || getUnitType(selHot.typeId)?.category === 'drone';
          if (slotIdx === 4 || slotIdx === 5) {
            if (isDroneHot) return;
            const defBtn = document.getElementById('hud6a-tact-defend');
            if (defBtn && !defBtn.classList.contains('hidden') && defBtn.style.display !== 'none' && !defBtn.disabled) {
              defBtn.click();
            }
            return;
          }
          const slotIds = ['hud6a-w-mg', 'hud6a-w-grenade', 'hud6a-w-rpg'];
          const wBtn = document.getElementById(slotIds[slotIdx - 1]);
          if (wBtn && !wBtn.classList.contains('hidden') && !wBtn.disabled) {
            const mode = wBtn.dataset?.weapon;
            if (mode === 'mg' || mode === 'grenade' || mode === 'rpg') {
              this.setAssaultWeaponMode(mode);
            } else {
              this.triggerSquadClassSlot(slotIdx);
            }
          } else if (slotIdx === 1) {
            this.triggerSquadClassSlot(1);
          }
          return;
        }
      }
    }
    if (e.code === 'Space') {
      e.preventDefault();
      if (this.renderer?.isCutawayActive?.() || this.renderer?.isPipCamActive?.()) {
        this.renderer.dismissCutaway();
        this.renderer.hidePipCam();
        return;
      }
      // Prevent accidental re-triggering of a focused HUD/PUBG button when Space is tapped in SquadCam
      const ae = document.activeElement;
      if (ae && ae.tagName === 'BUTTON' && ae.closest?.('#cv-wrap')) {
        ae.blur();
      }
      return;
    }
    if (e.code === 'Enter' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
      const ae = document.activeElement;
      const inUiControl = ae && (ae.tagName === 'BUTTON' || ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT');
      if (!inUiControl && this.state && this.state.activeTeam === 'player' && !this.aiRunning && !this.state.over) {
        e.preventDefault();
        this.endPlayerTurn();
        return;
      }
    }
    if (e.key === 'Escape') {
      if (this._autoBattleActive) {
        e.preventDefault();
        this.stopAutoBattleWithCleanReturn();
        return;
      }
      if (this._cinemaDemo?.active) {
        this.returnToMenu();
        return;
      }
      if (this.renderer?.isCutawayActive?.() || this.renderer?.isPipCamActive?.()) {
        this.renderer.dismissCutaway();
        this.renderer.hidePipCam();
        return;
      }
      if (this.uiState.spotterAimMode) {
        e.preventDefault();
        this.uiState.spotterAimMode = false;
        if (this.renderer?.canvas) this.renderer.canvas.style.cursor = '';
        this.ui.updateHud(this.state, this.uiState);
        return;
      }
      // Cancel pending combat preview or active targeting mode BEFORE exiting SquadCam (never bounce to overview on Esc!)
      if (this.state.pendingCombat) {
        e.preventDefault();
        this.cancelCombat();
        return;
      }
      if ((this.state.activeActionMode && this.state.activeActionMode !== 'normal') || this.uiState.weaponExplicitUid != null) {
        e.preventDefault();
        this.uiState.weaponExplicitUid = null;
        this.uiState.weaponExplicitSlot = null;
        this.uiState.weaponSelectActive = false;
    this.uiState.weaponExplicitUid = null;
    this.uiState.weaponExplicitSlot = null;
        this.uiState.assaultWeaponMode = 'mg';
        this.dismissGuide();
        this.ui?.invalidateHud6aCache?.();
        this.ui?.updateHud(this.state, this.uiState);
        return;
      }
      if (this.isSquadCamActive()) {
        e.preventDefault();
        this.exitSquadCam(false, { manual: true });
        return;
      }
      this.uiState.activeIntelContact = null;
      this.ui.hideIntelPopover();
      if (this.uiState.guideOnDemand) this.dismissGuide();
      else {
        this._clearSelectionAndPreviews();
      }
    } else if (e.code === 'KeyQ' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (this.uiState.graphicsMode === '3d') {
        e.preventDefault();
        if (!e.repeat) {
          this.rotateCameraStep(-1);
        }
      }
    } else if (e.code === 'KeyE' && !e.ctrlKey && !e.altKey && !e.metaKey && this.uiState.graphicsMode === '3d') {
      e.preventDefault();
      if (!e.repeat) {
        this.rotateCameraStep(1);
      }
    } else if (e.code === 'KeyC' && !e.ctrlKey && !e.metaKey) {
      if (this.uiState.graphicsMode === '3d') {
        this.exitSquadCam(true);
        this.uiState.tilt3dPreset = 'std';
        this.renderer?.resetCamera3D(this.state);
        this.renderer?.renderer3d?.applyScenarioInitialOverviewPose?.(this.state, false);
        this.ui.updateHud(this.state, this.uiState);
      } else {
        this.centerOnPlayerArmy(false);
      }
    } else if (e.code === 'ArrowUp' || e.code === 'ArrowDown' || e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
      // Arrow-key squad movement removed: prevent page scroll only, never move squads or lock input!
      const tag = e.target?.tagName;
      if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT' && !e.target?.isContentEditable) {
        e.preventDefault();
      }
    } else if (e.code === 'KeyW' || e.key === 'w') {
      this.renderer?.panBy(0, -28, this.state);
      this.renderer?.renderer3d?.markOverviewManualPan?.(true);
    } else if (e.code === 'KeyS' || e.key === 's') {
      this.renderer?.panBy(0, 28, this.state);
      this.renderer?.renderer3d?.markOverviewManualPan?.(true);
    } else if (e.code === 'KeyA' || e.key === 'a') {
      this.renderer?.panBy(-28, 0, this.state);
      this.renderer?.renderer3d?.markOverviewManualPan?.(true);
    } else if (e.code === 'KeyD' || e.key === 'd') {
      this.renderer?.panBy(28, 0, this.state);
      this.renderer?.renderer3d?.markOverviewManualPan?.(true);
    }
  }

  // ── Block 3: Urban Land-Warfare 3-Scene Showcase 3D Cinema Demo (ZERO Naval USV Boats!) ──
  //   Scene 1 (0–10.5s):  Heavy Tank urban street push, suspension & point-blank main-gun salvo
  //   Scene 2 (10.5–22s): Mortar crew lobbing high-arc shell into apartment rooftop -> 3D building collapse!
  //   Scene 3 (22–35s):   First-person In-World 3D FPV dive between city blocks into enemy tank (Slow-Mo ERA + Cook-Off!)

  startCinemaDemo() {
    soundEngine.resumeAudio();
    this._demoMode = true;
    this.renderer?.renderer3d?.resetCinemaVisuals?.();
    const demoSelection = [
      { id: 'tnk', n: 2 },
      { id: 'apc', n: 1 },
      { id: 'mor', n: 1 },
      { id: 'ass', n: 1 },
      { id: 'inf', n: 1 },
      { id: 'fpv', n: 1 },
      { id: 'fpv_fiber', n: 1 },
      { id: 'supply_truck', n: 1 }
    ];
    this.startMatch({
      scenarioId: 'bakhmut',
      difficulty: 'medium',
      weather: 'clear',
      playerFaction: 'blue',
      customSelection: demoSelection,
      commander: null,
      attachments: {},
      skipFlyover: true,
      skipBattleGuide: true,
      skipSeamless: true,
      isDemo: true
    });
    this.renderer?.renderer3d?.resetCinemaVisuals?.();
    this.ui.hideOpsBriefing?.();
    this.ui.hideBattleGuide?.();
    this.uiState.graphicsMode = '3d';
    this.uiState.cinemaDemoActive = true;
    this.uiState.isDemoMode = true;
    this.uiState.spectatorRevealAll = true;
    this.uiState.guideEnabled = false;
    this.uiState.guideStep = null;
    this.uiState.guideArc3D = null;
    this.uiState.trainingBeamTile = null;

    // Strictly purge any naval/USV units so the showcase stays 100% authentic land urban combat!
    if (this.state?.units) {
      this.state.units = this.state.units.filter((u) => u && u.typeId !== 'usv');
    }

    // Reveal the full Bakhmut urban battleground for spectator all-seeing render (ZERO disappearing tanks!)
    if (this.state?.fog?.player) {
      for (let y = 0; y < this.state.height; y++) {
        for (let x = 0; x < this.state.width; x++) {
          this.state.fog.player[y][x] = 0;
        }
      }
    }
    for (const u of this.state?.units || []) {
      if (u && u.alive) {
        u.spotted = true;
        if (u.concealedFor) u.concealedFor.player = false;
      }
    }

    initTacticalPickups(this.state);
    this.uiState.tacticalPickups = getActivePickups(this.state);

    const actors = selectDemoActors(this.state);
    const clampVal = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    // Position key actors for crisp, intentional framing in every scene (no empty edges, visible enemies in-frame!)
    const scene2Tank = actors.scene2TankId != null ? getUnitById(this.state, actors.scene2TankId) : null;
    if (scene2Tank && actors.mortarAdjEnemyPos) {
      scene2Tank.x = actors.mortarAdjEnemyPos.x;
      scene2Tank.y = actors.mortarAdjEnemyPos.y;
    }
    const scene3Tank = actors.scene3TankId != null ? getUnitById(this.state, actors.scene3TankId) : null;
    if (scene3Tank && actors.fpvCenterTargetPos) {
      // Strictly center of Bakhmut (>= 6 tiles from EVERY map border!)
      const occCenter = getUnitAt(this.state, actors.fpvCenterTargetPos.x, actors.fpvCenterTargetPos.y);
      if (occCenter && occCenter.uid !== scene3Tank.uid) {
        occCenter.x = clampVal(actors.fpvCenterTargetPos.x + 2, 2, this.state.width - 3);
      }
      scene3Tank.x = actors.fpvCenterTargetPos.x;
      scene3Tank.y = actors.fpvCenterTargetPos.y;
    }
    // Stage Scene 3 friendly Tank & enemy APC strictly on ONE unobstructed open avenue (4..5 tiles, ZERO buildings on LOS!)
    const heroTank = actors.heroTankId != null ? getUnitById(this.state, actors.heroTankId) : null;
    const scene1Apc = actors.scene1ApcId != null ? getUnitById(this.state, actors.scene1ApcId) : null;
    const duel3 = actors.scene3Duel || resolveScene3CleanAvenueDuel(this.state);
    actors.scene3Duel = duel3;
    const relocateOffCorridor = (gx, gy, keepIds) => {
      const occ = getUnitAt(this.state, gx, gy);
      if (!occ || keepIds.includes(occ.uid)) return;
      for (let ry = 1; ry < this.state.height - 1; ry++) {
        for (let rx = 1; rx < this.state.width - 1; rx++) {
          if (Math.abs(rx - gx) <= 1 && Math.abs(ry - gy) <= 1) continue;
          const rtl = getTile(this.state, rx, ry);
          if (!rtl || rtl.type === 'water' || rtl.type === 'building' || rtl.type === 'urban_block') continue;
          if (!getUnitAt(this.state, rx, ry)) {
            occ.x = rx;
            occ.y = ry;
            return;
          }
        }
      }
    };
    if (heroTank && scene1Apc && duel3) {
      const keepDuelIds = [heroTank.uid, scene1Apc.uid];
      const stepsClear = Math.max(1, Math.round(Math.hypot(duel3.apcPos.x - duel3.tankStart.x, duel3.apcPos.y - duel3.tankStart.y)));
      for (let s = 0; s <= stepsClear; s++) {
        const cx = Math.round(duel3.tankStart.x + ((duel3.apcPos.x - duel3.tankStart.x) * s) / stepsClear);
        const cy = Math.round(duel3.tankStart.y + ((duel3.apcPos.y - duel3.tankStart.y) * s) / stepsClear);
        relocateOffCorridor(cx, cy, keepDuelIds);
      }
      heroTank.x = duel3.tankStart.x;
      heroTank.y = duel3.tankStart.y;
      scene1Apc.x = duel3.apcPos.x;
      scene1Apc.y = duel3.apcPos.y;
      actors.scene1TargetPos = { x: duel3.apcPos.x, y: duel3.apcPos.y };
      const r3dInit = this.renderer?.renderer3d;
      const avenueYawInit = Math.atan2(-(duel3.apcPos.y - duel3.tankStart.y), duel3.apcPos.x - duel3.tankStart.x);
      actors.scene3AvenueYaw = avenueYawInit;
      r3dInit?.setUnitOrientation?.(heroTank.uid, avenueYawInit, avenueYawInit + 0.044, { lockAim: true });
      r3dInit?.setUnitOrientation?.(scene1Apc.uid, avenueYawInit + Math.PI, avenueYawInit + Math.PI, { lockAim: true });
    }

    // Scene 1 Guard: strictly separate Supply Truck & ALL Tanks (and all alive units) onto distinct non-overlapping tiles!
    this._separateDemoUnits(this.state, actors);

    // Keep Scene 4 calm street clear of armor_trophy (`prim:pickup_shield`) & clutter on the sidewalk/road; retain crates visually inside flatbed!
    if (Array.isArray(this.state.tacticalPickups) && actors.cachePos) {
      this.state.tacticalPickups = this.state.tacticalPickups.filter(
        (p) => p && p.typeId !== 'armor_trophy' && Math.hypot(p.x - actors.cachePos.x, p.y - actors.cachePos.y) > 3.2
      );
      this.uiState.tacticalPickups = getActivePickups(this.state);
    }
    const st4Init = actors.scene4Street;
    const heroCacheSquadInit = actors.heroCacheSquadId != null ? getUnitById(this.state, actors.heroCacheSquadId) : null;
    const heroSupplyInit = actors.heroSupplyId != null ? getUnitById(this.state, actors.heroSupplyId) : null;
    const scene4EnemyInit = actors.scene4EnemyId != null ? getUnitById(this.state, actors.scene4EnemyId) : null;
    if (st4Init && heroCacheSquadInit && heroSupplyInit && scene4EnemyInit) {
      relocateOffCorridor(st4Init.atgPos.x, st4Init.atgPos.y, [heroCacheSquadInit.uid]);
      relocateOffCorridor(st4Init.supStop.x, st4Init.supStop.y, [heroSupplyInit.uid]);
      relocateOffCorridor(st4Init.enemyPos.x, st4Init.enemyPos.y, [scene4EnemyInit.uid]);
      heroCacheSquadInit.x = st4Init.atgPos.x;
      heroCacheSquadInit.y = st4Init.atgPos.y;
      heroCacheSquadInit.entrenched = true;
      heroSupplyInit.x = st4Init.supStart.x;
      heroSupplyInit.y = st4Init.supStart.y;
      scene4EnemyInit.x = st4Init.enemyPos.x;
      scene4EnemyInit.y = st4Init.enemyPos.y;
      const atgmYawInit = Math.atan2(-(st4Init.enemyPos.y - st4Init.atgPos.y), st4Init.enemyPos.x - st4Init.atgPos.x);
      const supYawInit = Math.atan2(-(st4Init.supStop.y - st4Init.supStart.y), st4Init.supStop.x - st4Init.supStart.x);
      heroCacheSquadInit.facingYaw = atgmYawInit;
      heroSupplyInit.facingYaw = supYawInit;
      scene4EnemyInit.facingYaw = atgmYawInit + Math.PI;
      this.renderer?.renderer3d?.setUnitOrientation?.(heroCacheSquadInit.uid, atgmYawInit, atgmYawInit, { lockAim: true });
      this.renderer?.renderer3d?.setUnitOrientation?.(heroSupplyInit.uid, supYawInit, supYawInit, { lockAim: true });
      this.renderer?.renderer3d?.setUnitOrientation?.(scene4EnemyInit.uid, atgmYawInit + Math.PI, atgmYawInit + Math.PI, { lockAim: true });
    }
    // Add an active enemy EW dome around central Bakhmut so Scene 5 Fiber FPV visually flies right through EW!
    if (Array.isArray(this.state.ewZones) && actors.fpvCenterTargetPos) {
      this.state.ewZones.push({
        team: 'enemy',
        x: actors.fpvCenterTargetPos.x,
        y: actors.fpvCenterTargetPos.y,
        radius: 3
      });
    }

    const lang = this.state?.lang || this.ui.lang || 'ru';
    radioQueue.preloadDemoClips(lang);
    this._clearDemoFrameSelection();
    this.ui.setCinemaDemoMode(true, t(lang, 'demo.caption_breach'));
    this.ui.updateCinemaDemoOverlay?.(0.0, 1, 5, t(lang, 'demo.scene_short_1'));
    this.renderer?.resize();

    this._cinemaDemo = {
      active: true,
      startMs: performance.now(),
      stage: 0,
      ...actors,
      timers: []
    };
    this._syncShowcaseDebug({
      demoFriendlyFireLineClips: 0,
      demoTankShotsVerified: 0,
      demoShotsTotal: 0,
      menuPanoramaActive: false
    });

    // Snap camera onto open street at t=0.0s (ZERO dead intro!)
    const f0 = evaluateDemoFrame(this.state, this._cinemaDemo, 0);
    if (this.renderer?.renderer3d?.camera && f0) {
      this.renderer.renderer3d.camera.centerOnTile(f0.targetX, f0.targetY, f0.targetElev, true);
      this.renderer.renderer3d.camera.goalPitch = f0.pitch;
      this.renderer.renderer3d.camera.goalDistance = f0.distance;
      this.renderer.renderer3d.camera.goalYaw = f0.yaw;
      this.renderer.renderer3d.camera.snapToGoal(this.renderer.viewW || 1280, this.renderer.viewH || 720);
    }
  }

  _syncShowcaseDebug(patch = {}) {
    if (typeof window === 'undefined') return null;
    const prev = window.__gzDebugShowcase && typeof window.__gzDebugShowcase === 'object'
      ? window.__gzDebugShowcase
      : {
          demoFriendlyFireLineClips: 0,
          demoTankShotsVerified: 0,
          demoShotsTotal: 0,
          menuUnitCarpetCount: 0,
          menuFrontBlastCount: 0,
          menuDistantHorizonFlashCount: 0,
          menuPanoramaActive: false
        };
    window.__gzDebugShowcase = { ...prev, ...patch };
    return window.__gzDebugShowcase;
  }

  /**
   * Step 5: Guarantee direct-fire demo shots (tank cannon, APC, ATGM) NEVER cross a friendly unit.
   * Clears any non-pinned friendly off the firing corridor, or shifts the shooter to an adjacent clean lane,
   * and records verification metrics into `window.__gzDebugShowcase`.
   */
  _prepareAndVerifyDemoShot(shooter, tx, ty, pinnedIds = [], isTank = false) {
    if (!this.state || !shooter) return { canFire: false, postCheck: { blocked: false, blockingUnits: [] } };
    const r3d = this.renderer?.renderer3d;
    const getLive = (uid) => r3d?.getUnitLiveTilePos?.(uid) || null;
    const opts = {
      halfWidthTiles: 0.78,
      getLiveTilePos: getLive,
      onRelocate: (u) => {
        r3d?._unitMarches?.delete?.(u.uid);
      }
    };
    clearFriendlyFireCorridor(this.state, shooter, tx, ty, pinnedIds, opts);
    let check = hasFriendlyOnFireLine(this.state, shooter, tx, ty, opts);

    // If a pinned friendly still sits on the fire line, move shooter onto a clean flanking tile or clear corridor
    if (check.blocked) {
      const W = this.state.width || 18;
      const H = this.state.height || 14;
      const dx = tx - shooter.x;
      const dy = ty - shooter.y;
      const len = Math.max(1e-4, Math.hypot(dx, dy));
      const px = -dy / len;
      const py = dx / len;
      const candOffsets = [
        [Math.round(px), Math.round(py)],
        [Math.round(-px), Math.round(-py)],
        [Math.round(px * 2), Math.round(py * 2)],
        [Math.round(-px * 2), Math.round(-py * 2)],
        [1, 0], [-1, 0], [0, 1], [0, -1]
      ];
      let shifted = false;
      for (const [ox, oy] of candOffsets) {
        const nx = shooter.x + ox;
        const ny = shooter.y + oy;
        if (nx < 1 || nx > W - 2 || ny < 1 || ny > H - 2) continue;
        const tl = getTile(this.state, nx, ny);
        if (!tl || tl.type === 'water' || tl.type === 'building' || tl.type === 'urban_block' || tl.type === 'bunker') continue;
        if (getUnitAt(this.state, nx, ny)) continue;
        const probe = hasFriendlyOnFireLine(this.state, { ...shooter, x: nx, y: ny }, tx, ty, { halfWidthTiles: 0.78, getLiveTilePos: getLive });
        if (!probe.blocked) {
          r3d?._unitMarches?.delete?.(shooter.uid);
          shooter.x = nx;
          shooter.y = ny;
          shifted = true;
          break;
        }
      }
      if (!shifted) {
        // Last resort: clear even pinned non-shooter friendlies off the firing corridor so no friendly-fire clip occurs
        clearFriendlyFireCorridor(this.state, shooter, tx, ty, [shooter.uid], opts);
      }
      check = hasFriendlyOnFireLine(this.state, shooter, tx, ty, opts);
    }

    const cur = this._syncShowcaseDebug();
    if (cur) {
      this._syncShowcaseDebug({
        demoShotsTotal: (cur.demoShotsTotal || 0) + 1,
        demoTankShotsVerified: (cur.demoTankShotsVerified || 0) + (isTank && !check.blocked ? 1 : 0),
        demoFriendlyFireLineClips: (cur.demoFriendlyFireLineClips || 0) + (check.blocked ? 1 : 0)
      });
    }
    return { canFire: !check.blocked, postCheck: check };
  }

  /**
   * Ensure zero alive units ever share the same (x, y) tile in Cinema Demo, and keep
   * `supply_truck` cleanly separated (>= 2 tiles) from every `tnk` at the lower crossroads!
   */
  _separateDemoUnits(state, actors = {}) {
    if (!state?.units) return;
    const W = state.width || 18;
    const H = state.height || 14;
    const taken = new Set();
    const tanks = state.units.filter((u) => u && u.alive && u.typeId === 'tnk');
    const duel3 = actors?.scene3Duel || null;
    const isOnScene3Corridor = (gx, gy, uid) => {
      if (!duel3?.tankStart || !duel3?.apcPos) return false;
      if (uid === actors?.heroTankId || uid === actors?.scene1ApcId) return false;
      const sx = duel3.tankStart.x;
      const sy = duel3.tankStart.y;
      const dx = duel3.apcPos.x - sx;
      const dy = duel3.apcPos.y - sy;
      const lenSq = Math.max(1e-6, dx * dx + dy * dy);
      const t = Math.max(0, Math.min(1, ((gx - sx) * dx + (gy - sy) * dy) / lenSq));
      const px = sx + dx * t;
      const py = sy + dy * t;
      return Math.hypot(gx - px, gy - py) < 1.35;
    };
    const isVehiclePassable = (gx, gy) => {
      if (!isInBounds(state, gx, gy)) return false;
      const tl = getTile(state, gx, gy);
      if (!tl) return false;
      return tl.type !== 'water' && tl.type !== 'building' && tl.type !== 'urban_block' && tl.type !== 'bunker';
    };

    // Reserve pinned hero actors first (tanks, APC, assault target)
    const priorityOrder = [...state.units].filter((u) => u && u.alive).sort((a, b) => {
      const rank = (u) => (u.typeId === 'tnk' ? 0 : u.typeId === 'apc' ? 1 : u.typeId === 'supply_truck' ? 3 : 2);
      return rank(a) - rank(b);
    });

    for (const u of priorityOrder) {
      const key = `${u.x},${u.y}`;
      const isSupply = u.typeId === 'supply_truck';
      const tooCloseToTank = isSupply && tanks.some((tk) => tk.uid !== u.uid && Math.hypot(tk.x - u.x, tk.y - u.y) < 2.0);
      const blocksScene3 = isOnScene3Corridor(u.x, u.y, u.uid);
      if (!taken.has(key) && !tooCloseToTank && !blocksScene3) {
        taken.add(key);
        continue;
      }
      // Relocate onto nearest free open tile (preferring road/grass >= 2 tiles from tanks for supply_truck)
      let best = null;
      let bestD = Infinity;
      for (let gy = 1; gy <= H - 2; gy++) {
        for (let gx = 1; gx <= W - 2; gx++) {
          const candKey = `${gx},${gy}`;
          if (taken.has(candKey)) continue;
          if (!isVehiclePassable(gx, gy)) continue;
          if (actors?.assaultBldg && gx === actors.assaultBldg.x && gy === actors.assaultBldg.y) continue;
          if (isOnScene3Corridor(gx, gy, u.uid)) continue;
          if (isSupply && tanks.some((tk) => Math.hypot(tk.x - gx, tk.y - gy) < 2.1)) continue;
          const d = Math.hypot(gx - u.x, gy - u.y) + (getTile(state, gx, gy)?.type === 'road' ? -0.4 : 0);
          if (d < bestD) {
            bestD = d;
            best = { x: gx, y: gy };
          }
        }
      }
      if (best) {
        u.x = best.x;
        u.y = best.y;
        taken.add(`${best.x},${best.y}`);
      } else {
        taken.add(key);
      }
    }
  }

  stopCinemaDemo() {
    this._demoMode = false;
    this.uiState.cinemaDemoActive = false;
    this.uiState.isDemoMode = false;
    this.uiState.spectatorRevealAll = false;
    radioQueue.cutActiveVoice();
    if (!this._cinemaDemo) return;
    if (Array.isArray(this._cinemaDemo.timers)) {
      for (const tid of this._cinemaDemo.timers) clearTimeout(tid);
      this._cinemaDemo.timers.length = 0;
    }
    this._cinemaDemo = null;
    this.ui.setCinemaDemoMode?.(false);
    this.renderer?.renderer3d?.stopInWorldFpvStrike?.();
    this.renderer?.skipDuelCam?.();
    this.renderer?.skipStoryMoveCam?.();
    this.renderer?.hidePipCam?.();
  }

  _clearDemoFrameSelection() {
    if (!this.state) return;
    setSelectedUnit(this.state, null);
    setHoverTile(this.state, null);
    setActionMode(this.state, 'normal');
    clearHighlights(this.state);
    this.uiState.attackRangeGrid = null;
    this.uiState.hoverAttackRangeGrid = null;
    this.uiState.targetCallouts = { available: [], blocked: [], all: [] };
    this.uiState.abilityZone = null;
    this.uiState.priorityTarget = null;
    this.uiState.coverMagnetTile = null;
    this.uiState.hoverPath = null;
    this.uiState.hommStepTrail = null;
    this.uiState.reconHoverTiles = null;
    if (this.renderer?.renderer3d) {
      this.renderer.renderer3d._overlaySig = '';
    }
  }

  _scheduleDemoTimer(fn, ms) {
    if (!this._cinemaDemo?.active) return;
    const tid = setTimeout(() => {
      if (this._cinemaDemo?.active) fn();
    }, ms);
    this._cinemaDemo.timers.push(tid);
  }

  takeoverCinemaDemo() {
    if (!this._cinemaDemo || !this.state) return;
    this.stopCinemaDemo();
    this.uiState.graphicsMode = '3d';
    this.uiState.beginnerMode = true;
    this.uiState.guideEnabled = true;
    this.ui.setBeginnerMode(true);
    UnitManager.startTeamTurn(this.state, 'player');
    this.renderer?.resize();
    if (this.renderer?.renderer3d?.camera) {
      this.uiState.tilt3dPreset = 'std';
      this.renderer.alignCamera3DToFront(this.state, false);
    }
    this._recomputeHighlights();
    this._autoFrameSimpleCamera(false);
    this.ui.updateHud(this.state, this.uiState);
    this._showPraise('praise.demo_takeover', '🎮');
  }

  _tickCinemaDemo() {
    const demo = this._cinemaDemo;
    if (!demo || !demo.active || !this.state || !this.renderer) return;
    const sec = (performance.now() - demo.startMs) * 0.001;
    const lang = this.state.lang || 'ru';
    const r3d = this.renderer.renderer3d;
    const cam = r3d?.camera;
    const fpvActive = Boolean(r3d?.isFpvCamActive?.());
    const storyCamActive = Boolean(r3d?.isStoryMoveCamActive?.());
    const duelCamActive = Boolean(r3d?.isDuelCamActive?.());

    // Keep spectator visibility 100% open every frame
    this.uiState.spectatorRevealAll = true;
    const heroTank = demo.heroTankId != null ? getUnitById(this.state, demo.heroTankId) : null;
    const heroApc = demo.heroApcId != null ? getUnitById(this.state, demo.heroApcId) : null;
    const heroMortar = demo.heroMortarId != null ? getUnitById(this.state, demo.heroMortarId) : null;
    const heroFpv = demo.heroFpvId != null ? getUnitById(this.state, demo.heroFpvId) : null;
    const heroAssault = demo.heroAssaultId != null ? getUnitById(this.state, demo.heroAssaultId) : null;
    const heroCacheSquad = demo.heroCacheSquadId != null ? getUnitById(this.state, demo.heroCacheSquadId) : heroAssault;
    const heroSupply = demo.heroSupplyId != null ? getUnitById(this.state, demo.heroSupplyId) : null;
    const scene1Apc = demo.scene1ApcId != null ? getUnitById(this.state, demo.scene1ApcId) : null;
    const scene2Tank = demo.scene2TankId != null ? getUnitById(this.state, demo.scene2TankId) : null;
    const scene3Tank = demo.scene3TankId != null ? getUnitById(this.state, demo.scene3TankId) : null;
    const scene4Enemy = demo.scene4EnemyId != null ? getUnitById(this.state, demo.scene4EnemyId) : null;
    const assBldg = demo.assaultBldg || { x: 7, y: 8 };
    const cacheP = demo.cachePos || { x: 6, y: 7 };
    const bldg = demo.targetBldg || demo.scene2TargetPos;
    const clampVal = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

    // 1. Update live captions, 0.40s smooth fade curtain & lower-left scene pill every frame
    const frame = evaluateDemoFrame(this.state, demo, sec, (uid) => r3d?.getUnitLiveTilePos?.(uid));
    if (frame) {
      this.ui.updateCinemaDemoOverlay?.(
        frame.transitionAlpha || 0,
        frame.sceneNumber || 1,
        5,
        frame.sceneShortKey ? t(lang, frame.sceneShortKey) : ''
      );
    }
    if (frame?.captionKey && demo._lastCaptionKey !== frame.captionKey) {
      demo._lastCaptionKey = frame.captionKey;
      this.ui.updateCinemaDemoCaption(t(lang, frame.captionKey));
    }
    if (cam && frame) {
      const hardCut = demo._lastSceneIdx !== frame.sceneIdx;
      demo._lastSceneIdx = frame.sceneIdx;
      if (hardCut) {
        // Instant 1-frame scene boundary cut (1->2, 2->3, 3->4, 4->5): zero ALL camera spring/lerp inertia & lingering FX!
        r3d?.skipStoryMoveCam?.();
        r3d?.skipDuelCam?.();
        r3d?.stopInWorldFpvStrike?.();
        r3d?._unitMarches?.clear?.();
        if (Array.isArray(r3d?._fx3d)) r3d._fx3d.length = 0;
        this._clearDemoFrameSelection();
        cam.centerOnTile(frame.targetX, frame.targetY, frame.targetElev, true);
        cam.goalPitch = frame.pitch;
        cam.goalDistance = frame.distance;
        cam.goalYaw = frame.yaw;
        cam.snapToGoal(this.renderer.viewW || 1280, this.renderer.viewH || 720);
        this.renderer._camGlide = null;
        this.renderer.camX = this.renderer.camTargetX;
        this.renderer.camY = this.renderer.camTargetY;
      } else if (!fpvActive && !storyCamActive && !duelCamActive) {
        cam.centerOnTile(frame.targetX, frame.targetY, frame.targetElev, false);
        cam.goalPitch = frame.pitch;
        cam.goalDistance = frame.distance;
        cam.goalYaw = frame.yaw;
      }
    }

    // ── SCENE 1 (0.0 – 7.0s): Shield-Led 9-Story Assault -> Active 2nd/3rd Floor Window Combat! ──
    if (demo.stage < 1 && sec >= 0.12) {
      demo.stage = 1;
      this.playTacticalRadio('demo_s1_breach', { isDemo: true });
      if (heroAssault) {
        let roadAdj = { x: Math.max(0, assBldg.x - 1), y: assBldg.y };
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, 1], [0, -1]]) {
          const rx = assBldg.x + dx;
          const ry = assBldg.y + dy;
          if (getTile(this.state, rx, ry)?.type === 'road') {
            roadAdj = { x: rx, y: ry };
            break;
          }
        }
        const startX = clampVal(roadAdj.x, 1, this.state.width - 2);
        const startY = clampVal(roadAdj.y + 2, 1, this.state.height - 2);
        const midY = clampVal(roadAdj.y + 1, 1, this.state.height - 2);
        const occ = getUnitAt(this.state, assBldg.x, assBldg.y);
        if (occ && occ.uid !== heroAssault.uid) {
          occ.x = clampVal(assBldg.x + 1, 1, this.state.width - 2);
        }
        heroAssault.x = assBldg.x;
        heroAssault.y = assBldg.y;
        this._separateDemoUnits(this.state, demo);
        const breachPath = [
          { x: startX, y: startY },
          { x: startX, y: midY },
          { x: roadAdj.x, y: roadAdj.y },
          { x: assBldg.x, y: assBldg.y }
        ];
        this.renderer.startUnitMarch(heroAssault, breachPath, 'foot', this.state, {
          moveCamMode: 'hq',
          cinemaDemoActive: true
        });
        if (heroApc) {
          let apcTx = assBldg.x;
          let apcTy = Math.max(1, assBldg.y - 3);
          // Ensure APC suppression fire NEVER passes through the assaulting squad or any friendly!
          const apcCheck = this._prepareAndVerifyDemoShot(
            heroApc,
            apcTx,
            apcTy,
            [heroApc.uid, heroAssault.uid, heroTank?.uid].filter((v) => v != null),
            false
          );
          if (apcCheck.canFire) {
            r3d?.recordUnitFire(heroApc.uid, heroApc.x, heroApc.y, apcTx, apcTy, { warhead: 'kinetic', spriteType: 'apc' });
            soundEngine.playShot('kinetic', 'apc', { pan: this._tilePan(heroApc.x, heroApc.y) });
          }
        }
      }
    }
    // Scene 1 Payoff (3.70 – 7.0s): Active 2nd/3rd floor window gunfire, tracers, roof smoke & pure 3D visual stronghold glow!
    if (demo.stage < 2 && sec >= 3.70) {
      demo.stage = 2;
      r3d?.skipStoryMoveCam?.();
      const fireTgtX = clampVal(assBldg.x, 1, this.state.width - 2);
      const fireTgtY = clampVal(assBldg.y - 4, 1, this.state.height - 2);
      r3d?.triggerGarrisonWindowFire?.(this.state, assBldg.x, assBldg.y, fireTgtX, fireTgtY, 3100);
      soundEngine.playShot('small_arms', 'ass', { pan: this._tilePan(assBldg.x, assBldg.y) });
    }

    // ── SCENE 2 (7.0 – 13.8s): Camera stands on focus >= 0.7s BEFORE mortar launch -> smooth shell tracking -> roof collapse! ──
    if (!demo._voicedS2 && sec >= 7.08) {
      demo._voicedS2 = true;
      this.playTacticalRadio('demo_s2_mortar', { isDemo: true });
    }
    const scene2LaunchSec = 7.0 + DEMO_SCENE2_LAUNCH_OFFSET_SEC; // 7.80s (0.80s >= 0.70s pre-launch camera hold!)
    if (demo.stage < 3 && sec >= scene2LaunchSec) {
      demo.stage = 3;
      r3d?.skipStoryMoveCam?.();
      if (heroMortar) {
        const flightMs = Math.round(DEMO_SCENE2_FLIGHT_SEC * 1000); // 2000ms -> detonation at 9.80s!
        // Scene 2: single mortar shell hits STRICTLY the 1 targeted high-rise tile (`bldg`) — NEVER damages/kills the tank behind the building!
        if (scene2Tank) {
          scene2Tank.alive = true;
          scene2Tank.hp = Math.max(scene2Tank.hp || 100, 100);
        }
        r3d?.recordUnitFire(heroMortar.uid, heroMortar.x, heroMortar.y, bldg.x, bldg.y, {
          warhead: 'he_area',
          spriteType: 'mor',
          flightDurationMs: flightMs
        });
        soundEngine.playShot('he_area', 'mor', { pan: this._tilePan(heroMortar.x, heroMortar.y), whistleSec: 0.35 });
        this._scheduleDemoTimer(() => {
          if (demo._scene2Detonated) return;
          demo._scene2Detonated = true;
          demo._scene2Explosions = (demo._scene2Explosions || 0) + 1;
          const tile = getTile(this.state, bldg.x, bldg.y);
          if (tile && (tile.type === 'building' || tile.type === 'urban_block')) {
            tile.type = 'ruins';
            tile.damaged = true;
            r3d?.invalidateTerrain?.();
          }
          // Strictly ONE grey-concrete dust & rubble collapse on the targeted high-rise (zero damage to tank behind it!)
          r3d?.spawnStructureCollapse3D?.(bldg.x, bldg.y, false);
          soundEngine.playStructureCollapse(false, this._tilePan(bldg.x, bldg.y));
          soundEngine.playExplosion(1.55, { pan: this._tilePan(bldg.x, bldg.y) });
        }, flightMs);
      }
    }

    // ── SCENE 3 (13.8 – 20.2s): Heavy MBT Avenue Push -> Clean Open-Street LOS (4..5 tiles, ZERO sideways APC jerk!) ──
    if (sec >= 13.8 && sec < 20.2 && heroTank) {
      const duel3 = demo.scene3Duel || resolveScene3CleanAvenueDuel(this.state);
      demo.scene3Duel = duel3;
      const tx3 = scene1Apc ? duel3.apcPos.x : demo.scene1TargetPos.x;
      const ty3 = scene1Apc ? duel3.apcPos.y : demo.scene1TargetPos.y;
      const avenueYaw = Math.atan2(-(ty3 - duel3.tankStart.y), tx3 - duel3.tankStart.x);
      demo.scene3AvenueYaw = avenueYaw;
      const fineU = Math.max(0, Math.min(1, (sec - 14.8) / 1.65));
      const fineSmooth = fineU * fineU * (3 - 2 * fineU);
      const fineLeadRad = sec >= 16.45 ? 0.0 : (2.5 * Math.PI / 180) * (1 - fineSmooth);
      r3d?.setUnitOrientation?.(heroTank.uid, avenueYaw, avenueYaw + fineLeadRad, { lockAim: true });
      if (scene1Apc) {
        scene1Apc.facingYaw = avenueYaw + Math.PI;
        if (scene1Apc.alive) {
          r3d?.setUnitOrientation?.(scene1Apc.uid, avenueYaw + Math.PI, avenueYaw + Math.PI, { lockAim: true });
        }
      }
    }
    if (demo.stage < 4 && sec >= 13.8) {
      demo.stage = 4;
      this.playTacticalRadio('demo_s3_tank', { isDemo: true });
      r3d?.skipDuelCam?.();
      if (heroTank) {
        const duel3 = demo.scene3Duel || resolveScene3CleanAvenueDuel(this.state);
        demo.scene3Duel = duel3;
        if (scene1Apc) {
          scene1Apc.alive = true;
          scene1Apc.hp = Math.max(scene1Apc.hp || 100, 100);
          scene1Apc.x = duel3.apcPos.x;
          scene1Apc.y = duel3.apcPos.y;
          demo.scene1TargetPos = { x: duel3.apcPos.x, y: duel3.apcPos.y };
        }
        const startPos = { x: duel3.tankStart.x, y: duel3.tankStart.y };
        const firePos = { x: duel3.tankFire.x, y: duel3.tankFire.y };
        // Step 5: Guarantee ZERO friendly infantry/vehicles anywhere along Scene 3 tank avenue before roll-out!
        const s3Pinned = [heroTank.uid, scene1Apc?.uid].filter((v) => v != null);
        clearFriendlyFireCorridor(this.state, { ...heroTank, x: startPos.x, y: startPos.y }, duel3.apcPos.x, duel3.apcPos.y, s3Pinned, {
          halfWidthTiles: 0.95,
          onRelocate: (u) => r3d?._unitMarches?.delete?.(u.uid)
        });
        clearFriendlyFireCorridor(this.state, { ...heroTank, x: firePos.x, y: firePos.y }, duel3.apcPos.x, duel3.apcPos.y, s3Pinned, {
          halfWidthTiles: 0.95,
          onRelocate: (u) => r3d?._unitMarches?.delete?.(u.uid)
        });
        const avenueYaw = Math.atan2(-(duel3.apcPos.y - startPos.y), duel3.apcPos.x - startPos.x);
        demo.scene3AvenueYaw = avenueYaw;
        r3d?.setUnitOrientation?.(heroTank.uid, avenueYaw, avenueYaw + (2.5 * Math.PI / 180), { lockAim: true });
        if (scene1Apc) {
          scene1Apc.facingYaw = avenueYaw + Math.PI;
          r3d?.setUnitOrientation?.(scene1Apc.uid, avenueYaw + Math.PI, avenueYaw + Math.PI, { lockAim: true });
        }
        heroTank.x = firePos.x;
        heroTank.y = firePos.y;
        if (startPos.x !== firePos.x || startPos.y !== firePos.y) {
          const path = [startPos, firePos];
          this.renderer.startUnitMarch(heroTank, path, 'tracked', this.state, { moveCamMode: 'hq', cinemaDemoActive: true });
          this.renderer.recordTrackPath(path, 'tracked');
        }
      }
    }
    if (demo.stage < 5 && sec >= 16.50) {
      demo.stage = 5;
      if (heroTank) {
        const tx = scene1Apc ? scene1Apc.x : demo.scene1TargetPos.x;
        const ty = scene1Apc ? scene1Apc.y : demo.scene1TargetPos.y;
        const s3Shot = this._prepareAndVerifyDemoShot(
          heroTank,
          tx,
          ty,
          [heroTank.uid, scene1Apc?.uid].filter((v) => v != null),
          true
        );
        const fireYaw = Math.atan2(-(ty - heroTank.y), tx - heroTank.x);
        r3d?.setUnitOrientation?.(heroTank.uid, fireYaw, fireYaw, { lockAim: true });
        if (scene1Apc) {
          // Guarantee exact facing lock BEFORE snapshot so pre-strike ghost keeps avenue alignment with 0° snap!
          scene1Apc.facingYaw = fireYaw + Math.PI;
          r3d?.setUnitOrientation?.(scene1Apc.uid, fireYaw + Math.PI, fireYaw + Math.PI, { lockAim: true });
        }
        if (s3Shot.canFire) {
          const apcSnap = this._capturePreStrikeTarget(scene1Apc, tx, ty);
          if (scene1Apc) {
            scene1Apc.alive = false;
            scene1Apc.hp = 0;
          }
          if (apcSnap) {
            this.renderer.registerPreStrikeTarget({ ...apcSnap, killed: true }, 620);
          }
          r3d?.recordUnitFire(heroTank.uid, heroTank.x, heroTank.y, tx, ty, { warhead: 'kinetic', spriteType: 'tnk', isTankCannon: true });
          soundEngine.playShot('kinetic', 'tnk', { pan: this._tilePan(heroTank.x, heroTank.y) });
          this._scheduleDemoTimer(() => {
            r3d?.spawnExplosion3D(tx, ty, 1.55, true);
            soundEngine.playExplosion(1.40, { pan: this._tilePan(tx, ty) });
          }, 620);
        }
      }
    }

    // ── SCENE 4 (20.2 – 27.4s): Calm Street ATGM Squad + Parallel Supply Truck Crate Toss -> Horizontal Kornet Rocket! ──
    if (demo.stage < 6 && sec >= 20.24) {
      demo.stage = 6;
      this.playTacticalRadio('demo_s4_supply', { isDemo: true });
      r3d?.skipDuelCam?.();
      r3d?.skipStoryMoveCam?.();
      r3d?.vfx?.clearScorchMarks?.();
      const st4 = demo.scene4Street || resolveScene4StreetStage(this.state);
      demo.scene4Street = st4;
      const atgPos = st4.atgPos || cacheP;
      const supStart = st4.supStart || { x: clampVal(atgPos.x - 1, 1, this.state.width - 2), y: clampVal(atgPos.y + 2, 1, this.state.height - 2) };
      const supMid = st4.supMid || { x: supStart.x, y: clampVal(atgPos.y + 1, 1, this.state.height - 2) };
      const supStop = st4.supStop || demo.cacheSupplyPos || { x: clampVal(atgPos.x - 1, 1, this.state.width - 2), y: atgPos.y };
      const enemyPos = st4.enemyPos || demo.scene4TargetPos;

      // Clear any bystanders off the entire street zone so zero crosswalk crowding or overlaps happen
      const streetFocal = [atgPos, supStart, supMid, supStop, enemyPos];
      for (const u of this.state.units || []) {
        if (!u || !u.alive || u.uid === heroCacheSquad?.uid || u.uid === heroSupply?.uid || u.uid === scene4Enemy?.uid) continue;
        if (streetFocal.some((pt) => Math.hypot(u.x - pt.x, u.y - pt.y) <= 2.4)) {
          u.x = clampVal(atgPos.x > 6 ? 1 : this.state.width - 2, 1, this.state.width - 2);
          u.y = clampVal(atgPos.y > 6 ? 1 : this.state.height - 2, 1, this.state.height - 2);
        }
      }

      const atgmYaw = Math.atan2(-(enemyPos.y - atgPos.y), enemyPos.x - atgPos.x);
      if (scene4Enemy) {
        scene4Enemy.alive = true;
        scene4Enemy.hp = Math.max(scene4Enemy.hp || 100, 100);
        scene4Enemy.x = enemyPos.x;
        scene4Enemy.y = enemyPos.y;
        scene4Enemy.facingYaw = atgmYaw + Math.PI;
        r3d?.setUnitOrientation?.(scene4Enemy.uid, atgmYaw + Math.PI, atgmYaw + Math.PI, { lockAim: true });
      }
      if (heroCacheSquad) {
        heroCacheSquad.alive = true;
        heroCacheSquad.hp = Math.max(heroCacheSquad.hp || 100, 100);
        heroCacheSquad.x = atgPos.x;
        heroCacheSquad.y = atgPos.y;
        heroCacheSquad.entrenched = true;
        heroCacheSquad.facingYaw = atgmYaw;
        r3d?._unitMarches?.delete?.(heroCacheSquad.uid);
        r3d?.setUnitOrientation?.(heroCacheSquad.uid, atgmYaw, atgmYaw, { lockAim: true });
      }
      if (heroSupply) {
        heroSupply.alive = true;
        heroSupply.hp = Math.max(heroSupply.hp || 100, 100);
        const supplyPath = [supStart, supMid, supStop];
        heroSupply.x = supStop.x;
        heroSupply.y = supStop.y;
        this.renderer.startUnitMarch(heroSupply, supplyPath, 'wheeled', this.state, {
          moveCamMode: 'hq',
          cinemaDemoActive: true
        });
      }
    }
    if (demo.stage < 7 && sec >= 21.95) {
      demo.stage = 7;
      r3d?.skipStoryMoveCam?.();
      r3d?.vfx?.clearScorchMarks?.();
      const st4 = demo.scene4Street || {};
      const atgPos = st4.atgPos || cacheP;
      const supStop = st4.supStop || demo.cacheSupplyPos || { x: clampVal(atgPos.x - 1, 2, this.state.width - 3), y: atgPos.y };
      const supYaw = Math.atan2(-(supStop.y - (st4.supStart?.y ?? supStop.y + 1)), supStop.x - (st4.supStart?.x ?? supStop.x));
      if (heroSupply) {
        heroSupply.facingYaw = supYaw;
        r3d?.setUnitOrientation?.(heroSupply.uid, supYaw, supYaw, { lockAim: true });
      }
      // Synchronized +БК ПОПОЛНЕН badge + 3 staggered 3D crate tosses straight from supply truck flatbed to ATGM team!
      soundEngine.playSupply(this._tilePan(supStop.x, supStop.y));
      this.renderer?.spawnFloatingText?.(atgPos.x, atgPos.y, t(lang, 'demo.badge_ammo_resupplied'), '#34d399', 0);
      this.renderer?.spawnSupplyArc?.(supStop.x, supStop.y, atgPos.x, atgPos.y, '', 700);
      this._scheduleDemoTimer(() => r3d?.spawnSupplyArc3D?.(supStop.x, supStop.y, atgPos.x, atgPos.y, 680), 140);
      this._scheduleDemoTimer(() => r3d?.spawnSupplyArc3D?.(supStop.x, supStop.y, atgPos.x, atgPos.y, 650), 280);
    }
    if (demo.stage < 8 && sec >= 23.95) {
      demo.stage = 8;
      const st4 = demo.scene4Street || {};
      const atgPos = st4.atgPos || cacheP;
      if (heroCacheSquad) {
        const tgt4X = st4.enemyPos?.x ?? (scene4Enemy ? scene4Enemy.x : clampVal(atgPos.x, 2, this.state.width - 3));
        const tgt4Y = st4.enemyPos?.y ?? (scene4Enemy ? scene4Enemy.y : clampVal(atgPos.y - 3, 2, this.state.height - 3));
        const s4Shot = this._prepareAndVerifyDemoShot(
          heroCacheSquad,
          tgt4X,
          tgt4Y,
          [heroCacheSquad.uid, heroSupply?.uid, scene4Enemy?.uid].filter((v) => v != null),
          false
        );
        const atgmYaw = Math.atan2(-(tgt4Y - heroCacheSquad.y), tgt4X - heroCacheSquad.x);
        r3d?.setUnitOrientation?.(heroCacheSquad.uid, atgmYaw, atgmYaw, { lockAim: true });
        if (s4Shot.canFire) {
          if (scene4Enemy) {
            scene4Enemy.alive = true;
            scene4Enemy.hp = Math.max(scene4Enemy.hp || 100, 100);
            scene4Enemy.facingYaw = atgmYaw + Math.PI;
            r3d?.setUnitOrientation?.(scene4Enemy.uid, atgmYaw + Math.PI, atgmYaw + Math.PI, { lockAim: true });
            const s4Snap = this._capturePreStrikeTarget(scene4Enemy, tgt4X, tgt4Y);
            if (s4Snap) this.renderer.registerPreStrikeTarget({ ...s4Snap, killed: true }, 560);
            scene4Enemy.alive = false;
            scene4Enemy.hp = 0;
          }
          r3d?.recordUnitFire(heroCacheSquad.uid, heroCacheSquad.x, heroCacheSquad.y, tgt4X, tgt4Y, {
            warhead: 'kinetic',
            spriteType: 'atg',
            flightDurationMs: 560
          });
          soundEngine.playShot('kinetic', 'atg', { pan: this._tilePan(heroCacheSquad.x, heroCacheSquad.y) });
          this._scheduleDemoTimer(() => {
            r3d?.spawnExplosion3D(tgt4X, tgt4Y, 1.55, true);
            soundEngine.playExplosion(1.45, { pan: this._tilePan(tgt4X, tgt4Y) });
          }, 560);
        }
      }
    }

    // ── SCENE 5 (27.4 – 37.2s): Straight Open-Avenue FPV Dive -> 0.3s NO VIDEO SIGNAL (1.2m pre-turret) -> Overhead BDA! ──
    if (demo.stage < 9 && sec >= 27.42) {
      demo.stage = 9;
      r3d?.skipDuelCam?.();
      r3d?.skipStoryMoveCam?.();
      r3d?.resetExplosionCount?.();
      this.playTacticalRadio('demo_s5_fpv_in', { isDemo: true });
      const op = heroFpv || heroTank;
      const tgt = scene3Tank || getAliveUnits(this.state, 'enemy').find((u) => !getUnitType(u.typeId)?.staticObj);
      const corr = demo.fpvCorridor || resolveScene5OpenAvenueCorridor(this.state, [assBldg, bldg, cacheP]);
      demo.fpvCorridor = corr;
      const centerT = { x: corr.toX, y: corr.toY };
      demo.fpvCenterTargetPos = centerT;
      if (op && tgt) {
        if (r3d) {
          r3d._unitMarches?.clear?.();
          r3d._preStrikeGhosts = [];
          r3d._pickupScenes = [];
          r3d._activeGarrisonFire = [];
        }
        const findFarOpenGround = (excludeUid) => {
          for (let ry = this.state.height - 1; ry >= 0; ry--) {
            for (let rx = 0; rx < this.state.width; rx++) {
              if (Math.hypot(rx - centerT.x, ry - centerT.y) < 6.5) continue;
              const rtl = getTile(this.state, rx, ry);
              if (!rtl || rtl.type === 'building' || rtl.type === 'urban_block' || rtl.type === 'ruins' || rtl.type === 'water') continue;
              const occ = getUnitAt(this.state, rx, ry);
              if (!occ || occ.uid === excludeUid) return { x: rx, y: ry };
            }
          }
          return { x: 0, y: this.state.height - 1 };
        };
        for (const u of this.state.units || []) {
          if (!u || !u.alive || u.uid === tgt.uid) continue;
          if (Math.hypot(u.x - centerT.x, u.y - centerT.y) <= 6.5) {
            const safeFar = findFarOpenGround(u.uid);
            u.x = safeFar.x;
            u.y = safeFar.y;
          }
        }
        tgt.alive = true;
        tgt.hp = Math.max(tgt.hp || 100, 100);
        tgt.x = corr.toX;
        tgt.y = corr.toY;
        this.renderer.triggerPipCam({
          mode: 'fpv_radio',
          attackerType: 'fpv',
          targetType: 'tnk',
          targetFaction: tgt.faction || 'red',
          targetUid: tgt.uid,
          fromX: corr.fromX,
          fromY: corr.fromY,
          toX: corr.toX,
          toY: corr.toY,
          killed: true,
          isVehicleTarget: true,
          strictAvenue: true,
          jammed: false,
          inEwZone: true,
          cinemaDemoActive: true,
          startAltM: 12.0,
          flightDurationMs: 3650,
          staticCutMs: 300,
          bdaHoldMs: 5800,
          onContactCut: () => {
            if (this._cinemaDemo) this._cinemaDemo._cutS5Voice = true;
          },
          onBdaStart: () => {
            if (this._cinemaDemo?.active && !this._cinemaDemo._voicedS5Bda) {
              this._cinemaDemo._voicedS5Bda = true;
              this.playTacticalRadio('demo_s5_bda', { isDemo: true });
            }
          },
          lang
        });
      }
    }
    if (!demo._voicedS5Bda && sec >= 31.42) {
      demo._voicedS5Bda = true;
      this.playTacticalRadio('demo_s5_bda', { isDemo: true });
    }

    // Seamless full reset at 37.2s with smooth cross-fade right back into Scene 1!
    if (sec >= DEMO_LOOP_SEC) {
      this.startCinemaDemo();
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 5-TACT CONVEYOR, SAFE TACT-5 AUTO-SUPPLY & 3-DOCTRINE DEV AUTO-BATTLE
  // ═══════════════════════════════════════════════════════════════════════════

  _initMatchTactConveyor(launchConfig = {}) {
    const isTutOrPuz = Boolean(this.state?.scenario?.isTutorial || this.state?.scenario?.isPuzzle);
    const isBakhmut = this.state?.scenarioId === 'bakhmut';
    const reqMode = launchConfig?.conveyorMode;
    const savedMode = this.profile?.settings?.conveyorMode;
    const defaultMode = isBakhmut
      ? (CONVEYOR_MODES.includes(savedMode) && savedMode !== 'strict' ? savedMode : 'flexible')
      : (CONVEYOR_MODES.includes(savedMode) ? savedMode : 'free');
    const mode = CONVEYOR_MODES.includes(reqMode) ? reqMode : defaultMode;

    this._tactState.enabled = !isTutOrPuz;
    this._tactState.mode = isTutOrPuz ? 'free' : mode;
    this._tactState.currentTact = 1;
    this._tactState.ambushWaitIds = new Set();
    this._tactState.suppressedMap = new Map();
    this._tactState.runningTact5 = false;
    this._tactState.tact1Exited = false;

    this.uiState.tactState = this._tactState;
    this.uiState.conveyorMode = this._tactState.mode;
    this.uiState.suppressedTiles = [];
    this._autoSupplyRanThisTurn = false;
    // RC4.4: Permanent autonomous rear supply (Supply Truck is always auto-managed)
    this.uiState.rearSupplyAuto = true;
    this.uiState.autoSupply = true;

    // Keep noisy unsolicited advice banners off on the 5-tact Bakhmut conveyor
    if (this._tactState.enabled && this._tactState.mode !== 'free' && !isTutOrPuz) {
      this.uiState.guideEnabled = false;
      this.uiState.guideOnDemand = false;
      this.uiState.guideStep = null;
      this.uiState.guideArc3D = null;
    }
  }

  _resetRoundTactConveyor() {
    this._autoSupplyRanThisTurn = false;
    if (!this._tactState) return;
    this._tactState.currentTact = 1;
    this._tactState.ambushWaitIds.clear();
    this._tactState.suppressedMap.clear();
    this._tactState.runningTact5 = false;
    this._tactState.tact1Exited = false;
    this.uiState.suppressedTiles = [];
  }

  _recordTact2Suppression(tx, ty, aoeRadius = 0) {
    const s = this.state;
    if (!s || tx == null || ty == null || !this._tactState?.suppressedMap) return;
    const r = Math.max(0, Number(aoeRadius) || 0);
    for (let gy = Math.max(0, ty - r); gy <= Math.min(s.height - 1, ty + r); gy++) {
      for (let gx = Math.max(0, tx - r); gx <= Math.min(s.width - 1, tx + r); gx++) {
        const tl = getTile(s, gx, gy);
        if (!tl) continue;
        const en = getUnitAt(s, gx, gy);
        const isCenter = gx === tx && gy === ty;
        const isTargetable = isCenter || tl.type === 'building' || tl.type === 'ruins' || Boolean(en && en.alive && en.team !== 'player');
        if (isTargetable) {
          this._tactState.suppressedMap.set(`${gx},${gy}`, { x: gx, y: gy, turn: s.turn || 1 });
        }
      }
    }
    this.uiState.suppressedTiles = Array.from(this._tactState.suppressedMap.values());
  }

  setConveyorMode(mode) {
    if (!CONVEYOR_MODES.includes(mode)) return false;
    this._tactState.mode = mode;
    this._tactState.enabled = Boolean(this.state && !this.state.scenario?.isTutorial && !this.state.scenario?.isPuzzle);
    this.uiState.conveyorMode = mode;
    this.profile = updateSavedSettings({ conveyorMode: mode });
    if (this.state && this.state.activeTeam === 'player' && !this.state.over) {
      setActionMode(this.state, 'normal');
      if (mode === 'strict') {
        const curSel = getSelectedUnit(this.state);
        if (!curSel || !canUnitActInTact(this.state, curSel, this._tactState)) {
          const lead = this._getActionableSquadsForTact(this.state, this._tactState.currentTact)[0] ||
            this._selectTurnStartSquad(this.state);
          if (lead) {
            setSelectedUnit(this.state, lead.uid);
            this.panToUnitWithRadius(lead, [], false);
            this.renderer?.renderer3d?.camera?.restoreUserCameraDistance?.();
          }
        }
      }
      this._recomputeHighlights();
      this.ui.updateHud(this.state, this.uiState);
    }
    return true;
  }

  cycleConveyorMode() {
    const cur = this._tactState?.mode || 'strict';
    const next = CONVEYOR_MODES[(CONVEYOR_MODES.indexOf(cur) + 1) % CONVEYOR_MODES.length];
    return this.setConveyorMode(next);
  }

  setRearSupplyAuto(enabled) {
    this.uiState.rearSupplyAuto = Boolean(enabled);
    this.uiState.autoSupply = this.uiState.rearSupplyAuto;
    this.profile = updateSavedSettings({
      rearSupplyAuto: this.uiState.rearSupplyAuto,
      autoSupply: this.uiState.autoSupply
    });
    if (this.state) {
      this._recomputeHighlights();
      this.ui.updateHud(this.state, this.uiState);
    }
    return this.uiState.rearSupplyAuto;
  }

  toggleRearSupplyAuto() {
    return this.setRearSupplyAuto(this.uiState.rearSupplyAuto !== true);
  }

  toggleDevFreeUnlock() {
    const next = !Boolean(this.profile?.settings?.devUnlockFreeBattle);
    this.profile = updateSavedSettings({ devUnlockFreeBattle: next });
    this.ui.setProgress?.(this.profile);
    this.ui.renderTitleScreen?.();
    return next;
  }

  handleInitiativeTactClick(tactNum) {
    const s = this.state;
    if (!s || s.over || s.activeTeam !== 'player' || this.aiRunning || this._autoBattle?.active) return;
    const target = Math.max(1, Math.min(5, Number(tactNum) || 1));
    const cur = Number(this._tactState.currentTact) || 1;

    if (this._tactState.mode === 'flexible') {
      if (target === 5) {
        void this._runTact5AndEndTurn();
        return;
      }
      this._tactState.currentTact = target;
      setActionMode(s, 'normal');
      const lead = this._getActionableSquadsForTact(s, target)[0];
      if (lead) {
        this.selectUnitById(lead.uid, { noCamera: true, fromTactSync: true });
        this.panToUnitWithRadius(lead, [], false);
        this.renderer?.renderer3d?.camera?.restoreUserCameraDistance?.();
      } else {
        this._recomputeHighlights();
      }
      this.ui.updateHud(s, this.uiState);
      return;
    }

    // Strict mode: clicking any tact (1..4) with live actionable squads switches cleanly into it!
    if (target === 5) {
      const anyLeft = this._getAllConveyorActionableSquads(s);
      if (anyLeft.length === 0) {
        void this._runTact5AndEndTurn();
      } else {
        this.advanceToNextTact();
      }
      return;
    }
    const targetPool = this._getActionableSquadsForTact(s, target);
    if (targetPool.length > 0) {
      this._tactState.currentTact = target;
      setActionMode(s, 'normal');
      const lead = targetPool[0];
      this.selectUnitById(lead.uid, { noCamera: true, fromTactSync: true });
      this.panToUnitWithRadius(lead, [], false);
      this.renderer?.renderer3d?.camera?.restoreUserCameraDistance?.();
      this.ui.updateHud(s, this.uiState);
    } else if (target !== cur) {
      this.advanceToNextTact();
    }
  }

  advanceToNextTact() {
    const s = this.state;
    if (!s || s.over || s.activeTeam !== 'player' || this.aiRunning || this._tactState.runningTact5) return false;
    if (this.uiState?.onboarding?.active && this.uiState.onboarding.step === 4) {
      this._advanceOnboarding('end_turn');
    }
    this._cancelAutoCycleTimer();
    this._cancelHqReturnTimer();
    setActionMode(s, 'normal');

    const curTact = Math.max(1, Math.min(4, Number(this._tactState.currentTact) || 1));
    if (curTact === 1) {
      this._tactState.tact1Exited = true;
    }
    const scanOrder = this._getConveyorTactScanOrder(curTact);
    for (let i = 0; i < scanOrder.length; i++) {
      const nextTact = scanOrder[i];
      const pool = this._getActionableSquadsForTact(s, nextTact);
      if (pool.length > 0) {
        this._tactState.currentTact = nextTact;
        const lead = pool[0];
        this.selectUnitById(lead.uid, { noCamera: true, fromTactSync: true });
        this.panToUnitWithRadius(lead, [], false);
        this._applyUnitCameraDistance(lead);
        this.ui.updateHud(s, this.uiState);
        return true;
      }
    }

    // Strict guard: NEVER auto-advance to Tact 5 / end player turn while ANY squad in Tacts 1–4
    // still has hasMeaningfulActions === true!
    if (!this._autoBattle?.active) {
      const stillReadyAnyTact = this._getAllConveyorActionableSquads(s);
      if (stillReadyAnyTact.length > 0) {
        const fallback = stillReadyAnyTact[0];
        const fbTact = getEffectiveUnitTact(fallback, this._tactState?.ambushWaitIds);
        if (fbTact >= 1 && fbTact <= 4) this._tactState.currentTact = fbTact;
        this.selectUnitById(fallback.uid, { noCamera: true, fromTactSync: true });
        this.panToUnitWithRadius(fallback, [], false);
        this._applyUnitCameraDistance(fallback);
        this.ui.updateHud(s, this.uiState);
        return true;
      }
    }

    void this._runTact5AndEndTurn();
    return true;
  }

  async _executeAutonomousSupplyTact5({ speed = 1 } = {}) {
    const s = this.state;
    if (!s || s.over || s.activeTeam !== 'player') {
      return { skipped: true, resuppliedCount: 0 };
    }
    const trucks = getAliveUnits(s, 'player').filter(
      (u) => u && u.alive && u.typeId === 'supply_truck' && u.embarkedInId == null
    );
    if (!trucks.length || this.uiState.rearSupplyAuto !== true) {
      return {
        skipped: true,
        stoppedByToggle: this.uiState.rearSupplyAuto !== true,
        resuppliedCount: 0
      };
    }

    const lang = s.lang || 'ru';
    const fastTest = typeof window !== 'undefined' && Boolean(window.__gzFastAutoBattle);
    const spd = fastTest ? 100 : Math.max(1, Number(speed) || 1);
    let totalResupplied = 0;

    for (const truck of trucks) {
      if (!this.inGame || this.state !== s || s.over) break;
      const route = AIController.planCoreAutoSupplyRoute?.(s, truck, {
        rearSupplyAuto: this.uiState.rearSupplyAuto === true,
        resupplyRadius: 3,
        maxStops: Math.max(4, truck.supplyPool ?? truck.resupplyCharges ?? 6)
      }) || planSafeAutoSupplyTurn(s, truck, {
        rearSupplyAuto: this.uiState.rearSupplyAuto === true,
        prevPosByUnit: this._autoBattle?.prevPosByUnit || null,
        recentPosByUnit: this._autoBattle?.recentPosByUnit || null
      });
      // When all allies are 100% full, Tact 5 skips in 0 sec!
      if (route.skipZeroSec) continue;

      const stops = Array.isArray(route.stops) && route.stops.length > 0
        ? route.stops
        : [{ move: route.move, toX: route.move?.x ?? truck.x, toY: route.move?.y ?? truck.y }];

      let truckDeliveredTotal = 0;
      let truckAmmoOrBatDelivered = 0;

      for (let stopIdx = 0; stopIdx < stops.length; stopIdx++) {
        if (!this.inGame || this.state !== s || s.over || !truck.alive) break;
        const remPool = truck.supplyPool ?? truck.resupplyCharges;
        if (typeof remPool === 'number' && remPool <= 0) break;

        const stop = stops[stopIdx];
        const supX = stop?.move?.x ?? truck.x;
        const supY = stop?.move?.y ?? truck.y;
        if (!this.renderer?.isTileInCentralDeadzone?.(s, supX, supY, 0.66)) {
          this.renderer?.glideTo?.(s, supX, supY, 340);
        }

        if (stop?.move && (stop.move.x !== truck.x || stop.move.y !== truck.y)) {
          // Ensure transit AP for each leg of the multi-stop Tact-5 convoy tour
          truck.moved = false;
          const startPos = { x: truck.x, y: truck.y };
          let mvRes = UnitManager.moveUnit(s, truck, stop.move.x, stop.move.y, stop.move.path || null);
          if (!mvRes?.ok) {
            mvRes = UnitManager.moveUnit(s, truck, stop.move.x, stop.move.y, null);
          }
          if (mvRes?.ok) {
            this._recordMoveOverwatchEvents(mvRes.overwatchEvents, truck);
            const usedPath = Array.isArray(mvRes.path) && mvRes.path.length >= 2
              ? mvRes.path
              : (stop.move.path || [startPos, { x: truck.x, y: truck.y }]);
            this.renderer?.startUnitMarch?.(truck, usedPath, 'wheeled', s, {
              moveCamMode: 'hq',
              cinemaDemoActive: false
            });
            this.renderer?.recordTrackPath?.(usedPath, 'wheeled');
            this._markTurnStep('supply');
            if (fastTest) {
              await sleep(5);
            } else {
              await this.waitForVisualSettle({
                postQuietMs: Math.round(240 / spd),
                maxWaitMs: 12000,
                shouldAbort: () => !this.inGame || this.state !== s || s.over
              });
            }
          }
        }

        if (route.waitBehindCover && !stop?.move && stopIdx === 0) {
          this.renderer?.spawnFloatingText?.(
            truck.x,
            truck.y,
            t(lang, 'rear.waiting_behind_cover'),
            '#fbbf24',
            0,
            2200
          );
          this.ui.updateHud(s, this.uiState);
          await sleep(Math.round(360 / spd));
          break;
        }

        // Skip delivery on pure transit legs so cargo is never burned on road scratches before reaching dry FPVs!
        if (stop?.isTransitOnly) {
          continue;
        }

        // AoE replenishment at every delivery stop — refills ALL needy friendly squads (incl. fpv_fiber/fpv) within radius 3!
        const areaRes = UnitManager.resupplyArea(s, truck, { radius: 3, ignoreAp: true });
        if (areaRes?.ok && areaRes.targets?.length > 0) {
          const deliveredHere = areaRes.resuppliedCount || areaRes.targets.length;
          let ammoOrBatHere = 0;
          totalResupplied += deliveredHere;
          truckDeliveredTotal += deliveredHere;
          for (let idx = 0; idx < areaRes.targets.length; idx++) {
            const tg = areaRes.targets[idx];
            const restoredAmmoOrBat = (tg.ammoRestored || 0) > 0 || (tg.batteryRestored || 0) > 0;
            if (restoredAmmoOrBat) {
              ammoOrBatHere++;
              truckAmmoOrBatDelivered++;
              const arcLbl = areaRes.targets.length > 1
                ? t(lang, 'rear.resupply_arc_float', { i: ammoOrBatHere, max: areaRes.targets.length })
                : t(lang, 'rear.resupply_aoe_unit_float');
              this.renderer?.spawnSupplyArc?.(
                truck.x,
                truck.y,
                tg.x,
                tg.y,
                arcLbl,
                Math.round(760 / spd)
              );
            } else if (Math.round(Number(tg.hpRestored) || 0) > 0) {
              this.renderer?.spawnFloatingText?.(
                tg.x,
                tg.y,
                `+${Math.round(Number(tg.hpRestored) || 0)} ${t(this.state?.lang || 'ru', 'hud6a.hp_unit')}`,
                '#4ade80',
                0,
                Math.round(850 / spd)
              );
            }
          }
          soundEngine.playSupply(this._tilePan(truck.x, truck.y));
          this._markTurnStep('supply');
          await sleep(Math.round((stopIdx < stops.length - 1 ? 460 : 620) / spd));
        }
      }

      if (truckDeliveredTotal > 0) {
        if (truckAmmoOrBatDelivered > 0) {
          this.playTacticalRadio('tact5_supply');
        }
        if (truckDeliveredTotal > 1 && !fastTest) {
          this.renderer?.showTacticalAlert?.(
            t(lang, 'rear.resupply_aoe_toast', { n: truckDeliveredTotal }),
            'info',
            2400
          );
        }
        this._recomputeHighlights();
        this.ui.updateHud(s, this.uiState);
      }
    }

    return { skipped: totalResupplied === 0, resuppliedCount: totalResupplied };
  }

  async _runTact5AndEndTurn() {
    if (
      this._tactState.runningTact5 ||
      this.aiRunning ||
      !this.inGame ||
      !this.state ||
      this.state.over ||
      this.state.activeTeam !== 'player'
    ) {
      return;
    }
    const session = this._matchSession;
    this._cancelAutoCycleTimer();
    this._tactState.runningTact5 = true;
    this._tactState.currentTact = 5;
    setSelectedUnit(this.state, null);
    setActionMode(this.state, 'normal');
    this._recomputeHighlights();
    this.ui.updateHud(this.state, this.uiState);

    try {
      this._autoSupplyRanThisTurn = true;
      const spd = this._autoBattle?.active ? (this._autoBattle.speed || 1) : 1;
      await runWithStepWatchdog(
        this._executeAutonomousSupplyTact5({ speed: spd }),
        Math.max(18000, AUTO_BATTLE_STEP_WATCHDOG_MS * 3),
        () => this._forceCloseAiStepAnims()
      );
    } finally {
      this._tactState.runningTact5 = false;
    }

    if (
      this._matchSession === session &&
      this.inGame &&
      this.state &&
      !this.state.over &&
      this.state.activeTeam === 'player' &&
      !this.aiRunning
    ) {
      await this.endPlayerTurn();
    }
  }

  // ── Block 3: Dev Auto-Battle (3 Chess Doctrines Over 5 Tacts) ──

  _syncAutoBattleUiState() {
    const active = Boolean(this._autoBattle.active);
    const mode = active ? (this._autobattleMode === 'urban' ? 'urban' : 'overview') : 'off';
    this._autobattleMode = mode;
    this._autoBattle.mode = mode;
    this.uiState.autoSingleTurn = Boolean(active && this._autoBattle.singleTurn);
    this.uiState.autoBattleActive = active;
    if (!active) this.uiState.autoOrderUnitId = null;
    this.uiState.autobattleMode = mode;
    this.uiState.isSpectatorAutoBattle = active;
    this.uiState.autoBattleDoctrine = this.state?.autoDoctrine || 'balanced';
    this.uiState.autoBattlePaused = Boolean(this._autoBattle.paused);
    this.uiState.autoBattleSpeed = Number(this._autoBattle.speed) || 1;
    this.uiState.autoBattleStatus = this._autoBattle.statusText || '';
    this.uiState.autoBattleCycleAll = Boolean(this._autoBattle.cycleAll);
  }

  _createFreshAutoBattleTelemetry() {
    return {
      activePhase: 'idle',
      autobattleMode: this._autobattleMode || 'off',
      urbanEntryGy: this.state ? this.getUrbanEntryGy(this.state) : null,
      activeUnitId: null,
      unitsInspected: [],
      strictOrderViolationsCount: 0,
      unitsActedWithoutZoomCheckCount: 0,
      unitsActedWithoutSquadCam360Count: 0,
      friendlyUnitsExecutedTacticalActionsTurn1: 0,
      autoTriggeredEndTurn1: false,
      autoStartedTurn2Inspection: false,
      postStopAiActionsCount: 0,
      squadCamEntriesCount: 0,
      directUrbanSquadSwitchesCount: 0,
      overviewReturnsCount: 0,
      hqSupportUsed: { hq_satellite: 0, hq_artillery: 0, hq_missile: 0, hq_resupply: 0 },
      friendlyFireCount: 0,
      buildingEntriesCount: 0,
      buildingEntryEvents: [],
      droneActionsCount: 0,
      mortarSalvosCount: 0,
      rpgShotsCount: 0,
      grenadeThrowsCount: 0,
      stalledFullTurnsCount: 0,
      skippedColdRearMoves: 0,
      strikeTargetScreenSamples: [],
      prematureTurnFlipCount: 0,
      turnFlipAudits: [],
      supportStrikeEvents: [],
      turnSnapshots: [],
      lastStopAtMs: 0
    };
  }

  getAutoBattleTelemetry() {
    return {
      active: Boolean(this._autoBattleActive),
      autobattleMode: this._autobattleMode || 'off',
      urbanEntryGy: this.state ? this.getUrbanEntryGy(this.state) : null,
      runId: this._autoBattleRunId || 0,
      ...(this._autoBattleTelemetry || this._createFreshAutoBattleTelemetry()),
      inspections: Array.from(this._autoBattleInspection?.values?.() || [])
    };
  }

  getUrbanEntryGy(state = this.state) {
    if (!state || !Array.isArray(state.grid) || state.grid.length === 0) return 10;
    const h = state.grid.length;
    const maxScanY = Math.max(0, h - 4);
    let southernDenseRow = -1;
    let southernAnyRow = -1;
    for (let y = 0; y <= maxScanY; y++) {
      const row = state.grid[y];
      if (!Array.isArray(row)) continue;
      let bldgCount = 0;
      for (let x = 0; x < row.length; x++) {
        const tt = row[x]?.type;
        if (tt === 'building' || tt === 'urban_block') bldgCount++;
      }
      if (bldgCount >= 1) southernAnyRow = y;
      if (bldgCount >= 2) southernDenseRow = y;
    }
    if (southernDenseRow >= 0) return southernDenseRow;
    if (southernAnyRow >= 0) return southernAnyRow;
    return Math.floor(h * 0.55);
  }

  _isAutoBattleRearSupportUnit(u) {
    if (!u) return true;
    return (
      u.typeId === 'mor' ||
      u.typeId === 'mortar' ||
      u.typeId === 'uav' ||
      u.typeId === 'fpv' ||
      u.typeId === 'fpv_fiber' ||
      u.typeId === 'ew' ||
      u.typeId === 'rer_station' ||
      u.typeId === 'supply_truck' ||
      u.typeId === 'hq_bunker'
    );
  }

  _shouldUseUrbanSquadCam(state, u) {
    if (!state || !u || !u.alive || this._isAutoBattleRearSupportUnit(u)) return false;
    const tile = getTile(state, u.x, u.y);
    if (tile && tile.type === 'building') return true;
    const urbanEntryGy = this.getUrbanEntryGy(state);
    return (u.y | 0) <= urbanEntryGy;
  }

  stopAutoBattle({ keepDoctrine = true } = {}) {
    this._autoBattleActive = false;
    this._autobattleMode = 'off';
    this._autoBattleRunId = (this._autoBattleRunId || 0) + 1;
    this._autoBattle.token = this._autoBattleRunId;
    this._autoBattle.active = false;
    this._autoBattle.singleTurn = false;
    this._autoBattle.mode = 'off';
    this._autoBattle.pendingAfterFlyover = false;
    this._autoBattle.paused = false;
    this._autoBattle.runningLoop = false;
    this._autoBattle.statusText = '';
    if (this._autoBattleTelemetry) {
      this._autoBattleTelemetry.activePhase = 'stopped';
      this._autoBattleTelemetry.autobattleMode = 'off';
      this._autoBattleTelemetry.activeUnitId = null;
      this._autoBattleTelemetry.lastStopAtMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    }
    if (!keepDoctrine) {
      this._autoBattle.doctrineId = 'urban_assault';
      this._autoBattle.cycleAll = false;
    }
    this.uiState.guideArc3D = null;
    this.uiState.hoverPath = null;
    this._syncAutoBattleUiState();
  }

  stopAutoBattleWithCleanReturn() {
    const wasActive = Boolean(this._autoBattleActive || this._autoBattle?.active);
    this._cancelAutoCycleTimer();
    this._cancelHqReturnTimer();
    this.stopAutoBattle({ keepDoctrine: true });
    this.uiState.manualTestPaused = false;
    const r3d = this.renderer?.renderer3d;
    if (r3d?._squadCam) {
      r3d._squadCam.orbitDurationMs = 0;
      r3d._squadCam.orbitElapsedMs = 0;
      r3d._squadCam.autoStrikeLiftMs = 0;
      r3d._squadCam.autoStrikeLiftGoal = 0;
      r3d._squadCam.allowRearSupport = false;
    }
    if (this.isSquadCamActive()) {
      const sqU = this.state ? getUnitById(this.state, r3d?._squadCam?.unitId ?? this.uiState.squadCamUnitId) : null;
      if (!sqU || !sqU.alive || sqU.team !== 'player' || this._isRearOverviewOnlyUnit(sqU)) {
        this.exitSquadCam(false, { manual: true });
      }
    }
    if (this.state && this.state.activeTeam === 'player' && !this.aiRunning && !this.state.over) {
      setActionMode(this.state, 'normal');
      this._sanitizePlayerInputLocks();
      r3d?.cancelSmoothOverviewGlide?.();
      this.uiState.weaponSelectActive = false;
    this.uiState.weaponExplicitUid = null;
    this.uiState.weaponExplicitSlot = null;
      this.uiState.weaponExplicitUid = this.uiState.weaponExplicitSlot = null;
      this.uiState.weaponAimMode = false;
      const selected = getSelectedUnit(this.state);
      if (!selected || MapEngine.getRemainingMoveApBudget(selected) <= 0) {
        const ready = this.state.units.find(a => a.team === 'player' && a.alive && MapEngine.getRemainingMoveApBudget(a)>0);
        if (ready) setSelectedUnit(this.state,ready.uid);
      }
      this._recomputeHighlights();
    }
    this.ui?.invalidateHud6aCache?.();
    if (this.state) this.ui.updateHud(this.state, this.uiState);
    return wasActive;
  }

  startAutoBattleDevMatch(docId = 'urban_assault', opts = {}) {
    soundEngine.resumeAudio();
    const doc = getAutoBattleDoctrine(docId);
    const customSelection = doc.customSelection.map((it) => ({ ...it }));
    if (opts?.speed && AUTO_BATTLE_SPEEDS.includes(Number(opts.speed))) {
      this._autoBattle.speed = Number(opts.speed);
    } else {
      this._autoBattle.speed = 1;
    }
    this.startMatch({
      scenarioId: 'bakhmut',
      difficulty: 'medium',
      weather: 'clear',
      playerFaction: 'blue',
      customSelection,
      conveyorMode: 'strict',
      skipFlyover: Boolean(opts?.skipFlyover),
      skipOpsBrief: true,
      skipSeamless: Boolean(opts?.skipSeamless),
      autoBattleDoctrine: doc.id,
      autoBattleCycleAll: Boolean(opts?.cycleAll)
    });
  }

  toggleAutoBattleMode(targetMode = 'overview') {
    if (!this.inGame || !this.state || this.state.over) return;
    if (this._autoBattleActive) return this.stopAutoBattleWithCleanReturn();
    if (this.aiRunning || this.state.activeTeam !== 'player' || this._endTurnInFlight) return;
    const keepExistingSquadCam = this.isSquadCamActive();
    const desiredMode = keepExistingSquadCam ? 'squad' : 'overview';
    this._autoBattle.singleTurn = targetMode === 'turn';
    this.state.pendingCombat = null;
    this._clearUndo('undo.blocked_intel');
    this._cancelHqReturnTimer();
    setActionMode(this.state,'normal');
    this._cancelAutoCycleTimer();
    const runId = ++this._autoBattleRunId;
    this._autoBattleActive = true;
    this._autobattleMode = desiredMode;
    this._autoBattle.active = true;
    this._autoBattle.mode = desiredMode;
    this._autoBattle.paused = false;
    this._autoBattle.token = runId;
    this._autoBattleInspection = new Map();
    this._autoBattleTelemetry = this._createFreshAutoBattleTelemetry();
    this._autoBattleTelemetry.autobattleMode = desiredMode;
    this.ui.hideAllTransientOverlays?.(true);
    if (keepExistingSquadCam && this.renderer?.renderer3d?._squadCam) {
      this.renderer.renderer3d._squadCam.allowRearSupport = true;
      this.uiState.squadCamActive = true;
      this._lastSquadCamCutAtMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    }
    this._syncAutoBattleUiState();
    this.ui?.invalidateHud6aCache?.();
    this.ui.updateHud(this.state, this.uiState);
    if (!this.renderer?.isPreBattleFlyoverActive?.()) {
      void this._beginAutoBattleLoop(runId);
    } else {
      this._autoBattle.pendingAfterFlyover = true;
    }
  }

  toggleAutoBattle() {
    this.toggleAutoBattleMode('overview');
  }

  _isAutoBattleRunValid(runId, session) {
    return Boolean(
      this._autoBattleActive &&
      this._autoBattle.active &&
      this._autoBattleRunId === runId &&
      this._matchSession === session &&
      this.inGame &&
      this.state &&
      !this.state.over
    );
  }

  _waitForAutoBattleVisualSettle(runId, session, { postQuietMs = 250, minElapsedMs = 0, maxWaitMs = 14000 } = {}) {
    return this.waitForVisualSettle({
      postQuietMs,
      minElapsedMs,
      maxWaitMs,
      shouldAbort: () => !this._isAutoBattleRunValid(runId, session)
    });
  }

  _commanderTempo() {
    const spd = Number(this._autoBattle.speed) || 1;
    return spd >= 4 ? 3.2 : spd >= 2 ? 1.8 : spd <= 0.5 ? 0.55 : 1;
  }

  _projectAutoBattleTileNorm(s, gx, gy) {
    const r3d = this.renderer?.renderer3d;
    if (!r3d?.projectTileToScreen || !Number.isFinite(gx) || !Number.isFinite(gy)) return null;
    const sp = r3d.projectTileToScreen(s, gx, gy, 0.35);
    if (!sp || !sp.visible) return null;
    const vw = r3d.viewW || 1920;
    const vh = r3d.viewH || 1080;
    return { xn: sp.x / vw, yn: sp.y / vh, px: sp.x, py: sp.y };
  }

  async _waitForSquadCamCalmCadence(nextUnitId, shouldAbort = null) {
    if (!this.isSquadCamActive()) return;
    if (typeof window !== 'undefined' && Boolean(window.__gzFastAutoBattle)) return;
    const r3d = this.renderer?.renderer3d;
    const curUid = r3d?._squadCam?.unitId ?? this.uiState.squadCamUnitId;
    if (nextUnitId == null || curUid == null || nextUnitId === curUid) return;
    const curUnit = this.state ? getUnitById(this.state, curUid) : null;
    const keepExpendedFpvAnchor = Boolean(curUnit?._expendedBySelfFpv && this.state?.activeTeam === 'player');
    if (!curUnit || (!curUnit.alive && !keepExpendedFpvAnchor)) return;
    const minDwellMs = computeAutoBattleSquadCamMinDwellMs(this._autoBattle?.speed || 1);
    const maxWaitDeadline = (typeof performance !== 'undefined' ? performance.now() : Date.now()) + 3800;
    while ((typeof performance !== 'undefined' ? performance.now() : Date.now()) < maxWaitDeadline) {
      if (typeof shouldAbort === 'function' && shouldAbort()) return;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const lastSwitchMs = Math.max(this._lastSquadCamCutAtMs || 0, r3d?._lastSquadCamUnitSwitchAtMs || 0);
      const elapsed = lastSwitchMs > 0 ? (now - lastSwitchMs) : Infinity;
      if (!this.isVisualBusy() && elapsed >= minDwellMs) break;
      await new Promise((res) => requestAnimationFrame(res));
    }
  }

  _applyAutoBattleCameraPlan(s, order, camPlan) {
    const r3d = this.renderer?.renderer3d;
    if (camPlan?.isPassiveOrder || !isActiveAutoBattleCameraOrder(s, order)) {
      if (this._autoBattleTelemetry) {
        this._autoBattleTelemetry.skippedPassiveDefendCuts = (this._autoBattleTelemetry.skippedPassiveDefendCuts || 0) + 1;
      }
      return false;
    }
    // The scan owns both camera modes from the accepted order through the reading pause.
    if (order.type === 'satellite') return true;
    if (this.isSquadCamActive()) {
      const prevSqUid = r3d?._squadCam?.unitId ?? this.uiState.squadCamUnitId;
      const sqPlan = camPlan?._sqPlan !== undefined
        ? camPlan._sqPlan
        : planAutoBattleSquadCamPose(s, order, {
            currentSquadCamUid: prevSqUid,
            speed: this._autoBattle?.speed || 1
          });
      if (sqPlan) {
        if (sqPlan.unitId !== prevSqUid) {
          this._lastSquadCamCutAtMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
        }
        r3d?.directAutoBattleSquadCam?.(s, sqPlan.unitId, this.uiState, sqPlan);
        this.uiState.squadCamActive = true;
        this.uiState.squadCamUnitId = sqPlan.unitId;
      }
      if (camPlan?.isStrike && Number.isFinite(camPlan.targetGx) && Number.isFinite(camPlan.targetGy)) {
        const ordUnitSq = order?.unitId != null ? getUnitById(s, order.unitId) : null;
        const isFpvSq = Boolean(ordUnitSq && (ordUnitSq.typeId === 'fpv' || ordUnitSq.typeId === 'fpv_fiber'));
        const isMorSq = Boolean(ordUnitSq && (ordUnitSq.typeId === 'mor' || ordUnitSq.typeId === 'mortar'));
        const tileDSq = Math.hypot(camPlan.targetGx - (camPlan.shooterGx ?? camPlan.targetGx), camPlan.targetGy - (camPlan.shooterGy ?? camPlan.targetGy));
        if (ordUnitSq && order.type === 'attack') {
          r3d?.triggerSquadCamShotHold?.(1450,camPlan.targetGx,camPlan.targetGy);
        }
        r3d?.openCombatCorridorCutaways?.(s, {
          shooter: ordUnitSq,
          fromX: camPlan.shooterGx,
          fromY: camPlan.shooterGy,
          toX: camPlan.targetGx,
          toY: camPlan.targetGy,
          preLeadMs: isMorSq ? 40 : 260,
          flightMs: isFpvSq ? computeFpvStrikeFlightMs(tileDSq, this._autoBattle?.speed || 1) : isMorSq ? computeMortarStrikeFlightMs(tileDSq, 1) * 2 : 620,
          isIndirectArc: Boolean(order?.type === 'hq' || ordUnitSq?.typeId === 'mor' || ordUnitSq?.typeId === 'art' || ordUnitSq?.typeId === 'mrl'),
          isFpv: isFpvSq
        });
      }
      return Boolean(sqPlan);
    }
    if (!camPlan || camPlan.skipCamera) {
      r3d?.clearOverviewFollowUnit?.();
      if (this._autoBattleTelemetry && camPlan?.reason === 'cold_1tile_shift') {
        this._autoBattleTelemetry.skippedColdRearMoves = (this._autoBattleTelemetry.skippedColdRearMoves || 0) + 1;
      }
      return false;
    }
    if (r3d?.camera && Number.isFinite(camPlan.dist)) {
      r3d.camera.userCameraDistance = camPlan.dist;
      r3d.camera.goalDistance = camPlan.dist;
    }
    const followUid = camPlan.isStrike ? -1 : (order?.unitId ?? -1);
    this._focusOverviewOnTileOptical(
      s,
      camPlan.focusGx,
      camPlan.focusGy,
      false,
      0.45,
      camPlan.screenUpBias ?? 0.02,
      360,
      followUid
    );
    // Open the target during camera lead-in. The projectile takes over at launch.
    if (camPlan.isStrike && Number.isFinite(camPlan.targetGx) && Number.isFinite(camPlan.targetGy)) {
      const ordUnit = order?.unitId != null ? getUnitById(s, order.unitId) : null;
      const isFpvOrd = Boolean(ordUnit && (ordUnit.typeId === 'fpv' || ordUnit.typeId === 'fpv_fiber'));
      const isMorOrd = Boolean(ordUnit && (ordUnit.typeId === 'mor' || ordUnit.typeId === 'mortar'));
      const tileD = Math.hypot(camPlan.targetGx - (camPlan.shooterGx ?? camPlan.targetGx), camPlan.targetGy - (camPlan.shooterGy ?? camPlan.targetGy));
      this.renderer?.renderer3d?.openCombatCorridorCutaways?.(s, {
        shooter: ordUnit,
        fromX: camPlan.shooterGx,
        fromY: camPlan.shooterGy,
        toX: camPlan.targetGx,
        toY: camPlan.targetGy,
        preLeadMs: isMorOrd ? 40 : 360,
        flightMs: isFpvOrd ? computeFpvStrikeFlightMs(tileD, this._autoBattle?.speed || 1) : isMorOrd ? computeMortarStrikeFlightMs(tileD, 1) * 2 : 620,
        isIndirectArc: Boolean(order?.type === 'hq' || ordUnit?.typeId === 'mor' || ordUnit?.typeId === 'art' || ordUnit?.typeId === 'mrl'),
        isFpv: isFpvOrd
      });
    }
    return true;
  }

  _playCommanderOrder(s, order, camPlan = null) {
    const u = getUnitById(s,order.unitId);
    const target = getUnitById(s,order.targetId);
    const isPassive = Boolean(camPlan?.isPassiveOrder || !isActiveAutoBattleCameraOrder(s, order));
    const verb = order.ability || (order.type === 'attack' && target?.typeId === 'ew' ? 'strike' :
      order.type === 'move' && u?.attacked ? 'withdraw' : order.type);
    if (!isPassive) {
      this._autoBattle.statusText = t(s.lang,'commander.report',{
        doctrine:t(s.lang,'commander.' + s.autoDoctrine),
        unit:u ? document.querySelector('#hud6a-squad-strip [data-uid="' + u.uid + '"]')?.dataset.callsign || this._formatUnitCallsign(u,s.lang) : t(s.lang,'hud6a.top_sat'),
        order:t(s.lang,'commander.' + verb)
      });
      this._syncAutoBattleUiState();
    }
    if (u && !isPassive) {
      this.selectUnitById(u.uid,{fromAutoBattle:true,noCamera:true});
      if (!camPlan) {
        const r3d = this.renderer?.renderer3d;
        const zb = r3d?.getOverviewZoomBounds?.(s);
        const planNow = planAutoBattleCameraFrame(s, order, {
          speed: this._autoBattle.speed,
          curDist: r3d?.camera?.goalDistance || r3d?.camera?.distance || 22.4,
          minDist: zb?.minDist || 21.6,
          maxDist: zb?.maxDist || 30.8,
          projectNorm: (gx, gy) => this._projectAutoBattleTileNorm(s, gx, gy)
        });
        this._applyAutoBattleCameraPlan(s, order, planNow);
      }
    }
    if (order.type === 'satellite') return this.triggerSectorSatellitePulse(order);
    if (order.type === 'attack') {
      this.uiState.assaultWeaponMode = order.weaponMode;
      s.pendingCombat = {attackerId:u.uid,defenderId:order.targetId,tx:order.toX,ty:order.toY};
      this.confirmCombat(order);
      return u.combatApSpent === u.maxCombatAp;
    }
    if (order.type === 'swap') return this.swapAdjacentUnits(u,target,order)?.ok;
    const act = AIController.applyTeamAction(s,'player',order);
    if (!act) return false;
    if (act.type === 'smoke') this._presentSmoke(u, act.result);
    if (act.type === 'defend') {
      this._heldUnitIdsThisTurn.add(u.uid);
      const r3dDef = this.renderer?.renderer3d;
      const watchedUid = r3dDef?._squadCam?.unitId ?? this.uiState.squadCamUnitId;
      if (!isPassive || (this.isSquadCamActive() && watchedUid === u.uid)) {
        r3dDef?.triggerUnitActionAnim?.(u.uid,'defend',null,null,null,null,260,{activeIdx:-1});
      } else {
        r3dDef?._unitWorldMatsCache?.delete?.(u.uid);
      }
    } else if (act.type === 'medkit') {
      soundEngine.playSupply(this._tilePan(u.x,u.y));
      this.renderer?.spawnFloatingText?.(u.x,u.y,'+' + act.result.healed,'#acd885',0,900);
    } else if (!isPassive) {
      this._playStepEffects(act);
    }
    this._purgeDeadUnitSelectionAndHover();
    this._recomputeHighlights();
    this.ui.updateHud(s,this.uiState);
    return true;
  }

  async _beginAutoBattleLoop(runId = this._autoBattleRunId) {
    if (this._autoBattle.runningLoop || !this.state || this.state.over) return;
    const session = this._matchSession, s = this.state;
    this._autoBattleActive = this._autoBattle.active = true;
    this._autoBattle.runningLoop = true;
    this._autoBattle.pendingAfterFlyover = false;
    this._autoBattleTelemetry ??= this._createFreshAutoBattleTelemetry();
    this._autoBattleTelemetry.orders = [];
    this._syncAutoBattleUiState();
    const valid = () => this._isAutoBattleRunValid(runId,session) && this.state === s;
    try {
      while (valid()) {
        if (!await this._waitForTurnBanner(session) || !valid()) break;
        const pace = this._commanderTempo();
        await this._waitForAutoBattleVisualSettle(runId,session,{postQuietMs:Math.max(55, Math.round(110/pace))});
        if (!valid()) break;
        if (this.isVisualBusy() ||
            this.aiRunning || this._endTurnInFlight || this._autoBattle.paused || s.activeTeam !== 'player') continue;
        const order = AIController.planNextTeamAction(s,'player',{
          difficulty:'hard',doctrine:s.autoDoctrine,allowSatellite:true
        });
        if (!order) {
          await this.endPlayerTurn();
          if (this._autoBattle.singleTurn) break;
          continue;
        }
        const r3d = this.renderer?.renderer3d;
        const zb = r3d?.getOverviewZoomBounds?.(s);
        const camPlan = planAutoBattleCameraFrame(s, order, {
          speed: this._autoBattle.speed,
          curDist: r3d?.camera?.goalDistance || r3d?.camera?.distance || 22.4,
          minDist: zb?.minDist || 21.6,
          maxDist: zb?.maxDist || 30.8,
          projectNorm: (gx, gy) => this._projectAutoBattleTileNorm(s, gx, gy)
        });
        // Quiet fast-path for passive turn-ending orders (`defend` / `ОБОРОНА` / 0-tile hold):
        // apply game rule cleanly without switching SquadCam / Overview focus or stalling turn rhythm!
        if (camPlan.isPassiveOrder) {
          const prevSqUidPassive = r3d?._squadCam?.unitId ?? this.uiState.squadCamUnitId ?? null;
          const stampPassive = {
            turn: s.turn,
            type: order.type,
            ability: order.ability ?? null,
            unitId: order.unitId,
            isPassiveOrder: true,
            camSkipped: true,
            camReason: camPlan.reason,
            squadCamUidBefore: prevSqUidPassive,
            started: performance.now()
          };
          this._autoBattleTelemetry.orders.push(stampPassive);
          this._autoBattleTelemetry.passiveOrdersCount = (this._autoBattleTelemetry.passiveOrdersCount || 0) + 1;
          if (order.type === 'defend') {
            this._autoBattleTelemetry.passiveDefendOrdersCount = (this._autoBattleTelemetry.passiveDefendOrdersCount || 0) + 1;
          }
          if (!this._playCommanderOrder(s, order, camPlan)) break;
          const afterSqUidPassive = r3d?._squadCam?.unitId ?? this.uiState.squadCamUnitId ?? null;
          stampPassive.squadCamUidAfter = afterSqUidPassive;
          if (this.isSquadCamActive() && prevSqUidPassive !== afterSqUidPassive) {
            this._autoBattleTelemetry.passiveDefendCameraCutsCount = (this._autoBattleTelemetry.passiveDefendCameraCutsCount || 0) + 1;
          }
          stampPassive.finished = performance.now();
          stampPassive.postHoldMs = 0;
          if (s.over) { if (this._autoBattleActive && !this._pendingVictoryAfterFpv) this._finishMatch(); break; }
          continue;
        }

        if (this.isSquadCamActive()) {
          const curSqUidNow = r3d?._squadCam?.unitId ?? this.uiState.squadCamUnitId;
          const sqPlanPre = planAutoBattleSquadCamPose(s, order, {
            currentSquadCamUid: curSqUidNow,
            speed: this._autoBattle?.speed || 1
          });
          camPlan._sqPlan = sqPlanPre;
          if (sqPlanPre && sqPlanPre.unitId !== curSqUidNow) {
            await this._waitForSquadCamCalmCadence(sqPlanPre.unitId, () => !valid());
            if (!valid()) break;
          }
        }

        // Keep the executing ally through camera travel, selection changes and the
        // post-action hold. HQ orders have no mobile actor of their own.
        if (order.unitId != null) this.uiState.autoOrderUnitId = order.unitId;
        const panned = this._applyAutoBattleCameraPlan(s, order, camPlan);
        // Launch 82-mm mortar immediately (<= 16..33ms, zero 720ms pre-fire pause!) while corridor camera frames the soaring arc!
        if (panned && camPlan.isStrike && !camPlan.isMortarStrike) {
          if (this.isSquadCamActive()) {
            const sqAimDeadline = performance.now() + Math.max(110, Math.round(210 / pace));
            while (valid() && performance.now() < sqAimDeadline) {
              await new Promise((res) => requestAnimationFrame(res));
            }
          } else {
            const settleDeadline = performance.now() + Math.max(220, Math.round(720 / pace));
            while (valid() && performance.now() < settleDeadline) {
              const pt = this._projectAutoBattleTileNorm(s, camPlan.targetGx, camPlan.targetGy);
              if (pt && pt.xn >= 0.24 && pt.xn <= 0.76 && pt.yn >= 0.25 && pt.yn <= 0.73) break;
              await new Promise((res) => requestAnimationFrame(res));
            }
          }
          if (!valid()) break;
        }
        const stamp = {
          turn:s.turn,
          type:order.type,
          ability:order.ability ?? null,
          unitId:order.unitId,
          isPassiveOrder:false,
          camSkipped:Boolean(camPlan.skipCamera),
          camReason:camPlan.reason,
          started:performance.now()
        };
        this._autoBattleTelemetry.orders.push(stamp);
        if (!this._playCommanderOrder(s,order,camPlan)) break;
        this._cancelAutoCycleTimer();
        if (s.over) { if (this._autoBattleActive && !this._pendingVictoryAfterFpv) this._finishMatch(); break; }
        const inSquadCamNow = this.isSquadCamActive();
        const sqMinHoldMs = inSquadCamNow
          ? Math.round(computeAutoBattleSquadCamMinDwellMs(this._autoBattle.speed) * 0.52)
          : 0;
        const postHoldMs = order.type === 'satellite'
          ? 0
          : camPlan.isStrike
            ? camPlan.postExplosionHoldMs
            : Math.max(inSquadCamNow ? Math.max(160, Math.round(280 / pace)) : 70, Math.round(140 / pace));
        const minHoldMs = order.type === 'satellite'
          ? camPlan.panMs + camPlan.scanMs + camPlan.postExplosionHoldMs
          : camPlan.isStrike
            ? Math.max(camPlan.postExplosionHoldMs, sqMinHoldMs)
            : Math.max(sqMinHoldMs, Math.max(90, Math.round(170 / pace)));
        await this._waitForAutoBattleVisualSettle(runId,session,{
          postQuietMs: postHoldMs,
          minElapsedMs: minHoldMs
        });
        if (camPlan.isStrike && this._autoBattleTelemetry) {
          const ptAfter = this._projectAutoBattleTileNorm(s, camPlan.targetGx, camPlan.targetGy);
          if (ptAfter) {
            this._autoBattleTelemetry.strikeTargetScreenSamples.push({
              turn: s.turn,
              unitId: order.unitId ?? null,
              targetId: order.targetId ?? null,
              toX: camPlan.targetGx,
              toY: camPlan.targetGy,
              xNorm: +ptAfter.xn.toFixed(4),
              yNorm: +ptAfter.yn.toFixed(4),
              yPx: Math.round(ptAfter.py),
              postHoldMs
            });
          }
        }
        stamp.finished = performance.now();
        stamp.postHoldMs = postHoldMs;
      }
    } finally {
      if (runId === this._autoBattleRunId && this.state === s) {
        this.stopAutoBattleWithCleanReturn();
      }
    }
  }

  setAutoBattleDoctrine(docId) {
    const doctrine = ({urban_assault:'assault',defensive:'defense'})[docId] || docId;
    if (!['balanced','assault','defense'].includes(doctrine)) return;
    if (this.state) this.state.autoDoctrine = doctrine;
    this._autoBattle.doctrineId = doctrine;
    this._syncAutoBattleUiState();
    if (this.state) this.ui.updateHud(this.state,this.uiState);
  }

  cycleAutoBattleDoctrine() {
    const next = {balanced:'assault',assault:'defense',defense:'balanced'};
    this.setAutoBattleDoctrine(next[this.state?.autoDoctrine] || 'balanced');
  }

  toggleAutoBattlePause() {
    if (!this._autoBattle.active) return false;
    this._autoBattle.paused = !this._autoBattle.paused;
    this._syncAutoBattleUiState();
    if (this.state) this.ui.updateHud(this.state, this.uiState);
    return this._autoBattle.paused;
  }

  setAutoBattleSpeed(spd) {
    const val = AUTO_BATTLE_SPEEDS.includes(Number(spd)) ? Number(spd) : 1;
    this._autoBattle.speed = val;
    this._syncAutoBattleUiState();
    if (this.state) this.ui.updateHud(this.state, this.uiState);
    return val;
  }

  takeoverFromAutoBattle() {
    if (!this.state) return false;
    this.stopAutoBattle({ keepDoctrine: true });
    this.uiState.manualTestPaused = false;
    if (this.state.activeTeam === 'player' && !this.aiRunning && !this.state.over) {
      setActionMode(this.state, 'normal');
      const curTact = Math.max(1, Math.min(4, Number(this._tactState.currentTact) || 1));
      const lead = this._getActionableSquadsForTact(this.state, curTact)[0] ||
        this._selectTurnStartSquad(this.state);
      if (lead) {
        setSelectedUnit(this.state, lead.uid);
      }
      this._recomputeHighlights();
      this.renderer?.renderer3d?.camera?.restoreUserCameraDistance?.();
    }
    this.ui.updateHud(this.state, this.uiState);
    return true;
  }

  selectDefensePreset(presetId = 'auto') {
    if (!this.inGame && !this.lastLaunchConfig) return false;
    const baseCfg = this.lastLaunchConfig || {
      scenarioId: this.state?.scenarioId || 'bakhmut',
      operationDifficulty: this.state?.operationDifficulty || 'advantage',
      difficulty: this.state?.aiDifficulty || 'medium',
      weather: this.state?.weather || 'clear',
      playerFaction: this.state?.playerFaction || 'blue'
    };
    soundEngine.resumeAudio();
    this.startMatch({
      ...baseCfg,
      operationDifficulty: this.state?.operationDifficulty || baseCfg.operationDifficulty || 'advantage',
      defensePreset: presetId,
      etalonSeedId: presetId === 'etalon' ? (baseCfg.etalonSeedId || '') : '',
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
    return true;
  }

  selectOperationDifficulty(opDiffId = 'advantage') {
    if (!this.inGame && !this.lastLaunchConfig) return false;
    const keepOpsOpen = Boolean(this.ui.isOpsBriefingOpen?.());
    const baseCfg = this.lastLaunchConfig || {
      scenarioId: this.state?.scenarioId || 'bakhmut',
      difficulty: this.state?.aiDifficulty || 'medium',
      weather: this.state?.weather || 'clear',
      playerFaction: this.state?.playerFaction || 'blue',
      defensePreset: this.state?.defensePresetMode || 'auto'
    };
    soundEngine.resumeAudio();
    this.startMatch({
      ...baseCfg,
      operationDifficulty: opDiffId,
      combatDifficulty: this.state?.combatDifficulty || this.ui?.briefCombatDifficulty || 'standard',
      secondaryObjectiveId: this.state?.secondaryObjective?.id || this.ui?.briefSecondaryObjective || null,
      defensePreset: this.state?.defensePresetMode || baseCfg.defensePreset || 'auto',
      skipFlyover: true,
      skipOpsBrief: !keepOpsOpen,
      skipSeamless: true
    });
    return true;
  }

  selectCombatDifficulty(cDiffId = 'standard') {
    const valid = this.ui?.setCombatDifficulty ? this.ui.setCombatDifficulty(cDiffId) : (cDiffId || 'standard');
    if (!this.inGame && !this.lastLaunchConfig) return true;
    const keepOpsOpen = Boolean(this.ui.isOpsBriefingOpen?.());
    const baseCfg = this.lastLaunchConfig || {
      scenarioId: this.state?.scenarioId || 'bakhmut',
      difficulty: this.state?.aiDifficulty || 'medium',
      operationDifficulty: this.state?.operationDifficulty || 'advantage',
      weather: this.state?.weather || 'clear',
      playerFaction: this.state?.playerFaction || 'blue',
      defensePreset: this.state?.defensePresetMode || 'auto'
    };
    soundEngine.resumeAudio();
    this.startMatch({
      ...baseCfg,
      operationDifficulty: this.state?.operationDifficulty || baseCfg.operationDifficulty || 'advantage',
      combatDifficulty: valid,
      secondaryObjectiveId: this.state?.secondaryObjective?.id || this.ui?.briefSecondaryObjective || null,
      defensePreset: this.state?.defensePresetMode || baseCfg.defensePreset || 'auto',
      skipFlyover: true,
      skipOpsBrief: !keepOpsOpen,
      skipSeamless: true
    });
    return true;
  }

  selectSecondaryObjective(secId = 'no_losses') {
    if (this.ui) this.ui.briefSecondaryObjective = secId;
    if (this.lastLaunchConfig) {
      this.lastLaunchConfig = { ...this.lastLaunchConfig, secondaryObjectiveId: secId };
    }
    if (!this.state) return true;
    initSecondaryObjective(this.state, secId);
    evaluateSecondaryObjective(this.state);
    this.ui.updateHud(this.state, this.uiState);
    if (this.ui.isOpsBriefingOpen?.()) {
      this.ui.showOpsBriefing(this.state);
    }
    return true;
  }

  startEtalonSeed(etalonId = 'A', opts = {}) {
    const key = String(etalonId || 'A').toUpperCase();
    const spec = ETALON_SEEDS[key] || ETALON_SEEDS.A;
    if (!spec) return false;
    soundEngine.resumeAudio();
    this._autoBattle.doctrineId = spec.doctrineId || 'urban_assault';
    this.startMatch({
      scenarioId: spec.scenarioId,
      difficulty: spec.aiDifficulty || 'medium',
      weather: spec.weather || 'clear',
      playerFaction: 'blue',
      rngSeed: spec.seed,
      etalonSeedId: spec.id,
      customSelection: spec.customSelection.map((it) => ({ ...it })),
      enemySelection: spec.enemySelection ? spec.enemySelection.map((it) => ({ ...it })) : null,
      conveyorMode: opts?.conveyorMode || 'free',
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
    return true;
  }

  toggleTestPause() {
    if (!this.inGame || !this.state || this.state.over) return false;
    if (this._autoBattle.active) {
      return this.toggleAutoBattlePause();
    }
    this.uiState.manualTestPaused = !this.uiState.manualTestPaused;
    this.ui.updateHud(this.state, this.uiState);
    return this.uiState.manualTestPaused;
  }

  stepTestOnce() {
    const s = this.state;
    if (!this.inGame || !s || s.over || this.aiRunning) return false;
    if (s.activeTeam !== 'player') return false;
    if (this._autoBattle.active && !this._autoBattle.paused) {
      this._autoBattle.paused = true;
      this._syncAutoBattleUiState();
    }
    const tact = this._isConveyor5Active(s) ? (Number(this._tactState.currentTact) || 1) : null;
    const dec = evaluateBestAutoMove(s, this._autoBattle.doctrineId || 'urban_assault', {
      currentTact: tact,
      ambushWaitIds: this._tactState.ambushWaitIds,
      heldUnitIds: this._heldUnitIdsThisTurn,
      movedUnitIds: new Set(),
      blockedSupportIds: new Set(),
      threatMap: this.uiState.threatMap || MapEngine.computeThreatMap(s, 'player'),
      canUseHq: (id) => this._canUseHq(id)
    });
    if (!dec) {
      if (this._isConveyor5Active(s) && (this._tactState.currentTact || 1) < 4) {
        this._tactState.currentTact = (this._tactState.currentTact || 1) + 1;
        this._recomputeHighlights();
        this.ui.updateHud(s, this.uiState);
        return true;
      }
      this.endPlayerTurn();
      return true;
    }
    if (dec.unitId != null) setSelectedUnit(s, dec.unitId);
    const ok = this._executeSingleAutoDecision(dec, new Set());
    this._purgeDeadUnitSelectionAndHover();
    const vic = this._checkVictoryWithSectorCollapse(s);
    this._recomputeHighlights();
    if (this.renderer?.renderer3d) this.renderer.renderer3d._overlaySig = '';
    this._updateHoverContext();
    this.ui.updateHud(s, this.uiState);
    if (vic?.over || s.over) this._finishMatch();
    return ok;
  }

  stopRunRecordingIfActive() {
    if (!this._compositeRecorder?.active && !this.uiState?.recordingActive) return false;
    this.uiState.recordingActive = false;
    const stopped = Boolean(this._compositeRecorder?.stop?.());
    return stopped;
  }

  toggleRunRecording() {
    if (this._compositeRecorder?.active) {
      this.stopRunRecordingIfActive();
      return false;
    }
    if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') {
      soundEngine.playAlert('warn');
      return false;
    }
    let audioStream = null;
    try {
      audioStream = soundEngine.enableRecordingTap?.() || null;
    } catch (_) {}

    const recScenarioId = this.state?.scenarioId || 'battle';
    const recSeed = this.state?.rngSeed || 0;

    const getContext = () => ({
      state: this.state,
      uiState: this.uiState,
      renderer: this.renderer,
      canvas3d: document.getElementById('game-canvas-3d'),
      canvas2d: document.getElementById('game-canvas')
    });

    const started = this._compositeRecorder.start({
      audioStream,
      getContext,
      onTick: (sec) => {
        if (!this.uiState.recordingActive) return;
        if (this.uiState.recordingSeconds !== sec) {
          this.uiState.recordingSeconds = sec;
          if (this.state) this.ui.updateHud(this.state, this.uiState);
        }
      },
      onFinish: (info) => {
        this.uiState.recordingActive = false;
        const url = info?.blob ? URL.createObjectURL(info.blob) : '';
        this._lastRecordedRun = {
          size: info?.size || 0,
          type: info?.type || 'video/webm',
          chunksCount: info?.chunksCount || 0,
          durationSec: info?.durationSec || 0,
          frames: info?.frames || 0,
          width: info?.width || 1280,
          height: info?.height || 720,
          fps: info?.fps || 15,
          blobUrl: url,
          blob: info?.blob || null
        };
        if (info?.blob && info.blob.size > 0 && !window.__gzSkipRecordDownload) {
          const a = document.createElement('a');
          a.href = url;
          a.download = `greyzone_run_${recScenarioId}_s${recSeed}.webm`;
          document.body.appendChild(a);
          a.click();
          setTimeout(() => a.remove(), 120);
        }
        if (this.state) this.ui.updateHud(this.state, this.uiState);
      }
    });

    if (!started) {
      soundEngine.playAlert('warn');
      this.uiState.recordingActive = false;
      return false;
    }
    this.uiState.recordingActive = true;
    this.uiState.recordingSeconds = 0;
    if (this.state) this.ui.updateHud(this.state, this.uiState);
    return true;
  }

  _formatAutoDecisionStatus(decision) {
    const s = this.state;
    const lang = s?.lang || 'ru';
    if (!decision) return t(lang, 'autobattle.status_thinking');
    const u = decision.unitId != null ? getUnitById(s, decision.unitId) : null;
    const uDef = u ? getUnitType(u.typeId) : null;
    const unitName = uDef ? t(lang, uDef.nameKey) : '';
    return t(lang, decision.actionLabelKey || 'autobattle.act_move', { unit: unitName });
  }

  _executeSingleAutoDecision(decision, movedSet) {
    const s = this.state;
    if (!s || s.over || s.activeTeam !== 'player' || !decision) return false;
    const lang = s.lang || 'ru';

    if (decision.kind === 'hq_support' && decision.supportId) {
      if (!this._canUseHq(decision.supportId)) return false;
      const beforeVis = this._getVisibleEnemyIds(s);
      const res = CombatSystem.executeHqSupport(s, 'player', decision.supportId, decision.toX, decision.toY);
      if (!res?.ok) return false;
      consumeHommHqOrder(s, decision.supportId);
      if (decision.supportId === 'hq_resupply') {
        const resuppliedAlly = decision.targetUid != null ? getUnitById(s, decision.targetUid) : getUnitAt(s, decision.toX, decision.toY);
        if (resuppliedAlly?.typeId === 'ass' && this.uiState.assaultSpecialAmmo) {
          this.uiState.assaultSpecialAmmo.set(resuppliedAlly.uid, {
            grenade: resuppliedAlly.grenadeAmmo ?? 2,
            rpg: resuppliedAlly.rpgAmmo ?? 2
          });
        }
        soundEngine.playResupply?.();
        this.renderer?.renderer3d?.spawnSupplyDrop3D?.(decision.toX, decision.toY);
        const uName = resuppliedAlly ? t(lang, getUnitType(resuppliedAlly.typeId)?.nameKey || resuppliedAlly.typeId) : '';
        this._pushCombatLog({ x: decision.toX, y: decision.toY, kind: 'heal', key: 'log.ev.hq_resupply', params: { unit: uName } });
        this.renderer?.spawnSquadCallout?.(decision.toX, decision.toY, t(lang, 'callout.hq_resupplied'), 'green', 1400);
        return true;
      }
      const hqLogKey =
        decision.supportId === 'hq_satellite'
          ? 'log.ev.hq_satellite'
          : decision.supportId === 'hq_artillery'
            ? 'log.ev.hq_artillery'
            : 'log.ev.hq_missile';
      this._pushCombatLog({
        x: decision.toX,
        y: decision.toY,
        kind: decision.supportId === 'hq_satellite' ? 'recon' : 'kill',
        key: hqLogKey,
        params: { x: decision.toX, y: decision.toY },
        isTurningPoint: decision.supportId !== 'hq_satellite'
      });
      const hqTargetUnit = decision.targetUid != null ? getUnitById(s, decision.targetUid) : getUnitAt(s, decision.toX, decision.toY);
      if (decision.supportId === 'hq_satellite') {
        this._markTurnStep('recon');
        soundEngine.playSatelliteRadarScan({ pan: this._tilePan(decision.toX, decision.toY) });
        if (!decision._preVoiced) this.playTacticalRadio('tact1_satellite', { team: 'player' });
        this._handleNewlyRevealedEnemies(beforeVis, null);
      } else {
        if (!res.intercepted) {
          this._recordTact2Suppression(decision.toX, decision.toY, decision.supportId === 'hq_artillery' ? 1 : 0);
          const hqPan = this._tilePan(decision.toX, decision.toY);
          if (decision.supportId === 'hq_artillery') {
            this.renderer?.triggerHqArtillerySalvo?.(decision.toX, decision.toY, { count: 5, firstDelayMs: 60 });
            soundEngine.playHqArtillerySalvo({ pan: hqPan, count: 5, firstImpactDelaySec: 0.06 });
            if (!decision._preVoiced) {
              this.playTacticalRadio('tact2_hq_arty', { team: 'player', targetUnit: hqTargetUnit, ttlMs: 1100 });
            }
          } else {
            soundEngine.playHqCruiseStrike({ pan: hqPan });
            if (!decision._preVoiced) {
              this.playTacticalRadio('tact2_hq_missile', { team: 'player', targetUnit: hqTargetUnit, ttlMs: 1100 });
            }
          }
        }
        this._triggerTerrainCollapses(res?.terrainChanges);
      }
      if (res.events?.length) {
        this._enrichDamageEvents(res.events, null, getUnitAt(s, decision.toX, decision.toY), {
          warhead: 'he_area',
          attackerSprite: decision.supportId === 'hq_missile' ? 'crm' : 'mrl'
        });
        this.renderer?.spawnCombatEvents(
          res.events,
          lang,
          decision.supportId === 'hq_artillery' && !res.intercepted
            ? { hqArtillerySalvo: true, firstDelayMs: 60 }
            : null
        );
      }
      return true;
    }

    const u = decision.unitId != null ? getUnitById(s, decision.unitId) : null;
    if (!u || !u.alive || u.team !== 'player') return false;
    const uDef = getUnitType(u.typeId);

    if (decision.kind === 'ambush_wait') {
      return this.deferUnitToTact4Ambush(u.uid);
    }

    if (decision.kind === 'smoke') {
      const res = CombatSystem.executeSmoke(s, u, decision.toX, decision.toY);
      if (!res?.ok) return false;
      this._presentSmoke(u, res);
      return true;
    }

    if (decision.kind === 'recon_scan') {
      const beforeVis = this._getVisibleEnemyIds(s);
      const res = CombatSystem.executeRecon(s, u, decision.toX, decision.toY);
      if (!res?.ok) return false;
      this._markTurnStep('recon');
      soundEngine.playDrone(uDef?.controlLink === 'fiber_optic', this._tilePan(decision.toX, decision.toY));
      this.playTacticalRadio('tact1_recon');
      if (res.events?.length) this.renderer?.spawnCombatEvents(res.events, lang);
      if (!res.jammed) this._handleNewlyRevealedEnemies(beforeVis, { x: u.x, y: u.y });
      return true;
    }

    if (decision.kind === 'attack') {
      const defenderBefore = getUnitAt(s, decision.toX, decision.toY);
      const preSnap = this._capturePreStrikeTarget(defenderBefore, decision.toX, decision.toY);
      const areaSnaps = (uDef?.aoe || 0) > 0 ? this._capturePreStrikeArea(decision.toX, decision.toY, uDef.aoe) : [];
      const wpnOpts = decision.weaponMode ? { weaponMode: decision.weaponMode } : null;
      const res = CombatSystem.resolveAttack(s, u, decision.toX, decision.toY, wpnOpts);
      if (!res?.ok) return false;
      if ((u.typeId === 'fpv' || u.typeId === 'fpv_fiber') && (!u.alive || (u.hp ?? 0) <= 0)) {
        u._expendedBySelfFpv = true;
      }
      this._markTurnStep('strike');
      if (!res.jammed && (this._tactState?.currentTact === 2 || getUnitBaseTact(u) === 2)) {
        this._recordTact2Suppression(decision.toX, decision.toY, uDef?.aoe || 0);
      }
      applyArtifactAttackPostResolve(s, u, decision.toX, decision.toY, res);
      const atkPan = this._tilePan(u.x, u.y);
      const hitPan = this._tilePan(decision.toX, decision.toY);
      soundEngine.resumeAudio();
      if (uDef?.category === 'drone') {
        soundEngine.playDrone(uDef.controlLink === 'fiber_optic', atkPan);
      }
      soundEngine.playShot(uDef?.warhead || 'small_arms', uDef?.spriteType || u.typeId, { pan: atkPan });
      if (!decision._preVoiced) {
        this._playUnitAttackRadio(u, defenderBefore, { ttlMs: 1100 });
      }
      const killed = Boolean(res?.killed || (res?.events || []).some((e) => e && e.type === 'damage' && e.killed));
      if (preSnap) {
        this.renderer?.registerPreStrikeTarget({ ...preSnap, killed }, 420);
      }
      if (areaSnaps.length > 0) this._registerAreaPreStrikeGhosts(areaSnaps, res, 480);
      this._triggerTerrainCollapses(res?.terrainChanges);
      if (res.events?.length) {
        this._enrichDamageEvents(res.events, u, defenderBefore);
        this.renderer?.spawnCombatEvents(res.events, lang);
      }
      const hasImmediateBoom = Boolean((res.events || []).some((ev) => ev.type === 'explosion'));
      const isHeavyAutoFire = Boolean(
        uDef &&
        (uDef.warhead === 'he_area' ||
          uDef.warhead === 'top_attack' ||
          u.typeId === 'tnk' ||
          u.typeId === 'apc' ||
          u.typeId === 'mor' ||
          u.typeId === 'mrl' ||
          u.typeId === 'atg' ||
          u.typeId === 'fpv' ||
          u.typeId === 'fpv_fiber')
      );
      if (!res.jammed && (hasImmediateBoom || isHeavyAutoFire || killed)) {
        const boomDelayMs =
          u.typeId === 'mor' ? 430 :
          u.typeId === 'fpv' || u.typeId === 'fpv_fiber' ? 300 :
          u.typeId === 'atg' ? 240 :
          u.typeId === 'tnk' ? 120 : 140;
        const boomScale =
          killed ? 1.55 :
          u.typeId === 'mor' || u.typeId === 'mrl' ? 1.48 :
          u.typeId === 'tnk' || u.typeId === 'fpv' || u.typeId === 'fpv_fiber' ? 1.32 : 1.12;
        setTimeout(() => {
          if (this.inGame && !this._bgPaused) {
            soundEngine.resumeAudio();
            soundEngine.playExplosion(boomScale, { pan: hitPan });
            if (defenderBefore?.team === 'player') soundEngine.playTacticalVoice?.('hit');
          }
        }, boomDelayMs);
      }
      return true;
    }

    if (
      decision.kind === 'engineer_disarm' ||
      decision.kind === 'engineer_mine' ||
      decision.kind === 'engineer_trench'
    ) {
      const engMode = decision.mode || decision.kind;
      const res = UnitManager.executeEngineerAction(
        s,
        u,
        decision.toX,
        decision.toY,
        engMode
      );
      if (!res?.ok) return false;
      const engPan = this._tilePan(decision.toX, decision.toY);
      if (engMode === 'engineer_mine' || engMode === 'engineer_disarm') {
        soundEngine.playMineArm(engPan);
        if (engMode === 'engineer_mine') this.playTacticalRadio('tact3_sapper_mine');
      } else {
        soundEngine.playTrenchDig(engPan);
      }
      return true;
    }

    if (decision.kind === 'move') {
      const startPos = { x: u.x, y: u.y };
      const beforeVis = this._getVisibleEnemyIds(s);
      const moveRes = UnitManager.moveUnit(s, u, decision.toX, decision.toY, decision.path || null);
      if (!moveRes?.ok) return false;
      this._recordMoveOverwatchEvents(moveRes.overwatchEvents, u);
      movedSet?.add(u.uid);
      const destTile = getTile(s, u.x, u.y);
      this._maybePlayBuildingSecuredRadio(s, u, destTile);
      const usedPath = Array.isArray(moveRes.path) && moveRes.path.length >= 2
        ? moveRes.path
        : (decision.path || [startPos, { x: u.x, y: u.y }]);
      this.renderer?.startUnitMarch?.(u, usedPath, uDef?.chassis || 'foot', s, {
        moveCamMode: 'hq',
        reverseGear: Boolean(moveRes.reverseGear || u.reverseGear),
        cinemaDemoActive: false
      });
      if (uDef && (uDef.chassis === 'tracked' || uDef.chassis === 'wheeled')) {
        this.renderer?.recordTrackPath?.(usedPath, uDef.chassis);
      }
      const picked = collectPickupsAlongPath(s, u, usedPath);
      if (picked.length > 0) {
        this.uiState.tacticalPickups = getActivePickups(s);
      }
      this._handleNewlyRevealedEnemies(beforeVis, { x: u.x, y: u.y });
      return true;
    }

    return false;
  }

  _bindLifecyclePauseGuards() {
    if (typeof document === 'undefined' || typeof window === 'undefined' || this._lifecycleBound) return;
    this._lifecycleBound = true;
    const onHide = () => this.pauseForBackground();
    const onShow = () => {
      if (!document.hidden) this.resumeFromBackground();
    };
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) onHide();
      else onShow();
    });
    window.addEventListener('blur', onHide);
    window.addEventListener('pagehide', onHide);
    window.addEventListener('focus', onShow);
    window.addEventListener('pageshow', onShow);
  }

  pauseForBackground() {
    if (this._bgPaused) return;
    this._bgPaused = true;
    vkPlayBridge.paused = true;
    this._bgPausedAtMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    titleDiorama3d.pauseForBackground?.();
    this._demo3dCtrl?.pause?.('background');
    if (this._cinemaDemo?.active && this._cinemaDemo.pausedAtMs == null) {
      this._cinemaDemo.pausedAtMs = this._bgPausedAtMs;
    }
    soundEngine.suspendForBackground?.();
    updateDebugPlatformTelemetry({
      loopPaused: true,
      audioSuspended: true
    });
  }

  resumeFromBackground() {
    if (!this._bgPaused) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this._bgPaused = false;
    vkPlayBridge.paused = false;
    if (this._cinemaDemo?.active && this._cinemaDemo.pausedAtMs != null) {
      const pausedDur = Math.max(0, now - this._cinemaDemo.pausedAtMs);
      this._cinemaDemo.startMs += pausedDur;
      this._cinemaDemo.pausedAtMs = null;
    }
    // Reset render clocks so next frame has zero delta-time spike or camera jump!
    this._lastFrameTs = now;
    if (this.renderer) this.renderer._lastFrameMs = now;
    soundEngine.resumeFromBackground?.();
    titleDiorama3d.resumeFromBackground?.();
    this._demo3dCtrl?.resume?.('foreground');
    updateDebugPlatformTelemetry({
      loopPaused: false,
      audioSuspended: Boolean(soundEngine._bgSuspended)
    });
    if (!this.rafId) {
      this._startRenderLoop();
    }
  }

  _startRenderLoop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this._bgPaused) return;
    this._lastFrameTs = performance.now();
    let fpsAccumMs = 0;
    let fpsFrames = 0;
    const showDebugFps = typeof window !== 'undefined' && /[?&]debug=1(?:&|$)/.test(window.location.search || '');
    const fpsElCached = typeof document !== 'undefined' ? document.getElementById('gfx-live-fps') : null;
    if (fpsElCached && !showDebugFps) fpsElCached.style.display = 'none';
    const tick = () => {
      if (this._bgPaused) {
        this.rafId = null;
        return;
      }
      this.rafId = requestAnimationFrame(tick);
      const nowTs = performance.now();
      const dtFrame = Math.min(80, Math.max(1, nowTs - (this._lastFrameTs || nowTs)));
      this._lastFrameTs = nowTs;
      fpsAccumMs += dtFrame;
      fpsFrames++;
      if (fpsAccumMs >= 450) {
        const avgMs = fpsAccumMs / Math.max(1, fpsFrames);
        const fps = Math.round(1000 / Math.max(1, avgMs));
        this.uiState.liveFps = Math.min(144, Math.max(1, fps));
        this.uiState.liveFrameMs = Math.round(avgMs);
        if (showDebugFps && fpsElCached) {
          fpsElCached.style.display = '';
          fpsElCached.textContent = `${this.uiState.liveFps} FPS • ${this.uiState.liveFrameMs} ms`;
        }
        fpsAccumMs = 0;
        fpsFrames = 0;
      }
      // Pause battlefield 3D render while modal 3D Hangar is open so two WebGL contexts never contend on GPU!
      if (this.inGame && this.state && this.renderer && !hangar3d.isOpen) {
        try {
          if (this._cinemaDemo?.active) {
            this._tickCinemaDemo();
          }
          this._tickPendingAutoAdvance(nowTs);
          const scene = this.renderer.renderer3d;
          const frameUi = scene?.isSatelliteOverview?.() && (this.uiState.squadCamActive || this.uiState.inLabyrinthQuarter)
            ? { ...this.uiState, squadCamActive: false, inLabyrinthQuarter: false } : this.uiState;
          this.renderer.render(this.state, frameUi);
          if (this.ui) {
            this.ui._lastRenderer3d = this.renderer?.renderer3d || null;
            const isModeTransNow = Boolean(this.renderer?.renderer3d?.isCameraModeTransitioning?.());
            if (isModeTransNow || nowTs - (this._lastMinimapSyncMs || 0) >= 33) {
              if (!isModeTransNow) this._lastMinimapSyncMs = nowTs;
              this.ui.syncHud6aMinimap?.(this.state, this.uiState, this.renderer?.renderer3d, isModeTransNow && (nowTs - (this._lastMinimapSyncMs || 0) < 33));
              if (isModeTransNow && (nowTs - (this._lastMinimapSyncMs || 0) >= 33)) {
                this._lastMinimapSyncMs = nowTs;
              }
            }
            this.ui.syncHud6aCompass?.(this.state, this.uiState, this.renderer?.renderer3d);
            this.ui.syncHud6aEdgeThreats?.(this.state, this.uiState, this.renderer?.renderer3d, nowTs);
            this.ui.syncHud6aAmbushCallouts?.(this.state, this.uiState, this.renderer?.renderer3d);
            this.ui.syncHud6aTankBadges?.(this.state, this.uiState, this.renderer?.renderer3d);
            this.ui.syncHud6aFortBadges?.(this.state, this.uiState, this.renderer?.renderer3d);
          }
          this.ui?.syncSquadEdgeThreats?.(this.renderer?.renderer3d?._edgeThreats, Boolean(this.uiState.squadCamActive));
          this.ui?.syncPoiBeamIcons?.(
            this.renderer?.renderer3d?._poiMarkerScreenPool,
            this.renderer?.renderer3d?._poiMarkerScreenCount || 0,
            Boolean(!this.uiState?.isPanorama && !this.uiState?.cinemaDemoActive && !this.state?.over)
          );
          this.ui?.syncSquadAllyDirections?.(
            this.renderer?.renderer3d,
            this.state,
            Boolean(this.uiState?.squadCamActive && !this.uiState?.cinemaDemoActive && !this.state?.over)
          );
          if (this.uiState.squadCamActive && nowTs - (this._lastHudDimSyncMs || 0) >= 180) {
            this._lastHudDimSyncMs = nowTs;
            this.ui?.syncSquadHudAutoDim?.(this.state, this.uiState, true);
          }
          if (this.uiState.squadCamActive && nowTs - (this._lastCanyonAudioSyncMs || 0) >= 250) {
            this._lastCanyonAudioSyncMs = nowTs;
            this._syncCanyonAtmosphereAudio(false);
          }
          if (this._compositeRecorder?.active) {
            this._compositeRecorder.renderCompositeFrame({
              state: this.state,
              uiState: this.uiState,
              renderer: this.renderer,
              canvas3d: document.getElementById('game-canvas-3d'),
              canvas2d: document.getElementById('game-canvas')
            });
          }
          if (
            this._pendingVictoryAfterFpv &&
            !this.renderer.renderer3d?.isFpvCamActive?.() &&
            !this.renderer.isDuelCamActive?.() &&
            !this._demo3dCtrl?.isActive?.()
          ) {
            this._pendingVictoryAfterFpv = false;
            this._finishMatch();
          }
        } catch (renderErr) {
          const nowLog = nowTs;
          if (nowLog - (this._lastRenderErrLogMs || 0) > 2000) {
            this._lastRenderErrLogMs = nowLog;
            console.warn('[RenderLoop] Frame exception recovered safely:', renderErr);
          }
        }
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  const loop = new GameLoop();
  loop.init();
  window.__gzLoop = loop;
});
