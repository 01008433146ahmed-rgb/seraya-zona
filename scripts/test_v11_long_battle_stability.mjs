import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire('C:/Project/seraya-zona/package.json');
const { chromium } = require('playwright');

const distRoot = path.resolve('dist');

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
let cdnHits = 0;

page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text());
});
page.on('request', (req) => {
  const url = req.url();
  if (!url.startsWith(`http://127.0.0.1:${port}`) && !url.startsWith('data:') && !url.startsWith('blob:')) {
    cdnHits++;
  }
});

try {
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(850);

  const report = await page.evaluate(async () => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    // Accelerate AI turn inter-step sleeps slightly while keeping FULL AI logic, animations, and camera handoff!
    window.__gzFastAutoBattle = true;
    const loop = window.__gzLoop;
    const raf = () => new Promise((r) => requestAnimationFrame(r));
    const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));

    // Launch real active-AI Bakhmut scenario with full combined-arms forces
    loop.setImmersionCamMode(false, { immediate: true });
    loop.startMatch({
      scenarioId: 'bakhmut',
      difficulty: 'medium',
      combatDifficulty: 'standard',
      operationDifficulty: 'advantage',
      skipFlyover: true, skipOpsBrief: true, skipSeamless: true,
      weather: 'clear',
      playerFaction: 'blue',
      rngSeed: 202608
    });
    await waitMs(400);
    for (let i = 0; i < 6; i++) await raf();

    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const cam = r3d.camera;

    const ensureUnitOfType = (team, typeId, gx, gy, extra = {}) => {
      const existing = s.units.find((u) => u && u.alive && u.team === team && u.typeId === typeId);
      if (existing) return existing;
      const uid = 70000 + s.units.length;
      const u = {
        uid,
        typeId,
        team,
        faction: team === 'player' ? s.playerFaction : s.aiFaction,
        x: gx,
        y: gy,
        hp: extra.hp || 180,
        maxHp: extra.hp || 180,
        ap: 6,
        maxAp: 6,
        ammo: 12,
        maxAmmo: 12,
        smokeCharges: 2,
        smokeCooldown: 0,
        alive: true,
        acted: false,
        entrenched: false,
        status: 'combat_ready',
        embarkedInId: null
      };
      s.units.push(u);
      return u;
    };

    // Guarantee all required classes are present in this 8-turn battle
    const pAss = ensureUnitOfType('player', 'ass', 3, 9, { hp: 160 });
    const pAss2 = {
      uid: 71001,
      typeId: 'ass',
      team: 'player',
      faction: s.playerFaction,
      x: 4,
      y: 9,
      hp: 150,
      maxHp: 150,
      ap: 6,
      maxAp: 6,
      ammo: 12,
      maxAmmo: 12,
      smokeCharges: 2,
      smokeCooldown: 0,
      alive: true,
      acted: false,
      entrenched: false,
      status: 'combat_ready',
      embarkedInId: null
    };
    s.units.push(pAss2);
    const pInf = ensureUnitOfType('player', 'inf', 2, 10, { hp: 160 });
    const pTnk = ensureUnitOfType('player', 'tnk', 5, 10, { hp: 320 });
    const pApc = ensureUnitOfType('player', 'apc', 6, 10, { hp: 240 });
    const pFpv = ensureUnitOfType('player', 'fpv_fiber', 2, 11, { hp: 80 });
    const pAtg = ensureUnitOfType('player', 'atg', 4, 10, { hp: 260 });
    // Ensure resilient enemy roster + aerial hel target for MANPADS so battle runs a full 8 turns cleanly
    const eHel = ensureUnitOfType('enemy', 'hel', 5, 6, { hp: 260 });
    const eInf = ensureUnitOfType('enemy', 'inf', 4, 6, { hp: 340 });
    const eTnk = ensureUnitOfType('enemy', 'tnk', 6, 6, { hp: 420 });
    const eFpv = ensureUnitOfType('enemy', 'fpv_fiber', 3, 7, { hp: 90 });

    const revealAround = (gx, gy) => {
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const ny = gy + dy;
          const nx = gx + dx;
          if (s.fog?.player?.[ny] && nx >= 0 && nx < s.width) {
            s.fog.player[ny][nx] = 0;
          }
        }
      }
    };

    const checkCameraFinite = () => {
      const e = cam.eyePos || [];
      return (
        Number.isFinite(cam.distance) &&
        Number.isFinite(cam.goalDistance) &&
        Number.isFinite(cam.pitch) &&
        Number.isFinite(cam.targetX) && Number.isFinite(cam.targetY) && Number.isFinite(cam.targetZ) &&
        Number.isFinite(e[0]) && Number.isFinite(e[1]) && Number.isFinite(e[2])
      );
    };

    const countVisibleToasts = () => {
      const ids = ['radio-comms-banner', 'click-feedback-toast', 'turn-banner', 'tactical-alert-banner'];
      let vis = 0;
      for (const id of ids) {
        const el = document.getElementById(id);
        if (!el || el.classList.contains('hidden')) continue;
        const cs = getComputedStyle(el);
        if (cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity || 1) > 0.05) vis++;
      }
      return vis;
    };

    const samplePickCenter = () => {
      const su = s.units.find((u) => u && u.alive && u.team === 'player');
      if (!su) return true;
      const pt = r3d.projectTileToScreen(s, su.x, su.y, 0.0);
      if (pt && pt.visible && pt.x > 60 && pt.x < (r3d.viewW || 1280) - 60 && pt.y > 60 && pt.y < (r3d.viewH || 720) - 80) {
        const picked = r.screenToMapTile(s, pt.x, pt.y);
        return Boolean(picked && picked.x === su.x && picked.y === su.y);
      }
      const rect = r.canvas.getBoundingClientRect();
      const picked = r.screenToMapTile(s, rect.width * 0.5, rect.height * 0.5);
      return Boolean(picked && Number.isFinite(picked.x) && Number.isFinite(picked.y));
    };

    const measureRenderAvgMs = async (frames = 8) => {
      let sum = 0;
      for (let i = 0; i < frames; i++) {
        const t0 = performance.now();
        r._lastFrameMs = t0 - 16.7;
        r.render(s, loop.uiState);
        sum += performance.now() - t0;
        await raf();
      }
      return Number((sum / frames).toFixed(2));
    };

    const turnLogs = [];
    const zoomGlitches = [];
    const cameraDrifts = [];
    const pickMisses = [];
    const stickyToasts = [];
    let skippedTurns = 0;
    let aiHangs = 0;
    let deathTransition = null;
    let overwatchTriggeredOk = false;
    let manpadsAscendingOk = false;
    let smokeUsedOk = false;

    const turn1RenderMs = await measureRenderAvgMs(8);
    const turn1HeapMb = performance.memory ? Number((performance.memory.usedJSHeapSize / (1024 * 1024)).toFixed(2)) : null;

    const runEndTurnAndVerify = async (turnIdx) => {
      const beforeTurn = s.turn;
      // Keep both sides alive with reserve HP so match doesn't end prematurely before turn 8
      for (const u of [pInf, pTnk, eTnk]) {
        if (u && u.alive && u.hp < 80) u.hp = 160;
      }
      const pEnd = loop.endPlayerTurn();
      const tStart = performance.now();
      // A losing timeout must not increment aiHangs several successful turns later.
      let timer;
      try {
        const timeout = new Promise(resolve => {
          timer = setTimeout(() => { aiHangs++; resolve(); }, 12000);
        });
        await Promise.race([pEnd, timeout]);
      } finally {
        clearTimeout(timer);
      }
      // Wait for aiRunning to clear cleanly
      const waitLimit = performance.now() + 4000;
      while ((loop.aiRunning || s.activeTeam !== 'player') && performance.now() < waitLimit && !s.over) {
        await waitMs(25);
      }
      if (loop.aiRunning || (!s.over && s.activeTeam !== 'player')) {
        aiHangs++;
      }
      if (!s.over && s.turn !== beforeTurn + 1) {
        skippedTurns++;
      }
      await raf();
      await raf();
      return {
        beforeTurn,
        afterTurn: s.turn,
        elapsedMs: Math.round(performance.now() - tStart),
        aiRunningAfter: Boolean(loop.aiRunning),
        activeTeamAfter: s.activeTeam,
        cameraFinite: checkCameraFinite()
      };
    };

    // ═══════════════════════════════════════════════════════════════════════
    // 8 FULL TURNS (Player ↔ AI) COVERING ALL CLASSES, ZOOM, OVERWATCH & DEATH
    // ═══════════════════════════════════════════════════════════════════════
    for (let tNum = 1; tNum <= 8; tNum++) {
      if (s.over) break;
      const turnSummary = { turn: tNum, actions: [] };

      if (tNum === 1) {
        // Turn 1: Assault SquadCam + wheel zoom inside SquadCam + MG burst + Overwatch
        if (pAss.alive) {
          pAss.ap = 6; pAss.acted = false;
          revealAround(pAss.x, pAss.y);
          s.selectedUnitId = pAss.uid;
          loop.enterSquadCam(pAss.uid, { silent: true });
          await waitMs(260);
          const scBefore = r3d._squadCam?.zoomOffset ?? 0;
          r.zoomBy(0.91);
          r.zoomBy(0.91);
          await raf();
          const scAfterOut = r3d._squadCam?.zoomOffset ?? 0;
          r.zoomBy(1.1);
          await raf();
          const scAfterIn = r3d._squadCam?.zoomOffset ?? 0;
          // Renderer.zoomBy locks the street pose in SquadCam (Stage 2.18b).
          // Check both directions and make sure wheel input didn't leave SquadCam.
          if (!r3d.isSquadCamActive() || scAfterOut !== scBefore || scAfterIn !== scBefore) {
            zoomGlitches.push({ turn: 1, reason: 'squadcam_wheel_zoom_failed', scBefore, scAfterOut, scAfterIn });
          }
          // Fire MG burst at eInf (place within range 2 with LOS)
          eInf.x = pAss.x; eInf.y = Math.max(1, pAss.y - 2);
          s.grid[pAss.y - 1][pAss.x].type = 'road';
          s.grid[eInf.y][eInf.x].type = 'road';
          revealAround(eInf.x, eInf.y);
          loop.setAssaultWeaponMode('mg', { silent: true });
          s.pendingCombat = { attackerId: pAss.uid, defenderId: eInf.uid, tx: eInf.x, ty: eInf.y };
          loop.confirmCombat();
          await waitMs(180);
          // Arm street overwatch
          pAss.ap = Math.max(1, pAss.ap);
          loop.activateAssaultOverwatch?.();
          overwatchTriggeredOk = Boolean(loop.uiState?.streetOverwatchIds?.has?.(pAss.uid));
          turnSummary.actions.push('ass_squadcam_zoom', 'ass_mg', 'overwatch_armed');
        }
      } else if (tNum === 2) {
        // Turn 2: Infantry SquadCam + Smoke Grenade + exit to overview + wheel zoom in overview
        if (pInf.alive) {
          pInf.ap = 6; pInf.acted = false; pInf.smokeCharges = 2; pInf.smokeCooldown = 0;
          s.selectedUnitId = pInf.uid;
          loop.enterSquadCam(pInf.uid, { silent: true });
          await waitMs(240);
          loop.handleUnitActionButton('smoke');
          await raf();
          loop._handleMapClick(pInf.x, Math.max(1, pInf.y - 1), 640, 360);
          await waitMs(280);
          smokeUsedOk = (r3d.vfx?.getDenseCombatStats?.()?.smokeCount ?? 0) > 0;
          loop.exitSquadCam(false);
          await waitMs(380);
          const distBefore = cam.goalDistance;
          r.zoomBy(1.1);
          r.zoomBy(1.1);
          await waitMs(60);
          const distAfterIn = cam.goalDistance;
          r.zoomBy(0.91);
          await waitMs(60);
          const distAfterOut = cam.goalDistance;
          if (!(distAfterIn < distBefore && distAfterOut > distAfterIn)) {
            zoomGlitches.push({ turn: 2, reason: 'overview_wheel_zoom_failed', distBefore, distAfterIn, distAfterOut });
          }
          turnSummary.actions.push('inf_smoke', 'overview_zoom');
        }
      } else if (tNum === 3) {
        // Turn 3: Tank & APC in SquadCam + wheel zoom DURING SquadCam exit (anti snap-back check!)
        if (pTnk.alive && pApc.alive) {
          pTnk.ap = 6; pTnk.acted = false;
          s.selectedUnitId = pTnk.uid;
          loop.enterSquadCam(pTnk.uid, { silent: true });
          await waitMs(220);
          eTnk.x = pTnk.x; eTnk.y = Math.max(1, pTnk.y - 2);
          s.grid[pTnk.y - 1][pTnk.x].type = 'road';
          s.grid[eTnk.y][eTnk.x].type = 'road';
          revealAround(eTnk.x, eTnk.y);
          s.pendingCombat = { attackerId: pTnk.uid, defenderId: eTnk.uid, tx: eTnk.x, ty: eTnk.y };
          loop.confirmCombat();
          await waitMs(180);
          // Switch to APC in SquadCam
          pApc.ap = 6; pApc.acted = false;
          s.selectedUnitId = pApc.uid;
          loop.enterSquadCam(pApc.uid, { silent: true });
          await waitMs(200);
          // Exit SquadCam smoothly and zoom wheel mid-exit -> verify NO snap-back after exit finishes!
          loop.exitSquadCam(false);
          await waitMs(90);
          r.zoomBy(1.1);
          r.zoomBy(1.1);
          r.zoomBy(1.1);
          const wantedAfterExitZoom = cam.userCameraDistance;
          await waitMs(340);
          await raf();
          const finalDistAfterExit = cam.goalDistance;
          if (Math.abs(finalDistAfterExit - wantedAfterExitZoom) > 1.2) {
            zoomGlitches.push({
              turn: 3,
              reason: 'zoom_snapback_after_squadcam_exit',
              wantedAfterExitZoom,
              finalDistAfterExit
            });
          }
          turnSummary.actions.push('tnk_fire', 'apc_switch', 'mid_exit_zoom_preserved');
        }
      } else if (tNum === 4) {
        // Turn 4: FPV strike + MANPADS (ПЗРК) ascending shot vs aerial `hel`
        if (pFpv.alive && eTnk.alive) {
          pFpv.ap = 6; pFpv.acted = false;
          s.selectedUnitId = pFpv.uid;
          loop.enterSquadCam(pFpv.uid, { silent: true });
          await waitMs(200);
          loop.exitSquadCam(true);
        }
        if (pAtg.alive && eHel.alive) {
          pAtg.ap = 6; pAtg.acted = false;
          eHel.x = pAtg.x; eHel.y = Math.max(1, pAtg.y - 2);
          s.grid[pAtg.y - 1][pAtg.x].type = 'road';
          s.grid[eHel.y][eHel.x].type = 'road';
          revealAround(eHel.x, eHel.y);
          s.selectedUnitId = pAtg.uid;
          loop.enterSquadCam(pAtg.uid, { silent: true });
          await waitMs(220);
          // confirmCombat reads defenderId, particularly for air targets over ground units.
          s.pendingCombat = { attackerId: pAtg.uid, defenderId: eHel.uid, tx: eHel.x, ty: eHel.y };
          await loop.confirmCombat();
          await raf();
          const actStats = r3d.getActionTimingStats();
          manpadsAscendingOk = Boolean(actStats?.lastAscending);
          await waitMs(280);
          loop.exitSquadCam(false);
          await waitMs(350);
          turnSummary.actions.push('fpv_visit', 'manpads_vs_hel');
        }
      } else if (tNum === 5) {
        // Turn 5 (CRITICAL): Active squad DIES inside SquadCam -> verify smooth camera exit, 0 sticky vignette/dock/audio!
        if (pAss2.alive) {
          s.selectedUnitId = pAss2.uid;
          loop.enterSquadCam(pAss2.uid, { silent: true });
          await waitMs(280);
          const wasVigActiveBefore = document.getElementById('squad-cam-vignette')?.classList?.contains('is-active');
          // Lethal incoming enemy strike destroys pAss2 while SquadCam is focused on it!
          r3d.spawnIncomingFireFx3D(s, eInf.x, eInf.y, pAss2.x, pAss2.y, { heavy: true });
          pAss2.hp = 0;
          pAss2.alive = false;
          r.spawnCombatEvents([{ type: 'damage', unitId: pAss2.uid, x: pAss2.x, y: pAss2.y, damage: 150, killed: true }], s.lang);
          // Let smooth 300ms exit transition play out
          await waitMs(480);
          for (let f = 0; f < 4; f++) await raf();
          const vigEl = document.getElementById('squad-cam-vignette');
          const vigSticky = Boolean(
            vigEl && (vigEl.classList.contains('is-active') || vigEl.classList.contains('is-labyrinth') || vigEl.classList.contains('is-diving'))
          );
          const dockEl = document.getElementById('assault-weapon-dock');
          const dockSticky = Boolean(dockEl && !dockEl.classList.contains('hidden'));
          const audioSt = loop.getSquadCamAudioState?.();
          deathTransition = {
            wasVigActiveBefore: Boolean(wasVigActiveBefore),
            squadCamActiveAfter: Boolean(loop.isSquadCamActive()),
            squadCamEngagedAfter: Boolean(r3d.isSquadCamEngaged?.()),
            uiStateSquadCamAfter: Boolean(loop.uiState.squadCamActive),
            vigSticky,
            dockSticky,
            labyrinthAudioSticky: Boolean(audioSt?.labyrinthActive || audioSt?.filterActive),
            cameraFiniteAfterDeath: checkCameraFinite()
          };
          turnSummary.actions.push('active_squad_death_in_squadcam');
        }
      } else if (tNum === 6) {
        // Turn 6: Assault Grenade + RPG back-to-back in SquadCam + static anchor check
        if (pAss.alive) {
          pAss.ap = 6; pAss.acted = false;
          s.selectedUnitId = pAss.uid;
          loop.enterSquadCam(pAss.uid, { silent: true });
          await waitMs(250);
          const sc0 = r3d._squadCam?.anchor ? [...r3d._squadCam.anchor] : null;
          eInf.alive = true; eInf.hp = 280; eInf.x = pAss.x; eInf.y = Math.max(1, pAss.y - 2);
          s.grid[pAss.y - 1][pAss.x].type = 'road';
          s.grid[eInf.y][eInf.x].type = 'road';
          revealAround(eInf.x, eInf.y);
          loop.setAssaultWeaponMode('grenade', { silent: true });
          s.pendingCombat = { attackerId: pAss.uid, defenderId: eInf.uid, tx: eInf.x, ty: eInf.y };
          loop.confirmCombat();
          await waitMs(280);
          const sc1 = r3d._squadCam?.anchor ? [...r3d._squadCam.anchor] : null;
          if (sc0 && sc1) {
            const d = Math.hypot(sc1[0] - sc0[0], sc1[1] - sc0[1], sc1[2] - sc0[2]);
            if (d > 0.002) cameraDrifts.push({ turn: 6, drift: d });
          }
          loop.exitSquadCam(false);
          await waitMs(350);
          turnSummary.actions.push('ass_grenade_static_anchor');
        }
      } else if (tNum === 7) {
        // Turn 7: Rapid SquadCam enter -> switch -> exit + wheel zoom stability
        const aliveP = s.units.filter((u) => u && u.alive && u.team === 'player');
        if (aliveP.length >= 2) {
          s.selectedUnitId = aliveP[0].uid;
          loop.enterSquadCam(aliveP[0].uid, { silent: true });
          await waitMs(180);
          s.selectedUnitId = aliveP[1].uid;
          loop.enterSquadCam(aliveP[1].uid, { silent: true });
          await waitMs(180);
          loop.exitSquadCam(false);
          await waitMs(360);
          if (!checkCameraFinite()) cameraDrifts.push({ turn: 7, reason: 'non_finite_cam' });
          turnSummary.actions.push('rapid_squad_switch_exit');
        }
      } else if (tNum === 8) {
        // Turn 8: RPG strike + final camera/HUD/raycast sweep
        if (pAss.alive && eTnk.alive) {
          pAss.ap = 6; pAss.acted = false;
          eTnk.x = pAss.x; eTnk.y = Math.max(1, pAss.y - 2);
          s.grid[pAss.y - 1][pAss.x].type = 'road';
          s.grid[eTnk.y][eTnk.x].type = 'road';
          revealAround(eTnk.x, eTnk.y);
          s.selectedUnitId = pAss.uid;
          loop.enterSquadCam(pAss.uid, { silent: true });
          await waitMs(240);
          loop.setAssaultWeaponMode('rpg', { silent: true });
          s.pendingCombat = { attackerId: pAss.uid, defenderId: eTnk.uid, tx: eTnk.x, ty: eTnk.y };
          loop.confirmCombat();
          await waitMs(260);
          loop.exitSquadCam(false);
          await waitMs(350);
          turnSummary.actions.push('ass_rpg_final');
        }
      }

      // Per-turn raycast & toast check
      if (!samplePickCenter()) {
        pickMisses.push({ turn: tNum, phase: 'player_turn' });
      }
      const visToasts = countVisibleToasts();
      if (visToasts > 2) {
        stickyToasts.push({ turn: tNum, visToasts });
      }

      // Execute full AI turn and verify turn increment & non-hang
      const endRes = await runEndTurnAndVerify(tNum);
      if (!endRes.cameraFinite) {
        cameraDrifts.push({ turn: tNum, reason: 'non_finite_after_ai_turn' });
      }
      turnSummary.endRes = endRes;
      turnLogs.push(turnSummary);
    }

    // Final turn 8 performance & leak telemetry
    await waitMs(300);
    const turn8RenderMs = await measureRenderAvgMs(8);
    const turn8HeapMb = performance.memory ? Number((performance.memory.usedJSHeapSize / (1024 * 1024)).toFixed(2)) : null;
    const vfxStats = r3d.vfx?.getDenseCombatStats?.() || {};
    const vboSubDataReady = Boolean(r3d.vfx?.getPerfStats?.()?.vboSubDataReady ?? true);
    const idleArrows = r3d._orderRings?.filter?.((x) => x && x.kind === 'arrow')?.length || 0;

    return {
      turnsCompleted: turnLogs.length,
      finalTurn: s.turn,
      skippedTurns,
      aiHangs,
      overwatchTriggeredOk,
      manpadsAscendingOk,
      smokeUsedOk,
      deathTransition,
      zoomGlitches,
      cameraDrifts,
      pickMisses,
      stickyToasts,
      perfDelta: {
        turn1RenderMs,
        turn8RenderMs,
        turn1HeapMb,
        turn8HeapMb,
        particleCount: vfxStats.particleCount ?? 0,
        smokeCount: vfxStats.smokeCount ?? 0,
        fx3dCount: r3d._fx3d.length
      },
      vboSubDataReady,
      idleArrows,
      turnLogs
    };
  });

  const failures = [];
  const check = (cond, msg) => { if (!cond) failures.push(msg); };

  check(report.turnsCompleted >= 6, `turnsCompleted=${report.turnsCompleted} < 6`);
  check(report.skippedTurns === 0, `skippedTurns=${report.skippedTurns}`);
  check(report.aiHangs === 0, `aiHangs=${report.aiHangs}`);
  check(report.overwatchTriggeredOk, 'Overwatch arm failed');
  check(report.smokeUsedOk, 'Smoke cloud spawn failed');
  check(report.manpadsAscendingOk, 'MANPADS ascending launch failed');
  check(report.deathTransition && !report.deathTransition.squadCamActiveAfter && !report.deathTransition.squadCamEngagedAfter, `deathTransition camera stuck: ${JSON.stringify(report.deathTransition)}`);
  check(report.deathTransition && !report.deathTransition.uiStateSquadCamAfter, `deathTransition uiState.squadCamActive stuck true`);
  check(report.deathTransition && !report.deathTransition.vigSticky, `deathTransition sticky vignette!`);
  check(report.deathTransition && !report.deathTransition.dockSticky, `deathTransition sticky weapon dock!`);
  check(report.deathTransition && !report.deathTransition.labyrinthAudioSticky, `deathTransition sticky labyrinth audio!`);
  check(report.deathTransition && report.deathTransition.cameraFiniteAfterDeath, `deathTransition non-finite camera!`);
  check(report.zoomGlitches.length === 0, `zoomGlitches: ${JSON.stringify(report.zoomGlitches)}`);
  check(report.cameraDrifts.length === 0, `cameraDrifts: ${JSON.stringify(report.cameraDrifts)}`);
  check(report.pickMisses.length === 0, `pickMisses: ${JSON.stringify(report.pickMisses)}`);
  check(report.stickyToasts.length === 0, `stickyToasts: ${JSON.stringify(report.stickyToasts)}`);
  check(report.perfDelta.particleCount <= 760 && report.perfDelta.smokeCount <= 96 && report.perfDelta.fx3dCount <= 36, `particle/fx leak: ${JSON.stringify(report.perfDelta)}`);
  check(report.perfDelta.turn8RenderMs <= 14, `turn8RenderMs=${report.perfDelta.turn8RenderMs} > 14ms`);
  check(cdnHits === 0, `cdnHits=${cdnHits}`);
  check(report.idleArrows === 0, `idleArrows=${report.idleArrows}`);
  check(report.vboSubDataReady === true, 'vboSubDataReady !== true');
  check(pageErrors.length === 0, `pageErrors: ${pageErrors.join(' | ')}`);
  check(consoleErrors.length === 0, `consoleErrors: ${consoleErrors.join(' | ')}`);

  console.log(JSON.stringify({
    ok: failures.length === 0,
    cdnHits,
    pageErrorsCount: pageErrors.length,
    consoleErrorsCount: consoleErrors.length,
    ...report,
    failures
  }, null, 2));

  if (failures.length > 0) {
    process.exitCode = 1;
  }
} finally {
  await browser.close();
  server.close();
}
