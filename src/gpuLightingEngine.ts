/**
 * Pure WebGPU WGSL Analytical Lighting Shader for bebou-motion.
 *
 * Evaluates up to 32 continuous elliptical rotated Gaussian / super-Gaussian light lobes
 * per pixel at native output resolution (720p / 1080p / 4K) in linear rgba16float HDR space
 * (with clean fallback to rgba8unorm sRGB), supporting both C-infinity multi-harmonic and
 * 3-octave divergence-free Curl-FBM organic domain warping, optional directional optical
 * light-leak streaks, perceptual-parity SDR skirts, and unbounded linear HDR emissive peaks.
 * Zero low-resolution grids, zero bitmap upscaling, zero 8-bit banding.
 */

import { clamp } from './math.js';
import { evalAnimatable } from './timeline.js';
import type { CameraState, GradientLayer, Layer, MotionScene } from './types.js';
import { parseHexRgb01, srgbChannelToLinear } from './webgpu.js';

export const MAX_GPU_LIGHT_LOBES = 32;

const HEADER_FLOATS = 20; // 5 vec4<f32>
const LOBE_FLOATS = 16; // 4 vec4<f32> per light lobe
const UNIFORM_FLOATS = HEADER_FLOATS + MAX_GPU_LIGHT_LOBES * LOBE_FLOATS; // 532 floats = 2128 bytes

