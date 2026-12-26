import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const BASE_URL = 'http://127.0.0.1:8765/index.html';
const OUT_DIR = path.resolve('tmp_215c_fix_verify');
fs.mkdirSync(OUT_DIR, { recursive: true });

async function waitFrames(page, n = 8) {
  await page.evaluate((count) => new Promise((resolve) => {
    let left = count;
    const step = () => {
      if (--left <= 0) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }), n);
}

async function run() {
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
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 25000 });
    await page.evaluate(() => {
      window.__gzLoop.startMatch({
        scenarioId: 'bakhmut',
        operationDifficulty: 'advantage',
        combatDifficulty: 'standard',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true,
        skipSeamless: true
      });
    });
    await page.waitForFunction(() => {
      const tiles = document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile');
      return tiles.length >= 13 && Boolean(window.__gzLoop?.renderer?.renderer3d?.camera);
    }, { timeout: 25000 });
    await page.evaluate(() => window.__gzLoop?.renderer?.resize?.());
    await waitFrames(page, 16);

    // Scene A: Overview, actionMode === 'normal', real mouse move over ТНК-1
    const tnkPt = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const st = loop.state;
      st.activeActionMode = 'normal';
      const tnk = st.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      if (!tnk) return null;
      const pt = loop.renderer.renderer3d.projectTileToScreen(st, tnk.x, tnk.y, 0.55);
      return { uid: tnk.uid, x: tnk.x, y: tnk.y, sx: pt?.x, sy: pt?.y, armor: tnk.armor };
    });
    console.log('TNK-1:', tnkPt);
    if (tnkPt && tnkPt.sx) {
      await page.mouse.move(tnkPt.sx, tnkPt.sy, { steps: 5 });
      await page.waitForTimeout(350);
      await waitFrames(page, 8);
    }
    const domInPlayA = await page.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll('*')) {
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 10 || r.height < 10) continue;
        if (r.top >= 80 && r.bottom <= 900) {
          const txt = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 120);
          if (txt && el.children.length <= 4) {
            out.push({ id: el.id, cls: el.className, rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }, txt });
          }
        }
      }
      return {
        hoverTile: window.__gzLoop.state.hoverTile,
        actionMode: window.__gzLoop.state.activeActionMode,
        domCount: out.length,
        dom: out.slice(0, 15)
      };
    });
    console.log('SCENE A DOM:', JSON.stringify(domInPlayA, null, 2));
    await page.screenshot({ path: path.join(OUT_DIR, 'probe_scene_a_own_tank.png') });

    // Scene B: SquadCam, actionMode === 'normal', enemy tank visible in front, real mouse move over enemy tank
    const shtBtn = page.locator('#hud6a-squad-strip .hud6a-sq-tile').filter({ hasText: 'ШТ-1' }).first();
    await shtBtn.click();
    await page.waitForTimeout(350);
    await page.keyboard.press('v');
    await page.waitForTimeout(650);
    await waitFrames(page, 14);

    const enPt = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const st = loop.state;
      st.activeActionMode = 'normal';
      loop.uiState.assaultWeaponMode = 'mg';
      loop.uiState.weaponSelectActive = false;
      const sel = st.units.find((u) => u && u.uid === st.selectedUnitId);
      const enTnk = st.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'tnk');
      if (!sel || !enTnk) return null;
      enTnk.x = sel.x;
      enTnk.y = Math.max(0, sel.y - 2);
      enTnk.spotted = true;
      enTnk.concealedFor = { player: false, enemy: false };
      if (st.fog?.player?.[enTnk.y]) st.fog.player[enTnk.y][enTnk.x] = 0;
      return { uid: enTnk.uid, x: enTnk.x, y: enTnk.y, hp: enTnk.hp, maxHp: enTnk.maxHp };
    });
    await waitFrames(page, 8);
    const enScreen = await page.evaluate((t) => {
      const loop = window.__gzLoop;
      const pt = loop.renderer.renderer3d.projectTileToScreen(loop.state, t.x, t.y, 0.85);
      return pt;
    }, enPt);
    console.log('ENEMY TNK:', enPt, enScreen);
    if (enScreen && enScreen.visible) {
      await page.mouse.move(enScreen.x, enScreen.y, { steps: 5 });
      await page.waitForTimeout(350);
      await waitFrames(page, 8);
    }
    const domInPlayB = await page.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll('*')) {
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 10 || r.height < 10) continue;
        if (r.top >= 80 && r.bottom <= 900) {
          const txt = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 120);
          if (txt && el.children.length <= 4) {
            out.push({ id: el.id, cls: el.className, rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }, txt });
          }
        }
      }
      return {
        hoverTile: window.__gzLoop.state.hoverTile,
        actionMode: window.__gzLoop.state.activeActionMode,
        lastHoverFireCard: window.__gzLoop.renderer._lastHoverFireCard,
        dom: out.slice(0, 15)
      };
    });
    console.log('SCENE B DOM:', JSON.stringify(domInPlayB, null, 2));
    await page.screenshot({ path: path.join(OUT_DIR, 'probe_scene_b_enemy_tank.png') });
  } finally {
    await browser.close();
  }
}

run().catch((e) => { console.error(e); process.exit(1); });
