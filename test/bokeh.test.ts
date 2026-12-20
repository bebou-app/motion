import { describe, expect, it } from 'vitest';
import {
  BOKEH_DILATE_WGSL,
  BOKEH_POST_WGSL,
  DEFAULT_CAMERA_BOKEH,
  PHYSICAL_BOKEH_WGSL,
  STAGE3D_COC_WGSL,
  computeThinLensSignedCoC,
  packBokehUniforms,
  resolveCameraBokeh,
} from '../src/bokeh.js';
import { Stage } from '../src/stage.js';

describe('Physical Cinema-Lens Bokeh Engine', () => {
  it('computes signed thin-lens Circle of Confusion with inverse-depth foreground expansion', () => {
    // Focal plane -> exact 0 CoC
    expect(computeThinLensSignedCoC(1000, 1000, 1.5)).toBeCloseTo(0, 6);
    // Pinhole aperture -> 0 CoC everywhere
    expect(computeThinLensSignedCoC(400, 1000, 0)).toBe(0);

    // Foreground (z < zf) is negative; background (z > zf) is positive
    const nearCoc = computeThinLensSignedCoC(700, 1000, 1.0, 1.0, 64);
    const farCoc = computeThinLensSignedCoC(1300, 1000, 1.0, 1.0, 64);
    expect(nearCoc).toBeLessThan(0);
    expect(farCoc).toBeGreaterThan(0);
    // Inverse-depth thin-lens physics: equidistant foreground blooms wider than equidistant background
    expect(Math.abs(nearCoc)).toBeGreaterThan(Math.abs(farCoc));

    // Clamps cleanly to [-maxRadius, +maxRadius]
    expect(computeThinLensSignedCoC(50, 2000, 4.0, 1.0, 48)).toBe(-48);
    expect(computeThinLensSignedCoC(8000, 200, 4.0, 1.0, 48)).toBe(48);
  });

  it('resolves and clamps Camera3D bokeh options and packs 16-byte-aligned uniforms', () => {
    const stage = new Stage({ width: 1920, height: 1080 });
    expect(stage.camera.bokeh).toEqual(DEFAULT_CAMERA_BOKEH);

    stage.camera.setBokeh({
      blades: 8,
      bladeCurvature: 0.2,
      rotation: 22.5,
      anamorphic: 1.45,
      catsEye: 0.55,
      rim: 0.5,
      highlightGain: 2.2,
      highlightThreshold: 0.45,
      chromatic: 0.35,
      maxRadius: 64,
      scale: 1.25,
    });

    expect(stage.camera.bokeh.blades).toBe(8);
    expect(stage.camera.bokeh.anamorphic).toBeCloseTo(1.45);
    expect(stage.camera.bokeh.catsEye).toBeCloseTo(0.55);

    // Circular iris when blades = 0
    expect(resolveCameraBokeh({ blades: 0 }).blades).toBe(0);
    // Clamps extreme blade counts to valid polygonal range [5..12]
    expect(resolveCameraBokeh({ blades: 3 }).blades).toBe(5);
    expect(resolveCameraBokeh({ blades: 20 }).blades).toBe(12);

    const buf1080 = packBokehUniforms(stage.camera.bokeh, 1920, 1080, 12);
    expect(buf1080).toBeInstanceOf(Float32Array);
    expect(buf1080.byteLength).toBe(64);
    expect(buf1080.byteLength % 16).toBe(0);
    expect(buf1080[2]).toBeCloseTo(64, 4); // maxRadiusPx at 1080p
    expect(buf1080[3]).toBe(8);
    expect(buf1080[6]).toBeCloseTo(1.45, 4);
    expect(buf1080[15]).toBeCloseTo(1.25, 4);

    // Scales maxRadiusPx proportionally for 4K renders
    const buf4k = packBokehUniforms(stage.camera.bokeh, 3840, 2160, 12);
    expect(buf4k[2]).toBeCloseTo(128, 4);
    for (let i = 0; i < buf4k.length; i++) {
      expect(Number.isFinite(buf4k[i])).toBe(true);
    }
  });

  it('passes static WGSL lint checks across all three bokeh shaders', () => {
    const shaders: Array<[string, string]> = [
      ['STAGE3D_COC_WGSL', STAGE3D_COC_WGSL],
      ['BOKEH_DILATE_WGSL', BOKEH_DILATE_WGSL],
      ['PHYSICAL_BOKEH_WGSL', PHYSICAL_BOKEH_WGSL],
      ['BOKEH_POST_WGSL', BOKEH_POST_WGSL],
    ];
    const literalSmoothstepRe = /smoothstep\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,/g;

    for (const [name, wgsl] of shaders) {
      expect(wgsl, `${name} missing @vertex`).toContain('@vertex');
      expect(wgsl, `${name} missing @fragment`).toContain('@fragment');
      expect(wgsl, `${name} must use textureSampleLevel`).toContain('textureSampleLevel(');
      expect(wgsl, `${name} must not call bare textureSample(`).not.toMatch(/\btextureSample\s*\(/);

      let match: RegExpExecArray | null;
      while ((match = literalSmoothstepRe.exec(wgsl)) !== null) {
        const a = parseFloat(match[1]);
        const b = parseFloat(match[2]);
        expect(a, `${name} has inverted smoothstep(${a}, ${b}, ...)`).toBeLessThan(b);
      }
    }
  });
});
