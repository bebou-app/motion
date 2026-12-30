//! Native declarative Flexbox UI layout and rendering engine backed by `taffy` 0.7 and
//! [`crate::canvas::Canvas2D`] (`tiny-skia` + `cosmic-text` + `resvg`).
//!
//! Replaces browser `HtmlSurface` (`SVG <foreignObject>`) with a pure-Rust, zero-copy,
//! deterministically hashable UI tree for cards, IDE frames, badges, syntax-highlighted code lines,
//! inline glowing highlight boxes, SVG squiggles, and multi-lobe radial ambient auras.

use std::f32::consts::PI;

use taffy::prelude::*;

use crate::canvas::{Canvas2D, FontFamily, FontStyle, TextAlign, TextBaseline};
use crate::math::{Color, fnv1a64};

/// Main-axis item distribution mapped to `taffy::JustifyContent`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash)]
pub enum Justify {
    #[default]
    Start,
    Center,
    End,
    SpaceBetween,
    SpaceAround,
    SpaceEvenly,
}

impl Justify {
    #[inline]
    fn to_taffy(self) -> JustifyContent {
        match self {
            Justify::Start => JustifyContent::FlexStart,
            Justify::Center => JustifyContent::Center,
            Justify::End => JustifyContent::FlexEnd,
            Justify::SpaceBetween => JustifyContent::SpaceBetween,
            Justify::SpaceAround => JustifyContent::SpaceAround,
            Justify::SpaceEvenly => JustifyContent::SpaceEvenly,
        }
    }

    #[inline]
    fn tag(self) -> u8 {
        match self {
            Justify::Start => 0,
            Justify::Center => 1,
            Justify::End => 2,
            Justify::SpaceBetween => 3,
            Justify::SpaceAround => 4,
            Justify::SpaceEvenly => 5,
        }
    }
}

/// Cross-axis item alignment mapped to `taffy::AlignItems`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash)]
pub enum Align {
    Start,
    Center,
    End,
    #[default]
    Stretch,
    Baseline,
}

impl Align {
    #[inline]
    fn to_taffy(self) -> AlignItems {
        match self {
            Align::Start => AlignItems::FlexStart,
            Align::Center => AlignItems::Center,
            Align::End => AlignItems::FlexEnd,
            Align::Stretch => AlignItems::Stretch,
            Align::Baseline => AlignItems::Baseline,
        }
    }

    #[inline]
    fn tag(self) -> u8 {
        match self {
            Align::Start => 0,
            Align::Center => 1,
            Align::End => 2,
            Align::Stretch => 3,
            Align::Baseline => 4,
        }
    }
}

/// Layout container mode.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash)]
pub enum ContainerMode {
    #[default]
    Column,
    Row,
    /// Overlay stack where direct children default to `position: absolute; inset: 0`.
    Stack,
}

/// Box dimension value (logical pixels or normalized `0.0..=1.0` percentage).
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub enum Dim {
    #[default]
    Auto,
    Px(f32),
    Pct(f32),
}

impl Dim {
    #[inline]
    fn to_taffy(self) -> Dimension {
        match self {
            Dim::Auto => Dimension::Auto,
            Dim::Px(v) => Dimension::Length(v),
            Dim::Pct(p) => Dimension::Percent(p),
        }
    }
}

/// Four-sided logical pixel lengths (padding / margin).
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Edges {
    pub top: f32,
    pub right: f32,
    pub bottom: f32,
    pub left: f32,
}

impl Edges {
    pub const ZERO: Self = Self {
        top: 0.0,
        right: 0.0,
        bottom: 0.0,
        left: 0.0,
    };

    #[inline]
    pub const fn all(v: f32) -> Self {
        Self {
            top: v,
            right: v,
            bottom: v,
            left: v,
        }
    }

    #[inline]
    pub const fn xy(x: f32, y: f32) -> Self {
        Self {
            top: y,
            right: x,
            bottom: y,
            left: x,
        }
    }

    #[inline]
    pub const fn trbl(top: f32, right: f32, bottom: f32, left: f32) -> Self {
        Self {
            top,
            right,
            bottom,
            left,
        }
    }
}

/// Optional absolute positioning offsets (`top`, `right`, `bottom`, `left`).
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Inset {
    pub top: Option<f32>,
    pub right: Option<f32>,
    pub bottom: Option<f32>,
    pub left: Option<f32>,
}

/// Single elliptical radial ambient aura lobe matching CSS `radial-gradient(rx ry at cx% cy%, color, transparent stop%)`.
#[derive(Debug, Clone, PartialEq)]
pub struct RadialAura {
    pub cx_frac: f32,
    pub cy_frac: f32,
    pub rx: f32,
    pub ry: f32,
    pub color: Color,
    /// Normalized stop position in `(0.0, 1.0]` where the color fades to alpha `0`.
    pub falloff_stop: f32,
}

impl RadialAura {
    pub fn new(
        cx_frac: f32,
        cy_frac: f32,
        rx: f32,
        ry: f32,
        color: impl Into<Color>,
        falloff_stop: f32,
    ) -> Self {
        Self {
            cx_frac,
            cy_frac,
            rx,
            ry,
            color: color.into(),
            falloff_stop,
        }
    }
}

/// CSS-style angled linear gradient background (`0deg` = bottom->top, `90deg` = left->right, `180deg` = top->bottom).
#[derive(Debug, Clone, PartialEq)]
pub struct LinearGradientBg {
    pub angle_deg: f32,
    pub stops: Vec<(f32, Color)>,
}

/// Drop or glow shadow around a node's rounded box.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BoxShadow {
    pub dx: f32,
    pub dy: f32,
    pub blur: f32,
    pub color: Color,
}

/// Side-specific or full border stroke definition.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BorderSide {
    pub width: f32,
    pub color: Color,
}

/// Text strikethrough decoration.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Strikethrough {
    pub color: Color,
    pub thickness: f32,
}

/// Complete layout and visual style for any [`UiNode`].
#[derive(Debug, Clone, PartialEq)]
pub struct UiStyle {
    pub width: Dim,
    pub height: Dim,
    pub min_width: Dim,
    pub min_height: Dim,
    pub max_width: Dim,
    pub max_height: Dim,
    pub flex_grow: f32,
    pub flex_shrink: f32,
    pub flex_basis: Dim,
    pub flex_wrap: bool,
    pub padding: Edges,
    pub margin: Edges,
    pub gap_col: f32,
    pub gap_row: f32,
    pub justify: Justify,
    pub align: Align,
    pub align_self: Option<Align>,
    pub position_absolute: bool,
    pub inset: Inset,
    pub bg: Option<Color>,
    pub bg_gradient: Option<LinearGradientBg>,
    pub auras: Vec<RadialAura>,
    pub border: Option<BorderSide>,
    pub border_top: Option<BorderSide>,
    pub border_right: Option<BorderSide>,
    pub border_bottom: Option<BorderSide>,
    pub border_left: Option<BorderSide>,
    pub radius: f32,
    pub opacity: f32,
    pub shadows: Vec<BoxShadow>,
    pub clip: bool,
}

impl Default for UiStyle {
    fn default() -> Self {
        Self {
            width: Dim::Auto,
            height: Dim::Auto,
            min_width: Dim::Auto,
            min_height: Dim::Auto,
            max_width: Dim::Auto,
            max_height: Dim::Auto,
            flex_grow: 0.0,
            flex_shrink: 1.0,
            flex_basis: Dim::Auto,
            flex_wrap: false,
            padding: Edges::ZERO,
            margin: Edges::ZERO,
            gap_col: 0.0,
            gap_row: 0.0,
            justify: Justify::Start,
            align: Align::Stretch,
            align_self: None,
            position_absolute: false,
            inset: Inset::default(),
            bg: None,
            bg_gradient: None,
            auras: Vec::new(),
            border: None,
            border_top: None,
            border_right: None,
            border_bottom: None,
            border_left: None,
            radius: 0.0,
            opacity: 1.0,
            shadows: Vec::new(),
            clip: false,
        }
    }
}

/// Complete typography style for text leaves.
#[derive(Debug, Clone, PartialEq)]
pub struct TextStyle {
    pub family: FontFamily,
    pub size: f32,
    pub weight: u16,
    pub italic: bool,
    pub color: Color,
    pub tracking_px: f32,
    pub tracking_em: f32,
    /// Optional line-height multiplier (defaults to `1.2` matching `Canvas2D`).
    pub line_height: Option<f32>,
    pub align: TextAlign,
    pub strikethrough: Option<Strikethrough>,
}

impl Default for TextStyle {
    fn default() -> Self {
        Self {
            family: FontFamily::Sans,
            size: 24.0,
            weight: 400,
            italic: false,
            color: Color::WHITE,
            tracking_px: 0.0,
            tracking_em: 0.0,
            line_height: None,
            align: TextAlign::Left,
            strikethrough: None,
        }
    }
}

impl TextStyle {
    #[inline]
    fn resolved_letter_spacing(&self) -> f32 {
        self.tracking_px + self.tracking_em * self.size
    }

    #[inline]
    fn to_font_style(&self) -> FontStyle {
        FontStyle {
            family: self.family.clone(),
            size: self.size.max(0.5),
            weight: self.weight,
            italic: self.italic,
            letter_spacing: self.resolved_letter_spacing(),
        }
    }

    #[inline]
    fn line_height_mult(&self) -> f32 {
        self.line_height.unwrap_or(1.2).max(0.5)
    }
}

/// Plain styled text span inside [`UiNode`] created by [`rich_line`].
#[derive(Debug, Clone, PartialEq)]
pub struct RichTextSpan {
    pub text: String,
    pub color: Option<Color>,
    pub weight: Option<u16>,
    pub italic: bool,
    pub font_family: Option<FontFamily>,
    pub size_override: Option<f32>,
    pub strikethrough: Option<Strikethrough>,
}

/// Inline highlighted pill/box span with optional glow ring and SVG underline (e.g., red squiggle).
#[derive(Debug, Clone, PartialEq)]
pub struct RichHighlightSpan {
    pub text: String,
    pub color: Color,
    pub bg: Color,
    pub border_color: Option<Color>,
    pub border_width: f32,
    pub radius: f32,
    pub pad_x: f32,
    pub pad_y: f32,
    pub margin_left: f32,
    pub margin_right: f32,
    pub glow_color: Option<Color>,
    pub glow_blur: f32,
    pub underline_svg: Option<String>,
    pub underline_height: f32,
    pub underline_offset_y: f32,
    pub weight: Option<u16>,
    pub font_family: Option<FontFamily>,
    pub size_override: Option<f32>,
    pub strikethrough: Option<Strikethrough>,
}

/// Inline trailing pill badge (e.g., `2 MINORS BEHIND`, `HELD BY SEMVER`, `AI AGENTS`).
#[derive(Debug, Clone, PartialEq)]
pub struct RichBadgeSpan {
    pub text: String,
    pub color: Color,
    pub bg: Color,
    pub border_color: Option<Color>,
    pub border_width: f32,
    pub radius: f32,
    pub pad_x: f32,
    pub pad_y: f32,
    pub margin_left: f32,
    pub margin_right: f32,
    pub size: f32,
    pub weight: u16,
    pub font_family: FontFamily,
    pub tracking_px: f32,
    pub tracking_em: f32,
    pub uppercase: bool,
    pub glow_color: Option<Color>,
    pub glow_blur: f32,
}

/// Inline crisp vector SVG span inside a [`rich_line`].
#[derive(Debug, Clone, PartialEq)]
pub struct RichSvgSpan {
    pub svg_str: String,
    pub width: f32,
    pub height: f32,
    pub margin_left: f32,
    pub margin_right: f32,
}

/// Inline circular status dot inside a [`rich_line`].
#[derive(Debug, Clone, PartialEq)]
pub struct RichDotSpan {
    pub radius: f32,
    pub color: Color,
    pub glow_color: Option<Color>,
    pub glow_blur: f32,
    pub margin_left: f32,
    pub margin_right: f32,
}

