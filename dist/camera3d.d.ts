import { type CameraBokehOptions, type ResolvedCameraBokeh } from './bokeh.js';
import { Prop, type Action, type TweenOptions, type Vec3 } from './reactive.js';
import { Node3D, type Mat4, type Vec3PropProxy } from './stage.js';
export interface CameraFlyToTarget {
    x?: number;
    y?: number;
    z?: number;
    position?: Vec3;
    lookAt?: Vec3 | Node3D;
    fov?: number;
    roll?: number;
    focusDistance?: number;
    aperture?: number;
    shutterAngle?: number;
}
export interface ProjectedPoint {
    x: number;
    y: number;
    depth: number;
    ndcZ: number;
    visible: boolean;
}
export interface OrbitOptions extends TweenOptions {
    /** Azimuth angle in degrees (delta when relative !== false, else absolute) */
    yaw: number;
    /** Elevation angle in degrees, clamped to [-85, 85] */
    pitch?: number;
    /** Orbit radius from target (defaults to current distance) */
    distance?: number;
    /** Default true: adds yaw/pitch to current spherical coordinates */
    relative?: boolean;
}
export interface FlyThroughOptions extends TweenOptions {
    /** Distance past portal center along portal normal (default 240) */
    overshoot?: number;
    /** Settled camera distance in front of nextTarget (default 900) */
    exitDistance?: number;
}
export interface CameraShakeOptions {
    /** Shake intensity 0..1 (scales quadratically as trauma^2) */
    trauma: number;
    /** Exponential decay rate per second (default 3.5) */
    decay?: number;
    /** Deterministic seed (default 1) */
    seed?: number;
    /** Timeline start time in seconds (default 0) */
    start?: number;
    /** Maximum translational offset in world units (default 24) */
    maxOffsetPx?: number;
    /** Maximum roll offset in degrees (default 2.5) */
    maxRollDeg?: number;
}
/** Right-handed lookAt view matrix (column-major, +Y up, camera looks down -Z). */
export declare function mat4LookAt(eye: [number, number, number], target: [number, number, number], up: [number, number, number]): Mat4;
/** Right-handed WebGPU perspective projection matrix (clip-space Z in [0, 1]). */
export declare function mat4PerspectiveWebGPU(fovDeg: number, aspect: number, near: number, far: number): Mat4;
/**
 * True 3D spatial camera with reactive `Prop<T>` pose, WebGPU `[0, 1]` `mat4` projection,
 * spherical `orbitAround`, `flyThrough`, auto-tracking `focusOn`, and deterministic `shake`.
 */
export declare class Camera3D {
    readonly x: Prop<number>;
    readonly y: Prop<number>;
    readonly z: Prop<number>;
    readonly targetX: Prop<number>;
    readonly targetY: Prop<number>;
    readonly targetZ: Prop<number>;
    readonly fov: Prop<number>;
    readonly roll: Prop<number>;
    readonly focusDistance: Prop<number>;
    readonly aperture: Prop<number>;
    readonly bokehCurvature: Prop<number>;
    readonly shutterAngle: Prop<number>;
    readonly position: Vec3PropProxy;
    readonly target: Vec3PropProxy;
    up: [number, number, number];
    near: number;
    far: number;
    /** Physical cinema-lens bokeh optics config (active whenever `aperture > 0`). */
    bokeh: ResolvedCameraBokeh;
    private focusTarget;
    private shakeSpec;
    constructor();
    private evalProp;
    private resolvePoint;
    /** Animates camera pose/lens smoothly to `pose` (`lookAt` resolves moving nodes at destination time). */
    flyTo(pose: CameraFlyToTarget, opts?: TweenOptions): Action;
    /**
     * Orbits smoothly along a constant-radius (or interpolated-radius) spherical arc around `nodeOrPoint`.
     * Compiles to deterministic piecewise segments on `x/y/z` so it composes cleanly with `flyTo()` and `seek(t)`.
     */
    orbitAround(nodeOrPoint: Node3D | Vec3, opts: OrbitOptions): Action;
    /**
     * Dives through a foreground `portalNode` along its world `-Z` normal and settles in front of `nextTarget`.
     */
    flyThrough(portalNode: Node3D, nextTarget: Node3D | Vec3, opts?: FlyThroughOptions): Action;
    /** Configures physical cinema-lens bokeh optics (polygonal iris blades, anamorphic oval squeeze, cat's-eye, rim, HDR highlight gain, LoCA). */
    setBokeh(opts: CameraBokehOptions): this;
    /** Evaluates effective bokeh configuration at time `t` (incorporating animated `bokehCurvature`). */
    getEffectiveBokeh(t?: number): ResolvedCameraBokeh;
    /** Automatically tracks `focusDistance` to a static point or moving `Node3D` (pass `null` to disable). */
    focusOn(nodeOrPoint: Node3D | Vec3 | null): this;
    /** Evaluates effective optical focus distance along camera forward axis at time `t`. */
    getEffectiveFocusDistance(t?: number): number;
    /** Adds a deterministic exponentially-decayed procedural camera shake starting at `opts.start`. */
    shake(opts: CameraShakeOptions): this;
    clearShake(): this;
    private evalShake;
    /** Evaluates the 4x4 column-major view matrix (lookAt + roll + deterministic shake). */
    getViewMatrix(t?: number): Mat4;
    /** Evaluates the 4x4 column-major WebGPU perspective projection matrix (Z in [0, 1]). */
    getProjectionMatrix(aspect: number, t?: number): Mat4;
    /** Evaluates combined `P * V` matrix. */
    getViewProjectionMatrix(aspect: number, t?: number): Mat4;
    /** Projects a 3D world point into 2D screen pixels (`+X` right, `+Y` down) + view depth + WebGPU `ndcZ`. */
    projectPoint(worldPos: Vec3, width: number, height: number, t?: number): ProjectedPoint;
    getProps(): Prop<any>[];
}
//# sourceMappingURL=camera3d.d.ts.map