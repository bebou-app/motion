import { clamp } from './math.js';

export interface CameraBokehOptions {
  /** Number of aperture iris blades: 0 = smooth circular, 5..9 = polygonal cinema iris (default 7). */
  blades?: number;
  /** Iris blade curvature 0..1 (0 = sharp polygon edges, 1 = pure circle; default 0.32). */
  bladeCurvature?: number;
  /** Iris blade rotation in degrees (default 15). */
  rotation?: number;
  /** Vertical anamorphic oval bokeh squeeze (1.0 = spherical, 1.4..2.0 = cinema oval; default 1.0). */
  anamorphic?: number;
  /** Corner optical vignetting ("cat's-eye" lemon bokeh near lens edges, 0..1; default 0.42). */
  catsEye?: number;
  /** Spherical aberration outer bokeh rim brightening ("soap-bubble" edge ring, 0..1; default 0.38). */
  rim?: number;
  /** Linear HDR specular highlight emphasis for luminous bokeh discs (0..4; default 1.6). */
  highlightGain?: number;
  /** Linear luminance threshold for HDR specular bokeh emphasis (0.1..3; default 0.52). */
  highlightThreshold?: number;
  /** Longitudinal chromatic aberration — subtle warm/cyan bokeh fringe (0..1; default 0.28). */
  chromatic?: number;
  /** Maximum Circle of Confusion radius in pixels at 1080p reference height (6..96; default 52). */
  maxRadius?: number;
  /** Thin-lens Circle of Confusion sensitivity scale (default 1.0). */
  scale?: number;
}

export type ResolvedCameraBokeh = Required<CameraBokehOptions>;

export const DEFAULT_CAMERA_BOKEH: ResolvedCameraBokeh = {
  blades: 7,
  bladeCurvature: 0.32,
  rotation: 15,
  anamorphic: 1.0,
  catsEye: 0.42,
  rim: 0.38,
  highlightGain: 1.6,
  highlightThreshold: 0.52,
  chromatic: 0.28,
  maxRadius: 52,
  scale: 1.0,
};

/** Resolves partial `CameraBokehOptions` with clamped cinema defaults. */
export function resolveCameraBokeh(opts?: CameraBokehOptions): ResolvedCameraBokeh {
  if (!opts) return { ...DEFAULT_CAMERA_BOKEH };
  const rawBlades = opts.blades ?? DEFAULT_CAMERA_BOKEH.blades;
  const blades = rawBlades <= 0 ? 0 : clamp(Math.round(rawBlades), 5, 12);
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
    maxRadius: clamp(opts.maxRadius ?? DEFAULT_CAMERA_BOKEH.maxRadius, 4, 96),
    scale: clamp(opts.scale ?? DEFAULT_CAMERA_BOKEH.scale, 0.1, 4),
  };
}

/**
 * Pure CPU reference for the physical thin-lens signed Circle of Confusion (in pixels at 1080p).
 * Negative = foreground (closer than focal plane), 0 = sharp focus, Positive = background.
 *
 * Uses the exact inverse-depth thin-lens law `CoC ~ A * (z - z_f) / z`, so foreground
 * planes closer to the macro lens bloom exponentially faster than distant planes.
 */
export function computeThinLensSignedCoC(
  viewDepth: number,
  focusDistance: number,
  aperture: number,
  scale = 1.0,
  maxRadius = 52,
  near = 10
): number {
  if (aperture <= 1e-5) return 0;
  const z = Math.max(near, viewDepth);
  const zf = Math.max(near, focusDistance);
  const raw = ((z - zf) / z) * aperture * 64.0 * scale;
  return clamp(raw, -maxRadius, maxRadius);
}

/**
 * Packs physical bokeh uniform buffer (16 floats = 64 bytes, 16-byte aligned).
 *
 * Layout:
 *  - b0: (outWidth, outHeight, maxRadiusPx, blades)
 *  - b1: (bladeCurvature, rotationRad, anamorphic, catsEye)
 *  - b2: (rim, highlightGain, highlightThreshold, chromatic)
 *  - b3: (frameIndex, dirX, dirY, 0)
 */
