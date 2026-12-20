struct LightLobe {
  // p0: (cx, cy, invRx, invRy)
  p0: vec4<f32>,
  // p1: (cosA, sinA, falloff, opacity)
  p1: vec4<f32>,
  // p2: (srgbR, srgbG, srgbB, blendMode)  blendMode: 0=screen, 1=add(lighter), 2=normal
  p2: vec4<f32>,
  // p3: (emissiveGain, 0, 0, 0)  1.0 when emissive=0, >1.0 for HDR emitters
  p3: vec4<f32>,
};

struct LightingUniforms {
  // sceneInfo: (sceneW, sceneH, lightCount, timeSec)
  sceneInfo: vec4<f32>,
  // cam0: (camX, camY, invZoom, cosRot)
  cam0: vec4<f32>,
  // cam1: (sinRot, frameIndex, lightLeakStreak, isHdr)
  cam1: vec4<f32>,
  // bg: (bgR, bgG, bgB, 1.0) — linear when isHdr > 0.5, sRGB otherwise
  bg: vec4<f32>,
  // aurora: (noiseAmount, noiseScale, noiseSpeed, auroraStyle: 0=harmonic, 1=curl)
  aurora: vec4<f32>,
  lobes: array<LightLobe, 32>,
};

@group(0) @binding(0) var<uniform> u: LightingUniforms;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_light(@builtin(vertex_index) vid: u32) -> VsOut {
  var out: VsOut;
  let x = f32((vid & 1u) << 2u) - 1.0;
  let y = f32((vid & 2u) << 1u) - 1.0;
  out.pos = vec4<f32>(x, y, 0.0, 1.0);
  out.uv = vec2<f32>((x + 1.0) * 0.5, (1.0 - y) * 0.5);
  return out;
}

fn srgbToLinearL(c: vec3<f32>) -> vec3<f32> {
  let x = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  let lo = x / 12.92;
  let hi = pow((x + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4));
  return select(lo, hi, x > vec3<f32>(0.04045));
}

fn linearToSrgbL(c: vec3<f32>) -> vec3<f32> {
  let x = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  let lo = x * 12.92;
  let hi = 1.055 * pow(x, vec3<f32>(1.0 / 2.4)) - vec3<f32>(0.055);
  return select(lo, hi, x > vec3<f32>(0.0031308));
}

// Continuous C-infinity multi-harmonic aurora field warp (zero grid/lattice artifacts at any resolution)
fn auroraWarpHarmonic(p: vec2<f32>, t: f32, scale: f32) -> vec2<f32> {
  let q = p * scale;
  let wx = sin(q.y * 2.1 + t * 0.85) * 0.55 + cos(q.x * 1.4 - q.y * 1.7 + t * 0.6) * 0.45;
  let wy = cos(q.x * 1.9 - t * 0.72) * 0.55 + sin(q.y * 1.5 + q.x * 1.3 - t * 0.55) * 0.45;
  let wx2 = sin((q.y + wy * 0.4) * 3.7 - t * 1.1) * 0.35;
  let wy2 = cos((q.x + wx * 0.4) * 3.3 + t * 0.95) * 0.35;
  return vec2<f32>(wx + wx2, wy + wy2);
}

fn hash22(p: vec2<f32>) -> vec2<f32> {
  let q = vec2<f32>(
    dot(p, vec2<f32>(127.1, 311.7)),
    dot(p, vec2<f32>(269.5, 183.3))
  );
  return fract(sin(q) * 43758.5453123) * 2.0 - vec2<f32>(1.0);
}

