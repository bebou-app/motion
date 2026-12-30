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
  cushion: f32
) -> SlabExit {
  let maxTravel = length(vec3<f32>(halfW, halfH, halfD)) * 2.5 + 40.0;
  let d0 = sdLiquidSlab(pStart, halfW, halfH, halfD, cornerR, bevel, cushion);
  if (d0 >= 0.0) {
    let n0 = calcSlabNormal(pStart, halfW, halfH, halfD, cornerR, bevel, cushion);
    return SlabExit(pStart, n0, 0.5, false);
  }
  var tPrev = 0.0;
  var t = max(-d0 * 0.88, 0.18);
  var exited = false;
  for (var i: i32 = 0; i < 28; i = i + 1) {
    let p = pStart + dir * t;
    let d = sdLiquidSlab(p, halfW, halfH, halfD, cornerR, bevel, cushion);
    if (d >= 0.0) {
      exited = true;
      break;
    }
    tPrev = t;
    t = t + max(-d * 0.88, 0.18);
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
  accentCol: vec3<f32>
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
  let ndvEnter = clamp(dot(-rdLocal, nFront), 0.0, 1.0);
  let epsEnter = max(0.35, min(bevel * 0.07, halfD * 0.05)) * (0.25 + 0.75 * ndvEnter);
  var pCur = pFront - nFront * (dFront + 0.42) + dirIn * epsEnter;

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
    let seg = traceInsideSlab(pCur, dirIn, halfW, halfH, halfD, cornerR, bevel, cushion);
    totalPath = totalPath + seg.dist;
    if (!seg.hit && b == 0) {
      // Grazing silhouette anti-alias pixel outside solid volume: blend smoothly into local
      // backdrop instead of snapping to bright studioGlassEnv (avoids 1px dashed rim artifacts).
      let reflWorld = safeNormalize((u.model * vec4<f32>(reflect(rdLocal, nFront), 0.0)).xyz);
      let envCol = studioGlassEnv(reflWorld, bgCenterCol, accentCol);
      let softRim = mix(bgCenterCol, envCol, 0.22);
      return RayTraceResult(vec2<f32>(0.5, 0.5), 0.0, softRim, max(totalPath, halfD), 0.0, 0.16);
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

  // Analytical sphere trace (max 56 steps, tight 0.03 hit threshold for smooth grazing rims)
  var t = max(0.0, tEnter);
  var hit = false;
  var minDist = 1e6;
  var tClosest = t;

  for (var i: i32 = 0; i < 56; i = i + 1) {
    if (t > tExit) {
      break;
    }
    let p = ro + rd * t;
    let d = sdLiquidSlab(p, halfW, halfH, halfD, cornerR, bevel, cushion);
    if (d < minDist) {
      minDist = d;
      tClosest = t;
    }
    if (d < 0.03) {
      hit = true;
      break;
    }
    t = t + d * 0.88;
  }

  if (!hit && minDist > 1.25) {
    discard;
  }

  // C1-continuous silhouette anti-aliasing across the d = 0.03 hit threshold.
  let edgeAA = select(1.0 - smoothstep(0.03, 1.25, minDist), 1.0, hit);
  if (edgeAA <= 1e-4) {
    discard;
  }
  let silAtten = select(edgeAA * edgeAA, 1.0, hit);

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
        var acc = vec3<f32>(0.0);
        var wSum = 0.0;
        for (var k: i32 = 0; k < 16; k = k + 1) {
          let fk = f32(k);
          let r = sqrt((fk + 0.5) / 16.0);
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
      let maxBounces = i32(clamp(round(rayBouncesF), 1.0, 4.0));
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

      if (isRaytrace) {
        if (dispersion <= 0.002) {
          let tr = traceSlabRay(
            pLocal, rd, nFront, ior,
            halfW, halfH, halfD, cornerR, bevel, cushion,
            maxBounces, hitDist, camForward, bgCenterCol, accentCol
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
              var acc = vec3<f32>(0.0);
              var wSum = 0.0;
              for (var k: i32 = 0; k < 16; k = k + 1) {
                let fk = f32(k);
                let r = sqrt((fk + 0.5) / 16.0);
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
              maxBounces, hitDist, camForward, bgCenterCol, accentCol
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
        let sampleCount = i32(clamp(round(pathSamplesF), 1.0, 12.0));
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
              maxBounces, hitDist, camForward, bgCenterCol, accentCol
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
            for (var b: i32 = 0; b < 5; b = b + 1) {
              let iorLambda = max(1.02, ior + bandOffsets[b] * dispersion * 0.18);
              let tr = traceSlabRay(
                pLocal, rd, nMicro, iorLambda,
                halfW, halfH, halfD, cornerR, bevel, cushion,
                maxBounces, hitDist, camForward, bgCenterCol, accentCol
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

          ptRefrAcc = ptRefrAcc + sampleTrans * (1.0 - fEnter * 0.35);
          ptPathAcc = ptPathAcc + samplePath;
          ptTirAcc = ptTirAcc + sampleTir;
        }

        refrCol = ptRefrAcc * invSamples;
        ptReflCol = ptReflAcc * invSamples;
        avgPathRatio = clamp((ptPathAcc * invSamples) / max(2.0 * halfD, 1.0), 0.25, 4.5);
        tirCaustic = ptTirAcc * invSamples;
      }

      // C1-continuous grazing silhouette envelope: as camera rays approach tangent incidence
      // along the outermost 1-2px of a 3D bevel, internal chord length collapses to ~0 and
      // discrete multi-bounce TIR / Cauchy bands would otherwise alias into 1px stippled dashes.
      // Smoothly cross-fade the outermost tangent skirt into analytical normal refraction.
      let ndvLocal = clamp(dot(-rd, nFront), 0.0, 1.0);
      let hitTrust = 1.0 - smoothstep(0.02, 0.22, minDist);
      let interiorTrust = smoothstep(0.08, 0.36, ndvLocal) * hitTrust;
      if (interiorTrust < 0.999) {
        let gShift = vec2<f32>(-N.x, N.y) * (ior - 1.0) * refrStrength * (0.045 + bevelMask * 0.125);
        let grazingCol = textureSampleLevel(refractTex, samp, clamp(inp.uv + gShift, uvMin, uvMax), 0.0).rgb;
        refrCol = mix(grazingCol, refrCol, interiorTrust);
        tirCaustic = tirCaustic * interiorTrust;
        avgPathRatio = mix(1.0, avgPathRatio, interiorTrust);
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

    // Attenuate specular highlights on sub-pixel grazing miss pixels so outer rims stay smooth.
    let specFinal = specOverlay * silAtten;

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
          finalCol = (bodyCol + specFinal * 0.88) * (1.0 - lblA) + lbl.rgb * frontMask + specFinal * 0.12;
        } else {
          finalCol = bodyCol * (1.0 - lblA * 0.92) + lbl.rgb * frontMask + specFinal;
        }
      } else {
        finalCol = bodyCol + specFinal;
      }
    } else {
      finalCol = bodyCol + specFinal;
    }
  }

  let finalAlpha = clamp(edgeAA * nodeOpacity, 0.0, 1.0);
  if (finalAlpha <= 1e-4) {
    discard;
  }

  return vec4<f32>(finalCol * finalAlpha * emissiveGain, finalAlpha);
}
