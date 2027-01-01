// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Sprint 8: Tactical Trainer (8 Micro-Puzzles)
// ("ТАКТИЧЕСКИЙ ТРЕНАЖЁР: 8 МИКРО-ЗАДАЧ В 1 ХОД")
// 100% pure UI/View module (ZERO src/core/ edits), 100% RU/EN localized,
// instant interactive validation, kind newbie coaching & persistent progress.
// ═══════════════════════════════════════════════════════════════════════════

import { UNIT_TYPES } from '../core/config.js?v=6fe11027e5cb';
import { t } from '../i18n.js?v=6fe11027e5cb';
import { hdAtlas } from '../view/hdAssets.js?v=6fe11027e5cb';
import { soundEngine } from '../view/sound.js?v=6fe11027e5cb';

export const PUZZLE_DEFS = [
  {
    id: 'bypass_house',
    num: 1,
    kind: 'board',
    cols: 6,
    rows: 5,
    night: false,
    tiles: {
      '2,2': 'building',
      '3,2': 'building',
      '1,3': 'road', '2,3': 'road', '3,3': 'road', '4,3': 'road',
      '4,1': 'forest', '1,1': 'forest'
    },
    units: [
      { id: 'p_tnk', team: 'player', typeId: 'tnk', x: 1, y: 2, hp: 265, maxHp: 265, ammo: 4, maxAmmo: 4, ap: 3, moved: false, acted: false },
      { id: 'e_apc', team: 'enemy',  typeId: 'apc', x: 4, y: 2, hp: 90,  maxHp: 130, ammo: 3, maxAmmo: 3, ap: 0 }
    ],
    moveTargets: { p_tnk: [{ x: 2, y: 3 }, { x: 2, y: 1 }] },
    ewZones: []
  },
  {
    id: 'break_ew',
    num: 2,
    kind: 'board',
    cols: 6,
    rows: 5,
    night: false,
    tiles: {
      '1,2': 'trench', '1,3': 'trench',
      '4,2': 'road', '3,2': 'road', '2,2': 'road',
      '4,3': 'building'
    },
    units: [
      { id: 'p_fpv',   team: 'player', typeId: 'fpv',       x: 1, y: 1, hp: 30, maxHp: 30, ammo: 2, maxAmmo: 2, ap: 2, acted: false },
      { id: 'p_fiber', team: 'player', typeId: 'fpv_fiber', x: 1, y: 3, hp: 30, maxHp: 30, ammo: 2, maxAmmo: 2, ap: 2, acted: false },
      { id: 'e_ew',    team: 'enemy',  typeId: 'ew',        x: 4, y: 2, hp: 55, maxHp: 55, ammo: 0, maxAmmo: 0, ap: 0, ewActive: true }
    ],
    moveTargets: {},
    ewZones: [{ x: 4, y: 2, radius: 2 }]
  },
  {
    id: 'night_flir',
    num: 3,
    kind: 'board',
    cols: 6,
    rows: 5,
    night: true,
    tiles: {
      '1,2': 'trench',
      '3,1': 'forest', '4,1': 'forest', '4,2': 'forest', '3,2': 'forest', '4,3': 'forest'
    },
    units: [
      { id: 'p_atg', team: 'player', typeId: 'atg', x: 1, y: 2, hp: 55,  maxHp: 55,  ammo: 3, maxAmmo: 3, ap: 2, acted: false },
      { id: 'e_tnk', team: 'enemy',  typeId: 'tnk', x: 4, y: 2, hp: 110, maxHp: 265, ammo: 3, maxAmmo: 3, ap: 0, nightHidden: true }
    ],
    moveTargets: {},
    ewZones: []
  },
  {
    id: 'resupply_front',
    num: 4,
    kind: 'board',
    cols: 6,
    rows: 5,
    night: false,
    tiles: {
      '1,2': 'road', '2,2': 'road', '3,2': 'road', '4,2': 'road',
      '2,1': 'forest', '3,3': 'crater'
    },
    units: [
      { id: 'p_trk', team: 'player', typeId: 'supply_truck', x: 1, y: 2, hp: 60,  maxHp: 60,  ammo: 3, maxAmmo: 3, ap: 3, acted: false },
      { id: 'p_tnk', team: 'player', typeId: 'tnk',          x: 2, y: 2, hp: 220, maxHp: 265, ammo: 0, maxAmmo: 4, ap: 2, acted: false },
      { id: 'e_apc', team: 'enemy',  typeId: 'apc',          x: 4, y: 2, hp: 85,  maxHp: 130, ammo: 3, maxAmmo: 3, ap: 0 }
    ],
    moveTargets: {},
    ewZones: []
  },
  {
    id: 'house_garrison',
    num: 5,
    kind: 'board',
    cols: 6,
    rows: 5,
    night: false,
    tiles: {
      '2,1': 'building',
      '1,2': 'road', '2,2': 'road', '3,2': 'road', '4,2': 'road',
      '3,3': 'crater'
    },
    units: [
      { id: 'p_inf', team: 'player', typeId: 'inf', x: 2, y: 2, hp: 70,  maxHp: 90,  ammo: 4, maxAmmo: 4, ap: 2, moved: false, acted: false },
      { id: 'e_tnk', team: 'enemy',  typeId: 'tnk', x: 4, y: 2, hp: 265, maxHp: 265, ammo: 4, maxAmmo: 4, ap: 0 }
    ],
    moveTargets: { p_inf: [{ x: 2, y: 1 }] },
    ewZones: []
  },
  {
    id: 'finish_wounded',
    num: 6,
    kind: 'board',
    cols: 6,
    rows: 5,
    night: false,
    tiles: {
      '2,2': 'crater', '3,2': 'road', '4,2': 'road',
      '1,3': 'trench', '1,1': 'trench'
    },
    units: [
      { id: 'p_inf', team: 'player', typeId: 'inf', x: 2, y: 3, hp: 85, maxHp: 90,  ammo: 4, maxAmmo: 4, ap: 2, acted: false },
      { id: 'p_fpv', team: 'player', typeId: 'fpv', x: 1, y: 1, hp: 30, maxHp: 30,  ammo: 2, maxAmmo: 2, ap: 2, acted: false },
      { id: 'e_tnk', team: 'enemy',  typeId: 'tnk', x: 4, y: 2, hp: 38, maxHp: 265, ammo: 1, maxAmmo: 4, ap: 0, damagedSectors: [2, 2, 0, 2] }
    ],
    moveTargets: {},
    ewZones: []
  },
  {
    id: 'balanced_army',
    num: 7,
    kind: 'army_builder',
    budgetMax: 28,
    baseUnits: [
      { typeId: 'tnk', count: 2, cost: 8 }, // 16 pts -> AT covered
      { typeId: 'inf', count: 1, cost: 2 }  // 2 pts  -> Infantry covered (Total = 18 pts, 10 pts left!)
    ],
    candidates: [
      { typeId: 'rec',          cost: 2, role: 'recon' },
      { typeId: 'ew',           cost: 3, role: 'ew' },
      { typeId: 'supply_truck', cost: 2, role: 'supply' },
      { typeId: 'fpv_fiber',    cost: 3, role: 'at' },
      { typeId: 'ass',          cost: 3, role: 'infantry' },
      { typeId: 'tnk',          cost: 8, role: 'at' }
    ]
  },
  {
    id: 'storm_hq',
    num: 8,
    kind: 'board',
    cols: 6,
    rows: 5,
    night: false,
    tiles: {
      '1,1': 'trench', '1,3': 'trench',
      '3,2': 'road', '2,2': 'road', '4,2': 'bunker', '3,1': 'building'
    },
    units: [
      { id: 'p_fiber', team: 'player', typeId: 'fpv_fiber', x: 1, y: 1, hp: 30,  maxHp: 30,  ammo: 2, maxAmmo: 2, ap: 2, acted: false },
      { id: 'p_mor',   team: 'player', typeId: 'mor',       x: 1, y: 3, hp: 60,  maxHp: 60,  ammo: 3, maxAmmo: 3, ap: 2, acted: false },
      { id: 'p_ass',   team: 'player', typeId: 'ass',       x: 2, y: 2, hp: 100, maxHp: 100, ammo: 4, maxAmmo: 4, ap: 3, acted: false },
      { id: 'e_ew',    team: 'enemy',  typeId: 'ew',        x: 3, y: 2, hp: 55,  maxHp: 55,  ammo: 0, maxAmmo: 0, ap: 0, ewActive: true },
      { id: 'e_hq',    team: 'enemy',  typeId: 'hq_bunker', x: 4, y: 2, hp: 120, maxHp: 450, ammo: 0, maxAmmo: 0, ap: 0 }
    ],
    moveTargets: {},
    ewZones: [{ x: 3, y: 2, radius: 2 }]
  }
];