/// Heterogeneous inline flow element inside [`rich_line`].
#[derive(Debug, Clone, PartialEq)]
pub enum RichSpan {
    Text(RichTextSpan),
    Highlight(RichHighlightSpan),
    Badge(RichBadgeSpan),
    Svg(RichSvgSpan),
    Dot(RichDotSpan),
}

impl RichSpan {
    /// Creates a plain styled text span inheriting the parent `rich_line`'s font defaults.
    pub fn text(s: impl Into<String>) -> Self {
        Self::Text(RichTextSpan {
            text: s.into(),
            color: None,
            weight: None,
            italic: false,
            font_family: None,
            size_override: None,
            strikethrough: None,
        })
    }

    /// Creates a styled text span with an explicit color.
    pub fn colored(s: impl Into<String>, color: impl Into<Color>) -> Self {
        Self::Text(RichTextSpan {
            text: s.into(),
            color: Some(color.into()),
            weight: None,
            italic: false,
            font_family: None,
            size_override: None,
            strikethrough: None,
        })
    }

    /// Creates an inline highlighted code box span (`.tok-amber.lit`, `.tok-green.lit`, `.tok-err.lit`).
    pub fn highlight(s: impl Into<String>) -> Self {
        Self::Highlight(RichHighlightSpan {
            text: s.into(),
            color: Color::WHITE,
            bg: Color::rgba(255, 255, 255, 0.14),
            border_color: None,
            border_width: 0.0,
            radius: 10.0,
            pad_x: 12.0,
            pad_y: 4.0,
            margin_left: 0.0,
            margin_right: 0.0,
            glow_color: None,
            glow_blur: 22.0,
            underline_svg: None,
            underline_height: 18.0,
            underline_offset_y: -8.0,
            weight: None,
            font_family: None,
            size_override: None,
            strikethrough: None,
        })
    }

    /// Creates an inline badge pill span (e.g., `2 MINORS BEHIND`, `HELD BY SEMVER`).
    pub fn badge(s: impl Into<String>) -> Self {
        Self::Badge(RichBadgeSpan {
            text: s.into(),
            color: Color::from_hex("#F8FAFC"),
            bg: Color::rgba(255, 255, 255, 0.08),
            border_color: Some(Color::rgba(255, 255, 255, 0.18)),
            border_width: 1.5,
            radius: 999.0,
            pad_x: 18.0,
            pad_y: 7.0,
            margin_left: 18.0,
            margin_right: 0.0,
            size: 24.0,
            weight: 800,
            font_family: FontFamily::Sans,
            tracking_px: 0.0,
            tracking_em: 0.03,
            uppercase: false,
            glow_color: None,
            glow_blur: 18.0,
        })
    }

    /// Creates an inline SVG span rendered via `resvg`.
    pub fn svg(svg_str: impl Into<String>, width: f32, height: f32) -> Self {
        Self::Svg(RichSvgSpan {
            svg_str: svg_str.into(),
            width,
            height,
            margin_left: 0.0,
            margin_right: 0.0,
        })
    }

    /// Creates an inline circular status dot span.
    pub fn dot(radius: f32, color: impl Into<Color>) -> Self {
        Self::Dot(RichDotSpan {
            radius,
            color: color.into(),
            glow_color: None,
            glow_blur: 12.0,
            margin_left: 0.0,
            margin_right: 0.0,
        })
    }

    pub fn color(mut self, c: impl Into<Color>) -> Self {
        let col = c.into();
        match &mut self {
            RichSpan::Text(s) => s.color = Some(col),
            RichSpan::Highlight(s) => s.color = col,
            RichSpan::Badge(s) => s.color = col,
            RichSpan::Dot(s) => s.color = col,
            RichSpan::Svg(_) => {}
        }
        self
    }

    pub fn bg(mut self, c: impl Into<Color>) -> Self {
        let col = c.into();
        match &mut self {
            RichSpan::Highlight(s) => s.bg = col,
            RichSpan::Badge(s) => s.bg = col,
            _ => {}
        }
        self
    }

    pub fn border(mut self, width: f32, color: impl Into<Color>) -> Self {
        let col = color.into();
        match &mut self {
            RichSpan::Highlight(s) => {
                s.border_width = width;
                s.border_color = Some(col);
            }
            RichSpan::Badge(s) => {
                s.border_width = width;
                s.border_color = Some(col);
            }
            _ => {}
        }
        self
    }

    pub fn radius(mut self, r: f32) -> Self {
        match &mut self {
            RichSpan::Highlight(s) => s.radius = r,
            RichSpan::Badge(s) => s.radius = r,
            RichSpan::Dot(s) => s.radius = r,
            _ => {}
        }
        self
    }

    pub fn pad(mut self, x: f32, y: f32) -> Self {
        match &mut self {
            RichSpan::Highlight(s) => {
                s.pad_x = x;
                s.pad_y = y;
            }
            RichSpan::Badge(s) => {
                s.pad_x = x;
                s.pad_y = y;
            }
            _ => {}
        }
        self
    }

    pub fn margin_left(mut self, ml: f32) -> Self {
        match &mut self {
            RichSpan::Highlight(s) => s.margin_left = ml,
            RichSpan::Badge(s) => s.margin_left = ml,
            RichSpan::Svg(s) => s.margin_left = ml,
            RichSpan::Dot(s) => s.margin_left = ml,
            RichSpan::Text(_) => {}
        }
        self
    }

    pub fn margin_right(mut self, mr: f32) -> Self {
        match &mut self {
            RichSpan::Highlight(s) => s.margin_right = mr,
            RichSpan::Badge(s) => s.margin_right = mr,
            RichSpan::Svg(s) => s.margin_right = mr,
            RichSpan::Dot(s) => s.margin_right = mr,
            RichSpan::Text(_) => {}
        }
        self
    }

    pub fn glow(mut self, color: impl Into<Color>, blur: f32) -> Self {
        let col = color.into();
        match &mut self {
            RichSpan::Highlight(s) => {
                s.glow_color = Some(col);
                s.glow_blur = blur;
            }
            RichSpan::Badge(s) => {
                s.glow_color = Some(col);
                s.glow_blur = blur;
            }
            RichSpan::Dot(s) => {
                s.glow_color = Some(col);
                s.glow_blur = blur;
            }
            _ => {}
        }
        self
    }

    pub fn underline_svg(mut self, svg_str: impl Into<String>) -> Self {
        if let RichSpan::Highlight(s) = &mut self {
            let markup = svg_str.into();
            s.underline_svg = if markup.is_empty() {
                None
            } else {
                Some(markup)
            };
        }
        self
    }

    pub fn underline_height(mut self, h: f32) -> Self {
        if let RichSpan::Highlight(s) = &mut self {
            s.underline_height = h;
        }
        self
    }

    pub fn weight(mut self, w: u16) -> Self {
        match &mut self {
            RichSpan::Text(s) => s.weight = Some(w),
            RichSpan::Highlight(s) => s.weight = Some(w),
            RichSpan::Badge(s) => s.weight = w,
            _ => {}
        }
        self
    }

    pub fn bold(self) -> Self {
        self.weight(700)
    }

    pub fn semibold(self) -> Self {
        self.weight(600)
    }

    pub fn medium(self) -> Self {
        self.weight(500)
    }

    pub fn italic(mut self) -> Self {
        if let RichSpan::Text(s) = &mut self {
            s.italic = true;
        }
        self
    }

    pub fn font_family(mut self, family: FontFamily) -> Self {
        match &mut self {
            RichSpan::Text(s) => s.font_family = Some(family),
            RichSpan::Highlight(s) => s.font_family = Some(family),
            RichSpan::Badge(s) => s.font_family = family,
            _ => {}
        }
        self
    }

    pub fn size(mut self, px: f32) -> Self {
        match &mut self {
            RichSpan::Text(s) => s.size_override = Some(px),
            RichSpan::Highlight(s) => s.size_override = Some(px),
            RichSpan::Badge(s) => s.size = px,
            _ => {}
        }
        self
    }

    pub fn tracking_em(mut self, em: f32) -> Self {
        if let RichSpan::Badge(s) = &mut self {
            s.tracking_em = em;
        }
        self
    }

    pub fn tracking_px(mut self, px: f32) -> Self {
        if let RichSpan::Badge(s) = &mut self {
            s.tracking_px = px;
        }
        self
    }

    pub fn uppercase(mut self, yes: bool) -> Self {
        if let RichSpan::Badge(s) = &mut self {
            s.uppercase = yes;
        }
        self
    }

    pub fn strikethrough(mut self, color: impl Into<Color>, thickness: f32) -> Self {
        let st = Some(Strikethrough {
            color: color.into(),
            thickness,
        });
        match &mut self {
            RichSpan::Text(s) => s.strikethrough = st,
            RichSpan::Highlight(s) => s.strikethrough = st,
            _ => {}
        }
        self
    }
}

/// Content variant of a [`UiNode`].
#[derive(Debug, Clone, PartialEq)]
pub enum UiKind {
    Container {
        mode: ContainerMode,
        children: Vec<UiNode>,
    },
    Spacer,
    Text {
        content: String,
        style: TextStyle,
    },
    RichLine {
        base_size: f32,
        base_family: FontFamily,
        base_weight: u16,
        base_color: Color,
        tracking_px: f32,
        tracking_em: f32,
        line_height: f32,
        gap: f32,
        spans: Vec<RichSpan>,
    },
    Svg {
        markup: String,
        width: f32,
        height: f32,
    },
    Dot {
        diameter: f32,
        color: Color,
        glow_color: Option<Color>,
        glow_radius: f32,
    },
    Divider {
        thickness: f32,
        color: Color,
    },
}

/// A declarative UI node combining layout/visual [`UiStyle`] with its content [`UiKind`].
#[derive(Debug, Clone, PartialEq)]
pub struct UiNode {
    pub style: UiStyle,
    pub kind: UiKind,
}

// ---------------------------------------------------------------------------
// Top-level constructors
// ---------------------------------------------------------------------------

/// Vertical flexbox container (`flex-direction: column`).
pub fn col() -> UiNode {
    UiNode {
        style: UiStyle::default(),
        kind: UiKind::Container {
            mode: ContainerMode::Column,
            children: Vec::new(),
        },
    }
}

/// Horizontal flexbox container (`flex-direction: row`).
pub fn row() -> UiNode {
    UiNode {
        style: UiStyle::default(),
        kind: UiKind::Container {
            mode: ContainerMode::Row,
            children: Vec::new(),
        },
    }
}

/// Overlay stack container where direct children default to `position: absolute; inset: 0`.
pub fn stack() -> UiNode {
    UiNode {
        style: UiStyle::default(),
        kind: UiKind::Container {
            mode: ContainerMode::Stack,
            children: Vec::new(),
        },
    }
}

/// Generic styled box container (column layout by default).
pub fn box_() -> UiNode {
    col()
}

/// Flexible empty spacer (`flex-grow: 1`).
pub fn spacer() -> UiNode {
    UiNode {
        style: UiStyle {
            flex_grow: 1.0,
            flex_shrink: 1.0,
            flex_basis: Dim::Px(0.0),
            ..UiStyle::default()
        },
        kind: UiKind::Spacer,
    }
}

/// Sans-serif text node (`FontFamily::Sans`).
pub fn text(s: impl Into<String>) -> UiNode {
    UiNode {
        style: UiStyle::default(),
        kind: UiKind::Text {
            content: s.into(),
            style: TextStyle {
                family: FontFamily::Sans,
                ..TextStyle::default()
            },
        },
    }
}

/// Monospace text node (`FontFamily::Mono`).
pub fn mono(s: impl Into<String>) -> UiNode {
    UiNode {
        style: UiStyle::default(),
        kind: UiKind::Text {
            content: s.into(),
            style: TextStyle {
                family: FontFamily::Mono,
                ..TextStyle::default()
            },
        },
    }
}

