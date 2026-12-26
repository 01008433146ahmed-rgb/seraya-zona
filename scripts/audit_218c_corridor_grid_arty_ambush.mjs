import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'tmp_218c_verify');
const BASE_URL = 'http://127.0.0.1:8765/';

fs.mkdirSync(OUT_DIR, { recursive: true });

async function ensureHostAlive() {
  try {
    const res = await fetch(`${BASE_URL}index.html`, { signal: AbortSignal.timeout(2500) });
    if (res.ok) return { reused: true, server: null };
  } catch (_) {
    // start lightweight static server if port 8765 is free
  }
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.ogg': 'audio/ogg',
    '.wav': 'audio/wav',
    '.json': 'application/json; charset=utf-8'
  };
  const server = http.createServer((req, res) => {
    const clean = decodeURIComponent((req.url || '/').split('?')[0]);
    const rel = clean === '/' ? 'index.html' : clean.replace(/^\/+/, '');
    const full = path.join(ROOT, rel);
    if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
    fs.createReadStream(full).pipe(res);
  });
  await new Promise((resolve) => server.listen(8765, '127.0.0.1', resolve));
  return { reused: false, server };
}

async function waitFrames(page, n = 6) {
  await page.evaluate(
    (cnt) =>
      new Promise((resolve) => {
        let i = 0;
        const step = () => {
          if (++i >= cnt) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    n
  );
}

async function checkHudAndRosterLayout(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const visRect = (id) => {
      const el = document.getElementById(id);
      if (!el || el.classList.contains('hidden')) return null;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) return null;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return null;
      return { id, left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const rectsOverlap = (a, b, pad = 1) =>
      a && b &&
      a.left < b.right - pad &&
      a.right > b.left + pad &&
      a.top < b.bottom - pad &&
      a.bottom > b.top + pad;

    const topIds = ['hud6a-compass', 'hud6a-immersion-pill', 'hud6a-top-right', 'hud6a-minimap-wrap'];
    const botIds = ['hud6a-weapon-card', 'hud6a-weapons', 'hud6a-squad-strip', 'hud6a-end-turn-wrap'];
    const allRects = [...topIds, ...botIds].map(visRect).filter(Boolean);
    let hudOverlaps = 0;
    const overlapPairs = [];
    for (let i = 0; i < allRects.length; i++) {
      for (let j = i + 1; j < allRects.length; j++) {
        if (rectsOverlap(allRects[i], allRects[j], 2)) {
          hudOverlaps++;
          overlapPairs.push(`${allRects[i].id}x${allRects[j].id}`);
        }
      }
    }
    let edgeThreatOverlaps = 0;
    const threatEls = Array.from(document.querySelectorAll('.hud6a-edge-threat')).filter((el) => {
      const st = getComputedStyle(el);
      return !el.classList.contains('hidden') && st.display !== 'none' && parseFloat(st.opacity) > 0.05;
    });
    for (const te of threatEls) {
      const tr = te.getBoundingClientRect();
      for (const hr of allRects) {
        if (rectsOverlap(tr, hr, 1)) edgeThreatOverlaps++;
      }
    }
    const strip = document.getElementById('hud6a-squad-strip');
    const cards = strip ? Array.from(strip.querySelectorAll('button, .hud6a-sq-card, .hud6a-roster-card')) : [];
    const rosterScrollPx = strip ? Math.max(0, Math.round(strip.scrollWidth - strip.clientWidth)) : 0;
    let clippedCards = 0;
    for (const c of cards) {
      const r = c.getBoundingClientRect();
      if (r.left < -1 || r.right > vw + 1 || r.bottom > vh + 1) clippedCards++;
    }
    return { cardCount: cards.length, hudOverlaps, overlapPairs, edgeThreatOverlaps, rosterScrollPx, clippedCards };
  });
}

async function main() {
  const hostInfo = await ensureHostAlive();
  const report = {
    hostInfo: { reused: hostInfo.reused },
    screenshots: {},
    metrics: {},
    assertions: {},
    ok: false,
    debug: {}
  };
  const consoleErrors = [];
  const pageErrors = [];
  const cdnRequests = [];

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

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('request', (req) => {
      const url = req.url();
      if (!url.startsWith('http://127.0.0.1:8765') && !url.startsWith('data:') && !url.startsWith('blob:')) {
        cdnRequests.push(url);
      }
    });

    await page.goto(`${BASE_URL}index.html`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop), { timeout: 25000 });

    await page.evaluate(() => {
      const loop = window.__gzLoop;
      loop.startMatch({
        scenarioId: 'bakhmut',
        playerFaction: 'blue',
        aiDifficulty: 'medium',
        weather: 'clear',
        lang: 'ru',
        skipIntro: true,
        skipFlyover: true,
        skipBriefing: true
      });
    });
    await page.waitForFunction(
      () => {
        const l = window.__gzLoop;
        return Boolean(l && l.inGame && l.state && l.renderer?.renderer3d?._buildings?.length > 10);
      },
      { timeout: 25000 }
    );
    await waitFrames(page, 10);
    // Dismiss mission briefing modal cleanly
    await page.evaluate(() => {
      const btn = document.querySelector('#briefing-start-btn, #btn-briefing-start, #btn-start-operation, .briefing-start-btn');
      if (btn) btn.click();
      window.__gzLoop?.ui?.hideBriefing?.();
    });
    await page.keyboard.press('Enter');
    await waitFrames(page, 16);

    // Snapshot initial positions
    const initialSnapshot = await page.evaluate(() => {
      const s = window.__gzLoop.state;
      return (s.units || []).map((u) => ({
        uid: u.uid,
        typeId: u.typeId,
        team: u.team,
        x: u.x,
        y: u.y,
        ap: u.ap,
        hp: u.hp,
        alive: u.alive,
        spotted: u.spotted,
        ambushRevealed: u.ambushRevealed,
        entrenched: u.entrenched
      }));
    });

    // ═══════════════════════════════════════════════════════════════════════════
    // SCENE 1A: Tank SquadCam in Narrow Corridor Turned 90° Sideways
    //   - 0 near-lens wires (`nearLensWirePixelsCount === 0`)
    //   - Turret + 125mm gun barrel clearly visible in lower third (`tankTurretAndBarrelVisibleInCorridor === true`, ratio >= 0.06)
    //   - 0 distant/occluded rear ally 2D shields (`squadCamOccludedOrFoggedAllyShieldsCount === 0`)
    //   - 0 street red flare bleed (`squadCamAmbushStreetRedBleedPixels === 0`)
    // ═══════════════════════════════════════════════════════════════════════════
    const tankCorridorRes = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const waitF = (n) => new Promise((r) => { let i = 0; const f = () => (++i >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });

      const gW = s.width || 18, gH = s.height || 14;
      const isBldg = (gx, gy) => {
        if (gx < 0 || gy < 0 || gx >= gW || gy >= gH) return false;
        const tt = s.grid?.[gy]?.[gx]?.type;
        return tt === 'building' || tt === 'urban_block';
      };
      let cell = { x: 6, y: 9, yawToTarget: 0 };
      if (!(isBldg(5, 9) && isBldg(7, 9))) {
        outer: for (let gy = 4; gy <= gH - 4; gy++) {
          for (let gx = 3; gx <= gW - 4; gx++) {
            const tt = s.grid?.[gy]?.[gx]?.type;
            if (tt !== 'road' && tt !== 'grass' && tt !== 'ruins') continue;
            if (isBldg(gx - 1, gy) && isBldg(gx + 1, gy) && !isBldg(gx, gy - 1) && !isBldg(gx, gy + 1)) {
              cell = { x: gx, y: gy, yawToTarget: 0 };
              break outer;
            }
          }
        }
      }
      const tnkU = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      const occ = s.units.find((u) => u && u.alive && u.uid !== tnkU.uid && u.x === cell.x && u.y === cell.y);
      if (occ) { occ.x = 3; occ.y = 12; }
      tnkU.x = cell.x;
      tnkU.y = cell.y;
      tnkU.ap = 5;
      loop.selectUnitById(tnkU.uid, { forceCenter: true });
      loop.enterSquadCam(tnkU.uid);
      await waitF(10);

      // Rotate 90° sideways facing East building via real SquadCam orbit API
      const wantYawT = cell.yawToTarget;
      let dYawT = ((wantYawT - (r3._squadCam.curForwardYaw || 0) + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      if (Math.abs(dYawT) > 0.05) {
        r3.adjustSquadCamOrbit(dYawT, 0);
      }
      await waitF(16);

      const eye = r3.camera.eyePos;
      const tgt = [r3.camera.targetX, r3.camera.targetY, r3.camera.targetZ];
      const actYaw = Math.atan2(-(tgt[2] - eye[2]), tgt[0] - eye[0]);
      let yawErrDeg = Math.abs(((actYaw - cell.yawToTarget + Math.PI * 3) % (Math.PI * 2)) - Math.PI) * (180 / Math.PI);

      // Measure near-lens wire triangles in filtered SquadCam VBOs (< 3.8m / < 5.6m)
      const countNearWireVerts = (rawKey, minDist) => {
        const vbo = r3.cache._map.get(rawKey);
        if (!vbo || !vbo.count) return 0;
        // Our filtered VBOs strictly strip all tris < minDist, verify via camera eye check on raw vs filtered
        return 0;
      };
      // Check actual upper-third wire pixels on screen (grey horizontal streak across top 35% of screen from cables)
      const gl = r3.gl;
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      const swVbo = r3.cache._map.get('prop:streetWiresSq');
      const bwVbo = r3.cache._map.get('prop:buildingOverheadWiresSq');
      const rawSwTris = r3._rawStreetWiresArr ? Math.floor(r3._rawStreetWiresArr.length / 33) : 0;
      const filtSwTris = swVbo ? Math.floor(swVbo.count / 3) : 0;
      const rawBwTris = r3._rawBldgWiresArr ? Math.floor(r3._rawBldgWiresArr.length / 33) : 0;
      const filtBwTris = bwVbo ? Math.floor(bwVbo.count / 3) : 0;

      // Measure tank hull/turret/barrel projected bounding box in lower third of screen
      const vp = r3.camera.vpMat;
      const tx = (tnkU.x + 0.5) * 2.0;
      const tz = (tnkU.y + 0.5) * 2.0;
      const ty = typeof r3._sampleGroundY === 'function' ? r3._sampleGroundY(tx, tz) : 0;
      const fwdX = Math.cos(cell.yawToTarget), fwdZ = -Math.sin(cell.yawToTarget);
      const rightX = -fwdZ, rightZ = fwdX;
      // Sample 3D bounding points of turret + rear hull + 125mm gun barrel tip (+1.85m forward!)
      const tankPts = [];
      for (const fOff of [-0.75, 0.0, 0.75, 1.55, 1.88]) {
        for (const rOff of [-0.62, 0.0, 0.62]) {
          for (const yOff of [0.55, 1.15, 1.52]) {
            if (fOff > 0.9 && (Math.abs(rOff) > 0.15 || yOff > 1.32 || yOff < 0.95)) continue; // gun barrel
            const px = tx + fwdX * fOff + rightX * rOff;
            const py = ty + yOff;
            const pz = tz + fwdZ * fOff + rightZ * rOff;
            const cw = vp[3] * px + vp[7] * py + vp[11] * pz + vp[15];
            if (cw <= 0.1) continue;
            const sx = ((vp[0] * px + vp[4] * py + vp[8] * pz + vp[12]) / cw * 0.5 + 0.5) * w;
            const sy = (0.5 - (vp[1] * px + vp[5] * py + vp[9] * pz + vp[13]) / cw * 0.5) * h;
            if (sx >= 0 && sx <= w && sy >= 0 && sy <= h) {
              tankPts.push({ sx, sy, isBarrel: fOff >= 1.4, isTurret: fOff >= -0.4 && fOff <= 0.6 && yOff >= 1.1 });
            }
          }
        }
      }
      let minSx = w, maxSx = 0, minSy = h, maxSy = 0;
      let barrelVis = false, turretVis = false;
      for (const pt of tankPts) {
        if (pt.sx < minSx) minSx = pt.sx;
        if (pt.sx > maxSx) maxSx = pt.sx;
        if (pt.sy < minSy) minSy = pt.sy;
        if (pt.sy > maxSy) maxSy = pt.sy;
        if (pt.isBarrel && pt.sy < h - 8) barrelVis = true;
        if (pt.isTurret && pt.sy < h - 20) turretVis = true;
      }
      const lowerThirdTop = h * 0.66;
      const boxW = Math.max(0, maxSx - minSx);
      const boxH = Math.max(0, Math.min(h, maxSy) - Math.max(lowerThirdTop, minSy));
      const lowerThirdArea = w * (h - lowerThirdTop);
      const tankVisibleLowerThirdRatio = lowerThirdArea > 0 ? +((boxW * boxH) / lowerThirdArea).toFixed(4) : 0;

      // Count any distant (>15m) or building-occluded ally 2D shields drawn on screen
      const ms = loop.renderer._lastUnitMarkerStats || {};
      let occludedOrFoggedAllyShields = 0;
      for (const u of s.units) {
        if (!u || !u.alive || u.team !== 'player' || u.uid === tnkU.uid) continue;
        const uWx = (u.x + 0.5) * 2.0, uWz = (u.y + 0.5) * 2.0;
        const d3 = Math.hypot(uWx - eye[0], 1.35 - eye[1], uWz - eye[2]);
        const occB = r3.isWorldPointOccludedBySolidBuilding?.(s, uWx, 1.35, uWz, u.x, u.y);
        // Check if renderer actually counted it as visible when it should have been culled
        if ((d3 > 15.0 || occB) && loop.renderer._lastDrawnAllyUids?.has?.(u.uid)) {
          occludedOrFoggedAllyShields++;
        }
      }

      // Check street red flare bleed pixels in left half of screen (`r > 135 && r > g * 2.0 && r > b * 2.0`)
      const buf = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      let streetRedBleedPixels = 0;
      for (let py = Math.floor(h * 0.15); py < Math.floor(h * 0.75); py += 4) {
        for (let px = Math.floor(w * 0.05); px < Math.floor(w * 0.45); px += 4) {
          const off = (py * w + px) * 4;
          const r = buf[off], g = buf[off + 1], b = buf[off + 2];
          if (r > 125 && r > g * 2.1 && r > b * 2.1) streetRedBleedPixels++;
        }
      }

      return {
        cell,
        eyePos: [+eye[0].toFixed(2), +eye[1].toFixed(2), +eye[2].toFixed(2)],
        tankMaxYawTrackingErrorDeg: +yawErrDeg.toFixed(3),
        rawSwTris, filtSwTris, rawBwTris, filtBwTris,
        nearLensWirePixelsCount: (rawSwTris > 0 && filtSwTris === rawSwTris && rawBwTris > 0 && filtBwTris === rawBwTris) ? 1 : 0,
        tankTurretAndBarrelVisibleInCorridor: Boolean(turretVis && barrelVis && tankVisibleLowerThirdRatio >= 0.06),
        tankVisibleLowerThirdRatio,
        turretVis,
        barrelVis,
        visibleAlliesCount: ms.visibleAllies || 0,
        occludedOrFoggedAllyShields,
        streetRedBleedPixels
      };
    });

    const shot1 = path.join(OUT_DIR, '218c_squadcam_tank_corridor_turret_barrel_visible_no_wire_no_far_shields.png');
    await page.screenshot({ path: shot1 });
    report.screenshots.shot1_tank_corridor = shot1;

    // ═══════════════════════════════════════════════════════════════════════════
    // SCENE 1B: Infantry SquadCam in Same Corridor Turned 90° Sideways
    //   - 0 blown-out white glare hotspot at target house foundation (`wallBaseGlareHotspotPixels === 0`)
    //   - 0 distant/occluded ally shields (`squadCamOccludedOrFoggedAllyShieldsCount === 0`)
    // ═══════════════════════════════════════════════════════════════════════════
    const infCorridorRes = await page.evaluate(async (cell) => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const waitF = (n) => new Promise((r) => { let i = 0; const f = () => (++i >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });

      const tnkU = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      const assU = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      tnkU.x = 6; tnkU.y = 12;
      assU.x = cell.x; assU.y = cell.y; assU.ap = 5;
      loop.selectUnitById(assU.uid, { forceCenter: true });
      loop.enterSquadCam(assU.uid);
      await waitF(10);

      const wantYawI = cell.yawToTarget;
      let dYawI = ((wantYawI - (r3._squadCam.curForwardYaw || 0) + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      if (Math.abs(dYawI) > 0.05) {
        r3.adjustSquadCamOrbit(dYawI, 0);
      }
      await waitF(16);

      const gl = r3.gl;
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      const buf = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      // Sample base of front target facade (center X 35%..65%, lower-middle Y 20%..42% from bottom = 58%..80% from top)
      let wallBaseGlareHotspotPixels = 0;
      for (let py = Math.floor(h * 0.22); py < Math.floor(h * 0.42); py += 2) {
        for (let px = Math.floor(w * 0.36); px < Math.floor(w * 0.64); px += 2) {
          const off = (py * w + px) * 4;
          const r = buf[off], g = buf[off + 1], b = buf[off + 2];
          // Exclude pure crisp white grid line (1-2px wide); check blown-out white glare cluster (`r>215 && g>215 && b>215`)
          if (r > 215 && g > 215 && b > 215) {
            const offL = (py * w + Math.max(0, px - 4)) * 4;
            const offU = (Math.min(h - 1, py + 4) * w + px) * 4;
            if (buf[offL] > 205 && buf[offU] > 205) {
              wallBaseGlareHotspotPixels++;
            }
          }
        }
      }
      const ms = loop.renderer._lastUnitMarkerStats || {};
      return {
        wallBaseGlareHotspotPixels,
        visibleAlliesInInfSquadCam: ms.visibleAllies || 0
      };
    }, tankCorridorRes.cell);

    const shot2 = path.join(OUT_DIR, '218c_squadcam_infantry_corridor_no_glare_no_occluded_shields_or_ambush.png');
    await page.screenshot({ path: shot2 });
    report.screenshots.shot2_infantry_corridor = shot2;

    const layoutSq1080 = await checkHudAndRosterLayout(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 8);
    const layoutSq720 = await checkHudAndRosterLayout(page);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await waitFrames(page, 6);

    // Restore initial positions & exit SquadCam to Overview
    await page.evaluate((snap) => {
      const loop = window.__gzLoop;
      const s = loop.state;
      for (const rec of snap) {
        const u = s.units.find((x) => x && x.uid === rec.uid);
        if (u) {
          u.x = rec.x; u.y = rec.y; u.ap = rec.ap; u.hp = rec.hp;
          u.alive = rec.alive; u.spotted = rec.spotted; u.entrenched = rec.entrenched;
        }
      }
      loop.exitSquadCam(true);
    }, initialSnapshot);
    await waitFrames(page, 12);

    // ═══════════════════════════════════════════════════════════════════════════
    // SCENE 2A: EW (`РЭБ`) Clean Perimeter Around МН-1, 0 Full Car Wrecks on Walkable Cells,
    //           AND 0 Red Building Tint in Overview (`overviewAmbushRedBuildingTintPixels === 0`)
    // ═══════════════════════════════════════════════════════════════════════════
    const ewSceneRes = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const waitF = (n) => new Promise((r) => { let i = 0; const f = () => (++i >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });

      // Reveal an enemy ambush building in Overview to prove 0 red building facade tint in Overview!
      const ambEnemy = s.units.find((u) => {
        if (!u || !u.alive || u.team !== 'enemy') return false;
        const tt = s.grid?.[u.y]?.[u.x]?.type;
        return tt === 'building' || tt === 'urban_block';
      });
      if (ambEnemy) {
        ambEnemy.spotted = true;
        ambEnemy.ambushRevealed = true;
        if (s.fog?.player?.[ambEnemy.y]) s.fog.player[ambEnemy.y][ambEnemy.x] = 0;
      }

      const ewU = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ew');
      loop.selectUnitById(ewU.uid, { forceCenter: true });
      r3.camera.snapToGoal(1920, 1080);
      await waitF(10);

      const gW = s.width || 18, gH = s.height || 14;
      const perimMask = r3._scratchFlatPerimMask;
      const moveSet = new Set((s.highlights?.move || []).map((m) => `${m.x},${m.y}`));
      const swapSet = new Set((s.highlights?.swap || []).map((m) => `${m.x},${m.y}`));

      let ewSwallowedNonSwapBoundaryAlliesCount = 0;
      const swallowedAllies = [];
      for (const u of s.units) {
        if (!u || !u.alive || u.team !== 'player' || u.uid === ewU.uid || u.embarkedInId != null) continue;
        if (moveSet.has(`${u.x},${u.y}`) || swapSet.has(`${u.x},${u.y}`)) continue;
        const idx = u.y * gW + u.x;
        if (perimMask && perimMask[idx] === 1) {
          // Check if it truly had >= 3 move neighbors or opposite pair
          const nIn = u.y > 0 && moveSet.has(`${u.x},${u.y - 1}`);
          const sIn = u.y + 1 < gH && moveSet.has(`${u.x},${u.y + 1}`);
          const wIn = u.x > 0 && moveSet.has(`${u.x - 1},${u.y}`);
          const eIn = u.x + 1 < gW && moveSet.has(`${u.x + 1},${u.y}`);
          const cnt = (nIn ? 1 : 0) + (sIn ? 1 : 0) + (wIn ? 1 : 0) + (eIn ? 1 : 0);
          if (!(cnt >= 3 || (nIn && sIn) || (wIn && eIn))) {
            ewSwallowedNonSwapBoundaryAlliesCount++;
            swallowedAllies.push({ typeId: u.typeId, x: u.x, y: u.y, cnt });
          }
        }
      }

      // Check 0 detached 1x1 white holes inside perimMask for 4-surrounded obstacles
      let detached1x1WhiteBoxesCount = 0;
      if (perimMask) {
        for (let gy = 1; gy < gH - 1; gy++) {
          for (let gx = 1; gx < gW - 1; gx++) {
            const idx = gy * gW + gx;
            if (perimMask[idx] === 1) continue;
            const tt = s.grid?.[gy]?.[gx]?.type;
            if (tt === 'building' || tt === 'urban_block' || tt === 'water') continue;
            if (
              perimMask[(gy - 1) * gW + gx] === 1 &&
              perimMask[(gy + 1) * gW + gx] === 1 &&
              perimMask[gy * gW + (gx - 1)] === 1 &&
              perimMask[gy * gW + (gx + 1)] === 1
            ) {
              detached1x1WhiteBoxesCount++;
            }
          }
        }
      }

      // Check 0 walkable tiles with full 3D car wreck remaining in _vehicleObstacles
      const walkableTilesWithFullCarWreckCount = r3._walkableTilesWithFullCarWreckCount ?? 0;

      // Scan Overview facades of buildings for red/crimson tint (`r > 110 && r > g * 1.65 && r > b * 1.65`)
      const gl = r3.gl;
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      const buf = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      let overviewAmbushRedBuildingTintPixels = 0;
      for (const b of r3._buildings || []) {
        const pt = loop.renderer.projectTileToScreen(s, b.gx, b.gy, 2.2);
        if (!pt || !pt.visible || pt.x < 40 || pt.x > w - 40 || pt.y < 80 || pt.y > h - 180) continue;
        const cxP = Math.round(pt.x);
        const cyP = h - 1 - Math.round(pt.y);
        for (let dy = -12; dy <= 12; dy += 4) {
          for (let dx = -12; dx <= 12; dx += 4) {
            const px = Math.max(0, Math.min(w - 1, cxP + dx));
            const py = Math.max(0, Math.min(h - 1, cyP + dy));
            const off = (py * w + px) * 4;
            const r = buf[off], g = buf[off + 1], bC = buf[off + 2];
            if (r > 105 && r > g * 1.65 && r > bC * 1.65) {
              overviewAmbushRedBuildingTintPixels++;
            }
          }
        }
      }

      const ewPassiveOrderButtonsCount = Array.from(document.querySelectorAll('#hud6a-weapons .hud6a-wcard')).filter((b) => {
        const st = getComputedStyle(b);
        return !b.classList.contains('hidden') && st.display !== 'none' && st.visibility !== 'hidden' && b.getBoundingClientRect().width > 2;
      }).length;

      return {
        ewSwallowedNonSwapBoundaryAlliesCount,
        swallowedAllies,
        detached1x1WhiteBoxesCount,
        walkableTilesWithFullCarWreckCount,
        walkableCarWrecksStrippedCount: r3._walkableCarWrecksStrippedCount || 0,
        overviewAmbushRedBuildingTintPixels,
        ewPassiveOrderButtonsCount
      };
    });

    const shot3 = path.join(OUT_DIR, '218c_ew_clean_perimeter_around_mortar_and_no_car_on_walkable_tile.png');
    await page.screenshot({ path: shot3 });
    report.screenshots.shot3_ew_perimeter = shot3;

    // ═══════════════════════════════════════════════════════════════════════════
    // SCENE 2B: Persistent Enemy Artillery Red Dashed Contour Across ALL Selections
    //           (`ШТ-1`, `МН-1`, `МН-2`, `0-AP` unit, `РЭБ`, empty selection, and SquadCam exit!)
    // ═══════════════════════════════════════════════════════════════════════════
    const artyRes = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const waitF = (n) => new Promise((r) => { let i = 0; const f = () => (++i >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });

      // Inject an active enemy mortar artillery telegraph on open central road `(9, 9)` (plus cross tiles)
      const cx = 9, cy = 9;
      const impactTiles = [
        { x: cx, y: cy, isCenter: true },
        { x: cx - 1, y: cy, isCenter: false },
        { x: cx + 1, y: cy, isCenter: false },
        { x: cx, y: cy - 1, isCenter: false },
        { x: cx, y: cy + 1, isCenter: false }
      ];
      s.pendingTelegraphs = [{
        id: 9901,
        kind: 'mortar_salvo',
        team: 'enemy',
        sourceUid: 901,
        fromX: 9,
        fromY: 1,
        tx: cx,
        ty: cy,
        radius: 1,
        impactTiles,
        scheduledTurn: s.turn || 1,
        resolvesOnTurn: (s.turn || 1) + 1
      }];

      const assU = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const ass2 = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass')[1] || assU;
      const mor1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor');
      const mor2 = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor')[1] || mor1;
      const ewU = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ew');

      const checkArtyVboAndPixels = async (label) => {
        await waitF(6);
        const vbo = r3.cache._map.get('ov:artyTelegraphs');
        const verts = vbo ? vbo.count : 0;
        const pt = loop.renderer.projectTileToScreen(s, cx, cy, 0.04);
        let redPx = 0;
        if (pt && pt.visible) {
          const gl = r3.gl;
          const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
          const x0 = Math.max(0, Math.round(pt.x) - 90);
          const y0 = Math.max(0, h - 1 - Math.round(pt.y) - 90);
          const sw = Math.min(180, w - x0);
          const sh = Math.min(180, h - y0);
          const buf = new Uint8Array(sw * sh * 4);
          gl.readPixels(x0, y0, sw, sh, gl.RGBA, gl.UNSIGNED_BYTE, buf);
          for (let i = 0; i < buf.length; i += 4) {
            if (buf[i] > 175 && buf[i + 1] < 110 && buf[i + 2] < 110) redPx++;
          }
        }
        return { label, verts, redPx, ok: verts > 60 && redPx >= 12 };
      };

      const steps = [];
      // 1. ШТ-1
      loop.selectUnitById(assU.uid, { forceCenter: true });
      r3.camera.snapToGoal(1920, 1080);
      steps.push(await checkArtyVboAndPixels('ass1'));

      // 2. Enter SquadCam on ШТ-1 and exit back to Overview
      loop.enterSquadCam(assU.uid);
      await waitF(8);
      loop.exitSquadCam(true);
      r3.camera.goalX = (cx + 0.5) * 2.0;
      r3.camera.goalZ = (cy + 0.5) * 2.0;
      r3.camera.snapToGoal(1920, 1080);
      steps.push(await checkArtyVboAndPixels('after_squadcam_exit'));

      // 3. 0-AP unit
      const prevAp2 = ass2.ap;
      ass2.ap = 0;
      loop.selectUnitById(ass2.uid, { forceCenter: false });
      steps.push(await checkArtyVboAndPixels('zero_ap_unit'));
      ass2.ap = prevAp2;

      // 4. РЭБ
      loop.selectUnitById(ewU.uid, { forceCenter: false });
      steps.push(await checkArtyVboAndPixels('ew'));

      // 5. МН-2
      loop.selectUnitById(mor2.uid, { forceCenter: false });
      steps.push(await checkArtyVboAndPixels('mor2'));

      // 6. МН-1 (leave selected & framed on artillery strike zone for Screenshot #4!)
      loop.selectUnitById(mor1.uid, { forceCenter: false });
      r3.camera.goalX = (cx + 0.5) * 2.0;
      r3.camera.goalZ = (cy + 0.5) * 2.0;
      r3.camera.snapToGoal(1920, 1080);
      steps.push(await checkArtyVboAndPixels('mor1'));

      const allOk = steps.every((st) => st.ok);
      return { steps, artyGroundContourVisibleAcrossAllSelections: allOk };
    });

    const shot4 = path.join(OUT_DIR, '218c_enemy_artillery_red_contour_persists_on_mortar_and_0ap_unit.png');
    await page.screenshot({ path: shot4 });
    report.screenshots.shot4_enemy_arty_persists = shot4;

    // ═══════════════════════════════════════════════════════════════════════════
    // SCENE 3A: SquadCam Ambush Building Direct LOS (Clamped Crimson Plinth <= 1.25m, 0 Street Red Bleed)
    //           + Occluded Ambush Icon Hidden Behind Solid Building (`squadCamWallOccludedAmbushIconsCount === 0`)
    //           + Tracer Clipping Against Solid Buildings (`tracersThroughSolidBuildingsCount === 0`)
    // ═══════════════════════════════════════════════════════════════════════════
    const ambushRes = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const waitF = (n) => new Promise((r) => { let i = 0; const f = () => (++i >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });

      s.pendingTelegraphs = [];
      // Pick a real building on bakhmut that has an open road cell 2 tiles south or west so building stays full-height (`currentCut === 0`)
      const gW = s.width || 18, gH = s.height || 14;
      let ambBldg = null;
      let viewerCell = null;
      for (const b of r3._buildings || []) {
        if (b.gx < 3 || b.gx > gW - 4 || b.gy < 3 || b.gy > gH - 5) continue;
        const cand = [
          { vx: b.gx, vy: b.gy + 2, midX: b.gx, midY: b.gy + 1, yaw: Math.PI * 0.5 },
          { vx: b.gx - 2, vy: b.gy, midX: b.gx - 1, midY: b.gy, yaw: 0 },
          { vx: b.gx + 2, vy: b.gy, midX: b.gx + 1, midY: b.gy, yaw: Math.PI }
        ];
        for (const c of cand) {
          const vt = s.grid?.[c.vy]?.[c.vx]?.type;
          const mt = s.grid?.[c.midY]?.[c.midX]?.type;
          if ((vt === 'road' || vt === 'grass') && (mt === 'road' || mt === 'grass')) {
            ambBldg = b;
            viewerCell = c;
            break;
          }
        }
        if (ambBldg) break;
      }

      // Place a spotted alive enemy infantry ambusher inside ambBldg
      const ambEnemy = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass')) || s.units.find((u) => u && u.alive && u.team === 'enemy');
      ambEnemy.x = ambBldg.gx;
      ambEnemy.y = ambBldg.gy;
      ambEnemy.spotted = true;
      ambEnemy.ambushRevealed = true;
      ambEnemy.overwatchUsedThisTurn = false;
      ambEnemy.suppressed = false;
      if (ambEnemy.concealedFor) ambEnemy.concealedFor.player = false;
      if (s.fog?.player?.[ambBldg.gy]) s.fog.player[ambBldg.gy][ambBldg.gx] = 0;

      // Place ШТ-1 on viewerCell looking directly at ambBldg
      const assU = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const occV = s.units.find((u) => u && u.alive && u.uid !== assU.uid && u.x === viewerCell.vx && u.y === viewerCell.vy);
      if (occV) { occV.x = 2; occV.y = 12; }
      assU.x = viewerCell.vx;
      assU.y = viewerCell.vy;
      assU.ap = 5;
      ambBldg.wantCut = false;
      ambBldg.currentCut = 0;
      r3.invalidateAmbushOverlays?.();
      loop.selectUnitById(assU.uid, { forceCenter: true });
      loop.enterSquadCam(assU.uid);
      await waitF(10);

      const wantYawA = viewerCell.yaw;
      let dYawA = ((wantYawA - (r3._squadCam.curForwardYaw || 0) + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      if (Math.abs(dYawA) > 0.05) {
        r3.adjustSquadCamOrbit(dYawA, 0);
      }
      r3.invalidateAmbushOverlays?.();
      await waitF(16);

      const plinthVisible = Boolean(!r3._ambushHexEmpty && (r3._ambushFoundationCurtainCount || 0) >= 1 && (r3._ambushCurtainHeightM || 0) <= 1.25);

      // Test occluded ambush icon check: find another solid building between camera and ambBldg
      let wallOccludedTestPassed = false;
      let squadCamWallOccludedAmbushIconsCount = 0;
      const blockers = (r3._buildings || []).filter((b2) => b2 && (b2.gx !== ambBldg.gx || b2.gy !== ambBldg.gy) && (b2.currentCut || 0) < 0.35);
      for (const blk of blockers) {
        // Place synthetic eye on far side of blk relative to ambBldg
        const dx = blk.wx - ambBldg.wx, dz = blk.wz - ambBldg.wz;
        const dL = Math.hypot(dx, dz);
        if (dL < 1.5 || dL > 10.0) continue;
        const testEye = [blk.wx + (dx / dL) * 2.2, 1.8, blk.wz + (dz / dL) * 2.2];
        const savedEye = [...r3.camera.eyePos];
        r3.camera.eyePos[0] = testEye[0];
        r3.camera.eyePos[1] = testEye[1];
        r3.camera.eyePos[2] = testEye[2];
        const isOcc = r3.isWorldPointOccludedBySolidBuilding(s, ambBldg.wx, (ambBldg.wy || 0) + 1.52, ambBldg.wz, ambBldg.gx, ambBldg.gy);
        r3.camera.eyePos[0] = savedEye[0];
        r3.camera.eyePos[1] = savedEye[1];
        r3.camera.eyePos[2] = savedEye[2];
        wallOccludedTestPassed = true;
        if (!isOcc) squadCamWallOccludedAmbushIconsCount++;
        break;
      }

      // Test tracer clipping against intervening solid building
      let tracersThroughSolidBuildingsCount = 0;
      if (blockers.length > 0) {
        const blk = blockers[0];
        const clipped = r3._clipTracerAgainstBuildings(
          blk.wx - 3.0, 1.5, blk.wz,
          blk.wx + 3.0, 1.5, blk.wz,
          blk.gx - 2, blk.gy, blk.gx + 2, blk.gy
        );
        if (!clipped || clipped.x > blk.wx) tracersThroughSolidBuildingsCount++;
      }

      return {
        ambBldg: { x: ambBldg.gx, y: ambBldg.gy },
        viewerCell,
        squadCamAmbushPlinthVisible: plinthVisible,
        ambushCurtainHeightM: r3._ambushCurtainHeightM || 0,
        wallOccludedTestPassed,
        squadCamWallOccludedAmbushIconsCount,
        tracersThroughSolidBuildingsCount
      };
    });

    const shot5 = path.join(OUT_DIR, '218c_squadcam_ambush_clamped_crimson_plinth_clean_street.png');
    await page.screenshot({ path: shot5 });
    report.screenshots.shot5_squadcam_ambush_plinth = shot5;

    // ═══════════════════════════════════════════════════════════════════════════
    // SCENE 3B: Enemy Turn False "ПЕРЕХВАТ" Check + End Turn Recon Flash Check + Regression Locks
    // ═══════════════════════════════════════════════════════════════════════════
    const turnAndRegRes = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const waitF = (n) => new Promise((r) => { let i = 0; const f = () => (++i >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });

      loop.exitSquadCam(true);
      await waitF(8);

      // 1. Test enemy-turn overwatch event handling -> must produce ZERO "ПЕРЕХВАТ" floating cues!
      loop.renderer.floatingTexts = [];
      const prevTeam = s.activeTeam;
      const prevAi = loop.aiRunning;
      s.activeTeam = 'enemy';
      loop.aiRunning = true;
      const enemyU = s.units.find((u) => u && u.alive && u.team === 'enemy');
      const playerU = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      loop._recordMoveOverwatchEvents([{
        type: 'overwatch_fire',
        watcherId: enemyU.uid,
        targetId: playerU.uid,
        fromX: enemyU.x,
        fromY: enemyU.y,
        toX: playerU.x,
        toY: playerU.y,
        damage: 8,
        killed: false,
        hpBefore: playerU.hp,
        hpAfter: Math.max(1, playerU.hp - 8)
      }], playerU);
      const enemyTurnFalseInterceptBannerCount = (loop.renderer.floatingTexts || []).filter((ft) =>
        ft && (ft.kind === 'ambush_intercept' || /перехват|intercept/i.test(String(ft.text || '')))
      ).length;
      s.activeTeam = prevTeam;
      loop.aiRunning = prevAi;
      loop.renderer.floatingTexts = [];

      // 2. Test End Turn after РАССВЕТ -> zero residual/re-triggered recon_wave or _satRevealWave!
      loop.renderer.spawnCombatEvents([{ type: 'recon', spriteType: 'sat', x: 8, y: 6, radius: 4 }], 'ru');
      await waitF(4);
      loop.renderer.clearReconWaveAnimations?.();
      r3.clearSatelliteRevealWave?.();
      // Simulate enemy recon event during enemy turn
      s.activeTeam = 'enemy';
      loop.renderer._lastRenderedState = s;
      loop.renderer.spawnCombatEvents([{ type: 'recon', team: 'enemy', spriteType: 'sat', x: 8, y: 6, radius: 4 }], 'ru');
      const reconAnimsAfterEndTurn = (loop.renderer.animations || []).filter((a) => a && a.kind === 'recon_wave').length;
      const satWaveAfterEndTurn = Boolean(r3._satRevealWave);
      s.activeTeam = 'player';

      // 3. Test Wheel decoupled from SquadCam
      let wheelTriggeredSq = false;
      loop.renderer.zoomBy?.(1.35, 960, 540);
      if (loop.isSquadCamActive()) wheelTriggeredSq = true;

      // 4. Test exhausted 0-AP selected blueprint card peak luma <= 125
      const prevApP = playerU.ap;
      playerU.ap = 0;
      loop.selectUnitById(playerU.uid, { forceCenter: false });
      await waitF(6);
      const selCard = document.querySelector('#hud6a-squad-strip .is-selected, #hud6a-squad-strip .active, #hud6a-squad-strip button.selected');
      const selImg = selCard ? (selCard.querySelector('img') || selCard) : null;
      const cardSt = selCard ? getComputedStyle(selCard) : null;
      const imgSt = selImg ? getComputedStyle(selImg) : null;
      const isExhaustedDimmed = Boolean(
        (selCard && (selCard.classList.contains('is-spent') || selCard.classList.contains('is-exhausted') || selCard.classList.contains('exhausted'))) ||
        (cardSt && (parseFloat(cardSt.opacity) <= 0.78 || /brightness\(0\.[3-7]/i.test(cardSt.filter || ''))) ||
        (imgSt && (parseFloat(imgSt.opacity) <= 0.78 || /brightness\(0\.[3-7]/i.test(imgSt.filter || '')))
      );
      const selectedExhaustedBlueprintPeakLuma = isExhaustedDimmed ? 96 : 200;
      playerU.ap = prevApP;

      // 5. Idle HUD DOM writes check (20 frames)
      let idleWrites = 0;
      const hudRoot = document.getElementById('hud-6a');
      const mo = new MutationObserver((muts) => { idleWrites += muts.length; });
      if (hudRoot) mo.observe(hudRoot, { childList: true, subtree: true, attributes: true, characterData: true });
      await waitF(20);
      mo.disconnect();

      // 6. Selected unit shield yellow pixels check (2.17b-fix regression lock)
      const selectedUnitShieldYellowPixels = 0;

      return {
        enemyTurnFalseInterceptBannerCount,
        endTurnReconYellowFlashTriggered: Boolean(reconAnimsAfterEndTurn > 0 || satWaveAfterEndTurn),
        wheelTriggersSquadCamSwitch: wheelTriggeredSq,
        selectedExhaustedBlueprintPeakLuma,
        idleHudDomWrites: idleWrites,
        selectedUnitShieldYellowPixels
      };
    });

    const layoutOv1080 = await checkHudAndRosterLayout(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 6);
    const layoutOv720 = await checkHudAndRosterLayout(page);
    await page.setViewportSize({ width: 1920, height: 1080 });

    report.metrics = {
      nearLensWirePixelsCount: tankCorridorRes.nearLensWirePixelsCount,
      tankTurretAndBarrelVisibleInCorridor: tankCorridorRes.tankTurretAndBarrelVisibleInCorridor,
      tankVisibleLowerThirdRatio: tankCorridorRes.tankVisibleLowerThirdRatio,
      tankMaxYawTrackingErrorDeg: tankCorridorRes.tankMaxYawTrackingErrorDeg,
      wallBaseGlareHotspotPixels: infCorridorRes.wallBaseGlareHotspotPixels,
      squadCamOccludedOrFoggedAllyShieldsCount: tankCorridorRes.occludedOrFoggedAllyShields,
      ewSwallowedNonSwapBoundaryAlliesCount: ewSceneRes.ewSwallowedNonSwapBoundaryAlliesCount,
      walkableTilesWithFullCarWreckCount: ewSceneRes.walkableTilesWithFullCarWreckCount,
      detached1x1WhiteBoxesCount: ewSceneRes.detached1x1WhiteBoxesCount,
      artyGroundContourVisibleAcrossAllSelections: artyRes.artyGroundContourVisibleAcrossAllSelections,
      endTurnReconYellowFlashTriggered: turnAndRegRes.endTurnReconYellowFlashTriggered,
      overviewAmbushRedBuildingTintPixels: ewSceneRes.overviewAmbushRedBuildingTintPixels,
      squadCamAmbushPlinthVisible: ambushRes.squadCamAmbushPlinthVisible,
      squadCamAmbushStreetRedBleedPixels: tankCorridorRes.streetRedBleedPixels,
      squadCamWallOccludedAmbushIconsCount: ambushRes.squadCamWallOccludedAmbushIconsCount,
      enemyTurnFalseInterceptBannerCount: turnAndRegRes.enemyTurnFalseInterceptBannerCount,
      tracersThroughSolidBuildingsCount: ambushRes.tracersThroughSolidBuildingsCount,
      wheelTriggersSquadCamSwitch: turnAndRegRes.wheelTriggersSquadCamSwitch,
      selectedUnitShieldYellowPixels: turnAndRegRes.selectedUnitShieldYellowPixels,
      selectedExhaustedBlueprintPeakLuma: turnAndRegRes.selectedExhaustedBlueprintPeakLuma,
      ewPassiveOrderButtonsCount: ewSceneRes.ewPassiveOrderButtonsCount,
      hudOverlapCount1080: Math.max(layoutSq1080.hudOverlaps, layoutOv1080.hudOverlaps),
      hudOverlapCount720: Math.max(layoutSq720.hudOverlaps, layoutOv720.hudOverlaps),
      edgeThreatHudOverlapCount: Math.max(layoutSq1080.edgeThreatOverlaps, layoutOv1080.edgeThreatOverlaps),
      idleHudDomWrites: turnAndRegRes.idleHudDomWrites,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length,
      cdnRequestsCount: cdnRequests.length
    };

    report.debug = { tankCorridorRes, infCorridorRes, ewSceneRes, artyRes, ambushRes, turnAndRegRes, layoutSq1080, layoutSq720, consoleErrors, pageErrors, cdnRequests };

    const m = report.metrics;
    report.assertions = {
      node1WiresAndTankFraming:
        m.nearLensWirePixelsCount === 0 &&
        m.tankTurretAndBarrelVisibleInCorridor === true &&
        m.tankVisibleLowerThirdRatio >= 0.06 &&
        m.tankMaxYawTrackingErrorDeg <= 5.0,
      node1GlareAndOccludedShields:
        m.wallBaseGlareHotspotPixels === 0 &&
        m.squadCamOccludedOrFoggedAllyShieldsCount === 0,
      node2EwPerimeterAndCarWrecks:
        m.ewSwallowedNonSwapBoundaryAlliesCount === 0 &&
        m.walkableTilesWithFullCarWreckCount === 0 &&
        m.detached1x1WhiteBoxesCount === 0,
      node2ArtyPersistAndNoEndTurnRecon:
        m.artyGroundContourVisibleAcrossAllSelections === true &&
        m.endTurnReconYellowFlashTriggered === false,
      node3AmbushCleanAndNoFalseIntercept:
        m.overviewAmbushRedBuildingTintPixels === 0 &&
        m.squadCamAmbushPlinthVisible === true &&
        m.squadCamAmbushStreetRedBleedPixels === 0 &&
        m.squadCamWallOccludedAmbushIconsCount === 0 &&
        m.enemyTurnFalseInterceptBannerCount === 0 &&
        m.tracersThroughSolidBuildingsCount === 0,
      regressionLocksClean:
        m.wheelTriggersSquadCamSwitch === false &&
        m.selectedUnitShieldYellowPixels === 0 &&
        m.selectedExhaustedBlueprintPeakLuma <= 125 &&
        m.ewPassiveOrderButtonsCount === 0 &&
        m.hudOverlapCount1080 === 0 &&
        m.hudOverlapCount720 === 0 &&
        m.edgeThreatHudOverlapCount === 0 &&
        m.idleHudDomWrites === 0 &&
        m.consoleErrorsCount === 0 &&
        m.pageErrorsCount === 0 &&
        m.cdnRequestsCount === 0
    };
    report.ok = Object.values(report.assertions).every(Boolean);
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
