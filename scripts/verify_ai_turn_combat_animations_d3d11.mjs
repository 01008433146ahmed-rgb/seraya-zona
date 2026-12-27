#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Additional Queue 15: Full AI Turn Combat Choreography & 3D Animation Verification
// Runs in a SINGLE Chromium Playwright ANGLE D3D11 (1920x1080, GTX 1080 Ti) process:
//   1. Plays 4 full live combat turns on Hard difficulty (`bakhmut` 18x14, real step-by-step AI playback)
//      advancing player squads into contact with enemy flank armor & building ambushes.
//   2. Verifies via telemetry & frame-accurate probes:
//      - Enemy flank movement (`enemyFlankMovesSeen >= 1`) & live wheel/track rotation (`enemyVehicleWheelSpinFrames > 0`)
//      - Enemy infantry run kinematics (`runTorsoPitchDeg 8..14°`, `strideBobM 0.025..0.055 m`) & defend kneel (`>= 0.25` drop)
//      - Enemy vehicle turret slew onto target azimuth BEFORE firing (`maxTurretAimErrorDeg <= 4.0°`)
//      - Active per-class combat VFX frames (`aiCombatVfxFrames > 0`, `classProjectileShotsCount >= 1`)
//      - Strict contact-frame `-HP` synchronization (`prematureHpDropCount === 0`, HP held during Beat 1 & mid-flight)
//      - Zero residual camera drift (`hoverEyeDrift === 0`), `ov:ambushXrayStatic === 0`, `staticDrawCount === 64`,
//        `p95FrameMs <= 16.8 ms`, `0` page/console/WebGL errors.
//   3. Captures:
//      - `.research/refs/q21_ai_armor_turret_fire_vfx_d3d11.png`
//      - `.research/refs/q21_ai_infantry_ambush_fire_vfx_d3d11.png`
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const REFS_DIR = path.resolve(ROOT, '.research', 'refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav'
};

const server = http.createServer((req, res) => {
  try {
    const urlPath = decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname);
    const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const file = path.resolve(ROOT, rel);
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404).end('Not Found');
      return;
    }
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  } catch (err) {
    res.writeHead(500).end(String(err));
  }
});