/// Display typography text node (`FontFamily::Display`).
pub fn display(s: impl Into<String>) -> UiNode {
    UiNode {
        style: UiStyle::default(),
        kind: UiKind::Text {
            content: s.into(),
            style: TextStyle {
                family: FontFamily::Display,
                ..TextStyle::default()
            },
        },
    }
}

/// Horizontal baseline-aligned flow of styled text, inline highlight boxes, squiggles, badges, SVGs, and dots.
pub fn rich_line() -> UiNode {
    UiNode {
        style: UiStyle::default(),
        kind: UiKind::RichLine {
            base_size: 28.0,
            base_family: FontFamily::Mono,
            base_weight: 600,
            base_color: Color::from_hex("#F8FAFC"),
            tracking_px: 0.0,
            tracking_em: -0.02,
            line_height: 1.48,
            gap: 0.0,
            spans: Vec::new(),
        },
    }
}

/// Rounded monospace badge widget. Styling methods like `.color(...)`, `.size(...)`, `.weight(...)`,
/// and `.tracking_em(...)` forward automatically to its inner label node.
pub fn pill(label: impl Into<String>) -> UiNode {
    let txt = mono(label)
        .size(22.0)
        .weight(700)
        .tracking_em(0.05)
        .color(Color::from_hex("#F8FAFC"));
    row()
        .center()
        .padding_xy(18.0, 9.0)
        .radius(999.0)
        .bg(Color::rgba(255, 255, 255, 0.07))
        .border(1.0, Color::rgba(255, 255, 255, 0.14))
        .flex_shrink(0.0)
        .child(txt)
}

/// Circular status dot widget with optional radial glow via `.glow(color, radius)`.
pub fn dot(diameter: f32, color: impl Into<Color>) -> UiNode {
    UiNode {
        style: UiStyle {
            width: Dim::Px(diameter),
            height: Dim::Px(diameter),
            flex_shrink: 0.0,
            ..UiStyle::default()
        },
        kind: UiKind::Dot {
            diameter,
            color: color.into(),
            glow_color: None,
            glow_radius: 0.0,
        },
    }
}

/// Crisp vector SVG node rendered via `resvg` / `Canvas2D::draw_svg`.
pub fn svg(svg_str: impl Into<String>, width: f32, height: f32) -> UiNode {
    UiNode {
        style: UiStyle {
            width: Dim::Px(width),
            height: Dim::Px(height),
            flex_shrink: 0.0,
            ..UiStyle::default()
        },
        kind: UiKind::Svg {
            markup: svg_str.into(),
            width,
            height,
        },
    }
}

/// Solid hairline divider spanning full cross-axis width.
pub fn divider(thickness: f32, color: impl Into<Color>) -> UiNode {
    UiNode {
        style: UiStyle {
            width: Dim::Pct(1.0),
            height: Dim::Px(thickness),
            flex_shrink: 0.0,
            ..UiStyle::default()
        },
        kind: UiKind::Divider {
            thickness,
            color: color.into(),
        },
    }
}

// ---------------------------------------------------------------------------
// Fluent builder API on UiNode
// ---------------------------------------------------------------------------

impl UiNode {
    // --- Children ---

    pub fn child(mut self, node: UiNode) -> Self {
        if let UiKind::Container { children, .. } = &mut self.kind {
            children.push(node);
        }
        self
    }

    pub fn children(mut self, nodes: impl IntoIterator<Item = UiNode>) -> Self {
        if let UiKind::Container { children, .. } = &mut self.kind {
            children.extend(nodes);
        }
        self
    }

    // --- Sizing & Flex ---

    pub fn width(mut self, px: f32) -> Self {
        self.style.width = Dim::Px(px);
        self
    }

    pub fn height(mut self, px: f32) -> Self {
        self.style.height = Dim::Px(px);
        self
    }

    pub fn size_wh(mut self, w: f32, h: f32) -> Self {
        self.style.width = Dim::Px(w);
        self.style.height = Dim::Px(h);
        self
    }

    pub fn width_pct(mut self, frac: f32) -> Self {
        self.style.width = Dim::Pct(frac);
        self
    }

    pub fn height_pct(mut self, frac: f32) -> Self {
        self.style.height = Dim::Pct(frac);
        self
    }

    pub fn min_width(mut self, px: f32) -> Self {
        self.style.min_width = Dim::Px(px);
        self
    }

    pub fn min_height(mut self, px: f32) -> Self {
        self.style.min_height = Dim::Px(px);
        self
    }

    pub fn max_width(mut self, px: f32) -> Self {
        self.style.max_width = Dim::Px(px);
        self
    }

    pub fn max_height(mut self, px: f32) -> Self {
        self.style.max_height = Dim::Px(px);
        self
    }

    pub fn full_size(mut self) -> Self {
        self.style.width = Dim::Pct(1.0);
        self.style.height = Dim::Pct(1.0);
        self
    }

    pub fn full_width(mut self) -> Self {
        self.style.width = Dim::Pct(1.0);
        self
    }

    pub fn full_height(mut self) -> Self {
        self.style.height = Dim::Pct(1.0);
        self
    }

    pub fn flex_grow(mut self, v: f32) -> Self {
        self.style.flex_grow = v;
        self
    }

    pub fn flex_shrink(mut self, v: f32) -> Self {
        self.style.flex_shrink = v;
        self
    }

    pub fn flex_basis(mut self, px: f32) -> Self {
        self.style.flex_basis = Dim::Px(px);
        self
    }

    pub fn flex_wrap(mut self, wrap: bool) -> Self {
        self.style.flex_wrap = wrap;
        self
    }

    // --- Spacing ---

    pub fn padding(mut self, all: f32) -> Self {
        self.style.padding = Edges::all(all);
        self
    }

    pub fn padding_xy(mut self, x: f32, y: f32) -> Self {
        self.style.padding = Edges::xy(x, y);
        self
    }

    pub fn padding_trbl(mut self, top: f32, right: f32, bottom: f32, left: f32) -> Self {
        self.style.padding = Edges::trbl(top, right, bottom, left);
        self
    }

    pub fn margin(mut self, all: f32) -> Self {
        self.style.margin = Edges::all(all);
        self
    }

    pub fn margin_xy(mut self, x: f32, y: f32) -> Self {
        self.style.margin = Edges::xy(x, y);
        self
    }

    pub fn margin_trbl(mut self, top: f32, right: f32, bottom: f32, left: f32) -> Self {
        self.style.margin = Edges::trbl(top, right, bottom, left);
        self
    }

    pub fn gap(mut self, px: f32) -> Self {
        self.style.gap_col = px;
        self.style.gap_row = px;
        if let UiKind::RichLine { gap, .. } = &mut self.kind {
            *gap = px;
        }
        self
    }

    pub fn gap_xy(mut self, col_gap: f32, row_gap: f32) -> Self {
        self.style.gap_col = col_gap;
        self.style.gap_row = row_gap;
        self
    }

    // --- Alignment ---

    pub fn justify(mut self, j: Justify) -> Self {
        self.style.justify = j;
        self
    }

    pub fn align(mut self, a: Align) -> Self {
        self.style.align = a;
        self
    }

    pub fn align_self(mut self, a: Align) -> Self {
        self.style.align_self = Some(a);
        self
    }

    pub fn center(mut self) -> Self {
        self.style.justify = Justify::Center;
        self.style.align = Align::Center;
        self
    }

    // --- Absolute positioning ---

    pub fn position_absolute(mut self) -> Self {
        self.style.position_absolute = true;
        self
    }

    pub fn inset(
        mut self,
        top: Option<f32>,
        right: Option<f32>,
        bottom: Option<f32>,
        left: Option<f32>,
    ) -> Self {
        self.style.inset = Inset {
            top,
            right,
            bottom,
            left,
        };
        self
    }

    pub fn inset_all(mut self, px: f32) -> Self {
        self.style.inset = Inset {
            top: Some(px),
            right: Some(px),
            bottom: Some(px),
            left: Some(px),
        };
        self
    }

    pub fn top(mut self, px: f32) -> Self {
        self.style.inset.top = Some(px);
        self
    }

    pub fn right(mut self, px: f32) -> Self {
        self.style.inset.right = Some(px);
        self
    }

    pub fn bottom(mut self, px: f32) -> Self {
        self.style.inset.bottom = Some(px);
        self
    }

    pub fn left(mut self, px: f32) -> Self {
        self.style.inset.left = Some(px);
        self
    }

    // --- Paint & Box Model ---

    pub fn bg(mut self, color: impl Into<Color>) -> Self {
        self.style.bg = Some(color.into());
        self
    }

    pub fn bg_linear_gradient(
        mut self,
        angle_deg: f32,
        stops: impl IntoIterator<Item = (f32, Color)>,
    ) -> Self {
        self.style.bg_gradient = Some(LinearGradientBg {
            angle_deg,
            stops: stops.into_iter().collect(),
        });
        self
    }

    pub fn bg_radial_auras(mut self, auras: Vec<RadialAura>) -> Self {
        self.style.auras = auras;
        self
    }

    pub fn add_radial_aura(mut self, aura: RadialAura) -> Self {
        self.style.auras.push(aura);
        self
    }

    pub fn border(mut self, width: f32, color: impl Into<Color>) -> Self {
        self.style.border = Some(BorderSide {
            width,
            color: color.into(),
        });
        self
    }

    pub fn border_top(mut self, width: f32, color: impl Into<Color>) -> Self {
        self.style.border_top = Some(BorderSide {
            width,
            color: color.into(),
        });
        self
    }

    pub fn border_right(mut self, width: f32, color: impl Into<Color>) -> Self {
        self.style.border_right = Some(BorderSide {
            width,
            color: color.into(),
        });
        self
    }

    pub fn border_bottom(mut self, width: f32, color: impl Into<Color>) -> Self {
        self.style.border_bottom = Some(BorderSide {
            width,
            color: color.into(),
        });
        self
    }

    pub fn border_left(mut self, width: f32, color: impl Into<Color>) -> Self {
        self.style.border_left = Some(BorderSide {
            width,
            color: color.into(),
        });
        self
    }

    pub fn radius(mut self, r: f32) -> Self {
        self.style.radius = r;
        self
    }

    pub fn opacity(mut self, a: f32) -> Self {
        self.style.opacity = a.clamp(0.0, 1.0);
        self
    }

    pub fn shadow(mut self, dx: f32, dy: f32, blur: f32, color: impl Into<Color>) -> Self {
        self.style.shadows.push(BoxShadow {
            dx,
            dy,
            blur,
            color: color.into(),
        });
        self
    }

    pub fn clip(mut self, enabled: bool) -> Self {
        self.style.clip = enabled;
        self
    }

    // --- Typography & Pill/Dot Forwarding ---

    /// Sets font size in logical pixels for `Text`, `RichLine`, or single-label `pill` containers.
    pub fn size(mut self, px: f32) -> Self {
        match &mut self.kind {
            UiKind::Text { style, .. } => style.size = px,
            UiKind::RichLine { base_size, .. } => *base_size = px,
            UiKind::Container { children, .. } => {
                if let Some(first) = children.first_mut()
                    && matches!(first.kind, UiKind::Text { .. })
                {
                    let taken = std::mem::replace(first, spacer());
                    *first = taken.size(px);
                }
            }
            _ => {}
        }
        self
    }

    pub fn weight(mut self, w: u16) -> Self {
        match &mut self.kind {
            UiKind::Text { style, .. } => style.weight = w,
            UiKind::RichLine { base_weight, .. } => *base_weight = w,
            UiKind::Container { children, .. } => {
                if let Some(first) = children.first_mut()
                    && matches!(first.kind, UiKind::Text { .. })
                {
                    let taken = std::mem::replace(first, spacer());
                    *first = taken.weight(w);
                }
            }
            _ => {}
        }
        self
    }

    pub fn bold(self) -> Self {
        self.weight(700)
    }

