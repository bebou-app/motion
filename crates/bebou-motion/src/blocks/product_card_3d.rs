//! High-taste 3D hero product card (`Silicon`, `Bento`, `Glass`).

use std::any::Any;
use std::ops::Deref;
use std::sync::Arc;

use parking_lot::RwLock;
use tiny_skia::{
    FillRule, GradientStop, LinearGradient, Paint, Point, SpreadMode, Stroke, Transform,
};

use crate::canvas::{
    Canvas2D, FontFamily, FontStyle, TextAlign, TextBaseline, trace_rounded_rect_path,
};
use crate::math::{Color, Ease, SpringConfig, fnv1a64};
use crate::reactive::{Action, action_all};
use crate::stage::{GlassOptions, IntoNode, Node3D, NodeContent};
use crate::units::Tween;

/// Hardware/UI visual variant for [`ProductCard3D`].
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Hash)]
pub enum ProductCardVariant {
    Silicon,
    #[default]
    Bento,
    Glass,
}

/// Surface polarity for [`ProductCard3D`].
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Hash)]
pub enum ProductCardTheme {
    #[default]
    Dark,
    Light,
}

/// Optional parameters for [`ProductCard3D::reveal_with`].
#[derive(Clone, Debug)]
pub struct ProductCardRevealOptions {
    pub duration: Option<f64>,
    pub from_z: f64,
    pub from_rot_y: f64,
    pub from_scale: f64,
    pub ease: Ease,
    pub delay: f64,
}

impl Default for ProductCardRevealOptions {
    fn default() -> Self {
        Self {
            duration: None,
            from_z: -80.0,
            from_rot_y: -14.0,
            from_scale: 0.86,
            ease: Ease::Spring(SpringConfig::SNAPPY),
            delay: 0.0,
        }
    }
}

fn default_card_dimensions(variant: ProductCardVariant) -> (f64, f64, f32) {
    match variant {
        ProductCardVariant::Silicon => (520.0, 520.0, 36.0),
        ProductCardVariant::Glass => (680.0, 380.0, 28.0),
        ProductCardVariant::Bento => (780.0, 360.0, 28.0),
    }
}

fn to_skia_color(c: Color) -> tiny_skia::Color {
    tiny_skia::Color::from_rgba(
        c.r.clamp(0.0, 1.0),
        c.g.clamp(0.0, 1.0),
        c.b.clamp(0.0, 1.0),
        c.a.clamp(0.0, 1.0),
    )
    .unwrap_or(tiny_skia::Color::BLACK)
}

#[allow(clippy::too_many_arguments)]
fn stroke_linear_gradient_rounded_rect(
    canvas: &mut Canvas2D,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    r: f32,
    line_width: f32,
    x0: f32,
    y0: f32,
    x1: f32,
    y1: f32,
    stops: &[(f32, Color)],
) {
    let Some(path) = trace_rounded_rect_path(x, y, w, h, r) else {
        return;
    };
    let grad_stops: Vec<GradientStop> = stops
        .iter()
        .map(|&(p, c)| GradientStop::new(p.clamp(0.0, 1.0), to_skia_color(c)))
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
        ..Paint::default()
    };
    let stroke = Stroke {
        width: line_width,
        ..Stroke::default()
    };
    let scale = canvas.dpr().max(0.25);
    canvas.pixmap_mut().stroke_path(
        &path,
        &paint,
        &stroke,
        Transform::from_scale(scale, scale),
        None,
    );
}

#[allow(clippy::too_many_arguments)]
fn fill_rect_linear_gradient_raw(
    canvas: &mut Canvas2D,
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
    let Some(path) = trace_rounded_rect_path(x, y, w, h, r) else {
        return;
    };
    let grad_stops: Vec<GradientStop> = stops
        .iter()
        .map(|&(p, c)| GradientStop::new(p.clamp(0.0, 1.0), to_skia_color(c)))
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
        ..Paint::default()
    };
    let scale = canvas.dpr().max(0.25);
    canvas.pixmap_mut().fill_path(
        &path,
        &paint,
        FillRule::Winding,
        Transform::from_scale(scale, scale),
        None,
    );
}

