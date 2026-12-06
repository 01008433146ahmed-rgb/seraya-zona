// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (v1.1) — Visual Max (TLoU2 + SH2 Facades/Wet Asphalt/Mist)
// + Handheld Staff Map Inspection Overlay («в руках», Inline SVG, Paper SFX)
// ═══════════════════════════════════════════════════════════════════════════
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire('C:/Project/seraya-zona/package.json');
const { chromium } = require('playwright');

const distRoot = path.resolve('dist');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const full = path.join(distRoot, rel);
  if (full.startsWith(distRoot) && fs.existsSync(full) && fs.statSync(full).isFile()) {
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
    fs.createReadStream(full).pipe(res);
  } else {
    res.writeHead(404);
    res.end('404');
  }
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const browser = await chromium.launch({
  headless: true,
  args: [
    '--enable-webgl',
    '--use-gl=angle',
    '--use-angle=d3d11',
    '--ignore-gpu-blocklist',
    '--autoplay-policy=no-user-gesture-required'
  ]
});

const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const pageErrors = [];
const consoleErrors = [];
let cdnHits = 0;

page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('request', (req) => {
  const u = req.url();
  if (!u.startsWith(`http://127.0.0.1:${port}`) && !u.startsWith('data:') && !u.startsWith('blob:')) {
    cdnHits++;
  }
});

