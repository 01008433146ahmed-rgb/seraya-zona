import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=265a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_265a_verify');
const EXPECT_V = process.argv[4] || '265a';
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePngRgba(buf) {
  let pos = 8;
  let width = 0, height = 0, colorType = 0;
  const idats = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }
  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * bpp;
  const rgba = new Uint8Array(width * height * 4);
  const prevRow = new Uint8Array(stride);
  const curRow = new Uint8Array(stride);
  let rOff = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[rOff++];
    for (let i = 0; i < stride; i++) {
      const x = raw[rOff++];
      const a = i >= bpp ? curRow[i - bpp] : 0;
      const b = prevRow[i];
      const c = i >= bpp ? prevRow[i - bpp] : 0;
      if (filter === 0) curRow[i] = x;
      else if (filter === 1) curRow[i] = (x + a) & 255;
      else if (filter === 2) curRow[i] = (x + b) & 255;
      else if (filter === 3) curRow[i] = (x + ((a + b) >> 1)) & 255;
      else if (filter === 4) curRow[i] = (x + paethPredictor(a, b, c)) & 255;
    }
    prevRow.set(curRow);
    for (let x = 0; x < width; x++) {
      const src = x * bpp;
      const dst = (y * width + x) * 4;
      rgba[dst] = curRow[src];
      rgba[dst + 1] = curRow[src + 1];
      rgba[dst + 2] = curRow[src + 2];
      rgba[dst + 3] = bpp === 4 ? curRow[src + 3] : 255;
    }
  }
  return { width, height, rgba };
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function encodePngCrop2x(img, x0, y0, cw, ch, scale = 2) {
  const ow = cw * scale, oh = ch * scale;
  const raw = Buffer.alloc(oh * (1 + ow * 4));
  for (let oy = 0; oy < oh; oy++) {
    const sy = Math.max(0, Math.min(img.height - 1, y0 + Math.floor(oy / scale)));
    const rowOff = oy * (1 + ow * 4);
    raw[rowOff] = 0;
    for (let ox = 0; ox < ow; ox++) {
      const sx = Math.max(0, Math.min(img.width - 1, x0 + Math.floor(ox / scale)));
      const src = (sy * img.width + sx) * 4;
      const dst = rowOff + 1 + ox * 4;
      raw[dst] = img.rgba[src];
      raw[dst + 1] = img.rgba[src + 1];
      raw[dst + 2] = img.rgba[src + 2];
      raw[dst + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(ow, 0);
  ihdr.writeUInt32BE(oh, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', zlib.deflateSync(raw)),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

function sampleRowBandMeanRgb(img, x0, x1, yMid) {
  const xa = Math.max(0, Math.floor(x0));
  const xb = Math.min(img.width - 1, Math.floor(x1));
  const yc = Math.max(0, Math.min(img.height - 1, Math.round(yMid)));
  let sr = 0, sg = 0, sb = 0, n = 0;
  for (let x = xa; x <= xb; x++) {
    const o = (yc * img.width + x) * 4;
    sr += img.rgba[o];
    sg += img.rgba[o + 1];
    sb += img.rgba[o + 2];
    n++;
  }
  if (!n) return { r: 0, g: 0, b: 0 };
  return { r: +(sr / n).toFixed(2), g: +(sg / n).toFixed(2), b: +(sb / n).toFixed(2) };
}

async function measureP95FrameMs(page, sampleFrames = 80) {
  return page.evaluate((n) => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    let warm = 8;
    function step(now) {
      const dt = now - last;
      last = now;
      if (warm > 0) warm--;
      else dts.push(dt);
      if (dts.length < n) requestAnimationFrame(step);
      else {
        dts.sort((a, b) => a - b);
        const idx = Math.min(dts.length - 1, Math.floor(dts.length * 0.95));
        resolve(+(dts[idx] || 0).toFixed(2));
      }
    }
    requestAnimationFrame(step);
  }), sampleFrames);
}

async function inspectHqMarker(page) {
  return page.evaluate(() => {
    const loop = window.__gzLoop;
    const rend = loop?.renderer;
    const stObj = rend?._hqWorldLabelState || null;
    const el = document.getElementById('hud6a-hq-world-label');
    if (!el) return null;
    const cs = getComputedStyle(el);
    const star = el.querySelector('.hq-star-svg');
    const txt = el.querySelector('.hq-label-text');
    const track = el.querySelector('.hq-hp-track');
    const fill = el.querySelector('.hq-hp-fill');
    const rEl = el.getBoundingClientRect();
    const rStar = star?.getBoundingClientRect();
    const rTxt = txt?.getBoundingClientRect();
    const rTrack = track?.getBoundingClientRect();
    const rFill = fill?.getBoundingClientRect();
    return {
      visible: !el.classList.contains('hidden') && cs.display !== 'none' && Number(cs.opacity) > 0.01,
      text: (el.innerText || '').trim(),
      hasDigits: /\d/.test(el.innerText || ''),
      bg: cs.backgroundColor,
      borderW: parseFloat(cs.borderTopWidth || '0'),
      hpTier: el.getAttribute('data-hp-tier'),
      fillWidthStyle: fill?.style?.width || '',
      stateMeta: stObj ? { ...stObj } : null,
      rect: { x: +rEl.x.toFixed(2), y: +rEl.y.toFixed(2), w: +rEl.width.toFixed(2), h: +rEl.height.toFixed(2) },
      star: rStar ? { cx: +(rStar.x + rStar.width * 0.5).toFixed(2), y: +rStar.y.toFixed(2), w: +rStar.width.toFixed(2), h: +rStar.height.toFixed(2) } : null,
      label: rTxt ? { cx: +(rTxt.x + rTxt.width * 0.5).toFixed(2), y: +rTxt.y.toFixed(2), w: +rTxt.width.toFixed(2), h: +rTxt.height.toFixed(2) } : null,
      track: rTrack ? { x: +rTrack.x.toFixed(2), y: +rTrack.y.toFixed(2), cx: +(rTrack.x + rTrack.width * 0.5).toFixed(2), w: +rTrack.width.toFixed(2), h: +rTrack.height.toFixed(2), bottom: +(rTrack.y + rTrack.height).toFixed(2) } : null,
      fill: rFill ? { w: +rFill.width.toFixed(2), h: +rFill.height.toFixed(2) } : null
    };
  });
}

(async () => {
  const report = {
    stage: '265a',
    targetUrl: TARGET_URL,
    checks: [],
    failures: [],
    screenshots: {},
    viewports: {}
  };
  const assertCheck = (cond, label, detail = '') => {
    const msg = detail ? `${label}: ${detail}` : label;
    report.checks.push({ pass: Boolean(cond), msg });
    if (!cond) report.failures.push(msg);
  };

  const consoleErrors = [];
  const pageErrors = [];
  const cdnHits = [];

  const browser = await chromium.launch({
    headless: true,
    args: ['--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error' && !m.text().includes('favicon.ico')) consoleErrors.push(m.text());
    });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    const loadedUrls = [];
    const targetOrigin = new URL(TARGET_URL).origin;
    page.on('request', (req) => {
      const u = req.url();
      if ((u.startsWith('http://') || u.startsWith('https://')) && !u.startsWith(targetOrigin)) {
        cdnHits.push(u);
      }
    });
    page.on('response', (resp) => {
      const u = resp.url();
      if ((u.includes('/src/') || u.includes('/styles/')) && !loadedUrls.includes(u)) loadedUrls.push(u);
    });

    await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 45000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 30000 });
    await page.evaluate(() => {
      try { localStorage.removeItem('gz_prestart_bakhmut_v1'); } catch (_e) {}
    });
    await sleep(250);

    const hasV = loadedUrls.some((u) => u.includes(`main.js?v=${EXPECT_V}`)) && loadedUrls.some((u) => u.includes(`main.css?v=${EXPECT_V}`));
    assertCheck(hasV, 'cacheBustVerified', `?v=${EXPECT_V}`);

    await page.click('#menu-route-bakhmut');
    await sleep(220);
    await page.click('#pst-deploy-btn');
    await page.waitForFunction(() => Boolean(
      window.__gzLoop?.inGame &&
      window.__gzLoop?.state?.units?.length > 10 &&
      window.__gzLoop?.renderer?.renderer3d?._buildings?.length > 10
    ), null, { timeout: 40000 });

    await page.evaluate(() => {
      const loop = window.__gzLoop;
      if (loop?.renderer?.renderer3d?.flyover?.active) loop.renderer.renderer3d.flyover.cancel();
      const bguide = document.getElementById('battle-guide-modal');
      if (bguide && !bguide.classList.contains('hidden')) document.getElementById('bguide-battle-btn')?.click();
      loop.toggleGlobalBuildingCutaway?.(false);
    });
    await sleep(900);

    for (const vp of [{ width: 1920, height: 1080, tag: '1080p' }, { width: 1280, height: 720, tag: '720p' }]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await sleep(450);

      await page.evaluate(() => {
        const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
        tiles.find((el) => el.dataset.callsign === 'ШТ-2')?.click();
      });
      await sleep(1100);
      await page.mouse.move(8, 8);
      await sleep(180);

      const buf = await page.screenshot({ type: 'png' });
      const hq = await inspectHqMarker(page);
      const img = decodePngRgba(buf);

      assertCheck(hq && hq.visible, `[${vp.tag}] HQ marker visible`);
      assertCheck(hq.text === 'ШТАБ' && !hq.hasDigits, `[${vp.tag}] HQ text is ШТАБ without digits`, `got "${hq.text}"`);
      assertCheck(hq.bg === 'rgba(0, 0, 0, 0)' && hq.borderW === 0, `[${vp.tag}] frameless without box/border`, `bg=${hq.bg}, bw=${hq.borderW}`);
      assertCheck(hq.star && hq.label && hq.track && hq.fill, `[${vp.tag}] all 3 tiers present`);

      const starDx = Math.abs(hq.star.cx - hq.label.cx);
      const barDx = Math.abs(hq.track.cx - hq.label.cx);
      assertCheck(starDx <= 0.5 && barDx <= 0.5, `[${vp.tag}] 3 tiers centered on cx (<=0.5px)`, `starDx=${starDx.toFixed(2)}, barDx=${barDx.toFixed(2)}`);

      const gapAboveTentPx = +(hq.stateMeta.tentTopScreenY - hq.track.bottom).toFixed(2);
      if (vp.tag === '1080p') {
        assertCheck(gapAboveTentPx >= 10 && gapAboveTentPx <= 18, `[1080p] HP bar gap above tent ridge in [10..18px]`, `got ${gapAboveTentPx}px`);
      } else {
        assertCheck(gapAboveTentPx >= 6 && gapAboveTentPx <= 16, `[720p] HP bar gap above tent ridge in [6..16px]`, `got ${gapAboveTentPx}px`);
      }

      // Pixel check of green gradient on full-HP bar
      const yMidBar = hq.track.y + hq.track.h * 0.5;
      const leftRgb = sampleRowBandMeanRgb(img, hq.track.x + 2, hq.track.x + hq.track.w * 0.32, yMidBar);
      const rightRgb = sampleRowBandMeanRgb(img, hq.track.x + hq.track.w * 0.68, hq.track.x + hq.track.w - 2, yMidBar);
      const gDelta = +(rightRgb.g - leftRgb.g).toFixed(2);
      const greenOk = leftRgb.g > leftRgb.b && leftRgb.b > leftRgb.r &&
        rightRgb.g > rightRgb.b && rightRgb.b > rightRgb.r &&
        leftRgb.g >= 75 && rightRgb.g <= 158 &&
        gDelta >= 18 && gDelta <= 42;
      assertCheck(greenOk, `[${vp.tag}] restrained green gradient on HP bar (G>B>R, 75..158, +18..+42)`,
        `left=${JSON.stringify(leftRgb)}, right=${JSON.stringify(rightRgb)}, gDelta=${gDelta}`);

      if (vp.tag === '1080p') {
        const pFull = path.join(OUT_DIR, `full_1080p_overview_hq_marker_${EXPECT_V}.png`);
        fs.writeFileSync(pFull, buf);
        report.screenshots.fullOverview = pFull;

        const cw = 320, ch = 220;
        const cx0 = Math.max(0, Math.min(vp.width - cw, Math.round(hq.track.cx - cw * 0.5)));
        const cy0 = Math.max(0, Math.min(vp.height - ch, Math.round(hq.track.y - ch * 0.44)));
        const cropBuf = encodePngCrop2x(img, cx0, cy0, cw, ch, 2);
        const pCrop = path.join(OUT_DIR, `crop_2x_hq_star_label_hpbar_${EXPECT_V}.png`);
        fs.writeFileSync(pCrop, cropBuf);
        report.screenshots.crop2x = pCrop;
      }

      // EN localization check (`HQ`)
      await page.evaluate(() => window.__gzLoop?.ui?.setLanguage('en'));
      await sleep(160);
      const hqEn = await inspectHqMarker(page);
      assertCheck(hqEn.text === 'HQ' && !hqEn.hasDigits, `[${vp.tag}] EN localization is HQ`, `got "${hqEn.text}"`);
      await page.evaluate(() => window.__gzLoop?.ui?.setLanguage('ru'));
      await sleep(160);

      // Dynamic HP binding check (40% mid amber, 18% low red, then restore 100%)
      const hpTest = await page.evaluate(async () => {
        const loop = window.__gzLoop;
        const hqU = (loop.state.units || []).find((u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker');
        if (!hqU) return null;
        const origHp = hqU.hp;
        const maxHp = Math.max(1, hqU.maxHp || 450);
        const waitFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        hqU.hp = Math.round(maxHp * 0.40);
        await waitFrame();
        const midEl = document.getElementById('hud6a-hq-world-label');
        const midW = midEl?.querySelector('.hq-hp-fill')?.getBoundingClientRect()?.width || 0;
        const midTier = midEl?.getAttribute('data-hp-tier');
        hqU.hp = Math.round(maxHp * 0.18);
        await waitFrame();
        const lowW = midEl?.querySelector('.hq-hp-fill')?.getBoundingClientRect()?.width || 0;
        const lowTier = midEl?.getAttribute('data-hp-tier');
        hqU.hp = origHp;
        await waitFrame();
        const fullW = midEl?.querySelector('.hq-hp-fill')?.getBoundingClientRect()?.width || 0;
        return { fullW: +fullW.toFixed(1), midW: +midW.toFixed(1), midTier, lowW: +lowW.toFixed(1), lowTier };
      });
      assertCheck(
        hpTest && hpTest.midTier === 'mid' && hpTest.lowTier === 'low' && hpTest.midW < hpTest.fullW * 0.5 && hpTest.lowW < hpTest.midW * 0.6,
        `[${vp.tag}] HP bar width & tier dynamically track state HQ HP`,
        JSON.stringify(hpTest)
      );

      // Drift check (stationary camera while switching selected units -> driftPx === 0!)
      const driftInfo = await page.evaluate(async () => {
        const loop = window.__gzLoop;
        const r3 = loop.renderer.renderer3d;
        const cam = r3.camera;
        const snapCam = { tx: cam.targetX, ty: cam.targetY, tz: cam.targetZ, dist: cam.distance, yaw: cam.yaw, pitch: cam.pitch };
        const lockCam = () => {
          cam.targetX = snapCam.tx; cam.targetY = snapCam.ty; cam.targetZ = snapCam.tz;
          cam.distance = snapCam.dist; cam.yaw = snapCam.yaw; cam.pitch = snapCam.pitch;
          if ('goalTargetX' in cam) cam.goalTargetX = snapCam.tx;
          if ('goalTargetZ' in cam) cam.goalTargetZ = snapCam.tz;
          if ('goalDistance' in cam) cam.goalDistance = snapCam.dist;
        };
        const waitF = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        lockCam();
        await waitF();
        const readPos = () => {
          const st = loop.renderer._hqWorldLabelState;
          return [st.x, st.y];
        };
        const p0 = readPos();
        const allies = (loop.state.units || []).filter((u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker').slice(0, 3);
        let maxDrift = 0;
        for (const u of allies) {
          loop.state.selectedUnitId = u.uid;
          lockCam();
          await waitF();
          const p = readPos();
          const d = Math.hypot(p[0] - p0[0], p[1] - p0[1]);
          if (d > maxDrift) maxDrift = d;
        }
        return { p0, maxDrift: +maxDrift.toFixed(3) };
      });
      assertCheck(driftInfo.maxDrift === 0, `[${vp.tag}] zero marker drift with stationary camera (driftPx === 0)`, JSON.stringify(driftInfo));

      // Pan sync check: click ТНК-1 (pans camera left) -> marker follows 3D tent synchronously within <= 1px!
      await page.evaluate(() => {
        const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
        tiles.find((el) => el.dataset.callsign === 'ТНК-1')?.click();
      });
      await sleep(850);
      const panSync = await page.evaluate(() => {
        const loop = window.__gzLoop;
        const r3 = loop.renderer.renderer3d;
        const hqU = (loop.state.units || []).find((u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker');
        const hqMeta = r3._hqRigBoundsMeta;
        const hqScale = r3._lastHqWorldScaleXZ ?? 1.0;
        const hqScaleY = r3._lastHqWorldScaleY ?? hqScale;
        const hqWx = (hqU.x + 0.5) * 2.0 + (hqMeta ? ((hqMeta.minX + hqMeta.maxX) * 0.5 * hqScale) : 0);
        const hqWz = (hqU.y + 0.5) * 2.0 + (hqMeta ? ((hqMeta.minZ + hqMeta.maxZ) * 0.5 * hqScale) : 0);
        const hqGy = r3._sampleGroundY(hqWx, hqWz);
        const tentTopY = hqMeta && Number.isFinite(hqMeta.maxY) ? (hqMeta.maxY * hqScaleY) : 0.922;
        const exp = r3.camera.projectToScreen(hqWx, hqGy + tentTopY + 0.27, hqWz, r3.viewW, r3.viewH);
        const st = loop.renderer._hqWorldLabelState;
        return {
          expX: Math.round(exp.x), expY: Math.round(exp.y),
          gotX: st.x, gotY: st.y,
          errPx: +Math.hypot(st.x - Math.round(exp.x), st.y - Math.round(exp.y)).toFixed(2)
        };
      });
      assertCheck(panSync.errPx <= 1.0, `[${vp.tag}] marker tracks 3D tent synchronously during pan`, JSON.stringify(panSync));

      // SquadCam occlusion check: enter SquadCam from a northern position behind buildings -> HQ marker hidden!
      const squadOccl = await page.evaluate(async () => {
        const loop = window.__gzLoop;
        const r3 = loop.renderer.renderer3d;
        const sht2 = (loop.state.units || []).find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
        if (!sht2) return null;
        const origX = sht2.x, origY = sht2.y;
        // Find an open northern street cell (gy <= 3) separated from HQ by buildings
        let nx = origX, ny = 2;
        for (let gy = 1; gy <= 3; gy++) {
          for (let gx = 3; gx <= 14; gx++) {
            const tt = loop.state.grid?.[gy]?.[gx]?.type;
            if (tt !== 'building' && tt !== 'urban_block') { nx = gx; ny = gy; break; }
          }
        }
        sht2.x = nx; sht2.y = ny;
        loop.state.selectedUnitId = sht2.uid;
        loop.toggleSquadCam?.(true);
        await new Promise((r) => setTimeout(r, 700));
        const st = { ...(loop.renderer._hqWorldLabelState || {}) };
        const elHidden = document.getElementById('hud6a-hq-world-label')?.classList.contains('hidden');
        loop.toggleSquadCam?.(false);
        sht2.x = origX; sht2.y = origY;
        await new Promise((r) => setTimeout(r, 450));
        return { visible: st.visible, occluded: st.occluded, distM: st.distM, inSquadCam: st.inSquadCam, elHidden };
      });
      assertCheck(squadOccl && !squadOccl.visible && squadOccl.elHidden, `[${vp.tag}] HQ marker hidden behind buildings in northern SquadCam`, JSON.stringify(squadOccl));

      let p95FrameMs = null;
      if (vp.tag === '1080p') {
        p95FrameMs = await measureP95FrameMs(page, 80);
        assertCheck(p95FrameMs <= 17.0, `[1080p] p95FrameMs <= 17.0 ms`, `got ${p95FrameMs} ms`);
      }

      report.viewports[vp.tag] = {
        hqText: hq.text,
        starDx, barDx, gapAboveTentPx,
        leftRgb, rightRgb, gDelta,
        hpTest, driftInfo, panSync, squadOccl, p95FrameMs
      };
    }

    assertCheck(cdnHits.length === 0, 'cdnHits === 0', `got ${cdnHits.length}`);
    assertCheck(consoleErrors.length === 0 && pageErrors.length === 0, 'zero console/page errors', `console=${consoleErrors.length}, page=${pageErrors.length}`);
  } finally {
    await browser.close();
  }

  report.allPassed = report.failures.length === 0;
  const repPath = path.join(OUT_DIR, `audit_${EXPECT_V}_report.json`);
  fs.writeFileSync(repPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    allPassed: report.allPassed,
    failuresCount: report.failures.length,
    failures: report.failures,
    screenshots: report.screenshots,
    summary1080p: report.viewports['1080p'],
    reportPath: repPath
  }, null, 2));
  if (!report.allPassed) process.exitCode = 1;
})();
