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
  // b9: (stageBgLinR, stageBgLinG, stageBgLinB, 0)
  b9: vec4<f32>,
  // b10: (focusDistance, aperture, nearPlane, 0)
  b10: vec4<f32>,
};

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

fn catsEyeFactor(offset: vec2<f32>, radius: f32, screenCentered: vec2<f32>, u: BokehUniforms) -> f32 {
  let ce = u.b1.w;
  if (ce <= 0.001) { return 1.0; }
  let squeeze = 1.0 / max(u.b1.z, 0.5);
  let diskPos = vec2<f32>(offset.x * squeeze, offset.y) / max(radius, 1.0);
  let pupilDist = length(diskPos + screenCentered * (1.25 * ce));
  return 1.0 - smoothstep(0.92, 1.10, pupilDist);
}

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
  let rFrac = clamp(dist / max(rEdge, 0.5), 0.0, 1.0);
  let rimBoost = 1.0 + u.b2.x * smoothstep(0.68, 0.99, rFrac) * smoothstep(3.0, 16.0, radius);
  let denom = (radius * radius + edge2 / 12.0) * 3.14159265;
  let share = (cover * squeeze) / max(denom, 1.0);
  return vec2<f32>(share, share * rimBoost);
}

@group(0) @binding(0) var pyramidLightTex: texture_2d<f32>;
@group(0) @binding(1) var pyramidMomentTex: texture_2d<f32>;
@group(0) @binding(2) var coarseFarOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var coarseNearOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var<uniform> u: BokehUniforms;

// Max union window for an 8x8 half-res workgroup across L3..L5 is <= 13x13; allocate 14x14 (6.1 KB).
var<workgroup> sh_light: array<vec4<f32>, 196>;
var<workgroup> sh_moment: array<vec4<f32>, 196>;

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

