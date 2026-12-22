/**
 * Native WebGPU 3D Instanced FieldLayer Sphere Engine for bebou-motion.
 *
 * Renders `FieldLayer` (`layout = "sphere"`, `sphereStyle = "ribbon" | "dots"`) natively
 * into the linear `rgba16float` HDR stage texture (with `rgba8unorm` fallback) as analytical
 * instanced SDF capsules & discs — ZERO low-res bitmap grids, ZERO Canvas 2D offscreen stalls.
 *
 * Features:
 *  - Pole-free screen-aligned hemisphere vertical-column ribbon geometry with continuous `rotY`
 *    longitudinal gliding (zero side-pole ear-loops) + smooth 3D harmonic & 1D audio-band motion
 *  - Clean pitch-black hollow center cavity (perceptually calibrated in linear HDR) + soft outer halo
 *  - Continuous per-particle optical Circle-of-Confusion bokeh (`depthBokeh` + `layer.blur` +
 *    camera `focusDistance` / `aperture` focal-plane DoF)
 *  - Physical Fresnel rim glow + HDR `emissive` boost feeding the Dual-Kawase bloom pyramid
 *  - Continuous 2-pass HDR `screen` blend (clamped SDR screen + additive HDR excess, zero flash pop)
 */

import { clamp, lerp } from './math.js';
import { evalAnimatable } from './timeline.js';
import type { CameraState, FieldLayer, Layer, MotionScene } from './types.js';
import { srgbChannelToLinear, type StageTextureFormat } from './webgpu.js';

const FLOATS_PER_INSTANCE = 12; // 3 x vec4<f32> = 48 bytes
const BYTES_PER_INSTANCE = FLOATS_PER_INSTANCE * 4;
const UNIFORM_FLOATS = 20; // 5 x vec4<f32> = 80 bytes
const UNIFORM_BYTES = UNIFORM_FLOATS * 4;
const BUF_STORAGE = 0x0080;
const BUF_UNIFORM = 0x0040;
const BUF_COPY_DST = 0x0008;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function parseColorRgb01(str: string): [number, number, number] {
  const s = str.trim();
  const mRgba = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(s);
  if (mRgba) {
    return [
      clamp(Number(mRgba[1]) / 255, 0, 1),
      clamp(Number(mRgba[2]) / 255, 0, 1),
      clamp(Number(mRgba[3]) / 255, 0, 1),
    ];
  }
  const clean = s.replace(/^#/, '');
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) / 255,
      parseInt(clean[1] + clean[1], 16) / 255,
      parseInt(clean[2] + clean[2], 16) / 255,
    ];
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r / 255, g / 255, b / 255];
    }
  }
  return [1, 1, 1];
}

function sampleColorStops01(colors: Array<[number, number, number]>, u: number): [number, number, number] {
  if (colors.length === 0) return [1, 1, 1];
  if (colors.length === 1) return colors[0];
  const t = clamp(u, 0, 1) * (colors.length - 1);
  const i0 = Math.floor(t);
  const i1 = Math.min(colors.length - 1, i0 + 1);
  const f = t - i0;
  const c0 = colors[i0];
  const c1 = colors[i1];
  return [lerp(c0[0], c1[0], f), lerp(c0[1], c1[1], f), lerp(c0[2], c1[2], f)];
}

function sampleEnvelope(layer: FieldLayer, t: number): number | null {
  const env = layer.envelope;
  if (!env || env.length === 0) return null;
  const fps = layer.envelopeFps ?? 20;
  const t0 = layer.envelopeStart ?? (layer.from ?? 0);
  const idx = (t - t0) * fps;
  if (idx <= 0) return clamp(env[0], 0, 2);
  if (idx >= env.length - 1) return clamp(env[env.length - 1], 0, 2);
  const i0 = Math.floor(idx);
  const i1 = Math.min(env.length - 1, i0 + 1);
  const frac = idx - i0;
  const sm = frac * frac * (3 - 2 * frac);
  return clamp(lerp(env[i0], env[i1], sm), 0, 2);
}

function sampleBand(layer: FieldLayer, t: number, normPos: number): number | null {
  const bands = layer.bands;
  if (!bands || bands.length === 0) return null;
  const fps = layer.envelopeFps ?? 20;
  const t0 = layer.envelopeStart ?? (layer.from ?? 0);
  const fIdx = clamp((t - t0) * fps, 0, bands.length - 1);
  const f0 = Math.floor(fIdx);
  const f1 = Math.min(bands.length - 1, f0 + 1);
  const ft = fIdx - f0;
  const sm = ft * ft * (3 - 2 * ft);

  const row0 = bands[f0];
  const row1 = bands[f1];
  if (!row0 || row0.length === 0) return null;
  const bPos = clamp(normPos, 0, 1) * (row0.length - 1);
  const b0 = Math.floor(bPos);
  const b1 = Math.min(row0.length - 1, b0 + 1);
  const bt = bPos - b0;

  const v0 = lerp(row0[b0] ?? 0, row0[b1] ?? 0, bt);
  const v1 = lerp(row1?.[b0] ?? v0, row1?.[b1] ?? v0, bt);
  return clamp(lerp(v0, v1, sm), 0, 2);
}

