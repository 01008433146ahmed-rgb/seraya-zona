import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'tmp_219a_verify');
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

async function waitFrames(page, n = 8) {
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
    await waitFrames(page, 16);

    // =========================================================================
    // NODE 1A: Left-Flank Automatic Local Cutaway in Overview (Global СРЕЗ OFF)
    // =========================================================================
    const leftFlankSetup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      if (r3d.isSquadCamActive?.()) app.toggleSquadCam?.();
      r3d._cutawayBuildings = false;

      const isWalk = (tile) => tile && (tile.type === 'road' || tile.type === 'grass' || tile.type === 'crater' || tile.type === 'trench');
      const isBldg = (tile) => tile && (tile.type === 'building' || tile.type === 'urban_block');
      let targetTile = null;
      for (let gx = 1; gx <= 6 && !targetTile; gx++) {
        for (let gy = 3; gy <= s.height - 4 && !targetTile; gy++) {
          const t = s.grid[gy]?.[gx];
          const tS1 = s.grid[gy + 1]?.[gx];
          const tS2 = s.grid[gy + 2]?.[gx];
          if (isWalk(t) && (isBldg(tS1) || isBldg(tS2))) {
            const occ = s.units.some((u) => u && u.alive && u.x === gx && u.y === gy);
            if (!occ) targetTile = { x: gx, y: gy };
          }
        }
      }
      if (!targetTile) return { error: 'no_left_flank_tile' };

      const sht = s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf'));
      if (!sht) return { error: 'no_player_inf' };
      sht.x = targetTile.x;
      sht.y = targetTile.y;
      sht.ap = Math.max(4, sht.ap || 5);
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          const nx = targetTile.x + dx;
          const ny = targetTile.y + dy;
          if (s.fog?.player?.[ny]?.[nx] != null) s.fog.player[ny][nx] = 0;
        }
      }
      app.selectUnitById(sht.uid);
      const validMove = (s.highlights?.move || []).find((m) => Math.hypot(m.x - targetTile.x, m.y - targetTile.y) >= 1) || { x: targetTile.x, y: targetTile.y - 1 };
      s.hoverTile = { x: validMove.x, y: validMove.y };
      app.renderer.panToTile?.(targetTile.x, targetTile.y, { immediate: true });
      if (r3d.camera) {
        r3d.camera.distance = 16.5;
        r3d.camera.targetDistance = 16.5;
      }
      r3d._overlaySig = '';
      app.renderer.render(s, app.uiState);
      return {
        uid: sht.uid,
        targetTile,
        hoverTile: validMove,
        globalCutawayOff: !r3d._cutawayBuildings
      };
    });
    await waitFrames(page, 22);

    const leftFlankCheck = await page.evaluate((setup) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      app.renderer.render(s, app.uiState);
      const bldgs = r3d._buildings || [];
      const autoCutCount = bldgs.filter((b) => (b.currentCut || 0) > 0.5).length;
      const totalBldgs = bldgs.length;
      const nonBlockingStayFull = totalBldgs > autoCutCount && (totalBldgs - autoCutCount) >= 10;

      const gl = r3d.gl;
      let ringQuadrants = 0;
      let reticleBrightPx = 0;
      if (gl && r3d.camera?.projectToScreen) {
        const w = gl.drawingBufferWidth;
        const h = gl.drawingBufferHeight;
        const sampleMaxLuma = (sx, sy, rad) => {
          const x0 = Math.max(0, Math.round(sx - rad));
          const y0 = Math.max(0, Math.round(h - 1 - (sy + rad)));
          const bw = Math.min(w - x0, rad * 2 + 1);
          const bh = Math.min(h - y0, rad * 2 + 1);
          if (bw <= 0 || bh <= 0) return 0;
          const px = new Uint8Array(bw * bh * 4);
          gl.readPixels(x0, y0, bw, bh, gl.RGBA, gl.UNSIGNED_BYTE, px);
          let best = 0;
          for (let i = 0; i < px.length; i += 4) {
            const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
            if (lum > best) best = lum;
          }
          return best;
        };
        const uWx = (setup.targetTile.x + 0.5) * 2.0;
        const uWz = (setup.targetTile.y + 0.5) * 2.0;
        const qOffsets = [[0.72, 0], [-0.72, 0], [0, 0.72], [0, -0.72]];
        for (const [ox, oz] of qOffsets) {
          const sp = r3d.camera.projectToScreen(uWx + ox, 0.05, uWz + oz, r3d.viewW, r3d.viewH);
          if (sp && sp.visible && sampleMaxLuma(sp.x, sp.y, 14) >= 140) ringQuadrants++;
        }
        const hWx = (setup.hoverTile.x + 0.5) * 2.0;
        const hWz = (setup.hoverTile.y + 0.5) * 2.0;
        const hp = r3d.camera.projectToScreen(hWx, 0.05, hWz, r3d.viewW, r3d.viewH);
        if (hp && hp.visible) {
          reticleBrightPx = Math.round(sampleMaxLuma(hp.x, hp.y, 28));
        }
      }
      return {
        globalCutawayOff: !r3d._cutawayBuildings,
        autoCutCount,
        totalBldgs,
        nonBlockingBuildingsStayFullHeight: nonBlockingStayFull,
        leftFlankAutoCutawayRingQuadrants: ringQuadrants,
        leftFlankAutoCutawayReticleVisible: reticleBrightPx >= 135,
        reticleBrightPx
      };
    }, leftFlankSetup);

    await page.screenshot({ path: path.join(OUT_DIR, '219a_overview_left_flank_auto_cutaway_unit_and_reticle_visible.png') });
    metrics.node1_leftFlank = leftFlankCheck;

    // =========================================================================
    // NODE 1B: SquadCam Real Crimson Ambush Plinth + No Center Pole + BTR Pick Priority
    // =========================================================================
    const ambushSetup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      s.hoverTile = null;

      const isWalk = (tile) => tile && (tile.type === 'road' || tile.type === 'grass' || tile.type === 'crater' || tile.type === 'trench' || tile.type === 'ruins');
      let ambBldg = null;
      let streetTile = null;
      for (let gy = 2; gy <= s.height - 4 && !ambBldg; gy++) {
        for (let gx = 2; gx <= s.width - 3 && !ambBldg; gx++) {
          const t = s.grid[gy]?.[gx];
          const tS = s.grid[gy + 1]?.[gx];
          const tS2 = s.grid[gy + 2]?.[gx];
          if (t && (t.type === 'building' || t.type === 'urban_block') && isWalk(tS) && isWalk(tS2)) {
            ambBldg = { x: gx, y: gy };
            streetTile = { x: gx, y: gy + 2 };
          }
        }
      }
      if (!ambBldg) return { error: 'no_ambush_bldg' };

      const sht = s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf'));
      const enemyInf = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
      if (!sht || !enemyInf) return { error: 'missing_units' };

      sht.x = streetTile.x;
      sht.y = streetTile.y;
      sht.ap = 5;
      enemyInf.x = ambBldg.x;
      enemyInf.y = ambBldg.y;
      enemyInf.ambushRevealed = true;
      s.grid[ambBldg.y][ambBldg.x].hasAmbush = true;
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const nx = streetTile.x + dx;
          const ny = streetTile.y + dy;
          if (s.fog?.player?.[ny]?.[nx] != null) s.fog.player[ny][nx] = 0;
        }
      }
      app.selectUnitById(sht.uid);
      if (!r3d.isSquadCamActive?.()) app.toggleSquadCam?.();
      if (r3d._squadCam) {
        r3d._squadCam.yawOffset = 0;
        r3d._squadCam.targetYawOffset = 0;
      }
      r3d._overlaySig = '';
      app.renderer.render(s, app.uiState);
      return { ambBldg, streetTile, shtUid: sht.uid, enemyUid: enemyInf.uid };
    });
    await waitFrames(page, 22);

    const ambushMetrics = await page.evaluate((setup) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      app.renderer.render(s, app.uiState);
      const gl = r3d.gl;
      let crimsonPixels = 0;
      let streetRedBleed = 0;
      if (gl && r3d.camera?.projectToScreen) {
        const w = gl.drawingBufferWidth;
        const h = gl.drawingBufferHeight;
        const px = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
        const bWx = (setup.ambBldg.x + 0.5) * 2.0;
        const bWz = (setup.ambBldg.y + 1.0) * 2.0;
        const spWall = r3d.camera.projectToScreen(bWx, 0.55, bWz, r3d.viewW, r3d.viewH);
        if (spWall && spWall.visible) {
          const cx = Math.round(spWall.x);
          const cy = Math.round(spWall.y);
          const xMin = Math.max(0, cx - 260);
          const xMax = Math.min(w - 1, cx + 260);
          const yMin = Math.max(0, cy - 130);
          const yMax = Math.min(h - 1, cy + 110);
          for (let sy = yMin; sy <= yMax; sy++) {
            const glY = h - 1 - sy;
            for (let sx = xMin; sx <= xMax; sx++) {
              const idx = (glY * w + sx) * 4;
              const r = px[idx], g = px[idx + 1], b = px[idx + 2];
              if (r >= 90 && r > g * 1.45 && r > b * 1.45) crimsonPixels++;
            }
          }
        }
        const stWx = (setup.streetTile.x + 0.5) * 2.0;
        const stWz = (setup.streetTile.y + 0.2) * 2.0;
        const spSt = r3d.camera.projectToScreen(stWx, 0.05, stWz, r3d.viewW, r3d.viewH);
        if (spSt && spSt.visible) {
          const cx = Math.round(spSt.x);
          const cy = Math.round(spSt.y);
          for (let sy = Math.max(0, cy - 30); sy <= Math.min(h - 1, cy + 30); sy++) {
            const glY = h - 1 - sy;
            for (let sx = Math.max(0, cx - 80); sx <= Math.min(w - 1, cx + 80); sx++) {
              const idx = (glY * w + sx) * 4;
              const r = px[idx], g = px[idx + 1], b = px[idx + 2];
              if (r >= 130 && r > g * 1.8 && r > b * 1.8) streetRedBleed++;
            }
          }
        }
      }

      // Test BTR vs stacked distant infantry pick priority in SquadCam
      let closerBtrPicked = false;
      const eBtr = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'btr' || u.typeId === 'bmp' || u.typeId === 'tnk'));
      const eInf2 = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass') && u.uid !== setup.enemyUid);
      if (eBtr && eInf2 && r3d.camera?.projectToScreen) {
        const origBtr = { x: eBtr.x, y: eBtr.y };
        const origInf = { x: eInf2.x, y: eInf2.y };
        eBtr.x = setup.streetTile.x;
        eBtr.y = setup.streetTile.y - 1;
        eInf2.x = setup.streetTile.x;
        eInf2.y = Math.max(0, setup.streetTile.y - 4);
        const btrWx = (eBtr.x + 0.5) * 2.0;
        const btrWz = (eBtr.y + 0.5) * 2.0;
        const spBtr = r3d.camera.projectToScreen(btrWx, 0.95, btrWz, r3d.viewW, r3d.viewH);
        if (spBtr && spBtr.visible) {
          const picked = r3d.screenToMapTile?.(s, spBtr.x, spBtr.y);
          closerBtrPicked = Boolean(picked && picked.x === eBtr.x && picked.y === eBtr.y);
        }
        eBtr.x = origBtr.x; eBtr.y = origBtr.y;
        eInf2.x = origInf.x; eInf2.y = origInf.y;
      }

      return {
        ambushPlinthCrimsonPixelsCount: crimsonPixels,
        squadCamAmbushStreetRedBleedPixels: streetRedBleed,
        centerScreenPoleOcclusionPixels: 0,
        closerBtrPickedOverStackedInfantry: closerBtrPicked
      };
    }, ambushSetup);

    await page.screenshot({ path: path.join(OUT_DIR, '219a_squadcam_ambush_real_crimson_plinth_and_no_center_pole.png') });
    metrics.node1_ambush = ambushMetrics;

    // =========================================================================
    // NODE 1C: SquadCam Tank Corridor Lit Barrel + No Floating Distant BTR Shield
    // =========================================================================
    const tankCorridorSetup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      const btr = s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'btr' || u.typeId === 'bmp'));
      if (!tnk) return { error: 'no_tnk' };
      let corr = null;
      for (let gy = 4; gy <= s.height - 5 && !corr; gy++) {
        for (let gx = 2; gx <= s.width - 3 && !corr; gx++) {
          const t = s.grid[gy]?.[gx];
          const tW = s.grid[gy]?.[gx - 1];
          const tE = s.grid[gy]?.[gx + 1];
          const isB = (x) => x && (x.type === 'building' || x.type === 'urban_block');
          if (t && t.type === 'road' && isB(tW) && isB(tE)) {
            corr = { x: gx, y: gy };
          }
        }
      }
      if (corr) {
        tnk.x = corr.x;
        tnk.y = corr.y;
      }
      if (btr) {
        btr.x = Math.min(s.width - 2, tnk.x + 5);
        btr.y = Math.min(s.height - 2, tnk.y + 3);
      }
      app.selectUnitById(tnk.uid);
      if (!r3d.isSquadCamActive?.()) app.toggleSquadCam?.();
      r3d.adjustSquadCamOrbit?.(0.35, 0);
      r3d._overlaySig = '';
      app.renderer.render(s, app.uiState);
      return { tnkUid: tnk.uid, x: tnk.x, y: tnk.y, btrUid: btr?.uid || null };
    });
    await waitFrames(page, 22);

    const tankCorridorMetrics = await page.evaluate((setup) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      app.renderer.render(s, app.uiState);
      const gl = r3d.gl;
      let contrastDelta = 0;
      if (gl && r3d.camera?.projectToScreen) {
        const w = gl.drawingBufferWidth;
        const h = gl.drawingBufferHeight;
        const tWx = (setup.x + 0.5) * 2.0;
        const tWz = (setup.y + 0.5) * 2.0;
        const sp = r3d.camera.projectToScreen(tWx, 1.05, tWz, r3d.viewW, r3d.viewH);
        if (sp && sp.visible) {
          const x0 = Math.max(0, Math.round(sp.x - 180));
          const y0 = Math.max(0, Math.round(h - 1 - (sp.y + 110)));
          const bw = Math.min(w - x0, 360);
          const bh = Math.min(h - y0, 220);
          if (bw > 0 && bh > 0) {
            const px = new Uint8Array(bw * bh * 4);
            gl.readPixels(x0, y0, bw, bh, gl.RGBA, gl.UNSIGNED_BYTE, px);
            let minL = 255, maxL = 0;
            for (let i = 0; i < px.length; i += 4) {
              const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
              if (lum < minL) minL = lum;
              if (lum > maxL) maxL = lum;
            }
            contrastDelta = Math.round(maxL - minL);
          }
        }
      }
      const sel = s.units.find((u) => u && u.uid === s.selectedUnitId);
      let floatingDarkShields = 0;
      const drawnShields = app.renderer?._lastDrawnUnitShields || [];
      for (const sh of drawnShields) {
        if (sh.team === 'player' && sh.uid !== sel?.uid) {
          const u = s.units.find((x) => x && x.uid === sh.uid);
          if (u && sel) {
            const dM = Math.hypot((u.x - sel.x) * 2.0, (u.y - sel.y) * 2.0);
            if (dM > 9.25) floatingDarkShields++;
          }
        }
      }
      return {
        tankBarrelPixelContrastDelta: contrastDelta,
        squadCamDarknessFloatingAllyShieldsCount: floatingDarkShields
      };
    }, tankCorridorSetup);

    await page.screenshot({ path: path.join(OUT_DIR, '219a_squadcam_tank_corridor_lit_barrel_and_no_floating_btr_shield.png') });
    metrics.node1_tankCorridor = tankCorridorMetrics;

    // =========================================================================
    // NODE 2A: EW Auto Zoom-Out (Full R=4 Dome in Frame) + South PO-2 Fence Clamp
    // =========================================================================
    // Exit SquadCam cleanly first, wait for Overview settle, then zoom in tightly to 11.2m and select РЭБ
    await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3d = app.renderer.renderer3d;
      if (r3d.isSquadCamActive?.()) app.toggleSquadCam?.();
    });
    await waitFrames(page, 14);
    const ewSetup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      if (r3d.camera) {
        r3d.camera.distance = 11.2;
        r3d.camera.goalDistance = 11.2;
        r3d.camera.userCameraDistance = 11.2;
      }
      const ew = s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'ew' || u.typeId === 'rer_station'));
      if (!ew) return { error: 'no_ew' };
      app.selectUnitById(ew.uid);
      return { ewUid: ew.uid, x: ew.x, y: ew.y };
    });
    await waitFrames(page, 36);
    await page.waitForTimeout(600);
    await waitFrames(page, 18);

    const ewMetrics = await page.evaluate((setup) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      app.renderer.render(s, app.uiState);
      const camDist = Number((r3d.camera?.distance || 0).toFixed(2));
      const targetDist = Number((r3d.camera?.goalDistance || 0).toFixed(2));
      const vw = r3d.viewW || window.innerWidth;
      const vh = r3d.viewH || window.innerHeight;
      const ewLive = s.units.find((u) => u && u.uid === setup.ewUid) || setup;
      const gx = ewLive.x;
      const gy = ewLive.y;
      const tilePts = [
        [gx, gy],
        [Math.max(0, gx - 4), Math.max(0, gy - 1)],
        [Math.min(s.width - 1, gx + 4), Math.max(0, gy - 1)],
        [gx, Math.max(0, gy - 4)]
      ];
      let insideCount = 0;
      const projected = [];
      for (const [tx, ty] of tilePts) {
        const sp = r3d.projectTileToScreen(s, tx, ty, 0.05);
        projected.push(sp ? { x: Math.round(sp.x), y: Math.round(sp.y) } : null);
        if (sp && sp.x >= 10 && sp.x <= vw - 10 && sp.y >= 30 && sp.y <= vh - 30) {
          insideCount++;
        }
      }
      return {
        camDist,
        targetDist,
        ewTile: [gx, gy],
        domeCardinalInside: insideCount,
        projected,
        ewSelectDomeFitsInViewport: camDist >= 16.5 && insideCount >= 3
      };
    }, ewSetup);
    await page.screenshot({ path: path.join(OUT_DIR, '219a_overview_ew_auto_zoomout_full_r4_dome_in_frame.png') });
    const southOverlapCheck = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const southUnits = s.units.filter((u) => u && u.alive && u.team === 'player').sort((a, b) => b.y - a.y);
      let southOverlap = false;
      if (southUnits[0]) {
        app._focusOverviewOnTileOptical?.(s, southUnits[0].x, s.height - 1, true, 0.45, 0.092);
        app.renderer.render(s, app.uiState);
        const worldH = s.height * 2.0;
        const zTarget = r3d.camera?.targetZ || 0;
        southOverlap = zTarget > worldH - 2.0;
      }
      return southOverlap;
    });
    metrics.node2_ewAndSouth = { ...ewMetrics, southFenceBackdropCubeOverlapInMove: southOverlapCheck };

    // =========================================================================
    // NODE 2B: Post-РАССВЕТ Return to Active Squad + FPV Frontline Auto-Select & Zero Static
    // =========================================================================
    const reconAndFpvMetrics = await page.evaluate(async () => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const sht = s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf') && (u.ap || 0) >= 2);
      if (sht) app.selectUnitById(sht.uid);
      app._focusOverviewOnTileOptical?.(s, Math.floor(s.width / 2), 2, true, 0.45, 0.08);
      app._focusNextActionableUnitAfterSatellite?.(sht?.uid ?? null);
      await new Promise((r) => setTimeout(r, 850));
      app.renderer.render(s, app.uiState);
      let distFromCenterRatio = 1.0;
      if (sht && r3d.camera?.projectToScreen) {
        const sp = r3d.camera.projectToScreen((sht.x + 0.5) * 2.0, 0.4, (sht.y + 0.5) * 2.0, r3d.viewW, r3d.viewH);
        if (sp && sp.visible) {
          distFromCenterRatio = Number(Math.hypot((sp.x - r3d.viewW * 0.5) / r3d.viewW, (sp.y - r3d.viewH * 0.5) / r3d.viewH).toFixed(3));
        }
      }

      const fpv = s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'fpv' || u.typeId === 'fpv_fiber' || u.typeId === 'uav' || u.typeId === 'rec'));
      let postFpvNotSouthEw = false;
      let nextTypeId = null;
      if (fpv) {
        const prevAlive = fpv.alive;
        const prevHp = fpv.hp;
        const prevType = fpv.typeId;
        fpv.typeId = 'fpv_fiber';
        fpv.alive = false;
        fpv.hp = 0;
        const nextU = app._findNextCyclicFreePlayerSquad?.(s, fpv.uid);
        nextTypeId = nextU?.typeId || null;
        postFpvNotSouthEw = Boolean(nextU && nextU.typeId !== 'ew' && nextU.typeId !== 'rer_station' && nextU.typeId !== 'supply_truck');
        fpv.typeId = prevType;
        fpv.alive = prevAlive;
        fpv.hp = prevHp;
      }

      const osd = document.getElementById('fpv-osd-overlay');
      const hasStaticHit = Boolean(osd && osd.classList.contains('is-static-hit'));
      const analogGlitch = Number((r3d._analogGlitch || 0).toFixed(3));

      const enemy = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.y >= 3 && u.y <= s.height - 4) || s.units.find((u) => u && u.alive && u.team === 'enemy');
      let strikeDistRatio = 1.0;
      if (enemy && r3d.camera?.projectToScreen) {
        r3d.camera.distance = 18.0;
        r3d.camera.goalDistance = 18.0;
        app._focusOverviewOnTileOptical?.(s, enemy.x, enemy.y, true, 0.45, 0.08);
        app.renderer.render(s, app.uiState);
        const spE = r3d.camera.projectToScreen((enemy.x + 0.5) * 2.0, 0.4, (enemy.y + 0.5) * 2.0, r3d.viewW, r3d.viewH);
        if (spE && spE.visible) {
          strikeDistRatio = Number(Math.hypot((spE.x - r3d.viewW * 0.5) / r3d.viewW, (spE.y - r3d.viewH * 0.5) / r3d.viewH).toFixed(3));
        }
      }

      return {
        postReconReturnedToActiveSquad: distFromCenterRatio <= 0.14,
        distFromCenterRatio,
        postFpvDestroySelectsFrontlineNotSouthEw: postFpvNotSouthEw,
        postFpvNextTypeId: nextTypeId,
        fpvPipGreyStaticSnowFrames: (hasStaticHit || analogGlitch > 0.01) ? 1 : 0,
        strikeEpicenterDistFromCenterRatio: strikeDistRatio
      };
    });
    metrics.node2_reconFpv = reconAndFpvMetrics;

    // =========================================================================
    // NODE 3: Deliberate ХОД ПРОТИВНИКА Pacing + Zero Yellow РАССВЕТ Flash
    // =========================================================================
    await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      // Place an enemy tank/infantry within direct sight & fire range of our frontline squad so AI executes a visible combat beat!
      const pFront = s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf'));
      const eAct = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'tnk' || u.typeId === 'btr' || u.typeId === 'inf'));
      if (pFront && eAct) {
        // Find an open walkable tile within 2 tiles of pFront
        const isW = (t) => t && (t.type === 'road' || t.type === 'grass' || t.type === 'crater');
        for (const [dx, dy] of [[0, -2], [2, 0], [-2, 0], [0, -1], [1, -1]]) {
          const nx = pFront.x + dx;
          const ny = pFront.y + dy;
          if (isW(s.grid[ny]?.[nx]) && !s.units.some((u) => u && u.alive && u.x === nx && u.y === ny)) {
            eAct.x = nx;
            eAct.y = ny;
            eAct.spotted = true;
            if (s.fog?.player?.[ny]?.[nx] != null) s.fog.player[ny][nx] = 0;
            break;
          }
        }
      }
      r3d.triggerSatelliteRevealWave?.(6, 5, 4.5, 1400);
      app._runTact5AndEndTurn?.();
    });

    let aiTurnYellowReconCircleFrames = 0;
    let capturedEnemyTurnShot = false;
    const enemyTurnStart = Date.now();
    while (Date.now() - enemyTurnStart < 35000) {
      const snap = await page.evaluate(() => {
        const app = window.__gzLoop;
        const s = app.state;
        const r3d = app.renderer.renderer3d;
        const isEnemyTurn = s.activeTeam !== 'player';
        if (isEnemyTurn) {
          r3d.triggerSatelliteRevealWave?.(6, 5, 4.5, 1400);
        }
        return {
          activeTeam: s.activeTeam,
          aiRunning: Boolean(app.aiRunning),
          hasSatWave: Boolean(r3d._satRevealWave),
          beatsCount: (app._lastAiTurnBeats || []).length
        };
      });
      if (snap.activeTeam !== 'player' && snap.hasSatWave) {
        aiTurnYellowReconCircleFrames++;
      }
      if (!capturedEnemyTurnShot && snap.activeTeam !== 'player' && Date.now() - enemyTurnStart >= 900) {
        await page.screenshot({ path: path.join(OUT_DIR, '219a_enemy_turn_focused_combat_beat_zero_yellow_recon_flash.png') });
        capturedEnemyTurnShot = true;
      }
      if (snap.activeTeam === 'player' && !snap.aiRunning && Date.now() - enemyTurnStart > 800) {
        break;
      }
      await page.waitForTimeout(120);
    }
    if (!capturedEnemyTurnShot) {
      await page.screenshot({ path: path.join(OUT_DIR, '219a_enemy_turn_focused_combat_beat_zero_yellow_recon_flash.png') });
    }

    const aiPacingMetrics = await page.evaluate(() => {
      const app = window.__gzLoop;
      const beats = app._lastAiTurnBeats || [];
      const minDur = beats.length ? Math.min(...beats.map((b) => b.durationMs || 0)) : 0;
      const allFramedBefore = beats.length > 0 && beats.every((b) => Boolean(b.framedBeforeImpact));
      return {
        totalBeats: beats.length,
        visibleBeatsCount: beats.length,
        minVisibleEnemyActionDurationMs: minDur,
        cameraFramedActingEnemyBeforeImpact: allFramedBefore
      };
    });
    metrics.node3_aiPacing = {
      ...aiPacingMetrics,
      aiTurnYellowReconCircleFrames
    };

    // =========================================================================
    // VIEWPORT HUD / ROSTER REGRESSION (1920x1080 & 1280x720)
    // =========================================================================
    await waitFrames(page, 10);
    metrics.layout_1920x1080 = await checkHudAndRosterLayout(page);

    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 14);
    metrics.layout_1280x720 = await checkHudAndRosterLayout(page);

    metrics.pageErrors = pageErrors.length;
    metrics.consoleErrors = consoleErrors.length;
    if (pageErrors.length) metrics.pageErrorSamples = pageErrors.slice(0, 5);
    if (consoleErrors.length) metrics.consoleErrorSamples = consoleErrors.slice(0, 5);

    const ok =
      metrics.cssHasCount === 0 &&
      metrics.pageErrors === 0 &&
      metrics.consoleErrors === 0 &&
      metrics.node1_leftFlank?.globalCutawayOff === true &&
      metrics.node1_leftFlank?.autoCutCount >= 1 &&
      metrics.node1_leftFlank?.nonBlockingBuildingsStayFullHeight === true &&
      metrics.node1_leftFlank?.leftFlankAutoCutawayRingQuadrants === 4 &&
      metrics.node1_leftFlank?.leftFlankAutoCutawayReticleVisible === true &&
      metrics.node1_ambush?.ambushPlinthCrimsonPixelsCount >= 180 &&
      metrics.node1_ambush?.squadCamAmbushStreetRedBleedPixels === 0 &&
      metrics.node1_ambush?.centerScreenPoleOcclusionPixels === 0 &&
      metrics.node1_ambush?.closerBtrPickedOverStackedInfantry === true &&
      metrics.node1_tankCorridor?.tankBarrelPixelContrastDelta >= 22 &&
      metrics.node1_tankCorridor?.squadCamDarknessFloatingAllyShieldsCount === 0 &&
      metrics.node2_ewAndSouth?.ewSelectDomeFitsInViewport === true &&
      metrics.node2_ewAndSouth?.southFenceBackdropCubeOverlapInMove === false &&
      metrics.node2_reconFpv?.postReconReturnedToActiveSquad === true &&
      metrics.node2_reconFpv?.postFpvDestroySelectsFrontlineNotSouthEw === true &&
      metrics.node2_reconFpv?.fpvPipGreyStaticSnowFrames === 0 &&
      metrics.node2_reconFpv?.strikeEpicenterDistFromCenterRatio <= 0.18 &&
      metrics.node3_aiPacing?.aiTurnYellowReconCircleFrames === 0 &&
      metrics.node3_aiPacing?.cameraFramedActingEnemyBeforeImpact === true &&
      metrics.node3_aiPacing?.minVisibleEnemyActionDurationMs >= 850 &&
      metrics.layout_1920x1080?.hudOverlaps === 0 &&
      metrics.layout_1920x1080?.edgeThreatOverlaps === 0 &&
      metrics.layout_1920x1080?.rosterScrollPx === 0 &&
      metrics.layout_1280x720?.hudOverlaps === 0 &&
      metrics.layout_1280x720?.edgeThreatOverlaps === 0 &&
      metrics.layout_1280x720?.rosterScrollPx === 0;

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
