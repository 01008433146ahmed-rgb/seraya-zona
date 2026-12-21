import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire('C:/Project/seraya-zona/package.json');
const { chromium } = require('playwright');

const distRoot = path.resolve('dist');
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

try {
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__gzLoop), { timeout: 20000 });

  const report = await page.evaluate(async () => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    localStorage.removeItem('gz_immersion_cam_v1');
    const loop = window.__gzLoop;
    const { UnitManager } = await import('./src/core/units.js');

    loop.ui.renderTitleScreen();
    loop.setImmersionCamMode(false, { immediate: true });
    document.getElementById('menu-route-bakhmut')?.click();

    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const pump = (n = 16, dt = 32) => {
      for (let i = 0; i < n; i++) {
        r._lastFrameMs = performance.now() - dt;
        r.render(s, loop.uiState);
      }
    };

    const countVisibleBanners = () => {
      const ids = ['click-feedback-toast', 'praise-toast', 'radio-comms-banner', 'hq-radio-dispatch'];
      let vis = 0;
      for (const id of ids) {
        const el = document.getElementById(id);
        if (!el || el.classList.contains('hidden')) continue;
        const cs = getComputedStyle(el);
        if (cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.05) vis++;
      }
      return vis;
    };

    const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    // Place ass on clear street tile (6,7), clear LOS north to (6,4)
    ass.x = 6;
    ass.y = 7;
    ass.ap = 6;
    ass.acted = false;
    ass.ammo = 6;
    for (let gy = 3; gy <= 8; gy++) {
      if (s.grid?.[gy]?.[6]) s.grid[gy][6] = { ...s.grid[gy][6], type: 'road' };
      if (s.fog?.player?.[gy]) s.fog.player[gy][6] = 0;
    }

    // Place an adjacent enemy fpv_fiber briefly to verify default active slot is STILL MG (NOT knife!)
    const adjFpv = UnitManager.createUnit(s, 'fpv_fiber', 'enemy', 7, 7);
    s.units.push(adjFpv);
    if (s.fog?.player?.[7]) s.fog.player[7][7] = 0;
    adjFpv.spotted = true;

    loop.selectUnitById(ass.uid, { noCamera: true, silent: true });
    loop.enterSquadCam(ass.uid, { silent: true, noDiveSfx: true });
    if (r3d._squadCam) {
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 450;
    }
    pump(20, 32);
    loop._recomputeHighlights();
    loop.ui.updateHud(s, loop.uiState);

    // ── CHECK 1: Default slot is MG (not knife), multi-layer inline SVGs & ammo counters across ALL unit classes ──
    const defaultActiveIsMg = Boolean(
      loop.uiState.assaultWeaponMode === 'mg' &&
      document.getElementById('btn-ass-weapon-mg')?.classList.contains('is-active') &&
      !document.getElementById('btn-ass-weapon-knife')?.classList.contains('is-active')
    );
    const assSlotsWithKnife = Array.from(document.querySelectorAll('#assault-weapon-dock .ass-pubg-slot')).map((b) => {
      const svg = b.querySelector('svg');
      const rc = b.getBoundingClientRect();
      return {
        id: b.id,
        w: Math.round(rc.width),
        h: Math.round(rc.height),
        hasSvg: Boolean(svg),
        svgShapes: svg ? svg.querySelectorAll('path,rect,circle,ellipse,line,polygon').length : 0,
        ammo: b.querySelector('.ass-pubg-ammo')?.textContent?.trim() || ''
      };
    });

    // Remove temporary adjFpv for swap & incompatible-target tests
    adjFpv.alive = false;
    loop._recomputeHighlights();
    loop.ui.updateHud(s, loop.uiState);

    // Inspect inline multi-layer SVGs on Tank (with smoke), APC, MANPADS (aid), FPV & FPV_FIBER
    const classSvgAudit = {};
    for (const tid of ['tnk', 'apc', 'aid', 'fpv', 'fpv_fiber']) {
      let cu = s.units.find((x) => x && x.alive && x.team === 'player' && x.typeId === tid);
      if (!cu) {
        cu = UnitManager.createUnit(s, tid, 'player', 6, 8);
        s.units.push(cu);
      }
      cu.x = 6; cu.y = 8; cu.ap = 5; cu.acted = false;
      loop.selectUnitById(cu.uid, { noCamera: true, silent: true });
      loop.uiState.squadCamUnitId = cu.uid;
      loop.ui.updateHud(s, loop.uiState);
      const btns = Array.from(document.querySelectorAll('#assault-weapon-dock .ass-pubg-slot'));
      classSvgAudit[tid] = {
        slotCount: btns.length,
        allHaveMultiLayerSvg: btns.every((b) => (b.querySelectorAll('svg path, svg rect, svg circle, svg ellipse, svg line').length) >= 3),
        allSquare74: btns.every((b) => {
          const rc = b.getBoundingClientRect();
          return Math.round(rc.width) === 74 && Math.round(rc.height) === 74;
        })
      };
      cu.alive = false;
    }

    // Restore Assault squad and settle camera completely before measuring weapon-swap anchor invariance
    loop.selectUnitById(ass.uid, { noCamera: true, silent: true });
    loop.enterSquadCam(ass.uid, { silent: true, noDiveSfx: true });
    if (r3d._squadCam) {
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 450;
    }
    pump(48, 40);
    loop.ui.updateHud(s, loop.uiState);

    // ── CHECK 2: Weapon-swap 3D animation (~220ms), procedural swap audio, blur(), 0 anchorDrift & 0 hoverEyeDrift ──
    const baseAnchor = (r3d.getSquadCamTelemetry().anchorEye || [0, 0, 0]).slice();
    const animBefore = r3d.getSquadCamTelemetry().weaponSwapAnimCount || 0;
    const audBefore = loop.getSquadCamAudioState().weaponSwapAudioCount || 0;

    // Click slot 2 (grenade) -> verify blur(), active anim, sound kind = grenade
    const grBtn = document.getElementById('btn-ass-weapon-grenade');
    grBtn.click();
    const blurAfterClick = document.activeElement !== grBtn;
    const telAfterGrClick = r3d.getSquadCamTelemetry();
    const audAfterGrClick = loop.getSquadCamAudioState();
    pump(4, 24);
    const swapActiveMid = r3d.getSquadCamTelemetry().weaponSwapActive;
    pump(12, 32);
    const swapSettledAfter220ms = !r3d.getSquadCamTelemetry().weaponSwapActive;

    // Hotkey 3 (RPG) & Hotkey 1 (MG)
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit3', key: '3', bubbles: true, cancelable: true }));
    const audAfterRpgKey = loop.getSquadCamAudioState();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit1', key: '1', bubbles: true, cancelable: true }));
    const audAfterMgKey = loop.getSquadCamAudioState();
    pump(10, 32);

    const anchorAfterSwaps = r3d.getSquadCamTelemetry().anchorEye || [0, 0, 0];
    const swapAnchorDrift = +Math.hypot(
      anchorAfterSwaps[0] - baseAnchor[0],
      anchorAfterSwaps[1] - baseAnchor[1],
      anchorAfterSwaps[2] - baseAnchor[2]
    ).toFixed(6);

    // Verify mute strictly blocks weapon-swap SFX
    loop.toggleMute();
    const muteBefore = loop.getSquadCamAudioState().weaponSwapBlockedByMuteCount || 0;
    const audCntWhileMutedBefore = loop.getSquadCamAudioState().weaponSwapAudioCount || 0;
    document.getElementById('btn-ass-weapon-rpg')?.click();
    const audWhileMuted = loop.getSquadCamAudioState();
    const swapAudioBlockedByMute =
      audWhileMuted.weaponSwapBlockedByMuteCount > muteBefore &&
      audWhileMuted.weaponSwapAudioCount === audCntWhileMutedBefore;
    loop.toggleMute();
    document.getElementById('btn-ass-weapon-mg')?.click();
    pump(6, 32);

    // ── CHECK 3: Incompatible-target hints + 1.5s recommended slot highlight (<= 1 banner, RU/EN 100%, selection intact) ──
    const farInf = UnitManager.createUnit(s, 'inf', 'enemy', 6, 4); // distance 3 tiles (in MG/RPG range, out of Grenade range!)
    farInf.spotted = true;
    s.units.push(farInf);
    if (s.fog?.player?.[4]) s.fog.player[4][6] = 0;

    // 3a. Knife hotkey [4] with NO adjacent FPV -> hint + MG recommended + selection intact
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit4', key: '4', bubbles: true, cancelable: true }));
    const knifeHint = {
      banners: countVisibleBanners(),
      title: document.getElementById('cft-title')?.textContent?.trim() || '',
      advice: document.getElementById('cft-advice')?.textContent?.trim() || '',
      recMg: Boolean(document.getElementById('btn-ass-weapon-mg')?.classList.contains('is-recommended')),
      selIntact: s.selectedUnitId === ass.uid,
      swapKindKnife: loop.getSquadCamAudioState().lastWeaponSwapKind === 'knife'
    };

    // 3b. Grenade active clicking enemy at 3 tiles -> out-of-range hint + MG recommended + selection intact
    document.getElementById('btn-ass-weapon-grenade')?.click();
    loop._recomputeHighlights();
    const apBeforeGrFail = ass.ap;
    loop._handleMapClick(6, 4);
    const grenadeOorHint = {
      banners: countVisibleBanners(),
      title: document.getElementById('cft-title')?.textContent?.trim() || '',
      advice: document.getElementById('cft-advice')?.textContent?.trim() || '',
      recMg: Boolean(document.getElementById('btn-ass-weapon-mg')?.classList.contains('is-recommended')),
      selIntact: s.selectedUnitId === ass.uid,
      apUnspent: ass.ap === apBeforeGrFail
    };

    // 3c. MG active clicking heavy tank at 2 tiles -> armor hint + RPG recommended (RU & EN checked!)
    farInf.alive = false;
    const nearTnk = UnitManager.createUnit(s, 'tnk', 'enemy', 6, 5);
    nearTnk.hp = 400;
    nearTnk.maxHp = 400;
    nearTnk.spotted = true;
    s.units.push(nearTnk);
    if (s.fog?.player?.[5]) s.fog.player[5][6] = 0;
    ass.ap = 6; ass.acted = false; ass.attacked = false; ass.ammo = 6;
    document.getElementById('btn-ass-weapon-mg')?.click();
    loop._recomputeHighlights();
    loop._handleMapClick(6, 5);
    const mgArmorHintRu = {
      banners: countVisibleBanners(),
      title: document.getElementById('cft-title')?.textContent?.trim() || '',
      advice: document.getElementById('cft-advice')?.textContent?.trim() || '',
      recRpg: Boolean(document.getElementById('btn-ass-weapon-rpg')?.classList.contains('is-recommended')),
      selIntact: s.selectedUnitId === ass.uid
    };

    // Switch to EN and repeat MG vs heavy armor to confirm 100% EN hint localization
    pump(28, 40);
    ass.ap = 6; ass.acted = false; ass.attacked = false; ass.ammo = 6;
    nearTnk.hp = 400; nearTnk.alive = true;
    s.lang = 'en'; loop.ui.lang = 'en';
    loop._recomputeHighlights();
    loop.ui.updateHud(s, loop.uiState);
    loop._handleMapClick(6, 5);
    const mgArmorHintEn = {
      banners: countVisibleBanners(),
      title: document.getElementById('cft-title')?.textContent?.trim() || '',
      advice: document.getElementById('cft-advice')?.textContent?.trim() || '',
      recRpg: Boolean(document.getElementById('btn-ass-weapon-rpg')?.classList.contains('is-recommended'))
    };
    pump(28, 40);
    s.lang = 'ru'; loop.ui.lang = 'ru';
    ass.ap = 6; ass.acted = false; ass.attacked = false;
    nearTnk.hp = 400; nearTnk.alive = true;

    // 3d. Zero ammo state -> dimmed .is-empty-ammo & .ass-pubg-ammo.is-zero + no-ammo hint
    ass.ammo = 0;
    loop._recomputeHighlights();
    loop.ui.updateHud(s, loop.uiState);
    const emptyAmmoUi = {
      hasEmptyCls: Boolean(document.getElementById('btn-ass-weapon-mg')?.classList.contains('is-empty-ammo')),
      hasZeroBadge: Boolean(document.getElementById('btn-ass-weapon-mg')?.querySelector('.ass-pubg-ammo.is-zero'))
    };
    loop._handleMapClick(6, 5);
    const zeroAmmoHint = {
      banners: countVisibleBanners(),
      title: document.getElementById('cft-title')?.textContent?.trim() || '',
      selIntact: s.selectedUnitId === ass.uid
    };
    ass.ammo = 6;
    loop._cancelAutoCycleTimer?.();
    if (r3d._squadCam) {
      r3d._squadCam.shotHoldMs = 0;
      r3d._squadCam.hasShotHoldTarget = false;
    }
    pump(32, 40);
    loop.ui.updateHud(s, loop.uiState);

    return {
      defaultActiveIsMg,
      assSlotsWithKnife,
      classSvgAudit,
      blurAfterClick,
      animCountDelta: (r3d.getSquadCamTelemetry().weaponSwapAnimCount || 0) - animBefore,
      audCountDelta: (loop.getSquadCamAudioState().weaponSwapAudioCount || 0) - audBefore,
      swapActiveMid,
      swapSettledAfter220ms,
      swapKinds: {
        gr: audAfterGrClick.lastWeaponSwapKind,
        rpg: audAfterRpgKey.lastWeaponSwapKind,
        mg: audAfterMgKey.lastWeaponSwapKind
      },
      swapAnchorDrift,
      swapAudioBlockedByMute,
      knifeHint,
      grenadeOorHint,
      mgArmorHintRu,
      mgArmorHintEn,
      emptyAmmoUi,
      zeroAmmoHint
    };
  });

  // ── CHECK 4: Static mouse hover sweep -> hoverEyeDrift === 0 ──
  const sweepBase = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.getSquadCamTelemetry().eye.slice());
  let maxHoverEyeDrift = 0;
  for (const [mx, my] of [[300, 260], [640, 340], [900, 420], [500, 480], [720, 280]]) {
    await page.mouse.move(mx, my);
    await page.waitForTimeout(24);
    const dr = await page.evaluate((b) => {
      const e = window.__gzLoop.renderer.renderer3d.getSquadCamTelemetry().eye;
      return Math.hypot(e[0] - b[0], e[1] - b[1], e[2] - b[2]);
    }, sweepBase);
    if (dr > maxHoverEyeDrift) maxHoverEyeDrift = dr;
  }

  // ── CHECK 5: Zero HUD overlaps on 1280×720, 1440×900, 1920×1080 in RU & EN ──
  const layoutChecks = [];
  for (const vp of [{ width: 1280, height: 720 }, { width: 1440, height: 900 }, { width: 1920, height: 1080 }]) {
    await page.setViewportSize(vp);
    await page.waitForTimeout(60);
    const res = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const rectsOverlap = (a, b) => {
        if (!a || !b || a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return false;
        return !(a.right <= b.left + 1 || a.left >= b.right - 1 || a.bottom <= b.top + 1 || a.top >= b.bottom - 1);
      };
      const checkLang = (lang) => {
        s.lang = lang; loop.ui.lang = lang;
        loop.ui.updateHud(s, loop.uiState);
        const dock = document.getElementById('assault-weapon-dock');
        const tl = document.getElementById('squad-corner-tl');
        const bl = document.getElementById('squad-corner-bl');
        const mc = document.getElementById('map-corner-cam');
        const hq = document.getElementById('hq-strip');
        const sb = document.getElementById('sidebar');
        const dr = dock?.getBoundingClientRect();
        const tlr = tl?.getBoundingClientRect();
        const blr = bl?.getBoundingClientRect();
        const mcr = mc?.getBoundingClientRect();
        const corners = [
          ['squad-corner-tl', tlr],
          ['squad-corner-bl', blr],
          ['assault-weapon-dock', dr],
          ['map-corner-cam', mcr]
        ];
        const obstacles = ['top-bar', 'bottom-bar', 'center-ability-bar', 'selected-unit-card', 'minimap', 'hq-bar', 'side-panel'];
        const overlaps = [];
        for (let i = 0; i < corners.length; i++) {
          for (let j = i + 1; j < corners.length; j++) {
            if (rectsOverlap(corners[i][1], corners[j][1])) overlaps.push(`${corners[i][0]}:${corners[j][0]}`);
          }
        }
        for (const oid of obstacles) {
          const el = document.getElementById(oid);
          if (!el || el.classList.contains('hidden')) continue;
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
          const er = el.getBoundingClientRect();
          for (const [cid, cr] of corners) {
            if (rectsOverlap(cr, er)) overlaps.push(`${cid}:${oid}`);
          }
        }
        const isOut = (r) => !r || r.top < 0 || r.left < 0 || r.right > window.innerWidth + 1 || r.bottom > window.innerHeight + 1;
        const clipped = isOut(dr) || isOut(tlr) || isOut(blr);
        const sidebarsHidden = (!hq || getComputedStyle(hq).display === 'none') && (!sb || getComputedStyle(sb).display === 'none');
        return { lang, overlaps, clipped, sidebarsHidden, dockH: dr ? Math.round(dr.height) : 0 };
      };
      return { ru: checkLang('ru'), en: checkLang('en') };
    });
    layoutChecks.push({ vp, ...res });
  }

  const checks = {
    defaultActiveIsMg: report.defaultActiveIsMg === true,
    allAssSlotsMultiLayerSvgAnd74:
      report.assSlotsWithKnife.length === 4 &&
      report.assSlotsWithKnife.every((sl) => sl.w === 74 && sl.h === 74 && sl.hasSvg && sl.svgShapes >= 4 && sl.ammo.length > 0),
    allClassesMultiLayerSvgAnd74: Object.values(report.classSvgAudit).every((c) => c.slotCount >= 3 && c.allHaveMultiLayerSvg && c.allSquare74),
    blurAfterClick: report.blurAfterClick === true,
    weaponSwapAnimTriggered: report.animCountDelta >= 3 && report.swapActiveMid === true && report.swapSettledAfter220ms === true,
    weaponSwapAudioDistinctKinds:
      report.audCountDelta >= 3 &&
      report.swapKinds.gr === 'grenade' &&
      report.swapKinds.rpg === 'rpg' &&
      report.swapKinds.mg === 'mg' &&
      report.knifeHint.swapKindKnife === true,
    weaponSwapAudioBlockedByMute: report.swapAudioBlockedByMute === true,
    swapAnchorDriftZero: report.swapAnchorDrift < 1e-5,
    hoverEyeDriftZero: maxHoverEyeDrift < 1e-5,
    knifeIncompatibleHintOk:
      report.knifeHint.banners === 1 &&
      report.knifeHint.title.length > 4 &&
      !report.knifeHint.title.includes('weapon_hint.') &&
      report.knifeHint.recMg === true &&
      report.knifeHint.selIntact === true,
    grenadeOorHintOk:
      report.grenadeOorHint.banners === 1 &&
      report.grenadeOorHint.title.length > 4 &&
      report.grenadeOorHint.recMg === true &&
      report.grenadeOorHint.selIntact === true &&
      report.grenadeOorHint.apUnspent === true,
    mgArmorHintRuEnOk:
      report.mgArmorHintRu.banners === 1 &&
      report.mgArmorHintRu.recRpg === true &&
      report.mgArmorHintRu.selIntact === true &&
      report.mgArmorHintEn.banners === 1 &&
      report.mgArmorHintEn.recRpg === true &&
      report.mgArmorHintEn.title !== report.mgArmorHintRu.title &&
      !report.mgArmorHintEn.title.includes('weapon_hint.'),
    zeroAmmoDimAndHintOk:
      report.emptyAmmoUi.hasEmptyCls === true &&
      report.emptyAmmoUi.hasZeroBadge === true &&
      report.zeroAmmoHint.banners === 1 &&
      report.zeroAmmoHint.selIntact === true,
    zeroHudOverlapsAllViewports: layoutChecks.every((lc) =>
      lc.ru.overlaps.length === 0 && !lc.ru.clipped && lc.ru.sidebarsHidden &&
      lc.en.overlaps.length === 0 && !lc.en.clipped && lc.en.sidebarsHidden
    ),
    cdnHitsZero: cdnHits === 0,
    zeroErrors: pageErrors.length === 0 && consoleErrors.length === 0
  };

  const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
  console.log(JSON.stringify({
    ...report,
    maxHoverEyeDrift: +maxHoverEyeDrift.toFixed(6),
    layoutChecks,
    cdnHits,
    pageErrors,
    consoleErrors,
    failed
  }, null, 2));

  if (failed.length > 0) {
    console.error('WEAPON_BAR_UX_FAIL:', failed.join(', '));
    process.exitCode = 1;
  } else {
    console.log('WEAPON_BAR_UX_PASS');
  }
} finally {
  await browser.close();
  server.close();
}
