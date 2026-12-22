import { clamp } from '../math.js';
import type { Prop } from '../reactive.js';
import { parseHexRgb01 } from '../webgpu.js';
import { evalLookProp, resolveLookProp, type BaseStageLook } from './types.js';

export type DitherMode = 'bayer2' | 'bayer4' | 'bayer8' | 'blueNoise';

export type DitherPalettePreset = 'mac1bit' | 'nothingRed' | 'blueprint' | 'paperInk';

export const DITHER_PALETTES: Record<DitherPalettePreset, readonly string[]> = {
  mac1bit: ['#09090B', '#F8FAFC'],
  nothingRed: ['#09090B', '#F5F5F7', '#EF4444'],
  blueprint: ['#0B192C', '#1E3A8A', '#93C5FD', '#F8FAFC'],
  paperInk: ['#18181B', '#71717A', '#E4E4E7', '#FAF9F6'],
};

export const DITHER_MODE_INDEX: Record<DitherMode, number> = {
  bayer2: 0,
  bayer4: 1,
  bayer8: 2,
  blueNoise: 3,
};

export interface DitherLookOptions {
  mode?: DitherMode;
  palette?: DitherPalettePreset | readonly string[];
  mix?: number | Prop<number>;
  cellSize?: number | Prop<number>;
  contrast?: number | Prop<number>;
}

function resolveDitherPalette(palette?: DitherPalettePreset | readonly string[]): string[] {
  if (!palette) {
    return [...DITHER_PALETTES.mac1bit];
  }
  if (typeof palette === 'string') {
    const preset = DITHER_PALETTES[palette];
    return preset ? [...preset] : [...DITHER_PALETTES.mac1bit];
  }
  const list = palette.slice(0, 4);
  if (list.length < 2) {
    return [...DITHER_PALETTES.mac1bit];
  }
  return [...list];
}

/**
 * Design-Engineer Bayer / Blue-Noise Dither look (M3.2 part 1).
 *
 * Resolution-locked screen-space cell snapping eliminates shimmering on slow pans,
 * while smooth `mix` (0..1) blends cleanly from full-color HDR into crisp ordered dither.
 */
export class DitherLook implements BaseStageLook {
  public readonly kind = 'dither' as const;
  public readonly mode: DitherMode;
  public readonly palette: string[];
  public readonly mix: Prop<number>;
  public readonly cellSize: Prop<number>;
  public readonly contrast: Prop<number>;

  constructor(opts: DitherLookOptions = {}) {
    this.mode = opts.mode ?? 'bayer4';
    this.palette = resolveDitherPalette(opts.palette);
    this.mix = resolveLookProp(opts.mix, 1);
    this.cellSize = resolveLookProp(opts.cellSize, 2);
    this.contrast = resolveLookProp(opts.contrast, 1.05);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getProps(): Prop<any>[] {
    return [this.mix, this.cellSize, this.contrast];
  }
}

export function ditherLook(opts?: DitherLookOptions): DitherLook {
  return new DitherLook(opts);
}

/** Pure deterministic ordered-dither threshold in `[0, 1)` matching `DITHER_POST_WGSL`. */
export function evaluateDitherThreshold(x: number, y: number, mode: DitherMode): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  if (mode === 'bayer2') {
    const mx = ((ix % 2) + 2) % 2;
    const my = ((iy % 2) + 2) % 2;
    const idx = my * 2 + mx;
    const lut = [0, 2, 3, 1];
    return (lut[idx] + 0.5) / 4;
  }
  if (mode === 'bayer4') {
    const mx = ((ix % 4) + 4) % 4;
    const my = ((iy % 4) + 4) % 4;
    const b2 = (a: number, b: number) => ((a & 1) ^ (b & 1)) * 2 + (b & 1);
    const val = b2(mx >> 1, my >> 1) + 4 * b2(mx, my);
    return (val + 0.5) / 16;
  }
  if (mode === 'bayer8') {
    const mx = ((ix % 8) + 8) % 8;
    const my = ((iy % 8) + 8) % 8;
    const b2 = (a: number, b: number) => ((a & 1) ^ (b & 1)) * 2 + (b & 1);
    const val =
      b2(mx >> 2, my >> 2) +
      4 * b2(mx >> 1, my >> 1) +
      16 * b2(mx, my);
    return (val + 0.5) / 64;
  }
  // Spatial IGN blue-noise approximation (temporally stable, zero flicker on slow pans)
  const d = ix * 0.06711056 + iy * 0.00583715;
  const frac1 = d - Math.floor(d);
  const h = 52.9829189 * frac1;
  return h - Math.floor(h);
}

