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
@group(0) @binding(10) var tileMaskTex: texture_2d<f32>;

fn getLevelOffsetC(level: i32, u: BokehUniforms) -> i32 {
  if (level == 1) { return i32(u.b5.x); }
  return i32(u.b5.y);
}

fn getLevelSizeC(level: i32, fullDims: vec2<i32>) -> vec2<i32> {
  let cs = 1i << u32(level);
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
  let cs = 1i << u32(level);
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

  let maxNear = u.b8.x;
  let maxFar = u.b8.y;
  let tileDims = vec2<i32>(max(1, i32(u.b8.z)), max(1, i32(u.b8.w)));
  let tile = clamp(pxInt / 20, vec2<i32>(0), tileDims - vec2<i32>(1));
  var localHasL0 = 0.0;
  var localMaxNear = 0.0;
  var localMaxFar = 0.0;
  for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
    let ty = clamp(tile.y + dy, 0, tileDims.y - 1);
    for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
      let tx = clamp(tile.x + dx, 0, tileDims.x - 1);
      let m = textureLoad(tileMaskTex, vec2<i32>(tx, ty), 0);
      localHasL0 = max(localHasL0, m.x);
      localMaxNear = max(localMaxNear, m.y);
      localMaxFar = max(localMaxFar, m.z);
    }
  }

  // Bilinear upsample large-radius coarse octaves (L3..L5)
  var cFar = vec4<f32>(0.0);
  if (maxFar >= 17.0) {
    cFar = max(textureSampleLevel(coarseFarTex, samp, inp.uv, 0.0), vec4<f32>(0.0));
  }
  var cNear = vec4<f32>(0.0);
  if (maxNear >= 17.0) {
    cNear = max(textureSampleLevel(coarseNearTex, samp, inp.uv, 0.0), vec4<f32>(0.0));
  }

  // Fine octaves (L0..L2) at full resolution, culled exactly by 20x20 tile mask
  var l0Far = vec4<f32>(0.0);
  var l0Near = vec4<f32>(0.0);
  if (localHasL0 > 0.5) {
    let l0 = gatherL0(pixel, pxInt, fullDims, screenCentered, u);
    l0Far = l0[0];
    l0Near = l0[1];
  }

  var farL1 = vec4<f32>(0.0);
  var farL2 = vec4<f32>(0.0);
  if (maxFar > 0.75) {
    if (localMaxFar >= 4.25) {
      farL1 = gatherFineLevel(pixel, 1, true, fullDims, screenCentered, u);
    }
    if (localMaxFar >= 8.5) {
      farL2 = gatherFineLevel(pixel, 2, true, fullDims, screenCentered, u);
    }
  }

  var nearL1 = vec4<f32>(0.0);
  var nearL2 = vec4<f32>(0.0);
  if (maxNear > 0.75) {
    if (localMaxNear >= 4.25) {
      nearL1 = gatherFineLevel(pixel, 1, false, fullDims, screenCentered, u);
    }
    if (localMaxNear >= 8.5) {
      nearL2 = gatherFineLevel(pixel, 2, false, fullDims, screenCentered, u);
    }
  }

  let farTotal = l0Far + farL1 + farL2 + cFar;
  let nearTotal = l0Near + nearL1 + nearL2 + cNear;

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
    let sharpCov = sharpW * centerCov;
    // Occlude far-field bokeh behind in-focus foreground surfaces while preserving
    // partition-of-unity across tilted far planes crossing CoC = 0.
    if (centerCoc >= 0.0) {
      let farOccluded = farTotal * max(0.0, 1.0 - sharpCov);
      let farSurfCov = sharpCov + farOccluded.a;
      let farSurfScale = mix(1.0, 0.92, smoothstep(0.65, 0.92, farSurfCov));
      col = (centerHdr * sharpCov + farOccluded.rgb) / max(farSurfCov, farSurfScale);
    } else {
      // On a continuous near surface crossing CoC = 0: sharpCov + nearTotal.a ≈ 1.0!
      // Keep far background visible behind semi-transparent edges of near discs.
      col = farRgb * (1.0 - sharpCov) + centerHdr * sharpCov;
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
      let sharpCov = sharpW * centerCov;
      let surfCov = sharpCov + nearTotal.a;
      let surfScale = mix(1.0, 0.88, smoothstep(0.60, 0.88, surfCov));
      let surfAlpha = clamp(surfCov / surfScale, 0.0, 1.0);
      let surfPremul = (centerHdr * sharpCov + nearTotal.rgb) / max(surfCov, surfScale);
      col = farRgb * (1.0 - surfAlpha) + surfPremul;
    } else {
      col = col * (1.0 - nearAlpha) + nearRgb;
    }
  }

  return vec4<f32>(max(col, vec3<f32>(0.0)), 1.0);
}