    pub fn semibold(self) -> Self {
        self.weight(600)
    }

    pub fn medium(self) -> Self {
        self.weight(500)
    }

    pub fn italic(mut self) -> Self {
        match &mut self.kind {
            UiKind::Text { style, .. } => style.italic = true,
            UiKind::Container { children, .. } => {
                if let Some(first) = children.first_mut()
                    && matches!(first.kind, UiKind::Text { .. })
                {
                    let taken = std::mem::replace(first, spacer());
                    *first = taken.italic();
                }
            }
            _ => {}
        }
        self
    }

    pub fn font_family(mut self, family: FontFamily) -> Self {
        match &mut self.kind {
            UiKind::Text { style, .. } => style.family = family,
            UiKind::RichLine { base_family, .. } => *base_family = family,
            UiKind::Container { children, .. } => {
                if let Some(first) = children.first_mut()
                    && matches!(first.kind, UiKind::Text { .. })
                {
                    let taken = std::mem::replace(first, spacer());
                    *first = taken.font_family(family);
                }
            }
            _ => {}
        }
        self
    }

    pub fn color(mut self, c: impl Into<Color>) -> Self {
        let col = c.into();
        match &mut self.kind {
            UiKind::Text { style, .. } => style.color = col,
            UiKind::RichLine { base_color, .. } => *base_color = col,
            UiKind::Dot { color, .. } => *color = col,
            UiKind::Divider { color, .. } => *color = col,
            UiKind::Container { children, .. } => {
                if let Some(first) = children.first_mut()
                    && matches!(first.kind, UiKind::Text { .. })
                {
                    let taken = std::mem::replace(first, spacer());
                    *first = taken.color(col);
                }
            }
            _ => {}
        }
        self
    }

    /// Sets letter spacing in logical pixels (alias for [`UiNode::tracking_px`]).
    pub fn tracking(self, px: f32) -> Self {
        self.tracking_px(px)
    }

    pub fn tracking_px(mut self, px: f32) -> Self {
        match &mut self.kind {
            UiKind::Text { style, .. } => style.tracking_px = px,
            UiKind::RichLine { tracking_px, .. } => *tracking_px = px,
            UiKind::Container { children, .. } => {
                if let Some(first) = children.first_mut()
                    && matches!(first.kind, UiKind::Text { .. })
                {
                    let taken = std::mem::replace(first, spacer());
                    *first = taken.tracking_px(px);
                }
            }
            _ => {}
        }
        self
    }

    pub fn tracking_em(mut self, em: f32) -> Self {
        match &mut self.kind {
            UiKind::Text { style, .. } => style.tracking_em = em,
            UiKind::RichLine { tracking_em, .. } => *tracking_em = em,
            UiKind::Container { children, .. } => {
                if let Some(first) = children.first_mut()
                    && matches!(first.kind, UiKind::Text { .. })
                {
                    let taken = std::mem::replace(first, spacer());
                    *first = taken.tracking_em(em);
                }
            }
            _ => {}
        }
        self
    }

    pub fn line_height(mut self, mult: f32) -> Self {
        match &mut self.kind {
            UiKind::Text { style, .. } => style.line_height = Some(mult),
            UiKind::RichLine { line_height, .. } => *line_height = mult,
            _ => {}
        }
        self
    }

    pub fn text_align(mut self, align: TextAlign) -> Self {
        if let UiKind::Text { style, .. } = &mut self.kind {
            style.align = align;
        }
        self
    }

    pub fn strikethrough(mut self, color: impl Into<Color>, thickness: f32) -> Self {
        if let UiKind::Text { style, .. } = &mut self.kind {
            style.strikethrough = Some(Strikethrough {
                color: color.into(),
                thickness,
            });
        }
        self
    }

    /// Adds a radial glow halo behind a `dot` widget.
    pub fn glow(mut self, color: impl Into<Color>, radius: f32) -> Self {
        if let UiKind::Dot {
            glow_color,
            glow_radius,
            ..
        } = &mut self.kind
        {
            *glow_color = Some(color.into());
            *glow_radius = radius;
        }
        self
    }

    // --- RichLine spans ---

    pub fn span(mut self, span: RichSpan) -> Self {
        if let UiKind::RichLine { spans, .. } = &mut self.kind {
            spans.push(span);
        }
        self
    }

    pub fn spans(mut self, items: impl IntoIterator<Item = RichSpan>) -> Self {
        if let UiKind::RichLine { spans, .. } = &mut self.kind {
            spans.extend(items);
        }
        self
    }

    // --- Deterministic structural hash ---

    /// Computes a deterministic 64-bit FNV-1a hash over the entire UI tree's layout,
    /// visual styles, text, spans, SVGs, and opacity for GPU texture caching.
    pub fn content_hash(&self) -> u64 {
        let mut buf = Vec::with_capacity(256);
        write_node_hash(self, &mut buf);
        fnv1a64(&buf)
    }
}

// ---------------------------------------------------------------------------
// Structural hashing helpers
// ---------------------------------------------------------------------------

#[inline]
fn push_u8(buf: &mut Vec<u8>, v: u8) {
    buf.push(v);
}

#[inline]
fn push_bool(buf: &mut Vec<u8>, v: bool) {
    buf.push(if v { 1 } else { 0 });
}

#[inline]
fn push_u16(buf: &mut Vec<u8>, v: u16) {
    buf.extend_from_slice(&v.to_le_bytes());
}

#[inline]
fn push_u32(buf: &mut Vec<u8>, v: u32) {
    buf.extend_from_slice(&v.to_le_bytes());
}

#[inline]
fn push_f32(buf: &mut Vec<u8>, v: f32) {
    // Normalize -0.0 to +0.0 for canonical hashing.
    let norm = if v == 0.0 { 0.0 } else { v };
    buf.extend_from_slice(&norm.to_bits().to_le_bytes());
}

#[inline]
fn push_opt_f32(buf: &mut Vec<u8>, v: Option<f32>) {
    match v {
        Some(x) => {
            push_u8(buf, 1);
            push_f32(buf, x);
        }
        None => push_u8(buf, 0),
    }
}

#[inline]
fn push_str(buf: &mut Vec<u8>, s: &str) {
    push_u32(buf, s.len() as u32);
    buf.extend_from_slice(s.as_bytes());
}

#[inline]
fn push_color(buf: &mut Vec<u8>, c: Color) {
    push_f32(buf, c.r);
    push_f32(buf, c.g);
    push_f32(buf, c.b);
    push_f32(buf, c.a);
}

#[inline]
fn push_opt_color(buf: &mut Vec<u8>, c: Option<Color>) {
    match c {
        Some(col) => {
            push_u8(buf, 1);
            push_color(buf, col);
        }
        None => push_u8(buf, 0),
    }
}

#[inline]
fn push_dim(buf: &mut Vec<u8>, d: Dim) {
    match d {
        Dim::Auto => push_u8(buf, 0),
        Dim::Px(v) => {
            push_u8(buf, 1);
            push_f32(buf, v);
        }
        Dim::Pct(p) => {
            push_u8(buf, 2);
            push_f32(buf, p);
        }
    }
}

#[inline]
fn push_edges(buf: &mut Vec<u8>, e: Edges) {
    push_f32(buf, e.top);
    push_f32(buf, e.right);
    push_f32(buf, e.bottom);
    push_f32(buf, e.left);
}

#[inline]
fn push_border(buf: &mut Vec<u8>, b: Option<BorderSide>) {
    match b {
        Some(side) => {
            push_u8(buf, 1);
            push_f32(buf, side.width);
            push_color(buf, side.color);
        }
        None => push_u8(buf, 0),
    }
}

#[inline]
fn push_font_family(buf: &mut Vec<u8>, f: &FontFamily) {
    match f {
        FontFamily::Display => push_u8(buf, 0),
        FontFamily::Sans => push_u8(buf, 1),
        FontFamily::Mono => push_u8(buf, 2),
        FontFamily::Rounded => push_u8(buf, 3),
        FontFamily::Hand => push_u8(buf, 4),
        FontFamily::Custom(name) => {
            push_u8(buf, 5);
            push_str(buf, name);
        }
    }
}

#[inline]
fn push_strikethrough(buf: &mut Vec<u8>, st: Option<Strikethrough>) {
    match st {
        Some(s) => {
            push_u8(buf, 1);
            push_color(buf, s.color);
            push_f32(buf, s.thickness);
        }
        None => push_u8(buf, 0),
    }
}

fn write_style_hash(s: &UiStyle, buf: &mut Vec<u8>) {
    push_dim(buf, s.width);
    push_dim(buf, s.height);
    push_dim(buf, s.min_width);
    push_dim(buf, s.min_height);
    push_dim(buf, s.max_width);
    push_dim(buf, s.max_height);
    push_f32(buf, s.flex_grow);
    push_f32(buf, s.flex_shrink);
    push_dim(buf, s.flex_basis);
    push_bool(buf, s.flex_wrap);
    push_edges(buf, s.padding);
    push_edges(buf, s.margin);
    push_f32(buf, s.gap_col);
    push_f32(buf, s.gap_row);
    push_u8(buf, s.justify.tag());
    push_u8(buf, s.align.tag());
    match s.align_self {
        Some(a) => {
            push_u8(buf, 1);
            push_u8(buf, a.tag());
        }
        None => push_u8(buf, 0),
    }
    push_bool(buf, s.position_absolute);
    push_opt_f32(buf, s.inset.top);
    push_opt_f32(buf, s.inset.right);
    push_opt_f32(buf, s.inset.bottom);
    push_opt_f32(buf, s.inset.left);
    push_opt_color(buf, s.bg);
    match &s.bg_gradient {
        Some(g) => {
            push_u8(buf, 1);
            push_f32(buf, g.angle_deg);
            push_u32(buf, g.stops.len() as u32);
            for &(pos, col) in &g.stops {
                push_f32(buf, pos);
                push_color(buf, col);
            }
        }
        None => push_u8(buf, 0),
    }
    push_u32(buf, s.auras.len() as u32);
    for a in &s.auras {
        push_f32(buf, a.cx_frac);
        push_f32(buf, a.cy_frac);
        push_f32(buf, a.rx);
        push_f32(buf, a.ry);
        push_color(buf, a.color);
        push_f32(buf, a.falloff_stop);
    }
    push_border(buf, s.border);
    push_border(buf, s.border_top);
    push_border(buf, s.border_right);
    push_border(buf, s.border_bottom);
    push_border(buf, s.border_left);
    push_f32(buf, s.radius);
    push_f32(buf, s.opacity);
    push_u32(buf, s.shadows.len() as u32);
    for sh in &s.shadows {
        push_f32(buf, sh.dx);
        push_f32(buf, sh.dy);
        push_f32(buf, sh.blur);
        push_color(buf, sh.color);
    }
    push_bool(buf, s.clip);
}

