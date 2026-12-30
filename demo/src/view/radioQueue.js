// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Local Walkie-Talkie Radio Voice Queue (Stage 4)
// Strict Anti-Spam Discipline:
//   1. Max 1 active voice at any instant (never overlaps two speakers).
//   2. >= 3.5s cooldown between unit barks (`UNIT_BARK_COOLDOWN_MS = 3500`).
//   3. At auto-battle speed 4x, ONLY plays Battle Start, HQ Strikes & Victory.
//   4. Plays local offline MP3s (`./assets/audio/radio/{ru,en}/<id>.mp3`) via
//      WebAudio `radioBus` with automatic -7 dB sidechain ducking on combat!
// ═══════════════════════════════════════════════════════════════════════

import { soundEngine } from './sound.js?v=83a7cc5e61e8';

export const UNIT_BARK_COOLDOWN_MS = 3500;
export const RADIO_AIR_GAP_MS = 280; // 0.28s air pause strictly AFTER current clip `ended` event!
export const DEFAULT_RADIO_VOLUME = 0.65;

export const RADIO_CLIP_META = Object.freeze({
  bakhmut_start:      Object.freeze({ role: 'hq',       allowAt4x: true,  bypassCooldown: true,  critical: false, csRu: 'ШТАБ',                 csEn: 'HQ',            ru: 'На связи. Сектор Бахмут. Разведка вперёд, начинаем зачистку кварталов.', en: 'Online. Sector Bakhmut. Recon forward, begin clearing urban blocks.' }),
  tact1_recon:        Object.freeze({ role: 'recon',    allowAt4x: false, bypassCooldown: false, critical: false, csRu: 'РАЗВЕДКА',             csEn: 'RECON',         ru: 'Птичка в небе! Вскрываю квадрат, даю целеуказание по опорному пункту.', en: 'Bird airborne! Scanning sector, relaying coordinates on the strongpoint.' }),
  tact1_satellite:    Object.freeze({ role: 'hq',       allowAt4x: true,  bypassCooldown: true,  critical: false, csRu: 'ШТАБ',                 csEn: 'HQ',            ru: 'Сводка «Рассвет» принята, позиции противника вскрыты.', en: 'Rassvet recon complete, hostile positions exposed.' }),
  tact2_hq_arty:      Object.freeze({ role: 'hq',       allowAt4x: true,  bypassCooldown: true,  critical: false, csRu: 'ШТАБ-АРТА',            csEn: 'HQ-ARTY',       ru: 'Батарея, залп!', en: 'Battery, salvo!' }),
  tact2_hq_arty_veh:  Object.freeze({ role: 'hq',       allowAt4x: true,  bypassCooldown: true,  critical: false, csRu: 'ШТАБ-АРТА',            csEn: 'HQ-ARTY',       ru: 'Батарея, беглым по району техники! Огонь!', en: 'Artillery battery, rapid salvo on enemy armor sector! Fire!' }),
  tact2_hq_missile:   Object.freeze({ role: 'hq',       allowAt4x: true,  bypassCooldown: true,  critical: false, csRu: 'ШТАБ-КР',              csEn: 'HQ-STRIKE',     ru: 'Пуск крылатой ракеты по узлу обороны. Ждите прилёт!', en: 'Cruise missile away on defensive node. Standby for impact!' }),
  tact2_hq_missile_veh: Object.freeze({ role: 'hq',     allowAt4x: true,  bypassCooldown: true,  critical: false, csRu: 'ШТАБ-КР',              csEn: 'HQ-STRIKE',     ru: 'Пуск крылатой ракеты по бронетехнике. Ждите прилёт!', en: 'Cruise missile away on enemy armor. Standby for impact!' }),
  tact2_mortar:       Object.freeze({ role: 'operator', allowAt4x: false, bypassCooldown: false, critical: false, csRu: 'МИНОМЁТ',              csEn: 'MORTAR',        ru: 'Миномёт, огонь!', en: 'Mortar, fire!' }),
  tact2_fpv:          Object.freeze({ role: 'fpv',      allowAt4x: false, bypassCooldown: false, critical: false, audioClipId: 'tact2_fpv_pos', csRu: 'ОПЕРАТОР ФПВ',         csEn: 'FPV CREW',      ru: 'Оптоволокно в воздухе, веду на цель!', en: 'Fiber FPV airborne, tracking target!' }),
  tact2_fpv_pos:      Object.freeze({ role: 'fpv',      allowAt4x: false, bypassCooldown: false, critical: false, csRu: 'ОПЕРАТОР ФПВ',         csEn: 'FPV CREW',      ru: 'Дрон пошёл на цель, бью по позиции!', en: 'Drone inbound on target, hitting target position!' }),
  tact3_assault_bldg: Object.freeze({ role: 'assault',  allowAt4x: false, bypassCooldown: false, critical: false, csRu: 'ШТУРМ-1',              csEn: 'STORM-1',       ru: 'В здании! Этажи зачищены, держим периметр.', en: 'Inside the building! Floors clear, holding perimeter.' }),
  tact3_tank_fire:    Object.freeze({ role: 'armor',    allowAt4x: false, bypassCooldown: false, critical: false, csRu: 'БРОНЯ',                csEn: 'ARMOR',         ru: 'Бронебойным, огонь!', en: 'Armor-piercing, fire!' }),
  tact3_sapper_mine:  Object.freeze({ role: 'sapper',   allowAt4x: false, bypassCooldown: false, critical: false, csRu: 'САПЁРЫ',               csEn: 'SAPPERS',       ru: 'Минный заслон взведён, улица перекрыта.', en: 'Anti-armor mines armed, street approach sealed.' }),
  tact4_ambush:       Object.freeze({ role: 'operator', allowAt4x: false, bypassCooldown: false, critical: false, csRu: 'ЗАСАДА',               csEn: 'AMBUSH',        ru: 'Цель открылась, работаем на поражение!', en: 'Target exposed, engaging to destroy!' }),
  tact5_supply:       Object.freeze({ role: 'supply',   allowAt4x: false, bypassCooldown: false, critical: false, csRu: 'ТЫЛ',                  csEn: 'LOGISTICS',     ru: 'Грузовик снабжения на точке, ящики БК переданы.', en: 'Supply truck on station, ammunition crates handed off.' }),
  enemy_turn:         Object.freeze({ role: 'hq',       allowAt4x: false, bypassCooldown: false, critical: false, csRu: 'ШТАБ',                 csEn: 'HQ',            ru: 'Внимание в эфире: движение противника в секторе, держать укрытия!', en: 'All callsigns: hostile movement in sector, hold your cover!' }),
  bakhmut_victory:    Object.freeze({ role: 'hq',       allowAt4x: true,  bypassCooldown: true,  critical: true,  csRu: 'ШТАБ',                 csEn: 'HQ',            ru: 'Укрепрайон взят, сектор полностью под нашим контролем. С победой!', en: 'Strongpoint secured, sector is under full control. Victory is ours!' }),

  // ── 5 Demo Showcase Scenes ("Смотреть бой") ──
  demo_s1_breach:     Object.freeze({ role: 'assault',  allowAt4x: true,  bypassCooldown: true,  critical: true,  csRu: 'ШТУРМ-1',              csEn: 'STORM-1',       ru: 'Под прикрытием БТР входим в высотку! Закрепляемся на этажах!', en: 'Advancing under APC fire into the high-rise! Securing upper floors!' }),
  demo_s2_mortar:     Object.freeze({ role: 'operator', allowAt4x: true,  bypassCooldown: true,  critical: true,  csRu: 'МИНОМЁТ',              csEn: 'MORTAR',        ru: 'Цель — опорный пункт в высотке! Заряжай... Выстрел!', en: 'Target strongpoint in the high-rise! Load shell... Shot out!' }),
  demo_s3_tank:       Object.freeze({ role: 'armor',    allowAt4x: true,  bypassCooldown: true,  critical: true,  csRu: 'БРОНЯ',                csEn: 'ARMOR',         ru: 'На проспекте! Вижу технику противника по прямой — огонь!', en: 'On the avenue! Hostile vehicle dead ahead — main gun fire!' }),
  demo_s4_supply:     Object.freeze({ role: 'supply',   allowAt4x: true,  bypassCooldown: true,  critical: true,  csRu: 'ТЫЛ / ПТРК',           csEn: 'SUPPLY / ATGM', ru: 'Закрепились на перекрёстке! Принимаем ящики БК с грузовика — ПТУР, пуск!', en: 'Crossroads secured! Offloading ammo crates from the truck — missile away!' }),
  demo_s5_fpv_in:     Object.freeze({ role: 'fpv',      allowAt4x: true,  bypassCooldown: true,  critical: true,  csRu: 'ФПВ-УДАР',             csEn: 'FPV-STRIKE',    ru: 'Цель танк! Борт на курсе, захожу на удар... Есть захват!', en: 'Target tank! Drone on course, closing for strike... Target locked!' }),
  demo_s5_bda:        Object.freeze({ role: 'recon',    allowAt4x: true,  bypassCooldown: true,  critical: true,  csRu: 'ОБЪЕКТИВНЫЙ КОНТРОЛЬ', csEn: 'RECON BDA',     ru: 'Детонация боекомплекта. Цель уничтожена!', en: 'Ammunition cook-off confirmed. Target destroyed!' })
});

