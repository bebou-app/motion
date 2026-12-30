//! Fast native 2D vector, gradient, SVG, and typography rasterizer backed by `tiny-skia`,
//! thread-local `cosmic-text` (sharing one globally loaded `fontdb::Database`), and `resvg`.

use std::cell::RefCell;
use std::path::Path as FsPath;

use anyhow::{Context, Result};
use cosmic_text::{
    Attrs, Buffer, CacheKey, Command as GlyphCommand, Family, FontSystem, Metrics, Shaping, Style,
    SwashCache, SwashContent, Weight, fontdb,
};
use once_cell::sync::Lazy;
use parking_lot::RwLock;
use tiny_skia::{
    FillRule, FilterQuality, GradientStop, LineCap, LineJoin, LinearGradient, Mask, Paint, Path,
    PathBuilder, Pattern, Pixmap, Point, RadialGradient, Rect, SpreadMode, Stroke, Transform,
};

use crate::math::Color;

/// Standard cubic Bézier approximation factor for a quarter-circle arc.
const KAPPA: f32 = 0.552_284_8;

struct GlobalFontDb {
    version: u64,
    db: fontdb::Database,
}

static GLOBAL_FONT_DB: Lazy<RwLock<GlobalFontDb>> = Lazy::new(|| {
    let mut db = fontdb::Database::new();
    db.load_system_fonts();
    // Best-effort load of repo-bundled fonts (including .woff2/.woff via pure-Rust wuff).
    let _ = load_font_dir_into(&mut db, FsPath::new("assets/fonts"));
    RwLock::new(GlobalFontDb { version: 1, db })
});

thread_local! {
    static THREAD_FONT_CTX: RefCell<Option<(u64, FontSystem, SwashCache)>> = const { RefCell::new(None) };
}

fn is_supported_font_file(path: &FsPath) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| {
            ext.eq_ignore_ascii_case("ttf")
                || ext.eq_ignore_ascii_case("otf")
                || ext.eq_ignore_ascii_case("ttc")
                || ext.eq_ignore_ascii_case("otc")
                || ext.eq_ignore_ascii_case("woff2")
                || ext.eq_ignore_ascii_case("woff")
        })
}

fn load_font_file_into(db: &mut fontdb::Database, path: &FsPath) -> Result<()> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase());
    match ext.as_deref() {
        Some("woff2") => {
            let bytes = std::fs::read(path)
                .with_context(|| format!("failed to read WOFF2 font {}", path.display()))?;
            let ttf_bytes = wuff::decompress_woff2(&bytes)
                .map_err(|e| anyhow::anyhow!("failed to decompress WOFF2 {}: {e:?}", path.display()))?;
            db.load_font_data(ttf_bytes);
            Ok(())
        }
        Some("woff") => {
            let bytes = std::fs::read(path)
                .with_context(|| format!("failed to read WOFF font {}", path.display()))?;
            let ttf_bytes = wuff::decompress_woff1(&bytes)
                .map_err(|e| anyhow::anyhow!("failed to decompress WOFF {}: {e:?}", path.display()))?;
            db.load_font_data(ttf_bytes);
            Ok(())
        }
        _ => db
            .load_font_file(path)
            .with_context(|| format!("failed to load font file {}", path.display())),
    }
}

fn load_font_dir_into(db: &mut fontdb::Database, dir: &FsPath) -> usize {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return 0;
    };
    let mut loaded = 0usize;
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_file() && is_supported_font_file(&p) && load_font_file_into(db, &p).is_ok() {
            loaded += 1;
        }
    }
    loaded
}

/// Registers raw TTF/OTF/TTC font bytes into the global font database.
/// Thread-local `FontSystem` instances pick up the update automatically on next text op.
pub fn register_font_bytes(bytes: Vec<u8>) {
    let mut guard = GLOBAL_FONT_DB.write();
    guard.db.load_font_data(bytes);
    guard.version += 1;
}

/// Registers a single `.ttf`/`.otf`/`.ttc`/`.otc`/`.woff2`/`.woff` font file into the global font database.
pub fn register_font_file(path: impl AsRef<FsPath>) -> Result<()> {
    let p = path.as_ref();
    let mut guard = GLOBAL_FONT_DB.write();
    load_font_file_into(&mut guard.db, p)
        .with_context(|| format!("failed to register font file {}", p.display()))?;
    guard.version += 1;
    Ok(())
}

/// Registers all supported `.ttf`/`.otf`/`.ttc`/`.otc`/`.woff2`/`.woff` font files directly inside `dir`.
/// Returns the number of newly loaded font files.
pub fn register_font_dir(dir: impl AsRef<FsPath>) -> usize {
    let mut guard = GLOBAL_FONT_DB.write();
    let loaded = load_font_dir_into(&mut guard.db, dir.as_ref());
    if loaded > 0 {
        guard.version += 1;
    }
    loaded
}

fn with_font_ctx<R>(f: impl FnOnce(&mut FontSystem, &mut SwashCache) -> R) -> R {
    THREAD_FONT_CTX.with(|cell| {
        let mut slot = cell.borrow_mut();
        let current_version = GLOBAL_FONT_DB.read().version;
        let needs_rebuild = match slot.as_ref() {
            Some((v, _, _)) => *v != current_version,
            None => true,
        };
        if needs_rebuild {
            let (version, db_clone) = {
                let guard = GLOBAL_FONT_DB.read();
                (guard.version, guard.db.clone())
            };
            let fs = FontSystem::new_with_locale_and_db("en-US".to_string(), db_clone);
            let cache = SwashCache::new();
            *slot = Some((version, fs, cache));
        }
        let (_, fs, cache) = slot.as_mut().expect("font ctx initialized");
        f(fs, cache)
    })
}

/// Canvas2D-style compositing blend modes mapped to `tiny_skia::BlendMode`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash)]
pub enum BlendMode {
    #[default]
    SourceOver,
    Source,
    SourceIn,
    SourceOut,
    SourceAtop,
    DestinationIn,
    DestinationOut,
    Clear,
    Multiply,
    Screen,
    Lighter,
    Overlay,
    Darken,
    Lighten,
    ColorDodge,
    ColorBurn,
    HardLight,
    SoftLight,
    Difference,
    Exclusion,
}

impl BlendMode {
    #[inline]
    fn to_skia(self) -> tiny_skia::BlendMode {
        match self {
            BlendMode::SourceOver => tiny_skia::BlendMode::SourceOver,
            BlendMode::Source => tiny_skia::BlendMode::Source,
            BlendMode::SourceIn => tiny_skia::BlendMode::SourceIn,
            BlendMode::SourceOut => tiny_skia::BlendMode::SourceOut,
            BlendMode::SourceAtop => tiny_skia::BlendMode::SourceAtop,
            BlendMode::DestinationIn => tiny_skia::BlendMode::DestinationIn,
            BlendMode::DestinationOut => tiny_skia::BlendMode::DestinationOut,
            BlendMode::Clear => tiny_skia::BlendMode::Clear,
            BlendMode::Multiply => tiny_skia::BlendMode::Multiply,
            BlendMode::Screen => tiny_skia::BlendMode::Screen,
            BlendMode::Lighter => tiny_skia::BlendMode::Plus,
            BlendMode::Overlay => tiny_skia::BlendMode::Overlay,
            BlendMode::Darken => tiny_skia::BlendMode::Darken,
            BlendMode::Lighten => tiny_skia::BlendMode::Lighten,
            BlendMode::ColorDodge => tiny_skia::BlendMode::ColorDodge,
            BlendMode::ColorBurn => tiny_skia::BlendMode::ColorBurn,
            BlendMode::HardLight => tiny_skia::BlendMode::HardLight,
            BlendMode::SoftLight => tiny_skia::BlendMode::SoftLight,
            BlendMode::Difference => tiny_skia::BlendMode::Difference,
            BlendMode::Exclusion => tiny_skia::BlendMode::Exclusion,
        }
    }
}

/// Horizontal text alignment matching Canvas2D `ctx.textAlign`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash)]
pub enum TextAlign {
    #[default]
    Left,
    Center,
    Right,
}

/// Vertical text baseline matching Canvas2D `ctx.textBaseline`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash)]
pub enum TextBaseline {
    #[default]
    Top,
    Middle,
    Alphabetic,
    Bottom,
}