// C2-continuous quintic gradient noise (zero cell/lattice seam artifacts)
fn gradNoise2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let a = dot(hash22(i + vec2<f32>(0.0, 0.0)), f - vec2<f32>(0.0, 0.0));
  let b = dot(hash22(i + vec2<f32>(1.0, 0.0)), f - vec2<f32>(1.0, 0.0));
  let c = dot(hash22(i + vec2<f32>(0.0, 1.0)), f - vec2<f32>(0.0, 1.0));
  let d = dot(hash22(i + vec2<f32>(1.0, 1.0)), f - vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// 3-octave rotated FBM potential for organic billowing light curtains
fn fbm3(pIn: vec2<f32>) -> f32 {
  var p = pIn;
  var sum = 0.0;
  var amp = 0.54;
  let rot = mat2x2<f32>(0.8, 0.6, -0.6, 0.8);
  for (var o: i32 = 0; o < 3; o = o + 1) {
    sum = sum + gradNoise2(p) * amp;
    p = rot * p * 2.03 + vec2<f32>(17.3, -9.7);
    amp = amp * 0.5;
  }
  return sum;
}

// Divergence-free 2-stage Curl-FBM domain warp for fluid, non-elliptical light leaks
fn auroraWarpCurl(p: vec2<f32>, t: f32, scale: f32) -> vec2<f32> {
  let q = p * scale + vec2<f32>(t * 0.24, -t * 0.17);
  let eps = 0.035;
  let n0 = fbm3(q);
  let nx = fbm3(q + vec2<f32>(eps, 0.0));
  let ny = fbm3(q + vec2<f32>(0.0, eps));
  let c1 = vec2<f32>((ny - n0) / eps, -(nx - n0) / eps);

  let q2 = q * 1.42 + c1 * 0.22 + vec2<f32>(-t * 0.18, t * 0.23);
  let m0 = fbm3(q2);
  let mx = fbm3(q2 + vec2<f32>(eps, 0.0));
  let my = fbm3(q2 + vec2<f32>(0.0, eps));
  let c2 = vec2<f32>((my - m0) / eps, -(mx - m0) / eps);
  return clamp(c1 * 0.55 + c2 * 0.32, vec2<f32>(-2.4), vec2<f32>(2.4));
}

@fragment
fn fs_light(inp: VsOut) -> @location(0) vec4<f32> {
  let sceneW = u.sceneInfo.x;
  let sceneH = u.sceneInfo.y;
  let count = u32(clamp(u.sceneInfo.z, 0.0, 32.0));
  let timeSec = u.sceneInfo.w;
  let streakAmt = u.cam1.z;
  let isHdr = u.cam1.w > 0.5;

  // Map screen UV cleanly through inverse virtual camera into world scene coordinates
  let dx = (inp.uv.x * sceneW - sceneW * 0.5) * u.cam0.z;
  let dy = (inp.uv.y * sceneH - sceneH * 0.5) * u.cam0.z;
  let cosR = u.cam0.w;
  let sinR = u.cam1.x;
  var worldPos = vec2<f32>(
    u.cam0.x + dx * cosR + dy * sinR,
    u.cam0.y - dx * sinR + dy * cosR
  );

  let noiseAmt = u.aurora.x;
  if (noiseAmt > 0.001) {
    let normPos = worldPos / max(sceneW, sceneH);
    let isCurl = u.aurora.w > 0.5;
    let warp = select(
      auroraWarpHarmonic(normPos, timeSec * u.aurora.z, u.aurora.y * 3.2),
      auroraWarpCurl(normPos, timeSec * u.aurora.z, u.aurora.y * 2.6),
      isCurl
    );
    worldPos = worldPos + warp * (noiseAmt * min(sceneW, sceneH) * 0.16);
  }

  var col = u.bg.rgb;

  for (var i: u32 = 0u; i < count; i = i + 1u) {
    let lobe = u.lobes[i];
    let d = worldPos - lobe.p0.xy;
    let lx = (d.x * lobe.p1.x + d.y * lobe.p1.y) * lobe.p0.z;
    let ly = (-d.x * lobe.p1.y + d.y * lobe.p1.x) * lobe.p0.w;
    let dist2 = lx * lx + ly * ly;
    let falloff = max(0.5, lobe.p1.z);
    let dPow = pow(max(dist2, 1e-6), falloff * 0.5);
    var w = exp(-2.5 * dPow) * lobe.p1.w;

    if (streakAmt > 0.001) {
      // Directional optical light-leak ribbon stretching along the lobe's primary axis
      let sEnv = exp(-0.78 * lx * lx - 3.4 * pow(abs(ly) + 1e-4, 1.25));
      let prismRib = 0.84 + 0.16 * sin(ly * 7.2 + timeSec * 1.05 + f32(i) * 1.7);
      let streakW = sEnv * prismRib * lobe.p1.w * 0.94;
      w = mix(w, max(w, streakW), streakAmt);
    }

    if (w <= 0.0002) {
      continue;
    }

    let rawSrgb = lobe.p2.rgb;
    let mode = lobe.p2.w;
    let emissiveGain = max(1.0, lobe.p3.x);

    if (isHdr) {
      // Perceptual-calibrated SDR [0..1] lighting skirts (exact parity with legacy sRGB when emissive=0)
      // plus unbounded linear HDR energy above 1.0 whenever emissive > 0 or w > 1.0.
      let wSdr = min(w, 1.0);
      let rawLin = srgbToLinearL(rawSrgb);
      let hdrWeight = max(0.0, w - 1.0) + w * max(0.0, emissiveGain - 1.0);
      let hdrLight = rawLin * hdrWeight;

      let sdrColLin = min(col, vec3<f32>(1.0));
      let hdrColLin = max(col - vec3<f32>(1.0), vec3<f32>(0.0));
      let sdrColSrgb = linearToSrgbL(sdrColLin);

      if (mode > 1.5) {
        // source-over (alpha blend): perceptual SDR mix + linear HDR emissive excess
        let mixedSrgb = mix(sdrColSrgb, rawSrgb, wSdr);
        let hdrNormal = rawLin * (max(0.0, emissiveGain - 1.0) * wSdr + max(0.0, w - 1.0));
        col = srgbToLinearL(mixedSrgb) + hdrColLin * (1.0 - wSdr) + hdrNormal;
      } else if (mode > 0.5) {
        // lighter (additive): exact sRGB skirt parity below 1.0 + unbounded linear HDR overflow above 1.0
        let sumSrgb = sdrColSrgb + rawSrgb * wSdr;
        let clampedSrgb = min(sumSrgb, vec3<f32>(1.0));
        let overflowHdr = max(sumSrgb - vec3<f32>(1.0), vec3<f32>(0.0));
        col = srgbToLinearL(clampedSrgb) + hdrColLin + overflowHdr + hdrLight;
      } else {
        // screen: exact perceptual screen in [0..1] + additive linear HDR excess (zero negative-factor darkening)
        let contribSdr = clamp(rawSrgb * wSdr, vec3<f32>(0.0), vec3<f32>(1.0));
        let screenedSrgb = vec3<f32>(1.0) - (vec3<f32>(1.0) - sdrColSrgb) * (vec3<f32>(1.0) - contribSdr);
        col = srgbToLinearL(screenedSrgb) + hdrColLin + hdrLight;
      }
    } else {
      if (mode > 1.5) {
        col = mix(col, rawSrgb, clamp(w, 0.0, 1.0));
      } else if (mode > 0.5) {
        col = col + rawSrgb * w;
      } else {
        let clampedC = clamp(rawSrgb * w, vec3<f32>(0.0), vec3<f32>(1.0));
        col = vec3<f32>(1.0) - (vec3<f32>(1.0) - col) * (vec3<f32>(1.0) - clampedC);
      }
    }
  }

  if (isHdr) {
    // Linear rgba16float output: preserve full HDR dynamic range for Dual-Kawase bloom + AgX rolloff
    return vec4<f32>(max(col, vec3<f32>(0.0)), 1.0);
  }

  // Legacy 8-bit sRGB path: IGN +/-0.5/255 dither eliminates gradient banding
  let frameIdx = u.cam1.y;
  let ign = fract(52.9829189 * fract(dot(inp.pos.xy + vec2<f32>(frameIdx * 0.37, frameIdx * 0.61), vec2<f32>(0.06711056, 0.00583715))));
  col = clamp(col + vec3<f32>((ign - 0.5) / 255.0), vec3<f32>(0.0), vec3<f32>(1.0));
  return vec4<f32>(col, 1.0);
}
