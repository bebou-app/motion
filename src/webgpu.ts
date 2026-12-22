/**
 * V7 WebGPU Optical, Game-GPU & Anime-Film Pipeline for bebou-motion.
 *
 * Pure single-pass WGSL shader supporting:
 *  - True 3D perspective stage ray-plane homography + 2-tier analytical floor shadows + glass rim
 *  - 25-tap IGN-jittered shutter motion blur + velocity-coupled chromatic dispersion
 *  - 4 optical bokeh kernels: circle, 6-blade hex, 2:1 anamorphic oval, horizontal tilt-shift band
 *  - Game-GPU styles:
 *      · `hd2d`       — Crisp hi-bit pixels + tilt-shift miniature diorama bokeh + volumetric god rays + HDR bloom
 *      · `crt16`      — 16-bit color grid + Sony PVM RGB phosphor aperture grille + 240p scanlines + barrel curve
 *      · `gothic16`   — Dark baroque 16-bit pixels + crushed obsidian shadows + crimson/gold ember bloom + light shafts
 *      · `indiePixel` — Crisp modern hi-bit pixel art + jewel-tone vibrance + magic particle bloom
 *      · `pixel16`, `pico8`, `gameboy` — Classic retro hardware palettes + 4x4 Bayer dithering
 *  - Anime & Stylized Game styles:
 *      · `cel90s`     — 1995 35mm Eastman cel film transfer: red/amber film-base halation + 35mm grain + cel ink
 *      · `manhwa`     — Modern Korean webtoon action: crushed ink blacks + electric cyan/violet aura + speed chroma
 *      · `olympus`    — Graphic-novel painterly roguelike: heavy pitch-black ink shadow crush + molten vermilion rim
 *      · `anime`, `animeNoir` — Modern cel-shading + Sobel ink + Shinkai warm halation
 *
 * Strictly uses `textureSampleLevel(..., 0.0)` everywhere for WGSL uniformity compliance.
 */

import type {
  BokehShape,
  ColorGrade,
  HalationTint,
  MotionScene,
  PixelPalette,
  ShaderConfig,
  ShaderCue,
  ShaderPreset,
  ToneMapMode,
} from './types.js';

export interface OpticalUniforms {
  blurX: number;
  blurY: number;
  blurZoom: number;
  blurRot: number;
  tiltX: number;
  tiltY: number;
  focusBlur: number;
  dof: number;
  focusX: number;
  focusY: number;
  chromatic: number;
  vignette: number;
  clarity: number;
  specular: number;
  frameIndex: number;
  aspect: number;
  bgR: number;
  bgG: number;
  bgB: number;
  bokehShape: number; // 0 circle, 1 hex, 2 anamorphic, 3 tiltShift
  texelW: number;
  texelH: number;
  bloom: number;
  grain: number;
  lensDistortion: number;
  scanlines: number;
  gradeMode: number; // 0 neutral, 1 warm, 2 cool, 3 mono
  pixelSize: number; // 0 off, 2..12 px
  pixelColors: number; // color steps per channel
  pixelDither: number; // 0..1 Bayer 4x4 dither
  pixelPalette: number; // 0 none, 1 snes, 2 pico8, 3 gameboy, 4 amber
  pixelOutline: number; // 0..1 dark pixel outline
  animeInk: number; // 0..1 Sobel cel linework
  animeBands: number; // 0 off, 3..8 cel steps
  animeHalation: number; // 0..1 atmospheric / film / energy halation
  animeVibrance: number; // 0..1 cel vibrance + shadow temp shift
  godRays: number; // 0..1 volumetric diagonal light shafts
  crtMask: number; // 0..1 Sony PVM RGB phosphor aperture grille
  shadowInk: number; // 0..1 graphic-novel / gothic ink shadow crush
  halationTint: number; // 0 warm, 1 crimson (90s film), 2 cyan (manhwa), 3 vermilion (underworld)
  hdr?: number; // 1 = linear rgba16float HDR stage, 0 = legacy sRGB
  toneMap?: number; // 0 = none, 1 = agx, 2 = aces
  bloomThreshold?: number; // soft-knee linear bloom threshold (default 0.78)
  bloomRadius?: number; // Dual-Kawase spread multiplier (default 1.0)
}

export const TONE_MAP_INDEX: Record<ToneMapMode, number> = {
  none: 0,
  agx: 1,
  aces: 2,
};

export const BOKEH_SHAPE_INDEX: Record<BokehShape, number> = {
  circle: 0,
  hex: 1,
  anamorphic: 2,
  tiltShift: 3,
};

export const COLOR_GRADE_INDEX: Record<ColorGrade, number> = {
  neutral: 0,
  warm: 1,
  cool: 2,
  mono: 3,
};

export const PIXEL_PALETTE_INDEX: Record<PixelPalette, number> = {
  none: 0,
  snes: 1,
  pico8: 2,
  gameboy: 3,
  amber: 4,
};

export const HALATION_TINT_INDEX: Record<HalationTint, number> = {
  warm: 0,
  crimson: 1,
  cyan: 2,
  vermilion: 3,
};

const ZERO_STYLE = {
  hdr: true,
  toneMap: 'agx' as ToneMapMode,
  bloomThreshold: 0.94,
  bloomRadius: 1.0,
  pixelSize: 0,
  pixelColors: 10,
  pixelDither: 0,
  pixelPalette: 'none' as PixelPalette,
  pixelOutline: 0,
  animeInk: 0,
  animeBands: 0,
  animeHalation: 0,
  animeVibrance: 0,
  godRays: 0,
  crtMask: 0,
  shadowInk: 0,
  halationTint: 'warm' as HalationTint,
};

export type ResolvedShaderConfig = Required<Omit<ShaderConfig, 'presets'>> & {
  presets: ShaderPreset[];
};

type PresetBaseEntry = Required<Omit<ShaderConfig, 'presets'>>;

const SHADER_PRESET_BASE: Record<ShaderPreset, PresetBaseEntry> = {
    clean: {
      ...ZERO_STYLE,
      preset: 'clean',
      bokehShape: 'circle',
      chromatic: 0,
      dof: 0,
      bloom: 0,
      grain: 0,
      lensDistortion: 0,
      scanlines: 0,
      grade: 'neutral',
      vignette: 0,
      clarity: 0.12,
      inertialTilt: 0,
      specular: 0,
    },
    studio: {
      ...ZERO_STYLE,
      preset: 'studio',
      bokehShape: 'circle',
      chromatic: 0.16,
      dof: 0.14,
      bloom: 0.08,
      grain: 0,
      lensDistortion: 0,
      scanlines: 0,
      grade: 'neutral',
      vignette: 0.05,
      clarity: 0.2,
      inertialTilt: 0.9,
      specular: 0.55,
    },
    cinema: {
      ...ZERO_STYLE,
      preset: 'cinema',
      bokehShape: 'hex',
      chromatic: 0.34,
      dof: 0.38,
      bloom: 0.28,
      grain: 0.12,
      lensDistortion: 0.025,
      scanlines: 0,
      grade: 'neutral',
      vignette: 0.11,
      clarity: 0.24,
      inertialTilt: 1.65,
      specular: 0.9,
    },
    crt16: {
      ...ZERO_STYLE,
      preset: 'crt16',
      bokehShape: 'circle',
      chromatic: 0.28,
      dof: 0,
      bloom: 0.5,
      grain: 0.1,
      lensDistortion: 0.12,
      scanlines: 0.86,
      grade: 'warm',
      vignette: 0.24,
      clarity: 0.12,
      inertialTilt: 0,
      specular: 0.25,
      pixelSize: 3,
      pixelColors: 10,
      pixelDither: 0.58,
      pixelPalette: 'snes',
      pixelOutline: 0.24,
      crtMask: 0.88,
    },
};

export const ALL_SHADER_PRESETS = Object.keys(SHADER_PRESET_BASE) as ShaderPreset[];

/**
 * Parses a CLI or shorthand shader spec like `"hd2d"`, `"hd2d+crt16"`, or `"hd2d,tiltShift,retro"`.
 */
export function parseShaderPresetSpec(spec: string): ShaderConfig {
  const parts = spec
    .split(/[+,]/)
    .map((s) => s.trim())
    .filter((s): s is ShaderPreset => s in SHADER_PRESET_BASE);
  const unique = Array.from(new Set(parts));
  if (unique.length === 0) return { preset: 'studio' };
  if (unique.length === 1) return { preset: unique[0] };
  return { preset: unique[0], presets: unique };
}

function mergePresetNonDestructive(acc: PresetBaseEntry, next: PresetBaseEntry): PresetBaseEntry {
  const nextHasPixel = next.pixelSize > 0;
  const accHasPixel = acc.pixelSize > 0;
  return {
    preset: acc.preset,
    hdr: acc.hdr && next.hdr,
    toneMap: next.toneMap !== 'agx' ? next.toneMap : acc.toneMap,
    bloomThreshold: Math.min(acc.bloomThreshold, next.bloomThreshold),
    bloomRadius: Math.max(acc.bloomRadius, next.bloomRadius),
    bokehShape: next.bokehShape !== 'circle' ? next.bokehShape : acc.bokehShape,
    chromatic: Math.max(acc.chromatic, next.chromatic),
    dof: Math.max(acc.dof, next.dof),
    bloom: Math.max(acc.bloom, next.bloom),
    grain: Math.max(acc.grain, next.grain),
    lensDistortion:
      Math.abs(next.lensDistortion) > Math.abs(acc.lensDistortion)
        ? next.lensDistortion
        : acc.lensDistortion,
    scanlines: Math.max(acc.scanlines, next.scanlines),
    grade: next.grade !== 'neutral' ? next.grade : acc.grade,
    vignette: Math.max(acc.vignette, next.vignette),
    clarity: Math.max(acc.clarity, next.clarity),
    inertialTilt: Math.max(acc.inertialTilt, next.inertialTilt),
    specular: Math.max(acc.specular, next.specular),
    pixelSize: nextHasPixel
      ? accHasPixel
        ? Math.min(acc.pixelSize, next.pixelSize)
        : next.pixelSize
      : acc.pixelSize,
    pixelColors: nextHasPixel
      ? accHasPixel
        ? Math.min(acc.pixelColors, next.pixelColors)
        : next.pixelColors
      : acc.pixelColors,
    pixelDither: Math.max(acc.pixelDither, next.pixelDither),
    pixelPalette: next.pixelPalette !== 'none' ? next.pixelPalette : acc.pixelPalette,
    pixelOutline: Math.max(acc.pixelOutline, next.pixelOutline),
    animeInk: Math.max(acc.animeInk, next.animeInk),
    animeBands:
      next.animeBands > 0
        ? acc.animeBands > 0
          ? Math.min(acc.animeBands, next.animeBands)
          : next.animeBands
        : acc.animeBands,
    animeHalation: Math.max(acc.animeHalation, next.animeHalation),
    animeVibrance: Math.max(acc.animeVibrance, next.animeVibrance),
    godRays: Math.max(acc.godRays, next.godRays),
    crtMask: Math.max(acc.crtMask, next.crtMask),
    shadowInk: Math.max(acc.shadowInk, next.shadowInk),
    halationTint: next.halationTint !== 'warm' ? next.halationTint : acc.halationTint,
  };
}

export function resolveShaderPreset(cfg?: ShaderConfig): ResolvedShaderConfig {
  const rawList: ShaderPreset[] = [];
  if (cfg?.preset && cfg.preset in SHADER_PRESET_BASE) rawList.push(cfg.preset);
  if (Array.isArray(cfg?.presets)) {
    for (const p of cfg.presets) {
      if (p in SHADER_PRESET_BASE && !rawList.includes(p)) rawList.push(p);
    }
  }
  const presets: ShaderPreset[] = rawList.length > 0 ? rawList : ['studio'];
  let b: PresetBaseEntry = { ...SHADER_PRESET_BASE[presets[0]] };
  for (let i = 1; i < presets.length; i++) {
    b = mergePresetNonDestructive(b, SHADER_PRESET_BASE[presets[i]]);
  }

  const hdr = cfg?.hdr ?? b.hdr;
  return {
    preset: presets[0],
    presets,
    hdr,
    toneMap: cfg?.toneMap ?? (hdr ? b.toneMap : 'none'),
    bloomThreshold: cfg?.bloomThreshold ?? b.bloomThreshold,
    bloomRadius: cfg?.bloomRadius ?? b.bloomRadius,
    bokehShape: cfg?.bokehShape ?? b.bokehShape,
    chromatic: cfg?.chromatic ?? b.chromatic,
    dof: cfg?.dof ?? b.dof,
    bloom: cfg?.bloom ?? b.bloom,
    grain: cfg?.grain ?? b.grain,
    lensDistortion: cfg?.lensDistortion ?? b.lensDistortion,
    scanlines: cfg?.scanlines ?? b.scanlines,
    grade: cfg?.grade ?? b.grade,
    vignette: cfg?.vignette ?? b.vignette,
    clarity: cfg?.clarity ?? b.clarity,
    inertialTilt: cfg?.inertialTilt ?? b.inertialTilt,
    specular: cfg?.specular ?? b.specular,
    pixelSize: cfg?.pixelSize ?? b.pixelSize,
    pixelColors: cfg?.pixelColors ?? b.pixelColors,
    pixelDither: cfg?.pixelDither ?? b.pixelDither,
    pixelPalette: cfg?.pixelPalette ?? b.pixelPalette,
    pixelOutline: cfg?.pixelOutline ?? b.pixelOutline,
    animeInk: cfg?.animeInk ?? b.animeInk,
    animeBands: cfg?.animeBands ?? b.animeBands,
    animeHalation: cfg?.animeHalation ?? b.animeHalation,
    animeVibrance: cfg?.animeVibrance ?? b.animeVibrance,
    godRays: cfg?.godRays ?? b.godRays,
    crtMask: cfg?.crtMask ?? b.crtMask,
    shadowInk: cfg?.shadowInk ?? b.shadowInk,
    halationTint: cfg?.halationTint ?? b.halationTint,
  };
}

function mixNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function interpolateResolvedShader(
  a: ResolvedShaderConfig,
  b: ResolvedShaderConfig,
  alpha: number
): ResolvedShaderConfig {
  const t = Math.max(0, Math.min(1, alpha));
  const useB = t >= 0.5;
  return {
    preset: useB ? b.preset : a.preset,
    presets: useB ? b.presets : a.presets,
    hdr: useB ? b.hdr : a.hdr,
    toneMap: useB ? b.toneMap : a.toneMap,
    bloomThreshold: mixNum(a.bloomThreshold, b.bloomThreshold, t),
    bloomRadius: mixNum(a.bloomRadius, b.bloomRadius, t),
    bokehShape: useB ? b.bokehShape : a.bokehShape,
    chromatic: mixNum(a.chromatic, b.chromatic, t),
    dof: mixNum(a.dof, b.dof, t),
    bloom: mixNum(a.bloom, b.bloom, t),
    grain: mixNum(a.grain, b.grain, t),
    lensDistortion: mixNum(a.lensDistortion, b.lensDistortion, t),
    scanlines: mixNum(a.scanlines, b.scanlines, t),
    grade: useB ? b.grade : a.grade,
    vignette: mixNum(a.vignette, b.vignette, t),
    clarity: mixNum(a.clarity, b.clarity, t),
    inertialTilt: mixNum(a.inertialTilt, b.inertialTilt, t),
    specular: mixNum(a.specular, b.specular, t),
    pixelSize: mixNum(a.pixelSize, b.pixelSize, t),
    pixelColors: Math.round(mixNum(a.pixelColors, b.pixelColors, t)),
    pixelDither: mixNum(a.pixelDither, b.pixelDither, t),
    pixelPalette: useB ? b.pixelPalette : a.pixelPalette,
    pixelOutline: mixNum(a.pixelOutline, b.pixelOutline, t),
    animeInk: mixNum(a.animeInk, b.animeInk, t),
    animeBands: Math.round(mixNum(a.animeBands, b.animeBands, t)),
    animeHalation: mixNum(a.animeHalation, b.animeHalation, t),
    animeVibrance: mixNum(a.animeVibrance, b.animeVibrance, t),
    godRays: mixNum(a.godRays, b.godRays, t),
    crtMask: mixNum(a.crtMask, b.crtMask, t),
    shadowInk: mixNum(a.shadowInk, b.shadowInk, t),
    halationTint: useB ? b.halationTint : a.halationTint,
  };
}

function hasExplicitPresetSelection(cfg?: ShaderConfig): boolean {
  return Boolean(cfg?.preset || (Array.isArray(cfg?.presets) && cfg.presets.length > 0));
}

/**
 * Resolves the active WebGPU shader and backdrop for a scene at timestamp `tSec`,
 * honoring `shaderCues` (with optional smooth `fade` crossfades) and explicit runtime overrides.
 */
export function resolveSceneShaderAtTime(
  scene: MotionScene,
  tSec: number,
  override?: ShaderConfig
): { shader: ResolvedShaderConfig; background: string; cueLabel?: string } {
  const cues = scene.shaderCues;
  let activeCue: ShaderCue | undefined;
  let prevCue: ShaderCue | undefined;

  if (Array.isArray(cues) && cues.length > 0) {
    const ordered = [...cues].sort((a, b) => a.start - b.start);
    for (let i = 0; i < ordered.length; i++) {
      const c = ordered[i];
      if (tSec >= c.start && (c.end === undefined || tSec < c.end)) {
        prevCue = i > 0 ? ordered[i - 1] : undefined;
        activeCue = c;
      }
    }
  }

  const background = activeCue?.background ?? scene.background;

  // Explicit preset/presets override (e.g. Studio multi-preset picker or CLI `--shader`)
  if (override && hasExplicitPresetSelection(override)) {
    return {
      shader: resolveShaderPreset(override),
      background,
      cueLabel: activeCue?.label,
    };
  }

  if (activeCue) {
    const cueCfg: ShaderConfig = override ? { ...activeCue, ...override } : activeCue;
    const targetResolved = resolveShaderPreset(cueCfg);
    if (activeCue.fade && activeCue.fade > 0 && tSec < activeCue.start + activeCue.fade) {
      const fromResolved = resolveShaderPreset(prevCue ?? scene.shader);
      const alpha = (tSec - activeCue.start) / activeCue.fade;
      return {
        shader: interpolateResolvedShader(fromResolved, targetResolved, alpha),
        background,
        cueLabel: activeCue.label,
      };
    }
    return {
      shader: targetResolved,
      background,
      cueLabel: activeCue.label,
    };
  }

  return {
    shader: resolveShaderPreset(override ? { ...scene.shader, ...override } : scene.shader),
    background,
  };
}

export function parseHexRgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) / 255,
      parseInt(clean[1] + clean[1], 16) / 255,
      parseInt(clean[2] + clean[2], 16) / 255,
    ];
  }
  if (clean.length >= 6) {
    return [
      parseInt(clean.slice(0, 2), 16) / 255,
      parseInt(clean.slice(2, 4), 16) / 255,
      parseInt(clean.slice(4, 6), 16) / 255,
    ];
  }
  return [0.96, 0.96, 0.97];
}

export function srgbChannelToLinear(c: number): number {
  const x = Math.max(0, Math.min(1, c));
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}

export function linearChannelToSrgb(c: number): number {
  const x = Math.max(0, Math.min(1, c));
  return x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}

/**
 * Luminance-weighted perceptual alpha mapping for sRGB-authored transparent overlays
 * composited onto a linear `rgba16float` HDR stage. Preserves exact identity for a=0, a=1,
 * frosted white-on-dark (`rgba(255,255,255,0.085)` -> sRGB ~22), and dark-on-light scrims.
 */
export function perceptualLinearAlpha(rSrgb: number, gSrgb: number, bSrgb: number, a: number): number {
  const alpha = Math.max(0, Math.min(1, a));
  const l = 0.2126 * Math.max(0, Math.min(1, rSrgb)) + 0.7152 * Math.max(0, Math.min(1, gSrgb)) + 0.0722 * Math.max(0, Math.min(1, bSrgb));
  const aDark = 1 - srgbChannelToLinear(1 - alpha);
  const aLight = srgbChannelToLinear(alpha);
  return aDark + (aLight - aDark) * l;
}

/**
 * Pure reference implementation of the WGSL midtone-preserving AgX / ACES highlight rolloff.
 * Guarantees exact preservation of all SDR colors & pure white `#FFFFFF` (`max(r,g,b) <= 1.0`)
 * while smoothly desaturating `> 1.0` linear HDR peaks along the AgX or ACES chromaticity path.
 */
export function applyMidtonePreservingToneMap(
  r: number,
  g: number,
  b: number,
  mode: ToneMapMode = 'agx'
): [number, number, number] {
  const cr = Math.max(0, r);
  const cg = Math.max(0, g);
  const cb = Math.max(0, b);
  const maxC = Math.max(cr, cg, cb);
  if (mode === 'none' || maxC <= 1.0) {
    return [Math.min(1, cr), Math.min(1, cg), Math.min(1, cb)];
  }
  const excess = maxC - 1.0;
  const nr = cr / maxC;
  const ng = cg / maxC;
  const nb = cb / maxC;

  if (mode === 'agx') {
    const rr = 0.84247906 * cr + 0.0784336 * cg + 0.07922375 * cb;
    const rg = 0.04232824 * cr + 0.87846864 * cg + 0.07916613 * cb;
    const rb = 0.04237565 * cr + 0.0784336 * cg + 0.87914297 * cb;
    const rMax = Math.max(rr, rg, rb, 1e-5);
    const insetBlend = 1 - Math.exp(-excess * 0.72);
    const hr = nr + (rr / rMax - nr) * insetBlend;
    const hg = ng + (rg / rMax - ng) * insetBlend;
    const hb = nb + (rb / rMax - nb) * insetBlend;
    const whiteMix = 1 - Math.exp(-excess * 0.44);
    return [
      Math.min(1, Math.max(0, hr + (1 - hr) * whiteMix)),
      Math.min(1, Math.max(0, hg + (1 - hg) * whiteMix)),
      Math.min(1, Math.max(0, hb + (1 - hb) * whiteMix)),
    ];
  }

  const rr = 0.79 * cr + 0.155 * cg + 0.055 * cb;
  const rg = 0.07 * cr + 0.845 * cg + 0.085 * cb;
  const rb = 0.045 * cr + 0.115 * cg + 0.84 * cb;
  const rMax = Math.max(rr, rg, rb, 1e-5);
  const insetBlend = 1 - Math.exp(-excess * 0.88);
  const hr = nr + (rr / rMax - nr) * insetBlend;
  const hg = ng + (rg / rMax - ng) * insetBlend;
  const hb = nb + (rb / rMax - nb) * insetBlend;
  const whiteMix = 1 - 1 / (1 + excess * 0.62);
  const tWarm = Math.max(0, Math.min(1, (excess - 2.5) / 4.5));
  const smWarm = tWarm * tWarm * (3 - 2 * tWarm);
  const pr = 1.0;
  const pg = 0.992 + (1.0 - 0.992) * smWarm;
  const pb = 0.976 + (1.0 - 0.976) * smWarm;
  return [
    Math.min(1, Math.max(0, hr + (pr - hr) * whiteMix)),
    Math.min(1, Math.max(0, hg + (pg - hg) * whiteMix)),
    Math.min(1, Math.max(0, hb + (pb - hb) * whiteMix)),
  ];
}

