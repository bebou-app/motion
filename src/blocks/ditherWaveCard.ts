import { rasterizeHtmlLayer } from '../htmlRaster.js';
import { clamp } from '../math.js';
import type { HtmlSurfaceRasterizer } from '../nodes/htmlSurface.js';
import { Prop, type Action, type EaseSpec } from '../reactive.js';
import { Node3D, type Mat4, type Node3DOptions } from '../stage.js';
import type { HtmlLayer, RenderAssetSource } from '../types.js';
import { parseHexRgb01, srgbChannelToLinear } from '../webgpu.js';
import { fnv1a32, traceRoundedRect } from './utils.js';

export type DitherWaveOrigin =
  | 'bottom'
  | 'top'
  | 'left'
  | 'right'
  | 'center'
  | readonly [number, number];

export type DitherWavePalettePreset = 'iridescent' | 'bebou' | 'cobalt' | 'nothing';

export type DitherWavePalette = DitherWavePalettePreset | readonly string[];

export const DITHER_WAVE_PALETTES: Record<
  DitherWavePalettePreset,
  readonly [string, string, string, string, string]
> = {
  iridescent: ['#7C3AED', '#EC4899', '#F97316', '#FACC15', '#22D3EE'],
  bebou: ['#A78BFA', '#EC4899', '#FFD23F', '#FB923C', '#38BDF8'],
  cobalt: ['#1E3A8A', '#2563EB', '#38BDF8', '#A5F3FC', '#818CF8'],
  nothing: ['#D71921', '#EF4444', '#FFFFFF', '#A1A1AA', '#F97316'],
};

/** 52 floats = 208 bytes (1x mat4x4 + 9x vec4, strictly 16-byte aligned). */
export const DITHER_WAVE_UNIFORM_FLOATS = 52;
export const DITHER_WAVE_UNIFORM_BYTES = DITHER_WAVE_UNIFORM_FLOATS * 4;

export interface DitherWaveCardOptions extends Node3DOptions {
  beforeHtml: string | ((t: number) => string);
  beforeCss?: string | ((t: number) => string);
  afterHtml: string | ((t: number) => string);
  afterCss?: string | ((t: number) => string);
  /** HiDPI rasterization DPR clamped to [1, 4] (default `2`). */
  dpr?: number;
  /** Exact SDF rounded-rect corner radius in card-local pixels (default `24`). */
  cornerRadius?: number;
  /** Transition progress (`0..1` forward, `1..2` ping-pong return, modulo 2; default `0`). */
  progress?: number | Prop<number>;
  /** Normalized width of the sweeping dither wave band (default `0.38`). */
  waveWidth?: number | Prop<number>;
  /** Halftone dot-matrix cell pitch in card-local pixels (default `4.5`). */
  dotSize?: number | Prop<number>;
  /** RGB chromatic fringe & ripple intensity multiplier (default `1.0`). */
  chromatic?: number | Prop<number>;
  /** Border-hugging trailing iridescent rim sparkle multiplier (default `1.0`). */
  rimShimmer?: number | Prop<number>;
  /** Wave sweep origin preset or normalized `[u, v]` point (default `'bottom'`, i.e. `[0.5, 1.05]`). */
  origin?: DitherWaveOrigin;
  /** 5-stop iridescent spectrum preset or custom hex palette (default `'iridescent'`). */
  palette?: DitherWavePalette;
  /** Maximum cached ImageBitmaps per face in the bounded LRU cache (default `16`). */
  maxCacheEntries?: number;
  /** Optional custom rasterizer override (useful for headless tests). */
  rasterizer?: HtmlSurfaceRasterizer;
}

export interface DitherWaveOptions {
  from?: number;
  to?: number;
  duration?: number;
  ease?: EaseSpec;
  delay?: number;
}

export interface DitherWavePhaseState {
  /** Current outgoing face for the active half-cycle (`'before'` on even cycles, `'after'` on odd). */
  curFace: 'before' | 'after';
  /** Incoming destination face for the active half-cycle. */
  nextFace: 'before' | 'after';
  /** Fractional sweep progress within the active half-cycle (`0..1`). */
  frac: number;
  /** True at exact integer rest states (`0, 1, 2, ...` within `±0.001`). */
  atRest: boolean;
  /** Face displayed cleanly when `atRest === true`. */
  restFace: 'before' | 'after';
}

export interface PackDitherWaveUniformsParams {
  node: DitherWaveCard;
  currMVP: Mat4;
  time: number;
  width?: number;
  height?: number;
  opacity?: number;
  emissiveGain?: number;
  frameIndex?: number;
  useLive?: boolean;
}

interface EvaluatedFace {
  html: string;
  css: string;
  hash: string;
}

interface FaceCacheState {
  cache: Map<string, RenderAssetSource>;
  inFlight: Map<string, Promise<void>>;
  lastReady: RenderAssetSource | null;
}

function closeBitmapSafe(asset: RenderAssetSource | undefined | null): void {
  if (asset && typeof (asset as ImageBitmap).close === 'function') {
    try {
      (asset as ImageBitmap).close();
    } catch {
      // Ignore already-closed bitmaps
    }
  }
}

/**
 * Resolves modulo-2 ping-pong wave phase so `0 -> 1` sweeps `before -> after`
 * and `1 -> 2` sweeps `after -> before` cleanly from the same origin with zero-artifact rest states.
 */