#[derive(Clone, Debug)]
struct ProductCardState {
    variant: ProductCardVariant,
    theme: ProductCardTheme,
    kicker: Option<String>,
    title: String,
    subtitle: Option<String>,
    accent: Color,
    pills: Vec<String>,
    radius: f32,
}

fn render_silicon(st: &ProductCardState, canvas: &mut Canvas2D, w: f32, h: f32) {
    let is_dark = st.theme == ProductCardTheme::Dark;
    let r = st.radius;

    let body_stops = if is_dark {
        [
            (0.0, Color::from_hex("#2B2B31")),
            (0.32, Color::from_hex("#1A1A1F")),
            (0.68, Color::from_hex("#26262C")),
            (1.0, Color::from_hex("#121216")),
        ]
    } else {
        [
            (0.0, Color::from_hex("#F6F6F9")),
            (0.35, Color::from_hex("#E4E4EA")),
            (0.7, Color::from_hex("#F2F2F6")),
            (1.0, Color::from_hex("#D7D7E0")),
        ]
    };

    canvas.save();
    canvas.clip_rounded_rect(1.0, 1.0, w - 2.0, h - 2.0, r);
    canvas.fill_linear_gradient_rect(1.0, 1.0, w - 2.0, h - 2.0, r, 0.0, 0.0, w, h, &body_stops);

    // Subtle diagonal machined specular sheen
    let sheen_stops = if is_dark {
        [
            (0.0, Color::rgba(255, 255, 255, 0.09)),
            (0.45, Color::rgba(255, 255, 255, 0.0)),
            (1.0, Color::rgba(0, 0, 0, 0.28)),
        ]
    } else {
        [
            (0.0, Color::rgba(255, 255, 255, 0.65)),
            (0.45, Color::rgba(255, 255, 255, 0.0)),
            (1.0, Color::rgba(0, 0, 0, 0.06)),
        ]
    };
    canvas.fill_linear_gradient_rect(0.0, 0.0, w, h, 0.0, 0.0, 0.0, w * 0.85, h * 0.85, &sheen_stops);

    // Inner chamfered hardware die recess
    let inset = (w.min(h) * 0.055).round();
    canvas.stroke_rounded_rect(
        inset,
        inset,
        w - inset * 2.0,
        h - inset * 2.0,
        (r - inset * 0.45).max(8.0),
        1.25,
        if is_dark {
            Color::rgba(255, 255, 255, 0.1)
        } else {
            Color::rgba(24, 24, 27, 0.12)
        },
    );

    // Precision corner registration marks
    let min_dim = w.min(h);
    let dot_off = inset + (min_dim * 0.031).clamp(8.0, 16.0);
    let dot_r = (min_dim * 0.0048).clamp(1.6, 2.5);
    let dot_color = if is_dark {
        Color::rgba(255, 255, 255, 0.22)
    } else {
        Color::rgba(24, 24, 27, 0.22)
    };
    for (dx, dy) in [
        (dot_off, dot_off),
        (w - dot_off, dot_off),
        (dot_off, h - dot_off),
        (w - dot_off, h - dot_off),
    ] {
        canvas.fill_circle(dx, dy, dot_r, dot_color);
    }

    // Accent power strip reservation along bottom
    let strip_w = w * 0.34;
    let strip_h = (min_dim * 0.0077).clamp(2.5, 4.0);
    let strip_margin = (min_dim * 0.042).clamp(10.0, 22.0);
    let strip_y = h - inset - strip_margin;

    // Proportional vertical stack so emblem, pins, kicker, title, and subtitle never overlap
    let top_bound = inset + (min_dim * 0.03).clamp(6.0, 16.0);
    let bot_bound = strip_y - (min_dim * 0.035).clamp(6.0, 18.0);
    let avail_h = (bot_bound - top_bound).max(40.0);

    let mut emblem_size = (min_dim * 0.14).clamp(18.0, 96.0);
    let mut pin_len = (min_dim * 0.0173).clamp(4.0, 9.0);
    let pin_w = (min_dim * 0.0031).clamp(1.0, 1.6);
    let mut k_size = (min_dim * 0.035).clamp(10.0, 18.0);
    let mut sub_size = (min_dim * 0.044).clamp(11.0, 23.0);

    let mut title_fs = (w * 0.165).round().min(min_dim * 0.22).min(86.0);
    let mut title_style = FontStyle {
        family: FontFamily::Display,
        size: title_fs,
        weight: 800,
        italic: false,
        letter_spacing: -title_fs * 0.04,
    };
    let measured = canvas.measure_text(&st.title, &title_style).0;
    if measured > w * 0.8 && measured > 0.0 {
        title_fs = (title_fs * ((w * 0.8) / measured)).floor().max(16.0);
    }

    let has_kicker = st.kicker.is_some();
    let has_sub = st.subtitle.is_some();
    let mut gap_ek = if has_kicker {
        (min_dim * 0.035).clamp(6.0, 18.0)
    } else {
        0.0
    };
    let mut gap_kt = if has_kicker {
        (min_dim * 0.025).clamp(4.0, 14.0)
    } else {
        (min_dim * 0.04).clamp(6.0, 20.0)
    };
    let mut gap_ts = if has_sub {
        (min_dim * 0.025).clamp(4.0, 14.0)
    } else {
        0.0
    };

    let raw_total_h = emblem_size
        + pin_len * 2.0
        + gap_ek
        + if has_kicker { k_size } else { 0.0 }
        + gap_kt
        + title_fs
        + gap_ts
        + if has_sub { sub_size } else { 0.0 };
    if raw_total_h > avail_h && raw_total_h > 0.0 {
        let fit = (avail_h / raw_total_h).clamp(0.45, 1.0);
        emblem_size *= fit;
        pin_len *= fit;
        k_size *= fit;
        title_fs *= fit;
        sub_size *= fit;
        gap_ek *= fit;
        gap_kt *= fit;
        gap_ts *= fit;
    }

    let total_h = emblem_size
        + pin_len * 2.0
        + gap_ek
        + if has_kicker { k_size } else { 0.0 }
        + gap_kt
        + title_fs
        + gap_ts
        + if has_sub { sub_size } else { 0.0 };
    let mut cursor_y = (top_bound + bot_bound - total_h) * 0.5;

    // Geometric silicon emblem above kicker/title
    let emblem_cx = w * 0.5;
    let emblem_cy = cursor_y + pin_len + emblem_size * 0.5;
    canvas.stroke_rounded_rect(
        emblem_cx - emblem_size * 0.5,
        emblem_cy - emblem_size * 0.5,
        emblem_size,
        emblem_size,
        emblem_size * 0.24,
        (min_dim * 0.0038).clamp(1.2, 2.0),
        if is_dark {
            Color::rgba(255, 255, 255, 0.34)
        } else {
            Color::rgba(24, 24, 27, 0.34)
        },
    );

    let core_size = emblem_size * 0.46;
    canvas.fill_rounded_rect(
        emblem_cx - core_size * 0.5,
        emblem_cy - core_size * 0.5,
        core_size,
        core_size,
        core_size * 0.24,
        st.accent,
    );

    // Micro die pins around emblem (3 per side = 12 total)
    let pin_color = if is_dark {
        Color::rgba(255, 255, 255, 0.24)
    } else {
        Color::rgba(24, 24, 27, 0.24)
    };
    for i in -1..=1 {
        let offset = i as f32 * emblem_size * 0.24;
        // Top & bottom
        canvas.draw_line(
            emblem_cx + offset,
            emblem_cy - emblem_size * 0.5,
            emblem_cx + offset,
            emblem_cy - emblem_size * 0.5 - pin_len,
            pin_w,
            pin_color,
        );
        canvas.draw_line(
            emblem_cx + offset,
            emblem_cy + emblem_size * 0.5,
            emblem_cx + offset,
            emblem_cy + emblem_size * 0.5 + pin_len,
            pin_w,
            pin_color,
        );
        // Left & right
        canvas.draw_line(
            emblem_cx - emblem_size * 0.5,
            emblem_cy + offset,
            emblem_cx - emblem_size * 0.5 - pin_len,
            emblem_cy + offset,
            pin_w,
            pin_color,
        );
        canvas.draw_line(
            emblem_cx + emblem_size * 0.5,
            emblem_cy + offset,
            emblem_cx + emblem_size * 0.5 + pin_len,
            emblem_cy + offset,
            pin_w,
            pin_color,
        );
    }
    cursor_y += emblem_size + pin_len * 2.0;

    // Kicker
    if let Some(kicker) = &st.kicker {
        cursor_y += gap_ek;
        let k_style = FontStyle {
            family: FontFamily::Sans,
            size: k_size,
            weight: 700,
            italic: false,
            letter_spacing: k_size * 0.18,
        };
        canvas.draw_text(
            &kicker.to_uppercase(),
            w * 0.5,
            cursor_y + k_size * 0.5,
            &k_style,
            if is_dark {
                st.accent
            } else {
                Color::from_hex("#18181B")
            },
            TextAlign::Center,
            TextBaseline::Middle,
        );
        cursor_y += k_size;
    }

    // Hero title (auto-fit)
    cursor_y += gap_kt;
    title_style.size = title_fs;
    title_style.letter_spacing = -title_fs * 0.04;
    canvas.draw_text(
        &st.title,
        w * 0.5,
        cursor_y + title_fs * 0.5,
        &title_style,
        if is_dark {
            Color::WHITE
        } else {
            Color::from_hex("#09090B")
        },
        TextAlign::Center,
        TextBaseline::Middle,
    );
    cursor_y += title_fs;

    // Subtitle
    if let Some(subtitle) = &st.subtitle {
        cursor_y += gap_ts;
        let sub_style = FontStyle {
            family: FontFamily::Sans,
            size: sub_size,
            weight: 600,
            italic: false,
            letter_spacing: 0.2,
        };
        canvas.draw_text(
            subtitle,
            w * 0.5,
            cursor_y + sub_size * 0.5,
            &sub_style,
            if is_dark {
                Color::rgba(255, 255, 255, 0.72)
            } else {
                Color::rgba(9, 9, 11, 0.72)
            },
            TextAlign::Center,
            TextBaseline::Middle,
        );
    }

    // Accent luminous power strip along bottom
    canvas.fill_rounded_rect(
        (w - strip_w) * 0.5,
        strip_y,
        strip_w,
        strip_h,
        strip_h * 0.5,
        st.accent,
    );
    canvas.restore();

    // Precision outer metallic bevel stroke
    let bevel_stops = if is_dark {
        [
            (0.0, Color::rgba(255, 255, 255, 0.34)),
            (0.5, Color::rgba(255, 255, 255, 0.1)),
            (1.0, Color::rgba(255, 255, 255, 0.18)),
        ]
    } else {
        [
            (0.0, Color::rgba(255, 255, 255, 0.9)),
            (0.5, Color::rgba(24, 24, 27, 0.14)),
            (1.0, Color::rgba(24, 24, 27, 0.22)),
        ]
    };
    stroke_linear_gradient_rounded_rect(
        canvas,
        1.0,
        1.0,
        w - 2.0,
        h - 2.0,
        r,
        1.5,
        0.0,
        0.0,
        w,
        h,
        &bevel_stops,
    );
}

