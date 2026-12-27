import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const SHOT_DIR = process.env.STAGE5_SHOT_DIR || '';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm'
};

function startStaticServer(rootDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const cleanUrl = (req.url || '/').split('?')[0];
      let rel = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
      let filePath = path.join(rootDir, rel);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(rootDir, 'index.html');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

async function runStage5ViewportAudit(browser, url, width, height) {
  const vpTag = `${width}x${height}`;
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  let cdnHits = 0;

  page.on('pageerror', (e) => pageErrors.push(e.message || String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
    if (m.type() === 'warning' && m.text().includes('WebGL frame exception')) consoleErrors.push(m.text());
  });
  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith('http://127.0.0.1:') && !u.startsWith('data:') && !u.startsWith('blob:')) {
      cdnHits++;
    }
  });

  await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 20000 });

  // Launch Bakhmut Polygon (/demo/) in RU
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
    loop.ui.setLang?.('ru');
    loop.state.lang = 'ru';
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(loop.state, loop.uiState);
  });
  await page.waitForTimeout(450);

  const failures = [];
  const assert = (cond, msg) => {
    if (!cond) failures.push(`[${vpTag}] ${msg}`);
  };

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 1 + NODE 2 (OVERVIEW): FACADES, STREET WIRES VBO, UNIT TYPE ICONS
  // ═══════════════════════════════════════════════════════════════════════
  const overviewAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    // Exit SquadCam to Overview and reveal fog so all 4 tactical unit archetypes (infantry, tank, mortar, fpv) render cleanly!
    r3d._squadCam = null;
    loop.uiState.squadCamActive = false;
    loop.uiState.spectatorRevealAll = true;
    const w = s.width || 14;
    const h = s.height || 12;
    r3d.camera.bypassBoundsClamp = false;
    r3d.camera.targetX = r3d.camera.goalX = w * 0.5 * 2.0;
    r3d.camera.targetY = r3d.camera.goalY = 0.0;
    r3d.camera.targetZ = r3d.camera.goalZ = h * 0.54 * 2.0;
    r3d.camera.yaw = r3d.camera.goalYaw = 0.0;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.72;
    r3d.camera.distance = r3d.camera.goalDistance = 21.5;
    loop.ui.updateHud(s, loop.uiState);

    for (let f = 0; f < 12; f++) await new Promise((r) => requestAnimationFrame(r));
    const s5 = r3d.getStage5Telemetry();
    const hex0 = r3d.getAmbushHexTelemetry();
    const reb0 = hex0.ambushHexRebuildCount;
    let pMin = 9, pMax = -1;
    const t0 = performance.now();
    while (performance.now() - t0 < 850) {
      await new Promise((r) => requestAnimationFrame(r));
      const a = r3d.getAmbushHexTelemetry().ambushHexPulseAlpha;
      if (a < pMin) pMin = a;
      if (a > pMax) pMax = a;
    }
    const hex1 = r3d.getAmbushHexTelemetry();
    const ms = loop.renderer._lastUnitMarkerStats || { unitTypeIconsCount: 0, iconTypesCovered: [] };
    const sc = r3d.getSquadCamTelemetry();
    const dense = r3d.vfx?.getDenseCombatStats?.() || { smokeCount: 0, maxSmoke: 96 };
    return {
      facadeArtifactPatchesCount: s5.facadeArtifactPatchesCount,
      streetWiresVboReady: s5.streetWiresVboReady,
      wireSpansCount: s5.wireSpansCount,
      floatingWiresCount: s5.floatingWiresCount,
      ambushHexBuildingsCount: hex1.ambushHexBuildingsCount,
      ambushHexRebuildCountDelta: hex1.ambushHexRebuildCount - reb0,
      ambushHexPulseDelta: +(pMax - pMin).toFixed(4),
      unitTypeIconsCount: ms.unitTypeIconsCount || 0,
      iconTypesCovered: [...(ms.iconTypesCovered || [])],
      floatingObjectsCount: sc.floatingObjectsCount,
      unitYellowTintCount: hex1.unitYellowTintCount,
      smokeCount: dense.smokeCount || 0,
      maxSmoke: dense.maxSmoke || 96,
      vboSubDataReady: Boolean(r3d.vfx?._vboAlpha && r3d.vfx?._vboAdd),
      idleArrows: Number(loop.renderer._lastAimArrowDraws || 0),
      glError: r3d.gl ? r3d.gl.getError() : -1
    };
  });

  if (SHOT_DIR && width === 1920) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage5_overview_unit_icons_1920x1080.png'), type: 'png' });
  }

  assert(overviewAudit.facadeArtifactPatchesCount === 0, `Expected facadeArtifactPatchesCount===0, got ${overviewAudit.facadeArtifactPatchesCount}`);
  assert(overviewAudit.ambushHexBuildingsCount >= 1, `Expected ambushHexBuildingsCount>=1, got ${overviewAudit.ambushHexBuildingsCount}`);
  assert(overviewAudit.ambushHexRebuildCountDelta === 0, `Expected ambushHexRebuildCountDelta===0, got ${overviewAudit.ambushHexRebuildCountDelta}`);
  assert(overviewAudit.ambushHexPulseDelta >= 0.05, `Expected smooth ambush hex pulsation delta>=0.05, got ${overviewAudit.ambushHexPulseDelta}`);
  assert(overviewAudit.streetWiresVboReady, `Expected streetWiresVboReady=true`);
  assert(overviewAudit.wireSpansCount >= 2, `Expected wireSpansCount>=2, got ${overviewAudit.wireSpansCount}`);
  assert(overviewAudit.floatingWiresCount === 0, `Expected floatingWiresCount===0, got ${overviewAudit.floatingWiresCount}`);
  assert(overviewAudit.floatingObjectsCount === 0, `Expected floatingObjectsCount===0, got ${overviewAudit.floatingObjectsCount}`);
  assert(overviewAudit.unitTypeIconsCount >= 4, `Expected unitTypeIconsCount>=4, got ${overviewAudit.unitTypeIconsCount}`);
  for (const reqType of ['infantry', 'tank', 'mortar', 'fpv']) {
    assert(overviewAudit.iconTypesCovered.includes(reqType), `iconTypesCovered missing '${reqType}': ${JSON.stringify(overviewAudit.iconTypesCovered)}`);
  }

  // ═══════════════════════════════════════════════════════════════════════
  // SHOT 1 (1920x1080): STREET CLOSEUP — CLEAN FACADES + AMBUSH HEX + WIRES
  // ═══════════════════════════════════════════════════════════════════════
  if (SHOT_DIR && width === 1920) {
    await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const r3d = loop.renderer.renderer3d;
      loop.uiState.spectatorRevealAll = false;
      r3d.camera.bypassBoundsClamp = true;
      r3d.camera.targetX = r3d.camera.goalX = (2 + 0.5) * 2.0;
      r3d.camera.targetY = r3d.camera.goalY = 1.85;
      r3d.camera.targetZ = r3d.camera.goalZ = (7.2 + 0.5) * 2.0;
      r3d.camera.yaw = r3d.camera.goalYaw = 0.34;
      r3d.camera.pitch = r3d.camera.goalPitch = 0.24;
      r3d.camera.distance = r3d.camera.goalDistance = 5.8;
      for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    });
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage5_street_facades_wires_1920x1080.png'), type: 'png' });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 3 (SQUADCAM HUD): WEAPON CARDS, PORTRAIT SQUADS, END TURN, RU/EN
  // ═══════════════════════════════════════════════════════════════════════
  await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    loop.uiState.spectatorRevealAll = false;
    const u1 = s.units.find((u) => u && u.uid === 1);
    if (u1) {
      u1.x = 2;
      u1.y = 9;
      u1.ap = 5;
      u1.acted = false;
      u1.entrenched = false;
    }
    loop.selectUnitById(1, { forceCenter: true });
    loop.enterSquadCam?.(1, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, 1, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.userCardinalPinned = true;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
    }
    r3d._unitFacingYaw.set(1, Math.PI * 0.5);
    r3d.setSquadVisualFacing(1, Math.PI * 0.5, true);
    r3d._unitPostMoveYawLock.set(1, Math.PI * 0.5);
    loop.uiState.squadCamActive = true;
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 8; f++) await new Promise((r) => requestAnimationFrame(r));
  });

  async function measureHud(expectedLang) {
    return page.evaluate((langExp) => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const zoneIds = ['hud6a-tc', 'hud6a-tr', 'hud6a-bl', 'hud6a-bc', 'hud6a-br'];
      const rects = {};
      let outOfBounds = 0;
      let overlaps = 0;
      for (const id of zoneIds) {
        const el = document.getElementById(id);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        rects[id] = r;
        if (r.left < -0.5 || r.top < -0.5 || r.right > vw + 0.5 || r.bottom > vh + 0.5) outOfBounds++;
      }
      for (let i = 0; i < zoneIds.length; i++) {
        for (let j = i + 1; j < zoneIds.length; j++) {
          const a = rects[zoneIds[i]];
          const b = rects[zoneIds[j]];
          if (!a || !b) continue;
          const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (ox > 0.5 && oy > 0.5) overlaps++;
        }
      }
      const wCards = Array.from(document.querySelectorAll('#hud6a-weapons .hud6a-wcard'));
      const wInfo = wCards.map((c) => {
        const r = c.getBoundingClientRect();
        return {
          id: c.id,
          key: (c.querySelector('.hud6a-wkey')?.textContent || '').trim(),
          ap: (c.querySelector('.hud6a-wap')?.textContent || '').trim(),
          cost: Number(c.dataset.apCost || 0),
          w: +r.width.toFixed(1),
          h: +r.height.toFixed(1)
        };
      });
      const sqCards = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-squad-card'));
      const portraitCount = document.querySelectorAll('#hud6a-bl .hud6a-sq-portrait svg').length;
      const endBtn = document.getElementById('hud6a-end-turn');
      const endR = endBtn?.getBoundingClientRect();
      const endLbl = (document.getElementById('hud6a-end-turn-lbl')?.textContent || endBtn?.textContent || '').trim();
      const endKey = (document.getElementById('hud6a-end-turn-key')?.textContent || '').trim();
      const mmHidden = Boolean(document.getElementById('hud6a-minimap')?.classList.contains('hidden'));
      return {
        langExp,
        outOfBounds,
        hudOverlapCount: overlaps,
        weaponCards: wInfo,
        squadCardCount: sqCards.length,
        portraitCount,
        endBtnVisible: Boolean(endBtn && endR && endR.width >= 140 && endR.height >= 40),
        endLbl,
        endKey,
        endTurnReadyClass: Boolean(endBtn?.classList.contains('is-turn-ready')),
        mmHiddenInSquadCam: mmHidden
      };
    }, expectedLang);
  }

  const hudRu = await measureHud('ru');

  if (SHOT_DIR && width === 1920) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage5_squadcam_hud_ru_1920x1080.png'), type: 'png' });
  }

  // Test interactive weapon card clicks (2 -> 3 -> 1) and portrait squad card click (2 -> 1)
  await page.click('#hud6a-w-grenade');
  await page.waitForTimeout(80);
  const wGrenOk = await page.evaluate(() => window.__gzLoop.uiState.assaultWeaponMode === 'grenade');
  await page.click('#hud6a-w-rpg');
  await page.waitForTimeout(80);
  const wRpgOk = await page.evaluate(() => window.__gzLoop.uiState.assaultWeaponMode === 'rpg');
  await page.click('#hud6a-w-mg');
  await page.waitForTimeout(80);
  const wMgOk = await page.evaluate(() => window.__gzLoop.uiState.assaultWeaponMode === 'mg');

  await page.click('#hud6a-squad-2');
  await page.waitForTimeout(120);
  const sq2Selected = await page.evaluate(() => {
    const uid2 = Number(document.getElementById('hud6a-squad-2')?.dataset.uid || -1);
    return window.__gzLoop.state.selectedUnitId === uid2;
  });
  await page.click('#hud6a-squad-1');
  await page.waitForTimeout(120);
  const sq1Selected = await page.evaluate(() => {
    const uid1 = Number(document.getElementById('hud6a-squad-1')?.dataset.uid || -1);
    return window.__gzLoop.state.selectedUnitId === uid1;
  });

  // Verify calm .is-turn-ready highlight when all squads are at 0 AP, then switch RU -> EN
  const readyHighlightOk = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const saved = [];
    for (const u of loop.state.units) {
      if (u && u.alive && u.team === 'player') {
        saved.push([u, u.ap]);
        u.ap = 0;
      }
    }
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(loop.state, loop.uiState);
    const readyOn = Boolean(document.getElementById('hud6a-end-turn')?.classList.contains('is-turn-ready'));
    for (const [u, ap] of saved) u.ap = ap;
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(loop.state, loop.uiState);
    const readyOff = !document.getElementById('hud6a-end-turn')?.classList.contains('is-turn-ready');
    return readyOn && readyOff;
  });

  // Switch to EN and audit EN HUD layout (capture 1280x720 EN screenshot!)
  await page.evaluate(async () => {
    const loop = window.__gzLoop;
    loop.ui.setLang?.('en');
    loop.state.lang = 'en';
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(loop.state, loop.uiState);
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
  });
  const hudEn = await measureHud('en');

  if (SHOT_DIR && width === 1280) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage5_squadcam_hud_en_1280x720.png'), type: 'png' });
  }

  // Test END TURN button click actually advances turn (1 -> 2)
  const turnBefore = await page.evaluate(() => window.__gzLoop.state.turn);
  await page.click('#hud6a-end-turn');
  await page.waitForFunction((prev) => {
    const l = window.__gzLoop;
    return l && l.state && l.state.turn > prev && l.state.activeTeam === 'player' && !l.aiRunning;
  }, turnBefore, { timeout: 20000 });
  const turnAfter = await page.evaluate(() => window.__gzLoop.state.turn);

  assert(hudRu.hudOverlapCount === 0 && hudRu.outOfBounds === 0, `RU HUD overlap/oob: ${JSON.stringify(hudRu)}`);
  assert(hudEn.hudOverlapCount === 0 && hudEn.outOfBounds === 0, `EN HUD overlap/oob: ${JSON.stringify(hudEn)}`);
  assert(hudRu.mmHiddenInSquadCam && hudEn.mmHiddenInSquadCam, `2D minimap must stay hidden in SquadCam`);
  assert(hudRu.weaponCards.length === 3 && hudRu.weaponCards.map((w) => w.cost).join('/') === '2/2/3', `Weapon AP costs must be 2/2/3: ${JSON.stringify(hudRu.weaponCards)}`);
  assert(hudRu.weaponCards.every((w) => w.w >= 118 && w.h >= 60), `Weapon cards must be enlarged (>=118x60): ${JSON.stringify(hudRu.weaponCards)}`);
  assert(wGrenOk && wRpgOk && wMgOk, `Weapon card clicks failed: gren=${wGrenOk}, rpg=${wRpgOk}, mg=${wMgOk}`);
  assert(hudRu.squadCardCount === 4 && hudRu.portraitCount === 4, `Expected 4 squad portrait cards, got ${hudRu.squadCardCount}/${hudRu.portraitCount}`);
  assert(sq2Selected && sq1Selected, `Portrait squad card click switch failed`);
  assert(hudRu.endBtnVisible && hudRu.endLbl === 'КОНЕЦ ХОДА', `RU END TURN mismatch: ${JSON.stringify(hudRu)}`);
  assert(hudEn.endBtnVisible && hudEn.endLbl === 'END TURN', `EN END TURN mismatch: ${JSON.stringify(hudEn)}`);
  assert(readyHighlightOk, `END TURN .is-turn-ready all-0-AP highlight failed`);
  assert(turnAfter === turnBefore + 1, `END TURN click did not advance turn (${turnBefore} -> ${turnAfter})`);
  assert(overviewAudit.unitYellowTintCount === 0, `unitYellowTintCount must be 0, got ${overviewAudit.unitYellowTintCount}`);
  assert(overviewAudit.smokeCount <= 96 && overviewAudit.maxSmoke <= 96, `Smoke cap exceeded: ${overviewAudit.smokeCount}/${overviewAudit.maxSmoke}`);
  assert(overviewAudit.vboSubDataReady === true, `vboSubDataReady must be true`);
  assert(overviewAudit.idleArrows === 0, `idleArrows must be 0, got ${overviewAudit.idleArrows}`);
  assert(overviewAudit.glError === 0, `glError must be 0, got ${overviewAudit.glError}`);
  assert(cdnHits === 0, `cdnHits must be 0, got ${cdnHits}`);
  assert(pageErrors.length === 0, `pageErrors=${JSON.stringify(pageErrors)}`);
  assert(consoleErrors.length === 0, `consoleErrors=${JSON.stringify(consoleErrors)}`);

  await context.close();
  return {
    viewport: vpTag,
    ok: failures.length === 0,
    failures,
    metrics: {
      facadeArtifactPatchesCount: overviewAudit.facadeArtifactPatchesCount,
      ambushHexBuildingsCount: overviewAudit.ambushHexBuildingsCount,
      ambushHexRebuildCountDelta: overviewAudit.ambushHexRebuildCountDelta,
      ambushHexPulseDelta: overviewAudit.ambushHexPulseDelta,
      streetWiresVboReady: overviewAudit.streetWiresVboReady,
      wireSpansCount: overviewAudit.wireSpansCount,
      floatingWiresCount: overviewAudit.floatingWiresCount,
      floatingObjectsCount: overviewAudit.floatingObjectsCount,
      unitTypeIconsCount: overviewAudit.unitTypeIconsCount,
      iconTypesCovered: overviewAudit.iconTypesCovered,
      weaponCardSize: `${hudRu.weaponCards[0]?.w}x${hudRu.weaponCards[0]?.h}`,
      weaponApCosts: hudRu.weaponCards.map((w) => w.cost).join('/'),
      portraitCount: hudRu.portraitCount,
      endTurnRu: hudRu.endLbl,
      endTurnEn: hudEn.endLbl,
      endTurnReadyHighlightOk: readyHighlightOk,
      endTurnAdvancedOk: turnAfter === turnBefore + 1,
      hudOverlapCount: hudRu.hudOverlapCount + hudEn.hudOverlapCount,
      unitYellowTintCount: overviewAudit.unitYellowTintCount,
      smokeCount: overviewAudit.smokeCount,
      maxSmoke: overviewAudit.maxSmoke,
      vboSubDataReady: overviewAudit.vboSubDataReady,
      idleArrows: overviewAudit.idleArrows,
      glError: overviewAudit.glError,
      cdnHits,
      errors: pageErrors.length + consoleErrors.length
    }
  };
}

async function main() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    console.error('ERROR: dist/index.html missing — run node scripts/build_vkplay.mjs first.');
    process.exit(1);
  }
  if (SHOT_DIR) fs.mkdirSync(SHOT_DIR, { recursive: true });

  const { server, url } = await startStaticServer(DIST_DIR);
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });
  try {
    const r1080 = await runStage5ViewportAudit(browser, url, 1920, 1080);
    const r720 = await runStage5ViewportAudit(browser, url, 1280, 720);
    const report = { ok: r1080.ok && r720.ok, results: [r1080, r720] };
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
