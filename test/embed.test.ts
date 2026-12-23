import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  compileLiveSceneTs,
  computeDisplayFittedScale,
  computeGlassScissorRect,
  mat4PerspectiveWebGPU,
  mat4LookAt,
  mat4Multiply,
  mountBebouStage,
  Prop,
  rectsOverlap,
  Stage,
  stripTypeScript,
  Window3D,
  type BebouStageController,
  type Mat4,
} from '../src/index.js';

type ListenerMap = Map<string, Set<(...args: unknown[]) => void>>;

function createMockContext2D() {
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
    rotate: vi.fn(),
    scale: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    rect: vi.fn(),
    roundRect: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arcTo: vi.fn(),
    arc: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 8 })),
    drawImage: vi.fn(),
  };
  return ctx as unknown as CanvasRenderingContext2D;
}

function createInteractiveMockCanvas(width = 1280, height = 720) {
  const ctx = createMockContext2D();
  const listeners: ListenerMap = new Map();
  const canvas = {
    width,
    height,
    style: {} as Record<string, string>,
    getContext: vi.fn((kind: string) => (kind === '2d' ? ctx : null)),
    getBoundingClientRect: vi.fn(() => ({
      left: 100,
      top: 50,
      width: 640,
      height: 360,
      right: 740,
      bottom: 410,
    })),
    addEventListener: vi.fn((type: string, fn: (...args: unknown[]) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    }),
    removeEventListener: vi.fn((type: string, fn: (...args: unknown[]) => void) => {
      listeners.get(type)?.delete(fn);
    }),
    dispatch(type: string, event: Record<string, unknown> = {}) {
      for (const fn of listeners.get(type) ?? []) {
        fn(event);
      }
    },
    listenerCount(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
  };
  return { canvas: canvas as unknown as HTMLCanvasElement & typeof canvas, ctx };
}

describe('Stage pointer & scroll signals', () => {
  it('initializes pointer and scroll signals and preserves live values across seek(t)', () => {
    const stage = new Stage({ width: 1280, height: 720, duration: 4 });
    expect(stage.pointer.x.value).toBe(0.5);
    expect(stage.pointer.y.value).toBe(0.5);
    expect(stage.pointer.active.value).toBe(false);
    expect(stage.scroll.value).toBe(0);

    stage.pointer.x.set(0.25);
    stage.pointer.y.set(0.75);
    stage.pointer.active.set(true);
    stage.scroll.set(0.6);

    // Deterministic seek(t) must not wipe live interactive signals
    stage.seek(1.5);
    expect(stage.pointer.x.value).toBe(0.25);
    expect(stage.pointer.y.value).toBe(0.75);
    expect(stage.pointer.active.value).toBe(true);
    expect(stage.scroll.value).toBe(0.6);

    // Explicit resetLive() restores defaults
    stage.resetLive();
    expect(stage.pointer.x.value).toBe(0.5);
    expect(stage.pointer.y.value).toBe(0.5);
    expect(stage.pointer.active.value).toBe(false);
    expect(stage.scroll.value).toBe(0);
  });
});

describe('stripTypeScript & compileLiveSceneTs', () => {
  it('strips TypeScript syntax while preserving strings, template literals, comments, and comparisons', () => {
    const tsSource = `
import {
  Stage,
  Window3D,
  Prop,
} from 'bebou-motion';
import type { StageOptions } from 'bebou-motion';

interface CardTheme {
  title: string;
  nested: { accent: string; count: number };
}

type AccentMode = 'yellow' | 'pink';

// Comment with type: string as const interface Foo {}
export default function buildScene(stage: Stage): Record<string, unknown> {
  const theme: CardTheme = {
    title: 'type: as const interface x: number',
    nested: { accent: '#FFD23F', count: 3 },
  } as const;
  const counter = new Prop<number>(1, 'number');
  const mode: AccentMode = 1 < 2 && 4 > 3 ? 'yellow' : 'pink';
  const msg: string = \`label: \${mode as string} as type\`;
  const helper = (a: number, b?: string): number => (b ? a + 1 : a);
  const win = new Window3D({
    title: theme.title,
    url: msg,
    width: 420,
    height: 220,
  });
  stage.add(win);
  return { win, counter, msg, total: helper(theme.nested.count) };
}
`;

    const stripped = stripTypeScript(tsSource);
    expect(stripped).not.toContain('import ');
    expect(stripped).not.toContain('interface CardTheme');
    expect(stripped).not.toContain('type AccentMode');
    expect(stripped).toContain("'type: as const interface x: number'");
    expect(stripped).toContain('1 < 2 && 4 > 3');
    expect(stripped).toContain('// Comment with type: string as const interface Foo {}');

    const res = compileLiveSceneTs(tsSource);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.elapsedMs).toBeLessThan(15);

    const stage = new Stage({ width: 1280, height: 720 });
    const handles = res.sceneFn(stage) as Record<string, unknown>;
    expect(handles.win).toBeInstanceOf(Window3D);
    expect(handles.counter).toBeInstanceOf(Prop);
    expect((handles.counter as Prop<number>).value).toBe(1);
    expect(handles.msg).toBe('label: yellow as type');
    expect(handles.total).toBe(3);
    expect(stage.root.children.length).toBe(1);
  });

  it('compiles arrow-function default exports and accepts runtimeModule overrides', () => {
    const src = `
import { Stage } from 'bebou-motion';

export default (stage: Stage) => {
  const value: number = customHelper(21);
  return { value, width: stage.width };
};
`;
    const res = compileLiveSceneTs(src, {
      customHelper: (n: number) => n * 2,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const stage = new Stage({ width: 800, height: 600 });
    const handles = res.sceneFn(stage) as { value: number; width: number };
    expect(handles.value).toBe(42);
    expect(handles.width).toBe(800);
  });

  it('returns structured error diagnostics on syntax errors or missing default export', () => {
    const badSyntax = `export default function(stage: Stage) { const x = ; }`;
    const r1 = compileLiveSceneTs(badSyntax);
    expect(r1.ok).toBe(false);
    if (!r1.ok) {
      expect(r1.error.length).toBeGreaterThan(0);
      expect(r1.elapsedMs).toBeGreaterThanOrEqual(0);
    }

    const noExport = `const x: number = 123;`;
    const r2 = compileLiveSceneTs(noExport);
    expect(r2.ok).toBe(false);
    if (!r2.ok) {
      expect(r2.error).toContain('export a default function');
    }
  });
});

describe('mountBebouStage headless Canvas 2D lifecycle', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('mounts, fires onReady, seeks, hotSwaps preserving playhead, tracks pointer/scroll, and disposes cleanly', async () => {
    const winListeners: ListenerMap = new Map();
    const mockWindow = {
      devicePixelRatio: 1,
      innerHeight: 800,
      scrollY: 200,
      addEventListener: vi.fn((type: string, fn: (...args: unknown[]) => void) => {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type)!.add(fn);
      }),
      removeEventListener: vi.fn((type: string, fn: (...args: unknown[]) => void) => {
        winListeners.get(type)?.delete(fn);
      }),
      dispatch(type: string) {
        for (const fn of winListeners.get(type) ?? []) fn();
      },
    };
    vi.stubGlobal('window', mockWindow);

    const { canvas } = createInteractiveMockCanvas(1280, 720);
    const onReady = vi.fn();
    const onFrame = vi.fn();
    const onError = vi.fn();

    let ctrl!: BebouStageController;
    ctrl = await mountBebouStage(
      canvas,
      (stage) => {
        const a = new Window3D({ id: 'win-a', title: 'Alpha', width: 320, height: 180 });
        const b = new Window3D({ id: 'win-b', title: 'Beta', width: 320, height: 180 });
        stage.add(a, b);
        stage.act(({ all }) => [all(a.x.to(120, { duration: 2 }))]);
        return { a, b };
      },
      {
        width: 1280,
        height: 720,
        duration: 4,
        autoplay: false,
        preferWebGPU: false,
        onReady,
        onFrame,
        onError,
      }
    );

    expect(onError).not.toHaveBeenCalled();

    expect(ctrl.usedWebGPU).toBe(false);
    expect(ctrl.canvas).toBe(canvas);
    expect(ctrl.getDuration()).toBe(4);
    expect(ctrl.isPlaying()).toBe(false);
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onReady.mock.calls[0][1]).toBe(ctrl);
    expect(onFrame).toHaveBeenCalledTimes(1);

    // Seek updates playhead and renders deterministically
    ctrl.seek(1.75);
    expect(ctrl.getTime()).toBeCloseTo(1.75, 5);
    expect(onFrame).toHaveBeenCalledTimes(2);

    // Pointer interaction updates stage.pointer
    canvas.dispatch('pointermove', { clientX: 100 + 320, clientY: 50 + 90 });
    expect(ctrl.stage.pointer.x.value).toBeCloseTo(0.5, 4);
    expect(ctrl.stage.pointer.y.value).toBeCloseTo(0.25, 4);
    expect(ctrl.stage.pointer.active.value).toBe(true);

    // Scroll updates stage.scroll
    mockWindow.dispatch('scroll');
    expect(ctrl.stage.scroll.value).toBeGreaterThan(0);
    expect(ctrl.stage.scroll.value).toBeLessThanOrEqual(1);

    // hotSwap replaces Stage & handles while preserving playhead `t` and live pointer/scroll
    const prevStage = ctrl.stage;
    const swapRes = ctrl.hotSwap((stage) => {
      const nextWin = new Window3D({ id: 'win-v2', title: 'Swapped', width: 400, height: 220 });
      stage.add(nextWin);
      return { nextWin };
    });
    expect(swapRes.ok).toBe(true);
    expect(swapRes.swapMs).toBeLessThan(50);
    expect(ctrl.stage).not.toBe(prevStage);
    expect(ctrl.getTime()).toBeCloseTo(1.75, 5);
    expect(ctrl.handles.nextWin).toBeInstanceOf(Window3D);
    expect(ctrl.stage.pointer.x.value).toBeCloseTo(0.5, 4);
    expect(ctrl.stage.pointer.active.value).toBe(true);

    // Failed hotSwap keeps current stage intact
    const stageBeforeErr = ctrl.stage;
    const badSwap = ctrl.hotSwap(() => {
      throw new Error('Intentional scene error');
    });
    expect(badSwap.ok).toBe(false);
    expect(badSwap.error).toContain('Intentional scene error');
    expect(ctrl.stage).toBe(stageBeforeErr);

    // Pointer leave deactivates pointer
    canvas.dispatch('pointerleave', {});
    expect(ctrl.stage.pointer.active.value).toBe(false);

    // Dispose removes listeners and is idempotent
    ctrl.dispose();
    expect(canvas.listenerCount('pointermove')).toBe(0);
    expect(canvas.listenerCount('pointerleave')).toBe(0);
    expect(winListeners.get('scroll')?.size ?? 0).toBe(0);
    expect(() => ctrl.dispose()).not.toThrow();
  });

  it('preserves ternaries, comparisons, `as Type >=`, and multi-declarators in stripTypeScript', () => {
    const cases = [
      'export default function(stage: Stage) { const cond = true; const fn = cond ? (a: number) => a : (b: number) => b; const v = cond ? (1) : (b: number) => b; let x: number = 1, y: number = 2; const cmp = (x < y) && (x as number >= 0) && (y as number < 10); const ok = ((a: boolean, b: boolean) => a && b)(x < y, y > (0)); return { fn, v, cmp, ok, sum: x + y }; }',
    ];
    for (const src of cases) {
      const compiled = compileLiveSceneTs(src);
      expect(compiled.ok, compiled.ok ? '' : compiled.error).toBe(true);
      if (!compiled.ok) continue;
      const stage = new Stage({ duration: 2 });
      const res = compiled.sceneFn(stage) as Record<string, unknown>;
      expect(res.cmp).toBe(true);
      expect(res.ok).toBe(true);
      expect(res.sum).toBe(3);
    }
  });

  it('preserves active live springs across advanceTime/renderNow and keeps explicitDuration on hotSwap', async () => {
    const { canvas } = createInteractiveMockCanvas(640, 360);
    const ctrl = await mountBebouStage(
      canvas,
      (stage) => {
        const card = new Window3D({ id: 'live-card', title: 'Live', width: 200, height: 120 });
        stage.add(card);
        return { card };
      },
      { width: 640, height: 360, duration: 7.0, autoplay: false, preferWebGPU: false }
    );

    const card = ctrl.handles.card as Window3D;
    card.rotY.springTo(30);
    expect(card.rotY.isLive).toBe(true);
    ctrl.renderNow();
    // Live spring must NOT be wiped by renderNow()
    expect(card.rotY.isLive).toBe(true);
    expect(card.rotY.value).toBeGreaterThan(0);

    // hotSwap with duration: undefined must preserve explicitDuration (7.0)
    const swap = ctrl.hotSwap(
      (stage) => {
        const next = new Window3D({ id: 'next', title: 'Next', width: 200, height: 120 });
        stage.add(next);
        return { next };
      },
      { duration: undefined }
    );
    expect(swap.ok).toBe(true);
    expect(ctrl.getDuration()).toBe(7.0);
    ctrl.dispose();
  });

  it('syncs logical canvas dimensions when a scene calls stage.setSize on mount and hotSwap', async () => {
    const { canvas } = createInteractiveMockCanvas(1280, 720);
    const ctrl = await mountBebouStage(
      canvas,
      (stage) => {
        stage.setSize(1080, 1920);
        return {};
      },
      { width: 1280, height: 720, duration: 3, autoplay: false, preferWebGPU: false }
    );

    expect(ctrl.stage.width).toBe(1080);
    expect(ctrl.stage.height).toBe(1920);
    expect(canvas.height).toBeGreaterThan(canvas.width);

    const swap = ctrl.hotSwap((stage) => {
      stage.setSize(1920, 1080);
      return {};
    });
    expect(swap.ok).toBe(true);
    expect(ctrl.stage.width).toBe(1920);
    expect(ctrl.stage.height).toBe(1080);
    expect(canvas.width).toBeGreaterThan(canvas.height);
    ctrl.dispose();
  });
});