fn write_rich_span_hash(span: &RichSpan, buf: &mut Vec<u8>) {
    match span {
        RichSpan::Text(s) => {
            push_u8(buf, 0);
            push_str(buf, &s.text);
            push_opt_color(buf, s.color);
            match s.weight {
                Some(w) => {
                    push_u8(buf, 1);
                    push_u16(buf, w);
                }
                None => push_u8(buf, 0),
            }
            push_bool(buf, s.italic);
            match &s.font_family {
                Some(f) => {
                    push_u8(buf, 1);
                    push_font_family(buf, f);
                }
                None => push_u8(buf, 0),
            }
            push_opt_f32(buf, s.size_override);
            push_strikethrough(buf, s.strikethrough);
        }
        RichSpan::Highlight(s) => {
            push_u8(buf, 1);
            push_str(buf, &s.text);
            push_color(buf, s.color);
            push_color(buf, s.bg);
            push_opt_color(buf, s.border_color);
            push_f32(buf, s.border_width);
            push_f32(buf, s.radius);
            push_f32(buf, s.pad_x);
            push_f32(buf, s.pad_y);
            push_f32(buf, s.margin_left);
            push_f32(buf, s.margin_right);
            push_opt_color(buf, s.glow_color);
            push_f32(buf, s.glow_blur);
            match &s.underline_svg {
                Some(svg) => {
                    push_u8(buf, 1);
                    push_str(buf, svg);
                }
                None => push_u8(buf, 0),
            }
            push_f32(buf, s.underline_height);
            push_f32(buf, s.underline_offset_y);
            match s.weight {
                Some(w) => {
                    push_u8(buf, 1);
                    push_u16(buf, w);
                }
                None => push_u8(buf, 0),
            }
            match &s.font_family {
                Some(f) => {
                    push_u8(buf, 1);
                    push_font_family(buf, f);
                }
                None => push_u8(buf, 0),
            }
            push_opt_f32(buf, s.size_override);
            push_strikethrough(buf, s.strikethrough);
        }
        RichSpan::Badge(s) => {
            push_u8(buf, 2);
            push_str(buf, &s.text);
            push_color(buf, s.color);
            push_color(buf, s.bg);
            push_opt_color(buf, s.border_color);
            push_f32(buf, s.border_width);
            push_f32(buf, s.radius);
            push_f32(buf, s.pad_x);
            push_f32(buf, s.pad_y);
            push_f32(buf, s.margin_left);
            push_f32(buf, s.margin_right);
            push_f32(buf, s.size);
            push_u16(buf, s.weight);
            push_font_family(buf, &s.font_family);
            push_f32(buf, s.tracking_px);
            push_f32(buf, s.tracking_em);
            push_bool(buf, s.uppercase);
            push_opt_color(buf, s.glow_color);
            push_f32(buf, s.glow_blur);
        }
        RichSpan::Svg(s) => {
            push_u8(buf, 3);
            push_str(buf, &s.svg_str);
            push_f32(buf, s.width);
            push_f32(buf, s.height);
            push_f32(buf, s.margin_left);
            push_f32(buf, s.margin_right);
        }
        RichSpan::Dot(s) => {
            push_u8(buf, 4);
            push_f32(buf, s.radius);
            push_color(buf, s.color);
            push_opt_color(buf, s.glow_color);
            push_f32(buf, s.glow_blur);
            push_f32(buf, s.margin_left);
            push_f32(buf, s.margin_right);
        }
    }
}

fn write_node_hash(node: &UiNode, buf: &mut Vec<u8>) {
    write_style_hash(&node.style, buf);
    match &node.kind {
        UiKind::Container { mode, children } => {
            push_u8(buf, 0);
            push_u8(
                buf,
                match mode {
                    ContainerMode::Column => 0,
                    ContainerMode::Row => 1,
                    ContainerMode::Stack => 2,
                },
            );
            push_u32(buf, children.len() as u32);
            for child in children {
                write_node_hash(child, buf);
            }
        }
        UiKind::Spacer => push_u8(buf, 1),
        UiKind::Text { content, style } => {
            push_u8(buf, 2);
            push_str(buf, content);
            push_font_family(buf, &style.family);
            push_f32(buf, style.size);
            push_u16(buf, style.weight);
            push_bool(buf, style.italic);
            push_color(buf, style.color);
            push_f32(buf, style.tracking_px);
            push_f32(buf, style.tracking_em);
            push_opt_f32(buf, style.line_height);
            push_u8(
                buf,
                match style.align {
                    TextAlign::Left => 0,
                    TextAlign::Center => 1,
                    TextAlign::Right => 2,
                },
            );
            push_strikethrough(buf, style.strikethrough);
        }
        UiKind::RichLine {
            base_size,
            base_family,
            base_weight,
            base_color,
            tracking_px,
            tracking_em,
            line_height,
            gap,
            spans,
        } => {
            push_u8(buf, 3);
            push_f32(buf, *base_size);
            push_font_family(buf, base_family);
            push_u16(buf, *base_weight);
            push_color(buf, *base_color);
            push_f32(buf, *tracking_px);
            push_f32(buf, *tracking_em);
            push_f32(buf, *line_height);
            push_f32(buf, *gap);
            push_u32(buf, spans.len() as u32);
            for span in spans {
                write_rich_span_hash(span, buf);
            }
        }
        UiKind::Svg {
            markup,
            width,
            height,
        } => {
            push_u8(buf, 4);
            push_str(buf, markup);
            push_f32(buf, *width);
            push_f32(buf, *height);
        }
        UiKind::Dot {
            diameter,
            color,
            glow_color,
            glow_radius,
        } => {
            push_u8(buf, 5);
            push_f32(buf, *diameter);
            push_color(buf, *color);
            push_opt_color(buf, *glow_color);
            push_f32(buf, *glow_radius);
        }
        UiKind::Divider { thickness, color } => {
            push_u8(buf, 6);
            push_f32(buf, *thickness);
            push_color(buf, *color);
        }
    }
}

// ---------------------------------------------------------------------------
// Layout engine (`taffy 0.7`) & rendering pipeline (`Canvas2D`)
// ---------------------------------------------------------------------------

struct LaidOutNode<'a> {
    node: &'a UiNode,
    taffy_id: NodeId,
    children: Vec<LaidOutNode<'a>>,
}

fn to_taffy_style(node: &UiNode, in_stack: bool) -> Style {
    let s = &node.style;
    let is_abs = s.position_absolute || in_stack;

    let mut style = Style {
        display: Display::Flex,
        box_sizing: BoxSizing::BorderBox,
        position: if is_abs {
            Position::Absolute
        } else {
            Position::Relative
        },
        flex_direction: match &node.kind {
            UiKind::Container {
                mode: ContainerMode::Row,
                ..
            } => FlexDirection::Row,
            _ => FlexDirection::Column,
        },
        flex_wrap: if s.flex_wrap {
            FlexWrap::Wrap
        } else {
            FlexWrap::NoWrap
        },
        justify_content: Some(s.justify.to_taffy()),
        align_items: Some(s.align.to_taffy()),
        align_self: s.align_self.map(Align::to_taffy),
        flex_grow: s.flex_grow,
        flex_shrink: s.flex_shrink,
        flex_basis: s.flex_basis.to_taffy(),
        size: Size {
            width: s.width.to_taffy(),
            height: s.height.to_taffy(),
        },
        min_size: Size {
            width: s.min_width.to_taffy(),
            height: s.min_height.to_taffy(),
        },
        max_size: Size {
            width: s.max_width.to_taffy(),
            height: s.max_height.to_taffy(),
        },
        padding: Rect {
            top: LengthPercentage::Length(s.padding.top),
            right: LengthPercentage::Length(s.padding.right),
            bottom: LengthPercentage::Length(s.padding.bottom),
            left: LengthPercentage::Length(s.padding.left),
        },
        margin: Rect {
            top: LengthPercentageAuto::Length(s.margin.top),
            right: LengthPercentageAuto::Length(s.margin.right),
            bottom: LengthPercentageAuto::Length(s.margin.bottom),
            left: LengthPercentageAuto::Length(s.margin.left),
        },
        border: Rect {
            top: LengthPercentage::Length(
                s.border_top
                    .or(s.border)
                    .map(|b| b.width.max(0.0))
                    .unwrap_or(0.0),
            ),
            right: LengthPercentage::Length(
                s.border_right
                    .or(s.border)
                    .map(|b| b.width.max(0.0))
                    .unwrap_or(0.0),
            ),
            bottom: LengthPercentage::Length(
                s.border_bottom
                    .or(s.border)
                    .map(|b| b.width.max(0.0))
                    .unwrap_or(0.0),
            ),
            left: LengthPercentage::Length(
                s.border_left
                    .or(s.border)
                    .map(|b| b.width.max(0.0))
                    .unwrap_or(0.0),
            ),
        },
        gap: Size {
            width: LengthPercentage::Length(s.gap_col),
            height: LengthPercentage::Length(s.gap_row),
        },
        inset: Rect {
            top: match s.inset.top {
                Some(v) => LengthPercentageAuto::Length(v),
                None if in_stack && s.inset.bottom.is_none() && matches!(s.height, Dim::Auto) => {
                    LengthPercentageAuto::Length(0.0)
                }
                None => LengthPercentageAuto::Auto,
            },
            right: match s.inset.right {
                Some(v) => LengthPercentageAuto::Length(v),
                None if in_stack && s.inset.left.is_none() && matches!(s.width, Dim::Auto) => {
                    LengthPercentageAuto::Length(0.0)
                }
                None => LengthPercentageAuto::Auto,
            },
            bottom: match s.inset.bottom {
                Some(v) => LengthPercentageAuto::Length(v),
                None if in_stack && s.inset.top.is_none() && matches!(s.height, Dim::Auto) => {
                    LengthPercentageAuto::Length(0.0)
                }
                None => LengthPercentageAuto::Auto,
            },
            left: match s.inset.left {
                Some(v) => LengthPercentageAuto::Length(v),
                None if in_stack && s.inset.right.is_none() && matches!(s.width, Dim::Auto) => {
                    LengthPercentageAuto::Length(0.0)
                }
                None => LengthPercentageAuto::Auto,
            },
        },
        ..Style::default()
    };

    if in_stack && s.inset.top.is_none() && s.inset.bottom.is_none() && matches!(s.height, Dim::Auto)
    {
        style.inset.top = LengthPercentageAuto::Length(0.0);
        style.inset.bottom = LengthPercentageAuto::Length(0.0);
    }
    if in_stack && s.inset.left.is_none() && s.inset.right.is_none() && matches!(s.width, Dim::Auto)
    {
        style.inset.left = LengthPercentageAuto::Length(0.0);
        style.inset.right = LengthPercentageAuto::Length(0.0);
    }

    style
}

fn build_taffy_tree<'a>(
    tree: &mut TaffyTree<&'a UiNode>,
    node: &'a UiNode,
    in_stack: bool,
) -> LaidOutNode<'a> {
    let style = to_taffy_style(node, in_stack);
    match &node.kind {
        UiKind::Container { mode, children } => {
            let children_in_stack = *mode == ContainerMode::Stack;
            let mut laid_children = Vec::with_capacity(children.len());
            let mut child_ids = Vec::with_capacity(children.len());
            for child in children {
                let laid = build_taffy_tree(tree, child, children_in_stack);
                child_ids.push(laid.taffy_id);
                laid_children.push(laid);
            }
            let taffy_id = tree
                .new_with_children(style, &child_ids)
                .expect("failed to build taffy container node");
            LaidOutNode {
                node,
                taffy_id,
                children: laid_children,
            }
        }
        _ => {
            let taffy_id = tree
                .new_leaf_with_context(style, node)
                .expect("failed to build taffy leaf node");
            LaidOutNode {
                node,
                taffy_id,
                children: Vec::new(),
            }
        }
    }
}

/// Measures a text leaf respecting explicit `\n` breaks and custom `line_height`.
fn measure_text_node(canvas: &Canvas2D, content: &str, style: &TextStyle) -> (f32, f32) {
    if content.is_empty() || style.size <= 0.0 {
        return (0.0, 0.0);
    }
    let font_style = style.to_font_style();
    let lines: Vec<&str> = content.split('\n').collect();
    let mut max_w = 0.0_f32;
    for line in &lines {
        if !line.is_empty() {
            let (lw, _) = canvas.measure_text(line, &font_style);
            if lw > max_w {
                max_w = lw;
            }
        }
    }
    let lh_px = style.size * style.line_height_mult();
    let total_h = if lines.len() <= 1 {
        style.size.max(lh_px * 0.92)
    } else {
        style.size + (lines.len() - 1) as f32 * lh_px
    };
    (max_w.ceil(), total_h.ceil())
}

struct MeasuredRichItem {
    width: f32,
    ascent: f32,
    inner_text_w: f32,
    box_w: f32,
    box_h: f32,
    margin_left: f32,
    font_style: Option<FontStyle>,
    resolved_text: Option<String>,
}

