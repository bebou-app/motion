import { Prop, type Action } from '../reactive.js';
import { Node3D, type Node3DOptions } from '../stage.js';
export interface MacroCursorOptions extends Node3DOptions {
    /** Core arrow fill color (default '#F1F5FF'). */
    fillColor?: string;
    /** Luminous rim stroke color (default '#D8E8FF'). */
    strokeColor?: string;
    /** Soft optical halation glow color (default '#60A5FA'). */
    glowColor?: string;
    /** Initial arrow interior opacity 0..1 (default 0.22 — frosted outline at macro close-up, animate to 0.96 as camera pulls back). */
    fillOpacity?: number;
    /** Stroke width in reference 360px space (default 10). */
    strokeWidth?: number;
    /** Enable 3D perspective OLED RGB subpixel matrix on the cursor plane (default true). */
    oledMatrix?: boolean;
    /** OLED subpixel pitch in local units (default 5.2). */
    oledPitch?: number;
    /** OLED subpixel intensity 0..1 (default 0.92). */
    oledIntensity?: number;
}
/**
 * High-resolution luminous 3D macro pointer cursor with optional perspective-locked
 * OLED RGB subpixel matrix and animatable interior `fillOpacity` (translucent glowing
 * wireframe outline at extreme macro close-up -> solid bright cursor as the lens pulls back).
 */
export declare class MacroCursor extends Node3D {
    readonly type = "macroCursor";
    readonly fillOpacity: Prop<number>;
    readonly pressed: Prop<number>;
    fillColor: string;
    strokeColor: string;
    glowColor: string;
    strokeWidth: number;
    constructor(opts?: MacroCursorOptions);
    /** Crisp tactile press-and-release scale dip (`1 -> 0.84 -> 1`). */
    clickDip(opts?: {
        pressDuration?: number;
        releaseDuration?: number;
        delay?: number;
    }): Action;
    getProps(): Prop<any>[];
    getDirtyHash(t: number): string | null;
    renderSurface(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void;
}
//# sourceMappingURL=macroCursor.d.ts.map