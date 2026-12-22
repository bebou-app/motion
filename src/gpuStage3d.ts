/**
 * True 3D WebGPU Stage Renderer (`GpuStage3D`) for Bebou Motion v2.
 *
 * Renders a reactive `Stage` + nested `Group3D` / `Node3D` hierarchy using:
 *  - Full 4x4 column-major `MVP = P * V * M_world` perspective matrices (WebGPU clip Z in [0, 1])
 *  - Back-to-front view-space depth sorting + near-plane frustum guard (clean fly-throughs)
 *  - Dirty-hash GPU texture caching & zero-copy `HTMLVideoElement`/`ImageBitmap` upload
 *  - Lazy 6-level linear premultiplied `rgba16float` mipmap pyramids + 20-tap Vogel circular DoF bokeh
 *  - Per-vertex screen-space velocity motion blur (`prevMVP` vs `currMVP`) with near-plane clamp
 *  - Optional analytical infinite studio floor with anti-aliased grid + soft contact/ambient shadows
 *  - Linear `rgba16float` HDR stage with midtone-preserving AgX / ACES tone-mapping + IGN dither
 *  - Automatic Canvas 2D fallback when WebGPU is unavailable.
 */

import {
  BOKEH_CELLS_WGSL,
  BOKEH_COMPOSITE_WGSL,
  BOKEH_GATHER_WGSL,
  BOKEH_UNIFORM_BYTES,
  STAGE3D_COC_WGSL,
  computeBokehPyramidLayout,
  packBokehUniforms,
} from './bokeh.js';
import {
  DITHER_WAVE_CARD_WGSL,
  DITHER_WAVE_UNIFORM_BYTES,
  DitherWaveCard,
  packDitherWaveUniforms,
} from './blocks/ditherWaveCard.js';
import {
  LIGHT_RIBBON_3D_WGSL,
  LIGHT_RIBBON_UNIFORM_BYTES,
  LightRibbon3D,
  packLightRibbonUniforms,
} from './blocks/lightRibbon3d.js';
import {
  getLiquidGlassMaterialDefaults,
  LIQUID_GLASS_3D_WGSL,
  LIQUID_GLASS_UNIFORM_BYTES,
  LiquidGlass3D,
  packLiquidGlassUniforms,
} from './blocks/liquidGlass3d.js';
import { traceRoundedRect } from './blocks/utils.js';
import {
  ASCII_POST_WGSL,
  AsciiLook,
  DITHER_POST_WGSL,
  DitherLook,
  HALFTONE_POST_WGSL,
  HalftoneLook,
  MACRO_SCREEN_POST_WGSL,
  MacroScreenLook,
  PIXEL_POST_WGSL,
  PixelLook,
  SPATIAL_GLASS_POST_WGSL,
  SpatialGlassLook,
  evalLookProp,
  packAsciiUniforms,
  packDitherUniforms,
  packHalftoneUniforms,
  packMacroScreenUniforms,
  packPixelUniforms,
  packSpatialGlassUniforms,
  type BaseStageLook,
} from './looks/index.js';
import { clamp } from './math.js';
import {
  mat4Invert,
  mat4Multiply,
  mat4TransformPoint,
  type Mat4,
  type Node3D,
  type Stage,
} from './stage.js';
import type { RenderAssetSource, ToneMapMode } from './types.js';
import { getSharedWebGPUDevice, parseHexRgb01, srgbChannelToLinear } from './webgpu.js';

export interface StudioFloorOptions {
  /** World Y coordinate of the studio floor plane (default -320) */
  y?: number;
  /** Base floor color hex (default follows stage background) */
  color?: string;
  /** Subtle grid line color hex (default '#CBD5E1' on light / '#27272A' on dark) */
  gridColor?: string;
  /** World-space spacing between grid lines (default 120) */
  gridSpacing?: number;
  /** Radial distance where floor fades cleanly into background (default 2400) */
  fadeRadius?: number;
  /** Analytical contact + ambient shadow strength (0..1, default 0.34) */
  shadowOpacity?: number;
}

export type StageQualityMode = 'auto' | 'high' | 'mobile';

export type GlassScissorRect = readonly [number, number, number, number];

/** Detects touch/mobile viewports where GPU fill-rate & thermal headroom favor mobile quality scaling. */
export function detectMobileGpuHint(quality: StageQualityMode = 'auto'): boolean {
  if (quality === 'mobile') return true;
  if (quality === 'high') return false;
  if (typeof window === 'undefined') return false;
  try {
    if (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) {
      return true;
    }
  } catch {
    // Ignore matchMedia errors in restricted environments
  }
  const hasTouch = typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 0;
  const screenMin =
    typeof window.screen !== 'undefined'
      ? Math.min(window.screen.width || Infinity, window.screen.height || Infinity)
      : Infinity;
  if (hasTouch && screenMin <= 932) {
    return true;
  }
  if (typeof window.innerWidth === 'number' && window.innerWidth > 0 && window.innerWidth <= 768) {
    return true;
  }
  return false;
}

/** Returns true if two pixel-space `(x, y, w, h)` scissor rects overlap. */
export function rectsOverlap(a: GlassScissorRect, b: GlassScissorRect): boolean {
  return a[0] < b[0] + b[2] && a[0] + a[2] > b[0] && a[1] < b[1] + b[3] && a[1] + a[3] > b[1];
}

/**
 * Computes a conservative screen-space scissor rect `(x, y, w, h)` for a `LiquidGlass3D` slab.
 *
 * Transforms the 8 corners of the padded local AABB (including the convex cushion dome bound
 * along `z`) into clip space. Returns `[0, 0, targetW, targetH]` if any corner crosses the
 * near plane (`w <= 0.1`), and `null` when the padded slab lies completely outside the viewport.
 */
export function computeGlassScissorRect(
  width: number,
  height: number,
  worldMatrix: Mat4,
  vp: Mat4,
  halfD: number,
  targetW: number,
  targetH: number
): GlassScissorRect | null {
  const halfW = width * 0.5;
  const halfH = height * 0.5;
  const padLocal = 32;
  const padXY = padLocal;
  const padZ = Math.max(padLocal, Math.min(halfD * 0.48, Math.min(halfW, halfH) * 0.11) + 16);
  const mvp = mat4Multiply(vp, worldMatrix);

  const ex = halfW + padXY;
  const ey = halfH + padXY;
  const ez = halfD + padZ;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const clip = mat4TransformPoint(mvp, sx * ex, sy * ey, sz * ez);
        if (!Number.isFinite(clip[3]) || clip[3] <= 0.1) {
          return [0, 0, targetW, targetH];
        }
        const invW = 1 / clip[3];
        const px = (clip[0] * invW * 0.5 + 0.5) * targetW;
        const py = (0.5 - clip[1] * invW * 0.5) * targetH;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
    return [0, 0, targetW, targetH];
  }

  const padPx = 16;
  const x0 = Math.floor(clamp(minX - padPx, 0, targetW));
  const y0 = Math.floor(clamp(minY - padPx, 0, targetH));
  const x1 = Math.ceil(clamp(maxX + padPx, 0, targetW));
  const y1 = Math.ceil(clamp(maxY + padPx, 0, targetH));

  const sw = x1 - x0;
  const sh = y1 - y0;
  if (sw <= 0 || sh <= 0) {
    return null;
  }
  return [x0, y0, sw, sh];
}

export interface GpuStage3DOptions {
  width?: number;
  height?: number;
  dpr?: number;
  toneMap?: ToneMapMode;
  floor?: boolean | StudioFloorOptions;
  maxTextureDim?: number;
  /** Rendering quality tier (`'auto'` selects mobile fast-path on touch/phone viewports). */
  quality?: StageQualityMode;
  /** Optional explicit fallback flag for testing Canvas 2D path */
  preferWebGPU?: boolean;
}

export interface RenderStageOptions {
  dt?: number;
  skipSeek?: boolean;
  frameIndex?: number;
}

const MAX_MIP_LEVELS = 6;
const MAX_SHADOW_CASTERS = 16;
const BUF_UNIFORM = 0x0040;
const BUF_COPY_DST = 0x0008;
const TEX_COPY_SRC = 0x01;
const TEX_COPY_DST = 0x02;
const TEX_TEXTURE_BINDING = 0x04;
const TEX_RENDER_ATTACHMENT = 0x10;

const MIP_CONVERT_WGSL = /* wgsl */ `
struct VsOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32> };
@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var srcTex: texture_2d<f32>;

@vertex
fn vs_full(@builtin(vertex_index) vid: u32) -> VsOut {
  var pts = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  let p = pts[vid];
  var out: VsOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

fn srgbToLin(c: vec3<f32>) -> vec3<f32> {
  let x = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  return select(x / 12.92, pow((x + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4)), x > vec3<f32>(0.04045));
}

@fragment
fn fs_convert(inp: VsOut) -> @location(0) vec4<f32> {
  let s = textureSampleLevel(srcTex, samp, inp.uv, 0.0);
  if (s.a <= 1e-4) { return vec4<f32>(0.0); }
  // copyExternalImageToTexture defaults to straight alpha (premultipliedAlpha: false)
  let lin = srgbToLin(clamp(s.rgb, vec3<f32>(0.0), vec3<f32>(1.0)));
  return vec4<f32>(lin * s.a, s.a);
}

@fragment
fn fs_down(inp: VsOut) -> @location(0) vec4<f32> {
  let dims = vec2<f32>(textureDimensions(srcTex, 0));
  let t = vec2<f32>(0.5) / max(dims, vec2<f32>(1.0));
  let c0 = textureSampleLevel(srcTex, samp, clamp(inp.uv + vec2<f32>(-t.x, -t.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
  let c1 = textureSampleLevel(srcTex, samp, clamp(inp.uv + vec2<f32>( t.x, -t.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
  let c2 = textureSampleLevel(srcTex, samp, clamp(inp.uv + vec2<f32>(-t.x,  t.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
  let c3 = textureSampleLevel(srcTex, samp, clamp(inp.uv + vec2<f32>( t.x,  t.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
  return (c0 + c1 + c2 + c3) * 0.25;
}
`;