fn render_card_copy_and_pills(
    st: &ProductCardState,
    canvas: &mut Canvas2D,
    w: f32,
    h: f32,
    pad: f32,
    is_dark: bool,
) {
    let content_w = w - pad * 2.0;
    let mut cursor_y = pad;

    if let Some(kicker) = &st.kicker {
        let k_size = 19.0;
        let k_style = FontStyle {
            family: FontFamily::Sans,
            size: k_size,
            weight: 700,
            italic: false,
            letter_spacing: k_size * 0.15,
        };
        canvas.draw_text(
            &kicker.to_uppercase(),
            pad,
            cursor_y,
            &k_style,
            st.accent,
            TextAlign::Left,
            TextBaseline::Top,
        );
        cursor_y += k_size + 18.0;
    }

    let mut title_fs = (h * 0.21).round().min(82.0);
    let mut title_style = FontStyle {
        family: FontFamily::Display,
        size: title_fs,
        weight: 800,
        italic: false,
        letter_spacing: -title_fs * 0.04,
    };
    let measured_title = canvas.measure_text(&st.title, &title_style).0;
    if measured_title > content_w && measured_title > 0.0 {
        title_fs = (title_fs * (content_w / measured_title)).floor().max(28.0);
        title_style.size = title_fs;
        title_style.letter_spacing = -title_fs * 0.04;
    }
    canvas.draw_text(
        &st.title,
        pad,
        cursor_y,
        &title_style,
        if is_dark {
            Color::WHITE
        } else {
            Color::from_hex("#18181B")
        },
        TextAlign::Left,
        TextBaseline::Top,
    );
    cursor_y += title_fs + 16.0;

    if let Some(subtitle) = &st.subtitle {
        let sub_style = FontStyle::sans(26.0, 500);
        let sub_color = if is_dark {
            Color::rgba(244, 244, 245, 0.78)
        } else {
            Color::from_hex("#52525B")
        };
        canvas.save();
        canvas.clip_rect(pad, cursor_y - 2.0, content_w, 42.0);
        canvas.draw_text(
            subtitle,
            pad,
            cursor_y,
            &sub_style,
            sub_color,
            TextAlign::Left,
            TextBaseline::Top,
        );
        canvas.restore();
    }

    if !st.pills.is_empty() {
        let pill_fs = 18.0;
        let pill_h = 42.0;
        let pill_pad_x = 20.0;
        let pill_gap = 12.0;
        let pill_y = h - pad - pill_h;
        let mut px = pad;
        let pill_style = FontStyle::sans(pill_fs, 600);
        let pill_bg = if is_dark {
            Color::rgba(255, 255, 255, 0.11)
        } else {
            Color::from_hex("#F5F5F7")
        };
        let pill_border = if is_dark {
            Color::rgba(255, 255, 255, 0.2)
        } else {
            Color::rgba(24, 24, 27, 0.12)
        };
        let pill_ink = if is_dark {
            Color::WHITE
        } else {
            Color::from_hex("#18181B")
        };

        for label in &st.pills {
            let text_w = canvas.measure_text(label, &pill_style).0;
            let pill_w = text_w + pill_pad_x * 2.0;
            if px + pill_w > w - pad + 4.0 {
                break;
            }
            canvas.fill_rounded_rect(px, pill_y, pill_w, pill_h, pill_h * 0.5, pill_bg);
            canvas.stroke_rounded_rect(px, pill_y, pill_w, pill_h, pill_h * 0.5, 1.25, pill_border);
            canvas.draw_text(
                label,
                px + pill_w * 0.5,
                pill_y + pill_h * 0.5 + 0.5,
                &pill_style,
                pill_ink,
                TextAlign::Center,
                TextBaseline::Middle,
            );
            px += pill_w + pill_gap;
        }
    }
}

