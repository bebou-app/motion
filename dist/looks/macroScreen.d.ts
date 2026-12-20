import { type Action, type Prop } from '../reactive.js';
import type { ToneMapMode } from '../types.js';
import { type BaseStageLook } from './types.js';
export interface MacroScreenLookOptions {
    /** Master blend 0..1 (default 1). */
    mix?: number | Prop<number>;
    /**
     * Horizontal slit-scan tear & chromatic smear intensity 0..1 (default 0).
     * Spike `0 -> 1 -> 0` on cuts using `look.pulseGlitch()` for analog tape/whip transitions.
     */
    glitch?: number | Prop<number>;
    /** Subtle living horizontal micro-tear jitter on steady shots 0..1 (default 0.14). */
    ambientTear?: number | Prop<number>;
    /** RGB channel separation strength during glitch & ambient tears 0..1.5 (default 0.85). */
    glitchRgbSplit?: number | Prop<number>;
    /** Dual-Kawase optical halation & bloom gain 0..3 (default 0.52). */
    bloomIntensity?: number | Prop<number>;
    /** Luminance threshold for optical halation 0.1..3 (default 0.52). */
    bloomThreshold?: number | Prop<number>;
    /** Halation & anamorphic blur spread 0.2..4 (default 1.35). */
    bloomRadius?: number | Prop<number>;
    /** Horizontal cool-cinema anamorphic light streak 0..2 (default 0.28). */
    anamorphicStreak?: number | Prop<number>;
    /** Radial macro lens edge chromatic aberration 0..2 (default 0.45). */
    chromaticAberration?: number | Prop<number>;
    /** Dark-room elliptical spotlight vignette 0..1.5 (default 0.78). */
    vignette?: number | Prop<number>;
    /** High-frequency 35mm cinema film grain 0..0.3 (default 0.038). */
    grain?: number | Prop<number>;
    /** Cool optical halation/streak tint hex (default '#93C5FD'). */
    halationTint?: string | Prop<string>;
}
export interface MacroGlitchPulseOptions {
    /** Peak glitch intensity 0..1 (default 0.95). */
    peak?: number;
    /** Ramp-up duration in seconds (default 0.07). */
    attack?: number;
    /** Optional hold at peak in seconds (default 0.04). */
    hold?: number;
    /** Ramp-down duration in seconds (default 0.24). */
    decay?: number;
    /** Optional delay before pulse starts in seconds (default 0). */
    delay?: number;
}
/**
 * Macro OLED / Cinema Camera Look (`macroScreenLook`).
 *
 * Recreates the tactile look of a shallow-DOF macro cinema lens filming a dark OLED monitor:
 * multi-band horizontal analog scanline tear & chromatic slit-scan whip transitions (`glitch`),
 * living micro-row jitter (`ambientTear`), optical halation + cool anamorphic bloom,
 * radial macro lens chromatic aberration, deep dark-room vignette, and fine film grain.
 *
 * Pair with `Node3D` `oled: { enabled: true }` and `stage.camera.aperture` for perspective-locked
 * RGB OLED subpixels that organically melt into creamy optical bokeh outside the focal plane.
 */
export declare class MacroScreenLook implements BaseStageLook {
    readonly kind: "macroScreen";
    readonly mix: Prop<number>;
    readonly glitch: Prop<number>;
    readonly ambientTear: Prop<number>;
    readonly glitchRgbSplit: Prop<number>;
    readonly bloomIntensity: Prop<number>;
    readonly bloomThreshold: Prop<number>;
    readonly bloomRadius: Prop<number>;
    readonly anamorphicStreak: Prop<number>;
    readonly chromaticAberration: Prop<number>;
    readonly vignette: Prop<number>;
    readonly grain: Prop<number>;
    readonly halationTint: Prop<string>;
    constructor(opts?: MacroScreenLookOptions);
    /**
     * Returns a declarative timeline `Action` that spikes `glitch` (`0 -> peak -> 0`)
     * for crisp horizontal chromatic slit-scan transitions between shots.
     */
    pulseGlitch(opts?: MacroGlitchPulseOptions): Action;
    getProps(): Prop<any>[];
}
export declare function macroScreenLook(opts?: MacroScreenLookOptions): MacroScreenLook;
/**
 * Packs `MacroScreenLook` uniforms into a 16-byte-aligned Float32Array (20 floats = 80 bytes).
 *
 * Layout:
 *  - m0: (mix, glitch, ambientTear, glitchRgbSplit)
 *  - m1: (bloomIntensity, bloomThreshold, bloomRadius, anamorphicStreak)
 *  - m2: (chromaticAberration, vignette, grain, toneMapMode)
 *  - m3: (tintR_lin, tintG_lin, tintB_lin, timeSec)
 *  - m4: (outWidth, outHeight, frameIndex, 0)
 */
