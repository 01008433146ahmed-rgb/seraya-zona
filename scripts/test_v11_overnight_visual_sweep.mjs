import http from 'http';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { createRequire } from 'module';

const require = createRequire('C:/Project/seraya-zona/package.json');
const { chromium } = require('playwright');

const distRoot = path.resolve('dist');
const shotDir = path.resolve('tmp/overnight_audit');
fs.mkdirSync(shotDir, { recursive: true });

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

/**
 * Minimal pure-Node PNG decoder (8-bit RGB/RGBA, non-interlaced) for exact composited screenshot pixel audit.
 */
function decodePngPixels(buf) {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) {
    throw new Error('Invalid PNG buffer');
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 6;
  const idatChunks = [];
  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    if (type === 'IHDR') {
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
    } else if (type === 'IDAT') {
      idatChunks.push(buf.subarray(dataStart, dataStart + len));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataStart + len + 4;
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Unsupported PNG format: bitDepth=${bitDepth}, colorType=${colorType}`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const out = new Uint8Array(width * height * bpp);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
  };
  let inPos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[inPos++];
    const rowOut = y * stride;
    const prevRow = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const byte = raw[inPos++];
      const a = x >= bpp ? out[rowOut + x - bpp] : 0;
      const b = y > 0 ? out[prevRow + x] : 0;
      const c = (y > 0 && x >= bpp) ? out[prevRow + x - bpp] : 0;
      let val = byte;
      if (filter === 1) val = (byte + a) & 0xff;
      else if (filter === 2) val = (byte + b) & 0xff;
      else if (filter === 3) val = (byte + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (byte + paeth(a, b, c)) & 0xff;
      out[rowOut + x] = val;
    }
  }
  return { width, height, bpp, data: out };
}

/**
 * Analyze center ROI (25%..75% W, 25%..75% H) of a composited PNG screenshot.
 * Detects pitch-black frames, washed-out frames, or flat grey wall occlusion.
 */
function analyzeCenterPixels(pngBuf) {
  const { width, height, bpp, data } = decodePngPixels(pngBuf);
  const x0 = Math.floor(width * 0.25);
  const x1 = Math.floor(width * 0.75);
  const y0 = Math.floor(height * 0.25);
  const y1 = Math.floor(height * 0.75);
  const step = 2;
  const lumas = [];
  let sumLuma = 0;
  let sumSq = 0;
  let greyBandCount = 0;
  let sampleCount = 0;

  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      const idx = (y * width + x) * bpp;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      lumas.push(luma);
      sumLuma += luma;
      sumSq += luma * luma;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (chroma <= 10 && luma >= 55 && luma <= 185) greyBandCount++;
      sampleCount++;
    }
  }
  const meanLuma = sumLuma / Math.max(1, sampleCount);
  const variance = Math.max(0, sumSq / Math.max(1, sampleCount) - meanLuma * meanLuma);
  const stdLuma = Math.sqrt(variance);
  lumas.sort((a, b) => a - b);
  const med = lumas[Math.floor(lumas.length / 2)] || 0;
  let nearMedCount = 0;
  for (let i = 0; i < lumas.length; i++) {
    if (Math.abs(lumas[i] - med) <= 7) nearMedCount++;
  }
  const flatSlabRatio = nearMedCount / Math.max(1, lumas.length);
  const greyRatio = greyBandCount / Math.max(1, sampleCount);
  return {
    meanLuma: +meanLuma.toFixed(1),
    stdLuma: +stdLuma.toFixed(1),
    flatSlabRatio: +flatSlabRatio.toFixed(3),
    greyRatio: +greyRatio.toFixed(3),
    ok: meanLuma >= 18 && meanLuma <= 240 && stdLuma >= 12 && flatSlabRatio < 0.75
  };
}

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
page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text());
});

async function launchScenario(scenarioId) {
  await page.evaluate((id) => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    localStorage.removeItem('gz_immersion_cam_v1');
    const loop = window.__gzLoop;
    loop.setImmersionCamMode(false, { immediate: true });
    loop.startMatch({
      scenarioId: id,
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
    document.getElementById('tutorial-modal')?.classList.add('hidden');
    if (loop.renderer?.isPreBattleFlyoverActive?.()) loop.skipPreBattleFlyover();
    loop.ui.updateHud(loop.state, loop.uiState);
  }, scenarioId);
  await page.waitForTimeout(550);
}

const SCENARIOS_TO_SWEEP = ['bakhmut', 'kyiv_highway_2022', 'mariupol'];
const allFindings = [];
const savedShots = [];
const globalCoverage = new Set();
let totalPositionsChecked = 0;
let totalAnglesChecked = 0;
let totalNeighborPicksChecked = 0;
let totalNeighborPickFailures = 0;

try {
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(850);

  for (const scenarioId of SCENARIOS_TO_SWEEP) {
    await launchScenario(scenarioId);

    // Discover geometric tile archetypes + available unit classes on this scenario
    const plan = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const W = s.width;
      const H = s.height;
      const isSolid = (gx, gy) => {
        if (gx < 0 || gx >= W || gy < 0 || gy >= H) return false;
        const tt = s.grid[gy]?.[gx]?.type;
        return tt === 'building' || tt === 'urban_block';
      };
      const isPassableGround = (gx, gy) => {
        if (gx < 1 || gx >= W - 1 || gy < 1 || gy >= H - 1) return false;
        const tt = s.grid[gy]?.[gx]?.type;
        return tt === 'road' || tt === 'grass' || tt === 'ruins' || tt === 'trench' || tt === 'bridge';
      };

      const found = {};
      for (let y = 2; y < H - 2; y++) {
        for (let x = 2; x < W - 2; x++) {
          const t = s.grid[y]?.[x];
          if (!t) continue;
          const tt = t.type;
          const bN = isSolid(x, y - 1);
          const bS = isSolid(x, y + 1);
          const bE = isSolid(x + 1, y);
          const bW = isSolid(x - 1, y);
          const orthoB = (bN ? 1 : 0) + (bS ? 1 : 0) + (bE ? 1 : 0) + (bW ? 1 : 0);
          const diagB = (isSolid(x - 1, y - 1) ? 1 : 0) + (isSolid(x + 1, y - 1) ? 1 : 0) + (isSolid(x - 1, y + 1) ? 1 : 0) + (isSolid(x + 1, y + 1) ? 1 : 0);
          const totalB = orthoB + diagB;

          const rN = s.grid[y - 1]?.[x]?.type === 'road';
          const rS = s.grid[y + 1]?.[x]?.type === 'road';
          const rE = s.grid[y]?.[x + 1]?.type === 'road';
          const rW = s.grid[y]?.[x - 1]?.type === 'road';
          const orthoRoad = (rN ? 1 : 0) + (rS ? 1 : 0) + (rE ? 1 : 0) + (rW ? 1 : 0);

          if (!found.open_road && tt === 'road' && totalB <= 1 && orthoRoad >= 2) {
            found.open_road = { x, y, tileType: tt, orthoB, diagB };
          }
          if (!found.intersection && tt === 'road' && orthoRoad >= 3) {
            found.intersection = { x, y, tileType: tt, orthoB, diagB };
          }
          if (!found.narrow_alley && isPassableGround(x, y) && ((bN && bS) || (bE && bW))) {
            found.narrow_alley = { x, y, tileType: tt, orthoB, diagB };
          }
          if (!found.dead_end_wall && isPassableGround(x, y) && orthoB >= 3) {
            found.dead_end_wall = { x, y, tileType: tt, orthoB, diagB };
          }
          if (!found.inner_L_corner && isPassableGround(x, y) && ((bN && bE) || (bN && bW) || (bS && bE) || (bS && bW)) && orthoB === 2) {
            found.inner_L_corner = { x, y, tileType: tt, orthoB, diagB };
          }
          if (!found.outer_corner && isPassableGround(x, y) && orthoB === 0 && diagB === 1) {
            found.outer_corner = { x, y, tileType: tt, orthoB, diagB };
          }
          if (!found.building_garrison && tt === 'building') {
            found.building_garrison = { x, y, tileType: tt, orthoB, diagB };
          }
          if (!found.ruins_garrison && tt === 'ruins') {
            found.ruins_garrison = { x, y, tileType: tt, orthoB, diagB };
          }
          if (!found.open_field_rear && tt === 'grass' && totalB === 0) {
            found.open_field_rear = { x, y, tileType: tt, orthoB, diagB };
          }
        }
      }

      // Fallback dead_end_wall: passable tile directly hugging >= 2 orthogonal + >= 2 diag buildings
      if (!found.dead_end_wall) {
        for (let y = 2; y < H - 2 && !found.dead_end_wall; y++) {
          for (let x = 2; x < W - 2 && !found.dead_end_wall; x++) {
            if (!isPassableGround(x, y)) continue;
            const orthoB = (isSolid(x, y - 1) ? 1 : 0) + (isSolid(x, y + 1) ? 1 : 0) + (isSolid(x + 1, y) ? 1 : 0) + (isSolid(x - 1, y) ? 1 : 0);
            const diagB = (isSolid(x - 1, y - 1) ? 1 : 0) + (isSolid(x + 1, y - 1) ? 1 : 0) + (isSolid(x - 1, y + 1) ? 1 : 0) + (isSolid(x + 1, y + 1) ? 1 : 0);
            if (orthoB >= 2 && orthoB + diagB >= 4) {
              found.dead_end_wall = { x, y, tileType: s.grid[y][x].type, orthoB, diagB };
            }
          }
        }
      }

      const pickByTypes = (types) => {
        const u = s.units.find((x) => x && x.alive && x.team === 'player' && x.embarkedInId === null && types.includes(x.typeId));
        return u ? { uid: u.uid, typeId: u.typeId } : null;
      };
      const units = {
        inf: pickByTypes(['inf']),
        ass: pickByTypes(['ass', 'inf']),
        armor: pickByTypes(['tnk', 'ifv', 'apc']),
        mor: pickByTypes(['mor', 'art', 'mrl']),
        uav: pickByTypes(['uav', 'rec', 'fpv_fiber', 'fpv'])
      };

      return { found, units, width: W, height: H };
    });

    console.log(`[SCENARIO ${scenarioId}] discovered archetypes:`, Object.keys(plan.found).join(', '), '| units:', JSON.stringify(plan.units));

    // Build test cases pairing each discovered geometric position with an appropriate unit class
    const matrix = [
      { archetype: 'open_road', unitKey: 'armor' },
      { archetype: 'intersection', unitKey: 'armor' },
      { archetype: 'narrow_alley', unitKey: 'ass' },
      { archetype: 'dead_end_wall', unitKey: 'inf' },
      { archetype: 'inner_L_corner', unitKey: 'ass' },
      { archetype: 'outer_corner', unitKey: 'armor' },
      { archetype: 'building_garrison', unitKey: 'inf' },
      { archetype: 'ruins_garrison', unitKey: 'mor' },
      { archetype: 'open_field_rear', unitKey: 'uav' }
    ];

    for (const entry of matrix) {
      const spot = plan.found[entry.archetype];
      const unitRef = plan.units[entry.unitKey] || plan.units.inf || plan.units.ass || plan.units.armor;
      if (!spot || !unitRef) continue;

      globalCoverage.add(entry.archetype);
      totalPositionsChecked++;

      // 1) Evaluate entry (manual V + immersion), 360° orbit sweep (4 angles), 8-neighbor picking, cutaway, eye safety, zoom ceiling, HUD overlaps, clean exit
      const res = await page.evaluate(({ spot, unitRef, archetype }) => {
        const loop = window.__gzLoop;
        const s = loop.state;
        const r = loop.renderer;
        const r3d = r.renderer3d;
        const cam = r3d.camera;
        const stepFrames = (n, dt = 45) => {
          for (let i = 0; i < n; i++) {
            r._lastFrameMs = performance.now() - dt;
            r.render(s, loop.uiState);
          }
        };

        // Ensure clean overview baseline before testing this position
        loop.setImmersionCamMode(false, { immediate: true });
        loop.exitSquadCam(true);
        cam.snapToGoal(r3d.viewW, r3d.viewH);
        const savedBefore = {
          tx: cam.targetX, ty: cam.targetY, tz: cam.targetZ,
          gx: cam.goalX, gz: cam.goalZ, yaw: cam.yaw, pitch: cam.pitch, dist: cam.distance
        };

        const u = s.units.find((x) => x && x.uid === unitRef.uid);
        if (!u) throw new Error(`Unit ${unitRef.uid} missing`);

        // Move any colliding unit off (spot.x, spot.y) cleanly
        for (const other of s.units) {
          if (other && other.alive && other.uid !== u.uid && other.x === spot.x && other.y === spot.y) {
            other.x = Math.max(0, Math.min(s.width - 1, spot.x === 0 ? 1 : 0));
            other.y = Math.max(0, Math.min(s.height - 1, spot.y === 0 ? 1 : 0));
          }
        }
        u.x = spot.x;
        u.y = spot.y;
        u.ap = Math.max(u.ap || 0, 3);
        u.entrenched = (spot.tileType === 'building' || spot.tileType === 'ruins');
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const nx = u.x + dx;
            const ny = u.y + dy;
            if (nx >= 0 && nx < s.width && ny >= 0 && ny < s.height && s.fog?.player?.[ny]) {
              s.fog.player[ny][nx] = 0;
            }
          }
        }

        // Check Immersion Mode contextual auto-entry
        loop.setImmersionCamMode(true, { silent: true });
        loop.selectUnitById(u.uid, { noCamera: true, silent: true });
        stepFrames(10, 45);
        const expectedAutoImmersion = Boolean(loop.isImmersionEligibleUnit(u) && loop.isUnitInUrbanZone(s, u));
        const actualAutoImmersion = loop.isSquadCamActive();

        // Now force manual SquadCam entry (V) so EVERY class/tile is audited in 3D SquadCam!
        if (!loop.isSquadCamActive()) {
          loop.enterSquadCam(u.uid, { silent: true });
        }
        stepFrames(18, 45);

        const checkEyeForeign = (tel) => {
          const et = tel?.eyeTile;
          if (!et) return true;
          const tt = s.grid[et.y]?.[et.x]?.type;
          const isBldg = tt === 'building' || tt === 'urban_block';
          return Boolean(isBldg && !(et.x === u.x && et.y === u.y));
        };

        // Sweep 4 orthogonal 360° orbit angles (0°, 90°, 180°, 270°) via renderer.orbit3D!
        const angleResults = [];
        const eyePositions = [];
        for (let ai = 0; ai < 4; ai++) {
          if (ai > 0) {
            r.orbit3D(Math.PI * 0.5, 0);
            stepFrames(16, 45);
          }
          const tel = r3d.getSquadCamTelemetry();
          const occluded = r3d.isUnitOccludedByBuilding(s, u.x, u.y);
          const foreign = checkEyeForeign(tel);
          eyePositions.push(tel.eye ? [...tel.eye] : [0, 0, 0]);

          // Check all 8 adjacent neighbor tiles pickability at this angle
          const neighborChecks = [];
          const W = r3d.viewW || 1280;
          const H = r3d.viewH || 720;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (dx === 0 && dy === 0) continue;
              const nx = u.x + dx;
              const ny = u.y + dy;
              if (nx < 0 || nx >= s.width || ny < 0 || ny >= s.height) continue;
              const sp = r3d.projectTileToScreen(s, nx, ny, 0.0);
              if (!sp || !sp.visible) continue;
              // Only test tiles that project clearly inside playable canvas away from HUD bars
              if (sp.x < 100 || sp.x > W - 100 || sp.y < 85 || sp.y > H - 140) continue;
              const picked = r.screenToMapTile(s, sp.x, sp.y);
              const exactMatch = Boolean(picked && picked.x === nx && picked.y === ny);
              neighborChecks.push({
                nx, ny,
                tileType: s.grid[ny]?.[nx]?.type || 'unknown',
                sx: Math.round(sp.x),
                sy: Math.round(sp.y),
                picked: picked ? { x: picked.x, y: picked.y } : null,
                exactMatch
              });
            }
          }

          angleResults.push({
            angleDeg: ai * 90,
            active: tel.active,
            phase: tel.phase,
            eyeY: +(tel.eye?.[1] || 0).toFixed(2),
            wallMode: tel.wallMode,
            cutawayCount: tel.cutawayCount || 0,
            isEyeInsideForeignBuilding: foreign,
            unitOccludedByBuilding: occluded,
            neighborTotal: neighborChecks.length,
            neighborFailed: neighborChecks.filter((c) => !c.exactMatch)
          });
        }

        // Did orbit3D actually move camera eye around unit across the 4 angles?
        let maxOrbitEyeSpread = 0;
        for (let i = 1; i < eyePositions.length; i++) {
          const d = Math.hypot(
            eyePositions[i][0] - eyePositions[0][0],
            eyePositions[i][2] - eyePositions[0][2]
          );
          if (d > maxOrbitEyeSpread) maxOrbitEyeSpread = d;
        }

        // Reset back to angle 0 for screenshot & zoom ceiling check
        r.orbit3D(Math.PI * 0.5, 0);
        stepFrames(16, 45);

        // Check HUD overlaps while in SquadCam
        const rectOf = (id) => {
          const el = document.getElementById(id);
          if (!el || el.classList.contains('hidden')) return null;
          const rc = el.getBoundingClientRect();
          return rc.width > 0 && rc.height > 0 ? rc : null;
        };
        const overlaps = (a, b) => Boolean(a && b && !(a.right <= b.left + 1 || a.left >= b.right - 1 || a.bottom <= b.top + 1 || a.top >= b.bottom - 1));
        const hudIds = ['btn-immersion-cam', 'btn-squad-cam', 'hq-strip', 'cmd-bar', 'sidebar', 'center-ability-bar', 'victory-progress-pill'];
        const hudOverlaps = [];
        for (let i = 0; i < hudIds.length; i++) {
          for (let j = i + 1; j < hudIds.length; j++) {
            if (overlaps(rectOf(hudIds[i]), rectOf(hudIds[j]))) {
              hudOverlaps.push(`${hudIds[i]}<->${hudIds[j]}`);
            }
          }
        }

        // Check roof zoom ceiling
        for (let z = 0; z < 12; z++) r.zoomBy(0.82);
        stepFrames(12, 45);
        const telZoomOut = r3d.getSquadCamTelemetry();
        // Zoom back to street level (0) for screenshot capture!
        for (let z = 0; z < 12; z++) r.zoomBy(1.22);
        stepFrames(12, 45);

        return {
          archetype,
          unitType: u.typeId,
          spot,
          expectedAutoImmersion,
          actualAutoImmersion,
          maxOrbitEyeSpread: +maxOrbitEyeSpread.toFixed(2),
          angleResults,
          zoomCeiling: {
            eyeY: +(telZoomOut.eye?.[1] || 0).toFixed(2),
            roofCeilingY: +(telZoomOut.roofCeilingY || 0).toFixed(2),
            zoomOffset: telZoomOut.zoomOffset || 0
          },
          hudOverlaps,
          savedBefore
        };
      }, { spot, unitRef, archetype: entry.archetype });

      // Capture screenshot in live SquadCam street view and run composited pixel sanity check
      const shotFile = path.join(shotDir, `${scenarioId}_${entry.archetype}_${res.unitType}.png`);
      const pngBuf = await page.screenshot({ path: shotFile });
      const pixelAudit = analyzeCenterPixels(pngBuf);
      savedShots.push(shotFile);

      // Exit SquadCam and verify clean tactical restore (maxDrift === 0)
      const exitCheck = await page.evaluate((savedBefore) => {
        const loop = window.__gzLoop;
        const s = loop.state;
        const r = loop.renderer;
        const r3d = r.renderer3d;
        const cam = r3d.camera;
        loop.setImmersionCamMode(false, { immediate: false });
        loop.exitSquadCam(false);
        for (let i = 0; i < 16; i++) {
          r._lastFrameMs = performance.now() - 45;
          r.render(s, loop.uiState);
        }
        const tel = r3d.getSquadCamTelemetry();
        const maxDrift = Math.max(
          Math.abs(cam.targetX - savedBefore.tx),
          Math.abs(cam.targetY - savedBefore.ty),
          Math.abs(cam.targetZ - savedBefore.tz),
          Math.abs(cam.goalX - savedBefore.gx),
          Math.abs(cam.goalZ - savedBefore.gz),
          Math.abs(cam.yaw - savedBefore.yaw),
          Math.abs(cam.pitch - savedBefore.pitch),
          Math.abs(cam.distance - savedBefore.dist)
        );
        return { active: tel.active, phase: tel.phase, maxDrift };
      }, res.savedBefore);

      // Aggregate assertions & record detailed defects
      const defects = [];
      if (res.actualAutoImmersion !== res.expectedAutoImmersion) {
        defects.push(`immersion_auto_mismatch(expected=${res.expectedAutoImmersion},actual=${res.actualAutoImmersion})`);
      }
      if (res.maxOrbitEyeSpread < 0.8) {
        defects.push(`orbit3D_no_rotation_in_squadcam(spread=${res.maxOrbitEyeSpread})`);
      }
      const needsCutaway = (entry.archetype === 'building_garrison' || spot.orthoB >= 2);
      let anyCutawaySeen = false;
      for (const ar of res.angleResults) {
        totalAnglesChecked++;
        totalNeighborPicksChecked += ar.neighborTotal;
        totalNeighborPickFailures += ar.neighborFailed.length;
        if (ar.cutawayCount >= 1) anyCutawaySeen = true;
        if (!ar.active || ar.phase !== 'active') defects.push(`angle_${ar.angleDeg}_inactive`);
        if (ar.isEyeInsideForeignBuilding) defects.push(`angle_${ar.angleDeg}_eye_inside_foreign_building`);
        if (ar.unitOccludedByBuilding) defects.push(`angle_${ar.angleDeg}_unit_occluded_by_building`);
        if (ar.neighborFailed.length > 0) {
          defects.push(`angle_${ar.angleDeg}_neighbor_pick_fail(${ar.neighborFailed.map((f) => `${f.nx},${f.ny}[${f.tileType}]->${f.picked ? `${f.picked.x},${f.picked.y}` : 'null'}`).join(';')})`);
        }
      }
      if (needsCutaway && !anyCutawaySeen) {
        defects.push(`missing_facade_cutaway(orthoB=${spot.orthoB})`);
      }
      if (!(res.zoomCeiling.eyeY <= res.zoomCeiling.roofCeilingY + 0.65 && res.zoomCeiling.eyeY < 10.5)) {
        defects.push(`zoom_ceiling_exceeded(eyeY=${res.zoomCeiling.eyeY},ceil=${res.zoomCeiling.roofCeilingY})`);
      }
      if (res.hudOverlaps.length > 0) {
        defects.push(`hud_overlaps(${res.hudOverlaps.join(',')})`);
      }
      if (!pixelAudit.ok) {
        defects.push(`pixel_audit_fail(mean=${pixelAudit.meanLuma},std=${pixelAudit.stdLuma},flat=${pixelAudit.flatSlabRatio})`);
      }
      if (exitCheck.active || exitCheck.phase !== 'off' || exitCheck.maxDrift > 1e-4) {
        defects.push(`exit_restore_drift(active=${exitCheck.active},maxDrift=${exitCheck.maxDrift})`);
      }

      const summary = {
        scenarioId,
        archetype: entry.archetype,
        unitType: res.unitType,
        coord: `${spot.x},${spot.y}`,
        orbitSpread: res.maxOrbitEyeSpread,
        cutawayMax: Math.max(...res.angleResults.map((a) => a.cutawayCount)),
        pixelAudit,
        exitDrift: exitCheck.maxDrift,
        defects
      };
      allFindings.push(summary);
      console.log(`[SWEEP ${scenarioId}/${entry.archetype}/${res.unitType}] ${defects.length === 0 ? 'OK' : 'DEFECT'}`, JSON.stringify(summary));
    }
  }

  const failedCases = allFindings.filter((f) => f.defects.length > 0);
  console.log('\n=== OVERNIGHT VISUAL SWEEP SUMMARY ===');
  console.log(JSON.stringify({
    scenarios: SCENARIOS_TO_SWEEP,
    archetypesCovered: [...globalCoverage],
    totalPositionsChecked,
    totalAnglesChecked,
    totalNeighborPicksChecked,
    totalNeighborPickFailures,
    screenshotsSaved: savedShots.length,
    screenshotDir: shotDir,
    failedCount: failedCases.length,
    pageErrorsCount: pageErrors.length,
    consoleErrorsCount: consoleErrors.length
  }, null, 2));

  if (failedCases.length > 0 || pageErrors.length > 0 || consoleErrors.length > 0) {
    console.error('[FAILED CASES]', JSON.stringify(failedCases, null, 2));
    if (pageErrors.length) console.error('[PAGE ERRORS]', pageErrors);
    if (consoleErrors.length) console.error('[CONSOLE ERRORS]', consoleErrors);
    process.exitCode = 1;
  } else {
    console.log('[test_v11_overnight_visual_sweep] 100% PASS — 0 defects, 0 pageErrors, 0 consoleErrors!');
  }
} finally {
  await browser.close();
  server.close();
}
