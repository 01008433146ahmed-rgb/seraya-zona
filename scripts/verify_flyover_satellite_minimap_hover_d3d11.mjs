import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const SERVE_DIR = fs.existsSync(path.join(ROOT, 'dist', 'index.html')) ? path.resolve(ROOT, 'dist') : ROOT;
const REFS_DIR = path.resolve(ROOT, '.research/refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

const MIME = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav'
};

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const file = path.resolve(SERVE_DIR, '.' + (url === '/' ? '/index.html' : url));
  if (!file.startsWith(SERVE_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

let browser;
try {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;
  browser = await chromium.launch({
    headless: true,
    args: ['--use-angle=d3d11', '--enable-webgl']
  });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors = [];

  page.on('pageerror', (e) => {
    console.error('[PAGEERROR]', String(e));
    errors.push(String(e));
  });
  page.on('console', (m) => {
    const txt = m.text();
    if (txt.includes('INVALID') || m.type() === 'error') {
      console.error('[CONSOLE_ERR]', txt.slice(0, 500));
      errors.push(txt.slice(0, 500));
    }
  });

  await page.goto(`http://127.0.0.1:${port}/?skipIntro=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__gzLoop?.ui, null, { timeout: 60000 });
  const wait = (ms) => page.waitForTimeout(ms);

  // Pin deterministic seed and explicitly request the flyover so we test the real 2.6s cinematic glide
  await page.evaluate((seed) => {
    const start = __gzLoop.startMatch.bind(__gzLoop);
    __gzLoop.startMatch = (cfg) => start({
      ...cfg,
      rngSeed: seed,
      forceFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
    window.__measureFrames = (n) => new Promise((resolve) => {
      const d = [];
      let prior;
      function tick(t) {
        if (prior != null) d.push(t - prior);
        prior = t;
        if (d.length < n) return requestAnimationFrame(tick);
        d.sort((a, b) => a - b);
        resolve({
          n,
          medianMs: +d[n >> 1].toFixed(3),
          p95FrameMs: +d[Math.ceil(n * 0.95) - 1].toFixed(3),
          maxMs: +d[d.length - 1].toFixed(3)
        });
      }
      requestAnimationFrame(tick);
    });
    window.__measureEyeDrift = (frames = 45) => new Promise((resolve) => {
      const cam = __gzLoop.renderer?.renderer3d?.camera;
      if (!cam) return resolve(999);
      const e0 = [...cam.eyePos];
      let maxDrift = 0;
      let k = 0;
      function step() {
        const e = cam.eyePos;
        const dist = Math.hypot(e[0] - e0[0], e[1] - e0[1], e[2] - e0[2]);
        if (dist > maxDrift) maxDrift = dist;
        if (++k < frames) return requestAnimationFrame(step);
        resolve(+maxDrift.toFixed(6));
      }
      requestAnimationFrame(step);
    });
  }, 23366);

  // 1. Launch Battle from Main Menu -> Prestart Deploy -> Verify Live 2.6s Flyover & Turn 1 Banner
  await page.click('#menu-route-bakhmut', { timeout: 10000 });
  await page.click('#pst-deploy-btn', { timeout: 10000 });
  await page.waitForFunction(() => __gzLoop.inGame && __gzLoop.renderer?.isPreBattleFlyoverActive?.(), null, { timeout: 15000 });

  const flyStartSample = await page.evaluate(() => {
    const r3 = __gzLoop.renderer.renderer3d;
    const cam = r3.camera;
    return {
      gpu: r3.gl.getParameter(r3.gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
      flyActive: r3.isPreBattleFlyoverActive(),
      totalSec: r3.flyover.totalSec,
      elapsedSec: +r3.flyover.elapsedSec.toFixed(3),
      eyeY: +cam.eyePos[1].toFixed(3),
      dist: +cam.distance.toFixed(3),
      targetZ: +cam.targetZ.toFixed(3)
    };
  });
  console.log('flyStartSample:', flyStartSample);
  assert.match(flyStartSample.gpu, /GTX 1080 Ti.*Direct3D11/);
  assert.equal(flyStartSample.flyActive, true);
  assert.equal(flyStartSample.totalSec, 2.6);
  assert.ok(flyStartSample.eyeY >= 20.0, `Expected high command flyover eyeY >= 20m, got ${flyStartSample.eyeY}`);

  // Wait for final phase of 2.6s flyover where [ ХОД 1 • СЕКТОР С-4 ] banner appears
  await page.waitForFunction(() => {
    const tb = document.getElementById('hud6a-turn-banner');
    return tb && !tb.classList.contains('hidden') && tb.classList.contains('is-visible');
  }, null, { timeout: 5000 });
  await wait(240); // Let 220ms CSS opacity fade-in reach 1.0

  const bannerAudit = await page.evaluate(() => {
    const tb = document.getElementById('hud6a-turn-banner');
    const title = document.getElementById('hud6a-tb-title')?.textContent?.trim() || '';
    const sub = document.getElementById('hud6a-tb-sub')?.textContent?.trim() || '';
    const cs = getComputedStyle(tb);
    const afterCs = getComputedStyle(tb, '::after');
    return {
      title,
      sub,
      opacity: +parseFloat(cs.opacity).toFixed(2),
      bracketOpacity: +parseFloat(afterCs.opacity).toFixed(2),
      backdropFilter: cs.backdropFilter
    };
  });
  console.log('bannerAudit:', bannerAudit);
  assert.equal(bannerAudit.title, 'ХОД 1 • СЕКТОР С-4');
  assert.ok(bannerAudit.opacity >= 0.9, `Turn 1 banner opacity too low: ${bannerAudit.opacity}`);
  assert.ok(bannerAudit.bracketOpacity >= 0.9, `Turn 1 banner [ ] brackets missing: ${bannerAudit.bracketOpacity}`);
  assert.equal(bannerAudit.backdropFilter, 'none');

  await page.screenshot({ path: path.join(REFS_DIR, 'fin4_turn1_flyover_banner_d3d11.png') });

  // Wait for 2.6s flyover to finish naturally and verify dead-still camera (hoverEyeDrift === 0)
  await page.waitForFunction(() => !__gzLoop.renderer?.isPreBattleFlyoverActive?.(), null, { timeout: 5000 });
  await wait(120);
  const flyEndSample = await page.evaluate(async () => {
    const r3 = __gzLoop.renderer.renderer3d;
    const cam = r3.camera;
    const hoverEyeDrift = await window.__measureEyeDrift(45);
    return {
      flyActive: r3.isPreBattleFlyoverActive(),
      eyeY: +cam.eyePos[1].toFixed(3),
      dist: +cam.distance.toFixed(3),
      hoverEyeDrift
    };
  });
  console.log('flyEndSample:', flyEndSample);
  assert.equal(flyEndSample.flyActive, false);
  assert.ok(flyStartSample.eyeY - flyEndSample.eyeY >= 6.0, 'Camera must descend smoothly from high vantage to Overview');
  assert.equal(flyEndSample.hoverEyeDrift, 0, `Expected hoverEyeDrift === 0, got ${flyEndSample.hoverEyeDrift}`);

  // 2. Verify ТАКТИКА Modal (#settings-modal): relocated ЗВУК toggle, smoky glass rgba(12,16,20,0.78), [ ] brackets, 0 backdrop-filter, & [ НОВЫЙ БОЙ ] skip via Space
  await page.click('#hud6a-ai-mode-btn');
  await wait(120);
  const tacticsModalAudit = await page.evaluate(() => {
    const modal = document.getElementById('settings-modal');
    const box = modal?.querySelector('.settings-box');
    const sndInTopBar = document.querySelector('#hud6a-ai-bar #hud6a-btn-sound');
    const sndInModal = document.querySelector('#settings-modal #hud6a-btn-sound');
    const boxCs = box ? getComputedStyle(box) : null;
    const boxAfter = box ? getComputedStyle(box, '::after') : null;
    const anyBlur = [...document.querySelectorAll('#hud-6a, #hud-6a *, #settings-modal, #settings-modal *')]
      .some((el) => el.offsetWidth > 0 && getComputedStyle(el).backdropFilter !== 'none');
    return {
      modalOpen: Boolean(modal && !modal.classList.contains('hidden')),
      title: document.getElementById('set-title')?.textContent?.trim() || '',
      sndRemovedFromTopBar: sndInTopBar === null,
      sndPresentInModal: Boolean(sndInModal && sndInModal.offsetWidth > 0),
      sndLabelBefore: document.getElementById('hud6a-btn-sound-lbl')?.textContent?.trim() || '',
      boxBg: boxCs?.backgroundImage || boxCs?.backgroundColor || '',
      boxBgColor: boxCs?.backgroundColor || '',
      bracketOpacity: boxAfter ? +parseFloat(boxAfter.opacity).toFixed(2) : 0,
      backdropFilterUsed: anyBlur
    };
  });
  console.log('tacticsModalAudit:', tacticsModalAudit);
  assert.equal(tacticsModalAudit.modalOpen, true);
  assert.equal(tacticsModalAudit.sndRemovedFromTopBar, true);
  assert.equal(tacticsModalAudit.sndPresentInModal, true);
  assert.equal(tacticsModalAudit.sndLabelBefore, 'ЗВУК: ВКЛ');
  assert.ok(tacticsModalAudit.bracketOpacity >= 0.9);
  assert.equal(tacticsModalAudit.backdropFilterUsed, false);

  // Toggle sound off and back on inside ТАКТИКА modal
  await page.click('#settings-modal #hud6a-btn-sound');
  assert.equal(await page.textContent('#hud6a-btn-sound-lbl'), 'ЗВУК: ВЫКЛ');
  await page.click('#settings-modal #hud6a-btn-sound');
  assert.equal(await page.textContent('#hud6a-btn-sound-lbl'), 'ЗВУК: ВКЛ');

  // Click НОВЫЙ БОЙ inside ТАКТИКА modal -> verify flyover restarts -> press Space to instant-finish into Overview
  await page.click('#set-new-battle-btn');
  await page.waitForFunction(() => __gzLoop.renderer?.isPreBattleFlyoverActive?.(), null, { timeout: 5000 });
  await wait(160);
  await page.keyboard.press('Space');
  await wait(120);
  const afterSkipAudit = await page.evaluate(async () => ({
    flyActive: __gzLoop.renderer.isPreBattleFlyoverActive(),
    bannerVisible: !document.getElementById('hud6a-turn-banner').classList.contains('hidden'),
    hoverEyeDrift: await window.__measureEyeDrift(30)
  }));
  console.log('afterSkipAudit:', afterSkipAudit);
  assert.equal(afterSkipAudit.flyActive, false);
  assert.equal(afterSkipAudit.bannerVisible, true);
  assert.equal(afterSkipAudit.hoverEyeDrift, 0);

  // Wait for Turn 1 banner & any initial radio banner to settle so top screen is clear
  await wait(2200);

  // 3. Verify Bottom HQ СПУТНИК CAD Card, EN/RU zero-clipping parity, & Headerless Baked Aerial Drone Minimap
  const satAndMinimapBefore = await page.evaluate(() => {
    const satBtn = document.querySelector('#hud6a-hq #hud6a-btn-satellite');
    const satLbl = document.getElementById('hud6a-btn-satellite-lbl')?.textContent?.trim() || '';
    const satSub = document.getElementById('hud6a-btn-satellite-sub')?.textContent?.trim() || '';
    const hasSatCadSvg = Boolean(satBtn?.querySelector('svg.hud6a-sat-cad-svg'));
    const mm = document.getElementById('hud6a-minimap');
    const mmHeaderAbsent = !document.getElementById('hud6a-mm-hdr') && !document.getElementById('hud6a-mm-scan-lbl');
    const mmCs = getComputedStyle(mm);
    const endTurnEl = document.getElementById('hud6a-end-turn');
    const mmBrackets = +parseFloat(getComputedStyle(endTurnEl, '::after').opacity).toFixed(2);
    const cv = document.getElementById('hud6a-minimap-cv');
    const ctx = cv.getContext('2d');
    const img = ctx.getImageData(0, 0, cv.width, cv.height).data;
    let darkGraphiteCount = 0;
    let oliveBldgCount = 0;
    let amberFireCount = 0;
    let greenAllyCount = 0;
    let legacyBlueCount = 0;
    for (let i = 0; i < img.length; i += 4) {
      const r = img[i], g = img[i + 1], b = img[i + 2];
      if (r >= 6 && r <= 44 && g >= 7 && g <= 48 && b >= 6 && b <= 42 && b <= r + 8) darkGraphiteCount++;
      if (r >= 58 && r <= 122 && g >= 60 && g <= 124 && b >= 52 && b <= 114 && Math.abs(r - g) <= 10 && b <= r + 4) oliveBldgCount++;
      if (r >= 175 && g >= 105 && b <= 95 && r > b + 80) amberFireCount++;
      if (g >= 135 && r >= 110 && r <= 190 && b >= 70 && b <= 140 && g > b + 28) greenAllyCount++;
      if (b > r + 12 && b > 32) legacyBlueCount++;
    }
    const labels = document.querySelectorAll('#hud6a-squad-strip .hud6a-bp-cs,#hud6a-bc .hud6a-tile-lbl,#hud6a-br .hud6a-end-lbl,#hud6a-ai-bar button');
    const clippedRu = [...labels].filter((l) => l.offsetWidth && (l.scrollWidth > l.clientWidth + 1 || l.scrollHeight > l.clientHeight + 1)).map((l) => l.textContent.trim());
    return {
      satInHqBar: Boolean(satBtn && satBtn.offsetWidth > 0 && hasSatCadSvg),
      satLbl,
      satSub,
      satReady: satBtn?.classList.contains('is-ready') || false,
      mmHeaderAbsent,
      mmBgColor: mmCs.backgroundColor,
      mmBrackets,
      darkGraphiteCount,
      oliveBldgCount,
      amberFireCount,
      greenAllyCount,
      legacyBlueCount,
      clippedRu
    };
  });
  console.log('satAndMinimapBefore:', satAndMinimapBefore);
  assert.equal(satAndMinimapBefore.satInHqBar, true);
  assert.equal(satAndMinimapBefore.satLbl, 'СПУТНИК');
  assert.equal(satAndMinimapBefore.satSub, 'ГОТОВ');
  assert.equal(satAndMinimapBefore.satReady, true);
  assert.equal(satAndMinimapBefore.mmHeaderAbsent, true);
  assert.ok(satAndMinimapBefore.mmBrackets >= 0.8);
  assert.ok(satAndMinimapBefore.darkGraphiteCount > 4000, 'Minimap dark asphalt/shadow background missing');
  assert.ok(satAndMinimapBefore.oliveBldgCount > 1500, 'Minimap ash-concrete roofs missing');
  assert.ok(satAndMinimapBefore.amberFireCount >= 4, 'Minimap amber active fire dots missing');
  assert.ok(satAndMinimapBefore.greenAllyCount >= 12, 'Minimap light-olive friendly markers missing');
  assert.equal(satAndMinimapBefore.legacyBlueCount, 0, `Blue/cyan pixels found on minimap: ${satAndMinimapBefore.legacyBlueCount}`);
  assert.deepEqual(satAndMinimapBefore.clippedRu, []);

  // Quick EN check for SATELLITE / READY & zero clipping
  await page.click('#hud6a-lang');
  await wait(150);
  const enCheck = await page.evaluate(() => {
    const labels = document.querySelectorAll('#hud6a-squad-strip .hud6a-bp-cs,#hud6a-bc .hud6a-tile-lbl,#hud6a-br .hud6a-end-lbl,#hud6a-ai-bar button');
    const clippedEn = [...labels].filter((l) => l.offsetWidth && (l.scrollWidth > l.clientWidth + 1 || l.scrollHeight > l.clientHeight + 1)).map((l) => l.textContent.trim());
    return {
      satLblEn: document.getElementById('hud6a-btn-satellite-lbl')?.textContent?.trim() || '',
      satSubEn: document.getElementById('hud6a-btn-satellite-sub')?.textContent?.trim() || '',
      clippedEn
    };
  });
  console.log('enCheck:', enCheck);
  assert.equal(enCheck.satLblEn, 'SATELLITE');
  assert.equal(enCheck.satSubEn, 'READY');
  assert.deepEqual(enCheck.clippedEn, []);
  await page.click('#hud6a-lang');
  await wait(150);

  // Test minimap click-to-pan camera, then re-align to Overview
  const mmBox = await page.locator('#hud6a-minimap-cv').boundingBox();
  const zBeforePan = await page.evaluate(() => __gzLoop.renderer.renderer3d.camera.goalZ);
  await page.mouse.click(mmBox.x + mmBox.width * 0.5, mmBox.y + mmBox.height * 0.24);
  await wait(220);
  const zAfterPan = await page.evaluate(() => __gzLoop.renderer.renderer3d.camera.goalZ);
  assert.ok(Math.abs(zAfterPan - zBeforePan) > 2.5, `Minimap click must pan camera (before=${zBeforePan}, after=${zAfterPan})`);
  await page.evaluate(() => {
    __gzLoop.renderer.renderer3d.applyScenarioInitialOverviewPose(__gzLoop.state, true);
  });
  await wait(120);

  // Trigger СПУТНИК sector pulse from bottom HQ Support bar!
  await page.click('#hud6a-hq #hud6a-btn-satellite');
  await wait(160);
  const satAfterClick = await page.evaluate(() => {
    const hqSt = __gzLoop.state.hqSupport?.player?.hq_satellite || {};
    return {
      satLbl: document.getElementById('hud6a-btn-satellite-lbl')?.textContent?.trim() || '',
      satSub: document.getElementById('hud6a-btn-satellite-sub')?.textContent?.trim() || '',
      cooldownLeft: hqSt.cooldownLeft,
      charges: hqSt.charges,
      scanActive: (__gzLoop.ui._minimapSatScanStartMs || 0) > 0,
      toastText: document.getElementById('cft-title')?.textContent?.trim() || '',
      toastVisible: !document.getElementById('click-feedback-toast')?.classList.contains('hidden')
    };
  });
  console.log('satAfterClick:', satAfterClick);
  assert.equal(satAfterClick.cooldownLeft, 2);
  assert.equal(satAfterClick.satLbl, 'СПУТНИК');
  assert.equal(satAfterClick.satSub, 'КД 2');
  assert.equal(satAfterClick.scanActive, true);
  assert.equal(satAfterClick.toastVisible, true);
  assert.match(satAfterClick.toastText, /СПУТНИК/);

  // Re-frame full front Overview so both southern grey move plates & newly spotted northern contacts are in view
  await page.evaluate(() => {
    __gzLoop.renderer.alignCamera3DToFront(__gzLoop.state, true);
  });
  await wait(160);

  // 4. Verify 3D Map Unit Hover does NOT open dossier card, whereas Left Roster Column Hover DOES open dossier at left ~ 246px!
  const allyScreenPt = await page.evaluate(() => {
    const s = __gzLoop.state;
    const r3 = __gzLoop.renderer.renderer3d;
    const u = s.units.find((x) => x && x.alive && x.team === 'player' && x.uid === s.selectedUnitId) || s.units.find((x) => x && x.alive && x.team === 'player');
    const proj = r3.camera.projectToScreen((u.x + 0.5) * 2.0, 0.8, (u.y + 0.5) * 2.0, window.innerWidth, window.innerHeight);
    return { uid: u.uid, gx: u.x, gy: u.y, x: Math.round(proj.x), y: Math.round(proj.y) };
  });
  await page.mouse.move(allyScreenPt.x, allyScreenPt.y);
  await wait(260);
  const canvasHoverAudit = await page.evaluate(() => {
    const hc = document.getElementById('hud6a-unit-hover-card');
    const rosterTiles = [...document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile')];
    const activeBrackets = rosterTiles.filter((el) => parseFloat(getComputedStyle(el, '::after').opacity) > 0);
    const redBorders = rosterTiles.filter((el) => {
      const cs = getComputedStyle(el);
      const bCs = getComputedStyle(el, '::before');
      return (cs.borderTopWidth !== '0px' && cs.borderTopColor.includes('217')) ||
        (bCs.display !== 'none' && bCs.content !== 'none' && bCs.backgroundColor.includes('217'));
    });
    return {
      hoverCardHiddenOn3dMap: Boolean(hc && hc.classList.contains('hidden')),
      activeRosterBracketsCount: activeBrackets.length,
      redBordersCount: redBorders.length
    };
  });
  console.log('canvasHoverAudit:', canvasHoverAudit);
  assert.equal(canvasHoverAudit.hoverCardHiddenOn3dMap, true, 'Hover dossier MUST stay hidden when hovering 3D map!');
  assert.equal(canvasHoverAudit.activeRosterBracketsCount, 1);
  assert.equal(canvasHoverAudit.redBordersCount, 0);

  // Now hover a squad card in the left roster column (#hud6a-squad-strip) -> dossier card opens at left ~ 246px!
  await page.hover('#hud6a-squad-strip [data-callsign="ТНК-1"]');
  await wait(200);
  const rosterHoverAudit = await page.evaluate(() => {
    const hc = document.getElementById('hud6a-unit-hover-card');
    const r = hc.getBoundingClientRect();
    const afterOpacity = +parseFloat(getComputedStyle(hc, '::after').opacity).toFixed(2);
    return {
      visible: !hc.classList.contains('hidden') && r.width > 200,
      left: Math.round(r.left),
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      width: Math.round(r.width),
      callsign: hc.querySelector('.hud6a-hc-cs')?.textContent?.trim() || '',
      weapon: hc.querySelector('.hud6a-hc-wpn-name')?.textContent?.trim() || '',
      bracketOpacity: afterOpacity,
      backdropFilterUsed: [...document.querySelectorAll('#hud-6a, #hud-6a *')].some((el) => el.offsetWidth > 0 && getComputedStyle(el).backdropFilter !== 'none')
    };
  });
  console.log('rosterHoverAudit:', rosterHoverAudit);
  assert.equal(rosterHoverAudit.visible, true);
  assert.ok(Math.abs(rosterHoverAudit.left - 246) <= 4, `Expected dossier card left ~ 246px, got ${rosterHoverAudit.left}`);
  assert.ok(rosterHoverAudit.top >= 48 && rosterHoverAudit.bottom <= 1070, `Dossier card out of 1080p vertical bounds: top=${rosterHoverAudit.top}, bottom=${rosterHoverAudit.bottom}`);
  assert.equal(rosterHoverAudit.callsign, 'ТНК-1');
  assert.ok(rosterHoverAudit.bracketOpacity >= 0.85);
  assert.equal(rosterHoverAudit.backdropFilterUsed, false);

  await page.screenshot({ path: path.join(REFS_DIR, 'fin4_new_minimap_satellite_left_hover_d3d11.png') });

  // Move mouse back onto 3D map -> dossier closes immediately
  await page.mouse.move(960, 540);
  await wait(160);
  assert.equal(await page.evaluate(() => document.getElementById('hud6a-unit-hover-card').classList.contains('hidden')), true);

  // 5. Final Render Budget & Performance Gate (staticDrawCount === 64 at full-sector front Overview, p95FrameMs <= 16.8ms)
  await page.evaluate(() => {
    __gzLoop.renderer.alignCamera3DToFront(__gzLoop.state, true);
  });
  await page.evaluate(() => window.__measureFrames(45));
  const perf = await page.evaluate(() => {
    const r3 = __gzLoop.renderer.renderer3d;
    const gl = r3.gl;
    const calls = {}, names = new Map();
    for (const [k, v] of r3.cache._map) names.set(v.buf, k);
    const origDraw = gl.drawArrays;
    gl.drawArrays = function (...args) {
      const name = names.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING)) || '?';
      const key = name.startsWith('terrain:') ? name : name.split(':')[0];
      calls[key] = (calls[key] || 0) + 1;
      return origDraw.apply(this, args);
    };
    try {
      __gzLoop.renderer.render(__gzLoop.state, __gzLoop.uiState || {});
    } finally {
      gl.drawArrays = origDraw;
    }
    const staticDrawCount = Object.entries(calls).reduce(
      (a, [k, v]) => a + Number(k === 'bldg' || (k.startsWith('terrain:') && k !== 'terrain:solidGroundDepth')) * v,
      0
    );
    return window.__measureFrames(120).then((f) => ({ ...f, staticDrawCount }));
  });
  console.log('perf:', perf);
  assert.equal(perf.staticDrawCount, 64, `Expected staticDrawCount === 64, got ${perf.staticDrawCount}`);
  assert.ok(perf.p95FrameMs <= 16.8, `Expected p95FrameMs <= 16.8ms, got ${perf.p95FrameMs}`);
  assert.equal(errors.length, 0, `Unexpected runtime errors: ${JSON.stringify(errors)}`);

  console.log('STEP 4/5 D3D11 VERIFICATION PASSED!');
} finally {
  await browser?.close();
  server.close();
}
