import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const distRoot = path.resolve('dist');
const shotDir = process.env.SHOT_DIR || '';
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const filePath = path.join(distRoot, urlPath === '/' ? 'index.html' : urlPath);
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    res.writeHead(200, { 'Content-Type': mime[path.extname(filePath)] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  } else {
    res.writeHead(404);
    res.end('404');
  }
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}/`;

const browser = await chromium.launch({
  headless: true,
  args: [
    '--enable-webgl',
    '--use-gl=angle',
    '--use-angle=d3d11',
    '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization',
    '--autoplay-policy=no-user-gesture-required'
  ]
});

const failures = [];
const summary = { viewports: {}, debugQueryCheck: null };
function assert(cond, msg) {
  if (!cond) {
    failures.push(msg);
    console.error('[FAIL]', msg);
  }
}

async function measureCenterCropStats(page, pngBuf) {
  const b64 = pngBuf.toString('base64');
  return page.evaluate(async (srcB64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${srcB64}`;
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    // Central 50% crop (strictly inside 3D viewport, away from HUD)
    const x0 = Math.floor(img.width * 0.25);
    const y0 = Math.floor(img.height * 0.20);
    const rw = Math.floor(img.width * 0.50);
    const rh = Math.floor(img.height * 0.55);
    const d = ctx.getImageData(x0, y0, rw, rh).data;
    let sum = 0;
    let sumSq = 0;
    let count = 0;
    for (let i = 0; i < d.length; i += 16) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      sum += lum;
      sumSq += lum * lum;
      count++;
    }
    const avg = sum / Math.max(1, count);
    const stdDev = Math.sqrt(Math.max(0, sumSq / Math.max(1, count) - avg * avg));
    return { avgLum: +avg.toFixed(2), stdDev: +stdDev.toFixed(2) };
  }, b64);
}

