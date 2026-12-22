/**
 * v2 Stage hardware-accelerated MP4 exporter (`exportStageToMp4`).
 *
 * Renders any reactive `Stage` deterministically via `GpuStage3D` (`prepareFrame` + `render`),
 * and encodes a faststart H.264 MP4 via WebCodecs + Mediabunny.
 */

import {
  AudioSample,
  AudioSampleSource,
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  QUALITY_VERY_HIGH,
} from 'mediabunny';
import type { SoundtrackInput } from './exporter.js';
import { GpuStage3D, type StudioFloorOptions } from './gpuStage3d.js';
import { clamp } from './math.js';
import { decodeSoundtrack, Soundtrack, type SoundtrackSlice } from './soundtrack.js';
import type { Stage } from './stage.js';
import { resolveSceneTimeRange } from './timeline.js';
import type { ToneMapMode } from './types.js';

export interface ExportStageToMp4Options {
  /** Output frame rate (default `stage.fps` or 60) */
  fps?: number;
  /** Start time in seconds (default 0) */
  from?: number;
  /** End time in seconds (default `stage.duration` or 5) */
  to?: number;
  /** Output resolution scale multiplier (default 1, clamped 0.5..4) */
  pixelScale?: number;
  /** Video bitrate preset (default 'high') */
  quality?: 'high' | 'very-high';
  /** Explicit bitrate in bits/sec (overrides `quality`) */
  bitrate?: number;
  /** External .mp3/.wav soundtrack to decode, slice to [from, to], and mux as AAC (pass `false` to disable stage soundtrack) */
  soundtrack?: SoundtrackInput | false;
  /** Prefer WebGPU hardware rendering when available (default true) */
  preferWebGPU?: boolean;
  /** Optional infinite studio floor config */
  floor?: boolean | StudioFloorOptions;
  /** Optional tone-mapping curve */
  toneMap?: ToneMapMode;
  /** Progress callback `(progress01, frameIndex, totalFrames)` */
  onProgress?: (progress: number, frameIndex: number, totalFrames: number) => void;
  /** Optional AbortSignal to cancel an in-flight export */
  signal?: AbortSignal;
}

export interface ExportStageToMp4Result {
  blob: Blob;
  bytes: number;
  frames: number;
  durationMs: number;
  usedWebGPU?: boolean;
  soundtrackMuxed?: boolean;
}

async function resolveStageSoundtrack(
  stage: Stage,
  input: ExportStageToMp4Options['soundtrack']
): Promise<Soundtrack | null> {
  if (input === false) return null;
  if (input) {
    if (input instanceof Soundtrack) return input;
    if (typeof input === 'string' || input instanceof Blob || input instanceof ArrayBuffer) {
      return decodeSoundtrack(input);
    }
    return decodeSoundtrack(input.src, {
      volume: input.volume,
      trimFrom: input.trimFrom,
      analysisFps: input.analysisFps,
    });
  }
  const handle = stage.getSoundtrack();
  if (!handle) return null;
  return handle.ready;
}

/**
 * Deterministically renders `stage` over `[from, to]` via `GpuStage3D` and encodes
 * a faststart H.264 MP4 via WebCodecs + Mediabunny `CanvasSource`.
 */