const OPTICAL_WGSL = /* wgsl */ `
struct Uniforms {
  u0: vec4<f32>,  // blurX, blurY, blurZoom, blurRot
  u1: vec4<f32>,  // tiltX, tiltY, focusBlur, dof
  u2: vec4<f32>,  // focusX, focusY, chromatic, vignette
  u3: vec4<f32>,  // clarity, specular, frameIndex, aspect
  u4: vec4<f32>,  // bgR, bgG, bgB, bokehShape
  u5: vec4<f32>,  // texelW, texelH, bloom, grain
  u6: vec4<f32>,  // lensDistortion, scanlines, gradeMode, pixelSize
  u7: vec4<f32>,  // pixelColors, pixelDither, pixelPalette, pixelOutline
  u8: vec4<f32>,  // animeInk, animeBands, animeHalation, animeVibrance
  u9: vec4<f32>,  // godRays, crtMask, shadowInk, halationTint
  u10: vec4<f32>, // hdrMode, toneMapMode, bloomThreshold, bloomRadius
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var srcTex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> u: Uniforms;
@group(0) @binding(3) var hudTex: texture_2d<f32>;
@group(0) @binding(4) var bloomTex: texture_2d<f32>;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) idx: u32) -> VsOut {
  var positions = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 3.0, -1.0),
    vec2<f32>(-1.0,  3.0)
  );
  var out: VsOut;
  let p = positions[idx];
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>((p.x + 1.0) * 0.5, (1.0 - p.y) * 0.5);
  return out;
}

fn linearToSrgbOpt(c: vec3<f32>) -> vec3<f32> {
  let x = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  let lo = x * 12.92;
  let hi = 1.055 * pow(x, vec3<f32>(1.0 / 2.4)) - vec3<f32>(0.055);
  return select(lo, hi, x > vec3<f32>(0.0031308));
}

// Midtone-preserving AgX / ACES HDR highlight rolloff:
// - Strictly preserves SDR colors & pure white #FFFFFF (max <= 1.0) without graying light-mode UI
// - Smoothly desaturates >1.0 HDR peaks toward incandescent white with vivid colored skirts
fn applyHighlightToneMap(colIn: vec3<f32>, mode: f32) -> vec3<f32> {
  let col = max(colIn, vec3<f32>(0.0));
  let maxC = max(col.r, max(col.g, col.b));
  if (mode < 0.5 || maxC <= 1.0) {
    return clamp(col, vec3<f32>(0.0), vec3<f32>(1.0));
  }

  let excess = maxC - 1.0;
  let normCol = col / maxC;

  if (mode < 1.5) {
    // AgX inset chromaticity rotation + smooth path-to-white
    let agxInset = mat3x3<f32>(
      vec3<f32>(0.84247906, 0.04232824, 0.04237565),
      vec3<f32>(0.07843360, 0.87846864, 0.07843360),
      vec3<f32>(0.07922375, 0.07916613, 0.87914297)
    );
    let rotRaw = agxInset * col;
    let rotMax = max(rotRaw.r, max(rotRaw.g, rotRaw.b));
    let rotNorm = rotRaw / max(rotMax, 1e-5);
    let insetBlend = 1.0 - exp(-excess * 0.72);
    let huePath = mix(normCol, rotNorm, insetBlend);
    let whiteMix = 1.0 - exp(-excess * 0.44);
    return clamp(mix(huePath, vec3<f32>(1.0, 1.0, 1.0), whiteMix), vec3<f32>(0.0), vec3<f32>(1.0));
  }

  // ACES AP1-inspired chromaticity path-to-white
  let acesInset = mat3x3<f32>(
    vec3<f32>(0.790, 0.070, 0.045),
    vec3<f32>(0.155, 0.845, 0.115),
    vec3<f32>(0.055, 0.085, 0.840)
  );
  let rotRaw = acesInset * col;
  let rotMax = max(rotRaw.r, max(rotRaw.g, rotRaw.b));
  let rotNorm = rotRaw / max(rotMax, 1e-5);
  let insetBlend = 1.0 - exp(-excess * 0.88);
  let huePath = mix(normCol, rotNorm, insetBlend);
  let whiteMix = 1.0 - 1.0 / (1.0 + excess * 0.62);
  let warmPeak = vec3<f32>(1.0, 0.992, 0.976);
  let peakTarget = mix(warmPeak, vec3<f32>(1.0), smoothstep(2.5, 7.0, excess));
  return clamp(mix(huePath, peakTarget, whiteMix), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn encodeStageToSrgb(col: vec3<f32>) -> vec3<f32> {
  if (u.u10.x > 0.5) {
    let mapped = applyHighlightToneMap(col, u.u10.y);
    return linearToSrgbOpt(mapped);
  }
  return clamp(col, vec3<f32>(0.0), vec3<f32>(1.0));
}

fn sampleSrcSrgb(uv: vec2<f32>) -> vec3<f32> {
  let raw = textureSampleLevel(srcTex, samp, uv, 0.0).rgb;
  return encodeStageToSrgb(raw);
}

fn ign(px: vec2<f32>, frame: f32) -> f32 {
  let p = px + vec2<f32>(frame * 5.588238, frame * 2.138923);
  return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
}

fn bayer4(cell: vec2<f32>) -> f32 {
  let x = u32(floor(cell.x)) & 3u;
  let y = u32(floor(cell.y)) & 3u;
  let idx = y * 4u + x;
  var m = array<f32, 16>(
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  return (m[idx] + 0.5) / 16.0 - 0.5;
}

fn sdRoundedBox(p: vec2<f32>, halfSize: vec2<f32>, r: f32) -> f32 {
  let q = abs(p) - halfSize + vec2<f32>(r);
  return length(max(q, vec2<f32>(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

fn applyLensDistortion(uv: vec2<f32>, k: f32) -> vec2<f32> {
  if (abs(k) < 0.001) { return uv; }
  let c = uv - vec2<f32>(0.5);
  let r2 = dot(c, c);
  let norm = 1.0 / (1.0 + k * 0.34);
  return clamp(vec2<f32>(0.5) + c * (1.0 + k * r2) * norm, vec2<f32>(0.0005), vec2<f32>(0.9995));
}

fn mapPico8(col: vec3<f32>) -> vec3<f32> {
  var pal = array<vec3<f32>, 16>(
    vec3<f32>(0.000, 0.000, 0.000),
    vec3<f32>(0.114, 0.169, 0.325),
    vec3<f32>(0.494, 0.145, 0.325),
    vec3<f32>(0.000, 0.529, 0.318),
    vec3<f32>(0.671, 0.322, 0.212),
    vec3<f32>(0.373, 0.341, 0.310),
    vec3<f32>(0.761, 0.765, 0.780),
    vec3<f32>(1.000, 0.945, 0.910),
    vec3<f32>(1.000, 0.000, 0.302),
    vec3<f32>(1.000, 0.639, 0.000),
    vec3<f32>(1.000, 0.925, 0.153),
    vec3<f32>(0.000, 0.894, 0.212),
    vec3<f32>(0.161, 0.678, 1.000),
    vec3<f32>(0.514, 0.463, 0.612),
    vec3<f32>(1.000, 0.467, 0.659),
    vec3<f32>(1.000, 0.800, 0.667)
  );
  var best = pal[0];
  var bestD = 999.0;
  for (var i: i32 = 0; i < 16; i = i + 1) {
    let diff = (col - pal[i]) * vec3<f32>(1.15, 1.35, 0.9);
    let d = dot(diff, diff);
    if (d < bestD) {
      bestD = d;
      best = pal[i];
    }
  }
  return best;
}

fn mapGameBoy(col: vec3<f32>, dither: f32) -> vec3<f32> {
  let l = clamp(dot(col, vec3<f32>(0.299, 0.587, 0.114)) + dither * 0.22, 0.0, 1.0);
  if (l < 0.24) { return vec3<f32>(0.059, 0.220, 0.059); }
  if (l < 0.50) { return vec3<f32>(0.188, 0.384, 0.188); }
  if (l < 0.76) { return vec3<f32>(0.545, 0.675, 0.059); }
  return vec3<f32>(0.608, 0.737, 0.059);
}

fn mapAmber(col: vec3<f32>, dither: f32, levels: f32) -> vec3<f32> {
  let warm = clamp(col * vec3<f32>(1.08, 0.97, 0.80) + vec3<f32>(0.02, 0.01, -0.01), vec3<f32>(0.0), vec3<f32>(1.0));
  let q = max(3.0, levels);
  return clamp(floor((warm + vec3<f32>(dither / q)) * q + 0.5) / q, vec3<f32>(0.0), vec3<f32>(1.0));
}

fn bokehTapOffset(k: i32, radius: f32, baseAngle: f32, shape: f32, aspect: f32) -> vec2<f32> {
  let fk = f32(k);
  let rNorm = sqrt((fk + 0.5) / 16.0);
  let theta = fk * 2.3999632 + baseAngle;
  let aspectScale = vec2<f32>(1.0 / max(0.5, aspect), 1.0);

  if (shape > 0.5 && shape < 1.5) {
    let sector = 1.04719755;
    let a = theta - floor(theta / sector) * sector - 0.52359877;
    let hexR = (0.8660254 / max(0.5, cos(a))) * rNorm * radius;
    return vec2<f32>(cos(theta), sin(theta)) * hexR * aspectScale;
  }
  if (shape > 1.5 && shape < 2.5) {
    return vec2<f32>(cos(theta) * 0.52, sin(theta) * 1.48) * (rNorm * radius) * aspectScale;
  }
  return vec2<f32>(cos(theta), sin(theta)) * (rNorm * radius) * aspectScale;
}

// Graphic-novel & dark-gothic black ink shadow crushing (Underworld Ink / Gothic 16-bit / Manhwa)
fn applyShadowInk(col: vec3<f32>, strength: f32) -> vec3<f32> {
  if (strength < 0.01) { return col; }
  let lum = dot(col, vec3<f32>(0.299, 0.587, 0.114));
  let crush = 1.0 - smoothstep(0.06, 0.25 + strength * 0.10, lum);
  let inkBlack = vec3<f32>(0.028, 0.022, 0.044);
  let crushed = mix(col, inkBlack, crush * strength * 0.92);
  // Subtle S-curve punch in midtones so lit regions pop dramatically against inked shadows
  let midPop = clamp((crushed - vec3<f32>(0.5)) * (1.0 + strength * 0.18) + vec3<f32>(0.5), vec3<f32>(0.0), vec3<f32>(1.0));
  return mix(crushed, midPop, 0.55);
}

// Screen-space volumetric diagonal god rays with organic time-animated sweep & shimmer (6-tap IGN — 4K 120Hz optimized)
fn applyGodRays(col: vec3<f32>, uv: vec2<f32>, noise: f32, amount: f32, isLinear: bool) -> vec3<f32> {
  if (amount < 0.01) { return col; }
  let tSec = u.u3.z / 60.0;
  let sweep = sin(tSec * 0.52) * 0.075 + cos(tSec * 0.27) * 0.03;
  let lightOrigin = vec2<f32>(clamp(u.u2.x * 0.55 + 0.14 + sweep, 0.14, 0.86), 0.05 + sin(tSec * 0.35) * 0.015);
  let toOrigin = uv - lightOrigin;
  let delta = toOrigin * 0.074;
  var curUv = uv - delta * (noise * 0.65);
  var rays = vec3<f32>(0.0);
  var decay = 1.0;

  for (var s: i32 = 0; s < 6; s = s + 1) {
    curUv = curUv - delta;
    let clamped = clamp(curUv, vec2<f32>(0.0005), vec2<f32>(0.9995));
    let rawSamp = textureSampleLevel(srcTex, samp, clamped, 0.0).rgb;
    let sampCol = select(encodeStageToSrgb(rawSamp), max(rawSamp, vec3<f32>(0.0)), isLinear);
    let l = dot(sampCol, vec3<f32>(0.2126, 0.7152, 0.0722));
    let bright = select(smoothstep(0.54, 0.95, l), smoothstep(0.32, 0.95, l), isLinear);
    rays = rays + sampCol * bright * decay;
    decay = decay * 0.78;
  }

  // Animated volumetric shaft modulation so light rays visibly drift and breathe over time
  let rayAngle = atan2(toOrigin.y, toOrigin.x);
  let shaftWave = 0.84 + 0.16 * sin(rayAngle * 13.0 + tSec * 0.9) * cos(length(toOrigin) * 6.5 - tSec * 1.15);
  let rayTint = select(vec3<f32>(1.16, 0.98, 0.74), vec3<f32>(1.08, 0.84, 0.68), u.u9.w > 2.5);
  let falloff = clamp(1.16 - length(toOrigin) * 0.72, 0.22, 1.0);
  let added = col + (rays / 6.0) * rayTint * amount * 0.72 * falloff * shaftWave;
  return select(clamp(added, vec3<f32>(0.0), vec3<f32>(1.0)), max(added, vec3<f32>(0.0)), isLinear);
}

fn samplePixelGridCore(uv: vec2<f32>) -> vec3<f32> {
  let texel = u.u5.xy;
  let pixSz = max(1.5, u.u6.w);
  let colors = max(3.0, u.u7.x);
  let ditherAmt = u.u7.y;
  let palMode = u.u7.z;
  let outlineAmt = u.u7.w;

  let res = vec2<f32>(1.0 / max(texel.x, 1e-5), 1.0 / max(texel.y, 1e-5));
  let resScale = max(0.75, res.y / 720.0);
  let grid = max(vec2<f32>(16.0), floor(res / (pixSz * resScale)));
  let cell = floor(uv * grid);
  let cellUv = (cell + vec2<f32>(0.5)) / grid;
  let stepUv = vec2<f32>(1.0) / grid;

  let raw = sampleSrcSrgb(clamp(cellUv, vec2<f32>(0.0005), vec2<f32>(0.9995)));
  let b = bayer4(cell) * ditherAmt;

  var col = raw;
  if (palMode > 1.5 && palMode < 2.5) {
    col = mapPico8(clamp(raw + vec3<f32>(b * 0.16), vec3<f32>(0.0), vec3<f32>(1.0)));
  } else if (palMode > 2.5 && palMode < 3.5) {
    col = mapGameBoy(raw, b);
  } else if (palMode > 3.5) {
    col = mapAmber(raw, b, colors);
  } else {
    let l = dot(raw, vec3<f32>(0.299, 0.587, 0.114));
    let vib = select(0.0, 0.18, palMode > 0.5);
    let boosted = clamp(mix(vec3<f32>(l), raw, 1.0 + vib), vec3<f32>(0.0), vec3<f32>(1.0));
    col = clamp(floor((boosted + vec3<f32>(b / colors)) * colors + 0.5) / colors, vec3<f32>(0.0), vec3<f32>(1.0));
  }

  if (outlineAmt > 0.01) {
    let cL = sampleSrcSrgb(clamp(cellUv + vec2<f32>(-stepUv.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)));
    let cR = sampleSrcSrgb(clamp(cellUv + vec2<f32>( stepUv.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)));
    let cU = sampleSrcSrgb(clamp(cellUv + vec2<f32>(0.0, -stepUv.y), vec2<f32>(0.0), vec2<f32>(1.0)));
    let cD = sampleSrcSrgb(clamp(cellUv + vec2<f32>(0.0,  stepUv.y), vec2<f32>(0.0), vec2<f32>(1.0)));
    let diff = max(max(length(raw - cL), length(raw - cR)), max(length(raw - cU), length(raw - cD)));
    let lCenter = dot(raw, vec3<f32>(0.299, 0.587, 0.114));
    let lNbr = min(min(dot(cL, vec3<f32>(0.299, 0.587, 0.114)), dot(cR, vec3<f32>(0.299, 0.587, 0.114))),
                   min(dot(cU, vec3<f32>(0.299, 0.587, 0.114)), dot(cD, vec3<f32>(0.299, 0.587, 0.114))));
    let edge = smoothstep(0.24, 0.48, diff) * select(0.42, 1.0, lCenter <= lNbr + 0.08);
    let inkCol = select(vec3<f32>(0.06, 0.04, 0.09), vec3<f32>(0.059, 0.220, 0.059), palMode > 2.5 && palMode < 3.5);
    col = mix(col, inkCol, edge * outlineAmt * 0.72);
  }

  if (palMode > 2.5 && palMode < 3.5) {
    let fracP = fract(uv * grid);
    let lcd = smoothstep(0.0, 0.12, fracP.x) * smoothstep(0.0, 0.12, fracP.y);
    col = col * (0.9 + 0.1 * lcd);
  }

  return col;
}

fn samplePixelArtPipeline(rawUv: vec2<f32>, noise: f32) -> vec3<f32> {
  let focusBlur = u.u1.z;
  let dof = u.u1.w;
  let focusPt = u.u2.xy;
  let aspect = u.u3.w;
  let bokehShape = u.u4.w;
  let bloom = u.u5.z;
  let lensK = u.u6.x;
  let palMode = u.u7.z;
  let godRays = u.u9.x;
  let shadowInk = u.u9.z;

  let uv = applyLensDistortion(rawUv, lensK);
  var col = samplePixelGridCore(uv);

  // HD-2D Miniature Diorama Optical Bokeh: crisp pixels across the main frame & HUD, dreamy bokeh at top/bottom margins
  var edgeBokeh = 0.0;
  if (bokehShape > 2.5) {
    let bandDist = abs(uv.y - focusPt.y);
    edgeBokeh = smoothstep(0.24, 0.50, bandDist) * dof * 0.017;
  } else {
    let focusDist = length((uv - focusPt) * vec2<f32>(aspect, 1.0));
    edgeBokeh = smoothstep(0.28, 0.84, focusDist) * dof * 0.014;
  }
  let dofRadius = focusBlur * 0.02 + edgeBokeh;

  if (dofRadius >= 0.0005) {
    var bokehAcc = vec3<f32>(0.0);
    var bSum = 0.0;
    let baseAngle = noise * 6.2831853;
    let taps = select(8, 12, dofRadius > 0.009);
    for (var k: i32 = 0; k < taps; k = k + 1) {
      let off = bokehTapOffset(k, dofRadius, baseAngle, bokehShape, aspect);
      let sUv = clamp(uv + off, vec2<f32>(0.0005), vec2<f32>(0.9995));
      let s = sampleSrcSrgb(sUv);
      let lum = dot(s, vec3<f32>(0.299, 0.587, 0.114));
      let w = 1.0 + lum * 0.55;
      bokehAcc = bokehAcc + s * w;
      bSum = bSum + w;
    }
    let bokehCol = bokehAcc / bSum;
    col = mix(col, bokehCol, clamp(dofRadius * 68.0, 0.0, 0.92));
  }

  // Dark Gothic shadow crush (Blasphemous / Dead Cells depth)
  col = applyShadowInk(col, shadowInk);

  // Volumetric HD-2D / Gothic sunbeams & torch shafts
  if (godRays > 0.01 && !(palMode > 2.5 && palMode < 3.5)) {
    col = applyGodRays(col, uv, noise, godRays, false);
  }

  // HDR Torch / Spell / Phosphor Bloom via 5-level Dual-Kawase pyramid
  if (bloom > 0.01 && !(palMode > 2.5 && palMode < 3.5)) {
    let bSample = max(textureSampleLevel(bloomTex, samp, uv, 0.0).rgb, vec3<f32>(0.0));
    let bSrgb = select(bSample, linearToSrgbOpt(applyHighlightToneMap(bSample, u.u10.y)), u.u10.x > 0.5);
    col = clamp(col + bSrgb * bloom * 0.42, vec3<f32>(0.0), vec3<f32>(1.0));
  }

  return col;
}

// Anime / 90s Cel Film / Manhwa Action / Underworld Ink stylization
fn applyAnimeStyle(baseCol: vec3<f32>, uv: vec2<f32>, noise: f32) -> vec3<f32> {
  let inkAmt = u.u8.x;
  let bands = u.u8.y;
  let halation = u.u8.z;
  let vibrance = u.u8.w;
  let texel = u.u5.xy;
  let aspect = u.u3.w;
  let shadowInk = u.u9.z;
  let haloTintMode = u.u9.w;

  var col = baseCol;

  // 1. Soft cel-shading luminance bands with shadow/highlight temperature split
  if (bands >= 2.0) {
    let lum = max(0.0001, dot(col, vec3<f32>(0.299, 0.587, 0.114)));
    let scaled = lum * bands;
    let bandIdx = floor(scaled);
    let f = scaled - bandIdx;
    let smoothF = smoothstep(0.36, 0.64, f);
    let qLum = clamp((bandIdx + smoothF) / bands, 0.02, 1.0);
    col = clamp(col * (qLum / lum), vec3<f32>(0.0), vec3<f32>(1.0));

    let shadowTint = select(
      vec3<f32>(0.88, 0.91, 1.08),
      vec3<f32>(0.92, 0.94, 0.88),
      haloTintMode > 0.5 && haloTintMode < 1.5
    );
    let lightTint = vec3<f32>(1.05, 1.02, 0.94);
    let tempTint = mix(shadowTint, lightTint, smoothstep(0.18, 0.78, qLum));
    col = clamp(col * mix(vec3<f32>(1.0), tempTint, 0.42 + vibrance * 0.35), vec3<f32>(0.0), vec3<f32>(1.0));
  }

  // 2. Graphic-novel / Manhwa crushed pitch-black shadows
  col = applyShadowInk(col, shadowInk);

  // 3. Cel midtone vibrance boost
  if (vibrance > 0.01) {
    let l = dot(col, vec3<f32>(0.299, 0.587, 0.114));
    col = clamp(mix(vec3<f32>(l), col, 1.0 + vibrance * 0.55), vec3<f32>(0.0), vec3<f32>(1.0));
  }

  // 4. Halation / Film Bleed / Energy Aura (8-tap IGN-jittered dual-ring — 4K 120Hz optimized)
  if (halation > 0.01) {
    var halo = vec3<f32>(0.0);
    let spread = select(0.018, 0.024, haloTintMode > 0.5);
    for (var h: i32 = 0; h < 8; h = h + 1) {
      let a = f32(h) * 0.78539816 + noise * 0.78539816;
      let rRing = select(spread, spread * 0.52, (h & 1) == 0);
      let off = vec2<f32>(cos(a) * rRing / max(0.5, aspect), sin(a) * rRing);
      let s = sampleSrcSrgb(clamp(uv + off, vec2<f32>(0.0005), vec2<f32>(0.9995)));
      let sl = dot(s, vec3<f32>(0.299, 0.587, 0.114));
      let sat = max(s.r, max(s.g, s.b)) - min(s.r, min(s.g, s.b));
      let e = smoothstep(0.62, 0.96, sl) * 0.58 + sat * smoothstep(0.36, 0.88, sl) * 0.82;
      halo = halo + s * e;
    }
    let avgHalo = halo * 0.125;

    if (haloTintMode > 0.5 && haloTintMode < 1.5) {
      // 1: 1995 Eastman 35mm film-base RED/ORANGE halation bleed (classic 90s cel anime!)
      let redBleed = vec3<f32>(avgHalo.r * 1.85 + avgHalo.g * 0.45, avgHalo.g * 0.42 + avgHalo.r * 0.22, avgHalo.b * 0.16);
      col = clamp(col + redBleed * halation * 0.58, vec3<f32>(0.0), vec3<f32>(1.0));
    } else if (haloTintMode > 1.5 && haloTintMode < 2.5) {
      // 2: Korean Manhwa electric CYAN/VIOLET glowing energy aura
      let energyTint = mix(avgHalo, avgHalo * vec3<f32>(0.42, 1.12, 1.88) + vec3<f32>(0.06, 0.18, 0.34) * dot(avgHalo, vec3<f32>(0.33)), 0.62);
      col = clamp(col + energyTint * halation * 0.64, vec3<f32>(0.0), vec3<f32>(1.0));
    } else if (haloTintMode > 2.5) {
      // 3: Underworld molten VERMILION/GOLD rim glow
      let molten = avgHalo * vec3<f32>(1.62, 0.72, 0.28);
      col = clamp(col + molten * halation * 0.58, vec3<f32>(0.0), vec3<f32>(1.0));
    } else {
      // 0: Warm Shinkai daylight/twilight halation
      let warmHalo = avgHalo * vec3<f32>(1.08, 0.98, 0.90);
      col = clamp(col + warmHalo * halation * 0.52, vec3<f32>(0.0), vec3<f32>(1.0));
    }
  }

  // 5. Crisp 4-tap cross-gradient ink outlines (half the taps of 8-tap Sobel, identical sharpness at 4K)
  if (inkAmt > 0.01) {
    let resScale = max(1.0, (1.0 / max(texel.y, 1e-5)) / 720.0);
    let thick = select(1.45, 1.9, shadowInk > 0.65);
    let t = texel * thick * resScale;
    let ml = sampleSrcSrgb(clamp(uv + vec2<f32>(-t.x,  0.0), vec2<f32>(0.0), vec2<f32>(1.0)));
    let mr = sampleSrcSrgb(clamp(uv + vec2<f32>( t.x,  0.0), vec2<f32>(0.0), vec2<f32>(1.0)));
    let tc = sampleSrcSrgb(clamp(uv + vec2<f32>( 0.0, -t.y), vec2<f32>(0.0), vec2<f32>(1.0)));
    let bc = sampleSrcSrgb(clamp(uv + vec2<f32>( 0.0,  t.y), vec2<f32>(0.0), vec2<f32>(1.0)));

    let gx = (mr - ml) * 2.4;
    let gy = (bc - tc) * 2.4;
    let edgeMag = sqrt(dot(gx, gx) + dot(gy, gy));
    let edgeLo = select(0.38, 0.28, shadowInk > 0.65);
    let lineMask = smoothstep(edgeLo, edgeLo + 0.42, edgeMag) * inkAmt;
    let inkColor = select(vec3<f32>(0.095, 0.075, 0.135), vec3<f32>(0.025, 0.020, 0.035), shadowInk > 0.5);
    col = mix(col, inkColor, clamp(lineMask * 0.92, 0.0, 0.95));
  }

  return col;
}

fn sampleOptical(rawUv: vec2<f32>, noise: f32) -> vec3<f32> {
  // Game-GPU Pixel Art Pipeline (supports HD-2D tilt-shift bokeh, god rays, Gothic ink & PVM CRT)
  if (u.u6.w >= 1.5) {
    return samplePixelArtPipeline(rawUv, noise);
  }

  let blurVec = u.u0.xy;
  let blurZoom = u.u0.z;
  let blurRot = u.u0.w;
  let focusBlur = u.u1.z;
  let dof = u.u1.w;
  let focusPt = u.u2.xy;
  let chromatic = u.u2.z;
  let clarity = u.u3.x;
  let aspect = u.u3.w;
  let bokehShape = u.u4.w;
  let texel = u.u5.xy;
  let bloom = u.u5.z;
  let lensK = u.u6.x;
  let godRays = u.u9.x;
  let isHdr = u.u10.x > 0.5;

  let uv = applyLensDistortion(rawUv, lensK);
  let centered = uv - vec2<f32>(0.5, 0.5);
  let rotVel = vec2<f32>(-centered.y, centered.x) * blurRot;
  let vel = blurVec + centered * blurZoom + rotVel;
  let mag = length(vel);

  var edgeBokeh = 0.0;
  if (bokehShape > 2.5) {
    let bandDist = abs(uv.y - focusPt.y);
    edgeBokeh = smoothstep(0.11, 0.44, bandDist) * dof * 0.022;
  } else {
    let focusDist = length((uv - focusPt) * vec2<f32>(aspect, 1.0));
    edgeBokeh = smoothstep(0.20, 0.78, focusDist) * dof * 0.015;
  }
  let dofRadius = focusBlur * 0.02 + edgeBokeh;

  var col = vec3<f32>(0.0);

  if (mag < 0.0003 && dofRadius < 0.0003) {
    let base = textureSampleLevel(srcTex, samp, uv, 0.0).rgb;
    if (clarity > 0.01) {
      let n = textureSampleLevel(srcTex, samp, clamp(uv + vec2<f32>(0.0, -texel.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
      let s = textureSampleLevel(srcTex, samp, clamp(uv + vec2<f32>(0.0,  texel.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
      let e = textureSampleLevel(srcTex, samp, clamp(uv + vec2<f32>( texel.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
      let w = textureSampleLevel(srcTex, samp, clamp(uv + vec2<f32>(-texel.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
      let detail = clamp(base - (n + s + e + w) * 0.25, vec3<f32>(-0.14), vec3<f32>(0.14));
      col = max(base + detail * clarity, vec3<f32>(0.0));
    } else {
      col = base;
    }
  } else {
    if (mag >= 0.0003) {
      let clampedVel = select(vel, normalize(vel) * 0.085, mag > 0.085);
      let chromaSplit = clampedVel * chromatic * smoothstep(0.005, 0.03, mag) * 0.17;
      var acc = vec3<f32>(0.0);
      var wSum = 0.0;
      // Adaptive IGN-jittered tap count: 9 taps on gentle camera motion, 17 taps on fast whip-pans
      let halfN = select(4, 8, mag >= 0.012);
      let invN = 1.0 / f32(halfN);
      let jitter = (noise - 0.5) * invN;

      for (var i: i32 = -halfN; i <= halfN; i = i + 1) {
        let f = clamp(f32(i) * invN + jitter, -1.0, 1.0);
        let w = exp(-1.85 * f * f);
        let baseUv = uv - clampedVel * f * 0.55;
        if (chromatic > 0.01 && mag > 0.005) {
          let r = textureSampleLevel(srcTex, samp, clamp(baseUv + chromaSplit, vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).r;
          let g = textureSampleLevel(srcTex, samp, clamp(baseUv,               vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).g;
          let b = textureSampleLevel(srcTex, samp, clamp(baseUv - chromaSplit, vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).b;
          acc = acc + vec3<f32>(r, g, b) * w;
        } else {
          acc = acc + textureSampleLevel(srcTex, samp, clamp(baseUv, vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb * w;
        }
        wSum = wSum + w;
      }
      col = acc / wSum;
    } else {
      col = textureSampleLevel(srcTex, samp, uv, 0.0).rgb;
    }

    if (dofRadius >= 0.0003) {
      let centerS = col;
      let centerW = mix(1.4, 0.25, smoothstep(0.001, 0.006, dofRadius));
      var bokehAcc = centerS * centerW;
      var bSum = centerW;
      let baseAngle = select(noise * 6.2831853, 0.523598 + noise * 0.12, bokehShape > 0.5 && bokehShape < 1.5);
      let taps = select(8, 12, dofRadius > 0.008);

      for (var k: i32 = 0; k < taps; k = k + 1) {
        let off = bokehTapOffset(k, dofRadius, baseAngle, bokehShape, aspect);
        let sUv = clamp(uv + off, vec2<f32>(0.0005), vec2<f32>(0.9995));
        let s = textureSampleLevel(srcTex, samp, sUv, 0.0).rgb;
        let lum = min(3.0, dot(max(s, vec3<f32>(0.0)), vec3<f32>(0.2126, 0.7152, 0.0722)));
        let w = 1.0 + lum * 0.45;
        bokehAcc = bokehAcc + s * w;
        bSum = bSum + w;
      }
      let bokehCol = bokehAcc / bSum;
      let blend = select(1.0, clamp(dofRadius * 90.0, 0.0, 0.72), mag >= 0.0003);
      col = mix(col, bokehCol, blend);
    }
  }

  // Optional volumetric light shafts in linear HDR
  if (godRays > 0.01) {
    col = applyGodRays(col, uv, noise, godRays, isHdr);
  }

  // Composite 5-level Dual-Kawase HDR bloom pyramid in linear light (before AgX/ACES highlight rolloff!)
  if (bloom > 0.01) {
    let bloomCol = max(textureSampleLevel(bloomTex, samp, uv, 0.0).rgb, vec3<f32>(0.0));
    col = max(col, vec3<f32>(0.0)) + bloomCol * bloom * 0.34;
  }

  // Midtone-preserving AgX / ACES highlight rolloff + linear -> sRGB encoding
  col = encodeStageToSrgb(col);

  // Optional Anime / 90s Cel / Manhwa / Underworld Ink stylization (in sRGB)
  if (u.u8.x > 0.01 || u.u8.y >= 2.0 || u.u8.z > 0.01 || u.u9.z > 0.01) {
    col = applyAnimeStyle(col, uv, noise);
  }

  return col;
}

fn applyColorGrade(col: vec3<f32>, mode: f32) -> vec3<f32> {
  if (mode < 0.5) { return col; }
  if (mode < 1.5) {
    let warm = col * vec3<f32>(1.032, 1.006, 0.958);
    return clamp(mix(col, warm, 0.85), vec3<f32>(0.0), vec3<f32>(1.0));
  }
  if (mode < 2.5) {
    let cool = col * vec3<f32>(0.962, 0.994, 1.038);
    return clamp(mix(col, cool, 0.85), vec3<f32>(0.0), vec3<f32>(1.0));
  }
  let l = dot(col, vec3<f32>(0.299, 0.587, 0.114));
  let s = clamp(l * l * (3.0 - 2.0 * l) * 0.45 + l * 0.55, 0.0, 1.0);
  return clamp(vec3<f32>(s * 1.01, s, s * 0.985), vec3<f32>(0.0), vec3<f32>(1.0));
}

// Sony PVM / Trinitron RGB phosphor aperture grille (resolution-normalized across 720p/1080p/4K)
fn applyCrtPhosphor(col: vec3<f32>, uv: vec2<f32>, maskAmt: f32) -> vec3<f32> {
  if (maskAmt < 0.01) { return col; }
  let phase = fract(uv.x * 320.0) * 3.0;
  var triad = vec3<f32>(0.76, 0.76, 0.76);
  if (phase < 1.0) {
    triad = vec3<f32>(1.18, 0.82, 0.82);
  } else if (phase < 2.0) {
    triad = vec3<f32>(0.82, 1.18, 0.82);
  } else {
    triad = vec3<f32>(0.82, 0.82, 1.18);
  }
  let masked = col * mix(vec3<f32>(1.0), triad, maskAmt * 0.55);
  return clamp(masked * (1.0 + maskAmt * 0.09), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
  let tilt = u.u1.xy;
  let vignette = u.u2.w;
  let specular = u.u3.y;
  let frameIndex = u.u3.z;
  let aspect = u.u3.w;
  let bgColor = u.u4.xyz;
  let texel = u.u5.xy;
  let grain = u.u5.w;
  let scanlines = u.u6.y;
  let gradeMode = u.u6.z;
  let crtMask = u.u9.y;

  let noise = ign(in.pos.xy, frameIndex);
  let tiltMag = length(tilt);
  var outColor = vec3<f32>(0.0);

  if (tiltMag < 0.0008) {
    outColor = sampleOptical(in.uv, noise);
  } else {
    let pitch = tilt.x;
    let yaw = tilt.y;
    let cp = cos(pitch);
    let sp = sin(pitch);
    let cy = cos(yaw);
    let sy = sin(yaw);

    let right = vec3<f32>(cy, 0.0, -sy);
    let up = vec3<f32>(sy * sp, cp, cy * sp);
    let normal = vec3<f32>(sy * cp, -sp, cy * cp);

    let zoomBack = 1.0 + min(0.16, tiltMag * 0.58);
    let focal = 2.35;
    let ndc = (in.uv * 2.0 - vec2<f32>(1.0)) * vec2<f32>(aspect, -1.0) * zoomBack;
    let rayOrig = vec3<f32>(0.0, 0.0, focal);
    let rayDir = normalize(vec3<f32>(ndc.x, ndc.y, -focal));

    let floorGrad = mix(0.955, 1.015, clamp(1.0 - in.uv.y, 0.0, 1.0));
    var bg = clamp(bgColor * floorGrad, vec3<f32>(0.0), vec3<f32>(1.0));

    let denom = dot(rayDir, normal);
    let tHit = dot(-rayOrig, normal) / select(denom, 0.0001, abs(denom) < 0.0001);
    let hitPos = rayOrig + rayDir * tHit;

    let lx = dot(hitPos, right);
    let ly = dot(hitPos, up);
    let halfPlane = vec2<f32>(aspect, 1.0);
    let cornerR = 0.055;
    let distCard = sdRoundedBox(vec2<f32>(lx, ly), halfPlane, cornerR);

    let shadowPos1 = vec2<f32>(lx - yaw * 0.14, ly + 0.065 + abs(pitch) * 0.12);
    let dShad1 = sdRoundedBox(shadowPos1, halfPlane * 0.99, cornerR);
    let contactShad = exp(-max(0.0, dShad1) * 18.0) * 0.17;

    let shadowPos2 = vec2<f32>(lx - yaw * 0.34, ly + 0.145 + abs(pitch) * 0.24);
    let dShad2 = sdRoundedBox(shadowPos2, halfPlane * 0.96, cornerR * 1.4);
    let ambientShad = exp(-max(0.0, dShad2) * 5.2) * 0.14;

    let shadowTint = vec3<f32>(0.08, 0.09, 0.14);
    let totalShad = clamp((contactShad + ambientShad) * smoothstep(0.0, 0.06, tiltMag), 0.0, 0.38);
    bg = mix(bg, shadowTint, totalShad);

    let aa = max(texel.y * 2.2, 0.003);
    let cardMask = 1.0 - smoothstep(-aa, aa, distCard);

    if (cardMask > 0.001) {
      let planeUv = clamp(vec2<f32>(lx / (2.0 * aspect) + 0.5, 0.5 - ly * 0.5), vec2<f32>(0.0005), vec2<f32>(0.9995));
      var cardCol = sampleOptical(planeUv, noise);

      if (specular > 0.01) {
        let keyLight = normalize(vec3<f32>(-0.22, 0.45, 0.86));
        let halfVec = normalize(keyLight - rayDir);
        let spec = pow(max(0.0, dot(normal, halfVec)), 26.0);
        let sheenMask = smoothstep(0.0, 0.12, tiltMag);
        cardCol = clamp(cardCol + vec3<f32>(1.0, 0.99, 0.97) * spec * 0.065 * specular * sheenMask, vec3<f32>(0.0), vec3<f32>(1.0));
      }

      let bgLum = dot(bgColor, vec3<f32>(0.299, 0.587, 0.114));
      let rim = smoothstep(-0.012, -0.001, distCard) * cardMask;
      let rimCol = mix(vec3<f32>(0.08, 0.08, 0.11), vec3<f32>(0.86, 0.86, 0.89), smoothstep(0.15, 0.55, bgLum));
      cardCol = mix(cardCol, rimCol, rim * mix(0.25, 0.55, smoothstep(0.15, 0.55, bgLum)));
      outColor = mix(bg, cardCol, cardMask);
    } else {
      outColor = bg;
    }
  }

  outColor = applyColorGrade(outColor, gradeMode);

  let lensK = u.u6.x;
  let crtUv = select(in.uv, applyLensDistortion(in.uv, lensK), crtMask > 0.05 && abs(lensK) > 0.01);
  outColor = applyCrtPhosphor(outColor, crtUv, crtMask);

  if (scanlines > 0.01) {
    let lumS = dot(outColor, vec3<f32>(0.299, 0.587, 0.114));
    // Beam-width modulated 240p scanlines: deeper dark troughs in shadows, slight phosphor bloom on bright rows
    let scanWave = 0.5 + 0.5 * sin(crtUv.y * 210.0 * 6.2831853);
    let beamGap = pow(scanWave, 1.35) * mix(1.0, 0.62, smoothstep(0.45, 0.98, lumS));
    outColor = clamp(outColor * (1.0 + scanlines * 0.11) * (1.0 - beamGap * 0.38 * scanlines), vec3<f32>(0.0), vec3<f32>(1.0));
  }

  // Subtle curved Sony PVM CRT glass bezel & corner roll-off when CRT phosphor + barrel curve are active
  if (crtMask > 0.45 && lensK > 0.05) {
    let c = (in.uv - vec2<f32>(0.5)) * 2.0;
    let r2 = dot(c, c);
    let curved = c * (1.0 + lensK * 0.42 * r2);
    let dTube = sdRoundedBox(curved, vec2<f32>(1.055, 1.055), 0.13);
    let tubeMask = 1.0 - smoothstep(-0.016, 0.008, dTube);
    let edgeRoll = 1.0 - smoothstep(-0.085, 0.0, dTube) * 0.34;
    let glassSheen = (1.0 - smoothstep(-0.35, 0.65, in.uv.x * 0.65 + in.uv.y * 1.1)) * 0.028 * crtMask;
    outColor = (outColor * edgeRoll + vec3<f32>(glassSheen)) * tubeMask;
  }

  if (vignette > 0.001) {
    let vDist = length((in.uv - vec2<f32>(0.5)) * vec2<f32>(1.0, 0.92));
    let vig = 1.0 - smoothstep(0.40, 0.92, vDist) * vignette;
    outColor = outColor * vig;
  }

  let lum = dot(outColor, vec3<f32>(0.299, 0.587, 0.114));
  let grainMask = clamp(1.0 - abs(lum - 0.5) * 1.45, 0.18, 1.0);
  let filmNoise = (noise - 0.5) * (0.052 * grain * grainMask + (1.0 / 255.0));
  outColor = clamp(outColor + vec3<f32>(filmNoise), vec3<f32>(0.0), vec3<f32>(1.0));

  // Composite native-resolution fixed HUD/title/subtitle layers crisply on top of the shaded world
  // so text is never pixelated by pixelSize or blurred by tilt-shift / anime ink shaders.
  let hud = textureSampleLevel(hudTex, samp, in.uv, 0.0);
  outColor = clamp(outColor * (1.0 - hud.a) + hud.rgb, vec3<f32>(0.0), vec3<f32>(1.0));

  return vec4<f32>(outColor, 1.0);
}
`;

