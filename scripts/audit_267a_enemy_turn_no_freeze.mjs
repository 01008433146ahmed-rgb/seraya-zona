import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=267a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_267a_verify');
const EXPECT_V = process.argv[4] || '267a';
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function advancePlayerUnits(page, maxUnits = 7) {
  return page.evaluate(async (limit) => {
    const g = window.__gzLoop;
    const s = g?.state;
    if (!g || !s || s.activeTeam !== 'player') return { moved: 0 };
    const preferredOrder = ['ass', 'apc', 'tnk', 'inf'];
    const candidates = (s.units || [])
      .filter((u) => u && u.alive && u.team === 'player' && (u.ap || 0) >= 2 && preferredOrder.includes(u.typeId))
      .sort((a, b) => a.x - b.x);

    let moved = 0;
    for (const u of candidates) {
      if (moved >= limit) break;
      if (!u.alive || (u.ap || 0) < 2) continue;
      g.selectUnit?.(u.uid);
      const moves = s.highlights?.move || [];
      if (!moves.length) continue;
      // Pick the northernmost reachable tile (smallest y, closest to front)
      let best = null;
      for (const m of moves) {
        if (!best || m.y < best.y || (m.y === best.y && Math.abs(m.x - u.x) < Math.abs(best.x - u.x))) {
          best = m;
        }
      }
      if (!best) continue;
      // Perform move through normal UI/tile click flow or move handler
      if (typeof g._executePlayerMove === 'function') {
        await g._executePlayerMove(u, best.x, best.y);
      } else if (typeof g.handleTileClick === 'function') {
        g.handleTileClick(best.x, best.y);
      }
      moved++;
      // Wait briefly for move animation to finish before next unit
      const t0 = performance.now();
      while (g.isVisualBusy?.() && performance.now() - t0 < 2500) {
        await new Promise((r) => requestAnimationFrame(r));
      }
    }
    return { moved };
  }, maxUnits);
}

