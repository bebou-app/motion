import { type BeatGrid, type BeatGridOptions } from './beats.js';
import { Camera3D } from './camera3d.js';
import type { BaseStageLook, NodeGlassOptions, NodeOledOptions } from './looks/types.js';
import { Prop, type ActHelpers, type Action, type SpringSpec, type TweenOptions, type Vec3 } from './reactive.js';
import { Soundtrack, type SoundtrackHandle, type SoundtrackOptions, type SoundtrackSource } from './soundtrack.js';
import type { RenderAssetSource, SpringConfig } from './types.js';
export type { CameraFlyToTarget } from './camera3d.js';
export { Camera3D as CameraProxy } from './camera3d.js';
/** 16-element column-major 4x4 transformation matrix (WGSL `mat4x4<f32>` compatible). */
export type Mat4 = Float32Array;
export declare function mat4Identity(): Mat4;
export declare function mat4Multiply(a: Mat4, b: Mat4): Mat4;
/** Builds column-major `T(x, y, z) * Rz(rotZ) * Ry(rotY) * Rx(rotX) * S(sx, sy, sz)` (angles in degrees). */
export declare function mat4FromTRS(tx: number, ty: number, tz: number, rotXDeg: number, rotYDeg: number, rotZDeg: number, sx: number, sy: number, sz: number): Mat4;
/** Transforms a 3D point `(x, y, z, 1)` by column-major `Mat4`, returning `[x, y, z, w]`. */
export declare function mat4TransformPoint(m: Mat4, x: number, y: number, z: number): [number, number, number, number];
/**
 * Exact column-major 4x4 cofactor matrix inverse.
 * Returns identity if `m` is singular (`|det| < 1e-12`) or non-finite.
 */
export declare function mat4Invert(m: Mat4): Mat4;
export declare function unpackVec3(v: Vec3): [number, number, number];
export interface Vec3PropProxy {
    readonly value: [number, number, number];
    at(t: number): [number, number, number];
    to(target: Vec3, opts?: TweenOptions): Action;
    fromTo(from: Vec3, to: Vec3, opts?: TweenOptions): Action;
    set(value: Vec3): void;
    setInitial(value: Vec3): void;
    springTo(target: Vec3, cfg?: SpringConfig | SpringSpec): void;
}
export interface ScalePropProxy {
    readonly value: [number, number, number];
    at(t: number): [number, number, number];
    to(target: number | Vec3, opts?: TweenOptions): Action;
    fromTo(from: number | Vec3, to: number | Vec3, opts?: TweenOptions): Action;
    set(value: number | Vec3): void;
    setInitial(value: number | Vec3): void;
    springTo(target: number | Vec3, cfg?: SpringConfig | SpringSpec): void;
}
export declare function createVec3Proxy(px: Prop<number>, py: Prop<number>, pz: Prop<number>): Vec3PropProxy;
export interface Node3DOptions {
    id?: string;
    x?: number;
    y?: number;
    z?: number;
    position?: Vec3;
    rotX?: number;
    rotY?: number;
    rotZ?: number;
    rotation?: Vec3;
    scale?: number | Vec3;
    scaleX?: number;
    scaleY?: number;
    scaleZ?: number;
    opacity?: number;
    visible?: boolean;
    emissive?: number;
    /** Decoupled chroma-preserving bloom boost feeding the Dual-Kawase HDR pyramid (default 0) */
    bloomBoost?: number;
    /** Opt-in/opt-out of stage-wide stylized looks like dither/ascii/pixel (default true; false keeps crisp full-color HDR) */
    stylize?: boolean;
    /** Optional physical glass material config for spatialGlassLook */
    glass?: NodeGlassOptions;
    /** Optional perspective-locked 3D OLED RGB subpixel phosphor matrix (attenuates with DoF bokeh) */
    oled?: NodeOledOptions;
    width?: number;
    height?: number;
    /** Explicit painter-order bias (default 0; higher renders on top, e.g. Cursor3D = 100) */
    renderOrder?: number;
    /** Whether this node casts an analytical shadow onto the studio floor (default false on base/group) */
    castShadow?: boolean;
    /** Preferred rasterization DPR for Canvas2D-backed nodes (default 2) */
    dpr?: number;
}
/**
 * Base composable 3D scene-graph node with reactive `Prop<T>` transforms and world-matrix inheritance.
 */
