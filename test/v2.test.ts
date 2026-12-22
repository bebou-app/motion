import { describe, expect, it } from 'vitest';
import { htmlLayerCacheKey } from '../src/htmlRaster.js';
import { measurePixelBitmapText } from '../src/pixelFont.js';
import type { HtmlLayer, MotionScene } from '../src/types.js';
import {
  ALL_SHADER_PRESETS,
  parseShaderPresetSpec,
  resolveSceneShaderAtTime,
  resolveShaderPreset,
} from '../src/webgpu.js';

describe('Core WebGPU shader presets, HTML cache keys, and pixel bitmap font', () => {
  it('exposes the 4 lean core presets (clean, studio, cinema, crt16)', () => {
    expect(ALL_SHADER_PRESETS).toEqual(['clean', 'studio', 'cinema', 'crt16']);
  });

  it('builds stable cache keys for html layers', () => {
    const layer: HtmlLayer = {
      id: 'card-1',
      type: 'html',
      width: 600,
      height: 300,
      html: '<div>Test</div>',
      css: '.a { color: red; }',
    };
    expect(htmlLayerCacheKey(layer)).toContain('__html__:card-1:600x300@2');
  });

  it('combines core shader presets non-destructively and resolves timeline shaderCues', () => {
    const combined = resolveShaderPreset({ presets: ['cinema', 'crt16'] });
    expect(combined.presets).toEqual(['cinema', 'crt16']);
    expect(combined.bokehShape).toBe('hex');
    expect(combined.scanlines).toBeGreaterThan(0.6);
    expect(combined.crtMask).toBeGreaterThan(0.6);

    const overridden = resolveShaderPreset({ presets: ['cinema', 'crt16'], scanlines: 0.25 });
    expect(overridden.scanlines).toBeCloseTo(0.25, 3);

    expect(parseShaderPresetSpec('cinema+crt16')).toEqual({
      preset: 'cinema',
      presets: ['cinema', 'crt16'],
    });
    expect(parseShaderPresetSpec('clean,studio,cinema').presets).toEqual([
      'clean',
      'studio',
      'cinema',
    ]);

    const scene: MotionScene = {
      id: 'cue-scene',
      title: 'Cue Scene',
      width: 1280,
      height: 720,
      fps: 60,
      duration: 6,
      background: '#F5F5F7',
      shader: { preset: 'clean' },
      shaderCues: [
        { start: 0, preset: 'clean' },
        { start: 2, preset: 'cinema', fade: 0.5, background: '#09090B' },
        { start: 4, presets: ['cinema', 'crt16'] },
      ],
      layers: [],
    };

    expect(resolveSceneShaderAtTime(scene, 1.0).shader.preset).toBe('clean');
    expect(resolveSceneShaderAtTime(scene, 3.0).shader.preset).toBe('cinema');
    expect(resolveSceneShaderAtTime(scene, 3.0).background).toBe('#09090B');
    expect(resolveSceneShaderAtTime(scene, 4.5).shader.presets).toEqual(['cinema', 'crt16']);
  });

  it('measures built-in 7x7 pixel bitmap font deterministically', () => {
    const wShort = measurePixelBitmapText('CRT', 24, 1);
    const wLong = measurePixelBitmapText('CRT PHOSPHOR DISPLAY', 24, 1);
    expect(wShort).toBeGreaterThan(40);
    expect(wLong).toBeGreaterThan(wShort * 4);
  });
});
