import { Group3D, Node3D, type Node3DOptions } from '../stage.js';
export type BokehFieldLayout = 'tidal' | 'orbital' | 'afterglow';
export interface BokehField3DOptions extends Node3DOptions {
    /** Spatial arrangement preset (`'tidal'` flowing dual-helix ribbon, `'orbital'` architectural constellation, `'afterglow'` rising fiber tips; default `'tidal'`). */
    layout?: BokehFieldLayout;
    /** Number of 3D depth slices spanning `[zMin, zMax]` (`4..14`, default `9`). */
    slices?: number;
    /** Particles per depth slice (`6..40`, default `18`). */
    pointsPerSlice?: number;
    /** Backmost depth in world units (default `-540`). */
    zMin?: number;
    /** Frontmost depth in world units (default `+340`). */
    zMax?: number;
    /** HDR color palette for luminous bokeh points. */
    colors?: readonly string[];
    /** HDR emissive intensity multiplier driving specular bokeh discs (default `4.2`). */
    emissive?: number;
    /** Motion speed multiplier (default `1.0`). */
    speed?: number;
    /** Deterministic random seed (default `7`). */
    seed?: number;
}
declare class BokehDepthSlice extends Node3D {
    readonly type = "bokehDepthSlice";
    private readonly sliceIndex;
    private readonly totalSlices;
    private readonly layout;
    private readonly count;
    private readonly colors;
    private readonly speed;
    private readonly seed;
    constructor(opts: {
        id: string;
        sliceIndex: number;
        totalSlices: number;
        z: number;
        width: number;
        height: number;
        layout: BokehFieldLayout;
        count: number;
        colors: readonly string[];
        emissive: number;
        speed: number;
        seed: number;
        renderOrder: number;
    });
    getDirtyHash(t: number): string | null;
    renderSurface(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void;
}
/**
 * 3D depth-stratified HDR luminous bokeh field (`'tidal'`, `'orbital'`, `'afterglow'`).
 *
 * Emits crisp point-light sources across real 3D `z` depths so `GpuStage3D`'s analytical
 * multi-scale bokeh engine projects them into true razor-sharp polygonal hexagons or
 * buttery circular bokeh discs as they pass through the camera's focal plane.
 */
export declare class BokehField3D extends Group3D {
    readonly layout: BokehFieldLayout;
    readonly slices: BokehDepthSlice[];
    constructor(opts?: BokehField3DOptions);
}
export {};
//# sourceMappingURL=bokehField3d.d.ts.map