import { clamp } from './math.js';

export interface CameraBokehOptions {
  /** Number of aperture iris blades: 0 = smooth circular, 3..12 = polygonal cinema iris (default 6). */
  blades?: number;
  /** Iris blade curvature 0..1 (0 = razor-straight polygon edges, 1 = pure circle; default 0.22). */
  bladeCurvature?: number;
  /** Iris blade rotation in degrees (default 15). */
  rotation?: number;
  /** Vertical anamorphic oval bokeh squeeze (1.0 = spherical, 1.4..2.0 = cinema oval; default 1.0). */
  anamorphic?: number;
  /** Corner optical vignetting ("cat's-eye" lemon bokeh near lens edges, 0..1; default 0.38). */
  catsEye?: number;
  /** Spherical aberration outer bokeh rim brightening ("soap-bubble" edge ring, 0..1; default 0.32). */
  rim?: number;
  /** Linear HDR specular highlight emphasis for luminous bokeh discs (0..4; default 1.4). */
  highlightGain?: number;
  /** Linear luminance threshold for HDR specular bokeh emphasis (0.1..3; default 0.65). */
  highlightThreshold?: number;
  /** Longitudinal chromatic aberration — subtle warm/cyan bokeh fringe (0..1; default 0.22). */
  chromatic?: number;
  /** Maximum Circle of Confusion radius in pixels at 1080p reference height (6..160; default 84). */
  maxRadius?: number;
  /** Thin-lens Circle of Confusion sensitivity scale (default 1.0). */
  scale?: number;
}

export type ResolvedCameraBokeh = Required<CameraBokehOptions>;

export const DEFAULT_CAMERA_BOKEH: ResolvedCameraBokeh = {
  blades: 6,
  bladeCurvature: 0.22,
  rotation: 15,
  anamorphic: 1.0,
  catsEye: 0.38,
  rim: 0.32,
  highlightGain: 1.4,
  highlightThreshold: 0.65,
  chromatic: 0.22,
  maxRadius: 84,
  scale: 1.0,
};

/** Resolves partial `CameraBokehOptions` with clamped cinema defaults. */
export function resolveCameraBokeh(opts?: CameraBokehOptions): ResolvedCameraBokeh {
  if (!opts) return { ...DEFAULT_CAMERA_BOKEH };
  const rawBlades = opts.blades ?? DEFAULT_CAMERA_BOKEH.blades;
  const blades = rawBlades <= 0 ? 0 : clamp(Math.round(rawBlades), 3, 12);
  return {
    blades,
    bladeCurvature: clamp(opts.bladeCurvature ?? DEFAULT_CAMERA_BOKEH.bladeCurvature, 0, 1),
    rotation: Number.isFinite(opts.rotation) ? (opts.rotation as number) : DEFAULT_CAMERA_BOKEH.rotation,
    anamorphic: clamp(opts.anamorphic ?? DEFAULT_CAMERA_BOKEH.anamorphic, 0.5, 2.5),
    catsEye: clamp(opts.catsEye ?? DEFAULT_CAMERA_BOKEH.catsEye, 0, 1),
    rim: clamp(opts.rim ?? DEFAULT_CAMERA_BOKEH.rim, 0, 1.5),
    highlightGain: clamp(opts.highlightGain ?? DEFAULT_CAMERA_BOKEH.highlightGain, 0, 5),
    highlightThreshold: clamp(opts.highlightThreshold ?? DEFAULT_CAMERA_BOKEH.highlightThreshold, 0.05, 4),
    chromatic: clamp(opts.chromatic ?? DEFAULT_CAMERA_BOKEH.chromatic, 0, 1.5),
    maxRadius: clamp(opts.maxRadius ?? DEFAULT_CAMERA_BOKEH.maxRadius, 4, 160),
    scale: clamp(opts.scale ?? DEFAULT_CAMERA_BOKEH.scale, 0.1, 4),
  };
}

export interface ApertureOutlineParams {
  /** Maximum tip radius relative to unit-area circle (used for conservative reach bounds). */
  tipMax: number;
  /** Circular-arc radius of each curved iris blade (`1 / curvature`). */
  arcRadius: number;
  /** Offset of each blade arc center from the optical axis so total aperture area == PI. */
  arcOffset: number;
  /** Active blade count (`0` for pure circle, `3..12` for curved polygon). */
  blades: number;
}

/**
 * Exact area-preserving curved-blade iris solver (adapted from `three-cinematic-dof`, MIT).
 *
 * Models each iris blade as a circular arc of radius `arc = 1 / curvature` shifted by `d`
 * from the optical axis, solving `d` via bisection so total aperture area equals `PI`
 * regardless of blade count or curvature.
 */
export function computeApertureOutline(blades: number, bladeCurvature: number): ApertureOutlineParams {
  const n = blades < 3 || bladeCurvature >= 0.995 ? 0 : clamp(Math.round(blades), 3, 12);
  if (n === 0) {
    return { tipMax: 1.0, arcRadius: 1.0, arcOffset: 0.0, blades: 0 };
  }

  const curvature = clamp(bladeCurvature, 0.02, 1.0);
  const sector = (2 * Math.PI) / n;
  const arc = 1 / curvature;

  const area = (d: number): number => {
    let sum = 0;
    for (let i = 0; i < 64; i++) {
      const a = ((i + 0.5) / 64 - 0.5) * sector;
      const sa = Math.sin(a);
      const r = -d * Math.cos(a) + Math.sqrt(Math.max(0, arc * arc - d * d * sa * sa));
      sum += r * r;
    }
    return (sum * Math.PI) / 64;
  };

  let lo = 0;
  let hi = arc;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) * 0.5;
    if (area(mid) > Math.PI) lo = mid;
    else hi = mid;
  }

  const d = (lo + hi) * 0.5;
  const c = Math.cos(sector * 0.5);
  const tipMax = Math.sqrt(Math.max(0, arc * arc - d * d * (1 - c * c))) - d * c;
  return { tipMax: tipMax + 0.002, arcRadius: arc, arcOffset: d, blades: n };
}