export class TacticalPuzzlesController {
  constructor(opts = {}) {
    this.onPuzzleSolved = opts.onPuzzleSolved || null;
    this.onClose = opts.onClose || null;

    this.modal = null;
    this.canvas = null;
    this.ctx = null;
    this.isOpen = false;
    this.lang = 'ru';
    this.solvedMap = {};
    this.activeIdx = 0;

    this.state = null; // Live miniature puzzle runtime state
    this.selectedUnitId = null;
    this.flir = false;
    this.hoverTile = null;
    this.fx = [];
    this.floats = [];
    this.armyAdded = {};
    this._rafId = 0;
    this._lastTime = 0;
    this._timeSec = 0;
    this._bound = false;
  }

  _el(id) {
    return typeof document !== 'undefined' ? document.getElementById(id) : null;
  }

  _ensureBound() {
    if (this._bound) return;
    this._bound = true;
    this.modal = this._el('puzzles-modal');
    this.canvas = this._el('puzzle-canvas');
    this.ctx = this.canvas ? this.canvas.getContext('2d') : null;

    this._el('pz-close-top')?.addEventListener('click', () => this.close());
    this._el('pz-close-btn')?.addEventListener('click', () => this.close());
    this.modal?.addEventListener('click', (e) => {
      if (e.target === this.modal) this.close();
    });
    this._el('pz-reset-btn')?.addEventListener('click', () => {
      soundEngine.playUiClick?.();
      this.loadPuzzle(this.activeIdx);
    });
    this._el('pz-hint-btn')?.addEventListener('click', () => {
      soundEngine.playAdvisorPtt?.();
      const def = PUZZLE_DEFS[this.activeIdx];
      this._setFeedback(t(this.lang, `pz.${def.id}.hint`), 'amber');
    });
    this._el('pz-flir-btn')?.addEventListener('click', () => {
      this.toggleFlir();
    });
    this._el('pz-next-btn')?.addEventListener('click', () => {
      soundEngine.playUiClick?.();
      this.loadPuzzle((this.activeIdx + 1) % PUZZLE_DEFS.length);
    });

    if (this.canvas) {
      this.canvas.addEventListener('mousemove', (e) => this._onCanvasMove(e));
      this.canvas.addEventListener('mouseleave', () => { this.hoverTile = null; });
      this.canvas.addEventListener('click', (e) => this._onCanvasClick(e));
    }
  }

