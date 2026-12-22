import {
  ALL_FORMATS,
  AudioSample,
  AudioSampleSource,
  BlobSource,
  BufferTarget,
  CanvasSink,
  CanvasSource,
  Input,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  QUALITY_VERY_HIGH,
  UrlSource,
} from 'mediabunny';
import { MotionCompositor } from './compositor.js';
import { prepareSceneHtmlAssets } from './htmlRaster.js';
import { decodeSoundtrack, Soundtrack, type SoundtrackSlice } from './soundtrack.js';
import { resolveSceneTimeRange } from './timeline.js';
import type {
  ExportMetrics,
  MotionScene,
  RenderAssets,
  ShaderConfig,
  SoundtrackConfig,
} from './types.js';

export type SoundtrackInput = Soundtrack | SoundtrackConfig | string | Blob | ArrayBuffer;

export interface ExportOptions {
  fps?: number;
  from?: number;
  to?: number;
  shutterAngle?: number;
  shader?: ShaderConfig;
  /** External .mp3/.wav soundtrack to decode, slice to [from, to], and mux as AAC */
  soundtrack?: SoundtrackInput | false;
  pixelScale?: number;
  quality?: 'high' | 'very-high';
  bitrate?: number;
  preferWebGPU?: boolean;
  assets?: RenderAssets;
  onProgress?: (progress: number, frameIndex: number, totalFrames: number) => void;
  signal?: AbortSignal;
}

export interface ExportResult {
  buffer: ArrayBuffer;
  blob: Blob;
  metrics: ExportMetrics;
}

async function resolveExportSoundtrack(
  scene: MotionScene,
  input: ExportOptions['soundtrack']
): Promise<Soundtrack | null> {
  if (input === false) return null;
  const spec = input ?? scene.soundtrack;
  if (!spec) return null;
  if (spec instanceof Soundtrack) return spec;
  if (typeof spec === 'string' || spec instanceof Blob || spec instanceof ArrayBuffer) {
    return decodeSoundtrack(spec);
  }
  return decodeSoundtrack(spec.src, {
    volume: spec.volume,
    trimFrom: spec.trimFrom,
    analysisFps: spec.analysisFps,
  });
}

/**
 * Exports a MotionScene to a faststart H.264 MP4 directly in the browser using
 * WebGPU motion blur + WebCodecs hardware encoding + Mediabunny MP4 muxing.
 */