/**
 * Remove any duplicated speaker callsign prefix from the start of a radio subtitle
 * (e.g. callsign="ОПЕРАТОР ФПВ", text="Оператор ФПВ: дрон пошёл..." -> "Дрон пошёл...").
 */
export function stripDuplicateRadioPrefix(callsign, text) {
  const raw = String(text || '').trim();
  const cs = String(callsign || '').trim();
  if (!raw || !cs) return raw;
  const norm = (s) => s.toLowerCase().replace(/ё/g, 'е').replace(/fpv/g, 'фпв').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const csNorm = norm(cs);
  if (!csNorm) return raw;

  let out = raw;
  const colonIdx = out.indexOf(':');
  if (colonIdx > 0 && colonIdx <= 36) {
    const headNorm = norm(out.slice(0, colonIdx));
    if (headNorm && (headNorm === csNorm || headNorm.includes(csNorm) || csNorm.includes(headNorm))) {
      out = out.slice(colonIdx + 1).trim();
    }
  }
  const firstWord = csNorm.split(' ')[0];
  if (firstWord && firstWord.length >= 4) {
    const esc = firstWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const leadRe = new RegExp(`^${esc}[а-яa-z0-9\\-]*\\s*[:—\\-!]\\s*`, 'iu');
    if (leadRe.test(out)) {
      out = out.replace(leadRe, '').trim();
    }
  }
  if (!out) return raw;
  return out.charAt(0).toUpperCase() + out.slice(1);
}

