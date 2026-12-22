import { clamp } from '../math.js';
import { Node3D, type Node3DOptions } from '../stage.js';
import type { RenderAssetSource } from '../types.js';

export interface VideoFrameProvider {
  width: number;
  height: number;
  duration: number;
  frameAt(t: number): RenderAssetSource | null;
}

export type VideoPlateSource =
  | HTMLVideoElement
  | ImageBitmap
  | VideoFrameProvider
  | ((t: number) => RenderAssetSource | null);

export interface VideoPlateOptions extends Node3DOptions {
  source: VideoPlateSource;
  /** Start offset inside the media source in seconds (default 0) */
  trimStart?: number;
  /** Media playback speed multiplier (default 1) */
  playbackRate?: number;
  /** Loop media when duration is known (default true) */
  loop?: boolean;
  /** Corner radius in logical pixels (default 16; set 0 with borderWidth 0 for zero-copy GPU upload) */
  radius?: number;
  /** Border stroke color when borderWidth > 0 */
  borderColor?: string;
  /** Border width in logical pixels (default 0) */
  borderWidth?: number;
}

function isVideoElement(src: unknown): src is HTMLVideoElement {
  return (
    typeof src === 'object' &&
    src !== null &&
    'readyState' in src &&
    'currentTime' in src &&
    'videoWidth' in src
  );
}

function isFrameProvider(src: unknown): src is VideoFrameProvider {
  return (
    typeof src === 'object' &&
    src !== null &&
    'frameAt' in src &&
    typeof (src as VideoFrameProvider).frameAt === 'function'
  );
}

