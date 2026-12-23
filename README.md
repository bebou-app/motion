# bebou-motion

**Programmatic 3D motion graphics — live in the browser (`motion.bebou.app`) and natively on Apple Metal in pure Rust.**

- **Live WebGPU Studio & TypeScript SDK (`src/`, `web/`)**: write TypeScript scenes with `~1 ms` live hot-swap, `<BebouStage />` zero-video embeds, display-fitted mobile 60 FPS WebGPU scaling (hardware scissor culling, batched refraction copies, mobile raymarch tier, dynamic resolution scaling), all 6 HDR/stylized Looks, and client-side WebCodecs MP4 export at **[motion.bebou.app](https://motion.bebou.app)**.
- **Native Rust Apple Metal Engine & CLI (`crates/`)**: strongly-typed Rust scene DSL (`bebou_motion::prelude::*`), `wgpu 24` Metal Shading Language, `var<workgroup>` Compute-Shader Multi-Scale Cinema Bokeh, `rayon` Flexbox UI (`taffy` + `tiny-skia` + `cosmic-text` + `resvg`), and zero-copy Apple VideoToolbox H.264/HEVC MP4 export — zero browser, zero DOM, zero Node.js.

## Highlights

- **Spec-as-code Rust DSL (`bebou_motion::prelude::*`)**: typed timing (`3.9.s().in_out_sine()`, `250.ms()`, `Spring::snappy()`, `stage.beats(128.0)`), reactive `Prop<T>` with OKLab color interpolation and dual deterministic/live springs, scoped `stage.act(|a| { ... })` timeline builder, and native Flexbox UI (`ui::col`, `ui::row`, `ui::rich_line`, `ui::svg`) powered by `taffy` + `tiny-skia` + `cosmic-text` + `resvg`.
- **Native Apple Metal GPU (`wgpu 24`)**: all 23 WGSL shaders compiled directly to Metal Shading Language (`Rgba16Float` linear HDR stage, hardware scissor-culled `LiquidGlass3D` raymarching with 14 materials + 5-band Cauchy dispersion, `DitherWaveCard`, `LightRibbon3D`, **`var<workgroup>` Compute-Shader Multi-Scale Cinema Bokeh** with unified `L1..L4` pyramid + workgroup-uniform `16×16` tile culling, inline perspective OLED RGB phosphor subpixels, and all 6 Looks: `SpatialGlass`, `MacroScreen`, `Dither`, `Ascii`, `Halftone`, `Pixel` + Sony PVM CRT).
- **Zero-copy Apple VideoToolbox + multi-core pipeline**: `rayon` parallel dirty-surface rasterization + dirty-hash GPU texture caching + pure-Rust `.woff2`/`.woff` fonts (`wuff`) + overlapped 3-slot `out_textures` ring blitted directly on Metal into `IOSurface`-backed `CVPixelBuffer`s → `AVAssetWriter` hardware H.264/HEVC VideoToolbox (zero CPU pixel copy, zero Unix pipe; `libx264` fallback on non-macOS) with stream-copy AAC soundtrack muxing and Parseval radix-2 FFT audio reactivity.
- **Full CLI toolkit (`bebou-motion`)**: `render <spec.rs>`, `inspect <spec.rs>` (sub-second contact sheet PNG), `info <spec.rs>`, `extract-ref <video.mp4>`, `compare <target.mp4> <candidate.mp4>` (3-pillar Appearance + Optics/Bokeh + Animation benchmark), `init <spec.rs>`, and `doctor`.

## Coding-Agent Skill

Install the official skill for Antigravity, Claude Code, Codex, and Cursor:

```bash
npx skills add bebou-app/motion
```

The skill ([`skills/bebou-motion/SKILL.md`](skills/bebou-motion/SKILL.md)) documents both **Rust** (native Metal) and **TypeScript** (WebGPU) syntaxes side by side, covering local CLI rendering (`inspect`, `render`, `extract-ref`, `compare`) and real-time web preview (`preview --open` and [motion.bebou.app](https://motion.bebou.app)).

## Quickstart

```bash
# Build the native CLI
cargo build --release -p bebou-motion-cli

# Verify Metal GPU, CPU cores, and VideoToolbox encoders
./target/release/bebou-motion doctor

# Scaffold a new Rust video spec
./target/release/bebou-motion init my_video.rs

# Sub-second Metal contact sheet inspection
./target/release/bebou-motion inspect my_video.rs --frames 9 --out sheet.png

# Export 1080p60 hardware VideoToolbox MP4
./target/release/bebou-motion render my_video.rs --resolution 1080p --fps 60 --out clip.mp4
```

### Example: Rust Video Spec (`examples/showcase_cinematic_bokeh.rs` excerpt)

```rust
use bebou_motion::prelude::*;

pub fn scene(s: &mut Stage) {
    s.size(1920, 1080).fps(60.0).duration_sec(10.0).bg("#030407");
    s.set_look(SpatialGlassLook::new().bloom(0.14, 1.15, 0.75).edge_chromatic(0.05));
    s.camera
        .set_fov(40.0)
        .set_pos(0.0, 0.0, 980.0)
        .set_aperture(2.6)
        .set_bokeh(CameraBokeh::cinema().blades(6).curvature(1.0).max_radius(112.0));

    let hero = s.add(
        UiCard::new(
            680.0,
            240.0,
            ui::col()
                .full_size()
                .center()
                .gap(12.0)
                .bg(Color::rgba(8, 10, 16, 0.90))
                .border(1.5, Color::rgba(125, 211, 252, 0.34))
                .radius(26.0)
                .children([
                    ui::mono("ANALYTICAL 6-BLADE IRIS · ZERO STIPPLE").size(17.0).bold().color("#38BDF8"),
                    ui::display("Cinematic DoF").size(62.0).bold().color("#F8FAFC"),
                ]),
        )
        .render_order(15),
    );

    let cam = s.camera.clone();
    s.act(|a| {
        a.at(0.0, |g| {
            g.run(cam.focus_distance.from_to(680.0, 1280.0, 3.9.s().in_out_sine()));
            g.run(hero.opacity.from_to(0.0, 1.0, 0.5.s().out_cubic()));
        });
    });
}
```

## Benchmarks (Apple M4, 10-core CPU + 10-core Metal GPU, 1920×1080 @ 60fps)

Measured head-to-head on the exact same Apple M4 Mac comparing the legacy TypeScript/Chrome WebGPU/WebCodecs CLI (`main`) against the pure Rust native Metal + multi-core engine (`rewrite`):

| Workload (1080p60) | Legacy TS + Chrome WebGPU | Rust Native Metal + Multi-Core | Wall Speedup | 3-Pillar Fidelity vs TS |
|---|---:|---:|---:|---:|
| `inspect` `showcase_cinematic_bokeh` (9 tiles) | 8.22 s | **0.72 s** (479 ms Metal) | **11.4×** | Visual parity |
| `render` `showcase_cinematic_bokeh` (10.0s, 600f) | 31.79 s (19.4 fps) | **17.21 s (35.4 fps)** | **1.85×** | **94.70%** (SSIM 0.961) |
| `render` `showcase_dont_blink` (12.2s, 732f) | 5.89 s (144.0 fps) | **3.77 s (208.0 fps)** | **1.56×** | **84.72%** (Easing 99.92%) |
| `render` `showcase_glass_materials` (19.35s, 1161f) | 81.09 s (14.5 fps) | **30.55 s (39.2 fps)** | **2.65×** | **96.10%** (Color 99.15%) |
| `render` `semver_is_dead_macro` (34.0s, 2040f + AAC) | 94.21 s (22.4 fps) | **40.54 s (51.8 fps)** | **2.32×** | **88.85%** (Color 98.41%) |

## Web Studio & TypeScript SDK (`src/`, `web/`)

```bash
# Typecheck, build dist/, and run all TS tests
npm ci && npm run ci

# Open a live 120 Hz hot-swap WebGPU preview in your browser
npx bebou-motion preview examples/showcase-cinematic-bokeh.ts --open

# Build & verify motion.bebou.app (Next.js static export on Cloudflare Workers)
cd web && npm ci && npm run ci
```

## Workspace Layout

- `src/` & `test/` — TypeScript WebGPU 3D engine, live compiler (`compileLiveSceneTs`), `<BebouStage />` embed runtime, WebCodecs MP4 exporter, and Vitest suite.
- `web/` — `motion.bebou.app` Next.js static export Studio (13 live templates, Look overrides, FPS/resolution HUD) and multi-page `/docs`.
- `skills/bebou-motion/` — Public coding-agent skill (`SKILL.md`, TypeScript `references/api.md`, Rust `references/rust-api.md`) for local CLI rendering and real-time web preview.
- `crates/bebou-motion/` — Core Rust library (`math`, `units`, `reactive`, `beats`, `stage`, `camera3d`, `bokeh`, `soundtrack`, `canvas`, `pixel_font`, `ui`, `looks`, `nodes`, `blocks`, `gpu`, `encoder`, `video_io`, `runner`) + 25 WGSL shaders in `shaders/`.
- `crates/bebou-motion-cli/` — Standalone `bebou-motion` spec-as-code CLI binary.
- `examples/` — Both Rust (`.rs`) and TypeScript (`.ts`) showcase specs covering every node, block, and look.

## License

MIT
