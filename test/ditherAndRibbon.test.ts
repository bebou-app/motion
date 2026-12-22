import { describe, expect, it, vi } from 'vitest';
import {
  compileLiveSceneTs,
  DITHER_WAVE_CARD_WGSL,
  DITHER_WAVE_PALETTES,
  DITHER_WAVE_UNIFORM_BYTES,
  DITHER_WAVE_UNIFORM_FLOATS,
  DitherWaveCard,
  GpuStage3D,
  LIGHT_RIBBON_3D_WGSL,
  LIGHT_RIBBON_MODE_INDEX,
  LIGHT_RIBBON_UNIFORM_BYTES,
  LIGHT_RIBBON_UNIFORM_FLOATS,
  LightRibbon3D,
  mat4Multiply,
  packDitherWaveUniforms,
  packLightRibbonUniforms,
  Prop,
  resolveDitherWaveOrigin,
  resolveDitherWavePalette,
  resolveDitherWavePhase,
  srgbChannelToLinear,
  Stage,
  type HtmlLayer,
  type RenderAssetSource,
} from '../src/index.js';

function createMockCtx(): CanvasRenderingContext2D {
  const grad = { addColorStop: vi.fn() };
  return {
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    rect: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arcTo: vi.fn(),
    arc: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    drawImage: vi.fn(),
    createLinearGradient: vi.fn(() => grad),
    createRadialGradient: vi.fn(() => grad),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
  } as unknown as CanvasRenderingContext2D;
}

function createMockCanvas(width = 1280, height = 720): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const ctx = createMockCtx();
  const canvas = {
    width,
    height,
    getContext: vi.fn((kind: string) => (kind === '2d' ? ctx : null)),
  } as unknown as HTMLCanvasElement;
  return { canvas, ctx };
}

function createFakeBitmap(width: number, height: number): ImageBitmap & { close: ReturnType<typeof vi.fn> } {
  return {
    width,
    height,
    close: vi.fn(),
  } as unknown as ImageBitmap & { close: ReturnType<typeof vi.fn> };
}