export function packBokehUniforms(
  bokeh: ResolvedCameraBokeh,
  outWidth: number,
  outHeight: number,
  frameIndex = 0,
  dirX = 1,
  dirY = 0
): Float32Array {
  const buf = new Float32Array(16);
  const resScale = Math.max(1, outHeight) / 1080;
  buf[0] = Math.max(1, outWidth);
  buf[1] = Math.max(1, outHeight);
  buf[2] = clamp(bokeh.maxRadius * resScale, 4, 160);
  buf[3] = bokeh.blades;

  buf[4] = bokeh.bladeCurvature;
  buf[5] = (bokeh.rotation * Math.PI) / 180;
  buf[6] = bokeh.anamorphic;
  buf[7] = bokeh.catsEye;

  buf[8] = bokeh.rim;
  buf[9] = bokeh.highlightGain;
  buf[10] = bokeh.highlightThreshold;
  buf[11] = bokeh.chromatic;

  buf[12] = Number.isFinite(frameIndex) ? frameIndex : 0;
  buf[13] = dirX;
  buf[14] = dirY;
  buf[15] = bokeh.scale;
  return buf;
}

/**
 * Renders exact thin-lens signed Circle of Confusion & view depth into `cocTex` (`rgba16float`):
 *  - R: signedCoC in pixels (negative = near foreground, 0 = focal plane, positive = far background)
 *  - G: viewDepth in world units
 *  - B: opacity coverage (0..1)
 *  - A: blend alpha
 */
export const STAGE3D_COC_WGSL = /* wgsl */ `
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

struct BokehUniforms {
  // b0: (outWidth, outHeight, maxRadiusPx, blades)
  b0: vec4<f32>,
  // b1: (bladeCurvature, rotationRad, anamorphic, catsEye)
  b1: vec4<f32>,
  // b2: (rim, highlightGain, highlightThreshold, chromatic)
  b2: vec4<f32>,
  // b3: (frameIndex, dirX, dirY, bokehScale)
  b3: vec4<f32>,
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
  // Crisp coverage cutoff without fractional depth blending (prevents mixing z with void clear depth 16000)
  if (texA <= 0.15) { discard; }

  let nearP = max(u.q3.x, 1.0);
  let z = max(inp.viewDepth, nearP);
  let zf = max(u.q1.x, nearP);
  let aperture = u.q1.y;
  let resScale = max(b.b0.y, 1.0) / 1080.0;
  let maxR = max(b.b0.z, 4.0);
  let cocScale = max(b.b3.w, 0.1);

  let signedCoC = clamp(((z - zf) / z) * aperture * 64.0 * cocScale * resScale, -maxR, maxR);
  return vec4<f32>(signedCoC, z, 1.0, 1.0);
}
`;

/**
 * Separable 1D CoC dilation pass (`dirX, dirY` = `(1, 0)` then `(0, 1)`).
 * Propagates the maximum foreground (near) CoC magnitude and maximum overall blur radius
 * across `±maxRadius` so blurry objects bleed freely over sharp edges and dark void.
 *
 * Output `rgba16float`:
 *  - R: maxNearCoC (>= 0, largest foreground blur radius covering this pixel)
 *  - G: maxAbsCoC (>= 0, largest blur radius of any depth covering this pixel)
 *  - B: minNearDepth (closest foreground depth covering this pixel)
 *  - A: 1.0
 */
