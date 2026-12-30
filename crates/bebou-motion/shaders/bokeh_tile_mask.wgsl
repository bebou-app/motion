struct BokehUniforms {
  // b0: (fullW, fullH, maxRadiusPx, blades)
  b0: vec4<f32>,
  // b1: (bladeCurvature, rotationRad, anamorphic, catsEye)
  b1: vec4<f32>,
  // b2: (rim, highlightGain, highlightThreshold, chromatic)
  b2: vec4<f32>,
  // b3: (frameIndex, bokehScale, tipMax, arcRadius)
  b3: vec4<f32>,
  // b4: (arcOffset, atlasW, atlasH, sideFlag)
  b4: vec4<f32>,
  // b5: (o1, o2, o3, o4)
  b5: vec4<f32>,
  // b6: (o5, w1, h1, w2)
  b6: vec4<f32>,
  // b7: (h2, w3, h3, w4)
  b7: vec4<f32>,
  // b8: (maxNearCoc, maxFarCoc, tileMaskW, tileMaskH)
  b8: vec4<f32>,
  b9: vec4<f32>,
  b10: vec4<f32>,
};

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

@group(0) @binding(0) var cocTex: texture_2d<f32>;
@group(0) @binding(1) var<uniform> u: BokehUniforms;

// Builds a 20x20-pixel occupancy mask storing (hasL0, maxNearCoc, maxFarCoc, 1.0).
// A 3x3 neighborhood covers at least 20px in every direction from every pixel in the
// center tile, strictly enclosing L0 (±5px), L1 (±10px), and L2 (±20px) gathers.
@fragment
fn fs_tile_mask(inp: VsOut) -> @location(0) vec4<f32> {
  let tile = vec2<i32>(floor(inp.pos.xy));
  let fullDims = vec2<i32>(i32(u.b0.x), i32(u.b0.y));
  let maxR = u.b0.z;
  let x0 = tile.x * 20;
  let y0 = tile.y * 20;
  let x1 = min(x0 + 20, fullDims.x);
  let y1 = min(y0 + 20, fullDims.y);

  var hasL0 = 0.0;
  var maxNear = 0.0;
  var maxFar = 0.0;

  for (var y: i32 = y0; y < y1; y = y + 1) {
    for (var x: i32 = x0; x < x1; x = x + 1) {
      let c = textureLoad(cocTex, vec2<i32>(x, y), 0);
      if (c.z > 0.01) {
        let r = min(abs(c.x), maxR);
        if (r > 0.75 && r < 5.1) {
          hasL0 = 1.0;
        }
        if (c.x < -0.5) {
          maxNear = max(maxNear, r);
        }
        if (c.x > 0.5) {
          maxFar = max(maxFar, r);
        }
      }
    }
  }

  return vec4<f32>(hasL0, maxNear, maxFar, 1.0);
}