export declare function packMacroScreenUniforms(look: MacroScreenLook, outputWidth: number, outputHeight: number, t: number, frameIndex?: number, toneMapMode?: ToneMapMode | number): Float32Array;
/**
 * Self-contained WebGPU post-process shader for `MacroScreenLook`.
 * Strictly uses `textureSampleLevel(..., 0.0)` everywhere for WGSL uniformity compliance.
 */
export declare const MACRO_SCREEN_POST_WGSL = "\nstruct MacroScreenUniforms {\n  // m0: (mix, glitch, ambientTear, glitchRgbSplit)\n  m0: vec4<f32>,\n  // m1: (bloomIntensity, bloomThreshold, bloomRadius, anamorphicStreak)\n  m1: vec4<f32>,\n  // m2: (chromaticAberration, vignette, grain, toneMapMode)\n  m2: vec4<f32>,\n  // m3: (tintR_lin, tintG_lin, tintB_lin, timeSec)\n  m3: vec4<f32>,\n  // m4: (outWidth, outHeight, frameIndex, 0)\n  m4: vec4<f32>,\n};\n\n@group(0) @binding(0) var samp: sampler;\n@group(0) @binding(1) var hdrTex: texture_2d<f32>;\n@group(0) @binding(2) var<uniform> u: MacroScreenUniforms;\n\nstruct VsOut {\n  @builtin(position) pos: vec4<f32>,\n  @location(0) uv: vec2<f32>,\n};\n\n@vertex\nfn vs_post(@builtin(vertex_index) vid: u32) -> VsOut {\n  var pts = array<vec2<f32>, 3>(\n    vec2<f32>(-1.0, -1.0),\n    vec2<f32>( 3.0, -1.0),\n    vec2<f32>(-1.0,  3.0)\n  );\n  let p = pts[vid];\n  var out: VsOut;\n  out.pos = vec4<f32>(p, 0.0, 1.0);\n  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);\n  return out;\n}\n\nfn linToSrgb(c: vec3<f32>) -> vec3<f32> {\n  let x = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));\n  return select(\n    x * 12.92,\n    1.055 * pow(x, vec3<f32>(1.0 / 2.4)) - vec3<f32>(0.055),\n    x > vec3<f32>(0.0031308)\n  );\n}\n\nfn hash11(p: f32) -> f32 {\n  var x = fract(p * 0.1031);\n  x = x * (x + 33.33);\n  x = x * (x + x);\n  return fract(x);\n}\n\nfn hash12(p: vec2<f32>) -> f32 {\n  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);\n  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));\n  return fract((p3.x + p3.y) * p3.z);\n}\n\nfn ignNoise(px: vec2<f32>, frame: f32) -> f32 {\n  let p = px + vec2<f32>(frame * 5.588238, frame * 2.138923);\n  return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));\n}\n\nfn softKneeBright(c: vec3<f32>, threshold: f32) -> vec3<f32> {\n  let col = max(c, vec3<f32>(0.0));\n  let lum = max(col.r, max(col.g, col.b));\n  let knee = max(0.16, threshold * 0.35);\n  let soft = clamp(lum - threshold + knee, 0.0, 2.0 * knee);\n  let contrib = max(lum - threshold, (soft * soft) / max(4.0 * knee, 1e-4));\n  let scale = contrib / max(lum, 1e-4);\n  return col * scale;\n}\n\nfn sampleClamped(uv: vec2<f32>) -> vec3<f32> {\n  let suv = clamp(uv, vec2<f32>(0.0005), vec2<f32>(0.9995));\n  return max(textureSampleLevel(hdrTex, samp, suv, 0.0).rgb, vec3<f32>(0.0));\n}\n\nfn sampleDualKawaseBloom(uv: vec2<f32>, texel: vec2<f32>, threshold: f32, radius: f32) -> vec3<f32> {\n  // Smooth contiguous 3-ring Gaussian optical halation (zero discrete ghost copies on thin text)\n  let r1 = texel * (1.5 * radius);\n  let r2 = texel * (3.4 * radius);\n  let r3 = texel * (6.2 * radius);\n\n  var acc = softKneeBright(sampleClamped(uv), threshold) * 4.5;\n  var wSum = 4.5;\n\n  // Inner 8-tap ring (cardinal + diagonal)\n  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(-r1.x, 0.0)), threshold) * 2.4;\n  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>( r1.x, 0.0)), threshold) * 2.4;\n  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(0.0, -r1.y)), threshold) * 2.4;\n  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(0.0,  r1.y)), threshold) * 2.4;\n  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(-r1.x, -r1.y)), threshold) * 1.8;\n  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>( r1.x, -r1.y)), threshold) * 1.8;\n  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(-r1.x,  r1.y)), threshold) * 1.8;\n  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>( r1.x,  r1.y)), threshold) * 1.8;\n  wSum = wSum + 16.8;\n\n  // Mid 8-tap Gaussian ring\n  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(-r2.x, 0.0)), threshold) * 1.1;\n  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>( r2.x, 0.0)), threshold) * 1.1;\n  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(0.0, -r2.y)), threshold) * 1.1;\n  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(0.0,  r2.y)), threshold) * 1.1;\n  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(-r2.x * 0.72, -r2.y * 0.72)), threshold) * 0.9;\n  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>( r2.x * 0.72, -r2.y * 0.72)), threshold) * 0.9;\n  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(-r2.x * 0.72,  r2.y * 0.72)), threshold) * 0.9;\n  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>( r2.x * 0.72,  r2.y * 0.72)), threshold) * 0.9;\n  wSum = wSum + 8.0;\n\n  // Soft outer optical veil\n  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(-r3.x, 0.0)), threshold) * 0.45;\n  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>( r3.x, 0.0)), threshold) * 0.45;\n  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(0.0, -r3.y)), threshold) * 0.45;\n  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(0.0,  r3.y)), threshold) * 0.45;\n  wSum = wSum + 1.8;\n\n  return acc / wSum;\n}\n\nfn sampleAnamorphicStreak(uv: vec2<f32>, texel: vec2<f32>, threshold: f32, radius: f32) -> vec3<f32> {\n  // Dense horizontal Gaussian streak (tight 2.4px step prevents discrete ghosting on text)\n  var acc = vec3<f32>(0.0);\n  var wSum = 0.0;\n  let stepX = texel.x * (2.4 * radius);\n  for (var i: i32 = -7; i <= 7; i = i + 1) {\n    let fi = f32(i);\n    let w = exp(-(fi * fi) * 0.09);\n    acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(fi * stepX, 0.0)), threshold) * w;\n    wSum = wSum + w;\n  }\n  return acc / max(wSum, 1e-4);\n}\n\nfn toneMapHighlight(colIn: vec3<f32>, mode: f32) -> vec3<f32> {\n  let col = max(colIn, vec3<f32>(0.0));\n  let maxC = max(col.r, max(col.g, col.b));\n  if (mode < 0.5 || maxC <= 1.0) {\n    return clamp(col, vec3<f32>(0.0), vec3<f32>(1.0));\n  }\n  let excess = maxC - 1.0;\n  let normCol = col / maxC;\n  if (mode < 1.5) {\n    let agx = mat3x3<f32>(\n      vec3<f32>(0.84247906, 0.04232824, 0.04237565),\n      vec3<f32>(0.07843360, 0.87846864, 0.07843360),\n      vec3<f32>(0.07922375, 0.07916613, 0.87914297)\n    );\n    let rot = agx * col;\n    let rMax = max(rot.r, max(rot.g, rot.b));\n    let hue = mix(normCol, rot / max(rMax, 1e-5), 1.0 - exp(-excess * 0.72));\n    return clamp(mix(hue, vec3<f32>(1.0), 1.0 - exp(-excess * 0.44)), vec3<f32>(0.0), vec3<f32>(1.0));\n  }\n  let aces = mat3x3<f32>(\n    vec3<f32>(0.790, 0.070, 0.045),\n    vec3<f32>(0.155, 0.845, 0.115),\n    vec3<f32>(0.055, 0.085, 0.840)\n  );\n  let rot = aces * col;\n  let rMax = max(rot.r, max(rot.g, rot.b));\n  let hue = mix(normCol, rot / max(rMax, 1e-5), 1.0 - exp(-excess * 0.88));\n  return clamp(mix(hue, vec3<f32>(1.0), 1.0 - 1.0 / (1.0 + excess * 0.62)), vec3<f32>(0.0), vec3<f32>(1.0));\n}\n\n@fragment\nfn fs_macro_screen(inp: VsOut) -> @location(0) vec4<f32> {\n  let mixAmt = clamp(u.m0.x, 0.0, 1.0);\n  let glitch = clamp(u.m0.y, 0.0, 1.0) * mixAmt;\n  let ambientTear = clamp(u.m0.z, 0.0, 1.0) * mixAmt;\n  let rgbSplit = clamp(u.m0.w, 0.0, 1.5);\n\n  let bloomIntensity = u.m1.x;\n  let bloomThreshold = u.m1.y;\n  let bloomRadius = max(0.2, u.m1.z);\n  let anamorphic = u.m1.w;\n\n  let chromaAmt = u.m2.x;\n  let vignetteAmt = u.m2.y;\n  let grainAmt = u.m2.z;\n  let toneMapMode = u.m2.w;\n\n  let tintCol = u.m3.rgb;\n  let timeSec = u.m3.w;\n  let frame = u.m4.z;\n\n  let dims = vec2<f32>(textureDimensions(hdrTex, 0));\n  let texel = vec2<f32>(1.0) / max(dims, vec2<f32>(1.0));\n\n  // Quantized step clocks so analog scanline tears crackle organically instead of swimming\n  let tickFast = floor(timeSec * 28.0);\n  let tickSlow = floor(timeSec * 10.0);\n\n  // Multi-scale horizontal row bands (fine 3px scanlines, medium 18px ribbons, wide 72px shear bands)\n  let rowFine = floor(inp.uv.y * 320.0);\n  let rowMed = floor(inp.uv.y * 62.0);\n  let rowWide = floor(inp.uv.y * 15.0);\n\n  let hFine = hash12(vec2<f32>(rowFine, tickFast)) * 2.0 - 1.0;\n  let hMed = hash12(vec2<f32>(rowMed, tickFast + 17.3)) * 2.0 - 1.0;\n  let hWide = hash12(vec2<f32>(rowWide, tickSlow + 91.7)) * 2.0 - 1.0;\n\n  // Sparse living micro-tear bands on steady frames (only ~7% of ribbons jitter subtly)\n  let tearGate = step(0.925, hash12(vec2<f32>(rowMed, tickSlow + 3.1)));\n  let fineGate = step(0.86, hash12(vec2<f32>(rowFine, tickFast + 5.7)));\n  let ambientShiftX =\n    ambientTear * (tearGate * hMed * 0.016 + fineGate * hFine * 0.0055);\n\n  // Heavy horizontal slit-scan shear during glitch transition bursts\n  let g2 = glitch * glitch;\n  let glitchShiftX =\n    glitch * (hFine * 0.045 + hMed * 0.11 + hWide * 0.16) * (0.45 + 0.55 * abs(hMed)) +\n    g2 * hFine * 0.14;\n  let totalShiftX = ambientShiftX + glitchShiftX;\n\n  let warpedUv = vec2<f32>(inp.uv.x + totalShiftX, inp.uv.y);\n\n  // Radial macro lens chromatic dispersion + horizontal tear RGB split\n  let centered = inp.uv - vec2<f32>(0.5);\n  let rad2 = dot(centered, centered);\n  let lensShift = centered * rad2 * chromaAmt * mixAmt * 0.016;\n  let tearSplit = vec2<f32>(\n    (abs(ambientShiftX) * 1.15 + glitch * (0.012 + 0.032 * abs(hMed))) * rgbSplit,\n    0.0\n  );\n\n  var hdrCol = vec3<f32>(0.0);\n  if (glitch > 0.025) {\n    // 9-tap directional horizontal slit-scan smear turning bright UI glyphs into luminous streaks\n    let smearSpan = (0.028 + 0.135 * glitch) * (0.55 + 0.75 * abs(hFine));\n    var acc = vec3<f32>(0.0);\n    var wSum = 0.0;\n    for (var i: i32 = -4; i <= 4; i = i + 1) {\n      let fi = f32(i) * 0.25;\n      let w = exp(-abs(fi) * 1.35);\n      let sBase = warpedUv + vec2<f32>(fi * smearSpan, 0.0);\n      let r = sampleClamped(sBase + lensShift + tearSplit).r;\n      let g = sampleClamped(sBase).g;\n      let b = sampleClamped(sBase - lensShift - tearSplit * 1.15).b;\n      acc = acc + vec3<f32>(r, g, b) * w;\n      wSum = wSum + w;\n    }\n    hdrCol = acc / max(wSum, 1e-4);\n    // Subtle luminous scanline modulation inside active glitch streaks\n    let scanPulse = 0.88 + 0.24 * sin(inp.pos.y * 1.4 + tickFast * 2.1);\n    hdrCol = hdrCol * mix(1.0, scanPulse, glitch * 0.65);\n  } else {\n    let r = sampleClamped(warpedUv + lensShift + tearSplit).r;\n    let g = sampleClamped(warpedUv).g;\n    let b = sampleClamped(warpedUv - lensShift - tearSplit).b;\n    hdrCol = vec3<f32>(r, g, b);\n  }\n\n  // Dual-Kawase optical halation & bloom\n  if (bloomIntensity * mixAmt > 0.001) {\n    let bloom = sampleDualKawaseBloom(warpedUv, texel, bloomThreshold, bloomRadius);\n    let bloomTint = mix(vec3<f32>(1.0), tintCol, 0.42);\n    hdrCol = hdrCol + bloom * bloomTint * bloomIntensity * mixAmt;\n  }\n\n  // Horizontal cool anamorphic streak (amplified subtly during glitch bursts)\n  let effStreak = (anamorphic + glitch * 0.55) * mixAmt;\n  if (effStreak > 0.001) {\n    let streak = sampleAnamorphicStreak(warpedUv, texel, bloomThreshold * 0.88, bloomRadius);\n    hdrCol = hdrCol + streak * tintCol * effStreak * 0.62;\n  }\n\n  // Deep dark-room optical spotlight vignette\n  if (vignetteAmt * mixAmt > 0.001) {\n    let vVec = centered * vec2<f32>(1.18, 1.32);\n    let vDist = length(vVec);\n    let vig = 1.0 - smoothstep(0.28, 0.92, vDist) * clamp(vignetteAmt, 0.0, 1.35) * mixAmt;\n    hdrCol = hdrCol * max(vig, 0.02);\n  }\n\n  let mapped = toneMapHighlight(hdrCol, toneMapMode);\n  var srgb = linToSrgb(mapped);\n\n  // Subtle 35mm cinema film grain + anti-banding IGN dither\n  let n = ignNoise(inp.pos.xy, frame) - 0.5;\n  let grainSig = n * grainAmt * mixAmt;\n  let ditherSig = n / 255.0;\n  srgb = clamp(srgb + vec3<f32>(grainSig + ditherSig), vec3<f32>(0.0), vec3<f32>(1.0));\n\n  return vec4<f32>(srgb, 1.0);\n}\n";
//# sourceMappingURL=macroScreen.d.ts.map