import { clamp } from '../math.js';
import type { Prop } from '../reactive.js';
import { evalLookProp, resolveLookProp, type BaseStageLook } from './types.js';

export type PixelPalettePreset = 'amberP3' | 'greenP1' | 'gameboy' | 'pico8' | 'snes' | 'none';

export type LuminancePaletteName = 'amberP3' | 'greenP1' | 'gameboy';

export const PIXEL_PALETTES: Record<LuminancePaletteName | 'pico8', readonly string[]> = {
  amberP3: ['#1A0A00', '#8F4200', '#FFB000', '#FFF0A8'],
  greenP1: ['#041A08', '#146E24', '#33FF55', '#C8FFD0'],
  gameboy: ['#0F380F', '#306230', '#8BAC0F', '#9BBC0F'],
  pico8: [
    '#000000', '#1D2B53', '#7E2553', '#008751',
    '#AB5236', '#5F574F', '#C2C3C7', '#FFF1E8',
    '#FF004D', '#FFA300', '#FFEC27', '#00E436',
    '#29ADFF', '#83769C', '#FF77A8', '#FFCCAA',
  ],
};

export const PIXEL_PALETTE_PRESET_INDEX: Record<PixelPalettePreset, number> = {
  none: 0,
  snes: 1,
  pico8: 2,
  gameboy: 3,
  amberP3: 4,
  greenP1: 5,
};

export interface PixelCrtOptions {
  enabled?: boolean;
  scanlines?: number;
  mask?: number;
  curvature?: number;
  bloom?: number;
}

export interface ResolvedPixelCrt {
  enabled: boolean;
  scanlines: number;
  mask: number;
  curvature: number;
  bloom: number;
}

export interface PixelLookOptions {
  virtualHeight?: number;
  palette?: PixelPalettePreset;
  outline?: number | Prop<number>;
  dither?: number | Prop<number>;
  mix?: number | Prop<number>;
  crt?: boolean | PixelCrtOptions;
}

function resolveCrtOptions(crt?: boolean | PixelCrtOptions): ResolvedPixelCrt {
  if (!crt) {
    return { enabled: false, scanlines: 0, mask: 0, curvature: 0, bloom: 0 };
  }
  if (crt === true) {
    return { enabled: true, scanlines: 0.42, mask: 0.35, curvature: 0.12, bloom: 0.28 };
  }
  if (crt.enabled === false) {
    return { enabled: false, scanlines: 0, mask: 0, curvature: 0, bloom: 0 };
  }
  return {
    enabled: true,
    scanlines: clamp(crt.scanlines ?? 0.42, 0, 1),
    mask: clamp(crt.mask ?? 0.35, 0, 1),
    curvature: clamp(crt.curvature ?? 0.12, 0, 0.5),
    bloom: clamp(crt.bloom ?? 0.28, 0, 1.5),
  };
}

/**
 * Pre-Projected Crisp Low-Res Pixel & Physical Sony PVM CRT Look (M3.3).
 *
 * Computes exact integer-snapped virtual framebuffer dimensions (e.g. 480x270 for 16:9),
 * performs crisp nearest-neighbor virtual-pixel sampling, 1-texel silhouette outlines,
 * authentic luminance-mapped phosphor/handheld palettes (`amberP3`, `greenP1`, `gameboy`),
 * and optional post-upscale physical Sony PVM aperture grille + scanlines + curvature.
 */
export class PixelLook implements BaseStageLook {
  public readonly kind = 'pixel' as const;
  public readonly virtualHeight: number;
  public readonly palette: PixelPalettePreset;
  public readonly outline: Prop<number>;
  public readonly dither: Prop<number>;
  public readonly mix: Prop<number>;
  public readonly crt: ResolvedPixelCrt;

  constructor(opts: PixelLookOptions = {}) {
    this.virtualHeight = Math.max(16, Math.round(opts.virtualHeight ?? 270));
    this.palette = opts.palette ?? 'none';
    this.outline = resolveLookProp(opts.outline, 0.25);
    this.dither = resolveLookProp(opts.dither, 0.35);
    this.mix = resolveLookProp(opts.mix, 1);
    this.crt = resolveCrtOptions(opts.crt);
  }

