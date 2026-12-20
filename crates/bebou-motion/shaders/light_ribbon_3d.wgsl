struct LightRibbonUniforms {
  currMVP: mat4x4<f32>,
  // r0: (halfW, halfH, opacity, emissiveGain)
  r0: vec4<f32>,
  // r1: (modeIndex, phase, intensity, twist)
  r1: vec4<f32>,
  // r2: (spread, time, speed, frameIndex)
  r2: vec4<f32>,
  // primaryLin: (r, g, b, aspect)
  primaryLin: vec4<f32>,
  // secondaryLin: (r, g, b, 0)
  secondaryLin: vec4<f32>,
  // accentLin: (r, g, b, 0)
  accentLin: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u: LightRibbonUniforms;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_light_ribbon(@builtin(vertex_index) vid: u32) -> VsOut {
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0,  1.0), vec2<f32>( 1.0,  1.0), vec2<f32>( 1.0, -1.0),
    vec2<f32>(-1.0,  1.0), vec2<f32>( 1.0, -1.0), vec2<f32>(-1.0, -1.0)
  );
  let c = corners[vid];
  let localPos = vec4<f32>(c.x * u.r0.x, c.y * u.r0.y, 0.0, 1.0);
  var out: VsOut;
  out.pos = u.currMVP * localPos;
  out.uv = vec2<f32>(c.x * 0.5 + 0.5, 0.5 - c.y * 0.5);
  return out;
}

fn ignRibbon(px: vec2<f32>, frame: f32) -> f32 {
  let p = px + vec2<f32>(frame * 5.588238, frame * 2.138923);
  return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
}

fn evalSilkSheet(
  p: vec2<f32>,
  phase: f32,
  twist: f32,
  spread: f32,
  freq: f32,
  amp: f32,
  yShift: f32,
  widthBase: f32,
  phaseOffset: f32,
  primary: vec3<f32>,
  secondary: vec3<f32>,
  accent: vec3<f32>
) -> vec4<f32> {
  let spine =
    yShift +
    amp * sin(p.x * freq + phase + phaseOffset) +
    amp * 0.42 * cos(p.x * (freq * 1.65) - phase * 0.72 + phaseOffset * 1.7);

  let dy = p.y - spine;
  let foldCycle = cos(p.x * (1.25 * twist + 0.45) + phase * 0.65 + phaseOffset);
  let foldPinch = 0.46 + 0.54 * abs(foldCycle);
  let w = max(0.035, widthBase * foldPinch * spread);
  let haloW = w * 2.95;

  // Soft volumetric midnight halo
  let halo = exp(-(dy * dy) / (haloW * haloW));
  // Silky folded cobalt ribbon body with analytical cylindrical normal shading
  let normY = clamp(dy / w, -1.0, 1.0);
  let bodyEnv = exp(-(dy * dy) / (w * w));
  let cylShade = 0.44 + 0.56 * sqrt(max(0.0, 1.0 - normY * normY));
  let silkBody = bodyEnv * cylShade * (0.72 + 0.28 * (0.5 + 0.5 * foldCycle));

  // Crisp specular icy-blue/white Fresnel crest shifted gently along the curved ribbon ridge
  let crestShift = w * 0.24 * sin(p.x * 1.15 * twist + phase * 0.55 + phaseOffset);
  let crestW = max(0.008, w * 0.16);
  let crestDist = abs(dy - crestShift) / crestW;
  let fresnelCrest = exp(-crestDist * crestDist * 1.35) * (0.55 + 0.45 * smoothstep(-0.3, 0.9, foldCycle));

  // Taper slightly toward far left/right ends so ribbons feel suspended in dark space
  let xTaper = 1.0 - smoothstep(0.68, 1.32, abs(p.x));

  let hotCrestCol = mix(accent, vec3<f32>(0.96, 0.98, 1.0), 0.42);
  let col =
    (secondary * halo * 0.95 + primary * silkBody * 1.08 + hotCrestCol * fresnelCrest * 1.22) * xTaper;
  let alpha = clamp((halo * 0.45 + silkBody * 0.65 + fresnelCrest * 0.50) * xTaper, 0.0, 1.0);
  return vec4<f32>(col, alpha);
}

