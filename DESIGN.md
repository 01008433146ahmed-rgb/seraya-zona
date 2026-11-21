# GREY ZONE 2026 (`СЕРАЯ ЗОНА`) — Design System, UX Standard & Beginner Audit

> **Release Target:** Offline-First VK Play Release Candidate (Native ES6, Zero CDN, 60 FPS).
> **Product Standard:** **"Тест сестры и новичка с VK Play"** — a person with zero military terminology or wargame background MUST understand every button, unit, icon, and click response within seconds without losing tactical depth for veteran players.

---

## 1. Non-Negotiable Architecture & Performance Laws

1. **Pure Core Immutability (`src/core/`):**
   - `git diff src/core/` MUST remain **0 bytes** for all visual, UX, audio, 3D WebGL, persistence, and packaging work.
   - All undo snapshots, beginner hints, talking clicks, 3D strike rendering, and progression storage live strictly in `src/view/`, `src/main.js`, `src/i18n.js`, `index.html`, `styles/main.css`, and `tools/`.
2. **100% Offline Autonomy (VK Play Ready):**
   - **Zero** external URLs, CDNs, Google Fonts, external scripts, or remote images.
   - System monospace / sans font stacks only; procedural Canvas 2D / WebGL / WebAudio assets only.
   - Must boot and run at 60 FPS from any local HTTP server or VK Play WebView with no internet connection.
3. **60 FPS Tactical Map Budget (`< 8 ms/frame`):**
   - **ZERO** calls to `ctx.filter`, `getImageData`, `putImageData`, or `shadowBlur` inside the 2D tactical map render loop (`src/view/*.js`).
   - All 2.5D terrain, biome props, garrison overlays, and 26 unit sprites are pre-baked into 2× supersampled offscreen atlases (`src/view/hdAssets.js`).
   - **3D WebGL Strike Engine (`src/view/webglStrikeEngine.js`)** renders ONLY during active FPV / missile / cutaway strike playback and sleeps/halts immediately when overlays close (with automatic 2D Canvas fallback if WebGL is unavailable).
4. **100% RU / EN Localization Parity:**
   - Every key in `I18N.ru` MUST exist in `I18N.en` and vice versa (`missingEn === 0`, `missingRu === 0`).

---

## 2. Visual Design System & Tactical Color Coding

### Surface & Typography Palette
- **Command Tablet Base:** Deep slate `#090e15` / `#0f1620`, hairline borders `rgba(148, 163, 184, 0.28)`.
- **Readable Body Contrast:** Primary text `#f1f5f9`, secondary `#cbd5e1`, muted `#94a3b8` (minimum readable size `11px` for interactive labels, `12–13.5px` for instructions).
- **Responsive Breakpoints Verified:** `1920×1080`, `1440×900`, `1366×768`, `1280×720` (zero horizontal overflow, zero HUD overlap, zero clipped bottom bars).

### Strict Battlefield Contour & Highlight Color Code

| Color | Hex / RGBA | Meaning on Tactical Map |
| :--- | :--- | :--- |
| **Emerald Green** | `#22c55e` / `#4ade80` | **Reachable Move Tile** — where the selected squad can walk/drive right now in this turn. |
| **Amber / Gold** | `#f59e0b` / `#fbbf24` | **Fire-from-Here Range / Active Selection** — targets you can strike immediately from the current tile, plus active Advisor guidance. |
| **Dashed Cyan / Amber** | `rgba(56, 189, 248, 0.72)` (dashed) | **Max Tactical Depth / Indirect Reach** — extended sensor/weapon envelope, move-then-strike reach, or recon flight path. |
| **Crimson Red** | `#ef4444` / `#dc2626` | **Breached Node / Kill Threat / Danger Zone** — destroyed armor/strongpoint sector ("Battleships" X-Ray), lethal line-of-fire warning, enemy targets. |
| **Violet / Purple** | `#a855f7` / `#c084fc` | **EW Jammer Dome & Radio Intercept (SIGINT)** — jamming zone that drops enemy radio drones, plus radio bearing arcs through fog of war. |
| **Sky Cyan** | `#38bdf8` | **Friendly Supply & Optics** — HQ / Supply Truck resupply aura, fiber-optic cable link (immune to EW), satellite/recon scan. |

---

## 3. Plain Human Language Standard (Zero Unexplained Acronyms)

In **Beginner Hints Mode (`ПОДСКАЗКИ НОВИЧКА: ВКЛ` — ON by default)**, NO military abbreviation may appear without an immediate plain-language label or hover/inline explanation:

| Raw Term | Count in `I18N.ru` (Audit) | Plain Human Russian Explanation | Plain Human English Explanation |
| :--- | :---: | :--- | :--- |
| `ОЗ` | 2 | **Прочность отряда** (здоровье / запас прочности) | **Squad Health** (durability / HP) |
| `ОД` | 35 | **Шаги в этот ход** (очки действий на движение и выстрел) | **Steps This Turn** (action points for move & attack) |
| `БК` | 23 | **Запас выстрелов** (боекомплект — пополняется грузовиком) | **Shots Left** (ammo — refilled by Supply Truck) |
| `Дал` | 2 | **Дальность выстрела** (на сколько клеток достаёт) | **Attack Range** (how many tiles it reaches) |
| `Урн` | 1 | **Сила удара** (сколько прочности снимает) | **Attack Power** (damage dealt per hit) |
| `КП` | 39 | **Главный Штаб** (потеряете его — проиграете бой) | **Main HQ** (lose it and you lose the battle) |
| `ПТРК` | 17 | **Противотанковая ракета** (бьёт танки издалека по прямой линии) | **Anti-Tank Missile** (destroys tanks far away in a straight line) |
| `РЭБ` | 68 | **Глушилка связи** (роняет вражеские радиодроны под своим куполом) | **Signal Jammer** (drops enemy radio drones under its dome) |
| `РЭР` | 19 | **Радиоперехват** (видит сквозь туман, откуда враг пускает дроны и где глушилка) | **Radio Scanner** (sees through fog where enemy drones launch & jammers hide) |
| `РСЗО` | 9 | **Реактивный залп по площади** (накрывает сразу несколько клеток) | **Rocket Barrage** (hits multiple tiles at once) |
| `ДЗ` | 5 | **Динамическая защита** (взрывные кирпичики на броне танка, спасающие от 1-го удара) | **Reactive Armor** (explosive bricks on tank armor that absorb the 1st hit) |
| `ВЛД` | 4 | **Лоб корпуса** (самая толстая передняя броня) | **Front Hull Armor** (thickest front plate) |
| `МТО` | 4 | **Двигатель в корме** (слабая задняя часть — подбитый танк теряет ход) | **Rear Engine Bay** (weak rear — slows or immobilizes the tank) |
| `AOE` | 4 | **Удар по площади** (задевает соседние клетки и рушит дома) | **Area Blast** (splashes nearby tiles & collapses buildings) |
| `FLIR` | 11 | **Тепловизор** (подсвечивает горячие цели в темноте и тумане) | **Thermal Camera** (highlights warm targets in night & fog) |
| `PiP` | 3 | **Мини-окно камеры** (маленький экран подлёта дрона в углу) | **Corner Cam** (compact drone dive window in the corner) |
| `БПЛА` | 23 | **Беспилотник (дрон)** — разведка или точный удар сверху | **Drone (UAV)** — scouts fog or strikes armor from above |
| `ОБТ` | 2 | **Основной танк** — тяжёлая броня, боится дронов и ракет сверху | **Main Battle Tank** — heavy armor, vulnerable to top-attack drones/missiles |
| `КР` | 8 | **Крылатая ракета штаба** — точечный удар по тылу врага | **HQ Cruise Missile** — precision strike on enemy rear targets |
| `FPV (Оптоволокно)` | — | **Дрон на проводе** (летит на тонком кабеле — его НЕ берёт ни одна глушилка!) | **Fiber-Optic Drone** (flies on a thin cable — immune to ALL jammers!) |

---

## 4. Zero-Silent-Click Law ("Говорящие клики")

A player MUST NEVER click the map or UI and get silence. Every invalid action must immediately produce a friendly tooltip/toast at the cursor with **why it didn't work** + **what to do next**:

1. **No unit selected -> click terrain/enemy:** *"Сначала нажмите на свой синий отряд — подсветится, куда он может пойти (зелёные клетки) и выстрелить (жёлтые)."*
2. **Tile too far for current AP:** *"Туда за один раз не дойти: выберите зелёную клетку поближе, а на следующем ходу дойдёте дальше."*
3. **Impassable terrain (water / building for vehicles / occupied tile):** Explain specifically why that chassis cannot enter that tile (e.g., vehicles stay on roads/ground; infantry can fortify buildings).
4. **Enemy out of range:** *"Враг слишком далеко (нужно ещё X кл.). Сначала подвиньте отряд в зелёную зону ближе к цели."*
5. **Direct-fire Line of Sight blocked by building/terrain (Tank / ATGM / APC):** *"Мешает здание на линии выстрела! Танк стреляет только по прямой — обойдите дом сбоку или ударьте сверху дроном / миномётом."*
6. **Unit has `0` steps left (`ap <= 0` or already acted):** *"Этот отряд уже выполнил задачу в этом ходу и отдыхает. Выберите другой отряд с зелёной меткой или нажмите красную кнопку «Конец хода» сверху."*
7. **Unit has `0` shots left (`ammo === 0`):** *"Закончились боеприпасы! Подведите к этому отряду Грузовик снабжения на соседнюю клетку и нажмите «Пополнить»."*
8. **Radio drone targeting inside enemy EW jammer dome:** Honest plain-language warning BEFORE spending the attack (*"Осторожно: цель под куполом вражеской глушилки! Обычный радиодрон собьют — используйте Дрон на проводе (оптоволокно) или уничтожьте глушилку."*).
9. **Trying to rush enemy HQ with non-assault / non-capturing unit or clicking static HQ to move:** Plain-language explanation of HQ role and which squad can move/assault it.
10. **Hovering a move tile under enemy direct fire or EW dome:** Live cursor danger tag (*"ОПАСНО: клетка под прицелом вражеского танка!"* / *"ЗОНА ГЛУШИЛКИ: радиодрон здесь ослепнет!"*).

