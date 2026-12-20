import { Prop } from '../reactive.js';
export type LookKind = 'spatialGlass' | 'dither' | 'ascii' | 'halftone' | 'pixel' | 'macroScreen';
export interface BaseStageLook {
    readonly kind: LookKind;
    readonly mix: Prop<number>;
    getProps(): Prop<any>[];
}
export interface NodeGlassOptions {
    enabled?: boolean;
    ior?: number;
    roughness?: number;
    tint?: string;
    rimSpecular?: number;
}
export interface NodeOledOptions {
    enabled?: boolean;
    /** Modulation strength of perspective-locked RGB OLED subpixel triads (0..1, default 0.78). */
    intensity?: number;
    /** Virtual OLED pixel pitch in node local units (default 3.0; larger = macro close-up). */
    pitch?: number;
}
/** Resolves a numeric value or existing reactive `Prop<number>` into a `Prop<number>`. */
export declare function resolveLookProp(val: number | Prop<number> | undefined, fallback: number): Prop<number>;
/** Resolves a hex color string or existing reactive `Prop<string>` into a color `Prop<string>`. */
export declare function resolveLookColorProp(val: string | Prop<string> | undefined, fallback: string): Prop<string>;
/** Evaluates a reactive prop at time `t`, honoring live imperative overrides when active. */
export declare function evalLookProp<T>(prop: Prop<T>, t: number): T;
//# sourceMappingURL=types.d.ts.map