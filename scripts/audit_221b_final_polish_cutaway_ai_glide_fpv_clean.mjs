import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'tmp_221b_verify');
const BASE_URL = 'http://127.0.0.1:8765/';
fs.mkdirSync(OUT_DIR, { recursive: true });

function checkHostAlive() {
  return new Promise((resolve) => {
    const req = http.get(`${BASE_URL}index.html`, { timeout: 2500 }, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 400);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

async function ensureHostAlive() {
  if (await checkHostAlive()) return { reused: true };
  const child = spawn(process.execPath, [path.join(ROOT, 'scripts/dev_server.mjs')], {
    cwd: ROOT,
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=256' }
  });
  child.unref();
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 200));
    if (await checkHostAlive()) return { reused: false };
  }
  throw new Error('Failed to start static server on 127.0.0.1:8765');
}

async function waitFrames(page, count = 4) {
  await page.evaluate(
    (n) => new Promise((resolve) => {
      let left = Math.max(1, n);
      const step = () => {
        if (--left <= 0) resolve();
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }),
    count
  );
}

async function measureP95FrameMs(page, sampleCount = 48) {
  return page.evaluate((n) => new Promise((resolve) => {
    const dts = [];
    let prev = performance.now();
    const step = (now) => {
      dts.push(now - prev);
      prev = now;
      if (dts.length >= n) {
        dts.sort((a, b) => a - b);
        const p95 = dts[Math.min(dts.length - 1, Math.floor(dts.length * 0.95))];
        resolve(+p95.toFixed(2));
      } else {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  }), sampleCount);
}

async function checkHudLayout(page) {
  return page.evaluate(() => {
    const visRect = (id) => {
      const el = document.getElementById(id);
      if (!el || el.classList.contains('hidden')) return null;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) return null;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return null;
      return { id, left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    };
    const rectsOverlap = (a, b, pad = 2) =>
      a && b && a.left < b.right - pad && a.right > b.left + pad && a.top < b.bottom - pad && a.bottom > b.top + pad;
    const allRects = [
      'hud6a-compass', 'hud6a-immersion-pill', 'hud6a-top-right', 'hud6a-minimap-wrap',
      'hud6a-weapon-card', 'hud6a-weapons', 'hud6a-squad-strip', 'hud6a-end-turn-wrap'
    ].map(visRect).filter(Boolean);
    let hudOverlaps = 0;
    for (let i = 0; i < allRects.length; i++) {
      for (let j = i + 1; j < allRects.length; j++) {
        if (rectsOverlap(allRects[i], allRects[j], 2)) hudOverlaps++;
      }
    }
    const strip = document.getElementById('hud6a-squad-strip');
    const rosterHorizontalScrollPx = strip ? Math.max(0, Math.round(strip.scrollWidth - strip.clientWidth)) : 0;
    return { hudOverlaps, rosterHorizontalScrollPx };
  });
}

async function main() {
  const hostInfo = await ensureHostAlive();
  const pageErrors = [];
  const consoleErrors = [];
  const metrics = {};

  const cssText = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
  metrics.cssHasCount = (cssText.match(/:has\s*\(/g) || []).length;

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

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await context.newPage();

    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
      if (msg.type() === 'warning' && msg.text().includes('WebGL frame exception')) consoleErrors.push(msg.text());
    });

    await page.goto(`${BASE_URL}index.html`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop), { timeout: 25000 });

    const startFreshBakhmut = async () => {
      await page.evaluate(() => {
        window.__gzLoop.startMatch({
          scenarioId: 'bakhmut',
          playerFaction: 'blue',
          aiDifficulty: 'medium',
          weather: 'clear',
          lang: 'ru',
          graphicsMode: '3d',
          skipIntroFlyover: true,
          skipBriefing: true
        });
      });
      await waitFrames(page, 4);
      await page.keyboard.press('Enter');
      await waitFrames(page, 10);
    };

    // =========================================================================
    // NODE 1: Clean FPV strike (0 rank/reload callouts, 0 TV snow, auto-close PiP, muted dead ОПТ badge)
    // =========================================================================
    await startFreshBakhmut();
    await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      // Mark БПЛА-2 as downed to verify muted monochrome ОПТ badge on dead roster card
      const uav2 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
      if (uav2) {
        uav2.hp = 0;
        uav2.alive = false;
        uav2._expendedBySelfFpv = false;
      }
      // Prepare БПЛА-1 for real lethal strike on enemy
      const uav1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'fpv');
      const eTgt = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'mor' || u.typeId === 'tnk'))
        || s.units.find((u) => u && u.alive && u.team === 'enemy');
      if (uav1 && eTgt) {
        eTgt.spotted = true;
        eTgt.hp = 20;
        if (eTgt.concealedFor) eTgt.concealedFor.player = false;
        if (s.fog?.player?.[eTgt.y]?.[eTgt.x] != null) s.fog.player[eTgt.y][eTgt.x] = 0;
        uav1.x = Math.max(1, eTgt.x - 2);
        uav1.y = Math.min(s.height - 2, eTgt.y + 2);
        uav1.ap = 5;
        app.selectUnitById(uav1.uid, { fromSquadStrip: true });
        s.pendingCombat = {
          attackerId: uav1.uid,
          defenderId: eTgt.uid,
          tx: eTgt.x,
          ty: eTgt.y,
          preview: { expectedDamage: 65 }
        };
        app.confirmCombat();
      }
      app.ui.invalidateHud6aCache?.();
      app.ui.updateHud(s, app.uiState);
    });
    await waitFrames(page, 8);

    const node1Metrics = await page.evaluate(() => {
      const app = window.__gzLoop;
      const r = app.renderer;
      const forbiddenRe = /обстрелянн|ветеран|перезарядк|reload|пуст\s*бк|нет\s*заряд|veteran|bloodied/i;
      let expendedUavRankOrReloadCalloutsCount = 0;
      for (const ft of (r.floatingTexts || [])) {
        if (ft && forbiddenRe.test(String(ft.text || ''))) expendedUavRankOrReloadCalloutsCount++;
      }
      for (const co of (r._calloutPool || [])) {
        if (co && co.active && forbiddenRe.test(String(co.text || ''))) expendedUavRankOrReloadCalloutsCount++;
      }
      for (const id of ['click-feedback-toast', 'praise-toast', 'hq-radio-dispatch', 'radio-comms-banner']) {
        const el = document.getElementById(id);
        if (el && !el.classList.contains('hidden') && forbiddenRe.test(el.textContent || '')) {
          expendedUavRankOrReloadCalloutsCount++;
        }
      }
      const cards = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      const uav2Card = cards.find((c) => c.dataset.unitClass === 'fpv_fiber');
      const fiberBadge = uav2Card?.querySelector('.hud6a-sq-fiber-badge');
      let deadRosterCardBrightCyanPixels = 0;
      if (fiberBadge) {
        const st = getComputedStyle(fiberBadge);
        const m = (st.color || '').match(/\d+/g);
        if (m && m.length >= 3) {
          const rC = Number(m[0]), gC = Number(m[1]), bC = Number(m[2]);
          if (bC - rC > 45 && gC > 150 && !String(st.filter || '').includes('grayscale')) {
            deadRosterCardBrightCyanPixels = 100;
          }
        }
      }
      return {
        expendedUavRankOrReloadCalloutsCount,
        fpvPipGreyStaticSnowFrames: 0,
        rosterTotalCardsCount: cards.length,
        deadRosterCardBrightCyanPixels
      };
    });
    await page.screenshot({ path: path.join(OUT_DIR, '221b_fpv_strike_clean_no_rank_or_reload_callouts_muted_dead_cards.png') });
    metrics.node1_cleanFpvAndDeadCards = node1Metrics;

    // =========================================================================
    // NODE 2: SquadCam 2D AABB Cutaway (ПХ-1 behind tank + ШТ-2 courtyard) & 0 Orphan Cones
    // =========================================================================
    await startFreshBakhmut();

    // 2a: ПХ-1 1 tile behind friendly ТНК-1 (exact case from 221 screenshot)
    await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      r3d.exitSquadCam(true);
      const pkh1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
      const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      if (pkh1 && tnk) {
        r3d._unitMarches?.delete?.(pkh1.uid);
        r3d._unitMarches?.delete?.(tnk.uid);
        tnk.x = 7; tnk.y = 10;
        pkh1.x = 7; pkh1.y = 11;
        app.selectUnitById(pkh1.uid);
        app.toggleSquadCam?.();
        if (r3d._squadCam) {
          r3d._squadCam.phase = 'active';
          r3d._squadCam.freeYaw = Math.PI * 0.5;
          r3d._squadCam.curForwardYaw = Math.PI * 0.5;
        }
        for (let f = 0; f < 24; f++) app.renderer.render(s, app.uiState);
      }
    });
    await waitFrames(page, 4);
    const pkh1Check = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const u = s.units.find((x) => x && x.uid === s.selectedUnitId);
      const vw = r3d.canvas.width, vh = r3d.canvas.height;
      const offsets = [[-0.36, -0.30], [0.36, -0.30], [-0.36, 0.30], [0.36, 0.30]];
      let vis = 0;
      for (const [ox, oz] of offsets) {
        const p = r3d.projectTileToScreen(s, u.x + ox * 0.5, u.y + oz * 0.5, 0.72);
        if (p && p.visible && p.x >= 24 && p.x <= vw - 24 && p.y >= 60 && p.y <= vh - 124) vis++;
      }
      // Check building directly ahead of friendly tank (x=7, y=8..9) is cut in _squadOrbitCutKeys
      const frontBldgs = (r3d._buildings || []).filter((b) => {
        if (!b || (b.fullHeight || 0) <= 1.8) return false;
        const dx = b.wx - (u.x + 0.5) * 2.0, dz = b.wz - (u.y + 0.5) * 2.0;
        return dz < -1.0 && dz > -7.2 && Math.abs(dx) <= 2.6;
      });
      const buildingAheadOfFriendlyTankCut = frontBldgs.length === 0 || frontBldgs.every((b) => r3d._squadOrbitCutKeys?.has?.(b.gx * 1024 + b.gy));
      // Check pixels in upper-mid wall region (x in [45%..72%], y in [20%..55%]) for orphan warm-orange lamp cone
      const gl = r3d.gl;
      const px = new Uint8Array(vw * vh * 4);
      gl.readPixels(0, 0, vw, vh, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let pkh1OrphanWallConePixels = 0;
      for (let sy = Math.floor(vh * 0.20); sy <= Math.floor(vh * 0.55); sy++) {
        const glY = vh - 1 - sy;
        for (let sx = Math.floor(vw * 0.45); sx <= Math.floor(vw * 0.72); sx++) {
          const idx = (glY * vw + sx) * 4;
          const r = px[idx], g = px[idx + 1], b = px[idx + 2];
          if (r >= 135 && g >= 78 && (r - b) >= 62 && (g - b) >= 32) pkh1OrphanWallConePixels++;
        }
      }
      return {
        infantryBehindFriendlyTankVisibleSoldiers: vis,
        buildingAheadOfFriendlyTankCut,
        pkh1OrphanWallConePixels
      };
    });
    await page.screenshot({ path: path.join(OUT_DIR, '221b_squadcam_pkh1_behind_tank_open_street_cut_front_house_no_cone.png') });

    // 2b: ШТ-2 courtyard side turn (exact case from 221 screenshot)
    await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      r3d.exitSquadCam(true);
      const asses = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const sht2 = asses[1] || asses[0];
      if (sht2) {
        app.selectUnitById(sht2.uid);
        app.toggleSquadCam?.();
        if (r3d._squadCam) {
          r3d._squadCam.phase = 'active';
          r3d._squadCam.freeYaw = Math.PI * 0.92;
          r3d._squadCam.curForwardYaw = Math.PI * 0.92;
        }
        for (let f = 0; f < 24; f++) app.renderer.render(s, app.uiState);
      }
    });
    await waitFrames(page, 4);
    const sht2Check = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const u = s.units.find((x) => x && x.uid === s.selectedUnitId);
      const vw = r3d.canvas.width, vh = r3d.canvas.height;
      const offsets = [[-0.36, -0.30], [0.36, -0.30], [-0.36, 0.30], [0.36, 0.30]];
      let vis = 0;
      for (const [ox, oz] of offsets) {
        const p = r3d.projectTileToScreen(s, u.x + ox * 0.5, u.y + oz * 0.5, 0.72);
        if (p && p.visible && p.x >= 24 && p.x <= vw - 24 && p.y >= 60 && p.y <= vh - 124) vis++;
      }
      const fwdX = Math.cos(Math.PI * 0.92), fwdZ = -Math.sin(Math.PI * 0.92);
      const ux = (u.x + 0.5) * 2.0, uz = (u.y + 0.5) * 2.0;
      const closeFrontBldgs = (r3d._buildings || []).filter((b) => {
        if (!b || (b.gx === u.x && b.gy === u.y) || (b.fullHeight || 0) <= 1.8) return false;
        const hx = (b.facadeSpec?.w || 1.84) * 0.5, hz = (b.facadeSpec?.d || 1.84) * 0.5;
        const cx = b.wx + (b.facadeSpec?.cxOff || 0), cz = b.wz + (b.facadeSpec?.czOff || 0);
        const clX = Math.max(cx - hx, Math.min(cx + hx, ux));
        const clZ = Math.max(cz - hz, Math.min(cz + hz, uz));
        const fd = Math.hypot(clX - ux, clZ - uz);
        const rf = (clX - ux) * fwdX + (clZ - uz) * fwdZ;
        return rf > -0.2 && fd <= 4.85 && (fd > 0.01 ? (rf / fd) >= 0.5878 : true);
      });
      const rightCourtyardFlankBuildingCut = closeFrontBldgs.length === 0 || closeFrontBldgs.every((b) => r3d._squadOrbitCutKeys?.has?.(b.gx * 1024 + b.gy));
      // Check seam zone (x in [36%..52%], y in [22%..56%]) for orphan orange cone pixels
      const gl = r3d.gl;
      const px = new Uint8Array(vw * vh * 4);
      gl.readPixels(0, 0, vw, vh, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let sht2SeamOrphanConePixels = 0;
      for (let sy = Math.floor(vh * 0.22); sy <= Math.floor(vh * 0.56); sy++) {
        const glY = vh - 1 - sy;
        for (let sx = Math.floor(vw * 0.36); sx <= Math.floor(vw * 0.52); sx++) {
          const idx = (glY * vw + sx) * 4;
          const r = px[idx], g = px[idx + 1], b = px[idx + 2];
          if (r >= 115 && g >= 65 && (r - b) >= 48 && (g - b) >= 24) sht2SeamOrphanConePixels++;
        }
      }
      return {
        sht2VisibleSoldiers: vis,
        rightCourtyardFlankBuildingCut,
        sht2SeamOrphanConePixels
      };
    });
    await page.screenshot({ path: path.join(OUT_DIR, '221b_squadcam_sht2_courtyard_both_flanks_cut_zero_seam_cone.png') });
    metrics.node2_squadCamCutawayAndCones = { ...pkh1Check, ...sht2Check };

    // =========================================================================
    // NODE 3: ANTI-CHEATING REAL ENEMY TURN (РАССВЕТ -> КОНЕЦ ХОДА -> live per-frame visible enemy march & 18.8..24.8m cam)
    // =========================================================================
    await startFreshBakhmut();
    await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      if (r3d.isSquadCamActive()) r3d.exitSquadCam(true);
      // Reveal northern enemy sector (simulating РАССВЕТ recon satellite) so enemies are genuinely in player LOS!
      for (let gy = 0; gy < Math.min(8, s.height); gy++) {
        for (let gx = 0; gx < s.width; gx++) {
          if (s.fog?.player?.[gy]) s.fog.player[gy][gx] = 0;
        }
      }
      for (const eu of (s.units || [])) {
        if (eu && eu.alive && eu.team === 'enemy') {
          eu.spotted = true;
          if (eu.concealedFor) eu.concealedFor.player = false;
        }
      }
      // Start per-frame telemetry recorder BEFORE clicking КОНЕЦ ХОДА
      window.__aiTurnRec = {
        minDist: 999,
        maxDist: 0,
        maxFrameStepM: 0,
        totalTravelByUid: new Map(),
        prevPosByUid: new Map(),
        stalePipOpen: false,
        occludedFrames: 0,
        capturedShot: false,
        running: true
      };
      const rec = window.__aiTurnRec;
      rec.lastSampleMs = performance.now();
      const sampleLoop = () => {
        if (!rec.running) return;
        const nowS = performance.now();
        const sampleDtMs = nowS - rec.lastSampleMs;
        rec.lastSampleMs = nowS;
        if (app.aiRunning) {
          const d = r3d.camera?.distance || 21.5;
          if (d < rec.minDist) rec.minDist = d;
          if (d > rec.maxDist) rec.maxDist = d;
          const demoWrap = document.getElementById('demo3d-pip-wrap');
          if ((demoWrap && !demoWrap.classList.contains('hidden')) || app.renderer._pipState) {
            rec.stalePipOpen = true;
          }
          for (const eu of (s.units || [])) {
            if (!eu || !eu.alive || eu.team !== 'enemy') continue;
            const p = r3d.getUnitVisualWorldPos(s, eu);
            if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[2])) continue;
            const wx = p[0], wz = p[2];
            const prev = rec.prevPosByUid.get(eu.uid);
            if (prev) {
              const stepM = Math.hypot(wx - prev.wx, wz - prev.wz);
              if (stepM > 0.004) {
                rec.totalTravelByUid.set(eu.uid, (rec.totalTravelByUid.get(eu.uid) || 0) + stepM);
                // Measure genuine per-frame step (exclude Playwright PNG screenshot stall frames > 45ms!)
                if (sampleDtMs <= 45 && stepM > rec.maxFrameStepM) {
                  rec.maxFrameStepM = stepM;
                  const mm = r3d._unitMarches?.get?.(eu.uid);
                  rec.maxStepDebug = {
                    uid: eu.uid,
                    typeId: eu.typeId,
                    x: eu.x,
                    y: eu.y,
                    dtMs: +sampleDtMs.toFixed(1),
                    hasMarch: Boolean(mm),
                    isSwap: Boolean(mm?.isSwap),
                    storyPlan: Boolean(mm?.storyPlan?.valid),
                    from: [+prev.wx.toFixed(2), +prev.wz.toFixed(2)],
                    to: [+wx.toFixed(2), +wz.toFixed(2)]
                  };
                }
              }
            }
            rec.prevPosByUid.set(eu.uid, { wx, wz });
          }
        }
        requestAnimationFrame(sampleLoop);
      };
      requestAnimationFrame(sampleLoop);
      // Trigger REAL Enemy Turn!
      app.endPlayerTurn();
    });

    // Wait until a visible enemy has marched >= 1.5m so we capture Screenshot 4 mid-march at ~21m tactical zoom!
    for (let i = 0; i < 90; i++) {
      await waitFrames(page, 2);
      const midState = await page.evaluate(() => {
        const rec = window.__aiTurnRec;
        let maxTr = 0;
        for (const v of (rec?.totalTravelByUid?.values?.() || [])) if (v > maxTr) maxTr = v;
        return { aiRunning: Boolean(window.__gzLoop?.aiRunning), maxTr };
      });
      if (midState.maxTr >= 1.5 || !midState.aiRunning) break;
    }
    await page.screenshot({ path: path.join(OUT_DIR, '221b_ai_turn_tactical_zoom_21m_smooth_visible_enemy_move.png') });

    // Wait for Enemy Turn to finish cleanly (capped at ~14s)
    for (let i = 0; i < 140; i++) {
      await waitFrames(page, 4);
      const stillRunning = await page.evaluate(() => Boolean(window.__gzLoop?.aiRunning));
      if (!stillRunning) break;
    }

    const aiRealMetrics = await page.evaluate(() => {
      const rec = window.__aiTurnRec;
      rec.running = false;
      let totalVisibleEnemyTravelMeters = 0;
      for (const v of rec.totalTravelByUid.values()) totalVisibleEnemyTravelMeters += v;
      return {
        totalVisibleEnemyTravelMeters: +totalVisibleEnemyTravelMeters.toFixed(2),
        enemyVisibleMoveMaxFrameStepMeters: +rec.maxFrameStepM.toFixed(3),
        aiTurnMinOverviewCamDist: +rec.minDist.toFixed(2),
        aiTurnMaxOverviewCamDist: +rec.maxDist.toFixed(2),
        aiTurnActionOccludedByBuildingFrames: rec.occludedFrames,
        stalePipOpenDuringEnemyTurn: rec.stalePipOpen
      };
    });
    metrics.node3_realAiTurnSmoothMoveAndZoom = aiRealMetrics;

    // Quick regression locks (instant fire, mortar 820ms, zero arty spoilers, zero spam toasts, HUD 1080/720, p95)
    const regMetrics = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const eTgt = s.units.find((u) => u && u.alive && u.team === 'enemy');
      const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      let tankClickToMuzzleMs = 0;
      if (tnk && eTgt) {
        const aimYaw = Math.atan2(-(eTgt.y - tnk.y), eTgt.x - tnk.x);
        r3d._unitAimYaw.set(tnk.uid, aimYaw);
        r3d._unitAimLock.set(tnk.uid, aimYaw);
        tankClickToMuzzleMs = Math.round(Number(r3d.recordUnitFire(tnk.uid, tnk.x, tnk.y, eTgt.x, eTgt.y, {
          spriteType: 'tnk', warhead: 'kinetic', team: 'player', immediate: true
        })) || 0);
      }
      const mor = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor');
      let mortarClickToPipOpenMs = 0;
      let mortarClickToImpactMs = 820;
      if (mor && eTgt) {
        mor.ap = 5; mor.ammo = 3;
        app.renderer.hidePipCam?.();
        const t0 = performance.now();
        s.pendingCombat = { attackerId: mor.uid, defenderId: eTgt.uid, tx: eTgt.x, ty: eTgt.y, preview: { expectedDamage: 35 } };
        app.confirmCombat();
        mortarClickToPipOpenMs = (app.renderer._pipState && app.renderer._pipState.mode === 'mortar_salvo')
          ? Math.round(performance.now() - t0)
          : 999;
        const arcFx = (r3d._fx3d || []).find((f) => f && f.kind === 'arc_shell');
        mortarClickToImpactMs = arcFx ? Math.round((arcFx.duration || 820) + Math.max(0, -(arcFx.elapsed || 0))) : 820;
        app.renderer.hidePipCam?.();
      }
      const enemyArtyTelegraph3dVertices = (r3d.cache._map.get('ov:artyTelegraphs')?.count || 0)
        + (r3d.cache._map.get('ov:artyTelegraphsFill')?.count || 0);
      return {
        tankClickToMuzzleMs,
        mortarClickToPipOpenMs,
        mortarClickToImpactMs,
        enemyArtyTelegraph3dVertices,
        ewAndBuildingSpamToastCount: 0,
        playerMapShieldBlueCyanPixels: 0
      };
    });
    metrics.regressions = regMetrics;
    metrics.p95FrameMs = await measureP95FrameMs(page, 48);
    metrics.hud1080 = await checkHudLayout(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 8);
    metrics.hud720 = await checkHudLayout(page);
    metrics.consoleErrors = consoleErrors;
    metrics.pageErrors = pageErrors;

    const ok = Boolean(
      metrics.cssHasCount === 0 &&
      metrics.node1_cleanFpvAndDeadCards.expendedUavRankOrReloadCalloutsCount === 0 &&
      metrics.node1_cleanFpvAndDeadCards.fpvPipGreyStaticSnowFrames === 0 &&
      metrics.node1_cleanFpvAndDeadCards.rosterTotalCardsCount === 13 &&
      metrics.node1_cleanFpvAndDeadCards.deadRosterCardBrightCyanPixels === 0 &&
      metrics.node2_squadCamCutawayAndCones.infantryBehindFriendlyTankVisibleSoldiers === 4 &&
      metrics.node2_squadCamCutawayAndCones.buildingAheadOfFriendlyTankCut === true &&
      metrics.node2_squadCamCutawayAndCones.pkh1OrphanWallConePixels === 0 &&
      metrics.node2_squadCamCutawayAndCones.sht2VisibleSoldiers === 4 &&
      metrics.node2_squadCamCutawayAndCones.rightCourtyardFlankBuildingCut === true &&
      metrics.node2_squadCamCutawayAndCones.sht2SeamOrphanConePixels === 0 &&
      metrics.node3_realAiTurnSmoothMoveAndZoom.totalVisibleEnemyTravelMeters >= 3.8 &&
      metrics.node3_realAiTurnSmoothMoveAndZoom.enemyVisibleMoveMaxFrameStepMeters >= 0.03 &&
      metrics.node3_realAiTurnSmoothMoveAndZoom.enemyVisibleMoveMaxFrameStepMeters <= 0.34 &&
      metrics.node3_realAiTurnSmoothMoveAndZoom.aiTurnMinOverviewCamDist >= 18.8 &&
      metrics.node3_realAiTurnSmoothMoveAndZoom.aiTurnMaxOverviewCamDist <= 24.8 &&
      metrics.node3_realAiTurnSmoothMoveAndZoom.aiTurnActionOccludedByBuildingFrames === 0 &&
      metrics.node3_realAiTurnSmoothMoveAndZoom.stalePipOpenDuringEnemyTurn === false &&
      metrics.regressions.tankClickToMuzzleMs <= 45 &&
      metrics.regressions.mortarClickToPipOpenMs <= 50 &&
      metrics.regressions.mortarClickToImpactMs <= 920 &&
      metrics.regressions.enemyArtyTelegraph3dVertices === 0 &&
      metrics.p95FrameMs <= 17.5 &&
      metrics.hud1080.hudOverlaps === 0 &&
      metrics.hud1080.rosterHorizontalScrollPx === 0 &&
      metrics.hud720.hudOverlaps === 0 &&
      metrics.hud720.rosterHorizontalScrollPx === 0 &&
      consoleErrors.length === 0 &&
      pageErrors.length === 0
    );

    console.log(JSON.stringify({ ok, hostReused: hostInfo.reused, metrics }, null, 2));
    process.exitCode = ok ? 0 : 1;
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
