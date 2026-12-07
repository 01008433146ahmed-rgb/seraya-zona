import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire('C:/Project/seraya-zona/package.json');
const { chromium } = require('playwright');

const distRoot = path.resolve('dist');
const shotDir = path.resolve('tmp/overnight_audit');
fs.mkdirSync(shotDir, { recursive: true });

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const filePath = path.join(distRoot, urlPath === '/' ? 'index.html' : urlPath);
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    res.writeHead(200, { 'Content-Type': mime[path.extname(filePath)] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  } else {
    res.writeHead(404);
    res.end('404');
  }
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const browser = await chromium.launch({
  headless: true,
  args: [
    '--enable-webgl',
    '--use-gl=angle',
    '--use-angle=d3d11',
    '--ignore-gpu-blocklist',
    '--autoplay-policy=no-user-gesture-required'
  ]
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const pageErrors = [];
const consoleErrors = [];
const aiWarnings = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text());
  if (msg.type() === 'warning' && msg.text().includes('[AI Turn]')) aiWarnings.push(msg.text());
});

try {
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(850);

  // ── CHECK 1: 1-Click Demo Menu + direct launch of bakhmut_polygon + layout verification ──
  const menuAndLayout = await page.evaluate(() => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    localStorage.removeItem('gz_immersion_cam_v1');
    const loop = window.__gzLoop;
    loop.ui.renderTitleScreen();
    const isVis = (el) => {
      if (!el || el.classList.contains('hidden')) return false;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const navButtons = Array.from(document.querySelectorAll('#newbie-hero button'));
    const visibleNavIds = navButtons.filter(isVis).map((b) => b.id);
    const ctaBtn = document.getElementById('menu-route-bakhmut');
    const ctaLabel = document.getElementById('menu-campaign-label')?.textContent?.trim() || '';
    const extraDrawersHidden = [
      'menu-mode-briefing',
      'hero-start-tut1-btn',
      'menu-settings-btn',
      'menu-achievements-btn',
      'menu-veteran-roster-bar',
      'missions-drawer',
      'training-drawer',
      'autobattle-drawer'
    ].every((id) => !isVis(document.getElementById(id)));
    const scenarioCards = Array.from(document.querySelectorAll('#scenario-grid .scenario-card')).map((el) => el.dataset.scenarioId);

    // Real 1-click user launch from title screen (no briefing / difficulty config screens!)
    loop.setImmersionCamMode(false, { immediate: true });
    ctaBtn?.click();
    const opsBriefHiddenAfterClick = document.getElementById('ops-brief-modal')?.classList.contains('hidden') !== false;
    const briefingHiddenAfterClick = document.getElementById('briefing-modal')?.classList.contains('hidden') !== false;
    const titleHiddenAfterClick = document.getElementById('title-screen')?.classList.contains('hidden') !== false;
    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    for (let i = 0; i < 6; i++) {
      r._lastFrameMs = performance.now() - 40;
      r.render(s, loop.uiState);
    }
    loop.ui.updateHud(s, loop.uiState);

    const playerAss = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass')
      .map((u) => ({ uid: u.uid, x: u.x, y: u.y, northTile: s.grid[u.y - 1]?.[u.x]?.type }))
      .sort((a, b) => a.x - b.x);
    const enemies = s.units.filter((u) => u && u.alive && u.team === 'enemy')
      .map((u) => ({ uid: u.uid, typeId: u.typeId, x: u.x, y: u.y, terrain: s.grid[u.y]?.[u.x]?.type }));

    const tnk = enemies.find((e) => e.typeId === 'tnk');
    const mrl = enemies.find((e) => e.typeId === 'mrl');
    const mor = enemies.find((e) => e.typeId === 'mor');
    const ew = enemies.find((e) => e.typeId === 'ew');
    const fpvFiber = enemies.find((e) => e.typeId === 'fpv_fiber');
    const infGarrisons = enemies.filter((e) => e.typeId === 'inf');

    const telOverview = r3d.getSquadCamTelemetry();
    const audOverview = loop.getSquadCamAudioState();
    const dockHiddenInOverview = Boolean(document.getElementById('assault-weapon-dock')?.classList.contains('hidden'));

    return {
      visibleNavIds,
      ctaLabel,
      extraDrawersHidden,
      scenarioCards,
      opsBriefHiddenAfterClick,
      briefingHiddenAfterClick,
      titleHiddenAfterClick,
      scenarioId: s.scenarioId,
      playerAssCount: playerAss.length,
      playerAss,
      allOutsideAtY10: playerAss.every((u) => u.y === 10 && u.northTile === 'road'),
      leftToRightOrderOk: Boolean(tnk && mrl && mor && ew && tnk.x < mrl.x && mrl.x < mor.x && mor.x < ew.x),
      fpvRightCornerOk: Boolean(fpvFiber && fpvFiber.x >= 11 && fpvFiber.y <= 9),
      infInBuildingsCount: infGarrisons.filter((e) => e.terrain === 'building').length,
      startsInOverview: !loop.isSquadCamActive() && !telOverview.active,
      overviewFogEnd: telOverview.fogEnd,
      labyrinthAudioOffInOverview: !audOverview.labyrinthAmbientActive,
      dockHiddenInOverview,
      idleArrows: r3d._lastOverlayCounts?.totalMapArrows3d || 0
    };
  });
  console.log('[POLY CHECK 1 MENU & LAYOUT]', JSON.stringify(menuAndLayout));
  if (
    menuAndLayout.visibleNavIds.length !== 1 ||
    menuAndLayout.visibleNavIds[0] !== 'menu-route-bakhmut' ||
    !menuAndLayout.ctaLabel ||
    !menuAndLayout.extraDrawersHidden ||
    menuAndLayout.scenarioCards.length !== 1 ||
    menuAndLayout.scenarioCards[0] !== 'bakhmut_polygon' ||
    !menuAndLayout.opsBriefHiddenAfterClick ||
    !menuAndLayout.briefingHiddenAfterClick ||
    !menuAndLayout.titleHiddenAfterClick ||
    menuAndLayout.scenarioId !== 'bakhmut_polygon' ||
    menuAndLayout.playerAssCount !== 4 ||
    !menuAndLayout.allOutsideAtY10 ||
    !menuAndLayout.leftToRightOrderOk ||
    !menuAndLayout.fpvRightCornerOk ||
    menuAndLayout.infInBuildingsCount < 4 ||
    !menuAndLayout.startsInOverview ||
    !menuAndLayout.labyrinthAudioOffInOverview ||
    !menuAndLayout.dockHiddenInOverview ||
    menuAndLayout.idleArrows !== 0
  ) {
    throw new Error(`POLY CHECK 1 failed: ${JSON.stringify(menuAndLayout)}`);
  }

  // ── CHECK 2 & 3: Auto-SquadCam on entering quarter, switch outside/inside, Silent Hill atmosphere & WebAudio ──
  const labyrinthAndAtmo = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const stepFrames = (n, dt = 45) => {
      for (let i = 0; i < n; i++) {
        r._lastFrameMs = performance.now() - dt;
        r.render(s, loop.uiState);
      }
    };

    const squads = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass').sort((a, b) => a.x - b.x);
    const s1 = squads[0]; // (2, 10)
    const s2 = squads[1]; // (5, 10)

    // Move squad 1 one tile north into Street 1 entrance (2, 9) -> auto-dives into SquadCam!
    const diveAudioBefore = loop.getSquadCamAudioState();
    const vigEl = document.getElementById('squad-cam-vignette');
    loop.selectUnitById(s1.uid, { noCamera: true, silent: true });
    loop._handleMapClick(2, 9);
    // Sample frame-by-frame during the 410ms elastic dive, vignette pulse & 135ms touchdown micro-shake!
    let diveTransitionMs = 0;
    let divePulsePeak = 0;
    let diveClassSeen = false;
    let diveShakePeak = 0;
    let diveShakeTriggered = false;
    for (let fi = 0; fi < 16; fi++) {
      stepFrames(1, 40);
      const dtel = r3d.getSquadCamTelemetry();
      if (dtel.diveTransitionMs > diveTransitionMs) diveTransitionMs = dtel.diveTransitionMs;
      if (dtel.divePulseFactor > divePulsePeak) divePulsePeak = dtel.divePulseFactor;
      if (vigEl?.classList.contains('is-diving')) diveClassSeen = true;
      if (dtel.shakeActive && dtel.shakeOffsetMag > 0.0005) {
        diveShakeTriggered = true;
        if (dtel.shakeOffsetMag > diveShakePeak) diveShakePeak = dtel.shakeOffsetMag;
      }
    }
    // Settle remaining frames so dive pulse & landing micro-shake completely fade to 0
    stepFrames(28, 45);
    loop.ui.updateHud(s, loop.uiState);

    const activeAfterEnter = loop.isSquadCamActive();
    const telIn = r3d.getSquadCamTelemetry();
    const audIn = loop.getSquadCamAudioState();
    const vigInLab = Boolean(vigEl?.classList.contains('is-active') && vigEl?.classList.contains('is-labyrinth'));
    const vigDiveClearedAfterSettle = Boolean(!vigEl?.classList.contains('is-diving') && telIn.divePulseFactor === 0);
    const diveShakeSettled = Boolean(telIn.diveLandingShakeFired && !telIn.shakeActive && telIn.shakeOffsetMag === 0);
    const diveSfxTriggered = audIn.diveSfxCount > (diveAudioBefore.diveSfxCount || 0);
    const diveSfxDurSec = audIn.lastDiveSfxDurationSec || 0;
    const vigPe = vigEl ? getComputedStyle(vigEl).pointerEvents : '';
    const et = telIn.eyeTile;
    const etType = et ? s.grid[et.y]?.[et.x]?.type : null;
    const isEyeInsideForeignBuilding = Boolean((etType === 'building' || etType === 'urban_block') && !(et.x === s1.x && et.y === s1.y));
    const eyeHeightIn = telIn.eyeHeightAboveGround ?? telIn.eye?.[1] ?? 99;
    const pitchDegIn = telIn.pitchDeg ?? 99;

    // Anti-X-ray LOS check + zero hover jitter + zero stray hover arrows inside polygon quarter!
    const eyeBeforeHover = [...(telIn.eye || [0, 0, 0])];
    s.hoverTile = { x: 2, y: 7 };
    loop._updateHoverContext();
    stepFrames(6, 45);
    const telAfterHover = r3d.getSquadCamTelemetry();
    const hoverEyeDrift = Math.hypot(
      (telAfterHover.eye[0] - eyeBeforeHover[0]),
      (telAfterHover.eye[1] - eyeBeforeHover[1]),
      (telAfterHover.eye[2] - eyeBeforeHover[2])
    );
    const polyHoverFireArcs = r3d._lastOverlayCounts?.fireArcs3dCount || 0;
    const polyHoverRouteSegs = r3d._lastOverlayCounts?.routeSegCount || 0;
    const polyAnchorLineDrawn = Boolean(r._lastUnitMarkerStats?.anchorLineDrawn);
    const losHiddenEnemiesCount = r._lastUnitMarkerStats?.losHiddenEnemies || 0;
    const visibleEnemyBadgesInQuarter = (r._lastUnitMarkerStats?.enemyBadges || []).length;
    const totalAliveEnemies = s.units.filter((u) => u && u.alive && u.team === 'enemy').length;
    s.hoverTile = null;
    loop._updateHoverContext();

    // Take another step deeper into Street 1 (2, 8) -> MUST stay in SquadCam at eye-level with ZERO snap-back to overview!
    loop._handleMapClick(2, 8);
    stepFrames(22, 45);
    const activeAfterStep2 = loop.isSquadCamActive();
    const telAfterStep2 = r3d.getSquadCamTelemetry();
    const eyeHeightAfterStep2 = telAfterStep2.eyeHeightAboveGround ?? telAfterStep2.eye?.[1] ?? 99;

    // Trigger horizon flash & verify rumble + ambient lift without any map explosions
    const flashesBefore = telIn.shFlashCount;
    r3d.triggerHorizonFlashNow();
    stepFrames(3, 45);
    const telFlash = r3d.getSquadCamTelemetry();
    const audFlash = loop.getSquadCamAudioState();

    // Switch to squad 2 (still outside at y = 10) -> auto-returns to top overview cleanly (no sticky vignette/shake)!
    loop.selectUnitById(s2.uid, { noCamera: true, silent: true });
    stepFrames(18, 45);
    const activeAfterSelectOutside = loop.isSquadCamActive();
    const audAfterOutside = loop.getSquadCamAudioState();
    const telAfterOutside = r3d.getSquadCamTelemetry();
    const exitCleanNoSticky = Boolean(
      !vigEl?.classList.contains('is-active') &&
      !vigEl?.classList.contains('is-labyrinth') &&
      !vigEl?.classList.contains('is-diving') &&
      !telAfterOutside.shakeActive &&
      telAfterOutside.divePulseFactor === 0
    );

    // Verify Mute Respect: toggle mute ON -> enter SquadCam on s1 -> dive SFX blocked & ambient stays OFF!
    loop.toggleMute();
    const audMutedBefore = loop.getSquadCamAudioState();
    loop.selectUnitById(s1.uid, { noCamera: true, silent: true });
    stepFrames(18, 45);
    const audWhileMutedIn = loop.getSquadCamAudioState();
    const muteRespectedOnDive = Boolean(
      audWhileMutedIn.muted &&
      audWhileMutedIn.diveSfxCount === audMutedBefore.diveSfxCount &&
      audWhileMutedIn.diveSfxBlockedByMuteCount > (audMutedBefore.diveSfxBlockedByMuteCount || 0) &&
      !audWhileMutedIn.labyrinthAmbientActive
    );
    // Unmute cleanly -> labyrinth street ambient resumes while still in SquadCam!
    loop.toggleMute();
    const audAfterUnmute = loop.getSquadCamAudioState();
    const activeAfterSelectInside = loop.isSquadCamActive();

    return {
      s1Pos: { x: s1.x, y: s1.y },
      activeAfterEnter,
      diveTransitionMs,
      divePulsePeak: +divePulsePeak.toFixed(3),
      diveClassSeen,
      vigDiveClearedAfterSettle,
      diveShakeTriggered,
      diveShakePeak: +diveShakePeak.toFixed(4),
      diveShakeSettled,
      diveSfxTriggered,
      diveSfxDurSec,
      eyeHeightIn,
      pitchDegIn,
      hoverEyeDrift: +hoverEyeDrift.toFixed(4),
      polyHoverFireArcs,
      polyHoverRouteSegs,
      polyAnchorLineDrawn,
      losHiddenEnemiesCount,
      visibleEnemyBadgesInQuarter,
      totalAliveEnemies,
      activeAfterStep2,
      eyeHeightAfterStep2,
      isEyeInsideForeignBuilding,
      fogStartIn: telIn.fogStart,
      fogEndIn: telIn.fogEnd,
      shAtmoActiveCount: telIn.shAtmoActiveCount,
      vigInLab,
      vigPe,
      labyrinthAudioIn: audIn.labyrinthAmbientActive,
      cutoffHzIn: audIn.cutoffHz,
      flashTriggered: telFlash.shFlashCount > flashesBefore,
      horizonRumbleScheduled: audFlash.horizonRumbleCount >= 1,
      activeAfterSelectOutside,
      labyrinthAudioAfterOutside: audAfterOutside.labyrinthAmbientActive,
      exitCleanNoSticky,
      muteRespectedOnDive,
      ambientResumedAfterUnmute: audAfterUnmute.labyrinthAmbientActive && !audAfterUnmute.muted,
      activeAfterSelectInside
    };
  });
  console.log('[POLY CHECK 2-3 LABYRINTH & SILENT HILL ATMO]', JSON.stringify(labyrinthAndAtmo));
  if (
    labyrinthAndAtmo.s1Pos.y !== 8 ||
    !labyrinthAndAtmo.activeAfterEnter ||
    !(labyrinthAndAtmo.diveTransitionMs >= 350 && labyrinthAndAtmo.diveTransitionMs <= 500) ||
    !(labyrinthAndAtmo.divePulsePeak > 0.5) ||
    !labyrinthAndAtmo.diveClassSeen ||
    !labyrinthAndAtmo.vigDiveClearedAfterSettle ||
    !labyrinthAndAtmo.diveShakeTriggered ||
    !labyrinthAndAtmo.diveShakeSettled ||
    !labyrinthAndAtmo.diveSfxTriggered ||
    !(labyrinthAndAtmo.diveSfxDurSec >= 0.8 && labyrinthAndAtmo.diveSfxDurSec <= 1.2) ||
    !(labyrinthAndAtmo.eyeHeightIn >= 1.50 && labyrinthAndAtmo.eyeHeightIn <= 1.72) ||
    !(labyrinthAndAtmo.pitchDegIn > 0 && labyrinthAndAtmo.pitchDegIn <= 16.5) ||
    labyrinthAndAtmo.hoverEyeDrift > 0.05 ||
    labyrinthAndAtmo.polyHoverFireArcs !== 0 ||
    labyrinthAndAtmo.polyHoverRouteSegs !== 0 ||
    labyrinthAndAtmo.polyAnchorLineDrawn ||
    labyrinthAndAtmo.losHiddenEnemiesCount < 1 ||
    !(labyrinthAndAtmo.visibleEnemyBadgesInQuarter < labyrinthAndAtmo.totalAliveEnemies) ||
    !labyrinthAndAtmo.activeAfterStep2 ||
    !(labyrinthAndAtmo.eyeHeightAfterStep2 >= 1.50 && labyrinthAndAtmo.eyeHeightAfterStep2 <= 1.72) ||
    labyrinthAndAtmo.isEyeInsideForeignBuilding ||
    !(labyrinthAndAtmo.fogStartIn > 0 && labyrinthAndAtmo.fogStartIn < 10) ||
    !(labyrinthAndAtmo.fogEndIn > 12 && labyrinthAndAtmo.fogEndIn < 26) ||
    !(labyrinthAndAtmo.shAtmoActiveCount >= 28) ||
    !labyrinthAndAtmo.vigInLab ||
    labyrinthAndAtmo.vigPe !== 'none' ||
    !labyrinthAndAtmo.labyrinthAudioIn ||
    labyrinthAndAtmo.cutoffHzIn !== 780 ||
    !labyrinthAndAtmo.flashTriggered ||
    !labyrinthAndAtmo.horizonRumbleScheduled ||
    labyrinthAndAtmo.activeAfterSelectOutside ||
    labyrinthAndAtmo.labyrinthAudioAfterOutside ||
    !labyrinthAndAtmo.exitCleanNoSticky ||
    !labyrinthAndAtmo.muteRespectedOnDive ||
    !labyrinthAndAtmo.ambientResumedAfterUnmute ||
    !labyrinthAndAtmo.activeAfterSelectInside
  ) {
    throw new Error(`POLY CHECK 2-3 failed: ${JSON.stringify(labyrinthAndAtmo)}`);
  }

  // Capture 1280×720 visual audit screenshot of the PUBG right-edge weapon dock + Silent Hill Bakhmut corridor
  await page.screenshot({ path: path.join(shotDir, 'bakhmut_polygon_street_pubg.png') });

  // ── CHECK 4: PUBG Right-Edge Weapon Dock with SVGs & zero HUD overlaps on 1280×720 ──
  const pubgDockCheck = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const dock = document.getElementById('assault-weapon-dock');
    const dr = dock ? dock.getBoundingClientRect() : null;
    const mgBtn = document.getElementById('btn-ass-weapon-mg');
    const grBtn = document.getElementById('btn-ass-weapon-grenade');
    const rpgBtn = document.getElementById('btn-ass-weapon-rpg');
    const owBtn = document.getElementById('btn-ass-overwatch');
    const spotBtn = document.getElementById('btn-ass-spotter');

    const hasSvgs = Boolean(
      mgBtn?.querySelector('svg') &&
      grBtn?.querySelector('svg') &&
      rpgBtn?.querySelector('svg') &&
      owBtn?.querySelector('svg') &&
      spotBtn?.querySelector('svg')
    );

    const hudOverlaps = [];
    if (dr) {
      if (dr.left < 0 || dr.top < 0 || dr.right > 1280 || dr.bottom > 720) hudOverlaps.push('viewport_clip');
      for (const pid of ['center-ability-bar', 'unit-inspector', 'right-panel', 'right-tactical-dock', 'hq-strip', 'top-bar']) {
        const pel = document.getElementById(pid);
        if (!pel) continue;
        const pr = pel.getBoundingClientRect();
        if (pr.width <= 0 || pr.height <= 0) continue;
        const ox = Math.min(dr.right, pr.right) - Math.max(dr.left, pr.left);
        const oy = Math.min(dr.bottom, pr.bottom) - Math.max(dr.top, pr.top);
        if (ox > 2 && oy > 2) hudOverlaps.push(`${pid}(${Math.round(ox)}x${Math.round(oy)})`);
      }
    }

    const slotRects = [mgBtn, grBtn, rpgBtn].map((btn) => {
      const r = btn ? btn.getBoundingClientRect() : null;
      return {
        id: btn?.id || '',
        w: r ? Math.round(r.width) : 0,
        h: r ? Math.round(r.height) : 0,
        hk: btn?.querySelector('.ass-pubg-hk')?.textContent?.trim() || ''
      };
    });
    const allSlotsSquare = slotRects.every((sr) => sr.w >= 64 && sr.h >= 64 && Math.abs(sr.w - sr.h) <= 2 && Boolean(sr.hk));

    // Click RPG card -> verify active mode, highlight & tactile select pulse
    rpgBtn?.click();
    const rpgMode = loop.uiState.assaultWeaponMode;
    const rpgActiveCls = Boolean(document.getElementById('btn-ass-weapon-rpg')?.classList.contains('is-active'));
    const rpgJustSelected = Boolean(document.getElementById('btn-ass-weapon-rpg')?.classList.contains('is-just-selected'));
    // Click Grenade card -> verify active mode & highlight
    document.getElementById('btn-ass-weapon-grenade')?.click();
    const grenadeMode = loop.uiState.assaultWeaponMode;
    const grenadeActiveCls = Boolean(document.getElementById('btn-ass-weapon-grenade')?.classList.contains('is-active'));
    // Click MG card -> verify active mode & highlight
    document.getElementById('btn-ass-weapon-mg')?.click();
    const mgMode = loop.uiState.assaultWeaponMode;
    const mgActiveCls = Boolean(document.getElementById('btn-ass-weapon-mg')?.classList.contains('is-active'));

    return {
      dockVisible: Boolean(dock && !dock.classList.contains('hidden') && dr && dr.width >= 86 && dr.height >= 200),
      dockRect: dr ? { left: Math.round(dr.left), top: Math.round(dr.top), right: Math.round(dr.right), bottom: Math.round(dr.bottom) } : null,
      isOnRightSideOfCanvas: Boolean(dr && dr.left > 750),
      hasSvgs,
      slotRects,
      allSlotsSquare,
      hudOverlaps,
      rpgMode,
      rpgActiveCls,
      rpgJustSelected,
      grenadeMode,
      grenadeActiveCls,
      mgMode,
      mgActiveCls
    };
  });
  console.log('[POLY CHECK 4 PUBG RIGHT WEAPON DOCK]', JSON.stringify(pubgDockCheck));
  if (
    !pubgDockCheck.dockVisible ||
    !pubgDockCheck.isOnRightSideOfCanvas ||
    !pubgDockCheck.hasSvgs ||
    !pubgDockCheck.allSlotsSquare ||
    pubgDockCheck.hudOverlaps.length > 0 ||
    pubgDockCheck.rpgMode !== 'rpg' ||
    !pubgDockCheck.rpgActiveCls ||
    !pubgDockCheck.rpgJustSelected ||
    pubgDockCheck.grenadeMode !== 'grenade' ||
    !pubgDockCheck.grenadeActiveCls ||
    pubgDockCheck.mgMode !== 'mg' ||
    !pubgDockCheck.mgActiveCls
  ) {
    throw new Error(`POLY CHECK 4 failed: ${JSON.stringify(pubgDockCheck)}`);
  }

  // ── CHECK 4B: Weapon Impact (MG / Grenade / RPG), Restrained Micro-Shake (0 Drift), Hit-Marker & PUBG Availability ──
  const combatImpactCheck = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const stepFrames = (n, dt = 40) => {
      for (let i = 0; i < n; i++) {
        r._lastFrameMs = performance.now() - dt;
        r.render(s, loop.uiState);
      }
    };

    const s1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass' && u.x === 2 && u.y === 8);
    // Find a direct-LOS enemy down Street 1 or place a nearby road target on (2, 6) & (2, 5) to test range 2 vs 3
    const enemy1 = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId !== 'fpv_fiber');
    if (!s1 || !enemy1) throw new Error('Missing s1 or enemy1 for CHECK 4B');
    const savedEn = { x: enemy1.x, y: enemy1.y, hp: enemy1.hp, alive: enemy1.alive };
    const savedS1Ap = s1.ap;
    const savedS1Acted = Boolean(s1.acted);
    const savedS1Ammo = s1.ammo;

    // 1. Place enemy at distance 3 down open Street 1 (2, 5) -> beyond ass range (2), all 3 slots show out_of_range!
    enemy1.x = 2; enemy1.y = 5; enemy1.hp = 360; enemy1.maxHp = Math.max(enemy1.maxHp || 100, 360); enemy1.alive = true;
    if (s.fog?.player?.[5]) s.fog.player[5][2] = 0;
    s1.ap = 4; s1.acted = false; if (s1.ammo != null) s1.ammo = Math.max(s1.ammo, 6);
    loop.selectUnitById(s1.uid, { noCamera: true, silent: true });
    loop._recomputeHighlights();
    stepFrames(24, 40);
    loop.ui.updateHud(s, loop.uiState);

    const mgAvailAt3 = document.getElementById('btn-ass-weapon-mg')?.dataset?.avail || '';
    const grAvailAt3 = document.getElementById('btn-ass-weapon-grenade')?.dataset?.avail || '';
    const rpgAvailAt3 = document.getElementById('btn-ass-weapon-rpg')?.dataset?.avail || '';
    const grLblRuAt3 = document.getElementById('btn-ass-weapon-grenade')?.querySelector('.ass-pubg-state')?.textContent?.trim() || '';
    const telAt3 = r3d.getSquadCamTelemetry();
    const losHiddenAt3 = r._lastUnitMarkerStats?.losHiddenEnemies || 0;
    const losBoostedAt3 = telAt3.losBoostedEnemyCount || 0;

    // Check EN parity of out_of_range pill labels
    s.lang = 'en'; loop.ui.lang = 'en';
    loop.ui.updateHud(s, loop.uiState);
    const mgLblEnAt3 = document.getElementById('btn-ass-weapon-mg')?.querySelector('.ass-pubg-state')?.textContent?.trim() || '';
    const grLblEnAt3 = document.getElementById('btn-ass-weapon-grenade')?.querySelector('.ass-pubg-state')?.textContent?.trim() || '';
    s.lang = 'ru'; loop.ui.lang = 'ru';
    loop.ui.updateHud(s, loop.uiState);

    // 2. Move enemy to distance 2 down open Street 1 (2, 6) -> all 3 weapons become 'ready' (ГОТ / RDY)!
    enemy1.x = 2; enemy1.y = 6;
    if (s.fog?.player?.[6]) s.fog.player[6][2] = 0;
    loop._recomputeHighlights();
    stepFrames(10, 40);
    loop.ui.updateHud(s, loop.uiState);
    const mgAvailAt2 = document.getElementById('btn-ass-weapon-mg')?.dataset?.avail || '';
    const grAvailAt2 = document.getElementById('btn-ass-weapon-grenade')?.dataset?.avail || '';
    const rpgAvailAt2 = document.getElementById('btn-ass-weapon-rpg')?.dataset?.avail || '';
    const grLblRuAt2 = document.getElementById('btn-ass-weapon-grenade')?.querySelector('.ass-pubg-state')?.textContent?.trim() || '';
    s.lang = 'en'; loop.ui.lang = 'en';
    loop.ui.updateHud(s, loop.uiState);
    const mgLblEnAt2 = document.getElementById('btn-ass-weapon-mg')?.querySelector('.ass-pubg-state')?.textContent?.trim() || '';
    s.lang = 'ru'; loop.ui.lang = 'ru';
    loop.ui.updateHud(s, loop.uiState);

    // 3a. Fire MG (slot 1) first -> verifies MG burst FX & hit-marker, and aligns squad heading squarely toward (2, 6)!
    document.getElementById('btn-ass-weapon-mg')?.click();
    loop._recomputeHighlights();
    const hmTotalBeforeMg = r.getHitMarkerTelemetry().totalSpawned;
    loop._handleMapClick(2, 6);
    if (loop.state.pendingCombat) loop._handleMapClick(2, 6);
    let mgHmVisiblePeak = 0;
    for (let fi = 0; fi < 12; fi++) {
      stepFrames(1, 36);
      const hmCur = r.getHitMarkerTelemetry();
      if (hmCur.visibleCount > mgHmVisiblePeak) mgHmVisiblePeak = hmCur.visibleCount;
    }
    stepFrames(30, 40);
    const telAfterMg = r3d.getSquadCamTelemetry();
    const hmAfterMg = r.getHitMarkerTelemetry();
    const mgFxMode = telAfterMg.lastAssaultFxMode;

    // 3b. Fire GRENADE (slot 2) -> verify micro-shake fires, hit-marker appears & fades, anchor returns with 0 drift!
    s1.ap = 4; s1.acted = false; if (s1.ammo != null) s1.ammo = Math.max(s1.ammo, 6);
    enemy1.hp = 360; enemy1.alive = true;
    document.getElementById('btn-ass-weapon-grenade')?.click();
    loop._recomputeHighlights();
    stepFrames(28, 40);
    const anchorBeforeGr = [...(r3d.getSquadCamTelemetry().anchorEye || [0, 0, 0])];
    const hmTotalBeforeGr = r.getHitMarkerTelemetry().totalSpawned;
    loop._handleMapClick(2, 6);
    if (loop.state.pendingCombat) loop._handleMapClick(2, 6);
    let grPeakShake = 0;
    let grShakeTriggered = false;
    let grHmVisiblePeak = 0;
    for (let fi = 0; fi < 14; fi++) {
      stepFrames(1, 36);
      const tCur = r3d.getSquadCamTelemetry();
      if (tCur.shakeActive && tCur.shakeOffsetMag > 0.0005) {
        grShakeTriggered = true;
        if (tCur.shakeOffsetMag > grPeakShake) grPeakShake = tCur.shakeOffsetMag;
      }
      const hmCur = r.getHitMarkerTelemetry();
      if (hmCur.visibleCount > grHmVisiblePeak) grHmVisiblePeak = hmCur.visibleCount;
    }
    stepFrames(32, 40);
    const telAfterGr = r3d.getSquadCamTelemetry();
    const hmAfterGr = r.getHitMarkerTelemetry();
    const grAnchorDrift = Math.hypot(
      (telAfterGr.anchorEye?.[0] || 0) - anchorBeforeGr[0],
      (telAfterGr.anchorEye?.[1] || 0) - anchorBeforeGr[1],
      (telAfterGr.anchorEye?.[2] || 0) - anchorBeforeGr[2]
    );
    const grFxMode = telAfterGr.lastAssaultFxMode;

    // 4. Fire RPG (slot 3) -> verify RPG micro-shake fires, hit-marker appears & fades, anchor returns with 0 drift!
    s1.ap = 4; s1.acted = false; if (s1.ammo != null) s1.ammo = Math.max(s1.ammo, 6);
    enemy1.hp = 360; enemy1.alive = true;
    document.getElementById('btn-ass-weapon-rpg')?.click();
    loop._recomputeHighlights();
    stepFrames(28, 40);
    const anchorBeforeRpg = [...(r3d.getSquadCamTelemetry().anchorEye || [0, 0, 0])];
    const hmTotalBeforeRpg = r.getHitMarkerTelemetry().totalSpawned;
    loop._handleMapClick(2, 6);
    if (loop.state.pendingCombat) loop._handleMapClick(2, 6);
    let rpgPeakShake = 0;
    let rpgShakeTriggered = false;
    let rpgHmVisiblePeak = 0;
    for (let fi = 0; fi < 14; fi++) {
      stepFrames(1, 36);
      const tCur = r3d.getSquadCamTelemetry();
      if (tCur.shakeActive && tCur.shakeOffsetMag > 0.0005) {
        rpgShakeTriggered = true;
        if (tCur.shakeOffsetMag > rpgPeakShake) rpgPeakShake = tCur.shakeOffsetMag;
      }
      const hmCur = r.getHitMarkerTelemetry();
      if (hmCur.visibleCount > rpgHmVisiblePeak) rpgHmVisiblePeak = hmCur.visibleCount;
    }
    stepFrames(32, 40);
    const telAfterRpg = r3d.getSquadCamTelemetry();
    const hmAfterRpg = r.getHitMarkerTelemetry();
    const rpgAnchorDrift = Math.hypot(
      (telAfterRpg.anchorEye?.[0] || 0) - anchorBeforeRpg[0],
      (telAfterRpg.anchorEye?.[1] || 0) - anchorBeforeRpg[1],
      (telAfterRpg.anchorEye?.[2] || 0) - anchorBeforeRpg[2]
    );
    const rpgFxMode = telAfterRpg.lastAssaultFxMode;

    // 5. Verify 0 AP availability state on all square slots (RU & EN)
    s1.ap = 0;
    loop._recomputeHighlights();
    loop.ui.updateHud(s, loop.uiState);
    const noApStatesRu = ['btn-ass-weapon-mg', 'btn-ass-weapon-grenade', 'btn-ass-weapon-rpg'].map((id) => ({
      id,
      avail: document.getElementById(id)?.dataset?.avail || '',
      lbl: document.getElementById(id)?.querySelector('.ass-pubg-state')?.textContent?.trim() || ''
    }));
    s.lang = 'en'; loop.ui.lang = 'en';
    loop.ui.updateHud(s, loop.uiState);
    const noApLblEn = document.getElementById('btn-ass-weapon-mg')?.querySelector('.ass-pubg-state')?.textContent?.trim() || '';
    s.lang = 'ru'; loop.ui.lang = 'ru';
    const allSlotsNoAp = noApStatesRu.every((x) => x.avail === 'no_ap' && x.lbl === '0 ОД') && noApLblEn === '0 AP';

    // Restore s1 & enemy1 cleanly for CHECK 5
    enemy1.x = savedEn.x; enemy1.y = savedEn.y; enemy1.hp = savedEn.hp; enemy1.alive = savedEn.alive;
    s1.ap = savedS1Ap; s1.acted = savedS1Acted; s1.ammo = savedS1Ammo;
    document.getElementById('btn-ass-weapon-mg')?.click();
    loop._recomputeHighlights();
    loop.ui.updateHud(s, loop.uiState);

    return {
      mgAvailAt3,
      grAvailAt3,
      rpgAvailAt3,
      grLblRuAt3,
      mgLblEnAt3,
      grLblEnAt3,
      mgAvailAt2,
      grAvailAt2,
      rpgAvailAt2,
      grLblRuAt2,
      mgLblEnAt2,
      losHiddenAt3,
      losBoostedAt3,
      mgHmSpawned: hmAfterMg.totalSpawned > hmTotalBeforeMg,
      mgHmVisiblePeak,
      mgHmFaded: hmAfterMg.activeCount === 0,
      mgFxMode,
      grShakeTriggered,
      grPeakShake: +grPeakShake.toFixed(4),
      grShakeSettled: !telAfterGr.shakeActive && telAfterGr.shakeOffsetMag === 0,
      grAnchorDrift: +grAnchorDrift.toFixed(4),
      grStillInSquadCam: loop.isSquadCamActive(),
      grHmSpawned: hmAfterGr.totalSpawned > hmTotalBeforeGr,
      grHmVisiblePeak,
      grHmFaded: hmAfterGr.activeCount === 0,
      grFxMode,
      rpgShakeTriggered,
      rpgPeakShake: +rpgPeakShake.toFixed(4),
      rpgShakeSettled: !telAfterRpg.shakeActive && telAfterRpg.shakeOffsetMag === 0,
      rpgAnchorDrift: +rpgAnchorDrift.toFixed(4),
      rpgStillInSquadCam: loop.isSquadCamActive(),
      rpgHmSpawned: hmAfterRpg.totalSpawned > hmTotalBeforeRpg,
      rpgHmVisiblePeak,
      rpgHmFaded: hmAfterRpg.activeCount === 0,
      rpgFxMode,
      allSlotsNoAp
    };
  });
  console.log('[POLY CHECK 4B IMPACT, MICRO-SHAKE, HIT-MARKER & AVAIL]', JSON.stringify(combatImpactCheck));
  if (
    combatImpactCheck.mgAvailAt3 !== 'out_of_range' ||
    combatImpactCheck.grAvailAt3 !== 'out_of_range' ||
    combatImpactCheck.rpgAvailAt3 !== 'out_of_range' ||
    combatImpactCheck.grLblRuAt3 !== 'ДАЛ' ||
    combatImpactCheck.mgLblEnAt3 !== 'OOR' ||
    combatImpactCheck.grLblEnAt3 !== 'OOR' ||
    combatImpactCheck.mgAvailAt2 !== 'ready' ||
    combatImpactCheck.grAvailAt2 !== 'ready' ||
    combatImpactCheck.rpgAvailAt2 !== 'ready' ||
    combatImpactCheck.grLblRuAt2 !== 'ГОТ' ||
    combatImpactCheck.mgLblEnAt2 !== 'RDY' ||
    combatImpactCheck.losHiddenAt3 < 1 ||
    combatImpactCheck.losBoostedAt3 < 1 ||
    !combatImpactCheck.mgHmSpawned ||
    combatImpactCheck.mgHmVisiblePeak < 1 ||
    !combatImpactCheck.mgHmFaded ||
    combatImpactCheck.mgFxMode !== 'mg' ||
    !combatImpactCheck.grShakeTriggered ||
    !combatImpactCheck.grShakeSettled ||
    combatImpactCheck.grAnchorDrift > 0.05 ||
    !combatImpactCheck.grStillInSquadCam ||
    !combatImpactCheck.grHmSpawned ||
    combatImpactCheck.grHmVisiblePeak < 1 ||
    !combatImpactCheck.grHmFaded ||
    combatImpactCheck.grFxMode !== 'grenade' ||
    !combatImpactCheck.rpgShakeTriggered ||
    !combatImpactCheck.rpgShakeSettled ||
    combatImpactCheck.rpgAnchorDrift > 0.05 ||
    !combatImpactCheck.rpgStillInSquadCam ||
    !combatImpactCheck.rpgHmSpawned ||
    combatImpactCheck.rpgHmVisiblePeak < 1 ||
    !combatImpactCheck.rpgHmFaded ||
    combatImpactCheck.rpgFxMode !== 'rpg' ||
    !combatImpactCheck.allSlotsNoAp
  ) {
    throw new Error(`POLY CHECK 4B failed: ${JSON.stringify(combatImpactCheck)}`);
  }

  // ── CHECK 5: Context Knife vs fpv_fiber, Passive Enemy Turn & Clean resetMatch() ──
  const knifeAndReset = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r = loop.renderer;
    const stepFrames = (n, dt = 45) => {
      for (let i = 0; i < n; i++) {
        r._lastFrameMs = performance.now() - dt;
        r.render(s, loop.uiState);
      }
    };

    const squads = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass').sort((a, b) => a.x - b.x);
    const s4 = squads[3]; // east lane squad (11, 10)
    const fpv = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'fpv_fiber');
    if (!s4 || !fpv) throw new Error('Missing s4 or fpv_fiber');

    // Move s4 right up to Street 4 tile (11, 7) adjacent (cheb === 1) to fpv_fiber at (12, 7)
    s4.x = 11; s4.y = 7; s4.ap = 3; s4.acted = false;
    loop.selectUnitById(s4.uid, { noCamera: true, silent: true });
    stepFrames(14, 45);
    loop.ui.updateHud(s, loop.uiState);

    const knifeBtn = document.getElementById('btn-ass-weapon-knife');
    const knifeVisible = Boolean(knifeBtn && !knifeBtn.disabled && knifeBtn.querySelector('svg'));
    const fpvAliveBeforeKnife = Boolean(fpv.alive);
    const apBeforeKnife = s4.ap;
    const xpBeforeKnife = loop.getUnitVeterancy(s4.uid).xp;

    // Step 1: Clicking Knife in dock ONLY arms knife mode (NEVER auto-fires without clicking target!)
    knifeBtn?.click();
    stepFrames(3, 45);
    const knifeArmedOnly = Boolean(loop.uiState.assaultWeaponMode === 'knife' && fpv.alive);

    // Step 2: Explicit target click on the adjacent FPV executes manual knife takedown!
    loop._handleMapClick(fpv.x, fpv.y);
    stepFrames(6, 45);

    const fpvAliveAfterKnife = Boolean(fpv.alive) || !fpvAliveBeforeKnife || !knifeArmedOnly;
    const apAfterKnife = s4.ap;
    const xpAfterKnife = loop.getUnitVeterancy(s4.uid).xp;
    const knifeGoneAfter = !document.getElementById('btn-ass-weapon-knife');
    const radioKnife = loop._lastStreetRadio?.text || '';

    // End player turn -> verify enemies hold proving-ground positions (passive-defensive, zero mass rush!)
    const enemyCoordsBefore = s.units
      .filter((u) => u && u.alive && u.team === 'enemy')
      .map((u) => `${u.uid}:${u.x},${u.y}`)
      .sort()
      .join('|');
    window.__gzFastAutoBattle = true;
    await loop.endPlayerTurn();
    window.__gzFastAutoBattle = false;
    const enemyCoordsAfter = s.units
      .filter((u) => u && u.alive && u.team === 'enemy')
      .map((u) => `${u.uid}:${u.x},${u.y}`)
      .sort()
      .join('|');
    const enemiesHeldPositions = enemyCoordsBefore === enemyCoordsAfter;

    // Clean reset via resetMatch()
    loop.resetMatch();
    stepFrames(6, 45);
    const audAfterReset = loop.getSquadCamAudioState();
    const vigAfterReset = Boolean(document.getElementById('squad-cam-vignette')?.classList.contains('is-active'));
    const dockHiddenAfterReset = Boolean(document.getElementById('assault-weapon-dock')?.classList.contains('hidden'));
    const resetAss = loop.state.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const resetFpv = loop.state.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'fpv_fiber');

    return {
      knifeVisible,
      fpvAliveAfterKnife,
      apSpent: apBeforeKnife - apAfterKnife,
      xpGained: xpAfterKnife - xpBeforeKnife,
      knifeGoneAfter,
      radioKnife,
      enemiesHeldPositions,
      afterReset: {
        scenarioId: loop.state.scenarioId,
        squadCamActive: loop.isSquadCamActive(),
        labyrinthAudio: audAfterReset.labyrinthAmbientActive,
        vigAfterReset,
        dockHiddenAfterReset,
        assCountAtY10: resetAss.filter((u) => u.y === 10).length,
        fpvRestored: Boolean(resetFpv && resetFpv.alive)
      }
    };
  });
  console.log('[POLY CHECK 5 KNIFE VS FPV, PASSIVE AI & RESET]', JSON.stringify(knifeAndReset));
  if (
    !knifeAndReset.knifeVisible ||
    knifeAndReset.fpvAliveAfterKnife ||
    knifeAndReset.apSpent !== 1 ||
    knifeAndReset.xpGained !== 100 ||
    !knifeAndReset.knifeGoneAfter ||
    !knifeAndReset.radioKnife ||
    !knifeAndReset.enemiesHeldPositions ||
    knifeAndReset.afterReset.scenarioId !== 'bakhmut_polygon' ||
    knifeAndReset.afterReset.squadCamActive ||
    knifeAndReset.afterReset.labyrinthAudio ||
    knifeAndReset.afterReset.vigAfterReset ||
    !knifeAndReset.afterReset.dockHiddenAfterReset ||
    knifeAndReset.afterReset.assCountAtY10 !== 4 ||
    !knifeAndReset.afterReset.fpvRestored
  ) {
    throw new Error(`POLY CHECK 5 failed: ${JSON.stringify(knifeAndReset)}`);
  }

  // ── CHECK 6: Active AI on normal bakhmut across all 3 difficulties (easy/medium/hard, zero skips) ──
  const aiDiffResults = [];
  for (const [difficulty, combatDifficulty] of [
    ['easy', 'standard'],
    ['medium', 'veteran'],
    ['hard', 'hardcore']
  ]) {
    await page.evaluate(({ difficulty: diff, combatDifficulty: cDiff }) => {
      const loop = window.__gzLoop;
      loop.startMatch({
        scenarioId: 'bakhmut',
        operationDifficulty: 'parity',
        combatDifficulty: cDiff,
        difficulty: diff,
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true,
        skipSeamless: true,
        rngSeed: 20261205
      });
    }, { difficulty, combatDifficulty });
    await page.waitForFunction(() => window.__gzLoop?.state?.scenarioId === 'bakhmut' && !window.__gzLoop.aiBusy, null, { timeout: 10000 });
    const beforePos = await page.evaluate(() => {
      const st = window.__gzLoop.state;
      const pos = {};
      for (const u of st.units || []) {
        if (u && u.alive && u.team === 'enemy') pos[u.uid || u.id] = { x: u.x, y: u.y };
      }
      return { turn: st.turn, pos };
    });
    await page.evaluate(() => window.__gzLoop.endPlayerTurn());
    await page.waitForFunction(
      (prevT) => {
        const l = window.__gzLoop;
        return Boolean(l?.state && !l.aiBusy && l.state.activeTeam === 'player' && (l.state.turn > prevT || l.state.over));
      },
      beforePos.turn,
      { timeout: 25000 }
    );
    const afterStats = await page.evaluate((prev) => {
      const st = window.__gzLoop.state;
      let movedUnits = 0;
      for (const u of st.units || []) {
        const key = u?.uid || u?.id;
        if (u && u.alive && u.team === 'enemy' && prev[key]) {
          if (Math.abs(u.x - prev[key].x) + Math.abs(u.y - prev[key].y) > 0) movedUnits++;
        }
      }
      return {
        movedUnits,
        moveCount: st.aiQueue?.summary?.moveCount || 0,
        attackCount: st.aiQueue?.summary?.attackCount || 0
      };
    }, beforePos.pos);
    aiDiffResults.push({ difficulty, combatDifficulty, ...afterStats });
    if (afterStats.movedUnits + afterStats.moveCount + afterStats.attackCount === 0) {
      throw new Error(`POLY CHECK 6 AI empty skip on bakhmut [${difficulty}/${combatDifficulty}]: ${JSON.stringify(afterStats)}`);
    }
  }
  console.log('[POLY CHECK 6 ACTIVE AI ON BAKHMUT]', JSON.stringify(aiDiffResults));

  if (pageErrors.length > 0 || consoleErrors.length > 0 || aiWarnings.length > 0) {
    throw new Error(`Runtime errors: pageErrors=${JSON.stringify(pageErrors)}, consoleErrors=${JSON.stringify(consoleErrors)}, aiWarnings=${JSON.stringify(aiWarnings)}`);
  }
  console.log('[test_v11_bakhmut_polygon] 100% PASS — 1-click demo menu, polygon layout, auto-SquadCam labyrinth, Silent Hill fog/particles/audio, PUBG right SVG dock, FPV knife takedown, clean reset & active AI across all 3 difficulties verified (0 errors)!');
} finally {
  await browser.close();
  server.close();
}
