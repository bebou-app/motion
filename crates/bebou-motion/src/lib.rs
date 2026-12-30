//! # bebou-motion
//!
//! Native Metal + multi-core Rust programmatic 3D motion-graphics engine and spec-as-code CLI.
//!
//! Zero browser, zero DOM, zero WebCodecs — compiles WGSL shaders directly to native Apple Metal
//! via `wgpu`, rasterizes vector/Flexbox UI and typography across all CPU cores via `rayon` +
//! `tiny-skia` + `cosmic-text` + `taffy` + `resvg`, and streams frames directly into hardware
//! VideoToolbox H.264/HEVC MP4 export.

pub mod beats;
pub mod blocks;
pub mod bokeh;
pub mod camera3d;
pub mod canvas;
pub mod encoder;
pub mod gpu;
pub mod looks;
pub mod math;
pub mod nodes;
pub mod pixel_font;
pub mod reactive;
pub mod runner;
pub mod soundtrack;
pub mod stage;
pub mod ui;
pub mod units;
pub mod video_io;
pub mod vt_encoder;

pub use encoder::{
    InspectConfig, InspectMetrics, RenderConfig, RenderMetrics, RenderQuality, VideoEncoder,
    inspect_stage_to_png, render_stage_to_mp4,
};
pub use runner::{run_scene, run_scene_with_args};

/// Convenient glob import for authoring concise, strongly-typed Rust video specs:
/// `use bebou_motion::prelude::*;`
pub mod prelude {
    pub use crate::beats::BeatGrid;
    pub use crate::blocks::{
        BokehField3D, BokehField3DOptions, BokehFieldLayout, CommandItem, CommandPalette3D, CommandPaletteTheme,
        DitherFaceSource, DitherWaveCard, DitherWaveCardOptions, DitherWaveOrigin, DitherWavePalette, EdgeGlowFrame,
        KineticCue, KineticSequenceOptions, KineticTheme, KineticWord, KineticWordSegment,
        LetterPortal, LetterPortalDiveOptions, LetterPortalTheme, LightRibbon3D, LightRibbonMode,
        LiquidGlass3D, LiquidGlass3DOptions, LiquidGlassFaceContent, LiquidGlassFlipTarget,
        LiquidGlassLayout, LiquidGlassMaterial, LiquidGlassMaterialDefaults,
        LiquidGlassRevealOptions, LiquidGlassTheme, MacroCursor, MetricCounter, MetricCounterTheme,
        OpticsMode, PaperBackdrop, PaperCaption, PaperCard, PaperExpression, PaperPose,
        PaperStickman, PaperSurface, ProductCard3D, ProductCardRevealOptions, ProductCardTheme,
        ProductCardVariant, SpecScrollTheme, SpecScrollWall, TelemetryAlign,
        TelemetryClusterOptions, TelemetryConsole3D, TelemetryConsole3DOptions, TelemetryPreset,
        boil_frame, create_telemetry_cluster, draw_highlighter_stroke, kinetic_sequence,
        paper_noise01, posterize_time, trace_scissor_polygon,
    };
    pub use crate::bokeh::CameraBokeh;
    pub use crate::camera3d::{Camera3D, CameraPose, CameraShakeSpec, FocusTarget};
    pub use crate::canvas::{
        AccentIconKind, BlendMode, Canvas2D, FontFamily, FontStyle, TextAlign, TextBaseline,
        draw_accent_icon, register_font_bytes, register_font_dir, register_font_file,
    };
    pub use crate::encoder::{
        InspectConfig, InspectMetrics, RenderConfig, RenderMetrics, RenderQuality, VideoEncoder,
        inspect_stage_to_png, render_stage_to_mp4,
    };
    pub use crate::looks::{
        AsciiColorMode, AsciiLook, CrtOptions, DitherLook, DitherMode, DitherPalette,
        HalftoneColorMode, HalftoneLook, Look, LookKind, MacroScreenLook, PixelLook, PixelPalette,
        SpatialGlassLook, ToneMapMode,
    };
    pub use crate::math::{
        Color, Ease, Mat4, Mulberry32, SpringConfig, Vec2, Vec3, apply_easing, clamp, fnv1a32,
        fnv1a64, interpolate, lerp, solve_spring,
    };
    pub use crate::nodes::{
        AmbientVfx, AmbientVfxPreset, AudioOrb3D, CodeLanguage, CodeStream, CodeTheme, Cursor3D,
        CursorClickOptions, CursorMoveOptions, CursorTarget, Terminal3D, TerminalLine,
        TerminalLineKind, UiCard, UiSurface, VideoPlate, Window3D, WindowChrome, WindowTheme,
    };
    pub use crate::pixel_font::{draw_pixel_bitmap_text, measure_pixel_bitmap_text};
    pub use crate::reactive::{
        ActBuilder, Action, Prop, action_all, action_at, action_chain, action_deferred,
        action_stagger, action_wait,
    };
    pub use crate::runner::{run_scene, run_scene_with_args};
    pub use crate::soundtrack::{Soundtrack, SoundtrackBands, SoundtrackHandle, SoundtrackOptions};
    pub use crate::stage::{
        AlignAnchor, GlassOptions, Group3D, IntoNode, LayoutAlign, Node3D, NodeContent,
        OledOptions, Stage, StudioFloorOptions, SurfaceBleed, align_to, row, stack,
    };
    pub use crate::ui::{self, Align, Justify, RadialAura, RichSpan, UiNode};
    pub use crate::units::{DurationExt, Spring, Tween};
}
