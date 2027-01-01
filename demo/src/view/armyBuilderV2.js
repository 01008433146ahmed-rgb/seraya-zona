// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Phase 9 Release-Grade Army Builder UX
// Features:
//   - Supply points cap (30) + Command weight cap (120)
//   - 4 tactical echelons: Recon/Vanguard, Strike Core, Fire Support/AD, Rear Reserve
//   - Unit comparison cards directly driven by pure src/core/config.js UNIT_LIST
//   - Drag-and-Drop roster assembly + hotkeys (1-9, Shift+Click x2, Ctrl+Z / Ctrl+Y undo/redo)
//   - 4 deterministic isometric deployment formations (wedge, line, echelon, perimeter)
//   - Compact 1-line Army Export / Import (Base64URL + schema version + CRC32 checksum)
// ═══════════════════════════════════════════════════════════════════════

import { UNIT_TYPES, UNIT_LIST } from '../core/config.js?v=6fe11027e5cb';
import { crc32String, bytesToBase64Url, base64UrlToBytes } from '../platform/vkplayBridge.js?v=6fe11027e5cb';

export const ECHELONS = Object.freeze([
  { id: 'recon', label: 'Разведка / Авангард', color: '#38bdf8', categories: ['recon', 'drone', 'infantry'] },
  { id: 'strike', label: 'Ударное ядро', color: '#f97316', categories: ['armor', 'mech', 'assault'] },
  { id: 'support', label: 'Огневая поддержка / ПВО', color: '#facc15', categories: ['artillery', 'air_defense', 'ew', 'air'] },
  { id: 'reserve', label: 'Тыловой резерв', color: '#34d399', categories: ['logistics', 'engineer', 'support', 'naval'] }
]);

export function classifyUnitEchelon(def) {
  const cat = String(def.category || '').toLowerCase();
  if (['uav', 'fpv', 'fpv_fiber', 'rer_station', 'inf', 'par'].includes(def.id)) return 'recon';
  if (['tnk', 'apc', 'ass', 'atg', 'tec'].includes(def.id)) return 'strike';
  if (['mor', 'mrl', 'ad', 'ew', 'hel', 'bmb', 'aid', 'bal', 'crm', 'sbm'].includes(def.id)) return 'support';
  if (['supply_truck', 'eng', 'usv', 'sat'].includes(def.id)) return 'reserve';
  for (const e of ECHELONS) {
    if (e.categories.includes(cat)) return e.id;
  }
  return 'strike';
}

export function unitCommandWeight(def) {
  return Math.max(4, Math.round((def.cost || 2) * 3.5 + (def.armor ? 6 : 0)));
}

/**
 * Compute deterministic isometric deployment coordinates for the selected formation preset.
 */
export function computeFormationPositions(rosterUnits, formationId = 'wedge', gridW = 16, gridH = 12) {
  const cx = 4;
  const cy = Math.floor(gridH * 0.5);
  const out = [];
  const used = new Set();

  const claim = (x, y) => {
    let gx = Math.max(1, Math.min(gridW - 2, Math.round(x)));
    let gy = Math.max(1, Math.min(gridH - 2, Math.round(y)));
    let k = `${gx},${gy}`;
    let step = 0;
    while (used.has(k) && step < 40) {
      step++;
      gx = Math.max(1, Math.min(gridW - 2, gx + ((step % 2 === 0 ? 1 : -1) * Math.ceil(step / 2))));
      k = `${gx},${gy}`;
    }
    used.add(k);
    return { x: gx, y: gy };
  };

  rosterUnits.forEach((entry, idx) => {
    let pt;
    if (formationId === 'line') {
      const col = Math.floor(idx / 6);
      const row = (idx % 6) - 2.5;
      pt = claim(cx - col * 2 + 1, cy + row * 1.4);
    } else if (formationId === 'echelon') {
      const tier = idx % 5;
      const depth = Math.floor(idx / 5);
      pt = claim(cx + 2 - tier - depth, cy - 3 + tier * 1.6);
    } else if (formationId === 'perimeter') {
      const angle = (idx / Math.max(1, rosterUnits.length)) * Math.PI * 2;
      const rad = idx < 6 ? 2.1 : 3.6;
      pt = claim(cx + Math.cos(angle) * rad, cy + Math.sin(angle) * rad);
    } else {
      // 'wedge' (Клин): strike tip forward, flanks trailing symmetrically
      const rank = Math.floor((idx + 1) / 2);
      const side = idx === 0 ? 0 : (idx % 2 === 1 ? -1 : 1);
      pt = claim(cx + 3 - rank, cy + side * rank);
    }
    out.push({ ...entry, x: pt.x, y: pt.y });
  });
  return out;
}

