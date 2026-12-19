// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Unified Platform Bridge (VK Play Web + Tauri v2 Windows)
// Features:
//   - Auto-detects runtime: 'vkplay-web' (VK Bridge iframe), 'tauri-desktop' (Tauri v2), 'web-standalone'
//   - Chunked Cloud Storage strictly respecting VK Storage 4000-byte per-key limit
//   - Deterministic LZ-RLE + UTF-8 Base64URL compression, CRC32 integrity verification,
//     and automatic rollback to mirrored backup slot (_bak) on corrupted/missing chunk
//   - VK Play moderation compliance: instant pause + AudioContext suspend on
//     visibilitychange/blur, resume on focus, disabled contextmenu & canvas scroll lock
// ═══════════════════════════════════════════════════════════════════════

export type PlatformRuntime = 'vkplay-web' | 'tauri-desktop' | 'web-standalone';

export interface VkBridgeLike {
  send(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>;
}

export interface StorageBackend {
  get(keys: string[]): Promise<Record<string, string>>;
  set(key: string, value: string): Promise<void>;
}

export interface SaveMeta {
  v: number;
  codec: 'rle-b64u' | 'raw-b64u';
  chunks: number;
  crc32: string;
  rawLen: number;
  seq: number;
}

export interface LoadResult<T = unknown> {
  ok: boolean;
  data: T | null;
  recoveredFromBackup: boolean;
  error?: string;
}

export interface ModerationGuardOptions {
  onPause?: (reason: 'visibilitychange' | 'blur') => void;
  onResume?: (reason: 'visibilitychange' | 'focus') => void;
  getAudioContexts?: () => ReadonlyArray<{ state?: string; suspend?: () => Promise<void>; resume?: () => Promise<void> }>;
  lockElement?: HTMLElement | null;
}

export const VK_STORAGE_CHUNK_MAX_BYTES = 4000;
export const VK_STORAGE_RATE_LIMIT_MS = 350;
const SCHEMA_VERSION = 2;

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ── Deterministic CRC32 (IEEE 802.3 polynomial 0xEDB88320) ───────────────

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function crc32Bytes(bytes: Uint8Array): string {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0');
}

export function crc32String(text: string): string {
  return crc32Bytes(new TextEncoder().encode(text));
}

// ── Compact Base64URL + Lightweight LZ77 Byte Compressor (Zero Deps) ─────

export function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  const step = 0x4000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  const b64 = btoa(bin);
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(b64u: string): Uint8Array {
  const pad = b64u.length % 4 === 0 ? '' : '='.repeat(4 - (b64u.length % 4));
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/') + pad;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Simple deterministic LZ-style byte compression (window=255, minMatch=4)
 * for compact JSON saves in VK Storage without relying on async streams.
 */
export function compressBytes(input: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  const n = input.length;
  while (i < n) {
    let bestLen = 0;
    let bestDist = 0;
    const winStart = Math.max(0, i - 255);
    const maxLen = Math.min(255, n - i);
    if (maxLen >= 4) {
      for (let j = i - 1; j >= winStart; j--) {
        if (input[j] !== input[i]) continue;
        let l = 1;
        while (l < maxLen && input[j + l] === input[i + l]) l++;
        if (l > bestLen && l >= 4) {
          bestLen = l;
          bestDist = i - j;
          if (bestLen === maxLen) break;
        }
      }
    }
    if (bestLen >= 4) {
      // Tag 0xFF, dist (1..255), len (4..255)
      out.push(0xff, bestDist, bestLen);
      i += bestLen;
    } else {
      const b = input[i];
      if (b === 0xff) {
        out.push(0xff, 0x00); // Escaped literal 0xFF
      } else {
        out.push(b);
      }
      i++;
    }
  }
  return new Uint8Array(out);
}

export function decompressBytes(input: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  const n = input.length;
  while (i < n) {
    const b = input[i++];
    if (b === 0xff) {
      if (i >= n) throw new Error('Corrupted compressed stream (truncated escape)');
      const dist = input[i++];
      if (dist === 0) {
        out.push(0xff);
      } else {
        if (i >= n) throw new Error('Corrupted compressed stream (truncated match len)');
        const len = input[i++];
        const start = out.length - dist;
        if (start < 0) throw new Error('Corrupted compressed stream (invalid back-reference)');
        for (let k = 0; k < len; k++) {
          out.push(out[start + k]);
        }
      }
    } else {
      out.push(b);
    }
  }
  return new Uint8Array(out);
}

// ── Runtime Detection & Storage Adapters ─────────────────────────────────

interface GlobalEnv {
  vkBridge?: VkBridgeLike;
  __TAURI_INTERNALS__?: unknown;
  __TAURI__?: unknown;
  location?: { search?: string };
  indexedDB?: IDBFactory;
  localStorage?: Storage;
}

function createMemoryKvStore(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const map = new Map<string, string>();
  return {
    getItem(k: string): string | null {
      return map.has(k) ? map.get(k)! : null;
    },
    setItem(k: string, v: string): void {
      map.set(String(k), String(v));
    },
    removeItem(k: string): void {
      map.delete(String(k));
    }
  };
}

const _sharedMemLocal = createMemoryKvStore();
const _sharedMemSession = createMemoryKvStore();

export function getSafeLocalStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  if (typeof window === 'undefined') return _sharedMemLocal;
  try {
    const store = window.localStorage;
    if (!store || typeof store.getItem !== 'function' || typeof store.setItem !== 'function') return _sharedMemLocal;
    const probe = '__gz2026_storage_probe__';
    store.setItem(probe, '1');
    store.removeItem(probe);
    return store;
  } catch {
    return _sharedMemLocal;
  }
}

export function getSafeSessionStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  if (typeof window === 'undefined') return _sharedMemSession;
  try {
    const store = window.sessionStorage;
    if (!store || typeof store.getItem !== 'function' || typeof store.setItem !== 'function') return _sharedMemSession;
    const probe = '__gz2026_storage_probe__';
    store.setItem(probe, '1');
    store.removeItem(probe);
    return store;
  } catch {
    return _sharedMemSession;
  }
}