export async function exportSceneToMp4(
  scene: MotionScene,
  options: ExportOptions = {}
): Promise<ExportResult> {
  const range = resolveSceneTimeRange(scene.duration, options.from, options.to);
  if (typeof VideoEncoder === 'undefined') {
    throw new Error('WebCodecs VideoEncoder is not available in this browser.');
  }

  const fps = options.fps ?? scene.fps ?? 60;
  const pixelScale = Math.min(4, Math.max(0.5, options.pixelScale ?? 1));
  // Ensure even dimensions for H.264 yuv420p compatibility (required by X / QuickTime)
  const width = scene.width % 2 === 0 ? scene.width : scene.width + 1;
  const height = scene.height % 2 === 0 ? scene.height : scene.height + 1;
  const renderScene: MotionScene =
    width === scene.width && height === scene.height ? scene : { ...scene, width, height };

  const outW = Math.max(2, Math.round((width * pixelScale) / 2) * 2);
  const outH = Math.max(2, Math.round((height * pixelScale) / 2) * 2);
  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;

  const compositor = await MotionCompositor.create(outCanvas, {
    preferWebGPU: options.preferWebGPU ?? true,
    pixelScale,
  });

  // Pre-rasterize all inline HTML/CSS layers at matching HiDPI scale before the encode loop
  const resolvedAssets = await prepareSceneHtmlAssets(renderScene, options.assets, {
    minDpr: Math.min(4, Math.max(2, Math.ceil(pixelScale))),
  });

  const soundtrack = await resolveExportSoundtrack(renderScene, options.soundtrack);
  const audioSlice: SoundtrackSlice | null = soundtrack
    ? soundtrack.slicePcm(range.fromSec, range.toSec)
    : null;

  const target = new BufferTarget();
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
    target,
  });

  const videoSource = new CanvasSource(outCanvas, {
    codec: 'avc',
    bitrate:
      options.bitrate ?? (options.quality === 'very-high' ? QUALITY_VERY_HIGH : QUALITY_HIGH),
    hardwareAcceleration: 'prefer-hardware',
    keyFrameInterval: 2,
  });

  output.addVideoTrack(videoSource, { frameRate: fps });

  let audioSource: AudioSampleSource | null = null;
  if (audioSlice && typeof AudioEncoder !== 'undefined') {
    audioSource = new AudioSampleSource({
      codec: 'aac',
      bitrate: 192_000,
    });
    output.addAudioTrack(audioSource);
  }

  const totalFrames = Math.max(1, Math.round(range.durationSec * fps));
  const frameDuration = 1 / fps;
  const t0 = performance.now();

  const audioChunkFrames = audioSlice ? Math.max(1024, Math.round(audioSlice.sampleRate * 0.25)) : 12000;
  let audioCursor = 0;

  const pushAudioUpTo = async (targetTimeSec: number): Promise<void> => {
    if (!audioSource || !audioSlice) return;
    const totalAudioFrames = Math.min(audioSlice.left.length, audioSlice.right.length);
    const targetFrame = Math.min(totalAudioFrames, Math.ceil(targetTimeSec * audioSlice.sampleRate));
    while (audioCursor < targetFrame) {
      const count = Math.min(audioChunkFrames, totalAudioFrames - audioCursor);
      const planar = new Float32Array(count * 2);
      planar.set(audioSlice.left.subarray(audioCursor, audioCursor + count), 0);
      planar.set(audioSlice.right.subarray(audioCursor, audioCursor + count), count);
      const sample = new AudioSample({
        data: planar,
        format: 'f32-planar',
        numberOfChannels: 2,
        sampleRate: audioSlice.sampleRate,
        timestamp: audioCursor / audioSlice.sampleRate,
      });
      try {
        await audioSource.add(sample);
      } finally {
        sample.close();
      }
      audioCursor += count;
    }
  };

  try {
    await output.start();

    for (let i = 0; i < totalFrames; i++) {
      if (options.signal?.aborted) {
        throw new DOMException('Export cancelled', 'AbortError');
      }
      const timestamp = i * frameDuration;
      const sceneTime = Math.min(range.toSec, range.fromSec + timestamp);
      compositor.renderFrame(renderScene, sceneTime, resolvedAssets, {
        shutterAngle: options.shutterAngle,
        shader: options.shader,
        frameIndex: Math.round(sceneTime * fps),
        pointer: null,
        deterministic: true,
      });
      await videoSource.add(timestamp, frameDuration, {
        keyFrame: i === 0 || i % Math.round(fps * 2) === 0,
      });
      if (audioSource) {
        await pushAudioUpTo(timestamp + frameDuration);
      }

      if (options.onProgress && (i % 4 === 0 || i === totalFrames - 1)) {
        options.onProgress((i + 1) / totalFrames, i + 1, totalFrames);
      }
    }

    if (audioSource) {
      await pushAudioUpTo(range.durationSec + 1);
      audioSource.close();
    }
    videoSource.close();
    await output.finalize();

    const buffer = target.buffer;
    if (!buffer) throw new Error('MP4 muxer produced an empty buffer');
    const encodeMs = Math.max(1, performance.now() - t0);
    const blob = new Blob([buffer], { type: 'video/mp4' });

    return {
      buffer,
      blob,
      metrics: {
        frames: totalFrames,
        durationSec: range.durationSec,
        encodeMs: Math.round(encodeMs),
        effectiveFps: Math.round((totalFrames / (encodeMs / 1000)) * 10) / 10,
        bytes: buffer.byteLength,
        usedWebGPU: compositor.usingWebGPU,
        soundtrackMuxed: Boolean(audioSource),
      },
    };
  } finally {
    compositor.dispose();
  }
}

/**
 * Low-level helper to encode any deterministic Canvas frame generator directly to
 * hardware-accelerated H.264 MP4 via WebCodecs + Mediabunny (used by `capture` scripts).
 */
export async function encodeCanvasSequence(
  canvas: HTMLCanvasElement,
  opts: {
    fps: number;
    totalFrames: number;
    drawFrame: (frameIndex: number) => void | Promise<void>;
    bitrate?: number;
  }
): Promise<{ buffer: ArrayBuffer; blob: Blob }> {
  const target = new BufferTarget();
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
    target,
  });
  const videoSource = new CanvasSource(canvas, {
    codec: 'avc',
    bitrate: opts.bitrate ?? QUALITY_VERY_HIGH,
    hardwareAcceleration: 'prefer-hardware',
    keyFrameInterval: 2,
  });
  output.addVideoTrack(videoSource, { frameRate: opts.fps });
  await output.start();
  const dt = 1 / opts.fps;
  for (let i = 0; i < opts.totalFrames; i++) {
    await opts.drawFrame(i);
    await videoSource.add(i * dt, dt, {
      keyFrame: i === 0 || i % Math.round(opts.fps * 2) === 0,
    });
  }
  videoSource.close();
  await output.finalize();
  const buffer = target.buffer;
  if (!buffer) throw new Error('Empty MP4 buffer');
  return { buffer, blob: new Blob([buffer], { type: 'video/mp4' }) };
}

export interface DecodedVideoClip {
  frames: Array<{ t: number; bitmap: ImageBitmap }>;
  duration: number;
  frameAt(timeSec: number): ImageBitmap | null;
  dispose(): void;
}

/**
 * Hardware-accelerated WebCodecs video decoder using Mediabunny `CanvasSink`.
 * Decodes every frame in exact presentation order (no flaky HTMLVideoElement seeking).
 */