async function runViewportAudit(width, height) {
  const vpTag = `${width}x${height}`;
  console.log(`\n=== Visual Cleanup, Anti-Clip & Weapon AP Audit @ ${vpTag} ===`);
  const page = await browser.newPage({ viewport: { width, height } });
  const pageErrors = [];
  const consoleErrors = [];
  let cdnHits = 0;

  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
    if (m.type() === 'warning' && m.text().includes('WebGL frame exception')) consoleErrors.push(m.text());
  });
  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith('http://127.0.0.1') && !u.startsWith('data:') && !u.startsWith('blob:')) cdnHits++;
  });

  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__gzLoop), { timeout: 20000 });
  await page.waitForTimeout(350);

  await page.evaluate(() => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    const loop = window.__gzLoop;
    loop.startMatch({
      scenarioId: 'bakhmut_polygon',
      operationDifficulty: 'advantage',
      combatDifficulty: 'standard',
      difficulty: 'medium',
      weather: 'clear',
      playerFaction: 'blue',
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
    document.getElementById('ops-brief-modal')?.classList.add('hidden');
    loop.ui.updateHud(loop.state, loop.uiState);
  });
  await page.waitForTimeout(650);

  // 1. OVERVIEW MODE: FPS/OSD debug bar must be hidden by default, zero idle lasers, clean compact unit markers!
  const ovAudit = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const fpsEl = document.getElementById('gfx-live-fps');
    const fpsVisible = Boolean(fpsEl && getComputedStyle(fpsEl).display !== 'none' && fpsEl.getBoundingClientRect().width > 0);
    const dbgOv = r._lastDebugOverlay || {};
    const badKinds = Array.isArray(dbgOv.badPlateKinds) ? dbgOv.badPlateKinds : [];
    const unitPlateCount = Number(dbgOv.unitPlatesDrawn || 0);
    const maxUnitPlateW = Number(dbgOv.maxUnitPlateW || 0);
    return {
      fpsVisible,
      uavTelemetryRect: r._lastUavTelemetryRect || null,
      bottomLeftStamp: r._lastBottomLeftStamp || '',
      badPlateCount: badKinds.length,
      badPlateKinds: badKinds,
      unitPlateCount,
      maxUnitPlateW,
      activeAmbushMarkers: r3d?._activeAmbushMarkerCount || 0,
      activeIdleLasers: r3d?._activeIdleLaserBeamCount || 0,
      idleArrows: r3d?.getOverlayMetrics?.()?.totalMapArrows3d || 0,
      selectedChevronDrawn: Boolean(r._lastUnitMarkerStats?.selectedChevronDrawn)
    };
  });

  assert(!ovAudit.fpsVisible && ovAudit.uavTelemetryRect === null && ovAudit.bottomLeftStamp === '', `[${vpTag}/Overview] Debug FPS/OSD bar must be hidden by default: ${JSON.stringify(ovAudit)}`);
  assert(ovAudit.badPlateCount === 0, `[${vpTag}/Overview] Stray floating text/oval/in-range plates found: ${JSON.stringify(ovAudit.badPlateKinds)}`);
  assert(ovAudit.unitPlateCount >= 4 && ovAudit.maxUnitPlateW <= 44, `[${vpTag}/Overview] Unit markers must be compact icon + slim HP bar (count=${ovAudit.unitPlateCount}, maxW=${ovAudit.maxUnitPlateW})`);
  assert(ovAudit.activeAmbushMarkers === 0, `[${vpTag}/Overview] Floating 3D ambush triangles/diamonds must be 0, got ${ovAudit.activeAmbushMarkers}`);
  assert(ovAudit.activeIdleLasers === 0 && ovAudit.idleArrows === 0, `[${vpTag}/Overview] Idle red lasers / arrows must be 0, got lasers=${ovAudit.activeIdleLasers}, arrows=${ovAudit.idleArrows}`);
  assert(!ovAudit.selectedChevronDrawn, `[${vpTag}/Overview] Floating selection chevron triangle must be removed`);

  if (shotDir) {
    fs.mkdirSync(shotDir, { recursive: true });
    await page.screenshot({ path: path.join(shotDir, `clean_overview_${vpTag}.png`), type: 'png' });
  }

  // 2. SQUADCAM MODE + ANTI-CLIPPING NEAR WALL & CONCRETE COLUMN
  await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const u1 = s.units.find((u) => u.uid === 1);
    if (u1) {
      // Position ШТУРМ-1 inside urban street right next to building wall & concrete utility pole/column
      u1.x = 2;
      u1.y = 6;
      u1.ap = 5;
      loop.selectUnitById(1, { forceCenter: true });
      loop._syncPolygonLabyrinthCamera({ silent: true, preserveActiveSquadCam: true });
      loop.ui.updateHud(s, loop.uiState);
    }
  });
  await page.waitForTimeout(550);

  const sqCleanAudit = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const dbgOv = r._lastDebugOverlay || {};
    const badKinds = Array.isArray(dbgOv.badPlateKinds) ? dbgOv.badPlateKinds : [];
    return {
      squadCamActive: Boolean(r3d?.isSquadCamActive?.()),
      uavTelemetryRect: r._lastUavTelemetryRect || null,
      bottomLeftStamp: r._lastBottomLeftStamp || '',
      badPlateCount: badKinds.length,
      activeAmbushMarkers: r3d?._activeAmbushMarkerCount || 0,
      activeIdleLasers: r3d?._activeIdleLaserBeamCount || 0,
      idleArrows: r3d?.getOverlayMetrics?.()?.totalMapArrows3d || 0
    };
  });
  assert(sqCleanAudit.squadCamActive, `[${vpTag}/SquadCam] Expected active SquadCam`);
  assert(sqCleanAudit.uavTelemetryRect === null && sqCleanAudit.bottomLeftStamp === '', `[${vpTag}/SquadCam] Debug FPS/OSD bar must stay hidden in SquadCam`);
  assert(sqCleanAudit.badPlateCount === 0, `[${vpTag}/SquadCam] Floating red ovals / text plaques must be 0 in SquadCam`);
  assert(sqCleanAudit.activeAmbushMarkers === 0 && sqCleanAudit.activeIdleLasers === 0 && sqCleanAudit.idleArrows === 0, `[${vpTag}/SquadCam] Zero idle lasers/ambush diamonds in SquadCam: ${JSON.stringify(sqCleanAudit)}`);

  if (shotDir) {
    await page.screenshot({ path: path.join(shotDir, `clean_squadcam_${vpTag}.png`), type: 'png' });
  }

  // Test SquadCam anti-clipping directly against adjacent building wall & concrete utility pole!
  const antiClipCheck = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u.uid === 1);
    const S = 2.0;
    // Find a solid building tile adjacent to u1 (or place u1 beside an actual building tile)
    let adjWall = null;
    for (let gy = 2; gy < s.height - 2 && !adjWall; gy++) {
      for (let gx = 1; gx < s.width - 1 && !adjWall; gx++) {
        const t = s.grid[gy][gx];
        if (!t || t.type !== 'road') continue;
        const occ = s.units.find((u) => u.alive && u.x === gx && u.y === gy && u.uid !== 1);
        if (occ) continue;
        // Check if tile directly behind (gx+1, gy) or (gx-1, gy) is building/urban_block
        if (s.grid[gy][gx - 1] && (s.grid[gy][gx - 1].type === 'building' || s.grid[gy][gx - 1].type === 'urban_block')) {
          adjWall = { ux: gx, uy: gy, wx: gx - 1, wy: gy, dirX: -1, dirZ: 0 };
        }
      }
    }
    if (!adjWall || !u1) return { ok: false, reason: 'no_wall_spot' };
    u1.x = adjWall.ux;
    u1.y = adjWall.uy;
    loop.selectUnitById(1, { forceCenter: true });
    const ax = (u1.x + 0.5) * S;
    const az = (u1.y + 0.5) * S;
    const ay = 0;
    // Request camera position straight THROUGH the adjacent building wall (-2.6m into wall!)
    const wallProbeOut = { x: 0, y: 0, z: 0, frac: 1, hit: false };
    r3d._resolveSquadCamWallCollision(s, ax, ay, az, ax + adjWall.dirX * 2.6, 1.72, az + adjWall.dirZ * 2.6, u1.x, u1.y, wallProbeOut);
    const wallBlockedAfter = r3d._isSquadCamBlockedAt(s, wallProbeOut.x, wallProbeOut.y, wallProbeOut.z, u1.x, u1.y, false);
    const wallPulledDist = +Math.hypot(wallProbeOut.x - ax, wallProbeOut.z - az).toFixed(2);
    const wallDiag = { ...(r3d._lastSquadCamAntiClip || {}) };

    // Also test concrete utility pole / column directly behind squad!
    const syntheticPole = { x: ax, y: 3.4, z: az + 1.35, kind: 'sodium', flicker: false };
    r3d._streetLamps.push(syntheticPole);
    const poleProbeOut = { x: 0, y: 0, z: 0, frac: 1, hit: false };
    r3d._resolveSquadCamWallCollision(s, ax, ay, az, ax, 1.72, az + 2.6, u1.x, u1.y, poleProbeOut);
    const poleBlockedAfter = r3d._isSquadCamBlockedAt(s, poleProbeOut.x, poleProbeOut.y, poleProbeOut.z, u1.x, u1.y, false);
    const polePulledDist = +Math.hypot(poleProbeOut.x - ax, poleProbeOut.z - az).toFixed(2);
    const poleDiag = { ...(r3d._lastSquadCamAntiClip || {}) };
    r3d._streetLamps.pop();

    // Rotate live SquadCam toward the adjacent wall so we can screenshot and verify crop isn't blocked by grey wall
    r3d.adjustSquadCamOrbit(Math.PI * 0.5, 0);
    return {
      ok: true,
      wallHit: wallProbeOut.hit,
      wallBlockedAfter,
      wallPulledDist,
      wallInsideSoldier: Boolean(wallDiag.insideSoldier),
      poleHit: poleProbeOut.hit,
      poleBlockedAfter,
      polePulledDist,
      poleInsideSoldier: Boolean(poleDiag.insideSoldier)
    };
  });
  await page.waitForTimeout(400);
  const antiClipShotBuf = await page.screenshot({ type: 'png' });
  const antiClipCrop = await measureCenterCropStats(page, antiClipShotBuf);
  if (shotDir) {
    fs.writeFileSync(path.join(shotDir, `anticlip_wall_${vpTag}.png`), antiClipShotBuf);
  }

  assert(antiClipCheck.ok && antiClipCheck.wallHit && !antiClipCheck.wallBlockedAfter, `[${vpTag}/AntiClip] Wall collision must trigger & resolve clear of wall: ${JSON.stringify(antiClipCheck)}`);
  assert(antiClipCheck.wallPulledDist >= 0.65 && !antiClipCheck.wallInsideSoldier, `[${vpTag}/AntiClip] Camera must keep safe standoff from soldier (>=0.65m): ${JSON.stringify(antiClipCheck)}`);
  assert(antiClipCheck.poleHit && !antiClipCheck.poleBlockedAfter && antiClipCheck.polePulledDist >= 0.65 && !antiClipCheck.poleInsideSoldier, `[${vpTag}/AntiClip] Concrete column collision must trigger & resolve cleanly: ${JSON.stringify(antiClipCheck)}`);
  assert(antiClipCrop.avgLum > 16 && antiClipCrop.stdDev > 8, `[${vpTag}/AntiClip] SquadCam crop beside wall looks flat/occluded: ${JSON.stringify(antiClipCrop)}`);

  // Reset SquadCam orbit back to clean forward view
  await page.evaluate(() => window.__gzLoop.renderer?.resetSquadCamOrbit?.());
  await page.waitForTimeout(250);

  // 3. HONEST WEAPON SLOT AP COSTS (`1 Автомат`, `2 Граната`, `3 РПГ`) + `ap = 2` TEST!
  const apCostCheck = await page.evaluate(async () => {
    const { getWeaponActionApCost } = await import('/src/ui/tacticalDirector.js');
    const loop = window.__gzLoop;
    const s = loop.state;
    const u1 = s.units.find((u) => u.uid === 1);
    u1.acted = false;
    u1.attacked = false;
    u1.ap = 5;
    loop.selectUnitById(1, { forceCenter: true });
    loop.ui.updateHud(s, loop.uiState);

    const readSlots = () => ['mg', 'grenade', 'rpg'].map((id) => {
      const btn = document.getElementById(`hud6a-w-${id}`);
      const apTxt = (document.getElementById(`hud6a-w-${id}-ap`)?.textContent || '').trim();
      const m = apTxt.match(/(\d+)/);
      return {
        id,
        engineCost: getWeaponActionApCost(s, u1, id),
        domCost: m ? Number(m[1]) : null,
        apTxt,
        isNoAp: Boolean(btn?.classList.contains('is-no-ap')),
        disabled: Boolean(btn?.disabled)
      };
    });
    const at5 = readSlots();

    // Now set ap = 2: rifle (2) & grenade (2) must be available; RPG (3) must be is-no-ap = true & disabled = true!
    u1.ap = 2;
    loop.ui.invalidateHud6aCache();
    loop.ui.updateHud(s, loop.uiState);
    const at2 = readSlots();

    // Attempt to arm RPG via hotkey/setter at ap=2 -> must NOT arm RPG or show false "ready"
    loop.setAssaultWeaponMode('rpg');
    const modeAfterRpgAttemptAt2 = loop.uiState.assaultWeaponMode;

    // Place enemy in clean LoS 2 tiles ahead of u1, fire available Rifle (cost 2 AP) at ap=2 -> MUST succeed with 0 "Не хватает ОД" error!
    const enemy = s.units.find((u) => u.team !== 'player' && u.alive);
    let shotAttempt = { skipped: true };
    if (enemy) {
      enemy.x = u1.x;
      enemy.y = Math.max(0, u1.y - 1);
      enemy.spotted = true;
      loop._recomputeHighlights();
      const proj = loop.renderer.projectTileToScreen(s, enemy.x, enemy.y, 0.25);
      shotAttempt = {
        skipped: false,
        apBefore: u1.ap,
        enemyHpBefore: enemy.hp,
        proj
      };
    }
    return { at5, at2, modeAfterRpgAttemptAt2, shotAttempt };
  });

  for (const slot of apCostCheck.at5) {
    assert(slot.domCost === slot.engineCost, `[${vpTag}/AP@5] DOM cost (${slot.domCost}) != engineCost (${slot.engineCost}) on ${slot.id}`);
    assert(!slot.isNoAp && !slot.disabled, `[${vpTag}/AP@5] Slot ${slot.id} should be enabled at 5 AP`);
  }
  const rpgAt2 = apCostCheck.at2.find((x) => x.id === 'rpg');
  const mgAt2 = apCostCheck.at2.find((x) => x.id === 'mg');
  const grAt2 = apCostCheck.at2.find((x) => x.id === 'grenade');
  assert(rpgAt2 && rpgAt2.engineCost === 3 && rpgAt2.domCost === 3 && rpgAt2.isNoAp && rpgAt2.disabled, `[${vpTag}/AP@2] 3 RPG (cost 3) MUST be disabled & is-no-ap at ap=2: ${JSON.stringify(rpgAt2)}`);
  assert(mgAt2 && mgAt2.engineCost === 2 && mgAt2.domCost === 2 && !mgAt2.isNoAp && !mgAt2.disabled, `[${vpTag}/AP@2] 1 Rifle (cost 2) MUST be enabled at ap=2: ${JSON.stringify(mgAt2)}`);
  assert(grAt2 && grAt2.engineCost === 2 && grAt2.domCost === 2 && !grAt2.isNoAp && !grAt2.disabled, `[${vpTag}/AP@2] 2 Grenade (cost 2) MUST be enabled at ap=2: ${JSON.stringify(grAt2)}`);
  assert(apCostCheck.modeAfterRpgAttemptAt2 !== 'rpg', `[${vpTag}/AP@2] Trying to arm 3 RPG at ap=2 must NOT falsely arm RPG (got ${apCostCheck.modeAfterRpgAttemptAt2})`);

  if (!apCostCheck.shotAttempt.skipped && apCostCheck.shotAttempt.proj?.visible) {
    const rect = await page.evaluate(() => {
      const r = window.__gzLoop.renderer.canvas.getBoundingClientRect();
      return { left: r.left, top: r.top };
    });
    await page.mouse.click(rect.left + apCostCheck.shotAttempt.proj.x, rect.top + apCostCheck.shotAttempt.proj.y);
    await page.waitForTimeout(550);
    const postShot = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const u1 = loop.state.units.find((u) => u.uid === 1);
      const toastTxt = (document.getElementById('click-feedback-toast')?.textContent || '').trim();
      return {
        u1ApAfter: u1?.ap ?? null,
        u1Acted: Boolean(u1?.acted),
        toastTxt,
        activeIdleLasersAfterShot: loop.renderer?.renderer3d?._activeIdleLaserBeamCount || 0,
        idleArrowsAfterShot: loop.renderer?.renderer3d?.getOverlayMetrics?.()?.totalMapArrows3d || 0
      };
    });
    assert(
      !postShot.toastTxt.includes('НЕ ХВАТАЕТ ОД') && !postShot.toastTxt.includes('NOT ENOUGH AP'),
      `[${vpTag}/AP@2-shot] Available 2-AP Rifle shot at ap=2 wrongly emitted AP error: "${postShot.toastTxt}"`
    );
    assert(postShot.u1Acted && postShot.u1ApAfter === 0, `[${vpTag}/AP@2-shot] 2-AP Rifle shot at ap=2 must execute cleanly: ${JSON.stringify(postShot)}`);
    assert(postShot.activeIdleLasersAfterShot === 0 && postShot.idleArrowsAfterShot === 0, `[${vpTag}/AP@2-shot] Lasers/arrows must vanish after shot: ${JSON.stringify(postShot)}`);
  }

  assert(pageErrors.length === 0, `[${vpTag}] pageErrors: ${pageErrors.join(' | ')}`);
  assert(consoleErrors.length === 0, `[${vpTag}] consoleErrors: ${consoleErrors.join(' | ')}`);
  assert(cdnHits === 0, `[${vpTag}] cdnHits=${cdnHits} (must be 0)`);

  summary.viewports[vpTag] = {
    ovAudit,
    sqCleanAudit,
    antiClipCheck,
    antiClipCrop,
    apCostsAt5: apCostCheck.at5.map((s) => ({ id: s.id, engineCost: s.engineCost, domCost: s.domCost, isNoAp: s.isNoAp })),
    apCostsAt2: apCostCheck.at2.map((s) => ({ id: s.id, engineCost: s.engineCost, domCost: s.domCost, isNoAp: s.isNoAp })),
    pageErrors: pageErrors.length,
    consoleErrors: consoleErrors.length,
    cdnHits
  };
  await page.close();
}

