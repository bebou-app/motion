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

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var hdrTex: texture_2d<f32>;
@group(0) @binding(2) var cocTex: texture_2d<f32>;
@group(0) @binding(3) var pyramidLightTex: texture_2d<f32>;
@group(0) @binding(4) var pyramidMomentTex: texture_2d<f32>;
@group(0) @binding(5) var coarseFarTex: texture_2d<f32>;
@group(0) @binding(6) var coarseNearTex: texture_2d<f32>;
@group(0) @binding(7) var tileMaskTex: texture_2d<f32>;
@group(0) @binding(8) var outTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(9) var<uniform> u: BokehUniforms;

// Single reused 18x18 (324) tile buffer pair = 10.1 KB threadgroup SRAM across tile mask, L0, L1, L2.
var<workgroup> sh_a: array<vec4<f32>, 324>;
var<workgroup> sh_b: array<vec4<f32>, 324>;
var<workgroup> wg_flags: u32;

fn getLevelOffsetC(level: i32, u: BokehUniforms) -> i32 {
  if (level == 1) { return i32(u.b5.x); }
  return i32(u.b5.y);
}

fn getLevelSizeC(level: i32, fullDims: vec2<i32>) -> vec2<i32> {
  let cs = 1i << u32(level);
  return vec2<i32>(max(1, (fullDims.x + cs - 1) / cs), max(1, (fullDims.y + cs - 1) / cs));
}

