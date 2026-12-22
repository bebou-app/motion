import { describe, expect, it } from 'vitest';
import { Stage } from '../src/stage.js';
import {
  ASCII_POST_WGSL,
  asciiLook,
  DITHER_PALETTES,
  DITHER_POST_WGSL,
  ditherLook,
  evaluateDitherPixel,
  evaluateDitherThreshold,
  HALFTONE_POST_WGSL,
  halftoneLook,
  MACRO_SCREEN_POST_WGSL,
  macroScreenLook,
  mapLuminancePalette,
  packAsciiUniforms,
  packDitherUniforms,
  packHalftoneUniforms,
  packMacroScreenUniforms,
  packPixelUniforms,
  packSpatialGlassUniforms,
  PIXEL_PALETTES,
  PIXEL_POST_WGSL,
  pixelLook,
  SPATIAL_GLASS_POST_WGSL,
  spatialGlassLook,
} from '../src/looks/index.js';

describe('Bebou Motion v2 Looks (M3.1–M3.3)', () => {
  describe('Look factories & defaults', () => {
    it('creates all 5 look factories with expected defaults and reactive props', () => {
      const glass = spatialGlassLook();
      expect(glass.kind).toBe('spatialGlass');
      expect(glass.mix.value).toBe(1);
      expect(glass.ior.value).toBeCloseTo(1.12);
      expect(glass.roughness.value).toBeCloseTo(0.35);
      expect(glass.rimSpecular.value).toBeCloseTo(0.65);
      expect(glass.bloomIntensity.value).toBeCloseTo(0.42);
      expect(glass.bloomThreshold.value).toBeCloseTo(0.94);
      expect(glass.bloomRadius.value).toBeCloseTo(1.0);
      expect(glass.edgeChromatic.value).toBeCloseTo(0.18);
      expect(glass.anamorphicStreak.value).toBe(0);
      expect(glass.tint.value).toBe('#FFFFFF');
      expect(glass.getProps().length).toBe(10);

      const dither = ditherLook();
      expect(dither.kind).toBe('dither');
      expect(dither.mode).toBe('bayer4');
      expect(dither.palette).toEqual([...DITHER_PALETTES.mac1bit]);
      expect(dither.mix.value).toBe(1);
      expect(dither.cellSize.value).toBe(2);
      expect(dither.contrast.value).toBeCloseTo(1.05);
      expect(dither.getProps().length).toBe(3);

      const ascii = asciiLook();
      expect(ascii.kind).toBe('ascii');
      expect(ascii.cellSize.value).toBe(10);
      expect(ascii.mix.value).toBe(1);
      expect(ascii.edgeThreshold.value).toBeCloseTo(0.18);
      expect(ascii.colorMode).toBe('tinted');
      expect(ascii.fgColor.value).toBe('#F8FAFC');
      expect(ascii.bgColor.value).toBe('#09090B');
      expect(ascii.getProps().length).toBe(5);

      const halftone = halftoneLook();
      expect(halftone.kind).toBe('halftone');
      expect(halftone.cellSize.value).toBe(8);
      expect(halftone.angle.value).toBe(30);
      expect(halftone.mix.value).toBe(1);
      expect(halftone.fgColor.value).toBe('#18181B');
      expect(halftone.bgColor.value).toBe('#F5F5F7');
      expect(halftone.colorMode).toBe('duotone');
      expect(halftone.getProps().length).toBe(5);

      const pixel = pixelLook();
      expect(pixel.kind).toBe('pixel');
      expect(pixel.virtualHeight).toBe(270);
      expect(pixel.palette).toBe('none');
      expect(pixel.outline.value).toBeCloseTo(0.25);
      expect(pixel.dither.value).toBeCloseTo(0.35);
      expect(pixel.mix.value).toBe(1);
      expect(pixel.crt.enabled).toBe(false);
      expect(pixel.getProps().length).toBe(3);
    });

    it('resolves curated dither palette presets and custom CRT options', () => {
      expect(ditherLook({ palette: 'nothingRed' }).palette).toEqual(['#09090B', '#F5F5F7', '#EF4444']);
      expect(ditherLook({ palette: 'blueprint' }).palette).toEqual(['#0B192C', '#1E3A8A', '#93C5FD', '#F8FAFC']);
      expect(ditherLook({ palette: 'paperInk' }).palette).toEqual(['#18181B', '#71717A', '#E4E4E7', '#FAF9F6']);

      const crtDefault = pixelLook({ crt: true });
      expect(crtDefault.crt.enabled).toBe(true);
      expect(crtDefault.crt.scanlines).toBeGreaterThan(0);
      expect(crtDefault.crt.mask).toBeGreaterThan(0);

      const crtCustom = pixelLook({ crt: { scanlines: 0.6, mask: 0.5, curvature: 0.2, bloom: 0.4 } });
      expect(crtCustom.crt).toEqual({
        enabled: true,
        scanlines: 0.6,
        mask: 0.5,
        curvature: 0.2,
        bloom: 0.4,
      });
    });
  });

  describe('Reactive mix animation in stage.act()', () => {
    it('animates look.mix deterministically via stage.act() and packs animated values', () => {
      const stage = new Stage({ width: 1920, height: 1080 });
      const dither = ditherLook({ mode: 'bayer8', palette: 'nothingRed', mix: 0 });
      const pixel = pixelLook({ palette: 'amberP3', mix: 0, crt: true });

      stage.act(({ chain, at }) => {
        chain(
          dither.mix.to(1, { duration: 1.0, ease: 'linear' }),
          dither.mix.to(0, { duration: 1.0, ease: 'linear' })
        );
        at(0.5, pixel.mix.to(1, { duration: 1.0, ease: 'linear' }));
      });

      expect(dither.mix.at(0)).toBeCloseTo(0);
      expect(dither.mix.at(0.5)).toBeCloseTo(0.5);
      expect(dither.mix.at(1.0)).toBeCloseTo(1.0);
      expect(dither.mix.at(1.5)).toBeCloseTo(0.5);
      expect(dither.mix.at(2.0)).toBeCloseTo(0);

      expect(pixel.mix.at(0.5)).toBeCloseTo(0);
      expect(pixel.mix.at(1.0)).toBeCloseTo(0.5);
      expect(pixel.mix.at(1.5)).toBeCloseTo(1.0);

      const ditherBufMid = packDitherUniforms(dither, 1920, 1080, 0.5, 30);
      expect(ditherBufMid[3]).toBeCloseTo(0.5);

      const pixelBufMid = packPixelUniforms(pixel, 1920, 1080, 1.0, 60);
      expect(pixelBufMid[7]).toBeCloseTo(0.5);
    });
  });

  describe('PixelLook virtual dimensions & authentic luminance palettes', () => {
    it('computes exact integer-snapped virtual framebuffer dimensions', () => {
      const look270 = pixelLook({ virtualHeight: 270 });
      expect(look270.getVirtualDimensions(1920, 1080)).toEqual({ width: 480, height: 270 });

      const look180 = pixelLook({ virtualHeight: 180 });
      expect(look180.getVirtualDimensions(1920, 1080)).toEqual({ width: 320, height: 180 });

      const look360 = pixelLook({ virtualHeight: 360 });
      expect(look360.getVirtualDimensions(1920, 1080)).toEqual({ width: 640, height: 360 });

      const vertical = look270.getVirtualDimensions(1080, 1920);
      expect(Number.isInteger(vertical.width)).toBe(true);
      expect(Number.isInteger(vertical.height)).toBe(true);
      expect(vertical).toEqual({ width: 152, height: 270 });
    });

    it('maps amberP3, greenP1, and gameboy authentically by luminance (never naive RGB tint)', () => {
      // amberP3: dark -> #1A0A00, low-mid -> #8F4200, mid -> #FFB000, bright -> #FFF0A8
      expect(mapLuminancePalette(0, 0, 0, 'amberP3')).toBe('#1A0A00');
      expect(mapLuminancePalette(0.3, 0.3, 0.3, 'amberP3')).toBe('#8F4200');
      expect(mapLuminancePalette(0.55, 0.55, 0.55, 'amberP3')).toBe('#FFB000');
      expect(mapLuminancePalette(1, 1, 1, 'amberP3')).toBe('#FFF0A8');
      // Pure saturated blue has Rec.709 luminance 0.0722 -> dark stop #1A0A00
      expect(mapLuminancePalette(0, 0, 1, 'amberP3')).toBe('#1A0A00');
      // Pure saturated green has Rec.709 luminance 0.7152 -> bright-mid amber #FFB000
      expect(mapLuminancePalette(0, 1, 0, 'amberP3')).toBe('#FFB000');

      // greenP1: dark -> #041A08, low-mid -> #146E24, mid -> #33FF55, bright -> #C8FFD0
      expect(mapLuminancePalette(0, 0, 0, 'greenP1')).toBe('#041A08');
      expect(mapLuminancePalette(0.3, 0.3, 0.3, 'greenP1')).toBe('#146E24');
      expect(mapLuminancePalette(0.55, 0.55, 0.55, 'greenP1')).toBe('#33FF55');
      expect(mapLuminancePalette(1, 1, 1, 'greenP1')).toBe('#C8FFD0');

      // gameboy: dark -> #0F380F, low-mid -> #306230, mid -> #8BAC0F, bright -> #9BBC0F
      expect(mapLuminancePalette(0, 0, 0, 'gameboy')).toBe('#0F380F');
      expect(mapLuminancePalette(0.3, 0.3, 0.3, 'gameboy')).toBe('#306230');
      expect(mapLuminancePalette(0.55, 0.55, 0.55, 'gameboy')).toBe('#8BAC0F');
      expect(mapLuminancePalette(1, 1, 1, 'gameboy')).toBe('#9BBC0F');

      // PICO-8 has exactly 16 colors
      expect(PIXEL_PALETTES.pico8).toHaveLength(16);
    });
  });

  describe('Bayer2 / Bayer4 / Bayer8 / BlueNoise determinism', () => {
    it('produces exact periodic ordered-dither matrices and deterministic outputs', () => {
      // Bayer2: 4 unique thresholds in 2x2 tile, periodic mod 2
      const b2Set = new Set<number>();
      for (let y = 0; y < 2; y++) {
        for (let x = 0; x < 2; x++) {
          const v = evaluateDitherThreshold(x, y, 'bayer2');
          b2Set.add(v);
          expect(evaluateDitherThreshold(x + 2, y + 2, 'bayer2')).toBe(v);
        }
      }
      expect(b2Set.size).toBe(4);

      // Bayer4: 16 unique thresholds in 4x4 tile, periodic mod 4
      const b4Set = new Set<number>();
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          const v = evaluateDitherThreshold(x, y, 'bayer4');
          b4Set.add(v);
          expect(evaluateDitherThreshold(x + 4, y + 4, 'bayer4')).toBe(v);
        }
      }
      expect(b4Set.size).toBe(16);

      // Bayer8: 64 unique thresholds in 8x8 tile, periodic mod 8
      const b8Set = new Set<number>();
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          const v = evaluateDitherThreshold(x, y, 'bayer8');
          b8Set.add(v);
          expect(evaluateDitherThreshold(x + 8, y + 8, 'bayer8')).toBe(v);
        }
      }
      expect(b8Set.size).toBe(64);

      // BlueNoise determinism
      const bn1 = evaluateDitherThreshold(17, 42, 'blueNoise');
      const bn2 = evaluateDitherThreshold(17, 42, 'blueNoise');
      expect(bn1).toBe(bn2);
      expect(bn1).toBeGreaterThanOrEqual(0);
      expect(bn1).toBeLessThan(1);

      // Pixel evaluation on mid-gray produces both dark and light pixels in mac1bit
      const seen = new Set<string>();
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          seen.add(evaluateDitherPixel(0.5, x, y, 'bayer4', DITHER_PALETTES.mac1bit));
        }
      }
      expect(seen.has('#09090B')).toBe(true);
      expect(seen.has('#F8FAFC')).toBe(true);
    });
  });

  describe('Uniform packing & 16-byte alignment', () => {
    it('packs 16-byte-aligned buffers with all finite values for every look', () => {
      const buffers = [
        packSpatialGlassUniforms(spatialGlassLook({ anamorphicStreak: 0.4 }), 1.25, 75, 'agx'),
        packDitherUniforms(ditherLook({ mode: 'bayer8', palette: 'blueprint' }), 1920, 1080, 0.5, 30),
        packAsciiUniforms(asciiLook({ colorMode: 'source' }), 1920, 1080, 0.5, 30),
        packHalftoneUniforms(halftoneLook({ angle: 45 }), 1920, 1080, 0.5, 30),
        packPixelUniforms(pixelLook({ palette: 'amberP3', crt: true }), 1920, 1080, 0.5, 30),
        packMacroScreenUniforms(macroScreenLook({ glitch: 0.85, ambientTear: 0.2 }), 1920, 1080, 1.5, 90, 'agx'),
      ];

      for (const buf of buffers) {
        expect(buf).toBeInstanceOf(Float32Array);
        expect(buf.byteLength % 16).toBe(0);
        expect(buf.length % 4).toBe(0);
        for (let i = 0; i < buf.length; i++) {
          expect(Number.isFinite(buf[i])).toBe(true);
        }
      }
    });
  });

  describe('Static WGSL lint checks', () => {
    const shaders: Array<[string, string]> = [
      ['SPATIAL_GLASS_POST_WGSL', SPATIAL_GLASS_POST_WGSL],
      ['DITHER_POST_WGSL', DITHER_POST_WGSL],
      ['ASCII_POST_WGSL', ASCII_POST_WGSL],
      ['HALFTONE_POST_WGSL', HALFTONE_POST_WGSL],
      ['PIXEL_POST_WGSL', PIXEL_POST_WGSL],
      ['MACRO_SCREEN_POST_WGSL', MACRO_SCREEN_POST_WGSL],
    ];

    it('uses only uniform textureSampleLevel (never textureSample) and valid entry points', () => {
      for (const [name, wgsl] of shaders) {
        expect(wgsl, `${name} missing @vertex`).toContain('@vertex');
        expect(wgsl, `${name} missing @fragment`).toContain('@fragment');
        expect(wgsl, `${name} must use textureSampleLevel`).toContain('textureSampleLevel(');
        expect(wgsl, `${name} must not call bare textureSample(`).not.toMatch(/\btextureSample\s*\(/);
      }
    });

    it('contains no inverted smoothstep(a, b, x) calls where literal a >= b', () => {
      const literalSmoothstepRe = /smoothstep\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,/g;
      for (const [name, wgsl] of shaders) {
        let match: RegExpExecArray | null;
        while ((match = literalSmoothstepRe.exec(wgsl)) !== null) {
          const a = parseFloat(match[1]);
          const b = parseFloat(match[2]);
          expect(a, `${name} has inverted smoothstep(${a}, ${b}, ...)`).toBeLessThan(b);
        }
      }
    });
  });

  describe('Stage integration & reactive seek(t) on Look props', () => {
    it('collects animated look props in stage.allProps() and updates them on stage.seek(t)', async () => {
      const { Stage } = await import('../src/stage.js');
      const stage = new Stage({ duration: 3, look: ditherLook({ mix: 1, cellSize: 4 }) });
      const look = stage.look as ReturnType<typeof ditherLook>;
      stage.act(({ all }) => {
        all(
          look.mix.to(0, { duration: 2, ease: 'linear' }),
          look.cellSize.to(12, { duration: 2, ease: 'linear' })
        );
      });

      stage.seek(0);
      expect(look.mix.value).toBeCloseTo(1, 5);
      expect(look.cellSize.value).toBeCloseTo(4, 5);

      stage.seek(1);
      expect(look.mix.value).toBeCloseTo(0.5, 5);
      expect(look.cellSize.value).toBeCloseTo(8, 5);

      stage.seek(2);
      expect(look.mix.value).toBeCloseTo(0, 5);
      expect(look.cellSize.value).toBeCloseTo(12, 5);
    });

    it('animates MacroScreenLook.pulseGlitch() cleanly and exposes MacroCursor oled defaults', async () => {
      const { MacroCursor } = await import('../src/blocks/macroCursor.js');
      const stage = new Stage({ duration: 4 });
      const macro = macroScreenLook({ glitch: 0, ambientTear: 0.14 });
      stage.look = macro;
      const cursor = new MacroCursor({ id: 'intro-cursor' });
      stage.add(cursor);

      expect(macro.kind).toBe('macroScreen');
      expect(macro.getProps().length).toBe(12);
      expect(cursor.oled?.enabled).toBe(true);
      expect(cursor.fillOpacity.value).toBeCloseTo(0.22);

      stage.act(({ at }) => {
        at(1.0, macro.pulseGlitch({ peak: 1.0, attack: 0.1, hold: 0.05, decay: 0.25 }));
        at(0.5, cursor.clickDip());
      });

      expect(macro.glitch.at(0.95)).toBeCloseTo(0, 4);
      expect(macro.glitch.at(1.12)).toBeCloseTo(1.0, 3);
      expect(macro.glitch.at(1.42)).toBeCloseTo(0, 2);
      expect(cursor.pressed.at(0.58)).toBeGreaterThan(0.5);
    });
  });
});
