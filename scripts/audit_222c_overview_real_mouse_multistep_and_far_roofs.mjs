#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════════
// Stage 2.22c REAL-MOUSE E2E Verification Audit (1 Chromium, 1 Page, 1920x1080):
//   STRICT ANTI-CHEATING: ZERO calls to app._handleMapClick() or moveUnit()!
//   Every tile move & roster selection is executed via real Playwright
//   `page.mouse.move(sx, sy)` + `page.mouse.click(sx, sy)` + waiting for natural
//   3D march completion (`_unitMarches.size === 0` + 260ms settle)!
//   Tests:
//     1) Overview ШТ-1 (4/5 AP): 3 real mouse +1 steps (4->3->2->1), perim & reticle stay alive after steps 1 & 2, extinguish after step 3
//     2) Overview ШТ-2 (5/5 AP): 3 real mouse +1 steps (5->4->3->2), ends with 2/5 AP combat-ready
//     3) Overview ПХ-1 (3/4 AP): reticle displayed AP === actual AP delta, perim survives roster switch & re-select
//     4) Overview ШТ-3 (4/5 AP): 2-AP step -> 1-AP perim alive & survives roster click -> real mouse +1 step succeeds (0 'Туда за один раз не дойти')
//     5) Far-flank Overview pan to ШТ-3 (right) & БТР/ШТ-1 (left): 0 #000000 black triangular roof holes
// ═══════════════════════════════════════════════════════════════════════════════
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const PORT = 8765;
const TARGET_URL = process.env.AUDIT_URL || `http://127.0.0.1:${PORT}/`;
const OUT_DIR = process.env.AUDIT_OUT_DIR || path.join(ROOT, 'tmp_222c_verify');
const IS_LIVE_MODE = /^https?:\/\/(?!127\.0\.0\.1|localhost)/i.test(TARGET_URL);
fs.mkdirSync(OUT_DIR, { recursive: true });

function checkPortAlive(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => { res.resume(); resolve(res.statusCode >= 200 && res.statusCode < 500); });
    req.on('error', () => resolve(false));
    req.setTimeout(1500, () => { req.destroy(); resolve(false); });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFrames(page, n = 6) {
  await page.evaluate((count) => new Promise((r) => {
    let i = 0;
    const step = () => (++i >= count ? r() : requestAnimationFrame(step));
    requestAnimationFrame(step);
  }), n);
}

async function waitMarchSettle(page) {
  await page.waitForFunction(() => {
    const r3d = window.__gzLoop?.renderer?.renderer3d;
    return !r3d || !r3d._unitMarches || r3d._unitMarches.size === 0;
  }, null, { timeout: 10000 });
  await sleep(260);
  await waitFrames(page, 6);
}

async function waitCameraSettle(page) {
  await page.waitForFunction(() => {
    const r3d = window.__gzLoop?.renderer?.renderer3d;
    const cam = r3d?.camera;
    if (!cam) return true;
    const tx = Number(cam.targetX ?? cam.target?.x ?? cam.target?.[0] ?? 0);
    const tz = Number(cam.targetZ ?? cam.target?.z ?? cam.target?.[2] ?? 0);
    const dist = Number(cam.distance ?? cam.dist ?? 0);
    const cur = `${tx.toFixed(3)},${tz.toFixed(3)},${dist.toFixed(3)}`;
    if (window.__lastCamSnap === cur) {
      window.__lastCamStable = (window.__lastCamStable || 0) + 1;
    } else {
      window.__lastCamSnap = cur;
      window.__lastCamStable = 0;
    }
    return window.__lastCamStable >= 4;
  }, null, { timeout: 4000 }).catch(() => {});
  await waitFrames(page, 6);
}

