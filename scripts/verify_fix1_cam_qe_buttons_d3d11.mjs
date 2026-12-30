import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const DIST_DIR = path.resolve(ROOT, 'dist');
const REFS_DIR = path.resolve(ROOT, '.research', 'refs');
fs.mkdirSync(REFS_DIR, { recursive: true });
assert.ok(fs.existsSync(path.join(DIST_DIR, 'index.html')), 'dist/index.html missing — run build_vkplay.mjs first');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg'
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const file = path.resolve(DIST_DIR, '.' + (urlPath === '/' ? '/index.html' : urlPath));
  if (!file.startsWith(DIST_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

let browser;
try {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;
  browser = await chromium.launch({
    headless: true,
    args: ['--use-angle=d3d11', '--enable-webgl']
  });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 400));
  });

  await page.goto(
    `http://127.0.0.1:${port}/?skipIntro=1&scenario=bakhmut&seed=245&autoTurns=7&maxTurns=20`,
    { waitUntil: 'domcontentloaded', timeout: 60000 }
  );
  await page.waitForFunction(
    () => window.__gzLoop?.inGame && window.__gzLoop?.state?.turn === 8 && window.__gzLoop?.renderer?.renderer3d?.gl,
    null,
    { timeout: 60000 }
  );
  const wait = (ms) => page.waitForTimeout(ms);
  await wait(260);

  // Helper: DOM rect & SVG attribute audit for Q, V, E buttons
  const auditDomAlignment = async () => {
    return page.evaluate(() => {
      const gl = window.__gzLoop.renderer.renderer3d.gl;
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '';
      const backdropFilterUsed = [...document.querySelectorAll('#hud-6a, #hud-6a *')].some((el) => {
        if (!el.offsetWidth && !el.offsetHeight) return false;
        const cs = getComputedStyle(el);
        return (cs.backdropFilter && cs.backdropFilter !== 'none') ||
          (cs.webkitBackdropFilter && cs.webkitBackdropFilter !== 'none');
      });

      const normRect = (el) => {
        const r = el.getBoundingClientRect();
        return {
          left: +r.left.toFixed(3),
          top: +r.top.toFixed(3),
          right: +r.right.toFixed(3),
          bottom: +r.bottom.toFixed(3),
          width: +r.width.toFixed(3),
          height: +r.height.toFixed(3),
          centerX: +((r.left + r.right) * 0.5).toFixed(3),
          centerY: +((r.top + r.bottom) * 0.5).toFixed(3)
        };
      };

      const specs = [
        { key: 'Q', id: 'hud6a-dock-rot-left', order: 'svg-first' },
        { key: 'V', id: 'hud6a-cam-mode-btn', order: 'svg-first' },
        { key: 'E', id: 'hud6a-dock-rot-right', order: 'lbl-first' }
      ];
      const buttons = {};
      for (const sp of specs) {
        const btn = document.getElementById(sp.id);
        const svg = btn?.querySelector('svg');
        const lbl = btn?.querySelector('.cam-key-lbl') || btn?.querySelector('span');
        const btnRect = normRect(btn);
        const svgRect = normRect(svg);
        const labelRect = normRect(lbl);
        const csBtn = getComputedStyle(btn);
        const csSvg = getComputedStyle(svg);
        const csLbl = getComputedStyle(lbl);
        const pathD = svg?.querySelector('path')?.getAttribute('d') || '';
        buttons[sp.key] = {
          id: sp.id,
          order: sp.order,
          text: (lbl?.textContent || '').trim(),
          hasCamKeyLblClass: Boolean(lbl?.classList.contains('cam-key-lbl')),
          viewBox: svg?.getAttribute('viewBox') || '',
          svgAttrW: svg?.getAttribute('width') || '',
          svgAttrH: svg?.getAttribute('height') || '',
          pathD,
          btnCss: {
            display: csBtn.display,
            flexDirection: csBtn.flexDirection,
            flexWrap: csBtn.flexWrap,
            alignItems: csBtn.alignItems,
            justifyContent: csBtn.justifyContent,
            height: csBtn.height
          },
          svgCss: {
            display: csSvg.display,
            width: csSvg.width,
            height: csSvg.height,
            position: csSvg.position
          },
          lblCss: {
            display: csLbl.display,
            lineHeight: csLbl.lineHeight,
            fontSize: csLbl.fontSize
          },
          btnRect,
          svgRect,
          labelRect,
          svgCenterDeltaY: +(Math.abs(svgRect.centerY - btnRect.centerY)).toFixed(3),
          labelCenterDeltaY: +(Math.abs(labelRect.centerY - btnRect.centerY)).toFixed(3),
          svgToLabelDeltaY: +(Math.abs(svgRect.centerY - labelRect.centerY)).toFixed(3),
          clearances: {
            svgTop: +(svgRect.top - btnRect.top).toFixed(3),
            svgBottom: +(btnRect.bottom - svgRect.bottom).toFixed(3),
            svgLeft: +(svgRect.left - btnRect.left).toFixed(3),
            svgRight: +(btnRect.right - svgRect.right).toFixed(3),
            lblTop: +(labelRect.top - btnRect.top).toFixed(3),
            lblBottom: +(btnRect.bottom - labelRect.bottom).toFixed(3),
            lblLeft: +(labelRect.left - btnRect.left).toFixed(3),
            lblRight: +(btnRect.right - labelRect.right).toFixed(3),
            horizPairGap: sp.order === 'svg-first'
              ? +(labelRect.left - svgRect.right).toFixed(3)
              : +(svgRect.left - labelRect.right).toFixed(3)
          }
        };
      }
      const brRect = normRect(document.getElementById('hud6a-br'));
      return {
        vw: window.innerWidth,
        vh: window.innerHeight,
        gpu,
        backdropFilterUsed,
        brRect,
        buttons
      };
    });
  };

  // Helper: Decode PNG buffer in browser Canvas 2D & analyze actual rendered pixel clusters inside Q and E buttons
  const analyzeScreenshotClusters = async (pngBuf, domAudit) => {
    const b64 = pngBuf.toString('base64');
    return page.evaluate(async ({ b64, buttons }) => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + b64;
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
      const cv = document.createElement('canvas');
      cv.width = img.width;
      cv.height = img.height;
      const ctx = cv.getContext('2d');
      ctx.drawImage(img, 0, 0);

      const results = {};
      for (const key of ['Q', 'E']) {
        const b = buttons[key].btnRect;
        // Inset by 1px from button edges to avoid adjacent divider lines
        const x0 = Math.round(b.left) + 1;
        const y0 = Math.round(b.top) + 1;
        const w = Math.round(b.width) - 2;
        const h = Math.round(b.height) - 2;
        const data = ctx.getImageData(x0, y0, w, h).data;
        const lumaAt = (ix, iy) => {
          const o = (iy * w + ix) * 4;
          return 0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2];
        };
        // Background luma is #0A0C0E (~11.8)
        const bgLuma = 12.0;
        const thresh = 36.0;

        // Check border perimeter (outer 3px ring inside button) has 0 clipped bright pixels
        let edgeClippedPixels = 0;
        for (let iy = 0; iy < h; iy++) {
          for (let ix = 0; ix < w; ix++) {
            const nearTopBottom = iy < 3 || iy >= h - 3;
            const nearLeftRight = ix < 4 || ix >= w - 4;
            if ((nearTopBottom || nearLeftRight) && lumaAt(ix, iy) > thresh) {
              edgeClippedPixels++;
            }
          }
        }

        // Column projection to find horizontal bright clusters (icon + letter)
        const colBright = new Array(w).fill(0);
        for (let ix = 0; ix < w; ix++) {
          let cnt = 0;
          for (let iy = 0; iy < h; iy++) {
            if (lumaAt(ix, iy) > thresh) cnt++;
          }
          colBright[ix] = cnt;
        }
        const clusters = [];
        let inCluster = false;
        let cStart = 0;
        for (let ix = 0; ix < w; ix++) {
          if (colBright[ix] > 0 && !inCluster) {
            inCluster = true;
            cStart = ix;
          } else if ((colBright[ix] === 0 || ix === w - 1) && inCluster) {
            const cEnd = colBright[ix] > 0 ? ix : ix - 1;
            inCluster = false;
            let sumW = 0, sumX = 0, sumY = 0, pxCount = 0;
            let minPy = h, maxPy = 0;
            for (let cx = cStart; cx <= cEnd; cx++) {
              for (let cy = 0; cy < h; cy++) {
                const L = lumaAt(cx, cy);
                if (L > thresh) {
                  const weight = L - bgLuma;
                  sumW += weight;
                  sumX += weight * (x0 + cx + 0.5);
                  sumY += weight * (y0 + cy + 0.5);
                  pxCount++;
                  if (cy < minPy) minPy = cy;
                  if (cy > maxPy) maxPy = cy;
                }
              }
            }
            if (pxCount >= 4) {
              clusters.push({
                xStart: x0 + cStart,
                xEnd: x0 + cEnd,
                widthPx: cEnd - cStart + 1,
                heightPx: maxPy - minPy + 1,
                pxCount,
                comX: +(sumX / sumW).toFixed(3),
                comY: +(sumY / sumW).toFixed(3)
              });
            }
          }
        }
        results[key] = {
          edgeClippedPixels,
          clusterCount: clusters.length,
          clusters,
          clusterGapPx: clusters.length === 2 ? clusters[1].xStart - clusters[0].xEnd - 1 : -1,
          comYDeltaPx: clusters.length === 2 ? +Math.abs(clusters[0].comY - clusters[1].comY).toFixed(3) : 999
        };
      }
      return results;
    }, { b64, buttons: domAudit.buttons });
  };

  // ── 1) Audit 1920x1080 + Save fix1a + Save 4x Zoomed Console Crop ──
  const dom1080 = await auditDomAlignment();
  const png1080 = await page.screenshot({ path: path.join(REFS_DIR, 'fix1a_1920x1080_cam_qe_buttons_d3d11.png') });
  const clusters1080 = await analyzeScreenshotClusters(png1080, dom1080);

  // Also save a crisp crop of the right-bottom console camera + end-turn area for visual inspection
  const br = dom1080.brRect;
  await page.screenshot({
    path: path.join(REFS_DIR, 'fix1_cam_console_crop_d3d11.png'),
    clip: {
      x: Math.max(0, Math.floor(br.left - 8)),
      y: Math.max(0, Math.floor(br.top + br.height - 90)),
      width: Math.ceil(br.width + 16),
      height: 96
    }
  });

  // ── 2) Click Q and E to confirm normal camera rotation ──
  const yaw0 = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.camera.goalYaw ?? window.__gzLoop.renderer.renderer3d.camera.yaw);
  await page.click('#hud6a-dock-rot-left');
  await wait(180);
  const yawAfterQ = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.camera.goalYaw ?? window.__gzLoop.renderer.renderer3d.camera.yaw);
  await page.click('#hud6a-dock-rot-right');
  await wait(180);
  const yawAfterE = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.camera.goalYaw ?? window.__gzLoop.renderer.renderer3d.camera.yaw);

  // ── 3) Audit 1280x720 + Save fix1b ──
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => {
    const L = window.__gzLoop;
    L.renderer.alignCamera3DToFullOverview(L.state, true);
    L.ui.invalidateHud6aCache?.();
    L.ui.updateHud(L.state, L.uiState);
    L.renderer.render(L.state, L.uiState);
  });
  await wait(240);
  const dom720 = await auditDomAlignment();
  const png720 = await page.screenshot({ path: path.join(REFS_DIR, 'fix1b_1280x720_cam_qe_buttons_d3d11.png') });
  const clusters720 = await analyzeScreenshotClusters(png720, dom720);

  const report = {
    dom1080,
    clusters1080,
    rotationCheck: {
      yaw0: +yaw0.toFixed(4),
      yawAfterQ: +yawAfterQ.toFixed(4),
      yawAfterE: +yawAfterE.toFixed(4)
    },
    dom720,
    clusters720,
    consoleErrorsCount: errors.length
  };
  fs.writeFileSync(path.join(REFS_DIR, 'fix1_cam_qe_buttons_audit_d3d11.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));

  // ── Strict Assertions (1920x1080 & 1280x720) ──
  assert.deepEqual(errors, []);
  for (const [resTag, dom, clust] of [['1920x1080', dom1080, clusters1080], ['1280x720', dom720, clusters720]]) {
    assert.match(dom.gpu, /Direct3D11/i, `${resTag}: expected ANGLE D3D11`);
    assert.equal(dom.backdropFilterUsed, false, `${resTag}: backdropFilterUsed must be false`);

    for (const key of ['Q', 'V', 'E']) {
      const b = dom.buttons[key];
      assert.equal(b.text, key, `${resTag} ${key}: text mismatch`);
      assert.equal(b.hasCamKeyLblClass, true, `${resTag} ${key}: missing .cam-key-lbl`);
      assert.ok(b.svgCenterDeltaY <= 1.2, `${resTag} ${key}: |svgCenterY - btnCenterY| = ${b.svgCenterDeltaY} > 1.2`);
      assert.ok(b.labelCenterDeltaY <= 1.2, `${resTag} ${key}: |labelCenterY - btnCenterY| = ${b.labelCenterDeltaY} > 1.2`);
      assert.ok(b.svgToLabelDeltaY <= 1.2, `${resTag} ${key}: |svgCenterY - labelCenterY| = ${b.svgToLabelDeltaY} > 1.2`);

      // Inner clearances >= 4px top/bottom, >= 5px left/right
      assert.ok(b.clearances.svgTop >= 4, `${resTag} ${key}: svgTop=${b.clearances.svgTop} < 4`);
      assert.ok(b.clearances.svgBottom >= 4, `${resTag} ${key}: svgBottom=${b.clearances.svgBottom} < 4`);
      assert.ok(b.clearances.svgLeft >= 5, `${resTag} ${key}: svgLeft=${b.clearances.svgLeft} < 5`);
      assert.ok(b.clearances.svgRight >= 5, `${resTag} ${key}: svgRight=${b.clearances.svgRight} < 5`);
      assert.ok(b.clearances.lblTop >= 4, `${resTag} ${key}: lblTop=${b.clearances.lblTop} < 4`);
      assert.ok(b.clearances.lblBottom >= 4, `${resTag} ${key}: lblBottom=${b.clearances.lblBottom} < 4`);
      assert.ok(b.clearances.lblLeft >= 5, `${resTag} ${key}: lblLeft=${b.clearances.lblLeft} < 5`);
      assert.ok(b.clearances.lblRight >= 5, `${resTag} ${key}: lblRight=${b.clearances.lblRight} < 5`);
    }

    // SVG viewBox & dimensions on Q and E + ordering assertions
    for (const key of ['Q', 'E']) {
      const b = dom.buttons[key];
      assert.equal(b.viewBox, '0 0 16 16', `${resTag} ${key}: viewBox`);
      assert.equal(b.svgAttrW, '13', `${resTag} ${key}: width attr`);
      assert.equal(b.svgAttrH, '13', `${resTag} ${key}: height attr`);
      assert.ok(Math.abs(b.svgRect.width - 13) <= 0.5, `${resTag} ${key}: svgRect.width=${b.svgRect.width}`);
      assert.ok(Math.abs(b.svgRect.height - 13) <= 0.5, `${resTag} ${key}: svgRect.height=${b.svgRect.height}`);

      // Pixel cluster checks
      const pc = clust[key];
      assert.equal(pc.edgeClippedPixels, 0, `${resTag} ${key}: clipped pixels near button border=${pc.edgeClippedPixels}`);
      assert.equal(pc.clusterCount, 2, `${resTag} ${key}: expected 2 separated bright clusters, got ${pc.clusterCount}`);
      assert.ok(pc.clusterGapPx >= 2, `${resTag} ${key}: clusterGapPx=${pc.clusterGapPx} < 2`);
      assert.ok(pc.comYDeltaPx <= 1.8, `${resTag} ${key}: cluster vertical CoM delta=${pc.comYDeltaPx} > 1.8`);
    }
    assert.ok(
      dom.buttons.Q.svgRect.right + 3 <= dom.buttons.Q.labelRect.left,
      `${resTag} Q: svgRect.right + 3 > labelRect.left`
    );
    assert.ok(
      dom.buttons.E.labelRect.right + 3 <= dom.buttons.E.svgRect.left,
      `${resTag} E: labelRect.right + 3 > svgRect.left`
    );
  }

  assert.ok(Math.abs(yawAfterQ - yaw0) > 0.1, 'Q button click must rotate camera left');
  assert.ok(Math.abs(yawAfterE - yawAfterQ) > 0.1, 'E button click must rotate camera right');

  console.log('[fix1-cam-qe-buttons] PASS');
} finally {
  await browser?.close();
  server.close();
}