fn render_bento(st: &ProductCardState, canvas: &mut Canvas2D, w: f32, h: f32) {
    let is_dark = st.theme == ProductCardTheme::Dark;
    let r = st.radius;
    let pad = (w.min(h) * 0.125).round();

    canvas.save();
    canvas.clip_rounded_rect(0.5, 0.5, w - 1.0, h - 1.0, r);
    canvas.fill_rounded_rect(
        0.5,
        0.5,
        w - 1.0,
        h - 1.0,
        r,
        if is_dark {
            Color::from_hex("#18181B")
        } else {
            Color::WHITE
        },
    );
    if is_dark {
        canvas.fill_rect(0.0, 0.0, w, 1.5, Color::rgba(255, 255, 255, 0.08));
    }
    render_card_copy_and_pills(st, canvas, w, h, pad, is_dark);
    canvas.restore();

    canvas.stroke_rounded_rect(
        0.5,
        0.5,
        w - 1.0,
        h - 1.0,
        r,
        1.5,
        if is_dark {
            Color::rgba(255, 255, 255, 0.22)
        } else {
            Color::rgba(24, 24, 27, 0.14)
        },
    );
}

fn render_glass(st: &ProductCardState, canvas: &mut Canvas2D, w: f32, h: f32) {
    let is_dark = st.theme == ProductCardTheme::Dark;
    let r = st.radius;
    let pad = (w.min(h) * 0.12).round();

    let glass_stops = if is_dark {
        [
            (0.0, Color::rgba(38, 38, 44, 0.78)),
            (1.0, Color::rgba(20, 20, 24, 0.66)),
        ]
    } else {
        [
            (0.0, Color::rgba(255, 255, 255, 0.84)),
            (1.0, Color::rgba(244, 244, 248, 0.68)),
        ]
    };

    fill_rect_linear_gradient_raw(canvas, 0.5, 0.5, w - 1.0, h - 1.0, r, 0.0, 0.0, w * 0.4, h, &glass_stops);

    canvas.save();
    canvas.clip_rounded_rect(0.5, 0.5, w - 1.0, h - 1.0, r);
    let sheen_stops = if is_dark {
        [
            (0.0, Color::rgba(255, 255, 255, 0.14)),
            (0.45, Color::rgba(255, 255, 255, 0.0)),
        ]
    } else {
        [
            (0.0, Color::rgba(255, 255, 255, 0.55)),
            (0.45, Color::rgba(255, 255, 255, 0.0)),
        ]
    };
    canvas.fill_linear_gradient_rect(0.0, 0.0, w, h, 0.0, 0.0, 0.0, w, h * 0.7, &sheen_stops);
    canvas.fill_rect(
        r * 0.6,
        0.75,
        w - r * 1.2,
        1.5,
        if is_dark {
            Color::rgba(255, 255, 255, 0.28)
        } else {
            Color::rgba(255, 255, 255, 0.92)
        },
    );
    render_card_copy_and_pills(st, canvas, w, h, pad, is_dark);
    canvas.restore();

    canvas.stroke_rounded_rect(
        0.5,
        0.5,
        w - 1.0,
        h - 1.0,
        r,
        1.25,
        if is_dark {
            Color::rgba(255, 255, 255, 0.24)
        } else {
            Color::rgba(24, 24, 27, 0.14)
        },
    );
}