const FIELD_WGSL = /* wgsl */ `
struct FieldUniforms {
  // u0: (sceneW, sceneH, srcW, srcH)
  u0: vec4<f32>,
  // u1: (camX, camY, camZoom, camRotRad)
  u1: vec4<f32>,
  // u2: (layerX, layerY, layerSx, layerSy)
  u2: vec4<f32>,
  // u3: (layerRotRad, layerOpacity, layerPerspScale, aaPx)
  u3: vec4<f32>,
  // u4: (hdrLinearFlag, passMode: 0=full, 1=sdrClampedScreen, 2=hdrExcessAdd, 0, 0)
  u4: vec4<f32>,
};

struct FieldInstance {
  // p0: (x0, y0, x1, y1) in orb-local scene px
  p0: vec4<f32>,
  // p1: (radiusPx, cocPx, fresnelRim, kindFlags)
  //   kindFlags: 0 = capsule/disc particle, 1 = hollow cavity dark occlusion, 2 = soft volumetric halo,
  //              3 = ring particle, 4 = diamond particle, 5 = rounded square particle
  p1: vec4<f32>,
  // p2: (r, g, b, alpha) — already linear HDR when hdrLinearFlag > 0.5
  p2: vec4<f32>,
};

@group(0) @binding(0) var<uniform> fu: FieldUniforms;
@group(0) @binding(1) var<storage, read> instances: array<FieldInstance>;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  // localPos in capsule-aligned scene pixels (x along segment, y perpendicular)
  @location(0) localPos: vec2<f32>,
  // geom: (halfLen, radiusPx, cocPx, fresnelRim)
  @location(1) geom: vec4<f32>,
  // color: (r, g, b, alpha)
  @location(2) color: vec4<f32>,
  // extra: (kindFlags, aaScenePx, 0, 0)
  @location(3) extra: vec4<f32>,
};

@vertex
fn vs_field(
  @builtin(vertex_index) vid: u32,
  @builtin(instance_index) iid: u32
) -> VsOut {
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 1.0, -1.0),
    vec2<f32>( 1.0,  1.0),
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 1.0,  1.0),
    vec2<f32>(-1.0,  1.0)
  );
  let c = corners[vid];
  let inst = instances[iid];

  let pA = inst.p0.xy;
  let pB = inst.p0.zw;
  let seg = pB - pA;
  let segLen = length(seg);
  let halfLen = segLen * 0.5;
  let dir = select(vec2<f32>(1.0, 0.0), seg / max(segLen, 1e-5), segLen > 1e-4);
  let nrm = vec2<f32>(-dir.y, dir.x);
  let mid = (pA + pB) * 0.5;

  let radius = max(0.4, inst.p1.x);
  let coc = max(0.0, inst.p1.y);
  let fresnel = inst.p1.z;
  let kind = inst.p1.w;

  // Only cavity (1) and outer halo (2) are fixed-radius discs; ring (3), diamond (4), square (5), and capsule (0)
  // all get full optical bokeh CoC + Fresnel padding so defocused shapes never clip!
  let isFixedDisc = kind > 0.5 && kind < 2.5;
  let blurPad = select(coc * 2.35 + 3.0 + fresnel * 2.5, 2.0, isFixedDisc);
  let effR = select(sqrt(radius * radius + coc * coc * 0.65), radius, isFixedDisc);
  let halfPerp = effR + blurPad;
  let halfAlong = halfLen + halfPerp;

  let localPx = vec2<f32>(c.x * halfAlong, c.y * halfPerp);
  let orbPt = mid + dir * localPx.x + nrm * localPx.y;

  // Apply layer 2D scale, rotation, and world translation
  let lsx = fu.u2.z;
  let lsy = fu.u2.w;
  let lrot = fu.u3.x;
  let cl = cos(lrot);
  let sl = sin(lrot);
  let scaled = vec2<f32>(orbPt.x * lsx, orbPt.y * lsy);
  let worldPos = vec2<f32>(
    fu.u2.x + scaled.x * cl - scaled.y * sl,
    fu.u2.y + scaled.x * sl + scaled.y * cl
  );

  // Apply virtual camera + optional layer Z perspective scale
  let sceneW = fu.u0.x;
  let sceneH = fu.u0.y;
  let camX = fu.u1.x;
  let camY = fu.u1.y;
  let camZoom = fu.u1.z;
  let camRot = fu.u1.w;
  let perspScale = fu.u3.z;

  let dCam = worldPos - vec2<f32>(camX, camY);
  let cc = cos(camRot);
  let sc = sin(camRot);
  let rotCam = vec2<f32>(dCam.x * cc - dCam.y * sc, dCam.x * sc + dCam.y * cc) * camZoom * perspScale;

  let ndcX = rotCam.x / max(sceneW * 0.5, 1.0);
  let ndcY = -rotCam.y / max(sceneH * 0.5, 1.0);

  let scaleMag = max(0.1, max(abs(lsx), abs(lsy)) * camZoom * perspScale);
  let aaScenePx = fu.u3.w / scaleMag;

  var out: VsOut;
  out.pos = vec4<f32>(ndcX, ndcY, 0.0, 1.0);
  out.localPos = localPx;
  out.geom = vec4<f32>(halfLen, radius, coc, fresnel);
  out.color = vec4<f32>(inst.p2.rgb, inst.p2.a * fu.u3.y);
  out.extra = vec4<f32>(kind, aaScenePx, 0.0, 0.0);
  return out;
}

fn srgbScalarToLinearF(v: f32) -> f32 {
  let x = clamp(v, 0.0, 1.0);
  return select(x / 12.92, pow((x + 0.055) / 1.055, 2.4), x > 0.04045);
}

fn formatPassOutput(premulRgb: vec3<f32>, a: f32, passMode: f32) -> vec4<f32> {
  if (passMode > 1.5) {
    // Pass 2 of continuous HDR screen: emit strictly > 1.0 excess additively
    let excess = max(premulRgb - vec3<f32>(1.0), vec3<f32>(0.0));
    if (max(excess.r, max(excess.g, excess.b)) <= 0.0005) {
      discard;
    }
    return vec4<f32>(excess, 0.0);
  }
  if (passMode > 0.5) {
    // Pass 1 of continuous HDR screen: clamp to [0..1] so hardware (1 - src) never goes negative
    return vec4<f32>(clamp(premulRgb, vec3<f32>(0.0), vec3<f32>(1.0)), a);
  }
  return vec4<f32>(premulRgb, a);
}

@fragment
fn fs_field(inp: VsOut) -> @location(0) vec4<f32> {
  let halfLen = inp.geom.x;
  let radius = inp.geom.y;
  let coc = inp.geom.z;
  let fresnel = inp.geom.w;
  let kind = inp.extra.x;
  let aa = max(0.45, inp.extra.y);
  let isHdr = fu.u4.x > 0.5;
  let passMode = fu.u4.y;

  // Soft outer volumetric bokeh halo (kind == 2)
  if (kind > 1.5 && kind < 2.5) {
    let rNorm = length(inp.localPos) / max(radius, 1.0);
    if (rNorm >= 1.0) { discard; }
    let env = exp(-2.7 * rNorm * rNorm) * (1.0 - smoothstep(0.68, 1.0, rNorm));
    let rawA = clamp(env * inp.color.a, 0.0, 1.0);
    if (rawA <= 0.001) { discard; }
    let aEff = select(rawA, srgbScalarToLinearF(rawA), isHdr);
    return formatPassOutput(inp.color.rgb * aEff, aEff, passMode);
  }

  // Hollow dark center cavity occlusion disc (kind == 1)
  if (kind > 0.5 && kind < 1.5) {
    if (passMode > 1.5) { discard; }
    let rNorm = length(inp.localPos) / max(radius, 1.0);
    if (rNorm >= 1.0) { discard; }
    let occ = (1.0 - smoothstep(0.14, 1.0, rNorm)) * (1.0 - smoothstep(0.55, 1.0, rNorm) * 0.32);
    let rawA = clamp(occ * inp.color.a, 0.0, 0.94);
    if (rawA <= 0.002) { discard; }
    // Perceptual dark occlusion in linear HDR so the pitch-black cavity preserves full Canvas 2D contrast
    let aEff = select(rawA, 1.0 - pow(1.0 - rawA, 2.2), isHdr);
    return vec4<f32>(0.0, 0.0, 0.0, aEff);
  }

  // Exact analytical SDF distance in scene pixels
  var d = 0.0;
  if (kind > 4.5) {
    // Rounded square dot
    let halfSz = max(0.5, radius * 0.88);
    let cr = halfSz * 0.25;
    let q = abs(inp.localPos) - vec2<f32>(halfSz - cr);
    d = length(max(q, vec2<f32>(0.0))) + min(max(q.x, q.y), 0.0) - cr + radius;
  } else if (kind > 3.5) {
    // Diamond dot
    d = (abs(inp.localPos.x) + abs(inp.localPos.y)) * 0.78;
  } else if (kind > 2.5) {
    // Hollow ring
    let rDist = abs(length(inp.localPos) - radius * 0.76);
    d = rDist + radius * 0.72;
  } else {
    // Capsule / circular disc SDF
    let ax = max(0.0, abs(inp.localPos.x) - halfLen);
    d = length(vec2<f32>(ax, inp.localPos.y));
  }

  // Continuous optical Circle-of-Confusion bokeh disc physics
  let effR = sqrt(radius * radius + coc * coc * 0.68);
  let feather = max(aa * 1.15, coc * 1.12);
  let cov = 1.0 - smoothstep(max(0.0, effR - feather), effR + feather * 0.78, d);

  // Energy conservation across defocus expansion + subtle optical bokeh edge rim
  let energyNorm = clamp((radius * radius) / max(effR * effR, 1e-3), 0.26, 1.0);
  let bokehBlend = smoothstep(0.9, 4.8, coc);
  let bokehRing = 1.0 + smoothstep(0.48, 0.94, d / max(effR, 0.5)) * 0.24 * bokehBlend;

  // Soft Gaussian optical glow skirt around luminous front crests & Fresnel rims
  let glowRadius = effR + coc * 0.72 + 2.2;
  let skirt = exp(-2.4 * (d / max(glowRadius, 0.5)) * (d / max(glowRadius, 0.5))) *
              (1.0 - smoothstep(0.85, 1.35, d / max(glowRadius, 0.5)));
  let skirtStrength = (0.14 + fresnel * 0.24 + bokehBlend * 0.14);

  let shapeAlpha = clamp(cov * mix(1.0, energyNorm * bokehRing, bokehBlend * 0.72) + skirt * skirtStrength * (1.0 - cov * 0.6), 0.0, 1.0);
  let finalAlpha = clamp(shapeAlpha * inp.color.a, 0.0, 1.0);
  if (finalAlpha <= 0.002) { discard; }

  // Luminance-weighted perceptual alpha calibration in linear HDR so emissive=0 matches Canvas 2D parity
  var outAlpha = finalAlpha;
  if (isHdr) {
    let srgbApprox = clamp(pow(max(inp.color.rgb, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2)), vec3<f32>(0.0), vec3<f32>(1.0));
    let l = dot(srgbApprox, vec3<f32>(0.2126, 0.7152, 0.0722));
    outAlpha = mix(1.0 - srgbScalarToLinearF(1.0 - finalAlpha), srgbScalarToLinearF(finalAlpha), l);
  }

  // Fresnel rim specular sheen + calibrated linear core highlight (no white washout in HDR)
  let coreSpec = exp(-2.8 * (d / max(radius, 0.6)) * (d / max(radius, 0.6))) * (1.0 - bokehBlend * 0.65);
  let fresnelLift = 1.0 + fresnel * (0.24 + 0.30 * coreSpec);
  let whiteLift = select(0.16, 0.022, isHdr);
  let col = inp.color.rgb * fresnelLift + vec3<f32>(whiteLift) * coreSpec * fresnel;

  return formatPassOutput(col * outAlpha, outAlpha, passMode);
}
`;

