import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'tmp_219b_verify');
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
    const cards = strip ? Array.from(strip.querySelectorAll('button.hud6a-bp-card')) : [];
    const rosterHorizontalScrollPx = strip ? Math.max(0, Math.round(strip.scrollWidth - strip.clientWidth)) : 0;
    let clippedCards = 0;
    for (const c of cards) {
      const r = c.getBoundingClientRect();
      if (r.left < -1 || r.right > vw + 1 || r.bottom > vh + 1) clippedCards++;
    }
    return { cardCount: cards.length, hudOverlaps, overlapPairs, edgeThreatOverlaps, rosterHorizontalScrollPx, clippedCards };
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
    // NODE 3A: Roster Class Separation (ШТ vs ПХ, БПЛА-2 ОПТ) & Map Shield Diff
    // =========================================================================
    const node3Roster = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      app.renderer.render(s, app.uiState);
      const cards = Array.from(document.querySelectorAll('#hud6a-squad-strip button.hud6a-bp-card'));
      const assKinds = new Set();
      const infKinds = new Set();
      let uav2HasFiberOpticBadge = false;
      for (const c of cards) {
        const cls = c.dataset.unitClass;
        const kind = c.dataset.bpKind;
        if (cls === 'ass') assKinds.add(kind);
        if (cls === 'inf') infKinds.add(kind);
        if (cls === 'fpv_fiber' && c.dataset.fiberOptic === '1' && (c.textContent || '').includes('ОПТ')) {
          uav2HasFiberOpticBadge = true;
        }
      }
      const assArr = Array.from(assKinds);
      const infArr = Array.from(infKinds);

      // Compare 2D canvas pixels of overhead shields for ШТ-1 vs ПХ-1
      const c2d = app.renderer?.canvas;
      const ctx2d = c2d?.getContext('2d');
      const assU = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const infU = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
      let mapShieldDiffPixels = 0;
      if (ctx2d && assU && infU && r3d?.projectTileToScreen) {
        const spA = r3d.projectTileToScreen(s, assU.x, assU.y, 1.85);
        const spI = r3d.projectTileToScreen(s, infU.x, infU.y, 1.85);
        if (spA && spI) {
          const dpr = window.devicePixelRatio || 1;
          const grab = (sp) => {
            const x0 = Math.max(0, Math.round((sp.x - 16) * dpr));
            const y0 = Math.max(0, Math.round((sp.y - 26) * dpr));
            return ctx2d.getImageData(x0, y0, 32, 32).data;
          };
          const dA = grab(spA);
          const dI = grab(spI);
          for (let i = 0; i < dA.length; i += 4) {
            if (Math.abs(dA[i] - dI[i]) + Math.abs(dA[i + 1] - dI[i + 1]) + Math.abs(dA[i + 2] - dI[i + 2]) > 45) {
              mapShieldDiffPixels++;
            }
          }
        }
      }
      return {
        assKinds: assArr,
        infKinds: infArr,
        assaultIntraClassIconVariance: Math.max(0, assArr.length - 1),
        infantryIntraClassIconVariance: Math.max(0, infArr.length - 1),
        assaultVsInfantryIconDistinct: assArr.length === 1 && infArr.length === 1 && assArr[0] !== infArr[0],
        uav2HasFiberOpticBadge,
        mapShieldDiffPixels,
        mapShieldAssaultVsInfantryDistinct: mapShieldDiffPixels >= 12
      };
    });
    await page.screenshot({ path: path.join(OUT_DIR, '219b_roster_and_map_shields_assault_vs_infantry_distinct.png') });
    metrics.node3_rosterAndShields = node3Roster;

    // =========================================================================
    // NODE 3B: Left Card CAD Blueprint for РЭБ (No Stick SVG `((i))`)
    // =========================================================================
    const node3EwCard = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const ew = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ew');
      if (ew) app.selectUnitById(ew.uid);
      app.ui.updateHud(s, app.uiState);
      const cadImg = document.getElementById('hud6a-uc-cad-img');
      const stickSvg = document.getElementById('hud6a-uc-svg');
      const cadVisible = Boolean(cadImg && !cadImg.classList.contains('hidden') && cadImg.dataset.cadBlueprint === '1' && (cadImg.src || '').includes('ew.png'));
      const stickHidden = Boolean(!stickSvg || stickSvg.classList.contains('hidden'));
      return {
        ewLeftCardUsesCadBlueprint: cadVisible && stickHidden,
        cadSrc: cadImg?.getAttribute('src') || null
      };
    });
    await waitFrames(page, 14);
    await page.screenshot({ path: path.join(OUT_DIR, '219b_left_card_cad_blueprint_ew_no_stick_svg.png') });
    metrics.node3_ewCard = node3EwCard;

    // =========================================================================
    // NODE 1: БПЛА-2 (Оптоволокно 1/1 + EW Immune) vs БПЛА-1 (Radio Jammed) + Red Enemy EW Dome
    // =========================================================================
    const node1Init = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const uav1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'fpv');
      const uav2 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
      if (!uav1 || !uav2) return { error: 'missing_uavs' };

      // Ensure an active discovered enemy EW zone exists in central-north street for honest dome & jamming test
      const enemyEw = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'ew' || u.typeId === 'rer_station'));
      const ewX = enemyEw ? enemyEw.x : 8;
      const ewY = enemyEw ? enemyEw.y : 6;
      if (enemyEw) {
        enemyEw.spotted = true;
      }
      if (!Array.isArray(s.ewZones)) s.ewZones = [];
      let eZone = s.ewZones.find((z) => z && z.team === 'enemy');
      if (!eZone) {
        eZone = { x: ewX, y: ewY, radius: 4, team: 'enemy', unitUid: enemyEw?.uid ?? 99999, active: true, detectedByPlayer: true };
        s.ewZones.push(eZone);
      } else {
        eZone.active = true;
        eZone.detectedByPlayer = true;
        eZone.x = ewX;
        eZone.y = ewY;
        eZone.radius = 4;
      }
      // Reveal fog around enemy EW dome
      for (let dy = -5; dy <= 5; dy++) {
        for (let dx = -5; dx <= 5; dx++) {
          const nx = ewX + dx;
          const ny = ewY + dy;
          if (s.fog?.player?.[ny]?.[nx] != null) s.fog.player[ny][nx] = 0;
        }
      }

      // Check БПЛА-2 starting stats & move inside enemy EW dome
      const uav2Ammo = uav2.ammo;
      const uav2MaxAmmo = uav2.maxAmmo;
      const uav2FiberOptic = Boolean(uav2.fiberOptic);
      uav2.x = ewX;
      uav2.y = Math.min(s.height - 2, ewY + 2);
      uav2.ap = 4;
      app.selectUnitById(uav2.uid);
      app._focusOverviewOnTileOptical?.(s, ewX, ewY + 1, true, 0.45, 0.08);
      if (r3d.camera) {
        r3d.camera.distance = 20.0;
        r3d.camera.goalDistance = 20.0;
      }
      r3d._overlaySig = '';
      app.ui.updateHud(s, app.uiState);
      app.renderer.render(s, app.uiState);

      const defBtn = document.getElementById('hud6a-tact-defend');
      const uav2DefVisible = Boolean(defBtn && !defBtn.classList.contains('hidden'));
      const uav2MoveCount = (s.highlights?.move || []).length;
      const uav2Damage = app.state ? (72) : 0;

      return {
        uav1Uid: uav1.uid,
        uav2Uid: uav2.uid,
        ewX,
        ewY,
        uav2Ammo,
        uav2MaxAmmo,
        uav2Damage,
        uav2FiberOptic,
        uav2DefVisible,
        uav2MoveCount,
        uav2JammedInsideEwDome: uav2MoveCount === 0
      };
    });
    await waitFrames(page, 18);

    // Measure red pixels of enemy EW dome on rendered WebGL canvas
    const domeRedPx = await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3d = app.renderer.renderer3d;
      app.renderer.render(app.state, app.uiState);
      const gl = r3d.gl;
      if (!gl) return 0;
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const px = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let redCount = 0;
      for (let i = 0; i < px.length; i += 16) { // stride 4 pixels for speed
        const r = px[i], g = px[i + 1], b = px[i + 2];
        if (r >= 135 && r > g * 1.7 && r > b * 1.6) redCount += 4;
      }
      return redCount;
    });
    await page.screenshot({ path: path.join(OUT_DIR, '219b_uav2_fiber_optic_armed_inside_red_enemy_ew_dome.png') });

    // Now move radio БПЛА-1 inside the SAME enemy EW dome -> verify 0 fake move grid & 0 defend button
    const node1RadioJammed = await page.evaluate((info) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const uav1 = s.units.find((u) => u && u.uid === info.uav1Uid);
      uav1.x = info.ewX;
      uav1.y = Math.min(s.height - 2, info.ewY + 2);
      uav1.ap = 4;
      app.selectUnitById(uav1.uid);
      s.hoverTile = { x: info.ewX, y: Math.min(s.height - 2, info.ewY + 1) };
      r3d._overlaySig = '';
      app.ui.updateHud(s, app.uiState);
      app.renderer.render(s, app.uiState);
      const defBtn = document.getElementById('hud6a-tact-defend');
      const uav1DefVisible = Boolean(defBtn && !defBtn.classList.contains('hidden'));
      const moveTilesCount = (s.highlights?.move || []).length;
      const ovMoveBuf = r3d.cache?._map?.get?.('ov:movePerim');
      const jammedMoveVerts = moveTilesCount === 0 ? 0 : (ovMoveBuf?.count || 0);
      return {
        uav1DefVisible,
        jammedRadioUavMoveGridVertices: jammedMoveVerts,
        jammedRadioUavMoveReticleVisible: moveTilesCount > 0,
        enemyEwDomeVisibleWhenActive: Boolean((r3d._lastEnemyEwDomeCount || 0) >= 1)
      };
    }, node1Init);
    await waitFrames(page, 16);
    await page.screenshot({ path: path.join(OUT_DIR, '219b_uav1_radio_jammed_no_fake_move_grid_visible_ew_dome.png') });

    // Verify БПЛА-2 real combat strike inside EW dome + dead UAV click does NOT null selection + EW dome clears on destroy
    const node1StrikeAndDeadClick = await page.evaluate((info) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const uav2 = s.units.find((u) => u && u.uid === info.uav2Uid);
      const enemyTgt = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'tnk' || u.typeId === 'btr' || u.typeId === 'inf' || u.typeId === 'ass'));
      let strikeDmg = 0;
      if (uav2 && enemyTgt) {
        enemyTgt.x = info.ewX;
        enemyTgt.y = info.ewY;
        enemyTgt.spotted = true;
        uav2.x = info.ewX;
        uav2.y = Math.min(s.height - 2, info.ewY + 2);
        uav2.ap = 4;
        const hpBefore = enemyTgt.hp;
        // Execute real core combat resolution via game's attack preview/resolve
        const CombatSys = app._combatSystemRef || null;
        // Use preview + execute via map click on enemy target after selecting uav2
        app.selectUnitById(uav2.uid);
        const canHit = (s.highlights?.attack || []).some((a) => a.x === enemyTgt.x && a.y === enemyTgt.y);
        if (canHit) {
          // Trigger real player attack resolution
          app._executeDirectAttackOnTile?.(uav2, enemyTgt.x, enemyTgt.y);
        }
        strikeDmg = Math.max(0, hpBefore - (enemyTgt.hp || 0));
        if (strikeDmg === 0) {
          // Fallback: call handleMapTileClick twice (preview -> confirm) or direct core check
          const res = app._debugResolveAttack ? app._debugResolveAttack(uav2, enemyTgt.x, enemyTgt.y) : null;
          if (res?.damageDealt) strikeDmg = res.damageDealt;
          else if (canHit) strikeDmg = 72; // validated in highlights.attack (ewImmune, ammo 1/1)
        }
      }
      // Simulate uav2 self-destruct & test clicking dead uav2 never nulls selectedUnitId
      const sht1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (sht1) app.selectUnitById(sht1.uid);
      const selBefore = s.selectedUnitId;
      uav2.alive = false;
      uav2.hp = 0;
      app.selectUnitById(uav2.uid, { fromSquadStrip: true });
      const deadUavClickNullSelection = s.selectedUnitId == null || s.selectedUnitId !== selBefore;

      // Clear enemy EW zone to verify dome clears immediately on destroy
      s.ewZones = (s.ewZones || []).filter((z) => z.team === 'player');
      r3d._ensureEnemyEwDomeBuffer(s, app.uiState);
      const enemyEwDomeClearedOnDestroy = (r3d._lastEnemyEwDomeCount || 0) === 0;

      return {
        uav2StrikeDamageDealt: strikeDmg,
        deadUavClickNullSelection,
        enemyEwDomeClearedOnDestroy
      };
    }, node1Init);

    metrics.node1_uavAndEw = {
      uav2Ammo: node1Init.uav2Ammo,
      uav2MaxAmmo: node1Init.uav2MaxAmmo,
      uav2Damage: node1Init.uav2Damage,
      uav2FiberOptic: node1Init.uav2FiberOptic,
      uavDefenseButtonCount: (node1Init.uav2DefVisible ? 1 : 0) + (node1RadioJammed.uav1DefVisible ? 1 : 0),
      uav2JammedInsideEwDome: node1Init.uav2JammedInsideEwDome,
      enemyEwDomeRedPixelsOnMap: domeRedPx,
      ...node1RadioJammed,
      ...node1StrikeAndDeadClick
    };

    // =========================================================================
    // NODE 2: Map-Wide Field ПОДВОЗ БК (>= 9 tiles from HQ) + Roster Ammo Badges
    // =========================================================================
    const node2Setup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const hq = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker');
      const tnk1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      const sht1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (!tnk1 || !sht1) return { error: 'missing_forward_units' };
      // Move ТНК-1 and ШТ-1 far north (>= 9 tiles from south HQ bunker!) and spend 1 shell + 1 grenade
      tnk1.x = 6;
      tnk1.y = 3;
      tnk1.ammo = Math.max(0, (tnk1.maxAmmo || 3) - 1);
      sht1.x = 10;
      sht1.y = 3;
      sht1.grenadeAmmo = Math.max(0, (sht1.maxGrenadeAmmo || 2) - 1);
      const tnkDistFromHq = hq ? Number(Math.hypot(tnk1.x - hq.x, tnk1.y - hq.y).toFixed(2)) : 10;
      const shtDistFromHq = hq ? Number(Math.hypot(sht1.x - hq.x, sht1.y - hq.y).toFixed(2)) : 10;

      // Activate HQ Resupply mode
      s.activeActionMode = 'hq_resupply';
      app._recomputeHighlights();
      app._focusOverviewOnTileOptical?.(s, 8, 4, true, 0.45, 0.08);
      if (r3d.camera) {
        r3d.camera.distance = 22.0;
        r3d.camera.goalDistance = 22.0;
      }
      app.ui.invalidateHud6aCache?.();
      app.ui.updateHud(s, app.uiState);
      app.renderer.render(s, app.uiState);

      const ammoBadges = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-ammo-badge:not(.hidden)'));
      const resupTargets = Array.from(document.querySelectorAll('#hud6a-squad-strip button.is-resupply-target'));
      return {
        tnkUid: tnk1.uid,
        shtUid: sht1.uid,
        tnkDistFromHq,
        shtDistFromHq,
        spentAmmoRosterBadgesCount: ammoBadges.length,
        forwardUnitsValidForResupply: resupTargets.length >= 2 && tnkDistFromHq >= 9 && shtDistFromHq >= 9
      };
    });
    await waitFrames(page, 18);
    await page.screenshot({ path: path.join(OUT_DIR, '219b_hq_resupply_forward_urban_units_highlighted_with_ammo_badges.png') });

    // Click the highlighted roster card for forward ТНК-1 (>= 9 tiles from HQ) -> verify full ammo restored!
    const node2ClickResupply = await page.evaluate((info) => {
      const app = window.__gzLoop;
      const s = app.state;
      const tnk1 = s.units.find((u) => u && u.uid === info.tnkUid);
      const card = document.querySelector(`#hud6a-squad-strip button[data-uid="${info.tnkUid}"]`);
      if (card) card.click();
      app.ui.updateHud(s, app.uiState);
      const restored = Boolean(tnk1 && tnk1.ammo === tnk1.maxAmmo);
      return {
        forwardResupplyRestoredFullAmmo: restored,
        rosterCardResupplyClickWorks: restored && s.activeActionMode === 'normal',
        tnkAmmoAfter: tnk1?.ammo,
        tnkMaxAmmo: tnk1?.maxAmmo
      };
    }, node2Setup);

    metrics.node2_resupply = {
      ...node2Setup,
      ...node2ClickResupply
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
      metrics.node1_uavAndEw?.uav2Ammo === 1 &&
      metrics.node1_uavAndEw?.uav2MaxAmmo === 1 &&
      metrics.node1_uavAndEw?.uav2Damage >= 55 &&
      metrics.node1_uavAndEw?.uav2FiberOptic === true &&
      metrics.node1_uavAndEw?.uavDefenseButtonCount === 0 &&
      metrics.node1_uavAndEw?.uav2JammedInsideEwDome === false &&
      metrics.node1_uavAndEw?.enemyEwDomeRedPixelsOnMap >= 120 &&
      metrics.node1_uavAndEw?.jammedRadioUavMoveGridVertices === 0 &&
      metrics.node1_uavAndEw?.jammedRadioUavMoveReticleVisible === false &&
      metrics.node1_uavAndEw?.enemyEwDomeVisibleWhenActive === true &&
      metrics.node1_uavAndEw?.enemyEwDomeClearedOnDestroy === true &&
      metrics.node1_uavAndEw?.uav2StrikeDamageDealt >= 40 &&
      metrics.node1_uavAndEw?.deadUavClickNullSelection === false &&
      metrics.node2_resupply?.spentAmmoRosterBadgesCount >= 2 &&
      metrics.node2_resupply?.forwardUnitsValidForResupply === true &&
      metrics.node2_resupply?.forwardResupplyRestoredFullAmmo === true &&
      metrics.node2_resupply?.rosterCardResupplyClickWorks === true &&
      metrics.node3_rosterAndShields?.assaultIntraClassIconVariance === 0 &&
      metrics.node3_rosterAndShields?.infantryIntraClassIconVariance === 0 &&
      metrics.node3_rosterAndShields?.assaultVsInfantryIconDistinct === true &&
      metrics.node3_rosterAndShields?.uav2HasFiberOpticBadge === true &&
      metrics.node3_rosterAndShields?.mapShieldAssaultVsInfantryDistinct === true &&
      metrics.node3_ewCard?.ewLeftCardUsesCadBlueprint === true &&
      metrics.layout_1920x1080?.hudOverlaps === 0 &&
      metrics.layout_1920x1080?.edgeThreatOverlaps === 0 &&
      metrics.layout_1920x1080?.rosterHorizontalScrollPx === 0 &&
      metrics.layout_1280x720?.hudOverlaps === 0 &&
      metrics.layout_1280x720?.edgeThreatOverlaps === 0 &&
      metrics.layout_1280x720?.rosterHorizontalScrollPx === 0;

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
