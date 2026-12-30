struct ToneUniforms {
  // t0: (toneMapMode: 0=none, 1=agx, 2=aces; frameIndex; 0; 0)
  t0: vec4<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var hdrTex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> u: ToneUniforms;

struct VsOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32> };

@vertex
fn vs_tone(@builtin(vertex_index) vid: u32) -> VsOut {
  var pts = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  let p = pts[vid];
  var out: VsOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

fn linToSrgb(c: vec3<f32>) -> vec3<f32> {
  let x = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  return select(x * 12.92, 1.055 * pow(x, vec3<f32>(1.0 / 2.4)) - vec3<f32>(0.055), x > vec3<f32>(0.0031308));
}

fn ignT(px: vec2<f32>, frame: f32) -> f32 {
  let p = px + vec2<f32>(frame * 5.588238, frame * 2.138923);
  return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
}

fn toneMapHighlight(colIn: vec3<f32>, mode: f32) -> vec3<f32> {
  // Guard against f16 +Inf / NaN so `col / maxC` never yields Inf/Inf = NaN black holes.
  let safeIn = select(vec3<f32>(0.0), colIn, colIn == colIn);
  let col = clamp(safeIn, vec3<f32>(0.0), vec3<f32>(60000.0));
  let maxC = max(col.r, max(col.g, col.b));
  if (mode < 0.5 || maxC <= 1.0) { return clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)); }
  let excess = maxC - 1.0;
  let normCol = col / maxC;
  if (mode < 1.5) {
    let agx = mat3x3<f32>(
      vec3<f32>(0.84247906, 0.04232824, 0.04237565),
      vec3<f32>(0.07843360, 0.87846864, 0.07843360),
      vec3<f32>(0.07922375, 0.07916613, 0.87914297)
    );
    let rot = agx * col;
    let rMax = max(rot.r, max(rot.g, rot.b));
    let hue = mix(normCol, rot / max(rMax, 1e-5), 1.0 - exp(-excess * 0.72));
    return clamp(mix(hue, vec3<f32>(1.0), 1.0 - exp(-excess * 0.44)), vec3<f32>(0.0), vec3<f32>(1.0));
  }
  let aces = mat3x3<f32>(
    vec3<f32>(0.790, 0.070, 0.045),
    vec3<f32>(0.155, 0.845, 0.115),
    vec3<f32>(0.055, 0.085, 0.840)
  );
  let rot = aces * col;
  let rMax = max(rot.r, max(rot.g, rot.b));
  let hue = mix(normCol, rot / max(rMax, 1e-5), 1.0 - exp(-excess * 0.88));
  return clamp(mix(hue, vec3<f32>(1.0), 1.0 - 1.0 / (1.0 + excess * 0.62)), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn fs_tone(inp: VsOut) -> @location(0) vec4<f32> {
  let raw = textureSampleLevel(hdrTex, samp, inp.uv, 0.0).rgb;
  let mapped = toneMapHighlight(raw, u.t0.x);
  let srgb = linToSrgb(mapped);
  let dither = (ignT(inp.pos.xy, u.t0.y) - 0.5) / 255.0;
  return vec4<f32>(clamp(srgb + vec3<f32>(dither), vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);
}