const LIGHTING_WGSL = /* wgsl */ `
struct LightLobe {
  // p0: (cx, cy, invRx, invRy)
  p0: vec4<f32>,
  // p1: (cosA, sinA, falloff, opacity)
  p1: vec4<f32>,
  // p2: (srgbR, srgbG, srgbB, blendMode)  blendMode: 0=screen, 1=add(lighter), 2=normal
  p2: vec4<f32>,
  // p3: (emissiveGain, 0, 0, 0)  1.0 when emissive=0, >1.0 for HDR emitters
  p3: vec4<f32>,
};

struct LightingUniforms {
  // sceneInfo: (sceneW, sceneH, lightCount, timeSec)
  sceneInfo: vec4<f32>,
  // cam0: (camX, camY, invZoom, cosRot)
  cam0: vec4<f32>,
  // cam1: (sinRot, frameIndex, lightLeakStreak, isHdr)
  cam1: vec4<f32>,
  // bg: (bgR, bgG, bgB, 1.0) — linear when isHdr > 0.5, sRGB otherwise
  bg: vec4<f32>,
  // aurora: (noiseAmount, noiseScale, noiseSpeed, auroraStyle: 0=harmonic, 1=curl)
  aurora: vec4<f32>,
  lobes: array<LightLobe, 32>,
};

@group(0) @binding(0) var<uniform> u: LightingUniforms;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_light(@builtin(vertex_index) vid: u32) -> VsOut {
  var out: VsOut;
  let x = f32((vid & 1u) << 2u) - 1.0;
  let y = f32((vid & 2u) << 1u) - 1.0;
  out.pos = vec4<f32>(x, y, 0.0, 1.0);
  out.uv = vec2<f32>((x + 1.0) * 0.5, (1.0 - y) * 0.5);
  return out;
}

fn srgbToLinearL(c: vec3<f32>) -> vec3<f32> {
  let x = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  let lo = x / 12.92;
  let hi = pow((x + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4));
  return select(lo, hi, x > vec3<f32>(0.04045));
}

fn linearToSrgbL(c: vec3<f32>) -> vec3<f32> {
  let x = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  let lo = x * 12.92;
  let hi = 1.055 * pow(x, vec3<f32>(1.0 / 2.4)) - vec3<f32>(0.055);
  return select(lo, hi, x > vec3<f32>(0.0031308));
}

// Continuous C-infinity multi-harmonic aurora field warp (zero grid/lattice artifacts at any resolution)
fn auroraWarpHarmonic(p: vec2<f32>, t: f32, scale: f32) -> vec2<f32> {
  let q = p * scale;
  let wx = sin(q.y * 2.1 + t * 0.85) * 0.55 + cos(q.x * 1.4 - q.y * 1.7 + t * 0.6) * 0.45;
  let wy = cos(q.x * 1.9 - t * 0.72) * 0.55 + sin(q.y * 1.5 + q.x * 1.3 - t * 0.55) * 0.45;
  let wx2 = sin((q.y + wy * 0.4) * 3.7 - t * 1.1) * 0.35;
  let wy2 = cos((q.x + wx * 0.4) * 3.3 + t * 0.95) * 0.35;
  return vec2<f32>(wx + wx2, wy + wy2);
}

fn hash22(p: vec2<f32>) -> vec2<f32> {
  let q = vec2<f32>(
    dot(p, vec2<f32>(127.1, 311.7)),
    dot(p, vec2<f32>(269.5, 183.3))
  );
  return fract(sin(q) * 43758.5453123) * 2.0 - vec2<f32>(1.0);
}

// C2-continuous quintic gradient noise (zero cell/lattice seam artifacts)
fn gradNoise2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let a = dot(hash22(i + vec2<f32>(0.0, 0.0)), f - vec2<f32>(0.0, 0.0));
  let b = dot(hash22(i + vec2<f32>(1.0, 0.0)), f - vec2<f32>(1.0, 0.0));
  let c = dot(hash22(i + vec2<f32>(0.0, 1.0)), f - vec2<f32>(0.0, 1.0));
  let d = dot(hash22(i + vec2<f32>(1.0, 1.0)), f - vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// 3-octave rotated FBM potential for organic billowing light curtains
fn fbm3(pIn: vec2<f32>) -> f32 {
  var p = pIn;
  var sum = 0.0;
  var amp = 0.54;
  let rot = mat2x2<f32>(0.8, 0.6, -0.6, 0.8);
  for (var o: i32 = 0; o < 3; o = o + 1) {
    sum = sum + gradNoise2(p) * amp;
    p = rot * p * 2.03 + vec2<f32>(17.3, -9.7);
    amp = amp * 0.5;
  }
  return sum;
}

// Divergence-free 2-stage Curl-FBM domain warp for fluid, non-elliptical light leaks
fn auroraWarpCurl(p: vec2<f32>, t: f32, scale: f32) -> vec2<f32> {
  let q = p * scale + vec2<f32>(t * 0.24, -t * 0.17);
  let eps = 0.035;
  let n0 = fbm3(q);
  let nx = fbm3(q + vec2<f32>(eps, 0.0));
  let ny = fbm3(q + vec2<f32>(0.0, eps));
  let c1 = vec2<f32>((ny - n0) / eps, -(nx - n0) / eps);

  let q2 = q * 1.42 + c1 * 0.22 + vec2<f32>(-t * 0.18, t * 0.23);
  let m0 = fbm3(q2);
  let mx = fbm3(q2 + vec2<f32>(eps, 0.0));
  let my = fbm3(q2 + vec2<f32>(0.0, eps));
  let c2 = vec2<f32>((my - m0) / eps, -(mx - m0) / eps);
  return clamp(c1 * 0.55 + c2 * 0.32, vec2<f32>(-2.4), vec2<f32>(2.4));
}

@fragment
fn fs_light(inp: VsOut) -> @location(0) vec4<f32> {
  let sceneW = u.sceneInfo.x;
  let sceneH = u.sceneInfo.y;
  let count = u32(clamp(u.sceneInfo.z, 0.0, 32.0));
  let timeSec = u.sceneInfo.w;
  let streakAmt = u.cam1.z;
  let isHdr = u.cam1.w > 0.5;

  // Map screen UV cleanly through inverse virtual camera into world scene coordinates
  let dx = (inp.uv.x * sceneW - sceneW * 0.5) * u.cam0.z;
  let dy = (inp.uv.y * sceneH - sceneH * 0.5) * u.cam0.z;
  let cosR = u.cam0.w;
  let sinR = u.cam1.x;
  var worldPos = vec2<f32>(
    u.cam0.x + dx * cosR + dy * sinR,
    u.cam0.y - dx * sinR + dy * cosR
  );

  let noiseAmt = u.aurora.x;
  if (noiseAmt > 0.001) {
    let normPos = worldPos / max(sceneW, sceneH);
    let isCurl = u.aurora.w > 0.5;
    let warp = select(
      auroraWarpHarmonic(normPos, timeSec * u.aurora.z, u.aurora.y * 3.2),
      auroraWarpCurl(normPos, timeSec * u.aurora.z, u.aurora.y * 2.6),
      isCurl
    );
    worldPos = worldPos + warp * (noiseAmt * min(sceneW, sceneH) * 0.16);
  }

  var col = u.bg.rgb;

  for (var i: u32 = 0u; i < count; i = i + 1u) {
    let lobe = u.lobes[i];
    let d = worldPos - lobe.p0.xy;
    let lx = (d.x * lobe.p1.x + d.y * lobe.p1.y) * lobe.p0.z;
    let ly = (-d.x * lobe.p1.y + d.y * lobe.p1.x) * lobe.p0.w;
    let dist2 = lx * lx + ly * ly;
    let falloff = max(0.5, lobe.p1.z);
    let dPow = pow(max(dist2, 1e-6), falloff * 0.5);
    var w = exp(-2.5 * dPow) * lobe.p1.w;

    if (streakAmt > 0.001) {
      // Directional optical light-leak ribbon stretching along the lobe's primary axis
      let sEnv = exp(-0.78 * lx * lx - 3.4 * pow(abs(ly) + 1e-4, 1.25));
      let prismRib = 0.84 + 0.16 * sin(ly * 7.2 + timeSec * 1.05 + f32(i) * 1.7);
      let streakW = sEnv * prismRib * lobe.p1.w * 0.94;
      w = mix(w, max(w, streakW), streakAmt);
    }

    if (w <= 0.0002) {
      continue;
    }

    let rawSrgb = lobe.p2.rgb;
    let mode = lobe.p2.w;
    let emissiveGain = max(1.0, lobe.p3.x);

    if (isHdr) {
      // Perceptual-calibrated SDR [0..1] lighting skirts (exact parity with legacy sRGB when emissive=0)
      // plus unbounded linear HDR energy above 1.0 whenever emissive > 0 or w > 1.0.
      let wSdr = min(w, 1.0);
      let rawLin = srgbToLinearL(rawSrgb);
      let hdrWeight = max(0.0, w - 1.0) + w * max(0.0, emissiveGain - 1.0);
      let hdrLight = rawLin * hdrWeight;

      let sdrColLin = min(col, vec3<f32>(1.0));
      let hdrColLin = max(col - vec3<f32>(1.0), vec3<f32>(0.0));
      let sdrColSrgb = linearToSrgbL(sdrColLin);

      if (mode > 1.5) {
        // source-over (alpha blend): perceptual SDR mix + linear HDR emissive excess
        let mixedSrgb = mix(sdrColSrgb, rawSrgb, wSdr);
        let hdrNormal = rawLin * (max(0.0, emissiveGain - 1.0) * wSdr + max(0.0, w - 1.0));
        col = srgbToLinearL(mixedSrgb) + hdrColLin * (1.0 - wSdr) + hdrNormal;
      } else if (mode > 0.5) {
        // lighter (additive): exact sRGB skirt parity below 1.0 + unbounded linear HDR overflow above 1.0
        let sumSrgb = sdrColSrgb + rawSrgb * wSdr;
        let clampedSrgb = min(sumSrgb, vec3<f32>(1.0));
        let overflowHdr = max(sumSrgb - vec3<f32>(1.0), vec3<f32>(0.0));
        col = srgbToLinearL(clampedSrgb) + hdrColLin + overflowHdr + hdrLight;
      } else {
        // screen: exact perceptual screen in [0..1] + additive linear HDR excess (zero negative-factor darkening)
        let contribSdr = clamp(rawSrgb * wSdr, vec3<f32>(0.0), vec3<f32>(1.0));
        let screenedSrgb = vec3<f32>(1.0) - (vec3<f32>(1.0) - sdrColSrgb) * (vec3<f32>(1.0) - contribSdr);
        col = srgbToLinearL(screenedSrgb) + hdrColLin + hdrLight;
      }
    } else {
      if (mode > 1.5) {
        col = mix(col, rawSrgb, clamp(w, 0.0, 1.0));
      } else if (mode > 0.5) {
        col = col + rawSrgb * w;
      } else {
        let clampedC = clamp(rawSrgb * w, vec3<f32>(0.0), vec3<f32>(1.0));
        col = vec3<f32>(1.0) - (vec3<f32>(1.0) - col) * (vec3<f32>(1.0) - clampedC);
      }
    }
  }

  if (isHdr) {
    // Linear rgba16float output: preserve full HDR dynamic range for Dual-Kawase bloom + AgX rolloff
    return vec4<f32>(max(col, vec3<f32>(0.0)), 1.0);
  }

  // Legacy 8-bit sRGB path: IGN +/-0.5/255 dither eliminates gradient banding
  let frameIdx = u.cam1.y;
  let ign = fract(52.9829189 * fract(dot(inp.pos.xy + vec2<f32>(frameIdx * 0.37, frameIdx * 0.61), vec2<f32>(0.06711056, 0.00583715))));
  col = clamp(col + vec3<f32>((ign - 0.5) / 255.0), vec3<f32>(0.0), vec3<f32>(1.0));
  return vec4<f32>(col, 1.0);
}
`;

