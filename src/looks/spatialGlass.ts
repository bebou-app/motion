import { clamp } from '../math.js';
import type { Prop } from '../reactive.js';
import type { ToneMapMode } from '../types.js';
import { parseHexRgb01, srgbChannelToLinear, TONE_MAP_INDEX } from '../webgpu.js';
import {
  evalLookProp,
  resolveLookColorProp,
  resolveLookProp,
  type BaseStageLook,
} from './types.js';

export interface SpatialGlassLookOptions {
  ior?: number | Prop<number>;
  roughness?: number | Prop<number>;
  tint?: string | Prop<string>;
  rimSpecular?: number | Prop<number>;
  bloomIntensity?: number | Prop<number>;
  bloomThreshold?: number | Prop<number>;
  bloomRadius?: number | Prop<number>;
  edgeChromatic?: number | Prop<number>;
  anamorphicStreak?: number | Prop<number>;
  mix?: number | Prop<number>;
}

/**
 * Spatial Cinema Glass & Physical HDR Optics look (M3.1).
 *
 * Combines radial edge chromatic dispersion, Dual-Kawase HDR bloom, optional horizontal
 * anamorphic lens streaks, subtle Fresnel glass rim sheen, and midtone-preserving
 * AgX/ACES tone-mapping with IGN dithering.
 */
export class SpatialGlassLook implements BaseStageLook {
  public readonly kind = 'spatialGlass' as const;
  public readonly mix: Prop<number>;
  public readonly ior: Prop<number>;
  public readonly roughness: Prop<number>;
  public readonly tint: Prop<string>;
  public readonly rimSpecular: Prop<number>;
  public readonly bloomIntensity: Prop<number>;
  public readonly bloomThreshold: Prop<number>;
  public readonly bloomRadius: Prop<number>;
  public readonly edgeChromatic: Prop<number>;
  public readonly anamorphicStreak: Prop<number>;

