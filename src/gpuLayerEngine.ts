/**
 * Hardware WebGPU 2.5D/3D Layer Quad Engine for bebou-motion.
 *
 * Composites any world layer that uses:
 *  - Real 2.5D/3D layer space (`z`, `rotateX`, `rotateY`, `perspective`)
 *  - Per-pixel focal-plane Depth-of-Field (`camera.focusDistance`, `camera.aperture`)
 *  - Mipmap-prefiltered 32-tap Vogel circular optical bokeh (zero corduroy striping at any radius)
 *  - Mipmap-prefiltered adaptive 17–33-tap directional velocity motion blur with smooth zero-taper shutter
 *  - Spatial directional optical blur masks (`blurMask = { left, right, top, bottom, blur }`)
 *  - Per-layer HDR `emissive` boost (`0..8.0`) feeding the Dual-Kawase bloom pyramid
 *  - Continuous 2-pass HDR `screen` blend + luminance-weighted perceptual alpha parity
 *
 * Renders the layer onto a pooled offscreen alpha canvas at up to 4K (`4096px`), uploads it to a
 * pooled RGBA8 staging texture, optionally converts + builds a linear HDR mipmap chain on the GPU
 * when blurred/moving, and projects it as a hardware perspective-correct 3D quad directly into the
 * stage texture in strict painter layer order.
 */

import { clamp } from './math.js';
import { measurePixelBitmapText } from './pixelFont.js';
import { evalAnimatable } from './timeline.js';
import type { CameraState, Layer, MotionScene } from './types.js';
import type { StageTextureFormat } from './webgpu.js';

const UNIFORM_FLOATS = 56; // 14 x vec4<f32> = 224 bytes
const UNIFORM_BYTES = UNIFORM_FLOATS * 4;
const CONVERT_UNIFORM_BYTES = 16; // 1 x vec4<f32>
const MAX_QUAD_TEX_DIM = 4096;
const MAX_MIP_LEVELS = 6;

const MIP_CONVERT_WGSL = /* wgsl */ `
struct ConvertUniforms {
  // c0: (emissiveGain, layerOpacity, hdrLinearFlag, 0)
  c0: vec4<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var srcTex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> cu: ConvertUniforms;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_full(@builtin(vertex_index) vid: u32) -> VsOut {
  var pts = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0)
  );
  let p = pts[vid];
  var out: VsOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

fn srgbScalarToLinearC(x: f32) -> f32 {
  let c = clamp(x, 0.0, 1.0);
  return select(c / 12.92, pow((c + 0.055) / 1.055, 2.4), c > 0.04045);
}

fn srgbToLinearC(c: vec3<f32>) -> vec3<f32> {
  let x = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  let lo = x / 12.92;
  let hi = pow((x + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4));
  return select(lo, hi, x > vec3<f32>(0.04045));
}

@fragment
fn fs_mip_convert(inp: VsOut) -> @location(0) vec4<f32> {
  let s = textureSampleLevel(srcTex, samp, inp.uv, 0.0);
  let a = s.a;
  if (a <= 1e-4) {
    return vec4<f32>(0.0, 0.0, 0.0, 0.0);
  }
  let emissiveGain = cu.c0.x;
  let layerOpacity = cu.c0.y;
  let toLinear = cu.c0.z > 0.5;
  if (toLinear) {
    let straight = clamp(s.rgb / a, vec3<f32>(0.0), vec3<f32>(1.0));
    let rawA = clamp(a * layerOpacity, 0.0, 1.0);
    let l = dot(straight, vec3<f32>(0.2126, 0.7152, 0.0722));
    let aEff = mix(1.0 - srgbScalarToLinearC(1.0 - rawA), srgbScalarToLinearC(rawA), l);
    let lin = srgbToLinearC(straight) * emissiveGain;
    return vec4<f32>(lin * aEff, aEff);
  }
  return vec4<f32>(s.rgb * emissiveGain * layerOpacity, a * layerOpacity);
}
`;

const MIP_DOWN_WGSL = /* wgsl */ `
@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var srcTex: texture_2d<f32>;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_full(@builtin(vertex_index) vid: u32) -> VsOut {
  var pts = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0)
  );
  let p = pts[vid];
  var out: VsOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

@fragment
fn fs_mip_down(inp: VsOut) -> @location(0) vec4<f32> {
  let dims = vec2<f32>(textureDimensions(srcTex, 0));
  let h = vec2<f32>(0.5) / max(dims, vec2<f32>(1.0));
  let uv = inp.uv;
  let c0 = textureSampleLevel(srcTex, samp, clamp(uv + vec2<f32>(-h.x, -h.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
  let c1 = textureSampleLevel(srcTex, samp, clamp(uv + vec2<f32>( h.x, -h.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
  let c2 = textureSampleLevel(srcTex, samp, clamp(uv + vec2<f32>(-h.x,  h.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
  let c3 = textureSampleLevel(srcTex, samp, clamp(uv + vec2<f32>( h.x,  h.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
  return (c0 + c1 + c2 + c3) * 0.25;
}
`;

