// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Pure Map Generation, Isometric Math, Pathfinding & Fog
// STRICT CORE RULE: 100% deterministic, JSON-serializable, zero DOM/UI strings.
// ═══════════════════════════════════════════════════════════════════════

import {
  GAME_CONSTANTS,
  ASH_STORM_CONFIG,
  TERRAIN,
  CHASSIS,
  WEATHER,
  TIME_OF_DAY,
  FACTIONS,
  COMMANDER_TRAITS,
  DRILL_CONFIG,
  getUnitDrillPips,
  getUnitType,
  getAvailableMoveAp,
  unitHasThermal,
  BAKHMUT_TACTICAL_V2,
  BAKHMUT_FLANK_CORRIDORS,
  isBakhmutTacticalV2
} from './config.js?v=ee37263543a9';
import {
  nextRand,
  nextRandInt,
  isInBounds,
  getTile,
  getElevation,
  getUnitById,
  getUnitAt, observeSector,
  getAliveUnits
} from './state.js?v=ee37263543a9';

export const ISO_ELEVATION_PX = 8;

const CARDINAL_DIRS = Object.freeze([
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0]
]);

/**
 * Manhattan distance between two grid coordinates.
 * @param {number} x1
 * @param {number} y1
 * @param {number} x2
 * @param {number} y2
 * @returns {number}
 */
export function manhattanDist(x1, y1, x2, y2) {
  return Math.abs(x1 - x2) + Math.abs(y1 - y2);
}

/**
 * Project grid coordinates (x, y, elev) to isometric pixel coordinates relative to map origin.
 * Returns the center of the tile diamond lifted by elev * 8px.
 * @param {number} x
 * @param {number} y
 * @param {number} [elev=0]
 * @returns {{ x: number, y: number }}
 */
export function isoToScreen(x, y, elev = 0) {
  const halfW = GAME_CONSTANTS.TILE_W * 0.5;
  const halfH = GAME_CONSTANTS.TILE_H * 0.5;
  return {
    x: (x - y) * halfW,
    y: (x + y) * halfH - elev * ISO_ELEVATION_PX
  };
}

/**
 * Inverse projection from base-plane isometric pixels (relative to map origin) to integer grid coordinates.
 * Matches center-anchored tile diamonds from isoToScreen(x, y, 0).
 * @param {number} px
 * @param {number} py
 * @returns {{ x: number, y: number }}
 */
export function screenToIso(px, py) {
  const fx = px / GAME_CONSTANTS.TILE_W + py / GAME_CONSTANTS.TILE_H;
  const fy = py / GAME_CONSTANTS.TILE_H - px / GAME_CONSTANTS.TILE_W;
  return {
    x: Math.round(fx) || 0,
    y: Math.round(fy) || 0
  };
}

/**
 * Elevation-aware tile picker checking front-to-back diamond hitboxes around base inverse.
 * @param {object} state
 * @param {number} px
 * @param {number} py
 * @returns {{ x: number, y: number } | null}
 */
export function screenToIsoWithElevation(state, px, py) {
  const halfW = GAME_CONSTANTS.TILE_W * 0.5;
  const halfH = GAME_CONSTANTS.TILE_H * 0.5;
  const base = screenToIso(px, py);

  let best = null;
  let bestDepth = -Infinity;

  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const gx = base.x + dx;
      const gy = base.y + dy;
      if (!isInBounds(state, gx, gy)) continue;
      const elev = getElevation(state, gx, gy);
      const center = isoToScreen(gx, gy, elev);
      const diamondDist =
        Math.abs(px - center.x) / halfW + Math.abs(py - center.y) / halfH;
      if (diamondDist <= 1.02) {
        const depth = gx + gy;
        if (depth > bestDepth) {
          bestDepth = depth;
          best = { x: gx, y: gy };
        }
      }
    }
  }

  if (best) return best;
  return isInBounds(state, base.x, base.y) ? base : null;
}

function setTileTerrain(state, x, y, type, mineOwner = null) {
  const tile = getTile(state, x, y);
  if (!tile) return;
  const def = TERRAIN[type] || TERRAIN.grass;
  if (tile.sealedRubble) delete tile.sealedRubble;
  tile.type = def.id;
  tile.hp = def.hp || 0;
  tile.maxHp = def.hp || 0;
  tile.mineOwner = def.id === 'minefield' ? mineOwner : null;
  tile.mineDetectedBy =
    def.id === 'minefield' && mineOwner ? [mineOwner] : [];
  tile.scorched = false;
}

function setTileElevation(state, x, y, elev) {
  if (!isInBounds(state, x, y)) return;
  const clamped = Math.max(
    GAME_CONSTANTS.MIN_ELEVATION,
    Math.min(GAME_CONSTANTS.MAX_ELEVATION, Math.round(elev))
  );
  state.elevation[y][x] = clamped;
}

function carveOrthogonalRoad(state, points) {
  for (let i = 0; i < points.length - 1; i++) {
    let cx = points[i].x;
    let cy = points[i].y;
    const tx = points[i + 1].x;
    const ty = points[i + 1].y;
    while (cx !== tx || cy !== ty) {
      if (isInBounds(state, cx, cy)) {
        const cur = getTile(state, cx, cy);
        setTileTerrain(state, cx, cy, cur?.type === 'water' ? 'bridge' : 'road');
      }
      if (cx !== tx) {
        cx += cx < tx ? 1 : -1;
      } else if (cy !== ty) {
        cy += cy < ty ? 1 : -1;
      }
    }
    if (isInBounds(state, tx, ty)) {
      const endCur = getTile(state, tx, ty);
      setTileTerrain(state, tx, ty, endCur?.type === 'water' ? 'bridge' : 'road');
    }
  }
}

function resetGridToGrass(state) {
  for (let y = 0; y < state.height; y++) {
    for (let x = 0; x < state.width; x++) {
      setTileTerrain(state, x, y, 'grass');
      setTileElevation(state, x, y, 0);
    }
  }
}

function genHighwayAmbush(state) {
  const w = state.width;
  const h = state.height;
  const streamY = Math.floor(h * 0.45); // y = 5 on 12-high map
  const westBridgeX = Math.max(4, Math.floor(w * 0.3));
  const eastBridgeX = Math.min(w - 4, Math.floor(w * 0.65));

  // Elevation ridges overlooking the central stream & highway
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (y === 0 && x >= 4 && x <= w - 3) {
        setTileElevation(state, x, y, 1);
      } else if ((y === streamY - 2 || y === streamY + 2) && x >= 2 && x <= w - 3) {
        setTileElevation(state, x, y, nextRand(state) < 0.7 ? 1 : 2);
      } else if (y >= h - 2 && x >= 5 && x <= w - 3) {
        setTileElevation(state, x, y, 1);
      }
    }
  }

  // Stream / marsh across the middle of the theater
  for (let x = 0; x < w; x++) {
    setTileTerrain(state, x, streamY, 'water');
    if (nextRand(state) < 0.45 && x > 1 && x < w - 1) {
      setTileTerrain(state, x, streamY + 1, 'water');
    }
  }

  // Main M-highway from enemy rear hub (2,1) east across bridge & south/west to player rear (2,10)
  const playerHubY = Math.min(h - 2, 10);
  carveOrthogonalRoad(state, [
    { x: 0, y: 1 },
    { x: 4, y: 1 },
    { x: 5, y: 2 },
    { x: eastBridgeX, y: 2 },
    { x: eastBridgeX, y: streamY + 3 },
    { x: westBridgeX, y: streamY + 3 },
    { x: westBridgeX, y: playerHubY - 1 },
    { x: 3, y: playerHubY - 1 },
    { x: 2, y: playerHubY },
    { x: 0, y: playerHubY }
  ]);

  // Secondary crossing highway over west bridge + eastern spur
  carveOrthogonalRoad(state, [
    { x: westBridgeX, y: 2 },
    { x: westBridgeX, y: streamY + 3 }
  ]);
  carveOrthogonalRoad(state, [
    { x: eastBridgeX, y: 2 },
    { x: w - 1, y: 2 }
  ]);

  // Ensure bridges over stream tiles at both crossings
  for (let y = streamY; y <= streamY + 1; y++) {
    setTileTerrain(state, westBridgeX, y, 'bridge');
    setTileElevation(state, westBridgeX, y, 0);
    setTileTerrain(state, eastBridgeX, y, 'bridge');
    setTileElevation(state, eastBridgeX, y, 0);
  }

  // Dense forest ambush strips flanking the road & stream
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tile = getTile(state, x, y);
      if (!tile || tile.type !== 'grass') continue;

      const isNorthRidge = y === streamY - 2 || y === streamY - 1;
      const isSouthAmbush = y === streamY + 2 || (y === streamY + 3 && x < westBridgeX - 1);
      const isTopBorder = y === 0 && x >= 5 && x <= w - 4;

      if (isNorthRidge && x >= 1 && x <= w - 2 && nextRand(state) < 0.62) {
        setTileTerrain(state, x, y, 'forest');
      } else if (isSouthAmbush && x >= 2 && x <= w - 2 && nextRand(state) < 0.58) {
        setTileTerrain(state, x, y, 'forest');
      } else if (isTopBorder && nextRand(state) < 0.45) {
        setTileTerrain(state, x, y, 'forest');
      }
    }
  }

  // Roadside villages (buildings & ruins) overlooking ambush corridors
  const villageSpots = [
    [7, 1], [8, 1], [15, 3], [16, 3],
    [8, streamY + 3], [9, streamY + 4], [14, streamY + 3], [4, playerHubY - 1]
  ];
  for (const [vx, vy] of villageSpots) {
    const t = getTile(state, vx, vy);
    if (t && (t.type === 'grass' || t.type === 'forest')) {
      setTileTerrain(state, vx, vy, nextRand(state) < 0.7 ? 'building' : 'ruins');
      setTileElevation(state, vx, vy, 0);
    }
  }

  // Shell craters & muddy shoulders near the highway
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const t = getTile(state, x, y);
      if (t && t.type === 'grass' && nextRand(state) < 0.08) {
        setTileTerrain(state, x, y, 'crater');
      }
    }
  }
}

function genUrban(state) {
  const w = state.width;
  const h = state.height;

  // Fallback for any non-standard small custom grid (< 18x14)
  if (w < 18 || h < 14) {
    const midY = Math.floor(h / 2);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (y === h - 2 || y === 1 || y === midY || y === h - 4 || x % 4 === 2) {
          setTileTerrain(state, x, y, 'road');
        } else if (y >= 4 && y <= h - 5) {
          setTileTerrain(state, x, y, nextRand(state) < 0.65 ? 'urban_block' : 'ruins');
        }
      }
    }
    return;
  }

  // Four through streets at x=0,6,10,14. Keep the y=7 spur open from x=14 to the only street entrance at (16,6).
  // 1. Horizontal avenues, northern cross-street (y=4) & continuous courtyard driveway (y=7, x=0..17)
  for (let x = 0; x < w; x++) {
    setTileTerrain(state, x, 1, 'road');
    setTileTerrain(state, x, 4, 'road');
    setTileTerrain(state, x, 7, 'road');
    setTileTerrain(state, x, 10, 'road');
    setTileTerrain(state, x, 12, 'road');
  }

  // 2. Meridional streets + rear armor median connectors
  for (let y = 1; y <= 12; y++) {
    for (const x of BAKHMUT_FLANK_CORRIDORS) setTileTerrain(state, x, y, 'road');
    if (y < 8 || y > 9) setTileTerrain(state, 15, y, 'road');
  }
  setTileTerrain(state, 2, 11, 'road');
  for (const mx of [0, 2, 14]) {
    setTileTerrain(state, mx, 13, 'road');
  }

  // 3. Stamp distinct buildingId corpora & curated strongpoint garrison cells (every corpus garrisonable!)
  const stampUrbanBlockRect = (x0, x1, y0, y1, archetype, blockId, strongpoints, extraMeta = null) => {
    const spSet = new Set(strongpoints.map(([sx, sy]) => `${sx},${sy}`));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (!isInBounds(state, x, y)) continue;
        const isSp = spSet.has(`${x},${y}`);
        setTileTerrain(state, x, y, isSp ? 'building' : 'urban_block');
        const elev = (isSp && archetype !== 'low_ruin_shell') ? 1 : 0;
        setTileElevation(state, x, y, elev);
        const tile = getTile(state, x, y);
        if (tile) {
          tile.buildingId = blockId;
          tile.bldgArchetype = archetype;
          tile.urbanBlockId = blockId;
          tile.urbanArchetype = archetype;
          tile.damageSeed = Math.floor(nextRand(state) * 65535) + 1;
          if (extraMeta) {
            for (const [k, v] of Object.entries(extraMeta)) {
              tile[k] = v;
            }
          }
        }
      }
    }
  };

  // First Line (y=8..9) along northern sidewalk of Main Street y=10:
  stampUrbanBlockRect(
    1, 5, 8, 9,
    'panel_1464',
    'front_left_6x2',
    [[1, 9], [3, 9], [2, 8]],
    { urbanCollapse: 'right_alley_diagonal' }
  );
  stampUrbanBlockRect(
    7, 9, 8, 9,
    'panel_1464',
    'front_center_low_3x2',
    [[7, 9], [9, 8]]
  );
  stampUrbanBlockRect(
    11, 13, 8, 9,
    'panel_1464',
    'front_right_intact_3x2',
    [[11, 9], [13, 8]],
    { urbanDamageProfile: 'intact_minor_chip' }
  );
  stampUrbanBlockRect(
    17, 17, 8, 9,
    'stepped_ruin',
    'east_front_ruin_3x2',
    [[17, 9]],
    { urbanDamageProfile: 'east_front_cascade', urbanCascadeDir: 'west' }
  );

  // Extend the shell with the existing row's damage pattern. Preserve the
  // original two damage rolls and the (17,9) strongpoint facing the avenue.
  for (const y of [8, 9]) {
    const shell = getTile(state, 17, y);
    for (const x of [15, 16]) {
      setTileTerrain(state, x, y, 'urban_block');
      Object.assign(getTile(state, x, y), {
        buildingId: shell.buildingId, urbanBlockId: shell.urbanBlockId,
        bldgArchetype: shell.bldgArchetype, urbanArchetype: shell.urbanArchetype,
        urbanDamageProfile: shell.urbanDamageProfile, urbanCascadeDir: shell.urbanCascadeDir,
        damageSeed: shell.damageSeed, sealedRubble: true
      });
    }
  }

  // The west wing extends north of the second row. Its lane joins both cross streets.
  for (let y = 4; y <= 7; y++) setTileTerrain(state, 2, y, 'road');
  // Reserve the former (0,4) damage roll so the other facades, cover and unit spawns stay seeded identically.
  nextRand(state);
  stampUrbanBlockRect(
    1, 1, 4, 6,
    'panel_1464',
    'back_left_graffiti_2x3',
    [[1, 6], [1, 4]],
    { urbanDamageProfile: 'graffiti_upper_blind' }
  );
  stampUrbanBlockRect(
    3, 5, 5, 6,
    'panel_1464',
    'back_left_5f_3x2',
    [[3, 6], [5, 5]],
    { urbanDamageProfile: 'compact_5f_a' }
  );
  stampUrbanBlockRect(
    7, 9, 5, 6,
    'panel_1464',
    'back_center_5f_3x2',
    [[7, 6], [9, 5]],
    { urbanDamageProfile: 'compact_5f_b_roof_crater' }
  );
  stampUrbanBlockRect(
    11, 13, 5, 6,
    'panel_1464',
    'back_right_5f_3x2',
    [[11, 6], [12, 5], [13, 5]],
    { urbanDamageProfile: 'compact_5f_c_corner_scar' }
  );
  stampUrbanBlockRect(
    15, 17, 5, 6,
    'stepped_ruin',
    'east_back_gutted_3x2',
    [[16, 6]],
    { urbanDamageProfile: 'gutted_5f_south', urbanCascadeDir: 'south_east' }
  );

  // 4. Deterministic seed-varied forward enemy defense line (y=3, keeping all 4 N-S corridors open!)
  for (let x = 0; x < w; x++) {
    if (BAKHMUT_FLANK_CORRIDORS.includes(x) || x === 15) continue;
    const r3 = nextRand(state);
    if (x === 1 || x === 3 || x === 5 || x === 7 || x === 9 || x === 11 || x === 13 || x === 16 || x === 17) {
      setTileTerrain(state, x, 3, r3 < 0.56 ? 'trench' : 'ruins');
    } else if (r3 < 0.34) {
      setTileTerrain(state, x, 3, 'crater');
    }
  }

  // Subtle seed-varied shell craters on non-road grass margins (never blocking corridors or HQ)
  for (const ry of [0, 2, 11]) {
    for (let x = 0; x < w; x++) {
      const tl = getTile(state, x, ry);
      if (!tl || tl.type !== 'grass') continue;
      if (nextRand(state) < 0.14) {
        setTileTerrain(state, x, ry, 'crater');
      }
    }
  }
}

function genIndustrial(state) {
  const w = state.width;
  const h = state.height;
  const cx = Math.floor(w / 2);
  const cy = Math.floor(h / 2);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inPlant = Math.abs(x - cx) <= 3 && Math.abs(y - cy) <= 2;
      if (inPlant) {
        const r = nextRand(state);
        if ((x === cx - 3 || x === cx + 3) && y === cy) {
          setTileTerrain(state, x, y, 'bunker');
        } else if (r < 0.55) {
          setTileTerrain(state, x, y, 'building');
        } else if (r < 0.85) {
          setTileTerrain(state, x, y, 'ruins');
        } else {
          setTileTerrain(state, x, y, 'road');
        }
        setTileElevation(state, x, y, 1);
      } else if (Math.abs(y - cy) === 3 && x >= 3 && x <= w - 4) {
        setTileTerrain(state, x, y, x % 4 === 0 ? 'bunker' : 'trench');
      } else if (x === cx) {
        setTileTerrain(state, x, y, 'road');
      } else if (y > cy + 3 && y < h - 2 && x >= 2 && x <= w - 3 && nextRand(state) < 0.14) {
        setTileTerrain(state, x, y, 'minefield', 'enemy');
      } else if (nextRand(state) < 0.1) {
        setTileTerrain(state, x, y, 'forest');
      } else if (nextRand(state) < 0.08) {
        setTileTerrain(state, x, y, 'crater');
      }
    }
  }

  // Avdiivka slag heap ("Terrikon") high ground on eastern flank
  for (let y = cy - 2; y <= cy; y++) {
    for (let x = w - 4; x <= w - 2; x++) {
      if (isInBounds(state, x, y)) {
        setTileElevation(state, x, y, x === w - 3 && y === cy - 1 ? 3 : 2);
        if (getTile(state, x, y)?.type === 'minefield') {
          setTileTerrain(state, x, y, 'crater');
        }
      }
    }
  }
}