  constructor(opts: SpatialGlassLookOptions = {}) {
    this.mix = resolveLookProp(opts.mix, 1);
    this.ior = resolveLookProp(opts.ior, 1.12);
    this.roughness = resolveLookProp(opts.roughness, 0.35);
    this.tint = resolveLookColorProp(opts.tint, '#FFFFFF');
    this.rimSpecular = resolveLookProp(opts.rimSpecular, 0.65);
    this.bloomIntensity = resolveLookProp(opts.bloomIntensity, 0.42);
    this.bloomThreshold = resolveLookProp(opts.bloomThreshold, 0.94);
    this.bloomRadius = resolveLookProp(opts.bloomRadius, 1.0);
    this.edgeChromatic = resolveLookProp(opts.edgeChromatic, 0.18);
    this.anamorphicStreak = resolveLookProp(opts.anamorphicStreak, 0);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getProps(): Prop<any>[] {
    return [
      this.mix,
      this.ior,
      this.roughness,
      this.tint,
      this.rimSpecular,
      this.bloomIntensity,
      this.bloomThreshold,
      this.bloomRadius,
      this.edgeChromatic,
      this.anamorphicStreak,
    ];
  }
}

export function spatialGlassLook(opts?: SpatialGlassLookOptions): SpatialGlassLook {
  return new SpatialGlassLook(opts);
}

/**
 * Packs `SpatialGlassLook` uniforms into a 16-byte-aligned Float32Array (16 floats = 64 bytes).
 *
 * Layout:
 *  - g0: (mix, ior, roughness, rimSpecular)
 *  - g1: (bloomIntensity, bloomThreshold, bloomRadius, edgeChromatic)
 *  - g2: (anamorphicStreak, frameIndex, toneMapMode, timeSec)
 *  - g3: (tintR_lin, tintG_lin, tintB_lin, 0)
 */
export function packSpatialGlassUniforms(
  look: SpatialGlassLook,
  t: number,
  frameIndex = 0,
  toneMapMode: ToneMapMode | number = 'agx'
): Float32Array {
  const buf = new Float32Array(16);
  const mixVal = clamp(evalLookProp(look.mix, t), 0, 1);
  const iorVal = clamp(evalLookProp(look.ior, t), 1.0, 2.5);
  const roughVal = clamp(evalLookProp(look.roughness, t), 0, 1);
  const rimVal = clamp(evalLookProp(look.rimSpecular, t), 0, 2);
  const bloomInt = clamp(evalLookProp(look.bloomIntensity, t), 0, 4);
  const bloomThr = clamp(evalLookProp(look.bloomThreshold, t), 0.1, 4);
  const bloomRad = clamp(evalLookProp(look.bloomRadius, t), 0.1, 4);
  const chroma = clamp(evalLookProp(look.edgeChromatic, t), 0, 2);
  const streak = clamp(evalLookProp(look.anamorphicStreak, t), 0, 3);
  const tintHex = evalLookProp(look.tint, t);
  const [tr, tg, tb] = parseHexRgb01(tintHex);

  const tmNum =
    typeof toneMapMode === 'number'
      ? toneMapMode
      : (TONE_MAP_INDEX[toneMapMode] ?? TONE_MAP_INDEX.agx);

  buf[0] = mixVal;
  buf[1] = iorVal;
  buf[2] = roughVal;
  buf[3] = rimVal;

  buf[4] = bloomInt;
  buf[5] = bloomThr;
  buf[6] = bloomRad;
  buf[7] = chroma;

  buf[8] = streak;
  buf[9] = Number.isFinite(frameIndex) ? frameIndex : 0;
  buf[10] = Number.isFinite(tmNum) ? tmNum : 1;
  buf[11] = Number.isFinite(t) ? t : 0;

  buf[12] = srgbChannelToLinear(tr);
  buf[13] = srgbChannelToLinear(tg);
  buf[14] = srgbChannelToLinear(tb);
  buf[15] = 0;

  return buf;
}

/**
 * Self-contained WebGPU post-process shader for `SpatialGlassLook`.
 * Strictly uses `textureSampleLevel(..., 0.0)` everywhere for WGSL uniformity compliance.
 */
export const SPATIAL_GLASS_POST_WGSL = /* wgsl */ `
struct SpatialGlassUniforms {
  // g0: (mix, ior, roughness, rimSpecular)
  g0: vec4<f32>,
  // g1: (bloomIntensity, bloomThreshold, bloomRadius, edgeChromatic)
  g1: vec4<f32>,
  // g2: (anamorphicStreak, frameIndex, toneMapMode, timeSec)
  g2: vec4<f32>,
  // g3: (tintR_lin, tintG_lin, tintB_lin, 0)
  g3: vec4<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var hdrTex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> u: SpatialGlassUniforms;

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

fn ignNoise(px: vec2<f32>, frame: f32) -> f32 {
  let p = px + vec2<f32>(frame * 5.588238, frame * 2.138923);
  return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
}

fn softKneeBright(c: vec3<f32>, threshold: f32) -> vec3<f32> {
  let col = max(c, vec3<f32>(0.0));
  let lum = max(col.r, max(col.g, col.b));
  let knee = max(0.18, threshold * 0.35);
  let soft = clamp(lum - threshold + knee, 0.0, 2.0 * knee);
  let contrib = max(lum - threshold, (soft * soft) / max(4.0 * knee, 1e-4));
  let scale = contrib / max(lum, 1e-4);
  return col * scale;
}

fn sampleDualKawaseBloom(uv: vec2<f32>, texel: vec2<f32>, threshold: f32, radius: f32) -> vec3<f32> {
  let r1 = texel * (2.5 * radius);
  let r2 = texel * (6.0 * radius);
  let r3 = texel * (11.0 * radius);

  var acc = softKneeBright(textureSampleLevel(hdrTex, samp, uv, 0.0).rgb, threshold) * 4.0;

  // Inner diagonal ring (Dual-Kawase weight 2)
  acc = acc + softKneeBright(textureSampleLevel(hdrTex, samp, clamp(uv + vec2<f32>(-r1.x, -r1.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, threshold) * 2.0;
  acc = acc + softKneeBright(textureSampleLevel(hdrTex, samp, clamp(uv + vec2<f32>( r1.x, -r1.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, threshold) * 2.0;
  acc = acc + softKneeBright(textureSampleLevel(hdrTex, samp, clamp(uv + vec2<f32>(-r1.x,  r1.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, threshold) * 2.0;
  acc = acc + softKneeBright(textureSampleLevel(hdrTex, samp, clamp(uv + vec2<f32>( r1.x,  r1.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, threshold) * 2.0;

  // Mid cardinal ring (weight 1.5)
  acc = acc + softKneeBright(textureSampleLevel(hdrTex, samp, clamp(uv + vec2<f32>(-r2.x, 0.0), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, threshold) * 1.5;
  acc = acc + softKneeBright(textureSampleLevel(hdrTex, samp, clamp(uv + vec2<f32>( r2.x, 0.0), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, threshold) * 1.5;
  acc = acc + softKneeBright(textureSampleLevel(hdrTex, samp, clamp(uv + vec2<f32>(0.0, -r2.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, threshold) * 1.5;
  acc = acc + softKneeBright(textureSampleLevel(hdrTex, samp, clamp(uv + vec2<f32>(0.0,  r2.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, threshold) * 1.5;

  // Outer diagonal halo (weight 1.0)
  acc = acc + softKneeBright(textureSampleLevel(hdrTex, samp, clamp(uv + vec2<f32>(-r3.x, -r3.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, threshold);
  acc = acc + softKneeBright(textureSampleLevel(hdrTex, samp, clamp(uv + vec2<f32>( r3.x, -r3.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, threshold);
  acc = acc + softKneeBright(textureSampleLevel(hdrTex, samp, clamp(uv + vec2<f32>(-r3.x,  r3.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, threshold);
  acc = acc + softKneeBright(textureSampleLevel(hdrTex, samp, clamp(uv + vec2<f32>( r3.x,  r3.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, threshold);

  return acc / 22.0;
}

fn sampleAnamorphicStreak(uv: vec2<f32>, texel: vec2<f32>, threshold: f32, radius: f32) -> vec3<f32> {
  var acc = vec3<f32>(0.0);
  var wSum = 0.0;
  let stepX = texel.x * (9.0 * radius);
  for (var i: i32 = -4; i <= 4; i = i + 1) {
    let fi = f32(i);
    let w = exp(-abs(fi) * 0.45);
    let suv = clamp(uv + vec2<f32>(fi * stepX, 0.0), vec2<f32>(0.0005), vec2<f32>(0.9995));
    acc = acc + softKneeBright(textureSampleLevel(hdrTex, samp, suv, 0.0).rgb, threshold) * w;
    wSum = wSum + w;
  }
  return (acc / max(wSum, 1e-4)) * vec3<f32>(0.78, 0.92, 1.18);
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
fn fs_spatial_glass(inp: VsOut) -> @location(0) vec4<f32> {
  let mixAmt = clamp(u.g0.x, 0.0, 1.0);
  let ior = u.g0.y;
  let roughness = clamp(u.g0.z, 0.0, 1.0);
  let rimSpecular = u.g0.w;
  let bloomIntensity = u.g1.x;
  let bloomThreshold = u.g1.y;
  let bloomRadius = max(0.1, u.g1.z);
  let edgeChromatic = u.g1.w;
  let anamorphic = u.g2.x;
  let frame = u.g2.y;
  let toneMapMode = u.g2.z;
  let tintCol = u.g3.rgb;

  let dims = vec2<f32>(textureDimensions(hdrTex, 0));
  let texel = vec2<f32>(1.0) / max(dims, vec2<f32>(1.0));

  let centered = inp.uv - vec2<f32>(0.5);
  let rad2 = dot(centered, centered);

  // Radial edge chromatic dispersion (zero shift at optical center, smooth r^2 ramp toward lens edges)
  let dispScale = edgeChromatic * mixAmt * (0.0085 + max(0.0, ior - 1.0) * 0.012);
  let shift = centered * rad2 * dispScale;
  let uvR = clamp(inp.uv + shift, vec2<f32>(0.0005), vec2<f32>(0.9995));
  let uvB = clamp(inp.uv - shift, vec2<f32>(0.0005), vec2<f32>(0.9995));

  let baseG = textureSampleLevel(hdrTex, samp, inp.uv, 0.0).rgb;
  let baseR = textureSampleLevel(hdrTex, samp, uvR, 0.0).r;
  let baseB = textureSampleLevel(hdrTex, samp, uvB, 0.0).b;
  var hdrCol = vec3<f32>(baseR, baseG.g, baseB);

  // Dual-Kawase HDR bloom composite
  if (bloomIntensity * mixAmt > 0.001) {
    let bloom = sampleDualKawaseBloom(inp.uv, texel, bloomThreshold, bloomRadius * (1.0 + roughness * 0.45));
    hdrCol = hdrCol + bloom * tintCol * bloomIntensity * mixAmt;
  }

  // Optional horizontal anamorphic lens streak
  if (anamorphic * mixAmt > 0.001) {
    let streak = sampleAnamorphicStreak(inp.uv, texel, bloomThreshold, bloomRadius);
    hdrCol = hdrCol + streak * tintCol * anamorphic * 0.65 * mixAmt;
  }

  // Subtle physical Fresnel glass rim sheen near outer frame perimeter
  if (rimSpecular * mixAmt > 0.001) {
    let edgeDist = max(abs(centered.x), abs(centered.y)) * 2.0;
    let fresnel = pow(smoothstep(0.68, 1.0, edgeDist), 2.5);
    let f0 = pow((ior - 1.0) / max(ior + 1.0, 1e-3), 2.0);
    hdrCol = hdrCol + tintCol * fresnel * (0.04 + f0 * 0.85) * rimSpecular * (1.0 - roughness * 0.5) * mixAmt;
  }

  let mapped = toneMapHighlight(hdrCol, toneMapMode);
  let srgb = linToSrgb(mapped);
  let dither = (ignNoise(inp.pos.xy, frame) - 0.5) / 255.0;
  return vec4<f32>(clamp(srgb + vec3<f32>(dither), vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);
}
`;
