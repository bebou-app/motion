struct HalftoneUniforms {
  // h0: (width, height, cellSize, angleRad)
  h0: vec4<f32>,
  // h1: (mix, colorModeIndex: 0=duotone, 1=source, frameIndex, timeSec)
  h1: vec4<f32>,
  // h2: (fgR, fgG, fgB, 1)
  h2: vec4<f32>,
  // h3: (bgR, bgG, bgB, 1)
  h3: vec4<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var hdrTex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> u: HalftoneUniforms;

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

@fragment
fn fs_halftone(inp: VsOut) -> @location(0) vec4<f32> {
  let dims = max(u.h0.xy, vec2<f32>(1.0));
  let cellSize = max(2.0, u.h0.z);
  let angle = u.h0.w;
  let mixAmt = clamp(u.h1.x, 0.0, 1.0);
  let colorMode = u.h1.y;
  let fgCol = u.h2.rgb;
  let bgCol = u.h3.rgb;

  let origSrgb = linToSrgb(max(textureSampleLevel(hdrTex, samp, inp.uv, 0.0).rgb, vec3<f32>(0.0)));
  if (mixAmt <= 0.001) {
    return vec4<f32>(origSrgb, 1.0);
  }

  let c = cos(angle);
  let s = sin(angle);
  let px = inp.pos.xy - dims * 0.5;
  let rotPx = vec2<f32>(px.x * c - px.y * s, px.x * s + px.y * c);
  let gridCoord = rotPx / cellSize;
  let cellIdx = floor(gridCoord);
  let cellCenterRot = (cellIdx + vec2<f32>(0.5)) * cellSize;
  let cellCenterPx = vec2<f32>(
    cellCenterRot.x * c + cellCenterRot.y * s,
    -cellCenterRot.x * s + cellCenterRot.y * c
  ) + dims * 0.5;
  let sampleUv = clamp(cellCenterPx / dims, vec2<f32>(0.0005), vec2<f32>(0.9995));

  let cellSrgb = linToSrgb(max(textureSampleLevel(hdrTex, samp, sampleUv, 0.0).rgb, vec3<f32>(0.0)));
  let lum = dot(cellSrgb, vec3<f32>(0.2126, 0.7152, 0.0722));

  let local = fract(gridCoord) - vec2<f32>(0.5);
  let dist = length(local);
  // Larger ink dot for darker regions (print halftone convention)
  let radius = sqrt(clamp(1.0 - lum, 0.0, 1.0)) * 0.62;
  let aa = max(fwidth(dist), 0.025);
  let dotMask = 1.0 - smoothstep(radius - aa, radius + aa, dist);

  let dotCol = select(fgCol, cellSrgb, colorMode > 0.5);
  let halftoneCol = mix(bgCol, dotCol, dotMask);
  return vec4<f32>(mix(origSrgb, halftoneCol, mixAmt), 1.0);
}