const STUDIO_FLOOR_WGSL = /* wgsl */ `
struct FloorUniforms {
  vp: mat4x4<f32>,
  // f0: (floorY, gridSpacing, fadeRadius, shadowOpacity)
  f0: vec4<f32>,
  // f1: (floorR, floorG, floorB, casterCount)
  f1: vec4<f32>,
  // f2: (gridR, gridG, gridB, bgR)
  f2: vec4<f32>,
  // f3: (bgG, bgB, camX, camZ)
  f3: vec4<f32>,
  // 16 casters x 2 vec4s: [2*i] = (cx, elevation, cz, halfW), [2*i+1] = (halfD, opacity, 0, 0)
  casters: array<vec4<f32>, 32>,
};

@group(0) @binding(0) var<uniform> u: FloorUniforms;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
};

@vertex
fn vs_floor(@builtin(vertex_index) vid: u32) -> VsOut {
  let extent = max(2400.0, u.f0.z * 2.2);
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0),
    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, 1.0), vec2<f32>(-1.0, 1.0)
  );
  let c = corners[vid];
  let wp = vec3<f32>(u.f3.z + c.x * extent, u.f0.x, u.f3.w + c.y * extent);
  var out: VsOut;
  out.pos = u.vp * vec4<f32>(wp, 1.0);
  out.worldPos = wp;
  return out;
}

@fragment
fn fs_floor(inp: VsOut) -> @location(0) vec4<f32> {
  let spacing = max(16.0, u.f0.y);
  let fadeR = max(200.0, u.f0.z);
  let shadowOp = u.f0.w;
  let floorCol = u.f1.rgb;
  let count = i32(u.f1.w + 0.5);
  let gridCol = u.f2.rgb;
  let bgCol = vec3<f32>(u.f2.w, u.f3.x, u.f3.y);

  let coord = inp.worldPos.xz / spacing;
  let gridUv = abs(fract(coord - 0.5) - 0.5) / max(fwidth(coord), vec2<f32>(0.002));
  let line = 1.0 - min(min(gridUv.x, gridUv.y), 1.0);

  let distCam = length(inp.worldPos.xz - vec2<f32>(u.f3.z, u.f3.w));
  let fade = 1.0 - smoothstep(fadeR * 0.35, fadeR, distCam);
  var col = mix(floorCol, gridCol, line * 0.22 * fade);

  var shadow = 0.0;
  for (var i: i32 = 0; i < 16; i = i + 1) {
    if (i >= count) { break; }
    let c0 = u.casters[i * 2];
    let c1 = u.casters[i * 2 + 1];
    let elev = max(0.0, c0.y);
    let halfW = max(12.0, c0.w);
    let halfD = max(12.0, c1.x);
    let op = c1.y;
    let dx = abs(inp.worldPos.x - c0.x) - halfW * 0.78;
    let dz = abs(inp.worldPos.z - c0.z) - halfD * 0.78;
    let dBox = length(max(vec2<f32>(dx, dz), vec2<f32>(0.0)));
    let spread = 24.0 + elev * 0.42;
    let contact = exp(-dBox * dBox / max(100.0, spread * spread * 0.35)) * (1.0 / (1.0 + elev * 0.0055));
    let ambient = exp(-dBox / max(32.0, spread * 1.45)) * 0.45 * (1.0 / (1.0 + elev * 0.0028));
    shadow = max(shadow, (contact * 0.65 + ambient) * op);
  }

  col = col * (1.0 - clamp(shadow * shadowOp, 0.0, 0.65) * fade);
  let outCol = mix(bgCol, col, fade);
  return vec4<f32>(outCol, 1.0);
}
`;

const STAGE3D_QUAD_WGSL = /* wgsl */ `
struct QuadUniforms {
  currMVP: mat4x4<f32>,
  prevMVP: mat4x4<f32>,
  modelView: mat4x4<f32>,
  // q0: (halfW, halfH, opacity, emissiveGain)
  q0: vec4<f32>,
  // q1: (focusDistance, aperture, frameIndex, maxMip)
  q1: vec4<f32>,
  // q2: (outW, outH, texW, texH)
  q2: vec4<f32>,
  // q3: (nearPlane, velocityScale, oledIntensity, oledPitch)
  q3: vec4<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var quadTex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> u: QuadUniforms;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) viewDepth: f32,
  @location(2) velUv: vec2<f32>,
};

@vertex
fn vs_quad(@builtin(vertex_index) vid: u32) -> VsOut {
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0,  1.0), vec2<f32>( 1.0,  1.0), vec2<f32>( 1.0, -1.0),
    vec2<f32>(-1.0,  1.0), vec2<f32>( 1.0, -1.0), vec2<f32>(-1.0, -1.0)
  );
  let c = corners[vid];
  let localPos = vec4<f32>(c.x * u.q0.x, c.y * u.q0.y, 0.0, 1.0);
  let currClip = u.currMVP * localPos;
  let prevClip = u.prevMVP * localPos;
  let viewPos = u.modelView * localPos;
  let vDepth = -viewPos.z;

  // Screen-space velocity with smooth near-plane guard to avoid NaN/streaks on fly-throughs
  let currNdc = currClip.xy / max(currClip.w, 1e-3);
  let prevNdc = prevClip.xy / max(prevClip.w, 1e-3);
  let nearFade = smoothstep(u.q3.x, u.q3.x * 4.0, vDepth);
  let rawPx = (currNdc - prevNdc) * 0.5 * u.q2.xy * u.q3.y * nearFade;
  let pxLen = length(rawPx);
  let clampedPx = select(rawPx, rawPx * (96.0 / max(pxLen, 1e-4)), pxLen > 96.0);
  // NDC is +Y up while texture UV is +V down, so negate Y for screen-space velocity
  let velUv = vec2<f32>(clampedPx.x, -clampedPx.y) / max(u.q2.zw, vec2<f32>(1.0));

  var out: VsOut;
  out.pos = currClip;
  out.uv = vec2<f32>(c.x * 0.5 + 0.5, 0.5 - c.y * 0.5);
  out.viewDepth = vDepth;
  out.velUv = velUv;
  return out;
}

fn ignQ(px: vec2<f32>, frame: f32) -> f32 {
  let p = px + vec2<f32>(frame * 5.588238, frame * 2.138923);
  return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
}

@fragment
fn fs_quad(inp: VsOut) -> @location(0) vec4<f32> {
  // Derivatives evaluated in uniform control flow for perspective-locked OLED Nyquist fade
  let duvDx = dpdx(inp.uv);
  let duvDy = dpdy(inp.uv);
  let op = u.q0.z;
  let emGain = u.q0.w;
  let focusDist = u.q1.x;
  let aperture = u.q1.y;
  let frame = u.q1.z;
  let maxMip = u.q1.w;
  let texSize = max(u.q2.zw, vec2<f32>(1.0));
  let oledIntensity = clamp(u.q3.z, 0.0, 1.0);
  let oledPitch = u.q3.w;

  let nearP = max(u.q3.x, 1.0);
  let z = max(inp.viewDepth, nearP);
  let zf = max(focusDist, nearP);
  let cocPx = clamp(abs((z - zf) / z) * aperture * 64.0, 0.0, 64.0);
  let velPx = length(inp.velUv * texSize);
  var sampleCol = vec4<f32>(0.0);

  // Physical cinema bokeh runs full-screen post-stage on Linear HDR (zero quad-edge clipping);
  // fs_quad stays razor-sharp and preserves clean velocity motion blur without disabling bokeh.
  if (velPx < 0.75) {
    sampleCol = textureSampleLevel(quadTex, samp, inp.uv, 0.0);
  } else {
    let n = ignQ(inp.pos.xy, frame);
    let halfTaps = select(4, 8, velPx > 8.0);
    let invN = 1.0 / f32(halfTaps);
    var acc = vec4<f32>(0.0);
    var wSum = 0.0;
    for (var i: i32 = -halfTaps; i <= halfTaps; i = i + 1) {
      let f = (f32(i) + (n - 0.5)) * invN;
      let w = 1.0 - abs(f) * 0.45;
      let suv = inp.uv - inp.velUv * f * 0.5;
      if (suv.x >= 0.0 && suv.x <= 1.0 && suv.y >= 0.0 && suv.y <= 1.0) {
        acc = acc + textureSampleLevel(quadTex, samp, suv, 0.0) * w;
      }
      wSum = wSum + w;
    }
    sampleCol = acc / max(wSum, 1e-4);
  }

  let a = sampleCol.a * op;
  if (a <= 1e-4) { discard; }
  var rgbOut = sampleCol.rgb * op * emGain;
  if (oledIntensity > 0.001 && oledPitch > 0.1) {
    let surfDim = vec2<f32>(u.q0.x * 2.0, u.q0.y * 2.0);
    let surfCoord = (inp.uv * surfDim) / oledPitch;
    let rateX = length(vec2<f32>(duvDx.x, duvDy.x)) * surfDim.x / oledPitch;
    let rateY = length(vec2<f32>(duvDx.y, duvDy.y)) * surfDim.y / oledPitch;
    let nyquistFade = 1.0 - smoothstep(0.16, 0.44, max(rateX, rateY));
    let dofFade = exp(-cocPx * 0.14);
    let eff = clamp(oledIntensity * dofFade * nyquistFade, 0.0, 1.0);
    let cell = fract(surfCoord);
    let rowMask = smoothstep(0.05, 0.16, cell.y) * (1.0 - smoothstep(0.84, 0.95, cell.y));
    let subR = smoothstep(0.04, 0.12, cell.x) * (1.0 - smoothstep(0.24, 0.32, cell.x));
    let subG = smoothstep(0.36, 0.44, cell.x) * (1.0 - smoothstep(0.56, 0.64, cell.x));
    let subB = smoothstep(0.68, 0.76, cell.x) * (1.0 - smoothstep(0.88, 0.96, cell.x));
    let triad = vec3<f32>(subR, subG, subB) * rowMask;
    let oledMask = mix(vec3<f32>(1.0), triad * 2.85 + vec3<f32>(0.03), eff);
    rgbOut = rgbOut * oledMask;
  }
  return vec4<f32>(rgbOut, a);
}

fn linToSrgbQ(c: vec3<f32>) -> vec3<f32> {
  let x = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  return select(x * 12.92, 1.055 * pow(x, vec3<f32>(1.0 / 2.4)) - vec3<f32>(0.055), x > vec3<f32>(0.0031308));
}

@fragment
fn fs_quad_srgb(inp: VsOut) -> @location(0) vec4<f32> {
  let op = u.q0.z;
  let sampleCol = textureSampleLevel(quadTex, samp, inp.uv, 0.0);
  let a = sampleCol.a * op;
  if (a <= 1e-4) { discard; }
  let straightLin = sampleCol.rgb / max(sampleCol.a, 1e-4);
  let srgb = linToSrgbQ(straightLin);
  return vec4<f32>(srgb * a, a);
}
`;

const TONEMAP_WGSL = /* wgsl */ `
struct ToneUniforms {
  // t0: (toneMapMode: 0=none, 1=agx, 2=aces; frameIndex; 0; 0)
  t0: vec4<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var hdrTex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> u: ToneUniforms;

struct VsOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32> };

@vertex
fn vs_tone(@builtin(vertex_index) vid: u32) -> VsOut {
  var pts = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  let p = pts[vid];
  var out: VsOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

fn linToSrgb(c: vec3<f32>) -> vec3<f32> {
  let x = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  return select(x * 12.92, 1.055 * pow(x, vec3<f32>(1.0 / 2.4)) - vec3<f32>(0.055), x > vec3<f32>(0.0031308));
}

fn ignT(px: vec2<f32>, frame: f32) -> f32 {
  let p = px + vec2<f32>(frame * 5.588238, frame * 2.138923);
  return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
}

fn toneMapHighlight(colIn: vec3<f32>, mode: f32) -> vec3<f32> {
  let col = max(colIn, vec3<f32>(0.0));
  let maxC = max(col.r, max(col.g, col.b));
  if (mode < 0.5 || maxC <= 1.0) { return clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)); }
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
fn fs_tone(inp: VsOut) -> @location(0) vec4<f32> {
  let raw = textureSampleLevel(hdrTex, samp, inp.uv, 0.0).rgb;
  let mapped = toneMapHighlight(raw, u.t0.x);
  let srgb = linToSrgb(mapped);
  let dither = (ignT(inp.pos.xy, u.t0.y) - 0.5) / 255.0;
  return vec4<f32>(clamp(srgb + vec3<f32>(dither), vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);
}
`;

interface FlattenedNode {
  node: Node3D;
  worldMatrix: Mat4;
  prevWorldMatrix: Mat4;
  worldOpacity: number;
  viewDepth: number;
  width: number;
  height: number;
  emissive: number;
  bloomBoost: number;
  orderIndex: number;
}