const QUAD_WGSL = /* wgsl */ `
struct QuadUniforms {
  // u0: (sceneW, sceneH, camX, camY)
  u0: vec4<f32>,
  // u1: (camZoom, cosCam, sinCam, perspective)
  u1: vec4<f32>,
  // u2: (quadOriginX, quadOriginY, quadSizeX, quadSizeY)
  u2: vec4<f32>,
  // u3: (layerX, layerY, sx, sy)
  u3: vec4<f32>,
  // u4: (cosRotZ, sinRotZ, pivot2dX, pivot2dY)
  u4: vec4<f32>,
  // u5: (cosRotX, sinRotX, cosRotY, sinRotY)
  u5: vec4<f32>,
  // u6: (worldTiltCenterX, worldTiltCenterY, layerZ, layerOpacity)
  u6: vec4<f32>,
  // u7: (focusDistance, aperture, layerBlurPx, frameIndex)
  u7: vec4<f32>,
  // u8: (contentMinX, contentMinY, contentMaxX, contentMaxY)
  u8: vec4<f32>,
  // u9: (bmLeft, bmRight, bmTop, bmBottom)
  u9: vec4<f32>,
  // u10: (bmBlurPx, emissiveGain, hdrLinearFlag, preLinearFlag)
  u10: vec4<f32>,
  // u11: (velLocalDx, velLocalDy, velScaleDeltaX, velScaleDeltaY)  (pre-multiplied by shutterSec)
  u11: vec4<f32>,
  // u12: (velRotDelta, velPivotX, velPivotY, passMode)
  u12: vec4<f32>,
  // u13: (texW, texH, maxMip, 0.0)
  u13: vec4<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var quadTex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> q: QuadUniforms;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) localPos: vec2<f32>,
  @location(2) worldZ: f32,
};

@vertex
fn vs_quad(@builtin(vertex_index) vid: u32) -> VsOut {
  var uvs = array<vec2<f32>, 6>(
    vec2<f32>(0.0, 0.0),
    vec2<f32>(1.0, 0.0),
    vec2<f32>(1.0, 1.0),
    vec2<f32>(0.0, 0.0),
    vec2<f32>(1.0, 1.0),
    vec2<f32>(0.0, 1.0)
  );
  let uv = uvs[vid];
  let localPos = q.u2.xy + uv * q.u2.zw;

  // 1. Apply 2D layer transform (exact parity with Canvas 2D renderer2d.ts)
  let piv2d = q.u4.zw;
  let scaled = (localPos - piv2d) * q.u3.zw;
  let cosRz = q.u4.x;
  let sinRz = q.u4.y;
  let rot2d = vec2<f32>(scaled.x * cosRz - scaled.y * sinRz, scaled.x * sinRz + scaled.y * cosRz);
  let world2d = q.u3.xy + piv2d + rot2d;

  // 2. Apply 3D Y-then-X tilt around worldTiltCenter and translate to layerZ
  let rel = world2d - q.u6.xy;
  let cosX = q.u5.x;
  let sinX = q.u5.y;
  let cosY = q.u5.z;
  let sinY = q.u5.w;
  let x1 = rel.x * cosY;
  let z1 = -rel.x * sinY;
  let y2 = rel.y * cosX - z1 * sinX;
  let z2 = rel.y * sinX + z1 * cosX;
  let worldPos = vec3<f32>(q.u6.x + x1, q.u6.y + y2, q.u6.z + z2);

  // 3. Apply virtual camera & hardware perspective projection (exact 1/w perspective-correct varyings)
  let dCam = worldPos.xy - q.u0.zw;
  let cosC = q.u1.y;
  let sinC = q.u1.z;
  let rotCam = vec2<f32>(dCam.x * cosC - dCam.y * sinC, dCam.x * sinC + dCam.y * cosC) * q.u1.x;

  let persp = max(200.0, q.u1.w);
  let viewDepth = max(40.0, persp - worldPos.z);
  let clipW = viewDepth / persp;
  let clipX = rotCam.x / max(q.u0.x * 0.5, 1.0);
  let clipY = -rotCam.y / max(q.u0.y * 0.5, 1.0);

  var out: VsOut;
  out.pos = vec4<f32>(clipX, clipY, 0.0, clipW);
  out.uv = uv;
  out.localPos = localPos;
  out.worldZ = worldPos.z;
  return out;
}

fn ignQ(px: vec2<f32>, frame: f32) -> f32 {
  let p = px + vec2<f32>(frame * 5.588238, frame * 2.138923);
  return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
}

fn srgbScalarToLinearQ(x: f32) -> f32 {
  let c = clamp(x, 0.0, 1.0);
  return select(c / 12.92, pow((c + 0.055) / 1.055, 2.4), c > 0.04045);
}

fn srgbToLinearQ(c: vec3<f32>) -> vec3<f32> {
  let x = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  let lo = x / 12.92;
  let hi = pow((x + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4));
  return select(lo, hi, x > vec3<f32>(0.04045));
}

fn sampleQuadTap(
  uv: vec2<f32>,
  lod: f32,
  preLinear: bool,
  toLinear: bool,
  emissiveGain: f32,
  layerOpacity: f32
) -> vec4<f32> {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    return vec4<f32>(0.0, 0.0, 0.0, 0.0);
  }
  if (preLinear) {
    return textureSampleLevel(quadTex, samp, uv, lod);
  }
  let s = textureSampleLevel(quadTex, samp, uv, 0.0);
  let a = s.a;
  if (a <= 1e-4) {
    return vec4<f32>(0.0, 0.0, 0.0, 0.0);
  }
  if (toLinear) {
    let straight = clamp(s.rgb / a, vec3<f32>(0.0), vec3<f32>(1.0));
    let rawA = clamp(a * layerOpacity, 0.0, 1.0);
    let l = dot(straight, vec3<f32>(0.2126, 0.7152, 0.0722));
    let aEff = mix(1.0 - srgbScalarToLinearQ(1.0 - rawA), srgbScalarToLinearQ(rawA), l);
    let lin = srgbToLinearQ(straight) * emissiveGain;
    return vec4<f32>(lin * aEff, aEff);
  }
  return vec4<f32>(s.rgb * emissiveGain * layerOpacity, a * layerOpacity);
}

@fragment
fn fs_quad(inp: VsOut) -> @location(0) vec4<f32> {
  let focusDist = q.u7.x;
  let aperture = q.u7.y;
  let layerBlurPx = q.u7.z;
  let frameIndex = q.u7.w;
  let quadSize = max(q.u2.zw, vec2<f32>(1.0));
  let texSize = max(q.u13.xy, vec2<f32>(1.0));
  let maxMip = q.u13.z;
  let toLinear = q.u10.z > 0.5;
  let preLinear = q.u10.w > 0.5;
  let emissiveGain = q.u10.y;
  let layerOpacity = q.u6.w;

  // 1. Exact per-pixel focal-plane Circle-of-Confusion from perspective-interpolated worldZ
  let cocDepth = abs(inp.worldZ - focusDist) * aperture * 0.015;

  // 2. Spatial directional optical blurMask ramp within left/right/top/bottom pixel margins
  var maskFactor = 0.0;
  let cMin = q.u8.xy;
  let cMax = q.u8.zw;
  let bm = q.u9;
  if (bm.x > 0.5) { maskFactor = max(maskFactor, 1.0 - smoothstep(0.0, bm.x, inp.localPos.x - cMin.x)); }
  if (bm.y > 0.5) { maskFactor = max(maskFactor, 1.0 - smoothstep(0.0, bm.y, cMax.x - inp.localPos.x)); }
  if (bm.z > 0.5) { maskFactor = max(maskFactor, 1.0 - smoothstep(0.0, bm.z, inp.localPos.y - cMin.y)); }
  if (bm.w > 0.5) { maskFactor = max(maskFactor, 1.0 - smoothstep(0.0, bm.w, cMax.y - inp.localPos.y)); }
  let maskBlurPx = maskFactor * q.u10.x;

  let totalBlurPx = clamp(cocDepth + maskBlurPx + layerBlurPx, 0.0, 44.0);

  // Convert scene-space blur radius into layer-local UV axes so bokeh stays circular under scaleX != scaleY
  let invAbsScale = vec2<f32>(1.0 / max(abs(q.u3.z), 0.05), 1.0 / max(abs(q.u3.w), 0.05));
  let radUv = (vec2<f32>(totalBlurPx) * invAbsScale) / quadSize;
  let radTexel = radUv * texSize;

  // 3. Per-pixel local velocity vector around the exact 2D transform pivot (supports scaleX/scaleY/rotate)
  let velPivot = q.u12.yz;
  let relP = inp.localPos - velPivot;
  let vLocalPx = q.u11.xy + relP * q.u11.zw + vec2<f32>(-relP.y, relP.x) * q.u12.x;
  var velUv = vLocalPx / quadSize;
  let velMag = length(velUv);
  if (velMag > 0.48) {
    velUv = velUv * (0.48 / velMag);
  }

  let noise = ignQ(inp.pos.xy, frameIndex);
  var outPremul = vec4<f32>(0.0);

  if (velMag < 0.0004 && totalBlurPx < 0.25) {
    outPremul = sampleQuadTap(inp.uv, 0.0, preLinear, toLinear, emissiveGain, layerOpacity);
  } else if (velMag >= 0.0004) {
    // Mipmap-prefiltered adaptive 17/25/33-tap directional velocity blur with smooth zero-taper shutter
    // and decoupled symmetric R2 2D bokeh offset when DoF/blur is also active
    let velTexLen = length(velUv * texSize);
    let halfN = select(select(8, 12, velTexLen > 18.0), 16, velTexLen > 45.0);
    let totalTaps = f32(halfN * 2 + 1);
    let velStepTex = (velTexLen * 1.04) / max(f32(halfN * 2), 1.0);
    let bokehStepTex = select(
      0.0,
      sqrt(3.14159265 * max(radTexel.x * radTexel.y, 1.0) / totalTaps),
      totalBlurPx >= 0.35
    );
    let tapLod = clamp(log2(max(max(velStepTex * 1.05, bokehStepTex * 0.9), 1.0)), 0.0, maxMip);
    let noise2 = fract(noise * 1.61803399 + 0.38196601);

    var acc = vec4<f32>(0.0);
    var wSum = 0.0;
    for (var i: i32 = -halfN; i <= halfN; i = i + 1) {
      let f = (f32(i) + (noise - 0.5)) / f32(halfN);
      let af = abs(f);
      if (af >= 1.0) {
        continue;
      }
      let w = exp(-3.5 * f * f) * (1.0 - smoothstep(0.68, 1.0, af));
      var tapUv = inp.uv - velUv * f * 0.52;
      if (totalBlurPx >= 0.35) {
        // Decoupled R2 quasi-random 2D disc offset (uniform & centered at every velocity index i)
        let k = f32(i + halfN);
        let u1 = fract(0.5 + k * 0.7548776662 + noise);
        let u2 = fract(0.5 + k * 0.5698402910 + noise2);
        let rN = sqrt(u1);
        let th = u2 * 6.283185307;
        tapUv = tapUv + vec2<f32>(cos(th), sin(th)) * radUv * rN;
      }
      acc = acc + sampleQuadTap(tapUv, tapLod, preLinear, toLinear, emissiveGain, layerOpacity) * w;
      wSum = wSum + w;
    }
    outPremul = acc / max(wSum, 1e-5);
  } else {
    // Mipmap-prefiltered 20–32-tap Vogel-spiral circular optical bokeh in linear HDR
    let taps = select(20, 32, totalBlurPx > 3.5);
    let invTaps = 1.0 / f32(taps);
    let tapSpacingTex = sqrt(3.14159265 * max(radTexel.x * radTexel.y, 1.0) * invTaps);
    let tapLod = clamp(log2(max(tapSpacingTex * 0.9, 1.0)), 0.0, maxMip);

    let centerW = mix(1.0, 0.0, smoothstep(0.5, 3.0, totalBlurPx));
    var acc = vec4<f32>(0.0);
    var wSum = 0.0;
    if (centerW > 0.001) {
      let centerTap = sampleQuadTap(inp.uv, min(tapLod, 0.5), preLinear, toLinear, emissiveGain, layerOpacity);
      acc = centerTap * centerW;
      wSum = centerW;
    }

    let baseAng = noise * 6.283185307;
    for (var k: i32 = 0; k < taps; k = k + 1) {
      let fk = f32(k);
      let rN = sqrt((fk + 0.5) * invTaps);
      let th = fk * 2.39996323 + baseAng;
      let tapUv = inp.uv + vec2<f32>(cos(th), sin(th)) * (radUv * rN);
      let tap = sampleQuadTap(tapUv, tapLod, preLinear, toLinear, emissiveGain, layerOpacity);
      let lum = min(2.5, dot(max(tap.rgb, vec3<f32>(0.0)), vec3<f32>(0.2126, 0.7152, 0.0722)));
      let w = 1.0 + lum * 0.25;
      acc = acc + tap * w;
      wSum = wSum + w;
    }
    outPremul = acc / max(wSum, 1e-5);
  }

  let passMode = q.u12.w;
  if (passMode > 1.5) {
    // Pass 2 of continuous HDR screen blend: additive HDR excess strictly above 1.0
    let excess = max(outPremul.rgb - vec3<f32>(1.0), vec3<f32>(0.0));
    if (max(excess.r, max(excess.g, excess.b)) <= 0.0005) {
      discard;
    }
    return vec4<f32>(excess, 0.0);
  }
  if (passMode > 0.5) {
    // Pass 1 of continuous HDR screen blend: clamped SDR [0..1]
    let clampedRgb = clamp(outPremul.rgb, vec3<f32>(0.0), vec3<f32>(1.0));
    if (max(clampedRgb.r, max(clampedRgb.g, clampedRgb.b)) <= 0.0005 && outPremul.a <= 0.001) {
      discard;
    }
    return vec4<f32>(clampedRgb, clamp(outPremul.a, 0.0, 1.0));
  }

  if (outPremul.a <= 0.001 && max(outPremul.rgb.r, max(outPremul.rgb.g, outPremul.rgb.b)) <= 0.0005) {
    discard;
  }
  return outPremul;
}
`;

