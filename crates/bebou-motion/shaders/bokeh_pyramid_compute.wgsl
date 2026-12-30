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

fn hdrLuminance(c: vec3<f32>) -> f32 {
  return dot(max(c, vec3<f32>(0.0)), vec3<f32>(0.2126, 0.7152, 0.0722));
}

// Packed pyramid layout: near side occupies rows [0, atlasH), far side occupies [atlasH, 2*atlasH).
@group(0) @binding(0) var hdrTex: texture_2d<f32>;
@group(0) @binding(1) var cocTex: texture_2d<f32>;
@group(0) @binding(2) var pyramidLightOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var pyramidMomentOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var tileMaskOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var<uniform> u: BokehUniforms;

// Compact ~7.5 KB threadgroup SRAM (well within Metal's 32 KB limit for max occupancy).
var<workgroup> sh_hdr: array<vec4<f32>, 256>;      // .rgb = max(hdr, 0), .a = sCoc
var<workgroup> sh_cov: array<f32, 256>;            // sCov (0.0 when OOB or <= 0.01)
var<workgroup> sh_mask_row: array<vec4<f32>, 16>;  // (hasL0, maxNear, maxFar, 0.0)
var<workgroup> wg_max_near: f32;
var<workgroup> wg_max_far: f32;
// Parallel row-chunk partials for L3 (0..16 near, 16..32 far) and L4 (32..48 near, 48..64 far).
var<workgroup> sh_part_a: array<vec4<f32>, 64>;    // (rgbSum, countSum)
var<workgroup> sh_part_b: array<vec4<f32>, 64>;    // (posSum.x, posSum.y, sqSum, radSum)
var<workgroup> sh_part_imp: array<f32, 64>;        // impSum

struct CellAcc {
  rgbSum: vec3<f32>,
  countSum: f32,
  impSum: f32,
  posSum: vec2<f32>,
  sqSum: f32,
  radSum: f32,
};

fn zeroAcc() -> CellAcc {
  return CellAcc(vec3<f32>(0.0), 0.0, 0.0, vec2<f32>(0.0), 0.0, 0.0);
}

fn finalizeAndStoreCell(acc: CellAcc, at: vec2<i32>) {
  if (acc.countSum > 0.0001 && acc.impSum > 1e-6) {
    // Clamp below IEEE-754 f16 max (65504) so Rgba16Float storage never overflows to +Inf -> NaN.
    let meanRgb = clamp(acc.rgbSum / acc.countSum, vec3<f32>(0.0), vec3<f32>(60000.0));
    let centroid = acc.posSum / acc.impSum;
    let variance = max(0.0, (acc.sqSum / acc.impSum) - dot(centroid, centroid));
    let meanRad = acc.radSum / acc.impSum;
    textureStore(pyramidLightOut, at, vec4<f32>(meanRgb, min(acc.countSum, 60000.0)));
    textureStore(pyramidMomentOut, at, vec4<f32>(centroid.x, centroid.y, min(variance, 60000.0), meanRad));
  } else {
    textureStore(pyramidLightOut, at, vec4<f32>(0.0));
    textureStore(pyramidMomentOut, at, vec4<f32>(0.0));
  }
}

