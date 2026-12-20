---
name: bebou-motion
description: Author, inspect, and render high-performance 60/120fps 3D programmatic motion graphics in pure Rust + native Apple Metal (`wgpu`) using `bebou-motion` (strongly-typed Rust scene DSL, reactive `Stage`/`Prop<T>`/`act()` scene graph, `BeatGrid`, native Flexbox UI via `taffy`+`cosmic-text`+`tiny-skia`+`resvg`, raymarched 3D `LiquidGlass3D`, Compute-Shader Cinema Bokeh, all 6 Looks, and zero-copy Apple VideoToolbox MP4 export — zero browser).
---

# Bebou Motion (Rust Native Metal) — Coding-Agent Workflow

Use `bebou-motion` whenever you need a product launch reel, code walkthrough, physics explainer, macro OLED engineering clip, or 9:16 vertical short — rendered **100% natively on Apple Metal + multi-core CPU with zero browser, zero DOM, and zero Node.js**.

- **Spec-as-code in Rust**: author a clean `.rs` scene exposing `pub fn scene(s: &mut Stage)` (using `use bebou_motion::prelude::*;`), inspect a sub-second Metal contact sheet PNG (`~0.5–0.8s`), and export zero-copy hardware H.264/HEVC VideoToolbox MP4s.
- **CLI binary**: `~/Code/bebou-app/motion/target/release/bebou-motion` (build once with `cargo build --release -p bebou-motion-cli` in `~/Code/bebou-app/motion`).

## Fast Agent Iteration Loop

1. **Optional — Analyze a reference video** (extracts scene cuts, suggested act boundaries, and a timestamped contact sheet):
   ```bash
   bebou-motion extract-ref reference.mp4 --frames 12 --out ref-sheet.png --json ref-cuts.json
   ```
2. **Scaffold or author a Rust scene (`scene.rs`)**:
   ```bash
   bebou-motion init scene.rs
   ```
   A minimal spec only needs `use bebou_motion::prelude::*;` and `pub fn scene(s: &mut Stage) { ... }`. (If you also want `cargo run --release --example`, add `fn main() -> anyhow::Result<()> { bebou_motion::run_scene("name", scene) }`.)
3. **Inspect visually before rendering** (mandatory — generates a timestamped Metal contact sheet PNG in `<1s` warm):
   ```bash
   bebou-motion inspect scene.rs --frames 9 --cols 3 --out sheet.png
   ```
   Open `sheet.png` via `read_file` and verify typography legibility, framing, DoF focus, contrast, and zero clipping/overlap. Iterate on `scene.rs` until every tile is clean.
4. **Render final hardware MP4** (zero-copy `CVPixelBuffer` → Apple `VideoToolbox` H.264/HEVC on macOS, or `--encoder x264`; optional `--from`/`--to` slice and `--soundtrack` AAC mux + real FFT reactivity):
   ```bash
   bebou-motion render scene.rs --resolution 1080p --fps 60 --soundtrack track.wav --out clip.mp4
   ```
   For native 9:16 2K vertical Shorts, set `s.size(1440, 2560)` (or pass `--width 1440 --height 2560`).
5. **Optional — 3-pillar fidelity comparison against a reference MP4**:
   ```bash
   bebou-motion compare reference.mp4 clip.mp4 --sheet diff.png --bokeh-sheet bokeh.png --json report.json
   ```

## Human Reading-Speed Pacing (WPM Rule) & Motion Taste

Never flash text faster than a human can read it:

- **Target ~180–200 WPM** (`~0.32s` per word) plus **`0.6s`** of visual settle time after reveal animations finish:
  `hold_sec >= (words as f64 * 0.32 + 0.6).max(1.2)`.
- Headlines (3–6 words): hold **1.8–2.5 s** fully readable before cutting (except beat-locked kinetic flashes via `kinetic_sequence`).
- Code / UI cards (10–20 words): hold **3.5–5.0 s** and guide attention with `CodeStream::focus_lines`, `Cursor3D` / `MacroCursor`, or `s.camera.fly_to(...)`.
- **Volumetric 3D & transitions**: prefer raymarched `LiquidGlass3D` (14 curated/legacy materials, `.flip_to()`, `.reveal()`), beat-locked cuts (`s.beats(bpm)`), `DitherWaveCard`, `MacroScreenLook::pulse_glitch()`, and continuous 3D camera moves over flat dissolves.
- **No low-res shortcuts**: all glows, bokeh, lighting, and glass must remain analytical WGSL shaders; all UI/text must be native vector/Flexbox/SVG (`ui::*` / `Canvas2D`).