/// High-level semantic font families matching the TypeScript font stacks.
#[derive(Debug, Clone, Default, PartialEq, Eq, Hash)]
pub enum FontFamily {
    Display,
    #[default]
    Sans,
    Mono,
    Rounded,
    Hand,
    Custom(String),
}

/// Complete font styling parameters for text measurement and rendering.
#[derive(Debug, Clone, PartialEq)]
pub struct FontStyle {
    pub family: FontFamily,
    pub size: f32,
    pub weight: u16,
    pub italic: bool,
    pub letter_spacing: f32,
}

impl Default for FontStyle {
    fn default() -> Self {
        Self {
            family: FontFamily::Sans,
            size: 16.0,
            weight: 400,
            italic: false,
            letter_spacing: 0.0,
        }
    }
}

impl FontStyle {
    pub fn display(size: f32, weight: u16) -> Self {
        Self {
            family: FontFamily::Display,
            size,
            weight,
            italic: false,
            letter_spacing: 0.0,
        }
    }

    pub fn sans(size: f32, weight: u16) -> Self {
        Self {
            family: FontFamily::Sans,
            size,
            weight,
            italic: false,
            letter_spacing: 0.0,
        }
    }

    pub fn mono(size: f32, weight: u16) -> Self {
        Self {
            family: FontFamily::Mono,
            size,
            weight,
            italic: false,
            letter_spacing: 0.0,
        }
    }

    pub fn with_letter_spacing(mut self, letter_spacing: f32) -> Self {
        self.letter_spacing = letter_spacing;
        self
    }

    pub fn with_italic(mut self, italic: bool) -> Self {
        self.italic = italic;
        self
    }
}

/// Inline vector accent icons ported verbatim from `src/blocks/utils.ts`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum AccentIconKind {
    Bolt,
    Spark,
    Arrow,
    Check,
}

#[derive(Clone)]
struct DrawState {
    transform: Transform,
    alpha: f32,
    blend_mode: BlendMode,
    clip: Option<Mask>,
}

/// High-precision HiDPI 2D raster canvas with a Canvas2D-compatible transform, alpha, blend, and clip stack.
pub struct Canvas2D {
    pixmap: Pixmap,
    width: f32,
    height: f32,
    dpr: f32,
    state: DrawState,
    stack: Vec<DrawState>,
}

impl Canvas2D {
    /// Creates a new transparent canvas covering logical `(width, height)` scaled by `dpr`.
    pub fn new(width: f32, height: f32, dpr: f32) -> Self {
        let safe_w = width.max(1.0);
        let safe_h = height.max(1.0);
        let safe_dpr = dpr.max(0.25);
        let px_w = (safe_w * safe_dpr).round().max(1.0) as u32;
        let px_h = (safe_h * safe_dpr).round().max(1.0) as u32;
        let pixmap = Pixmap::new(px_w, px_h).expect("failed to allocate tiny-skia Pixmap");
        let base_transform = Transform::from_scale(safe_dpr, safe_dpr);
        Self {
            pixmap,
            width: safe_w,
            height: safe_h,
            dpr: safe_dpr,
            state: DrawState {
                transform: base_transform,
                alpha: 1.0,
                blend_mode: BlendMode::SourceOver,
                clip: None,
            },
            stack: Vec::new(),
        }
    }

    #[inline]
    pub fn width(&self) -> f32 {
        self.width
    }

    #[inline]
    pub fn height(&self) -> f32 {
        self.height
    }

    #[inline]
    pub fn dpr(&self) -> f32 {
        self.dpr
    }

    #[inline]
    pub fn pixel_width(&self) -> u32 {
        self.pixmap.width()
    }

    #[inline]
    pub fn pixel_height(&self) -> u32 {
        self.pixmap.height()
    }

    /// Zero-copy view of premultiplied RGBA8 pixels.
    #[inline]
    pub fn as_premul_rgba(&self) -> &[u8] {
        self.pixmap.data()
    }

    /// Converts premultiplied RGBA8 pixels to straight (un-premultiplied) RGBA8 bytes.
    pub fn as_straight_rgba(&self) -> Vec<u8> {
        let mut out = self.pixmap.data().to_vec();
        unpremultiply_in_place(&mut out);
        out
    }

    /// Consumes the canvas and converts its pixel buffer to straight RGBA8 in-place with zero extra allocation.
    pub fn into_straight_rgba(self) -> Vec<u8> {
        let mut data = self.pixmap.take();
        unpremultiply_in_place(&mut data);
        data
    }

    /// Direct immutable access to the underlying `tiny_skia::Pixmap`.
    #[inline]
    pub fn pixmap(&self) -> &Pixmap {
        &self.pixmap
    }

    /// Direct mutable access to the underlying `tiny_skia::Pixmap`.
    #[inline]
    pub fn pixmap_mut(&mut self) -> &mut Pixmap {
        &mut self.pixmap
    }

    /// Saves transform, alpha, blend mode, and clip mask.
    pub fn save(&mut self) {
        self.stack.push(self.state.clone());
    }

    /// Restores the most recently saved drawing state.
    pub fn restore(&mut self) {
        if let Some(prev) = self.stack.pop() {
            self.state = prev;
        }
    }

    pub fn translate(&mut self, dx: f32, dy: f32) {
        self.state.transform = self.state.transform.pre_translate(dx, dy);
    }

    pub fn rotate_rad(&mut self, rad: f32) {
        self.state.transform = self.state.transform.pre_rotate(rad.to_degrees());
    }

    pub fn scale(&mut self, sx: f32, sy: f32) {
        self.state.transform = self.state.transform.pre_scale(sx, sy);
    }

    pub fn set_alpha(&mut self, alpha: f32) {
        self.state.alpha = alpha.clamp(0.0, 1.0);
    }

    #[inline]
    pub fn alpha(&self) -> f32 {
        self.state.alpha
    }

    pub fn set_blend_mode(&mut self, mode: BlendMode) {
        self.state.blend_mode = mode;
    }

    #[inline]
    fn skia_color(&self, color: Color) -> tiny_skia::Color {
        let a = (color.a * self.state.alpha).clamp(0.0, 1.0);
        tiny_skia::Color::from_rgba(
            color.r.clamp(0.0, 1.0),
            color.g.clamp(0.0, 1.0),
            color.b.clamp(0.0, 1.0),
            a,
        )
        .unwrap_or(tiny_skia::Color::TRANSPARENT)
    }

    #[inline]
    fn skia_stop_color(color: Color, alpha_mul: f32) -> tiny_skia::Color {
        tiny_skia::Color::from_rgba(
            color.r.clamp(0.0, 1.0),
            color.g.clamp(0.0, 1.0),
            color.b.clamp(0.0, 1.0),
            (color.a * alpha_mul).clamp(0.0, 1.0),
        )
        .unwrap_or(tiny_skia::Color::TRANSPARENT)
    }