export interface LayerBounds2D {
  x: number;
  y: number;
  w: number;
  h: number;
}

const FONT_STACKS_MEASURE: Record<'sans' | 'mono' | 'rounded', string> = {
  sans: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", system-ui, sans-serif',
  rounded: 'ui-rounded, "SF Pro Rounded", -apple-system, BlinkMacSystemFont, system-ui, sans-serif',
  mono: 'ui-monospace, "SF Mono", Menlo, Monaco, Consolas, monospace',
};

let sharedMeasureCtx: CanvasRenderingContext2D | null | undefined;

function getMeasureCtx(): CanvasRenderingContext2D | null {
  if (sharedMeasureCtx !== undefined) return sharedMeasureCtx;
  if (typeof document === 'undefined') {
    sharedMeasureCtx = null;
    return null;
  }
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 4;
  sharedMeasureCtx = c.getContext('2d');
  return sharedMeasureCtx;
}

function buildMeasureFont(
  size: number,
  weight: number | string = 600,
  family: string = 'sans',
  sceneFontFamily?: string
): string {
  if (family === 'sans') {
    if (sceneFontFamily) {
      return `${weight} ${size}px ${sceneFontFamily}, ${FONT_STACKS_MEASURE.sans}`;
    }
    return `${weight} ${size}px ${FONT_STACKS_MEASURE.sans}`;
  }
  if (family === 'mono' || family === 'rounded') {
    return `${weight} ${size}px ${FONT_STACKS_MEASURE[family]}`;
  }
  if (family === 'pixel') {
    return `${weight} ${size}px ${FONT_STACKS_MEASURE.mono}`;
  }
  return `${weight} ${size}px ${family}`;
}

function measureTextLineWidth(
  text: string,
  fontSize: number,
  fontWeight: number | string = 600,
  fontFamily: string = 'sans',
  letterSpacing = 0,
  sceneFontFamily?: string
): number {
  if (!text) return 0;
  if (fontFamily === 'pixel') {
    return measurePixelBitmapText(text, fontSize, letterSpacing) + Math.max(2, fontSize / 7);
  }
  const ctx = getMeasureCtx();
  if (ctx && typeof ctx.measureText === 'function') {
    ctx.font = buildMeasureFont(fontSize, fontWeight, fontFamily, sceneFontFamily);
    if (Math.abs(letterSpacing) < 0.05) {
      return ctx.measureText(text).width;
    }
    const chars = [...text];
    let w = 0;
    for (const ch of chars) w += ctx.measureText(ch).width;
    return w + letterSpacing * Math.max(0, chars.length - 1);
  }
  return text.length * (fontSize * 0.66 + Math.abs(letterSpacing));
}

function computeLayer2DPivot(layer: Layer, t: number, sx: number, sy: number, rotDeg: number): [number, number] {
  const ax = layer.anchorX ?? 0;
  const ay = layer.anchorY ?? 0;
  if ((ax !== 0 || ay !== 0) && (rotDeg !== 0 || sx !== 1 || sy !== 1)) {
    const lw =
      'width' in layer
        ? evalAnimatable(layer.width as number, t, 0)
        : evalAnimatable(layer.clipRect?.width, t, 0);
    const lh =
      'height' in layer
        ? evalAnimatable(layer.height as number, t, 0)
        : evalAnimatable(layer.clipRect?.height, t, 0);
    return [lw * ax, lh * ay];
  }
  return [0, 0];
}

/**
 * Returns true if a top-level world layer should be promoted to a hardware WebGPU 3D/optical quad.
 * Photoshop-style blend modes without native hardware equations (`overlay`, `soft-light`) remain on
 * Canvas 2D so exact compositing parity is preserved.
 */
export function needsGpuLayerPass(layer: Layer, t: number, cam: CameraState): boolean {
  if (layer.fixed) return false;
  if (layer.blendMode === 'overlay' || layer.blendMode === 'soft-light') return false;
  if (Math.abs(evalAnimatable(layer.z, t, 0)) > 0.01) return true;
  if (Math.abs(evalAnimatable(layer.rotateX, t, 0)) > 0.01) return true;
  if (Math.abs(evalAnimatable(layer.rotateY, t, 0)) > 0.01) return true;
  if (evalAnimatable(layer.emissive, t, 0) > 0.01) return true;
  if ((layer.motionBlur ?? 0) > 0.01) return true;
  if (layer.blurMask) {
    const bm = layer.blurMask;
    if ((bm.left ?? 0) > 0.5 || (bm.right ?? 0) > 0.5 || (bm.top ?? 0) > 0.5 || (bm.bottom ?? 0) > 0.5) {
      return true;
    }
  }
  if ((cam.aperture ?? 0) > 0.001) return true;
  return false;
}