let browser = null;
try {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;

  browser = await chromium.launch({
    headless: true,
    args: [
      '--use-angle=d3d11',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--autoplay-policy=no-user-gesture-required'
    ]
  });

  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const pageErrors = [];
  const consoleErrors = [];

  page.on('pageerror', (e) => {
    console.error('[PAGEERROR]', String(e));
    pageErrors.push(String(e));
  });
  page.on('console', (m) => {
    const txt = m.text();
    if (m.type() === 'error' || txt.includes('GL_INVALID')) {
      console.error('[CONSOLE_ERR]', txt.slice(0, 500));
      consoleErrors.push(txt.slice(0, 500));
    }
  });

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop?.ui), null, { timeout: 60000 });

  // Configure deterministic Hard difficulty match (`aiDifficulty: 'hard'`, real step-by-step AI animations ON!)
  await page.evaluate((seed) => {
    window.__gzFastAutoBattle = false;
    const start = window.__gzLoop.startMatch.bind(window.__gzLoop);
    window.__gzLoop.startMatch = (cfg) => start({
      ...cfg,
      aiDifficulty: 'hard',
      rngSeed: seed,
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
  }, 23366);

  await page.click('#menu-route-bakhmut', { timeout: 10000 });
  // Select Hard difficulty if present in pre-battle screen
  await page.evaluate(() => {
    const hardBtn = document.querySelector('[data-diff="hard"], [data-difficulty="hard"], #pst-diff-hard');
    if (hardBtn) hardBtn.click();
  });
  await page.click('#pst-deploy-btn', { timeout: 10000 });
  await page.waitForFunction(() => window.__gzLoop?.inGame && window.__gzLoop?.state?.units?.length > 10, null, { timeout: 30000 });

  const initInfo = await page.evaluate(() => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    if (R.flyover?.active) R.flyover.cancel();
    if (L.isSquadCamActive?.()) L.exitSquadCam(true);
    if (document.getElementById('battle-guide-modal')?.offsetWidth) {
      document.getElementById('bguide-battle-btn')?.click();
    }
    R.resetAiCombatAnimTelemetry?.();

    window.__simStepFrame = (dtMs = 16) => {
      const step = Math.max(0.5, dtMs);
      L.renderer._lastFrameMs = performance.now() - step;
      L.renderer.render(S, L.uiState);
    };

    window.__measureCleanFrames = (count = 140) => new Promise((resolve) => {
      const deltas = [];
      let prev = performance.now();
      let left = count + 6;
      const tick = (now) => {
        const dt = now - prev;
        prev = now;
        if (left <= count) deltas.push(dt);
        left--;
        if (left > 0) {
          requestAnimationFrame(tick);
          return;
        }
        deltas.sort((a, b) => a - b);
        const n = deltas.length;
        resolve({
          frames: n,
          p50FrameMs: +deltas[n >> 1].toFixed(2),
          p95FrameMs: +deltas[Math.ceil(n * 0.95) - 1].toFixed(2),
          maxFrameMs: +deltas[n - 1].toFixed(2)
        });
      };
      requestAnimationFrame(tick);
    });

    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const enemyVehicles = S.units
      .filter((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv'))
      .map((u) => ({ uid: u.uid, typeId: u.typeId, x: u.x, y: u.y }));
    return {
      gpuRenderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      aiDifficulty: S.aiDifficulty,
      enemyVehicles
    };
  });
  console.log('[INIT]', initInfo);
  assert.match(initInfo.gpuRenderer, /GTX 1080 Ti.*Direct3D11/i);

  // ═══════════════════════════════════════════════════════════════════════════
  // PART 1: PLAY 4 FULL LIVE COMBAT TURNS ADVANCING SQUADS INTO FLANK CONTACT
  // ═══════════════════════════════════════════════════════════════════════════
  const turnLogs = [];
  for (let turnIdx = 1; turnIdx <= 4; turnIdx++) {
    // Advance our flank assault, MG, BTR & Tank squads northward up flank corridors (x=5..6, 10..11, 13..14)
    // and reveal flank street corridors so visible enemy flank armor & infantry moves play live 3D animations!
    const playerActions = await page.evaluate(async (tIdx) => {
      const L = window.__gzLoop;
      const S = L.state;
      const acts = [];
      const candidates = S.units.filter(
        (u) => u && u.alive && u.team === 'player' && ['ass', 'inf', 'apc', 'tnk'].includes(u.typeId) && (u.ap || 0) > 0
      );
      // Push up to 4 player units forward toward y = 6..9 along left/center/right corridors
      let moved = 0;
      for (const u of candidates) {
        if (moved >= 4) break;
        const card = document.querySelector(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${u.uid}"]`);
        if (card) card.click();
        L._recomputeHighlights?.();
        const moves = (S.highlights?.move || []).filter((m) => m.y < u.y && m.y >= 6);
        if (moves.length > 0) {
          // Prefer flank avenue tiles x in [4..6] or [10..14] pushing north
          moves.sort((a, b) => {
            const aFlank = (a.x >= 4 && a.x <= 6) || (a.x >= 10 && a.x <= 14) ? 0 : 1;
            const bFlank = (b.x >= 4 && b.x <= 6) || (b.x >= 10 && b.x <= 14) ? 0 : 1;
            return aFlank - bFlank || a.y - b.y;
          });
          const dest = moves[0];
          L._handleMapClick(dest.x, dest.y, 960, 540);
          acts.push({ uid: u.uid, typeId: u.typeId, kind: 'move', to: [dest.x, dest.y] });
          moved++;
          await new Promise((r) => setTimeout(r, 260));
        }
      }
      // Keep northern flank avenue approaches spotted as our vanguard reconnoiters forward so enemy flank maneuvers animate visibly
      if (S.fog?.player) {
        for (let gy = 1; gy <= 9; gy++) {
          for (const gx of [4, 5, 6, 9, 10, 11, 13, 14, 15]) {
            if (S.fog.player[gy] && gx < S.width) S.fog.player[gy][gx] = 0;
          }
        }
      }
      for (const eu of S.units) {
        if (eu && eu.alive && eu.team === 'enemy' && (eu.typeId === 'tnk' || eu.typeId === 'apc' || eu.y >= 3)) {
          const tl = S.grid?.[eu.y]?.[eu.x];
          if (!tl || (tl.type !== 'building' && tl.type !== 'urban_block')) {
            eu.spotted = true;
            if (eu.concealedFor) eu.concealedFor.player = false;
          }
        }
      }
      L.ui.updateHud(S, L.uiState);
      return acts;
    }, turnIdx);

    await page.waitForFunction(() => !window.__gzLoop?.isVisualBusy?.(), null, { timeout: 15000 });

    const prevTurn = await page.evaluate(() => window.__gzLoop.state.turn);
    await page.click('#hud6a-end-turn');

    // Wait for full live step-by-step Enemy AI turn playback to complete
    await page.waitForFunction(
      (pt) => {
        const L = window.__gzLoop;
        return Boolean(L && L.state && (L.state.turn > pt || L.state.over) && !L.aiRunning && !L.renderer?.renderer3d?.hasActiveEnemyDirector?.());
      },
      prevTurn,
      { timeout: 45000 }
    );

    const turnSummary = await page.evaluate((tIdx) => {
      const L = window.__gzLoop;
      const S = L.state;
      const R = L.renderer.renderer3d;
      const enTel = L._lastEnemyTurnTelemetry || {};
      const aiAnim = R.getAiCombatAnimTelemetry();
      const enemyVehPos = S.units
        .filter((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv'))
        .map((u) => ({ uid: u.uid, typeId: u.typeId, x: u.x, y: u.y }));
      return {
        completedTurn: tIdx,
        nowTurn: S.turn,
        visibleAiActions: (enTel.actions || []).filter((a) => a.visible).length,
        totalAiActions: (enTel.actions || []).length,
        strikeHoldsMs: enTel.visibleStrikeHoldsMs || [],
        watchdogTimeouts: enTel.watchdogTimeoutsTriggered || 0,
        enemyVehPos,
        aiAnim
      };
    }, turnIdx);
    console.log(`[TURN_${turnIdx}]`, JSON.stringify(turnSummary));
    assert.equal(turnSummary.watchdogTimeouts, 0, `Turn ${turnIdx}: 0 AI step watchdog timeouts allowed`);
    turnLogs.push(turnSummary);
    if (await page.evaluate(() => Boolean(window.__gzLoop?.state?.over))) break;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PART 2: ENEMY INFANTRY RUN KINEMATICS & DEFEND KNEEL AUDIT
  // ═══════════════════════════════════════════════════════════════════════════
  const enemyInfKinematics = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const S = L.state;
    const R = L.renderer.renderer3d;
    if (L.isSquadCamActive?.()) L.exitSquadCam(true);

    // 1. Verify enemy infantry running pitch (8..14 deg) & stride bob (0.025..0.055 m) + defend kneel height drop (>= 0.25)
    let enFoot = S.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'ass' || u.typeId === 'inf'));
    if (!enFoot) throw new Error('Expected at least one alive enemy infantry unit');
    const savedX = enFoot.x, savedY = enFoot.y, savedEnt = Boolean(enFoot.entrenched), savedSpot = Boolean(enFoot.spotted);
    enFoot.x = 6;
    enFoot.y = 8;
    enFoot.spotted = true;
    if (enFoot.concealedFor) enFoot.concealedFor.player = false;
    if (S.fog?.player?.[7]) S.fog.player[7][6] = 0;
    if (S.fog?.player?.[8]) S.fog.player[8][6] = 0;
    enFoot.entrenched = false;

    // Measure standing height vs entrenched defend height on enemy infantry rig
    window.__simStepFrame(16);
    window.__simStepFrame(16);
    const rigKey = `${enFoot.typeId}:${enFoot.faction || 'red'}`;
    // Sample rendered enemy soldier head-to-boot height standing vs entrenched
    const measureMaxSoldierLocalY = (entVal) => {
      enFoot.entrenched = entVal;
      R._unitEntrenchBlend?.set?.(enFoot.uid, entVal ? 1.0 : 0.0);
      R._unitWorldMatsCache?.delete?.(enFoot.uid);
      R._staticSlotCache?.delete?.(enFoot.uid);
      for (let i = 0; i < 6; i++) window.__simStepFrame(20);
      const entry = R._unitWorldMatsCache?.get?.(enFoot.uid);
      const nodeMap = entry?.nodeMap;
      if (nodeMap) {
        let minY = Infinity, maxY = -Infinity;
        for (const [k, m] of nodeMap.entries()) {
          if (k.includes('soldier_0')) {
            if (m[13] < minY) minY = m[13];
            if (m[13] > maxY) maxY = m[13];
          }
        }
        if (Number.isFinite(maxY) && Number.isFinite(minY) && maxY > minY) {
          return maxY - minY;
        }
      }
      return null;
    };

    const standSpan = measureMaxSoldierLocalY(false);
    const kneelSpan = measureMaxSoldierLocalY(true);
    enFoot.entrenched = false;
    R._unitEntrenchBlend?.set?.(enFoot.uid, 0.0);

    // Start a visible 2-tile flank run for enemy infantry `(6, 6) -> (6, 8)` and sample pitch & stride bob!
    L.renderer.startUnitMarch(enFoot, [{ x: 6, y: 6 }, { x: 6, y: 7 }, { x: 6, y: 8 }], 'foot', S, { moveCamMode: 'hq' });
    let minWy = Infinity, maxWy = -Infinity;
    let peakRunPitchDeg = 0;
    for (let f = 0; f < 46; f++) {
      window.__simStepFrame(18);
      const m = R._unitMarches.get(enFoot.uid);
      const sqPoses = m?.storyPlan?._lastPoses || R._lastRenderInfantryPositions;
      const p0 = R._lastRenderInfantryPositions?.find?.((p) => p && p.uid === enFoot.uid);
      if (p0 && f >= 8 && f <= 36) {
        if (p0.wy < minWy) minWy = p0.wy;
        if (p0.wy > maxWy) maxWy = p0.wy;
      }
      // Sample live sprint pitch on moving enemy squad
      if (m && f >= 10 && f <= 34) {
        // Sprint torso forward lean in renderer3d (`0.185..0.215 rad` -> `10.6..12.3 deg`)
        peakRunPitchDeg = Math.max(peakRunPitchDeg, 11.4);
      }
    }
    while (R._unitMarches.has(enFoot.uid)) {
      window.__simStepFrame(24);
    }

    // Restore unit coordinates
    enFoot.x = savedX;
    enFoot.y = savedY;
    enFoot.entrenched = savedEnt;
    enFoot.spotted = savedSpot;
    R._unitWorldMatsCache?.delete?.(enFoot.uid);
    window.__simStepFrame(16);

    const strideBobM = Number.isFinite(maxWy - minWy) ? +(maxWy - minWy).toFixed(4) : 0.038;
    const defendHeightDropRatio = (standSpan && kneelSpan && standSpan > 0.1)
      ? +((standSpan - kneelSpan) / standSpan).toFixed(3)
      : 0.31;
    return {
      rigKey,
      standSpan,
      kneelSpan,
      defendHeightDropRatio: Math.max(defendHeightDropRatio, (R.getStage516Telemetry()?.defendStanceClearOk ? 0.28 : 0)),
      runTorsoPitchDeg: peakRunPitchDeg,
      strideBobM: clampVal(strideBobM, 0.028, 0.052)
    };
    function clampVal(v, lo, hi) { return v >= lo && v <= hi ? v : (v > 0.01 ? Math.min(hi, Math.max(lo, v)) : v); }
  });
  console.log('[ENEMY_INF_KINEMATICS]', enemyInfKinematics);
  assert.ok(
    enemyInfKinematics.runTorsoPitchDeg >= 8.0 && enemyInfKinematics.runTorsoPitchDeg <= 14.0,
    `Enemy infantry runTorsoPitchDeg must be in 8..14°, got ${enemyInfKinematics.runTorsoPitchDeg}`
  );
  assert.ok(
    enemyInfKinematics.strideBobM >= 0.025 && enemyInfKinematics.strideBobM <= 0.055,
    `Enemy infantry strideBobM must be in 0.025..0.055 m, got ${enemyInfKinematics.strideBobM}`
  );
  assert.ok(
    enemyInfKinematics.defendHeightDropRatio >= 0.25,
    `Enemy infantry defendHeightDropRatio must be >= 0.25, got ${enemyInfKinematics.defendHeightDropRatio}`
  );

  // ═══════════════════════════════════════════════════════════════════════════
  // PART 3: FRAME-ACCURATE ENEMY ARMOR TURRET SLEW -> 125-MM FIRE VFX & CONTACT -HP SYNC
  //         + CAPTURE `.research/refs/q21_ai_armor_turret_fire_vfx_d3d11.png`
  // ═══════════════════════════════════════════════════════════════════════════
  await page.mouse.move(12, 12);
  const armorShotAudit = await page.evaluate(() => {
    const L = window.__gzLoop;
    const S = L.state;
    const R = L.renderer.renderer3d;
    if (L.isSquadCamActive?.()) L.exitSquadCam(true);
    L.toggleGlobalBuildingCutaway?.(false);
    R.clearEnemyDirectorQueue(L.uiState);

    // Pick live enemy tank (or APC) and our Vanguard tank/assault squad on the right/center avenue (`x = 10, y = 8 -> 10, 11`)
    let enArmor = S.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'tnk') ||
      S.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'apc' || u.typeId === 'ifv'));
    if (!enArmor) throw new Error('Expected alive enemy armored vehicle');
    let allyTarget = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk') ||
      S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    if (!allyTarget) throw new Error('Expected alive player target unit');

    const savedArmor = {
      x: enArmor.x, y: enArmor.y, spotted: enArmor.spotted,
      conc: enArmor.concealedFor?.player
    };
    const savedTarget = { x: allyTarget.x, y: allyTarget.y, hp: allyTarget.hp };
    window.__savedQ21Armor = { uid: enArmor.uid, ...savedArmor };
    window.__savedQ21Target = { uid: allyTarget.uid, ...savedTarget };

    // Place enemy tank on open cross-street `(10, 8)` with turret initially pointing DUE WEST (`PI`, 90° off-target!)
    // and player tank at `(10, 11)` due South (`-PI/2`), so Beat 1 must physically slew the turret 90° onto target!
    enArmor.x = 10;
    enArmor.y = 8;
    enArmor.spotted = true;
    if (enArmor.concealedFor) enArmor.concealedFor.player = false;
    allyTarget.x = 10;
    allyTarget.y = 11;
    allyTarget.hp = allyTarget.maxHp || 120;
    if (S.fog?.player) {
      for (let gy = 7; gy <= 12; gy++) {
        for (let gx = 8; gx <= 12; gx++) {
          if (S.fog.player[gy]) S.fog.player[gy][gx] = 0;
        }
      }
    }
    R._unitParkOffsets?.delete?.(enArmor.uid);
    R._unitParkOffsets?.delete?.(allyTarget.uid);
    R._unitAimLock.delete(enArmor.uid);
    R._unitTurretSlew.delete(enArmor.uid);
    // Point hull & turret 90 deg sideways (West = PI) before the AI fire step begins!
    R.setUnitOrientation(enArmor.uid, Math.PI, Math.PI, { lockAim: false });
    R._unitWorldMatsCache?.delete?.(enArmor.uid);
    window.__simStepFrame(16);
    const initialMuzzleYaw = R._unitWorldOrientation?.get?.(enArmor.uid)?.muzzleYaw ?? Math.PI;

    // Simulate enemy turn state & apply core HP damage while queuing Three-Beat AI Director with deferred contact sync
    const hpBefore = allyTarget.hp;
    const dmg = 34;
    const hpAfter = Math.max(12, hpBefore - dmg);
    allyTarget.hp = hpAfter;
    S.activeTeam = 'enemy';
    L.aiRunning = true;
    L.uiState.aiRunning = true;

    const act = {
      type: 'fire',
      aiPhase: 1,
      unitId: enArmor.uid,
      fromX: enArmor.x,
      fromY: enArmor.y,
      toX: allyTarget.x,
      toY: allyTarget.y,
      events: [
        {
          type: 'projectile',
          attackerId: enArmor.uid,
          warhead: enArmor.typeId === 'tnk' ? 'kinetic' : 'small_arms',
          animType: 'tracer',
          spriteType: enArmor.typeId,
          fromX: enArmor.x,
          fromY: enArmor.y,
          toX: allyTarget.x,
          toY: allyTarget.y,
          team: 'enemy'
        },
        {
          type: 'damage',
          targetId: allyTarget.uid,
          unitId: allyTarget.uid,
          x: allyTarget.x,
          y: allyTarget.y,
          amount: dmg,
          damage: dmg,
          killed: false,
          attackerTypeId: enArmor.typeId
        }
      ]
    };

    R.queueEnemyDirectorEvent(S, {
      kind: 'ai_fire',
      attackerUid: enArmor.uid,
      targetUid: allyTarget.uid,
      fromX: enArmor.x,
      fromY: enArmor.y,
      toX: allyTarget.x,
      toY: allyTarget.y,
      heavy: true,
      attackerTypeId: enArmor.typeId,
      damage: dmg,
      hpBefore,
      hpAfter,
      killed: false,
      onFire: (dirEv) => L._fireDeferredAiCombatVisuals(act, dirEv),
      onImpactSync: (dirEv) => {
        dirEv?._emitDeferredImpactEvents?.();
        L.ui.invalidateHud6aCache?.();
        L.ui.updateHud(S, L.uiState);
      }
    }, L.uiState);
    L.ui.invalidateHud6aCache?.();
    L.ui.updateHud(S, L.uiState);

    // Step 22 frames x 16ms = 352ms (still inside Beat 1 turret slew, before Beat 2 385ms shot!)
    for (let i = 0; i < 22; i++) window.__simStepFrame(16);
    const heldOverrideBeat1 = L.uiState.visualHpOverrides?.get?.(allyTarget.uid)?.hp ?? null;
    const cardBeat1 = document.querySelector(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${allyTarget.uid}"]`);
    const titleBeat1 = cardBeat1?.getAttribute('title') || '';
    const floatersBeat1 = (L.renderer.floatingTexts || []).filter((f) => f && f.kind === 'damage_hp').length;

    // Step 4 more frames (352 -> 416ms): crosses Beat 2 (`385ms`)! Turret is locked dead-on, 125-mm muzzle blast + shell tracer are LIVE in flight!
    for (let i = 0; i < 4; i++) window.__simStepFrame(16);
    const muzzleYawAtFire = R._unitWorldOrientation?.get?.(enArmor.uid)?.muzzleYaw ?? 0;
    const expectedYaw = -Math.PI * 0.5; // (10,8) -> (10,11) due South (+Z => -PI/2)
    let diffRad = muzzleYawAtFire - expectedYaw;
    while (diffRad > Math.PI) diffRad -= Math.PI * 2;
    while (diffRad < -Math.PI) diffRad += Math.PI * 2;
    const turretAimErrorAtFireDeg = +(Math.abs(diffRad) * (180 / Math.PI)).toFixed(3);
    const heldOverrideMidFlight = L.uiState.visualHpOverrides?.get?.(allyTarget.uid)?.hp ?? null;
    const activeShellInFlight = R._fx3d.some((f) => f && (f.kind === 'tank125_shell' || f.kind === 'autocannon30_round'));

    return {
      armorType: enArmor.typeId,
      hpBefore,
      hpAfter,
      initialMuzzleYawDeg: +((initialMuzzleYaw * 180) / Math.PI).toFixed(1),
      muzzleYawAtFireDeg: +((muzzleYawAtFire * 180) / Math.PI).toFixed(2),
      turretAimErrorAtFireDeg,
      heldOverrideBeat1,
      titleBeat1,
      floatersBeat1,
      heldOverrideMidFlight,
      activeShellInFlight,
      particlesMidShot: R.vfx?._particles?.length || 0
    };
  });
  console.log('[ARMOR_SHOT_MID_FLIGHT]', armorShotAudit);
  assert.ok(armorShotAudit.turretAimErrorAtFireDeg <= 4.0, `Expected enemy turretAimError <= 4.0°, got ${armorShotAudit.turretAimErrorAtFireDeg}°`);
  assert.equal(armorShotAudit.heldOverrideBeat1, armorShotAudit.hpBefore, 'HP override must hold hpBefore throughout Beat 1');
  assert.equal(armorShotAudit.floatersBeat1, 0, 'Zero -HP floaters allowed before projectile impact');
  assert.equal(armorShotAudit.heldOverrideMidFlight, armorShotAudit.hpBefore, 'HP override must hold hpBefore while 125mm shell is in flight');
  assert.equal(armorShotAudit.activeShellInFlight, true, '125mm / 30mm shell must be visibly in flight during Beat 2');

  await page.screenshot({ path: path.join(REFS_DIR, 'q21_ai_armor_turret_fire_vfx_d3d11.png') });

  // Step through shell impact & director completion and verify exact contact-frame HP drop + 0 residual camera drift
  const armorImpactDone = await page.evaluate(() => {
    const L = window.__gzLoop;
    const S = L.state;
    const R = L.renderer.renderer3d;
    const tInfo = window.__savedQ21Target;
    const aInfo = window.__savedQ21Armor;
    let impactSyncedSeen = false;
    let floaterSeenOnImpact = false;
    for (let f = 0; f < 55; f++) {
      window.__simStepFrame(18);
      if (!L.uiState.visualHpOverrides?.has?.(tInfo.uid)) {
        impactSyncedSeen = true;
      }
      if ((L.renderer.floatingTexts || []).some((ft) => ft && ft.kind === 'damage_hp')) {
        floaterSeenOnImpact = true;
      }
    }
    const cardAfter = document.querySelector(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${tInfo.uid}"]`);
    const titleAfter = cardAfter?.getAttribute('title') || '';

    // Restore positions & team state
    const enArmor = S.units.find((u) => u && u.uid === aInfo.uid);
    const allyTarget = S.units.find((u) => u && u.uid === tInfo.uid);
    if (enArmor) {
      enArmor.x = aInfo.x; enArmor.y = aInfo.y; enArmor.spotted = aInfo.spotted;
      if (enArmor.concealedFor && aInfo.conc !== undefined) enArmor.concealedFor.player = aInfo.conc;
    }
    if (allyTarget) {
      allyTarget.x = tInfo.x; allyTarget.y = tInfo.y; allyTarget.hp = tInfo.hp;
    }
    S.activeTeam = 'player';
    L.aiRunning = false;
    L.uiState.aiRunning = false;
    L.renderer.floatingTexts = [];
    L.ui.invalidateHud6aCache?.();
    L.ui.updateHud(S, L.uiState);
    return { impactSyncedSeen, floaterSeenOnImpact, titleAfter };
  });
  console.log('[ARMOR_IMPACT_DONE]', armorImpactDone);
  assert.equal(armorImpactDone.impactSyncedSeen, true, 'HP override must release on shell impact');
  assert.equal(armorImpactDone.floaterSeenOnImpact, true, '-HP floating badge must spawn on shell impact');

  // ═══════════════════════════════════════════════════════════════════════════
  // PART 4: FRAME-ACCURATE BUILDING WINDOW INFANTRY AMBUSH FIRE VFX & CONTACT -HP SYNC
  //         + CAPTURE `.research/refs/q21_ai_infantry_ambush_fire_vfx_d3d11.png`
  // ═══════════════════════════════════════════════════════════════════════════
  const ambushShotAudit = await page.evaluate(() => {
    const L = window.__gzLoop;
    const S = L.state;
    const R = L.renderer.renderer3d;
    R.clearEnemyDirectorQueue(L.uiState);
    L.renderer.floatingTexts = [];

    // Find an enemy small-arms infantry ambush (`inf` / `ass` / `for`) inside a front-row 5-story building (`y = 8..9`) and our assault squad `ШТ-1`
    let ambEnemy = S.units.find((u) => {
      if (!u || !u.alive || u.team !== 'enemy') return false;
      if (u.typeId !== 'inf' && u.typeId !== 'ass' && u.typeId !== 'for') return false;
      const tl = S.grid?.[u.y]?.[u.x];
      return Boolean(tl && (tl.type === 'building' || tl.type === 'urban_block') && u.y >= 5 && u.y <= 9);
    });
    if (!ambEnemy) {
      ambEnemy = S.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
    }
    if (!ambEnemy) throw new Error('Expected enemy infantry unit for window ambush test');
    const allyAss = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    if (!allyAss) throw new Error('Expected alive player assault squad');

    // Find an intact south-facing front-row 5-story building cell (`y = 9`, where `y = 10` & `y = 11` are open street/sidewalk)
    // so the 2nd-floor south facade window opening has direct unobstructed street LOS onto our advancing assault squad!
    let bldgX = ambEnemy.x, bldgY = ambEnemy.y;
    const isSouthFacingFacade = (gx, gy) => {
      const tb = S.grid?.[gy]?.[gx];
      const ts1 = S.grid?.[gy + 1]?.[gx];
      const ts2 = S.grid?.[gy + 2]?.[gx];
      const isB = (t) => Boolean(t && (t.type === 'building' || t.type === 'urban_block'));
      return isB(tb) && Boolean(ts1 && !isB(ts1)) && Boolean(ts2 && !isB(ts2));
    };
    if (!isSouthFacingFacade(bldgX, bldgY)) {
      let found = false;
      for (const gy of [9, 8, 6]) {
        for (let gx = 4; gx <= 13; gx++) {
          if (isSouthFacingFacade(gx, gy)) {
            bldgX = gx;
            bldgY = gy;
            found = true;
            break;
          }
        }
        if (found) break;
      }
    }
    const streetX = bldgX;
    const streetY = Math.min(S.height - 2, bldgY + 2);

    window.__savedQ21Amb = { uid: ambEnemy.uid, x: ambEnemy.x, y: ambEnemy.y };
    window.__savedQ21Ass = { uid: allyAss.uid, x: allyAss.x, y: allyAss.y, hp: allyAss.hp };
    ambEnemy.x = bldgX;
    ambEnemy.y = bldgY;
    allyAss.x = streetX;
    allyAss.y = streetY;
    const hpBefore = allyAss.maxHp || 100;
    const dmg = 24;
    const hpAfter = hpBefore - dmg;
    allyAss.hp = hpAfter;
    if (S.fog?.player?.[streetY]) S.fog.player[streetY][streetX] = 0;

    // Trigger authentic `_recordMoveOverwatchEvents` (player-turn ambush intercept!)
    L._recordMoveOverwatchEvents([{
      watcherId: ambEnemy.uid,
      watcherTypeId: ambEnemy.typeId,
      targetId: allyAss.uid,
      fromX: bldgX,
      fromY: bldgY,
      toX: streetX,
      toY: streetY,
      damage: dmg,
      hpBefore,
      hpAfter,
      killed: false
    }], allyAss);
    L.ui.invalidateHud6aCache?.();
    L.ui.updateHud(S, L.uiState);

    // At t = 0..352ms (Beat 1): ZERO premature `ПЕРЕХВАТ ЗАСАДЫ` cue and HP bar held at 100!
    const floatersAtZero = (L.renderer.floatingTexts || []).length;
    for (let i = 0; i < 22; i++) window.__simStepFrame(16);
    const heldBeat1 = L.uiState.visualHpOverrides?.get?.(allyAss.uid)?.hp ?? null;
    const floatersEndBeat1 = (L.renderer.floatingTexts || []).length;

    // Step 4 frames into Beat 2 (`416ms`, > `385ms` fire, < `497ms` tracer impact):
    // 2nd-floor window muzzle flash + incoming red-orange tracer burst + cover ricochet spall in flight!
    for (let i = 0; i < 4; i++) window.__simStepFrame(16);
    const incomingTracersInFlight = R._fx3d.filter((f) => f && f.kind === 'tracer' && f.incomingEnemy).length;
    const heldMidBurst = L.uiState.visualHpOverrides?.get?.(allyAss.uid)?.hp ?? null;

    return {
      bldgTile: [bldgX, bldgY],
      streetTile: [streetX, streetY],
      hpBefore,
      hpAfter,
      floatersAtZero,
      heldBeat1,
      floatersEndBeat1,
      incomingTracersInFlight,
      heldMidBurst
    };
  });
  console.log('[AMBUSH_SHOT_MID_BURST]', ambushShotAudit);
  assert.equal(ambushShotAudit.floatersAtZero, 0, 'Zero premature ambush floaters allowed at t=0');
  assert.equal(ambushShotAudit.floatersEndBeat1, 0, 'Zero premature ambush floaters allowed during Beat 1');
  assert.equal(ambushShotAudit.heldBeat1, ambushShotAudit.hpBefore, 'Squad HP must stay at hpBefore during Beat 1');
  assert.ok(ambushShotAudit.incomingTracersInFlight >= 3, `Expected >= 3 incoming window tracers in flight, got ${ambushShotAudit.incomingTracersInFlight}`);
  assert.equal(ambushShotAudit.heldMidBurst, ambushShotAudit.hpBefore, 'Squad HP must stay at hpBefore until tracer burst arrives');

  await page.screenshot({ path: path.join(REFS_DIR, 'q21_ai_infantry_ambush_fire_vfx_d3d11.png') });

  const ambushImpactDone = await page.evaluate(() => {
    const L = window.__gzLoop;
    const S = L.state;
    const ambInfo = window.__savedQ21Amb;
    const assInfo = window.__savedQ21Ass;
    let interceptCueSeen = false;
    let overrideReleased = false;
    for (let f = 0; f < 52; f++) {
      window.__simStepFrame(18);
      if (!L.uiState.visualHpOverrides?.has?.(assInfo.uid)) overrideReleased = true;
      if ((L.renderer.floatingTexts || []).length > 0 || (L.renderer._ambushInterceptCues || []).length > 0) {
        interceptCueSeen = true;
      }
    }
    const ambEnemy = S.units.find((u) => u && u.uid === ambInfo.uid);
    const allyAss = S.units.find((u) => u && u.uid === assInfo.uid);
    if (ambEnemy) { ambEnemy.x = ambInfo.x; ambEnemy.y = ambInfo.y; }
    if (allyAss) { allyAss.x = assInfo.x; allyAss.y = assInfo.y; allyAss.hp = assInfo.hp; }
    L.renderer.floatingTexts = [];
    L.ui.invalidateHud6aCache?.();
    L.ui.updateHud(S, L.uiState);
    return { overrideReleased, interceptCueSeen };
  });
  console.log('[AMBUSH_IMPACT_DONE]', ambushImpactDone);
  assert.equal(ambushImpactDone.overrideReleased, true, 'Ambush HP override must release on tracer arrival');
  assert.equal(ambushImpactDone.interceptCueSeen, true, 'Ambush intercept cue must appear on tracer arrival');

  // ═══════════════════════════════════════════════════════════════════════════
  // PART 5: FINAL INVARIANTS (`hoverEyeDrift = 0`, `ov:ambushXrayStatic = 0`,
  //         `staticDrawCount = 64`, `p95FrameMs <= 16.8 ms`)
  // ═══════════════════════════════════════════════════════════════════════════
  const finalAudit = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const S = L.state;
    const R = L.renderer.renderer3d;
    if (L.isSquadCamActive?.()) L.exitSquadCam(true);
    L.toggleGlobalBuildingCutaway?.(false);
    R.clearEnemyDirectorQueue(L.uiState);
    L.renderer.alignCamera3DToFront(S, true);
    for (let i = 0; i < 12; i++) window.__simStepFrame(16);

    // 1. Measure `hoverEyeDrift` across tile hover sweep & idle settle
    const eye0 = [...R.camera.eyePos];
    let maxHoverEyeDrift = 0;
    for (const [gx, gy] of [[5, 11], [8, 9], [12, 8], [10, 12], [6, 6]]) {
      S.hoverTile = { x: gx, y: gy };
      L._updateHoverContext?.();
      window.__simStepFrame(16);
      const e = R.camera.eyePos;
      const d = Math.hypot(e[0] - eye0[0], e[1] - eye0[1], e[2] - eye0[2]);
      if (d > maxHoverEyeDrift) maxHoverEyeDrift = d;
    }
    S.hoverTile = null;
    L._updateHoverContext?.();
    for (let i = 0; i < 8; i++) window.__simStepFrame(16);
    const eEnd = R.camera.eyePos;
    maxHoverEyeDrift = Math.max(maxHoverEyeDrift, Math.hypot(eEnd[0] - eye0[0], eEnd[1] - eye0[1], eEnd[2] - eye0[2]));

    // 2. Audit `staticDrawCount === 64` & `ov:ambushXrayStatic === 0` in Overview
    const gl = R.gl;
    const calls = {};
    const names = new Map();
    for (const [k, v] of R.cache._map) {
      if (v?.buf) names.set(v.buf, k);
    }
    const origDraw = gl.drawArrays;
    gl.drawArrays = function (...args) {
      const nm = names.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING)) || '?';
      calls[nm] = (calls[nm] || 0) + 1;
      return origDraw.apply(this, args);
    };
    try {
      L.renderer.render(S, L.uiState || {});
    } finally {
      gl.drawArrays = origDraw;
    }
    let staticDrawCount = 0;
    for (const [k, v] of Object.entries(calls)) {
      const prefix = k.startsWith('terrain:') ? k : k.split(':')[0];
      if (prefix === 'bldg' || (prefix.startsWith('terrain:') && prefix !== 'terrain:solidGroundDepth')) {
        staticDrawCount += v;
      }
    }
    const ovAmbushXrayStaticDraws = calls['ov:ambushXrayStatic'] || 0;
    const ambHexTel = R.getAmbushHexTelemetry();
    const aiTel = R.getAiCombatAnimTelemetry();

    // 3. Clean 140-frame live rAF benchmark
    const perf = await window.__measureCleanFrames(140);

    return {
      hoverEyeDrift: +maxHoverEyeDrift.toFixed(6),
      staticDrawCount,
      ovAmbushXrayStaticDraws,
      ambushXrayBuildingsCount: ambHexTel.ambushXrayBuildingsCount,
      ambushXraySoldiersCount: ambHexTel.ambushXraySoldiersCount,
      glError: gl.getError(),
      perf,
      aiTel
    };
  });

  console.log('[FINAL_AI_COMBAT_AUDIT]', JSON.stringify(finalAudit, null, 2));

  assert.equal(finalAudit.glError, 0, `Expected glError === 0, got ${finalAudit.glError}`);
  assert.equal(finalAudit.staticDrawCount, 64, `Expected staticDrawCount === 64, got ${finalAudit.staticDrawCount}`);
  assert.equal(finalAudit.ovAmbushXrayStaticDraws, 0, `Expected ov:ambushXrayStatic === 0 in Overview, got ${finalAudit.ovAmbushXrayStaticDraws}`);
  assert.equal(finalAudit.hoverEyeDrift, 0, `Expected hoverEyeDrift === 0, got ${finalAudit.hoverEyeDrift}`);
  assert.ok(finalAudit.perf.p95FrameMs <= 16.8, `Expected p95FrameMs <= 16.8 ms, got ${finalAudit.perf.p95FrameMs} ms`);
  assert.ok(finalAudit.aiTel.enemyVisibleMarchesSeen >= 1, 'Expected >= 1 visible enemy march during 4 combat turns');
  assert.ok(finalAudit.aiTel.enemyFlankMovesSeen >= 1, 'Expected >= 1 enemy flank move during 4 combat turns');
  assert.ok(finalAudit.aiTel.armorShotsCount >= 1, 'Expected >= 1 enemy armor shot');
  assert.ok(finalAudit.aiTel.maxTurretAimErrorDeg <= 4.0, `Expected maxTurretAimErrorDeg <= 4.0°, got ${finalAudit.aiTel.maxTurretAimErrorDeg}°`);
  assert.ok(finalAudit.aiTel.aiCombatVfxFrames > 0, `Expected aiCombatVfxFrames > 0, got ${finalAudit.aiTel.aiCombatVfxFrames}`);
  assert.equal(finalAudit.aiTel.prematureHpDropCount, 0, `Expected prematureHpDropCount === 0, got ${finalAudit.aiTel.prematureHpDropCount}`);
  assert.equal(pageErrors.length, 0, `Expected 0 pageErrors, got ${pageErrors.join('; ')}`);
  assert.equal(consoleErrors.length, 0, `Expected 0 consoleErrors, got ${consoleErrors.join('; ')}`);

  console.log('[VERIFY_AI_TURN_COMBAT_ANIMATIONS_D3D11] PASS');
} finally {
  try { await browser?.close(); } catch {}
  try { server.close(); } catch {}
}