const STAGE_BLIT_WGSL = /* wgsl */ `
struct BlitUniforms {
  // x: srgbToLinear (0 or 1), y: emissive (0..8), z: premultipliedInput (0=opaque, 1=premul alpha), w: reserved
  params: vec4<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var inTex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> bu: BlitUniforms;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_blit(@builtin(vertex_index) idx: u32) -> VsOut {
  var positions = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 3.0, -1.0),
    vec2<f32>(-1.0,  3.0)
  );
  let p = positions[idx];
  var out: VsOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>((p.x + 1.0) * 0.5, (1.0 - p.y) * 0.5);
  return out;
}

fn srgbScalarToLinearB(v: f32) -> f32 {
  let x = clamp(v, 0.0, 1.0);
  return select(x / 12.92, pow((x + 0.055) / 1.055, 2.4), x > 0.04045);
}

fn srgbToLinearB(c: vec3<f32>) -> vec3<f32> {
  let x = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  let lo = x / 12.92;
  let hi = pow((x + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4));
  return select(lo, hi, x > vec3<f32>(0.04045));
}

@fragment
fn fs_blit(inp: VsOut) -> @location(0) vec4<f32> {
  let s = textureSampleLevel(inTex, samp, inp.uv, 0.0);
  let toLinear = bu.params.x > 0.5;
  let gain = 1.0 + max(0.0, bu.params.y);
  let isPremul = bu.params.z > 0.5;
  if (isPremul) {
    let a = s.a;
    if (a <= 1e-4) {
      return vec4<f32>(0.0, 0.0, 0.0, 0.0);
    }
    if (toLinear) {
      let straight = clamp(s.rgb / a, vec3<f32>(0.0), vec3<f32>(1.0));
      let l = dot(straight, vec3<f32>(0.2126, 0.7152, 0.0722));
      let aEff = mix(1.0 - srgbScalarToLinearB(1.0 - a), srgbScalarToLinearB(a), l);
      let lin = srgbToLinearB(straight) * gain;
      return vec4<f32>(lin * aEff, aEff);
    }
    return vec4<f32>(s.rgb * gain, a);
  }
  let col = select(s.rgb, srgbToLinearB(s.rgb), toLinear) * gain;
  return vec4<f32>(col, 1.0);
}
`;

