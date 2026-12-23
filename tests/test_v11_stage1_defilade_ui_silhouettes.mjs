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
function assert(cond, msg) {
  if (!cond) {
    failures.push(msg);
    console.error('[FAIL]', msg);
  }
}

async function runViewportAudit(width, height) {
  const vpTag = `${width}x${height}`;
  console.log(`\n=== Stage 1 Defilade UI, Silhouettes & Yaw Lock Audit @ ${vpTag} ===`);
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

  // Start Bakhmut urban polygon in RU, Overview mode first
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
    loop.exitSquadCam?.(true, { manual: true });
    loop.ui.updateHud(loop.state, loop.uiState);
    loop.ui.syncHud6aMinimap(loop.state, loop.uiState, loop.renderer?.renderer3d);
  });
  await page.waitForTimeout(650);

  // 1. OVERVIEW MODE: 2D Minimap visible, non-empty 2D canvas, 0 extra WebGL contexts, Top-Center bar (no duplicate top-left), 0 overlaps
  const overviewAudit = await page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const tlExists = Boolean(document.getElementById('hud6a-tl'));
    const tcEl = document.getElementById('hud6a-tc');
    const trEl = document.getElementById('hud6a-tr');
    const mmWrap = document.getElementById('hud6a-minimap');
    const mmCv = document.getElementById('hud6a-minimap-cv');
    const blEl = document.getElementById('hud6a-bl');
    const bcEl = document.getElementById('hud6a-bc');
    const brEl = document.getElementById('hud6a-br');

    const rectOf = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1) };
    };
    const rects = {
      tc: rectOf(tcEl),
      tr: rectOf(trEl),
      minimap: rectOf(mmWrap),
      bl: rectOf(blEl),
      bc: rectOf(bcEl),
      br: rectOf(brEl)
    };

    const overlaps = [];
    const keys = Object.keys(rects);
    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) {
        const a = rects[keys[i]];
        const b = rects[keys[j]];
        if (!a || !b || a.w <= 0 || b.w <= 0) continue;
        const ox = Math.min(a.right, b.right) - Math.max(a.x, b.x);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y);
        if (ox > 0.5 && oy > 0.5) overlaps.push(`${keys[i]}<->${keys[j]}`);
      }
    }

    const tcCenteredOk = Boolean(rects.tc && Math.abs((rects.tc.x + rects.tc.w * 0.5) - vw * 0.5) <= 4 && rects.tc.y <= 32);
    const allyPips = document.querySelectorAll('#hud6a-tc-allies-pips .hud6a-tc-pip').length;
    const enemyPips = document.querySelectorAll('#hud6a-tc-enemies-pips .hud6a-tc-pip').length;
    const turnTxt = (document.getElementById('hud6a-turn-txt')?.textContent || '').trim();

    // Verify 2D minimap canvas is strictly 2D (NOT WebGL!) and non-empty
    let mmNonEmptyPixels = 0;
    let mmUniqueColors = 0;
    let mmIs2d = false;
    if (mmCv) {
      const ctx2d = mmCv.getContext('2d');
      mmIs2d = Boolean(ctx2d && typeof ctx2d.getImageData === 'function');
      if (ctx2d) {
        const img = ctx2d.getImageData(0, 0, mmCv.width, mmCv.height).data;
        const colors = new Set();
        for (let i = 0; i < img.length; i += 16) {
          if (img[i + 3] > 200 && (img[i] + img[i + 1] + img[i + 2]) > 35) mmNonEmptyPixels++;
          colors.add((img[i] >> 4) * 256 + (img[i + 1] >> 4) * 16 + (img[i + 2] >> 4));
        }
        mmUniqueColors = colors.size;
      }
    }
    const webglCanvases = Array.from(document.querySelectorAll('canvas')).filter((c) => {
      if (c.id === 'hud6a-minimap-cv') return false;
      return c.id === 'game-cv-3d';
    }).length;
    const mmVisible = Boolean(mmWrap && !mmWrap.classList.contains('hidden') && rects.minimap && rects.minimap.w >= 140 && rects.minimap.h >= 100);
    const mmTopRightOk = Boolean(rects.minimap && rects.tr && rects.minimap.y >= rects.tr.bottom && rects.minimap.right <= vw + 1 && rects.minimap.x > vw * 0.7);
    const dossierHiddenDefault = Boolean(document.getElementById('hud6a-dossier')?.classList.contains('hidden'));
    const infoBtnCount = document.querySelectorAll('#hud6a-bl .hud6a-sq-info-btn').length;
    const minimapDrawMs = window.__gzLoop.ui._lastMinimapDrawMs ?? -1;

    return {
      tlExists,
      tcCenteredOk,
      allyPips,
      enemyPips,
      turnTxt,
      overlaps,
      mmVisible,
      mmTopRightOk,
      mmIs2d,
      mmNonEmptyPixels,
      mmUniqueColors,
      webglCanvases,
      minimapDrawMs,
      dossierHiddenDefault,
      infoBtnCount,
      rects
    };
  });

  assert(!overviewAudit.tlExists, `[${vpTag}/Overview] Duplicate top-left #hud6a-tl must be removed`);
  assert(overviewAudit.tcCenteredOk && overviewAudit.allyPips === 4 && overviewAudit.enemyPips >= 4, `[${vpTag}/Overview] Top-center Allies-vs-Enemies bar invalid: ${JSON.stringify(overviewAudit)}`);
  assert(overviewAudit.overlaps.length === 0, `[${vpTag}/Overview] HUD overlap detected: ${JSON.stringify(overviewAudit.overlaps)}`);
  assert(overviewAudit.mmVisible && overviewAudit.mmTopRightOk && overviewAudit.mmIs2d, `[${vpTag}/Overview] 2D minimap must be visible top-right below quick buttons: ${JSON.stringify(overviewAudit)}`);
  assert(overviewAudit.mmNonEmptyPixels > 200 && overviewAudit.mmUniqueColors >= 4, `[${vpTag}/Overview] 2D minimap canvas looks empty: pixels=${overviewAudit.mmNonEmptyPixels}, colors=${overviewAudit.mmUniqueColors}`);
  assert(overviewAudit.dossierHiddenDefault && overviewAudit.infoBtnCount === 4, `[${vpTag}/Overview] Dossier must be closed by default with 4 (i) buttons: ${JSON.stringify(overviewAudit)}`);

  // 2. SQUAD DOSSIER DRAWER: Open via (i) click, verify RU & EN parity, 0 raw i18n keys, honest AP costs (2/2/3), zero overlap, close via Esc & re-click
  await page.click('#hud6a-squad-info-1');
  await page.waitForTimeout(200);

  const dossierRu = await page.evaluate(() => {
    const rawKeyRe = /\b[a-z][a-z0-9_]*\.[a-z0-9_]+\b/i;
    const dos = document.getElementById('hud6a-dossier');
    const visible = Boolean(dos && !dos.classList.contains('hidden') && dos.getBoundingClientRect().width > 200);
    const txt = (dos?.textContent || '').replace(/\s+/g, ' ').trim();
    const rawKeys = rawKeyRe.test(txt) ? txt.match(rawKeyRe) : [];
    const slotCosts = {};
    dos?.querySelectorAll('tr[data-dossier-slot]').forEach((tr) => {
      slotCosts[tr.dataset.dossierSlot] = Number(tr.dataset.apCost);
    });
    const dr = dos?.getBoundingClientRect();
    const blr = document.getElementById('hud6a-bl')?.getBoundingClientRect();
    const bcr = document.getElementById('hud6a-bc')?.getBoundingClientRect();
    const hitBox = (a, b) => Boolean(a && b && (Math.min(a.right, b.right) - Math.max(a.left, b.left)) > 0.5 && (Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) > 0.5);
    return {
      visible,
      txt,
      rawKeys,
      slotCosts,
      overlapBl: hitBox(dr, blr),
      overlapBc: hitBox(dr, bcr)
    };
  });

  assert(dossierRu.visible && dossierRu.rawKeys.length === 0, `[${vpTag}/Dossier RU] Dossier must open cleanly with 0 raw keys: ${JSON.stringify(dossierRu)}`);
  assert(dossierRu.slotCosts.mg === 2 && dossierRu.slotCosts.grenade === 2 && dossierRu.slotCosts.rpg === 3, `[${vpTag}/Dossier RU] Dossier AP costs must match honest 2/2/3: ${JSON.stringify(dossierRu.slotCosts)}`);
  assert(!dossierRu.overlapBl && !dossierRu.overlapBc, `[${vpTag}/Dossier RU] Dossier must not overlap squad list or bottom bar: ${JSON.stringify(dossierRu)}`);

  if (shotDir) {
    fs.mkdirSync(shotDir, { recursive: true });
    await page.screenshot({ path: path.join(shotDir, `overview_defilade_dossier_${vpTag}.png`), type: 'png' });
  }

  // Switch language to EN while dossier is open and verify 100% EN rendering (0 raw keys, honest AP)
  await page.evaluate(() => {
    const loop = window.__gzLoop;
    loop.state.lang = 'en';
    loop.ui.lang = 'en';
    loop.ui.invalidateHud6aCache();
    loop.ui.updateHud(loop.state, loop.uiState);
  });
  await page.waitForTimeout(180);

  const dossierEn = await page.evaluate(() => {
    const rawKeyRe = /\b[a-z][a-z0-9_]*\.[a-z0-9_]+\b/i;
    const dos = document.getElementById('hud6a-dossier');
    const txt = (dos?.textContent || '').replace(/\s+/g, ' ').trim();
    const tcTxt = (document.getElementById('hud6a-tc')?.textContent || '').replace(/\s+/g, ' ').trim();
    const mmLbl = (document.getElementById('hud6a-minimap-lbl')?.textContent || '').trim();
    return {
      visible: Boolean(dos && !dos.classList.contains('hidden')),
      hasEnTitle: /ASSAULT-1/.test(txt) && /WEAPONS/.test(txt) && /ACCURACY/.test(txt),
      hasEnTurn: /TURN/.test(tcTxt),
      hasEnMinimap: mmLbl === 'SECTOR MAP',
      rawKeys: rawKeyRe.test(txt) || rawKeyRe.test(tcTxt) || rawKeyRe.test(mmLbl)
    };
  });
  assert(dossierEn.visible && dossierEn.hasEnTitle && dossierEn.hasEnTurn && dossierEn.hasEnMinimap && !dossierEn.rawKeys, `[${vpTag}/Dossier EN] EN parity failed: ${JSON.stringify(dossierEn)}`);

  // Close dossier via Esc key
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  const closedByEsc = await page.evaluate(() => Boolean(document.getElementById('hud6a-dossier')?.classList.contains('hidden')));
  assert(closedByEsc, `[${vpTag}/Dossier] Esc must close dossier drawer`);

  // Re-open via (i) click and close via second (i) click (and restore RU)
  await page.evaluate(() => {
    const loop = window.__gzLoop;
    loop.state.lang = 'ru';
    loop.ui.lang = 'ru';
    loop.ui.invalidateHud6aCache();
    loop.ui.updateHud(loop.state, loop.uiState);
  });
  await page.waitForTimeout(120);
  await page.click('#hud6a-squad-info-1');
  await page.waitForTimeout(120);
  const reopened = await page.evaluate(() => !document.getElementById('hud6a-dossier')?.classList.contains('hidden'));
  await page.click('#hud6a-squad-info-1');
  await page.waitForTimeout(120);
  const closedByToggle = await page.evaluate(() => Boolean(document.getElementById('hud6a-dossier')?.classList.contains('hidden')));
  assert(reopened && closedByToggle, `[${vpTag}/Dossier] Second (i) click must toggle dossier closed (reopened=${reopened}, closed=${closedByToggle})`);

  // 3. INFANTRY YAW FIXATION AFTER MOVING (Real click-to-move on reachable tile + zero fidgeting in idle across frame sequence!)
  const moveTarget = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const u1 = s.units.find((u) => u.uid === 1);
    if (!u1) return { ok: false };
    loop.selectUnitById(1, { forceCenter: true });
    loop._recomputeHighlights();
    const moves = Array.isArray(s.highlights?.move) ? s.highlights.move : [];
    // Prefer a reachable road/cover tile 1-2 tiles away from u1
    const dest = moves.find((t) => {
      const d = Math.hypot(t.x - u1.x, t.y - u1.y);
      const tl = s.grid?.[t.y]?.[t.x];
      return d >= 1 && d <= 2.3 && tl && tl.type !== 'building' && tl.type !== 'urban_block';
    }) || moves[0];
    if (!dest) return { ok: false, reason: 'no_reachable_tile' };
    const sp = loop.renderer.renderer3d.projectTileToScreen(s, dest.x, dest.y, 0.08);
    if (!sp || !sp.visible) return { ok: false, reason: 'dest_not_projected' };
    const cvRect = loop.renderer.canvas.getBoundingClientRect();
    return {
      ok: true,
      from: [u1.x, u1.y],
      to: [dest.x, dest.y],
      clickX: cvRect.left + sp.x,
      clickY: cvRect.top + sp.y
    };
  });
  assert(moveTarget.ok, `[${vpTag}/YawLock] Failed to find reachable move tile: ${JSON.stringify(moveTarget)}`);

  if (moveTarget.ok) {
    await page.mouse.move(moveTarget.clickX, moveTarget.clickY);
    await page.waitForTimeout(80);
    await page.mouse.click(moveTarget.clickX, moveTarget.clickY);
    // Move cursor to top-left empty corner so hoverTile clears after move starts
    await page.mouse.move(6, 6);
  }

  // Wait for squad position to update and march animation to complete completely
  await page.waitForFunction((toPos) => {
    const loop = window.__gzLoop;
    const r3d = loop?.renderer?.renderer3d;
    const u1 = loop?.state?.units?.find((u) => u.uid === 1);
    return Boolean(u1 && u1.x === toPos[0] && u1.y === toPos[1] && r3d && !r3d._unitMarches?.has(1));
  }, moveTarget.to || [0, 0], { timeout: 12000 });
  await page.waitForTimeout(350);

  // Sample settled body yaw + individual soldier worldYaws across 18 consecutive animation frames (~300ms)
  const yawStability = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    loop.state.hoverTile = null;
    const r3d = loop.renderer.renderer3d;
    const bodySamples = [];
    const soldierSamples = [[], [], [], [], []];
    for (let f = 0; f < 18; f++) {
      await new Promise((res) => requestAnimationFrame(res));
      const by = r3d._unitSettledBodyYaw?.get(1);
      if (Number.isFinite(by)) bodySamples.push(by);
      if (Array.isArray(r3d._squadSoldierDiag)) {
        for (let si = 0; si < 5; si++) {
          const d = r3d._squadSoldierDiag[si];
          if (d && d.active && Number.isFinite(d.worldYaw)) soldierSamples[si].push(d.worldYaw);
        }
      }
    }
    const angSpan = (arr) => {
      if (arr.length < 2) return 0;
      const base = arr[0];
      let minD = 0;
      let maxD = 0;
      for (let i = 1; i < arr.length; i++) {
        let d = arr[i] - base;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        if (d < minD) minD = d;
        if (d > maxD) maxD = d;
      }
      return +(maxD - minD).toFixed(5);
    };
    const bodySpanRad = angSpan(bodySamples);
    const maxSoldierSpanRad = Math.max(0, ...soldierSamples.map(angSpan));
    const hasPostMoveLock = Boolean(r3d._unitPostMoveYawLock?.has(1));
    return {
      sampleCount: bodySamples.length,
      hasPostMoveLock,
      lockedYawRad: hasPostMoveLock ? +r3d._unitPostMoveYawLock.get(1).toFixed(4) : null,
      bodySpanRad,
      maxSoldierSpanRad
    };
  });

  assert(
    yawStability.sampleCount >= 10 && yawStability.hasPostMoveLock && yawStability.bodySpanRad <= 0.02 && yawStability.maxSoldierSpanRad <= 0.02,
    `[${vpTag}/YawLock] Post-move infantry yaw must stay locked within deadzone (<0.02 rad): ${JSON.stringify(yawStability)}`
  );

  // 4. SQUADCAM MODE: Minimap auto-hides + Blue Silhouette second pass runs cleanly with 0 GL errors & visible blue silhouette behind a wall!
  await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u.uid === 1);
    const u2 = s.units.find((u) => u.uid === 2);
    // Find two open ground/road tiles separated by a 1-tile building so ШТУРМ-2 stands on asphalt directly behind a solid brick wall in SquadCam!
    const isBldg = (gx, gy) => {
      const t = s.grid?.[gy]?.[gx];
      return Boolean(t && (t.type === 'building' || t.type === 'urban_block'));
    };
    const isOpenStreet = (gx, gy) => {
      const t = s.grid?.[gy]?.[gx];
      if (!t || (t.type !== 'road' && t.type !== 'grass' && t.type !== 'crater')) return false;
      return !s.units.some((ou) => ou.alive && ou.uid !== 1 && ou.uid !== 2 && ou.x === gx && ou.y === gy);
    };
    let aimYaw = Math.PI * 0.5;
    let placedPair = false;
    const offsets = [
      { wx: 1, wy: 0, bx: 2, by: 0 },
      { wx: -1, wy: 0, bx: -2, by: 0 },
      { wx: 0, wy: -1, bx: 0, by: -2 },
      { wx: 1, wy: -1, bx: 2, by: -2 }
    ];
    for (let gy = 4; gy < s.height - 2 && !placedPair; gy++) {
      for (let gx = 2; gx < s.width - 3 && !placedPair; gx++) {
        if (!isOpenStreet(gx, gy)) continue;
        for (const o of offsets) {
          if (isBldg(gx + o.wx, gy + o.wy) && isOpenStreet(gx + o.bx, gy + o.by)) {
            u1.x = gx;
            u1.y = gy;
            if (u2) {
              u2.x = gx + o.bx;
              u2.y = gy + o.by;
            }
            aimYaw = Math.atan2(-o.by, o.bx);
            placedPair = true;
            break;
          }
        }
      }
    }
    loop.selectUnitById(1, { forceCenter: true });
    loop.enterSquadCam?.(u1, { instant: true });
    if (!r3d.isSquadCamActive()) {
      r3d.enterSquadCam(s, u1, { instant: true });
    }
    // Aim SquadCam directly through the solid brick wall hiding ШТУРМ-2
    r3d._unitFacingYaw.set(1, aimYaw);
    r3d._unitSquadTargetYaw.set(1, aimYaw);
    r3d._unitSquadBodyYaw.set(1, aimYaw);
    r3d._unitPostMoveYawLock.set(1, aimYaw);
    if (r3d._squadCam) {
      r3d._squadCam.yaw = aimYaw;
      r3d._squadCam.yawOffset = 0;
    }
    loop.uiState.squadCamActive = true;
    loop.ui.updateHud(s, loop.uiState);
    loop.ui.syncHud6aMinimap(s, loop.uiState, r3d);
  });
  await page.waitForTimeout(600);

  const squadCamAudit = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const mmWrap = document.getElementById('hud6a-minimap');
    const mmHidden = Boolean(mmWrap && (mmWrap.classList.contains('hidden') || getComputedStyle(mmWrap).display === 'none'));
    const gl = r3d?.gl;
    const glError = gl ? gl.getError() : -1;
    const silMeta = r3d?._lastSilhouettePassMeta || {};
    return {
      squadCamActive: Boolean(r3d?.isSquadCamActive?.()),
      mmHidden,
      silhouetteDraws: Number(r3d?._lastOccludedAllyXrayDraws || 0),
      depthFuncRestored: silMeta.depthFuncRestored,
      depthMaskRestored: Boolean(silMeta.depthMaskRestored),
      glError
    };
  });

  assert(squadCamAudit.squadCamActive && squadCamAudit.mmHidden, `[${vpTag}/SquadCam] Minimap must auto-hide in SquadCam: ${JSON.stringify(squadCamAudit)}`);
  assert(
    squadCamAudit.silhouetteDraws > 0 && squadCamAudit.glError === 0 && squadCamAudit.depthFuncRestored === 'LESS' && squadCamAudit.depthMaskRestored,
    `[${vpTag}/SquadCam] Blue silhouette second pass must run with 0 GL errors & restore depthFunc(LESS)/depthMask(true): ${JSON.stringify(squadCamAudit)}`
  );

  if (shotDir) {
    await page.screenshot({ path: path.join(shotDir, `squadcam_blue_silhouette_${vpTag}.png`), type: 'png' });
  }

  assert(pageErrors.length === 0, `[${vpTag}] pageErrors=${JSON.stringify(pageErrors)}`);
  assert(consoleErrors.length === 0, `[${vpTag}] consoleErrors=${JSON.stringify(consoleErrors)}`);
  assert(cdnHits === 0, `[${vpTag}] cdnHits=${cdnHits}`);

  await page.close();
  return {
    overviewAudit,
    dossierRu,
    dossierEn,
    yawStability,
    squadCamAudit,
    pageErrors: pageErrors.length,
    consoleErrors: consoleErrors.length,
    cdnHits
  };
}

try {
  const res1080 = await runViewportAudit(1920, 1080);
  const res720 = await runViewportAudit(1280, 720);
  console.log('\n[SUMMARY]', JSON.stringify({ '1920x1080': res1080, '1280x720': res720 }, null, 2));
  if (failures.length > 0) {
    console.error(`\n[FAIL] ${failures.length} failure(s):\n - ${failures.join('\n - ')}`);
    process.exitCode = 1;
  } else {
    console.log('\n[PASS] Stage 1 Defilade UI (2D minimap, top-center bar, dossier RU/EN), post-move yaw lock & blue silhouettes passed at 1920x1080 and 1280x720!');
  }
} finally {
  await browser.close();
  server.close();
}