/**
 * Pure CPU reference for the physical thin-lens signed Circle of Confusion (in pixels at 1080p).
 * Negative = foreground (closer than focal plane), 0 = sharp focus, Positive = background.
 */
export function computeThinLensSignedCoC(
  viewDepth: number,
  focusDistance: number,
  aperture: number,
  scale = 1.0,
  maxRadius = 84,
  near = 10
): number {
  if (aperture <= 1e-5) return 0;
  const z = Math.max(near, viewDepth);
  const zf = Math.max(near, focusDistance);
  const raw = ((z - zf) / z) * aperture * 64.0 * scale;
  return clamp(raw, -maxRadius, maxRadius);
}

/**
 * Layout of the packed multi-scale cell pyramid atlas (`L1..L5`: cell sizes `2, 4, 8, 16, 32`).
 * All 5 levels sit side-by-side in a single `atlasW x atlasH` `rgba16float` texture pair.
 */
export interface BokehPyramidLayout {
  fullW: number;
  fullH: number;
  coarseW: number;
  coarseH: number;
  atlasW: number;
  atlasH: number;
  /** X-offset of each level `L = 1..5` inside the atlas. */
  offsets: [number, number, number, number, number];
  /** Width of each level `L = 1..5`. */
  widths: [number, number, number, number, number];
  /** Height of each level `L = 1..5`. */
  heights: [number, number, number, number, number];
}

export function computeBokehPyramidLayout(fullW: number, fullH: number): BokehPyramidLayout {
  const fw = Math.max(2, Math.round(fullW));
  const fh = Math.max(2, Math.round(fullH));
  const w1 = Math.max(1, Math.ceil(fw / 2));
  const h1 = Math.max(1, Math.ceil(fh / 2));
  const w2 = Math.max(1, Math.ceil(fw / 4));
  const h2 = Math.max(1, Math.ceil(fh / 4));
  const w3 = Math.max(1, Math.ceil(fw / 8));
  const h3 = Math.max(1, Math.ceil(fh / 8));
  const w4 = Math.max(1, Math.ceil(fw / 16));
  const h4 = Math.max(1, Math.ceil(fh / 16));
  const w5 = Math.max(1, Math.ceil(fw / 32));
  const h5 = Math.max(1, Math.ceil(fh / 32));

  const o1 = 0;
  const o2 = o1 + w1;
  const o3 = o2 + w2;
  const o4 = o3 + w3;
  const o5 = o4 + w4;

  return {
    fullW: fw,
    fullH: fh,
    coarseW: w1,
    coarseH: h1,
    atlasW: o5 + w5,
    atlasH: h1,
    offsets: [o1, o2, o3, o4, o5],
    widths: [w1, w2, w3, w4, w5],
    heights: [h1, h2, h3, h4, h5],
  };
}

/**
 * Uniform buffer size for the Analytical Multi-Scale Bokeh Pipeline (`128` bytes = `32` floats).
 *
 * Layout:
 *  - b0: (fullW, fullH, maxRadiusPx, blades)
 *  - b1: (bladeCurvature, rotationRad, anamorphic, catsEye)
 *  - b2: (rim, highlightGain, highlightThreshold, chromatic)
 *  - b3: (frameIndex, bokehScale, tipMax, arcRadius)
 *  - b4: (arcOffset, atlasW, atlasH, sideFlag: 0=near, 1=far)
 *  - b5: (o1, o2, o3, o4)
 *  - b6: (o5, w1, h1, w2)
 *  - b7: (h2, w3, h3, w4)
 */
export const BOKEH_UNIFORM_BYTES = 128;

export function packBokehUniforms(
  bokeh: ResolvedCameraBokeh,
  outWidth: number,
  outHeight: number,
  frameIndex = 0,
  sideFlag = 1
): Float32Array {
  const buf = new Float32Array(32);
  const layout = computeBokehPyramidLayout(outWidth, outHeight);
  const outline = computeApertureOutline(bokeh.blades, bokeh.bladeCurvature);
  const resScale = Math.max(1, outHeight) / 1080;

  buf[0] = layout.fullW;
  buf[1] = layout.fullH;
  buf[2] = clamp(bokeh.maxRadius * resScale, 4, 240);
  buf[3] = outline.blades;

  buf[4] = bokeh.bladeCurvature;
  buf[5] = (bokeh.rotation * Math.PI) / 180;
  buf[6] = bokeh.anamorphic;
  buf[7] = bokeh.catsEye;

  buf[8] = bokeh.rim;
  buf[9] = bokeh.highlightGain;
  buf[10] = bokeh.highlightThreshold;
  buf[11] = bokeh.chromatic;

  buf[12] = Number.isFinite(frameIndex) ? frameIndex : 0;
  buf[13] = bokeh.scale;
  buf[14] = outline.tipMax;
  buf[15] = outline.arcRadius;

  buf[16] = outline.arcOffset;
  buf[17] = layout.atlasW;
  buf[18] = layout.atlasH;
  buf[19] = sideFlag;

  buf[20] = layout.offsets[0];
  buf[21] = layout.offsets[1];
  buf[22] = layout.offsets[2];
  buf[23] = layout.offsets[3];

  buf[24] = layout.offsets[4];
  buf[25] = layout.widths[0];
  buf[26] = layout.heights[0];
  buf[27] = layout.widths[1];

  buf[28] = layout.heights[1];
  buf[29] = layout.widths[2];
  buf[30] = layout.heights[2];
  buf[31] = layout.widths[3];
  return buf;
}