export const BOKEH_DILATE_WGSL = /* wgsl */ `
struct BokehUniforms {
  b0: vec4<f32>,
  b1: vec4<f32>,
  b2: vec4<f32>,
  b3: vec4<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var srcTex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> u: BokehUniforms;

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

@fragment
fn fs_dilate_h(inp: VsOut) -> @location(0) vec4<f32> {
  let dims = max(u.b0.xy, vec2<f32>(1.0));
  let maxR = u.b0.z;
  let texel = vec2<f32>(1.0) / dims;
  let stepPx = max(1.0, maxR / 10.0);

  var maxNear = 0.0;
  var maxAbs = 0.0;
  var minNearDepth = 16000.0;

  for (var i: i32 = -10; i <= 10; i = i + 1) {
    let fi = f32(i);
    let distPx = abs(fi) * stepPx;
    let suv = clamp(inp.uv + vec2<f32>(fi * stepPx * texel.x, 0.0), vec2<f32>(0.0005), vec2<f32>(0.9995));
    let c = textureSampleLevel(srcTex, samp, suv, 0.0);
    let sCoc = c.r;
    let depth = c.g;
    let cov = c.b;
    if (cov > 0.01) {
      let nearR = max(-sCoc, 0.0);
      if (nearR >= distPx - stepPx * 0.5) {
        if (nearR > maxNear) {
          maxNear = nearR;
          minNearDepth = min(minNearDepth, depth);
        }
      }
      let absR = abs(sCoc);
      if (absR >= distPx - stepPx * 0.5) {
        maxAbs = max(maxAbs, absR);
      }
    }
  }
  return vec4<f32>(maxNear, maxAbs, minNearDepth, 1.0);
}

@fragment
fn fs_dilate_v(inp: VsOut) -> @location(0) vec4<f32> {
  let dims = max(u.b0.xy, vec2<f32>(1.0));
  let maxR = u.b0.z * max(1.0, u.b1.z);
  let texel = vec2<f32>(1.0) / dims;
  let stepPx = max(1.0, maxR / 10.0);

  var maxNear = 0.0;
  var maxAbs = 0.0;
  var minNearDepth = 16000.0;

  for (var i: i32 = -10; i <= 10; i = i + 1) {
    let fi = f32(i);
    let distPx = abs(fi) * stepPx;
    let suv = clamp(inp.uv + vec2<f32>(0.0, fi * stepPx * texel.y), vec2<f32>(0.0005), vec2<f32>(0.9995));
    let d = textureSampleLevel(srcTex, samp, suv, 0.0);
    if (d.r >= distPx - stepPx * 0.5 && d.r > maxNear) {
      maxNear = d.r;
      minNearDepth = min(minNearDepth, d.b);
    }
    if (d.g >= distPx - stepPx * 0.5) {
      maxAbs = max(maxAbs, d.g);
    }
  }
  return vec4<f32>(maxNear, maxAbs, minNearDepth, 1.0);
}
`;

/**
 * Physical Cinema-Lens Bokeh Gather Pass (`PHYSICAL_BOKEH_WGSL`).
 *
 * Implements an 85-tap 5-ring concentric aperture-shaped scatter-as-gather in Linear `rgba16float` HDR:
 *  - Polygonal / curved iris diaphragm (`blades`, `bladeCurvature`, `rotation`)
 *  - Anamorphic oval bokeh squeeze (`anamorphic`)
 *  - Corner optical vignetting / "cat's-eye" lemon clipping (`catsEye`)
 *  - Spherical aberration outer-rim brightening (`rim`)
 *  - HDR specular bokeh highlight weighting (`highlightGain`, `highlightThreshold`)
 *  - Longitudinal chromatic aberration (`chromatic`)
 *  - Near-field / far-field occlusion separation so foreground bleeds freely while sharp edges stay clean.
 */
