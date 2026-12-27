import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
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
  '.ogg': 'audio/ogg'
};

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const file = path.resolve(ROOT, '.' + (url === '/' ? '/index.html' : url));
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

function rectsOverlap(a, b) {
  if (!a || !b || a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return false;
  return a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
}

let browser;
try {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;
  browser = await chromium.launch({
    headless: true,
    args: ['--use-angle=d3d11', '--enable-webgl']
  });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await context.newPage();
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

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__gzLoop?.ui, null, { timeout: 60000 });
  const wait = (ms) => page.waitForTimeout(ms);

  await page.evaluate((seed) => {
    const start = __gzLoop.startMatch.bind(__gzLoop);
    __gzLoop.startMatch = (cfg) => start({
      ...cfg,
      rngSeed: seed,
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
  }, 23366);

  await page.click('#menu-route-bakhmut', { timeout: 10000 });
  await page.click('#pst-deploy-btn', { timeout: 10000 });
  await page.waitForFunction(() => __gzLoop.inGame && __gzLoop.state.units.length > 10, null, { timeout: 30000 });

  await page.evaluate(() => {
    window.L = __gzLoop;
    window.R = L.renderer.renderer3d;
    window.S = L.state;
    if (R.flyover?.active) R.flyover.cancel();
    if (document.getElementById('battle-guide-modal')?.offsetWidth) {
      document.getElementById('bguide-battle-btn')?.click();
    }
    L.toggleGlobalBuildingCutaway?.(false);
    L._clearSelectionAndPreviews?.();
    L.renderer.alignCamera3DToFront(L.state, true);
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
  });

  await page.mouse.move(10, 10);
  await wait(1100);

  const gpuInfo = await page.evaluate(() => ({
    lang: S.lang,
    fov: R.camera.fovDeg,
    gpu: R.gl.getParameter(R.gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
  }));
  assert.match(gpuInfo.gpu, /GTX 1080 Ti.*Direct3D11/);
  assert.equal(gpuInfo.lang, 'ru');

  // Map unit UIDs from #hud6a-squad-strip in RU + locate HQ bunker at (8, 13)
  const targetUnits = await page.evaluate(() => {
    const byRuCallsign = new Map();
    for (const btn of document.querySelectorAll('#hud6a-squad-strip button[data-uid]')) {
      byRuCallsign.set(btn.dataset.callsign, Number(btn.dataset.uid));
    }
    const hq = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker');
    return {
      tnk1: byRuCallsign.get('ТНК-1'),
      apc: byRuCallsign.get('БТР'),
      mor1: byRuCallsign.get('МН-1'),
      fpv1: byRuCallsign.get('БПЛА-1'),
      ew: byRuCallsign.get('РЭБ'),
      hq: hq ? hq.uid : null,
      hqTile: hq ? [hq.x, hq.y] : null,
      ass2: byRuCallsign.get('ШТ-2'),
      inf1: byRuCallsign.get('ПК-1')
    };
  });
  for (const [k, v] of Object.entries(targetUnits)) {
    assert.ok(v != null, `Missing target unit ${k}`);
  }
  assert.deepEqual(targetUnits.hqTile, [8, 13], 'HQ Bunker must be at (8, 13)');

  // Helper: project a tile onto exposed #game-canvas (panning slightly if occluded by bottom island) and move real mouse
  async function hoverTileOnCanvas(gx, gy) {
    const pt = await page.evaluate(([tx, ty]) => {
      L._clearSelectionAndPreviews?.();
      const tryFindScreenPt = () => {
        const base = L.renderer.projectTileToScreen(S, tx, ty, 0.04);
        if (!base || !base.visible) return null;
        const offsets = [
          [0, 0], [0, -6], [0, 6], [-8, 0], [8, 0],
          [0, -12], [-12, -6], [12, -6], [0, 12]
        ];
        for (const [dx, dy] of offsets) {
          const sx = Math.round(base.x + dx);
          const sy = Math.round(base.y + dy);
          if (sx < 165 || sx > 1890 || sy < 56 || sy > 948) continue;
          const topEl = document.elementFromPoint(sx, sy);
          if (!topEl || topEl.id !== 'game-canvas') continue;
          const hit = L._resolveAdviceAwareTile(sx, sy, true);
          if (hit && hit.x === tx && hit.y === ty) {
            return { sx, sy };
          }
        }
        return null;
      };

      L.renderer.alignCamera3DToFront(S, true);
      L.renderer.render(S, L.uiState || {});
      let found = tryFindScreenPt();
      if (!found) {
        // Nudge camera target toward tile so bottom-row units (e.g. y=13 behind #hud6a-bc) project onto open canvas
        const wx = (tx + 0.5) * 2.0;
        const wz = (ty + 0.5) * 2.0;
        R.camera.targetX = R.camera.targetX * 0.45 + wx * 0.55;
        R.camera.targetZ = R.camera.targetZ * 0.45 + (wz - 2.2) * 0.55;
        R.camera.updateMatrices?.(1920, 1080);
        L.renderer.render(S, L.uiState || {});
        found = tryFindScreenPt();
      }
      return found;
    }, [gx, gy]);

    assert.ok(pt, `Could not find exposed #game-canvas hover pixel for tile (${gx}, ${gy})`);
    await page.mouse.move(pt.sx, pt.sy);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await wait(60);
    return pt;
  }

  async function hoverUnitByUid(uid) {
    const coords = await page.evaluate((id) => {
      const u = S.units.find((x) => x && x.uid === id);
      return u ? { x: u.x, y: u.y, typeId: u.typeId } : null;
    }, uid);
    assert.ok(coords, `Unit uid=${uid} not found`);
    const pt = await hoverTileOnCanvas(coords.x, coords.y);
    const snap = await page.evaluate(async () => {
      const card = document.getElementById('hud6a-unit-hover-card');
      const roster = document.getElementById('hud6a-squad-strip')?.getBoundingClientRect()?.toJSON() || null;
      const island = document.getElementById('hud6a-bc')?.getBoundingClientRect()?.toJSON() || null;
      const topBar = document.getElementById('hud6a-ai-bar')?.getBoundingClientRect()?.toJSON() || null;
      const visible = Boolean(card && !card.classList.contains('hidden') && card.offsetWidth > 0);
      const visImgs = card ? [...card.querySelectorAll('img')].filter((i) => !i.classList.contains('hidden') && i.offsetWidth > 0) : [];
      await Promise.allSettled(visImgs.map((i) => i.decode()));
      const cs = card ? getComputedStyle(card) : null;
      const beforeCs = card ? getComputedStyle(card, '::before') : null;
      const afterCs = card ? getComputedStyle(card, '::after') : null;
      const portSvg = card?.querySelector('.hud6a-hc-port-svg');
      const portImg = card?.querySelector('.hud6a-hc-port-img');
      const wpnImg = card?.querySelector('.hud6a-hc-wpn-img');
      return {
        visible,
        uid: card?.dataset?.uid ? Number(card.dataset.uid) : null,
        unitClass: card?.dataset?.unitClass || '',
        weaponSprite: card?.dataset?.weaponSprite || '',
        isEnemyClass: Boolean(card?.classList.contains('is-enemy')),
        rect: card ? card.getBoundingClientRect().toJSON() : null,
        roster,
        island,
        topBar,
        text: card ? card.innerText.replace(/\s+/g, ' ').trim() : '',
        callsign: card?.querySelector('.hud6a-hc-cs')?.textContent?.trim() || '',
        clsTitle: card?.querySelector('.hud6a-hc-cls')?.textContent?.trim() || '',
        status: card?.querySelector('.hud6a-hc-status')?.textContent?.trim() || '',
        hpLabel: card?.querySelector('.hud6a-hc-hp-lbl')?.textContent?.trim() || '',
        hpVal: card?.querySelector('.hud6a-hc-hp-val')?.textContent?.trim() || '',
        apLabel: card?.querySelector('.hud6a-hc-ap-lbl')?.textContent?.trim() || '',
        apVal: card?.querySelector('.hud6a-hc-ap-val')?.textContent?.trim() || '',
        crewVal: card?.querySelector('.hud6a-hc-crew-val')?.textContent?.trim() || '',
        wpnName: card?.querySelector('.hud6a-hc-wpn-name')?.textContent?.trim() || '',
        wpnTag: card?.querySelector('.hud6a-hc-wpn-tag:not(.hidden)')?.textContent?.trim() || '',
        wpnStats: card?.querySelector('.hud6a-hc-wpn-stats:not(.hidden)')?.textContent?.trim() || '',
        wpnSub: card?.querySelector('.hud6a-hc-wpn-sub:not(.hidden)')?.textContent?.trim() || '',
        portImgVisible: Boolean(portImg && !portImg.classList.contains('hidden') && portImg.offsetWidth > 0),
        portImgSrc: portImg?.getAttribute('src') || '',
        portSvgVisible: Boolean(portSvg && !portSvg.classList.contains('hidden') && portSvg.querySelector('svg')),
        wpnImgSrc: wpnImg?.getAttribute('src') || '',
        imgDims: visImgs.map((i) => ({
          src: i.getAttribute('src'),
          complete: i.complete,
          naturalWidth: i.naturalWidth,
          naturalHeight: i.naturalHeight
        })),
        pointerEvents: cs?.pointerEvents || '',
        backdropFilter: cs?.backdropFilter || '',
        railWidth: beforeCs?.width || '',
        railBg: beforeCs?.backgroundColor || '',
        bracketsDisplay: afterCs?.display || '',
        bracketsOpacity: parseFloat(afterCs?.opacity || '0')
      };
    });
    return { pt, coords, snap };
  }

  const SPECS = [
    {
      key: 'tnk1',
      label: 'ТНК-1',
      nonInfantryNoAk: true,
      expectedSprite: 'shell125',
      expectedPortrait: 'portrait_tnk1.webp',
      ruMatch: /125-мм.*2А46М/i,
      enMatch: /125 mm.*2A46M/i
    },
    {
      key: 'apc',
      label: 'БТР',
      nonInfantryNoAk: true,
      expectedSprite: 'auto30',
      expectedPortrait: 'portrait_apc1.webp',
      ruMatch: /30-мм.*2А72/i,
      enMatch: /30 mm.*2A72/i
    },
    {
      key: 'mor1',
      label: 'МН-1',
      nonInfantryNoAk: true,
      expectedSprite: 'mortar82',
      expectedPortrait: 'portrait_mor1.webp',
      ruMatch: /82-мм.*2Б14/i,
      enMatch: /82 mm.*2B14/i
    },
    {
      key: 'fpv1',
      label: 'БПЛА-1',
      nonInfantryNoAk: true,
      expectedSprite: 'uav_optics',
      expectedPortrait: 'portrait_fpv1.webp',
      ruMatch: /кумулятивно-осколочная БЧ/i,
      enMatch: /HEAT-Frag strike warhead/i
    },
    {
      key: 'ew',
      label: 'РЭБ',
      nonInfantryNoAk: true,
      expectedSprite: 'ew_antenna',
      expectedPortrait: 'portrait_ew1.webp',
      ruMatch: /радиоэлектронного подавления/i,
      enMatch: /Electronic warfare jamming/i
    },
    {
      key: 'hq',
      label: 'Штаб (8, 13)',
      nonInfantryNoAk: true,
      expectedSprite: 'hq_arta152',
      expectedPortrait: null, // Uses inline tactical vector silhouette
      ruMatch: /Командный пункт.*152 мм/i,
      enMatch: /Command post.*152 mm/i
    },
    {
      key: 'ass2',
      label: 'ШТ-2',
      nonInfantryNoAk: false,
      expectedSprite: 'ak74m',
      expectedPortrait: 'portrait_ass2.webp',
      ruMatch: /АК-74М.*РПГ-7.*Ф-1/i,
      enMatch: /AK-74M.*RPG-7.*F-1/i,
      ruTag: 'РПГ-7 / Ф-1',
      enTag: 'RPG-7 / F-1'
    },
    {
      key: 'inf1',
      label: 'ПК-1',
      nonInfantryNoAk: false,
      expectedSprite: 'pkm',
      expectedPortrait: 'portrait_inf1.webp',
      ruMatch: /ПКМ 7,62 мм/i,
      enMatch: /PKM 7\.62 mm/i
    }
  ];

  const auditResults = { ru: {}, en: {} };
  let btrShotBuf = null;
  let btrCropCenterX = 960;
  let assaultShotBuf = null;
  let assaultCropCenterX = 960;

  for (const lang of ['ru', 'en']) {
    const curLang = await page.evaluate(() => S.lang);
    if (curLang !== lang) {
      await page.click('#hud6a-lang');
      await wait(280);
      assert.equal(await page.evaluate(() => S.lang), lang);
    }

    for (const spec of SPECS) {
      const uid = targetUnits[spec.key];
      const { pt, snap } = await hoverUnitByUid(uid);
      auditResults[lang][spec.key] = {
        pt,
        callsign: snap.callsign,
        clsTitle: snap.clsTitle,
        status: snap.status,
        hp: `${snap.hpLabel} ${snap.hpVal}`,
        ap: `${snap.apLabel} ${snap.apVal}`,
        crew: snap.crewVal,
        wpnName: snap.wpnName,
        wpnTag: snap.wpnTag,
        wpnStats: snap.wpnStats,
        wpnSub: snap.wpnSub,
        wpnImgSrc: snap.wpnImgSrc,
        portImgSrc: snap.portImgSrc,
        rect: snap.rect
      };

      assert.ok(snap.visible, `[${lang}] Hover card did not appear for ${spec.label}`);
      assert.equal(snap.uid, uid, `[${lang}] Hover card uid mismatch for ${spec.label}`);
      assert.equal(snap.pointerEvents, 'none', `[${lang}] Hover card must have pointer-events: none`);
      assert.equal(snap.backdropFilter, 'none', `[${lang}] Hover card must NOT use backdrop-filter`);
      assert.equal(snap.railWidth, '3px', `[${lang}] Expected 3px left signal rail`);
      assert.ok(snap.bracketsDisplay !== 'none' && snap.bracketsOpacity >= 0.85, `[${lang}] Corner brackets [ ] missing`);

      // Card geometry & screen/HUD bounds check
      assert.ok(snap.rect.width >= 230 && snap.rect.width <= 268, `[${lang}] Card width ${snap.rect.width} outside 230..268px`);
      assert.ok(snap.rect.left >= 150 && snap.rect.right <= 1912, `[${lang}] Card horizontal clipping: ${JSON.stringify(snap.rect)}`);
      assert.ok(snap.rect.top >= 44 && snap.rect.bottom <= 966, `[${lang}] Card vertical clipping: ${JSON.stringify(snap.rect)}`);
      assert.ok(!rectsOverlap(snap.rect, snap.roster), `[${lang}] Card overlaps left squad column for ${spec.label}`);
      assert.ok(!rectsOverlap(snap.rect, snap.island), `[${lang}] Card overlaps bottom island for ${spec.label}`);

      // Strict weapon binding & NO AK-74M on non-infantry
      assert.equal(snap.weaponSprite, spec.expectedSprite, `[${lang}] Wrong weapon sprite for ${spec.label}`);
      assert.equal(snap.wpnImgSrc, `./assets/hud/item_${spec.expectedSprite}.webp`, `[${lang}] Wrong wpnImgSrc for ${spec.label}`);
      if (spec.nonInfantryNoAk) {
        assert.doesNotMatch(snap.text, /АК-74|AK-74/i, `[${lang}] FORBIDDEN AK-74 text leak on ${spec.label}: ${snap.text}`);
        assert.ok(!snap.wpnImgSrc.includes('item_ak74m.webp'), `[${lang}] FORBIDDEN item_ak74m.webp on ${spec.label}`);
      }

      const expectedRe = lang === 'ru' ? spec.ruMatch : spec.enMatch;
      assert.match(`${snap.wpnName} ${snap.wpnSub}`, expectedRe, `[${lang}] Weapon text mismatch for ${spec.label}`);
      if (spec.ruTag && lang === 'ru') assert.equal(snap.wpnTag, spec.ruTag);
      if (spec.enTag && lang === 'en') assert.equal(snap.wpnTag, spec.enTag);

      // No mixed-language raw tokens
      assert.doesNotMatch(snap.text, /undefined|NaN|hud6a\.|unit\./i, `[${lang}] Unresolved token in ${spec.label}: ${snap.text}`);
      if (lang === 'ru') {
        assert.doesNotMatch(snap.hpLabel, /^HP$|^ARMOR$/);
        assert.equal(snap.apLabel, 'ОД');
      } else {
        assert.equal(snap.apLabel, 'AP');
      }

      // Portrait & WebP dimension check (naturalWidth >= 128)
      if (spec.expectedPortrait) {
        assert.ok(snap.portImgVisible && !snap.portSvgVisible, `[${lang}] Expected 3/4 WebP portrait for ${spec.label}`);
        assert.equal(snap.portImgSrc, `./assets/hud/${spec.expectedPortrait}`);
      } else {
        assert.ok(snap.portSvgVisible && !snap.portImgVisible, `[${lang}] Expected inline SVG silhouette for ${spec.label}`);
      }
      assert.ok(snap.imgDims.length >= 1, `[${lang}] No visible WebP images in card for ${spec.label}`);
      for (const im of snap.imgDims) {
        assert.ok(im.complete && im.naturalWidth >= 128 && im.naturalHeight >= 128, `[${lang}] Broken/low-res WebP ${JSON.stringify(im)}`);
      }

      // Capture reference screenshots in RU
      if (lang === 'ru' && spec.key === 'tnk1') {
        await page.screenshot({ path: path.join(REFS_DIR, 'q19_hover_card_tank_no_ak_d3d11.png') });
      }
      if (lang === 'ru' && spec.key === 'apc') {
        btrShotBuf = await page.screenshot({ type: 'png' });
        btrCropCenterX = Math.round((pt.sx + snap.rect.left + snap.rect.right) / 3);
      }
      if (lang === 'ru' && spec.key === 'ass2') {
        assaultShotBuf = await page.screenshot({ type: 'png' });
        assaultCropCenterX = Math.round((pt.sx + snap.rect.left + snap.rect.right) / 3);
      }
    }
  }

  // Restore RU locale
  if ((await page.evaluate(() => S.lang)) !== 'ru') {
    await page.click('#hud6a-lang');
    await wait(250);
  }
  assert.equal(await page.evaluate(() => S.lang), 'ru');

  // Compose 1:1 native-pixel 1920x1080 split comparison `.research/refs/q19_hover_card_btr_and_assault_d3d11.png`
  assert.ok(btrShotBuf && assaultShotBuf, 'Missing BTR or Assault screenshot buffer');
  const compositeDataUrl = await page.evaluate(async ({ btrB64, assB64, btrCx, assCx }) => {
    const loadImg = (b64) => new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = rej;
      im.src = 'data:image/png;base64,' + b64;
    });
    const [imL, imR] = await Promise.all([loadImg(btrB64), loadImg(assB64)]);
    const cv = document.createElement('canvas');
    cv.width = 1920;
    cv.height = 1080;
    const ctx = cv.getContext('2d');
    const sxL = Math.max(0, Math.min(1920 - 959, Math.round(btrCx - 480)));
    const sxR = Math.max(0, Math.min(1920 - 959, Math.round(assCx - 480)));
    ctx.drawImage(imL, sxL, 0, 959, 1080, 0, 0, 959, 1080);
    ctx.drawImage(imR, sxR, 0, 959, 1080, 961, 0, 959, 1080);
    ctx.fillStyle = 'rgba(227, 235, 242, 0.75)';
    ctx.fillRect(959, 0, 2, 1080);
    return cv.toDataURL('image/png');
  }, {
    btrB64: btrShotBuf.toString('base64'),
    assB64: assaultShotBuf.toString('base64'),
    btrCx: btrCropCenterX,
    assCx: assaultCropCenterX
  });
  fs.writeFileSync(
    path.join(REFS_DIR, 'q19_hover_card_btr_and_assault_d3d11.png'),
    Buffer.from(compositeDataUrl.split(',')[1], 'base64')
  );

  // Dirty-flag check: stationary hover on ТНК-1 across 30 rAF frames must produce 0 DOM content rewrites
  await hoverUnitByUid(targetUnits.tnk1);
  const dirtyDelta = await page.evaluate(async () => {
    const w0 = L.ui._hoverCardDomWriteCount || 0;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => requestAnimationFrame(r));
    }
    return (L.ui._hoverCardDomWriteCount || 0) - w0;
  });
  assert.equal(dirtyDelta, 0, `Expected 0 idle hover-card DOM writes across 30 frames, got ${dirtyDelta}`);

  // Fog-of-War & unrevealed ambush secrecy check: hidden enemy MUST NOT trigger hover card!
  const hiddenEnemy = await page.evaluate(() => {
    const e = S.units.find((u) => {
      if (!u || !u.alive || u.team === 'player') return false;
      const fogTile = S.fog?.player?.[u.y]?.[u.x];
      const vis = Boolean(u.spotted || (fogTile === 0 && u.concealedFor?.player !== true && !(u.ambushMode && !u.ambushRevealed)));
      return !vis;
    });
    return e ? { uid: e.uid, x: e.x, y: e.y, typeId: e.typeId } : null;
  });
  assert.ok(hiddenEnemy, 'Expected at least one hidden enemy in fog of war on Turn 1');
  await hoverTileOnCanvas(hiddenEnemy.x, hiddenEnemy.y);
  const fogCheck = await page.evaluate(() => {
    const card = document.getElementById('hud6a-unit-hover-card');
    return {
      hidden: Boolean(card?.classList.contains('hidden')),
      offsetWidth: card?.offsetWidth || 0,
      uid: card?.dataset?.uid || ''
    };
  });
  assert.ok(fogCheck.hidden && fogCheck.offsetWidth === 0 && fogCheck.uid === '', `FOG LEAK on hidden enemy: ${JSON.stringify(fogCheck)}`);

  // Spotted enemy check: temporarily mark an enemy armor/vehicle spotted, verify crimson enemy card & non-AK weapon, then restore
  const spottedEnemySnap = await page.evaluate(() => {
    const eu = S.units.find((u) => u && u.alive && u.team !== 'player' && (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv')) ||
      S.units.find((u) => u && u.alive && u.team !== 'player');
    if (!eu) return null;
    window.__prevSpottedFlag = Boolean(eu.spotted);
    window.__spottedTestUid = eu.uid;
    eu.spotted = true;
    return { uid: eu.uid, x: eu.x, y: eu.y, typeId: eu.typeId };
  });
  assert.ok(spottedEnemySnap, 'Expected an enemy unit to test spotted enemy hover card');
  const { snap: enemyCard } = await hoverUnitByUid(spottedEnemySnap.uid);
  await page.evaluate(() => {
    const eu = S.units.find((u) => u && u.uid === window.__spottedTestUid);
    if (eu) eu.spotted = window.__prevSpottedFlag;
    L.ui.invalidateHud6aCache?.();
    L.ui.updateHud(S, L.uiState);
  });
  assert.ok(enemyCard.visible && enemyCard.isEnemyClass && enemyCard.portSvgVisible && !enemyCard.portImgVisible,
    `Spotted enemy card failed: ${JSON.stringify(enemyCard)}`);
  if (['tnk', 'apc', 'ifv', 'mor'].includes(spottedEnemySnap.typeId)) {
    assert.doesNotMatch(enemyCard.text, /АК-74|AK-74/i, `Spotted enemy vehicle leaked AK-74: ${enemyCard.text}`);
  }

  // SquadCam hover check: select ТНК-1, enter SquadCam, hover nearby БТР or МН-1 / ТНК-1 itself
  await page.click('#hud6a-squad-strip [data-callsign="ТНК-1"]', { timeout: 5000 });
  await wait(250);
  await page.keyboard.press('KeyV');
  await page.waitForFunction(() => L.isSquadCamActive() && !R.isCameraModeTransitioning?.(), null, { timeout: 10000 });
  await wait(350);
  const sqHoverPt = await page.evaluate((uid) => {
    const u = S.units.find((x) => x && x.uid === uid);
    const p = L.renderer.projectTileToScreen(S, u.x, u.y, 0.05);
    return p && p.visible ? { sx: Math.round(p.x), sy: Math.round(Math.min(910, Math.max(120, p.y))) } : null;
  }, targetUnits.tnk1);
  assert.ok(sqHoverPt, 'Expected ТНК-1 tile projection in SquadCam');
  await page.mouse.move(sqHoverPt.sx, sqHoverPt.sy);
  await wait(120);
  const sqCardCheck = await page.evaluate(() => {
    const card = document.getElementById('hud6a-unit-hover-card');
    return {
      inSquadCam: L.isSquadCamActive(),
      visible: Boolean(card && !card.classList.contains('hidden') && card.offsetWidth > 0),
      weaponSprite: card?.dataset?.weaponSprite || '',
      text: card?.innerText?.replace(/\s+/g, ' ')?.trim() || ''
    };
  });
  assert.ok(sqCardCheck.inSquadCam && sqCardCheck.visible && sqCardCheck.weaponSprite === 'shell125');
  assert.doesNotMatch(sqCardCheck.text, /АК-74|AK-74/i);

  // Return to Overview and benchmark 120 frames + global backdrop-filter & staticDrawCount audit
  await page.keyboard.press('KeyV');
  await page.waitForFunction(() => !L.isSquadCamActive() && !R.isCameraModeTransitioning?.(), null, { timeout: 10000 });
  await page.mouse.move(10, 10);
  await page.evaluate(() => L.renderer.alignCamera3DToFront(S, true));
  await wait(500);
  await page.evaluate(() => window.__measureFrames(45));
  const perfOverview = await page.evaluate(() => window.__measureFrames(120));

  const finalInvariants = await page.evaluate(() => {
    const gl = R.gl;
    const calls = {};
    const names = new Map();
    for (const [k, v] of R.cache._map) names.set(v.buf, k);
    const origDraw = gl.drawArrays;
    gl.drawArrays = function (...args) {
      const name = names.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING)) || '?';
      const key = name.startsWith('terrain:') ? name : name.split(':')[0];
      calls[key] = (calls[key] || 0) + 1;
      return origDraw.apply(this, args);
    };
    try {
      L.renderer.render(S, L.uiState || {});
    } finally {
      gl.drawArrays = origDraw;
    }
    const staticDrawCount = Object.entries(calls).reduce(
      (a, [k, v]) => a + Number(k === 'bldg' || (k.startsWith('terrain:') && k !== 'terrain:solidGroundDepth')) * v,
      0
    );
    const backdropFilterUsed = [...document.querySelectorAll('#hud-6a, #hud-6a *')].some(
      (el) => getComputedStyle(el).backdropFilter !== 'none'
    );
    const hoverCardHiddenOffCanvas = document.getElementById('hud6a-unit-hover-card')?.classList.contains('hidden');
    return { staticDrawCount, backdropFilterUsed, hoverCardHiddenOffCanvas };
  });

  assert.equal(finalInvariants.staticDrawCount, 64);
  assert.equal(finalInvariants.backdropFilterUsed, false);
  assert.equal(finalInvariants.hoverCardHiddenOffCanvas, true);
  assert.ok(perfOverview.p95FrameMs <= 16.8, `p95FrameMs ${perfOverview.p95FrameMs} > 16.8 ms`);
  assert.equal(errors.length, 0, `Console/page errors detected: ${JSON.stringify(errors)}`);

  const summary = {
    ok: true,
    gpuInfo,
    perfOverview,
    dirtyDeltaAcross30Frames: dirtyDelta,
    fogSecrecyVerified: true,
    spottedEnemyVerified: { typeId: spottedEnemySnap.typeId, callsign: enemyCard.callsign, weaponSprite: enemyCard.weaponSprite },
    squadCamVerified: sqCardCheck,
    finalInvariants,
    hoveredUnitsRu: Object.fromEntries(Object.entries(auditResults.ru).map(([k, v]) => [k, `${v.callsign} | ${v.wpnName} | ${v.wpnImgSrc}`])),
    hoveredUnitsEn: Object.fromEntries(Object.entries(auditResults.en).map(([k, v]) => [k, `${v.callsign} | ${v.wpnName} | ${v.wpnImgSrc}`]))
  };
  console.log(JSON.stringify(summary, null, 2));
  fs.writeFileSync(path.join(REFS_DIR, 'q19_unit_hover_cards_audit.json'), JSON.stringify({ summary, auditResults }, null, 2));
} finally {
  await browser?.close();
  server.close();
}
