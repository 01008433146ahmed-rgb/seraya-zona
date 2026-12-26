import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const PORT = 8765;
const BASE_URL = `http://127.0.0.1:${PORT}/`;
const OUT_DIR = path.join(ROOT, 'tmp_218b_verify');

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
      '#hud6a-compass',
      '#hud6a-immersion-pill',
      '#click-feedback-toast',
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
    const overlapPairs = [];
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        const ix = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const iy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ix > 2 && iy > 2) {
          hudOverlaps++;
          overlapPairs.push(`${a.sel}<->${b.sel}`);
        }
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
    const endTurnEl = document.querySelector('#hud6a-end-turn');
    const endTurnRect = endTurnEl ? endTurnEl.getBoundingClientRect() : null;
    let rosterScrollPx = 0;
    let clippedCards = 0;
    if (strip) {
      const stripSt = getComputedStyle(strip);
      if (stripSt.overflowX === 'auto' || stripSt.overflowX === 'scroll') {
        rosterScrollPx = Math.max(0, Math.round(strip.scrollWidth - strip.clientWidth));
      }
      for (const c of cards) {
        const cr = c.getBoundingClientRect();
        if (cr.left < -1 || cr.right > window.innerWidth + 1 || cr.bottom > window.innerHeight + 1) {
          clippedCards++;
        } else if (endTurnRect && cr.right > endTurnRect.left + 1 && cr.bottom > endTurnRect.top + 1) {
          clippedCards++;
        }
      }
    }
    return {
      cardCount: cards.length,
      hudOverlaps,
      overlapPairs,
      edgeThreatOverlaps,
      rosterScrollPx,
      clippedCards
    };
  });
}

