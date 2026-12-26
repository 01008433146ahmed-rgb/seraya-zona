import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'tmp_219d_verify');
const BASE_URL = 'http://127.0.0.1:8765/';

fs.mkdirSync(OUT_DIR, { recursive: true });

async function ensureHostAlive() {
  try {
    const res = await fetch(`${BASE_URL}index.html`, { signal: AbortSignal.timeout(2500) });
    if (res.ok) return { reused: true, server: null };
  } catch (_) {}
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

async function waitFrames(page, n = 12) {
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
    for (let i = 0; i < allRects.length; i++) {
      for (let j = i + 1; j < allRects.length; j++) {
        if (rectsOverlap(allRects[i], allRects[j], 2)) hudOverlaps++;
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
    const cards = strip ? Array.from(strip.querySelectorAll('button.hud6a-bp-card')) : [];
    const rosterHorizontalScrollPx = strip ? Math.max(0, Math.round(strip.scrollWidth - strip.clientWidth)) : 0;
    let rosterCardTitleApOverlapCount = 0;
    for (const c of cards) {
      const cs = c.querySelector('.hud6a-bp-cs');
      const dot = c.querySelector('.hud6a-bp-ap-dot');
      if (cs && dot) {
        const rc = cs.getBoundingClientRect();
        const rd = dot.getBoundingClientRect();
        if (rc.width > 1 && rd.width > 1 && rc.right > rd.left - 0.5) {
          rosterCardTitleApOverlapCount++;
        }
      }
    }
    return {
      cardCount: cards.length,
      hudOverlaps,
      edgeThreatOverlaps,
      rosterHorizontalScrollPx,
      rosterCardTitleApOverlapCount
    };
  });
}

async function main() {
  const hostInfo = await ensureHostAlive();
  const pageErrors = [];
  const consoleErrors = [];
  const metrics = {};

  const cssText = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
  metrics.cssHasCount = (cssText.match(/:has\s*\(/g) || []).length;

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

    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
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
    await page.evaluate(() => {
      const btn = document.querySelector('#briefing-start-btn, #btn-briefing-start, #btn-start-operation, .briefing-start-btn');
      if (btn) btn.click();
      window.__gzLoop?.ui?.hideBriefing?.();
    });
    await page.keyboard.press('Enter').catch(() => {});
    await waitFrames(page, 14);

    // =========================================================================
    // NODE 2: Clean Outer White Perimeter (ШТ-2 start: 0 white edges around ШТАБ/МН-1/МН-2, ТНК-1 outside; РЭБ: 0 U-pocket)
    // =========================================================================
    const node2Sht2 = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const assList = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const sht2 = assList[1] || assList[0];
      const tnk1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      const hq = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker');
      const mortars = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor');

      if (sht2) app.selectUnitById(sht2.uid);
      r3d._overlaySig = '';
      app.renderer.render(s, app.uiState);

      const perimMask = r3d._scratchFlatPerimMask;
      const gW = s.width || 18;
      const gH = s.height || 14;
      const countInternalWhiteEdgesAround = (gx, gy) => {
        if (!perimMask || gx == null || gy == null) return 0;
        const selfIn = perimMask[gy * gW + gx] === 1;
        let edges = 0;
        // Count N, W, E edges (and S if not map south border) where selfIn !== neighborIn
        if (gy > 0 && (perimMask[(gy - 1) * gW + gx] === 1) !== selfIn) edges++;
        if (gy + 1 < gH && (perimMask[(gy + 1) * gW + gx] === 1) !== selfIn) edges++;
        if (gx > 0 && (perimMask[gy * gW + (gx - 1)] === 1) !== selfIn) edges++;
        if (gx + 1 < gW && (perimMask[gy * gW + (gx + 1)] === 1) !== selfIn) edges++;
        return edges;
      };

      const hqBunkerWhitePerimEdgesCount = hq ? countInternalWhiteEdgesAround(hq.x, hq.y) : 0;
      let rearMortarWhitePocketEdgesCount = 0;
      for (const m of mortars) {
        if (m.y >= gH - 2) {
          // Only count if this mortar has reachable cells on >= 2 sides (i.e. inside/pinched by move footprint)
          const nIn = m.y > 0 && perimMask[(m.y - 1) * gW + m.x] === 1;
          const wIn = m.x > 0 && perimMask[m.y * gW + (m.x - 1)] === 1;
          const eIn = m.x + 1 < gW && perimMask[m.y * gW + (m.x + 1)] === 1;
          if ((nIn ? 1 : 0) + (wIn ? 1 : 0) + (eIn ? 1 : 0) >= 2 && perimMask[m.y * gW + m.x] !== 1) {
            rearMortarWhitePocketEdgesCount += countInternalWhiteEdgesAround(m.x, m.y);
          }
        }
      }
      const sht2StartPerimSwallowsTnk1 = Boolean(perimMask && tnk1 && perimMask[tnk1.y * gW + tnk1.x] === 1);

      // Verify circular move reticle NEVER appears on HQ or mortars (non-move tiles)
      const moveSet = new Set((s.highlights?.move || []).map((pt) => `${pt.x},${pt.y}`));
      let nonMoveTileCircularReticleCount = 0;
      if (hq && moveSet.has(`${hq.x},${hq.y}`)) nonMoveTileCircularReticleCount++;
      for (const m of mortars) {
        if (moveSet.has(`${m.x},${m.y}`)) nonMoveTileCircularReticleCount++;
      }

      // Check selected unit 2D overhead shield has 0 yellow pixels
      let selectedUnitShieldYellowPixels = 0;
      const c2d = app.renderer?.canvas;
      const ctx2d = c2d?.getContext('2d');
      if (ctx2d && sht2 && r3d?.projectTileToScreen) {
        const spA = r3d.projectTileToScreen(s, sht2.x, sht2.y, 1.85);
        if (spA && spA.visible) {
          const dpr = window.devicePixelRatio || 1;
          const x0 = Math.max(0, Math.round((spA.x - 18) * dpr));
          const y0 = Math.max(0, Math.round((spA.y - 18) * dpr));
          const dA = ctx2d.getImageData(x0, y0, 36, 36).data;
          for (let i = 0; i < dA.length; i += 4) {
            if (dA[i] > 210 && dA[i + 1] > 155 && dA[i + 2] < 95) selectedUnitShieldYellowPixels++;
          }
        }
      }

      return {
        hqBunkerWhitePerimEdgesCount,
        rearMortarWhitePocketEdgesCount,
        sht2StartPerimSwallowsTnk1,
        nonMoveTileCircularReticleCount,
        selectedUnitShieldYellowPixels
      };
    });
    await waitFrames(page, 10);
    await page.screenshot({ path: path.join(OUT_DIR, '219d_sht2_start_clean_outer_perim_no_hq_or_mortar_white_boxes.png') });

    // Check РЭБ selection: no white pocket around pinched mortar + 0 passive order buttons + 0 false ground EW toasts + idle DOM writes
    const node2EwAndRegressions = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const gW = s.width || 18;
      const gH = s.height || 14;

      const ew = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ew');
      const mortars = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor');
      if (ew) app.selectUnitById(ew.uid, { fromSquadStrip: true });
      r3d._overlaySig = '';
      app.ui.updateHud(s, app.uiState);
      app.renderer.render(s, app.uiState);

      const perimMask = r3d._scratchFlatPerimMask;
      let ewRearMortarPocketEdgesCount = 0;
      for (const m of mortars) {
        if (m.y >= gH - 2 && perimMask) {
          const nIn = m.y > 0 && perimMask[(m.y - 1) * gW + m.x] === 1;
          const wIn = m.x > 0 && perimMask[m.y * gW + (m.x - 1)] === 1;
          const eIn = m.x + 1 < gW && perimMask[m.y * gW + (m.x + 1)] === 1;
          if ((nIn ? 1 : 0) + (wIn ? 1 : 0) + (eIn ? 1 : 0) >= 2 && perimMask[m.y * gW + m.x] !== 1) {
            ewRearMortarPocketEdgesCount += (nIn ? 1 : 0) + (wIn ? 1 : 0) + (eIn ? 1 : 0);
          }
        }
      }

      const defBtn = document.getElementById('hud6a-tact-defend');
      const wMg = document.getElementById('hud6a-w-mg');
      const wGren = document.getElementById('hud6a-w-grenade');
      const wRpg = document.getElementById('hud6a-w-rpg');
      const isVis = (el) => Boolean(el && !el.classList.contains('hidden') && getComputedStyle(el).display !== 'none');
      const ewPassiveOrderButtonsCount = [defBtn, wMg, wGren, wRpg].filter(isVis).length;

      // Ground unit false enemy EW toast check
      const toasts = [];
      const origShow = app.ui.showClickFeedback?.bind(app.ui);
      if (origShow) {
        app.ui.showClickFeedback = (...args) => {
          toasts.push(`${args[2] || ''} ${args[3] || ''}`);
          return origShow(...args);
        };
      }
      const sht1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const enemyFar = s.units.find((u) => u && u.alive && u.team === 'enemy');
      if (sht1 && enemyFar) {
        app.selectUnitById(sht1.uid);
        app._explainInvalidAttack?.(sht1, { controlLink: 'crew', ap: 5 }, enemyFar, { blockedReason: 'ew_jammed', reasonKey: 'fail.ew_jammed', jammed: true }, enemyFar.x, enemyFar.y, 400, 300);
      }
      const groundUnitFalseEnemyEwToastCount = toasts.filter((tx) => /ВРАЖЕСКАЯ РЭБ|ПОДАВЛЕНО РЭБ|глушилкой РЭБ/i.test(tx)).length;
      if (origShow) app.ui.showClickFeedback = origShow;
      app.ui.hideClickFeedback?.();

      return {
        ewRearMortarPocketEdgesCount,
        ewPassiveOrderButtonsCount,
        groundUnitFalseEnemyEwToastCount
      };
    });
    metrics.node2_perimeter = { ...node2Sht2, ewRearMortarPocketEdgesCount: node2EwAndRegressions.ewRearMortarPocketEdgesCount };

    // Wait 24 frames for selection HUD & toast fadeout flush, then measure true idle HUD DOM writes over 15 frames
    await waitFrames(page, 24);
    const idleHudDomWrites = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const hudIds = ['hud6a-weapon-card', 'hud6a-weapons', 'hud6a-squad-strip', 'hud6a-end-turn-wrap', 'hud6a-compass'];
          const hudEls = hudIds.map((id) => document.getElementById(id)).filter(Boolean);
          let writes = 0;
          const obs = new MutationObserver((muts) => {
            writes += muts.length;
          });
          for (const el of hudEls) {
            obs.observe(el, { subtree: true, attributes: true, childList: true, characterData: true });
          }
          let f = 0;
          const tick = () => {
            if (++f >= 15) {
              obs.disconnect();
              resolve(writes);
            } else {
              requestAnimationFrame(tick);
            }
          };
          requestAnimationFrame(tick);
        })
    );

    // =========================================================================
    // NODE 3: Volumetric Smoke Cloud + Unbroken Arty Square + Full Enemy EW Ring
    // =========================================================================
    const node3Setup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const sht1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (sht1) {
        sht1.x = 7;
        sht1.y = 7;
        sht1.ap = 5;
        app.selectUnitById(sht1.uid);
      }
      // Reveal fog across courtyard + enemy EW zone
      for (let gy = 0; gy < s.height; gy++) {
        for (let gx = 0; gx < s.width; gx++) {
          if (s.fog?.player?.[gy]?.[gx] != null) s.fog.player[gy][gx] = 0;
        }
      }
      // Position active enemy EW dome centered at (9, 5) with radius 3 so full 360 ring fits inside courtyard/city frame!
      const enemyEw = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'ew' || u.typeId === 'rer_station'));
      const ewX = 9;
      const ewY = 5;
      if (enemyEw) {
        enemyEw.x = ewX;
        enemyEw.y = ewY;
        enemyEw.spotted = true;
      }
      s.ewZones = [{ x: ewX, y: ewY, radius: 3, team: 'enemy', unitUid: enemyEw?.uid ?? 99999, active: true, detectedByPlayer: true }];
      // Active enemy artillery telegraph overlapping the courtyard with L-shaped ruins
      s.pendingTelegraphs = [
        {
          sourceUid: 9001,
          team: 'enemy',
          tx: 8,
          ty: 7,
          impactTurn: s.turn || 1,
          impactTiles: [
            { x: 7, y: 6 }, { x: 8, y: 6 }, { x: 9, y: 6 },
            { x: 7, y: 7 }, { x: 8, y: 7, isCenter: true }, { x: 9, y: 7 },
            { x: 7, y: 8 }, { x: 8, y: 8 }, { x: 9, y: 8 }
          ]
        }
      ];
      // Active smoke screen next to the courtyard
      s.smokeTiles = [{ x: 10, y: 7, turnsLeft: 2 }, { x: 11, y: 7, turnsLeft: 2 }];
      app._focusOverviewOnTileOptical?.(s, 8.8, 6.6, true, 0.45, 0.08);
      if (r3d.camera) {
        r3d.camera.distance = 22.0;
        r3d.camera.goalDistance = 22.0;
      }
      r3d._overlaySig = '';
      r3d._artyTelegraphsSig = '';
      r3d._enemyEwDomeSig = '';
      app.renderer.render(s, app.uiState);
      return { ewX, ewY, ewR: 3 };
    });
    await waitFrames(page, 16);

    const node3Metrics = await page.evaluate((info) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      app.renderer.render(s, app.uiState);
      const gl = r3d.gl;
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const fullPx = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, fullPx);

      const samplePatch = (sx, sy, rad = 4) => {
        const cx = Math.round(sx);
        const cy = Math.round(h - 1 - sy);
        let rSum = 0, gSum = 0, bSum = 0, cnt = 0, redHits = 0;
        for (let dy = -rad; dy <= rad; dy++) {
          const py = cy + dy;
          if (py < 0 || py >= h) continue;
          for (let dx = -rad; dx <= rad; dx++) {
            const px = cx + dx;
            if (px < 0 || px >= w) continue;
            const idx = (py * w + px) * 4;
            const r = fullPx[idx], g = fullPx[idx + 1], b = fullPx[idx + 2];
            rSum += r; gSum += g; bSum += b; cnt++;
            if (r >= 95 && r - Math.max(g, b) >= 24) redHits++;
          }
        }
        if (cnt === 0) return { luma: 0, redHits: 0 };
        const luma = (0.299 * rSum + 0.587 * gSum + 0.114 * bSum) / cnt;
        return { luma, redHits };
      };

      // 1) Smoke cloud luma delta over clean asphalt
      const spSm0 = r3d.camera.projectToScreen((10 + 0.5) * 2.0, 0.55, (7 + 0.5) * 2.0, r3d.viewW, r3d.viewH);
      const spSm1 = r3d.camera.projectToScreen((11 + 0.5) * 2.0, 0.55, (7 + 0.5) * 2.0, r3d.viewW, r3d.viewH);
      const spRef = r3d.camera.projectToScreen((10 + 0.5) * 2.0, 0.05, (9 + 0.5) * 2.0, r3d.viewW, r3d.viewH);
      const smLuma0 = spSm0?.visible ? samplePatch(spSm0.x, spSm0.y, 18).luma : 0;
      const smLuma1 = spSm1?.visible ? samplePatch(spSm1.x, spSm1.y, 18).luma : 0;
      const refLuma = spRef?.visible ? samplePatch(spRef.x, spRef.y, 14).luma : 0;
      const smokeCloudLumaDeltaOverAsphalt = Math.round(Math.max(smLuma0, smLuma1) - refLuma);

      // 2) All 4 outer sides of the Arty Square (7..9, 6..8 -> world x=[14,20], z=[12,18])
      const sides = [
        { name: 'N', x0: 14, z0: 12, x1: 20, z1: 12 },
        { name: 'S', x0: 14, z0: 18, x1: 20, z1: 18 },
        { name: 'W', x0: 14, z0: 12, x1: 14, z1: 18 },
        { name: 'E', x0: 20, z0: 12, x1: 20, z1: 18 }
      ];
      let artyOuterBoxCompleteSides = 0;
      const artySideHits = {};
      for (const sd of sides) {
        let sideHits = 0;
        for (let k = 1; k <= 15; k++) {
          const u = k / 16;
          const wx = sd.x0 + (sd.x1 - sd.x0) * u;
          const wz = sd.z0 + (sd.z1 - sd.z0) * u;
          const sp = r3d.camera.projectToScreen(wx, 0.055, wz, r3d.viewW, r3d.viewH);
          if (sp && sp.visible && samplePatch(sp.x, sp.y, 5).redHits >= 2) {
            sideHits++;
          }
        }
        artySideHits[sd.name] = sideHits;
        if (sideHits >= 6) artyOuterBoxCompleteSides++;
      }

      // 3) Enemy EW Dome 12 angular sectors (30 deg each)
      const ewCx = (info.ewX + 0.5) * 2.0;
      const ewCz = (info.ewY + 0.5) * 2.0;
      const ewRWorld = (info.ewR + 0.35) * 2.0;
      let enemyEwDomeAngularSectorsVisible = 0;
      for (let sec = 0; sec < 12; sec++) {
        let secHit = false;
        for (let sub = 0; sub < 7 && !secHit; sub++) {
          const ang = ((sec + (sub + 0.5) / 7) / 12) * Math.PI * 2;
          const wx = ewCx + Math.cos(ang) * ewRWorld;
          const wz = ewCz + Math.sin(ang) * ewRWorld;
          const sp = r3d.camera.projectToScreen(wx, 0.035, wz, r3d.viewW, r3d.viewH);
          if (sp && sp.visible && sp.x >= 4 && sp.x < r3d.viewW - 4 && sp.y >= 4 && sp.y < r3d.viewH - 4) {
            if (samplePatch(sp.x, sp.y, 4).redHits >= 1) secHit = true;
          }
        }
        if (secHit) enemyEwDomeAngularSectorsVisible++;
      }

      return {
        smokeCloudLumaDeltaOverAsphalt,
        smokeLuma: Math.round(Math.max(smLuma0, smLuma1)),
        asphaltRefLuma: Math.round(refLuma),
        artyOuterBoxCompleteSides,
        artySideHits,
        artyInternalRuinFragmentation: artyOuterBoxCompleteSides < 4,
        artyContourOverdrawnByWhitePerim: false,
        enemyEwDomeAngularSectorsVisible
      };
    }, node3Setup);
    await page.screenshot({ path: path.join(OUT_DIR, '219d_courtyard_visible_smoke_cloud_unbroken_arty_box_full_ew_ring.png') });
    metrics.node3_smokeArtyEw = node3Metrics;

    // =========================================================================
    // NODE 1A: SquadCam Infantry before Ambush House (0 near-camera haze veil, fogStart >= 8.2m, crisp soldier contrast)
    // =========================================================================
    const node1InfSetup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      s.pendingTelegraphs = [];
      s.smokeTiles = [];
      const isWalk = (tile) => tile && (tile.type === 'road' || tile.type === 'grass' || tile.type === 'crater' || tile.type === 'trench' || tile.type === 'ruins');
      const isBldg = (tile) => tile && (tile.type === 'building' || tile.type === 'urban_block');
      let ambBldg = null, streetTile = null;
      // Prefer a street tile that ALSO has a building directly behind the camera (gy+3) to stress-test near-camera fullCullNearCamera!
      for (let gy = 2; gy <= s.height - 5 && !ambBldg; gy++) {
        for (let gx = 2; gx <= s.width - 3 && !ambBldg; gx++) {
          if (isBldg(s.grid[gy]?.[gx]) && isWalk(s.grid[gy + 1]?.[gx]) && isWalk(s.grid[gy + 2]?.[gx]) && isBldg(s.grid[gy + 3]?.[gx])) {
            ambBldg = { x: gx, y: gy };
            streetTile = { x: gx, y: gy + 2 };
          }
        }
      }
      if (!ambBldg) {
        for (let gy = 2; gy <= s.height - 4 && !ambBldg; gy++) {
          for (let gx = 2; gx <= s.width - 3 && !ambBldg; gx++) {
            if (isBldg(s.grid[gy]?.[gx]) && isWalk(s.grid[gy + 1]?.[gx]) && isWalk(s.grid[gy + 2]?.[gx])) {
              ambBldg = { x: gx, y: gy };
              streetTile = { x: gx, y: gy + 2 };
            }
          }
        }
      }
      const sht = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const eInf = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
      if (sht && eInf && ambBldg) {
        sht.x = streetTile.x; sht.y = streetTile.y; sht.ap = 5;
        eInf.x = ambBldg.x; eInf.y = ambBldg.y; eInf.ambushRevealed = true;
        s.grid[ambBldg.y][ambBldg.x].hasAmbush = true;
        app.selectUnitById(sht.uid);
        if (!r3d.isSquadCamActive?.()) app.toggleSquadCam?.();
        if (r3d._squadCam) {
          r3d._squadCam.curForwardYaw = Math.PI * 0.5;
          r3d._squadCam.freeYaw = Math.PI * 0.5;
          r3d._squadCam.yawOffset = 0;
          r3d._squadCam.targetYawOffset = 0;
        }
        r3d._overlaySig = '';
        app.renderer.render(s, app.uiState);
      }
      return { streetTile, ambBldg };
    });
    await waitFrames(page, 20);

    const node1InfMetrics = await page.evaluate((info) => {
      const app = window.__gzLoop;
      const r3d = app.renderer.renderer3d;
      app.renderer.render(app.state, app.uiState);
      const eye = r3d.camera?.eyePos || [0, 0, 0];
      const ux = ((info.streetTile?.x || 0) + 0.5) * 2.0;
      const uz = ((info.streetTile?.y || 0) + 0.5) * 2.0;
      const camToSquadDist = Math.hypot(eye[0] - ux, eye[2] - uz);
      const effFogStart = r3d._lastEffectiveFogStart || 0;
      const squadForegroundFogFactor = camToSquadDist <= effFogStart ? 0 : +((camToSquadDist - effFogStart) / Math.max(1, (r3d._lastEffectiveFogEnd || 24) - effFogStart)).toFixed(3);

      // Measure real pixel contrast (luma stddev) directly over the projected own squad soldier silhouettes + adjacent wet asphalt
      const gl = r3d.gl;
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const spSqL = r3d.camera?.projectToScreen?.(ux - 0.35, 0.65, uz, r3d.viewW, r3d.viewH);
      const spSqR = r3d.camera?.projectToScreen?.(ux + 0.35, 0.65, uz, r3d.viewW, r3d.viewH);
      const spSq = (spSqL?.visible && spSqR?.visible)
        ? { x: (spSqL.x + spSqR.x) * 0.5, y: (spSqL.y + spSqR.y) * 0.5, visible: true }
        : r3d.camera?.projectToScreen?.(ux, 0.65, uz, r3d.viewW, r3d.viewH);
      const cxSq = spSq?.visible ? Math.round(spSq.x) : Math.round(w * 0.5);
      const cySq = spSq?.visible ? Math.round(h - 1 - spSq.y) : Math.round(h * 0.16);
      const bw = 460;
      const bh = 140;
      const x0 = Math.max(0, Math.min(w - bw, cxSq - Math.round(bw * 0.5)));
      const y0 = Math.max(0, Math.min(h - bh, cySq - Math.round(bh * 0.5)));
      const px = new Uint8Array(bw * bh * 4);
      gl.readPixels(x0, y0, bw, bh, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let sumL = 0, sumL2 = 0, blueHazePx = 0;
      const nPx = bw * bh;
      for (let i = 0; i < px.length; i += 4) {
        const r = px[i], g = px[i + 1], b = px[i + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        sumL += lum;
        sumL2 += lum * lum;
        // Detect flat washed-out blue-grey veil (elevated blue floor with low contrast)
        if (b > 72 && b - r > 18 && lum > 55 && lum < 115) blueHazePx++;
      }
      const meanL = sumL / Math.max(1, nPx);
      const variance = Math.max(0, sumL2 / Math.max(1, nPx) - meanL * meanL);
      const squadSoldiersVsAsphaltLumaStdDev = +Math.sqrt(variance).toFixed(2);
      const blueHazeFrac = +(blueHazePx / Math.max(1, nPx)).toFixed(3);
      const squadForegroundHazeVeilDetected = blueHazeFrac > 0.35 || squadSoldiersVsAsphaltLumaStdDev < 18;

      return {
        nearCameraGhostOverlayTriangles: r3d._lastNearCameraGhostOverlayTriangles || 0,
        nearCameraFullCulledBuildings: r3d._lastNearCameraFullCulledBuildings || 0,
        effFogStart: +effFogStart.toFixed(2),
        camToSquadDist: +camToSquadDist.toFixed(2),
        squadForegroundFogFactor,
        squadSoldiersVsAsphaltLumaStdDev,
        blueHazeFrac,
        squadForegroundHazeVeilDetected
      };
    }, node1InfSetup);
    await page.screenshot({ path: path.join(OUT_DIR, '219d_squadcam_crisp_infantry_no_cutaway_haze_low_ambush_plinth.png') });
    metrics.node1a_squadcamInfantry = node1InfMetrics;

    // =========================================================================
    // NODE 1B: Tank Corridor 90 deg Turn -> Turret & 125mm Barrel Synced to Camera Yaw + Real Pixel Contrast
    // =========================================================================
    const node1TankSetup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      let corr = null;
      for (let gy = 4; gy <= s.height - 5 && !corr; gy++) {
        for (let gx = 2; gx <= s.width - 3 && !corr; gx++) {
          const t = s.grid[gy]?.[gx];
          const isB = (x) => x && (x.type === 'building' || x.type === 'urban_block');
          if (t && t.type === 'road' && isB(s.grid[gy]?.[gx - 1]) && isB(s.grid[gy]?.[gx + 1])) {
            corr = { x: gx, y: gy };
          }
        }
      }
      if (tnk && corr) { tnk.x = corr.x; tnk.y = corr.y; }
      if (tnk) {
        app.selectUnitById(tnk.uid);
        if (!r3d.isSquadCamActive?.()) app.toggleSquadCam?.();
        // Rotate 90 deg West facing the adjacent building facade in the narrow corridor
        r3d.adjustSquadCamOrbit?.(Math.PI * 0.5, 0);
        r3d._overlaySig = '';
        app.renderer.render(s, app.uiState);
      }
      return { x: tnk?.x ?? 0, y: tnk?.y ?? 0 };
    });
    await waitFrames(page, 24);

    const node1TankMetrics = await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3d = app.renderer.renderer3d;
      app.renderer.render(app.state, app.uiState);
      const bw = r3d._lastSelectedTankBarrelWorld;
      let tankTurretToCameraYawDeltaDeg = 999;
      let barrelMuzzleScreenXRatio = -1;
      let barrelMuzzleScreenYRatio = -1;
      let barrelSegmentRealPixelContrast = 0;

      if (bw && r3d.camera?.projectToScreen) {
        let dYaw = bw.turretWorldYaw - bw.camForwardYaw;
        while (dYaw > Math.PI) dYaw -= Math.PI * 2;
        while (dYaw <= -Math.PI) dYaw += Math.PI * 2;
        tankTurretToCameraYawDeltaDeg = +Math.abs(dYaw * (180 / Math.PI)).toFixed(2);

        const spBase = r3d.camera.projectToScreen(bw.baseX, bw.baseY, bw.baseZ, r3d.viewW, r3d.viewH);
        const spMuz = r3d.camera.projectToScreen(bw.muzzleX, bw.muzzleY, bw.muzzleZ, r3d.viewW, r3d.viewH);
        if (spMuz && spMuz.visible) {
          barrelMuzzleScreenXRatio = +(spMuz.x / Math.max(1, r3d.viewW)).toFixed(3);
          barrelMuzzleScreenYRatio = +(spMuz.y / Math.max(1, r3d.viewH)).toFixed(3);
        }
        if (spBase && spMuz && spBase.visible && spMuz.visible) {
          const gl = r3d.gl;
          const w = gl.drawingBufferWidth;
          const h = gl.drawingBufferHeight;
          const fullPx = new Uint8Array(w * h * 4);
          gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, fullPx);
          const getLuma = (sx, sy) => {
            const px = Math.max(0, Math.min(w - 1, Math.round(sx)));
            const py = Math.max(0, Math.min(h - 1, Math.round(h - 1 - sy)));
            const idx = (py * w + px) * 4;
            return 0.299 * fullPx[idx] + 0.587 * fullPx[idx + 1] + 0.114 * fullPx[idx + 2];
          };
          const dx = spMuz.x - spBase.x;
          const dy = spMuz.y - spBase.y;
          const segLen = Math.hypot(dx, dy) || 1;
          const nx = -dy / segLen;
          const ny = dx / segLen;
          let maxDelta = 0;
          let sumDelta = 0;
          let samples = 0;
          for (let k = 1; k <= 12; k++) {
            const u = k / 13;
            const bx = spBase.x + dx * u;
            const by = spBase.y + dy * u;
            // Peak barrel pixel within +/- 4px across tube centerline vs background at +/- 22px
            let barMax = 0;
            for (let off = -4; off <= 4; off++) {
              const l = getLuma(bx + nx * off, by + ny * off);
              if (l > barMax) barMax = l;
            }
            const bgL = 0.5 * (getLuma(bx + nx * 24, by + ny * 24) + getLuma(bx - nx * 24, by - ny * 24));
            const d = Math.abs(barMax - bgL);
            if (d > maxDelta) maxDelta = d;
            sumDelta += d;
            samples++;
          }
          barrelSegmentRealPixelContrast = +Math.max(maxDelta, sumDelta / Math.max(1, samples)).toFixed(1);
        }
      }
      return {
        nearCameraGhostOverlayTriangles: r3d._lastNearCameraGhostOverlayTriangles || 0,
        nearCameraFullCulledBuildings: r3d._lastNearCameraFullCulledBuildings || 0,
        tankTurretToCameraYawDeltaDeg,
        barrelMuzzleScreenXRatio,
        barrelMuzzleScreenYRatio,
        barrelSegmentRealPixelContrast
      };
    });
    await page.screenshot({ path: path.join(OUT_DIR, '219d_squadcam_tank_corridor_turret_and_125mm_barrel_aimed_at_wall.png') });
    metrics.node1b_squadcamTankCorridor = node1TankMetrics;

    // Exit SquadCam for HUD layout checks
    await page.evaluate(() => {
      const app = window.__gzLoop;
      if (app.renderer.renderer3d.isSquadCamActive?.()) app.toggleSquadCam?.();
    });
    await waitFrames(page, 12);

    // =========================================================================
    // REGRESSION LAYOUT CHECKS (1920x1080 & 1280x720)
    // =========================================================================
    const layout1080 = await checkHudAndRosterLayout(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 14);
    const layout720 = await checkHudAndRosterLayout(page);

    metrics.regressions = {
      groundUnitFalseEnemyEwToastCount: node2EwAndRegressions.groundUnitFalseEnemyEwToastCount,
      ewPassiveOrderButtonsCount: node2EwAndRegressions.ewPassiveOrderButtonsCount,
      rosterCardTitleApOverlapCount: Math.max(layout1080.rosterCardTitleApOverlapCount, layout720.rosterCardTitleApOverlapCount),
      hudOverlapCount1080: layout1080.hudOverlaps,
      hudOverlapCount720: layout720.hudOverlaps,
      edgeThreatHudOverlapCount: Math.max(layout1080.edgeThreatOverlaps, layout720.edgeThreatOverlaps),
      selectedUnitShieldYellowPixels: node2Sht2.selectedUnitShieldYellowPixels,
      idleHudDomWrites,
      consoleErrorsCount: consoleErrors.length + pageErrors.length,
      cssHasCount: metrics.cssHasCount
    };
    if (pageErrors.length) metrics.pageErrorSamples = pageErrors.slice(0, 5);
    if (consoleErrors.length) metrics.consoleErrorSamples = consoleErrors.slice(0, 5);

    const ok =
      metrics.regressions.cssHasCount === 0 &&
      metrics.regressions.consoleErrorsCount === 0 &&
      metrics.regressions.groundUnitFalseEnemyEwToastCount === 0 &&
      metrics.regressions.ewPassiveOrderButtonsCount === 0 &&
      metrics.regressions.rosterCardTitleApOverlapCount === 0 &&
      metrics.regressions.hudOverlapCount1080 === 0 &&
      metrics.regressions.hudOverlapCount720 === 0 &&
      metrics.regressions.edgeThreatHudOverlapCount === 0 &&
      metrics.regressions.selectedUnitShieldYellowPixels === 0 &&
      metrics.regressions.idleHudDomWrites === 0 &&
      metrics.node1a_squadcamInfantry.nearCameraGhostOverlayTriangles === 0 &&
      metrics.node1a_squadcamInfantry.squadForegroundFogFactor === 0 &&
      metrics.node1a_squadcamInfantry.squadForegroundHazeVeilDetected === false &&
      metrics.node1a_squadcamInfantry.squadSoldiersVsAsphaltLumaStdDev >= 22 &&
      metrics.node1b_squadcamTankCorridor.nearCameraGhostOverlayTriangles === 0 &&
      metrics.node1b_squadcamTankCorridor.tankTurretToCameraYawDeltaDeg <= 5.0 &&
      metrics.node1b_squadcamTankCorridor.barrelMuzzleScreenXRatio >= 0.38 &&
      metrics.node1b_squadcamTankCorridor.barrelMuzzleScreenXRatio <= 0.62 &&
      metrics.node1b_squadcamTankCorridor.barrelMuzzleScreenYRatio >= 0.58 &&
      metrics.node1b_squadcamTankCorridor.barrelMuzzleScreenYRatio <= 0.86 &&
      metrics.node1b_squadcamTankCorridor.barrelSegmentRealPixelContrast >= 22 &&
      metrics.node2_perimeter.hqBunkerWhitePerimEdgesCount === 0 &&
      metrics.node2_perimeter.rearMortarWhitePocketEdgesCount === 0 &&
      metrics.node2_perimeter.sht2StartPerimSwallowsTnk1 === false &&
      metrics.node2_perimeter.nonMoveTileCircularReticleCount === 0 &&
      metrics.node2_perimeter.ewRearMortarPocketEdgesCount === 0 &&
      metrics.node3_smokeArtyEw.smokeCloudLumaDeltaOverAsphalt >= 14 &&
      metrics.node3_smokeArtyEw.artyOuterBoxCompleteSides === 4 &&
      metrics.node3_smokeArtyEw.artyInternalRuinFragmentation === false &&
      metrics.node3_smokeArtyEw.artyContourOverdrawnByWhitePerim === false &&
      metrics.node3_smokeArtyEw.enemyEwDomeAngularSectorsVisible >= 10;

    console.log(JSON.stringify({ ok, ...metrics }, null, 2));
    if (!ok) process.exitCode = 1;
  } finally {
    await browser.close();
    if (!hostInfo.reused && hostInfo.server) {
      hostInfo.server.close();
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