const ARMY_CODE_SCHEMA = 1;

/**
 * Encode army roster + formation into compact 1-line Base64URL string with schema version & CRC32.
 */
export function exportArmyCode({ formation = 'wedge', units = [] }) {
  const payload = {
    v: ARMY_CODE_SCHEMA,
    f: formation,
    u: units.map((u) => [u.typeId, u.echelon])
  };
  const bodyJson = JSON.stringify(payload);
  const checksum = crc32String(bodyJson);
  const b64 = bytesToBase64Url(new TextEncoder().encode(bodyJson));
  return `GZ1.${b64}.${checksum}`;
}

/**
 * Decode and strictly verify a compact Army Code (validates prefix, CRC32, schema version & unit IDs).
 */
export function importArmyCode(code) {
  const clean = String(code || '').trim();
  const parts = clean.split('.');
  if (parts.length !== 3 || parts[0] !== 'GZ1') {
    return { ok: false, error: 'Неверный формат кода армии (ожидается GZ1.<payload>.<crc32>)' };
  }
  try {
    const rawJson = new TextDecoder().decode(base64UrlToBytes(parts[1]));
    const actualCrc = crc32String(rawJson);
    if (actualCrc !== parts[2]) {
      return { ok: false, error: `Ошибка контрольной суммы CRC32 (${actualCrc} != ${parts[2]})` };
    }
    const parsed = JSON.parse(rawJson);
    if (parsed.v !== ARMY_CODE_SCHEMA || !Array.isArray(parsed.u)) {
      return { ok: false, error: 'Неподдерживаемая версия схемы состава армии' };
    }
    const units = [];
    for (const item of parsed.u) {
      const [typeId, echelon] = Array.isArray(item) ? item : [item, null];
      const def = UNIT_TYPES[typeId];
      if (!def) return { ok: false, error: `Неизвестный тип юнита: ${typeId}` };
      units.push({ typeId, echelon: echelon || classifyUnitEchelon(def) });
    }
    return { ok: true, formation: parsed.f || 'wedge', units };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Ошибка декодирования Base64URL' };
  }
}

export class ArmyBuilderV2 {
  constructor(container, { maxSupply = 30, maxWeight = 120, onChange = null, onAudio = null } = {}) {
    this.container = container;
    this.maxSupply = maxSupply;
    this.maxWeight = maxWeight;
    this.onChange = onChange;
    this.onAudio = onAudio;

    this.catalog = UNIT_LIST.filter((u) => !u.staticObj && u.cost > 0);
    this.roster = []; // Array<{ uid, typeId, echelon }>
    this.formation = 'wedge';
    this.compareIds = [this.catalog[0]?.id || 'tnk', this.catalog[1]?.id || 'fpv'];
    this._nextUid = 1;
    this._undoStack = [];
    this._redoStack = [];
    this._statusMsg = 'Готово к комплектованию · Клавиши 1–9 (добавить), Shift+Click (×2), Ctrl+Z/Y (история)';

    this._keyHandler = (e) => this._onKeyDown(e);
    window.addEventListener('keydown', this._keyHandler);

    // Pre-seed a balanced starter battlegroup
    this.addUnit('tnk', 'strike', false);
    this.addUnit('apc', 'strike', false);
    this.addUnit('inf', 'recon', false);
    this.addUnit('fpv_fiber', 'recon', false);
    this.addUnit('mor', 'support', false);
    this.addUnit('supply_truck', 'reserve', false);
    this._undoStack = [];
    this.render();
  }