  open(options = {}) {
    this._ensureBound();
    this.lang = options.lang || this.lang || 'ru';
    this.solvedMap = { ...(options.solvedMap || this.solvedMap || {}) };
    const startIdx = typeof options.puzzleIdx === 'number'
      ? Math.max(0, Math.min(PUZZLE_DEFS.length - 1, options.puzzleIdx))
      : this._findFirstUnsolvedIdx();
    if (this.modal) this.modal.classList.remove('hidden');
    this.isOpen = true;
    this.loadPuzzle(startIdx);
    this._lastTime = performance.now();
    this._startLoop();
  }

  close() {
    this.isOpen = false;
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = 0;
    }
    if (this.modal) this.modal.classList.add('hidden');
    if (typeof this.onClose === 'function') this.onClose();
  }

  toggleFlir() {
    if (!this.isOpen) return;
    this.flir = !this.flir;
    soundEngine.playRadioClick?.();
    const def = PUZZLE_DEFS[this.activeIdx];
    if (def?.id === 'night_flir' && this.flir && this.state && !this.state.won) {
      this._setFeedback(t(this.lang, 'pz.night_flir.spotted'), 'cyan');
    }
    this._syncUI();
  }

  _findFirstUnsolvedIdx() {
    const idx = PUZZLE_DEFS.findIndex((p) => !this.solvedMap[p.id]);
    return idx >= 0 ? idx : 0;
  }

  loadPuzzle(idx) {
    this.activeIdx = Math.max(0, Math.min(PUZZLE_DEFS.length - 1, idx));
    const def = PUZZLE_DEFS[this.activeIdx];
    this.flir = false;
    this.hoverTile = null;
    this.fx = [];
    this.floats = [];
    this.armyAdded = {};

    if (def.kind === 'board') {
      const units = def.units.map((u) => ({ ...u, alive: true, garrisoned: false }));
      this.state = {
        def,
        units,
        ewZones: def.ewZones.map((z) => ({ ...z, active: true })),
        won: false
      };
      // Auto-select first player unit for instant clarity
      const firstP = units.find((u) => u.team === 'player');
      this.selectedUnitId = firstP ? firstP.id : null;
    } else {
      this.state = { def, won: false };
      this.selectedUnitId = null;
    }

    this._renderPuzzleList();
    this._syncUI();
    this._setFeedback(t(this.lang, `pz.${def.id}.goal`), 'neutral');
    if (def.kind === 'army_builder') {
      this._renderArmyPuzzleWorkspace();
    }
  }

  _setFeedback(text, tone = 'neutral') {
    const el = this._el('pz-feedback');
    if (!el) return;
    el.textContent = text;
    el.className = `pz-feedback tone-${tone}`;
  }

  _markSolved(def) {
    if (!this.state || this.state.won) return;
    this.state.won = true;
    this.solvedMap[def.id] = true;
    soundEngine.playVictory?.();
    this._setFeedback(t(this.lang, `pz.${def.id}.win`), 'green');
    this._renderPuzzleList();
    this._syncUI();
    if (typeof this.onPuzzleSolved === 'function') {
      this.onPuzzleSolved(def.id);
    }
  }

  _renderPuzzleList() {
    const list = this._el('pz-list');
    if (!list) return;
    list.innerHTML = '';
    for (let i = 0; i < PUZZLE_DEFS.length; i++) {
      const p = PUZZLE_DEFS[i];
      const solved = Boolean(this.solvedMap[p.id]);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `pz-item${i === this.activeIdx ? ' active' : ''}${solved ? ' solved' : ''}`;
      btn.dataset.puzzleId = p.id;
      btn.innerHTML = `
        <span class="pz-num">${solved ? '✓' : p.num}</span>
        <span class="pz-item-title">${t(this.lang, `pz.${p.id}.title`)}</span>
      `;
      btn.addEventListener('click', () => {
        soundEngine.playUiClick?.();
        this.loadPuzzle(i);
      });
      list.appendChild(btn);
    }
  }

  _syncUI() {
    const lang = this.lang;
    const def = PUZZLE_DEFS[this.activeIdx];
    const solvedCount = PUZZLE_DEFS.filter((p) => this.solvedMap[p.id]).length;
    const setText = (id, txt) => {
      const el = this._el(id);
      if (el) el.textContent = txt;
    };

    setText('pz-title', t(lang, 'pz.title'));
    setText('pz-sub', t(lang, 'pz.subtitle', { done: solvedCount, total: PUZZLE_DEFS.length }));
    setText('pz-cur-title', `${def.num}. ${t(lang, `pz.${def.id}.title`)}`);
    setText('pz-cur-desc', t(lang, `pz.${def.id}.desc`));
    setText('pz-reset-btn', t(lang, 'pz.btn_reset'));
    setText('pz-hint-btn', t(lang, 'pz.btn_hint'));
    setText('pz-next-btn', t(lang, 'pz.btn_next'));
    setText('pz-close-btn', t(lang, 'pz.btn_close'));
    setText('pz-flir-btn', this.flir ? t(lang, 'pz.flir_on') : t(lang, 'pz.flir_off'));

    const flirBtn = this._el('pz-flir-btn');
    if (flirBtn) {
      flirBtn.classList.toggle('hidden', def.kind !== 'board');
      flirBtn.classList.toggle('active-toggle', this.flir);
    }
    const nextBtn = this._el('pz-next-btn');
    if (nextBtn) {
      nextBtn.classList.toggle('btn-primary', Boolean(this.state?.won));
    }

    const boardWrap = this._el('pz-board-wrap');
    const armyWrap = this._el('pz-army-wrap');
    if (boardWrap) boardWrap.classList.toggle('hidden', def.kind !== 'board');
    if (armyWrap) armyWrap.classList.toggle('hidden', def.kind !== 'army_builder');

    if (this.canvas) {
      this.canvas.dataset.puzzleId = def.id;
      this.canvas.dataset.won = this.state?.won ? '1' : '0';
      this.canvas.dataset.flir = this.flir ? '1' : '0';
      this.canvas.dataset.solvedCount = String(solvedCount);
    }
  }

  // ── Puzzle #7: Interactive 28-pt Army Role Checklist Builder ────────────

  _renderArmyPuzzleWorkspace() {
    const wrap = this._el('pz-army-wrap');
    if (!wrap) return;
    const def = PUZZLE_DEFS[this.activeIdx];
    const lang = this.lang;

    let spent = def.baseUnits.reduce((s, b) => s + b.count * b.cost, 0);
    for (const c of def.candidates) {
      spent += (this.armyAdded[c.typeId] || 0) * c.cost;
    }
    const left = def.budgetMax - spent;

    const roles = {
      recon: (this.armyAdded.rec || 0) > 0,
      at: true, // base 2 tanks
      infantry: true, // base 1 infantry
      ew: (this.armyAdded.ew || 0) > 0,
      supply: (this.armyAdded.supply_truck || 0) > 0
    };
    const allOk = roles.recon && roles.at && roles.infantry && roles.ew && roles.supply && left >= 0;

    const roleMeta = [
      { id: 'recon',    ok: roles.recon,    lbl: t(lang, 'army.role_recon') },
      { id: 'at',       ok: roles.at,       lbl: t(lang, 'army.role_antiarmor') },
      { id: 'infantry', ok: roles.infantry, lbl: t(lang, 'army.role_infantry') },
      { id: 'ew',       ok: roles.ew,       lbl: t(lang, 'army.role_ew') },
      { id: 'supply',   ok: roles.supply,   lbl: t(lang, 'army.role_supply') }
    ];

    wrap.innerHTML = `
      <div class="pz-army-head">
        <div class="pz-army-budget">${t(lang, 'pz.army.budget', { spent, max: def.budgetMax, left })}</div>
        <div class="pz-army-roles">
          ${roleMeta.map((r) => `<span class="pz-role-pill ${r.ok ? 'ok' : 'miss'}">${r.ok ? '✓' : '!'} ${r.lbl}</span>`).join('')}
        </div>
      </div>
      <div class="pz-army-base">${t(lang, 'pz.army.base_stack')}</div>
      <div class="pz-army-cards">
        ${def.candidates.map((c) => {
          const uDef = UNIT_TYPES[c.typeId];
          const cnt = this.armyAdded[c.typeId] || 0;
          const canAdd = left >= c.cost;
          return `
            <div class="pz-acard${cnt > 0 ? ' picked' : ''}">
              <div class="pz-ac-top">
                <strong>${t(lang, uDef.nameKey)}</strong>
                <span class="pz-ac-cost">${c.cost}</span>
              </div>
              <div class="pz-ac-desc">${t(lang, uDef.descKey)}</div>
              <div class="pz-ac-ctrls">
                <button type="button" class="btn btn-sm pz-ac-dec" data-tid="${c.typeId}" ${cnt === 0 ? 'disabled' : ''}>−</button>
                <span class="pz-ac-cnt">${cnt}</span>
                <button type="button" class="btn btn-sm btn-primary pz-ac-inc" data-tid="${c.typeId}" ${canAdd ? '' : 'disabled'}>+</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;

    wrap.querySelectorAll('.pz-ac-inc').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tid = btn.dataset.tid;
        const cand = def.candidates.find((x) => x.typeId === tid);
        if (!cand || left < cand.cost) return;
        soundEngine.playUiClick?.();
        this.armyAdded[tid] = (this.armyAdded[tid] || 0) + 1;
        this._renderArmyPuzzleWorkspace();
      });
    });
    wrap.querySelectorAll('.pz-ac-dec').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tid = btn.dataset.tid;
        if ((this.armyAdded[tid] || 0) <= 0) return;
        soundEngine.playUiClick?.();
        this.armyAdded[tid]--;
        this._renderArmyPuzzleWorkspace();
      });
    });

    if (allOk && !this.state.won) {
      this._markSolved(def);
    } else if (!allOk && !this.state.won) {
      const missing = roleMeta.filter((r) => !r.ok).map((r) => r.lbl).join(', ');
      this._setFeedback(t(lang, 'pz.army.missing', { missing }), 'amber');
    }
  }

  // ── Isometric Coordinate Mapping for Crisp 6x5 Puzzle Board ─────────────

  _tileToScreen(gx, gy, w, h) {
    const tw = 96;
    const th = 48;
    const ox = w * 0.5;
    const oy = h * 0.24;
    return {
      x: ox + (gx - gy) * (tw * 0.5),
      y: oy + (gx + gy) * (th * 0.5),
      tw,
      th
    };
  }

  _screenToTile(sx, sy, w, h) {
    const tw = 96;
    const th = 48;
    const ox = w * 0.5;
    const oy = h * 0.24;
    const dx = sx - ox;
    const dy = sy - oy;
    const gx = Math.round((dx / (tw * 0.5) + dy / (th * 0.5)) * 0.5);
    const gy = Math.round((dy / (th * 0.5) - dx / (tw * 0.5)) * 0.5);
    const def = this.state?.def;
    if (!def || gx < 0 || gy < 0 || gx >= def.cols || gy >= def.rows) return null;
    return { x: gx, y: gy };
  }

  _getCanvasPoint(e) {
    const rect = this.canvas.getBoundingClientRect();
    const sx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * this.canvas.width;
    const sy = ((e.clientY - rect.top) / Math.max(1, rect.height)) * this.canvas.height;
    return { sx, sy };
  }

  _onCanvasMove(e) {
    if (!this.state || this.state.def.kind !== 'board') return;
    const { sx, sy } = this._getCanvasPoint(e);
    this.hoverTile = this._screenToTile(sx, sy, this.canvas.width, this.canvas.height);
  }

  _onCanvasClick(e) {
    if (!this.state || this.state.def.kind !== 'board' || this.state.won) return;
    const { sx, sy } = this._getCanvasPoint(e);
    const tile = this._screenToTile(sx, sy, this.canvas.width, this.canvas.height);
    if (!tile) return;

    const { def, units } = this.state;
    const clickedUnit = units.find((u) => u.alive && u.x === tile.x && u.y === tile.y);
    const sel = units.find((u) => u.alive && u.id === this.selectedUnitId);

    // Special case: Supply Truck clicking adjacent friendly tank in Puzzle #4!
    if (def.id === 'resupply_front' && sel?.id === 'p_trk' && clickedUnit?.id === 'p_tnk') {
      if (clickedUnit.ammo < clickedUnit.maxAmmo) {
        clickedUnit.ammo = clickedUnit.maxAmmo;
        sel.acted = true;
        soundEngine.playSupply?.();
        this._spawnFloat(clickedUnit.x, clickedUnit.y, t(this.lang, 'pz.fl.ammo_refill'), '#4ade80');
        this.selectedUnitId = 'p_tnk';
        this._setFeedback(t(this.lang, 'pz.resupply_front.refilled'), 'cyan');
        return;
      }
    }

    // Selecting own unit
    if (clickedUnit && clickedUnit.team === 'player') {
      this.selectedUnitId = clickedUnit.id;
      soundEngine.playUiClick?.();
      if (def.id === 'resupply_front' && clickedUnit.id === 'p_tnk' && clickedUnit.ammo <= 0) {
        this._setFeedback(t(this.lang, 'pz.resupply_front.no_ammo'), 'amber');
      } else if (def.id === 'break_ew' && clickedUnit.id === 'p_fpv') {
        this._setFeedback(t(this.lang, 'pz.break_ew.warn_radio'), 'amber');
      } else if (def.id === 'break_ew' && clickedUnit.id === 'p_fiber') {
        this._setFeedback(t(this.lang, 'pz.break_ew.ready_fiber'), 'cyan');
      }
      return;
    }

    if (!sel) {
      this._setFeedback(t(this.lang, 'click.no_unit_t'), 'amber');
      return;
    }

    // Moving to valid move tile
    const moves = def.moveTargets?.[sel.id] || [];
    const validMove = !sel.moved && moves.find((m) => m.x === tile.x && m.y === tile.y);
    if (validMove && !clickedUnit) {
      sel.x = validMove.x;
      sel.y = validMove.y;
      sel.moved = true;
      soundEngine.playUiClick?.();

      if (def.id === 'bypass_house') {
        this._setFeedback(t(this.lang, 'pz.bypass_house.flanked'), 'cyan');
      } else if (def.id === 'house_garrison') {
        sel.garrisoned = true;
        this._spawnFloat(sel.x, sel.y, t(this.lang, 'pz.fl.house_cover'), '#4ade80');
        // Enemy tank shoots and deflects off fortified house!
        const eTnk = units.find((u) => u.id === 'e_tnk');
        if (eTnk) {
          this._spawnFx('shot', eTnk.x, eTnk.y, sel.x, sel.y, '#fbbf24', () => {
            soundEngine.playShot?.('kinetic', 'tnk');
            this._spawnFloat(sel.x, sel.y, t(this.lang, 'pz.house_garrison.ricochet'), '#38bdf8');
            this._markSolved(def);
          });
        } else {
          this._markSolved(def);
        }
      }
      return;
    }

    // Clicking an enemy unit -> evaluate puzzle-specific tactical rule!
    if (clickedUnit && clickedUnit.team === 'enemy') {
      this._handleAttack(sel, clickedUnit);
      return;
    }

    // Clicking dark forest tile in Puzzle #3 before FLIR
    if (def.id === 'night_flir' && !this.flir) {
      soundEngine.playAlert?.('warn');
      this._setFeedback(t(this.lang, 'pz.night_flir.dark_hint'), 'amber');
      return;
    }

    // Generic gentle coaching for clicking invalid tile
    soundEngine.playAlert?.('warn');
    this._setFeedback(t(this.lang, `pz.${def.id}.hint`), 'amber');
  }

  _handleAttack(att, tgt) {
    const def = this.state.def;
    const lang = this.lang;

    // Puzzle 1: Bypass House
    if (def.id === 'bypass_house') {
      if (!att.moved) {
        soundEngine.playAlert?.('warn');
        this._spawnFloat(2, 2, t(lang, 'pz.fl.blocked_house'), '#f87171');
        this._setFeedback(t(lang, 'pz.bypass_house.blocked'), 'red');
        return;
      }
      soundEngine.playShot?.('kinetic', 'tnk');
      this._spawnFx('shot', att.x, att.y, tgt.x, tgt.y, '#fbbf24', () => {
        tgt.hp = 0;
        tgt.alive = false;
        soundEngine.playExplosion?.(1.1);
        this._spawnFloat(tgt.x, tgt.y, t(lang, 'pz.fl.hit_pierce'), '#ef4444');
        this._markSolved(def);
      });
      return;
    }

    // Puzzle 2: Break EW Jammer
    if (def.id === 'break_ew') {
      if (att.typeId === 'fpv') {
        soundEngine.playEwHum?.();
        this._spawnFx('jam_drone', att.x, att.y, tgt.x, tgt.y, '#c084fc', () => {
          this._spawnFloat(3, 2, t(lang, 'pz.fl.ew_jammed'), '#c084fc');
          this._setFeedback(t(lang, 'pz.break_ew.jammed'), 'violet');
        });
        return;
      }
      soundEngine.playDrone?.(true);
      this._spawnFx('fiber_drone', att.x, att.y, tgt.x, tgt.y, '#38bdf8', () => {
        tgt.hp = 0;
        tgt.alive = false;
        this.state.ewZones.forEach((z) => { z.active = false; });
        soundEngine.playExplosion?.(1.1);
        this._spawnFloat(tgt.x, tgt.y, t(lang, 'pz.fl.ew_broken'), '#38bdf8');
        this._markSolved(def);
      });
      return;
    }

    // Puzzle 3: Night FLIR Ambush
    if (def.id === 'night_flir') {
      if (!this.flir) {
        soundEngine.playAlert?.('warn');
        this._setFeedback(t(lang, 'pz.night_flir.dark_hint'), 'amber');
        return;
      }
      soundEngine.playShot?.('kinetic', 'atg');
      this._spawnFx('shot', att.x, att.y, tgt.x, tgt.y, '#38bdf8', () => {
        tgt.hp = 0;
        tgt.alive = false;
        soundEngine.playExplosion?.(1.2);
        this._spawnFloat(tgt.x, tgt.y, t(lang, 'pz.fl.atgm_hit'), '#fbbf24');
        this._markSolved(def);
      });
      return;
    }

    // Puzzle 4: Hungry Front (Supply Truck)
    if (def.id === 'resupply_front') {
      if (att.id === 'p_trk') {
        soundEngine.playAlert?.('warn');
        this._setFeedback(t(lang, 'pz.resupply_front.truck_cant_shoot'), 'amber');
        return;
      }
      if (att.ammo <= 0) {
        soundEngine.playAlert?.('warn');
        this._spawnFloat(att.x, att.y, t(lang, 'pz.fl.no_ammo'), '#f87171');
        this._setFeedback(t(lang, 'pz.resupply_front.no_ammo'), 'red');
        return;
      }
      att.ammo--;
      soundEngine.playShot?.('kinetic', 'tnk');
      this._spawnFx('shot', att.x, att.y, tgt.x, tgt.y, '#fbbf24', () => {
        tgt.hp = 0;
        tgt.alive = false;
        soundEngine.playExplosion?.(1.1);
        this._spawnFloat(tgt.x, tgt.y, t(lang, 'pz.fl.hit_target'), '#4ade80');
        this._markSolved(def);
      });
      return;
    }

    // Puzzle 5: Fortress in House
    if (def.id === 'house_garrison') {
      soundEngine.playAlert?.('warn');
      this._spawnFloat(tgt.x, tgt.y, t(lang, 'pz.fl.armor_bounce'), '#f87171');
      this._setFeedback(t(lang, 'pz.house_garrison.dont_shoot'), 'red');
      return;
    }

    // Puzzle 6: Finish Wounded Tank (Battleships last sector!)
    if (def.id === 'finish_wounded') {
      if (att.typeId === 'inf') {
        soundEngine.playShot?.('small_arms', 'inf');
        this._spawnFx('shot', att.x, att.y, tgt.x, tgt.y, '#e2e8f0', () => {
          this._spawnFloat(tgt.x, tgt.y, t(lang, 'pz.fl.ricochet'), '#fbbf24');
          this._setFeedback(t(lang, 'pz.finish_wounded.wrong_inf'), 'amber');
        });
        return;
      }
      soundEngine.playDrone?.(false);
      this._spawnFx('fiber_drone', att.x, att.y, tgt.x, tgt.y, '#f59e0b', () => {
        tgt.hp = 0;
        tgt.alive = false;
        soundEngine.playExplosion?.(1.3);
        this._spawnFloat(tgt.x, tgt.y, t(lang, 'pz.fl.cookoff'), '#ef4444');
        this._markSolved(def);
      });
      return;
    }

    // Puzzle 8: Storm HQ Bunker
    if (def.id === 'storm_hq') {
      if (att.acted) {
        soundEngine.playAlert?.('warn');
        this._setFeedback(t(lang, 'pz.storm_hq.already_acted'), 'amber');
        return;
      }
      att.acted = true;
      if (att.typeId === 'fpv_fiber') {
        soundEngine.playDrone?.(true);
        this._spawnFx('fiber_drone', att.x, att.y, tgt.x, tgt.y, '#38bdf8', () => {
          const dmg = tgt.id === 'e_ew' ? 65 : 55;
          tgt.hp = Math.max(0, tgt.hp - dmg);
          if (tgt.hp <= 0) {
            tgt.alive = false;
            if (tgt.id === 'e_ew') this.state.ewZones.forEach((z) => { z.active = false; });
          }
          soundEngine.playExplosion?.(1.0);
          this._spawnFloat(tgt.x, tgt.y, `-${dmg}`, '#38bdf8');
          this._checkStormHqState();
        });
      } else {
        soundEngine.playShot?.(att.typeId === 'mor' ? 'he_area' : 'small_arms', att.typeId);
        this._spawnFx('shot', att.x, att.y, tgt.x, tgt.y, att.typeId === 'mor' ? '#f97316' : '#facc15', () => {
          const dmg = att.typeId === 'mor' ? 65 : 65;
          tgt.hp = Math.max(0, tgt.hp - dmg);
          if (tgt.hp <= 0) {
            tgt.alive = false;
            if (tgt.id === 'e_ew') this.state.ewZones.forEach((z) => { z.active = false; });
          }
          soundEngine.playExplosion?.(1.1);
          this._spawnFloat(tgt.x, tgt.y, `-${dmg}`, '#fb923c');
          this._checkStormHqState();
        });
      }
    }
  }

  _checkStormHqState() {
    const def = this.state.def;
    const hq = this.state.units.find((u) => u.id === 'e_hq');
    if (!hq || !hq.alive || hq.hp <= 0) {
      this._markSolved(def);
      return;
    }
    const nextReady = this.state.units.find((u) => u.team === 'player' && !u.acted);
    if (nextReady) {
      this.selectedUnitId = nextReady.id;
      this._setFeedback(t(this.lang, 'pz.storm_hq.continue', { hp: hq.hp }), 'cyan');
    } else {
      this._setFeedback(t(this.lang, 'pz.storm_hq.retry'), 'amber');
    }
  }

  _spawnFx(kind, x0, y0, x1, y1, color, onDone) {
    this.fx.push({ kind, x0, y0, x1, y1, color, elapsed: 0, duration: kind === 'shot' ? 320 : 520, onDone });
  }

  _spawnFloat(gx, gy, text, color) {
    this.floats.push({ gx, gy, text, color, elapsed: 0, duration: 1500 });
  }

  // ── Fast Pure-2D Isometric Canvas Loop (ZERO banned APIs!) ──────────────

  _startLoop() {
    if (this._rafId) cancelAnimationFrame(this._rafId);
    const tick = (now) => {
      if (!this.isOpen) return;
      const dtMs = Math.min(50, Math.max(1, now - this._lastTime));
      this._lastTime = now;
      this._timeSec += dtMs * 0.001;
      this._renderBoard(dtMs);
      this._rafId = requestAnimationFrame(tick);
    };
    this._rafId = requestAnimationFrame(tick);
  }

  _renderBoard(dtMs) {
    if (!this.ctx || !this.canvas || !this.state || this.state.def.kind !== 'board') return;
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const { def, units, ewZones } = this.state;
    const isFlir = this.flir;
    const isNight = def.night && !isFlir;

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = isFlir ? '#0b141c' : isNight ? '#070b14' : '#0d141d';
    ctx.fillRect(0, 0, W, H);

    const sel = units.find((u) => u.alive && u.id === this.selectedUnitId);
    const validMoves = sel && !sel.moved ? (def.moveTargets?.[sel.id] || []) : [];

    // 1. Draw Isometric Tiles (Painter's Order)
    for (let y = 0; y < def.rows; y++) {
      for (let x = 0; x < def.cols; x++) {
        const key = `${x},${y}`;
        const tType = def.tiles[key] || 'grass';
        const pt = this._tileToScreen(x, y, W, H);
        const hw = pt.tw * 0.5;
        const hh = pt.th * 0.5;

        let topCol = '#2a3726';
        if (tType === 'road') topCol = '#353a42';
        else if (tType === 'forest') topCol = '#1e3020';
        else if (tType === 'building') topCol = '#3d4148';
        else if (tType === 'trench') topCol = '#3b3224';
        else if (tType === 'bunker') topCol = '#3d3e3a';
        else if (tType === 'crater') topCol = '#282522';

        if (isFlir) topCol = tType === 'road' ? '#1c2832' : '#141e27';
        else if (isNight) topCol = tType === 'forest' ? '#0d1514' : '#121922';

        // Extruded base slab
        ctx.fillStyle = topCol;
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y - hh);
        ctx.lineTo(pt.x + hw, pt.y);
        ctx.lineTo(pt.x, pt.y + hh);
        ctx.lineTo(pt.x - hw, pt.y);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = isFlir ? 'rgba(94,234,212,0.18)' : 'rgba(148,163,184,0.18)';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Highlight valid move tiles in bright green!
        const isMoveTile = validMoves.some((m) => m.x === x && m.y === y);
        if (isMoveTile) {
          ctx.fillStyle = 'rgba(34, 197, 94, 0.34)';
          ctx.fill();
          ctx.strokeStyle = '#4ade80';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        if (this.hoverTile && this.hoverTile.x === x && this.hoverTile.y === y) {
          ctx.strokeStyle = '#f8fafc';
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        // Draw 2.5D Props: Extruded Concrete Building / Forest Pine / Trench Sandbags
        if (tType === 'building') {
          const bh = 36;
          ctx.fillStyle = isFlir ? '#243442' : '#585c62';
          ctx.beginPath();
          ctx.moveTo(pt.x, pt.y - hh - bh);
          ctx.lineTo(pt.x + hw * 0.78, pt.y - bh);
          ctx.lineTo(pt.x, pt.y + hh * 0.78 - bh);
          ctx.lineTo(pt.x - hw * 0.78, pt.y - bh);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = isFlir ? '#1a2733' : '#40444a';
          ctx.beginPath();
          ctx.moveTo(pt.x - hw * 0.78, pt.y - bh);
          ctx.lineTo(pt.x, pt.y + hh * 0.78 - bh);
          ctx.lineTo(pt.x, pt.y + hh * 0.78);
          ctx.lineTo(pt.x - hw * 0.78, pt.y);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = isFlir ? '#141e27' : '#31353b';
          ctx.beginPath();
          ctx.moveTo(pt.x + hw * 0.78, pt.y - bh);
          ctx.lineTo(pt.x, pt.y + hh * 0.78 - bh);
          ctx.lineTo(pt.x, pt.y + hh * 0.78);
          ctx.lineTo(pt.x + hw * 0.78, pt.y);
          ctx.closePath();
          ctx.fill();
        } else if (tType === 'forest') {
          for (const [ox, oy] of [[-12, -4], [10, -8], [2, 6]]) {
            ctx.fillStyle = isFlir ? '#18242e' : isNight ? '#0e1d16' : '#1f4528';
            ctx.beginPath();
            ctx.moveTo(pt.x + ox, pt.y + oy - 22);
            ctx.lineTo(pt.x + ox + 11, pt.y + oy);
            ctx.lineTo(pt.x + ox - 11, pt.y + oy);
            ctx.closePath();
            ctx.fill();
          }
        } else if (tType === 'crater') {
          ctx.fillStyle = '#141312';
          ctx.beginPath();
          ctx.ellipse(pt.x, pt.y, 16, 8, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // 2. Pulsing Violet EW Dome Ring
    for (const z of ewZones) {
      if (!z.active) continue;
      const pt = this._tileToScreen(z.x, z.y, W, H);
      const pulse = 0.5 + 0.5 * Math.sin(this._timeSec * 4.5);
      ctx.fillStyle = `rgba(168, 85, 247, ${(0.14 + pulse * 0.08).toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(pt.x, pt.y, 148, 76, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(192, 132, 252, 0.78)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 3. Draw Units (HD Miniature Sprites + Target Highlight + Status Pills)
    for (const u of units) {
      if (!u.alive) continue;
      if (u.nightHidden && !isFlir) continue; // Hidden in pitch dark until FLIR ON!
      const pt = this._tileToScreen(u.x, u.y, W, H);
      const isSel = u.id === this.selectedUnitId;
      const isEnemyTarget = u.team === 'enemy' && sel && !this.state.won;

      if (isSel) {
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.ellipse(pt.x, pt.y + 2, 32, 16, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (isEnemyTarget) {
        const pulse = 0.5 + 0.5 * Math.sin(this._timeSec * 6);
        ctx.strokeStyle = `rgba(250, 204, 21, ${(0.55 + pulse * 0.4).toFixed(2)})`;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.ellipse(pt.x, pt.y + 2, 32, 16, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      const fac = u.team === 'player' ? 'blue' : 'red';
      const spr = hdAtlas.getUnitSprite(u.typeId, fac, isFlir, u.hp < u.maxHp * 0.5);
      const lift = u.garrisoned ? 34 : 18;
      const img = spr?.canvas || (spr instanceof HTMLCanvasElement ? spr : null);
      if (img) {
        const dw = 68;
        const dh = Math.round(((spr?.h || img.height) / Math.max(1, spr?.w || img.width)) * dw);
        ctx.drawImage(img, pt.x - dw * 0.5, pt.y - dh * 0.62 - lift + 18, dw, dh);
      }

      // Crisp Name + HP / Ammo / Battleships pill above unit
      const uDef = UNIT_TYPES[u.typeId];
      const lbl = t(this.lang, uDef.nameKey);
      const extra = def.id === 'resupply_front' && u.id === 'p_tnk'
        ? ` • ${t(this.lang, 'pz.lbl.ammo')}:${u.ammo}/${u.maxAmmo}`
        : def.id === 'finish_wounded' && u.id === 'e_tnk'
          ? ` • ${t(this.lang, 'pz.lbl.roof_intact')}`
          : ` • ${u.hp}/${u.maxHp}`;
      const badge = `${lbl}${extra}`;
      ctx.font = 'bold 10.5px Consolas, monospace';
      const tw = ctx.measureText(badge).width + 12;
      const by = pt.y - lift - 34;
      ctx.fillStyle = u.team === 'player' ? 'rgba(12, 36, 56, 0.90)' : 'rgba(60, 14, 18, 0.90)';
      ctx.fillRect(pt.x - tw * 0.5, by, tw, 17);
      ctx.strokeStyle = u.team === 'player' ? '#38bdf8' : '#ef4444';
      ctx.lineWidth = 1;
      ctx.strokeRect(pt.x - tw * 0.5, by, tw, 17);
      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'center';
      ctx.fillText(badge, pt.x, by + 12);
    }

    // 4. Live Projectile & Drone FX
    const aliveFx = [];
    for (const f of this.fx) {
      f.elapsed += dtMs;
      if (f.elapsed >= f.duration) {
        f.onDone?.();
        continue;
      }
      aliveFx.push(f);
      const p = f.elapsed / f.duration;
      const p0 = this._tileToScreen(f.x0, f.y0, W, H);
      const p1 = this._tileToScreen(f.x1, f.y1, W, H);
      const stopP = f.kind === 'jam_drone' ? Math.min(p, 0.58) : p;
      const arc = f.kind === 'shot' ? 12 : 42;
      const cx = p0.x + (p1.x - p0.x) * stopP;
      const cy = p0.y + (p1.y - p0.y) * stopP - 18 - Math.sin(stopP * Math.PI) * arc;

      if (f.kind === 'fiber_drone') {
        ctx.strokeStyle = f.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y - 14);
        ctx.quadraticCurveTo((p0.x + cx) * 0.5, Math.min(p0.y, cy) - 36, cx, cy);
        ctx.stroke();
      }
      ctx.fillStyle = f.color;
      ctx.beginPath();
      ctx.arc(cx, cy, f.kind === 'shot' ? 4.5 : 6.5, 0, Math.PI * 2);
      ctx.fill();
    }
    this.fx = aliveFx;

    // 5. Floating Feedback Popups
    const aliveFloats = [];
    for (const fl of this.floats) {
      fl.elapsed += dtMs;
      if (fl.elapsed >= fl.duration) continue;
      aliveFloats.push(fl);
      const p = fl.elapsed / fl.duration;
      const pt = this._tileToScreen(fl.gx, fl.gy, W, H);
      ctx.globalAlpha = Math.max(0, 1 - p * 0.9);
      ctx.font = 'bold 13px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#05080c';
      ctx.fillText(fl.text, pt.x + 1, pt.y - 44 - p * 28 + 1);
      ctx.fillStyle = fl.color;
      ctx.fillText(fl.text, pt.x, pt.y - 44 - p * 28);
      ctx.globalAlpha = 1;
    }
    this.floats = aliveFloats;

    // Night FLIR subtle scanline frame tag
    if (isFlir) {
      ctx.fillStyle = 'rgba(15, 23, 34, 0.85)';
      ctx.fillRect(10, 10, 148, 22);
      ctx.fillStyle = '#5eead4';
      ctx.font = 'bold 11px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('FLIR WHOT • ACTIVE', 18, 25);
    }
  }
}

export const tacticalPuzzles = new TacticalPuzzlesController();