// Also verify explicit `?debug=1` query param re-enables the OSD telemetry bar cleanly!
async function checkDebugQueryOptIn() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.goto(`${baseUrl}?debug=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__gzLoop), { timeout: 20000 });
  await page.evaluate(() => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    const loop = window.__gzLoop;
    loop.startMatch({
      scenarioId: 'bakhmut_polygon',
      operationDifficulty: 'advantage',
      combatDifficulty: 'standard',
      difficulty: 'medium',
      weather: 'clear',
      playerFaction: 'blue',
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
    document.getElementById('ops-brief-modal')?.classList.add('hidden');
  });
  await page.waitForTimeout(450);
  const dbg = await page.evaluate(() => ({
    enabled: Boolean(window.__gzLoop.renderer?._isDebugOverlayEnabled?.()),
    uavRect: window.__gzLoop.renderer?._lastUavTelemetryRect || null
  }));
  assert(dbg.enabled && dbg.uavRect !== null, `[?debug=1] Explicit ?debug=1 must re-enable debug OSD: ${JSON.stringify(dbg)}`);
  summary.debugQueryCheck = dbg;
  await page.close();
}

try {
  await runViewportAudit(1920, 1080);
  await runViewportAudit(1280, 720);
  await checkDebugQueryOptIn();
} finally {
  await browser.close();
  server.close();
}

console.log('\n[SUMMARY]', JSON.stringify(summary, null, 2));
if (failures.length > 0) {
  console.error(`\n[FAIL] ${failures.length} failure(s):\n - ${failures.join('\n - ')}`);
  process.exit(1);
}
console.log('\n[PASS] Visual cleanup, SquadCam wall/column anti-clip, zero idle lasers, hidden FPS bar & honest per-weapon AP costs passed at 1920x1080 and 1280x720!');
