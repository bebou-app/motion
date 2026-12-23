/**
 * Framework-free `<video>` replacement embed runtime (`mountBebouStage`) for Bebou Motion v2.
 *
 * Mounts any reactive `Stage` scene onto a `<canvas>` or container `HTMLElement` with:
 *  - Automatic WebGPU -> Canvas 2D fallback via `GpuStage3D`
 *  - Real-time rAF playback with `IntersectionObserver` off-screen GPU pause
 *  - Normalized pointer & scroll bindings (forwarded to `stage.pointer` and `stage.scroll`)
 *  - Sub-15ms `hotSwap()` that preserves playhead `t`, `GpuStage3D`, `GPUDevice`, and `<canvas>`.
 */

import {
  detectMobileGpuHint,
  GpuStage3D,
  type StageQualityMode,
  type StudioFloorOptions,
} from './gpuStage3d.js';
import { clamp } from './math.js';
import { Stage } from './stage.js';
import type { ToneMapMode } from './types.js';

export type BebouStageSceneFn = (stage: Stage) => Record<string, unknown> | void;

/**
 * Computes a display-fitted backing resolution scale relative to `(logicalW, logicalH)`.
 * Avoids massive oversampling on compact mobile viewports while staying crisp on Retina displays.
 */
export function computeDisplayFittedScale(
  logicalW: number,
  logicalH: number,
  cssW: number,
  cssH: number,
  deviceDpr: number,
  isMobile: boolean
): number {
  const safeLogicalW = Math.max(2, logicalW);
  const safeDpr = Number.isFinite(deviceDpr) && deviceDpr > 0 ? deviceDpr : 1;
  if (!Number.isFinite(cssW) || !Number.isFinite(cssH) || cssW <= 0 || cssH <= 0) {
    return isMobile ? 0.5 : clamp(safeDpr, 1, 1.5);
  }
  const effectiveDpr = Math.min(safeDpr, isMobile ? 1.5 : 2);
  const rawW = Math.ceil(cssW * effectiveDpr);
  const targetW = isMobile
    ? clamp(rawW, 480, 960)
    : clamp(rawW, 640, safeLogicalW * 2);
  return clamp(targetW / safeLogicalW, 0.35, 2.5);
}

export interface MountBebouStageOptions {
  /** Logical stage width in pixels (default 1280) */
  width?: number;
  /** Logical stage height in pixels (default 720) */
  height?: number;
  /** Target frame rate for timeline evaluation (default 60) */
  fps?: number;
  /** Explicit loop/timeline duration in seconds (default: compiled stage duration or 8) */
  duration?: number;
  /** Initial stage background color (default '#F5F5F7') */
  background?: string;
  /** Start playback immediately after mounting (default true) */
  autoplay?: boolean;
  /** Loop playback at end of duration (default true) */
  loop?: boolean;
  /** Bind pointer & scroll events to `stage.pointer` and `stage.scroll` (default true) */
  interactive?: boolean;
  /** Pause rAF loop automatically when scrolled off-screen via `IntersectionObserver` (default true) */
  pauseWhenHidden?: boolean;
  /** Optional infinite analytical studio floor */
  floor?: boolean | StudioFloorOptions;
  /** Tone-mapping curve for WebGPU HDR output */
  toneMap?: ToneMapMode;
  /** Rendering quality tier (`'auto'` uses mobile fast-path & display-fitted scaling on phones). */
  quality?: StageQualityMode;
  /** Prefer WebGPU when available (default true; set false to force Canvas 2D fallback) */
  preferWebGPU?: boolean;
  /** Fired once the initial frame is ready and rendered */
  onReady?: (handles: Record<string, unknown>, controller: BebouStageController) => void;
  /** Fired after each rendered frame */
  onFrame?: (info: {
    timeSec: number;
    fps: number;
    usedWebGPU: boolean;
    backingWidth?: number;
    backingHeight?: number;
    qualityTier?: 'mobile' | 'high';
  }) => void;
  /** Fired when a runtime or render error occurs */
  onError?: (err: Error) => void;
  /** Optional abort signal to cancel async mounting cleanly without leaking GPU resources */
  signal?: AbortSignal;
}

export interface HotSwapOptions extends Partial<MountBebouStageOptions> {
  /** Optional hook run on the newly built Stage before the immediate hot-swap render (e.g. Look override). */
  beforeRender?: (stage: Stage) => void;
}

