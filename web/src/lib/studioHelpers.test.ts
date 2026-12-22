import { describe, expect, it } from 'vitest';
import {
  Node3D,
  Prop,
  Soundtrack,
  Stage,
  compileLiveSceneTs,
} from 'bebou-motion';
import { SoundtrackPlayer } from './audioSync';
import {
  aggregateSandboxPerf,
  computeDisplayFittedScale,
  computePerfMetrics,
  computeResolutionScale,
  formatOutputDimensions,
  parseFpsFlag,
  shouldSkipCappedFrame,
} from './perfStats';
import {
  extractLiveHandles,
  formatBytes,
  formatRangeSeconds,
  formatTime,
  parseStudioTimeRange,
} from './studioHelpers';
import {
  V2_TEMPLATES,
  buildBebouStageEmbedSnippet,
  getV2TemplateById,
} from './v2Templates';

describe('studioHelpers & v2Templates', () => {
  it('formats durations and byte counts cleanly', () => {
    expect(formatTime(0)).toBe('0.00s');
    expect(formatTime(11.234)).toBe('11.23s');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(2.5 * 1024 * 1024)).toBe('2.50 MB');
  });

  it('parses, clamps, and validates studio time range inputs', () => {
    expect(formatRangeSeconds(0)).toBe('0');
    expect(formatRangeSeconds(-3)).toBe('0');
    expect(formatRangeSeconds(29.5)).toBe('29.5');
    expect(formatRangeSeconds(1.23456)).toBe('1.235');

    expect(parseStudioTimeRange(7.5, '0', '7.5')).toEqual({
      ok: true,
      fromSec: 0,
      toSec: 7.5,
      durationSec: 7.5,
      isSliced: false,
    });
    expect(parseStudioTimeRange(7.5, '  ', '')).toEqual({
      ok: true,
      fromSec: 0,
      toSec: 7.5,
      durationSec: 7.5,
      isSliced: false,
    });
    expect(parseStudioTimeRange(10, '2.5', '7.5')).toEqual({
      ok: true,
      fromSec: 2.5,
      toSec: 7.5,
      durationSec: 5,
      isSliced: true,
    });
    expect(parseStudioTimeRange(10, 'abc', '5')).toEqual({
      ok: false,
      error: 'From must be a finite number of seconds.',
    });
    expect(parseStudioTimeRange(10, '0', 'NaN')).toEqual({
      ok: false,
      error: 'To must be a finite number of seconds.',
    });
    expect(parseStudioTimeRange(10, '8', '4').ok).toBe(false);
    expect(parseStudioTimeRange(10, '5', '5').ok).toBe(false);
  });

  it('extracts Node3D and numeric Prop handles for live 120 Hz studio controls', () => {
    const node = new Node3D({ id: 'hero' });
    const mix = new Prop<number>(1, 'number');
    const label = new Prop<string>('hi', 'discrete');
    const extracted = extractLiveHandles({
      hero: node,
      lookMix: mix,
      ignoredStr: label,
      ignoredPlain: { a: 1 },
    });
    expect(extracted).toHaveLength(2);
    expect(extracted[0]).toEqual({ kind: 'node', key: 'hero', node });
    expect(extracted[1]).toEqual({ kind: 'numberProp', key: 'lookMix', prop: mix });
  });

  it('compiles and runs all 13 curated v2 TypeScript templates cleanly', () => {
    expect(V2_TEMPLATES).toHaveLength(13);
    expect(V2_TEMPLATES.map((t) => t.id)).toEqual([
      'glass-materials',
      'dither-waves',
      'macro-launch',
      'dont-blink-blocks',
      'linear-command',
      'spatial-glass',
      'audio-orb',
      'gothic-castle',
      'dither-peel',
      'pixel-crt',
      'studio-ide',
      'pointer-parallax',
      'cinematic-bokeh',
    ]);
    expect(getV2TemplateById('glass-materials')?.supportsAudioDrop).toBe(true);
    expect(getV2TemplateById('dither-waves')?.supportsAudioDrop).toBe(true);
    expect(getV2TemplateById('macro-launch')?.supportsAudioDrop).toBe(true);
    expect(getV2TemplateById('dont-blink-blocks')?.supportsAudioDrop).toBe(true);
    expect(getV2TemplateById('audio-orb')?.supportsAudioDrop).toBe(true);

    for (const tpl of V2_TEMPLATES) {
      expect(getV2TemplateById(tpl.id)).toBe(tpl);
      expect(tpl.code).not.toContain('morphTo');
      const compiled = compileLiveSceneTs(tpl.code);
      expect(compiled.ok, `${tpl.id} failed TS compile`).toBe(true);
      if (!compiled.ok) continue;

      const stage = new Stage({
        width: 1280,
        height: 720,
        fps: 60,
        duration: tpl.duration,
        background: tpl.background,
      });
      const handles = compiled.sceneFn(stage);
      expect(handles && typeof handles === 'object', `${tpl.id} should return handles`).toBe(true);
      const inspected = extractLiveHandles(handles as Record<string, unknown>);
      expect(inspected.length, `${tpl.id} should expose live handles`).toBeGreaterThan(0);

      stage.seek(0);
      stage.seek(tpl.duration * 0.5);
      stage.seek(tpl.duration);
    }
  });

  it('attaches and clears Soundtracks via Stage.useSoundtrack and handles SoundtrackPlayer safely without WebAudio', () => {
    const pcm = new Float32Array(4410);
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = Math.sin((2 * Math.PI * 110 * i) / 44100) * 0.5;
    }
    const track = new Soundtrack({ left: pcm, right: pcm, sampleRate: 44100 });
    const stage = new Stage({ width: 1280, height: 720, duration: 5 });

    const attached = stage.useSoundtrack(track);
    expect(attached?.loaded).toBe(true);
    expect(attached?.track).toBe(track);
    expect(stage.getSoundtrack()).toBe(attached);

    const player = new SoundtrackPlayer();
    player.setTrack(track);
    expect(player.getTrack()).toBe(track);
    player.setMuted(true);
    expect(player.isMuted()).toBe(true);
    expect(() => player.play(0.05)).not.toThrow();
    expect(() => player.seek(0.02, true)).not.toThrow();
    expect(() => player.pause()).not.toThrow();
    expect(() => player.dispose()).not.toThrow();

    stage.useSoundtrack(null);
    expect(stage.getSoundtrack()).toBeNull();
  });

  it('builds a self-contained <BebouStage /> React embed snippet', () => {
    const snippet = buildBebouStageEmbedSnippet(V2_TEMPLATES[0].code, {
      width: 1280,
      height: 720,
      duration: 7.5,
      background: '#F5F5F7',
    });
    expect(snippet).toContain('compileLiveSceneTs');
    expect(snippet).toContain('mountBebouStage');
    expect(snippet).toContain('pauseWhenHidden: true');
    expect(snippet).toContain('export function BebouStageEmbed()');
  });

  it('computes GPU frame budget, ?fps=1 flag, FPS cap throttling, and sandbox aggregation', () => {
    expect(parseFpsFlag('?fps=1')).toBe(true);
    expect(parseFpsFlag('?foo=bar&fps=true')).toBe(true);
    expect(parseFpsFlag('?fps=0')).toBe(false);
    expect(parseFpsFlag('')).toBe(false);

    const m = computePerfMetrics(120, 0.8);
    expect(m.budgetPct).toBe(10);
    expect(m.headroomFps).toBe(1250);
    expect(m.loadLabel).toBe('Light');

    expect(shouldSkipCappedFrame(100, 108, 'native')).toBe(false);
    expect(shouldSkipCappedFrame(100, 108, 60)).toBe(true);
    expect(shouldSkipCappedFrame(100, 117, 60)).toBe(false);
    expect(shouldSkipCappedFrame(100, 120, 30)).toBe(true);

    const agg = aggregateSandboxPerf(
      {
        a: { displayFps: 120, renderMs: 0.7, budgetPct: 8, headroomFps: 1429, active: true, gpuActive: true },
        b: { displayFps: 120, renderMs: 0.5, budgetPct: 6, headroomFps: 2000, active: true, gpuActive: true },
        c: { displayFps: 0, renderMs: 0, budgetPct: 0, headroomFps: 0, active: false, gpuActive: true },
      },
      8
    );
    expect(agg.activeCount).toBe(2);
    expect(agg.idleCount).toBe(6);
    expect(agg.totalRenderMs).toBe(1.2);
    expect(agg.loadLabel).toBe('Light');

    expect(computeResolutionScale(540, '1080p')).toBe(2);
    expect(computeResolutionScale(540, '4k')).toBe(4);
    expect(computeResolutionScale(720, '720p')).toBe(1);
    expect(formatOutputDimensions(960, 540, '1080p')).toBe('1920×1080');
    expect(formatOutputDimensions(1280, 720, '4k')).toBe('3840×2160');

    const inlineFit = computeDisplayFittedScale(540, '4k', { cssHeight: 340, dpr: 2, isFullscreen: false });
    expect(inlineFit.fitted).toBe(true);
    expect(inlineFit.outputHeight).toBe(680);
    const fsFit = computeDisplayFittedScale(540, '4k', { cssHeight: 340, dpr: 2, isFullscreen: true });
    expect(fsFit.fitted).toBe(false);
    expect(fsFit.outputHeight).toBe(2160);
  });
});