struct ProductCardContent {
    state: Arc<RwLock<ProductCardState>>,
}

impl NodeContent for ProductCardContent {
    fn kind_name(&self) -> &'static str {
        "productCard3d"
    }

    fn dirty_hash(&self, node: &Node3D, t: f64, _use_live: bool) -> Option<u64> {
        let w = node.width.at(t).round() as i32;
        let h = node.height.at(t).round() as i32;
        let st = self.state.read();
        let sig = format!(
            "pcard:{w}x{h}:{:?}::{:?}::{:?}::{}::{:?}::{:?}::{}::{}",
            st.variant,
            st.theme,
            st.kicker,
            st.title,
            st.subtitle,
            st.accent,
            st.pills.join("|"),
            st.radius
        );
        Some(fnv1a64(sig.as_bytes()))
    }

    fn render_surface(&self, _node: &Node3D, canvas: &mut Canvas2D, _t: f64, _use_live: bool) {
        let st = self.state.read().clone();
        let w = canvas.width();
        let h = canvas.height();
        match st.variant {
            ProductCardVariant::Silicon => render_silicon(&st, canvas, w, h),
            ProductCardVariant::Glass => render_glass(&st, canvas, w, h),
            ProductCardVariant::Bento => render_bento(&st, canvas, w, h),
        }
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// Handle to a 3D hero product card node (`Silicon`, `Bento`, or `Glass`).
#[derive(Clone)]
pub struct ProductCard3D {
    node: Node3D,
    state: Arc<RwLock<ProductCardState>>,
}

impl Deref for ProductCard3D {
    type Target = Node3D;

    #[inline]
    fn deref(&self) -> &Self::Target {
        &self.node
    }
}

impl IntoNode for ProductCard3D {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node
    }
}

