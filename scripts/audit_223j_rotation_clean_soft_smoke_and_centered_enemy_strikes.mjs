import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
function getArg(name, def) {
  const idx = args.indexOf(name);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : def;
}

const TARGET_URL = getArg('--url', 'http://127.0.0.1:8765/');
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_223j_verify'));
const PREFIX = getArg('--prefix', '223j_local');
fs.mkdirSync(OUT_DIR, { recursive: true });

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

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
  const loc = page.locator(`#hud6a-squad-strip .hud6a-sq-tile[data-uid="${uid}"]`).first();
  await loc.click();
  await sleep(220);
}

async function measureHudOverlaps(page) {
  return page.evaluate(() => {
    const sels = [
      '#hud6a-top-bar', '#hud6a-cam-dock', '#hud6a-minimap-box',
      '#hud6a-bottom-left', '#hud6a-bottom-actions', '#hud6a-roster-strip', '#hud6a-end-turn'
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

async function sampleCanvasPatchLuma(page, cx, cy, halfSize = 26) {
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
    let fsum = 0;
    let fn = 0;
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

    // 1. Full AP on Turn 1 + Entry Thresholds + [B] Cutaway isolation + p95 @ 31m
    const turn1Check = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const allies = s.units.filter((u) => u && u.alive && u.team === 'player' && !u.embarkedInId && u.typeId !== 'hq_bunker');
      const fullAp = allies.every((u) => Math.abs((u.ap || 0) - (u.maxAp || 0)) < 1e-4);
      const st1 = allies.find((u) => u.typeId === 'ass' && u.x <= 6) || allies.find((u) => u.typeId === 'ass');
      return {
        alliesCount: allies.length,
        all13UnitsFullMaxApTurn1: allies.length === 13 && fullAp,
        st1Uid: st1?.uid ?? null,
        st1Ap: st1 ? `${st1.ap}/${st1.maxAp}` : 'n/a'
      };
    });
    if (turn1Check.st1Uid != null) await clickRosterUnit(page, turn1Check.st1Uid);
    await sleep(300);
    const threshAndB = await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const list = r3d._lastBuildingEntryThresholds || [];
      const byCell = new Map();
      for (const th of list) {
        const k = `${th.bldgGx},${th.bldgGy}`;
        byCell.set(k, (byCell.get(k) || 0) + 1);
      }
      let maxPerCell = 0;
      for (const c of byCell.values()) if (c > maxPerCell) maxPerCell = c;
      const propOverlap = r3d._lastPropOverlapThresholdsCount ?? 0;
      return { maxThresholdsPerBuildingCell: maxPerCell, propOverlapThresholdsCount: propOverlap };
    });

    // Toggle [B] briefly to confirm outskirts remain solid
    await page.keyboard.press('KeyB');
    await sleep(350);
    const cutBCheck = await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const bldgs = r3d._buildings || [];
      let playableCut = 0;
      let outskirtsCut = 0;
      for (const b of bldgs) {
        if (!b) continue;
        if (b.isOutskirts) {
          if (b._cutActive) outskirtsCut++;
        } else if (b._cutActive) {
          playableCut++;
        }
      }
      return { playableCut, outskirtsCutByGlobalToggleBCount: outskirtsCut };
    });
    await page.keyboard.press('KeyB');
    await sleep(250);

    // Measure p95 at maxDist 31.0m
    await page.evaluate(() => {
      const cam = window.__gzLoop.renderer.renderer3d.camera;
      cam.distance = cam.goalDistance = 31.0;
    });
    await sleep(250);
    const fps31m = await measureFrameStats(page, 48);
    await page.evaluate(() => {
      const cam = window.__gzLoop.renderer.renderer3d.camera;
      cam.distance = cam.goalDistance = 22.4;
    });
    await sleep(250);

    // 2. NODE 1 — Clean `⇄ РОТАЦИЯ` & `ov:movePerim` after 1st swap
    const pairInfo = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const allies = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker' && !u.embarkedInId);
      // Prefer ТНК-1 and its adjacent friendly neighbor
      const tank = allies.find((u) => u.typeId === 'tnk');
      let uA = null, uB = null;
      if (tank) {
        const adj = allies.find((u) => u.uid !== tank.uid && Math.max(Math.abs(u.x - tank.x), Math.abs(u.y - tank.y)) === 1);
        if (adj) { uA = tank; uB = adj; }
      }
      if (!uA) {
        outer: for (const a of allies) {
          for (const b of allies) {
            if (a.uid === b.uid) continue;
            if (Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) === 1) {
              uA = a; uB = b; break outer;
            }
          }
        }
      }
      if (!uA || !uB) return null;
      return {
        uidA: uA.uid, typeA: uA.typeId, ax: uA.x, ay: uA.y,
        uidB: uB.uid, typeB: uB.typeId, bx: uB.x, by: uB.y
      };
    });
    if (!pairInfo) throw new Error('No adjacent friendly pair found for rotation test');
    await clickRosterUnit(page, pairInfo.uidA);
    await page.evaluate(({ ax, ay }) => {
      const app = window.__gzLoop;
      app._focusOverviewOnTileOptical?.(app.state, ax, ay, true);
    }, pairInfo);
    await sleep(400);

    // Project B to screen and hover BEFORE rotation
    const ptB_before = await page.evaluate(({ bx, by }) => {
      const app = window.__gzLoop;
      return app.renderer.renderer3d.projectTileToScreen(app.state, bx, by, 0.3);
    }, pairInfo);
    await page.mouse.move(ptB_before.x, ptB_before.y);
    await sleep(220);

    const beforeRot = await page.evaluate(({ bx, by }) => {
      const app = window.__gzLoop;
      const r = app.renderer;
      const r3d = r.renderer3d;
      const gW = app.state.width;
      const inPerim = r3d._scratchFlatPerimMask ? r3d._scratchFlatPerimMask[by * gW + bx] === 1 : false;
      const inSwapHl = Array.isArray(app.state.highlights?.swap) && app.state.highlights.swap.some((c) => c.x === bx && c.y === by);
      return {
        swapBadgeVisibleBeforeRotation: Boolean(r._lastVisibleSwapBadgesCount > 0 || r._lastSwapTooltipRendered?.kind === 'swap'),
        neighborInPerimBefore: inPerim,
        neighborInSwapHlBefore: inSwapHl
      };
    }, pairInfo);

    // Click B to perform 1st rotation!
    await page.mouse.click(ptB_before.x, ptB_before.y);
    await sleep(600);

    // After 1st rotation, A is at (bx, by) and B is at (ax, ay)!
    // Hover B at its NEW position (ax, ay)
    const ptB_after = await page.evaluate(({ ax, ay }) => {
      const app = window.__gzLoop;
      return app.renderer.renderer3d.projectTileToScreen(app.state, ax, ay, 0.3);
    }, pairInfo);
    await page.mouse.move(ptB_after.x, ptB_after.y);
    await sleep(250);

    const afterRotHover = await page.evaluate(({ uidA, uidB, ax, ay }) => {
      const app = window.__gzLoop;
      const s = app.state;
      const uA = s.units.find((u) => u.uid === uidA);
      const uB = s.units.find((u) => u.uid === uidB);
      const r = app.renderer;
      const r3d = r.renderer3d;
      const gW = s.width;
      const inPerim = r3d._scratchFlatPerimMask ? r3d._scratchFlatPerimMask[ay * gW + ax] === 1 : false;
      const swapFloats = (r.floatingTexts || []).filter((ft) => ft && String(ft.text || '').includes('РОТАЦИЯ')).length;
      const visSwapBadges = (r._lastVisibleSwapBadgesCount || 0) + swapFloats;
      return {
        firstRotationSucceeded: Boolean(uA && uB && uA.x !== ax && uB.x === ax && uB.y === ay && uA.rotatedThisTurn && uB.rotatedThisTurn),
        visibleSwapBadgesOnRotatedPair: visSwapBadges,
        rotatedNeighborTileInMovePerim: inPerim,
        uAApRemaining: uA?.ap ?? 0
      };
    }, pairInfo);

    // Click B again at (ax, ay) to verify 2nd rotation is blocked + toast appears below cam dock!
    await page.mouse.click(ptB_after.x, ptB_after.y);
    await sleep(260);
    const afterSecondClick = await page.evaluate(({ uidA, uidB, ax, ay }) => {
      const app = window.__gzLoop;
      const s = app.state;
      const uA = s.units.find((u) => u.uid === uidA);
      const uB = s.units.find((u) => u.uid === uidB);
      const dock = document.querySelector('#hud6a-cam-dock');
      const toast = document.querySelector('#click-feedback-toast');
      const dockR = dock ? dock.getBoundingClientRect() : null;
      const toastR = toast ? toast.getBoundingClientRect() : null;
      const toastText = toast ? toast.textContent.trim() : '';
      const toastVisible = Boolean(toast && getComputedStyle(toast).display !== 'none' && parseFloat(getComputedStyle(toast).opacity) > 0.1 && toastR && toastR.height > 4);
      const gap = (dockR && toastR) ? Math.round(toastR.top - dockR.bottom) : -999;
      const r = app.renderer;
      const swapFloats = (r.floatingTexts || []).filter((ft) => ft && String(ft.text || '').includes('РОТАЦИЯ')).length;
      return {
        secondRotationBlocked: Boolean(uB && uB.x === ax && uB.y === ay && uA && (uA.x !== ax || uA.y !== ay)),
        toastVisible,
        toastText,
        toastGapBelowCamDockPx: gap,
        visibleSwapBadgesAfterSecondClick: (r._lastVisibleSwapBadgesCount || 0) + swapFloats
      };
    }, pairInfo);

    // Screenshot #1: Immediately after 1st rotation + 2nd click blocked toast (no swap badge, clean perim!)
    const shot1 = path.join(OUT_DIR, `${PREFIX}_after_rotation_no_swap_badge_clean_perim_1080p.png`);
    await page.screenshot({ path: shot1 });

    // Verify normal move to an empty tile still works for uA
    const normalMoveWorks = await page.evaluate(({ uidA }) => {
      const app = window.__gzLoop;
      const s = app.state;
      const uA = s.units.find((u) => u.uid === uidA);
      const moves = s.highlights?.move || [];
      const dest = moves.find((m) => m && !s.units.some((u) => u.alive && u.x === m.x && u.y === m.y));
      if (!uA || !dest) return false;
      const beforeX = uA.x, beforeY = uA.y;
      app._handleMapClick(dest.x, dest.y);
      return uA.x === dest.x && uA.y === dest.y && (uA.x !== beforeX || uA.y !== beforeY);
    }, pairInfo);
    await sleep(400);

    // 3. NODE 2 — Soft 3-layer volumetric 3D smoke in night palette (Overview + SquadCam)
    const smokeTile = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      // Pick an open street tile near the center avenue
      const cx = Math.floor(s.width * 0.5);
      const cy = Math.max(4, s.height - 4);
      let pick = { x: cx, y: cy };
      for (let dy = 0; dy <= 3; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const tx = cx + dx, ty = cy - dy;
          const tl = s.grid?.[ty]?.[tx];
          if (tl && (tl.type === 'road' || tl.type === 'asphalt' || tl.type === 'grass') && !s.units.some((u) => u.alive && u.x === tx && u.y === ty)) {
            pick = { x: tx, y: ty };
            break;
          }
        }
      }
      app._focusOverviewOnTileOptical?.(s, pick.x, pick.y, true);
      app.renderer.renderer3d.camera.distance = app.renderer.renderer3d.camera.goalDistance = 20.5;
      return pick;
    });
    await sleep(300);

    // Measure baseline asphalt luma BEFORE smoke
    const smokeScreenPt = await page.evaluate(({ x, y }) => {
      const app = window.__gzLoop;
      return app.renderer.renderer3d.projectTileToScreen(app.state, x, y, 0.35);
    }, smokeTile);
    const beforeSmokeLuma = await sampleCanvasPatchLuma(page, smokeScreenPt.x, smokeScreenPt.y, 28);

    // Activate tactical smoke zone on that street tile
    await page.evaluate(({ x, y }) => {
      const app = window.__gzLoop;
      const s = app.state;
      if (!Array.isArray(s.smokeTiles)) s.smokeTiles = [];
      s.smokeTiles.push({ x, y, team: 'player', expiresTurn: (s.turn || 1) + 2, turnsLeft: 2 });
    }, smokeTile);
    await sleep(350);

    const afterSmokeLuma = await sampleCanvasPatchLuma(page, smokeScreenPt.x, smokeScreenPt.y, 28);
    const smokeTelemetry = await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3d = app.renderer.renderer3d;
      const textLabels = (app.renderer._lastTextPlates || []).filter((p) => p && /ДЫМ|SMOKE/i.test(String(p.text || ''))).length;
      const domSmokeLabels = Array.from(document.querySelectorAll('*')).filter((el) => {
        if (el.children.length > 0) return false;
        const txt = (el.textContent || '').trim();
        if (!/ДЫМ\s*СКРЫТИЯ/i.test(txt)) return false;
        const cs = getComputedStyle(el);
        return cs.display !== 'none' && cs.visibility !== 'hidden';
      }).length;
      return {
        activeSmokeZonesCount: r3d._lastActiveSmokeZonesCount || 0,
        smoke3dShellDrawCalls: r3d._lastSmoke3dShellDrawCalls || r3d._lastSmoke3dDrawCalls || 0,
        smoke3dTrianglesCount: r3d._lastSmoke3dTriangles || 0,
        smokeHorizRadiusM: +(r3d._smoke3dHorizRadiusM || 0).toFixed(2),
        flatFacetedSmokeNormals: !(r3d._lastSmoke3dSmoothNormals === true),
        smokeMapTextLabelsCount: textLabels + domSmokeLabels
      };
    });
    const fpsWithSmoke = await measureFrameStats(page, 48);

    // Screenshot #2: Soft 3-layer 3D smoke in Overview
    const shot2 = path.join(OUT_DIR, `${PREFIX}_soft_layered_3d_smoke_overview_1080p.png`);
    await page.screenshot({ path: shot2 });

    // Enter SquadCam on a unit near the smoked tile for Screenshot #3
    const nearUid = await page.evaluate(({ x, y }) => {
      const app = window.__gzLoop;
      const s = app.state;
      const allies = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker');
      allies.sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
      return allies[0]?.uid ?? null;
    }, smokeTile);
    if (nearUid != null) {
      await clickRosterUnit(page, nearUid);
      await page.keyboard.press('KeyV');
      await sleep(600);
      await page.evaluate(({ x, y, nearUid }) => {
        const app = window.__gzLoop;
        const u = app.state.units.find((uu) => uu.uid === nearUid);
        const r3d = app.renderer.renderer3d;
        if (u && r3d._squadCam) {
          const dx = x - u.x;
          const dz = y - u.y;
          const yaw = Math.atan2(-dx, -dz);
          r3d._squadCam.orbitYawOffset = 0;
          r3d._squadCam.yaw = yaw;
          r3d._squadCam.goalYaw = yaw;
        }
      }, { ...smokeTile, nearUid });
      await sleep(400);
    }
    const shot3 = path.join(OUT_DIR, `${PREFIX}_soft_layered_3d_smoke_squadcam_1080p.png`);
    await page.screenshot({ path: shot3 });
    await page.evaluate(() => window.__gzLoop.exitSquadCam?.(false, { silent: true }));
    await sleep(300);

    // Clear test smoke tile before Enemy Turn
    await page.evaluate(() => { window.__gzLoop.state.smokeTiles = []; });

    // 4. NODE 3 — Flank Phase 1 Strike Centering & Phase 2 Calm Maneuver Hold
    const enemySetup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      // Reveal map fog on west flank + center so we have both a flank contact strike on ШТ-1 and visible Phase 2 enemy moves!
      const st1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass' && u.x <= 6)
        || s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const enemies = s.units.filter((u) => u && u.alive && u.team === 'enemy');
      // Place 1 enemy infantry within fire range of left-flank ШТ-1, and 2 enemies visible slightly out of range for Phase 2 maneuver
      if (st1 && enemies.length >= 3) {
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
        const directShooter = enemies.find((e) => e.typeId === 'ass' || e.typeId === 'inf' || e.typeId === 'tnk' || e.typeId === 'apc') || enemies[0];
        // Place directShooter on the same open street row 2 tiles from ШТ-1 (guaranteed clear LOS for Phase 1 static strike!)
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
        // Place 2 visible maneuver enemies right next to each other (1-2 tiles apart) in the center avenue
        // so after the 1st mover is framed, the 2nd mover in West-to-East order marches strictly inside [0.24..0.76] x [0.24..0.74]
        // with 0 camera pan and 0 camera drift!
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
        // Reveal fog around west flank & center so Phase 2 enemies are visible inside the frame
        for (let y = Math.max(0, st1.y - 8); y <= Math.min(s.height - 1, st1.y + 2); y++) {
          for (let x = 0; x < s.width; x++) {
            if (s.fog?.player?.[y]) s.fog.player[y][x] = 0;
          }
        }
        for (let i = 1; i < Math.min(5, enemies.length); i++) {
          enemies[i].spotted = true;
          enemies[i].concealedFor = { player: false, enemy: false };
        }
      }
      // Deliberately pan camera FAR RIGHT to the eastern edge before ending turn so camera MUST pan to left-flank ШТ-1!
      const r3d = app.renderer.renderer3d;
      r3d.camera.targetX = r3d.camera.goalX = (s.width - 3) * 2.0;
      r3d.camera.targetZ = r3d.camera.goalZ = (s.height - 3) * 2.0;
      r3d.camera.distance = r3d.camera.goalDistance = 22.4;
      r3d.camera.yaw = r3d.camera.goalYaw = 0;
      return { st1Uid: st1?.uid, st1X: st1?.x, st1Y: st1?.y };
    });
    await sleep(300);

    // Click End Turn and capture Screenshot #4 right during the centered Phase 1 flank strike!
    let shot4Taken = false;
    const shot4 = path.join(OUT_DIR, `${PREFIX}_enemy_turn_flank_strike_centered_1080p.png`);
    const endTurnBtn = page.locator('#hud6a-end-turn');
    await endTurnBtn.click();

    // Poll until enemy strike fires or turn finishes (capture during beat2/impact of first visible strike!)
    const startPoll = Date.now();
    while (Date.now() - startPoll < 28000) {
      const st = await page.evaluate(() => {
        const app = window.__gzLoop;
        const tel = app._lastEnemyTurnTelemetry;
        const dir = app.renderer?.renderer3d?._enemyDirectorActive;
        const hasStrikeSample = Boolean(tel && tel.strikeScreenSamples && tel.strikeScreenSamples.length > 0);
        return {
          turn: app.state?.turn || 1,
          activeTeam: app.state?.activeTeam,
          aiRunning: Boolean(app.aiRunning),
          hasStrikeSample,
          dirBeat2: Boolean(dir && dir.beat2Fired)
        };
      });
      if (!shot4Taken && (st.hasStrikeSample || st.dirBeat2)) {
        await sleep(80);
        await page.screenshot({ path: shot4 });
        shot4Taken = true;
      }
      if (st.turn >= 2 && st.activeTeam === 'player' && !st.aiRunning) break;
      await sleep(120);
    }
    if (!shot4Taken) {
      await page.screenshot({ path: shot4 });
    }
    await sleep(400);

    const enemyTel = await page.evaluate(({ st1Uid }) => {
      const app = window.__gzLoop;
      const s = app.state;
      const tel = app._lastEnemyTurnTelemetry || {};
      const actions = tel.actions || [];
      let seenPhase2 = false;
      let phaseOrderViolations = 0;
      let phase1Strikes = 0;
      let phase2Moves = 0;
      for (const a of actions) {
        if (a.aiPhase === 2) {
          seenPhase2 = true;
          if (a.type === 'move') phase2Moves++;
        } else if (a.aiPhase === 1) {
          if (a.type === 'fire') phase1Strikes++;
          if (seenPhase2) phaseOrderViolations++;
        }
      }
      const samples = tel.strikeScreenSamples || [];
      const flankSample = samples.find((x) => x.targetUid === st1Uid) || samples[0] || null;
      const holds = tel.visibleStrikeHoldsMs || [];
      const alliesT2 = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker' && !u.embarkedInId);
      const allLivingFullApT2 = alliesT2.every((u) => Math.abs((u.ap || 0) - (u.maxAp || 0)) < 1e-4 || u.status === 'suppressed');
      const allRotResetT2 = alliesT2.every((u) => !u.rotatedThisTurn && !u.swappedThisTurn);
      return {
        turnNow: s.turn,
        twoPhaseEnemyOrderVerified: phaseOrderViolations === 0 && phase1Strikes >= 1,
        phase1Strikes,
        phase2Moves,
        phaseOrderViolations,
        fowCameraPanCount: tel.fowCameraPanCount ?? 0,
        visibleEnemyStrikeHoldMs: holds.length ? Math.min(...holds) : 0,
        strikeSamplesCount: samples.length,
        strikeTargetXNorm: flankSample ? flankSample.xNorm : null,
        strikeTargetYNorm: flankSample ? flankSample.yNorm : null,
        visibleMoveCalmHeldCount: tel.visibleMoveCalmHeldCount ?? 0,
        visibleMovePanCount: tel.visibleMovePanCount ?? 0,
        maxCameraDriftDuringInFrameMarchM: tel.maxCameraDriftDuringInFrameMarchM ?? 0,
        allLivingUnitsFullMaxApTurn2: allLivingFullApT2,
        rotatedThisTurnResetTurn2: allRotResetT2
      };
    }, enemySetup);

    // 5. HUD overlap check at 1920x1080 and 1280x720
    const hud1080 = await measureHudOverlaps(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(300);
    const hud720 = await measureHudOverlaps(page);

    const smokePatchMeanLuma = afterSmokeLuma.meanLuma;
    const smokeCloudLumaDelta = +(afterSmokeLuma.meanLuma - beforeSmokeLuma.meanLuma).toFixed(2);

    report.metrics = {
      ...turn1Check,
      ...threshAndB,
      ...cutBCheck,
      p95FrameMsAt31m: fps31m.p95FrameMs,
      avgFrameMsAt31m: fps31m.avgFrameMs,
      ...beforeRot,
      ...afterRotHover,
      ...afterSecondClick,
      normalMoveAfterRotationWorks: normalMoveWorks,
      beforeSmokePatchLuma: beforeSmokeLuma.meanLuma,
      smokePatchMeanLuma,
      smokeCloudLumaDelta,
      overviewMeanLumaWithSmoke: afterSmokeLuma.overallMeanLuma,
      ...smokeTelemetry,
      p95FrameMsWithSmoke: fpsWithSmoke.p95FrameMs,
      avgFrameMsWithSmoke: fpsWithSmoke.avgFrameMs,
      ...enemyTel,
      hudOverlapCount1080: hud1080.overlaps,
      hudOverlapCount720: hud720.overlaps,
      rosterTotalCardsCount: hud1080.rosterCount,
      rosterHorizontalScrollPx: hud1080.scrollPx,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length,
      screenshots: [shot1, shot2, shot3, shot4]
    };

    const f = report.failures;
    const m = report.metrics;
    if (!m.all13UnitsFullMaxApTurn1) f.push('all13UnitsFullMaxApTurn1 !== true');
    if (m.maxThresholdsPerBuildingCell !== 1) f.push(`maxThresholdsPerBuildingCell=${m.maxThresholdsPerBuildingCell}`);
    if (m.outskirtsCutByGlobalToggleBCount !== 0) f.push(`outskirtsCutByGlobalToggleBCount=${m.outskirtsCutByGlobalToggleBCount}`);
    if (m.p95FrameMsAt31m > 17.0) f.push(`p95FrameMsAt31m=${m.p95FrameMsAt31m} > 17.0`);
    if (!m.swapBadgeVisibleBeforeRotation) f.push('swapBadgeVisibleBeforeRotation !== true');
    if (!m.firstRotationSucceeded) f.push('firstRotationSucceeded !== true');
    if (m.visibleSwapBadgesOnRotatedPair !== 0) f.push(`visibleSwapBadgesOnRotatedPair=${m.visibleSwapBadgesOnRotatedPair}`);
    if (m.visibleSwapBadgesAfterSecondClick !== 0) f.push(`visibleSwapBadgesAfterSecondClick=${m.visibleSwapBadgesAfterSecondClick}`);
    if (m.rotatedNeighborTileInMovePerim !== false) f.push('rotatedNeighborTileInMovePerim !== false');
    if (!m.secondRotationBlocked) f.push('secondRotationBlocked !== true');
    if (!m.toastVisible || m.toastGapBelowCamDockPx < 15) f.push(`toastVisible=${m.toastVisible}, gap=${m.toastGapBelowCamDockPx}`);
    if (!m.normalMoveAfterRotationWorks) f.push('normalMoveAfterRotationWorks !== true');
    if (m.smokeMapTextLabelsCount !== 0) f.push(`smokeMapTextLabelsCount=${m.smokeMapTextLabelsCount}`);
    if (m.smoke3dShellDrawCalls > 3 || m.smoke3dShellDrawCalls < 1) f.push(`smoke3dShellDrawCalls=${m.smoke3dShellDrawCalls}`);
    if (m.flatFacetedSmokeNormals !== false) f.push('flatFacetedSmokeNormals !== false');
    if (m.smokeHorizRadiusM < 1.45) f.push(`smokeHorizRadiusM=${m.smokeHorizRadiusM} < 1.45`);
    if (m.smokePatchMeanLuma < 52 || m.smokePatchMeanLuma > 75) f.push(`smokePatchMeanLuma=${m.smokePatchMeanLuma} outside [52..75]`);
    if (m.smokeCloudLumaDelta < 9 || m.smokeCloudLumaDelta > 28) f.push(`smokeCloudLumaDelta=${m.smokeCloudLumaDelta} outside [9..28]`);
    if (m.overviewMeanLumaWithSmoke >= 92) f.push(`overviewMeanLumaWithSmoke=${m.overviewMeanLumaWithSmoke} >= 92`);
    if (m.p95FrameMsWithSmoke > 17.0) f.push(`p95FrameMsWithSmoke=${m.p95FrameMsWithSmoke} > 17.0`);
    if (!m.twoPhaseEnemyOrderVerified || m.phaseOrderViolations !== 0) f.push(`phaseOrderViolations=${m.phaseOrderViolations}`);
    if (m.fowCameraPanCount !== 0) f.push(`fowCameraPanCount=${m.fowCameraPanCount}`);
    if (m.strikeTargetXNorm == null || m.strikeTargetXNorm < 0.38 || m.strikeTargetXNorm > 0.62) f.push(`strikeTargetXNorm=${m.strikeTargetXNorm} outside [0.38..0.62]`);
    if (m.strikeTargetYNorm == null || m.strikeTargetYNorm < 0.36 || m.strikeTargetYNorm > 0.64) f.push(`strikeTargetYNorm=${m.strikeTargetYNorm} outside [0.36..0.64]`);
    if (m.visibleEnemyStrikeHoldMs < 800) f.push(`visibleEnemyStrikeHoldMs=${m.visibleEnemyStrikeHoldMs} < 800`);
    if (m.visibleMoveCalmHeldCount < 1) f.push(`visibleMoveCalmHeldCount=${m.visibleMoveCalmHeldCount} < 1`);
    if (m.maxCameraDriftDuringInFrameMarchM >= 0.02) f.push(`maxCameraDriftDuringInFrameMarchM=${m.maxCameraDriftDuringInFrameMarchM} >= 0.02`);
    if (!m.allLivingUnitsFullMaxApTurn2) f.push('allLivingUnitsFullMaxApTurn2 !== true');
    if (!m.rotatedThisTurnResetTurn2) f.push('rotatedThisTurnResetTurn2 !== true');
    if (m.hudOverlapCount1080 !== 0 || m.hudOverlapCount720 !== 0) f.push(`hudOverlaps=${m.hudOverlapCount1080}/${m.hudOverlapCount720}`);
    if (m.rosterTotalCardsCount !== 13 || m.rosterHorizontalScrollPx !== 0) f.push(`roster=${m.rosterTotalCardsCount}, scroll=${m.rosterHorizontalScrollPx}`);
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
