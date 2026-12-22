/**
 * 10 Raymarched 3D Glass & Metal Specimens (19.355s, 40 beats @ 124 BPM)
 *
 * Showcases all 10 curated `LiquidGlass3D` WebGPU materials (`01 clear` through
 * `10 aluminium`) over a warm architectural `#FAF9F6` `GRID 24` drafting sheet with
 * twin `#E55228` vermilion and `#1A1A19` charcoal optical calibration bands.
 *
 * Max 5 simultaneous raymarched `LiquidGlass3D` passes per frame for 120 Hz live parity.
 */
import {
  Group3D,
  HtmlSurface,
  LiquidGlass3D,
  Stage,
  spatialGlassLook,
  spring,
  type LiquidGlassMaterial,
} from 'bebou-motion';

interface SpecimenDef {
  material: LiquidGlassMaterial;
  title: string;
  indexLabel: string;
}

const OPTICAL_SET: readonly SpecimenDef[] = [
  { material: 'clear', title: 'Clear', indexLabel: '01' },
  { material: 'frosted', title: 'Frosted', indexLabel: '02' },
  { material: 'liquid', title: 'Liquid', indexLabel: '03' },
  { material: 'satin', title: 'Satin', indexLabel: '04' },
];

const TINTED_SET: readonly SpecimenDef[] = [
  { material: 'smoked', title: 'Smoked', indexLabel: '05' },
  { material: 'amber', title: 'Amber', indexLabel: '06' },
  { material: 'pearl', title: 'Pearl', indexLabel: '07' },
  { material: 'obsidian', title: 'Obsidian', indexLabel: '08' },
];

const METAL_SET: readonly SpecimenDef[] = [
  { material: 'chrome', title: 'Chrome', indexLabel: '09' },
  { material: 'aluminium', title: 'Aluminium', indexLabel: '10' },
];

const FAN_SET: readonly SpecimenDef[] = [
  { material: 'amber', title: 'Amber', indexLabel: '06' },
  { material: 'pearl', title: 'Pearl', indexLabel: '07' },
  { material: 'liquid', title: 'Liquid', indexLabel: '03' },
  { material: 'chrome', title: 'Chrome', indexLabel: '09' },
  { material: 'aluminium', title: 'Aluminium', indexLabel: '10' },
];

const HEADER_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  .hdr {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 56px;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, sans-serif;
  }
  .left {
    display: flex;
    align-items: baseline;
    gap: 20px;
  }
  .idx {
    font: 600 18px ui-monospace, "SF Mono", Menlo, monospace;
    letter-spacing: 0.08em;
    color: rgba(26, 26, 25, 0.56);
  }
  .title {
    font-size: 42px;
    font-weight: 700;
    letter-spacing: -0.03em;
    color: #1A1A19;
  }
  .pill {
    font: 700 16px ui-monospace, "SF Mono", Menlo, monospace;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: #E55228;
    border: 2px solid #E55228;
    border-radius: 999px;
    padding: 8px 20px;
    background: rgba(250, 249, 246, 0.85);
  }
`;

const FOOTER_HTML = `
  <div class="spec-bar">GRID 24 · #E55228 · #1A1A19 · WEBGPU RAYMARCHED 3D</div>
`;

const FOOTER_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  .spec-bar {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    font: 600 16px ui-monospace, "SF Mono", Menlo, monospace;
    letter-spacing: 0.18em;
    color: rgba(26, 26, 25, 0.44);
  }
`;

const BACKDROP_HTML = `
  <div class="sheet">
    <div class="bands">
      <div class="band-orange"></div>
      <div class="band-charcoal"></div>
    </div>
  </div>
`;

const BACKDROP_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  .sheet {
    position: relative;
    width: 100%;
    height: 100%;
    background-color: #FAF9F6;
    background-image:
      linear-gradient(to right, rgba(26, 26, 25, 0.068) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(26, 26, 25, 0.068) 1px, transparent 1px);
    background-size: 24px 24px;
    background-position: center center;
  }
  .bands {
    position: absolute;
    left: 0;
    right: 0;
    top: 50%;
    transform: translateY(-50%);
    display: flex;
    flex-direction: column;
  }
  .band-orange {
    width: 100%;
    height: 76px;
    background: #E55228;
  }
  .band-charcoal {
    width: 100%;
    height: 76px;
    background: #1A1A19;
  }
