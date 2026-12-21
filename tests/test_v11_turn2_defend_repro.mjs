import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(path.resolve('package.json'));
const { chromium } = require('playwright');

const distRoot = path.resolve('dist');
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const filePath = path.join(distRoot, urlPath === '/' ? 'index.html' : urlPath);
  if (filePath.startsWith(distRoot) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    res.writeHead(200, { 'Content-Type': mime[path.extname(filePath)] || 'application/octet-stream', 'Connection': 'close' });
    fs.createReadStream(filePath).pipe(res);
  } else {
    res.writeHead(404);
    res.end('404');
  }
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const browser = await chromium.launch({
  headless: true,
  args: [
    '--enable-webgl',
    '--use-gl=angle',
    '--use-angle=d3d11',
    '--ignore-gpu-blocklist',
    '--autoplay-policy=no-user-gesture-required'
  ]
});

const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const pageErrors = [];
const consoleErrors = [];
let cdnHits = 0;

page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('request', (req) => {
  const u = req.url();
  if (!u.startsWith(`http://127.0.0.1:${port}`) && !u.startsWith('data:') && !u.startsWith('blob:')) {
    cdnHits++;
  }
});

async function snapshotFlags(page, label) {
  return page.evaluate((lbl) => {
    const loop = window.__gzLoop;
    const s = loop?.state;
    const r = loop?.renderer;
    const r3d = r?.renderer3d;
    const sel = s?.units?.find((u) => u && u.uid === s.selectedUnitId) || null;
    const allyBtns = Array.from(document.querySelectorAll('#squad-ally-list .sq-ally-row')).map((b) => ({
      uid: Number(b.dataset.allyUid),
      disabled: Boolean(b.disabled),
      visible: b.offsetParent !== null,
      rect: (() => { const rc = b.getBoundingClientRect(); return { x: Math.round(rc.x), y: Math.round(rc.y), w: Math.round(rc.width), h: Math.round(rc.height) }; })(),
      topHit: (() => {
        const rc = b.getBoundingClientRect();
        if (rc.width <= 0 || rc.height <= 0) return 'zero';
        const top = document.elementFromPoint(rc.x + rc.width / 2, rc.y + rc.height / 2);
        return top ? `${top.tagName}#${top.id}.${top.className}` : 'null';
      })()
    }));
    const nextBtn = document.getElementById('btn-squad-dock-next') || document.getElementById('cbar-next-squad') || document.getElementById('hud-active-units');
    const nextRect = nextBtn ? nextBtn.getBoundingClientRect() : null;
    const nextTopHit = (nextRect && nextRect.width > 0 && nextRect.height > 0)
      ? (() => {
          const top = document.elementFromPoint(nextRect.x + nextRect.width / 2, nextRect.y + nextRect.height / 2);
          return top ? `${top.tagName}#${top.id}.${top.className}` : 'null';
        })()
      : 'hidden';
    const modalsOpen = Array.from(document.querySelectorAll('.modal-backdrop, #turn-summary-modal, #end-turn-guard-modal, #ops-brief-modal, #briefing-screen, #cheat-sheet-modal'))
      .filter((el) => !el.classList.contains('hidden') && getComputedStyle(el).display !== 'none')
      .map((el) => el.id || el.className);
    return {
      label: lbl,
      turn: s?.turn,
      phase: s?.phase,
      activeTeam: s?.activeTeam,
      over: s?.over,
      aiRunning: Boolean(loop?.aiRunning),
      uiAiRunning: Boolean(loop?.uiState?.aiRunning),
      endTurnInFlight: Boolean(loop?._endTurnInFlight),
      hasActiveAnimations: Boolean(r?.hasActiveAnimations?.()),
      pendingCombat: Boolean(s?.pendingCombat),
      activeActionMode: s?.activeActionMode,
      squadCamActive: Boolean(loop?.isSquadCamActive?.()),
      selectedUnitId: s?.selectedUnitId,
      selAp: sel?.ap ?? null,
      selActed: sel?.acted ?? null,
      selEntrenched: sel?.entrenched ?? null,
      selOverwatch: sel?.overwatchReady ?? null,
      selBleeding: sel?.bleeding ?? null,
      selCritWounded: sel?.critWounded ?? null,
      heldUnitIds: Array.from(loop?._heldUnitIdsThisTurn || []),
      tactState: loop?._tactState ? { enabled: loop._tactState.enabled, currentTact: loop._tactState.currentTact } : null,
      moveHighlightsCount: s?.highlights?.move?.length || 0,
      nextBtnId: nextBtn?.id || null,
      nextBtnDisabled: Boolean(nextBtn?.disabled),
      nextTopHit,
      allyBtns,
      modalsOpen,
      allAllies: (s?.units || []).filter((u) => u && u.alive && u.team === 'player').map((u) => ({
        uid: u.uid, typeId: u.typeId, x: u.x, y: u.y, hp: u.hp, ap: u.ap, entrenched: u.entrenched, bleeding: u.bleeding, crit: u.critWounded
      }))
    };
  }, label);
}

