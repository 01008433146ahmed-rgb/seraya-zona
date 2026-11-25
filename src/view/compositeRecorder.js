// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Composite 1280x720 @ 15fps HUD Video Recorder + WebM Duration Fix
// Zero external dependencies. Captures 3D WebGL + 2D overlay + live HUD panels +
// yellow crosshair mouse cursor into a compact <= 10 MB / 2-min WebM recording
// with a valid IEEE-754 float64 EBML Duration element in the Segment Info header.
// ═══════════════════════════════════════════════════════════════════════════

import { getAliveUnits, getSelectedUnit } from '../core/state.js';
import { getUnitType, getScenarioById } from '../core/config.js';
import { t } from '../i18n.js';

const REC_WIDTH = 1280;
const REC_HEIGHT = 720;
const REC_FPS = 15;
const REC_FRAME_INTERVAL_MS = 1000 / REC_FPS;
const REC_VIDEO_BPS = 620_000;
const REC_AUDIO_BPS = 64_000;

function readEbmlVint(bytes, offset, isId = false) {
  if (offset >= bytes.length) return null;
  const first = bytes[offset];
  if (first === 0) return null;
  let len = 1;
  let mask = 0x80;
  while (len <= 8 && (first & mask) === 0) {
    mask >>= 1;
    len++;
  }
  if (len > 8 || offset + len > bytes.length) return null;
  let value = isId ? first : (first & (mask - 1));
  let allOnes = !isId && (first & (mask - 1)) === (mask - 1);
  for (let i = 1; i < len; i++) {
    const b = bytes[offset + i];
    value = value * 256 + b;
    if (b !== 0xff) allOnes = false;
  }
  return { value, length: len, unknown: !isId && allOnes };
}

function encodeEbmlSizeVint(val, fixedLen = null) {
  let len = fixedLen || 1;
  if (!fixedLen) {
    while (len < 8 && val >= Math.pow(2, 7 * len) - 1) {
      len++;
    }
  }
  const out = new Uint8Array(len);
  let v = val;
  for (let i = len - 1; i >= 0; i--) {
    out[i] = v & 0xff;
    v = Math.floor(v / 256);
  }
  out[0] |= 1 << (8 - len);
  return out;
}

function readUintBE(bytes, offset, length) {
  let v = 0;
  for (let i = 0; i < length; i++) {
    v = v * 256 + bytes[offset + i];
  }
  return v;
}

/**
 * Pure-JS WebM EBML Duration patcher:
 * Inserts or replaces the float64 Duration element (ID 0x4489) inside Segment -> Info (ID 0x1549A966)
 * so ffprobe / browsers / Telegram / Discord always read a valid finite duration (NEVER N/A / Infinity!).
 */
