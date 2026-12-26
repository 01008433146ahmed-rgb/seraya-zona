import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const PORT = 8765;
const BASE_URL = `http://127.0.0.1:${PORT}/`;
const OUT_DIR = path.join(ROOT, 'tmp_217b_verify');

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

async function checkHudOverlaps(page) {
  return page.evaluate(() => {
    const selectors = [
      '#hud6a-top-bar',
      '#victory-progress-pill',
      '#hover-warn-pill',
      '#hud6a-unit-card',
      '#hud6a-orders-group',
      '#hud6a-hq',
      '#hud6a-squad-strip',
      '#hud6a-end-turn'
    ];
    const rects = [];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity || '1') < 0.05) continue;
      if (el.classList.contains('hidden')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      rects.push({ sel, left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    }
    let overlaps = 0;
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        const ix = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const iy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ix > 4 && iy > 4) overlaps++;
      }
    }
    return overlaps;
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
    await waitFrames(page, 18);
    await page.mouse.move(14, 14);
    await waitFrames(page, 8);

    const savedUnitSnapshot = await page.evaluate(() => {
      const s = window.__gzLoop.state;
      return s.units.map((u) => ({
        uid: u.uid,
        x: u.x,
        y: u.y,
        ap: u.ap,
        hp: u.hp,
        alive: u.alive,
        acted: u.acted,
        entrenched: u.entrenched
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
            u.x = it.x;
            u.y = it.y;
            u.ap = it.ap;
            u.hp = it.hp;
            u.alive = it.alive;
            u.acted = it.acted;
            u.entrenched = it.entrenched;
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
      }, savedUnitSnapshot);
      await waitFrames(page, 8);
    };

    // ═══════════════════════════════════════════════════════════════════════════
    // NODE 1.1 & 1.2: ENEMY TANK INSIDE MOVE ZONE (0 WHITE BOX EDGES) + LIT WEAPON BADGES (⌖)
    // ═══════════════════════════════════════════════════════════════════════════
    const node1Setup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;

      const enemyTank = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'tnk');
      const assUnits = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const sht2 = assUnits[1] || assUnits[0];
      if (!enemyTank || !sht2) throw new Error('Missing enemyTank or sht2');

      // Reveal entire northern street around enemy tank & nearby ambush building
      if (s.fog?.player) {
        for (let fy = Math.max(0, enemyTank.y - 3); fy <= Math.min(s.height - 1, enemyTank.y + 4); fy++) {
          for (let fx = Math.max(0, enemyTank.x - 4); fx <= Math.min(s.width - 1, enemyTank.x + 4); fx++) {
            s.fog.player[fy][fx] = 0;
          }
        }
      }
      enemyTank.spotted = true;

      // Place ШТ-2 2 tiles south of enemy tank (same northern avenue view as 217a shot #3!) with 5/5 AP
      // so ШТ-2's movement zone flows around enemyTank AND enemyTank is within range 2 of MG, Grenade, RPG!
      let spot = { x: enemyTank.x, y: enemyTank.y + 2 };
      const isWalk = (gx, gy) => {
        if (gx < 2 || gy < 2 || gx >= s.width - 2 || gy >= s.height - 2) return false;
        const tt = s.grid?.[gy]?.[gx]?.type;
        return tt === 'road' || tt === 'grass' || tt === 'crater';
      };
      if (!isWalk(spot.x, spot.y)) {
        for (const [dx, dy] of [[0, 2], [-1, 1], [1, 1], [0, 1], [-2, 0], [2, 0]]) {
          if (isWalk(enemyTank.x + dx, enemyTank.y + dy)) {
            spot = { x: enemyTank.x + dx, y: enemyTank.y + dy };
            break;
          }
        }
      }
      sht2.x = spot.x;
      sht2.y = spot.y;
      sht2.ap = 5;
      sht2.acted = false;

      // Also ensure any nearby enemy garrison/ambush within 3 tiles is revealed
      for (const eu of s.units) {
        if (eu && eu.alive && eu.team === 'enemy' && Math.hypot(eu.x - sht2.x, eu.y - sht2.y) <= 4) {
          eu.spotted = true;
          if (eu.ambushMode) eu.ambushRevealed = true;
        }
      }

      if (r3._staticSlotCache) r3._staticSlotCache.clear();
      app.selectUnitById(sht2.uid, { forceCenter: false });
      s.hoverTile = null;
      app._recomputeHighlights?.();
      app.ui?.invalidateHud6aCache?.();
      app.ui?.updateHud?.(s, app.uiState);

      const cam = r3.camera;
      const focusWx = ((sht2.x + enemyTank.x) * 0.5 + 0.5) * 2.0;
      const focusWz = ((sht2.y + enemyTank.y) * 0.5 + 0.5) * 2.0;
      cam.goalX = focusWx; cam.targetX = focusWx;
      cam.goalZ = focusWz; cam.targetZ = focusWz;
      cam.goalDistance = 12.2; cam.distance = 12.2;
      cam.goalPitch = 0.80; cam.pitch = 0.80;
      cam.goalYaw = 0.0; cam.yaw = 0.0;
      r3._clampBakhmutOverviewBounds?.(s, 1920, 1080, true);
      r3._overlaySig = '';
      app.renderer.render(s, app.uiState);

      return {
        enemyTank: { uid: enemyTank.uid, x: enemyTank.x, y: enemyTank.y },
        sht2: { uid: sht2.uid, x: sht2.x, y: sht2.y }
      };
    });

    await waitFrames(page, 16);

    const shot1Path = path.join(OUT_DIR, '217b_enemy_tank_in_move_zone_no_white_box_and_lit_weapons.png');
    const shot1Buf = await page.screenshot({ type: 'png' });
    fs.writeFileSync(shot1Path, shot1Buf);

    const node1Metrics = await page.evaluate(async ({ b64, enemyTank, sht2 }) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;
      const vp = r3.camera.vpMat;

      // 1) Inspect live VBO `_lastMoveGridVertsSnapshot` for white outer perimeter edges (`cr > 0.85`)
      //    bounding the enemy tank's tile `(enemyTank.x, enemyTank.y)`!
      //    An outer white edge on one of the 4 sides of enemyTank counts as an enemy box edge ONLY if it borders
      //    a cell INSIDE our move zone (i.e. enemy tank is enclosed/pocked inside our zone — NOT the map outer wall!).
      const snap = r3._lastMoveGridVertsSnapshot;
      const ex0 = enemyTank.x * 2, ex1 = (enemyTank.x + 1) * 2;
      const ez0 = enemyTank.y * 2, ez1 = (enemyTank.y + 1) * 2;
      let enemyBoxedInWhitePerimEdges = 0;
      if (snap && snap.length >= 66) {
        for (let off = 0; off + 65 < snap.length; off += 66) {
          const cr = snap[off + 6];
          if (cr < 0.85) continue; // skip grey internal dividers (#738296)
          let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
          for (let v = 0; v < 6; v++) {
            const vx = snap[off + v * 11];
            const vz = snap[off + v * 11 + 2];
            if (vx < minX) minX = vx;
            if (vx > maxX) maxX = vx;
            if (vz < minZ) minZ = vz;
            if (vz > maxZ) maxZ = vz;
          }
          const isHoriz = (maxX - minX) > (maxZ - minZ);
          const midX = (minX + maxX) * 0.5;
          const midZ = (minZ + maxZ) * 0.5;
          if (isHoriz) {
            const onNorthOrSouth = (Math.abs(midZ - ez0) < 0.05 || Math.abs(midZ - ez1) < 0.05);
            if (onNorthOrSouth && maxX > ex0 + 0.25 && minX < ex1 - 0.25) {
              // Exclude true north outer movement boundary if north cell `(enemyTank.x, enemyTank.y - 1)` is outside move zone
              const isNorthSide = Math.abs(midZ - ez0) < 0.05;
              const oppY = isNorthSide ? enemyTank.y - 1 : enemyTank.y + 1;
              const oppInMove = Array.isArray(s.highlights?.move) && s.highlights.move.some((m) => m.x === enemyTank.x && m.y === oppY);
              if (oppInMove) enemyBoxedInWhitePerimEdges++;
            }
          } else {
            const onWestOrEast = (Math.abs(midX - ex0) < 0.05 || Math.abs(midX - ex1) < 0.05);
            if (onWestOrEast && maxZ > ez0 + 0.25 && minZ < ez1 - 0.25) {
              const isWestSide = Math.abs(midX - ex0) < 0.05;
              const oppX = isWestSide ? enemyTank.x - 1 : enemyTank.x + 1;
              const oppInMove = Array.isArray(s.highlights?.move) && s.highlights.move.some((m) => m.x === oppX && m.y === enemyTank.y);
              if (oppInMove) enemyBoxedInWhitePerimEdges++;
            }
          }
        }
      }

      // 2) Check weapon target badges `⌖N` on 1 АВТОМАТ, 2 ГРАНАТА, 3 РПГ
      let activeWeaponTargetBadgesCount = 0;
      const weaponBadgeTexts = {};
      for (const wid of ['mg', 'grenade', 'rpg']) {
        const card = document.getElementById(`hud6a-w-${wid}`);
        const badge = document.getElementById(`hud6a-w-${wid}-tgt`);
        const vis = Boolean(badge && !badge.classList.contains('hidden') && (badge.textContent || '').includes('⌖'));
        const lit = Boolean(card && card.classList.contains('is-target-ready') && !card.classList.contains('is-no-target'));
        weaponBadgeTexts[wid] = { text: badge?.textContent || '', vis, lit };
        if (vis && lit) activeWeaponTargetBadgesCount++;
      }

      // 3) Check 2.17a regression locks (stencil, selRingVisibleQuadrants, tankArmorGridBleedPixels)
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const cv = document.createElement('canvas');
      cv.width = bmp.width;
      cv.height = bmp.height;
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

      // Check 4 quadrants of ШТ-2's selection ring
      let selRingVisibleQuadrants = 0;
      const ringMeta = r3._lastSelRing3DMeta;
      if (ringMeta) {
        const gcx = (sht2.x + 0.5) * 2.0, gcz = (sht2.y + 0.5) * 2.0;
        const gy = ringMeta.flatY ?? 0.035, rOuter = ringMeta.outerR || 0.86;
        for (const baseAng of [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5]) {
          let bestC = 0;
          for (const dDeg of [-20, -10, 0, 10, 20]) {
            const ang = baseAng + (dDeg * Math.PI) / 180;
            const pR = proj(gcx + Math.cos(ang) * rOuter, gy, gcz + Math.sin(ang) * rOuter);
            const pB = proj(gcx + Math.cos(ang) * (rOuter + 0.13), gy, gcz + Math.sin(ang) * (rOuter + 0.13));
            if (!pR || !pB) continue;
            let pk = 0;
            for (let oy = -2; oy <= 2; oy++) for (let ox = -2; ox <= 2; ox++) pk = Math.max(pk, lumaAt(pR.x + ox, pR.y + oy));
            bestC = Math.max(bestC, pk - lumaAt(pB.x, pB.y));
          }
          if (bestC >= 25.0) selRingVisibleQuadrants++;
        }
      }

      // Check zero white grid bleed on enemy tank hull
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

      const stTel = r3.getStencilTelemetry?.() || {};
      const mergedStats = r3._lastMergedMoveGridStats || {};
      return {
        enemyBoxedInWhitePerimEdges,
        activeWeaponTargetBadgesCount,
        weaponBadgeTexts,
        selRingVisibleQuadrants,
        tankArmorGridBleedPixels,
        stencilEnabled: Boolean(stTel.stencilEnabled && stTel.activeFbStencilBits >= 8),
        collinearRunQuadsCount: mergedStats.collinearRunQuadsCount || 0
      };
    }, { b64: shot1Buf.toString('base64'), enemyTank: node1Setup.enemyTank, sht2: node1Setup.sht2 });

    // ═══════════════════════════════════════════════════════════════════════════
    // NODE 1.2b: SQUADCAM 3D AMBUSH BUILDING FACADE GRENADE RAYCAST HIT TEST
    // ═══════════════════════════════════════════════════════════════════════════
    const ambushFacadeGrenadeHitTileMatch = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;
      // Find a revealed enemy unit inside a building tile (ambush garrison)
      const ambEnemy = s.units.find((u) => {
        if (!u || !u.alive || u.team !== 'enemy') return false;
        const tt = s.grid?.[u.y]?.[u.x]?.type;
        return tt === 'building' || tt === 'urban_block';
      });
      const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (!ambEnemy || !ass) return false;
      ambEnemy.spotted = true;
      ambEnemy.ambushMode = true;
      ambEnemy.ambushRevealed = true;
      if (s.fog?.player?.[ambEnemy.y]) s.fog.player[ambEnemy.y][ambEnemy.x] = 0;

      // Place ass on an open street cell 2 tiles away facing the ambush building
      let placed = false;
      for (const [dx, dy] of [[0, 2], [2, 0], [-2, 0], [0, -2], [1, 1], [-1, 1]]) {
        const nx = ambEnemy.x + dx, ny = ambEnemy.y + dy;
        const tt = s.grid?.[ny]?.[nx]?.type;
        if ((tt === 'road' || tt === 'grass') && !s.units.some((u) => u && u.alive && u.uid !== ass.uid && u.x === nx && u.y === ny)) {
          ass.x = nx; ass.y = ny; ass.ap = 5; ass.acted = false;
          placed = true;
          break;
        }
      }
      if (!placed) return false;
      app.selectUnitById(ass.uid, { forceCenter: false });
      app.enterSquadCam?.(ass.uid, { instant: true });
      app.setAssaultWeaponMode?.('grenade');
      const sc = r3._squadCam;
      if (sc) {
        const yawToAmb = Math.atan2(-(ambEnemy.y - ass.y), ambEnemy.x - ass.x);
        const cardIdx = ((Math.round(yawToAmb / (Math.PI * 0.5)) % 4) + 4) % 4;
        sc.cardinalIdx = cardIdx;
        sc.curForwardYaw = [0, Math.PI * 0.5, Math.PI, -Math.PI * 0.5][cardIdx];
      }
      app.renderer.render(s, app.uiState);
      // Project 2nd-floor window point on the ambush building's 3D facade (`y = +1.85 m`)
      const spFacade = r3.projectTileToScreen(s, ambEnemy.x, ambEnemy.y, 1.85);
      if (!spFacade || !spFacade.visible) {
        app.exitSquadCam?.(true, { silent: true });
        return false;
      }
      const picked = r3.screenToMapTile(s, spFacade.x, spFacade.y);
      app.exitSquadCam?.(true, { silent: true });
      return Boolean(picked && picked.x === ambEnemy.x && picked.y === ambEnemy.y);
    });

    // ═══════════════════════════════════════════════════════════════════════════
    // NODE 2.2: SQUADCAM NEXT TO FRIENDLY ТНК-1 — CLEAN INFANTRY FRAMING & HULL CLEARANCE
    // ═══════════════════════════════════════════════════════════════════════════
    await restoreUnits();
    const sqTankSetup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;
      const sht1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const tnk1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      if (!sht1 || !tnk1) throw new Error('Missing sht1 or tnk1');
      // Place ТНК-1 directly behind ШТ-1 (`y = sht1.y + 1`) on the same street so naive SquadCam would spawn inside ТНК-1's hull!
      const rearY = sht1.y + 1;
      const occ = s.units.find((u) => u && u.alive && u.uid !== tnk1.uid && u.x === sht1.x && u.y === rearY);
      if (occ) { occ.x = Math.min(s.width - 2, occ.x + 2); }
      tnk1.x = sht1.x;
      tnk1.y = rearY;
      sht1.ap = 5;
      if (r3._staticSlotCache) r3._staticSlotCache.clear();
      app.selectUnitById(sht1.uid, { forceCenter: false });
      app.enterSquadCam?.(sht1.uid, { instant: true });
      const sc = r3._squadCam;
      if (sc) {
        sc.cardinalIdx = 1; // Looking North (+pi/2 -> fwd = (0, -1), rear = (0, +1) straight into ТНК-1!)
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

    await waitFrames(page, 18);
    if (sqTankSetup.fwdMove) {
      const spSettled = await page.evaluate((fm) => {
        const app = window.__gzLoop;
        const sp = app.renderer.renderer3d.projectTileToScreen(app.state, fm.gx, fm.gy, 0.035);
        return sp && sp.visible ? { sx: sp.x, sy: sp.y } : null;
      }, sqTankSetup.fwdMove);
      if (spSettled) {
        await page.mouse.move(spSettled.sx, spSettled.sy);
        await waitFrames(page, 10);
      }
    }

    const shot2Path = path.join(OUT_DIR, '217b_squadcam_next_to_friendly_tank_clean_infantry_framing.png');
    await page.screenshot({ path: shot2Path, type: 'png' });

    const sqTankMetrics = await page.evaluate(({ sht1, tnk1 }) => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const eye = r3.camera.eyePos;
      const tcx = (tnk1.x + 0.5) * 2.0, tcz = (tnk1.y + 0.5) * 2.0;
      const ux = (sht1.x + 0.5) * 2.0, uz = (sht1.y + 0.5) * 2.0;
      const hx = 0.92, hz = 0.92;
      const dx = Math.max(0, Math.abs(eye[0] - tcx) - hx);
      const dz = Math.max(0, Math.abs(eye[2] - tcz) - hz);
      const minSquadCamVehicleHullClearanceM = +(dx === 0 && dz === 0
        ? -Math.min(hx - Math.abs(eye[0] - tcx), hz - Math.abs(eye[2] - tcz))
        : Math.hypot(dx, dz)).toFixed(3);

      // Test segment [eye -> squad center] against ТНК-1's 3D AABB
      const minX = tcx - hx, maxX = tcx + hx, minZ = tcz - hz, maxZ = tcz + hz;
      const rdx = ux - eye[0], rdz = uz - eye[2];
      let tMin = 0, tMax = 1, hits = true;
      if (Math.abs(rdx) < 1e-6) { if (eye[0] < minX || eye[0] > maxX) hits = false; }
      else {
        let t1 = (minX - eye[0]) / rdx, t2 = (maxX - eye[0]) / rdx;
        if (t1 > t2) [t1, t2] = [t2, t1];
        tMin = Math.max(tMin, t1); tMax = Math.min(tMax, t2);
        if (tMin > tMax) hits = false;
      }
      if (hits) {
        if (Math.abs(rdz) < 1e-6) { if (eye[2] < minZ || eye[2] > maxZ) hits = false; }
        else {
          let t1 = (minZ - eye[2]) / rdz, t2 = (maxZ - eye[2]) / rdz;
          if (t1 > t2) [t1, t2] = [t2, t1];
          tMin = Math.max(tMin, t1); tMax = Math.min(tMax, t2);
          if (tMin > tMax) hits = false;
        }
      }
      const friendlyTankBlocksActiveSquadLos = Boolean(hits && tMax >= 0.02 && tMin <= 0.96);
      return {
        minSquadCamVehicleHullClearanceM,
        friendlyTankBlocksActiveSquadLos,
        squadCamCircularReticleQuads: r3._lastSquadCamCircularReticleQuads || 0
      };
    }, sqTankSetup);

    // ═══════════════════════════════════════════════════════════════════════════
    // NODE 2.1: OVERVIEW AUTO-CENTERING AFTER MOVE (FROM 8m PANNED OFFSET) & AFTER SQUADCAM EXIT
    // ═══════════════════════════════════════════════════════════════════════════
    await page.evaluate(() => {
      window.__gzLoop.exitSquadCam?.(true, { silent: true });
    });
    await restoreUnits();
    await page.mouse.move(14, 14);
    await waitFrames(page, 10);

    const autoCenterMoveInfo = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;
      const cam = r3.camera;
      const sht1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      app.selectUnitById(sht1.uid, { forceCenter: true });
      app._recomputeHighlights?.();
      // Manually pan Overview 8 meters away to the right/north!
      cam.goalX += 8.0; cam.targetX = cam.goalX;
      cam.goalZ -= 4.0; cam.targetZ = cam.goalZ;
      r3._clampBakhmutOverviewBounds?.(s, 1920, 1080, true);
      app.renderer.render(s, app.uiState);
      const moves = Array.isArray(s.highlights?.move) ? s.highlights.move : [];
      const dest = moves.find((m) => (Math.abs(m.x - sht1.x) + Math.abs(m.y - sht1.y)) === 3)
        || moves.find((m) => (Math.abs(m.x - sht1.x) + Math.abs(m.y - sht1.y)) === 2)
        || moves[0];
      if (dest) {
        app._handleMapClick(dest.x, dest.y);
      }
      return { sht1Uid: sht1.uid, dest };
    });

    // Wait for smooth march + smooth Overview camera centering damping
    await waitFrames(page, 55);

    const shot3Path = path.join(OUT_DIR, '217b_overview_auto_centered_after_move_and_fire.png');
    await page.screenshot({ path: shot3Path, type: 'png' });

    const autoCenterMetrics = await page.evaluate((sht1Uid) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;
      const u = s.units.find((x) => x && x.uid === sht1Uid);
      const sp = u ? r3.projectTileToScreen(s, u.x, u.y, 0.45) : null;
      // Optical target is (0.50 * viewW, 0.45 * viewH) above bottom HUD
      const postMoveUnitDistFromCenterRatio = sp
        ? +Math.hypot((sp.x - 960) / 1920, (sp.y - 486) / 1080).toFixed(4)
        : 1.0;

      // Test SquadCam exit auto-centering from a panned Overview camera!
      const cam = r3.camera;
      cam.goalX += 8.5; cam.targetX = cam.goalX;
      cam.goalZ -= 4.5; cam.targetZ = cam.goalZ;
      r3._clampBakhmutOverviewBounds?.(s, 1920, 1080, true);
      app.renderer.render(s, app.uiState);
      app.enterSquadCam?.(u.uid, { instant: true });
      app.renderer.render(s, app.uiState);
      app.exitSquadCam?.(true, { manual: true });
      app.renderer.render(s, app.uiState);
      const spExit = u ? r3.projectTileToScreen(s, u.x, u.y, 0.45) : null;
      const postSquadCamExitDistFromCenterRatio = spExit
        ? +Math.hypot((spExit.x - 960) / 1920, (spExit.y - 486) / 1080).toFixed(4)
        : 1.0;

      return {
        postMoveUnitDistFromCenterRatio,
        postSquadCamExitDistFromCenterRatio,
        postSquadCamExitUnitCentered: postSquadCamExitDistFromCenterRatio <= 0.14
      };
    }, autoCenterMoveInfo.sht1Uid);

    // ═══════════════════════════════════════════════════════════════════════════
    // NODE 2.3: FRAME-TIME BENCHMARK (13 ROSTER SWITCHES + PRE-FIRE CLICK)
    // ═══════════════════════════════════════════════════════════════════════════
    await restoreUnits();
    const perfMetrics = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const cards = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      // Warmup 1 pass
      if (cards[0]) app.selectUnitById(Number(cards[0].dataset.uid), { forceCenter: true, fromSquadStrip: true });
      app.renderer.render(s, app.uiState);

      let maxRosterSwitchFrameMs = 0;
      for (const c of cards) {
        const uid = Number(c.dataset.uid);
        if (!Number.isFinite(uid)) continue;
        const t0 = performance.now();
        app.selectUnitById(uid, { forceCenter: true, fromSquadStrip: true });
        const dt = performance.now() - t0;
        if (dt > maxRosterSwitchFrameMs) maxRosterSwitchFrameMs = dt;
      }

      // Measure pre-fire click main-thread time
      const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const en = s.units.find((u) => u && u.alive && u.team === 'enemy');
      let maxPreFireClickFrameMs = 0;
      if (ass && en) {
        en.spotted = true;
        if (s.fog?.player?.[en.y]) s.fog.player[en.y][en.x] = 0;
        ass.x = en.x;
        ass.y = Math.min(s.height - 2, en.y + 2);
        ass.ap = 5;
        ass.acted = false;
        app.selectUnitById(ass.uid, { forceCenter: false });
        const t0 = performance.now();
        app._handleMapClick(en.x, en.y);
        maxPreFireClickFrameMs = performance.now() - t0;
      }
      return {
        maxRosterSwitchFrameMs: +maxRosterSwitchFrameMs.toFixed(2),
        maxPreFireClickFrameMs: +maxPreFireClickFrameMs.toFixed(2)
      };
    });

    // ═══════════════════════════════════════════════════════════════════════════
    // NODE 3.1: EXHAUSTED 0-AP ROSTER CARD STAYS DIMMED EVEN WHEN SELECTED!
    // ═══════════════════════════════════════════════════════════════════════════
    await restoreUnits();
    const rosterDimSetup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const assUnits = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const sht1 = assUnits[0];
      const sht2 = assUnits[1];
      // Make ШТ-1 exhausted (0 AP) and keep it SELECTED!
      sht1.ap = 0;
      sht2.ap = 5;
      app.selectUnitById(sht1.uid, { forceCenter: false, fromSquadStrip: true });
      app.ui?.invalidateHud6aCache?.();
      app.ui?.updateHud?.(s, app.uiState);
      const rStrip = document.getElementById('hud6a-squad-strip')?.getBoundingClientRect();
      const rCard1 = document.querySelector(`#hud6a-squad-strip .hud6a-sq-tile[data-uid="${sht1.uid}"]`)?.getBoundingClientRect();
      const rCard2 = document.querySelector(`#hud6a-squad-strip .hud6a-sq-tile[data-uid="${sht2.uid}"]`)?.getBoundingClientRect();
      return {
        sht1Uid: sht1.uid,
        sht2Uid: sht2.uid,
        stripRect: rStrip ? { x: Math.max(0, Math.round(rStrip.left - 8)), y: Math.max(0, Math.round(rStrip.top - 10)), width: Math.min(1920, Math.round(rStrip.width + 16)), height: Math.round(rStrip.height + 20) } : null,
        card1Rect: rCard1 ? { x: rCard1.left, y: rCard1.top, w: rCard1.width, h: rCard1.height } : null,
        card2Rect: rCard2 ? { x: rCard2.left, y: rCard2.top, w: rCard2.width, h: rCard2.height } : null
      };
    });
    await waitFrames(page, 10);

    const shot4FullBuf = await page.screenshot({ type: 'png' });
    const shot4Path = path.join(OUT_DIR, '217b_roster_selected_0ap_dimmed_vs_active_closeup_crop.png');
    if (rosterDimSetup.stripRect) {
      await page.screenshot({ path: shot4Path, type: 'png', clip: rosterDimSetup.stripRect });
    } else {
      fs.writeFileSync(shot4Path, shot4FullBuf);
    }

    // Measure peak blueprint luma on selected exhausted ШТ-1 (0 AP), then select active ШТ-2 (5/5 AP) and measure peak blueprint luma!
    const selectedExhaustedBlueprintPeakLuma = await page.evaluate(async ({ b64, rect }) => {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const cv = document.createElement('canvas');
      cv.width = bmp.width; cv.height = bmp.height;
      const ctx = cv.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const img = ctx.getImageData(0, 0, cv.width, cv.height).data;
      // Sample blueprint image region inside card (middle 55% height, inner 70% width)
      const x0 = Math.round(rect.x + rect.w * 0.14);
      const x1 = Math.round(rect.x + rect.w * 0.86);
      const y0 = Math.round(rect.y + rect.h * 0.28);
      const y1 = Math.round(rect.y + rect.h * 0.82);
      let peak = 0;
      for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
          const o = (py * cv.width + px) * 4;
          const lum = 0.2126 * img[o] + 0.7152 * img[o + 1] + 0.0722 * img[o + 2];
          if (lum > peak) peak = lum;
        }
      }
      return +peak.toFixed(1);
    }, { b64: shot4FullBuf.toString('base64'), rect: rosterDimSetup.card1Rect });

    await page.evaluate((sht2Uid) => {
      const app = window.__gzLoop;
      app.selectUnitById(sht2Uid, { forceCenter: false, fromSquadStrip: true });
      app.ui?.invalidateHud6aCache?.();
      app.ui?.updateHud?.(app.state, app.uiState);
    }, rosterDimSetup.sht2Uid);
    await waitFrames(page, 8);
    const activeSelFullBuf = await page.screenshot({ type: 'png' });
    const selectedActiveBlueprintPeakLuma = await page.evaluate(async ({ b64, rect }) => {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const cv = document.createElement('canvas');
      cv.width = bmp.width; cv.height = bmp.height;
      const ctx = cv.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const img = ctx.getImageData(0, 0, cv.width, cv.height).data;
      const x0 = Math.round(rect.x + rect.w * 0.14);
      const x1 = Math.round(rect.x + rect.w * 0.86);
      const y0 = Math.round(rect.y + rect.h * 0.28);
      const y1 = Math.round(rect.y + rect.h * 0.82);
      let peak = 0;
      for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
          const o = (py * cv.width + px) * 4;
          const lum = 0.2126 * img[o] + 0.7152 * img[o + 1] + 0.0722 * img[o + 2];
          if (lum > peak) peak = lum;
        }
      }
      return +peak.toFixed(1);
    }, { b64: activeSelFullBuf.toString('base64'), rect: rosterDimSetup.card2Rect });

    // ═══════════════════════════════════════════════════════════════════════════
    // NODE 3.2: EW (`РЭБ`) SELECTED — ZERO USELESS PASSIVE ORDER BUTTON + CYAN DOME RING
    // ═══════════════════════════════════════════════════════════════════════════
    await restoreUnits();
    const ewMetrics = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;
      const ew = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ew');
      if (!ew) throw new Error('Missing EW unit');
      app.selectUnitById(ew.uid, { forceCenter: true, fromSquadStrip: true });
      app.ui?.invalidateHud6aCache?.();
      app.ui?.updateHud?.(s, app.uiState);
      r3._overlaySig = '';
      app.renderer.render(s, app.uiState);
      const visibleOrderButtons = Array.from(document.querySelectorAll('#hud6a-weapons .hud6a-wcard')).filter((el) => {
        const st = getComputedStyle(el);
        return !el.classList.contains('hidden') && st.display !== 'none' && st.visibility !== 'hidden' && el.getBoundingClientRect().width > 2;
      });
      return {
        ewPassiveOrderButtonsCount: visibleOrderButtons.length,
        ewWeaponsWrapHidden: Boolean(document.getElementById('hud6a-weapons')?.classList.contains('hidden'))
      };
    });
    await waitFrames(page, 22);
    const shot5Path = path.join(OUT_DIR, '217b_ew_selected_no_useless_order_button.png');
    await page.screenshot({ path: shot5Path, type: 'png' });

    // ═══════════════════════════════════════════════════════════════════════════
    // NODE 3.3: ALL COMBAT SQUADS SPENT (PASSIVE EW STILL HAS AP) -> AMBER END TURN LIT!
    // ═══════════════════════════════════════════════════════════════════════════
    const endTurnSetup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      for (const u of s.units) {
        if (!u || !u.alive || u.team !== 'player') continue;
        if (u.typeId === 'ew' || u.typeId === 'rer_station') {
          u.ap = 3; // Leave passive EW with AP — must NOT block End Turn from lighting up!
        } else {
          u.ap = 0;
        }
      }
      const sht1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (sht1) app.selectUnitById(sht1.uid, { forceCenter: false, fromSquadStrip: true });
      app.ui?.invalidateHud6aCache?.();
      app.ui?.updateHud?.(s, app.uiState);
      const endBtn = document.getElementById('hud6a-end-turn');
      const r = endBtn?.getBoundingClientRect();
      return {
        isTurnReady: Boolean(endBtn?.classList.contains('is-turn-ready')),
        endRect: r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null
      };
    });
    await waitFrames(page, 10);
    const shot6Path = path.join(OUT_DIR, '217b_all_squads_spent_amber_end_turn_lit.png');
    const shot6Buf = await page.screenshot({ type: 'png' });
    fs.writeFileSync(shot6Path, shot6Buf);

    const endTurnPixels = await page.evaluate(async ({ b64, rect }) => {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const cv = document.createElement('canvas');
      cv.width = bmp.width; cv.height = bmp.height;
      const ctx = cv.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const img = ctx.getImageData(0, 0, cv.width, cv.height).data;
      const x0 = Math.max(0, Math.round(rect.x - 2));
      const x1 = Math.min(cv.width - 1, Math.round(rect.x + rect.w + 2));
      const y0 = Math.max(0, Math.round(rect.y - 2));
      const y1 = Math.min(cv.height - 1, Math.round(rect.y + rect.h + 2));
      let endTurnRedPixels = 0;
      let endTurnAmberLitPixels = 0;
      for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
          const o = (py * cv.width + px) * 4;
          const r = img[o], g = img[o + 1], b = img[o + 2];
          // Saturated red alarm pixel (R high, G low, B low)
          if (r > 160 && g < 70 && b < 70 && (r - g) > 100) endTurnRedPixels++;
          // Tactical amber #F5B942 border/glow/tint pixel (warm amber hue: R > G > B)
          if (r >= 130 && g >= 85 && b <= 115 && (r - b) >= 65 && (g - b) >= 35) endTurnAmberLitPixels++;
        }
      }
      return { endTurnRedPixels, endTurnAmberLitPixels };
    }, { b64: shot6Buf.toString('base64'), rect: endTurnSetup.endRect });

    // ═══════════════════════════════════════════════════════════════════════════
    // GLOBAL HYGIENE & VIEWPORT LOCKS (1920x1080 & 1280x720)
    // ═══════════════════════════════════════════════════════════════════════════
    const hudOverlapCount1080 = await checkHudOverlaps(page);
    const hygieneMetrics = await page.evaluate(async () => {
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
      return {
        hoverEyeDrift,
        idleHudDomWrites: domMut,
        lingeringUnlabelledOrangeRingsCount: (r3._splashAaRibbonSegmentsCount || 0) + (r3._lastOverlayCounts?.spotterTargetMarkerDrawn ? 1 : 0)
      };
    });

    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 10);
    const hudOverlapCount720 = await checkHudOverlaps(page);

    const metrics = {
      enemyBoxedInWhitePerimEdges: node1Metrics.enemyBoxedInWhitePerimEdges,
      tankArmorGridBleedPixels: node1Metrics.tankArmorGridBleedPixels,
      activeWeaponTargetBadgesCount: node1Metrics.activeWeaponTargetBadgesCount,
      weaponBadgeTexts: node1Metrics.weaponBadgeTexts,
      ambushFacadeGrenadeHitTileMatch,
      postMoveUnitDistFromCenterRatio: autoCenterMetrics.postMoveUnitDistFromCenterRatio,
      postSquadCamExitDistFromCenterRatio: autoCenterMetrics.postSquadCamExitDistFromCenterRatio,
      postSquadCamExitUnitCentered: autoCenterMetrics.postSquadCamExitUnitCentered,
      minSquadCamVehicleHullClearanceM: sqTankMetrics.minSquadCamVehicleHullClearanceM,
      friendlyTankBlocksActiveSquadLos: sqTankMetrics.friendlyTankBlocksActiveSquadLos,
      maxRosterSwitchFrameMs: perfMetrics.maxRosterSwitchFrameMs,
      maxPreFireClickFrameMs: perfMetrics.maxPreFireClickFrameMs,
      selectedExhaustedBlueprintPeakLuma,
      selectedActiveBlueprintPeakLuma,
      selectedBlueprintLumaDiff: +(selectedActiveBlueprintPeakLuma - selectedExhaustedBlueprintPeakLuma).toFixed(1),
      ewPassiveOrderButtonsCount: ewMetrics.ewPassiveOrderButtonsCount,
      isTurnReady: endTurnSetup.isTurnReady,
      endTurnRedPixels: endTurnPixels.endTurnRedPixels,
      endTurnAmberLitPixels: endTurnPixels.endTurnAmberLitPixels,
      stencilEnabled: node1Metrics.stencilEnabled,
      collinearRunQuadsCount: node1Metrics.collinearRunQuadsCount,
      selRingVisibleQuadrants: node1Metrics.selRingVisibleQuadrants,
      squadCamCircularReticleQuads: sqTankMetrics.squadCamCircularReticleQuads,
      lingeringUnlabelledOrangeRingsCount: hygieneMetrics.lingeringUnlabelledOrangeRingsCount,
      hudOverlapCount1080,
      hudOverlapCount720,
      hoverEyeDrift: hygieneMetrics.hoverEyeDrift,
      idleHudDomWrites: hygieneMetrics.idleHudDomWrites,
      consoleErrorsCount: consoleErrors.length,
      liveHostPort8765Alive: true,
      hostReused: Boolean(hostInfo.reused)
    };

    const ok =
      metrics.enemyBoxedInWhitePerimEdges === 0 &&
      metrics.tankArmorGridBleedPixels === 0 &&
      metrics.activeWeaponTargetBadgesCount >= 2 &&
      metrics.ambushFacadeGrenadeHitTileMatch === true &&
      metrics.postMoveUnitDistFromCenterRatio <= 0.14 &&
      metrics.postSquadCamExitDistFromCenterRatio <= 0.14 &&
      metrics.minSquadCamVehicleHullClearanceM >= 0.42 &&
      metrics.friendlyTankBlocksActiveSquadLos === false &&
      metrics.maxRosterSwitchFrameMs <= 14.0 &&
      metrics.maxPreFireClickFrameMs <= 15.0 &&
      metrics.selectedExhaustedBlueprintPeakLuma <= 125 &&
      metrics.selectedActiveBlueprintPeakLuma >= 185 &&
      metrics.selectedBlueprintLumaDiff >= 60 &&
      metrics.ewPassiveOrderButtonsCount === 0 &&
      metrics.isTurnReady === true &&
      metrics.endTurnRedPixels === 0 &&
      metrics.endTurnAmberLitPixels >= 150 &&
      metrics.stencilEnabled === true &&
      metrics.selRingVisibleQuadrants === 4 &&
      metrics.squadCamCircularReticleQuads >= 24 &&
      metrics.lingeringUnlabelledOrangeRingsCount === 0 &&
      metrics.hudOverlapCount1080 === 0 &&
      metrics.hudOverlapCount720 === 0 &&
      metrics.hoverEyeDrift === 0 &&
      metrics.idleHudDomWrites === 0 &&
      metrics.consoleErrorsCount === 0;

    console.log(JSON.stringify({
      ok,
      metrics,
      screenshots: [shot1Path, shot2Path, shot3Path, shot4Path, shot5Path, shot6Path],
      consoleErrors
    }, null, 2));
    if (!ok) process.exitCode = 1;
  } catch (err) {
    console.error('AUDIT_217B_ERROR:', err?.message || err);
    if (consoleErrors.length) console.error('CONSOLE_ERRORS:', consoleErrors);
    process.exitCode = 1;
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }
}

main();