export const PHYSICAL_BOKEH_WGSL = /* wgsl */ `
struct BokehUniforms {
  // b0: (outWidth, outHeight, maxRadiusPx, blades)
  b0: vec4<f32>,
  // b1: (bladeCurvature, rotationRad, anamorphic, catsEye)
  b1: vec4<f32>,
  // b2: (rim, highlightGain, highlightThreshold, chromatic)
  b2: vec4<f32>,
  // b3: (frameIndex, 0, 0, 0)
  b3: vec4<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var hdrTex: texture_2d<f32>;
@group(0) @binding(2) var cocTex: texture_2d<f32>;
@group(0) @binding(3) var dilateTex: texture_2d<f32>;
@group(0) @binding(4) var<uniform> u: BokehUniforms;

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

fn ignBokeh(px: vec2<f32>, frame: f32) -> f32 {
  let p = px + vec2<f32>(frame * 5.588238, frame * 2.138923);
  return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
}

// Evaluates polygonal iris radial scale at angle theta (1.0 on circle, polygonal contour for N>=5 blades)
fn irisRadiusScale(theta: f32, blades: f32, curvature: f32, rot: f32) -> f32 {
  if (blades < 4.5 || curvature >= 0.995) {
    return 1.0;
  }
  let sector = 6.2831853 / blades;
  let a = ((theta + rot) % sector + sector) % sector - sector * 0.5;
  let polyR = cos(sector * 0.5) / max(cos(a), 0.2);
  return mix(polyR, 1.0, clamp(curvature, 0.0, 1.0));
}

// Corner optical vignetting ("cat's-eye" lemon bokeh clipping at frame periphery)
fn catsEyeWeight(diskPos: vec2<f32>, screenCentered: vec2<f32>, strength: f32) -> f32 {
  if (strength <= 0.001) {
    return 1.0;
  }
  let radialShift = screenCentered * (1.28 * strength);
  let distPupil = length(diskPos + radialShift);
  return 1.0 - smoothstep(0.92, 1.08, distPupil);
}

@fragment
fn fs_bokeh(inp: VsOut) -> @location(0) vec4<f32> {
  let dims = max(u.b0.xy, vec2<f32>(1.0));
  let texel = vec2<f32>(1.0) / dims;
  let maxR = u.b0.z;
  let blades = u.b0.w;

  let curvature = u.b1.x;
  let rot = u.b1.y;
  let anamorphic = u.b1.z;
  let catsEye = u.b1.w;

  let rimAmt = u.b2.x;
  let hiGain = u.b2.y;
  let hiThr = u.b2.z;
  let chromaAmt = u.b2.w;
  let frame = u.b3.x;

  let centerHdr = max(textureSampleLevel(hdrTex, samp, inp.uv, 0.0).rgb, vec3<f32>(0.0));
  let centerCocData = textureSampleLevel(cocTex, samp, inp.uv, 0.0);
  let dilateData = textureSampleLevel(dilateTex, samp, inp.uv, 0.0);

  let centerCoc = centerCocData.r;
  let centerDepth = centerCocData.g;
  let centerCov = centerCocData.b;
  let centerAbsCoc = abs(centerCoc);
  let maxAnyR = dilateData.g;

  // Continuous gather radius across CoC = 0 (zero hard near/far sign switch)
  let gatherR = min(max(centerAbsCoc, maxAnyR), maxR);
  if (gatherR < 0.75) {
    return vec4<f32>(centerHdr, 1.0);
  }

  let centeredScreen = inp.uv - vec2<f32>(0.5);
  let jitter = ignBokeh(inp.pos.xy, frame);
  let baseAngle = jitter * 6.2831853;
  let centerIsOpaque = centerCov > 0.02;

  // Unified continuous PSF accumulators (bg/surface + overlapping foreground scatter)
  var surfAcc = vec3<f32>(0.0);
  var surfW = 0.0;
  var fgAcc = vec3<f32>(0.0);
  var fgW = 0.0;
  var fgCover = 0.0;
  var apertureArea = 0.0;

  // Always seed sharp center pixel smoothly when center is an opaque surface near focal plane
  let centerSharpW = select(0.0, (1.0 - smoothstep(0.5, 4.5, centerAbsCoc)) * 2.5, centerIsOpaque);
  if (centerSharpW > 0.0001) {
    surfAcc = surfAcc + centerHdr * centerSharpW;
    surfW = surfW + centerSharpW;
  }

  // 96-tap area-uniform polygonal Vogel spiral mapped onto iris diaphragm
  let TAP_COUNT = 96;
  let invTaps = 1.0 / f32(TAP_COUNT);

  for (var k: i32 = 0; k < 96; k = k + 1) {
    let fk = f32(k);
    let rNorm = sqrt((fk + 0.5) * invTaps);
    let theta = fk * 2.3999632 + baseAngle;
    let polyScale = irisRadiusScale(theta, blades, curvature, rot);
    let diskPos = vec2<f32>(cos(theta), sin(theta)) * (rNorm * polyScale);

    let ceW = catsEyeWeight(diskPos, centeredScreen, catsEye);
    if (ceW <= 0.01) { continue; }

    // Spherical aberration outer-rim ring weighting ("soap-bubble" optical bokeh character)
    let rimBoost = 1.0 + rimAmt * smoothstep(0.62, 0.99, rNorm) * smoothstep(2.0, 12.0, gatherR);
    let tapBase = ceW * rimBoost;
    apertureArea = apertureArea + tapBase;

    // Anamorphic oval squeeze along Y
    let offsetPx = vec2<f32>(diskPos.x, diskPos.y * anamorphic) * gatherR;
    let distPx = length(vec2<f32>(diskPos.x, diskPos.y)) * gatherR;

    // Longitudinal Chromatic Aberration (LoCA) proportional to actual defocus
    let locAmt = chromaAmt * 0.085 * smoothstep(1.5, 10.0, gatherR);
    let uvG = clamp(inp.uv + offsetPx * texel, vec2<f32>(0.0005), vec2<f32>(0.9995));
    let uvR = clamp(inp.uv + offsetPx * (1.0 + locAmt) * texel, vec2<f32>(0.0005), vec2<f32>(0.9995));
    let uvB = clamp(inp.uv + offsetPx * (1.0 - locAmt) * texel, vec2<f32>(0.0005), vec2<f32>(0.9995));

    let sCocData = textureSampleLevel(cocTex, samp, uvG, 0.0);
    let sCoc = sCocData.r;
    let sDepth = sCocData.g;
    let sCov = sCocData.b;
    let sAbsCoc = abs(sCoc);

    let sG = max(textureSampleLevel(hdrTex, samp, uvG, 0.0).rgb, vec3<f32>(0.0));
    var sCol = sG;
    if (locAmt > 0.002) {
      let sR = max(textureSampleLevel(hdrTex, samp, uvR, 0.0).r, 0.0);
      let sB = max(textureSampleLevel(hdrTex, samp, uvB, 0.0).b, 0.0);
      sCol = vec3<f32>(sR, sG.g, sB);
    }

    let sLum = dot(sCol, vec3<f32>(0.2126, 0.7152, 0.0722));
    // Identical continuous specular energy curve on both opaque & void pixels (zero boundary moat)
    let hiBoost = 1.0 + max(0.0, sLum - hiThr) * hiGain * smoothstep(4.0, 18.0, sAbsCoc);

    // Depth relationship between sample s and center pixel p
    let depthDelta = sDepth - centerDepth;
    let isDistinctFg = centerIsOpaque && sCov > 0.02 && depthDelta < -45.0;

    if (isDistinctFg) {
      // Truly separate foreground object in front of a farther surface:
      // scatters over center ONLY if the foreground object itself is defocused (sAbsCoc >= distPx)
      let fgReach = 1.0 - smoothstep(max(0.1, sAbsCoc - 1.5), sAbsCoc + 1.5, distPx);
      if (fgReach > 0.001 && sAbsCoc > 1.2) {
        let wFg = fgReach * tapBase * hiBoost;
        let fgTint = vec3<f32>(1.0 + locAmt * 0.65 * rNorm, 1.0, 1.0 - locAmt * 0.45 * rNorm);
        fgAcc = fgAcc + sCol * fgTint * wFg;
        fgW = fgW + wFg;
        fgCover = fgCover + fgReach * tapBase;
      }
    } else if (centerIsOpaque) {
      // Continuous surface (same plane crossing CoC=0 smoothly, OR background behind center):
      let notOccluding = smoothstep(-45.0, -10.0, depthDelta);
      let effR = select(centerAbsCoc, min(max(centerAbsCoc, sAbsCoc), max(centerAbsCoc * 1.35 + 1.5, sAbsCoc)), sCov > 0.02);
      let reach = 1.0 - smoothstep(max(0.1, effR - 1.5), effR + 1.5, distPx);
      let w = reach * select(1.0, notOccluding, sCov > 0.02) * tapBase;
      if (w > 0.0001) {
        let signBias = clamp(sCoc * 0.08, -1.0, 1.0) * locAmt * 0.55 * rNorm;
        let locTint = vec3<f32>(1.0 - signBias, 1.0, 1.0 + signBias);
        surfAcc = surfAcc + sCol * locTint * (w * hiBoost);
        surfW = surfW + w;
      }
    } else {
      // Empty #000000 void pixel: ANY defocused object (near or far!) bleeds freely into void
      // using the EXACT same hiBoost and continuous PSF normalization as adjacent surface pixels
      if (sCov > 0.02 && sAbsCoc > 0.8) {
        let reach = 1.0 - smoothstep(max(0.1, sAbsCoc - 1.5), sAbsCoc + 1.5, distPx);
        if (reach > 0.001) {
          let wVoidHit = reach * tapBase;
          let signBias = clamp(sCoc * 0.08, -1.0, 1.0) * locAmt * 0.55 * rNorm;
          let locTint = vec3<f32>(1.0 - signBias, 1.0, 1.0 + signBias);
          surfAcc = surfAcc + sCol * locTint * (wVoidHit * hiBoost);
          surfW = surfW + wVoidHit;
        }
      } else {
        let voidReach = 1.0 - smoothstep(max(0.1, gatherR - 1.5), gatherR + 1.5, distPx);
        surfAcc = surfAcc + sCol * (voidReach * tapBase);
        surfW = surfW + voidReach * tapBase;
      }
    }
  }

  // Unified continuous normalization across surface/void boundaries
  let denom = max(surfW, 1e-4);
  var outCol = select(centerHdr, surfAcc / denom, surfW > 1e-4);

  // Composite truly separate defocused foreground objects smoothly over background/sharp surfaces
  if (fgW > 1e-4) {
    let fgCol = fgAcc / fgW;
    let fgAlpha = clamp(fgCover / max(apertureArea * 0.85, 1.0), 0.0, 1.0);
    outCol = mix(outCol, fgCol, fgAlpha);
  }

  // Preserve 100% razor-sharp opaque pixels directly on the focal plane (unless occluded by blurry fg)
  let sharpFactor = (1.0 - smoothstep(0.25, 1.4, centerAbsCoc)) * smoothstep(0.02, 0.25, centerCov);
  let fgBlock = clamp(fgCover / max(apertureArea * 0.5, 1.0), 0.0, 1.0);
  outCol = mix(outCol, centerHdr, sharpFactor * (1.0 - fgBlock));

  return vec4<f32>(max(outCol, vec3<f32>(0.0)), 1.0);
}
`;

