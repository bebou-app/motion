import { clamp } from '../math.js';
import {
  createAllAction,
  createChainAction,
  createWaitAction,
  Prop,
  spring,
  type Action,
  type EaseSpec,
  type TweenOptions,
} from '../reactive.js';
import { Group3D, mat4Invert, Node3D, type Mat4, type Node3DOptions } from '../stage.js';
import { parseHexRgb01, srgbChannelToLinear } from '../webgpu.js';
import {
  DISPLAY_FONT_STACK,
  drawTrackedText,
  fnv1a32,
  measureTrackedTextWidth,
  MONO_FONT_STACK,
  safeMeasureWidth,
  TEXT_FONT_STACK,
  traceRoundedRect,
} from './utils.js';

export type LegacyLiquidGlassMaterial =
  | 'liquidGlass'
  | 'frostedCrystal'
  | 'obsidianGlass'
  | 'titaniumGlass';

export type CuratedLiquidGlassMaterial =
  | 'clear'
  | 'frosted'
  | 'liquid'
  | 'satin'
  | 'smoked'
  | 'amber'
  | 'pearl'
  | 'obsidian'
  | 'chrome'
  | 'aluminium';

export type LiquidGlassMaterial = LegacyLiquidGlassMaterial | CuratedLiquidGlassMaterial;

export type LiquidGlassLayout = 'die' | 'card' | 'specimen' | 'none';

export type LiquidGlassOpticsMode = 'fast' | 'raytrace' | 'pathtrace';

export const LIQUID_GLASS_OPTICS_MODE_INDEX: Record<LiquidGlassOpticsMode, number> = {
  fast: 0,
  raytrace: 1,
  pathtrace: 2,
};

export const LIQUID_GLASS_MATERIAL_INDEX: Record<LiquidGlassMaterial, number> = {
  liquidGlass: 0,
  frostedCrystal: 1,
  obsidianGlass: 2,
  titaniumGlass: 3,
  clear: 4,
  frosted: 5,
  liquid: 6,
  satin: 7,
  smoked: 8,
  amber: 9,
  pearl: 10,
  obsidian: 11,
  chrome: 12,
  aluminium: 13,
};

const MATERIAL_BY_INDEX: readonly LiquidGlassMaterial[] = [
  'liquidGlass',
  'frostedCrystal',
  'obsidianGlass',
  'titaniumGlass',
  'clear',
  'frosted',
  'liquid',
  'satin',
  'smoked',
  'amber',
  'pearl',
  'obsidian',
  'chrome',
  'aluminium',
];

export interface LiquidGlassMaterialDefaults {
  frost: number;
  tint: string;
  tintStrength: number;
  saturation: number;
  ior: number;
  dispersion: number;
  refractionStrength: number;
  cushion: number;
  theme: 'dark' | 'light';
}

export interface LiquidGlassMaterialPreset extends LiquidGlassMaterialDefaults {
  id: CuratedLiquidGlassMaterial;
  index: number;
  indexLabel: string;
  name: string;
  category: 'glass' | 'metal';
  specSummary: string;
  cssSnippet: string;
}

export const LIQUID_GLASS_MATERIAL_PRESETS: readonly LiquidGlassMaterialPreset[] = [
  {
    id: 'clear',
    index: 4,
    indexLabel: '01',
    name: 'Clear',
    category: 'glass',
    specSummary: 'Ultra-transparent water-clear glass',
    cssSnippet: 'backdrop-filter: blur(2px); background: rgba(255, 255, 255, 0.04);',
    frost: 0.05,
    tint: '#FFFFFF',
    tintStrength: 0.04,
    saturation: 1.0,
    ior: 1.46,
    dispersion: 0.14,
    refractionStrength: 0.65,
    cushion: 0.52,
    theme: 'dark',
  },
  {
    id: 'frosted',
    index: 5,
    indexLabel: '02',
    name: 'Frosted',
    category: 'glass',
    specSummary: 'Milky frosted acrylic',
    cssSnippet: 'backdrop-filter: blur(24px) saturate(140%); background: rgba(255, 255, 255, 0.35);',
    frost: 0.62,
    tint: '#FFFFFF',
    tintStrength: 0.35,
    saturation: 1.4,
    ior: 1.48,
    dispersion: 0.12,
    refractionStrength: 0.55,
    cushion: 0.34,
    theme: 'dark',
  },
  {
    id: 'liquid',
    index: 6,
    indexLabel: '03',
    name: 'Liquid',
    category: 'glass',
    specSummary: 'Borderless glossy saturated lens',
    cssSnippet: 'backdrop-filter: blur(4px) saturate(180%); background: rgba(255, 255, 255, 0.06);',
    frost: 0.09,
    tint: '#FFFFFF',
    tintStrength: 0.06,
    saturation: 1.8,
    ior: 1.58,
    dispersion: 0.42,
    refractionStrength: 1.25,
    cushion: 0.78,
    theme: 'dark',
  },
  {
    id: 'satin',
    index: 7,
    indexLabel: '04',
    name: 'Satin',
    category: 'glass',
    specSummary: 'Heavy silky warm cream diffusion',
    cssSnippet: 'backdrop-filter: blur(40px); background: rgba(250, 249, 246, 0.55);',
    frost: 0.96,
    tint: '#FAF9F6',
    tintStrength: 0.55,
    saturation: 1.0,
    ior: 1.45,
    dispersion: 0.06,
    refractionStrength: 0.4,
    cushion: 0.34,
    theme: 'dark',
  },
  {
    id: 'smoked',
    index: 8,
    indexLabel: '05',
    name: 'Smoked',
    category: 'glass',
    specSummary: 'Dark architectural tinted glass',
    cssSnippet: 'backdrop-filter: blur(18px) saturate(120%); background: rgba(20, 20, 19, 0.48);',
    frost: 0.42,
    tint: '#141413',
    tintStrength: 0.48,
    saturation: 1.2,
    ior: 1.5,
    dispersion: 0.12,
    refractionStrength: 0.6,
    cushion: 0.34,
    theme: 'light',
  },
  {
    id: 'amber',
    index: 9,
    indexLabel: '06',
    name: 'Amber',
    category: 'glass',
    specSummary: 'Warm honey-amber tinted glass',
    cssSnippet: 'backdrop-filter: blur(20px) saturate(140%); background: rgba(224, 138, 30, 0.24);',
    frost: 0.46,
    tint: '#E08A1E',
    tintStrength: 0.28,
    saturation: 1.4,
    ior: 1.5,
    dispersion: 0.18,
    refractionStrength: 0.68,
    cushion: 0.34,
    theme: 'dark',
  },
  {
    id: 'pearl',
    index: 10,
    indexLabel: '07',
    name: 'Pearl',
    category: 'glass',
    specSummary: 'Iridescent soft-sheen frosted glass',
    cssSnippet:
      'backdrop-filter: blur(28px) saturate(105%); background: linear-gradient(145deg, #FFFFFF, #ECEBF4, #E0F2FE);',
    frost: 0.72,
    tint: '#ECEBF4',
    tintStrength: 0.44,
    saturation: 1.05,
    ior: 1.52,
    dispersion: 0.3,
    refractionStrength: 0.55,
    cushion: 0.34,
    theme: 'dark',
  },
  {
    id: 'obsidian',
    index: 11,
    indexLabel: '08',
    name: 'Obsidian',
    category: 'glass',
    specSummary: 'Steep dark glossy glass',
    cssSnippet: 'backdrop-filter: blur(20px) saturate(105%); background: rgba(10, 10, 10, 0.68);',
    frost: 0.46,
    tint: '#0A0A0A',
    tintStrength: 0.68,
    saturation: 1.05,
    ior: 1.54,
    dispersion: 0.15,
    refractionStrength: 0.65,
    cushion: 0.34,
    theme: 'light',
  },
  {
    id: 'chrome',
    index: 12,
    indexLabel: '09',
    name: 'Chrome',
    category: 'metal',
    specSummary: 'Opaque 5-band cylindrical horizon mirror',
    cssSnippet:
      'background: linear-gradient(180deg, #F7F7F5 0%, #9C9B97 36%, #E0E0EA 50%, #55544F 64%, #B4B3CF 100%);',
    frost: 0.0,
    tint: '#E0E0EA',
    tintStrength: 1.0,
    saturation: 1.0,
    ior: 1.8,
    dispersion: 0.05,
    refractionStrength: 0.0,
    cushion: 0.25,
    theme: 'dark',
  },
  {
    id: 'aluminium',
    index: 13,
    indexLabel: '10',
    name: 'Aluminium',
    category: 'metal',
    specSummary: 'Opaque brushed anodized silver',
    cssSnippet: 'background: linear-gradient(180deg, #D9D8D6 0%, #B7B6B2 52%, #CFCBC4 100%);',
    frost: 0.0,
    tint: '#CFCBC4',
    tintStrength: 1.0,
    saturation: 1.0,
    ior: 1.6,
    dispersion: 0.02,
    refractionStrength: 0.0,
    cushion: 0.25,
    theme: 'dark',
  },
];

const CURATED_PRESET_MAP = new Map<LiquidGlassMaterial, LiquidGlassMaterialPreset>(
  LIQUID_GLASS_MATERIAL_PRESETS.map((p) => [p.id, p])
);

const LEGACY_MATERIAL_DEFAULTS: Record<LegacyLiquidGlassMaterial, LiquidGlassMaterialDefaults> = {
  liquidGlass: {
    frost: 0.22,
    tint: '#EEF6FF',
    tintStrength: 0.22,
    saturation: 1.0,
    ior: 1.52,
    dispersion: 0.45,
    refractionStrength: 1.15,
    cushion: 0.25,
    theme: 'light',
  },
  frostedCrystal: {
    frost: 0.22,
    tint: '#FFFFFF',
    tintStrength: 0.32,
    saturation: 1.0,
    ior: 1.52,
    dispersion: 0.45,
    refractionStrength: 1.15,
    cushion: 0.25,
    theme: 'light',
  },
  obsidianGlass: {
    frost: 0.22,
    tint: '#18181F',
    tintStrength: 0.56,
    saturation: 1.0,
    ior: 1.52,
    dispersion: 0.45,
    refractionStrength: 1.15,
    cushion: 0.25,
    theme: 'light',
  },
  titaniumGlass: {
    frost: 0.22,
    tint: '#E5E7EB',
    tintStrength: 0.46,
    saturation: 1.0,
    ior: 1.52,
    dispersion: 0.45,
    refractionStrength: 1.15,
    cushion: 0.25,
    theme: 'dark',
  },
};

export function getLiquidGlassMaterialDefaults(
  material: LiquidGlassMaterial
): LiquidGlassMaterialDefaults {
  const curated = CURATED_PRESET_MAP.get(material);
  if (curated) return curated;
  return LEGACY_MATERIAL_DEFAULTS[material as LegacyLiquidGlassMaterial] ?? LEGACY_MATERIAL_DEFAULTS.liquidGlass;
}

export function getLiquidGlassMaterialByIndex(index: number): LiquidGlassMaterial {
  const clamped = Math.round(clamp(index, 0, MATERIAL_BY_INDEX.length - 1));
  return MATERIAL_BY_INDEX[clamped] ?? 'liquidGlass';
}

/** 100 floats = 400 bytes (4x mat4x4 + 9x vec4, strictly 16-byte aligned). */
export const LIQUID_GLASS_UNIFORM_FLOATS = 100;
export const LIQUID_GLASS_UNIFORM_BYTES = LIQUID_GLASS_UNIFORM_FLOATS * 4;

export interface LiquidGlassFaceContent {
  kicker?: string;
  title?: string;
  subtitle?: string;
  pills?: string[];
  accent?: string;
  layout?: LiquidGlassLayout;
  indexLabel?: string;
  theme?: 'dark' | 'light';
}

export interface LiquidGlassFlipTarget extends LiquidGlassFaceContent {
  material?: LiquidGlassMaterial;
  width?: number;
  height?: number;
  depth?: number;
  rotY?: number;
  rotX?: number;
  x?: number;
  y?: number;
  z?: number;
  /** Number of full 360-degree spin turns around Y during the physical flip (default `1`) */
  turns?: number;
}

export interface LiquidGlass3DOptions extends Node3DOptions {
  /** Optical slab material preset (default `'liquidGlass'`). */
  material?: LiquidGlassMaterial;
  /** Physical 3D slab thickness in world units (default `88`). */
  depth?: number;
  /** Outer rounded-square corner radius in world units (default `92`). */
  cornerRadius?: number;
  /** 3D chamfer/edge fillet radius in world units (default `24`). */
  bevel?: number;
  /** Index of refraction `1.05..2.2` (defaults to material preset). */
  ior?: number;
  /** RGB chromatic dispersion `0..1` (defaults to material preset). */
  dispersion?: number;
  /** Frosted center blur `0..1` (defaults to material preset). */
  frost?: number;
  /** Background Snell bend multiplier `0..2` (defaults to material preset). */
  refractionStrength?: number;
  /** Backdrop saturation multiplier `0.2..2.5` applied before tint blending (defaults to material preset). */
  saturation?: number;
  /** Body tint/veil opacity strength `0..1` (defaults to material preset). */
  tintStrength?: number;
  /** Subtle optical glass body tint hex (defaults to material preset). */
  tint?: string;
  /** Accent color hex for die core, etched kicker, and edge bounce (default `'#F97316'`). */
  accent?: string;
  /** Etched front-face layout (`'die'`, `'card'`, `'specimen'`, or `'none'`). */
  layout?: LiquidGlassLayout;
  /** Optional bottom-right monospace index label for `'specimen'` layout (e.g. `'01'`). */
  indexLabel?: string;
  /** Optional uppercase tracked kicker text above title. */
  kicker?: string;
  /** Optional hero title etched on the front face. */
  title?: string;
  /** Optional subtitle etched below title. */
  subtitle?: string;
  /** Optional pills rendered along the bottom edge in card layout. */
  pills?: string[];
  /** Optional alternate etched face revealed seamlessly via `flipTo()`. */
  backFace?: LiquidGlassFaceContent;
  /** Etched ink theme on front face (`'light'` = bright white ink, `'dark'` = deep dark ink). */
  theme?: 'dark' | 'light';
  /** Optical solver mode: `'fast'` (2D normal offset), `'raytrace'` (2-surface + TIR 3D Snell + 5-band Cauchy dispersion), or `'pathtrace'` (stochastic GGX microfacet path tracing). Defaults to `'raytrace'` for curated materials and `'fast'` for legacy presets. */
  opticsMode?: LiquidGlassOpticsMode;
  /** Stochastic GGX microfacet samples per pixel in `'pathtrace'` mode (`1..12`, default `6` in `'pathtrace'`, `1` otherwise). */
  pathSamples?: number;
  /** Maximum internal Total Internal Reflection bounces through the 3D slab volume (`1..4`, default `3` in `'pathtrace'`, `2` otherwise). */
  rayBounces?: number;
  /** Virtual backdrop plane distance behind the slab in world units (`20..1200`, default `240`), controlling convex lens magnification and bevel wrap. */
  refractDistance?: number;
  /** Convex Liquid Glass lens dome curvature `0..1` (defaults to `0.78` for `'liquid'`, `0.52` for `'clear'`, `0.34` for other curated glass, `0.25` for metals/legacy). */
  cushion?: number;
}

