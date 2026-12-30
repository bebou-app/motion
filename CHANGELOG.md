# Changelog

All notable changes to `bebou-motion` are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), using semantic versioning.

## [Unreleased]

### Added (`LiquidGlass3D` UI Panel Preset — Rust & TypeScript)
- **Flush Apple Liquid Glass UI Panel Preset (`crates/bebou-motion/src/blocks/liquid_glass_3d.rs`, `src/blocks/liquidGlass3d.ts`, `skills/bebou-motion/`)**:
  - Added `LiquidGlass3DOptions::ui_panel(w, h, corner_radius)` / `LiquidGlass3D::ui_panel(w, h, corner_radius)` + `front_face_z()` + `wrap_front(node)` in Rust and matching `LiquidGlass3D.uiPanelOptions` / `LiquidGlass3D.uiPanel` + `frontFaceZ()` + `wrapFront(node)` in TypeScript (`width + 2`, `depth: 16`, `bevel: 5`, `cushion: 0.18`, `ior: 1.48`, front surface mounted flush at `z = depth * 0.5 + 1.0`) so UI glass cards render with thin natural bevels and zero double-frame overhang while keeping `default()` intact for thick 3D specimens/dies.
  - Updated `skills/bebou-motion/{SKILL.md,references/rust-api.md,references/api.md}` and added Metal GPU visual + TypeScript unit tests (`+2` tests).

### Added & Fixed (Optical Shadow/Bokeh Fixes & 271-Test Rust Visual Verification Suite)
- **Automatic `SurfaceBleed` on `UiCard` (`crates/bebou-motion/src/{stage,ui,canvas,nodes/ui_card,gpu/mod}.rs`)**:
  - Added symmetric `SurfaceBleed` (`compute_ui_bleed`, capped at `192 px`) so `UiCard` drop shadows and glows automatically expand the rasterized canvas and 3D quad without clipping at card edges or leaving hard square corner triangles, while preserving exact logical `width`/`height` for `row`/`stack`/`align_to` layout and `StudioFloor` shadow projection.
  - Fixed `Canvas2D::draw_drop_shadow_rounded_rect` `pad_px` underflow (`box_r * 3 + 2`), `GpuStage3D` both-axis `max_texture_dimension_2d` clamping, `StandardQuad` GPU texture cache `(tex_w, tex_h)` reallocation check, and `1 px` thin surface padding.
- **Cinema Bokeh & Special-Node Optical Fixes (`shaders/bokeh_coc_special.wgsl`, `shaders/bokeh_*.wgsl`, `shaders/liquid_glass_3d.wgsl`, `shaders/{tonemap,look_spatial_glass,look_macro_screen}.wgsl`, `crates/bebou-motion/src/{bokeh,gpu/mod,gpu/pipelines,blocks/liquid_glass_3d}.rs`)**:
  - Added dedicated `bokeh_coc_special.wgsl` (`vs_coc_glass`/`fs_coc_glass` + `vs_coc_dither_wave`/`fs_coc_dither_wave`) and wired `LiquidGlass3D` + `DitherWaveCard` into the CoC pass and `compute_active_coc_bounds`, eliminating white bokeh halo bleed around in-focus glass slabs and enabling real depth-of-field blur on out-of-focus slabs.
  - Raised `bokeh_coc.wgsl` soft-shadow discard gate (`sampleA < 0.65 || texA < 0.08`), occluded far-field bokeh behind in-focus foreground surfaces (`farTotal * (1 - sharpCov)`), and fixed partial-coverage energy conservation (`centerHdr * sharpCov`) in `bokeh_composite_compute.wgsl` & `bokeh_composite.wgsl`, eliminating bright halo rings, edge spikes, and background bokeh bleeding over foreground headlines/cards.
  - Fixed `LiquidGlass3D` outer grazing-bevel `1 px` dashed/stippled line in `OpticsMode::Raytrace`/`Pathtrace` (`56`-step sphere trace with `0.03` hit threshold synced to `bokeh_coc_special.wgsl`, tighter `traceInsideSlab` entry/step, and a `C1`-continuous grazing silhouette envelope cross-fading the outermost tangent skirt into analytical normal refraction while preserving full 5-band Cauchy dispersion and TIR caustics across the bevel interior).
  - Fixed `Rgba16Float` `f16` `+Inf`/`NaN` overflow clamping (`<= 60000.0`) in bokeh pyramid/composite and tone-mapping shaders, preserved non-black `stageBg` (`b9`) behind near-field bokeh fringes on light backgrounds, propagated parent `Group3D` `world_opacity` to `LiquidGlass3D`, preserved `stylize(false)` special GPU nodes under stylized Looks, and snapped `visible = true` in `LiquidGlass3D::reveal()`.
- **271-Test Non-Brittle Rust Visual Verification Suite (`crates/bebou-motion/tests/visual_suite.rs` + `visual_suite/*.rs`)**:
  - Added **271** mathematical visual invariant tests (`+78` pure-CPU `Canvas2D`/`UiCard`/block tests running in `0.55 s` on CI `--skip metal`, plus `+193` pooled Apple Metal GPU tests running in `~10 s` locally via `OnceLock` shared `Arc<StagePipelines>` and `GpuFrameOracle` RGBA8 + HDR f32 + CoC f32 readback), with automatic diagnostic failure PNG dumps to `target/visual-test-failures/`.