async function clickRosterCardByUid(page, uid) {
  const box = await page.evaluate((targetUid) => {
    const el = document.querySelector(`#hud6a-squad-strip .hud6a-sq-tile[data-uid="${targetUid}"]`);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
  }, uid);
  if (!box) throw new Error(`Roster card not found for uid=${uid}`);
  await page.mouse.move(box.x, box.y);
  await page.mouse.click(box.x, box.y);
  await sleep(650);
  await waitCameraSettle(page);
}

async function projectTileToViewport(page, gx, gy) {
  return await page.evaluate(({ x, y }) => {
    const app = window.__gzLoop;
    const r3d = app.renderer.renderer3d;
    const p = r3d.projectTileToScreen(app.state, x, y, 0.05);
    const cv = document.getElementById('game-canvas-3d') || document.querySelector('canvas');
    const cr = cv ? cv.getBoundingClientRect() : { left: 0, top: 0 };
    if (!p || !p.visible) return null;
    return { sx: cr.left + p.x, sy: cr.top + p.y };
  }, { x: gx, y: gy });
}

async function realMouseMoveAndClickTile(page, gx, gy) {
  const pt = await projectTileToViewport(page, gx, gy);
  if (!pt) throw new Error(`Tile (${gx},${gy}) not visible on screen`);
  await page.mouse.move(pt.sx, pt.sy);
  await waitFrames(page, 6);
  const hoverSnap = await page.evaluate(() => {
    const app = window.__gzLoop;
    const r3d = app.renderer.renderer3d;
    const pill = document.getElementById('hover-warn-pill');
    const pillTxt = pill && !pill.classList.contains('hidden') ? (pill.textContent || '').trim() : '';
    return {
      reticleActive: Boolean(r3d._lastCircularHoverReticle3DActive),
      hoverApCost: app.uiState?.hoverApPreview?.cost ?? null,
      pillTxt,
      hoverTile: app.state?.hoverTile ? { ...app.state.hoverTile } : null
    };
  });
  await page.mouse.click(pt.sx, pt.sy);
  await waitMarchSettle(page);
  return hoverSnap;
}