export class RadioQueue {
  constructor() {
    this.activeClipId = null;
    this.lastUnitBarkEndMs = -99999;
    this.lastUnitBarkStartMs = -99999;
    this.cooldownMs = UNIT_BARK_COOLDOWN_MS;
    this.airGapMs = RADIO_AIR_GAP_MS;
    this.pendingQueue = [];
    this.playHistory = [];
    this.interruptedCount = 0;
    this.lostContactEvents = [];
    this._gapTimer = null;
    this._token = 0;
  }

  _nowMs() {
    return typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
  }

  isBusy() {
    return this.activeClipId !== null || this._gapTimer !== null;
  }

  _clearGapTimer() {
    if (this._gapTimer !== null) {
      clearTimeout(this._gapTimer);
      this._gapTimer = null;
    }
  }

  clearPendingUnitClips() {
    this.pendingQueue = this.pendingQueue.filter(
      (q) => q && (q.isDemo || q.clipId === 'bakhmut_victory')
    );
    if (this.pendingQueue.length === 0 && !this.activeClipId) {
      this._clearGapTimer();
    }
  }

  /**
   * RC3.5: Strictly silence queued & active friendly radio commands when transitioning into Enemy Turn
   * so player voice lines (e.g. "Батарея, залп!") NEVER bleed over hostile attacks or artillery barrages!
   */
  clearAllForEnemyTurn() {
    this._token++;
    this._clearGapTimer();
    this.activeClipId = null;
    this.pendingQueue = [];
    soundEngine.stopRadioVoice?.();
  }

