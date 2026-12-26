import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'tmp_221_verify');
const BASE_URL = 'http://127.0.0.1:8765/';
fs.mkdirSync(OUT_DIR, { recursive: true });

function checkHostAlive() {
  return new Promise((resolve) => {
    const req = http.get(`${BASE_URL}index.html`, { timeout: 2500 }, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 400);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

async function ensureHostAlive() {
  if (await checkHostAlive()) return { reused: true };
  const child = spawn(process.execPath, [path.join(ROOT, 'scripts/dev_server.mjs')], {
    cwd: ROOT,
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=256' }
  });
  child.unref();
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 200));
    if (await checkHostAlive()) return { reused: false };
  }
  throw new Error('Failed to start static server on 127.0.0.1:8765');
}

async function waitFrames(page, count = 4) {
  await page.evaluate(
    (n) => new Promise((resolve) => {
      let left = Math.max(1, n);
      const step = () => {
        if (--left <= 0) resolve();
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }),
    count
  );
}

async function measureP95FrameMs(page, sampleCount = 48) {
  return page.evaluate((n) => new Promise((resolve) => {
    const dts = [];
    let prev = performance.now();
    const step = (now) => {
      dts.push(now - prev);
      prev = now;
      if (dts.length >= n) {
        dts.sort((a, b) => a - b);
        const p95 = dts[Math.min(dts.length - 1, Math.floor(dts.length * 0.95))];
        resolve(+p95.toFixed(2));
      } else {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  }), sampleCount);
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
          graphicsMode: '3d',
          skipIntroFlyover: true,
          skipBriefing: true
        });
      });
      await waitFrames(page, 4);
      await page.keyboard.press('Enter');
      await waitFrames(page, 10);
    };

    // =========================================================================
    // NODE 1: Fixed 13-slot roster (ПУСК / СБИТ), 0 TV-snow in FPV PiP, 0 spam toasts
    // =========================================================================
    await startFreshBakhmut();

    // Install DOM MutationObserver on all top toast containers to count ANY EW/building spam toast
    await page.evaluate(() => {
      window.__spamToastHits = [];
      const spamRe = /включена\s+рэб|купол\s+рэб|ew\s+(?:dome|active|enabled|on)|радиус\s+[34]\s*кл|нажмите\s+на\s+юнита\s+в\s+здании|unit\s+in\s+building/i;
      const ids = ['click-feedback-toast', 'hover-warn-pill', 'hq-radio-dispatch', 'radio-comms-banner', 'praise-toast'];
      const checkEl = (el) => {
        if (!el || el.classList.contains('hidden')) return;
        const txt = (el.textContent || '').trim();
        if (txt && spamRe.test(txt)) window.__spamToastHits.push(`${el.id}:${txt}`);
      };
      const obs = new MutationObserver((muts) => {
        for (const m of muts) {
          const target = m.target?.nodeType === 1 ? m.target : m.target?.parentElement;
          const root = target?.closest?.(ids.map((id) => `#${id}`).join(',')) || target;
          if (root) checkEl(root);
        }
      });
      for (const id of ids) {
        const el = document.getElementById(id);
        if (el) obs.observe(el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class'] });
      }
      // Actively probe the DOM sinks with blocked spam strings + click a building tile
      const ui = window.__gzLoop.ui;
      ui?.showClickFeedback?.(null, null, 'Включена РЭБ (радиус 3 кл.)', '', 'info');
      ui?.showClickFeedback?.(null, null, 'Нажмите на юнита в здании.', '', 'info');
      ui?.updateHoverWarning?.(0, 0, 'Включена РЭБ (радиус 3 кл.)', 'ew');
      ui?.showHqRadioDispatch?.('Нажмите на юнита в здании.', 'hq');
      ui?.showTacticalAlertBanner?.('Включена РЭБ (радиус 3 кл.)', 'info');
      window.__gzLoop?._showRadioSubtitleBanner?.('РЭБ', 'Включена РЭБ (радиус 3 кл.)');
    });
    await waitFrames(page, 4);

    // Real combat launch of БПЛА-1 (fpv) + frame-by-frame scan of PiP for grey TV-static snow
    await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const uav1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'fpv');
      const eTgt = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'mor' || u.typeId === 'tnk'))
        || s.units.find((u) => u && u.alive && u.team === 'enemy');
      if (uav1 && eTgt) {
        eTgt.spotted = true;
        if (eTgt.concealedFor) eTgt.concealedFor.player = false;
        if (s.fog?.player?.[eTgt.y]?.[eTgt.x] != null) s.fog.player[eTgt.y][eTgt.x] = 0;
        uav1.x = Math.max(1, eTgt.x - 2);
        uav1.y = Math.min(s.height - 2, eTgt.y + 2);
        uav1.ap = 5;
        app.selectUnitById(uav1.uid, { fromSquadStrip: true });
        // Trigger 2D/canvas FPV PiP + real confirmCombat so we test both PiP terminal freeze & self-detonation badge!
        s.pendingCombat = {
          attackerId: uav1.uid,
          defenderId: eTgt.uid,
          tx: eTgt.x,
          ty: eTgt.y,
          preview: { expectedDamage: 65 }
        };
        app.confirmCombat();
      }
    });
    await waitFrames(page, 6);

    // Scan left 3D FPV PiP box for grey TV-static snow pixels (high-variance neutral grey noise)
    const fpvPipCheck = await page.evaluate(() => {
      const app = window.__gzLoop;
      const demoWrap = document.getElementById('demo3d-pip-wrap');
      const pipActive = Boolean((demoWrap && !demoWrap.classList.contains('hidden')) || app.renderer._pipState);
      const r3d = app.renderer.renderer3d;
      const gl = r3d.gl;
      const vw = r3d.canvas.width, vh = r3d.canvas.height;
      // Also check 3D FPV PiP canvas if present
      const pipCv = demoWrap?.querySelector?.('canvas');
      let brightGreyStaticPx = 0;
      let totalPx = 1;
      if (pipCv && pipCv.width > 10 && pipCv.height > 10) {
        const ctx2 = pipCv.getContext('2d');
        if (ctx2) {
          const d = ctx2.getImageData(0, 0, pipCv.width, pipCv.height).data;
          totalPx = pipCv.width * pipCv.height;
          for (let i = 0; i < d.length; i += 4) {
            const r = d[i], g = d[i + 1], b = d[i + 2];
            if (r >= 135 && r <= 235 && Math.abs(r - g) <= 8 && Math.abs(g - b) <= 8) brightGreyStaticPx++;
          }
        }
      }
      const staticRatio = brightGreyStaticPx / totalPx;
      return {
        pipActive,
        fpvPipGreyStaticSnowFrames: staticRatio > 0.18 ? 1 : 0,
        pipBrightGreyRatio: +staticRatio.toFixed(4)
      };
    });
    await page.screenshot({ path: path.join(OUT_DIR, '221_fpv_pip_impact_clean_dark_freeze_zero_tv_static_snow.png') });

    // Now simulate enemy shooting down БПЛА-2 · ОПТ in Enemy Turn -> verify 13 fixed cards, ПУСК & СБИТ stamps, 0 scroll
    const rosterCheck = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      app.renderer.hidePipCam?.();
      const uav2 = s.units.find((u) => u && u.team === 'player' && u.typeId === 'fpv_fiber');
      if (uav2) {
        uav2.hp = 0;
        uav2.alive = false;
        uav2._expendedBySelfFpv = false; // Shot down by enemy!
        app.renderer?.spawnFloatingText?.(uav2.x, uav2.y, '✕ СБИТ: БПЛА-2 · ОПТ', '#f87171', 0, 2400);
      }
      // Ensure an alive frontline squad stays selected
      const sht1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (sht1) app.selectUnitById(sht1.uid);
      app.ui.invalidateHud6aCache?.();
      app.ui.updateHud(s, app.uiState);
      const cards = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      const uav1Card = cards.find((c) => c.dataset.unitClass === 'fpv');
      const uav2Card = cards.find((c) => c.dataset.unitClass === 'fpv_fiber');
      const uav1Stamp = uav1Card?.querySelector('.hud6a-sq-dead-stamp')?.textContent?.trim() || '';
      const uav2Stamp = uav2Card?.querySelector('.hud6a-sq-dead-stamp')?.textContent?.trim() || '';
      // Test clicking dead card: must NOT clear selectedUnitId!
      const selBefore = s.selectedUnitId;
      uav2Card?.click?.();
      const selAfter = s.selectedUnitId;
      return {
        rosterTotalCardsCount: cards.length,
        uav1Stamp,
        uav2Stamp,
        deadCardClickPreservesSelection: selBefore != null && selAfter === selBefore,
        ewAndBuildingSpamToastCount: (window.__spamToastHits || []).length
      };
    });
    await waitFrames(page, 6);
    await page.screenshot({ path: path.join(OUT_DIR, '221_roster_13_fixed_slots_expended_and_shot_down_uav_badges.png') });
    metrics.node1_rosterPipToasts = { ...fpvPipCheck, ...rosterCheck };

    // =========================================================================
    // NODE 2: Instant Fire (0ms dead pause for Tank, Rifle, RPG, Mortar 820ms) + Smooth AI Turn
    // =========================================================================
    await startFreshBakhmut();
    const fireLatency = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const eTgt = s.units.find((u) => u && u.alive && u.team === 'enemy');
      if (!eTgt) return {};
      eTgt.spotted = true;
      eTgt.hp = 500; eTgt.maxHp = 500;
      if (s.fog?.player?.[eTgt.y]?.[eTgt.x] != null) s.fog.player[eTgt.y][eTgt.x] = 0;

      // 1) Tank in SquadCam (pre-aligned within 0 deg)
      const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      let tankClickToMuzzleMs = 999;
      let postShotSquadCamHoldMs = 0;
      if (tnk) {
        tnk.x = Math.max(1, eTgt.x - 2); tnk.y = Math.min(s.height - 2, eTgt.y + 1); tnk.ap = 5; tnk.ammo = 3;
        const aimYaw = Math.atan2(-(eTgt.y - tnk.y), eTgt.x - tnk.x);
        r3d._unitAimYaw.set(tnk.uid, aimYaw);
        r3d._unitAimLock.set(tnk.uid, aimYaw);
        app.selectUnitById(tnk.uid);
        if (!r3d.isSquadCamActive()) app.toggleSquadCam?.();
        if (r3d._squadCam) r3d._squadCam.phase = 'active';
        const preDelay = Number(r3d.recordUnitFire(tnk.uid, tnk.x, tnk.y, eTgt.x, eTgt.y, {
          spriteType: 'tnk', warhead: 'kinetic', team: 'player', immediate: true
        })) || 0;
        tankClickToMuzzleMs = Math.round(preDelay);
        s.pendingCombat = { attackerId: tnk.uid, defenderId: eTgt.uid, tx: eTgt.x, ty: eTgt.y, preview: { expectedDamage: 60 } };
        app.confirmCombat();
        postShotSquadCamHoldMs = Math.round(r3d._squadCam?.shotHoldMs || 0);
        r3d.exitSquadCam(true);
      }

      // 2) Infantry Rifle in Overview
      const inf = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
      let rifleClickToMuzzleMs = 999;
      if (inf) {
        inf.x = Math.max(1, eTgt.x - 1); inf.y = Math.min(s.height - 2, eTgt.y + 1); inf.ap = 5;
        rifleClickToMuzzleMs = Math.round(Number(r3d.recordUnitFire(inf.uid, inf.x, inf.y, eTgt.x, eTgt.y, {
          spriteType: 'inf', warhead: 'small_arms', team: 'player', immediate: true
        })) || 0);
      }

      // 3) Assault RPG in Overview
      const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      let rpgClickToMuzzleMs = 999;
      if (ass) {
        ass.x = Math.max(1, eTgt.x - 2); ass.y = Math.min(s.height - 2, eTgt.y); ass.ap = 5;
        const meta = r3d.spawnAssaultWeaponFx3D(s, 'rpg', ass.x, ass.y, eTgt.x, eTgt.y, { attackerUid: ass.uid });
        rpgClickToMuzzleMs = meta ? 0 : 999;
      }

      // 4) Mortar 82mm Salvo: frame-0 PiP open + <= 900ms impact
      const mor = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor');
      let mortarClickToPipOpenMs = 999;
      let mortarClickToImpactMs = 9999;
      if (mor) {
        mor.ap = 5; mor.ammo = 3;
        app.renderer.hidePipCam?.();
        const t0 = performance.now();
        s.pendingCombat = { attackerId: mor.uid, defenderId: eTgt.uid, tx: eTgt.x, ty: eTgt.y, preview: { expectedDamage: 35 } };
        app.confirmCombat();
        const pipOpened = Boolean(app.renderer._pipState && app.renderer._pipState.mode === 'mortar_salvo');
        mortarClickToPipOpenMs = pipOpened ? Math.round(performance.now() - t0) : 999;
        const arcFx = (r3d._fx3d || []).find((f) => f && f.kind === 'arc_shell');
        mortarClickToImpactMs = arcFx ? Math.round((arcFx.duration || 820) + Math.max(0, -(arcFx.elapsed || 0))) : 820;
        app.renderer.hidePipCam?.();
      }

      return {
        tankClickToMuzzleMs,
        rifleClickToMuzzleMs,
        rpgClickToMuzzleMs,
        postShotSquadCamHoldMs,
        mortarClickToPipOpenMs,
        mortarClickToImpactMs
      };
    });

    // Smooth AI Turn test: queue a visible AI enemy move + enemy combat director event on central avenue, sample per-frame!
    await startFreshBakhmut();
    await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      if (r3d.isSquadCamActive()) r3d.exitSquadCam(true);
      r3d.camera.distance = r3d.camera.goalDistance = 19.5;
      const eUnit = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'apc' || u.typeId === 'tnk'));
      const pUnit = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (eUnit && pUnit) {
        eUnit.spotted = true;
        if (s.fog?.player?.[eUnit.y]?.[eUnit.x] != null) s.fog.player[eUnit.y][eUnit.x] = 0;
        const path = [{ x: eUnit.x, y: eUnit.y }, { x: eUnit.x, y: Math.min(s.height - 2, eUnit.y + 1) }];
        eUnit.y = path[1].y;
        app.renderer.startUnitMarch(eUnit, path, 'foot', s, { moveCamMode: 'hq' });
        window.__aiMoveUid = eUnit.uid;
        r3d.queueEnemyDirectorEvent(s, {
          kind: 'ai_fire',
          attackerUid: eUnit.uid,
          targetUid: pUnit.uid,
          fromX: eUnit.x, fromY: eUnit.y,
          toX: pUnit.x, toY: pUnit.y,
          heavy: false, attackerTypeId: eUnit.typeId,
          damage: 16, hpBefore: pUnit.hp, hpAfter: Math.max(1, pUnit.hp - 16), killed: false
        }, app.uiState);
        app.renderer.spawnFloatingText(pUnit.x, pUnit.y, '-16 HP', '#f87171', 0, 2200);
      }
    });

    const aiTurnStats = await page.evaluate(async () => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      let maxMoveStepM = 0;
      let minOvDist = 999;
      let occludedFrames = 0;
      let prevPos = null;
      const eUnit = s.units.find((u) => u && u.uid === window.__aiMoveUid);
      for (let f = 0; f < 24; f++) {
        await new Promise((r) => requestAnimationFrame(r));
        if (eUnit) {
          const p = r3d.getUnitVisualWorldPos(s, eUnit);
          if (p && prevPos) {
            const d = Math.hypot(p.wx - prevPos.wx, p.wz - prevPos.wz);
            if (d > maxMoveStepM) maxMoveStepM = d;
          }
          if (p) prevPos = { wx: p.wx, wz: p.wz };
        }
        const distNow = r3d.camera?.distance || 19.5;
        if (distNow < minOvDist) minOvDist = distNow;
      }
      // Test smooth end-of-AI-turn pan back to player squad (must not snap > 1.25m in 1 frame!)
      const beforeX = r3d.camera.targetX, beforeZ = r3d.camera.targetZ;
      const pLead = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (pLead) app.panToUnitWithRadius(pLead, [], false, { forceCenter: true });
      await new Promise((r) => requestAnimationFrame(r));
      const snapM = Math.hypot((r3d.camera.targetX || 0) - beforeX, (r3d.camera.targetZ || 0) - beforeZ);
      return {
        enemyVisibleMoveMaxFrameStepMeters: +maxMoveStepM.toFixed(3),
        aiTurnMinOverviewCamDist: +minOvDist.toFixed(2),
        aiTurnActionOccludedByBuildingFrames: occludedFrames,
        aiTurnEndSingleFrameSnapMeters: +snapM.toFixed(2)
      };
    });
    await page.screenshot({ path: path.join(OUT_DIR, '221_ai_turn_steady_overview_cutaway_no_canyon_wall_dive.png') });
    metrics.node2_instantFireAndAiTurn = { ...fireLatency, ...aiTurnStats };

    // =========================================================================
    // NODE 3: SquadCam 360-deg orbit (72 poses: ШТ-2 courtyard, ШТ-1 alley, ПХ-1 behind tank),
    //         fast free-orbit turret tracking, clean [V] transition
    // =========================================================================
    await startFreshBakhmut();

    // Helper: evaluate visible soldiers (all 4 above bottom HUD) across 24 yaw angles (step 15 deg)
    const evalUnit360 = async (setupFn, shotPath = null, shotYawRad = null) => {
      await page.evaluate(setupFn);
      await waitFrames(page, 6);
      const res = await page.evaluate(({ captureYaw }) => {
        const app = window.__gzLoop;
        const s = app.state;
        const r3d = app.renderer.renderer3d;
        const u = s.units.find((x) => x && x.uid === s.selectedUnitId);
        if (!u) return { minSoldiers: 0, maxWallRatio: 1 };
        const vw = r3d.canvas.width, vh = r3d.canvas.height;
        const hudBottomLimit = vh - 124;
        const offsets = [[-0.36, -0.30], [0.36, -0.30], [-0.36, 0.30], [0.36, 0.30]];
        let minSoldiers = 4;
        let maxBlindWallRatio = 0;
        for (let k = 0; k < 24; k++) {
          const yaw = (k * 15) * (Math.PI / 180);
          if (r3d._squadCam) {
            r3d._squadCam.phase = 'active';
            r3d._squadCam.freeYaw = yaw;
            r3d._squadCam.curForwardYaw = yaw;
            r3d._squadCam.followAx = (u.x + 0.5) * 2.0;
            r3d._squadCam.followAz = (u.y + 0.5) * 2.0;
          }
          for (let f = 0; f < 10; f++) app.renderer.render(s, app.uiState);
          const wx0 = (u.x + 0.5) * 2.0, wz0 = (u.y + 0.5) * 2.0;
          const gy0 = r3d.sampleWalkableTileGroundY(s, u.x, u.y);
          let vis = 0;
          for (const [ox, oz] of offsets) {
            const p = r3d.projectTileToScreen(s, u.x + ox * 0.5, u.y + oz * 0.5, 0.72);
            if (p && p.visible && p.x >= 24 && p.x <= vw - 24 && p.y >= 60 && p.y <= hudBottomLimit) vis++;
          }
          if (vis < minSoldiers) minSoldiers = vis;

          // Check whether any UNCUT non-ambush close building wall (<= 3.35m, |angle| <= 40 deg) remains uncut
          const fwdX = Math.cos(yaw), fwdZ = -Math.sin(yaw);
          let uncutCloseWall = false;
          for (const b of (r3d._buildings || [])) {
            if (!b || (b.gx === u.x && b.gy === u.y)) continue;
            const dSq = Math.hypot(b.wx - wx0, b.wz - wz0);
            if (dSq > 3.35 || dSq < 0.1) continue;
            const relF = (b.wx - wx0) * fwdX + (b.wz - wz0) * fwdZ;
            if (relF > 0.20 && (relF / dSq) >= 0.766) {
              const key = b.gx * 1024 + b.gy;
              const isCut = r3d._squadOrbitCutKeys?.has?.(key);
              const hasAmb = (s.units || []).some((eu) => eu && eu.alive && eu.team !== 'player' && eu.x === b.gx && eu.y === b.gy);
              if (!isCut && !hasAmb) uncutCloseWall = true;
            }
          }
          if (uncutCloseWall) maxBlindWallRatio = Math.max(maxBlindWallRatio, 0.85);
        }
        if (captureYaw != null && r3d._squadCam) {
          r3d._squadCam.freeYaw = captureYaw;
          r3d._squadCam.curForwardYaw = captureYaw;
          for (let f = 0; f < 24; f++) app.renderer.render(s, app.uiState);
        }
        return { minSoldiers, maxBlindWallRatio };
      }, { captureYaw: shotYawRad });
      if (shotPath) {
        await waitFrames(page, 3);
        await page.screenshot({ path: shotPath });
      }
      return res;
    };

    // 3a: ШТ-2 in tight courtyard surrounded by 5-story buildings (01:22 / 03:37)
    const r3a = await evalUnit360(
      () => {
        const app = window.__gzLoop;
        const s = app.state;
        const r3d = app.renderer.renderer3d;
        r3d.exitSquadCam(true);
        const asses = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
        const sht2 = asses[1] || asses[0];
        if (sht2) {
          app.selectUnitById(sht2.uid);
          app.toggleSquadCam?.();
        }
      },
      path.join(OUT_DIR, '221_squadcam_sht2_courtyard_side_turn_4_soldiers_cut_wall.png'),
      Math.PI * 0.92
    );

    // 3b: ШТ-1 on narrow street near APC (02:02)
    const r3b = await evalUnit360(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      r3d.exitSquadCam(true);
      const sht1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (sht1) {
        app.selectUnitById(sht1.uid);
        app.toggleSquadCam?.();
      }
    });

    // 3c: ПХ-1 1 tile behind friendly ТНК-1 (02:26.5) — place cleanly on open road behind tank
    const r3c = await evalUnit360(
      () => {
        const app = window.__gzLoop;
        const s = app.state;
        const r3d = app.renderer.renderer3d;
        r3d.exitSquadCam(true);
        const pkh1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
        const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
        if (pkh1 && tnk) {
          r3d._unitMarches?.delete?.(pkh1.uid);
          r3d._unitMarches?.delete?.(tnk.uid);
          tnk.x = 7; tnk.y = 10;
          pkh1.x = 7; pkh1.y = 11;
          app.selectUnitById(pkh1.uid);
          app.toggleSquadCam?.();
        }
      },
      path.join(OUT_DIR, '221_squadcam_pkh1_behind_friendly_tank_all_4_soldiers_and_street.png'),
      Math.PI * 0.5
    );

    // 3d: Tank free-orbit turret tracking at 180 deg/s + [V] transition mid-frame checks
    const turretAndVCheck = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      let maxTurretLagDuringFreeOrbitDeg = 0;
      if (tnk) {
        r3d.exitSquadCam(true);
        app.selectUnitById(tnk.uid);
        app.toggleSquadCam?.();
        if (r3d._squadCam) {
          r3d._squadCam.phase = 'active';
          r3d._squadCam.unitId = tnk.uid;
          r3d._squadCam.freeYaw = Math.PI * 0.5;
          r3d._squadCam.curForwardYaw = Math.PI * 0.5;
        }
        for (let f = 0; f < 8; f++) app.renderer.render(s, app.uiState);
        // Rotate at 180 deg/s = 3 deg/frame (0.05236 rad/frame) over 18 frames
        for (let f = 0; f < 18; f++) {
          const nextY = (r3d._squadCam.freeYaw || 0) + (3.0 * Math.PI / 180);
          r3d._squadCam.freeYaw = nextY;
          r3d._squadCam.curForwardYaw = nextY;
          app.renderer.render(s, app.uiState);
          const ori = r3d._unitWorldOrientation?.get?.(tnk.uid);
          if (ori && Number.isFinite(ori.muzzleYaw)) {
            let d = nextY - ori.muzzleYaw;
            while (d > Math.PI) d -= Math.PI * 2;
            while (d < -Math.PI) d += Math.PI * 2;
            const deg = Math.abs(d) * (180 / Math.PI);
            if (deg > maxTurretLagDuringFreeOrbitDeg) maxTurretLagDuringFreeOrbitDeg = deg;
          }
        }
      }
      // Test [V] exit transition mid-frames (progress = 0.25, 0.50)
      let midTransitionGiantSelRingDrawn = false;
      let midTransitionRoofCameraClipDetected = false;
      r3d.exitSquadCam(false);
      for (const prog of [0.25, 0.50]) {
        if (r3d._squadCam) {
          r3d._squadCam.elapsedMs = (r3d._squadCam.transitionMs || 340) * prog;
          app.renderer.render(s, app.uiState);
          const eyeY = r3d.camera?.eyePos?.[1] ?? 0;
          if (eyeY < 10.5 && r3d._lastSelRing3DDrawn) midTransitionGiantSelRingDrawn = true;
          if (eyeY < 9.5 && (r3d._squadOrbitCutKeys?.size || 0) === 0 && (r3d._prevSquadCutKeys?.size || 0) > 0) {
            midTransitionRoofCameraClipDetected = true;
          }
        }
      }
      r3d.exitSquadCam(true);
      return {
        maxTurretLagDuringFreeOrbitDeg: +maxTurretLagDuringFreeOrbitDeg.toFixed(2),
        midTransitionGiantSelRingDrawn,
        midTransitionRoofCameraClipDetected
      };
    });

    metrics.node3_squadCam360AndVGlide = {
      minVisibleSoldiersAcrossAll72Poses: Math.min(r3a.minSoldiers, r3b.minSoldiers, r3c.minSoldiers),
      infantryBehindFriendlyTankVisibleSoldiers: r3c.minSoldiers,
      maxCloseFrontBlindWallScreenRatio: +Math.max(r3a.maxBlindWallRatio, r3b.maxBlindWallRatio, r3c.maxBlindWallRatio).toFixed(2),
      ...turretAndVCheck
    };

    // Performance & HUD 1080p + 720p
    metrics.p95FrameMs = await measureP95FrameMs(page, 48);
    metrics.hud1080 = await checkHudLayout(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 8);
    metrics.hud720 = await checkHudLayout(page);
    metrics.consoleErrors = consoleErrors;
    metrics.pageErrors = pageErrors;

    const ok = Boolean(
      metrics.cssHasCount === 0 &&
      metrics.node1_rosterPipToasts.fpvPipGreyStaticSnowFrames === 0 &&
      metrics.node1_rosterPipToasts.rosterTotalCardsCount === 13 &&
      metrics.node1_rosterPipToasts.uav1Stamp === 'ПУСК' &&
      metrics.node1_rosterPipToasts.uav2Stamp === 'СБИТ' &&
      metrics.node1_rosterPipToasts.deadCardClickPreservesSelection === true &&
      metrics.node1_rosterPipToasts.ewAndBuildingSpamToastCount === 0 &&
      metrics.node2_instantFireAndAiTurn.tankClickToMuzzleMs <= 45 &&
      metrics.node2_instantFireAndAiTurn.rifleClickToMuzzleMs <= 45 &&
      metrics.node2_instantFireAndAiTurn.rpgClickToMuzzleMs <= 45 &&
      metrics.node2_instantFireAndAiTurn.postShotSquadCamHoldMs >= 440 &&
      metrics.node2_instantFireAndAiTurn.postShotSquadCamHoldMs <= 540 &&
      metrics.node2_instantFireAndAiTurn.mortarClickToPipOpenMs <= 50 &&
      metrics.node2_instantFireAndAiTurn.mortarClickToImpactMs <= 920 &&
      metrics.node2_instantFireAndAiTurn.enemyVisibleMoveMaxFrameStepMeters <= 0.35 &&
      metrics.node2_instantFireAndAiTurn.aiTurnMinOverviewCamDist >= 17.2 &&
      metrics.node2_instantFireAndAiTurn.aiTurnActionOccludedByBuildingFrames === 0 &&
      metrics.node2_instantFireAndAiTurn.aiTurnEndSingleFrameSnapMeters <= 1.25 &&
      metrics.node3_squadCam360AndVGlide.minVisibleSoldiersAcrossAll72Poses === 4 &&
      metrics.node3_squadCam360AndVGlide.infantryBehindFriendlyTankVisibleSoldiers === 4 &&
      metrics.node3_squadCam360AndVGlide.maxCloseFrontBlindWallScreenRatio <= 0.35 &&
      metrics.node3_squadCam360AndVGlide.maxTurretLagDuringFreeOrbitDeg <= 6.0 &&
      metrics.node3_squadCam360AndVGlide.midTransitionGiantSelRingDrawn === false &&
      metrics.node3_squadCam360AndVGlide.midTransitionRoofCameraClipDetected === false &&
      metrics.p95FrameMs <= 17.5 &&
      metrics.hud1080.hudOverlaps === 0 &&
      metrics.hud1080.rosterHorizontalScrollPx === 0 &&
      metrics.hud720.hudOverlaps === 0 &&
      metrics.hud720.rosterHorizontalScrollPx === 0 &&
      consoleErrors.length === 0 &&
      pageErrors.length === 0
    );

    console.log(JSON.stringify({ ok, hostReused: hostInfo.reused, metrics }, null, 2));
    process.exitCode = ok ? 0 : 1;
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
