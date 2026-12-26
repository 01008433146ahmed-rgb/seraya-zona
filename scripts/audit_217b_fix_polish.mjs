import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const PORT = 8765;
const BASE_URL = `http://127.0.0.1:${PORT}/`;
const OUT_DIR = path.join(ROOT, 'tmp_217b_fix_verify');

function probeServer(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 500);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1500, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function ensureDetachedLiveHost() {
  if (await probeServer(BASE_URL)) return { reused: true };
  const serverInline =
    "const http=require('http'),fs=require('fs'),path=require('path');" +
    "const ROOT=process.cwd();" +
    "const MIME={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.mjs':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.ogg':'audio/ogg','.wav':'audio/wav','.mp3':'audio/mpeg','.woff2':'font/woff2','.ico':'image/x-icon'};" +
    "http.createServer((req,res)=>{const u=decodeURIComponent((req.url||'/').split('?')[0]);const rel=u==='/'?'index.html':u.replace(/^\\/+/,'');const p=path.resolve(ROOT,rel);if(!p.startsWith(ROOT)){res.writeHead(403);return res.end('Forbidden');}fs.readFile(p,(e,d)=>{if(e){res.writeHead(404);return res.end('Not found');}res.writeHead(200,{'Content-Type':MIME[path.extname(p).toLowerCase()]||'application/octet-stream','Cache-Control':'no-store'});res.end(d);});}).listen(8765,'127.0.0.1');";
  const child = spawn(process.execPath, ['-e', serverInline], {
    cwd: ROOT,
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=512' }
  });
  child.unref();
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 200));
    if (await probeServer(BASE_URL)) return { reused: false, spawnedDetached: true };
  }
  throw new Error('Failed to reach live static server on http://127.0.0.1:8765/');
}