/**
 * Returns true if `layer` is a standalone top-level 3D `FieldLayer` sphere that should run natively
 * on the WebGPU instanced SDF sphere renderer.
 */
export function isGpuFieldLayer(layer: Layer): layer is FieldLayer {
  if (layer.type !== 'field') return false;
  if (layer.layout !== 'sphere') return false;
  if (layer.gpu === false) return false;
  if (layer.fixed) return false;
  if (layer.clipRect || layer.edgeFade || layer.blurMask || layer.reveal !== undefined) return false;
  if ((layer.motionBlur ?? 0) > 0.01) return false;
  if (layer.rotateX !== undefined || layer.rotateY !== undefined) return false;
  if (layer.blendMode && layer.blendMode !== 'source-over' && layer.blendMode !== 'lighter' && layer.blendMode !== 'screen') {
    return false;
  }
  return true;
}

interface FieldPrim {
  z: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  r: number;
  coc: number;
  fresnel: number;
  kind: number;
  cr: number;
  cg: number;
  cb: number;
  alpha: number;
}

interface FieldSlot {
  uniformBuffer: any;
  uniformBufferExcess: any;
  instanceBuffer: any;
  instanceCapacity: number;
  staging: Float32Array;
  bindGroup: any;
  bindGroupExcess: any;
}

export class GpuFieldEngine {
  private readonly device: any;
  private readonly shaderModule: any;
  private readonly bindGroupLayout: any;
  private readonly pipelineLayout: any;
  private readonly pipelines = new Map<string, any>();
  private readonly slots: FieldSlot[] = [];

