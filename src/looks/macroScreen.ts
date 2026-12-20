import { clamp } from '../math.js';
import { createChainAction, type Action, type Prop } from '../reactive.js';
import type { ToneMapMode } from '../types.js';
import { parseHexRgb01, srgbChannelToLinear, TONE_MAP_INDEX } from '../webgpu.js';
import {
  evalLookProp,
  resolveLookColorProp,
  resolveLookProp,
  type BaseStageLook,
} from './types.js';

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
export class MacroScreenLook implements BaseStageLook {
  public readonly kind = 'macroScreen' as const;
  public readonly mix: Prop<number>;
  public readonly glitch: Prop<number>;
  public readonly ambientTear: Prop<number>;
  public readonly glitchRgbSplit: Prop<number>;
  public readonly bloomIntensity: Prop<number>;
  public readonly bloomThreshold: Prop<number>;
  public readonly bloomRadius: Prop<number>;
  public readonly anamorphicStreak: Prop<number>;
  public readonly chromaticAberration: Prop<number>;
  public readonly vignette: Prop<number>;
  public readonly grain: Prop<number>;
  public readonly halationTint: Prop<string>;

  constructor(opts: MacroScreenLookOptions = {}) {
    this.mix = resolveLookProp(opts.mix, 1);
    this.glitch = resolveLookProp(opts.glitch, 0);
    this.ambientTear = resolveLookProp(opts.ambientTear, 0.14);
    this.glitchRgbSplit = resolveLookProp(opts.glitchRgbSplit, 0.85);
    this.bloomIntensity = resolveLookProp(opts.bloomIntensity, 0.52);
    this.bloomThreshold = resolveLookProp(opts.bloomThreshold, 0.52);
    this.bloomRadius = resolveLookProp(opts.bloomRadius, 1.35);
    this.anamorphicStreak = resolveLookProp(opts.anamorphicStreak, 0.28);
    this.chromaticAberration = resolveLookProp(opts.chromaticAberration, 0.45);
    this.vignette = resolveLookProp(opts.vignette, 0.78);
    this.grain = resolveLookProp(opts.grain, 0.038);
    this.halationTint = resolveLookColorProp(opts.halationTint, '#93C5FD');
  }