@fragment
fn fs_light_ribbon(inp: VsOut) -> @location(0) vec4<f32> {
  let nodeOpacity = u.r0.z;
  let emissiveGain = u.r0.w;
  if (nodeOpacity <= 1e-4) {
    discard;
  }

  let modeIdx = u.r1.x;
  let phase = u.r1.y + u.r2.y * u.r2.z;
  let intensity = max(0.0, u.r1.z);
  let twist = clamp(u.r1.w, 0.1, 4.0);
  let spread = clamp(u.r2.x, 0.2, 3.0);
  let frameIndex = u.r2.w;

  let primary = u.primaryLin.rgb;
  let secondary = u.secondaryLin.rgb;
  let accent = u.accentLin.rgb;
  let aspect = max(0.25, u.primaryLin.w);

  // Seamless soft edge vignette so quad boundaries never show a hard edge in 3D
  let edgeFade =
    smoothstep(0.0, 0.14, inp.uv.x) *
    (1.0 - smoothstep(0.86, 1.0, inp.uv.x)) *
    smoothstep(0.0, 0.14, inp.uv.y) *
    (1.0 - smoothstep(0.86, 1.0, inp.uv.y));

  let centered = inp.uv - vec2<f32>(0.5, 0.5);
  let st = vec2<f32>(centered.x * aspect, centered.y);

  var col = vec3<f32>(0.0);
  var rawAlpha = 0.0;

  if (modeIdx < 0.5) {
    // Mode 0: 'silk' — sweeping diagonal folded 3D-feeling silky light ribbons
    let ang = -0.34 + 0.06 * sin(phase * 0.35);
    let ca = cos(ang);
    let sa = sin(ang);
    let rot = vec2<f32>(st.x * ca - st.y * sa, st.x * sa + st.y * ca);

    let s0 = evalSilkSheet(
      rot, phase * 0.92, twist, spread,
      2.15 * (0.65 + 0.35 * twist), 0.17, -0.04, 0.135, 0.0,
      primary, secondary, accent
    );
    let s1 = evalSilkSheet(
      rot + vec2<f32>(0.05, 0.02), phase * 1.15, twist * 1.12, spread * 0.88,
      2.75 * (0.65 + 0.35 * twist), 0.13, 0.07, 0.095, 1.95,
      mix(primary, accent, 0.25), secondary, accent
    );
    let s2 = evalSilkSheet(
      rot + vec2<f32>(-0.08, -0.03), phase * 0.68, twist * 0.85, spread * 1.24,
      1.65 * (0.65 + 0.35 * twist), 0.20, -0.10, 0.185, 3.85,
      mix(secondary, primary, 0.58), secondary, mix(primary, accent, 0.55)
    );

    col = s0.rgb * 0.92 + s1.rgb * 0.72 + s2.rgb * 0.56;
    rawAlpha = clamp(s0.a * 0.75 + s1.a * 0.55 + s2.a * 0.45, 0.0, 1.0);
  } else if (modeIdx < 1.5) {
    // Mode 1: 'flare' — centered soft cobalt studio bloom + subtle radial light rays
    let scaled = vec2<f32>(st.x / (spread * 1.12), st.y / (spread * 0.88));
    let r = length(scaled);
    let angle = atan2(scaled.y, scaled.x);

    let deepHalo = exp(-r * r * 4.2);
    let midBloom = exp(-r * r * 12.0);
    let hotCore = exp(-r * r * 36.0);

    // Subtle analytical radial light rays drifting smoothly without center aliasing
    let rayMask = smoothstep(0.03, 0.24, r) * exp(-r * 3.1);
    let rays =
      0.5 +
      0.24 * cos(angle * 6.0 + phase * 0.45 * twist) +
      0.16 * cos(angle * 10.0 - phase * 0.32 * twist + 1.2) +
      0.10 * cos(angle * 14.0 + phase * 0.58);
    let rayGlow = max(0.0, rays) * rayMask * 0.38;

    // Delicate studio horizontal anamorphic streak
    let streak =
      exp(-abs(st.y) * (18.0 / spread)) *
      exp(-abs(st.x) * (2.6 / spread)) *
      (0.50 + 0.50 * exp(-r * r * 5.0));

    let hotCol = mix(accent, vec3<f32>(0.96, 0.98, 1.0), 0.44);
    col =
      secondary * (deepHalo * 1.10 + rayGlow * 0.60) +
      primary * (midBloom * 0.92 + rayGlow * 0.85 + streak * 0.44) +
      hotCol * (hotCore * 0.96 + streak * 0.38);
    rawAlpha = clamp(deepHalo * 0.62 + midBloom * 0.58 + hotCore * 0.62 + streak * 0.30, 0.0, 1.0);
  } else {
    // Mode 2: 'aurora' — broad sweeping multi-lobe volumetric ribbon wash for background depth
    let sx = st.x / spread;
    let sy = st.y / spread;

    let w1 = sin(sx * (1.55 * twist) + phase * 0.72) * 0.20 + cos(sx * 0.85 - phase * 0.42) * 0.09;
    let w2 = cos(sx * (1.20 * twist) - phase * 0.58 + 1.4) * 0.22 - 0.08;
    let w3 = sin(sx * (2.10 * twist) + phase * 0.94 + 2.8) * 0.13 + 0.12;

    let lobe1 = exp(-pow((sy - w1) / 0.26, 2.0)) * exp(-sx * sx * 0.85);
    let lobe2 = exp(-pow((sy - w2) / 0.34, 2.0)) * exp(-pow(sx + 0.20, 2.0) * 0.78);
    let lobe3 = exp(-pow((sy - w3) / 0.16, 2.0)) * exp(-pow(sx - 0.16, 2.0) * 1.15);

    // Gentle volumetric shimmer modulation
    let shimmer = 0.84 + 0.16 * sin(sx * 3.1 + sy * 2.4 - phase * 0.85);
    col =
      (secondary * (lobe1 * 0.78 + lobe2 * 1.05) +
        primary * (lobe1 * 0.76 + lobe2 * 0.40 + lobe3 * 0.52) +
        accent * (lobe3 * 0.56 + lobe1 * lobe3 * 0.38)) *
      shimmer;
    rawAlpha = clamp((lobe1 * 0.50 + lobe2 * 0.48 + lobe3 * 0.44), 0.0, 1.0);
  }

  col = col * intensity * edgeFade;
  let luma = max(col.r, max(col.g, col.b));

  // Interleaved Gradient Noise (IGN) de-banding dither (±0.5/255) for zero 8-bit banding in H.264
  let dither = (ignRibbon(inp.pos.xy, frameIndex) - 0.5) / 255.0;
  let ditherMask = smoothstep(0.0, 0.015, luma);
  let cleanCol = max(col + vec3<f32>(dither * ditherMask), vec3<f32>(0.0));

  let effAlpha = clamp(max(rawAlpha * min(intensity, 1.35), 1.0 - exp(-luma * 2.3)) * edgeFade * nodeOpacity, 0.0, 1.0);
  if (effAlpha <= 1e-4 && luma <= 1e-5) {
    discard;
  }

  return vec4<f32>(cleanCol * nodeOpacity * emissiveGain, effAlpha);
}