describe('mobile 60 FPS helpers (scissor rect & display-fitted scaling)', () => {
  it('computes tight glass scissor rects, skips off-screen slabs, and handles near-plane crossing', () => {
    const P = mat4PerspectiveWebGPU(45, 16 / 9, 10, 4000);
    const V = mat4LookAt([0, 0, 1000], [0, 0, 0], [0, 1, 0]);
    const VP = mat4Multiply(P, V);
    const translate = (x: number, y: number, z: number): Mat4 =>
      new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);

    const centered = computeGlassScissorRect(240, 240, translate(0, 0, 0), VP, 28, 1280, 720);
    expect(centered).not.toBeNull();
    expect(centered![2]).toBeLessThan(700);
    expect(centered![3]).toBeLessThan(600);
    expect(centered![0]).toBeGreaterThan(200);

    const offscreen = computeGlassScissorRect(240, 240, translate(4000, 0, 0), VP, 28, 1280, 720);
    expect(offscreen).toBeNull();

    const nearCross = computeGlassScissorRect(240, 240, translate(0, 0, 995), VP, 28, 1280, 720);
    expect(nearCross).toEqual([0, 0, 1280, 720]);

    expect(rectsOverlap([0, 0, 100, 100], [50, 50, 100, 100])).toBe(true);
    expect(rectsOverlap([0, 0, 100, 100], [100, 0, 100, 100])).toBe(false);
    expect(rectsOverlap([0, 0, 100, 100], [200, 200, 100, 100])).toBe(false);
  });

  it('caps mobile backing resolution to avoid 2560x1440 oversampling while keeping desktop sharp', () => {
    // iPhone portrait: 374 CSS px at 3x DPR -> ~561px backing width (scale ~0.438, NOT 2.0)
    const iphoneScale = computeDisplayFittedScale(1280, 720, 374, 210, 3, true);
    expect(Math.round(1280 * iphoneScale)).toBeGreaterThanOrEqual(480);
    expect(Math.round(1280 * iphoneScale)).toBeLessThanOrEqual(640);

    // Fullscreen landscape mobile -> capped at 960px wide
    const mobileFs = computeDisplayFittedScale(1280, 720, 844, 390, 3, true);
    expect(Math.round(1280 * mobileFs)).toBeLessThanOrEqual(960);

    // Desktop 1280 CSS px at 2x DPR -> crisp 2560px (scale 2.0)
    const desktopScale = computeDisplayFittedScale(1280, 720, 1280, 720, 2, false);
    expect(desktopScale).toBeCloseTo(2.0, 4);

    // Unknown CSS size fallback
    expect(computeDisplayFittedScale(1280, 720, 0, 0, 3, true)).toBe(0.5);
  });
});