const KAWASE_BLOOM_WGSL = /* wgsl */ `
struct KawaseUniforms {
  // u0: (srcTexelW, srcTexelH, paramA, paramB)
  //   prefilter: paramA = threshold, paramB = radius
  //   down:      paramA = radius,    paramB = 0
  //   up:        paramA = radius,    paramB = levelWeight
  u0: vec4<f32>,
  // u1: (anamorphicStretch, 0, 0, 0)
  u1: vec4<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var inTex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> ku: KawaseUniforms;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_kawase(@builtin(vertex_index) idx: u32) -> VsOut {
  var positions = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 3.0, -1.0),
    vec2<f32>(-1.0,  3.0)
  );
  let p = positions[idx];
  var out: VsOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>((p.x + 1.0) * 0.5, (1.0 - p.y) * 0.5);
  return out;
}

fn extractSoftKnee(cIn: vec3<f32>, threshold: f32) -> vec3<f32> {
  let c = max(cIn, vec3<f32>(0.0));
  let br = max(c.r, max(c.g, c.b));
  let knee = max(0.05, threshold * 0.14);
  let soft = clamp(br - threshold + knee, 0.0, 2.0 * knee);
  let softContrib = (soft * soft) / (4.0 * knee + 1e-5);
  let contrib = clamp(max(softContrib, br - threshold) / max(br, 1e-4), 0.0, 1.0);
  let extracted = c * contrib;
  let lum = dot(extracted, vec3<f32>(0.2126, 0.7152, 0.0722));
  return extracted / (1.0 + lum * 0.05);
}

fn kawaseAxisScale() -> vec2<f32> {
  let anam = ku.u1.x;
  return vec2<f32>(1.0 + anam * 1.45, 1.0 - anam * 0.38);
}

@fragment
fn fs_prefilter_down(inp: VsOut) -> @location(0) vec4<f32> {
  let thr = ku.u0.z;
  let rad = max(0.25, ku.u0.w);
  let hp = ku.u0.xy * rad * kawaseAxisScale();
  let uv = inp.uv;
  let c0 = extractSoftKnee(textureSampleLevel(inTex, samp, uv, 0.0).rgb, thr);
  let c1 = extractSoftKnee(textureSampleLevel(inTex, samp, clamp(uv + vec2<f32>(-hp.x, -hp.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, thr);
  let c2 = extractSoftKnee(textureSampleLevel(inTex, samp, clamp(uv + vec2<f32>( hp.x, -hp.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, thr);
  let c3 = extractSoftKnee(textureSampleLevel(inTex, samp, clamp(uv + vec2<f32>(-hp.x,  hp.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, thr);
  let c4 = extractSoftKnee(textureSampleLevel(inTex, samp, clamp(uv + vec2<f32>( hp.x,  hp.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, thr);
  let outCol = (c0 * 4.0 + c1 + c2 + c3 + c4) * 0.125;
  return vec4<f32>(outCol, 1.0);
}

@fragment
fn fs_kawase_down(inp: VsOut) -> @location(0) vec4<f32> {
  let rad = max(0.25, ku.u0.z);
  let hp = ku.u0.xy * rad * kawaseAxisScale();
  let uv = inp.uv;
  let c0 = textureSampleLevel(inTex, samp, uv, 0.0).rgb;
  let c1 = textureSampleLevel(inTex, samp, clamp(uv + vec2<f32>(-hp.x, -hp.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb;
  let c2 = textureSampleLevel(inTex, samp, clamp(uv + vec2<f32>( hp.x, -hp.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb;
  let c3 = textureSampleLevel(inTex, samp, clamp(uv + vec2<f32>(-hp.x,  hp.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb;
  let c4 = textureSampleLevel(inTex, samp, clamp(uv + vec2<f32>( hp.x,  hp.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb;
  let outCol = (c0 * 4.0 + c1 + c2 + c3 + c4) * 0.125;
  return vec4<f32>(max(outCol, vec3<f32>(0.0)), 1.0);
}

@fragment
fn fs_kawase_up(inp: VsOut) -> @location(0) vec4<f32> {
  let rad = max(0.25, ku.u0.z);
  let weight = ku.u0.w;
  let hp = ku.u0.xy * rad * kawaseAxisScale();
  let uv = inp.uv;
  let a1 = textureSampleLevel(inTex, samp, clamp(uv + vec2<f32>(-hp.x * 2.0, 0.0), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb;
  let a2 = textureSampleLevel(inTex, samp, clamp(uv + vec2<f32>( hp.x * 2.0, 0.0), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb;
  let a3 = textureSampleLevel(inTex, samp, clamp(uv + vec2<f32>(0.0, -hp.y * 2.0), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb;
  let a4 = textureSampleLevel(inTex, samp, clamp(uv + vec2<f32>(0.0,  hp.y * 2.0), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb;
  let d1 = textureSampleLevel(inTex, samp, clamp(uv + vec2<f32>(-hp.x, -hp.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb;
  let d2 = textureSampleLevel(inTex, samp, clamp(uv + vec2<f32>( hp.x, -hp.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb;
  let d3 = textureSampleLevel(inTex, samp, clamp(uv + vec2<f32>(-hp.x,  hp.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb;
  let d4 = textureSampleLevel(inTex, samp, clamp(uv + vec2<f32>( hp.x,  hp.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb;
  let sum = (a1 + a2 + a3 + a4 + (d1 + d2 + d3 + d4) * 2.0) * (weight / 12.0);
  return vec4<f32>(max(sum, vec3<f32>(0.0)), 1.0);
}
`;