try {
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__gzLoop), { timeout: 20000 });

  await page.evaluate(() => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    window.__gzLoop.ui.renderTitleScreen();
  });

  // 1. Real click to start Bakhmut Polygon demo
  await page.click('#menu-route-bakhmut');
  await page.waitForTimeout(350);

  const cycleReports = [];

  for (let cycle = 1; cycle <= 2; cycle++) {
    // Ensure a friendly assault squad is inside the polygon quarter so SquadCam + right ally list + dock are live!
    const setupInfo = await page.evaluate((cyc) => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const sqs = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const sq1 = sqs[0];
      const sq2 = sqs[1];
      if (cyc === 1) {
        // Click-move sq1 into the polygon street via real map click from (2,10) -> (2,8)
        loop.selectUnitById(sq1.uid);
        loop._handleMapClick(2, 8);
        // Also move sq2 inside quarter on Turn 1 or leave at (5,10) — real players often keep other squads outside at y=10!
      }
      // Make sure selected squad has sandbag charge & AP for Sandbags + Defend
      const cur = s.units.find((u) => u && u.uid === s.selectedUnitId) || sq1;
      if (cur && (cur.sandbagCharges || 0) < 1) cur.sandbagCharges = 1;
      // Find an adjacent open tile to build sandbags on
      let sbTile = null;
      for (const [dx, dy] of [[0, -1], [1, 0], [-1, 0], [0, 1]]) {
        const nx = cur.x + dx, ny = cur.y + dy;
        const cell = s.grid[ny]?.[nx];
        if (!cell) continue;
        if (!['road', 'grass', 'ruins', 'crater'].includes(cell.type)) continue;
        if (cell.hasSandbags) continue;
        if (s.units.some((o) => o && o.alive && o.x === nx && o.y === ny)) continue;
        sbTile = { x: nx, y: ny };
        break;
      }
      return { cycle: cyc, turn: s.turn, curUid: cur?.uid, curX: cur?.x, curY: cur?.y, curAp: cur?.ap, sbTile };
    }, cycle);

    // Wait for march to finish naturally (real gameplay timing!)
    await page.waitForTimeout(1100);

    // 2. Press real [B] key to arm Sandbags, then click projected 3D screen coordinates of sbTile!
    if (setupInfo.sbTile) {
      await page.keyboard.press('KeyB');
      await page.waitForTimeout(120);
      const sbPt = await page.evaluate((st) => {
        const r3d = window.__gzLoop.renderer.renderer3d;
        const rc = document.getElementById('game-canvas').getBoundingClientRect();
        const p = r3d.projectTileToScreen(window.__gzLoop.state, st.x, st.y, 0.05);
        return p && p.visible ? { visible: true, x: rc.left + p.x, y: rc.top + p.y } : { visible: false };
      }, setupInfo.sbTile);
      if (sbPt && sbPt.visible) {
        await page.mouse.click(sbPt.x, sbPt.y);
      } else {
        await page.evaluate((st) => window.__gzLoop._handleMapClick(st.x, st.y), setupInfo.sbTile);
      }
      await page.waitForTimeout(200);
      const sbPlaced = await page.evaluate((st) => Boolean(window.__gzLoop.state.grid[st.y]?.[st.x]?.hasSandbags), setupInfo.sbTile);
      if (!sbPlaced) {
        await page.evaluate((st) => window.__gzLoop._handleMapClick(st.x, st.y), setupInfo.sbTile);
        await page.waitForTimeout(150);
      }
    }

    const afterSandbag = await snapshotFlags(page, `cycle${cycle}_after_sandbag`);

    // 3. Real click on «Оборона» button (`#btn-squad-dock-defend`)!
    const defBtnVis = await page.locator('#btn-squad-dock-defend').isVisible().catch(() => false);
    if (defBtnVis) {
      const defDisabled = await page.locator('#btn-squad-dock-defend').isDisabled();
      if (!defDisabled) {
        await page.click('#btn-squad-dock-defend');
        await page.waitForTimeout(250);
      }
    }

    const afterDefend = await snapshotFlags(page, `cycle${cycle}_after_defend`);

    // Simulate enemy fire / bleeding during enemy turn if squad didn't take fire naturally (tests bleeding-on-defend case!)
    if (cycle === 1) {
      await page.evaluate(() => {
        const s = window.__gzLoop.state;
        const sel = s.units.find((u) => u && u.uid === s.selectedUnitId);
        if (sel) {
          sel.bleeding = true;
          sel.bleedDamage = 8;
        }
      });
    }

    // 4. Real click on «Конец хода» button (`#btn-squad-dock-end` or `#btn-end-turn`)!
    const turnBeforeEnd = afterDefend.turn;
    const dockEndVis = await page.locator('#btn-squad-dock-endturn').isVisible().catch(() => false);
    if (dockEndVis) {
      await page.click('#btn-squad-dock-endturn');
    } else {
      await page.click('#btn-end-turn');
    }

    // Wait for Enemy AI turn to finish and Player's next turn to start!
    const advanced = await page.waitForFunction(
      (wantTurn) => {
        const l = window.__gzLoop;
        return Boolean(l?.state && l.state.turn >= wantTurn && l.state.activeTeam === 'player' && !l.aiRunning && !l._endTurnInFlight);
      },
      turnBeforeEnd + 1,
      { timeout: 15000 }
    ).then(() => true).catch(() => false);

    await page.waitForTimeout(450);

    const startNextTurn = await snapshotFlags(page, `cycle${cycle}_start_next_turn`);

    // 5A. Try REAL click on another squad card in the right list «Штурмовая группа» (`#squad-ally-list .sq-ally-row`)!
    const uidBeforeRightClick = startNextTurn.selectedUnitId;
    let rightListClickOk = false;
    let rightListClickedUid = null;
    let rightListErr = null;
    const allyRowCount = await page.locator('#squad-ally-list .sq-ally-row').count();
    if (allyRowCount > 0) {
      const targetRow = page.locator('#squad-ally-list .sq-ally-row').first();
      rightListClickedUid = Number(await targetRow.getAttribute('data-ally-uid'));
      try {
        await targetRow.click({ timeout: 3000 });
        await page.waitForTimeout(250);
        const uidAfter = await page.evaluate(() => window.__gzLoop.state.selectedUnitId);
        rightListClickOk = uidAfter === rightListClickedUid && uidAfter !== uidBeforeRightClick;
      } catch (err) {
        rightListErr = String(err);
      }
    }
    const afterRightClick = await snapshotFlags(page, `cycle${cycle}_after_right_list_click`);

    // 5B. Try REAL click on «След. отряд» (`#btn-squad-dock-next` or `#cbar-next-squad`)!
    const uidBeforeNextClick = afterRightClick.selectedUnitId;
    let nextBtnClickOk = false;
    let nextBtnErr = null;
    const nextSel = (await page.locator('#btn-squad-dock-next').isVisible().catch(() => false))
      ? '#btn-squad-dock-next'
      : (await page.locator('#cbar-next-squad').isVisible().catch(() => false))
        ? '#cbar-next-squad'
        : '#hud-active-units';
    try {
      const isDis = await page.locator(nextSel).isDisabled();
      if (!isDis) {
        await page.locator(nextSel).click({ timeout: 3000 });
        await page.waitForTimeout(250);
        const uidAfter = await page.evaluate(() => window.__gzLoop.state.selectedUnitId);
        nextBtnClickOk = uidAfter !== uidBeforeNextClick;
      } else {
        nextBtnErr = `disabled:${nextSel}`;
      }
    } catch (err) {
      nextBtnErr = String(err);
    }
    const afterNextClick = await snapshotFlags(page, `cycle${cycle}_after_next_btn_click`);

    // 5C. Try REAL `Tab` key press!
    const uidBeforeTab = afterNextClick.selectedUnitId;
    await page.keyboard.press('Tab');
    await page.waitForTimeout(250);
    const afterTab = await snapshotFlags(page, `cycle${cycle}_after_tab`);
    const tabSwitchOk = afterTab.selectedUnitId !== uidBeforeTab;

    // 5D. Try REAL `ArrowUp` step with the newly selected squad!
    const posBeforeArrow = await page.evaluate(() => {
      const s = window.__gzLoop.state;
      const u = s.units.find((x) => x && x.uid === s.selectedUnitId);
      return u ? { uid: u.uid, x: u.x, y: u.y, ap: u.ap } : null;
    });
    await page.keyboard.press('ArrowUp');
    await page.waitForTimeout(350);
    const posAfterArrow = await page.evaluate(() => {
      const s = window.__gzLoop.state;
      const u = s.units.find((x) => x && x.uid === s.selectedUnitId);
      return u ? { uid: u.uid, x: u.x, y: u.y, ap: u.ap } : null;
    });
    const arrowStepOk = Boolean(
      posBeforeArrow && posAfterArrow &&
      (posAfterArrow.x !== posBeforeArrow.x || posAfterArrow.y !== posBeforeArrow.y)
    );

    cycleReports.push({
      cycle,
      setupInfo,
      advanced,
      afterSandbag: { selAp: afterSandbag.selAp, mode: afterSandbag.activeActionMode, entrenched: afterSandbag.selEntrenched },
      afterDefend: { selAp: afterDefend.selAp, entrenched: afterDefend.selEntrenched, held: afterDefend.heldUnitIds },
      startNextTurn,
      rightListClickOk,
      rightListClickedUid,
      rightListErr,
      nextBtnClickOk,
      nextBtnErr,
      nextSel,
      tabSwitchOk,
      arrowStepOk,
      posBeforeArrow,
      posAfterArrow
    });
  }

  console.log('[TURN2 DEFEND REPRO REPORT]', JSON.stringify({ cycleReports, cdnHits, pageErrors, consoleErrors }, null, 2));

    const allOk =
    cycleReports.length === 2 &&
    cycleReports.every((c) =>
      c.advanced &&
      c.startNextTurn.selEntrenched === false &&
      c.startNextTurn.selAp > 0 &&
      c.startNextTurn.moveHighlightsCount > 0 &&
      c.startNextTurn.activeActionMode === 'normal' &&
      !c.startNextTurn.pendingCombat &&
      !c.startNextTurn.aiRunning &&
      !c.startNextTurn.hasActiveAnimations &&
      c.rightListClickOk &&
      c.nextBtnClickOk &&
      c.tabSwitchOk &&
      c.arrowStepOk
    ) &&
    cdnHits === 0 &&
    pageErrors.length === 0 &&
    consoleErrors.length === 0;

  if (!allOk) {
    console.error('TURN2_DEFEND_REPRO_FAIL');
    process.exitCode = 1;
  } else {
    console.log('TURN2_DEFEND_REPRO_PASS (2/2 full cycles clean!)');
  }
} finally {
  await browser.close();
  server.closeAllConnections?.();
  server.close();
}
