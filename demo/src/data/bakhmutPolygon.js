// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Demo Scenario: «Бахмут: Полигон штурма» (`bakhmut_polygon`)
// Pure presentation/controller scenario module (ZERO edits to src/core/).
// ═══════════════════════════════════════════════════════════════════════════

import { createUnit, syncUnitTacticalStatuses } from '../core/units.js?v=ee37263543a9';
import { MapEngine } from '../core/map.js?v=ee37263543a9';

export const BAKHMUT_POLYGON_ID = 'bakhmut_polygon';
export const BAKHMUT_POLYGON_WIDTH = 14;
export const BAKHMUT_POLYGON_HEIGHT = 12;
export const BAKHMUT_POLYGON_QUARTER_MAX_Y = 9; // y = 0..9 is inside the 4-street labyrinth; y = 10..11 is outside staging

export const BAKHMUT_POLYGON_SCENARIO = Object.freeze({
  id: BAKHMUT_POLYGON_ID,
  nameKey: 'scenario.bakhmut_polygon.name',
  descKey: 'scenario.bakhmut_polygon.desc',
  diff: 'easy',
  playerFaction: 'blue',
  aiFaction: 'red',
  defaultWeather: 'clear',
  defaultTimeOfDay: 'day',
  mapGen: 'urban',
  width: BAKHMUT_POLYGON_WIDTH,
  height: BAKHMUT_POLYGON_HEIGHT,
  budget: 1400,
  isTutorial: false,
  isPolygonDemo: true,
  quarterMaxY: BAKHMUT_POLYGON_QUARTER_MAX_Y
});

export function isBakhmutPolygonScenario(state) {
  return Boolean(state && state.scenarioId === BAKHMUT_POLYGON_ID);
}

export function isInsidePolygonQuarter(state, x, y) {
  if (!state) return false;
  if (state.scenarioId === BAKHMUT_POLYGON_ID) {
    return Number.isFinite(y) && y >= 0 && y <= BAKHMUT_POLYGON_QUARTER_MAX_Y;
  }
  return false;
}

/**
 * Deterministically sculpt the 4-street Bakhmut Assault Proving Ground on top of a freshly created state:
 * - 4 vertical avenues (x = 2, 5, 8, 11) flanked by Bakhmut apartment blocks & ruins (y = 0..9)
 * - Open staging strip outside the quarter (y = 10..11)
 * - 4 player Assault squads (`ass`) standing 1 move outside each of the 4 street entrances (y = 10)
 * - Enemy target lineup opposite left-to-right: `tnk` (RPG), `mrl`, `mor`, `ew` (Grenade),
 *   4 garrisoned enemy `inf` in buildings along the 4 streets, and `fpv_fiber` in the right corner.
 */
