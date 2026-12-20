struct DitherWaveUniforms {
  currMVP: mat4x4<f32>,
  // p0: (halfW, halfH, cornerRadius, opacity)
  p0: vec4<f32>,
  // p1: (progress, waveWidth, dotSize, chromatic)
  p1: vec4<f32>,
  // p2: (rimShimmer, originX, originY, originMode)
  p2: vec4<f32>,
  // p3: (time, emissiveGain, frameIndex, cardAspect)
  p3: vec4<f32>,
  // 5-stop iridescent palette in Linear RGB
  pal0: vec4<f32>,
  pal1: vec4<f32>,
  pal2: vec4<f32>,
  pal3: vec4<f32>,
  pal4: vec4<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var beforeTex: texture_2d<f32>;
@group(0) @binding(2) var afterTex: texture_2d<f32>;
@group(0) @binding(3) var<uniform> u: DitherWaveUniforms;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) localPx: vec2<f32>,
};

@vertex
fn vs_dither_wave(@builtin(vertex_index) vid: u32) -> VsOut {
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0,  1.0), vec2<f32>( 1.0,  1.0), vec2<f32>( 1.0, -1.0),
    vec2<f32>(-1.0,  1.0), vec2<f32>( 1.0, -1.0), vec2<f32>(-1.0, -1.0)
  );
  let c = corners[vid];
  let localPos = vec4<f32>(c.x * u.p0.x, c.y * u.p0.y, 0.0, 1.0);
  var out: VsOut;
  out.pos = u.currMVP * localPos;
  out.uv = vec2<f32>(c.x * 0.5 + 0.5, 0.5 - c.y * 0.5);
  out.localPx = vec2<f32>(c.x * u.p0.x, -c.y * u.p0.y);
  return out;
}

fn srgbToLinDW(c: vec3<f32>) -> vec3<f32> {
  let x = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  return select(x / 12.92, pow((x + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4)), x > vec3<f32>(0.04045));
}

