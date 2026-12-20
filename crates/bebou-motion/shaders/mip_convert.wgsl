struct VsOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32> };
@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var srcTex: texture_2d<f32>;

@vertex
fn vs_full(@builtin(vertex_index) vid: u32) -> VsOut {
  var pts = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  let p = pts[vid];
  var out: VsOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

fn srgbToLin(c: vec3<f32>) -> vec3<f32> {
  let x = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  return select(x / 12.92, pow((x + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4)), x > vec3<f32>(0.04045));
}

@fragment
fn fs_convert(inp: VsOut) -> @location(0) vec4<f32> {
  let s = textureSampleLevel(srcTex, samp, inp.uv, 0.0);
  if (s.a <= 1e-4) { return vec4<f32>(0.0); }
  // copyExternalImageToTexture defaults to straight alpha (premultipliedAlpha: false)
  let lin = srgbToLin(clamp(s.rgb, vec3<f32>(0.0), vec3<f32>(1.0)));
  return vec4<f32>(lin * s.a, s.a);
}

@fragment
fn fs_down(inp: VsOut) -> @location(0) vec4<f32> {
  let dims = vec2<f32>(textureDimensions(srcTex, 0));
  let t = vec2<f32>(0.5) / max(dims, vec2<f32>(1.0));
  let c0 = textureSampleLevel(srcTex, samp, clamp(inp.uv + vec2<f32>(-t.x, -t.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
  let c1 = textureSampleLevel(srcTex, samp, clamp(inp.uv + vec2<f32>( t.x, -t.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
  let c2 = textureSampleLevel(srcTex, samp, clamp(inp.uv + vec2<f32>(-t.x,  t.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
  let c3 = textureSampleLevel(srcTex, samp, clamp(inp.uv + vec2<f32>( t.x,  t.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
  return (c0 + c1 + c2 + c3) * 0.25;
}
