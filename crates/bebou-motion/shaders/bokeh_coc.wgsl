struct QuadUniforms {
  currMVP: mat4x4<f32>,
  prevMVP: mat4x4<f32>,
  modelView: mat4x4<f32>,
  q0: vec4<f32>,
  q1: vec4<f32>,
  q2: vec4<f32>,
  q3: vec4<f32>,
};

struct BokehUniforms {
  b0: vec4<f32>,
  b1: vec4<f32>,
  b2: vec4<f32>,
  b3: vec4<f32>,
  b4: vec4<f32>,
  b5: vec4<f32>,
  b6: vec4<f32>,
  b7: vec4<f32>,
  b8: vec4<f32>,
  b9: vec4<f32>,
  b10: vec4<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var quadTex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> u: QuadUniforms;
@group(0) @binding(3) var<uniform> b: BokehUniforms;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) viewDepth: f32,
};

@vertex
fn vs_coc(@builtin(vertex_index) vid: u32) -> VsOut {
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0,  1.0), vec2<f32>( 1.0,  1.0), vec2<f32>( 1.0, -1.0),
    vec2<f32>(-1.0,  1.0), vec2<f32>( 1.0, -1.0), vec2<f32>(-1.0, -1.0)
  );
  let c = corners[vid];
  let localPos = vec4<f32>(c.x * u.q0.x, c.y * u.q0.y, 0.0, 1.0);
  let viewPos = u.modelView * localPos;
  var out: VsOut;
  out.pos = u.currMVP * localPos;
  out.uv = vec2<f32>(c.x * 0.5 + 0.5, 0.5 - c.y * 0.5);
  out.viewDepth = -viewPos.z;
  return out;
}

@fragment
fn fs_coc(inp: VsOut) -> @location(0) vec4<f32> {
  let op = u.q0.z;
  let sampleA = textureSampleLevel(quadTex, samp, inp.uv, 0.0).a;
  let texA = sampleA * op;
  // Discard soft drop-shadow/glow skirts (< 65% texture alpha) so even heavy blurred
  // drop shadows never overwrite background CoC with a sharp halo ring, while keeping DoF
  // on fading solid cards down to node opacity 0.08.
  if (sampleA < 0.65 || texA < 0.08) { discard; }

  let nearP = max(u.q3.x, 1.0);
  let z = max(inp.viewDepth, nearP);
  let zf = max(u.q1.x, nearP);
  let aperture = u.q1.y;
  let resScale = max(b.b0.y, 1.0) / 1080.0;
  let maxR = max(b.b0.z, 4.0);
  let cocScale = max(b.b3.y, 0.1);

  let signedCoC = clamp(((z - zf) / z) * aperture * 64.0 * cocScale * resScale, -maxR, maxR);
  let cov = select(clamp(texA, 0.08, 1.0), 1.0, sampleA >= 0.85 && op >= 0.98);
  return vec4<f32>(signedCoC, z, cov, 1.0);
}