/** Shared WGSL uniform struct & analytical iris/band helpers used by all bokeh passes. */
const BOKEH_COMMON_WGSL = /* wgsl */ `
struct BokehUniforms {
  // b0: (fullW, fullH, maxRadiusPx, blades)
  b0: vec4<f32>,
  // b1: (bladeCurvature, rotationRad, anamorphic, catsEye)
  b1: vec4<f32>,
  // b2: (rim, highlightGain, highlightThreshold, chromatic)
  b2: vec4<f32>,
  // b3: (frameIndex, bokehScale, tipMax, arcRadius)
  b3: vec4<f32>,
  // b4: (arcOffset, atlasW, atlasH, sideFlag)
  b4: vec4<f32>,
  // b5: (o1, o2, o3, o4)
  b5: vec4<f32>,
  // b6: (o5, w1, h1, w2)
  b6: vec4<f32>,
  // b7: (h2, w3, h3, w4)
  b7: vec4<f32>,
};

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

// Smooth partition-of-unity octave weights across blur radius r (in pixels):
// L0: 0..5, L1: 5..10, L2: 10..20, L3: 20..40, L4: 40..80, L5: 80..maxR
fn blurPresence(r: f32) -> f32 {
  return smoothstep(0.75, 1.85, r);
}

fn bandWeight(r: f32, level: i32) -> f32 {
  let pres = blurPresence(r);
  if (pres <= 0.0001) { return 0.0; }
  if (level == 0) {
    return pres * (1.0 - smoothstep(4.25, 5.0, r));
  }
  if (level == 1) {
    return smoothstep(4.25, 5.0, r) * (1.0 - smoothstep(8.5, 10.0, r));
  }
  if (level == 2) {
    return smoothstep(8.5, 10.0, r) * (1.0 - smoothstep(17.0, 20.0, r));
  }
  if (level == 3) {
    return smoothstep(17.0, 20.0, r) * (1.0 - smoothstep(34.0, 40.0, r));
  }
  if (level == 4) {
    return smoothstep(34.0, 40.0, r) * (1.0 - smoothstep(68.0, 80.0, r));
  }
  return smoothstep(68.0, 80.0, r);
}

// Exact analytical area-preserving curved-blade iris radius in direction offset.
// Real camera lenses invert the aperture outline behind focus (far) vs in front (near).
fn apertureOutline(offset: vec2<f32>, far: bool, u: BokehUniforms) -> f32 {
  let blades = u.b0.w;
  let curvature = u.b1.x;
  if (blades < 2.5 || curvature >= 0.995) {
    return 1.0;
  }
  let squeeze = 1.0 / max(u.b1.z, 0.5);
  let d = vec2<f32>(offset.x * squeeze, offset.y);
  let lenD = length(d);
  if (lenD <= 1e-5) { return 1.0; }
  let dir = select(vec2<f32>(-d.x, d.y), vec2<f32>(d.x, -d.y), far);
  let angle = atan2(dir.y, dir.x) - u.b1.y;
  let sector = 6.2831853 / blades;
  let halfSec = sector * 0.5;
  let wrapped = ((angle % sector) + sector) % sector - halfSec;
  let ca = cos(wrapped);
  let sa2 = max(0.0, 1.0 - ca * ca);
  let arcR = u.b3.w;
  let arcD = u.b4.x;
  return max(0.15, sqrt(max(arcR * arcR - arcD * arcD * sa2, 0.0)) - ca * arcD);
}

// Corner optical vignetting ("cat's-eye" lemon clipping near lens periphery)
fn catsEyeFactor(offset: vec2<f32>, radius: f32, screenCentered: vec2<f32>, u: BokehUniforms) -> f32 {
  let ce = u.b1.w;
  if (ce <= 0.001) { return 1.0; }
  let squeeze = 1.0 / max(u.b1.z, 0.5);
  let diskPos = vec2<f32>(offset.x * squeeze, offset.y) / max(radius, 1.0);
  let pupilDist = length(diskPos + screenCentered * (1.25 * ce));
  return 1.0 - smoothstep(0.92, 1.10, pupilDist);
}

// Analytical area-conserving coverage share of a cell's aperture disc at offset (in pixels).
// Returns vec2(cover [0..1], energyShare [1/px^2]).
fn analyticalShare(offset: vec2<f32>, radius: f32, spreadVar: f32, far: bool, screenCentered: vec2<f32>, u: BokehUniforms) -> vec2<f32> {
  let squeeze = 1.0 / max(u.b1.z, 0.5);
  let dist = length(vec2<f32>(offset.x * squeeze, offset.y));
  let outline = apertureOutline(offset, far, u);
  let edge2 = max(spreadVar, 0.0) * 6.0 + 1.0;
  let edge = sqrt(edge2);
  let rEdge = radius * outline;
  let rawCover = clamp((rEdge - dist) / edge + 0.5, 0.0, 1.0);
  if (rawCover <= 0.0001) { return vec2<f32>(0.0); }
  let ce = catsEyeFactor(offset, radius, screenCentered, u);
  let cover = rawCover * ce;
  // Subtle spherical-aberration bright rim ("soap-bubble" optical lens edge)
  let rFrac = clamp(dist / max(rEdge, 0.5), 0.0, 1.0);
  let rimBoost = 1.0 + u.b2.x * smoothstep(0.68, 0.99, rFrac) * smoothstep(3.0, 16.0, radius);
  let denom = (radius * radius + edge2 / 12.0) * 3.14159265;
  let share = (cover * squeeze) / max(denom, 1.0);
  return vec2<f32>(share, share * rimBoost);
}

fn hdrLuminance(c: vec3<f32>) -> f32 {
  return dot(max(c, vec3<f32>(0.0)), vec3<f32>(0.2126, 0.7152, 0.0722));
}
`;