async function waitFrames(page, n = 10) {
  await page.evaluate(
    (count) =>
      new Promise((resolve) => {
        let i = 0;
        const step = () => {
          i++;
          if (i >= count) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    n
  );
}

async function checkHudAndEdgeThreatOverlaps(page) {
  return page.evaluate(() => {
    const hudSelectors = [
      '#hud6a-top-bar',
      '#hud6a-tr',
      '#hud6a-minimap',
      '#victory-progress-pill',
      '#hover-warn-pill',
      '#hud6a-unit-card',
      '#hud6a-orders-group',
      '#hud6a-hq',
      '#hud6a-squad-strip',
      '#hud6a-end-turn'
    ];
    const rects = [];
    for (const sel of hudSelectors) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity || '1') < 0.05) continue;
      if (el.classList.contains('hidden')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      rects.push({ sel, left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    }
    let hudOverlaps = 0;
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        const ix = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const iy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ix > 4 && iy > 4) hudOverlaps++;
      }
    }
    // Check BOTH DOM `.hud6a-edge-threat` elements AND rendered 2D Canvas unit shields (`_unitPlateHitboxes`) against HUD controls!
    let edgeThreatOverlaps = 0;
    const threatEls = Array.from(document.querySelectorAll('.hud6a-edge-threat'));
    for (const tel of threatEls) {
      const st = getComputedStyle(tel);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity || '1') < 0.05) continue;
      const tr = tel.getBoundingClientRect();
      if (tr.width < 2 || tr.height < 2) continue;
      for (const hr of rects) {
        const ix = Math.min(tr.right, hr.right) - Math.max(tr.left, hr.left);
        const iy = Math.min(tr.bottom, hr.bottom) - Math.max(tr.top, hr.top);
        if (ix > 1 && iy > 1) edgeThreatOverlaps++;
      }
    }
    const app = window.__gzLoop;
    const hitboxes = Array.isArray(app?.renderer?._unitPlateHitboxes) ? app.renderer._unitPlateHitboxes : [];
    const cvRect = app?.renderer?.canvas?.getBoundingClientRect?.() || { left: 0, top: 0 };
    const hudGuardIds = new Set(['#hud6a-top-bar', '#hud6a-tr', '#hud6a-minimap', '#hud6a-unit-card', '#hud6a-orders-group', '#hud6a-hq', '#hud6a-squad-strip', '#hud6a-end-turn']);
    for (const hb of hitboxes) {
      if (!hb?.rect) continue;
      const pl = { left: cvRect.left + hb.rect.x, top: cvRect.top + hb.rect.y, right: cvRect.left + hb.rect.x + hb.rect.w, bottom: cvRect.top + hb.rect.y + hb.rect.h };
      for (const hr of rects) {
        if (!hudGuardIds.has(hr.sel)) continue;
        const ix = Math.min(pl.right, hr.right) - Math.max(pl.left, hr.left);
        const iy = Math.min(pl.bottom, hr.bottom) - Math.max(pl.top, hr.top);
        if (ix > 1 && iy > 1) edgeThreatOverlaps++;
      }
    }
    return { hudOverlaps, edgeThreatOverlaps };
  });
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const hostInfo = await ensureDetachedLiveHost();

  const consoleErrors = [];
  let browser = null;

  try {
    browser = await chromium.launch({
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

    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1
    });
    const page = await context.newPage();

    page.on('console', (msg) => {
      const txt = msg.text();
      if (msg.type() === 'error') {
        if (!txt.includes('favicon.ico')) consoleErrors.push(txt);
      } else if (txt.includes('WebGL frame exception') || txt.includes('ReferenceError') || txt.includes('TypeError')) {
        consoleErrors.push(txt);
      }
    });
    page.on('pageerror', (err) => {
      consoleErrors.push(String(err?.message || err));
    });

    await page.goto(`${BASE_URL}index.html`, { waitUntil: 'domcontentloaded', timeout: 35000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 25000 });

    await page.evaluate(() => {
      window.__gzLoop.startMatch({
        scenarioId: 'bakhmut',
        operationDifficulty: 'advantage',
        combatDifficulty: 'standard',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true,
        skipSeamless: true
      });
    });

    await page.waitForFunction(
      () =>
        document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile').length >= 13 &&
        Boolean(window.__gzLoop?.state?.units && window.__gzLoop?.renderer?.renderer3d?.camera),
      { timeout: 25000 }
    );
    await page.evaluate(() => {
      const app = window.__gzLoop;
      if (app.uiState?.onboarding) app.uiState.onboarding.active = false;
      app.uiState.cinemaDemoActive = false;
      app.uiState.isPanorama = false;
      if (app.isSquadCamActive?.() || app.renderer?.renderer3d?.isSquadCamActive?.()) {
        app.exitSquadCam?.(true, { silent: true });
      }
      app.renderer?.resize?.();
    });
    await waitFrames(page, 16);
    await page.mouse.move(14, 14);
    await waitFrames(page, 6);

    const savedSnap = await page.evaluate(() => {
      const s = window.__gzLoop.state;
      return s.units.map((u) => ({
        uid: u.uid, x: u.x, y: u.y, ap: u.ap, hp: u.hp, alive: u.alive, acted: u.acted, entrenched: u.entrenched
      }));
    });

    const restoreUnits = async () => {
      await page.evaluate((snap) => {
        const app = window.__gzLoop;
        const s = app.state;
        const r3 = app.renderer.renderer3d;
        for (const it of snap) {
          const u = s.units.find((x) => x && x.uid === it.uid);
          if (u) {
            u.x = it.x; u.y = it.y; u.ap = it.ap; u.hp = it.hp;
            u.alive = it.alive; u.acted = it.acted; u.entrenched = it.entrenched;
          }
        }
        if (r3._staticSlotCache) r3._staticSlotCache.clear();
        s.activeActionMode = 'normal';
        app.uiState.assaultWeaponMode = 'mg';
        app.uiState.weaponSelectActive = false;
        app.uiState.weaponExplicitUid = null;
        app.uiState.weaponExplicitSlot = null;
        r3._overlaySig = '';
        app._recomputeHighlights?.();
        app.ui?.invalidateHud6aCache?.();
        app.ui?.updateHud?.(s, app.uiState);
      }, savedSnap);
      await waitFrames(page, 8);
    };

    // ═══════════════════════════════════════════════════════════════════════════
    // SHOT 1: CENTRAL RUBBLE/CRATER CROSSROADS (`ШТ-1`, 1/5 ОД) — FULL 360° WHITE RING,
    // STEEL SHIELD (0 YELLOW PIXELS), VISIBLE 1/5 AP PERIMETER, SAFE-AREA THREATS (0 HUD OVERLAP)
    // ═══════════════════════════════════════════════════════════════════════════
    const centralSetup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;
      const sht1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      // Place ШТ-1 on the open central crossroads railway/crater/rubble tile `(2, 6)` (open road to the south `(2, 7)`, zero foreground building!) with 1/5 AP!
      const craterTile = { x: 2, y: 6 };
      sht1.x = craterTile.x;
      sht1.y = craterTile.y;
      sht1.ap = 1;
      sht1.acted = false;

      // Reveal northern/eastern enemies so off-center enemy shields approach top-right HUD & test Safe-Area!
      for (const eu of s.units) {
        if (eu && eu.alive && eu.team === 'enemy') {
          eu.spotted = true;
          if (s.fog?.player?.[eu.y]) s.fog.player[eu.y][eu.x] = 0;
        }
      }
      if (r3._staticSlotCache) r3._staticSlotCache.clear();
      app.selectUnitById(sht1.uid, { forceCenter: true, fromSquadStrip: true });
      app._recomputeHighlights?.();
      app.ui?.invalidateHud6aCache?.();
      app.ui?.updateHud?.(s, app.uiState);
      const cam = r3.camera;
      cam.goalDistance = 15.5; cam.distance = 15.5;
      cam.goalPitch = 0.78; cam.pitch = 0.78;
      cam.targetX = cam.goalX; cam.targetZ = cam.goalZ;
      r3._clampBakhmutOverviewBounds?.(s, 1920, 1080, true);
      r3._overlaySig = '';
      app.renderer.render(s, app.uiState);
      return { sht1Uid: sht1.uid, x: sht1.x, y: sht1.y };
    });

    await waitFrames(page, 16);
    const shot1Path = path.join(OUT_DIR, '217b_fix_central_rubble_full_white_ring_steel_shield_safe_threats.png');
    const shot1Buf = await page.screenshot({ type: 'png' });
    fs.writeFileSync(shot1Path, shot1Buf);

    const overlap1080 = await checkHudAndEdgeThreatOverlaps(page);
    const centralAudit = await page.evaluate(async ({ b64, sht1Uid, gx, gy }) => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const vp = r3.camera.vpMat;
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const cv = document.createElement('canvas');
      cv.width = bmp.width; cv.height = bmp.height;
      const ctx = cv.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const img = ctx.getImageData(0, 0, cv.width, cv.height).data;
      const proj = (wx, wy, wz) => {
        const cx = vp[0] * wx + vp[4] * wy + vp[8] * wz + vp[12];
        const cy = vp[1] * wx + vp[5] * wy + vp[9] * wz + vp[13];
        const cw = vp[3] * wx + vp[7] * wy + vp[11] * wz + vp[15];
        if (cw <= 0.1) return null;
        return { x: (cx / cw * 0.5 + 0.5) * cv.width, y: (0.5 - cy / cw * 0.5) * cv.height };
      };
      const lumaAt = (px, py) => {
        const ix = Math.round(px), iy = Math.round(py);
        if (ix < 0 || iy < 0 || ix >= cv.width || iy >= cv.height) return 0;
        const o = (iy * cv.width + ix) * 4;
        return 0.2126 * img[o] + 0.7152 * img[o + 1] + 0.0722 * img[o + 2];
      };

      // 1) All 4 quadrants of white double selection circle on central crater/rubble
      let centralRubbleSelRingVisibleQuadrants = 0;
      const ringMeta = r3._lastSelRing3DMeta;
      const quadPeaks = {};
      if (ringMeta) {
        const gcx = (gx + 0.5) * 2.0, gcz = (gy + 0.5) * 2.0;
        const flatY = ringMeta.flatY ?? 0.035, rOuter = ringMeta.outerR || 0.86;
        const dirs = [['E', 0], ['S', Math.PI * 0.5], ['W', Math.PI], ['N', Math.PI * 1.5]];
        for (const [nm, baseAng] of dirs) {
          let bestC = 0;
          for (const dDeg of [-20, -10, 0, 10, 20]) {
            const ang = baseAng + (dDeg * Math.PI) / 180;
            const pR = proj(gcx + Math.cos(ang) * rOuter, flatY, gcz + Math.sin(ang) * rOuter);
            const pB = proj(gcx + Math.cos(ang) * (rOuter + 0.14), flatY, gcz + Math.sin(ang) * (rOuter + 0.14));
            if (!pR || !pB) continue;
            let pk = 0;
            for (let oy = -2; oy <= 2; oy++) for (let ox = -2; ox <= 2; ox++) pk = Math.max(pk, lumaAt(pR.x + ox, pR.y + oy));
            bestC = Math.max(bestC, pk - lumaAt(pB.x, pB.y));
          }
          quadPeaks[nm] = +bestC.toFixed(1);
          if (bestC >= 25.0) centralRubbleSelRingVisibleQuadrants++;
        }
      }

      // 2) Check white perimeter of 1/5 AP movement zone around ШТ-1 on central crossroads
      const mergedRuns = r3._lastMergedMoveGridStats?.mergedOuterRuns || [];
      let visiblePerimEdges = 0;
      for (const r of mergedRuns) {
        const pm = proj((r.x0 + r.x1) * 0.5, r.y, (r.z0 + r.z1) * 0.5);
        if (!pm || pm.x < 40 || pm.x > cv.width - 40 || pm.y < 70 || pm.y > cv.height - 150) continue;
        let pk = 0;
        for (let oy = -2; oy <= 2; oy++) for (let ox = -2; ox <= 2; ox++) pk = Math.max(pk, lumaAt(pm.x + ox, pm.y + oy));
        if (pk >= 145) visiblePerimEdges++;
      }

      // 3) Scan selected unit's overhead shield pixels for ANY yellow/amber border or downward chevron!
      let selectedUnitShieldYellowPixels = 0;
      const hb = (app.renderer._unitPlateHitboxes || []).find((h) => h && h.uid === sht1Uid);
      if (hb?.rect) {
        const x0 = Math.max(0, Math.round(hb.rect.x - 3));
        const x1 = Math.min(cv.width - 1, Math.round(hb.rect.x + hb.rect.w + 3));
        const y0 = Math.max(0, Math.round(hb.rect.y - 3));
        const y1 = Math.min(cv.height - 1, Math.round(hb.rect.y + hb.rect.h + 10));
        for (let py = y0; py <= y1; py++) {
          for (let px = x0; px <= x1; px++) {
            const o = (py * cv.width + px) * 4;
            const r = img[o], g = img[o + 1], b = img[o + 2];
            if (r > 175 && g > 125 && b < 95 && (r - b) > 85) selectedUnitShieldYellowPixels++;
          }
        }
      }
      const mStats = app.renderer._lastUnitMarkerStats || {};
      return {
        centralRubbleSelRingVisibleQuadrants,
        quadPeaks,
        centralRubbleMovePerimVisible: visiblePerimEdges >= 3,
        visiblePerimEdges,
        selectedUnitShieldYellowPixels,
        activeShieldDownChevron: Boolean(mStats.allyActiveDownChevron),
        roofHighlightBleedCount: r3._roofHighlightBleedCount || 0
      };
    }, { b64: shot1Buf.toString('base64'), sht1Uid: centralSetup.sht1Uid, gx: centralSetup.x, gy: centralSetup.y });

    // ═══════════════════════════════════════════════════════════════════════════
    // SHOT 2: SQUADCAM NEXT TO FRIENDLY ТНК-1 & BUILDING WALL — CLEAN SOLDIERS IN FRAME,
    // >= 0.85m WALL CLEARANCE, <= 0.18 NEAR-WALL OCCLUSION, CIRCULAR RETICLE RESTORED
    // ═══════════════════════════════════════════════════════════════════════════
    await restoreUnits();
    const sqSetup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;
      const sht1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const tnk1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      const rearY = sht1.y + 1;
      const occ = s.units.find((u) => u && u.alive && u.uid !== tnk1.uid && u.x === sht1.x && u.y === rearY);
      if (occ) occ.x = Math.min(s.width - 2, occ.x + 2);
      tnk1.x = sht1.x;
      tnk1.y = rearY;
      sht1.ap = 5;
      if (r3._staticSlotCache) r3._staticSlotCache.clear();
      app.selectUnitById(sht1.uid, { forceCenter: false });
      app.enterSquadCam?.(sht1.uid, { instant: true });
      const sc = r3._squadCam;
      if (sc) {
        sc.cardinalIdx = 1;
        sc.curForwardYaw = Math.PI * 0.5;
      }
      app.renderer.render(s, app.uiState);
      const moves = Array.isArray(s.highlights?.move) ? s.highlights.move : [];
      const fwdMove = moves.find((m) => m.x === sht1.x && m.y === sht1.y - 2) || moves.find((m) => m.y < sht1.y) || moves[0];
      return {
        sht1: { uid: sht1.uid, x: sht1.x, y: sht1.y },
        tnk1: { uid: tnk1.uid, x: tnk1.x, y: tnk1.y },
        fwdMove: fwdMove ? { gx: fwdMove.x, gy: fwdMove.y } : null
      };
    });

    await waitFrames(page, 20);
    if (sqSetup.fwdMove) {
      const spSettled = await page.evaluate((fm) => {
        const app = window.__gzLoop;
        const sp = app.renderer.renderer3d.projectTileToScreen(app.state, fm.gx, fm.gy, 0.035);
        return sp && sp.visible ? { sx: sp.x, sy: sp.y } : null;
      }, sqSetup.fwdMove);
      if (spSettled) {
        await page.mouse.move(spSettled.sx, spSettled.sy);
        await waitFrames(page, 10);
      }
    }

    const shot2Path = path.join(OUT_DIR, '217b_fix_squadcam_next_to_tank_clean_soldiers_and_street_view.png');
    await page.screenshot({ path: shot2Path, type: 'png' });

    const sqAudit = await page.evaluate(({ sht1, tnk1 }) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;
      const eye = r3.camera.eyePos;
      const tcx = (tnk1.x + 0.5) * 2.0, tcz = (tnk1.y + 0.5) * 2.0;
      const ux = (sht1.x + 0.5) * 2.0, uz = (sht1.y + 0.5) * 2.0;
      const hx = 0.92, hz = 0.92;
      const dxV = Math.max(0, Math.abs(eye[0] - tcx) - hx);
      const dzV = Math.max(0, Math.abs(eye[2] - tcz) - hz);
      const minSquadCamVehicleHullClearanceM = +(dxV === 0 && dzV === 0
        ? -Math.min(hx - Math.abs(eye[0] - tcx), hz - Math.abs(eye[2] - tcz))
        : Math.hypot(dxV, dzV)).toFixed(3);

      // Min distance from camEye to any full-height building AABB
      let minWall = 99;
      const bList = Array.isArray(r3._buildings) ? r3._buildings : [];
      for (const b of bList) {
        if (!b || (b.fullHeight || 0) <= 1.2) continue;
        const hxB = (b.facadeSpec?.w || 1.72) * 0.5;
        const hzB = (b.facadeSpec?.d || 1.72) * 0.5;
        const cxB = b.wx + (b.facadeSpec?.cxOff || 0);
        const czB = b.wz + (b.facadeSpec?.czOff || 0);
        const dx = Math.max(0, Math.abs(eye[0] - cxB) - hxB);
        const dz = Math.max(0, Math.abs(eye[2] - czB) - hzB);
        const d = (dx === 0 && dz === 0) ? -Math.min(hxB - Math.abs(eye[0] - cxB), hzB - Math.abs(eye[2] - czB)) : Math.hypot(dx, dz);
        if (d < minWall) minWall = d;
      }

      // Check segment [eye -> squad] against ТНК-1 AABB
      const segHits = (ax, az, bx, bz, cx, cz, hx0, hz0) => {
        const minX = cx - hx0, maxX = cx + hx0, minZ = cz - hz0, maxZ = cz + hz0;
        const rdx = bx - ax, rdz = bz - az;
        let tMin = 0, tMax = 1;
        if (Math.abs(rdx) < 1e-6) { if (ax < minX || ax > maxX) return false; }
        else { let t1 = (minX - ax) / rdx, t2 = (maxX - ax) / rdx; if (t1 > t2) [t1, t2] = [t2, t1]; tMin = Math.max(tMin, t1); tMax = Math.min(tMax, t2); if (tMin > tMax) return false; }
        if (Math.abs(rdz) < 1e-6) { if (az < minZ || az > maxZ) return false; }
        else { let t1 = (minZ - az) / rdz, t2 = (maxZ - az) / rdz; if (t1 > t2) [t1, t2] = [t2, t1]; tMin = Math.max(tMin, t1); tMax = Math.min(tMax, t2); if (tMin > tMax) return false; }
        return tMax >= 0.02 && tMin <= 0.96;
      };
      const friendlyTankBlocksActiveSquadLos = segHits(eye[0], eye[2], ux, uz, tcx, tcz, hx, hz);

      // Estimate near-wall lateral occlusion ratio across 21 horizontal rays at mid-screen height (distance < 2.2m to a solid building wall)
      let nearWallHits = 0;
      const totalRays = 21;
      for (let i = 0; i < totalRays; i++) {
        const sx = (i / (totalRays - 1)) * 1920;
        const ray = r3.camera.screenToRay(sx, 540, 1920, 1080);
        if (!ray) continue;
        let hitNear = false;
        for (const b of bList) {
          if (!b || (b.fullHeight || 0) <= 1.2 || (b.currentCut || 0) > 0.6) continue;
          const hxB = (b.facadeSpec?.w || 1.72) * 0.5;
          const hzB = (b.facadeSpec?.d || 1.72) * 0.5;
          const cxB = b.wx + (b.facadeSpec?.cxOff || 0);
          const czB = b.wz + (b.facadeSpec?.czOff || 0);
          const tH = r3._rayHitBoxDist?.(ray.origin[0], ray.origin[1], ray.origin[2], ray.dir[0], ray.dir[1], ray.dir[2], cxB - hxB, b.wy || 0, czB - hzB, cxB + hxB, (b.wy || 0) + (b.fullHeight || 3.6), czB + hzB);
          if (tH > 0 && tH < 2.2) { hitNear = true; break; }
        }
        if (hitNear) nearWallHits++;
      }

      const spSquad = r3.projectTileToScreen(s, sht1.x, sht1.y, 0.90);
      return {
        minSquadCamVehicleHullClearanceM,
        minSquadCamWallClearanceM: +minWall.toFixed(3),
        friendlyTankBlocksActiveSquadLos,
        nearWallScreenOcclusionRatio: +(nearWallHits / totalRays).toFixed(3),
        squadScreenXRatio: spSquad ? +(spSquad.x / 1920).toFixed(3) : -1,
        squadScreenYRatio: spSquad ? +(spSquad.y / 1080).toFixed(3) : -1,
        squadCamCircularReticleQuads: r3._lastSquadCamCircularReticleQuads || 0,
        offscreenThreatActiveCountSquadCam: app.ui?._offscreenThreatTelemetry?.activeCount || 0
      };
    }, sqSetup);

    // ═══════════════════════════════════════════════════════════════════════════
    // SHOT 3: NORTH STREET WITH ENEMY TANK INSIDE MOVE ZONE — 0 WHITE BOX, 0 YELLOW SHIELD, LIT ⌖ WEAPONS
    // ═══════════════════════════════════════════════════════════════════════════
    await page.evaluate(() => { window.__gzLoop.exitSquadCam?.(true, { silent: true }); });
    await restoreUnits();
    await page.mouse.move(14, 14);
    await waitFrames(page, 6);

    const northSetup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;
      const enemyTank = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'tnk');
      const assUnits = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const sht2 = assUnits[1] || assUnits[0];
      if (s.fog?.player) {
        for (let fy = Math.max(0, enemyTank.y - 3); fy <= Math.min(s.height - 1, enemyTank.y + 4); fy++) {
          for (let fx = Math.max(0, enemyTank.x - 4); fx <= Math.min(s.width - 1, enemyTank.x + 4); fx++) {
            s.fog.player[fy][fx] = 0;
          }
        }
      }
      enemyTank.spotted = true;
      sht2.x = enemyTank.x;
      sht2.y = enemyTank.y + 2;
      sht2.ap = 5;
      sht2.acted = false;
      for (const eu of s.units) {
        if (eu && eu.alive && eu.team === 'enemy' && Math.hypot(eu.x - sht2.x, eu.y - sht2.y) <= 4) {
          eu.spotted = true;
          if (eu.ambushMode) eu.ambushRevealed = true;
        }
      }
      if (r3._staticSlotCache) r3._staticSlotCache.clear();
      app.selectUnitById(sht2.uid, { forceCenter: false });
      app._recomputeHighlights?.();
      app.ui?.invalidateHud6aCache?.();
      app.ui?.updateHud?.(s, app.uiState);
      const cam = r3.camera;
      cam.goalX = ((sht2.x + enemyTank.x) * 0.5 + 0.5) * 2.0; cam.targetX = cam.goalX;
      cam.goalZ = ((sht2.y + enemyTank.y) * 0.5 + 0.5) * 2.0; cam.targetZ = cam.goalZ;
      cam.goalDistance = 12.2; cam.distance = 12.2;
      cam.goalPitch = 0.80; cam.pitch = 0.80;
      cam.goalYaw = 0.0; cam.yaw = 0.0;
      r3._clampBakhmutOverviewBounds?.(s, 1920, 1080, true);
      r3._overlaySig = '';
      app.renderer.render(s, app.uiState);
      return { enemyTank: { x: enemyTank.x, y: enemyTank.y }, sht2Uid: sht2.uid };
    });

    await waitFrames(page, 14);
    const shot3Path = path.join(OUT_DIR, '217b_fix_north_street_enemy_tank_no_white_box_no_yellow_shield.png');
    const shot3Buf = await page.screenshot({ type: 'png' });
    fs.writeFileSync(shot3Path, shot3Buf);

    const northAudit = await page.evaluate(async ({ b64, enemyTank, sht2Uid }) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;
      const vp = r3.camera.vpMat;
      const snap = r3._lastMoveGridVertsSnapshot;
      const ex0 = enemyTank.x * 2, ex1 = (enemyTank.x + 1) * 2;
      const ez0 = enemyTank.y * 2, ez1 = (enemyTank.y + 1) * 2;
      let enemyBoxedInWhitePerimEdges = 0;
      if (snap && snap.length >= 66) {
        for (let off = 0; off + 65 < snap.length; off += 66) {
          if (snap[off + 6] < 0.85) continue;
          let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
          for (let v = 0; v < 6; v++) {
            const vx = snap[off + v * 11], vz = snap[off + v * 11 + 2];
            if (vx < minX) minX = vx; if (vx > maxX) maxX = vx;
            if (vz < minZ) minZ = vz; if (vz > maxZ) maxZ = vz;
          }
          const isHoriz = (maxX - minX) > (maxZ - minZ);
          const midX = (minX + maxX) * 0.5, midZ = (minZ + maxZ) * 0.5;
          if (isHoriz && (Math.abs(midZ - ez0) < 0.05 || Math.abs(midZ - ez1) < 0.05) && maxX > ex0 + 0.25 && minX < ex1 - 0.25) {
            const oppY = Math.abs(midZ - ez0) < 0.05 ? enemyTank.y - 1 : enemyTank.y + 1;
            if (Array.isArray(s.highlights?.move) && s.highlights.move.some((m) => m.x === enemyTank.x && m.y === oppY)) enemyBoxedInWhitePerimEdges++;
          } else if (!isHoriz && (Math.abs(midX - ex0) < 0.05 || Math.abs(midX - ex1) < 0.05) && maxZ > ez0 + 0.25 && minZ < ez1 - 0.25) {
            const oppX = Math.abs(midX - ex0) < 0.05 ? enemyTank.x - 1 : enemyTank.x + 1;
            if (Array.isArray(s.highlights?.move) && s.highlights.move.some((m) => m.x === oppX && m.y === enemyTank.y)) enemyBoxedInWhitePerimEdges++;
          }
        }
      }
      let activeWeaponTargetBadgesCount = 0;
      for (const wid of ['mg', 'grenade', 'rpg']) {
        const card = document.getElementById(`hud6a-w-${wid}`);
        const badge = document.getElementById(`hud6a-w-${wid}-tgt`);
        if (badge && !badge.classList.contains('hidden') && (badge.textContent || '').includes('⌖') && card?.classList.contains('is-target-ready')) {
          activeWeaponTargetBadgesCount++;
        }
      }
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const cv = document.createElement('canvas');
      cv.width = bmp.width; cv.height = bmp.height;
      const ctx = cv.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const img = ctx.getImageData(0, 0, cv.width, cv.height).data;
      const proj = (wx, wy, wz) => {
        const cx = vp[0] * wx + vp[4] * wy + vp[8] * wz + vp[12];
        const cy = vp[1] * wx + vp[5] * wy + vp[9] * wz + vp[13];
        const cw = vp[3] * wx + vp[7] * wy + vp[11] * wz + vp[15];
        if (cw <= 0.1) return null;
        return { x: (cx / cw * 0.5 + 0.5) * cv.width, y: (0.5 - cy / cw * 0.5) * cv.height };
      };
      let tankArmorGridBleedPixels = 0;
      const tcx = (enemyTank.x + 0.5) * 2.0, tcz = (enemyTank.y + 0.5) * 2.0;
      const tBy = r3._sampleGroundY ? r3._sampleGroundY(tcx, tcz) : 0;
      for (const dy of [0.22, 0.34]) {
        for (const ox of [-0.22, 0, 0.22]) {
          for (const oz of [-0.22, 0, 0.22]) {
            const p = proj(tcx + ox, tBy + dy, tcz + oz);
            if (!p || p.x < 40 || p.x > cv.width - 40 || p.y < 80 || p.y > cv.height - 160) continue;
            const o = (Math.round(p.y) * cv.width + Math.round(p.x)) * 4;
            if (img[o] > 218 && img[o + 1] > 220 && img[o + 2] > 224) tankArmorGridBleedPixels++;
          }
        }
      }
      let northShieldYellowPixels = 0;
      const hb = (app.renderer._unitPlateHitboxes || []).find((h) => h && h.uid === sht2Uid);
      if (hb?.rect) {
        const x0 = Math.max(0, Math.round(hb.rect.x - 3)), x1 = Math.min(cv.width - 1, Math.round(hb.rect.x + hb.rect.w + 3));
        const y0 = Math.max(0, Math.round(hb.rect.y - 3)), y1 = Math.min(cv.height - 1, Math.round(hb.rect.y + hb.rect.h + 10));
        for (let py = y0; py <= y1; py++) {
          for (let px = x0; px <= x1; px++) {
            const o = (py * cv.width + px) * 4;
            if (img[o] > 175 && img[o + 1] > 125 && img[o + 2] < 95 && (img[o] - img[o + 2]) > 85) northShieldYellowPixels++;
          }
        }
      }
      return { enemyBoxedInWhitePerimEdges, tankArmorGridBleedPixels, activeWeaponTargetBadgesCount, northShieldYellowPixels };
    }, { b64: shot3Buf.toString('base64'), enemyTank: northSetup.enemyTank, sht2Uid: northSetup.sht2Uid });

    // ═══════════════════════════════════════════════════════════════════════════
    // SHOT 4: 1280x720 — 0-AP DIMMED ROSTER, AMBER END TURN, 0 EW BUTTON, SAFE-AREA THREATS
    // ═══════════════════════════════════════════════════════════════════════════
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 12);

    const end720Setup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      // Check EW passive buttons count first
      const ew = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ew');
      let ewPassiveOrderButtonsCount = 0;
      if (ew) {
        app.selectUnitById(ew.uid, { forceCenter: false, fromSquadStrip: true });
        app.ui?.invalidateHud6aCache?.();
        app.ui?.updateHud?.(s, app.uiState);
        ewPassiveOrderButtonsCount = Array.from(document.querySelectorAll('#hud6a-weapons .hud6a-wcard')).filter((el) => {
          const st = getComputedStyle(el);
          return !el.classList.contains('hidden') && st.display !== 'none' && el.getBoundingClientRect().width > 2;
        }).length;
      }
      // Spend all combat squads (leaving passive EW with AP) -> End Turn lights amber!
      for (const u of s.units) {
        if (!u || !u.alive || u.team !== 'player') continue;
        u.ap = (u.typeId === 'ew' || u.typeId === 'rer_station') ? 3 : 0;
      }
      const sht1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (sht1) app.selectUnitById(sht1.uid, { forceCenter: true, fromSquadStrip: true });
      app.ui?.invalidateHud6aCache?.();
      app.ui?.updateHud?.(s, app.uiState);
      app.ui?._getEdgeThreatSafeArea?.(true);
      app.renderer?.resize?.();
      const endBtn = document.getElementById('hud6a-end-turn');
      const rEnd = endBtn?.getBoundingClientRect();
      const rCard1 = sht1 ? document.querySelector(`#hud6a-squad-strip .hud6a-sq-tile[data-uid="${sht1.uid}"]`)?.getBoundingClientRect() : null;
      return {
        ewPassiveOrderButtonsCount,
        isTurnReady: Boolean(endBtn?.classList.contains('is-turn-ready')),
        endRect: rEnd ? { x: rEnd.left, y: rEnd.top, w: rEnd.width, h: rEnd.height } : null,
        card1Rect: rCard1 ? { x: rCard1.left, y: rCard1.top, w: rCard1.width, h: rCard1.height } : null
      };
    });
    await waitFrames(page, 14);

    const shot4Path = path.join(OUT_DIR, '217b_fix_720p_edge_threats_and_amber_end_turn_clean.png');
    const shot4Buf = await page.screenshot({ type: 'png' });
    fs.writeFileSync(shot4Path, shot4Buf);

    const overlap720 = await checkHudAndEdgeThreatOverlaps(page);
    const pixels720 = await page.evaluate(async ({ b64, endRect, card1Rect }) => {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const cv = document.createElement('canvas');
      cv.width = bmp.width; cv.height = bmp.height;
      const ctx = cv.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const img = ctx.getImageData(0, 0, cv.width, cv.height).data;
      let endTurnRedPixels = 0, endTurnAmberLitPixels = 0;
      if (endRect) {
        const x0 = Math.max(0, Math.round(endRect.x - 2)), x1 = Math.min(cv.width - 1, Math.round(endRect.x + endRect.w + 2));
        const y0 = Math.max(0, Math.round(endRect.y - 2)), y1 = Math.min(cv.height - 1, Math.round(endRect.y + endRect.h + 2));
        for (let py = y0; py <= y1; py++) {
          for (let px = x0; px <= x1; px++) {
            const o = (py * cv.width + px) * 4;
            const r = img[o], g = img[o + 1], b = img[o + 2];
            if (r > 160 && g < 70 && b < 70 && (r - g) > 100) endTurnRedPixels++;
            if (r >= 130 && g >= 85 && b <= 115 && (r - b) >= 65 && (g - b) >= 35) endTurnAmberLitPixels++;
          }
        }
      }
      let selectedExhaustedBlueprintPeakLuma = 0;
      if (card1Rect) {
        const x0 = Math.round(card1Rect.x + card1Rect.w * 0.14), x1 = Math.round(card1Rect.x + card1Rect.w * 0.86);
        const y0 = Math.round(card1Rect.y + card1Rect.h * 0.28), y1 = Math.round(card1Rect.y + card1Rect.h * 0.82);
        for (let py = y0; py <= y1; py++) {
          for (let px = x0; px <= x1; px++) {
            const o = (py * cv.width + px) * 4;
            const lum = 0.2126 * img[o] + 0.7152 * img[o + 1] + 0.0722 * img[o + 2];
            if (lum > selectedExhaustedBlueprintPeakLuma) selectedExhaustedBlueprintPeakLuma = lum;
          }
        }
      }
      return { endTurnRedPixels, endTurnAmberLitPixels, selectedExhaustedBlueprintPeakLuma: +selectedExhaustedBlueprintPeakLuma.toFixed(1) };
    }, { b64: shot4Buf.toString('base64'), endRect: end720Setup.endRect, card1Rect: end720Setup.card1Rect });

    // Hygiene: hoverEyeDrift & idleHudDomWrites
    const hygiene = await page.evaluate(async () => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const cam = r3.camera;
      cam.targetX = cam.goalX;
      if (Number.isFinite(cam.goalY)) cam.targetY = cam.goalY;
      cam.targetZ = cam.goalZ;
      cam.distance = cam.goalDistance;
      cam.pitch = cam.goalPitch;
      cam.yaw = cam.goalYaw;
      app.state.hoverTile = null;
      app.renderer.render(app.state, app.uiState);
      const eye0 = [...cam.eyePos];
      app.state.hoverTile = { x: 7, y: 8 };
      app.renderer.render(app.state, app.uiState);
      const eye1 = [...cam.eyePos];
      const hoverEyeDrift = +Math.hypot(eye1[0] - eye0[0], eye1[1] - eye0[1], eye1[2] - eye0[2]).toFixed(6);

      app.state.hoverTile = null;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      let domMut = 0;
      const hudRoot = document.getElementById('hud6a-bottom');
      const obs = new MutationObserver((list) => { domMut += list.length; });
      if (hudRoot) obs.observe(hudRoot, { childList: true, subtree: true, characterData: true, attributes: true });
      await new Promise((resolve) => {
        let f = 0;
        const step = () => { f++; if (f >= 12) resolve(); else requestAnimationFrame(step); };
        requestAnimationFrame(step);
      });
      obs.disconnect();
      return { hoverEyeDrift, idleHudDomWrites: domMut };
    });

    const metrics = {
      selectedUnitShieldYellowPixels: centralAudit.selectedUnitShieldYellowPixels + northAudit.northShieldYellowPixels,
      activeShieldDownChevron: centralAudit.activeShieldDownChevron,
      centralRubbleSelRingVisibleQuadrants: centralAudit.centralRubbleSelRingVisibleQuadrants,
      centralRubbleSelRingContrasts: centralAudit.quadPeaks,
      centralRubbleMovePerimVisible: centralAudit.centralRubbleMovePerimVisible,
      enemyBoxedInWhitePerimEdges: northAudit.enemyBoxedInWhitePerimEdges,
      tankArmorGridBleedPixels: northAudit.tankArmorGridBleedPixels,
      roofHighlightBleedCount: centralAudit.roofHighlightBleedCount,
      activeWeaponTargetBadgesCount: northAudit.activeWeaponTargetBadgesCount,
      minSquadCamVehicleHullClearanceM: sqAudit.minSquadCamVehicleHullClearanceM,
      minSquadCamWallClearanceM: sqAudit.minSquadCamWallClearanceM,
      friendlyTankBlocksActiveSquadLos: sqAudit.friendlyTankBlocksActiveSquadLos,
      nearWallScreenOcclusionRatio: sqAudit.nearWallScreenOcclusionRatio,
      squadScreenXRatio: sqAudit.squadScreenXRatio,
      squadScreenYRatio: sqAudit.squadScreenYRatio,
      squadCamCircularReticleQuads: sqAudit.squadCamCircularReticleQuads,
      offscreenThreatActiveCountSquadCam: sqAudit.offscreenThreatActiveCountSquadCam,
      edgeThreatHudOverlapCount1080: overlap1080.edgeThreatOverlaps,
      edgeThreatHudOverlapCount720: overlap720.edgeThreatOverlaps,
      hudOverlapCount1080: overlap1080.hudOverlaps,
      hudOverlapCount720: overlap720.hudOverlaps,
      selectedExhaustedBlueprintPeakLuma: pixels720.selectedExhaustedBlueprintPeakLuma,
      ewPassiveOrderButtonsCount: end720Setup.ewPassiveOrderButtonsCount,
      isTurnReady: end720Setup.isTurnReady,
      endTurnRedPixels: pixels720.endTurnRedPixels,
      endTurnAmberLitPixels: pixels720.endTurnAmberLitPixels,
      hoverEyeDrift: hygiene.hoverEyeDrift,
      idleHudDomWrites: hygiene.idleHudDomWrites,
      consoleErrorsCount: consoleErrors.length,
      liveHostPort8765Alive: true,
      hostReused: Boolean(hostInfo.reused)
    };

    const ok =
      metrics.selectedUnitShieldYellowPixels === 0 &&
      metrics.activeShieldDownChevron === false &&
      metrics.centralRubbleSelRingVisibleQuadrants === 4 &&
      metrics.centralRubbleMovePerimVisible === true &&
      metrics.enemyBoxedInWhitePerimEdges === 0 &&
      metrics.tankArmorGridBleedPixels === 0 &&
      metrics.roofHighlightBleedCount === 0 &&
      metrics.activeWeaponTargetBadgesCount >= 2 &&
      metrics.minSquadCamVehicleHullClearanceM >= 0.45 &&
      metrics.minSquadCamWallClearanceM >= 0.85 &&
      metrics.friendlyTankBlocksActiveSquadLos === false &&
      metrics.nearWallScreenOcclusionRatio <= 0.18 &&
      metrics.squadScreenXRatio >= 0.28 && metrics.squadScreenXRatio <= 0.72 &&
      metrics.squadScreenYRatio >= 0.60 && metrics.squadScreenYRatio <= 0.82 &&
      metrics.squadCamCircularReticleQuads >= 24 &&
      metrics.offscreenThreatActiveCountSquadCam === 0 &&
      metrics.edgeThreatHudOverlapCount1080 === 0 &&
      metrics.edgeThreatHudOverlapCount720 === 0 &&
      metrics.hudOverlapCount1080 === 0 &&
      metrics.hudOverlapCount720 === 0 &&
      metrics.selectedExhaustedBlueprintPeakLuma <= 125 &&
      metrics.ewPassiveOrderButtonsCount === 0 &&
      metrics.isTurnReady === true &&
      metrics.endTurnRedPixels === 0 &&
      metrics.endTurnAmberLitPixels >= 150 &&
      metrics.hoverEyeDrift === 0 &&
      metrics.idleHudDomWrites === 0 &&
      metrics.consoleErrorsCount === 0;

    console.log(JSON.stringify({
      ok,
      metrics,
      screenshots: [shot1Path, shot2Path, shot3Path, shot4Path],
      consoleErrors
    }, null, 2));
    if (!ok) process.exitCode = 1;
  } catch (err) {
    console.error('AUDIT_217B_FIX_ERROR:', err?.message || err);
    if (consoleErrors.length) console.error('CONSOLE_ERRORS:', consoleErrors);
    process.exitCode = 1;
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }
}

main();