function genRiver(state) {
  const w = state.width;
  const h = state.height;
  const ry = Math.floor(h / 2);
  const bridges = [
    Math.max(3, Math.floor(w * 0.25)),
    Math.floor(w * 0.5),
    Math.min(w - 4, Math.floor(w * 0.78))
  ];

  for (let x = 0; x < w; x++) {
    const meander = nextRand(state) < 0.25 ? (nextRand(state) < 0.5 ? -1 : 1) : 0;
    const minY = Math.max(2, ry - 1 + meander);
    const maxY = Math.min(h - 3, ry + 1 + (meander > 0 ? 1 : 0));
    for (let y = minY; y <= maxY; y++) {
      setTileTerrain(state, x, y, 'water');
    }
  }

  // Bridges & approach highways
  for (const bx of bridges) {
    carveOrthogonalRoad(state, [
      { x: bx, y: 0 },
      { x: bx, y: h - 1 }
    ]);
    for (let y = ry - 2; y <= ry + 2; y++) {
      const t = getTile(state, bx, y);
      if (t && (t.type === 'water' || Math.abs(y - ry) <= 1)) {
        setTileTerrain(state, bx, y, 'bridge');
      }
    }
  }

  // Flanking woods, shore landings, and north-bank bluffs
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tile = getTile(state, x, y);
      if (!tile || tile.type !== 'grass') continue;
      const dy = Math.abs(y - ry);
      if (y < ry - 2) {
        setTileElevation(state, x, y, y < ry - 3 ? 2 : 1);
      }
      if (dy >= 2 && dy <= 3 && nextRand(state) < 0.3) {
        setTileTerrain(state, x, y, 'forest');
      } else if (dy > 3 && nextRand(state) < 0.08) {
        setTileTerrain(state, x, y, nextRand(state) < 0.5 ? 'building' : 'bunker');
      } else if (dy > 2 && nextRand(state) < 0.05) {
        setTileTerrain(state, x, y, 'crater');
      }
    }
  }
}

function genSiege(state) {
  const w = state.width;
  const h = state.height;
  const midY = Math.floor(h / 2);

  // Clean 3-band Urban Siege Frontline (ЛБС)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // South Player staging rear & North Enemy fortress rear
      if (y >= h - 3 || y <= 2) {
        if (y === h - 2 || y === 1 || x % 5 === 2) {
          setTileTerrain(state, x, y, 'road');
        } else if (nextRand(state) < 0.14) {
          setTileTerrain(state, x, y, 'crater');
        }
        continue;
      }

      // Enemy fortified defense ring (y === 3)
      if (y === 3) {
        if (x % 5 === 2) {
          setTileTerrain(state, x, y, 'road');
        } else if (x % 3 === 0) {
          setTileTerrain(state, x, y, 'bunker');
        } else {
          setTileTerrain(state, x, y, 'trench');
        }
        continue;
      }

      // Contested Grey Zone with impassable urban_block corridors & avenues
      const isRoad = x % 5 === 2 || y === midY || y === h - 4;
      if (isRoad) {
        setTileTerrain(state, x, y, 'road');
      } else {
        const r = nextRand(state);
        if (r < 0.56) {
          setTileTerrain(state, x, y, 'urban_block');
        } else if (r < 0.78) {
          setTileTerrain(state, x, y, 'ruins');
        } else if (r < 0.88) {
          setTileTerrain(state, x, y, 'crater');
        }
      }
    }
  }

  // 9 Key Tactical Strongpoint High-Rises controlling intersections
  const strongpoints = [
    [3, 4], [8, 4], [13, 4], [17, 4],
    [6, midY + 1], [11, midY - 1], [16, midY + 1],
    [4, h - 5], [14, h - 5]
  ];
  for (const [sx, sy] of strongpoints) {
    if (isInBounds(state, sx, sy)) {
      setTileTerrain(state, sx, sy, 'building');
      setTileElevation(state, sx, sy, 1);
    }
  }
}

function genDefense(state) {
  const w = state.width;
  const h = state.height;
  const roadX = Math.floor(w / 2);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x === roadX) {
        setTileTerrain(state, x, y, 'road');
        continue;
      }
      if (y === h - 3 && x >= 1 && x <= w - 2) {
        setTileTerrain(state, x, y, 'trench');
      } else if (y === h - 5 && x >= 2 && x <= w - 3) {
        if (x % 3 === 0) setTileTerrain(state, x, y, 'bunker');
        else if (nextRand(state) < 0.45) setTileTerrain(state, x, y, 'trench');
      } else if (y === h - 6 && x >= 1 && x <= w - 2 && nextRand(state) < 0.34) {
        setTileTerrain(state, x, y, 'minefield', 'player');
      } else if (y < h - 6) {
        if ((x <= 2 || x >= w - 3) && nextRand(state) < 0.45) {
          setTileTerrain(state, x, y, 'forest');
          setTileElevation(state, x, y, 1);
        } else if (nextRand(state) < 0.08) {
          setTileTerrain(state, x, y, 'forest');
        } else if (nextRand(state) < 0.06) {
          setTileTerrain(state, x, y, 'crater');
        }
      }
      if (y >= h - 4 && y <= h - 2 && (x < 4 || x > w - 5)) {
        setTileElevation(state, x, y, 1);
      }
    }
  }
}

function genRandomBattle(state) {
  const w = state.width;
  const h = state.height;
  const midY = Math.floor(h / 2);
  const centerX = Math.floor(w / 2);

  // Open Sector («Открытый сектор»): steppe maneuver operation with rolling terrain folds,
  // wide West/East armored flanking corridors, windbreak tree belts (лесополосы), and sparse farmstead strongpoints (хутора).
  const westX = Math.max(2, Math.min(3, 2 + (nextRand(state) < 0.5 ? 0 : 1)));
  const eastX = Math.min(w - 3, Math.max(w - 4, w - 3 - (nextRand(state) < 0.5 ? 0 : 1)));
  const midTrackY = midY + (nextRand(state) < 0.5 ? 0 : 1);
  const centralRoadX = Math.max(westX + 3, Math.min(eastX - 3, centerX + (nextRand(state) < 0.5 ? 0 : -1)));

  // 1. Rolling steppe terrain folds (складки местности — балки и высоты):
  //    Northern defensive ridge (y=2..4) overlooking the central steppe valley, plus two mid-sector tactical rises.
  for (let y = 2; y <= 4; y++) {
    for (let x = 2; x <= w - 3; x++) {
      if (x === westX || x === eastX || x === centralRoadX) continue;
      if (y === 3 || (y === 4 && (x <= westX + 2 || x >= eastX - 2 || Math.abs(x - centralRoadX) <= 2))) {
        setTileElevation(state, x, y, 1);
      }
    }
  }
  const hillCenters = [
    { hx: nextRandInt(state, westX + 1, Math.max(westX + 2, centerX - 2)), hy: nextRandInt(state, 5, 8), hr: 2 },
    { hx: nextRandInt(state, Math.min(eastX - 2, centerX + 2), eastX - 1), hy: nextRandInt(state, 5, 8), hr: 2 },
    { hx: centerX + (nextRand(state) < 0.5 ? -1 : 1), hy: nextRandInt(state, 5, 7), hr: 1 }
  ];
  for (const { hx, hy, hr } of hillCenters) {
    for (let dy = -hr; dy <= hr; dy++) {
      for (let dx = -hr; dx <= hr; dx++) {
        const nx = hx + dx;
        const ny = hy + dy;
        if (Math.abs(dx) + Math.abs(dy) > hr) continue;
        if (!isInBounds(state, nx, ny) || ny <= 1 || ny >= h - 2) continue;
        const targetElev = dx === 0 && dy === 0 && hr >= 2 ? 2 : 1;
        if (getElevation(state, nx, ny) < targetElev) {
          setTileElevation(state, nx, ny, targetElev);
        }
      }
    }
  }

  // 2. Wide armored maneuver road network: West & East flanking highways, northern/southern lateral roads,
  //    mid-steppe cross-track, and central approach track (ensuring flanking reserve entry & MLRS shoot-and-scoot).
  carveOrthogonalRoad(state, [
    { x: 0, y: 1 },
    { x: w - 1, y: 1 }
  ]);
  carveOrthogonalRoad(state, [
    { x: 1, y: h - 2 },
    { x: w - 2, y: h - 2 }
  ]);
  carveOrthogonalRoad(state, [
    { x: westX, y: 1 },
    { x: westX, y: h - 2 }
  ]);
  carveOrthogonalRoad(state, [
    { x: eastX, y: 1 },
    { x: eastX, y: h - 2 }
  ]);
  carveOrthogonalRoad(state, [
    { x: westX, y: midTrackY },
    { x: eastX, y: midTrackY }
  ]);
  carveOrthogonalRoad(state, [
    { x: centralRoadX, y: 1 },
    { x: centralRoadX, y: h - 2 }
  ]);
  // Flank entry spurs at y=3..4 so mobile reserve vehicles always have clean road entry on both flanks
  setTileTerrain(state, 0, 3, 'road');
  setTileTerrain(state, 1, 3, 'road');
  setTileTerrain(state, w - 1, 3, 'road');
  setTileTerrain(state, w - 2, 3, 'road');

  const isWideCorridorLane = (x, y) => {
    if (y <= 1 || y >= h - 2) return true;
    // Keep 2-3 tile wide open armored corridors around westX & eastX free of heavy obstacles
    const nearWest = x >= westX - 1 && x <= westX + 1 && y >= 5 && y <= h - 3;
    const nearEast = x >= eastX - 1 && x <= eastX + 1 && y >= 5 && y <= h - 3;
    return nearWest || nearEast;
  };

  // 3. Steppe windbreak tree belts (лесополосы) with clean armor bypass gaps
  const placeForestIfGrass = (x, y) => {
    if (!isInBounds(state, x, y)) return;
    const t = getTile(state, x, y);
    if (t && t.type === 'grass') setTileTerrain(state, x, y, 'forest');
  };

  // Northern defense windbreaks (y=3..4) — primary ATGM crossfire & ambush anchor belts flanking center & corridors
  const northBeltY = nextRand(state) < 0.5 ? 3 : 4;
  for (let x = westX + 1; x <= Math.min(centralRoadX - 1, westX + 3); x++) {
    placeForestIfGrass(x, northBeltY);
  }
  for (let x = Math.max(centralRoadX + 1, eastX - 3); x <= eastX - 1; x++) {
    placeForestIfGrass(x, northBeltY);
  }
  // Outer flank edge windbreaks (broken strips on x=0 and x=w-1)
  for (const fy of [5, 6, 8, 9]) {
    if (nextRand(state) < 0.78) placeForestIfGrass(0, fy);
    if (nextRand(state) < 0.78) placeForestIfGrass(w - 1, fy);
  }
  // Mid-steppe shelterbelt segments flanking center field (never sealing West/East wide corridors)
  const midBeltLeftY = midTrackY - 1;
  const midBeltRightY = midTrackY + 1;
  for (let x = westX + 2; x <= centralRoadX - 1; x++) {
    if (nextRand(state) < 0.72) placeForestIfGrass(x, midBeltLeftY);
  }
  for (let x = centralRoadX + 1; x <= eastX - 2; x++) {
    if (nextRand(state) < 0.72) placeForestIfGrass(x, midBeltRightY);
  }
  // Southern staging windbreaks (y=h-4) for player infantry/ATGM stepping-stone cover
  const southBeltY = h - 4;
  for (const sx of [westX + 2, westX + 3, eastX - 3, eastX - 2]) {
    if (sx !== centralRoadX && nextRand(state) < 0.75) placeForestIfGrass(sx, southBeltY);
  }

  // 4. Sparse farmsteads / strongpoints (редкие опорники / хутора) — 2..3 compact clusters, zero urban_block!
  const farmsteads = [
    // North-central strongpoint overlooking central road & approaches (ideal anchor for ew_fortress / elastic_defense)
    {
      bx: centralRoadX + (centralRoadX >= centerX ? -1 : 1),
      by: 4,
      auxDx: 0,
      auxDy: -1,
      auxType: 'trench'
    },
    // Mid-West outpost farmstead flanking the west corridor
    {
      bx: Math.min(centralRoadX - 1, westX + 2),
      by: midTrackY,
      auxDx: 0,
      auxDy: -1,
      auxType: nextRand(state) < 0.55 ? 'ruins' : 'trench'
    },
    // Mid-East outpost farmstead flanking the east corridor
    {
      bx: Math.max(centralRoadX + 1, eastX - 2),
      by: midTrackY - 1,
      auxDx: 0,
      auxDy: 1,
      auxType: nextRand(state) < 0.55 ? 'ruins' : 'trench'
    }
  ];

  for (const fm of farmsteads) {
    if (isInBounds(state, fm.bx, fm.by)) {
      const bt = getTile(state, fm.bx, fm.by);
      if (bt && bt.type !== 'road') {
        setTileTerrain(state, fm.bx, fm.by, 'building');
        setTileElevation(state, fm.bx, fm.by, Math.max(1, getElevation(state, fm.bx, fm.by)));
      }
    }
    const ax = fm.bx + fm.auxDx;
    const ay = fm.by + fm.auxDy;
    if (isInBounds(state, ax, ay)) {
      const at = getTile(state, ax, ay);
      if (at && at.type !== 'road' && at.type !== 'building') {
        setTileTerrain(state, ax, ay, fm.auxType);
      }
    }
  }

  // 5. Forward enemy defensive strongpoint line (bunkers + trenches along y=3..4 + screened off-road mine barriers)
  const bunkerSpots = [
    [Math.max(1, westX + 1), 3],
    [Math.min(w - 2, eastX - 1), 3]
  ];
  for (const [bx, by] of bunkerSpots) {
    const bt = getTile(state, bx, by);
    if (bt && bt.type !== 'road' && bt.type !== 'building') {
      setTileTerrain(state, bx, by, 'bunker');
      setTileElevation(state, bx, by, 1);
    }
  }

  const trenchXs = [westX - 1, westX + 2, centralRoadX - 1, centralRoadX + 1, eastX - 2, eastX + 1];
  for (const tx of trenchXs) {
    if (!isInBounds(state, tx, 3)) continue;
    const tt = getTile(state, tx, 3);
    if (tt && (tt.type === 'grass' || tt.type === 'forest')) {
      setTileTerrain(state, tx, 3, 'trench');
    }
  }
  // 2nd-line defensive trenches at y=2 flanking HQ approaches
  for (const tx of [centerX - 2, centerX + 2]) {
    if (!isInBounds(state, tx, 2)) continue;
    const tt = getTile(state, tx, 2);
    if (tt && tt.type === 'grass') {
      setTileTerrain(state, tx, 2, 'trench');
    }
  }
  // RC4.10: Keep Steppe Breakthrough (`free_battle`) clear of decorative minefield flag clutter.

  for (let y = 2; y <= h - 3; y++) {
    for (let x = 1; x <= w - 2; x++) {
      const tile = getTile(state, x, y);
      if (!tile || tile.type !== 'grass') continue;
      if (isWideCorridorLane(x, y)) {
        if (nextRand(state) < 0.035) setTileTerrain(state, x, y, 'crater');
        continue;
      }
      const r = nextRand(state);
      if (r < 0.055) setTileTerrain(state, x, y, 'crater');
      else if (r < 0.095 && y >= 3 && y <= 5) setTileTerrain(state, x, y, 'trench');
    }
  }
}

function ensureSupplyNodesPassable(state) {
  if (!Array.isArray(state.supplyNodes) || state.supplyNodes.length === 0) {
    state.supplyNodes = [
      {
        id: 'hub_1',
        team: 'player',
        x: Math.min(2, state.width - 1),
        y: Math.max(0, state.height - 2),
        radius: GAME_CONSTANTS.DEFAULT_SUPPLY_RANGE,
        type: 'hub',
        unitUid: null,
        active: true
      },
      {
        id: 'hub_2',
        team: 'enemy',
        x: Math.max(0, state.width - 3),
        y: Math.min(1, state.height - 1),
        radius: GAME_CONSTANTS.DEFAULT_SUPPLY_RANGE,
        type: 'hub',
        unitUid: null,
        active: true
      }
    ];
  }

  for (const node of state.supplyNodes) {
    node.x = Math.max(0, Math.min(state.width - 1, node.x));
    node.y = Math.max(0, Math.min(state.height - 1, node.y));
    const tile = getTile(state, node.x, node.y);
    if (
      tile &&
      (tile.type === 'water' ||
        tile.type === 'building' ||
        tile.type === 'urban_block' ||
        tile.type === 'minefield' ||
        tile.type === 'forest')
    ) {
      setTileTerrain(state, node.x, node.y, 'road');
      setTileElevation(state, node.x, node.y, 0);
    }
    // Guarantee open road/grass around HQ hub so rear deployment is never boxed in
    for (const [dx, dy] of CARDINAL_DIRS) {
      const adj = getTile(state, node.x + dx, node.y + dy);
      if (adj && adj.type === 'urban_block') {
        setTileTerrain(state, node.x + dx, node.y + dy, 'road');
      }
    }
  }
}

/**
 * Deterministically generate terrain, elevation, and supply hubs for state.scenario.
 * @param {object} state
 * @returns {object}
 */
function genTutorial1(state) {
  const w = state.width;
  const h = state.height;
  for (let y = 0; y < h; y++) {
    setTileTerrain(state, 6, y, 'road');
  }
  // Key tactical strongpoint high-rise right ahead of player infantry (+2 vision!)
  setTileTerrain(state, 6, 6, 'building');
  setTileElevation(state, 6, 6, 1);
  // Flanking forests & craters
  for (const [x, y] of [[3, 5], [4, 5], [8, 5], [9, 5], [4, 3], [8, 3]]) {
    if (isInBounds(state, x, y)) setTileTerrain(state, x, y, 'forest');
  }
  for (const [x, y] of [[5, 4], [7, 4], [5, 5]]) {
    if (isInBounds(state, x, y)) setTileTerrain(state, x, y, 'crater');
  }
}

function genTutorial2(state) {
  const w = state.width;
  const h = state.height;
  for (let y = 0; y < h; y++) {
    setTileTerrain(state, 6, y, 'road');
  }
  for (let x = 2; x < w - 2; x++) {
    setTileTerrain(state, x, 7, 'road');
  }
  // Enemy garrison strongpoint building (to be demolished into ruins by Mortar!)
  setTileTerrain(state, 6, 4, 'building');
  setTileElevation(state, 6, 4, 1);
  // Flanking urban blocks & cover
  for (const [x, y] of [[3, 5], [8, 5], [8, 4]]) {
    if (isInBounds(state, x, y)) setTileTerrain(state, x, y, 'urban_block');
  }
  setTileTerrain(state, 5, 6, 'ruins');
  setTileTerrain(state, 7, 6, 'trench');
  setTileTerrain(state, 4, 4, 'trench');
}