fn accumSubRect(
  subX: i32,
  subY: i32,
  w: i32,
  h: i32,
  cellSize: i32,
  level: i32,
  far: bool,
  maxR: f32,
  hiGain: f32,
  hiThresh: f32,
) -> CellAcc {
  var acc = zeroAcc();
  let halfCs = f32(cellSize) * 0.5;
  let cellOrgX = (subX / cellSize) * cellSize;
  let cellOrgY = (subY / cellSize) * cellSize;

  for (var dy: i32 = 0; dy < h; dy = dy + 1) {
    let ly = subY + dy;
    let rowBase = ly * 16;
    let relY = f32(ly - cellOrgY) + 0.5 - halfCs;
    for (var dx: i32 = 0; dx < w; dx = dx + 1) {
      let lx = subX + dx;
      let idx = rowBase + lx;
      let sCov = sh_cov[idx];
      if (sCov <= 0.01) { continue; }
      let hdrCoc = sh_hdr[idx];
      let sCoc = hdrCoc.a;
      let isSide = select((sCoc < -0.5), (sCoc > 0.5), far);
      if (!isSide) { continue; }

      let r = min(abs(sCoc), maxR);
      let bw = bandWeight(r, level);
      if (bw <= 0.001) { continue; }

      let col = hdrCoc.rgb;
      let lum = hdrLuminance(col);
      let hiBoost = 1.0 + max(0.0, lum - hiThresh) * hiGain * smoothstep(3.0, 14.0, r);
      let wCount = bw * sCov;
      let imp = (min(lum, 255.0) + 0.002 * sCov) * bw;
      let rel = vec2<f32>(f32(lx - cellOrgX) + 0.5 - halfCs, relY);

      acc.rgbSum = acc.rgbSum + col * (bw * hiBoost);
      acc.countSum = acc.countSum + wCount;
      acc.impSum = acc.impSum + imp;
      acc.posSum = acc.posSum + rel * imp;
      acc.sqSum = acc.sqSum + dot(rel, rel) * imp;
      acc.radSum = acc.radSum + r * imp;
    }
  }
  return acc;
}