  /**
   * Hard stop ONLY for explicit menu exit, match reset or Demo stop — NEVER called by `play()`!
   */
  cutActiveVoice({ isMenuOrReset = true } = {}) {
    if (!isMenuOrReset && this.activeClipId !== null) {
      this.interruptedCount++;
    }
    this._token++;
    this._clearGapTimer();
    this.activeClipId = null;
    this.pendingQueue = [];
    soundEngine.stopRadioVoice();
  }

  /**
   * Step 2 16+ Casualty Cut: immediately sever active radio line on allied squad loss
   * with dry PTT click + 180 ms narrowband white noise (`playLostContactStatic`).
   */
  interruptOnUnitLost(unitTypeId = 'inf', unitUid = null) {
    this._token++;
    this._clearGapTimer();
    const hadActive = this.activeClipId !== null;
    if (hadActive) this.interruptedCount++;
    this.activeClipId = null;
    this.pendingQueue = this.pendingQueue.filter((q) => q && (q.isDemo || q.clipId === 'bakhmut_victory'));
    this.lostContactEvents.push({
      unitTypeId,
      unitUid,
      cutActive: hadActive,
      atMs: this._nowMs()
    });
    soundEngine.playLostContactStatic?.();
    return { cutActive: hadActive, durationMs: 180 };
  }

  reset() {
    this.cutActiveVoice({ isMenuOrReset: true });
    this.lastUnitBarkEndMs = -99999;
    this.lastUnitBarkStartMs = -99999;
    this.playHistory = [];
    this.interruptedCount = 0;
    this.lostContactEvents = [];
  }

  /**
   * Preload Demo clips into WebAudio memory so all 5 scenes trigger with zero fetch latency!
   */
  async preloadDemoClips(lang = 'ru') {
    const safeLang = lang === 'en' ? 'en' : 'ru';
    const ctx = soundEngine._ensureReady?.();
    if (!ctx || typeof fetch !== 'function') return;
    const ids = [
      'demo_s1_breach',
      'demo_s2_mortar',
      'demo_s3_tank',
      'demo_s4_supply',
      'demo_s5_fpv_in',
      'demo_s5_bda'
    ];
    await Promise.all(
      ids.map(async (id) => {
        const url = `./assets/audio/radio/${safeLang}/${id}.mp3`;
        if (soundEngine._radioBufferCache.has(url)) return;
        try {
          const res = await fetch(url);
          if (!res.ok) return;
          const arr = await res.arrayBuffer();
          const buf = await ctx.decodeAudioData(arr.slice(0));
          soundEngine._radioBufferCache.set(url, buf);
        } catch {
          // ignore preload race
        }
      })
    );
  }

  /**
   * Request playback of a local walkie-talkie clip with ZERO mid-sentence cutoffs:
   *  - NEVER calls `.pause()` or cuts an already-playing voice clip for the next line!
   *  - Priority HQ / Demo / BDA lines enqueue at the FRONT of `pendingQueue` and fire
   *    strictly AFTER the current clip's `ended` event + `0.28s` air pause!
   *  - At `autoBattleSpeed >= 4`, plays ONLY `allowAt4x` clips (start, HQ strikes, Victory).
   *  - Enforces `>= 3.5s` cooldown between routine unit barks.
   */
  play(clipId, {
    lang = 'ru',
    autoBattleSpeed = 1,
    isDemo = false,
    volume = DEFAULT_RADIO_VOLUME,
    ttlMs = null,
    team = 'player',
    onSubtitle = null
  } = {}) {
    if (!isDemo && team && team !== 'player') return false;
    const meta = RADIO_CLIP_META[clipId];
    if (!meta) return false;
    if (soundEngine.getAudioMode() !== 'all' || soundEngine.isMuted()) return false;

    const spd = Number(autoBattleSpeed) || 1;
    if (!isDemo && spd >= 4 && !meta.allowAt4x) {
      return false;
    }

    const now = this._nowMs();
    const isCritical = Boolean(meta.critical || isDemo);
    const isPriority = Boolean(isCritical || meta.bypassCooldown || meta.role === 'hq' || meta.role === 'recon');

    // Rule 1: NEVER cut an active voice mid-sentence! Queue priority HQ/BDA/Demo lines instead.
    if (this.isBusy()) {
      if (!isPriority) {
        return false;
      }
      if (this.activeClipId === clipId || this.pendingQueue.some((q) => q.clipId === clipId)) {
        return true;
      }
      const resolvedTtl = Number.isFinite(ttlMs) ? Math.max(100, ttlMs) : null;
      const item = {
        clipId,
        lang,
        autoBattleSpeed,
        isDemo,
        volume,
        onSubtitle,
        queuedAtMs: now,
        ttlMs: resolvedTtl,
        priority: isCritical ? 2 : 1
      };
      if (isDemo) {
        // Demo scenes preserve exact chronological narrative order without cutting the active clip
        this.pendingQueue.push(item);
      } else {
        // Priority HQ / BDA lines jump ahead of lower-priority pending items
        const insertIdx = this.pendingQueue.findIndex((q) => q.priority < item.priority);
        if (insertIdx === -1) this.pendingQueue.push(item);
        else this.pendingQueue.splice(insertIdx, 0, item);
      }
      if (this.pendingQueue.length > 4) {
        this.pendingQueue.length = 4;
      }
      return true;
    }

    // Rule 2: >= 3.5s cooldown between routine unit barks
    if (!isDemo && !meta.bypassCooldown) {
      const sinceStart = now - this.lastUnitBarkStartMs;
      const sinceEnd = now - this.lastUnitBarkEndMs;
      if (sinceStart < this.cooldownMs || sinceEnd < this.cooldownMs) {
        return false;
      }
    }

    return this._startPlaybackNow(clipId, { lang, isDemo, volume, onSubtitle, meta });
  }