#[allow(clippy::too_many_arguments)]
fn measure_rich_line(
    canvas: &Canvas2D,
    base_size: f32,
    base_family: &FontFamily,
    base_weight: u16,
    tracking_px: f32,
    tracking_em: f32,
    line_height: f32,
    gap: f32,
    spans: &[RichSpan],
) -> (Vec<MeasuredRichItem>, f32, f32, f32, f32) {
    let mut items = Vec::with_capacity(spans.len());
    let mut total_w = 0.0_f32;
    let mut max_ascent = base_size * 0.80;
    let mut max_descent = base_size * 0.20;
    let mut max_box_h = base_size * line_height.max(1.0);

    for (idx, span) in spans.iter().enumerate() {
        if idx > 0 && gap > 0.0 {
            total_w += gap;
        }
        let item = match span {
            RichSpan::Text(s) => {
                let sz = s.size_override.unwrap_or(base_size).max(0.5);
                let fs = FontStyle {
                    family: s.font_family.clone().unwrap_or_else(|| base_family.clone()),
                    size: sz,
                    weight: s.weight.unwrap_or(base_weight),
                    italic: s.italic,
                    letter_spacing: tracking_px + tracking_em * sz,
                };
                let (tw, _) = canvas.measure_text(&s.text, &fs);
                let asc = sz * 0.80;
                let desc = sz * 0.20;
                max_ascent = max_ascent.max(asc);
                max_descent = max_descent.max(desc);
                MeasuredRichItem {
                    width: tw,
                    ascent: asc,
                    inner_text_w: tw,
                    box_w: tw,
                    box_h: asc + desc,
                    margin_left: 0.0,
                    font_style: Some(fs),
                    resolved_text: None,
                }
            }
            RichSpan::Highlight(s) => {
                let sz = s.size_override.unwrap_or(base_size).max(0.5);
                let fs = FontStyle {
                    family: s.font_family.clone().unwrap_or_else(|| base_family.clone()),
                    size: sz,
                    weight: s.weight.unwrap_or(base_weight),
                    italic: false,
                    letter_spacing: tracking_px + tracking_em * sz,
                };
                let (tw, _) = canvas.measure_text(&s.text, &fs);
                let asc = sz * 0.80;
                let desc = sz * 0.20;
                let bw = tw + s.pad_x * 2.0;
                let bh = (asc + desc) + s.pad_y * 2.0;
                max_ascent = max_ascent.max(asc + s.pad_y);
                let extra_under = if s.underline_svg.is_some() {
                    (s.underline_height + s.underline_offset_y).max(0.0)
                } else {
                    0.0
                };
                max_descent = max_descent.max(desc + s.pad_y + extra_under);
                max_box_h = max_box_h.max(bh + extra_under);
                MeasuredRichItem {
                    width: s.margin_left + bw + s.margin_right,
                    ascent: asc,
                    inner_text_w: tw,
                    box_w: bw,
                    box_h: bh,
                    margin_left: s.margin_left,
                    font_style: Some(fs),
                    resolved_text: None,
                }
            }
            RichSpan::Badge(s) => {
                let sz = s.size.max(0.5);
                let label = if s.uppercase {
                    s.text.to_uppercase()
                } else {
                    s.text.clone()
                };
                let fs = FontStyle {
                    family: s.font_family.clone(),
                    size: sz,
                    weight: s.weight,
                    italic: false,
                    letter_spacing: s.tracking_px + s.tracking_em * sz,
                };
                let (tw, _) = canvas.measure_text(&label, &fs);
                let bw = tw + s.pad_x * 2.0;
                let bh = sz * 1.15 + s.pad_y * 2.0;
                max_box_h = max_box_h.max(bh);
                MeasuredRichItem {
                    width: s.margin_left + bw + s.margin_right,
                    ascent: sz * 0.80,
                    inner_text_w: tw,
                    box_w: bw,
                    box_h: bh,
                    margin_left: s.margin_left,
                    font_style: Some(fs),
                    resolved_text: Some(label),
                }
            }
            RichSpan::Svg(s) => {
                max_box_h = max_box_h.max(s.height);
                MeasuredRichItem {
                    width: s.margin_left + s.width + s.margin_right,
                    ascent: s.height * 0.5,
                    inner_text_w: 0.0,
                    box_w: s.width,
                    box_h: s.height,
                    margin_left: s.margin_left,
                    font_style: None,
                    resolved_text: None,
                }
            }
            RichSpan::Dot(s) => {
                let d = s.radius * 2.0;
                max_box_h = max_box_h.max(d);
                MeasuredRichItem {
                    width: s.margin_left + d + s.margin_right,
                    ascent: s.radius,
                    inner_text_w: 0.0,
                    box_w: d,
                    box_h: d,
                    margin_left: s.margin_left,
                    font_style: None,
                    resolved_text: None,
                }
            }
        };
        total_w += item.width;
        items.push(item);
    }

    let total_h = max_box_h.max(max_ascent + max_descent);
    (items, total_w, total_h, max_ascent, max_descent)
}

fn measure_leaf(canvas: &Canvas2D, node: &UiNode, known: Size<Option<f32>>) -> Size<f32> {
    let (nat_w, nat_h) = match &node.kind {
        UiKind::Text { content, style } => measure_text_node(canvas, content, style),
        UiKind::RichLine {
            base_size,
            base_family,
            base_weight,
            tracking_px,
            tracking_em,
            line_height,
            gap,
            spans,
            ..
        } => {
            let (_, w, h, _, _) = measure_rich_line(
                canvas,
                *base_size,
                base_family,
                *base_weight,
                *tracking_px,
                *tracking_em,
                *line_height,
                *gap,
                spans,
            );
            (w.ceil(), h.ceil())
        }
        UiKind::Svg { width, height, .. } => (*width, *height),
        UiKind::Dot { diameter, .. } => (*diameter, *diameter),
        UiKind::Divider { thickness, .. } => (0.0, *thickness),
        UiKind::Spacer | UiKind::Container { .. } => (0.0, 0.0),
    };
    Size {
        width: known.width.unwrap_or(nat_w),
        height: known.height.unwrap_or(nat_h),
    }
}

/// Maximum auto-bleed padding per side (logical pixels) for `UiCard` shadows/glows.
pub const MAX_UI_SURFACE_BLEED: f32 = 192.0;

/// Computes symmetric logical surface bleed `(x, y)` required so drop shadows and radial glows
/// inside `root` never clip against the outer raster canvas perimeter.
pub fn compute_ui_bleed(root: &UiNode) -> crate::stage::SurfaceBleed {
    #[allow(clippy::too_many_arguments)]
    fn walk(
        node: &UiNode,
        in_l: f32,
        in_r: f32,
        in_t: f32,
        in_b: f32,
        out_l: &mut f32,
        out_r: &mut f32,
        out_t: &mut f32,
        out_b: &mut f32,
    ) {
        if node.style.opacity <= 0.001 {
            return;
        }
        // Own shadows always paint OUTSIDE this node's clip box.
        for sh in &node.style.shadows {
            if sh.color.a > 0.0 {
                let pad = (sh.blur.max(0.0) * 1.5).ceil() + 3.0;
                *out_l = out_l.max((pad - sh.dx - in_l).max(0.0));
                *out_r = out_r.max((pad + sh.dx - in_r).max(0.0));
                *out_t = out_t.max((pad - sh.dy - in_t).max(0.0));
                *out_b = out_b.max((pad + sh.dy - in_b).max(0.0));
            }
        }
        if node.style.clip {
            return;
        }
        match &node.kind {
            UiKind::Container { children, .. } => {
                let p = node.style.padding;
                for ch in children {
                    let (cl, cr, ct, cb) = if ch.style.position_absolute
                        || ch.style.margin.left < 0.0
                        || ch.style.margin.right < 0.0
                        || ch.style.margin.top < 0.0
                        || ch.style.margin.bottom < 0.0
                    {
                        (0.0, 0.0, 0.0, 0.0)
                    } else {
                        (
                            in_l + p.left.max(0.0) + ch.style.margin.left,
                            in_r + p.right.max(0.0) + ch.style.margin.right,
                            in_t + p.top.max(0.0) + ch.style.margin.top,
                            in_b + p.bottom.max(0.0) + ch.style.margin.bottom,
                        )
                    };
                    walk(ch, cl, cr, ct, cb, out_l, out_r, out_t, out_b);
                }
            }
            UiKind::Dot {
                glow_color: Some(c),
                glow_radius,
                ..
            } if c.a > 0.0 && *glow_radius > 0.0 => {
                let pad = glow_radius.ceil() + 1.0;
                *out_l = out_l.max((pad - in_l).max(0.0));
                *out_r = out_r.max((pad - in_r).max(0.0));
                *out_t = out_t.max((pad - in_t).max(0.0));
                *out_b = out_b.max((pad - in_b).max(0.0));
            }
            UiKind::RichLine { spans, .. } => {
                for sp in spans {
                    let pad = match sp {
                        RichSpan::Highlight(s)
                            if s.glow_color.is_some_and(|c| c.a > 0.0) =>
                        {
                            (s.glow_blur.max(0.0) * 1.5).ceil() + 3.0
                        }
                        RichSpan::Badge(s) if s.glow_color.is_some_and(|c| c.a > 0.0) => {
                            (s.glow_blur.max(0.0) * 1.5).ceil() + 3.0
                        }
                        RichSpan::Dot(s)
                            if s.glow_color.is_some_and(|c| c.a > 0.0) && s.glow_blur > 0.0 =>
                        {
                            s.glow_blur.ceil() + 1.0
                        }
                        _ => 0.0,
                    };
                    if pad > 0.0 {
                        *out_l = out_l.max((pad - in_l).max(0.0));
                        *out_r = out_r.max((pad - in_r).max(0.0));
                        *out_t = out_t.max((pad - in_t).max(0.0));
                        *out_b = out_b.max((pad - in_b).max(0.0));
                    }
                }
            }
            _ => {}
        }
    }

    let (mut l, mut r, mut t, mut b) = (0.0_f32, 0.0_f32, 0.0_f32, 0.0_f32);
    walk(root, 0.0, 0.0, 0.0, 0.0, &mut l, &mut r, &mut t, &mut b);
    crate::stage::SurfaceBleed::new(
        l.max(r).ceil().min(MAX_UI_SURFACE_BLEED),
        t.max(b).ceil().min(MAX_UI_SURFACE_BLEED),
    )
}

/// Computes `taffy` flexbox layout for `root` across `(width, height)` and renders
/// the entire tree translated by `(origin_x, origin_y)` onto `canvas`.
pub fn render_ui_tree_in_rect(
    root: &UiNode,
    canvas: &mut Canvas2D,
    origin_x: f32,
    origin_y: f32,
    width: f32,
    height: f32,
) {
    let mut tree: TaffyTree<&UiNode> = TaffyTree::new();
    let laid_root = build_taffy_tree(&mut tree, root, false);

    let available = Size {
        width: AvailableSpace::Definite(width.max(1.0)),
        height: AvailableSpace::Definite(height.max(1.0)),
    };
    let canvas_ref: &Canvas2D = canvas;
    tree.compute_layout_with_measure(
        laid_root.taffy_id,
        available,
        |known, _available, _node_id, ctx, _style| {
            if let Some(node_ref) = ctx {
                measure_leaf(canvas_ref, node_ref, known)
            } else {
                Size::ZERO
            }
        },
    )
    .expect("taffy layout computation failed");

    canvas.save();
    if origin_x != 0.0 || origin_y != 0.0 {
        canvas.translate(origin_x, origin_y);
    }
    render_laid_out(&tree, &laid_root, canvas);
    canvas.restore();
}

/// Computes `taffy` flexbox layout for `root` across `canvas`'s logical bounds and renders
/// the entire tree in painter's order onto `canvas`.
pub fn render_ui_tree(root: &UiNode, canvas: &mut Canvas2D) {
    render_ui_tree_in_rect(root, canvas, 0.0, 0.0, canvas.width(), canvas.height());
}