/**
 * Pure TypeScript CPU reference matching `DITHER_POST_WGSL` for deterministic unit testing.
 * Maps input luminance `[0..1]` at cell `(x, y)` to one of the 2–4 palette hex colors.
 */
export function evaluateDitherPixel(
  lum: number,
  x: number,
  y: number,
  mode: DitherMode,
  palette: readonly string[]
): string {
  const count = Math.max(2, Math.min(4, palette.length));
  const threshold = evaluateDitherThreshold(x, y, mode);
  const levels = count - 1;
  const dithered = clamp(lum + (threshold - 0.5) / levels, 0, 1);
  const idx = clamp(Math.floor(dithered * levels + 0.5), 0, levels);
  return palette[idx] ?? palette[0] ?? '#09090B';
}

/**
 * Packs `DitherLook` uniforms into a 16-byte-aligned Float32Array (28 floats = 112 bytes).
 *
 * Layout:
 *  - d0: (width, height, cellSize, mix)
 *  - d1: (modeIndex, paletteCount, contrast, frameIndex)
 *  - d2: (timeSec, 0, 0, 0)
 *  - c0..c3: 4 sRGB palette colors `(r, g, b, 1)`
 */
export function packDitherUniforms(
  look: DitherLook,
  width: number,
  height: number,
  t: number,
  frameIndex = 0
): Float32Array {
  const buf = new Float32Array(28);
  const mixVal = clamp(evalLookProp(look.mix, t), 0, 1);
  const cellVal = Math.max(1, evalLookProp(look.cellSize, t));
  const contrastVal = clamp(evalLookProp(look.contrast, t), 0.25, 3.0);
  const modeIdx = DITHER_MODE_INDEX[look.mode] ?? 1;
  const count = clamp(look.palette.length, 2, 4);

  buf[0] = Math.max(1, width);
  buf[1] = Math.max(1, height);
  buf[2] = cellVal;
  buf[3] = mixVal;

  buf[4] = modeIdx;
  buf[5] = count;
  buf[6] = contrastVal;
  buf[7] = Number.isFinite(frameIndex) ? frameIndex : 0;

  buf[8] = Number.isFinite(t) ? t : 0;
  buf[9] = 0;
  buf[10] = 0;
  buf[11] = 0;

  for (let i = 0; i < 4; i++) {
    const hex = look.palette[Math.min(i, count - 1)] ?? '#09090B';
    const [r, g, b] = parseHexRgb01(hex);
    const base = 12 + i * 4;
    buf[base] = r;
    buf[base + 1] = g;
    buf[base + 2] = b;
    buf[base + 3] = 1;
  }

  return buf;
}

/**
 * Self-contained WebGPU post-process shader for `DitherLook`.
 * Supports `bayer2`, `bayer4`, `bayer8` (recursive bit-interleaved), and `blueNoise` (spatial IGN),
 * with resolution-locked screen-space cell snapping and smooth `mix` (0..1) blending.
 */
