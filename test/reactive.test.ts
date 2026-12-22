import { describe, expect, it } from 'vitest';
import { compileAct, lerpColorOKLab, Prop, spring } from '../src/reactive.js';

describe('Prop<T> dual-mode reactive & deterministic evaluation', () => {
  it('supports numbers, Vec2, Vec3, OKLab colors, and discrete states deterministically', () => {
    const num = new Prop(0);
    const v2 = new Prop<[number, number]>([10, 20]);
    const v3 = new Prop({ x: 0, y: 10, z: -50 });
    const col = new Prop('#ff0000');
    const state = new Prop<'idle' | 'active'>('idle');

    compileAct(({ all }) => {
      all(
        num.to(100, { duration: 1.0, ease: 'linear' }),
        v2.to([110, 220], { duration: 1.0, ease: 'linear' }),
        v3.to({ x: 100, y: 50, z: 50 }, { duration: 1.0, ease: 'linear' }),
        col.to('#00ff00', { duration: 1.0, ease: 'linear' }),
        state.to('active', { duration: 1.0 }),
      );
    });

    expect(num.at(0.5)).toBeCloseTo(50, 5);
    expect(v2.at(0.5)).toEqual([60, 120]);
    expect(v3.at(0.5)).toEqual({ x: 50, y: 30, z: 0 });
    expect(state.at(0.49)).toBe('idle');
    expect(state.at(1.0)).toBe('active');

    // OKLab midpoint between #ff0000 and #00ff00 is perceptually brighter than muddy sRGB #808000
    const midHex = col.at(0.5);
    expect(midHex).toMatch(/^#[0-9a-f]{6}$/);
    const rMid = parseInt(midHex.slice(1, 3), 16);
    const gMid = parseInt(midHex.slice(3, 5), 16);
    expect(rMid).toBeGreaterThan(150);
    expect(gMid).toBeGreaterThan(150);

    expect(lerpColorOKLab('#ff0000', '#00ff00', 0)).toBe('#ff0000');
    expect(lerpColorOKLab('#ff0000', '#00ff00', 1)).toBe('#00ff00');
    // Spring overshoot past 1.0 clamps safely to valid hex
    expect(lerpColorOKLab('#ff0000', '#00ff00', 1.35)).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('evaluates analytical spring tracks with 0.000 drift across arbitrary out-of-order seeks', () => {
    const p = new Prop(0);
    compileAct(({ chain }) => {
      chain(
        p.to(200, { ease: spring.snappy }),
        p.to(-50, { ease: spring.gentle }),
        p.to(120, { duration: 1.2, ease: 'easeInOutCubic' }),
      );
    });

    // Sequential stepping at 60 Hz up to t = 1.4
    let seqAt14 = 0;
    for (let f = 0; f <= 84; f++) {
      const t = f / 60;
      p.seek(t);
      if (f === 84) seqAt14 = p.value;
    }

    // Jump far forward to t = 9.0, back to 0.0, then to 1.4 -> exact bit-for-bit equality
    p.seek(9.0);
    void p.value;
    p.seek(0.0);
    void p.value;
    p.seek(1.4);
    expect(p.value).toBe(seqAt14);
  });

  it('runs live 120Hz springTo smoothly without mutating or corrupting timeline tracks', () => {
    const p = new Prop(10);
    compileAct(({ at }) => {
      at(0.5, p.to(100, { duration: 1.0, ease: 'linear' }));
    });

    const baselineAt1 = p.at(1.0);
    expect(baselineAt1).toBeCloseTo(55, 5);

    // Enter live mode and spring toward 300 at 120 Hz
    p.seek(1.0);
    p.springTo(300, spring.snappy);
    expect(p.isLive).toBe(true);

    for (let i = 0; i < 180; i++) {
      p.stepLive(1 / 120);
    }
    expect(p.value).toBeCloseTo(300, 3);

    // Pure timeline evaluation is completely untouched
    expect(p.at(1.0)).toBe(baselineAt1);

    // Exiting live mode via seek or resetLive restores exact timeline value
    p.resetLive();
    expect(p.isLive).toBe(false);
    expect(p.value).toBe(baselineAt1);
  });

  it('is frame-rate invariant across 60Hz vs 120Hz and clamps extreme dt safely', () => {
    const a = new Prop(0);
    const b = new Prop(0);
    a.springTo(100, spring.bouncy);
    b.springTo(100, spring.bouncy);

    for (let i = 0; i < 30; i++) a.stepLive(1 / 60);
    for (let i = 0; i < 60; i++) b.stepLive(1 / 120);
    expect(a.value).toBeCloseTo(b.value, 6);

    // Huge dt (e.g. background tab resume) is clamped to 0.05s with no NaN/explosion
    const c = new Prop(0);
    c.springTo(100, spring.snappy);
    c.stepLive(10.0);
    expect(Number.isFinite(c.value)).toBe(true);
    expect(Math.abs(c.value)).toBeLessThan(200);

    // Non-finite dt (NaN / Infinity) is safely ignored without corrupting live state
    const beforeNan = c.value;
    c.stepLive(Number.NaN);
    c.stepLive(Number.POSITIVE_INFINITY);
    expect(c.value).toBe(beforeNan);
  });

  it('preserves curves across overlapping segments and handles zero-duration spring snaps cleanly', () => {
    // 1. Overlapping easeOutCubic preserves curve before overlap boundary (no distortion)
    const p1 = new Prop(0);
    compileAct(({ at }) => {
      at(0, p1.to(100, { duration: 2.0, ease: 'easeOutCubic' }));
      at(1.0, p1.to(0, { duration: 1.0, ease: 'linear' }));
    });
    // easeOutCubic(0.25) = 1 - 0.75^3 = 0.578125 -> 57.8125
    expect(p1.at(0.5)).toBeCloseTo(57.8125, 4);
    // Continuous at overlap boundary t = 1.0 (easeOutCubic(0.5) = 87.5)
    expect(p1.at(1.0)).toBeCloseTo(87.5, 4);

    // 2. Overlapping spring preserves exact pre-overlap spring trajectory and C0 continuity at boundary
    const ref = new Prop(0);
    compileAct(({ at }) => {
      at(0, ref.to(100, { ease: spring.snappy }));
    });
    const p2 = new Prop(0);
    compileAct(({ at }) => {
      at(0, p2.to(100, { ease: spring.snappy }));
      at(0.15, p2.to(0, { duration: 0.5, ease: 'linear' }));
    });
    expect(p2.at(0.075)).toBeCloseTo(ref.at(0.075), 5);
    expect(p2.at(0.15)).toBeCloseTo(ref.at(0.15), 5);

    // 3. duration: 0 with spring ease snaps permanently to target without jumping back
    const p3 = new Prop(0);
    compileAct(({ at }) => {
      at(1.0, p3.to(100, { duration: 0, ease: spring.snappy }));
    });
    expect(p3.at(0.99)).toBe(0);
    expect(p3.at(1.0)).toBe(100);
    expect(p3.at(1.01)).toBe(100);
    expect(p3.at(2.0)).toBe(100);
  });
});