export function applyBakhmutPolygonLayout(state) {
  if (!state) return state;
  const W = BAKHMUT_POLYGON_WIDTH;
  const H = BAKHMUT_POLYGON_HEIGHT;

  state.scenarioId = BAKHMUT_POLYGON_ID;
  state.scenario = { ...BAKHMUT_POLYGON_SCENARIO };
  state.width = W;
  state.height = H;
  state.weather = 'clear';
  state.timeOfDay = 'day';
  state.isPolygonDemo = true;
  state.polygonQuarterMaxY = BAKHMUT_POLYGON_QUARTER_MAX_Y;

  const grid = [];
  const elevation = [];
  const streetCols = new Set([2, 5, 8, 11]);
  const crossRows = new Set([2, 3, 6, 9]);

  for (let y = 0; y < H; y++) {
    const row = [];
    const eRow = [];
    for (let x = 0; x < W; x++) {
      let type = 'grass';
      if (y === 10) {
        // Staging boulevard right outside the 4 quarter entrances
        type = 'road';
      } else if (y === 11) {
        type = (x === 2 || x === 5 || x === 8 || x === 11) ? 'road' : 'grass';
      } else if (y === 0) {
        // Rear urban backdrop framing the north edge of the proving ground
        type = (x % 3 === 0) ? 'ruins' : 'building';
      } else if (y === 1) {
        type = streetCols.has(x) ? 'road' : ((x === 0 || x === W - 1) ? 'building' : 'ruins');
      } else if (streetCols.has(x)) {
        // 4 main assault streets (x = 2, 5, 8, 11) running cleanly through the quarter
        type = 'road';
      } else if (y === 2) {
        // Target alcove row
        type = (x === 0 || x === W - 1) ? 'building' : 'ruins';
      } else if (y === 7 && x === 12) {
        // Right corner open asphalt alcove for Stage 5.7 Fiber-Optic Variant 3 open 4-side canopy (cheb <= 1 from Street 4 (11,7))
        type = 'road';
      } else if (y === 6 && (x === 1 || x === 7)) {
        // Garrison buildings on Street 1 & Street 3
        type = 'building';
      } else if (y === 5 && (x === 4 || x === 10)) {
        // Garrison buildings on Street 2 & Street 4
        type = 'building';
      } else if (crossRows.has(y)) {
        // Narrow cross-alley connectors & rubble corners
        type = (x === 0 || x === W - 1) ? 'building' : ((x === 3 || x === 6 || x === 9) ? 'road' : 'ruins');
      } else {
        // Dense Bakhmut apartment walls separating the 4 parallel streets into a claustrophobic labyrinth
        type = ((x + y) % 4 === 0) ? 'ruins' : 'building';
      }

      // Guarantee EW target alcove at (11, 2) has ruins cover for Grenade breach testing
      if (x === 11 && y === 2) type = 'ruins';
      // Guarantee all 4 street entrances at y = 9 are clean open road
      if (y === 9 && streetCols.has(x)) type = 'road';
      // Guarantee Street 4 approach tile (11, 7) is open road right next to fpv_fiber at (12, 7)
      if (x === 11 && y === 7) type = 'road';

      row.push({
        x,
        y,
        type,
        hp: type === 'building' ? 100 : (type === 'ruins' ? 60 : 0),
        maxHp: type === 'building' ? 100 : (type === 'ruins' ? 60 : 0),
        mine: null,
        owner: null
      });
      eRow.push(0);
    }
    grid.push(row);
    elevation.push(eRow);
  }

  state.grid = grid;
  state.elevation = elevation;
  state.smokeTiles = [];
  state.cbSignatures = [];
  state.dynamicContacts = [];
  state.supplyNodes = [];
  state.ewZones = [];
  state.rerBearings = [];
  state.units = [];
  state.nextUnitId = 1;

  // Player: 4 Assault squads (`ass`) standing 1 move outside each of the 4 street entrances (y = 10)
  const playerSpawns = [
    { x: 2, y: 10 },
    { x: 5, y: 10 },
    { x: 8, y: 10 },
    { x: 11, y: 10 }
  ];
  for (let i = 0; i < playerSpawns.length; i++) {
    const sp = playerSpawns[i];
    const u = createUnit(state, 'ass', 'player', sp.x, sp.y);
    if (u) {
      u.ap = u.maxAp || 5;
      u.acted = false;
      u.inSupply = true;
      state.units.push(u);
    }
  }

  // Enemy targets opposite left-to-right:
  //   tnk (RPG) | mrl | mor | ew (Grenade)
  // Plus garrisoned infantry in buildings along the 4 streets & fpv_fiber in the right corner
  const enemySpawns = [
    { typeId: 'tnk', x: 2, y: 2 },
    { typeId: 'mrl', x: 5, y: 2 },
    { typeId: 'mor', x: 8, y: 2 },
    { typeId: 'ew', x: 11, y: 2 },
    { typeId: 'for', x: 6, y: 3 },
    { typeId: 'inf', x: 1, y: 6 },
    { typeId: 'inf', x: 4, y: 5 },
    { typeId: 'inf', x: 7, y: 6 },
    { typeId: 'inf', x: 10, y: 5 },
    { typeId: 'fpv_fiber', x: 12, y: 7 }
  ];
  for (let i = 0; i < enemySpawns.length; i++) {
    const es = enemySpawns[i];
    const eu = createUnit(state, es.typeId, 'enemy', es.x, es.y);
    if (eu) {
      eu.spotted = true;
      eu.polygonPassiveGuard = true;
      if (es.typeId === 'inf' || es.typeId === 'ew') {
        eu.entrenched = true;
      }
      state.units.push(eu);
    }
  }

  // Clear Fog of War on the proving ground so the top-down overview clearly reveals the 4 streets,
  // 4 entrances, and target lineup; entering the quarter narrows visibility via Silent Hill 3D fog & vignette!
  const pFog = [];
  const eFog = [];
  for (let y = 0; y < H; y++) {
    pFog.push(new Array(W).fill(0));
    eFog.push(new Array(W).fill(0));
  }
  state.fog = { player: pFog, ai: eFog };
  state.spottedTiles = [];

  try {
    syncUnitTacticalStatuses(state);
    MapEngine.revealFog?.(state, 'player');
  } catch (_) {}

  // Ensure all tiles remain open on the proving ground after revealFog
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      state.fog.player[y][x] = 0;
    }
  }

  const firstAss = state.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
  state.selectedUnitId = firstAss ? firstAss.uid : null;
  state.reserveSpawned = true;
  state.reserveTriggered = true;
  return state;
}