    #[inline]
    fn solid_paint(&self, color: Color) -> Paint<'static> {
        let mut paint = Paint::default();
        paint.set_color(self.skia_color(color));
        paint.anti_alias = true;
        paint.blend_mode = self.state.blend_mode.to_skia();
        paint
    }

    fn apply_clip_path(&mut self, path: &Path) {
        if let Some(mask) = self.state.clip.as_mut() {
            mask.intersect_path(path, FillRule::Winding, true, self.state.transform);
        } else if let Some(mut mask) = Mask::new(self.pixmap.width(), self.pixmap.height()) {
            mask.fill_path(path, FillRule::Winding, true, self.state.transform);
            self.state.clip = Some(mask);
        }
    }

    pub fn clip_rect(&mut self, x: f32, y: f32, w: f32, h: f32) {
        if let Some(rect) = Rect::from_xywh(x, y, w.max(0.0), h.max(0.0)) {
            let path = PathBuilder::from_rect(rect);
            self.apply_clip_path(&path);
        }
    }

    pub fn clip_rounded_rect(&mut self, x: f32, y: f32, w: f32, h: f32, r: f32) {
        if let Some(path) = trace_rounded_rect_path(x, y, w, h, r) {
            self.apply_clip_path(&path);
        }
    }

    pub fn clip_polygon(&mut self, pts: &[(f32, f32)]) {
        if let Some(path) = trace_polygon_path(pts, true) {
            self.apply_clip_path(&path);
        }
    }

    /// Clears the entire backing pixmap to `color` (ignoring clip/transform/alpha).
    pub fn clear(&mut self, color: Color) {
        let c = tiny_skia::Color::from_rgba(
            color.r.clamp(0.0, 1.0),
            color.g.clamp(0.0, 1.0),
            color.b.clamp(0.0, 1.0),
            color.a.clamp(0.0, 1.0),
        )
        .unwrap_or(tiny_skia::Color::TRANSPARENT);
        self.pixmap.fill(c);
    }

    pub fn fill_path(&mut self, path: &Path, paint: &Paint<'_>) {
        self.pixmap.fill_path(
            path,
            paint,
            FillRule::Winding,
            self.state.transform,
            self.state.clip.as_ref(),
        );
    }

    pub fn stroke_path(&mut self, path: &Path, paint: &Paint<'_>, stroke: &Stroke) {
        self.pixmap.stroke_path(
            path,
            paint,
            stroke,
            self.state.transform,
            self.state.clip.as_ref(),
        );
    }

    pub fn fill_rect(&mut self, x: f32, y: f32, w: f32, h: f32, color: Color) {
        if w <= 0.0 || h <= 0.0 {
            return;
        }
        let Some(rect) = Rect::from_xywh(x, y, w, h) else {
            return;
        };
        let mut paint = self.solid_paint(color);
        paint.anti_alias = true;
        self.pixmap
            .fill_rect(rect, &paint, self.state.transform, self.state.clip.as_ref());
    }

    pub fn stroke_rect(&mut self, x: f32, y: f32, w: f32, h: f32, width: f32, color: Color) {
        if w <= 0.0 || h <= 0.0 || width <= 0.0 {
            return;
        }
        let Some(rect) = Rect::from_xywh(x, y, w, h) else {
            return;
        };
        let path = PathBuilder::from_rect(rect);
        let paint = self.solid_paint(color);
        let stroke = Stroke {
            width,
            line_cap: LineCap::Square,
            line_join: LineJoin::Miter,
            ..Stroke::default()
        };
        self.stroke_path(&path, &paint, &stroke);
    }

    pub fn fill_rounded_rect(&mut self, x: f32, y: f32, w: f32, h: f32, r: f32, color: Color) {
        if let Some(path) = trace_rounded_rect_path(x, y, w, h, r) {
            let paint = self.solid_paint(color);
            self.fill_path(&path, &paint);
        }
    }

    pub fn stroke_rounded_rect(
        &mut self,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        r: f32,
        width: f32,
        color: Color,
    ) {
        if width <= 0.0 {
            return;
        }
        if let Some(path) = trace_rounded_rect_path(x, y, w, h, r) {
            let paint = self.solid_paint(color);
            let stroke = Stroke {
                width,
                line_cap: LineCap::Round,
                line_join: LineJoin::Round,
                ..Stroke::default()
            };
            self.stroke_path(&path, &paint, &stroke);
        }
    }

    pub fn fill_circle(&mut self, cx: f32, cy: f32, r: f32, color: Color) {
        if r <= 0.0 {
            return;
        }
        if let Some(path) = PathBuilder::from_circle(cx, cy, r) {
            let paint = self.solid_paint(color);
            self.fill_path(&path, &paint);
        }
    }

    pub fn stroke_circle(&mut self, cx: f32, cy: f32, r: f32, width: f32, color: Color) {
        if r <= 0.0 || width <= 0.0 {
            return;
        }
        if let Some(path) = PathBuilder::from_circle(cx, cy, r) {
            let paint = self.solid_paint(color);
            let stroke = Stroke {
                width,
                ..Stroke::default()
            };
            self.stroke_path(&path, &paint, &stroke);
        }
    }

    /// Fills a rounded rectangle with a linear gradient specified in local coordinates.
    #[allow(clippy::too_many_arguments)]
    pub fn fill_linear_gradient_rect(
        &mut self,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        r: f32,
        x0: f32,
        y0: f32,
        x1: f32,
        y1: f32,
        stops: &[(f32, Color)],
    ) {
        if stops.is_empty() || w <= 0.0 || h <= 0.0 {
            return;
        }
        if stops.len() == 1 {
            self.fill_rounded_rect(x, y, w, h, r, stops[0].1);
            return;
        }
        let Some(path) = trace_rounded_rect_path(x, y, w, h, r) else {
            return;
        };
        let alpha_mul = self.state.alpha;
        let grad_stops: Vec<GradientStop> = stops
            .iter()
            .map(|&(pos, col)| {
                GradientStop::new(pos.clamp(0.0, 1.0), Self::skia_stop_color(col, alpha_mul))
            })
            .collect();
        let Some(shader) = LinearGradient::new(
            Point::from_xy(x0, y0),
            Point::from_xy(x1, y1),
            grad_stops,
            SpreadMode::Pad,
            Transform::identity(),
        ) else {
            return;
        };
        let paint = Paint {
            shader,
            anti_alias: true,
            blend_mode: self.state.blend_mode.to_skia(),
            ..Paint::default()
        };
        self.fill_path(&path, &paint);
    }

    /// Fills a circle with a centered radial gradient.
    pub fn fill_radial_gradient_circle(&mut self, cx: f32, cy: f32, r: f32, stops: &[(f32, Color)]) {
        self.fill_radial_gradient_ellipse(cx, cy, r, r, stops);
    }

    /// Fills an axis-aligned ellipse with a centered radial gradient (for glowing ambient auras).
    pub fn fill_radial_gradient_ellipse(
        &mut self,
        cx: f32,
        cy: f32,
        rx: f32,
        ry: f32,
        stops: &[(f32, Color)],
    ) {
        if stops.is_empty() || rx <= 0.0 || ry <= 0.0 {
            return;
        }
        let Some(path) = PathBuilder::from_circle(0.0, 0.0, 1.0) else {
            return;
        };
        let alpha_mul = self.state.alpha;
        let grad_stops: Vec<GradientStop> = if stops.len() == 1 {
            let c = Self::skia_stop_color(stops[0].1, alpha_mul);
            vec![GradientStop::new(0.0, c), GradientStop::new(1.0, c)]
        } else {
            stops
                .iter()
                .map(|&(pos, col)| {
                    GradientStop::new(pos.clamp(0.0, 1.0), Self::skia_stop_color(col, alpha_mul))
                })
                .collect()
        };
        let Some(shader) = RadialGradient::new(
            Point::from_xy(0.0, 0.0),
            Point::from_xy(0.0, 0.0),
            1.0,
            grad_stops,
            SpreadMode::Pad,
            Transform::identity(),
        ) else {
            return;
        };
        let paint = Paint {
            shader,
            anti_alias: true,
            blend_mode: self.state.blend_mode.to_skia(),
            ..Paint::default()
        };
        let xform = self
            .state
            .transform
            .pre_translate(cx, cy)
            .pre_scale(rx, ry);
        self.pixmap.fill_path(
            &path,
            &paint,
            FillRule::Winding,
            xform,
            self.state.clip.as_ref(),
        );
    }

    pub fn draw_line(&mut self, x0: f32, y0: f32, x1: f32, y1: f32, width: f32, color: Color) {
        if width <= 0.0 {
            return;
        }
        let mut pb = PathBuilder::new();
        pb.move_to(x0, y0);
        pb.line_to(x1, y1);
        let Some(path) = pb.finish() else {
            return;
        };
        let paint = self.solid_paint(color);
        let stroke = Stroke {
            width,
            line_cap: LineCap::Round,
            line_join: LineJoin::Round,
            ..Stroke::default()
        };
        self.stroke_path(&path, &paint, &stroke);
    }

    pub fn draw_polyline(
        &mut self,
        pts: &[(f32, f32)],
        width: f32,
        color: Color,
        closed: bool,
        round_caps: bool,
    ) {
        if width <= 0.0 || pts.len() < 2 {
            return;
        }
        let Some(path) = trace_polygon_path(pts, closed) else {
            return;
        };
        let paint = self.solid_paint(color);
        let stroke = Stroke {
            width,
            line_cap: if round_caps {
                LineCap::Round
            } else {
                LineCap::Butt
            },
            line_join: if round_caps {
                LineJoin::Round
            } else {
                LineJoin::Miter
            },
            ..Stroke::default()
        };
        self.stroke_path(&path, &paint, &stroke);
    }

    pub fn fill_polygon(&mut self, pts: &[(f32, f32)], color: Color) {
        if pts.len() < 3 {
            return;
        }
        if let Some(path) = trace_polygon_path(pts, true) {
            let paint = self.solid_paint(color);
            self.fill_path(&path, &paint);
        }
    }

    pub fn stroke_polygon(&mut self, pts: &[(f32, f32)], width: f32, color: Color) {
        self.draw_polyline(pts, width, color, true, true);
    }

    /// Renders a soft Gaussian-approximated drop shadow behind a rounded rectangle
    /// using a tight offscreen buffer and separable 3-pass box blur.
    #[allow(clippy::too_many_arguments)]
    pub fn draw_drop_shadow_rounded_rect(
        &mut self,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        r: f32,
        dx: f32,
        dy: f32,
        blur_radius: f32,
        color: Color,
    ) {
        if w <= 0.0 || h <= 0.0 || color.a <= 0.0 || self.state.alpha <= 0.0 {
            return;
        }
        let scale = self.dpr.max(0.25);
        let sigma = (blur_radius.max(0.0) * 0.5) * scale;
        // Exact variance-matching radius for 3 passes of box blur of width (2r + 1).
        let box_r = if sigma >= 0.5 {
            let w_ideal = (4.0 * sigma * sigma + 1.0).sqrt();
            (((w_ideal - 1.0) * 0.5).round() as usize).max(1)
        } else {
            0
        };
        // Guarantee full 3-pass blur support stays strictly inside the offscreen buffer
        // so `SpreadMode::Pad` never leaks non-zero alpha onto the perimeter.
        let pad_px = (box_r * 3 + 2).max((sigma * 3.0).ceil() as usize).max(2);
        let inner_w = (w * scale).ceil().max(1.0) as usize;
        let inner_h = (h * scale).ceil().max(1.0) as usize;
        let buf_w = inner_w + pad_px * 2;
        let buf_h = inner_h + pad_px * 2;

        let Some(mut tmp) = Pixmap::new(buf_w as u32, buf_h as u32) else {
            return;
        };
        let pad_logical = pad_px as f32 / scale;
        let Some(path) = trace_rounded_rect_path(pad_logical, pad_logical, w, h, r) else {
            return;
        };
        let mut paint = Paint::default();
        paint.set_color_rgba8(255, 255, 255, 255);
        paint.anti_alias = true;
        tmp.fill_path(
            &path,
            &paint,
            FillRule::Winding,
            Transform::from_scale(scale, scale),
            None,
        );

        // Blur only the alpha channel in place using 3 box-blur passes.
        let data = tmp.data_mut();
        let mut alpha_buf: Vec<u8> = data.chunks_exact(4).map(|p| p[3]).collect();
        if box_r >= 1 {
            let mut scratch = vec![0_u8; alpha_buf.len()];
            for _ in 0..3 {
                box_blur_h(&alpha_buf, &mut scratch, buf_w, buf_h, box_r);
                box_blur_v(&scratch, &mut alpha_buf, buf_w, buf_h, box_r);
            }
        }

        // Premultiply target shadow color into the blurred alpha mask.
        let sr = (color.r.clamp(0.0, 1.0) * 255.0).round() as u32;
        let sg = (color.g.clamp(0.0, 1.0) * 255.0).round() as u32;
        let sb = (color.b.clamp(0.0, 1.0) * 255.0).round() as u32;
        let sa = (color.a * self.state.alpha).clamp(0.0, 1.0);
        for (px, &mask_a) in data.chunks_exact_mut(4).zip(alpha_buf.iter()) {
            let a = (mask_a as f32 * sa).round().clamp(0.0, 255.0) as u32;
            px[0] = ((sr * a + 127) / 255) as u8;
            px[1] = ((sg * a + 127) / 255) as u8;
            px[2] = ((sb * a + 127) / 255) as u8;
            px[3] = a as u8;
        }

        let Some(rect) = Rect::from_xywh(
            x + dx - pad_logical,
            y + dy - pad_logical,
            buf_w as f32 / scale,
            buf_h as f32 / scale,
        ) else {
            return;
        };
        let pattern = Pattern::new(
            tmp.as_ref(),
            SpreadMode::Pad,
            FilterQuality::Bilinear,
            1.0,
            Transform::from_scale(1.0 / scale, 1.0 / scale)
                .post_translate(x + dx - pad_logical, y + dy - pad_logical),
        );
        let draw_paint = Paint {
            shader: pattern,
            anti_alias: true,
            blend_mode: self.state.blend_mode.to_skia(),
            ..Paint::default()
        };
        self.pixmap.fill_rect(
            rect,
            &draw_paint,
            self.state.transform,
            self.state.clip.as_ref(),
        );
    }

    /// Multiplies canvas alpha vertically with a smooth top & bottom fade (`destination-in` vignette)
    /// used by `SpecScrollWall`.
    pub fn apply_vertical_vignette_mask(&mut self, top_frac: f32, bottom_frac: f32) {
        let h = self.pixmap.height();
        let w = self.pixmap.width() as usize;
        if h == 0 || w == 0 {
            return;
        }
        let top_f = top_frac.clamp(0.0, 0.5);
        let bot_f = bottom_frac.clamp(0.0, 0.5);
        let h_f = h as f32;
        let data = self.pixmap.data_mut();
        let row_bytes = w * 4;
        for y in 0..h as usize {
            let yn = (y as f32 + 0.5) / h_f;
            let mask = if top_f > 0.0 && yn < top_f {
                yn / top_f
            } else if bot_f > 0.0 && yn > 1.0 - bot_f {
                (1.0 - yn) / bot_f
            } else {
                1.0
            };
            if mask >= 0.999 {
                continue;
            }
            let m_u32 = (mask.clamp(0.0, 1.0) * 256.0).round() as u32;
            let row = &mut data[y * row_bytes..(y + 1) * row_bytes];
            if m_u32 == 0 {
                row.fill(0);
            } else {
                for px in row.chunks_exact_mut(4) {
                    px[0] = ((px[0] as u32 * m_u32) >> 8) as u8;
                    px[1] = ((px[1] as u32 * m_u32) >> 8) as u8;
                    px[2] = ((px[2] as u32 * m_u32) >> 8) as u8;
                    px[3] = ((px[3] as u32 * m_u32) >> 8) as u8;
                }
            }
        }
    }

    /// Parses and renders an SVG string into `(x, y, w, h)` using `resvg`.
    pub fn draw_svg(&mut self, svg_str: &str, x: f32, y: f32, w: f32, h: f32) -> Result<()> {
        if w <= 0.0 || h <= 0.0 {
            return Ok(());
        }
        let opt = resvg::usvg::Options::default();
        let tree = resvg::usvg::Tree::from_str(svg_str, &opt)
            .context("failed to parse SVG for Canvas2D::draw_svg")?;
        let svg_size = tree.size();
        if svg_size.width() <= 0.0 || svg_size.height() <= 0.0 {
            return Ok(());
        }
        let sx = w / svg_size.width();
        let sy = h / svg_size.height();

        if self.state.clip.is_none()
            && self.state.alpha >= 0.999
            && self.state.blend_mode == BlendMode::SourceOver
        {
            let xform = self
                .state
                .transform
                .pre_translate(x, y)
                .pre_scale(sx, sy);
            resvg::render(&tree, xform, &mut self.pixmap.as_mut());
            return Ok(());
        }

        let target_w = (w * self.dpr).ceil().max(1.0) as u32;
        let target_h = (h * self.dpr).ceil().max(1.0) as u32;
        let Some(mut tmp) = Pixmap::new(target_w, target_h) else {
            return Ok(());
        };
        let render_xform = Transform::from_scale(
            target_w as f32 / svg_size.width(),
            target_h as f32 / svg_size.height(),
        );
        resvg::render(&tree, render_xform, &mut tmp.as_mut());
        self.draw_pixmap(&tmp, x, y, w, h, 1.0);
        Ok(())
    }

    /// Composites a premultiplied `tiny_skia::Pixmap` into logical `(x, y, w, h)`.
    pub fn draw_pixmap(
        &mut self,
        src: &Pixmap,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        alpha: f32,
    ) {
        if w <= 0.0 || h <= 0.0 || src.width() == 0 || src.height() == 0 {
            return;
        }
        let eff_alpha = (self.state.alpha * alpha).clamp(0.0, 1.0);
        if eff_alpha <= 0.0 {
            return;
        }
        let Some(rect) = Rect::from_xywh(x, y, w, h) else {
            return;
        };
        let sx = w / src.width() as f32;
        let sy = h / src.height() as f32;
        let pattern = Pattern::new(
            src.as_ref(),
            SpreadMode::Pad,
            FilterQuality::Bilinear,
            eff_alpha,
            Transform::from_scale(sx, sy).post_translate(x, y),
        );
        let paint = Paint {
            shader: pattern,
            anti_alias: true,
            blend_mode: self.state.blend_mode.to_skia(),
            ..Paint::default()
        };
        self.pixmap
            .fill_rect(rect, &paint, self.state.transform, self.state.clip.as_ref());
    }

    /// Measures `(width, height)` of text in logical pixels (supports `\n` multi-line and `letter_spacing`).
    pub fn measure_text(&self, text: &str, style: &FontStyle) -> (f32, f32) {
        if text.is_empty() || style.size <= 0.0 {
            return (0.0, 0.0);
        }
        with_font_ctx(|fs, _| {
            let shaped = shape_text(fs, text, style);
            (shaped.max_width, shaped.total_height)
        })
    }

    /// Draws solid-colored vector typography respecting transform, alpha, blend mode, and clip mask.
    #[allow(clippy::too_many_arguments)]
    pub fn draw_text(
        &mut self,
        text: &str,
        x: f32,
        y: f32,
        style: &FontStyle,
        color: Color,
        align: TextAlign,
        baseline: TextBaseline,
    ) -> f32 {
        if text.is_empty() || style.size <= 0.0 {
            return 0.0;
        }
        let (path_opt, fallbacks, width) = with_font_ctx(|fs, cache| {
            let shaped = shape_text(fs, text, style);
            let (pb, fallbacks) =
                build_text_geometry(fs, cache, &shaped, x, y, align, baseline, style.size);
            (pb.finish(), fallbacks, shaped.max_width)
        });
        if let Some(path) = path_opt {
            let paint = self.solid_paint(color);
            self.fill_path(&path, &paint);
        }
        if !fallbacks.is_empty() {
            self.draw_bitmap_glyphs(&fallbacks, color);
        }
        width
    }

    /// Draws horizontal gradient-filled typography (used by `KineticWord`).
    #[allow(clippy::too_many_arguments)]
    pub fn draw_text_gradient(
        &mut self,
        text: &str,
        x: f32,
        y: f32,
        style: &FontStyle,
        stops: &[Color],
        align: TextAlign,
        baseline: TextBaseline,
    ) -> f32 {
        if text.is_empty() || style.size <= 0.0 || stops.is_empty() {
            return 0.0;
        }
        if stops.len() == 1 {
            return self.draw_text(text, x, y, style, stops[0], align, baseline);
        }
        let (path_opt, fallbacks, width, x0) = with_font_ctx(|fs, cache| {
            let shaped = shape_text(fs, text, style);
            let x0 = align_origin_x(x, shaped.max_width, align);
            let (pb, fallbacks) =
                build_text_geometry(fs, cache, &shaped, x, y, align, baseline, style.size);
            (pb.finish(), fallbacks, shaped.max_width, x0)
        });
        if let Some(path) = path_opt {
            let alpha_mul = self.state.alpha;
            let denom = (stops.len() - 1).max(1) as f32;
            let grad_stops: Vec<GradientStop> = stops
                .iter()
                .enumerate()
                .map(|(i, &c)| {
                    GradientStop::new(i as f32 / denom, Self::skia_stop_color(c, alpha_mul))
                })
                .collect();
            let x1 = (x0 + width).max(x0 + 1.0);
            if let Some(shader) = LinearGradient::new(
                Point::from_xy(x0, 0.0),
                Point::from_xy(x1, 0.0),
                grad_stops,
                SpreadMode::Pad,
                Transform::identity(),
            ) {
                let paint = Paint {
                    shader,
                    anti_alias: true,
                    blend_mode: self.state.blend_mode.to_skia(),
                    ..Paint::default()
                };
                self.fill_path(&path, &paint);
            }
        }
        if !fallbacks.is_empty() {
            self.draw_bitmap_glyphs(&fallbacks, stops[0]);
        }
        width
    }

    /// Draws comic/outlined typography by stroking vector glyph outlines behind the fill
    /// (used by `PaperCaption`).
    #[allow(clippy::too_many_arguments)]
    pub fn draw_text_stroked(
        &mut self,
        text: &str,
        x: f32,
        y: f32,
        style: &FontStyle,
        fill: Color,
        stroke_color: Color,
        stroke_width: f32,
        align: TextAlign,
        baseline: TextBaseline,
    ) -> f32 {
        if text.is_empty() || style.size <= 0.0 {
            return 0.0;
        }
        let (path_opt, fallbacks, width) = with_font_ctx(|fs, cache| {
            let shaped = shape_text(fs, text, style);
            let (pb, fallbacks) =
                build_text_geometry(fs, cache, &shaped, x, y, align, baseline, style.size);
            (pb.finish(), fallbacks, shaped.max_width)
        });
        if let Some(path) = path_opt {
            if stroke_width > 0.0 && stroke_color.a > 0.0 {
                let s_paint = self.solid_paint(stroke_color);
                let stroke = Stroke {
                    width: stroke_width,
                    line_cap: LineCap::Round,
                    line_join: LineJoin::Round,
                    ..Stroke::default()
                };
                self.stroke_path(&path, &s_paint, &stroke);
            }
            if fill.a > 0.0 {
                let f_paint = self.solid_paint(fill);
                self.fill_path(&path, &f_paint);
            }
        }
        if !fallbacks.is_empty() {
            self.draw_bitmap_glyphs(&fallbacks, fill);
        }
        width
    }

    fn draw_bitmap_glyphs(&mut self, glyphs: &[BitmapGlyph], fallback_color: Color) {
        let base_r = (fallback_color.r.clamp(0.0, 1.0) * 255.0).round() as u32;
        let base_g = (fallback_color.g.clamp(0.0, 1.0) * 255.0).round() as u32;
        let base_b = (fallback_color.b.clamp(0.0, 1.0) * 255.0).round() as u32;
        let base_a = fallback_color.a.clamp(0.0, 1.0);

        for g in glyphs {
            if g.width == 0 || g.height == 0 {
                continue;
            }
            let Some(mut pm) = Pixmap::new(g.width, g.height) else {
                continue;
            };
            let dst = pm.data_mut();
            match g.content {
                SwashContent::Color => {
                    for (src_px, dst_px) in g.data.chunks_exact(4).zip(dst.chunks_exact_mut(4)) {
                        let a = src_px[3] as u32;
                        dst_px[0] = ((src_px[0] as u32 * a + 127) / 255) as u8;
                        dst_px[1] = ((src_px[1] as u32 * a + 127) / 255) as u8;
                        dst_px[2] = ((src_px[2] as u32 * a + 127) / 255) as u8;
                        dst_px[3] = a as u8;
                    }
                }
                SwashContent::Mask => {
                    for (&cov, dst_px) in g.data.iter().zip(dst.chunks_exact_mut(4)) {
                        let a = (cov as f32 * base_a).round().clamp(0.0, 255.0) as u32;
                        dst_px[0] = ((base_r * a + 127) / 255) as u8;
                        dst_px[1] = ((base_g * a + 127) / 255) as u8;
                        dst_px[2] = ((base_b * a + 127) / 255) as u8;
                        dst_px[3] = a as u8;
                    }
                }
                SwashContent::SubpixelMask => {
                    for (src_px, dst_px) in g.data.chunks_exact(4).zip(dst.chunks_exact_mut(4)) {
                        let cov = (src_px[0] as u32 + src_px[1] as u32 + src_px[2] as u32) / 3;
                        let a = (cov as f32 * base_a).round().clamp(0.0, 255.0) as u32;
                        dst_px[0] = ((base_r * a + 127) / 255) as u8;
                        dst_px[1] = ((base_g * a + 127) / 255) as u8;
                        dst_px[2] = ((base_b * a + 127) / 255) as u8;
                        dst_px[3] = a as u8;
                    }
                }
            }
            self.draw_pixmap(&pm, g.x, g.y, g.width as f32, g.height as f32, 1.0);
        }
    }
}

