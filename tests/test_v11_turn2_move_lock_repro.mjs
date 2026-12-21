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

async function snapshot(page, label) {
  return page.evaluate((lbl) => {
    const loop = window.__gzLoop;
    const s = loop?.state;
    const r = loop?.renderer;
    const r3d = r?.renderer3d;
    const sel = s?.units?.find((u) => u && u.uid === s.selectedUnitId) || null;
    const allyBtns = Array.from(document.querySelectorAll('#squad-ally-list .sq-ally-row')).map((b) => {
      const rc = b.getBoundingClientRect();
      const top = (rc.width > 0 && rc.height > 0)
        ? document.elementFromPoint(rc.x + rc.width / 2, rc.y + rc.height / 2)
        : null;
      return {
        uid: Number(b.dataset.allyUid),
        disabled: Boolean(b.disabled),
        visible: b.offsetParent !== null,
        rect: { x: Math.round(rc.x), y: Math.round(rc.y), w: Math.round(rc.width), h: Math.round(rc.height) },
        topHit: top ? `${top.tagName}#${top.id}.${top.className}` : 'null'
      };
    });
    const nextBtn = document.getElementById('btn-squad-dock-next') || document.getElementById('cbar-next-squad') || document.getElementById('hud-active-units');
    const nextRc = nextBtn ? nextBtn.getBoundingClientRect() : null;
    const nextTop = (nextRc && nextRc.width > 0 && nextRc.height > 0)
      ? document.elementFromPoint(nextRc.x + nextRc.width / 2, nextRc.y + nextRc.height / 2)
      : null;
    const modalsOpen = Array.from(document.querySelectorAll('.modal-backdrop, #turn-summary-modal, #end-turn-guard-modal, #ops-brief-modal, #briefing-screen, #cheat-sheet-modal'))
      .filter((el) => !el.classList.contains('hidden') && getComputedStyle(el).display !== 'none')
      .map((el) => el.id || el.className);
    const activeAnims = (r?.animations || []).map((a) => ({
      type: a?.type || '?',
      blocking: Boolean(a?.blocking),
      elapsed: Math.round(a?.elapsed || 0),
      duration: Math.round(a?.duration || 0)
    }));
    const marchesCount = r3d?._unitMarches ? r3d._unitMarches.size : 0;
    return {
      label: lbl,
      turn: s?.turn,
      phase: s?.phase,
      activeTeam: s?.activeTeam,
      over: s?.over,
      isAnimating: Boolean(r?.hasActiveAnimations?.()),
      activeAnimsCount: activeAnims.length,
      blockingAnims: activeAnims.filter((a) => a.blocking),
      marchesCount,
      duelCam: Boolean(r?.isDuelCamActive?.()),
      storyMoveCam: Boolean(r?.isStoryMoveCamActive?.()),
      flyover: Boolean(r?.isPreBattleFlyoverActive?.()),
      fpvCam: Boolean(r3d?.isFpvCamActive?.()),
      aiBusy: Boolean(loop?.aiRunning),
      uiAiBusy: Boolean(loop?.uiState?.aiRunning),
      endTurnInFlight: Boolean(loop?._endTurnInFlight),
      pendingCombat: Boolean(s?.pendingCombat),
      activeActionMode: s?.activeActionMode,
      spotterAimMode: Boolean(loop?.uiState?.spotterAimMode),
      squadCamActive: Boolean(loop?.isSquadCamActive?.()),
      selectedUnitId: s?.selectedUnitId,
      selPos: sel ? `${sel.x},${sel.y}` : null,
      selAp: sel?.ap ?? null,
      selActed: sel?.acted ?? null,
      defending: Boolean(sel && (loop?._heldUnitIdsThisTurn?.has?.(sel.uid) || sel.entrenched)),
      overwatch: Boolean(sel?.overwatchReady || sel?.overwatch),
      tactState: loop?._tactState ? { enabled: loop._tactState.enabled, currentTact: loop._tactState.currentTact } : null,
      moveHighlightsCount: s?.highlights?.move?.length || 0,
      nextBtnId: nextBtn?.id || null,
      nextBtnVisible: Boolean(nextBtn && nextBtn.offsetParent !== null),
      nextBtnDisabled: Boolean(nextBtn?.disabled),
      nextTopHit: nextTop ? `${nextTop.tagName}#${nextTop.id}.${nextTop.className}` : 'hidden',
      allyBtnsCount: allyBtns.length,
      allyBtns,
      modalsOpen,
      allies: (s?.units || []).filter((u) => u && u.alive && u.team === 'player').map((u) => ({
        uid: u.uid, typeId: u.typeId, x: u.x, y: u.y, hp: u.hp, ap: u.ap, entrenched: Boolean(u.entrenched), ow: Boolean(u.overwatchReady)
      }))
    };
  }, label);
}

