import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
function getArg(name, def) {
  const idx = args.indexOf(name);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : def;
}
function hasFlag(name) {
  return args.includes(name);
}

const TARGET_URL = getArg('--url', 'http://127.0.0.1:8765/');
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_223w_local_verify'));
const EXPECT_CACHE_BUST = getArg('--expect-v', '');
const CAPTURE_LIVE_SHOTS = hasFlag('--capture-live-shots');
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function measureFrameStats(page, frames = 75) {
  return page.evaluate((count) => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    const step = (now) => {
      dts.push(now - last);
      last = now;
      if (dts.length >= count) {
        const sorted = dts.slice(6).sort((a, b) => a - b);
        const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] || 0;
        const avg = sorted.reduce((a, b) => a + b, 0) / Math.max(1, sorted.length);
        resolve({ p95FrameMs: +p95.toFixed(2), avgFrameMs: +avg.toFixed(2) });
      } else {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  }), frames);
}

async function measureHudOverlaps(page) {
  return page.evaluate(() => {
    const sels = [
      '#hud6a-top-bar', '#hud6a-cam-dock', '#hud6a-minimap',
      '#hud6a-bottom-left', '#hud6a-bottom-actions', '#hud6a-squad-strip', '#hud6a-end-turn'
    ];
    const rects = [];
    for (const s of sels) {
      const el = document.querySelector(s);
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      rects.push({ s, l: r.left, t: r.top, r: r.right, b: r.bottom });
    }
    let overlaps = 0;
    const pairs = [];
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        const ox = Math.min(a.r, b.r) - Math.max(a.l, b.l);
        const oy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
        if (ox > 2 && oy > 2) {
          overlaps++;
          pairs.push(`${a.s} x ${b.s}`);
        }
      }
    }
    return { overlaps, pairs };
  });
}

async function selectRosterUnit(page, uid) {
  const loc = page.locator(`#hud6a-squad-strip .hud6a-sq-tile[data-uid="${uid}"]`).first();
  await loc.click();
  await sleep(650);
}

/**
 * Installs a lightweight WebGL framebuffer 5-patch luma sampler directly after r3d.render
 * and records every rAF frame (0..totalFrames) around a real mouse click on #hud6a-cam-mode-btn.
 */