export async function exportStageToMp4(
  stage: Stage,
  opts: ExportStageToMp4Options = {}
): Promise<ExportStageToMp4Result> {
  if (typeof VideoEncoder === 'undefined') {
    throw new Error('WebCodecs VideoEncoder is not available in this browser.');
  }
  if (typeof document === 'undefined') {
    throw new Error('exportStageToMp4 requires a browser DOM with `document.createElement`.');
  }

  const fallbackDuration = stage.duration > 0 ? stage.duration : 5;
  const range = resolveSceneTimeRange(fallbackDuration, opts.from, opts.to);
  const fps = Math.max(1, opts.fps ?? stage.fps ?? 60);
  const pixelScale = clamp(opts.pixelScale ?? 1, 0.5, 4);

  // Ensure even dimensions for H.264 yuv420p compatibility
  const outW = Math.max(2, Math.round((stage.width * pixelScale) / 2) * 2);
  const outH = Math.max(2, Math.round((stage.height * pixelScale) / 2) * 2);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;

  const renderer = await GpuStage3D.create(outCanvas, {
    width: outW,
    height: outH,
    dpr: 1,
    floor: opts.floor,
    toneMap: opts.toneMap,
    preferWebGPU: opts.preferWebGPU ?? true,
  });

  let videoSource: CanvasSource | null = null;
  let videoSourceClosed = false;
  let audioSource: AudioSampleSource | null = null;
  let audioSourceClosed = false;

  try {
    const soundtrack = await resolveStageSoundtrack(stage, opts.soundtrack);
    if (soundtrack && !stage.getSoundtrack()) {
      stage.useSoundtrack(soundtrack);
    }
    const rawAudioSlice: SoundtrackSlice | null =
      soundtrack && soundtrack.durationSec > 0
        ? soundtrack.slicePcm(range.fromSec, range.toSec)
        : null;
    const audioSlice: SoundtrackSlice | null =
      rawAudioSlice &&
      Math.min(rawAudioSlice.left.length, rawAudioSlice.right.length) > 0 &&
      Number.isFinite(rawAudioSlice.sampleRate) &&
      rawAudioSlice.sampleRate >= 8000 &&
      rawAudioSlice.sampleRate <= 96000
        ? rawAudioSlice
        : null;

    const target = new BufferTarget();
    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
      target,
    });

    videoSource = new CanvasSource(outCanvas, {
      codec: 'avc',
      bitrate: opts.bitrate ?? (opts.quality === 'very-high' ? QUALITY_VERY_HIGH : QUALITY_HIGH),
      hardwareAcceleration: 'prefer-hardware',
      keyFrameInterval: 2,
    });

    output.addVideoTrack(videoSource, { frameRate: fps });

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

    await output.start();

    for (let i = 0; i < totalFrames; i++) {
      if (opts.signal?.aborted) {
        throw new DOMException('Export cancelled', 'AbortError');
      }
      const timestamp = i * frameDuration;
      const sceneTime = Math.min(range.toSec, range.fromSec + timestamp);
      await renderer.prepareFrame(stage, sceneTime);
      renderer.render(stage, sceneTime, {
        dt: frameDuration,
        frameIndex: Math.round(sceneTime * fps),
      });
      await videoSource.add(timestamp, frameDuration, {
        keyFrame: i === 0 || i % Math.max(1, Math.round(fps * 2)) === 0,
      });
      if (audioSource) {
        await pushAudioUpTo(timestamp + frameDuration);
      }

      if (opts.onProgress && (i % 4 === 0 || i === totalFrames - 1)) {
        opts.onProgress((i + 1) / totalFrames, i + 1, totalFrames);
      }
    }

    if (audioSource) {
      await pushAudioUpTo(range.durationSec);
      audioSource.close();
      audioSourceClosed = true;
    }

    videoSource.close();
    videoSourceClosed = true;
    await output.finalize();

    const buffer = target.buffer;
    if (!buffer) {
      throw new Error('MP4 muxer produced an empty buffer');
    }

    const blob = new Blob([buffer], { type: 'video/mp4' });
    const durationMs = Math.round(Math.max(1, performance.now() - t0));

    return {
      blob,
      bytes: buffer.byteLength,
      frames: totalFrames,
      durationMs,
      usedWebGPU: renderer.usedWebGPU,
      soundtrackMuxed: Boolean(audioSource),
    };
  } finally {
    if (audioSource && !audioSourceClosed) {
      try {
        audioSource.close();
      } catch {
        // Ignore close errors during abort cleanup
      }
    }
    if (videoSource && !videoSourceClosed) {
      try {
        videoSource.close();
      } catch {
        // Ignore close errors during abort cleanup
      }
    }
    renderer.dispose();
  }
}