  /** Returns exact integer-snapped virtual framebuffer dimensions (e.g. 1920x1080 -> 480x270). */
  getVirtualDimensions(outputWidth: number, outputHeight: number): { width: number; height: number } {
    const outW = Math.max(1, outputWidth);
    const outH = Math.max(1, outputHeight);
    const vh = Math.max(16, Math.round(this.virtualHeight));
    const aspect = outW / outH;
    const vw = Math.max(16, Math.round(vh * aspect));
    return { width: vw, height: vh };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getProps(): Prop<any>[] {
    return [this.outline, this.dither, this.mix];
  }
}

export function pixelLook(opts?: PixelLookOptions): PixelLook {
  return new PixelLook(opts);
}

/**
 * Pure TypeScript CPU reference for authentic Rec.709 luminance-mapped 4-tone palettes
 * (`amberP3`, `greenP1`, `gameboy`) matching `PIXEL_POST_WGSL`.
 *
 * Maps RGB `[0..1]` via luminance to discrete phosphor/LCD stops (never naive RGB tinting).
 */
export function mapLuminancePalette(
  r: number,
  g: number,
  b: number,
  palette: LuminancePaletteName | readonly string[]
): string {
  const stops = typeof palette === 'string' ? PIXEL_PALETTES[palette] : palette;
  const count = Math.max(2, stops.length);
  const lum = clamp(0.2126 * clamp(r, 0, 1) + 0.7152 * clamp(g, 0, 1) + 0.0722 * clamp(b, 0, 1), 0, 1);
  const idx = clamp(Math.floor(lum * count), 0, count - 1);
  return stops[idx] ?? stops[0] ?? '#000000';
}

/**
 * Packs `PixelLook` uniforms into a 16-byte-aligned Float32Array (16 floats = 64 bytes).
 *
 * Layout:
 *  - p0: (outWidth, outHeight, virtualW, virtualH)
 *  - p1: (paletteIndex, outline, dither, mix)
 *  - p2: (crtEnabled, scanlines, mask, curvature)
 *  - p3: (crtBloom, frameIndex, timeSec, 0)
 */
export function packPixelUniforms(
  look: PixelLook,
  outputWidth: number,
  outputHeight: number,
  t: number,
  frameIndex = 0
): Float32Array {
  const buf = new Float32Array(16);
  const outW = Math.max(1, outputWidth);
  const outH = Math.max(1, outputHeight);
  const { width: vw, height: vh } = look.getVirtualDimensions(outW, outH);

  buf[0] = outW;
  buf[1] = outH;
  buf[2] = vw;
  buf[3] = vh;

  buf[4] = PIXEL_PALETTE_PRESET_INDEX[look.palette] ?? 0;
  buf[5] = clamp(evalLookProp(look.outline, t), 0, 1);
  buf[6] = clamp(evalLookProp(look.dither, t), 0, 1);
  buf[7] = clamp(evalLookProp(look.mix, t), 0, 1);

  buf[8] = look.crt.enabled ? 1 : 0;
  buf[9] = look.crt.scanlines;
  buf[10] = look.crt.mask;
  buf[11] = look.crt.curvature;

  buf[12] = look.crt.bloom;
  buf[13] = Number.isFinite(frameIndex) ? frameIndex : 0;
  buf[14] = Number.isFinite(t) ? t : 0;
  buf[15] = 0;

  return buf;
}

/**
 * Self-contained WebGPU post-process shader for `PixelLook`.
 * Implements crisp nearest-neighbor virtual-pixel sampling, 1-texel silhouette outlines,
 * authentic luminance-mapped `amberP3` / `greenP1` / `gameboy` / `pico8` / `snes` palettes,
 * and optional post-upscale physical Sony PVM CRT aperture grille + scanlines + curvature.
 */
export const PIXEL_POST_WGSL = /* wgsl */ `
struct PixelUniforms {
  // p0: (outWidth, outHeight, virtualW, virtualH)
  p0: vec4<f32>,
  // p1: (paletteIndex: 0=none, 1=snes, 2=pico8, 3=gameboy, 4=amberP3, 5=greenP1; outline; dither; mix)
  p1: vec4<f32>,
  // p2: (crtEnabled, scanlines, mask, curvature)
  p2: vec4<f32>,
  // p3: (crtBloom, frameIndex, timeSec, 0)
  p3: vec4<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var hdrTex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> u: PixelUniforms;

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

fn bayer2Bit(x: u32, y: u32) -> u32 {
  return (((x & 1u) ^ (y & 1u)) << 1u) | (y & 1u);
}

fn bayer4Centered(cell: vec2<u32>) -> f32 {
  let v = bayer2Bit(cell.x >> 1u, cell.y >> 1u) + 4u * bayer2Bit(cell.x, cell.y);
  return (f32(v) + 0.5) / 16.0 - 0.5;
}

fn crispPixelSample(uv: vec2<f32>, vDims: vec2<f32>) -> vec3<f32> {
  let cell = floor(clamp(uv, vec2<f32>(0.0), vec2<f32>(0.99999)) * vDims);
  let snappedUv = clamp((cell + vec2<f32>(0.5)) / vDims, vec2<f32>(0.0005), vec2<f32>(0.9995));
  let lin = max(textureSampleLevel(hdrTex, samp, snappedUv, 0.0).rgb, vec3<f32>(0.0));
  return linToSrgb(lin);
}

fn mapAmberP3(col: vec3<f32>, ditherOff: f32) -> vec3<f32> {
  let lum = clamp(dot(col, vec3<f32>(0.2126, 0.7152, 0.0722)) + ditherOff * 0.22, 0.0, 1.0);
  let idx = clamp(i32(floor(lum * 4.0)), 0, 3);
  if (idx == 0) { return vec3<f32>(0.102, 0.039, 0.000); } // #1A0A00
  if (idx == 1) { return vec3<f32>(0.561, 0.259, 0.000); } // #8F4200
  if (idx == 2) { return vec3<f32>(1.000, 0.690, 0.000); } // #FFB000
  return vec3<f32>(1.000, 0.941, 0.659);                   // #FFF0A8
}

fn mapGreenP1(col: vec3<f32>, ditherOff: f32) -> vec3<f32> {
  let lum = clamp(dot(col, vec3<f32>(0.2126, 0.7152, 0.0722)) + ditherOff * 0.22, 0.0, 1.0);
  let idx = clamp(i32(floor(lum * 4.0)), 0, 3);
  if (idx == 0) { return vec3<f32>(0.016, 0.102, 0.031); } // #041A08
  if (idx == 1) { return vec3<f32>(0.078, 0.431, 0.141); } // #146E24
  if (idx == 2) { return vec3<f32>(0.200, 1.000, 0.333); } // #33FF55
  return vec3<f32>(0.784, 1.000, 0.816);                   // #C8FFD0
}

fn mapGameboy(col: vec3<f32>, ditherOff: f32) -> vec3<f32> {
  let lum = clamp(dot(col, vec3<f32>(0.2126, 0.7152, 0.0722)) + ditherOff * 0.22, 0.0, 1.0);
  let idx = clamp(i32(floor(lum * 4.0)), 0, 3);
  if (idx == 0) { return vec3<f32>(0.059, 0.220, 0.059); } // #0F380F
  if (idx == 1) { return vec3<f32>(0.188, 0.384, 0.188); } // #306230
  if (idx == 2) { return vec3<f32>(0.545, 0.675, 0.059); } // #8BAC0F
  return vec3<f32>(0.608, 0.737, 0.059);                   // #9BBC0F
}

fn mapPico8(col: vec3<f32>) -> vec3<f32> {
  var pal = array<vec3<f32>, 16>(
    vec3<f32>(0.000, 0.000, 0.000), vec3<f32>(0.114, 0.169, 0.325),
    vec3<f32>(0.494, 0.145, 0.325), vec3<f32>(0.000, 0.529, 0.318),
    vec3<f32>(0.671, 0.322, 0.212), vec3<f32>(0.373, 0.341, 0.310),
    vec3<f32>(0.761, 0.765, 0.780), vec3<f32>(1.000, 0.945, 0.910),
    vec3<f32>(1.000, 0.000, 0.302), vec3<f32>(1.000, 0.639, 0.000),
    vec3<f32>(1.000, 0.925, 0.153), vec3<f32>(0.000, 0.894, 0.212),
    vec3<f32>(0.161, 0.678, 1.000), vec3<f32>(0.514, 0.463, 0.612),
    vec3<f32>(1.000, 0.467, 0.659), vec3<f32>(1.000, 0.800, 0.667)
  );
  var best = pal[0];
  var bestDist = 1e9;
  for (var i: i32 = 0; i < 16; i = i + 1) {
    let d = col - pal[i];
    let dist = dot(d, d);
    if (dist < bestDist) {
      bestDist = dist;
      best = pal[i];
    }
  }
  return best;
}

fn applyBarrelCurvature(uv: vec2<f32>, k: f32) -> vec2<f32> {
  if (k <= 0.001) { return uv; }
  let c = uv * 2.0 - vec2<f32>(1.0);
  let r2 = dot(c, c);
  let warped = c * (1.0 + k * 0.22 * r2);
  return warped * 0.5 + vec2<f32>(0.5);
}

@fragment
fn fs_pixel(inp: VsOut) -> @location(0) vec4<f32> {
  let outDims = max(u.p0.xy, vec2<f32>(1.0));
  let vDims = max(u.p0.zw, vec2<f32>(16.0));
  let palIdx = u.p1.x;
  let outlineAmt = clamp(u.p1.y, 0.0, 1.0);
  let ditherAmt = clamp(u.p1.z, 0.0, 1.0);
  let mixAmt = clamp(u.p1.w, 0.0, 1.0);

  let crtEnabled = u.p2.x > 0.5;
  let scanlineAmt = clamp(u.p2.y, 0.0, 1.0);
  let maskAmt = clamp(u.p2.z, 0.0, 1.0);
  let curvature = clamp(u.p2.w, 0.0, 0.5);
  let crtBloom = clamp(u.p3.x, 0.0, 1.5);

  let origSrgb = linToSrgb(max(textureSampleLevel(hdrTex, samp, inp.uv, 0.0).rgb, vec3<f32>(0.0)));
  if (mixAmt <= 0.001) {
    return vec4<f32>(origSrgb, 1.0);
  }

  let sampleUv = select(inp.uv, applyBarrelCurvature(inp.uv, curvature), crtEnabled);
  let inBounds = sampleUv.x >= 0.0 && sampleUv.x <= 1.0 && sampleUv.y >= 0.0 && sampleUv.y <= 1.0;
  if (!inBounds) {
    return vec4<f32>(mix(origSrgb, vec3<f32>(0.012, 0.012, 0.016), mixAmt), 1.0);
  }

  let cellF = floor(sampleUv * vDims);
  let cellU = vec2<u32>(max(cellF, vec2<f32>(0.0)));
  let stepUv = vec2<f32>(1.0) / vDims;

  let raw = crispPixelSample(sampleUv, vDims);
  let b = bayer4Centered(cellU) * ditherAmt;

  var col = raw;
  if (palIdx > 4.5) {
    col = mapGreenP1(raw, b);
  } else if (palIdx > 3.5) {
    col = mapAmberP3(raw, b);
  } else if (palIdx > 2.5) {
    col = mapGameboy(raw, b);
  } else if (palIdx > 1.5) {
    col = mapPico8(clamp(raw + vec3<f32>(b * 0.16), vec3<f32>(0.0), vec3<f32>(1.0)));
  } else if (palIdx > 0.5) {
    // Authentic 15-bit SNES RGB555 quantization (31 steps per channel)
    let q = clamp(raw + vec3<f32>(b / 31.0), vec3<f32>(0.0), vec3<f32>(1.0));
    col = floor(q * 31.0 + 0.5) / 31.0;
  }

  // 1-texel virtual-grid silhouette outline detection
  if (outlineAmt > 0.01) {
    let cL = crispPixelSample(sampleUv + vec2<f32>(-stepUv.x, 0.0), vDims);
    let cR = crispPixelSample(sampleUv + vec2<f32>( stepUv.x, 0.0), vDims);
    let cU = crispPixelSample(sampleUv + vec2<f32>(0.0, -stepUv.y), vDims);
    let cD = crispPixelSample(sampleUv + vec2<f32>(0.0,  stepUv.y), vDims);
    let diff = max(max(length(raw - cL), length(raw - cR)), max(length(raw - cU), length(raw - cD)));
    let edge = smoothstep(0.22, 0.48, diff);
    var inkCol = vec3<f32>(0.04, 0.03, 0.06);
    if (palIdx > 4.5) {
      inkCol = vec3<f32>(0.016, 0.102, 0.031);
    } else if (palIdx > 3.5) {
      inkCol = vec3<f32>(0.102, 0.039, 0.000);
    } else if (palIdx > 2.5) {
      inkCol = vec3<f32>(0.059, 0.220, 0.059);
    }
    col = mix(col, inkCol, edge * outlineAmt * 0.78);
  }

  // Optional post-upscale physical Sony PVM CRT stage
  if (crtEnabled) {
    // Beam-modulated scanlines (brighter phosphors widen the electron beam)
    let vFrac = fract(sampleUv.y * vDims.y);
    let scanDist = abs(vFrac - 0.5) * 2.0;
    let lum = dot(col, vec3<f32>(0.2126, 0.7152, 0.0722));
    let beamWidth = mix(0.62, 0.96, lum);
    let scanMask = 1.0 - smoothstep(beamWidth * 0.45, beamWidth, scanDist);
    col = col * mix(1.0, 0.42 + 0.68 * scanMask, scanlineAmt);

    // Sony PVM RGB phosphor aperture grille triad mask
    let triad = i32(floor(inp.pos.x)) % 3;
    var grille = vec3<f32>(1.0);
    if (triad == 0) {
      grille = vec3<f32>(1.14, 0.86, 0.86);
    } else if (triad == 1) {
      grille = vec3<f32>(0.86, 1.14, 0.86);
    } else {
      grille = vec3<f32>(0.86, 0.86, 1.14);
    }
    col = col * mix(vec3<f32>(1.0), grille, maskAmt);

    // Subtle phosphor bloom halo
    if (crtBloom > 0.01) {
      let bL = crispPixelSample(sampleUv + vec2<f32>(-stepUv.x, 0.0), vDims);
      let bR = crispPixelSample(sampleUv + vec2<f32>( stepUv.x, 0.0), vDims);
      let bU = crispPixelSample(sampleUv + vec2<f32>(0.0, -stepUv.y), vDims);
      let bD = crispPixelSample(sampleUv + vec2<f32>(0.0,  stepUv.y), vDims);
      let halo = (bL + bR + bU + bD) * 0.25;
      col = clamp(col + halo * halo * crtBloom * 0.35, vec3<f32>(0.0), vec3<f32>(1.0));
    }

    // Subtle CRT glass reflection sheen + corner bezel vignette
    let centered = sampleUv - vec2<f32>(0.5);
    let vig = 1.0 - smoothstep(0.42, 0.76, length(centered));
    let sheen = smoothstep(0.55, 1.0, 1.0 - length(sampleUv - vec2<f32>(0.24, 0.16))) * 0.035;
    col = clamp(col * (0.88 + 0.12 * vig) + vec3<f32>(sheen), vec3<f32>(0.0), vec3<f32>(1.0));
  }

  return vec4<f32>(mix(origSrgb, col, mixAmt), 1.0);
}
`;