/**
 * Pass 1: Renders exact thin-lens signed Circle of Confusion & view depth into `cocTex` (`rgba16float`)
 * without fractional alpha blending (direct overwrite with crisp coverage cutoff).
 */
export const STAGE3D_COC_WGSL = /* wgsl */ `
struct QuadUniforms {
  currMVP: mat4x4<f32>,
  prevMVP: mat4x4<f32>,
  modelView: mat4x4<f32>,
  q0: vec4<f32>,
  q1: vec4<f32>,
  q2: vec4<f32>,
  q3: vec4<f32>,
};

struct BokehUniforms {
  b0: vec4<f32>,
  b1: vec4<f32>,
  b2: vec4<f32>,
  b3: vec4<f32>,
  b4: vec4<f32>,
  b5: vec4<f32>,
  b6: vec4<f32>,
  b7: vec4<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var quadTex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> u: QuadUniforms;
@group(0) @binding(3) var<uniform> b: BokehUniforms;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) viewDepth: f32,
};

@vertex
fn vs_coc(@builtin(vertex_index) vid: u32) -> VsOut {
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0,  1.0), vec2<f32>( 1.0,  1.0), vec2<f32>( 1.0, -1.0),
    vec2<f32>(-1.0,  1.0), vec2<f32>( 1.0, -1.0), vec2<f32>(-1.0, -1.0)
  );
  let c = corners[vid];
  let localPos = vec4<f32>(c.x * u.q0.x, c.y * u.q0.y, 0.0, 1.0);
  let viewPos = u.modelView * localPos;
  var out: VsOut;
  out.pos = u.currMVP * localPos;
  out.uv = vec2<f32>(c.x * 0.5 + 0.5, 0.5 - c.y * 0.5);
  out.viewDepth = -viewPos.z;
  return out;
}

@fragment
fn fs_coc(inp: VsOut) -> @location(0) vec4<f32> {
  let op = u.q0.z;
  let texA = textureSampleLevel(quadTex, samp, inp.uv, 0.0).a * op;
  if (texA <= 0.015) { discard; }

  let nearP = max(u.q3.x, 1.0);
  let z = max(inp.viewDepth, nearP);
  let zf = max(u.q1.x, nearP);
  let aperture = u.q1.y;
  let resScale = max(b.b0.y, 1.0) / 1080.0;
  let maxR = max(b.b0.z, 4.0);
  let cocScale = max(b.b3.y, 0.1);

  let signedCoC = clamp(((z - zf) / z) * aperture * 64.0 * cocScale * resScale, -maxR, maxR);
  return vec4<f32>(signedCoC, z, clamp(texA, 0.015, 1.0), 1.0);
}
`;

/**
 * Pass 2a: Builds the packed Multi-Scale Luminance-Weighted Cell Pyramid (`L1..L4` directly from
 * `hdrTex`/`cocTex`, plus `L5` `16x16` parts in a separate small target or `L5` direct reduction).
 *
 * Writes MRT:
 *  - `@location(0)` `cellLight`:  `(meanR, meanG, meanB, weightedCount)`
 *  - `@location(1)` `cellMoment`: `(centroidDx, centroidDy, spreadVar, meanRadius)`
 */