/// Builds a closed anti-aliased rounded-rectangle `tiny_skia::Path`.
pub fn trace_rounded_rect_path(x: f32, y: f32, w: f32, h: f32, r: f32) -> Option<Path> {
    if w <= 0.0 || h <= 0.0 {
        return None;
    }
    let rad = r.clamp(0.0, w.min(h) * 0.5);
    if rad <= 1e-4 {
        let rect = Rect::from_xywh(x, y, w, h)?;
        return Some(PathBuilder::from_rect(rect));
    }
    let k = rad * KAPPA;
    let x2 = x + w;
    let y2 = y + h;

    let mut pb = PathBuilder::new();
    pb.move_to(x + rad, y);
    pb.line_to(x2 - rad, y);
    pb.cubic_to(x2 - rad + k, y, x2, y + rad - k, x2, y + rad);
    pb.line_to(x2, y2 - rad);
    pb.cubic_to(x2, y2 - rad + k, x2 - rad + k, y2, x2 - rad, y2);
    pb.line_to(x + rad, y2);
    pb.cubic_to(x + rad - k, y2, x, y2 - rad + k, x, y2 - rad);
    pb.line_to(x, y + rad);
    pb.cubic_to(x, y + rad - k, x + rad - k, y, x + rad, y);
    pb.close();
    pb.finish()
}