function genTutorial3(state) {
  const w = state.width;
  const h = state.height;
  // Central night highway from player rear (y=11) through the APC roadblock (y=5) to enemy HQ (y=1)
  for (let y = 0; y < h; y++) {
    setTileTerrain(state, 6, y, 'road');
  }
  // Fortified roadblock choke belt at y=5: APC entrenched at [6,5], urban blocks sealing straight bypass
  setTileTerrain(state, 6, 5, 'trench');
  for (const [x, y] of [[3, 5], [4, 5], [5, 5], [7, 5], [8, 5], [9, 5]]) {
    if (isInBounds(state, x, y)) setTileTerrain(state, x, y, 'urban_block');
  }
  // Outer flank woods & craters (slow approach so center breakthrough via APC & EW is the main line)
  for (const [x, y] of [[1, 5], [2, 5], [10, 5], [11, 5], [2, 4], [10, 4], [4, 2], [8, 2]]) {
    if (isInBounds(state, x, y)) setTileTerrain(state, x, y, 'forest');
  }
  // Enemy HQ perimeter trenches & EW bunker position around [6,1]
  for (const [x, y] of [[5, 2], [7, 2], [5, 3], [7, 3]]) {
    if (isInBounds(state, x, y)) setTileTerrain(state, x, y, 'trench');
  }
  // Player night staging cover (y=7..8) for ATGM, Fiber-FPV, and Assault teams
  setTileTerrain(state, 4, 8, 'building');
  setTileElevation(state, 4, 8, 1);
  setTileTerrain(state, 8, 8, 'building');
  setTileElevation(state, 8, 8, 1);
  setTileTerrain(state, 5, 7, 'ruins');
  setTileTerrain(state, 7, 7, 'trench');
  setTileTerrain(state, 6, 7, 'crater');
  setTileTerrain(state, 5, 8, 'forest');
  setTileTerrain(state, 7, 8, 'forest');
}

function genBridgehead(state) {
  const w = state.width;
  const h = state.height;
  const midX = Math.floor(w / 2); // ~11
  const bridgeX = midX - 1;       // 10
  const pontoonX = Math.min(w - 5, midX + 5); // 16
  const westFordX = Math.max(3, midX - 6);    // 5

  // 1. Sculpted river valley (elev 0), ravines, staging ridges (elev 1), and commanding Kurgan hill (elev 2..3)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let elev = 1;
      const riverCenter = 6.6 + Math.sin(x * 0.34) * 0.65;
      const distRiver = Math.abs(y - riverCenter);
      if (distRiver < 1.35) {
        elev = 0; // Low river basin
      } else if ((x >= 3 && x <= 4 && y >= 9 && y <= 11) || (x >= w - 5 && x <= w - 4 && y >= 4 && y <= 5)) {
        elev = 0; // Flanking ravines / gullies
      } else if (y <= 3 && x >= bridgeX - 2 && x <= bridgeX + 3) {
        // Commanding Kurgan Hill overlooking the crossing!
        const dKurgan = Math.hypot((x - (bridgeX + 0.5)) * 0.9, (y - 1.5) * 1.15);
        elev = dKurgan < 1.45 ? 3 : dKurgan < 2.6 ? 2 : 1;
      } else if (y >= 10 && y <= 12 && (x <= 5 || x >= w - 6)) {
        elev = 2; // Southern flanking observation rises
      } else if (y === 8 && (x === bridgeX - 2 || x === bridgeX + 2)) {
        elev = 2; // Overlook knolls facing the bridge
      }
      setTileElevation(state, x, y, elev);
    }
  }

  // 2. Winding river channel across the unified map
  for (let x = 0; x < w; x++) {
    const ry = Math.round(6.5 + Math.sin(x * 0.34) * 0.6);
    for (let dy = 0; dy <= 1; dy++) {
      const yy = Math.max(4, Math.min(h - 5, ry + dy));
      setTileTerrain(state, x, yy, 'water');
      setTileElevation(state, x, yy, 0);
    }
  }

  // 3. Main supply highway + cross-front dirt roads
  for (let y = 0; y < h; y++) {
    const isRiverTile = getTile(state, bridgeX, y)?.type === 'water';
    setTileTerrain(state, bridgeX, y, isRiverTile ? 'bridge' : 'road');
    if (isRiverTile) {
      // Twin-lane reinforced capital bridge deck
      setTileTerrain(state, bridgeX + 1, y, 'bridge');
    }
  }
  // Connect twin lane south/north bridgehead apron
  for (const [rx, ry] of [[bridgeX + 1, 5], [bridgeX + 1, 8], [bridgeX + 1, 9]]) {
    if (isInBounds(state, rx, ry) && getTile(state, rx, ry)?.type !== 'water') {
      setTileTerrain(state, rx, ry, 'road');
    }
  }
  // Lateral dirt supply tracks south (y=11) & north (y=4) reaching flanking crossings
  for (let x = westFordX; x <= pontoonX + 1; x++) {
    if (isInBounds(state, x, 11) && getTile(state, x, 11)?.type !== 'water') setTileTerrain(state, x, 11, 'road');
    if (isInBounds(state, x, 4) && getTile(state, x, 4)?.type !== 'water') setTileTerrain(state, x, 4, 'road');
  }
  // Eastern pontoon crossing approach roads + pre-emplaced side pontoon/ford road
  for (let y = 4; y <= 11; y++) {
    const tile = getTile(state, pontoonX, y);
    if (!tile) continue;
    if (tile.type === 'water') {
      setTileTerrain(state, pontoonX, y, 'pontoon');
    } else {
      setTileTerrain(state, pontoonX, y, 'road');
    }
  }
  // Western shallow engineer crossing approaches (water stays open for engineer_pontoon!)
  for (let y = 4; y <= 11; y++) {
    const tile = getTile(state, westFordX, y);
    if (tile && tile.type !== 'water') setTileTerrain(state, westFordX, y, 'road');
  }

  // 4. Overhead Anti-Drone Net Frames spanning key highway supply segments!
  for (const [nx, ny] of [[bridgeX, 9], [bridgeX, 10], [bridgeX, 11], [bridgeX, 4], [bridgeX, 3]]) {
    const t = getTile(state, nx, ny);
    if (t && t.type === 'road') t.antiDroneNet = true;
  }

  // 5. Forest windbreaks (лесополосы) along flanks & approaches
  const windbreaks = [
    [2, 9], [3, 9], [2, 10], [3, 10], [4, 10],
    [6, 9], [7, 9], [14, 9], [15, 9], [18, 9], [19, 9], [19, 10],
    [2, 4], [3, 4], [3, 3], [6, 3], [7, 3],
    [14, 3], [15, 3], [18, 3], [19, 4], [19, 3], [18, 5]
  ];
  for (const [fx, fy] of windbreaks) {
    const t = getTile(state, fx, fy);
    if (t && t.type === 'grass') setTileTerrain(state, fx, fy, 'forest');
  }

  // 6. Zigzag trenches & bridgehead village buildings/ruins
  const trenches = [
    [8, 8], [9, 9], [12, 9], [13, 8],
    [8, 5], [9, 5], [12, 5], [13, 5],
    [9, 2], [11, 2], [12, 2], [15, 5], [17, 5]
  ];
  for (const [tx, ty] of trenches) {
    const t = getTile(state, tx, ty);
    if (t && t.type !== 'water' && t.type !== 'bridge' && t.type !== 'pontoon') {
      setTileTerrain(state, tx, ty, 'trench');
    }
  }
  const structures = [
    [7, 10, 'building'], [13, 10, 'ruins'], [8, 4, 'building'],
    [12, 4, 'building'], [14, 4, 'ruins'], [7, 5, 'ruins'],
    [10, 2, 'bunker'], [11, 3, 'ruins']
  ];
  for (const [bx, by, btype] of structures) {
    const t = getTile(state, bx, by);
    if (t && t.type !== 'water' && t.type !== 'bridge' && t.type !== 'pontoon' && t.type !== 'road') {
      setTileTerrain(state, bx, by, btype);
    }
  }

  // 7. Battle-scarred craters & 2 persistent charred armored wrecks on the bridgehead approaches!
  for (const [cx, cy] of [[9, 8], [13, 4], [11, 9], [15, 8]]) {
    const t = getTile(state, cx, cy);
    if (t && t.type === 'grass') {
      setTileTerrain(state, cx, cy, 'crater');
      t.craterDepth = 1;
      t.scorched = true;
    }
  }
  state.wrecks = [
    { id: 'wreck_init_1', typeId: 'tnk', faction: 'red', x: bridgeX - 1, y: 8, yaw: 0.42, turretOff: false },
    { id: 'wreck_init_2', typeId: 'apc', faction: 'blue', x: bridgeX + 2, y: 5, yaw: -1.15, turretOff: false }
  ];
  for (const wr of state.wrecks) {
    const wt = getTile(state, wr.x, wr.y);
    if (wt) {
      wt.hasWreck = true;
      wt.scorched = true;
    }
  }
}

function genTrainingGround(state) {
  const w = state.width;
  const h = state.height;
  // Gentle valley with river at y=4..5, capital road bridge at x=7, overlook height at [6,6]
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let elev = 1;
      if (y === 4 || y === 5) elev = 0;
      else if (x === 6 && y === 6) elev = 2; // Target overlook height by the bridge!
      else if (x === 8 && y === 6) elev = 2;
      else if (y <= 2 && x >= 5 && x <= 9) elev = 2;
      setTileElevation(state, x, y, elev);
    }
  }
  for (let x = 0; x < w; x++) {
    setTileTerrain(state, x, 4, 'water');
    setTileTerrain(state, x, 5, 'water');
  }
  for (let y = 0; y < h; y++) {
    setTileTerrain(state, 7, y, (y === 4 || y === 5) ? 'bridge' : 'road');
  }
  const netTile = getTile(state, 7, 7);
  if (netTile) netTile.antiDroneNet = true;
  // Overlook height trench by the bridge + scenic flanking trees & cover
  setTileTerrain(state, 6, 6, 'trench');
  setTileTerrain(state, 8, 6, 'trench');
  for (const [fx, fy] of [[3, 6], [4, 6], [4, 7], [10, 6], [10, 7], [4, 3], [10, 3]]) {
    if (isInBounds(state, fx, fy)) setTileTerrain(state, fx, fy, 'forest');
  }
  setTileTerrain(state, 5, 7, 'ruins');
  setTileTerrain(state, 9, 7, 'building');
}

export function generateMap(state) {
  resetGridToGrass(state);
  const genType = state.scenario?.mapGen || 'random';

  switch (genType) {
    case 'bridgehead':
      genBridgehead(state);
      break;
    case 'training_ground':
      genTrainingGround(state);
      break;
    case 'tutorial_1':
      genTutorial1(state);
      break;
    case 'tutorial_2':
      genTutorial2(state);
      break;
    case 'tutorial_3':
      genTutorial3(state);
      break;
    case 'highway_ambush':
      genHighwayAmbush(state);
      break;
    case 'urban':
      genUrban(state);
      break;
    case 'industrial':
      genIndustrial(state);
      break;
    case 'river':
      genRiver(state);
      break;
    case 'siege':
      genSiege(state);
      break;
    case 'defense':
      genDefense(state);
      break;
    default:
      genRandomBattle(state);
      break;
  }

  ensureSupplyNodesPassable(state);

  // Ensure no passable cover tile (ruins / building / trench) is sealed on all 4 sides by impassable blocks
  const midY = Math.floor(state.height / 2);
  for (let y = 0; y < state.height; y++) {
    for (let x = 0; x < state.width; x++) {
      const tile = getTile(state, x, y);
      if (!tile || (tile.type !== 'ruins' && tile.type !== 'building' && tile.type !== 'trench')) continue;
      const hasExit = CARDINAL_DIRS.some(([dx, dy]) => {
        const nb = getTile(state, x + dx, y + dy);
        return nb && TERRAIN[nb.type]?.footPassable;
      });
      if (!hasExit) {
        const dy = y > midY ? 1 : -1;
        const ny = Math.max(0, Math.min(state.height - 1, y + dy));
        if (ny !== y) setTileTerrain(state, x, ny, 'road');
      }
    }
  }

  return state;
}

/**
 * Compute single-tile entry movement cost for unit at (x, y).
 * Returns Infinity if out of bounds, occupied by an enemy, or impassable for unit chassis/weather.
 * @param {object} state
 * @param {object} unit
 * @param {number} x
 * @param {number} y
 * @returns {number}
 */
// Module-local scratch buffers (purely overwritten on every call — 100% deterministic, zero GC churn)
let _scratchSize = 0;
let _occBuf = null;
let _reachBestCost = null;
let _reachCameFrom = null;
let _reachHasKey = null;
let _reachQKey = null;
let _reachQCost = null;
let _supDistBuf = null;
let _supSrcIdxBuf = null;
let _supLeashDistBuf = null;
let _supLeashSrcIdxBuf = null;
let _supQxBuf = null;
let _supQyBuf = null;
let _supOccBuf = null;

function ensureScratchBuffers(size) {
  if (_scratchSize >= size) return;
  _scratchSize = size;
  _occBuf = new Int8Array(size);
  _reachBestCost = new Float32Array(size);
  _reachCameFrom = new Int32Array(size);
  _reachHasKey = new Uint8Array(size);
  _reachQKey = new Int32Array(size * 3);
  _reachQCost = new Float32Array(size * 3);
  _supDistBuf = new Int16Array(size);
  _supSrcIdxBuf = new Int16Array(size);
  _supLeashDistBuf = new Int16Array(size);
  _supLeashSrcIdxBuf = new Int16Array(size);
  _supQxBuf = new Int16Array(size);
  _supQyBuf = new Int16Array(size);
  _supOccBuf = new Int8Array(size);
}

function buildOccupancyGrid(state, unitTeam, selfUid = null, targetBuf = null) {
  const w = state.width;
  const h = state.height;
  const size = w * h;
  ensureScratchBuffers(size);
  const occ = targetBuf || _occBuf;
  occ.fill(0, 0, size);
  const units = state.units;
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (!u || !u.alive || u.embarkedInId !== null || u.uid === selfUid) continue;
    if (u.x >= 0 && u.x < w && u.y >= 0 && u.y < h) {
      const occType = getUnitType(u.typeId);
      if (occType?.staticObj) {
        occ[u.y * w + u.x] = -2;
      } else {
        occ[u.y * w + u.x] = u.team === unitTeam ? 1 : -1;
      }
    }
  }
  return occ;
}

export function isCityStreet(state, tile) {
  return state.scenarioId === 'bakhmut' && !tile.hasBarricade && !tile.sealedRubble &&
    (tile.type === 'road' || tile.type === 'grass' || tile.type === 'crater' || tile.type === 'bridge');
}

// Local metres from the centre of the landing. Ordinary entrance bays use
// (gx + gy) % 2. The west corner starts at -0.77, the east wing at wx 35.
const STREET_PORTALS = {
  front_left_6x2: [[1,9,0,1,-.3275,.52], [3,9,0,1,-.5,.52],
    [5,9,0,1,.18,.52], [5,9,1,0,.85,-.26]],
  front_center_low_3x2: [[8,9,0,1,.5,.52]],
  front_right_intact_3x2: [[12,9,0,1,.5,.52]],
  east_front_ruin_3x2: [[16,9,0,1,-.87,.56]],
  back_left_graffiti_2x3: [[1,5,-1,0,-.72,-.5]],
  back_left_5f_3x2: [[4,6,0,1,-.5,.52]],
  back_center_5f_3x2: [[8,6,0,1,-.5,.52]],
  back_right_5f_3x2: [[12,6,0,1,-.5,.52]],
  // Gutted court has a central ground deck stair and a south cut cap.
  east_back_gutted_3x2: [[16,6,0,1,0,.64]]
};

function panelId(t) {
  return t && (t.type === 'building' || t.type === 'urban_block') && STREET_PORTALS[t.buildingId]
    ? t.buildingId : null;
}

// (16,9) shares the static mesh of (17,9). Keep its mesh batching flag.
function sealed(t,x,y) {
  return t.sealedRubble && !(x === 16 && y === 9 && t.buildingId === 'east_front_ruin_3x2');
}

export function getCellPortal(map, ax, ay, bx, by) {
  const grid = map.grid || map;
  const a = grid[ay]?.[ax], b = grid[by]?.[bx];
  const id = panelId(a);
  if (!id || panelId(b) === id) return null;
  for (const [x,y,dx,dy,ox,oz] of STREET_PORTALS[id]) {
    if (ax === x && ay === y && bx === x+dx && by === y+dy) return {dx,dy,ox,oz};
  }
  // A destroyed bay also opens the adjoining rooms to the rubble.
  return b?.type === 'ruins' && b.buildingId === id
    ? {dx:bx-ax,dy:by-ay,ox:bx-ax,oz:by-ay} : null;
}

export function canTraverseCellEdge(map, ax, ay, bx, by) {
  if (Math.abs(bx-ax) + Math.abs(by-ay) !== 1) return false;
  const grid = map.grid || map;
  const a = grid[ay]?.[ax], b = grid[by]?.[bx];
  if (!a || !b || sealed(a,ax,ay) || sealed(b,bx,by)) return false;
  const from = panelId(a), to = panelId(b);
  if (from === to) return true;
  if (from && to) return false;
  return Boolean(from ? getCellPortal(map,ax,ay,bx,by) : getCellPortal(map,bx,by,ax,ay));
}

