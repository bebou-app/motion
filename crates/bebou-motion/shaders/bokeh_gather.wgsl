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
  // b8: (maxNearCoc, maxFarCoc, tileMaskW, tileMaskH)
  b8: vec4<f32>,
  b9: vec4<f32>,
  b10: vec4<f32>,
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
  let cs = 1i << u32(level);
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
  let cs = 1i << u32(level);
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

  let maxNear = u.b8.x;
  let maxFar = u.b8.y;

  if (maxFar > 0.75) {
    if (maxFar >= 17.0) {
      farSum = farSum + gatherLevel(pixel, 3, true, fullDims, screenCentered, u);
    }
    if (maxFar >= 34.0) {
      farSum = farSum + gatherLevel(pixel, 4, true, fullDims, screenCentered, u);
    }
    if (maxFar >= 68.0) {
      farSum = farSum + gatherLevel(pixel, 5, true, fullDims, screenCentered, u);
    }
  }

  if (maxNear > 0.75) {
    if (maxNear >= 17.0) {
      nearSum = nearSum + gatherLevel(pixel, 3, false, fullDims, screenCentered, u);
    }
    if (maxNear >= 34.0) {
      nearSum = nearSum + gatherLevel(pixel, 4, false, fullDims, screenCentered, u);
    }
    if (maxNear >= 68.0) {
      nearSum = nearSum + gatherLevel(pixel, 5, false, fullDims, screenCentered, u);
    }
  }

  var out: CoarseOut;
  out.farRes = farSum;
  out.nearRes = nearSum;
  return out;
}
