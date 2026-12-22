import { clamp } from '../math.js';
import { Prop } from '../reactive.js';
import { Node3D, type Mat4, type Node3DOptions } from '../stage.js';
import { parseHexRgb01, srgbChannelToLinear } from '../webgpu.js';

export type LightRibbonMode = 'silk' | 'flare' | 'aurora';

export const LIGHT_RIBBON_MODE_INDEX: Record<LightRibbonMode, number> = {
  silk: 0,
  flare: 1,
  aurora: 2,
};

/** 40 floats = 160 bytes (1x mat4x4 + 6x vec4, strictly 16-byte aligned). */
export const LIGHT_RIBBON_UNIFORM_FLOATS = 40;
export const LIGHT_RIBBON_UNIFORM_BYTES = LIGHT_RIBBON_UNIFORM_FLOATS * 4;

export interface LightRibbon3DOptions extends Node3DOptions {
  /** Analytical volumetric shader mode (default `'silk'`). */
  mode?: LightRibbonMode;
  /** Primary luminous silk/bloom color hex (default `'#1D4ED8'` electric cobalt). */
  primaryColor?: string;
  /** Deep volumetric halo/shadow color hex (default `'#091B4A'` deep midnight blue). */
  secondaryColor?: string;
  /** Specular Fresnel crest / highlight color hex (default `'#60A5FA'` bright icy blue). */
  accentColor?: string;
  /** Manual animation phase offset (default `0`). */
  phase?: number | Prop<number>;
  /** Overall optical radiance multiplier (default `1.0`). */
  intensity?: number | Prop<number>;
  /** Fold curvature / twist modulation (default `1.0`). */
  twist?: number | Prop<number>;
  /** Spatial ribbon width / bloom spread multiplier (default `1.0`). */
  spread?: number | Prop<number>;
  /** Continuous phase drift speed in rad/sec even when `phase` is static (default `0.45`). */
  speed?: number;
}

export interface PackLightRibbonUniformsParams {
  node: LightRibbon3D;
  currMVP: Mat4;
  time: number;
  width?: number;
  height?: number;
  opacity?: number;
  emissiveGain?: number;
  frameIndex?: number;
  useLive?: boolean;
}

function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHexRgb01(hex);
  return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${clamp(alpha, 0, 1).toFixed(3)})`;
}

/**
 * 100% analytical, banding-free WebGPU WGSL light ribbon & studio flare shader.
 *
 * Modes:
 *  - `0` (`silk`): 3 layered sweeping diagonal folded silky light ribbon sheets with
 *    soft volumetric navy halo, smooth cosine folds, and crisp blue/white Fresnel crests.
 *  - `1` (`flare`): Centered soft cobalt studio light bloom + subtle radial light rays
 *    + delicate horizontal studio streak for intro logo reveals on pitch black.
 *  - `2` (`aurora`): Broad sweeping multi-lobe volumetric ribbon wash for background depth.
 *
 * Includes Interleaved Gradient Noise (IGN) de-banding (`±0.5/255`) for 0-banding H.264 fades.
 */
export const LIGHT_RIBBON_3D_WGSL = /* wgsl */ `
struct LightRibbonUniforms {
  currMVP: mat4x4<f32>,
  // r0: (halfW, halfH, opacity, emissiveGain)
  r0: vec4<f32>,
  // r1: (modeIndex, phase, intensity, twist)
  r1: vec4<f32>,
  // r2: (spread, time, speed, frameIndex)
  r2: vec4<f32>,
  // primaryLin: (r, g, b, aspect)
  primaryLin: vec4<f32>,
  // secondaryLin: (r, g, b, 0)
  secondaryLin: vec4<f32>,
  // accentLin: (r, g, b, 0)
  accentLin: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u: LightRibbonUniforms;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_light_ribbon(@builtin(vertex_index) vid: u32) -> VsOut {
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0,  1.0), vec2<f32>( 1.0,  1.0), vec2<f32>( 1.0, -1.0),
    vec2<f32>(-1.0,  1.0), vec2<f32>( 1.0, -1.0), vec2<f32>(-1.0, -1.0)
  );
  let c = corners[vid];
  let localPos = vec4<f32>(c.x * u.r0.x, c.y * u.r0.y, 0.0, 1.0);
  var out: VsOut;
  out.pos = u.currMVP * localPos;
  out.uv = vec2<f32>(c.x * 0.5 + 0.5, 0.5 - c.y * 0.5);
  return out;
}

