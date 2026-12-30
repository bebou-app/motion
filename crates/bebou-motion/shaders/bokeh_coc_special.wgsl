// Dedicated Bokeh CoC depth/coverage shaders for SpecialGpuKind::LiquidGlass and
// SpecialGpuKind::DitherWave so raymarched glass slabs and dither-wave cards write exact
// per-pixel 3D depth/CoC into `bokeh.coc_tex` and never inherit distant background CoC.

struct BokehUniforms {
  b0: vec4<f32>,
  b1: vec4<f32>,
  b2: vec4<f32>,
  b3: vec4<f32>,
  b4: vec4<f32>,
  b5: vec4<f32>,
  b6: vec4<f32>,
  b7: vec4<f32>,
  b8: vec4<f32>,
  // b9: (stageBgLinR, stageBgLinG, stageBgLinB, 0)
  b9: vec4<f32>,
  // b10: (focusDistance, aperture, nearPlane, 0)
  b10: vec4<f32>,
};

struct LiquidGlassUniforms {
  invVP: mat4x4<f32>,
  invModel: mat4x4<f32>,
  model: mat4x4<f32>,
  camPosTime: vec4<f32>,
  boxDims: vec4<f32>,
  optics0: vec4<f32>,
  optics1: vec4<f32>,
  tintRgba: vec4<f32>,
  accentRgba: vec4<f32>,
  optics2: vec4<f32>,
  optics3: vec4<f32>,
  VP: mat4x4<f32>,
};

struct DitherWaveUniforms {
  currMVP: mat4x4<f32>,
  p0: vec4<f32>,
  p1: vec4<f32>,
  p2: vec4<f32>,
  p3: vec4<f32>,
  pal0: vec4<f32>,
  pal1: vec4<f32>,
  pal2: vec4<f32>,
  pal3: vec4<f32>,
  pal4: vec4<f32>,
};

@group(0) @binding(0) var<uniform> gU: LiquidGlassUniforms;
@group(0) @binding(1) var<uniform> bU: BokehUniforms;

struct GlassVsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_coc_glass(@builtin(vertex_index) vid: u32) -> GlassVsOut {
  var pts = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 3.0, -1.0),
    vec2<f32>(-1.0,  3.0)
  );
  let p = pts[vid];
  var out: GlassVsOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

fn slabDomeHeightCoc(halfW: f32, halfH: f32, halfD: f32, cushion: f32) -> f32 {
  let c = clamp(cushion, 0.0, 1.0);
  let baseDome = min(4.2, halfD * 0.14);
  let maxDome = min(halfD * 0.48, min(halfW, halfH) * 0.11);
  return select(
    mix(baseDome, maxDome, clamp((c - 0.25) / 0.75, 0.0, 1.0)),
    baseDome * (c / 0.25),
    c < 0.25
  );
}

fn sdLiquidSlabCoc(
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
  let dome = (1.0 - smoothstep(0.0, 1.15, rSq)) * slabDomeHeightCoc(halfW, halfH, halfD, cushion);

  let dz = abs(p.z) - max(1.0, halfD - bev + dome);
  let w2 = vec2<f32>(d2, dz);
  return length(max(w2, vec2<f32>(0.0))) + min(max(w2.x, w2.y), 0.0) - bev;
}