async function runAudit() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const hostInfo = await ensureDetachedLiveHost();

  const consoleErrors = [];
  const pageErrors = [];
  const cdnRequests = [];
  let webglContextLost = 0;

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

  const report = {
    hostInfo,
    screenshots: {},
    metrics: {},
    assertions: {},
    ok: false
  };

  try {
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
      pageErrors.push(String(err?.message || err));
    });
    page.on('request', (req) => {
      const u = req.url();
      if (!u.startsWith(BASE_URL) && !u.startsWith('data:') && !u.startsWith('blob:')) {
        cdnRequests.push(u);
      }
    });

    await page.goto(`${BASE_URL}index.html`, { waitUntil: 'domcontentloaded', timeout: 35000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 25000 });

    await page.evaluate(() => {
      const cv3 = document.getElementById('map-canvas-3d');
      if (cv3) {
        cv3.addEventListener('webglcontextlost', () => {
          window.__auditWebglLost = (window.__auditWebglLost || 0) + 1;
        });
      }
      window.__gzLoop.startMatch({
        scenarioId: 'bakhmut',
        difficulty: 'medium',
        operationDifficulty: 'advantage',
        combatDifficulty: 'standard',
        defensePreset: 'etalon',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true,
        skipSeamless: true
      });
    });

    await page.waitForFunction(
      () =>
        Boolean(
          window.__gzLoop?.inGame &&
          window.__gzLoop?.state?.scenarioId === 'bakhmut' &&
          !window.__gzLoop?.renderer?.isPreBattleFlyoverActive?.()
        ),
      null,
      { timeout: 25000 }
    );
    await waitFrames(page, 18);

    // Snapshot clean initial unit positions so we can restore after corridor placement tests
    await page.evaluate(() => {
      window.__savedInitPos = (window.__gzLoop.state.units || []).map((u) => ({
        uid: u.uid,
        x: u.x,
        y: u.y,
        ap: u.ap,
        entrenched: Boolean(u.entrenched)
      }));
    });

    // ═══════════════════════════════════════════════════════════════════════════
    // SCENE 1A: Infantry (`ШТ-1`) in a 1-Tile Corridor Between Two Buildings — 360° Turntable (Q/E & RMB)
    // ═══════════════════════════════════════════════════════════════════════════
    const infCorridorRes = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const isBldg = (gx, gy) => {
        const tt = s.grid?.[gy]?.[gx]?.type;
        return tt === 'building' || tt === 'urban_block';
      };
      // Find a clean 1-tile street corridor sandwiched orthogonally between two tall buildings (preferring lit frontline quarters gy=9..4)
      let bestCell = null;
      let sideCardinalIdx = 0; // direction facing directly into one of the two flanking buildings
      for (let gy = s.height - 5; gy >= 3 && !bestCell; gy--) {
        for (let gx = 3; gx <= s.width - 4 && !bestCell; gx++) {
          const tt = s.grid?.[gy]?.[gx]?.type;
          if (tt !== 'road') continue;
          const occ = s.units.find((u) => u && u.alive && u.x === gx && u.y === gy);
          if (occ) continue;
          if (isBldg(gx - 1, gy) && isBldg(gx + 1, gy) && !isBldg(gx, gy - 1) && !isBldg(gx, gy + 1)) {
            bestCell = { x: gx, y: gy, axis: 'NS_corridor_WE_walls', targetBldg: { x: gx + 1, y: gy }, rearBldg: { x: gx - 1, y: gy } };
            sideCardinalIdx = 0; // yaw = 0 (+X East wall ahead, -X West wall behind)
          } else if (isBldg(gx, gy - 1) && isBldg(gx, gy + 1) && !isBldg(gx - 1, gy) && !isBldg(gx + 1, gy)) {
            bestCell = { x: gx, y: gy, axis: 'WE_corridor_NS_walls', targetBldg: { x: gx, y: gy - 1 }, rearBldg: { x: gx, y: gy + 1 } };
            sideCardinalIdx = 1; // yaw = +PI/2 (-Z North wall ahead, +Z South wall behind)
          }
        }
      }
      if (!bestCell) throw new Error('No 1-tile street corridor between two buildings found on bakhmut');

      for (let fy = Math.max(0, bestCell.y - 4); fy <= Math.min(s.height - 1, bestCell.y + 4); fy++) {
        for (let fx = Math.max(0, bestCell.x - 4); fx <= Math.min(s.width - 1, bestCell.x + 4); fx++) {
          if (s.fog?.player?.[fy]) s.fog.player[fy][fx] = 0;
        }
      }

      const assU = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      assU.x = bestCell.x;
      assU.y = bestCell.y;
      assU.ap = 5;
      loop.selectUnitById(assU.uid, { forceCenter: true });
      loop.enterSquadCam(assU.uid, { silent: true, noDiveSfx: true });
      if (r3._squadCam) {
        r3._squadCam.phase = 'active';
        r3._squadCam.elapsedMs = 450;
        r3._squadCam.switchDurationMs = 0;
      }

      const stepFrames = (n) =>
        new Promise((res) => {
          let k = 0;
          const fn = () => {
            k++;
            if (k >= n) res();
            else requestAnimationFrame(fn);
          };
          requestAnimationFrame(fn);
        });
      await stepFrames(12);

      const groundY = r3.sampleWalkableTileGroundY(s, assU.x, assU.y);
      const wrapDeg = (rad) => {
        let r = rad;
        while (r > Math.PI) r -= Math.PI * 2;
        while (r <= -Math.PI) r += Math.PI * 2;
        return Math.abs(r) * (180 / Math.PI);
      };

      // 1) Test all 4 Q/E 90° cardinal steps
      let yawSnapBackOrBlockCount = 0;
      let maxYawErrDeg = 0;
      let minEyeH = Infinity;
      let maxEyeH = -Infinity;
      const CARDINALS = [0, Math.PI * 0.5, Math.PI, -Math.PI * 0.5];
      for (let step = 0; step < 4; step++) {
        const prevIdx = r3._squadCam.cardinalIdx;
        r3.stepSquadCamCardinal(1);
        const expectedIdx = (prevIdx + 1) % 4;
        const expectedYaw = CARDINALS[expectedIdx];
        await stepFrames(22);
        const sc = r3._squadCam;
        const actualViewYaw = Math.atan2(-(sc.curLookZ - sc.curEyeZ), sc.curLookX - sc.curEyeX);
        const errDeg = wrapDeg(actualViewYaw - expectedYaw);
        const curYawErr = wrapDeg(sc.curForwardYaw - expectedYaw);
        if (sc.cardinalIdx !== expectedIdx || curYawErr > 3.0 || errDeg > 8.0) {
          yawSnapBackOrBlockCount++;
        }
        if (errDeg > maxYawErrDeg) maxYawErrDeg = errDeg;
        const hAbove = sc.curEyeY - groundY;
        if (hAbove < minEyeH) minEyeH = hAbove;
        if (hAbove > maxEyeH) maxEyeH = hAbove;
      }

      // 2) Test continuous 360° RMB drag rotation (24 x 15° steps) + freezeManualCameraPoseOnRelease
      let maxStepEyeJumpM = 0;
      let prevEx = r3._squadCam.curEyeX;
      let prevEy = r3._squadCam.curEyeY;
      let prevEz = r3._squadCam.curEyeZ;
      const stepRad = (15 * Math.PI) / 180;
      for (let i = 0; i < 24; i++) {
        const targetYaw = (r3._squadCam.freeYaw ?? r3._squadCam.curForwardYaw) + stepRad;
        r3.adjustSquadCamOrbit(stepRad, 0);
        await stepFrames(2);
        if (i === 5 || i === 13) {
          // Simulate mouseup at non-cardinal arbitrary angle (e.g. +90°+15° = 105° or 210°) — must NOT snap back!
          r3.freezeManualCameraPoseOnRelease(s, loop.uiState);
          await stepFrames(2);
        }
        const sc = r3._squadCam;
        const jumpM = Math.hypot(sc.curEyeX - prevEx, sc.curEyeY - prevEy, sc.curEyeZ - prevEz);
        if (jumpM > maxStepEyeJumpM) maxStepEyeJumpM = jumpM;
        prevEx = sc.curEyeX;
        prevEy = sc.curEyeY;
        prevEz = sc.curEyeZ;
        const actualViewYaw = Math.atan2(-(sc.curLookZ - sc.curEyeZ), sc.curLookX - sc.curEyeX);
        const errDeg = wrapDeg(actualViewYaw - targetYaw);
        if (errDeg > 8.0) yawSnapBackOrBlockCount++;
        if (errDeg > maxYawErrDeg) maxYawErrDeg = errDeg;
        const hAbove = sc.curEyeY - groundY;
        if (hAbove < minEyeH) minEyeH = hAbove;
        if (hAbove > maxEyeH) maxEyeH = hAbove;
      }

      // 3) Rotate sideways to face `targetBldg` directly across the 1-tile corridor (`sideCardinalIdx`)
      const targetSideYaw = CARDINALS[sideCardinalIdx];
      r3.adjustSquadCamOrbit(targetSideYaw - r3._squadCam.curForwardYaw, 0);
      r3.freezeManualCameraPoseOnRelease(s, loop.uiState);
      await stepFrames(8);

      const rearB = r3._buildings.find((b) => b && b.gx === bestCell.rearBldg.x && b.gy === bestCell.rearBldg.y);
      const frontB = r3._buildings.find((b) => b && b.gx === bestCell.targetBldg.x && b.gy === bestCell.targetBldg.y);
      const scNow = r3._squadCam;
      // Rear building top after cutaway must sit strictly below camera eye so 0% of upper rear wall occludes the lens!
      const rearOccludesLens = Boolean(rearB && rearB.currentCut < 0.94 && (rearB.currentHeight || 9) > scNow.curEyeY - 0.25);
      const frontIntact = Boolean(frontB && frontB.currentCut < 0.05);

      return {
        corridorCell: bestCell,
        yawSnapBackOrBlockCount,
        maxYawTrackingErrorDeg: +maxYawErrDeg.toFixed(3),
        infantryCorridorCamHeightMinMaxM: [+minEyeH.toFixed(3), +maxEyeH.toFixed(3)],
        maxHeightDeltaOn360RotateM: +(maxEyeH - minEyeH).toFixed(3),
        maxStepEyeJumpOnContinuous360M: +maxStepEyeJumpM.toFixed(3),
        rearWallNearClipOcclusionRatio: rearOccludesLens ? 1 : 0,
        rearBldgCut: rearB ? +rearB.currentCut.toFixed(3) : 1,
        frontTargetBldgIntact: frontIntact,
        frontBldgCut: frontB ? +frontB.currentCut.toFixed(3) : 0
      };
    });

    const shot1 = path.join(OUT_DIR, '218b_squadcam_infantry_between_two_buildings_turned_sideways_clean.png');
    await page.screenshot({ path: shot1 });
    report.screenshots.shot1_infantry_corridor = shot1;

    // ═══════════════════════════════════════════════════════════════════════════
    // SCENE 1B: Tank (`ТНК-1`) in the Same 1-Tile Corridor Between Two Buildings — 360° Turntable
    // ═══════════════════════════════════════════════════════════════════════════
    const tankCorridorRes = await page.evaluate(async (corridorCell) => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const assU = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const savedAss = window.__savedInitPos.find((p) => p.uid === assU.uid);
      if (savedAss) {
        assU.x = savedAss.x;
        assU.y = savedAss.y;
      }
      const tnkU = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      tnkU.x = corridorCell.x;
      tnkU.y = corridorCell.y;
      tnkU.ap = 5;
      loop.selectUnitById(tnkU.uid, { forceCenter: true });
      loop.enterSquadCam(tnkU.uid, { silent: true, noDiveSfx: true });
      if (r3._squadCam) {
        r3._squadCam.phase = 'active';
        r3._squadCam.elapsedMs = 450;
        r3._squadCam.switchDurationMs = 0;
      }

      const stepFrames = (n) =>
        new Promise((res) => {
          let k = 0;
          const fn = () => {
            k++;
            if (k >= n) res();
            else requestAnimationFrame(fn);
          };
          requestAnimationFrame(fn);
        });
      await stepFrames(12);

      const groundY = r3.sampleWalkableTileGroundY(s, tnkU.x, tnkU.y);
      const wrapDeg = (rad) => {
        let r = rad;
        while (r > Math.PI) r -= Math.PI * 2;
        while (r <= -Math.PI) r += Math.PI * 2;
        return Math.abs(r) * (180 / Math.PI);
      };

      const CARDINALS = [0, Math.PI * 0.5, Math.PI, -Math.PI * 0.5];
      let tankYawSnapBackOrBlockCount = 0;
      let tankMaxYawErrDeg = 0;
      let minEyeH = Infinity;
      let maxEyeH = -Infinity;

      for (let step = 0; step < 4; step++) {
        const prevIdx = r3._squadCam.cardinalIdx;
        r3.stepSquadCamCardinal(1);
        const expectedIdx = (prevIdx + 1) % 4;
        const expectedYaw = CARDINALS[expectedIdx];
        await stepFrames(22);
        const sc = r3._squadCam;
        const actualViewYaw = Math.atan2(-(sc.curLookZ - sc.curEyeZ), sc.curLookX - sc.curEyeX);
        const errDeg = wrapDeg(actualViewYaw - expectedYaw);
        const curYawErr = wrapDeg(sc.curForwardYaw - expectedYaw);
        if (sc.cardinalIdx !== expectedIdx || curYawErr > 3.0 || errDeg > 8.0) {
          tankYawSnapBackOrBlockCount++;
        }
        if (errDeg > tankMaxYawErrDeg) tankMaxYawErrDeg = errDeg;
        const hAbove = sc.curEyeY - groundY;
        if (hAbove < minEyeH) minEyeH = hAbove;
        if (hAbove > maxEyeH) maxEyeH = hAbove;
      }

      let maxStepEyeJumpM = 0;
      let prevEx = r3._squadCam.curEyeX;
      let prevEy = r3._squadCam.curEyeY;
      let prevEz = r3._squadCam.curEyeZ;
      const stepRad = (15 * Math.PI) / 180;
      for (let i = 0; i < 24; i++) {
        const targetYaw = (r3._squadCam.freeYaw ?? r3._squadCam.curForwardYaw) + stepRad;
        r3.adjustSquadCamOrbit(stepRad, 0);
        await stepFrames(2);
        if (i === 7) {
          r3.freezeManualCameraPoseOnRelease(s, loop.uiState);
          await stepFrames(2);
        }
        const sc = r3._squadCam;
        const jumpM = Math.hypot(sc.curEyeX - prevEx, sc.curEyeY - prevEy, sc.curEyeZ - prevEz);
        if (jumpM > maxStepEyeJumpM) maxStepEyeJumpM = jumpM;
        prevEx = sc.curEyeX;
        prevEy = sc.curEyeY;
        prevEz = sc.curEyeZ;
        const actualViewYaw = Math.atan2(-(sc.curLookZ - sc.curEyeZ), sc.curLookX - sc.curEyeX);
        const errDeg = wrapDeg(actualViewYaw - targetYaw);
        if (errDeg > 8.0) tankYawSnapBackOrBlockCount++;
        if (errDeg > tankMaxYawErrDeg) tankMaxYawErrDeg = errDeg;
        const hAbove = sc.curEyeY - groundY;
        if (hAbove < minEyeH) minEyeH = hAbove;
        if (hAbove > maxEyeH) maxEyeH = hAbove;
      }

      // Turn sideways to face target building directly across corridor
      const sideIdx = corridorCell.axis === 'NS_corridor_WE_walls' ? 0 : 1;
      const sideYaw = CARDINALS[sideIdx];
      r3.adjustSquadCamOrbit(sideYaw - r3._squadCam.curForwardYaw, 0);
      r3.freezeManualCameraPoseOnRelease(s, loop.uiState);
      await stepFrames(8);

      const scNow = r3._squadCam;
      const uWx = (tnkU.x + 0.5) * 2.0;
      const uWz = (tnkU.y + 0.5) * 2.0;
      // Check center sight ray height as it passes over turret axis `(uWx, uWz)`: must clear turret roof (`groundY + 1.62m`)!
      const dxRay = scNow.curLookX - scNow.curEyeX;
      const dyRay = scNow.curLookY - scNow.curEyeY;
      const dzRay = scNow.curLookZ - scNow.curEyeZ;
      const horizLenSq = dxRay * dxRay + dzRay * dzRay || 1;
      const tAtTurret = Math.max(0, Math.min(1, ((uWx - scNow.curEyeX) * dxRay + (uWz - scNow.curEyeZ) * dzRay) / horizLenSq));
      const rayYOverTurret = scNow.curEyeY + dyRay * tAtTurret;
      const tankOwnTurretBlocksCenterAim = rayYOverTurret < groundY + 1.85;

      const rearB = r3._buildings.find((b) => b && b.gx === corridorCell.rearBldg.x && b.gy === corridorCell.rearBldg.y);
      const rearOccludesLens = Boolean(rearB && rearB.currentCut < 0.94 && (rearB.currentHeight || 9) > scNow.curEyeY - 0.25);

      return {
        tankYawSnapBackOrBlockCount,
        tankMaxYawTrackingErrorDeg: +tankMaxYawErrDeg.toFixed(3),
        tankCorridorCamHeightMinMaxM: [+minEyeH.toFixed(3), +maxEyeH.toFixed(3)],
        tankMaxHeightDeltaOn360RotateM: +(maxEyeH - minEyeH).toFixed(3),
        tankMaxStepEyeJumpOnContinuous360M: +maxStepEyeJumpM.toFixed(3),
        rayAboveTurretBaseM: +(rayYOverTurret - groundY).toFixed(3),
        tankOwnTurretBlocksCenterAim,
        tankRearWallNearClipOcclusionRatio: rearOccludesLens ? 1 : 0
      };
    }, infCorridorRes.corridorCell);

    const shot2 = path.join(OUT_DIR, '218b_squadcam_tank_between_two_buildings_turned_sideways_clean.png');
    await page.screenshot({ path: shot2 });
    report.screenshots.shot2_tank_corridor = shot2;

    // Check 1080p & 720p SquadCam 13-card roster regression lock while still in SquadCam
    const layoutSq1080 = await checkHudAndRosterLayout(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 8);
    const layoutSq720 = await checkHudAndRosterLayout(page);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await waitFrames(page, 8);

    // Restore original positions & exit to Overview
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      for (const rec of window.__savedInitPos || []) {
        const u = s.units.find((x) => x && x.uid === rec.uid);
        if (u) {
          u.x = rec.x;
          u.y = rec.y;
          u.ap = rec.ap;
          u.entrenched = rec.entrenched;
        }
      }
      loop.exitSquadCam(true);
    });
    await waitFrames(page, 10);

    // ═══════════════════════════════════════════════════════════════════════════
    // SCENE 2A: Deep Overview Wheel Zoom on Northern Street + `#hud6a-immersion-pill` + Rear Support Lock
    // ═══════════════════════════════════════════════════════════════════════════
    const zoomSetup = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      // Place ШТ-1 on an open northern street cell (y = 2) to verify deep Overview wheel zoom on northern streets + urban immersion pill
      let northCell = { x: 8, y: 2 };
      for (let gy = 2; gy <= 3; gy++) {
        for (let gx = 4; gx <= 13; gx++) {
          const tt = s.grid?.[gy]?.[gx]?.type;
          const occ = s.units.find((u) => u && u.alive && u.x === gx && u.y === gy);
          if (!occ && tt === 'road') {
            northCell = { x: gx, y: gy };
            break;
          }
        }
        if (northCell.y === gy && s.grid?.[northCell.y]?.[northCell.x]?.type === 'road') break;
      }
      const assU = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      assU.x = northCell.x;
      assU.y = northCell.y;
      loop.selectUnitById(assU.uid, { forceCenter: true });
      loop.renderer.renderer3d.camera.snapToGoal(1920, 1080);
      const pt = loop.renderer.projectTileToScreen(s, assU.x, assU.y, 0.35);
      return {
        assUid: assU.uid,
        northCell,
        screenX: Math.round(pt?.x || 960),
        screenY: Math.round(pt?.y || 460)
      };
    });
    await waitFrames(page, 8);

    await page.mouse.move(zoomSetup.screenX, zoomSetup.screenY);
    let wheelTriggeredSqSwitch = false;
    for (let wi = 0; wi < 18; wi++) {
      const curPt = await page.evaluate((uid) => {
        const loop = window.__gzLoop;
        const s = loop.state;
        const u = s.units.find((x) => x && x.uid === uid);
        if (!u) return null;
        return loop.renderer.projectTileToScreen(s, u.x, u.y, 0.25);
      }, zoomSetup.assUid);
      if (curPt && Number.isFinite(curPt.x) && Number.isFinite(curPt.y)) {
        await page.mouse.move(
          Math.max(80, Math.min(1840, Math.round(curPt.x))),
          Math.max(80, Math.min(960, Math.round(curPt.y)))
        );
      }
      await page.mouse.wheel(0, -120);
      await waitFrames(page, 2);
      const sqNow = await page.evaluate(() => Boolean(window.__gzLoop.isSquadCamActive()));
      if (sqNow) wheelTriggeredSqSwitch = true;
    }
    await waitFrames(page, 14);

    const deepZoomMetrics = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      const cam = r3.camera;
      const immEl = document.getElementById('hud6a-immersion-pill');
      const immSt = immEl ? getComputedStyle(immEl) : null;
      const immVisible = Boolean(immEl && !immEl.classList.contains('hidden') && immSt && immSt.display !== 'none');
      return {
        minZoomDistM: +(cam.goalDistance || cam.distance).toFixed(3),
        actualDistM: +cam.distance.toFixed(3),
        pitchDeg: +((cam.pitch * 180) / Math.PI).toFixed(2),
        targetZTiles: +(cam.targetZ / 2.0).toFixed(2),
        immersionPillVisible: immVisible,
        immersionPillText: immEl ? immEl.innerText.replace(/\s+/g, ' ').trim() : ''
      };
    });

    const layoutOvZoom1080 = await checkHudAndRosterLayout(page);
    const shot3 = path.join(OUT_DIR, '218b_overview_deep_wheel_zoom_north_and_immersion_pill.png');
    await page.screenshot({ path: shot3 });
    report.screenshots.shot3_overview_deep_zoom_north = shot3;

    // Also test 720p layout with #hud6a-immersion-pill visible
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 8);
    const layoutOvZoom720 = await checkHudAndRosterLayout(page);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await waitFrames(page, 6);

    // Wheel zoom back out 14 steps — verify 0 SquadCam switch on zoom-out too
    for (let wi = 0; wi < 14; wi++) {
      await page.mouse.wheel(0, 120);
      await waitFrames(page, 2);
      const sqNow = await page.evaluate(() => Boolean(window.__gzLoop.isSquadCamActive()));
      if (sqNow) wheelTriggeredSqSwitch = true;
    }

    // Click `#hud6a-immersion-pill` -> must enter SquadCam! Then click `РЭБ` in `#hud6a-squad-strip` -> must auto-exit to Overview!
    await page.click('#hud6a-immersion-pill');
    await waitFrames(page, 12);
    const enteredViaPill = await page.evaluate(() => Boolean(window.__gzLoop.isSquadCamActive()));

    const rearLockRes = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      // Restore ШТ-1 spawn pos
      for (const rec of window.__savedInitPos || []) {
        const u = s.units.find((x) => x && x.uid === rec.uid);
        if (u) { u.x = rec.x; u.y = rec.y; }
      }
      const ewU = s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'ew' || u.typeId === 'rer_station'));
      const morU = s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'mor' || u.typeId === 'mortar'));
      const ewCard = document.querySelector(`#hud6a-squad-strip .hud6a-sq-tile[data-uid="${ewU.uid}"]`);
      ewCard.click();

      const waitF = (n) => new Promise((r) => { let i = 0; const f = () => (++i >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });
      await waitF(22);

      const exitedToOverviewOnEwClick = !loop.isSquadCamActive() && s.selectedUnitId === ewU.uid;
      const camBtn = document.getElementById('hud6a-btn-cam');
      const ewBtnDisabled = Boolean(camBtn && (camBtn.disabled || camBtn.classList.contains('is-disabled')));
      const immEl = document.getElementById('hud6a-immersion-pill');
      const ewImmHidden = Boolean(!immEl || immEl.classList.contains('hidden'));

      // Try pressing V and clicking #hud6a-btn-cam while РЭБ is selected -> must NOT enter SquadCam!
      const tryEnterEw = loop.toggleSquadCam();
      if (camBtn) camBtn.click();
      await waitF(4);
      const ewStayedOverview = !loop.isSquadCamActive() && !tryEnterEw;

      // Also test Mortar МН-1
      loop.selectUnitById(morU.uid, { forceCenter: true });
      await waitF(6);
      const morBtnDisabled = Boolean(camBtn && (camBtn.disabled || camBtn.classList.contains('is-disabled')));
      const tryEnterMor = loop.toggleSquadCam();
      const morStayedOverview = !loop.isSquadCamActive() && !tryEnterMor;

      // Count passive EW dome weapon/order buttons in #hud6a-weapons (regression lock from 2.17b: must be 0!)
      loop.selectUnitById(ewU.uid, { forceCenter: true });
      await waitF(6);
      const ewVisibleOrderBtns = Array.from(document.querySelectorAll('#hud6a-weapons .hud6a-wcard')).filter((b) => {
        const st = getComputedStyle(b);
        return !b.classList.contains('hidden') && st.display !== 'none' && st.visibility !== 'hidden' && b.getBoundingClientRect().width > 2;
      }).length;

      return {
        exitedToOverviewOnEwClick,
        ewBtnDisabled,
        ewImmHidden,
        ewStayedOverview,
        morBtnDisabled,
        morStayedOverview,
        rearSupportSquadCamAllowed: !(ewStayedOverview && morStayedOverview && ewBtnDisabled && morBtnDisabled),
        ewActionButtonsRenderedCount: ewVisibleOrderBtns
      };
    });

    // ═══════════════════════════════════════════════════════════════════════════
    // SCENE 2B: East & West Overview Flank Backdrop Seal (`eastWestOverviewVoidPixels === 0`)
    // ═══════════════════════════════════════════════════════════════════════════
    const backdropRes = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const cam = r3.camera;
      const waitF = (n) => new Promise((r) => { let i = 0; const f = () => (++i >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });

      // Reset overview zoom to full panorama (34.5m) and pan all the way to the East (+X) and West (-X) clamp stops
      cam.userCameraDistance = null;
      r3.alignCameraToFullOverview?.(s, true) || loop.renderer.alignCamera3DToFullOverview(s, true);

      const sampleFlankVoidPixels = (side) => {
        const gl = r3.gl;
        const w = gl.drawingBufferWidth;
        const h = gl.drawingBufferHeight;
        const worldW = (s.width || 18) * 2.0;
        const stripW = Math.min(180, Math.floor(w * 0.10));
        const y0 = Math.floor(h * 0.18);
        const sh = Math.floor(h * 0.68);
        const x0 = side === 'east' ? (w - stripW) : 0;
        const buf = new Uint8Array(stripW * sh * 4);
        gl.readPixels(x0, y0, stripW, sh, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        const iv = cam.invVpMat;
        const ex = cam.eyePos[0], ey = cam.eyePos[1], ez = cam.eyePos[2];
        let greyBlueDropPixels = 0;
        const hits = [];
        for (let py = 0; py < sh; py += 4) {
          for (let px = 0; px < stripW; px += 4) {
            const screenX = x0 + px;
            const screenY = h - 1 - (y0 + py); // CSS top-down Y
            const ndcX = (screenX / w) * 2.0 - 1.0;
            const ndcY = 1.0 - (screenY / h) * 2.0;
            const fw = iv[3] * ndcX + iv[7] * ndcY + iv[11] + iv[15];
            if (Math.abs(fw) < 1e-6) continue;
            const fx = (iv[0] * ndcX + iv[4] * ndcY + iv[8] + iv[12]) / fw;
            const fy = (iv[1] * ndcX + iv[5] * ndcY + iv[9] + iv[13]) / fw;
            const fz = (iv[2] * ndcX + iv[6] * ndcY + iv[10] + iv[14]) / fw;
            const rdx = fx - ex;
            const rdy = fy - ey;
            const rdz = fz - ez;
            if (rdy >= -1e-4) continue;
            const tHit = -ey / rdy;
            if (tHit <= 0) continue;
            const wxHit = ex + rdx * tHit;
            const wzHit = ez + rdz * tHit;
            const worldH = (s.height || 14) * 2.0;
            // Skip rays that pass through the playable 3D city building envelope `[-0.2..worldW+0.2] x [0..14.5m] x [-0.2..worldH+0.2]`
            // (e.g. tall 4-story playable corner roofs at gx=0 / gx=17), testing strictly the outer backdrop beyond the arena!
            const slabHitPlayable = (() => {
              let tMin = 0.0, tMax = tHit;
              const checkAxis = (orig, dir, bMin, bMax) => {
                if (Math.abs(dir) < 1e-6) return orig >= bMin && orig <= bMax;
                let t1 = (bMin - orig) / dir;
                let t2 = (bMax - orig) / dir;
                if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
                if (t1 > tMin) tMin = t1;
                if (t2 < tMax) tMax = t2;
                return tMin <= tMax;
              };
              return (
                checkAxis(ex, rdx, -0.2, worldW + 0.2) &&
                checkAxis(ey, rdy, 0.0, 14.5) &&
                checkAxis(ez, rdz, -0.2, worldH + 0.2)
              );
            })();
            if (slabHitPlayable) continue;
            // Test the East/West flank drop-off band beyond the inner background apartment row (`wx < -16.5m` / `wx > worldW + 16.5m`)
            if (wzHit < -18.0 || wzHit > worldH + 18.0) continue;
            const isOutsideFlank = side === 'west' ? (wxHit < -16.5) : (wxHit > worldW + 16.5);
            if (!isOutsideFlank) continue;
            const off = (py * stripW + px) * 4;
            const r = buf[off], g = buf[off + 1], b = buf[off + 2];
            if (b > 68 && g > 54 && r > 44 && (b - r) >= 16 && b < 155) {
              greyBlueDropPixels++;
              if (hits.length < 6) hits.push({ screenX, screenY, wxHit: +wxHit.toFixed(2), wzHit: +wzHit.toFixed(2), r, g, b });
            }
          }
        }
        return { count: greyBlueDropPixels, hits };
      };

      // Temporarily pause foreground falling snow particles while probing backdrop ground pixels, then restore for screenshot!
      const prevWx = loop.getStage3Weather ? loop.getStage3Weather() : null;
      if (loop.setStage3Weather) loop.setStage3Weather('clear');

      // West flank stop
      cam.goalX = -50;
      r3._clampBakhmutOverviewBounds(s, 1920, 1080, true);
      cam.snapToGoal(1920, 1080);
      await waitF(8);
      const westRes = sampleFlankVoidPixels('west');

      // East flank stop (leave here for Screenshot #4!)
      cam.goalX = 999;
      r3._clampBakhmutOverviewBounds(s, 1920, 1080, true);
      cam.snapToGoal(1920, 1080);
      await waitF(8);
      const eastRes = sampleFlankVoidPixels('east');

      if (prevWx && loop.setStage3Weather) {
        loop.setStage3Weather(prevWx);
        await waitF(4);
      }

      return {
        westVoidPixels: westRes.count,
        westHits: westRes.hits,
        eastVoidPixels: eastRes.count,
        eastHits: eastRes.hits,
        eastWestOverviewVoidPixels: westRes.count + eastRes.count,
        eastClampedGoalX: +cam.goalX.toFixed(2)
      };
    });

    const shot4 = path.join(OUT_DIR, '218b_overview_east_edge_backdrop_sealed_no_void.png');
    await page.screenshot({ path: shot4 });
    report.screenshots.shot4_overview_east_backdrop = shot4;

    // ═══════════════════════════════════════════════════════════════════════════
    // SCENE 3: Honest EW Boundary Obstacle Perimeter, Non-Move Reticle, & Clean Non-Tutorial Clicks
    // ═══════════════════════════════════════════════════════════════════════════
    const scene3Res = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const waitF = (n) => new Promise((r) => { let i = 0; const f = () => (++i >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });

      const ewU = s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'ew' || u.typeId === 'rer_station'));
      loop.selectUnitById(ewU.uid, { forceCenter: true });
      r3.camera.goalDistance = 17.5;
      r3.camera.userCameraDistance = 17.5;
      r3.camera.goalPitch = 0.68;
      r3._clampBakhmutOverviewBounds(s, 1920, 1080, true);
      r3.camera.snapToGoal(1920, 1080);
      s.hoverTile = null;
      r3._overlaySig = '';
      await waitF(10);

      // 1) Inspect inSetGrid vs inSetPerim for EW: every absorbed tile in (inSetPerim \ inSetGrid) without a live unit
      // MUST have all 4 orthogonal neighbors in inSetGrid (N+S+W+E === 4)!
      const gW = s.width;
      const gH = s.height;
      const inGrid = r3._scratchFlatPerimGrid;
      const inPerim = r3._scratchFlatPerimMask;
      let boundaryObstacleSwallowedInPerimCount = 0;
      for (let gy = 0; gy < gH; gy++) {
        for (let gx = 0; gx < gW; gx++) {
          const idx = gy * gW + gx;
          if (inPerim[idx] === 1 && inGrid[idx] === 0) {
            const occ = s.units.find((u) => u && u.alive && u.embarkedInId == null && u.x === gx && u.y === gy);
            if (!occ) {
              const n = gy > 0 && inGrid[(gy - 1) * gW + gx] === 1 ? 1 : 0;
              const so = gy + 1 < gH && inGrid[(gy + 1) * gW + gx] === 1 ? 1 : 0;
              const w = gx > 0 && inGrid[gy * gW + (gx - 1)] === 1 ? 1 : 0;
              const e = gx + 1 < gW && inGrid[gy * gW + (gx + 1)] === 1 ? 1 : 0;
              if (n + so + w + e < 4) {
                boundaryObstacleSwallowedInPerimCount++;
              }
            }
          }
        }
      }

      // 2) Hover non-move tiles (an impassable building/ruin tile & an out-of-range street tile) -> 0 circular reticles!
      let nonMoveTileCircularReticleCount = 0;
      const moveKeySet = new Set((s.highlights?.move || []).map((m) => `${m.x},${m.y}`));
      const nonMoveProbes = [];
      for (let gy = Math.max(0, ewU.y - 4); gy < gH && nonMoveProbes.length < 6; gy++) {
        for (let gx = Math.max(0, ewU.x - 4); gx < Math.min(gW, ewU.x + 5) && nonMoveProbes.length < 6; gx++) {
          if (gx === ewU.x && gy === ewU.y) continue;
          if (!moveKeySet.has(`${gx},${gy}`)) {
            const occ = s.units.find((u) => u && u.alive && u.x === gx && u.y === gy);
            if (!occ) nonMoveProbes.push({ x: gx, y: gy });
          }
        }
      }
      for (const p of nonMoveProbes) {
        s.hoverTile = { x: p.x, y: p.y };
        loop._updateHoverContext();
        r3._overlaySig = '';
        await waitF(3);
        if (r3._lastCircularHoverReticle3DActive) {
          nonMoveTileCircularReticleCount++;
        }
      }
      s.hoverTile = null;
      loop._updateHoverContext();
      r3._overlaySig = '';
      await waitF(6);

      return {
        ewUid: ewU.uid,
        ewPos: { x: ewU.x, y: ewU.y },
        ewMoveCount: (s.highlights?.move || []).length,
        boundaryObstacleSwallowedInPerimCount,
        nonMoveTileCircularReticleCount,
        nonMoveProbes
      };
    });

    const shot5 = path.join(OUT_DIR, '218b_ew_perimeter_honest_obstacles_and_squadcam_disabled.png');
    await page.screenshot({ path: shot5 });
    report.screenshots.shot5_ew_honest_perimeter = shot5;

    // Test non-tutorial click feedback on impassable / out-of-range tiles AND friendly unit selection click + enemy-in-zone perimeter check
    const clickAndRegRes = await page.evaluate(async (probes) => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const waitF = (n) => new Promise((r) => { let i = 0; const f = () => (++i >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });

      let tutorialFallbackToastsOnBakhmutCount = 0;
      for (const p of probes.slice(0, 3)) {
        loop._handleMapClick(p.x, p.y, 960, 540, {});
        await waitF(2);
        const advEl = document.getElementById('cft-advice');
        const praiseEl = document.getElementById('praise-toast');
        const coachEl = document.getElementById('coach-banner');
        const advVis = Boolean(advEl && !advEl.classList.contains('hidden') && (advEl.textContent || '').trim().length > 0);
        const praiseVis = Boolean(praiseEl && !praiseEl.classList.contains('hidden'));
        const coachVis = Boolean(coachEl && !coachEl.classList.contains('hidden'));
        if (advVis || praiseVis || coachVis) {
          tutorialFallbackToastsOnBakhmutCount++;
        }
      }
      loop.ui.hideClickFeedback?.();

      // Click a distant friendly combat unit (>= 2 tiles away from EW) -> cleanly selects it with 0 error toast!
      const ewU = s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'ew' || u.typeId === 'rer_station'));
      const farAlly = s.units.find(
        (u) =>
          u &&
          u.alive &&
          u.team === 'player' &&
          u.uid !== ewU.uid &&
          u.typeId !== 'hq_bunker' &&
          Math.max(Math.abs(u.x - ewU.x), Math.abs(u.y - ewU.y)) >= 3
      );
      loop._handleMapClick(farAlly.x, farAlly.y, 960, 540, {});
      await waitF(4);
      const cftEl = document.getElementById('click-feedback-toast');
      const friendlyUnitClickSelectsWithoutError = Boolean(
        s.selectedUnitId === farAlly.uid &&
        (!cftEl || cftEl.classList.contains('hidden'))
      );

      // Verify 2.17b regression lock: enemy tank placed inside an infantry squad's move zone gets 0 white perimeter edges!
      const assU = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const enemyU = s.units.find(
        (u) =>
          u &&
          u.alive &&
          u.team === 'enemy' &&
          u.embarkedInId == null &&
          u.typeId !== 'hq_bunker' &&
          (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'inf' || u.typeId === 'ass')
      );
      let enemyBoxedInWhitePerimEdges = 0;
      if (assU && enemyU) {
        const savedEx = enemyU.x, savedEy = enemyU.y;
        assU.ap = 5;
        loop.selectUnitById(assU.uid, { forceCenter: true });
        const candCells = (s.highlights?.move || []).slice();
        let placedCell = null;
        for (const cand of candCells) {
          enemyU.x = cand.x;
          enemyU.y = cand.y;
          loop._recomputeHighlights();
          const afterSet = new Set((s.highlights?.move || []).map((m) => `${m.x},${m.y}`));
          afterSet.add(`${assU.x},${assU.y}`);
          const n = afterSet.has(`${cand.x},${cand.y - 1}`);
          const so = afterSet.has(`${cand.x},${cand.y + 1}`);
          const w = afterSet.has(`${cand.x - 1},${cand.y}`);
          const e = afterSet.has(`${cand.x + 1},${cand.y}`);
          const cnt = (n ? 1 : 0) + (so ? 1 : 0) + (w ? 1 : 0) + (e ? 1 : 0);
          if (cnt >= 3 || (n && so) || (w && e)) {
            placedCell = cand;
            break;
          }
        }
        if (placedCell) {
          r3._overlaySig = '';
          r3._lastPerimMaskCacheKey = '';
          await waitF(4);
          const gW = s.width;
          const inPerim = r3._scratchFlatPerimMask;
          const eInPerim = inPerim[placedCell.y * gW + placedCell.x] === 1;
          if (!eInPerim) enemyBoxedInWhitePerimEdges = 4;
        }
        enemyU.x = savedEx;
        enemyU.y = savedEy;
        loop._recomputeHighlights();
        r3._overlaySig = '';
        await waitF(4);
      }

      // Verify selected unit 2D overhead shield has 0 yellow pixels (#F5B942)
      let selectedUnitShieldYellowPixels = 0;
      const cv2 = document.getElementById('map-canvas');
      if (cv2 && assU) {
        const ctx2 = cv2.getContext('2d');
        const sp = loop.renderer.projectTileToScreen(s, assU.x, assU.y, 1.55);
        if (ctx2 && sp && sp.visible) {
          const sx0 = Math.max(0, Math.round(sp.x - 36));
          const sy0 = Math.max(0, Math.round(sp.y - 46));
          const img = ctx2.getImageData(sx0, sy0, 72, 72).data;
          for (let i = 0; i < img.length; i += 4) {
            if (img[i + 3] > 140 && img[i] > 215 && img[i + 1] > 155 && img[i + 2] < 95) {
              selectedUnitShieldYellowPixels++;
            }
          }
        }
      }

      // Measure idle HUD DOM writes + 90-frame pacing
      let idleHudDomWrites = 0;
      const hudRoot = document.getElementById('hud-6a');
      const obs = new MutationObserver((muts) => {
        idleHudDomWrites += muts.length;
      });
      if (hudRoot) {
        obs.observe(hudRoot, { attributes: true, childList: true, subtree: true, characterData: true });
      }
      const frameDeltas = [];
      await new Promise((resolve) => {
        let last = performance.now();
        let count = 0;
        const tick = (now) => {
          frameDeltas.push(now - last);
          last = now;
          count++;
          if (count >= 90) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame((now) => {
          last = now;
          requestAnimationFrame(tick);
        });
      });
      obs.disconnect();
      const sorted = [...frameDeltas].sort((a, b) => a - b);
      const meanFrameMs = +(frameDeltas.reduce((a, b) => a + b, 0) / frameDeltas.length).toFixed(2);
      const p95FrameMs = +sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))].toFixed(2);

      const totalMobileUnits = s.units.filter(
        (u) => u && u.alive && u.team === 'player' && u.embarkedInId == null && u.typeId !== 'hq_bunker'
      ).length;

      return {
        tutorialFallbackToastsOnBakhmutCount,
        friendlyUnitClickSelectsWithoutError,
        enemyBoxedInWhitePerimEdges,
        selectedUnitShieldYellowPixels,
        idleHudDomWrites,
        meanFrameMs,
        p95FrameMs,
        totalMobileUnits,
        webglLost: window.__auditWebglLost || 0
      };
    }, scene3Res.nonMoveProbes);

    webglContextLost = clickAndRegRes.webglLost;

    report.metrics = {
      // Node 1
      yawSnapBackOrBlockCount: infCorridorRes.yawSnapBackOrBlockCount,
      maxYawTrackingErrorDeg: infCorridorRes.maxYawTrackingErrorDeg,
      infantryCorridorCamHeightMinMaxM: infCorridorRes.infantryCorridorCamHeightMinMaxM,
      maxHeightDeltaOn360RotateM: infCorridorRes.maxHeightDeltaOn360RotateM,
      maxStepEyeJumpOnContinuous360M: infCorridorRes.maxStepEyeJumpOnContinuous360M,
      rearWallNearClipOcclusionRatio: infCorridorRes.rearWallNearClipOcclusionRatio,
      frontTargetBldgIntact: infCorridorRes.frontTargetBldgIntact,
      tankYawSnapBackOrBlockCount: tankCorridorRes.tankYawSnapBackOrBlockCount,
      tankMaxYawTrackingErrorDeg: tankCorridorRes.tankMaxYawTrackingErrorDeg,
      tankCorridorCamHeightMinMaxM: tankCorridorRes.tankCorridorCamHeightMinMaxM,
      tankMaxHeightDeltaOn360RotateM: tankCorridorRes.tankMaxHeightDeltaOn360RotateM,
      tankMaxStepEyeJumpOnContinuous360M: tankCorridorRes.tankMaxStepEyeJumpOnContinuous360M,
      tankOwnTurretBlocksCenterAim: tankCorridorRes.tankOwnTurretBlocksCenterAim,
      tankRearWallNearClipOcclusionRatio: tankCorridorRes.tankRearWallNearClipOcclusionRatio,
      // Node 2
      wheelTriggersSquadCamSwitch: wheelTriggeredSqSwitch,
      overviewMinZoomDistM: deepZoomMetrics.minZoomDistM,
      immersionPillVisibleInUrbanZone: deepZoomMetrics.immersionPillVisible,
      immersionPillTogglesSquadCam: enteredViaPill,
      rearRosterClickExitsSquadCamToOverview: rearLockRes.exitedToOverviewOnEwClick,
      rearSupportSquadCamAllowed: rearLockRes.rearSupportSquadCamAllowed,
      eastWestOverviewVoidPixels: backdropRes.eastWestOverviewVoidPixels,
      // Node 3
      boundaryObstacleSwallowedInPerimCount: scene3Res.boundaryObstacleSwallowedInPerimCount,
      nonMoveTileCircularReticleCount: scene3Res.nonMoveTileCircularReticleCount,
      tutorialFallbackToastsOnBakhmutCount: clickAndRegRes.tutorialFallbackToastsOnBakhmutCount,
      friendlyUnitClickSelectsWithoutError: clickAndRegRes.friendlyUnitClickSelectsWithoutError,
      // Regression Locks
      enemyBoxedInWhitePerimEdges: clickAndRegRes.enemyBoxedInWhitePerimEdges,
      selectedUnitShieldYellowPixels: clickAndRegRes.selectedUnitShieldYellowPixels,
      ewActionButtonsRenderedCount: rearLockRes.ewActionButtonsRenderedCount,
      squadCamRosterCardCount1080: layoutSq1080.cardCount,
      squadCamRosterCardCount720: layoutSq720.cardCount,
      totalMobilePlayerUnits: clickAndRegRes.totalMobileUnits,
      rosterHorizontalScrollPx: Math.max(layoutSq1080.rosterScrollPx, layoutSq720.rosterScrollPx, layoutOvZoom1080.rosterScrollPx, layoutOvZoom720.rosterScrollPx),
      clippedRosterCards: Math.max(layoutSq1080.clippedCards, layoutSq720.clippedCards, layoutOvZoom1080.clippedCards, layoutOvZoom720.clippedCards),
      hudOverlapCount1080: layoutSq1080.hudOverlaps + layoutOvZoom1080.hudOverlaps,
      hudOverlapCount720: layoutSq720.hudOverlaps + layoutOvZoom720.hudOverlaps,
      edgeThreatHudOverlapCount: layoutSq1080.edgeThreatOverlaps + layoutSq720.edgeThreatOverlaps + layoutOvZoom1080.edgeThreatOverlaps + layoutOvZoom720.edgeThreatOverlaps,
      idleHudDomWrites: clickAndRegRes.idleHudDomWrites,
      meanFrameMs: clickAndRegRes.meanFrameMs,
      p95FrameMs: clickAndRegRes.p95FrameMs,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length,
      webglContextLost,
      cdnRequestsCount: cdnRequests.length
    };

    const m = report.metrics;
    report.assertions = {
      infYawUnblocked: m.yawSnapBackOrBlockCount === 0 && m.maxYawTrackingErrorDeg <= 8.0,
      infHeightCorridor: m.infantryCorridorCamHeightMinMaxM[0] >= 1.55 && m.infantryCorridorCamHeightMinMaxM[1] <= 2.60,
      infSmooth360: m.maxStepEyeJumpOnContinuous360M <= 0.65 && m.maxHeightDeltaOn360RotateM <= 0.45,
      infRearCutFrontIntact: m.rearWallNearClipOcclusionRatio === 0 && m.frontTargetBldgIntact === true,
      tankYawUnblocked: m.tankYawSnapBackOrBlockCount === 0 && m.tankMaxYawTrackingErrorDeg <= 8.0,
      tankHeightCorridor: m.tankCorridorCamHeightMinMaxM[0] >= 2.10 && m.tankCorridorCamHeightMinMaxM[1] <= 2.95,
      tankSmooth360: m.tankMaxStepEyeJumpOnContinuous360M <= 0.65 && m.tankMaxHeightDeltaOn360RotateM <= 0.45,
      tankAimClearAndRearCut: m.tankOwnTurretBlocksCenterAim === false && m.tankRearWallNearClipOcclusionRatio === 0,
      wheelDecoupledAndDeepZoom: m.wheelTriggersSquadCamSwitch === false && m.overviewMinZoomDistM <= 9.5,
      immersionPillAndRearLock:
        m.immersionPillVisibleInUrbanZone === true &&
        m.immersionPillTogglesSquadCam === true &&
        m.rearRosterClickExitsSquadCamToOverview === true &&
        m.rearSupportSquadCamAllowed === false,
      eastWestBackdropSealed: m.eastWestOverviewVoidPixels === 0,
      ewPerimeterAndClicksClean:
        m.boundaryObstacleSwallowedInPerimCount === 0 &&
        m.nonMoveTileCircularReticleCount === 0 &&
        m.tutorialFallbackToastsOnBakhmutCount === 0 &&
        m.friendlyUnitClickSelectsWithoutError === true,
      regressionsLocked:
        m.enemyBoxedInWhitePerimEdges === 0 &&
        m.selectedUnitShieldYellowPixels === 0 &&
        m.ewActionButtonsRenderedCount === 0 &&
        m.squadCamRosterCardCount1080 === m.totalMobilePlayerUnits &&
        m.squadCamRosterCardCount720 === m.totalMobilePlayerUnits &&
        m.rosterHorizontalScrollPx === 0 &&
        m.clippedRosterCards === 0 &&
        m.hudOverlapCount1080 === 0 &&
        m.hudOverlapCount720 === 0 &&
        m.edgeThreatHudOverlapCount === 0 &&
        m.idleHudDomWrites === 0 &&
        m.meanFrameMs <= 20.0 &&
        m.p95FrameMs <= 33.4 &&
        m.consoleErrorsCount === 0 &&
        m.pageErrorsCount === 0 &&
        m.webglContextLost === 0 &&
        m.cdnRequestsCount === 0
    };

    report.ok = Object.values(report.assertions).every(Boolean);
    if (!report.ok) {
      report.debug = {
        infCorridorRes,
        tankCorridorRes,
        deepZoomMetrics,
        rearLockRes,
        backdropRes,
        scene3Res,
        layoutSq1080,
        layoutSq720,
        layoutOvZoom1080,
        layoutOvZoom720,
        consoleErrors,
        pageErrors,
        cdnRequests
      };
    }
  } finally {
    await browser.close();
  }

  const reportPath = path.join(OUT_DIR, 'audit_218b_report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) {
    process.exitCode = 1;
  }
}

runAudit().catch((err) => {
  console.error('[audit_218b] FATAL:', err);
  process.exit(1);
});