fn draw_linear_gradient_bg(
    canvas: &mut Canvas2D,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    r: f32,
    grad: &LinearGradientBg,
) {
    if grad.stops.is_empty() || w <= 0.0 || h <= 0.0 {
        return;
    }
    // CSS gradient angle: 0deg = bottom->top, 90deg = left->right, 180deg = top->bottom.
    let rad = grad.angle_deg * PI / 180.0;
    let dx = rad.sin();
    let dy = -rad.cos();
    let len = (w * dx).abs() + (h * dy).abs();
    let cx = x + w * 0.5;
    let cy = y + h * 0.5;
    let half = len * 0.5;
    canvas.fill_linear_gradient_rect(
        x,
        y,
        w,
        h,
        r,
        cx - dx * half,
        cy - dy * half,
        cx + dx * half,
        cy + dy * half,
        &grad.stops,
    );
}

fn draw_borders(
    canvas: &mut Canvas2D,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    r: f32,
    style: &UiStyle,
) {
    if let Some(b) = style.border
        && b.width > 0.0
        && b.color.a > 0.0
    {
        let inset = b.width * 0.5;
        canvas.stroke_rounded_rect(
            x + inset,
            y + inset,
            (w - b.width).max(0.0),
            (h - b.width).max(0.0),
            (r - inset).max(0.0),
            b.width,
            b.color,
        );
    }

    let has_side = style.border_top.is_some()
        || style.border_right.is_some()
        || style.border_bottom.is_some()
        || style.border_left.is_some();
    if !has_side {
        return;
    }

    let clipped = r > 0.0;
    if clipped {
        canvas.save();
        canvas.clip_rounded_rect(x, y, w, h, r);
    }
    if let Some(b) = style.border_top
        && b.width > 0.0
        && b.color.a > 0.0
    {
        canvas.fill_rect(x, y, w, b.width, b.color);
    }
    if let Some(b) = style.border_bottom
        && b.width > 0.0
        && b.color.a > 0.0
    {
        canvas.fill_rect(x, y + h - b.width, w, b.width, b.color);
    }
    if let Some(b) = style.border_left
        && b.width > 0.0
        && b.color.a > 0.0
    {
        canvas.fill_rect(x, y, b.width, h, b.color);
    }
    if let Some(b) = style.border_right
        && b.width > 0.0
        && b.color.a > 0.0
    {
        canvas.fill_rect(x + w - b.width, y, b.width, h, b.color);
    }
    if clipped {
        canvas.restore();
    }
}

fn draw_strikethrough(
    canvas: &mut Canvas2D,
    x: f32,
    y_baseline: f32,
    width: f32,
    font_size: f32,
    st: Strikethrough,
) {
    if width <= 0.0 || st.thickness <= 0.0 || st.color.a <= 0.0 {
        return;
    }
    let y = y_baseline - font_size * 0.28;
    canvas.draw_line(x, y, x + width, y, st.thickness, st.color);
}

