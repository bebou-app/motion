---
name: bebou-motion
description: Generate, preview in real time, inspect, and render 60/120 fps 3D programmatic motion-graphics videos in TypeScript (WebGPU + live hot-swap web preview + WebCodecs MP4) or Rust (native Apple Metal + multi-core CPU + VideoToolbox MP4) using bebou-motion. Covers local CLI rendering (`inspect`, `render`, `preview --open`, `extract-ref`, `compare`), raymarched 3D LiquidGlass3D, Cinema Bokeh, Flexbox/HTML UI, and all 6 Looks.
---

# Bebou Motion — Coding-Agent Video Generation Workflow (Rust & TypeScript)

Use `bebou-motion` to generate product launch reels, code walkthroughs, physics or technical explainers, 9:16 vertical shorts, and `0 KB` `<video>` interactive web heroes.

- **Two first-class targets in one repo:**
  - **TypeScript (`.ts`)** — WebGPU engine + **real-time 120 Hz web preview** (`bebou-motion preview scene.ts --open` or [motion.bebou.app](https://motion.bebou.app)) + local CLI MP4 export (WebCodecs).
  - **Rust (`.rs`)** — Pure-Rust native Apple Metal engine (`wgpu 24`, zero browser, zero DOM, zero Node.js) + `rayon` Flexbox UI + zero-copy Apple VideoToolbox H.264/HEVC MP4 export (`libx264` fallback on Linux).
- **API references:**
  - TypeScript API: [`references/api.md`](./references/api.md)
  - Rust DSL API: [`references/rust-api.md`](./references/rust-api.md)
  - Runnable examples: `examples/*.ts` and `examples/*.rs`

---

## 1. Choose Your Target

| Use case | Recommended target | Why |
|---|---|---|
| Live interactive web preview, tweak-on-save (`<15 ms` hot-swap), or `0 KB` `<video>` website embed | **TypeScript (`.ts`)** | Runs directly in the browser via `preview --open`, `motion.bebou.app`, or `<BebouStage />` / `mountBebouStage`. |
| Inline HTML/CSS cards (`HtmlSurface`) or browser `<video>` plates | **TypeScript (`.ts`)** | Zero-dependency DOM/SVG rasterizer and WebCodecs pipeline. |
| Fastest local MP4 rendering, zero browser / Node.js, native Apple Metal + VideoToolbox | **Rust (`.rs`)** | `1.5×–2.6×` faster renders, `11×` faster contact sheets (`~0.7 s`), compute-shader bokeh, and `IOSurface` zero-copy H.264/HEVC. |
| Pure-Rust programmatic scenes, Flexbox UI (`taffy` + `cosmic-text` + `resvg`), `.woff2`/`.woff` fonts | **Rust (`.rs`)** | Single static binary compiled natively with Cargo. |

Both targets share the same reactive `Stage` / `Prop<T>` / `act()` / `BeatGrid` concepts, 14 composable blocks, 6 Looks, and WGSL shaders so scenes translate 1:1.

---

## 2. Setup & CLI Commands

### TypeScript CLI (WebGPU + WebCodecs + Live Web Preview)

```bash
# Install into a project
npm install github:bebou-app/motion

# Or inside a cloned bebou-motion repository
npm ci && npm run build
```

Invoke via `npx bebou-motion <cmd>` (or `node cli/bebou-motion.mjs <cmd>` inside the repo). Requires Node.js `>= 22` and Chrome/Chromium for headless CLI `inspect` / `render`. `preview --open` opens your default browser directly.

### Rust CLI (Native Apple Metal + Multi-Core CPU)

```bash
# Inside a cloned bebou-motion repository
cargo build --release -p bebou-motion-cli

# Optional: install onto PATH
cargo install --path crates/bebou-motion-cli

# Verify GPU adapter, CPU threads, rustc, and ffmpeg encoders
bebou-motion doctor
```

---

## 3. Fast Agent Video Loop (Local CLI + Real-Time Web Preview)

1. **Optional — Analyze a reference video** (scene cuts, suggested act boundaries, timestamped contact sheet):
   ```bash
   # TypeScript or Rust CLI
   bebou-motion extract-ref reference.mp4 --frames 12 --out ref-sheet.png --json ref-cuts.json
   ```

2. **Author or scaffold a scene**:
   - **TypeScript (`scene.ts`)**: export `export default function (stage: Stage) { ... }`.
   - **Rust (`scene.rs`)**: run `bebou-motion init scene.rs` or expose `pub fn scene(s: &mut Stage) { ... }` with `use bebou_motion::prelude::*;` (add `fn main() -> anyhow::Result<()> { bebou_motion::run_scene("name", scene) }` if running via `cargo run --release --example`).

3. **Mandatory visual QA via contact sheet (`inspect`)**:
   ```bash
   # TypeScript (WebGPU)
   npx bebou-motion inspect scene.ts --frames 9 --cols 3 --out sheet.png

   # Rust (native Metal, ~0.7 s warm)
   bebou-motion inspect scene.rs --frames 9 --cols 3 --out sheet.png
   ```
   Open `sheet.png` and verify typography legibility, framing, DoF focus, contrast, and zero clipping or overlap before rendering. Re-run `inspect` after every layout or timing tweak.

4. **Real-time web preview (interactive tuning & live playback)**:
   - **Local hot-swap WebGPU page** (opens your browser automatically, shows play/pause, timeline scrubber, live timecode, FPS, automatic `16:9`/`9:16` aspect ratio, pointer interactivity, and `<15 ms` hot-swap on file save):
     ```bash
     npx bebou-motion preview scene.ts --port 4410 --open
     ```
     Pass `--width 1080 --height 1920` if you want to override the initial viewport before the scene calls `stage.setSize(...)`.
   - **Zero-install browser studio**: open [https://motion.bebou.app](https://motion.bebou.app) and paste the `.ts` scene to preview at 120 Hz, test Look overrides, and export MP4 directly in the browser.

5. **Local CLI render to MP4**:
   ```bash
   # TypeScript (WebGPU + WebCodecs H.264 MP4)
   npx bebou-motion render scene.ts --resolution 1080p --fps 60 --soundtrack track.mp3 --out clip.mp4

   # Rust (zero-copy Apple VideoToolbox H.264/HEVC, or --encoder x264)
   bebou-motion render scene.rs --resolution 1080p --fps 60 --soundtrack track.wav --out clip.mp4
   ```
   Both CLIs support `--from <sec> --to <sec>` slicing and custom `--width <px> --height <px>` (e.g. `--width 1080 --height 1920` or `1440×2560` for vertical `9:16`). The Rust CLI also supports `--resolution 2k`, `--encoder auto|videotoolbox|hevc|x264`, and `bebou-motion info scene.rs`.

6. **Optional — 3-pillar fidelity comparison against a reference MP4**:
   ```bash
   bebou-motion compare reference.mp4 clip.mp4 --sheet diff.png --bokeh-sheet bokeh.png --json report.json
   ```

---

## 4. Pacing (WPM Rule), Aspect Ratios & Rendering Integrity

- **Reading speed (~180–200 WPM):** hold readable text for `hold_sec >= max(1.2, words * 0.32 + 0.6)` after its reveal finishes.
  - Short headlines (3–6 words): **1.8–2.5 s** (except intentional beat-locked kinetic flashes via `kineticSequence` / `kinetic_sequence`).
  - Code or UI cards (10–20 words): **3.5–5.0 s**, guiding attention with `CodeStream` line spotlighting, `Cursor3D` / `MacroCursor`, or `camera.flyTo` / `camera.fly_to`.
- **Aspect ratios:**
  - Landscape `16:9`: `1920×1080` (`--resolution 1080p`) or `3840×2160` (`--resolution 4k`).
  - Vertical `9:16`: call `stage.setSize(1080, 1920)` (or `1440, 2560`) in the scene, or pass `--width` / `--height` to the CLI.
- **Volumetric 3D & transitions:** prefer raymarched `LiquidGlass3D` (`.flipTo()` / `.flip_to()`, `.reveal()`), beat-locked cuts (`stage.beats(bpm)`), `DitherWaveCard`, `MacroScreenLook` pulse glitch, and continuous 3D camera moves over flat dissolves.
- **UI Glass Panels (no thick double-border overhang):** reserve `LiquidGlass3DOptions::default()` (`depth: 88`, `bevel: 24`) for standalone 3D specimens/dies. Whenever backing a `UiCard` or `HtmlSurface` with raymarched glass, use **`LiquidGlass3D::ui_panel(w, h, r).wrap_front(card)`** (Rust) or **`LiquidGlass3D.uiPanel(w, h, r).wrapFront(card)`** (TypeScript) — thin flush optical glass (`width + 2`, `depth: 16`, `bevel: 5`, `cushion: 0.18`, `ior: 1.48`, UI auto-mounted at `z = depth * 0.5 + 1.0`) paired with a translucent card fill (`0.60–0.72`) and subtle `1 px` border so the bevel reads like crisp Apple Liquid Glass instead of a bulky plastic frame.
- **Rendering integrity (no low-res shortcuts):** keep lighting, glows, bokeh, and liquid glass as analytical WGSL shaders; keep foreground UI/text crisp vector, Flexbox, HTML/SVG, or analytical GPU geometry (driven by real 1D audio FFT when audio-reactive).

---

## 5. Syntax Rosetta Stone (TypeScript ↔ Rust)

| Concept | TypeScript (`.ts`) | Rust (`.rs`) |
|---|---|---|
| Entry point | `export default function (stage: Stage) { ... }` | `pub fn scene(s: &mut Stage) { ... }` |
| Size, FPS, duration, bg | `stage.setSize(1920, 1080); stage.background.setInitial('#030407');` | `*s = std::mem::take(s).size(1920, 1080).fps(60.0).duration_sec(6.0).bg("#030407");` |
| Look | `stage.look = spatialGlassLook({ bloomIntensity: 0.42 });` | `s.set_look(SpatialGlassLook::new().bloom_intensity(0.42))` |
| Beat grid | `const beat = stage.beats(128);` | `let beat = s.beats(128.0);` |
| Add node | `stage.add(card);` | `let card = s.add(card);` |
| Timeline block | `stage.act(({ at, all }) => [at(0, all(...))]);` | `s.act(\|a\| { a.at(0.0, \|g\| { g.run(...); }); });` |
| Tween & easing | `prop.fromTo(0, 1, { duration: 0.5, ease: 'easeOutCubic' })` | `prop.from_to(0.0, 1.0, 0.5.s().out_cubic())` |
| Spring preset | `{ ease: spring.gentle }` | `2.0.s().gentle()` or `Ease::Spring(Spring::gentle())` |
| Camera bokeh | `stage.camera.setBokeh({ blades: 6, bladeCurvature: 1.0 });` | `s.camera.set_bokeh(CameraBokeh::cinema().blades(6).curvature(1.0));` |
| UI card | `new HtmlSurface({ width: 720, height: 260, html, css })` | `UiCard::new(ui::col()...).size(720.0, 260.0)` |
| Raymarched slab | `new LiquidGlass3D({ material: 'liquid', ... })` | `LiquidGlass3D::new(LiquidGlass3DOptions { material: LiquidGlassMaterial::Liquid, ..Default::default() })` |
| Flip morph | `slab.flipTo({ width: 980, material: 'obsidian', turns: 0.5 }, { duration: beat.dur(2), ease: spring.gentle })` | `slab.flip_to(LiquidGlassFlipTarget { width: Some(980.0), material: Some(LiquidGlassMaterial::Obsidian), turns: Some(0.5), ..Default::default() }, beat.dur(2.0).s().gentle())` |

---

## 6. Copy-Pasteable TypeScript Patterns

### Pattern TS-1: Beat-Synced `LiquidGlass3D` + `flipTo()` + Cinema Bokeh

Preview live with `npx bebou-motion preview scene.ts --open` or render with `npx bebou-motion render scene.ts --resolution 1080p --out clip.mp4`.

```ts
import {
  BokehField3D,
  LiquidGlass3D,
  Stage,
  spatialGlassLook,
  spring,
} from 'bebou-motion';

export default function (stage: Stage) {
  const beat = stage.beats(128);
  stage.setSize(1920, 1080);
  stage.background.setInitial('#09090B');
  stage.look = spatialGlassLook({
    bloomIntensity: 0.36,
    bloomThreshold: 1.05,
    edgeChromatic: 0.06,
  });

  stage.camera.fov.setInitial(40);
  stage.camera.z.setInitial(980);
  stage.camera.focusDistance.setInitial(980);
  stage.camera.aperture.setInitial(2.2);
  stage.camera.setBokeh({ blades: 6, bladeCurvature: 0.25, maxRadius: 96 });

  const bokeh = new BokehField3D({
    id: 'bg-bokeh',
    layout: 'tidal',
    slices: 8,
    pointsPerSlice: 16,
    emissive: 4.0,
  });

  const slab = new LiquidGlass3D({
    material: 'liquid',
    kicker: 'BEBOU MOTION',
    title: 'WebGPU',
    subtitle: 'Raymarched 3D Liquid Glass',
    width: 540,
    height: 540,
    depth: 96,
    bevel: 24,
    z: 40,
    opacity: 0,
  });

  stage.add(bokeh, slab);

  stage.act(({ all }) => [
    beat.on(0, all(
      slab.reveal({ duration: beat.dur(1.5), fromRotY: -24, fromZ: -80 }),
      stage.camera.focusDistance.fromTo(760, 1040, { duration: beat.dur(3.5), ease: 'easeInOutSine' }),
    )),
    beat.on(4, slab.flipTo({
      width: 980,
      height: 400,
      depth: 56,
      material: 'obsidian',
      kicker: 'OPEN SOURCE',
      title: 'motion.bebou.app',
      subtitle: 'Live 120 Hz WebGPU preview & MP4 export',
      turns: 0.5,
    }, { duration: beat.dur(2.5), ease: spring.gentle })),
  ]);

  return { bokeh, slab };
}
```

### Pattern TS-2: UI Walkthrough (`Window3D` + `CodeStream` + `Cursor3D`) & Live `0 KB` Embed

```ts
import {
  CodeStream,
  Cursor3D,
  Group3D,
  Stage,
  Window3D,
  mountBebouStage,
  spatialGlassLook,
  spring,
} from 'bebou-motion';

export default function interactiveDemo(stage: Stage) {
  stage.background.setInitial('#F5F5F7');
  stage.look = spatialGlassLook({ bloomIntensity: 0.24, rimSpecular: 0.5 });

  const rig = new Group3D({ id: 'rig' });
  const win = new Window3D({
    id: 'editor',
    title: 'scene.ts',
    chrome: 'macos',
    theme: 'light',
    width: 920,
    height: 520,
  });
  const code = new CodeStream({
    code: 'export default (stage: Stage) => {\n  stage.look = spatialGlassLook();\n  stage.add(new LiquidGlass3D({ material: "liquid" }));\n};',
    language: 'ts',
    theme: 'light',
    width: 870,
    height: 360,
    y: -24,
    fontSize: 22,
  });
  const cursor = new Cursor3D({ id: 'cursor', x: -240, y: -120, z: 40 });

  win.add(code);
  rig.add(win, cursor);
  stage.add(rig);

  // Live pointer tilt (zero React re-renders; off-screen auto-paused by IntersectionObserver)
  stage.onFrame(() => {
    const px = (stage.pointer.x.value - 0.5) * 2;
    const py = (stage.pointer.y.value - 0.5) * 2;
    rig.rotY.springTo(px * 12, spring.snappy);
    rig.rotX.springTo(-py * 8, spring.snappy);
  });

  stage.act(({ at, all }) => [
    at(0, all(
      code.stream({ duration: 2.2 }),
      cursor.moveTo(win, { offsetX: 140, offsetY: -20, duration: 1.2 }),
    )),
    at(2.4, cursor.click(win, { offsetX: 140, offsetY: -20 })),
  ]);

  return { rig, win, code, cursor };
}

export async function mountHero(container: HTMLElement) {
  return mountBebouStage(container, interactiveDemo, {
    width: 1280,
    height: 720,
    fps: 120,
    interactive: true,
    pauseWhenHidden: true,
  });
}
```

---

## 7. Copy-Pasteable Rust Patterns

### Pattern RS-1: Cinema Bokeh + Native Flexbox `UiCard`

Inspect with `bebou-motion inspect scene.rs --frames 9 --out sheet.png` and render with `bebou-motion render scene.rs --resolution 1080p --fps 60 --out clip.mp4`.

```rust
use bebou_motion::prelude::*;

pub fn scene(s: &mut Stage) {
    *s = std::mem::take(s)
        .size(1920, 1080)
        .fps(60.0)
        .duration_sec(6.0)
        .bg("#030407")
        .set_look(SpatialGlassLook::new().bloom(0.14, 1.15, 0.75).edge_chromatic(0.05));

    s.camera
        .set_fov(40.0)
        .set_pos(0.0, 0.0, 980.0)
        .set_focus_distance(980.0)
        .set_aperture(2.2)
        .set_bokeh(CameraBokeh::cinema().blades(6).curvature(0.22).max_radius(96.0));

    let bokeh = s.add(BokehField3D::new(BokehField3DOptions {
        layout: BokehFieldLayout::Tidal,
        slices: 8,
        points_per_slice: 16,
        emissive: 4.0,
        ..Default::default()
    }));

    let card = s.add(
        UiCard::new(
            ui::col()
                .full_size()
                .center()
                .gap(12.0)
                .bg(Color::rgba(8, 10, 16, 0.92))
                .border(1.5, Color::rgba(56, 189, 248, 0.36))
                .radius(24.0)
                .children([
                    ui::mono("RUST + APPLE METAL")
                        .size(16.0)
                        .bold()
                        .tracking_em(0.14)
                        .color("#38BDF8"),
                    ui::display("Zero Browser.")
                        .size(60.0)
                        .bold()
                        .tracking_em(-0.03)
                        .color("#F8FAFC"),
                ]),
        )
        .size(720.0, 260.0)
        .render_order(15),
    );

    let cam = s.camera.clone();
    s.act(|a| {
        a.at(0.0, |g| {
            g.run(cam.focus_distance.from_to(720.0, 1180.0, 5.8.s().in_out_sine()));
            g.run(cam.x.from_to(-90.0, 90.0, 5.8.s().in_out_sine()));
            g.run(card.opacity.from_to(0.0, 1.0, 0.5.s().out_cubic()));
        });
    });
    let _ = bokeh;
}
```

### Pattern RS-2: Beat-Synced Raymarched `LiquidGlass3D` + `flip_to()`

```rust
use bebou_motion::prelude::*;

pub fn scene(s: &mut Stage) {
    let beat = s.beats(128.0);
    *s = std::mem::take(s)
        .size(1920, 1080)
        .fps(60.0)
        .bg("#09090B")
        .set_look(SpatialGlassLook::new().bloom_intensity(0.42));

    let slab = s.add(LiquidGlass3D::new(LiquidGlass3DOptions {
        material: LiquidGlassMaterial::Liquid,
        kicker: Some("BEBOU MOTION".into()),
        title: Some("Metal".into()),
        subtitle: Some("Raymarched 3D Liquid Glass".into()),
        width: 540.0,
        height: 540.0,
        depth: 96.0,
        ..Default::default()
    }));

    s.act(|a| {
        a.run(beat.on(0.0, slab.reveal(LiquidGlassRevealOptions::default())));
        a.run(beat.on(
            4.0,
            slab.flip_to(
                LiquidGlassFlipTarget {
                    width: Some(980.0),
                    height: Some(400.0),
                    depth: Some(56.0),
                    material: Some(LiquidGlassMaterial::Obsidian),
                    title: Some("motion.bebou.app".into()),
                    turns: Some(0.5),
                    ..Default::default()
                },
                beat.dur(2.0).s().gentle(),
            ),
        ));
    });
}
```

---

## 8. Available Primitives & References

- **Nodes:** `UiCard` (Rust Flexbox via `taffy`) / `HtmlSurface` (TS HTML/CSS), `Window3D`, `CodeStream`, `Terminal3D`, `Cursor3D`, `VideoPlate`, `AudioOrb3D` (real 1D FFT bands), `AmbientVfx` (`Fire`/`Smoke`/`Embers`/`Spores`/`Aura`/`Snow`/`Rain`), custom procedural 2D canvas nodes.
- **Blocks (14):** `LiquidGlass3D` (14 materials, 3 optics modes), `DitherWaveCard`, `LightRibbon3D`, `BokehField3D`, `TelemetryConsole3D` + cluster, `MacroCursor`, `KineticWord` + sequence, `LetterPortal`, `EdgeGlowFrame`, `ProductCard3D`, `SpecScrollWall`, `CommandPalette3D`, `MetricCounter`, `PaperBackdrop`/`PaperStickman`/`PaperCard`/`PaperCaption`.
- **Looks (6):** `SpatialGlassLook` / `spatialGlassLook`, `MacroScreenLook` / `macroScreenLook`, `DitherLook` / `ditherLook`, `AsciiLook` / `asciiLook`, `HalftoneLook` / `halftoneLook`, `PixelLook` / `pixelLook` (+ CRT).
- **Full API references:** [`references/api.md`](./references/api.md) (TypeScript) · [`references/rust-api.md`](./references/rust-api.md) (Rust).
- **Reference examples:** `examples/` (`showcase-cinematic-bokeh.ts` / `showcase_cinematic_bokeh.rs`, `showcase-dont-blink.ts` / `showcase_dont_blink.rs`, `showcase-glass-materials.ts` / `showcase_glass_materials.rs`, `showcase-dither-waves.ts` / `showcase_dither_waves.rs`, `showcase-gothic-castle.ts` / `showcase_gothic_castle.rs`, `showcase-audio-orb.ts` / `showcase_audio_orb.rs`, `showcase_paper_cutout.rs`, `three-act-demo.ts` / `three_act_demo.rs`).