impl IntoNode for &ProductCard3D {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node.clone()
    }
}

impl ProductCard3D {
    pub fn new(title: impl Into<String>) -> Self {
        Self::with_variant(ProductCardVariant::Bento, title)
    }

    pub fn with_variant(variant: ProductCardVariant, title: impl Into<String>) -> Self {
        let (def_w, def_h, def_r) = default_card_dimensions(variant);
        let state = Arc::new(RwLock::new(ProductCardState {
            variant,
            theme: ProductCardTheme::Dark,
            kicker: None,
            title: title.into(),
            subtitle: None,
            accent: Color::from_hex("#FFD23F"),
            pills: Vec::new(),
            radius: def_r,
        }));
        let mut node = Node3D::new(ProductCardContent {
            state: Arc::clone(&state),
        })
        .size(def_w, def_h)
        .cast_shadow(true)
        .dpr(2.0);
        if variant == ProductCardVariant::Glass {
            node = node.glass(GlassOptions {
                enabled: true,
                ior: 1.14,
                roughness: 0.24,
                rim_specular: 0.78,
            });
        }
        Self { node, state }
    }

    pub fn variant(mut self, variant: ProductCardVariant) -> Self {
        let (def_w, def_h, def_r) = default_card_dimensions(variant);
        {
            let mut st = self.state.write();
            st.variant = variant;
            st.radius = def_r;
        }
        self.node = self.node.size(def_w, def_h);
        if variant == ProductCardVariant::Glass {
            self.node = self.node.glass(GlassOptions {
                enabled: true,
                ior: 1.14,
                roughness: 0.24,
                rim_specular: 0.78,
            });
        }
        self
    }