/// Builds an open or closed polyline/polygon `tiny_skia::Path`.
pub fn trace_polygon_path(pts: &[(f32, f32)], closed: bool) -> Option<Path> {
    let first = *pts.first()?;
    let mut pb = PathBuilder::new();
    pb.move_to(first.0, first.1);
    for &(px, py) in &pts[1..] {
        pb.line_to(px, py);
    }
    if closed {
        pb.close();
    }
    pb.finish()
}

/// Draws crisp analytical vector icons (`bolt`, `spark`, `arrow`, `check`)
/// centered at `(cx, cy)` within a `size × size` optical box, matching `src/blocks/utils.ts` verbatim.
pub fn draw_accent_icon(
    canvas: &mut Canvas2D,
    kind: AccentIconKind,
    cx: f32,
    cy: f32,
    size: f32,
    color: Color,
) {
    let s = size * 0.5;
    canvas.save();
    canvas.translate(cx, cy);

    match kind {
        AccentIconKind::Bolt => {
            let mut pb = PathBuilder::new();
            pb.move_to(s * 0.14, -s * 0.96);
            pb.line_to(-s * 0.68, s * 0.08);
            pb.line_to(-s * 0.06, s * 0.08);
            pb.line_to(-s * 0.18, s * 0.96);
            pb.line_to(s * 0.68, -s * 0.10);
            pb.line_to(s * 0.06, -s * 0.10);
            pb.close();
            if let Some(path) = pb.finish() {
                let paint = canvas.solid_paint(color);
                canvas.fill_path(&path, &paint);
            }
        }
        AccentIconKind::Spark => {
            let outer = s * 0.96;
            let inner = s * 0.24;
            let mut pb = PathBuilder::new();
            pb.move_to(0.0, -outer);
            pb.quad_to(inner * 0.5, -inner * 0.5, outer, 0.0);
            pb.quad_to(inner * 0.5, inner * 0.5, 0.0, outer);
            pb.quad_to(-inner * 0.5, inner * 0.5, -outer, 0.0);
            pb.quad_to(-inner * 0.5, -inner * 0.5, 0.0, -outer);
            pb.close();
            if let Some(path) = pb.finish() {
                let paint = canvas.solid_paint(color);
                canvas.fill_path(&path, &paint);
            }
        }
        AccentIconKind::Arrow => {
            let lw = (size * 0.13).max(2.5);
            let mut pb = PathBuilder::new();
            pb.move_to(-s * 0.72, 0.0);
            pb.line_to(s * 0.66, 0.0);
            pb.move_to(s * 0.12, -s * 0.54);
            pb.line_to(s * 0.68, 0.0);
            pb.line_to(s * 0.12, s * 0.54);
            if let Some(path) = pb.finish() {
                let paint = canvas.solid_paint(color);
                let stroke = Stroke {
                    width: lw,
                    line_cap: LineCap::Round,
                    line_join: LineJoin::Round,
                    ..Stroke::default()
                };
                canvas.stroke_path(&path, &paint, &stroke);
            }
        }
        AccentIconKind::Check => {
            let lw = (size * 0.14).max(2.5);
            let mut pb = PathBuilder::new();
            pb.move_to(-s * 0.66, s * 0.04);
            pb.line_to(-s * 0.16, s * 0.54);
            pb.line_to(s * 0.70, -s * 0.52);
            if let Some(path) = pb.finish() {
                let paint = canvas.solid_paint(color);
                let stroke = Stroke {
                    width: lw,
                    line_cap: LineCap::Round,
                    line_join: LineJoin::Round,
                    ..Stroke::default()
                };
                canvas.stroke_path(&path, &paint, &stroke);
            }
        }
    }

    canvas.restore();
}