export type StageTextureFormat = 'rgba16float' | 'rgba8unorm';

export interface WebGpuStageContext {
  encoder: any;
  srcView: any;
  srcW: number;
  srcH: number;
  stageFormat: StageTextureFormat;
  hdrLinear: boolean;
  blitOverlaySlot: (slotIdx: number, emissive?: number, clearFirst?: boolean, clearRgb?: [number, number, number]) => void;
  clearStage: (r: number, g: number, b: number) => void;
}

export interface WebGpuOverlayHooks {
  /** Optional full ordered stage encoder replacing default sourceCanvas upload + overlay hooks */
  encodeStage?: (ctx: WebGpuStageContext) => void;
  /** Optional GPU backdrop shader pass (e.g. analytical lighting) drawn into `srcTexture` instead of uploading `sourceCanvas` */
  encodeBackdrop?: (
    encoder: any,
    srcTextureView: any,
    srcW: number,
    srcH: number
  ) => void;
  /** Optional transparent world canvas alpha-composited over `encodeBackdrop` before GPU particles */
  backdropOverlayCanvas?: HTMLCanvasElement | null;
  /** Encode GPU compute/render passes directly onto `srcTexture` before foreground blit & OPTICAL_WGSL */
  encodeBeforeOptical?: (
    encoder: any,
    srcTextureView: any,
    srcW: number,
    srcH: number
  ) => void;
  /** Optional transparent foreground world canvas alpha-composited onto `srcTexture` after GPU overlays */
  fgCanvas?: HTMLCanvasElement | null;
}

const MAX_BLOOM_LEVELS = 7;

function chooseBloomLevels(srcH: number): number {
  if (srcH > 1440) return 7;
  if (srcH > 900) return 6;
  return 5;
}

interface SharedGpuContext {
  device: any;
  pipeline: any;
  opaqueStageBlitPipeline: any;
  alphaStageBlitPipeline: any;
  bloomPrefilterPipeline: any;
  bloomDownPipeline: any;
  bloomUpPipeline: any;
  sampler: any;
  emptyHudView: any;
  emptyBloomView: any;
  format: string;
  stageFormat: StageTextureFormat;
}

let sharedGpuPromise: Promise<SharedGpuContext | null> | null = null;

function probeStageFormat(device: any): StageTextureFormat {
  try {
    const testTex = device.createTexture({
      size: [2, 2, 1],
      format: 'rgba16float',
      usage: 0x04 | 0x10, // TEXTURE_BINDING | RENDER_ATTACHMENT
    });
    testTex.destroy();
    return 'rgba16float';
  } catch {
    return 'rgba8unorm';
  }
}