---

## 5. Full Codebase UX & Blind-Spot Audit (Pre-Phase 2 Baseline)

### Audited Areas & Identified Gaps
1. **Title Screen (`index.html`, `src/view/ui.js`):**
   - Campaign tab opens by default; a brand-new player sees 7 intense war scenarios (Kyiv, Bakhmut, Avdiivka) before realizing there is a gentle 3-lesson Tutorial tab.
   - No visible mission completion checkmarks or 1–3 star tactical ratings yet (`localStorage` progression missing).
   - No direct "30-Second Cheat Sheet" button on the Title Screen.
2. **Active Battle Top Bar & Guidance (`index.html`, `src/view/ui.js`, `src/main.js`):**
   - Top bar uses raw military labels (`КП: 450/450`, `РЭР/РЭБ`, `ОПТИКА БПЛА`, `Справка`).
   - No dedicated `ПОДСКАЗКИ НОВИЧКА: ВКЛ/ВЫКЛ` toggle.
   - No turn-rhythm status bar explaining *"YOUR TURN: X squads left -> Pick glowing squad -> Green = move, Amber = shoot"* and no pulsing prompt on `Конец хода` once all combat squads have acted.
   - Clicking `Конец хода` with idle combat squads in enemy contact ends the turn immediately without a safety confirmation.
   - No safe `Отменить шаг (Z)` button for accidental misclicks before scouting/combat.
3. **Unit Inspector & Tile Tooltip (`src/view/ui.js`):**
   - Displays `ОЗ`, `ОД`, `БК`, `Дал`, `Урн` without plain-language expansion.
   - Missing visual 2-row **"КТО КОГО БЬЁТ"** ("Силён против" / "Боится") block with clear unit-role badges on both Inspector and map hover card.
4. **Help / Tutorial Flow (`index.html`, `src/view/ui.js`, `src/view/renderer.js`):**
   - `#btn-help` opens a plain text-only `#tutorial-modal` with 4 dry paragraphs instead of a rich visual **«Шпаргалка за 30 секунд»** with 2.5D illustrated cards.
   - Lessons 1–3 have a top guide banner, but lack numbered animated on-map beacons (`ШАГ 1: Нажмите сюда`, `ШАГ 2: Наведите и ударьте`) pointing directly to tiles for the first 15 seconds.
5. **Strike Camera & Impact Cutaway (`src/view/renderer.js`, `src/view/impactCutaway.js`, `src/view/hdAssets.js`):**
   - Currently uses 2D wireframe/iso-box drawing; Phase 5 will upgrade FPV/cruise missile dive & armor-breach cutaway to a true offline **3D WebGL Strike Engine (`src/view/webglStrikeEngine.js`)** with faceted 3D vehicles/strongpoints, perspective attack angles, flying 3D ERA bricks/tracks/sparks, and automatic 2D fallback, plus crisper 24-unit HD miniatures in `hdAssets.js`.
6. **VK Play Distribution (`tools/build_vkplay.mjs`):**
   - No automated clean-packaging script into `dist/` with offline URL verification yet (Phase 6).

---

## 6. Phased Implementation Map

- **Phase 1:** `DESIGN.md` + complete acronym/UX blind-spot audit *(current)*.
- **Phase 2:** Beginner Mode toggle, plain-language glossary & tooltips everywhere, 2-row "Who Beats Whom" card block, and visual 2.5D «Шпаргалка за 30 секунд» modal.
- **Phase 3:** Talking Clicks (zero silent clicks), Turn-Rhythm Guide Bar + End-Turn Glow & Idle-Squad Safety Guard, Danger/EW hover warnings, and safe `Отменить шаг (Z)` snapshot guard.
- **Phase 4:** New-Player Hero Banner on Title Screen ("Впервые в игре? 3 урока по 3 минуты"), numbered animated on-map beacons (`ШАГ 1` / `ШАГ 2`) in Tutorials & Campaign Turn 1, and crisp 2-line Advisor formatting (**ЧТО НАЖАТЬ** / *зачем в бою*).
- **Phase 5:** Local zero-CDN **3D WebGL Strike Engine** (`webglStrikeEngine.js`) integrated into FPV/missile dive + 3D Armor Breach Cutaway (with automatic 2D fallback & idle sleep) + HD miniature detail upgrade across all 26 units in `hdAssets.js`.
- **Phase 6:** Fault-tolerant `localStorage` progression (completed missions, 1–3 star ratings, persisted user settings) + autonomous VK Play release packager (`tools/build_vkplay.mjs` -> `dist/`).
- **Phase 7:** 3-iteration live browser exam as a complete newbie across all screens, intentional rookie mistakes, `1920×1080` / `1366×768` / `1280×720`, and `RU ↔ EN`.
- **Phase 8:** Final regression suite (`coach_winrate_test.mjs`, `night_sim.mjs`, 20-cycle leak test, 0-external-URL `dist/` build, `< 8 ms` benchmark) and morning report.