export function patchWebmDurationBuffer(arrayBuffer, durationMs) {
  const safeMs = Math.max(100, Number(durationMs) || 100);
  const src = new Uint8Array(arrayBuffer);
  if (src.length < 32) return src;

  // 1. Walk top-level elements to locate Segment (0x18538067)
  let pos = 0;
  let segHeaderStart = -1;
  let segSizeOffset = -1;
  let segSizeInfo = null;
  let segDataStart = -1;
  let segDataEnd = src.length;

  while (pos < src.length - 4) {
    const id = readEbmlVint(src, pos, true);
    if (!id) break;
    const sz = readEbmlVint(src, pos + id.length, false);
    if (!sz) break;
    const dataStart = pos + id.length + sz.length;
    if (id.value === 0x18538067) {
      segHeaderStart = pos;
      segSizeOffset = pos + id.length;
      segSizeInfo = sz;
      segDataStart = dataStart;
      segDataEnd = sz.unknown ? src.length : Math.min(src.length, dataStart + sz.value);
      break;
    }
    if (sz.unknown) break;
    pos = dataStart + sz.value;
  }

  if (segHeaderStart < 0 || segDataStart < 0) return src;

  // 2. Walk Segment children to locate Info (0x1549A966)
  let cPos = segDataStart;
  let infoStart = -1;
  let infoDataStart = -1;
  let infoDataEnd = -1;

  while (cPos < segDataEnd - 4) {
    const cid = readEbmlVint(src, cPos, true);
    if (!cid) break;
    const csz = readEbmlVint(src, cPos + cid.length, false);
    if (!csz) break;
    const cDataStart = cPos + cid.length + csz.length;
    if (cid.value === 0x1549a966) {
      infoStart = cPos;
      infoDataStart = cDataStart;
      infoDataEnd = csz.unknown ? segDataEnd : Math.min(segDataEnd, cDataStart + csz.value);
      break;
    }
    if (cid.value === 0x1f43b675 || csz.unknown) {
      // Reached first Cluster without finding Info
      break;
    }
    cPos = cDataStart + csz.value;
  }

  if (infoStart < 0 || infoDataStart < 0 || infoDataEnd <= infoDataStart) {
    return src;
  }

  // 3. Parse Info children to read TimecodeScale (0x2AD7B1, default 1_000_000 ns) and strip any old Duration (0x4489)
  let timecodeScaleNs = 1_000_000;
  const keptChunks = [];
  let iPos = infoDataStart;
  while (iPos < infoDataEnd) {
    const eid = readEbmlVint(src, iPos, true);
    if (!eid) break;
    const esz = readEbmlVint(src, iPos + eid.length, false);
    if (!esz || esz.unknown) break;
    const elemEnd = Math.min(infoDataEnd, iPos + eid.length + esz.length + esz.value);
    if (eid.value === 0x2ad7b1 && esz.value > 0 && esz.value <= 8) {
      const parsedScale = readUintBE(src, iPos + eid.length + esz.length, esz.value);
      if (parsedScale > 0) timecodeScaleNs = parsedScale;
    }
    if (eid.value !== 0x4489) {
      keptChunks.push(src.subarray(iPos, elemEnd));
    }
    iPos = elemEnd;
  }

  // 4. Construct fresh 11-byte EBML Duration element (ID 0x4489, VINT size 0x88 = 8, IEEE754 float64 BE)
  const durationTicks = (safeMs * 1_000_000) / timecodeScaleNs;
  const durElem = new Uint8Array(11);
  durElem[0] = 0x44;
  durElem[1] = 0x89;
  durElem[2] = 0x88;
  new DataView(durElem.buffer).setFloat64(3, durationTicks, false);

  let newInfoPayloadLen = durElem.length;
  for (let k = 0; k < keptChunks.length; k++) newInfoPayloadLen += keptChunks[k].length;

  const newInfoSizeVint = encodeEbmlSizeVint(newInfoPayloadLen);
  const newInfoBlockLen = 4 + newInfoSizeVint.length + newInfoPayloadLen;
  const oldInfoBlockLen = infoDataEnd - infoStart;
  const deltaBytes = newInfoBlockLen - oldInfoBlockLen;

  // 5. Reassemble WebM buffer cleanly
  const out = new Uint8Array(src.length + deltaBytes);
  out.set(src.subarray(0, infoStart), 0);

  let w = infoStart;
  out[w++] = 0x15;
  out[w++] = 0x49;
  out[w++] = 0xa9;
  out[w++] = 0x66;
  out.set(newInfoSizeVint, w);
  w += newInfoSizeVint.length;
  for (let k = 0; k < keptChunks.length; k++) {
    out.set(keptChunks[k], w);
    w += keptChunks[k].length;
  }
  out.set(durElem, w);
  w += durElem.length;
  out.set(src.subarray(infoDataEnd), w);

  // If Segment had an explicit finite size (non-unknown), adjust its VINT value in-place preserving byte width
  if (segSizeInfo && !segSizeInfo.unknown && deltaBytes !== 0) {
    const updatedSegSize = segSizeInfo.value + deltaBytes;
    const maxForWidth = Math.pow(2, 7 * segSizeInfo.length) - 2;
    if (updatedSegSize > 0 && updatedSegSize <= maxForWidth) {
      const patchedSegVint = encodeEbmlSizeVint(updatedSegSize, segSizeInfo.length);
      out.set(patchedSegVint, segSizeOffset);
    }
  }

  return out;
}

