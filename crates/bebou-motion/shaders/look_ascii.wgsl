struct AsciiUniforms {
  // a0: (width, height, cellSize, mix)
  a0: vec4<f32>,
  // a1: (edgeThreshold, colorModeIndex: 0=mono, 1=tinted, 2=source, frameIndex, timeSec)
  a1: vec4<f32>,
  // a2: (fgR, fgG, fgB, 1)
  a2: vec4<f32>,
  // a3: (bgR, bgG, bgB, 1)
  a3: vec4<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var hdrTex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> u: AsciiUniforms;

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

fn sampleLum(uv: vec2<f32>) -> f32 {
  let clamped = clamp(uv, vec2<f32>(0.0005), vec2<f32>(0.9995));
  let srgb = linToSrgb(max(textureSampleLevel(hdrTex, samp, clamped, 0.0).rgb, vec3<f32>(0.0)));
  return dot(srgb, vec3<f32>(0.2126, 0.7152, 0.0722));
}

// 5x7 bitmap glyphs packed as (lo: rows 0..3 in bits 0..19, hi: rows 4..6 in bits 0..14).
// Row r, col c (0..4 from left) maps to bit (r * 5 + (4 - c)).
fn glyphBits(glyphId: i32) -> vec2<u32> {
  switch (glyphId) {
    case 0:  { return vec2<u32>(0x00000u, 0x0000u); } // ' '
    case 1:  { return vec2<u32>(0x00000u, 0x0198u); } // '.'
    case 2:  { return vec2<u32>(0x018C0u, 0x018Cu); } // ':'
    case 3:  { return vec2<u32>(0x70000u, 0x0000u); } // '-'
    case 4:  { return vec2<u32>(0x07C00u, 0x003Eu); } // '='
    case 5:  { return vec2<u32>(0xF9100u, 0x0084u); } // '+'
    case 6:  { return vec2<u32>(0x57540u, 0x0451u); } // '*'
    case 7:  { return vec2<u32>(0xFD6B5u, 0x2B5Fu); } // '@'
    case 8:  { return vec2<u32>(0x21084u, 0x0842u); } // '|' (vertical edge)
    case 9:  { return vec2<u32>(0xF8000u, 0x0000u); } // '-' (horizontal edge)
    case 10: { return vec2<u32>(0x22201u, 0x4220u); } // '/' (slash edge)
    case 11: { return vec2<u32>(0x20850u, 0x0421u); } // '\' (backslash edge)
    default: { return vec2<u32>(0x00000u, 0x0000u); }
  }
}

fn evalGlyphMask(glyphId: i32, localUv: vec2<f32>) -> f32 {
  // Leave subtle 1-unit padding around the 5x7 glyph inside the cell
  let gx = i32(floor(localUv.x * 6.0)) - 0;
  let gy = i32(floor(localUv.y * 8.0)) - 0;
  if (gx < 0 || gx >= 5 || gy < 0 || gy >= 7) {
    return 0.0;
  }
  let bits = glyphBits(glyphId);
  let colBit = u32(4 - gx);
  if (gy < 4) {
    let shift = u32(gy * 5) + colBit;
    return f32((bits.x >> shift) & 1u);
  }
  let shift = u32((gy - 4) * 5) + colBit;
  return f32((bits.y >> shift) & 1u);
}

@fragment
fn fs_ascii(inp: VsOut) -> @location(0) vec4<f32> {
  let dims = max(u.a0.xy, vec2<f32>(1.0));
  let cellSize = max(4.0, u.a0.z);
  let mixAmt = clamp(u.a0.w, 0.0, 1.0);
  let edgeThr = u.a1.x;
  let colorMode = u.a1.y;
  let fgCol = u.a2.rgb;
  let bgCol = u.a3.rgb;

  let origSrgb = linToSrgb(max(textureSampleLevel(hdrTex, samp, inp.uv, 0.0).rgb, vec3<f32>(0.0)));
  if (mixAmt <= 0.001) {
    return vec4<f32>(origSrgb, 1.0);
  }

  let cellCoord = floor(inp.pos.xy / cellSize);
  let localUv = fract(inp.pos.xy / cellSize);
  let cellUv = clamp(((cellCoord + vec2<f32>(0.5)) * cellSize) / dims, vec2<f32>(0.0005), vec2<f32>(0.9995));
  let stepUv = vec2<f32>(cellSize) / dims;

  let cellSrgb = linToSrgb(max(textureSampleLevel(hdrTex, samp, cellUv, 0.0).rgb, vec3<f32>(0.0)));
  let lum = dot(cellSrgb, vec3<f32>(0.2126, 0.7152, 0.0722));

  // 3x3 Sobel edge detection at cell scale for crisp directional edge glyphs
  let tl = sampleLum(cellUv + vec2<f32>(-stepUv.x, -stepUv.y));
  let tc = sampleLum(cellUv + vec2<f32>( 0.0,      -stepUv.y));
  let tr = sampleLum(cellUv + vec2<f32>( stepUv.x, -stepUv.y));
  let ml = sampleLum(cellUv + vec2<f32>(-stepUv.x,  0.0));
  let mr = sampleLum(cellUv + vec2<f32>( stepUv.x,  0.0));
  let bl = sampleLum(cellUv + vec2<f32>(-stepUv.x,  stepUv.y));
  let bc = sampleLum(cellUv + vec2<f32>( 0.0,       stepUv.y));
  let br = sampleLum(cellUv + vec2<f32>( stepUv.x,  stepUv.y));

  let gx = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
  let gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br;
  let edgeMag = sqrt(gx * gx + gy * gy) * 0.25;

  var glyphId = clamp(i32(floor(lum * 7.999)), 0, 7);
  if (edgeMag > edgeThr) {
    // Tangent direction is perpendicular to gradient (gx, gy)
    let angle = atan2(gy, gx);
    let absDeg = abs(angle) * 57.2957795;
    if (absDeg < 22.5 || absDeg > 157.5) {
      glyphId = 8; // '|' vertical edge for horizontal gradient
    } else if (absDeg > 67.5 && absDeg < 112.5) {
      glyphId = 9; // '-' horizontal edge for vertical gradient
    } else if ((gx * gy) > 0.0) {
      glyphId = 10; // '/' diagonal edge
    } else {
      glyphId = 11; // '\' diagonal edge
    }
  }

  let mask = evalGlyphMask(glyphId, localUv);

  var inkCol = fgCol;
  if (colorMode > 1.5) {
    inkCol = cellSrgb;
  } else if (colorMode > 0.5) {
    inkCol = mix(fgCol, cellSrgb, 0.65);
  }

  let asciiCol = mix(bgCol, inkCol, mask);
  return vec4<f32>(mix(origSrgb, asciiCol, mixAmt), 1.0);
}
