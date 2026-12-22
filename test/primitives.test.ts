import { describe, expect, it } from 'vitest';
import {
  applyEasing,
  countLeadingGpuLightingLayers,
  isAnalyticalGpuLightingLayer,
  renderScene2D,
} from '../src/index.js';
import type { EasingName, MotionScene } from '../src/types.js';

function createMockCtx() {
  const calls: string[] = [];
  const grad = { addColorStop: () => {} };
  const ctx: Record<string, unknown> = {
    save: () => calls.push('save'),
    restore: () => calls.push('restore'),
    setTransform: () => {},
    translate: () => {},
    rotate: () => {},
    scale: () => {},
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

describe('Composable lower-level primitives', () => {
  it('renders gradient, field (line/grid/ring/sphere), rich text, and clipped groups deterministically', () => {
    const scene: MotionScene = {
      id: 'primitives-test',
      title: 'Primitives Test',
      width: 1280,
      height: 720,
      fps: 60,
      duration: 6.0,
      background: '#000000',
      layers: [
        {
          id: 'bg-mesh',
          type: 'gradient',
          kind: 'mesh',
          width: 1280,
          height: 720,
          baseColor: '#000000',
          blobBlend: 'screen',
          blobs: [{ x: 320, y: 360, radius: 480, color: '#22C55E', opacity: 0.7, driftX: 24 }],
        },
        {
          id: 'eq-bars',
          type: 'field',
          layout: 'line',
          shape: 'pill',
          x: 640,
          y: 360,
          width: 720,
          height: 120,
          count: 32,
          colors: ['#22C55E', '#A3E635', '#FACC15'],
          symmetry: 'center',
          amplitude: 0.85,
        },
        {
          id: 'orb-3d',
          type: 'field',
          layout: 'sphere',
          shape: 'circle',
          x: 640,
          y: 300,
          radius: 110,
          count: 240,
          meridianGrid: true,
          colors: ['#22C55E', '#FACC15'],
          amplitude: 0.9,
        },
        {
          id: 'ring-viz',
          type: 'field',
          layout: 'ring',
          shape: 'pill',
          x: 200,
          y: 200,
          radius: 60,
          count: 24,
        },
        {
          id: 'masked-group',
          type: 'group',
          x: 100,
          y: 100,
          clipRect: { x: 0, y: 0, width: 400, height: 300 },
          edgeFade: { top: 40, bottom: 40, mode: 'mask' },
          children: [
            {
              id: 'masked-text',
              type: 'text',
              x: 20,
              y: 20,
              fontSize: 24,
              color: '#FFFFFF',
              text: 'Alpha feathered',
            },
          ],
        },
      ],
    };

    const { ctx, calls } = createMockCtx();
    renderScene2D(ctx, scene, 1.5);
    expect(calls.includes('clip')).toBe(true);
    expect(calls.includes('arc')).toBe(true);
    expect(calls.includes('roundRect')).toBe(true);
    expect(calls.some((c) => c.startsWith('text:'))).toBe(true);

    const { ctx: ctx2, calls: calls2 } = createMockCtx();
    renderScene2D(ctx2, scene, 1.5);
    expect(calls2).toEqual(calls);
  });

  it('supports animatable ClipRect, BaseLayer motionBlur, FieldLayer rimHighlight, CursorLayer pointerAngle, and full easing curve set', () => {
    expect(applyEasing(0.5, 'easeInOutQuad')).toBeCloseTo(0.5, 5);
    expect(applyEasing(0.25, 'easeInOutQuad')).toBeCloseTo(0.125, 5);
    expect(applyEasing(0.5, 'easeInQuart')).toBeCloseTo(0.0625, 5);
    expect(applyEasing(0.5, 'easeOutSine')).toBeCloseTo(Math.SQRT1_2, 5);
    expect(applyEasing(0.5, 'easeInOutBack')).toBeCloseTo(0.5, 5);
    expect(applyEasing(0.42, 'nonExistentEasing' as unknown as EasingName)).toBeCloseTo(0.42, 5);

    const makeScene = (pointerAngle: number): MotionScene => ({
      id: 'motion-blur-and-clip',
      title: 'Motion Blur and Animatable Clip',
      width: 1280,
      height: 720,
      fps: 60,
      duration: 3.0,
      background: '#000000',
      layers: [
        {
          id: 'wipe-panel',
          type: 'group',
          x: 0,
          y: 0,
          clipRect: {
            x: [
              { t: 0, value: 400 },
              { t: 1, value: 0, easing: 'easeInOutQuad' },
            ],
            y: 0,
            width: [
              { t: 0, value: 200 },
              { t: 1, value: 600, easing: 'easeInOutQuad' },
            ],
            height: 400,
            radius: [
              { t: 0, value: 24 },
              { t: 1, value: 8, easing: 'linear' },
            ],
          },
          children: [
            {
              id: 'fast-card',
              type: 'rect',
              x: 0,
              y: [
                { t: 0, value: 0 },
                { t: 1, value: 600, easing: 'linear' },
              ],
              width: 600,
              height: 120,
              radius: 18,
              fill: '#FFFFFF',
              motionBlur: 0.25,
            },
          ],
        },
        {
          id: 'rim-bars',
          type: 'field',
          layout: 'line',
          shape: 'pill',
          x: 640,
          y: 360,
          width: 900,
          height: 180,
          count: 16,
          itemWidth: 20,
          colors: ['#22C55E', '#FACC15'],
          rimHighlight: 0.4,
          bands: [[0.2, 0.6, 0.9, 0.5, 0.3, 0.8, 0.7, 0.4]],
          envelopeFps: 10,
        },
        {
          id: 'tilted-cursor',
          type: 'cursor',
          style: 'modern',
          pointerAngle,
          size: 72,
          fill: '#FFFFFF',
          stroke: '#3B82F6',
          showRipple: false,
          waypoints: [
            { t: 0, x: 200, y: 200 },
            { t: 1, x: 640, y: 360 },
          ],
        },
      ],
    });

    const { ctx, calls } = createMockCtx();
    const rotates: number[] = [];
    (ctx as unknown as { rotate: (a: number) => void }).rotate = (a: number) => {
      rotates.push(a);
    };
    const roundRectCalls: number[][] = [];
    (ctx as unknown as { roundRect: (...args: number[]) => void }).roundRect = (...args: number[]) => {
      calls.push('roundRect');
      roundRectCalls.push(args);
    };

    renderScene2D(ctx, makeScene(-14), 0.5);
    expect(calls.includes('clip')).toBe(true);
    expect(
      roundRectCalls.some((r) => Math.abs(r[0] - 200) < 1 && Math.abs(r[2] - 400) < 1 && Math.abs(r[4] - 16) < 1)
    ).toBe(true);
    expect(calls.includes('stroke')).toBe(true);

    const { ctx: ctxZero } = createMockCtx();
    const rotatesZero: number[] = [];
    (ctxZero as unknown as { rotate: (a: number) => void }).rotate = (a: number) => {
      rotatesZero.push(a);
    };
    renderScene2D(ctxZero, makeScene(0), 0.5);
    expect(rotates[rotates.length - 1] - rotatesZero[rotatesZero.length - 1]).toBeCloseTo(
      (-14 * Math.PI) / 180,
      4
    );
    expect(calls.filter((c) => c === 'fill').length).toBeGreaterThan(4);
  });

  it('detects analytical WebGPU lighting shader layers and renders elliptical Gaussian lobes cleanly', () => {
    const scene: MotionScene = {
      id: 'gpu-lighting-and-3d-orb',
      title: 'GPU Lighting and 3D Orb',
      width: 1280,
      height: 720,
      fps: 60,
      duration: 4.0,
      background: '#000000',
      layers: [
        {
          id: 'bg-shader-act1',
          type: 'gradient',
          kind: 'shader',
          from: 0,
          to: 2,
          width: 1280,
          height: 720,
          baseColor: '#000000',
          blobBlend: 'screen',
          auroraNoise: 0.14,
          blobs: [
            {
              from: 0,
              to: 1.5,
              x: [
                { t: 0, value: 200 },
                { t: 1.5, value: 640 },
              ],
              y: 680,
              radiusX: 760,
              radiusY: 320,
              angle: -12,
              color: '#2563EB',
              opacity: 1.0,
              falloff: 1.7,
              blend: 'lighter',
            },
          ],
        },
        {
          id: 'bg-shader-act2',
          type: 'gradient',
          kind: 'shader',
          from: 2,
          to: 4,
          width: 1280,
          height: 720,
          blobs: [{ x: 1000, y: 120, radiusX: 680, radiusY: 440, color: '#22C55E', opacity: 0.9 }],
        },
        {
          id: 'vector-3d-orb',
          type: 'field',
          layout: 'sphere',
          sphereStyle: 'ribbon',
          x: 640,
          y: 360,
          radius: 150,
          count: 720,
          itemWidth: 5.4,
          colors: ['#16A34A', '#4ADE80', '#BEF264'],
          glow: 24,
          depthBokeh: 0.85,
          cavity: 0.48,
        },
      ],
    };
    expect(isAnalyticalGpuLightingLayer(scene.layers[0], scene)).toBe(true);
    expect(isAnalyticalGpuLightingLayer(scene.layers[1], scene)).toBe(true);
    expect(isAnalyticalGpuLightingLayer(scene.layers[2], scene)).toBe(false);
    expect(countLeadingGpuLightingLayers(scene)).toBe(2);

    const { ctx, calls } = createMockCtx();
    renderScene2D(ctx, scene, 0.8);
    expect(calls.includes('arc')).toBe(true);
    expect(calls.includes('stroke')).toBe(true);
    expect(calls.includes('fill')).toBe(true);
  });
});
