import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const args = process.argv.slice(2);
const getArg = (name, defVal) => {
  const idx = args.indexOf(name);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : defVal;
};

const URL = getArg('--url', 'http://127.0.0.1:8765/?v=233a');
const EXPECT_V = getArg('--expect-v', '233a');
const OUT_DIR = getArg('--out-dir', 'C:\\Project\\seraya-zona\\tmp_233a_local_verify');
fs.mkdirSync(OUT_DIR, { recursive: true });

function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
}

function rectsOverlap(a, b) {
  if (!a || !b) return false;
  return !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
}

async function measureFrameP95(page, sampleCount = 70) {
  const dts = await page.evaluate((n) => new Promise((resolve) => {
    const out = [];
    let last = performance.now();
    const step = (now) => {
      out.push(now - last);
      last = now;
      if (out.length >= n) resolve(out);
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }), sampleCount);
  return Number(percentile(dts.slice(4), 0.95).toFixed(2));
}

async function main() {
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

  const consoleErrors = [];
  const pageErrors = [];
  const failures = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    if (URL.startsWith('http://127.0.0.1:8765')) {
      let activeLocalReqs = 0;
      const waitQueue = [];
      const acquireSlot = () => activeLocalReqs < 2
        ? (activeLocalReqs++, Promise.resolve())
        : new Promise((res) => waitQueue.push(res));
      const releaseSlot = () => {
        const next = waitQueue.shift();
        if (next) next();
        else activeLocalReqs--;
      };
      await page.route('http://127.0.0.1:8765/**', async (route) => {
        const reqUrl = route.request().url();
        await acquireSlot();
        try {
          let resp = null;
          for (let attempt = 0; attempt < 3; attempt++) {
            try { resp = await fetch(reqUrl); break; }
            catch (e) { if (attempt === 2) throw e; await new Promise((r) => setTimeout(r, 40 * (attempt + 1))); }
          }
          const buf = Buffer.from(await resp.arrayBuffer());
          const headers = {};
          resp.headers.forEach((v, k) => { headers[k] = v; });
          await route.fulfill({ status: resp.status, headers, body: buf });
        } catch (_err) {
          await route.abort();
        } finally {
          releaseSlot();
        }
      });
    }

    await page.goto(URL, { waitUntil: 'networkidle', timeout: 45000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 30000 });
    await page.waitForTimeout(400);

    // Cache-bust verification
    const cacheBustVerified = await page.evaluate((v) => {
      const link = document.querySelector('link[href*="main.css"]');
      const scr = document.querySelector('script[src*="main.js"]');
      return Boolean(link?.getAttribute('href')?.includes(`?v=${v}`) && scr?.getAttribute('src')?.includes(`?v=${v}`));
    }, EXPECT_V);
    if (!cacheBustVerified) failures.push(`Cache-bust ?v=${EXPECT_V} not found in index.html`);

    // 1. Main Menu visibility check: #hud6a-auto-corner MUST be hidden in Main Menu
    const hiddenInMainMenu = await page.evaluate(() => {
      const el = document.getElementById('hud6a-auto-corner');
      if (!el) return false;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return cs.display === 'none' || r.width === 0 || r.height === 0;
    });
    if (!hiddenInMainMenu) failures.push('#hud6a-auto-corner is visible in Main Menu');

    // Start Bakhmut battle cleanly (skip flyover & ops brief)
    await page.evaluate(() => {
      const app = window.__gzLoop;
      app.startMatch({
        scenarioId: 'bakhmut',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true,
        skipSeamless: true
      });
    });
    await page.waitForFunction(() => {
      const app = window.__gzLoop;
      const el = document.getElementById('hud6a-auto-corner');
      return Boolean(app?.inGame && app?.state && el && el.getBoundingClientRect().width > 0);
    }, { timeout: 25000 });
    await page.waitForTimeout(700);

    // 2. Assert #1 (1920x1080 RU & EN layout, dimensions, zero dock autobattle text, zero overlaps)
    const layout1080 = await page.evaluate(() => {
      const dock = document.getElementById('hud6a-cam-dock');
      const dockText = (dock?.innerText || '').toUpperCase();
      const dockHasAutoText = dockText.includes('АВТОБОЙ') || dockText.includes('AUTOBATTLE') || /\bAUTO\b/.test(dockText);
      const oldBtn = document.getElementById('hud6a-autobattle-btn');
      const corner = document.getElementById('hud6a-auto-corner');
      const btnOv = document.getElementById('hud6a-auto-overview');
      const btnUrb = document.getElementById('hud6a-auto-urban');
      const topStack = document.getElementById('hud6a-top-stack');
      const weaponCard = document.getElementById('hud6a-weapon');
      const mmHdr = document.getElementById('hud6a-mm-hdr');
      const rCorner = corner?.getBoundingClientRect();
      const rOv = btnOv?.getBoundingClientRect();
      const rUrb = btnUrb?.getBoundingClientRect();
      const rTop = topStack?.getBoundingClientRect();
      const rWeap = weaponCard?.getBoundingClientRect();
      const rMm = mmHdr?.getBoundingClientRect();
      return {
        dockHasAutoText,
        oldBtnPresent: Boolean(oldBtn),
        childBtnCount: corner ? corner.querySelectorAll('button').length : 0,
        cornerRect: rCorner ? { left: rCorner.left, top: rCorner.top, width: rCorner.width, height: rCorner.height, right: rCorner.right, bottom: rCorner.bottom } : null,
        ovRect: rOv ? { left: rOv.left, top: rOv.top, width: rOv.width, height: rOv.height, right: rOv.right, bottom: rOv.bottom } : null,
        urbRect: rUrb ? { left: rUrb.left, top: rUrb.top, width: rUrb.width, height: rUrb.height, right: rUrb.right, bottom: rUrb.bottom } : null,
        gapPx: (rOv && rUrb) ? Number((rUrb.left - rOv.right).toFixed(2)) : -1,
        topStackRect: rTop ? { left: rTop.left, top: rTop.top, right: rTop.right, bottom: rTop.bottom } : null,
        weaponRect: rWeap ? { left: rWeap.left, top: rWeap.top, right: rWeap.right, bottom: rWeap.bottom } : null,
        mmHdrRect: rMm ? { left: rMm.left, top: rMm.top, width: rMm.width, height: rMm.height } : null,
        ruTips: {
          ov: btnOv?.getAttribute('title') || '',
          urb: btnUrb?.getAttribute('title') || ''
        }
      };
    });

    if (layout1080.dockHasAutoText || layout1080.oldBtnPresent) {
      failures.push(`Old autobattle button/text still present in dock: ${JSON.stringify({ dockHasAutoText: layout1080.dockHasAutoText, oldBtnPresent: layout1080.oldBtnPresent })}`);
    }
    if (layout1080.childBtnCount !== 2) failures.push(`Expected 2 corner buttons, got ${layout1080.childBtnCount}`);
    if (!layout1080.cornerRect || Math.abs(layout1080.cornerRect.left - 10) > 1 || Math.abs(layout1080.cornerRect.top - 10) > 1) {
      failures.push(`Corner position mismatch: ${JSON.stringify(layout1080.cornerRect)}`);
    }
    for (const [k, r] of [['overview', layout1080.ovRect], ['urban', layout1080.urbRect]]) {
      if (!r || r.width < 20 || r.width > 26 || r.height < 20 || r.height > 26) {
        failures.push(`Button ${k} size outside 20..26px: ${JSON.stringify(r)}`);
      }
    }
    if (Math.abs(layout1080.gapPx - 4) > 1) failures.push(`Corner button gap ${layout1080.gapPx}px != 4±1px`);
    if (rectsOverlap(layout1080.cornerRect, layout1080.topStackRect) || rectsOverlap(layout1080.cornerRect, layout1080.weaponRect)) {
      failures.push('Corner buttons overlap topStack or weaponCard on 1080p');
    }
    if (layout1080.ruTips.ov !== 'Автобой: верхний обзор' || layout1080.ruTips.urb !== 'Автобой: погружение в городе') {
      failures.push(`RU tooltip mismatch: ${JSON.stringify(layout1080.ruTips)}`);
    }

    // Check EN localization parity
    const enTips = await page.evaluate(() => {
      const app = window.__gzLoop;
      const prevLang = app.state.lang;
      app.state.lang = 'en';
      app.ui.invalidateHud6aCache?.();
      app.ui.updateHud(app.state, app.uiState);
      const ov = document.getElementById('hud6a-auto-overview')?.getAttribute('title') || '';
      const urb = document.getElementById('hud6a-auto-urban')?.getAttribute('title') || '';
      const dockText = (document.getElementById('hud6a-cam-dock')?.innerText || '').toUpperCase();
      app.state.lang = prevLang || 'ru';
      app.ui.invalidateHud6aCache?.();
      app.ui.updateHud(app.state, app.uiState);
      return { ov, urb, dockHasAutoEn: dockText.includes('AUTO') };
    });
    if (enTips.ov !== 'Autobattle: top overview' || enTips.urb !== 'Autobattle: urban immersion' || enTips.dockHasAutoEn) {
      failures.push(`EN tooltip/dock mismatch: ${JSON.stringify(enTips)}`);
    }

    // Full 1080p screenshot (OFF state) + raw corner OFF & minimap header PNGs for composite comparison
    const full1080Path = path.join(OUT_DIR, 'full_1080p_autobattle_corner_buttons.png');
    await page.screenshot({ path: full1080Path });
    const cornerOffBuf = await page.screenshot({ clip: { x: 0, y: 0, width: 84, height: 46 } });
    const mmClipX = Math.max(0, Math.floor((layout1080.mmHdrRect?.left ?? 1740) - 6));
    const minimapHdrBuf = await page.screenshot({ clip: { x: mmClipX, y: 0, width: Math.min(186, 1920 - mmClipX), height: 46 } });

    const overviewP95FrameMs = await measureFrameP95(page, 65);
    if (overviewP95FrameMs > 17.0) failures.push(`Overview p95FrameMs=${overviewP95FrameMs} > 17.0`);

    // 3. Assert #2 (Mode 1 'overview': 0 SquadCam dives, 0 zoom drift, 0 yaw drift across >= 4 actions)
    const initialCam = await page.evaluate(() => {
      const cam = window.__gzLoop?.renderer?.renderer3d?.camera;
      return {
        distance: Number(cam?.distance ?? 0),
        goalDistance: Number(cam?.goalDistance ?? 0),
        yaw: Number(cam?.yaw ?? 0),
        goalYaw: Number(cam?.goalYaw ?? 0)
      };
    });

    await page.click('#hud6a-auto-overview');
    await page.waitForTimeout(180);
    const cornerOvBuf = await page.screenshot({ clip: { x: 0, y: 0, width: 84, height: 46 } });

    const ovActiveCheck = await page.evaluate(() => {
      const ov = document.getElementById('hud6a-auto-overview');
      const urb = document.getElementById('hud6a-auto-urban');
      return {
        mode: window.__gzLoop?._autobattleMode,
        ovActive: Boolean(ov?.classList.contains('is-active') && ov?.getAttribute('aria-pressed') === 'true'),
        urbActive: Boolean(urb?.classList.contains('is-active') || urb?.getAttribute('aria-pressed') === 'true')
      };
    });
    if (!ovActiveCheck.ovActive || ovActiveCheck.urbActive || ovActiveCheck.mode !== 'overview') {
      failures.push(`Overview button state mismatch: ${JSON.stringify(ovActiveCheck)}`);
    }

    let squadCamSampleCount = 0;
    let maxZoomDrift = 0;
    let maxYawDrift = 0;
    let ovSamples = 0;
    let unitsActedOverview = 0;
    const tStartOv = Date.now();
    while (Date.now() - tStartOv < 12000) {
      const snap = await page.evaluate(() => {
        const app = window.__gzLoop;
        const cam = app?.renderer?.renderer3d?.camera;
        const tel = app?.getAutoBattleTelemetry?.();
        return {
          sq: Boolean(app?.isSquadCamActive?.() || app?.renderer?.renderer3d?.isSquadCamEngaged?.()),
          distance: Number(cam?.distance ?? 0),
          goalDistance: Number(cam?.goalDistance ?? 0),
          yaw: Number(cam?.yaw ?? 0),
          goalYaw: Number(cam?.goalYaw ?? 0),
          acted: Number(tel?.friendlyUnitsExecutedTacticalActionsTurn1 ?? 0),
          inspected: Number(tel?.unitsInspected?.length ?? 0)
        };
      });
      ovSamples++;
      if (snap.sq) squadCamSampleCount++;
      maxZoomDrift = Math.max(maxZoomDrift, Math.abs(snap.distance - initialCam.distance), Math.abs(snap.goalDistance - initialCam.goalDistance));
      maxYawDrift = Math.max(maxYawDrift, Math.abs(snap.yaw - initialCam.yaw), Math.abs(snap.goalYaw - initialCam.goalYaw));
      unitsActedOverview = Math.max(unitsActedOverview, snap.acted, snap.inspected);
      if (snap.acted >= 4) break;
      await page.waitForTimeout(70);
    }
    if (unitsActedOverview < 4) failures.push(`Overview autobattle executed only ${unitsActedOverview} unit actions (< 4)`);
    if (squadCamSampleCount !== 0) failures.push(`Overview mode entered SquadCam ${squadCamSampleCount} times`);
    if (maxZoomDrift > 0.005) failures.push(`Overview mode zoom drifted by ${maxZoomDrift.toFixed(4)}`);
    if (maxYawDrift > 0.005) failures.push(`Overview mode yaw drifted by ${maxYawDrift.toFixed(4)}`);

    // 4. Assert #3 (Mode 2 'urban': live switch on the fly, rear units stay Overview, consecutive urban squads stay in SquadCam with zero flicker, clean stop)
    await page.click('#hud6a-auto-urban');
    await page.waitForTimeout(180);
    const cornerUrbBuf = await page.screenshot({ clip: { x: 0, y: 0, width: 84, height: 46 } });

    const urbSwitchCheck = await page.evaluate(() => {
      const ov = document.getElementById('hud6a-auto-overview');
      const urb = document.getElementById('hud6a-auto-urban');
      const app = window.__gzLoop;
      return {
        mode: app?._autobattleMode,
        active: Boolean(app?._autoBattleActive),
        turn: app?.state?.turn,
        urbanEntryGy: app?.getUrbanEntryGy?.(app.state),
        ovActive: Boolean(ov?.classList.contains('is-active') || ov?.getAttribute('aria-pressed') === 'true'),
        urbActive: Boolean(urb?.classList.contains('is-active') && urb?.getAttribute('aria-pressed') === 'true')
      };
    });
    if (!urbSwitchCheck.active || urbSwitchCheck.mode !== 'urban' || urbSwitchCheck.ovActive || !urbSwitchCheck.urbActive) {
      failures.push(`Live switch to urban failed: ${JSON.stringify(urbSwitchCheck)}`);
    }

    // Verify rear vs urban threshold predicates directly on real map units + stage two consecutive urban assault squads for deterministic SquadCam transition check
    const urbanPredicateCheck = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const urbanEntryGy = app.getUrbanEntryGy(s);
      const rearUnits = (s.units || []).filter((u) => u && u.alive && u.team === 'player' && ['mor', 'mortar', 'uav', 'fpv', 'fpv_fiber', 'ew', 'rer_station'].includes(u.typeId));
      const rearAllFalse = rearUnits.length > 0 && rearUnits.every((u) => !app._shouldUseUrbanSquadCam(s, u));
      // Find 2 valid walkable urban tiles (y <= urbanEntryGy) to position 2 alive assault/infantry squads not yet acted if needed
      const urbanTiles = [];
      for (let y = urbanEntryGy; y >= Math.max(2, urbanEntryGy - 3); y--) {
        for (let x = 3; x < (s.width || 18) - 3; x++) {
          const cell = s.grid?.[y]?.[x];
          if (!cell) continue;
          if (cell.type === 'road' || cell.type === 'grass' || cell.type === 'building') {
            const occ = (s.units || []).some((u) => u && u.alive && u.x === x && u.y === y);
            if (!occ) urbanTiles.push({ x, y, type: cell.type });
          }
          if (urbanTiles.length >= 6) break;
        }
        if (urbanTiles.length >= 6) break;
      }
      const combatSquads = (s.units || []).filter((u) => u && u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf') && u.embarkedInId == null);
      const stagedUids = [];
      for (let i = 0; i < Math.min(2, combatSquads.length, urbanTiles.length); i++) {
        const u = combatSquads[i];
        const tTile = urbanTiles[i];
        u.x = tTile.x;
        u.y = tTile.y;
        u.ap = Math.max(u.ap || 0, 4);
        app._autoBattleInspection.delete(`${s.turn}:${u.uid}`);
        stagedUids.push(u.uid);
      }
      const stagedAllTrue = stagedUids.length >= 2 && stagedUids.every((uid) => {
        const u = s.units.find((x) => x.uid === uid);
        return app._shouldUseUrbanSquadCam(s, u);
      });
      return { urbanEntryGy, rearCount: rearUnits.length, rearAllFalse, stagedUids, stagedAllTrue };
    });
    if (!urbanPredicateCheck.rearAllFalse || !urbanPredicateCheck.stagedAllTrue) {
      failures.push(`Urban threshold predicate check failed: ${JSON.stringify(urbanPredicateCheck)}`);
    }

    // Monitor urban SquadCam activation & direct SquadCam -> SquadCam switch without dropping to Overview
    let sawUrbanSquadCam = false;
    let squadCamUrbanCaptured = false;
    let squadCamP95FrameMs = 0;
    const urbanTransitionTrace = [];
    const squadCamUrbanPath = path.join(OUT_DIR, 'squadcam_urban_autobattle.png');
    const tStartUrb = Date.now();
    while (Date.now() - tStartUrb < 11000) {
      const snap = await page.evaluate(() => {
        const app = window.__gzLoop;
        const tel = app?.getAutoBattleTelemetry?.();
        return {
          sq: Boolean(app?.isSquadCamActive?.()),
          sqUid: app?.uiState?.squadCamUnitId ?? null,
          activeUid: tel?.activeUnitId ?? null,
          entries: tel?.squadCamEntriesCount ?? 0,
          directSwitches: tel?.directUrbanSquadSwitchesCount ?? 0
        };
      });
      urbanTransitionTrace.push(snap);
      if (snap.sq) {
        sawUrbanSquadCam = true;
        if (!squadCamUrbanCaptured) {
          await page.waitForTimeout(380);
          await page.screenshot({ path: squadCamUrbanPath });
          squadCamP95FrameMs = await measureFrameP95(page, 60);
          squadCamUrbanCaptured = true;
        }
      }
      if (snap.entries >= 1 && snap.directSwitches >= 1 && squadCamUrbanCaptured) break;
      await page.waitForTimeout(60);
    }

    const urbanTelFinal = await page.evaluate(() => window.__gzLoop?.getAutoBattleTelemetry?.());
    if (!sawUrbanSquadCam || (urbanTelFinal?.squadCamEntriesCount ?? 0) < 1) {
      failures.push(`Urban mode never entered SquadCam: ${JSON.stringify(urbanTelFinal)}`);
    }
    if ((urbanTelFinal?.directUrbanSquadSwitchesCount ?? 0) < 1) {
      failures.push(`Consecutive urban squads did not switch directly inside SquadCam: ${JSON.stringify(urbanTelFinal)}`);
    }
    if (squadCamP95FrameMs > 17.0) failures.push(`SquadCam p95FrameMs=${squadCamP95FrameMs} > 17.0`);

    // Click active #hud6a-auto-urban again -> clean stop ('off')
    await page.click('#hud6a-auto-urban');
    await page.waitForTimeout(260);
    const stopCheck = await page.evaluate(() => {
      const app = window.__gzLoop;
      const ov = document.getElementById('hud6a-auto-overview');
      const urb = document.getElementById('hud6a-auto-urban');
      return {
        mode: app?._autobattleMode,
        active: Boolean(app?._autoBattleActive),
        ovActive: Boolean(ov?.classList.contains('is-active') || ov?.getAttribute('aria-pressed') === 'true'),
        urbActive: Boolean(urb?.classList.contains('is-active') || urb?.getAttribute('aria-pressed') === 'true')
      };
    });
    if (stopCheck.active || stopCheck.mode !== 'off' || stopCheck.ovActive || stopCheck.urbActive) {
      failures.push(`Stop autobattle check failed: ${JSON.stringify(stopCheck)}`);
    }

    // 5. Build 2x side-by-side comparison PNG: [OFF | Overview Active | Urban Active | Minimap Header [🔊][☰]]
    const compPath = path.join(OUT_DIR, 'crop_corner_buttons_states_vs_minimap.png');
    const compDataUrl = await page.evaluate(async ({ offB64, ovB64, urbB64, mmB64 }) => {
      const loadImg = (b64) => new Promise((res, rej) => {
        const im = new Image();
        im.onload = () => res(im);
        im.onerror = rej;
        im.src = 'data:image/png;base64,' + b64;
      });
      const [imOff, imOv, imUrb, imMm] = await Promise.all([loadImg(offB64), loadImg(ovB64), loadImg(urbB64), loadImg(mmB64)]);
      const scale = 2;
      const pad = 16;
      const labelH = 26;
      const blocks = [
        { img: imOff, label: 'ВЫКЛ (OFF)' },
        { img: imOv, label: 'ОБЗОР (АКТ.)' },
        { img: imUrb, label: 'ПОГРУЖЕНИЕ (АКТ.)' },
        { img: imMm, label: 'ШАПКА МИНИКАРТЫ [🔊][☰]' }
      ];
      const totalW = blocks.reduce((acc, b) => acc + b.img.width * scale + pad, pad);
      const totalH = labelH + Math.max(...blocks.map((b) => b.img.height * scale)) + pad * 2;
      const cv = document.createElement('canvas');
      cv.width = totalW;
      cv.height = totalH;
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#090D12';
      ctx.fillRect(0, 0, totalW, totalH);
      ctx.imageSmoothingEnabled = false;
      ctx.font = '600 13px "Segoe UI", sans-serif';
      let x = pad;
      for (const b of blocks) {
        const w = b.img.width * scale;
        const h = b.img.height * scale;
        ctx.fillStyle = '#C8D4E0';
        ctx.fillText(b.label, x, pad + 13);
        ctx.drawImage(b.img, x, pad + labelH, w, h);
        ctx.strokeStyle = 'rgba(130, 148, 168, 0.35)';
        ctx.strokeRect(x - 0.5, pad + labelH - 0.5, w + 1, h + 1);
        x += w + pad;
      }
      return cv.toDataURL('image/png');
    }, {
      offB64: cornerOffBuf.toString('base64'),
      ovB64: cornerOvBuf.toString('base64'),
      urbB64: cornerUrbBuf.toString('base64'),
      mmB64: minimapHdrBuf.toString('base64')
    });
    fs.writeFileSync(compPath, Buffer.from(compDataUrl.replace(/^data:image\/png;base64,/, ''), 'base64'));

    // 6. 1280x720 viewport check + screenshot
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForTimeout(450);
    const layout720 = await page.evaluate(() => {
      const corner = document.getElementById('hud6a-auto-corner')?.getBoundingClientRect();
      const topStack = document.getElementById('hud6a-top-stack')?.getBoundingClientRect();
      const weapon = document.getElementById('hud6a-weapon')?.getBoundingClientRect();
      return {
        corner: corner ? { left: corner.left, top: corner.top, right: corner.right, bottom: corner.bottom, width: corner.width, height: corner.height } : null,
        topStack: topStack ? { left: topStack.left, top: topStack.top, right: topStack.right, bottom: topStack.bottom } : null,
        weapon: weapon ? { left: weapon.left, top: weapon.top, right: weapon.right, bottom: weapon.bottom } : null
      };
    });
    if (rectsOverlap(layout720.corner, layout720.topStack) || rectsOverlap(layout720.corner, layout720.weapon)) {
      failures.push('Corner buttons overlap topStack or weaponCard on 720p');
    }
    const full720Path = path.join(OUT_DIR, 'full_720p_autobattle_corner_buttons.png');
    await page.screenshot({ path: full720Path });

    if (consoleErrors.length > 0) failures.push(`Console errors: ${consoleErrors.join('; ')}`);
    if (pageErrors.length > 0) failures.push(`Page errors: ${pageErrors.join('; ')}`);

    const report = {
      url: URL,
      ok: failures.length === 0,
      assert1Layout: {
        hiddenInMainMenu,
        dockHasAutoText: layout1080.dockHasAutoText,
        oldBtnPresent: layout1080.oldBtnPresent,
        corner1080: layout1080.cornerRect,
        ovBtn1080: layout1080.ovRect,
        urbBtn1080: layout1080.urbRect,
        gapPx: layout1080.gapPx,
        ruTips: layout1080.ruTips,
        enTips,
        overlap1080: rectsOverlap(layout1080.cornerRect, layout1080.topStackRect) || rectsOverlap(layout1080.cornerRect, layout1080.weaponRect),
        overlap720: rectsOverlap(layout720.corner, layout720.topStack) || rectsOverlap(layout720.corner, layout720.weapon)
      },
      assert2OverviewMode: {
        initialCam,
        ovSamples,
        unitsActedOverview,
        squadCamSampleCount,
        maxZoomDrift: Number(maxZoomDrift.toFixed(5)),
        maxYawDrift: Number(maxYawDrift.toFixed(5))
      },
      assert3UrbanMode: {
        urbanEntryGy: urbanPredicateCheck.urbanEntryGy,
        rearUnitsChecked: urbanPredicateCheck.rearCount,
        rearAllStayOverview: urbanPredicateCheck.rearAllFalse,
        stagedUrbanSquadsCount: urbanPredicateCheck.stagedUids.length,
        stagedUrbanAllDive: urbanPredicateCheck.stagedAllTrue,
        squadCamEntriesCount: urbanTelFinal?.squadCamEntriesCount ?? 0,
        directUrbanSquadSwitchesCount: urbanTelFinal?.directUrbanSquadSwitchesCount ?? 0,
        stopCheck
      },
      perfAndInvariants: {
        cacheBustVerified,
        overviewP95FrameMs,
        squadCamP95FrameMs,
        consoleErrorsCount: consoleErrors.length,
        pageErrorsCount: pageErrors.length
      },
      screenshots: {
        full1080p: full1080Path,
        cropCornerStatesVsMinimap: compPath,
        full720p: full720Path,
        squadCamUrban: squadCamUrbanPath
      },
      failures
    };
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
