import { describe, expect, it } from 'vitest';
import {
  BOKEH_CELLS_WGSL,
  BOKEH_COMPOSITE_WGSL,
  BOKEH_GATHER_WGSL,
  BOKEH_UNIFORM_BYTES,
  DEFAULT_CAMERA_BOKEH,
  STAGE3D_COC_WGSL,
  computeApertureOutline,
  computeBokehPyramidLayout,
  computeThinLensSignedCoC,
  packBokehUniforms,
  resolveCameraBokeh,
} from '../src/bokeh.js';
import { BokehField3D } from '../src/blocks/bokehField3d.js';
import { TelemetryConsole3D, createTelemetryCluster } from '../src/blocks/telemetryConsole3d.js';
import { Stage } from '../src/stage.js';

describe('Analytical Multi-Scale Cinema Bokeh Engine & 3D HUD Blocks', () => {
  it('computes signed thin-lens Circle of Confusion with inverse-depth foreground expansion', () => {
    expect(computeThinLensSignedCoC(1000, 1000, 1.5)).toBeCloseTo(0, 6);
    expect(computeThinLensSignedCoC(400, 1000, 0)).toBe(0);

    const nearCoc = computeThinLensSignedCoC(700, 1000, 1.0, 1.0, 96);
    const farCoc = computeThinLensSignedCoC(1300, 1000, 1.0, 1.0, 96);
    expect(nearCoc).toBeLessThan(0);
    expect(farCoc).toBeGreaterThan(0);
    expect(Math.abs(nearCoc)).toBeGreaterThan(Math.abs(farCoc));

    expect(computeThinLensSignedCoC(50, 2000, 4.0, 1.0, 84)).toBe(-84);
    expect(computeThinLensSignedCoC(8000, 200, 4.0, 1.0, 84)).toBe(84);
  });

  it('solves area-preserving curved-blade iris outlines (circle == PI for all blade counts)', () => {
    const circle = computeApertureOutline(0, 0.2);
    expect(circle).toEqual({ tipMax: 1.0, arcRadius: 1.0, arcOffset: 0.0, blades: 0 });

    const roundBlades = computeApertureOutline(6, 1.0);
    expect(roundBlades.blades).toBe(0);
    expect(roundBlades.tipMax).toBe(1.0);

    for (const blades of [3, 5, 6, 7, 8, 9]) {
      const o = computeApertureOutline(blades, 0.05);
      expect(o.blades).toBe(blades);
      expect(o.tipMax).toBeGreaterThan(1.0);
      expect(o.arcRadius).toBeCloseTo(20, 4);
      expect(o.arcOffset).toBeGreaterThan(0);

      // Integrate area of the solved curved polygon: must match unit circle area PI within 0.2%
      const sector = (2 * Math.PI) / blades;
      let sum = 0;
      for (let i = 0; i < 64; i++) {
        const a = ((i + 0.5) / 64 - 0.5) * sector;
        const sa = Math.sin(a);
        const r = -o.arcOffset * Math.cos(a) + Math.sqrt(Math.max(0, o.arcRadius * o.arcRadius - o.arcOffset * o.arcOffset * sa * sa));
        sum += r * r;
      }
      const area = (sum * Math.PI) / 64;
      expect(area).toBeCloseTo(Math.PI, 2);
    }
  });

  it('computes packed multi-scale pyramid atlas layout and 128-byte aligned uniforms', () => {
    const layout = computeBokehPyramidLayout(1920, 1080);
    expect(layout.widths).toEqual([960, 480, 240, 120, 60]);
    expect(layout.heights).toEqual([540, 270, 135, 68, 34]);
    expect(layout.offsets).toEqual([0, 960, 1440, 1680, 1800]);
    expect(layout.atlasW).toBe(1860);
    expect(layout.atlasH).toBe(540);

    const stage = new Stage({ width: 1920, height: 1080 });
    expect(stage.camera.bokeh).toEqual(DEFAULT_CAMERA_BOKEH);
    stage.camera.setBokeh({
      blades: 6,
      bladeCurvature: 0.08,
      rotation: 20,
      anamorphic: 1.35,
      catsEye: 0.45,
      rim: 0.4,
      highlightGain: 2.0,
      highlightThreshold: 0.5,
      chromatic: 0.3,
      maxRadius: 110,
      scale: 1.2,
    });

    expect(resolveCameraBokeh({ blades: 0 }).blades).toBe(0);
    expect(resolveCameraBokeh({ blades: 2 }).blades).toBe(3);
    expect(resolveCameraBokeh({ blades: 20 }).blades).toBe(12);

    const buf1080 = packBokehUniforms(stage.camera.bokeh, 1920, 1080, 12, 1);
    expect(buf1080).toBeInstanceOf(Float32Array);
    expect(buf1080.byteLength).toBe(BOKEH_UNIFORM_BYTES);
    expect(buf1080.byteLength % 16).toBe(0);
    expect(buf1080[2]).toBeCloseTo(110, 4);
    expect(buf1080[3]).toBe(6);
    expect(buf1080[17]).toBe(1860);
    expect(buf1080[19]).toBe(1);

    const buf4k = packBokehUniforms(stage.camera.bokeh, 3840, 2160, 12, 0);
    expect(buf4k[2]).toBeCloseTo(220, 4);
    expect(buf4k[19]).toBe(0);
    for (let i = 0; i < buf4k.length; i++) {
      expect(Number.isFinite(buf4k[i])).toBe(true);
    }
  });

  it('passes static WGSL lint checks across all four analytical bokeh shaders', () => {
    const shaders: Array<[string, string]> = [
      ['STAGE3D_COC_WGSL', STAGE3D_COC_WGSL],
      ['BOKEH_CELLS_WGSL', BOKEH_CELLS_WGSL],
      ['BOKEH_GATHER_WGSL', BOKEH_GATHER_WGSL],
      ['BOKEH_COMPOSITE_WGSL', BOKEH_COMPOSITE_WGSL],
    ];
    const literalSmoothstepRe = /smoothstep\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,/g;

    for (const [name, wgsl] of shaders) {
      expect(wgsl, `${name} missing @vertex`).toContain('@vertex');
      expect(wgsl, `${name} missing @fragment`).toContain('@fragment');
      expect(wgsl, `${name} must not call bare textureSample(`).not.toMatch(/\btextureSample\s*\(/);

      let match: RegExpExecArray | null;
      while ((match = literalSmoothstepRe.exec(wgsl)) !== null) {
        const a = parseFloat(match[1]);
        const b = parseFloat(match[2]);
        expect(a, `${name} has inverted smoothstep(${a}, ${b}, ...)`).toBeLessThan(b);
      }
    }
  });

  it('constructs TelemetryConsole3D, createTelemetryCluster, and BokehField3D with deterministic hashes', () => {
    const consoleNode = new TelemetryConsole3D({ preset: 'rust', accentColor: '#EF4444' });
    expect(consoleNode.type).toBe('telemetryConsole3d');
    expect(consoleNode.getDirtyHash(1.0)).toBe(consoleNode.getDirtyHash(1.0));
    expect(consoleNode.getDirtyHash(1.0)).not.toBe(consoleNode.getDirtyHash(1.5));

    const cluster = createTelemetryCluster({ count: 6, preset: 'rust', includeForeground: true });
    expect(cluster.consoles).toHaveLength(6);
    expect(cluster.consoles[0].z.value).toBeLessThan(0);
    expect(cluster.consoles[4].z.value).toBeGreaterThan(0);

    const tidal = new BokehField3D({ layout: 'tidal', slices: 8, pointsPerSlice: 14 });
    expect(tidal.slices).toHaveLength(8);
    expect(tidal.slices[0].z.value).toBeLessThan(0);
    expect(tidal.slices[7].z.value).toBeGreaterThan(0);
  });
});