### Added (Dual-Syntax Coding-Agent Skill & Live Preview Polish)
- **Unified Rust & TypeScript video skill (`skills/bebou-motion/`)**: rewritten `SKILL.md` and added `references/rust-api.md` alongside updated `references/api.md`, covering both TypeScript (WebGPU + live real-time browser preview + WebCodecs MP4) and Rust (native Apple Metal + multi-core CPU + VideoToolbox MP4), syntax Rosetta Stone, verified copy-pasteable patterns for both targets, and `npx skills add bebou-app/motion` setup in `README.md`.
- **Live web preview `--open` & dynamic aspect ratio (`cli/bebou-motion.mjs`, `src/embed.ts`)**: added `--open`, `--width`, and `--height` flags to `bebou-motion preview` (auto-opens the default browser cross-platform, Light Mode toolbar with live timecode, auto portrait/landscape `aspectRatio` framing), and synced `mountBebouStage` logical dimensions whenever a scene calls `stage.setSize(...)` on mount or across `hotSwap`.
- **Rust prelude ergonomics (`crates/bebou-motion`)**: re-exported `BokehField3DOptions` and `DitherWaveCardOptions` from `blocks` and `bebou_motion::prelude`.

### Added & Fixed (Restored Live Web Studio + 60 FPS Mobile WebGPU)
- **Dual-target repository (`crates/` Rust native Metal + `src/`/`web/` TypeScript WebGPU Studio)**: restored `src/`, `web/`, `test/`, `cli/`, `examples/*.ts`, and `.github/workflows/deploy.yml` alongside the pure-Rust native Metal workspace so `motion.bebou.app` stays continuously tested and deployed on Cloudflare Workers.
- **Mobile 60 FPS WebGPU Optimizations (`src/embed.ts`, `src/gpuStage3d.ts`, `src/blocks/liquidGlass3d.ts`)**:
  - Added display-fitted backing resolution (`computeDisplayFittedScale`) so compact mobile viewports render at `480–960px` wide (capped `1.5×` DPR) instead of oversampled `2560×1440` HDR buffers, plus live Dynamic Resolution Scaling (DRS) during playback (`1.0 → 0.85 → 0.72 → 0.65`, floor `420px`) while keeping deterministic `exportStageToMp4()` at full target resolution.
  - Added hardware scissor rects (`computeGlassScissorRect`) and off-screen culling for `LiquidGlass3D` slabs plus non-overlapping `refractTex` batching (`rectsOverlap`), cutting 4-up glass grids from 4 render-pass flushes and 4 full-frame VRAM copies down to 1.
  - Added a mobile shader fast path in `LIQUID_GLASS_3D_WGSL` (`400` B / `100`-float uniforms with `quality.x = mobileTier`): `24/14` raymarch steps (vs `40/24`), max `2` internal TIR bounces, 3-band white-preserving RGB dispersion, 8-tap frost blur, and `pathtrace` max `3` samples.
  - Capped mobile texture DPR (`1.5×`) and `maxTextureDim` (`1536px`), kept `AsciiLook`/`DitherLook`/`HalftoneLook` cell sizes resolution-invariant, skipped empty 5-pass Bokeh work, added touch `pointerdown`/`pointerup`/`pointercancel` tilt, throttled Studio React UI updates to `100ms`, and displayed live backing resolution in the `?fps=1` HUD.
- **Updated Studio & Docs (`motion.bebou.app`)**: added the `Cinematic Bokeh 3D` template (`13` live templates total), `Macro OLED` (`macroScreenLook`) Look override, and updated `/docs/shaders` & `/docs/reference` for all 6 Looks, 10 curated `LiquidGlass3D` materials + `opticsMode`, `BokehField3D`, `TelemetryConsole3D`, `MacroCursor`, and mobile scaling.

### Changed (Pure Rust Native Metal Rewrite — `rewrite` branch)
- **Complete pure-Rust library (`crates/bebou-motion`) and standalone spec-as-code CLI (`crates/bebou-motion-cli`), abandoning web/browser/DOM/Node.js completely**:
  - **Ergonomic Rust DSL (`bebou_motion::prelude::*`)**: typed timing (`3.9.s().in_out_sine()`, `250.ms()`, `Spring::snappy()`, `stage.beats(128.0)`), reactive `Prop<T>` with Ottosson OKLab color interpolation and dual deterministic/live springs, scoped `stage.act(|a| { ... })` two-pass timeline compiler, and native Flexbox UI (`ui::col`, `ui::row`, `ui::rich_line`, `ui::svg`, `bg_radial_auras`) powered by `taffy` + `tiny-skia` + `cosmic-text` + `resvg`.
  - **100% Feature Parity across all Nodes, Blocks, and Looks**: ported `Window3D`, `CodeStream`, `Terminal3D`, `Cursor3D`, `VideoPlate` (native `ffmpeg` decoder), `UiCard`, `AudioOrb3D`, `AmbientVfx`, `LiquidGlass3D` (all 14 materials, 3 optics modes, 5-band Cauchy dispersion, `flip_to`/`reveal`), `DitherWaveCard`, `LightRibbon3D`, `BokehField3D`, `TelemetryConsole3D` + cluster, `MacroCursor`, `KineticWord` + `kinetic_sequence`, `LetterPortal`, `EdgeGlowFrame`, `ProductCard3D`, `SpecScrollWall`, `CommandPalette3D`, `MetricCounter`, `PaperBackdrop`/`PaperStickman`/`PaperCard`/`PaperCaption`, 56-glyph 7×7 `pixel_font`, Parseval radix-2 FFT `Soundtrack`, and all 6 Looks (`SpatialGlass`, `MacroScreen`, `Dither`, `Ascii`, `Halftone`, `Pixel` + Sony PVM CRT).
  - **Native Apple Metal GPU (`wgpu 24`) + Multi-Core Performance Optimizations**: all 23 WGSL shaders compiled directly to Metal Shading Language, `rayon` parallel dirty-surface rasterization with dirty-hash GPU texture caching, zero-copy `into_straight_rgba`, pure-Rust `.woff2`/`.woff` font decoding (`wuff`), hardware GPU scissor rects for `LiquidGlass3D`, **`var<workgroup>` Metal Compute-Shader Cinema Bokeh** (`bokeh_pyramid_compute.wgsl`, `bokeh_gather_compute.wgsl`, `bokeh_composite_compute.wgsl` with unified single-read `L1..L4` + `16×16` tile mask and workgroup-uniform SIMD culling), sparse analytical `BokehField3D` + SDF `EdgeGlowFrame` `direct_rgba` fast paths, and **Zero-Copy `IOSurface`/`CVPixelBuffer` → Apple `VideoToolbox` (`AVAssetWriter`)** overlapped 3-slot `out_textures` ring with async Metal blit & serial `encodeQueue` (plus `libx264` fallback and lossless stream-copy AAC soundtrack muxing).
  - **Standalone CLI (`bebou-motion`)**: `render <spec.rs>`, `inspect <spec.rs>`, `info <spec.rs>`, `extract-ref <video.mp4>`, `compare <target.mp4> <candidate.mp4>` (3-pillar Appearance + Optics/Bokeh + Animation), `init <spec.rs>`, and `doctor`.
  - **Apple M4 Benchmarks & 3-Pillar Fidelity (Rust Native Metal vs Legacy Chrome WebGPU, 1080p60)**:
    - `inspect` (`showcase_cinematic_bokeh`, 9 tiles): **0.72 s** vs 8.22 s (**11.4× faster**).
    - `showcase_cinematic_bokeh` (10.0s, 600f): **17.21 s / 35.4 fps** vs 31.79 s / 19.4 fps (**1.85× faster**; **94.70%** 3-pillar fidelity, SSIM 0.961).
    - `showcase_dont_blink` (12.2s, 732f): **3.77 s / 208.0 fps** vs 5.89 s / 144.0 fps (**1.56× faster**; **84.72%** 3-pillar fidelity, Easing 99.92%).
    - `showcase_glass_materials` (19.35s, 1161f): **30.55 s / 39.2 fps** vs 81.09 s / 14.5 fps (**2.65× faster**; **96.10%** 3-pillar fidelity, Color 99.15%).
    - `semver_is_dead_macro` (34.0s, 2040f + AAC): **40.54 s / 51.8 fps** vs 94.21 s / 22.4 fps (**2.32× faster**; **88.85%** 3-pillar fidelity, Color 98.41%).

