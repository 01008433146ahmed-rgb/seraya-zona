// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Phase 9 Interactive "Battleships" Subsystem Paper-Doll
// Displays all 7 physical vehicle/strongpoint subsystems mapped directly
// to `src/core/` unit stats + `aDamageMask` 10-bit shader attribute:
//   1. hull_front   (Лобовая/бортовая броня корпуса -> hull bits)
//   2. turret_drive (Башня и привод наведения      -> turret bits)
//   3. gun_breech   (Казённик / орудие             -> turret/firepower)
//   4. engine_mto   (Двигатель и трансмиссия МТО   -> engine bits)
//   5. optics_comms (Оптика и связь                -> optics bits)
//   6. track_left   (Левая гусеница / колёса       -> tracks bits)
//   7. track_right  (Правая гусеница / колёса      -> tracks bits)
// Includes real-time numerical combat debuffs & Sandbox Test-Fire mode
// verifying `src/core/ -> aDamageMask -> QuarksVfx -> TacticalAudio -> UI`.
// ═══════════════════════════════════════════════════════════════════════

import { UNIT_TYPES } from '../core/config.js?v=7e041e77d854';
import { encodeDamageMask } from './three25dRenderer.js?v=7e041e77d854';

export const PAPERDOLL_NODES = Object.freeze([
  { id: 'hull_front',   label: 'Корпус (ВЛД/Борт)',     bitField: 'hull',   svgRect: [78, 56, 84, 52],  debuffLabel: 'Стойкость брони' },
  { id: 'turret_drive', label: 'Башня и привод',        bitField: 'turret', svgRect: [94, 70, 52, 42],  debuffLabel: 'Поворот башни' },
  { id: 'gun_breech',   label: 'Казённик / Орудие',     bitField: 'turret', svgRect: [112, 18, 16, 54], debuffLabel: 'Разброс орудия' },
  { id: 'engine_mto',   label: 'Двигатель / МТО',       bitField: 'engine', svgRect: [82, 128, 76, 46], debuffLabel: 'Тяга / ОД' },
  { id: 'optics_comms', label: 'Оптика и связь',        bitField: 'optics', svgRect: [104, 82, 32, 18], debuffLabel: 'Дальность обзора' },
  { id: 'track_left',   label: 'Левая гусеница',        bitField: 'tracks', svgRect: [44, 48, 28, 134], debuffLabel: 'Подвижность (Л)' },
  { id: 'track_right',  label: 'Правая гусеница',       bitField: 'tracks', svgRect: [168, 48, 28, 134], debuffLabel: 'Подвижность (П)' }
]);

export function computeSubsystemDebuffs(nodeStates) {
  const hull = nodeStates.hull_front || 0;
  const turret = nodeStates.turret_drive || 0;
  const breech = nodeStates.gun_breech || 0;
  const engine = nodeStates.engine_mto || 0;
  const optics = nodeStates.optics_comms || 0;
  const tracks = Math.max(nodeStates.track_left || 0, nodeStates.track_right || 0);

  const apPenalty = (engine >= 2 ? 2 : engine >= 1 ? 1 : 0) + (tracks >= 2 ? 2 : tracks >= 1 ? 1 : 0);
  const immobilized = (nodeStates.track_left >= 2 && nodeStates.track_right >= 2) || engine >= 2;
  const visionPenaltyPct = optics >= 2 ? -55 : optics >= 1 ? -28 : 0;
  const dispersionPenaltyPct = breech >= 2 ? 65 : breech >= 1 ? 28 : 0;
  const turretLocked = turret >= 2;
  const armorPenaltyPct = hull >= 2 ? -45 : hull >= 1 ? -20 : 0;

  return {
    apPenalty,
    immobilized,
    visionPenaltyPct,
    dispersionPenaltyPct,
    turretLocked,
    armorPenaltyPct
  };
}

export function nodeStatesToDamageMask(nodeStates) {
  return encodeDamageMask({
    hull: nodeStates.hull_front || 0,
    turret: Math.max(nodeStates.turret_drive || 0, nodeStates.gun_breech || 0),
    engine: nodeStates.engine_mto || 0,
    optics: nodeStates.optics_comms || 0,
    tracks: Math.max(nodeStates.track_left || 0, nodeStates.track_right || 0)
  });
}

function stateBadge(level) {
  if (level >= 2) return { text: 'ВЫБИТ', fill: '#991b1b', stroke: '#ff3b5c', cls: 'node-ko' };
  if (level === 1) return { text: 'ПОВРЕЖДЁН', fill: '#78350f', stroke: '#f59e0b', cls: 'node-dmg' };
  return { text: 'ЦЕЛ', fill: '#122922', stroke: '#34d399', cls: 'node-ok' };
}

export class BattleshipsDamageWidget {
  constructor(container, { onTestFireNode = null, onResetNodes = null } = {}) {
    this.container = container;
    this.onTestFireNode = onTestFireNode;
    this.onResetNodes = onResetNodes;
    this.sandboxMode = true;
    this.unit = null;
    this.nodeStates = {
      hull_front: 0,
      turret_drive: 0,
      gun_breech: 0,
      engine_mto: 0,
      optics_comms: 0,
      track_left: 0,
      track_right: 0
    };
  }

