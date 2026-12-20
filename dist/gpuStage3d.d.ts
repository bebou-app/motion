/**
 * True 3D WebGPU Stage Renderer (`GpuStage3D`) for Bebou Motion v2.
 *
 * Renders a reactive `Stage` + nested `Group3D` / `Node3D` hierarchy using:
 *  - Full 4x4 column-major `MVP = P * V * M_world` perspective matrices (WebGPU clip Z in [0, 1])
 *  - Back-to-front view-space depth sorting + near-plane frustum guard (clean fly-throughs)
 *  - Dirty-hash GPU texture caching & zero-copy `HTMLVideoElement`/`ImageBitmap` upload
 *  - Lazy 6-level linear premultiplied `rgba16float` mipmap pyramids + 20-tap Vogel circular DoF bokeh
 *  - Per-vertex screen-space velocity motion blur (`prevMVP` vs `currMVP`) with near-plane clamp
 *  - Optional analytical infinite studio floor with anti-aliased grid + soft contact/ambient shadows
 *  - Linear `rgba16float` HDR stage with midtone-preserving AgX / ACES tone-mapping + IGN dither
 *  - Automatic Canvas 2D fallback when WebGPU is unavailable.
 */
import { type Stage } from './stage.js';
import type { ToneMapMode } from './types.js';
export interface StudioFloorOptions {
    /** World Y coordinate of the studio floor plane (default -320) */
    y?: number;
    /** Base floor color hex (default follows stage background) */
    color?: string;
    /** Subtle grid line color hex (default '#CBD5E1' on light / '#27272A' on dark) */
    gridColor?: string;
    /** World-space spacing between grid lines (default 120) */
    gridSpacing?: number;
    /** Radial distance where floor fades cleanly into background (default 2400) */
    fadeRadius?: number;
    /** Analytical contact + ambient shadow strength (0..1, default 0.34) */
    shadowOpacity?: number;
}
export interface GpuStage3DOptions {
    width?: number;
    height?: number;
    dpr?: number;
    toneMap?: ToneMapMode;
    floor?: boolean | StudioFloorOptions;
    maxTextureDim?: number;
    /** Optional explicit fallback flag for testing Canvas 2D path */
    preferWebGPU?: boolean;
}
export interface RenderStageOptions {
    dt?: number;
    skipSeek?: boolean;
    frameIndex?: number;
}
/**
 * True 3D WebGPU renderer for reactive `Stage` graphs with Canvas 2D fallback.
 */
export declare class GpuStage3D {
    readonly canvas: HTMLCanvasElement;
    readonly usedWebGPU: boolean;
    private width;
    private height;
    private dpr;
    private toneMap;
    private floorOpts;
    private maxTextureDim;
    private device;
    private gpuCtx;
    private swapFormat;
    private stageFormat;
    private sampler;
    private hdrTex;
    private hdrView;
    private hdrW;
    private hdrH;
    private refractTex;
    private refractView;
    private refractW;
    private refractH;
    private floorPipeline;
    private floorUniformBuf;
    private floorBindGroup;
    private quadPipeline;
    private swapQuadPipeline;
    private liquidGlassPipeline;
    private ditherWavePipeline;
    private lightRibbonPipeline;
    private convertPipeline;
    private downPipeline;
    private tonePipeline;
    private toneUniformBuf;
    private toneBindGroup;
    private cocPipeline;
    private bokehCellsPipeline;
    private bokehCoarsePipeline;
    private bokehCompositePipeline;
    private bokehUniformBuf;
    private bokehNearUniformBuf;
    private cocTex;
    private cocView;
    private nearCellLightTex;
    private nearCellLightView;
    private nearCellMomentTex;
    private nearCellMomentView;
    private farCellLightTex;
    private farCellLightView;
    private farCellMomentTex;
    private farCellMomentView;
    private coarseFarTex;
    private coarseFarView;
    private coarseNearTex;
    private coarseNearView;
    private bokehOutTex;
    private bokehOutView;
    private bokehNearCellsBindGroup;
    private bokehFarCellsBindGroup;
    private bokehCoarseBindGroup;
    private bokehCompositeBindGroup;
    private bokehW;
    private bokehH;
    private lookPipelines;
    private lookUniformBufs;
    private lookBindGroups;
    private gpuCache;
    private ditherWaveCache;
    private lightRibbonCache;
    private scratchCanvas;
    private scratchCtx;
    private ctx2d;
    private cache2d;
    private frameCounter;
    private constructor();
    static create(canvas: HTMLCanvasElement, opts?: GpuStage3DOptions): Promise<GpuStage3D>;
    private initWebGPU;
    private ensureHdrTarget;
    private ensureRefractTarget;
    private ensureBokehTargets;
    resize(width: number, height: number, dpr?: number): void;
    /** Prepares async node assets (e.g. `HtmlSurface`, `VideoPlate`) before deterministic export frames. */
    prepareFrame(stage: Stage, t: number): Promise<void>;
    /** Flattens visible renderable nodes, sorted back-to-front. */
    private collectRenderables;
    /** Renders `stage` at time `t` (or current live state when `opts.skipSeek === true`). */
    render(stage: Stage, t: number, opts?: RenderStageOptions): void;
    private writeQuadUniforms;
    private ensureNodeGpuTexture;
    private getAssetDimensions;
    private ensureLightRibbonCache;
    private ensureDitherWaveGpuTextures;
    private encodeMipChain;
    private encodeFloor;
    private renderCanvas2DFallback;
    dispose(): void;
}
//# sourceMappingURL=gpuStage3d.d.ts.map