async function clickEndTurnAndWait(page, fromTurn) {
  const dockEndVis = await page.locator('#btn-squad-dock-endturn').isVisible().catch(() => false);
  const topEndVis = await page.locator('#btn-end-turn').isVisible().catch(() => false);
  const tactEndVis = await page.locator('#initiative-next-tact-btn').isVisible().catch(() => false);
  if (dockEndVis) {
    await page.click('#btn-squad-dock-endturn');
  } else if (topEndVis) {
    await page.click('#btn-end-turn');
  } else if (tactEndVis) {
    // Advance tact or end turn via Space / tact button until turn advances
    await page.keyboard.press('Space');
  } else {
    await page.keyboard.press('Space');
  }
  await page.waitForTimeout(250);
  // If end-turn guard modal pops up (e.g. other squads have AP), confirm it via real UI click!
  const guardOpen = await page.evaluate(() => Boolean(window.__gzLoop?.ui?.isEndTurnGuardOpen?.()));
  if (guardOpen) {
    const confirmBtn = page.locator('#guard-end-btn');
    if (await confirmBtn.isVisible().catch(() => false)) {
      await confirmBtn.click();
    }
  }
  const advanced = await page.waitForFunction(
    (wantTurn) => {
      const l = window.__gzLoop;
      return Boolean(l?.state && l.state.turn >= wantTurn && l.state.activeTeam === 'player' && !l.aiRunning && !l._endTurnInFlight);
    },
    fromTurn + 1,
    { timeout: 18000 }
  ).then(() => true).catch(() => false);
  await page.waitForTimeout(450);
  return advanced;
}

async function clickTile3D(page, tx, ty) {
  const pt = await page.evaluate(({ x, y }) => {
    const r3d = window.__gzLoop.renderer.renderer3d;
    const rc = document.getElementById('game-canvas').getBoundingClientRect();
    const p = r3d.projectTileToScreen(window.__gzLoop.state, x, y, 0.12);
    if (!p || !p.visible) return { visible: false };
    const sx = rc.left + p.x;
    const sy = rc.top + p.y;
    const top = document.elementFromPoint(sx, sy);
    return {
      visible: true,
      x: sx,
      y: sy,
      topTag: top ? `${top.tagName}#${top.id}.${top.className}` : 'null',
      isCanvas: top?.id === 'game-canvas'
    };
  }, { x: tx, y: ty });
  if (pt.visible && pt.isCanvas) {
    await page.mouse.click(pt.x, pt.y);
    return { method: 'canvas_click', pt };
  }
  return { method: 'unclickable', pt };
}

