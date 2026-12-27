// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Sprint 5: High-Detail 3D Infantry Squads,
// Weapon Crews & Fortifications (inf, ass, par, eng, atg, mor, hq_bunker, for).
// Every squad is a sculpted miniature diorama with volumetric soldiers,
// sandbags, Hesco gabions, weapon rigs, ammo crates & 4-sector destruction.
// ═══════════════════════════════════════════════════════════════════════════

import { COMPACT_SOLDIER_METRICS, MeshBuilder3D, RigNode3D, UnitRig3D, shadeCol } from './meshBuilder.js';
import { registerUnitRigBuilder } from './unitCatalog3d.js';

const DARK_METAL = [0.12, 0.13, 0.15];
const GUN_STEEL = [0.20, 0.22, 0.24];
const SANDBAG = [0.40, 0.36, 0.28];
const HESCO = [0.38, 0.34, 0.27];
const EARTH_DARK = [0.21, 0.17, 0.12];
const LOG_WOOD = [0.29, 0.21, 0.13];
const CONCRETE = [0.42, 0.42, 0.41];
const CONCRETE_DARK = [0.28, 0.28, 0.28];
const CRATE_GREEN = [0.21, 0.26, 0.18];
const CAMO_NET = [0.21, 0.26, 0.17];

function addHescoGabion(b, cx, cy, cz, w, h, d, rotY = 0) {
  b.addBeveledBox(cx, cy + h * 0.5, cz, w, h, d, HESCO, 0.02, { rotY, spec: 0.08, heat: 0.08 });
  // Steel wire mesh frame edges
  b.addBox(cx, cy + h * 0.5, cz, w + 0.02, 0.02, d + 0.02, [0.38, 0.40, 0.42], { rotY, spec: 0.55 });
  b.addBox(cx, cy + h * 0.92, cz, w + 0.02, 0.02, d + 0.02, [0.38, 0.40, 0.42], { rotY, spec: 0.55 });
  // Dirt fill crown on top
  b.addBox(cx, cy + h + 0.015, cz, w * 0.86, 0.03, d * 0.86, EARTH_DARK, { rotY, spec: 0.05 });
}

function addAmmoCrate(b, cx, cy, cz, rotY = 0, col = CRATE_GREEN) {
  b.addBeveledBox(cx, cy + 0.075, cz, 0.28, 0.15, 0.18, col, 0.015, { rotY, spec: 0.14, heat: 0.14 });
  b.addBox(cx, cy + 0.155, cz, 0.30, 0.022, 0.195, shadeCol(col, 0.82), { rotY, spec: 0.18 });
  b.addBox(cx, cy + 0.08, cz, 0.03, 0.155, 0.195, DARK_METAL, { rotY, spec: 0.45 });
}

/**
 * Stage 5.5 Node 1B: Build a 3-submesh rigid-animated adult low-poly soldier hierarchy
 * (ZERO skinning, ZERO new shaders, 3 cached VBOs per soldier = 200..320 tris total, brightBootVertsCount = 0):
 *   root (`squad_soldier`, empty 0-vert transform pivot at y=0)
 *     ├── torso (`soldier_torso`, pivot at hipY): pelvis/belt, torso+SAPI plate+pouches+pack, head/helmet/headset, arms & weapon (AK/LMG/RPG-7)
 *     ├── legL  (`soldier_leg_l`, pivot at hip [0, hipY, -hipZ]): left thigh+kneepad+shin+dark combat boot
 *     └── legR  (`soldier_leg_r`, pivot at hip [0, hipY, +hipZ]): right thigh+kneepad+shin+dark combat boot
 */
function appendArticulatedSoldierNodes(nodesOut, name, pal, spec, idx) {
  const s = spec.scale ?? 1.0;
  const combatCrouch = Boolean(spec.combatCrouch);
  const hipY = (combatCrouch ? (COMPACT_SOLDIER_METRICS.crouchHipY || 0.212) : COMPACT_SOLDIER_METRICS.hipY) * s;
  const hipZ = (combatCrouch ? 0.046 : 0.042) * s;
  const weaponKind = spec.w || 'rifle';
  const soldierClass = spec.soldierClass || 'infantry';

  const torsoMb = new MeshBuilder3D();
  torsoMb.addSoldierUpperBody3D(pal, {
    scale: s,
    weapon: weaponKind,
    roleIdx: idx,
    soldierClass,
    tacticalKit: Boolean(spec.tacticalKit),
    slungRpg7: Boolean(spec.slungRpg7 || weaponKind === 'rpg'),
    radioAntenna: Boolean(spec.radioAntenna),
    pkmAmmoPouches: Boolean(spec.pkmAmmoPouches),
    gogglesOnBrow: Boolean(spec.gogglesOnBrow),
    assaultBackpack: Boolean(spec.assaultBackpack),
    ballisticShield: Boolean(spec.ballisticShield)
  });

  // Deterministic subtle front/rear foot weight shift per fighter (0 Math.random, both soles strictly at -hipY!)
  const strideShift = ((idx & 1) === 0 ? 0.008 : -0.007);
  const legLMb = new MeshBuilder3D();
  legLMb.addSoldierFullLeg3D(pal, { scale: s, combatCrouch, soldierClass, legSideSign: -1, legOffsetX: strideShift });

  const legRMb = new MeshBuilder3D();
  legRMb.addSoldierFullLeg3D(pal, { scale: s, combatCrouch, soldierClass, legSideSign: 1, legOffsetX: -strideShift });

  const pose = spec.pose || 'stand';
  const flankSide = pose === 'crouch_flank_l' ? -1 : (pose === 'crouch_flank_r' ? 1 : 0);
  const common = {
    minHpRatio: spec.hp ?? -1,
    soldierIdx: idx,
    basePose: pose,
    flankSide,
    hipY,
    combatCrouch,
    weaponKind,
    soldierClass,
    hasSlungRpg7: Boolean(spec.slungRpg7 || weaponKind === 'rpg'),
    hasRadioAntenna: Boolean(spec.radioAntenna),
    hasPkmGun: weaponKind === 'lmg'
  };

  // Lightweight 0-vertex transform root (0 draw call, holds formation position, corridor yaw & vertical step bob)
  nodesOut.push(new RigNode3D(name, new Float32Array(0), {
    parent: 'hull',
    pivot: [spec.x, 0.0, spec.z],
    baseRot: [0, spec.rot || 0, 0],
    animRole: spec.isShield ? 'shield_wedge' : 'squad_soldier',
    colShift: spec.col || null,
    ...common
  }));
  // Sub-mesh 1: torso (pelvis + 6B45 plate carrier + pouches + pack/radio/RPG + 6B47 helmet + arms + weapon)
  nodesOut.push(new RigNode3D(`${name}_torso`, torsoMb, {
    parent: name,
    pivot: [0, hipY, 0],
    animRole: 'soldier_torso',
    submeshPart: 'torso',
    ...common
  }));
  // Sub-mesh 2: legL (hip-pivoted left leg + combat boot)
  nodesOut.push(new RigNode3D(`${name}_leg_l`, legLMb, {
    parent: name,
    pivot: [0, hipY, -hipZ],
    animRole: 'soldier_leg_l',
    submeshPart: 'legL',
    ...common
  }));
  // Sub-mesh 3: legR (hip-pivoted right leg + combat boot)
  nodesOut.push(new RigNode3D(`${name}_leg_r`, legRMb, {
    parent: name,
    pivot: [0, hipY, hipZ],
    animRole: 'soldier_leg_r',
    submeshPart: 'legR',
    ...common
  }));
}

