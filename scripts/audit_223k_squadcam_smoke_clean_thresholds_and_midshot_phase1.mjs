import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
function getArg(name, def) {
  const idx = args.indexOf(name);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : def;
}

const TARGET_URL = getArg('--url', 'http://127.0.0.1:8765/');
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_223k_verify'));
const PREFIX = getArg('--prefix', '223k_local');
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function measureFrameStats(page, frames = 75) {
  return page.evaluate((count) => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    const step = (now) => {
      dts.push(now - last);
      last = now;
      if (dts.length >= count) {
        const sorted = dts.slice(6).sort((a, b) => a - b);
        const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] || 0;
        const avg = sorted.reduce((a, b) => a + b, 0) / Math.max(1, sorted.length);
        resolve({ p95FrameMs: +p95.toFixed(2), avgFrameMs: +avg.toFixed(2) });
      } else {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  }), frames);
}

async function clickRosterUnit(page, uid) {
  await page.locator(`#hud6a-squad-strip .hud6a-sq-tile[data-uid="${uid}"]`).first().click();
  await sleep(240);
}

async function sampleScreenshotPatchLuma(page, cx, cy, halfSize = 26) {
  const buf = await page.screenshot({ type: 'png' });
  const b64 = buf.toString('base64');
  return page.evaluate(async ({ b64, cx, cy, halfSize }) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
    const off = document.createElement('canvas');
    off.width = img.width;
    off.height = img.height;
    const ctx = off.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const sx = Math.max(0, Math.round(cx - halfSize));
    const sy = Math.max(0, Math.round(cy - halfSize));
    const sw = Math.min(off.width - sx, halfSize * 2);
    const sh = Math.min(off.height - sy, halfSize * 2);
    const d = ctx.getImageData(sx, sy, sw, sh).data;
    let sum = 0;
    const n = sw * sh;
    for (let i = 0; i < d.length; i += 4) {
      sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    }
    const full = ctx.getImageData(0, 0, off.width, off.height).data;
    let fsum = 0, fn = 0;
    for (let i = 0; i < full.length; i += 64) {
      fsum += 0.2126 * full[i] + 0.7152 * full[i + 1] + 0.0722 * full[i + 2];
      fn++;
    }
    return {
      meanLuma: +(sum / Math.max(1, n)).toFixed(2),
      overallMeanLuma: +(fsum / Math.max(1, fn)).toFixed(2)
    };
  }, { b64, cx, cy, halfSize });
}

