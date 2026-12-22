import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  AudioOrb3D,
  CodeStream,
  compileLiveSceneTs,
  createSoundtrackHandle,
  Cursor3D,
  Group3D,
  HtmlSurface,
  Node3D,
  Stage,
  Terminal3D,
  tokenizeCodeLine,
  VideoPlate,
  Window3D,
  type RenderAssetSource,
} from '../src/index.js';

function createMockCtx(): CanvasRenderingContext2D {
  const ctx: Record<string, unknown> = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    rect: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    arcTo: vi.fn(),
    arc: vi.fn(),
    ellipse: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillText: vi.fn(),
    drawImage: vi.fn(),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    measureText: vi.fn((text: string) => ({ width: text.length * 8 })),
  };
  return ctx as unknown as CanvasRenderingContext2D;
}

describe('Living UI & Media Primitives (M2.2)', () => {
  it('Window3D supports popOut/popIn Z-elevation, cast shadow dirty hashing, and surface rendering', () => {
    const stage = new Stage({ width: 1280, height: 720, fps: 60 });
    const win = new Window3D({
      id: 'main-win',
      title: 'Inspector',
      chrome: 'macos',
      theme: 'light',
      width: 900,
      height: 560,
    });
    const card = new Node3D({ id: 'card-1', x: 40, y: -20, z: 0, width: 260, height: 140 });
    win.add(card);
    stage.add(win);

    expect(win.castShadow).toBe(true);
    const hashAtRest0 = win.getDirtyHash(0);
    const hashAtRest1 = win.getDirtyHash(0.1);
    expect(hashAtRest0).toBe(hashAtRest1);

    stage.act(({ chain }) => {
      chain(win.popOut(card, { z: 80, scale: 1.05, duration: 0.4 }), win.popIn(card, { duration: 0.4 }));
    });

    // At peak popOut (t = 0.4)
    expect(card.z.at(0.4)).toBeGreaterThan(60);
    expect(card.scaleX.at(0.4)).toBeGreaterThan(1.02);
    const hashPopped = win.getDirtyHash(0.4);
    expect(hashPopped).not.toBe(hashAtRest0);

    // After popIn settles (t = 1.5)
    expect(card.z.at(1.5)).toBeCloseTo(0, 1);
    expect(card.scaleX.at(1.5)).toBeCloseTo(1, 2);

    // Render surface with elevated child shadow + browser chrome
    const ctx = createMockCtx();
    win.renderSurface(ctx, 900, 560, 0.4);
    expect(ctx.fill).toHaveBeenCalled();

    const browserWin = new Window3D({
      chrome: 'browser',
      url: 'https://motion.bebou.app',
      theme: 'dark',
    });
    browserWin.renderSurface(createMockCtx(), 960, 600, 0);
  });

  it('CodeStream & Terminal3D stream progressively, highlight diff rows, and keep stable dirty hashes between cursor blinks', () => {
    const stage = new Stage({ width: 1280, height: 720, fps: 60 });
    const diffCode = ['@@ -1,2 +1,2 @@', '-const fps = 60;', '+const fps = 120;'].join('\n');
    const code = new CodeStream({
      code: diffCode,
      language: 'diff',
      theme: 'light',
      focusLines: [3],
      progress: 0,
    });
    const term = new Terminal3D({
      lines: [
        { text: 'npm run ci', kind: 'cmd' },
        { text: '✓ 142 tests passed', kind: 'ok' },
        { text: '0 warnings', kind: 'dim' },
      ],
      progress: 0,
    });
    stage.add(code, term);

    stage.act(({ all }) => {
      all(code.stream({ duration: 1.0 }), term.run({ duration: 1.0 }));
    });

    expect(code.getVisibleCharCount(0)).toBe(0);
    expect(code.getVisibleCharCount(0.5)).toBe(Math.round(diffCode.length * 0.5));
    expect(code.getVisibleCharCount(1.0)).toBe(diffCode.length);

    // Stable dirty hash within the same 2Hz cursor blink half-period after completion
    expect(code.getDirtyHash(1.05)).toBe(code.getDirtyHash(1.4));
    expect(code.getDirtyHash(1.05)).not.toBe(code.getDirtyHash(1.6));
    expect(term.getDirtyHash(1.05)).toBe(term.getDirtyHash(1.4));
    expect(term.getDirtyHash(1.05)).not.toBe(term.getDirtyHash(1.6));

    // Diff tokenizer classifies hunk, del, add cleanly
    expect(tokenizeCodeLine('@@ -1,2 +1,2 @@', 'diff')[0].kind).toBe('diffHunk');
    expect(tokenizeCodeLine('-old', 'diff')[0].kind).toBe('diffDel');
    expect(tokenizeCodeLine('+new', 'diff')[0].kind).toBe('diffAdd');

    // Render both surfaces cleanly
    const codeCtx = createMockCtx();
    code.renderSurface(codeCtx, 840, 520, 1.0);
    expect(codeCtx.fillRect).toHaveBeenCalled();

    const termCtx = createMockCtx();
    term.renderSurface(termCtx, 760, 420, 1.0);
    expect(termCtx.fillText).toHaveBeenCalled();
  });

  it('Cursor3D.click(button) lands dead-center on a 3D-rotated nested Group3D child with scale dip and ripple', () => {
    const stage = new Stage({ width: 1280, height: 720, fps: 60 });
    const panel = new Group3D({ id: 'panel', x: 50, y: 20, z: 0, rotY: 30 });
    const button = new Node3D({ id: 'cta', x: 120, y: -40, z: 10, width: 180, height: 48 });
    panel.add(button);

    const cursor = new Cursor3D({ id: 'cursor', x: -300, y: 200, z: 80 });
    stage.add(panel, cursor);

    expect(cursor.renderOrder).toBe(100);
    expect(cursor.castShadow).toBe(false);

    stage.act(() => {
      cursor.click(button, {
        duration: 0.6,
        pressDuration: 0.1,
        releaseDuration: 0.2,
        rippleDuration: 0.4,
        targetDipScale: 0.92,
        zOffset: 4,
      });
    });

    // Compute exact expected world target of (0, 0, 4) in button's rotated local space
    const wm = button.getWorldMatrix(0.6);
    const expectedX = wm[8] * 4 + wm[12];
    const expectedY = wm[9] * 4 + wm[13];
    const expectedZ = wm[10] * 4 + wm[14];

    const arrived = cursor.position.at(0.6);
    expect(arrived[0]).toBeCloseTo(expectedX, 3);
    expect(arrived[1]).toBeCloseTo(expectedY, 3);
    expect(arrived[2]).toBeCloseTo(expectedZ, 3);

    // During press (t = 0.7): pressed == 1, cursor scale dipped, button scale dipped
    expect(cursor.pressed.at(0.7)).toBeCloseTo(1, 3);
    expect(cursor.scaleX.at(0.7)).toBeCloseTo(0.86, 3);
    expect(button.scaleX.at(0.7)).toBeLessThan(0.97);

    // Mid-ripple (t = 0.85): ripple expanding, pressed returning to 0
    const midRipple = cursor.rippleProgress.at(0.85);
    expect(midRipple).toBeGreaterThan(0.1);
    expect(midRipple).toBeLessThan(1.0);

    // End of click + ripple (t = 1.4): settled cleanly
    expect(cursor.pressed.at(1.4)).toBeCloseTo(0, 3);
    expect(cursor.rippleProgress.at(1.4)).toBeCloseTo(1, 3);
    expect(button.scaleX.at(1.4)).toBeCloseTo(1, 2);

    cursor.renderSurface(createMockCtx(), 64, 64, 0.85);
  });

  it('VideoPlate maps trimStart/playbackRate/loop, supports zero-copy fast path, and awaits video seeked', async () => {
    const fakeBitmap = {
      width: 640,
      height: 360,
      close: vi.fn(),
    } as unknown as ImageBitmap;

    const frameAt = vi.fn((mediaT: number) => (mediaT >= 0 ? fakeBitmap : null));
    const provider = {
      width: 640,
      height: 360,
      duration: 5,
      frameAt,
    };

    const plate = new VideoPlate({
      source: provider,
      trimStart: 2,
      playbackRate: 1.5,
      loop: true,
      radius: 0,
      borderWidth: 0,
    });

    expect(plate.getDirtyHash(0)).toBeNull();
    expect(plate.getMediaTime(0)).toBeCloseTo(2, 5);
    expect(plate.getMediaTime(4)).toBeCloseTo(3, 5); // (2 + 6) % 5 = 3
    expect(plate.getTextureSource(1)).toBe(fakeBitmap);
    expect(frameAt).toHaveBeenCalledWith(3.5);

    // With rounded corners, getTextureSource returns null so renderSurface clips it
    const rounded = new VideoPlate({ source: provider, radius: 16, borderWidth: 2 });
    expect(rounded.getTextureSource(1)).toBeNull();
    const ctx = createMockCtx();
    rounded.renderSurface(ctx, 640, 360, 1);
    expect(ctx.clip).toHaveBeenCalled();
    expect(ctx.drawImage).toHaveBeenCalled();
    expect(ctx.stroke).toHaveBeenCalled();

    // Non-looping clamps at duration
    const clamped = new VideoPlate({ source: provider, trimStart: 1, playbackRate: 2, loop: false });
    expect(clamped.getMediaTime(10)).toBe(5);

    // HTMLVideoElement prepare(t) sets currentTime and resolves on 'seeked'
    const listeners = new Map<string, () => void>();
    const mockVideo = {
      readyState: 4,
      videoWidth: 1280,
      videoHeight: 720,
      duration: 10,
      _currentTime: 0,
      get currentTime() {
        return this._currentTime;
      },
      set currentTime(v: number) {
        this._currentTime = v;
        const cb = listeners.get('seeked');
        if (cb) queueMicrotask(cb);
      },
      addEventListener: vi.fn((ev: string, cb: () => void) => listeners.set(ev, cb)),
      removeEventListener: vi.fn((ev: string) => listeners.delete(ev)),
    } as unknown as HTMLVideoElement;

    const vidPlate = new VideoPlate({ source: mockVideo, trimStart: 1, radius: 0, borderWidth: 0 });
    await vidPlate.prepare(2.5);
    expect(mockVideo.currentTime).toBeCloseTo(3.5, 5);
    expect(vidPlate.getTextureSource(2.5)).toBe(mockVideo);
  });

  it('HtmlSurface hashes deterministically, caches hits, evicts LRU bitmaps with close(), and cleans up on dispose()', async () => {
    const bitmaps: Array<{ id: number; close: ReturnType<typeof vi.fn> }> = [];
    let rasterCalls = 0;

    const rasterizer = vi.fn(async () => {
      rasterCalls++;
      const bmp = {
        id: rasterCalls,
        width: 640,
        height: 360,
        close: vi.fn(),
      };
      bitmaps.push(bmp);
      return bmp as unknown as RenderAssetSource;
    });

    const surface = new HtmlSurface({
      html: (t) => `<div>Frame ${Math.floor(t)}</div>`,
      css: '.card { color: #18181B; }',
      width: 320,
      height: 180,
      dpr: 2,
      maxCacheEntries: 3,
      rasterizer,
    });

    // Deterministic hash for same evaluated output
    expect(surface.evaluateHtml(0.1).hash).toBe(surface.evaluateHtml(0.9).hash);
    expect(surface.evaluateHtml(0.1).hash).not.toBe(surface.evaluateHtml(1.1).hash);

    // Prepare frame 0 twice -> single raster call
    await surface.prepare(0);
    await surface.prepare(0.5);
    expect(rasterCalls).toBe(1);
    expect(surface.getTextureSource(0)).toBe(bitmaps[0]);

    // Fill cache to capacity (0, 1, 2)
    await surface.prepare(1);
    await surface.prepare(2);
    expect(rasterCalls).toBe(3);

    // Touch key 0 so key 1 becomes least-recently-used
    expect(surface.getTextureSource(0)).toBe(bitmaps[0]);

    // Insert key 3 -> evicts key 1 and calls close() on bitmaps[1]
    await surface.prepare(3);
    expect(rasterCalls).toBe(4);
    expect(bitmaps[1].close).toHaveBeenCalledTimes(1);
    expect(bitmaps[0].close).not.toHaveBeenCalled();

    // dispose() closes remaining cached bitmaps (0, 2, 3)
    surface.dispose();
    expect(bitmaps[0].close).toHaveBeenCalledTimes(1);
    expect(bitmaps[2].close).toHaveBeenCalledTimes(1);
    expect(bitmaps[3].close).toHaveBeenCalledTimes(1);
    expect(surface.getTextureSource(0)).toBeNull();
  });

  it('AudioOrb3D samples deterministic pulse, reacts to real SoundtrackHandle (explicit and Stage-bound), and renders cleanly', () => {
    const stage = new Stage({ width: 1280, height: 720, fps: 60 });
    const rig = new Group3D({ id: 'orb-rig' });
    const orb = new AudioOrb3D({ id: 'orb-1', radius: 150, ribbons: 28, pearls: 48 });
    rig.add(orb);
    stage.add(rig);

    expect(orb.getDirtyHash(0)).toBeNull();
    expect(orb.getDirtyHash(1.25)).toBeNull();

    // Deterministic synthetic pulse when no soundtrack is attached
    const pulseA = orb.sampleBands(1.25);
    const pulseB = orb.sampleBands(1.25);
    expect(pulseA).toEqual(pulseB);
    expect(pulseA.rms).toBeGreaterThan(0);
    expect(pulseA.rms).toBeLessThanOrEqual(1);
    expect(pulseA.bass).toBeGreaterThanOrEqual(0);
    expect(pulseA.mid).toBeGreaterThanOrEqual(0);
    expect(pulseA.high).toBeGreaterThanOrEqual(0);

    // Synthesize a 1-second 90 Hz bass sine PCM buffer and attach via Stage
    const sr = 24000;
    const pcm = new Float32Array(sr);
    for (let i = 0; i < sr; i++) {
      pcm[i] = Math.sin((2 * Math.PI * 90 * i) / sr) * 0.85;
    }
    const stageTrack = stage.soundtrack({ left: pcm, sampleRate: sr });
    expect(stageTrack.loaded).toBe(true);

    // Orb automatically discovers stage.getSoundtrack() through parent Group3D
    const bassBands = orb.sampleBands(0.5);
    expect(bassBands.bass).toBeGreaterThan(0.5);
    expect(bassBands.bass).toBeGreaterThan(bassBands.high);

    // Explicit setSoundtrack overrides stage soundtrack with a high-frequency 4000 Hz tone
    const hiPcm = new Float32Array(sr);
    for (let i = 0; i < sr; i++) {
      hiPcm[i] = Math.sin((2 * Math.PI * 4000 * i) / sr) * 0.85;
    }
    const hiHandle = createSoundtrackHandle({ left: hiPcm, sampleRate: sr });
    orb.setSoundtrack(hiHandle);
    const highBands = orb.sampleBands(0.5);
    expect(highBands.high).toBeGreaterThan(0.5);
    expect(highBands.high).toBeGreaterThan(highBands.bass);

    // Render surface executes cleanly without throwing
    const ctx = createMockCtx();
    orb.renderSurface(ctx, 510, 510, 0.5);
    expect(ctx.stroke).toHaveBeenCalled();
    expect(ctx.fill).toHaveBeenCalled();
  });

  it('All 5 flagship showcase examples compile via compileLiveSceneTs and seek cleanly with finite camera matrices', () => {
    const exampleFiles = [
      'examples/showcase-audio-orb.ts',
      'examples/showcase-gothic-castle.ts',
      'examples/showcase-3d-product-launch.ts',
      'examples/showcase-dither-ascii-brand.ts',
      'examples/showcase-pixel-crt-trailer.ts',
    ];

    for (const relPath of exampleFiles) {
      const absPath = resolve(process.cwd(), relPath);
      const source = readFileSync(absPath, 'utf8');
      const compiled = compileLiveSceneTs(source);
      expect(compiled.ok, `${relPath} failed to compile: ${compiled.ok ? '' : compiled.error}`).toBe(true);
      if (!compiled.ok) continue;

      const stage = new Stage({ width: 1280, height: 720, fps: 60 });
      compiled.sceneFn(stage);

      for (const t of [0, 2.5, 5.0]) {
        stage.seek(t);
        const vp = stage.camera.getViewProjectionMatrix(1280 / 720, t);
        expect(vp.length).toBe(16);
        for (let i = 0; i < 16; i++) {
          expect(Number.isFinite(vp[i]), `${relPath} produced non-finite VP[${i}] at t=${t}`).toBe(true);
        }

        // Verify custom renderSurface nodes also execute cleanly at each seek point
        stage.traverse((node) => {
          if (typeof node.renderSurface === 'function') {
            const w = Math.max(64, node.width.at(t) || 256);
            const h = Math.max(64, node.height.at(t) || 256);
            node.renderSurface(createMockCtx(), w, h, t);
          }
        });
      }
    }
  });
});
