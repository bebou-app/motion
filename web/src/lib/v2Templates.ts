export interface V2Template {
  id: string;
  title: string;
  shortTitle: string;
  badge: string;
  summary: string;
  tryHint: string;
  duration: number;
  background: string;
  supportsAudioDrop?: boolean;
  code: string;
}

export const V2_TEMPLATES: readonly V2Template[] = [
  {
    id: 'glass-materials',
    title: '10 Raymarched 3D Glass & Metal Specimens',
    shortTitle: '10 Glass & Metal 3D',
    badge: 'LiquidGlass3D · 3D Snell + Pathtrace',
    summary:
      'All 10 curated raymarched WebGPU 3D materials (Clear, Frosted, Liquid, Satin, Smoked, Amber, Pearl, Obsidian, Chrome, Aluminium) with true 2-surface multi-bounce Snell refraction, 5-band Cauchy spectral dispersion, and an optional GGX pathtrace mode over a #FAF9F6 GRID 24 architectural sheet.',
    tryHint:
      'Switch `OPTICS_MODE` from `raytrace` (live 120 Hz) to `pathtrace` (cinema GGX path tracing), tweak `cushion` or `material`, move your pointer to tilt, or drop an MP3/WAV track.',
    duration: 19.355,
    background: '#FAF9F6',
    supportsAudioDrop: true,
    code: `const OPTICAL_SET: readonly { material: LiquidGlassMaterial; title: string; indexLabel: string }[] = [
  { material: 'clear', title: 'Clear', indexLabel: '01' },
  { material: 'frosted', title: 'Frosted', indexLabel: '02' },
  { material: 'liquid', title: 'Liquid', indexLabel: '03' },
  { material: 'satin', title: 'Satin', indexLabel: '04' },
];

const TINTED_SET: readonly { material: LiquidGlassMaterial; title: string; indexLabel: string }[] = [
  { material: 'smoked', title: 'Smoked', indexLabel: '05' },
  { material: 'amber', title: 'Amber', indexLabel: '06' },
  { material: 'pearl', title: 'Pearl', indexLabel: '07' },
  { material: 'obsidian', title: 'Obsidian', indexLabel: '08' },
];

const METAL_SET: readonly { material: LiquidGlassMaterial; title: string; indexLabel: string }[] = [
  { material: 'chrome', title: 'Chrome', indexLabel: '09' },
  { material: 'aluminium', title: 'Aluminium', indexLabel: '10' },
];

const FAN_SET: readonly { material: LiquidGlassMaterial; title: string; indexLabel: string }[] = [
  { material: 'amber', title: 'Amber', indexLabel: '06' },
  { material: 'pearl', title: 'Pearl', indexLabel: '07' },
  { material: 'liquid', title: 'Liquid', indexLabel: '03' },
  { material: 'chrome', title: 'Chrome', indexLabel: '09' },
  { material: 'aluminium', title: 'Aluminium', indexLabel: '10' },
];

const HEADER_CSS = \`
  * { box-sizing: border-box; margin: 0; padding: 0; }
  .hdr { width: 100%; height: 100%; display: flex; align-items: center; justify-content: space-between; padding: 0 56px; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, sans-serif; }
  .left { display: flex; align-items: baseline; gap: 20px; }
  .idx { font: 600 18px ui-monospace, "SF Mono", Menlo, monospace; letter-spacing: 0.08em; color: rgba(26, 26, 25, 0.56); }
  .title { font-size: 42px; font-weight: 700; letter-spacing: -0.03em; color: #1A1A19; }
  .pill { font: 700 16px ui-monospace, "SF Mono", Menlo, monospace; letter-spacing: 0.14em; text-transform: uppercase; color: #E55228; border: 2px solid #E55228; border-radius: 999px; padding: 8px 20px; background: rgba(250, 249, 246, 0.85); }
\`;

const BACKDROP_HTML = \`
  <div class="sheet">
    <div class="bands">
      <div class="band-orange"></div>
      <div class="band-charcoal"></div>
    </div>
  </div>
\`;

const BACKDROP_CSS = \`
  * { box-sizing: border-box; margin: 0; padding: 0; }
  .sheet {
    position: relative; width: 100%; height: 100%;
    background-color: #FAF9F6;
    background-image:
      linear-gradient(to right, rgba(26, 26, 25, 0.068) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(26, 26, 25, 0.068) 1px, transparent 1px);
    background-size: 24px 24px; background-position: center center;
  }
  .bands { position: absolute; left: 0; right: 0; top: 50%; transform: translateY(-50%); display: flex; flex-direction: column; }
  .band-orange { width: 100%; height: 76px; background: #E55228; }
  .band-charcoal { width: 100%; height: 76px; background: #1A1A19; }
\`;

const FOOTER_HTML = \`<div class="spec-bar">GRID 24 · #E55228 · #1A1A19 · WEBGPU RAYMARCHED 3D</div>\`;

const FOOTER_CSS = \`
  * { box-sizing: border-box; margin: 0; padding: 0; }
  .spec-bar { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; font: 600 16px ui-monospace, "SF Mono", Menlo, monospace; letter-spacing: 0.18em; color: rgba(26, 26, 25, 0.44); }
\`;

export default function showcaseGlassMaterials(stage: Stage) {
  const beat = stage.beats(124);
  stage.background.setInitial('#FAF9F6');
  stage.look = spatialGlassLook({
    bloomIntensity: 0.14,
    bloomThreshold: 1.55,
    bloomRadius: 0.6,
    edgeChromatic: 0,
    rimSpecular: 0,
  });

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
      if (t >= beat.at(28)) { idx = '10/10'; title = '8 Glass · 2 Metal · 120 Hz'; badge = 'WEBGPU'; }
      else if (t >= beat.at(20)) { idx = '09–10/10'; title = 'Raymarched Metal'; badge = 'METAL'; }
      else if (t >= beat.at(12)) { idx = '05–08/10'; title = 'Tinted &amp; Pearl'; badge = 'GLASS'; }
      else if (t >= beat.at(4)) { idx = '01–04/10'; title = 'Optical Glass'; badge = 'GLASS'; }
      return \`<div class="hdr"><div class="left"><span class="idx">\${idx}</span><span class="title">\${title}</span></div><span class="pill">\${badge}</span></div>\`;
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

  const interactiveRig = new Group3D({ id: 'specimen-rig' });

  // Use 'raytrace' for live 120 Hz browser playback, or switch to 'pathtrace' (pathSamples: 6) for cinema GGX MP4 export
  const OPTICS_MODE: 'fast' | 'raytrace' | 'pathtrace' = 'raytrace';

  const heroClear = new LiquidGlass3D({
    id: 'hero-clear', material: 'clear', layout: 'specimen', opticsMode: OPTICS_MODE, rayBounces: 3, title: 'Clear', indexLabel: '01',
    width: 355, height: 445, depth: 88, bevel: 24, cornerRadius: 42, ior: 1.54, dispersion: 0.24, refractionStrength: 0.9,
    y: -22, z: 24, rotY: -10, rotX: 4, opacity: 1, visible: true,
  });

  const railX = [-465, -155, 155, 465];
  const opticalSlabs = OPTICAL_SET.map((spec, i) => new LiquidGlass3D({
    id: \`opt-\${spec.material}\`, material: spec.material, layout: 'specimen', opticsMode: OPTICS_MODE, rayBounces: 3, title: spec.title, indexLabel: spec.indexLabel,
    width: 270, height: 390, depth: 74, bevel: 20, cornerRadius: 36, x: railX[i], y: -18, z: 70, rotY: -22 + i * 5, rotX: 5, opacity: 0, visible: false,
  }));

  const tintedSlabs = TINTED_SET.map((spec, i) => new LiquidGlass3D({
    id: \`tint-\${spec.material}\`, material: spec.material, layout: 'specimen', opticsMode: OPTICS_MODE, rayBounces: 3, title: spec.title, indexLabel: spec.indexLabel,
    width: 270, height: 390, depth: 78, bevel: 20, cornerRadius: 36, x: railX[i], y: -18, z: 70, rotY: 22 - i * 5, rotX: 5, opacity: 0, visible: false,
  }));

  const metalX = [-240, 240];
  const metalSlabs = METAL_SET.map((spec, i) => new LiquidGlass3D({
    id: \`metal-\${spec.material}\`, material: spec.material, layout: 'specimen', title: spec.title, indexLabel: spec.indexLabel,
    width: 340, height: 430, depth: 86, bevel: 24, cornerRadius: 40, x: metalX[i], y: -10, z: 85, rotY: i === 0 ? -30 : 20, rotX: i === 0 ? 10 : -14, opacity: 0, visible: false,
  }));

  const fanX = [-530, -265, 0, 265, 530];
  const fanZ = [54, 68, 84, 68, 54];
  const fanSlabs = FAN_SET.map((spec, i) => new LiquidGlass3D({
    id: \`fan-\${spec.material}\`, material: spec.material, layout: 'specimen', opticsMode: OPTICS_MODE, rayBounces: 3, title: spec.title, indexLabel: spec.indexLabel,
    width: 238, height: 356, depth: 68, bevel: 18, cornerRadius: 32, x: fanX[i], y: -20, z: fanZ[i], rotY: -20 + i * 4, rotX: 4, opacity: 0, visible: false,
  }));
  const centerSlab = fanSlabs[2];

  interactiveRig.add(heroClear, ...opticalSlabs, ...tintedSlabs, ...metalSlabs, ...fanSlabs);
  stage.add(backdrop, header, footer, interactiveRig);

  stage.onFrame(() => {
    if (!stage.pointer.active.value) return;
    const px = (stage.pointer.x.value - 0.5) * 2;
    const py = (stage.pointer.y.value - 0.5) * 2;
    interactiveRig.rotY.springTo(px * 12, spring.snappy);
    interactiveRig.rotX.springTo(-py * 8, spring.snappy);
  });

  stage.act(({ all, chain }) => [
    beat.on(0, all(
      stage.camera.flyTo({ x: 0, y: 0, z: 985, lookAt: [0, -14, 70] }, { duration: beat.dur(4.0), ease: 'easeOutSine' }),
      heroClear.z.fromTo(24, 125, { duration: beat.dur(1.6), ease: spring.snappy }),
      chain(
        heroClear.rotY.fromTo(-10, -28, { duration: beat.dur(1.4), ease: 'easeOutCubic' }),
        heroClear.rotY.to(26, { duration: beat.dur(2.7), ease: 'linear' })
      ),
      heroClear.rotX.fromTo(4, 12, { duration: beat.dur(4.0), ease: 'linear' })
    )),
    beat.on(4, all(
      heroClear.opacity.to(0, { duration: 0 }), heroClear.visible.to(false, { duration: 0 }),
      stage.camera.flyTo({ x: -55, y: 0, z: 1130, lookAt: [0, -14, 70] }, { duration: 0 }),
      ...opticalSlabs.map((slab, i) => all(
        slab.visible.to(true, { duration: 0 }), slab.opacity.to(1, { duration: 0 }),
        slab.z.fromTo(-20, 70, { duration: beat.dur(1.1), delay: beat.dur(i * 0.2), ease: spring.snappy }),
        slab.rotY.fromTo(-24, 24, { duration: beat.dur(3.6), delay: beat.dur(i * 0.15), ease: 'easeInOutCubic' })
      ))
    )),
    beat.on(4.05, stage.camera.flyTo({ x: 55, y: 0, z: 1030, lookAt: [0, -14, 70] }, { duration: beat.dur(3.85), ease: 'easeInOutCubic' })),
    beat.on(8, all(
      header.opacity.to(0, { duration: 0.08 }), header.visible.to(false, { duration: 0, delay: 0.08 }),
      footer.opacity.to(0, { duration: 0.08 }), footer.visible.to(false, { duration: 0, delay: 0.08 }),
      stage.camera.flyTo({ x: 10, y: -18, z: 710, lookAt: [4, -18, 70] }, { duration: beat.dur(1.5), ease: 'easeOutCubic' }),
      opticalSlabs[1].rotY.fromTo(20, -24, { duration: beat.dur(3.9), ease: 'easeInOutCubic' }),
      opticalSlabs[2].rotY.fromTo(-30, 32, { duration: beat.dur(3.9), ease: 'easeInOutCubic' }),
      opticalSlabs[2].rotX.fromTo(10, -8, { duration: beat.dur(3.9), ease: 'easeInOutCubic' })
    )),
    beat.on(12, all(
      ...opticalSlabs.map((s) => all(s.opacity.to(0, { duration: 0 }), s.visible.to(false, { duration: 0 }))),
      stage.camera.flyTo({ x: 55, y: 0, z: 1120, lookAt: [0, -14, 70] }, { duration: 0 }),
      ...tintedSlabs.map((slab, i) => all(
        slab.visible.to(true, { duration: 0 }), slab.opacity.to(1, { duration: 0 }),
        slab.z.fromTo(-20, 70, { duration: beat.dur(1.1), delay: beat.dur(i * 0.2), ease: spring.snappy }),
        slab.rotY.fromTo(24, -24, { duration: beat.dur(3.6), delay: beat.dur(i * 0.15), ease: 'easeInOutCubic' })
      ))
    )),
    beat.on(12.04, all(
      header.visible.to(true, { duration: 0 }), header.opacity.to(1, { duration: 0 }),
      footer.visible.to(true, { duration: 0 }), footer.opacity.to(1, { duration: 0 }),
      stage.camera.flyTo({ x: -55, y: 0, z: 1020, lookAt: [0, -14, 70] }, { duration: beat.dur(3.86), ease: 'easeInOutCubic' })
    )),
    beat.on(16, all(
      header.opacity.to(0, { duration: 0.08 }), header.visible.to(false, { duration: 0, delay: 0.08 }),
      footer.opacity.to(0, { duration: 0.08 }), footer.visible.to(false, { duration: 0, delay: 0.08 }),
      stage.camera.flyTo({ x: 305, y: -24, z: 715, lookAt: [310, -18, 70] }, { duration: beat.dur(1.5), ease: 'easeOutCubic' }),
      tintedSlabs[2].rotY.fromTo(-28, 28, { duration: beat.dur(3.9), ease: 'easeInOutCubic' }),
      tintedSlabs[2].rotX.fromTo(12, -10, { duration: beat.dur(3.9), ease: 'easeInOutCubic' }),
      tintedSlabs[3].rotY.fromTo(26, -28, { duration: beat.dur(3.9), ease: 'easeInOutCubic' }),
      tintedSlabs[3].rotX.fromTo(-8, 12, { duration: beat.dur(3.9), ease: 'easeInOutCubic' })
    )),
    beat.on(20, all(
      ...tintedSlabs.map((s) => all(s.opacity.to(0, { duration: 0 }), s.visible.to(false, { duration: 0 }))),
      stage.camera.flyTo({ x: -60, y: 0, z: 1090, lookAt: [0, -10, 85] }, { duration: 0 }),
      ...metalSlabs.map((slab, i) => all(
        slab.visible.to(true, { duration: 0 }), slab.opacity.to(1, { duration: 0 }),
        slab.z.fromTo(-30, 85, { duration: beat.dur(1.2), delay: beat.dur(i * 0.25), ease: spring.snappy })
      )),
      metalSlabs[0].rotY.fromTo(-32, 30, { duration: beat.dur(3.9), ease: 'easeInOutCubic' }),
      metalSlabs[0].rotX.fromTo(14, -14, { duration: beat.dur(3.9), ease: 'easeInOutCubic' }),
      metalSlabs[1].rotY.fromTo(22, -18, { duration: beat.dur(3.9), ease: 'easeInOutCubic' }),
      metalSlabs[1].rotX.fromTo(-12, 12, { duration: beat.dur(3.9), ease: 'easeInOutCubic' })
    )),
    beat.on(20.04, all(
      header.visible.to(true, { duration: 0 }), header.opacity.to(1, { duration: 0 }),
      footer.visible.to(true, { duration: 0 }), footer.opacity.to(1, { duration: 0 }),
      stage.camera.flyTo({ x: 25, y: 0, z: 1040, lookAt: [0, -10, 85] }, { duration: beat.dur(3.86), ease: 'easeInOutCubic' })
    )),
    beat.on(24, all(
      header.opacity.to(0, { duration: 0.08 }), header.visible.to(false, { duration: 0, delay: 0.08 }),
      footer.opacity.to(0, { duration: 0.08 }), footer.visible.to(false, { duration: 0, delay: 0.08 }),
      stage.camera.flyTo({ x: 220, y: -10, z: 760, lookAt: [210, -10, 85] }, { duration: beat.dur(1.6), ease: 'easeOutCubic' }),
      metalSlabs[0].rotY.to(-22, { duration: beat.dur(3.9), ease: 'easeInOutCubic' }),
      metalSlabs[1].rotX.fromTo(-20, 20, { duration: beat.dur(3.9), ease: 'easeInOutCubic' }),
      metalSlabs[1].rotY.fromTo(18, -22, { duration: beat.dur(3.9), ease: 'easeInOutCubic' })
    )),
    beat.on(28, all(
      ...metalSlabs.map((s) => all(s.opacity.to(0, { duration: 0 }), s.visible.to(false, { duration: 0 }))),
      stage.camera.flyTo({ x: -40, y: 0, z: 1185, lookAt: [0, -16, 68] }, { duration: 0 }),
      ...fanSlabs.map((slab, i) => all(
        slab.visible.to(true, { duration: 0 }), slab.opacity.to(1, { duration: 0 }),
        slab.z.fromTo(-30, fanZ[i], { duration: beat.dur(1.0), delay: beat.dur(Math.abs(i - 2) * 0.16), ease: spring.snappy }),
        slab.rotY.fromTo(-22, 22, { duration: beat.dur(3.7), delay: beat.dur(i * 0.12), ease: 'easeInOutCubic' })
      ))
    )),
    beat.on(28.04, all(
      header.visible.to(true, { duration: 0 }), header.opacity.to(1, { duration: 0 }),
      footer.visible.to(true, { duration: 0 }), footer.opacity.to(1, { duration: 0 }),
      stage.camera.flyTo({ x: 40, y: 0, z: 1105, lookAt: [0, -16, 68] }, { duration: beat.dur(3.86), ease: 'easeInOutCubic' })
    )),
    beat.on(32, all(
      header.opacity.to(0, { duration: 0.12 }), header.visible.to(false, { duration: 0, delay: 0.12 }),
      footer.opacity.to(0, { duration: 0.12 }), footer.visible.to(false, { duration: 0, delay: 0.12 }),
      ...[0, 1, 3, 4].map((idx) => {
        const dir = idx < 2 ? -1 : 1;
        return all(
          fanSlabs[idx].x.to(dir * 1080, { duration: beat.dur(0.85), ease: 'easeInCubic' }),
          fanSlabs[idx].opacity.to(0, { duration: beat.dur(0.75), ease: 'easeOutCubic' }),
          fanSlabs[idx].visible.to(false, { duration: 0, delay: beat.dur(0.85) })
        );
      }),
      centerSlab.flipTo({
        material: 'obsidian', layout: 'card', theme: 'light',
        width: 940, height: 410, depth: 64, y: 8, z: 95, rotY: 8, rotX: 3, turns: 0.5,
        kicker: 'BEBOU MOTION V2 · WEBGPU', title: 'motion.bebou.app',
        subtitle: '10 raymarched 3D materials · 120 Hz live & 4K60 MP4',
        pills: ['8 Glass', '2 Metal', 'MIT'], accent: '#FFD23F',
      }, { duration: beat.dur(2.2), ease: 'easeInOutCubic' }),
      stage.camera.flyTo({ x: 0, y: 0, z: 1015, lookAt: [0, 8, 95] }, { duration: beat.dur(2.2), ease: 'easeInOutCubic' })
    )),
    beat.on(34.2, all(
      centerSlab.rotY.to(173, { duration: beat.dur(5.8), ease: 'linear' }),
      centerSlab.rotX.to(-3, { duration: beat.dur(5.8), ease: 'linear' }),
      stage.camera.flyTo({ x: 0, y: 0, z: 950, lookAt: [0, 8, 95] }, { duration: beat.dur(5.8), ease: 'linear' })
    )),
  ]);

  return { heroClear, centerSlab, interactiveRig, header, footer, backdrop };
}`,
  },
  {
    id: 'dither-waves',
    title: 'Dither Waves Bento · WebGPU Halftone Transitions',
    shortTitle: 'Dither Waves Bento',
    badge: 'DitherWaveCard · 128 BPM Loop',
    summary:
      'Seamless 12-beat (5.625s) 128 BPM dark hardware-craft bento loop powered by analytical WebGPU DitherWaveCard shaders: staggered iridescent halftone sweeps, chromatic rim shimmer, tactile Z-recoil physics, and C1-smooth camera breathing.',
    tryHint:
      'Tweak `palette` (`iridescent`, `mono`, `cobalt`), `dotSize`, `waveWidth`, or `origin` (`bottom`, `left`, `radial`) for instant 120 Hz updates.',
    duration: 5.625,
    background: '#09090B',
    supportsAudioDrop: true,
    code: `const CARD_CSS = \`
.card{position:relative;width:100%;height:100%;border-radius:24px;border:1px solid rgba(255,255,255,.11);background:linear-gradient(180deg,#17171B 0%,#111114 100%);box-shadow:inset 0 1px 0 rgba(255,255,255,.08);color:#FAFAFA;padding:26px 32px 24px;display:flex;flex-direction:column;justify-content:space-between;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Inter",system-ui,sans-serif}
.card-wide{padding:32px 40px;flex-direction:row;align-items:stretch;gap:44px}
.dot-bg{position:absolute;inset:0;pointer-events:none;opacity:.34;background-image:radial-gradient(rgba(255,255,255,.09) 1px,transparent 1px);background-size:16px 16px}
.card-content{position:relative;z-index:1;width:100%;height:100%;display:flex;flex-direction:column;justify-content:space-between}
.card-wide-inner{position:relative;z-index:1;width:100%;height:100%;display:flex;flex-direction:row;align-items:stretch;justify-content:space-between;gap:40px}
.header{display:flex;align-items:center;justify-content:space-between;gap:14px}
.kicker{display:inline-flex;align-items:center;gap:11px;font-family:ui-monospace,"SF Mono",Menlo,monospace;font-size:18px;font-weight:700;letter-spacing:.10em;text-transform:uppercase;color:#D4D4D8}
.kicker-muted{font-family:ui-monospace,"SF Mono",Menlo,monospace;font-size:17px;font-weight:600;letter-spacing:.03em;color:#A1A1AA}
.dot{width:11px;height:11px;border-radius:999px;display:inline-block;flex-shrink:0}
.dot-amber{background:#F59E0B;box-shadow:0 0 0 4px rgba(245,158,11,.22)}
.dot-green{background:#22C55E;box-shadow:0 0 0 4px rgba(34,197,94,.24),0 0 12px rgba(34,197,94,.6)}
.dot-zinc{background:#D4D4D8;box-shadow:0 0 0 4px rgba(212,212,216,.16)}
.badge-row{display:inline-flex;align-items:center;gap:10px}
.pill-badge{display:inline-flex;align-items:center;gap:7px;padding:6px 15px;border-radius:999px;font-family:ui-monospace,"SF Mono",Menlo,monospace;font-size:15.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase}
.pill-pass{color:#4ADE80;background:rgba(34,197,94,.16);border:1px solid rgba(34,197,94,.42)}
.pill-cyan{color:#38BDF8;background:rgba(56,189,248,.16);border:1px solid rgba(56,189,248,.42)}
.pill-amber{color:#FBBF24;background:rgba(245,158,11,.15);border:1px solid rgba(245,158,11,.36)}
.pill-neutral{color:#E4E4E7;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.16)}
.hero-block{display:flex;align-items:flex-end;justify-content:space-between;gap:16px}
.hero-num{font-family:ui-monospace,"SF Mono",Menlo,monospace;font-size:84px;font-weight:700;line-height:.94;letter-spacing:-.045em;color:#FAFAFA;font-variant-numeric:tabular-nums}
.hero-num-dim{color:#71717A;font-weight:600}
.hero-status{display:flex;flex-direction:column;align-items:flex-end;gap:10px;padding-bottom:4px}
.hero-label{font-size:25px;font-weight:600;letter-spacing:-.02em;color:#D4D4D8}
.hero-label-green{color:#4ADE80}.hero-label-cyan{color:#38BDF8}
.specs{display:flex;flex-direction:column;border-top:1px solid rgba(255,255,255,.09);padding-top:11px;gap:8px}
.spec-row{display:flex;align-items:center;justify-content:space-between;font-size:19.5px;line-height:1.25}
.spec-key{color:#A1A1AA;font-weight:500}
.spec-val{font-family:ui-monospace,"SF Mono",Menlo,monospace;color:#F4F4F5;font-weight:600;font-size:18.5px;letter-spacing:-.01em}
.cta{width:100%;height:56px;border-radius:999px;display:flex;align-items:center;justify-content:center;gap:10px;font-size:21px;font-weight:700;letter-spacing:-.015em}
.cta-white{background:#F4F4F5;color:#09090B}
.cta-dark{background:#202026;color:#F4F4F5;border:1px solid rgba(255,255,255,.16)}
.wide-left{flex:1;display:flex;flex-direction:column;justify-content:space-between;min-width:0}
.wide-title-group{display:flex;flex-direction:column;gap:10px}
.wide-title{font-size:64px;font-weight:700;line-height:1;letter-spacing:-.04em;color:#FAFAFA}
.wide-sub{font-size:25px;font-weight:500;color:#D4D4D8;letter-spacing:-.015em}
.wide-divider{width:1px;background:rgba(255,255,255,.1);margin:4px 0}
.wide-right{width:416px;flex-shrink:0;display:flex;flex-direction:column;justify-content:space-between;align-items:flex-end}
.wide-hero-wrap{display:flex;flex-direction:column;align-items:flex-end;gap:10px}
.wide-hero-num{font-family:ui-monospace,"SF Mono",Menlo,monospace;font-size:92px;font-weight:700;line-height:.94;letter-spacing:-.05em;color:#FAFAFA;font-variant-numeric:tabular-nums}
.wide-hero-unit{font-size:50px;font-weight:600;color:#A1A1AA;letter-spacing:-.02em}
.release-bar-wrap,.telemetry-wrap{display:flex;flex-direction:column;gap:10px}
.release-meta{display:flex;align-items:center;justify-content:space-between;font-family:ui-monospace,"SF Mono",Menlo,monospace;font-size:16.5px;font-weight:600;letter-spacing:.08em;color:#A1A1AA}
.release-bar{display:flex;align-items:center;gap:10px}
.release-seg{height:12px;flex:1;border-radius:999px;background:rgba(255,255,255,.14)}
.release-seg-lit{background:#F4F4F5}
.telemetry-meta{display:flex;align-items:center;justify-content:space-between;font-family:ui-monospace,"SF Mono",Menlo,monospace;font-size:16.5px;font-weight:700;letter-spacing:.08em;color:#4ADE80}
\`;

function dotRowSvg(count: number, lit: number, color: string, step = 19, r = 4.6, mid?: number): string {
  const w = (count - 1) * step + 12;
  const circles = Array.from({ length: count }, (_, i) => {
    const fill = i < lit ? color : i === mid ? '#71717A' : '#3F3F46';
    return \`<circle cx="\${6 + i * step}" cy="6" r="\${r}" fill="\${fill}"/>\`;
  }).join('');
  return \`<svg xmlns="http://www.w3.org/2000/svg" width="\${w}" height="12" viewBox="0 0 \${w} 12" fill="none">\${circles}</svg>\`;
}

const CHECK_SVG = \`<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none"><circle cx="4" cy="13" r="2.25" fill="#22C55E"/><circle cx="8" cy="17" r="2.25" fill="#22C55E"/><circle cx="12" cy="13" r="2.25" fill="#22C55E"/><circle cx="16" cy="9" r="2.25" fill="#22C55E"/><circle cx="20" cy="5" r="2.25" fill="#22C55E"/></svg>\`;

function buildBarcodeSvg(): string {
  const widths = [4,2,7,3,2,5,3,8,2,4,2,6,3,2,9,2,4,3,6,2,5,2,3,8,2,4,2,5,3,7,2,4,6,2,3,5,2,8,3,4,2,6,3,2,5,4,2,7,3,2,4,6,2,5,3,4];
  let x = 0;
  const rects = widths.map((w, i) => {
    const accent = i % 9 === 2 || i % 13 === 5;
    const fill = accent ? '#22C55E' : i % 3 === 0 ? '#E4E4E7' : '#52525B';
    const h = accent ? 38 : i % 2 === 0 ? 32 : 24;
    const r = \`<rect x="\${x}" y="\${38 - h}" width="\${w}" height="\${h}" rx="1.2" fill="\${fill}"/>\`;
    x += w + 5;
    return r;
  });
  return \`<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="40" viewBox="0 0 \${x} 40" preserveAspectRatio="none">\${rects.join('')}</svg>\`;
}

export default function showcaseDitherWaves(stage: Stage) {
  const beat = stage.beats(128);
  stage.background.setInitial('#09090B');
  stage.look = spatialGlassLook({ bloomIntensity: 0.16, bloomThreshold: 0.94, bloomRadius: 0.55, edgeChromatic: 0, rimSpecular: 0 });
  stage.camera.position.setInitial([-14, 0, 1222]);
  stage.camera.target.setInitial([0, 0, 0]);

  const shared = {
    cornerRadius: 24, dpr: 2, origin: 'bottom' as const,
    waveWidth: 0.40, dotSize: 4.5, chromatic: 1.15, rimShimmer: 1.1,
    palette: 'iridescent' as const, castShadow: false,
    beforeCss: CARD_CSS, afterCss: CARD_CSS,
  };

  const card1 = new DitherWaveCard({
    id: 'card-ci', ...shared, width: 711, height: 390, x: -364.5, y: 215, z: 0,
    beforeHtml: \`<div class="card"><div class="dot-bg"></div><div class="card-content">
      <div class="header"><div class="kicker"><span class="dot dot-amber"></span><span>MAIN · #418</span></div><div class="pill-badge pill-amber">CI RUNNING</div></div>
      <div class="hero-block"><div class="hero-num">04<span class="hero-num-dim"> / 06</span></div><div class="hero-status"><div class="hero-label">Building</div>\${dotRowSvg(6, 4, '#F59E0B')}</div></div>
      <div class="specs"><div class="spec-row"><span class="spec-key">Branch</span><span class="spec-val">feat/dither-wave</span></div><div class="spec-row"><span class="spec-key">Checks</span><span class="spec-val">4 of 6 running</span></div></div>
      <div class="cta cta-white">Merge PR</div>
    </div></div>\`,
    afterHtml: \`<div class="card"><div class="dot-bg"></div><div class="card-content">
      <div class="header"><div class="kicker"><span>MAIN · #418</span></div><div class="badge-row">\${CHECK_SVG}<div class="pill-badge pill-pass">PASS</div></div></div>
      <div class="hero-block"><div class="hero-num">06<span class="hero-num-dim"> / 06</span></div><div class="hero-status"><div class="hero-label hero-label-green">Merged</div>\${dotRowSvg(6, 6, '#22C55E')}</div></div>
      <div class="specs"><div class="spec-row"><span class="spec-key">Build time</span><span class="spec-val">142 ms</span></div><div class="spec-row"><span class="spec-key">Deploy</span><span class="spec-val">Queued</span></div></div>
      <div class="cta cta-dark">View commit</div>
    </div></div>\`,
  });

  const card2 = new DitherWaveCard({
    id: 'card-render', ...shared, width: 711, height: 390, x: 364.5, y: 215, z: 0,
    beforeHtml: \`<div class="card"><div class="dot-bg"></div><div class="card-content">
      <div class="header"><div class="kicker"><span class="dot dot-zinc"></span><span>SCENE.TS</span></div><div class="kicker-muted">WebCodecs H.264</div></div>
      <div class="hero-block"><div class="hero-num">42<span class="hero-num-dim">%</span></div><div class="hero-status"><div class="hero-label">Rendering</div>\${dotRowSvg(10, 4, '#FAFAFA', 15, 4.2, 4)}</div></div>
      <div class="specs"><div class="spec-row"><span class="spec-key">Resolution</span><span class="spec-val">3840 × 2160</span></div><div class="spec-row"><span class="spec-key">Pipeline</span><span class="spec-val">WebGPU HDR</span></div></div>
      <div class="cta cta-white">Export 4K60</div>
    </div></div>\`,
    afterHtml: \`<div class="card"><div class="dot-bg"></div><div class="card-content">
      <div class="header"><div class="kicker"><span>SCENE.TS</span></div><div class="pill-badge pill-cyan">4K HDR</div></div>
      <div class="hero-block"><div class="hero-num">4K60</div><div class="hero-status"><div class="hero-label hero-label-cyan">Exported</div>\${dotRowSvg(10, 10, '#38BDF8', 15, 4.2)}</div></div>
      <div class="specs"><div class="spec-row"><span class="spec-key">Render time</span><span class="spec-val">1.8 s</span></div><div class="spec-row"><span class="spec-key">Size</span><span class="spec-val">9.4 MB · H.264</span></div></div>
      <div class="cta cta-dark">Open MP4</div>
    </div></div>\`,
  });

  const card3 = new DitherWaveCard({
    id: 'card-prod', ...shared, width: 1440, height: 412, x: 0, y: -204, z: 0,
    beforeHtml: \`<div class="card card-wide"><div class="dot-bg"></div><div class="card-wide-inner">
      <div class="wide-left">
        <div class="kicker"><span class="dot dot-amber"></span><span>BEBOU.APP · STAGED</span></div>
        <div class="wide-title-group"><div class="wide-title">Ready to ship</div><div class="wide-sub">3 edge regions · 0 warnings</div></div>
        <div class="release-bar-wrap"><div class="release-meta"><span>SFO · FRA · NRT</span><span>STAGE 3 / 4</span></div><div class="release-bar"><div class="release-seg release-seg-lit"></div><div class="release-seg release-seg-lit"></div><div class="release-seg release-seg-lit"></div><div class="release-seg"></div></div></div>
      </div>
      <div class="wide-divider"></div>
      <div class="wide-right"><div class="pill-badge pill-neutral">RELEASE CANDIDATE</div><div class="wide-hero-wrap"><div class="wide-hero-num">v2.0.4</div></div><div class="cta cta-white">Deploy to prod</div></div>
    </div></div>\`,
    afterHtml: \`<div class="card card-wide"><div class="dot-bg"></div><div class="card-wide-inner">
      <div class="wide-left">
        <div class="kicker" style="color:#4ADE80"><span class="dot dot-green"></span><span>LIVE · EDGE</span></div>
        <div class="wide-title-group"><div class="wide-title">Shipped to prod</div><div class="wide-sub">Global edge live · Rollback ready</div></div>
        <div class="telemetry-wrap"><div class="telemetry-meta"><span>EDGE TELEMETRY · 3 REGIONS NOMINAL</span><span>99.99%</span></div>\${buildBarcodeSvg()}</div>
      </div>
      <div class="wide-divider"></div>
      <div class="wide-right"><div class="pill-badge pill-pass">200 OK</div><div class="wide-hero-wrap"><div class="wide-hero-num">12<span class="wide-hero-unit"> ms</span></div></div><div class="cta cta-dark">Open site</div></div>
    </div></div>\`,
  });

  stage.add(card1, card2, card3);
  const waveDur = beat.dur(1.45);

  stage.act(({ all, chain }) => {
    const recoil = (card: DitherWaveCard, sign = 1) => all(
      chain(
        card.z.to(-12, { duration: beat.dur(0.24), ease: 'easeOutQuad' }),
        card.z.to(6, { duration: beat.dur(0.56), ease: 'easeInOutCubic' }),
        card.z.to(0, { duration: beat.dur(0.65), ease: 'easeOutCubic' }),
      ),
      chain(
        card.rotX.to(2.0 * sign, { duration: beat.dur(0.32), ease: 'easeOutQuad' }),
        card.rotX.to(0, { duration: beat.dur(1.13), ease: 'easeInOutCubic' }),
      ),
    );
    return [
      beat.on(0.0, all(card1.wave({ from: 0, to: 1, duration: waveDur, ease: 'easeInOutCubic' }), recoil(card1, 1))),
      beat.on(0.3, all(card2.wave({ from: 0, to: 1, duration: waveDur, ease: 'easeInOutCubic' }), recoil(card2, 1))),
      beat.on(0.6, all(card3.wave({ from: 0, to: 1, duration: waveDur, ease: 'easeInOutCubic' }), recoil(card3, 1))),
      beat.on(0.0, chain(
        stage.camera.flyTo({ x: 16, y: 0, z: 1196 }, { duration: beat.dur(6.0), ease: 'easeInOutSine' }),
        stage.camera.flyTo({ x: -14, y: 0, z: 1222 }, { duration: beat.dur(6.0), ease: 'easeInOutSine' }),
      )),
      beat.on(6.5, all(card3.wave({ from: 1, to: 2, duration: waveDur, ease: 'easeInOutCubic' }), recoil(card3, -1))),
      beat.on(6.8, all(card2.wave({ from: 1, to: 2, duration: waveDur, ease: 'easeInOutCubic' }), recoil(card2, -1))),
      beat.on(7.1, all(card1.wave({ from: 1, to: 2, duration: waveDur, ease: 'easeInOutCubic' }), recoil(card1, -1))),
    ];
  });

  return { card1, card2, card3 };
}`,
  },
  {
    id: 'macro-launch',
    title: 'Macro-to-3D Launch · LightRibbon3D & 8-Act Film',
    shortTitle: 'Macro-to-3D Launch',
    badge: 'LightRibbon3D · CodeStream · Cursor3D · LiquidGlass3D',
    summary:
      'Self-contained 23.2s (48 beats @ 124 BPM) 8-act launch film with zero external video assets: analytical silky cobalt LightRibbon3D, 4x DPR macro UI dolly, glowing CodeStream artboard + Cursor3D + LiquidGlass3D reveal, prompt pill typing, live Studio workbench proof, 3D void flyover, and vector selection handles.',
    tryHint:
      'Scrub across Acts 1–8, edit `silkRibbon` palette (`primaryColor`, `twist`, `spread`), or drop a 124 BPM MP3/WAV track.',
    duration: 23.23,
    background: '#000000',
    supportsAudioDrop: true,
    code: `const SANS = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", sans-serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Monaco, Consolas, monospace';

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const cr = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
  ctx.beginPath();
  ctx.moveTo(x + cr, y);
  ctx.arcTo(x + w, y, x + w, y + h, cr);
  ctx.arcTo(x + w, y + h, x, y + h, cr);
  ctx.arcTo(x, y + h, x, y, cr);
  ctx.arcTo(x, y, x + w, y, cr);
  ctx.closePath();
}

function drawTrackedText(ctx: CanvasRenderingContext2D, text: string, cx: number, y: number, tracking: number) {
  const chars = [...text];
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + Math.max(0, chars.length - 1) * tracking;
  let x = cx - total * 0.5;
  ctx.textAlign = 'left';
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], x, y);
    x += widths[i] + tracking;
  }
}

function drawSelectionBox(
  ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number,
  color: string, pillLabel: string, pillBelow: boolean, alpha: number
) {
  if (alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.fillStyle = color === '#EC4899' ? 'rgba(236,72,153,0.07)' : 'rgba(34,197,94,0.07)';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;
  ctx.strokeRect(x, y, w, h);
  const hs = 9;
  for (const [cx, cy] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(cx - hs * 0.5, cy - hs * 0.5, hs, hs);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.strokeRect(cx - hs * 0.5, cy - hs * 0.5, hs, hs);
  }
  ctx.font = \`700 13px \${MONO}\`;
  const pw = ctx.measureText(pillLabel).width + 20;
  const ph = 24;
  const px = pillBelow ? x + w - pw : x;
  const py = pillBelow ? y + h + 10 : y - ph - 10;
  drawRoundedRect(ctx, px, py, pw, ph, 6);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.fillStyle = '#040814';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(pillLabel, px + pw * 0.5, py + ph * 0.5 + 0.5);
  ctx.restore();
}

export default function showcaseMacroLaunch(stage: Stage) {
  const beat = stage.beats(124);
  stage.background.setInitial('#000000');
  stage.look = spatialGlassLook({ bloomIntensity: 0.34, bloomThreshold: 0.9, bloomRadius: 0.85, edgeChromatic: 0.04, rimSpecular: 0 });

  const silkRibbon = new LightRibbon3D({
    id: 'cobalt-silk-ribbon', mode: 'silk',
    primaryColor: '#1D4ED8', secondaryColor: '#02081C', accentColor: '#60A5FA',
    width: 4400, height: 2500, z: -320, intensity: 0.72, spread: 0.84, twist: 1.08, speed: 0.72, opacity: 1, castShadow: false,
  });

  // Act 1: Silky Cobalt Ribbon -> Geometric Emblem
  const emblem = new Node3D({ id: 'act1-emblem', z: 24, width: 960, height: 440, dpr: 2, scale: 0.9, opacity: 0.12, castShadow: false });
  emblem.getDirtyHash = () => 'act1-emblem-v2';
  emblem.renderSurface = (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const cx = w * 0.5;
    ctx.save(); ctx.translate(cx, h * 0.54); ctx.scale(1, 0.55);
    const feather = ctx.createRadialGradient(0, 0, 30, 0, 0, 340);
    feather.addColorStop(0, 'rgba(2,6,20,0.72)'); feather.addColorStop(0.6, 'rgba(2,6,20,0.34)'); feather.addColorStop(1, 'rgba(2,6,20,0)');
    ctx.fillStyle = feather; ctx.fillRect(-360, -360, 720, 720); ctx.restore();
    const bw = 132, bh = 132, bx = cx - 66, by = 52;
    const halo = ctx.createRadialGradient(cx, by + 66, 18, cx, by + 66, 148);
    halo.addColorStop(0, 'rgba(59,130,246,0.34)'); halo.addColorStop(0.55, 'rgba(29,78,216,0.12)'); halo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = halo; ctx.fillRect(cx - 160, by - 40, 320, 220);
    drawRoundedRect(ctx, bx, by, bw, bh, 30);
    const body = ctx.createLinearGradient(bx, by, bx, by + bh);
    body.addColorStop(0, '#0C1A3D'); body.addColorStop(0.45, '#060C1D'); body.addColorStop(1, '#030610');
    ctx.fillStyle = body; ctx.fill();
    const rim = ctx.createLinearGradient(bx, by, bx, by + bh);
    rim.addColorStop(0, '#93C5FD'); rim.addColorStop(0.28, '#3B82F6'); rim.addColorStop(1, 'rgba(29,78,216,0.45)');
    ctx.strokeStyle = rim; ctx.lineWidth = 2.5; ctx.stroke();
    ctx.save(); drawRoundedRect(ctx, bx + 2, by + 2, bw - 4, 28, 26); ctx.clip();
    ctx.fillStyle = 'rgba(59,130,246,0.22)'; ctx.fillRect(bx, by, bw, 30);
    ctx.strokeStyle = 'rgba(147,197,253,0.7)'; ctx.lineWidth = 4;
    for (let sx = bx + 16; sx < bx + bw; sx += 26) { ctx.beginPath(); ctx.moveTo(sx, by + 28); ctx.lineTo(sx + 12, by + 2); ctx.stroke(); }
    ctx.restore();
    ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 10; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(cx - 32, by + 102); ctx.lineTo(cx - 32, by + 56); ctx.lineTo(cx, by + 84); ctx.lineTo(cx + 32, by + 56); ctx.lineTo(cx + 32, by + 102); ctx.stroke();
    ctx.fillStyle = '#60A5FA'; ctx.beginPath(); ctx.arc(cx, by + 53, 4.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#FFFFFF'; ctx.font = \`800 44px \${SANS}\`; ctx.textBaseline = 'middle';
    drawTrackedText(ctx, 'BEBOU MOTION V2', cx, 248, 7);
    ctx.fillStyle = '#93C5FD'; ctx.font = \`600 18px \${MONO}\`;
    drawTrackedText(ctx, 'TYPESCRIPT  ·  WEBGPU  ·  120 HZ', cx, 302, 3.5);
  };

  // Act 2: Extreme 220% Macro UI Controls (4x DPR tack-sharp)
  const macroToolbar = new HtmlSurface({
    id: 'act2-macro-toolbar', width: 960, height: 224, dpr: 4, rotX: 10, rotY: -14, opacity: 0, castShadow: false,
    html: \`<div class="bar"><div class="top-rim"></div>
      <div class="row"><div class="g"><span class="dot"></span><span class="file">scene.ts</span><span class="meta">Live · 1.1 ms</span></div><div class="g"><span class="fps">WebGPU · 120 fps</span><span class="cta">Export 1080P</span></div></div>
      <div class="divider"></div>
      <div class="row"><span class="lbl">LOOK OVERRIDE</span><div class="g"><span class="pill active">Spatial Glass</span><span class="pill">Dither</span><span class="pill">Pixel CRT</span><span class="pill">Edge-ASCII</span></div></div>
    </div>\`,
    css: \`*{box-sizing:border-box;margin:0;padding:0}
      .bar{position:relative;width:960px;height:224px;border-radius:28px;background:linear-gradient(180deg,#0B152E 0%,#050914 48%,#03060E 100%);border:1.5px solid rgba(59,130,246,.55);box-shadow:inset 0 1px 0 rgba(147,197,253,.85),inset 0 14px 36px rgba(37,99,235,.24);display:flex;flex-direction:column;justify-content:space-between;padding:30px 36px;font-family:\${SANS};overflow:hidden}
      .top-rim{position:absolute;top:0;left:48px;right:48px;height:2px;background:linear-gradient(90deg,rgba(59,130,246,0),#60A5FA 28%,#DBEAFE 50%,#60A5FA 72%,rgba(59,130,246,0))}
      .row{display:flex;align-items:center;justify-content:space-between;gap:20px}.g{display:flex;align-items:center;gap:14px}
      .dot{width:12px;height:12px;border-radius:99px;background:#60A5FA;box-shadow:0 0 12px #3B82F6}
      .file{color:#FFF;font-size:28px;font-weight:700;letter-spacing:-.02em;font-family:\${MONO}}
      .meta{color:#93C5FD;font-size:18px;font-weight:600;font-family:\${MONO};padding:6px 14px;border-radius:99px;background:rgba(29,78,216,.28);border:1px solid rgba(96,165,250,.45)}
      .fps{color:#CBD5E1;font-size:17px;font-weight:600;font-family:\${MONO}}
      .cta{color:#FFF;font-size:20px;font-weight:700;padding:12px 24px;border-radius:14px;background:linear-gradient(180deg,#2563EB,#1D4ED8);border:1px solid #93C5FD;box-shadow:inset 0 1px 0 rgba(255,255,255,.4)}
      .divider{height:1px;background:rgba(59,130,246,.22)}.lbl{color:#64748B;font-size:14px;font-weight:700;letter-spacing:.14em;font-family:\${MONO}}
      .pill{color:#94A3B8;font-size:19px;font-weight:600;padding:10px 20px;border-radius:12px;background:rgba(15,23,42,.85);border:1px solid rgba(51,65,85,.75)}
      .pill.active{color:#FFF;background:linear-gradient(180deg,rgba(37,99,235,.55),rgba(29,78,216,.35));border:1.5px solid #93C5FD;box-shadow:inset 0 1px 0 rgba(219,234,254,.7)}\`,
  });

  // Act 3: Glowing Artboard + Cursor3D + CodeStream + LiquidGlass3D
  const artboardRig = new Group3D({ id: 'act3-artboard-rig', rotY: -7, rotX: 3, opacity: 0 });
  const clickTime = beat.at(9.6);
  const artboardChrome = new HtmlSurface({
    id: 'act3-artboard-chrome', width: 1120, height: 600, dpr: 2, castShadow: false,
    html: (t) => {
      const on = t >= clickTime;
      return \`<div class="board \${on ? 'ignited' : ''}"><div class="rim-top"></div>
        <div class="head"><div class="hg"><span class="dots"><i></i><i></i><i></i></span><span class="title">scene.ts</span><span class="dim">1920 × 1080 · 120 Hz</span></div>
        <div class="hg"><span class="chip \${on ? '' : 'on'}">Clean HDR</span><span class="chip \${on ? 'on cobalt' : ''}">Spatial Glass</span><span class="chip">Dither</span></div></div>
        <div class="body"><div class="pane"><div class="pane-lbl">TYPESCRIPT SCENE GRAPH</div></div>
        <div class="pane pane-preview \${on ? 'lit' : ''}"><div class="pane-lbl">\${on ? 'LIVE WEBGPU · SPATIAL GLASS' : 'PREVIEW · STANDBY'}</div><div class="grid-lines"></div>
        <div class="preview-foot"><span>\${on ? 'bloom 0.44 · ior 1.54' : 'Click a Look to ignite'}</span><span class="badge">\${on ? '0.8 ms GPU' : 'READY'}</span></div></div></div>
      </div>\`;
    },
    css: \`*{box-sizing:border-box;margin:0;padding:0}
      .board{position:relative;width:1120px;height:600px;border-radius:22px;background:#050814;border:1.5px solid rgba(59,130,246,.48);box-shadow:inset 0 1px 0 rgba(147,197,253,.72);display:flex;flex-direction:column;overflow:hidden;font-family:\${SANS}}
      .board.ignited{border-color:rgba(96,165,250,.85);box-shadow:inset 0 1px 0 #DBEAFE,inset 0 0 42px rgba(29,78,216,.25)}
      .rim-top{position:absolute;top:0;left:80px;right:80px;height:2px;background:linear-gradient(90deg,transparent,#3B82F6 25%,#BFDBFE 50%,#3B82F6 75%,transparent)}
      .head{height:58px;padding:0 22px;border-bottom:1px solid rgba(59,130,246,.22);background:rgba(8,15,36,.9);display:flex;align-items:center;justify-content:space-between}
      .hg{display:flex;align-items:center;gap:12px}.dots{display:flex;gap:7px;margin-right:6px}.dots i{width:10px;height:10px;border-radius:99px;background:rgba(148,163,184,.35);display:block}
      .title{color:#FFF;font-family:\${MONO};font-size:16px;font-weight:700}.dim{color:#64748B;font-family:\${MONO};font-size:13px}
      .chip{color:#94A3B8;font-size:13px;font-weight:600;padding:6px 14px;border-radius:9px;background:rgba(15,23,42,.85);border:1px solid rgba(51,65,85,.75)}
      .chip.on{color:#FFF;border-color:rgba(148,163,184,.75)}.chip.cobalt{background:linear-gradient(180deg,#2563EB,#1D4ED8);border-color:#93C5FD;box-shadow:0 0 18px rgba(59,130,246,.55)}
      .body{flex:1;display:grid;grid-template-columns:560px 1fr;gap:18px;padding:18px}
      .pane{position:relative;border-radius:14px;background:#070D1F;border:1px solid rgba(59,130,246,.22);padding:14px 16px;overflow:hidden}
      .pane-lbl{color:#60A5FA;font-family:\${MONO};font-size:11px;font-weight:700;letter-spacing:.12em}
      .pane-preview{display:flex;flex-direction:column;justify-content:space-between;background:radial-gradient(circle at 50% 48%,rgba(29,78,216,.14),#040814 70%)}
      .pane-preview.lit{border-color:rgba(96,165,250,.65);background:radial-gradient(circle at 50% 48%,rgba(59,130,246,.34),rgba(13,37,105,.32) 45%,#040814 78%)}
      .grid-lines{position:absolute;inset:40px 16px 46px;background-image:linear-gradient(rgba(59,130,246,.08) 1px,transparent 1px),linear-gradient(90deg,rgba(59,130,246,.08) 1px,transparent 1px);background-size:32px 32px;border-radius:10px}
      .preview-foot{position:relative;z-index:2;display:flex;align-items:center;justify-content:space-between;color:#94A3B8;font-family:\${MONO};font-size:12px}
      .badge{color:#93C5FD;padding:3px 9px;border-radius:99px;background:rgba(29,78,216,.32);border:1px solid rgba(96,165,250,.4)}\`,
  });

  const codeStream = new CodeStream({
    id: 'act3-code-stream',
    code: [
      'export default function launch(stage: Stage) {',
      '  const beat = stage.beats(124);',
      '  stage.look = spatialGlassLook({',
      '    bloomIntensity: 0.44,',
      '    edgeChromatic: 0.05,',
      '  });', '',
      '  const slab = new LiquidGlass3D({',
      '    material: "obsidianGlass",',
      '    title: "Spatial Glass",',
      '    ior: 1.54, depth: 72,',
      '  });', '',
      '  stage.add(slab);',
      '}',
    ].join('\\n'),
    language: 'ts', theme: 'dark', width: 534, height: 438, x: -260, y: -46, z: 8,
    fontSize: 15, lineHeight: 1.62, padding: 18, lineNumbers: true, progress: 0.28, radius: 10, castShadow: false,
  });

  const previewSlab = new LiquidGlass3D({
    id: 'act3-preview-slab', material: 'obsidianGlass', kicker: 'BEBOU MOTION V2', title: '120 Hz', subtitle: 'Raymarched Liquid Glass',
    accent: '#60A5FA', tint: '#1D4ED8', width: 344, height: 280, depth: 64, bevel: 18, ior: 1.54, dispersion: 0.42, frost: 0.22,
    x: 284, y: -26, z: 48, rotY: -22, rotX: 10, opacity: 0, castShadow: false,
  });

  const artboardCursor = new Cursor3D({ id: 'act3-cursor', color: '#0B1224', outlineColor: '#FFFFFF', rippleColor: '#60A5FA', x: -40, y: -120, z: 64, opacity: 0 });
  artboardRig.add(artboardChrome, codeStream, previewSlab);

  // Act 4: Oversized Electric-Cobalt Prompt Pill
  const promptText = 'Orbit camera. Export 4K60.';
  const promptStart = beat.at(14.1), promptTypeDur = 0.72, promptPulseStart = beat.at(19.15);
  const promptPill = new Node3D({ id: 'act4-prompt-pill', y: 20, z: 24, width: 1120, height: 260, dpr: 3, opacity: 0, castShadow: false });
  promptPill.getDirtyHash = (t) => {
    const chars = Math.max(0, Math.min(promptText.length, Math.floor(((t - promptStart) / promptTypeDur) * promptText.length)));
    const caret = t < promptStart + promptTypeDur ? 1 : Math.floor((t - promptStart) * 2.2) % 2;
    return \`prompt-\${chars}-\${caret}-\${t >= promptPulseStart ? 1 : 0}\`;
  };
  promptPill.renderSurface = (ctx, w, h, t) => {
    ctx.clearRect(0, 0, w, h);
    const rw = 940, rh = 132, px = (w - rw) * 0.5, py = (h - rh) * 0.5, radius = rh * 0.5;
    const pulsed = t >= promptPulseStart;
    ctx.save(); ctx.translate(w * 0.5, h * 0.5); ctx.scale(1, 0.24);
    const glow = ctx.createRadialGradient(0, 0, 60, 0, 0, 540);
    glow.addColorStop(0, pulsed ? 'rgba(59,130,246,0.55)' : 'rgba(29,78,216,0.42)');
    glow.addColorStop(0.55, 'rgba(29,78,216,0.14)'); glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow; ctx.fillRect(-560, -560, 1120, 1120); ctx.restore();
    drawRoundedRect(ctx, px, py, rw, rh, radius);
    const fill = ctx.createLinearGradient(0, py, 0, py + rh);
    fill.addColorStop(0, pulsed ? '#2563EB' : '#1E40AF'); fill.addColorStop(0.55, '#0F2A75'); fill.addColorStop(1, '#061437');
    ctx.fillStyle = fill; ctx.fill();
    const border = ctx.createLinearGradient(0, py, 0, py + rh);
    border.addColorStop(0, pulsed ? '#DBEAFE' : '#93C5FD'); border.addColorStop(0.35, '#60A5FA'); border.addColorStop(1, 'rgba(37,99,235,0.55)');
    ctx.strokeStyle = border; ctx.lineWidth = pulsed ? 3.0 : 2.2; ctx.stroke();
    const gx = px + 56, gy = h * 0.5;
    ctx.fillStyle = 'rgba(147,197,253,0.22)'; ctx.beginPath(); ctx.arc(gx, gy, 24, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#93C5FD'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = '#FFFFFF'; ctx.beginPath();
    ctx.moveTo(gx, gy - 11); ctx.quadraticCurveTo(gx, gy, gx + 11, gy); ctx.quadraticCurveTo(gx, gy, gx, gy + 11);
    ctx.quadraticCurveTo(gx, gy, gx - 11, gy); ctx.quadraticCurveTo(gx, gy, gx, gy - 11); ctx.closePath(); ctx.fill();
    const chars = Math.max(0, Math.min(promptText.length, Math.floor(((t - promptStart) / promptTypeDur) * promptText.length)));
    const shown = promptText.slice(0, chars);
    ctx.font = \`700 42px \${SANS}\`; ctx.fillStyle = '#FFFFFF'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    const textX = px + 104; ctx.fillText(shown, textX, gy + 1);
    if ((t < promptStart + promptTypeDur || Math.floor((t - promptStart) * 2.2) % 2 === 0) && !pulsed) {
      ctx.fillStyle = '#93C5FD'; ctx.fillRect(textX + ctx.measureText(shown).width + 5, gy - 22, 3.5, 44);
    }
    const kw = 94, kh = 54, kx = px + rw - kw - 34, ky = gy - kh * 0.5;
    drawRoundedRect(ctx, kx, ky, kw, kh, 16);
    ctx.fillStyle = pulsed ? '#2563EB' : 'rgba(5,13,34,0.72)'; ctx.fill();
    ctx.strokeStyle = pulsed ? '#DBEAFE' : 'rgba(147,197,253,0.65)'; ctx.lineWidth = pulsed ? 2.6 : 1.8; ctx.stroke();
    ctx.fillStyle = '#FFFFFF'; ctx.font = \`700 24px \${MONO}\`; ctx.textAlign = 'center';
    ctx.fillText('⌘↵', kx + kw * 0.5, ky + kh * 0.5 + 1);
  };
  const promptCursor = new Cursor3D({ id: 'act4-cursor', color: '#0B1224', outlineColor: '#FFFFFF', rippleColor: '#60A5FA', x: 60, y: -112, z: 56, opacity: 0 });

  // Act 5: 3-Column Dark Studio Proof + Live LiquidGlass3D Slab
  const studioRig = new Group3D({ id: 'act5-studio-rig', y: 18, rotY: 5, rotX: 2, opacity: 0 });
  const studioFlip = beat.at(24.0);
  const studioWorkbench = new HtmlSurface({
    id: 'act5-studio-workbench', width: 1128, height: 635, dpr: 2, castShadow: false,
    html: (t) => {
      const glassOn = t >= studioFlip;
      return \`<div class="ws">
        <div class="top"><div class="g"><span class="logo">M</span><strong>Motion</strong><span class="lnk">Docs</span><span class="lnk">bebou.app</span></div>
        <div class="g"><span class="pill-sm">Code</span><span class="pill-sm">FPS HUD</span><span class="pill-cta">Export 1080P</span><span class="pill-sm on">Inspector</span></div></div>
        <div class="cols">
          <div class="col-l"><div class="phead"><strong>scene.ts</strong><span class="ok">Live · 1.1 ms</span></div>
            <pre class="code"><span class="kw">export default function</span>(stage: Stage) {\\n  stage.look = <span class="fn">spatialGlassLook</span>({\\n    bloomIntensity: <span class="num">0.44</span>,\\n    edgeChromatic: <span class="num">0.05</span>,\\n  });\\n\\n  <span class="kw">const</span> slab = <span class="kw">new</span> <span class="ty">LiquidGlass3D</span>({\\n    material: <span class="str">"obsidianGlass"</span>,\\n    title: <span class="str">"0 KB &lt;video&gt;"</span>,\\n    ior: <span class="num">1.54</span>, depth: <span class="num">72</span>,\\n  });\\n  stage.<span class="fn">add</span>(slab);\\n}</pre>
            <div class="sec-t">TEMPLATES (11)</div>
            <div class="tpl-grid"><div class="tpl">Dither Waves</div><div class="tpl active">Macro Launch</div><div class="tpl">Don't Blink 3D</div><div class="tpl">Audio-Reactive Orb</div></div>
          </div>
          <div class="col-c"><div class="stage-box"><div class="stage-grid"></div></div>
            <div class="dock"><div class="scrub"><div class="scrub-fill" style="width:\${glassOn ? '68%' : '36%'}"></div></div>
            <div class="dock-row"><span>Pause · 0.0s · \${glassOn ? 'Override · Spatial Glass' : 'Override · Cobalt HDR'}</span><span class="gpu-ok">WebGPU · 120 fps</span></div></div>
          </div>
          <div class="col-r"><div class="phead"><strong>Inspector</strong></div><div class="sec-t">LOOK OVERRIDE</div>
            <div class="chips"><span class="ch">Scene Default</span><span class="ch \${glassOn ? 'ch-on' : ''}">Spatial Glass</span><span class="ch \${!glassOn ? 'ch-on' : ''}">Cobalt HDR</span><span class="ch">Dither</span><span class="ch">Edge-ASCII</span><span class="ch">Pixel CRT</span></div>
            <div class="sec-t" style="margin-top:14px">LIVE HANDLES (3)</div>
            <div class="hrow"><code>slab</code><span class="hbtn">rotY +25°</span><span class="hbtn">Pop +Z</span></div>
            <div class="hrow"><code>rig</code><span class="hbtn">rotY +25°</span><span class="hbtn">Pop +Z</span></div>
            <div class="sec-t" style="margin-top:14px">EXPORT MP4 · 1920×1080</div><div class="exp-btn">Export 1080P · 60 fps MP4</div>
          </div>
        </div>
      </div>\`;
    },
    css: \`*{box-sizing:border-box;margin:0;padding:0}
      .ws{width:1128px;height:635px;border-radius:16px;background:#060913;border:1.5px solid rgba(59,130,246,.55);box-shadow:inset 0 1px 0 rgba(147,197,253,.6);display:flex;flex-direction:column;overflow:hidden;color:#E2E8F0;font-family:\${SANS}}
      .top{height:44px;padding:0 16px;background:#0A0F1F;border-bottom:1px solid rgba(59,130,246,.22);display:flex;align-items:center;justify-content:space-between}
      .g{display:flex;align-items:center;gap:10px;font-size:13px}.logo{width:22px;height:22px;border-radius:6px;background:linear-gradient(135deg,#2563EB,#60A5FA);color:#FFF;font-weight:800;font-size:12px;display:flex;align-items:center;justify-content:center}
      .lnk{color:#64748B;font-size:12px}.pill-sm{padding:4px 10px;border-radius:7px;background:#0F172A;border:1px solid #1E293B;color:#94A3B8;font-size:11px;font-weight:600}
      .pill-sm.on{color:#FFF;border-color:#3B82F6}.pill-cta{padding:4px 11px;border-radius:7px;background:#1D4ED8;border:1px solid #60A5FA;color:#FFF;font-size:11px;font-weight:700}
      .cols{flex:1;display:grid;grid-template-columns:318px 1fr 244px}.col-l,.col-r{background:#080D1B;padding:12px;display:flex;flex-direction:column;gap:8px}
      .col-l{border-right:1px solid rgba(59,130,246,.18)}.col-r{border-left:1px solid rgba(59,130,246,.18)}
      .phead{display:flex;align-items:center;justify-content:space-between;font-size:12px;color:#FFF}.ok{color:#60A5FA;font-family:\${MONO};font-size:11px}
      .code{flex:1;background:#040711;border:1px solid rgba(59,130,246,.16);border-radius:10px;padding:12px;font-family:\${MONO};font-size:11px;line-height:1.55;color:#CBD5E1;white-space:pre}
      .kw{color:#60A5FA}.fn{color:#93C5FD}.ty{color:#38BDF8}.str{color:#A5F3FC}.num{color:#FDE047}
      .sec-t{font-size:10px;font-weight:700;letter-spacing:.1em;color:#64748B;font-family:\${MONO}}.tpl-grid{display:grid;grid-template-columns:1fr 1fr;gap:6px}
      .tpl{padding:7px 8px;border-radius:8px;background:#0D1426;border:1px solid #1E293B;font-size:11px;color:#94A3B8;font-weight:600}
      .tpl.active{background:rgba(29,78,216,.32);border-color:#60A5FA;color:#FFF}
      .col-c{padding:14px;display:flex;flex-direction:column;gap:10px;background:#040710}
      .stage-box{flex:1;position:relative;border-radius:12px;overflow:hidden;background:radial-gradient(circle at 50% 48%,rgba(29,78,216,.28),#03060E 72%);border:1px solid rgba(59,130,246,.32)}
      .stage-grid{position:absolute;inset:0;background-image:linear-gradient(rgba(59,130,246,.08) 1px,transparent 1px),linear-gradient(90deg,rgba(59,130,246,.08) 1px,transparent 1px);background-size:28px 28px}
      .dock{display:flex;flex-direction:column;gap:6px}.scrub{height:5px;border-radius:99px;background:#0F172A;overflow:hidden}.scrub-fill{height:100%;background:linear-gradient(90deg,#1D4ED8,#60A5FA)}
      .dock-row{display:flex;justify-content:space-between;font-family:\${MONO};font-size:11px;color:#94A3B8}.gpu-ok{color:#4ADE80;font-weight:700}
      .chips{display:flex;flex-wrap:wrap;gap:5px}.ch{padding:5px 8px;border-radius:7px;background:#0F172A;border:1px solid #1E293B;font-size:10.5px;color:#94A3B8;font-weight:600}
      .ch-on{background:rgba(37,99,235,.42);border-color:#93C5FD;color:#FFF}.hrow{display:flex;align-items:center;gap:6px;font-size:11px}
      .hrow code{color:#93C5FD;font-family:\${MONO};width:38px}.hbtn{padding:4px 7px;border-radius:6px;background:#0F172A;border:1px solid #1E293B;color:#CBD5E1;font-size:10px;font-family:\${MONO}}
      .exp-btn{margin-top:auto;padding:10px;border-radius:10px;text-align:center;background:linear-gradient(180deg,#2563EB,#1D4ED8);border:1px solid #93C5FD;color:#FFF;font-size:12px;font-weight:700}\`,
  });

  const studioLiveSlab = new LiquidGlass3D({
    id: 'act5-live-slab', material: 'obsidianGlass', kicker: 'BEBOU MOTION V2', title: '0 KB <video>', subtitle: 'Live 120 Hz WebGPU',
    accent: '#60A5FA', tint: '#1D4ED8', width: 390, height: 240, depth: 62, bevel: 18, ior: 1.54, dispersion: 0.44, frost: 0.22,
    x: 36, y: 4, z: 36, rotY: -18, rotX: 8, castShadow: false,
  });
  studioRig.add(studioWorkbench, studioLiveSlab);

  const studioCaption = new Node3D({ id: 'act5-caption', y: -328, z: 32, width: 440, height: 44, dpr: 2, opacity: 0, castShadow: false });
  studioCaption.getDirtyHash = () => 'act5-caption-v1';
  studioCaption.renderSurface = (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    drawRoundedRect(ctx, 2, 2, w - 4, h - 4, 22);
    ctx.fillStyle = 'rgba(6,13,30,0.92)'; ctx.fill(); ctx.strokeStyle = 'rgba(96,165,250,0.55)'; ctx.lineWidth = 1.6; ctx.stroke();
    ctx.fillStyle = '#60A5FA'; ctx.beginPath(); ctx.arc(28, h * 0.5, 5.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#E2E8F0'; ctx.font = \`600 18px \${MONO}\`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('motion.bebou.app · Live 120 Hz', w * 0.5 + 10, h * 0.5 + 0.5);
  };

  // Act 6: 3D Black-Void Plane Flyover
  const corridorRig = new Group3D({ id: 'act6-corridor-rig', y: -40, z: -160, opacity: 0 });
  const planeCss = \`*{box-sizing:border-box;margin:0;padding:0}.pl{width:520px;height:310px;border-radius:20px;background:linear-gradient(180deg,rgba(10,22,54,.92),rgba(4,8,20,.95));border:1.8px solid rgba(59,130,246,.78);box-shadow:inset 0 1.5px 0 rgba(147,197,253,.85),inset 0 16px 36px rgba(29,78,216,.22);padding:24px 28px;display:flex;flex-direction:column;justify-content:space-between;font-family:\${MONO}}.pl-top{color:#60A5FA;font-size:13px;font-weight:700;letter-spacing:.14em}.pl-code{color:#CBD5E1;font-size:19px;line-height:1.55;white-space:pre;opacity:.86}.pl-bars{display:flex;gap:10px}.pl-bars span{height:6px;border-radius:99px;background:rgba(59,130,246,.35);flex:1}.pl-bars span:first-child{background:#3B82F6;flex:1.6}\`;
  for (const sp of [
    { id: 'p0', x: -390, y: -155, z: 140, title: '01 · STAGE GRAPH', code: 'stage.beats(124)\\ncamera.flyTo({ z: 720 })' },
    { id: 'p1', x: 370, y: -185, z: -20, title: '02 · WGSL LOOKS', code: 'spatialGlassLook({\\n  bloomIntensity: 0.44\\n})' },
    { id: 'p2', x: -320, y: -200, z: -210, title: '03 · RAYMARCH SDF', code: 'new LiquidGlass3D({\\n  ior: 1.54, depth: 84\\n})' },
    { id: 'p3', x: 330, y: -165, z: -380, title: '04 · 120 HZ EMBED', code: 'mountBebouStage(el, scene)\\n// 0 KB &lt;video&gt; tags' },
    { id: 'p4', x: -20, y: -230, z: -560, title: '05 · WEBCODECS MP4', code: 'exportStageToMp4(stage, {\\n  fps: 60, quality: "4k"\\n})' },
  ]) {
    corridorRig.add(new HtmlSurface({
      id: \`act6-plane-\${sp.id}\`, width: 520, height: 310, dpr: 2, x: sp.x, y: sp.y, z: sp.z,
      rotX: 48, rotY: -18, rotZ: 6, opacity: 0.72, castShadow: false,
      html: \`<div class="pl"><div class="pl-top">\${sp.title}</div><pre class="pl-code">\${sp.code}</pre><div class="pl-bars"><span></span><span></span><span></span></div></div>\`,
      css: planeCss,
    }));
  }

  const makeHeadline = (id: string, kicker: string, headline: string) => {
    const node = new Node3D({ id, y: 44, z: 180, width: 1180, height: 240, dpr: 2, opacity: 0, castShadow: false });
    node.getDirtyHash = () => \`\${id}-v2\`;
    node.renderSurface = (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      const cx = w * 0.5;
      ctx.fillStyle = '#93C5FD'; ctx.font = \`700 17px \${MONO}\`; ctx.textBaseline = 'middle';
      drawTrackedText(ctx, kicker, cx, 64, 4.5);
      ctx.fillStyle = '#FFFFFF'; ctx.font = \`800 84px \${SANS}\`; ctx.textAlign = 'center';
      ctx.fillText(headline, cx, 146);
    };
    return node;
  };
  const flyHeadline1 = makeHeadline('act6-h1', 'TYPESCRIPT SCENE GRAPH', 'Code to 3D video.');
  const flyHeadline2 = makeHeadline('act6-h2', 'LIVE WEBGPU EMBED', '120 Hz · 0 KB <video>');

  // Act 7: Multi-Frame Canvas + Magenta/Emerald Selection Handles
  const canvasRig = new Group3D({ id: 'act7-canvas-rig', opacity: 0 });
  for (const fr of [
    { id: 'f1', x: -590, y: 222, label: '01 · MACRO CHROME', sub: '3840 × 896 · 4x DPR' },
    { id: 'f2', x: 590, y: 222, label: '02 · LIVE CODESTREAM', sub: 'Spatial Glass · 124 BPM' },
    { id: 'f3', x: -590, y: -222, label: '03 · STUDIO 120 HZ', sub: 'WebGPU · 1.1 ms swap' },
    { id: 'f4', x: 590, y: -222, label: '04 · 3D VOID FLYOVER', sub: 'WebCodecs · 4K60 MP4' },
  ]) {
    const node = new Node3D({ id: \`act7-\${fr.id}\`, x: fr.x, y: fr.y, z: -30, width: 420, height: 236, dpr: 2, opacity: 0.42, castShadow: false });
    node.getDirtyHash = () => \`act7-\${fr.id}-v1\`;
    node.renderSurface = (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      drawRoundedRect(ctx, 2, 2, w - 4, h - 4, 16);
      ctx.fillStyle = '#040814'; ctx.fill(); ctx.strokeStyle = 'rgba(59,130,246,0.48)'; ctx.lineWidth = 1.6; ctx.stroke();
      ctx.fillStyle = '#60A5FA'; ctx.font = \`700 13px \${MONO}\`; ctx.textAlign = 'left'; ctx.fillText(fr.label, 22, 34);
      ctx.fillStyle = 'rgba(148,163,184,0.72)'; ctx.font = \`500 12px \${MONO}\`; ctx.fillText(fr.sub, 22, 56);
      drawRoundedRect(ctx, 22, 82, w - 44, 72, 10);
      ctx.fillStyle = 'rgba(29,78,216,0.14)'; ctx.fill(); ctx.strokeStyle = 'rgba(59,130,246,0.25)'; ctx.lineWidth = 1; ctx.stroke();
      drawRoundedRect(ctx, 22, 170, 148, 12, 6); ctx.fillStyle = 'rgba(96,165,250,0.25)'; ctx.fill();
      drawRoundedRect(ctx, 22, 192, 220, 10, 5); ctx.fillStyle = 'rgba(148,163,184,0.18)'; ctx.fill();
    };
    canvasRig.add(node);
  }

  const selDriver = new Node3D({ id: 'act7-sel-driver', opacity: 0 });
  const heroArtboard = new Node3D({ id: 'act7-hero-artboard', z: 18, width: 820, height: 430, dpr: 2, castShadow: false });
  heroArtboard.getDirtyHash = () => null;
  heroArtboard.renderSurface = (ctx, w, h, t) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#60A5FA'; ctx.font = \`700 13px \${MONO}\`; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('Hero Frame · 1920 × 1080', 14, 22);
    const ay = 34, ah = h - 42;
    drawRoundedRect(ctx, 4, ay, w - 8, ah, 20);
    const bg = ctx.createLinearGradient(0, ay, 0, ay + ah); bg.addColorStop(0, '#071129'); bg.addColorStop(1, '#040814');
    ctx.fillStyle = bg; ctx.fill(); ctx.strokeStyle = 'rgba(59,130,246,0.72)'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = 'rgba(96,165,250,0.14)';
    for (let gx = 32; gx < w - 24; gx += 32) for (let gy = ay + 28; gy < ay + ah - 20; gy += 32) ctx.fillRect(gx, gy, 2, 2);
    const cx = w * 0.5, l1 = ay + ah * 0.37, l2 = ay + ah * 0.65;
    ctx.fillStyle = '#FFFFFF'; ctx.font = \`800 68px \${SANS}\`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('Design in code.', cx, l1); ctx.fillText('Ship 3D video.', cx, l2);
    const w1 = ctx.measureText('Design in code.').width + 36, w2 = ctx.measureText('Ship 3D video.').width + 36;
    drawSelectionBox(ctx, cx - w1 * 0.5, l1 - 42, w1, 82, '#EC4899', '548 × 82 · Heading', false, selDriver.x.at(t));
    drawSelectionBox(ctx, cx - w2 * 0.5, l2 - 42, w2, 82, '#22C55E', '512 × 82 · 120 Hz', true, selDriver.y.at(t));
  };
  const canvasCursor = new Cursor3D({ id: 'act7-cursor', color: '#0B1224', outlineColor: '#FFFFFF', rippleColor: '#22C55E', x: -180, y: 44, z: 64, opacity: 0 });
  canvasRig.add(heroArtboard);

  // Act 8: "Made in Bebou Motion" Silky Ribbon Outro
  const outroLockup = new Node3D({ id: 'act8-outro-lockup', z: 28, width: 1120, height: 440, dpr: 2, opacity: 0, scale: 0.94, castShadow: false });
  outroLockup.getDirtyHash = () => 'act8-outro-lockup-v2';
  outroLockup.renderSurface = (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const cx = w * 0.5;
    ctx.save(); ctx.translate(cx, h * 0.5); ctx.scale(1, 0.44);
    const feather = ctx.createRadialGradient(0, 0, 60, 0, 0, 480);
    feather.addColorStop(0, 'rgba(2,6,20,0.72)'); feather.addColorStop(0.6, 'rgba(2,6,20,0.34)'); feather.addColorStop(1, 'rgba(2,6,20,0)');
    ctx.fillStyle = feather; ctx.fillRect(-500, -500, 1000, 1000); ctx.restore();
    ctx.fillStyle = '#93C5FD'; ctx.font = \`700 18px \${MONO}\`; ctx.textBaseline = 'middle';
    drawTrackedText(ctx, 'MADE IN BEBOU MOTION', cx, 124, 5.5);
    ctx.fillStyle = '#FFFFFF'; ctx.font = \`800 88px \${SANS}\`; ctx.textAlign = 'center';
    ctx.fillText('motion.bebou.app', cx, 224);
    ctx.fillStyle = '#CBD5E1'; ctx.font = \`500 28px \${SANS}\`;
    ctx.fillText('Open source · MIT', cx, 314);
  };

  stage.add(silkRibbon, emblem, macroToolbar, artboardRig, artboardCursor, promptPill, promptCursor, studioRig, studioCaption, corridorRig, flyHeadline1, flyHeadline2, selDriver, canvasRig, canvasCursor, outroLockup);
  stage.camera.position.setInitial([0, 0, 960]);
  stage.camera.target.setInitial([0, 0, 0]);

  stage.act(({ all }) => [
    beat.on(0, all(
      silkRibbon.phase.fromTo(0.2, 2.2, { duration: beat.dur(4.0), ease: 'linear' }),
      emblem.opacity.fromTo(0.12, 1, { duration: 0.35, ease: 'easeOutCubic' }),
      emblem.scale.fromTo(0.9, 1.0, { duration: 0.42, ease: spring.snappy }),
      stage.camera.flyTo({ x: 0, y: 0, z: 880, lookAt: [0, 0, 0] }, { duration: beat.dur(4.0), ease: 'easeInOutSine' }),
    )),
    beat.on(4.0, all(
      emblem.opacity.to(0, { duration: 0 }), silkRibbon.opacity.to(0, { duration: 0 }), macroToolbar.opacity.to(1, { duration: 0 }),
      macroToolbar.rotY.fromTo(-14, -5, { duration: beat.dur(4.0), ease: 'easeInOutSine' }),
      macroToolbar.rotX.fromTo(11, 7, { duration: beat.dur(4.0), ease: 'easeInOutSine' }),
      stage.camera.flyTo({ x: -135, y: 12, z: 485, lookAt: [-100, 0, 0] }, { duration: 0 }),
    )),
    beat.on(4.02, stage.camera.flyTo({ x: 135, y: -6, z: 465, lookAt: [95, 0, 0] }, { duration: beat.dur(3.98), ease: 'easeInOutSine' })),
    beat.on(8.0, all(
      macroToolbar.opacity.to(0, { duration: 0 }), artboardRig.opacity.to(1, { duration: 0 }),
      artboardRig.rotY.fromTo(-7, 4, { duration: beat.dur(6.0), ease: 'easeInOutSine' }),
      artboardRig.rotX.fromTo(3, 0, { duration: beat.dur(6.0), ease: 'easeInOutSine' }),
      artboardCursor.opacity.to(1, { duration: 0.15 }),
      codeStream.progress.fromTo(0.28, 0.54, { duration: beat.dur(1.5), ease: 'linear' }),
      stage.camera.flyTo({ x: -95, y: 18, z: 790, lookAt: [-20, 0, 0] }, { duration: 0 }),
    )),
    beat.on(8.05, stage.camera.flyTo({ x: 0, y: 0, z: 950, lookAt: [0, 0, 0] }, { duration: beat.dur(5.9), ease: 'easeInOutCubic' })),
    beat.on(8.4, artboardCursor.moveTo(artboardChrome, { offsetX: 348, offsetY: 271, zOffset: 24, duration: beat.dur(1.0) })),
    beat.on(9.5, artboardCursor.click(undefined, { pressDuration: 0.08, releaseDuration: 0.14, rippleDuration: 0.45 })),
    beat.on(9.6, all(
      codeStream.progress.fromTo(0.54, 1.0, { duration: beat.dur(2.8), ease: 'easeOutQuad' }),
      previewSlab.reveal({ duration: beat.dur(1.1), fromZ: -40, fromRotY: -34, fromRotX: 16 }),
      previewSlab.rotY.fromTo(-22, 18, { duration: beat.dur(4.3), ease: 'easeInOutSine' }),
      previewSlab.rotX.fromTo(10, -4, { duration: beat.dur(4.3), ease: 'easeInOutSine' }),
    )),
    beat.on(10.6, artboardCursor.moveTo([400, -210, 72], { duration: beat.dur(1.2) })),
    beat.on(14.0, all(
      artboardRig.opacity.to(0, { duration: 0 }), artboardCursor.opacity.to(0, { duration: 0 }),
      promptPill.opacity.to(1, { duration: 0 }), promptPill.scale.fromTo(0.94, 1.0, { duration: 0.34, ease: spring.snappy }),
      promptCursor.opacity.to(1, { duration: 0.2 }), promptCursor.position.to([70, -108, 56], { duration: 0 }),
      stage.camera.flyTo({ x: 0, y: 0, z: 900, lookAt: [0, 0, 0] }, { duration: 0 }),
    )),
    beat.on(14.05, stage.camera.flyTo({ x: 0, y: 0, z: 855, lookAt: [0, 0, 0] }, { duration: beat.dur(5.8), ease: 'easeInOutSine' })),
    beat.on(17.8, promptCursor.moveTo([390, 16, 60], { duration: beat.dur(1.2) })),
    beat.on(19.15, all(
      promptCursor.click(undefined, { pressDuration: 0.08, releaseDuration: 0.14, rippleDuration: 0.38 }),
      promptPill.scale.fromTo(1.0, 1.03, { duration: 0.14, ease: spring.snappy }),
    )),
    beat.on(19.45, promptPill.scale.to(0.99, { duration: 0.18, ease: 'easeOutQuad' })),
    beat.on(20.0, all(
      promptPill.opacity.to(0, { duration: 0 }), promptCursor.opacity.to(0, { duration: 0 }),
      studioRig.opacity.to(1, { duration: 0 }), studioCaption.opacity.to(1, { duration: 0.25 }),
      studioRig.rotY.fromTo(5, -5, { duration: beat.dur(8.0), ease: 'easeInOutSine' }),
      studioRig.rotX.fromTo(2, -1, { duration: beat.dur(8.0), ease: 'easeInOutSine' }),
      studioLiveSlab.rotY.fromTo(-22, 24, { duration: beat.dur(8.0), ease: 'easeInOutSine' }),
      studioLiveSlab.rotX.fromTo(10, -8, { duration: beat.dur(8.0), ease: 'easeInOutSine' }),
      stage.camera.flyTo({ x: 0, y: 0, z: 945, lookAt: [0, 0, 0] }, { duration: 0 }),
    )),
    beat.on(20.05, stage.camera.flyTo({ x: 0, y: 0, z: 910, lookAt: [0, 0, 0] }, { duration: beat.dur(7.9), ease: 'linear' })),
    beat.on(28.0, all(
      studioRig.opacity.to(0, { duration: 0 }), studioCaption.opacity.to(0, { duration: 0 }),
      corridorRig.opacity.to(1, { duration: 0 }),
      corridorRig.z.fromTo(-220, 420, { duration: beat.dur(9.0), ease: 'linear' }),
      corridorRig.x.fromTo(40, -60, { duration: beat.dur(9.0), ease: 'linear' }),
      flyHeadline1.opacity.to(1, { duration: 0.16 }),
      flyHeadline1.scale.fromTo(0.93, 1.0, { duration: 0.32, ease: spring.snappy }),
      stage.camera.flyTo({ x: 0, y: 24, z: 900, lookAt: [0, 12, 0], roll: -2.2 }, { duration: 0 }),
    )),
    beat.on(28.05, stage.camera.flyTo({ x: 0, y: 8, z: 810, lookAt: [0, 12, 0], roll: 2.0 }, { duration: beat.dur(8.9), ease: 'linear' })),
    beat.on(32.5, all(
      flyHeadline1.opacity.to(0, { duration: 0 }), flyHeadline2.opacity.to(1, { duration: 0.12 }),
      flyHeadline2.scale.fromTo(0.93, 1.0, { duration: 0.3, ease: spring.snappy }),
    )),
    beat.on(37.0, all(
      corridorRig.opacity.to(0, { duration: 0 }), flyHeadline2.opacity.to(0, { duration: 0 }),
      canvasRig.opacity.to(1, { duration: 0 }), canvasCursor.opacity.to(1, { duration: 0.16 }),
      stage.camera.flyTo({ x: 0, y: 0, z: 780, lookAt: [0, 0, 0], roll: 0 }, { duration: 0 }),
    )),
    beat.on(37.04, stage.camera.flyTo({ x: 0, y: 0, z: 1240, lookAt: [0, 0, 0], roll: 0 }, { duration: beat.dur(4.8), ease: 'easeOutCubic' })),
    beat.on(37.6, all(selDriver.x.fromTo(0, 1, { duration: 0.18, ease: 'easeOutCubic' }), canvasCursor.moveTo([210, 42, 64], { duration: beat.dur(0.9) }))),
    beat.on(38.7, canvasCursor.moveTo([220, -68, 64], { duration: beat.dur(0.8) })),
    beat.on(38.9, all(selDriver.y.fromTo(0, 1, { duration: 0.18, ease: 'easeOutCubic' }), canvasCursor.click(undefined, { pressDuration: 0.08, releaseDuration: 0.14, rippleDuration: 0.4 }))),
    beat.on(42.0, all(
      canvasRig.opacity.to(0, { duration: 0 }), canvasCursor.opacity.to(0, { duration: 0 }),
      silkRibbon.opacity.to(1, { duration: 0 }),
      silkRibbon.phase.fromTo(2.4, 4.8, { duration: beat.dur(6.0), ease: 'linear' }),
      outroLockup.opacity.fromTo(0, 1, { duration: 0.36, ease: 'easeOutCubic' }),
      outroLockup.scale.fromTo(0.94, 1.0, { duration: 0.44, ease: spring.snappy }),
      stage.camera.flyTo({ x: 0, y: 0, z: 950, lookAt: [0, 0, 0], roll: 0 }, { duration: 0 }),
    )),
    beat.on(42.05, stage.camera.flyTo({ x: 0, y: 0, z: 890, lookAt: [0, 0, 0], roll: 0 }, { duration: beat.dur(5.95), ease: 'easeInOutSine' })),
    beat.on(48.0, outroLockup.opacity.to(1, { duration: 0.01 })),
  ]);

  return { silkRibbon, emblem, macroToolbar, artboardRig, previewSlab, promptPill, studioRig, corridorRig, canvasRig, outroLockup };
}`,
  },
  {
    id: 'dont-blink-blocks',
    title: "Don't Blink · 3D Liquid Glass & 60-Line Blocks",
    shortTitle: "Don't Blink 3D Glass",
    badge: 'LiquidGlass3D · flipTo() · beats(128)',
    summary:
      '128 BPM beat-synced launch film in 60 lines of TypeScript: raymarched 3D Liquid Glass refracting live typography behind it, kinetic beat cuts, LetterPortal dive, SpecScrollWall, EdgeGlowFrame, and a physical 360-degree 3D glass shape-morph into the final lockup — zero particle transitions.',
    tryHint:
      'Tweak `LiquidGlass3D` `depth`, `ior`, `frost`, or `flipTo()` dimensions, or drop an MP3/WAV soundtrack for <15ms live hot-swap.',
    duration: 12.2,
    background: '#09090B',
    supportsAudioDrop: true,
    code: `export default function showcaseDontBlink(stage: Stage) {
  const beat = stage.beats(128);
  stage.background.setInitial('#09090B');
  stage.look = spatialGlassLook({ bloomIntensity: 0.42, edgeChromatic: 0.08, rimSpecular: 0 });

  const heroTitle = new KineticWord({ text: 'BEBOU MOTION', kicker: 'TS + WEBGPU', gradient: ['#FFD23F', '#F97316', '#EC4899'], fontSize: 168, y: 155, z: -120, bloomBoost: 0.3 });
  const refractBg = new KineticWord({ text: '120 HZ', gradient: ['#FFD23F', '#F97316', '#EC4899', '#38BDF8'], fontSize: 310, y: 52, z: -160, opacity: 0, bloomBoost: 0.35 });
  const glow = new EdgeGlowFrame({ thickness: 56, opacity: 1 });
  const prism = new LiquidGlass3D({ material: 'liquidGlass', kicker: 'BEBOU MOTION V2', title: 'WebGPU', subtitle: '3D RAYMARCHED LIQUID GLASS', accent: '#F97316', width: 540, height: 540, depth: 96, bevel: 26, ior: 1.54, dispersion: 0.52, frost: 0.32, y: -235, z: 40, rotX: 26, rotY: -26 });
  const portal = new LetterPortal({ word: 'Motion', focusIndex: 4, theme: 'light', fontSize: 280 });
  const specs = new SpecScrollWall({
    lines: ['4x4 WebGPU 3D camera', 'Raymarched 3D Liquid Glass', 'Live Snell chromatic refraction', '1-bit Dither & Edge-ASCII', '0 KB <video> footprint', '4K60 WebCodecs MP4'],
    highlightIndex: 1, fontSize: 66, opacity: 0,
  });

  const flash = kineticSequence(stage, beat, [
    { text: "Don't blink.", beats: 0.75, theme: 'dark', scale: 0.96 },
    { text: '3',            beats: 0.5,  theme: 'light' },
    { text: '2',            beats: 0.5,  theme: 'dark' },
    { text: '1',            beats: 0.5,  theme: 'light' },
    { text: 'Zero React.',  beats: 0.9,  theme: 'dark' },
    { text: 'Zero FFmpeg.', beats: 0.9,  theme: 'light' },
    { text: 'Pure WebGPU.', beats: 0.95, theme: 'dark', accentIcon: 'bolt', accentColor: '#22C55E', gradient: ['#FFD23F', '#F97316', '#EC4899'], bloomBoost: 0.35 },
  ], { startBeat: 2.5, punchScale: 1.12 });
  const setup = kineticSequence(stage, beat, [{ text: 'All this in 60 lines:', beats: 1.0, theme: 'dark', fontSize: 108 }], { startBeat: 9.45, punchScale: 1.08 });

  stage.add(heroTitle, refractBg, glow, prism, portal, specs);
  stage.act(({ all }) => [
    beat.on(0, all(
      prism.y.fromTo(-235, -75, { duration: beat.dur(2.2), ease: 'easeOutCubic' }),
      prism.rotX.fromTo(28, 6, { duration: beat.dur(2.2), ease: 'easeOutCubic' }),
      prism.rotY.fromTo(-26, 16, { duration: beat.dur(2.4), ease: 'easeInOutCubic' }),
      heroTitle.y.fromTo(120, 235, { duration: beat.dur(2.2), ease: 'easeOutCubic' }),
    )),
    beat.on(2.5, all(prism.opacity.to(0, { duration: 0 }), heroTitle.opacity.to(0, { duration: 0 }), glow.opacity.to(0, { duration: 0 }))),
    flash,
    beat.on(7.5, portal.dive(stage, { duration: beat.dur(2.0), holdRatio: 0.16, nextBg: '#09090B' })),
    setup,
    beat.on(10.45, specs.scroll({ duration: beat.dur(3.0), ease: 'easeInOutCubic' })),
    beat.on(13.5, all(
      glow.ignite({ duration: beat.dur(0.75) }), refractBg.opacity.to(0.62, { duration: 0.2 }),
      prism.y.to(0, { duration: 0 }), prism.z.to(40, { duration: 0 }),
      prism.reveal({ duration: beat.dur(1.2), fromRotY: -28, fromRotX: 14, fromZ: -80 }),
      prism.rotY.fromTo(-26, 22, { duration: beat.dur(4.0), ease: 'easeInOutCubic' }),
      prism.rotX.fromTo(12, -8, { duration: beat.dur(4.0), ease: 'easeInOutCubic' }),
      stage.camera.flyTo({ x: 0, y: 0, z: 780, lookAt: prism }, { duration: beat.dur(3.8), ease: 'easeInOutCubic' }),
    )),
    beat.on(17.5, all(
      refractBg.opacity.to(0.18, { duration: beat.dur(1.6), ease: 'easeOutCubic' }),
      prism.flipTo({
        width: 1020, height: 440, depth: 56, rotY: 6, rotX: 3, turns: 1,
        kicker: '60 LINES OF TYPESCRIPT · OPEN SOURCE', title: 'motion.bebou.app',
        subtitle: 'Runs live at 120 Hz WebGPU. Exports MP4 in seconds.',
        pills: ['3D Liquid Glass', '0 KB <video>', 'MIT'], accent: '#FFD23F',
      }, { duration: beat.dur(3.0), ease: spring.gentle }),
      stage.camera.flyTo({ x: 0, y: 0, z: 980, lookAt: prism }, { duration: beat.dur(2.8), ease: spring.gentle }),
    )),
    beat.on(20.5, all(
      prism.rotY.to(354, { duration: beat.dur(5.5), ease: 'easeInOutCubic' }),
      prism.rotX.to(-3, { duration: beat.dur(5.5), ease: 'easeInOutCubic' }),
    )),
    beat.on(26.0, glow.intensity.to(1, { duration: 0.01 })),
  ]);

  return { heroTitle, refractBg, glow, prism, portal, specs };
}`,
  },
  {
    id: 'linear-command',
    title: 'Linear ⌘K Command Palette + Metric Roll',
    shortTitle: 'Linear ⌘K + Metric',
    badge: 'CommandPalette3D · MetricCounter',
    summary:
      'Spatial ⌘K command spotlight with live query typing and selection choreography, rolling MetricCounter from 18.4 MB to 0.0 MB, and a crisp beat-locked cut onto a raymarched LiquidGlass3D slab.',
    tryHint:
      'Edit `query`, `items`, or `MetricCounter` `from`/`to` values and watch the 3D camera sweep and LiquidGlass3D lockup update live at 120 Hz.',
    duration: 8.0,
    background: '#F5F5F7',
    code: `/**
 * 48-line Linear / Raycast Spatial Command Keynote Showcase (8s, 120 BPM)
 * Pairs \`CommandPalette3D\` (\`⌘K\` spotlight) + rolling \`MetricCounter\` + raymarched \`LiquidGlass3D\` slab.
 */
export default function showcaseLinearCommand(stage: Stage) {
  const beat = stage.beats(120);
  stage.background.setInitial('#F5F5F7');
  stage.look = spatialGlassLook({ bloomIntensity: 0.34, edgeChromatic: 0.12, rimSpecular: 0.72 });

  const palette = new CommandPalette3D({
    id: 'cmd-k',
    query: 'export webgpu 4k',
    theme: 'dark',
    items: [
      { label: 'Render 4K 60fps MP4 (WebCodecs)', shortcut: '⌘↵', category: 'Export' },
      { label: 'Mount 0 KB Live <BebouStage />', shortcut: '⌘E', category: 'Embed' },
      { label: 'Inspect Contact Sheet (<300 ms)', shortcut: '⌘I', category: 'Agent' },
      { label: 'Apply 1-bit Bayer Dither Look', shortcut: '⌘D', category: 'Shader' },
    ],
    z: 20,
  });

  const metric = new MetricCounter({
    id: 'bundle-metric',
    kicker: 'HERO EMBED FOOTPRINT',
    from: 18.4,
    to: 0.0,
    decimals: 1,
    suffix: ' MB',
    compareFrom: '18.4 MB MP4',
    label: 'Live 120 Hz WebGPU canvas replaces static hero videos',
    theme: 'dark',
    x: 0,
    y: 0,
    z: 60,
    opacity: 0,
  });

  const badge = new LiquidGlass3D({
    id: 'ship-badge',
    material: 'obsidianGlass',
    kicker: '48 LINES OF TYPESCRIPT',
    title: 'bebou-motion',
    subtitle: 'CommandPalette3D · MetricCounter · LiquidGlass3D',
    pills: ['120 Hz', 'Zero FFmpeg', 'MIT'],
    accent: '#FFD23F',
    width: 880,
    height: 390,
    depth: 64,
    bevel: 20,
    rotY: -16,
    rotX: 6,
    z: 40,
    opacity: 0,
  });

  stage.add(palette, metric, badge);
  stage.camera.position.setInitial([-180, 70, 960]);

  stage.act(({ all }) => [
    beat.on(0, all(
      stage.camera.flyTo({ x: -70, y: 24, z: 860, lookAt: palette }, { duration: beat.dur(3), ease: spring.gentle }),
      palette.typeQuery({ duration: beat.dur(3.5) }),
    )),
    beat.on(4, palette.select(1, { duration: 0.25 })),
    beat.on(5.5, palette.select(0, { duration: 0.25 })),
    beat.on(7, all(
      palette.opacity.to(0, { duration: 0.25 }),
      metric.opacity.to(1, { duration: 0.25 }),
      metric.count({ duration: beat.dur(3), ease: 'easeOutExpo' }),
      stage.camera.orbitAround(metric, { yaw: 14, pitch: 4, distance: 820, duration: beat.dur(3.5), ease: spring.gentle }),
    )),
    beat.on(11, all(
      metric.opacity.to(0, { duration: 0 }),
      badge.reveal({ duration: beat.dur(1.5), fromZ: -90, fromRotY: -24, fromRotX: 10 }),
      badge.rotY.to(12, { duration: beat.dur(4.5), ease: 'easeInOutCubic' }),
      stage.camera.flyTo({ x: 0, y: 0, z: 900, lookAt: badge }, { duration: beat.dur(3.5), ease: spring.gentle }),
    )),
    beat.on(16, badge.scale.to(1, { duration: 0.01 })),
  ]);

  return { palette, metric, badge };
}`,
  },
  {
    id: 'spatial-glass',
    title: 'Spatial Glass IDE + Raymarched 3D Slab',
    shortTitle: 'Spatial Glass + 3D Slab',
    badge: 'spatialGlassLook · LiquidGlass3D',
    summary:
      'Streams TypeScript inside a 3D macOS window, cuts cleanly on beat into a raymarched 3D LiquidGlass3D hardware slab with live Snell refraction, and flips 360° into the closing anchor card.',
    tryHint:
      'Edit `material` ("liquidGlass", "frostedCrystal", "obsidianGlass", "titaniumGlass"), `ior`, or `dispersion` for <15ms WebGPU hot-swap.',
    duration: 7.5,
    background: '#F5F5F7',
    code: `export default function (stage: Stage) {
  const beat = stage.beats(120);
  stage.background.set('#F5F5F7');
  stage.look = spatialGlassLook({
    ior: 1.14,
    rimSpecular: 0.72,
    bloomIntensity: 0.44,
    edgeChromatic: 0.16,
  });

  const win = new Window3D({
    id: 'editor-window',
    title: 'launch.ts — bebou-motion v2',
    theme: 'light',
    width: 760,
    height: 410,
    z: 0,
  });

  const code = new CodeStream({
    code: [
      'export default function (stage: Stage) {',
      '  stage.look = spatialGlassLook({ ior: 1.14 });',
      '  const slab = new LiquidGlass3D({ material: "obsidianGlass" });',
      '  stage.act(({ at }) => [',
      '    at(2.4, slab.flipTo({ width: 880, title: "0 KB <video>" })),',
      '  ]);',
      '}',
    ].join('\\n'),
    language: 'ts',
    theme: 'light',
    width: 724,
    height: 332,
    y: -20,
    z: 4,
    fontSize: 18,
  });
  win.add(code);

  const slab = new LiquidGlass3D({
    id: 'hero-slab',
    material: 'obsidianGlass',
    kicker: 'BEBOU MOTION V2 · WEBGPU',
    title: '120 Hz',
    subtitle: 'True raymarched 3D Liquid Glass',
    accent: '#FFD23F',
    width: 520,
    height: 440,
    depth: 84,
    bevel: 24,
    ior: 1.54,
    dispersion: 0.48,
    frost: 0.26,
    rotY: -18,
    rotX: 8,
    z: 40,
    opacity: 0,
  });

  stage.add(win, slab);

  stage.act(({ all }) => [
    beat.on(0, all(
      code.stream({ duration: beat.dur(3.6) }),
      stage.camera.orbitAround(win, { yaw: -12, pitch: 4, distance: 960, duration: beat.dur(4), ease: spring.gentle }),
    )),
    beat.on(4.5, all(
      win.opacity.to(0, { duration: 0 }),
      slab.reveal({ duration: beat.dur(1.6), fromZ: -100, fromRotY: -26, fromRotX: 12 }),
      slab.rotY.to(16, { duration: beat.dur(4), ease: 'easeInOutCubic' }),
      stage.camera.flyTo({ x: 0, y: 0, z: 860, lookAt: slab }, { duration: beat.dur(3), ease: spring.gentle }),
    )),
    beat.on(9, all(
      slab.flipTo({
        width: 880,
        height: 360,
        depth: 56,
        rotY: 6,
        rotX: 3,
        turns: 1,
        kicker: 'BEBOU MOTION V2 · OPEN SOURCE',
        title: '0 KB <video>',
        subtitle: 'Live 120 Hz WebGPU · 4K60 WebCodecs MP4',
        pills: ['LiquidGlass3D', 'Zero FFmpeg', 'MIT'],
        accent: '#FFD23F',
      }, { duration: beat.dur(3.2), ease: spring.gentle }),
      stage.camera.flyTo({ x: 0, y: 0, z: 940, lookAt: slab }, { duration: beat.dur(3), ease: spring.gentle }),
    )),
    beat.on(15, slab.rotY.to(356, { duration: 0.01 })),
  ]);

  return { win, slab, code };
}`,
  },
  {
    id: 'audio-orb',
    title: 'Audio-Reactive 3D Orb',
    shortTitle: 'Audio-Reactive 3D Orb',
    badge: 'AudioOrb3D · Drop Your Audio',
    summary:
      'Analytical 3D spherical-harmonic ribbons, orbiting pearls, and a live 1D spectrum driven by real FFT audio bands (or built-in 124 BPM groove) with Spatial Glass HDR bloom.',
    tryHint:
      'Drop any MP3 or WAV to drive the orb with your own track — 100% local in the browser — or move your pointer across the stage for 3D parallax tilt.',
    duration: 10.0,
    background: '#07080F',
    supportsAudioDrop: true,
    code: `export default function showcaseAudioOrb(stage: Stage) {
  stage.background.setInitial('#05060C');
  const look = spatialGlassLook({
    bloomIntensity: 0.65,
    bloomThreshold: 0.88,
    edgeChromatic: 0.22,
    anamorphicStreak: 0.35,
    rimSpecular: 0.72,
  });
  stage.look = look;

  const rig = new Group3D({ id: 'audio-orb-rig', x: 0, y: 0, z: 0 });

  const orb = new AudioOrb3D({
    id: 'hero-audio-orb',
    x: 0,
    y: 28,
    z: 0,
    radius: 175,
    ribbons: 32,
    pearls: 56,
    reactivity: 1.05,
    bloomBoost: 0.9,
    palette: ['#38BDF8', '#6366F1', '#A855F7', '#F472B6', '#FFD23F'],
  });

  // Minimal analytical 1D frequency bar display synchronized with orb.sampleBands(t)
  const spectrumBar = new Node3D({
    id: 'audio-spectrum-bar',
    x: 0,
    y: -236,
    z: 36,
    width: 560,
    height: 84,
    bloomBoost: 0.45,
    castShadow: false,
  });
  spectrumBar.getDirtyHash = () => null;
  spectrumBar.renderSurface = (ctx, width, height, t) => {
    ctx.clearRect(0, 0, width, height);
    const bands = orb.sampleBands(t);
    const bars = 32;
    const padX = 20;
    const gap = 6;
    const usableW = width - padX * 2;
    const barW = Math.max(4, (usableW - gap * (bars - 1)) / bars);
    const baselineY = height - 14;
    const maxBarH = height - 28;

    for (let i = 0; i < bars; i++) {
      const u = i / (bars - 1);
      // Mirror symmetric 1D spectral envelope across bass -> mid -> high
      const distFromCenter = Math.abs(u - 0.5) * 2;
      const bandMix =
        distFromCenter < 0.35
          ? bands.bass
          : distFromCenter < 0.72
            ? bands.mid
            : bands.high;
      const harmonic = 0.68 + 0.32 * Math.sin(t * 6.5 + i * 0.75);
      const level = Math.max(0.08, Math.min(1, bandMix * harmonic * (1.08 - distFromCenter * 0.35)));
      const h = maxBarH * level;
      const x = padX + i * (barW + gap);
      const y = baselineY - h;

      const grad =
        typeof ctx.createLinearGradient === 'function'
          ? ctx.createLinearGradient(x, baselineY, x, y)
          : null;
      if (grad) {
        grad.addColorStop(0, 'rgba(56, 189, 248, 0.38)');
        grad.addColorStop(0.55, 'rgba(168, 85, 247, 0.85)');
        grad.addColorStop(1, 'rgba(255, 210, 63, 0.96)');
        ctx.fillStyle = grad;
      } else {
        ctx.fillStyle = '#38BDF8';
      }

      const r = Math.min(barW * 0.5, 4);
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + barW - r, y);
      ctx.arcTo(x + barW, y, x + barW, y + r, r);
      ctx.lineTo(x + barW, baselineY);
      ctx.lineTo(x, baselineY);
      ctx.lineTo(x, y + r);
      ctx.arcTo(x, y, x + r, y, r);
      ctx.closePath();
      ctx.fill();
    }
  };

  rig.add(orb, spectrumBar);
  stage.add(rig);

  // Subtle interactive pointer parallax tilt for live web embeds
  stage.onFrame((_t, _dt) => {
    const px = stage.pointer.x.value - 0.5;
    const py = stage.pointer.y.value - 0.5;
    rig.rotY.springTo(px * 22, spring.gentle);
    rig.rotX.springTo(-py * 14, spring.gentle);
  });

  // 10s choreographed 3D camera orbit + orb energy dynamics
  stage.camera.position.setInitial([0, 20, 920]);
  stage.camera.target.setInitial([0, 0, 0]);

  stage.act(({ at, all, chain }) => {
    chain(
      // Act 1 (0.0s - 2.6s): Hero dive-in & initial bloom swell
      all(
        stage.camera.flyTo(
          { x: -160, y: 42, z: 720, lookAt: orb },
          { duration: 2.6, ease: 'easeOutCubic' }
        ),
        orb.energy.fromTo(0.65, 1.15, { duration: 2.4, ease: 'easeOutCubic' })
      ),
      // Act 2 (2.6s - 6.2s): Sweeping low-angle cinema orbit around the orb
      all(
        stage.camera.flyTo(
          { x: 210, y: -34, z: 650, lookAt: orb },
          { duration: 3.6, ease: 'easeInOutCubic' }
        ),
        orb.spinSpeed.to(0.85, { duration: 2.2, ease: 'easeInOutSine' }),
        orb.energy.to(1.35, { duration: 1.8, ease: 'easeInOutSine' })
      ),
      // Act 3 (6.2s - 10.0s): Wide grand pullback & smooth settle
      all(
        stage.camera.flyTo(
          { x: 0, y: 18, z: 810, lookAt: [0, -10, 0] },
          { duration: 3.8, ease: 'easeInOutCubic' }
        ),
        orb.spinSpeed.to(0.45, { duration: 3.2, ease: 'easeOutCubic' }),
        orb.energy.to(1.0, { duration: 3.2, ease: 'easeOutCubic' })
      )
    );

    at(
      4.8,
      look.anamorphicStreak.to(0.55, { duration: 0.9, ease: 'easeOutCubic' }),
      look.bloomIntensity.to(0.82, { duration: 0.9, ease: 'easeOutCubic' })
    );
    at(
      6.4,
      look.anamorphicStreak.to(0.35, { duration: 2.2, ease: 'easeInOutCubic' }),
      look.bloomIntensity.to(0.65, { duration: 2.2, ease: 'easeInOutCubic' })
    );
  });

  return { rig, orb, spectrumBar, look };
}`,
  },
  {
    id: 'gothic-castle',
    title: 'Gothic Medieval 2.5D Pixel & CRT',
    shortTitle: 'Gothic 2.5D Pixel & CRT',
    badge: 'pixelLook · 240p · Castlevania',
    summary:
      'Castlevania-inspired nocturnal world across 4 true 3D parallax depth planes rendered through pre-projected 240p SNES palette quantization and Sony PVM CRT scanlines.',
    tryHint:
      'Try switching `palette` to `"pico8"`, `"gameboy"`, or `"amberP3"`, or tweak `virtualHeight: 180` for chunkier retro pixels.',
    duration: 12.0,
    background: '#0B0714',
    code: `export default function showcaseGothicCastle(stage: Stage) {
  stage.background.setInitial('#0B0718');
  const look = pixelLook({
    virtualHeight: 240,
    palette: 'snes',
    outline: 0.45,
    dither: 0.35,
    crt: {
      enabled: true,
      scanlines: 0.52,
      mask: 0.34,
      curvature: 0.08,
      bloom: 0.3,
    },
  });
  stage.look = look;

  const world = new Group3D({ id: 'gothic-world' });

  // Plane 1 (z = -880): Deep crimson-indigo night sky, huge glowing blood moon, jagged spires, drifting mist
  const skyPlane = new Node3D({
    id: 'plane-sky-castle',
    x: 0,
    y: 40,
    z: -880,
    width: 3200,
    height: 1500,
    castShadow: false,
  });
  skyPlane.getDirtyHash = () => null;
  skyPlane.renderSurface = (ctx, w, h, t) => {
    ctx.clearRect(0, 0, w, h);

    // Deep crimson-indigo nocturnal sky gradient
    if (typeof ctx.createLinearGradient === 'function') {
      const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
      skyGrad.addColorStop(0, '#090514');
      skyGrad.addColorStop(0.45, '#1D0E2E');
      skyGrad.addColorStop(0.75, '#4A1228');
      skyGrad.addColorStop(1, '#1A0B1B');
      ctx.fillStyle = skyGrad;
    } else {
      ctx.fillStyle = '#1D0E2E';
    }
    ctx.fillRect(0, 0, w, h);

    // Huge glowing blood moon
    const moonX = w * 0.56;
    const moonY = h * 0.31;
    const moonR = 235;
    if (typeof ctx.createRadialGradient === 'function') {
      const moonHalo = ctx.createRadialGradient(moonX, moonY, moonR * 0.65, moonX, moonY, moonR * 2.1);
      moonHalo.addColorStop(0, 'rgba(220, 38, 64, 0.55)');
      moonHalo.addColorStop(0.55, 'rgba(136, 19, 55, 0.22)');
      moonHalo.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = moonHalo;
      ctx.beginPath();
      ctx.arc(moonX, moonY, moonR * 2.1, 0, Math.PI * 2);
      ctx.fill();

      const moonDisc = ctx.createRadialGradient(
        moonX - moonR * 0.2,
        moonY - moonR * 0.2,
        moonR * 0.1,
        moonX,
        moonY,
        moonR
      );
      moonDisc.addColorStop(0, '#FECDD3');
      moonDisc.addColorStop(0.35, '#F43F5E');
      moonDisc.addColorStop(0.82, '#9F1239');
      moonDisc.addColorStop(1, '#4C0519');
      ctx.fillStyle = moonDisc;
    } else {
      ctx.fillStyle = '#E11D48';
    }
    ctx.beginPath();
    ctx.arc(moonX, moonY, moonR, 0, Math.PI * 2);
    ctx.fill();

    // Distant jagged mountain ridge & gothic castle keep spires silhouette
    ctx.fillStyle = '#0D0817';
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, h * 0.72);
    ctx.lineTo(w * 0.14, h * 0.58);
    ctx.lineTo(w * 0.26, h * 0.66);
    ctx.lineTo(w * 0.38, h * 0.5);
    ctx.lineTo(w * 0.52, h * 0.58);
    ctx.lineTo(w * 0.68, h * 0.46);
    ctx.lineTo(w * 0.84, h * 0.61);
    ctx.lineTo(w, h * 0.54);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();

    // Castle towers & needle spires
    const towers: Array<[number, number, number, number]> = [
      [w * 0.34, h * 0.56, 86, 290],
      [w * 0.41, h * 0.51, 120, 380],
      [w * 0.49, h * 0.44, 150, 480],
      [w * 0.58, h * 0.49, 110, 390],
      [w * 0.66, h * 0.55, 92, 310],
    ];
    for (const [tx, ty, tw, th] of towers) {
      ctx.fillStyle = '#090612';
      ctx.fillRect(tx - tw * 0.5, ty, tw, th);
      // Needle spire roof
      ctx.beginPath();
      ctx.moveTo(tx - tw * 0.58, ty);
      ctx.lineTo(tx, ty - tw * 1.45);
      ctx.lineTo(tx + tw * 0.58, ty);
      ctx.closePath();
      ctx.fill();

      // Warm lit gothic slit windows
      ctx.fillStyle = '#F59E0B';
      for (let rowIdx = 0; rowIdx < 3; rowIdx++) {
        ctx.fillRect(tx - 16, ty + 38 + rowIdx * 48, 8, 22);
        ctx.fillRect(tx + 8, ty + 38 + rowIdx * 48, 8, 22);
      }
    }

    // Drifting nocturnal mist bands
    for (let m = 0; m < 4; m++) {
      const drift = ((t * (28 + m * 14) + m * 520) % (w + 700)) - 350;
      const my = h * (0.64 + m * 0.08);
      ctx.fillStyle = \`rgba(190, 140, 210, \${(0.08 + m * 0.025).toFixed(3)})\`;
      ctx.beginPath();
      ctx.ellipse(drift, my, 460, 42 + m * 10, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  // Plane 2 (z = -420): Stone cathedral gothic arches, stained-glass lancets, swooping bats
  const cathedralPlane = new Node3D({
    id: 'plane-cathedral-arches',
    x: 0,
    y: 10,
    z: -420,
    width: 2600,
    height: 1120,
    castShadow: false,
  });
  cathedralPlane.getDirtyHash = () => null;
  cathedralPlane.renderSurface = (ctx, w, h, t) => {
    ctx.clearRect(0, 0, w, h);

    const archCount = 7;
    const spacing = w / archCount;
    for (let i = 0; i < archCount; i++) {
      const cx = (i + 0.5) * spacing;
      const pillarW = 74;
      const topY = h * 0.14;
      const archBaseY = h * 0.36;

      // Stone colonnade pillars
      ctx.fillStyle = '#1B1429';
      ctx.fillRect(cx - spacing * 0.5, topY, pillarW, h - topY);
      ctx.fillStyle = '#2B2140';
      ctx.fillRect(cx - spacing * 0.5 + 8, topY, 12, h - topY);

      // Pointed gothic stone arch header
      ctx.fillStyle = '#191326';
      ctx.beginPath();
      ctx.moveTo(cx - spacing * 0.5, topY);
      ctx.lineTo(cx + spacing * 0.5, topY);
      ctx.lineTo(cx + spacing * 0.5, archBaseY);
      ctx.quadraticCurveTo(cx + spacing * 0.22, topY + 60, cx, topY + 26);
      ctx.quadraticCurveTo(cx - spacing * 0.22, topY + 60, cx - spacing * 0.5, archBaseY);
      ctx.closePath();
      ctx.fill();

      // Tall stained-glass lancet window
      const winW = 72;
      const winH = 260;
      const winY = h * 0.32;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(225, 29, 72, 0.55)' : 'rgba(245, 158, 11, 0.52)';
      ctx.beginPath();
      ctx.moveTo(cx - winW * 0.5, winY + winH);
      ctx.lineTo(cx - winW * 0.5, winY + 55);
      ctx.quadraticCurveTo(cx - winW * 0.45, winY + 12, cx, winY);
      ctx.quadraticCurveTo(cx + winW * 0.45, winY + 12, cx + winW * 0.5, winY + 55);
      ctx.lineTo(cx + winW * 0.5, winY + winH);
      ctx.closePath();
      ctx.fill();

      // Lead mullion tracery lines
      ctx.strokeStyle = '#0E0A17';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(cx, winY + 6);
      ctx.lineTo(cx, winY + winH);
      ctx.moveTo(cx - winW * 0.5, winY + 110);
      ctx.lineTo(cx + winW * 0.5, winY + 110);
      ctx.moveTo(cx - winW * 0.5, winY + 185);
      ctx.lineTo(cx + winW * 0.5, winY + 185);
      ctx.stroke();
    }

    // Swooping animated gothic bats
    ctx.fillStyle = '#090612';
    for (let b = 0; b < 9; b++) {
      const speed = 135 + (b % 3) * 45;
      const bx = ((w - ((t * speed + b * 310) % (w + 200))) + 100);
      const by = h * (0.2 + (b % 4) * 0.09) + Math.sin(t * 4.2 + b * 1.4) * 26;
      const flap = Math.sin(t * 14 + b * 2.1);
      const wingY = flap * 16;

      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.quadraticCurveTo(bx - 16, by - 14 + wingY, bx - 30, by + wingY * 0.8);
      ctx.lineTo(bx - 12, by + 6);
      ctx.lineTo(bx, by + 10);
      ctx.lineTo(bx + 12, by + 6);
      ctx.lineTo(bx + 30, by + wingY * 0.8);
      ctx.quadraticCurveTo(bx + 16, by - 14 + wingY, bx, by);
      ctx.closePath();
      ctx.fill();
    }
  };

  // Plane 3 (z = 0): Cobblestone bridge + animated cloaked medieval hunter + glowing blade arc
  const bridgePlane = new Node3D({
    id: 'plane-cobblestone-bridge',
    x: 0,
    y: -140,
    z: 0,
    width: 2400,
    height: 620,
    castShadow: false,
  });
  bridgePlane.getDirtyHash = () => null;
  bridgePlane.renderSurface = (ctx, w, h, t) => {
    ctx.clearRect(0, 0, w, h);

    const deckY = h * 0.58;

    // Crenellated stone parapet behind bridge deck
    ctx.fillStyle = '#272038';
    ctx.fillRect(0, deckY - 38, w, 38);
    for (let x = 0; x < w; x += 96) {
      ctx.fillStyle = '#382E50';
      ctx.fillRect(x + 8, deckY - 62, 54, 24);
      ctx.fillStyle = '#1A1426';
      ctx.fillRect(x + 62, deckY - 38, 6, 38);
    }

    // Cobblestone bridge roadway & masonry blocks
    ctx.fillStyle = '#1E182B';
    ctx.fillRect(0, deckY, w, h - deckY);
    for (let row = 0; row < 5; row++) {
      const ry = deckY + 6 + row * 46;
      const offset = (row % 2) * 44;
      for (let x = -44; x < w + 88; x += 88) {
        ctx.fillStyle = (Math.floor(x / 88) + row) % 3 === 0 ? '#322947' : '#261F38';
        ctx.fillRect(x + offset + 3, ry, 80, 38);
      }
    }

    // Animated cloaked medieval hunter walking across the bridge
    const hunterX = w * 0.32 + t * 52;
    const stride = Math.sin(t * 7.5);
    const bob = Math.abs(Math.cos(t * 7.5)) * 6;
    const hy = deckY - 12 - bob;

    // Billowing crimson-lined cape
    const capeWave = Math.sin(t * 9.5) * 18;
    ctx.fillStyle = '#881337';
    ctx.beginPath();
    ctx.moveTo(hunterX - 8, hy - 96);
    ctx.quadraticCurveTo(hunterX - 52, hy - 58 + capeWave * 0.5, hunterX - 78, hy - 8 + capeWave);
    ctx.lineTo(hunterX - 24, hy - 14);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#110C1C';
    ctx.beginPath();
    ctx.moveTo(hunterX - 4, hy - 104);
    ctx.quadraticCurveTo(hunterX - 46, hy - 66 + capeWave * 0.4, hunterX - 66, hy - 16 + capeWave * 0.8);
    ctx.lineTo(hunterX - 10, hy - 22);
    ctx.closePath();
    ctx.fill();

    // Boots & striding legs
    ctx.strokeStyle = '#0F0A18';
    ctx.lineWidth = 11;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(hunterX - 2, hy - 42);
    ctx.lineTo(hunterX - 14 + stride * 18, hy + 2);
    ctx.moveTo(hunterX + 4, hy - 42);
    ctx.lineTo(hunterX + 12 - stride * 18, hy + 2);
    ctx.stroke();

    // Armored torso & hooded head
    ctx.fillStyle = '#1F1930';
    ctx.fillRect(hunterX - 16, hy - 98, 32, 58);
    ctx.fillStyle = '#D97706';
    ctx.fillRect(hunterX - 16, hy - 58, 32, 8);
    ctx.fillStyle = '#0E0A17';
    ctx.beginPath();
    ctx.arc(hunterX + 2, hy - 114, 17, 0, Math.PI * 2);
    ctx.fill();

    // Glowing holy whip / silver blade arc swinging periodically
    const whipPhase = (t * 0.65) % 1;
    const whipSwing = Math.sin(whipPhase * Math.PI);
    ctx.strokeStyle = '#FEF08A';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(hunterX + 16, hy - 78);
    ctx.quadraticCurveTo(
      hunterX + 86,
      hy - 124 - whipSwing * 48,
      hunterX + 158,
      hy - 62 + Math.cos(t * 8) * 16
    );
    ctx.stroke();
  };

  // Two flickering stone wall-sconce torches on Plane 3 (z = +8) with bloomBoost: 0.9
  const createTorch = (id: string, x: number): Node3D => {
    const torch = new Node3D({
      id,
      x,
      y: -76,
      z: 8,
      width: 160,
      height: 220,
      bloomBoost: 0.9,
      castShadow: false,
    });
    torch.getDirtyHash = () => null;
    torch.renderSurface = (ctx, w, h, t) => {
      ctx.clearRect(0, 0, w, h);
      const cx = w * 0.5;
      const baseY = h * 0.62;
      const flicker = 0.85 + 0.15 * Math.sin(t * 23 + x) + 0.08 * Math.cos(t * 37);

      // Warm torchlight glow aura
      if (typeof ctx.createRadialGradient === 'function') {
        const aura = ctx.createRadialGradient(cx, baseY - 26, 6, cx, baseY - 26, 74 * flicker);
        aura.addColorStop(0, 'rgba(254, 240, 138, 0.92)');
        aura.addColorStop(0.35, 'rgba(249, 115, 22, 0.55)');
        aura.addColorStop(1, 'rgba(249, 115, 22, 0)');
        ctx.fillStyle = aura;
        ctx.beginPath();
        ctx.arc(cx, baseY - 26, 74 * flicker, 0, Math.PI * 2);
        ctx.fill();
      }

      // Iron wall-sconce bracket & stone chalice
      ctx.fillStyle = '#1C1629';
      ctx.fillRect(cx - 10, baseY, 20, 56);
      ctx.fillStyle = '#3B3054';
      ctx.beginPath();
      ctx.moveTo(cx - 22, baseY - 8);
      ctx.lineTo(cx + 22, baseY - 8);
      ctx.lineTo(cx + 12, baseY + 12);
      ctx.lineTo(cx - 12, baseY + 12);
      ctx.closePath();
      ctx.fill();

      // Analytical layered flame tongues
      const sway = Math.sin(t * 15 + x) * 6;
      ctx.fillStyle = '#EA580C';
      ctx.beginPath();
      ctx.moveTo(cx - 18, baseY - 8);
      ctx.quadraticCurveTo(cx - 20, baseY - 46 * flicker, cx + sway, baseY - 68 * flicker);
      ctx.quadraticCurveTo(cx + 20, baseY - 46 * flicker, cx + 18, baseY - 8);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#FEF08A';
      ctx.beginPath();
      ctx.moveTo(cx - 10, baseY - 8);
      ctx.quadraticCurveTo(cx - 8, baseY - 32 * flicker, cx + sway * 0.5, baseY - 48 * flicker);
      ctx.quadraticCurveTo(cx + 8, baseY - 32 * flicker, cx + 10, baseY - 8);
      ctx.closePath();
      ctx.fill();

      // Rising glowing ember sparks
      ctx.fillStyle = '#FDE047';
      for (let e = 0; e < 7; e++) {
        const life = ((t * 1.15 + e * 0.17 + Math.abs(x) * 0.01) % 1);
        const ex = cx + Math.sin(life * 8 + e * 2.1) * 18;
        const ey = baseY - 34 - life * 72;
        const er = (1 - life) * 3.5;
        ctx.beginPath();
        ctx.arc(ex, ey, Math.max(1, er), 0, Math.PI * 2);
        ctx.fill();
      }
    };
    return torch;
  };

  const leftTorch = createTorch('torch-left', -240);
  const rightTorch = createTorch('torch-right', 290);

  // Plane 4 (z = +180): Foreground wrought-iron gate pillars sliding past in 3D parallax
  const foregroundGates = new Node3D({
    id: 'plane-foreground-gates',
    x: 0,
    y: -20,
    z: 180,
    width: 2200,
    height: 980,
    castShadow: false,
  });
  foregroundGates.getDirtyHash = () => 'gothic-gates-static-v1';
  foregroundGates.renderSurface = (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const gatePositions = [w * 0.14, w * 0.52, w * 0.86];
    for (const gx of gatePositions) {
      // Heavy wrought-iron pillar
      ctx.fillStyle = '#080510';
      ctx.fillRect(gx - 28, h * 0.12, 56, h * 0.88);
      // Spiked gothic finial spearhead
      ctx.beginPath();
      ctx.moveTo(gx - 38, h * 0.16);
      ctx.lineTo(gx, h * 0.04);
      ctx.lineTo(gx + 38, h * 0.16);
      ctx.closePath();
      ctx.fill();
      // Vertical iron pickets flanking pillar
      for (const offset of [-64, 64]) {
        ctx.fillRect(gx + offset - 6, h * 0.32, 12, h * 0.68);
        ctx.beginPath();
        ctx.moveTo(gx + offset - 12, h * 0.34);
        ctx.lineTo(gx + offset, h * 0.25);
        ctx.lineTo(gx + offset + 12, h * 0.34);
        ctx.closePath();
        ctx.fill();
      }
    }
  };

  world.add(skyPlane, cathedralPlane, bridgePlane, leftTorch, rightTorch, foregroundGates);
  stage.add(world);

  // 12s sweeping 3D tracking shot across the gothic bridge
  stage.camera.position.setInitial([-360, -10, 760]);
  stage.camera.target.setInitial([-240, -18, -160]);

  stage.act(({ chain }) => {
    chain(
      stage.camera.flyTo(
        { x: 40, y: 12, z: 680, lookAt: [20, -12, -220] },
        { duration: 6.0, ease: 'easeInOutSine' }
      ),
      stage.camera.flyTo(
        { x: 390, y: -4, z: 740, lookAt: [260, -24, -180] },
        { duration: 6.0, ease: 'easeInOutSine' }
      )
    );
  });

  return {
    world,
    skyPlane,
    cathedralPlane,
    bridgePlane,
    leftTorch,
    rightTorch,
    foregroundGates,
    look,
  };
}`,
  },
  {
    id: 'dither-peel',
    title: 'Dither / Edge-ASCII / Halftone Peel',
    shortTitle: 'Dither Peel + Unshaded',
    badge: 'ditherLook · stylize: false',
    summary:
      'Animates `look.mix` from `1 -> 0` to peel a resolution-locked 4×4 Bayer Nothing-Red dither pass back to full HDR while an unshaded badge stays razor sharp.',
    tryHint:
      'Swap `ditherLook(...)` to `asciiLook({ cellSize: 10 })` or `halftoneLook({ cellSize: 8 })` and watch `stylize: false` stay untouched.',
    duration: 7.0,
    background: '#F5F5F7',
    code: `export default function (stage: Stage) {
  stage.background.set('#F5F5F7');
  const look = ditherLook({
    mode: 'bayer4',
    palette: 'nothingRed',
    cellSize: 3,
    contrast: 1.15,
    mix: 1,
  });
  stage.look = look;

  const card = new HtmlSurface({
    id: 'poster-card',
    width: 720,
    height: 400,
    z: 0,
    html: \`
      <div class="sheet">
        <div class="row">
          <span class="tag">BAYER 4×4 · NOTHING RED</span>
          <span class="ver">v2.0</span>
        </div>
        <h1>Stylized Post-Pass.<br/>Zero Shimmer.</h1>
        <p>Screen-locked cells peel smoothly via <code>look.mix</code> while unshaded UI floats cleanly on top.</p>
      </div>
    \`,
    css: \`
      .sheet {
        width: 100%; height: 100%; box-sizing: border-box;
        background: #FFFFFF; color: #18181B; border-radius: 22px;
        padding: 40px 44px; display: flex; flex-direction: column; justify-content: space-between;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, sans-serif;
        border: 1px solid #E4E4E7;
      }
      .row { display: flex; justify-content: space-between; align-items: center; }
      .tag { font-size: 13px; font-weight: 700; letter-spacing: 0.08em; color: #D3336A; }
      .ver { font-size: 13px; font-weight: 700; color: #71717A; font-family: ui-monospace, monospace; }
      h1 { margin: 0; font-size: 52px; font-weight: 800; letter-spacing: -0.04em; line-height: 1.04; }
      p { margin: 0; font-size: 18px; color: #52525B; line-height: 1.45; }
      code { background: #F4F4F5; padding: 2px 7px; border-radius: 6px; color: #18181B; font-size: 16px; }
    \`,
  });

  const badge = new HtmlSurface({
    id: 'unshaded-badge',
    width: 280,
    height: 64,
    x: 240,
    y: -176,
    z: 90,
    stylize: false,
    html: \`<div class="pill">stylize: false · 100% crisp</div>\`,
    css: \`
      .pill {
        width: 100%; height: 100%; box-sizing: border-box;
        background: #FFD23F; color: #2B1A10; border-radius: 999px;
        display: flex; align-items: center; justify-content: center;
        font: 700 15px/1 -apple-system, BlinkMacSystemFont, Inter, sans-serif;
        border: 2px solid #2B1A10;
      }
    \`,
  });

  const cursor = new Cursor3D({
    id: 'cursor',
    x: -260,
    y: -120,
    z: 140,
    rippleColor: '#D3336A',
  });

  stage.add(card, badge, cursor);

  stage.act(({ at, all }) => [
    at(0.4, cursor.moveTo(badge, { duration: 0.85 })),
    at(1.3, cursor.click(badge, { targetDipScale: 0.94 })),
    at(1.5, all(
      look.mix.to(0, { duration: 2.0, ease: 'easeInOutCubic' }),
      stage.camera.orbitAround(card, { yaw: 18, pitch: 5, distance: 920, duration: 2.2, ease: spring.gentle }),
    )),
    at(4.4, all(
      look.mix.to(1, { duration: 1.8, ease: 'easeInOutCubic' }),
      stage.camera.orbitAround(card, { yaw: -10, pitch: 2, distance: 950, duration: 2.0, ease: spring.gentle }),
    )),
  ]);

  return { card, badge, cursor, lookMix: look.mix };
}`,
  },
  {
    id: 'pixel-crt',
    title: 'Pre-Projected 240p Pixel & Sony PVM CRT',
    shortTitle: '240p Pixel + PVM CRT',
    badge: 'pixelLook · 240p · amberP3',
    summary:
      'Projects a 3D orbiting retro terminal into a true 240p virtual framebuffer, quantizes to the Amber P3 phosphor palette, and composites Sony PVM scanlines + aperture grille.',
    tryHint:
      'Change `palette` to `"greenP1"`, `"gameboy"`, `"pico8"`, or `"snes"`, or lower `virtualHeight` to `180` for chunkier pixels.',
    duration: 7.0,
    background: '#120800',
    code: `export default function (stage: Stage) {
  stage.background.set('#120800');
  stage.look = pixelLook({
    virtualHeight: 240,
    palette: 'amberP3',
    outline: 0.32,
    dither: 0.42,
    crt: {
      scanlines: 0.48,
      mask: 0.38,
      curvature: 0.14,
      bloom: 0.34,
    },
  });

  const rig = new Group3D({ id: 'terminal-rig' });

  const win = new Window3D({
    id: 'pvm-window',
    title: 'SONY PVM-20L5 // 240p VIRTUAL FB',
    theme: 'dark',
    width: 760,
    height: 430,
    fill: '#180B00',
  });

  const term = new Terminal3D({
    id: 'retro-term',
    theme: 'dark',
    width: 720,
    height: 350,
    y: -20,
    z: 6,
    fontSize: 20,
    lines: [
      { text: 'bebou-motion render --look pixel:240p --crt pvm', kind: 'cmd' },
      { text: 'Allocating 426x240 virtual WebGPU target...', kind: 'dim' },
      { text: 'Palette: amberP3 (4-stop luminance ramp)', kind: 'out' },
      { text: 'Aperture grille + 240p scanlines locked @ 120 Hz', kind: 'ok' },
      { text: '3D camera orbit: 0.000-drift deterministic', kind: 'ok' },
    ],
  });

  win.add(term);
  rig.add(win);
  stage.add(rig);

  stage.act(({ at }) => [
    at(0.15, term.run({ duration: 2.5 })),
    at(0.2, stage.camera.orbitAround(rig, { yaw: -22, pitch: 8, distance: 920, duration: 2.6, ease: spring.gentle })),
    at(3.1, stage.camera.orbitAround(rig, { yaw: 24, pitch: -6, distance: 840, duration: 2.8, ease: spring.gentle })),
    at(5.9, stage.camera.orbitAround(rig, { yaw: 0, pitch: 0, distance: 920, duration: 1.0, ease: spring.snappy })),
  ]);

  return { rig, win, term };
}`,
  },
  {
    id: 'studio-ide',
    title: 'Exploded 3D Studio IDE',
    shortTitle: 'Exploded 3D IDE',
    badge: 'Window3D.popOut · Cursor3D',
    summary:
      'Combines `Window3D.popOut()`, `CodeStream`, `Terminal3D`, minimum-jerk `Cursor3D.click()`, and `Camera3D.orbitAround()` for an Apple-grade product demo.',
    tryHint:
      'Click Live Handles on the right to spring-rotate `ide` or pop `termWin` forward in Z at 120 Hz without resetting the timeline.',
    duration: 7.5,
    background: '#F5F5F7',
    code: `export default function (stage: Stage) {
  stage.background.set('#F5F5F7');
  stage.look = spatialGlassLook({
    ior: 1.1,
    rimSpecular: 0.58,
    bloomIntensity: 0.28,
    edgeChromatic: 0.1,
  });

  const ide = new Window3D({
    id: 'ide-window',
    title: 'scene.ts — Bebou Motion Studio',
    theme: 'light',
    width: 650,
    height: 400,
    x: -115,
    y: 25,
    z: 0,
  });

  const code = new CodeStream({
    code: [
      'const term = new Terminal3D({ lines });',
      'stage.act(({ at }) => [',
      '  at(1.2, cursor.click(termWin)),',
      '  at(1.5, ide.popOut(termWin, { z: 130 })),',
      '  at(2.0, stage.camera.orbitAround(ide, { yaw: -18 })),',
      ']);',
    ].join('\\n'),
    language: 'ts',
    theme: 'light',
    width: 616,
    height: 320,
    y: -20,
    z: 4,
    fontSize: 17,
  });
  ide.add(code);

  const termWin = new Window3D({
    id: 'terminal-window',
    title: 'zsh — npm run ci',
    theme: 'dark',
    width: 470,
    height: 260,
    x: 255,
    y: -95,
    z: 24,
  });

  const term = new Terminal3D({
    theme: 'dark',
    width: 438,
    height: 186,
    y: -18,
    z: 4,
    fontSize: 16,
    lines: [
      { text: 'npm run ci', kind: 'cmd' },
      { text: 'vitest: 248 passed (0.9s)', kind: 'ok' },
      { text: 'tsc --noEmit: 0 errors', kind: 'ok' },
      { text: 'next build: static out/ ready', kind: 'ok' },
    ],
  });
  termWin.add(term);

  const cursor = new Cursor3D({
    id: 'ide-cursor',
    x: -320,
    y: -180,
    z: 160,
    rippleColor: '#D3336A',
  });

  ide.add(termWin);
  stage.add(ide, cursor);

  stage.act(({ at, all }) => [
    at(0.1, code.stream({ duration: 1.6 })),
    at(1.5, cursor.moveTo(termWin, { duration: 0.75 })),
    at(2.3, cursor.click(termWin, { targetDipScale: 0.96 })),
    at(2.5, all(
      ide.popOut(termWin, { z: 145, scale: 1.05, ease: spring.snappy }),
      term.run({ duration: 1.8 }),
      stage.camera.orbitAround(ide, { yaw: -20, pitch: 7, distance: 1020, duration: 2.6, ease: spring.gentle }),
    )),
    at(5.5, all(
      ide.popIn(termWin, { ease: spring.gentle }),
      stage.camera.orbitAround(ide, { yaw: 6, pitch: 2, distance: 980, duration: 1.8, ease: spring.gentle }),
    )),
  ]);

  return { ide, termWin, cursor };
}`,
  },
  {
    id: 'pointer-parallax',
    title: 'Interactive Pointer & Scroll Parallax',
    shortTitle: 'Pointer & Scroll Parallax',
    badge: 'stage.pointer · stage.scroll',
    summary:
      'Dogfoods live `stage.pointer.x/y` and `stage.scroll` signals to tilt an Apple-Bento 3D card stack with analytical 120 Hz springs — zero video files.',
    tryHint:
      'Hover across the canvas or scroll the page: `hero`, `metric`, and `telemetry` react live via `springTo()` at display VSync.',
    duration: 8.0,
    background: '#F5F5F7',
    code: `export default function (stage: Stage) {
  stage.background.set('#F5F5F7');
  stage.look = spatialGlassLook({
    ior: 1.12,
    rimSpecular: 0.64,
    bloomIntensity: 0.32,
    edgeChromatic: 0.14,
  });

  const hero = new HtmlSurface({
    id: 'hero-bento',
    width: 470,
    height: 310,
    z: 20,
    html: \`
      <div class="card dark">
        <span class="badge">LIVE EMBED · 0 KB VIDEO</span>
        <h2>Reactive 3D<br/>on WebGPU</h2>
        <p>Move pointer or scroll to tilt the depth stack with analytical springs.</p>
      </div>
    \`,
    css: \`
      .card {
        width: 100%; height: 100%; box-sizing: border-box; border-radius: 20px;
        padding: 30px; display: flex; flex-direction: column; justify-content: space-between;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, sans-serif;
      }
      .dark { background: #18181B; color: #FFFFFF; border: 1px solid rgba(255,255,255,0.12); }
      .badge { font-size: 11px; font-weight: 700; letter-spacing: 0.1em; color: #FFD23F; }
      h2 { margin: 0; font-size: 40px; font-weight: 800; letter-spacing: -0.04em; line-height: 1.05; }
      p { margin: 0; font-size: 15px; color: #A1A1AA; line-height: 1.45; }
    \`,
  });

  const metric = new HtmlSurface({
    id: 'metric-bento',
    width: 340,
    height: 145,
    z: 60,
    html: \`
      <div class="tile">
        <div class="num">120 Hz</div>
        <div class="lbl">Native VSync · Offscreen 0% GPU</div>
      </div>
    \`,
    css: \`
      .tile {
        width: 100%; height: 100%; box-sizing: border-box; border-radius: 18px;
        background: #FFFFFF; color: #18181B; border: 1px solid #E4E4E7;
        padding: 24px 26px; display: flex; flex-direction: column; justify-content: center; gap: 6px;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, sans-serif;
      }
      .num { font-size: 46px; font-weight: 800; letter-spacing: -0.04em; line-height: 1; color: #18181B; }
      .lbl { font-size: 14px; color: #71717A; font-weight: 600; }
    \`,
  });

  const telemetry = new HtmlSurface({
    id: 'telemetry-bento',
    width: 340,
    height: 145,
    z: 90,
    html: () => {
      const px = stage.pointer.x.value;
      const py = stage.pointer.y.value;
      const sc = stage.scroll.value;
      return \`
        <div class="tile">
          <div class="k">LIVE SIGNALS</div>
          <div class="vals">
            <span>ptr: \${px.toFixed(2)}, \${py.toFixed(2)}</span>
            <span>scroll: \${Math.round(sc * 100)}%</span>
          </div>
        </div>
      \`;
    },
    css: \`
      .tile {
        width: 100%; height: 100%; box-sizing: border-box; border-radius: 18px;
        background: #FFFFFF; color: #18181B; border: 1px solid #E4E4E7;
        padding: 24px 26px; display: flex; flex-direction: column; justify-content: center; gap: 10px;
        font-family: ui-monospace, "SF Mono", Menlo, monospace;
      }
      .k { font-size: 12px; font-weight: 700; letter-spacing: 0.08em; color: #D3336A; }
      .vals { display: flex; flex-direction: column; gap: 4px; font-size: 16px; font-weight: 600; }
    \`,
  });

  // Update pointer/scroll parallax springs cleanly before each frame's 3D transform pass
  stage.onFrame(() => {
    const px = stage.pointer.x.value;
    const py = stage.pointer.y.value;
    const sc = stage.scroll.value;
    const active = stage.pointer.active.value;
    const targetYaw = active ? (px - 0.5) * 28 : 0;
    const targetPitch = active ? (0.5 - py) * 18 : 0;
    hero.rotY.springTo(targetYaw, spring.snappy);
    hero.rotX.springTo(targetPitch, spring.snappy);
    metric.rotY.springTo(targetYaw * 0.7, spring.gentle);
    metric.z.springTo(60 + sc * 55, spring.gentle);
  });

  row([hero, metric], { gap: 24, x: 0, y: 0 });
  alignTo(telemetry, metric, 'bottom', 20);
  metric.y.setInitial(82);
  telemetry.y.setInitial(-82);

  stage.add(hero, metric, telemetry);

  stage.act(({ at }) => [
    at(0.2, stage.camera.orbitAround(hero, { yaw: -8, pitch: 4, distance: 960, duration: 3.6, ease: spring.gentle })),
    at(4.0, stage.camera.orbitAround(hero, { yaw: 8, pitch: -3, distance: 960, duration: 3.6, ease: spring.gentle })),
  ]);

  return { hero, metric, telemetry };
}`,
  },
  {
    id: 'cinematic-bokeh',
    title: 'Analytical Cinema Bokeh & 3D Telemetry HUDs',
    shortTitle: 'Cinematic Bokeh 3D',
    badge: 'BokehField3D · TelemetryConsole3D · 6-Blade Iris',
    summary:
      'Analytical multi-scale cell-pyramid depth-of-field showcasing silky circular discs, razor-crisp 6-blade hexagonal cinema bokeh, and out-of-focus 3D telemetry HUD consoles framing a sharp shader core.',
    tryHint:
      'Tweak `blades`, `bladeCurvature`, or `aperture` on `stage.camera`, move your pointer to tilt, or switch the Look Override to `Edge-ASCII` or `Macro OLED`.',
    duration: 10.0,
    background: '#030407',
    supportsAudioDrop: true,
    code: `export default function showcaseCinematicBokeh(stage: Stage) {
  stage.background.setInitial('#030407');
  stage.look = spatialGlassLook({
    bloomIntensity: 0.14,
    bloomThreshold: 1.15,
    bloomRadius: 0.75,
    edgeChromatic: 0.05,
    rimSpecular: 0,
  });

  stage.camera.fov.setInitial(40);
  stage.camera.z.setInitial(980);
  stage.camera.focusDistance.setInitial(980);
  stage.camera.aperture.setInitial(2.6);
  stage.camera.setBokeh({
    blades: 6,
    bladeCurvature: 1.0,
    rotation: 15,
    anamorphic: 1.0,
    catsEye: 0.35,
    rim: 0.28,
    highlightGain: 1.9,
    highlightThreshold: 0.5,
    chromatic: 0.22,
    maxRadius: 112,
    scale: 1.65,
  });

  const tidal = new BokehField3D({
    id: 'tidal-field',
    layout: 'tidal',
    slices: 10,
    pointsPerSlice: 22,
    zMin: -540,
    zMax: 340,
    emissive: 4.5,
    speed: 1.15,
  });

  const orbital = new BokehField3D({
    id: 'orbital-field',
    layout: 'orbital',
    slices: 8,
    pointsPerSlice: 14,
    zMin: -560,
    zMax: 240,
    emissive: 4.8,
    speed: 0.8,
    seed: 19,
    visible: false,
    opacity: 0,
  });

  const heroOrbital = new HtmlSurface({
    id: 'hero-orbital',
    width: 680,
    height: 240,
    x: 0,
    y: 0,
    z: 0,
    visible: false,
    opacity: 0,
    renderOrder: 15,
    html: '<div class="card"><span>ANALYTICAL 6-BLADE IRIS · ZERO STIPPLE</span><h1>Cinematic DoF</h1></div>',
    css: '.card{width:100%;height:100%;background:rgba(8,10,16,0.90);border:1.5px solid rgba(125,211,252,0.34);border-radius:26px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;font-family:-apple-system,Inter,sans-serif;color:#F8FAFC}span{font:700 17px ui-monospace,monospace;letter-spacing:.14em;color:#38BDF8}h1{margin:0;font-size:62px;letter-spacing:-.03em}',
  });

  const hudCluster = createTelemetryCluster({
    id: 'hud-cluster',
    preset: 'shader',
    accentColor: '#EF4444',
    count: 6,
    backZ: -440,
    frontZ: 280,
    includeForeground: true,
    opacity: 0.92,
  });
  hudCluster.group.visible.setInitial(false);
  hudCluster.group.opacity.setInitial(0);

  const heroHud = new HtmlSurface({
    id: 'hero-hud',
    width: 720,
    height: 260,
    x: 0,
    y: 0,
    z: 0,
    visible: false,
    opacity: 0,
    renderOrder: 15,
    html: '<div class="card"><span>3D TELEMETRY CLUSTER · WEBGPU</span><h1>Depth Layers</h1><p>Real foreground &amp; background parallax DoF</p></div>',
    css: '.card{width:100%;height:100%;background:rgba(7,8,12,0.92);border:1.5px solid rgba(239,68,68,0.42);border-radius:24px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;font-family:-apple-system,Inter,sans-serif;color:#F8FAFC}span{font:700 16px ui-monospace,monospace;letter-spacing:.15em;color:#EF4444}h1{margin:0;font-size:58px;letter-spacing:-.03em}p{margin:0;font-size:21px;color:#94A3B8}',
  });

  stage.add(tidal, orbital, heroOrbital, hudCluster.group, heroHud);

  stage.act(({ at, all }) => [
    at(0.0, all(
      stage.camera.focusDistance.fromTo(680, 1280, { duration: 3.9, ease: 'easeInOutSine' }),
      stage.camera.x.fromTo(-80, 80, { duration: 3.9, ease: 'easeInOutSine' }),
    )),
    at(4.0, all(
      tidal.visible.to(false, { duration: 0 }),
      orbital.visible.to(true, { duration: 0 }),
      orbital.opacity.to(1, { duration: 0 }),
      heroOrbital.visible.to(true, { duration: 0 }),
      heroOrbital.opacity.to(1, { duration: 0 }),
      stage.camera.bokehCurvature.to(0.06, { duration: 0 }),
      stage.camera.x.to(-90, { duration: 0 }),
      stage.camera.focusDistance.to(980, { duration: 0 }),
    )),
    at(4.02, all(
      stage.camera.x.to(90, { duration: 2.9, ease: 'easeInOutSine' }),
    )),
    at(5.35, stage.camera.focusDistance.fromTo(980, 1240, { duration: 1.55, ease: 'easeInOutCubic' })),
    at(7.0, all(
      orbital.visible.to(false, { duration: 0 }),
      heroOrbital.visible.to(false, { duration: 0 }),
      hudCluster.group.visible.to(true, { duration: 0 }),
      hudCluster.group.opacity.to(1, { duration: 0 }),
      heroHud.visible.to(true, { duration: 0 }),
      heroHud.opacity.to(1, { duration: 0 }),
      stage.camera.x.to(-180, { duration: 0 }),
      stage.camera.y.to(55, { duration: 0 }),
      stage.camera.focusDistance.to(980, { duration: 0 }),
      stage.camera.aperture.to(1.85, { duration: 0 }),
      stage.camera.bokehCurvature.to(0.32, { duration: 0 }),
    )),
    at(7.0, all(
      stage.camera.x.to(180, { duration: 3.0, ease: 'linear' }),
      stage.camera.y.to(-45, { duration: 3.0, ease: 'linear' }),
    )),
  ]);

  return { tidal, orbital, heroOrbital, heroHud };
}`,
  },
];