### Added
- **Analytical Multi-Scale Cell-Pyramid Cinema Bokeh Engine (`src/bokeh.ts`, `Camera3D.setBokeh()`, `Camera3D.bokehCurvature`, `src/gpuStage3d.ts`)**:
  - Upgraded the WebGPU bokeh pipeline from fixed-radius 96-tap Vogel gather to a **5-pass Analytical Multi-Scale Luminance-Weighted Cell-Pyramid Bokeh** (`STAGE3D_COC_WGSL` thin-lens signed CoC -> `BOKEH_CELLS_WGSL` packed `L1..L5` luminance-centroid & spatial-variance MRT atlas for near/far layers -> half-res `BOKEH_GATHER_WGSL` coarse `L3..L5` -> full-res `BOKEH_COMPOSITE_WGSL` fine `L0..L2` + energy-conserving premultiplied `Far -> Sharp -> Near` composite).
  - Delivers completely stipple-free, shimmer-free circular, curved-blade polygonal (`3..12` blades via area-preserving bisection iris solver), and anamorphic oval bokeh discs up to `160–240 px` at `19–23 fps` full `1080p60` WebGPU export (`0 ms` overhead when `aperture <= 0`), plus animated `stage.camera.bokehCurvature` (`1.0` wide-open circle -> `0.06` crisp polygon) and configurable `rotation`, `anamorphic`, `catsEye`, `rim`, `highlightGain`, `highlightThreshold`, `chromatic` (LoCA), `maxRadius`, and `scale`.
- **Out-of-Focus 3D Telemetry HUD & Cinematic Bokeh Field Blocks (`src/blocks/telemetryConsole3d.ts`, `src/blocks/bokehField3d.ts`, `examples/showcase-cinematic-bokeh.ts`)**:
  - Added `TelemetryConsole3D` (`preset: 'rust' | 'shader' | 'system'`, streaming monospace logs, reactive accent indicator bars, live signal equalizer, technical crosshairs `+`) and `createTelemetryCluster()` for `@pxlpshr`-style out-of-focus 3D dark-room telemetry consoles with real depth parallax and bokeh.
  - Added `BokehField3D` (`layout: 'tidal' | 'orbital' | 'afterglow'`) depth-stratified 3D HDR light-point field generator and `examples/showcase-cinematic-bokeh.ts` (10s 3-act showcase covering Tidal circular bokeh, Orbital 6-blade hexagonal bokeh, and 3D Telemetry HUD depth layers).
- **Macro OLED Cinema Look (`macroScreenLook`), Perspective 3D OLED Subpixel Matrix (`Node3D.oled`), & `MacroCursor` (`src/looks/macroScreen.ts`, `src/blocks/macroCursor.ts`, `src/gpuStage3d.ts`)**:
  - Added `MacroScreenLook` (`macroScreenLook`) with reactive `glitch` + `pulseGlitch()` horizontal multi-band slit-scan & chromatic RGB tear transitions, subtle living `ambientTear` micro-jitters, contiguous 3-ring Gaussian optical halation (zero ghosting on thin text), tight-step anamorphic lens streak, radial macro lens chromatic aberration, dark-room spotlight vignette, and IGN 35mm film grain.
  - Added optional `oled?: { enabled, intensity, pitch }` on `Node3D` evaluated directly in `STAGE3D_QUAD_WGSL` with uniform `dpdx`/`dpdy` Nyquist anti-aliasing and optical DoF bokeh attenuation (`exp(-cocPx * 0.22)`), rendering true perspective-locked RGB OLED phosphor triads in focus that melt smoothly into creamy bokeh out of focus.
  - Added `MacroCursor` composable 3D glowing pointer block with `oledMatrix` enabled by default, animatable `fillOpacity` (frosted outline at extreme macro close-up to solid cursor on pullback), and tactile `clickDip()`.