fn sdRoundedBoxDW(p: vec2<f32>, halfSize: vec2<f32>, radius: f32) -> f32 {
  let r = clamp(radius, 0.0, min(halfSize.x, halfSize.y));
  let q = abs(p) - (halfSize - vec2<f32>(r));
  return length(max(q, vec2<f32>(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

fn hash21DW(p: vec2<f32>) -> f32 {
  let h = dot(p, vec2<f32>(127.1, 311.7));
  return fract(sin(h) * 43758.5453123);
}

fn bayer4DW(cell: vec2<f32>) -> f32 {
  let ix = i32(cell.x) & 3;
  let iy = i32(cell.y) & 3;
  let idx = iy * 4 + ix;
  var m = array<f32, 16>(
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  return (m[idx] + 0.5) / 16.0;
}

fn samplePaletteDW(tIn: f32) -> vec3<f32> {
  let t = fract(tIn) * 5.0;
  let seg = i32(floor(t));
  let f = smoothstep(0.0, 1.0, fract(t));
  if (seg == 0) { return mix(u.pal0.rgb, u.pal1.rgb, f); }
  if (seg == 1) { return mix(u.pal1.rgb, u.pal2.rgb, f); }
  if (seg == 2) { return mix(u.pal2.rgb, u.pal3.rgb, f); }
  if (seg == 3) { return mix(u.pal3.rgb, u.pal4.rgb, f); }
  return mix(u.pal4.rgb, u.pal0.rgb, f);
}

@fragment
fn fs_dither_wave(inp: VsOut) -> @location(0) vec4<f32> {
  // Evaluate screen-space derivative in uniform control flow for razor-sharp 1px corner AA
  let aaWidth = max(0.75, length(fwidth(inp.localPx)) * 0.72);

  let halfW = max(2.0, u.p0.x);
  let halfH = max(2.0, u.p0.y);
  let cornerR = u.p0.z;
  let nodeOpacity = u.p0.w;

  let rawProg = max(0.0, u.p1.x);
  let waveW = clamp(u.p1.y, 0.08, 1.2);
  let dotSize = max(1.5, u.p1.z);
  let chromatic = max(0.0, u.p1.w);

  let rimShimmer = max(0.0, u.p2.x);
  let ox = u.p2.y;
  let oy = u.p2.z;
  let originMode = u.p2.w;

  let timeSec = u.p3.x;
  let emissiveGain = u.p3.y;

  let sd = sdRoundedBoxDW(inp.localPx, vec2<f32>(halfW, halfH), cornerR);
  let clipAlpha = 1.0 - smoothstep(-aaWidth * 0.5, aaWidth * 0.5, sd);
  if (clipAlpha <= 1e-4 || nodeOpacity <= 1e-4) {
    discard;
  }

  // Modulo-2 ping-pong phase: [0, 1) before->after, [1, 2) after->before; integers = 100% sharp rest
  let phase2 = rawProg - floor(rawProg * 0.5) * 2.0;

  if (phase2 <= 0.001 || phase2 >= 1.999) {
    let s = textureSampleLevel(beforeTex, samp, inp.uv, 0.0);
    let a = s.a * clipAlpha * nodeOpacity;
    if (a <= 1e-4) { discard; }
    let lin = srgbToLinDW(s.rgb);
    return vec4<f32>(lin * a * emissiveGain, a);
  }

  if (abs(phase2 - 1.0) <= 0.001) {
    let s = textureSampleLevel(afterTex, samp, inp.uv, 0.0);
    let a = s.a * clipAlpha * nodeOpacity;
    if (a <= 1e-4) { discard; }
    let lin = srgbToLinDW(s.rgb);
    return vec4<f32>(lin * a * emissiveGain, a);
  }

  let isOdd = phase2 > 1.0;
  let prog = select(phase2, phase2 - 1.0, isOdd);

  // Compute normalized wave travel coordinate d in [0, 1] and wave propagation normal
  var d = 0.0;
  var waveDir = vec2<f32>(0.0, -1.0);
  if (originMode < 0.5) {
    // Bottom origin: convex upward arch rising fluidly from bottom CTA pill
    let arch = (inp.uv.x - ox) * (inp.uv.x - ox);
    d = ((1.0 - inp.uv.y) + arch * 0.55) / (1.0 + 0.25 * 0.55);
    let rawDir = vec2<f32>((inp.uv.x - ox) * 1.1, -1.0);
    waveDir = rawDir / max(length(rawDir), 1e-5);
  } else if (originMode < 1.5) {
    // Top origin: arched downward sweep
    let arch = (inp.uv.x - ox) * (inp.uv.x - ox);
    d = (inp.uv.y + arch * 0.55) / (1.0 + 0.25 * 0.55);
    let rawDir = vec2<f32>((inp.uv.x - ox) * 1.1, 1.0);
    waveDir = rawDir / max(length(rawDir), 1e-5);
  } else if (originMode < 2.5) {
    // Left origin: arched rightward sweep
    let arch = (inp.uv.y - oy) * (inp.uv.y - oy);
    d = (inp.uv.x + arch * 0.55) / (1.0 + 0.25 * 0.55);
    let rawDir = vec2<f32>(1.0, (inp.uv.y - oy) * 1.1);
    waveDir = rawDir / max(length(rawDir), 1e-5);
  } else if (originMode < 3.5) {
    // Right origin: arched leftward sweep
    let arch = (inp.uv.y - oy) * (inp.uv.y - oy);
    d = ((1.0 - inp.uv.x) + arch * 0.55) / (1.0 + 0.25 * 0.55);
    let rawDir = vec2<f32>(-1.0, (inp.uv.y - oy) * 1.1);
    waveDir = rawDir / max(length(rawDir), 1e-5);
  } else {
    // Center or custom radial origin normalized by furthest card corner
    let originPt = vec2<f32>(ox, oy);
    let r00 = length(vec2<f32>(0.0, 0.0) - originPt);
    let r10 = length(vec2<f32>(1.0, 0.0) - originPt);
    let r01 = length(vec2<f32>(0.0, 1.0) - originPt);
    let r11 = length(vec2<f32>(1.0, 1.0) - originPt);
    let maxR = max(max(r00, r10), max(r01, r11));
    let delta = inp.uv - originPt;
    let dist = length(delta);
    d = dist / max(maxR, 1e-4);
    waveDir = select(vec2<f32>(0.0, -1.0), delta / max(dist, 1e-5), dist > 1e-4);
  }

  // Main wave completes its sweep by prog ~ 0.84, leaving 0.84..1.0 for the trailing rim sparkle exit
  let mainProg = clamp(prog / 0.84, 0.0, 1.0);
  let front = mix(-waveW * 0.65, 1.0 + waveW * 0.55, mainProg);
  let signedDist = d - front;

  // Smooth cross-morph factor: 0 ahead of wave (cur), 1 behind wave (nxt)
  let morphT = 1.0 - smoothstep(-waveW * 0.42, waveW * 0.28, signedDist);

  // Main sweeping wave band envelope
  let normD = signedDist / max(waveW * 0.52, 0.04);
  let mainBand = exp(-normD * normD * 2.35);
  let mainEnv = smoothstep(0.0, 0.07, prog) * (1.0 - smoothstep(0.84, 0.99, prog));
  let waveEnergy = mainBand * mainEnv;

  // Border-hugging chromatic rim sparkle exit using exact inner SDF distance (14-32px perimeter & corners)
  let innerEdgeDist = max(0.0, -sd);
  let rimBandPx = 1.0 - smoothstep(10.0, 32.0, innerEdgeDist);
  let cornerBias =
    smoothstep(0.55, 0.95, abs(inp.localPx.x) / halfW) *
    smoothstep(0.55, 0.95, abs(inp.localPx.y) / halfH);
  let rimZone = clamp(rimBandPx * (0.80 + cornerBias * 0.45), 0.0, 1.25) * rimShimmer;
  let rimBehind = 1.0 - smoothstep(-waveW * 0.35, waveW * 0.18, signedDist - 0.06);
  let rimWake = exp(-pow(max(0.0, -signedDist - 0.04) / max(waveW * 1.25, 0.20), 2.0) * 1.35);
  let rimEnv = smoothstep(0.05, 0.18, prog) * (1.0 - smoothstep(0.74, 0.995, prog));
  let rimEnergy = rimZone * rimEnv * rimBehind * (0.42 + 0.58 * rimWake);

  let totalField = clamp(waveEnergy + rimEnergy * 0.94, 0.0, 1.35);

  // Spatial ripple UV warp + chromatic RGB fringe separation (pixel-consistent across card aspect ratios)
  let invSize = vec2<f32>(1.0 / max(halfW * 2.0, 1.0), 1.0 / max(halfH * 2.0, 1.0));
  let ripplePx = sin(signedDist * 26.0 - timeSec * 6.5) * waveEnergy * 5.2 * (0.4 + 0.6 * chromatic);
  let warpUv = clamp(inp.uv + waveDir * ripplePx * invSize, vec2<f32>(0.0), vec2<f32>(1.0));
  let caPx = (waveEnergy * 9.5 + rimEnergy * 3.2) * chromatic;
  let caShift = waveDir * caPx * invSize;
  let uvR = clamp(warpUv - caShift, vec2<f32>(0.0), vec2<f32>(1.0));
  let uvG = warpUv;
  let uvB = clamp(warpUv + caShift, vec2<f32>(0.0), vec2<f32>(1.0));

  // Sample unwarped center so CSS rounded-corner transparent padding never notches inward during UV warp
  let bC = textureSampleLevel(beforeTex, samp, inp.uv, 0.0);
  let aC = textureSampleLevel(afterTex, samp, inp.uv, 0.0);
  let bR = textureSampleLevel(beforeTex, samp, uvR, 0.0);
  let bG = textureSampleLevel(beforeTex, samp, uvG, 0.0);
  let bB = textureSampleLevel(beforeTex, samp, uvB, 0.0);
  let aR = textureSampleLevel(afterTex, samp, uvR, 0.0);
  let aG = textureSampleLevel(afterTex, samp, uvG, 0.0);
  let aB = textureSampleLevel(afterTex, samp, uvB, 0.0);

  let bRgb = vec3<f32>(
    mix(bC.r, bR.r, step(0.95, bR.a)),
    mix(bC.g, bG.g, step(0.95, bG.a)),
    mix(bC.b, bB.b, step(0.95, bB.a)),
  );
  let aRgb = vec3<f32>(
    mix(aC.r, aR.r, step(0.95, aR.a)),
    mix(aC.g, aG.g, step(0.95, aG.a)),
    mix(aC.b, aB.b, step(0.95, aB.a)),
  );

  let beforeLin = srgbToLinDW(bRgb);
  let afterLin = srgbToLinDW(aRgb);

  let curLin = select(beforeLin, afterLin, isOdd);
  let nxtLin = select(afterLin, beforeLin, isOdd);
  let curAlpha = select(bC.a, aC.a, isOdd);
  let nxtAlpha = select(aC.a, bC.a, isOdd);

  var baseLin = mix(curLin, nxtLin, morphT);
  let baseAlpha = mix(curAlpha, nxtAlpha, morphT);

  // Circular 4x4 Bayer ordered dot-matrix halftone grid in card-local pixels
  let cardPx = inp.localPx + vec2<f32>(halfW, halfH);
  let cellCoord = floor(cardPx / dotSize);
  let cellUv = fract(cardPx / dotSize) - vec2<f32>(0.5);
  let bayerVal = bayer4DW(cellCoord);
  let cellHash = hash21DW(cellCoord);
  let shimmer = 0.5 + 0.5 * sin(cellHash * 6.2831853 + timeSec * 5.2 + d * 8.5);

  let cardLuma = dot(baseLin, vec3<f32>(0.2126, 0.7152, 0.0722));
  let lumaMod = 0.76 + 0.34 * (1.0 - abs(cardLuma - 0.52));
  let threshold = mix(bayerVal, cellHash, 0.22);
  let dotDrive = clamp(totalField * lumaMod + (shimmer - 0.5) * 0.18 * totalField, 0.0, 1.38);
  let dotRadius = clamp((dotDrive - threshold * 0.54) * 0.80, 0.0, 0.48);

  let distCell = length(cellUv);
  let dotAa = max(0.06, 1.15 / dotSize);
  let dotMask =
    (1.0 - smoothstep(dotRadius - dotAa, dotRadius + dotAa, distCell)) *
    smoothstep(0.04, 0.14, dotRadius);

  // Iridescent 5-stop Linear HDR dot spectrum sweeping across wave front & card space
  let hueT = inp.uv.x * 0.68 + (1.0 - inp.uv.y) * 0.42 + signedDist * 1.15 + cellHash * 0.07 + timeSec * 0.16;
  let iridLin = samplePaletteDW(hueT);
  let hdrBoost = 1.24 + 0.58 * waveEnergy + 0.42 * rimEnergy;
  let dotColor = iridLin * hdrBoost;

  // Subtle contrast bed so iridescent halftone dots stay vivid on both bright white & dark cards
  let contrastBed = 1.0 - dotMask * clamp(totalField * 0.24, 0.0, 0.28);
  let dotBlend = clamp(dotMask * clamp(totalField * 1.18, 0.0, 1.0), 0.0, 0.96);
  baseLin = mix(baseLin * contrastBed, dotColor, dotBlend);

  // Delicate chromatic inner hairline glint along the card bezel while rim shimmer is active
  let bezelHairline = (1.0 - smoothstep(0.0, 3.0, innerEdgeDist)) * rimEnergy;
  baseLin = baseLin + iridLin * bezelHairline * 0.55;

  let finalAlpha = clamp(baseAlpha * clipAlpha * nodeOpacity, 0.0, 1.0);
  if (finalAlpha <= 1e-4) {
    discard;
  }
  return vec4<f32>(baseLin * finalAlpha * emissiveGain, finalAlpha);
}