async function scanFarFlankRoofsForBlackHoles(page) {
  return await page.evaluate(() => {
    const glCanvas = document.getElementById('game-canvas-3d') || document.querySelector('canvas');
    if (!glCanvas) return 0;
    const w = 1920, h = 1080;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.drawImage(glCanvas, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    // Scan left [0..350] and right [1550..1919], y in [70..820] for pure #000000 roof hole clusters (r<=1 && g<=1 && b<=1)
    let holePx = 0;
    const scanBand = (x0, x1) => {
      for (let y = 70; y <= 820; y += 2) {
        let run = 0;
        for (let x = x0; x <= x1; x += 2) {
          const i = (y * w + x) * 4;
          if (d[i] <= 1 && d[i + 1] <= 1 && d[i + 2] <= 1) {
            run++;
            if (run >= 12) holePx++;
          } else {
            run = 0;
          }
        }
      }
    };
    scanBand(0, 350);
    scanBand(1380, 1919);
    return holePx;
  });
}

async function main() {
  if (!IS_LIVE_MODE) {
    const alive = await checkPortAlive(TARGET_URL);
    if (!alive) throw new Error(`Expected live static server at ${TARGET_URL}`);
  }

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
  const failedRequests = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    page.on('response', (res) => {
      if (res.status() >= 400 && !res.url().includes('favicon.ico')) {
        failedRequests.push({ status: res.status(), url: res.url() });
      }
    });

    await page.goto(`${TARGET_URL}${TARGET_URL.includes('?') ? '&' : '?'}v=${Date.now()}`, { waitUntil: 'networkidle', timeout: 60000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 30000 });

    await page.evaluate(() => {
      window.__gzLoop.startMatch({
        scenarioId: 'bakhmut',
        difficulty: 'medium',
        playerFaction: 'blue',
        rngSeed: 20261219
      });
    });
    await page.waitForFunction(() => {
      const app = window.__gzLoop;
      return Boolean(app?.inGame && app?.state?.scenarioId === 'bakhmut' && app?.renderer?.renderer3d?._buildings?.length > 0);
    }, null, { timeout: 30000 });
    await page.evaluate(() => {
      const btn = document.getElementById('btn-brief-start') || document.querySelector('#briefing-modal button.primary, .briefing-start-btn');
      if (btn) btn.click();
      document.getElementById('briefing-modal')?.classList.add('hidden');
      document.getElementById('title-screen')?.classList.add('hidden');
      window.__gzLoop?.renderer?.skipPreBattleFlyover?.();
    });
    await page.keyboard.press('Enter');
    await waitFrames(page, 18);

    // Get unit UIDs
    const uids = await page.evaluate(() => {
      const u = window.__gzLoop.state.units || [];
      const ass = u.filter((x) => x && x.alive && x.team === 'player' && x.typeId === 'ass');
      const inf = u.filter((x) => x && x.alive && x.team === 'player' && x.typeId === 'inf');
      return { sht1: ass[0].uid, sht2: ass[1].uid, sht3: ass[2].uid, pkh1: inf[0].uid, pkh2: inf[1].uid };
    });

    // ─── TEST 1: Overview ШТ-1 (4/5 AP) -> 3 real mouse +1 steps (4->3->2->1) ───
    await clickRosterCardByUid(page, uids.sht1);
    const sht1T1 = await page.evaluate((uid) => {
      const s = window.__gzLoop.state;
      const u = s.units.find((x) => x.uid === uid);
      return (s.highlights?.move || []).find((m) => m.cost === 1 && m.x === u.x && m.y === u.y - 1)
        || (s.highlights?.move || []).find((m) => m.cost === 1 && Math.abs(m.x - u.x) + Math.abs(m.y - u.y) === 1);
    }, uids.sht1);
    const sht1Hover1 = await realMouseMoveAndClickTile(page, sht1T1.x, sht1T1.y);
    const sht1After1 = await page.evaluate((uid) => {
      const app = window.__gzLoop;
      const u = app.state.units.find((x) => x.uid === uid);
      const r3d = app.renderer.renderer3d;
      const perim = r3d.cache?._map?.get?.('ov:movePerim');
      const nextT = (app.state.highlights?.move || []).find((m) => m.cost === 1 && m.x === u.x && m.y === u.y - 1)
        || (app.state.highlights?.move || []).find((m) => m.cost === 1 && Math.abs(m.x - u.x) + Math.abs(m.y - u.y) === 1);
      return {
        ap: u.ap,
        spent: u.moveApSpentThisTurn || 0,
        moveLen: (app.state.highlights?.move || []).length,
        overviewMovePerimVerticesAfterStep1: perim?.count || 0,
        nextT
      };
    }, uids.sht1);

    // Hover next +1 tile on ШТ-1 & capture Live Shot 1 (if live mode or always!)
    const ptNext1 = await projectTileToViewport(page, sht1After1.nextT.x, sht1After1.nextT.y);
    await page.mouse.move(ptNext1.sx, ptNext1.sy);
    await waitFrames(page, 8);
    const overviewReticleVisibleAfterStep1 = await page.evaluate(() => Boolean(window.__gzLoop.renderer.renderer3d._lastCircularHoverReticle3DActive));
    await page.screenshot({ path: path.join(OUT_DIR, '222c_gh_live_overview_sht1_after_1step_perim_and_reticle_active.png') });

    // Step 2 on ШТ-1 via real mouse click
    await page.mouse.click(ptNext1.sx, ptNext1.sy);
    await waitMarchSettle(page);
    const sht1After2 = await page.evaluate((uid) => {
      const app = window.__gzLoop;
      const u = app.state.units.find((x) => x.uid === uid);
      const perim = app.renderer.renderer3d.cache?._map?.get?.('ov:movePerim');
      const nextT = (app.state.highlights?.move || []).find((m) => m.cost === 1 && m.x === u.x && m.y === u.y - 1)
        || (app.state.highlights?.move || []).find((m) => m.cost === 1 && Math.abs(m.x - u.x) + Math.abs(m.y - u.y) === 1);
      return { ap: u.ap, spent: u.moveApSpentThisTurn || 0, moveLen: (app.state.highlights?.move || []).length, perimVerts: perim?.count || 0, nextT };
    }, uids.sht1);

    // Step 3 on ШТ-1 via real mouse click -> AP=1, spent=3, ov:movePerim === 0
    await realMouseMoveAndClickTile(page, sht1After2.nextT.x, sht1After2.nextT.y);
    const sht1After3 = await page.evaluate((uid) => {
      const app = window.__gzLoop;
      const u = app.state.units.find((x) => x.uid === uid);
      const perim = app.renderer.renderer3d.cache?._map?.get?.('ov:movePerim');
      return { ap: u.ap, spent: u.moveApSpentThisTurn || 0, moveLen: (app.state.highlights?.move || []).length, perimVerts: perim?.count || 0 };
    }, uids.sht1);
    const leftFlankRoofBlackPixels = await scanFarFlankRoofsForBlackHoles(page);

    // ─── TEST 2: Overview ШТ-2 (5/5 AP) -> 3 real mouse +1 steps -> 2/5 AP left! ───
    await clickRosterCardByUid(page, uids.sht2);
    const sht2Steps = [];
    for (let k = 0; k < 3; k++) {
      const tNext = await page.evaluate((uid) => {
        const s = window.__gzLoop.state;
        const u = s.units.find((x) => x.uid === uid);
        return (s.highlights?.move || []).find((m) => m.cost === 1 && m.y === u.y && m.x === u.x - 1)
          || (s.highlights?.move || []).find((m) => m.cost === 1 && m.y === u.y && m.x === u.x + 1)
          || (s.highlights?.move || []).find((m) => m.cost === 1 && Math.abs(m.x - u.x) + Math.abs(m.y - u.y) === 1);
      }, uids.sht2);
      await realMouseMoveAndClickTile(page, tNext.x, tNext.y);
      const st = await page.evaluate((uid) => {
        const app = window.__gzLoop;
        const u = app.state.units.find((x) => x.uid === uid);
        return {
          ap: u.ap,
          spent: u.moveApSpentThisTurn || 0,
          moveLen: (app.state.highlights?.move || []).length,
          perimVerts: app.renderer.renderer3d.cache?._map?.get?.('ov:movePerim')?.count || 0
        };
      }, uids.sht2);
      sht2Steps.push(st);
    }

    // ─── TEST 3: Overview ПХ-1 (3/4 AP) -> honest reticle AP === actual delta + survives roster reselect ───
    await clickRosterCardByUid(page, uids.pkh1);
    const pkh1Setup = await page.evaluate((uid) => {
      const s = window.__gzLoop.state;
      const u = s.units.find((x) => x.uid === uid);
      const t1 = (s.highlights?.move || []).find((m) => m.cost === 1 && Math.abs(m.x - u.x) + Math.abs(m.y - u.y) === 1);
      return { apBefore: u.ap, t1 };
    }, uids.pkh1);
    const pkh1HoverBefore = await realMouseMoveAndClickTile(page, pkh1Setup.t1.x, pkh1Setup.t1.y);
    const pkh1AfterStep = await page.evaluate((uid) => {
      const u = window.__gzLoop.state.units.find((x) => x.uid === uid);
      return { apAfter: u.ap, spent: u.moveApSpentThisTurn || 0 };
    }, uids.pkh1);
    // Switch away to ШТ-2 and back to ПХ-1 via real roster card clicks!
    await clickRosterCardByUid(page, uids.sht2);
    await clickRosterCardByUid(page, uids.pkh1);
    const pkh1AfterReselect = await page.evaluate((uid) => {
      const app = window.__gzLoop;
      const u = app.state.units.find((x) => x.uid === uid);
      const perim = app.renderer.renderer3d.cache?._map?.get?.('ov:movePerim');
      const nextT = (app.state.highlights?.move || []).find((m) => m.cost === 1 && Math.abs(m.x - u.x) + Math.abs(m.y - u.y) === 1);
      return { ap: u.ap, moveLen: (app.state.highlights?.move || []).length, perimVerts: perim?.count || 0, nextT };
    }, uids.pkh1);
    if (pkh1AfterReselect.nextT) {
      const pPkh = await projectTileToViewport(page, pkh1AfterReselect.nextT.x, pkh1AfterReselect.nextT.y);
      if (pPkh) { await page.mouse.move(pPkh.sx, pPkh.sy); await waitFrames(page, 6); }
    }
    await page.screenshot({ path: path.join(OUT_DIR, '222c_gh_live_overview_pkh1_honest_step_cost_and_perim_after_reselect.png') });

    // ─── TEST 4: Overview ШТ-3 (4/5 AP, right flank) -> 2-AP step -> 1-AP perim alive & survives roster click -> +1 step succeeds & 0 far-right roof holes ───
    await clickRosterCardByUid(page, uids.sht3);
    const sht3HeavyTile = await page.evaluate((uid) => {
      const app = window.__gzLoop;
      const s = app.state;
      const u = s.units.find((x) => x.uid === uid);
      // Ensure a real 2-AP heavy tile (ruins) right North of ШТ-3
      const nt = s.grid?.[u.y - 1]?.[u.x];
      if (nt) nt.type = 'ruins';
      app._recomputeHighlights();
      if (app.renderer?.renderer3d) app.renderer.renderer3d._overlaySig = '';
      const t2 = (s.highlights?.move || []).find((m) => m.x === u.x && m.y === u.y - 1);
      return { t2 };
    }, uids.sht3);
    await waitFrames(page, 6);
    await realMouseMoveAndClickTile(page, sht3HeavyTile.t2.x, sht3HeavyTile.t2.y);
    // Re-click ШТ-3 card in roster & check 1-AP perim + far right flank roofs
    await clickRosterCardByUid(page, uids.sht3);
    const sht3After2Ap = await page.evaluate((uid) => {
      const app = window.__gzLoop;
      const u = app.state.units.find((x) => x.uid === uid);
      const perim = app.renderer.renderer3d.cache?._map?.get?.('ov:movePerim');
      const t1 = (app.state.highlights?.move || []).find((m) => m.cost === 1 && Math.abs(m.x - u.x) + Math.abs(m.y - u.y) === 1);
      return { ap: u.ap, spent: u.moveApSpentThisTurn || 0, moveLen: (app.state.highlights?.move || []).length, perimVerts: perim?.count || 0, t1 };
    }, uids.sht3);
    const rightFlankRoofBlackPixels = await scanFarFlankRoofsForBlackHoles(page);
    await page.screenshot({ path: path.join(OUT_DIR, '222c_gh_live_overview_sht3_right_flank_after_2ap_step_1ap_perim_and_clean_far_roofs.png') });

    // Real mouse click on adjacent 1-AP cell for ШТ-3 -> succeeds with 0 "Туда за один раз не дойти"!
    const sht3BeforeFinal = await page.evaluate((uid) => {
      const u = window.__gzLoop.state.units.find((x) => x.uid === uid);
      return { x: u.x, y: u.y };
    }, uids.sht3);
    await realMouseMoveAndClickTile(page, sht3After2Ap.t1.x, sht3After2Ap.t1.y);
    const sht3Final = await page.evaluate((uid) => {
      const u = window.__gzLoop.state.units.find((x) => x.uid === uid);
      const toast = document.getElementById('click-feedback-toast');
      const toastTxt = toast && !toast.classList.contains('hidden') ? (toast.textContent || '') : '';
      return { x: u.x, y: u.y, ap: u.ap, spent: u.moveApSpentThisTurn || 0, tooFarToastShown: /за один раз не дойти/i.test(toastTxt) };
    }, uids.sht3);

    const pkh1ActualDelta = Math.round((pkh1Setup.apBefore - pkh1AfterStep.apAfter) * 100) / 100;
    const pkh1ReticleMatchesActualApDelta = Boolean(pkh1HoverBefore.hoverApCost === pkh1ActualDelta && pkh1ActualDelta === 1);
    const farFlankRoofBlackTrianglePixels = leftFlankRoofBlackPixels + rightFlankRoofBlackPixels;

    const metrics = {
      targetUrl: TARGET_URL,
      sht1_overview_4ap_3steps: {
        sht1T1,
        sht1Hover1,
        afterStep1: { ap: sht1After1.ap, spent: sht1After1.spent, moveLen: sht1After1.moveLen, overviewMovePerimVerticesAfterStep1: sht1After1.overviewMovePerimVerticesAfterStep1, overviewReticleVisibleAfterStep1 },
        afterStep2: { ap: sht1After2.ap, spent: sht1After2.spent, moveLen: sht1After2.moveLen, perimVerts: sht1After2.perimVerts },
        afterStep3: sht1After3
      },
      sht2_overview_5ap_3steps: sht2Steps,
      pkh1_overview_honest_cost: {
        apBefore: pkh1Setup.apBefore,
        reticleShownCost: pkh1HoverBefore.hoverApCost,
        actualApDelta: pkh1ActualDelta,
        pkh1ReticleMatchesActualApDelta,
        perimVertsAfterRosterReselect: pkh1AfterReselect.perimVerts,
        moveLenAfterRosterReselect: pkh1AfterReselect.moveLen
      },
      sht3_overview_2ap_plus_1ap: {
        after2ApStep: { ap: sht3After2Ap.ap, spent: sht3After2Ap.spent, moveLen: sht3After2Ap.moveLen, perimVerts: sht3After2Ap.perimVerts },
        movedOnFinal1ApClick: Boolean(sht3Final.x !== sht3BeforeFinal.x || sht3Final.y !== sht3BeforeFinal.y),
        finalAp: sht3Final.ap,
        finalSpent: sht3Final.spent,
        tooFarToastShown: sht3Final.tooFarToastShown
      },
      farFlankRoofBlackTrianglePixels,
      failedRequestsCount: failedRequests.length,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length
    };

    const ok = Boolean(
      sht1After1.ap === 3 &&
      sht1After1.moveLen > 0 &&
      sht1After1.overviewMovePerimVerticesAfterStep1 > 0 &&
      overviewReticleVisibleAfterStep1 &&
      sht1After2.ap === 2 &&
      sht1After2.perimVerts > 0 &&
      sht1After3.ap === 1 &&
      sht1After3.spent === 3 &&
      sht1After3.perimVerts === 0 &&
      sht2Steps.length === 3 &&
      sht2Steps[0].perimVerts > 0 &&
      sht2Steps[1].perimVerts > 0 &&
      sht2Steps[2].ap === 2 &&
      sht2Steps[2].perimVerts === 0 &&
      pkh1ReticleMatchesActualApDelta &&
      pkh1AfterReselect.perimVerts > 0 &&
      sht3After2Ap.ap === 2 &&
      sht3After2Ap.perimVerts > 0 &&
      metrics.sht3_overview_2ap_plus_1ap.movedOnFinal1ApClick &&
      !sht3Final.tooFarToastShown &&
      farFlankRoofBlackTrianglePixels === 0 &&
      failedRequests.length === 0 &&
      consoleErrors.length === 0 &&
      pageErrors.length === 0
    );

    console.log(JSON.stringify({ ok, metrics, failedRequests, consoleErrors, pageErrors }, null, 2));
    process.exitCode = ok ? 0 : 1;
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