`;

export default function showcaseGlassMaterials(stage: Stage) {
  const beat = stage.beats(124); // 0.48387s/beat, 40 beats = 19.355s
  stage.background.setInitial('#FAF9F6');
  stage.look = spatialGlassLook({
    bloomIntensity: 0.14,
    bloomThreshold: 1.55, // Keep #FAF9F6 cream paper strictly bloom-free; only >1.0 HDR speculars glint
    bloomRadius: 0.6,
    edgeChromatic: 0,
    rimSpecular: 0,
  });

  // 1. Oversized architectural GRID 24 + twin optical test-band backdrop (3360x1890 world coverage)
  const backdrop = new HtmlSurface({
    id: 'specimen-backdrop',
    width: 1920,
    height: 1080,
    scale: 1.75,
    z: -160,
    dpr: 2,
    castShadow: false,
    renderOrder: -10,
    html: BACKDROP_HTML,
    css: BACKDROP_CSS,
  });

  // 2. Minimal architectural act header & footer (hidden during macro close-ups & finale)
  const header = new HtmlSurface({
    id: 'act-header',
    width: 1320,
    height: 88,
    y: 296,
    z: -40,
    dpr: 2,
    castShadow: false,
    renderOrder: 20,
    html: (t: number) => {
      let idx = '01/10';
      let title = 'CSS stops at blur.';
      let badge = 'GLASS';
      if (t >= beat.at(28)) {
        idx = '10/10';
        title = '8 Glass · 2 Metal · 120 Hz';
        badge = 'WEBGPU';
      } else if (t >= beat.at(20)) {
        idx = '09–10/10';
        title = 'Raymarched Metal';
        badge = 'METAL';
      } else if (t >= beat.at(12)) {
        idx = '05–08/10';
        title = 'Tinted &amp; Pearl';
        badge = 'GLASS';
      } else if (t >= beat.at(4)) {
        idx = '01–04/10';
        title = 'Optical Glass';
        badge = 'GLASS';
      }
      return `<div class="hdr"><div class="left"><span class="idx">${idx}</span><span class="title">${title}</span></div><span class="pill">${badge}</span></div>`;
    },
    css: HEADER_CSS,
  });

  const footer = new HtmlSurface({
    id: 'spec-footer',
    width: 1200,
    height: 44,
    y: -338,
    z: -40,
    dpr: 2,
    castShadow: false,
    renderOrder: 20,
    html: FOOTER_HTML,
    css: FOOTER_CSS,
  });

  // Interactive pointer rig wrapping the active specimens (0 effect during deterministic MP4 export)
  const interactiveRig = new Group3D({ id: 'specimen-rig' });

  // Act 1 hero slab (01 Clear lifting off the blueprint page on frame 0)
  const heroClear = new LiquidGlass3D({
    id: 'hero-clear',
    material: 'clear',
    layout: 'specimen',
    opticsMode: 'pathtrace',
    pathSamples: 6,
    rayBounces: 3,
    title: 'Clear',
    indexLabel: '01',
    width: 355,
    height: 445,
    depth: 88,
    bevel: 24,
    cornerRadius: 42,
    ior: 1.54,
    dispersion: 0.24,
    refractionStrength: 0.9,
    y: -22,
    z: 24,
    rotY: -10,
    rotX: 4,
    opacity: 1,
    visible: true,
  });

  // Act 2 (01–04 Optical Glass) — 4 slabs
  const railX = [-465, -155, 155, 465];
  const opticalSlabs = OPTICAL_SET.map(
    (spec, i) =>
      new LiquidGlass3D({
        id: `opt-${spec.material}`,
        material: spec.material,
        layout: 'specimen',
        opticsMode: 'pathtrace',
        pathSamples: 6,
        rayBounces: 3,
        title: spec.title,
        indexLabel: spec.indexLabel,
        width: 270,
        height: 390,
        depth: 74,
        bevel: 20,
        cornerRadius: 36,
        x: railX[i],
        y: -18,
        z: 70,
        rotY: -22 + i * 5,
        rotX: 5,
        opacity: 0,
        visible: false,
      })
  );

  // Act 3 (05–08 Tinted & Pearl) — 4 slabs
  const tintedSlabs = TINTED_SET.map(
    (spec, i) =>
      new LiquidGlass3D({
        id: `tint-${spec.material}`,
        material: spec.material,
        layout: 'specimen',
        opticsMode: 'pathtrace',
        pathSamples: 6,
        rayBounces: 3,
        title: spec.title,
        indexLabel: spec.indexLabel,
        width: 270,
        height: 390,
        depth: 78,
        bevel: 20,
        cornerRadius: 36,
        x: railX[i],
        y: -18,
        z: 70,
        rotY: 22 - i * 5,
        rotX: 5,
        opacity: 0,
        visible: false,
      })
  );

  // Act 4 (09 Chrome & 10 Aluminium) — 2 monumental metal slabs
  const metalX = [-240, 240];
  const metalSlabs = METAL_SET.map(
    (spec, i) =>
      new LiquidGlass3D({
        id: `metal-${spec.material}`,
        material: spec.material,
        layout: 'specimen',
        title: spec.title,
        indexLabel: spec.indexLabel,
        width: 340,
        height: 430,
        depth: 86,
        bevel: 24,
        cornerRadius: 40,
        x: metalX[i],
        y: -10,
        z: 85,
        rotY: i === 0 ? -30 : 20,
        rotX: i === 0 ? 10 : -14,
        opacity: 0,
        visible: false,
      })
  );

  // Act 5 (5-Slab Hero Fan + Center `flipTo()` Architectural Finale)
  // Subtle perspective-compensated Z arc keeps all 5 baselines visually level across 45deg FOV
  const fanX = [-530, -265, 0, 265, 530];
  const fanZ = [54, 68, 84, 68, 54];
  const fanSlabs = FAN_SET.map(
    (spec, i) =>
      new LiquidGlass3D({
        id: `fan-${spec.material}`,
        material: spec.material,
        layout: 'specimen',
        opticsMode: 'pathtrace',
        pathSamples: 6,
        rayBounces: 3,
        title: spec.title,
        indexLabel: spec.indexLabel,
        width: 238,
        height: 356,
        depth: 68,
        bevel: 18,
        cornerRadius: 32,
        x: fanX[i],
        y: -20,
        z: fanZ[i],
        rotY: -20 + i * 4,
        rotX: 4,
        opacity: 0,
        visible: false,
      })
  );
  const centerSlab = fanSlabs[2];

  interactiveRig.add(heroClear, ...opticalSlabs, ...tintedSlabs, ...metalSlabs, ...fanSlabs);
  stage.add(backdrop, header, footer, interactiveRig);

  // Live 120 Hz browser pointer tilt (strictly inactive during deterministic MP4 rendering)
  stage.onFrame(() => {
    if (!stage.pointer.active.value) return;
    const px = (stage.pointer.x.value - 0.5) * 2;
    const py = (stage.pointer.y.value - 0.5) * 2;
    interactiveRig.rotY.springTo(px * 12, spring.snappy);
    interactiveRig.rotX.springTo(-py * 8, spring.snappy);
  });

  stage.act(({ all, chain }) => [
    // ── ACT 1 · Beats 0–4 (0.00–1.94s): 01 Clear lifts off page & bends stripes ───────────
    beat.on(
      0,
      all(
        stage.camera.flyTo(
          { x: 0, y: 0, z: 985, lookAt: [0, -14, 70] },
          { duration: beat.dur(4.0), ease: 'easeOutSine' }
        ),
        heroClear.z.fromTo(24, 125, { duration: beat.dur(1.6), ease: spring.snappy }),
        chain(
          heroClear.rotY.fromTo(-10, -28, { duration: beat.dur(1.4), ease: 'easeOutCubic' }),
          heroClear.rotY.to(26, { duration: beat.dur(2.7), ease: 'linear' })
        ),
        heroClear.rotX.fromTo(4, 12, { duration: beat.dur(4.0), ease: 'linear' })
      )
    ),

    // ── ACT 2A · Beats 4–8 (1.94–3.87s): 01–04 Optical Glass Wide Rail ───────────────────
    beat.on(
      4,
      all(
        heroClear.opacity.to(0, { duration: 0 }),
        heroClear.visible.to(false, { duration: 0 }),
        stage.camera.flyTo(
          { x: -55, y: 0, z: 1130, lookAt: [0, -14, 70] },
          { duration: 0 }
        ),
        ...opticalSlabs.map((slab, i) =>
          all(
            slab.visible.to(true, { duration: 0 }),
            slab.opacity.to(1, { duration: 0 }),
            slab.z.fromTo(-20, 70, {
              duration: beat.dur(1.1),
              delay: beat.dur(i * 0.2),
              ease: spring.snappy,
            }),
            slab.rotY.fromTo(-24, 24, {
              duration: beat.dur(3.6),
              delay: beat.dur(i * 0.15),
              ease: 'easeInOutCubic',
            })
          )
        )
      )
    ),
    beat.on(
      4.05,
      stage.camera.flyTo(
        { x: 55, y: 0, z: 1030, lookAt: [0, -14, 70] },
        { duration: beat.dur(3.85), ease: 'easeInOutCubic' }
      )
    ),

    // ── ACT 2B · Beats 8–12 (3.87–5.81s): Macro Close-Up on 02 Frosted & 03 Liquid ───────
    beat.on(
      8,
      all(
        header.opacity.to(0, { duration: 0.08 }),
        header.visible.to(false, { duration: 0, delay: 0.08 }),
        footer.opacity.to(0, { duration: 0.08 }),
        footer.visible.to(false, { duration: 0, delay: 0.08 }),
        stage.camera.flyTo(
          { x: 10, y: -18, z: 710, lookAt: [4, -18, 70] },
          { duration: beat.dur(1.5), ease: 'easeOutCubic' }
        ),
        opticalSlabs[1].rotY.fromTo(20, -24, { duration: beat.dur(3.9), ease: 'easeInOutCubic' }),
        opticalSlabs[2].rotY.fromTo(-30, 32, { duration: beat.dur(3.9), ease: 'easeInOutCubic' }),
        opticalSlabs[2].rotX.fromTo(10, -8, { duration: beat.dur(3.9), ease: 'easeInOutCubic' })
      )
    ),

    // ── ACT 3A · Beats 12–16 (5.81–7.74s): 05–08 Tinted & Pearl Wide Rail ────────────────
    beat.on(
      12,
      all(
        ...opticalSlabs.map((s) => all(s.opacity.to(0, { duration: 0 }), s.visible.to(false, { duration: 0 }))),
        stage.camera.flyTo(
          { x: 55, y: 0, z: 1120, lookAt: [0, -14, 70] },
          { duration: 0 }
        ),
        ...tintedSlabs.map((slab, i) =>
          all(
            slab.visible.to(true, { duration: 0 }),
            slab.opacity.to(1, { duration: 0 }),
            slab.z.fromTo(-20, 70, {
              duration: beat.dur(1.1),
              delay: beat.dur(i * 0.2),
              ease: spring.snappy,
            }),
            slab.rotY.fromTo(24, -24, {
              duration: beat.dur(3.6),
              delay: beat.dur(i * 0.15),
              ease: 'easeInOutCubic',
            })
          )
        )
      )
    ),
    // Snap HUD 1 frame after camera cut so zero camera-teleport velocity blur hits text
    beat.on(
      12.04,
      all(
        header.visible.to(true, { duration: 0 }),
        header.opacity.to(1, { duration: 0 }),
        footer.visible.to(true, { duration: 0 }),
        footer.opacity.to(1, { duration: 0 }),
        stage.camera.flyTo(
          { x: -55, y: 0, z: 1020, lookAt: [0, -14, 70] },
          { duration: beat.dur(3.86), ease: 'easeInOutCubic' }
        )
      )
    ),

    // ── ACT 3B · Beats 16–20 (7.74–9.68s): Macro Close-Up on 07 Pearl & 08 Obsidian ──────
    beat.on(
      16,
      all(
        header.opacity.to(0, { duration: 0.08 }),
        header.visible.to(false, { duration: 0, delay: 0.08 }),
        footer.opacity.to(0, { duration: 0.08 }),
        footer.visible.to(false, { duration: 0, delay: 0.08 }),
        stage.camera.flyTo(
          { x: 305, y: -24, z: 715, lookAt: [310, -18, 70] },
          { duration: beat.dur(1.5), ease: 'easeOutCubic' }
        ),
        tintedSlabs[2].rotY.fromTo(-28, 28, { duration: beat.dur(3.9), ease: 'easeInOutCubic' }),
        tintedSlabs[2].rotX.fromTo(12, -10, { duration: beat.dur(3.9), ease: 'easeInOutCubic' }),
        tintedSlabs[3].rotY.fromTo(26, -28, { duration: beat.dur(3.9), ease: 'easeInOutCubic' }),
        tintedSlabs[3].rotX.fromTo(-8, 12, { duration: beat.dur(3.9), ease: 'easeInOutCubic' })
      )
    ),

    // ── ACT 4A · Beats 20–24 (9.68–11.61s): 09 Chrome & 10 Aluminium Monumental Pair ─────
    beat.on(
      20,
      all(
        ...tintedSlabs.map((s) => all(s.opacity.to(0, { duration: 0 }), s.visible.to(false, { duration: 0 }))),
        stage.camera.flyTo(
          { x: -60, y: 0, z: 1090, lookAt: [0, -10, 85] },
          { duration: 0 }
        ),
        ...metalSlabs.map((slab, i) =>
          all(
            slab.visible.to(true, { duration: 0 }),
            slab.opacity.to(1, { duration: 0 }),
            slab.z.fromTo(-30, 85, {
              duration: beat.dur(1.2),
              delay: beat.dur(i * 0.25),
              ease: spring.snappy,
            })
          )
        ),
        metalSlabs[0].rotY.fromTo(-32, 30, { duration: beat.dur(3.9), ease: 'easeInOutCubic' }),
        metalSlabs[0].rotX.fromTo(14, -14, { duration: beat.dur(3.9), ease: 'easeInOutCubic' }),
        metalSlabs[1].rotY.fromTo(22, -18, { duration: beat.dur(3.9), ease: 'easeInOutCubic' }),
        metalSlabs[1].rotX.fromTo(-12, 12, { duration: beat.dur(3.9), ease: 'easeInOutCubic' })
      )
    ),
    beat.on(
      20.04,
      all(
        header.visible.to(true, { duration: 0 }),
        header.opacity.to(1, { duration: 0 }),
        footer.visible.to(true, { duration: 0 }),
        footer.opacity.to(1, { duration: 0 }),
        stage.camera.flyTo(
          { x: 25, y: 0, z: 1040, lookAt: [0, -10, 85] },
          { duration: beat.dur(3.86), ease: 'easeInOutCubic' }
        )
      )
    ),

    // ── ACT 4B · Beats 24–28 (11.61–13.55s): 10 Aluminium Brushed Grain Macro ────────────
    beat.on(
      24,
      all(
        header.opacity.to(0, { duration: 0.08 }),
        header.visible.to(false, { duration: 0, delay: 0.08 }),
        footer.opacity.to(0, { duration: 0.08 }),
        footer.visible.to(false, { duration: 0, delay: 0.08 }),
        stage.camera.flyTo(
          { x: 220, y: -10, z: 760, lookAt: [210, -10, 85] },
          { duration: beat.dur(1.6), ease: 'easeOutCubic' }
        ),
        metalSlabs[0].rotY.to(-22, { duration: beat.dur(3.9), ease: 'easeInOutCubic' }),
        metalSlabs[1].rotX.fromTo(-20, 20, { duration: beat.dur(3.9), ease: 'easeInOutCubic' }),
        metalSlabs[1].rotY.fromTo(18, -22, { duration: beat.dur(3.9), ease: 'easeInOutCubic' })
      )
    ),

    // ── ACT 5A · Beats 28–32 (13.55–15.48s): 5-Slab Specimen Fan ─────────────────────────
    beat.on(
      28,
      all(
        ...metalSlabs.map((s) => all(s.opacity.to(0, { duration: 0 }), s.visible.to(false, { duration: 0 }))),
        stage.camera.flyTo(
          { x: -40, y: 0, z: 1185, lookAt: [0, -16, 68] },
          { duration: 0 }
        ),
        ...fanSlabs.map((slab, i) =>
          all(
            slab.visible.to(true, { duration: 0 }),
            slab.opacity.to(1, { duration: 0 }),
            slab.z.fromTo(-30, fanZ[i], {
              duration: beat.dur(1.0),
              delay: beat.dur(Math.abs(i - 2) * 0.16),
              ease: spring.snappy,
            }),
            slab.rotY.fromTo(-22, 22, {
              duration: beat.dur(3.7),
              delay: beat.dur(i * 0.12),
              ease: 'easeInOutCubic',
            })
          )
        )
      )
    ),
    beat.on(
      28.04,
      all(
        header.visible.to(true, { duration: 0 }),
        header.opacity.to(1, { duration: 0 }),
        footer.visible.to(true, { duration: 0 }),
        footer.opacity.to(1, { duration: 0 }),
        stage.camera.flyTo(
          { x: 40, y: 0, z: 1105, lookAt: [0, -16, 68] },
          { duration: beat.dur(3.86), ease: 'easeInOutCubic' }
        )
      )
    ),

    // ── ACT 5B · Beats 32–40 (15.48–19.355s): 180° `flipTo()` Obsidian Finale ────────────
    beat.on(
      32,
      all(
        header.opacity.to(0, { duration: 0.12 }),
        header.visible.to(false, { duration: 0, delay: 0.12 }),
        footer.opacity.to(0, { duration: 0.12 }),
        footer.visible.to(false, { duration: 0, delay: 0.12 }),
        // Retract outer 4 slabs cleanly off-stage
        ...[0, 1, 3, 4].map((idx) => {
          const dir = idx < 2 ? -1 : 1;
          return all(
            fanSlabs[idx].x.to(dir * 1080, { duration: beat.dur(0.85), ease: 'easeInCubic' }),
            fanSlabs[idx].opacity.to(0, { duration: beat.dur(0.75), ease: 'easeOutCubic' }),
            fanSlabs[idx].visible.to(false, { duration: 0, delay: beat.dur(0.85) })
          );
        }),
        // Crisp 180-degree half-turn flip: Liquid 03 turns edge-on at 90deg and opens straight onto Obsidian plaque
        centerSlab.flipTo(
          {
            material: 'obsidian',
            layout: 'card',
            theme: 'light',
            width: 940,
            height: 410,
            depth: 64,
            y: 8,
            z: 95,
            rotY: 8,
            rotX: 3,
            turns: 0.5,
            kicker: 'BEBOU MOTION V2 · WEBGPU',
            title: 'motion.bebou.app',
            subtitle: '10 raymarched 3D materials · 120 Hz live & 4K60 MP4',
            pills: ['8 Glass', '2 Metal', 'MIT'],
            accent: '#FFD23F',
          },
          { duration: beat.dur(2.2), ease: 'easeInOutCubic' }
        ),
        stage.camera.flyTo(
          { x: 0, y: 0, z: 1015, lookAt: [0, 8, 95] },
          { duration: beat.dur(2.2), ease: 'easeInOutCubic' }
        )
      )
    ),

    // Beats 34.2–40.0 (16.55–19.355s): Immediate continuous studio drift (zero frozen hold)
    beat.on(
      34.2,
      all(
        centerSlab.rotY.to(173, { duration: beat.dur(5.8), ease: 'linear' }),
        centerSlab.rotX.to(-3, { duration: beat.dur(5.8), ease: 'linear' }),
        stage.camera.flyTo(
          { x: 0, y: 0, z: 950, lookAt: [0, 8, 95] },
          { duration: beat.dur(5.8), ease: 'linear' }
        )
      )
    ),
  ]);

  return { backdrop, header, footer, interactiveRig, heroClear, opticalSlabs, tintedSlabs, metalSlabs, fanSlabs, centerSlab };
}