## Core Rust DSL Patterns

### Pattern 1: Ergonomic Timing, Flexbox UI & Cinema Bokeh

```rust
use bebou_motion::prelude::*;

pub fn scene(s: &mut Stage) {
    s.size(1920, 1080).fps(60.0).duration_sec(6.0).bg("#030407");
    s.set_look(SpatialGlassLook::new().bloom(0.14, 1.15, 0.75).edge_chromatic(0.05));
    s.camera
        .set_fov(40.0)
        .set_pos(0.0, 0.0, 980.0)
        .set_aperture(2.2)
        .set_bokeh(CameraBokeh::cinema().blades(6).curvature(0.22).max_radius(96.0));

    let bokeh = s.add(BokehField3D::tidal());
    let card = s.add(
        UiCard::new(
            720.0,
            260.0,
            ui::col()
                .full_size()
                .center()
                .gap(12.0)
                .bg(Color::rgba(8, 10, 16, 0.92))
                .border(1.5, Color::rgba(56, 189, 248, 0.36))
                .radius(24.0)
                .children([
                    ui::mono("RUST + APPLE METAL").size(16.0).bold().tracking_em(0.14).color("#38BDF8"),
                    ui::display("Zero Browser.").size(60.0).bold().tracking_em(-0.03).color("#F8FAFC"),
                ]),
        )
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

### Pattern 2: Beat-Synced Raymarched `LiquidGlass3D` + `flip_to()`

```rust
use bebou_motion::prelude::*;

pub fn scene(s: &mut Stage) {
    let beat = s.beats(128.0);
    s.bg("#09090B");
    s.set_look(SpatialGlassLook::new().bloom_intensity(0.42));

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
        a.run(beat.on(4.0, slab.flip_to(
            LiquidGlassFlipTarget {
                width: Some(980.0),
                height: Some(400.0),
                material: Some(LiquidGlassMaterial::Obsidian),
                title: Some("bebou.app".into()),
                turns: 0.5,
                ..Default::default()
            },
            beat.dur(2.0).s().ease(Spring::gentle()),
        )));
    });
}
```

## Available Primitives Summary

- **Nodes (`nodes`)**: `UiCard` (static or dynamic `UiNode` via `taffy`), `Window3D`, `CodeStream` (Rust/TS/JS/WGSL/TOML/Diff), `Terminal3D`, `Cursor3D`, `VideoPlate` (native `ffmpeg` decoder), `AudioOrb3D` (real FFT bands), `AmbientVfx` (`Fire`/`Smoke`/`Embers`/`Spores`/`Aura`/`Snow`/`Rain`), `Node3D::custom(w, h, |canvas, t| ...)`.
- **Blocks (`blocks`)**: `LiquidGlass3D` (14 materials, 3 optics modes), `DitherWaveCard`, `LightRibbon3D` (`Silk`/`Flare`/`Aurora`), `BokehField3D` (`Tidal`/`Orbital`/`Afterglow`), `TelemetryConsole3D` + `create_telemetry_cluster`, `MacroCursor`, `KineticWord` + `kinetic_sequence`, `LetterPortal`, `EdgeGlowFrame`, `ProductCard3D` (`Silicon`/`Bento`/`Glass`), `SpecScrollWall`, `CommandPalette3D`, `MetricCounter`, `PaperBackdrop`/`PaperStickman`/`PaperCard`/`PaperCaption`.
- **Looks (`looks`)**: `SpatialGlassLook`, `MacroScreenLook` (+ `pulse_glitch`), `DitherLook`, `AsciiLook`, `HalftoneLook`, `PixelLook` (+ Sony PVM CRT).
- **Fonts**: System fonts (SF Pro, SF Mono, Menlo, etc.) plus native `.ttf`, `.otf`, `.ttc`, `.woff`, and `.woff2` (`wuff`) via `register_font_file` / `register_font_dir`.
- **Reference examples**: See `~/Code/bebou-app/motion/examples/` (`showcase_cinematic_bokeh.rs`, `semver_is_dead_macro.rs`, `showcase_dont_blink.rs`, `showcase_glass_materials.rs`, `showcase_dither_waves.rs`, `showcase_gothic_castle.rs`, `showcase_audio_orb.rs`, `showcase_paper_cutout.rs`, `three_act_demo.rs`).