@fragment
fn fs_coc_glass(inp: GlassVsOut) -> @location(0) vec4<f32> {
  let nodeOpacity = gU.optics1.y;
  if (nodeOpacity < 0.08) {
    discard;
  }

  let halfW = max(2.0, gU.boxDims.x);
  let halfH = max(2.0, gU.boxDims.y);
  let halfD = max(2.0, gU.boxDims.z);
  let cornerR = gU.boxDims.w;
  let bevel = gU.optics0.x;
  let cushion = clamp(gU.optics2.w, 0.0, 1.0);

  let ndc = vec2<f32>(inp.uv.x * 2.0 - 1.0, 1.0 - inp.uv.y * 2.0);
  let nearW = gU.invVP * vec4<f32>(ndc, 0.0, 1.0);
  let farW = gU.invVP * vec4<f32>(ndc, 1.0, 1.0);
  let nearSign = select(1.0, -1.0, nearW.w < 0.0);
  let farSign = select(1.0, -1.0, farW.w < 0.0);
  let pNear = nearW.xyz / (max(abs(nearW.w), 1e-6) * nearSign);
  let pFar = farW.xyz / (max(abs(farW.w), 1e-6) * farSign);
  let roWorld = pNear;
  let rayDelta = pFar - pNear;
  let rdWorld = rayDelta / max(length(rayDelta), 1e-6);

  let ro = (gU.invModel * vec4<f32>(roWorld, 1.0)).xyz;
  let rdRaw = (gU.invModel * vec4<f32>(rdWorld, 0.0)).xyz;
  let rd = rdRaw / max(length(rdRaw), 1e-6);

  let domeMaxPad = slabDomeHeightCoc(halfW, halfH, halfD, cushion) + 10.0;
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

  var t = max(0.0, tEnter);
  var hit = false;
  var minDist = 1e6;
  var tClosest = t;
  for (var i: i32 = 0; i < 56; i = i + 1) {
    if (t > tExit) {
      break;
    }
    let p = ro + rd * t;
    let d = sdLiquidSlabCoc(p, halfW, halfH, halfD, cornerR, bevel, cushion);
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
  let edgeAA = select(1.0 - smoothstep(0.03, 1.25, minDist), 1.0, hit);
  if (edgeAA < 0.45) {
    discard;
  }

  let pLocal = ro + rd * select(tClosest, t, hit);
  let pWorld = (gU.model * vec4<f32>(pLocal, 1.0)).xyz;
  let clipPos = gU.VP * vec4<f32>(pWorld, 1.0);

  let nearP = max(bU.b10.z, 1.0);
  let z = max(clipPos.w, nearP);
  let zf = max(bU.b10.x, nearP);
  let aperture = bU.b10.y;
  let resScale = max(bU.b0.y, 1.0) / 1080.0;
  let maxR = max(bU.b0.z, 4.0);
  let cocScale = max(bU.b3.y, 0.1);

  let signedCoC = clamp(((z - zf) / z) * aperture * 64.0 * cocScale * resScale, -maxR, maxR);
  let cov = select(clamp(nodeOpacity, 0.08, 1.0), 1.0, nodeOpacity >= 0.98);
  return vec4<f32>(signedCoC, z, cov, 1.0);
}

@group(0) @binding(2) var<uniform> dwU: DitherWaveUniforms;

struct DwVsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) localPx: vec2<f32>,
  @location(1) viewDepth: f32,
};

@vertex
fn vs_coc_dither_wave(@builtin(vertex_index) vid: u32) -> DwVsOut {
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0,  1.0), vec2<f32>( 1.0,  1.0), vec2<f32>( 1.0, -1.0),
    vec2<f32>(-1.0,  1.0), vec2<f32>( 1.0, -1.0), vec2<f32>(-1.0, -1.0)
  );
  let c = corners[vid];
  let localPos = vec4<f32>(c.x * dwU.p0.x, c.y * dwU.p0.y, 0.0, 1.0);
  let clipPos = dwU.currMVP * localPos;
  var out: DwVsOut;
  out.pos = clipPos;
  out.localPx = vec2<f32>(c.x * dwU.p0.x, -c.y * dwU.p0.y);
  out.viewDepth = clipPos.w;
  return out;
}

fn sdRoundedBoxCocDW(p: vec2<f32>, halfSize: vec2<f32>, radius: f32) -> f32 {
  let r = clamp(radius, 0.0, min(halfSize.x, halfSize.y));
  let q = abs(p) - (halfSize - vec2<f32>(r));
  return length(max(q, vec2<f32>(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

@fragment
fn fs_coc_dither_wave(inp: DwVsOut) -> @location(0) vec4<f32> {
  let aaWidth = max(0.75, length(fwidth(inp.localPx)) * 0.72);
  let halfW = max(2.0, dwU.p0.x);
  let halfH = max(2.0, dwU.p0.y);
  let cornerR = dwU.p0.z;
  let nodeOpacity = dwU.p0.w;

  let sdf = sdRoundedBoxCocDW(inp.localPx, vec2<f32>(halfW, halfH), cornerR);
  let edgeAA = 1.0 - smoothstep(-aaWidth, aaWidth, sdf);
  if (edgeAA < 0.45 || nodeOpacity < 0.08) {
    discard;
  }

  let nearP = max(bU.b10.z, 1.0);
  let z = max(inp.viewDepth, nearP);
  let zf = max(bU.b10.x, nearP);
  let aperture = bU.b10.y;
  let resScale = max(bU.b0.y, 1.0) / 1080.0;
  let maxR = max(bU.b0.z, 4.0);
  let cocScale = max(bU.b3.y, 0.1);

  let signedCoC = clamp(((z - zf) / z) * aperture * 64.0 * cocScale * resScale, -maxR, maxR);
  let cov = select(clamp(nodeOpacity, 0.08, 1.0), 1.0, nodeOpacity >= 0.98);
  return vec4<f32>(signedCoC, z, cov, 1.0);
}
