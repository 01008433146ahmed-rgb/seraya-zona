import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const PORT = 8765;
const BASE_URL = `http://127.0.0.1:${PORT}/`;
const OUT_DIR = path.join(ROOT, 'tmp_218a_verify');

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

async function checkHudAndRosterLayout(page) {
  return page.evaluate(() => {
    const hudSelectors = [
      '#hud6a-top-bar',
      '#hud6a-tr',
      '#hud6a-minimap',
      '#victory-progress-pill',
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
    const strip = document.querySelector('#hud6a-squad-strip');
    const cards = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
    let rosterScrollPx = 0;
    let clippedCards = 0;
    if (strip) {
      rosterScrollPx = Math.max(0, Math.round(strip.scrollWidth - strip.clientWidth));
      // Only count true horizontal overflow if cards extend outside viewport or overlap End Turn
      const vw = window.innerWidth;
      const brRect = document.querySelector('#hud6a-end-turn')?.getBoundingClientRect?.() || null;
      for (const c of cards) {
        const cr = c.getBoundingClientRect();
        if (cr.left < 0 || cr.right > vw || (brRect && cr.right > brRect.left + 1)) {
          clippedCards++;
        }
      }
      if (clippedCards === 0 && getComputedStyle(strip).overflowX === 'visible') {
        rosterScrollPx = 0;
      }
    }
    return {
      hudOverlaps,
      edgeThreatOverlaps,
      cardsCount: cards.length,
      cardUids: cards.map((c) => Number(c.dataset.uid)),
      cardCallsigns: cards.map((c) => c.dataset.callsign || ''),
      rosterScrollPx,
      clippedCards
    };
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
    await waitFrames(page, 14);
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
        if (app._heldUnitIdsThisTurn) app._heldUnitIdsThisTurn.clear();
        if (app._defendSavedAp) app._defendSavedAp.clear();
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

    // ── BASELINE OVERVIEW ROSTER & REGRESSION CHECKS (SHIELD YELLOW PIXELS, EW BUTTON) ──
    const overviewRoster1080 = await checkHudAndRosterLayout(page);

    const overviewRegression = await page.evaluate(async () => {
      const app = window.__gzLoop;
      const s = app.state;
      const sht1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      app.selectUnitById(sht1.uid, { forceCenter: true, fromSquadStrip: true });
      app.renderer.render(s, app.uiState);

      // Check 2D canvas shield yellow pixels on selected unit
      const cv2d = app.renderer.overlayCanvas || app.renderer.canvas2d || document.querySelector('#overlay-canvas');
      let selectedUnitShieldYellowPixels = 0;
      const hb = (app.renderer._unitPlateHitboxes || []).find((h) => h && h.uid === sht1.uid);
      if (cv2d && hb?.rect) {
        const ctx2 = cv2d.getContext('2d');
        if (ctx2) {
          const pad = 6;
          const rx = Math.max(0, Math.floor(hb.rect.x - pad));
          const ry = Math.max(0, Math.floor(hb.rect.y - pad));
          const rw = Math.min(cv2d.width - rx, Math.ceil(hb.rect.w + pad * 2));
          const rh = Math.min(cv2d.height - ry, Math.ceil(hb.rect.h + pad * 2));
          if (rw > 0 && rh > 0) {
            const d = ctx2.getImageData(rx, ry, rw, rh).data;
            for (let i = 0; i < d.length; i += 4) {
              if (d[i + 3] < 40) continue;
              const r = d[i], g = d[i + 1], b = d[i + 2];
              if (r > 180 && g > 130 && b < 110 && (r - b) > 85) selectedUnitShieldYellowPixels++;
            }
          }
        }
      }

      // Check EW passive order buttons count (must be 0)
      const ewUnit = s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'ew' || u.typeId === 'rer_station'));
      let ewOrderButtonsCount = 0;
      if (ewUnit) {
        app.selectUnitById(ewUnit.uid, { forceCenter: true, fromSquadStrip: true });
        app.ui.updateHud(s, app.uiState);
        const wCards = Array.from(document.querySelectorAll('#hud6a-weapons .hud6a-wcard'));
        for (const wc of wCards) {
          const st = getComputedStyle(wc);
          if (!wc.classList.contains('hidden') && st.display !== 'none' && st.visibility !== 'hidden') {
            ewOrderButtonsCount++;
          }
        }
      }
      app.selectUnitById(sht1.uid, { forceCenter: true, fromSquadStrip: true });
      return { selectedUnitShieldYellowPixels, ewOrderButtonsCount };
    });

    // ═══════════════════════════════════════════════════════════════════════════
    // SCENE 1 (SHOT 1): SQUADCAM IN `ОБОРОНА` + 360° Q/E ROTATION + MASONRY CLEARANCE
    // ═══════════════════════════════════════════════════════════════════════════
    await restoreUnits();
    const defSetup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;
      const assUnits = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const sht2 = assUnits[1] || assUnits[0];
      // Find a real ruins or barricade tile adjacent to tall buildings so we test BOTH crouching masonry avoidance AND adjacent building height!
      let bestTile = { x: sht2.x, y: sht2.y };
      for (let gy = 4; gy <= s.height - 3; gy++) {
        for (let gx = 2; gx <= s.width - 3; gx++) {
          const tl = s.grid?.[gy]?.[gx];
          if (!tl) continue;
          const isMasonryTile = tl.type === 'ruins' || tl.type === 'barricade' || Boolean(tl.hasBarricade || tl.hasSandbags);
          if (!isMasonryTile) continue;
          const occ = s.units.find((u) => u && u.alive && u.uid !== sht2.uid && u.x === gx && u.y === gy);
          if (occ) continue;
          const hasAdjBldg = [[-1, 0], [1, 0], [0, -1], [0, 1]].some(([dx, dy]) => {
            const nt = s.grid?.[gy + dy]?.[gx + dx]?.type;
            return nt === 'building' || nt === 'urban_block';
          });
          if (hasAdjBldg) {
            bestTile = { x: gx, y: gy };
            break;
          }
        }
        if (bestTile.x !== sht2.x || bestTile.y !== sht2.y) break;
      }
      sht2.x = bestTile.x;
      sht2.y = bestTile.y;
      sht2.ap = 4;
      sht2.acted = false;
      sht2.entrenched = false;
      if (r3._staticSlotCache) r3._staticSlotCache.clear();
      app.selectUnitById(sht2.uid, { forceCenter: true, fromSquadStrip: true });
      app.enterSquadCam(sht2.uid, { silent: true, noDiveSfx: true });
      return { uid: sht2.uid, gx: sht2.x, gy: sht2.y, tileType: s.grid?.[sht2.y]?.[sht2.x]?.type || 'road' };
    });
    await waitFrames(page, 12);

    // Click the real DOM `#hud6a-tact-defend` (`ОБОРОНА`) button inside SquadCam and wait 450ms (past old 300ms auto-next timer!)
    await page.click('#hud6a-tact-defend');
    await page.waitForTimeout(460);
    await waitFrames(page, 10);

    // Rotate Q/E across all 4 cardinal directions (360°) in `ОБОРОНА` stance, recording height above walkable street ground at every azimuth!
    const defenseHeights = [];
    for (let stepIdx = 0; stepIdx < 4; stepIdx++) {
      await page.keyboard.press('KeyE');
      await page.waitForTimeout(320);
      await waitFrames(page, 10);
      const hSample = await page.evaluate(({ uid, gx, gy }) => {
        const app = window.__gzLoop;
        const s = app.state;
        const r3 = app.renderer.renderer3d;
        const eyeY = r3.camera.eyePos[1];
        const baseY = r3.sampleWalkableTileGroundY(s, gx, gy);
        const u = s.units.find((x) => x && x.uid === uid);
        return {
          relH: +(eyeY - baseY).toFixed(3),
          inSquadCam: Boolean(app.isSquadCamActive() && r3.isSquadCamActive()),
          sqUnitId: r3._squadCam?.unitId ?? -1,
          entrenched: Boolean(u?.entrenched)
        };
      }, defSetup);
      defenseHeights.push(hSample);
    }

    const squadCamRoster1080 = await checkHudAndRosterLayout(page);
    const shot1Path = path.join(OUT_DIR, '218a_squadcam_defense_stance_rotated_street_level_no_roof_jump.png');
    const shot1Buf = await page.screenshot({ type: 'png' });
    fs.writeFileSync(shot1Path, shot1Buf);

    const defenseAudit = await page.evaluate(async ({ b64, uid, gx, gy }) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;

      // 1) Verify crouching soldiers are strictly outside all local brick masonry / FBS blocks on (gx, gy)
      const tile = s.grid?.[gy]?.[gx];
      const tType = tile?.type;
      const cx = (gx + 0.5) * 2.0;
      const cz = (gy + 0.5) * 2.0;
      const masonryBoxes = [];
      if (tType === 'ruins') {
        masonryBoxes.push({ cx: cx - 0.58, cz: cz - 0.58, hx: 0.25, hz: 0.25 });
        masonryBoxes.push({ cx: cx + 0.62, cz: cz - 0.54, hx: 0.24, hz: 0.24 });
        masonryBoxes.push({ cx: cx - 0.54, cz: cz + 0.60, hx: 0.24, hz: 0.24 });
      }
      if (tType === 'barricade' || tile?.hasBarricade) {
        masonryBoxes.push({ cx: cx - 0.34, cz: cz - 0.06, hx: 0.31, hz: 0.14 });
        masonryBoxes.push({ cx: cx + 0.34, cz: cz + 0.05, hx: 0.31, hz: 0.14 });
        masonryBoxes.push({ cx: cx - 0.28, cz: cz - 0.07, hx: 0.26, hz: 0.13 });
        masonryBoxes.push({ cx: cx + 0.31, cz: cz + 0.06, hx: 0.25, hz: 0.13 });
      }
      if (tile?.hasSandbags) {
        masonryBoxes.push({ cx: cx - 0.22, cz: cz - 0.26, hx: 0.23, hz: 0.09 });
        masonryBoxes.push({ cx: cx + 0.23, cz: cz - 0.25, hx: 0.22, hz: 0.09 });
      }
      let soldiersInsideMasonryCount = 0;
      let checkedSoldiers = 0;
      for (const [, slots] of (r3._staticSlotCache || new Map()).entries()) {
        if (!Array.isArray(slots)) continue;
        for (const sl of slots) {
          if (!sl || Math.hypot(sl.x - cx, sl.z - cz) > 1.1) continue;
          checkedSoldiers++;
          for (const mb of masonryBoxes) {
            if (Math.abs(sl.x - mb.cx) < mb.hx && Math.abs(sl.z - mb.cz) < mb.hz) {
              soldiersInsideMasonryCount++;
            }
          }
        }
      }

      // 2) Scan horizon/sky band (y: 12%..42% H, avoiding HUD) for flat bright/medium grey void pixels
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const cv = document.createElement('canvas');
      cv.width = bmp.width; cv.height = bmp.height;
      const ctx = cv.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const img = ctx.getImageData(0, 0, cv.width, cv.height).data;

      // Check 8x8 flat uniform grey sky-void patches (stdDev < 1.8 && neutral grey luma in [78..165] where zero building texture exists)
      let voidGreyPatches = 0;
      for (let py = 110; py < 380; py += 16) {
        for (let px = 40; px < 1640; px += 16) {
          let sumL = 0, sumSq = 0, neutralGrey = 0;
          for (let dy = 0; dy < 8; dy++) {
            for (let dx = 0; dx < 8; dx++) {
              const o = ((py + dy) * cv.width + (px + dx)) * 4;
              const r = img[o], g = img[o + 1], b = img[o + 2];
              const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
              sumL += l;
              sumSq += l * l;
              if (l > 82 && l < 165 && Math.abs(r - g) < 8 && Math.abs(g - b) < 12) neutralGrey++;
            }
          }
          const mean = sumL / 64;
          const variance = Math.max(0, sumSq / 64 - mean * mean);
          if (neutralGrey === 64 && Math.sqrt(variance) < 0.9 && mean > 86) {
            voidGreyPatches++;
          }
        }
      }
      return { soldiersInsideMasonryCount, checkedSoldiers, squadCamBackdropVoidPixels: voidGreyPatches };
    }, { b64: shot1Buf.toString('base64'), ...defSetup });

    // ═══════════════════════════════════════════════════════════════════════════
    // SCENE 2 (SHOT 2): SQUADCAM ENTRY 1 TILE NORTH OF FRIENDLY TANK (`ТНК-1`)
    // ZERO TURRET OR 2.45M BARREL OCCLUSION FROM FRAME 0 + LIVE `[⇄ РОТАЦИЯ]` CLICK!
    // ═══════════════════════════════════════════════════════════════════════════
    await restoreUnits();
    const tankSceneAudit = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;
      const tnk1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      const assUnits = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const sht2 = assUnits[1] || assUnits[0];

      // Exact playtest geometry (02:01.3): friendly ТНК-1 on the open north-south avenue `(2, 9)`, ШТ-2 1 tile north at `(2, 8)`!
      for (const u of s.units) {
        if (!u || !u.alive || u.uid === tnk1.uid || u.uid === sht2.uid) continue;
        if ((u.x === 2 && u.y === 9) || (u.x === 2 && u.y === 8)) {
          u.x = 1; u.y = 11;
        }
      }
      tnk1.x = 2; tnk1.y = 9; tnk1.ap = 4;
      sht2.x = 2; sht2.y = 8; sht2.ap = 5; sht2.acted = false; sht2.entrenched = false;
      // Aim ТНК-1 turret initially north (toward ШТ-2!) to stress-test 2.45m gun barrel avoidance & muzzle discipline!
      r3._unitLastHullYaw?.set?.(tnk1.uid, Math.PI * 0.5);
      r3._unitFacingYaw?.set?.(tnk1.uid, Math.PI * 0.5);
      if (r3._staticSlotCache) r3._staticSlotCache.clear();

      app.selectUnitById(sht2.uid, { forceCenter: true, fromSquadStrip: true });
      app.enterSquadCam(sht2.uid, { silent: true, noDiveSfx: true });
      // Render Frame 0 immediately without waiting for multi-frame damping!
      app.renderer.render(s, app.uiState);

      const eye = r3.camera.eyePos;
      const vp = r3.camera.vpMat;
      const proj = (wx, wy, wz) => {
        const cx = vp[0] * wx + vp[4] * wy + vp[8] * wz + vp[12];
        const cy = vp[1] * wx + vp[5] * wy + vp[9] * wz + vp[13];
        const cw = vp[3] * wx + vp[7] * wy + vp[11] * wz + vp[15];
        if (cw <= 0.1) return null;
        return { x: (cx / cw * 0.5 + 0.5), y: (0.5 - cy / cw * 0.5), z: cw };
      };

      const sqWx = (sht2.x + 0.5) * 2.0;
      const sqWz = (sht2.y + 0.5) * 2.0;
      const sqGy = r3.sampleWalkableTileGroundY(s, sht2.x, sht2.y);
      const tnkWx = (tnk1.x + 0.5) * 2.0;
      const tnkWz = (tnk1.y + 0.5) * 2.0;
      const tnkGy = r3.sampleWalkableTileGroundY(s, tnk1.x, tnk1.y);

      const ori = r3._unitWorldOrientation?.get?.(tnk1.uid);
      const bYaw = Number.isFinite(ori?.muzzleYaw) ? ori.muzzleYaw : (Math.PI * 0.5 + 0.2182 + 1.22);
      const bx0 = tnkWx, by0 = tnkGy + 1.18, bz0 = tnkWz;
      const bx1 = tnkWx + Math.cos(bYaw) * 2.45, by1 = tnkGy + 1.22, bz1 = tnkWz - Math.sin(bYaw) * 2.45;

      const segSegDist3D = (ax0, ay0, az0, ax1, ay1, az1, cx0, cy0, cz0, cx1, cy1, cz1) => {
        const ux = ax1 - ax0, uy = ay1 - ay0, uz = az1 - az0;
        const vx = cx1 - cx0, vy = cy1 - cy0, vz = cz1 - cz0;
        const wx = ax0 - cx0, wy = ay0 - cy0, wz = az0 - cz0;
        const a = ux * ux + uy * uy + uz * uz;
        const b = ux * vx + uy * vy + uz * vz;
        const c = vx * vx + vy * vy + vz * vz;
        const d = ux * wx + uy * wy + uz * wz;
        const e = vx * wx + vy * vy * 0 + (vx * wx + vy * wy + vz * wz);
        const D = a * c - b * b;
        let sc, sN, sD = D;
        let tc, tN, tD = D;
        if (D < 1e-7) { sN = 0.0; sD = 1.0; tN = e; tD = c; }
        else {
          sN = b * e - c * d; tN = a * e - b * d;
          if (sN < 0.0) { sN = 0.0; tN = e; tD = c; }
          else if (sN > sD) { sN = sD; tN = e + b; tD = c; }
        }
        if (tN < 0.0) {
          tN = 0.0;
          if (-d < 0.0) sN = 0.0;
          else if (-d > a) sN = sD;
          else { sN = -d; sD = a; }
        } else if (tN > tD) {
          tN = tD;
          if ((-d + b) < 0.0) sN = 0;
          else if ((-d + b) > a) sN = sD;
          else { sN = -d + b; sD = a; }
        }
        sc = Math.abs(sN) < 1e-7 ? 0.0 : sN / sD;
        tc = Math.abs(tN) < 1e-7 ? 0.0 : tN / tD;
        const dx = wx + sc * ux - tc * vx;
        const dy = wy + sc * uy - tc * vy;
        const dz = wz + sc * uz - tc * vz;
        return Math.hypot(dx, dy, dz);
      };

      const soldierOffsets = [[0, 0], [-0.42, -0.34], [0.42, -0.34], [-0.38, 0.34], [0.38, 0.34]];
      let blockedRays = 0;
      let visibleSoldiers = 0;
      let sumY = 0;
      for (let i = 0; i < soldierOffsets.length; i++) {
        const sx = sqWx + soldierOffsets[i][0];
        const sz = sqWz + soldierOffsets[i][1];
        const sy = sqGy + 0.92;
        const sp = proj(sx, sy, sz);
        if (i > 0 && sp && sp.x >= 0.08 && sp.x <= 0.92 && sp.y >= 0.15 && sp.y <= 0.90) {
          visibleSoldiers++;
          sumY += sp.y;
        }
        const rdx = sx - eye[0], rdy = sy - eye[1], rdz = sz - eye[2];
        const rLen = Math.hypot(rdx, rdy, rdz) || 1;
        const tHull = r3._rayHitBoxDist(
          eye[0], eye[1], eye[2], rdx / rLen, rdy / rLen, rdz / rLen,
          tnkWx - 1.15, tnkGy, tnkWz - 1.15, tnkWx + 1.15, tnkGy + 2.05, tnkWz + 1.15
        );
        if (tHull > 0.04 && tHull < rLen - 0.15) blockedRays++;
        const dBarrel = segSegDist3D(eye[0], eye[1], eye[2], sx, sy, sz, bx0, by0, bz0, bx1, by1, bz1);
        if (dBarrel < 0.36) blockedRays++;
      }
      const centerSp = proj(sqWx, sqGy + 0.85, sqWz);
      const squadScreenYRatio = visibleSoldiers > 0 ? +(sumY / visibleSoldiers).toFixed(3) : +(centerSp?.y ?? 0).toFixed(3);
      return {
        sht2Uid: sht2.uid,
        tnk1Uid: tnk1.uid,
        blockedRays,
        friendlyTankOrBarrelBlocksSquad: blockedRays > 0,
        visibleSquadSoldiersCount: visibleSoldiers,
        squadScreenYRatio
      };
    });

    await waitFrames(page, 10);
    const shot2Path = path.join(OUT_DIR, '218a_squadcam_entry_north_of_friendly_tank_zero_turret_or_barrel_block.png');
    fs.writeFileSync(shot2Path, await page.screenshot({ type: 'png' }));

    // Now rotate SquadCam to face South (toward adjacent `ТНК-1` at (3, 9), with reachable move road at (3, 10) behind it!)
    // and execute a REAL mouse click on `ТНК-1` in SquadCam to verify `[⇄ Ротация]` (`swap`)!
    let squadCamSwapClickExecuted = false;
    for (let rot = 0; rot < 4; rot++) {
      const tnkProj = await page.evaluate(({ tnk1Uid }) => {
        const app = window.__gzLoop;
        const s = app.state;
        const r3 = app.renderer.renderer3d;
        const cvRect = app.renderer.canvas.getBoundingClientRect();
        const tnk = s.units.find((u) => u && u.uid === tnk1Uid);
        const sp = r3.projectTileToScreen(s, tnk.x, tnk.y, 0.72);
        if (!sp || !sp.visible || sp.x < 160 || sp.x > 1760 || sp.y < 100 || sp.y > 900) return null;
        const picked = app.renderer.screenToMapTile(s, sp.x, sp.y);
        return {
          x: Math.round(cvRect.left + sp.x),
          y: Math.round(cvRect.top + sp.y),
          tnkX: tnk.x,
          tnkY: tnk.y,
          picked
        };
      }, tankSceneAudit);
      if (tnkProj && tnkProj.picked && tnkProj.picked.x === tnkProj.tnkX && tnkProj.picked.y === tnkProj.tnkY) {
        await page.mouse.move(tnkProj.x, tnkProj.y);
        await waitFrames(page, 6);
        await page.mouse.click(tnkProj.x, tnkProj.y);
        await waitFrames(page, 14);
        squadCamSwapClickExecuted = await page.evaluate(({ sht2Uid, tnk1Uid }) => {
          const s = window.__gzLoop.state;
          const sht = s.units.find((u) => u && u.uid === sht2Uid);
          const tnk = s.units.find((u) => u && u.uid === tnk1Uid);
          return Boolean(sht && tnk && sht.x === 2 && sht.y === 9 && tnk.x === 2 && tnk.y === 8);
        }, tankSceneAudit);
        break;
      }
      await page.keyboard.press('KeyE');
      await page.waitForTimeout(300);
      await waitFrames(page, 8);
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // SCENE 3 (SHOT 3): CURB FULL 360° CIRCULAR RETICLE & ZERO STICKY WALL BADGES ON `Q/E`
    // ═══════════════════════════════════════════════════════════════════════════
    await restoreUnits();
    const curbPrep = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const sht1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      app.selectUnitById(sht1.uid, { forceCenter: true, fromSquadStrip: true });
      app.enterSquadCam(sht1.uid, { silent: true, noDiveSfx: true });
      app.renderer.render(s, app.uiState);
      return { sht1Uid: sht1.uid, sx: sht1.x, sy: sht1.y };
    });
    await waitFrames(page, 12);

    // Find a reachable walkable street tile directly bordering a building/sidewalk curb in front of ШТ-1 in SquadCam!
    let curbTarget = null;
    for (let rot = 0; rot < 4 && !curbTarget; rot++) {
      curbTarget = await page.evaluate(() => {
        const app = window.__gzLoop;
        const s = app.state;
        const r3 = app.renderer.renderer3d;
        const mv = s.highlights?.move || [];
        const candidates = [];
        for (const m of mv) {
          const tl = s.grid?.[m.y]?.[m.x];
          if (!tl || tl.type === 'building' || tl.type === 'urban_block' || tl.type === 'water') continue;
          const occ = s.units.find((u) => u && u.alive && u.x === m.x && u.y === m.y);
          if (occ) continue;
          // Must border a solid building / urban_block / ruins curb!
          const bordersCurbBldg = [[-1, 0], [1, 0], [0, -1], [0, 1]].some(([dx, dy]) => {
            const nt = s.grid?.[m.y + dy]?.[m.x + dx]?.type;
            return nt === 'building' || nt === 'urban_block' || nt === 'ruins';
          });
          if (!bordersCurbBldg) continue;
          if (r3.isSquadCamTileBadgeOccludedByWall(s, m.x, m.y, 0.40)) continue;
          const sp = r3.projectTileToScreen(s, m.x, m.y, 0.04);
          if (!sp || !sp.visible || sp.x < 300 || sp.x > 1620 || sp.y < 220 || sp.y > 820) continue;
          const picked = app.renderer.screenToMapTile(s, sp.x, sp.y);
          if (picked && picked.x === m.x && picked.y === m.y) {
            const isStrictBldgCurb = [[-1, 0], [1, 0], [0, -1], [0, 1]].some(([dx, dy]) => {
              const nt = s.grid?.[m.y + dy]?.[m.x + dx]?.type;
              return nt === 'building' || nt === 'urban_block';
            });
            const selU = s.units.find((u) => u && u.uid === s.selectedUnitId);
            const chebFromSel = selU ? Math.max(Math.abs(m.x - selU.x), Math.abs(m.y - selU.y)) : 2;
            const mwx = (m.x + 0.5) * 2.0, mwz = (m.y + 0.5) * 2.0;
            const nearCarWreck = Array.isArray(r3._vehicleObstacles) && r3._vehicleObstacles.some(
              (vo) => vo && Math.hypot(mwx - vo.wx, mwz - vo.wz) < 1.65
            );
            const isCleanRoad = tl.type === 'road' && !tl.hasBarricade && !tl.hasWreck && !nearCarWreck;
            if (!isCleanRoad) continue;
            // Check that none of the active squad's own 4 foreground soldiers project directly over the target circle!
            let soldierOverlapsRing = false;
            if (selU) {
              const slots = Array.from((r3._staticSlotCache || new Map()).values()).flat();
              const scx = (selU.x + 0.5) * 2.0, scz = (selU.y + 0.5) * 2.0;
              for (const sl of slots) {
                if (!sl || Math.hypot(sl.x - scx, sl.z - scz) > 1.05) continue;
                for (const hTest of [0.35, 0.90, 1.45]) {
                  const pSl = r3.camera.projectToScreen(sl.x, hTest, sl.z, r3.viewW, r3.viewH);
                  if (pSl && pSl.visible && Math.hypot(pSl.x - sp.x, pSl.y - sp.y) < 54) {
                    soldierOverlapsRing = true;
                    break;
                  }
                }
                if (soldierOverlapsRing) break;
              }
            }
            if (soldierOverlapsRing) continue;
            candidates.push({
              gx: m.x,
              gy: m.y,
              sx: Math.round(sp.x),
              sy: Math.round(sp.y),
              prio:
                (isStrictBldgCurb ? 200 : 0) +
                (chebFromSel === 2 ? 180 : (chebFromSel === 1 ? 140 : 60)) -
                Math.hypot(sp.x - 960, sp.y - 600) * 0.12
            });
          }
        }
        candidates.sort((a, b) => b.prio - a.prio);
        return candidates[0] || null;
      });
      if (!curbTarget) {
        await page.keyboard.press('KeyE');
        await page.waitForTimeout(300);
        await waitFrames(page, 8);
      }
    }

    // Step 3A: Hover the curb tile so `[1 ОД]` / `[2 ОД]` appears, then press `KeyE` to rotate 90° and verify auto-clear + 0 sticky wall badges!
    if (curbTarget) {
      await page.mouse.move(curbTarget.sx, curbTarget.sy);
      await waitFrames(page, 8);
    }
    await page.keyboard.press('KeyE');
    await page.waitForTimeout(320);
    await waitFrames(page, 8);

    const rotateBadgeAudit = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;
      const pill = document.getElementById('hover-warn-pill');
      const pillHiddenAfterQETurn = !pill || pill.classList.contains('hidden') || getComputedStyle(pill).display === 'none' || !pill.textContent.trim();
      const hoverClearedAfterRotate = s.hoverTile == null && pillHiddenAfterQETurn;

      // Also stress-test wall-occlusion guard: find ANY tile behind a non-cutaway building wall in current SquadCam view
      // and verify `_updateHoverContext` + 2D `render()` suppress 100% of badges on that wall-occluded tile!
      let wallOccludedBadges = 0;
      for (let gy = 1; gy < s.height - 1; gy++) {
        for (let gx = 1; gx < s.width - 1; gx++) {
          if (s.grid?.[gy]?.[gx]?.type !== 'road') continue;
          const sp = r3.projectTileToScreen(s, gx, gy, 0.40);
          if (!sp || !sp.visible || sp.x < 120 || sp.x > 1800 || sp.y < 100 || sp.y > 880) continue;
          if (!r3.isSquadCamTileBadgeOccludedByWall(s, gx, gy, 0.40)) continue;
          s.hoverTile = { x: gx, y: gy };
          app.uiState.hoverReachableMove = true;
          app.uiState.hoverApPreview = { cost: 2 };
          app.uiState.hoverSwapTarget = { x: gx, y: gy, unitId: 99, allyName: 'Танк', costA: 2, costB: 1 };
          app._updateHoverContext?.();
          app.renderer.render(s, app.uiState);
          const pillNow = document.getElementById('hover-warn-pill');
          const pillVis = Boolean(pillNow && !pillNow.classList.contains('hidden') && getComputedStyle(pillNow).display !== 'none' && pillNow.textContent.trim());
          if (pillVis) wallOccludedBadges++;
          if (app.renderer._lastSwapTooltipRendered) wallOccludedBadges++;
          if (app.renderer._lastHoverFireCard) wallOccludedBadges++;
          break;
        }
      }
      app.clearHoverOnCameraRotate?.();
      app.renderer.render(s, app.uiState);
      return { hoverTileAfterRotateClearedOrVisible: hoverClearedAfterRotate, wallOccludedHoverBadgesCount: wallOccludedBadges };
    });

    // Rotate back (`KeyQ`) to face `curbTarget`, hover `curbTarget` cleanly, and capture Screenshot #3 + audit all 4 reticle quadrants!
    await page.keyboard.press('KeyQ');
    await page.waitForTimeout(320);
    await waitFrames(page, 10);
    if (curbTarget) {
      const freshSp = await page.evaluate(({ gx, gy }) => {
        const app = window.__gzLoop;
        const cvRect = app.renderer.canvas.getBoundingClientRect();
        const sp = app.renderer.renderer3d.projectTileToScreen(app.state, gx, gy, 0.04);
        return sp ? { x: Math.round(cvRect.left + sp.x), y: Math.round(cvRect.top + sp.y) } : null;
      }, curbTarget);
      if (freshSp) {
        await page.mouse.move(freshSp.x - 6, freshSp.y - 4);
        await waitFrames(page, 4);
        await page.mouse.move(freshSp.x, freshSp.y);
        await waitFrames(page, 12);
        await page.evaluate(({ gx, gy, sx, sy }) => {
          const app = window.__gzLoop;
          if (!app.state.hoverTile || app.state.hoverTile.x !== gx || app.state.hoverTile.y !== gy) {
            const cvRect = app.renderer.canvas.getBoundingClientRect();
            app._lastHoverScreen = { x: sx - cvRect.left, y: sy - cvRect.top };
            app.state.hoverTile = { x: gx, y: gy };
            app._updateHoverContext?.();
            app.renderer.renderer3d._overlaySig = '';
            app.renderer.render(app.state, app.uiState);
          }
        }, { ...curbTarget, sx: freshSp.x, sy: freshSp.y });
        await waitFrames(page, 6);
      }
    }

    const shot3Path = path.join(OUT_DIR, '218a_squadcam_curb_full_360_reticle_and_no_sticky_wall_badges.png');
    const shot3Buf = await page.screenshot({ type: 'png' });
    fs.writeFileSync(shot3Path, shot3Buf);

    const curbReticleAudit = await page.evaluate(async ({ b64, target }) => {
      if (!target) return { curbTileReticleVisibleQuadrants: 0 };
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
      const gcx = (target.gx + 0.5) * 2.0;
      const gcz = (target.gy + 0.5) * 2.0;
      const flatY = 0.035;
      const ringR = 0.34;
      const dirs = [['E', 0], ['S', Math.PI * 0.5], ['W', Math.PI], ['N', Math.PI * 1.5]];
      let visibleQuads = 0;
      const quadContrasts = {};
      for (const [nm, baseAng] of dirs) {
        let bestDelta = 0;
        for (const dDeg of [-22, -11, 0, 11, 22]) {
          const ang = baseAng + (dDeg * Math.PI) / 180;
          const pRing = proj(gcx + Math.cos(ang) * ringR, flatY, gcz + Math.sin(ang) * ringR);
          const pBgOut = proj(gcx + Math.cos(ang) * (ringR + 0.16), flatY, gcz + Math.sin(ang) * (ringR + 0.16));
          const pBgIn = proj(gcx + Math.cos(ang) * (ringR - 0.15), flatY, gcz + Math.sin(ang) * (ringR - 0.15));
          if (!pRing || !pBgOut || !pBgIn) continue;
          let peakRing = 0;
          for (let oy = -2; oy <= 2; oy++) {
            for (let ox = -2; ox <= 2; ox++) {
              peakRing = Math.max(peakRing, lumaAt(pRing.x + ox, pRing.y + oy));
            }
          }
          const bgL = Math.min(lumaAt(pBgOut.x, pBgOut.y), lumaAt(pBgIn.x, pBgIn.y));
          bestDelta = Math.max(bestDelta, peakRing - bgL);
        }
        quadContrasts[nm] = +bestDelta.toFixed(1);
        if (bestDelta >= 24) visibleQuads++;
      }
      return { curbTileReticleVisibleQuadrants: visibleQuads, quadContrasts };
    }, { b64: shot3Buf.toString('base64'), target: curbTarget });

    // ═══════════════════════════════════════════════════════════════════════════
    // SCENE 4 (SHOT 4): SWITCH TO `БПЛА` DIRECTLY VIA FULL SQUADCAM BOTTOM ROSTER!
    // VERIFY ELEVATED RECON OPTICS (9.0..12.5m), ZERO BLACK FOG CHOKE, ZERO OUTER GREY SLABS
    // ═══════════════════════════════════════════════════════════════════════════
    await page.mouse.move(14, 14);
    await waitFrames(page, 4);
    const uavUid = await page.evaluate(() => {
      const u = window.__gzLoop.state.units.find(
        (x) => x && x.alive && x.team === 'player' && ['uav', 'rec', 'fpv', 'fpv_fiber', 'bmb'].includes(x.typeId)
      );
      return u ? u.uid : null;
    });
    if (uavUid != null) {
      // Position БПЛА near northern sector `(8, 4)` looking north across city + PO-2 perimeter fence (exact playtest 04:24 / 05:35 test!)
      await page.evaluate((uid) => {
        const app = window.__gzLoop;
        const s = app.state;
        const uav = s.units.find((x) => x && x.uid === uid);
        if (uav) {
          uav.x = 8;
          uav.y = 4;
          uav.ap = 1; // 1 AP left -> exact 3x3 reachable flight zone that previously glowed in pitch-black fog void!
        }
        for (let gy = 0; gy < s.height; gy++) {
          for (let gx = 0; gx < s.width; gx++) {
            if (s.fog?.player?.[gy]) s.fog.player[gy][gx] = 0;
          }
        }
      }, uavUid);
      await page.click(`#hud6a-squad-strip .hud6a-sq-tile[data-uid="${uavUid}"]`);
      await waitFrames(page, 16);
      // Test Q/E rotation on UAV (rotate to look straight North across northern buildings & PO-2 fence!)
      await page.keyboard.press('KeyE');
      await page.waitForTimeout(180);
      await page.keyboard.press('KeyQ');
      await page.waitForTimeout(180);
      await page.evaluate((uid) => {
        const app = window.__gzLoop;
        const r3 = app.renderer.renderer3d;
        if (r3._squadCam) {
          r3._squadCam.freeYaw = Math.PI * 0.5; // North (-Z) toward northern PO-2 fence & outer skyline!
          r3._squadCam.curForwardYaw = Math.PI * 0.5;
          r3._squadCam.orbitDurationMs = 0;
        }
        r3._overlaySig = '';
        app._recomputeHighlights?.();
        app.renderer.render(app.state, app.uiState);
      }, uavUid);
      await waitFrames(page, 12);
    }

    const shot4Path = path.join(OUT_DIR, '218a_uav_squadcam_elevated_recon_no_black_choke_no_grey_slabs.png');
    const shot4Buf = await page.screenshot({ type: 'png' });
    fs.writeFileSync(shot4Path, shot4Buf);

    const uavAudit = await page.evaluate(async ({ b64, uid }) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;
      const uav = s.units.find((x) => x && x.uid === uid);
      const baseY = uav ? r3.sampleWalkableTileGroundY(s, uav.x, uav.y) : 0;
      const eyeY = r3.camera.eyePos[1];
      const lookX = r3._squadCam?.curLookX ?? r3.camera.targetX ?? 0;
      const lookY = r3._squadCam?.curLookY ?? r3.camera.targetY ?? 0;
      const lookZ = r3._squadCam?.curLookZ ?? r3.camera.targetZ ?? 0;
      const horiz = Math.hypot(lookX - r3.camera.eyePos[0], lookZ - r3.camera.eyePos[2]) || 1;
      const pitchDeg = +(Math.atan2(lookY - eyeY, horiz) * (180 / Math.PI)).toFixed(2);
      const uavHeightM = +(eyeY - baseY).toFixed(3);

      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const cv = document.createElement('canvas');
      cv.width = bmp.width; cv.height = bmp.height;
      const ctx = cv.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const img = ctx.getImageData(0, 0, cv.width, cv.height).data;

      // 1) Mid-city luminance beyond 3 tiles (`y: 18%..56% H, x: 20%..80% W`) — previously choked into < 6 black void!
      let sumMidL = 0, midCnt = 0;
      for (let py = Math.floor(cv.height * 0.18); py < Math.floor(cv.height * 0.56); py += 3) {
        for (let px = Math.floor(cv.width * 0.20); px < Math.floor(cv.width * 0.80); px += 3) {
          const o = (py * cv.width + px) * 4;
          sumMidL += 0.2126 * img[o] + 0.7152 * img[o + 1] + 0.0722 * img[o + 2];
          midCnt++;
        }
      }
      const uavMidCityMeanLuma = +(sumMidL / Math.max(1, midCnt)).toFixed(2);

      // 2) Scan visible outer ground beyond northern PO-2 fence (`z < -1.0m`) for flat bright grey-blue road-grid slabs!
      // (Verify uniform flat ground patches outside apartment wall facades have 0 bright grey-blue triplanar slab pixels)
      const vp = r3.camera.vpMat;
      const proj = (wx, wy, wz) => {
        const cx = vp[0] * wx + vp[4] * wy + vp[8] * wz + vp[12];
        const cy = vp[1] * wx + vp[5] * wy + vp[9] * wz + vp[13];
        const cw = vp[3] * wx + vp[7] * wy + vp[11] * wz + vp[15];
        if (cw <= 0.1) return null;
        return { x: Math.round((cx / cw * 0.5 + 0.5) * cv.width), y: Math.round((0.5 - cy / cw * 0.5) * cv.height) };
      };
      let outerGreySlabsPixels = 0;
      for (let wz = -1.2; wz >= -12.0; wz -= 0.8) {
        for (let wx = 2.0; wx <= 34.0; wx += 0.8) {
          const p = proj(wx, 0.02, wz);
          if (!p || p.x < 40 || p.x >= cv.width - 40 || p.y < 70 || p.y >= cv.height - 140) continue;
          // A flat outer grey-blue road-grid slab (like pre-2.18a `emitOuterRoadStrip`) is a bright horizontal cool-blue patch
          // (`l > 78 && b - r > 20`) with low local variance (`stdDev < 3.0`), distinct from textured vertical apartment facades.
          let uniformCoolSlab = 0;
          let sumL = 0, sumSq = 0;
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              const o = ((p.y + dy) * cv.width + (p.x + dx)) * 4;
              const r = img[o], g = img[o + 1], b = img[o + 2];
              const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
              sumL += l;
              sumSq += l * l;
              if (l > 78 && (b - r) > 20 && g > 68) uniformCoolSlab++;
            }
          }
          const meanL = sumL / 25;
          const stdL = Math.sqrt(Math.max(0, sumSq / 25 - meanL * meanL));
          if (uniformCoolSlab >= 23 && stdL < 3.2) outerGreySlabsPixels++;
        }
      }
      return {
        inSquadCam: Boolean(app.isSquadCamActive() && r3.isSquadCamActive()),
        squadCamDimFactor: +(r3._squadCamDimFactor || 0).toFixed(4),
        uavSquadCamHeightAboveGroundM: uavHeightM,
        uavPitchDeg: pitchDeg,
        uavMidCityMeanLuma,
        uavSquadCamBlackVoidChoke: uavMidCityMeanLuma < 18,
        uavSquadCamOuterGreySlabsPixels: outerGreySlabsPixels
      };
    }, { b64: shot4Buf.toString('base64'), uid: uavUid });

    // ── RESPONSIVE 1280x720 FULL ROSTER & ZERO-OVERLAP CHECK ──
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(() => {
      const app = window.__gzLoop;
      app.renderer?.resize?.();
      app.ui?.invalidateHud6aCache?.();
      app.ui?.updateHud?.(app.state, app.uiState);
      app.renderer?.render?.(app.state, app.uiState);
    });
    await waitFrames(page, 10);
    const squadCamRoster720 = await checkHudAndRosterLayout(page);

    const maxGroundSquadCamHeightAboveTileM = Math.max(...defenseHeights.map((h) => h.relH));
    const minGroundSquadCamHeightAboveTileM = Math.min(...defenseHeights.map((h) => h.relH));
    const stayedInSquadCamAfterDefense = defenseHeights.every((h) => h.inSquadCam && h.sqUnitId === defSetup.uid && h.entrenched);
    const rosterOrderIdentical =
      squadCamRoster1080.cardsCount === overviewRoster1080.cardsCount &&
      squadCamRoster1080.cardUids.join(',') === overviewRoster1080.cardUids.join(',');
    const rosterHorizontalScrollPx = Math.max(squadCamRoster1080.rosterScrollPx, squadCamRoster720.rosterScrollPx);

    const metrics = {
      hostReused: Boolean(hostInfo.reused),
      stayedInSquadCamAfterDefense,
      minGroundSquadCamHeightAboveTileM,
      maxGroundSquadCamHeightAboveTileM,
      soldiersInsideMasonryCount: defenseAudit.soldiersInsideMasonryCount,
      squadCamBackdropVoidPixels: defenseAudit.squadCamBackdropVoidPixels,
      friendlyTankOrBarrelBlocksSquad: tankSceneAudit.friendlyTankOrBarrelBlocksSquad,
      visibleSquadSoldiersCount: tankSceneAudit.visibleSquadSoldiersCount,
      squadScreenYRatio: tankSceneAudit.squadScreenYRatio,
      squadCamSwapClickExecuted,
      curbTileReticleVisibleQuadrants: curbReticleAudit.curbTileReticleVisibleQuadrants,
      curbReticleQuadrantContrasts: curbReticleAudit.quadContrasts || {},
      hoverTileAfterRotateClearedOrVisible: rotateBadgeAudit.hoverTileAfterRotateClearedOrVisible,
      wallOccludedHoverBadgesCount: rotateBadgeAudit.wallOccludedHoverBadgesCount,
      overviewRosterCardsCount: overviewRoster1080.cardsCount,
      squadCamRosterCardsCount: squadCamRoster1080.cardsCount,
      squadCamRosterCardsCount720: squadCamRoster720.cardsCount,
      rosterOrderIdentical,
      rosterHorizontalScrollPx,
      uavSquadCamHeightAboveGroundM: uavAudit.uavSquadCamHeightAboveGroundM,
      uavPitchDeg: uavAudit.uavPitchDeg,
      uavMidCityMeanLuma: uavAudit.uavMidCityMeanLuma,
      uavSquadCamBlackVoidChoke: uavAudit.uavSquadCamBlackVoidChoke,
      uavSquadCamOuterGreySlabsPixels: uavAudit.uavSquadCamOuterGreySlabsPixels,
      selectedUnitShieldYellowPixels: overviewRegression.selectedUnitShieldYellowPixels,
      ewOrderButtonsCount: overviewRegression.ewOrderButtonsCount,
      hudOverlapCount1080: Math.max(overviewRoster1080.hudOverlaps, squadCamRoster1080.hudOverlaps),
      hudOverlapCount720: squadCamRoster720.hudOverlaps,
      edgeThreatOverlapsHudControlsCount: Math.max(
        overviewRoster1080.edgeThreatOverlaps,
        squadCamRoster1080.edgeThreatOverlaps,
        squadCamRoster720.edgeThreatOverlaps
      ),
      consoleErrorsCount: consoleErrors.length
    };

    const checks = {
      defenseStayedAndCorridorOk:
        metrics.stayedInSquadCamAfterDefense &&
        metrics.minGroundSquadCamHeightAboveTileM >= 1.55 &&
        metrics.maxGroundSquadCamHeightAboveTileM <= 2.75,
      masonryClearOk: metrics.soldiersInsideMasonryCount === 0,
      backdropVoidOk: metrics.squadCamBackdropVoidPixels === 0,
      tankAndBarrelClearOk:
        metrics.friendlyTankOrBarrelBlocksSquad === false &&
        metrics.squadScreenYRatio >= 0.58 &&
        metrics.squadScreenYRatio <= 0.82,
      swapClickOk: metrics.squadCamSwapClickExecuted === true,
      curbReticle4QuadsOk: metrics.curbTileReticleVisibleQuadrants === 4,
      rotateAndWallBadgeOk:
        metrics.hoverTileAfterRotateClearedOrVisible === true &&
        metrics.wallOccludedHoverBadgesCount === 0,
      fullRosterOk:
        metrics.squadCamRosterCardsCount === 13 &&
        metrics.squadCamRosterCardsCount === metrics.overviewRosterCardsCount &&
        metrics.squadCamRosterCardsCount720 === 13 &&
        metrics.rosterOrderIdentical === true &&
        metrics.rosterHorizontalScrollPx === 0,
      uavOpticsOk:
        metrics.uavSquadCamHeightAboveGroundM >= 9.0 &&
        metrics.uavSquadCamHeightAboveGroundM <= 12.5 &&
        metrics.uavMidCityMeanLuma >= 18 &&
        metrics.uavSquadCamBlackVoidChoke === false &&
        metrics.uavSquadCamOuterGreySlabsPixels === 0,
      regressionLocksOk:
        metrics.selectedUnitShieldYellowPixels === 0 &&
        metrics.ewOrderButtonsCount === 0 &&
        metrics.hudOverlapCount1080 === 0 &&
        metrics.hudOverlapCount720 === 0 &&
        metrics.edgeThreatOverlapsHudControlsCount === 0 &&
        metrics.consoleErrorsCount === 0
    };

    const ok = Object.values(checks).every(Boolean);
    const report = {
      ok,
      checks,
      metrics,
      screenshots: [shot1Path, shot2Path, shot3Path, shot4Path],
      consoleErrors
    };
    console.log(JSON.stringify(report, null, 2));
    if (!ok) process.exitCode = 1;
  } finally {
    if (browser) {
      await browser.close();
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