interface NodeGpuCacheEntry {
  hash: string | null;
  texW: number;
  texH: number;
  mipLevels: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rgbaTex: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  mipTex: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  uniformBuf: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  quadBindGroup: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  swapQuadBindGroup: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  cocBindGroup: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  glassUniformBuf?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  glassBindGroup?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  glassBindRefractView?: any;
}

interface DitherWaveGpuCacheEntry {
  beforeHash: string | null;
  afterHash: string | null;
  beforeW: number;
  beforeH: number;
  afterW: number;
  afterH: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  beforeTex: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  afterTex: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  uniformBuf: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  bindGroup: any;
}

interface LightRibbonGpuCacheEntry {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  uniformBuf: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  bindGroup: any;
}

interface Node2DCacheEntry {
  hash: string | null;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

/**
 * True 3D WebGPU renderer for reactive `Stage` graphs with Canvas 2D fallback.
 */
export class GpuStage3D {
  public readonly canvas: HTMLCanvasElement;
  public readonly usedWebGPU: boolean;
  public readonly isMobileQuality: boolean;

  private width: number;
  private height: number;
  private dpr: number;
  private toneMap: ToneMapMode;
  private floorOpts: StudioFloorOptions | null;
  private maxTextureDim: number;

  // WebGPU resources (null in Canvas 2D fallback mode)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private device: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private gpuCtx: any = null;
  private swapFormat = 'bgra8unorm';
  private stageFormat: 'rgba16float' | 'rgba8unorm' = 'rgba16float';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private sampler: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private hdrTex: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private hdrView: any = null;
  private hdrW = 0;
  private hdrH = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private refractTex: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private refractView: any = null;
  private refractW = 0;
  private refractH = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private floorPipeline: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private floorUniformBuf: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private floorBindGroup: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private quadPipeline: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private swapQuadPipeline: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private liquidGlassPipeline: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private ditherWavePipeline: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private lightRibbonPipeline: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private convertPipeline: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private downPipeline: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private tonePipeline: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private toneUniformBuf: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private toneBindGroup: any = null;
  // Analytical Multi-Scale Physical Cinema Bokeh pipelines & render targets (active when camera.aperture > 0)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private cocPipeline: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private bokehCellsPipeline: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private bokehCoarsePipeline: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private bokehCompositePipeline: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private bokehUniformBuf: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private bokehNearUniformBuf: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private cocTex: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private cocView: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private nearCellLightTex: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private nearCellLightView: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private nearCellMomentTex: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private nearCellMomentView: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private farCellLightTex: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private farCellLightView: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private farCellMomentTex: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private farCellMomentView: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private coarseFarTex: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private coarseFarView: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private coarseNearTex: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private coarseNearView: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private bokehOutTex: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private bokehOutView: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private bokehNearCellsBindGroup: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private bokehFarCellsBindGroup: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private bokehCoarseBindGroup: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private bokehCompositeBindGroup: any = null;
  private bokehW = 0;
  private bokehH = 0;
  // Epic 3 Look post-process pipelines, uniform buffers, and bindGroups
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private lookPipelines: Record<string, any> = {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private lookUniformBufs: Record<string, any> = {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private lookBindGroups: Record<string, any> = {};

  private gpuCache = new Map<string, NodeGpuCacheEntry>();
  private ditherWaveCache = new Map<string, DitherWaveGpuCacheEntry>();
  private lightRibbonCache = new Map<string, LightRibbonGpuCacheEntry>();
  private scratchCanvas: HTMLCanvasElement | null = null;
  private scratchCtx: CanvasRenderingContext2D | null = null;

  // Canvas 2D fallback
  private ctx2d: CanvasRenderingContext2D | null = null;
  private cache2d = new Map<string, Node2DCacheEntry>();

  private frameCounter = 0;

  private constructor(
    canvas: HTMLCanvasElement,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    device: any | null,
    opts: GpuStage3DOptions
  ) {
    this.canvas = canvas;
    this.width = opts.width ?? (canvas.width || 1280);
    this.height = opts.height ?? (canvas.height || 720);
    this.isMobileQuality = detectMobileGpuHint(opts.quality ?? 'auto');
    const defaultDpr =
      typeof window !== 'undefined'
        ? Math.min(window.devicePixelRatio || 1, this.isMobileQuality ? 1.5 : 2)
        : 1;
    this.dpr = clamp(opts.dpr ?? defaultDpr, 0.35, 4);
    this.toneMap = opts.toneMap ?? 'agx';
    const requestedMaxTex = clamp(opts.maxTextureDim ?? 4096, 256, 4096);
    this.maxTextureDim = this.isMobileQuality ? Math.min(requestedMaxTex, 1536) : requestedMaxTex;
    this.floorOpts =
      opts.floor === true ? {} : opts.floor && typeof opts.floor === 'object' ? opts.floor : null;

    if (device) {
      this.device = device;
      this.initWebGPU();
    } else {
      this.ctx2d = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    }
    this.usedWebGPU = this.device !== null && this.gpuCtx !== null;
    this.resize(this.width, this.height, this.dpr);
  }

  static async create(
    canvas: HTMLCanvasElement,
    opts: GpuStage3DOptions = {}
  ): Promise<GpuStage3D> {
    let device = null;
    if (opts.preferWebGPU !== false && typeof navigator !== 'undefined' && 'gpu' in navigator) {
      device = await getSharedWebGPUDevice();
    }
    return new GpuStage3D(canvas, device, opts);
  }

  private initWebGPU(): void {
    const dev = this.device;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const navGpu = (navigator as unknown as { gpu?: { getPreferredCanvasFormat?: () => string } }).gpu;
    this.swapFormat = navGpu?.getPreferredCanvasFormat?.() ?? 'bgra8unorm';
    this.gpuCtx = this.canvas.getContext('webgpu');
    if (!this.gpuCtx) {
      this.device = null;
      this.ctx2d = this.canvas.getContext('2d');
      return;
    }
    this.gpuCtx.configure({
      device: dev,
      format: this.swapFormat,
      alphaMode: 'opaque',
    });

    this.sampler = dev.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });

    const mipMod = dev.createShaderModule({ code: MIP_CONVERT_WGSL });
    this.convertPipeline = dev.createRenderPipeline({
      layout: 'auto',
      vertex: { module: mipMod, entryPoint: 'vs_full' },
      fragment: {
        module: mipMod,
        entryPoint: 'fs_convert',
        targets: [{ format: this.stageFormat }],
      },
      primitive: { topology: 'triangle-list' },
    });
    this.downPipeline = dev.createRenderPipeline({
      layout: 'auto',
      vertex: { module: mipMod, entryPoint: 'vs_full' },
      fragment: {
        module: mipMod,
        entryPoint: 'fs_down',
        targets: [{ format: this.stageFormat }],
      },
      primitive: { topology: 'triangle-list' },
    });

    const floorMod = dev.createShaderModule({ code: STUDIO_FLOOR_WGSL });
    this.floorPipeline = dev.createRenderPipeline({
      layout: 'auto',
      vertex: { module: floorMod, entryPoint: 'vs_floor' },
      fragment: {
        module: floorMod,
        entryPoint: 'fs_floor',
        targets: [{ format: this.stageFormat }],
      },
      primitive: { topology: 'triangle-list' },
    });
    // 16 + 4*4 + 32*4 = 160 floats = 640 bytes
    this.floorUniformBuf = dev.createBuffer({
      size: 640,
      usage: BUF_UNIFORM | BUF_COPY_DST,
    });
    this.floorBindGroup = dev.createBindGroup({
      layout: this.floorPipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: this.floorUniformBuf } }],
    });

    const quadMod = dev.createShaderModule({ code: STAGE3D_QUAD_WGSL });
    this.quadPipeline = dev.createRenderPipeline({
      layout: 'auto',
      vertex: { module: quadMod, entryPoint: 'vs_quad' },
      fragment: {
        module: quadMod,
        entryPoint: 'fs_quad',
        targets: [
          {
            format: this.stageFormat,
            blend: {
              color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
              alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
    });
    this.swapQuadPipeline = dev.createRenderPipeline({
      layout: 'auto',
      vertex: { module: quadMod, entryPoint: 'vs_quad' },
      fragment: {
        module: quadMod,
        entryPoint: 'fs_quad_srgb',
        targets: [
          {
            format: this.swapFormat,
            blend: {
              color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
              alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
    });

    const glassMod = dev.createShaderModule({ code: LIQUID_GLASS_3D_WGSL });
    this.liquidGlassPipeline = dev.createRenderPipeline({
      layout: 'auto',
      vertex: { module: glassMod, entryPoint: 'vs_glass' },
      fragment: {
        module: glassMod,
        entryPoint: 'fs_glass',
        targets: [
          {
            format: this.stageFormat,
            blend: {
              color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
              alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
    });

    const ditherWaveMod = dev.createShaderModule({ code: DITHER_WAVE_CARD_WGSL });
    this.ditherWavePipeline = dev.createRenderPipeline({
      layout: 'auto',
      vertex: { module: ditherWaveMod, entryPoint: 'vs_dither_wave' },
      fragment: {
        module: ditherWaveMod,
        entryPoint: 'fs_dither_wave',
        targets: [
          {
            format: this.stageFormat,
            blend: {
              color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
              alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
    });

    const ribbonMod = dev.createShaderModule({ code: LIGHT_RIBBON_3D_WGSL });
    this.lightRibbonPipeline = dev.createRenderPipeline({
      layout: 'auto',
      vertex: { module: ribbonMod, entryPoint: 'vs_light_ribbon' },
      fragment: {
        module: ribbonMod,
        entryPoint: 'fs_light_ribbon',
        targets: [
          {
            format: this.stageFormat,
            blend: {
              color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
              alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
    });

    const toneMod = dev.createShaderModule({ code: TONEMAP_WGSL });
    this.tonePipeline = dev.createRenderPipeline({
      layout: 'auto',
      vertex: { module: toneMod, entryPoint: 'vs_tone' },
      fragment: {
        module: toneMod,
        entryPoint: 'fs_tone',
        targets: [{ format: this.swapFormat }],
      },
      primitive: { topology: 'triangle-list' },
    });
    this.toneUniformBuf = dev.createBuffer({
      size: 16,
      usage: BUF_UNIFORM | BUF_COPY_DST,
    });

    // Analytical Multi-Scale Cell-Pyramid Bokeh pipelines (CoC -> Near/Far moment pyramids -> Half-res coarse L3..L5 -> Full-res fine L0..L2 + composite)
    const cocMod = dev.createShaderModule({ code: STAGE3D_COC_WGSL });
    this.cocPipeline = dev.createRenderPipeline({
      layout: 'auto',
      vertex: { module: cocMod, entryPoint: 'vs_coc' },
      fragment: {
        module: cocMod,
        entryPoint: 'fs_coc',
        targets: [{ format: this.stageFormat }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
    });

    const cellsMod = dev.createShaderModule({ code: BOKEH_CELLS_WGSL });
    this.bokehCellsPipeline = dev.createRenderPipeline({
      layout: 'auto',
      vertex: { module: cellsMod, entryPoint: 'vs_post' },
      fragment: {
        module: cellsMod,
        entryPoint: 'fs_cells',
        targets: [{ format: this.stageFormat }, { format: this.stageFormat }],
      },
      primitive: { topology: 'triangle-list' },
    });

    const coarseMod = dev.createShaderModule({ code: BOKEH_GATHER_WGSL });
    this.bokehCoarsePipeline = dev.createRenderPipeline({
      layout: 'auto',
      vertex: { module: coarseMod, entryPoint: 'vs_post' },
      fragment: {
        module: coarseMod,
        entryPoint: 'fs_gather_coarse',
        targets: [{ format: this.stageFormat }, { format: this.stageFormat }],
      },
      primitive: { topology: 'triangle-list' },
    });

    const compMod = dev.createShaderModule({ code: BOKEH_COMPOSITE_WGSL });
    this.bokehCompositePipeline = dev.createRenderPipeline({
      layout: 'auto',
      vertex: { module: compMod, entryPoint: 'vs_post' },
      fragment: {
        module: compMod,
        entryPoint: 'fs_bokeh_composite',
        targets: [{ format: this.stageFormat }],
      },
      primitive: { topology: 'triangle-list' },
    });

    this.bokehUniformBuf = dev.createBuffer({
      size: BOKEH_UNIFORM_BYTES,
      usage: BUF_UNIFORM | BUF_COPY_DST,
    });
    this.bokehNearUniformBuf = dev.createBuffer({
      size: BOKEH_UNIFORM_BYTES,
      usage: BUF_UNIFORM | BUF_COPY_DST,
    });

    // Epic 3 Look post-process pipelines
    const lookSpecs: Array<{ kind: string; code: string; entry: string; uniformBytes: number }> = [
      { kind: 'spatialGlass', code: SPATIAL_GLASS_POST_WGSL, entry: 'fs_spatial_glass', uniformBytes: 64 },
      { kind: 'dither', code: DITHER_POST_WGSL, entry: 'fs_dither', uniformBytes: 112 },
      { kind: 'ascii', code: ASCII_POST_WGSL, entry: 'fs_ascii', uniformBytes: 64 },
      { kind: 'halftone', code: HALFTONE_POST_WGSL, entry: 'fs_halftone', uniformBytes: 64 },
      { kind: 'pixel', code: PIXEL_POST_WGSL, entry: 'fs_pixel', uniformBytes: 64 },
      { kind: 'macroScreen', code: MACRO_SCREEN_POST_WGSL, entry: 'fs_macro_screen', uniformBytes: 80 },
    ];
    for (const spec of lookSpecs) {
      const mod = dev.createShaderModule({ code: spec.code });
      this.lookPipelines[spec.kind] = dev.createRenderPipeline({
        layout: 'auto',
        vertex: { module: mod, entryPoint: 'vs_post' },
        fragment: {
          module: mod,
          entryPoint: spec.entry,
          targets: [{ format: this.swapFormat }],
        },
        primitive: { topology: 'triangle-list' },
      });
      this.lookUniformBufs[spec.kind] = dev.createBuffer({
        size: spec.uniformBytes,
        usage: BUF_UNIFORM | BUF_COPY_DST,
      });
    }
  }

  private ensureHdrTarget(w: number, h: number): void {
    if (!this.device || (this.hdrW === w && this.hdrH === h && this.hdrTex)) return;
    this.hdrTex?.destroy?.();
    this.hdrTex = this.device.createTexture({
      size: [w, h, 1],
      format: this.stageFormat,
      usage: TEX_RENDER_ATTACHMENT | TEX_TEXTURE_BINDING | TEX_COPY_SRC | TEX_COPY_DST,
    });
    this.hdrView = this.hdrTex.createView();
    this.hdrW = w;
    this.hdrH = h;
    if (this.refractTex && (this.refractW !== w || this.refractH !== h)) {
      this.refractTex.destroy?.();
      this.refractTex = null;
      this.refractView = null;
      this.refractW = 0;
      this.refractH = 0;
    }
    this.bokehW = 0;
    this.bokehH = 0;
    this.toneBindGroup = this.device.createBindGroup({
      layout: this.tonePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.sampler },
        { binding: 1, resource: this.hdrView },
        { binding: 2, resource: { buffer: this.toneUniformBuf } },
      ],
    });
    for (const kind of Object.keys(this.lookPipelines)) {
      this.lookBindGroups[kind] = this.device.createBindGroup({
        layout: this.lookPipelines[kind].getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.sampler },
          { binding: 1, resource: this.hdrView },
          { binding: 2, resource: { buffer: this.lookUniformBufs[kind] } },
        ],
      });
    }
  }

  private ensureRefractTarget(w: number, h: number): void {
    if (!this.device || (this.refractW === w && this.refractH === h && this.refractTex)) return;
    this.refractTex?.destroy?.();
    this.refractTex = this.device.createTexture({
      size: [w, h, 1],
      format: this.stageFormat,
      usage: TEX_TEXTURE_BINDING | TEX_COPY_DST,
    });
    this.refractView = this.refractTex.createView();
    this.refractW = w;
    this.refractH = h;
  }

  private ensureBokehTargets(w: number, h: number): void {
    if (!this.device || (this.bokehW === w && this.bokehH === h && this.cocTex && this.bokehOutTex)) {
      return;
    }
    this.cocTex?.destroy?.();
    this.nearCellLightTex?.destroy?.();
    this.nearCellMomentTex?.destroy?.();
    this.farCellLightTex?.destroy?.();
    this.farCellMomentTex?.destroy?.();
    this.coarseFarTex?.destroy?.();
    this.coarseNearTex?.destroy?.();
    this.bokehOutTex?.destroy?.();

    const layout = computeBokehPyramidLayout(w, h);

    this.cocTex = this.device.createTexture({
      size: [w, h, 1],
      format: this.stageFormat,
      usage: TEX_RENDER_ATTACHMENT | TEX_TEXTURE_BINDING,
    });
    this.cocView = this.cocTex.createView();

    this.nearCellLightTex = this.device.createTexture({
      size: [layout.atlasW, layout.atlasH, 1],
      format: this.stageFormat,
      usage: TEX_RENDER_ATTACHMENT | TEX_TEXTURE_BINDING,
    });
    this.nearCellLightView = this.nearCellLightTex.createView();

    this.nearCellMomentTex = this.device.createTexture({
      size: [layout.atlasW, layout.atlasH, 1],
      format: this.stageFormat,
      usage: TEX_RENDER_ATTACHMENT | TEX_TEXTURE_BINDING,
    });
    this.nearCellMomentView = this.nearCellMomentTex.createView();

    this.farCellLightTex = this.device.createTexture({
      size: [layout.atlasW, layout.atlasH, 1],
      format: this.stageFormat,
      usage: TEX_RENDER_ATTACHMENT | TEX_TEXTURE_BINDING,
    });
    this.farCellLightView = this.farCellLightTex.createView();

    this.farCellMomentTex = this.device.createTexture({
      size: [layout.atlasW, layout.atlasH, 1],
      format: this.stageFormat,
      usage: TEX_RENDER_ATTACHMENT | TEX_TEXTURE_BINDING,
    });
    this.farCellMomentView = this.farCellMomentTex.createView();

    this.coarseFarTex = this.device.createTexture({
      size: [layout.coarseW, layout.coarseH, 1],
      format: this.stageFormat,
      usage: TEX_RENDER_ATTACHMENT | TEX_TEXTURE_BINDING,
    });
    this.coarseFarView = this.coarseFarTex.createView();

    this.coarseNearTex = this.device.createTexture({
      size: [layout.coarseW, layout.coarseH, 1],
      format: this.stageFormat,
      usage: TEX_RENDER_ATTACHMENT | TEX_TEXTURE_BINDING,
    });
    this.coarseNearView = this.coarseNearTex.createView();

    this.bokehOutTex = this.device.createTexture({
      size: [w, h, 1],
      format: this.stageFormat,
      usage: TEX_RENDER_ATTACHMENT | TEX_TEXTURE_BINDING | TEX_COPY_SRC,
    });
    this.bokehOutView = this.bokehOutTex.createView();

    this.bokehNearCellsBindGroup = this.device.createBindGroup({
      layout: this.bokehCellsPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.hdrView },
        { binding: 1, resource: this.cocView },
        { binding: 2, resource: { buffer: this.bokehNearUniformBuf } },
      ],
    });
    this.bokehFarCellsBindGroup = this.device.createBindGroup({
      layout: this.bokehCellsPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.hdrView },
        { binding: 1, resource: this.cocView },
        { binding: 2, resource: { buffer: this.bokehUniformBuf } },
      ],
    });
    this.bokehCoarseBindGroup = this.device.createBindGroup({
      layout: this.bokehCoarsePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.nearCellLightView },
        { binding: 1, resource: this.nearCellMomentView },
        { binding: 2, resource: this.farCellLightView },
        { binding: 3, resource: this.farCellMomentView },
        { binding: 4, resource: { buffer: this.bokehUniformBuf } },
      ],
    });
    this.bokehCompositeBindGroup = this.device.createBindGroup({
      layout: this.bokehCompositePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.sampler },
        { binding: 1, resource: this.hdrView },
        { binding: 2, resource: this.cocView },
        { binding: 3, resource: this.nearCellLightView },
        { binding: 4, resource: this.nearCellMomentView },
        { binding: 5, resource: this.farCellLightView },
        { binding: 6, resource: this.farCellMomentView },
        { binding: 7, resource: this.coarseFarView },
        { binding: 8, resource: this.coarseNearView },
        { binding: 9, resource: { buffer: this.bokehUniformBuf } },
      ],
    });
    this.bokehW = w;
    this.bokehH = h;
  }

  get backingDimensions(): { width: number; height: number; scale: number } {
    return {
      width: this.canvas.width,
      height: this.canvas.height,
      scale: this.dpr,
    };
  }

  resize(width: number, height: number, dpr = this.dpr): void {
    this.width = Math.max(2, Math.round(width));
    this.height = Math.max(2, Math.round(height));
    this.dpr = clamp(dpr, 0.35, 4);
    const pw = Math.max(2, Math.round(this.width * this.dpr));
    const ph = Math.max(2, Math.round(this.height * this.dpr));
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
    if (this.device) {
      this.ensureHdrTarget(pw, ph);
    }
  }

  /** Prepares async node assets (e.g. `HtmlSurface`, `VideoPlate`) before deterministic export frames. */
  async prepareFrame(stage: Stage, t: number): Promise<void> {
    const tasks: Promise<void>[] = [];
    stage.traverse((node) => {
      if (node.prepare) {
        tasks.push(node.prepare(t));
      }
    });
    if (tasks.length > 0) {
      await Promise.all(tasks);
    }
  }

  /** Flattens visible renderable nodes, sorted back-to-front. */
  private collectRenderables(
    stage: Stage,
    t: number,
    prevT: number,
    V: Mat4,
    useLive: boolean
  ): FlattenedNode[] {
    const list: FlattenedNode[] = [];
    const near = stage.camera.near;
    let orderIndex = 0;

    const walk = (node: Node3D, parentOpacity: number, parentVisible: boolean) => {
      const vis = parentVisible && (useLive ? node.visible.value : node.visible.at(t));
      if (!vis) return;
      const op = parentOpacity * (useLive ? node.opacity.value : node.opacity.at(t));
      if (op <= 1e-4) return;

      const isRenderable = Boolean(
        node.renderSurface ||
          node.getTextureSource ||
          node instanceof DitherWaveCard ||
          node instanceof LightRibbon3D
      );
      if (isRenderable) {
        const w = useLive ? node.width.value : node.width.at(t);
        const h = useLive ? node.height.value : node.height.at(t);
        if (w > 0 && h > 0) {
          const worldMatrix = useLive ? node.getWorldMatrix() : node.getWorldMatrix(t);
          const prevWorldMatrix = useLive ? worldMatrix : node.getWorldMatrix(prevT);
          const mv = mat4Multiply(V, worldMatrix);
          const hw = w * 0.5;
          const hh = h * 0.5;
          const c0 = mat4TransformPoint(mv, -hw, hh, 0);
          const c1 = mat4TransformPoint(mv, hw, hh, 0);
          const c2 = mat4TransformPoint(mv, hw, -hh, 0);
          const c3 = mat4TransformPoint(mv, -hw, -hh, 0);
          let inFrontOfNear =
            c0[2] <= -near || c1[2] <= -near || c2[2] <= -near || c3[2] <= -near;
          if (!inFrontOfNear && node instanceof LiquidGlass3D) {
            const hd = (useLive ? node.depth.value : node.depth.at(t)) * 0.5;
            const frontPt = mat4TransformPoint(mv, 0, 0, hd);
            const backPt = mat4TransformPoint(mv, 0, 0, -hd);
            inFrontOfNear = frontPt[2] <= -near || backPt[2] <= -near;
          }
          // Cull only when all sample bounds are behind the near plane
          if (inFrontOfNear) {
            const center = mat4TransformPoint(mv, 0, 0, 0);
            list.push({
              node,
              worldMatrix,
              prevWorldMatrix,
              worldOpacity: clamp(op, 0, 1),
              viewDepth: -center[2],
              width: w,
              height: h,
              emissive: Math.max(0, useLive ? node.emissive.value : node.emissive.at(t)),
              bloomBoost: Math.max(0, useLive ? node.bloomBoost.value : node.bloomBoost.at(t)),
              orderIndex: orderIndex++,
            });
          }
        }
      }

      for (const child of node.children) {
        walk(child, op, vis);
      }
    };

    walk(stage.root, 1, true);

    list.sort((a, b) => {
      if (a.node.renderOrder !== b.node.renderOrder) {
        return a.node.renderOrder - b.node.renderOrder;
      }
      if (Math.abs(b.viewDepth - a.viewDepth) > 1e-3) {
        return b.viewDepth - a.viewDepth;
      }
      return a.orderIndex - b.orderIndex;
    });

    return list;
  }

  /** Renders `stage` at time `t` (or current live state when `opts.skipSeek === true`). */
  render(stage: Stage, t: number, opts: RenderStageOptions = {}): void {
    const useLive = opts.skipSeek === true;
    if (!useLive) {
      stage.seek(t);
    }

    const dt = opts.dt ?? 1 / Math.max(24, stage.fps);
    const shutter = useLive ? stage.camera.shutterAngle.value : stage.camera.shutterAngle.at(t);
    const shutterSec = (clamp(shutter, 0, 360) / 360) * dt;
    const prevT = Math.max(0, t - shutterSec);
    const frameIndex = opts.frameIndex ?? this.frameCounter++;

    const evalT = useLive ? undefined : t;
    const aspect = this.width / Math.max(1, this.height);
    const V = stage.camera.getViewMatrix(evalT);
    const P = stage.camera.getProjectionMatrix(aspect, evalT);
    const VP = mat4Multiply(P, V);
    const prevVP = useLive
      ? VP
      : stage.camera.getViewProjectionMatrix(aspect, prevT);

    const hasGpu = Boolean(this.device && this.gpuCtx);
    const items = this.collectRenderables(stage, t, prevT, V, useLive);

    if (!hasGpu) {
      this.renderCanvas2DFallback(stage, items, evalT, t);
      return;
    }

    const dev = this.device;
    const look = (stage.look as BaseStageLook | null) ?? null;
    const lookMix = look ? clamp(evalLookProp(look.mix, t), 0, 1) : 0;
    const isStylizedLook =
      look !== null &&
      lookMix > 0.001 &&
      (look instanceof DitherLook ||
        look instanceof AsciiLook ||
        look instanceof HalftoneLook ||
        look instanceof PixelLook);

    // Pre-projected low-res virtual framebuffer for PixelLook when fully engaged (mix >= 0.999);
    // during partial mix peels (0 < mix < 1), keep HDR full-res so origSrgb blends without a pop.
    let targetW = this.canvas.width;
    let targetH = this.canvas.height;
    if (look instanceof PixelLook && lookMix >= 0.999) {
      const vDims = look.getVirtualDimensions(this.canvas.width, this.canvas.height);
      targetW = vDims.width;
      targetH = vDims.height;
    }
    this.ensureHdrTarget(targetW, targetH);

    // Split stylized vs `stylize: false` unshaded overlay nodes when a stylized Look is active
    const stageItems = isStylizedLook ? items.filter((it) => it.node.stylize !== false) : items;
    const overlayItems = isStylizedLook ? items.filter((it) => it.node.stylize === false) : [];

    // 1. Upload/update dirty textures and build linear mipmap pyramids
    const mipJobs: NodeGpuCacheEntry[] = [];
    for (const item of items) {
      if (item.node instanceof LightRibbon3D) {
        this.ensureLightRibbonCache(item.node);
        continue;
      }
      if (item.node instanceof DitherWaveCard) {
        this.ensureDitherWaveGpuTextures(item.node, t);
        continue;
      }
      const entry = this.ensureNodeGpuTexture(item, t);
      if (entry.needsMip) {
        mipJobs.push(entry.cache);
      }
    }

    const encoder = dev.createCommandEncoder();

    for (const cache of mipJobs) {
      this.encodeMipChain(encoder, cache);
    }

    // 2. Render Linear HDR stage (background clear + optional studio floor + 3D quads + raymarched LiquidGlass3D)
    const bgHex = useLive ? stage.background.value : stage.background.at(t);
    const [bgSr, bgSg, bgSb] = parseHexRgb01(bgHex);
    const bgR = srgbChannelToLinear(bgSr);
    const bgG = srgbChannelToLinear(bgSg);
    const bgB = srgbChannelToLinear(bgSb);

    let stagePass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.hdrView,
          clearValue: { r: bgR, g: bgG, b: bgB, a: 1 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    });

    if (this.floorOpts) {
      this.encodeFloor(stagePass, stage, stageItems, VP, [bgR, bgG, bgB], evalT);
    }

    const focusDist = stage.camera.getEffectiveFocusDistance(evalT);
    const aperture = useLive ? stage.camera.aperture.value : stage.camera.aperture.at(t);
    const velScale = shutterSec > 0 && !useLive ? 1 : 0;

    let quadPipelineBound = false;
    let invVP: Mat4 | null = null;
    let camPos: [number, number, number] | null = null;
    let refractValid = false;
    const batchedGlassRects: GlassScissorRect[] = [];

    for (const item of stageItems) {
      if (item.node instanceof LightRibbon3D && this.lightRibbonPipeline) {
        const rCache = this.lightRibbonCache.get(item.node.id);
        if (!rCache) continue;
        const currMVP = mat4Multiply(VP, item.worldMatrix);
        const emissiveGain = 1 + item.emissive + item.bloomBoost * 0.85;
        const rData = packLightRibbonUniforms({
          node: item.node,
          currMVP,
          time: t,
          width: item.width,
          height: item.height,
          opacity: item.worldOpacity,
          emissiveGain,
          frameIndex,
          useLive,
        });
        dev.queue.writeBuffer(rCache.uniformBuf, 0, rData);
        stagePass.setPipeline(this.lightRibbonPipeline);
        stagePass.setBindGroup(0, rCache.bindGroup);
        stagePass.draw(6);
        quadPipelineBound = false;
        refractValid = false;
        batchedGlassRects.length = 0;
        continue;
      }

      if (item.node instanceof DitherWaveCard && this.ditherWavePipeline) {
        const dwCache = this.ditherWaveCache.get(item.node.id);
        if (!dwCache) continue;
        const currMVP = mat4Multiply(VP, item.worldMatrix);
        const emissiveGain = 1 + item.emissive + item.bloomBoost * 0.85;
        const dwData = packDitherWaveUniforms({
          node: item.node,
          currMVP,
          time: t,
          width: item.width,
          height: item.height,
          opacity: item.worldOpacity,
          emissiveGain,
          frameIndex,
          useLive,
        });
        dev.queue.writeBuffer(dwCache.uniformBuf, 0, dwData);
        stagePass.setPipeline(this.ditherWavePipeline);
        stagePass.setBindGroup(0, dwCache.bindGroup);
        stagePass.draw(6);
        quadPipelineBound = false;
        refractValid = false;
        batchedGlassRects.length = 0;
        continue;
      }

      const cache = this.gpuCache.get(item.node.id);
      if (!cache) continue;

      if (item.node instanceof LiquidGlass3D && this.liquidGlassPipeline) {
        const halfD = (useLive ? item.node.depth.value : item.node.depth.at(t)) * 0.5;
        const scissor = computeGlassScissorRect(
          item.width,
          item.height,
          item.worldMatrix,
          VP,
          halfD,
          targetW,
          targetH
        );
        if (!scissor) {
          continue;
        }

        const overlapsExisting =
          refractValid && batchedGlassRects.some((r) => rectsOverlap(r, scissor));
        if (!refractValid || overlapsExisting) {
          stagePass.end();
          this.ensureRefractTarget(targetW, targetH);
          encoder.copyTextureToTexture(
            { texture: this.hdrTex },
            { texture: this.refractTex },
            [targetW, targetH, 1]
          );
          stagePass = encoder.beginRenderPass({
            colorAttachments: [
              {
                view: this.hdrView,
                loadOp: 'load',
                storeOp: 'store',
              },
            ],
          });
          refractValid = true;
          batchedGlassRects.length = 0;
        }

        invVP ??= mat4Invert(VP);
        camPos ??= evalT !== undefined ? stage.camera.position.at(evalT) : stage.camera.position.value;
        const invModel = mat4Invert(item.worldMatrix);
        const emissiveGain = 1 + item.emissive + item.bloomBoost * 0.85;

        if (!cache.glassUniformBuf) {
          cache.glassUniformBuf = dev.createBuffer({
            size: LIQUID_GLASS_UNIFORM_BYTES,
            usage: BUF_UNIFORM | BUF_COPY_DST,
          });
        }
        if (!cache.glassBindGroup || cache.glassBindRefractView !== this.refractView) {
          cache.glassBindGroup = dev.createBindGroup({
            layout: this.liquidGlassPipeline.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: this.sampler },
              { binding: 1, resource: this.refractView },
              { binding: 2, resource: cache.mipTex.createView() },
              { binding: 3, resource: { buffer: cache.glassUniformBuf } },
            ],
          });
          cache.glassBindRefractView = this.refractView;
        }

        const glassData = packLiquidGlassUniforms({
          node: item.node,
          invVP,
          VP,
          invModel,
          model: item.worldMatrix,
          cameraPos: camPos,
          time: t,
          width: item.width,
          height: item.height,
          opacity: item.worldOpacity,
          emissiveGain,
          frameIndex,
          viewportAspect: targetW / Math.max(1, targetH),
          useLive,
          mobileQuality: this.isMobileQuality,
        });
        dev.queue.writeBuffer(cache.glassUniformBuf, 0, glassData);

        batchedGlassRects.push(scissor);
        stagePass.setPipeline(this.liquidGlassPipeline);
        stagePass.setBindGroup(0, cache.glassBindGroup);
        stagePass.setScissorRect(scissor[0], scissor[1], scissor[2], scissor[3]);
        stagePass.draw(3);
        stagePass.setScissorRect(0, 0, targetW, targetH);
        quadPipelineBound = false;
        continue;
      }

      if (!quadPipelineBound) {
        stagePass.setPipeline(this.quadPipeline);
        quadPipelineBound = true;
      }
      this.writeQuadUniforms(
        cache,
        item,
        VP,
        prevVP,
        V,
        focusDist,
        aperture,
        frameIndex,
        targetW,
        targetH,
        stage.camera.near,
        velScale
      );
      stagePass.setBindGroup(0, cache.quadBindGroup);
      stagePass.draw(6);
      refractValid = false;
      batchedGlassRects.length = 0;
    }

    stagePass.end();

    // 2.5 Analytical Multi-Scale Cell-Pyramid Bokeh (zero stipple, razor-sharp polygonal/circular/anamorphic discs)
    const hasBokehNodes =
      aperture > 0.001 &&
      stageItems.some(
        (it) =>
          !(it.node instanceof LightRibbon3D) &&
          !(it.node instanceof DitherWaveCard) &&
          !(it.node instanceof LiquidGlass3D)
      );
    const effectiveBokeh = hasBokehNodes ? stage.camera.getEffectiveBokeh(t) : null;
    if (
      hasBokehNodes &&
      effectiveBokeh &&
      effectiveBokeh.maxRadius > 0.5 &&
      this.cocPipeline &&
      this.bokehCompositePipeline
    ) {
      this.ensureBokehTargets(targetW, targetH);
      dev.queue.writeBuffer(
        this.bokehUniformBuf,
        0,
        packBokehUniforms(effectiveBokeh, targetW, targetH, frameIndex, 1)
      );
      dev.queue.writeBuffer(
        this.bokehNearUniformBuf,
        0,
        packBokehUniforms(effectiveBokeh, targetW, targetH, frameIndex, 0)
      );

      const cocPass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: this.cocView,
            clearValue: { r: 0, g: 16000, b: 0, a: 0 },
            loadOp: 'clear',
            storeOp: 'store',
          },
        ],
      });
      cocPass.setPipeline(this.cocPipeline);
      for (const item of stageItems) {
        if (
          item.node instanceof LightRibbon3D ||
          item.node instanceof DitherWaveCard ||
          item.node instanceof LiquidGlass3D
        ) {
          continue;
        }
        const cache = this.gpuCache.get(item.node.id);
        if (!cache?.cocBindGroup) continue;
        cocPass.setBindGroup(0, cache.cocBindGroup);
        cocPass.draw(6);
      }
      cocPass.end();

      const nearCellsPass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: this.nearCellLightView,
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
            loadOp: 'clear',
            storeOp: 'store',
          },
          {
            view: this.nearCellMomentView,
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
            loadOp: 'clear',
            storeOp: 'store',
          },
        ],
      });
      nearCellsPass.setPipeline(this.bokehCellsPipeline);
      nearCellsPass.setBindGroup(0, this.bokehNearCellsBindGroup);
      nearCellsPass.draw(3);
      nearCellsPass.end();

      const farCellsPass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: this.farCellLightView,
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
            loadOp: 'clear',
            storeOp: 'store',
          },
          {
            view: this.farCellMomentView,
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
            loadOp: 'clear',
            storeOp: 'store',
          },
        ],
      });
      farCellsPass.setPipeline(this.bokehCellsPipeline);
      farCellsPass.setBindGroup(0, this.bokehFarCellsBindGroup);
      farCellsPass.draw(3);
      farCellsPass.end();

      const coarsePass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: this.coarseFarView,
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
            loadOp: 'clear',
            storeOp: 'store',
          },
          {
            view: this.coarseNearView,
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
            loadOp: 'clear',
            storeOp: 'store',
          },
        ],
      });
      coarsePass.setPipeline(this.bokehCoarsePipeline);
      coarsePass.setBindGroup(0, this.bokehCoarseBindGroup);
      coarsePass.draw(3);
      coarsePass.end();

      const compPass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: this.bokehOutView,
            clearValue: { r: 0, g: 0, b: 0, a: 1 },
            loadOp: 'clear',
            storeOp: 'store',
          },
        ],
      });
      compPass.setPipeline(this.bokehCompositePipeline);
      compPass.setBindGroup(0, this.bokehCompositeBindGroup);
      compPass.draw(3);
      compPass.end();

      encoder.copyTextureToTexture(
        { texture: this.bokehOutTex },
        { texture: this.hdrTex },
        [targetW, targetH, 1]
      );
    }

    // 3. Post-process Look (or default AgX/ACES tone-map when look is null or mix <= 0.001) -> swapchain sRGB
    const swapView = this.gpuCtx.getCurrentTexture().createView();
    const outPass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: swapView,
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    });

    const resScale = this.canvas.height / Math.max(1, this.height);
    if (look instanceof SpatialGlassLook && lookMix > 0.001) {
      const uBuf = packSpatialGlassUniforms(look, t, frameIndex, this.toneMap);
      dev.queue.writeBuffer(this.lookUniformBufs.spatialGlass, 0, uBuf);
      outPass.setPipeline(this.lookPipelines.spatialGlass);
      outPass.setBindGroup(0, this.lookBindGroups.spatialGlass);
    } else if (look instanceof DitherLook && lookMix > 0.001) {
      const uBuf = packDitherUniforms(look, this.canvas.width, this.canvas.height, t, frameIndex);
      uBuf[2] = Math.max(1, uBuf[2] * resScale);
      dev.queue.writeBuffer(this.lookUniformBufs.dither, 0, uBuf);
      outPass.setPipeline(this.lookPipelines.dither);
      outPass.setBindGroup(0, this.lookBindGroups.dither);
    } else if (look instanceof AsciiLook && lookMix > 0.001) {
      const uBuf = packAsciiUniforms(look, this.canvas.width, this.canvas.height, t, frameIndex);
      uBuf[2] = Math.max(5, uBuf[2] * resScale);
      dev.queue.writeBuffer(this.lookUniformBufs.ascii, 0, uBuf);
      outPass.setPipeline(this.lookPipelines.ascii);
      outPass.setBindGroup(0, this.lookBindGroups.ascii);
    } else if (look instanceof HalftoneLook && lookMix > 0.001) {
      const uBuf = packHalftoneUniforms(look, this.canvas.width, this.canvas.height, t, frameIndex);
      uBuf[2] = Math.max(3, uBuf[2] * resScale);
      dev.queue.writeBuffer(this.lookUniformBufs.halftone, 0, uBuf);
      outPass.setPipeline(this.lookPipelines.halftone);
      outPass.setBindGroup(0, this.lookBindGroups.halftone);
    } else if (look instanceof PixelLook && lookMix > 0.001) {
      const uBuf = packPixelUniforms(look, this.canvas.width, this.canvas.height, t, frameIndex);
      dev.queue.writeBuffer(this.lookUniformBufs.pixel, 0, uBuf);
      outPass.setPipeline(this.lookPipelines.pixel);
      outPass.setBindGroup(0, this.lookBindGroups.pixel);
    } else if (look instanceof MacroScreenLook && lookMix > 0.001) {
      const uBuf = packMacroScreenUniforms(look, this.canvas.width, this.canvas.height, t, frameIndex, this.toneMap);
      dev.queue.writeBuffer(this.lookUniformBufs.macroScreen, 0, uBuf);
      outPass.setPipeline(this.lookPipelines.macroScreen);
      outPass.setBindGroup(0, this.lookBindGroups.macroScreen);
    } else {
      const toneMode = this.toneMap === 'agx' ? 1 : this.toneMap === 'aces' ? 2 : 0;
      dev.queue.writeBuffer(this.toneUniformBuf, 0, new Float32Array([toneMode, frameIndex, 0, 0]));
      outPass.setPipeline(this.tonePipeline);
      outPass.setBindGroup(0, this.toneBindGroup);
    }
    outPass.draw(3);

    // 4. Composite `stylize: false` unshaded overlay nodes cleanly on top of stylized Looks
    if (overlayItems.length > 0 && this.swapQuadPipeline) {
      outPass.setPipeline(this.swapQuadPipeline);
      for (const item of overlayItems) {
        const cache = this.gpuCache.get(item.node.id);
        if (!cache) continue;
        this.writeQuadUniforms(
          cache,
          item,
          VP,
          prevVP,
          V,
          focusDist,
          aperture,
          frameIndex,
          this.canvas.width,
          this.canvas.height,
          stage.camera.near,
          velScale
        );
        outPass.setBindGroup(0, cache.swapQuadBindGroup);
        outPass.draw(6);
      }
    }

    outPass.end();

    dev.queue.submit([encoder.finish()]);
  }

  private writeQuadUniforms(
    cache: NodeGpuCacheEntry,
    item: FlattenedNode,
    VP: Mat4,
    prevVP: Mat4,
    V: Mat4,
    focusDist: number,
    aperture: number,
    frameIndex: number,
    outW: number,
    outH: number,
    near: number,
    velScale: number
  ): void {
    const currMVP = mat4Multiply(VP, item.worldMatrix);
    const prevMVP = mat4Multiply(prevVP, item.prevWorldMatrix);
    const modelView = mat4Multiply(V, item.worldMatrix);
    const glassBoost = item.node.glass?.enabled ? (item.node.glass.rimSpecular ?? 0.35) * 0.2 : 0;
    const emissiveGain = 1 + item.emissive + item.bloomBoost * 0.85 + glassBoost;

    const uData = new Float32Array(64);
    uData.set(currMVP, 0);
    uData.set(prevMVP, 16);
    uData.set(modelView, 32);
    uData[48] = item.width * 0.5;
    uData[49] = item.height * 0.5;
    uData[50] = item.worldOpacity;
    uData[51] = emissiveGain;
    uData[52] = focusDist;
    uData[53] = aperture;
    uData[54] = frameIndex;
    uData[55] = Math.max(0, cache.mipLevels - 1);
    uData[56] = outW;
    uData[57] = outH;
    uData[58] = cache.texW;
    uData[59] = cache.texH;
    uData[60] = Math.max(0.1, near);
    uData[61] = velScale;
    uData[62] = item.node.oled?.enabled ? clamp(item.node.oled.intensity ?? 0.78, 0, 1) : 0;
    uData[63] = item.node.oled?.enabled ? Math.max(0.5, item.node.oled.pitch ?? 3.0) : 0;

    this.device.queue.writeBuffer(cache.uniformBuf, 0, uData);
  }

  private ensureNodeGpuTexture(
    item: FlattenedNode,
    t: number
  ): { cache: NodeGpuCacheEntry; needsMip: boolean } {
    const dev = this.device;
    const node = item.node;
    const hash = node.getDirtyHash ? node.getDirtyHash(t) : null;
    const directSrc = node.getTextureSource ? node.getTextureSource(t) : null;

    let src: RenderAssetSource | null = directSrc;
    let texW = 0;
    let texH = 0;

    if (directSrc) {
      const rawW =
        'videoWidth' in directSrc
          ? directSrc.videoWidth
          : 'naturalWidth' in directSrc
            ? directSrc.naturalWidth
            : directSrc.width;
      const rawH =
        'videoHeight' in directSrc
          ? directSrc.videoHeight
          : 'naturalHeight' in directSrc
            ? directSrc.naturalHeight
            : directSrc.height;
      if (rawW <= 0 || rawH <= 0) {
        src = null;
      } else {
        texW = rawW;
        texH = rawH;
      }
    }
    if (!src) {
      const nodeDpr = this.isMobileQuality
        ? clamp(node.dpr || 1.5, 1, 1.5)
        : clamp(node.dpr || 2, 1, 4);
      texW = clamp(Math.round(item.width * nodeDpr), 2, this.maxTextureDim);
      texH = clamp(Math.round(item.height * nodeDpr), 2, this.maxTextureDim);
    }
    texW = Math.max(2, texW);
    texH = Math.max(2, texH);

    let cache = this.gpuCache.get(node.id);
    if (
      cache &&
      hash !== null &&
      cache.hash === hash &&
      cache.texW === texW &&
      cache.texH === texH
    ) {
      return { cache, needsMip: false };
    }

    if (!src && node.renderSurface) {
      if (!this.scratchCanvas) {
        this.scratchCanvas = document.createElement('canvas');
        this.scratchCtx = this.scratchCanvas.getContext('2d');
      }
      if (this.scratchCanvas && this.scratchCtx) {
        if (this.scratchCanvas.width !== texW || this.scratchCanvas.height !== texH) {
          this.scratchCanvas.width = texW;
          this.scratchCanvas.height = texH;
        }
        const sctx = this.scratchCtx;
        sctx.save();
        sctx.setTransform(1, 0, 0, 1, 0, 0);
        sctx.clearRect(0, 0, texW, texH);
        sctx.scale(texW / item.width, texH / item.height);
        node.renderSurface(sctx, item.width, item.height, t);
        sctx.restore();
        src = this.scratchCanvas;
      }
    }

    const effectiveHash = src ? hash : null;
    const mipLevels = Math.min(
      MAX_MIP_LEVELS,
      Math.max(1, Math.floor(Math.log2(Math.max(texW, texH))) + 1)
    );

    if (!cache || cache.texW !== texW || cache.texH !== texH) {
      cache?.rgbaTex?.destroy?.();
      cache?.mipTex?.destroy?.();
      const rgbaTex = dev.createTexture({
        size: [texW, texH, 1],
        format: 'rgba8unorm',
        usage: TEX_TEXTURE_BINDING | TEX_COPY_DST | TEX_RENDER_ATTACHMENT,
      });
      const mipTex = dev.createTexture({
        size: [texW, texH, 1],
        mipLevelCount: mipLevels,
        format: this.stageFormat,
        usage: TEX_TEXTURE_BINDING | TEX_RENDER_ATTACHMENT,
      });
      const uniformBuf =
        cache?.uniformBuf ?? dev.createBuffer({ size: 256, usage: BUF_UNIFORM | BUF_COPY_DST });
      const mipView = mipTex.createView();
      const quadBindGroup = dev.createBindGroup({
        layout: this.quadPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.sampler },
          { binding: 1, resource: mipView },
          { binding: 2, resource: { buffer: uniformBuf } },
        ],
      });
      const swapQuadBindGroup = dev.createBindGroup({
        layout: this.swapQuadPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.sampler },
          { binding: 1, resource: mipView },
          { binding: 2, resource: { buffer: uniformBuf } },
        ],
      });
      const cocBindGroup = dev.createBindGroup({
        layout: this.cocPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.sampler },
          { binding: 1, resource: mipView },
          { binding: 2, resource: { buffer: uniformBuf } },
          { binding: 3, resource: { buffer: this.bokehUniformBuf } },
        ],
      });
      cache = {
        hash: effectiveHash,
        texW,
        texH,
        mipLevels,
        rgbaTex,
        mipTex,
        uniformBuf,
        quadBindGroup,
        swapQuadBindGroup,
        cocBindGroup,
        glassUniformBuf: cache?.glassUniformBuf,
      };
      this.gpuCache.set(node.id, cache);
    } else {
      cache.hash = effectiveHash;
    }

    if (!src) {
      return { cache, needsMip: false };
    }

    dev.queue.copyExternalImageToTexture(
      { source: src },
      { texture: cache.rgbaTex },
      [texW, texH]
    );

    return { cache, needsMip: true };
  }

  private getAssetDimensions(src: RenderAssetSource | null): [number, number] {
    if (!src) return [2, 2];
    const rawW =
      'videoWidth' in src ? src.videoWidth : 'naturalWidth' in src ? src.naturalWidth : src.width;
    const rawH =
      'videoHeight' in src
        ? src.videoHeight
        : 'naturalHeight' in src
          ? src.naturalHeight
          : src.height;
    if (rawW <= 0 || rawH <= 0) return [2, 2];
    return [clamp(Math.round(rawW), 2, this.maxTextureDim), clamp(Math.round(rawH), 2, this.maxTextureDim)];
  }

  private ensureLightRibbonCache(node: LightRibbon3D): LightRibbonGpuCacheEntry {
    const existing = this.lightRibbonCache.get(node.id);
    if (existing) return existing;
    const dev = this.device;
    const uniformBuf = dev.createBuffer({
      size: LIGHT_RIBBON_UNIFORM_BYTES,
      usage: BUF_UNIFORM | BUF_COPY_DST,
    });
    const bindGroup = dev.createBindGroup({
      layout: this.lightRibbonPipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: uniformBuf } }],
    });
    const entry: LightRibbonGpuCacheEntry = { uniformBuf, bindGroup };
    this.lightRibbonCache.set(node.id, entry);
    return entry;
  }

  private ensureDitherWaveGpuTextures(node: DitherWaveCard, t: number): DitherWaveGpuCacheEntry {
    const dev = this.device;
    const beforeSrc = node.getBeforeTextureSource(t);
    const afterSrc = node.getAfterTextureSource(t);
    const beforeHash = node.getBeforeDirtyHash(t);
    const afterHash = node.getAfterDirtyHash(t);
    const [bw, bh] = this.getAssetDimensions(beforeSrc);
    const [aw, ah] = this.getAssetDimensions(afterSrc);

    let cache = this.ditherWaveCache.get(node.id);
    let recreateBindGroup = false;

    if (!cache) {
      const beforeTex = dev.createTexture({
        size: [bw, bh, 1],
        format: 'rgba8unorm',
        usage: TEX_TEXTURE_BINDING | TEX_COPY_DST | TEX_RENDER_ATTACHMENT,
      });
      const afterTex = dev.createTexture({
        size: [aw, ah, 1],
        format: 'rgba8unorm',
        usage: TEX_TEXTURE_BINDING | TEX_COPY_DST | TEX_RENDER_ATTACHMENT,
      });
      const uniformBuf = dev.createBuffer({
        size: DITHER_WAVE_UNIFORM_BYTES,
        usage: BUF_UNIFORM | BUF_COPY_DST,
      });
      cache = {
        beforeHash: null,
        afterHash: null,
        beforeW: bw,
        beforeH: bh,
        afterW: aw,
        afterH: ah,
        beforeTex,
        afterTex,
        uniformBuf,
        bindGroup: null,
      };
      this.ditherWaveCache.set(node.id, cache);
      recreateBindGroup = true;
    } else {
      if (cache.beforeW !== bw || cache.beforeH !== bh) {
        cache.beforeTex?.destroy?.();
        cache.beforeTex = dev.createTexture({
          size: [bw, bh, 1],
          format: 'rgba8unorm',
          usage: TEX_TEXTURE_BINDING | TEX_COPY_DST | TEX_RENDER_ATTACHMENT,
        });
        cache.beforeW = bw;
        cache.beforeH = bh;
        cache.beforeHash = null;
        recreateBindGroup = true;
      }
      if (cache.afterW !== aw || cache.afterH !== ah) {
        cache.afterTex?.destroy?.();
        cache.afterTex = dev.createTexture({
          size: [aw, ah, 1],
          format: 'rgba8unorm',
          usage: TEX_TEXTURE_BINDING | TEX_COPY_DST | TEX_RENDER_ATTACHMENT,
        });
        cache.afterW = aw;
        cache.afterH = ah;
        cache.afterHash = null;
        recreateBindGroup = true;
      }
    }

    if (recreateBindGroup || !cache.bindGroup) {
      cache.bindGroup = dev.createBindGroup({
        layout: this.ditherWavePipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.sampler },
          { binding: 1, resource: cache.beforeTex.createView() },
          { binding: 2, resource: cache.afterTex.createView() },
          { binding: 3, resource: { buffer: cache.uniformBuf } },
        ],
      });
    }

    if (beforeSrc && cache.beforeHash !== beforeHash) {
      dev.queue.copyExternalImageToTexture(
        { source: beforeSrc },
        { texture: cache.beforeTex },
        [bw, bh]
      );
      cache.beforeHash = beforeHash;
    }
    if (afterSrc && cache.afterHash !== afterHash) {
      dev.queue.copyExternalImageToTexture(
        { source: afterSrc },
        { texture: cache.afterTex },
        [aw, ah]
      );
      cache.afterHash = afterHash;
    }

    return cache;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private encodeMipChain(encoder: any, cache: NodeGpuCacheEntry): void {
    const dev = this.device;
    // Level 0: sRGB rgba8 -> Linear premultiplied rgba16float
    const bg0 = dev.createBindGroup({
      layout: this.convertPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.sampler },
        { binding: 1, resource: cache.rgbaTex.createView() },
      ],
    });
    const p0 = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: cache.mipTex.createView({ baseMipLevel: 0, mipLevelCount: 1 }),
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    });
    p0.setPipeline(this.convertPipeline);
    p0.setBindGroup(0, bg0);
    p0.draw(3);
    p0.end();

    for (let lvl = 1; lvl < cache.mipLevels; lvl++) {
      const bg = dev.createBindGroup({
        layout: this.downPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.sampler },
          { binding: 1, resource: cache.mipTex.createView({ baseMipLevel: lvl - 1, mipLevelCount: 1 }) },
        ],
      });
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: cache.mipTex.createView({ baseMipLevel: lvl, mipLevelCount: 1 }),
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
            loadOp: 'clear',
            storeOp: 'store',
          },
        ],
      });
      pass.setPipeline(this.downPipeline);
      pass.setBindGroup(0, bg);
      pass.draw(3);
      pass.end();
    }
  }

  private encodeFloor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    pass: any,
    stage: Stage,
    items: FlattenedNode[],
    VP: Mat4,
    bgLin: [number, number, number],
    evalT?: number
  ): void {
    const f = this.floorOpts!;
    const floorY = f.y ?? -320;
    const isLightBg = bgLin[0] * 0.2126 + bgLin[1] * 0.7152 + bgLin[2] * 0.0722 > 0.35;
    const [fr, fg, fb] = f.color
      ? parseHexRgb01(f.color).map(srgbChannelToLinear)
      : bgLin;
    const [gr, gg, gb] = parseHexRgb01(f.gridColor ?? (isLightBg ? '#CBD5E1' : '#27272A')).map(
      srgbChannelToLinear
    );
    const camPos = evalT !== undefined ? stage.camera.position.at(evalT) : stage.camera.position.value;

    const data = new Float32Array(160);
    data.set(VP, 0);
    data[16] = floorY;
    data[17] = f.gridSpacing ?? 120;
    data[18] = f.fadeRadius ?? 2400;
    data[19] = f.shadowOpacity ?? 0.34;
    data[20] = fr;
    data[21] = fg;
    data[22] = fb;

    let casterCount = 0;
    for (const item of items) {
      if (!item.node.castShadow || casterCount >= MAX_SHADOW_CASTERS) continue;
      const m = item.worldMatrix;
      const cx = m[12];
      const cy = m[13];
      const cz = m[14];
      const elev = cy - item.height * 0.5 - floorY;
      const off = 32 + casterCount * 8;
      data[off] = cx;
      data[off + 1] = Math.max(0, elev);
      data[off + 2] = cz;
      data[off + 3] = item.width * 0.5;
      data[off + 4] = Math.max(
        40,
        item.node instanceof LiquidGlass3D
          ? (evalT !== undefined ? item.node.depth.at(evalT) : item.node.depth.value) * 0.5
          : item.height * 0.25
      );
      data[off + 5] = item.worldOpacity;
      casterCount++;
    }
    data[23] = casterCount;
    data[24] = gr;
    data[25] = gg;
    data[26] = gb;
    data[27] = bgLin[0];
    data[28] = bgLin[1];
    data[29] = bgLin[2];
    data[30] = camPos[0];
    data[31] = camPos[2];

    this.device.queue.writeBuffer(this.floorUniformBuf, 0, data);
    pass.setPipeline(this.floorPipeline);
    pass.setBindGroup(0, this.floorBindGroup);
    pass.draw(6);
  }

  private renderCanvas2DFallback(
    stage: Stage,
    items: FlattenedNode[],
    evalT: number | undefined,
    t: number
  ): void {
    const ctx = this.ctx2d;
    if (!ctx) return;
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = evalT !== undefined ? stage.background.at(evalT) : stage.background.value;
    ctx.fillRect(0, 0, cw, ch);

    for (const item of items) {
      const m = item.worldMatrix;
      const center = stage.camera.projectPoint([m[12], m[13], m[14]], cw, ch, evalT);
      if (!center.visible) continue;
      const rightPt = stage.camera.projectPoint(
        [m[12] + m[0] * item.width * 0.5, m[13] + m[1] * item.width * 0.5, m[14] + m[2] * item.width * 0.5],
        cw,
        ch,
        evalT
      );
      const upPt = stage.camera.projectPoint(
        [m[12] + m[4] * item.height * 0.5, m[13] + m[5] * item.height * 0.5, m[14] + m[6] * item.height * 0.5],
        cw,
        ch,
        evalT
      );
      const drawW = Math.max(2, Math.hypot(rightPt.x - center.x, rightPt.y - center.y) * 2);
      const drawH = Math.max(2, Math.hypot(upPt.x - center.x, upPt.y - center.y) * 2);

      if (item.node instanceof LightRibbon3D) {
        ctx.save();
        ctx.globalAlpha = item.worldOpacity;
        ctx.translate(center.x - drawW * 0.5, center.y - drawH * 0.5);
        item.node.renderFallback2D(ctx, drawW, drawH, t, evalT === undefined);
        ctx.restore();
        continue;
      }

      if (item.node instanceof DitherWaveCard) {
        ctx.save();
        ctx.globalAlpha = item.worldOpacity;
        ctx.translate(center.x - drawW * 0.5, center.y - drawH * 0.5);
        item.node.renderFallback2D(ctx, drawW, drawH, t, evalT === undefined);
        ctx.restore();
        continue;
      }

      const hash = item.node.getDirtyHash ? item.node.getDirtyHash(t) : null;
      const directSrc = item.node.getTextureSource ? item.node.getTextureSource(t) : null;
      let drawSource: RenderAssetSource | null = directSrc;

      if (!drawSource && item.node.renderSurface) {
        let entry = this.cache2d.get(item.node.id);
        const targetW = Math.max(2, Math.round(item.width));
        const targetH = Math.max(2, Math.round(item.height));
        const needDraw =
          !entry ||
          hash === null ||
          entry.hash !== hash ||
          entry.canvas.width !== targetW ||
          entry.canvas.height !== targetH;
        if (!entry && typeof document !== 'undefined') {
          const c = document.createElement('canvas');
          c.width = targetW;
          c.height = targetH;
          const c2 = c.getContext('2d');
          if (c2) {
            entry = { hash: null, canvas: c, ctx: c2 };
            this.cache2d.set(item.node.id, entry);
          }
        }
        if (entry && needDraw) {
          if (entry.canvas.width !== targetW || entry.canvas.height !== targetH) {
            entry.canvas.width = targetW;
            entry.canvas.height = targetH;
          }
          entry.ctx.clearRect(0, 0, entry.canvas.width, entry.canvas.height);
          item.node.renderSurface(entry.ctx, item.width, item.height, t);
          entry.hash = hash;
        } else if (!entry) {
          // Headless Node mock canvas path (no `document`): invoke renderSurface directly on ctx
          ctx.save();
          ctx.globalAlpha = item.worldOpacity;
          ctx.translate(center.x - drawW * 0.5, center.y - drawH * 0.5);
          item.node.renderSurface(ctx, item.width, item.height, t);
          ctx.restore();
          continue;
        }
        drawSource = entry.canvas;
      }

      if (item.node instanceof LiquidGlass3D) {
        const left = center.x - drawW * 0.5;
        const top = center.y - drawH * 0.5;
        const scaleRatio = drawW / Math.max(1, item.width);
        const cr = clamp(item.node.cornerRadius * scaleRatio, 4, Math.min(drawW, drawH) * 0.5);
        const activeMat = item.node.getActiveMaterial(t, evalT === undefined);
        const swapped = activeMat !== item.node.material;
        const activeTint = swapped ? getLiquidGlassMaterialDefaults(activeMat).tint : item.node.tint;
        const [tr, tg, tb] = parseHexRgb01(activeTint);
        const r255 = Math.round(tr * 255);
        const g255 = Math.round(tg * 255);
        const b255 = Math.round(tb * 255);

        ctx.save();
        ctx.globalAlpha = item.worldOpacity;
        traceRoundedRect(ctx, left, top, drawW, drawH, cr);

        if (activeMat === 'chrome') {
          const grad = ctx.createLinearGradient(left, top, left, top + drawH);
          grad.addColorStop(0, '#F7F7F5');
          grad.addColorStop(0.36, '#9C9B97');
          grad.addColorStop(0.5, '#E0E0EA');
          grad.addColorStop(0.64, '#55544F');
          grad.addColorStop(1, '#B4B3CF');
          ctx.fillStyle = grad;
          ctx.fill();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
        } else if (activeMat === 'aluminium') {
          const grad = ctx.createLinearGradient(left, top, left, top + drawH);
          grad.addColorStop(0, '#D9D8D6');
          grad.addColorStop(0.52, '#B7B6B2');
          grad.addColorStop(1, '#CFCBC4');
          ctx.fillStyle = grad;
          ctx.fill();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.62)';
        } else if (activeMat === 'pearl') {
          const grad = ctx.createLinearGradient(left, top, left + drawW, top + drawH);
          grad.addColorStop(0, 'rgba(255, 255, 255, 0.62)');
          grad.addColorStop(0.5, 'rgba(236, 235, 244, 0.54)');
          grad.addColorStop(1, 'rgba(224, 242, 254, 0.50)');
          ctx.fillStyle = grad;
          ctx.fill();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
        } else if (activeMat === 'obsidian') {
          const grad = ctx.createLinearGradient(left, top, left + drawW * 0.25, top + drawH);
          grad.addColorStop(0, 'rgba(56, 56, 60, 0.76)');
          grad.addColorStop(0.42, 'rgba(10, 10, 10, 0.74)');
          grad.addColorStop(1, 'rgba(10, 10, 10, 0.70)');
          ctx.fillStyle = grad;
          ctx.fill();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.48)';
        } else {
          const alphaMap: Record<string, number> = {
            clear: 0.08,
            frosted: 0.42,
            liquid: 0.14,
            satin: 0.64,
            smoked: 0.54,
            amber: 0.28,
            obsidianGlass: 0.72,
            titaniumGlass: 0.82,
            frostedCrystal: 0.34,
            liquidGlass: 0.22,
          };
          const baseAlpha = alphaMap[activeMat] ?? 0.22;
          const grad = ctx.createLinearGradient(left, top, left + drawW, top + drawH);
          grad.addColorStop(0, `rgba(${r255}, ${g255}, ${b255}, ${clamp(baseAlpha + 0.12, 0, 1).toFixed(3)})`);
          grad.addColorStop(0.5, `rgba(${r255}, ${g255}, ${b255}, ${baseAlpha.toFixed(3)})`);
          grad.addColorStop(1, `rgba(${r255}, ${g255}, ${b255}, ${clamp(baseAlpha + 0.06, 0, 1).toFixed(3)})`);
          ctx.fillStyle = grad;
          ctx.fill();
          ctx.strokeStyle =
            activeMat === 'titaniumGlass' || activeMat === 'liquid'
              ? 'rgba(255, 255, 255, 0.72)'
              : activeMat === 'clear' || activeMat === 'satin' || activeMat === 'frosted'
                ? 'rgba(26, 26, 25, 0.14)'
                : 'rgba(255, 255, 255, 0.42)';
        }

        ctx.lineWidth = Math.max(1.5, 2.2 * scaleRatio);
        ctx.stroke();
        ctx.restore();
      }

      if (drawSource) {
        ctx.save();
        ctx.globalAlpha = item.worldOpacity;
        ctx.drawImage(
          drawSource as CanvasImageSource,
          center.x - drawW * 0.5,
          center.y - drawH * 0.5,
          drawW,
          drawH
        );
        ctx.restore();
      }
    }
    ctx.restore();
  }

  dispose(): void {
    this.hdrTex?.destroy?.();
    this.refractTex?.destroy?.();
    this.refractTex = null;
    this.refractView = null;
    this.refractW = 0;
    this.refractH = 0;
    this.cocTex?.destroy?.();
    this.nearCellLightTex?.destroy?.();
    this.nearCellMomentTex?.destroy?.();
    this.farCellLightTex?.destroy?.();
    this.farCellMomentTex?.destroy?.();
    this.coarseFarTex?.destroy?.();
    this.coarseNearTex?.destroy?.();
    this.bokehOutTex?.destroy?.();
    this.bokehUniformBuf?.destroy?.();
    this.bokehNearUniformBuf?.destroy?.();
    this.cocTex = null;
    this.cocView = null;
    this.nearCellLightTex = null;
    this.nearCellLightView = null;
    this.nearCellMomentTex = null;
    this.nearCellMomentView = null;
    this.farCellLightTex = null;
    this.farCellLightView = null;
    this.farCellMomentTex = null;
    this.farCellMomentView = null;
    this.coarseFarTex = null;
    this.coarseFarView = null;
    this.coarseNearTex = null;
    this.coarseNearView = null;
    this.bokehOutTex = null;
    this.bokehOutView = null;
    this.bokehW = 0;
    this.bokehH = 0;
    this.floorUniformBuf?.destroy?.();
    this.toneUniformBuf?.destroy?.();
    for (const buf of Object.values(this.lookUniformBufs)) {
      buf?.destroy?.();
    }
    this.lookUniformBufs = {};
    this.lookBindGroups = {};
    for (const c of this.gpuCache.values()) {
      c.rgbaTex?.destroy?.();
      c.mipTex?.destroy?.();
      c.uniformBuf?.destroy?.();
      c.glassUniformBuf?.destroy?.();
    }
    this.gpuCache.clear();
    for (const dw of this.ditherWaveCache.values()) {
      dw.beforeTex?.destroy?.();
      dw.afterTex?.destroy?.();
      dw.uniformBuf?.destroy?.();
    }
    this.ditherWaveCache.clear();
    for (const lr of this.lightRibbonCache.values()) {
      lr.uniformBuf?.destroy?.();
    }
    this.lightRibbonCache.clear();
    this.cache2d.clear();
  }
}