export function getMoveCost(state, unit, x, y, occGrid = null, remApOverride = null) {
  if (!unit || !isInBounds(state, x, y)) return Infinity;

  const uType = getUnitType(unit.typeId);
  if (uType?.staticObj || unit.maxAp === 0) return Infinity;

  if (occGrid) {
    if (occGrid[y * state.width + x] < 0) return Infinity;
  } else {
    const occ = getUnitAt(state, x, y);
    if (occ && occ.uid !== unit.uid && (occ.team !== unit.team || getUnitType(occ.typeId)?.staticObj)) {
      return Infinity;
    }
  }

  const tile = getTile(state, x, y);
  const terrain = tile ? TERRAIN[tile.type] : null;
  const chassisId = uType?.chassis || unit.chassis || 'foot';
  const chassis = CHASSIS[chassisId];
  const weather = WEATHER[state.weather] || WEATHER.clear;
  if (!tile || !terrain || !chassis) return Infinity;

  if (chassis.isAir) {
    if (chassisId === 'air_low' && state.weather === 'fog_wind') {
      return 1.5;
    }
    return 1;
  }

  if (chassis.isNaval) {
    if (weather.freezesWater) return Infinity;
    return terrain.navalPassable ? (terrain.moveCost || 1) : Infinity;
  }

  // The collapsed wing has no foothold, even for heavy-climb infantry.
  if (sealed(tile,x,y) || (chassis.isVehicle && tile.hasWreck)) return Infinity;

  // Land chassis: foot, uav_crew, wheeled, tracked
  if (tile.type === 'water') {
    if (weather.freezesWater && terrain.icePassableFoot && (chassisId === 'foot' || chassisId === 'uav_crew')) {
      return terrain.iceMoveCost || 2;
    }
    return Infinity;
  }

  if (chassis.isVehicle && !terrain.vehiclePassable) return Infinity;
  if (chassis.isVehicle && (tile.type === 'building' || tile.type === 'ruins' || tile.type === 'barricade' || tile.hasBarricade || tile.type === 'water' || tile.type === 'urban_block' || tile.type === 'bunker' || tile.type === 'trench' || tile.type === 'forest')) {
    return Infinity;
  }
  if (chassisId === 'wheeled' && terrain.wheeledPassable === false) return Infinity;
  if (!chassis.isVehicle && !terrain.footPassable) return Infinity;
  // Heavy 82-mm mortar crews (`mor`) cannot enter ceilinged 5-story apartment blocks or scramble over solid building walls
  const isHeavyMortarCrew = unit.typeId === 'mor';
  if (isHeavyMortarCrew && (tile.type === 'building' || tile.type === 'urban_block')) {
    return Infinity;
  }

  if (panelId(tile)) return 2;
  if (isCityStreet(state, tile)) return 1;
  if (terrain.isRoad) {
    const roadBase = chassis.isVehicle ? (GAME_CONSTANTS.VEHICLE_ROAD_COST || 1) : chassis.roadCost;
    if (tile.hasBarricade) {
      return chassis.isVehicle ? Infinity : Math.max(2, roadBase + (isHeavyMortarCrew ? 2 : 1));
    }
    if (tile.hasWreck) {
      return roadBase + (chassis.isVehicle ? 2 : 1);
    }
    return roadBase;
  }

  const vehOpenBase = state?.scenarioId === 'bakhmut'
    ? 2
    : (GAME_CONSTANTS.VEHICLE_OPEN_COST || 3);
  let baseCost = chassis.isVehicle
    ? vehOpenBase
    : (!chassis.isVehicle && terrain.footMoveCost != null
        ? terrain.footMoveCost
        : terrain.moveCost);
  if (isHeavyMortarCrew) {
    baseCost += 1;
  }
  if (chassis.isVehicle && terrain.vehicleMovePenalty) {
    baseCost += terrain.vehicleMovePenalty;
  }
  if (tile.hasWreck) {
    baseCost += chassis.isVehicle ? 2 : 1;
  }

  let mult = 1.0;
  if (chassisId === 'wheeled') mult = weather.wheeledOffroadMult ?? 1.0;
  else if (chassisId === 'tracked') mult = weather.trackedOffroadMult ?? 1.0;
  else mult = weather.footOffroadMult ?? 1.0;

  let finalCost = Math.round(baseCost * mult * 100) / 100;
  // Heavy barricade / breached wall climb (`urban_block`): foot squads can scramble over using >= 2 AP
  // (burns 3 AP normally, or full remaining AP when 2 <= remAp < 3; vehicles remain strictly blocked).
  if (!chassis.isVehicle && terrain.heavyClimb) {
    const minClimb = terrain.footClimbMinAp || 2;
    const remAp = remApOverride != null ? remApOverride : getRemainingMoveApBudget(unit);
    if (remAp >= minClimb - 1e-4 && remAp < finalCost) {
      finalCost = Math.round(remAp * 100) / 100;
    }
  }
  return finalCost;
}

export function getStepCost(state, unit, fromX, fromY, toX, toY, occGrid = null, remApOverride = null) {
  if (!CHASSIS[getUnitType(unit?.typeId)?.chassis]?.isAir && !canTraverseCellEdge(state,fromX,fromY,toX,toY)) return Infinity;
  const base = getMoveCost(state, unit, toX, toY, occGrid, remApOverride);
  if (!Number.isFinite(base)) return Infinity;

  const uType = getUnitType(unit.typeId);
  const chassis = CHASSIS[uType?.chassis || 'foot'];
  const tile = getTile(state, toX, toY);
  const terrain = tile ? TERRAIN[tile.type] : null;

  if (!chassis || chassis.isAir || chassis.isNaval || isCityStreet(state, tile) || terrain?.isRoad || tile?.type === 'building' || tile?.type === 'urban_block') {
    return base;
  }

  const elevDiff = getElevation(state, toX, toY) - getElevation(state, fromX, fromY);
  if (elevDiff > 0) {
    return Math.round((base + elevDiff * 0.5) * 100) / 100;
  }
  return base;
}

/**
 * True A* shortest-path search accounting for getMoveCost, elevation delta, and enemy collisions.
 * @param {object} state
 * @param {object} unit
 * @param {number} tx
 * @param {number} ty
 * @returns {{ reachable: boolean, cost: number, path: Array<{ x: number, y: number }> }}
 */
export function findPath(state, unit, tx, ty) {
  if (!unit || !unit.alive || !isInBounds(state, tx, ty)) {
    return { reachable: false, cost: Infinity, path: [] };
  }
  const uType = getUnitType(unit.typeId);
  if (uType?.staticObj) {
    return { reachable: false, cost: Infinity, path: [] };
  }
  if (unit.x === tx && unit.y === ty) {
    return { reachable: true, cost: 0, path: [{ x: tx, y: ty }] };
  }

  const destOcc = getUnitAt(state, tx, ty);
  if (destOcc && destOcc.uid !== unit.uid) {
    return { reachable: false, cost: Infinity, path: [] };
  }
  if (!Number.isFinite(getMoveCost(state, unit, tx, ty))) {
    return { reachable: false, cost: Infinity, path: [] };
  }

  const width = state.width;
  const height = state.height;
  const occGrid = buildOccupancyGrid(state, unit.team, unit.uid);
  const moveBudget = getRemainingMoveApBudget(unit);
  const startKey = unit.y * width + unit.x;
  const goalKey = ty * width + tx;

  const gScore = new Float64Array(width * height);
  gScore.fill(Infinity);
  gScore[startKey] = 0;
  const cameFrom = new Int32Array(width * height);
  cameFrom.fill(-1);
  const closed = new Uint8Array(width * height);
  const open = [
    {
      x: unit.x,
      y: unit.y,
      key: startKey,
      g: 0,
      f: manhattanDist(unit.x, unit.y, tx, ty) * 0.5
    }
  ];

  while (open.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i].f < open[bestIdx].f) bestIdx = i;
    }
    const cur = open[bestIdx];
    open[bestIdx] = open[open.length - 1];
    open.pop();

    if (cur.key === goalKey) {
      const path = [];
      let trace = goalKey;
      while (trace !== -1) {
        const py = Math.floor(trace / width);
        const px = trace % width;
        path.push({ x: px, y: py });
        trace = cameFrom[trace];
      }
      path.reverse();
      return {
        reachable: true,
        cost: Math.round(cur.g * 100) / 100,
        path
      };
    }

    if (closed[cur.key]) continue;
    closed[cur.key] = 1;

    for (let d = 0; d < 4; d++) {
      const nx = cur.x + CARDINAL_DIRS[d][0];
      const ny = cur.y + CARDINAL_DIRS[d][1];
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const nKey = ny * width + nx;
      if (closed[nKey]) continue;

      const remAtStep = Math.max(0, moveBudget - cur.g);
      const stepCost = getStepCost(state, unit, cur.x, cur.y, nx, ny, occGrid, remAtStep);
      if (!Number.isFinite(stepCost)) continue;

      const tentativeG = Math.round((cur.g + stepCost) * 100) / 100;
      if (tentativeG < gScore[nKey]) {
        gScore[nKey] = tentativeG;
        cameFrom[nKey] = cur.key;
        const h = (Math.abs(nx - tx) + Math.abs(ny - ty)) * 0.5;
        open.push({
          x: nx,
          y: ny,
          key: nKey,
          g: tentativeG,
          f: tentativeG + h
        });
      }
    }
  }

  return { reachable: false, cost: Infinity, path: [] };
}

export function isInfantry3ApMoveBudgetUnit(unit) {
  return unit?.typeId === 'ass';
}

// Movement restrictions do not consume the combat reserve.
export function getRemainingMoveApBudget(unit) {
  if (!unit?.alive || unit.status === 'immobilized' || unit.ambushPosture || unit.embarkedInId != null) return 0;
  return getAvailableMoveAp(unit);
}

/** Dijkstra flood within the remaining movement budget, plus turn-one paradrops. */
export function getReachableTiles(state, unit, opts = null) {
  if (!unit || !unit.alive || unit.status === 'immobilized' || getAvailableMoveAp(unit) <= 0) {
    return [];
  }
  const uType = getUnitType(unit.typeId);
  if (uType?.staticObj) return [];
  const moveBudget = getRemainingMoveApBudget(unit);
  if (moveBudget <= 0) return [];

  const includePath = opts?.includePath !== false;
  const width = state.width;
  const height = state.height;
  const size = width * height;
  ensureScratchBuffers(size);
  const occGrid = buildOccupancyGrid(state, unit.team, unit.uid, _occBuf);
  const startKey = unit.y * width + unit.x;
  const bestCost = _reachBestCost;
  bestCost.fill(Infinity, 0, size);
  bestCost[startKey] = 0;
  const cameFrom = _reachCameFrom;
  cameFrom.fill(-1, 0, size);
  const qKey = _reachQKey;
  const qCost = _reachQCost;
  let qLen = 1;
  qKey[0] = startKey;
  qCost[0] = 0;
  const maxApLim = moveBudget + 1e-4;
  const grid = state.grid;
  const elevGrid = state.elevation;
  const chassisId = uType?.chassis || unit.chassis || 'foot';
  const chassis = CHASSIS[chassisId];
  const weather = WEATHER[state.weather] || WEATHER.clear;
  const isAir = Boolean(chassis?.isAir);
  const isNaval = Boolean(chassis?.isNaval);
  const isVehicle = Boolean(chassis?.isVehicle);
  const isWheeled = chassisId === 'wheeled';
  const isFootOrCrew = chassisId === 'foot' || chassisId === 'uav_crew';
  const isHeavyMortarCrew = unit.typeId === 'mor';
  const freezesWater = Boolean(weather.freezesWater);
  const airCost = isAir ? (chassisId === 'air_low' && state.weather === 'fog_wind' ? 1.5 : 1) : 1;
  const vehRoadCost = GAME_CONSTANTS.VEHICLE_ROAD_COST || 1;
  const vehOpenCost = state?.scenarioId === 'bakhmut' ? 2 : (GAME_CONSTANTS.VEHICLE_OPEN_COST || 3);
  const isBakhmutStreetMap = state?.scenarioId === 'bakhmut';
  const footRoadCost = chassis?.roadCost ?? 1;
  const offroadMult = isWheeled
    ? (weather.wheeledOffroadMult ?? 1.0)
    : chassisId === 'tracked'
      ? (weather.trackedOffroadMult ?? 1.0)
      : (weather.footOffroadMult ?? 1.0);

  // Binary min-heap priority queue (replaces O(Q^2) linear scan on high-AP armor/recon units!)
  while (qLen > 0) {
    const curKey = qKey[0];
    const curCost = qCost[0];
    qLen--;
    if (qLen > 0) {
      const lastK = qKey[qLen];
      const lastC = qCost[qLen];
      let pi = 0;
      while (true) {
        const li = (pi << 1) + 1;
        if (li >= qLen) break;
        const ri = li + 1;
        const ci = (ri < qLen && qCost[ri] < qCost[li]) ? ri : li;
        if (qCost[ci] >= lastC) break;
        qKey[pi] = qKey[ci];
        qCost[pi] = qCost[ci];
        pi = ci;
      }
      qKey[pi] = lastK;
      qCost[pi] = lastC;
    }
    if (curCost > bestCost[curKey] + 1e-5) continue;

    const cx = curKey % width;
    const cy = (curKey - cx) / width;
    const curElev = elevGrid[cy][cx] ?? 0;

    for (let d = 0; d < 4; d++) {
      const nx = cx + CARDINAL_DIRS[d][0];
      const ny = cy + CARDINAL_DIRS[d][1];
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;

      const nKey = ny * width + nx;
      if (occGrid[nKey] < 0) continue;

      let stepCost = Infinity;
      if (isAir) {
        stepCost = airCost;
      } else {
        const tile = grid[ny][nx];
        if (!canTraverseCellEdge(state,cx,cy,nx,ny) || (isVehicle && tile.hasWreck)) continue;
        const tt = tile.type;
        if (isFootOrCrew && !isHeavyMortarCrew && panelId(tile)) {
          stepCost = 2;
        } else if (!isNaval && isBakhmutStreetMap && !tile.hasBarricade && (tt === 'road' || tt === 'grass' || tt === 'crater' || tt === 'bridge')) {
          stepCost = 1;
        } else {
          const terrain = TERRAIN[tt];
          if (!terrain) continue;
          if (isNaval) {
            if (freezesWater || !terrain.navalPassable) continue;
            stepCost = terrain.moveCost || 1;
          } else if (tt === 'water') {
            if (!(freezesWater && terrain.icePassableFoot && isFootOrCrew)) continue;
            stepCost = terrain.iceMoveCost || 2;
          } else if (isVehicle) {
            if (!terrain.vehiclePassable || tt === 'building' || tt === 'ruins' || tt === 'barricade' || tile.hasBarricade || tt === 'urban_block' || tt === 'bunker' || tt === 'trench' || tt === 'forest') continue;
            if (isWheeled && terrain.wheeledPassable === false) continue;
            if (terrain.isRoad) {
              stepCost = vehRoadCost + (tile.hasWreck ? 2 : 0);
            } else {
              const base = (vehOpenCost + (terrain.vehicleMovePenalty || 0) + (tile.hasWreck ? 2 : 0)) * offroadMult;
              const eDiff = (elevGrid[ny][nx] ?? 0) - curElev;
              stepCost = eDiff > 0 ? base + eDiff * 0.5 : base;
            }
          } else {
            if (!terrain.footPassable) continue;
            if (isHeavyMortarCrew && (tt === 'building' || tt === 'urban_block')) continue;
            if (terrain.isRoad) {
              stepCost = tile.hasBarricade
                ? Math.max(2, footRoadCost + (isHeavyMortarCrew ? 2 : 1))
                : (footRoadCost + (tile.hasWreck ? 1 : 0));
            } else {
              const rawBase = (terrain.footMoveCost != null ? terrain.footMoveCost : terrain.moveCost)
                + (isHeavyMortarCrew ? 1 : 0)
                + (tile.hasWreck ? 1 : 0);
              let base = Math.round(rawBase * offroadMult * 100) / 100;
              if (terrain.heavyClimb) {
                const remAp = moveBudget - curCost;
                const minClimb = terrain.footClimbMinAp || 2;
                if (remAp < minClimb - 1e-4) continue;
                if (remAp < base) base = Math.round(remAp * 100) / 100;
              }
              const eDiff = (tt === 'building' || tt === 'urban_block') ? 0 : ((elevGrid[ny][nx] ?? 0) - curElev);
              stepCost = eDiff > 0 ? base + eDiff * 0.5 : base;
            }
          }
        }
      }

      const nextCost = curCost + stepCost;
      if (nextCost > maxApLim) continue;

      if (nextCost + 1e-5 < bestCost[nKey]) {
        bestCost[nKey] = nextCost;
        cameFrom[nKey] = curKey;
        if (qLen < qKey.length) {
          let ci = qLen++;
          while (ci > 0) {
            const par = (ci - 1) >> 1;
            if (qCost[par] <= nextCost) break;
            qKey[ci] = qKey[par];
            qCost[ci] = qCost[par];
            ci = par;
          }
          qKey[ci] = nKey;
          qCost[ci] = nextCost;
        }
      }
    }
  }

  const canParadrop = Boolean(
    uType?.abilities?.includes('paradrop') &&
    !unit.moved &&
    state.turn === 1 &&
    moveBudget >= GAME_CONSTANTS.PARADROP_AP_COST
  );
  const results = [];
  const hasKey = canParadrop ? _reachHasKey : null;
  if (hasKey) hasKey.fill(0, 0, size);
  const maxStepRad = Math.ceil(moveBudget) + 1;
  const minGy = Math.max(0, unit.y - maxStepRad);
  const maxGy = Math.min(height - 1, unit.y + maxStepRad);
  const minGx = Math.max(0, unit.x - maxStepRad);
  const maxGx = Math.min(width - 1, unit.x + maxStepRad);
  for (let gy = minGy; gy <= maxGy; gy++) {
    const rowOff = gy * width;
    for (let gx = minGx; gx <= maxGx; gx++) {
      const key = rowOff + gx;
      const cost = bestCost[key];
      if (!Number.isFinite(cost) || key === startKey) continue;
      // Friendly endpoints are candidates for rotation only. Ordinary moves and AI
      // pathfinding must continue to end on empty tiles.
      if (occGrid[key] !== 0 && !(opts?.includeAllies && occGrid[key] === 1)) continue;

      if (hasKey) hasKey[key] = 1;
      if (includePath) {
        const path = [];
        let trace = key;
        while (trace !== -1) {
          const tx = trace % width;
          path.push({ x: tx, y: (trace - tx) / width });
          trace = cameFrom[trace];
        }
        path.reverse();
        results.push({ x: gx, y: gy, cost, path });
      } else {
        results.push({ x: gx, y: gy, cost, key });
      }
    }
  }

  // Turn 1 airborne paradrop across any passable unoccupied tile
  if (canParadrop) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (x === unit.x && y === unit.y) continue;
        const key = y * width + x;
        if (hasKey[key] || occGrid[key] !== 0) continue;
        if (!Number.isFinite(getMoveCost(state, unit, x, y, occGrid))) continue;
        hasKey[key] = 1;
        results.push({
          x,
          y,
          key,
          cost: GAME_CONSTANTS.PARADROP_AP_COST,
          path: includePath
            ? [
                { x: unit.x, y: unit.y },
                { x, y }
              ]
            : null
        });
      }
    }
  }

  if (!includePath) {
    results._cameFrom = cameFrom;
    results._width = width;
  }

  return results;
}

