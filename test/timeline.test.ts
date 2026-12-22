import { describe, expect, it } from 'vitest';
import {
  autoChoreographTake,
  evalAnimatable,
  evalCamera,
  evalCursor,
  exportSceneToMp4,
  resolveSceneTimeRange,
  type MotionScene,
  type TakeManifest,
} from '../src/index.js';

const sampleScene: MotionScene = {
  id: 'sample-camera',
  title: 'Sample Camera',
  width: 1280,
  height: 720,
  fps: 60,
  duration: 10,
  background: '#F5F5F7',
  camera: [
    { t: 0, x: 640, y: 360, zoom: 1.0 },
    { t: 2, x: 840, y: 280, zoom: 1.5, easing: 'spring' },
  ],
  layers: [],
};

describe('timeline & scenes', () => {
  it('evaluates animatable keyframes and camera velocity', () => {
    const v = evalAnimatable(
      [
        { t: 1, value: 0 },
        { t: 2, value: 100, easing: 'linear' },
      ],
      1.5
    );
    expect(v).toBeCloseTo(50, 4);

    const camMoving = evalCamera(sampleScene, 0.5);
    expect(camMoving.zoom).toBeGreaterThan(1.02);
    expect(Math.hypot(camMoving.vx, camMoving.vy) + Math.abs(camMoving.vZoom)).toBeGreaterThan(0.1);
  });

  it('tracks cursor waypoints, press state, and click ripple age', () => {
    const cur = evalCursor(
      [
        { t: 0, x: 100, y: 100 },
        { t: 1, x: 300, y: 200, click: true },
      ],
      1.05
    );
    expect(cur.x).toBeCloseTo(300, 2);
    expect(cur.y).toBeCloseTo(200, 2);
    expect(cur.pressed).toBe(true);
    expect(cur.clickAge).toBeCloseTo(0.05, 4);
  });

  it('auto-choreographs a take manifest into a Screen-Studio-style scene', () => {
    const take: TakeManifest = {
      version: 1,
      app: 'diagrams',
      url: 'https://diagrams.bebou.app',
      width: 1280,
      height: 720,
      dpr: 2,
      fps: 60,
      duration: 6,
      keyframes: { initial: 'keyframes/initial.png' },
      clips: { drag: 'clips/drag.mp4' },
      events: [
        { t: 1.5, type: 'click', x: 640, y: 360, label: 'Toggle Sketch' },
        { t: 3.0, type: 'dragStart', x: 500, y: 300 },
        { t: 4.2, type: 'dragEnd', x: 700, y: 260, label: 'Re-route edges' },
      ],
    };

    const scene = autoChoreographTake(take);
    expect(scene.duration).toBe(6);
    expect(scene.camera && scene.camera.length).toBeGreaterThan(3);
    expect(scene.layers.some((l) => l.type === 'cursor')).toBe(true);
    expect(scene.layers.some((l) => l.type === 'callout')).toBe(true);
    expect(scene.layers.some((l) => l.type === 'media')).toBe(true);
  });

  it('resolves, clamps, and validates scene time ranges', () => {
    expect(resolveSceneTimeRange(60)).toEqual({
      fromSec: 0,
      toSec: 60,
      durationSec: 60,
      isSliced: false,
    });
    expect(resolveSceneTimeRange(60, 0, 60)).toEqual({
      fromSec: 0,
      toSec: 60,
      durationSec: 60,
      isSliced: false,
    });
    expect(resolveSceneTimeRange(60, -5, 10)).toEqual({
      fromSec: 0,
      toSec: 10,
      durationSec: 10,
      isSliced: true,
    });
    expect(resolveSceneTimeRange(60, 29, 120)).toEqual({
      fromSec: 29,
      toSec: 60,
      durationSec: 31,
      isSliced: true,
    });
    expect(resolveSceneTimeRange(60, -2, 80)).toEqual({
      fromSec: 0,
      toSec: 60,
      durationSec: 60,
      isSliced: false,
    });

    // Reject non-finite values BEFORE clamping
    expect(() => resolveSceneTimeRange(60, Number.NaN, 10)).toThrow(/Invalid time range/);
    expect(() => resolveSceneTimeRange(60, Number.POSITIVE_INFINITY, 10)).toThrow(
      /Invalid time range/
    );
    expect(() => resolveSceneTimeRange(60, Number.NEGATIVE_INFINITY, 10)).toThrow(
      /Invalid time range/
    );
    expect(() => resolveSceneTimeRange(60, 5, Number.NaN)).toThrow(/Invalid time range/);
    expect(() => resolveSceneTimeRange(60, 5, Number.POSITIVE_INFINITY)).toThrow(
      /Invalid time range/
    );
    expect(() => resolveSceneTimeRange(60, 5, Number.NEGATIVE_INFINITY)).toThrow(
      /Invalid time range/
    );

    // Reject empty or inverted ranges after clamping
    expect(() => resolveSceneTimeRange(60, 10, 10)).toThrow(/Invalid time range/);
    expect(() => resolveSceneTimeRange(60, 20, 10)).toThrow(/Invalid time range/);
    expect(() => resolveSceneTimeRange(60, -5, -1)).toThrow(/Invalid time range/);
    expect(() => resolveSceneTimeRange(60, 65, 70)).toThrow(/Invalid time range/);

    // Reject invalid duration
    expect(() => resolveSceneTimeRange(0)).toThrow(/Invalid scene duration/);
    expect(() => resolveSceneTimeRange(-5)).toThrow(/Invalid scene duration/);
    expect(() => resolveSceneTimeRange(Number.NaN)).toThrow(/Invalid scene duration/);
    expect(() => resolveSceneTimeRange(Number.POSITIVE_INFINITY)).toThrow(
      /Invalid scene duration/
    );
  });

  it('validates exportSceneToMp4 time ranges before checking VideoEncoder', async () => {
    await expect(exportSceneToMp4(sampleScene, { from: 8, to: 4 })).rejects.toThrow(
      /Invalid time range/
    );
    await expect(exportSceneToMp4(sampleScene, { from: 5, to: 5 })).rejects.toThrow(
      /Invalid time range/
    );
    await expect(exportSceneToMp4(sampleScene, { from: Number.NaN })).rejects.toThrow(
      /Invalid time range/
    );
    await expect(exportSceneToMp4(sampleScene, { from: 1, to: 3 })).rejects.toThrow(
      /WebCodecs VideoEncoder/
    );
  });
});