fn ignRibbon(px: vec2<f32>, frame: f32) -> f32 {
  let p = px + vec2<f32>(frame * 5.588238, frame * 2.138923);
  return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
}

fn evalSilkSheet(
  p: vec2<f32>,
  phase: f32,
  twist: f32,
  spread: f32,
  freq: f32,
  amp: f32,
  yShift: f32,
  widthBase: f32,
  phaseOffset: f32,
  primary: vec3<f32>,
  secondary: vec3<f32>,
  accent: vec3<f32>
) -> vec4<f32> {
  let spine =
    yShift +
    amp * sin(p.x * freq + phase + phaseOffset) +
    amp * 0.42 * cos(p.x * (freq * 1.65) - phase * 0.72 + phaseOffset * 1.7);

  let dy = p.y - spine;
  let foldCycle = cos(p.x * (1.25 * twist + 0.45) + phase * 0.65 + phaseOffset);
  let foldPinch = 0.46 + 0.54 * abs(foldCycle);
  let w = max(0.035, widthBase * foldPinch * spread);
  let haloW = w * 2.95;

  // Soft volumetric midnight halo
  let halo = exp(-(dy * dy) / (haloW * haloW));
  // Silky folded cobalt ribbon body with analytical cylindrical normal shading
  let normY = clamp(dy / w, -1.0, 1.0);
  let bodyEnv = exp(-(dy * dy) / (w * w));
  let cylShade = 0.44 + 0.56 * sqrt(max(0.0, 1.0 - normY * normY));
  let silkBody = bodyEnv * cylShade * (0.72 + 0.28 * (0.5 + 0.5 * foldCycle));

  // Crisp specular icy-blue/white Fresnel crest shifted gently along the curved ribbon ridge
  let crestShift = w * 0.24 * sin(p.x * 1.15 * twist + phase * 0.55 + phaseOffset);
  let crestW = max(0.008, w * 0.16);
  let crestDist = abs(dy - crestShift) / crestW;
  let fresnelCrest = exp(-crestDist * crestDist * 1.35) * (0.55 + 0.45 * smoothstep(-0.3, 0.9, foldCycle));

  // Taper slightly toward far left/right ends so ribbons feel suspended in dark space
  let xTaper = 1.0 - smoothstep(0.68, 1.32, abs(p.x));

  let hotCrestCol = mix(accent, vec3<f32>(0.96, 0.98, 1.0), 0.42);
  let col =
    (secondary * halo * 0.95 + primary * silkBody * 1.08 + hotCrestCol * fresnelCrest * 1.22) * xTaper;
  let alpha = clamp((halo * 0.45 + silkBody * 0.65 + fresnelCrest * 0.50) * xTaper, 0.0, 1.0);
  return vec4<f32>(col, alpha);
}

