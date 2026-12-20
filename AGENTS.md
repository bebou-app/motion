# Notes for agents

Open-source native Rust programmatic 3D motion-graphics engine and spec-as-code CLI (`bebou-motion`): pure Rust scene DSL, native Apple Metal (`wgpu 24`) WGSL shaders, 5-pass Analytical Multi-Scale Cinema Bokeh, multi-core `rayon` 2D/Flexbox UI & typography (`tiny-skia` + `cosmic-text` + `taffy` + `resvg`), and hardware VideoToolbox H.264/HEVC MP4 export. Zero browser, zero DOM, zero Node.js.

- English only across all code, docs, tests, scene examples, and commit messages.

## Check command

- `cargo test --workspace && cargo build --release --workspace --examples`

## Changelog

- Maintain `CHANGELOG.md` (Keep a Changelog format) with an `## [Unreleased]` section updated in the same change for every user-facing feature, DSL/shader addition, notable fix, or measured performance/fidelity improvement.

## Rendering integrity (no low-resolution shortcuts)

- Never use low-resolution raster/grid shortcuts (such as baking reference frames into textures or upscaling coarse bitmaps) to inflate visual-similarity scores when recreating a video.
- All lighting, glows, flares, bokeh, and liquid glass must use mathematically smooth analytical WGSL shaders with proper dithering so they stay banding-free and crisp at 720p, 1080p, 2K, and 4K.
- All foreground graphics, typography, UI cards, waveforms, and 3D audio orbs must use crisp vector/Flexbox/SVG/analytical GPU geometry driven by explicit animation curves and (when audio-reactive) real 1D audio FFT spectra.