export function detectPlatformRuntime(env: GlobalEnv = (typeof window !== 'undefined' ? (window as unknown as GlobalEnv) : {})): PlatformRuntime {
  try {
    if (env.__TAURI_INTERNALS__ || env.__TAURI__) {
      return 'tauri-desktop';
    }
    const search = env.location?.search || '';
    if (env.vkBridge || /(?:^|[?&])vk_(?:app_id|user_id|platform)=/i.test(search)) {
      return 'vkplay-web';
    }
  } catch {
    // Restricted sandbox frame fallback
  }
  return 'web-standalone';
}

export class MemoryStorageBackend implements StorageBackend {
  private map = new Map<string, string>();
  async get(keys: string[]): Promise<Record<string, string>> {
    const res: Record<string, string> = {};
    for (const k of keys) {
      if (this.map.has(k)) res[k] = this.map.get(k)!;
    }
    return res;
  }
  async set(key: string, value: string): Promise<void> {
    if (new TextEncoder().encode(value).byteLength > VK_STORAGE_CHUNK_MAX_BYTES) {
      throw new Error(`Storage chunk exceeds ${VK_STORAGE_CHUNK_MAX_BYTES} bytes for key=${key}`);
    }
    this.map.set(key, value);
  }
  // Exposed for corruption/recovery regression tests
  _corruptKeyForTest(key: string, badValue: string): void {
    this.map.set(key, badValue);
  }
  _keys(): string[] {
    return [...this.map.keys()];
  }
}

class VkStorageBackend implements StorageBackend {
  public readonly bridge: VkBridgeLike;
  public readonly rateLimitMs: number;
  private _writeQueue: Promise<void> = Promise.resolve();
  private _lastSetFinishedMs = 0;

  constructor(bridge: VkBridgeLike, options: { rateLimitMs?: number } = {}) {
    this.bridge = bridge;
    const rl = Number(options.rateLimitMs);
    this.rateLimitMs = Number.isFinite(rl) && rl >= 0 ? rl : VK_STORAGE_RATE_LIMIT_MS;
  }

  async get(keys: string[]): Promise<Record<string, string>> {
    const resp = await this.bridge.send('VKWebAppStorageGet', { keys });
    const out: Record<string, string> = {};
    const list = (resp?.keys as Array<{ key: string; value: string }>) || [];
    for (const item of list) {
      if (item && typeof item.key === 'string' && typeof item.value === 'string' && item.value.length > 0) {
        out[item.key] = item.value;
      }
    }
    return out;
  }

