import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const DIST_DIR = path.resolve(ROOT, 'dist');
const REFS_DIR = path.resolve(ROOT, '.research/refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  throw new Error('dist/index.html not found — run `node scripts/build_vkplay.mjs` before this gate');
}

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
  const urlPath = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const rel = urlPath === '/' ? '/index.html' : urlPath;
  const file = path.resolve(DIST_DIR, '.' + rel);
  if (!file.startsWith(DIST_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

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
    if (txt.includes('INVALID') || txt.includes('exception recovered') || m.type() === 'error') {
      console.error('[CONSOLE_ERR]', txt.slice(0, 500));
      errors.push(txt.slice(0, 500));
    }
  });

  const url = `http://127.0.0.1:${port}/?skipIntro=1&scenario=bakhmut&seed=245&autoTurns=7&maxTurns=20`;
  await page.goto(url, { waitUntil: 'load', timeout: 30000 });
  if (errors.length) throw Error(errors.join('\n'));

  // Select ШТ-2 (`uid = 4` on seed=245 Turn 8) and align FullOverview
  await page.evaluate(async () => {
    window.L = window.__gzLoop;
    window.S = L.state;
    window.R = L.renderer.renderer3d;
    window.U = L.uiState;
    const version = new URL(document.querySelector('script[type=module]').src).search;
    window.V = await import('/src/view/visibility.js' + version);
    const sht2Card = document.querySelector('#hud6a-squad-strip [data-callsign="ШТ-2"]');
    const sht2Uid = sht2Card ? Number(sht2Card.dataset.uid) : (S.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass')?.uid ?? S.selectedUnitId);
    S.selectedUnitId = sht2Uid;
    L._recomputeHighlights();
    L.renderer.alignCamera3DToFullOverview(S, true);
    L.ui.invalidateHud6aCache?.();
    L.ui.updateHud(S, U);
    L.renderer.render(S, U);
  });
  await wait(240);

  const auditHudLayout = async () => page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rectOf = (elOrId) => {
      const el = typeof elOrId === 'string' ? document.getElementById(elOrId) : elOrId;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        left: +r.left.toFixed(2),
        top: +r.top.toFixed(2),
        right: +r.right.toFixed(2),
        bottom: +r.bottom.toFixed(2),
        width: +r.width.toFixed(2),
        height: +r.height.toFixed(2)
      };
    };

    const rosterHdr = document.getElementById('hud6a-roster-hdr');
    const rosterHdrCs = rosterHdr ? getComputedStyle(rosterHdr) : null;
    const menuBtn = document.getElementById('hud6a-btn-menu');
    const turnEl = document.getElementById('hud6a-turn-status');
    const devBar = document.getElementById('dev-top-bar');
    const devBarCs = devBar ? getComputedStyle(devBar) : null;
    const devBarVisible = Boolean(devBar && !devBar.classList.contains('hidden') && devBarCs?.display !== 'none' && devBar.offsetWidth > 0);
    const devBarText = (devBar?.innerText || '').replace(/\s+/g, ' ').trim();

    const stripRect = rectOf('hud6a-squad-strip');
    const rosterHdrRect = rectOf(rosterHdr);
    const menuBtnRect = rectOf(menuBtn);
    const devBarRect = rectOf(devBar);
    const bcRect = rectOf('hud6a-bc');
    const brRect = rectOf('hud6a-br');
    const minimapRect = rectOf('hud6a-minimap');
    const cvRect = rectOf('hud6a-minimap-cv');
    const camRowRect = rectOf('hud6a-cam-dock');
    const rotLeftRect = rectOf('hud6a-dock-rot-left');
    const eyeBtnRect = rectOf('hud6a-cam-mode-btn');
    const rotRightRect = rectOf('hud6a-dock-rot-right');
    const endTurnRect = rectOf('hud6a-end-turn');

    // Empty "БК" / "AMMO" badges without numbers on ШТ / ПК cards
    const footCards = [...document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile')]
      .filter((c) => c.dataset.unitClass === 'ass' || c.dataset.unitClass === 'inf');
    const emptyBkBadges = [];
    for (const card of footCards) {
      const badge = card.querySelector('.hud6a-sq-ammo-badge');
      if (!badge || badge.classList.contains('hidden')) continue;
      const cs = getComputedStyle(badge);
      if (cs.display === 'none' || cs.visibility === 'hidden' || badge.offsetWidth <= 0) continue;
      const txt = (badge.textContent || '').trim();
      if (/^(БК|AMMO)$/i.test(txt)) {
        emptyBkBadges.push({ callsign: card.dataset.callsign, txt });
      }
    }

    // Bottom 9-slot belt & HQ Support order
    const visibleSlots = [...document.querySelectorAll('#hud6a-bc button.hud6a-sq-action')]
      .filter((b) => !b.classList.contains('hidden') && b.getBoundingClientRect().width > 0)
      .map((b) => b.id);
    const hqSlotOrder = [...document.querySelectorAll('#hud6a-hq .hud6a-hq-btn')]
      .filter((b) => !b.classList.contains('hidden') && b.getBoundingClientRect().width > 0)
      .map((b) => b.id);
    const satBtn = document.getElementById('hud6a-btn-satellite');
    const hasSatCadSvg = Boolean(satBtn?.querySelector('svg.hud6a-sat-cad-svg'));
    const satLbl = (document.getElementById('hud6a-btn-satellite-lbl')?.innerText || '').trim();
    const satSub = (document.getElementById('hud6a-btn-satellite-sub')?.innerText || '').trim();

    // Right-bottom console: headerless minimap, aerial palette, camera row, clean END TURN
    const minimapHeaderTexts = [...document.querySelectorAll('#hud6a-minimap *')]
      .filter((el) => el.id !== 'hud6a-minimap-cv' && el.offsetWidth > 0 && (el.innerText || '').trim().length > 0)
      .map((el) => el.innerText.trim());

    const cv = document.getElementById('hud6a-minimap-cv');
    const img = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
    let minimapBlueCyanPixels = 0;
    for (let i = 0; i < img.length; i += 4) {
      const r = img[i], b = img[i + 2];
      if (b - r > 12 && b > 28) minimapBlueCyanPixels++;
    }

    // Measure baked aerial base canvas contrast: intact ash-concrete roofs vs SE courtyard shadows vs wet asphalt
    const baseCv = L.ui._minimapAerialBaseCanvas;
    let roofMeanLuma = 0, shadowMeanLuma = 0, asphaltMeanLuma = 0;
    let roofN = 0, shadowN = 0, asphaltN = 0, baseBlueCyan = 0;
    if (baseCv) {
      const bImg = baseCv.getContext('2d').getImageData(0, 0, baseCv.width, baseCv.height).data;
      for (let i = 0; i < bImg.length; i += 4) {
        const r = bImg[i], g = bImg[i + 1], b = bImg[i + 2];
        if (b - r > 12 && b > 28) baseBlueCyan++;
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (r >= 72 && r <= 116 && g >= 74 && g <= 118 && b >= 66 && b <= 110 && Math.abs(r - g) <= 6) {
          roofMeanLuma += luma;
          roofN++;
        } else if (luma <= 15.5) {
          shadowMeanLuma += luma;
          shadowN++;
        } else if (r >= 22 && r <= 34 && g >= 23 && g <= 35 && b >= 22 && b <= 34 && Math.abs(r - b) <= 3) {
          asphaltMeanLuma += luma;
          asphaltN++;
        }
      }
    }
    roofMeanLuma = roofN > 0 ? +(roofMeanLuma / roofN).toFixed(2) : 0;
    shadowMeanLuma = shadowN > 0 ? +(shadowMeanLuma / shadowN).toFixed(2) : 0;
    asphaltMeanLuma = asphaltN > 0 ? +(asphaltMeanLuma / asphaltN).toFixed(2) : 0;
    const roofToShadowLumaDelta = +(roofMeanLuma - shadowMeanLuma).toFixed(2);

    const visibleEnemyCount = S.units.filter((u) => u.alive && u.team === 'enemy' && V.visibleToPlayer(S, u)).length;
    const unspottedMinimapEnemyDotsCount = Math.max(0, (L.ui._lastMinimapStats?.visibleEnemyDotsDrawn || 0) - visibleEnemyCount);

    const rotLeftText = (document.getElementById('hud6a-dock-rot-left')?.innerText || '').replace(/\s+/g, ' ').trim();
    const eyeBtn = document.getElementById('hud6a-cam-mode-btn');
    const eyeBtnText = (eyeBtn?.innerText || '').replace(/\s+/g, ' ').trim();
    const hasEyeSvg = Boolean(eyeBtn?.querySelector('svg.hud6a-eye-svg'));
    const eyeActive = Boolean(eyeBtn?.classList.contains('is-active'));
    const rotRightText = (document.getElementById('hud6a-dock-rot-right')?.innerText || '').replace(/\s+/g, ' ').trim();

    const endBtn = document.getElementById('hud6a-end-turn');
    const endTurnText = (endBtn?.innerText || '').replace(/\s+/g, ' ').trim();
    const endBeforeContent = endBtn ? getComputedStyle(endBtn, '::before').content : '';

    // Top-right clear quadrant & zero backdrop-filter across all HUD elements
    const trMinX = vw > 1600 ? 1500 : vw * 0.78;
    const trMaxY = vh > 900 ? 260 : vh * 0.25;
    const topRightHudHits = [];
    let backdropFilterUsed = false;
    for (const el of document.querySelectorAll('#hud-6a, #hud-6a *, #settings-modal, #settings-modal *')) {
      const cs = getComputedStyle(el);
      if ((cs.backdropFilter && cs.backdropFilter !== 'none') ||
          (cs.webkitBackdropFilter && cs.webkitBackdropFilter !== 'none')) {
        backdropFilterUsed = true;
      }
      if (!el.closest('#hud-6a')) continue;
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.01) continue;
      if (cs.pointerEvents === 'none') continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (r.right > trMinX && r.top < trMaxY) {
        topRightHudHits.push({ id: el.id || el.className, left: Math.round(r.left), top: Math.round(r.top) });
      }
    }

    // Major panel pairwise intersection check
    const panels = [
      ['roster-hdr', rosterHdrRect],
      ['dev-top-bar', devBarVisible ? devBarRect : null],
      ['squad-strip', stripRect],
      ['hud6a-bc', bcRect],
      ['hud6a-br', brRect]
    ].filter(([, r]) => r && r.width > 0 && r.height > 0);
    const overlaps = [];
    for (let i = 0; i < panels.length; i++) {
      for (let j = i + 1; j < panels.length; j++) {
        const [n1, a] = panels[i];
        const [n2, b] = panels[j];
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ox > 0.5 && oy > 0.5) overlaps.push([n1, n2, +ox.toFixed(1), +oy.toFixed(1)]);
      }
    }

    return {
      vw, vh,
      rosterHdrBg: rosterHdrCs?.backgroundColor || '',
      rosterHdrBefore: rosterHdr ? getComputedStyle(rosterHdr, '::before').content : '',
      rosterHdrAfter: rosterHdr ? getComputedStyle(rosterHdr, '::after').content : '',
      menuBtnText: (menuBtn?.innerText || '').trim(),
      hasBurgerSvg: Boolean(menuBtn?.querySelector('svg.hud6a-roster-menu-svg')),
      turnText: (turnEl?.innerText || '').trim(),
      devBarVisible,
      devBarText,
      rosterHdrRect,
      menuBtnRect,
      devBarRect,
      stripRect,
      bcRect,
      brRect,
      minimapRect,
      cvRect,
      camRowRect,
      rotLeftRect,
      eyeBtnRect,
      rotRightRect,
      endTurnRect,
      emptyBkBadgesCount: emptyBkBadges.length,
      emptyBkBadges,
      visibleSlots,
      hqSlotOrder,
      hasSatCadSvg,
      satLbl,
      satSub,
      minimapHeaderTextsCount: minimapHeaderTexts.length,
      minimapBlueCyanPixels: minimapBlueCyanPixels + baseBlueCyan,
      aerialContrast: { roofMeanLuma, shadowMeanLuma, asphaltMeanLuma, roofToShadowLumaDelta, roofN, shadowN, asphaltN },
      unspottedMinimapEnemyDotsCount,
      camRowControls: { rotLeftText, eyeBtnText, hasEyeSvg, eyeActive, rotRightText },
      endTurnText,
      endBeforeContent,
      topRightHudHits,
      backdropFilterUsed,
      overlaps
    };
  });

  // ── 1) Capture #1 & Audit 1920x1080 Approved HUD + Aerial Minimap ──
  const audit1080 = await auditHudLayout();
  const perfAndDraws = await page.evaluate(async () => {
    const gl = R.gl;
    L.renderer.render(S, U);
    const names = new Map();
    for (const [k, v] of R.cache._map) names.set(v.buf, k);
    const shadowProg = R.shaders?.shadow?.prog;
    const drawFn = gl.drawArrays;
    let staticDrawCount = 0;
    gl.drawArrays = function (...args) {
      if (!shadowProg || gl.getParameter(gl.CURRENT_PROGRAM) !== shadowProg) {
        const name = names.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING)) || '';
        if (name.startsWith('bldg:') || name.startsWith('bldg_cut:') ||
            (name.startsWith('terrain:') && name !== 'terrain:solidGroundDepth')) {
          staticDrawCount++;
        }
      }
      return drawFn.apply(this, args);
    };
    try { L.renderer.render(S, U); } finally { gl.drawArrays = drawFn; }

    const perf = await new Promise((resolve) => {
      const d = [];
      let prior;
      function tick(t) {
        if (prior != null) d.push(t - prior);
        prior = t;
        if (d.length < 90) return requestAnimationFrame(tick);
        d.sort((a, b) => a - b);
        resolve({
          n: 90,
          medianMs: +d[45].toFixed(3),
          p95FrameMs: +d[Math.ceil(90 * 0.95) - 1].toFixed(3)
        });
      }
      requestAnimationFrame(tick);
    });
    const gpu = gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
    return { gpu, staticDrawCount, perf };
  });
  await page.screenshot({ path: path.join(REFS_DIR, 'relhud1_1920x1080_approved_hud_aerial_minimap_d3d11.png') });

  // ── 2) Burger Menu `≡` -> Opens System Menu -> `Escape` Closes + `F3` Toggles `#dev-top-bar` ──
  await page.click('#hud6a-btn-menu');
  await wait(140);
  const menuOpened = await page.evaluate(() => L.ui.isSettingsOpen());
  await page.keyboard.press('Escape');
  await wait(140);
  const menuClosedByEsc = await page.evaluate(() => !L.ui.isSettingsOpen());

  await page.keyboard.press('F3');
  await wait(100);
  const devHiddenAfterF3 = await page.evaluate(() => document.getElementById('dev-top-bar')?.classList.contains('hidden'));
  await page.keyboard.press('F3');
  await wait(100);
  const devRestoredAfterF3 = await page.evaluate(() => !document.getElementById('dev-top-bar')?.classList.contains('hidden'));

  // ── 3) Bottom HQ `СПУТНИК` CAD Slot: Ready -> Click Launches Recon & Sets Cooldown `КД 2` + Refusal Toast on CD ──
  await page.evaluate(() => {
    S.hqSupport.player.hq_satellite.charges = Math.max(1, S.hqSupport.player.hq_satellite.charges || 0);
    S.hqSupport.player.hq_satellite.cooldownLeft = 0;
    L.ui.invalidateHud6aCache?.();
    L.ui.updateHud(S, U);
  });
  await wait(80);
  const satReadySub = await page.textContent('#hud6a-btn-satellite-sub');
  await page.click('#hud6a-hq #hud6a-btn-satellite');
  await wait(220);
  // Wait for satellite PiP if active to finish cleanly before testing CD refusal click
  await page.waitForFunction(() => !L._demo3dCtrl?.isActive?.(), null, { timeout: 10000 });
  await page.evaluate(() => L.ui.hideClickFeedback?.());
  await page.click('#hud6a-hq #hud6a-btn-satellite', { force: true });
  await wait(120);
  const satTriggered = await page.evaluate(() => {
    const fb = document.getElementById('click-feedback-toast');
    const fbVisible = Boolean(fb && !fb.classList.contains('hidden') && (fb.innerText || '').trim().length > 0);
    return {
      cooldownLeft: S.hqSupport.player.hq_satellite.cooldownLeft,
      subText: (document.getElementById('hud6a-btn-satellite-sub')?.innerText || '').trim(),
      isCdClass: document.getElementById('hud6a-btn-satellite')?.classList.contains('is-cd') || false,
      cdRefusalToastShown: fbVisible,
      cdRefusalToastText: (fb?.innerText || '').trim()
    };
  });
  await page.evaluate(() => {
    L.ui.hideClickFeedback?.();
    L.renderer.alignCamera3DToFullOverview(S, true);
    L.renderer.render(S, U);
  });
  await wait(180);

  // ── 4) Camera Console Row (`↶ Q` | `Eye V` | `E ↷`) + Minimap Pan + Capture #2 (`SquadCam` Active Eye V) ──
  const mmBox = await page.locator('#hud6a-minimap-cv').boundingBox();
  const zBeforePan = await page.evaluate(() => R.camera.goalZ);
  await page.mouse.click(mmBox.x + mmBox.width * 0.5, mmBox.y + mmBox.height * 0.20);
  await wait(220);
  const zAfterPan = await page.evaluate(() => R.camera.goalZ);
  await page.evaluate(() => L.renderer.alignCamera3DToFullOverview(S, true));
  await wait(140);

  const yaw0 = await page.evaluate(() => R.camera.goalYaw ?? R.camera.yaw);
  await page.click('#hud6a-dock-rot-left');
  await wait(180);
  const yawAfterLeft = await page.evaluate(() => R.camera.goalYaw ?? R.camera.yaw);
  await page.click('#hud6a-dock-rot-right');
  await wait(180);
  const yawAfterRight = await page.evaluate(() => R.camera.goalYaw ?? R.camera.yaw);

  // Click `Eye + V` to engage SquadCam and capture relhud2!
  await page.click('#hud6a-cam-mode-btn');
  await page.waitForFunction(() => L.isSquadCamActive() && R._squadCam?.phase === 'active', null, { timeout: 8000 });
  await wait(320);
  const squadCamState = await page.evaluate(() => ({
    squadCamActive: L.isSquadCamActive(),
    eyeBtnActive: document.getElementById('hud6a-cam-mode-btn')?.classList.contains('is-active') || false,
    eyeIrisStroke: getComputedStyle(document.querySelector('#hud6a-cam-mode-btn .hud6a-eye-iris')).stroke
  }));
  await page.screenshot({ path: path.join(REFS_DIR, 'relhud2_1920x1080_squadcam_active_eye_v_state_d3d11.png') });

  // Click `Eye + V` again to return to Overview
  await page.click('#hud6a-cam-mode-btn');
  await page.waitForFunction(() => !L.isSquadCamActive() && !R.isSquadCamEngaged?.(), null, { timeout: 8000 });
  await wait(240);

  // ── 5) 1280x720 (Windows 150% DPI) with ШТ-2 Selected (All 9 Slots) on RU & EN + Capture #3 ──
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => {
    const sht2Card = document.querySelector('#hud6a-squad-strip [data-callsign="ШТ-2"]');
    if (sht2Card) S.selectedUnitId = Number(sht2Card.dataset.uid);
    L._recomputeHighlights();
    L.renderer.alignCamera3DToFullOverview(S, true);
    L.ui.invalidateHud6aCache?.();
    L.ui.updateHud(S, U);
    L.renderer.render(S, U);
  });
  await wait(260);
  const audit720Ru = await auditHudLayout();
  await page.screenshot({ path: path.join(REFS_DIR, 'relhud3_1280x720_dpi150_9slots_clearance_d3d11.png') });

  await page.click('#hud6a-lang');
  await wait(200);
  const audit720En = await auditHudLayout();
  await page.click('#hud6a-lang');
  await wait(140);

  const report = {
    perfAndDraws,
    menuAndDevToggle: {
      devBarVisibleByDefault: audit1080.devBarVisible,
      menuOpened,
      menuClosedByEsc,
      devHiddenAfterF3,
      devRestoredAfterF3
    },
    satCheck: {
      readySub: satReadySub?.trim(),
      satTriggered
    },
    camControlsCheck: {
      minimapPanDeltaZ: +(zBeforePan - zAfterPan).toFixed(3),
      yaw0: +yaw0.toFixed(4),
      yawAfterLeft: +yawAfterLeft.toFixed(4),
      yawAfterRight: +yawAfterRight.toFixed(4),
      squadCamState
    },
    audit1080,
    audit720Ru,
    audit720En,
    consoleErrorsCount: errors.length
  };
  fs.writeFileSync(path.join(REFS_DIR, 'release_hud_aerial_minimap_audit_d3d11.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));

  // ── Strict Assertions ──
  assert.deepEqual(errors, []);
  assert.match(perfAndDraws.gpu, /Direct3D11/i);
  assert.equal(perfAndDraws.staticDrawCount, 64);
  assert.ok(perfAndDraws.perf.p95FrameMs <= 16.8, `p95FrameMs=${perfAndDraws.perf.p95FrameMs} > 16.8`);

  // 1) Left Transparent Header + Open Dev Panel
  assert.equal(audit1080.rosterHdrBg, 'rgba(0, 0, 0, 0)');
  assert.equal(audit1080.rosterHdrBefore, 'none');
  assert.equal(audit1080.rosterHdrAfter, 'none');
  assert.equal(audit1080.hasBurgerSvg, true);
  assert.equal(audit1080.menuBtnText, '');
  assert.equal(audit1080.turnText, 'ХОД 8 / 20');
  assert.ok(Math.abs(audit1080.rosterHdrRect.left - audit1080.stripRect.left) <= 2);
  assert.ok(Math.abs(audit1080.rosterHdrRect.right - audit1080.stripRect.right) <= 2);
  assert.equal(menuOpened, true);
  assert.equal(menuClosedByEsc, true);

  assert.equal(audit1080.devBarVisible, true, 'devBarVisibleByDefault must be true');
  assert.ok(audit1080.devBarRect.left - audit1080.rosterHdrRect.right >= 16, 'dev-top-bar must sit >= 16px right of roster header');
  assert.doesNotMatch(audit1080.devBarText, /РАУНД|СПУТНИК/);
  assert.match(audit1080.devBarText, /АВТОБОЙ/);
  assert.deepEqual(audit1080.topRightHudHits, []);
  assert.equal(devHiddenAfterF3, true);
  assert.equal(devRestoredAfterF3, true);
  assert.equal(audit1080.emptyBkBadgesCount, 0);

  // 2) Bottom 9-slot belt #hud6a-bc & CAD Satellite slot
  assert.equal(audit1080.visibleSlots.length, 9);
  assert.deepEqual(audit1080.hqSlotOrder, ['hud6a-btn-satellite', 'hud6a-hq-art', 'hud6a-hq-msl', 'hud6a-hq-sup']);
  assert.equal(audit1080.hasSatCadSvg, true);
  assert.equal(audit1080.satLbl, 'СПУТНИК');
  assert.equal(satReadySub?.trim(), 'ГОТОВ');
  assert.equal(satTriggered.cooldownLeft, 2);
  assert.equal(satTriggered.subText, 'КД 2');
  assert.equal(satTriggered.isCdClass, true);
  assert.equal(satTriggered.cdRefusalToastShown, true);

  // 3) Right-bottom monolithic console & baked aerial minimap
  assert.equal(audit1080.minimapHeaderTextsCount, 0);
  assert.equal(audit1080.minimapBlueCyanPixels, 0);
  assert.ok(audit1080.aerialContrast.roofToShadowLumaDelta >= 22, `roofToShadowLumaDelta=${audit1080.aerialContrast.roofToShadowLumaDelta} < 22`);
  assert.ok(audit1080.aerialContrast.roofMeanLuma - audit1080.aerialContrast.asphaltMeanLuma >= 22);
  assert.equal(audit1080.unspottedMinimapEnemyDotsCount, 0);
  assert.ok(Math.abs(zAfterPan - zBeforePan) > 2.5, 'Minimap click must pan 3D camera');
  assert.ok(Math.abs(yawAfterLeft - yaw0) > 0.1, '↶ Q must rotate camera');
  assert.ok(Math.abs(yawAfterRight - yawAfterLeft) > 0.1, 'E ↷ must rotate camera back');
  assert.equal(audit1080.camRowControls.hasEyeSvg, true);
  assert.equal(audit1080.camRowControls.eyeBtnText, 'V');
  assert.equal(squadCamState.squadCamActive, true);
  assert.equal(squadCamState.eyeBtnActive, true);
  assert.equal(audit1080.endTurnText, 'КОНЕЦ ХОДА');
  assert.equal(audit1080.endBeforeContent, 'none');
  assert.ok(Math.abs(audit1080.camRowRect.height - 32) <= 2, `camRowRect.height=${audit1080.camRowRect.height}`);
  assert.ok(Math.abs(audit1080.endTurnRect.height - 38) <= 2, `endTurnRect.height=${audit1080.endTurnRect.height}`);
  assert.ok(Math.abs(audit1080.minimapRect.width - audit1080.endTurnRect.width) <= 2);
  assert.equal(audit1080.backdropFilterUsed, false);
  assert.deepEqual(audit1080.overlaps, []);

  // 4) 1280x720 (Windows 150% DPI) 9-Slot Clearances on RU & EN
  for (const [tag, a] of [['720p-RU', audit720Ru], ['720p-EN', audit720En]]) {
    assert.equal(a.visibleSlots.length, 9, `${tag}: expected 9 slots`);
    assert.equal(a.backdropFilterUsed, false, `${tag}: backdropFilterUsed`);
    assert.deepEqual(a.overlaps, [], `${tag}: overlaps=${JSON.stringify(a.overlaps)}`);
    assert.deepEqual(a.topRightHudHits, [], `${tag}: topRightHudHits`);
    const leftGap = a.bcRect.left - a.stripRect.right;
    const rightGap = a.brRect.left - a.bcRect.right;
    const topGap = a.devBarRect.left - a.rosterHdrRect.right;
    assert.ok(leftGap >= 24, `${tag}: roster <-> #hud6a-bc gap=${leftGap} < 24`);
    assert.ok(rightGap >= 24, `${tag}: #hud6a-bc <-> right console gap=${rightGap} < 24`);
    assert.ok(topGap >= 16, `${tag}: roster header <-> #dev-top-bar gap=${topGap} < 16`);
  }
  assert.equal(audit720En.turnText, 'TURN 8 / 20');
  assert.equal(audit720En.satLbl, 'SATELLITE');
  assert.equal(audit720En.endTurnText, 'END TURN');

  console.log('[release-hud-aerial-minimap] PASS');
} finally {
  await browser?.close();
  server.close();
}