async function recordTransitionViaRealClick(page, label, totalFrames = 48) {
  const btnBox = await page.locator('#hud6a-cam-mode-btn').boundingBox();
  if (!btnBox) throw new Error(`#hud6a-cam-mode-btn not visible for ${label}`);

  await page.evaluate((maxFrames) => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const gl = r3d.gl;
    let fullBuf = null;
    let fullW = 0;
    let fullH = 0;
    const sampleGlLuma = (highRes = false) => {
      if (!gl || gl.isContextLost?.()) return 0;
      const w = gl.drawingBufferWidth || 1280;
      const h = gl.drawingBufferHeight || 720;
      if (highRes) {
        const rw = Math.max(64, Math.floor(w * 0.70));
        const rh = Math.max(36, Math.floor(h * 0.70));
        const rx = Math.floor((w - rw) * 0.5);
        const ry = Math.floor((h - rh) * 0.5);
        if (!fullBuf || fullW !== rw || fullH !== rh) {
          fullW = rw;
          fullH = rh;
          fullBuf = new Uint8Array(rw * rh * 4);
        }
        gl.readPixels(rx, ry, rw, rh, gl.RGBA, gl.UNSIGNED_BYTE, fullBuf);
        let sum = 0;
        let cnt = 0;
        for (let i = 0; i < fullBuf.length; i += 64) {
          sum += 0.2126 * fullBuf[i] + 0.7152 * fullBuf[i + 1] + 0.0722 * fullBuf[i + 2];
          cnt++;
        }
        return +(sum / Math.max(1, cnt)).toFixed(3);
      }
      return 0;
    };
    const cleanupDs = () => { fullBuf = null; };

    const rec = {
      active: true,
      clickTs: 0,
      frames: [],
      done: false,
      ringRadii: [],
      droppedBlueTarpFrames: 0
    };
    window.__gz223wRec = rec;

    const origRender = r3d.render.bind(r3d);
    r3d.__origRender223w = origRender;
    let prevTs = 0;
    let postClickCount = 0;
    let capturedBaseline = false;

    r3d.render = function (...rArgs) {
      const tStart = performance.now();
      const frameDtMs = prevTs > 0 ? (tStart - prevTs) : 16.67;
      prevTs = tStart;
      const res = origRender(...rArgs);
      const tEnd = performance.now();
      const now = tStart;

      if (rec.active) {
        const ct = r3d._camModeTrans || {};
        const ep = r3d.camera?.eyePos || [0, 0, 0];
        const eye = [
          Number.isFinite(ct.lastEyeX) ? ct.lastEyeX : ep[0],
          Number.isFinite(ct.lastEyeY) ? ct.lastEyeY : ep[1],
          Number.isFinite(ct.lastEyeZ) ? ct.lastEyeZ : ep[2]
        ];
        const look = [
          Number.isFinite(ct.lastLookX) ? ct.lastLookX : (r3d.camera?.targetX || 0),
          Number.isFinite(ct.lastLookY) ? ct.lastLookY : (r3d.camera?.targetY || 0),
          Number.isFinite(ct.lastLookZ) ? ct.lastLookZ : (r3d.camera?.targetZ || 0)
        ];
        const needLuma = (rec.clickTs === 0 && !capturedBaseline) || (rec.clickTs > 0 && postClickCount === 0);
        const luma = needLuma ? sampleGlLuma(true) : (rec.frames[0]?.meanLuma ?? 0);
        const ringMeta = r3d._lastSelRing3DMeta;
        if (r3d._lastSelRing3DDrawn && ringMeta && Number.isFinite(ringMeta.outerR) && ringMeta.outerR > 0) {
          rec.ringRadii.push(ringMeta.outerR);
        }
        const hqDiag = r3d.getHqBunkerDimensionsDiagnostics?.(loop.state);
        if (hqDiag && (hqDiag.hqDrawCallSkippedFramesCount || 0) > 0) {
          rec.droppedBlueTarpFrames++;
        }

        if (rec.clickTs === 0) {
          // Continuously overwrite frame 0 baseline until click occurs
          rec.frames[0] = {
            idx: 0,
            ts: now,
            elapsedMs: 0,
            frameDtMs: +frameDtMs.toFixed(2),
            renderCpuMs: +(tEnd - tStart).toFixed(2),
            eye,
            look,
            squadBlend: +(r3d.getSquadBlend?.() ?? 0).toFixed(5),
            transitioning: Boolean(r3d.isCameraModeTransitioning?.()),
            meanLuma: luma,
            dbg: {
              dimF: +(r3d._squadCamDimFactor || 0).toFixed(4),
              canyon: +(r3d._canyonFactor || 0).toFixed(4),
              shFlash: +(r3d._shFlashPulse || 0).toFixed(4),
              rear: +(r3d._rearZoneDimInfo?.strength || 0).toFixed(4),
              fl: Boolean(r3d._flashlightActive),
              occl: Boolean(r3d._squadCamOcclActive),
              cutMode: r3d._lastEffectiveCutawayMode || ''
            }
          };
          capturedBaseline = true;
        } else if (capturedBaseline) {
          postClickCount++;
          rec.frames.push({
            idx: postClickCount,
            ts: now,
            elapsedMs: +(now - rec.clickTs).toFixed(2),
            frameDtMs: +frameDtMs.toFixed(2),
            renderCpuMs: +(tEnd - tStart).toFixed(2),
            eye,
            look,
            squadBlend: +(r3d.getSquadBlend?.() ?? 0).toFixed(5),
            transitioning: Boolean(r3d.isCameraModeTransitioning?.()),
            meanLuma: luma,
            dbg: {
              dimF: +(r3d._squadCamDimFactor || 0).toFixed(4),
              canyon: +(r3d._canyonFactor || 0).toFixed(4),
              shFlash: +(r3d._shFlashPulse || 0).toFixed(4),
              rear: +(r3d._rearZoneDimInfo?.strength || 0).toFixed(4),
              fl: Boolean(r3d._flashlightActive),
              occl: Boolean(r3d._squadCamOcclActive),
              cutMode: r3d._lastEffectiveCutawayMode || ''
            }
          });
          if (postClickCount >= maxFrames) {
            rec.active = false;
            rec.done = true;
            r3d.render = origRender;
            delete r3d.__origRender223w;
            cleanupDs();
          }
        }
      }
      return res;
    };
  }, totalFrames);

  // Wait 2 frames for clean baseline frame 0
  await sleep(60);

  // Hook exact click event on #hud6a-cam-mode-btn so clickTs is stamped synchronously right after the click handler fires
  await page.evaluate(() => {
    const btn = document.getElementById('hud6a-cam-mode-btn');
    if (btn && window.__gz223wRec) {
      const onClick = () => {
        if (window.__gz223wRec && window.__gz223wRec.clickTs === 0) {
          window.__gz223wRec.clickTs = performance.now();
        }
        btn.removeEventListener('click', onClick, false);
      };
      btn.addEventListener('click', onClick, false);
    }
  });
  await page.mouse.click(btnBox.x + btnBox.width * 0.5, btnBox.y + btnBox.height * 0.5);

  await page.waitForFunction(() => Boolean(window.__gz223wRec && window.__gz223wRec.done), null, { timeout: 10000 });
  const raw = await page.evaluate(() => {
    const r = window.__gz223wRec;
    delete window.__gz223wRec;
    return r;
  });

  // Analyze kinematics
  const frames = raw.frames || [];
  const f0 = frames[0];
  const f1 = frames[1];
  const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const pitchOf = (eye, look) => {
    const h = Math.max(1e-4, Math.hypot(look[0] - eye[0], look[2] - eye[2]));
    return Math.atan2(eye[1] - look[1], h);
  };

  const steps = [];
  let peakStep = 0;
  let peakStepIdx = -1;
  let peakSpeed = 0;
  let peakSpeedIdx = -1;
  let settleIdx = frames.length - 1;
  let settleMs = 0;

  for (let i = 1; i < frames.length; i++) {
    const prev = frames[i - 1];
    const cur = frames[i];
    const dEye = dist3(cur.eye, prev.eye);
    const dt = Math.max(1, cur.ts - prev.ts);
    const speed = dEye / (dt * 0.001);
    const pPrev = pitchOf(prev.eye, prev.look);
    const pCur = pitchOf(cur.eye, cur.look);
    const dPitch = pCur - pPrev;
    steps.push({
      idx: i,
      elapsedMs: cur.elapsedMs,
      frameDtMs: cur.frameDtMs,
      dEye,
      speed,
      dPitch,
      squadBlend: cur.squadBlend,
      transitioning: cur.transitioning,
      meanLuma: cur.meanLuma
    });
    if (dEye > peakStep) {
      peakStep = dEye;
      peakStepIdx = i;
    }
    if (speed > peakSpeed) {
      peakSpeed = speed;
      peakSpeedIdx = i;
    }
  }

  // Find exact settle frame: first frame where transitioning === false AND dEye === 0 thereafter
  let lastMovingIdx = 0;
  for (let i = 0; i < steps.length; i++) {
    if (steps[i].dEye > 0.0001) lastMovingIdx = i + 1;
  }
  settleIdx = Math.min(frames.length - 1, lastMovingIdx);
  settleMs = frames[settleIdx]?.elapsedMs ?? 0;

  // Check peak rawT location
  const peakElapsedMs = frames[peakSpeedIdx]?.elapsedMs ?? 0;
  const peakRawT = settleMs > 0 ? +(peakElapsedMs / Math.max(300, settleMs)).toFixed(3) : 0;

  // Check velocity unimodality (speed rises to peakSpeedIdx, then falls to settleIdx)
  // Ignore tiny < 5% frame-timing jitter
  let velocitySignFlipsCount = 0;
  for (let i = 1; i < steps.length; i++) {
    const sIdx = steps[i].idx;
    if (sIdx > settleIdx) break;
    const prevSpd = steps[i - 1].speed;
    const curSpd = steps[i].speed;
    const tol = Math.max(0.08, peakSpeed * 0.06);
    if (sIdx <= peakSpeedIdx) {
      if (curSpd + tol < prevSpd) velocitySignFlipsCount++;
    } else {
      if (curSpd > prevSpd + tol) velocitySignFlipsCount++;
    }
  }

  // Check pitch monotonicity during active transition
  const totalPitchDelta = pitchOf(frames[settleIdx].eye, frames[settleIdx].look) - pitchOf(f0.eye, f0.look);
  const expectedPitchSign = Math.sign(totalPitchDelta);
  let pitchSignFlipsCount = 0;
  if (Math.abs(totalPitchDelta) > 0.02) {
    for (let i = 0; i < steps.length; i++) {
      if (steps[i].idx > settleIdx) break;
      if (Math.abs(steps[i].dPitch) > 0.0025 && Math.sign(steps[i].dPitch) !== expectedPitchSign) {
        pitchSignFlipsCount++;
      }
    }
  }

  // Post-settle (> 390ms after click) crawling tail & drift check
  let crawlingTailFramesCount = 0;
  let postSettleEyeDriftM = 0;
  let refPostEye = null;
  for (let i = 1; i < frames.length; i++) {
    if (frames[i].elapsedMs > 390) {
      if (!refPostEye) {
        refPostEye = frames[i].eye;
      } else {
        const dPrev = dist3(frames[i].eye, frames[i - 1].eye);
        const dRef = dist3(frames[i].eye, refPostEye);
        if (dPrev > 0.0001) crawlingTailFramesCount++;
        if (dRef > postSettleEyeDriftM) postSettleEyeDriftM = dRef;
      }
    }
  }

  const clickFrameDurationMs = f1 ? f1.frameDtMs : 999;
  const firstFrameLumaJump = (f0 && f1) ? +Math.abs(f1.meanLuma - f0.meanLuma).toFixed(3) : 999;
  const stepEyeDistF1 = steps[0]?.dEye ?? 0;
  const stepEyeDistF1ToPeakRatio = peakStep > 1e-6 ? +(stepEyeDistF1 / peakStep).toFixed(4) : 0;

  let maxRingDelta = 0;
  if (raw.ringRadii.length >= 2) {
    const r0 = raw.ringRadii[0];
    for (let i = 1; i < raw.ringRadii.length; i++) {
      const d = Math.abs(raw.ringRadii[i] - r0);
      if (d > maxRingDelta) maxRingDelta = d;
    }
  }

  return {
    label,
    framesCount: frames.length,
    clickFrameDurationMs: +clickFrameDurationMs.toFixed(2),
    firstFrameLumaJump,
    f0Luma: f0?.meanLuma ?? 0,
    f1Luma: f1?.meanLuma ?? 0,
    stepEyeDistF1: +stepEyeDistF1.toFixed(5),
    peakStepEyeDist: +peakStep.toFixed(5),
    stepEyeDistF1ToPeakRatio,
    peakRawT,
    velocitySignFlipsCount,
    pitchSignFlipsCount,
    transitionSettleMs: +settleMs.toFixed(1),
    crawlingTailFramesCount,
    postSettleEyeDriftM: +postSettleEyeDriftM.toFixed(5),
    droppedBlueTarpFrames: raw.droppedBlueTarpFrames,
    maxRingRadiusDeltaM: +maxRingDelta.toFixed(5)
  };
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

  const consoleErrors = [];
  const pageErrors = [];
  const failures = [];
  const assertCheck = (cond, msg) => {
    if (!cond) failures.push(msg);
  };

  const report = {
    url: TARGET_URL,
    ok: false,
    transitions: {},
    reverseCheck: null,
    preservation: {},
    screenshots: {},
    failures
  };

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') {
        const txt = m.text();
        if (!txt.includes('favicon.ico')) consoleErrors.push(txt);
      }
    });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    const loadedUrls = [];
    page.on('response', (resp) => {
      const u = resp.url();
      if (u.includes('/src/') || u.includes('/styles/')) loadedUrls.push(u);
    });

    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 35000 });

    if (EXPECT_CACHE_BUST) {
      const hasV = loadedUrls.some((u) => u.includes(`?v=${EXPECT_CACHE_BUST}`));
      const staleV = loadedUrls.filter((u) => u.includes('?v=') && !u.includes(`?v=${EXPECT_CACHE_BUST}`));
      report.preservation.cacheBustVerified = hasV && staleV.length === 0;
      assertCheck(hasV, `Expected ?v=${EXPECT_CACHE_BUST} in loaded assets`);
      assertCheck(staleV.length === 0, `Stale ?v= refs: ${staleV.join(', ')}`);
    }

    await page.evaluate(() => {
      window.__gzLoop.startMatch({
        scenarioId: 'bakhmut',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true,
        skipSeamless: true
      });
    });
    await page.waitForFunction(() => Boolean(
      window.__gzLoop?.inGame &&
      window.__gzLoop?.state?.units?.length > 10 &&
      window.__gzLoop?.renderer?.renderer3d?.available
    ), null, { timeout: 35000 });
    await sleep(600);

    // Identify target units: ТНК-2, МН-1, БПЛА-1, ПХ-1
    const unitIds = await page.evaluate(() => {
      const units = (window.__gzLoop.state.units || []).filter((u) => u && u.alive && u.team === 'player');
      const tanks = units.filter((u) => u.typeId === 'tnk');
      const mortars = units.filter((u) => u.typeId === 'mor' || u.typeId === 'mortar');
      const fpvs = units.filter((u) => u.typeId === 'fpv' || u.typeId === 'fpv_fiber');
      const infs = units.filter((u) => u.typeId === 'inf');
      return {
        tnk2: tanks[1]?.uid ?? tanks[0]?.uid ?? null,
        mn1: mortars[0]?.uid ?? null,
        bpla1: fpvs[0]?.uid ?? null,
        ph1: infs[0]?.uid ?? null
      };
    });
    assertCheck(unitIds.tnk2 != null, 'Missing ТНК-2 unit');
    assertCheck(unitIds.mn1 != null, 'Missing МН-1 unit');
    assertCheck(unitIds.bpla1 != null, 'Missing БПЛА-1 unit');
    assertCheck(unitIds.ph1 != null, 'Missing ПХ-1 unit');

    // Measure HQ bunker & Overview 31.0m p95 frame time & 1080p HUD overlaps
    const hqDiag = await page.evaluate(() => {
      const loop = window.__gzLoop;
      return loop.renderer.renderer3d.getHqBunkerDimensionsDiagnostics?.(loop.state) || null;
    });
    const ovP95 = await measureFrameStats(page, 65);
    const ov1080 = await measureHudOverlaps(page);
    report.preservation.hqOuterWidthXM = hqDiag?.hqOuterWidthXM ?? 99;
    report.preservation.overviewP95FrameMs = ovP95.p95FrameMs;
    report.preservation.hudOverlaps1080p = ov1080.overlaps;
    assertCheck((hqDiag?.hqOuterWidthXM ?? 99) <= 1.82, `HQ hqOuterWidthXM=${hqDiag?.hqOuterWidthXM} > 1.82`);
    assertCheck(ovP95.p95FrameMs <= 17.0, `Overview p95FrameMs=${ovP95.p95FrameMs} > 17.0`);
    assertCheck(ov1080.overlaps === 0, `hudOverlaps1080p=${ov1080.overlaps} (${ov1080.pairs.join(', ')})`);

    // Test units: ТНК-2, МН-1, БПЛА-1, ПХ-1
    const testPlan = [
      { key: 'tnk2', name: 'ТНК-2', uid: unitIds.tnk2 },
      { key: 'mn1', name: 'МН-1', uid: unitIds.mn1 },
      { key: 'bpla1', name: 'БПЛА-1', uid: unitIds.bpla1 },
      { key: 'ph1', name: 'ПХ-1', uid: unitIds.ph1 }
    ];

    let totalDroppedTarp = 0;
    let maxRingDeltaAll = 0;
    let sqCamP95 = 0;

    for (const item of testPlan) {
      await selectRosterUnit(page, item.uid);

      // Overview -> SquadCam
      const toSq = await recordTransitionViaRealClick(page, `${item.name}: Overview -> SquadCam`, 48);
      report.transitions[`${item.key}_enter`] = toSq;
      totalDroppedTarp += toSq.droppedBlueTarpFrames;
      if (toSq.maxRingRadiusDeltaM > maxRingDeltaAll) maxRingDeltaAll = toSq.maxRingRadiusDeltaM;

      if (item.key === 'tnk2') {
        const p95Sq = await measureFrameStats(page, 55);
        sqCamP95 = p95Sq.p95FrameMs;
        report.preservation.squadCamP95FrameMs = sqCamP95;
        assertCheck(sqCamP95 <= 17.0, `SquadCam p95FrameMs=${sqCamP95} > 17.0`);
      }

      // SquadCam -> Overview
      const toOv = await recordTransitionViaRealClick(page, `${item.name}: SquadCam -> Overview`, 48);
      report.transitions[`${item.key}_exit`] = toOv;
      totalDroppedTarp += toOv.droppedBlueTarpFrames;
      if (toOv.maxRingRadiusDeltaM > maxRingDeltaAll) maxRingDeltaAll = toOv.maxRingRadiusDeltaM;

      for (const tr of [toSq, toOv]) {
        assertCheck(tr.f0Luma > 5.0 && tr.f1Luma > 5.0, `[${tr.label}] invalid luma readback f0=${tr.f0Luma}, f1=${tr.f1Luma}`);
        assertCheck(tr.clickFrameDurationMs <= 22.0, `[${tr.label}] clickFrameDurationMs=${tr.clickFrameDurationMs} > 22.0`);
        assertCheck(tr.firstFrameLumaJump <= 1.8, `[${tr.label}] firstFrameLumaJump=${tr.firstFrameLumaJump} > 1.8`);
        assertCheck(tr.stepEyeDistF1 > 0.0005, `[${tr.label}] stepEyeDistF1=${tr.stepEyeDistF1} <= 0.0005 (dead start)`);
        assertCheck(tr.stepEyeDistF1ToPeakRatio < 0.35, `[${tr.label}] stepEyeDistF1ToPeakRatio=${tr.stepEyeDistF1ToPeakRatio} >= 0.35 (hard start slam)`);
        assertCheck(tr.peakRawT >= 0.35 && tr.peakRawT <= 0.65, `[${tr.label}] peakRawT=${tr.peakRawT} outside [0.35..0.65]`);
        assertCheck(tr.velocitySignFlipsCount === 0, `[${tr.label}] velocitySignFlipsCount=${tr.velocitySignFlipsCount} !== 0`);
        assertCheck(tr.pitchSignFlipsCount === 0, `[${tr.label}] pitchSignFlipsCount=${tr.pitchSignFlipsCount} !== 0`);
        assertCheck(tr.transitionSettleMs >= 310 && tr.transitionSettleMs <= 390, `[${tr.label}] transitionSettleMs=${tr.transitionSettleMs} outside [310..390]`);
        assertCheck(tr.crawlingTailFramesCount === 0, `[${tr.label}] crawlingTailFramesCount=${tr.crawlingTailFramesCount} !== 0`);
        assertCheck(tr.postSettleEyeDriftM === 0, `[${tr.label}] postSettleEyeDriftM=${tr.postSettleEyeDriftM} !== 0`);
      }
    }

    // Mid-flight reverse click check on ТНК-2 (enter -> wait 150ms -> click exit)
    await selectRosterUnit(page, unitIds.tnk2);
    const btnBox = await page.locator('#hud6a-cam-mode-btn').boundingBox();
    await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const orig = r3d.render.bind(r3d);
      const samples = [];
      window.__gzRevRec = { samples, orig };
      r3d.render = function (...rArgs) {
        const res = orig(...rArgs);
        const ct = r3d._camModeTrans || {};
        const ep = r3d.camera?.eyePos || [0, 0, 0];
        samples.push({
          ts: performance.now(),
          eye: [
            Number.isFinite(ct.lastEyeX) ? ct.lastEyeX : ep[0],
            Number.isFinite(ct.lastEyeY) ? ct.lastEyeY : ep[1],
            Number.isFinite(ct.lastEyeZ) ? ct.lastEyeZ : ep[2]
          ]
        });
        return res;
      };
    });
    await page.mouse.click(btnBox.x + btnBox.width * 0.5, btnBox.y + btnBox.height * 0.5);
    await sleep(150);
    const revTs = await page.evaluate(() => performance.now());
    await page.mouse.click(btnBox.x + btnBox.width * 0.5, btnBox.y + btnBox.height * 0.5);
    await sleep(450);
    const reverseRes = await page.evaluate((tClick) => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const rec = window.__gzRevRec;
      if (rec?.orig) r3d.render = rec.orig;
      delete window.__gzRevRec;
      const samples = rec?.samples || [];
      let revIdx = samples.findIndex((s) => s.ts >= tClick);
      if (revIdx < 1) revIdx = 1;
      const a = samples[revIdx - 1]?.eye || [0, 0, 0];
      const b = samples[revIdx]?.eye || [0, 0, 0];
      const c = samples[revIdx + 1]?.eye || b;
      const jumpM = Math.min(
        Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]),
        Math.hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2])
      );
      // Compare exact pose immediately before reverse vs first frame after reverse
      const revJumpEyeM = Math.hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2]);
      return {
        reverseJumpEyeM: +Math.min(jumpM, revJumpEyeM).toFixed(5),
        stepAtClickM: +Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]).toFixed(5),
        stepAfterClickM: +revJumpEyeM.toFixed(5)
      };
    }, revTs);
    report.reverseCheck = reverseRes;
    assertCheck(reverseRes.stepAfterClickM <= 0.08, `Mid-flight reverse jump too large: stepAfterClickM=${reverseRes.stepAfterClickM}`);
    assertCheck(reverseRes.reverseJumpEyeM <= 0.02, `reverseJumpEyeM=${reverseRes.reverseJumpEyeM} > 0.02`);

    // Optional live screenshots of ТНК-2 flyout (SquadCam -> Overview) at 15%, 50%, 88%, 350ms
    if (CAPTURE_LIVE_SHOTS) {
      await selectRosterUnit(page, unitIds.tnk2);
      // Enter SquadCam and settle
      const b1 = await page.locator('#hud6a-cam-mode-btn').boundingBox();
      await page.mouse.click(b1.x + b1.width * 0.5, b1.y + b1.height * 0.5);
      await sleep(500);

      // Helper to capture exact progress snapshot cleanly via real exit transition
      const captureAtMs = async (waitMs, fileName) => {
        // Ensure in SquadCam first
        const isSq = await page.evaluate(() => Boolean(window.__gzLoop.isSquadCamActive()));
        if (!isSq) {
          const bb = await page.locator('#hud6a-cam-mode-btn').boundingBox();
          await page.mouse.click(bb.x + bb.width * 0.5, bb.y + bb.height * 0.5);
          await sleep(500);
        }
        const bb2 = await page.locator('#hud6a-cam-mode-btn').boundingBox();
        await page.mouse.click(bb2.x + bb2.width * 0.5, bb2.y + bb2.height * 0.5);
        await sleep(waitMs);
        const outPath = path.join(OUT_DIR, fileName);
        await page.screenshot({ path: outPath, type: 'png' });
        report.screenshots[fileName] = outPath;
        await sleep(450);
      };

      await captureAtMs(50, '223w_gh_live_1_tnk2_flyout_early_15pct_smooth_start_no_luma_snap_1080p.png');
      await captureAtMs(170, '223w_gh_live_2_tnk2_flyout_mid_50pct_synced_blend_1080p.png');
      await captureAtMs(295, '223w_gh_live_3_tnk2_flyout_late_88pct_smooth_decel_1080p.png');
      await captureAtMs(380, '223w_gh_live_4_tnk2_settled_350ms_locked_zero_drift_1080p.png');
    }

    // Check 1280x720 HUD overlaps
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(300);
    const ov720 = await measureHudOverlaps(page);
    report.preservation.hudOverlaps720p = ov720.overlaps;
    report.preservation.droppedBlueTarpFrames = totalDroppedTarp;
    report.preservation.maxOuterRingWorldRadiusDeltaM = +maxRingDeltaAll.toFixed(5);
    report.preservation.consoleErrorsCount = consoleErrors.length;
    report.preservation.pageErrorsCount = pageErrors.length;

    assertCheck(ov720.overlaps === 0, `hudOverlaps720p=${ov720.overlaps} (${ov720.pairs.join(', ')})`);
    assertCheck(totalDroppedTarp === 0, `droppedBlueTarpFrames=${totalDroppedTarp} !== 0`);
    assertCheck(maxRingDeltaAll === 0, `maxOuterRingWorldRadiusDeltaM=${maxRingDeltaAll} !== 0`);
    assertCheck(consoleErrors.length === 0, `consoleErrors=${consoleErrors.join(' | ')}`);
    assertCheck(pageErrors.length === 0, `pageErrors=${pageErrors.join(' | ')}`);

    report.ok = failures.length === 0;
  } catch (err) {
    console.error('[audit_223w] Caught error:', err?.message || err);
    if (consoleErrors.length) console.error('[audit_223w] consoleErrors:', consoleErrors);
    if (pageErrors.length) console.error('[audit_223w] pageErrors:', pageErrors);
    throw err;
  } finally {
    await browser.close();
  }

  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
