struct QuadUniforms {
  currMVP: mat4x4<f32>,
  prevMVP: mat4x4<f32>,
  modelView: mat4x4<f32>,
  // q0: (halfW, halfH, opacity, emissiveGain)
  q0: vec4<f32>,
  // q1: (focusDistance, aperture, frameIndex, maxMip)
  q1: vec4<f32>,
  // q2: (outW, outH, texW, texH)
  q2: vec4<f32>,
  // q3: (nearPlane, velocityScale, oledIntensity, oledPitch)
  q3: vec4<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var quadTex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> u: QuadUniforms;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) viewDepth: f32,
  @location(2) velUv: vec2<f32>,
};

@vertex
fn vs_quad(@builtin(vertex_index) vid: u32) -> VsOut {
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0,  1.0), vec2<f32>( 1.0,  1.0), vec2<f32>( 1.0, -1.0),
    vec2<f32>(-1.0,  1.0), vec2<f32>( 1.0, -1.0), vec2<f32>(-1.0, -1.0)
  );
  let c = corners[vid];
  let localPos = vec4<f32>(c.x * u.q0.x, c.y * u.q0.y, 0.0, 1.0);
  let currClip = u.currMVP * localPos;
  let prevClip = u.prevMVP * localPos;
  let viewPos = u.modelView * localPos;
  let vDepth = -viewPos.z;

  // Screen-space velocity with smooth near-plane guard to avoid NaN/streaks on fly-throughs
  let currNdc = currClip.xy / max(currClip.w, 1e-3);
  let prevNdc = prevClip.xy / max(prevClip.w, 1e-3);
  let nearFade = smoothstep(u.q3.x, u.q3.x * 4.0, vDepth);
  let rawPx = (currNdc - prevNdc) * 0.5 * u.q2.xy * u.q3.y * nearFade;
  let pxLen = length(rawPx);
  let clampedPx = select(rawPx, rawPx * (96.0 / max(pxLen, 1e-4)), pxLen > 96.0);
  // NDC is +Y up while texture UV is +V down, so negate Y for screen-space velocity
  let velUv = vec2<f32>(clampedPx.x, -clampedPx.y) / max(u.q2.zw, vec2<f32>(1.0));

  var out: VsOut;
  out.pos = currClip;
  out.uv = vec2<f32>(c.x * 0.5 + 0.5, 0.5 - c.y * 0.5);
  out.viewDepth = vDepth;
  out.velUv = velUv;
  return out;
}

fn ignQ(px: vec2<f32>, frame: f32) -> f32 {
  let p = px + vec2<f32>(frame * 5.588238, frame * 2.138923);
  return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
}

@fragment
fn fs_quad(inp: VsOut) -> @location(0) vec4<f32> {
  // Derivatives evaluated in uniform control flow for perspective-locked OLED Nyquist fade
  let duvDx = dpdx(inp.uv);
  let duvDy = dpdy(inp.uv);
  let op = u.q0.z;
  let emGain = u.q0.w;
  let focusDist = u.q1.x;
  let aperture = u.q1.y;
  let frame = u.q1.z;
  let maxMip = u.q1.w;
  let texSize = max(u.q2.zw, vec2<f32>(1.0));
  let oledIntensity = clamp(u.q3.z, 0.0, 1.0);
  let oledPitch = u.q3.w;

  let nearP = max(u.q3.x, 1.0);
  let z = max(inp.viewDepth, nearP);
  let zf = max(focusDist, nearP);
  let cocPx = clamp(abs((z - zf) / z) * aperture * 64.0, 0.0, 64.0);
  let velPx = length(inp.velUv * texSize);
  var sampleCol = vec4<f32>(0.0);

  // Physical cinema bokeh runs full-screen post-stage on Linear HDR (zero quad-edge clipping);
  // fs_quad stays razor-sharp and preserves clean velocity motion blur without disabling bokeh.
  if (velPx < 0.75) {
    sampleCol = textureSampleLevel(quadTex, samp, inp.uv, 0.0);
  } else {
    let n = ignQ(inp.pos.xy, frame);
    let halfTaps = select(4, 8, velPx > 8.0);
    let invN = 1.0 / f32(halfTaps);
    var acc = vec4<f32>(0.0);
    var wSum = 0.0;
    for (var i: i32 = -halfTaps; i <= halfTaps; i = i + 1) {
      let f = (f32(i) + (n - 0.5)) * invN;
      let w = 1.0 - abs(f) * 0.45;
      let suv = inp.uv - inp.velUv * f * 0.5;
      if (suv.x >= 0.0 && suv.x <= 1.0 && suv.y >= 0.0 && suv.y <= 1.0) {
        acc = acc + textureSampleLevel(quadTex, samp, suv, 0.0) * w;
      }
      wSum = wSum + w;
    }
    sampleCol = acc / max(wSum, 1e-4);
  }

  let a = sampleCol.a * op;
  if (a <= 1e-4) { discard; }
  var rgbOut = sampleCol.rgb * op * emGain;
  if (oledIntensity > 0.001 && oledPitch > 0.1) {
    let surfDim = vec2<f32>(u.q0.x * 2.0, u.q0.y * 2.0);
    let surfCoord = (inp.uv * surfDim) / oledPitch;
    let rateX = length(vec2<f32>(duvDx.x, duvDy.x)) * surfDim.x / oledPitch;
    let rateY = length(vec2<f32>(duvDx.y, duvDy.y)) * surfDim.y / oledPitch;
    let nyquistFade = 1.0 - smoothstep(0.16, 0.44, max(rateX, rateY));
    let dofFade = exp(-cocPx * 0.14);
    let eff = clamp(oledIntensity * dofFade * nyquistFade, 0.0, 1.0);
    let cell = fract(surfCoord);
    let rowMask = smoothstep(0.05, 0.16, cell.y) * (1.0 - smoothstep(0.84, 0.95, cell.y));
    let subR = smoothstep(0.04, 0.12, cell.x) * (1.0 - smoothstep(0.24, 0.32, cell.x));
    let subG = smoothstep(0.36, 0.44, cell.x) * (1.0 - smoothstep(0.56, 0.64, cell.x));
    let subB = smoothstep(0.68, 0.76, cell.x) * (1.0 - smoothstep(0.88, 0.96, cell.x));
    let triad = vec3<f32>(subR, subG, subB) * rowMask;
    let oledMask = mix(vec3<f32>(1.0), triad * 2.85 + vec3<f32>(0.03), eff);
    rgbOut = rgbOut * oledMask;
  }
  return vec4<f32>(rgbOut, a);
}

fn linToSrgbQ(c: vec3<f32>) -> vec3<f32> {
  let x = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  return select(x * 12.92, 1.055 * pow(x, vec3<f32>(1.0 / 2.4)) - vec3<f32>(0.055), x > vec3<f32>(0.0031308));
}

@fragment
fn fs_quad_srgb(inp: VsOut) -> @location(0) vec4<f32> {
  let op = u.q0.z;
  let sampleCol = textureSampleLevel(quadTex, samp, inp.uv, 0.0);
  let a = sampleCol.a * op;
  if (a <= 1e-4) { discard; }
  let straightLin = sampleCol.rgb / max(sampleCol.a, 1e-4);
  let srgb = linToSrgbQ(straightLin);
  return vec4<f32>(srgb * a, a);
}