export function resolveDitherWavePhase(rawProgress: number): DitherWavePhaseState {
  const safe = Number.isFinite(rawProgress) ? Math.max(0, rawProgress) : 0;
  const phase2 = safe - Math.floor(safe * 0.5) * 2;
  if (phase2 <= 0.001 || phase2 >= 1.999) {
    return {
      curFace: 'before',
      nextFace: 'after',
      frac: 0,
      atRest: true,
      restFace: 'before',
    };
  }
  if (Math.abs(phase2 - 1) <= 0.001) {
    return {
      curFace: 'after',
      nextFace: 'before',
      frac: 0,
      atRest: true,
      restFace: 'after',
    };
  }
  if (phase2 < 1) {
    return {
      curFace: 'before',
      nextFace: 'after',
      frac: phase2,
      atRest: false,
      restFace: 'before',
    };
  }
  return {
    curFace: 'after',
    nextFace: 'before',
    frac: phase2 - 1,
    atRest: false,
    restFace: 'after',
  };
}

/** Resolves wave origin preset or custom `[u, v]` tuple to shader coordinates & mode index. */
export function resolveDitherWaveOrigin(
  origin: DitherWaveOrigin = 'bottom'
): { x: number; y: number; mode: number } {
  if (Array.isArray(origin)) {
    const ox = Number.isFinite(origin[0]) ? origin[0] : 0.5;
    const oy = Number.isFinite(origin[1]) ? origin[1] : 1.05;
    return { x: ox, y: oy, mode: 4 };
  }
  switch (origin) {
    case 'top':
      return { x: 0.5, y: -0.05, mode: 1 };
    case 'left':
      return { x: -0.05, y: 0.5, mode: 2 };
    case 'right':
      return { x: 1.05, y: 0.5, mode: 3 };
    case 'center':
      return { x: 0.5, y: 0.5, mode: 4 };
    case 'bottom':
    default:
      return { x: 0.5, y: 1.05, mode: 0 };
  }
}

/** Resolves a named preset or custom hex array into an exact 5-stop hex palette. */
export function resolveDitherWavePalette(
  palette: DitherWavePalette = 'iridescent'
): [string, string, string, string, string] {
  if (typeof palette === 'string') {
    const preset = DITHER_WAVE_PALETTES[palette] ?? DITHER_WAVE_PALETTES.iridescent;
    return [preset[0], preset[1], preset[2], preset[3], preset[4]];
  }
  if (!palette || palette.length === 0) {
    const d = DITHER_WAVE_PALETTES.iridescent;
    return [d[0], d[1], d[2], d[3], d[4]];
  }
  if (palette.length === 1) {
    const c = palette[0];
    return [c, c, c, c, c];
  }
  const out: string[] = [];
  const last = palette.length - 1;
  for (let i = 0; i < 5; i++) {
    const idx = Math.round((i / 4) * last);
    out.push(palette[clamp(idx, 0, last)]);
  }
  return [out[0], out[1], out[2], out[3], out[4]];
}

function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHexRgb01(hex);
  return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${clamp(alpha, 0, 1).toFixed(3)})`;
}

/**
 * Analytical WebGPU WGSL shader for `DitherWaveCard`.
 *
 * Features:
 *  - Exact SDF rounded-rect clip with smooth screen-space 1px AA
 *  - Modulo-2 ping-pong phase (`0 -> 1` before->after, `1 -> 2` after->before, razor-sharp at integers)
 *  - Sweeping arched/radial wave front with spatial ripple UV warp & RGB chromatic fringe separation
 *  - Circular 4×4 Bayer ordered dot-matrix halftone grid in 5-stop iridescent Linear HDR colors
 *  - Border-hugging trailing iridescent rim sparkle around the inner ~14–32px perimeter & corners
 *  - Exact sRGB-to-Linear conversion matching `GpuStage3D`'s `quadPipeline`
 */
export const DITHER_WAVE_CARD_WGSL = /* wgsl */ `
struct DitherWaveUniforms {
  currMVP: mat4x4<f32>,
  // p0: (halfW, halfH, cornerRadius, opacity)
  p0: vec4<f32>,
  // p1: (progress, waveWidth, dotSize, chromatic)
  p1: vec4<f32>,
  // p2: (rimShimmer, originX, originY, originMode)
  p2: vec4<f32>,
  // p3: (time, emissiveGain, frameIndex, cardAspect)
  p3: vec4<f32>,
  // 5-stop iridescent palette in Linear RGB
  pal0: vec4<f32>,
  pal1: vec4<f32>,
  pal2: vec4<f32>,
  pal3: vec4<f32>,
  pal4: vec4<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var beforeTex: texture_2d<f32>;
@group(0) @binding(2) var afterTex: texture_2d<f32>;
@group(0) @binding(3) var<uniform> u: DitherWaveUniforms;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) localPx: vec2<f32>,
};

@vertex
fn vs_dither_wave(@builtin(vertex_index) vid: u32) -> VsOut {
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0,  1.0), vec2<f32>( 1.0,  1.0), vec2<f32>( 1.0, -1.0),
    vec2<f32>(-1.0,  1.0), vec2<f32>( 1.0, -1.0), vec2<f32>(-1.0, -1.0)
  );
  let c = corners[vid];
  let localPos = vec4<f32>(c.x * u.p0.x, c.y * u.p0.y, 0.0, 1.0);
  var out: VsOut;
  out.pos = u.currMVP * localPos;
  out.uv = vec2<f32>(c.x * 0.5 + 0.5, 0.5 - c.y * 0.5);
  out.localPx = vec2<f32>(c.x * u.p0.x, -c.y * u.p0.y);
  return out;
}

fn srgbToLinDW(c: vec3<f32>) -> vec3<f32> {
  let x = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  return select(x / 12.92, pow((x + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4)), x > vec3<f32>(0.04045));
}

