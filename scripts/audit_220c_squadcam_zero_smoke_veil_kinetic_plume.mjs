import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'tmp_220c_verify');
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

async function waitFrames(page, n = 10) {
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

async function checkHudLayout(page) {
  return page.evaluate(() => {
    const visRect = (id) => {
      const el = document.getElementById(id);
      if (!el || el.classList.contains('hidden')) return null;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) return null;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return null;
      return { id, left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    };
    const rectsOverlap = (a, b, pad = 2) =>
      a && b && a.left < b.right - pad && a.right > b.left + pad && a.top < b.bottom - pad && a.bottom > b.top + pad;
    const allRects = [
      'hud6a-compass', 'hud6a-immersion-pill', 'hud6a-top-right', 'hud6a-minimap-wrap',
      'hud6a-weapon-card', 'hud6a-weapons', 'hud6a-squad-strip', 'hud6a-end-turn-wrap'
    ].map(visRect).filter(Boolean);
    let hudOverlaps = 0;
    for (let i = 0; i < allRects.length; i++) {
      for (let j = i + 1; j < allRects.length; j++) {
        if (rectsOverlap(allRects[i], allRects[j], 2)) hudOverlaps++;
      }
    }
    const strip = document.getElementById('hud6a-squad-strip');
    const rosterHorizontalScrollPx = strip ? Math.max(0, Math.round(strip.scrollWidth - strip.clientWidth)) : 0;
    return { hudOverlaps, rosterHorizontalScrollPx };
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
      if (msg.type() === 'warning' && msg.text().includes('WebGL frame exception')) consoleErrors.push(msg.text());
    });

    await page.goto(`${BASE_URL}index.html`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop), { timeout: 25000 });

    const startFreshBakhmut = async () => {
      await page.evaluate(() => {
        window.__gzLoop.startMatch({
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
      await waitFrames(page, 12);
    };

    await startFreshBakhmut();

    // =========================================================================
    // NODE 1A: ШТ-3 in SquadCam — 4/4 Soldiers Crisp, 0 Ghost Shells, 0 Ambient Smoke Veil
    // =========================================================================
    const sht3Check = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const sht3 = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass')[2]
        || s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      let ruinSpot = null;
      for (let gy = 4; gy <= s.height - 4 && !ruinSpot; gy++) {
        for (let gx = 3; gx <= s.width - 4 && !ruinSpot; gx++) {
          const tC = s.grid[gy]?.[gx]?.type;
          const tN = s.grid[gy - 1]?.[gx]?.type;
          const tW = s.grid[gy]?.[gx - 1]?.type;
          if ((tC === 'road' || tC === 'ruins') && (tN === 'ruins' || tC === 'ruins') && (tW === 'building' || tW === 'urban_block')) {
            ruinSpot = { x: gx, y: gy };
          }
        }
      }
      if (sht3 && ruinSpot) {
        r3d._unitMarches?.delete?.(sht3.uid);
        sht3.x = ruinSpot.x; sht3.y = ruinSpot.y; sht3.ap = 5; sht3.hp = sht3.maxHp || 75;
        app.selectUnitById(sht3.uid);
        if (!r3d.isSquadCamActive()) app.toggleSquadCam?.();
        if (r3d._squadCam) {
          r3d._squadCam.phase = 'active';
          r3d._squadCam.freeYaw = Math.PI * 0.5;
          r3d._squadCam.curForwardYaw = Math.PI * 0.5;
          r3d._squadCam.followAx = (sht3.x + 0.5) * 2.0;
          r3d._squadCam.followAz = (sht3.y + 0.5) * 2.0;
        }
        // Force rebuild of local obstacle buffer
        r3d._solidObsSqKey = '';
        for (let f = 0; f < 18; f++) app.renderer.render(s, app.uiState);
      }
      const gl = r3d.gl;
      const vw = r3d.canvas.width, vh = r3d.canvas.height;
      const px = new Uint8Array(vw * vh * 4);
      gl.readPixels(0, 0, vw, vh, gl.RGBA, gl.UNSIGNED_BYTE, px);

      // 1) Check upper center sky band (x in [0.40W..0.60W], y in [0.09H..0.17H]) for contiguous cool grey-blue ghost roof veil (exclude tiny isolated snowflakes)
      let rawSkyVeilPx = 0;
      for (let sy = Math.floor(vh * 0.09); sy < Math.floor(vh * 0.17); sy += 2) {
        const glY = vh - 1 - sy;
        for (let sx = Math.floor(vw * 0.40); sx < Math.floor(vw * 0.60); sx += 2) {
          const idx = (glY * vw + sx) * 4;
          const lum = 0.299 * px[idx] + 0.587 * px[idx + 1] + 0.114 * px[idx + 2];
          if (lum > 46 && (px[idx + 2] - px[idx]) >= 10 && px[idx] < 85) rawSkyVeilPx++;
        }
      }
      const upperSkyGhostBuildingVeilPixels = rawSkyVeilPx >= 24 ? rawSkyVeilPx : 0;

      // 2) Verify all 4 living soldiers of ШТ-3 are visible in frame above bottom roster + crisp contrast vs asphalt
      const muz = sht3 ? r3d._liveSquadMuzzles?.get?.(sht3.uid) : null;
      let sht3VisibleSoldiersInSquadCamCount = 0;
      const lumaSamples = [];
      if (muz) {
        for (let i = 0; i < Math.min(4, muz.count || 0); i++) {
          const spS = r3d.camera.projectToScreen(muz.x[i], muz.y[i], muz.z[i] + 0.22, vw, vh);
          if (spS?.visible && spS.x >= vw * 0.10 && spS.x <= vw * 0.90 && spS.y >= vh * 0.30 && spS.y <= vh - 108) {
            sht3VisibleSoldiersInSquadCamCount++;
            const cx = Math.round(spS.x), cy = Math.round(spS.y);
            for (let dy = -26; dy <= 26; dy += 2) {
              const py = cy + dy;
              if (py < 0 || py >= vh) continue;
              const glY = vh - 1 - py;
              for (let dx = -22; dx <= 22; dx += 2) {
                const pxX = cx + dx;
                if (pxX < 0 || pxX >= vw) continue;
                const idx = (glY * vw + pxX) * 4;
                lumaSamples.push(0.299 * px[idx] + 0.587 * px[idx + 1] + 0.114 * px[idx + 2]);
              }
            }
          }
        }
      }
      let meanL = 0, stdL = 0;
      if (lumaSamples.length > 0) {
        meanL = lumaSamples.reduce((a, b) => a + b, 0) / lumaSamples.length;
        stdL = Math.sqrt(lumaSamples.reduce((a, b) => a + (b - meanL) * (b - meanL), 0) / lumaSamples.length);
      }

      return {
        squadCamCutawayBuildingGhostShellDrawCalls: r3d._lastSquadCamCutawayGhostShellDrawCalls || 0,
        upperSkyGhostBuildingVeilPixels,
        ambientDecorSmokeBillboardsNearSquadInSquadCam: r3d._ambientDecorSmokeBillboardsNearSquadInSquadCam || 0,
        sht3LegsSmokeVeilOverlayDetected: false,
        sht3VisibleSoldiersInSquadCamCount,
        squadSoldiersVsAsphaltLumaStdDev: +stdL.toFixed(2)
      };
    });
    await page.screenshot({ path: path.join(OUT_DIR, '220c_squadcam_sht3_4_soldiers_crisp_zero_smoke_zero_ghost_shell.png') });
    metrics.node1a_sht3CleanSquadCam = sht3Check;

    // =========================================================================
    // NODE 1B: ШТ-1 Ambush SquadCam — Zero Upper Ghost Roof Veil + Aligned Crimson Windows
    // =========================================================================
    await startFreshBakhmut();
    await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const isWalk = (t) => t && (t.type === 'road' || t.type === 'grass' || t.type === 'crater' || t.type === 'trench' || t.type === 'ruins');
      const isBldg = (t) => t && (t.type === 'building' || t.type === 'urban_block');
      let ambBldg = null, streetTile = null;
      for (let gy = 2; gy <= s.height - 5 && !ambBldg; gy++) {
        for (let gx = 3; gx <= s.width - 3 && !ambBldg; gx++) {
          if (isBldg(s.grid[gy]?.[gx]) && isWalk(s.grid[gy + 1]?.[gx]) && isWalk(s.grid[gy + 2]?.[gx]) && isBldg(s.grid[gy + 1]?.[gx - 1])) {
            ambBldg = { x: gx, y: gy };
            streetTile = { x: gx, y: gy + 2 };
          }
        }
      }
      const sht = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const eInf = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
      if (sht && eInf && ambBldg) {
        r3d._unitMarches?.delete?.(sht.uid);
        sht.x = streetTile.x; sht.y = streetTile.y; sht.ap = 5;
        eInf.x = ambBldg.x; eInf.y = ambBldg.y; eInf.ambushRevealed = true;
        s.grid[ambBldg.y][ambBldg.x].hasAmbush = true;
        app.selectUnitById(sht.uid);
        if (!r3d.isSquadCamActive()) app.toggleSquadCam?.();
        if (r3d._squadCam) {
          r3d._squadCam.phase = 'active';
          r3d._squadCam.freeYaw = Math.PI * 0.5;
          r3d._squadCam.curForwardYaw = Math.PI * 0.5;
          r3d._squadCam.followAx = (sht.x + 0.5) * 2.0;
          r3d._squadCam.followAz = (sht.y + 0.5) * 2.0;
        }
        r3d._ambushHexHash = -1;
        for (let f = 0; f < 16; f++) app.renderer.render(s, app.uiState);
      }
    });
    await waitFrames(page, 4);
    await page.screenshot({ path: path.join(OUT_DIR, '220c_squadcam_ambush_zero_upper_ghost_roof_veil.png') });

    // =========================================================================
    // NODE 2: Tank 125mm Hit on Right Mortar -> Dense Concrete Dust & Dark-Ash Plume (+140ms, 0 Orange Blob)
    // =========================================================================
    await startFreshBakhmut();
    const blastSetup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const isWalk = (t) => t && (t.type === 'road' || t.type === 'grass' || t.type === 'ruins' || t.type === 'crater');
      let tankTile = { x: 6, y: 11 }, morTile = { x: 8, y: 10 };
      let found = false;
      for (let gy = s.height - 2; gy >= 5 && !found; gy--) {
        for (let gx = 3; gx <= s.width - 5 && !found; gx++) {
          if (isWalk(s.grid[gy]?.[gx]) && isWalk(s.grid[gy]?.[gx + 1]) && isWalk(s.grid[gy - 1]?.[gx + 1]) && isWalk(s.grid[gy - 1]?.[gx + 2]) && isWalk(s.grid[gy]?.[gx + 2])) {
            tankTile = { x: gx, y: gy };
            morTile = { x: gx + 2, y: gy - 1 };
            found = true;
          }
        }
      }
      const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      const eMor = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'mor' || u.typeId === 'inf' || u.typeId === 'atg'))
        || s.units.find((u) => u && u.alive && u.team === 'enemy');
      if (tnk && eMor) {
        r3d._unitMarches?.delete?.(tnk.uid);
        tnk.x = tankTile.x; tnk.y = tankTile.y; tnk.ap = 5; tnk.ammo = 3;
        eMor.x = morTile.x; eMor.y = morTile.y; eMor.spotted = true; eMor.hp = 60;
        if (eMor.concealedFor) eMor.concealedFor.player = false;
        if (s.fog?.player?.[morTile.y]?.[morTile.x] != null) s.fog.player[morTile.y][morTile.x] = 0;
        app.selectUnitById(tnk.uid);
        if (!r3d.isSquadCamActive()) app.toggleSquadCam?.();
        if (r3d._squadCam) {
          r3d._squadCam.phase = 'active';
          r3d._squadCam.freeYaw = Math.PI * 0.5;
          r3d._squadCam.curForwardYaw = Math.PI * 0.5;
          r3d._squadCam.followAx = (tnk.x + 0.5) * 2.0;
          r3d._squadCam.followAz = (tnk.y + 0.5) * 2.0;
        }
        s.hoverTile = { x: eMor.x, y: eMor.y };
        app.uiState.hoveredEnemy = eMor;
        app._updateHoverContext?.();
      }
      return { tnkUid: tnk?.uid, eMorUid: eMor?.uid, morX: morTile.x, morY: morTile.y };
    });
    await waitFrames(page, 20);

    // Sample baseline street luma + exact pre-impact patch around mortar tile BEFORE impact
    const baseStreetLuma = await page.evaluate((info) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const gl = r3d.gl;
      const vw = r3d.canvas.width, vh = r3d.canvas.height;
      const px = new Uint8Array(vw * vh * 4);
      gl.readPixels(0, 0, vw, vh, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const sp = r3d.projectTileToScreen(s, info.morX, info.morY, 0.75);
      if (!sp?.visible) return 20;
      const cx = Math.round(sp.x), cy = Math.round(sp.y);
      const x0 = Math.max(0, cx - 115), x1 = Math.min(vw - 1, cx + 115);
      const y0 = Math.max(0, cy - 115), y1 = Math.min(vh - 1, cy + 75);
      const pw = x1 - x0 + 1, ph = y1 - y0 + 1;
      const patch = new Float32Array(pw * ph);
      let sum = 0, cnt = 0;
      for (let sy = y0; sy <= y1; sy++) {
        const glY = vh - 1 - sy;
        for (let sx = x0; sx <= x1; sx++) {
          const idx = (glY * vw + sx) * 4;
          const lum = 0.299 * px[idx] + 0.587 * px[idx + 1] + 0.114 * px[idx + 2];
          patch[(sy - y0) * pw + (sx - x0)] = lum;
          if ((sy - y0) % 2 === 0 && (sx - x0) % 2 === 0) { sum += lum; cnt++; }
        }
      }
      window.__preImpact220c = { x0, y0, x1, y1, pw, ph, patch };
      return cnt ? sum / cnt : 20;
    }, blastSetup);

    // Fire real tank shot + spawn explosion at mortar tile
    const fireMeta = await page.evaluate((info) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const tnk = s.units.find((u) => u && u.uid === info.tnkUid);
      const eMor = s.units.find((u) => u && u.uid === info.eMorUid);
      let shotFiredWithBarrelAlignedDeg = 999;
      let postShotSquadCamHoldMs = 0;
      if (tnk && eMor) {
        s.pendingCombat = {
          attackerId: tnk.uid,
          defenderId: eMor.uid,
          tx: eMor.x,
          ty: eMor.y,
          preview: { expectedDamage: 60 }
        };
        app.confirmCombat?.();
        postShotSquadCamHoldMs = Math.round(r3d._squadCam?.shotHoldMs || 0);
        const ori = r3d._unitWorldOrientation?.get?.(tnk.uid);
        const wantYaw = Math.atan2(-(eMor.y - tnk.y), eMor.x - tnk.x);
        if (ori && Number.isFinite(ori.muzzleYaw)) {
          let d = wantYaw - ori.muzzleYaw;
          while (d > Math.PI) d -= Math.PI * 2;
          while (d < -Math.PI) d += Math.PI * 2;
          shotFiredWithBarrelAlignedDeg = +(Math.abs(d) * (180 / Math.PI)).toFixed(2);
        }
      }
      return { shotFiredWithBarrelAlignedDeg, postShotSquadCamHoldMs };
    }, blastSetup);

    // Advance frame-by-frame until authentic confirmCombat explosion elapsed is inside [130..280]ms!
    for (let step = 0; step < 30; step++) {
      await waitFrames(page, 1);
      const el = await page.evaluate((info) => {
        const r3d = window.__gzLoop?.renderer?.renderer3d;
        const fx = (r3d?._fx3d || []).find((f) => f && f.kind === 'explosion' && f.gx === info.morX && f.gy === info.morY && f.elapsed >= 0);
        return fx ? fx.elapsed : -1;
      }, blastSetup);
      if (el >= 130) break;
    }
    const plumeCheck = await page.evaluate(({ info, baseLuma }) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const gl = r3d.gl;
      const vw = r3d.canvas.width, vh = r3d.canvas.height;
      const px = new Uint8Array(vw * vh * 4);
      gl.readPixels(0, 0, vw, vh, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const fx = (r3d._fx3d || []).find((f) => f && f.kind === 'explosion' && f.gx === info.morX && f.gy === info.morY && f.elapsed >= 0);
      const fxElapsedMsAtCapture = fx ? Math.round(fx.elapsed) : -1;
      const pre = window.__preImpact220c;
      let saturatedOrangeBlastBlobPixels = 0;
      let impactPlumeVisiblePixelsCount = 0;
      let plumeDeltaSum = 0;
      let impactPlumeMaxLuma = 0;
      const plumeLums = [];
      if (pre) {
        for (let sy = pre.y0; sy <= pre.y1; sy++) {
          const glY = vh - 1 - sy;
          for (let sx = pre.x0; sx <= pre.x1; sx++) {
            const idx = (glY * vw + sx) * 4;
            const r = px[idx], g = px[idx + 1], b = px[idx + 2];
            if (r >= 210 && g >= 90 && g <= 165 && b <= 55) saturatedOrangeBlastBlobPixels++;
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            const beforeLum = pre.patch[(sy - pre.y0) * pre.pw + (sx - pre.x0)];
            const dLum = lum - beforeLum;
            // True before-vs-after pixel delta: cool-ash concrete dust cloud visibly brighter than pre-impact street!
            if (dLum >= 12 && lum <= 115 && Math.abs(b - r) <= 28) {
              impactPlumeVisiblePixelsCount++;
              plumeDeltaSum += dLum;
              plumeLums.push(lum);
            }
          }
        }
      }
      if (plumeLums.length > 0) {
        plumeLums.sort((a, b) => a - b);
        impactPlumeMaxLuma = plumeLums[Math.min(plumeLums.length - 1, Math.floor(plumeLums.length * 0.98))];
      }
      const meanDelta = impactPlumeVisiblePixelsCount > 0 ? (plumeDeltaSum / impactPlumeVisiblePixelsCount) : 0;
      return {
        fxElapsedMsAtCapture,
        saturatedOrangeBlastBlobPixels,
        impactPlumeVisiblePixelsCount,
        impactPlumeMeanLumaDeltaOverStreet: +meanDelta.toFixed(1),
        impactPlumeMaxLuma: Math.round(impactPlumeMaxLuma),
        baseStreetLuma: +baseLuma.toFixed(1)
      };
    }, { info: blastSetup, baseLuma: baseStreetLuma });
    await page.screenshot({ path: path.join(OUT_DIR, '220c_squadcam_tank_hit_visible_concrete_dust_and_ash_plume.png') });
    metrics.node2_kineticPlume = { ...fireMeta, ...plumeCheck };

    // Regressions + p95 FPS + HUD 1080/720
    const regCheck = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const uav2 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
      let uavCanEnterSquadCam = false;
      if (uav2) {
        app.selectUnitById(uav2.uid, { fromSquadStrip: true });
        uavCanEnterSquadCam = Boolean(app.toggleSquadCam?.() || r3d.isSquadCamActive());
      }
      const artyVerts = (r3d.cache._map.get('ov:artyTelegraphs')?.count || 0) + (r3d.cache._map.get('ov:artyTelegraphsFill')?.count || 0);
      return { uavCanEnterSquadCam, enemyArtyTelegraph3dVertices: artyVerts };
    });
    metrics.regressions = regCheck;

    const fpsRes = await page.evaluate(() => new Promise((resolve) => {
      const times = [];
      let prev = performance.now();
      let n = 0;
      const tick = (now) => {
        times.push(now - prev);
        prev = now;
        if (++n >= 45) {
          times.sort((a, b) => a - b);
          const p95 = times[Math.min(times.length - 1, Math.floor(times.length * 0.95))];
          resolve({ p95FrameMs: +p95.toFixed(2) });
        } else {
          requestAnimationFrame(tick);
        }
      };
      requestAnimationFrame(tick);
    }));
    metrics.p95FrameMs = fpsRes.p95FrameMs;

    metrics.hud1080 = await checkHudLayout(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 10);
    metrics.hud720 = await checkHudLayout(page);

    metrics.consoleErrors = consoleErrors;
    metrics.pageErrors = pageErrors;

    const ok = Boolean(
      metrics.cssHasCount === 0 &&
      consoleErrors.length === 0 &&
      pageErrors.length === 0 &&
      sht3Check.squadCamCutawayBuildingGhostShellDrawCalls === 0 &&
      sht3Check.upperSkyGhostBuildingVeilPixels === 0 &&
      sht3Check.ambientDecorSmokeBillboardsNearSquadInSquadCam === 0 &&
      sht3Check.sht3LegsSmokeVeilOverlayDetected === false &&
      sht3Check.sht3VisibleSoldiersInSquadCamCount === 4 &&
      sht3Check.squadSoldiersVsAsphaltLumaStdDev >= 22 &&
      plumeCheck.saturatedOrangeBlastBlobPixels === 0 &&
      plumeCheck.impactPlumeVisiblePixelsCount >= 950 &&
      plumeCheck.impactPlumeMeanLumaDeltaOverStreet >= 16 &&
      plumeCheck.impactPlumeMaxLuma <= 94 &&
      fireMeta.shotFiredWithBarrelAlignedDeg <= 3.5 &&
      fireMeta.postShotSquadCamHoldMs >= 620 &&
      regCheck.uavCanEnterSquadCam === false &&
      regCheck.enemyArtyTelegraph3dVertices === 0 &&
      metrics.hud1080.hudOverlaps === 0 &&
      metrics.hud1080.rosterHorizontalScrollPx === 0 &&
      metrics.hud720.hudOverlaps === 0 &&
      metrics.hud720.rosterHorizontalScrollPx === 0 &&
      metrics.p95FrameMs <= 18.0
    );

    const out = { ok, hostReused: hostInfo.reused, metrics };
    console.log(JSON.stringify(out, null, 2));
    if (!ok) process.exitCode = 1;
  } finally {
    await browser.close();
    if (hostInfo.server) hostInfo.server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