export declare class Node3D {
    readonly id: string;
    readonly type: string;
    readonly x: Prop<number>;
    readonly y: Prop<number>;
    readonly z: Prop<number>;
    readonly rotX: Prop<number>;
    readonly rotY: Prop<number>;
    readonly rotZ: Prop<number>;
    readonly scaleX: Prop<number>;
    readonly scaleY: Prop<number>;
    readonly scaleZ: Prop<number>;
    readonly opacity: Prop<number>;
    readonly visible: Prop<boolean>;
    readonly emissive: Prop<number>;
    readonly bloomBoost: Prop<number>;
    readonly width: Prop<number>;
    readonly height: Prop<number>;
    readonly position: Vec3PropProxy;
    readonly rotation: Vec3PropProxy;
    readonly scale: ScalePropProxy;
    stylize: boolean;
    glass?: NodeGlassOptions;
    oled?: NodeOledOptions;
    renderOrder: number;
    castShadow: boolean;
    dpr: number;
    parent: Node3D | null;
    /** @internal Back-reference set on `Stage.root` so nested nodes can discover stage resources (e.g. soundtrack). */
    _stage: Stage | null;
    private readonly _children;
    constructor(opts?: Node3DOptions);
    /** Optional dirty-hash cache key for GPU texture reuse (`null` = upload every frame). */
    getDirtyHash?(t: number): string | null;
    /** Optional zero-copy GPU texture source (e.g. HTMLVideoElement, ImageBitmap). */
    getTextureSource?(t: number): RenderAssetSource | null;
    /** Optional HiDPI Canvas 2D surface renderer for vector/UI/code nodes. */
    renderSurface?(ctx: CanvasRenderingContext2D, width: number, height: number, t: number): void;
    /** Optional async frame preparation hook (e.g. video seek or SVG/HTML rasterization). */
    prepare?(t: number): Promise<void>;
    /** Optional resource cleanup hook. */
    dispose?(): void;
    get children(): readonly Node3D[];
    add(...nodes: Node3D[]): this;
    remove(...nodes: Node3D[]): this;
    getProps(): Prop<any>[];
    /** Evaluates local 4x4 transform matrix at time `t` (or current live/seeked value if `t` omitted). */
    getLocalMatrix(t?: number): Mat4;
    /** Evaluates world 4x4 transform matrix by concatenating parent transforms. */
    getWorldMatrix(t?: number): Mat4;
    /** Walks ancestor chain to find the owning `Stage`, if attached. */
    findStage(): Stage | null;
    /** Returns world-space `[x, y, z]` origin of this node. */
    getWorldPosition(t?: number): [number, number, number];
}
export declare class Group3D extends Node3D {
    readonly type = "group";
}
export interface StageOptions {
    width?: number;
    height?: number;
    fps?: number;
    duration?: number;
    background?: string;
    look?: BaseStageLook | string | Record<string, unknown>;
}
export interface StagePointer {
    readonly x: Prop<number>;
    readonly y: Prop<number>;
    readonly active: Prop<boolean>;
}
/**
 * Root reactive TypeScript scene graph supporting both 0.000-drift deterministic `seek(t)`
 * and live 120 Hz imperative mutation (`stepLive(dt)`).
 */
export declare class Stage {
    width: number;
    height: number;
    readonly fps: number;
    readonly background: Prop<string>;
    look?: BaseStageLook | string | Record<string, unknown>;
    readonly root: Group3D;
    readonly camera: Camera3D;
    /** Normalized `[0..1]` pointer signals (excluded from `seek(t)` so live interaction persists). */
    readonly pointer: StagePointer;
    /** Normalized `[0..1]` scroll progress signal (excluded from `seek(t)` so live scrolling persists). */
    readonly scroll: Prop<number>;
    private explicitDuration?;
    private compiledEnd;
    private _currentTime;
    private frameCallbacks;
    private soundtrackHandle;
    constructor(opts?: StageOptions);
    get duration(): number;
    get currentTime(): number;
    /** Resizes the stage logical dimensions (e.g. `stage.setSize(1080, 1920)` for 9:16 vertical). */
    setSize(width: number, height: number): this;
    add(...nodes: Node3D[]): this;
    remove(...nodes: Node3D[]): this;
    soundtrack(source: SoundtrackSource, options?: SoundtrackOptions): SoundtrackHandle;
    /** Attaches an already-decoded `Soundtrack` or `SoundtrackHandle` without re-running FFT, or `null` to clear. */
    useSoundtrack(track: Soundtrack | SoundtrackHandle | null): SoundtrackHandle | null;
    getSoundtrack(): SoundtrackHandle | null;
    /** Creates a deterministic musical `BeatGrid` at `bpm` beats per minute. */
    beats(bpm: number, opts?: BeatGridOptions): BeatGrid;
    act(fn: (helpers: ActHelpers) => Action | Action[] | void): this;
    traverse(visitor: (node: Node3D) => void): void;
    private allProps;
    /** Registers a per-frame live callback executed before `stepLive(dt)` and rendering. Returns an unsubscribe function. */
    onFrame(fn: (t: number, dt: number) => void): () => void;
    /** Runs all registered per-frame callbacks. */
    runFrameCallbacks(t: number, dt: number): void;
    /** Advances timeline time on all props without clearing active live springs/overrides. */
    advanceTime(t: number): void;
    /** Returns true if any prop on the stage has an unsettled live spring target. */
    hasActiveLiveSprings(): boolean;
    /** Evaluates every reactive property in the stage deterministically at time `t` (clears live overrides). */
    seek(t: number): void;
    /** Steps all live analytical springs by `dt` seconds (clamped <= 0.05s) without mutating timeline tracks. */
    stepLive(dt: number): void;
    /** Clears live overrides across all props, returning cleanly to deterministic timeline values. */
    resetLive(): void;
    getCompiledDuration(): number;
}
export type LayoutAlign = 'start' | 'center' | 'end';
export interface LayoutOptions {
    gap?: number;
    align?: LayoutAlign;
    x?: number;
    y?: number;
    z?: number;
}
export type AlignAnchor = 'left' | 'right' | 'top' | 'bottom' | 'center' | 'front' | 'back';
/** Lays out `nodes` horizontally centered around `(x, y)` with uniform `gap`. */
export declare function row(nodes: Node3D[], opts?: LayoutOptions): Node3D[];
/** Lays out `nodes` vertically (top-to-bottom in +Y-up coordinates) centered around `(x, y)` with uniform `gap`. */
export declare function stack(nodes: Node3D[], opts?: LayoutOptions): Node3D[];
/** Positions `node` relative to `other` along `anchor` with optional `gap` (default 24). */
export declare function alignTo(node: Node3D, other: Node3D, anchor: AlignAnchor, gap?: number): Node3D;
//# sourceMappingURL=stage.d.ts.map