async function runEnemyTurnWithTrace(page, label) {
  return page.evaluate((lbl) => new Promise((resolve) => {
    const g = window.__gzLoop;
    const r3d = g?.renderer?.renderer3d;
    const startTurn = g?.state?.turn || 1;
    const tClick = performance.now();

    let watchdogCount = 0;
    const origWarn = console.warn;
    console.warn = (...args) => {
      const txt = args.map(String).join(' ');
      if (/Step watchdog|>15s|forced animation close/i.test(txt)) watchdogCount++;
      origWarn.apply(console, args);
    };

    const busySnapshots = [];
    let firstVisibleActionAtMs = null;
    let lastActivityAtMs = tClick;
    let maxIdleGapMs = 0;
    let prevActionCount = 0;
    let prevBusy = false;

    const inspectBusyDetail = () => {
      if (!r3d) return {};
      const fxKinds = [];
      for (const f of (r3d._fx3d || [])) {
        if (f && f.elapsed < f.duration) fxKinds.push(`${f.kind}(${Math.round(f.elapsed)}/${Math.round(f.duration)})`);
      }
      const settles = [];
      for (const [uid, sr] of (r3d._unitMoveSettleMap || new Map()).entries()) {
        if (sr && sr.settling) settles.push(`${uid}:${Math.round(sr.elapsedMs || 0)}`);
      }
      const turrets = [];
      for (const [uid, sl] of (r3d._unitTurretSlew || new Map()).entries()) {
        if (sl && sl.elapsed < (sl.duration + (sl.combatPreFire ? Math.min(sl.holdMs || 0, 180) : 0))) {
          turrets.push(`${uid}:${Math.round(sl.elapsed)}/${Math.round(sl.duration)}`);
        }
      }
      const hulls = [];
      for (const [uid, sl] of (r3d._unitHullSlew || new Map()).entries()) {
        if (sl && sl.elapsed < (sl.duration + (sl.combatPreFire ? Math.min(sl.holdMs || 0, 200) : 0))) {
          hulls.push(`${uid}:${Math.round(sl.elapsed)}/${Math.round(sl.duration)}`);
        }
      }
      const actAnims = [];
      for (const [uid, aa] of (r3d._unitActionAnims || new Map()).entries()) {
        if (aa && aa.kind !== 'defend' && aa.elapsed < aa.duration) {
          actAnims.push(`${uid}:${aa.kind}:${Math.round(aa.elapsed)}/${Math.round(aa.duration)}`);
        }
      }
      const blocking2d = (g.renderer?.animations || []).filter((a) => a && a.blocking && (a.elapsed || 0) < ((a.delay || 0) + (a.duration || 0))).map((a) => `${a.type || 'anim'}(${Math.round(a.elapsed || 0)}/${Math.round((a.delay || 0) + (a.duration || 0))})`);
      return {
        marches: r3d._unitMarches?.size || 0,
        director: r3d.hasActiveEnemyDirector?.() || false,
        directorState: r3d._enemyDirectorActive ? { kind: r3d._enemyDirectorActive.kind, elapsed: Math.round(r3d._enemyDirectorActive.elapsedMs || 0), releasing: Boolean(r3d._enemyDirectorActive.releasing) } : null,
        settles,
        turrets,
        hulls,
        actAnims,
        fxKinds: fxKinds.slice(0, 6),
        blocking2d,
        pendingMuzzle: r3d._pendingMuzzleBursts?.length || 0,
        pendingHit: r3d._pendingHitFeedbacks?.length || 0,
        satWave: r3d._satRevealWave !== null,
        fpv: (r3d._activeFpvFlights?.length || 0) > 0 || Boolean(r3d.isFpvCamActive?.())
      };
    };

    const btn = document.getElementById('btn-end-turn');
    if (btn) {
      btn.click();
      // If End-Turn Guard confirmation popped up because units still have AP, confirm immediately
      const guardBtn = document.querySelector('#end-turn-guard-confirm, .end-turn-guard-confirm, [data-action="confirm-end-turn"]');
      if (guardBtn) guardBtn.click();
      else if (g.state?.activeTeam === 'player' && !g._endTurnInFlight && !g.aiRunning) g.endPlayerTurn?.();
    } else {
      g.endPlayerTurn?.();
    }

    const timer = setInterval(() => {
      const now = performance.now();
      const elapsed = now - tClick;
      const tel = g._lastEnemyTurnTelemetry;
      const actions = tel?.actions || [];
      const visActions = actions.filter((a) => a && a.visible);
      const isBusy = Boolean(g.isVisualBusy?.());
      const anyVisibleMotion = Boolean(
        (r3d?._unitMarches?.size || 0) > 0 ||
        r3d?.hasActiveEnemyDirector?.() ||
        (r3d?._fx3d || []).some((f) => f && f.elapsed < f.duration && (f.kind === 'tracer' || f.kind === 'arc_shell' || f.kind === 'rpg_warhead' || f.kind === 'explosion' || f.kind === 'muzzle_flash'))
      );

      if (firstVisibleActionAtMs === null && (visActions.length > 0 || anyVisibleMotion)) {
        firstVisibleActionAtMs = +(elapsed).toFixed(1);
      }

      if (anyVisibleMotion || visActions.length > prevActionCount) {
        const gap = now - lastActivityAtMs;
        if (gap > maxIdleGapMs) maxIdleGapMs = gap;
        lastActivityAtMs = now;
        prevActionCount = visActions.length;
      }

      if (busySnapshots.length < 40 && (elapsed % 500 < 60 || isBusy !== prevBusy)) {
        busySnapshots.push({
          tMs: Math.round(elapsed),
          turn: g.state?.turn,
          team: g.state?.activeTeam,
          aiRunning: Boolean(g.aiRunning),
          isBusy,
          visCount: visActions.length,
          totalCount: actions.length,
          detail: isBusy ? inspectBusyDetail() : null
        });
        prevBusy = isBusy;
      }

      const turnDone = Boolean(
        !g.aiRunning &&
        !g._endTurnInFlight &&
        g.state &&
        (g.state.over || (g.state.activeTeam === 'player' && g.state.turn > startTurn))
      );

      if (turnDone || elapsed >= 22000) {
        clearInterval(timer);
        console.warn = origWarn;
        const finalGap = now - lastActivityAtMs;
        if (finalGap > maxIdleGapMs) maxIdleGapMs = finalGap;
        const totalMs = +(elapsed).toFixed(1);
        const timeToFirst = firstVisibleActionAtMs !== null ? firstVisibleActionAtMs : totalMs;
        resolve({
          label: lbl,
          startTurn,
          endTurn: g.state?.turn,
          activeTeam: g.state?.activeTeam,
          gameOver: Boolean(g.state?.over),
          timedOut: !turnDone,
          totalEnemyTurnMs: totalMs,
          firstVisibleActionAtMs,
          timeToFirstVisibleEnemyActionOrTurnEndMs: timeToFirst,
          maxIdleGapDuringEnemyTurnMs: +maxIdleGapMs.toFixed(1),
          watchdogTimeoutsTriggered: watchdogCount,
          totalActions: actions.length,
          visibleActions: visActions.length,
          hiddenActions: actions.length - visActions.length,
          telemetry: tel ? {
            turn: tel.turn,
            fowCameraPanCount: tel.fowCameraPanCount,
            visibleMovePanCount: tel.visibleMovePanCount,
            visibleMoveCalmHeldCount: tel.visibleMoveCalmHeldCount,
            visibleStrikeHoldsMs: tel.visibleStrikeHoldsMs,
            watchdogTimeoutsTriggered: tel.watchdogTimeoutsTriggered || 0
          } : null,
          busySnapshots
        });
      }
    }, 50);
  }), label);
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });
  const consoleErrors = [];
  const cdnHits = [];
  try {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await ctx.newPage();
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => consoleErrors.push(String(e)));
    page.on('request', (req) => {
      const url = req.url();
      if (/^https?:\/\//i.test(url) && !url.startsWith('http://127.0.0.1') && !url.startsWith('http://localhost') && !url.startsWith('https://01008433146ahmed-rgb.github.io')) {
        cdnHits.push(url);
      }
    });

    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('#menu-route-bakhmut', { state: 'visible', timeout: 20000 });
    await sleep(250);

    const cacheBustCheck = await page.evaluate((expectV) => {
      const links = [...document.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.getAttribute('href') || '');
      const scripts = [...document.querySelectorAll('script[type="module"]')].map((s) => s.getAttribute('src') || '');
      return {
        okCss: links.some((h) => h.includes(`?v=${expectV}`)),
        okJs: scripts.some((s) => s.includes(`?v=${expectV}`))
      };
    }, EXPECT_V);

    await page.click('#menu-route-bakhmut');
    await page.waitForSelector('#pst-deploy-btn', { state: 'visible', timeout: 10000 });
    await page.click('#pst-deploy-btn');
    await page.waitForFunction(() => Boolean(window.__gzLoop?.state?.grid && window.__gzLoop?.inGame), { timeout: 20000 });
    await sleep(600);

    // Scenario 1 (Video reproduction): advance 7 player units on Turn 1, then END TURN
    const s1Moves = await advancePlayerUnits(page, 7);
    await sleep(200);
    const s1Turn1 = await runEnemyTurnWithTrace(page, 'scenario1_turn1_video_repro');

    // Scenario 2 (Turns 2 & 3 with combat contact, Overview + SquadCam)
    const s2MovesT2 = await advancePlayerUnits(page, 6);
    await sleep(150);
    const s2Turn2 = await runEnemyTurnWithTrace(page, 'scenario2_turn2_overview');

    // Switch into SquadCam (ОТ ОТРЯДА) for Turn 3 -> 4 test
    await advancePlayerUnits(page, 5);
    await page.evaluate(() => {
      const g = window.__gzLoop;
      const firstAlly = (g?.state?.units || []).find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (firstAlly) {
        g.selectUnit?.(firstAlly.uid);
        if (!g.uiState?.squadCamActive) g.toggleSquadCam?.();
      }
    });
    await sleep(300);
    const s2Turn3SquadCam = await runEnemyTurnWithTrace(page, 'scenario2_turn3_squadcam');

    // Measure p95FrameMs
    const frameStats = await page.evaluate(() => new Promise((resolve) => {
      const dts = [];
      let last = performance.now();
      let count = 0;
      const step = (now) => {
        dts.push(now - last);
        last = now;
        if (++count >= 60) {
          dts.sort((a, b) => a - b);
          resolve({
            p95FrameMs: +dts[Math.min(dts.length - 1, Math.floor(dts.length * 0.95))].toFixed(2),
            avgFrameMs: +(dts.reduce((a, b) => a + b, 0) / dts.length).toFixed(2)
          });
        } else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }));

    const turns = [s1Turn1, s2Turn2, s2Turn3SquadCam];
    const checks = {
      cacheBustOk: cacheBustCheck.okCss && cacheBustCheck.okJs,
      s1NoTimeout: !s1Turn1.timedOut && s1Turn1.endTurn === 2 && s1Turn1.activeTeam === 'player',
      s1FastFirstActionOrEnd: s1Turn1.timeToFirstVisibleEnemyActionOrTurnEndMs <= 750,
      s1MaxIdleGapOk: s1Turn1.maxIdleGapDuringEnemyTurnMs <= 700,
      s2AllTurnsCompleted: !s2Turn2.timedOut && !s2Turn3SquadCam.timedOut,
      s2MaxIdleGapOk: s2Turn2.maxIdleGapDuringEnemyTurnMs <= 700 && s2Turn3SquadCam.maxIdleGapDuringEnemyTurnMs <= 700,
      zeroWatchdogTimeouts: turns.every((t) => t.watchdogTimeoutsTriggered === 0),
      p95FrameOk: frameStats.p95FrameMs <= 17.0,
      zeroCdnHits: cdnHits.length === 0,
      zeroConsoleErrors: consoleErrors.length === 0
    };
    const allPassed = Object.values(checks).every(Boolean);

    const report = {
      targetUrl: TARGET_URL,
      expectV: EXPECT_V,
      allPassed,
      checks,
      s1Moves,
      s2MovesT2,
      frameStats,
      cdnHitsCount: cdnHits.length,
      consoleErrorsCount: consoleErrors.length,
      consoleErrors,
      turns
    };
    fs.writeFileSync(path.join(OUT_DIR, `audit_${EXPECT_V}_report.json`), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({
      allPassed,
      checks,
      frameStats,
      consoleErrorsCount: consoleErrors.length,
      turns: turns.map((t) => ({
        label: t.label,
        startTurn: t.startTurn,
        endTurn: t.endTurn,
        timedOut: t.timedOut,
        totalEnemyTurnMs: t.totalEnemyTurnMs,
        timeToFirstVisibleEnemyActionOrTurnEndMs: t.timeToFirstVisibleEnemyActionOrTurnEndMs,
        maxIdleGapDuringEnemyTurnMs: t.maxIdleGapDuringEnemyTurnMs,
        watchdogTimeoutsTriggered: t.watchdogTimeoutsTriggered,
        totalActions: t.totalActions,
        visibleActions: t.visibleActions,
        hiddenActions: t.hiddenActions,
        firstSnapshots: t.busySnapshots.slice(0, 8)
      }))
    }, null, 2));
    if (!allPassed) process.exitCode = 1;
    await ctx.close();
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
