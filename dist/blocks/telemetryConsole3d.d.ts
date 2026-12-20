import { Prop } from '../reactive.js';
import { Group3D, Node3D, type Node3DOptions } from '../stage.js';
export type TelemetryPreset = 'rust' | 'shader' | 'system';
export interface TelemetryConsole3DOptions extends Node3DOptions {
    /** Built-in log vocabulary preset (default `'rust'`). */
    preset?: TelemetryPreset;
    /** Optional custom log lines overriding preset. */
    lines?: readonly string[];
    /** Header tag printed above the console block (e.g. `'SYS // BORROWCK'`). */
    header?: string;
    /** Vivid accent color for sliding indicator bars & alert markers (default `'#EF4444'`). */
    accentColor?: string | Prop<string>;
    /** Monospace log text color (default `'rgba(226, 232, 240, 0.78)'`). */
    textColor?: string;
    /** Scroll speed in lines per second (default `2.6`). */
    scrollRate?: number;
    /** Deterministic seed for pseudo-random bar telemetry & hex counters (default `1`). */
    seed?: number;
    /** Show corner crosshair `+` & fine technical reticle hairlines (default `true`). */
    reticle?: boolean;
    /** Alignment of accent indicator bars (`'left' | 'right'`, default `'left'`). */
    align?: 'left' | 'right';
}
/**
 * Frameless 3D floating telemetry / log HUD console inspired by `@pxlpshr`'s dark-room shader reels.
 *
 * Place at real 3D foreground/background `z` depths (`z = -550..-280` or `z = +220..+380`)
 * around a sharp hero subject so the physical bokeh engine naturally softens it with real 3D parallax
 * while vivid crimson/accent telemetry bars and monospace streams pulse cleanly in HDR.
 */
export declare class TelemetryConsole3D extends Node3D {
    readonly type = "telemetryConsole3d";
    readonly accentColor: Prop<string>;
    readonly lines: readonly string[];
    readonly header: string;
    readonly textColor: string;
    readonly scrollRate: number;
    readonly seed: number;
    readonly reticle: boolean;
    readonly align: 'left' | 'right';
    constructor(opts?: TelemetryConsole3DOptions);
    getProps(): Prop<any>[];
    getDirtyHash(t: number): string | null;
    renderSurface(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void;
}
export interface TelemetryClusterOptions {
    id?: string;
    preset?: TelemetryPreset;
    lines?: readonly string[];
    accentColor?: string | Prop<string>;
    /** Number of floating consoles (`2..6`, default `4`). */
    count?: number;
    /** Depth of background consoles (negative Z, default `-440`). */
    backZ?: number;
    /** Depth of optional foreground edge consoles (positive Z, default `+280`). */
    frontZ?: number;
    /** Include subtle foreground periphery consoles (default `true`). */
    includeForeground?: boolean;
    /** Horizontal spread multiplier from center (default `1.0`). */
    spreadX?: number;
    /** Vertical spread multiplier from center (default `1.0`). */
    spreadY?: number;
    /** Base opacity of consoles (default `0.82`). */
    opacity?: number;
}
/**
 * Creates a ready-to-use 3D spatial cloud of out-of-focus `@pxlpshr`-style telemetry consoles
 * arranged cleanly around a center hero subject (zero center clutter, genuine 3D parallax & bokeh).
 */
export declare function createTelemetryCluster(opts?: TelemetryClusterOptions): {
    group: Group3D;
    consoles: TelemetryConsole3D[];
};
//# sourceMappingURL=telemetryConsole3d.d.ts.map