export const DITHER_POST_WGSL = /* wgsl */ `
struct DitherUniforms {
  // d0: (width, height, cellSize, mix)
  d0: vec4<f32>,
  // d1: (modeIndex: 0=bayer2, 1=bayer4, 2=bayer8, 3=blueNoise; paletteCount; contrast; frameIndex)
  d1: vec4<f32>,
  // d2: (timeSec, 0, 0, 0)
  d2: vec4<f32>,
  // 4 sRGB palette colors
  c0: vec4<f32>,
  c1: vec4<f32>,
  c2: vec4<f32>,
  c3: vec4<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var hdrTex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> u: DitherUniforms;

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

fn evalBayer2(cell: vec2<u32>) -> f32 {
  let v = bayer2Bit(cell.x, cell.y);
  return (f32(v) + 0.5) / 4.0;
}

fn evalBayer4(cell: vec2<u32>) -> f32 {
  let v = bayer2Bit(cell.x >> 1u, cell.y >> 1u) + 4u * bayer2Bit(cell.x, cell.y);
  return (f32(v) + 0.5) / 16.0;
}

fn evalBayer8(cell: vec2<u32>) -> f32 {
  let v =
    bayer2Bit(cell.x >> 2u, cell.y >> 2u) +
    4u * bayer2Bit(cell.x >> 1u, cell.y >> 1u) +
    16u * bayer2Bit(cell.x, cell.y);
  return (f32(v) + 0.5) / 64.0;
}

fn evalBlueNoise(cellF: vec2<f32>) -> f32 {
  return fract(52.9829189 * fract(dot(cellF, vec2<f32>(0.06711056, 0.00583715))));
}

fn paletteColor(idx: i32) -> vec3<f32> {
  if (idx <= 0) { return u.c0.rgb; }
  if (idx == 1) { return u.c1.rgb; }
  if (idx == 2) { return u.c2.rgb; }
  return u.c3.rgb;
}

@fragment
fn fs_dither(inp: VsOut) -> @location(0) vec4<f32> {
  let dims = max(u.d0.xy, vec2<f32>(1.0));
  let cellSize = max(1.0, u.d0.z);
  let mixAmt = clamp(u.d0.w, 0.0, 1.0);
  let modeIdx = u.d1.x;
  let palCount = clamp(u.d1.y, 2.0, 4.0);
  let contrast = u.d1.z;

  let origLin = max(textureSampleLevel(hdrTex, samp, inp.uv, 0.0).rgb, vec3<f32>(0.0));
  let origSrgb = linToSrgb(origLin);

  if (mixAmt <= 0.001) {
    return vec4<f32>(origSrgb, 1.0);
  }

  // Resolution-locked screen-space cell snapping (zero shimmer on slow camera pans)
  let cellF = floor(inp.pos.xy / cellSize);
  let cellU = vec2<u32>(max(cellF, vec2<f32>(0.0)));
  let sampleUv = clamp(((cellF + vec2<f32>(0.5)) * cellSize) / dims, vec2<f32>(0.0005), vec2<f32>(0.9995));
  let cellLin = max(textureSampleLevel(hdrTex, samp, sampleUv, 0.0).rgb, vec3<f32>(0.0));
  let cellSrgb = linToSrgb(cellLin);

  let rawLum = dot(cellSrgb, vec3<f32>(0.2126, 0.7152, 0.0722));
  let lum = clamp((rawLum - 0.5) * contrast + 0.5, 0.0, 1.0);

  var threshold = 0.5;
  if (modeIdx < 0.5) {
    threshold = evalBayer2(cellU);
  } else if (modeIdx < 1.5) {
    threshold = evalBayer4(cellU);
  } else if (modeIdx < 2.5) {
    threshold = evalBayer8(cellU);
  } else {
    threshold = evalBlueNoise(cellF);
  }

  let levels = max(1.0, palCount - 1.0);
  let ditheredLum = clamp(lum + (threshold - 0.5) / levels, 0.0, 1.0);
  let idx = clamp(i32(floor(ditheredLum * levels + 0.5)), 0, i32(levels));
  let ditherCol = paletteColor(idx);

  return vec4<f32>(mix(origSrgb, ditherCol, mixAmt), 1.0);
}
`;