/**
 * Computes conservative local content bounds `(x, y, w, h)` for any layer in its own local space.
 * Uses real Canvas 2D font metrics when available and transforms all 4 corners of rotated/anchored
 * children inside `group` and `stack` containers so nothing clips during GPU quad rasterization.
 */
export function measureLayerLocalBounds(
  layer: Layer,
  t: number,
  sceneW: number,
  sceneH: number,
  sceneFontFamily?: string
): LayerBounds2D {
  if (layer.clipRect) {
    return {
      x: evalAnimatable(layer.clipRect.x, t, 0),
      y: evalAnimatable(layer.clipRect.y, t, 0),
      w: Math.max(8, evalAnimatable(layer.clipRect.width, t, sceneW)),
      h: Math.max(8, evalAnimatable(layer.clipRect.height, t, sceneH)),
    };
  }

  switch (layer.type) {
    case 'card':
    case 'rect':
    case 'gradient':
      return {
        x: 0,
        y: 0,
        w: Math.max(8, evalAnimatable(layer.width, t, 200)),
        h: Math.max(8, evalAnimatable(layer.height, t, 120)),
      };
    case 'html':
    case 'code':
    case 'wipe':
    case 'sparkline':
    case 'barChart':
      return { x: 0, y: 0, w: Math.max(8, layer.width), h: Math.max(8, layer.height) };
    case 'media':
      return {
        x: 0,
        y: 0,
        w: Math.max(8, layer.width),
        h: Math.max(8, layer.height + (layer.chromeTitle ? 34 : 0)),
      };
    case 'circle': {
      const r = Math.max(2, evalAnimatable(layer.radius, t, 16));
      const glow = Math.max(0, evalAnimatable(layer.glow, t, 0));
      const ext = r * (1 + (layer.softEdge ?? 0) * 0.6) + glow * 2.25 + (layer.strokeWidth ?? 0) + 6;
      return { x: -ext, y: -ext, w: ext * 2, h: ext * 2 };
    }
    case 'progressRing': {
      const ext = layer.radius + layer.thickness + 8;
      return { x: -ext, y: -ext, w: ext * 2, h: ext * 2 };
    }
    case 'field': {
      if (layer.layout === 'sphere' || layer.layout === 'ring') {
        const r = Math.max(12, evalAnimatable(layer.radius, t, 140)) * 1.45 + (layer.glow ?? 0);
        return { x: -r, y: -r, w: r * 2, h: r * 2 };
      }
      const w =
        Math.max(32, evalAnimatable(layer.width, t, 800)) + (layer.itemWidth ?? 16) * 4 + (layer.glow ?? 0) * 2;
      const h = Math.max(32, evalAnimatable(layer.height, t, 180)) * 1.5 + (layer.glow ?? 0) * 2;
      return { x: -w * 0.5, y: -h * 0.5, w, h };
    }
    case 'text': {
      const fullText =
        layer.spans && layer.spans.length > 0 ? layer.spans.map((s) => s.text).join('') : layer.text;
      const lines = fullText.split('\n');
      const fs = Math.max(8, layer.fontSize);
      const lh = (layer.lineHeight ?? 1.24) * fs;
      const ls = layer.letterSpacing ?? 0;
      const weight = layer.fontWeight ?? 600;
      const family = layer.fontFamily ?? 'sans';

      let measuredMaxW = 0;
      if (layer.spans && layer.spans.length > 0) {
        let curLineW = 0;
        for (const sp of layer.spans) {
          const spParts = sp.text.split('\n');
          for (let pi = 0; pi < spParts.length; pi++) {
            curLineW += measureTextLineWidth(
              spParts[pi],
              fs,
              sp.fontWeight ?? weight,
              family,
              ls,
              sceneFontFamily
            );
            if (pi < spParts.length - 1) {
              if (curLineW > measuredMaxW) measuredMaxW = curLineW;
              curLineW = 0;
            }
          }
        }
        if (curLineW > measuredMaxW) measuredMaxW = curLineW;
      } else {
        for (const ln of lines) {
          const w = measureTextLineWidth(ln, fs, weight, family, ls, sceneFontFamily);
          if (w > measuredMaxW) measuredMaxW = w;
        }
      }

      const glowPad = layer.glow ? Math.max(0, layer.glow) * 2.2 : 0;
      const staggerExtraY =
        layer.stagger && layer.stagger !== 'none'
          ? Math.abs(layer.staggerOffsetY ?? fs * 0.42)
          : 0;

      const rawW = layer.maxWidth
        ? Math.max(layer.maxWidth + fs * 0.5, Math.min(measuredMaxW + fs * 0.4, layer.maxWidth + fs * 0.8))
        : Math.max(fs * 1.5, measuredMaxW + fs * 0.8);
      const estLines = layer.maxWidth
        ? Math.max(lines.length, Math.ceil(measuredMaxW / Math.max(fs, layer.maxWidth)) + lines.length)
        : lines.length;
      const rawH = estLines * lh + fs * 0.9 + staggerExtraY;

      const align = layer.align ?? 'left';
      const baseline = layer.baseline ?? 'top';
      const baseX = align === 'center' ? -rawW * 0.5 : align === 'right' ? -rawW : -fs * 0.25;
      const baseY =
        baseline === 'middle'
          ? -rawH * 0.5
          : baseline === 'alphabetic'
            ? -fs * 1.15
            : -fs * 0.25;

      return {
        x: baseX - glowPad,
        y: baseY - glowPad,
        w: rawW + glowPad * 2,
        h: rawH + glowPad * 2,
      };
    }
    case 'counter': {
      const fs = Math.max(8, layer.fontSize);
      const val = evalAnimatable(layer.value, t, 0);
      const decimals = layer.decimals ?? 0;
      const formatted = val.toLocaleString('en-US', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      });
      const text = `${layer.prefix ?? ''}${formatted}${layer.suffix ?? ''}`;
      const ls = layer.letterSpacing ?? -fs * 0.03;
      const measuredW = measureTextLineWidth(
        text,
        fs,
        layer.fontWeight ?? 700,
        layer.fontFamily ?? 'sans',
        ls,
        sceneFontFamily
      );
      const estW = Math.max(fs * 2.5, measuredW + fs * 0.9);
      const estH = fs * 1.6;
      const align = layer.align ?? 'left';
      const x = align === 'center' ? -estW * 0.5 : align === 'right' ? -estW : -fs * 0.2;
      return { x, y: -fs * 0.2, w: estW, h: estH };
    }
    case 'badge': {
      const fs = layer.fontSize ?? 13;
      const px = layer.paddingX ?? 12;
      const py = layer.paddingY ?? 6;
      const dotSpace = layer.dotColor ? 14 : 0;
      const tw = measureTextLineWidth(layer.text, fs, layer.fontWeight ?? 600, 'sans', 0, sceneFontFamily);
      const w = px * 2 + tw + dotSpace + 10;
      const h = fs + py * 2 + 8;
      return { x: -4, y: -4, w, h };
    }
    case 'callout': {
      const chars = Math.max(layer.text.length, layer.subtext?.length ?? 0);
      return { x: -16, y: -16, w: Math.max(140, chars * 10 + 64), h: layer.subtext ? 92 : 68 };
    }
    case 'keycap':
      return { x: -8, y: -8, w: Math.max(64, layer.keys.length * 64 + 24), h: 56 };
    case 'path': {
      if (layer.points && layer.points.length > 0) {
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const [px, py] of layer.points) {
          if (px < minX) minX = px;
          if (py < minY) minY = py;
          if (px > maxX) maxX = px;
          if (py > maxY) maxY = py;
        }
        const pad =
          (layer.strokeWidth ?? 3) * 2 + (layer.arrowSize ?? 10) + (layer.pulseRadius ?? 6) * 2 + 8;
        return {
          x: minX - pad,
          y: minY - pad,
          w: Math.max(16, maxX - minX + pad * 2),
          h: Math.max(16, maxY - minY + pad * 2),
        };
      }
      return { x: 0, y: 0, w: sceneW, h: sceneH };
    }
    case 'group':
    case 'stack': {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      const isStack = layer.type === 'stack';
      const dir = isStack ? (layer.direction ?? 'column') : 'column';
      const gap = isStack ? (layer.gap ?? 16) : 0;
      const pad = isStack ? (layer.padding ?? 0) : 0;
      let stackOff = pad;

      for (const ch of layer.children) {
        const cb = measureLayerLocalBounds(ch, t, sceneW, sceneH, sceneFontFamily);
        const childShadowPad =
          'shadow' in ch && ch.shadow
            ? Math.max(0, ch.shadow.blur) * 1.6 + Math.abs(ch.shadow.offsetY ?? 0)
            : 0;
        const childBlurPad = Math.max(0, evalAnimatable(ch.blur, t, 0)) * 2.5;
        const childPad = Math.max(childShadowPad, childBlurPad);
        const bx0 = cb.x - childPad;
        const by0 = cb.y - childPad;
        const bx1 = cb.x + cb.w + childPad;
        const by1 = cb.y + cb.h + childPad;

        const cx =
          evalAnimatable(ch.x, t, 0) + (isStack && dir === 'row' ? stackOff : isStack ? pad : 0);
        const cy =
          evalAnimatable(ch.y, t, 0) + (isStack && dir === 'column' ? stackOff : isStack ? pad : 0);
        const cs = evalAnimatable(ch.scale, t, 1);
        const csx = ch.scaleX !== undefined ? evalAnimatable(ch.scaleX, t, 1) : cs;
        const csy = ch.scaleY !== undefined ? evalAnimatable(ch.scaleY, t, 1) : cs;
        const cRotDeg = evalAnimatable(ch.rotate, t, 0);
        const cRotRad = (cRotDeg * Math.PI) / 180;
        const cosC = Math.cos(cRotRad);
        const sinC = Math.sin(cRotRad);
        const [cPivX, cPivY] = computeLayer2DPivot(ch, t, csx, csy, cRotDeg);

        const corners: Array<[number, number]> = [
          [bx0, by0],
          [bx1, by0],
          [bx1, by1],
          [bx0, by1],
        ];
        for (const [px, py] of corners) {
          const sxp = (px - cPivX) * csx;
          const syp = (py - cPivY) * csy;
          const wx = cx + cPivX + (sxp * cosC - syp * sinC);
          const wy = cy + cPivY + (sxp * sinC + syp * cosC);
          if (wx < minX) minX = wx;
          if (wy < minY) minY = wy;
          if (wx > maxX) maxX = wx;
          if (wy > maxY) maxY = wy;
        }
        if (isStack) {
          stackOff += (dir === 'row' ? cb.w : cb.h) + gap;
        }
      }
      if (Number.isFinite(minX) && Number.isFinite(minY)) {
        return {
          x: minX,
          y: minY,
          w: Math.max(16, maxX - minX),
          h: Math.max(16, maxY - minY),
        };
      }
      return { x: 0, y: 0, w: sceneW, h: sceneH };
    }
    default: {
      const lx = evalAnimatable(layer.x, t, 0);
      const ly = evalAnimatable(layer.y, t, 0);
      return { x: -lx, y: -ly, w: sceneW, h: sceneH };
    }
  }
}

