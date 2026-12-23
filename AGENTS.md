# GREY ZONE 2026 (`СЕРАЯ ЗОНА`) — Agent Architecture & Engineering Guide

This repository contains the modular ES6 architecture for **GREY ZONE 2026 (`СЕРАЯ ЗОНА`)**, a modern combined-arms tactical turn-based war simulator.

---

## 1. Repository Layout

```text
seraya-zona/
├── AGENTS.md                 # This architectural guide & interface contracts
├── game.backup.html          # IMMUTABLE reference backup of monolithic v3 (NEVER modify/delete)
├── index.html                # Primary entry point (loads ES6 modules + tactical HUD shell)
├── game.html                 # Alternate/direct entry point to the modular game
├── styles/
│   └── main.css              # Tactical military command-tablet UI styles
└── src/
    ├── i18n.js               # RU / EN localization dictionary & t(lang, key, params)
    ├── main.js               # App bootstrap, DOM wiring, turn loop, animation orchestration
    ├── core/                 # PURE SIMULATION ENGINE (Server-ready, Node/WebSocket compatible)
    │   ├── config.js         # Immutable game rules, 25 unit types, 7 scenarios, weather, factions
    │   ├── state.js          # JSON-serializable state factory, Mulberry32 PRNG, pure helpers
    │   ├── map.js            # Isometric math, scenario map generators, elevation, LOS, BFS/Dijkstra, fog
    │   ├── units.js          # Unit instantiation, placement, XP/traits, supply, SIGINT/RER bearings
    │   ├── combat.js         # Deterministic combat prediction/resolution, EW jamming, AOE, mines, HQ strikes
    │   └── ai.js             # Deterministic 3-level AI commander (easy / medium / hard)
    └── view/                 # BROWSER PRESENTATION LAYER (Canvas / Web Audio / DOM)
        ├── renderer.js       # Isometric 2D canvas renderer, vector sprites, shadows, VFX, weather, minimap
        ├── sound.js          # Web Audio API procedural SFX synthesis
        └── ui.js             # Title/scenario selector, briefing, army builder, HUD, inspector, i18n binding
```

---

## 2. Hard Architectural Rules

1. **Zero External Dependencies / Zero Bundlers**
   - Native ES6 modules only (`<script type="module">`).
   - Do **not** use npm packages, webpack, vite, TypeScript, CDNs, external fonts, or external image files.
   - Served directly over local HTTP (e.g., `http://127.0.0.1:8765/`).

2. **Strict `src/core/` Purity Rule (Node / PvP Server Ready)**
   - **ZERO** DOM or browser globals (`document`, `window`, `navigator`, `HTMLElement`, `CanvasRenderingContext2D`, `AudioContext`).
   - **ZERO** `setTimeout` / `setInterval` / `requestAnimationFrame`.
   - **100% Deterministic:** NEVER call `Math.random()` or `Date.now()` in `src/core/`. Always use `nextRand(state)` / `nextRandInt(state, min, max)` from `src/core/state.js`.
   - **100% JSON-Serializable State:** `state` MUST round-trip cleanly through `JSON.stringify` / `JSON.parse` (`serializeState` / `deserializeState`). Never store `Set`, `Map`, class instances, functions, or circular references (for example, tiles never hold a `unit` object pointer — query units via `getUnitAt(state, x, y)` or `getUnitById(state, uid)`).
   - **ZERO Hardcoded UI Strings:** `src/core/` must NEVER contain hardcoded Russian or English display strings. Always reference dictionary keys (e.g., `'unit.fpv_fiber.name'`, `'summary.attacked'`); `src/view/` resolves display text via `t(state.lang, key, params)`.

3. **Vector Canvas Sprites Only (No Broken OS Emoji)**
   - Never rely on Unicode emoji for unit portraits or critical HUD icons; draw procedural Canvas 2D vector sprites (`renderer.js`) and CSS/canvas tactical badges.

4. **`game.backup.html` Immutability**
   - Keep `game.backup.html` strictly read-only as historical gameplay/visual reference.

---

## 3. Token-Saving Agent Workflow Rule

To keep context focused and avoid wasted tokens:
- Read **ONLY** `AGENTS.md` plus the **1–3 target files** directly relevant to your task (the module you are writing/editing and its direct upstream contract).
- **Do NOT** scan unrelated files, full transcripts, or `game.backup.html` unless explicitly required to port a specific behavior.

---

## 4. Phase A Interface Contracts

### `src/i18n.js`
- `DEFAULT_LANG` (`'ru'`)
- `SUPPORTED_LANGS` (`['ru', 'en']`)
- `I18N` (`{ ru: Record<string, string>, en: Record<string, string> }`)
- `t(lang, key, params = {}) => string` — supports `{placeholder}` interpolation and falls back cleanly.