fn sdRoundedBoxDW(p: vec2<f32>, halfSize: vec2<f32>, radius: f32) -> f32 {
  let r = clamp(radius, 0.0, min(halfSize.x, halfSize.y));
  let q = abs(p) - (halfSize - vec2<f32>(r));
  return length(max(q, vec2<f32>(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

fn hash21DW(p: vec2<f32>) -> f32 {
  let h = dot(p, vec2<f32>(127.1, 311.7));
  return fract(sin(h) * 43758.5453123);
}

fn bayer4DW(cell: vec2<f32>) -> f32 {
  let ix = i32(cell.x) & 3;
  let iy = i32(cell.y) & 3;
  let idx = iy * 4 + ix;
  var m = array<f32, 16>(
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  return (m[idx] + 0.5) / 16.0;
}

fn samplePaletteDW(tIn: f32) -> vec3<f32> {
  let t = fract(tIn) * 5.0;
  let seg = i32(floor(t));
  let f = smoothstep(0.0, 1.0, fract(t));
  if (seg == 0) { return mix(u.pal0.rgb, u.pal1.rgb, f); }
  if (seg == 1) { return mix(u.pal1.rgb, u.pal2.rgb, f); }
  if (seg == 2) { return mix(u.pal2.rgb, u.pal3.rgb, f); }
  if (seg == 3) { return mix(u.pal3.rgb, u.pal4.rgb, f); }
  return mix(u.pal4.rgb, u.pal0.rgb, f);
}

@fragment
fn fs_dither_wave(inp: VsOut) -> @location(0) vec4<f32> {
  // Evaluate screen-space derivative in uniform control flow for razor-sharp 1px corner AA
  let aaWidth = max(0.75, length(fwidth(inp.localPx)) * 0.72);

  let halfW = max(2.0, u.p0.x);
  let halfH = max(2.0, u.p0.y);
  let cornerR = u.p0.z;
  let nodeOpacity = u.p0.w;

  let rawProg = max(0.0, u.p1.x);
  let waveW = clamp(u.p1.y, 0.08, 1.2);
  let dotSize = max(1.5, u.p1.z);
  let chromatic = max(0.0, u.p1.w);

  let rimShimmer = max(0.0, u.p2.x);
  let ox = u.p2.y;
  let oy = u.p2.z;
  let originMode = u.p2.w;

  let timeSec = u.p3.x;
  let emissiveGain = u.p3.y;

  let sd = sdRoundedBoxDW(inp.localPx, vec2<f32>(halfW, halfH), cornerR);
  let clipAlpha = 1.0 - smoothstep(-aaWidth * 0.5, aaWidth * 0.5, sd);
  if (clipAlpha <= 1e-4 || nodeOpacity <= 1e-4) {
    discard;
  }

  // Modulo-2 ping-pong phase: [0, 1) before->after, [1, 2) after->before; integers = 100% sharp rest
  let phase2 = rawProg - floor(rawProg * 0.5) * 2.0;

  if (phase2 <= 0.001 || phase2 >= 1.999) {
    let s = textureSampleLevel(beforeTex, samp, inp.uv, 0.0);
    let a = s.a * clipAlpha * nodeOpacity;
    if (a <= 1e-4) { discard; }
    let lin = srgbToLinDW(s.rgb);
    return vec4<f32>(lin * a * emissiveGain, a);
  }

  if (abs(phase2 - 1.0) <= 0.001) {
    let s = textureSampleLevel(afterTex, samp, inp.uv, 0.0);
    let a = s.a * clipAlpha * nodeOpacity;
    if (a <= 1e-4) { discard; }
    let lin = srgbToLinDW(s.rgb);
    return vec4<f32>(lin * a * emissiveGain, a);
  }

  let isOdd = phase2 > 1.0;
  let prog = select(phase2, phase2 - 1.0, isOdd);

  // Compute normalized wave travel coordinate d in [0, 1] and wave propagation normal
  var d = 0.0;
  var waveDir = vec2<f32>(0.0, -1.0);
  if (originMode < 0.5) {
    // Bottom origin: convex upward arch rising fluidly from bottom CTA pill
    let arch = (inp.uv.x - ox) * (inp.uv.x - ox);
    d = ((1.0 - inp.uv.y) + arch * 0.55) / (1.0 + 0.25 * 0.55);
    let rawDir = vec2<f32>((inp.uv.x - ox) * 1.1, -1.0);
    waveDir = rawDir / max(length(rawDir), 1e-5);
  } else if (originMode < 1.5) {
    // Top origin: arched downward sweep
    let arch = (inp.uv.x - ox) * (inp.uv.x - ox);
    d = (inp.uv.y + arch * 0.55) / (1.0 + 0.25 * 0.55);
    let rawDir = vec2<f32>((inp.uv.x - ox) * 1.1, 1.0);
    waveDir = rawDir / max(length(rawDir), 1e-5);
  } else if (originMode < 2.5) {
    // Left origin: arched rightward sweep
    let arch = (inp.uv.y - oy) * (inp.uv.y - oy);
    d = (inp.uv.x + arch * 0.55) / (1.0 + 0.25 * 0.55);
    let rawDir = vec2<f32>(1.0, (inp.uv.y - oy) * 1.1);
    waveDir = rawDir / max(length(rawDir), 1e-5);
  } else if (originMode < 3.5) {
    // Right origin: arched leftward sweep
    let arch = (inp.uv.y - oy) * (inp.uv.y - oy);
    d = ((1.0 - inp.uv.x) + arch * 0.55) / (1.0 + 0.25 * 0.55);
    let rawDir = vec2<f32>(-1.0, (inp.uv.y - oy) * 1.1);
    waveDir = rawDir / max(length(rawDir), 1e-5);
  } else {
    // Center or custom radial origin normalized by furthest card corner
    let originPt = vec2<f32>(ox, oy);
    let r00 = length(vec2<f32>(0.0, 0.0) - originPt);
    let r10 = length(vec2<f32>(1.0, 0.0) - originPt);
    let r01 = length(vec2<f32>(0.0, 1.0) - originPt);
    let r11 = length(vec2<f32>(1.0, 1.0) - originPt);
    let maxR = max(max(r00, r10), max(r01, r11));
    let delta = inp.uv - originPt;
    let dist = length(delta);
    d = dist / max(maxR, 1e-4);
    waveDir = select(vec2<f32>(0.0, -1.0), delta / max(dist, 1e-5), dist > 1e-4);
  }

  // Main wave completes its sweep by prog ~ 0.84, leaving 0.84..1.0 for the trailing rim sparkle exit
  let mainProg = clamp(prog / 0.84, 0.0, 1.0);
  let front = mix(-waveW * 0.65, 1.0 + waveW * 0.55, mainProg);
  let signedDist = d - front;

  // Smooth cross-morph factor: 0 ahead of wave (cur), 1 behind wave (nxt)
  let morphT = 1.0 - smoothstep(-waveW * 0.42, waveW * 0.28, signedDist);

  // Main sweeping wave band envelope
  let normD = signedDist / max(waveW * 0.52, 0.04);
  let mainBand = exp(-normD * normD * 2.35);
  let mainEnv = smoothstep(0.0, 0.07, prog) * (1.0 - smoothstep(0.84, 0.99, prog));
  let waveEnergy = mainBand * mainEnv;

  // Border-hugging chromatic rim sparkle exit using exact inner SDF distance (14-32px perimeter & corners)
  let innerEdgeDist = max(0.0, -sd);
  let rimBandPx = 1.0 - smoothstep(10.0, 32.0, innerEdgeDist);
  let cornerBias =
    smoothstep(0.55, 0.95, abs(inp.localPx.x) / halfW) *
    smoothstep(0.55, 0.95, abs(inp.localPx.y) / halfH);
  let rimZone = clamp(rimBandPx * (0.80 + cornerBias * 0.45), 0.0, 1.25) * rimShimmer;
  let rimBehind = 1.0 - smoothstep(-waveW * 0.35, waveW * 0.18, signedDist - 0.06);
  let rimWake = exp(-pow(max(0.0, -signedDist - 0.04) / max(waveW * 1.25, 0.20), 2.0) * 1.35);
  let rimEnv = smoothstep(0.05, 0.18, prog) * (1.0 - smoothstep(0.74, 0.995, prog));
  let rimEnergy = rimZone * rimEnv * rimBehind * (0.42 + 0.58 * rimWake);

  let totalField = clamp(waveEnergy + rimEnergy * 0.94, 0.0, 1.35);

  // Spatial ripple UV warp + chromatic RGB fringe separation (pixel-consistent across card aspect ratios)
  let invSize = vec2<f32>(1.0 / max(halfW * 2.0, 1.0), 1.0 / max(halfH * 2.0, 1.0));
  let ripplePx = sin(signedDist * 26.0 - timeSec * 6.5) * waveEnergy * 5.2 * (0.4 + 0.6 * chromatic);
  let warpUv = clamp(inp.uv + waveDir * ripplePx * invSize, vec2<f32>(0.0), vec2<f32>(1.0));
  let caPx = (waveEnergy * 9.5 + rimEnergy * 3.2) * chromatic;
  let caShift = waveDir * caPx * invSize;
  let uvR = clamp(warpUv - caShift, vec2<f32>(0.0), vec2<f32>(1.0));
  let uvG = warpUv;
  let uvB = clamp(warpUv + caShift, vec2<f32>(0.0), vec2<f32>(1.0));

  // Sample unwarped center so CSS rounded-corner transparent padding never notches inward during UV warp
  let bC = textureSampleLevel(beforeTex, samp, inp.uv, 0.0);
  let aC = textureSampleLevel(afterTex, samp, inp.uv, 0.0);
  let bR = textureSampleLevel(beforeTex, samp, uvR, 0.0);
  let bG = textureSampleLevel(beforeTex, samp, uvG, 0.0);
  let bB = textureSampleLevel(beforeTex, samp, uvB, 0.0);
  let aR = textureSampleLevel(afterTex, samp, uvR, 0.0);
  let aG = textureSampleLevel(afterTex, samp, uvG, 0.0);
  let aB = textureSampleLevel(afterTex, samp, uvB, 0.0);

  let bRgb = vec3<f32>(
    mix(bC.r, bR.r, step(0.95, bR.a)),
    mix(bC.g, bG.g, step(0.95, bG.a)),
    mix(bC.b, bB.b, step(0.95, bB.a)),
  );
  let aRgb = vec3<f32>(
    mix(aC.r, aR.r, step(0.95, aR.a)),
    mix(aC.g, aG.g, step(0.95, aG.a)),
    mix(aC.b, aB.b, step(0.95, aB.a)),
  );

  let beforeLin = srgbToLinDW(bRgb);
  let afterLin = srgbToLinDW(aRgb);

  let curLin = select(beforeLin, afterLin, isOdd);
  let nxtLin = select(afterLin, beforeLin, isOdd);
  let curAlpha = select(bC.a, aC.a, isOdd);
  let nxtAlpha = select(aC.a, bC.a, isOdd);

  var baseLin = mix(curLin, nxtLin, morphT);
  let baseAlpha = mix(curAlpha, nxtAlpha, morphT);

  // Circular 4x4 Bayer ordered dot-matrix halftone grid in card-local pixels
  let cardPx = inp.localPx + vec2<f32>(halfW, halfH);
  let cellCoord = floor(cardPx / dotSize);
  let cellUv = fract(cardPx / dotSize) - vec2<f32>(0.5);
  let bayerVal = bayer4DW(cellCoord);
  let cellHash = hash21DW(cellCoord);
  let shimmer = 0.5 + 0.5 * sin(cellHash * 6.2831853 + timeSec * 5.2 + d * 8.5);

  let cardLuma = dot(baseLin, vec3<f32>(0.2126, 0.7152, 0.0722));
  let lumaMod = 0.76 + 0.34 * (1.0 - abs(cardLuma - 0.52));
  let threshold = mix(bayerVal, cellHash, 0.22);
  let dotDrive = clamp(totalField * lumaMod + (shimmer - 0.5) * 0.18 * totalField, 0.0, 1.38);
  let dotRadius = clamp((dotDrive - threshold * 0.54) * 0.80, 0.0, 0.48);

  let distCell = length(cellUv);
  let dotAa = max(0.06, 1.15 / dotSize);
  let dotMask =
    (1.0 - smoothstep(dotRadius - dotAa, dotRadius + dotAa, distCell)) *
    smoothstep(0.04, 0.14, dotRadius);

  // Iridescent 5-stop Linear HDR dot spectrum sweeping across wave front & card space
  let hueT = inp.uv.x * 0.68 + (1.0 - inp.uv.y) * 0.42 + signedDist * 1.15 + cellHash * 0.07 + timeSec * 0.16;
  let iridLin = samplePaletteDW(hueT);
  let hdrBoost = 1.24 + 0.58 * waveEnergy + 0.42 * rimEnergy;
  let dotColor = iridLin * hdrBoost;

  // Subtle contrast bed so iridescent halftone dots stay vivid on both bright white & dark cards
  let contrastBed = 1.0 - dotMask * clamp(totalField * 0.24, 0.0, 0.28);
  let dotBlend = clamp(dotMask * clamp(totalField * 1.18, 0.0, 1.0), 0.0, 0.96);
  baseLin = mix(baseLin * contrastBed, dotColor, dotBlend);

  // Delicate chromatic inner hairline glint along the card bezel while rim shimmer is active
  let bezelHairline = (1.0 - smoothstep(0.0, 3.0, innerEdgeDist)) * rimEnergy;
  baseLin = baseLin + iridLin * bezelHairline * 0.55;

  let finalAlpha = clamp(baseAlpha * clipAlpha * nodeOpacity, 0.0, 1.0);
  if (finalAlpha <= 1e-4) {
    discard;
  }
  return vec4<f32>(baseLin * finalAlpha * emissiveGain, finalAlpha);
}
`;

/**
 * 3D-transformable UI card (`extends Node3D`) holding two HiDPI HTML/CSS faces (`before` & `after`)
 * with a localized, rounded-rect-clipped RGB chromatic + iridescent dot-matrix dither wave transition
 * rendered directly in WebGPU WGSL (plus a clean Canvas 2D fallback).
 */
export class DitherWaveCard extends Node3D {
  public override readonly type = 'ditherWaveCard';

  public beforeHtml: string | ((t: number) => string);
  public beforeCss: string | ((t: number) => string);
  public afterHtml: string | ((t: number) => string);
  public afterCss: string | ((t: number) => string);
  public cornerRadius: number;
  public origin: DitherWaveOrigin;
  public palette: DitherWavePalette;
  public readonly maxCacheEntries: number;

  public readonly progress: Prop<number>;
  public readonly waveWidth: Prop<number>;
  public readonly dotSize: Prop<number>;
  public readonly chromatic: Prop<number>;
  public readonly rimShimmer: Prop<number>;

  private readonly rasterizer: HtmlSurfaceRasterizer;
  private readonly beforeState: FaceCacheState = {
    cache: new Map(),
    inFlight: new Map(),
    lastReady: null,
  };
  private readonly afterState: FaceCacheState = {
    cache: new Map(),
    inFlight: new Map(),
    lastReady: null,
  };
  private disposed = false;

  constructor(opts: DitherWaveCardOptions) {
    const safeDpr = clamp(opts.dpr ?? 2, 1, 4);
    super({
      ...opts,
      width: opts.width ?? 480,
      height: opts.height ?? 560,
      castShadow: opts.castShadow ?? true,
      dpr: safeDpr,
    });

    this.beforeHtml = opts.beforeHtml;
    this.beforeCss = opts.beforeCss ?? '';
    this.afterHtml = opts.afterHtml;
    this.afterCss = opts.afterCss ?? '';
    this.cornerRadius = Math.max(0, opts.cornerRadius ?? 24);
    this.origin = opts.origin ?? 'bottom';
    this.palette = opts.palette ?? 'iridescent';
    this.maxCacheEntries = Math.max(1, Math.round(opts.maxCacheEntries ?? 16));
    this.rasterizer =
      opts.rasterizer ?? ((layer, dpr) => rasterizeHtmlLayer(layer, dpr));

    this.progress =
      opts.progress instanceof Prop
        ? opts.progress
        : new Prop<number>(Math.max(0, opts.progress ?? 0), 'number');
    this.waveWidth =
      opts.waveWidth instanceof Prop
        ? opts.waveWidth
        : new Prop<number>(clamp(opts.waveWidth ?? 0.38, 0.08, 1.2), 'number');
    this.dotSize =
      opts.dotSize instanceof Prop
        ? opts.dotSize
        : new Prop<number>(Math.max(1.5, opts.dotSize ?? 4.5), 'number');
    this.chromatic =
      opts.chromatic instanceof Prop
        ? opts.chromatic
        : new Prop<number>(Math.max(0, opts.chromatic ?? 1.0), 'number');
    this.rimShimmer =
      opts.rimShimmer instanceof Prop
        ? opts.rimShimmer
        : new Prop<number>(Math.max(0, opts.rimShimmer ?? 1.0), 'number');
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override getProps(): Prop<any>[] {
    return [
      ...super.getProps(),
      this.progress,
      this.waveWidth,
      this.dotSize,
      this.chromatic,
      this.rimShimmer,
    ];
  }

  /** Animates `progress` from `from` (default `0`) to `to` (default `1`) across a sweeping dither wave. */
  wave(opts: DitherWaveOptions = {}): Action {
    return this.progress.fromTo(opts.from ?? 0, opts.to ?? 1, {
      duration: opts.duration ?? 1.4,
      ease: opts.ease ?? 'easeInOutCubic',
      delay: opts.delay,
    });
  }

  /** Animates `progress` smoothly to a target value (e.g. `1` then `2` for seamless ping-pong loops). */
  waveTo(to: number, opts: Omit<DitherWaveOptions, 'from' | 'to'> = {}): Action {
    return this.progress.to(to, {
      duration: opts.duration ?? 1.4,
      ease: opts.ease ?? 'easeInOutCubic',
      delay: opts.delay,
    });
  }

  private evaluateFace(face: 'before' | 'after', t: number): EvaluatedFace {
    const htmlSpec = face === 'before' ? this.beforeHtml : this.afterHtml;
    const cssSpec = face === 'before' ? this.beforeCss : this.afterCss;
    const html = typeof htmlSpec === 'function' ? htmlSpec(t) : htmlSpec;
    const css = typeof cssSpec === 'function' ? cssSpec(t) : cssSpec;
    const w = Math.max(1, Math.round(this.width.at(t)));
    const h = Math.max(1, Math.round(this.height.at(t)));
    const dpr = clamp(this.dpr, 1, 4);
    const hash = `dw:${face}:${w}x${h}@${dpr}:${fnv1a32(`${html}\0${css}`)}`;
    return { html, css, hash };
  }

  private touchCache(state: FaceCacheState, hash: string): RenderAssetSource | undefined {
    const existing = state.cache.get(hash);
    if (existing !== undefined) {
      state.cache.delete(hash);
      state.cache.set(hash, existing);
    }
    return existing;
  }

  private putCache(state: FaceCacheState, hash: string, asset: RenderAssetSource): void {
    if (this.disposed) {
      closeBitmapSafe(asset);
      return;
    }
    if (state.cache.has(hash)) {
      const prev = state.cache.get(hash);
      state.cache.delete(hash);
      if (prev !== asset) closeBitmapSafe(prev);
    }
    state.cache.set(hash, asset);
    state.lastReady = asset;

    while (state.cache.size > this.maxCacheEntries) {
      const oldestKey = state.cache.keys().next().value as string | undefined;
      if (oldestKey === undefined) break;
      const evicted = state.cache.get(oldestKey);
      state.cache.delete(oldestKey);
      if (evicted === state.lastReady) {
        state.lastReady = null;
      }
      closeBitmapSafe(evicted);
    }
  }

  private async prepareFace(face: 'before' | 'after', t: number): Promise<void> {
    if (this.disposed) return;
    const state = face === 'before' ? this.beforeState : this.afterState;
    const { html, css, hash } = this.evaluateFace(face, t);
    const cached = this.touchCache(state, hash);
    if (cached) {
      state.lastReady = cached;
      return;
    }
    const existingJob = state.inFlight.get(hash);
    if (existingJob) {
      await existingJob;
      return;
    }

    const w = Math.max(1, Math.round(this.width.at(t)));
    const h = Math.max(1, Math.round(this.height.at(t)));
    const dpr = clamp(this.dpr, 1, 4);
    const layer: HtmlLayer = {
      id: `${this.id}-${face}`,
      type: 'html',
      html,
      css,
      width: w,
      height: h,
      dpr,
    };

    const job = (async () => {
      try {
        const asset = await this.rasterizer(layer, dpr);
        this.putCache(state, hash, asset);
      } finally {
        state.inFlight.delete(hash);
      }
    })();

    state.inFlight.set(hash, job);
    await job;
  }

  private getFaceTextureSource(face: 'before' | 'after', t: number): RenderAssetSource | null {
    if (this.disposed) return null;
    const state = face === 'before' ? this.beforeState : this.afterState;
    const { hash } = this.evaluateFace(face, t);
    const cached = this.touchCache(state, hash);
    if (cached) {
      state.lastReady = cached;
      return cached;
    }
    if (!state.inFlight.has(hash)) {
      void this.prepareFace(face, t).catch(() => {});
    }
    return state.lastReady;
  }

  getBeforeDirtyHash(t: number): string {
    return this.evaluateFace('before', t).hash;
  }

  getAfterDirtyHash(t: number): string {
    return this.evaluateFace('after', t).hash;
  }

  getBeforeTextureSource(t: number): RenderAssetSource | null {
    return this.getFaceTextureSource('before', t);
  }

  getAfterTextureSource(t: number): RenderAssetSource | null {
    return this.getFaceTextureSource('after', t);
  }

  override getDirtyHash(t: number): string | null {
    return `${this.getBeforeDirtyHash(t)}|${this.getAfterDirtyHash(t)}`;
  }

  /** Pre-rasterizes BOTH `before` and `after` HTML/CSS faces so frame 0 is never blank. */
  override async prepare(t: number): Promise<void> {
    if (this.disposed) return;
    await Promise.all([this.prepareFace('before', t), this.prepareFace('after', t)]);
  }

  override getTextureSource(t: number): RenderAssetSource | null {
    const phase = resolveDitherWavePhase(this.progress.at(t));
    if (phase.atRest) {
      return this.getFaceTextureSource(phase.restFace, t);
    }
    return this.getFaceTextureSource(phase.frac >= 0.5 ? phase.nextFace : phase.curFace, t);
  }

  /**
   * Clean Canvas 2D fallback used by `GpuStage3D` when WebGPU is unavailable.
   * Draws rounded-rect-clipped `before`/`after` faces with a sweeping iridescent dot-matrix wave.
   */
  renderFallback2D(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    t: number,
    useLive = false
  ): void {
    const rawProg = useLive ? this.progress.value : this.progress.at(t);
    const waveW = clamp(useLive ? this.waveWidth.value : this.waveWidth.at(t), 0.08, 1.2);
    const dotSize = Math.max(2, useLive ? this.dotSize.value : this.dotSize.at(t));
    const rimShimmer = Math.max(0, useLive ? this.rimShimmer.value : this.rimShimmer.at(t));
    const nodeW = Math.max(1, useLive ? this.width.value : this.width.at(t));
    const scaleRatio = w / nodeW;
    const cr = clamp(this.cornerRadius * scaleRatio, 0, Math.min(w, h) * 0.5);
    const phase = resolveDitherWavePhase(rawProg);

    const beforeSrc = this.getBeforeTextureSource(t);
    const afterSrc = this.getAfterTextureSource(t);
    const curSrc = phase.curFace === 'before' ? beforeSrc : afterSrc;
    const nextSrc = phase.nextFace === 'before' ? beforeSrc : afterSrc;

    ctx.save();
    traceRoundedRect(ctx, 0, 0, w, h, cr);
    ctx.clip();

    if (phase.atRest) {
      const restSrc = phase.restFace === 'before' ? beforeSrc : afterSrc;
      if (restSrc) {
        ctx.drawImage(restSrc as CanvasImageSource, 0, 0, w, h);
      }
      ctx.restore();
      return;
    }

    if (curSrc) {
      ctx.drawImage(curSrc as CanvasImageSource, 0, 0, w, h);
    }

    const prog = phase.frac;
    const mainProg = clamp(prog / 0.84, 0, 1);
    const origin = resolveDitherWaveOrigin(this.origin);
    const front = -waveW * 0.4 + mainProg * (1 + waveW * 0.8);

    // Clip and reveal incoming face behind the sweeping wave front
    if (nextSrc) {
      ctx.save();
      ctx.beginPath();
      if (origin.mode === 0) {
        // Bottom -> Top
        const yCut = clamp(1 - front, 0, 1) * h;
        ctx.rect(0, yCut, w, h - yCut);
      } else if (origin.mode === 1) {
        // Top -> Bottom
        const yCut = clamp(front, 0, 1) * h;
        ctx.rect(0, 0, w, yCut);
      } else if (origin.mode === 2) {
        // Left -> Right
        const xCut = clamp(front, 0, 1) * w;
        ctx.rect(0, 0, xCut, h);
      } else if (origin.mode === 3) {
        // Right -> Left
        const xCut = clamp(1 - front, 0, 1) * w;
        ctx.rect(xCut, 0, w - xCut, h);
      } else {
        const cx = origin.x * w;
        const cy = origin.y * h;
        const maxR = Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy));
        ctx.arc(cx, cy, Math.max(0, front) * maxR, 0, Math.PI * 2);
      }
      ctx.clip();
      ctx.drawImage(nextSrc as CanvasImageSource, 0, 0, w, h);
      ctx.restore();
    }

    // Sweeping iridescent band & circular dot-matrix halftone overlay
    const pal = resolveDitherWavePalette(this.palette);
    const activeEnv = clamp(prog / 0.08, 0, 1) * clamp((1 - prog) / 0.14, 0, 1);
    const bandHalfH = Math.max(12, waveW * Math.max(w, h) * 0.35);
    const pitch = Math.max(4, dotSize * Math.max(1, scaleRatio) * 1.4);

    if (activeEnv > 0.01) {
      const bandCenterY = origin.mode === 1 ? front * h : (1 - front) * h;
      const bandCenterX = origin.mode === 3 ? (1 - front) * w : front * w;
      const isHorizontal = origin.mode === 2 || origin.mode === 3;
      const grad = isHorizontal
        ? ctx.createLinearGradient(bandCenterX - bandHalfH, 0, bandCenterX + bandHalfH, 0)
        : ctx.createLinearGradient(0, bandCenterY - bandHalfH, 0, bandCenterY + bandHalfH);
      grad.addColorStop(0, hexToRgba(pal[0], 0));
      grad.addColorStop(0.25, hexToRgba(pal[1], 0.38 * activeEnv));
      grad.addColorStop(0.5, hexToRgba(pal[2], 0.52 * activeEnv));
      grad.addColorStop(0.75, hexToRgba(pal[4], 0.34 * activeEnv));
      grad.addColorStop(1, hexToRgba(pal[4], 0));
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Circular dot-matrix dots inside wave band
      const cols = Math.min(96, Math.max(4, Math.ceil(w / pitch)));
      const rows = Math.min(96, Math.max(4, Math.ceil(h / pitch)));
      const stepX = w / cols;
      const stepY = h / rows;
      for (let r = 0; r < rows; r++) {
        const py = (r + 0.5) * stepY;
        const v = py / Math.max(1, h);
        for (let c = 0; c < cols; c++) {
          const px = (c + 0.5) * stepX;
          const u = px / Math.max(1, w);
          let dVal = 1 - v;
          if (origin.mode === 1) dVal = v;
          else if (origin.mode === 2) dVal = u;
          else if (origin.mode === 3) dVal = 1 - u;
          else if (origin.mode === 4) {
            dVal = Math.hypot(u - origin.x, v - origin.y) * 1.3;
          }
          const dist = Math.abs(dVal - front) / Math.max(0.05, waveW * 0.5);
          const energy = Math.exp(-dist * dist * 2.2) * activeEnv;
          if (energy < 0.14) continue;
          const bayer = (((r & 1) * 2 + (c & 1)) + 0.5) / 4;
          const rad = clamp((energy - bayer * 0.35) * Math.min(stepX, stepY) * 0.46, 0, stepX * 0.44);
          if (rad <= 0.4) continue;
          const colorIdx = Math.abs(Math.floor((u * 3 + (1 - v) * 2) * 5)) % 5;
          ctx.fillStyle = hexToRgba(pal[colorIdx], clamp(energy * 0.92, 0, 0.95));
          ctx.beginPath();
          ctx.arc(px, py, rad, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Border-hugging chromatic rim sparkle stroke
    if (rimShimmer > 0.01) {
      const rimAlpha = clamp(prog / 0.15, 0, 1) * clamp((1 - prog) / 0.22, 0, 1) * clamp(rimShimmer, 0, 1.5);
      if (rimAlpha > 0.01) {
        const rimGrad = ctx.createLinearGradient(0, h, w, 0);
        for (let i = 0; i < pal.length; i++) {
          rimGrad.addColorStop(i / (pal.length - 1), hexToRgba(pal[i], 0.65 * rimAlpha));
        }
        traceRoundedRect(ctx, 2, 2, Math.max(1, w - 4), Math.max(1, h - 4), Math.max(0, cr - 2));
        ctx.strokeStyle = rimGrad;
        ctx.lineWidth = Math.max(2, 6 * scaleRatio);
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  override dispose(): void {
    this.disposed = true;
    for (const state of [this.beforeState, this.afterState]) {
      for (const asset of state.cache.values()) {
        closeBitmapSafe(asset);
      }
      state.cache.clear();
      state.inFlight.clear();
      state.lastReady = null;
    }
  }
}

/**
 * Packs `DitherWaveCard` uniforms into a 208-byte (`52`-float) 16-byte-aligned `Float32Array`
 * matching `DITHER_WAVE_CARD_WGSL`'s `DitherWaveUniforms` struct.
 */
export function packDitherWaveUniforms(params: PackDitherWaveUniformsParams): Float32Array {
  const { node, currMVP, time } = params;
  const useLive = params.useLive === true;
  const evalNum = (p: Prop<number>) => (useLive ? p.value : p.at(time));

  const w = Math.max(2, params.width ?? evalNum(node.width));
  const h = Math.max(2, params.height ?? evalNum(node.height));
  const halfW = w * 0.5;
  const halfH = h * 0.5;
  const cornerRadius = clamp(node.cornerRadius, 0, Math.min(halfW, halfH));
  const opacity = clamp(params.opacity ?? evalNum(node.opacity), 0, 1);

  const rawProg = evalNum(node.progress);
  const progress = Number.isFinite(rawProg) ? Math.max(0, rawProg) : 0;
  const waveWidth = clamp(evalNum(node.waveWidth), 0.08, 1.2);
  const dotSize = Math.max(1.5, evalNum(node.dotSize));
  const chromatic = Math.max(0, evalNum(node.chromatic));
  const rimShimmer = Math.max(0, evalNum(node.rimShimmer));

  const origin = resolveDitherWaveOrigin(node.origin);
  const emissiveGain = Math.max(
    0.1,
    params.emissiveGain ??
      1 + Math.max(0, evalNum(node.emissive)) + Math.max(0, evalNum(node.bloomBoost)) * 0.85
  );
  const palHex = resolveDitherWavePalette(node.palette);

  const out = new Float32Array(DITHER_WAVE_UNIFORM_FLOATS);
  out.set(currMVP, 0);

  // p0: (halfW, halfH, cornerRadius, opacity)
  out[16] = halfW;
  out[17] = halfH;
  out[18] = cornerRadius;
  out[19] = opacity;

  // p1: (progress, waveWidth, dotSize, chromatic)
  out[20] = progress;
  out[21] = waveWidth;
  out[22] = dotSize;
  out[23] = chromatic;

  // p2: (rimShimmer, originX, originY, originMode)
  out[24] = rimShimmer;
  out[25] = origin.x;
  out[26] = origin.y;
  out[27] = origin.mode;

  // p3: (time, emissiveGain, frameIndex, cardAspect)
  out[28] = Number.isFinite(time) ? time : 0;
  out[29] = emissiveGain;
  out[30] = params.frameIndex ?? 0;
  out[31] = w / Math.max(1, h);

  // pal0..pal4 in Linear RGB
  for (let i = 0; i < 5; i++) {
    const [r, g, b] = parseHexRgb01(palHex[i]);
    const off = 32 + i * 4;
    out[off] = srgbChannelToLinear(r);
    out[off + 1] = srgbChannelToLinear(g);
    out[off + 2] = srgbChannelToLinear(b);
    out[off + 3] = 0;
  }

  return out;
}