fn gatherFineShared(
  pixel: vec2<f32>,
  level: i32,
  far: bool,
  wgOrigin: vec2<i32>,
  fullDims: vec2<i32>,
  screenCentered: vec2<f32>,
  lidx: i32,
  u: BokehUniforms,
) -> vec4<f32> {
  let cs = 1i << u32(level);
  let fCs = f32(cs);
  let lvSize = getLevelSizeC(level, fullDims);
  let colOff = getLevelOffsetC(level, u);
  let sideYOff = select(0, i32(u.b4.z), far);

  // wgOrigin is aligned to 8px: L1 (cs=2) covers 4x4 cells -> 14x14 window; L2 (cs=4) covers 2x2 -> 12x12 window.
  let minBase = wgOrigin / cs;
  let winW = select(12, 14, level == 1);
  let winOrigin = minBase - vec2<i32>(5);
  let totalCells = winW * winW;

  for (var k: i32 = lidx; k < totalCells; k = k + 64) {
    let lxC = k % winW;
    let lyC = k / winW;
    let cx = winOrigin.x + lxC;
    let cy = winOrigin.y + lyC;
    if (far && (cx < 0 || cx >= lvSize.x || cy < 0 || cy >= lvSize.y)) {
      sh_a[k] = vec4<f32>(0.0);
      sh_b[k] = vec4<f32>(0.0);
    } else {
      let clX = clamp(cx, 0, lvSize.x - 1);
      let clY = clamp(cy, 0, lvSize.y - 1);
      let at = vec2<i32>(colOff + clX, sideYOff + clY);
      let light = textureLoad(pyramidLightTex, at, 0);
      sh_a[k] = light;
      if (light.a > 0.0001) {
        sh_b[k] = textureLoad(pyramidMomentTex, at, 0);
      } else {
        sh_b[k] = vec4<f32>(0.0);
      }
    }
  }
  workgroupBarrier();

  let baseCell = vec2<i32>(floor(pixel / fCs));
  let relBase = baseCell - winOrigin;
  let squeeze = 1.0 / max(u.b1.z, 0.5);
  let tipMax = u.b3.z;
  let locAmt = u.b2.w * 0.085;
  let hasLoc = locAmt > 0.002;

  var rgbAcc = vec3<f32>(0.0);
  var covAcc = 0.0;

  for (var j: i32 = -5; j <= 5; j = j + 1) {
    let rowIdx = (relBase.y + j) * winW;
    let cy = baseCell.y + j;
    for (var i: i32 = -5; i <= 5; i = i + 1) {
      let sIdx = rowIdx + (relBase.x + i);
      let light = sh_a[sIdx];
      let count = light.a;
      if (count <= 0.0001) { continue; }

      let moment = sh_b[sIdx];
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
fn cs_bokeh_composite(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>,
  @builtin(workgroup_id) wgid: vec3<u32>,
  @builtin(local_invocation_index) lidx: u32,
) {
  let fullDims = vec2<i32>(i32(u.b0.x), i32(u.b0.y));
  let fullDimsF = vec2<f32>(u.b0.x, u.b0.y);
  let wgOrigin = vec2<i32>(i32(wgid.x) * 8, i32(wgid.y) * 8);
  let lx = i32(lid.x);
  let ly = i32(lid.y);
  let li = i32(lidx);

  let maxNear = u.b8.x;
  let maxFar = u.b8.y;

  // Step 1: Workgroup-uniform 16x16 tile culling (3x3 covers L0 & L1; 5x5 covers L2).
  // Reuses sh_a[0..25] before L0/L1/L2 loads.
  let tileDims = vec2<i32>(max(1, (fullDims.x + 15) / 16), max(1, (fullDims.y + 15) / 16));
  let centerTile = clamp(wgOrigin / 16, vec2<i32>(0), tileDims - vec2<i32>(1));
  if (li < 25) {
    let dx = (li % 5) - 2;
    let dy = (li / 5) - 2;
    let tx = clamp(centerTile.x + dx, 0, tileDims.x - 1);
    let ty = clamp(centerTile.y + dy, 0, tileDims.y - 1);
    sh_a[li] = textureLoad(tileMaskTex, vec2<i32>(tx, ty), 0);
  }
  workgroupBarrier();

  if (li == 0) {
    var hasL0_3x3 = 0.0;
    var maxNear_3x3 = 0.0;
    var maxFar_3x3 = 0.0;
    var maxNear_5x5 = 0.0;
    var maxFar_5x5 = 0.0;
    for (var dy: i32 = -2; dy <= 2; dy = dy + 1) {
      let row = (dy + 2) * 5;
      for (var dx: i32 = -2; dx <= 2; dx = dx + 1) {
        let m = sh_a[row + (dx + 2)];
        maxNear_5x5 = max(maxNear_5x5, m.y);
        maxFar_5x5 = max(maxFar_5x5, m.z);
        if (abs(dx) <= 1 && abs(dy) <= 1) {
          hasL0_3x3 = max(hasL0_3x3, m.x);
          maxNear_3x3 = max(maxNear_3x3, m.y);
          maxFar_3x3 = max(maxFar_3x3, m.z);
        }
      }
    }
    var flags = 0u;
    if (hasL0_3x3 > 0.5) { flags = flags | 1u; }
    if (maxFar > 0.75 && maxFar_3x3 >= 4.25) { flags = flags | 2u; }
    if (maxFar > 0.75 && maxFar_5x5 >= 8.5) { flags = flags | 4u; }
    if (maxNear > 0.75 && maxNear_3x3 >= 4.25) { flags = flags | 8u; }
    if (maxNear > 0.75 && maxNear_5x5 >= 8.5) { flags = flags | 16u; }
    wg_flags = flags;
  }
  let flags = workgroupUniformLoad(&wg_flags);

  let gx = i32(gid.x);
  let gy = i32(gid.y);
  let inBounds = gx < fullDims.x && gy < fullDims.y;
  let pxInt = clamp(vec2<i32>(gx, gy), vec2<i32>(0), fullDims - vec2<i32>(1));
  let pixel = vec2<f32>(f32(gx) + 0.5, f32(gy) + 0.5);
  let uv = pixel / fullDimsF;
  let screenCentered = uv - vec2<f32>(0.5);

  let centerHdr = max(textureLoad(hdrTex, pxInt, 0).rgb, vec3<f32>(0.0));
  let centerCocData = textureLoad(cocTex, pxInt, 0);
  let centerCoc = centerCocData.r;
  let centerCov = centerCocData.b;
  let centerAbsCoc = abs(centerCoc);

  // Bilinear upsample large-radius coarse octaves (L3..L5).
  var cFar = vec4<f32>(0.0);
  if (maxFar >= 17.0) {
    cFar = max(textureSampleLevel(coarseFarTex, samp, uv, 0.0), vec4<f32>(0.0));
  }
  var cNear = vec4<f32>(0.0);
  if (maxNear >= 17.0) {
    cNear = max(textureSampleLevel(coarseNearTex, samp, uv, 0.0), vec4<f32>(0.0));
  }

  // Step 2: Workgroup-uniform L0 gather from cooperatively loaded 18x18 SRAM tile.
  var l0Far = vec4<f32>(0.0);
  var l0Near = vec4<f32>(0.0);
  if ((flags & 1u) != 0u) {
    let maxR = u.b0.z;
    for (var k: i32 = li; k < 324; k = k + 64) {
      let sx = wgOrigin.x - 5 + (k % 18);
      let sy = wgOrigin.y - 5 + (k / 18);
      if (sx < 0 || sx >= fullDims.x || sy < 0 || sy >= fullDims.y) {
        sh_a[k] = vec4<f32>(0.0);
        sh_b[k] = vec4<f32>(0.0);
      } else {
        let sCoord = vec2<i32>(sx, sy);
        let cocData = textureLoad(cocTex, sCoord, 0);
        let sCoc = cocData.r;
        let sCov = cocData.b;
        let r = min(abs(sCoc), maxR);
        var bw = 0.0;
        if (sCov > 0.01 && r > 0.75 && r < 5.1) {
          bw = bandWeight(r, 0);
        }
        if (bw > 0.001) {
          let col = max(textureLoad(hdrTex, sCoord, 0).rgb, vec3<f32>(0.0));
          sh_a[k] = vec4<f32>(col, sCov);
          sh_b[k] = vec4<f32>(sCoc, bw, r, 0.0);
        } else {
          sh_a[k] = vec4<f32>(0.0);
          sh_b[k] = vec4<f32>(0.0);
        }
      }
    }
    workgroupBarrier();

    let squeeze = 1.0 / max(u.b1.z, 0.5);
    let tipMax = u.b3.z;
    for (var j: i32 = -5; j <= 5; j = j + 1) {
      let rowBase = (ly + j + 5) * 18 + (lx + 5);
      for (var i: i32 = -5; i <= 5; i = i + 1) {
        let sIdx = rowBase + i;
        let sb = sh_b[sIdx];
        let bw = sb.y;
        if (bw <= 0.001) { continue; }
        let r = sb.z;
        let offset = vec2<f32>(f32(-i), f32(-j));
        let anisoDist = length(vec2<f32>(offset.x * squeeze, offset.y));
        if (anisoDist > r * tipMax + 0.85) { continue; }
        let isFar = sb.x > 0.0;
        let sh = analyticalShare(offset, r, 0.0, isFar, screenCentered, u);
        let sa = sh_a[sIdx];
        let cov = sh.x * bw * sa.a;
        if (cov <= 1e-6) { continue; }
        if (isFar) {
          l0Far = l0Far + vec4<f32>(sa.rgb * (sh.y * bw), cov);
        } else {
          l0Near = l0Near + vec4<f32>(sa.rgb * (sh.y * bw), cov);
        }
      }
    }
    workgroupBarrier();
  }

  // Step 3: Workgroup-uniform L1/L2 gathers reusing the same SRAM buffer.
  var farL1 = vec4<f32>(0.0);
  if ((flags & 2u) != 0u) {
    farL1 = gatherFineShared(pixel, 1, true, wgOrigin, fullDims, screenCentered, li, u);
  }
  var farL2 = vec4<f32>(0.0);
  if ((flags & 4u) != 0u) {
    farL2 = gatherFineShared(pixel, 2, true, wgOrigin, fullDims, screenCentered, li, u);
  }
  var nearL1 = vec4<f32>(0.0);
  if ((flags & 8u) != 0u) {
    nearL1 = gatherFineShared(pixel, 1, false, wgOrigin, fullDims, screenCentered, li, u);
  }
  var nearL2 = vec4<f32>(0.0);
  if ((flags & 16u) != 0u) {
    nearL2 = gatherFineShared(pixel, 2, false, wgOrigin, fullDims, screenCentered, li, u);
  }

  if (!inBounds) { return; }

  let farTotal = l0Far + farL1 + farL2 + cFar;
  let nearTotal = l0Near + nearL1 + nearL2 + cNear;

  let stageBg = max(u.b9.rgb, vec3<f32>(0.0));
  // Far-field layer: energy-conserving physical normalization.
  let farScale = mix(1.0, 0.92, smoothstep(0.65, 0.92, farTotal.a));
  let farAlpha = clamp(farTotal.a / farScale, 0.0, 1.0);
  let farRgb = farTotal.rgb / max(farTotal.a, farScale);
  // Preserve non-black stage background behind near-field defocused fringes when farAlpha < 1.
  let farBackdrop = stageBg * (1.0 - farAlpha) + farRgb;

  var col = mix(centerHdr * (1.0 - step(0.01, centerCov)), farRgb, farAlpha);
  if (centerCov <= 0.01) {
    col = max(farRgb, centerHdr * (1.0 - farAlpha) + farRgb);
  }

  if (centerCov > 0.01) {
    let sharpW = 1.0 - blurPresence(centerAbsCoc);
    let sharpCov = sharpW * centerCov;
    if (centerCoc >= 0.0) {
      // Occlude far-field bokeh behind in-focus foreground surfaces (sharpCov -> 1 means 0 far bleed).
      let farOccluded = farTotal * max(0.0, 1.0 - sharpCov);
      let farSurfCov = sharpCov + farOccluded.a;
      let farSurfScale = mix(1.0, 0.92, smoothstep(0.65, 0.92, farSurfCov));
      col = (centerHdr * sharpCov + farOccluded.rgb) / max(farSurfCov, farSurfScale);
    } else {
      col = farBackdrop * (1.0 - sharpCov) + centerHdr * sharpCov;
    }
  }

  let nearScale = mix(1.0, 0.88, smoothstep(0.60, 0.88, nearTotal.a));
  let nearAlpha = clamp(nearTotal.a / nearScale, 0.0, 1.0);
  if (nearTotal.a > 1e-5) {
    let nearRgb = nearTotal.rgb / max(nearTotal.a, nearScale);
    if (centerCov > 0.01 && centerCoc < 0.0) {
      let sharpW = 1.0 - blurPresence(centerAbsCoc);
      let sharpCov = sharpW * centerCov;
      let surfCov = sharpCov + nearTotal.a;
      let surfScale = mix(1.0, 0.88, smoothstep(0.60, 0.88, surfCov));
      let surfAlpha = clamp(surfCov / surfScale, 0.0, 1.0);
      let surfPremul = (centerHdr * sharpCov + nearTotal.rgb) / max(surfCov, surfScale);
      col = farBackdrop * (1.0 - surfAlpha) + surfPremul;
    } else {
      col = col * (1.0 - nearAlpha) + nearRgb;
    }
  }

  textureStore(outTex, pxInt, vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(60000.0)), 1.0));
}