// ── 1. Motorized / Machine-Gun Infantry Squad (`inf` / `ПК-1..2`) ──────────
// Queue 8/8: Classic motorized rifle / MG support silhouette:
//   - 6B45 plate carrier WITHOUT assault pauldrons or groin apron, horizontal rear buttpack ("мародёрка"),
//     alternating ballistic goggles worn down vs raised onto 6B47 helmet brow;
//   - #1 Machine Gunner (`soldier_1`) carrying reference 7.62mm PKM w/ 100-rd green box, brass belt & bipod;
//   - Squad Leader (`soldier_2`) w/ standard AK-74M + field radio backpack & ~0.55m whip antenna;
//   - #2 Assistant Gunner (`soldier_3`) w/ standard AK-74M + spare PKM green ammo boxes;
//   - Rifleman (`soldier_4`) w/ standard AK-74M & raised goggles.

function buildInfantryRig(pal) {
  const hull = new MeshBuilder3D();

  const specs = [
    { name: 'soldier_1', x:  0.46, z: -0.37, rot: -0.17, pose: 'kneel',          w: 'lmg',   hp: -1,   col: [ 0.22,  0.06], role: 'pkm_gunner_1',     soldierClass: 'infantry', tacticalKit: false, combatCrouch: true },
    { name: 'soldier_2', x:  0.17, z:  0.43, rot: -0.31, pose: 'crouch_flank_r', w: 'rifle', hp: 0.25, col: [ 0.08, -0.18], role: 'squad_leader_rad', soldierClass: 'infantry', tacticalKit: false, radioAntenna: true, gogglesOnBrow: true, combatCrouch: true },
    { name: 'soldier_3', x: -0.18, z: -0.45, rot:  0.33, pose: 'crouch_flank_l', w: 'rifle', hp: 0.50, col: [-0.08,  0.18], role: 'pkm_assistant_2',  soldierClass: 'infantry', tacticalKit: false, pkmAmmoPouches: true, assaultBackpack: true, combatCrouch: true },
    { name: 'soldier_4', x: -0.46, z:  0.35, rot:  0.22, pose: 'kneel',          w: 'rifle', hp: 0.75, col: [-0.22, -0.08], role: 'rifleman_cover',   soldierClass: 'infantry', tacticalKit: false, gogglesOnBrow: true, combatCrouch: true }
  ];
  const soldierNodes = [];
  specs.forEach((sp, idx) => {
    appendArticulatedSoldierNodes(soldierNodes, sp.name, pal, sp, idx);
  });
  let totalSoldierVerts = 0;
  for (const nd of soldierNodes) totalSoldierVerts += (nd.vertices?.length || 0) / 11;

  // Sector 0: Compact low weathered concrete curb blocks tucked cleanly inside cell (hidden on urban streets)
  const frontBags = new MeshBuilder3D();
  frontBags.addBeveledBox(0.38, 0.075, -0.22, 0.14, 0.15, 0.30, CONCRETE, 0.014, { rotY: 0.34, sideBotCol: CONCRETE_DARK, spec: 0.12 });
  frontBags.addBeveledBox(0.41, 0.075,  0.22, 0.14, 0.15, 0.30, CONCRETE, 0.014, { rotY: -0.34, sideBotCol: CONCRETE_DARK, spec: 0.12 });

  // Sector 1: Compact stacked ammo crates inside cell
  const flankCover = new MeshBuilder3D();
  addAmmoCrate(flankCover, -0.14, 0.0, -0.34, 0.22);
  addAmmoCrate(flankCover, -0.18, 0.0,  0.30, -0.26);

  // Sector 2: Compact field comms case
  const overhead = new MeshBuilder3D();
  overhead.addBeveledBox(-0.24, 0.06, -0.06, 0.14, 0.12, 0.12, DARK_METAL, 0.010, { spec: 0.24 });

  // Sector 3: Compact rear water jerrycan
  const rearGear = new MeshBuilder3D();
  rearGear.addBeveledBox(-0.34, 0.08, -0.08, 0.11, 0.16, 0.08, [0.18, 0.24, 0.28], 0.012);

  return new UnitRig3D('inf', [
    new RigNode3D('hull', hull),
    ...soldierNodes,
    new RigNode3D('front_sandbags', frontBags, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('flank_hesco', flankCover, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('camo_comms', overhead, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('rear_supply', rearGear, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.42, 0.14, 0.0], [-0.16, 0.12, -0.32], [-0.24, 0.12, -0.06], [-0.34, 0.12, 0.0]],
    boundsRadius: 0.72,
    camDist: 3.4,
    camHeight: 1.5,
    classProfile: 'infantry_pkm_radio',
    hasPauldrons: false,
    hasGroinApron: false,
    hasButtpack: true,
    hasPkmGunner: true,
    hasRadioWhipAntenna: true,
    slungRpgCount: 0,
    avgVertsPerSoldier: Math.round(totalSoldierVerts / specs.length),
    squadFormation: specs.map((sp) => ({
      name: sp.name,
      role: sp.role,
      x: sp.x,
      z: sp.z,
      rot: sp.rot,
      pose: sp.pose,
      weapon: sp.w,
      combatCrouch: Boolean(sp.combatCrouch),
      radioAntenna: Boolean(sp.radioAntenna),
      pkmAmmoPouches: Boolean(sp.pkmAmmoPouches),
      gogglesOnBrow: Boolean(sp.gogglesOnBrow)
    })),
    soldierSubmeshCount: 3,
    soldierSubmeshParts: ['torso', 'legL', 'legR']
  });
}

// ── 2. Storm / Assault Infantry Squad (`ass` / `ШТ-1..3`) ──────────────────
// Queue 8/8: Heavy urban shock-assault silhouette:
//   - 6B45 plate carrier supplemented w/ fragmentation pauldrons ("наплечники"), groin armor apron ("напашник"),
//     compact assault pack & ballistic goggles worn down over eyes on all 4 troopers;
//   - Tactical AK-74M w/ collimator sight & vertical foregrip in two-handed grip;
//   - 2 anti-tank assault fighters (`storm_3` & `storm_4`) carrying diagonally slung RPG-7 w/ birch sleeve,
//     venturi bell & protruding olive PG-7V HEAT warhead across back (`storm_4` serves as live shoulder RPG node).

function buildAssaultRig(pal) {
  const hull = new MeshBuilder3D();
  const darkPal = {
    ...pal,
    uniform: [0.125, 0.138, 0.142],
    helmet: [0.168, 0.198, 0.136]
  };

  const stormSpecs = [
    { name: 'assault_wedge', x:  0.47, z: -0.38, rot: -0.195, pose: 'kneel',          w: 'rifle', scale: 1.02, hp: -1,   col: [ 0.24,  0.04], role: 'vanguard_breacher', soldierClass: 'assault', tacticalKit: true, assaultBackpack: true, combatCrouch: true },
    { name: 'storm_2',       x:  0.17, z:  0.44, rot: -0.315, pose: 'crouch_flank_r', w: 'rifle', scale: 1.01, hp: 0.25, col: [ 0.08, -0.18], role: 'flank_assault_ak',  soldierClass: 'assault', tacticalKit: true, assaultBackpack: true, combatCrouch: true },
    { name: 'storm_3',       x: -0.18, z: -0.46, rot:  0.330, pose: 'crouch_flank_l', w: 'rifle', scale: 1.00, hp: 0.50, col: [-0.08,  0.18], role: 'at_assault_rpg_1',  soldierClass: 'assault', tacticalKit: true, slungRpg7: true, assaultBackpack: true, combatCrouch: true },
    { name: 'storm_4',       x: -0.47, z:  0.36, rot:  0.240, pose: 'rpg_shoulder',   w: 'rpg',   scale: 1.00, hp: 0.75, col: [-0.24, -0.06], role: 'rpg_grenadier_2',   soldierClass: 'assault', tacticalKit: true, slungRpg7: true, assaultBackpack: true, combatCrouch: true }
  ];
  const stormNodes = [];
  stormSpecs.forEach((sp, idx) => {
    appendArticulatedSoldierNodes(stormNodes, sp.name, darkPal, sp, idx);
  });
  let totalStormVerts = 0;
  for (const nd of stormNodes) totalStormVerts += (nd.vertices?.length || 0) / 11;

  // Compact low tactical pouch tucked cleanly inside center-rear of cell (flush at y = 0.0, hidden on urban streets)
  const breachKit = new MeshBuilder3D();
  breachKit.addBox(-0.02, 0.038, 0.02, 0.12, 0.076, 0.10, [0.18, 0.17, 0.14], { spec: 0.06, heat: 0.16 });

  return new UnitRig3D('ass', [
    new RigNode3D('hull', hull),
    ...stormNodes,
    new RigNode3D('breach_kit', breachKit, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.30, 0.24, -0.18], [0.18, 0.24, 0.28], [-0.18, 0.28, -0.34], [-0.28, 0.28, 0.10]],
    boundsRadius: 0.74,
    camDist: 3.3,
    camHeight: 1.45,
    classProfile: 'assault_6b45_rpg7',
    hasPauldrons: true,
    hasGroinApron: true,
    hasButtpack: false,
    hasPkmGunner: false,
    hasRadioWhipAntenna: false,
    slungRpgCount: stormSpecs.filter((sp) => sp.slungRpg7 || sp.w === 'rpg').length,
    avgVertsPerSoldier: Math.round(totalStormVerts / stormSpecs.length),
    squadFormation: stormSpecs.map((sp) => ({
      name: sp.name,
      role: sp.role,
      x: sp.x,
      z: sp.z,
      rot: sp.rot,
      pose: sp.pose,
      weapon: sp.w,
      slungRpg7: Boolean(sp.slungRpg7 || sp.w === 'rpg'),
      combatCrouch: Boolean(sp.combatCrouch),
      assaultBackpack: Boolean(sp.assaultBackpack)
    })),
    squadCombatCrouchActive: true,
    crouchHipDropPct: 20.5,
    distinctSquadStancesCount: new Set(stormSpecs.map((sp) => sp.pose)).size,
    squadHasRpgCarrier: stormSpecs.some((sp) => sp.w === 'rpg'),
    soldierSubmeshCount: 3,
    soldierSubmeshParts: ['torso', 'legL', 'legR']
  });
}

// ── 3. Airborne Paratroopers (`par`) ──────────────────────────────────────

function buildParatrooperRig(pal) {
  const hull = new MeshBuilder3D();
  hull.addSlopedEarthBerm(0.0, 0.0, 0.0, 0.34, 0.56, 0.08, -Math.PI * 0.45, Math.PI * 0.45, 10, EARTH_DARK);

  const parSpecs = [
    { name: 'par_1', x:  0.46, z: -0.37, rot: -0.15, pose: 'kneel',          w: 'rifle', scale: 0.99, hp: -1,   combatCrouch: true },
    { name: 'par_2', x:  0.16, z:  0.42, rot: -0.30, pose: 'crouch_flank_r', w: 'lmg',   scale: 0.99, hp: 0.25, combatCrouch: true },
    { name: 'par_3', x: -0.18, z: -0.44, rot:  0.32, pose: 'crouch_flank_l', w: 'rifle', scale: 0.98, hp: 0.50, assaultBackpack: true, combatCrouch: true },
    { name: 'par_4', x: -0.46, z:  0.35, rot:  0.21, pose: 'rpg_shoulder',   w: 'rpg',   scale: 0.98, hp: 0.75, combatCrouch: true }
  ];
  const parNodes = [];
  parSpecs.forEach((sp, idx) => {
    appendArticulatedSoldierNodes(parNodes, sp.name, pal, sp, idx);
  });

  // Sector 0: Compact front concrete curb cover (0 street sandbags!)
  const frontCover = new MeshBuilder3D();
  frontCover.addBeveledBox(0.40, 0.08, 0.0, 0.14, 0.16, 0.56, CONCRETE, 0.014, { sideBotCol: CONCRETE_DARK, spec: 0.12 });

  // Sector 1: Compact Airdrop Supply Crate
  const dropPallet = new MeshBuilder3D();
  dropPallet.addBox(-0.04, 0.025, 0.0, 0.34, 0.04, 0.32, [0.46, 0.48, 0.50], { spec: 0.44 });
  dropPallet.addBeveledBox(-0.04, 0.14, 0.0, 0.28, 0.18, 0.26, [0.22, 0.27, 0.19], 0.015);
  dropPallet.addCylinder(-0.04, 0.25, 0.0, 0.026, 0.030, 0.04, 'y', 6, pal.iff, { spec: 0.5, heat: 0.64 });

  // Sector 2: Collapsed parachute silk
  const chute = new MeshBuilder3D();
  chute.addDrapedCloth(-0.36, 0.12, 0.02, 0.42, 0.48, 5, 5, -0.10, 0.06, [0.56, 0.54, 0.48]);

  // Sector 3: Compact AT tube & satcom case
  const rearKit = new MeshBuilder3D();
  rearKit.addCylinder(-0.32, 0.07, -0.26, 0.024, 0.024, 0.38, 'x', 6, [0.24, 0.28, 0.19], { rotY: 0.35 });
  rearKit.addBeveledBox(-0.28, 0.05, 0.30, 0.16, 0.10, 0.14, DARK_METAL, 0.012, { heat: 0.44 });

  return new UnitRig3D('par', [
    new RigNode3D('hull', hull),
    ...parNodes,
    new RigNode3D('front_bags', frontCover, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('airdrop_pallet', dropPallet, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('parachute_canopy', chute, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('airborne_at', rearKit, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.42, 0.14, 0.0], [-0.04, 0.18, 0.0], [-0.36, 0.14, 0.02], [-0.30, 0.10, -0.24]],
    boundsRadius: 0.74,
    camDist: 3.5,
    camHeight: 1.5,
    soldierSubmeshCount: 3,
    soldierSubmeshParts: ['torso', 'legL', 'legR']
  });
}

// ── 4. Combat Engineers / Sappers (`eng`) ─────────────────────────────────

function buildEngineerRig(pal) {
  const hull = new MeshBuilder3D();
  hull.addSlopedEarthBerm(-0.16, 0.0, -0.08, 0.28, 0.52, 0.08, Math.PI * 0.65, Math.PI * 1.45, 8, EARTH_DARK);

  const engSpecs = [
    { name: 'eng_1', x:  0.45, z: -0.36, rot: -0.15, pose: 'kneel',          w: 'detector', scale: 1.00, hp: -1,   combatCrouch: true },
    { name: 'eng_2', x:  0.15, z:  0.41, rot: -0.29, pose: 'crouch_flank_r', w: 'rifle',    scale: 0.98, hp: 0.25, combatCrouch: true },
    { name: 'eng_3', x: -0.18, z: -0.43, rot:  0.31, pose: 'crouch_flank_l', w: 'rifle',    scale: 0.98, hp: 0.50, assaultBackpack: true, combatCrouch: true },
    { name: 'eng_4', x: -0.45, z:  0.34, rot:  0.20, pose: 'kneel',          w: 'rifle',    scale: 0.98, hp: 0.75, combatCrouch: true }
  ];
  const engNodes = [];
  engSpecs.forEach((sp, idx) => {
    appendArticulatedSoldierNodes(engNodes, sp.name, pal, sp, idx);
  });

  // Low faction warning pennant
  hull.addCylinder(-0.38, 0.16, 0.30, 0.009, 0.009, 0.32, 'y', 5, LOG_WOOD);
  hull.addBox(-0.33, 0.28, 0.30, 0.10, 0.07, 0.016, pal.iff, { heat: 0.20 });

  // Sector 0: Concertina Barbed-Wire Coils tucked cleanly inside cell
  const wire = new MeshBuilder3D();
  for (let i = -0.32; i <= 0.32; i += 0.16) {
    wire.addCylinder(0.44, 0.12, i, 0.11, 0.11, 0.030, 'z', 8, [0.44, 0.46, 0.48], { spec: 0.58, noCaps: true });
  }
  for (const wz of [-0.34, 0.0, 0.34]) {
    wire.addCylinder(0.44, 0.13, wz, 0.013, 0.015, 0.26, 'y', 5, LOG_WOOD);
  }

  // Sector 1: Stacked round TM-62 Anti-Tank Mines
  const mines = new MeshBuilder3D();
  for (const [mx, my, mz] of [[0.10, 0.025, 0.32], [0.10, 0.075, 0.32], [0.24, 0.025, 0.30], [0.02, 0.025, -0.34]]) {
    mines.addCylinder(mx, my, mz, 0.075, 0.080, 0.04, 'y', 8, [0.20, 0.25, 0.18], { spec: 0.28 });
    mines.addCylinder(mx, my + 0.024, mz, 0.026, 0.026, 0.012, 'y', 6, [0.60, 0.19, 0.16], { spec: 0.36 });
  }

  // Sector 2: Dual compact Hesco Gabions
  const gabions = new MeshBuilder3D();
  addHescoGabion(gabions, -0.34, 0.0, -0.26, 0.26, 0.26, 0.26, 0.16);
  addHescoGabion(gabions, -0.38, 0.0,  0.04, 0.26, 0.26, 0.26, -0.05);

  // Sector 3: Detonation Cable Spool Drum + Explosives Crate
  const spool = new MeshBuilder3D();
  addAmmoCrate(spool, -0.18, 0.0, 0.36, -0.15, [0.34, 0.27, 0.15]);
  spool.addCylinder(-0.34, 0.11, 0.26, 0.082, 0.082, 0.12, 'x', 8, [0.70, 0.56, 0.18], { spec: 0.36 });

  return new UnitRig3D('eng', [
    new RigNode3D('hull', hull),
    ...engNodes,
    new RigNode3D('barbed_wire', wire, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('at_mines', mines, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('hesco_wall', gabions, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('demo_spool', spool, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.44, 0.14, 0.0], [0.16, 0.10, 0.32], [-0.36, 0.18, -0.12], [-0.32, 0.12, 0.28]],
    boundsRadius: 0.74,
    camDist: 3.5,
    camHeight: 1.5,
    soldierSubmeshCount: 3,
    soldierSubmeshParts: ['torso', 'legL', 'legR']
  });
}

// ── 5. Anti-Tank Guided Missile Crew (`atg`) ──────────────────────────────

function buildAtgmRig(pal) {
  const hull = new MeshBuilder3D();
  // Sloped earthen ambush berm feathered naturally into soil (ZERO flat plinth!)
  hull.addSlopedEarthBerm(0.08, 0.0, 0.0, 0.44, 0.86, 0.16, -Math.PI * 0.58, Math.PI * 0.58, 12, EARTH_DARK);

  // 2-man ATGM crew: kneeling operator at launch sight + shoulder-aiming assistant spotter!
  hull.addSoldier3D(-0.22, 0.0,  0.22, -0.18, pal, { scale: 0.98, pose: 'kneel', weapon: 'none' });
  hull.addSoldier3D(-0.18, 0.0, -0.28,  0.14, pal, { scale: 0.96, pose: 'atgm',  weapon: 'atgm' });
  hull.addBox(-0.54, 0.15, 0.36, 0.036, 0.10, 0.20, pal.iff, { heat: 0.22 });

  // Rotating ATGM Tripod + Launch Tube + Thermal CLU Sight (`turret` animRole!)
  const launcher = new MeshBuilder3D();
  for (const [lx, lz, rx, rz] of [[0.14, 0.0, 0, 0.42], [-0.10, 0.14, -0.38, -0.22], [-0.10, -0.14, 0.38, -0.22]]) {
    launcher.addCylinder(lx, -0.22, lz, 0.015, 0.017, 0.48, 'y', 6, DARK_METAL, { rotX: rx, rotZ: rz, spec: 0.55 });
  }
  launcher.addCylinder(0, -0.02, 0, 0.052, 0.062, 0.14, 'y', 8, GUN_STEEL, { spec: 0.5 });
  launcher.addCylinder(0.06, 0.10, 0, 0.064, 0.064, 0.98, 'x', 10, [0.23, 0.30, 0.20], { spec: 0.34, heat: 0.42 });
  launcher.addCylinder(0.55, 0.10, 0, 0.078, 0.068, 0.08, 'x', 10, [0.15, 0.17, 0.15], { heat: 0.65 });
  launcher.addCylinder(-0.44, 0.10, 0, 0.074, 0.080, 0.09, 'x', 10, [0.20, 0.18, 0.16], { heat: 0.55 });
  launcher.addBeveledBox(0.08, 0.12, 0.12, 0.23, 0.13, 0.11, [0.16, 0.18, 0.20], 0.014, { spec: 0.48, heat: 0.58 });
  launcher.addCylinder(0.20, 0.12, 0.12, 0.034, 0.034, 0.04, 'x', 8, [0.16, 0.58, 0.76], { spec: 0.90, heat: 0.52 });

  // Sector 0: Angled low concrete FBS parapet blocks (0 street sandbags!)
  const frontBags = new MeshBuilder3D();
  frontBags.addBeveledBox(0.50, 0.09, -0.24, 0.16, 0.18, 0.42, CONCRETE, 0.014, { rotY: 0.28, sideBotCol: CONCRETE_DARK, spec: 0.12 });
  frontBags.addBeveledBox(0.50, 0.09,  0.24, 0.16, 0.18, 0.42, CONCRETE, 0.014, { rotY: -0.28, sideBotCol: CONCRETE_DARK, spec: 0.12 });

  // Sector 1: Rack of 3 Spare ATGM Missile Canisters
  const spares = new MeshBuilder3D();
  spares.addBox(-0.42, 0.04, -0.34, 0.72, 0.05, 0.32, LOG_WOOD);
  for (let i = 0; i < 3; i++) {
    spares.addCylinder(-0.42, 0.12, -0.44 + i * 0.10, 0.044, 0.044, 0.74, 'x', 8, [0.22, 0.29, 0.19], { rotY: 0.15, spec: 0.34 });
    spares.addCylinder(-0.04, 0.12, -0.44 + i * 0.10, 0.048, 0.048, 0.05, 'x', 8, [0.72, 0.54, 0.16], { rotY: 0.15 });
  }

  // Sector 2: Draped sagging camouflage scrim net with ragged edges!
  const camo = new MeshBuilder3D();
  camo.addCylinder(-0.48, 0.33, -0.44, 0.013, 0.013, 0.66, 'y', 5, LOG_WOOD);
  camo.addCylinder(-0.48, 0.33,  0.42, 0.013, 0.013, 0.66, 'y', 5, LOG_WOOD);
  camo.addDrapedCloth(-0.32, 0.64, -0.02, 0.64, 0.96, 5, 6, 0.085, 0.065, CAMO_NET, { tiltZ: 0.10 });

  // Sector 3: Remote Stugna-style Control Console Briefcase
  const consoleBox = new MeshBuilder3D();
  consoleBox.addBeveledBox(-0.48, 0.07, 0.20, 0.24, 0.13, 0.26, DARK_METAL, 0.014, { heat: 0.62 });
  consoleBox.addBox(-0.36, 0.18, 0.20, 0.02, 0.13, 0.20, [0.14, 0.56, 0.68], { rotZ: 0.22, spec: 0.80, heat: 0.72 });

  return new UnitRig3D('atg', [
    new RigNode3D('hull', hull),
    new RigNode3D('atgm_launcher', launcher, { parent: 'hull', pivot: [0.14, 0.39, 0], animRole: 'turret' }),
    new RigNode3D('front_bags', frontBags, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('spare_missiles', spares, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('camo_net', camo, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('remote_console', consoleBox, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.54, 0.14, 0.0], [-0.40, 0.14, -0.34], [-0.30, 0.64, 0.0], [-0.46, 0.14, 0.20]],
    boundsRadius: 1.08,
    camDist: 3.5,
    camHeight: 1.5
  });
}

// ── 6. 82mm / 120mm Mortar Pit (`mor`) ────────────────────────────────────
// Stage 4A: Grounded low-poly enemy mortar crew — forward sandbag semicircle,
// 65° elevated mortar tube on baseplate + bipod, wooden/olive mortar shell crate & 2 working crewmen.

function buildMortarRig(pal) {
  const hull = new MeshBuilder3D();
  // Low feathered earthen firing depression grounded flush at y = 0.0 (0 floating!)
  hull.addSlopedEarthBerm(0.0, 0.0, 0.0, 0.44, 0.76, 0.11, -Math.PI * 0.55, Math.PI * 0.55, 10, EARTH_DARK);

  // Articulated stamped-steel mortar baseplate seated strictly flush at y = 0.0 (bottom = 0.000!)
  const baseplateMb = new MeshBuilder3D();
  baseplateMb.addCylinder(0.0, 0.0, 0, 0.21, 0.24, 0.044, 'y', 8, GUN_STEEL, { spec: 0.34, heat: 0.24 });
  baseplateMb.addBox(0.0, 0.026, 0.0, 0.12, 0.024, 0.12, DARK_METAL, { spec: 0.38 });

  // Stage 5.4: 2-man mortar crew BOTH in low combat crouch / kneel beside baseplate & mortar tube (no standing post!)
  const mortarCrewPal = {
    ...pal,
    uniform: [0.162, 0.154, 0.148],
    helmet: [0.092, 0.098, 0.096]
  };
  const gloveCol = [0.064, 0.066, 0.066];
  const loaderMb = new MeshBuilder3D();
  loaderMb.addSoldier3D(0.0, 0.0, 0.0, 0.0, mortarCrewPal, { scale: 0.98, pose: 'crouch_low', weapon: 'none', skipArms: true });
  const loaderArmsMb = new MeshBuilder3D();
  loaderArmsMb.addEllipticalFrustum(0.14, 0.07, -0.036, 0.015, 0.015, 0.0, 0.0, -0.072, 0.020, 0.019, 0, 4, mortarCrewPal.uniform, { noCaps: true, spec: 0.04, heat: 0.72 });
  loaderArmsMb.addEllipticalFrustum(0.14, 0.07,  0.036, 0.015, 0.015, 0.0, 0.0,  0.072, 0.020, 0.019, 0, 4, mortarCrewPal.uniform, { noCaps: true, spec: 0.04, heat: 0.72 });
  loaderArmsMb.addBox(0.15, 0.074, -0.034, 0.024, 0.022, 0.022, gloveCol, { noTop: true, noBottom: true, spec: 0.06 });
  loaderArmsMb.addBox(0.15, 0.074,  0.034, 0.024, 0.022, 0.022, gloveCol, { noTop: true, noBottom: true, spec: 0.06 });

  const handShellMb = new MeshBuilder3D();
  const handShellProf = [
    [-0.12, 0.013], [-0.07, 0.016], [-0.01, 0.032], [0.06, 0.030], [0.10, 0.014], [0.13, 0.005, [0.68, 0.56, 0.20]]
  ];
  handShellMb.addLathe(0.0, 0.0, 0.0, handShellProf, 'y', 7, [0.24, 0.28, 0.22], { spec: 0.36, heat: 0.45 });
  for (let f = 0; f < 4; f++) {
    const fa = (f / 4) * Math.PI * 2;
    handShellMb.addBox(Math.cos(fa) * 0.020, -0.10, Math.sin(fa) * 0.020, 0.024, 0.042, 0.006, DARK_METAL, { rotY: -fa });
  }

  // Kneeling gunner (наводчик) beside the sight/bipod, flush at y = 0.0
  hull.addSoldier3D(-0.24, 0.0, -0.28, 0.52, mortarCrewPal, { scale: 0.96, pose: 'kneel', weapon: 'none' });
  hull.addBox(-0.48, 0.14, -0.34, 0.032, 0.08, 0.16, pal.iff, { heat: 0.20 });

  // Turret node: grounded steel bipod legs planted strictly at y = 0.0 meeting the 65° tube cradle!
  const bipod = new MeshBuilder3D();
  // Tube elevated at 65° (1.1345 rad): at L=0.52 from [0, 0.03, 0] -> (x=0.22, y=0.50)
  bipod.addSmoothCapsule([0.34, 0.0,  0.19], [0.22, 0.50,  0.03], 0.015, 0.013, 5, DARK_METAL, { spec: 0.44 });
  bipod.addSmoothCapsule([0.34, 0.0, -0.19], [0.22, 0.50, -0.03], 0.015, 0.013, 5, DARK_METAL, { spec: 0.44 });
  // Bipod ground spades seated strictly at y = 0.0
  bipod.addBox(0.34, 0.012,  0.19, 0.06, 0.024, 0.06, GUN_STEEL, { spec: 0.38 });
  bipod.addBox(0.34, 0.012, -0.19, 0.06, 0.024, 0.06, GUN_STEEL, { spec: 0.38 });
  // Cross-brace, elevating screw & optical collimator sight
  bipod.addSmoothCapsule([0.31, 0.16, -0.14], [0.31, 0.16, 0.14], 0.009, 0.009, 4, GUN_STEEL, { spec: 0.44 });
  bipod.addBox(0.22, 0.50, 0.0, 0.085, 0.075, 0.16, GUN_STEEL, { spec: 0.44 });
  bipod.addBox(0.20, 0.54, -0.10, 0.055, 0.055, 0.055, DARK_METAL, { spec: 0.48 });

  // Barrel node: High-angle 82mm mortar tube elevated at ~65° (1.1345 rad) with muzzle collar & breech ball!
  const MORTAR_ELEV_RAD = 1.1345; // 65.0 degrees
  const tube = new MeshBuilder3D();
  tube.addCylinder(0.42, 0.0, 0, 0.048, 0.056, 0.92, 'x', 8, [0.18, 0.21, 0.19], { spec: 0.44, heat: 0.84 });
  tube.addCylinder(0.88, 0.0, 0, 0.064, 0.060, 0.075, 'x', 8, DARK_METAL, { spec: 0.52, heat: 0.92 });
  tube.addCylinder(-0.04, 0.0, 0, 0.066, 0.054, 0.10, 'x', 8, GUN_STEEL, { heat: 0.72 });

  // Sector 0: Forward semicircle concrete FBS block revetment seated strictly flush at y = 0.0 (0 floating, 0 street sandbags!)
  const revetment = new MeshBuilder3D();
  revetment.addBeveledBox(0.36, 0.10, -0.46, 0.18, 0.20, 0.42, CONCRETE, 0.015, { rotY: 0.58, sideBotCol: CONCRETE_DARK, spec: 0.12 });
  revetment.addBeveledBox(0.56, 0.10, -0.18, 0.18, 0.20, 0.36, CONCRETE, 0.015, { rotY: 0.22, sideBotCol: CONCRETE_DARK, spec: 0.12 });
  revetment.addBeveledBox(0.56, 0.10,  0.18, 0.18, 0.20, 0.36, CONCRETE, 0.015, { rotY: -0.22, sideBotCol: CONCRETE_DARK, spec: 0.12 });
  revetment.addBeveledBox(0.36, 0.10,  0.46, 0.18, 0.20, 0.42, CONCRETE, 0.015, { rotY: -0.58, sideBotCol: CONCRETE_DARK, spec: 0.12 });

  // Sector 1: Aiming stakes seated strictly at y = 0.0
  const stakes = new MeshBuilder3D();
  for (const [sx, sz] of [[0.42, -0.56], [0.42, 0.56]]) {
    stakes.addCylinder(sx, 0.28, sz, 0.011, 0.011, 0.56, 'y', 5, [0.70, 0.22, 0.18]);
    stakes.addCylinder(sx, 0.38, sz, 0.013, 0.013, 0.13, 'y', 5, [0.78, 0.78, 0.76]);
  }

  // Sector 2: Wooden/olive mortar-ammo crate flush on ground (y = 0.0) + finned 82mm mortar rounds!
  const shells = new MeshBuilder3D();
  addAmmoCrate(shells, -0.36, 0.0, 0.42, 0.24, [0.27, 0.24, 0.15]);
  addAmmoCrate(shells, -0.46, 0.0, 0.10, -0.14, CRATE_GREEN);
  const mortarShellProf = [
    [-0.10, 0.013], [-0.06, 0.015], [-0.01, 0.030], [0.05, 0.028], [0.09, 0.013], [0.115, 0.004, [0.70, 0.58, 0.20]]
  ];
  for (let i = 0; i < 3; i++) {
    shells.addLathe(-0.34, 0.15, 0.02 + i * 0.075, mortarShellProf, 'y', 7, [0.26, 0.30, 0.24], { spec: 0.38 });
  }

  // Sector 3: Low rear concrete curb block flush at y = 0.0 (0 street sandbags!)
  const rearWall = new MeshBuilder3D();
  rearWall.addBeveledBox(-0.56, 0.075, 0.0, 0.15, 0.15, 0.58, CONCRETE_DARK, 0.014, { topCol: CONCRETE, spec: 0.12 });

  return new UnitRig3D('mor', [
    new RigNode3D('hull', hull),
    new RigNode3D('mortar_baseplate', baseplateMb, { parent: 'hull', pivot: [0.02, 0.022, 0], animRole: 'mortar_baseplate' }),
    new RigNode3D('mortar_loader', loaderMb, { parent: 'hull', pivot: [-0.14, 0.0, 0.26], baseRot: [0, -0.52, 0], animRole: 'mortar_loader' }),
    new RigNode3D('mortar_arms', loaderArmsMb, { parent: 'mortar_loader', pivot: [0.03, 0.30, 0.0], animRole: 'mortar_arms' }),
    new RigNode3D('mortar_bomb_hand', handShellMb, { parent: 'mortar_loader', pivot: [0.16, 0.37, 0.0], baseRot: [0, 0, -0.45], animRole: 'mortar_bomb_hand' }),
    new RigNode3D('mortar_bipod', bipod, { parent: 'hull', pivot: [0.02, 0.0, 0], animRole: 'turret' }),
    new RigNode3D('mortar_tube', tube, { parent: 'mortar_bipod', pivot: [0, 0.04, 0], baseRot: [0, 0, MORTAR_ELEV_RAD], animRole: 'barrel' }),
    new RigNode3D('front_revetment', revetment, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('aiming_stakes', stakes, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('mortar_shells', shells, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('rear_revetment', rearWall, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.56, 0.16, 0.0], [0.42, 0.28, -0.54], [-0.38, 0.14, 0.28], [-0.56, 0.10, 0.0]],
    boundsRadius: 0.92,
    camDist: 3.5,
    camHeight: 1.6,
    mortarMeshReady: true,
    mortarTubeAngleDeg: 65.0,
    mortarCrewCrouching: true
  });
}

// ── 7. Command HQ Bunker (`hq_bunker`) ────────────────────────────────────

function buildHqBunkerRig(pal) {
  const hull = new MeshBuilder3D();
  // Massive earth-bermed bunker foundation
  hull.addBox(0, 0.20, 0, 1.56, 0.40, 1.46, EARTH_DARK, { taperTopX: 0.88, taperTopZ: 0.88, spec: 0.06, heat: 0.14 });
  // Reinforced concrete central command core
  hull.addBeveledBox(0, 0.48, 0, 1.24, 0.56, 1.14, CONCRETE, 0.05, { spec: 0.14, heat: 0.28 });
  // Heavy overlapping pine-log blast-proofing layer across roof
  for (let i = -0.46; i <= 0.46; i += 0.115) {
    hull.addCylinder(0, 0.80, i, 0.054, 0.054, 1.28, 'x', 7, LOG_WOOD, { spec: 0.08, heat: 0.14 });
  }
  // Armored blast door + glowing tactical ops-room observation slit!
  hull.addBox(0.63, 0.38, 0.0, 0.06, 0.40, 0.30, DARK_METAL, { spec: 0.48, heat: 0.35 });
  hull.addBox(0.63, 0.62, -0.34, 0.05, 0.10, 0.26, [0.96, 0.74, 0.24], { spec: 0.8, heat: 0.82 });
  hull.addBox(0.63, 0.62,  0.34, 0.05, 0.10, 0.26, [0.96, 0.74, 0.24], { spec: 0.8, heat: 0.82 });
  // Faction HQ banner panels on sides
  hull.addBox(0.0, 0.56,  0.59, 0.52, 0.16, 0.03, pal.iff, { heat: 0.32 });
  hull.addBox(0.0, 0.56, -0.59, 0.52, 0.16, 0.03, pal.iff, { heat: 0.32 });

  // Two HQ sentries guarding the entrance
  hull.addSoldier3D(0.76, 0.02, -0.34, -0.15, pal, { scale: 0.94, pose: 'stand', weapon: 'rifle' });
  hull.addSoldier3D(0.76, 0.02,  0.34,  0.15, pal, { scale: 0.94, pose: 'stand', weapon: 'rifle' });

  // Animated waving Faction Command Flag on HQ roof (`animRole: 'flag'`)!
  const flag = new MeshBuilder3D();
  flag.addCylinder(0, 0.44, 0, 0.018, 0.022, 0.90, 'y', 6, [0.70, 0.72, 0.75], { spec: 0.65 });
  flag.addBox(0.22, 0.74, 0, 0.44, 0.24, 0.024, pal.iff, { spec: 0.2, heat: 0.35 });
  flag.addBox(0.22, 0.74, 0, 0.14, 0.10, 0.030, [0.96, 0.86, 0.32], { spec: 0.4 });

  // Sector 0: Double-tier roof & front sandbag blast parapets
  const parapets = new MeshBuilder3D();
  parapets.addSandbagRow(0.54, 0.83, -0.50, 0.54, 0.50, 5, 2, SANDBAG, 0.062);
  parapets.addSandbagRow(-0.54, 0.83, -0.50, -0.54, 0.50, 5, 2, SANDBAG, 0.062);

  // Sector 1: Tactical Communications Mast + Tilted White SATCOM Dish!
  const satcom = new MeshBuilder3D();
  satcom.addCylinder(-0.36, 1.28, -0.36, 0.020, 0.028, 0.92, 'y', 6, [0.62, 0.65, 0.68], { spec: 0.55 });
  satcom.addBox(-0.36, 1.56, -0.36, 0.34, 0.025, 0.025, [0.72, 0.74, 0.76]);
  satcom.addBox(-0.36, 1.40, -0.36, 0.025, 0.025, 0.34, [0.72, 0.74, 0.76]);
  // Parabolic satcom dish (realistic matte military grey so it never over-blooms)
  satcom.addCylinder(0.28, 0.96, -0.34, 0.03, 0.04, 0.24, 'y', 6, DARK_METAL);
  satcom.addCylinder(0.32, 1.12, -0.34, 0.21, 0.05, 0.10, 'x', 12, [0.64, 0.68, 0.72], { rotZ: 0.52, spec: 0.26, heat: 0.38 });

  // Sector 2: Heavy armored Hesco blast wall shield on left flank
  const hescoWall = new MeshBuilder3D();
  addHescoGabion(hescoWall, -0.30, 0.02, 0.74, 0.44, 0.42, 0.26);
  addHescoGabion(hescoWall,  0.22, 0.02, 0.74, 0.44, 0.42, 0.26);

  // Sector 3: Hot Rear Field Diesel Generator (bright FLIR signature!) + cable spools
  const gen = new MeshBuilder3D();
  gen.addBeveledBox(-0.76, 0.22, 0.0, 0.34, 0.36, 0.48, [0.24, 0.32, 0.22], 0.02, { spec: 0.32, heat: 0.96 });
  gen.addBox(-0.94, 0.24, 0.0, 0.03, 0.22, 0.34, DARK_METAL, { heat: 1.0 });
  gen.addCylinder(-0.76, 0.48, -0.14, 0.026, 0.028, 0.22, 'y', 6, GUN_STEEL, { heat: 0.98 });

  return new UnitRig3D('hq_bunker', [
    new RigNode3D('hull', hull),
    new RigNode3D('hq_flag', flag, { parent: 'hull', pivot: [0.06, 0.84, 0.24], animRole: 'flag' }),
    new RigNode3D('roof_parapets', parapets, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('satcom_array', satcom, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('hesco_apron', hescoWall, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('diesel_gen', gen, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.54, 0.92, 0.0], [0.24, 1.16, -0.34], [0.0, 0.28, 0.74], [-0.76, 0.28, 0.0]],
    boundsRadius: 1.42,
    camDist: 4.5,
    camHeight: 2.0
  });
}

// ── 8. Stage 5.7 Node 2.1: Open U-Shaped Strongpoint / ОП Variant 1 (`for`) ──
// Open-top, open-rear U-shaped (П-образный) node of concrete FBS blocks + sandbags (360° readable on Q/E & Overview),
// rear open ammo crates, strictly 2 low-poly crewmen (gunner behind tripod MG + crouched 2nd loader),
// separate `op_crew_legs` sub-mesh for matte crimson X-ray strictly on hidden legs behind blocks/sandbags (minY = 0, 0 GC).

function addCrouchedCrewMemberParts(upperMb, legsMb, cx, cz, yaw, pal, opts = {}) {
  const s = opts.scale ?? 0.96;
  const c = Math.cos(yaw);
  const sn = Math.sin(yaw);
  const toL = (lx, ly, lz) => [cx + lx * c + lz * sn, ly, cz - lx * sn + lz * c];

  const uni = pal.uniform || [0.22, 0.22, 0.17];
  const uniDark = shadeCol(uni, 0.80);
  const vest = shadeCol(uni, 0.72);
  const helm = pal.helmet || [0.15, 0.16, 0.13];
  const boot = [0.055, 0.058, 0.062];
  const skin = [0.58, 0.47, 0.39];

  // Legs (planted strictly flush at y = 0.0 -> minY = 0.000, drawn in separate `*_crew_legs` node for hidden-leg X-ray!)
  const legOffZ = 0.062 * s;
  const kneeY = 0.158 * s;
  const hipY = 0.262 * s;
  for (const side of [-1, 1]) {
    const lz = side * legOffZ;
    const isRearKnee = side === 1;
    const footX = isRearKnee ? -0.10 * s : 0.06 * s;
    const kneeX = isRearKnee ? 0.01 * s : 0.11 * s;
    // Combat boot grounded strictly at y = 0.0
    const [bx, by, bz] = toL(footX, 0.028 * s, lz);
    legsMb.addBox(bx, by, bz, 0.104 * s, 0.056 * s, 0.048 * s, boot, { rotY: yaw, spec: 0.06 });
    // Shin + knee pad
    const pAnk = toL(footX, 0.052 * s, lz);
    const pKnee = toL(kneeX, kneeY, lz);
    legsMb.addSmoothCapsule(pAnk, pKnee, 0.030 * s, 0.034 * s, 5, uniDark, { spec: 0.04, heat: 0.62 });
    // Thigh up to pelvis/hip
    const pHip = toL(-0.02 * s, hipY, lz * 0.80);
    legsMb.addSmoothCapsule(pKnee, pHip, 0.035 * s, 0.039 * s, 5, uni, { spec: 0.04, heat: 0.68 });
  }
  // Pelvis / belt bridging legs
  const [px, py, pz] = toL(-0.02 * s, hipY, 0);
  legsMb.addBox(px, py, pz, 0.094 * s, 0.066 * s, 0.146 * s, uniDark, { rotY: yaw, spec: 0.04, heat: 0.68 });

  // Upper body (athletic V-taper torso + flush plate carrier + ~1:7.5 helmet + lean arms) in exposed upper node
  const torsoY = 0.396 * s;
  const [tx, ty, tz] = toL(0.02 * s, torsoY, 0);
  upperMb.addBeveledBox(tx, ty, tz, 0.118 * s, 0.228 * s, 0.174 * s, vest, 0.016 * s, {
    rotY: yaw,
    rotZ: -0.18,
    taperBotZ: 0.72,
    topCol: shadeCol(vest, 1.08),
    sideCol: vest,
    spec: 0.05,
    heat: 0.78
  });
  // Flush rear assault pouch
  const [pkX, pkY, pkZ] = toL(-0.058 * s, torsoY + 0.01 * s, 0);
  upperMb.addBox(pkX, pkY, pkZ, 0.044 * s, 0.125 * s, 0.108 * s, uniDark, { rotY: yaw, rotZ: -0.16, spec: 0.05 });

  // Smooth 12-segment rounded ~1:7.5 head + low-profile tactical helmet + dark visor/goggles
  const [hx, hy, hz] = toL(0.052 * s, 0.498 * s, 0);
  upperMb.addSmoothSoldierHead3D(hx, hy, hz, yaw, s * 1.15, {
    balaclava: [0.082, 0.086, 0.090],
    helmet: helm,
    goggle: [0.052, 0.064, 0.076],
    headset: [0.088, 0.094, 0.096]
  }, { skipGoggles: Boolean(opts.fpvGoggles) });
  if (opts.fpvGoggles) {
    // Matte-dark FPV headset box + dual stub receiver antennas on helmet brow
    const [gx, gy, gz] = toL(0.106 * s, 0.542 * s, 0);
    upperMb.addBox(gx, gy, gz, 0.038 * s, 0.032 * s, 0.068 * s, [0.09, 0.10, 0.12], { rotY: yaw, spec: 0.26, heat: 0.46 });
    const [a1x, a1y, a1z] = toL(0.112 * s, 0.575 * s, -0.021 * s);
    const [a2x, a2y, a2z] = toL(0.112 * s, 0.575 * s,  0.021 * s);
    upperMb.addCylinder(a1x, a1y, a1z, 0.004, 0.004, 0.040, 'y', 4, [0.42, 0.44, 0.46]);
    upperMb.addCylinder(a2x, a2y, a2z, 0.004, 0.004, 0.040, 'y', 4, [0.42, 0.44, 0.46]);
  }

  // Lean arms reaching forward toward MG grips / RC controller / ammo box
  const reachX = opts.armReachX ?? 0.20;
  const reachY = opts.armReachY ?? 0.39;
  const handSpread = opts.handSpread ?? 0.052;
  for (const side of [-1, 1]) {
    const pSh = toL(0.03 * s, 0.474 * s, side * 0.094 * s);
    const pHd = toL(reachX * s, reachY * s, side * handSpread * s);
    upperMb.addSmoothCapsule(pSh, pHd, 0.023 * s, 0.018 * s, 5, uni, { spec: 0.04, heat: 0.72 });
  }
  if (opts.holdController) {
    const [rx, ry, rz] = toL((reachX + 0.03) * s, (reachY - 0.01) * s, 0);
    upperMb.addBeveledBox(rx, ry, rz, 0.075 * s, 0.034 * s, 0.115 * s, [0.12, 0.13, 0.15], 0.006, { rotY: yaw, rotZ: 0.28, spec: 0.22 });
  }
}

function buildFortificationRig(pal) {
  const hull = new MeshBuilder3D();
  const concMain = [0.38, 0.39, 0.38];
  const concDark = [0.27, 0.28, 0.28];
  const bagLight = [0.43, 0.39, 0.30];
  const bagShade = [0.36, 0.32, 0.25];
  const crewPal = {
    ...pal,
    uniform: [0.18, 0.19, 0.15],
    helmet: [0.11, 0.12, 0.10]
  };

  // 1. Open-top, open-rear U-shaped (П-образный) concrete FBS block breastwork (flush at y = 0.0, 0 floating!)
  //    Front wall (+X = 0.56), Left flank (-Z = -0.56), Right flank (+Z = +0.56); REAR (-X) completely OPEN!
  // Front concrete FBS blocks (two lower courses + gun embrasure gap in center)
  hull.addBeveledBox(0.56, 0.14, -0.34, 0.22, 0.28, 0.42, concMain, 0.016, { topCol: shadeCol(concMain, 1.06), sideBotCol: concDark, spec: 0.12 });
  hull.addBeveledBox(0.56, 0.14,  0.34, 0.22, 0.28, 0.42, concMain, 0.016, { topCol: shadeCol(concMain, 1.06), sideBotCol: concDark, spec: 0.12 });
  hull.addBeveledBox(0.56, 0.11,  0.00, 0.22, 0.22, 0.28, concDark, 0.014, { topCol: concMain, spec: 0.12 });
  // Left & Right flank concrete FBS blocks forming clean U-shape open toward rear (-X)
  hull.addBeveledBox(0.16, 0.14, -0.56, 0.62, 0.28, 0.22, concMain, 0.016, { topCol: shadeCol(concMain, 1.05), sideBotCol: concDark, spec: 0.12 });
  hull.addBeveledBox(0.16, 0.14,  0.56, 0.62, 0.28, 0.22, concMain, 0.016, { topCol: shadeCol(concMain, 1.05), sideBotCol: concDark, spec: 0.12 });
  hull.addBeveledBox(-0.28, 0.12, -0.56, 0.30, 0.24, 0.22, concDark, 0.015, { topCol: concMain, spec: 0.12 });
  hull.addBeveledBox(-0.28, 0.12,  0.56, 0.30, 0.24, 0.22, concDark, 0.015, { topCol: concMain, spec: 0.12 });

  // Stepped upper reinforced-concrete FBS parapet blocks seated flush on top of the U-shaped walls (leaving front MG firing notch & open rear, 0 sandbags!)
  hull.addBeveledBox(0.56, 0.33, -0.34, 0.18, 0.11, 0.38, shadeCol(concMain, 0.94), 0.014, { topCol: shadeCol(concMain, 1.04), spec: 0.12 });
  hull.addBeveledBox(0.56, 0.33,  0.34, 0.18, 0.11, 0.38, shadeCol(concMain, 0.94), 0.014, { topCol: shadeCol(concMain, 1.04), spec: 0.12 });
  hull.addBeveledBox(0.10, 0.33, -0.56, 0.64, 0.11, 0.18, shadeCol(concMain, 0.92), 0.014, { topCol: concMain, spec: 0.12 });
  hull.addBeveledBox(0.10, 0.33,  0.56, 0.64, 0.11, 0.18, shadeCol(concMain, 0.92), 0.014, { topCol: concMain, spec: 0.12 });

  // Low exterior front concrete curb slab flush at y = 0.0
  hull.addBeveledBox(0.68, 0.055, 0.0, 0.12, 0.11, 0.78, concDark, 0.012, { topCol: concMain, spec: 0.12 });

  // 2. Grounded Tripod Mount for heavy MG inside center-front of U-node (strictly y = 0.0!)
  hull.addSmoothCapsule([0.38, 0.0,  0.00], [0.22, 0.42,  0.00], 0.014, 0.012, 5, DARK_METAL, { spec: 0.42 });
  hull.addSmoothCapsule([0.08, 0.0, -0.18], [0.22, 0.42,  0.00], 0.014, 0.012, 5, DARK_METAL, { spec: 0.42 });
  hull.addSmoothCapsule([0.08, 0.0,  0.18], [0.22, 0.42,  0.00], 0.014, 0.012, 5, DARK_METAL, { spec: 0.42 });
  hull.addCylinder(0.22, 0.42, 0.0, 0.032, 0.038, 0.07, 'y', 7, GUN_STEEL, { spec: 0.48 });

  // 3. Heavy Machine Gun (PKM / Kord) on tripod pivot (`barrel` animRole for subtle firing recoil!)
  const mg = new MeshBuilder3D();
  mg.addBox(0.04, 0.02, 0.0, 0.28, 0.075, 0.068, DARK_METAL, { spec: 0.44, heat: 0.62 });
  mg.addCylinder(0.36, 0.03, 0.0, 0.016, 0.020, 0.56, 'x', 7, GUN_STEEL, { spec: 0.58, heat: 0.86 });
  mg.addCylinder(0.64, 0.03, 0.0, 0.026, 0.019, 0.06, 'x', 7, DARK_METAL, { spec: 0.52, heat: 0.90 });
  // Side ammo belt box attached to MG receiver + spade grips at rear
  mg.addBox(0.06, -0.02, 0.085, 0.11, 0.095, 0.075, CRATE_GREEN, { spec: 0.16 });
  mg.addBox(-0.12, 0.01, -0.035, 0.055, 0.068, 0.016, DARK_METAL, { spec: 0.38 });
  mg.addBox(-0.12, 0.01,  0.035, 0.055, 0.068, 0.016, DARK_METAL, { spec: 0.38 });

  // 4. Strictly 2 low-poly crewmen inside the open U-node:
  //    - Crewman 1: Machine gunner crouched behind tripod MG grips at [-0.08, 0, 0.02]
  //    - Crewman 2: Crouched assistant/loader at [-0.14, 0, -0.26] feeding ammo belt
  //    Legs are separated into `op_crew_legs` so post-5c gl.GREATER crimson X-ray reveals ONLY hidden legs behind blocks!
  const crewUpper = new MeshBuilder3D();
  const crewLegs = new MeshBuilder3D();
  addCrouchedCrewMemberParts(crewUpper, crewLegs, -0.08, 0.03, 0.0, crewPal, {
    scale: 0.98,
    armReachX: 0.18,
    armReachY: 0.43,
    handSpread: 0.048
  });
  addCrouchedCrewMemberParts(crewUpper, crewLegs, -0.14, -0.27, 0.36, crewPal, {
    scale: 0.95,
    armReachX: 0.16,
    armReachY: 0.34,
    handSpread: 0.065
  });

  // 5. Rear open-part stacked ammo crates (`ящики БК`) flush at y = 0.0 (fully visible from open rear & 360°!)
  const rearCrates = new MeshBuilder3D();
  addAmmoCrate(rearCrates, -0.46, 0.0, -0.22, 0.14, CRATE_GREEN);
  addAmmoCrate(rearCrates, -0.46, 0.15, -0.20, -0.08, [0.26, 0.25, 0.16]);
  addAmmoCrate(rearCrates, -0.44, 0.0,  0.22, -0.22, CRATE_GREEN);
  addAmmoCrate(rearCrates, -0.26, 0.0,  0.32, 0.35, [0.24, 0.26, 0.17]);

  return new UnitRig3D('for', [
    new RigNode3D('hull', hull),
    new RigNode3D('op_crew_upper', crewUpper, { parent: 'hull' }),
    new RigNode3D('op_crew_legs', crewLegs, { parent: 'hull', xrayEnemyLegs: true }),
    new RigNode3D('op_tripod_mg', mg, { parent: 'hull', pivot: [0.22, 0.44, 0], animRole: 'barrel' }),
    new RigNode3D('rear_ammo_crates', rearCrates, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.56, 0.24, 0.0], [0.16, 0.24, -0.56], [0.16, 0.24, 0.56], [-0.46, 0.12, 0.0]],
    boundsRadius: 0.92,
    camDist: 3.4,
    camHeight: 1.55,
    opVariant1Active: true,
    opCrewCount: 2,
    opOpenTopAndRear: true,
    opHasAmmoCratesRear: true,
    opHasTripodMg: true
  });
}

export function registerInfantryFortMeshes3D() {
  registerUnitRigBuilder('inf', buildInfantryRig);
  registerUnitRigBuilder('ass', buildAssaultRig);
  registerUnitRigBuilder('par', buildParatrooperRig);
  registerUnitRigBuilder('eng', buildEngineerRig);
  registerUnitRigBuilder('atg', buildAtgmRig);
  registerUnitRigBuilder('mor', buildMortarRig);
  registerUnitRigBuilder('hq_bunker', buildHqBunkerRig);
  registerUnitRigBuilder('for', buildFortificationRig);
}
