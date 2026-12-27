import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const distRoot = path.resolve('dist');
const shotDir = process.env.SHOT_DIR || '';
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const filePath = path.join(distRoot, urlPath === '/' ? 'index.html' : urlPath);
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    res.writeHead(200, { 'Content-Type': mime[path.extname(filePath)] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  } else {
    res.writeHead(404);
    res.end('404');
  }
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}/`;

const browser = await chromium.launch({
  headless: true,
  args: [
    '--enable-webgl',
    '--use-gl=angle',
    '--use-angle=d3d11',
    '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization',
    '--autoplay-policy=no-user-gesture-required'
  ]
});

const failures = [];
const report = { viewports: {} };
function assert(cond, msg) {
  if (!cond) {
    failures.push(msg);
    console.error('[FAIL]', msg);
  }
}

async function computeCanvasPixelDiff(page, b64A, b64B) {
  return page.evaluate(async ({ a, b }) => {
    const loadImg = (src) => new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = `data:image/png;base64,${src}`;
    });
    const [imgA, imgB] = await Promise.all([loadImg(a), loadImg(b)]);
    const w = imgA.width;
    const h = imgA.height;
    const cA = document.createElement('canvas');
    const cB = document.createElement('canvas');
    cA.width = cB.width = w;
    cA.height = cB.height = h;
    const ctxA = cA.getContext('2d');
    const ctxB = cB.getContext('2d');
    ctxA.drawImage(imgA, 0, 0);
    ctxB.drawImage(imgB, 0, 0);
    // Central 3D viewport box (strictly excluding HUD edges)
    const x0 = Math.floor(w * 0.20);
    const y0 = Math.floor(h * 0.14);
    const rw = Math.floor(w * 0.60);
    const rh = Math.floor(h * 0.64);
    const dA = ctxA.getImageData(x0, y0, rw, rh).data;
    const dB = ctxB.getImageData(x0, y0, rw, rh).data;
    let changedPx = 0;
    let totalPx = 0;
    let absSum = 0;
    for (let i = 0; i < dA.length; i += 16) {
      const dr = Math.abs(dA[i] - dB[i]);
      const dg = Math.abs(dA[i + 1] - dB[i + 1]);
      const db = Math.abs(dA[i + 2] - dB[i + 2]);
      const mean = (dr + dg + db) / 3;
      absSum += mean;
      if (mean > 12) changedPx++;
      totalPx++;
    }
    return {
      diffRatio: +(changedPx / Math.max(1, totalPx)).toFixed(4),
      meanAbsDiff: +(absSum / Math.max(1, totalPx)).toFixed(2)
    };
  }, { a: b64A, b: b64B });
}

async function getFullCameraAndApSnapshot(page) {
  return page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop?.state;
    const r3d = loop?.renderer?.renderer3d;
    const cam = r3d?.camera;
    const sc = r3d?._squadCam;
    const tileW = r3d?.tileWorldSize || 2.0;

    const units = (s?.units || [])
      .filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass')
      .map((u) => ({
        uid: u.uid,
        x: u.x,
        y: u.y,
        ap: u.ap,
        maxAp: u.maxAp,
        acted: Boolean(u.acted || u.attacked),
        status: u.status || 'combat_ready',
        suppressed: Boolean(u.suppressed),
        wx: +((u.x + 0.5) * tileW).toFixed(2),
        wz: +((u.y + 0.5) * tileW).toFixed(2)
      }));

    const domCards = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-squad-card')).map((el) => {
      const apTxt = (el.querySelector('.hud6a-sq-ap')?.textContent || '').trim();
      const m = apTxt.match(/(\d+)\s*\/\s*(\d+)/);
      return {
        id: el.id,
        uid: Number(el.dataset.uid),
        isSelected: el.classList.contains('is-selected'),
        isZeroAp: el.classList.contains('is-zero-ap'),
        apText: apTxt,
        domAp: m ? Number(m[1]) : null,
        domMaxAp: m ? Number(m[2]) : null
      };
    });

    const weaponCards = ['mg', 'grenade', 'rpg'].map((wid) => {
      const el = document.getElementById(`hud6a-w-${wid}`);
      const apTxt = (document.getElementById(`hud6a-w-${wid}-ap`)?.textContent || '').trim();
      const m = apTxt.match(/(\d+)/);
      return {
        id: wid,
        isActive: Boolean(el?.classList.contains('is-active')),
        isNoAp: Boolean(el?.classList.contains('is-no-ap')),
        apText: apTxt,
        shownCost: m ? Number(m[1]) : null
      };
    });

    const eye = cam?.eyePos || [0, 0, 0];
    return {
      turn: s?.turn,
      activeTeam: s?.activeTeam,
      aiRunning: Boolean(loop?.aiRunning),
      activeUnitId: s?.selectedUnitId ?? null,
      uiSquadCamActive: Boolean(loop?.uiState?.squadCamActive),
      uiSquadCamUnitId: loop?.uiState?.squadCamUnitId ?? null,
      r3dSquadCamActive: Boolean(r3d?.isSquadCamActive?.()),
      r3dSquadCamPhase: sc?.phase || 'off',
      r3dSquadCamUnitId: sc?.unitId ?? null,
      shotHoldMs: sc?.shotHoldMs ?? 0,
      hasShotHoldTarget: Boolean(sc?.hasShotHoldTarget),
      duelCamActive: Boolean(r3d?._duelCam),
      storyMoveCamActive: Boolean(r3d?._storyMoveCam),
      camPos: [+eye[0].toFixed(2), +eye[1].toFixed(2), +eye[2].toFixed(2)],
      camTarget: cam ? [+cam.targetX.toFixed(2), +cam.targetZ.toFixed(2)] : null,
      camGoal: cam ? [+cam.goalX.toFixed(2), +cam.goalZ.toFixed(2)] : null,
      assaultWeaponMode: loop?.uiState?.assaultWeaponMode || 'mg',
      units,
      domCards,
      weaponCards
    };
  });
}

function checkDomApSync(snap, tag) {
  assert(snap.domCards.length === snap.units.length, `[${tag}] Card count (${snap.domCards.length}) != alive squad count (${snap.units.length})`);
  for (const card of snap.domCards) {
    const u = snap.units.find((x) => x.uid === card.uid);
    assert(Boolean(u), `[${tag}] Card uid=${card.uid} missing from state.units`);
    if (!u) continue;
    const expectedAp = Math.max(0, Math.floor((u.ap || 0) + 1e-6));
    const expectedMax = Math.max(1, Math.round(u.maxAp || 5));
    assert(
      card.domAp === expectedAp && card.domMaxAp === expectedMax,
      `[${tag}] DOM AP desync on uid=${u.uid}: card="${card.apText}" vs state.ap=${u.ap} (expected ${expectedAp}/${expectedMax})`
    );
    assert(
      card.isSelected === (u.uid === snap.activeUnitId),
      `[${tag}] Active card highlight mismatch on uid=${u.uid}: card.isSelected=${card.isSelected}, activeUnitId=${snap.activeUnitId}`
    );
  }
  const activeU = snap.units.find((x) => x.uid === snap.activeUnitId);
  if (activeU) {
    const expectedCosts = { mg: 2, grenade: 2, rpg: 3 };
    for (const w of snap.weaponCards) {
      const reqCost = expectedCosts[w.id] ?? 2;
      const canFireReal = !activeU.acted && (activeU.ap || 0) >= reqCost - 1e-6;
      assert(
        w.shownCost === reqCost,
        `[${tag}] Weapon slot "${w.id}" shows "${w.apText}" instead of actual ${reqCost} ОД attack cost!`
      );
      assert(
        w.isNoAp === !canFireReal,
        `[${tag}] Weapon slot "${w.id}" isNoAp=${w.isNoAp} disagrees with real fire availability (ap=${activeU.ap}, acted=${activeU.acted}, need=${reqCost})`
      );
    }
  }
}

async function waitForTurn(page, targetTurn) {
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    const snap = await getFullCameraAndApSnapshot(page);
    if (snap.turn >= targetTurn && snap.activeTeam === 'player' && !snap.aiRunning) {
      await page.waitForTimeout(450);
      return getFullCameraAndApSnapshot(page);
    }
    await page.waitForTimeout(150);
  }
  throw new Error(`Timed out waiting for Turn ${targetTurn}`);
}

async function runViewport(width, height) {
  const vpTag = `${width}x${height}`;
  console.log(`\n=== Turn 2 SquadCam & AP Sync Audit @ ${vpTag} ===`);
  const page = await browser.newPage({ viewport: { width, height } });
  const pageErrors = [];
  const consoleErrors = [];
  let cdnHits = 0;

  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
    if (m.type() === 'warning' && m.text().includes('WebGL frame exception')) consoleErrors.push(m.text());
  });
  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith('http://127.0.0.1') && !u.startsWith('data:') && !u.startsWith('blob:')) cdnHits++;
  });

  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__gzLoop), { timeout: 20000 });
  await page.waitForTimeout(400);

  // Start Bakhmut urban polygon match
  await page.evaluate(() => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    const loop = window.__gzLoop;
    loop.startMatch({
      scenarioId: 'bakhmut_polygon',
      operationDifficulty: 'advantage',
      combatDifficulty: 'standard',
      difficulty: 'medium',
      weather: 'clear',
      playerFaction: 'blue',
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
    document.getElementById('ops-brief-modal')?.classList.add('hidden');
    loop.ui.updateHud(loop.state, loop.uiState);
  });
  await page.waitForTimeout(600);

  // STEP 1 (Turn 1): Enter active 3D immersion (SquadCam), leave ШТУРМ-1 at spawn (y=10) or move 1 tile,
  // move ШТУРМ-4 deep into the urban quarter (y <= 9) so SquadCam is active on ШТУРМ-4,
  // simulate ambush intercept + concussion/suppression on ШТУРМ-4 (real Turn 1 -> Turn 2 flow!).
  await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const u1 = s.units.find((u) => u.uid === 1);
    const u4 = s.units.find((u) => u.uid === 4);
    const enemy = s.units.find((u) => u.team !== 'player' && u.alive);
    // Keep ШТУРМ-1 at y=10 (real player scenario: only ШТУРМ-4 pushed deep into quarter y=6 while ШТУРМ-1 is still at staging line y=10!)
    if (u4) {
      // Select ШТУРМ-4 and advance it into quarter (x=11, y=6) -> enters SquadCam on ШТУРМ-4
      loop.selectUnitById(4, { forceCenter: true });
      u4.x = 11;
      u4.y = 6;
      u4.ap = 2;
      loop._recomputeHighlights();
      loop._syncPolygonLabyrinthCamera({ silent: true });
      // Trigger realistic Ambush Intercept + concussion/stun on ШТУРМ-4 during its Turn 1 push!
      u4.status = 'concussed';
      u4.suppressed = true;
      u4._recoverTurn = s.turn + 2; // still concussed on Turn 2!
      u4.ap = 0;
      if (enemy) {
        loop.renderer?.renderer3d?.focusSquadCamOnAttack?.(enemy.x, enemy.y, 1800);
        loop.renderer?.spawnAmbushInterceptCue?.({
          fromX: enemy.x,
          fromY: enemy.y,
          toX: u4.x,
          toY: u4.y,
          label: 'ПЕРЕХВАТ ЗАСАДЫ',
          unitId: u4.uid
        });
      }
      loop.ui.updateHud(s, loop.uiState);
    }
  });
  await page.waitForTimeout(350);

  // Click End Turn to advance Turn 1 -> Enemy Turn -> Turn 2
  await page.click('#hud6a-end-turn');
  await waitForTurn(page, 2);

  // Also test lingering ambush shotHoldMs right at Turn 2 start while in SquadCam on ШТУРМ-4
  await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const u1 = s.units.find((u) => u.uid === 1);
    const u4 = s.units.find((u) => u.uid === 4);
    const enemy = s.units.find((u) => u.team !== 'player' && u.alive);
    // Give ШТУРМ-1 4/5 AP (e.g., after 1 step / suppressed) and ШТУРМ-4 concussed (1 AP left after ambush!)
    if (u1) {
      u1.ap = 4;
    }
    if (u4 && enemy) {
      u4.ap = 1;
      loop.renderer?.renderer3d?.focusSquadCamOnAttack?.(enemy.x, enemy.y, 1500);
      loop.ui.updateHud(s, loop.uiState);
    }
  });
  await page.waitForTimeout(350);

  // STEP 2 (Turn 2 start on ШТУРМ-4 in SquadCam): capture camPos, squadCamUnitId, activeUnitId & 3D canvas screenshot
  const snapBefore = await getFullCameraAndApSnapshot(page);
  const shotBeforeBuf = await page.screenshot({ type: 'png' });
  const shotBeforeB64 = shotBeforeBuf.toString('base64');
  if (shotDir) {
    fs.mkdirSync(shotDir, { recursive: true });
    fs.writeFileSync(path.join(shotDir, `t2_before_u4_${vpTag}.png`), shotBeforeBuf);
  }
  checkDomApSync(snapBefore, `${vpTag}/T2-before-u4`);

  assert(snapBefore.activeUnitId === 4, `[${vpTag}/T2-before] Expected activeUnitId=4 on Turn 2 start, got ${snapBefore.activeUnitId}`);
  assert(
    snapBefore.r3dSquadCamActive && snapBefore.r3dSquadCamUnitId === 4 && snapBefore.uiSquadCamUnitId === 4,
    `[${vpTag}/T2-before] Expected active SquadCam on ШТУРМ-4 before click: r3dActive=${snapBefore.r3dSquadCamActive}, r3dUid=${snapBefore.r3dSquadCamUnitId}, uiUid=${snapBefore.uiSquadCamUnitId}`
  );

  // STEP 3: Click ШТУРМ-1 card in left panel!
  await page.click('#hud6a-squad-strip .hud6a-squad-card[data-uid="1"]');
  await page.waitForTimeout(550);

  const snapAfterClick1 = await getFullCameraAndApSnapshot(page);
  const shotAfterBuf = await page.screenshot({ type: 'png' });
  const shotAfterB64 = shotAfterBuf.toString('base64');
  if (shotDir) {
    fs.writeFileSync(path.join(shotDir, `t2_after_u1_${vpTag}.png`), shotAfterBuf);
  }

  const camDisp1 = Math.hypot(
    snapAfterClick1.camPos[0] - snapBefore.camPos[0],
    snapAfterClick1.camPos[1] - snapBefore.camPos[1],
    snapAfterClick1.camPos[2] - snapBefore.camPos[2]
  );
  const u1Data = snapAfterClick1.units.find((u) => u.uid === 1);
  const u4Data = snapAfterClick1.units.find((u) => u.uid === 4);
  const distCamToU1 = Math.hypot(snapAfterClick1.camPos[0] - u1Data.wx, snapAfterClick1.camPos[2] - u1Data.wz);
  const distCamToU4 = Math.hypot(snapAfterClick1.camPos[0] - u4Data.wx, snapAfterClick1.camPos[2] - u4Data.wz);
  const pxDiff1 = await computeCanvasPixelDiff(page, shotBeforeB64, shotAfterB64);

  // ASSERT 1: activeUnitId, squadCamUnitId, AND world camPos all transferred to ШТУРМ-1 (AND stayed in SquadCam!)
  assert(snapAfterClick1.activeUnitId === 1, `[${vpTag}/T2-click-u1] activeUnitId did not switch to 1 (got ${snapAfterClick1.activeUnitId})`);
  assert(
    snapAfterClick1.r3dSquadCamActive && snapAfterClick1.r3dSquadCamUnitId === 1 && snapAfterClick1.uiSquadCamUnitId === 1,
    `[${vpTag}/T2-click-u1] SquadCam did NOT transfer cleanly to ШТУРМ-1 (r3dActive=${snapAfterClick1.r3dSquadCamActive}, r3dPhase=${snapAfterClick1.r3dSquadCamPhase}, r3dUid=${snapAfterClick1.r3dSquadCamUnitId}, uiUid=${snapAfterClick1.uiSquadCamUnitId})`
  );
  assert(
    camDisp1 > 4.0 && distCamToU1 < distCamToU4,
    `[${vpTag}/T2-click-u1] camPos stayed near ШТУРМ-4 instead of moving to ШТУРМ-1 (before=${JSON.stringify(snapBefore.camPos)}, after=${JSON.stringify(snapAfterClick1.camPos)}, disp=${camDisp1.toFixed(2)}m, dU1=${distCamToU1.toFixed(2)}m, dU4=${distCamToU4.toFixed(2)}m)`
  );
  assert(
    snapAfterClick1.shotHoldMs === 0 && !snapAfterClick1.hasShotHoldTarget,
    `[${vpTag}/T2-click-u1] shotHoldMs was not cleared on squad switch (shotHoldMs=${snapAfterClick1.shotHoldMs})`
  );

  // ASSERT 2: Real 3D pixel change on canvas (camera physically left ШТУРМ-4's back)
  assert(
    pxDiff1.diffRatio > 0.08 && pxDiff1.meanAbsDiff > 5.0,
    `[${vpTag}/T2-click-u1] 3D canvas frame barely changed after clicking ШТУРМ-1: ${JSON.stringify(pxDiff1)}`
  );

  // ASSERT 3: DOM AP sync & 3 RPG firing uses active card unit (ШТУРМ-1, 4/5 AP), NEVER fails with stale AP / wrong unit!
  checkDomApSync(snapAfterClick1, `${vpTag}/T2-after-u1`);

  // Arm 3 RPG on ШТУРМ-1 (4/5 AP) and verify:
  // (a) selectedUnitId === 1 and RPG card is active & NOT marked no-ap
  // (b) attempting an attack/breach from ШТУРМ-1 uses uid=1 (4 AP) and does NOT trigger «Не хватает ОД»!
  await page.click('#hud6a-w-rpg');
  await page.waitForTimeout(180);
  const rpgSnap1 = await getFullCameraAndApSnapshot(page);
  assert(rpgSnap1.assaultWeaponMode === 'rpg', `[${vpTag}/T2-rpg-u1] Clicking #hud6a-w-rpg must arm RPG`);
  const rpgCard1 = rpgSnap1.weaponCards.find((w) => w.id === 'rpg');
  assert(rpgCard1 && !rpgCard1.isNoAp, `[${vpTag}/T2-rpg-u1] RPG card wrongly marked no-ap for ШТУРМ-1 (4/5 AP)`);

  // Verify attack preview / RPG firing on an enemy in range uses ШТУРМ-1 (uid=1, ap=4) — NOT ШТУРМ-4 (ap=1)!
  const rpgShotCheck = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const u1 = s.units.find((u) => u.uid === 1);
    const enemy = s.units.find((u) => u.team !== 'player' && u.alive);
    if (!u1 || !enemy) return { ok: false, reason: 'missing_units' };
    // Place an enemy in clear range of u1 for deterministic RPG attack check without mutating core
    const prevEx = enemy.x;
    const prevEy = enemy.y;
    const prevHp = enemy.hp;
    enemy.x = u1.x;
    enemy.y = Math.max(0, u1.y - 2);
    enemy.spotted = true;
    loop._recomputeHighlights();
    const selBefore = s.selectedUnitId;
    const apBefore = u1.ap;
    const proj = loop.renderer.projectTileToScreen(s, enemy.x, enemy.y, 0.25);
    return {
      ok: true,
      selBefore,
      apBefore,
      enemyX: enemy.x,
      enemyY: enemy.y,
      inAttackHighlights: (s.highlights?.attack || []).some((a) => a.x === enemy.x && a.y === enemy.y),
      proj,
      prevEx,
      prevEy,
      prevHp
    };
  });
  assert(
    rpgShotCheck.ok && rpgShotCheck.selBefore === 1 && rpgShotCheck.inAttackHighlights,
    `[${vpTag}/T2-rpg-u1] Active ШТУРМ-1 (4/5 AP) with RPG armed must have enemy in attack highlights: ${JSON.stringify(rpgShotCheck)}`
  );
  if (rpgShotCheck.ok && rpgShotCheck.proj?.visible) {
    const rect = await page.evaluate(() => {
      const r = window.__gzLoop.renderer.canvas.getBoundingClientRect();
      return { left: r.left, top: r.top };
    });
    await page.mouse.click(rect.left + rpgShotCheck.proj.x, rect.top + rpgShotCheck.proj.y);
    await page.waitForTimeout(550);
    const afterRpg = await getFullCameraAndApSnapshot(page);
    const toastTxt = await page.evaluate(() => (document.getElementById('click-feedback')?.textContent || '').trim());
    const u1After = afterRpg.units.find((u) => u.uid === 1);
    assert(
      !toastTxt.includes('НЕ ХВАТАЕТ ОД') && !toastTxt.includes('NOT ENOUGH AP'),
      `[${vpTag}/T2-rpg-u1] Firing 3 RPG from ШТУРМ-1 (4/5 AP) wrongly showed AP error: "${toastTxt}"`
    );
    assert(
      u1After && u1After.ap < rpgShotCheck.apBefore,
      `[${vpTag}/T2-rpg-u1] Firing 3 RPG must spend ШТУРМ-1's AP (before=${rpgShotCheck.apBefore}, after=${u1After?.ap})`
    );
    checkDomApSync(afterRpg, `${vpTag}/T2-after-rpg-shot`);
  }

  // STEP 4: Test Tab switching (1 -> 2 -> 3 -> 4 -> 1) AND explicit ШТУРМ-4 -> ШТУРМ-1 roundtrip in SquadCam!
  const tabSeq = [];
  const tabStart = (await getFullCameraAndApSnapshot(page)).activeUnitId;
  tabSeq.push(tabStart);
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(380);
    const st = await getFullCameraAndApSnapshot(page);
    tabSeq.push(st.activeUnitId);
    assert(
      st.r3dSquadCamActive && st.r3dSquadCamUnitId === st.activeUnitId && st.uiSquadCamUnitId === st.activeUnitId,
      `[${vpTag}/T2-tab-${i + 1}] SquadCam unitId mismatch after Tab: active=${st.activeUnitId}, r3d=${st.r3dSquadCamUnitId}, ui=${st.uiSquadCamUnitId}`
    );
    checkDomApSync(st, `${vpTag}/T2-tab-${i + 1}`);
  }
  assert(
    JSON.stringify(tabSeq) === JSON.stringify([1, 2, 3, 4, 1]),
    `[${vpTag}/T2-tab] Expected deterministic Tab cycle [1,2,3,4,1], got ${JSON.stringify(tabSeq)}`
  );

  // Explicit ШТУРМ-4 -> ШТУРМ-1 roundtrip in SquadCam with camPos & pixel check
  await page.click('#hud6a-squad-strip .hud6a-squad-card[data-uid="4"]');
  await page.waitForTimeout(480);
  const snapBack4 = await getFullCameraAndApSnapshot(page);
  const bufBack4 = (await page.screenshot({ type: 'png' })).toString('base64');
  await page.click('#hud6a-squad-strip .hud6a-squad-card[data-uid="1"]');
  await page.waitForTimeout(480);
  const snapBack1 = await getFullCameraAndApSnapshot(page);
  const bufBack1 = (await page.screenshot({ type: 'png' })).toString('base64');
  const disp4to1 = Math.hypot(
    snapBack1.camPos[0] - snapBack4.camPos[0],
    snapBack1.camPos[1] - snapBack4.camPos[1],
    snapBack1.camPos[2] - snapBack4.camPos[2]
  );
  const pxDiff4to1 = await computeCanvasPixelDiff(page, bufBack4, bufBack1);
  assert(
    snapBack1.activeUnitId === 1 && snapBack1.r3dSquadCamUnitId === 1 && snapBack1.uiSquadCamUnitId === 1 && disp4to1 > 4.0 && pxDiff4to1.diffRatio > 0.08,
    `[${vpTag}/T2-4to1] Roundtrip ШТУРМ-4 -> ШТУРМ-1 failed: active=${snapBack1.activeUnitId}, r3d=${snapBack1.r3dSquadCamUnitId}, disp=${disp4to1.toFixed(2)}m, pxDiff=${JSON.stringify(pxDiff4to1)}`
  );

  // STEP 5: End Turn 2 while explicitly focused on ШТУРМ-1 -> Turn 3 MUST keep focus on ШТУРМ-1, NEVER snap back to ШТУРМ-4!
  await page.click('#hud6a-end-turn');
  const snapT3 = await waitForTurn(page, 3);
  assert(
    snapT3.activeUnitId === 1 && snapT3.r3dSquadCamUnitId === 1 && snapT3.uiSquadCamUnitId === 1,
    `[${vpTag}/T3-start] New turn snapped focus away from explicitly selected ШТУРМ-1: active=${snapT3.activeUnitId}, r3d=${snapT3.r3dSquadCamUnitId}, ui=${snapT3.uiSquadCamUnitId}`
  );
  checkDomApSync(snapT3, `${vpTag}/T3-start`);

  // Also test fractional/concussed/stunned AP sync immediately after stun & recovery
  await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const u2 = s.units.find((u) => u.uid === 2);
    const u3 = s.units.find((u) => u.uid === 3);
    if (u2) {
      u2.ap = 1.5; // fractional AP: floor=1, must NOT round up to 2!
      u2.status = 'suppressed';
      u2.suppressed = true;
    }
    if (u3) {
      u3.ap = 3;
      u3.status = 'concussed';
      u3.suppressed = true;
    }
    loop.selectUnitById(2, { forceCenter: true });
    loop.ui.updateHud(s, loop.uiState);
  });
  await page.waitForTimeout(200);
  const snapStun = await getFullCameraAndApSnapshot(page);
  checkDomApSync(snapStun, `${vpTag}/T3-stun-fractional-ap`);

  assert(pageErrors.length === 0, `[${vpTag}] pageErrors: ${pageErrors.join(' | ')}`);
  assert(consoleErrors.length === 0, `[${vpTag}] consoleErrors: ${consoleErrors.join(' | ')}`);
  assert(cdnHits === 0, `[${vpTag}] cdnHits=${cdnHits} (must be 0)`);

  report.viewports[vpTag] = {
    before: { activeUnitId: snapBefore.activeUnitId, r3dSquadCamUnitId: snapBefore.r3dSquadCamUnitId, uiSquadCamUnitId: snapBefore.uiSquadCamUnitId, camPos: snapBefore.camPos },
    afterClick1: { activeUnitId: snapAfterClick1.activeUnitId, r3dSquadCamUnitId: snapAfterClick1.r3dSquadCamUnitId, uiSquadCamUnitId: snapAfterClick1.uiSquadCamUnitId, camPos: snapAfterClick1.camPos },
    camDisp1: +camDisp1.toFixed(2),
    pxDiff1,
    disp4to1: +disp4to1.toFixed(2),
    pxDiff4to1,
    tabSeq,
    t3Start: { activeUnitId: snapT3.activeUnitId, r3dSquadCamUnitId: snapT3.r3dSquadCamUnitId, uiSquadCamUnitId: snapT3.uiSquadCamUnitId },
    stunCards: snapStun.domCards.map((c) => ({ uid: c.uid, apText: c.apText, stateAp: snapStun.units.find((u) => u.uid === c.uid)?.ap })),
    pageErrors: pageErrors.length,
    consoleErrors: consoleErrors.length,
    cdnHits
  };

  await page.close();
}

try {
  await runViewport(1920, 1080);
  await runViewport(1280, 720);
} finally {
  await browser.close();
  server.close();
}

console.log('\n[SUMMARY]', JSON.stringify(report, null, 2));
if (failures.length > 0) {
  console.error(`\n[RED/FAIL] ${failures.length} failure(s):\n - ${failures.join('\n - ')}`);
  process.exit(1);
}
console.log('\n[PASS] Turn 2 SquadCam focus transfer, pixel frame diff, and DOM AP sync verified across 1920x1080 and 1280x720!');