export async function patchWebmDurationBlob(blob, durationMs) {
  try {
    const ab = await blob.arrayBuffer();
    const patched = patchWebmDurationBuffer(ab, durationMs);
    return new Blob([patched], { type: blob.type || 'video/webm' });
  } catch (err) {
    console.warn('[CompositeRecorder] WebM duration patch skipped:', err);
    return blob;
  }
}

function roundRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export class CompositeHudRecorder {
  constructor() {
    this._canvas = null;
    this._ctx = null;
    this._recorder = null;
    this._stream = null;
    this._chunks = [];
    this._active = false;
    this._startedAt = 0;
    this._lastFrameMs = 0;
    this._frameCount = 0;
    this._cursorNorm = { x: 0.5, y: 0.5, visible: false };
    this._fallbackTimer = null;
    this._lastContextProvider = null;
  }

  get active() {
    return this._active;
  }

  setCursorPosition(normX, normY, visible = true) {
    if (!Number.isFinite(normX) || !Number.isFinite(normY)) return;
    this._cursorNorm.x = Math.max(0, Math.min(1, normX));
    this._cursorNorm.y = Math.max(0, Math.min(1, normY));
    this._cursorNorm.visible = Boolean(visible);
  }

  _ensureCanvas() {
    if (!this._canvas && typeof document !== 'undefined') {
      this._canvas = document.createElement('canvas');
      this._canvas.width = REC_WIDTH;
      this._canvas.height = REC_HEIGHT;
      this._ctx = this._canvas.getContext('2d', { alpha: false });
    }
    return this._canvas;
  }

  start({ audioStream = null, getContext, onTick, onFinish }) {
    if (this._active) return false;
    if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') return false;
    const cv = this._ensureCanvas();
    if (!cv || typeof cv.captureStream !== 'function') return false;

    this._lastContextProvider = getContext || null;
    this._chunks = [];
    this._frameCount = 0;
    this._lastFrameMs = 0;
    this._startedAt = Date.now();

    // Paint initial frame before starting captureStream so the stream immediately carries valid pixels
    if (typeof getContext === 'function') {
      this.renderCompositeFrame(getContext(), true);
    }

    const videoStream = cv.captureStream(REC_FPS);
    const tracks = [...videoStream.getVideoTracks()];
    if (audioStream && typeof audioStream.getAudioTracks === 'function') {
      for (const at of audioStream.getAudioTracks()) tracks.push(at);
    }
    const mixedStream = new MediaStream(tracks);
    const candidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm'
    ];
    const mimeType = candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
    const recOpts = {
      videoBitsPerSecond: REC_VIDEO_BPS,
      audioBitsPerSecond: REC_AUDIO_BPS
    };
    if (mimeType) recOpts.mimeType = mimeType;

    const recorder = new MediaRecorder(mixedStream, recOpts);
    this._recorder = recorder;
    this._stream = videoStream;
    this._active = true;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) this._chunks.push(ev.data);
    };

    recorder.onstop = async () => {
      const durationMs = Math.max(250, Date.now() - this._startedAt);
      this._active = false;
      if (this._fallbackTimer) {
        clearInterval(this._fallbackTimer);
        this._fallbackTimer = null;
      }
      const blobType = recorder.mimeType || mimeType || 'video/webm';
      const rawBlob = new Blob(this._chunks, { type: blobType });
      const patchedBlob = await patchWebmDurationBlob(rawBlob, durationMs);
      for (const tr of videoStream.getTracks()) {
        try { tr.stop(); } catch {}
      }
      this._recorder = null;
      this._stream = null;
      if (typeof onFinish === 'function') {
        onFinish({
          blob: patchedBlob,
          size: patchedBlob.size,
          type: patchedBlob.type || blobType,
          chunksCount: this._chunks.length,
          durationSec: durationMs / 1000,
          frames: this._frameCount,
          width: REC_WIDTH,
          height: REC_HEIGHT,
          fps: REC_FPS
        });
      }
    };

    recorder.start(250);

    // Steady 15fps heartbeat in case rAF is throttled + 500ms UI timer tick
    this._fallbackTimer = setInterval(() => {
      if (!this._active) return;
      if (typeof onTick === 'function') {
        onTick(Math.floor((Date.now() - this._startedAt) / 1000));
      }
      if (typeof this._lastContextProvider === 'function' && performance.now() - this._lastFrameMs >= REC_FRAME_INTERVAL_MS * 1.4) {
        this.renderCompositeFrame(this._lastContextProvider(), true);
      }
    }, 100);

    return true;
  }

  stop() {
    if (!this._recorder || this._recorder.state !== 'recording') return false;
    try {
      this._recorder.stop();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Called synchronously right after `renderer.render(...)` inside the main rAF loop
   * so WebGL backbuffer pixels are captured before presentation swap, throttled to 15 fps.
   */
  renderCompositeFrame(ctxData, force = false) {
    if (!this._active && !force) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!force && now - this._lastFrameMs < REC_FRAME_INTERVAL_MS - 2) return;
    this._lastFrameMs = now;

    const cv = this._ensureCanvas();
    const ctx = this._ctx;
    if (!cv || !ctx) return;

    const { state, uiState, renderer, canvas3d, canvas2d } = ctxData || {};
    const W = REC_WIDTH;
    const H = REC_HEIGHT;

    ctx.save();
    ctx.fillStyle = '#070d14';
    ctx.fillRect(0, 0, W, H);

    // 1. Copy 3D WebGL battlefield canvas + 2D projected HUD canvas (unit markers, HP bars, fire fan rays!)
    const drawLayer = (el) => {
      if (!el || el.width <= 0 || el.height <= 0) return;
      if (el.classList?.contains('hidden')) return;
      try {
        ctx.drawImage(el, 0, 0, W, H);
      } catch {
        // ignore transient resize frame
      }
    };
    drawLayer(canvas3d);
    drawLayer(canvas2d);

    const lang = state?.lang || 'ru';

    // 2. Top Tactical Command Bar (Turn, Force Count, Active Side, Mode, REC Timer)
    ctx.fillStyle = 'rgba(8, 14, 22, 0.90)';
    ctx.fillRect(0, 0, W, 44);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.fillRect(0, 43, W, 1.5);

    const sc = state?.scenario || (state?.scenarioId ? getScenarioById(state.scenarioId) : null);
    const scName = sc?.nameKey ? t(lang, sc.nameKey) : (state?.scenarioId || 'GREY ZONE 2026');
    const pAlive = state ? getAliveUnits(state, 'player').filter((u) => u.typeId !== 'hq_bunker' && u.typeId !== 'for').length : 0;
    const eAlive = state ? getAliveUnits(state, 'enemy').filter((u) => u.typeId !== 'hq_bunker' && u.typeId !== 'for').length : 0;
    const turnNum = state?.turn || 1;
    const isEnemyTurn = state?.activeTeam === 'enemy' || Boolean(uiState?.aiRunning);
    const modeTxt = uiState?.autoBattleActive
      ? (lang === 'en' ? 'AUTO-BATTLE' : 'АВТОБОЙ')
      : (lang === 'en' ? 'MANUAL 3D' : 'РУЧНОЙ 3D');

    ctx.font = '800 14px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#e2e8f0';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`GREY ZONE 2026  •  ${scName}`, 16, 22);

    // Turn pill
    const turnLbl = lang === 'en' ? `TURN ${turnNum}` : `ХОД ${turnNum}`;
    roundRect(ctx, 415, 9, 96, 26, 5);
    ctx.fillStyle = 'rgba(15, 34, 52, 0.95)';
    ctx.fill();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.font = '800 13px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#7dd3fc';
    ctx.textAlign = 'center';
    ctx.fillText(turnLbl, 463, 22.5);

    // Force Balance pill
    roundRect(ctx, 524, 9, 246, 26, 5);
    ctx.fillStyle = 'rgba(12, 19, 30, 0.94)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.stroke();
    ctx.font = '700 12.5px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#34d399';
    ctx.textAlign = 'right';
    ctx.fillText(lang === 'en' ? `BLUE: ${pAlive}` : `СИЛЫ: ${pAlive}`, 636, 22.5);
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'center';
    ctx.fillText('vs', 648, 22.5);
    ctx.fillStyle = '#f87171';
    ctx.textAlign = 'left';
    ctx.fillText(lang === 'en' ? `RED: ${eAlive}` : `ВРАГ: ${eAlive}`, 660, 22.5);

    // Active Side + Mode pill
    const sideLbl = isEnemyTurn
      ? (lang === 'en' ? 'ENEMY TURN' : 'ХОД ПРОТИВНИКА')
      : (lang === 'en' ? 'YOUR TURN' : 'ВАШ ХОД');
    roundRect(ctx, 786, 9, 276, 26, 5);
    ctx.fillStyle = isEnemyTurn ? 'rgba(127, 29, 29, 0.92)' : 'rgba(6, 78, 59, 0.90)';
    ctx.fill();
    ctx.strokeStyle = isEnemyTurn ? '#f87171' : '#34d399';
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    ctx.fillText(`${sideLbl}  |  ${modeTxt}`, 924, 22.5);

    // REC timer badge (top-right)
    const elapsedSec = Math.max(0, Math.floor((Date.now() - this._startedAt) / 1000));
    const mm = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
    const ss = String(elapsedSec % 60).padStart(2, '0');
    roundRect(ctx, W - 122, 9, 108, 26, 5);
    ctx.fillStyle = 'rgba(153, 27, 27, 0.95)';
    ctx.fill();
    ctx.strokeStyle = '#fca5a5';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 13px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`● REC ${mm}:${ss}`, W - 68, 22.5);

    // 3. Selected Unit Card & Action Buttons (bottom-left)
    const sel = state ? getSelectedUnit(state) : null;
    if (sel && sel.alive) {
      const def = getUnitType(sel.typeId);
      const uName = def ? t(lang, def.nameKey) : sel.typeId;
      const cx = 14;
      const cy = H - 152;
      const cw = 336;
      const ch = 138;
      roundRect(ctx, cx, cy, cw, ch, 8);
      ctx.fillStyle = 'rgba(9, 15, 24, 0.92)';
      ctx.fill();
      ctx.strokeStyle = sel.team === 'player' ? 'rgba(45, 212, 191, 0.80)' : 'rgba(248, 113, 113, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.font = '800 14px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(uName, cx + 12, cy + 10);

      // HP Bar
      const hpFrac = Math.max(0, Math.min(1, (sel.hp || 0) / Math.max(1, sel.maxHp || 100)));
      ctx.fillStyle = 'rgba(30, 41, 59, 0.95)';
      roundRect(ctx, cx + 12, cy + 34, 192, 12, 3);
      ctx.fill();
      ctx.fillStyle = hpFrac > 0.45 ? '#34d399' : '#f59e0b';
      roundRect(ctx, cx + 12, cy + 34, Math.max(4, Math.round(192 * hpFrac)), 12, 3);
      ctx.fill();

      ctx.font = '700 12px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(`HP ${Math.round(sel.hp || 0)}/${Math.round(sel.maxHp || 0)}`, cx + 212, cy + 33);

      const apStr = `${lang === 'en' ? 'AP' : 'ОД'}: ${sel.ap || 0}/${sel.maxAp || def?.ap || 0}`;
      const ammoStr = sel.maxAmmo ? `  •  ${lang === 'en' ? 'AMMO' : 'БК'}: ${sel.ammo ?? 0}/${sel.maxAmmo}` : '';
      const statusBits = [];
      if (sel.suppressed) statusBits.push(lang === 'en' ? '⚡SUPP' : '⚡ПОДАВЛ');
      if (sel.overwatchReady) statusBits.push(lang === 'en' ? '👁OW' : '👁ПЕРЕХВ');
      if (sel.armorShielded) statusBits.push(lang === 'en' ? '🛡SHIELD' : '🛡БРОНЯ');
      ctx.fillStyle = '#7dd3fc';
      ctx.fillText(`${apStr}${ammoStr}${statusBits.length ? '  ' + statusBits.join(' ') : ''}`, cx + 12, cy + 56);

      // Action Buttons Row
      const actBtns = [];
      actBtns.push({ label: lang === 'en' ? 'Move' : 'Движение', active: (sel.ap || 0) >= 1 });
      if ((def?.damage || 0) > 0) {
        actBtns.push({ label: lang === 'en' ? 'Fire' : 'Огонь', active: !sel.acted && (sel.ap || 0) >= 2 && (sel.ammo == null || sel.ammo > 0) });
      }
      if (sel.typeId === 'mor' || sel.typeId === 'inf' || sel.typeId === 'ass') {
        actBtns.push({ label: lang === 'en' ? 'Smoke' : 'Дым', active: !sel.acted && !(sel.smokeCooldown > 0) && (sel.ap || 0) >= 1 });
      }
      actBtns.push({ label: lang === 'en' ? 'End Turn' : 'Конец хода', active: !isEnemyTurn });
      let bx = cx + 12;
      const by = cy + 92;
      ctx.font = '700 11.5px system-ui, -apple-system, sans-serif';
      for (let bi = 0; bi < actBtns.length && bx < cx + cw - 54; bi++) {
        const ab = actBtns[bi];
        const bw = Math.min(92, Math.ceil(ctx.measureText(ab.label).width) + 18);
        roundRect(ctx, bx, by, bw, 30, 5);
        ctx.fillStyle = ab.active ? 'rgba(15, 118, 110, 0.85)' : 'rgba(30, 41, 59, 0.72)';
        ctx.fill();
        ctx.strokeStyle = ab.active ? '#2dd4bf' : '#475569';
        ctx.lineWidth = 1.1;
        ctx.stroke();
        ctx.fillStyle = ab.active ? '#f0fdfa' : '#94a3b8';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(ab.label, bx + bw * 0.5, by + 15.5);
        bx += bw + 6;
      }
    }

    // 4. Last 4 Combat Log Entries (bottom-right)
    const rawLog = Array.isArray(uiState?.combatLog) ? uiState.combatLog.slice(-4) : [];
    const lx = W - 446;
    const ly = H - 134;
    const lw = 432;
    const lh = 120;
    roundRect(ctx, lx, ly, lw, lh, 8);
    ctx.fillStyle = 'rgba(9, 15, 24, 0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.42)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.font = '800 11px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(lang === 'en' ? 'COMBAT LOG' : 'БОЕВОЙ ЛОГ', lx + 12, ly + 8);
    ctx.font = '600 11.5px system-ui, -apple-system, sans-serif';
    for (let li = 0; li < rawLog.length; li++) {
      const ev = rawLog[li];
      const rp = { ...(ev?.params || {}) };
      if (rp.targetKey) rp.target = t(lang, rp.targetKey);
      if (rp.unitKey) rp.unit = t(lang, rp.unitKey);
      if (rp.detailKey) rp.detail = t(lang, rp.detailKey);
      else if (rp.badgeKey) rp.detail = t(lang, rp.badgeKey);
      if (rp.badgeKey) rp.badge = t(lang, rp.badgeKey);
      if (rp.dirKey) rp.dir = t(lang, rp.dirKey);
      if (rp.attacker && String(rp.attacker).includes('.')) rp.attacker = t(lang, rp.attacker);
      if (rp.target && String(rp.target).includes('.')) rp.target = t(lang, rp.target);
      const rawLine = ev?.key ? t(lang, ev.key, rp) : (ev?.text || '');
      const lineTxt = String(rawLine)
        .replace(/\s*\(\{?(?:badge|detail|tag)\}?\)?\s*$/i, '')
        .replace(/\s*\{[a-zA-Z0-9_]+\}\s*/g, ' ')
        .trim();
      const formatted = `T${ev?.turn || turnNum}: ${lineTxt}`.slice(0, 62);
      ctx.fillStyle = ev?.isTurningPoint ? '#fde047' : '#e2e8f0';
      ctx.fillText(formatted, lx + 12, ly + 27 + li * 22);
    }

    // 5. Threat / Tooltip Pill near cursor (if active)
    const snap = renderer?._lastTelemetrySnapshot || null;
    const cursorX = Math.round(this._cursorNorm.x * W);
    const cursorY = Math.round(this._cursorNorm.y * H);
    const pillTxt = snap?.incomingFirePill || snap?.overwatchTooltip || snap?.armorShieldTooltip || '';
    if (pillTxt && this._cursorNorm.visible) {
      ctx.font = '800 12px system-ui, -apple-system, sans-serif';
      const pw = Math.ceil(ctx.measureText(pillTxt).width) + 20;
      const ph = 24;
      const px = Math.max(12, Math.min(W - pw - 12, cursorX - pw * 0.5));
      const py = Math.max(52, Math.min(H - ph - 16, cursorY - 38));
      const isSafe = pillTxt.includes('✓');
      roundRect(ctx, px, py, pw, ph, 5);
      ctx.fillStyle = isSafe ? 'rgba(6, 52, 32, 0.95)' : 'rgba(92, 14, 14, 0.96)';
      ctx.fill();
      ctx.strokeStyle = isSafe ? '#34d399' : '#fb7185';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = isSafe ? '#a7f3d0' : '#fecaca';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pillTxt, px + pw * 0.5, py + ph * 0.5 + 0.5);
    }

    // 6. Victory / Defeat Banner when battle ended
    if (state?.over) {
      const isWin = state.winner === 'player';
      const isDraw = state.winner === 'draw';
      const title = t(lang, isDraw ? 'gameover.draw' : isWin ? 'gameover.victory' : 'gameover.defeat');
      const bw = 460;
      const bh = 112;
      const bx = (W - bw) * 0.5;
      const by = (H - bh) * 0.5 - 30;
      roundRect(ctx, bx, by, bw, bh, 12);
      ctx.fillStyle = 'rgba(8, 13, 22, 0.94)';
      ctx.fill();
      ctx.strokeStyle = isWin ? '#facc15' : (isDraw ? '#38bdf8' : '#ef4444');
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.font = '900 32px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = isWin ? '#facc15' : (isDraw ? '#38bdf8' : '#f87171');
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(title, W * 0.5, by + 40);
      ctx.font = '700 14px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#e2e8f0';
      const st = state.stats || {};
      ctx.fillText(
        t(lang, 'gameover.stats_line', {
          kills: st.playerKills || 0,
          losses: st.enemyKills || 0,
          shots: st.shotsFired || 0,
          jammed: st.dronesJammed || 0
        }),
        W * 0.5,
        by + 82
      );
    }

    // 7. Crisp Yellow Mouse Cursor Ring + Crosshair (ALWAYS unmistakable in playback!)
    if (this._cursorNorm.visible) {
      ctx.save();
      ctx.translate(cursorX, cursorY);
      // Dark outer halo for contrast on bright roads/sky
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
      ctx.lineWidth = 4.6;
      ctx.beginPath();
      ctx.arc(0, 0, 12, 0, Math.PI * 2);
      ctx.stroke();
      // Bright yellow ring
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(0, 0, 12, 0, Math.PI * 2);
      ctx.stroke();
      // Crosshair ticks + center dot
      ctx.beginPath();
      ctx.moveTo(-18, 0); ctx.lineTo(-7, 0);
      ctx.moveTo(7, 0); ctx.lineTo(18, 0);
      ctx.moveTo(0, -18); ctx.lineTo(0, -7);
      ctx.moveTo(0, 7); ctx.lineTo(0, 18);
      ctx.stroke();
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
    this._frameCount++;
  }
}