  /**
   * Returns a declarative timeline `Action` that spikes `glitch` (`0 -> peak -> 0`)
   * for crisp horizontal chromatic slit-scan transitions between shots.
   */
  pulseGlitch(opts: MacroGlitchPulseOptions = {}): Action {
    const peak = clamp(opts.peak ?? 0.95, 0, 1);
    const attack = Math.max(0.01, opts.attack ?? 0.07);
    const hold = Math.max(0, opts.hold ?? 0.04);
    const decay = Math.max(0.02, opts.decay ?? 0.24);
    const delay = Math.max(0, opts.delay ?? 0);

    const steps: Action[] = [];
    if (delay > 0) {
      steps.push({ kind: 'wait', duration: delay });
    }
    steps.push(this.glitch.to(peak, { duration: attack, ease: 'easeOutCubic' }));
    if (hold > 0) {
      steps.push({ kind: 'wait', duration: hold });
    }
    steps.push(this.glitch.to(0, { duration: decay, ease: 'easeOutExpo' }));
    return createChainAction(steps);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getProps(): Prop<any>[] {
    return [
      this.mix,
      this.glitch,
      this.ambientTear,
      this.glitchRgbSplit,
      this.bloomIntensity,
      this.bloomThreshold,
      this.bloomRadius,
      this.anamorphicStreak,
      this.chromaticAberration,
      this.vignette,
      this.grain,
      this.halationTint,
    ];
  }
}

export function macroScreenLook(opts?: MacroScreenLookOptions): MacroScreenLook {
  return new MacroScreenLook(opts);
}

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
export function packMacroScreenUniforms(
  look: MacroScreenLook,
  outputWidth: number,
  outputHeight: number,
  t: number,
  frameIndex = 0,
  toneMapMode: ToneMapMode | number = 'agx'
): Float32Array {
  const buf = new Float32Array(20);
  const [tr, tg, tb] = parseHexRgb01(evalLookProp(look.halationTint, t));
  const tmNum =
    typeof toneMapMode === 'number'
      ? toneMapMode
      : (TONE_MAP_INDEX[toneMapMode] ?? TONE_MAP_INDEX.agx);

  buf[0] = clamp(evalLookProp(look.mix, t), 0, 1);
  buf[1] = clamp(evalLookProp(look.glitch, t), 0, 1);
  buf[2] = clamp(evalLookProp(look.ambientTear, t), 0, 1);
  buf[3] = clamp(evalLookProp(look.glitchRgbSplit, t), 0, 1.5);

  buf[4] = clamp(evalLookProp(look.bloomIntensity, t), 0, 3);
  buf[5] = clamp(evalLookProp(look.bloomThreshold, t), 0.1, 3);
  buf[6] = clamp(evalLookProp(look.bloomRadius, t), 0.2, 4);
  buf[7] = clamp(evalLookProp(look.anamorphicStreak, t), 0, 2);

  buf[8] = clamp(evalLookProp(look.chromaticAberration, t), 0, 2);
  buf[9] = clamp(evalLookProp(look.vignette, t), 0, 1.5);
  buf[10] = clamp(evalLookProp(look.grain, t), 0, 0.3);
  buf[11] = Number.isFinite(tmNum) ? tmNum : 1;

  buf[12] = srgbChannelToLinear(tr);
  buf[13] = srgbChannelToLinear(tg);
  buf[14] = srgbChannelToLinear(tb);
  buf[15] = Number.isFinite(t) ? t : 0;

  buf[16] = Math.max(1, outputWidth);
  buf[17] = Math.max(1, outputHeight);
  buf[18] = Number.isFinite(frameIndex) ? frameIndex : 0;
  buf[19] = 0;

  return buf;
}

/**
 * Self-contained WebGPU post-process shader for `MacroScreenLook`.
 * Strictly uses `textureSampleLevel(..., 0.0)` everywhere for WGSL uniformity compliance.
 */
export const MACRO_SCREEN_POST_WGSL = /* wgsl */ `
struct MacroScreenUniforms {
  // m0: (mix, glitch, ambientTear, glitchRgbSplit)
  m0: vec4<f32>,
  // m1: (bloomIntensity, bloomThreshold, bloomRadius, anamorphicStreak)
  m1: vec4<f32>,
  // m2: (chromaticAberration, vignette, grain, toneMapMode)
  m2: vec4<f32>,
  // m3: (tintR_lin, tintG_lin, tintB_lin, timeSec)
  m3: vec4<f32>,
  // m4: (outWidth, outHeight, frameIndex, 0)
  m4: vec4<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var hdrTex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> u: MacroScreenUniforms;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_post(@builtin(vertex_index) vid: u32) -> VsOut {
  var pts = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 3.0, -1.0),
    vec2<f32>(-1.0,  3.0)
  );
  let p = pts[vid];
  var out: VsOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

fn linToSrgb(c: vec3<f32>) -> vec3<f32> {
  let x = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  return select(
    x * 12.92,
    1.055 * pow(x, vec3<f32>(1.0 / 2.4)) - vec3<f32>(0.055),
    x > vec3<f32>(0.0031308)
  );
}

fn hash11(p: f32) -> f32 {
  var x = fract(p * 0.1031);
  x = x * (x + 33.33);
  x = x * (x + x);
  return fract(x);
}

fn hash12(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}

fn ignNoise(px: vec2<f32>, frame: f32) -> f32 {
  let p = px + vec2<f32>(frame * 5.588238, frame * 2.138923);
  return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
}

fn softKneeBright(c: vec3<f32>, threshold: f32) -> vec3<f32> {
  let col = max(c, vec3<f32>(0.0));
  let lum = max(col.r, max(col.g, col.b));
  let knee = max(0.16, threshold * 0.35);
  let soft = clamp(lum - threshold + knee, 0.0, 2.0 * knee);
  let contrib = max(lum - threshold, (soft * soft) / max(4.0 * knee, 1e-4));
  let scale = contrib / max(lum, 1e-4);
  return col * scale;
}

fn sampleClamped(uv: vec2<f32>) -> vec3<f32> {
  let suv = clamp(uv, vec2<f32>(0.0005), vec2<f32>(0.9995));
  return max(textureSampleLevel(hdrTex, samp, suv, 0.0).rgb, vec3<f32>(0.0));
}

fn sampleDualKawaseBloom(uv: vec2<f32>, texel: vec2<f32>, threshold: f32, radius: f32) -> vec3<f32> {
  // Smooth contiguous 3-ring Gaussian optical halation (zero discrete ghost copies on thin text)
  let r1 = texel * (1.5 * radius);
  let r2 = texel * (3.4 * radius);
  let r3 = texel * (6.2 * radius);

  var acc = softKneeBright(sampleClamped(uv), threshold) * 4.5;
  var wSum = 4.5;

  // Inner 8-tap ring (cardinal + diagonal)
  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(-r1.x, 0.0)), threshold) * 2.4;
  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>( r1.x, 0.0)), threshold) * 2.4;
  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(0.0, -r1.y)), threshold) * 2.4;
  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(0.0,  r1.y)), threshold) * 2.4;
  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(-r1.x, -r1.y)), threshold) * 1.8;
  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>( r1.x, -r1.y)), threshold) * 1.8;
  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(-r1.x,  r1.y)), threshold) * 1.8;
  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>( r1.x,  r1.y)), threshold) * 1.8;
  wSum = wSum + 16.8;

  // Mid 8-tap Gaussian ring
  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(-r2.x, 0.0)), threshold) * 1.1;
  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>( r2.x, 0.0)), threshold) * 1.1;
  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(0.0, -r2.y)), threshold) * 1.1;
  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(0.0,  r2.y)), threshold) * 1.1;
  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(-r2.x * 0.72, -r2.y * 0.72)), threshold) * 0.9;
  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>( r2.x * 0.72, -r2.y * 0.72)), threshold) * 0.9;
  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(-r2.x * 0.72,  r2.y * 0.72)), threshold) * 0.9;
  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>( r2.x * 0.72,  r2.y * 0.72)), threshold) * 0.9;
  wSum = wSum + 8.0;

  // Soft outer optical veil
  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(-r3.x, 0.0)), threshold) * 0.45;
  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>( r3.x, 0.0)), threshold) * 0.45;
  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(0.0, -r3.y)), threshold) * 0.45;
  acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(0.0,  r3.y)), threshold) * 0.45;
  wSum = wSum + 1.8;

  return acc / wSum;
}

fn sampleAnamorphicStreak(uv: vec2<f32>, texel: vec2<f32>, threshold: f32, radius: f32) -> vec3<f32> {
  // Dense horizontal Gaussian streak (tight 2.4px step prevents discrete ghosting on text)
  var acc = vec3<f32>(0.0);
  var wSum = 0.0;
  let stepX = texel.x * (2.4 * radius);
  for (var i: i32 = -7; i <= 7; i = i + 1) {
    let fi = f32(i);
    let w = exp(-(fi * fi) * 0.09);
    acc = acc + softKneeBright(sampleClamped(uv + vec2<f32>(fi * stepX, 0.0)), threshold) * w;
    wSum = wSum + w;
  }
  return acc / max(wSum, 1e-4);
}

fn toneMapHighlight(colIn: vec3<f32>, mode: f32) -> vec3<f32> {
  let col = max(colIn, vec3<f32>(0.0));
  let maxC = max(col.r, max(col.g, col.b));
  if (mode < 0.5 || maxC <= 1.0) {
    return clamp(col, vec3<f32>(0.0), vec3<f32>(1.0));
  }
  let excess = maxC - 1.0;
  let normCol = col / maxC;
  if (mode < 1.5) {
    let agx = mat3x3<f32>(
      vec3<f32>(0.84247906, 0.04232824, 0.04237565),
      vec3<f32>(0.07843360, 0.87846864, 0.07843360),
      vec3<f32>(0.07922375, 0.07916613, 0.87914297)
    );
    let rot = agx * col;
    let rMax = max(rot.r, max(rot.g, rot.b));
    let hue = mix(normCol, rot / max(rMax, 1e-5), 1.0 - exp(-excess * 0.72));
    return clamp(mix(hue, vec3<f32>(1.0), 1.0 - exp(-excess * 0.44)), vec3<f32>(0.0), vec3<f32>(1.0));
  }
  let aces = mat3x3<f32>(
    vec3<f32>(0.790, 0.070, 0.045),
    vec3<f32>(0.155, 0.845, 0.115),
    vec3<f32>(0.055, 0.085, 0.840)
  );
  let rot = aces * col;
  let rMax = max(rot.r, max(rot.g, rot.b));
  let hue = mix(normCol, rot / max(rMax, 1e-5), 1.0 - exp(-excess * 0.88));
  return clamp(mix(hue, vec3<f32>(1.0), 1.0 - 1.0 / (1.0 + excess * 0.62)), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn fs_macro_screen(inp: VsOut) -> @location(0) vec4<f32> {
  let mixAmt = clamp(u.m0.x, 0.0, 1.0);
  let glitch = clamp(u.m0.y, 0.0, 1.0) * mixAmt;
  let ambientTear = clamp(u.m0.z, 0.0, 1.0) * mixAmt;
  let rgbSplit = clamp(u.m0.w, 0.0, 1.5);

  let bloomIntensity = u.m1.x;
  let bloomThreshold = u.m1.y;
  let bloomRadius = max(0.2, u.m1.z);
  let anamorphic = u.m1.w;

  let chromaAmt = u.m2.x;
  let vignetteAmt = u.m2.y;
  let grainAmt = u.m2.z;
  let toneMapMode = u.m2.w;

  let tintCol = u.m3.rgb;
  let timeSec = u.m3.w;
  let frame = u.m4.z;

  let dims = vec2<f32>(textureDimensions(hdrTex, 0));
  let texel = vec2<f32>(1.0) / max(dims, vec2<f32>(1.0));

  // Quantized step clocks so analog scanline tears crackle organically instead of swimming
  let tickFast = floor(timeSec * 28.0);
  let tickSlow = floor(timeSec * 10.0);

  // Multi-scale horizontal row bands (fine 3px scanlines, medium 18px ribbons, wide 72px shear bands)
  let rowFine = floor(inp.uv.y * 320.0);
  let rowMed = floor(inp.uv.y * 62.0);
  let rowWide = floor(inp.uv.y * 15.0);

  let hFine = hash12(vec2<f32>(rowFine, tickFast)) * 2.0 - 1.0;
  let hMed = hash12(vec2<f32>(rowMed, tickFast + 17.3)) * 2.0 - 1.0;
  let hWide = hash12(vec2<f32>(rowWide, tickSlow + 91.7)) * 2.0 - 1.0;

  // Sparse living micro-tear bands on steady frames (only ~7% of ribbons jitter subtly)
  let tearGate = step(0.925, hash12(vec2<f32>(rowMed, tickSlow + 3.1)));
  let fineGate = step(0.86, hash12(vec2<f32>(rowFine, tickFast + 5.7)));
  let ambientShiftX =
    ambientTear * (tearGate * hMed * 0.016 + fineGate * hFine * 0.0055);

  // Heavy horizontal slit-scan shear during glitch transition bursts
  let g2 = glitch * glitch;
  let glitchShiftX =
    glitch * (hFine * 0.045 + hMed * 0.11 + hWide * 0.16) * (0.45 + 0.55 * abs(hMed)) +
    g2 * hFine * 0.14;
  let totalShiftX = ambientShiftX + glitchShiftX;

  let warpedUv = vec2<f32>(inp.uv.x + totalShiftX, inp.uv.y);

  // Radial macro lens chromatic dispersion + horizontal tear RGB split
  let centered = inp.uv - vec2<f32>(0.5);
  let rad2 = dot(centered, centered);
  let lensShift = centered * rad2 * chromaAmt * mixAmt * 0.016;
  let tearSplit = vec2<f32>(
    (abs(ambientShiftX) * 1.15 + glitch * (0.012 + 0.032 * abs(hMed))) * rgbSplit,
    0.0
  );

  var hdrCol = vec3<f32>(0.0);
  if (glitch > 0.025) {
    // 9-tap directional horizontal slit-scan smear turning bright UI glyphs into luminous streaks
    let smearSpan = (0.028 + 0.135 * glitch) * (0.55 + 0.75 * abs(hFine));
    var acc = vec3<f32>(0.0);
    var wSum = 0.0;
    for (var i: i32 = -4; i <= 4; i = i + 1) {
      let fi = f32(i) * 0.25;
      let w = exp(-abs(fi) * 1.35);
      let sBase = warpedUv + vec2<f32>(fi * smearSpan, 0.0);
      let r = sampleClamped(sBase + lensShift + tearSplit).r;
      let g = sampleClamped(sBase).g;
      let b = sampleClamped(sBase - lensShift - tearSplit * 1.15).b;
      acc = acc + vec3<f32>(r, g, b) * w;
      wSum = wSum + w;
    }
    hdrCol = acc / max(wSum, 1e-4);
    // Subtle luminous scanline modulation inside active glitch streaks
    let scanPulse = 0.88 + 0.24 * sin(inp.pos.y * 1.4 + tickFast * 2.1);
    hdrCol = hdrCol * mix(1.0, scanPulse, glitch * 0.65);
  } else {
    let r = sampleClamped(warpedUv + lensShift + tearSplit).r;
    let g = sampleClamped(warpedUv).g;
    let b = sampleClamped(warpedUv - lensShift - tearSplit).b;
    hdrCol = vec3<f32>(r, g, b);
  }

  // Dual-Kawase optical halation & bloom
  if (bloomIntensity * mixAmt > 0.001) {
    let bloom = sampleDualKawaseBloom(warpedUv, texel, bloomThreshold, bloomRadius);
    let bloomTint = mix(vec3<f32>(1.0), tintCol, 0.42);
    hdrCol = hdrCol + bloom * bloomTint * bloomIntensity * mixAmt;
  }

  // Horizontal cool anamorphic streak (amplified subtly during glitch bursts)
  let effStreak = (anamorphic + glitch * 0.55) * mixAmt;
  if (effStreak > 0.001) {
    let streak = sampleAnamorphicStreak(warpedUv, texel, bloomThreshold * 0.88, bloomRadius);
    hdrCol = hdrCol + streak * tintCol * effStreak * 0.62;
  }

  // Deep dark-room optical spotlight vignette
  if (vignetteAmt * mixAmt > 0.001) {
    let vVec = centered * vec2<f32>(1.18, 1.32);
    let vDist = length(vVec);
    let vig = 1.0 - smoothstep(0.28, 0.92, vDist) * clamp(vignetteAmt, 0.0, 1.35) * mixAmt;
    hdrCol = hdrCol * max(vig, 0.02);
  }

  let mapped = toneMapHighlight(hdrCol, toneMapMode);
  var srgb = linToSrgb(mapped);

  // Subtle 35mm cinema film grain + anti-banding IGN dither
  let n = ignNoise(inp.pos.xy, frame) - 0.5;
  let grainSig = n * grainAmt * mixAmt;
  let ditherSig = n / 255.0;
  srgb = clamp(srgb + vec3<f32>(grainSig + ditherSig), vec3<f32>(0.0), vec3<f32>(1.0));

  return vec4<f32>(srgb, 1.0);
}
`;