async function getSharedGpuContext(): Promise<SharedGpuContext | null> {
  if (typeof navigator === 'undefined') return null;
  const gpu = (navigator as unknown as { gpu?: any }).gpu;
  if (!gpu) return null;

  if (!sharedGpuPromise) {
    sharedGpuPromise = (async () => {
      try {
        const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
        if (!adapter) return null;
        const device = await adapter.requestDevice();
        const format: string = gpu.getPreferredCanvasFormat();
        const stageFormat = probeStageFormat(device);

        const shaderModule = device.createShaderModule({ code: OPTICAL_WGSL });
        const pipeline = device.createRenderPipeline({
          layout: 'auto',
          vertex: { module: shaderModule, entryPoint: 'vs_main' },
          fragment: {
            module: shaderModule,
            entryPoint: 'fs_main',
            targets: [{ format }],
          },
          primitive: { topology: 'triangle-list' },
        });

        const blitModule = device.createShaderModule({ code: STAGE_BLIT_WGSL });
        const opaqueStageBlitPipeline = device.createRenderPipeline({
          layout: 'auto',
          vertex: { module: blitModule, entryPoint: 'vs_blit' },
          fragment: {
            module: blitModule,
            entryPoint: 'fs_blit',
            targets: [{ format: stageFormat }],
          },
          primitive: { topology: 'triangle-list' },
        });
        const alphaStageBlitPipeline = device.createRenderPipeline({
          layout: 'auto',
          vertex: { module: blitModule, entryPoint: 'vs_blit' },
          fragment: {
            module: blitModule,
            entryPoint: 'fs_blit',
            targets: [
              {
                format: stageFormat,
                blend: {
                  color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
                  alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
                },
              },
            ],
          },
          primitive: { topology: 'triangle-list' },
        });

        const kawaseModule = device.createShaderModule({ code: KAWASE_BLOOM_WGSL });
        const bloomPrefilterPipeline = device.createRenderPipeline({
          layout: 'auto',
          vertex: { module: kawaseModule, entryPoint: 'vs_kawase' },
          fragment: {
            module: kawaseModule,
            entryPoint: 'fs_prefilter_down',
            targets: [{ format: stageFormat }],
          },
          primitive: { topology: 'triangle-list' },
        });
        const bloomDownPipeline = device.createRenderPipeline({
          layout: 'auto',
          vertex: { module: kawaseModule, entryPoint: 'vs_kawase' },
          fragment: {
            module: kawaseModule,
            entryPoint: 'fs_kawase_down',
            targets: [{ format: stageFormat }],
          },
          primitive: { topology: 'triangle-list' },
        });
        const bloomUpPipeline = device.createRenderPipeline({
          layout: 'auto',
          vertex: { module: kawaseModule, entryPoint: 'vs_kawase' },
          fragment: {
            module: kawaseModule,
            entryPoint: 'fs_kawase_up',
            targets: [
              {
                format: stageFormat,
                blend: {
                  color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
                  alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
                },
              },
            ],
          },
          primitive: { topology: 'triangle-list' },
        });

        const sampler = device.createSampler({
          magFilter: 'linear',
          minFilter: 'linear',
          addressModeU: 'clamp-to-edge',
          addressModeV: 'clamp-to-edge',
        });
        const emptyHudTex = device.createTexture({
          size: [1, 1, 1],
          format: 'rgba8unorm',
          usage: 0x04 | 0x02,
        });
        device.queue.writeTexture(
          { texture: emptyHudTex },
          new Uint8Array([0, 0, 0, 0]),
          { bytesPerRow: 4 },
          [1, 1, 1]
        );
        const emptyHudView = emptyHudTex.createView();

        const emptyBloomTex = device.createTexture({
          size: [1, 1, 1],
          format: 'rgba8unorm',
          usage: 0x04 | 0x02,
        });
        device.queue.writeTexture(
          { texture: emptyBloomTex },
          new Uint8Array([0, 0, 0, 0]),
          { bytesPerRow: 4 },
          [1, 1, 1]
        );
        const emptyBloomView = emptyBloomTex.createView();

        device.lost?.then(() => {
          sharedGpuPromise = null;
        });
        return {
          device,
          pipeline,
          opaqueStageBlitPipeline,
          alphaStageBlitPipeline,
          bloomPrefilterPipeline,
          bloomDownPipeline,
          bloomUpPipeline,
          sampler,
          emptyHudView,
          emptyBloomView,
          format,
          stageFormat,
        };
      } catch {
        sharedGpuPromise = null;
        return null;
      }
    })();
  }
  return sharedGpuPromise;
}

/**
 * Returns the shared WebGPU GPUDevice if WebGPU is available in the current environment.
 */
export async function getSharedWebGPUDevice(): Promise<any | null> {
  const ctx = await getSharedGpuContext();
  return ctx?.device ?? null;
}

interface OverlaySlot {
  texture: any;
  view: any;
  uniformBuffer: any;
  opaqueBindGroup: any;
  alphaBindGroup: any;
  width: number;
  height: number;
}

interface BloomMip {
  texture: any;
  view: any;
  width: number;
  height: number;
}

export class WebGPUPostProcessor {
  private device: any;
  private context: any;
  private pipeline: any;
  private opaqueStageBlitPipeline: any;
  private alphaStageBlitPipeline: any;
  private bloomPrefilterPipeline: any;
  private bloomDownPipeline: any;
  private bloomUpPipeline: any;
  private sampler: any;
  private emptyHudView: any;
  private emptyBloomView: any;
  private uniformBuffer: any;
  private uniformData = new Float32Array(44); // 11 vec4<f32> = 176 bytes
  private srcTexture: any = null;
  private srcView: any = null;
  private stageUploadSlot: OverlaySlot | null = null;
  private overlaySlots: OverlaySlot[] = [];
  private bloomMips: BloomMip[] = [];
  private bloomUniformBuffers: any[] = [];
  private bloomDownBindGroups: any[] = [];
  private bloomUpBindGroups: any[] = [];
  private bloomW = 0;
  private bloomH = 0;
  private bloomLevels = 5;
  private hudTexture: any = null;
  private hudView: any = null;
  private boundHudView: any = null;
  private boundBloomView: any = null;
  private bindGroup: any = null;
  private texWidth = 0;
  private texHeight = 0;
  private hudWidth = 0;
  private hudHeight = 0;
  private outWidth = 0;
  private outHeight = 0;
  private format: string;
  private stageFormat: StageTextureFormat;
  public readonly canvas: HTMLCanvasElement;

  private constructor(
    canvas: HTMLCanvasElement,
    shared: SharedGpuContext,
    context: any,
    uniformBuffer: any
  ) {
    this.canvas = canvas;
    this.device = shared.device;
    this.context = context;
    this.pipeline = shared.pipeline;
    this.opaqueStageBlitPipeline = shared.opaqueStageBlitPipeline;
    this.alphaStageBlitPipeline = shared.alphaStageBlitPipeline;
    this.bloomPrefilterPipeline = shared.bloomPrefilterPipeline;
    this.bloomDownPipeline = shared.bloomDownPipeline;
    this.bloomUpPipeline = shared.bloomUpPipeline;
    this.sampler = shared.sampler;
    this.emptyHudView = shared.emptyHudView;
    this.emptyBloomView = shared.emptyBloomView;
    this.uniformBuffer = uniformBuffer;
    this.format = shared.format;
    this.stageFormat = shared.stageFormat;

    // Up to 7 downsample + 6 upsample uniform buffers (each 2 vec4<f32> = 32 bytes)
    for (let i = 0; i < MAX_BLOOM_LEVELS * 2 - 1; i++) {
      this.bloomUniformBuffers.push(
        this.device.createBuffer({
          size: 32,
          usage: 0x0040 | 0x0008,
        })
      );
    }
  }

  getDevice(): any {
    return this.device;
  }

  getStageFormat(): StageTextureFormat {
    return this.stageFormat;
  }

  static async create(canvas: HTMLCanvasElement): Promise<WebGPUPostProcessor | null> {
    const shared = await getSharedGpuContext();
    if (!shared) return null;

    try {
      const context = canvas.getContext('webgpu') as any;
      if (!context) return null;

      context.configure({
        device: shared.device,
        format: shared.format,
        usage: 0x10 | 0x01,
        alphaMode: 'opaque',
      });

      // 11 vec4<f32> = 44 floats = 176 bytes
      const uniformBuffer = shared.device.createBuffer({
        size: 176,
        usage: 0x0040 | 0x0008,
      });

      return new WebGPUPostProcessor(canvas, shared, context, uniformBuffer);
    } catch {
      return null;
    }
  }