@compute @workgroup_size(16, 16, 1)
fn cs_build_l1_l4(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>,
  @builtin(workgroup_id) wgid: vec3<u32>,
  @builtin(local_invocation_index) lidx: u32,
) {
  let fullDims = vec2<i32>(i32(u.b0.x), i32(u.b0.y));
  let maxR = u.b0.z;
  let hiGain = u.b2.y;
  let hiThresh = u.b2.z;
  let atlasH = i32(u.b4.z);
  let nearActive = u.b8.x > 0.75;
  let farActive = u.b8.y > 0.75;

  // Step 1: Load each 1920x1080 pixel from DRAM exactly once into threadgroup SRAM.
  let gx = i32(gid.x);
  let gy = i32(gid.y);
  var cov = 0.0;
  var hc = vec4<f32>(0.0);
  if (gx < fullDims.x && gy < fullDims.y) {
    let cocData = textureLoad(cocTex, vec2<i32>(gx, gy), 0);
    if (cocData.b > 0.01) {
      cov = cocData.b;
      let sCoc = cocData.r;
      var col = vec3<f32>(0.0);
      if (abs(sCoc) > 0.5) {
        col = max(textureLoad(hdrTex, vec2<i32>(gx, gy), 0).rgb, vec3<f32>(0.0));
      }
      hc = vec4<f32>(col, sCoc);
    }
  }
  sh_cov[lidx] = cov;
  sh_hdr[lidx] = hc;
  workgroupBarrier();

  // Step 2: Parallel 16-row reduction for the 16x16 tile occupancy mask.
  if (lidx < 16u) {
    let rowBase = i32(lidx) * 16;
    var rowL0 = 0.0;
    var rowNear = 0.0;
    var rowFar = 0.0;
    for (var x: i32 = 0; x < 16; x = x + 1) {
      let c = sh_cov[rowBase + x];
      if (c > 0.01) {
        let sCoc = sh_hdr[rowBase + x].a;
        let r = min(abs(sCoc), maxR);
        if (r > 0.75 && r < 5.1) { rowL0 = 1.0; }
        if (sCoc < -0.5) { rowNear = max(rowNear, r); }
        if (sCoc > 0.5) { rowFar = max(rowFar, r); }
      }
    }
    sh_mask_row[lidx] = vec4<f32>(rowL0, rowNear, rowFar, 0.0);
  }
  workgroupBarrier();

  if (lidx == 0u) {
    var hasL0 = 0.0;
    var maxNear = 0.0;
    var maxFar = 0.0;
    for (var y: i32 = 0; y < 16; y = y + 1) {
      let mr = sh_mask_row[y];
      hasL0 = max(hasL0, mr.x);
      maxNear = max(maxNear, mr.y);
      maxFar = max(maxFar, mr.z);
    }
    wg_max_near = maxNear;
    wg_max_far = maxFar;
    let tileW = max(1, (fullDims.x + 15) / 16);
    let tileH = max(1, (fullDims.y + 15) / 16);
    let tx = i32(wgid.x);
    let ty = i32(wgid.y);
    if (tx < tileW && ty < tileH) {
      textureStore(tileMaskOut, vec2<i32>(tx, ty), vec4<f32>(hasL0, maxNear, maxFar, 1.0));
    }
  }
  workgroupBarrier();

  let maxNear = wg_max_near;
  let maxFar = wg_max_far;
  let doNear = nearActive && maxNear >= 4.25;
  let doFar = farActive && maxFar >= 4.25;

  let o1 = i32(u.b5.x);
  let o2 = i32(u.b5.y);
  let o3 = i32(u.b5.z);
  let o4 = i32(u.b5.w);

  let w1 = i32(u.b6.y);
  let h1 = i32(u.b6.z);
  let w2 = i32(u.b6.w);
  let h2 = i32(u.b7.x);
  let w3 = i32(u.b7.y);
  let h3 = i32(u.b7.z);
  let w4 = i32(u.b7.w);
  let h4 = max(1, (fullDims.y + 15) / 16);

  let wgX = i32(wgid.x);
  let wgY = i32(wgid.y);

  // Step 3: Build L1..L4 for both sides concurrently from SRAM (max 16 taps per thread).
  // L1 (2x2, 64 cells per side): threads 0..64 (near), 64..128 (far)
  if (lidx < 128u) {
    let far = lidx >= 64u;
    let cellIdx = i32(lidx & 63u);
    let subCx = cellIdx & 7;
    let subCy = cellIdx >> 3u;
    let cx = wgX * 8 + subCx;
    let cy = wgY * 8 + subCy;
    if (cx < w1 && cy < h1) {
      let sideY = select(0, atlasH, far);
      let isActive = select(doNear, doFar, far);
      let at = vec2<i32>(o1 + cx, sideY + cy);
      if (isActive) {
        let acc = accumSubRect(subCx * 2, subCy * 2, 2, 2, 2, 1, far, maxR, hiGain, hiThresh);
        finalizeAndStoreCell(acc, at);
      } else {
        textureStore(pyramidLightOut, at, vec4<f32>(0.0));
        textureStore(pyramidMomentOut, at, vec4<f32>(0.0));
      }
    }
  }
  // L2 (4x4, 16 cells per side): threads 128..144 (near), 144..160 (far)
  else if (lidx < 160u) {
    let far = lidx >= 144u;
    let cellIdx = i32(lidx - select(128u, 144u, far));
    let subCx = cellIdx & 3;
    let subCy = cellIdx >> 2u;
    let cx = wgX * 4 + subCx;
    let cy = wgY * 4 + subCy;
    if (cx < w2 && cy < h2) {
      let sideY = select(0, atlasH, far);
      let isActive = select(nearActive && maxNear >= 8.5, farActive && maxFar >= 8.5, far);
      let at = vec2<i32>(o2 + cx, sideY + cy);
      if (isActive) {
        let acc = accumSubRect(subCx * 4, subCy * 4, 4, 4, 4, 2, far, maxR, hiGain, hiThresh);
        finalizeAndStoreCell(acc, at);
      } else {
        textureStore(pyramidLightOut, at, vec4<f32>(0.0));
        textureStore(pyramidMomentOut, at, vec4<f32>(0.0));
      }
    }
  }
  // L3 (8x8, 4 cells per side × 4 two-row strips): threads 160..176 (near), 176..192 (far)
  else if (lidx < 192u) {
    let far = lidx >= 176u;
    let local = i32(lidx - 160u);
    let inSide = local & 15;
    let cellIdx = inSide >> 2u;
    let strip = inSide & 3;
    let isActive = select(nearActive && maxNear >= 17.0, farActive && maxFar >= 17.0, far);
    if (isActive) {
      let subCx = cellIdx & 1;
      let subCy = cellIdx >> 1u;
      let acc = accumSubRect(subCx * 8, subCy * 8 + strip * 2, 8, 2, 8, 3, far, maxR, hiGain, hiThresh);
      sh_part_a[local] = vec4<f32>(acc.rgbSum, acc.countSum);
      sh_part_b[local] = vec4<f32>(acc.posSum.x, acc.posSum.y, acc.sqSum, acc.radSum);
      sh_part_imp[local] = acc.impSum;
    } else {
      sh_part_a[local] = vec4<f32>(0.0);
      sh_part_b[local] = vec4<f32>(0.0);
      sh_part_imp[local] = 0.0;
    }
  }
  // L4 (16x16, 1 cell per side × 16 rows): threads 192..208 (near), 208..224 (far)
  else if (lidx < 224u) {
    let far = lidx >= 208u;
    let row = i32(lidx - select(192u, 208u, far));
    let pIdx = 32 + i32(lidx - 192u);
    let isActive = select(nearActive && maxNear >= 34.0, farActive && maxFar >= 34.0, far);
    if (isActive) {
      let acc = accumSubRect(0, row, 16, 1, 16, 4, far, maxR, hiGain, hiThresh);
      sh_part_a[pIdx] = vec4<f32>(acc.rgbSum, acc.countSum);
      sh_part_b[pIdx] = vec4<f32>(acc.posSum.x, acc.posSum.y, acc.sqSum, acc.radSum);
      sh_part_imp[pIdx] = acc.impSum;
    } else {
      sh_part_a[pIdx] = vec4<f32>(0.0);
      sh_part_b[pIdx] = vec4<f32>(0.0);
      sh_part_imp[pIdx] = 0.0;
    }
  }
  workgroupBarrier();

  // Step 4: Final reductions & stores for L3 (8 cells) and L4 (2 cells).
  if (lidx < 8u) {
    let far = lidx >= 4u;
    let cellIdx = i32(lidx & 3u);
    let subCx = cellIdx & 1;
    let subCy = cellIdx >> 1u;
    let cx = wgX * 2 + subCx;
    let cy = wgY * 2 + subCy;
    if (cx < w3 && cy < h3) {
      let sideY = select(0, atlasH, far);
      let at = vec2<i32>(o3 + cx, sideY + cy);
      let isActive = select(nearActive && maxNear >= 17.0, farActive && maxFar >= 17.0, far);
      if (isActive) {
        let base = select(0, 16, far) + cellIdx * 4;
        var a = vec4<f32>(0.0);
        var b = vec4<f32>(0.0);
        var imp = 0.0;
        for (var k: i32 = 0; k < 4; k = k + 1) {
          a = a + sh_part_a[base + k];
          b = b + sh_part_b[base + k];
          imp = imp + sh_part_imp[base + k];
        }
        finalizeAndStoreCell(CellAcc(a.xyz, a.w, imp, b.xy, b.z, b.w), at);
      } else {
        textureStore(pyramidLightOut, at, vec4<f32>(0.0));
        textureStore(pyramidMomentOut, at, vec4<f32>(0.0));
      }
    }
  } else if (lidx == 8u || lidx == 9u) {
    let far = lidx == 9u;
    let cx = wgX;
    let cy = wgY;
    if (cx < w4 && cy < h4) {
      let sideY = select(0, atlasH, far);
      let at = vec2<i32>(o4 + cx, sideY + cy);
      let isActive = select(nearActive && maxNear >= 34.0, farActive && maxFar >= 34.0, far);
      if (isActive) {
        let base = select(32, 48, far);
        var a = vec4<f32>(0.0);
        var b = vec4<f32>(0.0);
        var imp = 0.0;
        for (var k: i32 = 0; k < 16; k = k + 1) {
          a = a + sh_part_a[base + k];
          b = b + sh_part_b[base + k];
          imp = imp + sh_part_imp[base + k];
        }
        finalizeAndStoreCell(CellAcc(a.xyz, a.w, imp, b.xy, b.z, b.w), at);
      } else {
        textureStore(pyramidLightOut, at, vec4<f32>(0.0));
        textureStore(pyramidMomentOut, at, vec4<f32>(0.0));
      }
    }
  }
}