export interface HotSwapResult {
  ok: boolean;
  error?: string;
  handles: Record<string, unknown>;
  swapMs: number;
}

export interface BebouStageController {
  readonly canvas: HTMLCanvasElement;
  readonly stage: Stage;
  readonly handles: Record<string, unknown>;
  readonly usedWebGPU: boolean;
  play(): void;
  pause(): void;
  isPlaying(): boolean;
  seek(t: number): void;
  /** Renders the current frame immediately and runs a settle loop if any live springs are active while paused. */
  renderNow(): void;
  getTime(): number;
  getDuration(): number;
  hotSwap(nextSceneFn: BebouStageSceneFn, nextOpts?: HotSwapOptions): HotSwapResult;
  dispose(): void;
}

function isCanvasElement(el: HTMLElement | HTMLCanvasElement): el is HTMLCanvasElement {
  if (typeof HTMLCanvasElement !== 'undefined' && el instanceof HTMLCanvasElement) {
    return true;
  }
  return typeof (el as HTMLCanvasElement).getContext === 'function';
}

function normalizeHandles(raw: Record<string, unknown> | void): Record<string, unknown> {
  if (raw && typeof raw === 'object') {
    return raw;
  }
  return {};
}

function disposeStageNodes(stage: Stage): void {
  stage.traverse((node) => {
    try {
      node.dispose?.();
    } catch {
      // Ignore node disposal errors during teardown
    }
  });
}

/**
 * Mounts a reactive Bebou Motion v2 scene onto a `<canvas>` or container `HTMLElement`.
 */