- **Stop-Motion Paper Cut-Out Primitives (`src/blocks/paperCutout.ts`) & Native Vertical Stage Sizing (`Stage.setSize`, CLI `--width`/`--height`)**:
  - Added composable Canvas2D/WebGPU stop-motion cutout blocks (`PaperBackdrop`, `PaperStickman`, `PaperCard`, `PaperCaption`) plus deterministic helpers (`posterizeTime`, `boilFrame`, `paperNoise01`, `traceScissorPolygon`, `drawHighlighterStroke`): boiling `8 fps` tactile paper/chalkboard grain with animated diagonal window-shadow gobos, 6-piece articulated cutout puppets with per-limb cream scissor borders, inter-piece drop shadows, and discrete expression swaps (`neutral`, `happy`, `wince`, `shock`, `sweat`, `relieved`, `idea`, `shiver`), Polaroid diagram cards with masking tape, two-pass directional elevation shadows for stacked cards (plus animated landing elevation in `.slapIn()`), custom illustration slots, and unboxed keyword-highlighted captions.
  - Added `stage.setSize(width, height)` and CLI `--width`/`--height` flags for native `9:16` (`1080×1920`) vertical `.ts` scenes.
- **Physical 3D Multi-Bounce Snell Raytracing, 5-Band Cauchy Spectral Dispersion & GGX Path-Tracing (`LiquidGlass3D` in `src/blocks/liquidGlass3d.ts`, `src/gpuStage3d.ts`)**:
  - Upgraded `LIQUID_GLASS_3D_WGSL` (`384` B / `96`-float uniforms preserving existing offsets `0..75`, adding `cushion` in `optics2.w`, `optics3`, and `VP`) with true 2-surface + multi-bounce Total Internal Reflection (`1..4` bounces) 3D Snell volume tracing (`traceInsideSlab` 24-step SDF interior march + 3-step binary refinement, `traceSlabRay` exact Schlick Fresnel exit & `u.VP` backdrop reprojection with `studioGlassEnv` grazing guard), real optical path-length Beer-Lambert edge absorption, and exact white-preserving 5-band Cauchy spectral dispersion.
  - Added three `opticsMode` solvers (`'fast'`, `'raytrace'` default for curated presets, `'pathtrace'` stochastic R2 + static IGN GGX microfacet path tracer) plus `pathSamples` (`1..12`), `rayBounces` (`1..4`), `refractDistance` (`20..1200`), and `cushion` (`0..1`) convex Liquid Glass dome controls.
- **10 Curated Raymarched 3D Glass & Metal Materials (`LiquidGlass3D` in `src/blocks/liquidGlass3d.ts`, `src/gpuStage3d.ts`)**:
  - Expanded `LiquidGlass3D` with 10 studio-calibrated raymarched WebGPU material presets (`clear`, `frosted`, `liquid`, `satin`, `smoked`, `amber`, `pearl`, `obsidian`, `chrome`, `aluminium`) exported via `LIQUID_GLASS_MATERIAL_PRESETS` alongside the 4 backwards-compatible legacy presets (`liquidGlass`, `frostedCrystal`, `obsidianGlass`, `titaniumGlass`).
  - Upgraded `LIQUID_GLASS_3D_WGSL` (`304` B uniforms with `optics2`) to a 16-tap IGN-jittered Vogel frost blur, highlight-safe linear-space backdrop `saturation`, `tintStrength`, warm honey-amber Beer-Lambert transmission, diagonal `145°` opalescent `pearl`, steep `165°` glossy `obsidian`, 100% opaque view-dependent 5-band cylindrical horizon `chrome`, and anisotropic vertical hairline brushed `aluminium`.
  - Added clean `'specimen'` (bottom-edge monospace label + index) and `'none'` face layouts, double-sided un-mirrored front/back label projection for seamless `180°` half-turn `flipTo({ material, layout, indexLabel, theme })` swaps, reactive `materialIndex: Prop<number>`, Canvas 2D fallback parity, and `examples/showcase-glass-materials.ts` (`19.355s` / `124 BPM`, 1080p60 rendered at `86.9 fps` WebGPU).
- **WebGPU `DitherWaveCard` & `LightRibbon3D` Motion Blocks (`src/blocks/ditherWaveCard.ts`, `src/blocks/lightRibbon3d.ts`, `src/gpuStage3d.ts`)**:
  - `DitherWaveCard`: 3D-transformable dual-face HiDPI HTML/CSS card (`beforeHtml`/`afterHtml`, async `prepare()` pre-rasterization with bounded LRU caches) running `DITHER_WAVE_CARD_WGSL` directly in `GpuStage3D` with exact SDF rounded-rect clipping, modulo-2 ping-pong sweep (`0 -> 1` and `1 -> 2`), arched directional/radial wave fronts, spatial ripple + RGB chromatic fringe separation, 4×4 Bayer circular iridescent Linear HDR dot-matrix halftones, border-hugging trailing rim sparkle, `wave()`/`waveTo()` helpers, and Canvas 2D fallback.
  - `LightRibbon3D`: 100% analytical, IGN-dithered (`±0.5/255`) banding-free `LIGHT_RIBBON_3D_WGSL` volumetric backdrop (`silk`, `flare`, `aurora`) with reactive `phase`, `intensity`, `twist`, and `spread` props, continuous `speed` auto-drift, and Canvas 2D gradient fallback.

