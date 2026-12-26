import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'tmp_220b_verify');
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
    const isVisBtn = (el) => {
      if (!el || el.classList.contains('hidden')) return false;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) return false;
      const r = el.getBoundingClientRect();
      return r.width > 4 && r.height > 4;
    };
    const vButtons = Array.from(document.querySelectorAll('#hud-6a button')).filter((b) => {
      if (!isVisBtn(b)) return false;
      const kbd = b.querySelector('kbd');
      return (kbd && kbd.textContent.trim().toUpperCase() === 'V') || b.id === 'hud6a-btn-cam' || b.id === 'hud6a-immersion-pill';
    }).length;
    return { hudOverlaps, rosterHorizontalScrollPx, vButtons };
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
    // NODE 1: Zero Arty Spoilers (3D & 2D) + Zero EW Activation Toast Spam
    // =========================================================================
    const node1Res = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;

      // Track any EW toast appearing in DOM click-feedback-toast across all actions
      let ewEnabledToastPopupCount = 0;
      const checkEwToast = () => {
        const el = document.getElementById('click-feedback-toast');
        if (!el || el.classList.contains('hidden')) return;
        const txt = (el.textContent || '').trim();
        if (/включена\s+рэб|купол\s+рэб|ew\s+(?:dome|active|enabled|on)|радиус\s+[34]\s*кл/i.test(txt)) {
          ewEnabledToastPopupCount++;
        }
      };

      // Inject 2 active enemy artillery pendingTelegraphs on Turn 2 and verify 0 3D vertices & 0 2D banners!
      s.turn = 2;
      s.pendingTelegraphs = [
        {
          id: 'tg_e1',
          team: 'enemy',
          impactTurn: 2,
          impactTiles: [
            { x: 6, y: 7 }, { x: 7, y: 7, isCenter: true }, { x: 8, y: 7 },
            { x: 6, y: 8 }, { x: 7, y: 8 }, { x: 8, y: 8 }
          ]
        },
        {
          id: 'tg_e2',
          team: 'enemy',
          impactTurn: 2,
          impactTiles: [
            { x: 10, y: 7 }, { x: 11, y: 7, isCenter: true }, { x: 12, y: 7 },
            { x: 10, y: 8 }, { x: 11, y: 8 }, { x: 12, y: 8 }
          ]
        }
      ];

      // Cycle all player cards, click EW weapon button, try legacy EW toast call, hover EW dome
      const playerUnits = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker');
      for (const pu of playerUnits) {
        app.selectUnitById(pu.uid, { fromSquadStrip: true });
        if (pu.typeId === 'ew' || pu.typeId === 'rer_station') {
          app.setAssaultWeaponMode?.('mg');
          app.ui?.showClickFeedback?.(null, null, 'Включена РЭБ (радиус 3 кл.)', '', 'info', 2000);
        }
        checkEwToast();
      }
      // Return focus to ШТ-2 in Overview
      const sht2 = playerUnits.find((u) => u.typeId === 'ass') || playerUnits[0];
      if (sht2) app.selectUnitById(sht2.uid, { fromSquadStrip: true });
      app._focusOverviewOnTileOptical?.(s, 8, 8, true, 0.45, 0.08);
      r3d._artyTelegraphsSig = '';
      r3d._overlaySig = '';
      app.renderer.render(s, app.uiState);
      checkEwToast();

      const artyVerts = (r3d.cache._map.get('ov:artyTelegraphs')?.count || 0) + (r3d.cache._map.get('ov:artyTelegraphsFill')?.count || 0);
      const artyBanners = app.renderer._lastMarkerStats?.telegraphLabeledBadgesCount || 0;
      return {
        enemyArtyTelegraph3dVertices: artyVerts,
        enemyArtyWarning2dBannersCount: artyBanners,
        ewEnabledToastPopupCount
      };
    });
    await page.screenshot({ path: path.join(OUT_DIR, '220b_turn2_clean_city_zero_arty_warning_boxes_zero_ew_spam.png') });
    metrics.node1_noSpoilersNoEwSpam = node1Res;

    // =========================================================================
    // NODE 3: 100% Monochrome Black-and-White Assault (`ШТ`) vs Infantry (`ПХ`) Map Shields
    // =========================================================================
    const node3Res = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const ctx2d = app.renderer?.canvas?.getContext('2d');
      const dpr = window.devicePixelRatio || 1;
      // Frame the frontline row where ШТ-1..3 and ПХ-1..2 stand side-by-side
      const sht = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const inf = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
      if (sht) app.selectUnitById(sht.uid, { fromSquadStrip: true });
      app._focusOverviewOnTileOptical?.(s, sht ? sht.x : 6, sht ? sht.y : 11, true, 0.45, 0.08);
      // Zoom slightly in for a crisp close-up screenshot of ШТ vs ПХ monochrome shields
      r3d.camera.distance = 17.5;
      r3d.camera.goalDistance = 17.5;
      r3d.camera.update(0.016, r3d.viewW, r3d.viewH);
      app.renderer.render(s, app.uiState);

      let playerMapShieldBlueCyanPixels = 0;
      let selectedUnitShieldYellowPixels = 0;
      const captureShieldPatch = (u) => {
        if (!u || !ctx2d) return null;
        const isVeh = u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv';
        const isAir = u.typeId === 'fpv' || u.typeId === 'fpv_fiber' || u.typeId === 'uav' || u.typeId === 'rec';
        const liftY = isAir ? 1.38 : (isVeh ? 1.04 : 0.94);
        const sp = r3d.projectTileToScreen(s, u.x, u.y, liftY);
        if (!sp?.visible) return null;
        const x0 = Math.max(0, Math.round((sp.x - 12) * dpr));
        const y0 = Math.max(0, Math.round((sp.y - 25) * dpr));
        return ctx2d.getImageData(x0, y0, 24, 24).data;
      };
      const playerUnits = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker');
      for (const pu of playerUnits) {
        const data = captureShieldPatch(pu);
        if (!data) continue;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 120) continue;
          const r = data[i], g = data[i + 1], b = data[i + 2];
          // Strict blue/cyan check: B - R > 28 (ignores subtle slate steel #0F172A where B-R=27 at luma 20)
          if (b - r > 28 && b > 95) playerMapShieldBlueCyanPixels++;
          // Strict yellow check on selected unit shield
          if (pu.uid === s.selectedUnitId && r > 190 && g > 155 && b < 90) selectedUnitShieldYellowPixels++;
        }
      }
      const patchSht = captureShieldPatch(sht);
      const patchInf = captureShieldPatch(inf);
      let assaultVsInfantryMonochromeShieldDiffPixels = 0;
      if (patchSht && patchInf && patchSht.length === patchInf.length) {
        for (let i = 0; i < patchSht.length; i += 4) {
          const dLum = Math.abs(
            (0.299 * patchSht[i] + 0.587 * patchSht[i + 1] + 0.114 * patchSht[i + 2]) -
            (0.299 * patchInf[i] + 0.587 * patchInf[i + 1] + 0.114 * patchInf[i + 2])
          );
          if (dLum >= 28) assaultVsInfantryMonochromeShieldDiffPixels++;
        }
      }
      return {
        playerMapShieldBlueCyanPixels,
        selectedUnitShieldYellowPixels,
        assaultVsInfantryMonochromeShieldDiffPixels
      };
    });
    await page.screenshot({ path: path.join(OUT_DIR, '220b_monochrome_bw_assault_vs_infantry_map_shields.png') });
    metrics.node3_monochromeShields = node3Res;

    // =========================================================================
    // NODE 2A: Tactical Military Ambush Intercept Vector + Single Clean Badge (Zero Cartoon Orange Arrow!)
    // =========================================================================
    await startFreshBakhmut();
    const node2aRes = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const sht1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const ambX = 7, ambY = 6, tgtX = 7, tgtY = 8;
      if (sht1) {
        sht1.x = tgtX; sht1.y = tgtY;
        app.selectUnitById(sht1.uid);
      }
      app._focusOverviewOnTileOptical?.(s, tgtX, tgtY - 1, true, 0.45, 0.08);
      r3d.camera.distance = 17.0;
      r3d.camera.goalDistance = 17.0;
      r3d.camera.update(0.016, r3d.viewW, r3d.viewH);
      // Trigger ambush intercept cue + attempt duplicate move_halt banner to prove deduped single badge
      app.renderer._lastTacticalInterceptVectorRendered = false;
      app.renderer._lastCartoonOrangeAmbushArrowDrawn = false;
      app.renderer.spawnAmbushInterceptCue({
        fromX: ambX,
        fromY: ambY,
        toX: tgtX,
        toY: tgtY,
        label: 'ПЕРЕХВАТ ЗАСАДЫ',
        dmg: 18,
        unitId: sht1?.uid ?? null,
        lang: 'ru'
      });
      app.renderer.spawnMoveHaltBanner(tgtX, tgtY, 'Остановлен: засада', 'ambush', 2400);
      app.renderer.render(s, app.uiState);
      const activeAmbBadges = (app.renderer.floatingTexts || []).filter((ft) => {
        if (!ft) return false;
        const fx = ft.gx ?? ft.x, fy = ft.gy ?? ft.y;
        return (fx === tgtX && fy === tgtY) || (fx === ambX && fy === ambY);
      });
      return {
        cartoonOrangeAmbushArrowDrawn: Boolean(app.renderer._lastCartoonOrangeAmbushArrowDrawn),
        tacticalInterceptVectorRendered: Boolean(app.renderer._lastTacticalInterceptVectorRendered),
        ambushInterceptSimultaneousBadgesCount: activeAmbBadges.length,
        badgeText: activeAmbBadges[0]?.text || ''
      };
    });
    await page.screenshot({ path: path.join(OUT_DIR, '220b_tactical_ambush_intercept_vector_single_clean_badge.png') });
    metrics.node2a_ambushIntercept = node2aRes;

    // =========================================================================
    // NODE 2B + REGRESSION 2.20a: SquadCam Tank Shot on Right-Side Mortar -> Gritty Dark Blast (0 Orange Blob)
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

    // Verify direct shield pick regression + execute real tank shot + inspect blast pixels 120ms post-contact!
    const shotAndBlast = await page.evaluate((info) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const tnk = s.units.find((u) => u && u.uid === info.tnkUid);
      const eMor = s.units.find((u) => u && u.uid === info.eMorUid);
      let enemyMortarDirectShieldPickSuccess = false;
      let shotFiredWithBarrelAlignedDeg = 999;
      if (tnk && eMor) {
        const rect = (r3d._lastEnemyShieldRects || []).find((r) => r && r.unitId === eMor.uid);
        if (rect) {
          const pS = r3d.screenToMapTile(s, (rect.x0 + rect.x1) * 0.5, (rect.y0 + rect.y1) * 0.5);
          enemyMortarDirectShieldPickSuccess = Boolean(pS && pS.x === eMor.x && pS.y === eMor.y);
        }
        s.pendingCombat = {
          attackerId: tnk.uid,
          defenderId: eMor.uid,
          tx: eMor.x,
          ty: eMor.y,
          preview: { expectedDamage: 60 }
        };
        app.confirmCombat?.();
        // Trigger gritty shell impact explosion at mortar tile
        r3d.spawnExplosion3D(eMor.x, eMor.y, 1.0, false, 0, { compactBlast: true });
        const ori = r3d._unitWorldOrientation?.get?.(tnk.uid);
        const wantYaw = Math.atan2(-(eMor.y - tnk.y), eMor.x - tnk.x);
        if (ori && Number.isFinite(ori.muzzleYaw)) {
          let d = wantYaw - ori.muzzleYaw;
          while (d > Math.PI) d -= Math.PI * 2;
          while (d < -Math.PI) d += Math.PI * 2;
          shotFiredWithBarrelAlignedDeg = +(Math.abs(d) * (180 / Math.PI)).toFixed(2);
        }
      }
      return { enemyMortarDirectShieldPickSuccess, shotFiredWithBarrelAlignedDeg };
    }, blastSetup);
    // Advance ~130ms (8 frames) after contact so compact spark has decayed into gritty dark-ash dust/smoke
    await waitFrames(page, 8);
    const blastPixels = await page.evaluate((info) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const gl = r3d.gl;
      const vw = r3d.canvas.width, vh = r3d.canvas.height;
      const px = new Uint8Array(vw * vh * 4);
      gl.readPixels(0, 0, vw, vh, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const sp = r3d.projectTileToScreen(s, info.morX, info.morY, 0.65);
      let saturatedOrangeBlastBlobPixels = 0;
      if (sp?.visible) {
        const cx = Math.round(sp.x), cy = Math.round(sp.y);
        for (let sy = Math.max(0, cy - 80); sy <= Math.min(vh - 1, cy + 80); sy++) {
          const glY = vh - 1 - sy;
          for (let sx = Math.max(0, cx - 80); sx <= Math.min(vw - 1, cx + 80); sx++) {
            const idx = (glY * vw + sx) * 4;
            const r = px[idx], g = px[idx + 1], b = px[idx + 2];
            if (r >= 210 && g >= 90 && g <= 165 && b <= 55) saturatedOrangeBlastBlobPixels++;
          }
        }
      }
      return { saturatedOrangeBlastBlobPixels };
    }, blastSetup);
    await page.screenshot({ path: path.join(OUT_DIR, '220b_squadcam_tank_hit_gritty_dark_blast_no_orange_blob.png') });
    metrics.node2b_grittyBlast = { ...shotAndBlast, ...blastPixels };

    // Quick regression locks from 2.20a (UAV [V] blocked + p95 FPS + HUD 1080/720)
    const reg220a = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const uav2 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
      let uavCanEnterSquadCam = false;
      if (uav2) {
        app.selectUnitById(uav2.uid, { fromSquadStrip: true });
        uavCanEnterSquadCam = Boolean(app.toggleSquadCam?.() || r3d.isSquadCamActive());
      }
      return { uavCanEnterSquadCam };
    });
    metrics.regression220a = reg220a;

    // Frame stability p95 over 45 frames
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
      node1Res.enemyArtyTelegraph3dVertices === 0 &&
      node1Res.enemyArtyWarning2dBannersCount === 0 &&
      node1Res.ewEnabledToastPopupCount === 0 &&
      node2aRes.cartoonOrangeAmbushArrowDrawn === false &&
      node2aRes.tacticalInterceptVectorRendered === true &&
      node2aRes.ambushInterceptSimultaneousBadgesCount === 1 &&
      shotAndBlast.enemyMortarDirectShieldPickSuccess === true &&
      shotAndBlast.shotFiredWithBarrelAlignedDeg <= 3.5 &&
      blastPixels.saturatedOrangeBlastBlobPixels === 0 &&
      node3Res.playerMapShieldBlueCyanPixels === 0 &&
      node3Res.selectedUnitShieldYellowPixels === 0 &&
      node3Res.assaultVsInfantryMonochromeShieldDiffPixels >= 140 &&
      reg220a.uavCanEnterSquadCam === false &&
      metrics.hud1080.hudOverlaps === 0 &&
      metrics.hud1080.rosterHorizontalScrollPx === 0 &&
      metrics.hud1080.vButtons <= 1 &&
      metrics.hud720.hudOverlaps === 0 &&
      metrics.hud720.rosterHorizontalScrollPx === 0 &&
      metrics.hud720.vButtons <= 1 &&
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
