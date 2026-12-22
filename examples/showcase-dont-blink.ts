import { EdgeGlowFrame, KineticWord, kineticSequence, LetterPortal, LiquidGlass3D, SpecScrollWall, spatialGlassLook, spring, Stage } from '../src/index.js';

export default function showcaseDontBlink(stage: Stage) {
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
}
