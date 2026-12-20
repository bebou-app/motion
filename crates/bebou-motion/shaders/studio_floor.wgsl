struct FloorUniforms {
  vp: mat4x4<f32>,
  // f0: (floorY, gridSpacing, fadeRadius, shadowOpacity)
  f0: vec4<f32>,
  // f1: (floorR, floorG, floorB, casterCount)
  f1: vec4<f32>,
  // f2: (gridR, gridG, gridB, bgR)
  f2: vec4<f32>,
  // f3: (bgG, bgB, camX, camZ)
  f3: vec4<f32>,
  // 16 casters x 2 vec4s: [2*i] = (cx, elevation, cz, halfW), [2*i+1] = (halfD, opacity, 0, 0)
  casters: array<vec4<f32>, 32>,
};

@group(0) @binding(0) var<uniform> u: FloorUniforms;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
};

@vertex
fn vs_floor(@builtin(vertex_index) vid: u32) -> VsOut {
  let extent = max(2400.0, u.f0.z * 2.2);
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0),
    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, 1.0), vec2<f32>(-1.0, 1.0)
  );
  let c = corners[vid];
  let wp = vec3<f32>(u.f3.z + c.x * extent, u.f0.x, u.f3.w + c.y * extent);
  var out: VsOut;
  out.pos = u.vp * vec4<f32>(wp, 1.0);
  out.worldPos = wp;
  return out;
}

@fragment
fn fs_floor(inp: VsOut) -> @location(0) vec4<f32> {
  let spacing = max(16.0, u.f0.y);
  let fadeR = max(200.0, u.f0.z);
  let shadowOp = u.f0.w;
  let floorCol = u.f1.rgb;
  let count = i32(u.f1.w + 0.5);
  let gridCol = u.f2.rgb;
  let bgCol = vec3<f32>(u.f2.w, u.f3.x, u.f3.y);

  let coord = inp.worldPos.xz / spacing;
  let gridUv = abs(fract(coord - 0.5) - 0.5) / max(fwidth(coord), vec2<f32>(0.002));
  let line = 1.0 - min(min(gridUv.x, gridUv.y), 1.0);

  let distCam = length(inp.worldPos.xz - vec2<f32>(u.f3.z, u.f3.w));
  let fade = 1.0 - smoothstep(fadeR * 0.35, fadeR, distCam);
  var col = mix(floorCol, gridCol, line * 0.22 * fade);

  var shadow = 0.0;
  for (var i: i32 = 0; i < 16; i = i + 1) {
    if (i >= count) { break; }
    let c0 = u.casters[i * 2];
    let c1 = u.casters[i * 2 + 1];
    let elev = max(0.0, c0.y);
    let halfW = max(12.0, c0.w);
    let halfD = max(12.0, c1.x);
    let op = c1.y;
    let dx = abs(inp.worldPos.x - c0.x) - halfW * 0.78;
    let dz = abs(inp.worldPos.z - c0.z) - halfD * 0.78;
    let dBox = length(max(vec2<f32>(dx, dz), vec2<f32>(0.0)));
    let spread = 24.0 + elev * 0.42;
    let contact = exp(-dBox * dBox / max(100.0, spread * spread * 0.35)) * (1.0 / (1.0 + elev * 0.0055));
    let ambient = exp(-dBox / max(32.0, spread * 1.45)) * 0.45 * (1.0 / (1.0 + elev * 0.0028));
    shadow = max(shadow, (contact * 0.65 + ambient) * op);
  }

  col = col * (1.0 - clamp(shadow * shadowOp, 0.0, 0.65) * fade);
  let outCol = mix(bgCol, col, fade);
  return vec4<f32>(outCol, 1.0);
}