// ---------------------------------------------------------------------------
// Text shaping & vector outline helpers
// ---------------------------------------------------------------------------

struct ShapedGlyph {
    cache_key: CacheKey,
    x: f32,
    y: f32,
}

struct ShapedLine {
    glyphs: Vec<ShapedGlyph>,
    width: f32,
    ascent: f32,
    descent: f32,
}

struct ShapedText {
    lines: Vec<ShapedLine>,
    max_width: f32,
    line_height: f32,
    total_height: f32,
}

struct BitmapGlyph {
    x: f32,
    y: f32,
    width: u32,
    height: u32,
    content: SwashContent,
    data: Vec<u8>,
}

fn pick_installed_family<'a>(
    db: &fontdb::Database,
    candidates: &[&'a str],
    target_weight: u16,
) -> Option<&'a str> {
    // Prefer a candidate that has a face reasonably close to the requested weight.
    let mut first_match: Option<&'a str> = None;
    for &name in candidates {
        let mut found_any = false;
        let mut found_weight = false;
        for face in db.faces() {
            if face
                .families
                .iter()
                .any(|(fam, _)| fam.eq_ignore_ascii_case(name))
            {
                found_any = true;
                if face.weight.0.abs_diff(target_weight) <= 150 {
                    found_weight = true;
                    break;
                }
            }
        }
        if found_weight {
            return Some(name);
        }
        if found_any && first_match.is_none() {
            first_match = Some(name);
        }
    }
    first_match
}

fn resolve_family<'a>(db: &fontdb::Database, family: &'a FontFamily, weight: u16) -> Family<'a> {
    match family {
        FontFamily::Display => {
            const CANDIDATES: &[&str] = &[
                "SF Pro Display",
                "Inter",
                "Helvetica Neue",
                "Avenir Next",
                ".AppleSystemUIFont",
                "Arial",
            ];
            if let Some(name) = pick_installed_family(db, CANDIDATES, weight) {
                Family::Name(name)
            } else {
                Family::SansSerif
            }
        }
        FontFamily::Sans => {
            const CANDIDATES: &[&str] = &[
                "SF Pro Text",
                "Inter",
                "Helvetica Neue",
                ".AppleSystemUIFont",
                "Helvetica",
                "Arial",
            ];
            if let Some(name) = pick_installed_family(db, CANDIDATES, weight) {
                Family::Name(name)
            } else {
                Family::SansSerif
            }
        }
        FontFamily::Mono => {
            const CANDIDATES: &[&str] = &[
                "SF Mono",
                "Menlo",
                "Monaco",
                "Consolas",
                ".AppleSystemUIFontMonospaced",
            ];
            if let Some(name) = pick_installed_family(db, CANDIDATES, weight) {
                Family::Name(name)
            } else {
                Family::Monospace
            }
        }
        FontFamily::Rounded => {
            const CANDIDATES: &[&str] = &[
                "Fredoka",
                "SF Pro Rounded",
                ".AppleSystemUIFontRounded",
                "Arial Rounded MT Bold",
                "Avenir Next",
                "Helvetica Neue",
            ];
            if let Some(name) = pick_installed_family(db, CANDIDATES, weight) {
                Family::Name(name)
            } else {
                Family::SansSerif
            }
        }
        FontFamily::Hand => {
            const CANDIDATES: &[&str] = &[
                "Shantell Sans",
                "Marker Felt",
                "Chalkboard SE",
                "Bradley Hand",
                ".AppleSystemUIFontRounded",
            ];
            if let Some(name) = pick_installed_family(db, CANDIDATES, weight) {
                Family::Name(name)
            } else {
                Family::Cursive
            }
        }
        FontFamily::Custom(name) => Family::Name(name.as_str()),
    }
}