export function reconstructPathFromReachable(reachable, tileKey) {
  if (!reachable || !reachable._cameFrom || tileKey == null) return null;
  const cameFrom = reachable._cameFrom;
  const width = reachable._width || 18;
  const path = [];
  let trace = tileKey;
  let guard = 0;
  while (trace !== -1 && guard++ < 256) {
    const tx = trace % width;
    path.push({ x: tx, y: (trace - tx) / width });
    trace = cameFrom[trace];
  }
  path.reverse();
  return path.length >= 2 ? path : null;
}

export const OVERWATCH_UNIT_TYPES = Object.freeze(['inf', 'ass', 'atg', 'tnk']);
export const OVERWATCH_COVER_TYPES = Object.freeze(['building', 'ruins', 'bunker', 'trench']);
export const ARMOR_SHIELD_PROVIDERS = Object.freeze(['tnk', 'apc']);
export const ARMOR_SHIELD_RECEIVERS = Object.freeze(['inf', 'ass', 'eng']);

/**
 * Returns true if `(gx, gy)` is within tactical contact (`<= contactRange` tiles)
 * of at least one living opposing unit.
 */
export function isUnitInTacticalContact(state, team, gx, gy, contactRange = GAME_CONSTANTS.ARMOR_SHIELD_CONTACT_RANGE || 6) {
  if (!state || !Number.isInteger(gx) || !Number.isInteger(gy)) return false;
  const enemyTeam = team === 'player' ? 'enemy' : 'player';
  const units = state.units;
  for (let i = 0; i < units.length; i++) {
    const e = units[i];
    if (!e || !e.alive || e.team !== enemyTeam || e.embarkedInId != null) continue;
    if (Math.abs(gx - e.x) + Math.abs(gy - e.y) <= contactRange) return true;
  }
  return false;
}

/**
 * Overwatch Fire Discipline:
 * - Rifle squads (`inf`, `ass`) IGNORE heavy/medium armor (`tnk`, `apc`, `ifv`) and hold fire for open infantry / unarmored trucks.
 * - Anti-armor Overwatch (`atg`, `tnk`) intercepts armored vehicles (`tnk`, `apc`, `ifv`).
 */
export function canWatcherOverwatchTarget(watcherTypeId, targetTypeId, targetArmor = 0) {
  const isArmored = targetArmor > 0 || targetTypeId === 'tnk' || targetTypeId === 'apc' || targetTypeId === 'ifv';
  if (watcherTypeId === 'inf' || watcherTypeId === 'ass') {
    return !isArmored;
  }
  if (watcherTypeId === 'atg' || watcherTypeId === 'tnk') {
    return isArmored;
  }
  if (watcherTypeId === 'apc' || watcherTypeId === 'ifv') {
    return true;
  }
  return false;
}

/**
 * Returns true if tile (x, y) is currently covered by active smoke.
 */
export function isTileSmoked(state, x, y) {
  const list = state?.smokeTiles;
  if (!Array.isArray(list) || list.length === 0) return false;
  const curTurn = state.turn || 1;
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    if (s && s.x === x && s.y === y && (s.expiresTurn ?? (curTurn + 1)) > curTurn) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true if tile (x, y) is currently illuminated by an active illumination flare
 * (radius 2 tiles, removing dusk/night/ash-storm visibility penalty & enemy concealment).
 */
export function isTileIlluminatedByFlare(state, x, y, team = null) {
  const list = state?.flareTiles;
  if (!Array.isArray(list) || list.length === 0) return false;
  const curTurn = state.turn || 1;
  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    if (!f || (f.expiresTurn ?? (curTurn + 1)) <= curTurn) continue;
    if (team && f.team && f.team !== team) continue;
    const rad = f.radius ?? (GAME_CONSTANTS.FLARE_RADIUS || 2);
    if (Math.max(Math.abs(f.x - x), Math.abs(f.y - y)) <= rad) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true if infantry (`inf`, `ass`, `eng`) at `(gx, gy)` is adjacent (dist === 1)
 * to a living friendly `tnk` or `apc` AND inside tactical contact (`<= 6` tiles to nearest living enemy),
 * granting +35% open-ground defense & Overwatch immunity without Turn-1 HQ inflation.
 */
export function isArmorShieldedAt(state, unit, gx = unit?.x, gy = unit?.y) {
  if (!state || !unit || !unit.alive || unit.embarkedInId != null) return false;
  const tid = unit.typeId;
  if (tid !== 'inf' && tid !== 'ass' && tid !== 'eng') return false;
  if (!Number.isInteger(gx) || !Number.isInteger(gy)) return false;
  const units = state.units;
  const team = unit.team;
  const uid = unit.uid;
  const contactRange = GAME_CONSTANTS.ARMOR_SHIELD_CONTACT_RANGE || 6;
  let adjArmor = false;
  let inContact = false;
  for (let i = 0; i < units.length; i++) {
    const other = units[i];
    if (!other || !other.alive || other.uid === uid || other.embarkedInId != null) continue;
    if (other.team === team) {
      if (!adjArmor && (other.typeId === 'tnk' || other.typeId === 'apc')) {
        if (Math.abs(gx - other.x) + Math.abs(gy - other.y) === 1) adjArmor = true;
      }
    } else if (!inContact) {
      if (Math.abs(gx - other.x) + Math.abs(gy - other.y) <= contactRange) inContact = true;
    }
    if (adjArmor && inContact) return true;
  }
  return false;
}

/**
 * Returns true if `watcher` is currently eligible to perform an automatic Overwatch shot.
 */
export function isOverwatchUnitReady(state, watcher) {
  if (!state || !watcher || !watcher.alive || watcher.embarkedInId != null) return false;
  const wtid = watcher.typeId;
  const wType = getUnitType(wtid);
  if (!wType || wType.category === 'artillery' || wType.abilities?.includes('indirect')) return false;
  const isBaseOwType = wtid === 'inf' || wtid === 'ass' || wtid === 'atg' || wtid === 'tnk';
  const isDefendArmorOw = Boolean(watcher.entrenched && (wtid === 'apc' || wtid === 'ifv'));
  if (!isBaseOwType && !isDefendArmorOw) return false;
  if (watcher.suppressed || watcher.status === 'suppressed' || watcher.status === 'concussed') return false;
  if (watcher.spotted || watcher.ambushRevealed) return false;
  if (watcher.overwatchUsedThisTurn) return false;
  if (watcher.ammo !== null && watcher.ammo !== undefined && watcher.ammo <= 0) return false;
  const tile = state.grid[watcher.y]?.[watcher.x];
  if (!tile) return false;
  if (watcher.entrenched || wtid === 'tnk') {
    return tile.type !== 'water';
  }
  const tt = tile.type;
  return tt === 'building' || tt === 'ruins' || tt === 'bunker' || tt === 'trench';
}

/**
 * Compute all opposing Overwatch watchers that would intercept `movingUnit` stepping onto `(gx, gy)`.
 * Supports `{ visibleOnly: true }` for honest Fog-of-War UI hover preview before click.
 */
export function getOverwatchThreatsForTile(state, movingUnit, gx, gy, opts = {}) {
  if (!state || !movingUnit || !movingUnit.alive || !isInBounds(state, gx, gy)) return [];
  const mType = getUnitType(movingUnit.typeId);
  const mChassis = CHASSIS[mType?.chassis || 'foot'];
  if (!mChassis || mChassis.isAir || mChassis.isNaval) return [];

  const destTile = state.grid[gy]?.[gx];
  const destCover = destTile ? (TERRAIN[destTile.type]?.cover || 0) : 0;
  if (destCover > 0) return [];
  if (isTileSmoked(state, gx, gy)) return [];
  if (isArmorShieldedAt(state, movingUnit, gx, gy)) return [];

  const maxOwRange = GAME_CONSTANTS.OVERWATCH_RANGE || 4;
  const dmgMult = GAME_CONSTANTS.OVERWATCH_DAMAGE_MULT || 0.5;
  const enemyTeam = movingUnit.team === 'player' ? 'enemy' : 'player';
  const fogGrid = opts.visibleOnly ? state.fog?.[movingUnit.team === 'enemy' ? 'ai' : 'player'] : null;
  const units = state.units;
  const threats = [];

  const isV2 = isBakhmutTacticalV2(state);
  const movingIsArmor = Boolean((mType?.armor || 0) > 0 || movingUnit.typeId === 'tnk' || movingUnit.typeId === 'apc' || movingUnit.typeId === 'ifv');
  for (let i = 0; i < units.length; i++) {
    const w = units[i];
    if (!w || !w.alive || w.team !== enemyTeam || w.embarkedInId != null) continue;
    const dist = Math.abs(w.x - gx) + Math.abs(w.y - gy);
    const wTile = state.grid[w.y]?.[w.x];
    const inBuildingCover = Boolean(wTile && (wTile.type === 'building' || wTile.type === 'ruins' || wTile.type === 'bunker'));
    const canRpgBuildingAmbush = Boolean(
      isV2 &&
      movingIsArmor &&
      inBuildingCover &&
      (
        (w.typeId === 'ass' && (w.rpgAmmo ?? 1) > 0 && dist <= (BAKHMUT_TACTICAL_V2.RPG_AMBUSH_MAX_RANGE || 3)) ||
        (w.typeId === 'atg' && dist <= maxOwRange)
      )
    );
    if (!canRpgBuildingAmbush && !canWatcherOverwatchTarget(w.typeId, movingUnit.typeId, mType?.armor || 0)) continue;
    if (dist < 1 || dist > maxOwRange) continue;
    if (!isOverwatchUnitReady(state, w)) continue;
    if (opts.visibleOnly) {
      const visible = Boolean(
        w.spotted || (fogGrid?.[w.y]?.[w.x] === 0 && w.concealedFor?.[movingUnit.team] !== true)
      );
      if (!visible) continue;
    }
    if (isTileSmoked(state, w.x, w.y)) continue;
    if (!hasLos(state, w.x, w.y, gx, gy)) continue;

    const wType = getUnitType(w.typeId);
    let armorFactor = 1.0;
    if ((mType?.armor || 0) > 0 && w.typeId === 'atg') {
      armorFactor = 1.25;
    }
    let damage = Math.max(1, Math.round((wType?.damage || 20) * dmgMult * armorFactor));
    let apPenalty = GAME_CONSTANTS.OVERWATCH_AP_PENALTY || 1;
    if (canRpgBuildingAmbush) {
      const maxHp = Math.max(1, movingUnit.maxHp || mType?.hp || 100);
      damage = Math.max(30, Math.round(maxHp * (BAKHMUT_TACTICAL_V2.RPG_AMBUSH_ARMOR_HP_FRAC || 0.45)));
      apPenalty = 99;
    }
    threats.push({
      watcherId: w.uid,
      typeId: w.typeId,
      x: w.x,
      y: w.y,
      dist,
      damage,
      apPenalty,
      isRpgAmbush: canRpgBuildingAmbush
    });
  }

  if (threats.length > 1) {
    threats.sort((a, b) => (a.dist - b.dist) || (a.watcherId - b.watcherId));
  }
  return threats;
}

/**
 * Compute all opposing Overwatch watchers that would trigger along any step of `path`
 * (skipping index 0, which is the unit's current tile), deduplicated by watcherId.
 * Synchronizes pre-click hover warnings 1:1 with `UnitManager.moveUnit`.
 * @param {object} state
 * @param {object} movingUnit
 * @param {Array<{ x: number, y: number }>} path
 * @param {{ visibleOnly?: boolean }} [opts]
 * @returns {Array<{ watcherId: number, typeId: string, x: number, y: number, dist: number, damage: number, apPenalty: number, triggerX: number, triggerY: number }>}
 */
export function getOverwatchThreatsForPath(state, movingUnit, path, opts = {}) {
  if (!state || !movingUnit || !movingUnit.alive || !Array.isArray(path) || path.length === 0) return [];
  const startIdx = path.length > 1 ? 1 : 0;
  const seen = {};
  const merged = [];
  for (let i = startIdx; i < path.length; i++) {
    const step = path[i];
    if (!step) continue;
    const stepThreats = getOverwatchThreatsForTile(state, movingUnit, step.x, step.y, opts);
    for (let j = 0; j < stepThreats.length; j++) {
      const thr = stepThreats[j];
      if (!seen[thr.watcherId]) {
        seen[thr.watcherId] = true;
        merged.push({ ...thr, triggerX: step.x, triggerY: step.y });
      }
    }
  }
  if (merged.length > 1) {
    merged.sort((a, b) => (a.dist - b.dist) || (a.watcherId - b.watcherId));
  }
  return merged;
}

/**
 * Deterministic Amanatides-Woo DDA grid raycheck from (x1, y1) to (x2, y2) respecting
 * impermeable buildings (`building`, `urban_block`), smokeTiles, forest canopy, and elevation.
 * Intermediate buildings strictly block direct-fire LOS (including diagonals and 3+ tile lines);
 * smoke on intermediate or endpoint tiles blocks LOS for dist > 1.
 * @param {object} state
 * @param {number} x1
 * @param {number} y1
 * @param {number} x2
 * @param {number} y2
 * @returns {boolean}
 */
export function hasLos(state, x1, y1, x2, y2) {
  if (!isInBounds(state, x1, y1) || !isInBounds(state, x2, y2)) return false;
  const dx = Math.abs(x2 - x1);
  const dy = Math.abs(y2 - y1);
  const hasSmoke = Array.isArray(state.smokeTiles) && state.smokeTiles.length > 0;
  if (dx + dy > 1 && hasSmoke && (isTileSmoked(state, x1, y1) || isTileSmoked(state, x2, y2))) {
    return false;
  }
  const grid = state.grid;
  const elevGrid = state.elevation;
  const isHardWallTile = (gx, gy) => {
    const t = grid[gy]?.[gx];
    return !t || t.hasWreck || t.type === 'urban_block' || t.type === 'building';
  };
  if (dx <= 1 && dy <= 1) {
    // Even on an adjacent 1x1 diagonal, two flanking solid buildings seal the corner completely.
    if (dx === 1 && dy === 1 && isHardWallTile(x1, y2) && isHardWallTile(x2, y1)) {
      return false;
    }
    return true;
  }

  const sx = x2 > x1 ? 1 : (x2 < x1 ? -1 : 0);
  const sy = y2 > y1 ? 1 : (y2 < y1 ? -1 : 0);
  const hStart = (elevGrid[y1]?.[x1] ?? 0) + 0.5;
  const hEnd = (elevGrid[y2]?.[x2] ?? 0) + 0.5;
  const hDelta = hEnd - hStart;

  const isTileBlockedAt = (gx, gy, tFrac) => {
    if (gx === x1 && gy === y1) return false;
    if (gx === x2 && gy === y2) return false;
    if (hasSmoke && isTileSmoked(state, gx, gy)) return true;
    const tile = grid[gy]?.[gx];
    if (!tile || tile.hasWreck) return true;
    const tt = tile.type;
    // RC4.2: Multi-story & solid buildings ALWAYS hard-block intermediate direct-fire LOS regardless of height difference.
    if (tt === 'urban_block' || tt === 'building') {
      return true;
    }
    const baseElev = elevGrid[gy]?.[gx] ?? 0;
    const obstacleH = tt === 'forest' ? baseElev + 1 : baseElev;
    const rayH = hStart + hDelta * tFrac;
    return obstacleH > rayH;
  };

  let cx = x1;
  let cy = y1;
  const tDeltaX = dx > 0 ? 1 / dx : Infinity;
  const tDeltaY = dy > 0 ? 1 / dy : Infinity;
  let tMaxX = dx > 0 ? 0.5 / dx : Infinity;
  let tMaxY = dy > 0 ? 0.5 / dy : Infinity;
  const EPS = 1e-6;
  const maxIter = (dx + dy) * 2 + 4;

  for (let iter = 0; iter < maxIter; iter++) {
    if (cx === x2 && cy === y2) break;
    if (Math.abs(tMaxX - tMaxY) < EPS) {
      // Exact corner crossing: check both orthogonal corner neighbors to prevent diagonal corner-clipping through buildings!
      const tCorner = Math.min(1, Math.max(0, tMaxX));
      const nx = cx + sx;
      const ny = cy + sy;
      const sideAIsWall = (nx !== x2 || cy !== y2) && isHardWallTile(nx, cy);
      const sideBIsWall = (cx !== x2 || ny !== y2) && isHardWallTile(cx, ny);
      if (sideAIsWall || sideBIsWall) return false;
      if (isTileBlockedAt(nx, cy, tCorner) && isTileBlockedAt(cx, ny, tCorner)) return false;
      cx = nx;
      cy = ny;
      tMaxX += tDeltaX;
      tMaxY += tDeltaY;
      if (cx === x2 && cy === y2) break;
      if (isTileBlockedAt(cx, cy, tCorner)) return false;
    } else if (tMaxX < tMaxY) {
      const tHit = Math.min(1, Math.max(0, tMaxX));
      cx += sx;
      tMaxX += tDeltaX;
      if (cx === x2 && cy === y2) break;
      if (isTileBlockedAt(cx, cy, tHit)) return false;
    } else {
      const tHit = Math.min(1, Math.max(0, tMaxY));
      cy += sy;
      tMaxY += tDeltaY;
      if (cx === x2 && cy === y2) break;
      if (isTileBlockedAt(cx, cy, tHit)) return false;
    }
  }

  return true;
}

/**
 * Pure deterministic LOS blocker finder (mirrors `hasLos` 1:1).
 * Returns `null` when line of sight is clear, or `{ x, y, kind: 'building' | 'smoke' | 'forest' | 'terrain' }`
 * for the first obstacle blocking the direct-fire ray from (x1, y1) to (x2, y2).
 * @param {object} state
 * @param {number} x1
 * @param {number} y1
 * @param {number} x2
 * @param {number} y2
 * @returns {{ x: number, y: number, kind: 'building' | 'smoke' | 'forest' | 'terrain' } | null}
 */
export function findLosBlocker(state, x1, y1, x2, y2) {
  if (!isInBounds(state, x1, y1) || !isInBounds(state, x2, y2)) return null;
  const dx = Math.abs(x2 - x1);
  const dy = Math.abs(y2 - y1);
  const hasSmoke = Array.isArray(state.smokeTiles) && state.smokeTiles.length > 0;
  if (dx + dy > 1 && hasSmoke) {
    if (isTileSmoked(state, x1, y1)) return { x: x1, y: y1, kind: 'smoke' };
    if (isTileSmoked(state, x2, y2)) return { x: x2, y: y2, kind: 'smoke' };
  }
  const grid = state.grid;
  const elevGrid = state.elevation;
  const isHardWallTile = (gx, gy) => {
    const t = grid[gy]?.[gx];
    return !t || t.hasWreck || t.type === 'urban_block' || t.type === 'building';
  };
  if (dx <= 1 && dy <= 1) {
    if (dx === 1 && dy === 1 && isHardWallTile(x1, y2) && isHardWallTile(x2, y1)) {
      return { x: x1, y: y2, kind: 'building' };
    }
    return null;
  }

  const sx = x2 > x1 ? 1 : (x2 < x1 ? -1 : 0);
  const sy = y2 > y1 ? 1 : (y2 < y1 ? -1 : 0);
  const hStart = (elevGrid[y1]?.[x1] ?? 0) + 0.5;
  const hEnd = (elevGrid[y2]?.[x2] ?? 0) + 0.5;
  const hDelta = hEnd - hStart;

  const classifyBlockerAt = (gx, gy, tFrac) => {
    if (gx === x1 && gy === y1) return null;
    if (gx === x2 && gy === y2) return null;
    if (hasSmoke && isTileSmoked(state, gx, gy)) return { x: gx, y: gy, kind: 'smoke' };
    const tile = grid[gy]?.[gx];
    if (!tile) return { x: gx, y: gy, kind: 'terrain' };
    if (tile.hasWreck) return { x: gx, y: gy, kind: 'wreck' };
    const tt = tile.type;
    if (tt === 'urban_block' || tt === 'building') {
      return { x: gx, y: gy, kind: 'building' };
    }
    const baseElev = elevGrid[gy]?.[gx] ?? 0;
    const obstacleH = tt === 'forest' ? baseElev + 1 : baseElev;
    const rayH = hStart + hDelta * tFrac;
    if (obstacleH > rayH) {
      return { x: gx, y: gy, kind: tt === 'forest' ? 'forest' : 'terrain' };
    }
    return null;
  };

  let cx = x1;
  let cy = y1;
  const tDeltaX = dx > 0 ? 1 / dx : Infinity;
  const tDeltaY = dy > 0 ? 1 / dy : Infinity;
  let tMaxX = dx > 0 ? 0.5 / dx : Infinity;
  let tMaxY = dy > 0 ? 0.5 / dy : Infinity;
  const EPS = 1e-6;
  const maxIter = (dx + dy) * 2 + 4;

  for (let iter = 0; iter < maxIter; iter++) {
    if (cx === x2 && cy === y2) break;
    if (Math.abs(tMaxX - tMaxY) < EPS) {
      const tCorner = Math.min(1, Math.max(0, tMaxX));
      const nx = cx + sx;
      const ny = cy + sy;
      const sideAIsWall = (nx !== x2 || cy !== y2) && isHardWallTile(nx, cy);
      const sideBIsWall = (cx !== x2 || ny !== y2) && isHardWallTile(cx, ny);
      if (sideAIsWall) return { x: nx, y: cy, kind: 'building' };
      if (sideBIsWall) return { x: cx, y: ny, kind: 'building' };
      const blkA = classifyBlockerAt(nx, cy, tCorner);
      const blkB = classifyBlockerAt(cx, ny, tCorner);
      if (blkA && blkB) return blkA;
      cx = nx;
      cy = ny;
      tMaxX += tDeltaX;
      tMaxY += tDeltaY;
      if (cx === x2 && cy === y2) break;
      const blkC = classifyBlockerAt(cx, cy, tCorner);
      if (blkC) return blkC;
    } else if (tMaxX < tMaxY) {
      const tHit = Math.min(1, Math.max(0, tMaxX));
      cx += sx;
      tMaxX += tDeltaX;
      if (cx === x2 && cy === y2) break;
      const blk = classifyBlockerAt(cx, cy, tHit);
      if (blk) return blk;
    } else {
      const tHit = Math.min(1, Math.max(0, tMaxY));
      cy += sy;
      tMaxY += tDeltaY;
      if (cx === x2 && cy === y2) break;
      const blk = classifyBlockerAt(cx, cy, tHit);
      if (blk) return blk;
    }
  }

  return null;
}

/**
 * Pure deterministic passage tightness classifier (`0..1`) for Door Kickers 2 dynamic squad column formation.
 * Returns `1.0` in narrow wall-flanked alleys, breached walls, barricades & bridges, `0.52..0.78` hugging a wall/wreck,
 * and `0.0` on open streets/courtyards so squads smoothly tighten into single-file columns and fan back out.
 */
export function computePassageTightness(state, gx, gy, dirX = 1, dirZ = 0) {
  if (!state || !state.grid || !isInBounds(state, gx, gy)) return 0;
  const tile = state.grid[gy]?.[gx];
  if (!tile) return 0;

  // Moving through a blown-out wall breach, barricade, bridge, or trench always demands tight single-file column!
  if (tile.breachedWall || tile.type === 'bridge' || tile.type === 'pontoon' || tile.type === 'barricade' || tile.hasBarricade) {
    return 1.0;
  }

  // Orthogonal lateral neighbors relative to travel direction
  const len = Math.hypot(dirX, dirZ) || 1;
  const perpX = Math.round(-dirZ / len);
  const perpY = Math.round(dirX / len);

  const classifyFlank = (fx, fy) => {
    if (!isInBounds(state, fx, fy)) return 2;
    const nt = state.grid[fy]?.[fx];
    if (!nt) return 2;
    if (nt.type === 'building' || nt.type === 'urban_block' || nt.type === 'bunker' || nt.type === 'water') return 2;
    if (nt.type === 'ruins' || nt.type === 'barricade' || nt.hasBarricade || nt.hasWreck) return 1;
    return 0;
  };

  let sideA = classifyFlank(gx + perpX, gy + perpY);
  let sideB = classifyFlank(gx - perpX, gy - perpY);

  // Also check cardinal squeeze (N/S or E/W walls pinching a narrow gap)
  const nsWall = (classifyFlank(gx, gy - 1) >= 2 && classifyFlank(gx, gy + 1) >= 2);
  const ewWall = (classifyFlank(gx - 1, gy) >= 2 && classifyFlank(gx + 1, gy) >= 2);
  if (nsWall || ewWall) return 1.0;

  // Current tile has rubble/wreck/trench tightening usable lane width
  const selfTight = (tile.type === 'ruins' || tile.type === 'trench' || tile.hasWreck) ? 0.68 : 0;

  if (sideA >= 2 && sideB >= 2) return 1.0;
  if ((sideA >= 2 && sideB >= 1) || (sideB >= 2 && sideA >= 1)) return Math.max(selfTight, 0.84);
  if (sideA >= 2 || sideB >= 2) return Math.max(selfTight, 0.56);
  if (sideA >= 1 && sideB >= 1) return Math.max(selfTight, 0.62);
  return selfTight;
}

/**
 * Pure deterministic ray-check for penetrable obstacles (vehicle wrecks, live vehicles/trucks, light barricades)
 * along a direct-fire line from (x1, y1) to (x2, y2). Mirrors `hasLos` DDA traversal.
 * Returns `null` if line is completely unobstructed, or `{ x, y, kind: 'wreck' | 'vehicle' | 'barricade', isIntermediate }`.
 */
export function findFirePenetrationObstacle(state, x1, y1, x2, y2, attackerUid = null, targetUid = null) {
  if (!state || !state.grid || !isInBounds(state, x1, y1) || !isInBounds(state, x2, y2)) return null;
  const dx = Math.abs(x2 - x1);
  const dy = Math.abs(y2 - y1);
  if (dx + dy < 2) return null;

  const grid = state.grid;
  const wrecks = Array.isArray(state.wrecks) ? state.wrecks : null;
  const units = Array.isArray(state.units) ? state.units : null;

  const hasWreckAt = (gx, gy) => {
    const t = grid[gy]?.[gx];
    if (t?.hasWreck) return true;
    if (wrecks) {
      for (let i = 0; i < wrecks.length; i++) {
        const w = wrecks[i];
        if (w && w.x === gx && w.y === gy) return true;
      }
    }
    return false;
  };

  const hasVehicleAt = (gx, gy) => {
    if (!units) return false;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u || !u.alive || u.embarkedInId != null) continue;
      if (u.x !== gx || u.y !== gy) continue;
      if (attackerUid != null && u.uid === attackerUid) continue;
      if (targetUid != null && u.uid === targetUid) continue;
      const ut = getUnitType(u.typeId);
      if (ut && (ut.chassis === 'wheeled' || ut.chassis === 'tracked')) return true;
    }
    return false;
  };

  const inspectIntermediate = (gx, gy) => {
    if ((gx === x1 && gy === y1) || (gx === x2 && gy === y2)) return null;
    if (hasWreckAt(gx, gy)) return { x: gx, y: gy, kind: 'wreck', isIntermediate: true };
    if (hasVehicleAt(gx, gy)) return { x: gx, y: gy, kind: 'vehicle', isIntermediate: true };
    const t = grid[gy]?.[gx];
    if (t && (t.type === 'barricade' || t.hasBarricade || t.type === 'ruins')) {
      return { x: gx, y: gy, kind: 'barricade', isIntermediate: true };
    }
    return null;
  };

  const sx = x2 > x1 ? 1 : (x2 < x1 ? -1 : 0);
  const sy = y2 > y1 ? 1 : (y2 < y1 ? -1 : 0);
  let cx = x1;
  let cy = y1;
  const tDeltaX = dx > 0 ? 1 / dx : Infinity;
  const tDeltaY = dy > 0 ? 1 / dy : Infinity;
  let tMaxX = dx > 0 ? 0.5 / dx : Infinity;
  let tMaxY = dy > 0 ? 0.5 / dy : Infinity;
  const EPS = 1e-6;
  const maxIter = (dx + dy) * 2 + 4;

  for (let iter = 0; iter < maxIter; iter++) {
    if (cx === x2 && cy === y2) break;
    if (Math.abs(tMaxX - tMaxY) < EPS) {
      const nx = cx + sx;
      const ny = cy + sy;
      const hitA = inspectIntermediate(nx, cy);
      if (hitA) return hitA;
      const hitB = inspectIntermediate(cx, ny);
      if (hitB) return hitB;
      cx = nx;
      cy = ny;
      tMaxX += tDeltaX;
      tMaxY += tDeltaY;
      if (cx === x2 && cy === y2) break;
      const hitC = inspectIntermediate(cx, cy);
      if (hitC) return hitC;
    } else if (tMaxX < tMaxY) {
      cx += sx;
      tMaxX += tDeltaX;
      if (cx === x2 && cy === y2) break;
      const hit = inspectIntermediate(cx, cy);
      if (hit) return hit;
    } else {
      cy += sy;
      tMaxY += tDeltaY;
      if (cx === x2 && cy === y2) break;
      const hit = inspectIntermediate(cx, cy);
      if (hit) return hit;
    }
  }

  // If no intermediate blocker, check if target tile itself has a vehicle wreck or barricade cover being penetrated
  if (hasWreckAt(x2, y2)) {
    return { x: x2, y: y2, kind: 'wreck', isIntermediate: false };
  }
  const destTile = grid[y2]?.[x2];
  if (destTile && (destTile.type === 'barricade' || destTile.hasBarricade)) {
    return { x: x2, y: y2, kind: 'barricade', isIntermediate: false };
  }

  return null;
}