async function runVariant(variantName, opts) {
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

  const logs = [];
  const failures = [];

  try {
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.__gzLoop), { timeout: 20000 });
    await page.evaluate(() => {
      localStorage.setItem('gz_onboarding_v1_done', '1');
      window.__gzLoop.ui.renderTitleScreen();
    });

    // Start Bakhmut Polygon via real click
    await page.click('#menu-route-bakhmut');
    await page.waitForTimeout(450);

    // Optional: move squad inside polygon on Turn 1 so it starts in SquadCam
    if (opts.enterPolygonTurn1) {
      await page.evaluate(() => {
        const l = window.__gzLoop;
        const sq1 = l.state.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
        if (sq1) {
          l.selectUnitById(sq1.uid);
          l._handleMapClick(sq1.x, Math.max(0, sq1.y - 2));
        }
      });
      await page.waitForTimeout(1000);
    }

    const t1Start = await snapshot(page, `${variantName}_T1_start`);
    logs.push(t1Start);

    // TURN 1: Defend via real click or KeyG
    const defDockVis = await page.locator('#btn-squad-dock-defend').isVisible().catch(() => false);
    if (defDockVis) {
      await page.click('#btn-squad-dock-defend');
    } else {
      await page.keyboard.press('KeyG');
    }
    await page.waitForTimeout(250);
    const t1AfterDef = await snapshot(page, `${variantName}_T1_after_defend`);
    logs.push(t1AfterDef);

    // TURN 1 -> TURN 2: Click End Turn and wait for AI
    const adv2 = await clickEndTurnAndWait(page, t1AfterDef.turn);
    const t2Start = await snapshot(page, `${variantName}_T2_start`);
    logs.push(t2Start);
    if (!adv2) failures.push('T1->T2 did not advance');
    if (t2Start.defending || t2Start.overwatch) failures.push(`T2_start still defending/overwatch: def=${t2Start.defending} ow=${t2Start.overwatch}`);

    // If somehow still defending, click defend button to cancel (per prompt: "выход из обороны")
    if (t2Start.defending) {
      const dVis = await page.locator('#btn-squad-dock-defend').isVisible().catch(() => false);
      if (dVis) await page.click('#btn-squad-dock-defend');
      else await page.keyboard.press('KeyG');
      await page.waitForTimeout(200);
    }

    // Optional: test 1-click Defend toggle ON -> OFF ("выход из обороны") on Turn 2 before moving
    if (opts.toggleDefendOnTurn2) {
      const dVis = await page.locator('#btn-squad-dock-defend').isVisible().catch(() => false);
      if (dVis) await page.click('#btn-squad-dock-defend');
      else await page.keyboard.press('KeyG');
      await page.waitForTimeout(180);
      const dVis2 = await page.locator('#btn-squad-dock-defend').isVisible().catch(() => false);
      if (dVis2) await page.click('#btn-squad-dock-defend');
      else await page.keyboard.press('KeyG');
      await page.waitForTimeout(180);
    }

    // Optional: simulate MMB/RMB orbit drag before moving on Turn 2!
    if (opts.orbitDragBeforeMove) {
      await page.mouse.move(640, 360);
      await page.mouse.down({ button: 'middle' });
      await page.mouse.move(720, 360, { steps: 5 });
      await page.mouse.up({ button: 'middle' });
      await page.waitForTimeout(150);
    }

    // TURN 2: Move SAME squad 2 tiles forward!
    const movedUid = t2Start.selectedUnitId;
    let t2MoveDetails = null;
    if (opts.moveMethod === 'arrows') {
      const beforePos = t2Start.selPos;
      await page.keyboard.press('ArrowUp');
      await page.waitForTimeout(650);
      await page.keyboard.press('ArrowUp');
      await page.waitForTimeout(750);
      const afterArrow = await snapshot(page, `${variantName}_T2_after_2_arrows`);
      logs.push(afterArrow);
      t2MoveDetails = { method: 'arrows', beforePos, afterPos: afterArrow.selPos, moved: afterArrow.selPos !== beforePos };
    } else {
      // Find a reachable tile 2 steps forward (y - 2, or farthest forward reachable up to dist 2)
      const targetTile = await page.evaluate(() => {
        const l = window.__gzLoop;
        const s = l.state;
        const su = s.units.find((u) => u && u.uid === s.selectedUnitId);
        const moves = s.highlights?.move || [];
        if (!su || !moves.length) return null;
        // Prefer exact (su.x, su.y - 2) if reachable, else best move with dy = -2, else smallest y within dist <= 2
        let best = moves.find((m) => m.x === su.x && m.y === su.y - 2);
        if (!best) best = moves.find((m) => m.y === su.y - 2 && Math.abs(m.x - su.x) <= 1);
        if (!best) {
          const sorted = [...moves].sort((a, b) => (a.y - b.y) || (Math.abs(a.x - su.x) - Math.abs(b.x - su.x)));
          best = sorted[0];
        }
        return best ? { x: best.x, y: best.y, fromX: su.x, fromY: su.y } : null;
      });
      if (!targetTile) {
        failures.push('T2: no reachable forward tile found');
      } else {
        const clickRes = await clickTile3D(page, targetTile.x, targetTile.y);
        if (clickRes.method !== 'canvas_click') {
          // Try arrow keys fallback if tile off-screen
          await page.keyboard.press('ArrowUp');
          await page.waitForTimeout(650);
          await page.keyboard.press('ArrowUp');
        }
        await page.waitForTimeout(1150);
        const afterClickMove = await snapshot(page, `${variantName}_T2_after_2_click`);
        logs.push(afterClickMove);
        t2MoveDetails = { method: clickRes.method, targetTile, afterPos: afterClickMove.selPos, moved: afterClickMove.selPos !== `${targetTile.fromX},${targetTile.fromY}` };
        if (!t2MoveDetails.moved) failures.push(`T2 move did not happen! details=${JSON.stringify(t2MoveDetails)}`);
      }
    }

    const t2PostMove = logs[logs.length - 1];
    if (t2PostMove.isAnimating) failures.push(`T2 post-move stuck isAnimating: ${JSON.stringify(t2PostMove.blockingAnims)}`);
    if (t2PostMove.aiBusy || t2PostMove.uiAiBusy) failures.push('T2 post-move stuck aiBusy');
    if (t2PostMove.pendingCombat) failures.push('T2 post-move stuck pendingCombat');
    if (t2PostMove.storyMoveCam || t2PostMove.duelCam) failures.push('T2 post-move stuck camera');

    // Optional: simulate lingering blocking animation (e.g. enemy overwatch tracer) right after Turn 2 move!
    if (opts.injectBlockingAnimAfterMove) {
      await page.evaluate(() => {
        window.__gzLoop.renderer.animations.push({
          kind: 'tracer',
          elapsed: 0,
          duration: 1500,
          blocking: true
        });
      });
    }

    // TURN 2 SWITCH TEST 1: Right list «Штурмовая группа» (`#squad-ally-list .sq-ally-row`)
    let rightListOk = null;
    if (t2PostMove.allyBtnsCount > 0) {
      const prevUid = t2PostMove.selectedUnitId;
      const targetRow = t2PostMove.allyBtns[0];
      await page.click(`#squad-ally-list .sq-ally-row[data-ally-uid="${targetRow.uid}"]`);
      await page.waitForTimeout(350);
      const afterRight = await snapshot(page, `${variantName}_T2_after_right_list`);
      logs.push(afterRight);
      rightListOk = afterRight.selectedUnitId === targetRow.uid && afterRight.selectedUnitId !== prevUid;
      if (!rightListOk) failures.push(`T2 right-list click FAILED: wanted uid=${targetRow.uid}, got=${afterRight.selectedUnitId}`);
    } else {
      rightListOk = 'no_squad_cam_list';
    }

    // TURN 2 SWITCH TEST 2: Click another ally directly on the 3D map canvas
    const snapBeforeMapClick = logs[logs.length - 1];
    const otherAllyOnMap = snapBeforeMapClick.allies.find((a) => a.uid !== snapBeforeMapClick.selectedUnitId);
    let mapClickSwitchOk = null;
    if (otherAllyOnMap) {
      // Ensure we are looking at map or try projecting ally tile
      const mcRes = await clickTile3D(page, otherAllyOnMap.x, otherAllyOnMap.y);
      if (mcRes.method === 'canvas_click') {
        await page.waitForTimeout(350);
        const afterMapClick = await snapshot(page, `${variantName}_T2_after_map_click_ally`);
        logs.push(afterMapClick);
        mapClickSwitchOk = afterMapClick.selectedUnitId === otherAllyOnMap.uid;
        if (!mapClickSwitchOk) {
          failures.push(`T2 canvas ally click FAILED: wanted uid=${otherAllyOnMap.uid} at (${otherAllyOnMap.x},${otherAllyOnMap.y}), got=${afterMapClick.selectedUnitId}`);
        }
      } else {
        mapClickSwitchOk = `offscreen_or_hud(${mcRes.pt?.topTag || 'offscreen'})`;
      }
    }

    // TURN 2 SWITCH TEST 3: «След. отряд» button
    const snapBeforeNext = logs[logs.length - 1];
    let nextBtnOk = false;
    const dockNextVis = await page.locator('#btn-squad-dock-next').isVisible().catch(() => false);
    const cbarNextVis = await page.locator('#cbar-next-squad').isVisible().catch(() => false);
    if (dockNextVis) {
      const dis = await page.locator('#btn-squad-dock-next').isDisabled();
      if (!dis) {
        await page.click('#btn-squad-dock-next');
        await page.waitForTimeout(300);
        const afterNext = await snapshot(page, `${variantName}_T2_after_dock_next`);
        logs.push(afterNext);
        nextBtnOk = afterNext.selectedUnitId !== snapBeforeNext.selectedUnitId;
      } else {
        failures.push('T2 #btn-squad-dock-next is DISABLED while other squads have AP!');
      }
    } else if (cbarNextVis) {
      const dis = await page.locator('#cbar-next-squad').isDisabled();
      if (!dis) {
        await page.click('#cbar-next-squad');
        await page.waitForTimeout(300);
        const afterNext = await snapshot(page, `${variantName}_T2_after_cbar_next`);
        logs.push(afterNext);
        nextBtnOk = afterNext.selectedUnitId !== snapBeforeNext.selectedUnitId;
      } else {
        failures.push('T2 #cbar-next-squad is DISABLED while other squads have AP!');
      }
    } else {
      failures.push('T2 Next Squad button NOT VISIBLE!');
    }
    if (!nextBtnOk) failures.push('T2 Next Squad click did not switch squad');

    // TURN 2 SWITCH TEST 4: Real Tab keypress
    const snapBeforeTab = logs[logs.length - 1];
    await page.keyboard.press('Tab');
    await page.waitForTimeout(300);
    const afterTab = await snapshot(page, `${variantName}_T2_after_tab`);
    logs.push(afterTab);
    const tabOk = afterTab.selectedUnitId !== snapBeforeTab.selectedUnitId;
    if (!tabOk) failures.push(`T2 Tab did not switch squad (stayed on ${afterTab.selectedUnitId})`);

    // TURN 2 -> TURN 3: End Turn and wait for AI
    const adv3 = await clickEndTurnAndWait(page, afterTab.turn);
    const t3Start = await snapshot(page, `${variantName}_T3_start`);
    logs.push(t3Start);
    if (!adv3) failures.push('T2->T3 did not advance');

    // TURN 3: Select any alive allied squad & step forward!
    await page.keyboard.press('Tab');
    await page.waitForTimeout(250);
    const t3AfterTab = await snapshot(page, `${variantName}_T3_after_tab`);
    logs.push(t3AfterTab);
    const t3PosBefore = t3AfterTab.selPos;
    await page.keyboard.press('ArrowUp');
    await page.waitForTimeout(700);
    const t3AfterStep = await snapshot(page, `${variantName}_T3_after_step`);
    logs.push(t3AfterStep);
    const t3StepOk = t3AfterStep.selPos !== t3PosBefore;
    if (!t3StepOk) failures.push(`T3 step forward failed (pos stayed ${t3PosBefore}, moveHighlights=${t3AfterTab.moveHighlightsCount}, ap=${t3AfterTab.selAp})`);

    if (pageErrors.length) failures.push(`pageErrors: ${pageErrors.join(' | ')}`);
    if (consoleErrors.length) failures.push(`consoleErrors: ${consoleErrors.join(' | ')}`);
    if (cdnHits > 0) failures.push(`cdnHits=${cdnHits}`);

    return {
      variant: variantName,
      pass: failures.length === 0,
      failures,
      summary: {
        t1Turn: t1Start.turn,
        t2Turn: t2Start.turn,
        t3Turn: t3Start.turn,
        t2MoveDetails,
        rightListOk,
        mapClickSwitchOk,
        nextBtnOk,
        tabOk,
        t3StepOk,
        movedUid,
        t2PostMoveFlags: {
          isAnimating: t2PostMove.isAnimating,
          aiBusy: t2PostMove.aiBusy,
          pendingCombat: t2PostMove.pendingCombat,
          activeActionMode: t2PostMove.activeActionMode,
          defending: t2PostMove.defending,
          overwatch: t2PostMove.overwatch,
          selAp: t2PostMove.selAp,
          tact: t2PostMove.tactState?.currentTact,
          moveHighlights: t2PostMove.moveHighlightsCount,
          squadCam: t2PostMove.squadCamActive
        }
      },
      pageErrors,
      consoleErrors,
      cdnHits
    };
  } finally {
    await page.close();
  }
}

try {
  const results = [];
  results.push(await runVariant('A_spawn_defend_T2_click_move', { enterPolygonTurn1: false, moveMethod: 'click', orbitDragBeforeMove: false }));
  results.push(await runVariant('B_squadcam_defend_T2_arrows_move', { enterPolygonTurn1: true, moveMethod: 'arrows', orbitDragBeforeMove: false }));
  results.push(await runVariant('C_squadcam_defend_T2_mmb_drag_then_click', { enterPolygonTurn1: true, moveMethod: 'click', orbitDragBeforeMove: true }));
  results.push(await runVariant('D_t2_exit_defend_2tiles_and_blocking_anim', { enterPolygonTurn1: true, moveMethod: 'click', orbitDragBeforeMove: true, toggleDefendOnTurn2: true, injectBlockingAnimAfterMove: true }));

  console.log(JSON.stringify(results, null, 2));
  const allPass = results.every((r) => r.pass);
  if (!allPass) {
    console.error('TURN2_MOVE_LOCK_REPRO_FAIL');
    process.exitCode = 1;
  } else {
    console.log('TURN2_MOVE_LOCK_REPRO_PASS');
  }
} finally {
  await browser.close();
  server.close();
}
