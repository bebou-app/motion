import { describe, expect, it } from 'vitest';
import {
  applyMidtonePreservingToneMap,
  computeHtmlPeakDpr,
  countLeadingGpuLightingLayers,
  evalCamera,
  isAnalyticalGpuLightingLayer,
  isGpuFieldLayer,
  linearChannelToSrgb,
  measureLayerLocalBounds,
  needsGpuLayerPass,
  parseHexRgb01,
  perceptualLinearAlpha,
  renderScene2D,
  resolveSceneShaderAtTime,
  resolveShaderPreset,
  srgbChannelToLinear,
} from '../src/index.js';
import { measurePixelBitmapText } from '../src/pixelFont.js';
import type { HtmlLayer, MotionScene } from '../src/types.js';

function createMockCtx() {
  const calls: string[] = [];
  const grad = { addColorStop: () => {} };
  const ctx: Record<string, unknown> = {
    save: () => calls.push('save'),
    restore: () => calls.push('restore'),
    setTransform: () => {},
    translate: () => calls.push('translate'),
    rotate: () => calls.push('rotate'),
    scale: (sx: number, sy: number) => calls.push(`scale:${sx.toFixed(2)},${sy.toFixed(2)}`),
    beginPath: () => {},
    closePath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    quadraticCurveTo: () => {},
    bezierCurveTo: () => {},
    arc: () => calls.push('arc'),
    rect: () => {},
    roundRect: () => calls.push('roundRect'),
    clip: () => calls.push('clip'),
    fill: () => calls.push('fill'),
    stroke: () => calls.push('stroke'),
    fillRect: () => calls.push('fillRect'),
    clearRect: () => {},
    fillText: (text: string) => calls.push(`text:${text}`),
    measureText: (text: string) => ({ width: text.length * 10 }),
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    font: '16px sans-serif',
    textBaseline: 'top',
    textAlign: 'left',
    filter: 'none',
    shadowBlur: 0,
    shadowColor: 'transparent',
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

describe('HDR pipeline, Dual-Kawase bloom, AgX/ACES, 3D FieldLayer, 2.5D DoF, Curl-FBM, blurMask & HiDPI HTML', () => {
  it('enforces the midtone-preserving AgX / ACES highlight rolloff invariant for SDR UI colors and HDR peaks', () => {
    // 1. Light-mode Apple-Bento colors (<= 1.0) MUST remain bit-faithful (never dulled to gray 0.81!)
    const sdrHexes = ['#FFFFFF', '#F5F5F7', '#EBEBF0', '#1D1D1F', '#FFD23F', '#2B1A10', '#22C55E', '#D3336A'];
    for (const hex of sdrHexes) {
      const [sr, sg, sb] = parseHexRgb01(hex);
      const lr = srgbChannelToLinear(sr);
      const lg = srgbChannelToLinear(sg);
      const lb = srgbChannelToLinear(sb);

      for (const mode of ['none', 'agx', 'aces'] as const) {
        const [tr, tg, tb] = applyMidtonePreservingToneMap(lr, lg, lb, mode);
        expect(linearChannelToSrgb(tr)).toBeCloseTo(sr, 5);
        expect(linearChannelToSrgb(tg)).toBeCloseTo(sg, 5);
        expect(linearChannelToSrgb(tb)).toBeCloseTo(sb, 5);
      }
    }

    // 2. HDR emissive peaks (> 1.0) roll smoothly & monotonically toward luminous desaturated white
    // while keeping rich colored skirts at moderate HDR intensities
    const agxSkirt = applyMidtonePreservingToneMap(0.05, 1.5, 0.15, 'agx');
    const agxCore = applyMidtonePreservingToneMap(0.05, 4.0, 0.15, 'agx');
    const agxHot = applyMidtonePreservingToneMap(0.05, 9.0, 0.15, 'agx');

    // Green stays peak channel, red/blue rise smoothly with intensity (path-to-white)
    expect(agxSkirt[1]).toBeCloseTo(1.0, 3);
    expect(agxCore[1]).toBeCloseTo(1.0, 3);
    expect(agxHot[1]).toBeCloseTo(1.0, 3);
    expect(agxSkirt[0]).toBeLessThan(agxCore[0]);
    expect(agxCore[0]).toBeLessThan(agxHot[0]);
    expect(agxHot[0]).toBeGreaterThan(0.95);
    expect(agxHot[2]).toBeGreaterThan(0.95);
    // Skirt retains vivid green saturation
    expect(agxSkirt[1] - agxSkirt[0]).toBeGreaterThan(0.5);

    // ACES also rolls smoothly toward luminous peak with its distinct AP1 chromaticity path
    const acesCore = applyMidtonePreservingToneMap(0.05, 4.0, 0.15, 'aces');
    expect(acesCore[1]).toBeGreaterThan(0.98);
    expect(acesCore[0]).toBeGreaterThan(0.6);
    expect(acesCore[0]).not.toBeCloseTo(agxCore[0], 3);
  });

  it('interpolates camera focusDistance & aperture smoothly and resolves HDR shader defaults', () => {
    const scene: MotionScene = {
      id: 'cam-dof-test',
      title: 'Camera DoF',
      width: 1280,
      height: 720,
      fps: 60,
      duration: 4,
      background: '#000000',
      shader: { preset: 'studio', hdr: false },
      camera: [
        { t: 0, x: 640, y: 360, zoom: 1, focusDistance: -300, aperture: 0.2 },
        { t: 2, x: 640, y: 360, zoom: 1.4, focusDistance: 300, aperture: 1.2, easing: 'linear' },
      ],
      layers: [],
    };

    const camMid = evalCamera(scene, 1.0);
    expect(camMid.focusDistance).toBeCloseTo(0, 3);
    expect(camMid.aperture).toBeCloseTo(0.7, 3);

    const defaultCam = evalCamera({ ...scene, camera: undefined }, 1.0);
    expect(defaultCam.focusDistance).toBe(0);
    expect(defaultCam.aperture).toBe(0);

    // Explicit hdr = false turns default toneMap to 'none'
    const sdrResolved = resolveShaderPreset({ preset: 'studio', hdr: false });
    expect(sdrResolved.hdr).toBe(false);
    expect(sdrResolved.toneMap).toBe('none');

    // Default HDR enabled uses AgX with 0.94 threshold (protecting light #F5F5F7 surfaces) and 1.0 bloomRadius
    const hdrResolved = resolveShaderPreset({ preset: 'cinema' });
    expect(hdrResolved.hdr).toBe(true);
    expect(hdrResolved.toneMap).toBe('agx');
    expect(hdrResolved.bloomThreshold).toBeCloseTo(0.94, 4);
    expect(hdrResolved.bloomRadius).toBeCloseTo(1.0, 4);

    // Shader cue crossfade smoothly interpolates bloomThreshold & bloomRadius
    const cueScene: MotionScene = {
      ...scene,
      shader: { preset: 'clean', bloomThreshold: 0.9, bloomRadius: 0.8 },
      shaderCues: [{ start: 1.0, preset: 'cinema', bloomThreshold: 0.5, bloomRadius: 1.6, fade: 1.0 }],
    };
    const midCue = resolveSceneShaderAtTime(cueScene, 1.5);
    expect(midCue.shader.bloomThreshold).toBeCloseTo(0.7, 3);
    expect(midCue.shader.bloomRadius).toBeCloseTo(1.2, 3);
  });

  it('computes dynamic scale-aware HiDPI DPR for HtmlLayers with 4096px texture cap and explicit dpr pinning', () => {
    const baseScene: MotionScene = {
      id: 'hidpi-test',
      title: 'HiDPI Test',
      width: 1280,
      height: 720,
      fps: 60,
      duration: 4,
      background: '#FFFFFF',
      camera: [
        { t: 0, x: 640, y: 360, zoom: 1.0 },
        { t: 2, x: 640, y: 360, zoom: 1.8 },
      ],
      layers: [],
    };

    const normalHtml: HtmlLayer = { id: 'h1', type: 'html', width: 400, height: 260, html: '<div>Hi</div>' };
    // Camera zooms to 1.8x -> ceil(1.8 * 2) = 4
    expect(computeHtmlPeakDpr(baseScene, normalHtml, 1)).toBe(4);

    // Without camera zoom and 1x scale -> stays at crisp 2x
    const staticScene: MotionScene = { ...baseScene, camera: [{ t: 0, x: 640, y: 360, zoom: 1.0 }] };
    expect(computeHtmlPeakDpr(staticScene, normalHtml, 1)).toBe(2);

    // Keyframe scale up to 1.4x -> ceil(1.4 * 2) = 3
    const zoomedHtml: HtmlLayer = {
      ...normalHtml,
      scale: [
        { t: 0, value: 0.9 },
        { t: 1.5, value: 1.4 },
      ],
    };
    expect(computeHtmlPeakDpr(staticScene, zoomedHtml, 1)).toBe(3);

    // Ancestor GroupLayer peak scale 1.8x pushes DPR to 4
    expect(computeHtmlPeakDpr(staticScene, normalHtml, 1.8)).toBe(4);

    // Fixed HUD HtmlLayer ignores camera zoom
    const hudHtml: HtmlLayer = { ...normalHtml, fixed: true };
    expect(computeHtmlPeakDpr(baseScene, hudHtml, 1)).toBe(2);

    // Explicit layer.dpr overrides dynamic calculation
    const pinnedHtml: HtmlLayer = { ...zoomedHtml, dpr: 2 };
    expect(computeHtmlPeakDpr(baseScene, pinnedHtml, 2)).toBe(2);

    // Huge HTML card is safely capped so max texture dimension <= 4096px
    const hugeHtml: HtmlLayer = { ...normalHtml, width: 2400, height: 1200 };
    const hugeDpr = computeHtmlPeakDpr(baseScene, hugeHtml, 1);
    expect(Math.round(hugeHtml.width * hugeDpr)).toBeLessThanOrEqual(4096);
    expect(hugeDpr).toBeGreaterThanOrEqual(1);
  });

  it('classifies GPU lighting, GPU 3D FieldLayer, and GPU 2.5D/optical quads accurately and renders Canvas 2D fallbacks cleanly', () => {
    const scene: MotionScene = {
      id: 'fallback-and-routing',
      title: 'Fallback & Routing',
      width: 1280,
      height: 720,
      fps: 60,
      duration: 4.0,
      background: '#050608',
      camera: [{ t: 0, x: 640, y: 360, zoom: 1, focusDistance: 120, aperture: 0.8 }],
      layers: [
        {
          id: 'curl-bg',
          type: 'gradient',
          kind: 'shader',
          width: 1280,
          height: 720,
          auroraNoise: 0.3,
          auroraStyle: 'curl',
          lightLeakStreak: 0.5,
          blobs: [
            {
              x: 640,
              y: 360,
              radiusX: 700,
              radiusY: 300,
              color: '#38BDF8',
              opacity: 1.2,
              emissive: 1.5,
            },
          ],
        },
        {
          id: 'flat-label',
          type: 'text',
          x: 640,
          y: 100,
          align: 'center',
          fontSize: 36,
          color: '#FFFFFF',
          text: 'Flat Label',
        },
        {
          id: 'gpu-orb',
          type: 'field',
          layout: 'sphere',
          sphereStyle: 'ribbon',
          x: 640,
          y: 360,
          radius: 130,
          count: 640,
          colors: ['#22C55E', '#BEF264'],
          depthBokeh: 0.9,
          cavity: 0.5,
          emissive: 1.5,
        },
        {
          id: 'cpu-orb',
          type: 'field',
          layout: 'sphere',
          sphereStyle: 'dots',
          gpu: false,
          x: 900,
          y: 360,
          radius: 80,
          count: 160,
          colors: ['#38BDF8', '#818CF8'],
        },
        {
          id: 'tilted-3d-card',
          type: 'card',
          x: 120,
          y: 220,
          z: 160,
          rotateX: 10,
          rotateY: 22,
          width: 360,
          height: 220,
          radius: 20,
          fill: '#18181B',
          emissive: 0.8,
          blurMask: { left: 48, right: 48, blur: 12 },
        },
      ],
    };
    const camZero = { ...evalCamera(scene, 0), aperture: 0 };
    const camDof = evalCamera(scene, 0);

    expect(isAnalyticalGpuLightingLayer(scene.layers[0], scene)).toBe(true);
    expect(countLeadingGpuLightingLayers(scene)).toBe(1);
    expect(isGpuFieldLayer(scene.layers[2])).toBe(true);
    expect(isGpuFieldLayer(scene.layers[3])).toBe(false); // gpu = false
    expect(needsGpuLayerPass(scene.layers[1], 0, camZero)).toBe(false);
    expect(needsGpuLayerPass(scene.layers[1], 0, camDof)).toBe(true); // camera.aperture > 0
    expect(needsGpuLayerPass(scene.layers[4], 0, camZero)).toBe(true); // z/rotateX/rotateY/emissive/blurMask

    const cardBounds = measureLayerLocalBounds(scene.layers[4], 0, 1280, 720);
    expect(cardBounds).toEqual({ x: 0, y: 0, w: 360, h: 220 });

    // Canvas 2D fallback renders all new features deterministically without throwing
    const { ctx, calls } = createMockCtx();
    renderScene2D(ctx, scene, 1.0);
    expect(calls.some((c) => c.startsWith('scale:'))).toBe(true);
    expect(calls.includes('roundRect')).toBe(true);
    expect(calls.includes('arc')).toBe(true);
    expect(calls.some((c) => c.startsWith('text:Flat Label'))).toBe(true);
  });

  it('calibrates luminance-weighted perceptual alpha for linear HDR semi-transparent overlays and frosted glass', () => {
    // Exact boundary identities
    expect(perceptualLinearAlpha(1, 1, 1, 0)).toBe(0);
    expect(perceptualLinearAlpha(0, 0, 0, 0)).toBe(0);
    expect(perceptualLinearAlpha(1, 1, 1, 1)).toBe(1);
    expect(perceptualLinearAlpha(0, 0, 0, 1)).toBe(1);

    // Frosted glass white-on-black: rgba(255,255,255,0.085) -> sRGB ~22/255 (not 84/255!)
    const aGlass = perceptualLinearAlpha(1, 1, 1, 0.085);
    const glassOut255 = linearChannelToSrgb(aGlass) * 255;
    expect(glassOut255).toBeCloseTo(21.675, 1);

    // Shadow / dark veil black-on-white: rgba(0,0,0,0.25) over #FFFFFF -> sRGB ~191/255
    const aDark = perceptualLinearAlpha(0, 0, 0, 0.25);
    const darkOnWhite255 = linearChannelToSrgb(1 - aDark) * 255;
    expect(darkOnWhite255).toBeCloseTo(191.25, 1);
  });

  it('strictly pins explicit layer.dpr, scales omitted dpr by minDpr, and guards GPU field/quad routing & rotated bounds', () => {
    const staticScene: MotionScene = {
      id: 'review-locks',
      title: 'Review Locks',
      width: 1280,
      height: 720,
      fps: 60,
      duration: 4,
      background: '#000000',
      layers: [],
    };

    // 1. Explicit layer.dpr is strictly honored even when minDpr is larger
    const pinnedHtml: HtmlLayer = { id: 'pin', type: 'html', width: 400, height: 240, html: '<div/>', dpr: 1.5 };
    expect(computeHtmlPeakDpr(staticScene, pinnedHtml, 2, 4)).toBeCloseTo(1.5, 4);

    // 2. Omitted layer.dpr scales from max(2, minDpr)
    const dynamicHtml: HtmlLayer = {
      id: 'dyn',
      type: 'html',
      width: 400,
      height: 240,
      html: '<div/>',
      scale: 1.2,
    };
    expect(computeHtmlPeakDpr(staticScene, dynamicHtml, 1, 3)).toBe(4);
    expect(computeHtmlPeakDpr(staticScene, { ...dynamicHtml, scale: 1 }, 1, 3)).toBe(3);

    // 3. isGpuFieldLayer falls back when motionBlur, rotateX/Y, or unsupported blendMode is set
    const baseOrb = {
      id: 'orb',
      type: 'field' as const,
      layout: 'sphere' as const,
      radius: 120,
      count: 200,
    };
    expect(isGpuFieldLayer(baseOrb)).toBe(true);
    expect(isGpuFieldLayer({ ...baseOrb, blendMode: 'screen' })).toBe(true);
    expect(isGpuFieldLayer({ ...baseOrb, blendMode: 'lighter' })).toBe(true);
    expect(isGpuFieldLayer({ ...baseOrb, motionBlur: 0.5 })).toBe(false);
    expect(isGpuFieldLayer({ ...baseOrb, rotateX: 15 })).toBe(false);
    expect(isGpuFieldLayer({ ...baseOrb, rotateY: -20 })).toBe(false);
    expect(isGpuFieldLayer({ ...baseOrb, blendMode: 'multiply' })).toBe(false);
    expect(isGpuFieldLayer({ ...baseOrb, blendMode: 'overlay' })).toBe(false);
    expect(isGpuFieldLayer({ ...baseOrb, blendMode: 'soft-light' })).toBe(false);

    // 4. needsGpuLayerPass falls back to Canvas 2D for overlay / soft-light blend modes
    const camZero = { ...evalCamera(staticScene, 0), aperture: 0 };
    expect(
      needsGpuLayerPass(
        { id: 'ov', type: 'rect', width: 200, height: 100, fill: '#fff', emissive: 1, blendMode: 'overlay' },
        0,
        camZero
      )
    ).toBe(false);
    expect(
      needsGpuLayerPass(
        { id: 'sl', type: 'rect', width: 200, height: 100, fill: '#fff', emissive: 1, blendMode: 'soft-light' },
        0,
        camZero
      )
    ).toBe(false);

    // 5. measureLayerLocalBounds accounts for rotated/anchored children in groups & text glow/stagger
    const rotatedGroup = {
      id: 'rg',
      type: 'group' as const,
      children: [
        {
          id: 'bar',
          type: 'rect' as const,
          x: 0,
          y: 0,
          width: 200,
          height: 40,
          anchorX: 0.5,
          anchorY: 0.5,
          rotate: 90,
          fill: '#fff',
        },
      ],
    };
    const gb = measureLayerLocalBounds(rotatedGroup, 0, 1280, 720);
    // Rotating a 200x40 rect by 90 deg around center (100,20) yields bounds [80..120] x [-80..120] (w=40, h=200)
    expect(gb.w).toBeCloseTo(40, 1);
    expect(gb.h).toBeCloseTo(200, 1);
    expect(gb.y).toBeCloseTo(-80, 1);

    const glowTextBounds = measureLayerLocalBounds(
      {
        id: 'gt',
        type: 'text',
        text: 'Neon',
        fontSize: 48,
        color: '#fff',
        glow: 20,
        glowColor: '#22c55e',
        stagger: 'word',
        staggerOffsetY: 36,
      },
      0,
      1280,
      720
    );
    const plainTextBounds = measureLayerLocalBounds(
      { id: 'pt', type: 'text', text: 'Neon', fontSize: 48, color: '#fff' },
      0,
      1280,
      720
    );
    expect(glowTextBounds.w).toBeGreaterThan(plainTextBounds.w + 60);
    expect(glowTextBounds.h).toBeGreaterThan(plainTextBounds.h + 90);

    // 6. measureLayerLocalBounds uses exact pixel bitmap width for fontFamily: 'pixel' & pads blurred group children
    const pixelW = measurePixelBitmapText('ASHEN CROWN', 54, 3);
    const pixelTextBounds = measureLayerLocalBounds(
      {
        id: 'px-title',
        type: 'text',
        text: 'ASHEN CROWN',
        fontSize: 54,
        fontFamily: 'pixel',
        letterSpacing: 3,
        align: 'center',
        baseline: 'middle',
        color: '#fff',
      },
      0,
      1280,
      720
    );
    expect(pixelTextBounds.w).toBeGreaterThanOrEqual(pixelW);

    const pixelGroupBounds = measureLayerLocalBounds(
      {
        id: 'px-group',
        type: 'group',
        children: [
          {
            id: 'px-child',
            type: 'text',
            text: 'ASHEN CROWN',
            fontSize: 54,
            fontFamily: 'pixel',
            letterSpacing: 3,
            align: 'center',
            baseline: 'middle',
            blur: 14,
            color: '#fff',
          },
        ],
      },
      0,
      1280,
      720
    );
    expect(pixelGroupBounds.w).toBeGreaterThanOrEqual(pixelW + 60);

    // 7. renderScene2D respects backgroundOverride (used for interpolated shaderCue backgrounds)
    const { ctx } = createMockCtx();
    renderScene2D(ctx, staticScene, 0, undefined, 1, 'world', { backgroundOverride: '#123456' });
    expect(ctx.fillStyle).toBe('#123456');
  });
});