  setUnit(unit, nodeStates = null) {
    this.unit = unit;
    if (nodeStates) {
      this.nodeStates = { ...this.nodeStates, ...nodeStates };
    }
    this.render();
  }

  hitNode(nodeId) {
    if (!(nodeId in this.nodeStates)) return null;
    const prev = this.nodeStates[nodeId];
    const next = Math.min(2, prev + 1);
    this.nodeStates[nodeId] = next;
    const mask = nodeStatesToDamageMask(this.nodeStates);
    const debuffs = computeSubsystemDebuffs(this.nodeStates);
    this.render();
    if (this.onTestFireNode) {
      this.onTestFireNode({ unit: this.unit, nodeId, prev, next, mask, debuffs, nodeStates: { ...this.nodeStates } });
    }
    return { nodeId, next, mask, debuffs };
  }

  resetAll() {
    for (const k of Object.keys(this.nodeStates)) this.nodeStates[k] = 0;
    const mask = nodeStatesToDamageMask(this.nodeStates);
    this.render();
    if (this.onResetNodes) {
      this.onResetNodes({ unit: this.unit, mask, nodeStates: { ...this.nodeStates } });
    }
  }

  render() {
    const def = this.unit ? UNIT_TYPES[this.unit.typeId] : null;
    const mask = nodeStatesToDamageMask(this.nodeStates);
    const debuffs = computeSubsystemDebuffs(this.nodeStates);
    const hpText = this.unit ? `${Math.max(0, Math.round(this.unit.hp))} / ${this.unit.maxHp}` : '—';

    const svgNodes = PAPERDOLL_NODES.map((n) => {
      const st = this.nodeStates[n.id] || 0;
      const b = stateBadge(st);
      const [x, y, w, h] = n.svgRect;
      return `
        <g class="pd-svg-node" data-node-id="${n.id}" style="cursor:pointer">
          <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4"
                fill="${b.fill}" stroke="${b.stroke}" stroke-width="2.2" />
          <text x="${x + w / 2}" y="${y + h / 2 + 3}" text-anchor="middle"
                fill="#e2e8f0" font-size="9" font-family="Consolas, monospace" font-weight="bold">
            ${n.id.replace('_', ' ').toUpperCase().slice(0, 8)}
          </text>
        </g>
      `;
    }).join('');

    const rowsHtml = PAPERDOLL_NODES.map((n) => {
      const st = this.nodeStates[n.id] || 0;
      const b = stateBadge(st);
      return `
        <div class="pd-row ${b.cls}" data-node-id="${n.id}">
          <span class="pd-name">${n.label}</span>
          <span class="pd-badge" style="border-color:${b.stroke};color:${b.stroke}">${b.text}</span>
          <button type="button" class="pd-fire-btn" data-fire-node="${n.id}">Обстрел</button>
        </div>
      `;
    }).join('');

    this.container.innerHTML = `
      <div class="pd-panel">
        <div class="pd-header">
          <div>
            <strong>КУКЛА «МОРСКОЙ БОЙ»</strong>
            <span class="pd-sub">${def ? def.id.toUpperCase() : 'UNIT'} · HP: ${hpText} · aDamageMask=0x${mask.toString(16).padStart(3, '0')} (${mask})</span>
          </div>
          <button type="button" class="pd-reset-btn" data-pd-reset="1">Сброс узлов</button>
        </div>
        <div class="pd-body">
          <svg viewBox="0 0 240 200" width="210" height="175" class="pd-svg" aria-label="Battleships Damage Diagram">
            <rect x="6" y="6" width="228" height="188" rx="8" fill="#070d14" stroke="#1e3a52" stroke-width="1.2"/>
            ${svgNodes}
          </svg>
          <div class="pd-list">${rowsHtml}</div>
        </div>
        <div class="pd-debuffs">
          <span>Тяга/ОД: <b>${debuffs.immobilized ? 'ОБЕЗДВИЖЕН' : `-${debuffs.apPenalty} ОД`}</b></span>
          <span>Обзор: <b>${debuffs.visionPenaltyPct}%</b></span>
          <span>Разброс: <b>+${debuffs.dispersionPenaltyPct}%</b></span>
          <span>Башня: <b>${debuffs.turretLocked ? 'ЗАКЛИНИЛА' : 'ШТАТНО'}</b></span>
          <span>Броня: <b>${debuffs.armorPenaltyPct}%</b></span>
        </div>
      </div>
    `;

    this.container.querySelectorAll('[data-fire-node]').forEach((btn) => {
      btn.addEventListener('click', () => this.hitNode(btn.getAttribute('data-fire-node')));
    });
    this.container.querySelectorAll('.pd-svg-node').forEach((g) => {
      g.addEventListener('click', () => this.hitNode(g.getAttribute('data-node-id')));
    });
    const rst = this.container.querySelector('[data-pd-reset]');
    if (rst) rst.addEventListener('click', () => this.resetAll());
  }
}