describe('DitherWaveCard', () => {
  it('resolves modulo-2 ping-pong phases cleanly with zero-artifact integer rest states', () => {
    expect(resolveDitherWavePhase(0)).toEqual({
      curFace: 'before',
      nextFace: 'after',
      frac: 0,
      atRest: true,
      restFace: 'before',
    });
    expect(resolveDitherWavePhase(0.0004).atRest).toBe(true);
    expect(resolveDitherWavePhase(0.0004).restFace).toBe('before');

    const midFwd = resolveDitherWavePhase(0.45);
    expect(midFwd.atRest).toBe(false);
    expect(midFwd.curFace).toBe('before');
    expect(midFwd.nextFace).toBe('after');
    expect(midFwd.frac).toBeCloseTo(0.45, 5);

    expect(resolveDitherWavePhase(0.9995)).toEqual({
      curFace: 'after',
      nextFace: 'before',
      frac: 0,
      atRest: true,
      restFace: 'after',
    });
    expect(resolveDitherWavePhase(1.0).atRest).toBe(true);
    expect(resolveDitherWavePhase(1.0).restFace).toBe('after');
    expect(resolveDitherWavePhase(1.0005).atRest).toBe(true);
    expect(resolveDitherWavePhase(1.0005).restFace).toBe('after');

    const midRev = resolveDitherWavePhase(1.55);
    expect(midRev.atRest).toBe(false);
    expect(midRev.curFace).toBe('after');
    expect(midRev.nextFace).toBe('before');
    expect(midRev.frac).toBeCloseTo(0.55, 5);

    expect(resolveDitherWavePhase(1.9996).atRest).toBe(true);
    expect(resolveDitherWavePhase(1.9996).restFace).toBe('before');
    expect(resolveDitherWavePhase(2.0).atRest).toBe(true);
    expect(resolveDitherWavePhase(2.0).restFace).toBe('before');

    const cycle2 = resolveDitherWavePhase(2.35);
    expect(cycle2.atRest).toBe(false);
    expect(cycle2.curFace).toBe('before');
    expect(cycle2.nextFace).toBe('after');
    expect(cycle2.frac).toBeCloseTo(0.35, 5);
  });

  it('resolves wave origins and 5-stop palettes accurately', () => {
    expect(resolveDitherWaveOrigin('bottom')).toEqual({ x: 0.5, y: 1.05, mode: 0 });
    expect(resolveDitherWaveOrigin('top')).toEqual({ x: 0.5, y: -0.05, mode: 1 });
    expect(resolveDitherWaveOrigin('left')).toEqual({ x: -0.05, y: 0.5, mode: 2 });
    expect(resolveDitherWaveOrigin('right')).toEqual({ x: 1.05, y: 0.5, mode: 3 });
    expect(resolveDitherWaveOrigin('center')).toEqual({ x: 0.5, y: 0.5, mode: 4 });
    expect(resolveDitherWaveOrigin([0.2, 0.85])).toEqual({ x: 0.2, y: 0.85, mode: 4 });

    expect(resolveDitherWavePalette('iridescent')).toEqual([...DITHER_WAVE_PALETTES.iridescent]);
    expect(resolveDitherWavePalette('bebou')).toEqual([...DITHER_WAVE_PALETTES.bebou]);
    expect(resolveDitherWavePalette('cobalt')).toEqual([...DITHER_WAVE_PALETTES.cobalt]);
    expect(resolveDitherWavePalette('nothing')).toEqual([...DITHER_WAVE_PALETTES.nothing]);
    expect(resolveDitherWavePalette(['#FF0000'])).toEqual([
      '#FF0000',
      '#FF0000',
      '#FF0000',
      '#FF0000',
      '#FF0000',
    ]);
    expect(resolveDitherWavePalette(['#000000', '#FFFFFF'])).toHaveLength(5);
    expect(resolveDitherWavePalette([])).toEqual([...DITHER_WAVE_PALETTES.iridescent]);
  });

  it('registers reactive props, supports Prop passthrough, and animates ping-pong wave() / waveTo()', () => {
    const customChromatic = new Prop<number>(1.35, 'number');
    const stage = new Stage({ width: 1920, height: 1080, fps: 60 });
    const card = new DitherWaveCard({
      beforeHtml: '<div>Before</div>',
      afterHtml: '<div>After</div>',
      width: 460,
      height: 540,
      cornerRadius: 28,
      chromatic: customChromatic,
      origin: 'bottom',
      palette: 'iridescent',
    });
    stage.add(card);

    expect(card.type).toBe('ditherWaveCard');
    expect(card.dpr).toBe(2);
    expect(card.cornerRadius).toBe(28);
    expect(card.progress.initial).toBe(0);
    expect(card.waveWidth.initial).toBeCloseTo(0.38, 4);
    expect(card.dotSize.initial).toBeCloseTo(4.5, 4);
    expect(card.chromatic).toBe(customChromatic);
    expect(card.rimShimmer.initial).toBeCloseTo(1.0, 4);

    const props = card.getProps();
    expect(props).toContain(card.progress);
    expect(props).toContain(card.waveWidth);
    expect(props).toContain(card.dotSize);
    expect(props).toContain(card.chromatic);
    expect(props).toContain(card.rimShimmer);

    stage.act(({ chain, wait }) => {
      chain(
        card.wave({ from: 0, to: 1, duration: 1.0, ease: 'linear' }),
        wait(0.5),
        card.waveTo(2, { duration: 1.0, ease: 'linear' })
      );
    });

    expect(card.progress.at(0)).toBeCloseTo(0, 4);
    expect(card.progress.at(0.5)).toBeCloseTo(0.5, 4);
    expect(card.progress.at(1.0)).toBeCloseTo(1.0, 4);
    expect(card.progress.at(1.25)).toBeCloseTo(1.0, 4);
    expect(card.progress.at(2.0)).toBeCloseTo(1.5, 4);
    expect(card.progress.at(2.5)).toBeCloseTo(2.0, 4);
  });

  it('pre-rasterizes both before and after faces during prepare() with LRU caching and clean dispose()', async () => {
    const bitmaps: Array<ImageBitmap & { close: ReturnType<typeof vi.fn> }> = [];
    const rasterizer = vi.fn(async (layer: HtmlLayer, dpr: number): Promise<RenderAssetSource> => {
      const bmp = createFakeBitmap(layer.width * dpr, layer.height * dpr);
      bitmaps.push(bmp);
      return bmp;
    });

    const card = new DitherWaveCard({
      id: 'dw-cache-test',
      width: 400,
      height: 500,
      dpr: 2,
      beforeHtml: (t) => `<div>Before ${t < 1 ? 'A' : 'A2'}</div>`,
      afterHtml: '<div>After Static</div>',
      rasterizer,
    });

    await card.prepare(0);
    expect(rasterizer).toHaveBeenCalledTimes(2);
    expect(card.getBeforeTextureSource(0)).toBe(bitmaps[0]);
    expect(card.getAfterTextureSource(0)).toBe(bitmaps[1]);

    // Same content hash -> 0 extra rasterizations
    await card.prepare(0.5);
    expect(rasterizer).toHaveBeenCalledTimes(2);

    // Changing only beforeHtml re-rasterizes only before
    await card.prepare(1.2);
    expect(rasterizer).toHaveBeenCalledTimes(3);
    expect(card.getBeforeTextureSource(1.2)).toBe(bitmaps[2]);
    expect(card.getAfterTextureSource(1.2)).toBe(bitmaps[1]);

    card.dispose();
    for (const bmp of bitmaps) {
      expect(bmp.close).toHaveBeenCalledTimes(1);
    }
    expect(card.getBeforeTextureSource(0)).toBeNull();
    expect(card.getAfterTextureSource(0)).toBeNull();
  });

  it('packs 208-byte 16-byte-aligned uniforms and validates WGSL entry points and strict uniformity', () => {
    const stage = new Stage({ width: 1920, height: 1080, fps: 60 });
    const card = new DitherWaveCard({
      beforeHtml: '<div>A</div>',
      afterHtml: '<div>B</div>',
      width: 480,
      height: 600,
      cornerRadius: 24,
      progress: 1.4,
      waveWidth: 0.42,
      dotSize: 5.0,
      chromatic: 1.2,
      rimShimmer: 0.9,
      origin: 'bottom',
      palette: 'iridescent',
    });
    stage.add(card);

    const VP = stage.camera.getViewProjectionMatrix(16 / 9, 0);
    const currMVP = mat4Multiply(VP, card.getWorldMatrix(0));
    const packed = packDitherWaveUniforms({
      node: card,
      currMVP,
      time: 1.25,
      frameIndex: 75,
    });

    expect(DITHER_WAVE_UNIFORM_FLOATS).toBe(52);
    expect(DITHER_WAVE_UNIFORM_BYTES).toBe(208);
    expect(DITHER_WAVE_UNIFORM_BYTES % 16).toBe(0);
    expect(packed.byteLength).toBe(DITHER_WAVE_UNIFORM_BYTES);
    for (let i = 0; i < packed.length; i++) {
      expect(Number.isFinite(packed[i])).toBe(true);
    }

    expect(packed[16]).toBeCloseTo(240, 3); // halfW
    expect(packed[17]).toBeCloseTo(300, 3); // halfH
    expect(packed[18]).toBeCloseTo(24, 3); // cornerRadius
    expect(packed[19]).toBeCloseTo(1, 4); // opacity
    expect(packed[20]).toBeCloseTo(1.4, 4); // progress preserved for modulo-2 ping-pong
    expect(packed[21]).toBeCloseTo(0.42, 4); // waveWidth
    expect(packed[22]).toBeCloseTo(5.0, 4); // dotSize
    expect(packed[23]).toBeCloseTo(1.2, 4); // chromatic
    expect(packed[24]).toBeCloseTo(0.9, 4); // rimShimmer
    expect(packed[25]).toBeCloseTo(0.5, 4); // originX
    expect(packed[26]).toBeCloseTo(1.05, 4); // originY
    expect(packed[27]).toBe(0); // originMode = bottom
    expect(packed[28]).toBeCloseTo(1.25, 4); // time
    expect(packed[30]).toBe(75); // frameIndex
    // First iridescent stop #7C3AED -> sRGB(0x7c/255, 0x3a/255, 0xed/255) converted to linear
    expect(packed[32]).toBeCloseTo(srgbChannelToLinear(0x7c / 255), 4);
    expect(packed[33]).toBeCloseTo(srgbChannelToLinear(0x3a / 255), 4);
    expect(packed[34]).toBeCloseTo(srgbChannelToLinear(0xed / 255), 4);

    // WGSL contract checks
    expect(DITHER_WAVE_CARD_WGSL).toContain('fn vs_dither_wave');
    expect(DITHER_WAVE_CARD_WGSL).toContain('fn fs_dither_wave');
    expect(DITHER_WAVE_CARD_WGSL).toContain('@binding(0) var samp');
    expect(DITHER_WAVE_CARD_WGSL).toContain('@binding(1) var beforeTex');
    expect(DITHER_WAVE_CARD_WGSL).toContain('@binding(2) var afterTex');
    expect(DITHER_WAVE_CARD_WGSL).toContain('@binding(3) var<uniform> u');
    expect(DITHER_WAVE_CARD_WGSL).toContain('fn sdRoundedBoxDW');
    expect(DITHER_WAVE_CARD_WGSL).toContain('fn bayer4DW');
    expect(DITHER_WAVE_CARD_WGSL).toContain('fn srgbToLinDW');
    expect(DITHER_WAVE_CARD_WGSL).toContain('textureSampleLevel');
    expect(DITHER_WAVE_CARD_WGSL).not.toMatch(/\btextureSample\s*\(/);
  });
});

describe('LightRibbon3D', () => {
  it('constructs with defaults, registers reactive props, packs 160-byte uniforms, and validates WGSL', () => {
    const customSpread = new Prop<number>(1.4, 'number');
    const stage = new Stage({ width: 1920, height: 1080, fps: 60 });
    const silk = new LightRibbon3D({ spread: customSpread });
    const flare = new LightRibbon3D({ mode: 'flare', intensity: 1.35, speed: 0.25 });
    const aurora = new LightRibbon3D({ mode: 'aurora', twist: 1.6 });
    stage.add(silk, flare, aurora);

    expect(silk.type).toBe('lightRibbon3d');
    expect(silk.mode).toBe('silk');
    expect(silk.primaryColor).toBe('#1D4ED8');
    expect(silk.secondaryColor).toBe('#091B4A');
    expect(silk.accentColor).toBe('#60A5FA');
    expect(silk.speed).toBeCloseTo(0.45, 4);
    expect(silk.castShadow).toBe(false);
    expect(silk.spread).toBe(customSpread);

    const props = silk.getProps();
    expect(props).toContain(silk.phase);
    expect(props).toContain(silk.intensity);
    expect(props).toContain(silk.twist);
    expect(props).toContain(silk.spread);

    stage.act(({ all }) => {
      all(
        silk.phase.to(3.14, { duration: 2, ease: 'linear' }),
        silk.intensity.to(1.8, { duration: 2, ease: 'linear' }),
        silk.twist.to(2.0, { duration: 2, ease: 'linear' })
      );
    });
    expect(silk.phase.at(1)).toBeCloseTo(1.57, 3);
    expect(silk.intensity.at(1)).toBeCloseTo(1.4, 3);
    expect(silk.twist.at(1)).toBeCloseTo(1.5, 3);

    const VP = stage.camera.getViewProjectionMatrix(16 / 9, 1);
    const packedSilk = packLightRibbonUniforms({
      node: silk,
      currMVP: mat4Multiply(VP, silk.getWorldMatrix(1)),
      time: 1,
      frameIndex: 60,
    });
    const packedFlare = packLightRibbonUniforms({
      node: flare,
      currMVP: mat4Multiply(VP, flare.getWorldMatrix(1)),
      time: 1,
    });
    const packedAurora = packLightRibbonUniforms({
      node: aurora,
      currMVP: mat4Multiply(VP, aurora.getWorldMatrix(1)),
      time: 1,
    });

    expect(LIGHT_RIBBON_UNIFORM_FLOATS).toBe(40);
    expect(LIGHT_RIBBON_UNIFORM_BYTES).toBe(160);
    expect(LIGHT_RIBBON_UNIFORM_BYTES % 16).toBe(0);
    expect(packedSilk.byteLength).toBe(160);
    for (let i = 0; i < packedSilk.length; i++) {
      expect(Number.isFinite(packedSilk[i])).toBe(true);
    }

    expect(packedSilk[20]).toBe(LIGHT_RIBBON_MODE_INDEX.silk);
    expect(packedFlare[20]).toBe(LIGHT_RIBBON_MODE_INDEX.flare);
    expect(packedAurora[20]).toBe(LIGHT_RIBBON_MODE_INDEX.aurora);
    expect(packedSilk[21]).toBeCloseTo(1.57, 3); // phase
    expect(packedSilk[22]).toBeCloseTo(1.4, 3); // intensity
    expect(packedSilk[23]).toBeCloseTo(1.5, 3); // twist
    expect(packedSilk[24]).toBeCloseTo(1.4, 3); // spread
    expect(packedSilk[25]).toBeCloseTo(1.0, 4); // time
    expect(packedSilk[26]).toBeCloseTo(0.45, 4); // speed
    expect(packedSilk[27]).toBe(60); // frameIndex
    // Primary cobalt #1D4ED8 -> Linear RGB
    expect(packedSilk[28]).toBeCloseTo(srgbChannelToLinear(0x1d / 255), 4);
    expect(packedSilk[29]).toBeCloseTo(srgbChannelToLinear(0x4e / 255), 4);
    expect(packedSilk[30]).toBeCloseTo(srgbChannelToLinear(0xd8 / 255), 4);

    // WGSL contract checks (100% analytical, IGN de-banding, zero textures)
    expect(LIGHT_RIBBON_3D_WGSL).toContain('fn vs_light_ribbon');
    expect(LIGHT_RIBBON_3D_WGSL).toContain('fn fs_light_ribbon');
    expect(LIGHT_RIBBON_3D_WGSL).toContain('fn ignRibbon');
    expect(LIGHT_RIBBON_3D_WGSL).toContain('fn evalSilkSheet');
    expect(LIGHT_RIBBON_3D_WGSL).not.toMatch(/\btexture_2d\b/);
    expect(LIGHT_RIBBON_3D_WGSL).not.toMatch(/\btextureSample/);
  });
});

describe('GpuStage3D Canvas 2D fallback & compileLiveSceneTs integration', () => {
  it('renders DitherWaveCard and LightRibbon3D (silk, flare, aurora) cleanly via GpuStage3D Canvas 2D fallback', async () => {
    const { canvas, ctx } = createMockCanvas(1280, 720);
    const renderer = await GpuStage3D.create(canvas, {
      width: 1280,
      height: 720,
      dpr: 1,
      preferWebGPU: false,
    });
    expect(renderer.usedWebGPU).toBe(false);

    const beforeBmp = createFakeBitmap(960, 1120);
    const afterBmp = createFakeBitmap(960, 1120);
    const rasterizer = vi.fn(async (layer: HtmlLayer) =>
      layer.id.endsWith('-before') ? beforeBmp : afterBmp
    );

    const stage = new Stage({ width: 1280, height: 720, fps: 60, background: '#050814' });
    const silk = new LightRibbon3D({ mode: 'silk', z: -260 });
    const flare = new LightRibbon3D({ mode: 'flare', z: -200 });
    const aurora = new LightRibbon3D({ mode: 'aurora', z: -240 });
    const card = new DitherWaveCard({
      beforeHtml: '<div>State A</div>',
      afterHtml: '<div>State B</div>',
      width: 480,
      height: 560,
      rasterizer,
    });
    stage.add(silk, aurora, flare, card);
    stage.act(({ chain }) => {
      chain(
        card.wave({ from: 0, to: 1, duration: 1, ease: 'linear' }),
        card.waveTo(2, { duration: 1, ease: 'linear' })
      );
    });

    await renderer.prepareFrame(stage, 0);
    expect(rasterizer).toHaveBeenCalledTimes(2);

    // Rest state (progress = 0 -> before)
    renderer.render(stage, 0);
    expect(ctx.drawImage).toHaveBeenCalledWith(beforeBmp, 0, 0, expect.any(Number), expect.any(Number));

    // Active forward wave (progress = 0.5)
    (ctx.drawImage as ReturnType<typeof vi.fn>).mockClear();
    renderer.render(stage, 0.5);
    expect(ctx.drawImage).toHaveBeenCalledWith(beforeBmp, 0, 0, expect.any(Number), expect.any(Number));
    expect(ctx.drawImage).toHaveBeenCalledWith(afterBmp, 0, 0, expect.any(Number), expect.any(Number));
    expect(ctx.arc).toHaveBeenCalled();
    expect(ctx.stroke).toHaveBeenCalled();

    // Rest state (progress = 1.0 -> after)
    (ctx.drawImage as ReturnType<typeof vi.fn>).mockClear();
    renderer.render(stage, 1.0);
    expect(ctx.drawImage).toHaveBeenCalledWith(afterBmp, 0, 0, expect.any(Number), expect.any(Number));

    // Active ping-pong return wave (progress = 1.5 -> after to before)
    (ctx.drawImage as ReturnType<typeof vi.fn>).mockClear();
    renderer.render(stage, 1.5);
    expect(ctx.drawImage).toHaveBeenCalledWith(afterBmp, 0, 0, expect.any(Number), expect.any(Number));
    expect(ctx.drawImage).toHaveBeenCalledWith(beforeBmp, 0, 0, expect.any(Number), expect.any(Number));

    renderer.dispose();
    card.dispose();
  });

  it('injects DitherWaveCard and LightRibbon3D into compileLiveSceneTs scope with zero imports', () => {
    const source = `
      export default function(stage: Stage) {
        const ribbon = new LightRibbon3D({
          mode: 'silk',
          primaryColor: '#1D4ED8',
          secondaryColor: '#091B4A',
          accentColor: '#60A5FA',
          z: -240,
        });
        const flare = new LightRibbon3D({ mode: 'flare', intensity: 1.2, z: -180 });
        const card = new DitherWaveCard({
          beforeHtml: '<div class="card">Before</div>',
          afterHtml: '<div class="card">After</div>',
          cornerRadius: 24,
          origin: 'bottom',
          palette: 'iridescent',
        });

        stage.add(ribbon, flare, card);
        stage.act(({ chain, wait }) => {
          chain(
            card.wave({ duration: 1.2 }),
            wait(0.6),
            card.waveTo(2, { duration: 1.2 })
          );
        });

        return { card, ribbon, flare };
      }
    `;

    const compiled = compileLiveSceneTs(source);
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;

    const stage = new Stage({ width: 1920, height: 1080, fps: 60 });
    const handles = compiled.sceneFn(stage) as {
      card: DitherWaveCard;
      ribbon: LightRibbon3D;
      flare: LightRibbon3D;
    };
    expect(handles.card).toBeInstanceOf(DitherWaveCard);
    expect(handles.ribbon).toBeInstanceOf(LightRibbon3D);
    expect(handles.flare).toBeInstanceOf(LightRibbon3D);
    expect(stage.getCompiledDuration()).toBeCloseTo(3.0, 3);

    stage.seek(0.6);
    expect(handles.card.progress.value).toBeGreaterThan(0.1);
    expect(handles.card.progress.value).toBeLessThan(0.9);
    stage.seek(3.0);
    expect(handles.card.progress.value).toBeCloseTo(2.0, 4);
  });
});