export function getV2TemplateById(id: string): V2Template | undefined {
  return V2_TEMPLATES.find((t) => t.id === id);
}

/**
 * Generates a self-contained React/Next.js `<BebouStage />` embed snippet for the active TypeScript scene.
 */
export function buildBebouStageEmbedSnippet(
  code: string,
  opts: { width?: number; height?: number; duration?: number; background?: string } = {}
): string {
  const width = opts.width ?? 1280;
  const height = opts.height ?? 720;
  const durationLine = opts.duration ? `\n      duration={${Number(opts.duration.toFixed(2))}}` : '';
  const bgLine = opts.background ? `\n      background="${opts.background}"` : '';
  const escapedCode = code.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
  return `'use client';

import { useEffect, useRef } from 'react';
import { compileLiveSceneTs, mountBebouStage } from 'bebou-motion';

const SCENE_CODE = \`${escapedCode}\`;

export function BebouStageEmbed() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const compiled = compileLiveSceneTs(SCENE_CODE);
    if (!compiled.ok) return;

    let disposed = false;
    let disposeFn: (() => void) | undefined;
    mountBebouStage(canvas, compiled.sceneFn, {
      width: ${width},
      height: ${height},${durationLine ? `\n      duration: ${Number(opts.duration!.toFixed(2))},` : ''}${bgLine ? `\n      background: '${opts.background}',` : ''}
      autoplay: true,
      loop: true,
      interactive: true,
      pauseWhenHidden: true,
    }).then((ctrl) => {
      if (disposed) ctrl.dispose();
      else disposeFn = () => ctrl.dispose();
    });

    return () => {
      disposed = true;
      disposeFn?.();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      width={${width}}
      height={${height}}
      style={{ width: '100%', aspectRatio: '${width} / ${height}', display: 'block' }}
    />
  );
}
`;
}