### Fixed
- **CLI & WebGPU Media Polish (`src/nodes/videoPlate.ts`, `src/nodes/audioOrb3d.ts`, `src/stageExporter.ts`, `src/blocks/edgeGlowFrame.ts`, `cli/bebou-motion.mjs`)**:
  - `VideoPlate.prepare(t)` now waits for initial `loadeddata`/`canplay` readiness before seeking and confirms `readyState >= 2` after seek, paired with HTTP `Range` (`206 Partial Content`) serving in `cli/bebou-motion.mjs` `/assets/` for zero-black-frame deterministic `.mp4` embedding.
  - `exportStageToMp4()` now attaches CLI/export `--soundtrack` decoded audio to `stage.useSoundtrack()` automatically so `AudioOrb3D` and FFT-reactive scenes respond to real 1D audio bands during offline MP4 renders.
  - Widened `AudioOrb3D` default quad bounds (`radius * 4.8`) to eliminate outer radial halo clipping, and softened `EdgeGlowFrame` multi-pass feathering.

### Removed
- **Heavy 150k GPU Particle-Morph Engine (`ParticleMorphField`, `node.morphTo()`, `GpuParticlesEngine`, `type: 'gpuParticles'`)**: deleted `src/nodes/particleMorph.ts`, `src/gpuParticlesEngine.ts`, `src/gpuParticlesSampler.ts`, `src/gpuParticlesFallback2d.ts`, and their tests (~6.4k lines / ~200 KB removed) in favor of true volumetric raymarched `LiquidGlass3D` (`.flipTo()` / `.reveal()`), crisp beat-locked cuts (`stage.beats(bpm)`), and continuous 3D camera choreography. Lightweight ambient Canvas2D VFX (`type: 'particles'` for `fire`, `smoke`, `embers`, `spores`, `aura`, `snow`, `rain`) remain intact.

### Added
- **True WebGPU Raymarched 3D Liquid Glass & Frosted Crystal Hardware Slab (`src/blocks/liquidGlass3d.ts`, `src/stage.ts`, `src/gpuStage3d.ts`)**:
  - `LiquidGlass3D` (`liquidGlass`, `frostedCrystal`, `obsidianGlass`, `titaniumGlass`) with reactive `depth`, `ior`, `frost`, and `dispersion` props, `reveal()` spring choreography, and 100% transparent etched front-face Canvas2D artwork (`labelTex` + `morphTo()` sampling + Canvas 2D fallback).
  - Analytical raymarched `LIQUID_GLASS_3D_WGSL` shader (`sdLiquidSlab`, tetrahedron SDF normal, 40-step sphere trace, Snell chromatic RGB refraction with 12-tap Vogel frosted center blur via `textureSampleLevel`, 3-point PBR studio highlights, iridescent Fresnel rim) integrated into `GpuStage3D` with live `hdrTex -> refractTex` snapshot passes and exact 4×4 cofactor `mat4Invert()`.
- **Beat-Sync Grid (`src/beats.ts`) & 7 High-Taste Composable Motion Blocks (`src/blocks/`)**:
  - `BeatGrid` / `createBeatGrid(bpm, opts)` / `stage.beats(bpm, opts)`: deterministic BPM scheduling (`at`, `dur`, `bar`, `range`, `on`, `sequence`) and subdivision-aware exponential `pulse(t)` envelopes.
  - 7 crisp HiDPI Canvas2D `Node3D` blocks exported from `src/index.ts` and injected into `compileLiveSceneTs` scope: `KineticWord` + `kineticSequence`, `LetterPortal` (`dive()`), `EdgeGlowFrame` (`ignite()` / `extinguish()`), `ProductCard3D` (`silicon` / `bento` / `glass` + `reveal()`), `SpecScrollWall` (`scroll()`), `CommandPalette3D` (`typeQuery()` / `search()` / `select()`), and `MetricCounter` (`count()`).
- **Analytical 3D Audio-Reactive Orb (`AudioOrb3D`) & 5 Flagship TypeScript Showcases (`src/nodes/audioOrb3d.ts`, `examples/showcase-*.ts`)**:
  - `AudioOrb3D`: crisp HiDPI analytical 3D spherical-harmonic ribbon & orbiting bokeh pearl sphere driven by real 1D audio FFT bands (`rms`, `bass`, `mid`, `high`) from an explicit or parent-`Stage` `SoundtrackHandle` (with deterministic 124 BPM musical pulse fallback), reactive `energy`/`spinSpeed` props, Fresnel rim, and `bloomBoost`-ready radial halo.
  - 5 standalone TypeScript showcase scenes (`examples/showcase-audio-orb.ts`, `examples/showcase-gothic-castle.ts`, `examples/showcase-3d-product-launch.ts`, `examples/showcase-dither-ascii-brand.ts`, `examples/showcase-pixel-crt-trailer.ts`) covering `spatialGlassLook`, 240p `pixelLook` + Sony PVM CRT 4-plane gothic 2.5D parallax, `Window3D`/`CodeStream`/`Terminal3D`/`Cursor3D`, `ditherLook` `mix` `1 -> 0` peel with `stylize: false` HDR overlay, and 120k GPU particle `morphTo`.
- **CLI TypeScript Scene Runner, Reference-Video Analyzer (`extract-ref`), Rewritten v2 Skill & Public `README.md` (`cli/bebou-motion.mjs`, `cli/extract-ref.mjs`, `skills/bebou-motion/`, `README.md`)**:
  - `cli/extract-ref.mjs`: `ffprobe` + `ffmpeg` (`select='gt(scene,0.18)'`) scene-cut detector, timestamped contact sheet PNG renderer, and `ref-cuts.json` manifest generator (`buildRefCutsManifest`) with suggested act boundaries and actionable error messages when `ffmpeg`/`ffprobe` is missing.
  - `cli/bebou-motion.mjs`: native `.ts`/`.js`/`.mjs` v2 scene support in `inspect` (sub-second timestamped WebGPU contact sheet via `compileLiveSceneTs` + `GpuStage3D`), `render` (hardware WebGPU + WebCodecs MP4 via `exportStageToMp4` with optional `--soundtrack` AAC muxing), and `preview` (120 Hz live `mountBebouStage` + `controller.hotSwap()`), with strict WebGPU `uncapturederror` fail-fast and `extract-ref` dispatch.
  - `skills/bebou-motion/SKILL.md` & `skills/bebou-motion/references/api.md`: rewritten for v2 TypeScript workflows, 3 copy-pasteable patterns (3D Spatial Glass screen-capture launch, `ditherLook` peel + `stylize: false` badge + 150k particle morph, interactive `0 KB` `<video>` landing-page hero), WPM reading-speed pacing rules, and full v2 API reference.
  - `README.md`: overhauled for v2 with 25-line TypeScript quickstart, CLI reference, `mountBebouStage` embed snippet, and feature table.