export interface LiquidGlassRevealOptions {
  duration?: number;
  fromZ?: number;
  fromRotY?: number;
  fromRotX?: number;
  fromScale?: number;
  ease?: EaseSpec;
  delay?: number;
}

export interface PackLiquidGlassUniformsParams {
  node: LiquidGlass3D;
  invVP: Mat4;
  /** Forward View-Projection matrix used to reproject 3D refracted exit rays onto `refractTex` (falls back to `mat4Invert(invVP)` if omitted). */
  VP?: Mat4;
  invModel: Mat4;
  model: Mat4;
  cameraPos: readonly [number, number, number];
  time: number;
  width?: number;
  height?: number;
  opacity?: number;
  emissiveGain?: number;
  frameIndex?: number;
  viewportAspect?: number;
  useLive?: boolean;
  /** Enable mobile GPU fast-path (fewer raymarch steps, 3-band dispersion, 8-tap frost). */
  mobileQuality?: boolean;
}

function defaultTintForMaterial(material: LiquidGlassMaterial): string {
  return getLiquidGlassMaterialDefaults(material).tint;
}

function defaultThemeForMaterial(material: LiquidGlassMaterial): 'dark' | 'light' {
  return getLiquidGlassMaterialDefaults(material).theme;
}

function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHexRgb01(hex);
  return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${clamp(alpha, 0, 1).toFixed(3)})`;
}

/**
 * Analytical WebGPU raymarched 3D Liquid Glass, Frosted Crystal, & Machined Metal Slab shader.
 *
 * Strictly uses `textureSampleLevel(..., 0.0)` everywhere (zero implicit derivatives)
 * and monotonic `smoothstep(low, high, x)` ranges for cross-platform WGSL spec compliance.
 */
export const LIQUID_GLASS_3D_WGSL = /* wgsl */ `
struct LiquidGlassUniforms {
  invVP: mat4x4<f32>,
  invModel: mat4x4<f32>,
  model: mat4x4<f32>,
  // (camX, camY, camZ, timeSec)
  camPosTime: vec4<f32>,
  // (halfW, halfH, halfD, cornerRadius)
  boxDims: vec4<f32>,
  // (bevel, ior, dispersion, frost)
  optics0: vec4<f32>,
  // (refractionStrength, opacity, emissiveGain, materialIndex)
  optics1: vec4<f32>,
  // (tintLinR, tintLinG, tintLinB, frameIndex)
  tintRgba: vec4<f32>,
  // (accentLinR, accentLinG, accentLinB, viewportAspect)
  accentRgba: vec4<f32>,
  // (saturation, tintStrength, specimenMode, cushion)
  optics2: vec4<f32>,
  // (opticsModeIdx, pathSamples, rayBounces, refractDistance)
  optics3: vec4<f32>,
  VP: mat4x4<f32>,
  // (mobileTier, 0, 0, 0)
  quality: vec4<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var refractTex: texture_2d<f32>;
@group(0) @binding(2) var labelTex: texture_2d<f32>;
@group(0) @binding(3) var<uniform> u: LiquidGlassUniforms;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_glass(@builtin(vertex_index) vid: u32) -> VsOut {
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

fn safeNormalize(v: vec3<f32>) -> vec3<f32> {
  return v / max(length(v), 1e-6);
}

fn ignGlass(px: vec2<f32>, frame: f32) -> f32 {
  let p = px + vec2<f32>(frame * 5.588238, frame * 2.138923);
  return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
}

fn hash11(x: f32) -> f32 {
  return fract(sin(x * 127.1 + 311.7) * 43758.5453123);
}

fn brushNoise1D(x: f32) -> f32 {
  let i = floor(x);
  let f = fract(x);
  let uSmooth = f * f * (3.0 - 2.0 * f);
  return mix(hash11(i), hash11(i + 1.0), uSmooth);
}

fn applySaturation(col: vec3<f32>, sat: f32) -> vec3<f32> {
  let luma = dot(col, vec3<f32>(0.2126, 0.7152, 0.0722));
  let boosted = max(mix(vec3<f32>(luma), col, sat), vec3<f32>(0.0));
  // Preserve chroma cleanly without blowing primary channels >1.0 into tone-mapped pastel shifts
  let peak = max(max(boosted.r, boosted.g), boosted.b);
  let origPeak = max(max(col.r, col.g), col.b);
  let cap = max(origPeak, 0.96);
  return select(boosted, boosted * (cap / max(peak, 1e-4)), peak > cap);
}

fn chromeHorizonEnv(h: f32) -> vec3<f32> {
  // 5-band architectural cylindrical chrome horizon in linear RGB:
  // #F7F7F5 (0%) -> #9C9B97 (36%) -> #E0E0EA (50%) -> #55544F (64%) -> #B4B3CF (100%)
  let c0 = vec3<f32>(0.930, 0.930, 0.913);
  let c1 = vec3<f32>(0.332, 0.328, 0.309);
  let c2 = vec3<f32>(0.745, 0.745, 0.823);
  let c3 = vec3<f32>(0.091, 0.089, 0.078);
  let c4 = vec3<f32>(0.456, 0.451, 0.624);
  if (h < 0.36) {
    return mix(c0, c1, smoothstep(0.0, 0.36, h));
  } else if (h < 0.50) {
    return mix(c1, c2, smoothstep(0.36, 0.50, h));
  } else if (h < 0.64) {
    return mix(c2, c3, smoothstep(0.50, 0.64, h));
  }
  return mix(c3, c4, smoothstep(0.64, 1.0, h));
}

fn slabDomeHeight(halfW: f32, halfH: f32, halfD: f32, cushion: f32) -> f32 {
  let c = clamp(cushion, 0.0, 1.0);
  let baseDome = min(4.2, halfD * 0.14);
  let maxDome = min(halfD * 0.48, min(halfW, halfH) * 0.11);
  return select(
    mix(baseDome, maxDome, clamp((c - 0.25) / 0.75, 0.0, 1.0)),
    baseDome * (c / 0.25),
    c < 0.25
  );
}

/**
 * Exact C1-continuous 3D sculpted rounded hardware slab SDF with 3D Euclidean fillet
 * and convex Liquid Glass cushion dome across front/back faces.
 */
fn sdLiquidSlab(
  p: vec3<f32>,
  halfW: f32,
  halfH: f32,
  halfD: f32,
  cornerR: f32,
  bevel: f32,
  cushion: f32
) -> f32 {
  let bev = clamp(bevel, 1.0, min(min(halfW, halfH) * 0.45, halfD * 0.92));
  let rInner = clamp(cornerR - bev, 1.0, max(1.0, min(halfW, halfH) - bev - 1.0));
  let innerXY = max(vec2<f32>(halfW - bev, halfH - bev) - vec2<f32>(rInner), vec2<f32>(1.0));
  let q2 = abs(p.xy) - innerXY;
  let d2 = length(max(q2, vec2<f32>(0.0))) + min(max(q2.x, q2.y), 0.0) - rInner;

  let uNorm = p.xy / max(vec2<f32>(halfW, halfH), vec2<f32>(1.0));
  let rSq = clamp(dot(uNorm, uNorm), 0.0, 1.5);
  let dome = (1.0 - smoothstep(0.0, 1.15, rSq)) * slabDomeHeight(halfW, halfH, halfD, cushion);

  let dz = abs(p.z) - max(1.0, halfD - bev + dome);
  let w2 = vec2<f32>(d2, dz);
  return length(max(w2, vec2<f32>(0.0))) + min(max(w2.x, w2.y), 0.0) - bev;
}

fn calcSlabNormal(
  p: vec3<f32>,
  halfW: f32,
  halfH: f32,
  halfD: f32,
  cornerR: f32,
  bevel: f32,
  cushion: f32
) -> vec3<f32> {
  let e = 0.6;
  let k0 = vec3<f32>( 1.0, -1.0, -1.0);
  let k1 = vec3<f32>(-1.0, -1.0,  1.0);
  let k2 = vec3<f32>(-1.0,  1.0, -1.0);
  let k3 = vec3<f32>( 1.0,  1.0,  1.0);
  let g =
    k0 * sdLiquidSlab(p + k0 * e, halfW, halfH, halfD, cornerR, bevel, cushion) +
    k1 * sdLiquidSlab(p + k1 * e, halfW, halfH, halfD, cornerR, bevel, cushion) +
    k2 * sdLiquidSlab(p + k2 * e, halfW, halfH, halfD, cornerR, bevel, cushion) +
    k3 * sdLiquidSlab(p + k3 * e, halfW, halfH, halfD, cornerR, bevel, cushion);
  return g / max(length(g), 1e-6);
}

fn studioEnvReflection(R: vec3<f32>, accent: vec3<f32>) -> vec3<f32> {
  // Overhead architectural studio softbox
  let topStrip = smoothstep(0.32, 0.86, R.y) * (1.0 - smoothstep(0.45, 0.95, abs(R.x)));
  // Crisp side rim softboxes
  let sideStrip = smoothstep(0.48, 0.92, abs(R.x)) * (1.0 - smoothstep(0.55, 0.95, abs(R.y)));
  // Warm lower floor/accent bounce
  let floorBounce = smoothstep(-0.85, -0.25, R.y) * (1.0 - smoothstep(0.0, 0.35, R.y));
  let skyGrad = mix(vec3<f32>(0.06, 0.07, 0.10), vec3<f32>(0.24, 0.28, 0.35), clamp(R.y * 0.5 + 0.5, 0.0, 1.0));
  return skyGrad
    + vec3<f32>(1.15, 1.12, 1.08) * topStrip * 0.72
    + vec3<f32>(0.78, 0.92, 1.14) * sideStrip * 0.52
    + mix(vec3<f32>(0.22, 0.24, 0.28), accent, 0.42) * floorBounce * 0.28;
}

/**
 * Analytical architectural studio environment reflection for physical 3D glass grazing/TIR rays.
 * Adapts smoothly to both light (#FAF9F6) and dark (#09090B) studio backdrops with crisp softbox glints.
 */
fn studioGlassEnv(R: vec3<f32>, ambientRef: vec3<f32>, accent: vec3<f32>) -> vec3<f32> {
  let ambLuma = dot(ambientRef, vec3<f32>(0.2126, 0.7152, 0.0722));
  let lightStudio = smoothstep(0.18, 0.62, ambLuma);
  let topSoftbox = smoothstep(0.36, 0.88, R.y) * (1.0 - smoothstep(0.42, 0.94, abs(R.x)));
  let sideStrip = smoothstep(0.52, 0.92, abs(R.x)) * (1.0 - smoothstep(0.48, 0.92, abs(R.y)));
  let horizonDark = (1.0 - smoothstep(0.0, 0.26, abs(R.y + 0.06))) * 0.38;
  let yT = clamp(R.y * 0.5 + 0.5, 0.0, 1.0);
  let darkBase = mix(vec3<f32>(0.045, 0.052, 0.072), vec3<f32>(0.22, 0.25, 0.31), yT);
  let lightBase = mix(vec3<f32>(0.36, 0.37, 0.40), vec3<f32>(0.88, 0.89, 0.91), yT);
  let baseGrad = mix(darkBase, lightBase, lightStudio) * (1.0 - horizonDark);
  let ambMix = mix(baseGrad, ambientRef * (0.72 + 0.28 * yT), 0.34);
  let softboxGain = mix(0.80, 0.46, lightStudio);
  let rimGain = mix(0.50, 0.32, lightStudio);
  let floorBounce = smoothstep(-0.85, -0.20, R.y) * (1.0 - smoothstep(0.0, 0.35, R.y));
  return ambMix
    + vec3<f32>(1.08, 1.06, 1.04) * topSoftbox * softboxGain
    + vec3<f32>(0.88, 0.94, 1.04) * sideStrip * rimGain
    + mix(vec3<f32>(0.16, 0.17, 0.20), accent, 0.22) * floorBounce * 0.14;
}

fn buildOrthonormalBasis(N: vec3<f32>) -> mat3x3<f32> {
  let up = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(N.y) < 0.99);
  let T = safeNormalize(cross(up, N));
  let B = cross(N, T);
  return mat3x3<f32>(T, B, N);
}

/** Importance-sampled Trowbridge-Reitz GGX microfacet normal in tangent space. */
fn sampleGGXNormal(N: vec3<f32>, rough: f32, u1: f32, u2: f32) -> vec3<f32> {
  let a = clamp(rough * rough, 0.0004, 0.45);
  let a2 = a * a;
  let phi = 6.2831853 * u1;
  let cosTheta = sqrt(clamp((1.0 - u2) / max(1.0 + (a2 - 1.0) * u2, 1e-5), 0.0, 1.0));
  let sinTheta = sqrt(max(1.0 - cosTheta * cosTheta, 0.0));
  let hLocal = vec3<f32>(cos(phi) * sinTheta, sin(phi) * sinTheta, cosTheta);
  let basis = buildOrthonormalBasis(N);
  return safeNormalize(basis * hLocal);
}

struct SlabExit {
  pExit: vec3<f32>,
  nExit: vec3<f32>,
  dist: f32,
  hit: bool,
};

/**
 * Marches inside the beveled 3D slab SDF (sdLiquidSlab <= 0) up to 24 steps
 * with 3-step binary refinement to find the exact 3D back/side exit point & outward normal.
 */
fn traceInsideSlab(
  pStart: vec3<f32>,
  dir: vec3<f32>,
  halfW: f32,
  halfH: f32,
  halfD: f32,
  cornerR: f32,
  bevel: f32,
  cushion: f32,
  maxSteps: i32
) -> SlabExit {
  let maxTravel = length(vec3<f32>(halfW, halfH, halfD)) * 2.5 + 40.0;
  let d0 = sdLiquidSlab(pStart, halfW, halfH, halfD, cornerR, bevel, cushion);
  if (d0 >= 0.0) {
    let n0 = calcSlabNormal(pStart, halfW, halfH, halfD, cornerR, bevel, cushion);
    return SlabExit(pStart, n0, 0.5, false);
  }
  var tPrev = 0.0;
  var t = max(-d0 * 0.88, 0.45);
  var exited = false;
  for (var i: i32 = 0; i < 24; i = i + 1) {
    if (i >= maxSteps) {
      break;
    }
    let p = pStart + dir * t;
    let d = sdLiquidSlab(p, halfW, halfH, halfD, cornerR, bevel, cushion);
    if (d >= 0.0) {
      exited = true;
      break;
    }
    tPrev = t;
    t = t + max(-d * 0.88, 0.45);
    if (t > maxTravel) {
      break;
    }
  }
  if (exited) {
    var lo = tPrev;
    var hi = t;
    for (var j: i32 = 0; j < 3; j = j + 1) {
      let mid = 0.5 * (lo + hi);
      let dm = sdLiquidSlab(pStart + dir * mid, halfW, halfH, halfD, cornerR, bevel, cushion);
      if (dm < 0.0) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    let tFinal = 0.5 * (lo + hi);
    let pExit = pStart + dir * tFinal;
    let nExit = calcSlabNormal(pExit, halfW, halfH, halfD, cornerR, bevel, cushion);
    return SlabExit(pExit, nExit, max(tFinal, 0.5), true);
  }
  let tClamped = min(t, maxTravel);
  let pFallback = pStart + dir * tClamped;
  let nFallback = calcSlabNormal(pFallback, halfW, halfH, halfD, cornerR, bevel, cushion);
  return SlabExit(pFallback, nFallback, max(tClamped, 0.5), true);
}

struct RayTraceResult {
  projUv: vec2<f32>,
  bgVisibility: f32,
  envCol: vec3<f32>,
  pathLen: f32,
  tirEnergy: f32,
  exitFresnel: f32,
};

/**
 * Full 2-surface + multi-bounce Total Internal Reflection (TIR) 3D Snell tracer
 * through the sculpted slab volume, reprojecting escaped rays onto refractTex via u.VP.
 */
fn traceSlabRay(
  pFront: vec3<f32>,
  rdLocal: vec3<f32>,
  nFront: vec3<f32>,
  iorLambda: f32,
  halfW: f32,
  halfH: f32,
  halfD: f32,
  cornerR: f32,
  bevel: f32,
  cushion: f32,
  maxBounces: i32,
  hitDist: f32,
  camForward: vec3<f32>,
  bgCenterCol: vec3<f32>,
  accentCol: vec3<f32>,
  maxInsideSteps: i32
) -> RayTraceResult {
  let etaIn = 1.0 / max(iorLambda, 1.02);
  let rdInRaw = refract(rdLocal, nFront, etaIn);
  let rdInLen = length(rdInRaw);
  if (rdInLen < 1e-4) {
    let reflWorld = safeNormalize((u.model * vec4<f32>(reflect(rdLocal, nFront), 0.0)).xyz);
    let envCol = studioGlassEnv(reflWorld, bgCenterCol, accentCol);
    return RayTraceResult(vec2<f32>(0.5, 0.5), 0.0, envCol, halfD * 2.0, 0.45, 1.0);
  }

  var dirIn = rdInRaw / rdInLen;
  let dFront = max(sdLiquidSlab(pFront, halfW, halfH, halfD, cornerR, bevel, cushion), 0.0);
  let epsEnter = max(0.75, min(bevel * 0.09, halfD * 0.06));
  var pCur = pFront - nFront * (dFront + 0.65) + dirIn * epsEnter;

  var totalPath = epsEnter;
  var tirEnergy = 0.0;
  var exitFresnel = 0.0;
  var escaped = false;
  var pExitFinal = pCur;
  var rdExitFinal = dirIn;

  for (var b: i32 = 0; b < 4; b = b + 1) {
    if (b >= maxBounces) {
      break;
    }
    let seg = traceInsideSlab(pCur, dirIn, halfW, halfH, halfD, cornerR, bevel, cushion, maxInsideSteps);
    totalPath = totalPath + seg.dist;
    if (!seg.hit && b == 0) {
      // Grazing silhouette anti-alias pixel outside solid volume: blend cleanly into studio rim
      let reflWorld = safeNormalize((u.model * vec4<f32>(reflect(rdLocal, nFront), 0.0)).xyz);
      let envCol = studioGlassEnv(reflWorld, bgCenterCol, accentCol);
      return RayTraceResult(vec2<f32>(0.5, 0.5), 0.0, envCol, max(totalPath, halfD), 0.22, 0.72);
    }

    let nInward = select(-seg.nExit, seg.nExit, dot(dirIn, seg.nExit) < 0.0);
    let cosIn = clamp(dot(-dirIn, nInward), 0.0, 1.0);
    let r0 = (iorLambda - 1.0) / (iorLambda + 1.0);
    let f0 = r0 * r0;
    let fExit = f0 + (1.0 - f0) * pow(max(1.0 - cosIn, 0.0), 5.0);

    let rdOut = refract(dirIn, nInward, iorLambda);
    let rdOutLen = length(rdOut);
    if (rdOutLen < 1e-4) {
      // Total Internal Reflection inside beveled slab: reflect internally & accumulate caustic glow
      dirIn = safeNormalize(reflect(dirIn, nInward));
      tirEnergy = tirEnergy + 0.34 * pow(0.72, f32(b));
      exitFresnel = max(exitFresnel, 0.88);
      pCur = seg.pExit + dirIn * 0.85 + nInward * 0.45;
      pExitFinal = seg.pExit;
      rdExitFinal = dirIn;
    } else {
      escaped = true;
      exitFresnel = fExit;
      pExitFinal = seg.pExit;
      rdExitFinal = rdOut / rdOutLen;
      break;
    }
  }

  let pExitWorld = (u.model * vec4<f32>(pExitFinal, 1.0)).xyz;
  let rdExitWorld = safeNormalize((u.model * vec4<f32>(rdExitFinal, 0.0)).xyz);
  let envCol = studioGlassEnv(rdExitWorld, bgCenterCol, accentCol);

  if (!escaped) {
    return RayTraceResult(vec2<f32>(0.5, 0.5), 0.0, envCol * 1.12, totalPath, min(tirEnergy + 0.32, 1.35), 1.0);
  }

  let pBgWorld = pExitWorld + rdExitWorld * hitDist;
  let clip = u.VP * vec4<f32>(pBgWorld, 1.0);
  let fwdDot = dot(rdExitWorld, camForward);
  let validW = clip.w > 1.0;
  let ndcP = clip.xy / max(abs(clip.w), 1e-4);
  let projUv = vec2<f32>(ndcP.x * 0.5 + 0.5, 0.5 - ndcP.y * 0.5);

  let fwdMask = smoothstep(0.08, 0.34, fwdDot) * select(0.0, 1.0, validW);
  let edgeDist = min(min(projUv.x, 1.0 - projUv.x), min(projUv.y, 1.0 - projUv.y));
  let boundsMask = smoothstep(-0.08, 0.05, edgeDist);
  let bgVis = clamp(fwdMask * boundsMask, 0.0, 1.0);

  return RayTraceResult(projUv, bgVis, envCol, totalPath, tirEnergy, exitFresnel);
}

@fragment
fn fs_glass(inp: VsOut) -> @location(0) vec4<f32> {
  let halfW = max(2.0, u.boxDims.x);
  let halfH = max(2.0, u.boxDims.y);
  let halfD = max(2.0, u.boxDims.z);
  let cornerR = u.boxDims.w;
  let bevel = u.optics0.x;
  let ior = u.optics0.y;
  let dispersion = u.optics0.z;
  let frost = u.optics0.w;
  let refrStrength = u.optics1.x;
  let nodeOpacity = u.optics1.y;
  let emissiveGain = u.optics1.z;
  let matIdx = u.optics1.w;
  let tintCol = u.tintRgba.rgb;
  let frameIndex = u.tintRgba.w;
  let accentCol = u.accentRgba.rgb;
  let aspect = max(u.accentRgba.w, 0.5);
  let saturation = u.optics2.x;
  let tintStrength = u.optics2.y;
  let specimenMode = u.optics2.z;
  let cushion = clamp(u.optics2.w, 0.0, 1.0);
  let opticsModeIdx = u.optics3.x;
  let pathSamplesF = u.optics3.y;
  let rayBouncesF = u.optics3.z;
  let refractDistance = clamp(u.optics3.w, 20.0, 1200.0);
  let isMobile = u.quality.x >= 0.5;
  let maxPrimarySteps = select(40, 24, isMobile);
  let maxInsideSteps = select(24, 14, isMobile);

  if (nodeOpacity <= 1e-4) {
    discard;
  }

  // Unproject screen pixel into world-space camera ray
  let ndc = vec2<f32>(inp.uv.x * 2.0 - 1.0, 1.0 - inp.uv.y * 2.0);
  let nearW = u.invVP * vec4<f32>(ndc, 0.0, 1.0);
  let farW = u.invVP * vec4<f32>(ndc, 1.0, 1.0);
  let nearSign = select(1.0, -1.0, nearW.w < 0.0);
  let farSign = select(1.0, -1.0, farW.w < 0.0);
  let pNear = nearW.xyz / (max(abs(nearW.w), 1e-6) * nearSign);
  let pFar = farW.xyz / (max(abs(farW.w), 1e-6) * farSign);
  let roWorld = pNear;
  let rayDelta = pFar - pNear;
  let rdWorld = rayDelta / max(length(rayDelta), 1e-6);

  // Transform world ray into slab-local 3D coordinates
  let ro = (u.invModel * vec4<f32>(roWorld, 1.0)).xyz;
  let rdRaw = (u.invModel * vec4<f32>(rdWorld, 0.0)).xyz;
  let rd = rdRaw / max(length(rdRaw), 1e-6);

  // Fast exact ray-AABB rejection against padded slab bounds (including convex cushion dome)
  let domeMaxPad = slabDomeHeight(halfW, halfH, halfD, cushion) + 10.0;
  let aabbHalf = vec3<f32>(halfW + 6.0, halfH + 6.0, halfD + domeMaxPad);
  let rdSafe = vec3<f32>(
    select(rd.x, 1e-6, abs(rd.x) < 1e-6),
    select(rd.y, 1e-6, abs(rd.y) < 1e-6),
    select(rd.z, 1e-6, abs(rd.z) < 1e-6)
  );
  let invRd = vec3<f32>(1.0) / rdSafe;
  let t0 = (-aabbHalf - ro) * invRd;
  let t1 = ( aabbHalf - ro) * invRd;
  let tMinV = min(t0, t1);
  let tMaxV = max(t0, t1);
  let tEnter = max(max(tMinV.x, tMinV.y), tMinV.z);
  let tExit = min(min(tMaxV.x, tMaxV.y), tMaxV.z);

  if (tExit < 0.0 || tEnter > tExit) {
    discard;
  }

  // Analytical sphere trace (max 40 steps, hit threshold 0.15 world units)
  var t = max(0.0, tEnter);
  var hit = false;
  var minDist = 1e6;
  var tClosest = t;

  for (var i: i32 = 0; i < 40; i = i + 1) {
    if (i >= maxPrimarySteps || t > tExit) {
      break;
    }
    let p = ro + rd * t;
    let d = sdLiquidSlab(p, halfW, halfH, halfD, cornerR, bevel, cushion);
    if (d < minDist) {
      minDist = d;
      tClosest = t;
    }
    if (d < 0.15) {
      hit = true;
      break;
    }
    t = t + d * 0.88;
  }

  if (!hit && minDist > 1.35) {
    discard;
  }

  let edgeAA = select(1.0 - smoothstep(0.0, 1.35, minDist), 1.0, hit);
  if (edgeAA <= 1e-4) {
    discard;
  }

  let pLocal = ro + rd * select(tClosest, t, hit);
  let nLocal = calcSlabNormal(pLocal, halfW, halfH, halfD, cornerR, bevel, cushion);

  // Transform local normal to world space via inverse-transpose of model matrix
  let nWorldRaw = vec3<f32>(
    dot(u.invModel[0].xyz, nLocal),
    dot(u.invModel[1].xyz, nLocal),
    dot(u.invModel[2].xyz, nLocal)
  );
  let N = nWorldRaw / max(length(nWorldRaw), 1e-6);
  let V = -rdWorld;
  let ndv = clamp(dot(N, V), 0.0, 1.0);
  let fresnel = pow(max(1.0 - ndv, 0.0), 3.8);
  let fresnelSoft = pow(max(1.0 - ndv, 0.0), 2.1);

  // Curved 3D bevel perimeter and thick side-wall masks (monotonic smoothstep)
  let bevelMask = 1.0 - smoothstep(0.25, 0.96, abs(nLocal.z));
  let sideWallMask = 1.0 - smoothstep(0.05, 0.35, abs(nLocal.z));
  let isCurated = matIdx >= 3.5;
  let isMetal = matIdx >= 11.5;
  let isRaytrace = opticsModeIdx >= 0.5 && opticsModeIdx < 1.5;
  let isPathtrace = opticsModeIdx >= 1.5;
  let isPhysicalOptics = opticsModeIdx >= 0.5;

  // Optical refraction, spectral dispersion, path length, and TIR internal caustic energy
  var refrCol = vec3<f32>(0.0);
  var ptReflCol = vec3<f32>(0.0);
  var avgPathRatio = 1.0;
  var tirCaustic = vec3<f32>(0.0);

  let uvMin = vec2<f32>(0.002);
  let uvMax = vec2<f32>(0.998);
  let bevelFrostAtten = select(
    0.72,
    select(0.32, 0.78, matIdx >= 5.5 && matIdx < 6.5),
    isCurated
  );
  let frostBlur = frost * (1.0 - bevelMask * bevelFrostAtten);

  if (!isMetal) {
    if (!isPhysicalOptics) {
      // Mode 0 ('fast'): legacy 2D normal-offset refraction + 16-tap Vogel frost blur
      let baseShift = vec2<f32>(-N.x, N.y) * (ior - 1.0) * refrStrength * (0.045 + bevelMask * 0.125);
      let disp = dispersion * (0.35 + bevelMask * 1.25);
      let uvR = clamp(inp.uv + baseShift * (1.0 - disp * 0.42), uvMin, uvMax);
      let uvG = clamp(inp.uv + baseShift, uvMin, uvMax);
      let uvB = clamp(inp.uv + baseShift * (1.0 + disp * 0.42), uvMin, uvMax);

      if (frostBlur > 0.005) {
        let n = ignGlass(inp.pos.xy, frameIndex);
        let baseAngle = n * 6.2831853;
        let maxRad = select(0.020, 0.036, isCurated);
        let radUv = vec2<f32>(frostBlur * maxRad / aspect, frostBlur * maxRad);
        let frostTaps = select(16, 8, isMobile);
        let frostTapsF = f32(frostTaps);
        var acc = vec3<f32>(0.0);
        var wSum = 0.0;
        for (var k: i32 = 0; k < 16; k = k + 1) {
          if (k >= frostTaps) {
            break;
          }
          let fk = f32(k);
          let r = sqrt((fk + 0.5) / frostTapsF);
          let theta = fk * 2.3999632 + baseAngle;
          let off = vec2<f32>(cos(theta), sin(theta)) * r * radUv;
          let w = select(1.0, exp(-r * r * 1.45), isCurated);
          let sr = textureSampleLevel(refractTex, samp, clamp(uvR + off, uvMin, uvMax), 0.0).r;
          let sg = textureSampleLevel(refractTex, samp, clamp(uvG + off, uvMin, uvMax), 0.0).g;
          let sb = textureSampleLevel(refractTex, samp, clamp(uvB + off, uvMin, uvMax), 0.0).b;
          acc = acc + vec3<f32>(sr, sg, sb) * w;
          wSum = wSum + w;
        }
        refrCol = acc / max(wSum, 1e-4);
      } else {
        let sr = textureSampleLevel(refractTex, samp, uvR, 0.0).r;
        let sg = textureSampleLevel(refractTex, samp, uvG, 0.0).g;
        let sb = textureSampleLevel(refractTex, samp, uvB, 0.0).b;
        refrCol = vec3<f32>(sr, sg, sb);
      }
    } else {
      // Modes 1 ('raytrace') & 2 ('pathtrace'): true 2-surface + TIR 3D Snell + 5-band Cauchy dispersion
      let cNearW = u.invVP * vec4<f32>(0.0, 0.0, 0.0, 1.0);
      let cFarW = u.invVP * vec4<f32>(0.0, 0.0, 1.0, 1.0);
      let cNear = cNearW.xyz / (max(abs(cNearW.w), 1e-6) * select(1.0, -1.0, cNearW.w < 0.0));
      let cFar = cFarW.xyz / (max(abs(cFarW.w), 1e-6) * select(1.0, -1.0, cFarW.w < 0.0));
      let camForward = safeNormalize(cFar - cNear);
      let bgCenterCol = textureSampleLevel(refractTex, samp, clamp(inp.uv, uvMin, uvMax), 0.0).rgb;
      let nFront = select(nLocal, -nLocal, dot(rd, nLocal) > 0.0);
      let maxBounces = min(i32(clamp(round(rayBouncesF), 1.0, 4.0)), select(4, 2, isMobile));
      let hitDist = refractDistance * clamp(refrStrength, 0.05, 2.0);

      // 5-band Cauchy spectral dispersion offsets & exact white-preserving CIE RGB weights (sum = 1,1,1)
      var bandOffsets = array<f32, 5>(-1.0, -0.5, 0.0, 0.5, 1.0);
      var bandWeights = array<vec3<f32>, 5>(
        vec3<f32>(0.42, 0.02, 0.00),
        vec3<f32>(0.43, 0.28, 0.00),
        vec3<f32>(0.15, 0.50, 0.12),
        vec3<f32>(0.00, 0.20, 0.43),
        vec3<f32>(0.00, 0.00, 0.45)
      );
      // 3-band mobile RGB dispersion (exact white-preserving sum = 1,1,1)
      var mBandOffsets = array<f32, 3>(-1.0, 0.0, 1.0);
      var mBandWeights = array<vec3<f32>, 3>(
        vec3<f32>(0.78, 0.18, 0.00),
        vec3<f32>(0.22, 0.64, 0.20),
        vec3<f32>(0.00, 0.18, 0.80)
      );

      if (isRaytrace) {
        if (dispersion <= 0.002) {
          let tr = traceSlabRay(
            pLocal, rd, nFront, ior,
            halfW, halfH, halfD, cornerR, bevel, cushion,
            maxBounces, hitDist, camForward, bgCenterCol, accentCol, maxInsideSteps
          );
          avgPathRatio = clamp(tr.pathLen / max(2.0 * halfD, 1.0), 0.25, 4.5);
          tirCaustic = tr.envCol * (tr.tirEnergy * 0.48 + tr.exitFresnel * bevelMask * 0.14);
          var bgCol = tr.envCol;
          if (tr.bgVisibility > 1e-3) {
            if (frostBlur > 0.005) {
              let nJit = ignGlass(inp.pos.xy, frameIndex);
              let baseAngle = nJit * 6.2831853;
              let maxRad = select(0.020, 0.036, isCurated);
              let radUv = vec2<f32>(frostBlur * maxRad / aspect, frostBlur * maxRad);
              let frostTaps = select(16, 8, isMobile);
              let frostTapsF = f32(frostTaps);
              var acc = vec3<f32>(0.0);
              var wSum = 0.0;
              for (var k: i32 = 0; k < 16; k = k + 1) {
                if (k >= frostTaps) {
                  break;
                }
                let fk = f32(k);
                let r = sqrt((fk + 0.5) / frostTapsF);
                let theta = fk * 2.3999632 + baseAngle;
                let off = vec2<f32>(cos(theta), sin(theta)) * r * radUv;
                let w = exp(-r * r * 1.45);
                let sCol = textureSampleLevel(refractTex, samp, clamp(tr.projUv + off, uvMin, uvMax), 0.0).rgb;
                acc = acc + sCol * w;
                wSum = wSum + w;
              }
              bgCol = acc / max(wSum, 1e-4);
            } else {
              bgCol = textureSampleLevel(refractTex, samp, clamp(tr.projUv, uvMin, uvMax), 0.0).rgb;
            }
          }
          refrCol = mix(tr.envCol, bgCol, tr.bgVisibility);
        } else if (isMobile) {
          var bandUv: array<vec2<f32>, 3>;
          var bandVis: array<f32, 3>;
          var bandEnv: array<vec3<f32>, 3>;
          var pathAcc = 0.0;
          var tirAcc = vec3<f32>(0.0);

          for (var b: i32 = 0; b < 3; b = b + 1) {
            let iorLambda = max(1.02, ior + mBandOffsets[b] * dispersion * 0.18);
            let tr = traceSlabRay(
              pLocal, rd, nFront, iorLambda,
              halfW, halfH, halfD, cornerR, bevel, cushion,
              maxBounces, hitDist, camForward, bgCenterCol, accentCol, maxInsideSteps
            );
            bandUv[b] = tr.projUv;
            bandVis[b] = tr.bgVisibility;
            bandEnv[b] = tr.envCol;
            pathAcc = pathAcc + tr.pathLen * 0.3333333;
            tirAcc = tirAcc + tr.envCol * mBandWeights[b] * (tr.tirEnergy * 0.52 + tr.exitFresnel * bevelMask * 0.16);
          }

          avgPathRatio = clamp(pathAcc / max(2.0 * halfD, 1.0), 0.25, 4.5);
          tirCaustic = tirAcc;

          if (frostBlur > 0.005) {
            let nJit = ignGlass(inp.pos.xy, frameIndex);
            let baseAngle = nJit * 6.2831853;
            let maxRad = select(0.020, 0.036, isCurated);
            let radUv = vec2<f32>(frostBlur * maxRad / aspect, frostBlur * maxRad);
            var acc = vec3<f32>(0.0);
            var wSum = 0.0;
            for (var k: i32 = 0; k < 8; k = k + 1) {
              let fk = f32(k);
              let r = sqrt((fk + 0.5) / 8.0);
              let theta = fk * 2.3999632 + baseAngle;
              let off = vec2<f32>(cos(theta), sin(theta)) * r * radUv;
              let w = exp(-r * r * 1.45);
              var tapSpec = vec3<f32>(0.0);
              for (var b: i32 = 0; b < 3; b = b + 1) {
                let sCol = textureSampleLevel(refractTex, samp, clamp(bandUv[b] + off, uvMin, uvMax), 0.0).rgb;
                tapSpec = tapSpec + mix(bandEnv[b], sCol, bandVis[b]) * mBandWeights[b];
              }
              acc = acc + tapSpec * w;
              wSum = wSum + w;
            }
            refrCol = acc / max(wSum, 1e-4);
          } else {
            var specCol = vec3<f32>(0.0);
            for (var b: i32 = 0; b < 3; b = b + 1) {
              let sCol = textureSampleLevel(refractTex, samp, clamp(bandUv[b], uvMin, uvMax), 0.0).rgb;
              specCol = specCol + mix(bandEnv[b], sCol, bandVis[b]) * mBandWeights[b];
            }
            refrCol = specCol;
          }
        } else {
          var bandUv: array<vec2<f32>, 5>;
          var bandVis: array<f32, 5>;
          var bandEnv: array<vec3<f32>, 5>;
          var pathAcc = 0.0;
          var tirAcc = vec3<f32>(0.0);

          for (var b: i32 = 0; b < 5; b = b + 1) {
            let iorLambda = max(1.02, ior + bandOffsets[b] * dispersion * 0.18);
            let tr = traceSlabRay(
              pLocal, rd, nFront, iorLambda,
              halfW, halfH, halfD, cornerR, bevel, cushion,
              maxBounces, hitDist, camForward, bgCenterCol, accentCol, maxInsideSteps
            );
            bandUv[b] = tr.projUv;
            bandVis[b] = tr.bgVisibility;
            bandEnv[b] = tr.envCol;
            pathAcc = pathAcc + tr.pathLen * 0.2;
            tirAcc = tirAcc + tr.envCol * bandWeights[b] * (tr.tirEnergy * 0.52 + tr.exitFresnel * bevelMask * 0.16);
          }

          avgPathRatio = clamp(pathAcc / max(2.0 * halfD, 1.0), 0.25, 4.5);
          tirCaustic = tirAcc;

          if (frostBlur > 0.005) {
            let nJit = ignGlass(inp.pos.xy, frameIndex);
            let baseAngle = nJit * 6.2831853;
            let maxRad = select(0.020, 0.036, isCurated);
            let radUv = vec2<f32>(frostBlur * maxRad / aspect, frostBlur * maxRad);
            var acc = vec3<f32>(0.0);
            var wSum = 0.0;
            for (var k: i32 = 0; k < 16; k = k + 1) {
              let fk = f32(k);
              let r = sqrt((fk + 0.5) / 16.0);
              let theta = fk * 2.3999632 + baseAngle;
              let off = vec2<f32>(cos(theta), sin(theta)) * r * radUv;
              let w = exp(-r * r * 1.45);
              var tapSpec = vec3<f32>(0.0);
              for (var b: i32 = 0; b < 5; b = b + 1) {
                let sCol = textureSampleLevel(refractTex, samp, clamp(bandUv[b] + off, uvMin, uvMax), 0.0).rgb;
                tapSpec = tapSpec + mix(bandEnv[b], sCol, bandVis[b]) * bandWeights[b];
              }
              acc = acc + tapSpec * w;
              wSum = wSum + w;
            }
            refrCol = acc / max(wSum, 1e-4);
          } else {
            var specCol = vec3<f32>(0.0);
            for (var b: i32 = 0; b < 5; b = b + 1) {
              let sCol = textureSampleLevel(refractTex, samp, clamp(bandUv[b], uvMin, uvMax), 0.0).rgb;
              specCol = specCol + mix(bandEnv[b], sCol, bandVis[b]) * bandWeights[b];
            }
            refrCol = specCol;
          }
        }
      } else {
        // Mode 2 ('pathtrace'): stochastic R2 + static IGN GGX microfacet path tracing
        let sampleCount = i32(clamp(round(pathSamplesF), 1.0, select(12.0, 3.0, isMobile)));
        let invSamples = 1.0 / f32(sampleCount);
        let seed0 = ignGlass(inp.pos.xy, 0.0);
        let seed1 = ignGlass(inp.pos.xy + vec2<f32>(37.17, 19.43), 0.0);
        let ggxRough = clamp(0.012 + frostBlur * 0.25, 0.012, 0.28);
        let r0Enter = (ior - 1.0) / (ior + 1.0);
        let f0Enter = r0Enter * r0Enter;
        let microFilterRad = frostBlur * 0.036 * sqrt(invSamples);
        let doMicroFilter = frostBlur > 0.06;

        var ptRefrAcc = vec3<f32>(0.0);
        var ptReflAcc = vec3<f32>(0.0);
        var ptPathAcc = 0.0;
        var ptTirAcc = vec3<f32>(0.0);

        for (var s: i32 = 0; s < 12; s = s + 1) {
          if (s >= sampleCount) {
            break;
          }
          let fs = f32(s) + 0.5;
          // Deterministic plastic-constant R2 + IGN 2D quasi-Monte-Carlo sequence (zero static flicker)
          let u1 = fract(seed0 + fs * 0.7548776662) * 0.88;
          let u2 = fract(seed1 + fs * 0.5698402910);

          var nMicro = sampleGGXNormal(nFront, ggxRough, u1, u2);
          if (dot(rd, nMicro) > -0.02) {
            nMicro = safeNormalize(mix(nMicro, nFront, 0.65));
          }
          let nMicroWorldRaw = vec3<f32>(
            dot(u.invModel[0].xyz, nMicro),
            dot(u.invModel[1].xyz, nMicro),
            dot(u.invModel[2].xyz, nMicro)
          );
          let nMicroWorld = safeNormalize(nMicroWorldRaw);

          let cosIn = clamp(dot(-rd, nMicro), 0.0, 1.0);
          let fEnter = f0Enter + (1.0 - f0Enter) * pow(max(1.0 - cosIn, 0.0), 5.0);

          // Glossy GGX 3D studio environment reflection lobe
          let reflDirWorld = reflect(rdWorld, nMicroWorld);
          let reflSample = studioGlassEnv(reflDirWorld, bgCenterCol, accentCol);
          ptReflAcc = ptReflAcc + reflSample * fEnter;

          // Multi-bounce TIR + 5-band Cauchy spectral 3D Snell refraction through the slab volume
          var sampleTrans = vec3<f32>(0.0);
          var samplePath = 0.0;
          var sampleTir = vec3<f32>(0.0);

          if (dispersion <= 0.002) {
            let tr = traceSlabRay(
              pLocal, rd, nMicro, ior,
              halfW, halfH, halfD, cornerR, bevel, cushion,
              maxBounces, hitDist, camForward, bgCenterCol, accentCol, maxInsideSteps
            );
            var bgCol = tr.envCol;
            if (tr.bgVisibility > 1e-3) {
              if (doMicroFilter) {
                let radUv = vec2<f32>(microFilterRad / aspect, microFilterRad);
                let baseAng = u1 * 6.2831853;
                var mAcc = vec3<f32>(0.0);
                for (var mk: i32 = 0; mk < 4; mk = mk + 1) {
                  let ang = baseAng + f32(mk) * 1.5707963;
                  let mOff = vec2<f32>(cos(ang), sin(ang)) * radUv;
                  mAcc = mAcc + textureSampleLevel(refractTex, samp, clamp(tr.projUv + mOff, uvMin, uvMax), 0.0).rgb;
                }
                bgCol = mAcc * 0.25;
              } else {
                bgCol = textureSampleLevel(refractTex, samp, clamp(tr.projUv, uvMin, uvMax), 0.0).rgb;
              }
            }
            sampleTrans = mix(tr.envCol, bgCol, tr.bgVisibility);
            samplePath = tr.pathLen;
            sampleTir = tr.envCol * (tr.tirEnergy * 0.50 + tr.exitFresnel * bevelMask * 0.15);
          } else {
            let radUv = vec2<f32>(microFilterRad / aspect, microFilterRad);
            let baseAng = u1 * 6.2831853;
            if (isMobile) {
              for (var b: i32 = 0; b < 3; b = b + 1) {
                let iorLambda = max(1.02, ior + mBandOffsets[b] * dispersion * 0.18);
                let tr = traceSlabRay(
                  pLocal, rd, nMicro, iorLambda,
                  halfW, halfH, halfD, cornerR, bevel, cushion,
                  maxBounces, hitDist, camForward, bgCenterCol, accentCol, maxInsideSteps
                );
                var bgCol = tr.envCol;
                if (tr.bgVisibility > 1e-3) {
                  if (doMicroFilter) {
                    var mAcc = vec3<f32>(0.0);
                    for (var mk: i32 = 0; mk < 4; mk = mk + 1) {
                      let ang = baseAng + f32(mk) * 1.5707963;
                      let mOff = vec2<f32>(cos(ang), sin(ang)) * radUv;
                      mAcc = mAcc + textureSampleLevel(refractTex, samp, clamp(tr.projUv + mOff, uvMin, uvMax), 0.0).rgb;
                    }
                    bgCol = mAcc * 0.25;
                  } else {
                    bgCol = textureSampleLevel(refractTex, samp, clamp(tr.projUv, uvMin, uvMax), 0.0).rgb;
                  }
                }
                sampleTrans = sampleTrans + mix(tr.envCol, bgCol, tr.bgVisibility) * mBandWeights[b];
                samplePath = samplePath + tr.pathLen * 0.3333333;
                sampleTir = sampleTir + tr.envCol * mBandWeights[b] * (tr.tirEnergy * 0.54 + tr.exitFresnel * bevelMask * 0.16);
              }
            } else {
              for (var b: i32 = 0; b < 5; b = b + 1) {
                let iorLambda = max(1.02, ior + bandOffsets[b] * dispersion * 0.18);
                let tr = traceSlabRay(
                  pLocal, rd, nMicro, iorLambda,
                  halfW, halfH, halfD, cornerR, bevel, cushion,
                  maxBounces, hitDist, camForward, bgCenterCol, accentCol, maxInsideSteps
                );
                var bgCol = tr.envCol;
                if (tr.bgVisibility > 1e-3) {
                  if (doMicroFilter) {
                    var mAcc = vec3<f32>(0.0);
                    for (var mk: i32 = 0; mk < 4; mk = mk + 1) {
                      let ang = baseAng + f32(mk) * 1.5707963;
                      let mOff = vec2<f32>(cos(ang), sin(ang)) * radUv;
                      mAcc = mAcc + textureSampleLevel(refractTex, samp, clamp(tr.projUv + mOff, uvMin, uvMax), 0.0).rgb;
                    }
                    bgCol = mAcc * 0.25;
                  } else {
                    bgCol = textureSampleLevel(refractTex, samp, clamp(tr.projUv, uvMin, uvMax), 0.0).rgb;
                  }
                }
                sampleTrans = sampleTrans + mix(tr.envCol, bgCol, tr.bgVisibility) * bandWeights[b];
                samplePath = samplePath + tr.pathLen * 0.2;
                sampleTir = sampleTir + tr.envCol * bandWeights[b] * (tr.tirEnergy * 0.54 + tr.exitFresnel * bevelMask * 0.16);
              }
            }
          }

          ptRefrAcc = ptRefrAcc + sampleTrans * (1.0 - fEnter * 0.35);
          ptPathAcc = ptPathAcc + samplePath;
          ptTirAcc = ptTirAcc + sampleTir;
        }

        refrCol = ptRefrAcc * invSamples;
        ptReflCol = ptReflAcc * invSamples;
        avgPathRatio = clamp((ptPathAcc * invSamples) / max(2.0 * halfD, 1.0), 0.25, 4.5);
        tirCaustic = ptTirAcc * invSamples;
      }
    }
  }

  let envR = reflect(-V, N);
  var finalCol = vec3<f32>(0.0);

  if (!isCurated) {
    // Legacy material paths (0..3): preserved verbatim when opticsMode == 'fast'
    let envCol = studioEnvReflection(envR, accentCol);
    var bodyCol = mix(refrCol, refrCol * tintCol, 0.22 + bevelMask * 0.35);

    if (matIdx >= 0.5 && matIdx < 1.5) {
      // frostedCrystal: luminous frosted milky crystal core with crystal-clear beveled edges
      let scatter = tintCol * (0.10 + frostBlur * 0.22) * (1.0 - bevelMask * 0.65);
      bodyCol = mix(refrCol, refrCol * tintCol * 0.94 + scatter, 0.32 + (1.0 - bevelMask) * 0.22);
    } else if (matIdx >= 1.5 && matIdx < 2.5) {
      // obsidianGlass: deep dark smoked glass with anodized metallic reflection & bright edges
      let smoked = refrCol * 0.30 * mix(vec3<f32>(1.0), tintCol, 0.45) + tintCol * 0.14;
      let metalMix = 0.56 * (1.0 - bevelMask * 0.35);
      bodyCol = mix(smoked, envCol * (tintCol * 0.75 + vec3<f32>(0.18)), metalMix);
    } else if (matIdx >= 2.5) {
      // titaniumGlass: brushed silver anodized titanium core + liquid crystal chamfered edges
      let brush = 0.96 + 0.04 * sin(pLocal.y * 0.75 + pLocal.x * 0.04);
      let metalBase = (tintCol * 0.46 + envCol * 0.58) * brush;
      let glassEdge = mix(refrCol * tintCol, envCol * 1.15, 0.45);
      bodyCol = mix(metalBase, glassEdge, bevelMask * 0.62);
    }

    if (isPhysicalOptics) {
      bodyCol = bodyCol + tirCaustic * 0.35 + ptReflCol * 0.45;
    }

    // Internal glass wall bounce & caustic rim sheen along thick 3D bevels/sides
    let internalBounce = smoothstep(0.12, 0.88, bevelMask);
    let zBand = 1.0 - smoothstep(0.0, 0.75, abs(pLocal.z) / max(halfD, 1.0));
    let sideCaustic = sideWallMask * (0.26 + 0.34 * zBand);
    let phase = (1.0 - ndv) * 4.4 + N.x * 0.75 + N.y * 0.55 + u.camPosTime.w * 0.35;
    let irid = vec3<f32>(
      0.5 + 0.5 * cos(phase),
      0.5 + 0.5 * cos(phase + 2.094395),
      0.5 + 0.5 * cos(phase + 4.18879)
    );
    let rimTint = mix(vec3<f32>(1.0), irid, clamp(dispersion * 0.45, 0.0, 0.45));
    bodyCol = bodyCol + (envCol * 0.42 + tintCol * 0.18) * (internalBounce * 0.48 + sideCaustic * 0.55);

    // Floating etched front-face artwork suspended slightly recessed inside the liquid glass
    if (nLocal.z > 0.15) {
      let recess = select(10.0, 2.0, specimenMode > 0.5);
      let pInner = pLocal - rd * recess;
      let lu = pInner.x / (2.0 * halfW) + 0.5;
      let lv = 0.5 - pInner.y / (2.0 * halfH);
      if (lu >= 0.0 && lu <= 1.0 && lv >= 0.0 && lv <= 1.0) {
        let lbl = textureSampleLevel(labelTex, samp, vec2<f32>(lu, lv), 0.0);
        let frontMask = smoothstep(0.15, 0.55, nLocal.z);
        let lblA = clamp(lbl.a * frontMask, 0.0, 1.0);
        bodyCol = bodyCol * (1.0 - lblA * 0.90) + lbl.rgb * frontMask;
      }
    }

    // Studio 3-point PBR lighting (key overhead-left, cool right rim, accent bottom-left bounce)
    let L1 = normalize(vec3<f32>(-0.45, 0.72, 0.55));
    let L2 = normalize(vec3<f32>( 0.75, 0.25, 0.45));
    let L3 = normalize(vec3<f32>(-0.50, -0.65, 0.40));
    let H1 = normalize(L1 + V);
    let H2 = normalize(L2 + V);
    let H3 = normalize(L3 + V);

    let specSharp1 = pow(max(dot(N, H1), 0.0), 140.0);
    let specSharp2 = pow(max(dot(N, H2), 0.0), 110.0);
    let specSharp3 = pow(max(dot(N, H3), 0.0), 72.0);
    let specBroad1 = pow(max(dot(N, H1), 0.0), 22.0);
    let specBroad2 = pow(max(dot(N, H2), 0.0), 20.0);

    let clearCoat =
      vec3<f32>(1.08, 1.03, 0.96) * (specSharp1 * (0.42 + bevelMask * 1.45) + specBroad1 * (0.035 + bevelMask * 0.22)) +
      vec3<f32>(0.78, 0.92, 1.14) * (specSharp2 * (0.38 + bevelMask * 1.15) + specBroad2 * (0.025 + bevelMask * 0.18)) +
      mix(vec3<f32>(1.0), accentCol, 0.65) * (specSharp3 * (0.35 + bevelMask * 0.65) + max(dot(N, L3), 0.0) * bevelMask * 0.30);

    // Physical Schlick Fresnel studio glaze: crystal-clear flat center, blazing luminous 3D glass rims
    let f0 = select(0.04, 0.16, matIdx >= 1.5);
    let schlick = f0 + (1.0 - f0) * fresnel;
    let fresnelGlaze =
      envCol * (schlick * (0.42 + bevelMask * 0.68)) +
      rimTint * (0.64 * fresnel + 0.30 * fresnelSoft * bevelMask);

    finalCol = bodyCol + clearCoat + fresnelGlaze;
  } else {
    // Curated architectural specimen materials (4..13): studio-calibrated for both light & dark backdrops
    let uNorm = pLocal.xy / max(vec2<f32>(halfW, halfH), vec2<f32>(1.0));
    let satRefr = applySaturation(refrCol, saturation);
    let extraPath = max(avgPathRatio - 1.0, 0.0);
    let physWeight = select(0.0, 1.0, isPhysicalOptics);
    let ptCoatGain = select(0.0, 1.0, isPathtrace);

    let L1 = normalize(vec3<f32>(-0.35, 0.78, 0.55));
    let L2 = normalize(vec3<f32>( 0.68, 0.28, 0.58));
    let H1 = normalize(L1 + V);
    let H2 = normalize(L2 + V);
    let ndl1 = dot(N, L1);
    let topLightBevel = smoothstep(0.05, 0.85, ndl1) * bevelMask;
    let shadowBevel = smoothstep(0.05, 0.85, -ndl1) * bevelMask;

    var bodyCol = satRefr;
    var specOverlay = vec3<f32>(0.0);

    if (matIdx < 4.5) {
      // 4: clear — ultra-transparent water-clear glass with real thick-crystal Beer-Lambert rim
      let beerClear = exp(-vec3<f32>(0.085, 0.048, 0.058) * extraPath * physWeight);
      let veil = clamp(tintStrength * 0.45, 0.0, 0.35);
      bodyCol = mix(satRefr * beerClear, tintCol, veil);
      let edgeDepth = shadowBevel * 0.20 + sideWallMask * 0.14 + bevelMask * 0.05;
      bodyCol = bodyCol * (1.0 - edgeDepth);
      let s1 = pow(max(dot(N, H1), 0.0), 150.0);
      let s2 = pow(max(dot(N, H2), 0.0), 110.0);
      let topRim = smoothstep(0.65, 0.99, uNorm.y) * bevelMask;
      specOverlay =
        vec3<f32>(1.0) * (s1 * (0.14 + bevelMask * 0.56) + s2 * (0.06 + bevelMask * 0.24)) +
        vec3<f32>(0.98, 0.99, 1.0) * (topLightBevel * 0.26 + topRim * 0.24 + fresnel * 0.20) +
        tirCaustic * (0.38 * physWeight) +
        ptReflCol * (0.62 * ptCoatGain);
    } else if (matIdx < 5.5) {
      // 5: frosted — milky frosted acrylic (140% saturated blurred backdrop + 35% luminous white scatter)
      let beerFrost = exp(-vec3<f32>(0.08, 0.075, 0.07) * extraPath * physWeight);
      let milk = clamp(pow(max(tintStrength, 0.0), 1.70), 0.0, 0.85);
      bodyCol = mix(satRefr * beerFrost, tintCol, milk);
      bodyCol = bodyCol * (1.0 - shadowBevel * 0.20 - sideWallMask * 0.13 - bevelMask * 0.04);
      let s1 = pow(max(dot(N, H1), 0.0), 48.0);
      let s2 = pow(max(dot(N, H2), 0.0), 36.0);
      specOverlay =
        vec3<f32>(1.0) * (s1 * (0.05 + bevelMask * 0.28) + s2 * bevelMask * 0.14) +
        vec3<f32>(1.0) * (topLightBevel * 0.22 + fresnelSoft * bevelMask * 0.16) +
        tirCaustic * (0.24 * physWeight) +
        ptReflCol * (0.42 * ptCoatGain);
    } else if (matIdx < 6.5) {
      // 6: liquid — borderless glossy Apple Liquid Glass lens with 5-band Cauchy rim & TIR crystal sheen
      let beerLiquid = exp(-vec3<f32>(0.065, 0.036, 0.042) * extraPath * physWeight);
      let veil = clamp(tintStrength * 0.22, 0.0, 0.25);
      bodyCol = mix(satRefr * beerLiquid, tintCol, veil);
      bodyCol = bodyCol * (1.0 - shadowBevel * 0.18 - sideWallMask * 0.12 - bevelMask * 0.035);
      let topCushion = smoothstep(0.66, 0.99, uNorm.y) * smoothstep(0.08, 0.78, bevelMask);
      let botCushion = smoothstep(0.66, 0.99, -uNorm.y) * smoothstep(0.08, 0.78, bevelMask);
      let innerRim = smoothstep(0.22, 0.88, bevelMask) * (0.14 + 0.22 * fresnelSoft);
      let phase = (1.0 - ndv) * 4.2 + N.x * 0.9 + N.y * 0.7;
      let prism = vec3<f32>(
        0.5 + 0.5 * cos(phase),
        0.5 + 0.5 * cos(phase + 2.094395),
        0.5 + 0.5 * cos(phase + 4.18879)
      );
      let synthPrismScale = mix(1.0, 0.28, physWeight);
      let s1 = pow(max(dot(N, H1), 0.0), 170.0);
      let s2 = pow(max(dot(N, H2), 0.0), 130.0);
      specOverlay =
        vec3<f32>(1.0) * (s1 * (0.14 + bevelMask * 0.72) + s2 * (0.06 + bevelMask * 0.34)) +
        vec3<f32>(1.0) * (topCushion * 0.34 + botCushion * 0.20 + innerRim * 0.22) +
        mix(vec3<f32>(1.0), prism, clamp(dispersion * 0.75 * synthPrismScale, 0.0, 0.65)) *
          (fresnel * 0.24 + bevelMask * dispersion * 0.18 * synthPrismScale) +
        tirCaustic * (0.46 * physWeight) +
        ptReflCol * (0.68 * ptCoatGain);
    } else if (matIdx < 7.5) {
      // 7: satin — heavy silky warm cream diffusion (40px blur + 55% warm #FAF9F6 veil)
      let beerSatin = exp(-vec3<f32>(0.06, 0.065, 0.08) * extraPath * physWeight);
      let cream = clamp(pow(max(tintStrength, 0.0), 1.65), 0.0, 0.90);
      bodyCol = mix(satRefr * beerSatin, tintCol, cream);
      bodyCol = bodyCol * (1.0 - shadowBevel * 0.20 - sideWallMask * 0.13 - bevelMask * 0.04);
      let matteRoll = pow(max(dot(N, H1), 0.0), 18.0);
      specOverlay =
        vec3<f32>(1.0, 0.995, 0.985) * (matteRoll * (0.03 + bevelMask * 0.16) + topLightBevel * 0.18) +
        tirCaustic * (0.16 * physWeight) +
        ptReflCol * (0.28 * ptCoatGain);
    } else if (matIdx < 8.5) {
      // 8: smoked — dark architectural tinted glass with physical Beer-Lambert path absorption
      let beerSmoke = exp(-vec3<f32>(0.44, 0.44, 0.42) * extraPath * (0.45 + tintStrength) * physWeight);
      let darkTrans = pow(max(1.0 - tintStrength, 0.0), 2.10);
      bodyCol = satRefr * darkTrans * beerSmoke + tintCol * (1.0 - darkTrans);
      bodyCol = bodyCol * (1.0 - sideWallMask * 0.12);
      let s1 = pow(max(dot(N, H1), 0.0), 96.0);
      let s2 = pow(max(dot(N, H2), 0.0), 72.0);
      specOverlay =
        vec3<f32>(0.96, 0.97, 1.0) * (s1 * (0.09 + bevelMask * 0.34) + s2 * bevelMask * 0.18) +
        vec3<f32>(0.92, 0.93, 0.95) * (topLightBevel * 0.18 + fresnel * 0.18) +
        tirCaustic * (0.28 * physWeight) +
        ptReflCol * (0.58 * ptCoatGain);
    } else if (matIdx < 9.5) {
      // 9: amber — warm honey-amber Beer-Lambert optical path tinted glass
      let beerBase = mix(vec3<f32>(1.0), tintCol, clamp(tintStrength * 1.45, 0.0, 0.72));
      let sigmaAmber = (vec3<f32>(1.0) - clamp(tintCol, vec3<f32>(0.02), vec3<f32>(0.98))) * (0.55 + tintStrength * 1.35);
      let beerDepth = exp(-sigmaAmber * extraPath * physWeight);
      let transmitted = satRefr * beerBase * beerDepth;
      bodyCol = mix(transmitted, tintCol * 0.92, clamp(tintStrength * 0.48, 0.0, 0.45));
      bodyCol = bodyCol * (1.0 - shadowBevel * 0.10 - sideWallMask * 0.05);
      let s1 = pow(max(dot(N, H1), 0.0), 84.0);
      let s2 = pow(max(dot(N, H2), 0.0), 64.0);
      let warmRim = mix(vec3<f32>(1.0, 0.96, 0.92), tintCol + vec3<f32>(0.35), 0.35);
      specOverlay =
        vec3<f32>(1.0, 0.96, 0.92) * (s1 * (0.11 + bevelMask * 0.42) + s2 * bevelMask * 0.20) +
        warmRim * (topLightBevel * 0.24 + fresnel * 0.20) +
        tirCaustic * warmRim * (0.42 * physWeight) +
        ptReflCol * (0.56 * ptCoatGain);
    } else if (matIdx < 10.5) {
      // 10: pearl — heavy frosted blur + diagonal 145deg iridescent gradient (#FFFFFF -> #ECEBF4 -> #E0F2FE)
      let diag = clamp(
        0.5 + (uNorm.x * 0.574 - uNorm.y * 0.819) * 0.5 + (1.0 - ndv) * 0.25 + N.x * 0.14,
        0.0,
        1.0
      );
      let pCol0 = vec3<f32>(1.0, 1.0, 1.0);
      let pCol1 = vec3<f32>(0.839, 0.831, 0.905); // #ECEBF4
      let pCol2 = vec3<f32>(0.745, 0.888, 0.991); // #E0F2FE
      let pearlGrad = select(
        mix(pCol1, pCol2, clamp((diag - 0.5) * 2.0, 0.0, 1.0)),
        mix(pCol0, pCol1, clamp(diag * 2.0, 0.0, 1.0)),
        diag < 0.5
      );
      let opalescent = mix(pearlGrad, vec3<f32>(0.973, 0.815, 0.910), fresnelSoft * 0.34);
      let pearlMix = clamp(pow(max(tintStrength, 0.0), 1.55), 0.0, 0.85);
      let beerPearl = exp(-vec3<f32>(0.07, 0.06, 0.04) * extraPath * physWeight);
      bodyCol = mix(satRefr * 0.96 * beerPearl, opalescent, pearlMix);
      bodyCol = bodyCol * (1.0 - shadowBevel * 0.18 - sideWallMask * 0.12 - bevelMask * 0.04);
      let s1 = pow(max(dot(N, H1), 0.0), 54.0);
      let pearlescentSheen = mix(pCol2, vec3<f32>(1.0, 0.95, 0.99), clamp(0.5 + N.x * 0.5, 0.0, 1.0));
      specOverlay =
        vec3<f32>(1.0) * (s1 * (0.07 + bevelMask * 0.28)) +
        pearlescentSheen * (topLightBevel * 0.22 + fresnelSoft * bevelMask * 0.20) +
        tirCaustic * pearlescentSheen * (0.28 * physWeight) +
        ptReflCol * (0.42 * ptCoatGain);
    } else if (matIdx < 11.5) {
      // 11: obsidian — steep dark glossy glass with Beer-Lambert path absorption & 165deg studio sheet
      let beerObs = exp(-vec3<f32>(0.68, 0.68, 0.72) * extraPath * (0.50 + tintStrength) * physWeight);
      let darkTrans = pow(max(1.0 - tintStrength, 0.0), 2.10);
      bodyCol = satRefr * darkTrans * beerObs + tintCol * (1.0 - darkTrans);
      bodyCol = bodyCol * (1.0 - sideWallMask * 0.14);
      let faceX = select(-uNorm.x, uNorm.x, nLocal.z >= 0.0);
      let sheetCoord = (uNorm.y * 0.966 - faceX * 0.259) + N.y * 0.34 + N.x * 0.12;
      let glossSheet =
        smoothstep(0.18, 0.90, sheetCoord) * (0.09 + 0.11 * smoothstep(0.48, 0.96, sheetCoord));
      let sharpHorizon =
        smoothstep(0.22, 0.32, sheetCoord) * (1.0 - smoothstep(0.32, 0.72, sheetCoord)) * 0.04;
      let topRim = smoothstep(0.55, 0.98, uNorm.y) * bevelMask;
      let s1 = pow(max(dot(N, H1), 0.0), 150.0);
      let s2 = pow(max(dot(N, H2), 0.0), 110.0);
      bodyCol = bodyCol + vec3<f32>(0.94, 0.95, 0.98) * (glossSheet + sharpHorizon);
      specOverlay =
        vec3<f32>(1.0) * (s1 * (0.18 + bevelMask * 0.56) + s2 * bevelMask * 0.26) +
        vec3<f32>(0.96, 0.97, 1.0) * (topRim * 0.38 + topLightBevel * 0.22 + fresnel * 0.22) +
        tirCaustic * (0.30 * physWeight) +
        ptReflCol * (0.64 * ptCoatGain);
    } else if (matIdx < 12.5) {
      // 12: chrome — opaque 5-band cylindrical horizon mirror reacting to 3D tilt/rotation
      let cylCoord = clamp(0.5 - uNorm.y * 0.42 - envR.y * 0.62 - envR.x * 0.12, 0.0, 1.0);
      bodyCol = chromeHorizonEnv(cylCoord);
      // Directional bevel contrast so edges read like razor-sharp CNC-polished chrome
      let edgeTone = mix(0.84, 1.08, clamp(0.5 + ndl1 * 0.5, 0.0, 1.0));
      bodyCol = bodyCol * mix(1.0, edgeTone, bevelMask * 0.72);
      let s1 = pow(max(dot(N, H1), 0.0), 180.0);
      let s2 = pow(max(dot(N, H2), 0.0), 140.0);
      specOverlay =
        vec3<f32>(0.98, 0.98, 1.0) * (s1 * (0.12 + bevelMask * 0.46) + s2 * bevelMask * 0.24) +
        vec3<f32>(0.95, 0.96, 1.0) * (topLightBevel * 0.18);
    } else {
      // 13: aluminium — opaque brushed anodized silver with vertical hairline grain
      let vGrad = clamp(0.5 - uNorm.y * 0.5 - envR.y * 0.14, 0.0, 1.0);
      let aTop = vec3<f32>(0.694, 0.687, 0.672); // #D9D8D6
      let aMid = vec3<f32>(0.474, 0.468, 0.445); // #B7B6B2
      let aBot = vec3<f32>(0.624, 0.597, 0.552); // #CFCBC4
      let baseAlum = select(
        mix(aMid, aBot, clamp((vGrad - 0.52) / 0.48, 0.0, 1.0)),
        mix(aTop, aMid, clamp(vGrad / 0.52, 0.0, 1.0)),
        vGrad < 0.52
      );
      // Multi-octave deterministic vertical brushed hairline striations along pLocal.x
      let g1 = brushNoise1D(pLocal.x * 0.85 + pLocal.y * 0.004);
      let g2 = brushNoise1D(pLocal.x * 0.34 - pLocal.y * 0.002 + 19.3);
      let g3 = brushNoise1D(pLocal.x * 1.95 + 73.1);
      let grain = (g1 * 0.50 + g2 * 0.35 + g3 * 0.15) - 0.5;
      bodyCol = baseAlum * (1.0 + grain * 0.13);
      // View-dependent horizontal anisotropic sheen perpendicular to vertical grain
      let tWorldRaw = (u.model * vec4<f32>(0.0, 1.0, 0.0, 0.0)).xyz;
      let T = tWorldRaw / max(length(tWorldRaw), 1e-6);
      let h1DotT = clamp(dot(H1, T), -1.0, 1.0);
      let sinTH = sqrt(max(1.0 - h1DotT * h1DotT, 0.0));
      let aniso = pow(sinTH, 16.0) * max(ndl1, 0.0);
      bodyCol = bodyCol + vec3<f32>(0.96, 0.95, 0.94) * aniso * (0.11 * (1.0 - bevelMask * 0.5));
      // Machined anodized chamfer bevel shading
      bodyCol = bodyCol * (1.0 - shadowBevel * 0.16 - sideWallMask * 0.08);
      let s1 = pow(max(dot(N, H1), 0.0), 75.0);
      specOverlay =
        vec3<f32>(0.98, 0.97, 0.96) * (s1 * (0.04 + bevelMask * 0.34) + topLightBevel * 0.22);
    }

    // Composite etched front/back artwork (horizontally un-mirrored on back face for 180deg flipTo)
    if (abs(nLocal.z) > 0.15) {
      let recess = select(8.0, 2.0, specimenMode > 0.5);
      let pInner = pLocal - rd * recess;
      let lu = select(0.5 - pInner.x / (2.0 * halfW), pInner.x / (2.0 * halfW) + 0.5, nLocal.z > 0.0);
      let lv = 0.5 - pInner.y / (2.0 * halfH);
      if (lu >= 0.0 && lu <= 1.0 && lv >= 0.0 && lv <= 1.0) {
        let lbl = textureSampleLevel(labelTex, samp, vec2<f32>(lu, lv), 0.0);
        let frontMask = smoothstep(0.15, 0.55, abs(nLocal.z));
        let lblA = clamp(lbl.a * frontMask, 0.0, 1.0);
        if (specimenMode > 0.5) {
          // Keep specimen labels razor-crisp on both bright metals and dark glass
          finalCol = (bodyCol + specOverlay * 0.88) * (1.0 - lblA) + lbl.rgb * frontMask + specOverlay * 0.12;
        } else {
          finalCol = bodyCol * (1.0 - lblA * 0.92) + lbl.rgb * frontMask + specOverlay;
        }
      } else {
        finalCol = bodyCol + specOverlay;
      }
    } else {
      finalCol = bodyCol + specOverlay;
    }
  }

  let finalAlpha = clamp(edgeAA * nodeOpacity, 0.0, 1.0);
  if (finalAlpha <= 1e-4) {
    discard;
  }

  return vec4<f32>(finalCol * finalAlpha * emissiveGain, finalAlpha);
}
`;

/**
 * True WebGPU raymarched 3D Liquid Glass & Frosted Crystal Hardware Slab node.
 *
 * Renders an analytical 3D rounded-bevel slab with physical depth, real-time Snell refraction
 * of the live stage behind it, RGB chromatic dispersion, studio 3-point PBR speculars,
 * and crisp transparent etched front-face artwork (used as `labelTex` in WebGPU and as
 * the etched foreground in Canvas 2D fallback).
 */
export class LiquidGlass3D extends Node3D {
  public override readonly type = 'liquidGlass3d';

  public material: LiquidGlassMaterial;
  public cornerRadius: number;
  public bevel: number;
  public refractionStrength: number;
  public saturation: number;
  public tintStrength: number;
  public tint: string;
  public accent: string;
  public layout?: LiquidGlassLayout;
  public indexLabel?: string;
  public kicker?: string;
  public title?: string;
  public subtitle?: string;
  public pills?: string[];
  public backFace?: LiquidGlassFaceContent;
  public theme: 'dark' | 'light';
  public opticsMode: LiquidGlassOpticsMode;
  public pathSamples: number;
  public rayBounces: number;
  public refractDistance: number;
  public cushion: number;

  public readonly depth: Prop<number>;
  public readonly ior: Prop<number>;
  public readonly frost: Prop<number>;
  public readonly dispersion: Prop<number>;
  public readonly faceIndex: Prop<number>;
  public readonly materialIndex: Prop<number>;

  private extraFaces: LiquidGlassFaceContent[] = [];
  private flipCount = 0;
  private cumulativeFlipRotY = 0;

  constructor(opts: LiquidGlass3DOptions = {}) {
    const material = opts.material ?? 'liquidGlass';
    const defaults = getLiquidGlassMaterialDefaults(material);
    const matIdx = LIQUID_GLASS_MATERIAL_INDEX[material] ?? 0;
    const defaultOpticsMode: LiquidGlassOpticsMode = matIdx >= 4 ? 'raytrace' : 'fast';
    super({
      ...opts,
      width: opts.width ?? 540,
      height: opts.height ?? 540,
      castShadow: opts.castShadow ?? true,
      dpr: opts.dpr ?? 2,
    });

    this.material = material;
    this.cornerRadius = Math.max(0, opts.cornerRadius ?? 92);
    this.bevel = Math.max(1, opts.bevel ?? 24);
    this.refractionStrength = clamp(opts.refractionStrength ?? defaults.refractionStrength, 0, 2);
    this.saturation = clamp(opts.saturation ?? defaults.saturation, 0.2, 2.5);
    this.tintStrength = clamp(opts.tintStrength ?? defaults.tintStrength, 0, 1);
    this.tint = opts.tint ?? defaults.tint;
    this.accent = opts.accent ?? '#F97316';
    this.layout = opts.layout;
    this.indexLabel = opts.indexLabel;
    this.kicker = opts.kicker;
    this.title = opts.title;
    this.subtitle = opts.subtitle;
    this.pills = opts.pills;
    this.backFace = opts.backFace;
    this.theme = opts.theme ?? defaults.theme;
    this.opticsMode = opts.opticsMode ?? defaultOpticsMode;
    this.pathSamples = Math.round(clamp(opts.pathSamples ?? (this.opticsMode === 'pathtrace' ? 6 : 1), 1, 12));
    this.rayBounces = Math.round(clamp(opts.rayBounces ?? (this.opticsMode === 'pathtrace' ? 3 : 2), 1, 4));
    this.refractDistance = clamp(opts.refractDistance ?? 240, 20, 1200);
    this.cushion = clamp(opts.cushion ?? defaults.cushion, 0, 1);

    this.depth = new Prop<number>(clamp(opts.depth ?? 88, 4, 400), 'number');
    this.ior = new Prop<number>(clamp(opts.ior ?? defaults.ior, 1.05, 2.2), 'number');
    this.frost = new Prop<number>(clamp(opts.frost ?? defaults.frost, 0, 1), 'number');
    this.dispersion = new Prop<number>(clamp(opts.dispersion ?? defaults.dispersion, 0, 1), 'number');
    this.faceIndex = new Prop<number>(0, 'discrete');
    this.materialIndex = new Prop<number>(matIdx, 'discrete');
  }

  /**
   * Thin, flush Apple Liquid Glass panel options calibrated for backing a UI card (`HtmlSurface`)
   * without chunky specimen bevels or perspective parallax drift.
   */
  static uiPanelOptions(
    width: number,
    height: number,
    cornerRadius = 22,
    overrides: Partial<LiquidGlass3DOptions> = {}
  ): LiquidGlass3DOptions {
    return {
      material: 'liquid',
      layout: 'none',
      opticsMode: 'raytrace',
      rayBounces: 2,
      width: width + 2,
      height: height + 2,
      depth: 16,
      cornerRadius: cornerRadius + 1,
      bevel: 5,
      ior: 1.48,
      dispersion: 0.24,
      frost: 0.22,
      refractionStrength: 0.82,
      saturation: 1.42,
      tintStrength: 0.44,
      tint: '#081228',
      accent: '#38BDF8',
      cushion: 0.18,
      refractDistance: 320,
      castShadow: false,
      renderOrder: 5,
      ...overrides,
    };
  }

  /** Creates a thin, flush optical glass backing panel for a UI card of size `(width, height)`. */
  static uiPanel(
    width: number,
    height: number,
    cornerRadius = 22,
    overrides: Partial<LiquidGlass3DOptions> = {}
  ): LiquidGlass3D {
    return new LiquidGlass3D(LiquidGlass3D.uiPanelOptions(width, height, cornerRadius, overrides));
  }

  /** Exact local `z` offset (`depth * 0.5 + 1`) for mounting a UI surface flush on the front face. */
  frontFaceZ(): number {
    return this.depth.initial * 0.5 + 1;
  }

  /**
   * Groups this glass panel with a front-mounted node (e.g. `HtmlSurface`) positioned flush
   * at `frontFaceZ()` and ordered strictly above the glass pass.
   */
  wrapFront(front: Node3D): Group3D {
    const group = new Group3D();
    front.z.setInitial(this.frontFaceZ());
    if (front.renderOrder <= this.renderOrder) {
      front.renderOrder = this.renderOrder + 10;
    }
    group.add(this, front);
    return group;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override getProps(): Prop<any>[] {
    return [
      ...super.getProps(),
      this.depth,
      this.ior,
      this.frost,
      this.dispersion,
      this.faceIndex,
      this.materialIndex,
    ];
  }

  private getFaceAt(faceIdx: number): LiquidGlassFaceContent | null {
    if (faceIdx <= 0) return null;
    if (faceIdx === 1) return this.backFace ?? null;
    return this.extraFaces[faceIdx - 2] ?? this.backFace ?? null;
  }

  /** Returns the active material at time `t` (tracking `materialIndex` swaps from `flipTo()`). */
  getActiveMaterial(t: number, useLive = false): LiquidGlassMaterial {
    const idx = useLive ? this.materialIndex.value : this.materialIndex.at(t);
    return getLiquidGlassMaterialByIndex(idx);
  }

  /** Returns the active front-face layout at time `t`. */
  getActiveLayout(t: number, useLive = false): LiquidGlassLayout {
    const fIdx = Math.round(useLive ? this.faceIndex.value : this.faceIndex.at(t));
    const face = this.getFaceAt(fIdx);
    return face?.layout ?? this.layout ?? (this.pills && this.pills.length > 0 ? 'card' : 'die');
  }

  /** Returns the active etched ink theme at time `t`. */
  getActiveTheme(t: number, useLive = false): 'dark' | 'light' {
    const fIdx = Math.round(useLive ? this.faceIndex.value : this.faceIndex.at(t));
    const face = this.getFaceAt(fIdx);
    if (face?.theme) return face.theme;
    const activeMat = this.getActiveMaterial(t, useLive);
    if (activeMat !== this.material) {
      return defaultThemeForMaterial(activeMat);
    }
    return this.theme;
  }

  /**
   * Physically reshapes and spins this exact 3D Liquid Glass monolith into a new silhouette,
   * material preset, and etched face (swapping face content & material invisibly at the
   * edge-on spin midpoint — zero dissolve).
   */
  flipTo(target: LiquidGlassFlipTarget, opts: TweenOptions = {}): Action {
    const duration = Math.max(0.25, opts.duration ?? 1.1);
    const ease: EaseSpec = opts.ease ?? 'easeInOutCubic';
    const delay = opts.delay;

    const hasFaceFields =
      target.title !== undefined ||
      target.kicker !== undefined ||
      target.subtitle !== undefined ||
      target.pills !== undefined ||
      target.layout !== undefined ||
      target.indexLabel !== undefined ||
      target.theme !== undefined;

    let targetFaceIdx = 1;
    if (hasFaceFields) {
      const defaultFlipLayout: LiquidGlassLayout =
        this.layout === 'specimen' || this.layout === 'none' ? this.layout : 'card';
      const faceContent: LiquidGlassFaceContent = {
        kicker: target.kicker,
        title: target.title,
        subtitle: target.subtitle,
        pills: target.pills,
        accent: target.accent ?? this.accent,
        layout: target.layout ?? defaultFlipLayout,
        indexLabel: target.indexLabel,
        theme:
          target.theme ??
          (target.material !== undefined ? defaultThemeForMaterial(target.material) : undefined),
      };
      if (this.flipCount === 0) {
        this.backFace = faceContent;
        targetFaceIdx = 1;
      } else {
        this.extraFaces.push(faceContent);
        targetFaceIdx = 1 + this.extraFaces.length;
      }
    }

    const turns = target.turns ?? 1;
    const baseRotY = target.rotY ?? this.cumulativeFlipRotY;
    const endRotY = baseRotY + turns * 360;
    this.cumulativeFlipRotY = endRotY;
    this.flipCount += 1;

    const swapAt = duration * (Math.abs(turns) <= 0.6 ? 0.5 : 0.36);
    const tween: TweenOptions = { duration, ease, delay };

    const swapActions: Action[] = [];
    if (hasFaceFields || this.backFace !== undefined) {
      swapActions.push(this.faceIndex.to(targetFaceIdx, { duration: 0 }));
    }
    if (target.material !== undefined) {
      const nextMatIdx = LIQUID_GLASS_MATERIAL_INDEX[target.material];
      const nextDefaults = getLiquidGlassMaterialDefaults(target.material);
      swapActions.push(
        this.materialIndex.to(nextMatIdx, { duration: 0 }),
        this.frost.to(nextDefaults.frost, { duration: 0 }),
        this.ior.to(nextDefaults.ior, { duration: 0 }),
        this.dispersion.to(nextDefaults.dispersion, { duration: 0 })
      );
    }

    const actions: Action[] = [
      this.rotY.to(endRotY, tween),
      this.rotX.to(target.rotX ?? 0, tween),
    ];
    if (swapActions.length > 0) {
      actions.push(
        createChainAction([
          ...(delay && delay > 0 ? [createWaitAction(delay)] : []),
          createWaitAction(swapAt),
          swapActions.length === 1 ? swapActions[0] : createAllAction(swapActions),
        ])
      );
    }
    if (target.width !== undefined) actions.push(this.width.to(target.width, tween));
    if (target.height !== undefined) actions.push(this.height.to(target.height, tween));
    if (target.depth !== undefined) actions.push(this.depth.to(target.depth, tween));
    if (target.x !== undefined) actions.push(this.x.to(target.x, tween));
    if (target.y !== undefined) actions.push(this.y.to(target.y, tween));
    if (target.z !== undefined) actions.push(this.z.to(target.z, tween));
    return createAllAction(actions);
  }

  /** Crisp 3D spring reveal into the slab's initial pose. */
  reveal(opts: LiquidGlassRevealOptions = {}): Action {
    const fromZ = opts.fromZ ?? -120;
    const fromRotY = opts.fromRotY ?? -22;
    const fromRotX = opts.fromRotX ?? 10;
    const fromScale = opts.fromScale ?? 0.84;
    const delay = opts.delay;
    const tween: TweenOptions = {
      duration: opts.duration,
      ease: opts.ease ?? spring.snappy,
      delay,
    };
    const fadeDur = opts.duration !== undefined ? Math.min(0.28, opts.duration * 0.52) : 0.24;
    return createAllAction([
      this.opacity.fromTo(0, 1, { duration: fadeDur, ease: 'easeOutCubic', delay }),
      this.scale.fromTo(fromScale, 1, tween),
      this.rotY.fromTo(fromRotY, this.rotY.initial, tween),
      this.rotX.fromTo(fromRotX, this.rotX.initial, tween),
      this.z.fromTo(fromZ, this.z.initial, tween),
    ]);
  }

  override getDirtyHash(t: number): string | null {
    const w = Math.round(this.width.at(t));
    const h = Math.round(this.height.at(t));
    const fIdx = Math.round(this.faceIndex.at(t));
    const face = this.getFaceAt(fIdx);
    const activeMat = this.getActiveMaterial(t);
    const activeLayout = this.getActiveLayout(t);
    const activeTheme = this.getActiveTheme(t);
    const sig = [
      activeMat,
      activeLayout,
      activeTheme,
      String(fIdx),
      String(this.cornerRadius),
      String(this.bevel),
      face?.accent ?? this.accent,
      face ? (face.indexLabel ?? '') : (this.indexLabel ?? ''),
      face ? (face.kicker ?? '') : (this.kicker ?? ''),
      face ? (face.title ?? '') : (this.title ?? ''),
      face ? (face.subtitle ?? '') : (this.subtitle ?? ''),
      (face ? (face.pills ?? []) : (this.pills ?? [])).join('|'),
    ].join('::');
    return `lglass:${w}x${h}:${fnv1a32(sig)}`;
  }

  /**
   * Renders ONLY the crisp etched front-face artwork on a 100% transparent background.
   * Used as `labelTex` inside the WebGPU raymarched glass shader and as the etched foreground
   * in Canvas 2D fallback.
   */
  override renderSurface(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
    ctx.clearRect(0, 0, w, h);

    const minDim = Math.min(w, h);
    const fIdx = Math.round(this.faceIndex.at(t));
    const face = this.getFaceAt(fIdx);
    const layout = this.getActiveLayout(t);
    if (layout === 'none') {
      return;
    }

    const activeTheme = this.getActiveTheme(t);
    const isLightInk = activeTheme === 'light';
    const accent = face?.accent ?? this.accent;
    const kicker = face ? face.kicker : this.kicker;
    const title = face ? face.title : this.title;
    const subtitle = face ? face.subtitle : this.subtitle;
    const pills = face ? face.pills : this.pills;
    const indexLabel = face ? face.indexLabel : this.indexLabel;

    if (layout === 'specimen') {
      const padX = Math.round(w * 0.095);
      const baselineY = h - Math.round(h * 0.085);
      const fs = Math.max(16, Math.round(minDim * 0.072));
      const rightLabel = indexLabel ?? kicker;
      ctx.save();
      ctx.font = `600 ${fs}px ${MONO_FONT_STACK}`;
      ctx.fillStyle = isLightInk ? 'rgba(255, 255, 255, 0.88)' : 'rgba(26, 26, 25, 0.84)';
      ctx.textBaseline = 'alphabetic';
      if (title) {
        ctx.textAlign = 'left';
        ctx.fillText(title, padX, baselineY);
      }
      if (rightLabel) {
        ctx.textAlign = 'right';
        ctx.fillText(rightLabel, w - padX, baselineY);
      }
      ctx.restore();
      return;
    }

    const effCornerR = Math.min(this.cornerRadius, minDim * 0.17);
    const inset = Math.round(Math.max(this.bevel * 1.15, minDim * 0.068));
    const innerR = Math.max(12, effCornerR - inset * 0.55);

    ctx.save();

    // Crisp etched inner bevel frame hairline
    traceRoundedRect(ctx, inset, inset, w - inset * 2, h - inset * 2, innerR);
    const frameGrad = ctx.createLinearGradient(inset, inset, w - inset, h - inset);
    if (isLightInk) {
      frameGrad.addColorStop(0, 'rgba(255,255,255,0.34)');
      frameGrad.addColorStop(0.5, 'rgba(255,255,255,0.16)');
      frameGrad.addColorStop(1, 'rgba(255,255,255,0.26)');
    } else {
      frameGrad.addColorStop(0, 'rgba(18,18,24,0.30)');
      frameGrad.addColorStop(0.5, 'rgba(18,18,24,0.14)');
      frameGrad.addColorStop(1, 'rgba(18,18,24,0.22)');
    }
    ctx.strokeStyle = frameGrad;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    if (layout === 'card') {
      const pad = Math.round(Math.max(inset + 34, minDim * 0.14));
      const contentW = w - pad * 2;
      ctx.textBaseline = 'top';
      let cursorY = pad;

      if (kicker) {
        const kSize = 19;
        ctx.font = `700 ${kSize}px ${TEXT_FONT_STACK}`;
        ctx.fillStyle = accent;
        drawTrackedText(ctx, kicker.toUpperCase(), pad, cursorY, kSize, kSize * 0.15, 'left');
        cursorY += kSize + 18;
      }

      if (title) {
        let titleFs = Math.min(84, Math.round(h * 0.21));
        ctx.font = `800 ${titleFs}px ${DISPLAY_FONT_STACK}`;
        const measured = measureTrackedTextWidth(ctx, title, titleFs, -titleFs * 0.04);
        if (measured > contentW && measured > 0) {
          titleFs = Math.max(28, Math.floor(titleFs * (contentW / measured)));
          ctx.font = `800 ${titleFs}px ${DISPLAY_FONT_STACK}`;
        }
        ctx.fillStyle = isLightInk ? 'rgba(255,255,255,0.97)' : 'rgba(15,15,20,0.94)';
        drawTrackedText(ctx, title, pad, cursorY, titleFs, -titleFs * 0.04, 'left');
        cursorY += titleFs + 16;
      }

      if (subtitle) {
        const subFs = 26;
        ctx.font = `500 ${subFs}px ${TEXT_FONT_STACK}`;
        ctx.fillStyle = isLightInk ? 'rgba(244,244,245,0.82)' : 'rgba(24,24,30,0.75)';
        ctx.textAlign = 'left';
        ctx.fillText(subtitle, pad, cursorY, contentW);
      }

      if (pills && pills.length > 0) {
        const pillFs = 18;
        const pillH = 42;
        const pillPadX = 20;
        const pillGap = 12;
        const pillY = h - pad - pillH;
        let px = pad;
        ctx.font = `600 ${pillFs}px ${TEXT_FONT_STACK}`;
        ctx.textBaseline = 'middle';
        for (const label of pills) {
          const textW = safeMeasureWidth(ctx, label, pillFs);
          const pillW = textW + pillPadX * 2;
          if (px + pillW > w - pad + 4) break;
          traceRoundedRect(ctx, px, pillY, pillW, pillH, pillH * 0.5);
          ctx.fillStyle = isLightInk ? 'rgba(255,255,255,0.12)' : 'rgba(18,18,24,0.08)';
          ctx.fill();
          ctx.strokeStyle = isLightInk ? 'rgba(255,255,255,0.26)' : 'rgba(18,18,24,0.16)';
          ctx.lineWidth = 1.25;
          ctx.stroke();
          ctx.fillStyle = isLightInk ? '#FFFFFF' : '#18181B';
          ctx.textAlign = 'center';
          ctx.fillText(label, px + pillW * 0.5, pillY + pillH * 0.5 + 0.5);
          px += pillW + pillGap;
        }
      }

      ctx.restore();
      return;
    }

    // Precision machined corner registration dots
    const dotOffset = inset + Math.round(minDim * 0.044);
    const dotColor = isLightInk ? 'rgba(255,255,255,0.34)' : 'rgba(18,18,24,0.30)';
    const corners: Array<[number, number]> = [
      [dotOffset, dotOffset],
      [w - dotOffset, dotOffset],
      [dotOffset, h - dotOffset],
      [w - dotOffset, h - dotOffset],
    ];
    for (const [dx, dy] of corners) {
      ctx.beginPath();
      ctx.arc(dx, dy, 2.6, 0, Math.PI * 2);
      ctx.fillStyle = dotColor;
      ctx.fill();
    }

    // Glowing geometric GPU chip emblem
    const hasCopy = Boolean(kicker || title || subtitle);
    const emblemSize = minDim * (hasCopy ? 0.145 : 0.22);
    const emblemCx = w * 0.5;
    const emblemCy = hasCopy ? h * 0.275 : h * 0.48;

    // Soft luminous halo behind accent core
    const glowR = emblemSize * 0.72;
    const glow = ctx.createRadialGradient(emblemCx, emblemCy, emblemSize * 0.08, emblemCx, emblemCy, glowR);
    glow.addColorStop(0, hexToRgba(accent, 0.42));
    glow.addColorStop(0.55, hexToRgba(accent, 0.14));
    glow.addColorStop(1, hexToRgba(accent, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(emblemCx, emblemCy, glowR, 0, Math.PI * 2);
    ctx.fill();

    // Outer silicon die frame
    traceRoundedRect(
      ctx,
      emblemCx - emblemSize * 0.5,
      emblemCy - emblemSize * 0.5,
      emblemSize,
      emblemSize,
      emblemSize * 0.24
    );
    ctx.strokeStyle = isLightInk ? 'rgba(255,255,255,0.58)' : 'rgba(18,18,24,0.52)';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Inner precision bezel around core
    const midSize = emblemSize * 0.72;
    traceRoundedRect(
      ctx,
      emblemCx - midSize * 0.5,
      emblemCy - midSize * 0.5,
      midSize,
      midSize,
      midSize * 0.22
    );
    ctx.strokeStyle = isLightInk ? 'rgba(255,255,255,0.22)' : 'rgba(18,18,24,0.20)';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    // Micro die pins around emblem
    const pinLen = Math.max(8, emblemSize * 0.13);
    ctx.strokeStyle = isLightInk ? 'rgba(255,255,255,0.40)' : 'rgba(18,18,24,0.36)';
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    for (let i = -1; i <= 1; i++) {
      const offset = i * emblemSize * 0.24;
      ctx.beginPath();
      // Top & bottom pins
      ctx.moveTo(emblemCx + offset, emblemCy - emblemSize * 0.5);
      ctx.lineTo(emblemCx + offset, emblemCy - emblemSize * 0.5 - pinLen);
      ctx.moveTo(emblemCx + offset, emblemCy + emblemSize * 0.5);
      ctx.lineTo(emblemCx + offset, emblemCy + emblemSize * 0.5 + pinLen);
      // Left & right pins
      ctx.moveTo(emblemCx - emblemSize * 0.5, emblemCy + offset);
      ctx.lineTo(emblemCx - emblemSize * 0.5 - pinLen, emblemCy + offset);
      ctx.moveTo(emblemCx + emblemSize * 0.5, emblemCy + offset);
      ctx.lineTo(emblemCx + emblemSize * 0.5 + pinLen, emblemCy + offset);
      ctx.stroke();
    }

    // Luminous accent die core
    const coreSize = emblemSize * 0.44;
    traceRoundedRect(
      ctx,
      emblemCx - coreSize * 0.5,
      emblemCy - coreSize * 0.5,
      coreSize,
      coreSize,
      coreSize * 0.25
    );
    ctx.fillStyle = accent;
    ctx.fill();

    // Subtle specular glint inside the die core
    ctx.beginPath();
    ctx.arc(emblemCx - coreSize * 0.16, emblemCy - coreSize * 0.16, coreSize * 0.11, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.fill();

    ctx.textBaseline = 'middle';

    // Bold tracked kicker
    if (kicker) {
      const kSize = Math.max(14, Math.round(minDim * 0.034));
      ctx.font = `700 ${kSize}px ${TEXT_FONT_STACK}`;
      ctx.fillStyle = accent;
      drawTrackedText(ctx, kicker.toUpperCase(), w * 0.5, h * 0.435, kSize, kSize * 0.2, 'center');
    }

    // Crisp giant hero title (auto-fit)
    if (title) {
      let titleFs = Math.min(88, Math.round(w * 0.168));
      ctx.font = `800 ${titleFs}px ${DISPLAY_FONT_STACK}`;
      const maxTitleW = w * 0.78;
      const measured = measureTrackedTextWidth(ctx, title, titleFs, -titleFs * 0.04);
      if (measured > maxTitleW && measured > 0) {
        titleFs = Math.max(28, Math.floor(titleFs * (maxTitleW / measured)));
        ctx.font = `800 ${titleFs}px ${DISPLAY_FONT_STACK}`;
      }
      ctx.fillStyle = isLightInk ? 'rgba(255,255,255,0.96)' : 'rgba(15,15,20,0.94)';
      drawTrackedText(ctx, title, w * 0.5, h * 0.57, titleFs, -titleFs * 0.04, 'center');
    }

    // Crisp etched subtitle
    if (subtitle) {
      const subFs = Math.max(16, Math.round(minDim * 0.042));
      ctx.font = `600 ${subFs}px ${TEXT_FONT_STACK}`;
      ctx.fillStyle = isLightInk ? 'rgba(255,255,255,0.74)' : 'rgba(24,24,30,0.74)';
      drawTrackedText(ctx, subtitle, w * 0.5, h * 0.715, subFs, 0.2, 'center');
    }

    // Glowing bottom accent bar
    const stripW = w * 0.30;
    const stripH = 4.5;
    const stripX = (w - stripW) * 0.5;
    const stripY = h - inset - Math.round(minDim * 0.052);
    const barGlow = ctx.createLinearGradient(stripX, stripY, stripX + stripW, stripY);
    barGlow.addColorStop(0, hexToRgba(accent, 0));
    barGlow.addColorStop(0.2, hexToRgba(accent, 0.35));
    barGlow.addColorStop(0.5, hexToRgba(accent, 0.5));
    barGlow.addColorStop(0.8, hexToRgba(accent, 0.35));
    barGlow.addColorStop(1, hexToRgba(accent, 0));
    traceRoundedRect(ctx, stripX - 10, stripY - 4, stripW + 20, stripH + 8, 6);
    ctx.fillStyle = barGlow;
    ctx.fill();

    traceRoundedRect(ctx, stripX, stripY, stripW, stripH, stripH * 0.5);
    ctx.fillStyle = accent;
    ctx.fill();

    ctx.restore();
  }
}

/**
 * Packs `LiquidGlass3D` uniforms into a 384-byte (`96`-float) 16-byte-aligned `Float32Array`
 * matching `LIQUID_GLASS_3D_WGSL`'s `LiquidGlassUniforms` struct.
 */
export function packLiquidGlassUniforms(params: PackLiquidGlassUniformsParams): Float32Array {
  const { node, invVP, invModel, model, cameraPos, time } = params;
  const VP = params.VP ?? mat4Invert(invVP);
  const useLive = params.useLive === true;
  const evalNum = (p: Prop<number>) => (useLive ? p.value : p.at(time));

  const w = Math.max(2, params.width ?? evalNum(node.width));
  const h = Math.max(2, params.height ?? evalNum(node.height));
  const halfW = w * 0.5;
  const halfH = h * 0.5;
  const depthVal = clamp(evalNum(node.depth), 4, 400);
  const halfD = depthVal * 0.5;

  const bevel = clamp(node.bevel, 1, Math.min(halfW * 0.45, halfH * 0.45, halfD * 0.92));
  const effCornerR = Math.min(node.cornerRadius, Math.min(w, h) * 0.17);
  const cornerRadius = clamp(effCornerR, bevel + 1, Math.max(bevel + 1, Math.min(halfW, halfH) - 1));

  const baseMatIdx = LIQUID_GLASS_MATERIAL_INDEX[node.material] ?? 0;
  const baseDefaults = getLiquidGlassMaterialDefaults(node.material);
  const matIdx = Math.round(clamp(evalNum(node.materialIndex), 0, MATERIAL_BY_INDEX.length - 1));
  const swapped = matIdx !== baseMatIdx;
  const activeMat = getLiquidGlassMaterialByIndex(matIdx);
  const activeDefaults = getLiquidGlassMaterialDefaults(activeMat);

  const rawIor = evalNum(node.ior);
  const rawDispersion = evalNum(node.dispersion);
  const rawFrost = evalNum(node.frost);
  const ior = clamp(
    swapped && Math.abs(rawIor - node.ior.initial) < 1e-6 ? activeDefaults.ior : rawIor,
    1.05,
    2.2
  );
  const dispersion = clamp(
    swapped && Math.abs(rawDispersion - node.dispersion.initial) < 1e-6
      ? activeDefaults.dispersion
      : rawDispersion,
    0,
    1
  );
  const frost = clamp(
    swapped && Math.abs(rawFrost - node.frost.initial) < 1e-6 ? activeDefaults.frost : rawFrost,
    0,
    1
  );
  const refractionStrength = clamp(
    swapped ? activeDefaults.refractionStrength : node.refractionStrength,
    0,
    2
  );
  const saturation = clamp(swapped ? activeDefaults.saturation : node.saturation, 0.2, 2.5);
  const tintStrength = clamp(swapped ? activeDefaults.tintStrength : node.tintStrength, 0, 1);
  const activeTint = swapped ? activeDefaults.tint : node.tint;
  const activeLayout = node.getActiveLayout(time, useLive);
  const specimenMode = activeLayout === 'specimen' || activeLayout === 'none' ? 1 : 0;
  const cushion = clamp(
    swapped && Math.abs(node.cushion - baseDefaults.cushion) < 1e-6
      ? activeDefaults.cushion
      : node.cushion,
    0,
    1
  );
  const baseDefaultOpticsMode: LiquidGlassOpticsMode = baseMatIdx >= 4 ? 'raytrace' : 'fast';
  const activeOpticsMode: LiquidGlassOpticsMode =
    swapped && node.opticsMode === baseDefaultOpticsMode
      ? matIdx >= 4
        ? 'raytrace'
        : 'fast'
      : node.opticsMode;
  const opticsModeIdx = LIQUID_GLASS_OPTICS_MODE_INDEX[activeOpticsMode] ?? 0;
  const pathSamples = Math.round(clamp(node.pathSamples, 1, 12));
  const rayBounces = Math.round(clamp(node.rayBounces, 1, 4));
  const refractDistance = clamp(node.refractDistance, 20, 1200);

  const opacity = clamp(params.opacity ?? evalNum(node.opacity), 0, 1);
  const emissiveGain = Math.max(
    0.1,
    params.emissiveGain ?? 1 + Math.max(0, evalNum(node.emissive)) + Math.max(0, evalNum(node.bloomBoost)) * 0.85
  );

  const [tr, tg, tb] = parseHexRgb01(activeTint);
  const [ar, ag, ab] = parseHexRgb01(node.accent);

  const out = new Float32Array(LIQUID_GLASS_UNIFORM_FLOATS);
  out.set(invVP, 0);
  out.set(invModel, 16);
  out.set(model, 32);

  // camPosTime
  out[48] = Number.isFinite(cameraPos[0]) ? cameraPos[0] : 0;
  out[49] = Number.isFinite(cameraPos[1]) ? cameraPos[1] : 0;
  out[50] = Number.isFinite(cameraPos[2]) ? cameraPos[2] : 1000;
  out[51] = Number.isFinite(time) ? time : 0;

  // boxDims
  out[52] = halfW;
  out[53] = halfH;
  out[54] = halfD;
  out[55] = cornerRadius;

  // optics0
  out[56] = bevel;
  out[57] = ior;
  out[58] = dispersion;
  out[59] = frost;

  // optics1
  out[60] = refractionStrength;
  out[61] = opacity;
  out[62] = emissiveGain;
  out[63] = matIdx;

  // tintRgba
  out[64] = srgbChannelToLinear(tr);
  out[65] = srgbChannelToLinear(tg);
  out[66] = srgbChannelToLinear(tb);
  out[67] = params.frameIndex ?? 0;

  // accentRgba
  out[68] = srgbChannelToLinear(ar);
  out[69] = srgbChannelToLinear(ag);
  out[70] = srgbChannelToLinear(ab);
  out[71] = Math.max(0.1, Number.isFinite(params.viewportAspect ?? 16 / 9) ? (params.viewportAspect ?? 16 / 9) : 16 / 9);

  // optics2
  out[72] = saturation;
  out[73] = tintStrength;
  out[74] = specimenMode;
  out[75] = cushion;

  // optics3
  out[76] = opticsModeIdx;
  out[77] = pathSamples;
  out[78] = rayBounces;
  out[79] = refractDistance;

  // VP
  out.set(VP, 80);

  // quality: (mobileTier, 0, 0, 0)
  out[96] = params.mobileQuality ? 1 : 0;
  out[97] = 0;
  out[98] = 0;
  out[99] = 0;

  return out;
}