### `src/core/config.js`
- `GAME_CONSTANTS` — numeric constants (`TILE_W: 64`, `TILE_H: 32`, AP costs, combat/supply multipliers, `VETERAN_XP_THRESHOLDS`, etc.).
- `AI_DIFFICULTIES` — `{ easy, medium, hard }`.
- `PHASES` — ordered array of 4 phases: `0: recon`, `1: fire`, `2: maneuver`, `3: engineer`.
- `FACTIONS` — `{ blue, red }` with asymmetric `modifiers` (`visionBonus`, `precisionBonus`, `supplyRange`, `armorBonus`, `artilleryBonus`, `ewRadiusBonus`, `counterBatteryBonus`).
- `CHASSIS` — `{ foot, wheeled, tracked, air_low, air_high, naval }`.
- `CONTROL_LINKS` — `{ radio, fiber_optic, autonomous, satellite, crew }`.
- `WARHEADS` — `{ top_attack, kinetic, he_area, emp_jam, small_arms, recon }`.
- `WEATHER` — `{ clear, mud_thaw, winter_frost, fog_wind }`.
- `TERRAIN` — `{ grass, forest, road, bridge, building, ruins, crater, trench, bunker, minefield, water }`.
- `UNIT_STATUSES` — `{ combat_ready, suppressed, immobilized, out_of_supply }`.
- `VETERAN_TRAITS` — `{ uav_master, atgm_ace, urban_stalker, iron_commander, deadeye_gunner, counter_battery, sapper_expert }`.
- `UNIT_TYPES` — keyed object of 25 units (all 22 original units + `fpv_fiber`, `rer_station`, `supply_truck`), plus `UNIT_LIST` (array) and `getUnitType(typeId)`.
  - Each unit template defines: `id`, `faction` (`'blue' | 'red' | 'both'`), `category`, `cost`, `hp`, `ap`, `range`, `minRange`, `damage`, `aoe`, `vision`, `chassis`, `controlLink`, `signature: { thermal, radioEmit, stealth }`, `ammo`, `battery`, `warhead`, `spriteType`, `counters`, `nameKey`, `descKey`, plus capability metadata (`abilities`, `armor`, `ewRadius`, `reconRadius`, `rerRadius`, `supplyRadius`, `resupplyCharges`, `oneShot`, `staticObj`).
- `HQ_SUPPORT` — `{ hq_satellite, hq_artillery, hq_missile }`.
- `SCENARIOS` — ordered array of 7 scenarios (`kyiv_highway_2022` flagship first, plus `bakhmut`, `avdiivka`, `dnipro`, `mariupol`, `trench_defense`, `free_battle`), plus `SCENARIO_MAP` and `getScenarioById(id)`.

### `src/core/state.js`
- `ACTION_MODES` — supported UI/command modes (`'normal'`, `'hq_satellite'`, `'hq_artillery'`, `'hq_missile'`, `'paratroop'`, `'embark'`, `'engineer_trench'`, `'engineer_bunker'`, `'engineer_mine'`, `'engineer_fort'`, `'engineer_disarm'`, `'engineer_repair'`, `'repair'`, `'resupply'`).
- `createInitialState(options = {}) => state` — creates a complete, serializable state (`grid`, `elevation`, `width`, `height`, `weather`, `scenarioId`, `scenario`, `playerFaction`, `aiFaction`, `aiDifficulty`, `lang`, `turn`, `phase`, `activeTeam`, `units`, `supplyNodes`, `ewZones`, `rerBearings`, `fog`, `spottedTiles`, `hqSupport`, `selectedUnitId`, `hoverTile`, `activeActionMode`, `pendingCombat`, `highlights`, `turnSummary`, `over`, `winner`, `winReasonKey`, `stats`, `rngSeed`).
- `nextRand(state) => number` / `nextRandInt(state, min, max) => number` — seeded Mulberry32 PRNG.
- `serializeState(state) => string` / `deserializeState(json) => state` / `cloneState(state) => state`.
- Pure query/mutator helpers & `GameState` bundle: `isInBounds`, `getTile`, `getElevation`, `getUnitById`, `getUnitAt`, `getAliveUnits`, `getSelectedUnit`, `setSelectedUnit`, `setHoverTile`, `setActionMode`, `setPhase`, `clearHighlights`, `addSummaryEvent`, `clearTurnSummary`.

---

## 5. Planned Downstream Module Responsibilities

- **`src/core/map.js`**: Map generators (`highway_ambush`, `urban`, `industrial`, `river`, `siege`, `defense`, `random`), isometric projection helpers (`isoToScreen` / `screenToIso` using `GAME_CONSTANTS.TILE_W/H`), elevation generation, line-of-sight (`hasLos`), weather-adjusted movement costs & mud bogging checks, reachable move BFS & shortest-path Dijkstra, fog-of-war updates (`revealFog`), and enemy threat maps.
- **`src/core/units.js`**: Unit creation from `UNIT_TYPES` + faction/trait modifiers, scenario & AI force placement, AP reset/turn upkeep (weather battery drain, supply check, status recovery), resupply (`supply_truck`), XP gain & veteran promotion, and SIGINT/RER bearing calculation (`rerBearings`).
- **`src/core/combat.js`**: Combat preview calculation (`previewAttack`), actual resolution (`resolveAttack`) with deterministic `nextRand(state)`, EW jamming validation (`radio` vs `fiber_optic` vs `autonomous`), armor/top-attack/cover/height/spotted modifiers, terrain degradation (`building -> ruins`, `bridge -> water`), AOE splash, mine triggers, and off-map `HQ_SUPPORT` execution.
- **`src/core/ai.js`**: Step-by-step or synchronous tactical AI using `easy`/`medium`/`hard` profiles, emitting structured events (`addSummaryEvent`) and visual/audio action logs for `main.js`/`renderer.js` playback.
- **`src/view/` & `src/main.js`**: Connect pure `core` decisions to smooth Canvas 2D animations, particles, Web Audio SFX, Russian/English reactive UI, and turn orchestration.