- **Live `<15ms` TypeScript Runtime, `<BebouStage />` Embed SDK & v2 Stage MP4 Exporter (`src/liveTs.ts`, `src/embed.ts`, `src/stageExporter.ts`)**:
  - `stripTypeScript()` & `compileLiveSceneTs()`: zero-dependency single-pass TypeScript stripper & module evaluator (`<2 ms` compile time, preserves strings, template literals, regexes, ternaries, comparisons, and line numbers) for instant browser hot-swapping.
  - `mountBebouStage(target, sceneFn, opts)`: framework-free 0-KB `<video>` embed runtime with shared singleton `GPUDevice`, `ResizeObserver` HiDPI fit, `IntersectionObserver` off-screen GPU pause (`0%` idle GPU), normalized `stage.pointer` (`x`, `y`, `active`) & `stage.scroll` signals + `stage.onFrame()`, zero-teardown `hotSwap()` preserving playhead `t` and live springs (`advanceTime` + `renderNow`), `AbortSignal` cleanup, and graceful Canvas 2D fallback.
  - `exportStageToMp4(stage, opts)`: deterministic v2 `Stage` -> `GpuStage3D` -> Mediabunny WebCodecs H.264 MP4 exporter with time-range slicing (`from`/`to`) and automatic `ParticleMorphField.deterministic` locking.