/**
 * Apply structural/cover damage to terrain tile (tx, ty) and degrade per TERRAIN[t].degradesTo.
 * @param {object} state
 * @param {number} tx
 * @param {number} ty
 * @param {number} dmg
 * @param {boolean} [destroysCover=false]
 * @returns {{ damaged: boolean, degraded: boolean, oldType: string|null, newType: string|null, hpLeft?: number }}
 */
export function applyTerrainDamage(state, tx, ty, dmg, destroysCover = false, allowBridgeDestroy = false) {
  const tile = getTile(state, tx, ty);
  if (!tile) {
    return { damaged: false, degraded: false, oldType: null, newType: null };
  }

  const oldType = tile.type;
  const def = TERRAIN[oldType];
  if (dmg > 0 || destroysCover) {
    tile.scorched = true;
  }

  // Persistent Battlefield Memory: artillery/HE blasts leave permanent craters in open ground
  // and fell/shatter trees in forests (stripping enemy camouflage!)
  if (destroysCover && dmg >= 15) {
    if (oldType === 'grass') {
      tile.type = 'crater';
      tile.craterDepth = Math.min(2, (tile.craterDepth || 0) + 1);
      tile.scorched = true;
      return { damaged: true, degraded: true, oldType, newType: 'crater' };
    }
    if (oldType === 'forest' && !tile.felledTrees) {
      tile.felledTrees = true;
      tile.scorched = true;
    }
  }

  if (!def || !def.destructible || !destroysCover || dmg <= 0) {
    return { damaged: Boolean(tile.felledTrees && oldType === 'forest'), degraded: false, oldType, newType: oldType };
  }
  // Prevent artillery/mortar splash from accidentally soft-locking river maps by collapsing bridges
  if (oldType === 'bridge' && !allowBridgeDestroy) {
    return { damaged: false, degraded: false, oldType, newType: oldType };
  }

  if (tile.hp <= 0 && def.hp > 0) {
    tile.hp = def.hp;
    tile.maxHp = def.hp;
  }

  tile.hp = Math.max(0, tile.hp - Math.round(dmg));
  if (tile.hp <= 0 && def.degradesTo) {
    const newType = def.degradesTo;
    const nextDef = TERRAIN[newType];
    tile.type = newType;
    if (oldType === 'building' && isBakhmutTacticalV2(state)) setTileElevation(state, tx, ty, 0);
    tile.hp = nextDef?.hp || 0;
    tile.maxHp = nextDef?.hp || 0;
    tile.mineOwner = null;
    tile.mineDetectedBy = [];
    tile.scorched = true;
    if (oldType === 'bridge' || oldType === 'pontoon') {
      tile.destroyedBridge = true;
    }
    if (newType === 'crater') {
      tile.craterDepth = Math.min(2, (tile.craterDepth || 0) + 1);
    }

    // If a bridge collapses into open water, ground vehicles/infantry on it are lost
    if (newType === 'water' && !WEATHER[state.weather]?.freezesWater) {
      const stranded = getUnitAt(state, tx, ty);
      if (stranded) {
        const sType = getUnitType(stranded.typeId);
        const sChassis = CHASSIS[sType?.chassis || 'foot'];
        if (sChassis && !sChassis.isAir && !sChassis.isNaval) {
          stranded.hp = 0;
          stranded.alive = false;
          if (Array.isArray(stranded.cargoIds) && stranded.cargoIds.length > 0) {
            for (const pUid of stranded.cargoIds) {
              const passenger = getUnitById(state, pUid);
              if (passenger && passenger.alive) {
                passenger.hp = 0;
                passenger.alive = false;
                passenger.embarkedInId = null;
              }
            }
            stranded.cargoIds = [];
          }
        }
      }
    }

    return { damaged: true, degraded: true, oldType, newType, hpLeft: tile.hp };
  }

  return { damaged: true, degraded: false, oldType, newType: oldType, hpLeft: tile.hp };
}

function getSupplyStepCost(state, team, x, y) {
  if (!isInBounds(state, x, y)) return Infinity;
  const occ = getUnitAt(state, x, y);
  if (occ && occ.team !== team) return Infinity;

  const tile = getTile(state, x, y);
  const terrain = tile ? TERRAIN[tile.type] : null;
  if (!tile || !terrain) return Infinity;

  const weather = WEATHER[state.weather] || WEATHER.clear;
  if (tile.type === 'urban_block' && !panelId(tile)) return Infinity;
  if (tile.type === 'water') {
    return weather.freezesWater ? 2.0 : Infinity;
  }
  if (terrain.isRoad) return 0.5;
  if (
    tile.type === 'forest' ||
    tile.type === 'building' ||
    tile.type === 'bunker' ||
    tile.type === 'trench'
  ) {
    return state.weather === 'mud_thaw' ? 1.2 : 1.0;
  }
  return state.weather === 'mud_thaw' ? 1.1 : 0.85;
}

function runSupplyBfs(state, team, seeds) {
  const width = state.width;
  const bestDist = new Map();
  const bestSource = new Map();
  const queue = [];

  for (const seed of seeds) {
    if (!isInBounds(state, seed.x, seed.y)) continue;
    const key = seed.y * width + seed.x;
    const prev = bestDist.get(key);
    if (prev === undefined || 0 < prev) {
      bestDist.set(key, 0);
      bestSource.set(key, { x: seed.x, y: seed.y, dist: 0, maxRange: seed.maxRange, type: seed.type });
      queue.push({ x: seed.x, y: seed.y, key, dist: 0, maxRange: seed.maxRange, src: seed });
    }
  }

  while (queue.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < queue.length; i++) {
      if (queue[i].dist < queue[bestIdx].dist) bestIdx = i;
    }
    const cur = queue.splice(bestIdx, 1)[0];
    if (cur.dist > (bestDist.get(cur.key) ?? Infinity)) continue;

    for (const [dx, dy] of CARDINAL_DIRS) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (!isInBounds(state, nx, ny)) continue;

      if (!canTraverseCellEdge(state,cur.x,cur.y,nx,ny)) continue;
      const step = getSupplyStepCost(state, team, nx, ny);
      if (!Number.isFinite(step)) continue;

      const nextDist = Number((cur.dist + step).toFixed(2));
      if (nextDist > cur.maxRange + 1e-6) continue;

      const nKey = ny * width + nx;
      if (nextDist < (bestDist.get(nKey) ?? Infinity)) {
        bestDist.set(nKey, nextDist);
        bestSource.set(nKey, { x: cur.src.x, y: cur.src.y, dist: nextDist, type: cur.src.type });
        queue.push({
          x: nx,
          y: ny,
          key: nKey,
          dist: nextDist,
          maxRange: cur.maxRange,
          src: cur.src
        });
      }
    }
  }

  return { bestDist, bestSource };
}

export function getSupplyParams(state, team) {
  const cmdTraitId = state.commanders?.[team]?.traitId || (team === 'player' ? state.leader?.traitId : null);
  const logiBonus = COMMANDER_TRAITS[cmdTraitId]?.supplyRangeBonus ? 1 : 0;
  return {
    hqRadius: (GAME_CONSTANTS.HQ_SUPPLY_RADIUS || 5) + logiBonus,
    truckLeash: (GAME_CONSTANTS.TRUCK_HQ_LEASH || 7) + logiBonus,
    truckRadius: GAME_CONSTANTS.TRUCK_SUPPLY_RADIUS || 4
  };
}