  constructor(device: any) {
    this.device = device;
    this.shaderModule = device.createShaderModule({ code: FIELD_WGSL });
    this.bindGroupLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 0x1 | 0x2, buffer: { type: 'uniform', minBindingSize: UNIFORM_BYTES } },
        { binding: 1, visibility: 0x1, buffer: { type: 'read-only-storage' } },
      ],
    });
    this.pipelineLayout = device.createPipelineLayout({
      bindGroupLayouts: [this.bindGroupLayout],
    });
  }

  private getPipeline(targetFormat: StageTextureFormat, blendMode: 'source-over' | 'lighter' | 'screen'): any {
    const key = `${targetFormat}:${blendMode}`;
    let pipe = this.pipelines.get(key);
    if (!pipe) {
      const blend =
        blendMode === 'lighter'
          ? {
              color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
              alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
            }
          : blendMode === 'screen'
            ? {
                color: { srcFactor: 'one', dstFactor: 'one-minus-src', operation: 'add' },
                alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
              }
            : {
                color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
                alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
              };

      pipe = this.device.createRenderPipeline({
        layout: this.pipelineLayout,
        vertex: { module: this.shaderModule, entryPoint: 'vs_field' },
        fragment: {
          module: this.shaderModule,
          entryPoint: 'fs_field',
          targets: [{ format: targetFormat, blend }],
        },
        primitive: { topology: 'triangle-list' },
      });
      this.pipelines.set(key, pipe);
    }
    return pipe;
  }

  private ensureSlot(slotIdx: number, requiredInstances: number): FieldSlot {
    while (this.slots.length <= slotIdx) {
      this.slots.push(null as unknown as FieldSlot);
    }
    let slot = this.slots[slotIdx];
    const minCap = Math.max(256, requiredInstances);

    if (!slot) {
      const cap = Math.pow(2, Math.ceil(Math.log2(minCap)));
      const uniformBuffer = this.device.createBuffer({
        size: UNIFORM_BYTES,
        usage: BUF_UNIFORM | BUF_COPY_DST,
      });
      const uniformBufferExcess = this.device.createBuffer({
        size: UNIFORM_BYTES,
        usage: BUF_UNIFORM | BUF_COPY_DST,
      });
      const instanceBuffer = this.device.createBuffer({
        size: cap * BYTES_PER_INSTANCE,
        usage: BUF_STORAGE | BUF_COPY_DST,
      });
      const bindGroup = this.device.createBindGroup({
        layout: this.bindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: uniformBuffer } },
          { binding: 1, resource: { buffer: instanceBuffer } },
        ],
      });
      const bindGroupExcess = this.device.createBindGroup({
        layout: this.bindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: uniformBufferExcess } },
          { binding: 1, resource: { buffer: instanceBuffer } },
        ],
      });
      slot = {
        uniformBuffer,
        uniformBufferExcess,
        instanceBuffer,
        instanceCapacity: cap,
        staging: new Float32Array(cap * FLOATS_PER_INSTANCE),
        bindGroup,
        bindGroupExcess,
      };
      this.slots[slotIdx] = slot;
    } else if (slot.instanceCapacity < requiredInstances) {
      const cap = Math.pow(2, Math.ceil(Math.log2(minCap)));
      try {
        slot.instanceBuffer?.destroy();
      } catch {
        // ignore
      }
      slot.instanceBuffer = this.device.createBuffer({
        size: cap * BYTES_PER_INSTANCE,
        usage: BUF_STORAGE | BUF_COPY_DST,
      });
      slot.instanceCapacity = cap;
      slot.staging = new Float32Array(cap * FLOATS_PER_INSTANCE);
      slot.bindGroup = this.device.createBindGroup({
        layout: this.bindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: slot.uniformBuffer } },
          { binding: 1, resource: { buffer: slot.instanceBuffer } },
        ],
      });
      slot.bindGroupExcess = this.device.createBindGroup({
        layout: this.bindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: slot.uniformBufferExcess } },
          { binding: 1, resource: { buffer: slot.instanceBuffer } },
        ],
      });
    }
    return slot;
  }

  private buildSphereInstances(
    layer: FieldLayer,
    t: number,
    cam: CameraState,
    hdrLinear: boolean
  ): FieldPrim[] {
    const localT = t - (layer.from ?? 0);
    const colorsRaw = layer.colors && layer.colors.length > 0 ? layer.colors : ['#22C55E', '#A3E635', '#FACC15'];
    const parsedColors = colorsRaw.map(parseColorRgb01);
    const colorAxis = layer.colorAxis ?? 'x';
    const envAmp = sampleEnvelope(layer, t);
    const baseAmp = Math.max(0, evalAnimatable(layer.amplitude, t, 0.8));
    const amp = envAmp !== null ? baseAmp * (0.14 + 0.96 * envAmp) : baseAmp;
    const freq = layer.frequency ?? 2.0;
    const speed = layer.speed ?? 1.4;
    const phase = layer.phase ?? 0;
    const seed = layer.seed ?? 17;
    const glow = layer.glow ?? 0;

    const radius = Math.max(8, evalAnimatable(layer.radius, t, 140));
    const rotX = (evalAnimatable(layer.rotX, t, 12) * Math.PI) / 180;
    const rotY = (evalAnimatable(layer.rotY, t, localT * 28) * Math.PI) / 180;
    const rotZ = (evalAnimatable(layer.rotZ, t, 0) * Math.PI) / 180;
    const persp = Math.max(120, layer.perspective ?? 460);
    const depthFade = clamp(layer.depthFade ?? 0.88, 0, 1);
    const displace = layer.displace ?? 0.12;
    const sphereStyle = layer.sphereStyle ?? 'dots';
    const cavityLevel = clamp(layer.cavity ?? 0.42, 0, 0.85);
    const itemW = layer.itemWidth ?? Math.max(2.6, radius * (sphereStyle === 'ribbon' ? 0.056 : 0.04));
    const meridian = layer.meridianGrid ?? true;
    const layerBlur = Math.max(0, evalAnimatable(layer.blur, t, 0));
    const layerEmissive = clamp(evalAnimatable(layer.emissive, t, 0), 0, 8.0);
    const layerZ = evalAnimatable(layer.z, t, 0);
    const camAperture = clamp(cam.aperture ?? 0, 0, 1.5);
    const focusDist = cam.focusDistance ?? 0;

    const toOutputColor = (
      r01: number,
      g01: number,
      b01: number,
      gain: number
    ): [number, number, number] => {
      if (hdrLinear) {
        return [
          srgbChannelToLinear(r01) * gain,
          srgbChannelToLinear(g01) * gain,
          srgbChannelToLinear(b01) * gain,
        ];
      }
      return [clamp(r01, 0, 1), clamp(g01, 0, 1), clamp(b01, 0, 1)];
    };

    const cosX = Math.cos(rotX);
    const sinX = Math.sin(rotX);
    const cosY = Math.cos(rotY);
    const sinY = Math.sin(rotY);
    const cosZ = Math.cos(rotZ);
    const sinZ = Math.sin(rotZ);

    const out: FieldPrim[] = [];

    if (sphereStyle === 'ribbon') {
      const hasBands = Boolean(layer.bands && layer.bands.length > 0);
      const bandRowLen = hasBands ? (layer.bands![0]?.length ?? 0) : 0;
      const gridSide = hasBands ? Math.round(Math.sqrt(bandRowLen)) : 0;
      const is2dFieldBands = hasBands && gridSide >= 6 && gridSide * gridSide === bandRowLen;
      const isDualEdgeBands = !is2dFieldBands && hasBands && bandRowLen >= 40 && bandRowLen % 2 === 0;
      const dualK = isDualEdgeBands ? bandRowLen / 2 : 0;

      const depthBokeh = clamp(layer.depthBokeh ?? 0.8, 0, 1.5);
      const audioBoost = clamp(amp, 0.14, 1.35);

      // 0) Soft volumetric outer bokeh halo behind the orb when glow > 10
      if (glow > 10) {
        const [grTop, ggTop, gbTop] = sampleColorStops01(parsedColors, 0.65);
        const haloR = radius * (1.24 + clamp((glow - 10) / 46, 0, 0.32));
        const hAlpha = clamp(((glow - 10) / 28) * (0.14 + 0.14 * depthBokeh) * clamp(amp, 0.45, 1.15), 0.02, 0.32);
        const [hr, hg, hb] = toOutputColor(grTop, ggTop, gbTop, 1.0 + layerEmissive * 0.4);
        out.push({
          z: -radius * 3.0,
          x0: 0,
          y0: radius * 0.03,
          x1: 0,
          y1: radius * 0.03,
          r: haloR,
          coc: 0,
          fresnel: 0,
          kind: 2,
          cr: hr,
          cg: hg,
          cb: hb,
          alpha: hAlpha,
        });
      }

      const colCount = Math.max(20, Math.min(26, Math.round(Math.sqrt((layer.count ?? 720) * 0.72))));
      const frontSteps = 22;
      const backSteps = 15;
      const baseDotR = Math.max(1.45, Math.min(radius * 0.032, itemW * 0.52));
      const dynDisp = clamp(displace || 0.085, 0.04, 0.11);

      const sampleSliceBand = (colU: number, offset: number, count: number): number => {
        const bands = layer.bands!;
        const fps = layer.envelopeFps ?? 20;
        const t0 = layer.envelopeStart ?? (layer.from ?? 0);
        const fIdx = clamp((t - t0) * fps, 0, bands.length - 1);
        const f0 = Math.floor(fIdx);
        const f1 = Math.min(bands.length - 1, f0 + 1);
        const ft = fIdx - f0;
        const sm = ft * ft * (3 - 2 * ft);
        const bPos = clamp(colU, 0, 1) * (count - 1);
        const b0 = Math.floor(bPos);
        const b1 = Math.min(count - 1, b0 + 1);
        const bt = bPos - b0;
        const v0 = lerp(bands[f0][offset + b0] ?? 0, bands[f0][offset + b1] ?? 0, bt);
        const v1 = lerp(bands[f1][offset + b0] ?? v0, bands[f1][offset + b1] ?? v0, bt);
        return clamp(lerp(v0, v1, sm), 0, 1);
      };

      type ColNode = {
        sx: number;
        sy: number;
        z: number;
        alpha: number;
        r: number;
        crest: number;
        colorU: number;
        ny: number;
        sideLimb: number;
        fresnel: number;
        depth01: number;
      };

      const backPrims: FieldPrim[] = [];
      const frontPrims: FieldPrim[] = [];

      const colPhase = (rotY / (Math.PI * 2)) * 1.1;
      const tiltY = Math.sin(rotY * 0.65) * 0.03;
      const cY = Math.cos(tiltY);
      const sY = Math.sin(tiltY);
      const glowHdrLift = glow > 10 ? clamp((glow - 10) / 80, 0, 0.22) : 0;

      for (let s = 0; s < colCount; s++) {
        const rawU = (s / colCount + colPhase) % 1;
        const sliceU = rawU < 0 ? rawU + 1 : rawU;
        const tCol = sliceU * 2 - 1;
        const wrapFade = 1 - smoothstep(0.92, 1.0, Math.abs(tCol));
        if (wrapFade <= 0.01) continue;
        const ux = Math.sin(tCol * Math.PI * 0.465);
        const ySpan = Math.sqrt(Math.max(0.016, 1 - ux * ux));
        const edgeTaper = Math.pow(ySpan, 0.55);

        let merEnergy = 0.54;
        if (isDualEdgeBands) {
          const tNorm = sampleSliceBand(sliceU, 0, dualK);
          const bNorm = sampleSliceBand(sliceU, dualK, dualK);
          merEnergy = clamp(bNorm - tNorm, 0.16, 1.05);
        } else if (hasBands && !is2dFieldBands) {
          const mirror = layer.bandsSymmetric ?? bandRowLen <= 12;
          const bandU = mirror ? Math.abs(ux) : sliceU;
          merEnergy = clamp((sampleBand(layer, t, bandU) ?? 0.5) * 0.96 + 0.14, 0.14, 1.28);
        } else {
          const h1 = Math.sin(ux * 3.2 + localT * speed * 2.15 + phase + seed * 0.17);
          const h2 = Math.cos(ux * 5.4 - localT * speed * 1.45 + seed * 0.29);
          merEnergy = clamp(0.52 + (0.34 * h1 + 0.2 * h2) * audioBoost, 0.14, 1.18);
        }

        const pillWave =
          0.5 +
          0.48 * Math.sin(ux * 2.55 - localT * speed * 1.35 + phase * 1.15 + seed * 0.13) +
          (merEnergy - 0.5) * 0.65;
        const isPillCol = pillWave > 0.64;

        const frontCutY =
          -0.21 +
          0.17 * Math.sin(ux * 2.8 + localT * speed * 1.7 + phase) +
          0.09 * Math.cos(ux * 4.6 - localT * speed * 1.25 + seed * 0.37) +
          0.11 * ux * Math.cos(localT * speed * 0.48 + 0.4) +
          (merEnergy - 0.5) * 0.12;
        const lowerBowlStart = clamp(frontCutY + 0.42 + cavityLevel * 0.56, 0.3, 0.76);
        const sideLimb = smoothstep(0.75, 0.96, Math.abs(ux));

        for (const side of [-1, 1] as const) {
          const isBack = side < 0;
          const steps = isBack ? backSteps : frontSteps;
          const nodes: ColNode[] = [];

          for (let p = 0; p < steps; p++) {
            const latU = steps > 1 ? p / (steps - 1) : 0.5;
            const v = latU * 2 - 1;
            const uy = Math.sin(v * Math.PI * 0.485) * ySpan;
            const uzAbs = Math.sqrt(Math.max(0, 1 - ux * ux - uy * uy));
            const uz = side * uzAbs;

            const w1 = Math.sin(ux * 2.7 + uy * 1.25 + localT * speed * 1.85 + phase);
            const w2 = Math.cos(ux * 4.1 - uy * 1.75 - localT * speed * 1.4 + seed * 0.23);
            const w3 = Math.sin((ux * 1.8 - uy * 1.5 + uz * 1.2) * 1.45 + localT * speed * 2.0);
            const topSculpt =
              uy < 0
                ? -uy *
                  (0.045 * Math.sin(ux * 3.1 + localT * speed * 1.7 + phase) +
                    0.025 * Math.cos(ux * 5.2 - localT * speed * 1.3))
                : 0;
            const organic = 0.52 * w1 + 0.3 * w2 + 0.18 * w3;
            const r = radius * (1.0 + (organic * dynDisp * edgeTaper + topSculpt) * (0.48 + 0.62 * merEnergy));

            const x0 = ux * r * 1.06;
            const y0 = uy * r * 0.96;
            const z0 = uz * r;

            const x1 = x0 * cY + z0 * sY;
            const z1 = -x0 * sY + z0 * cY;
            const y2 = y0 * cosX - z1 * sinX;
            const z2 = y0 * sinX + z1 * cosX;
            const x3 = x1 * cosZ - y2 * sinZ;
            const y3 = x1 * sinZ + y2 * cosZ;

            const proj = persp / Math.max(40, persp - z2);
            const sx = x3 * proj;
            const sy = y3 * proj;
            const zNorm = clamp(z2 / (radius * 1.08), -1, 1);
            const depth01 = (zNorm + 1) * 0.5;
            const ny = clamp(y3 / (radius * 1.02), -1, 1);

            const upperBand = 1 - smoothstep(frontCutY - 0.05, frontCutY + 0.07, ny);
            const lowerBowl = smoothstep(lowerBowlStart - 0.12, lowerBowlStart + 0.26, ny);
            const rimArc = sideLimb * (1 - smoothstep(0.68, 0.94, ny)) * smoothstep(-0.72, -0.35, ny);

            let alpha = 0;
            let crest = 0;
            if (!isBack) {
              const cavityMask = cavityLevel > 0.04 ? Math.max(upperBand, rimArc * 0.96) : 1.0;
              crest = upperBand * smoothstep(-0.08, 0.32, zNorm);
              const archAlpha = upperBand * (0.9 + 0.1 * merEnergy) * (0.78 + 0.22 * depth01);
              const rimAlpha = rimArc * (0.8 + 0.18 * merEnergy);
              alpha = clamp(
                Math.max(archAlpha, rimAlpha) * lerp(1, cavityMask, clamp(cavityLevel * 2.5, 0, 1)) * wrapFade,
                0,
                0.99
              );
            } else {
              const bowlAlpha = lowerBowl * (0.24 + 0.34 * sideLimb + 0.12 * merEnergy) * (1 - smoothstep(0.92, 1.04, ny));
              const backSideAlpha = sideLimb * smoothstep(-0.1, 0.72, ny) * 0.32;
              alpha = clamp(Math.max(bowlAlpha, backSideAlpha) * wrapFade, 0, 0.52);
            }

            const dotR = baseDotR * proj * lerp(0.72, 1.18, depth01) * (0.86 + 0.22 * crest + 0.12 * merEnergy);
            const fresnel = clamp(Math.pow(1 - clamp(uzAbs, 0, 1), 2.1) * 0.85 + crest * 0.32, 0, 1.2);
            const colorU =
              colorAxis === 'y'
                ? clamp(0.88 - (ny + 0.85) * 0.48, 0, 1)
                : colorAxis === 'depth'
                  ? clamp(depth01 * 0.65 + crest * 0.35, 0, 1)
                  : colorAxis === 'amplitude'
                    ? clamp(merEnergy * 0.62 + crest * 0.38, 0, 1)
                    : clamp(sliceU * 0.75 + (1 - (ny + 1) * 0.5) * 0.25, 0, 1);

            nodes.push({ sx, sy, z: z2, alpha, r: dotR, crest, colorU, ny, sideLimb, fresnel, depth01 });
          }

          for (let i = 0; i < nodes.length; i++) {
            const a = nodes[i];
            if (a.alpha <= 0.04) continue;
            const b = i + 1 < nodes.length ? nodes[i + 1] : null;
            const segAlpha = b ? Math.min(a.alpha, b.alpha) : 0;

            if (isBack) {
              if (b && segAlpha > 0.05) {
                const avgZ = (a.z + b.z) * 0.5;
                const avgDepth01 = (a.depth01 + b.depth01) * 0.5;
                const focalCoc = camAperture > 0.001 ? Math.abs(layerZ + avgZ - focusDist) * camAperture * 0.015 : 0;
                const orbBokehCoc = depthBokeh * radius * 0.042 * Math.pow(clamp(1 - avgDepth01, 0, 1), 1.15);
                const [r01, g01, b01] = sampleColorStops01(parsedColors, (a.colorU + b.colorU) * 0.5);
                const [cr, cg, cb] = toOutputColor(r01, g01, b01, 1.0 + layerEmissive * 0.55);
                backPrims.push({
                  z: avgZ,
                  x0: a.sx,
                  y0: a.sy,
                  x1: b.sx,
                  y1: b.sy,
                  r: (a.r + b.r) * (0.48 + depthBokeh * 0.22),
                  coc: layerBlur + orbBokehCoc + focalCoc,
                  fresnel: (a.fresnel + b.fresnel) * 0.35,
                  kind: 0,
                  cr,
                  cg,
                  cb,
                  alpha: clamp(segAlpha * (0.76 + 0.18 * a.sideLimb), 0.04, 0.72),
                });
              }
            } else if (a.sideLimb > 0.42 && b && segAlpha > 0.14) {
              const avgZ = (a.z + b.z) * 0.5;
              const avgDepth01 = (a.depth01 + b.depth01) * 0.5;
              const focalCoc = camAperture > 0.001 ? Math.abs(layerZ + avgZ - focusDist) * camAperture * 0.015 : 0;
              const rimBokehCoc = depthBokeh * radius * 0.014 * Math.pow(clamp(1 - avgDepth01, 0, 1), 1.5);
              const [r01, g01, b01] = sampleColorStops01(parsedColors, (a.colorU + b.colorU) * 0.5);
              const spec = 0.14;
              const gain = 1.0 + layerEmissive + glowHdrLift * 0.85;
              const [cr, cg, cb] = toOutputColor(lerp(r01, 1, spec), lerp(g01, 1, spec), lerp(b01, 1, spec), gain);
              frontPrims.push({
                z: avgZ,
                x0: a.sx,
                y0: a.sy,
                x1: b.sx,
                y1: b.sy,
                r: (a.r + b.r) * (0.49 + 0.16 * a.sideLimb),
                coc: layerBlur + rimBokehCoc + focalCoc,
                fresnel: clamp((a.fresnel + b.fresnel) * 0.65 + 0.25, 0, 1.3),
                kind: 0,
                cr,
                cg,
                cb,
                alpha: clamp(segAlpha * 0.94, 0.1, 0.98),
              });
            } else if (isPillCol && b && segAlpha > 0.35 && a.crest > 0.4 && b.crest > 0.32) {
              const avgZ = (a.z + b.z) * 0.5;
              const avgDepth01 = (a.depth01 + b.depth01) * 0.5;
              const focalCoc = camAperture > 0.001 ? Math.abs(layerZ + avgZ - focusDist) * camAperture * 0.015 : 0;
              const frontBokehCoc = depthBokeh * radius * 0.008 * Math.pow(clamp(1 - avgDepth01, 0, 1), 1.8);
              const [r01, g01, b01] = sampleColorStops01(parsedColors, (a.colorU + b.colorU) * 0.5);
              const spec = 0.16 * a.crest;
              const gain = 1.0 + layerEmissive + glowHdrLift * (0.4 + 0.6 * a.crest);
              const [cr, cg, cb] = toOutputColor(lerp(r01, 1, spec), lerp(g01, 1, spec), lerp(b01, 1, spec), gain);
              frontPrims.push({
                z: avgZ,
                x0: a.sx,
                y0: a.sy,
                x1: b.sx,
                y1: b.sy,
                r: (a.r + b.r) * 0.48,
                coc: layerBlur + frontBokehCoc + focalCoc,
                fresnel: clamp((a.fresnel + b.fresnel) * 0.5, 0, 1.2),
                kind: 0,
                cr,
                cg,
                cb,
                alpha: clamp(segAlpha * 1.0, 0, 0.99),
              });
            } else {
              const focalCoc = camAperture > 0.001 ? Math.abs(layerZ + a.z - focusDist) * camAperture * 0.015 : 0;
              const frontBokehCoc = depthBokeh * radius * 0.012 * Math.pow(clamp(1 - a.depth01, 0, 1), 1.6);
              const [r01, g01, b01] = sampleColorStops01(parsedColors, a.colorU);
              const spec = 0.16 * a.crest;
              const gain = 1.0 + layerEmissive + glowHdrLift * (0.35 + 0.65 * a.crest);
              const [cr, cg, cb] = toOutputColor(lerp(r01, 1, spec), lerp(g01, 1, spec), lerp(b01, 1, spec), gain);
              frontPrims.push({
                z: a.z,
                x0: a.sx,
                y0: a.sy,
                x1: a.sx,
                y1: a.sy,
                r: Math.max(1.0, a.r * 1.04),
                coc: layerBlur + frontBokehCoc + focalCoc,
                fresnel: a.fresnel,
                kind: 0,
                cr,
                cg,
                cb,
                alpha: a.alpha,
              });
            }
          }
        }
      }

      backPrims.sort((a, b) => a.z - b.z);
      for (let i = 0; i < backPrims.length; i++) out.push(backPrims[i]);

      // Hollow center pitch-black cavity occlusion disc right between rear bowl and front glowing arch
      if (cavityLevel > 0.04) {
        const coreAlpha = clamp(cavityLevel * 1.48, 0.35, 0.88);
        out.push({
          z: 0,
          x0: 0,
          y0: radius * 0.1,
          x1: 0,
          y1: radius * 0.1,
          r: radius * 0.76,
          coc: 0,
          fresnel: 0,
          kind: 1,
          cr: 0,
          cg: 0,
          cb: 0,
          alpha: coreAlpha,
        });
      }

      frontPrims.sort((a, b) => a.z - b.z);
      for (let i = 0; i < frontPrims.length; i++) out.push(frontPrims[i]);
      return out;
    }

    // Classic 3D instanced point-lattice sphere ('dots') with continuous depth bokeh + Fresnel rim glow
    const depthBokeh = clamp(layer.depthBokeh ?? 0.55, 0, 1.5);
    const shape = layer.shape ?? 'circle';
    const kindFlag = shape === 'ring' ? 3 : shape === 'diamond' ? 4 : shape === 'square' ? 5 : 0;
    const dotPrims: FieldPrim[] = [];

    const pushDot = (ux: number, uy: number, uz: number, lonU: number, latU: number) => {
      const waveA = Math.sin(lonU * Math.PI * 2 * Math.max(1, Math.round(freq)) + localT * speed * 2.2 + phase);
      const waveB = Math.cos(latU * Math.PI * 2.0 - localT * speed * 1.8 + seed);
      const bandVal = layer.bands && layer.bands.length > 0 ? sampleBand(layer, t, Math.abs(ux)) : null;
      const energy = clamp(
        bandVal !== null ? bandVal * 0.72 + ((waveA * 0.55 + waveB * 0.45) * 0.5 + 0.5) * 0.28 : (waveA * 0.55 + waveB * 0.45) * 0.5 + 0.5,
        0,
        1.25
      );
      const disp = 1 + (energy - 0.5) * 2 * displace * amp;
      const x = ux * radius * disp;
      const y = uy * radius * disp;
      const z = uz * radius * disp;

      const x1 = x * cosY + z * sinY;
      const z1 = -x * sinY + z * cosY;
      const y2 = y * cosX - z1 * sinX;
      const z2 = y * sinX + z1 * cosX;
      const x3 = x1 * cosZ - y2 * sinZ;
      const y3 = x1 * sinZ + y2 * cosZ;

      const proj = persp / Math.max(40, persp - z2);
      const depthNorm = clamp((z2 / (radius * 1.1) + 1) * 0.5, 0, 1);
      const frontFactor = Math.pow(depthNorm, 1.45);
      const nzAbs = clamp(Math.abs(z2 / Math.max(1, radius * 1.05)), 0, 1);
      const fresnel = Math.pow(1 - nzAbs, 2.2);
      const rimFactor = fresnel * 0.58;
      const upperMask = clamp(0.76 - uy * 0.68 + (energy - 0.5) * 0.35, 0.08, 1.0);
      const alpha = clamp(
        Math.max(lerp(1 - depthFade, 1.0, frontFactor) * Math.pow(upperMask, 1.2), rimFactor * (0.48 + 0.52 * upperMask)),
        0.04,
        1.0
      );
      const sz = Math.max(0.8, itemW * 0.52 * proj * lerp(0.55, 1.25, depthNorm) * (0.78 + 0.34 * energy));
      const colorU =
        colorAxis === 'y'
          ? clamp((uy + 1) * 0.5, 0, 1)
          : colorAxis === 'depth'
            ? depthNorm
            : colorAxis === 'amplitude'
              ? clamp(energy, 0, 1)
              : clamp((x3 / (radius * 1.1) + 1) * 0.5, 0, 1);

      const focalCoc = camAperture > 0.001 ? Math.abs(layerZ + z2 - focusDist) * camAperture * 0.015 : 0;
      const orbBokehCoc = depthBokeh * radius * 0.042 * Math.pow(clamp(1 - depthNorm, 0, 1), 1.35);
      const [r01, g01, b01] = sampleColorStops01(parsedColors, colorU);
      const glowLift = glow > 6 ? clamp((glow - 6) / 60, 0, 0.24) * (0.3 + 0.7 * frontFactor) : 0;
      const [cr, cg, cb] = toOutputColor(r01, g01, b01, 1.0 + layerEmissive + glowLift);

      dotPrims.push({
        z: z2,
        x0: x3 * proj,
        y0: y3 * proj,
        x1: x3 * proj,
        y1: y3 * proj,
        r: sz,
        coc: layerBlur + orbBokehCoc + focalCoc,
        fresnel: clamp(fresnel * 1.15, 0, 1.25),
        kind: kindFlag,
        cr,
        cg,
        cb,
        alpha,
      });
    };

    if (meridian) {
      const total = Math.max(48, Math.round(layer.count ?? 420));
      const meridians = Math.max(12, Math.round(Math.sqrt(total * 1.35)));
      const parallels = Math.max(8, Math.round(total / meridians));
      for (let m = 0; m < meridians; m++) {
        const lonU = m / meridians;
        const lon = lonU * Math.PI * 2;
        for (let p = 1; p < parallels; p++) {
          const latU = p / parallels;
          const lat = (latU - 0.5) * Math.PI * 0.92;
          const cosLat = Math.cos(lat);
          pushDot(cosLat * Math.cos(lon), Math.sin(lat), cosLat * Math.sin(lon), lonU, latU);
        }
      }
    } else {
      const total = Math.max(32, Math.round(layer.count ?? 360));
      const golden = Math.PI * (3 - Math.sqrt(5));
      for (let i = 0; i < total; i++) {
        const latU = (i + 0.5) / total;
        const uy = 1 - 2 * latU;
        const rRing = Math.sqrt(Math.max(0, 1 - uy * uy));
        const lon = golden * i;
        pushDot(
          Math.cos(lon) * rRing,
          uy,
          Math.sin(lon) * rRing,
          ((lon % (Math.PI * 2)) + Math.PI * 2) / (Math.PI * 2),
          latU
        );
      }
    }

    if (glow > 10) {
      const [gr, gg, gb] = sampleColorStops01(parsedColors, 0.5);
      const [hr, hg, hb] = toOutputColor(gr, gg, gb, 1.0 + layerEmissive * 0.35);
      out.push({
        z: -radius * 3.0,
        x0: 0,
        y0: 0,
        x1: 0,
        y1: 0,
        r: radius * (1.26 + clamp((glow - 10) / 48, 0, 0.3)),
        coc: 0,
        fresnel: 0,
        kind: 2,
        cr: hr,
        cg: hg,
        cb: hb,
        alpha: clamp((glow - 10) / 72, 0.04, 0.28),
      });
    }

    dotPrims.sort((a, b) => a.z - b.z);
    for (let i = 0; i < dotPrims.length; i++) out.push(dotPrims[i]);
    return out;
  }

  encodeLayer(
    slotIdx: number,
    encoder: any,
    targetView: any,
    targetFormat: StageTextureFormat,
    hdrLinear: boolean,
    scene: MotionScene,
    layer: FieldLayer,
    tSec: number,
    cam: CameraState,
    srcW: number,
    srcH: number
  ): void {
    const opacity = clamp(evalAnimatable(layer.opacity, tSec, 1), 0, 1);
    if (opacity <= 0.002) return;

    const prims = this.buildSphereInstances(layer, tSec, cam, hdrLinear);
    if (prims.length === 0) return;

    const slot = this.ensureSlot(slotIdx, prims.length);
    const buf = slot.staging;
    for (let i = 0; i < prims.length; i++) {
      const p = prims[i];
      const o = i * FLOATS_PER_INSTANCE;
      buf[o + 0] = p.x0;
      buf[o + 1] = p.y0;
      buf[o + 2] = p.x1;
      buf[o + 3] = p.y1;
      buf[o + 4] = p.r;
      buf[o + 5] = p.coc;
      buf[o + 6] = p.fresnel;
      buf[o + 7] = p.kind;
      buf[o + 8] = p.cr;
      buf[o + 9] = p.cg;
      buf[o + 10] = p.cb;
      buf[o + 11] = p.alpha;
    }

    // Default x/y = 0 matching Canvas 2D renderer2d.ts; separate world Z perspective (1200) from sphere projection
    const lx = evalAnimatable(layer.x, tSec, 0);
    const ly = evalAnimatable(layer.y, tSec, 0);
    const s = evalAnimatable(layer.scale, tSec, 1);
    const sx = layer.scaleX !== undefined ? evalAnimatable(layer.scaleX, tSec, 1) : s;
    const sy = layer.scaleY !== undefined ? evalAnimatable(layer.scaleY, tSec, 1) : s;
    const lrotRad = (evalAnimatable(layer.rotate, tSec, 0) * Math.PI) / 180;
    const layerZ = evalAnimatable(layer.z, tSec, 0);
    const stagePersp = 1200;
    const perspScale = stagePersp / Math.max(60, stagePersp - layerZ);
    const pxScale = Math.max(0.5, (srcW / Math.max(1, scene.width) + srcH / Math.max(1, scene.height)) * 0.5);
    const aaPx = 1.25 / pxScale;

    const rawBlend = layer.blendMode ?? 'source-over';
    const isHdrScreen = rawBlend === 'screen' && hdrLinear;
    const uData = new Float32Array([
      scene.width,
      scene.height,
      srcW,
      srcH,
      cam.x,
      cam.y,
      cam.zoom,
      (cam.rotate * Math.PI) / 180,
      lx,
      ly,
      sx,
      sy,
      lrotRad,
      opacity,
      perspScale,
      aaPx,
      hdrLinear ? 1.0 : 0.0,
      isHdrScreen ? 1.0 : 0.0,
      0.0,
      0.0,
    ]);

    this.device.queue.writeBuffer(slot.uniformBuffer, 0, uData);
    this.device.queue.writeBuffer(slot.instanceBuffer, 0, buf, 0, prims.length * FLOATS_PER_INSTANCE);

    const primaryMode: 'source-over' | 'lighter' | 'screen' =
      rawBlend === 'lighter' ? 'lighter' : rawBlend === 'screen' ? 'screen' : 'source-over';
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: targetView,
          loadOp: 'load',
          storeOp: 'store',
        },
      ],
    });
    pass.setPipeline(this.getPipeline(targetFormat, primaryMode));
    pass.setBindGroup(0, slot.bindGroup);
    pass.draw(6, prims.length, 0, 0);
    pass.end();

    // Pass 2 for continuous HDR screen blend: emit strictly > 1.0 HDR excess additively (zero flash pop!)
    if (isHdrScreen) {
      const layerEmissive = clamp(evalAnimatable(layer.emissive, tSec, 0), 0, 8.0);
      if (layerEmissive > 0.001 || (layer.glow ?? 0) > 10) {
        const uExcess = new Float32Array(uData);
        uExcess[17] = 2.0;
        this.device.queue.writeBuffer(slot.uniformBufferExcess, 0, uExcess);
        const pass2 = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: targetView,
              loadOp: 'load',
              storeOp: 'store',
            },
          ],
        });
        pass2.setPipeline(this.getPipeline(targetFormat, 'lighter'));
        pass2.setBindGroup(0, slot.bindGroupExcess);
        pass2.draw(6, prims.length, 0, 0);
        pass2.end();
      }
    }
  }

  dispose(): void {
    for (const s of this.slots) {
      try {
        s?.uniformBuffer?.destroy();
        s?.uniformBufferExcess?.destroy();
        s?.instanceBuffer?.destroy();
      } catch {
        // ignore
      }
    }
    this.slots.length = 0;
    this.pipelines.clear();
  }
}