export const BOKEH_CELLS_WGSL = /* wgsl */ `
${BOKEH_COMMON_WGSL}

@group(0) @binding(0) var hdrTex: texture_2d<f32>;
@group(0) @binding(1) var cocTex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> u: BokehUniforms;

struct CellsOut {
  @location(0) light: vec4<f32>,
  @location(1) moment: vec4<f32>,
};

@fragment
fn fs_cells(inp: VsOut) -> CellsOut {
  let px = vec2<i32>(floor(inp.pos.xy));
  let fullDims = vec2<i32>(i32(u.b0.x), i32(u.b0.y));
  let far = u.b4.w > 0.5;
  let maxR = u.b0.z;

  let o1 = i32(u.b5.x);
  let o2 = i32(u.b5.y);
  let o3 = i32(u.b5.z);
  let o4 = i32(u.b5.w);
  let o5 = i32(u.b6.x);

  let h1 = i32(u.b6.z);
  let h2 = i32(u.b7.x);
  let h3 = i32(u.b7.z);
  let h4 = max(1, (fullDims.y + 15) / 16);
  let h5 = max(1, (fullDims.y + 31) / 32);

  var level = 1;
  var colOff = o1;
  var rows = h1;
  if (px.x >= o5) {
    level = 5; colOff = o5; rows = h5;
  } else if (px.x >= o4) {
    level = 4; colOff = o4; rows = h4;
  } else if (px.x >= o3) {
    level = 3; colOff = o3; rows = h3;
  } else if (px.x >= o2) {
    level = 2; colOff = o2; rows = h2;
  }

  var out: CellsOut;
  out.light = vec4<f32>(0.0);
  out.moment = vec4<f32>(0.0);

  if (px.y >= rows) {
    return out;
  }

  let cellSize = 1 << u32(level);
  // For L5 (32x32), step by 2px (16x16 grid = 256 samples) to keep uniform cost <= 256 taps/texel
  let stride = select(1, 2, level == 5);
  let stepWeight = f32(stride * stride);
  let localCell = vec2<i32>(px.x - colOff, px.y);
  let origin = localCell * i32(cellSize);
  let cellCenter = vec2<f32>(origin) + vec2<f32>(f32(cellSize) * 0.5);

  var rgbSum = vec3<f32>(0.0);
  var countSum = 0.0;
  var impSum = 0.0;
  var posSum = vec2<f32>(0.0);
  var sqSum = 0.0;
  var radSum = 0.0;

  let limit = i32(cellSize);
  for (var dy: i32 = 0; dy < 32; dy = dy + stride) {
    if (dy >= limit) { break; }
    let sy = origin.y + dy;
    if (sy >= fullDims.y) { break; }
    for (var dx: i32 = 0; dx < 32; dx = dx + stride) {
      if (dx >= limit) { break; }
      let sx = origin.x + dx;
      if (sx >= fullDims.x) { break; }

      let sCoord = vec2<i32>(sx, sy);
      let cocData = textureLoad(cocTex, sCoord, 0);
      let sCoc = cocData.r;
      let sCov = cocData.b;
      if (sCov <= 0.01) { continue; }
      let isSide = select((sCoc < -0.5), (sCoc > 0.5), far);
      if (!isSide) { continue; }

      let r = min(abs(sCoc), maxR);
      let bw = bandWeight(r, level);
      if (bw <= 0.001) { continue; }

      let col = max(textureLoad(hdrTex, sCoord, 0).rgb, vec3<f32>(0.0));
      let lum = hdrLuminance(col);
      // Specular HDR boost for bright points while keeping surface radiance energy-conserving
      let hiBoost = 1.0 + max(0.0, lum - u.b2.z) * u.b2.y * smoothstep(3.0, 14.0, r);
      let baseW = bw * stepWeight;
      let wCount = baseW * sCov;
      let imp = (min(lum, 255.0) + 0.002 * sCov) * baseW;
      let rel = (vec2<f32>(f32(sx) + 0.5, f32(sy) + 0.5) - cellCenter);

      // hdrTex is premultiplied by alpha (sCov), so dividing rgbSum by sum(baseW * sCov) recovers pure radiance
      rgbSum = rgbSum + col * (baseW * hiBoost);
      countSum = countSum + wCount;
      impSum = impSum + imp;
      posSum = posSum + rel * imp;
      sqSum = sqSum + dot(rel, rel) * imp;
      radSum = radSum + r * imp;
    }
  }

  if (countSum > 0.0001 && impSum > 1e-6) {
    let meanRgb = rgbSum / countSum;
    let centroid = posSum / impSum;
    let variance = max(0.0, (sqSum / impSum) - dot(centroid, centroid));
    let meanRad = radSum / impSum;
    out.light = vec4<f32>(meanRgb, countSum);
    out.moment = vec4<f32>(centroid.x, centroid.y, variance, meanRad);
  }
  return out;
}
`;

/**
 * Pass 3: Analytical Multi-Band Gather (`BOKEH_GATHER_WGSL`).
 *  - `fs_gather_coarse`: gathers large octaves `L3..L5` (`20..160 px`) at half resolution (`coarseW x coarseH`).
 *  - `fs_gather_composite`: gathers fine octaves `L0..L2` (`0..20 px`) at full resolution, merges with
 *    bilinear-upsampled `L3..L5`, and composites `Far -> Sharp Focal Plane -> Near` seamlessly!
 */
