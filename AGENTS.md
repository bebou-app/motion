# Notes for agents

Open-source programmatic 3D motion-graphics engine (`bebou-motion`) with two targets in one repo:
- **Live WebGPU Studio & TypeScript SDK (`src/`, `web/`, `examples/*.ts`)**: powers `https://motion.bebou.app` (live hot-swap editor, `<BebouStage />` embeds, display-fitted mobile 60 FPS WebGPU scaling, and WebCodecs MP4 export).
- **Native Rust Apple Metal engine & spec-as-code CLI (`crates/`, `examples/*.rs`)**: pure Rust scene DSL, `wgpu 24` Metal WGSL shaders, compute-shader Cinema Bokeh, `rayon` Flexbox UI, and zero-copy VideoToolbox MP4 export.

- English only across all code, docs, tests, scene examples, and commit messages.

## Check command

- Rust: `cargo test --workspace && cargo build --release --workspace --examples`
- TypeScript / Web: `npm run ci && (cd web && npm run ci)`

## Changelog

- Maintain `CHANGELOG.md` (Keep a Changelog format) with an `## [Unreleased]` section updated in the same change for every user-facing feature, DSL/shader addition, notable fix, or measured performance/fidelity improvement.

## Rendering integrity (no low-resolution shortcuts)

- Never use low-resolution raster/grid shortcuts (such as baking reference frames into textures or upscaling coarse bitmaps) to inflate visual-similarity scores when recreating a video.
- All lighting, glows, flares, bokeh, and liquid glass must use mathematically smooth analytical WGSL shaders with proper dithering so they stay banding-free and crisp at 720p, 1080p, 2K, and 4K.
- All foreground graphics, typography, UI cards, waveforms, and 3D audio orbs must use crisp vector/Flexbox/SVG/analytical GPU geometry driven by explicit animation curves and (when audio-reactive) real 1D audio FFT spectra.