/**
 * 9-tap 3x3 Tent Post-Fill Pass (`BOKEH_POST_WGSL`).
 * Eliminates high-frequency IGN sampling stipple inside large out-of-focus bokeh discs
 * (`96 * 9 = 864` effective samples/px) while leaving in-focus focal-plane pixels 100% untouched.
 */
export const BOKEH_POST_WGSL = /* wgsl */ `
struct BokehUniforms {
  b0: vec4<f32>,
  b1: vec4<f32>,
  b2: vec4<f32>,
  b3: vec4<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var bokehTex: texture_2d<f32>;
@group(0) @binding(2) var cocTex: texture_2d<f32>;
@group(0) @binding(3) var dilateTex: texture_2d<f32>;
@group(0) @binding(4) var<uniform> u: BokehUniforms;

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

@fragment
fn fs_bokeh_post(inp: VsOut) -> @location(0) vec4<f32> {
  let dims = max(u.b0.xy, vec2<f32>(1.0));
  let texel = vec2<f32>(1.0) / dims;
  let cCol = max(textureSampleLevel(bokehTex, samp, inp.uv, 0.0).rgb, vec3<f32>(0.0));
  let cCoc = textureSampleLevel(cocTex, samp, inp.uv, 0.0);
  let dData = textureSampleLevel(dilateTex, samp, inp.uv, 0.0);

  let blurAmt = max(abs(cCoc.r), dData.g);
  let isSharpSurface = cCoc.b > 0.05 && abs(cCoc.r) < 1.5 && dData.r < 1.5;
  if (blurAmt < 2.2 || isSharpSurface) {
    return vec4<f32>(cCol, 1.0);
  }

  let stepPx = clamp(blurAmt * 0.065, 1.0, 3.0);
  let off = texel * stepPx;

  // Separable 3x3 tent kernel (weights 4 / 2 / 1 = 16)
  var acc = cCol * 4.0;
  acc = acc + max(textureSampleLevel(bokehTex, samp, clamp(inp.uv + vec2<f32>(-off.x, 0.0), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, vec3<f32>(0.0)) * 2.0;
  acc = acc + max(textureSampleLevel(bokehTex, samp, clamp(inp.uv + vec2<f32>( off.x, 0.0), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, vec3<f32>(0.0)) * 2.0;
  acc = acc + max(textureSampleLevel(bokehTex, samp, clamp(inp.uv + vec2<f32>(0.0, -off.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, vec3<f32>(0.0)) * 2.0;
  acc = acc + max(textureSampleLevel(bokehTex, samp, clamp(inp.uv + vec2<f32>(0.0,  off.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, vec3<f32>(0.0)) * 2.0;

  acc = acc + max(textureSampleLevel(bokehTex, samp, clamp(inp.uv + vec2<f32>(-off.x, -off.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, vec3<f32>(0.0));
  acc = acc + max(textureSampleLevel(bokehTex, samp, clamp(inp.uv + vec2<f32>( off.x, -off.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, vec3<f32>(0.0));
  acc = acc + max(textureSampleLevel(bokehTex, samp, clamp(inp.uv + vec2<f32>(-off.x,  off.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, vec3<f32>(0.0));
  acc = acc + max(textureSampleLevel(bokehTex, samp, clamp(inp.uv + vec2<f32>( off.x,  off.y), vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, vec3<f32>(0.0));

  let smoothCol = acc / 16.0;
  let blend = smoothstep(2.2, 7.0, blurAmt);
  return vec4<f32>(mix(cCol, smoothCol, blend), 1.0);
}
`;
