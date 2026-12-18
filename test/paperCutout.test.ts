import { describe, expect, it, vi } from 'vitest';
import {
  boilFrame,
  compileLiveSceneTs,
  PaperBackdrop,
  PaperCaption,
  PaperCard,
  paperNoise01,
  PaperStickman,
  posterizeTime,
  Stage,
} from '../src/index.js';

function createMockCtx() {
  const noop = vi.fn();
  const gradient = { addColorStop: vi.fn() };
  return {
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    scale: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    arc: noop,
    arcTo: noop,
    ellipse: noop,
    rect: noop,
    clip: noop,
    fill: noop,
    stroke: noop,
    fillRect: noop,
    strokeRect: noop,
    fillText: noop,
    strokeText: noop,
    createRadialGradient: vi.fn(() => gradient),
    createLinearGradient: vi.fn(() => gradient),
    measureText: vi.fn((text: string) => ({ width: text.length * 20 })),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    filter: 'none',
  } as unknown as CanvasRenderingContext2D;
}

describe('PaperCutout stop-motion blocks', () => {
  it('posterizes time and boilFrame deterministically', () => {
    expect(posterizeTime(0.0, 10)).toBe(0);
    expect(posterizeTime(0.04, 10)).toBe(0);
    expect(posterizeTime(0.11, 10)).toBeCloseTo(0.1, 6);
    expect(posterizeTime(-0.5, 10)).toBe(0);

    expect(boilFrame(0.0, 8)).toBe(0);
    expect(boilFrame(0.124, 8)).toBe(0);
    expect(boilFrame(0.126, 8)).toBe(1);
    expect(paperNoise01(42)).toBe(paperNoise01(42));
    expect(paperNoise01(42)).toBeGreaterThanOrEqual(0);
    expect(paperNoise01(42)).toBeLessThan(1);
  });

  it('supports Stage.setSize for vertical 9:16 scenes', () => {
    const stage = new Stage();
    expect(stage.width).toBe(1920);
    expect(stage.height).toBe(1080);
    stage.setSize(1080, 1920);
    expect(stage.width).toBe(1080);
    expect(stage.height).toBe(1920);
  });

  it('quantizes PaperBackdrop dirty hashes to boilFps and renders cleanly', () => {
    const bg = new PaperBackdrop({ surface: 'chalkboard', boilFps: 8, windowGobo: true });
    expect(bg.getDirtyHash(0.01)).toBe(bg.getDirtyHash(0.10));
    expect(bg.getDirtyHash(0.01)).not.toBe(bg.getDirtyHash(0.20));

    const ctx = createMockCtx();
    expect(() => bg.renderSurface(ctx, 1080, 1920, 0.35)).not.toThrow();
  });

  it('animates PaperStickman poses and discrete expressions on a Stage', () => {
    const stage = new Stage({ width: 1080, height: 1920 });
    const hero = new PaperStickman({ initialPose: 'shiver', stopMotionFps: 10 });
    stage.add(hero);

    stage.act(({ at }) => [at(0.5, hero.pose('celebrate', { duration: 0.3 }))]);

    stage.seek(0.1);
    expect(hero.expression.value).toBe('shiver');
    expect(hero.getDirtyHash(0.11)).toBe(hero.getDirtyHash(0.18));

    stage.seek(0.9);
    expect(hero.expression.value).toBe('relieved');
    expect(hero.leftArm.value).toBeCloseTo(-138, 0);

    const ctx = createMockCtx();
    for (const expr of [
      'neutral',
      'happy',
      'wince',
      'shock',
      'sweat',
      'relieved',
      'idea',
      'shiver',
    ] as const) {
      hero.expression.set(expr);
      expect(() => hero.renderSurface(ctx, 480, 620, 0.25)).not.toThrow();
    }
  });

  it('renders PaperCard with multi-pass directional stacking elevation shadow and slapIn', () => {
    const stage = new Stage({ width: 1080, height: 1920 });
    const drawIllustration = vi.fn();
    const card = new PaperCard({
      title: 'HEAT CURTAIN',
      subtitle: 'blocks icy window draft',
      badge: '+5°C',
      elevation: 2.2,
      lightOffsetX: -12,
      lightOffsetY: 16,
      opacity: 0,
      drawIllustration,
    });
    stage.add(card);

    stage.act(({ at }) => [
      at(0.2, card.slapIn({ duration: 0.35 })),
      at(0.6, card.highlightProgress.to(1, { duration: 0.3 })),
    ]);

    stage.seek(0);
    expect(card.opacity.value).toBe(0);
    stage.seek(0.25);
    expect(card.elevation.value).toBeGreaterThan(2.2);
    stage.seek(0.7);
    expect(card.opacity.value).toBe(1);
    expect(card.elevation.value).toBeCloseTo(2.2, 2);
    expect(card.highlightProgress.value).toBeGreaterThan(0);

    const ctx = createMockCtx();
    card.renderSurface(ctx, 740, 620, 1.0);
    expect(drawIllustration).toHaveBeenCalledTimes(1);
  });

  it('renders PaperCaption with keyword highlighter and exposes blocks in compileLiveSceneTs', () => {
    const cap = new PaperCaption({
      text: 'WHY SO COLD?',
      highlightWord: 'COLD',
      highlightProgress: 1,
    });
    const ctx = createMockCtx();
    expect(() => cap.renderSurface(ctx, 760, 160, 0.5)).not.toThrow();

    const compiled = compileLiveSceneTs(`
      export default function demo(stage) {
        stage.setSize(1080, 1920);
        const bg = new PaperBackdrop({ surface: 'chalkboard' });
        const guy = new PaperStickman({ initialPose: 'shiver' });
        const card = new PaperCard({ title: 'TEST', elevation: 2 });
        const cap = new PaperCaption({ text: 'HELLO PAPER', highlightWord: 'PAPER' });
        stage.add(bg, guy, card, cap);
      }
    `);
    expect(compiled.ok).toBe(true);
    if (compiled.ok) {
      const stage = new Stage();
      compiled.sceneFn(stage);
      expect(stage.width).toBe(1080);
      expect(stage.height).toBe(1920);
      expect(stage.root.children.length).toBe(4);
    }
  });
});