export async function decodeVideoClip(
  source: string | Blob,
  opts: { maxFrames?: number; sampleStep?: number } = {}
): Promise<DecodedVideoClip> {
  const input = new Input({
    formats: ALL_FORMATS,
    source: typeof source === 'string' ? new UrlSource(source) : new BlobSource(source),
  });

  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('Video file contains no video track');
    const sink = new CanvasSink(track);
    const frames: Array<{ t: number; bitmap: ImageBitmap }> = [];
    const maxFrames = opts.maxFrames ?? 900;
    const step = Math.max(1, opts.sampleStep ?? 1);
    let idx = 0;

    for await (const wrapped of sink.canvases()) {
      if (idx % step === 0) {
        const bitmap = await createImageBitmap(wrapped.canvas);
        frames.push({ t: wrapped.timestamp, bitmap });
        if (frames.length >= maxFrames) break;
      }
      idx++;
    }

    const duration = frames.length > 0 ? frames[frames.length - 1].t : 0;

    return {
      frames,
      duration,
      frameAt(timeSec: number): ImageBitmap | null {
        if (frames.length === 0) return null;
        if (timeSec <= frames[0].t) return frames[0].bitmap;
        if (timeSec >= frames[frames.length - 1].t) return frames[frames.length - 1].bitmap;
        // Binary search for exact presentation timestamp
        let lo = 0;
        let hi = frames.length - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (frames[mid].t <= timeSec) lo = mid;
          else hi = mid - 1;
        }
        return frames[lo].bitmap;
      },
      dispose() {
        for (const f of frames) f.bitmap.close();
        frames.length = 0;
      },
    };
  } finally {
    input.dispose();
  }
}

/**
 * Renders a GPU-composited contact sheet PNG across arbitrary timestamps in a fraction
 * of a second (no video encoding or FFmpeg required) — built for fast agent QA loops.
 */
export async function renderContactSheetPng(
  scene: MotionScene,
  timestamps: number[],
  options: {
    cols?: number;
    tileWidth?: number;
    shutterAngle?: number;
    shader?: ShaderConfig;
    preferWebGPU?: boolean;
    assets?: RenderAssets;
  } = {}
): Promise<{ blob: Blob; buffer: ArrayBuffer; width: number; height: number; usedWebGPU: boolean }> {
  const times = timestamps.length > 0 ? timestamps : [0, scene.duration * 0.5, scene.duration];
  const cols = Math.max(1, options.cols ?? Math.min(3, times.length));
  const rows = Math.ceil(times.length / cols);
  const tileW = options.tileWidth ?? 480;
  const tileH = Math.round((tileW * scene.height) / Math.max(1, scene.width));

  const renderCanvas = document.createElement('canvas');
  renderCanvas.width = scene.width;
  renderCanvas.height = scene.height;

  const compositor = await MotionCompositor.create(renderCanvas, {
    preferWebGPU: options.preferWebGPU ?? true,
    pixelScale: 1,
  });

  const resolvedAssets = await prepareSceneHtmlAssets(scene, options.assets);
  const sheet = document.createElement('canvas');
  sheet.width = cols * tileW;
  sheet.height = rows * tileH;
  const sctx = sheet.getContext('2d');
  if (!sctx) throw new Error('Sheet Canvas 2D context unavailable');
  sctx.fillStyle = '#111113';
  sctx.fillRect(0, 0, sheet.width, sheet.height);

  try {
    for (let i = 0; i < times.length; i++) {
      const t = times[i];
      compositor.renderFrame(scene, t, resolvedAssets, {
        shutterAngle: options.shutterAngle,
        shader: options.shader,
        frameIndex: Math.round(t * scene.fps),
        pointer: null,
        deterministic: true,
      });
      const col = i % cols;
      const row = Math.floor(i / cols);
      const dx = col * tileW;
      const dy = row * tileH;
      sctx.drawImage(renderCanvas, 0, 0, renderCanvas.width, renderCanvas.height, dx, dy, tileW, tileH);

      // Subtle timestamp pill in top-left of each tile for instant agent auditing
      sctx.fillStyle = 'rgba(24, 24, 27, 0.82)';
      sctx.beginPath();
      sctx.roundRect(dx + 8, dy + 8, 56, 22, 6);
      sctx.fill();
      sctx.fillStyle = '#FFD23F';
      sctx.font = '700 11px ui-monospace, "SF Mono", monospace';
      sctx.textAlign = 'center';
      sctx.textBaseline = 'middle';
      sctx.fillText(`${t.toFixed(2)}s`, dx + 36, dy + 19.5);
    }

    const blob = await new Promise<Blob>((res, rej) => {
      sheet.toBlob((b) => (b ? res(b) : rej(new Error('PNG encode failed'))), 'image/png');
    });
    const buffer = await blob.arrayBuffer();
    return { blob, buffer, width: sheet.width, height: sheet.height, usedWebGPU: compositor.usingWebGPU };
  } finally {
    compositor.dispose();
  }
}
