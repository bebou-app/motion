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

  let cellSize = 1i << u32(level);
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
