// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Deterministic 60 FPS MapLibre Video Exporter
// Architecture modeled on bjperson/maplibre-gl-video-export:
//   - Freezes MapLibre internal clock via maplibregl.setNow(frame * 1000/60)
//   - Steps virtual time deterministically frame-by-frame (16.666667 ms)
//   - Waits for tile loading + full WebGL repaint before capturing each frame
//   - Composites MapLibre WebGL canvas + Tactical Lens + Spatial-Hash Callouts
//   - Hardware encodes via WebCodecs + Vanilagy/mediabunny (VP9 WebM or H.264 MP4)
// ═══════════════════════════════════════════════════════════════════════

import {
  Output,
  WebMOutputFormat,
  Mp4OutputFormat,
  BufferTarget,
  CanvasSource,
  QUALITY_HIGH
} from '../../vendor/mediabunny/mediabunny.min.mjs?v=223k';

function waitMapRender(map) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    map.once('render', finish);
    map.triggerRepaint();
    // Safety bound in case MapLibre skips repaint when scene is static
    setTimeout(finish, 80);
  });
}

async function waitTilesReady(map, maxWaitMs = 4000) {
  const start = performance.now();
  while (!map.areTilesLoaded() && performance.now() - start < maxWaitMs) {
    await new Promise((r) => setTimeout(r, 15));
  }
}

export class DeterministicMapVideoExporter {
  constructor(maplibregl, map, options = {}) {
    if (typeof maplibregl.setNow !== 'function') {
      throw new Error('MapLibre GL JS >= 5.11 with setNow()/restoreNow() timeControl API is required.');
    }
    this.maplibregl = maplibregl;
    this.map = map;
    this.fps = options.fps ?? 60;
    this.width = options.width ?? map.getCanvas().width;
    this.height = options.height ?? map.getCanvas().height;
    this.format = options.format ?? 'webm'; // 'webm' (VP9) | 'mp4' (AVC)
    this.bitrate = options.bitrate ?? 8_000_000;
    this.secondaryMap = options.secondaryMap || null;
  }

  static isWebCodecsSupported() {
    return typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
  }

  /**
   * Export an exact number of frames (`totalFrames`) at fixed `fps` (default 60).
   * Calls `onFrame(frameIndex, virtualTimeMs, compCtx)` before encoding each frame.
   * Returns `{ buffer: ArrayBuffer, mimeType, stats }`.
   */
  async exportFrames({ totalFrames = 300, onFrame = null } = {}) {
    if (!DeterministicMapVideoExporter.isWebCodecsSupported()) {
      throw new Error('WebCodecs API (VideoEncoder / VideoFrame) is unavailable in this browser.');
    }

    const fps = this.fps;
    const frameDurationSec = 1 / fps;
    const frameStepMs = 1000 / fps; // 16.666666... ms at 60 FPS

    // Ensure initial tiles are fully loaded BEFORE freezing virtual clock
    await waitTilesReady(this.map, 8000);
    if (this.secondaryMap) await waitTilesReady(this.secondaryMap, 8000);

    // Offscreen 2D compositing canvas fed into Mediabunny CanvasSource
    const compCanvas = document.createElement('canvas');
    compCanvas.width = this.width;
    compCanvas.height = this.height;
    const compCtx = compCanvas.getContext('2d', { alpha: false, willReadFrequently: false });

    const useMp4 = this.format === 'mp4';
    const output = new Output({
      format: useMp4 ? new Mp4OutputFormat() : new WebMOutputFormat(),
      target: new BufferTarget()
    });

    const canvasSource = new CanvasSource(compCanvas, {
      codec: useMp4 ? 'avc' : 'vp9',
      bitrate: this.bitrate || QUALITY_HIGH,
      bitrateMode: 'variable',
      latencyMode: 'quality',
      keyFrameInterval: 2 // seconds (120 frames @ 60fps)
    });

    output.addVideoTrack(canvasSource, { frameRate: fps });
    await output.start();

    const tStart = performance.now();
    const frameEncodeTimesMs = [];
    const baseNow = 10000;

    try {
      for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
        const f0 = performance.now();
        const virtualTimeMs = frameIndex * frameStepMs;

        // 1. Freeze/advance MapLibre virtual clock exactly 16.6667 ms per frame
        this.maplibregl.setNow(baseNow + virtualTimeMs);

        // 2. Caller updates camera pose / animations for this exact frame
        if (onFrame) {
          await onFrame(frameIndex, virtualTimeMs, null);
        }

        // 3. Wait for any newly exposed tiles + deterministic synchronous WebGL repaint
        await waitTilesReady(this.map, 120);
        await waitMapRender(this.map);
        if (this.secondaryMap) {
          await waitTilesReady(this.secondaryMap, 80);
          await waitMapRender(this.secondaryMap);
        }

        // 4. Composite main MapLibre WebGL canvas into encoder canvas
        compCtx.fillStyle = '#091018';
        compCtx.fillRect(0, 0, this.width, this.height);
        compCtx.drawImage(this.map.getCanvas(), 0, 0, this.width, this.height);

        // 5. Caller draws tactical overlays (lens, spatial-hash callouts, timecode HUD)
        if (onFrame) {
          await onFrame(frameIndex, virtualTimeMs, compCtx);
        }

        // 6. Push exact timestamp & frame duration directly to WebCodecs via Mediabunny
        const timestampSec = frameIndex * frameDurationSec;
        await canvasSource.add(timestampSec, frameDurationSec);
        frameEncodeTimesMs.push(performance.now() - f0);
      }

      canvasSource.close();
      await output.finalize();
    } finally {
      if (typeof this.maplibregl.restoreNow === 'function') {
        this.maplibregl.restoreNow();
      }
    }

    const totalMs = performance.now() - tStart;
    const buffer = output.target.buffer;
    const avgFrameMs = frameEncodeTimesMs.reduce((a, b) => a + b, 0) / Math.max(1, frameEncodeTimesMs.length);
    const maxFrameMs = Math.max(...frameEncodeTimesMs);

    return {
      buffer,
      mimeType: useMp4 ? 'video/mp4' : 'video/webm',
      stats: {
        totalFrames,
        targetFps: fps,
        durationSec: totalFrames / fps,
        format: this.format,
        codec: useMp4 ? 'avc' : 'vp9',
        bytes: buffer.byteLength,
        totalExportMs: Math.round(totalMs),
        avgFrameMs: Number(avgFrameMs.toFixed(2)),
        maxFrameMs: Number(maxFrameMs.toFixed(2)),
        effectiveExportFps: Number((totalFrames / (totalMs / 1000)).toFixed(2))
      }
    };
  }
}