export interface QuadSlot {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  uploadTex: any;
  uploadView: any;
  uniformBuffer: any;
  uniformBufferExcess: any;
  rawBindGroup: any;
  rawBindGroupExcess: any;
  texW: number;
  texH: number;
  // Lazy mipmap chain (only allocated when this slot renders blurred/moving quads)
  mipTex: any | null;
  mipFormat: StageTextureFormat | null;
  mipCount: number;
  mipFullView: any | null;
  mipLevelViews: any[];
  convertUniformBuffer: any | null;
  convertBindGroup: any | null;
  downBindGroups: any[];
  mipBindGroup: any | null;
  mipBindGroupExcess: any | null;
}

export interface PreparedGpuQuad {
  slotIdx: number;
  blendMode: string;
  emissive: number;
  hdrLinear: boolean;
  useMips: boolean;
  mipFormat: StageTextureFormat;
}

export class GpuLayerEngine {
  private readonly device: any;
  private readonly quadShaderModule: any;
  private readonly convertShaderModule: any;
  private readonly downShaderModule: any;
  private readonly quadBindGroupLayout: any;
  private readonly quadPipelineLayout: any;
  private readonly convertBindGroupLayout: any;
  private readonly convertPipelineLayout: any;
  private readonly downBindGroupLayout: any;
  private readonly downPipelineLayout: any;
  private readonly sampler: any;
  private readonly quadPipelines = new Map<string, any>();
  private readonly convertPipelines = new Map<StageTextureFormat, any>();
  private readonly downPipelines = new Map<StageTextureFormat, any>();
  private readonly slots: QuadSlot[] = [];

