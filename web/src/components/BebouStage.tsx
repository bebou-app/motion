'use client';

import { useEffect, useRef } from 'react';
import {
  compileLiveSceneTs,
  mountBebouStage,
  type BebouStageController,
  type BebouStageSceneFn,
  type Soundtrack,
  type SoundtrackHandle,
  type StudioFloorOptions,
  type ToneMapMode,
} from 'bebou-motion';

export interface BebouStageCompileInfo {
  ok: boolean;
  elapsedMs: number;
  swapMs?: number;
  error?: string;
  line?: number;
}

export interface BebouStageProps {
  /** Direct TypeScript scene builder function. */
  scene?: BebouStageSceneFn;
  /** Live TypeScript source string compiled via `compileLiveSceneTs`. */
  code?: string;
  width?: number;
  height?: number;
  duration?: number;
  fps?: number;
  background?: string;
  floor?: boolean | StudioFloorOptions;
  toneMap?: ToneMapMode;
  autoplay?: boolean;
  loop?: boolean;
  interactive?: boolean;
  pauseWhenHidden?: boolean;
  preferWebGPU?: boolean;
  soundtrack?: Soundtrack | SoundtrackHandle | null;
  className?: string;
  onReady?: (handles: Record<string, unknown>, controller: BebouStageController) => void;
  onFrame?: (info: { timeSec: number; fps: number; usedWebGPU: boolean }) => void;
  onError?: (err: Error) => void;
  onCompile?: (info: BebouStageCompileInfo) => void;
}

const EMPTY_SCENE: BebouStageSceneFn = () => ({});