export const BOKEH_GATHER_WGSL = /* wgsl */ `
${BOKEH_COMMON_WGSL}

@group(0) @binding(0) var nearLightTex: texture_2d<f32>;
@group(0) @binding(1) var nearMomentTex: texture_2d<f32>;
@group(0) @binding(2) var farLightTex: texture_2d<f32>;
@group(0) @binding(3) var farMomentTex: texture_2d<f32>;
@group(0) @binding(4) var<uniform> u: BokehUniforms;

struct CoarseOut {
  @location(0) farRes: vec4<f32>,
  @location(1) nearRes: vec4<f32>,
};

fn getLevelOffset(level: i32, u: BokehUniforms) -> i32 {
  if (level == 1) { return i32(u.b5.x); }
  if (level == 2) { return i32(u.b5.y); }
  if (level == 3) { return i32(u.b5.z); }
  if (level == 4) { return i32(u.b5.w); }
  return i32(u.b6.x);
}

fn getLevelSize(level: i32, fullDims: vec2<i32>) -> vec2<i32> {
  let cs = 1 << u32(level);
  return vec2<i32>(max(1, (fullDims.x + cs - 1) / cs), max(1, (fullDims.y + cs - 1) / cs));
}

fn gatherLevel(
  pixel: vec2<f32>,
  level: i32,
  far: bool,
  fullDims: vec2<i32>,
  screenCentered: vec2<f32>,
  u: BokehUniforms
) -> vec4<f32> {
  let cs = 1 << u32(level);
  let fCs = f32(cs);
  let lvSize = getLevelSize(level, fullDims);
  let colOff = getLevelOffset(level, u);
  let baseCell = vec2<i32>(floor(pixel / fCs));
  let K = 5;
  let squeeze = 1.0 / max(u.b1.z, 0.5);
  let tipMax = u.b3.z;
  let locAmt = u.b2.w * 0.085;
  let hasLoc = locAmt > 0.002;

  var rgbAcc = vec3<f32>(0.0);
  var covAcc = 0.0;

  for (var j: i32 = -5; j <= 5; j = j + 1) {
    let cy = baseCell.y + j;
    if (far && (cy < 0 || cy >= lvSize.y)) { continue; }
    let clY = clamp(cy, 0, lvSize.y - 1);
    for (var i: i32 = -5; i <= 5; i = i + 1) {
      let cx = baseCell.x + i;
      if (far && (cx < 0 || cx >= lvSize.x)) { continue; }
      let clX = clamp(cx, 0, lvSize.x - 1);

      let at = vec2<i32>(colOff + clX, clY);
      let light = select(textureLoad(nearLightTex, at, 0), textureLoad(farLightTex, at, 0), far);
      let count = light.a;
      if (count <= 0.0001) { continue; }

      let moment = select(textureLoad(nearMomentTex, at, 0), textureLoad(farMomentTex, at, 0), far);
      let rad = moment.w;
      if (rad <= 0.5) { continue; }

      let cellPos = (vec2<f32>(f32(cx), f32(cy)) + vec2<f32>(0.5)) * fCs + moment.xy;
      let offset = pixel - cellPos;
      let anisoDist = length(vec2<f32>(offset.x * squeeze, offset.y));
      let spread = moment.z;
      let margin = sqrt(max(spread, 0.0) * 6.0 + 1.0) * 0.6 + 1.0;
      if (anisoDist > rad * tipMax + margin) { continue; }

      let shG = analyticalShare(offset, rad, spread, far, screenCentered, u);
      let cov = shG.x * count;
      if (cov <= 1e-6) { continue; }

      if (hasLoc) {
        let signDir = select(-1.0, 1.0, far);
        let shR = analyticalShare(offset, rad * (1.0 - signDir * locAmt), spread, far, screenCentered, u);
        let shB = analyticalShare(offset, rad * (1.0 + signDir * locAmt), spread, far, screenCentered, u);
        rgbAcc = rgbAcc + vec3<f32>(light.r * shR.y, light.g * shG.y, light.b * shB.y) * count;
      } else {
        rgbAcc = rgbAcc + light.rgb * (shG.y * count);
      }
      covAcc = covAcc + cov;
    }
  }
  return vec4<f32>(rgbAcc, covAcc);
}

@fragment
fn fs_gather_coarse(inp: VsOut) -> CoarseOut {
  let fullDims = vec2<i32>(i32(u.b0.x), i32(u.b0.y));
  let pixel = inp.uv * vec2<f32>(u.b0.x, u.b0.y);
  let screenCentered = inp.uv - vec2<f32>(0.5);

  var farSum = vec4<f32>(0.0);
  var nearSum = vec4<f32>(0.0);

  farSum = farSum + gatherLevel(pixel, 3, true, fullDims, screenCentered, u);
  farSum = farSum + gatherLevel(pixel, 4, true, fullDims, screenCentered, u);
  farSum = farSum + gatherLevel(pixel, 5, true, fullDims, screenCentered, u);

  nearSum = nearSum + gatherLevel(pixel, 3, false, fullDims, screenCentered, u);
  nearSum = nearSum + gatherLevel(pixel, 4, false, fullDims, screenCentered, u);
  nearSum = nearSum + gatherLevel(pixel, 5, false, fullDims, screenCentered, u);

  var out: CoarseOut;
  out.farRes = farSum;
  out.nearRes = nearSum;
  return out;
}
`;

/**
 * Pass 4: Full-Res Fine Gather (`L0..L2`) + Coarse Merge (`L3..L5`) + Final Physical Composite
 * (`BOKEH_COMPOSITE_WGSL`).
 */
