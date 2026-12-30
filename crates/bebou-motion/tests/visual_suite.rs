//! Comprehensive non-brittle Rust visual verification suite for `bebou-motion`.
//!
//! Layout & CI contract:
//! - `mod cpu`: pure-CPU `Canvas2D`, Flexbox `UiCard`, auto-bleed, and node/block visual
//!   invariants. Runs everywhere including Linux & headless macOS CI (`--skip metal`).
//! - `mod metal`: real Apple Metal GPU visual invariants (shared `OnceLock` pipeline pool,
//!   direct `GpuFrameOracle` RGBA8 + HDR f32 + CoC f32 assertions, all 14 blocks, all 14
//!   materials, all 6 Looks, and pairwise combinations). Auto-skipped in CI via `--skip metal`.

#[path = "visual_suite/oracle.rs"]
mod oracle;

#[path = "visual_suite/gpu_pool.rs"]
mod gpu_pool;

#[path = "visual_suite"]
mod cpu {
    #[path = "cpu_canvas.rs"]
    pub mod canvas;

    #[path = "cpu_ui.rs"]
    pub mod ui;

    #[path = "cpu_nodes_blocks.rs"]
    pub mod nodes_blocks;
}

#[path = "visual_suite"]
mod metal {
    #[path = "metal_shadows_bleed.rs"]
    pub mod shadows_bleed;

    #[path = "metal_bokeh_coc.rs"]
    pub mod bokeh_coc;

    #[path = "metal_glass_materials.rs"]
    pub mod glass_materials;

    #[path = "metal_looks_tonemap.rs"]
    pub mod looks_tonemap;

    #[path = "metal_blocks_combos.rs"]
    pub mod blocks_combos;
}