// L5 (32x32, stride 2 = 16x16 taps): dispatched only when maxNear >= 68 || maxFar >= 68.
@compute @workgroup_size(8, 8, 1)
fn cs_build_l5(@builtin(global_invocation_id) gid: vec3<u32>) {
  let fullDims = vec2<i32>(i32(u.b0.x), i32(u.b0.y));
  let w5 = max(1, (fullDims.x + 31) / 32);
  let h5 = max(1, (fullDims.y + 31) / 32);
  let cx = i32(gid.x);
  let cy = i32(gid.y);
  if (cx >= w5 || cy >= h5) { return; }

  let maxR = u.b0.z;
  let hiGain = u.b2.y;
  let hiThresh = u.b2.z;
  let atlasH = i32(u.b4.z);
  let o5 = i32(u.b6.x);
  let doNear = u.b8.x >= 68.0;
  let doFar = u.b8.y >= 68.0;

  let origin = vec2<i32>(cx, cy) * 32;
  let cellCenter = vec2<f32>(origin) + vec2<f32>(16.0);
  let stepWeight = 4.0;

  var nearAcc = zeroAcc();
  var farAcc = zeroAcc();

  for (var dy: i32 = 0; dy < 32; dy = dy + 2) {
    let sy = origin.y + dy;
    if (sy >= fullDims.y) { break; }
    for (var dx: i32 = 0; dx < 32; dx = dx + 2) {
      let sx = origin.x + dx;
      if (sx >= fullDims.x) { break; }

      let sCoord = vec2<i32>(sx, sy);
      let cocData = textureLoad(cocTex, sCoord, 0);
      let sCoc = cocData.r;
      let sCov = cocData.b;
      if (sCov <= 0.01) { continue; }

      let isFar = sCoc > 0.5;
      let isNear = sCoc < -0.5;
      if ((!isFar || !doFar) && (!isNear || !doNear)) { continue; }

      let r = min(abs(sCoc), maxR);
      let bw = bandWeight(r, 5);
      if (bw <= 0.001) { continue; }

      let col = max(textureLoad(hdrTex, sCoord, 0).rgb, vec3<f32>(0.0));
      let lum = hdrLuminance(col);
      let hiBoost = 1.0 + max(0.0, lum - hiThresh) * hiGain * smoothstep(3.0, 14.0, r);
      let baseW = bw * stepWeight;
      let wCount = baseW * sCov;
      let imp = (min(lum, 255.0) + 0.002 * sCov) * baseW;
      let rel = vec2<f32>(f32(sx) + 0.5, f32(sy) + 0.5) - cellCenter;

      if (isFar) {
        farAcc.rgbSum = farAcc.rgbSum + col * (baseW * hiBoost);
        farAcc.countSum = farAcc.countSum + wCount;
        farAcc.impSum = farAcc.impSum + imp;
        farAcc.posSum = farAcc.posSum + rel * imp;
        farAcc.sqSum = farAcc.sqSum + dot(rel, rel) * imp;
        farAcc.radSum = farAcc.radSum + r * imp;
      } else {
        nearAcc.rgbSum = nearAcc.rgbSum + col * (baseW * hiBoost);
        nearAcc.countSum = nearAcc.countSum + wCount;
        nearAcc.impSum = nearAcc.impSum + imp;
        nearAcc.posSum = nearAcc.posSum + rel * imp;
        nearAcc.sqSum = nearAcc.sqSum + dot(rel, rel) * imp;
        nearAcc.radSum = nearAcc.radSum + r * imp;
      }
    }
  }

  if (doNear) {
    finalizeAndStoreCell(nearAcc, vec2<i32>(o5 + cx, cy));
  }
  if (doFar) {
    finalizeAndStoreCell(farAcc, vec2<i32>(o5 + cx, atlasH + cy));
  }
}