fn render_text_leaf(
    canvas: &mut Canvas2D,
    content: &str,
    style: &TextStyle,
    x: f32,
    y: f32,
    w: f32,
    _h: f32,
) {
    if content.is_empty() || style.size <= 0.0 || style.color.a <= 0.0 {
        return;
    }
    let font_style = style.to_font_style();
    let lh_px = style.size * style.line_height_mult();
    let anchor_x = match style.align {
        TextAlign::Left => x,
        TextAlign::Center => x + w * 0.5,
        TextAlign::Right => x + w,
    };

    for (idx, line) in content.split('\n').enumerate() {
        if line.is_empty() {
            continue;
        }
        let ly = y + idx as f32 * lh_px;
        let drawn_w = canvas.draw_text(
            line,
            anchor_x,
            ly,
            &font_style,
            style.color,
            style.align,
            TextBaseline::Top,
        );
        if let Some(st) = style.strikethrough {
            let start_x = match style.align {
                TextAlign::Left => anchor_x,
                TextAlign::Center => anchor_x - drawn_w * 0.5,
                TextAlign::Right => anchor_x - drawn_w,
            };
            draw_strikethrough(canvas, start_x, ly + style.size * 0.80, drawn_w, style.size, st);
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn render_rich_line_leaf(
    canvas: &mut Canvas2D,
    x: f32,
    y: f32,
    _w: f32,
    h: f32,
    base_size: f32,
    base_family: &FontFamily,
    base_weight: u16,
    base_color: Color,
    tracking_px: f32,
    tracking_em: f32,
    line_height: f32,
    gap: f32,
    spans: &[RichSpan],
) {
    if spans.is_empty() {
        return;
    }
    let (items, _total_w, _total_h, max_ascent, max_descent) = measure_rich_line(
        canvas,
        base_size,
        base_family,
        base_weight,
        tracking_px,
        tracking_em,
        line_height,
        gap,
        spans,
    );
    let content_h = max_ascent + max_descent;
    let y_base = y + (h - content_h) * 0.5 + max_ascent;
    let y_mid = y_base - base_size * 0.30;

    let mut cursor_x = x;
    for (idx, (span, item)) in spans.iter().zip(items.iter()).enumerate() {
        if idx > 0 && gap > 0.0 {
            cursor_x += gap;
        }
        match span {
            RichSpan::Text(s) => {
                if let Some(fs) = &item.font_style {
                    let col = s.color.unwrap_or(base_color);
                    let w = canvas.draw_text(
                        &s.text,
                        cursor_x,
                        y_base,
                        fs,
                        col,
                        TextAlign::Left,
                        TextBaseline::Alphabetic,
                    );
                    if let Some(st) = s.strikethrough {
                        draw_strikethrough(canvas, cursor_x, y_base, w, fs.size, st);
                    }
                }
            }
            RichSpan::Highlight(s) => {
                let bx = cursor_x + item.margin_left;
                let by = y_base - item.ascent - s.pad_y;
                let bw = item.box_w;
                let bh = item.box_h;
                let rad = s.radius.min(bw.min(bh) * 0.5);

                if let Some(glow) = s.glow_color {
                    canvas.draw_drop_shadow_rounded_rect(
                        bx,
                        by,
                        bw,
                        bh,
                        rad,
                        0.0,
                        0.0,
                        s.glow_blur,
                        glow,
                    );
                }
                if s.bg.a > 0.0 {
                    canvas.fill_rounded_rect(bx, by, bw, bh, rad, s.bg);
                }
                if let Some(bc) = s.border_color
                    && s.border_width > 0.0
                {
                    let half = s.border_width * 0.5;
                    canvas.stroke_rounded_rect(
                        bx + half,
                        by + half,
                        (bw - s.border_width).max(0.0),
                        (bh - s.border_width).max(0.0),
                        (rad - half).max(0.0),
                        s.border_width,
                        bc,
                    );
                }
                if let Some(fs) = &item.font_style {
                    let tx = bx + s.pad_x;
                    canvas.draw_text(
                        &s.text,
                        tx,
                        y_base,
                        fs,
                        s.color,
                        TextAlign::Left,
                        TextBaseline::Alphabetic,
                    );
                    if let Some(st) = s.strikethrough {
                        draw_strikethrough(canvas, tx, y_base, item.inner_text_w, fs.size, st);
                    }
                }
                if let Some(svg_markup) = &s.underline_svg {
                    let ux = bx + 2.0;
                    let uw = (bw - 4.0).max(4.0);
                    let uy = by + bh + s.underline_offset_y;
                    let _ = canvas.draw_svg(svg_markup, ux, uy, uw, s.underline_height);
                }
            }
            RichSpan::Badge(s) => {
                let bx = cursor_x + item.margin_left;
                let bw = item.box_w;
                let bh = item.box_h;
                let by = y_mid - bh * 0.5;
                let rad = s.radius.min(bw.min(bh) * 0.5);

                if let Some(glow) = s.glow_color {
                    canvas.draw_drop_shadow_rounded_rect(
                        bx,
                        by,
                        bw,
                        bh,
                        rad,
                        0.0,
                        0.0,
                        s.glow_blur,
                        glow,
                    );
                }
                if s.bg.a > 0.0 {
                    canvas.fill_rounded_rect(bx, by, bw, bh, rad, s.bg);
                }
                if let Some(bc) = s.border_color
                    && s.border_width > 0.0
                {
                    let half = s.border_width * 0.5;
                    canvas.stroke_rounded_rect(
                        bx + half,
                        by + half,
                        (bw - s.border_width).max(0.0),
                        (bh - s.border_width).max(0.0),
                        (rad - half).max(0.0),
                        s.border_width,
                        bc,
                    );
                }
                if let (Some(fs), Some(label)) = (&item.font_style, &item.resolved_text) {
                    canvas.draw_text(
                        label,
                        bx + bw * 0.5,
                        by + bh * 0.5,
                        fs,
                        s.color,
                        TextAlign::Center,
                        TextBaseline::Middle,
                    );
                }
            }
            RichSpan::Svg(s) => {
                let sx = cursor_x + item.margin_left;
                let sy = y_mid - s.height * 0.5;
                let _ = canvas.draw_svg(&s.svg_str, sx, sy, s.width, s.height);
            }
            RichSpan::Dot(s) => {
                let cx = cursor_x + item.margin_left + s.radius;
                if let Some(glow) = s.glow_color {
                    canvas.fill_radial_gradient_circle(
                        cx,
                        y_mid,
                        s.radius + s.glow_blur,
                        &[(0.0, glow), (1.0, glow.with_alpha(0.0))],
                    );
                }
                canvas.fill_circle(cx, y_mid, s.radius, s.color);
            }
        }
        cursor_x += item.width;
    }
}

fn render_laid_out(tree: &TaffyTree<&UiNode>, laid: &LaidOutNode<'_>, canvas: &mut Canvas2D) {
    let style = &laid.node.style;
    if style.opacity <= 0.001 {
        return;
    }
    let Ok(layout) = tree.layout(laid.taffy_id) else {
        return;
    };
    let x = layout.location.x;
    let y = layout.location.y;
    let w = layout.size.width;
    let h = layout.size.height;
    if w <= 0.0 || h <= 0.0 {
        return;
    }
    let r = style.radius.clamp(0.0, w.min(h) * 0.5);

    canvas.save();
    if style.opacity < 0.999 {
        canvas.set_alpha(canvas.alpha() * style.opacity);
    }

    // Drop/glow shadows paint outside the box clip.
    for sh in &style.shadows {
        canvas.draw_drop_shadow_rounded_rect(x, y, w, h, r, sh.dx, sh.dy, sh.blur, sh.color);
    }

    if let Some(bg) = style.bg
        && bg.a > 0.0
    {
        canvas.fill_rounded_rect(x, y, w, h, r, bg);
    }
    if let Some(grad) = &style.bg_gradient {
        draw_linear_gradient_bg(canvas, x, y, w, h, r, grad);
    }
    if !style.auras.is_empty() {
        canvas.save();
        canvas.clip_rounded_rect(x, y, w, h, r);
        for aura in &style.auras {
            let cx = x + w * aura.cx_frac;
            let cy = y + h * aura.cy_frac;
            let stop = aura.falloff_stop.clamp(0.05, 1.0);
            canvas.fill_radial_gradient_ellipse(
                cx,
                cy,
                aura.rx,
                aura.ry,
                &[(0.0, aura.color), (stop, aura.color.with_alpha(0.0))],
            );
        }
        canvas.restore();
    }

    if style.clip {
        canvas.save();
        canvas.clip_rounded_rect(x, y, w, h, r);
    }

    match &laid.node.kind {
        UiKind::Container { .. } => {
            if !laid.children.is_empty() {
                canvas.save();
                canvas.translate(x, y);
                for child in &laid.children {
                    render_laid_out(tree, child, canvas);
                }
                canvas.restore();
            }
        }
        UiKind::Spacer => {}
        UiKind::Text { content, style: ts } => {
            render_text_leaf(canvas, content, ts, x, y, w, h);
        }
        UiKind::RichLine {
            base_size,
            base_family,
            base_weight,
            base_color,
            tracking_px,
            tracking_em,
            line_height,
            gap,
            spans,
        } => {
            render_rich_line_leaf(
                canvas,
                x,
                y,
                w,
                h,
                *base_size,
                base_family,
                *base_weight,
                *base_color,
                *tracking_px,
                *tracking_em,
                *line_height,
                *gap,
                spans,
            );
        }
        UiKind::Svg {
            markup,
            width,
            height,
        } => {
            let _ = canvas.draw_svg(markup, x, y, (*width).min(w), (*height).min(h));
        }
        UiKind::Dot {
            diameter,
            color,
            glow_color,
            glow_radius,
        } => {
            let cx = x + w * 0.5;
            let cy = y + h * 0.5;
            let rad = (*diameter * 0.5).min(w.min(h) * 0.5);
            if let Some(gc) = glow_color
                && *glow_radius > 0.0
            {
                canvas.fill_radial_gradient_circle(
                    cx,
                    cy,
                    rad + *glow_radius,
                    &[(0.0, *gc), (1.0, gc.with_alpha(0.0))],
                );
            }
            canvas.fill_circle(cx, cy, rad, *color);
        }
        UiKind::Divider { thickness, color } => {
            canvas.fill_rect(x, y, w, (*thickness).min(h), *color);
        }
    }

    if style.clip {
        canvas.restore();
    }

    draw_borders(canvas, x, y, w, h, r, style);
    canvas.restore();
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn px(canvas: &Canvas2D, x: u32, y: u32) -> [u8; 4] {
        let idx = ((y * canvas.pixel_width() + x) * 4) as usize;
        let d = canvas.as_premul_rgba();
        [d[idx], d[idx + 1], d[idx + 2], d[idx + 3]]
    }

    #[test]
    fn flexbox_row_col_space_between_layout() {
        let root = col()
            .full_size()
            .bg(Color::from_hex("#08090D"))
            .padding(20.0)
            .justify(Justify::SpaceBetween)
            .child(
                row()
                    .full_width()
                    .height(60.0)
                    .justify(Justify::SpaceBetween)
                    .align(Align::Center)
                    .child(box_().size_wh(80.0, 40.0).bg(Color::rgb(255, 0, 0)))
                    .child(box_().size_wh(80.0, 40.0).bg(Color::rgb(0, 0, 255))),
            )
            .child(box_().full_width().height(50.0).bg(Color::rgb(0, 255, 0)));

        let mut canvas = Canvas2D::new(400.0, 240.0, 1.0);
        render_ui_tree(&root, &mut canvas);

        // Top-left red child sits at x=[20..100], y=[30..70] (vertically centered in 60px row at y=20).
        let left_top = px(&canvas, 60, 50);
        assert!(left_top[0] > 230 && left_top[2] < 20, "expected red box, got {left_top:?}");

        // Top-right blue child pushed to x=[300..380] by SpaceBetween.
        let right_top = px(&canvas, 340, 50);
        assert!(right_top[2] > 230 && right_top[0] < 20, "expected blue box, got {right_top:?}");

        // Gap between top boxes stays dark background.
        let mid_top = px(&canvas, 200, 50);
        assert!(mid_top[0] < 25 && mid_top[1] < 25 && mid_top[2] < 35, "expected dark bg gap, got {mid_top:?}");

        // Bottom green bar pushed to y=[170..220] by column SpaceBetween.
        let bottom_bar = px(&canvas, 200, 195);
        assert!(bottom_bar[1] > 230 && bottom_bar[0] < 20, "expected green bar, got {bottom_bar:?}");
    }

    #[test]
    fn stack_overlay_and_radial_auras_clip_cleanly() {
        let root = stack()
            .full_size()
            .bg(Color::from_hex("#08090D"))
            .radius(24.0)
            .clip(true)
            .child(
                box_()
                    .full_size()
                    .bg_radial_auras(vec![
                        RadialAura::new(0.72, 0.24, 180.0, 120.0, Color::rgba(239, 68, 68, 0.45), 0.72),
                        RadialAura::new(0.22, 0.80, 150.0, 100.0, Color::rgba(16, 185, 129, 0.40), 0.74),
                    ]),
            )
            .child(
                col()
                    .full_size()
                    .padding(20.0)
                    .border_bottom(2.0, Color::rgba(255, 255, 255, 0.15)),
            );

        let mut canvas = Canvas2D::new(400.0, 240.0, 1.0);
        render_ui_tree(&root, &mut canvas);

        // Corner outside 24px radius must remain transparent.
        assert_eq!(px(&canvas, 0, 0)[3], 0);
        // Crimson aura lobe peaks near (288, 57).
        let crimson = px(&canvas, 288, 57);
        assert!(crimson[0] > 90 && crimson[0] > crimson[1] + 50, "expected crimson aura, got {crimson:?}");
        // Emerald aura lobe peaks near (88, 192).
        let emerald = px(&canvas, 88, 192);
        assert!(emerald[1] > 60 && emerald[1] > emerald[0] + 30, "expected emerald aura, got {emerald:?}");
    }

    #[test]
    fn rich_line_syntax_highlight_squiggle_and_badge() {
        let squiggle = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 18" preserveAspectRatio="none">
            <path d="M2 10 Q13 1 24 10 T46 10 T68 10 T90 10 T112 10 T134 10 T156 10 T178 10 T200 10 T222 10 T244 10 T266 10 T288 10 T318 10"
                fill="none" stroke="#FB7185" stroke-width="5.5" stroke-linecap="round" />
        </svg>"##;

        let line = rich_line()
            .size(34.0)
            .span(RichSpan::colored("gem ", "#C084FC").bold())
            .span(RichSpan::colored("'nokogiri', ", "#F8FAFC"))
            .span(
                RichSpan::highlight("\"~> 1.19\"")
                    .color("#FDA4AF")
                    .bg(Color::rgba(239, 68, 68, 0.28))
                    .border(2.0, Color::rgba(251, 113, 133, 0.85))
                    .glow(Color::rgba(239, 68, 68, 0.45), 18.0)
                    .radius(10.0)
                    .pad(12.0, 5.0)
                    .underline_svg(squiggle)
                    .underline_height(16.0),
            )
            .span(
                RichSpan::badge("HELD BY SEMVER")
                    .color("#FECDD3")
                    .bg(Color::rgba(239, 68, 68, 0.20))
                    .border(1.5, Color::rgba(251, 113, 133, 0.80))
                    .margin_left(20.0)
                    .size(20.0)
                    .pad(14.0, 6.0),
            )
            .span(RichSpan::dot(6.0, "#34D399").glow("#34D399", 8.0).margin_left(14.0));

        let root = col()
            .full_size()
            .bg(Color::from_hex("#08090D"))
            .center()
            .padding_xy(24.0, 16.0)
            .child(line);

        let mut canvas = Canvas2D::new(980.0, 140.0, 1.0);
        render_ui_tree(&root, &mut canvas);

        let purple_px = canvas
            .as_premul_rgba()
            .chunks_exact(4)
            .filter(|p| p[0] > 140 && p[2] > 200 && p[1] < 160)
            .count();
        let red_glow_px = canvas
            .as_premul_rgba()
            .chunks_exact(4)
            .filter(|p| p[0] > 100 && p[0] > p[1].saturating_add(50) && p[0] > p[2].saturating_add(40))
            .count();
        let green_dot_px = canvas
            .as_premul_rgba()
            .chunks_exact(4)
            .filter(|p| p[1] > 170 && p[1] > p[0].saturating_add(80))
            .count();

        assert!(purple_px > 50, "expected purple keyword glyphs, got {purple_px}");
        assert!(red_glow_px > 400, "expected red highlight/badge/squiggle pixels, got {red_glow_px}");
        assert!(green_dot_px > 30, "expected green trailing status dot pixels, got {green_dot_px}");
    }

    #[test]
    fn svg_pill_divider_and_linear_gradient_render() {
        let gem_svg = r##"<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 100 100">
            <polygon points="24,18 76,18 92,42 50,88 8,42" fill="#38BDF8" stroke="#E0F2FE" stroke-width="6" />
        </svg>"##;

        let root = col()
            .full_size()
            .bg_linear_gradient(
                90.0,
                [
                    (0.0, Color::from_hex("#0F172A")),
                    (1.0, Color::from_hex("#1E293B")),
                ],
            )
            .padding(24.0)
            .gap(16.0)
            .child(
                row()
                    .align(Align::Center)
                    .gap(14.0)
                    .child(svg(gem_svg, 48.0, 48.0))
                    .child(dot(12.0, "#34D399").glow("#34D399", 10.0))
                    .child(pill("LIVE").color("#6EE7B7").bg(Color::rgba(16, 185, 129, 0.2)))
                    .child(spacer())
                    .child(display("v2026.12").size(30.0).bold().color("#F8FAFC")),
            )
            .child(divider(2.0, Color::rgba(255, 255, 255, 0.25)));

        let mut canvas = Canvas2D::new(520.0, 140.0, 1.0);
        render_ui_tree(&root, &mut canvas);

        let cyan_svg_px = canvas
            .as_premul_rgba()
            .chunks_exact(4)
            .filter(|p| p[2] > 210 && p[1] > 160 && p[0] < 100)
            .count();
        assert!(cyan_svg_px > 400, "expected rendered cyan SVG gem, got {cyan_svg_px}");

        // Divider line at y = 24 + 48 + 16 = 88 should be brighter than adjacent gradient rows.
        let div_px = px(&canvas, 260, 89);
        let bg_px = px(&canvas, 260, 105);
        assert!(div_px[0] > bg_px[0] + 30, "expected visible divider line: div={div_px:?}, bg={bg_px:?}");
    }

    #[test]
    fn content_hash_is_deterministic_and_sensitive() {
        let make = |label: &str, op: f32, col_hex: &str| {
            col()
                .full_size()
                .bg("#08090D")
                .radius(20.0)
                .opacity(op)
                .child(text(label).size(32.0).bold().color(col_hex))
        };

        let a = make("Hello", 1.0, "#F8FAFC");
        let b = make("Hello", 1.0, "#F8FAFC");
        let c = make("Hello!", 1.0, "#F8FAFC");
        let d = make("Hello", 0.5, "#F8FAFC");
        let e = make("Hello", 1.0, "#34D399");

        assert_eq!(a.content_hash(), b.content_hash());
        assert_ne!(a.content_hash(), c.content_hash());
        assert_ne!(a.content_hash(), d.content_hash());
        assert_ne!(a.content_hash(), e.content_hash());

        // -0.0 and +0.0 normalize identically.
        let z_pos = box_().padding(0.0).content_hash();
        let z_neg = box_().padding(-0.0).content_hash();
        assert_eq!(z_pos, z_neg);
    }

    #[test]
    fn border_radius_padding_and_opacity_render() {
        let root = col()
            .full_size()
            .bg(Color::BLACK)
            .center()
            .child(
                box_()
                    .size_wh(160.0, 80.0)
                    .bg(Color::rgb(255, 255, 255))
                    .opacity(0.5)
                    .radius(16.0)
                    .border(4.0, Color::rgb(255, 0, 0)),
            );

        let mut canvas = Canvas2D::new(240.0, 140.0, 1.0);
        render_ui_tree(&root, &mut canvas);

        let inside = px(&canvas, 120, 70);
        // White at 0.5 alpha over opaque black -> ~128 gray.
        assert!(inside[0] >= 120 && inside[0] <= 136, "expected ~50% blended white, got {inside:?}");
        // Border (opacity 0.5 red over opacity 0.5 white over black) -> ~[192, 64, 64, 255].
        let border = px(&canvas, 42, 70);
        assert!(
            border[0] >= 184 && border[0] <= 200 && border[1] >= 56 && border[1] <= 72,
            "expected translucent red border over white fill, got {border:?}"
        );
    }
}