  _startPlaybackNow(clipId, { lang = 'ru', isDemo = false, volume = DEFAULT_RADIO_VOLUME, onSubtitle = null, meta = null } = {}) {
    const m = meta || RADIO_CLIP_META[clipId];
    if (!m) return false;
    const now = this._nowMs();
    const safeLang = lang === 'en' ? 'en' : 'ru';
    const audioClipId = m.audioClipId || clipId;
    const url = `./assets/audio/radio/${safeLang}/${audioClipId}.mp3`;
    const callsign = safeLang === 'en' ? m.csEn : m.csRu;
    const text = stripDuplicateRadioPrefix(callsign, safeLang === 'en' ? m.en : m.ru);

    const myToken = ++this._token;
    this.activeClipId = clipId;
    if (!isDemo && !m.bypassCooldown) {
      this.lastUnitBarkStartMs = now;
    }
    const histEntry = {
      clipId,
      lang: safeLang,
      url,
      callsign,
      text,
      startedAtMs: now,
      endedAtMs: null,
      interrupted: false
    };
    this.playHistory.push(histEntry);

    if (typeof onSubtitle === 'function' && !isDemo) {
      onSubtitle(callsign, text);
    }

    soundEngine.playRadioClipUrl(url, { volume }).then(() => {
      if (this._token !== myToken) return;
      const endedAt = this._nowMs();
      histEntry.endedAtMs = endedAt;
      this.activeClipId = null;
      if (!isDemo && !m.bypassCooldown) {
        this.lastUnitBarkEndMs = endedAt;
      }
      if (this.pendingQueue.length > 0) {
        this._clearGapTimer();
        this._gapTimer = setTimeout(() => {
          this._gapTimer = null;
          if (this._token !== myToken || this.activeClipId !== null) return;
          const nowDeq = this._nowMs();
          let next = null;
          while (this.pendingQueue.length > 0) {
            const cand = this.pendingQueue.shift();
            if (!cand) continue;
            // Drop stale combat pre-fire/shot commands once their TTL (e.g. 1100 ms) has expired
            if (cand.ttlMs && cand.queuedAtMs != null && nowDeq - cand.queuedAtMs > cand.ttlMs) {
              continue;
            }
            next = cand;
            break;
          }
          if (!next) return;
          if (soundEngine.getAudioMode() !== 'all' || soundEngine.isMuted()) {
            this.pendingQueue = [];
            return;
          }
          this._startPlaybackNow(next.clipId, next);
        }, this.airGapMs);
      }
    });

    return true;
  }
}

export const radioQueue = new RadioQueue();
if (typeof window !== 'undefined') {
  window.__gzRadioQueue = radioQueue;
}