@fragment
fn fs_light_ribbon(inp: VsOut) -> @location(0) vec4<f32> {
  let nodeOpacity = u.r0.z;
  let emissiveGain = u.r0.w;
  if (nodeOpacity <= 1e-4) {
    discard;
  }

  let modeIdx = u.r1.x;
  let phase = u.r1.y + u.r2.y * u.r2.z;
  let intensity = max(0.0, u.r1.z);
  let twist = clamp(u.r1.w, 0.1, 4.0);
  let spread = clamp(u.r2.x, 0.2, 3.0);
  let frameIndex = u.r2.w;

  let primary = u.primaryLin.rgb;
  let secondary = u.secondaryLin.rgb;
  let accent = u.accentLin.rgb;
  let aspect = max(0.25, u.primaryLin.w);

  // Seamless soft edge vignette so quad boundaries never show a hard edge in 3D
  let edgeFade =
    smoothstep(0.0, 0.14, inp.uv.x) *
    (1.0 - smoothstep(0.86, 1.0, inp.uv.x)) *
    smoothstep(0.0, 0.14, inp.uv.y) *
    (1.0 - smoothstep(0.86, 1.0, inp.uv.y));

  let centered = inp.uv - vec2<f32>(0.5, 0.5);
  let st = vec2<f32>(centered.x * aspect, centered.y);

  var col = vec3<f32>(0.0);
  var rawAlpha = 0.0;

  if (modeIdx < 0.5) {
    // Mode 0: 'silk' — sweeping diagonal folded 3D-feeling silky light ribbons
    let ang = -0.34 + 0.06 * sin(phase * 0.35);
    let ca = cos(ang);
    let sa = sin(ang);
    let rot = vec2<f32>(st.x * ca - st.y * sa, st.x * sa + st.y * ca);

    let s0 = evalSilkSheet(
      rot, phase * 0.92, twist, spread,
      2.15 * (0.65 + 0.35 * twist), 0.17, -0.04, 0.135, 0.0,
      primary, secondary, accent
    );
    let s1 = evalSilkSheet(
      rot + vec2<f32>(0.05, 0.02), phase * 1.15, twist * 1.12, spread * 0.88,
      2.75 * (0.65 + 0.35 * twist), 0.13, 0.07, 0.095, 1.95,
      mix(primary, accent, 0.25), secondary, accent
    );
    let s2 = evalSilkSheet(
      rot + vec2<f32>(-0.08, -0.03), phase * 0.68, twist * 0.85, spread * 1.24,
      1.65 * (0.65 + 0.35 * twist), 0.20, -0.10, 0.185, 3.85,
      mix(secondary, primary, 0.58), secondary, mix(primary, accent, 0.55)
    );

    col = s0.rgb * 0.92 + s1.rgb * 0.72 + s2.rgb * 0.56;
    rawAlpha = clamp(s0.a * 0.75 + s1.a * 0.55 + s2.a * 0.45, 0.0, 1.0);
  } else if (modeIdx < 1.5) {
    // Mode 1: 'flare' — centered soft cobalt studio bloom + subtle radial light rays
    let scaled = vec2<f32>(st.x / (spread * 1.12), st.y / (spread * 0.88));
    let r = length(scaled);
    let angle = atan2(scaled.y, scaled.x);

    let deepHalo = exp(-r * r * 4.2);
    let midBloom = exp(-r * r * 12.0);
    let hotCore = exp(-r * r * 36.0);

    // Subtle analytical radial light rays drifting smoothly without center aliasing
    let rayMask = smoothstep(0.03, 0.24, r) * exp(-r * 3.1);
    let rays =
      0.5 +
      0.24 * cos(angle * 6.0 + phase * 0.45 * twist) +
      0.16 * cos(angle * 10.0 - phase * 0.32 * twist + 1.2) +
      0.10 * cos(angle * 14.0 + phase * 0.58);
    let rayGlow = max(0.0, rays) * rayMask * 0.38;

    // Delicate studio horizontal anamorphic streak
    let streak =
      exp(-abs(st.y) * (18.0 / spread)) *
      exp(-abs(st.x) * (2.6 / spread)) *
      (0.50 + 0.50 * exp(-r * r * 5.0));

    let hotCol = mix(accent, vec3<f32>(0.96, 0.98, 1.0), 0.44);
    col =
      secondary * (deepHalo * 1.10 + rayGlow * 0.60) +
      primary * (midBloom * 0.92 + rayGlow * 0.85 + streak * 0.44) +
      hotCol * (hotCore * 0.96 + streak * 0.38);
    rawAlpha = clamp(deepHalo * 0.62 + midBloom * 0.58 + hotCore * 0.62 + streak * 0.30, 0.0, 1.0);
  } else {
    // Mode 2: 'aurora' — broad sweeping multi-lobe volumetric ribbon wash for background depth
    let sx = st.x / spread;
    let sy = st.y / spread;

    let w1 = sin(sx * (1.55 * twist) + phase * 0.72) * 0.20 + cos(sx * 0.85 - phase * 0.42) * 0.09;
    let w2 = cos(sx * (1.20 * twist) - phase * 0.58 + 1.4) * 0.22 - 0.08;
    let w3 = sin(sx * (2.10 * twist) + phase * 0.94 + 2.8) * 0.13 + 0.12;

    let lobe1 = exp(-pow((sy - w1) / 0.26, 2.0)) * exp(-sx * sx * 0.85);
    let lobe2 = exp(-pow((sy - w2) / 0.34, 2.0)) * exp(-pow(sx + 0.20, 2.0) * 0.78);
    let lobe3 = exp(-pow((sy - w3) / 0.16, 2.0)) * exp(-pow(sx - 0.16, 2.0) * 1.15);

    // Gentle volumetric shimmer modulation
    let shimmer = 0.84 + 0.16 * sin(sx * 3.1 + sy * 2.4 - phase * 0.85);
    col =
      (secondary * (lobe1 * 0.78 + lobe2 * 1.05) +
        primary * (lobe1 * 0.76 + lobe2 * 0.40 + lobe3 * 0.52) +
        accent * (lobe3 * 0.56 + lobe1 * lobe3 * 0.38)) *
      shimmer;
    rawAlpha = clamp((lobe1 * 0.50 + lobe2 * 0.48 + lobe3 * 0.44), 0.0, 1.0);
  }

  col = col * intensity * edgeFade;
  let luma = max(col.r, max(col.g, col.b));

  // Interleaved Gradient Noise (IGN) de-banding dither (±0.5/255) for zero 8-bit banding in H.264
  let dither = (ignRibbon(inp.pos.xy, frameIndex) - 0.5) / 255.0;
  let ditherMask = smoothstep(0.0, 0.015, luma);
  let cleanCol = max(col + vec3<f32>(dither * ditherMask), vec3<f32>(0.0));

  let effAlpha = clamp(max(rawAlpha * min(intensity, 1.35), 1.0 - exp(-luma * 2.3)) * edgeFade * nodeOpacity, 0.0, 1.0);
  if (effAlpha <= 1e-4 && luma <= 1e-5) {
    discard;
  }

  return vec4<f32>(cleanCol * nodeOpacity * emissiveGain, effAlpha);
}
`;

/**
 * 100% analytical, banding-free WebGPU WGSL light ribbon & studio flare backdrop block (`extends Node3D`).
 *
 * Supports three modes:
 *  - `'silk'`: sweeping diagonal folded silky light ribbon curves with Fresnel crests
 *  - `'flare'`: centered soft cobalt studio light bloom + subtle radial light rays
 *  - `'aurora'`: broad sweeping multi-lobe volumetric wash for background depth
 */
export class LightRibbon3D extends Node3D {
  public override readonly type = 'lightRibbon3d';

  public mode: LightRibbonMode;
  public primaryColor: string;
  public secondaryColor: string;
  public accentColor: string;
  public speed: number;

  public readonly phase: Prop<number>;
  public readonly intensity: Prop<number>;
  public readonly twist: Prop<number>;
  public readonly spread: Prop<number>;

  constructor(opts: LightRibbon3DOptions = {}) {
    super({
      ...opts,
      width: opts.width ?? 1920,
      height: opts.height ?? 1080,
      castShadow: opts.castShadow ?? false,
      dpr: opts.dpr ?? 1,
    });

    this.mode = opts.mode ?? 'silk';
    this.primaryColor = opts.primaryColor ?? '#1D4ED8';
    this.secondaryColor = opts.secondaryColor ?? '#091B4A';
    this.accentColor = opts.accentColor ?? '#60A5FA';
    this.speed = Number.isFinite(opts.speed ?? 0.45) ? (opts.speed ?? 0.45) : 0.45;

    this.phase =
      opts.phase instanceof Prop
        ? opts.phase
        : new Prop<number>(Number.isFinite(opts.phase ?? 0) ? (opts.phase ?? 0) : 0, 'number');
    this.intensity =
      opts.intensity instanceof Prop
        ? opts.intensity
        : new Prop<number>(Math.max(0, opts.intensity ?? 1.0), 'number');
    this.twist =
      opts.twist instanceof Prop
        ? opts.twist
        : new Prop<number>(clamp(opts.twist ?? 1.0, 0.1, 4.0), 'number');
    this.spread =
      opts.spread instanceof Prop
        ? opts.spread
        : new Prop<number>(clamp(opts.spread ?? 1.0, 0.2, 3.0), 'number');
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override getProps(): Prop<any>[] {
    return [...super.getProps(), this.phase, this.intensity, this.twist, this.spread];
  }

  /**
   * Clean analytical Canvas 2D gradient fallback used by `GpuStage3D` when WebGPU is unavailable.
   */
  renderFallback2D(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    t: number,
    useLive = false
  ): void {
    const phaseVal = (useLive ? this.phase.value : this.phase.at(t)) + t * this.speed;
    const intensity = clamp(useLive ? this.intensity.value : this.intensity.at(t), 0, 3);
    const twist = clamp(useLive ? this.twist.value : this.twist.at(t), 0.1, 4);
    const spread = clamp(useLive ? this.spread.value : this.spread.at(t), 0.2, 3);
    if (intensity <= 1e-4) return;

    ctx.save();
    const minDim = Math.min(w, h);
    const cx = w * 0.5;
    const cy = h * 0.5;

    if (this.mode === 'flare') {
      const rOuter = Math.max(20, minDim * 0.62 * spread);
      const rInner = Math.max(6, minDim * 0.12 * spread);
      const rad = ctx.createRadialGradient(cx, cy, rInner * 0.1, cx, cy, rOuter);
      rad.addColorStop(0, hexToRgba(this.accentColor, clamp(0.88 * intensity, 0, 1)));
      rad.addColorStop(0.28, hexToRgba(this.primaryColor, clamp(0.62 * intensity, 0, 1)));
      rad.addColorStop(0.64, hexToRgba(this.secondaryColor, clamp(0.36 * intensity, 0, 1)));
      rad.addColorStop(1, hexToRgba(this.secondaryColor, 0));
      ctx.fillStyle = rad;
      ctx.fillRect(0, 0, w, h);

      // Subtle horizontal studio streak
      const streakH = Math.max(4, minDim * 0.08 * spread);
      const streak = ctx.createLinearGradient(0, cy, w, cy);
      streak.addColorStop(0, hexToRgba(this.primaryColor, 0));
      streak.addColorStop(0.35, hexToRgba(this.primaryColor, clamp(0.26 * intensity, 0, 0.8)));
      streak.addColorStop(0.5, hexToRgba(this.accentColor, clamp(0.55 * intensity, 0, 0.95)));
      streak.addColorStop(0.65, hexToRgba(this.primaryColor, clamp(0.26 * intensity, 0, 0.8)));
      streak.addColorStop(1, hexToRgba(this.primaryColor, 0));
      ctx.fillStyle = streak;
      ctx.fillRect(0, cy - streakH * 0.5, w, streakH);
      ctx.restore();
      return;
    }

    if (this.mode === 'aurora') {
      const lobes: Array<{ x: number; y: number; r: number; col: string; alpha: number }> = [
        {
          x: cx - w * 0.18 + Math.sin(phaseVal * 0.6) * w * 0.08,
          y: cy + Math.cos(phaseVal * 0.5) * h * 0.08,
          r: minDim * 0.56 * spread,
          col: this.secondaryColor,
          alpha: 0.62,
        },
        {
          x: cx + w * 0.12 + Math.cos(phaseVal * 0.72) * w * 0.09,
          y: cy - h * 0.06 + Math.sin(phaseVal * 0.45) * h * 0.07,
          r: minDim * 0.48 * spread,
          col: this.primaryColor,
          alpha: 0.54,
        },
        {
          x: cx + Math.sin(phaseVal * 0.9 * twist) * w * 0.14,
          y: cy - h * 0.10,
          r: minDim * 0.34 * spread,
          col: this.accentColor,
          alpha: 0.36,
        },
      ];
      for (const lobe of lobes) {
        const g = ctx.createRadialGradient(lobe.x, lobe.y, 0, lobe.x, lobe.y, Math.max(10, lobe.r));
        g.addColorStop(0, hexToRgba(lobe.col, clamp(lobe.alpha * intensity, 0, 1)));
        g.addColorStop(1, hexToRgba(lobe.col, 0));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }
      ctx.restore();
      return;
    }

    // Default 'silk': 3 layered diagonal sweeping folded silk ribbons
    const layers: Array<{
      yOffset: number;
      amp: number;
      lineWidth: number;
      color: string;
      alpha: number;
      phaseOff: number;
    }> = [
      {
        yOffset: 0.06,
        amp: 0.14,
        lineWidth: minDim * 0.26 * spread,
        color: this.secondaryColor,
        alpha: 0.52,
        phaseOff: 0,
      },
      {
        yOffset: 0,
        amp: 0.11,
        lineWidth: minDim * 0.12 * spread,
        color: this.primaryColor,
        alpha: 0.74,
        phaseOff: 1.1,
      },
      {
        yOffset: -0.02,
        amp: 0.09,
        lineWidth: Math.max(2, minDim * 0.024 * spread),
        color: this.accentColor,
        alpha: 0.86,
        phaseOff: 2.1,
      },
    ];

    for (const layer of layers) {
      const grad = ctx.createLinearGradient(0, h * 0.78, w, h * 0.22);
      grad.addColorStop(0, hexToRgba(layer.color, 0));
      grad.addColorStop(0.22, hexToRgba(layer.color, clamp(layer.alpha * intensity, 0, 1)));
      grad.addColorStop(0.78, hexToRgba(layer.color, clamp(layer.alpha * intensity, 0, 1)));
      grad.addColorStop(1, hexToRgba(layer.color, 0));

      ctx.beginPath();
      const steps = 28;
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const px = u * w;
        const diagY = h * (0.72 - u * 0.44 + layer.yOffset);
        const wave =
          Math.sin(u * Math.PI * 2 * (0.75 + 0.25 * twist) + phaseVal + layer.phaseOff) *
          h *
          layer.amp;
        const py = diagY + wave;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = grad;
      ctx.lineWidth = Math.max(1.5, layer.lineWidth);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    }

    ctx.restore();
  }
}

/**
 * Packs `LightRibbon3D` uniforms into a 160-byte (`40`-float) 16-byte-aligned `Float32Array`
 * matching `LIGHT_RIBBON_3D_WGSL`'s `LightRibbonUniforms` struct.
 */
export function packLightRibbonUniforms(params: PackLightRibbonUniformsParams): Float32Array {
  const { node, currMVP, time } = params;
  const useLive = params.useLive === true;
  const evalNum = (p: Prop<number>) => (useLive ? p.value : p.at(time));

  const w = Math.max(2, params.width ?? evalNum(node.width));
  const h = Math.max(2, params.height ?? evalNum(node.height));
  const halfW = w * 0.5;
  const halfH = h * 0.5;
  const opacity = clamp(params.opacity ?? evalNum(node.opacity), 0, 1);
  const emissiveGain = Math.max(
    0.1,
    params.emissiveGain ??
      1 + Math.max(0, evalNum(node.emissive)) + Math.max(0, evalNum(node.bloomBoost)) * 0.85
  );

  const modeIdx = LIGHT_RIBBON_MODE_INDEX[node.mode] ?? 0;
  const phase = evalNum(node.phase);
  const intensity = Math.max(0, evalNum(node.intensity));
  const twist = clamp(evalNum(node.twist), 0.1, 4.0);
  const spread = clamp(evalNum(node.spread), 0.2, 3.0);

  const [pr, pg, pb] = parseHexRgb01(node.primaryColor);
  const [sr, sg, sb] = parseHexRgb01(node.secondaryColor);
  const [ar, ag, ab] = parseHexRgb01(node.accentColor);

  const out = new Float32Array(LIGHT_RIBBON_UNIFORM_FLOATS);
  out.set(currMVP, 0);

  // r0: (halfW, halfH, opacity, emissiveGain)
  out[16] = halfW;
  out[17] = halfH;
  out[18] = opacity;
  out[19] = emissiveGain;

  // r1: (modeIndex, phase, intensity, twist)
  out[20] = modeIdx;
  out[21] = Number.isFinite(phase) ? phase : 0;
  out[22] = Number.isFinite(intensity) ? intensity : 1;
  out[23] = Number.isFinite(twist) ? twist : 1;

  // r2: (spread, time, speed, frameIndex)
  out[24] = Number.isFinite(spread) ? spread : 1;
  out[25] = Number.isFinite(time) ? time : 0;
  out[26] = Number.isFinite(node.speed) ? node.speed : 0.45;
  out[27] = params.frameIndex ?? 0;

  // primaryLin: (r, g, b, aspect)
  out[28] = srgbChannelToLinear(pr);
  out[29] = srgbChannelToLinear(pg);
  out[30] = srgbChannelToLinear(pb);
  out[31] = w / Math.max(1, h);

  // secondaryLin: (r, g, b, 0)
  out[32] = srgbChannelToLinear(sr);
  out[33] = srgbChannelToLinear(sg);
  out[34] = srgbChannelToLinear(sb);
  out[35] = 0;

  // accentLin: (r, g, b, 0)
  out[36] = srgbChannelToLinear(ar);
  out[37] = srgbChannelToLinear(ag);
  out[38] = srgbChannelToLinear(ab);
  out[39] = 0;

  return out;
}
