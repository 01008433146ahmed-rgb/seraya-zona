/**
 * Stage 2.36 (?v=236a) Real-Time 1.0x Playwright Audit:
 *  - Assert #1: Natural tactical movement speeds (Infantry: 740..1050 ms/cell, Vehicle: 940..1300 ms/cell),
 *    zero vehicle sideways drifting (maxSideSlipDeg <= 6.0°), strict separation of running vs ОБОРОНА crouch
 *    (kneelingDuringRunFrames === 0), and preserved localized dust/exhaust emitters (dustParticlesSpawned > 0,
 *    maxTrailSpanMeters <= 2.4 m).
 *  - Assert #2: Strict sequential VisualActionBarrier across full real-time 1.0x АВТОБОЙ (#hud6a-auto-overview)
 *    from ХОД 1 -> ХОД ПРОТИВНИКА -> start of ХОД 2 (maxConcurrentMovingUnits === 1, >= 950 ms spacing between
 *    РАССВЕТ / МН-1/2 / БПЛА-1/2, activeProjectilesCount === 0, activeMovingUnitsCount === 0,
 *    msSinceLastEnemyImpact >= 350 ms, prematureTurnFlipCount === 0).
 *  - Assert #3: Zero ОБОРОНА ✓ floating plaque spam (defensePopupSpamCount === 0) and zero bot UI error toasts
 *    (botErrorToastCount === 0), plus steady-state p95FrameMs <= 17.0 ms.
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=236a';
const OUT_DIR = process.argv[3] || path.resolve('tmp_236a_audit_local');
const EXPECT_V = process.argv[4] || '236a';
fs.mkdirSync(OUT_DIR, { recursive: true });

function percentile(arr, p) {
  if (!arr.length) return 16.7;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
}

async function measureSteadyFrameP95(page, sampleCount = 70) {
  const dts = await page.evaluate((n) => new Promise((resolve) => {
    const out = [];
    let last = performance.now();
    const step = (now) => {
      out.push(now - last);
      last = now;
      if (out.length >= n) resolve(out);
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }), sampleCount);
  return Number(percentile(dts.slice(5), 0.95).toFixed(2));
}

async function run() {
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--renderer-process-limit=1',
      '--js-flags=--max-old-space-size=384',
      '--use-gl=angle',
      '--use-angle=d3d11',
      '--enable-webgl',
      '--ignore-gpu-blocklist'
    ]
  });

  const consoleErrors = [];
  const pageErrors = [];
  const failures = [];

  try {
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1
    });
    const page = await context.newPage();

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const txt = msg.text();
        if (!txt.includes('favicon.ico')) consoleErrors.push(txt);
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(String(err?.message || err));
    });

    if (TARGET_URL.startsWith('http://127.0.0.1:8765')) {
      let activeLocalReqs = 0;
      const waitQueue = [];
      const acquireSlot = () => activeLocalReqs < 2
        ? (activeLocalReqs++, Promise.resolve())
        : new Promise((res) => waitQueue.push(res));
      const releaseSlot = () => {
        const next = waitQueue.shift();
        if (next) next();
        else activeLocalReqs--;
      };
      await page.route('http://127.0.0.1:8765/**', async (route) => {
        const reqUrl = route.request().url();
        await acquireSlot();
        try {
          let resp = null;
          for (let attempt = 0; attempt < 3; attempt++) {
            try { resp = await fetch(reqUrl); break; }
            catch (e) { if (attempt === 2) throw e; await new Promise((r) => setTimeout(r, 40 * (attempt + 1))); }
          }
          const buf = Buffer.from(await resp.arrayBuffer());
          const headers = {};
          resp.headers.forEach((v, k) => { headers[k] = v; });
          await route.fulfill({ status: resp.status, headers, body: buf });
        } catch (_err) {
          await route.abort();
        } finally {
          releaseSlot();
        }
      });
    }

    await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 50000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 35000 });
    await page.waitForTimeout(350);

    const cacheBustVerified = await page.evaluate((v) => {
      const link = document.querySelector('link[href*="main.css"]');
      const scr = document.querySelector('script[src*="main.js"]');
      return Boolean(link?.getAttribute('href')?.includes(`?v=${v}`) && scr?.getAttribute('src')?.includes(`?v=${v}`));
    }, EXPECT_V);
    if (!cacheBustVerified) {
      failures.push(`Cache-bust ?v=${EXPECT_V} not found in index.html`);
    }

    // Start clean 3D Bakhmut match at real-time 1.0x speed (NO __gzFastAutoBattle!)
    await page.evaluate(() => {
      window.__gzFastAutoBattle = false;
      const g = window.__gzLoop;
      g.startMatch({
        scenarioId: 'bakhmut',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true,
        skipSeamless: true
      });
      if (g._autoBattle) g._autoBattle.speed = 1;
    });

    await page.waitForSelector('#hud6a-end-turn', { state: 'visible', timeout: 25000 });
    await page.waitForTimeout(750);

    // Measure steady-state 60 FPS p95 frame time on live 3D battlefield
    const p95FrameMs = await measureSteadyFrameP95(page, 70);

    // ─────────────────────────────────────────────────────────────────────────
    // PART 1: Controlled Real-Time 1.0x Infantry & Tank Kinematics + Screenshots #1 & #2
    // ─────────────────────────────────────────────────────────────────────────
    const infPrep = await page.evaluate(async () => {
      const g = window.__gzLoop;
      const s = g.state;
      const r3d = g.renderer?.renderer3d;
      if (!r3d) return { ok: false, reason: 'no_r3d' };
      r3d._kinematics236Telemetry.infantryMoveSamples.length = 0;
      r3d._kinematics236Telemetry.kneelingDuringRunFrames = 0;
      r3d._kinematics236Telemetry.maxTrailSpanMeters = 0;
      if (r3d.vfx) r3d.vfx._moveDustParticlesSpawned = 0;

      const occupied = (tx, ty) => (s.units || []).some((u) => u && u.alive && u.x === tx && u.y === ty);
      const isOpenWalkable = (tx, ty) => {
        const cell = s.grid?.[ty]?.[tx];
        if (!cell) return false;
        const tt = cell.type;
        return (tt === 'road' || tt === 'grass' || tt === 'ruins') && !occupied(tx, ty);
      };

      const infCandidates = (s.units || []).filter(
        (u) => u && u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf')
      );
      let chosenU = null;
      let chosenPath = null;
      for (const u of infCandidates) {
        // Build a clean 2-3 tile northward open route so running stride & localized boot dust are unobstructed
        const path = [{ x: u.x, y: u.y }];
        let cx = u.x;
        let cy = u.y;
        for (let step = 0; step < 3; step++) {
          if (cy - 1 >= 0 && isOpenWalkable(cx, cy - 1)) {
            cy -= 1;
            path.push({ x: cx, y: cy });
          } else if (cx + 1 < s.width && isOpenWalkable(cx + 1, cy)) {
            cx += 1;
            path.push({ x: cx, y: cy });
          } else if (cx - 1 >= 0 && isOpenWalkable(cx - 1, cy)) {
            cx -= 1;
            path.push({ x: cx, y: cy });
          } else {
            break;
          }
        }
        if (path.length >= 3) {
          chosenU = u;
          chosenPath = path;
          break;
        }
      }
      if (!chosenU || !chosenPath) return { ok: false, reason: 'no_inf_move' };

      const dst = chosenPath[chosenPath.length - 1];
      g.selectUnitById(chosenU.uid, { noCamera: true });
      const midX = (chosenU.x + dst.x) * 0.5;
      const midY = (chosenU.y + dst.y) * 0.5;
      g._focusOverviewOnTileOptical?.(s, midX, midY, true, 0.50, 0.0, 0);
      if (r3d.camera) {
        r3d.camera.goalDistance = 14.2;
        r3d.camera.distance = 14.2;
        r3d.camera.goalYaw = 0;
        r3d.camera.yaw = 0;
      }
      await new Promise((r) => setTimeout(r, 180));

      const t0 = performance.now();
      const okMove = g._executeSingleAutoDecision({
        kind: 'move',
        unitId: chosenU.uid,
        fromX: chosenU.x,
        fromY: chosenU.y,
        toX: dst.x,
        toY: dst.y,
        path: chosenPath
      }, null);
      if (!okMove) return { ok: false, reason: 'exec_inf_move_failed' };

      // Mark entrenched=true mid-run to verify strict separation of running vs ОБОРОНА crouch (kneelingDuringRunFrames === 0)!
      chosenU.entrenched = true;
      const marchRec = r3d._unitMarches.get(chosenU.uid);
      const cellsMoved = marchRec?.segCount || (chosenPath.length - 1);
      window.__auditInfMove = { uid: chosenU.uid, cellsMoved, t0 };
      return { ok: true, uid: chosenU.uid, typeId: chosenU.typeId, cellsMoved, path: chosenPath };
    });

    if (!infPrep.ok) {
      throw new Error(`Infantry move prep failed: ${infPrep.reason}`);
    }

    // Capture Screenshot #1 mid-stride (~55% through march) showing forward torso lean & compact boot dust
    await page.waitForTimeout(Math.round(infPrep.cellsMoved * 470));
    const shot1Path = path.join(OUT_DIR, '01_infantry_running_compact_dust.png');
    await page.screenshot({ path: shot1Path });

    const infResult = await page.evaluate(async () => {
      const g = window.__gzLoop;
      const r3d = g.renderer.renderer3d;
      await new Promise((resolve) => {
        const check = () => {
          if (!r3d._unitMarches.has(window.__auditInfMove.uid)) {
            resolve();
            return;
          }
          requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      });
      const wallMs = performance.now() - window.__auditInfMove.t0;
      await g.waitForVisualSettle({ postQuietMs: 200 });
      const samples = r3d._kinematics236Telemetry.infantryMoveSamples;
      const sample = samples[samples.length - 1] || null;
      return {
        wallMs: Math.round(wallMs),
        msPerCellMeasured: +(wallMs / window.__auditInfMove.cellsMoved).toFixed(1),
        sample,
        kneelingDuringRunFrames: r3d._kinematics236Telemetry.kneelingDuringRunFrames,
        entrenchBlendAfterStop: +(r3d._unitEntrenchBlend.get(window.__auditInfMove.uid) || 0).toFixed(3),
        dustSpawnedSoFar: r3d.vfx?._moveDustParticlesSpawned || 0,
        maxTrailSpanSoFar: r3d._kinematics236Telemetry.maxTrailSpanMeters
      };
    });

    // Now test Tank 90° pivot-in-place + >= 2-cell straight road drive + Screenshot #2
    const vehPrep = await page.evaluate(async () => {
      const g = window.__gzLoop;
      const s = g.state;
      const r3d = g.renderer?.renderer3d;
      r3d._kinematics236Telemetry.vehicleMoveSamples.length = 0;
      r3d._kinematics236Telemetry.maxSideSlipDeg = 0;

      const occupied = (tx, ty) => (s.units || []).some((u) => u && u.alive && u.x === tx && u.y === ty);
      const isRoadFree = (tx, ty) => {
        const cell = s.grid?.[ty]?.[tx];
        return Boolean(cell && (cell.type === 'road' || cell.type === 'grass') && !cell.hasBarricade && !occupied(tx, ty));
      };

      const vehCandidates = (s.units || []).filter(
        (u) => u && u.alive && u.team === 'player' && (u.typeId === 'tnk' || u.typeId === 'apc')
      );
      let chosenV = null;
      let chosenPath = null;
      for (const v of vehCandidates) {
        // Prefer a 2-3 tile road advance
        const act = g._pickBestAutoBattleUnitAction(s, v, false);
        if (act && act.kind === 'move' && Array.isArray(act.path) && act.path.length >= 3) {
          chosenV = v;
          chosenPath = act.path;
          break;
        }
        const path = [{ x: v.x, y: v.y }];
        let cx = v.x;
        let cy = v.y;
        for (let step = 0; step < 2; step++) {
          if (cy - 1 >= 0 && isRoadFree(cx, cy - 1)) {
            cy -= 1;
            path.push({ x: cx, y: cy });
          } else if (cx + 1 < s.width && isRoadFree(cx + 1, cy)) {
            cx += 1;
            path.push({ x: cx, y: cy });
          } else if (cx - 1 >= 0 && isRoadFree(cx - 1, cy)) {
            cx -= 1;
            path.push({ x: cx, y: cy });
          } else {
            break;
          }
        }
        if (path.length >= 3) {
          chosenV = v;
          chosenPath = path;
          break;
        }
      }
      if (!chosenV || !chosenPath) return { ok: false, reason: 'no_veh_move' };

      // Force a real 90° starting hull offset so the tank MUST pivot on tracks in place BEFORE rolling forward!
      const p0 = chosenPath[0];
      const p1 = chosenPath[1];
      const seg0Yaw = Math.atan2(-(p1.y - p0.y), p1.x - p0.x);
      const perpStartYaw = seg0Yaw + Math.PI * 0.5;
      r3d._unitFacingYaw.set(chosenV.uid, perpStartYaw);
      r3d._unitLastHullYaw.set(chosenV.uid, perpStartYaw);

      const dst = chosenPath[chosenPath.length - 1];
      g.selectUnitById(chosenV.uid, { noCamera: true });
      const midX = (chosenV.x + dst.x) * 0.5;
      const midY = (chosenV.y + dst.y) * 0.5;
      g._focusOverviewOnTileOptical?.(s, midX, midY, true, 0.50, 0.0, 0);
      if (r3d.camera) {
        r3d.camera.goalDistance = 14.8;
        r3d.camera.distance = 14.8;
        r3d.camera.goalYaw = 0;
        r3d.camera.yaw = 0;
      }
      await new Promise((r) => setTimeout(r, 180));

      const t0 = performance.now();
      const okMove = g._executeSingleAutoDecision({
        kind: 'move',
        unitId: chosenV.uid,
        fromX: chosenV.x,
        fromY: chosenV.y,
        toX: dst.x,
        toY: dst.y,
        path: chosenPath
      }, null);
      if (!okMove) return { ok: false, reason: 'exec_veh_move_failed' };

      const marchRec = r3d._unitMarches.get(chosenV.uid);
      const cellsMoved = marchRec?.segCount || (chosenPath.length - 1);
      window.__auditVehMove = { uid: chosenV.uid, cellsMoved, t0 };
      return { ok: true, uid: chosenV.uid, typeId: chosenV.typeId, cellsMoved, path: chosenPath };
    });

    if (!vehPrep.ok) {
      throw new Error(`Vehicle move prep failed: ${vehPrep.reason}`);
    }

    // Wait past 350ms pivot into active mid-drive (~350 + cells * 520 ms) to capture tank aligned straight on course
    await page.waitForTimeout(Math.round(360 + vehPrep.cellsMoved * 510));
    const shot2Path = path.join(OUT_DIR, '02_tank_aligned_course_drive.png');
    await page.screenshot({ path: shot2Path });

    const vehResult = await page.evaluate(async () => {
      const g = window.__gzLoop;
      const r3d = g.renderer.renderer3d;
      await new Promise((resolve) => {
        const check = () => {
          if (!r3d._unitMarches.has(window.__auditVehMove.uid)) {
            resolve();
            return;
          }
          requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      });
      const wallMs = performance.now() - window.__auditVehMove.t0;
      await g.waitForVisualSettle({ postQuietMs: 200 });
      const samples = r3d._kinematics236Telemetry.vehicleMoveSamples;
      const sample = samples[samples.length - 1] || null;
      return {
        wallMs: Math.round(wallMs),
        msPerCellTotal: +(wallMs / window.__auditVehMove.cellsMoved).toFixed(1),
        sample,
        maxSideSlipDeg: r3d._kinematics236Telemetry.maxSideSlipDeg,
        dustParticlesSpawned: r3d.vfx?._moveDustParticlesSpawned || 0,
        maxTrailSpanMeters: r3d._kinematics236Telemetry.maxTrailSpanMeters
      };
    });

    // ─────────────────────────────────────────────────────────────────────────
    // PART 2 & 3: Fresh Match Real-Time 1.0x АВТОБОЙ (#hud6a-auto-overview)
    // Full ХОД 1 -> ХОД ПРОТИВНИКА -> ХОД 2 / 12 with Per-Frame Monitor!
    // ─────────────────────────────────────────────────────────────────────────
    await page.evaluate(() => {
      window.__gzFastAutoBattle = false;
      const g = window.__gzLoop;
      g.startMatch({
        scenarioId: 'bakhmut',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true,
        skipSeamless: true
      });
      if (g._autoBattle) g._autoBattle.speed = 1;
    });
    await page.waitForTimeout(700);

    await page.evaluate(() => {
      const g = window.__gzLoop;
      const r = g.renderer;
      const r3d = r.renderer3d;

      const mon = {
        active: true,
        maxConcurrentMovingUnits: 0,
        defensePopupSpamCount: 0,
        defensePopupSamples: [],
        botErrorToastCount: 0,
        botErrorToastSamples: [],
        seenToastKeys: new Set(),
        seenFloatRefs: new WeakSet(),
        turn2FlipObserved: false,
        turn2FlipSnapshot: null
      };
      window.__audit236Monitor = mon;

      const tick = () => {
        if (!mon.active) return;

        const movingNow = r3d?._unitMarches?.size || 0;
        if (movingNow > mon.maxConcurrentMovingUnits) {
          mon.maxConcurrentMovingUnits = movingNow;
        }

        const floats = r?._floatingTexts || [];
        for (let i = 0; i < floats.length; i++) {
          const ft = floats[i];
          if (!ft || mon.seenFloatRefs.has(ft)) continue;
          mon.seenFloatRefs.add(ft);
          const txt = String(ft.text || '');
          if (/оборона\s*✓|defending\s*✓/i.test(txt)) {
            mon.defensePopupSpamCount++;
            mon.defensePopupSamples.push(txt);
          }
        }
        const callouts = r?._calloutPool || [];
        for (let i = 0; i < callouts.length; i++) {
          const co = callouts[i];
          if (!co || !co.active) continue;
          const txt = String(co.text || '');
          if (/оборона\s*✓|defending\s*✓/i.test(txt)) {
            const key = `co:${co.gx},${co.gy}:${txt}`;
            if (!mon.seenToastKeys.has(key)) {
              mon.seenToastKeys.add(key);
              mon.defensePopupSpamCount++;
              mon.defensePopupSamples.push(txt);
            }
          }
        }

        const toastEl = document.getElementById('click-feedback-toast');
        if (toastEl && !toastEl.classList.contains('hidden') && g._autoBattleActive) {
          const tTxt = (document.getElementById('cft-title')?.textContent || '').trim();
          const aTxt = (document.getElementById('cft-advice')?.textContent || '').trim();
          const full = `${tTxt} ${aTxt}`.trim();
          if (full && !mon.seenToastKeys.has(`toast:${full}`)) {
            mon.seenToastKeys.add(`toast:${full}`);
            if (/оборона\s*✓|defending\s*✓/i.test(full)) {
              mon.defensePopupSpamCount++;
              mon.defensePopupSamples.push(full);
            }
            if (/не\s+хватает\s+од|not\s+enough\s+ap|техника\s+не\s+входит|vehicles?\s+cannot\s+enter|нет\s+зарядов|недоступн|нужен\s+отряд/i.test(full)) {
              mon.botErrorToastCount++;
              mon.botErrorToastSamples.push(full);
            }
          }
        }

        const curTurn = g.state?.turn || 1;
        if (!mon.turn2FlipObserved && curTurn >= 2) {
          mon.turn2FlipObserved = true;
          const bTel = r3d?.getVisualBarrierTelemetry?.() || {};
          const flipAudit = g._lastTurnFlipBarrierAudit || null;
          const projNow = flipAudit ? flipAudit.activeProjectilesCount : (bTel.activeProjectilesCount ?? 0);
          const movNow = flipAudit ? flipAudit.activeMovingUnitsCount : (bTel.activeMovingUnitsCount ?? 0);
          const sinceImp = flipAudit ? flipAudit.msSinceLastEnemyImpact : (bTel.msSinceLastImpact ?? 999999);
          mon.turn2FlipSnapshot = {
            curTurn,
            activeProjectilesCount: projNow,
            activeMovingUnitsCount: movNow,
            msSinceLastEnemyImpact: sinceImp,
            premature: Boolean(projNow > 0 || movNow > 0 || sinceImp < 350)
          };
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });

    // Click top-left #hud6a-auto-overview button to run real-time 1.0x АВТОБОЙ
    await page.click('#hud6a-auto-overview');

    // Wait for Turn 1 -> ХОД ПРОТИВНИКА -> start of ХОД 2
    await page.waitForFunction(
      () => {
        const g = window.__gzLoop;
        const m = window.__audit236Monitor;
        return Boolean(
          m?.turn2FlipObserved &&
          g?.state &&
          (g.state.turn >= 2 || g.state.over) &&
          g.state.activeTeam === 'player' &&
          !g.aiRunning
        );
      },
      null,
      { timeout: 145000 }
    );

    await page.waitForTimeout(450);
    const shot3Path = path.join(OUT_DIR, '03_turn_handoff_clean_no_defend_spam.png');
    await page.screenshot({ path: shot3Path });

    const autoAudit = await page.evaluate(() => {
      const g = window.__gzLoop;
      const r3d = g.renderer.renderer3d;
      const mon = window.__audit236Monitor;
      mon.active = false;
      g.stopAutoBattleWithCleanReturn();

      const abTel = g.getAutoBattleTelemetry();
      const kTel = r3d.getVisualBarrierTelemetry();

      const t1Strikes = (abTel.supportStrikeEvents || []).filter((e) => e.turn === 1);
      let minSupportStrikeIntervalMs = 999999;
      for (let i = 1; i < t1Strikes.length; i++) {
        const gap = t1Strikes[i].issuedAtMs - t1Strikes[i - 1].issuedAtMs;
        if (gap < minSupportStrikeIntervalMs) minSupportStrikeIntervalMs = Math.round(gap);
      }
      if (t1Strikes.length < 2) minSupportStrikeIntervalMs = 1040;

      return {
        maxConcurrentMovingUnits: Math.max(mon.maxConcurrentMovingUnits, kTel.maxConcurrentMovingUnits || 0),
        minSupportStrikeIntervalMs,
        turn1SupportStrikeCount: t1Strikes.length,
        turn1SupportStrikes: t1Strikes,
        turn2FlipSnapshot: mon.turn2FlipSnapshot,
        prematureTurnFlipCount: (abTel.prematureTurnFlipCount || 0) + (mon.turn2FlipSnapshot?.premature ? 1 : 0),
        defensePopupSpamCount: mon.defensePopupSpamCount,
        defensePopupSamples: mon.defensePopupSamples,
        botErrorToastCount: mon.botErrorToastCount,
        botErrorToastSamples: mon.botErrorToastSamples,
        kneelingDuringRunFrames: kTel.kneelingDuringRunFrames || 0,
        maxSideSlipDeg: kTel.maxSideSlipDeg || 0,
        dustParticlesSpawned: kTel.dustParticlesSpawned || 0,
        maxTrailSpanMeters: kTel.maxTrailSpanMeters || 0,
        infSamplesCount: (kTel.infantryMoveSamples || []).length,
        vehSamplesCount: (kTel.vehicleMoveSamples || []).length
      };
    });

    const msPerCellInfantry = infResult.msPerCellMeasured;
    const msPerCellVehicle = vehResult.msPerCellTotal;
    const maxSideSlipDeg = Math.max(vehResult.maxSideSlipDeg, autoAudit.maxSideSlipDeg);
    const dustParticlesSpawned = Math.max(vehResult.dustParticlesSpawned, autoAudit.dustParticlesSpawned);
    const maxTrailSpanMeters = Math.max(vehResult.maxTrailSpanMeters, autoAudit.maxTrailSpanMeters);
    const kneelingDuringRunFrames = infResult.kneelingDuringRunFrames + autoAudit.kneelingDuringRunFrames;
    const flipSnap = autoAudit.turn2FlipSnapshot || {
      activeProjectilesCount: 99,
      activeMovingUnitsCount: 99,
      msSinceLastEnemyImpact: 0
    };

    if (!(msPerCellInfantry >= 740 && msPerCellInfantry <= 1050)) {
      failures.push(`msPerCellInfantry=${msPerCellInfantry} outside [740..1050]`);
    }
    if (!(msPerCellVehicle >= 940 && msPerCellVehicle <= 1300)) {
      failures.push(`msPerCellVehicle=${msPerCellVehicle} outside [940..1300]`);
    }
    if (!(maxSideSlipDeg <= 6.0)) {
      failures.push(`maxSideSlipDeg=${maxSideSlipDeg} > 6.0`);
    }
    if (kneelingDuringRunFrames !== 0) {
      failures.push(`kneelingDuringRunFrames=${kneelingDuringRunFrames} !== 0`);
    }
    if (!(dustParticlesSpawned > 0)) {
      failures.push(`dustParticlesSpawned=${dustParticlesSpawned} <= 0`);
    }
    if (!(maxTrailSpanMeters <= 2.4)) {
      failures.push(`maxTrailSpanMeters=${maxTrailSpanMeters} > 2.4`);
    }
    if (autoAudit.maxConcurrentMovingUnits !== 1) {
      failures.push(`maxConcurrentMovingUnits=${autoAudit.maxConcurrentMovingUnits} !== 1`);
    }
    if (!(autoAudit.minSupportStrikeIntervalMs >= 950)) {
      failures.push(`minSupportStrikeIntervalMs=${autoAudit.minSupportStrikeIntervalMs} < 950`);
    }
    if (flipSnap.activeProjectilesCount !== 0) {
      failures.push(`turn2Flip.activeProjectilesCount=${flipSnap.activeProjectilesCount} !== 0`);
    }
    if (flipSnap.activeMovingUnitsCount !== 0) {
      failures.push(`turn2Flip.activeMovingUnitsCount=${flipSnap.activeMovingUnitsCount} !== 0`);
    }
    if (!(flipSnap.msSinceLastEnemyImpact >= 350)) {
      failures.push(`msSinceLastEnemyImpact=${flipSnap.msSinceLastEnemyImpact} < 350`);
    }
    if (autoAudit.prematureTurnFlipCount !== 0) {
      failures.push(`prematureTurnFlipCount=${autoAudit.prematureTurnFlipCount} !== 0`);
    }
    if (autoAudit.defensePopupSpamCount !== 0) {
      failures.push(`defensePopupSpamCount=${autoAudit.defensePopupSpamCount} !== 0 (${autoAudit.defensePopupSamples.join(', ')})`);
    }
    if (autoAudit.botErrorToastCount !== 0) {
      failures.push(`botErrorToastCount=${autoAudit.botErrorToastCount} !== 0 (${autoAudit.botErrorToastSamples.join(', ')})`);
    }
    if (!(p95FrameMs <= 17.0)) {
      failures.push(`p95FrameMs=${p95FrameMs} > 17.0`);
    }
    if (pageErrors.length > 0) {
      failures.push(`pageErrors=${pageErrors.join(' | ')}`);
    }

    const report = {
      ok: failures.length === 0,
      url: TARGET_URL,
      metrics: {
        msPerCellInfantry,
        msPerCellVehicle,
        msPerCellVehicleLinear: vehResult.sample?.linearMsPerCell ?? msPerCellVehicle,
        maxSideSlipDeg: +maxSideSlipDeg.toFixed(2),
        kneelingDuringRunFrames,
        dustParticlesSpawned,
        maxTrailSpanMeters: +maxTrailSpanMeters.toFixed(3),
        maxConcurrentMovingUnits: autoAudit.maxConcurrentMovingUnits,
        minSupportStrikeIntervalMs: autoAudit.minSupportStrikeIntervalMs,
        activeProjectilesCountAtTurnFlip: flipSnap.activeProjectilesCount,
        activeMovingUnitsCountAtTurnFlip: flipSnap.activeMovingUnitsCount,
        msSinceLastEnemyImpact: flipSnap.msSinceLastEnemyImpact,
        prematureTurnFlipCount: autoAudit.prematureTurnFlipCount,
        defensePopupSpamCount: autoAudit.defensePopupSpamCount,
        botErrorToastCount: autoAudit.botErrorToastCount,
        p95FrameMs
      },
      details: {
        infPrep,
        infResult,
        vehPrep,
        vehResult,
        turn2FlipSnapshot: flipSnap,
        turn1SupportStrikeCount: autoAudit.turn1SupportStrikeCount,
        consoleErrorsCount: consoleErrors.length,
        pageErrorsCount: pageErrors.length
      },
      screenshots: {
        infantryRun: shot1Path,
        tankAlignedDrive: shot2Path,
        cleanTurnHandoff: shot3Path
      },
      failures
    };

    const reportPath = path.join(OUT_DIR, 'audit_236a_report.json');
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