fn shape_text(fs: &mut FontSystem, text: &str, style: &FontStyle) -> ShapedText {
    let font_size = style.size.max(0.5);
    let line_height = font_size * 1.2;
    let family = {
        let fam = resolve_family(fs.db(), &style.family, style.weight);
        // Convert borrowed name into owned String only when needed via separate match.
        match fam {
            Family::Name(n) => Some(n.to_string()),
            _ => None,
        }
    };
    let family_ref = match (&style.family, family.as_deref()) {
        (_, Some(n)) => Family::Name(n),
        (FontFamily::Mono, None) => Family::Monospace,
        (FontFamily::Hand, None) => Family::Cursive,
        _ => Family::SansSerif,
    };

    let attrs = Attrs::new()
        .family(family_ref)
        .weight(Weight(style.weight.clamp(100, 900)))
        .style(if style.italic {
            Style::Italic
        } else {
            Style::Normal
        });

    let metrics = Metrics::new(font_size, line_height);
    let mut buffer = Buffer::new(fs, metrics);
    buffer.set_size(fs, None, None);
    buffer.set_text(fs, text, attrs, Shaping::Advanced);
    buffer.shape_until_scroll(fs, false);

    let tracking = if style.letter_spacing.abs() >= 0.05 {
        style.letter_spacing
    } else {
        0.0
    };

    let mut lines = Vec::new();
    let mut max_width = 0.0_f32;

    for run in buffer.layout_runs() {
        let mut glyphs = Vec::with_capacity(run.glyphs.len());
        let mut prev_start: Option<usize> = None;
        let mut cluster_idx: usize = 0;
        let mut ascent = font_size * 0.80;
        let mut descent = font_size * 0.20;
        let mut got_metrics = false;

        for g in run.glyphs {
            if let Some(prev) = prev_start {
                if g.start != prev {
                    cluster_idx += 1;
                }
            }
            prev_start = Some(g.start);

            if !got_metrics {
                if let Some(font) = fs.get_font(g.font_id) {
                    let m = font.as_swash().metrics(&[]);
                    if m.units_per_em > 0 {
                        let scale = font_size / m.units_per_em as f32;
                        ascent = m.ascent * scale;
                        descent = m.descent.abs() * scale;
                        got_metrics = true;
                    }
                }
            }

            let extra_x = cluster_idx as f32 * tracking;
            let phys = g.physical((0.0, 0.0), 1.0);
            glyphs.push(ShapedGlyph {
                cache_key: phys.cache_key,
                x: g.x + g.x_offset * font_size + extra_x,
                y: g.y - g.y_offset * font_size,
            });
        }

        let extra_total = if prev_start.is_some() {
            cluster_idx as f32 * tracking
        } else {
            0.0
        };
        let line_w = (run.line_w + extra_total).max(0.0);
        if line_w > max_width {
            max_width = line_w;
        }
        lines.push(ShapedLine {
            glyphs,
            width: line_w,
            ascent,
            descent,
        });
    }

    let line_count = lines.len().max(1);
    let total_height = if line_count == 1 {
        font_size
    } else {
        font_size + (line_count - 1) as f32 * line_height
    };

    ShapedText {
        lines,
        max_width,
        line_height,
        total_height,
    }
}

#[inline]
fn align_origin_x(x: f32, width: f32, align: TextAlign) -> f32 {
    match align {
        TextAlign::Left => x,
        TextAlign::Center => x - width * 0.5,
        TextAlign::Right => x - width,
    }
}

#[inline]
fn baseline_origin_y(y: f32, ascent: f32, descent: f32, baseline: TextBaseline) -> f32 {
    match baseline {
        TextBaseline::Alphabetic => y,
        TextBaseline::Top => y + ascent,
        TextBaseline::Middle => y + (ascent - descent) * 0.5,
        TextBaseline::Bottom => y - descent,
    }
}

#[allow(clippy::too_many_arguments)]
fn build_text_geometry(
    fs: &mut FontSystem,
    cache: &mut SwashCache,
    shaped: &ShapedText,
    x: f32,
    y: f32,
    align: TextAlign,
    baseline: TextBaseline,
    _font_size: f32,
) -> (PathBuilder, Vec<BitmapGlyph>) {
    let mut pb = PathBuilder::new();
    let mut fallbacks = Vec::new();

    for (line_idx, line) in shaped.lines.iter().enumerate() {
        let lx = align_origin_x(x, line.width, align);
        let ly = baseline_origin_y(y, line.ascent, line.descent, baseline)
            + line_idx as f32 * shaped.line_height;

        for g in &line.glyphs {
            let gx = lx + g.x;
            let gy = ly + g.y;
            if let Some(commands) = cache.get_outline_commands(fs, g.cache_key) {
                for cmd in commands {
                    match *cmd {
                        GlyphCommand::MoveTo(p) => pb.move_to(gx + p.x, gy - p.y),
                        GlyphCommand::LineTo(p) => pb.line_to(gx + p.x, gy - p.y),
                        GlyphCommand::QuadTo(c, p) => {
                            pb.quad_to(gx + c.x, gy - c.y, gx + p.x, gy - p.y);
                        }
                        GlyphCommand::CurveTo(c1, c2, p) => {
                            pb.cubic_to(
                                gx + c1.x,
                                gy - c1.y,
                                gx + c2.x,
                                gy - c2.y,
                                gx + p.x,
                                gy - p.y,
                            );
                        }
                        GlyphCommand::Close => pb.close(),
                    }
                }
            } else if let Some(img) = cache.get_image(fs, g.cache_key) {
                if img.placement.width > 0 && img.placement.height > 0 {
                    fallbacks.push(BitmapGlyph {
                        x: gx + img.placement.left as f32,
                        y: gy - img.placement.top as f32,
                        width: img.placement.width,
                        height: img.placement.height,
                        content: img.content,
                        data: img.data.clone(),
                    });
                }
            }
        }
    }

    (pb, fallbacks)
}

/// Fast in-place unpremultiply: skips transparent (`a == 0`) and opaque (`a == 255`) pixels.
#[inline]
fn unpremultiply_in_place(data: &mut [u8]) {
    for px in data.chunks_exact_mut(4) {
        let a = px[3];
        if a == 0 || a == 255 {
            continue;
        }
        let inv = (255 * 65536) / (a as u32);
        px[0] = (((px[0] as u32 * inv + 32768) >> 16).min(255)) as u8;
        px[1] = (((px[1] as u32 * inv + 32768) >> 16).min(255)) as u8;
        px[2] = (((px[2] as u32 * inv + 32768) >> 16).min(255)) as u8;
    }
}

// ---------------------------------------------------------------------------
// Separable alpha box-blur passes (used for drop shadows)
// ---------------------------------------------------------------------------

fn box_blur_h(src: &[u8], dst: &mut [u8], w: usize, h: usize, r: usize) {
    let win = (r * 2 + 1) as u32;
    for y in 0..h {
        let row = y * w;
        let mut sum: u32 = src[row] as u32 * (r + 1) as u32;
        for i in 1..=r {
            sum += src[row + i.min(w - 1)] as u32;
        }
        for x in 0..w {
            dst[row + x] = ((sum + (win >> 1)) / win) as u8;
            let add_idx = (x + r + 1).min(w - 1);
            let sub_idx = x.saturating_sub(r);
            sum += src[row + add_idx] as u32;
            sum -= src[row + sub_idx] as u32;
        }
    }
}

