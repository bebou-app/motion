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
