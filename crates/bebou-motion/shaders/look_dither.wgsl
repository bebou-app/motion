struct DitherUniforms {
  // d0: (width, height, cellSize, mix)
  d0: vec4<f32>,
  // d1: (modeIndex: 0=bayer2, 1=bayer4, 2=bayer8, 3=blueNoise; paletteCount; contrast; frameIndex)
  d1: vec4<f32>,
  // d2: (timeSec, 0, 0, 0)
  d2: vec4<f32>,
  // 4 sRGB palette colors
  c0: vec4<f32>,
  c1: vec4<f32>,
  c2: vec4<f32>,
  c3: vec4<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var hdrTex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> u: DitherUniforms;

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

fn linToSrgb(c: vec3<f32>) -> vec3<f32> {
  let x = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  return select(
    x * 12.92,
    1.055 * pow(x, vec3<f32>(1.0 / 2.4)) - vec3<f32>(0.055),
    x > vec3<f32>(0.0031308)
  );
}

fn bayer2Bit(x: u32, y: u32) -> u32 {
  return (((x & 1u) ^ (y & 1u)) << 1u) | (y & 1u);
}

fn evalBayer2(cell: vec2<u32>) -> f32 {
  let v = bayer2Bit(cell.x, cell.y);
  return (f32(v) + 0.5) / 4.0;
}

fn evalBayer4(cell: vec2<u32>) -> f32 {
  let v = bayer2Bit(cell.x >> 1u, cell.y >> 1u) + 4u * bayer2Bit(cell.x, cell.y);
  return (f32(v) + 0.5) / 16.0;
}

fn evalBayer8(cell: vec2<u32>) -> f32 {
  let v =
    bayer2Bit(cell.x >> 2u, cell.y >> 2u) +
    4u * bayer2Bit(cell.x >> 1u, cell.y >> 1u) +
    16u * bayer2Bit(cell.x, cell.y);
  return (f32(v) + 0.5) / 64.0;
}

fn evalBlueNoise(cellF: vec2<f32>) -> f32 {
  return fract(52.9829189 * fract(dot(cellF, vec2<f32>(0.06711056, 0.00583715))));
}

fn paletteColor(idx: i32) -> vec3<f32> {
  if (idx <= 0) { return u.c0.rgb; }
  if (idx == 1) { return u.c1.rgb; }
  if (idx == 2) { return u.c2.rgb; }
  return u.c3.rgb;
}

@fragment
fn fs_dither(inp: VsOut) -> @location(0) vec4<f32> {
  let dims = max(u.d0.xy, vec2<f32>(1.0));
  let cellSize = max(1.0, u.d0.z);
  let mixAmt = clamp(u.d0.w, 0.0, 1.0);
  let modeIdx = u.d1.x;
  let palCount = clamp(u.d1.y, 2.0, 4.0);
  let contrast = u.d1.z;

  let origLin = max(textureSampleLevel(hdrTex, samp, inp.uv, 0.0).rgb, vec3<f32>(0.0));
  let origSrgb = linToSrgb(origLin);

  if (mixAmt <= 0.001) {
    return vec4<f32>(origSrgb, 1.0);
  }

  // Resolution-locked screen-space cell snapping (zero shimmer on slow camera pans)
  let cellF = floor(inp.pos.xy / cellSize);
  let cellU = vec2<u32>(max(cellF, vec2<f32>(0.0)));
  let sampleUv = clamp(((cellF + vec2<f32>(0.5)) * cellSize) / dims, vec2<f32>(0.0005), vec2<f32>(0.9995));
  let cellLin = max(textureSampleLevel(hdrTex, samp, sampleUv, 0.0).rgb, vec3<f32>(0.0));
  let cellSrgb = linToSrgb(cellLin);

  let rawLum = dot(cellSrgb, vec3<f32>(0.2126, 0.7152, 0.0722));
  let lum = clamp((rawLum - 0.5) * contrast + 0.5, 0.0, 1.0);

  var threshold = 0.5;
  if (modeIdx < 0.5) {
    threshold = evalBayer2(cellU);
  } else if (modeIdx < 1.5) {
    threshold = evalBayer4(cellU);
  } else if (modeIdx < 2.5) {
    threshold = evalBayer8(cellU);
  } else {
    threshold = evalBlueNoise(cellF);
  }

  let levels = max(1.0, palCount - 1.0);
  let ditheredLum = clamp(lum + (threshold - 0.5) / levels, 0.0, 1.0);
  let idx = clamp(i32(floor(ditheredLum * levels + 0.5)), 0, i32(levels));
  let ditherCol = paletteColor(idx);

  return vec4<f32>(mix(origSrgb, ditherCol, mixAmt), 1.0);
}