  constructor(device: any) {
    this.device = device;
    this.quadShaderModule = device.createShaderModule({ code: QUAD_WGSL });
    this.convertShaderModule = device.createShaderModule({ code: MIP_CONVERT_WGSL });
    this.downShaderModule = device.createShaderModule({ code: MIP_DOWN_WGSL });

    this.quadBindGroupLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 0x2, sampler: { type: 'filtering' } },
        { binding: 1, visibility: 0x2, texture: { sampleType: 'float' } },
        { binding: 2, visibility: 0x1 | 0x2, buffer: { type: 'uniform', minBindingSize: UNIFORM_BYTES } },
      ],
    });
    this.quadPipelineLayout = device.createPipelineLayout({
      bindGroupLayouts: [this.quadBindGroupLayout],
    });

    this.convertBindGroupLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 0x2, sampler: { type: 'filtering' } },
        { binding: 1, visibility: 0x2, texture: { sampleType: 'float' } },
        { binding: 2, visibility: 0x2, buffer: { type: 'uniform', minBindingSize: CONVERT_UNIFORM_BYTES } },
      ],
    });
    this.convertPipelineLayout = device.createPipelineLayout({
      bindGroupLayouts: [this.convertBindGroupLayout],
    });

    this.downBindGroupLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 0x2, sampler: { type: 'filtering' } },
        { binding: 1, visibility: 0x2, texture: { sampleType: 'float' } },
      ],
    });
    this.downPipelineLayout = device.createPipelineLayout({
      bindGroupLayouts: [this.downBindGroupLayout],
    });

    this.sampler = device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });
  }

  private getQuadPipeline(targetFormat: StageTextureFormat, effMode: string): any {
    const key = `${targetFormat}:${effMode}`;
    let pipe = this.quadPipelines.get(key);
    if (!pipe) {
      let blend: any;
      if (effMode === 'lighter') {
        blend = {
          color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
          alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
        };
      } else if (effMode === 'screen') {
        blend = {
          color: { srcFactor: 'one', dstFactor: 'one-minus-src', operation: 'add' },
          alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
        };
      } else if (effMode === 'multiply') {
        blend = {
          color: { srcFactor: 'dst', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
        };
      } else {
        blend = {
          color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
        };
      }

      pipe = this.device.createRenderPipeline({
        layout: this.quadPipelineLayout,
        vertex: { module: this.quadShaderModule, entryPoint: 'vs_quad' },
        fragment: {
          module: this.quadShaderModule,
          entryPoint: 'fs_quad',
          targets: [{ format: targetFormat, blend }],
        },
        primitive: { topology: 'triangle-list' },
      });
      this.quadPipelines.set(key, pipe);
    }
    return pipe;
  }

  private getConvertPipeline(format: StageTextureFormat): any {
    let pipe = this.convertPipelines.get(format);
    if (!pipe) {
      pipe = this.device.createRenderPipeline({
        layout: this.convertPipelineLayout,
        vertex: { module: this.convertShaderModule, entryPoint: 'vs_full' },
        fragment: {
          module: this.convertShaderModule,
          entryPoint: 'fs_mip_convert',
          targets: [{ format }],
        },
        primitive: { topology: 'triangle-list' },
      });
      this.convertPipelines.set(format, pipe);
    }
    return pipe;
  }

  private getDownPipeline(format: StageTextureFormat): any {
    let pipe = this.downPipelines.get(format);
    if (!pipe) {
      pipe = this.device.createRenderPipeline({
        layout: this.downPipelineLayout,
        vertex: { module: this.downShaderModule, entryPoint: 'vs_full' },
        fragment: {
          module: this.downShaderModule,
          entryPoint: 'fs_mip_down',
          targets: [{ format }],
        },
        primitive: { topology: 'triangle-list' },
      });
      this.downPipelines.set(format, pipe);
    }
    return pipe;
  }

  private destroySlotMips(slot: QuadSlot): void {
    if (slot.mipTex) {
      try {
        slot.mipTex.destroy();
      } catch {
        // ignore
      }
    }
    slot.mipTex = null;
    slot.mipFormat = null;
    slot.mipCount = 1;
    slot.mipFullView = null;
    slot.mipLevelViews = [];
    slot.convertBindGroup = null;
    slot.downBindGroups = [];
    slot.mipBindGroup = null;
    slot.mipBindGroupExcess = null;
  }

  private ensureSlot(slotIdx: number, texW: number, texH: number): QuadSlot | null {
    while (this.slots.length <= slotIdx) {
      this.slots.push(null as unknown as QuadSlot);
    }
    let slot = this.slots[slotIdx];
    if (slot && slot.texW === texW && slot.texH === texH) {
      return slot;
    }

    const canvas = slot?.canvas ?? document.createElement('canvas');
    canvas.width = texW;
    canvas.height = texH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    if (slot) {
      this.destroySlotMips(slot);
      try {
        slot.uploadTex?.destroy();
      } catch {
        // ignore
      }
    }

    const uniformBuffer =
      slot?.uniformBuffer ??
      this.device.createBuffer({
        size: UNIFORM_BYTES,
        usage: 0x0040 | 0x0008,
      });
    const uniformBufferExcess =
      slot?.uniformBufferExcess ??
      this.device.createBuffer({
        size: UNIFORM_BYTES,
        usage: 0x0040 | 0x0008,
      });
    const convertUniformBuffer =
      slot?.convertUniformBuffer ??
      this.device.createBuffer({
        size: CONVERT_UNIFORM_BYTES,
        usage: 0x0040 | 0x0008,
      });

    const uploadTex = this.device.createTexture({
      size: [texW, texH, 1],
      format: 'rgba8unorm',
      usage: 0x04 | 0x02 | 0x10,
    });
    const uploadView = uploadTex.createView();
    const rawBindGroup = this.device.createBindGroup({
      layout: this.quadBindGroupLayout,
      entries: [
        { binding: 0, resource: this.sampler },
        { binding: 1, resource: uploadView },
        { binding: 2, resource: { buffer: uniformBuffer } },
      ],
    });
    const rawBindGroupExcess = this.device.createBindGroup({
      layout: this.quadBindGroupLayout,
      entries: [
        { binding: 0, resource: this.sampler },
        { binding: 1, resource: uploadView },
        { binding: 2, resource: { buffer: uniformBufferExcess } },
      ],
    });

    slot = {
      canvas,
      ctx,
      uploadTex,
      uploadView,
      uniformBuffer,
      uniformBufferExcess,
      rawBindGroup,
      rawBindGroupExcess,
      texW,
      texH,
      mipTex: null,
      mipFormat: null,
      mipCount: 1,
      mipFullView: null,
      mipLevelViews: [],
      convertUniformBuffer,
      convertBindGroup: null,
      downBindGroups: [],
      mipBindGroup: null,
      mipBindGroupExcess: null,
    };
    this.slots[slotIdx] = slot;
    return slot;
  }

  private ensureSlotMips(slot: QuadSlot, format: StageTextureFormat): number {
    const desiredMips = Math.min(
      MAX_MIP_LEVELS,
      Math.max(1, Math.floor(Math.log2(Math.max(slot.texW, slot.texH))) + 1)
    );
    if (desiredMips <= 1) return 1;
    if (slot.mipTex && slot.mipFormat === format && slot.mipCount === desiredMips) {
      return desiredMips;
    }

    this.destroySlotMips(slot);
    const mipTex = this.device.createTexture({
      size: [slot.texW, slot.texH, 1],
      format,
      mipLevelCount: desiredMips,
      usage: 0x04 | 0x10,
    });
    const mipFullView = mipTex.createView({ baseMipLevel: 0, mipLevelCount: desiredMips });
    const mipLevelViews: any[] = [];
    for (let m = 0; m < desiredMips; m++) {
      mipLevelViews.push(mipTex.createView({ baseMipLevel: m, mipLevelCount: 1 }));
    }
    const convertBindGroup = this.device.createBindGroup({
      layout: this.convertBindGroupLayout,
      entries: [
        { binding: 0, resource: this.sampler },
        { binding: 1, resource: slot.uploadView },
        { binding: 2, resource: { buffer: slot.convertUniformBuffer } },
      ],
    });
    const downBindGroups: any[] = [];
    for (let m = 1; m < desiredMips; m++) {
      downBindGroups.push(
        this.device.createBindGroup({
          layout: this.downBindGroupLayout,
          entries: [
            { binding: 0, resource: this.sampler },
            { binding: 1, resource: mipLevelViews[m - 1] },
          ],
        })
      );
    }
    const mipBindGroup = this.device.createBindGroup({
      layout: this.quadBindGroupLayout,
      entries: [
        { binding: 0, resource: this.sampler },
        { binding: 1, resource: mipFullView },
        { binding: 2, resource: { buffer: slot.uniformBuffer } },
      ],
    });
    const mipBindGroupExcess = this.device.createBindGroup({
      layout: this.quadBindGroupLayout,
      entries: [
        { binding: 0, resource: this.sampler },
        { binding: 1, resource: mipFullView },
        { binding: 2, resource: { buffer: slot.uniformBufferExcess } },
      ],
    });

    slot.mipTex = mipTex;
    slot.mipFormat = format;
    slot.mipCount = desiredMips;
    slot.mipFullView = mipFullView;
    slot.mipLevelViews = mipLevelViews;
    slot.convertBindGroup = convertBindGroup;
    slot.downBindGroups = downBindGroups;
    slot.mipBindGroup = mipBindGroup;
    slot.mipBindGroupExcess = mipBindGroupExcess;
    return desiredMips;
  }

  /**
   * Rasterizes a single world layer into pooled offscreen slot `slotIdx`, uploads its RGBA8
   * staging texture, and writes its 3D/optical uniforms before command buffer submission.
   */
  prepareQuad(
    slotIdx: number,
    scene: MotionScene,
    layer: Layer,
    tSec: number,
    cam: CameraState,
    stageScale: number,
    frameIndex: number,
    hdrLinear: boolean,
    rasterizeLocal: (ctx: CanvasRenderingContext2D, originX: number, originY: number, scale: number) => void
  ): PreparedGpuQuad | null {
    const opacity = clamp(evalAnimatable(layer.opacity, tSec, 1), 0, 1);
    if (opacity <= 0.002) return null;

    const bounds = measureLayerLocalBounds(layer, tSec, scene.width, scene.height, scene.fontFamily);
    const lx = evalAnimatable(layer.x, tSec, 0);
    const ly = evalAnimatable(layer.y, tSec, 0);
    const lz = evalAnimatable(layer.z, tSec, 0);
    const s = evalAnimatable(layer.scale, tSec, 1);
    const sx = layer.scaleX !== undefined ? evalAnimatable(layer.scaleX, tSec, 1) : s;
    const sy = layer.scaleY !== undefined ? evalAnimatable(layer.scaleY, tSec, 1) : s;
    const rotDeg = evalAnimatable(layer.rotate, tSec, 0);
    const rotRad = (rotDeg * Math.PI) / 180;
    const cosRz = Math.cos(rotRad);
    const sinRz = Math.sin(rotRad);

    const rxDeg = evalAnimatable(layer.rotateX, tSec, 0);
    const ryDeg = evalAnimatable(layer.rotateY, tSec, 0);
    const rxRad = (rxDeg * Math.PI) / 180;
    const ryRad = (ryDeg * Math.PI) / 180;
    const persp = Math.max(200, layer.perspective ?? 1200);

    // Exact 2D transform pivot matching renderer2d.ts
    const [pivot2dX, pivot2dY] = computeLayer2DPivot(layer, tSec, sx, sy, rotDeg);

    // 3D tilt pivot defaults to layer center (0.5, 0.5) unless anchorX/anchorY is explicitly pinned
    const tiltAx = layer.anchorX ?? 0.5;
    const tiltAy = layer.anchorY ?? 0.5;
    const localTiltX = bounds.x + bounds.w * tiltAx;
    const localTiltY = bounds.y + bounds.h * tiltAy;
    const tsx = (localTiltX - pivot2dX) * sx;
    const tsy = (localTiltY - pivot2dY) * sy;
    const worldTiltCenterX = lx + pivot2dX + (tsx * cosRz - tsy * sinRz);
    const worldTiltCenterY = ly + pivot2dY + (tsx * sinRz + tsy * cosRz);

    // Behind-camera guard: skip quads completely behind the camera near plane so vertices never fold
    const cosX = Math.cos(rxRad);
    const sinX = Math.sin(rxRad);
    const cosY = Math.cos(ryRad);
    const sinY = Math.sin(ryRad);
    const testCorners: Array<[number, number]> = [
      [bounds.x, bounds.y],
      [bounds.x + bounds.w, bounds.y],
      [bounds.x + bounds.w, bounds.y + bounds.h],
      [bounds.x, bounds.y + bounds.h],
    ];
    let maxViewDepth = -Infinity;
    for (const [cx, cy] of testCorners) {
      const scx = (cx - pivot2dX) * sx;
      const scy = (cy - pivot2dY) * sy;
      const w2x = lx + pivot2dX + (scx * cosRz - scy * sinRz);
      const w2y = ly + pivot2dY + (scx * sinRz + scy * cosRz);
      const rx = w2x - worldTiltCenterX;
      const ry = w2y - worldTiltCenterY;
      const z1 = -rx * sinY;
      const z2 = ry * sinX + z1 * cosX;
      const vd = persp - (lz + z2);
      if (vd > maxViewDepth) maxViewDepth = vd;
    }
    if (maxViewDepth <= 40) return null;

    const emissive = clamp(evalAnimatable(layer.emissive, tSec, 0), 0, 8.0);
    const emissiveGain = hdrLinear ? 1.0 + emissive : 1.0;
    const layerBlurPx = Math.max(0, evalAnimatable(layer.blur, tSec, 0));
    const bm = layer.blurMask;
    const bmLeft = Math.max(0, bm?.left ?? 0);
    const bmRight = Math.max(0, bm?.right ?? 0);
    const bmTop = Math.max(0, bm?.top ?? 0);
    const bmBottom = Math.max(0, bm?.bottom ?? 0);
    const bmBlur =
      bmLeft > 0.5 || bmRight > 0.5 || bmTop > 0.5 || bmBottom > 0.5 ? Math.max(0, bm?.blur ?? 10) : 0;

    // Analytical centered velocity for true GPU per-layer velocity motion blur (supports scaleX/scaleY/rotate)
    let velLocalDx = 0;
    let velLocalDy = 0;
    let velScaleDeltaX = 0;
    let velScaleDeltaY = 0;
    let velRotDelta = 0;
    if (layer.motionBlur && layer.motionBlur > 0.01) {
      const from = layer.from ?? 0;
      const to = layer.to ?? scene.duration;
      const dt = 1 / 240;
      const t0 = Math.max(from, tSec - dt);
      const t1 = Math.min(to, tSec + dt);
      const span = Math.max(1e-5, t1 - t0);
      const shutterSec = clamp(layer.motionBlur, 0, 1.5) / 30;
      const wx = ((evalAnimatable(layer.x, t1, 0) - evalAnimatable(layer.x, t0, 0)) / span) * shutterSec;
      const wy = ((evalAnimatable(layer.y, t1, 0) - evalAnimatable(layer.y, t0, 0)) / span) * shutterSec;
      const invSx = Math.abs(sx) > 0.05 ? 1 / sx : 1;
      const invSy = Math.abs(sy) > 0.05 ? 1 / sy : 1;
      velLocalDx = (wx * cosRz + wy * sinRz) * invSx;
      velLocalDy = (-wx * sinRz + wy * cosRz) * invSy;
      const s0 = evalAnimatable(layer.scale, t0, 1);
      const s1 = evalAnimatable(layer.scale, t1, 1);
      const sx0 = layer.scaleX !== undefined ? evalAnimatable(layer.scaleX, t0, 1) : s0;
      const sx1 = layer.scaleX !== undefined ? evalAnimatable(layer.scaleX, t1, 1) : s1;
      const sy0 = layer.scaleY !== undefined ? evalAnimatable(layer.scaleY, t0, 1) : s0;
      const sy1 = layer.scaleY !== undefined ? evalAnimatable(layer.scaleY, t1, 1) : s1;
      velScaleDeltaX = ((sx1 - sx0) / span / Math.max(0.05, Math.abs(sx))) * shutterSec;
      velScaleDeltaY = ((sy1 - sy0) / span / Math.max(0.05, Math.abs(sy))) * shutterSec;
      const r0 = evalAnimatable(layer.rotate, t0, 0);
      const r1 = evalAnimatable(layer.rotate, t1, 0);
      velRotDelta = (((r1 - r0) * Math.PI) / 180 / span) * shutterSec;
    }

    // Generous optical padding scaled properly from scene pixels into layer-local space (capped at 512px)
    const shadowBlur =
      'shadow' in layer && layer.shadow
        ? Math.max(0, layer.shadow.blur) * 1.8 + Math.abs(layer.shadow.offsetY ?? 0)
        : 0;
    const maxTiltZ =
      (Math.abs(sinY) * bounds.w * Math.abs(sx) + Math.abs(sinX) * bounds.h * Math.abs(sy)) * 0.5;
    const maxCoc = (Math.abs(lz - cam.focusDistance) + maxTiltZ) * cam.aperture * 0.015;
    const maxSceneBlur = maxCoc + bmBlur + layerBlurPx;
    const invAbsSx = 1 / Math.max(0.05, Math.abs(sx));
    const invAbsSy = 1 / Math.max(0.05, Math.abs(sy));
    const opticalPadX = Math.min(256, Math.max(24, shadowBlur, maxSceneBlur * 1.6 * invAbsSx + 16));
    const opticalPadY = Math.min(256, Math.max(24, shadowBlur, maxSceneBlur * 1.6 * invAbsSy + 16));
    const padX = Math.ceil(clamp(opticalPadX + Math.abs(velLocalDx) * 0.62, 24, 512));
    const padY = Math.ceil(clamp(opticalPadY + Math.abs(velLocalDy) * 0.62, 24, 512));

    const quadMinX = bounds.x - padX;
    const quadMinY = bounds.y - padY;
    const rawQuadW = Math.max(16, bounds.w + padX * 2);
    const rawQuadH = Math.max(16, bounds.h + padY * 2);

    const effScale = clamp(
      stageScale * Math.max(1, cam.zoom * Math.max(Math.abs(sx), Math.abs(sy))),
      stageScale,
      4.0
    );
    const rasterScale = Math.min(effScale, MAX_QUAD_TEX_DIM / rawQuadW, MAX_QUAD_TEX_DIM / rawQuadH);
    const texW = Math.max(4, Math.min(MAX_QUAD_TEX_DIM, Math.ceil(rawQuadW * rasterScale)));
    const texH = Math.max(4, Math.min(MAX_QUAD_TEX_DIM, Math.ceil(rawQuadH * rasterScale)));
    const quadW = texW / rasterScale;
    const quadH = texH / rasterScale;

    const slot = this.ensureSlot(slotIdx, texW, texH);
    if (!slot) return null;

    rasterizeLocal(slot.ctx, quadMinX, quadMinY, rasterScale);

    this.device.queue.copyExternalImageToTexture(
      { source: slot.canvas },
      { texture: slot.uploadTex, premultipliedAlpha: true },
      [texW, texH]
    );

    const maxVelTex =
      (Math.hypot(velLocalDx, velLocalDy) +
        (Math.abs(velScaleDeltaX) + Math.abs(velScaleDeltaY) + Math.abs(velRotDelta)) *
          Math.max(bounds.w, bounds.h) *
          0.5) *
      rasterScale;
    const mipFormat: StageTextureFormat = hdrLinear ? 'rgba16float' : 'rgba8unorm';
    const wantMips = (maxSceneBlur > 1.5 || maxVelTex > 2.0) && Math.max(texW, texH) >= 8;
    const mipCount = wantMips ? this.ensureSlotMips(slot, mipFormat) : 1;
    const useMips = wantMips && mipCount > 1;

    if (useMips) {
      const cu = new Float32Array([emissiveGain, opacity, hdrLinear ? 1.0 : 0.0, 0.0]);
      this.device.queue.writeBuffer(slot.convertUniformBuffer, 0, cu);
    }

    const rawBlendMode = layer.blendMode ?? 'source-over';
    const useDualScreenPass = rawBlendMode === 'screen' && hdrLinear;

    const camRotRad = (cam.rotate * Math.PI) / 180;
    const u = new Float32Array(UNIFORM_FLOATS);
    // u0
    u[0] = scene.width;
    u[1] = scene.height;
    u[2] = cam.x;
    u[3] = cam.y;
    // u1
    u[4] = cam.zoom;
    u[5] = Math.cos(camRotRad);
    u[6] = Math.sin(camRotRad);
    u[7] = persp;
    // u2
    u[8] = quadMinX;
    u[9] = quadMinY;
    u[10] = quadW;
    u[11] = quadH;
    // u3
    u[12] = lx;
    u[13] = ly;
    u[14] = sx;
    u[15] = sy;
    // u4
    u[16] = cosRz;
    u[17] = sinRz;
    u[18] = pivot2dX;
    u[19] = pivot2dY;
    // u5
    u[20] = cosX;
    u[21] = sinX;
    u[22] = cosY;
    u[23] = sinY;
    // u6
    u[24] = worldTiltCenterX;
    u[25] = worldTiltCenterY;
    u[26] = lz;
    u[27] = opacity;
    // u7
    u[28] = cam.focusDistance ?? 0;
    u[29] = clamp(cam.aperture ?? 0, 0, 1.5);
    u[30] = layerBlurPx;
    u[31] = frameIndex;
    // u8
    u[32] = bounds.x;
    u[33] = bounds.y;
    u[34] = bounds.x + bounds.w;
    u[35] = bounds.y + bounds.h;
    // u9
    u[36] = bmLeft;
    u[37] = bmRight;
    u[38] = bmTop;
    u[39] = bmBottom;
    // u10
    u[40] = bmBlur;
    u[41] = emissiveGain;
    u[42] = hdrLinear ? 1.0 : 0.0;
    u[43] = useMips ? 1.0 : 0.0;
    // u11
    u[44] = velLocalDx;
    u[45] = velLocalDy;
    u[46] = velScaleDeltaX;
    u[47] = velScaleDeltaY;
    // u12
    u[48] = velRotDelta;
    u[49] = pivot2dX;
    u[50] = pivot2dY;
    u[51] = useDualScreenPass ? 1.0 : 0.0;
    // u13
    u[52] = texW;
    u[53] = texH;
    u[54] = useMips ? mipCount - 1 : 0.0;
    u[55] = 0.0;

    this.device.queue.writeBuffer(slot.uniformBuffer, 0, u);
    if (useDualScreenPass && emissive > 0.001) {
      const uExcess = new Float32Array(u);
      uExcess[51] = 2.0;
      this.device.queue.writeBuffer(slot.uniformBufferExcess, 0, uExcess);
    }

    return {
      slotIdx,
      blendMode: rawBlendMode,
      emissive,
      hdrLinear,
      useMips,
      mipFormat,
    };
  }

  encodeQuad(
    encoder: any,
    targetView: any,
    targetFormat: StageTextureFormat,
    prepared: PreparedGpuQuad
  ): void {
    const slot = this.slots[prepared.slotIdx];
    if (!slot) return;

    // 1. If mipmaps are active for this quad, convert uploadTex -> mip[0] and build linear mip chain on GPU
    if (prepared.useMips && slot.mipTex && slot.convertBindGroup && slot.mipLevelViews.length > 1) {
      const convPass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: slot.mipLevelViews[0],
            loadOp: 'clear',
            storeOp: 'store',
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
          },
        ],
      });
      convPass.setPipeline(this.getConvertPipeline(prepared.mipFormat));
      convPass.setBindGroup(0, slot.convertBindGroup);
      convPass.draw(3, 1, 0, 0);
      convPass.end();

      const downPipe = this.getDownPipeline(prepared.mipFormat);
      for (let m = 1; m < slot.mipCount; m++) {
        const downPass = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: slot.mipLevelViews[m],
              loadOp: 'clear',
              storeOp: 'store',
              clearValue: { r: 0, g: 0, b: 0, a: 0 },
            },
          ],
        });
        downPass.setPipeline(downPipe);
        downPass.setBindGroup(0, slot.downBindGroups[m - 1]);
        downPass.draw(3, 1, 0, 0);
        downPass.end();
      }
    }

    const activeBindGroup = prepared.useMips && slot.mipBindGroup ? slot.mipBindGroup : slot.rawBindGroup;
    const activeExcessBindGroup =
      prepared.useMips && slot.mipBindGroupExcess ? slot.mipBindGroupExcess : slot.rawBindGroupExcess;

    // 2. Continuous 2-pass HDR screen blend when blendMode === 'screen' && hdrLinear
    if (prepared.blendMode === 'screen' && prepared.hdrLinear) {
      const pass1 = encoder.beginRenderPass({
        colorAttachments: [{ view: targetView, loadOp: 'load', storeOp: 'store' }],
      });
      pass1.setPipeline(this.getQuadPipeline(targetFormat, 'screen'));
      pass1.setBindGroup(0, activeBindGroup);
      pass1.draw(6, 1, 0, 0);
      pass1.end();

      if (prepared.emissive > 0.001) {
        const pass2 = encoder.beginRenderPass({
          colorAttachments: [{ view: targetView, loadOp: 'load', storeOp: 'store' }],
        });
        pass2.setPipeline(this.getQuadPipeline(targetFormat, 'lighter'));
        pass2.setBindGroup(0, activeExcessBindGroup);
        pass2.draw(6, 1, 0, 0);
        pass2.end();
      }
      return;
    }

    const effMode =
      prepared.blendMode === 'lighter' || prepared.blendMode === 'screen' || prepared.blendMode === 'multiply'
        ? prepared.blendMode
        : 'source-over';
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: targetView, loadOp: 'load', storeOp: 'store' }],
    });
    pass.setPipeline(this.getQuadPipeline(targetFormat, effMode));
    pass.setBindGroup(0, activeBindGroup);
    pass.draw(6, 1, 0, 0);
    pass.end();
  }

  dispose(): void {
    for (const s of this.slots) {
      if (!s) continue;
      this.destroySlotMips(s);
      try {
        s.uploadTex?.destroy();
        s.uniformBuffer?.destroy();
        s.uniformBufferExcess?.destroy();
        s.convertUniformBuffer?.destroy();
      } catch {
        // ignore
      }
    }
    this.slots.length = 0;
    this.quadPipelines.clear();
    this.convertPipelines.clear();
    this.downPipelines.clear();
  }
}
