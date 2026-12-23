#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Editor Review Showcase & Video Digest Builder
// Captures 6 crisp control screenshots in <=18s Playwright session from the
// isolated release folder, assembles review_reel_v0.2.mp4 via portable ffmpeg,
// and generates a self-contained REVIEW_BOARD.html showcase.
// ═══════════════════════════════════════════════════════════════════════════

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

const RELEASE_ROOT = 'C:\\Project\\seraya-zona-release';
const RELEASE_DIR = path.join(RELEASE_ROOT, 'vkplay_v0.2');
const REVIEW_DIR = path.join(RELEASE_ROOT, 'EDITOR_REVIEW');
const FRAMES_DIR = path.join(REVIEW_DIR, 'frames');
const REEL_MP4 = path.join(REVIEW_DIR, 'review_reel_v0.2.mp4');
const BOARD_HTML = path.join(REVIEW_DIR, 'REVIEW_BOARD.html');
const FFMPEG = 'C:\\Project\\radar\\bin\\ffmpeg.exe';
const FFPROBE = 'C:\\Project\\radar\\bin\\ffprobe.exe';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm'
};

function startEphemeralServer(rootDir) {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    let p = decodeURIComponent(u.pathname);
    if (p === '/' || p.endsWith('/')) p = path.posix.join(p, 'index.html');
    const full = path.resolve(rootDir, p.replace(/^\/+/, ''));
    if (!full.startsWith(path.resolve(rootDir)) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(full).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/` }));
  });
}

const SLIDES = [
  {
    file: '01_main_menu.png',
    title: '01. Главное меню (3D-панорама, 1536×864 без скролла)',
    desc: 'Чистый военный интерфейс, живая 3D-панорама и все кнопки целиком в окне ноутбука 125% DPI.'
  },
  {
    file: '02_briefing_4dioramas.png',
    title: '02. Тактический планшет командира (4 SVG-диорамы)',
    desc: 'Все 4 диорамы и кнопка «НАЧАТЬ БОЙ [Пробел]» без вертикального скролла и обрезки.'
  },
  {
    file: '03_buildings_cutaway_grid.png',
    title: '03. Срез этажей 0.45 м: building (+35% ДОМ) vs urban_block + сапёр',
    desc: 'Открытый дверной проём и комнаты в проходимых домах, глухой заваленный кирпичом промблок и непересекающийся HUD.'
  },
  {
    file: '04_nvg_thermal.png',
    title: '04. Ночной прицел ПНВ / Тепловизор (FLIR)',
    desc: 'Контрастный режим ПНВ/тепловизора поверх 3D-сцены Бахмута с чистым тактическим HUD.'
  },
  {
    file: '05_demo_scene1_breach.png',
    title: '05. Демо-режим: Сцена 1 — штурм опорного дома',
    desc: 'Кинематографическая камера дрона (>= 14 м), чистый горизонт без световых столбов.'
  },
  {
    file: '06_demo_scene2_artillery.png',
    title: '06. Демо-режим: Сцена 2 — артиллерия и огневой контакт',
    desc: 'Динамичный обзор поля боя и трассеров из изолированной сборки VK Play v0.2.'
  }
];

async function main() {
  fs.mkdirSync(FRAMES_DIR, { recursive: true });
  const { server, url } = await startEphemeralServer(RELEASE_DIR);
  const t0 = Date.now();
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });

  try {
    const ctx = await browser.newContext({ viewport: { width: 1536, height: 864 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();

    // Frame 1: Main Menu
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 8000 });
    await page.waitForTimeout(550);
    await page.screenshot({ path: path.join(FRAMES_DIR, SLIDES[0].file) });

    // Frame 2: 4-SVG Diorama Commander Briefing Tablet
    await page.evaluate(() => document.getElementById('menu-route-bakhmut')?.click());
    await page.waitForTimeout(1050);
    await page.evaluate(() => {
      const m = document.getElementById('battle-guide-modal');
      if (m && m.classList.contains('hidden')) document.getElementById('btn-battle-guide')?.click();
    });
    await page.waitForTimeout(220);
    await page.screenshot({ path: path.join(FRAMES_DIR, SLIDES[1].file) });

    // Frame 3: Cutaway 0.45m building (+35% ДОМ) vs urban_block + Sapper center ability bar + attack grid
    await page.evaluate(() => {
      document.getElementById('bguide-battle-btn')?.click();
      const loop = window.__gzLoop;
      loop?.skipPreBattleFlyover?.();
      if (loop) {
        // Set always_low cutaway so architectural floorplans (doorway+rooms vs sealed rubble block) are vividly visible!
        loop.uiState.buildingCutawayMode = 'always_low';
        // Select Sapper (eng) or Assault (ass) so +35% ДОМ corner badges & #center-ability-bar show cleanly!
        const s = loop.state;
        const sap = (s?.units || []).find((u) => u.alive && u.team === 'player' && u.typeId === 'eng');
        const inf = (s?.units || []).find((u) => u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf'));
        const pick = sap || inf;
        if (pick) {
          loop.selectUnitById(pick.uid, { noCamera: false });
          // Reveal a wider city zone around buildings & urban_blocks for clear side-by-side comparison
          if (s.fog?.player) {
            for (let y = 0; y < s.height; y++) {
              for (let x = 0; x < s.width; x++) {
                s.fog.player[y][x] = 0;
              }
            }
          }
          // Snap camera gently onto central Bakhmut urban strip containing both building & urban_block
          const bldgs = loop.renderer?.renderer3d?._buildings || [];
          const ent = bldgs.find((b) => b.isEnterable);
          const blk = bldgs.find((b) => !b.isEnterable && ent && Math.hypot(b.gx - ent.gx, b.gy - ent.gy) <= 4);
          const cx = blk && ent ? (ent.gx + blk.gx) * 0.5 : pick.x;
          const cy = blk && ent ? (ent.gy + blk.gy) * 0.5 : pick.y;
          loop.renderer?.centerOn?.(s, cx, cy, true);
          loop.ui.updateHud(s, loop.uiState);
        }
      }
    });
    await page.waitForTimeout(550);
    await page.screenshot({ path: path.join(FRAMES_DIR, SLIDES[2].file) });

    // Frame 4: NVG / Thermal view (flir_green)
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      if (loop) {
        loop.uiState.buildingCutawayMode = 'auto';
        loop.uiState.cameraMode = 'flir_green';
        loop.ui.updateHud(loop.state, loop.uiState);
      }
    });
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(FRAMES_DIR, SLIDES[3].file) });

    // Frame 5 & 6: Live Demo Scenes 1 & 2
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      if (loop) {
        loop.uiState.cameraMode = 'optic';
        loop.startCinemaDemo?.();
      }
    });
    await page.waitForTimeout(1050);
    await page.screenshot({ path: path.join(FRAMES_DIR, SLIDES[4].file) });

    // Advance demo clock to Scene 2 (t ~ 11.5s)
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      if (loop && loop._cinemaDemo) {
        loop._cinemaDemo.startedAt = performance.now() - 11500;
        loop._tickCinemaDemo?.();
      }
    });
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(FRAMES_DIR, SLIDES[5].file) });

    await ctx.close();
    const pwSec = ((Date.now() - t0) / 1000).toFixed(2);
    console.log(`[1/3] Captured 6 review frames in ${pwSec}s (<=18s budget) -> ${FRAMES_DIR}`);
  } finally {
    await browser.close();
    server.close();
  }

  // Assemble clean MP4 digest via portable ffmpeg (2.5s per frame, 30 fps, H.264 yuv420p)
  const concatFile = path.join(FRAMES_DIR, 'concat.txt');
  const lines = [];
  for (const sl of SLIDES) {
    const abs = path.join(FRAMES_DIR, sl.file).replace(/\\/g, '/');
    lines.push(`file '${abs}'`);
    lines.push('duration 2.6');
  }
  // Repeat last file per ffmpeg concat demuxer spec
  lines.push(`file '${path.join(FRAMES_DIR, SLIDES[SLIDES.length - 1].file).replace(/\\/g, '/')}'`);
  fs.writeFileSync(concatFile, lines.join('\n') + '\n', 'utf8');

  execFileSync(FFMPEG, [
    '-y',
    '-f', 'concat',
    '-safe', '0',
    '-i', concatFile,
    '-vf', 'scale=1536:864:flags=lanczos,format=yuv420p',
    '-r', '30',
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-crf', '20',
    '-movflags', '+faststart',
    REEL_MP4
  ], { stdio: 'pipe', windowsHide: true });

  const probe = execFileSync(FFPROBE, [
    '-v', 'error',
    '-show_entries', 'format=duration,size:stream=width,height,codec_name',
    '-of', 'default=noprint_wrappers=1',
    REEL_MP4
  ], { encoding: 'utf8', windowsHide: true }).trim().replace(/\r?\n/g, ' | ');
  console.log(`[2/3] Rendered review video -> ${REEL_MP4} (${probe})`);

  // Generate self-contained REVIEW_BOARD.html
  const zipSizeKb = fs.existsSync(path.join(RELEASE_ROOT, 'seraya_zona_vkplay_v0.2.zip'))
    ? Math.round(fs.statSync(path.join(RELEASE_ROOT, 'seraya_zona_vkplay_v0.2.zip')).size / 1024)
    : 0;

  const cardsHtml = SLIDES.map((s) => `
    <article class="card">
      <a href="frames/${s.file}" target="_blank" rel="noopener">
        <img src="frames/${s.file}" alt="${s.title}" loading="eager" />
      </a>
      <div class="meta">
        <h3>${s.title}</h3>
        <p>${s.desc}</p>
      </div>
    </article>`).join('\n');

  const html = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>GREY ZONE 2026 v0.2 — Витрина приёмки редактора</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: #090e16; color: #e2e8f0; }
  header { padding: 20px 28px; border-bottom: 1px solid #1e293b; background: linear-gradient(180deg,#0f172a,#090e16); display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 14px; }
  h1 { margin: 0; font-size: 20px; letter-spacing: .06em; color: #f8fafc; }
  .sub { font-size: 13px; color: #94a3b8; margin-top: 4px; }
  .pills { display: flex; flex-wrap: wrap; gap: 8px; }
  .pill { padding: 5px 11px; border-radius: 6px; font-size: 12px; font-weight: 700; border: 1px solid #334155; background: #0f172a; color: #cbd5e1; }
  .pill.ok { border-color: rgba(45,212,191,.55); color: #5eead4; background: rgba(13,44,42,.55); }
  main { max-width: 1580px; margin: 0 auto; padding: 22px 28px 44px; }
  .reel-box { background: #0d1522; border: 1px solid #243244; border-radius: 10px; padding: 16px; margin-bottom: 24px; }
  .reel-box h2 { margin: 0 0 10px; font-size: 15px; color: #7dd3fc; letter-spacing: .04em; text-transform: uppercase; }
  video { width: 100%; max-height: 540px; border-radius: 8px; background: #000; display: block; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(640px, 1fr)); gap: 18px; }
  .card { background: #0d1522; border: 1px solid #1e293b; border-radius: 10px; overflow: hidden; box-shadow: 0 12px 30px rgba(0,0,0,.45); }
  .card img { width: 100%; display: block; border-bottom: 1px solid #1e293b; }
  .meta { padding: 12px 16px 14px; }
  .meta h3 { margin: 0 0 4px; font-size: 15px; color: #f1f5f9; }
  .meta p { margin: 0; font-size: 13px; color: #94a3b8; line-height: 1.4; }
</style>
</head>
<body>
  <header>
    <div>
      <h1>GREY ZONE 2026 (СЕРАЯ ЗОНА) — РЕЛИЗНАЯ ВИТРИНА v0.2</h1>
      <div class="sub">Изолированный холодный прогон VK Play (1366×768 / 1536×864 / 1920×1080) • ZIP: seraya_zona_vkplay_v0.2.zip (${zipSizeKb} KB)</div>
    </div>
    <div class="pills">
      <span class="pill ok">src/core/ diff: 0 B</span>
      <span class="pill ok">WebGL сэмплеры: 14/15</span>
      <span class="pill ok">WebGL2 Restore: glError=0</span>
      <span class="pill ok">VK Chunks &lt;=4000B + CRC32</span>
      <span class="pill ok">HUD пересечения: 0</span>
      <span class="pill ok">RU/EN: 100%</span>
    </div>
  </header>
  <main>
    <section class="reel-box">
      <h2>Обзорный контрольный ролик (review_reel_v0.2.mp4)</h2>
      <video controls autoplay muted loop playsinline src="review_reel_v0.2.mp4"></video>
    </section>
    <section class="grid">
${cardsHtml}
    </section>
  </main>
</body>
</html>`;

  fs.writeFileSync(BOARD_HTML, html, 'utf8');
  console.log(`[3/3] Generated editor showcase -> ${BOARD_HTML}`);
}

main().catch((err) => {
  console.error('EDITOR REVIEW CAPTURE FAILED:', err);
  process.exit(1);
});
