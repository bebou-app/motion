export type FpsCap = 'native' | 60 | 30;
export type RenderResolution = '720p' | '1080p' | '4k';

export const RESOLUTION_HEIGHTS: Record<RenderResolution, number> = {
  '720p': 720,
  '1080p': 1080,
  '4k': 2160,
};

export function computeResolutionScale(
  sceneHeight: number,
  resolution: RenderResolution
): number {
  const targetH = RESOLUTION_HEIGHTS[resolution] ?? 1080;
  return Math.min(4, Math.max(0.5, targetH / Math.max(64, sceneHeight)));
}

/**
 * Caps live inline canvas backing resolution to the element's actual physical pixels
 * (`cssHeight * dpr`), avoiding wasted 4K supersampling on a ~340px preview card while
 * unlocking the full requested 720p / 1080p / 4K buffer immediately in Fullscreen or MP4 export.
 */
export function computeDisplayFittedScale(
  sceneHeight: number,
  resolution: RenderResolution,
  options: { cssHeight?: number; dpr?: number; isFullscreen?: boolean } = {}
): { scale: number; outputHeight: number; fitted: boolean } {
  const targetH = RESOLUTION_HEIGHTS[resolution] ?? 1080;
  const dpr = Math.min(2, Math.max(1, options.dpr ?? 1));
  const rawUsefulH =
    !options.isFullscreen && options.cssHeight && options.cssHeight > 64
      ? Math.ceil((options.cssHeight * dpr) / 2) * 2
      : targetH;
  // Never drop below 540p inline so typography & scanlines always remain razor crisp
  const clampedH = Math.min(targetH, Math.max(540, rawUsefulH));
  const scale = Math.min(4, Math.max(0.5, clampedH / Math.max(64, sceneHeight)));
  const outputHeight = Math.max(2, Math.round((sceneHeight * scale) / 2) * 2);
  return { scale, outputHeight, fitted: !options.isFullscreen && outputHeight < targetH - 24 };
}

export function formatOutputDimensions(
  sceneWidth: number,
  sceneHeight: number,
  resolution: RenderResolution
): string {
  const scale = computeResolutionScale(sceneHeight, resolution);
  const w = Math.max(2, Math.round((sceneWidth * scale) / 2) * 2);
  const h = Math.max(2, Math.round((sceneHeight * scale) / 2) * 2);
  return `${w}×${h}`;
}

export interface PerfSnapshot {
  displayFps: number;
  renderMs: number;
  budgetPct: number;
  headroomFps: number;
  active: boolean;
  gpuActive: boolean;
}

export interface AggregatedPerf {
  activeCount: number;
  idleCount: number;
  totalCount: number;
  displayFps: number;
  totalRenderMs: number;
  budgetPct: number;
  headroomFps: number;
  loadLabel: 'Idle' | 'Light' | 'Moderate' | 'Heavy';
  gpuActive: boolean;
}

/**
 * Computes frame budget % and uncapped single-frame headroom FPS from display cadence and
 * measured JS+WebGPU submission time (`performance.now()` delta around `renderFrame`).
 */
export function computePerfMetrics(
  displayFps: number,
  renderMs: number
): { budgetPct: number; headroomFps: number; loadLabel: 'Idle' | 'Light' | 'Moderate' | 'Heavy' } {
  const safeFps = Math.max(1, Math.min(480, displayFps));
  const safeMs = Math.max(0, renderMs);
  const frameBudgetMs = 1000 / safeFps;
  const budgetPct = Math.min(100, Math.round((safeMs / frameBudgetMs) * 100));
  const headroomFps = Math.min(9999, Math.round(1000 / Math.max(0.15, safeMs)));
  const loadLabel =
    safeMs <= 0.01 ? 'Idle' : budgetPct < 25 ? 'Light' : budgetPct < 60 ? 'Moderate' : 'Heavy';
  return { budgetPct, headroomFps, loadLabel };
}

/**
 * Checks whether the URL enables the live FPS overlay HUD (`?fps=1`, `?fps=true`, or `?fps`).
 */
export function parseFpsFlag(search: string): boolean {
  if (!search) return false;
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  if (!params.has('fps')) return false;
  const val = (params.get('fps') ?? '').toLowerCase();
  return val === '' || val === '1' || val === 'true' || val === 'on';
}

/**
 * Throttles frame redraws when an explicit FPS cap (60 or 30) is chosen while keeping
 * `native` strictly synced to the monitor's VSync (`requestAnimationFrame`).
 */
export function shouldSkipCappedFrame(
  lastRenderTs: number,
  nowTs: number,
  fpsCap: FpsCap
): boolean {
  if (fpsCap === 'native' || lastRenderTs <= 0) return false;
  const minIntervalMs = (1000 / fpsCap) * 0.92;
  return nowTs - lastRenderTs < minIntervalMs;
}

/**
 * Aggregates live telemetry across all IntersectionObserver-managed doc sandboxes on `/docs`.
 */
export function aggregateSandboxPerf(
  entries: Record<string, PerfSnapshot>,
  totalCount: number
): AggregatedPerf {
  const list = Object.values(entries);
  const active = list.filter((e) => e.active);
  const activeCount = active.length;
  const idleCount = Math.max(0, totalCount - activeCount);

  if (activeCount === 0) {
    return {
      activeCount: 0,
      idleCount,
      totalCount,
      displayFps: 0,
      totalRenderMs: 0,
      budgetPct: 0,
      headroomFps: 0,
      loadLabel: 'Idle',
      gpuActive: list.some((e) => e.gpuActive),
    };
  }

  const displayFps = Math.round(
    active.reduce((sum, e) => sum + e.displayFps, 0) / activeCount
  );
  const totalRenderMs = Number(
    active.reduce((sum, e) => sum + e.renderMs, 0).toFixed(2)
  );
  const { budgetPct, headroomFps, loadLabel } = computePerfMetrics(
    displayFps || 60,
    totalRenderMs
  );

  return {
    activeCount,
    idleCount,
    totalCount,
    displayFps,
    totalRenderMs,
    budgetPct,
    headroomFps,
    loadLabel,
    gpuActive: active.some((e) => e.gpuActive),
  };
}