fn gatherLevelShared(
  pixel: vec2<f32>,
  level: i32,
  far: bool,
  fullDims: vec2<i32>,
  screenCentered: vec2<f32>,
  wgMinPx: vec2<f32>,
  wgMaxPx: vec2<f32>,
  lidx: i32,
  u: BokehUniforms,
) -> vec4<f32> {
  let cs = 1i << u32(level);
  let fCs = f32(cs);
  let lvSize = getLevelSize(level, fullDims);
  let colOff = getLevelOffset(level, u);
  let sideYOff = select(0, i32(u.b4.z), far);

  let minBase = vec2<i32>(floor(wgMinPx / fCs));
  let maxBase = vec2<i32>(floor(wgMaxPx / fCs));
  let winOrigin = minBase - vec2<i32>(5);
  let winSize = (maxBase - minBase) + vec2<i32>(11);
  let totalCells = winSize.x * winSize.y;

  // Cooperatively load the union cell window into threadgroup SRAM (~2.6 loads/thread).
  for (var k: i32 = lidx; k < totalCells; k = k + 64) {
    let lxC = k % winSize.x;
    let lyC = k / winSize.x;
    let cx = winOrigin.x + lxC;
    let cy = winOrigin.y + lyC;
    if (far && (cx < 0 || cx >= lvSize.x || cy < 0 || cy >= lvSize.y)) {
      sh_light[k] = vec4<f32>(0.0);
      sh_moment[k] = vec4<f32>(0.0);
    } else {
      let clX = clamp(cx, 0, lvSize.x - 1);
      let clY = clamp(cy, 0, lvSize.y - 1);
      let at = vec2<i32>(colOff + clX, sideYOff + clY);
      let light = textureLoad(pyramidLightTex, at, 0);
      sh_light[k] = light;
      if (light.a > 0.0001) {
        sh_moment[k] = textureLoad(pyramidMomentTex, at, 0);
      } else {
        sh_moment[k] = vec4<f32>(0.0);
      }
    }
  }
  workgroupBarrier();

  let baseCell = vec2<i32>(floor(pixel / fCs));
  let squeeze = 1.0 / max(u.b1.z, 0.5);
  let tipMax = u.b3.z;
  let locAmt = u.b2.w * 0.085;
  let hasLoc = locAmt > 0.002;

  var rgbAcc = vec3<f32>(0.0);
  var covAcc = 0.0;

  let relBase = baseCell - winOrigin;
  for (var j: i32 = -5; j <= 5; j = j + 1) {
    let rowIdx = (relBase.y + j) * winSize.x;
    let cy = baseCell.y + j;
    for (var i: i32 = -5; i <= 5; i = i + 1) {
      let sIdx = rowIdx + (relBase.x + i);
      let light = sh_light[sIdx];
      let count = light.a;
      if (count <= 0.0001) { continue; }

      let moment = sh_moment[sIdx];
      let rad = moment.w;
      if (rad <= 0.5) { continue; }

      let cx = baseCell.x + i;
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
  workgroupBarrier();
  return vec4<f32>(rgbAcc, covAcc);
}

@compute @workgroup_size(8, 8, 1)
fn cs_gather_coarse(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(workgroup_id) wgid: vec3<u32>,
  @builtin(local_invocation_index) lidx: u32,
) {
  let fullDims = vec2<i32>(i32(u.b0.x), i32(u.b0.y));
  let fullDimsF = vec2<f32>(u.b0.x, u.b0.y);
  let coarseDims = vec2<i32>(i32(u.b6.y), i32(u.b6.z));
  let coarseDimsF = vec2<f32>(f32(coarseDims.x), f32(coarseDims.y));

  let gx = i32(gid.x);
  let gy = i32(gid.y);
  let uv = (vec2<f32>(f32(gx), f32(gy)) + vec2<f32>(0.5)) / coarseDimsF;
  let pixel = uv * fullDimsF;
  let screenCentered = uv - vec2<f32>(0.5);

  let wgOrigin = vec2<f32>(f32(wgid.x * 8u), f32(wgid.y * 8u));
  let wgMinPx = ((wgOrigin + vec2<f32>(0.5)) / coarseDimsF) * fullDimsF;
  let wgMaxPx = ((wgOrigin + vec2<f32>(7.5)) / coarseDimsF) * fullDimsF;
  let li = i32(lidx);

  var farSum = vec4<f32>(0.0);
  var nearSum = vec4<f32>(0.0);

  let maxNear = u.b8.x;
  let maxFar = u.b8.y;

  if (maxFar > 0.75) {
    if (maxFar >= 17.0) {
      farSum = farSum + gatherLevelShared(pixel, 3, true, fullDims, screenCentered, wgMinPx, wgMaxPx, li, u);
    }
    if (maxFar >= 34.0) {
      farSum = farSum + gatherLevelShared(pixel, 4, true, fullDims, screenCentered, wgMinPx, wgMaxPx, li, u);
    }
    if (maxFar >= 68.0) {
      farSum = farSum + gatherLevelShared(pixel, 5, true, fullDims, screenCentered, wgMinPx, wgMaxPx, li, u);
    }
  }

  if (maxNear > 0.75) {
    if (maxNear >= 17.0) {
      nearSum = nearSum + gatherLevelShared(pixel, 3, false, fullDims, screenCentered, wgMinPx, wgMaxPx, li, u);
    }
    if (maxNear >= 34.0) {
      nearSum = nearSum + gatherLevelShared(pixel, 4, false, fullDims, screenCentered, wgMinPx, wgMaxPx, li, u);
    }
    if (maxNear >= 68.0) {
      nearSum = nearSum + gatherLevelShared(pixel, 5, false, fullDims, screenCentered, wgMinPx, wgMaxPx, li, u);
    }
  }

  if (gx < coarseDims.x && gy < coarseDims.y) {
    let at = vec2<i32>(gx, gy);
    textureStore(coarseFarOut, at, farSum);
    textureStore(coarseNearOut, at, nearSum);
  }
}