    pub fn theme(self, theme: ProductCardTheme) -> Self {
        self.state.write().theme = theme;
        self
    }

    pub fn kicker(self, kicker: impl Into<String>) -> Self {
        self.state.write().kicker = Some(kicker.into());
        self
    }

    pub fn title(self, title: impl Into<String>) -> Self {
        self.state.write().title = title.into();
        self
    }

    pub fn subtitle(self, subtitle: impl Into<String>) -> Self {
        self.state.write().subtitle = Some(subtitle.into());
        self
    }

    pub fn accent(self, color: impl Into<Color>) -> Self {
        self.state.write().accent = color.into();
        self
    }

    pub fn pills<S: Into<String>>(self, pills: Vec<S>) -> Self {
        self.state.write().pills = pills.into_iter().map(Into::into).collect();
        self
    }

    pub fn radius(self, radius: f32) -> Self {
        self.state.write().radius = radius.max(0.0);
        self
    }

    /// Crisp 3D spring reveal (`opacity 0->1`, `scale 0.86->1`, `rotY -14->0`, `z -80->initial`).
    pub fn reveal(&self) -> Action {
        self.reveal_with(ProductCardRevealOptions::default())
    }

    /// Customized 3D reveal entrance.
    pub fn reveal_with(&self, opts: ProductCardRevealOptions) -> Action {
        let mut tween = Tween::default().ease(opts.ease).delay(opts.delay);
        if let Some(d) = opts.duration {
            tween = tween.duration(d);
        }
        let fade_dur = opts
            .duration
            .map(|d| (d * 0.55).min(0.28))
            .unwrap_or(0.24);
        let fade_tw = Tween::dur(fade_dur).ease(Ease::OutCubic).delay(opts.delay);
        action_all(vec![
            self.visible.snap(true),
            self.opacity.from_to(0.0, 1.0, fade_tw),
            self.scale.from_to(opts.from_scale, 1.0, tween),
            self.rot_y.from_to(opts.from_rot_y, 0.0, tween),
            self.z.from_to(opts.from_z, self.z.initial(), tween),
        ])
    }

    // --- Fluent Node3D forwarding builders ---

    pub fn id(self, id: impl Into<String>) -> Self {
        Self {
            node: self.node.id(id),
            state: self.state,
        }
    }

    pub fn pos(self, x: f64, y: f64, z: f64) -> Self {
        Self {
            node: self.node.pos(x, y, z),
            state: self.state,
        }
    }

    pub fn rot(self, rx: f64, ry: f64, rz: f64) -> Self {
        Self {
            node: self.node.rot(rx, ry, rz),
            state: self.state,
        }
    }

