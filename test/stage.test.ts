import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import threeActDemo from '../examples/three-act-demo.js';
import { alignTo, Group3D, Node3D, row, spring, stack, Stage } from '../src/index.js';

describe('Stage, Node3D/Group3D hierarchy, act(), layout helpers, and 3-act TS scene', () => {
  it('supports Issue #2 choreography API verbatim with statement-style stage.act()', () => {
    const stage = new Stage({ width: 1280, height: 720, fps: 60 });
    const rig = new Group3D({ z: 0 });
    stage.add(rig);

    stage.act(({ chain, all }) => {
      chain(
        all(
          stage.camera.flyTo({ x: 0, y: 20, z: 680, lookAt: rig }, { ease: spring.snappy }),
          rig.rotY.to(-18, { duration: 0.8 }),
        ),
        rig.z.to(120, { ease: spring.gentle }),
      );
    });

    expect(stage.duration).toBeGreaterThan(1.0);
    stage.seek(0);
    expect(rig.rotY.value).toBe(0);
    expect(rig.z.value).toBe(0);

    stage.seek(0.8);
    expect(rig.rotY.value).toBeCloseTo(-18, 3);
    expect(stage.camera.z.value).toBeCloseTo(680, 0);

    stage.seek(stage.duration + 0.5);
    expect(rig.z.value).toBeCloseTo(120, 1);
  });

  it('proves stage.seek(t) is 100% order-independent bit-for-bit on a <45-line 3-act TS scene', () => {
    const srcPath = resolve(process.cwd(), 'examples/three-act-demo.ts');
    const lineCount = readFileSync(srcPath, 'utf8').trim().split('\n').length;
    expect(lineCount).toBeLessThan(45);

    const stage = new Stage({ width: 1920, height: 1080, fps: 60 });
    const { rig, cards, badge } = threeActDemo(stage);

    const snapshot = () => ({
      camPos: stage.camera.position.value,
      camTarget: stage.camera.target.value,
      bg: stage.background.value,
      rigRotY: rig.rotY.value,
      rigZ: rig.z.value,
      cardOpacities: cards.map((c) => c.opacity.value),
      card1Emissive: cards[1].emissive.value,
      badgeOpacity: badge.opacity.value,
    });

    // Sequential stepping at 60 Hz to t = 4.2 (frame 252)
    let seqAt42: ReturnType<typeof snapshot> | null = null;
    for (let f = 0; f <= 252; f++) {
      stage.seek(f / 60);
      if (f === 252) seqAt42 = snapshot();
    }

    // Seek out of order: t = 9.0 -> t = 0.0 -> t = 4.2
    stage.seek(9.0);
    void snapshot();
    stage.seek(0.0);
    void snapshot();
    stage.seek(4.2);
    expect(snapshot()).toEqual(seqAt42);

    // Live handle mutation does not corrupt timeline tracks
    rig.rotY.springTo(35, spring.snappy);
    for (let i = 0; i < 120; i++) stage.stepLive(1 / 120);
    expect(rig.rotY.value).toBeCloseTo(35, 2);

    stage.seek(4.2);
    expect(snapshot()).toEqual(seqAt42);
  });

  it('computes nested 3D world transform matrices accurately and guards against cycles', () => {
    const parent = new Group3D({ id: 'parent', x: 10, y: 20, z: 30, rotY: 90 });
    const child = new Node3D({ id: 'child', x: 100, y: 0, z: 0 });
    parent.add(child);

    // Right-handed +90 deg around Y maps +X (100, 0, 0) -> (0, 0, -100)
    const [wx, wy, wz] = child.getWorldPosition(0);
    expect(wx).toBeCloseTo(10, 4);
    expect(wy).toBeCloseTo(20, 4);
    expect(wz).toBeCloseTo(-70, 4);

    // Re-parenting removes from previous parent cleanly
    const other = new Group3D({ id: 'other' });
    other.add(child);
    expect(parent.children).toHaveLength(0);
    expect(other.children).toEqual([child]);

    // Cycle detection throws
    expect(() => child.add(other)).toThrow(/Cycle detected/);
    expect(() => other.add(other)).toThrow(/child of itself/);
  });

  it('lays out nodes cleanly with row(), stack(), and alignTo()', () => {
    const a = new Node3D({ width: 100, height: 40 });
    const b = new Node3D({ width: 200, height: 80 });
    row([a, b], { gap: 20, x: 0, y: 0, align: 'center' });
    // Total width = 320 -> [-160..+160]; a center = -110, b center = +60
    expect(a.x.value).toBeCloseTo(-110, 5);
    expect(b.x.value).toBeCloseTo(60, 5);
    expect(a.y.value).toBe(0);

    const c = new Node3D({ width: 100, height: 60 });
    const d = new Node3D({ width: 100, height: 40 });
    stack([c, d], { gap: 20, x: 50, y: 0 });
    // Total height = 120 -> [+60..-60]; c center = +30, d center = -40
    expect(c.y.value).toBeCloseTo(30, 5);
    expect(d.y.value).toBeCloseTo(-40, 5);
    expect(c.x.value).toBe(50);

    const badge = new Node3D({ width: 60, height: 20 });
    alignTo(badge, c, 'right', 16);
    expect(badge.x.value).toBeCloseTo(50 + (100 + 60) * 0.5 + 16, 5);
    expect(badge.y.value).toBeCloseTo(30, 5);

    alignTo(badge, c, 'front', 80);
    expect(badge.z.value).toBeCloseTo(80, 5);
  });

  it('attaches an external soundtrack via stage.soundtrack() with deterministic FFT bands', () => {
    const sr = 48000;
    const pcm = new Float32Array(sr);
    for (let i = 0; i < sr; i++) {
      pcm[i] = 0.7 * Math.sin((2 * Math.PI * 100 * i) / sr);
    }
    const stage = new Stage();
    const audio = stage.soundtrack({ left: pcm, sampleRate: sr });
    expect(audio.loaded).toBe(true);
    expect(audio.bass(0.5)).toBeGreaterThan(0.85);
    expect(audio.rms(0.5)).toBeGreaterThan(0.85);
    expect(stage.getSoundtrack()).toBe(audio);
  });

  it('tracks moving lookAt nodes at destination time regardless of argument order inside all()', () => {
    const stage = new Stage();
    const rig = new Group3D({ x: 0, y: 100, z: 0 });
    stage.add(rig);

    stage.act(({ all }) => {
      all(
        stage.camera.flyTo({ x: 0, y: 100, z: 600, lookAt: rig }, { duration: 1.0, ease: 'linear' }),
        rig.x.to(200, { duration: 1.0, ease: 'linear' }),
        rig.y.to(250, { duration: 1.0, ease: 'linear' }),
      );
    });

    stage.seek(1.0);
    expect(rig.getWorldPosition(1.0)).toEqual([200, 250, 0]);
    expect(stage.camera.target.value).toEqual([200, 250, 0]);
  });
});