  _snapshot() {
    return JSON.stringify({
      formation: this.formation,
      roster: this.roster.map((r) => ({ uid: r.uid, typeId: r.typeId, echelon: r.echelon }))
    });
  }

  _pushUndo() {
    this._undoStack.push(this._snapshot());
    if (this._undoStack.length > 60) this._undoStack.shift();
    this._redoStack.length = 0;
  }

  _restoreSnapshot(snap) {
    const parsed = JSON.parse(snap);
    this.formation = parsed.formation;
    this.roster = parsed.roster;
    this._emitChange();
    this.render();
  }

  undo() {
    if (!this._undoStack.length) return false;
    this._redoStack.push(this._snapshot());
    this._restoreSnapshot(this._undoStack.pop());
    this._statusMsg = `Откат правки (Ctrl+Z) · В истории: ${this._undoStack.length}`;
    this.onAudio?.('tap');
    this.render();
    return true;
  }

  redo() {
    if (!this._redoStack.length) return false;
    this._undoStack.push(this._snapshot());
    this._restoreSnapshot(this._redoStack.pop());
    this._statusMsg = `Повтор правки (Ctrl+Y) · В повторе: ${this._redoStack.length}`;
    this.onAudio?.('tap');
    this.render();
    return true;
  }

  getTotals() {
    let supply = 0;
    let weight = 0;
    for (const r of this.roster) {
      const def = UNIT_TYPES[r.typeId];
      if (!def) continue;
      supply += def.cost || 0;
      weight += unitCommandWeight(def);
    }
    return { supply, weight, count: this.roster.length };
  }

  addUnit(typeId, targetEchelon = null, recordUndo = true) {
    const def = UNIT_TYPES[typeId];
    if (!def) return false;
    const totals = this.getTotals();
    const w = unitCommandWeight(def);
    if (totals.supply + def.cost > this.maxSupply) {
      this._statusMsg = `Лимит снабжения исчерпан (${totals.supply}/${this.maxSupply})!`;
      this.onAudio?.('error');
      this.render();
      return false;
    }
    if (totals.weight + w > this.maxWeight) {
      this._statusMsg = `Лимит командного веса исчерпан (${totals.weight}/${this.maxWeight})!`;
      this.onAudio?.('error');
      this.render();
      return false;
    }
    if (recordUndo) this._pushUndo();
    const echelon = targetEchelon || classifyUnitEchelon(def);
    this.roster.push({ uid: this._nextUid++, typeId, echelon });
    this._statusMsg = `Добавлен ${def.id.toUpperCase()} в эшелон [${echelon}]`;
    this.onAudio?.('confirm');
    this._emitChange();
    this.render();
    return true;
  }

  removeUnit(uid) {
    const idx = this.roster.findIndex((r) => r.uid === uid);
    if (idx < 0) return false;
    this._pushUndo();
    const [removed] = this.roster.splice(idx, 1);
    this._statusMsg = `Удалён ${removed.typeId.toUpperCase()}`;
    this.onAudio?.('tap');
    this._emitChange();
    this.render();
    return true;
  }

  setFormation(formationId) {
    if (!['wedge', 'line', 'echelon', 'perimeter'].includes(formationId)) return;
    this._pushUndo();
    this.formation = formationId;
    this._statusMsg = `Шаблон построения: ${formationId.toUpperCase()}`;
    this.onAudio?.('tap');
    this._emitChange();
    this.render();
  }

  exportCode() {
    return exportArmyCode({ formation: this.formation, units: this.roster });
  }

  importCode(code) {
    const res = importArmyCode(code);
    if (!res.ok) {
      this._statusMsg = `Ошибка импорта: ${res.error}`;
      this.onAudio?.('error');
      this.render();
      return res;
    }
    this._pushUndo();
    this.formation = res.formation;
    this.roster = res.units.map((u) => ({ uid: this._nextUid++, typeId: u.typeId, echelon: u.echelon }));
    this._statusMsg = `Импортирован состав (${this.roster.length} юнитов, строй ${this.formation})`;
    this.onAudio?.('confirm');
    this._emitChange();
    this.render();
    return res;
  }