fn box_blur_v(src: &[u8], dst: &mut [u8], w: usize, h: usize, r: usize) {
    let win = (r * 2 + 1) as u32;
    for x in 0..w {
        let mut sum: u32 = src[x] as u32 * (r + 1) as u32;
        for i in 1..=r {
            sum += src[i.min(h - 1) * w + x] as u32;
        }
        for y in 0..h {
            dst[y * w + x] = ((sum + (win >> 1)) / win) as u8;
            let add_y = (y + r + 1).min(h - 1);
            let sub_y = y.saturating_sub(r);
            sum += src[add_y * w + x] as u32;
            sum -= src[sub_y * w + x] as u32;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pixel_at(c: &Canvas2D, x: u32, y: u32) -> [u8; 4] {
        let idx = ((y * c.pixel_width() + x) * 4) as usize;
        let d = c.as_premul_rgba();
        [d[idx], d[idx + 1], d[idx + 2], d[idx + 3]]
    }

    #[test]
    fn shapes_gradients_and_straight_unpremul() {
        let mut c = Canvas2D::new(120.0, 80.0, 2.0);
        assert_eq!(c.pixel_width(), 240);
        assert_eq!(c.pixel_height(), 160);

        c.fill_rounded_rect(10.0, 10.0, 100.0, 60.0, 12.0, Color::rgba(255, 0, 0, 0.5));
        let straight = c.as_straight_rgba();
        let center_idx = ((80 * 240 + 120) * 4) as usize;
        assert!(straight[center_idx] >= 250);
        assert_eq!(straight[center_idx + 1], 0);
        assert!(straight[center_idx + 3] >= 126 && straight[center_idx + 3] <= 129);
        // Outside rounded corner remains transparent
        assert_eq!(pixel_at(&c, 21, 21)[3], 0);

        c.fill_linear_gradient_rect(
            10.0,
            10.0,
            100.0,
            60.0,
            8.0,
            10.0,
            10.0,
            110.0,
            10.0,
            &[
                (0.0, Color::rgba(0, 0, 255, 1.0)),
                (1.0, Color::rgba(0, 255, 0, 1.0)),
            ],
        );
        let left_px = pixel_at(&c, 30, 80);
        let right_px = pixel_at(&c, 210, 80);
        assert!(left_px[2] > left_px[1]);
        assert!(right_px[1] > right_px[2]);

        let expected = c.as_straight_rgba();
        assert_eq!(c.into_straight_rgba(), expected);
    }

    #[test]
    fn radial_ellipse_and_vignette_mask() {
        let mut c = Canvas2D::new(200.0, 100.0, 1.0);
        c.fill_radial_gradient_ellipse(
            100.0,
            50.0,
            80.0,
            30.0,
            &[
                (0.0, Color::rgba(255, 255, 255, 1.0)),
                (1.0, Color::rgba(255, 255, 255, 0.0)),
            ],
        );
        assert!(pixel_at(&c, 100, 50)[3] > 240);
        assert_eq!(pixel_at(&c, 100, 5)[3], 0); // Outside vertical radius ry=30
        assert!(pixel_at(&c, 35, 50)[3] > 10); // Inside horizontal radius rx=80

        c.clear(Color::rgba(255, 255, 255, 1.0));
        c.apply_vertical_vignette_mask(0.2, 0.2);
        assert!(pixel_at(&c, 100, 0)[3] < 20);
        assert_eq!(pixel_at(&c, 100, 50)[3], 255);
        assert!(pixel_at(&c, 100, 99)[3] < 20);
    }

    #[test]
    fn clip_and_transform_stack_restore_cleanly() {
        let mut c = Canvas2D::new(100.0, 100.0, 1.0);
        c.save();
        c.clip_rect(20.0, 20.0, 40.0, 40.0);
        c.fill_rect(0.0, 0.0, 100.0, 100.0, Color::rgba(0, 200, 255, 1.0));
        c.restore();

        assert_eq!(pixel_at(&c, 10, 10)[3], 0);
        assert_eq!(pixel_at(&c, 40, 40)[3], 255);
        assert_eq!(pixel_at(&c, 80, 80)[3], 0);

        // After restore, clip is gone
        c.fill_rect(80.0, 80.0, 10.0, 10.0, Color::rgba(255, 0, 0, 1.0));
        assert_eq!(pixel_at(&c, 85, 85)[0], 255);
    }

    #[test]
    fn drop_shadow_blurs_smoothly() {
        let mut c = Canvas2D::new(160.0, 120.0, 1.0);
        c.draw_drop_shadow_rounded_rect(
            40.0,
            30.0,
            80.0,
            60.0,
            12.0,
            0.0,
            8.0,
            16.0,
            Color::rgba(0, 0, 0, 0.6),
        );
        let center_a = pixel_at(&c, 80, 68)[3];
        let edge_a = pixel_at(&c, 80, 102)[3];
        assert!(center_a > 120, "expected strong shadow center, got {center_a}");
        assert!(
            edge_a > 0 && edge_a < center_a,
            "expected soft blurred falloff edge={edge_a}, center={center_a}"
        );
    }

    #[test]
    fn svg_and_accent_icons_render() {
        let mut c = Canvas2D::new(120.0, 60.0, 1.0);
        let svg = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="18" fill="#10B981"/></svg>"##;
        c.draw_svg(svg, 10.0, 10.0, 40.0, 40.0).unwrap();
        let px = pixel_at(&c, 30, 30);
        assert!(px[1] > 150 && px[3] > 240, "expected green SVG fill, got {px:?}");

        for (idx, kind) in [
            AccentIconKind::Bolt,
            AccentIconKind::Spark,
            AccentIconKind::Arrow,
            AccentIconKind::Check,
        ]
        .into_iter()
        .enumerate()
        {
            let mut ic = Canvas2D::new(64.0, 64.0, 1.0);
            draw_accent_icon(&mut ic, kind, 32.0, 32.0, 40.0, Color::rgba(255, 210, 63, 1.0));
            let lit = ic.as_premul_rgba().chunks_exact(4).filter(|p| p[3] > 128).count();
            assert!(lit > 40, "accent icon #{idx} ({kind:?}) rendered too few pixels: {lit}");
        }
    }

    #[test]
    fn typography_measure_fill_gradient_and_stroked() {
        let mut c = Canvas2D::new(400.0, 160.0, 1.0);
        let style = FontStyle::display(48.0, 800).with_letter_spacing(2.0);
        let (w_spaced, h) = c.measure_text("HELLO", &style);
        let (w_plain, _) = c.measure_text("HELLO", &FontStyle::display(48.0, 800));
        assert!(w_spaced > w_plain + 7.0, "tracking did not widen text: {w_spaced} vs {w_plain}");
        assert_eq!(h, 48.0);

        c.draw_text(
            "HELLO",
            200.0,
            40.0,
            &style,
            Color::rgba(255, 255, 255, 1.0),
            TextAlign::Center,
            TextBaseline::Middle,
        );
        let white_px = c
            .as_premul_rgba()
            .chunks_exact(4)
            .filter(|p| p[0] > 200 && p[1] > 200 && p[2] > 200 && p[3] > 200)
            .count();
        assert!(white_px > 400, "expected crisp text pixels, got {white_px}");

        let mut g = Canvas2D::new(360.0, 100.0, 1.0);
        g.draw_text_gradient(
            "MOTION",
            180.0,
            50.0,
            &FontStyle::display(56.0, 700),
            &[Color::rgba(255, 60, 60, 1.0), Color::rgba(60, 120, 255, 1.0)],
            TextAlign::Center,
            TextBaseline::Middle,
        );
        let red_side = g.as_premul_rgba().chunks_exact(4).filter(|p| p[0] > 180 && p[2] < 140 && p[3] > 150).count();
        let blue_side = g.as_premul_rgba().chunks_exact(4).filter(|p| p[2] > 180 && p[0] < 140 && p[3] > 150).count();
        assert!(red_side > 50 && blue_side > 50, "expected gradient endpoints: red={red_side}, blue={blue_side}");

        let mut s = Canvas2D::new(320.0, 100.0, 1.0);
        s.draw_text_stroked(
            "POP!",
            160.0,
            50.0,
            &FontStyle::display(54.0, 800),
            Color::rgba(255, 255, 0, 1.0),
            Color::rgba(20, 20, 20, 1.0),
            8.0,
            TextAlign::Center,
            TextBaseline::Middle,
        );
        let fill_px = s.as_premul_rgba().chunks_exact(4).filter(|p| p[0] > 200 && p[1] > 200 && p[2] < 80).count();
        let stroke_px = s.as_premul_rgba().chunks_exact(4).filter(|p| p[3] > 200 && p[0] < 50 && p[1] < 50).count();
        assert!(fill_px > 100 && stroke_px > 200, "expected fill={fill_px} and stroke={stroke_px}");
    }

    #[test]
    fn loads_bundled_woff2_font_into_fontdb() {
        for ext in ["ttf", "otf", "ttc", "otc", "woff2", "woff", "WOFF2", "WOFF"] {
            assert!(
                is_supported_font_file(FsPath::new(&format!("font.{ext}"))),
                "expected .{ext} to be supported"
            );
        }
        assert!(!is_supported_font_file(FsPath::new("notes.txt")));

        let font_path = FsPath::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../assets/fonts/GoogleSans.woff2");
        assert!(font_path.is_file(), "missing test font {}", font_path.display());

        let mut db = fontdb::Database::new();
        load_font_file_into(&mut db, &font_path).expect("decompress and load GoogleSans.woff2");
        assert!(db.faces().next().is_some(), "expected at least one decoded font face");
    }
}