/**
 * Returns true if `layer` is a full-frame analytical lighting gradient that can run natively
 * on the WebGPU analytical lighting shader with zero bitmap grids or Canvas 2D overhead.
 */
export function isAnalyticalGpuLightingLayer(layer: Layer, scene: MotionScene): layer is GradientLayer {
  if (layer.type !== 'gradient' || layer.fixed) return false;
  const kind = layer.kind ?? (layer.blobs && layer.blobs.length > 0 ? 'mesh' : 'linear');
  if (kind !== 'mesh' && kind !== 'shader') return false;
  if (!layer.blobs || layer.blobs.length === 0) return false;
  if (layer.meshKeyframes || layer.meshGrid || layer.corners || layer.stops) return false;
  if (layer.borderWidth || layer.glow || layer.radius || layer.clipRect || layer.edgeFade || layer.blurMask) return false;
  if (layer.blur || layer.reveal || layer.rotate || layer.scale || layer.scaleX || layer.scaleY) return false;
  if (layer.z || layer.rotateX || layer.rotateY || layer.motionBlur) return false;
  if (layer.blendMode && layer.blendMode !== 'source-over') return false;
  const x = typeof layer.x === 'number' ? layer.x : 0;
  const y = typeof layer.y === 'number' ? layer.y : 0;
  if (typeof layer.x !== 'undefined' && typeof layer.x !== 'number') return false;
  if (typeof layer.y !== 'undefined' && typeof layer.y !== 'number') return false;
  if (Math.abs(x) > 0.5 || Math.abs(y) > 0.5) return false;
  const w = typeof layer.width === 'number' ? layer.width : -1;
  const h = typeof layer.height === 'number' ? layer.height : -1;
  return w >= scene.width - 0.5 && h >= scene.height - 0.5;
}

