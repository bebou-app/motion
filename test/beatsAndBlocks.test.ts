import { describe, expect, it, vi } from 'vitest';
import {
  BeatGrid,
  Camera3D,
  CommandPalette3D,
  compileLiveSceneTs,
  createBeatGrid,
  EdgeGlowFrame,
  KineticWord,
  kineticSequence,
  LetterPortal,
  LIQUID_GLASS_3D_WGSL,
  LIQUID_GLASS_MATERIAL_INDEX,
  LIQUID_GLASS_MATERIAL_PRESETS,
  LIQUID_GLASS_OPTICS_MODE_INDEX,
  LIQUID_GLASS_UNIFORM_BYTES,
  LiquidGlass3D,
  mat4FromTRS,
  mat4Identity,
  mat4Invert,
  mat4Multiply,
  MetricCounter,
  Node3D,
  packLiquidGlassUniforms,
  ProductCard3D,
  SpecScrollWall,
  Stage,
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
    measureText: vi.fn((text: string) => ({ width: text.length * 10 })),
  };
  return ctx as unknown as CanvasRenderingContext2D;
}

describe('BeatGrid & stage.beats()', () => {
  it('computes exact beat, bar, duration, range, and fractional timings', () => {
    const stage = new Stage({ width: 1920, height: 1080, fps: 60 });
    const beat = stage.beats(120, { offset: 0.25, beatsPerBar: 4 });

    expect(beat).toBeInstanceOf(BeatGrid);
    expect(beat.bpm).toBe(120);
    expect(beat.offset).toBe(0.25);
    expect(beat.beatsPerBar).toBe(4);
    expect(beat.secPerBeat).toBeCloseTo(0.5, 6);
    expect(beat.secPerBar).toBeCloseTo(2.0, 6);

    expect(beat.at(0)).toBeCloseTo(0.25, 6);
    expect(beat.at(2.5)).toBeCloseTo(1.5, 6);
    expect(beat.dur(3)).toBeCloseTo(1.5, 6);
    expect(beat.dur(-2)).toBe(0);
    expect(beat.bar(0)).toBeCloseTo(0.25, 6);
    expect(beat.bar(1, 2)).toBeCloseTo(3.25, 6);

    const r = beat.range(2, 6);
    expect(r.start).toBeCloseTo(1.25, 6);
    expect(r.end).toBeCloseTo(3.25, 6);
    expect(r.duration).toBeCloseTo(2.0, 6);
  });

  it('rejects non-positive or non-finite BPM and invalid options', () => {
    expect(() => createBeatGrid(0)).toThrow(RangeError);
    expect(() => createBeatGrid(-128)).toThrow(RangeError);
    expect(() => createBeatGrid(Number.NaN)).toThrow(RangeError);
    expect(() => createBeatGrid(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => createBeatGrid(120, { beatsPerBar: 0 })).toThrow(RangeError);
    expect(() => createBeatGrid(120, { offset: Number.NaN })).toThrow(RangeError);
  });

  it('produces deterministic exponential beat pulses with subdivisions', () => {
    const beat = createBeatGrid(120, { offset: 0.5 });

    // Before offset -> 0
    expect(beat.pulse(0)).toBe(0);
    expect(beat.pulse(0.49)).toBe(0);

    // Exact beats -> 1.0 (even across irrational BPM ratios)
    expect(beat.pulse(0.5)).toBeCloseTo(1, 6);
    expect(beat.pulse(1.0)).toBeCloseTo(1, 6);
    expect(beat.pulse(1.5)).toBeCloseTo(1, 6);

    const beat132 = createBeatGrid(132);
    for (let i = 0; i < 16; i++) {
      expect(beat132.pulse(beat132.at(i))).toBeCloseTo(1, 6);
    }

    // Halfway between beats decays by exp(-decay * 0.5)
    expect(beat.pulse(0.75, { decay: 6 })).toBeCloseTo(Math.exp(-3), 6);

    // Eighth-note subdivision peaks at 0.25s intervals
    expect(beat.pulse(0.75, { subdivisions: 2 })).toBeCloseTo(1, 6);
    expect(beat.pulse(0.625, { subdivisions: 2, decay: 4 })).toBeCloseTo(Math.exp(-2), 6);
  });

  it('schedules deterministic actions via on() and sequence()', () => {
    const stage = new Stage();
    const beat = stage.beats(120); // 0.5s per beat
    const a = new Node3D({ id: 'a', x: 0, opacity: 0 });
    const b = new Node3D({ id: 'b', x: 0, opacity: 0 });
    stage.add(a, b);

    const factoryCalls: Array<[number, number, number]> = [];
    stage.act(() => {
      beat.on(2, a.opacity.to(1, { duration: 0 }), a.x.to(100, { duration: beat.dur(1), ease: 'linear' }));
      beat.sequence(4, 1, [
        b.opacity.to(1, { duration: 0 }),
        (t, dur, idx) => {
          factoryCalls.push([t, dur, idx]);
          return b.x.to(200, { duration: dur, ease: 'linear' });
        },
      ]);
    });

    expect(a.opacity.at(0.99)).toBe(0);
    expect(a.opacity.at(1.0)).toBe(1);
    expect(a.x.at(1.25)).toBeCloseTo(50, 4);
    expect(a.x.at(1.5)).toBeCloseTo(100, 4);

    expect(b.opacity.at(1.99)).toBe(0);
    expect(b.opacity.at(2.0)).toBe(1);
    expect(factoryCalls).toEqual([[2.5, 0.5, 1]]);
    expect(b.x.at(2.75)).toBeCloseTo(100, 4);
    expect(b.x.at(3.0)).toBeCloseTo(200, 4);
  });
});

describe('KineticWord & kineticSequence', () => {
  it('executes hard background flips, exact beat opacity handoffs, scale punch, and clean hide', () => {
    const stage = new Stage({ background: '#09090B' });
    const beat = stage.beats(120); // 0.5s per beat

    stage.act(() => {
      kineticSequence(
        stage,
        beat,
        [
          { text: '3', beats: 1, theme: 'dark', nested: '2' },
          { text: 'Blink.', beats: 1, theme: 'light' },
          { text: 'WebGPU', beats: 2, theme: 'dark', gradient: ['#F97316', '#EC4899', '#8B5CF6'], accentIcon: 'bolt' },
        ],
        { startBeat: 1, punchScale: 1.08 }
      );
    });

    const words = stage.root.children.filter((n): n is KineticWord => n instanceof KineticWord);
    expect(words).toHaveLength(3);

    // Before startBeat (t < 0.5): all hidden
    expect(words[0].opacity.at(0.49)).toBe(0);
    expect(words[1].opacity.at(0.49)).toBe(0);
    expect(words[2].opacity.at(0.49)).toBe(0);

    // Beat 1 (t = 0.5): word 0 visible, dark bg, scale punch starts at 1.08 -> settles to 1.0
    expect(stage.background.at(0.5).toLowerCase()).toBe('#09090b');
    expect(words[0].opacity.at(0.5)).toBe(1);
    expect(words[1].opacity.at(0.5)).toBe(0);
    expect(words[0].scaleX.at(0.5)).toBeCloseTo(1.08, 4);
    expect(words[0].scaleX.at(0.7)).toBeCloseTo(1, 4);

    // Beat 2 (t = 1.0): hard flip to light bg, word 0 snaps to 0, word 1 snaps to 1
    expect(stage.background.at(1.0).toLowerCase()).toBe('#ffffff');
    expect(words[0].opacity.at(1.0)).toBe(0);
    expect(words[1].opacity.at(1.0)).toBe(1);
    expect(words[2].opacity.at(1.0)).toBe(0);

    // Beat 3 (t = 1.5): flip back to dark bg, word 2 visible
    expect(stage.background.at(1.5).toLowerCase()).toBe('#09090b');
    expect(words[1].opacity.at(1.5)).toBe(0);
    expect(words[2].opacity.at(1.5)).toBe(1);

    // End of sequence at beat 5 (t = 2.5): final word hides cleanly
    expect(words[2].opacity.at(2.49)).toBe(1);
    expect(words[2].opacity.at(2.5)).toBe(0);

    // Static dirty hash + renderSurface on all 3 words
    for (const w of words) {
      expect(w.getDirtyHash(0)).toBe(w.getDirtyHash(2));
      const ctx = createMockCtx();
      w.renderSurface(ctx, 1380, 520, 0);
      expect(ctx.fillText).toHaveBeenCalled();
    }
  });

  it('renders rich multi-segment words with kickers, subtext, and inline icons', () => {
    const kw = new KineticWord({
      text: 'Motion',
      kicker: 'BEBOU MOTION V2',
      subtext: '60/120fps WebGPU',
      segments: [
        { text: 'Pure ', color: '#FFFFFF' },
        { text: 'Speed', gradient: ['#FFD23F', '#EC4899'], icon: 'spark', iconColor: '#FFD23F' },
      ],
    });
    const ctx = createMockCtx();
    kw.renderSurface(ctx, 1380, 520, 0);
    expect(ctx.fillText).toHaveBeenCalled();
    expect(ctx.createLinearGradient).toHaveBeenCalled();
  });
});

describe('LetterPortal', () => {
  it('picks optical counter glyph, holds word, accelerates scale exponentially, flips bg, and exits cleanly', () => {
    const stage = new Stage({ background: '#09090B' });
    const portal = new LetterPortal({ word: 'Motion', theme: 'light', accentColor: '#18181B' });
    stage.add(portal);

    expect(portal.focusIndex).toBe(1); // 'o' in 'Motion'
    expect(portal.opacity.at(0)).toBe(0);

    stage.act(({ at }) => {
      at(1.0, portal.dive(stage, { duration: 1.0, holdRatio: 0.3, nextBg: '#121216' }));
    });

    // Before dive
    expect(portal.opacity.at(0.99)).toBe(0);

    // At start of dive (t = 1.0): snaps to white bg, opacity 1, scale 1
    expect(stage.background.at(1.0).toLowerCase()).toBe('#ffffff');
    expect(portal.opacity.at(1.0)).toBe(1);
    expect(portal.scaleX.at(1.0)).toBeCloseTo(1, 4);

    // During hold (t = 1.25 < 1.3): stays at scale 1
    expect(portal.scaleX.at(1.25)).toBeCloseTo(1, 4);

    // During exponential zoom (t = 1.85): accelerating strongly
    expect(portal.scaleX.at(1.85)).toBeGreaterThan(4);
    expect(stage.background.at(1.85).toLowerCase()).toBe('#ffffff');

    // After 92% flip (t = 1.94): background switches to nextBg while still fading cleanly
    expect(stage.background.at(1.94).toLowerCase()).toBe('#121216');
    expect(portal.opacity.at(1.94)).toBeGreaterThan(0);

    // At 100% (t = 2.0): settles cleanly to opacity 0
    expect(portal.opacity.at(2.0)).toBeCloseTo(0, 4);

    expect(portal.getDirtyHash(0)).toBe(portal.getDirtyHash(1.5));
    const ctx = createMockCtx();
    portal.renderSurface(ctx, 1480, 836, 1.5);
    expect(ctx.fillText).toHaveBeenCalledTimes(6);
  });
});

describe('EdgeGlowFrame, ProductCard3D, SpecScrollWall, CommandPalette3D, MetricCounter', () => {
  it('EdgeGlowFrame registers intensity prop, ignites/extinguishes, quantizes hash at 60 Hz, and renders', () => {
    const stage = new Stage();
    const frame = new EdgeGlowFrame({ opacity: 0, intensity: 0 });
    stage.add(frame);

    expect(frame.stylize).toBe(false);
    expect(frame.bloomBoost.initial).toBeCloseTo(0.65, 4);
    expect(frame.getProps()).toContain(frame.intensity);

    stage.act(({ chain }) => {
      chain(frame.ignite({ duration: 0.4 }), frame.extinguish({ duration: 0.3 }));
    });

    expect(frame.opacity.at(0)).toBeCloseTo(0, 4);
    expect(frame.opacity.at(0.4)).toBeCloseTo(1, 4);
    expect(frame.intensity.at(0.4)).toBeCloseTo(1, 4);
    expect(frame.opacity.at(0.7)).toBeCloseTo(0, 4);

    // 60 Hz time quantization in dirty hash
    expect(frame.getDirtyHash(0.5)).not.toBe(frame.getDirtyHash(0.55));
    expect(frame.getDirtyHash(0.5)).toBe(frame.getDirtyHash(0.5 + 0.001));

    const ctx = createMockCtx();
    frame.renderSurface(ctx, 1480, 836, 0.4);
    expect(ctx.stroke).toHaveBeenCalled();
    expect(ctx.createLinearGradient).toHaveBeenCalled();
  });

  it('ProductCard3D supports silicon, bento, and glass variants with spring reveal', () => {
    const stage = new Stage();
    const silicon = new ProductCard3D({
      variant: 'silicon',
      kicker: 'ENGINE',
      title: 'WebGPU',
      subtitle: 'Linear HDR Pipeline',
    });
    const bento = new ProductCard3D({
      variant: 'bento',
      theme: 'light',
      kicker: 'RUNTIME',
      title: 'Zero Video',
      subtitle: 'Live Interactive Web Embeds',
      pills: ['120 Hz Live', '0 KB Video', 'MIT'],
    });
    const glass = new ProductCard3D({
      variant: 'glass',
      kicker: 'SPATIAL',
      title: 'Refraction',
      subtitle: 'Physical Glass Shader',
    });
    stage.add(silicon, bento, glass);

    expect(silicon.width.initial).toBe(520);
    expect(silicon.height.initial).toBe(520);
    expect(bento.width.initial).toBe(780);
    expect(glass.glass).toBeDefined();
    expect(glass.glass?.ior).toBeCloseTo(1.14, 3);

    stage.act(() => {
      silicon.reveal({ duration: 0.5 });
    });

    expect(silicon.opacity.at(0)).toBeCloseTo(0, 4);
    expect(silicon.scaleX.at(0)).toBeCloseTo(0.86, 4);
    expect(silicon.rotY.at(0)).toBeCloseTo(-14, 4);
    expect(silicon.z.at(0)).toBeCloseTo(-80, 4);

    expect(silicon.opacity.at(0.5)).toBeCloseTo(1, 4);
    expect(silicon.scaleX.at(0.8)).toBeCloseTo(1, 2);
    expect(silicon.rotY.at(0.8)).toBeCloseTo(0, 1);

    for (const card of [silicon, bento, glass]) {
      expect(card.getDirtyHash(0)).toBe(card.getDirtyHash(1));
      const ctx = createMockCtx();
      card.renderSurface(ctx, card.width.initial, card.height.initial, 0);
      expect(ctx.fill).toHaveBeenCalled();
      expect(ctx.fillText).toHaveBeenCalled();
    }
  });

  it('SpecScrollWall scrolls progress 0->1, registers progress prop, and applies destination-in fade mask', () => {
    const stage = new Stage();
    const wall = new SpecScrollWall({
      lines: ['WebGPU HDR', '3D Liquid Glass', '120 Hz Live Embeds', 'WebCodecs MP4'],
      highlightIndex: 2,
      opacity: 0,
    });
    stage.add(wall);

    expect(wall.getProps()).toContain(wall.progress);

    stage.act(({ at }) => {
      at(0.5, wall.scroll({ duration: 1.0, ease: 'linear', fadeOut: true }));
    });

    expect(wall.opacity.at(0.49)).toBe(0);
    expect(wall.opacity.at(0.5)).toBe(1);
    expect(wall.progress.at(1.0)).toBeCloseTo(0.5, 4);
    expect(wall.progress.at(1.5)).toBeCloseTo(1, 4);
    expect(wall.opacity.at(1.5)).toBe(0);

    expect(wall.getDirtyHash(0.5)).not.toBe(wall.getDirtyHash(1.0));

    const ctx = createMockCtx();
    wall.renderSurface(ctx, 1380, 820, 1.0);
    expect(ctx.fillText).toHaveBeenCalled();
    expect(ctx.fillRect).toHaveBeenCalled();
  });

  it('CommandPalette3D types query, glides selection, registers props, and renders', () => {
    const stage = new Stage();
    const palette = new CommandPalette3D({
      query: 'render 4k',
      items: [
        { label: 'Render 4K MP4', shortcut: '⌘⏎', category: 'Export' },
        { label: 'Preview Live 120Hz', shortcut: '⌘P', category: 'Stage' },
        { label: 'Inspect Keyframes', shortcut: '⌘I', category: 'Review' },
      ],
    });
    stage.add(palette);

    expect(palette.glass).toBeDefined();
    expect(palette.getProps()).toContain(palette.progress);
    expect(palette.getProps()).toContain(palette.activeIndex);

    stage.act(({ chain }) => {
      chain(palette.typeQuery({ duration: 0.6 }), palette.select(2, { duration: 0.3, ease: 'linear' }));
    });

    expect(palette.progress.at(0)).toBeCloseTo(0, 4);
    expect(palette.progress.at(0.3)).toBeCloseTo(0.5, 4);
    expect(palette.progress.at(0.6)).toBeCloseTo(1, 4);
    expect(palette.activeIndex.at(0.6)).toBeCloseTo(0, 4);
    expect(palette.activeIndex.at(0.75)).toBeCloseTo(1, 4);
    expect(palette.activeIndex.at(0.9)).toBeCloseTo(2, 4);

    expect(palette.getDirtyHash(0)).not.toBe(palette.getDirtyHash(0.3));
    expect(palette.getDirtyHash(0.6)).not.toBe(palette.getDirtyHash(0.9));

    const ctx = createMockCtx();
    palette.renderSurface(ctx, 780, 410, 0.75);
    expect(ctx.fillText).toHaveBeenCalled();
    expect(ctx.fill).toHaveBeenCalled();
  });

  it('MetricCounter rolls tabular values, formats decimals, tracks stage duration, and renders', () => {
    const stage = new Stage();
    const counter = new MetricCounter({
      from: 0,
      to: 120,
      decimals: 0,
      suffix: ' fps',
      kicker: 'LIVE RUNTIME',
      label: 'Deterministic 3D WebGPU',
      compareFrom: '18.4 MB MP4',
    });
    stage.add(counter);

    expect(counter.getProps()).toContain(counter.value);
    expect(counter.formatValue(120)).toBe('120');

    stage.act(() => {
      counter.count({ duration: 0.8, ease: 'linear' });
    });

    expect(stage.getCompiledDuration()).toBeCloseTo(0.8, 4);
    expect(counter.value.at(0)).toBeCloseTo(0, 4);
    expect(counter.value.at(0.4)).toBeCloseTo(60, 4);
    expect(counter.value.at(0.8)).toBeCloseTo(120, 4);

    // Stage.seek updates value cleanly
    stage.seek(0.4);
    expect(counter.value.value).toBeCloseTo(60, 4);

    expect(counter.getDirtyHash(0)).not.toBe(counter.getDirtyHash(0.4));

    const ctx = createMockCtx();
    counter.renderSurface(ctx, 620, 300, 0.4);
    expect(ctx.fillText).toHaveBeenCalled();
    expect(ctx.stroke).toHaveBeenCalled();
  });

  it('compiles a live TypeScript scene using beats and all 7 blocks with zero explicit imports', () => {
    const source = `
      export default function(stage: Stage) {
        const beat = stage.beats(128);
        const manualGrid = createBeatGrid(128);
        const portal = new LetterPortal({ word: 'Motion', theme: 'light' });
        const glow = new EdgeGlowFrame({ opacity: 0 });
        const card = new ProductCard3D({ variant: 'silicon', title: 'WebGPU', kicker: 'ENGINE' });
        const wall = new SpecScrollWall({ lines: ['Fast', 'Crisp', 'Live'], opacity: 0 });
        const cmd = new CommandPalette3D({
          query: 'export',
          items: [{ label: 'Export MP4', shortcut: '⌘E' }],
        });
        const metric = new MetricCounter({ from: 0, to: 120, suffix: ' fps' });
        const slab = new LiquidGlass3D({
          material: 'liquidGlass',
          kicker: 'SILICON',
          title: 'WebGPU',
          subtitle: 'Raymarched Optical Glass',
        });

        stage.add(portal, glow, card, wall, cmd, metric, slab);
        stage.act(({ all }) => {
          all(
            kineticSequence(stage, beat, [
              { text: 'Ready', beats: 1 },
              { text: 'Set', beats: 1, theme: 'light' },
            ]),
            beat.on(2, portal.dive(stage, { duration: beat.dur(2) })),
            beat.on(4, glow.ignite({ duration: beat.dur(1) }), card.reveal({ duration: beat.dur(1) })),
            beat.on(5, wall.scroll({ duration: beat.dur(2) })),
            beat.on(6, cmd.typeQuery({ duration: beat.dur(1) }), metric.count({ duration: beat.dur(1) })),
            beat.on(7, slab.reveal({ duration: beat.dur(1) }), slab.ior.to(1.85, { duration: beat.dur(1) }))
          );
        });

        const invI = mat4Invert(mat4Identity());
        return { pulseAt0: manualGrid.pulse(0), invDiag: invI[0] };
      }
    `;

    const compiled = compileLiveSceneTs(source);
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;

    const stage = new Stage({ width: 1920, height: 1080, fps: 60 });
    const ret = compiled.sceneFn(stage);
    expect(ret).toEqual({ pulseAt0: 1, invDiag: 1 });
    expect(stage.getCompiledDuration()).toBeGreaterThan(3);

    // Seek cleanly across the timeline
    stage.seek(0);
    stage.seek(1.5);
    stage.seek(3.0);
  });
});

describe('mat4Invert & LiquidGlass3D', () => {
  it('inverts identity, TRS, and WebGPU VP matrices accurately and falls back on singular matrices', () => {
    const I = mat4Identity();
    const invI = mat4Invert(I);
    for (let i = 0; i < 16; i++) {
      expect(invI[i]).toBeCloseTo(I[i], 6);
    }

    const trs = mat4FromTRS(140, -65, 230, 18, -32, 11, 1.25, 0.85, 1.5);
    const invTrs = mat4Invert(trs);
    const prodA = mat4Multiply(trs, invTrs);
    const prodB = mat4Multiply(invTrs, trs);
    for (let i = 0; i < 16; i++) {
      expect(prodA[i]).toBeCloseTo(I[i], 4);
      expect(prodB[i]).toBeCloseTo(I[i], 4);
    }

    // Perspective ViewProjection round-trip
    const cam = new Camera3D();
    cam.position.setInitial([120, 80, 960]);
    cam.target.setInitial([0, 10, 0]);
    const VP = cam.getViewProjectionMatrix(16 / 9, 0);
    const invVP = mat4Invert(VP);
    const vpProd = mat4Multiply(VP, invVP);
    for (let i = 0; i < 16; i++) {
      expect(vpProd[i]).toBeCloseTo(I[i], 3);
    }

    // Singular matrices return identity with finite entries
    const zero = new Float32Array(16);
    const invZero = mat4Invert(zero);
    for (let i = 0; i < 16; i++) {
      expect(Number.isFinite(invZero[i])).toBe(true);
      expect(invZero[i]).toBe(I[i]);
    }

    const rankDeficient = mat4FromTRS(10, 20, 30, 0, 0, 0, 1, 0, 1);
    const invRankDef = mat4Invert(rankDeficient);
    for (let i = 0; i < 16; i++) {
      expect(invRankDef[i]).toBe(I[i]);
    }
  });

  it('constructs LiquidGlass3D presets, registers reactive props, reveals, packs uniforms, and renders transparent etched artwork', () => {
    const stage = new Stage({ width: 1920, height: 1080, fps: 60 });
    const slab = new LiquidGlass3D({
      kicker: 'ENGINE',
      title: 'WebGPU',
      subtitle: 'Raymarched Optical Slab',
      rotY: 12,
      rotX: -4,
    });
    const frosted = new LiquidGlass3D({ material: 'frostedCrystal', title: 'Frost' });
    const obsidian = new LiquidGlass3D({ material: 'obsidianGlass', title: 'Obsidian' });
    const titanium = new LiquidGlass3D({ material: 'titaniumGlass', title: 'Titanium' });
    stage.add(slab, frosted, obsidian, titanium);

    expect(slab.type).toBe('liquidGlass3d');
    expect(slab.width.initial).toBe(540);
    expect(slab.height.initial).toBe(540);
    expect(slab.castShadow).toBe(true);
    expect(slab.dpr).toBe(2);
    expect(slab.depth.initial).toBe(88);
    expect(slab.cornerRadius).toBe(92);
    expect(slab.bevel).toBe(24);
    expect(slab.ior.initial).toBeCloseTo(1.52, 4);
    expect(slab.dispersion.initial).toBeCloseTo(0.45, 4);
    expect(slab.frost.initial).toBeCloseTo(0.22, 4);
    expect(slab.refractionStrength).toBeCloseTo(1.15, 4);
    expect(slab.tint).toBe('#EEF6FF');
    expect(slab.theme).toBe('light');

    expect(frosted.tint).toBe('#FFFFFF');
    expect(obsidian.tint).toBe('#18181F');
    expect(obsidian.theme).toBe('light');
    expect(titanium.tint).toBe('#E5E7EB');
    expect(titanium.theme).toBe('dark');

    const props = slab.getProps();
    expect(props).toContain(slab.depth);
    expect(props).toContain(slab.ior);
    expect(props).toContain(slab.frost);
    expect(props).toContain(slab.dispersion);

    stage.act(({ all }) => {
      all(
        slab.reveal({ duration: 0.6, fromZ: -140, fromRotY: -28, fromRotX: 14, fromScale: 0.8 }),
        slab.depth.to(120, { duration: 0.6, ease: 'linear' }),
        slab.ior.to(1.82, { duration: 0.6, ease: 'linear' }),
        slab.frost.to(0.52, { duration: 0.6, ease: 'linear' }),
        slab.dispersion.to(0.85, { duration: 0.6, ease: 'linear' })
      );
    });

    expect(slab.opacity.at(0)).toBeCloseTo(0, 4);
    expect(slab.scaleX.at(0)).toBeCloseTo(0.8, 4);
    expect(slab.rotY.at(0)).toBeCloseTo(-28, 4);
    expect(slab.rotX.at(0)).toBeCloseTo(14, 4);
    expect(slab.z.at(0)).toBeCloseTo(-140, 4);

    expect(slab.opacity.at(0.6)).toBeCloseTo(1, 4);
    expect(slab.depth.at(0.3)).toBeCloseTo(104, 3);
    expect(slab.ior.at(0.6)).toBeCloseTo(1.82, 4);
    expect(slab.frost.at(0.6)).toBeCloseTo(0.52, 4);
    expect(slab.dispersion.at(0.6)).toBeCloseTo(0.85, 4);
    expect(slab.rotY.at(1.0)).toBeCloseTo(12, 1);
    expect(slab.rotX.at(1.0)).toBeCloseTo(-4, 1);

    // Uniform packing byte size, finite values, and exact field mapping
    const VP = stage.camera.getViewProjectionMatrix(16 / 9, 0.3);
    const invVP = mat4Invert(VP);
    const model = slab.getWorldMatrix(0.3);
    const invModel = mat4Invert(model);
    const packed = packLiquidGlassUniforms({
      node: slab,
      invVP,
      invModel,
      model,
      cameraPos: stage.camera.position.at(0.3),
      time: 0.3,
      frameIndex: 18,
      viewportAspect: 16 / 9,
    });

    expect(packed.byteLength).toBe(LIQUID_GLASS_UNIFORM_BYTES);
    expect(LIQUID_GLASS_UNIFORM_BYTES).toBe(400);
    expect(packed[96]).toBe(0);

    const packedMobile = packLiquidGlassUniforms({
      node: slab,
      invVP,
      invModel,
      model,
      cameraPos: stage.camera.position.at(0.3),
      time: 0.3,
      frameIndex: 18,
      viewportAspect: 16 / 9,
      mobileQuality: true,
    });
    expect(packedMobile[96]).toBe(1);
    for (let i = 0; i < packed.length; i++) {
      expect(Number.isFinite(packed[i])).toBe(true);
    }
    expect(packed[52]).toBeCloseTo(270, 3); // halfW
    expect(packed[53]).toBeCloseTo(270, 3); // halfH
    expect(packed[54]).toBeCloseTo(52, 3); // halfD at t=0.3 (depth=104)
    expect(packed[57]).toBeCloseTo(slab.ior.at(0.3), 4);
    expect(packed[63]).toBe(0); // liquidGlass materialIndex
    expect(packed[72]).toBeCloseTo(1.0, 4); // saturation
    expect(packed[73]).toBeCloseTo(0.22, 4); // tintStrength
    expect(packed[74]).toBe(0); // specimenMode off for default die layout
    expect(packed[75]).toBeCloseTo(0.25, 4); // legacy cushion default
    expect(packed[76]).toBe(0); // legacy opticsMode defaults to 'fast' (0)
    expect(packed[77]).toBe(1); // pathSamples default in fast mode
    expect(packed[78]).toBe(2); // rayBounces default
    expect(packed[79]).toBeCloseTo(240, 4); // refractDistance default
    // Omitted VP falls back to mat4Invert(invVP) matching VP within f32 round-trip precision
    for (let i = 0; i < 16; i++) {
      expect(packed[80 + i]).toBeCloseTo(VP[i], 2);
    }

    // WGSL shader presence & strict uniformity / no bare textureSample
    expect(LIQUID_GLASS_3D_WGSL).toContain('fn vs_glass');
    expect(LIQUID_GLASS_3D_WGSL).toContain('fn fs_glass');
    expect(LIQUID_GLASS_3D_WGSL).toContain('fn sdLiquidSlab');
    expect(LIQUID_GLASS_3D_WGSL).toContain('fn traceInsideSlab');
    expect(LIQUID_GLASS_3D_WGSL).toContain('fn traceSlabRay');
    expect(LIQUID_GLASS_3D_WGSL).toContain('fn sampleGGXNormal');
    expect(LIQUID_GLASS_3D_WGSL).toContain('fn studioGlassEnv');
    expect(LIQUID_GLASS_3D_WGSL).toContain('optics2: vec4<f32>');
    expect(LIQUID_GLASS_3D_WGSL).toContain('optics3: vec4<f32>');
    expect(LIQUID_GLASS_3D_WGSL).toContain('VP: mat4x4<f32>');
    expect(LIQUID_GLASS_3D_WGSL).toContain('refract(');
    expect(LIQUID_GLASS_3D_WGSL).toContain('bandWeights');
    expect(LIQUID_GLASS_3D_WGSL).toContain('fn chromeHorizonEnv');
    expect(LIQUID_GLASS_3D_WGSL).toContain('fn applySaturation');
    expect(LIQUID_GLASS_3D_WGSL).toContain('textureSampleLevel');
    expect(LIQUID_GLASS_3D_WGSL).not.toMatch(/\btextureSample\s*\(/);

    // Transparent etched artwork rendering & static dirty hash across uniform-only animation
    expect(slab.getDirtyHash(0)).toBe(slab.getDirtyHash(0.6));
    const ctx = createMockCtx();
    slab.renderSurface(ctx, 540, 540, 0.3);
    expect(ctx.clearRect).toHaveBeenCalledWith(0, 0, 540, 540);
    expect(ctx.fillRect).not.toHaveBeenCalled();
    expect(ctx.stroke).toHaveBeenCalled();
    expect(ctx.fillText).toHaveBeenCalled();
  });

  it('exposes 10 curated glass & metal presets with accurate defaults, optics2 uniforms, specimen/none layouts, and flipTo material swaps', () => {
    expect(LIQUID_GLASS_MATERIAL_PRESETS).toHaveLength(10);
    expect(LIQUID_GLASS_MATERIAL_PRESETS.map((p) => p.id)).toEqual([
      'clear',
      'frosted',
      'liquid',
      'satin',
      'smoked',
      'amber',
      'pearl',
      'obsidian',
      'chrome',
      'aluminium',
    ]);
    expect(LIQUID_GLASS_MATERIAL_PRESETS.map((p) => p.indexLabel)).toEqual([
      '01',
      '02',
      '03',
      '04',
      '05',
      '06',
      '07',
      '08',
      '09',
      '10',
    ]);
    expect(LIQUID_GLASS_MATERIAL_PRESETS.filter((p) => p.category === 'glass')).toHaveLength(8);
    expect(LIQUID_GLASS_MATERIAL_PRESETS.filter((p) => p.category === 'metal')).toHaveLength(2);

    const stage = new Stage({ width: 1920, height: 1080, fps: 60 });
    const VP = stage.camera.getViewProjectionMatrix(16 / 9, 0);
    const invVP = mat4Invert(VP);

    for (const preset of LIQUID_GLASS_MATERIAL_PRESETS) {
      expect(LIQUID_GLASS_MATERIAL_INDEX[preset.id]).toBe(preset.index);
      expect(preset.specSummary.length).toBeGreaterThan(4);
      expect(preset.cssSnippet.length).toBeGreaterThan(8);

      const slab = new LiquidGlass3D({
        material: preset.id,
        layout: 'specimen',
        title: preset.name,
        indexLabel: preset.indexLabel,
      });
      expect(slab.frost.initial).toBeCloseTo(preset.frost, 4);
      expect(slab.tint).toBe(preset.tint);
      expect(slab.tintStrength).toBeCloseTo(preset.tintStrength, 4);
      expect(slab.saturation).toBeCloseTo(preset.saturation, 4);
      expect(slab.ior.initial).toBeCloseTo(preset.ior, 4);
      expect(slab.dispersion.initial).toBeCloseTo(preset.dispersion, 4);
      expect(slab.refractionStrength).toBeCloseTo(preset.refractionStrength, 4);
      expect(slab.theme).toBe(preset.theme);
      expect(slab.materialIndex.initial).toBe(preset.index);
      expect(slab.getProps()).toContain(slab.materialIndex);

      const model = slab.getWorldMatrix(0);
      const packed = packLiquidGlassUniforms({
        node: slab,
        invVP,
        VP,
        invModel: mat4Invert(model),
        model,
        cameraPos: stage.camera.position.at(0),
        time: 0,
      });
      expect(packed.byteLength).toBe(400);
      expect(packed[57]).toBeCloseTo(preset.ior, 4);
      expect(packed[58]).toBeCloseTo(preset.dispersion, 4);
      expect(packed[59]).toBeCloseTo(preset.frost, 4);
      expect(packed[60]).toBeCloseTo(preset.refractionStrength, 4);
      expect(packed[63]).toBe(preset.index);
      expect(packed[72]).toBeCloseTo(preset.saturation, 4);
      expect(packed[73]).toBeCloseTo(preset.tintStrength, 4);
      expect(packed[74]).toBe(1); // specimenMode active
      expect(packed[75]).toBeCloseTo(preset.cushion, 4);
      expect(packed[76]).toBe(LIQUID_GLASS_OPTICS_MODE_INDEX.raytrace);
      expect(packed[77]).toBe(1);
      expect(packed[78]).toBe(2);
      expect(packed[79]).toBeCloseTo(240, 4);
      for (let i = 0; i < 16; i++) {
        expect(packed[80 + i]).toBeCloseTo(VP[i], 5);
      }

      // Specimen layout: clean monospace bottom-left + bottom-right labels, zero frame/emblem strokes
      const ctx = createMockCtx();
      slab.renderSurface(ctx, 360, 420, 0);
      expect(ctx.clearRect).toHaveBeenCalledWith(0, 0, 360, 420);
      expect(ctx.stroke).not.toHaveBeenCalled();
      expect(ctx.fill).not.toHaveBeenCalled();
      expect(ctx.fillText).toHaveBeenCalledTimes(2);
      expect(ctx.fillStyle).toBe(
        preset.theme === 'light' ? 'rgba(255, 255, 255, 0.88)' : 'rgba(26, 26, 25, 0.84)'
      );
    }

    // Custom saturation & tintStrength overrides + layout: 'none'
    const pureSlab = new LiquidGlass3D({
      material: 'liquid',
      layout: 'none',
      saturation: 2.1,
      tintStrength: 0.12,
      title: 'Hidden',
    });
    const pureCtx = createMockCtx();
    pureSlab.renderSurface(pureCtx, 400, 400, 0);
    expect(pureCtx.clearRect).toHaveBeenCalledWith(0, 0, 400, 400);
    expect(pureCtx.fillText).not.toHaveBeenCalled();
    expect(pureCtx.stroke).not.toHaveBeenCalled();
    expect(pureCtx.fill).not.toHaveBeenCalled();

    const purePacked = packLiquidGlassUniforms({
      node: pureSlab,
      invVP,
      invModel: mat4Identity(),
      model: mat4Identity(),
      cameraPos: [0, 0, 1000],
      time: 0,
    });
    expect(purePacked[72]).toBeCloseTo(2.1, 4);
    expect(purePacked[73]).toBeCloseTo(0.12, 4);
    expect(purePacked[74]).toBe(1);

    // flipTo({ material }) swaps materialIndex, optics, tint, theme, and specimen face cleanly at midpoint
    const morphSlab = new LiquidGlass3D({
      material: 'clear',
      layout: 'specimen',
      title: 'Clear',
      indexLabel: '01',
    });
    stage.add(morphSlab);
    stage.act(({ chain }) => {
      chain(
        morphSlab.flipTo(
          { material: 'obsidian', title: 'Obsidian', indexLabel: '08' },
          { duration: 1.0 }
        ),
        morphSlab.flipTo(
          { material: 'chrome', title: 'Chrome', indexLabel: '09' },
          { duration: 1.0 }
        )
      );
    });

    // Before first midpoint (t = 0.2): still 'clear'
    expect(morphSlab.materialIndex.at(0.2)).toBe(LIQUID_GLASS_MATERIAL_INDEX.clear);
    expect(morphSlab.getActiveMaterial(0.2)).toBe('clear');
    expect(morphSlab.getActiveTheme(0.2)).toBe('dark');

    // After first midpoint (t = 0.5): swapped to 'obsidian'
    expect(morphSlab.materialIndex.at(0.5)).toBe(LIQUID_GLASS_MATERIAL_INDEX.obsidian);
    expect(morphSlab.getActiveMaterial(0.5)).toBe('obsidian');
    expect(morphSlab.getActiveTheme(0.5)).toBe('light');
    expect(morphSlab.getDirtyHash(0.2)).not.toBe(morphSlab.getDirtyHash(0.5));

    const obsPacked = packLiquidGlassUniforms({
      node: morphSlab,
      invVP,
      invModel: mat4Identity(),
      model: mat4Identity(),
      cameraPos: [0, 0, 1000],
      time: 0.5,
    });
    expect(obsPacked[63]).toBe(LIQUID_GLASS_MATERIAL_INDEX.obsidian);
    expect(obsPacked[59]).toBeCloseTo(0.46, 4); // obsidian frost
    expect(obsPacked[72]).toBeCloseTo(1.05, 4); // obsidian saturation
    expect(obsPacked[73]).toBeCloseTo(0.68, 4); // obsidian tintStrength
    expect(obsPacked[64]).toBeLessThan(0.01); // dark #0A0A0A linear R

    // After second midpoint (t = 1.5): swapped to opaque 'chrome'
    expect(morphSlab.materialIndex.at(1.5)).toBe(LIQUID_GLASS_MATERIAL_INDEX.chrome);
    expect(morphSlab.getActiveMaterial(1.5)).toBe('chrome');
    expect(morphSlab.getActiveTheme(1.5)).toBe('dark');
    const chromePacked = packLiquidGlassUniforms({
      node: morphSlab,
      invVP,
      invModel: mat4Identity(),
      model: mat4Identity(),
      cameraPos: [0, 0, 1000],
      time: 1.5,
    });
    expect(chromePacked[63]).toBe(LIQUID_GLASS_MATERIAL_INDEX.chrome);
    expect(chromePacked[59]).toBeCloseTo(0.0, 4); // chrome frost
    expect(chromePacked[60]).toBeCloseTo(0.0, 4); // chrome refractionStrength
    expect(chromePacked[73]).toBeCloseTo(1.0, 4); // chrome tintStrength
    expect(chromePacked[75]).toBeCloseTo(0.25, 4); // chrome cushion
  });

  it('supports physical opticsMode (fast/raytrace/pathtrace), pathSamples, rayBounces, refractDistance, cushion, and VP packing', () => {
    const stage = new Stage({ width: 1920, height: 1080, fps: 60 });
    const VP = stage.camera.getViewProjectionMatrix(16 / 9, 0);
    const invVP = mat4Invert(VP);

    // Preset defaults for cushion & opticsMode
    const liquid = new LiquidGlass3D({ material: 'liquid' });
    const clear = new LiquidGlass3D({ material: 'clear' });
    const amber = new LiquidGlass3D({ material: 'amber' });
    const legacy = new LiquidGlass3D({ material: 'liquidGlass' });

    expect(liquid.opticsMode).toBe('raytrace');
    expect(liquid.cushion).toBeCloseTo(0.78, 4);
    expect(liquid.pathSamples).toBe(1);
    expect(liquid.rayBounces).toBe(2);
    expect(liquid.refractDistance).toBe(240);

    expect(clear.opticsMode).toBe('raytrace');
    expect(clear.cushion).toBeCloseTo(0.52, 4);

    expect(amber.opticsMode).toBe('raytrace');
    expect(amber.cushion).toBeCloseTo(0.34, 4);

    expect(legacy.opticsMode).toBe('fast');
    expect(legacy.cushion).toBeCloseTo(0.25, 4);

    // Path-traced mode defaults (pathSamples = 6, rayBounces = 3)
    const ptDefault = new LiquidGlass3D({
      material: 'liquid',
      opticsMode: 'pathtrace',
    });
    expect(ptDefault.opticsMode).toBe('pathtrace');
    expect(ptDefault.pathSamples).toBe(6);
    expect(ptDefault.rayBounces).toBe(3);

    const ptPacked = packLiquidGlassUniforms({
      node: ptDefault,
      invVP,
      VP,
      invModel: mat4Identity(),
      model: mat4Identity(),
      cameraPos: [0, 0, 1000],
      time: 0,
    });
    expect(ptPacked.byteLength).toBe(400);
    expect(ptPacked[75]).toBeCloseTo(0.78, 4);
    expect(ptPacked[76]).toBe(LIQUID_GLASS_OPTICS_MODE_INDEX.pathtrace);
    expect(ptPacked[77]).toBe(6);
    expect(ptPacked[78]).toBe(3);
    expect(ptPacked[79]).toBeCloseTo(240, 4);
    for (let i = 0; i < 16; i++) {
      expect(ptPacked[80 + i]).toBeCloseTo(VP[i], 5);
    }

    // Explicit clamping of optics parameters & explicit 'fast' override on curated glass
    const clamped = new LiquidGlass3D({
      material: 'clear',
      opticsMode: 'fast',
      pathSamples: 99,
      rayBounces: 9,
      refractDistance: 5000,
      cushion: 2.5,
    });
    expect(clamped.opticsMode).toBe('fast');
    expect(clamped.pathSamples).toBe(12);
    expect(clamped.rayBounces).toBe(4);
    expect(clamped.refractDistance).toBe(1200);
    expect(clamped.cushion).toBe(1);

    const lowClamped = new LiquidGlass3D({
      material: 'liquidGlass',
      opticsMode: 'pathtrace',
      pathSamples: 0,
      rayBounces: 0,
      refractDistance: 2,
      cushion: -0.5,
    });
    const lowPacked = packLiquidGlassUniforms({
      node: lowClamped,
      invVP,
      invModel: mat4Identity(),
      model: mat4Identity(),
      cameraPos: [0, 0, 1000],
      time: 0,
    });
    expect(lowPacked[75]).toBe(0);
    expect(lowPacked[76]).toBe(2);
    expect(lowPacked[77]).toBe(1);
    expect(lowPacked[78]).toBe(1);
    expect(lowPacked[79]).toBe(20);
  });

  it('LiquidGlass3D.uiPanel + wrapFront builds a thin flush optical UI card group', () => {
    const panel = LiquidGlass3D.uiPanel(720, 420, 22, { accent: '#10B981' });
    expect(panel.width.initial).toBe(722);
    expect(panel.height.initial).toBe(422);
    expect(panel.depth.initial).toBe(16);
    expect(panel.bevel).toBe(5);
    expect(panel.cornerRadius).toBe(23);
    expect(panel.cushion).toBeCloseTo(0.18, 4);
    expect(panel.frontFaceZ()).toBeCloseTo(9, 4);

    const ui = new Node3D({ width: 720, height: 420 });
    const group = panel.wrapFront(ui);
    expect(group.children).toHaveLength(2);
    expect(ui.z.initial).toBeCloseTo(9, 4);
    expect(ui.renderOrder).toBeGreaterThan(panel.renderOrder);
  });
});