  private ensureOverlaySlot(existing: OverlaySlot | null, w: number, h: number): OverlaySlot {
    if (existing && existing.width === w && existing.height === h) {
      return existing;
    }
    if (existing) {
      try {
        existing.texture?.destroy();
        existing.uniformBuffer?.destroy();
      } catch {
        // ignore
      }
    }
    const texture = this.device.createTexture({
      size: [w, h, 1],
      format: 'rgba8unorm',
      usage: 0x04 | 0x02 | 0x10,
    });
    const view = texture.createView();
    const uniformBuffer = this.device.createBuffer({
      size: 16,
      usage: 0x0040 | 0x0008,
    });
    const opaqueBindGroup = this.device.createBindGroup({
      layout: this.opaqueStageBlitPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.sampler },
        { binding: 1, resource: view },
        { binding: 2, resource: { buffer: uniformBuffer } },
      ],
    });
    const alphaBindGroup = this.device.createBindGroup({
      layout: this.alphaStageBlitPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.sampler },
        { binding: 1, resource: view },
        { binding: 2, resource: { buffer: uniformBuffer } },
      ],
    });
    return { texture, view, uniformBuffer, opaqueBindGroup, alphaBindGroup, width: w, height: h };
  }

  /**
   * Uploads a Canvas 2D overlay surface to a pooled RGBA8 staging texture slot for ordered
   * linear-HDR compositing inside `encodeStage`.
   */
  uploadOverlayCanvas(slotIdx: number, canvas: HTMLCanvasElement, premultiplied = true): void {
    const w = canvas.width;
    const h = canvas.height;
    if (w <= 0 || h <= 0) return;
    while (this.overlaySlots.length <= slotIdx) {
      this.overlaySlots.push(null as unknown as OverlaySlot);
    }
    const slot = this.ensureOverlaySlot(this.overlaySlots[slotIdx] ?? null, w, h);
    this.overlaySlots[slotIdx] = slot;
    this.device.queue.copyExternalImageToTexture(
      { source: canvas },
      { texture: slot.texture, premultipliedAlpha: premultiplied },
      [w, h]
    );
  }

  private destroyBloomPyramid(): void {
    for (const m of this.bloomMips) {
      try {
        m.texture?.destroy();
      } catch {
        // ignore
      }
    }
    this.bloomMips = [];
    this.bloomDownBindGroups = [];
    this.bloomUpBindGroups = [];
    this.bloomW = 0;
    this.bloomH = 0;
  }

  private ensureBloomPyramid(srcW: number, srcH: number): void {
    const levels = chooseBloomLevels(srcH);
    if (
      this.bloomMips.length === levels &&
      this.bloomLevels === levels &&
      this.bloomW === srcW &&
      this.bloomH === srcH
    ) {
      return;
    }
    this.destroyBloomPyramid();
    this.bloomLevels = levels;

    let w = srcW;
    let h = srcH;
    for (let i = 0; i < levels; i++) {
      w = Math.max(1, Math.ceil(w / 2));
      h = Math.max(1, Math.ceil(h / 2));
      const texture = this.device.createTexture({
        size: [w, h, 1],
        format: this.stageFormat,
        usage: 0x04 | 0x10,
      });
      this.bloomMips.push({ texture, view: texture.createView(), width: w, height: h });
    }

    // Downsample bind groups: pass 0 reads srcView, passes 1..levels-1 read bloomMips[i-1]
    for (let i = 0; i < levels; i++) {
      const pipe = i === 0 ? this.bloomPrefilterPipeline : this.bloomDownPipeline;
      const inView = i === 0 ? this.srcView : this.bloomMips[i - 1].view;
      this.bloomDownBindGroups.push(
        this.device.createBindGroup({
          layout: pipe.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: this.sampler },
            { binding: 1, resource: inView },
            { binding: 2, resource: { buffer: this.bloomUniformBuffers[i] } },
          ],
        })
      );
    }

    // Upsample bind groups: pass j (0..levels-2) reads bloomMips[levels-1-j] and adds into bloomMips[levels-2-j]
    for (let j = 0; j < levels - 1; j++) {
      const srcIdx = levels - 1 - j;
      this.bloomUpBindGroups.push(
        this.device.createBindGroup({
          layout: this.bloomUpPipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: this.sampler },
            { binding: 1, resource: this.bloomMips[srcIdx].view },
            { binding: 2, resource: { buffer: this.bloomUniformBuffers[MAX_BLOOM_LEVELS + j] } },
          ],
        })
      );
    }

    this.bloomW = srcW;
    this.bloomH = srcH;
  }

  private encodeDualKawaseBloom(
    encoder: any,
    srcW: number,
    srcH: number,
    threshold: number,
    radius: number,
    anamorphicStretch: number
  ): void {
    this.ensureBloomPyramid(srcW, srcH);
    const levels = this.bloomLevels;
    // Resolution-adaptive radius normalization so angular bloom halo stays identical across 720p, 1080p, and 4K
    const resNorm = Math.max(0.5, Math.min(2.0, srcH / (720 * Math.pow(2, levels - 5))));
    const effRadius = Math.max(0.25, radius * resNorm);

    // Dual-Kawase downsample (5 levels @ 720p, 6 @ 1080p, 7 @ 4K)
    for (let i = 0; i < levels; i++) {
      const inW = i === 0 ? srcW : this.bloomMips[i - 1].width;
      const inH = i === 0 ? srcH : this.bloomMips[i - 1].height;
      const uData =
        i === 0
          ? new Float32Array([1 / inW, 1 / inH, threshold, effRadius, anamorphicStretch, 0, 0, 0])
          : new Float32Array([1 / inW, 1 / inH, effRadius, 0, anamorphicStretch, 0, 0, 0]);
      this.device.queue.writeBuffer(this.bloomUniformBuffers[i], 0, uData);

      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: this.bloomMips[i].view,
            loadOp: 'clear',
            clearValue: { r: 0, g: 0, b: 0, a: 1 },
            storeOp: 'store',
          },
        ],
      });
      pass.setPipeline(i === 0 ? this.bloomPrefilterPipeline : this.bloomDownPipeline);
      pass.setBindGroup(0, this.bloomDownBindGroups[i]);
      pass.draw(3, 1, 0, 0);
      pass.end();
    }

    // Progressive Dual-Kawase tent upsample back to 1/2-res mip[0]
    const levelWeight = 0.68;
    for (let j = 0; j < levels - 1; j++) {
      const srcIdx = levels - 1 - j;
      const dstIdx = srcIdx - 1;
      const inW = this.bloomMips[srcIdx].width;
      const inH = this.bloomMips[srcIdx].height;
      const uData = new Float32Array([1 / inW, 1 / inH, effRadius, levelWeight, anamorphicStretch, 0, 0, 0]);
      this.device.queue.writeBuffer(this.bloomUniformBuffers[MAX_BLOOM_LEVELS + j], 0, uData);

      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: this.bloomMips[dstIdx].view,
            loadOp: 'load',
            storeOp: 'store',
          },
        ],
      });
      pass.setPipeline(this.bloomUpPipeline);
      pass.setBindGroup(0, this.bloomUpBindGroups[j]);
      pass.draw(3, 1, 0, 0);
      pass.end();
    }
  }

  private ensureBuffers(
    srcW: number,
    srcH: number,
    outW: number,
    outH: number,
    hudW: number,
    hudH: number,
    useBloom: boolean
  ): void {
    if (this.outWidth !== outW || this.outHeight !== outH || this.canvas.width !== outW || this.canvas.height !== outH) {
      this.canvas.width = outW;
      this.canvas.height = outH;
      this.outWidth = outW;
      this.outHeight = outH;
      this.context.configure({
        device: this.device,
        format: this.format,
        usage: 0x10 | 0x01,
        alphaMode: 'opaque',
      });
    }

    let needBindGroup = !this.bindGroup;

    if (!this.srcTexture || this.texWidth !== srcW || this.texHeight !== srcH) {
      if (this.srcTexture) this.srcTexture.destroy();
      this.destroyBloomPyramid();
      this.srcTexture = this.device.createTexture({
        size: [srcW, srcH, 1],
        format: this.stageFormat,
        usage: 0x04 | 0x02 | 0x10,
      });
      this.srcView = this.srcTexture.createView();
      this.texWidth = srcW;
      this.texHeight = srcH;
      needBindGroup = true;
    }

    let activeBloomView = this.emptyBloomView;
    if (useBloom) {
      this.ensureBloomPyramid(srcW, srcH);
      activeBloomView = this.bloomMips[0].view;
    }

    let activeHudView = this.emptyHudView;
    if (hudW > 0 && hudH > 0) {
      if (!this.hudTexture || this.hudWidth !== hudW || this.hudHeight !== hudH) {
        if (this.hudTexture) this.hudTexture.destroy();
        this.hudTexture = this.device.createTexture({
          size: [hudW, hudH, 1],
          format: 'rgba8unorm',
          usage: 0x04 | 0x02 | 0x10,
        });
        this.hudView = this.hudTexture.createView();
        this.hudWidth = hudW;
        this.hudHeight = hudH;
        needBindGroup = true;
      }
      activeHudView = this.hudView;
    }

    if (activeHudView !== this.boundHudView || activeBloomView !== this.boundBloomView) {
      needBindGroup = true;
    }

    if (needBindGroup) {
      this.boundHudView = activeHudView;
      this.boundBloomView = activeBloomView;
      this.bindGroup = this.device.createBindGroup({
        layout: this.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.sampler },
          { binding: 1, resource: this.srcView },
          { binding: 2, resource: { buffer: this.uniformBuffer } },
          { binding: 3, resource: activeHudView },
          { binding: 4, resource: activeBloomView },
        ],
      });
    }
  }

  render(
    sourceCanvas: HTMLCanvasElement,
    uniforms: OpticalUniforms,
    targetWidth?: number,
    targetHeight?: number,
    hudCanvas?: HTMLCanvasElement | null,
    overlay?: WebGpuOverlayHooks
  ): void {
    const srcW = sourceCanvas.width;
    const srcH = sourceCanvas.height;
    if (srcW === 0 || srcH === 0) return;

    const outW = targetWidth && targetWidth > 0 ? targetWidth : srcW;
    const outH = targetHeight && targetHeight > 0 ? targetHeight : srcH;
    const hudW = hudCanvas && hudCanvas.width > 0 ? hudCanvas.width : 0;
    const hudH = hudCanvas && hudCanvas.height > 0 ? hudCanvas.height : 0;
    const hdrLinear = this.stageFormat === 'rgba16float' && (uniforms.hdr ?? 1) > 0.5;
    const useBloom = uniforms.bloom > 0.01;
    this.ensureBuffers(srcW, srcH, outW, outH, hudW, hudH, useBloom);

    const fgCanvas = overlay?.fgCanvas ?? null;
    const bgOverlayCanvas = overlay?.backdropOverlayCanvas ?? null;

    if (!overlay?.encodeStage) {
      if (!overlay?.encodeBackdrop) {
        this.stageUploadSlot = this.ensureOverlaySlot(this.stageUploadSlot, srcW, srcH);
        this.device.queue.copyExternalImageToTexture(
          { source: sourceCanvas },
          { texture: this.stageUploadSlot.texture },
          [srcW, srcH]
        );
        this.device.queue.writeBuffer(
          this.stageUploadSlot.uniformBuffer,
          0,
          new Float32Array([hdrLinear ? 1.0 : 0.0, 0.0, 0.0, 0.0])
        );
      } else if (bgOverlayCanvas && bgOverlayCanvas.width > 0 && bgOverlayCanvas.height > 0) {
        this.uploadOverlayCanvas(0, bgOverlayCanvas, true);
      }
      if (fgCanvas && fgCanvas.width > 0 && fgCanvas.height > 0) {
        this.uploadOverlayCanvas(1, fgCanvas, true);
      }
    }

    if (hudCanvas && hudW > 0 && hudH > 0) {
      this.device.queue.copyExternalImageToTexture(
        { source: hudCanvas },
        { texture: this.hudTexture, premultipliedAlpha: true },
        [hudW, hudH]
      );
    }

    const d = this.uniformData;
    d[0] = uniforms.blurX;
    d[1] = uniforms.blurY;
    d[2] = uniforms.blurZoom;
    d[3] = uniforms.blurRot;
    d[4] = uniforms.tiltX;
    d[5] = uniforms.tiltY;
    d[6] = uniforms.focusBlur;
    d[7] = uniforms.dof;
    d[8] = uniforms.focusX;
    d[9] = uniforms.focusY;
    d[10] = uniforms.chromatic;
    d[11] = uniforms.vignette;
    d[12] = uniforms.clarity;
    d[13] = uniforms.specular;
    d[14] = uniforms.frameIndex;
    d[15] = uniforms.aspect;
    d[16] = uniforms.bgR;
    d[17] = uniforms.bgG;
    d[18] = uniforms.bgB;
    d[19] = uniforms.bokehShape;
    d[20] = uniforms.texelW;
    d[21] = uniforms.texelH;
    d[22] = uniforms.bloom;
    d[23] = uniforms.grain;
    d[24] = uniforms.lensDistortion;
    d[25] = uniforms.scanlines;
    d[26] = uniforms.gradeMode;
    d[27] = uniforms.pixelSize;
    d[28] = uniforms.pixelColors;
    d[29] = uniforms.pixelDither;
    d[30] = uniforms.pixelPalette;
    d[31] = uniforms.pixelOutline;
    d[32] = uniforms.animeInk;
    d[33] = uniforms.animeBands;
    d[34] = uniforms.animeHalation;
    d[35] = uniforms.animeVibrance;
    d[36] = uniforms.godRays;
    d[37] = uniforms.crtMask;
    d[38] = uniforms.shadowInk;
    d[39] = uniforms.halationTint;
    d[40] = hdrLinear ? 1.0 : 0.0;
    d[41] = uniforms.toneMap ?? (hdrLinear ? 1.0 : 0.0);
    d[42] = uniforms.bloomThreshold ?? 0.94;
    d[43] = uniforms.bloomRadius ?? 1.0;
    this.device.queue.writeBuffer(this.uniformBuffer, 0, d);

    const encoder = this.device.createCommandEncoder();

    const encodeBlitSlot = (
      slotIdx: number,
      emissive = 0,
      clearFirst = false,
      clearRgb?: [number, number, number]
    ) => {
      const slot = this.overlaySlots[slotIdx];
      if (!slot) return;
      this.device.queue.writeBuffer(
        slot.uniformBuffer,
        0,
        new Float32Array([hdrLinear ? 1.0 : 0.0, Math.max(0, emissive), clearFirst ? 0.0 : 1.0, 0.0])
      );
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          clearFirst
            ? {
                view: this.srcView,
                loadOp: 'clear',
                clearValue: clearRgb
                  ? { r: clearRgb[0], g: clearRgb[1], b: clearRgb[2], a: 1 }
                  : { r: 0, g: 0, b: 0, a: 1 },
                storeOp: 'store',
              }
            : {
                view: this.srcView,
                loadOp: 'load',
                storeOp: 'store',
              },
        ],
      });
      pass.setPipeline(clearFirst ? this.opaqueStageBlitPipeline : this.alphaStageBlitPipeline);
      pass.setBindGroup(0, clearFirst ? slot.opaqueBindGroup : slot.alphaBindGroup);
      pass.draw(3, 1, 0, 0);
      pass.end();
    };

    if (overlay?.encodeStage) {
      overlay.encodeStage({
        encoder,
        srcView: this.srcView,
        srcW,
        srcH,
        stageFormat: this.stageFormat,
        hdrLinear,
        blitOverlaySlot: encodeBlitSlot,
        clearStage: (r, g, b) => {
          const lr = hdrLinear ? srgbChannelToLinear(r) : r;
          const lg = hdrLinear ? srgbChannelToLinear(g) : g;
          const lb = hdrLinear ? srgbChannelToLinear(b) : b;
          const clrPass = encoder.beginRenderPass({
            colorAttachments: [
              {
                view: this.srcView,
                loadOp: 'clear',
                clearValue: { r: lr, g: lg, b: lb, a: 1 },
                storeOp: 'store',
              },
            ],
          });
          clrPass.end();
        },
      });
    } else if (overlay?.encodeBackdrop) {
      overlay.encodeBackdrop(encoder, this.srcView, srcW, srcH);
      if (bgOverlayCanvas && bgOverlayCanvas.width > 0 && bgOverlayCanvas.height > 0) {
        encodeBlitSlot(0, 0, false);
      }
      if (overlay.encodeBeforeOptical) {
        overlay.encodeBeforeOptical(encoder, this.srcView, srcW, srcH);
      }
      if (fgCanvas && fgCanvas.width > 0 && fgCanvas.height > 0) {
        encodeBlitSlot(1, 0, false);
      }
    } else {
      if (this.stageUploadSlot) {
        const basePass = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: this.srcView,
              loadOp: 'clear',
              clearValue: { r: 0, g: 0, b: 0, a: 1 },
              storeOp: 'store',
            },
          ],
        });
        basePass.setPipeline(this.opaqueStageBlitPipeline);
        basePass.setBindGroup(0, this.stageUploadSlot.opaqueBindGroup);
        basePass.draw(3, 1, 0, 0);
        basePass.end();
      }
      if (overlay?.encodeBeforeOptical) {
        overlay.encodeBeforeOptical(encoder, this.srcView, srcW, srcH);
      }
      if (fgCanvas && fgCanvas.width > 0 && fgCanvas.height > 0) {
        encodeBlitSlot(1, 0, false);
      }
    }

    if (useBloom) {
      const anamorphicStretch = uniforms.bokehShape > 1.5 && uniforms.bokehShape < 2.5 ? 1.0 : 0.0;
      this.encodeDualKawaseBloom(
        encoder,
        srcW,
        srcH,
        uniforms.bloomThreshold ?? 0.94,
        uniforms.bloomRadius ?? 1.0,
        anamorphicStretch
      );
    }

    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.context.getCurrentTexture().createView(),
          loadOp: 'clear',
          clearValue: { r: uniforms.bgR, g: uniforms.bgG, b: uniforms.bgB, a: 1 },
          storeOp: 'store',
        },
      ],
    });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bindGroup);
    pass.draw(3, 1, 0, 0);
    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }

  dispose(): void {
    try {
      this.srcTexture?.destroy();
      this.srcTexture = null;
      this.srcView = null;
      this.stageUploadSlot?.texture?.destroy();
      this.stageUploadSlot?.uniformBuffer?.destroy();
      this.stageUploadSlot = null;
      for (const s of this.overlaySlots) {
        s?.texture?.destroy();
        s?.uniformBuffer?.destroy();
      }
      this.overlaySlots = [];
      for (const m of this.bloomMips) {
        m?.texture?.destroy();
      }
      this.bloomMips = [];
      for (const b of this.bloomUniformBuffers) {
        b?.destroy();
      }
      this.bloomUniformBuffers = [];
      this.hudTexture?.destroy();
      this.hudTexture = null;
      this.hudView = null;
      this.boundHudView = null;
      this.boundBloomView = null;
      this.uniformBuffer?.destroy();
      this.uniformBuffer = null;
      this.context?.unconfigure?.();
    } catch {
      // ignore cleanup errors
    }
  }
}