    pub fn size(self, width: f64, height: f64) -> Self {
        Self {
            node: self.node.size(width, height),
            state: self.state,
        }
    }

    pub fn hidden(self) -> Self {
        Self {
            node: self.node.hidden(),
            state: self.state,
        }
    }

    pub fn opacity(self, opacity: f64) -> Self {
        Self {
            node: self.node.opacity(opacity),
            state: self.state,
        }
    }

    pub fn emissive(self, emissive: f64) -> Self {
        Self {
            node: self.node.emissive(emissive),
            state: self.state,
        }
    }

    pub fn bloom_boost(self, boost: f64) -> Self {
        Self {
            node: self.node.bloom_boost(boost),
            state: self.state,
        }
    }

    pub fn render_order(self, order: i32) -> Self {
        Self {
            node: self.node.render_order(order),
            state: self.state,
        }
    }

    pub fn oled(self, intensity: f32, pitch: f32) -> Self {
        Self {
            node: self.node.oled(intensity, pitch),
            state: self.state,
        }
    }

    pub fn cast_shadow(self, cast: bool) -> Self {
        Self {
            node: self.node.cast_shadow(cast),
            state: self.state,
        }
    }

    pub fn dpr(self, dpr: f32) -> Self {
        Self {
            node: self.node.dpr(dpr),
            state: self.state,
        }
    }

    pub fn stylize(self, stylize: bool) -> Self {
        Self {
            node: self.node.stylize(stylize),
            state: self.state,
        }
    }

    pub fn glass(self, opts: GlassOptions) -> Self {
        Self {
            node: self.node.glass(opts),
            state: self.state,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::stage::Stage;

    #[test]
    fn variant_defaults_and_glass_options() {
        let silicon = ProductCard3D::with_variant(ProductCardVariant::Silicon, "M4");
        assert_eq!(silicon.width.initial(), 520.0);
        assert_eq!(silicon.height.initial(), 520.0);
        assert!(silicon.glass_opts().is_none());

        let glass = ProductCard3D::with_variant(ProductCardVariant::Glass, "Liquid");
        assert_eq!(glass.width.initial(), 680.0);
        assert_eq!(glass.height.initial(), 380.0);
        assert!(glass.glass_opts().is_some_and(|g| g.enabled));

        let bento = ProductCard3D::with_variant(ProductCardVariant::Bento, "Bento");
        assert_eq!(bento.width.initial(), 780.0);
        assert_eq!(bento.height.initial(), 360.0);
    }

    #[test]
    fn reveal_animates_card_into_place() {
        let mut stage = Stage::new();
        let card = stage.add(
            ProductCard3D::with_variant(ProductCardVariant::Silicon, "B1")
                .kicker("BEBOU SILICON")
                .subtitle("Native Metal")
                .pills(vec!["60 fps", "Zero copy"])
                .pos(0.0, 0.0, 20.0),
        );
        stage.act(|a| {
            a.run(card.reveal());
        });
        stage.seek(0.0);
        assert!((card.opacity.value() - 0.0).abs() < 1e-6);
        assert!((card.z.value() - (-80.0)).abs() < 1e-6);
        stage.seek(1.0);
        assert!((card.opacity.value() - 1.0).abs() < 1e-4);
        assert!((card.z.value() - 20.0).abs() < 1e-2);
    }

    #[test]
    fn renders_all_three_variants() {
        for (variant, theme) in [
            (ProductCardVariant::Silicon, ProductCardTheme::Dark),
            (ProductCardVariant::Bento, ProductCardTheme::Light),
            (ProductCardVariant::Glass, ProductCardTheme::Dark),
        ] {
            let card = ProductCard3D::with_variant(variant, "Render")
                .theme(theme)
                .kicker("ENGINE")
                .subtitle("Hardware accelerated")
                .pills(vec!["Metal", "WGPU"]);
            let mut canvas = Canvas2D::new(
                card.width.initial() as f32,
                card.height.initial() as f32,
                1.0,
            );
            card.content()
                .render_surface(&card, &mut canvas, 0.0, false);
            assert!(canvas.as_premul_rgba().iter().any(|&b| b > 0));
        }
    }
}