/**
 * Counts leading contiguous world layers that qualify for the WebGPU analytical lighting backdrop pass.
 */
export function countLeadingGpuLightingLayers(scene: MotionScene): number {
  let count = 0;
  for (let i = 0; i < scene.layers.length; i++) {
    const layer = scene.layers[i];
    if (layer.fixed) continue;
    if (isAnalyticalGpuLightingLayer(layer, scene)) {
      count = i + 1;
    } else {
      break;
    }
  }
  return count;
}

export class GpuLightingEngine {
  private readonly device: any;
  private readonly shaderModule: any;
  private readonly pipelines = new Map<string, any>();
  private readonly uniformBuffer: any;
  private readonly bindGroups = new Map<string, any>();
  private readonly data = new Float32Array(UNIFORM_FLOATS);

  constructor(device: any) {
    this.device = device;
    this.shaderModule = device.createShaderModule({ code: LIGHTING_WGSL });
    this.uniformBuffer = device.createBuffer({
      size: UNIFORM_FLOATS * 4,
      usage: 0x0040 | 0x0008, // UNIFORM | COPY_DST
    });
  }

  private getPipeline(targetFormat: string): { pipeline: any; bindGroup: any } {
    let pipeline = this.pipelines.get(targetFormat);
    let bindGroup = this.bindGroups.get(targetFormat);
    if (!pipeline || !bindGroup) {
      pipeline = this.device.createRenderPipeline({
        layout: 'auto',
        vertex: { module: this.shaderModule, entryPoint: 'vs_light' },
        fragment: {
          module: this.shaderModule,
          entryPoint: 'fs_light',
          targets: [{ format: targetFormat }],
        },
        primitive: { topology: 'triangle-list' },
      });
      bindGroup = this.device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: this.uniformBuffer } }],
      });
      this.pipelines.set(targetFormat, pipeline);
      this.bindGroups.set(targetFormat, bindGroup);
    }
    return { pipeline, bindGroup };
  }

  encodeBackdrop(
    encoder: any,
    targetView: any,
    scene: MotionScene,
    lightingEndIdx: number,
    tSec: number,
    cam: CameraState,
    bgColorHex: string,
    frameIndex: number,
    targetFormat: 'rgba16float' | 'rgba8unorm' = 'rgba16float',
    hdrLinear = true
  ): void {
    const d = this.data;
    d.fill(0);

    const useLinearHdr = hdrLinear && targetFormat === 'rgba16float';
    const rawBg = parseHexRgb01(bgColorHex);
    let bgSrgbR = rawBg[0];
    let bgSrgbG = rawBg[1];
    let bgSrgbB = rawBg[2];

    let auroraNoise = 0;
    let auroraScale = 1.0;
    let auroraSpeed = 0.35;
    let auroraStyleCode = 0.0;
    let lightLeakStreak = 0.0;
    let lobeCount = 0;

    for (let li = 0; li < lightingEndIdx; li++) {
      const layer = scene.layers[li];
      if (!isAnalyticalGpuLightingLayer(layer, scene)) continue;
      const lFrom = layer.from ?? 0;
      const lTo = layer.to ?? Number.POSITIVE_INFINITY;
      if (tSec < lFrom || tSec > lTo) continue;

      const layerOp = clamp(evalAnimatable(layer.opacity, tSec, 1), 0, 1);
      if (layerOp <= 0.001) continue;

      const layerEmissive = clamp(evalAnimatable(layer.emissive, tSec, 0), 0, 8.0);
      const layerGain = useLinearHdr ? 1.0 + layerEmissive : 1.0;

      if (layer.baseColor) {
        const rawBase = parseHexRgb01(layer.baseColor);
        bgSrgbR = bgSrgbR * (1 - layerOp) + rawBase[0] * layerOp;
        bgSrgbG = bgSrgbG * (1 - layerOp) + rawBase[1] * layerOp;
        bgSrgbB = bgSrgbB * (1 - layerOp) + rawBase[2] * layerOp;
      }

      if (layer.auroraNoise && layer.auroraNoise > auroraNoise) {
        auroraNoise = clamp(layer.auroraNoise, 0, 1);
        auroraScale = layer.auroraScale ?? 1.0;
        auroraSpeed = layer.auroraSpeed ?? 0.35;
        auroraStyleCode = layer.auroraStyle === 'curl' ? 1.0 : 0.0;
      } else if (layer.auroraStyle === 'curl' && auroraStyleCode < 0.5 && (layer.auroraNoise ?? 0) > 0) {
        auroraStyleCode = 1.0;
      }
      if (layer.lightLeakStreak && layer.lightLeakStreak > lightLeakStreak) {
        lightLeakStreak = clamp(layer.lightLeakStreak, 0, 1);
      }

      const defaultBlend = layer.blobBlend ?? 'screen';
      const localT = tSec - lFrom;
      const blobs = layer.blobs ?? [];

      for (let bi = 0; bi < blobs.length && lobeCount < MAX_GPU_LIGHT_LOBES; bi++) {
        const b = blobs[bi];
        const bFrom = b.from ?? lFrom;
        const bTo = b.to ?? lTo;
        if (tSec < bFrom || tSec > bTo) continue;

        const maxOp = useLinearHdr ? 6.0 : 3.5;
        const bop = clamp(evalAnimatable(b.opacity, tSec, 0.85), 0, maxOp) * layerOp;
        if (bop <= 0.002) continue;

        const blobEmissive = clamp(evalAnimatable(b.emissive, tSec, 0), 0, 4.0);
        const emissiveGain = useLinearHdr ? (1.0 + blobEmissive) * layerGain : 1.0;

        const sp = b.speed ?? 0.6;
        const ph = b.phase ?? bi * 1.9;
        const bx = evalAnimatable(b.x, tSec, scene.width * 0.5) + (b.driftX ? Math.sin(localT * sp + ph) * b.driftX : 0);
        const by = evalAnimatable(b.y, tSec, scene.height * 0.5) + (b.driftY ? Math.cos(localT * sp * 0.85 + ph) * b.driftY : 0);
        const baseR = Math.max(1, evalAnimatable(b.radius, tSec, Math.max(scene.width, scene.height) * 0.45));
        const rx = Math.max(1, evalAnimatable(b.radiusX, tSec, baseR));
        const ry = Math.max(1, evalAnimatable(b.radiusY, tSec, baseR));
        const angRad = (evalAnimatable(b.angle, tSec, 0) * Math.PI) / 180;
        const falloff = clamp(b.falloff ?? 2.0, 0.6, 6.0);
        const rawC = parseHexRgb01(b.color);
        const blendStr = b.blend ?? defaultBlend;
        const blendCode = blendStr === 'source-over' ? 2.0 : blendStr === 'lighter' ? 1.0 : 0.0;

        const off = HEADER_FLOATS + lobeCount * LOBE_FLOATS;
        d[off + 0] = bx;
        d[off + 1] = by;
        d[off + 2] = 1 / rx;
        d[off + 3] = 1 / ry;
        d[off + 4] = Math.cos(angRad);
        d[off + 5] = Math.sin(angRad);
        d[off + 6] = falloff;
        d[off + 7] = bop;
        d[off + 8] = rawC[0];
        d[off + 9] = rawC[1];
        d[off + 10] = rawC[2];
        d[off + 11] = blendCode;
        d[off + 12] = emissiveGain;
        lobeCount++;
      }
    }

    const bgR = useLinearHdr ? srgbChannelToLinear(bgSrgbR) : bgSrgbR;
    const bgG = useLinearHdr ? srgbChannelToLinear(bgSrgbG) : bgSrgbG;
    const bgB = useLinearHdr ? srgbChannelToLinear(bgSrgbB) : bgSrgbB;

    const rotRad = (cam.rotate * Math.PI) / 180;
    d[0] = scene.width;
    d[1] = scene.height;
    d[2] = lobeCount;
    d[3] = tSec;
    d[4] = cam.x;
    d[5] = cam.y;
    d[6] = 1 / Math.max(0.05, cam.zoom);
    d[7] = Math.cos(rotRad);
    d[8] = Math.sin(rotRad);
    d[9] = frameIndex;
    d[10] = lightLeakStreak;
    d[11] = useLinearHdr ? 1.0 : 0.0;
    d[12] = bgR;
    d[13] = bgG;
    d[14] = bgB;
    d[15] = 1.0;
    d[16] = auroraNoise;
    d[17] = auroraScale;
    d[18] = auroraSpeed;
    d[19] = auroraStyleCode;

    this.device.queue.writeBuffer(this.uniformBuffer, 0, d);

    const { pipeline, bindGroup } = this.getPipeline(targetFormat);
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: targetView,
          loadOp: 'clear',
          clearValue: { r: bgR, g: bgG, b: bgB, a: 1 },
          storeOp: 'store',
        },
      ],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.draw(3, 1, 0, 0);
    pass.end();
  }

  dispose(): void {
    try {
      this.uniformBuffer?.destroy();
    } catch {
      // ignore cleanup errors
    }
    this.pipelines.clear();
    this.bindGroups.clear();
  }
}