- **Signature Art-Directed WebGPU Looks (`src/looks/`) & `GpuStage3D` Look Post-Pipeline**:
  - `spatialGlassLook()` (`src/looks/spatialGlass.ts`): physically grounded frosted glass (`ior`, `roughness`, `rimSpecular`, `tint`), resolution-adaptive Dual-Kawase HDR bloom (`bloomIntensity`, `bloomThreshold`, `bloomRadius`), radial edge chromatic dispersion, horizontal anamorphic streak, and midtone-preserving AgX/ACES tone-mapping.
  - `ditherLook()` (`src/looks/dither.ts`): resolution-locked ordered Bayer 2×2 / 4×4 / 8×8 and spatial blue-noise dithering with curated 2–4 color palettes (`mac1bit`, `risograph`, `blueprint`, `eink`, `amber`, `editorial`) and animatable `look.mix` `1 -> 0` peel.
  - `asciiLook()` & `halftoneLook()` (`src/looks/glyph.ts`): procedural 5×7 bitmap ASCII glyphs with 3×3 Sobel directional edge-switching (`/`, `\`, `|`, `-`) and rotated anti-aliased print halftone screens, both supporting `stylize: false` unshaded overlay nodes composited cleanly on top.
  - `pixelLook()` (`src/looks/pixel.ts`): genuine pre-projected low-resolution virtual framebuffer (`virtualHeight` `180p`–`360p`), 1-texel silhouette outlines, authentic Rec.709 luminance-mapped phosphor/LCD palettes (`amberP3`, `greenP1`, `gameboy`, `pico8`, `snes`), and optional post-upscale Sony PVM CRT aperture grille + scanlines + barrel curvature.
- **First-Class 150k GPU Particle & Voxel Morph Transitions (`src/nodes/particleMorph.ts`)**:
  - One-line `node.morphTo(target, { particles, duration, style, shape, palette, interactive })` API with `vortex`, `shatter`, `swirl`, and `pixelDust` styles and `spark`, `dot`, `square`, `tri`, `ring` analytical SDF shapes.
  - Single-draw-call instanced `PARTICLE_MORPH_WGSL` renderer (`1,000`–`150,000` particles, 64-byte instance records, O(1) 128-byte per-frame uniforms), deterministic Sobel edge-weighted surface sampling (`0.000` RMSE seek parity), zero-pop opacity crossfade choreography, parent-group opacity inheritance, and deterministic 4,000-particle Canvas 2D fallback.
- **True 3D Spatial Camera & WebGPU 3D Stage (`src/camera3d.ts`, `src/gpuStage3d.ts`)**:
  - `Camera3D`: right-handed `mat4` view + WebGPU `[0, 1]` perspective projection, `flyTo()`, constant-radius spherical `orbitAround()`, portal `flyThrough()`, auto-tracking `focusOn()`, deterministic `shake()`, and world-to-screen `projectPoint()`.
  - `GpuStage3D`: true 4×4 `MVP` WebGPU renderer inheriting transforms through nested `Group3D` trees, back-to-front view-space depth sorting, dirty-hash GPU texture caching, zero-copy `HTMLVideoElement`/`ImageBitmap` upload, lazy 6-level linear `rgba16float` mipmap pyramids + 20-tap Vogel circular DoF bokeh, per-vertex velocity motion blur with near-plane guard, analytical infinite studio floor with contact/ambient shadows, AgX/ACES HDR tone-mapping, and Canvas 2D fallback.
- **Living UI & Media 3D Primitives (`src/nodes/`)**:
  - `VideoPlate` (`.mp4`/`.webm` zero-copy GPU texture + frame-accurate seek), `Window3D` (macOS/browser/minimal chrome + `popOut`/`popIn` Z-elevation with automatic child cast shadows), `CodeStream` & `Terminal3D` (zero-font syntax highlighting, animated diffs, line-focus dimming), `Cursor3D` (minimum-jerk 3D surface targeting + tactile scale dip & ripple), and `HtmlSurface` (reactive `html(t)` with FNV-1a dirty-hash LRU caching).
- **Reactive TypeScript scene graph & dual-mode timeline (`src/reactive.ts`, `src/stage.ts`)**:
  - `Prop<T>` supporting numbers, `Vec2`, `Vec3`, perceptual OKLab hex colors, and discrete states with dual evaluation: 0.000-drift deterministic timeline `stage.seek(t)` and frame-rate-independent 60–340 Hz live analytical springs (`prop.set(v)`, `prop.springTo(v)`, `stage.stepLive(dt)`) that never mutate underlying timeline tracks.
  - `Node3D`, `Group3D` (column-major 4×4 `Mat4` world transform inheritance), `CameraProxy` (`flyTo` with destination-time `lookAt` tracking), `Stage`, `spring` presets (`snappy`, `gentle`, `bouncy`, `default`), `stage.act(({ at, chain, all, stagger, wait }) => ...)`, and built-in layout helpers (`row()`, `stack()`, `alignTo()`).
  - Concise 41-line 3-act TypeScript example in `examples/three-act-demo.ts`.
- **External soundtrack & 1D FFT band analysis (`src/soundtrack.ts`)**: WebAudio `.mp3`/`.wav` decoding, Parseval-consistent 1D radix-2 FFT band envelopes (`rms(t)`, `bass(t)`, `mid(t)`, `high(t)` at 60/120 Hz), and sample-accurate `[from, to]` PCM slicing with 10 ms raised-cosine cut de-clicks wired into `exporter.ts` AAC muxing and CLI `--soundtrack`.

### Removed
- **v1 procedural audio & TOML clean-slate purge (`-1.8 MB` source / `-2.9 MB` total, archived at local tag `v1.0-toml-archive`)**: removed `audio-wasm/`, `src/audio*.ts`, `scripts/build-audio-wasm.mjs`, `test/audio.test.ts`, `smol-toml`, `src/format.ts`, `src/demos/*.ts`, `examples/*.toml`, and 15 secondary post-filter presets from `src/webgpu.ts` (retaining `clean`, `studio`, `cinema`, `crt16` plus the Linear `rgba16float` HDR, Dual-Kawase bloom, AgX/ACES, and GPU compute particle core).

## [1.0.0] - 2026-12-02

### Added
- **Linear `rgba16float` HDR pipeline & resolution-adaptive Dual-Kawase bloom**: full linear HDR rendering stage with 5/6/7-level resolution-normalized Dual-Kawase bloom (`bloomThreshold`, `bloomRadius`), midtone-preserving AgX and ACES highlight rolloff (`hdr`, `toneMap`), luminance-weighted perceptual alpha compositing for crisp frosted glass and AA text, and per-layer/per-blob `emissive` intensity. Preserves light-mode `#FFFFFF` / `#F5F5F7` / `#1D1D1F` surfaces bit-exact while letting emissive lights, UI rims, dots, and orbs bloom cleanly.
- **Native WebGPU 3D instanced `FieldLayer` (`src/gpuFieldEngine.ts`)**: hardware-instanced SDF 3D audio-reactive spheres (`layout = "sphere"`, `sphereStyle = "ribbon" | "dots"`, `gpu = true`) with pole-free vertical ribbon columns, continuous per-particle Z-depth bokeh, Fresnel rim glow, hollow interior cavity, and `circle` / `ring` / `diamond` / `square` shapes running at 120+ fps.
- **True 2.5D/3D layer space & per-pixel focal-plane Depth-of-Field (`src/gpuLayerEngine.ts`)**: per-layer `z`, `rotateX`, `rotateY`, and `perspective` paired with animatable camera `focusDistance` and `aperture`. Uses lazy GPU linear mipmap pyramids (up to 4096 px for native 4K) and 20–32 tap Vogel circular bokeh for alias-free optical rack-focus across tilted cards and depth planes.
- **True GPU per-layer directional velocity motion blur**: adaptive 17–33 tap velocity-vector shader with smooth zero-taper shutter window and decoupled R2 quasi-random bokeh sampling, replacing discrete Canvas 2D alpha-stamping ghosts.
- **Curl-FBM light leaks, spatial `blurMask`, and dynamic scale-aware HiDPI HTML/SVG rasterization**: 3-octave Curl-FBM backdrops (`auroraStyle = "curl"`, `lightLeakStreak`), directional feathered blur masks (`blurMask`), and automatic peak-scale DPR rasterization (`computeHtmlPeakDpr`, up to 4096 px) so zoomed HTML/SVG cards stay tack-sharp.
- **Four new standalone flagship `.toml` videos** (zero external assets, real-time 109–129 fps WebGPU + 48 kHz procedural stereo audio):
  - `examples/flagship-spatial-keynote.toml` — 14s dark-glass 3-plane 2.5D rack-focus keynote (`120.4 fps`).
  - `examples/flagship-sonic-aurora.toml` — 12s generative spatial audio & WebGPU 3D ribbon sphere showcase (`109.5 fps`).
  - `examples/flagship-neon-overdrive.toml` — 12s cyber-noir anime PV combining 80k GPU compute shards, 3D core, and `manhwa -> anamorphic -> cel90s` ACES HDR (`109.4 fps`).
  - `examples/flagship-bento-editorial.toml` — 12s pure light-mode Apple-Bento architecture & 4× HiDPI telemetry explainer (`129.3 fps`).
- **3-pillar quantitative video comparison (`bebou-motion compare`)**: evaluates Appearance (50%), Optics/Bokeh focus-map & bloom-halo fidelity (18%), and Animation optical-flow/easing similarity (32%), plus `--bokeh-sheet` visual diagnostics.
- **Living feature backlog (`WISHLIST.md`)**: tracks prioritized engine, optics, motion, audio, and CLI ideas discovered during development.

### Changed
- **Upgraded all 11 built-in demos (`src/demos/*.ts`) & `examples/html-bento.toml`** to showcase Linear HDR AgX/ACES, Dual-Kawase bloom, Curl-FBM light leaks, 2.5D focal-plane rack-focus, GPU velocity motion blur, and HDR emissive accents while keeping comfortable reading speeds and real-time frame rates.
- **Upgraded `examples/ai-studio-tts.toml`** with pure analytical WebGPU shaders, Linear HDR AgX bloom, native WebGPU 3D bokeh orbs, 2.5D focal-plane DoF, spatial `blurMask`, GPU velocity motion blur, and Curl-FBM aurora curtains — reaching **`80.01%`** overall 3-pillar compare score (`Appearance 89.32%`, `Optics 70.08%`, `Animation 71.05%`, `Easing 90.76%`, `window p10 74.25%`) at **`142.0 fps`** real-time WebGPU (zero low-resolution shortcuts).
- **Updated docs & agent skill** (`README.md`, `skills/bebou-motion/SKILL.md`, `skills/bebou-motion/references/schema.md`) for all 15 v1.0 schema properties, 3-pillar `compare` workflow, and 4 flagship TOML templates.

### Fixed
- Fixed cross-platform WGSL spec undefined behavior from inverted `smoothstep(low, high, x)` arguments in `src/gpuLayerEngine.ts` and `src/webgpu.ts`.
- Fixed `src/gpuLayerEngine.ts` quad bounding boxes for `fontFamily = "pixel"` bitmap typography and blurred `GroupLayer` children so pixel-art 2.5D titles never clip.
- Fixed `src/compositor.ts` backdrop-clear bug where a `2d` chunk following an earlier `gpuQuad`/`gpuField`/`gpuParticles` pass without a leading lighting layer cleared the stage and wiped out preceding GPU layers.
- Fixed `flagshipReel.ts` GPU particle transition layers accidentally marked `fixed: true`.
- Fixed continuous 2-pass HDR `screen` blending (eliminating single-frame luminance pops when animating `emissive` across `0`).

## [0.9.1] - 2026-11-30

### Added
- **WebGPU Compute Particle Engine (`type = "gpuParticles"`)**: 100,000+ physical particles running on GPU compute shaders with curl-noise turbulence, analytical spring-dampers, Sobel edge-weighted morphing from `text`, `image`, and inline `html` targets, geometric wireframe shards (`tri`, `square`, `diamond`, `ring`), and live interactive pointer physics (`vortex`, `repel`, `attract`, `swirl`).
- **Flagship transitions & CLI time-range slicing**: added `--from` and `--to` flags to `bebou-motion render` / `audio` for sample-accurate clip slicing and particle shatter transitions in the flagship reel.

## [0.9.0] - 2026-11-29

### Added
- **Procedural GPU/WASM Audio Shaders**: deterministic 48 kHz stereo foley synthesis via WebGPU compute and Rust WASM fallback (`bebou-motion audio`, `--audio`, `--audio-out`), including mechanical keyboard switch DSP, whooshes, UI clicks, ambient beds, and sample-accurate cut de-clicking.
- **73-second 4K Flagship Reel Act 7**: showcased live audio shader waveform & separate 48 kHz WAV stem export.

## [0.8.4] - 2026-11-28

### Added
- **Curved Sony PVM CRT phosphor optics**: upgraded `crt16` shader with subtle barrel curvature, RGB phosphor aperture mask, scanlines, corner vignette roll-off, and glass sheen.
- **7-shader choreographed 60s Flagship Reel**: live `[[shaderCues]]` transitions spanning `clean`, `cinema`, `hd2d`, stacked `["hd2d", "crt16"]`, `manhwa`, `anamorphic`, and `cel90s`.

## [0.8.3] - 2026-11-28

### Added
- **Built-in crisp pixel bitmap font (`fontFamily = "pixel"`)**: nearest-neighbor integer-scaled retro RPG HUD typography that stays tack-sharp at native 4K.
- **WPM-paced 60s Flagship Reel & reading-speed skill guardrail**: calibrated title holds to comfortable human reading speeds (~130–160 WPM).

## [0.8.2] - 2026-11-28

### Added
- **Native-4K crisp HUD compositing & CLI `--resolution 4k`**: separates fixed HUD overlays cleanly after world-space post-processing so UI chrome and pixel HUDs never blur under world DoF or distortion.
- **PR diff flagship act**: live GitHub PR diff, AI review callout, and CI merge sequence in the 7-act flagship reel.

## [0.8.1] - 2026-11-28

### Added
- **Clean cinematographic Code + inline HTML/CSS act**: added dedicated Flexbox/CSS Grid card showcase act to the flagship reel demonstrating zero-bundler HTML/CSS authoring in pure TOML.

## [0.8.0] - 2026-11-28

### Added
- **Combinable shader presets & `[[shaderCues]]` timeline**: stack multiple presets (e.g. `presets = ["hd2d", "crt16"]`) and crossfade optical looks smoothly across acts.
- **Procedural particle/light layers & 30s Flagship Reel**: built-in atmospheric particles (`spores`, `embers`, `fire`, `smoke`, `aura`), analytical lighting shaders, and initial multi-act flagship trailer.

## [0.7.0] - 2026-11-28

### Added
- **Initial standalone open-source release of `bebou-motion`**: declarative TOML/JSON scene format, inline HTML/CSS layer rasterization, organic macOS cursor waypoints, analytical spring physics, WebGPU optical/game/anime shaders (`cinema`, `studio`, `editorial`, `hd2d`, `crt16`, `gothic16`, `manhwa`, `cel90s`, `anamorphic`, `tiltShift`), headless Chromium CLI (`inspect` / `render`), WebCodecs + Mediabunny hardware H.264 MP4 export, and bundled AI agent skill (`skills/bebou-motion/`).