async function measureHudOverlaps(page) {
  return page.evaluate(() => {
    const sels = [
      '#hud6a-top-bar', '#hud6a-cam-dock', '#hud6a-minimap-box',
      '#hud6a-bottom-left', '#hud6a-bottom-actions', '#hud6a-squad-strip', '#hud6a-end-turn'
    ];
    const rects = [];
    for (const s of sels) {
      const el = document.querySelector(s);
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 2 && r.height > 2) rects.push({ s, r });
    }
    let overlaps = 0;
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i].r, b = rects[j].r;
        const ox = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
        const oy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        if (ox > 3 && oy > 3) overlaps++;
      }
    }
    const strip = document.querySelector('#hud6a-squad-strip');
    const cards = document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile');
    const scrollPx = strip ? Math.max(0, Math.round(strip.scrollWidth - strip.clientWidth)) : 0;
    return { overlaps, rosterCount: cards.length, scrollPx };
  });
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
  const report = { url: TARGET_URL, ok: false, failures: [], metrics: {} };

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 35000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 30000 });
    await page.evaluate(() => {
      window.__gzLoop.startMatch({
        scenarioId: 'bakhmut',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true,
        skipSeamless: true
      });
    });
    await page.waitForFunction(() => Boolean(
      window.__gzLoop?.inGame &&
      window.__gzLoop?.state?.units?.length > 10 &&
      window.__gzLoop?.renderer?.renderer3d?.available
    ), null, { timeout: 30000 });
    await sleep(600);

    // 1. Full AP check + find ШТ-1 & ПХ-1 UIDs
    const initInfo = await page.evaluate(() => {
      const s = window.__gzLoop.state;
      const allies = s.units.filter((u) => u && u.alive && u.team === 'player' && !u.embarkedInId && u.typeId !== 'hq_bunker');
      const fullAp = allies.every((u) => Math.abs((u.ap || 0) - (u.maxAp || 0)) < 1e-4);
      const st1 = allies.filter((u) => u.typeId === 'ass').sort((a, b) => a.x - b.x)[0];
      const ph1 = allies.filter((u) => u.typeId === 'inf').sort((a, b) => a.x - b.x)[0];
      const tank = allies.find((u) => u.typeId === 'tnk');
      const tankAdj = tank ? allies.find((u) => u.uid !== tank.uid && Math.max(Math.abs(u.x - tank.x), Math.abs(u.y - tank.y)) === 1) : null;
      return {
        alliesCount: allies.length,
        all13UnitsFullMaxApTurn1: allies.length === 13 && fullAp,
        st1Uid: st1?.uid ?? null,
        st1X: st1?.x ?? 1,
        st1Y: st1?.y ?? 13,
        ph1Uid: ph1?.uid ?? null,
        tankUid: tank?.uid ?? null,
        tankAdjUid: tankAdj?.uid ?? null,
        tankAdjX: tankAdj?.x ?? null,
        tankAdjY: tankAdj?.y ?? null,
        tankX: tank?.x ?? null,
        tankY: tank?.y ?? null
      };
    });

    // 2. Measure p95 at 31.0m
    await page.evaluate(() => {
      const cam = window.__gzLoop.renderer.renderer3d.camera;
      cam.distance = cam.goalDistance = 31.0;
    });
    await sleep(260);
    const fps31m = await measureFrameStats(page, 75);
    await page.evaluate(() => {
      const cam = window.__gzLoop.renderer.renderer3d.camera;
      cam.distance = cam.goalDistance = 22.4;
    });
    await sleep(250);

    // 3. NODE 1 — ПХ-1 SquadCam near hedgehogs (no twisted zigzag, no hanging threshold on auto-culled rear building!)
    await clickRosterUnit(page, initInfo.ph1Uid);
    await sleep(300);
    const ovThreshCountBefore = await page.evaluate(() => (window.__gzLoop.renderer.renderer3d._lastBuildingEntryThresholds || []).length);

    await page.keyboard.press('KeyV');
    await sleep(650);
    await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      if (r3d._squadCam) {
        // Match the 223j ПХ-1 east-facing street angle next to hedgehogs & rear auto-culled building
        r3d._squadCam.orbitYawOffset = 0;
        r3d._squadCam.yaw = -Math.PI * 0.5;
        r3d._squadCam.goalYaw = -Math.PI * 0.5;
      }
    });
    await sleep(550);

    const ph1SqAudit = await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const list = r3d._lastBuildingEntryThresholds || [];
      let culledThresholds = 0;
      for (const th of list) {
        const bRec = r3d.getBuildingCutRec?.(th.bldgGx, th.bldgGy);
        if (bRec && (bRec.currentCut || 0) > 0.5) culledThresholds++;
      }
      return {
        twistedOrInvertedThresholdTrisCount: r3d._lastTwistedOrInvertedThresholdTrisCount ?? 0,
        maxGlyphDimDiffM: r3d._lastMaxThresholdGlyphDimDiffM ?? 0,
        propAndHedgehogOverlapCount: r3d._lastPropAndHedgehogOverlapCount ?? 0,
        thresholdsOnAutoCulledRearBuildingsInSquadCam: culledThresholds + (r3d._lastThresholdsOnAutoCulledCount ?? 0)
      };
    });

    const shotPh1 = path.join(OUT_DIR, `${PREFIX}_squadcam_ph1_clean_hedgehogs_no_culled_threshold_1080p.png`);
    await page.screenshot({ path: shotPh1 });

    // Exit SquadCam and verify perimMaskCacheKey restored overview thresholds
    await page.keyboard.press('KeyV');
    await sleep(550);
    const ovThreshCountAfter = await page.evaluate(() => (window.__gzLoop.renderer.renderer3d._lastBuildingEntryThresholds || []).length);
    const overviewThresholdsRestoredAfterSquadCam = ovThreshCountAfter > 0 && ovThreshCountAfter >= ovThreshCountBefore;

    // 4. NODE 2 — Direct SquadCam view on 3D Smoke AND clean side `dirX = ±1` thresholds on ШТ-1!
    await clickRosterUnit(page, initInfo.st1Uid);
    await sleep(300);

    // Find an open street tile 3 tiles north of ШТ-1 (or along the north avenue corridor between visible buildings)
    const smokeTargetTile = await page.evaluate(({ st1X, st1Y }) => {
      const s = window.__gzLoop.state;
      // Check street corridor directly north of ШТ-1 (same x or x+1, y = st1Y - 3)
      const cands = [
        { x: st1X, y: Math.max(2, st1Y - 3) },
        { x: st1X + 1, y: Math.max(2, st1Y - 3) },
        { x: st1X, y: Math.max(2, st1Y - 2) },
        { x: st1X + 2, y: Math.max(2, st1Y - 3) }
      ];
      for (const c of cands) {
        const tl = s.grid?.[c.y]?.[c.x];
        if (tl && tl.type !== 'building' && tl.type !== 'urban_block' && tl.type !== 'water') {
          return c;
        }
      }
      return { x: st1X, y: Math.max(2, st1Y - 3) };
    }, initInfo);

    // Enter SquadCam on ШТ-1 and aim DIRECTLY at smokeTargetTile!
    await page.keyboard.press('KeyV');
    await sleep(650);
    const sqCamSmokePtBefore = await page.evaluate(({ x, y, st1X, st1Y }) => {
      const app = window.__gzLoop;
      const r3d = app.renderer.renderer3d;
      if (r3d._squadCam) {
        const dx = (x + 0.5) * 2.0 - (st1X + 0.5) * 2.0;
        const dz = (y + 0.5) * 2.0 - (st1Y + 0.5) * 2.0;
        // Camera looks in (-sin(yaw), -cos(yaw)) -> yaw = atan2(-dx, -dz)
        const yaw = Math.atan2(-dx, -dz);
        r3d._squadCam.orbitYawOffset = 0;
        r3d._squadCam.yaw = yaw;
        r3d._squadCam.goalYaw = yaw;
      }
      return null;
    }, { ...smokeTargetTile, st1X: initInfo.st1X, st1Y: initInfo.st1Y });
    await sleep(500);

    const sqSmokeProj = await page.evaluate(({ x, y }) => {
      const app = window.__gzLoop;
      const r3d = app.renderer.renderer3d;
      const sp = r3d.projectTileToScreen(app.state, x, y, 0.72);
      const vw = r3d.viewW || 1920;
      const vh = r3d.viewH || 1080;
      return sp ? { x: sp.x, y: sp.y, xNorm: +(sp.x / vw).toFixed(4), yNorm: +(sp.y / vh).toFixed(4) } : null;
    }, smokeTargetTile);
    if (!sqSmokeProj) throw new Error('Smoke tile not projected in SquadCam!');

    // Baseline street luma in SquadCam BEFORE smoke
    const sqLumaBefore = await sampleScreenshotPatchLuma(page, sqSmokeProj.x, sqSmokeProj.y, 34);

    // Activate smoke on smokeTargetTile!
    await page.evaluate(({ x, y }) => {
      const s = window.__gzLoop.state;
      if (!Array.isArray(s.smokeTiles)) s.smokeTiles = [];
      s.smokeTiles.push({ x, y, team: 'player', expiresTurn: (s.turn || 1) + 2, turnsLeft: 2 });
    }, smokeTargetTile);
    await sleep(380);

    const sqLumaAfter = await sampleScreenshotPatchLuma(page, sqSmokeProj.x, sqSmokeProj.y, 34);
    const sqSideThreshAudit = await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3d = app.renderer.renderer3d;
      const vw = r3d.viewW || 1920;
      const vh = r3d.viewH || 1080;
      const list = r3d._lastBuildingEntryThresholds || [];
      let visibleSideDirX = 0;
      for (const th of list) {
        if (Math.abs(th.dirX) !== 1) continue;
        const sp = r3d.camera?.projectToScreen?.(th.wx, th.wy, th.wz, vw, vh);
        if (sp && sp.visible && sp.x > 40 && sp.x < vw - 40 && sp.y > 90 && sp.y < vh - 120) {
          visibleSideDirX++;
        }
      }
      return {
        visibleSideThresholdsDirXInSquadCam: visibleSideDirX,
        twistedOrInvertedThresholdTrisCount: r3d._lastTwistedOrInvertedThresholdTrisCount ?? 0,
        maxGlyphDimDiffM: r3d._lastMaxThresholdGlyphDimDiffM ?? 0,
        propAndHedgehogOverlapCount: r3d._lastPropAndHedgehogOverlapCount ?? 0
      };
    });

    // Screenshot #1: SquadCam looking DIRECTLY at 3D smoke cloud + clean side dirX=±1 thresholds!
    const shotSqSmoke = path.join(OUT_DIR, `${PREFIX}_squadcam_direct_smoke_and_clean_side_thresholds_1080p.png`);
    await page.screenshot({ path: shotSqSmoke });

    // Exit SquadCam -> Overview smoke verification + p95WithSmoke + Screenshot #3
    await page.keyboard.press('KeyV');
    await sleep(550);
    await page.evaluate(({ x, y }) => {
      const app = window.__gzLoop;
      app._focusOverviewOnTileOptical?.(app.state, x, y, true, 0.45, 0.045);
      app.renderer.renderer3d.camera.distance = app.renderer.renderer3d.camera.goalDistance = 20.5;
    }, smokeTargetTile);
    await sleep(320);

    const ovSmokeProj = await page.evaluate(({ x, y }) => {
      const app = window.__gzLoop;
      return app.renderer.renderer3d.projectTileToScreen(app.state, x, y, 0.35);
    }, smokeTargetTile);
    const ovSmokeAfter = await sampleScreenshotPatchLuma(page, ovSmokeProj.x, ovSmokeProj.y, 28);
    const smokeTextLabels = await page.evaluate(() => {
      const app = window.__gzLoop;
      const p2d = (app.renderer._lastTextPlates || []).filter((p) => p && /ДЫМ|SMOKE/i.test(String(p.text || ''))).length;
      const dom = Array.from(document.querySelectorAll('*')).filter((el) => {
        if (el.children.length > 0) return false;
        if (!/ДЫМ\s*СКРЫТИЯ/i.test((el.textContent || '').trim())) return false;
        const cs = getComputedStyle(el);
        return cs.display !== 'none' && cs.visibility !== 'hidden';
      }).length;
      return p2d + dom;
    });
    const fpsWithSmoke = await measureFrameStats(page, 75);

    const shotOvSmoke = path.join(OUT_DIR, `${PREFIX}_overview_soft_3d_smoke_1080p.png`);
    await page.screenshot({ path: shotOvSmoke });

    // Clear smoke tile before cutaway & enemy turn
    await page.evaluate(() => { window.__gzLoop.state.smokeTiles = []; });
    await sleep(200);

    // 5. Real mouse click on `#hud6a-dock-cutaway` (`[B]`) -> 46 playable cut, 0 outskirts cut + Screenshot #5
    await clickRosterUnit(page, initInfo.st1Uid);
    await sleep(250);
    await page.locator('#hud6a-dock-cutaway').click();
    await sleep(450);
    const cutBResult = await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      let playableCut = 0, outskirtsCut = 0, outskirtsTotal = 0;
      for (const b of (r3d._buildings || [])) {
        if (!b) continue;
        const isCut = (b.currentCut || 0) > 0.5 || Boolean(b.wantCut);
        if (b.isOutskirts) {
          outskirtsTotal++;
          if (isCut) outskirtsCut++;
        } else if (isCut) {
          playableCut++;
        }
      }
      return { playableBuildingsCutCount: playableCut, outskirtsCutByGlobalToggleBCount: outskirtsCut, outskirtsTotal };
    });
    const shotCutB = path.join(OUT_DIR, `${PREFIX}_cutaway_b_46_playable_0_outskirts_1080p.png`);
    await page.screenshot({ path: shotCutB });
    await page.locator('#hud6a-dock-cutaway').click();
    await sleep(350);

    // 6. Rotation cleanliness check (`visibleSwapBadgesOnRotatedPair === 0`, `rotatedNeighborTileInMovePerim === false`)
    let rotCheck = { visibleSwapBadgesOnRotatedPair: 0, rotatedNeighborTileInMovePerim: false };
    if (initInfo.tankUid != null && initInfo.tankAdjUid != null) {
      await clickRosterUnit(page, initInfo.tankUid);
      await page.evaluate(({ x, y }) => {
        window.__gzLoop._focusOverviewOnTileOptical?.(window.__gzLoop.state, x, y, true);
      }, { x: initInfo.tankX, y: initInfo.tankY });
      await sleep(320);
      const ptAdj = await page.evaluate(({ x, y }) => (
        window.__gzLoop.renderer.renderer3d.projectTileToScreen(window.__gzLoop.state, x, y, 0.3)
      ), { x: initInfo.tankAdjX, y: initInfo.tankAdjY });
      await page.mouse.click(ptAdj.x, ptAdj.y);
      await sleep(550);
      const ptNewAdj = await page.evaluate(({ x, y }) => (
        window.__gzLoop.renderer.renderer3d.projectTileToScreen(window.__gzLoop.state, x, y, 0.3)
      ), { x: initInfo.tankX, y: initInfo.tankY });
      await page.mouse.move(ptNewAdj.x, ptNewAdj.y);
      await sleep(220);
      rotCheck = await page.evaluate(({ ax, ay }) => {
        const app = window.__gzLoop;
        const r = app.renderer;
        const r3d = r.renderer3d;
        const gW = app.state.width;
        const inPerim = r3d._scratchFlatPerimMask ? r3d._scratchFlatPerimMask[ay * gW + ax] === 1 : false;
        const swapFloats = (r.floatingTexts || []).filter((ft) => ft && String(ft.text || '').includes('РОТАЦИЯ')).length;
        return {
          visibleSwapBadgesOnRotatedPair: (r._lastVisibleSwapBadgesCount || 0) + swapFloats,
          rotatedNeighborTileInMovePerim: inPerim
        };
      }, { ax: initInfo.tankX, ay: initInfo.tankY });
    }

    // 7. NODE 3 — Honest Mid-Shot Capture of Enemy Turn Phase 1 Flank Strike on ШТ-1!
    await page.evaluate(({ st1Uid }) => {
      const app = window.__gzLoop;
      const s = app.state;
      const st1 = s.units.find((u) => u && u.uid === st1Uid);
      const enemies = s.units.filter((u) => u && u.alive && u.team === 'enemy');
      const findFreeNear = (bx, by, minD, maxD) => {
        for (let r = minD; r <= maxD; r++) {
          for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
              const tx = bx + dx, ty = by + dy;
              if (tx < 1 || ty < 1 || tx >= s.width - 1 || ty >= s.height - 1) continue;
              const tl = s.grid?.[ty]?.[tx];
              if (!tl || tl.type === 'water' || tl.type === 'urban_block' || tl.type === 'building') continue;
              if (s.units.some((u) => u.alive && u.x === tx && u.y === ty)) continue;
              return { x: tx, y: ty };
            }
          }
        }
        return null;
      };
      if (st1 && enemies.length >= 3) {
        const directShooter = enemies.find((e) => e.typeId === 'ass' || e.typeId === 'inf' || e.typeId === 'tnk' || e.typeId === 'apc') || enemies[0];
        const p1 = findFreeNear(st1.x + 2, st1.y, 0, 1) || findFreeNear(st1.x, st1.y - 1, 0, 1);
        if (p1 && directShooter) {
          directShooter.x = p1.x; directShooter.y = p1.y;
          directShooter.spotted = true;
          directShooter.concealedFor = { player: false, enemy: false };
          directShooter.ap = directShooter.maxAp;
          directShooter.ammo = Math.max(3, directShooter.ammo || 3);
          st1.spotted = true;
          if (s.fog?.enemy?.[st1.y]) s.fog.enemy[st1.y][st1.x] = 0;
        }
        const movers = enemies.filter((e) => e !== directShooter && (e.typeId === 'inf' || e.typeId === 'ass' || e.typeId === 'atg'));
        const p2 = findFreeNear(Math.min(s.width - 5, st1.x + 5), Math.max(3, st1.y - 4), 0, 2);
        if (p2 && movers[0]) {
          movers[0].x = p2.x; movers[0].y = p2.y;
          movers[0].spotted = true;
          movers[0].concealedFor = { player: false, enemy: false };
          movers[0].ap = movers[0].maxAp;
          const p3 = findFreeNear(p2.x + 1, p2.y, 0, 1);
          if (p3 && movers[1]) {
            movers[1].x = p3.x; movers[1].y = p3.y;
            movers[1].spotted = true;
            movers[1].concealedFor = { player: false, enemy: false };
            movers[1].ap = movers[1].maxAp;
          }
        }
        for (let y = Math.max(0, st1.y - 8); y <= Math.min(s.height - 1, st1.y + 2); y++) {
          for (let x = 0; x < s.width; x++) {
            if (s.fog?.player?.[y]) s.fog.player[y][x] = 0;
          }
        }
        for (let i = 0; i < Math.min(5, enemies.length); i++) {
          enemies[i].spotted = true;
          enemies[i].concealedFor = { player: false, enemy: false };
        }
      }
      // Deliberately pan camera to FAR EAST before End Turn so Phase 1 MUST pan across to left-flank ШТ-1!
      const r3d = app.renderer.renderer3d;
      r3d.camera.targetX = r3d.camera.goalX = (s.width - 3) * 2.0;
      r3d.camera.targetZ = r3d.camera.goalZ = (s.height - 3) * 2.0;
      r3d.camera.distance = r3d.camera.goalDistance = 22.4;
      r3d.camera.yaw = r3d.camera.goalYaw = 0;
    }, initInfo);
    await sleep(280);

    const shotMid = path.join(OUT_DIR, `${PREFIX}_enemy_phase1_flank_strike_midshot_centered_1080p.png`);
    let midShotMetrics = null;
    await page.locator('#hud6a-end-turn').click();

    const tStart = Date.now();
    while (Date.now() - tStart < 30000) {
      const snap = await page.evaluate(({ st1Uid }) => {
        const app = window.__gzLoop;
        const tel = app._lastEnemyTurnTelemetry;
        const r3d = app.renderer?.renderer3d;
        const dir = r3d?._enemyDirectorActive;
        const p1Sample = (tel?.strikeScreenSamples || []).find((x) => x.aiPhase === 1 && (x.targetUid === st1Uid || x.toX <= 5));
        const inPhase1Shot = Boolean(
          tel &&
          tel.currentAiPhase === 1 &&
          (p1Sample || (dir && dir.beat2Fired && dir.targetUid === st1Uid))
        );
        return {
          turn: app.state?.turn || 1,
          activeTeam: app.state?.activeTeam,
          aiRunning: Boolean(app.aiRunning),
          inPhase1Shot
        };
      }, initInfo);

      if (!midShotMetrics && snap.inPhase1Shot) {
        await sleep(140);
        midShotMetrics = await page.evaluate(({ st1Uid }) => {
          const app = window.__gzLoop;
          const s = app.state;
          const tel = app._lastEnemyTurnTelemetry || {};
          const r = app.renderer;
          const r3d = r?.renderer3d;
          const st1 = s.units.find((u) => u && u.uid === st1Uid);
          const sp = st1 ? r3d.projectTileToScreen(s, st1.x, st1.y, 0.35) : null;
          const vw = r3d.viewW || 1920;
          const vh = r3d.viewH || 1080;
          const bannerEl = document.querySelector('#enemy-turn-banner, .enemy-turn-banner, #hud6a-enemy-banner');
          const bannerVis = Boolean(
            (bannerEl && getComputedStyle(bannerEl).display !== 'none' && parseFloat(getComputedStyle(bannerEl).opacity) > 0.1) ||
            document.body.textContent.includes('ХОД ПРОТИВНИКА')
          );
          const hasVfx = Boolean(
            (r3d._vfx3d?.particles?.length || 0) > 0 ||
            (r3d._projectiles3d?.length || 0) > 0 ||
            (r3d._enemyDirectorActive && r3d._enemyDirectorActive.beat2Fired) ||
            (r.floatingTexts || []).some((ft) => ft && /-\d+|УРОН|DMG|ПОПАД/i.test(String(ft.text || '')))
          );
          return {
            capturedDuringAiPhase: tel.currentAiPhase ?? 0,
            enemyTurnBannerVisibleAtShot: bannerVis,
            shotFrameTargetXNorm: sp ? +(sp.x / vw).toFixed(4) : null,
            shotFrameTargetYNorm: sp ? +(sp.y / vh).toFixed(4) : null,
            activeCombatVfxOrDamagePopupAtShot: hasVfx
          };
        }, initInfo);
        await page.screenshot({ path: shotMid });
      }
      if (snap.turn >= 2 && snap.activeTeam === 'player' && !snap.aiRunning) break;
      await sleep(45);
    }
    if (!midShotMetrics) {
      await page.screenshot({ path: shotMid });
      midShotMetrics = {
        capturedDuringAiPhase: 0,
        enemyTurnBannerVisibleAtShot: false,
        shotFrameTargetXNorm: null,
        shotFrameTargetYNorm: null,
        activeCombatVfxOrDamagePopupAtShot: false
      };
    }
    await sleep(350);

    const enemyEndAudit = await page.evaluate(() => {
      const app = window.__gzLoop;
      const tel = app._lastEnemyTurnTelemetry || {};
      const actions = tel.actions || [];
      let seenPhase2 = false, phaseOrderViolations = 0, phase1Strikes = 0, phase2Moves = 0;
      for (const a of actions) {
        if (a.aiPhase === 2) {
          seenPhase2 = true;
          if (a.type === 'move') phase2Moves++;
        } else if (a.aiPhase === 1) {
          if (a.type === 'fire') phase1Strikes++;
          if (seenPhase2) phaseOrderViolations++;
        }
      }
      const holds = tel.visibleStrikeHoldsMs || [];
      return {
        twoPhaseEnemyOrderVerified: phaseOrderViolations === 0 && phase1Strikes >= 1,
        phase1Strikes,
        phase2Moves,
        phaseOrderViolations,
        fowCameraPanCount: tel.fowCameraPanCount ?? 0,
        visibleEnemyStrikeHoldMs: holds.length ? Math.min(...holds) : 0,
        visibleMoveCalmHeldCount: tel.visibleMoveCalmHeldCount ?? 0,
        maxCameraDriftDuringInFrameMarchM: tel.maxCameraDriftDuringInFrameMarchM ?? 0
      };
    });

    // 8. HUD 1080p & 720p
    const hud1080 = await measureHudOverlaps(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(280);
    const hud720 = await measureHudOverlaps(page);

    const squadCamSmokeLumaDelta = +(sqLumaAfter.meanLuma - sqLumaBefore.meanLuma).toFixed(2);

    report.metrics = {
      all13UnitsFullMaxApTurn1: initInfo.all13UnitsFullMaxApTurn1,
      p95FrameMsAt31m: fps31m.p95FrameMs,
      p95FrameMsWithSmoke: fpsWithSmoke.p95FrameMs,
      twistedOrInvertedThresholdTrisCount: Math.max(ph1SqAudit.twistedOrInvertedThresholdTrisCount, sqSideThreshAudit.twistedOrInvertedThresholdTrisCount),
      maxGlyphDimDiffM: Math.max(ph1SqAudit.maxGlyphDimDiffM, sqSideThreshAudit.maxGlyphDimDiffM),
      propAndHedgehogOverlapCount: Math.max(ph1SqAudit.propAndHedgehogOverlapCount, sqSideThreshAudit.propAndHedgehogOverlapCount),
      thresholdsOnAutoCulledRearBuildingsInSquadCam: ph1SqAudit.thresholdsOnAutoCulledRearBuildingsInSquadCam,
      overviewThresholdsRestoredAfterSquadCam,
      squadCamSmokeXNorm: sqSmokeProj.xNorm,
      squadCamSmokeYNorm: sqSmokeProj.yNorm,
      squadCamSmokeBeforeLuma: sqLumaBefore.meanLuma,
      squadCamSmokePatchLuma: sqLumaAfter.meanLuma,
      squadCamSmokeLumaDelta,
      visibleSideThresholdsDirXInSquadCam: sqSideThreshAudit.visibleSideThresholdsDirXInSquadCam,
      overviewSmokePatchMeanLuma: ovSmokeAfter.meanLuma,
      overviewMeanLumaWithSmoke: ovSmokeAfter.overallMeanLuma,
      smokeMapTextLabelsCount: smokeTextLabels,
      ...cutBResult,
      ...rotCheck,
      ...midShotMetrics,
      ...enemyEndAudit,
      hudOverlapCount1080: hud1080.overlaps,
      hudOverlapCount720: hud720.overlaps,
      rosterTotalCardsCount: hud1080.rosterCount,
      rosterHorizontalScrollPx: hud1080.scrollPx,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length,
      screenshots: [shotSqSmoke, shotPh1, shotOvSmoke, shotMid, shotCutB]
    };

    const m = report.metrics;
    const f = report.failures;
    if (!m.all13UnitsFullMaxApTurn1) f.push('all13UnitsFullMaxApTurn1 !== true');
    if (m.twistedOrInvertedThresholdTrisCount !== 0) f.push(`twistedOrInvertedThresholdTrisCount=${m.twistedOrInvertedThresholdTrisCount}`);
    if (m.maxGlyphDimDiffM >= 0.001) f.push(`maxGlyphDimDiffM=${m.maxGlyphDimDiffM}`);
    if (m.propAndHedgehogOverlapCount !== 0) f.push(`propAndHedgehogOverlapCount=${m.propAndHedgehogOverlapCount}`);
    if (m.thresholdsOnAutoCulledRearBuildingsInSquadCam !== 0) f.push(`thresholdsOnAutoCulledRearBuildingsInSquadCam=${m.thresholdsOnAutoCulledRearBuildingsInSquadCam}`);
    if (!m.overviewThresholdsRestoredAfterSquadCam) f.push('overviewThresholdsRestoredAfterSquadCam !== true');
    if (m.squadCamSmokeXNorm < 0.38 || m.squadCamSmokeXNorm > 0.62) f.push(`squadCamSmokeXNorm=${m.squadCamSmokeXNorm}`);
    if (m.squadCamSmokeYNorm < 0.34 || m.squadCamSmokeYNorm > 0.64) f.push(`squadCamSmokeYNorm=${m.squadCamSmokeYNorm}`);
    if (m.squadCamSmokeLumaDelta < 7.0) f.push(`squadCamSmokeLumaDelta=${m.squadCamSmokeLumaDelta} < 7.0`);
    if (m.squadCamSmokePatchLuma > 74) f.push(`squadCamSmokePatchLuma=${m.squadCamSmokePatchLuma} > 74`);
    if (m.overviewSmokePatchMeanLuma < 53 || m.overviewSmokePatchMeanLuma > 74) f.push(`overviewSmokePatchMeanLuma=${m.overviewSmokePatchMeanLuma}`);
    if (m.smokeMapTextLabelsCount !== 0) f.push(`smokeMapTextLabelsCount=${m.smokeMapTextLabelsCount}`);
    if (m.visibleSideThresholdsDirXInSquadCam < 1) f.push(`visibleSideThresholdsDirXInSquadCam=${m.visibleSideThresholdsDirXInSquadCam}`);
    if (m.playableBuildingsCutCount !== 46) f.push(`playableBuildingsCutCount=${m.playableBuildingsCutCount} !== 46`);
    if (m.outskirtsCutByGlobalToggleBCount !== 0) f.push(`outskirtsCutByGlobalToggleBCount=${m.outskirtsCutByGlobalToggleBCount}`);
    if (m.visibleSwapBadgesOnRotatedPair !== 0) f.push(`visibleSwapBadgesOnRotatedPair=${m.visibleSwapBadgesOnRotatedPair}`);
    if (m.rotatedNeighborTileInMovePerim !== false) f.push('rotatedNeighborTileInMovePerim !== false');
    if (m.capturedDuringAiPhase !== 1) f.push(`capturedDuringAiPhase=${m.capturedDuringAiPhase}`);
    if (!m.enemyTurnBannerVisibleAtShot) f.push('enemyTurnBannerVisibleAtShot !== true');
    if (m.shotFrameTargetXNorm == null || m.shotFrameTargetXNorm < 0.38 || m.shotFrameTargetXNorm > 0.62) f.push(`shotFrameTargetXNorm=${m.shotFrameTargetXNorm}`);
    if (m.shotFrameTargetYNorm == null || m.shotFrameTargetYNorm < 0.36 || m.shotFrameTargetYNorm > 0.62) f.push(`shotFrameTargetYNorm=${m.shotFrameTargetYNorm}`);
    if (!m.activeCombatVfxOrDamagePopupAtShot) f.push('activeCombatVfxOrDamagePopupAtShot !== true');
    if (!m.twoPhaseEnemyOrderVerified || m.phaseOrderViolations !== 0) f.push(`phaseOrderViolations=${m.phaseOrderViolations}`);
    if (m.fowCameraPanCount !== 0) f.push(`fowCameraPanCount=${m.fowCameraPanCount}`);
    if (m.visibleMoveCalmHeldCount < 1) f.push(`visibleMoveCalmHeldCount=${m.visibleMoveCalmHeldCount}`);
    if (m.maxCameraDriftDuringInFrameMarchM >= 0.02) f.push(`maxCameraDriftDuringInFrameMarchM=${m.maxCameraDriftDuringInFrameMarchM}`);
    if (m.p95FrameMsAt31m > 17.0) f.push(`p95FrameMsAt31m=${m.p95FrameMsAt31m}`);
    if (m.p95FrameMsWithSmoke > 17.0) f.push(`p95FrameMsWithSmoke=${m.p95FrameMsWithSmoke}`);
    if (m.hudOverlapCount1080 !== 0 || m.hudOverlapCount720 !== 0) f.push(`hudOverlaps=${m.hudOverlapCount1080}/${m.hudOverlapCount720}`);
    if (m.consoleErrorsCount !== 0 || m.pageErrorsCount !== 0) f.push(`errors=${m.consoleErrorsCount}/${m.pageErrorsCount}`);

    report.ok = f.length === 0;
    fs.writeFileSync(path.join(OUT_DIR, `${PREFIX}_audit_report.json`), JSON.stringify(report, null, 2));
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