  async set(key: string, value: string): Promise<void> {
    if (new TextEncoder().encode(value).byteLength > VK_STORAGE_CHUNK_MAX_BYTES) {
      throw new Error(`VK Storage limit exceeded (> ${VK_STORAGE_CHUNK_MAX_BYTES} bytes) on key=${key}`);
    }
    const run = async (): Promise<void> => {
      if (this.rateLimitMs > 0 && this._lastSetFinishedMs > 0) {
        while (true) {
          const elapsed = Date.now() - this._lastSetFinishedMs;
          const remaining = this.rateLimitMs - elapsed;
          if (remaining <= 0) break;
          await sleepMs(remaining + 4);
        }
      }
      try {
        await this.bridge.send('VKWebAppStorageSet', { key, value });
      } finally {
        this._lastSetFinishedMs = Date.now();
      }
    };
    const next = this._writeQueue.then(run, run);
    this._writeQueue = next.catch(() => {});
    return next;
  }
}

class IndexedDbStorageBackend implements StorageBackend {
  private dbName = 'greyzone2026_storage';
  private storeName = 'kv';
  private fallback = new Map<string, string>();

  private openDb(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open(this.dbName, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(this.storeName)) {
            db.createObjectStore(this.storeName);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async get(keys: string[]): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    const db = await this.openDb();
    if (!db) {
      const safeStore = getSafeLocalStorage();
      for (const k of keys) {
        let ls: string | null = null;
        try {
          ls = safeStore.getItem(k);
        } catch {
          ls = this.fallback.get(k) ?? null;
        }
        if (ls !== null) out[k] = ls;
      }
      return out;
    }
    await new Promise<void>((resolve) => {
      const tx = db.transaction(this.storeName, 'readonly');
      const store = tx.objectStore(this.storeName);
      let pending = keys.length;
      if (pending === 0) { resolve(); return; }
      for (const k of keys) {
        const req = store.get(k);
        req.onsuccess = () => {
          if (typeof req.result === 'string') out[k] = req.result;
          if (--pending === 0) resolve();
        };
        req.onerror = () => { if (--pending === 0) resolve(); };
      }
    });
    db.close();
    return out;
  }

  async set(key: string, value: string): Promise<void> {
    const db = await this.openDb();
    if (!db) {
      try {
        getSafeLocalStorage().setItem(key, value);
      } catch {
        this.fallback.set(key, value);
      }
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      tx.objectStore(this.storeName).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }
}

// ── Main Platform Bridge Class ───────────────────────────────────────────

export class VkPlayPlatformBridge {
  public readonly runtime: PlatformRuntime;
  public readonly storage: StorageBackend;
  public paused = false;
  private saveSeq = 0;
  private initialized = false;
  private guardTeardown: (() => void) | null = null;
  private _saveChain: Promise<unknown> = Promise.resolve();

  constructor(options: { storage?: StorageBackend; env?: GlobalEnv } = {}) {
    const env = options.env || (typeof window !== 'undefined' ? (window as unknown as GlobalEnv) : {});
    this.runtime = detectPlatformRuntime(env);
    if (options.storage) {
      this.storage = options.storage;
    } else if (this.runtime === 'vkplay-web' && env.vkBridge) {
      this.storage = new VkStorageBackend(env.vkBridge, { rateLimitMs: VK_STORAGE_RATE_LIMIT_MS });
    } else {
      this.storage = new IndexedDbStorageBackend();
    }
  }

  sendIframeHandshake(): boolean {
    if (typeof window === 'undefined') return false;
    let inIframe = false;
    try {
      inIframe = Boolean(window.parent && window.parent !== window);
    } catch {
      inIframe = true;
    }
    if (!inIframe) return false;
    const bridge = (window as unknown as GlobalEnv).vkBridge;
    if (bridge && typeof bridge.send === 'function') return false;
    try {
      window.parent.postMessage({ handler: 'VKWebAppInit', params: {}, type: 'vk-connect' }, '*');
      return true;
    } catch {
      return false;
    }
  }

  notifySceneReady(): boolean {
    if (typeof window !== 'undefined') {
      const bridge = (window as unknown as GlobalEnv).vkBridge;
      if (bridge && typeof bridge.send === 'function') {
        bridge.send('VKWebAppInit').catch(() => {});
        return true;
      }
    }
    return this.sendIframeHandshake();
  }

  async init(): Promise<{ runtime: PlatformRuntime; ok: boolean }> {
    if (this.initialized) return { runtime: this.runtime, ok: true };
    if (typeof window !== 'undefined') {
      const bridge = (window as unknown as GlobalEnv).vkBridge;
      if (bridge && typeof bridge.send === 'function') {
        try {
          await bridge.send('VKWebAppInit');
        } catch {
          // Graceful degradation if outside VK iframe shell
        }
      } else {
        this.sendIframeHandshake();
      }
    }
    this.initialized = true;
    return { runtime: this.runtime, ok: true };
  }

  private _encodeAndChunk(payload: unknown): { meta: SaveMeta; chunks: string[] } {
    const json = JSON.stringify(payload);
    const rawBytes = new TextEncoder().encode(json);
    const crc32 = crc32Bytes(rawBytes);

    const compressed = compressBytes(rawBytes);
    const useCompressed = compressed.byteLength < rawBytes.byteLength;
    const encoded = bytesToBase64Url(useCompressed ? compressed : rawBytes);
    const codec: SaveMeta['codec'] = useCompressed ? 'rle-b64u' : 'raw-b64u';

    // Strictly cap every chunk <= 4000 ASCII bytes (safe margin: 3960 bytes)
    const maxChunkLen = VK_STORAGE_CHUNK_MAX_BYTES - 40;
    const chunks: string[] = [];
    for (let i = 0; i < encoded.length; i += maxChunkLen) {
      chunks.push(encoded.slice(i, i + maxChunkLen));
    }
    if (chunks.length === 0) chunks.push('');

    const meta: SaveMeta = {
      v: SCHEMA_VERSION,
      codec,
      chunks: chunks.length,
      crc32,
      rawLen: rawBytes.byteLength,
      seq: ++this.saveSeq
    };
    return { meta, chunks };
  }

  private async _writeSlot(prefix: string, meta: SaveMeta, chunks: string[], writeLog?: string[]): Promise<void> {
    for (let i = 0; i < chunks.length; i++) {
      const k = `${prefix}_c${i}`;
      await this.storage.set(k, chunks[i]);
      writeLog?.push(k);
    }
    const metaKey = `${prefix}_meta`;
    await this.storage.set(metaKey, JSON.stringify(meta));
    writeLog?.push(metaKey);
  }

  private async _readSlot<T>(prefix: string): Promise<{ ok: boolean; data: T | null; error?: string }> {
    const metaResp = await this.storage.get([`${prefix}_meta`]);
    const metaRaw = metaResp[`${prefix}_meta`];
    if (!metaRaw) return { ok: false, data: null, error: 'missing_meta' };

    let meta: SaveMeta;
    try {
      meta = JSON.parse(metaRaw) as SaveMeta;
    } catch {
      return { ok: false, data: null, error: 'corrupted_meta_json' };
    }
    if (!meta || typeof meta.chunks !== 'number' || meta.chunks < 1 || meta.chunks > 256) {
      return { ok: false, data: null, error: 'invalid_meta_chunks' };
    }

    const keys = Array.from({ length: meta.chunks }, (_, i) => `${prefix}_c${i}`);
    const chunkMap = await this.storage.get(keys);
    let joined = '';
    for (const k of keys) {
      if (typeof chunkMap[k] !== 'string') {
        return { ok: false, data: null, error: `missing_chunk_${k}` };
      }
      joined += chunkMap[k];
    }

    try {
      const bytes = base64UrlToBytes(joined);
      const rawBytes = meta.codec === 'rle-b64u' ? decompressBytes(bytes) : bytes;
      const actualCrc = crc32Bytes(rawBytes);
      if (actualCrc !== meta.crc32) {
        return { ok: false, data: null, error: `crc32_mismatch:${actualCrc}!=${meta.crc32}` };
      }
      const text = new TextDecoder().decode(rawBytes);
      return { ok: true, data: JSON.parse(text) as T };
    } catch (err) {
      return { ok: false, data: null, error: err instanceof Error ? err.message : 'decode_error' };
    }
  }

  /**
   * Atomically save payload with chunking <= 4000 bytes, sequential rate-limited writes
   * (>= 350ms pause on VK Storage), backup mirror written first, and primary CRC32 manifest
   * written STRICTLY LAST to guarantee atomic commit integrity.
   */
  saveSlot(slotName: string, payload: unknown): Promise<{ chunks: number; crc32: string; maxChunkBytes: number; writeKeys: string[] }> {
    const task = async (): Promise<{ chunks: number; crc32: string; maxChunkBytes: number; writeKeys: string[] }> => {
      const { meta, chunks } = this._encodeAndChunk(payload);
      const primaryPrefix = `sz_${slotName}`;
      const backupPrefix = `sz_${slotName}_bak`;
      const writeKeys: string[] = [];

      // Write backup mirror slot first, then primary chunks, then primary CRC32 manifest STRICTLY LAST
      await this._writeSlot(backupPrefix, meta, chunks, writeKeys);
      await this._writeSlot(primaryPrefix, meta, chunks, writeKeys);

      const maxChunkBytes = Math.max(...chunks.map((c) => new TextEncoder().encode(c).byteLength));
      return { chunks: chunks.length, crc32: meta.crc32, maxChunkBytes, writeKeys };
    };
    const next = this._saveChain.then(task, task);
    this._saveChain = next.catch(() => {});
    return next;
  }

  /**
   * Load payload with CRC32 verification and automatic failover to mirrored backup slot.
   */
  async loadSlot<T = unknown>(slotName: string): Promise<LoadResult<T>> {
    const primary = await this._readSlot<T>(`sz_${slotName}`);
    if (primary.ok) {
      return { ok: true, data: primary.data, recoveredFromBackup: false };
    }

    const backup = await this._readSlot<T>(`sz_${slotName}_bak`);
    if (backup.ok) {
      // Self-heal primary slot from verified backup
      try {
        await this.saveSlot(slotName, backup.data);
      } catch {
        // Ignore self-heal write failure in read-only mode
      }
      return {
        ok: true,
        data: backup.data,
        recoveredFromBackup: true,
        error: primary.error
      };
    }

    return {
      ok: false,
      data: null,
      recoveredFromBackup: false,
      error: `primary=${primary.error}; backup=${backup.error}`
    };
  }

  /**
   * VK Play moderation mandatory guards:
   *  - Immediate pause & AudioContext.suspend() on visibilitychange/blur
   *  - Clean resume on visibilitychange/focus
   *  - Block system right-click context menu & prevent canvas wheel/key page scroll
   */
  installModerationGuards(options: ModerationGuardOptions = {}): () => void {
    if (this.guardTeardown) this.guardTeardown();
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return () => {};
    }

    const triggerPause = (reason: 'visibilitychange' | 'blur') => {
      if (this.paused) return;
      this.paused = true;
      const ctxs = options.getAudioContexts ? options.getAudioContexts() : [];
      for (const c of ctxs) {
        if (c && typeof c.suspend === 'function' && c.state !== 'suspended' && c.state !== 'closed') {
          c.suspend().catch(() => {});
        }
      }
      options.onPause?.(reason);
    };

    const triggerResume = (reason: 'visibilitychange' | 'focus') => {
      if (!this.paused) return;
      if (document.hidden) return;
      this.paused = false;
      const ctxs = options.getAudioContexts ? options.getAudioContexts() : [];
      for (const c of ctxs) {
        if (c && typeof c.resume === 'function' && c.state === 'suspended') {
          c.resume().catch(() => {});
        }
      }
      options.onResume?.(reason);
    };

    const onVisChange = () => {
      if (document.hidden) triggerPause('visibilitychange');
      else triggerResume('visibilitychange');
    };
    const onBlur = () => triggerPause('blur');
    const onFocus = () => triggerResume('focus');

    const lockTarget = options.lockElement || document;
    const onContextMenu = (e: Event) => {
      e.preventDefault();
    };
    const onWheel = (e: Event) => {
      if (options.lockElement && (e.target === options.lockElement || options.lockElement.contains(e.target as Node))) {
        e.preventDefault();
      }
    };
    const onKeyDown = (e: Event) => {
      const ke = e as KeyboardEvent;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(ke.code)) {
        const tag = (ke.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          ke.preventDefault();
        }
      }
    };

    document.addEventListener('visibilitychange', onVisChange);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    lockTarget.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeyDown);

    this.guardTeardown = () => {
      document.removeEventListener('visibilitychange', onVisChange);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      lockTarget.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
      this.guardTeardown = null;
    };
    return this.guardTeardown;
  }
}

export const vkPlayBridge = new VkPlayPlatformBridge();