function getHqSupplyOrigins(state, team) {
  const teamHq = (state.units || []).find((u) => u.team === team && u.typeId === 'hq_bunker');
  const hqAlive = !teamHq || teamHq.alive;
  if (!hqAlive) return [];

  const origins = [];
  if (teamHq && teamHq.alive) {
    origins.push({ x: teamHq.x, y: teamHq.y, type: 'hq' });
  }
  for (const node of state.supplyNodes || []) {
    if (node.team !== team || node.type !== 'hub') continue;
    const enemyOnHub = getUnitAt(state, node.x, node.y);
    node.active = hqAlive && !(enemyOnHub && enemyOnHub.team !== team);
    if (!node.active) continue;
    if (!origins.some((o) => o.x === node.x && o.y === node.y)) {
      origins.push({ x: node.x, y: node.y, type: 'hub' });
    }
  }
  return origins;
}

/**
 * Unweighted BFS (1 step per tile) blocked by enemy units, water, and impassable urban_block,
 * ensuring transparent tile-radius supply rings (HQ=5, Truck leash=7, Truck aura=4) that enemies can cut.
 */
function runTileRadiusSupplyBfs(state, team, seeds, maxDist, ownBuffers = false) {
  const width = state.width;
  const height = state.height;
  const size = width * height;
  ensureScratchBuffers(size);
  const occGrid = buildOccupancyGrid(state, team, null, _supOccBuf);
  const grid = state.grid;
  const frozenWater = state.weather === 'winter_frost';
  const distArr = ownBuffers ? _supLeashDistBuf : _supDistBuf;
  distArr.fill(-1, 0, size);
  const srcIdxArr = ownBuffers ? _supLeashSrcIdxBuf : _supSrcIdxBuf;
  srcIdxArr.fill(-1, 0, size);
  const qx = _supQxBuf;
  const qy = _supQyBuf;
  let head = 0;
  let tail = 0;

  for (let si = 0; si < seeds.length; si++) {
    const seed = seeds[si];
    if (seed.x < 0 || seed.y < 0 || seed.x >= width || seed.y >= height) continue;
    const key = seed.y * width + seed.x;
    if (distArr[key] === -1) {
      distArr[key] = 0;
      srcIdxArr[key] = si;
      qx[tail] = seed.x;
      qy[tail] = seed.y;
      tail++;
    }
  }

  while (head < tail) {
    const cx = qx[head];
    const cy = qy[head];
    head++;
    const cKey = cy * width + cx;
    const cd = distArr[cKey];
    if (cd >= maxDist) continue;
    const cSi = srcIdxArr[cKey];
    const nextDist = cd + 1;

    for (let d = 0; d < 4; d++) {
      const nx = cx + CARDINAL_DIRS[d][0];
      const ny = cy + CARDINAL_DIRS[d][1];
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const nKey = ny * width + nx;
      if (distArr[nKey] !== -1) continue;

      const tile = grid[ny][nx];
      if (!tile) continue;
      if (tile.type === 'water' && !frozenWater) continue;
      if ((tile.type === 'urban_block' && !panelId(tile)) || !canTraverseCellEdge(state,cx,cy,nx,ny)) continue;

      // Enemy units physically sever supply corridors!
      if (occGrid[nKey] === -1) continue;

      distArr[nKey] = nextDist;
      srcIdxArr[nKey] = cSi;
      qx[tail] = nx;
      qy[tail] = ny;
      tail++;
    }
  }

  return { distArr, srcIdxArr, seeds };
}

/**
 * Compute supply-line distance from a candidate truck tile (tx, ty) back to the nearest HQ/hub.
 */
export function getTruckHqDistance(state, team, tx, ty) {
  const { truckLeash } = getSupplyParams(state, team);
  const origins = getHqSupplyOrigins(state, team);
  if (!origins.length || !isInBounds(state, tx, ty)) {
    return { dist: Infinity, maxLeash: truckLeash, connected: false, hqX: null, hqY: null };
  }

  const net = runTileRadiusSupplyBfs(state, team, origins, state.width + state.height);
  const key = ty * state.width + tx;
  const dist = net.distArr[key];
  const si = net.srcIdxArr[key];
  if (dist === -1 || si === -1) {
    return {
      dist: Infinity,
      maxLeash: truckLeash,
      connected: false,
      hqX: origins[0].x,
      hqY: origins[0].y
    };
  }
  const src = origins[si];
  return {
    dist,
    maxLeash: truckLeash,
    connected: dist <= truckLeash,
    hqX: src.x,
    hqY: src.y
  };
}

/**
 * First 3 rear rows of a team's staging zone count as baseline rear logistics
 * as long as the team's HQ is alive and the tile is not enemy-held / impassable.
 */
export function isTileInRearSupplyBand(state, team, tx, ty) {
  if (!state || !isInBounds(state, tx, ty)) return false;
  const teamHq = (state.units || []).find((u) => u.team === team && u.typeId === 'hq_bunker');
  if (teamHq && !teamHq.alive) return false;
  const inRearRows = team === 'player' ? ty >= state.height - 3 : ty <= 2;
  if (!inRearRows) return false;
  const tile = getTile(state, tx, ty);
  if (!tile) return false;
  if (tile.type === 'urban_block' && !panelId(tile)) return false;
  if (tile.type === 'water' && state.weather !== 'winter_frost') return false;
  const occ = getUnitAt(state, tx, ty);
  if (occ && occ.alive && occ.team !== team) return false;
  return true;
}

/**
 * Check whether tile (tx, ty) is currently inside team's supply network
 * (Rear 3-row staging band OR HQ R=5 OR active Truck R=4).
 */
export function isTileInSupply(state, team, tx, ty, forUnit = null) {
  if (!state || !isInBounds(state, tx, ty)) return false;
  if (forUnit) {
    const uType = getUnitType(forUnit.typeId);
    if (CHASSIS[uType?.chassis]?.id === 'air_high') return true;
    if (forUnit.typeId === 'supply_truck') {
      return getTruckHqDistance(state, team, tx, ty).connected;
    }
  }

  if (isTileInRearSupplyBand(state, team, tx, ty)) return true;

  const { hqRadius, truckLeash, truckRadius } = getSupplyParams(state, team);
  const origins = getHqSupplyOrigins(state, team);
  if (!origins.length) return false;

  const width = state.width;
  const key = ty * width + tx;
  const leashNet = runTileRadiusSupplyBfs(state, team, origins, Math.max(hqRadius, truckLeash));
  const hqDist = leashNet.distArr[key];
  if (hqDist !== -1 && hqDist <= hqRadius) return true;

  const activeTrucks = getAliveUnits(state, team).filter((u) => {
    if (u.typeId !== 'supply_truck' || u.embarkedInId !== null) return false;
    const td = leashNet.distArr[u.y * width + u.x];
    return td !== -1 && td <= truckLeash;
  });
  if (!activeTrucks.length) return false;

  const truckNet = runTileRadiusSupplyBfs(
    state,
    team,
    activeTrucks.map((u) => ({ x: u.x, y: u.y, type: 'truck', uid: u.uid })),
    truckRadius
  );
  return truckNet.distArr[key] !== -1;
}

/**
 * Trace transparent supply chain: HQ (R=5) -> Supply Truck (leash <=7, uncut by enemies) -> Squads (R=4).
 * Populates state.supplyLinks, truck relay telemetry, and updates each unit's inSupply status.
 * @param {object} state
 * @param {'player'|'enemy'|null} [onlyTeam=null]
 * @returns {Array<object>}
 */
export function updateSupplyLines(state, onlyTeam = null) {
  const teamsToRun = onlyTeam ? [onlyTeam] : ['player', 'enemy'];
  const links = onlyTeam && Array.isArray(state.supplyLinks)
    ? state.supplyLinks.filter((l) => l && l.team !== onlyTeam)
    : [];
  const width = state.width;

  for (const team of teamsToRun) {
    const { hqRadius, truckLeash, truckRadius } = getSupplyParams(state, team);
    const origins = getHqSupplyOrigins(state, team);
    const leashNet = runTileRadiusSupplyBfs(state, team, origins, Math.max(hqRadius, truckLeash) + 3, true);
    const teamUnits = getAliveUnits(state, team);

    // 1. Evaluate Supply Trucks as forward relays (active if uncut path to HQ <= 7 tiles)
    const truckSeeds = [];
    for (const u of teamUnits) {
      if (u.typeId !== 'supply_truck' || u.embarkedInId !== null) continue;
      const uKey = u.y * width + u.x;
      const rawDist = leashNet.distArr[uKey];
      const srcSi = leashNet.srcIdxArr[uKey];
      const src = rawDist !== -1 && srcSi !== -1 ? origins[srcSi] : null;
      const dist = rawDist !== -1 ? rawDist : 99;
      const relayActive = origins.length > 0 && dist <= truckLeash;

      u.hqDistance = dist;
      u.hqLeashMax = truckLeash;
      u.supplyRadius = truckRadius;
      u.relayActive = relayActive;

      if (relayActive) {
        truckSeeds.push({ x: u.x, y: u.y, type: 'truck', uid: u.uid });
        if (src && (src.x !== u.x || src.y !== u.y)) {
          links.push({
            fromX: src.x,
            fromY: src.y,
            toX: u.x,
            toY: u.y,
            unitId: u.id,
            kind: 'hq_to_truck',
            team
          });
        }
      }
    }

    // 2. Active Supply Trucks project a 4-tile supply dome around themselves
    const truckNet = truckSeeds.length > 0
      ? runTileRadiusSupplyBfs(state, team, truckSeeds, truckRadius)
      : null;

    // 3. Evaluate every friendly unit
    for (const unit of teamUnits) {
      if (unit.embarkedInId !== null) {
        unit.inSupply = true;
        unit.outOfSupplyTurns = 0;
        continue;
      }
      const uType = getUnitType(unit.typeId);
      const uChassis = CHASSIS[uType?.chassis || 'foot'];
      if (uChassis?.id === 'air_high' || uType?.isHq) {
        unit.inSupply = true;
        unit.outOfSupplyTurns = 0;
        if (unit.status === 'out_of_supply' || unit.status === 'exhausted') {
          unit.status = 'combat_ready';
        }
        continue;
      }

      if (uChassis?.isNaval) {
        const nearOrigin = origins.some(
          (o) => manhattanDist(o.x, o.y, unit.x, unit.y) <= hqRadius + 2
        );
        const nearTruck = truckSeeds.some(
          (tr) => manhattanDist(tr.x, tr.y, unit.x, unit.y) <= truckRadius + 1
        );
        if (nearOrigin || nearTruck) {
          unit.inSupply = true;
          unit.outOfSupplyTurns = 0;
          if (unit.status === 'out_of_supply' || unit.status === 'exhausted') {
            unit.status = 'combat_ready';
          }
          continue;
        }
      }

      if (unit.typeId === 'supply_truck') {
        if (unit.relayActive) {
          unit.inSupply = true;
          unit.outOfSupplyTurns = 0;
          if (unit.status === 'out_of_supply' || unit.status === 'exhausted') {
            unit.status = 'combat_ready';
          }
        } else {
          unit.inSupply = false;
          if (unit.status === 'combat_ready') {
            unit.status = 'out_of_supply';
          }
        }
        continue;
      }

      const key = unit.y * width + unit.x;
      const hDist = leashNet.distArr[key];
      const hSi = leashNet.srcIdxArr[key];
      const hubSeed = hDist !== -1 && hDist <= hqRadius && hSi !== -1 ? origins[hSi] : null;
      const tDist = truckNet ? truckNet.distArr[key] : -1;
      const tSi = truckNet ? truckNet.srcIdxArr[key] : -1;
      const truckSeed = tDist !== -1 && tSi !== -1 ? truckSeeds[tSi] : null;

      let chosenSrc = null;
      if (hubSeed && truckSeed) {
        chosenSrc = hDist <= tDist ? hubSeed : truckSeed;
      } else {
        chosenSrc = hubSeed || truckSeed || null;
      }

      if (chosenSrc) {
        unit.inSupply = true;
        unit.outOfSupplyTurns = 0;
        if (unit.status === 'out_of_supply' || unit.status === 'exhausted') {
          unit.status = 'combat_ready';
        }
        if (chosenSrc.x !== unit.x || chosenSrc.y !== unit.y) {
          links.push({
            fromX: chosenSrc.x,
            fromY: chosenSrc.y,
            toX: unit.x,
            toY: unit.y,
            unitId: unit.id,
            fromUnitId: chosenSrc.uid ?? null,
            kind: chosenSrc.type === 'truck' ? 'truck_to_unit' : 'hq_to_unit',
            team
          });
        }
      } else if (isTileInRearSupplyBand(state, team, unit.x, unit.y)) {
        unit.inSupply = true;
        unit.outOfSupplyTurns = 0;
        if (unit.status === 'out_of_supply' || unit.status === 'exhausted') {
          unit.status = 'combat_ready';
        }
      } else {
        unit.inSupply = false;
        if (unit.status === 'combat_ready') {
          unit.status = 'out_of_supply';
        }
      }
    }
  }

  state.supplyLinks = links;
  return links;
}

function paintFogClear(fogGrid, state, cx, cy, radius, observerUnit = null, bypassCover = true) {
  const r = Math.max(0, Math.floor(radius));
  const width = state.width;
  const height = state.height;
  const y0 = Math.max(0, cy - r);
  const y1 = Math.min(height - 1, cy + r);
  const obsType = observerUnit ? getUnitType(observerUnit.typeId) : null;
  const obsChassis = obsType ? CHASSIS[obsType.chassis || 'foot'] : null;
  const isAirOrRecon = Boolean(
    obsChassis?.isAir ||
    obsType?.category === 'recon' ||
    obsType?.category === 'drone'
  );
  const obsThermalCut = observerUnit && unitHasThermal(observerUnit) ? 1 : 0;
  const grid = state.grid;

  for (let ny = y0; ny <= y1; ny++) {
    const dyAbs = Math.abs(ny - cy);
    const remX = r - dyAbs;
    const x0 = Math.max(0, cx - remX);
    const x1 = Math.min(width - 1, cx + remX);
    const fogRow = fogGrid[ny];
    const gridRow = grid[ny];
    for (let nx = x0; nx <= x1; nx++) {
      // Fast skip: already visible to this team (100% identical visibility result, 4x faster!)
      if (fogRow[nx] === 0) continue;
      const dist = Math.abs(nx - cx) + dyAbs;

      if (observerUnit && dist > 1) {
        if (!bypassCover) {
          const tile = gridRow[nx];
          const terrain = tile ? TERRAIN[tile.type] : null;
          if (terrain && terrain.concealment > 0) {
            const felledCut = tile.felledTrees ? 1 : 0;
            const effConceal = Math.max(0, terrain.concealment - obsThermalCut - felledCut);
            const detectRange = Math.max(1, r - effConceal);
            if (dist > detectRange) continue;
          }
        }
        if (!isAirOrRecon && !hasLos(state, cx, cy, nx, ny)) {
          continue;
        }
      }

      fogRow[nx] = 0;
    }
  }
}

/**
 * Reveal fog of war for team in a radius around (cx, cy).
 * Persists through updateFog refreshes for the current turn cycle via state.spottedTiles.
 * @param {object} state
 * @param {'player'|'enemy'} team
 * @param {number} cx
 * @param {number} cy
 * @param {number} radius
 * @param {boolean} [persist=true]
 */
export function revealArea(state, team, cx, cy, radius, persist = true, source = 'recon_uav', spotterUnitId = null) {
  const fogGrid = state.fog?.[team === 'enemy' ? 'ai' : 'player'];
  if (!fogGrid) return;

  paintFogClear(fogGrid, state, cx, cy, radius, null, true);

  if (persist) {
    if (!Array.isArray(state.spottedTiles)) state.spottedTiles = [];
    const existing = state.spottedTiles.find(
      (s) => s.team === team && s.x === cx && s.y === cy && s.radius >= radius && (s.source || 'recon_uav') === source
    );
    if (existing) {
      existing.expiresTurn = Math.max(existing.expiresTurn || 0, state.turn);
      if (spotterUnitId != null) existing.spotterUnitId = spotterUnitId;
    } else {
      state.spottedTiles.push({
        team,
        x: cx,
        y: cy,
        radius,
        source,
        spotterUnitId: spotterUnitId ?? null,
        expiresTurn: state.turn
      });
    }
  }
  observeSector(state, team);
}

/**
 * Recompute fog-of-war matrices for both player and AI using weather, faction bonuses,
 * unit vision, terrain elevation, and enemy stealth concealment in forests/buildings.
 * @param {object} state
 */