try {
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__gzLoop), { timeout: 20000 });

  // ── 1. Visual Max: Facade/Wet Asphalt Texture Detail + Layered SH2 Twilight Luma ──
  const visualReport = await page.evaluate(() => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    const loop = window.__gzLoop;
    loop.ui.renderTitleScreen();
    loop.setImmersionCamMode(false, { immediate: true });
    document.getElementById('menu-route-bakhmut')?.click();

    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const stepFrames = (n = 36) => {
      for (let i = 0; i < n; i++) {
        r._lastFrameMs = performance.now() - 32;
        r.render(s, loop.uiState);
      }
    };

    const grid = s.grid;
    const h = s.height || grid.length;
    const w = s.width || (grid[0]?.length || 0);
    const tileType = (x, y) => (x >= 0 && y >= 0 && x < w && y < h) ? (typeof grid[y][x] === 'string' ? grid[y][x] : grid[y][x]?.type) : 'out';
    const isWall = (x, y) => tileType(x, y) === 'building' || tileType(x, y) === 'urban_block';
    const squad = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');

    // Pick a narrow canyon alley flanked by buildings on both sides
    let alleyTile = { x: 2, y: 8, raw: 0 };
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const t = tileType(x, y);
        if (t !== 'road' && t !== 'grass') continue;
        const oppWalls = (isWall(x - 1, y) && isWall(x + 1, y)) || (isWall(x, y - 1) && isWall(x, y + 1));
        const raw = r3d._computeSquadCanyonFactor(s, { x, y });
        if (oppWalls && raw > alleyTile.raw) alleyTile = { x, y, raw };
      }
    }

    squad.x = alleyTile.x;
    squad.y = alleyTile.y;
    squad.ap = 8;
    loop.selectUnitById(squad.uid, { noCamera: true, silent: true });
    loop.enterSquadCam(squad.uid, { silent: true, noDiveSfx: true });
    if (r3d._squadCam) {
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 450;
    }
    stepFrames(48);

    // Sample real WebGL framebuffer pixels (meanLuma <= 55, centerLuma > edgeLuma, rich near-field texture contrast!)
    r3d._shFlashPulse = 0;
    r._lastFrameMs = performance.now() - 16;
    r.render(s, loop.uiState);
    const gl = r3d.gl;
    const cw = r3d.canvas.width;
    const ch = r3d.canvas.height;
    const px = new Uint8Array(cw * ch * 4);
    gl.readPixels(0, 0, cw, ch, gl.RGBA, gl.UNSIGNED_BYTE, px);

    let sumAll = 0, cntAll = 0;
    let sumCenter = 0, sumCenterSq = 0, cntCenter = 0;
    let sumEdge = 0, cntEdge = 0;
    for (let py = 0; py < ch; py += 2) {
      const ny = py / ch;
      for (let pxX = 0; pxX < cw; pxX += 2) {
        const nx = pxX / cw;
        const idx = (py * cw + pxX) * 4;
        const lum = 0.2126 * px[idx] + 0.7152 * px[idx + 1] + 0.0722 * px[idx + 2];
        sumAll += lum;
        cntAll++;
        if (nx >= 0.28 && nx <= 0.72 && ny >= 0.20 && ny <= 0.64) {
          sumCenter += lum;
          sumCenterSq += lum * lum;
          cntCenter++;
        } else if (nx <= 0.16 || nx >= 0.84 || ny >= 0.82) {
          sumEdge += lum;
          cntEdge++;
        }
      }
    }
    const meanLuma = +(sumAll / Math.max(1, cntAll)).toFixed(2);
    const centerLuma = +(sumCenter / Math.max(1, cntCenter)).toFixed(2);
    const edgeLuma = +(sumEdge / Math.max(1, cntEdge)).toFixed(2);
    const centerVar = Math.max(0, sumCenterSq / Math.max(1, cntCenter) - centerLuma * centerLuma);
    const centerLumaStd = +Math.sqrt(centerVar).toFixed(2);

    const texturesReady = Boolean(
      r3d.textures?.concreteTex &&
      r3d.textures?.concreteNorm &&
      r3d.textures?.asphaltTex &&
      r3d.textures?.asphaltNorm
    );
    const tel = r3d.getSquadCamTelemetry();
    const et = tel.eyeTile;
    const etType = et ? tileType(et.x, et.y) : null;
    const cut = et ? (r3d.getBuildingCutawayFactor?.(et.x, et.y) || 0) : 0;
    const clipCount = (etType === 'building' || etType === 'urban_block') && !(et.x === squad.x && et.y === squad.y) && cut < 0.45 ? 1 : 0;

    return {
      alleyTile,
      meanLuma,
      centerLuma,
      edgeLuma,
      centerLumaStd,
      texturesReady,
      clipCount,
      vboSubDataReady: Boolean(r3d.vfx?._vboAlpha && r3d.vfx?._vboAdd),
      idleArrows: r3d._lastRenderedArrowCount || 0
    };
  });

  // ── 2. Handheld Staff Map Inspection («в руках»): POI trigger, Inline SVG, Paper SFX + Mute, Esc/Space/Click ──
  const intelReport = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const squad = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    // Place an unsearched 'intel' POI directly under the active squad and search it
    loop.uiState.pois = [{
      id: 'poi_test_intel',
      x: squad.x,
      y: squad.y,
      kind: 'intel',
      nameKey: 'poi.knp',
      searched: false
    }];
    loop.sound?.setMuted?.(false);
    const audioBefore = loop.sound?.getPaperMapAudioState?.() || window.__gzSound?.getPaperMapAudioState?.() || null;

    const searchRes = loop.searchCurrentPoi(squad.uid);
    const openAfterPoi = Boolean(loop.ui.isIntelMapOpen?.());
    const modalEl = document.getElementById('intel-map-modal');
    const svgEl = document.getElementById('intel-map-svg');
    const svgPathCount = svgEl ? svgEl.querySelectorAll('path,rect,circle,ellipse,line,polygon').length : 0;
    const reopenBtnVisible = Boolean(document.getElementById('btn-squad-intel-map') && !document.getElementById('squad-intel-map-wrap')?.classList.contains('hidden'));
    const squadCamStillActiveOnOpen = Boolean(loop.renderer.renderer3d.isSquadCamActive());

    // Close via Escape
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
    const openAfterEsc = Boolean(loop.ui.isIntelMapOpen?.());
    const squadCamAfterEsc = Boolean(loop.renderer.renderer3d.isSquadCamActive());

    // Reopen via HUD button, then close via Space
    document.getElementById('btn-squad-intel-map')?.click();
    const openAfterReopenBtn = Boolean(loop.ui.isIntelMapOpen?.());
    const btnBlurred = document.activeElement?.id !== 'btn-squad-intel-map';
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));
    const openAfterSpace = Boolean(loop.ui.isIntelMapOpen?.());

    // Reopen and close via backdrop click
    document.getElementById('btn-squad-intel-map')?.click();
    const openBeforeBackdrop = Boolean(loop.ui.isIntelMapOpen?.());
    modalEl?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    const openAfterBackdrop = Boolean(loop.ui.isIntelMapOpen?.());
    const squadCamAfterBackdrop = Boolean(loop.renderer.renderer3d.isSquadCamActive());

    // Verify procedural paper rustle SFX played and strictly respects mute
    const soundObj = loop._soundEngine || loop.sound || null;
    // Also access via openIntelMap() return payload which directly exposes soundEngine.playPaperMapRustleSfx result!
    const openResUnmuted = loop.openIntelMap();
    const closeResUnmuted = loop.closeIntelMap();

    loop.toggleMute?.();
    const openResMuted = loop.openIntelMap();
    const closeResMuted = loop.closeIntelMap();
    loop.toggleMute?.(); // restore unmuted

    return {
      searchOk: Boolean(searchRes?.ok),
      openAfterPoi,
      hasInlineSvg: Boolean(svgEl && svgEl.tagName.toLowerCase() === 'svg'),
      svgPathCount,
      reopenBtnVisible,
      squadCamStillActiveOnOpen,
      openAfterEsc,
      squadCamAfterEsc,
      openAfterReopenBtn,
      btnBlurred,
      openAfterSpace,
      openBeforeBackdrop,
      openAfterBackdrop,
      squadCamAfterBackdrop,
      sfxPlayedWhenUnmuted: Boolean(openResUnmuted?.sfx?.played === true && closeResUnmuted?.sfx?.played === true),
      sfxBlockedWhenMuted: Boolean(openResMuted?.sfx?.played === false && openResMuted?.sfx?.muted === true && closeResMuted?.sfx?.played === false),
      audioBeforePresent: Boolean(audioBefore || soundObj)
    };
  });

  // ── 3. Layout, RU/EN Parity & Zero Overlaps across 1280x720, 1440x900, 1920x1080 ──
  const viewports = [
    { width: 1280, height: 720 },
    { width: 1440, height: 900 },
    { width: 1920, height: 1080 }
  ];
  const layoutResults = [];
  for (const vp of viewports) {
    await page.setViewportSize(vp);
    const res = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const rectsOverlap = (a, b) => {
        if (!a || !b || a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return false;
        return !(a.right <= b.left + 1 || a.left >= b.right - 1 || a.bottom <= b.top + 1 || a.top >= b.bottom - 1);
      };
      const checkLang = (lang) => {
        s.lang = lang;
        loop.ui.lang = lang;
        loop.ui.updateHud(s, loop.uiState);
        // Check reopen button overlaps against HUD
        const btn = document.getElementById('btn-squad-intel-map');
        const br = btn?.getBoundingClientRect();
        const obstacles = ['top-bar', 'bottom-bar', 'assault-weapon-dock', 'btn-squad-hq-beacon', 'selected-unit-card', 'minimap', 'hq-strip', 'side-panel'];
        const btnOverlaps = [];
        for (const oid of obstacles) {
          const el = document.getElementById(oid);
          if (!el || el.classList.contains('hidden')) continue;
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
          if (rectsOverlap(br, el.getBoundingClientRect())) btnOverlaps.push(oid);
        }
        const btnClipped = !br || br.width < 40 || br.top < 0 || br.left < 0 || br.right > window.innerWidth + 1 || br.bottom > window.innerHeight + 1;
        // Open modal & check sheet fits cleanly inside viewport + localized RU/EN text with zero raw keys
        loop.openIntelMap();
        const sheet = document.getElementById('intel-map-sheet');
        const sr = sheet?.getBoundingClientRect();
        const sheetClipped = !sr || sr.width < 300 || sr.top < 0 || sr.left < 0 || sr.right > window.innerWidth + 1 || sr.bottom > window.innerHeight + 1;
        const titleTxt = document.getElementById('intel-map-title')?.textContent?.trim() || '';
        const btnTxt = btn?.textContent?.trim() || '';
        const modalTxt = sheet?.textContent || '';
        const hasRawKey = modalTxt.includes('intel_map.') || btnTxt.includes('intel_map.');
        loop.closeIntelMap({ silent: true });
        return { lang, btnTxt, titleTxt, btnOverlaps, btnClipped, sheetClipped, hasRawKey };
      };
      return { ru: checkLang('ru'), en: checkLang('en') };
    });
    layoutResults.push({ vp, ...res });
  }

  // Verify static mouse hover drift remains strictly 0 after closing modal
  const hoverCheck = await page.evaluate(() => {
    const r3d = window.__gzLoop.renderer.renderer3d;
    const t0 = r3d.getSquadCamTelemetry();
    const base = t0.eye.slice();
    const cv = document.getElementById('game-canvas') || document.querySelector('#cv-wrap canvas');
    let maxDrift = 0;
    for (const [x, y] of [[280, 260], [640, 360], [900, 420], [420, 480]]) {
      cv?.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, buttons: 0, bubbles: true }));
      r3d._updateSquadCam(window.__gzLoop.state, window.__gzLoop.uiState, 32);
      const tc = r3d.getSquadCamTelemetry();
      const d = Math.hypot(tc.eye[0] - base[0], tc.eye[1] - base[1], tc.eye[2] - base[2]);
      if (d > maxDrift) maxDrift = d;
    }
    return { maxHoverDrift: +maxDrift.toFixed(6) };
  });

  const layoutOk = layoutResults.every((lr) =>
    ['ru', 'en'].every((lng) => {
      const c = lr[lng];
      return !c.hasRawKey && !c.btnClipped && !c.sheetClipped && c.btnOverlaps.length === 0 && c.titleTxt.length > 8 && c.btnTxt.length > 4;
    })
  );

  const checks = {
    texturesReady: visualReport.texturesReady === true,
    twilightMeanLumaOk: visualReport.meanLuma > 8 && visualReport.meanLuma <= 55,
    flashlightContrastOk: visualReport.centerLuma > visualReport.edgeLuma,
    nearTextureContrastOk: visualReport.centerLumaStd >= 8.0,
    clipCountZero: visualReport.clipCount === 0,
    hoverDriftZero: hoverCheck.maxHoverDrift < 1e-6,
    vboSubDataReady: visualReport.vboSubDataReady === true,
    idleArrowsZero: visualReport.idleArrows === 0,
    intelPoiOpensModal: intelReport.searchOk && intelReport.openAfterPoi && intelReport.reopenBtnVisible && intelReport.squadCamStillActiveOnOpen,
    inlineSvgDetailed: intelReport.hasInlineSvg && intelReport.svgPathCount >= 25,
    dismissEscSpaceClickOk:
      intelReport.openAfterEsc === false &&
      intelReport.squadCamAfterEsc === true &&
      intelReport.openAfterReopenBtn === true &&
      intelReport.btnBlurred === true &&
      intelReport.openAfterSpace === false &&
      intelReport.openBeforeBackdrop === true &&
      intelReport.openAfterBackdrop === false &&
      intelReport.squadCamAfterBackdrop === true,
    paperRustleSfxAndMuteOk: intelReport.sfxPlayedWhenUnmuted === true && intelReport.sfxBlockedWhenMuted === true,
    layoutRuEn3ViewportsOk: layoutOk,
    cdnHitsZero: cdnHits === 0,
    zeroErrors: pageErrors.length === 0 && consoleErrors.length === 0
  };

  const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
  console.log(JSON.stringify({ visualReport, intelReport, hoverCheck, layoutResults, cdnHits, pageErrors, consoleErrors, failed }, null, 2));

  if (failed.length > 0) {
    console.error('VISUAL_MAX_INTEL_FAIL:', failed.join(', '));
    process.exitCode = 1;
  } else {
    console.log('VISUAL_MAX_INTEL_PASS');
  }
} finally {
  await browser.close();
  server.close();
}