  getDeploymentPlan() {
    return computeFormationPositions(this.roster, this.formation);
  }

  _emitChange() {
    if (this.onChange) {
      this.onChange({
        roster: [...this.roster],
        formation: this.formation,
        totals: this.getTotals(),
        deployment: this.getDeploymentPlan()
      });
    }
  }

  _onKeyDown(e) {
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      this.redo();
      return;
    }
    if (/^[1-9]$/.test(e.key)) {
      const idx = Number(e.key) - 1;
      const item = this.catalog[idx];
      if (item) {
        e.preventDefault();
        this.addUnit(item.id);
        if (e.shiftKey) this.addUnit(item.id);
      }
    }
  }

  render() {
    const totals = this.getTotals();
    const deployment = this.getDeploymentPlan();
    const armyCode = this.exportCode();

    const catalogHtml = this.catalog.slice(0, 12).map((u, idx) => `
      <div class="ab-card" draggable="true" data-drag-type="${u.id}" data-add-type="${u.id}">
        <div class="ab-card-top">
          <span class="ab-hotkey">${idx < 9 ? idx + 1 : '·'}</span>
          <strong>${u.id.toUpperCase()}</strong>
          <span class="ab-cost">${u.cost} ОЧК / ${unitCommandWeight(u)} ВЕС</span>
        </div>
        <div class="ab-stats">HP:${u.hp} · УР:${u.damage} · ДАЛ:${u.range} · ОБЗ:${u.vision}</div>
      </div>
    `).join('');

    const echelonsHtml = ECHELONS.map((ech) => {
      const units = this.roster.filter((r) => r.echelon === ech.id);
      const chips = units.map((r) => `
        <span class="ab-chip" data-remove-uid="${r.uid}" style="border-color:${ech.color}">
          ${r.typeId.toUpperCase()} ×
        </span>
      `).join('') || '<span class="ab-empty">Перетащите юнит сюда</span>';

      return `
        <div class="ab-echelon" data-drop-echelon="${ech.id}">
          <div class="ab-ech-head" style="color:${ech.color}">${ech.label} (${units.length})</div>
          <div class="ab-ech-body">${chips}</div>
        </div>
      `;
    }).join('');

    // Compare two selected units side-by-side
    const cA = UNIT_TYPES[this.compareIds[0]] || this.catalog[0];
    const cB = UNIT_TYPES[this.compareIds[1]] || this.catalog[1];
    const compareHtml = `
      <div class="ab-compare">
        <div class="ab-sec-title">СРАВНЕНИЕ ТТХ: ${cA.id.toUpperCase()} vs ${cB.id.toUpperCase()}</div>
        <div class="ab-cmp-grid">
          <div>HP: <b>${cA.hp}</b> / <b>${cB.hp}</b></div>
          <div>Урон: <b>${cA.damage}</b> / <b>${cB.damage}</b></div>
          <div>Дальность: <b>${cA.range}</b> / <b>${cB.range}</b></div>
          <div>Обзор: <b>${cA.vision}</b> / <b>${cB.vision}</b></div>
          <div>Снабжение: <b>${cA.cost}</b> / <b>${cB.cost}</b></div>
          <div>Вес: <b>${unitCommandWeight(cA)}</b> / <b>${unitCommandWeight(cB)}</b></div>
        </div>
      </div>
    `;

    // Isometric mini deployment grid preview
    const gridDots = deployment.map((p) => {
      const ix = 140 + (p.x - p.y) * 11;
      const iy = 18 + (p.x + p.y) * 5.5;
      const ech = ECHELONS.find((e) => e.id === p.echelon);
      return `<circle cx="${ix}" cy="${iy}" r="4.5" fill="${ech?.color || '#38bdf8'}" stroke="#070c12" stroke-width="1"/>
              <text x="${ix}" y="${iy - 6}" text-anchor="middle" fill="#cbd5e1" font-size="7" font-family="Consolas">${p.typeId}</text>`;
    }).join('');

    this.container.innerHTML = `
      <div class="ab-root">
        <div class="ab-topbar">
          <div><strong>КОМПЛЕКТОВАНИЕ ГРУППИРОВКИ</strong></div>
          <div class="ab-meters">
            <span>Снабжение: <b id="ab-supply-val">${totals.supply}</b>/${this.maxSupply}</span>
            <span>Команд. вес: <b id="ab-weight-val">${totals.weight}</b>/${this.maxWeight}</span>
            <span>Отрядов: <b id="ab-count-val">${totals.count}</b></span>
          </div>
          <div class="ab-actions">
            <button type="button" data-ab-undo="1">↶ Ctrl+Z</button>
            <button type="button" data-ab-redo="1">↷ Ctrl+Y</button>
          </div>
        </div>

        <div class="ab-status" id="ab-status">${this._statusMsg}</div>

        <div class="ab-columns">
          <div class="ab-col">
            <div class="ab-sec-title">КАТАЛОГ ПОДРАЗДЕЛЕНИЙ (1–9 / Shift+Click ×2 / Drag)</div>
            <div class="ab-catalog">${catalogHtml}</div>
            ${compareHtml}
          </div>
          <div class="ab-col">
            <div class="ab-sec-title">ЭШЕЛОНЫ ГРУППИРОВКИ (DROP-ЗОНЫ)</div>
            <div class="ab-echelons">${echelonsHtml}</div>

            <div class="ab-sec-title" style="margin-top:8px">ШАБЛОН ВЫСАДКИ (ИЗОМЕТРИЯ)</div>
            <div class="ab-formations">
              ${[['wedge', 'Клин'], ['line', 'Цепь'], ['echelon', 'Уступ'], ['perimeter', 'Круг. оборона']]
                .map(([id, lbl]) => `<button type="button" class="${this.formation === id ? 'active' : ''}" data-formation="${id}">${lbl}</button>`)
                .join('')}
            </div>
            <svg viewBox="0 0 280 125" width="280" height="118" class="ab-iso-preview">
              <polygon points="140,8 265,64 140,120 15,64" fill="#0c1722" stroke="#22415c" stroke-width="1"/>
              ${gridDots}
            </svg>

            <div class="ab-code-bar">
              <input id="ab-code-input" type="text" value="${armyCode}" spellcheck="false" />
              <button type="button" id="ab-import-btn">Импорт</button>
            </div>
          </div>
        </div>
      </div>
    `;

    // Bind clicks, Shift+Click x2, Drag & Drop, Undo/Redo, Formations, Export/Import
    this.container.querySelectorAll('[data-add-type]').forEach((el) => {
      el.addEventListener('click', (ev) => {
        const tid = el.getAttribute('data-add-type');
        this.compareIds = [this.compareIds[1], tid];
        this.addUnit(tid);
        if (ev.shiftKey) this.addUnit(tid);
      });
      el.addEventListener('dragstart', (ev) => {
        ev.dataTransfer?.setData('text/plain', el.getAttribute('data-drag-type'));
      });
    });

    this.container.querySelectorAll('[data-drop-echelon]').forEach((zone) => {
      zone.addEventListener('dragover', (ev) => ev.preventDefault());
      zone.addEventListener('drop', (ev) => {
        ev.preventDefault();
        const tid = ev.dataTransfer?.getData('text/plain');
        if (tid) this.addUnit(tid, zone.getAttribute('data-drop-echelon'));
      });
    });

    this.container.querySelectorAll('[data-remove-uid]').forEach((chip) => {
      chip.addEventListener('click', () => this.removeUnit(Number(chip.getAttribute('data-remove-uid'))));
    });
    this.container.querySelectorAll('[data-formation]').forEach((btn) => {
      btn.addEventListener('click', () => this.setFormation(btn.getAttribute('data-formation')));
    });
    this.container.querySelector('[data-ab-undo]')?.addEventListener('click', () => this.undo());
    this.container.querySelector('[data-ab-redo]')?.addEventListener('click', () => this.redo());
    this.container.querySelector('#ab-import-btn')?.addEventListener('click', () => {
      const inp = this.container.querySelector('#ab-code-input');
      if (inp) this.importCode(inp.value);
    });
  }

  dispose() {
    window.removeEventListener('keydown', this._keyHandler);
  }
}