export function updateFog(state, onlyTeam = null) {
  const weather = WEATHER[state.weather] || WEATHER.clear;
  const visionMult = weather.visionMult ?? 1.0;
  const timeDef = TIME_OF_DAY[state.timeOfDay] || TIME_OF_DAY.day;
  const isNight = timeDef.id === 'night';
  const isLowLight = timeDef.id === 'night' || timeDef.id === 'dusk' || timeDef.id === 'dawn';

  // Prune expired recon/satellite zones
  if (Array.isArray(state.spottedTiles)) {
    state.spottedTiles = state.spottedTiles.filter(
      (s) => (s.expiresTurn ?? state.turn) >= state.turn
    );
  }

  const teamsToRefresh = onlyTeam ? [onlyTeam] : ['player', 'enemy'];
  for (const team of teamsToRefresh) {
    const fogKey = team === 'enemy' ? 'ai' : 'player';
    const fogGrid = state.fog[fogKey];
    for (let y = 0; y < state.height; y++) {
      const row = fogGrid[y];
      for (let x = 0; x < state.width; x++) {
        row[x] = 1;
      }
    }

    // Own rear supply hubs always grant local visibility
    for (const node of state.supplyNodes || []) {
      if (node.team === team && node.active) {
        paintFogClear(fogGrid, state, node.x, node.y, 2, null, true);
      }
    }

    // Active recon / satellite spot zones
    for (const spot of state.spottedTiles || []) {
      if (spot.team === team) {
        paintFogClear(fogGrid, state, spot.x, spot.y, spot.radius, null, true);
      }
    }

    const factionId = team === 'player' ? state.playerFaction : state.aiFaction;
    const visionBonus = FACTIONS[factionId]?.modifiers?.visionBonus || 0;
    const units = getAliveUnits(state, team);

    // Paint air/recon units FIRST (they bypass LOS and clear large regions immediately, skipping ~70% of hasLos calls for ground units!)
    const groundUnits = [];
    for (const unit of units) {
      if (unit.embarkedInId !== null) continue;
      const uType = getUnitType(unit.typeId);
      const uCh = uType ? CHASSIS[uType.chassis || 'foot'] : null;
      const isFastAirRecon = Boolean(
        uCh?.isAir || uType?.category === 'recon' || uType?.category === 'drone' ||
        uType?.abilities?.includes('recon_drone') || uType?.abilities?.includes('global_recon')
      );
      if (!isFastAirRecon) {
        groundUnits.push(unit);
        continue;
      }
      const hasThermal = unitHasThermal(unit);
      const elevBonus = getElevation(state, unit.x, unit.y) >= 1 ? 1 : 0;
      const unitTile = getTile(state, unit.x, unit.y);
      const buildingVisionBonus = unitTile ? (TERRAIN[unitTile.type]?.visionBonus || 0) : 0;
      const thermalBonus = hasThermal && isLowLight ? (timeDef.thermalVisionBonus || 0) : 0;
      const drillVisionBonus = getUnitDrillPips(unit).firePip ? (DRILL_CONFIG.FIRE_VISION_BONUS || 1) : 0;
      const baseVision = (uType?.vision || 3) + visionBonus + elevBonus + buildingVisionBonus + thermalBonus + drillVisionBonus;
      const inOwnFlare = isTileIlluminatedByFlare(state, unit.x, unit.y, team);
      const timeVisionMult = (hasThermal || inOwnFlare) ? 1.0 : (timeDef.visionMult ?? 1.0);
      const stormActive = state.ashStorm?.phase === 'active' && !inOwnFlare;
      const stormPenalty = stormActive
        ? (baseVision >= 6 ? (ASH_STORM_CONFIG.VISION_PENALTY_LONG || 3) : (ASH_STORM_CONFIG.VISION_PENALTY_BASE || 2))
        : 0;
      const effectiveVision = Math.max(
        ASH_STORM_CONFIG.MIN_EFFECTIVE_VISION || 2,
        Math.round(baseVision * visionMult * timeVisionMult) - stormPenalty
      );
      const isReconUnit =
        uType?.category === 'recon' ||
        uType?.abilities?.includes('recon_drone') ||
        uType?.abilities?.includes('global_recon') ||
        (hasThermal && isNight);
      paintFogClear(fogGrid, state, unit.x, unit.y, effectiveVision, unit, isReconUnit);
    }

    for (const unit of groundUnits) {
      const uType = getUnitType(unit.typeId);
      const hasThermal = unitHasThermal(unit);
      const elevBonus = getElevation(state, unit.x, unit.y) >= 1 ? 1 : 0;
      const unitTile = getTile(state, unit.x, unit.y);
      const buildingVisionBonus = unitTile ? (TERRAIN[unitTile.type]?.visionBonus || 0) : 0;
      const thermalBonus = hasThermal && isLowLight ? (timeDef.thermalVisionBonus || 0) : 0;
      const drillVisionBonus = getUnitDrillPips(unit).firePip ? (DRILL_CONFIG.FIRE_VISION_BONUS || 1) : 0;
      const baseVision = (uType?.vision || 3) + visionBonus + elevBonus + buildingVisionBonus + thermalBonus + drillVisionBonus;
      const inOwnFlare = isTileIlluminatedByFlare(state, unit.x, unit.y, team);
      const timeVisionMult = (hasThermal || inOwnFlare) ? 1.0 : (timeDef.visionMult ?? 1.0);
      const stormActive = state.ashStorm?.phase === 'active' && !inOwnFlare;
      const stormPenalty = stormActive
        ? (baseVision >= 6 ? (ASH_STORM_CONFIG.VISION_PENALTY_LONG || 3) : (ASH_STORM_CONFIG.VISION_PENALTY_BASE || 2))
        : 0;
      const effectiveVision = Math.max(
        ASH_STORM_CONFIG.MIN_EFFECTIVE_VISION || 2,
        Math.round(baseVision * visionMult * timeVisionMult) - stormPenalty
      );
      const isReconUnit = Boolean(hasThermal && isNight);

      paintFogClear(
        fogGrid,
        state,
        unit.x,
        unit.y,
        effectiveVision,
        unit,
        isReconUnit
      );
    }

    // Step 11/12: Active illumination flares clear fog & neutralize dusk/ash-storm penalty within radius 2
    const activeFlares = Array.isArray(state.flareTiles) ? state.flareTiles : [];
    const curTurnFog = state.turn || 1;
    for (let fi = 0; fi < activeFlares.length; fi++) {
      const fl = activeFlares[fi];
      if (!fl || fl.team !== team || (fl.expiresTurn ?? (curTurnFog + 1)) <= curTurnFog) continue;
      const rad = fl.radius ?? (GAME_CONSTANTS.FLARE_RADIUS || 2);
      for (let dy = -rad; dy <= rad; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          const nx = fl.x + dx;
          const ny = fl.y + dy;
          if (!isInBounds(state, nx, ny)) continue;
          fogGrid[ny][nx] = 0;
        }
      }
    }

    // Update enemy concealment in forests/buildings based on enemy stealth vs closest observer
    const enemyTeam = team === 'player' ? 'enemy' : 'player';
    const enemies = getAliveUnits(state, enemyTeam);
    for (const enemy of enemies) {
      if (!enemy.concealedFor) enemy.concealedFor = { player: false, enemy: false };
      if (enemy.embarkedInId !== null) {
        enemy.concealedFor[team] = true;
        continue;
      }
      if (enemy.spotted) {
        enemy.concealedFor[team] = false;
        enemy.ambushRevealed = true;
        enemy.overwatchReady = false;
        enemy.overwatch = false;
        fogGrid[enemy.y][enemy.x] = 0;
        continue;
      }

      const tile = getTile(state, enemy.x, enemy.y);
      const terrain = tile ? TERRAIN[tile.type] : null;
      const eType = getUnitType(enemy.typeId);
      const stealth = eType?.signature?.stealth ?? 3;
      const thermalSig = eType?.signature?.thermal ?? 3;
      const rawConceal = terrain?.concealment ?? 0;
      const coverConceal = tile?.felledTrees ? Math.max(0, rawConceal - 1) : rawConceal;

      const inSpottedZone = (state.spottedTiles || []).some(
        (s) => s.team === team && manhattanDist(s.x, s.y, enemy.x, enemy.y) <= s.radius
      );
      const inFlareZone = isTileIlluminatedByFlare(state, enemy.x, enemy.y, team);
      if (inSpottedZone || inFlareZone) {
        enemy.concealedFor[team] = false;
        enemy.ambushRevealed = true;
        enemy.overwatchReady = false;
        enemy.overwatch = false;
        if (inFlareZone) fogGrid[enemy.y][enemy.x] = 0;
        continue;
      }

      let closestObs = Infinity;
      let hasCloseRecon = false;
      let spottedByThermal = false;
      for (const u of units) {
        if (u.embarkedInId !== null) continue;
        const d = manhattanDist(u.x, u.y, enemy.x, enemy.y);
        if (d < closestObs) closestObs = d;
        const ut = getUnitType(u.typeId);
        if ((ut?.category === 'recon' || ut?.abilities?.includes('recon_drone')) && d <= (ut.vision || 4)) {
          hasCloseRecon = true;
        }
        if (unitHasThermal(u) && d <= (ut?.vision || 4) + (isNight ? 2 : 0) && thermalSig >= (isNight ? 3 : 5)) {
          spottedByThermal = true;
        }
      }

      const nightHideDist = isNight ? 1 : 2;
      const isFootInForest = Boolean(tile?.type === 'forest' && !tile.felledTrees && eType?.chassis === 'foot');
      if (
        !hasCloseRecon &&
        !spottedByThermal &&
        closestObs > nightHideDist &&
        (isFootInForest || (coverConceal >= (isNight ? 1 : 2) && stealth >= (isNight ? 4 : 5)))
      ) {
        enemy.concealedFor[team] = true;
      } else {
        enemy.concealedFor[team] = false;
        if (hasCloseRecon) {
          enemy.ambushRevealed = true;
          enemy.overwatchReady = false;
          enemy.overwatch = false;
        }
      }
    }
    observeSector(state, team);
  }
}

/**
 * Compute expected incoming threat matrix number[height][width] for forTeam
 * from opposing visible/known units.
 * @param {object} state
 * @param {'player'|'enemy'} forTeam
 * @returns {number[][]}
 */
export function computeThreatMap(state, forTeam) {
  const H = state.height;
  const W = state.width;
  const threat = new Array(H);
  for (let y = 0; y < H; y++) {
    threat[y] = new Int16Array(W);
  }

  const enemyTeam = forTeam === 'player' ? 'enemy' : 'player';
  const fogKey = forTeam === 'enemy' ? 'ai' : 'player';
  const fogGrid = state.fog?.[fogKey];
  const weather = WEATHER[state.weather] || WEATHER.clear;
  const enemies = getAliveUnits(state, enemyTeam);

  for (const enemy of enemies) {
    if (enemy.embarkedInId !== null) continue;
    const uType = getUnitType(enemy.typeId);
    if (!uType || uType.damage <= 0 || uType.range >= 50) continue;
    if (enemy.ammo !== null && enemy.ammo <= 0) continue;
    if (enemy.battery !== null && enemy.battery <= 0) continue;

    const isVisible =
      fogGrid?.[enemy.y]?.[enemy.x] === 0 || enemy.spotted;
    if (!isVisible) continue;

    let maxRange = uType.range;
    if (uType.category === 'drone') {
      maxRange = Math.max(1, maxRange + (weather.droneRangeDelta || 0));
    }
    if (!enemy.inSupply && maxRange > 2) {
      maxRange = Math.max(2, maxRange - 1);
    }
    const minRange = uType.minRange || 1;
    const indirectOrDrone =
      uType.id === 'fpv' ||
      uType.id === 'fpv_fiber' ||
      uType.category === 'drone' ||
      uType.abilities?.includes('drone') ||
      uType.abilities?.includes('indirect') ||
      CHASSIS[uType.chassis]?.isAir;

    const dmgThreat = Math.round(
      uType.damage * (enemy.status === 'suppressed' ? 0.75 : 1.0)
    );

    const yMin = Math.max(0, enemy.y - maxRange);
    const yMax = Math.min(state.height - 1, enemy.y + maxRange);
    for (let y = yMin; y <= yMax; y++) {
      const remX = maxRange - Math.abs(enemy.y - y);
      const xMin = Math.max(0, enemy.x - remX);
      const xMax = Math.min(state.width - 1, enemy.x + remX);
      const row = threat[y];
      for (let x = xMin; x <= xMax; x++) {
        const d = Math.abs(enemy.x - x) + Math.abs(enemy.y - y);
        if (d < minRange) continue;
        if (!indirectOrDrone && d > 1 && !hasLos(state, enemy.x, enemy.y, x, y)) continue;
        row[x] += dmgThreat;
      }
    }
  }

  return threat;
}

/**
 * Fast incremental fog reveal for a single moved unit during its own team's turn
 * (reveals newly visible tiles around `unit` and updates enemy concealment without
 * repainting 12+ stationary units; full fog refresh still runs on turn start, smoke, and terrain collapse).
 */
export function updateFogForMovedUnit(state, unit) {
  if (!state || !unit || !unit.alive || unit.embarkedInId !== null) return;
  const team = unit.team;
  const fogKey = team === 'enemy' ? 'ai' : 'player';
  const fogGrid = state.fog?.[fogKey];
  if (!fogGrid) return;

  const weather = WEATHER[state.weather] || WEATHER.clear;
  const visionMult = weather.visionMult ?? 1.0;
  const timeDef = TIME_OF_DAY[state.timeOfDay] || TIME_OF_DAY.day;
  const isNight = timeDef.id === 'night';
  const isLowLight = timeDef.id === 'night' || timeDef.id === 'dusk' || timeDef.id === 'dawn';

  const factionId = team === 'player' ? state.playerFaction : state.aiFaction;
  const visionBonus = FACTIONS[factionId]?.modifiers?.visionBonus || 0;
  const uType = getUnitType(unit.typeId);
  const hasThermal = unitHasThermal(unit);
  const elevBonus = getElevation(state, unit.x, unit.y) >= 1 ? 1 : 0;
  const unitTile = state.grid[unit.y]?.[unit.x];
  const buildingVisionBonus = unitTile ? (TERRAIN[unitTile.type]?.visionBonus || 0) : 0;
  const thermalBonus = hasThermal && isLowLight ? (timeDef.thermalVisionBonus || 0) : 0;
  const drillVisionBonus = getUnitDrillPips(unit).firePip ? (DRILL_CONFIG.FIRE_VISION_BONUS || 1) : 0;
  const baseVision = (uType?.vision || 3) + visionBonus + elevBonus + buildingVisionBonus + thermalBonus + drillVisionBonus;
  const inOwnFlare = isTileIlluminatedByFlare(state, unit.x, unit.y, team);
  const timeVisionMult = (hasThermal || inOwnFlare) ? 1.0 : (timeDef.visionMult ?? 1.0);
  const stormActive = state.ashStorm?.phase === 'active' && !inOwnFlare;
  const stormPenalty = stormActive
    ? (baseVision >= 6 ? (ASH_STORM_CONFIG.VISION_PENALTY_LONG || 3) : (ASH_STORM_CONFIG.VISION_PENALTY_BASE || 2))
    : 0;
  const effectiveVision = Math.max(
    ASH_STORM_CONFIG.MIN_EFFECTIVE_VISION || 2,
    Math.round(baseVision * visionMult * timeVisionMult) - stormPenalty
  );
  const isReconUnit = Boolean(
    uType?.category === 'recon' ||
    uType?.abilities?.includes('recon_drone') ||
    uType?.abilities?.includes('global_recon') ||
    (hasThermal && isNight)
  );

  paintFogClear(fogGrid, state, unit.x, unit.y, effectiveVision, unit, isReconUnit);

  // Un-conceal any opposing unit now spotted by this moved observer
  const enemyTeam = team === 'player' ? 'enemy' : 'player';
  const nightHideDist = isNight ? 1 : 2;
  const units = state.units;
  const obsIsRecon = Boolean(uType?.category === 'recon' || uType?.abilities?.includes('recon_drone'));
  const obsRange = uType?.vision || 4;
  for (let i = 0; i < units.length; i++) {
    const enemy = units[i];
    if (!enemy || !enemy.alive || enemy.team !== enemyTeam || enemy.embarkedInId !== null) continue;
    if (!enemy.concealedFor) enemy.concealedFor = { player: false, enemy: false };
    if (!enemy.concealedFor[team]) continue;
    const d = Math.abs(unit.x - enemy.x) + Math.abs(unit.y - enemy.y);
    const eType = getUnitType(enemy.typeId);
    const thermalSig = eType?.signature?.thermal ?? 3;
    if (
      d <= nightHideDist ||
      (obsIsRecon && d <= obsRange) ||
      (hasThermal && d <= obsRange + (isNight ? 2 : 0) && thermalSig >= (isNight ? 3 : 5))
    ) {
      enemy.concealedFor[team] = false;
      if (obsIsRecon && d <= obsRange) {
        enemy.ambushRevealed = true;
        enemy.overwatchReady = false;
        enemy.overwatch = false;
      }
    }
  }
  observeSector(state, team);
}

export function updateUnitSupplyQuick(state, unit) {
  if (!state || !unit || !unit.alive || unit.embarkedInId !== null) return;
  const uType = getUnitType(unit.typeId);
  const uChassis = CHASSIS[uType?.chassis || 'foot'];
  if (uChassis?.id === 'air_high' || uType?.isHq) {
    unit.inSupply = true;
    unit.outOfSupplyTurns = 0;
    if (unit.status === 'out_of_supply' || unit.status === 'exhausted') unit.status = 'combat_ready';
    return;
  }
  const team = unit.team;
  if (isTileInRearSupplyBand(state, team, unit.x, unit.y)) {
    unit.inSupply = true;
    unit.outOfSupplyTurns = 0;
    if (unit.status === 'out_of_supply' || unit.status === 'exhausted') unit.status = 'combat_ready';
    return;
  }
  const { hqRadius, truckRadius } = getSupplyParams(state, team);
  const units = state.units;
  let nearRelay = false;
  for (let i = 0; i < units.length; i++) {
    const a = units[i];
    if (!a || !a.alive || a.team !== team || a.embarkedInId !== null) continue;
    if (a.typeId === 'hq_bunker' && Math.abs(a.x - unit.x) + Math.abs(a.y - unit.y) <= hqRadius) {
      nearRelay = true;
      break;
    }
    if (a.typeId === 'supply_truck' && a.relayActive && Math.abs(a.x - unit.x) + Math.abs(a.y - unit.y) <= truckRadius) {
      nearRelay = true;
      break;
    }
  }
  if (!nearRelay && Array.isArray(state.supplyNodes)) {
    for (let i = 0; i < state.supplyNodes.length; i++) {
      const n = state.supplyNodes[i];
      if (n && n.team === team && n.type === 'hub' && n.active !== false && Math.abs(n.x - unit.x) + Math.abs(n.y - unit.y) <= hqRadius) {
        nearRelay = true;
        break;
      }
    }
  }
  const inSup = nearRelay ? isTileInSupply(state, team, unit.x, unit.y, unit) : false;
  if (inSup) {
    unit.inSupply = true;
    unit.outOfSupplyTurns = 0;
    if (unit.status === 'out_of_supply' || unit.status === 'exhausted') unit.status = 'combat_ready';
  } else {
    unit.inSupply = false;
    if (unit.status === 'combat_ready') unit.status = 'out_of_supply';
  }
}

export const MapEngine = Object.freeze({
  ISO_ELEVATION_PX,
  OVERWATCH_UNIT_TYPES,
  OVERWATCH_COVER_TYPES,
  ARMOR_SHIELD_PROVIDERS,
  ARMOR_SHIELD_RECEIVERS,
  manhattanDist,
  isoToScreen,
  screenToIso,
  screenToIsoWithElevation,
  generateMap,
  getMoveCost,
  canTraverseCellEdge, getCellPortal,
  getStepCost,
  findPath,
  isInfantry3ApMoveBudgetUnit,
  getRemainingMoveApBudget,
  getReachableTiles,
  reconstructPathFromReachable,
  isTileSmoked,
  isTileIlluminatedByFlare,
  isUnitInTacticalContact,
  canWatcherOverwatchTarget,
  isArmorShieldedAt,
  isOverwatchUnitReady,
  getOverwatchThreatsForTile,
  getOverwatchThreatsForPath,
  hasLos,
  findLosBlocker,
  computePassageTightness,
  findFirePenetrationObstacle,
  applyTerrainDamage,
  getSupplyParams,
  getTruckHqDistance,
  isTileInRearSupplyBand,
  isTileInSupply,
  updateUnitSupplyQuick,
  updateSupplyLines,
  revealArea,
  updateFog,
  updateFogForMovedUnit,
  computeThreatMap
});