export async function mountBebouStage(
  target: HTMLElement | HTMLCanvasElement,
  sceneFn: BebouStageSceneFn,
  opts: MountBebouStageOptions = {}
): Promise<BebouStageController> {
  let width = opts.width ?? 1280;
  let height = opts.height ?? 720;
  let fps = opts.fps ?? 60;
  let explicitDuration = opts.duration;
  let background = opts.background ?? '#F5F5F7';
  const autoplay = opts.autoplay ?? true;
  let loop = opts.loop ?? true;
  const interactive = opts.interactive ?? true;
  const pauseWhenHidden = opts.pauseWhenHidden ?? true;

  let canvas: HTMLCanvasElement;
  let ownsCanvas = false;
  if (isCanvasElement(target)) {
    canvas = target;
  } else {
    if (typeof document === 'undefined') {
      throw new Error('mountBebouStage requires a canvas element when `document` is unavailable.');
    }
    canvas = document.createElement('canvas');
    if (canvas.style) {
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.display = 'block';
    }
    target.appendChild(canvas);
    ownsCanvas = true;
  }

  const isMobile = detectMobileGpuHint(opts.quality ?? 'auto');
  const readCssSize = (): { w: number; h: number } => {
    if (typeof canvas.getBoundingClientRect === 'function') {
      const r = canvas.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return { w: r.width, h: r.height };
    }
    return { w: 0, h: 0 };
  };
  const readDeviceDpr = (): number =>
    typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;

  const initialCss = readCssSize();
  const initialScale = computeDisplayFittedScale(
    width,
    height,
    initialCss.w,
    initialCss.h,
    readDeviceDpr(),
    isMobile
  );

  const renderer = await GpuStage3D.create(canvas, {
    width,
    height,
    dpr: initialScale,
    floor: opts.floor,
    toneMap: opts.toneMap,
    quality: opts.quality ?? 'auto',
    preferWebGPU: opts.preferWebGPU,
  });

  if (opts.signal?.aborted) {
    renderer.dispose();
    if (ownsCanvas && canvas.parentNode) {
      canvas.parentNode.removeChild(canvas);
    }
    throw new DOMException('Mount aborted', 'AbortError');
  }

  const buildStage = (
    fn: BebouStageSceneFn,
    stageOpts: {
      width: number;
      height: number;
      fps: number;
      duration?: number;
      background: string;
    }
  ): { stage: Stage; handles: Record<string, unknown> } => {
    const nextStage = new Stage({
      width: stageOpts.width,
      height: stageOpts.height,
      fps: stageOpts.fps,
      duration: stageOpts.duration,
      background: stageOpts.background,
    });
    const handles = normalizeHandles(fn(nextStage));
    return { stage: nextStage, handles };
  };

  let stage: Stage;
  let handles: Record<string, unknown>;
  try {
    const built = buildStage(sceneFn, {
      width,
      height,
      fps,
      duration: explicitDuration,
      background,
    });
    stage = built.stage;
    handles = built.handles;
  } catch (err) {
    renderer.dispose();
    if (ownsCanvas && canvas.parentNode) {
      canvas.parentNode.removeChild(canvas);
    }
    throw err;
  }

  let currentTime = 0;
  let playing = false;
  let visible = true;
  let disposed = false;
  let rafId: number | null = null;
  let lastFrameMs: number | null = null;
  let smoothedFps = fps;
  let frameCounter = 0;
  let emaFrameMs = 1000 / Math.max(24, fps);
  let slowFrames = 0;
  let fastFrames = 0;
  let drsMultiplier = 1.0;

  const DRS_STEPS = [1.0, 0.85, 0.72, 0.65] as const;

  const applyFittedResize = (): void => {
    const css = readCssSize();
    const baseScale = computeDisplayFittedScale(
      width,
      height,
      css.w,
      css.h,
      readDeviceDpr(),
      renderer.isMobileQuality
    );
    const minScale = 420 / Math.max(2, width);
    const targetScale = clamp(Math.max(minScale, baseScale * drsMultiplier), 0.35, 2.5);
    renderer.resize(width, height, targetScale);
  };

  if (stage.width !== width || stage.height !== height) {
    width = stage.width;
    height = stage.height;
    applyFittedResize();
  }

  const getEffectiveDuration = (): number => {
    const d = stage.duration;
    if (d > 0) return d;
    return explicitDuration ?? 8;
  };

  const renderCurrentFrame = (dtSec: number, instantFps: number, preserveLive = true): void => {
    if (disposed) return;
    try {
      if (preserveLive) {
        stage.advanceTime(currentTime);
        stage.runFrameCallbacks(currentTime, dtSec);
        stage.stepLive(dtSec);
      }
      renderer.render(stage, currentTime, {
        dt: dtSec,
        skipSeek: preserveLive,
        frameIndex: frameCounter++,
      });
      const dims = renderer.backingDimensions;
      opts.onFrame?.({
        timeSec: currentTime,
        fps: Math.round(instantFps * 10) / 10,
        usedWebGPU: renderer.usedWebGPU,
        backingWidth: dims.width,
        backingHeight: dims.height,
        qualityTier: renderer.isMobileQuality ? 'mobile' : 'high',
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      opts.onError?.(error);
    }
  };

  const cancelRaf = (): void => {
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
    }
    rafId = null;
  };

  const shouldKeepTicking = (): boolean =>
    !disposed && visible && (playing || stage.hasActiveLiveSprings());

  const scheduleNextFrame = (): void => {
    if (!shouldKeepTicking()) return;
    if (typeof requestAnimationFrame !== 'function') return;
    if (rafId !== null) return;
    rafId = requestAnimationFrame(tick);
  };

  const tick = (nowMs: number): void => {
    rafId = null;
    if (!shouldKeepTicking()) return;

    const dtSec =
      lastFrameMs === null ? 1 / Math.max(24, fps) : clamp((nowMs - lastFrameMs) / 1000, 0, 0.05);
    lastFrameMs = nowMs;

    if (dtSec > 1e-4) {
      const inst = 1 / dtSec;
      smoothedFps = smoothedFps * 0.85 + inst * 0.15;
      if (playing && renderer.usedWebGPU) {
        const frameMs = dtSec * 1000;
        emaFrameMs = emaFrameMs * 0.85 + frameMs * 0.15;
        if (emaFrameMs > 19.5) {
          slowFrames++;
          fastFrames = 0;
          if (slowFrames >= 15) {
            slowFrames = 0;
            const idx = DRS_STEPS.findIndex((s) => s < drsMultiplier - 0.01);
            if (idx !== -1) {
              drsMultiplier = DRS_STEPS[idx];
              applyFittedResize();
            }
          }
        } else if (emaFrameMs < 13.5) {
          fastFrames++;
          slowFrames = 0;
          if (fastFrames >= 60 && drsMultiplier < 1.0) {
            fastFrames = 0;
            let nextStep = 1.0;
            for (let i = DRS_STEPS.length - 1; i >= 0; i--) {
              if (DRS_STEPS[i] > drsMultiplier + 0.01) {
                nextStep = DRS_STEPS[i];
                break;
              }
            }
            drsMultiplier = nextStep;
            applyFittedResize();
          }
        } else {
          slowFrames = 0;
          fastFrames = 0;
        }
      }
    }

    if (playing) {
      const dur = getEffectiveDuration();
      currentTime += dtSec;
      if (dur > 0 && currentTime >= dur) {
        if (loop) {
          currentTime = currentTime % dur;
        } else {
          currentTime = dur;
          playing = false;
        }
      }
    }

    renderCurrentFrame(dtSec, smoothedFps, true);

    if (shouldKeepTicking()) {
      scheduleNextFrame();
    } else {
      lastFrameMs = null;
    }
  };

  // Interactive pointer & scroll bindings
  const onPointerMove = (e: PointerEvent | MouseEvent) => {
    if (disposed) return;
    const rect =
      typeof canvas.getBoundingClientRect === 'function'
        ? canvas.getBoundingClientRect()
        : { left: 0, top: 0, width: width || 1, height: height || 1 };
    const nx = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    const ny = clamp((e.clientY - rect.top) / Math.max(1, rect.height), 0, 1);
    stage.pointer.x.set(nx);
    stage.pointer.y.set(ny);
    stage.pointer.active.set(true);
  };

  const onPointerLeave = () => {
    if (disposed) return;
    stage.pointer.active.set(false);
  };

  const updateScrollSignal = () => {
    if (disposed || typeof window === 'undefined') return;
    let norm = 0;
    if (typeof canvas.getBoundingClientRect === 'function') {
      const rect = canvas.getBoundingClientRect();
      const vh = window.innerHeight || 1;
      const total = vh + rect.height;
      if (total > 0) {
        norm = clamp((vh - rect.top) / total, 0, 1);
      }
    } else if (typeof document !== 'undefined') {
      const maxScroll = Math.max(
        1,
        (document.documentElement?.scrollHeight ?? 0) - (window.innerHeight || 0)
      );
      norm = clamp((window.scrollY || 0) / maxScroll, 0, 1);
    }
    stage.scroll.set(norm);
  };

  if (interactive) {
    if (typeof canvas.addEventListener === 'function') {
      canvas.addEventListener('pointermove', onPointerMove as EventListener);
      canvas.addEventListener('pointerdown', onPointerMove as EventListener);
      canvas.addEventListener('pointerup', onPointerLeave as EventListener);
      canvas.addEventListener('pointercancel', onPointerLeave as EventListener);
      canvas.addEventListener('pointerleave', onPointerLeave as EventListener);
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('scroll', updateScrollSignal, { passive: true });
      updateScrollSignal();
    }
  }

  // ResizeObserver for display-fitted HiDPI DPR updates
  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    try {
      resizeObserver = new ResizeObserver(() => {
        if (disposed) return;
        applyFittedResize();
        if (!playing) {
          renderCurrentFrame(1 / Math.max(24, fps), smoothedFps);
        }
      });
      resizeObserver.observe(canvas);
    } catch {
      resizeObserver = null;
    }
  }

  // IntersectionObserver for 0% GPU off-screen pause
  let intersectionObserver: IntersectionObserver | null = null;
  if (pauseWhenHidden && typeof IntersectionObserver !== 'undefined') {
    try {
      intersectionObserver = new IntersectionObserver(
        (entries) => {
          if (disposed) return;
          const entry = entries[entries.length - 1];
          const isNowVisible = entry ? entry.isIntersecting : true;
          if (isNowVisible === visible) return;
          visible = isNowVisible;
          if (!visible) {
            cancelRaf();
            lastFrameMs = null;
          } else if (playing) {
            lastFrameMs = null;
            scheduleNextFrame();
          }
        },
        { threshold: 0.01 }
      );
      intersectionObserver.observe(canvas);
    } catch {
      intersectionObserver = null;
    }
  }

  const controller: BebouStageController = {
    get canvas() {
      return canvas;
    },
    get stage() {
      return stage;
    },
    get handles() {
      return handles;
    },
    get usedWebGPU() {
      return renderer.usedWebGPU;
    },
    play() {
      if (disposed || playing) return;
      playing = true;
      lastFrameMs = null;
      scheduleNextFrame();
    },
    pause() {
      playing = false;
      lastFrameMs = null;
      cancelRaf();
    },
    isPlaying() {
      return playing && !disposed;
    },
    seek(t: number) {
      if (disposed) return;
      const dur = getEffectiveDuration();
      currentTime = clamp(t, 0, Math.max(dur, t));
      lastFrameMs = null;
      renderCurrentFrame(1 / Math.max(24, fps), smoothedFps, false);
    },
    renderNow() {
      if (disposed) return;
      renderCurrentFrame(1 / Math.max(24, fps), smoothedFps, true);
      if (stage.hasActiveLiveSprings() && visible) {
        lastFrameMs = null;
        scheduleNextFrame();
      }
    },
    getTime() {
      return currentTime;
    },
    getDuration() {
      return getEffectiveDuration();
    },
    hotSwap(nextSceneFn, nextOpts) {
      const t0 = performance.now();
      if (disposed) {
        return {
          ok: false,
          error: 'Cannot hotSwap a disposed BebouStageController.',
          handles,
          swapMs: Math.max(0, performance.now() - t0),
        };
      }
      const nextWidth = nextOpts?.width ?? width;
      const nextHeight = nextOpts?.height ?? height;
      const nextFps = nextOpts?.fps ?? fps;
      const nextDuration =
        nextOpts?.duration !== undefined ? nextOpts.duration : explicitDuration;
      const nextBg = nextOpts?.background ?? background;

      try {
        const built = buildStage(nextSceneFn, {
          width: nextWidth,
          height: nextHeight,
          fps: nextFps,
          duration: nextDuration,
          background: nextBg,
        });

        // Preserve live pointer & scroll state across hot swaps
        built.stage.pointer.x.set(stage.pointer.x.value);
        built.stage.pointer.y.set(stage.pointer.y.value);
        built.stage.pointer.active.set(stage.pointer.active.value);
        built.stage.scroll.set(stage.scroll.value);

        const prevStage = stage;
        stage = built.stage;
        handles = built.handles;
        if (nextOpts?.loop !== undefined) loop = nextOpts.loop;
        explicitDuration = nextDuration;
        fps = nextFps;
        background = nextBg;

        const resolvedW = built.stage.width;
        const resolvedH = built.stage.height;
        if (resolvedW !== width || resolvedH !== height) {
          width = resolvedW;
          height = resolvedH;
          drsMultiplier = 1.0;
          applyFittedResize();
        }

        disposeStageNodes(prevStage);

        // Apply any caller Look/override hook before the immediate render (zero 1-frame flicker)
        nextOpts?.beforeRender?.(stage);

        // Immediately render at the preserved playhead `t` using the existing GpuStage3D
        renderCurrentFrame(1 / Math.max(24, fps), smoothedFps, true);

        // Prepare any async nodes (HtmlSurface/VideoPlate) without blocking the sub-15ms swap
        const swappedStage = built.stage;
        void renderer.prepareFrame(swappedStage, currentTime).then(() => {
          if (!disposed && stage === swappedStage) {
            renderCurrentFrame(1 / Math.max(24, fps), smoothedFps, true);
          }
        });

        return {
          ok: true,
          handles,
          swapMs: Math.max(0, performance.now() - t0),
        };
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          error,
          handles,
          swapMs: Math.max(0, performance.now() - t0),
        };
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      playing = false;
      cancelRaf();
      resizeObserver?.disconnect();
      resizeObserver = null;
      intersectionObserver?.disconnect();
      intersectionObserver = null;
      if (interactive) {
        if (typeof canvas.removeEventListener === 'function') {
          canvas.removeEventListener('pointermove', onPointerMove as EventListener);
          canvas.removeEventListener('pointerdown', onPointerMove as EventListener);
          canvas.removeEventListener('pointerup', onPointerLeave as EventListener);
          canvas.removeEventListener('pointercancel', onPointerLeave as EventListener);
          canvas.removeEventListener('pointerleave', onPointerLeave as EventListener);
        }
        if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
          window.removeEventListener('scroll', updateScrollSignal);
        }
      }
      disposeStageNodes(stage);
      renderer.dispose();
      if (ownsCanvas && canvas.parentNode) {
        canvas.parentNode.removeChild(canvas);
      }
    },
  };

  // Prepare and render initial frame (with clean disposal if aborted or rejected)
  try {
    await renderer.prepareFrame(stage, currentTime);
    if (opts.signal?.aborted) {
      controller.dispose();
      throw new DOMException('Mount aborted', 'AbortError');
    }
    renderCurrentFrame(1 / Math.max(24, fps), smoothedFps, true);
  } catch (err) {
    controller.dispose();
    throw err;
  }

  opts.onReady?.(handles, controller);

  if (autoplay && !disposed) {
    controller.play();
  }

  return controller;
}
