import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Camera3D,
  GpuStage3D,
  Group3D,
  mat4LookAt,
  mat4PerspectiveWebGPU,
  mat4TransformPoint,
  Node3D,
  Stage,
} from '../src/index.js';

function createMockContext2D(drawLog?: string[]) {
  const ctx: Record<string, unknown> = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    rect: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arcTo: vi.fn(),
    arc: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 8 })),
    drawImage: vi.fn((src: { __nodeId?: string }) => {
      if (drawLog && src && src.__nodeId) {
        drawLog.push(src.__nodeId);
      }
    }),
  };
  return ctx as unknown as CanvasRenderingContext2D;
}

function createMockCanvas(width = 1280, height = 720, drawLog?: string[]) {
  const ctx = createMockContext2D(drawLog);
  const canvas = {
    width,
    height,
    getContext: vi.fn((kind: string) => (kind === '2d' ? ctx : null)),
  };
  return { canvas: canvas as unknown as HTMLCanvasElement, ctx };
}

describe('Camera3D math, choreography, and GpuStage3D fallback', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('maps WebGPU clip-space Z strictly to [0, 1] from near to far', () => {
    const near = 10;
    const far = 2000;
    const P = mat4PerspectiveWebGPU(45, 16 / 9, near, far);

    const [, , zNear, wNear] = mat4TransformPoint(P, 0, 0, -near);
    const [, , zFar, wFar] = mat4TransformPoint(P, 0, 0, -far);
    const [, , zMid, wMid] = mat4TransformPoint(P, 0, 0, -500);

    expect(zNear / wNear).toBeCloseTo(0, 5);
    expect(zFar / wFar).toBeCloseTo(1, 5);
    expect(zMid / wMid).toBeGreaterThan(0);
    expect(zMid / wMid).toBeLessThan(1);
  });

  it('projects +Y up to smaller screen Y, +X right to larger screen X, and culls behind near', () => {
    const cam = new Camera3D();
    const w = 1280;
    const h = 720;

    const center = cam.projectPoint([0, 0, 0], w, h, 0);
    const up = cam.projectPoint([0, 100, 0], w, h, 0);
    const right = cam.projectPoint([100, 0, 0], w, h, 0);
    const behind = cam.projectPoint([0, 0, 1200], w, h, 0);

    expect(center.visible).toBe(true);
    expect(center.x).toBeCloseTo(w * 0.5, 3);
    expect(center.y).toBeCloseTo(h * 0.5, 3);
    expect(center.ndcZ).toBeGreaterThan(0);
    expect(center.ndcZ).toBeLessThan(1);

    expect(up.y).toBeLessThan(center.y);
    expect(right.x).toBeGreaterThan(center.x);
    expect(behind.visible).toBe(false);
  });

  it('guards against degenerate eye === target and collinear up vectors without NaN', () => {
    const same = mat4LookAt([10, 20, 30], [10, 20, 30], [0, 1, 0]);
    const collinearUp = mat4LookAt([0, 500, 0], [0, 0, 0], [0, 1, 0]);

    for (let i = 0; i < 16; i++) {
      expect(Number.isFinite(same[i])).toBe(true);
      expect(Number.isFinite(collinearUp[i])).toBe(true);
    }

    // Orthonormal basis rows in view matrix
    const rightLen = Math.hypot(collinearUp[0], collinearUp[4], collinearUp[8]);
    const upLen = Math.hypot(collinearUp[1], collinearUp[5], collinearUp[9]);
    const fwdLen = Math.hypot(collinearUp[2], collinearUp[6], collinearUp[10]);
    expect(rightLen).toBeCloseTo(1, 5);
    expect(upLen).toBeCloseTo(1, 5);
    expect(fwdLen).toBeCloseTo(1, 5);
  });

  it('maintains constant radius across an 80-degree orbitAround sweep', () => {
    const stage = new Stage({ width: 1280, height: 720, fps: 60 });
    const anchor = new Node3D({ x: 0, y: 0, z: 0 });
    stage.add(anchor);
    stage.camera.position.set([0, 0, 1000]);
    stage.camera.x.setInitial(0);
    stage.camera.y.setInitial(0);
    stage.camera.z.setInitial(1000);
    stage.resetLive();

    stage.act(() => {
      stage.camera.orbitAround(anchor, { yaw: 80, duration: 1.6, ease: 'easeInOutCubic' });
    });

    for (let i = 0; i <= 16; i++) {
      const t = (i / 16) * 1.6;
      const [cx, cy, cz] = stage.camera.position.at(t);
      const radius = Math.hypot(cx, cy, cz);
      expect(radius).toBeCloseTo(1000, 0);
    }

    const [ex, , ez] = stage.camera.position.at(1.6);
    const finalYawDeg = (Math.atan2(ex, ez) * 180) / Math.PI;
    expect(finalYawDeg).toBeCloseTo(80, 1);
  });

  it('dives cleanly past a foreground portal in flyThrough and settles before nextTarget', () => {
    const stage = new Stage({ width: 1280, height: 720, fps: 60 });
    const portal = new Node3D({ id: 'portal', x: 0, y: 0, z: 200 });
    const next = new Node3D({ id: 'next', x: 0, y: 0, z: -1200 });
    stage.add(portal, next);

    stage.act(() => {
      stage.camera.flyThrough(portal, next, {
        duration: 1.4,
        overshoot: 250,
        exitDistance: 800,
      });
    });

    // Midpoint passes behind portal (z = 200 - 250 = -50)
    const midPos = stage.camera.position.at(1.4 * 0.48);
    expect(midPos[2]).toBeLessThan(portal.z.at(0));

    // Final settled position is exitDistance in front of nextTarget along +Z (z = -1200 + 800 = -400)
    const endPos = stage.camera.position.at(1.4);
    expect(endPos[2]).toBeCloseTo(-400, 1);
    expect(stage.camera.target.at(1.4)).toEqual([0, 0, -1200]);
  });

  it('tracks moving nodes accurately with focusOn(movingNode)', () => {
    const stage = new Stage({ width: 1280, height: 720, fps: 60 });
    const target = new Node3D({ x: 0, y: 0, z: 200 });
    stage.add(target);
    stage.camera.focusOn(target);

    stage.act(() => {
      target.z.to(-400, { duration: 1.0, ease: 'linear' });
    });

    // Camera is at z = 1000 looking down -Z
    expect(stage.camera.getEffectiveFocusDistance(0)).toBeCloseTo(800, 3);
    expect(stage.camera.getEffectiveFocusDistance(0.5)).toBeCloseTo(1100, 3);
    expect(stage.camera.getEffectiveFocusDistance(1.0)).toBeCloseTo(1400, 3);
  });

  it('produces deterministic, decaying procedural camera shake', () => {
    const cam = new Camera3D();
    cam.shake({ trauma: 0.8, decay: 3.0, seed: 42, start: 0.5, maxOffsetPx: 30, maxRollDeg: 3 });

    const before = cam.getViewMatrix(0.2);
    const base = new Camera3D().getViewMatrix(0.2);
    expect(Array.from(before)).toEqual(Array.from(base));

    const atPeak1 = cam.getViewMatrix(0.6);
    const atPeak2 = cam.getViewMatrix(0.6);
    expect(Array.from(atPeak1)).toEqual(Array.from(atPeak2));
    expect(Array.from(atPeak1)).not.toEqual(Array.from(base));

    const afterDecay = cam.getViewMatrix(5.0);
    expect(Array.from(afterDecay)).toEqual(Array.from(base));
  });

  it('snaps cleanly on zero-duration orbitAround with spring ease', () => {
    const stage = new Stage({ width: 1280, height: 720, fps: 60 });
    const rig = new Group3D({ z: 0 });
    stage.add(rig);

    stage.act(({ at }) => {
      at(0.5, stage.camera.orbitAround(rig, { yaw: 90, duration: 0, ease: 'springSnappy' }));
    });

    const pos = stage.camera.position.at(0.5);
    expect(pos[0]).toBeCloseTo(1000, 1);
    expect(pos[2]).toBeCloseTo(0, 1);
  });

  it('renders via GpuStage3D Canvas 2D fallback with dirty-hash caching and back-to-front + renderOrder sorting', async () => {
    const drawOrder: string[] = [];
    const { canvas } = createMockCanvas(1280, 720, drawOrder);

    // Stub document.createElement('canvas') so GpuStage3D exercises cache2d + drawImage
    const createdOffscreens: Array<{ __nodeId?: string }> = [];
    vi.stubGlobal('document', {
      createElement: vi.fn((tag: string) => {
        if (tag !== 'canvas') return {};
        const mock = createMockCanvas(100, 100);
        createdOffscreens.push(mock.canvas as unknown as { __nodeId?: string });
        return mock.canvas;
      }),
    });

    class CachedCard extends Node3D {
      public renderCount = 0;
      public hashValue = 'v1';
      constructor(id: string, z: number, renderOrder = 0) {
        super({ id, z, width: 200, height: 120, renderOrder });
      }
      override getDirtyHash(): string | null {
        return this.hashValue;
      }
      override renderSurface(ctx: CanvasRenderingContext2D): void {
        this.renderCount++;
        // Tag the offscreen canvas on first render so drawImage logs its node id
        const last = createdOffscreens[createdOffscreens.length - 1];
        if (last && !last.__nodeId) last.__nodeId = this.id;
        ctx.fillRect(0, 0, 200, 120);
      }
    }

    const stage = new Stage({ width: 1280, height: 720, fps: 60 });
    const group = new Group3D();
    const nearNode = new CachedCard('near', 120, 0);
    const farNode = new CachedCard('far', -250, 0);
    const topOverlay = new CachedCard('overlay', -400, 100);
    group.add(nearNode, farNode, topOverlay);
    stage.add(group);

    const renderer = await GpuStage3D.create(canvas, { preferWebGPU: false, width: 1280, height: 720, dpr: 1 });
    expect(renderer.usedWebGPU).toBe(false);

    // Frame 1: renders all 3 nodes sorted far -> near -> renderOrder(100)
    renderer.render(stage, 0);
    expect(drawOrder).toEqual(['far', 'near', 'overlay']);
    expect(farNode.renderCount).toBe(1);
    expect(nearNode.renderCount).toBe(1);
    expect(topOverlay.renderCount).toBe(1);

    // Frame 2: same dirty hashes -> zero re-renders of renderSurface
    drawOrder.length = 0;
    renderer.render(stage, 0.1);
    expect(drawOrder).toEqual(['far', 'near', 'overlay']);
    expect(farNode.renderCount).toBe(1);
    expect(nearNode.renderCount).toBe(1);
    expect(topOverlay.renderCount).toBe(1);

    // Frame 3: mutate nearNode dirty hash -> only nearNode re-renders
    nearNode.hashValue = 'v2';
    renderer.render(stage, 0.2);
    expect(farNode.renderCount).toBe(1);
    expect(nearNode.renderCount).toBe(2);
    expect(topOverlay.renderCount).toBe(1);

    renderer.dispose();
  });

  it('guards orbitAround against undefined/NaN yaw/pitch/distance and supports Vec3Proxy.setInitial()', () => {
    const stage = new Stage({ width: 1280, height: 720, fps: 60 });
    stage.camera.position.setInitial([0, 40, 1040]);
    stage.camera.target.setInitial([0, 0, 0]);
    expect(stage.camera.position.at(0)).toEqual([0, 40, 1040]);

    // Simulate runtime JS caller omitting required `yaw` or passing NaN
    stage.act(() => {
      stage.camera.orbitAround(
        [0, 0, 0],
        { yaw: undefined as unknown as number, pitch: Number.NaN, distance: Number.NaN, duration: 2.0 }
      );
    });

    for (const t of [0, 0.5, 1.0, 2.0]) {
      const pos = stage.camera.position.at(t);
      const vp = stage.camera.getViewProjectionMatrix(16 / 9, t);
      for (const c of pos) expect(Number.isFinite(c)).toBe(true);
      for (let i = 0; i < vp.length; i++) expect(Number.isFinite(vp[i])).toBe(true);
    }
  });
});