export const BOKEH_COMPOSITE_WGSL = /* wgsl */ `
${BOKEH_COMMON_WGSL}

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var hdrTex: texture_2d<f32>;
@group(0) @binding(2) var cocTex: texture_2d<f32>;
@group(0) @binding(3) var nearLightTex: texture_2d<f32>;
@group(0) @binding(4) var nearMomentTex: texture_2d<f32>;
@group(0) @binding(5) var farLightTex: texture_2d<f32>;
@group(0) @binding(6) var farMomentTex: texture_2d<f32>;
@group(0) @binding(7) var coarseFarTex: texture_2d<f32>;
@group(0) @binding(8) var coarseNearTex: texture_2d<f32>;
@group(0) @binding(9) var<uniform> u: BokehUniforms;

fn getLevelOffsetC(level: i32, u: BokehUniforms) -> i32 {
  if (level == 1) { return i32(u.b5.x); }
  return i32(u.b5.y);
}

fn getLevelSizeC(level: i32, fullDims: vec2<i32>) -> vec2<i32> {
  let cs = 1 << u32(level);
  return vec2<i32>(max(1, (fullDims.x + cs - 1) / cs), max(1, (fullDims.y + cs - 1) / cs));
}

fn gatherFineLevel(
  pixel: vec2<f32>,
  level: i32,
  far: bool,
  fullDims: vec2<i32>,
  screenCentered: vec2<f32>,
  u: BokehUniforms
) -> vec4<f32> {
  let cs = 1 << u32(level);
  let fCs = f32(cs);
  let lvSize = getLevelSizeC(level, fullDims);
  let colOff = getLevelOffsetC(level, u);
  let baseCell = vec2<i32>(floor(pixel / fCs));
  let squeeze = 1.0 / max(u.b1.z, 0.5);
  let tipMax = u.b3.z;
  let locAmt = u.b2.w * 0.085;
  let hasLoc = locAmt > 0.002;

  var rgbAcc = vec3<f32>(0.0);
  var covAcc = 0.0;

  for (var j: i32 = -5; j <= 5; j = j + 1) {
    let cy = baseCell.y + j;
    if (far && (cy < 0 || cy >= lvSize.y)) { continue; }
    let clY = clamp(cy, 0, lvSize.y - 1);
    for (var i: i32 = -5; i <= 5; i = i + 1) {
      let cx = baseCell.x + i;
      if (far && (cx < 0 || cx >= lvSize.x)) { continue; }
      let clX = clamp(cx, 0, lvSize.x - 1);

      let at = vec2<i32>(colOff + clX, clY);
      let light = select(textureLoad(nearLightTex, at, 0), textureLoad(farLightTex, at, 0), far);
      let count = light.a;
      if (count <= 0.0001) { continue; }

      let moment = select(textureLoad(nearMomentTex, at, 0), textureLoad(farMomentTex, at, 0), far);
      let rad = moment.w;
      if (rad <= 0.5) { continue; }

      let cellPos = (vec2<f32>(f32(cx), f32(cy)) + vec2<f32>(0.5)) * fCs + moment.xy;
      let offset = pixel - cellPos;
      let anisoDist = length(vec2<f32>(offset.x * squeeze, offset.y));
      let spread = moment.z;
      let margin = sqrt(max(spread, 0.0) * 6.0 + 1.0) * 0.6 + 1.0;
      if (anisoDist > rad * tipMax + margin) { continue; }

      let shG = analyticalShare(offset, rad, spread, far, screenCentered, u);
      let cov = shG.x * count;
      if (cov <= 1e-6) { continue; }

      if (hasLoc) {
        let signDir = select(-1.0, 1.0, far);
        let shR = analyticalShare(offset, rad * (1.0 - signDir * locAmt), spread, far, screenCentered, u);
        let shB = analyticalShare(offset, rad * (1.0 + signDir * locAmt), spread, far, screenCentered, u);
        rgbAcc = rgbAcc + vec3<f32>(light.r * shR.y, light.g * shG.y, light.b * shB.y) * count;
      } else {
        rgbAcc = rgbAcc + light.rgb * (shG.y * count);
      }
      covAcc = covAcc + cov;
    }
  }
  return vec4<f32>(rgbAcc, covAcc);
}

// Level 0 (single-pixel fine gather, radius 0.75..5.0 px)
fn gatherL0(
  pixel: vec2<f32>,
  pxInt: vec2<i32>,
  fullDims: vec2<i32>,
  screenCentered: vec2<f32>,
  u: BokehUniforms
) -> array<vec4<f32>, 2> {
  let squeeze = 1.0 / max(u.b1.z, 0.5);
  let tipMax = u.b3.z;
  let maxR = u.b0.z;

  var farSum = vec4<f32>(0.0);
  var nearSum = vec4<f32>(0.0);

  for (var j: i32 = -5; j <= 5; j = j + 1) {
    let sy = pxInt.y + j;
    if (sy < 0 || sy >= fullDims.y) { continue; }
    for (var i: i32 = -5; i <= 5; i = i + 1) {
      let sx = pxInt.x + i;
      if (sx < 0 || sx >= fullDims.x) { continue; }
      let sCoord = vec2<i32>(sx, sy);
      let cocData = textureLoad(cocTex, sCoord, 0);
      if (cocData.b <= 0.01) { continue; }
      let sCoc = cocData.r;
      let r = min(abs(sCoc), maxR);
      if (r <= 0.75 || r >= 5.1) { continue; }

      let bw = bandWeight(r, 0);
      if (bw <= 0.001) { continue; }

      let offset = pixel - vec2<f32>(f32(sx) + 0.5, f32(sy) + 0.5);
      let anisoDist = length(vec2<f32>(offset.x * squeeze, offset.y));
      if (anisoDist > r * tipMax + 0.85) { continue; }

      let isFar = sCoc > 0.0;
      let sh = analyticalShare(offset, r, 0.0, isFar, screenCentered, u);
      let cov = sh.x * bw * cocData.b;
      if (cov <= 1e-6) { continue; }

      let col = max(textureLoad(hdrTex, sCoord, 0).rgb, vec3<f32>(0.0));
      if (isFar) {
        farSum = farSum + vec4<f32>(col * (sh.y * bw), cov);
      } else {
        nearSum = nearSum + vec4<f32>(col * (sh.y * bw), cov);
      }
    }
  }
  return array<vec4<f32>, 2>(farSum, nearSum);
}

@fragment
fn fs_bokeh_composite(inp: VsOut) -> @location(0) vec4<f32> {
  let fullDims = vec2<i32>(i32(u.b0.x), i32(u.b0.y));
  let pxInt = clamp(vec2<i32>(floor(inp.pos.xy)), vec2<i32>(0), fullDims - vec2<i32>(1));
  let pixel = inp.pos.xy;
  let screenCentered = inp.uv - vec2<f32>(0.5);

  let centerHdr = max(textureLoad(hdrTex, pxInt, 0).rgb, vec3<f32>(0.0));
  let centerCocData = textureLoad(cocTex, pxInt, 0);
  let centerCoc = centerCocData.r;
  let centerCov = centerCocData.b;
  let centerAbsCoc = abs(centerCoc);

  // Bilinear upsample large-radius coarse octaves (L3..L5)
  let cFar = max(textureSampleLevel(coarseFarTex, samp, inp.uv, 0.0), vec4<f32>(0.0));
  let cNear = max(textureSampleLevel(coarseNearTex, samp, inp.uv, 0.0), vec4<f32>(0.0));

  // Fine octaves (L0..L2) at full resolution
  let l0 = gatherL0(pixel, pxInt, fullDims, screenCentered, u);
  let farL1 = gatherFineLevel(pixel, 1, true, fullDims, screenCentered, u);
  let farL2 = gatherFineLevel(pixel, 2, true, fullDims, screenCentered, u);
  let nearL1 = gatherFineLevel(pixel, 1, false, fullDims, screenCentered, u);
  let nearL2 = gatherFineLevel(pixel, 2, false, fullDims, screenCentered, u);

  let farTotal = l0[0] + farL1 + farL2 + cFar;
  let nearTotal = l0[1] + nearL1 + nearL2 + cNear;

  // Far-field layer: energy-conserving physical normalization
  // - When farTotal.a >= 0.92 (closed far surface), normalize cleanly to exact radiance
  // - When farTotal.a < 0.65 (isolated bokeh discs over #000000 void), preserve exact additive disc intensity
  let farScale = mix(1.0, 0.92, smoothstep(0.65, 0.92, farTotal.a));
  let farAlpha = clamp(farTotal.a / farScale, 0.0, 1.0);
  let farRgb = farTotal.rgb / max(farTotal.a, farScale);

  // Base background: blend raw void/glow skirt seamlessly with far bokeh
  var col = mix(centerHdr * (1.0 - step(0.01, centerCov)), farRgb, farAlpha);
  if (centerCov <= 0.01) {
    // Sub-cutoff soft glow skirts stay continuous under bokeh discs
    col = max(farRgb, centerHdr * (1.0 - farAlpha) + farRgb);
  }

  // Sharp focal-plane layer (surface with |CoC| < 1.85 px) composites cleanly over far bokeh
  if (centerCov > 0.01) {
    let sharpW = 1.0 - blurPresence(centerAbsCoc);
    // On a continuous far surface with partial sharp/blur transition, partition-of-unity holds:
    // sharpW + farTotal.a ≈ 1.0 -> zero dark seam across CoC = 0!
    if (centerCoc >= 0.0) {
      let farSurfCov = sharpW * centerCov + farTotal.a;
      let farSurfScale = mix(1.0, 0.92, smoothstep(0.65, 0.92, farSurfCov));
      col = (centerHdr * sharpW + farTotal.rgb) / max(farSurfCov, farSurfScale);
    } else {
      // On a continuous near surface crossing CoC = 0: sharpW + nearTotal.a ≈ 1.0!
      // Keep far background visible behind semi-transparent edges of near discs.
      col = farRgb * (1.0 - sharpW * centerCov) + centerHdr * sharpW;
    }
  }

  // Near-field foreground layer bleeds smoothly OVER both sharp focus and far background
  let nearScale = mix(1.0, 0.88, smoothstep(0.60, 0.88, nearTotal.a));
  let nearAlpha = clamp(nearTotal.a / nearScale, 0.0, 1.0);
  if (nearTotal.a > 1e-5) {
    let nearRgb = nearTotal.rgb / max(nearTotal.a, nearScale);
    // When on a near surface (centerCoc < 0), use premultiplied energy-conserving blend so
    // both isolated near dots (sharpW=0, small nearTotal.a) and continuous tilted near planes
    // (sharpW + nearTotal.a ≈ 1) match adjacent void pixels with zero dark pinhole or CoC=0 crease.
    if (centerCov > 0.01 && centerCoc < 0.0) {
      let sharpW = 1.0 - blurPresence(centerAbsCoc);
      let surfCov = sharpW * centerCov + nearTotal.a;
      let surfScale = mix(1.0, 0.88, smoothstep(0.60, 0.88, surfCov));
      let surfAlpha = clamp(surfCov / surfScale, 0.0, 1.0);
      let surfPremul = (centerHdr * sharpW + nearTotal.rgb) / max(surfCov, surfScale);
      col = farRgb * (1.0 - surfAlpha) + surfPremul;
    } else {
      col = col * (1.0 - nearAlpha) + nearRgb;
    }
  }

  return vec4<f32>(max(col, vec3<f32>(0.0)), 1.0);
}
`;
