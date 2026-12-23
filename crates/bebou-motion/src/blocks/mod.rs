//! Composable high-taste motion graphics blocks (GPU raymarched 3D, cinematography, keynote, and paper cutout).

pub mod bokeh_field_3d;
pub mod command_palette_3d;
pub mod dither_wave_card;
pub mod edge_glow_frame;
pub mod kinetic_word;
pub mod letter_portal;
pub mod light_ribbon_3d;
pub mod liquid_glass_3d;
pub mod macro_cursor;
pub mod metric_counter;
pub mod paper_cutout;
pub mod product_card_3d;
pub mod spec_scroll_wall;
pub mod telemetry_console_3d;

pub use bokeh_field_3d::{BokehField3D, BokehField3DOptions, BokehFieldLayout};
pub use command_palette_3d::{
    CommandItem, CommandPalette3D, CommandPaletteItem, CommandPaletteTheme,
};
pub use dither_wave_card::{
    DitherFaceSource, DitherWaveCard, DitherWaveCardOptions, DitherWaveOrigin, DitherWavePalette,
    resolve_dither_wave_phase,
};
pub use edge_glow_frame::EdgeGlowFrame;
pub use kinetic_word::{
    KineticCue, KineticSequenceOptions, KineticTheme, KineticWord, KineticWordSegment,
    auto_kinetic_font_size, kinetic_sequence,
};
pub use letter_portal::{
    LetterPortal, LetterPortalDiveOptions, LetterPortalTheme, pick_portal_focus_index,
};
pub use light_ribbon_3d::{LightRibbon3D, LightRibbonMode};
pub use liquid_glass_3d::{
    LiquidGlass3D, LiquidGlass3DOptions, LiquidGlassFaceContent, LiquidGlassFlipTarget,
    LiquidGlassLayout, LiquidGlassMaterial, LiquidGlassMaterialDefaults, LiquidGlassRevealOptions,
    LiquidGlassTheme, OpticsMode,
};
pub use macro_cursor::MacroCursor;
pub use metric_counter::{MetricCounter, MetricCounterTheme};
pub use paper_cutout::{
    PaperBackdrop, PaperCaption, PaperCard, PaperExpression, PaperIllustrationFn, PaperPose,
    PaperStickman, PaperSurface, boil_frame, build_rounded_rect_points, draw_highlighter_stroke,
    paper_noise01, posterize_time, trace_scissor_polygon,
};
pub use product_card_3d::{
    ProductCard3D, ProductCardRevealOptions, ProductCardTheme, ProductCardVariant,
};
pub use spec_scroll_wall::{SpecScrollTheme, SpecScrollWall};
pub use telemetry_console_3d::{
    TelemetryAlign, TelemetryClusterOptions, TelemetryConsole3D, TelemetryConsole3DOptions,
    TelemetryPreset, create_telemetry_cluster,
};
