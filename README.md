# bebou-motion

**TypeScript + WebGPU 3D motion engine for coding agents & live 120Hz web embeds. Zero React scaffold, zero FFmpeg, zero `<video>` tags.**

Live studio & interactive WebGPU playground: **[motion.bebou.app](https://motion.bebou.app)**

## Quickstart (25 lines of TypeScript)

```ts
import { Group3D, HtmlSurface, Stage, spatialGlassLook, spring } from 'bebou-motion';

export default function heroDemo(stage: Stage) {
  stage.background.setInitial('#F5F5F7');
  stage.look = spatialGlassLook({ bloomIntensity: 0.3, edgeChromatic: 0.14 });

  const rig = new Group3D({ id: 'hero-rig' });
  const card = new HtmlSurface({
    id: 'hero-card',
    width: 720,
    height: 400,
    html: `<div class="c"><span>BEBOU MOTION v2</span><h1>Motion from TypeScript.</h1></div>`,
    css: `.c{width:100%;height:100%;background:#18181B;color:#FFF;border-radius:24px;padding:48px;display:flex;flex-direction:column;justify-content:center;gap:12px;font-family:-apple-system,Inter,sans-serif}span{font:700 12px ui-monospace,monospace;color:#FFD23F;letter-spacing:.08em}h1{margin:0;font-size:52px;letter-spacing:-.03em}`,
  });

  rig.add(card);
  stage.add(rig);

  stage.act(({ chain, all }) => {
    chain(
      all(
        stage.camera.flyTo({ x: -100, y: 30, z: 920, lookAt: card }, { ease: spring.snappy }),
        rig.rotY.fromTo(-16, 8, { duration: 1.6, ease: spring.gentle }),
      ),
      stage.camera.orbitAround(card, { yaw: 18, pitch: 6, distance: 840, duration: 2.0, ease: 'easeInOutCubic' }),
    );
  });
}
```

## CLI Workflow

```bash
# Sub-second WebGPU contact sheet PNG (for visual QA & coding-agent loops)
npx bebou-motion inspect scene.ts --frames 9 --cols 3 --out sheet.png

# Live 120Hz hot-swap preview in Chrome (preserves playhead & GPUDevice on save)
npx bebou-motion preview scene.ts --port 4410

# Hardware WebGPU + WebCodecs H.264 MP4 export (720p / 1080p / 4k + optional soundtrack)
npx bebou-motion render scene.ts --resolution 4k --fps 60 --from 0 --to 8 --soundtrack track.mp3 --out launch-4k.mp4

# Analyze a reference video into scene cuts, suggested acts, and a timestamped contact sheet
npx bebou-motion extract-ref reference.mp4 --frames 12 --out ref-sheet.png --json ref-cuts.json

# Quantitative 3-pillar fidelity benchmark against a reference MP4
npx bebou-motion compare target.mp4 candidate.mp4 --fps 12 --sheet diff.png --json report.json
```

## Live `0 KB` `<video>` Replacement Embed

Replace heavy hero `<video>` loops with a live 120 Hz WebGPU `<canvas>` that responds to pointer/scroll and pauses at `0%` GPU when scrolled off-screen:

```ts
import { mountBebouStage } from 'bebou-motion';
import heroDemo from './hero-demo.js';

// Vanilla / framework-free mount (or wrap in a thin <BebouStage scene={heroDemo} /> component)
const controller = await mountBebouStage(document.getElementById('hero')!, heroDemo, {
  width: 1280,
  height: 720,
  fps: 120,
  autoplay: true,
  loop: true,
  interactive: true,
  pauseWhenHidden: true,
});

// Sub-15ms live hot-swap without recreating the GPUDevice or losing playhead time
controller.hotSwap(heroDemo);
```

## Architecture & Features

| Area | Capabilities |
|---|---|
| **Reactive 3D Scene Graph & Beats** | `Stage`, `Group3D`, `Node3D`, `Prop<T>` (`to`, `fromTo`, `springTo`), deterministic `stage.act(({ at, chain, all, stagger }))`, BPM beat grid (`stage.beats(bpm)` with `on`/`dur`/`bar`/`pulse`), layout helpers (`row`, `stack`, `alignTo`), and live `stage.onFrame` + `stage.pointer` / `stage.scroll`. |
| **3D Camera & Raymarched Liquid Glass** | `Camera3D` (`flyTo`, `orbitAround`, `flyThrough`, `shake`), true 4×4 WebGPU perspective matrices, raymarched 3D `LiquidGlass3D` slabs (`liquidGlass`, `frostedCrystal`, `obsidianGlass`, `titaniumGlass`, Snell chromatic RGB refraction, `.reveal()`, and `.flipTo()`), focal-plane DoF with 20-tap Vogel bokeh, per-vertex velocity motion blur, analytical studio floor, and Linear `rgba16float` HDR + AgX/ACES tone-mapping. |
| **Composable Motion Blocks & Living UI** | `KineticWord` + `kineticSequence`, `LetterPortal` (`dive()`), `EdgeGlowFrame`, `ProductCard3D`, `SpecScrollWall`, `CommandPalette3D`, `MetricCounter`, plus `VideoPlate` (zero-copy video upload), `Window3D` (`popOut`/`popIn`), `CodeStream`, `Terminal3D`, `Cursor3D`, `AudioOrb3D`, and `HtmlSurface` (HiDPI LRU-cached HTML/CSS). |
| **5 WebGPU Looks** | `spatialGlassLook`, `ditherLook` (`bayer2`/`bayer4`/`bayer8`/`blueNoise`), `asciiLook` (Sobel edge-aligned glyphs), `halftoneLook` (rotated AA dot-matrix), and `pixelLook` (integer virtual-res + optional Sony PVM CRT). Every Look supports smooth `look.mix` peels and per-node `stylize: false` opt-out. |
| **Audio & Export** | `Soundtrack` / `loadSoundtrack` (deterministic 120 Hz 1D FFT `rms`/`bass`/`mid`/`high` envelopes + sample-accurate `[from, to]` AAC muxing) and `exportStageToMp4` (WebCodecs + Mediabunny faststart H.264 MP4). |
| **Sub-15ms Live Compiler** | `compileLiveSceneTs` strips TypeScript syntax in `<5 ms` with zero bundler dependencies, powering instant CLI inspection, `preview` hot-swap, and in-browser Studio live coding. |

## Coding-Agent Skill

Install the official skill for Claude Code, Cursor, Codex, or Antigravity:

```bash
npx skills add bebou-app/motion
```

- Skill playbook: [`skills/bebou-motion/SKILL.md`](./skills/bebou-motion/SKILL.md)
- API reference: [`skills/bebou-motion/references/api.md`](./skills/bebou-motion/references/api.md)

## Development

```bash
npm install
npm run ci   # tsc --noEmit && vitest run && npm run build
```

- Release history: [`CHANGELOG.md`](./CHANGELOG.md)
- License: **MIT**
