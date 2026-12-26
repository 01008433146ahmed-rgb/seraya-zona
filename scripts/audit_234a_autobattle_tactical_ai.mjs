import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const args = process.argv.slice(2);
const getArg = (name, defVal) => {
  const idx = args.indexOf(name);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : defVal;
};

const URL = getArg('--url', 'http://127.0.0.1:8765/?v=234a');
const EXPECT_V = getArg('--expect-v', '234a');
const OUT_DIR = getArg('--out-dir', 'C:\\Project\\seraya-zona\\tmp_234a_local_verify');
fs.mkdirSync(OUT_DIR, { recursive: true });

function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
}

async function measureFrameP95(page, sampleCount = 65) {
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
  return Number(percentile(dts.slice(4), 0.95).toFixed(2));
}

async function main() {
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
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') {
        const txt = m.text();
        if (!txt.includes('favicon.ico')) consoleErrors.push(txt);
      }
    });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    if (URL.startsWith('http://127.0.0.1:8765')) {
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

    await page.goto(URL, { waitUntil: 'networkidle', timeout: 45000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 35000 });
    await page.waitForTimeout(350);

    const cacheBustVerified = await page.evaluate((v) => {
      const link = document.querySelector('link[href*="main.css"]');
      const scr = document.querySelector('script[src*="main.js"]');
      return Boolean(link?.getAttribute('href')?.includes(`?v=${v}`) && scr?.getAttribute('src')?.includes(`?v=${v}`));
    }, EXPECT_V);
    if (!cacheBustVerified) failures.push(`Cache-bust ?v=${EXPECT_V} not found in index.html`);

    // ═══ PART 1: 5-6 Full Turns in #hud6a-auto-overview ═══
    await page.evaluate(() => {
      const app = window.__gzLoop;
      app.startMatch({
        scenarioId: 'bakhmut',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        rngSeed: 20261121,
        skipFlyover: true,
        skipOpsBrief: true,
        skipSeamless: true
      });
      app.setAutoBattleSpeed?.(4);
    });
    await page.waitForFunction(() => Boolean(
      window.__gzLoop?.inGame &&
      window.__gzLoop?.state?.units?.length > 10 &&
      window.__gzLoop?.renderer?.renderer3d?.available
    ), { timeout: 30000 });
    await page.waitForTimeout(500);

    const initialEnemyTotalHp = await page.evaluate(() => {
      const s = window.__gzLoop.state;
      return (s.units || []).filter((u) => u && u.alive && u.team === 'enemy').reduce((acc, u) => acc + (u.hp || 0), 0);
    });

    await page.click('#hud6a-auto-overview');

    const overviewShotPath = path.join(OUT_DIR, 'autobattle_turn4_overview_tactics.png');
    let overviewShotTaken = false;
    let overviewP95FrameMs = 0;
    let armorInBuildingViolation = false;
    let overviewSquadCamViolation = 0;

    const tStartPart1 = Date.now();
    while (Date.now() - tStartPart1 < 95000) {
      const snap = await page.evaluate(() => {
        const app = window.__gzLoop;
        const s = app?.state;
        const tel = app?.getAutoBattleTelemetry?.();
        const vehOnBldg = (s?.units || []).some((u) => (
          u && u.alive && u.team === 'player' &&
          (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv' || u.typeId === 'ew') &&
          s.grid?.[u.y]?.[u.x]?.type === 'building'
        ));
        const infInBldgNow = (s?.units || []).filter((u) => (
          u && u.alive && u.team === 'player' &&
          (u.typeId === 'ass' || u.typeId === 'inf') &&
          s.grid?.[u.y]?.[u.x]?.type === 'building'
        )).length;
        return {
          turn: s?.turn || 1,
          activeTeam: s?.activeTeam,
          over: Boolean(s?.over),
          sq: Boolean(app?.isSquadCamActive?.()),
          vehOnBldg,
          infInBldgNow,
          snapshotsCount: tel?.turnSnapshots?.length || 0
        };
      });

      if (snap.vehOnBldg) armorInBuildingViolation = true;
      if (snap.sq) overviewSquadCamViolation++;

      // Capture Turn 4 tactical Overview picture while player units are deployed across corridors & inside buildings
      if (!overviewShotTaken && snap.turn >= 4 && snap.activeTeam === 'player' && snap.infInBldgNow >= 1) {
        await page.evaluate(() => { window.__gzLoop.setAutoBattleSpeed?.(1); });
        await page.waitForTimeout(240);
        overviewP95FrameMs = await measureFrameP95(page, 60);
        await page.screenshot({ path: overviewShotPath });
        await page.evaluate(() => { window.__gzLoop.setAutoBattleSpeed?.(4); });
        overviewShotTaken = true;
      }

      if (snap.over || snap.snapshotsCount >= 5 || snap.turn >= 6) {
        if (!overviewShotTaken) {
          await page.evaluate(() => { window.__gzLoop.setAutoBattleSpeed?.(1); });
          await page.waitForTimeout(220);
          overviewP95FrameMs = await measureFrameP95(page, 60);
          await page.screenshot({ path: overviewShotPath });
          overviewShotTaken = true;
        }
        break;
      }
      await page.waitForTimeout(120);
    }

    // Stop Overview autobattle cleanly and collect full 5-6 turn telemetry
    const part1Summary = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const tel = app.getAutoBattleTelemetry();
      const finalEnemyTotalHp = (s.units || []).filter((u) => u && u.alive && u.team === 'enemy').reduce((acc, u) => acc + (u.hp || 0), 0);
      const stats = s.stats || {};
      app.stopAutoBattleWithCleanReturn();
      return {
        finalTurn: s.turn,
        matchOver: Boolean(s.over),
        winner: s.winner || null,
        finalEnemyTotalHp,
        coreStats: {
          dronesLaunched: stats.dronesLaunched || 0,
          playerFpvShots: stats.playerFpvShots || 0,
          playerHqOrders: stats.playerHqOrders || 0,
          shotsFired: stats.shotsFired || 0
        },
        tel: {
          urbanEntryGy: tel.urbanEntryGy,
          hqSupportUsed: tel.hqSupportUsed,
          friendlyFireCount: tel.friendlyFireCount,
          buildingEntriesCount: tel.buildingEntriesCount,
          buildingEntryEvents: tel.buildingEntryEvents,
          droneActionsCount: tel.droneActionsCount,
          mortarSalvosCount: tel.mortarSalvosCount,
          rpgShotsCount: tel.rpgShotsCount,
          grenadeThrowsCount: tel.grenadeThrowsCount,
          stalledFullTurnsCount: tel.stalledFullTurnsCount,
          turnSnapshots: tel.turnSnapshots
        }
      };
    });

    const snaps = part1Summary.tel.turnSnapshots || [];
    const midSnaps = snaps.filter((sn) => sn.turn >= 3 && sn.turn <= 5);
    const checkSnaps = midSnaps.length > 0 ? midSnaps : snaps;
    const maxCorridorBuckets = checkSnaps.reduce((acc, sn) => Math.max(acc, sn.corridorBucketsCount || 0), 0);
    const maxXSpread = checkSnaps.reduce((acc, sn) => Math.max(acc, sn.xSpread || 0), 0);
    const maxEwCovered = snaps.reduce((acc, sn) => Math.max(acc, sn.ewCoveredCombatAllies || 0), 0);
    const allTurnsRearSafe = snaps.length > 0 && snaps.every((sn) => sn.rearUnitsAllSafe === true);
    const hqUsed = part1Summary.tel.hqSupportUsed || {};
    const turn2Snap = snaps.find((sn) => sn.turn === 2) || snaps[0];
    const lastSnap = snaps[snaps.length - 1];
    const frontAdvancedOrDamaged = Boolean(
      part1Summary.finalEnemyTotalHp < initialEnemyTotalHp ||
      (turn2Snap && lastSnap && lastSnap.minCombatY < turn2Snap.minCombatY)
    );

    if (snaps.length < 5 && !part1Summary.matchOver) {
      failures.push(`Expected >= 5 completed turns in Overview soak, got ${snaps.length}`);
    }
    if (overviewSquadCamViolation > 0) {
      failures.push(`Overview mode unexpectedly entered SquadCam (${overviewSquadCamViolation} samples)`);
    }
    if (armorInBuildingViolation) {
      failures.push('Armored vehicle stepped onto a building tile');
    }
    if (maxCorridorBuckets < 3 || maxXSpread < 6) {
      failures.push(`Assert #1 corridor spread failed: maxCorridorBuckets=${maxCorridorBuckets} (<3) or maxXSpread=${maxXSpread} (<6)`);
    }
    if ((part1Summary.tel.buildingEntriesCount || 0) < 2) {
      failures.push(`Assert #1 building entries failed: buildingEntriesCount=${part1Summary.tel.buildingEntriesCount} (<2)`);
    }
    if ((hqUsed.hq_satellite || 0) < 1) {
      failures.push(`Assert #2 РАССВЕТ not used: ${JSON.stringify(hqUsed)}`);
    }
    if (((hqUsed.hq_artillery || 0) + (hqUsed.hq_missile || 0)) < 1) {
      failures.push(`Assert #2 neither АРТА nor РАКЕТА used across turns: ${JSON.stringify(hqUsed)}`);
    }
    if ((hqUsed.hq_resupply || 0) < 1) {
      failures.push(`Assert #2 ПОДВОЗ not used when ammo spent: ${JSON.stringify(hqUsed)}`);
    }
    if ((part1Summary.tel.friendlyFireCount || 0) !== 0) {
      failures.push(`Assert #2 friendlyFireCount=${part1Summary.tel.friendlyFireCount} !== 0`);
    }
    if (!allTurnsRearSafe) {
      failures.push(`Assert #2 rear discipline violated: ${JSON.stringify(snaps.map((s) => ({ t: s.turn, safe: s.rearUnitsAllSafe, pos: s.rearUnitPositions })))}`);
    }
    if ((part1Summary.tel.droneActionsCount || 0) < 1 && (part1Summary.coreStats.dronesLaunched || 0) < 1) {
      failures.push('Assert #2 zero drone actions/launches executed from rear');
    }
    if ((part1Summary.tel.mortarSalvosCount || 0) < 1) {
      failures.push('Assert #2 zero mortar salvos executed from rear');
    }
    if (maxEwCovered < 2) {
      failures.push(`Assert #2 EW dome covered max ${maxEwCovered} combat allies (<2)`);
    }
    if ((part1Summary.tel.stalledFullTurnsCount || 0) !== 0 || !frontAdvancedOrDamaged) {
      failures.push(`Assert #3 anti-stall failed: stalledFullTurnsCount=${part1Summary.tel.stalledFullTurnsCount}, frontAdvancedOrDamaged=${frontAdvancedOrDamaged}`);
    }
    if (overviewP95FrameMs > 17.0) {
      failures.push(`Overview p95FrameMs=${overviewP95FrameMs} > 17.0`);
    }

    // ═══ PART 2: 2-3 Turns in #hud6a-auto-urban (SquadCam Urban Immersion on Building Entry) ═══
    await page.evaluate(() => {
      const app = window.__gzLoop;
      app.startMatch({
        scenarioId: 'bakhmut',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        rngSeed: 20261121,
        skipFlyover: true,
        skipOpsBrief: true,
        skipSeamless: true
      });
      app.setAutoBattleSpeed?.(3);
    });
    await page.waitForFunction(() => Boolean(window.__gzLoop?.inGame && window.__gzLoop?.state?.turn === 1), { timeout: 25000 });
    await page.waitForTimeout(400);

    await page.click('#hud6a-auto-urban');

    const urbanShotPath = path.join(OUT_DIR, 'autobattle_urban_squadcam_building.png');
    let urbanShotTaken = false;
    let squadCamP95FrameMs = 0;
    let sawSquadCamInBuilding = false;
    let rearSquadCamViolation = false;

    const tStartPart2 = Date.now();
    while (Date.now() - tStartPart2 < 45000) {
      const uSnap = await page.evaluate(() => {
        const app = window.__gzLoop;
        const s = app?.state;
        const r3d = app?.renderer?.renderer3d;
        const tel = app?.getAutoBattleTelemetry?.();
        const sqOn = Boolean(app?.isSquadCamActive?.());
        const sqPhase = r3d?._squadCam?.phase || null;
        const sqUid = app?.uiState?.squadCamUnitId;
        const sqUnit = sqUid != null ? (s?.units || []).find((u) => u && u.uid === sqUid) : null;
        const sqTileType = (sqUnit && s?.grid) ? (s.grid[sqUnit.y]?.[sqUnit.x]?.type || null) : null;
        const isRearSq = Boolean(sqUnit && ['mor', 'mortar', 'fpv', 'fpv_fiber', 'rec', 'uav', 'ew'].includes(sqUnit.typeId));
        return {
          turn: s?.turn || 1,
          over: Boolean(s?.over),
          sqOn,
          sqPhase,
          sqUnitType: sqUnit?.typeId || null,
          sqTileType,
          sqGy: sqUnit?.y ?? null,
          isRearSq,
          bldgEntries: tel?.buildingEntriesCount || 0,
          sqEntries: tel?.squadCamEntriesCount || 0,
          snapsCount: tel?.turnSnapshots?.length || 0
        };
      });

      if (uSnap.sqOn && uSnap.isRearSq) rearSquadCamViolation = true;
      if (uSnap.sqOn && uSnap.sqTileType === 'building') {
        sawSquadCamInBuilding = true;
        if (!urbanShotTaken && (uSnap.sqPhase === 'active' || uSnap.turn >= 2)) {
          await page.evaluate(() => {
            const app = window.__gzLoop;
            app.setAutoBattleSpeed?.(1);
            if (!app._autoBattle?.paused) app.toggleAutoBattlePause?.();
          });
          await page.waitForTimeout(360);
          const stillSq = await page.evaluate(() => Boolean(window.__gzLoop?.isSquadCamActive?.()));
          if (stillSq) {
            squadCamP95FrameMs = await measureFrameP95(page, 60);
            await page.screenshot({ path: urbanShotPath });
            urbanShotTaken = true;
          }
          await page.evaluate(() => {
            const app = window.__gzLoop;
            if (app._autoBattle?.paused) app.toggleAutoBattlePause?.();
            app.setAutoBattleSpeed?.(3);
          });
        }
      }

      if ((uSnap.snapsCount >= 2 && urbanShotTaken) || uSnap.turn >= 4 || uSnap.over) {
        if (!urbanShotTaken && uSnap.sqOn) {
          await page.evaluate(() => { window.__gzLoop.setAutoBattleSpeed?.(1); });
          await page.waitForTimeout(260);
          squadCamP95FrameMs = await measureFrameP95(page, 60);
          await page.screenshot({ path: urbanShotPath });
          urbanShotTaken = true;
        }
        break;
      }
      await page.waitForTimeout(90);
    }

    const part2Summary = await page.evaluate(() => {
      const app = window.__gzLoop;
      const tel = app.getAutoBattleTelemetry();
      app.stopAutoBattleWithCleanReturn();
      return {
        turnReached: app.state?.turn || 1,
        buildingEntriesCount: tel.buildingEntriesCount,
        squadCamEntriesCount: tel.squadCamEntriesCount,
        directUrbanSquadSwitchesCount: tel.directUrbanSquadSwitchesCount
      };
    });

    if (rearSquadCamViolation) {
      failures.push('Urban mode entered SquadCam on a rear support unit (МН/БПЛА/РЭБ)');
    }
    if (!sawSquadCamInBuilding || (part2Summary.squadCamEntriesCount || 0) < 1) {
      failures.push(`Assert #3 urban SquadCam building entry failed: sawSquadCamInBuilding=${sawSquadCamInBuilding}, summary=${JSON.stringify(part2Summary)}`);
    }
    if (squadCamP95FrameMs > 17.0) {
      failures.push(`Urban SquadCam p95FrameMs=${squadCamP95FrameMs} > 17.0`);
    }
    if (consoleErrors.length > 0) failures.push(`Console errors: ${consoleErrors.join('; ')}`);
    if (pageErrors.length > 0) failures.push(`Page errors: ${pageErrors.join('; ')}`);

    const report = {
      url: URL,
      ok: failures.length === 0,
      assert1CorridorsAndBuildings: {
        maxCorridorBuckets,
        maxXSpread,
        buildingEntriesCount: part1Summary.tel.buildingEntriesCount,
        buildingEntryEvents: part1Summary.tel.buildingEntryEvents,
        armorInBuildingViolation
      },
      assert2SupportAndRearDiscipline: {
        hqSupportUsed: part1Summary.tel.hqSupportUsed,
        friendlyFireCount: part1Summary.tel.friendlyFireCount,
        allTurnsRearSafe,
        droneActionsCount: part1Summary.tel.droneActionsCount,
        coreDronesLaunched: part1Summary.coreStats.dronesLaunched,
        mortarSalvosCount: part1Summary.tel.mortarSalvosCount,
        rpgShotsCount: part1Summary.tel.rpgShotsCount,
        grenadeThrowsCount: part1Summary.tel.grenadeThrowsCount,
        maxEwCoveredCombatAllies: maxEwCovered
      },
      assert3AntiStallAndUrbanImmersion: {
        turnsCompletedOverview: snaps.length,
        initialEnemyTotalHp,
        finalEnemyTotalHp: part1Summary.finalEnemyTotalHp,
        stalledFullTurnsCount: part1Summary.tel.stalledFullTurnsCount,
        frontAdvancedOrDamaged,
        turnSnapshots: snaps,
        urbanModeSummary: {
          ...part2Summary,
          sawSquadCamInBuilding,
          rearSquadCamViolation
        }
      },
      perfAndInvariants: {
        cacheBustVerified,
        overviewP95FrameMs,
        squadCamP95FrameMs,
        consoleErrorsCount: consoleErrors.length,
        pageErrorsCount: pageErrors.length
      },
      screenshots: {
        turn4OverviewTactics: overviewShotPath,
        urbanSquadCamBuilding: urbanShotPath
      },
      failures
    };
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