export default function BebouStage({
  scene,
  code,
  width = 1280,
  height = 720,
  duration,
  fps = 60,
  background = '#F5F5F7',
  floor,
  toneMap,
  autoplay = true,
  loop = true,
  interactive = true,
  pauseWhenHidden = true,
  preferWebGPU = true,
  soundtrack = null,
  className = '',
  onReady,
  onFrame,
  onError,
  onCompile,
}: BebouStageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const controllerRef = useRef<BebouStageController | null>(null);
  const mountedRef = useRef(false);

  const onReadyRef = useRef(onReady);
  const onFrameRef = useRef(onFrame);
  const onErrorRef = useRef(onError);
  const onCompileRef = useRef(onCompile);
  const soundtrackRef = useRef<Soundtrack | SoundtrackHandle | null>(soundtrack);

  onReadyRef.current = onReady;
  onFrameRef.current = onFrame;
  onErrorRef.current = onError;
  onCompileRef.current = onCompile;
  soundtrackRef.current = soundtrack;

  const latestInputsRef = useRef({
    scene,
    code,
    width,
    height,
    duration,
    fps,
    background,
    loop,
  });
  latestInputsRef.current = {
    scene,
    code,
    width,
    height,
    duration,
    fps,
    background,
    loop,
  };

  // Resolve initial/next scene function from `scene` prop or compiled `code` string
  const resolveScene = (
    nextScene?: BebouStageSceneFn,
    nextCode?: string
  ): { ok: true; fn: BebouStageSceneFn; elapsedMs: number } | { ok: false; error: string; line?: number; elapsedMs: number } => {
    if (nextScene) {
      return { ok: true, fn: nextScene, elapsedMs: 0 };
    }
    if (typeof nextCode === 'string') {
      const compiled = compileLiveSceneTs(nextCode);
      if (!compiled.ok) {
        return {
          ok: false,
          error: compiled.error,
          line: compiled.line,
          elapsedMs: compiled.elapsedMs,
        };
      }
      return { ok: true, fn: compiled.sceneFn, elapsedMs: compiled.elapsedMs };
    }
    return { ok: true, fn: EMPTY_SCENE, elapsedMs: 0 };
  };

  // Mount WebGPU / Canvas 2D stage once per structural renderer config
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    mountedRef.current = false;

    const initial = latestInputsRef.current;
    const resolved = resolveScene(initial.scene, initial.code);
    const initialFn = resolved.ok ? resolved.fn : EMPTY_SCENE;
    if (!resolved.ok) {
      onCompileRef.current?.({
        ok: false,
        elapsedMs: resolved.elapsedMs,
        error: resolved.error,
        line: resolved.line,
      });
      onErrorRef.current?.(new Error(resolved.error));
    } else if (typeof initial.code === 'string') {
      onCompileRef.current?.({
        ok: true,
        elapsedMs: resolved.elapsedMs,
      });
    }

    const abortController = new AbortController();
    void mountBebouStage(canvas, initialFn, {
      width: initial.width,
      height: initial.height,
      duration: initial.duration,
      fps: initial.fps,
      background: initial.background,
      floor,
      toneMap,
      autoplay,
      loop: initial.loop,
      interactive,
      pauseWhenHidden,
      preferWebGPU,
      signal: abortController.signal,
      onReady: (handles, ctrl) => {
        if (!cancelled) {
          if (soundtrackRef.current) {
            ctrl.stage.useSoundtrack(soundtrackRef.current);
            if (!autoplay) ctrl.renderNow();
          }
          onReadyRef.current?.(handles, ctrl);
        }
      },
      onFrame: (info) => {
        if (!cancelled) {
          onFrameRef.current?.(info);
        }
      },
      onError: (err) => {
        if (!cancelled) {
          onErrorRef.current?.(err);
        }
      },
    })
      .then((ctrl) => {
        if (cancelled) {
          ctrl.dispose();
          return;
        }
        controllerRef.current = ctrl;
        mountedRef.current = true;
        // Reconcile if code/scene changed while mountBebouStage was awaiting GPUDevice
        const latest = latestInputsRef.current;
        if (latest.code !== initial.code || latest.scene !== initial.scene) {
          const nextRes = resolveScene(latest.scene, latest.code);
          if (nextRes.ok) {
            ctrl.hotSwap(nextRes.fn, {
              width: latest.width,
              height: latest.height,
              duration: latest.duration,
              fps: latest.fps,
              background: latest.background,
              loop: latest.loop,
              beforeRender: (nextStage) => {
                if (soundtrackRef.current) {
                  nextStage.useSoundtrack(soundtrackRef.current);
                }
              },
            });
          }
        }
      })
      .catch((err) => {
        if (!cancelled && (err as { name?: string })?.name !== 'AbortError') {
          const error = err instanceof Error ? err : new Error(String(err));
          onErrorRef.current?.(error);
        }
      });

    return () => {
      cancelled = true;
      abortController.abort();
      mountedRef.current = false;
      controllerRef.current?.dispose();
      controllerRef.current = null;
    };
  }, [autoplay, floor, interactive, pauseWhenHidden, preferWebGPU, toneMap]);

  // Hot-swap cleanly when `code`, `scene`, or stage parameters change (preserves GPUDevice & playhead `t`)
  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl || !mountedRef.current) return;

    const resolved = resolveScene(scene, code);
    if (!resolved.ok) {
      onCompileRef.current?.({
        ok: false,
        elapsedMs: resolved.elapsedMs,
        error: resolved.error,
        line: resolved.line,
      });
      onErrorRef.current?.(new Error(resolved.error));
      return;
    }

    const swap = ctrl.hotSwap(resolved.fn, {
      width,
      height,
      duration,
      fps,
      background,
      loop,
      beforeRender: (nextStage) => {
        if (soundtrackRef.current) {
          nextStage.useSoundtrack(soundtrackRef.current);
        }
      },
    });

    if (!swap.ok) {
      onCompileRef.current?.({
        ok: false,
        elapsedMs: resolved.elapsedMs,
        swapMs: swap.swapMs,
        error: swap.error ?? 'Scene execution failed.',
      });
      onErrorRef.current?.(new Error(swap.error ?? 'Scene execution failed.'));
      return;
    }

    onCompileRef.current?.({
      ok: true,
      elapsedMs: resolved.elapsedMs,
      swapMs: swap.swapMs,
    });
    onReadyRef.current?.(swap.handles, ctrl);
  }, [scene, code, width, height, duration, fps, background, loop]);

  // Attach or clear external soundtrack dynamically without tearing down the GPU stage
  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl || !mountedRef.current) return;
    ctrl.stage.useSoundtrack(soundtrack ?? null);
    if (!ctrl.isPlaying()) {
      ctrl.renderNow();
    }
  }, [soundtrack]);

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      className={className}
      style={{ width: '100%', height: '100%', display: 'block' }}
    />
  );
}