function isImageBitmapLike(src: unknown): src is ImageBitmap {
  if (typeof ImageBitmap !== 'undefined' && src instanceof ImageBitmap) {
    return true;
  }
  return (
    typeof src === 'object' &&
    src !== null &&
    'close' in src &&
    typeof (src as ImageBitmap).close === 'function' &&
    'width' in src &&
    'height' in src
  );
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = clamp(r, 0, Math.min(w, h) * 0.5);
  ctx.beginPath();
  if (rad <= 0) {
    ctx.rect(x, y, w, h);
    return;
  }
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function inferDimensions(src: VideoPlateSource): [number, number] {
  if (isVideoElement(src)) {
    return [src.videoWidth || 960, src.videoHeight || 540];
  }
  if (typeof src === 'object' && src !== null && 'width' in src && 'height' in src) {
    return [src.width || 960, src.height || 540];
  }
  return [960, 540];
}

/**
 * 3D video/media plate supporting zero-copy GPU upload (`HTMLVideoElement`/`ImageBitmap`
 * when `radius === 0 && borderWidth === 0`), deterministic `trimStart`/`playbackRate`/`loop`,
 * and async `seeked` preparation for offline export.
 */
export class VideoPlate extends Node3D {
  public override readonly type = 'videoPlate';

  public source: VideoPlateSource;
  public trimStart: number;
  public playbackRate: number;
  public loop: boolean;
  public radius: number;
  public borderColor: string;
  public borderWidth: number;

  constructor(opts: VideoPlateOptions) {
    const [inferredW, inferredH] = inferDimensions(opts.source);
    super({
      ...opts,
      width: opts.width ?? inferredW,
      height: opts.height ?? inferredH,
      castShadow: opts.castShadow ?? true,
    });
    this.source = opts.source;
    this.trimStart = opts.trimStart ?? 0;
    this.playbackRate = opts.playbackRate ?? 1;
    this.loop = opts.loop ?? true;
    this.radius = Math.max(0, opts.radius ?? 16);
    this.borderColor = opts.borderColor ?? 'rgba(24, 24, 27, 0.14)';
    this.borderWidth = Math.max(0, opts.borderWidth ?? 0);
  }

  private getSourceDuration(): number {
    if (isVideoElement(this.source)) {
      return Number.isFinite(this.source.duration) && this.source.duration > 0
        ? this.source.duration
        : 0;
    }
    if (isFrameProvider(this.source)) {
      return Number.isFinite(this.source.duration) && this.source.duration > 0
        ? this.source.duration
        : 0;
    }
    return 0;
  }

  /** Computes mapped media timestamp for scene time `t` with trim, playbackRate, and looping. */
  getMediaTime(t: number): number {
    const raw = Math.max(0, this.trimStart + t * this.playbackRate);
    const dur = this.getSourceDuration();
    if (dur > 0) {
      if (this.loop) {
        return ((raw % dur) + dur) % dur;
      }
      return Math.min(raw, dur);
    }
    return raw;
  }

  private resolveFrame(t: number): RenderAssetSource | null {
    const mediaT = this.getMediaTime(t);
    if (typeof this.source === 'function') {
      return this.source(mediaT);
    }
    if (isFrameProvider(this.source)) {
      return this.source.frameAt(mediaT);
    }
    if (isVideoElement(this.source)) {
      return this.source.readyState >= 2 ? this.source : null;
    }
    return this.source;
  }

  override getDirtyHash(_t: number): string | null {
    return null;
  }

  override getTextureSource(t: number): RenderAssetSource | null {
    if (this.radius !== 0 || this.borderWidth !== 0) {
      return null;
    }
    const frame = this.resolveFrame(t);
    if (!frame) return null;
    if (isVideoElement(frame)) {
      return frame.readyState >= 2 ? frame : null;
    }
    if (isImageBitmapLike(frame)) {
      return frame;
    }
    return null;
  }

  override async prepare(t: number): Promise<void> {
    if (!isVideoElement(this.source)) return;
    const video = this.source;

    // Wait for initial metadata/frame data so `duration` and seeking work on frame 0.
    if (video.readyState < 2) {
      await new Promise<void>((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (typeof video.removeEventListener === 'function') {
            video.removeEventListener('loadeddata', done);
            video.removeEventListener('canplay', done);
            video.removeEventListener('error', done);
          }
          resolve();
        };
        const timer = setTimeout(done, 4000);
        if (typeof video.addEventListener === 'function') {
          video.addEventListener('loadeddata', done, { once: true });
          video.addEventListener('canplay', done, { once: true });
          video.addEventListener('error', done, { once: true });
        }
        try {
          if (video.readyState === 0 && typeof video.load === 'function') {
            video.load();
          }
        } catch {
          // Ignore load trigger failures in mock environments
        }
      });
    }

    const targetTime = this.getMediaTime(t);
    if (Math.abs(video.currentTime - targetTime) < 1e-3 && video.readyState >= 2) {
      return;
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (typeof video.removeEventListener === 'function') {
          video.removeEventListener('seeked', onSeeked);
          video.removeEventListener('canplay', onCanPlay);
        }
        resolve();
      };
      const onCanPlay = () => {
        if (video.readyState >= 2) done();
      };
      const onSeeked = () => {
        if (video.readyState >= 2) {
          done();
        } else if (typeof video.addEventListener === 'function') {
          video.addEventListener('canplay', onCanPlay, { once: true });
        } else {
          done();
        }
      };
      const timer = setTimeout(done, 1500);
      if (typeof video.addEventListener === 'function') {
        video.addEventListener('seeked', onSeeked, { once: true });
      }
      try {
        video.currentTime = targetTime;
      } catch {
        done();
      }
    });
  }

  override renderSurface(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
    const frame = this.resolveFrame(t);
    const halfBorder = this.borderWidth * 0.5;

    ctx.save();
    traceRoundedRect(ctx, halfBorder, halfBorder, w - this.borderWidth, h - this.borderWidth, this.radius);
    ctx.clip();

    if (frame) {
      ctx.drawImage(frame as CanvasImageSource, 0, 0, w, h);
    } else {
      ctx.fillStyle = '#18181B';
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();

    if (this.borderWidth > 0) {
      ctx.save();
      traceRoundedRect(ctx, halfBorder, halfBorder, w - this.borderWidth, h - this.borderWidth, this.radius);
      ctx.strokeStyle = this.borderColor;
      ctx.lineWidth = this.borderWidth;
      ctx.stroke();
      ctx.restore();
    }
  }
}
