//! Stop-motion paper cutout primitives, textures, articulated stickman, Polaroid card, and viral captions.

use std::any::Any;
use std::f32::consts::PI;
use std::ops::Deref;
use std::sync::Arc;

use parking_lot::RwLock;
use tiny_skia::{
    FillRule, FilterQuality, LineCap, LineJoin, Mask, Paint, Path, PathBuilder, Pattern, Pixmap,
    Rect, SpreadMode, Stroke, Transform,
};

use crate::canvas::{Canvas2D, FontFamily, FontStyle, TextAlign, TextBaseline};
use crate::math::{Color, Ease, SpringConfig, fnv1a64, lerp};
use crate::reactive::{Action, AnyProp, Prop, PropValue, action_all};
use crate::stage::{GlassOptions, IntoNode, Node3D, NodeContent};
use crate::units::Tween;

/// Callback signature for custom vector illustrations drawn inside a [`PaperCard`] well.
pub type PaperIllustrationFn = Arc<dyn Fn(&mut Canvas2D, (f32, f32, f32, f32), i32, f64) + Send + Sync>;

/// Tactile surface presets matching TS `PAPER_SURFACE_PALETTES`.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Hash)]
pub enum PaperSurface {
    #[default]
    Chalkboard,
    Cream,
    Craft,
    Sage,
    Lavender,
    Midnight,
}

/// Complete tactile surface palette colors.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct PaperSurfacePalette {
    pub base: Color,
    pub grain_light: Color,
    pub grain_dark: Color,
    pub crease_light: Color,
    pub crease_dark: Color,
    pub vignette: Color,
    pub default_ink: Color,
}

impl PaperSurface {
    pub const fn palette(self) -> PaperSurfacePalette {
        match self {
            PaperSurface::Chalkboard => PaperSurfacePalette {
                base: Color::rgb(0x23, 0x27, 0x2B),
                grain_light: Color::rgba(246, 241, 232, 0.075),
                grain_dark: Color::rgba(8, 10, 12, 0.16),
                crease_light: Color::rgba(255, 250, 240, 0.032),
                crease_dark: Color::rgba(0, 0, 0, 0.075),
                vignette: Color::rgba(8, 10, 14, 0.44),
                default_ink: Color::rgb(0xF5, 0xF0, 0xE6),
            },
            PaperSurface::Cream => PaperSurfacePalette {
                base: Color::rgb(0xF5, 0xEF, 0xE2),
                grain_light: Color::rgba(255, 255, 255, 0.42),
                grain_dark: Color::rgba(105, 86, 62, 0.075),
                crease_light: Color::rgba(255, 255, 255, 0.32),
                crease_dark: Color::rgba(92, 74, 52, 0.06),
                vignette: Color::rgba(72, 54, 34, 0.14),
                default_ink: Color::rgb(0x2B, 0x1A, 0x10),
            },
            PaperSurface::Craft => PaperSurfacePalette {
                base: Color::rgb(0xD9, 0xC2, 0xA3),
                grain_light: Color::rgba(255, 248, 235, 0.24),
                grain_dark: Color::rgba(88, 60, 32, 0.11),
                crease_light: Color::rgba(255, 248, 234, 0.18),
                crease_dark: Color::rgba(74, 48, 24, 0.09),
                vignette: Color::rgba(54, 34, 16, 0.22),
                default_ink: Color::rgb(0x2B, 0x1A, 0x10),
            },
            PaperSurface::Sage => PaperSurfacePalette {
                base: Color::rgb(0xD7, 0xE2, 0xD4),
                grain_light: Color::rgba(255, 255, 255, 0.28),
                grain_dark: Color::rgba(42, 62, 46, 0.085),
                crease_light: Color::rgba(255, 255, 255, 0.22),
                crease_dark: Color::rgba(34, 52, 38, 0.07),
                vignette: Color::rgba(28, 44, 32, 0.16),
                default_ink: Color::rgb(0x23, 0x2B, 0x24),
            },
            PaperSurface::Lavender => PaperSurfacePalette {
                base: Color::rgb(0xFA, 0xF3, 0xFC),
                grain_light: Color::rgba(255, 255, 255, 0.48),
                grain_dark: Color::rgba(108, 72, 128, 0.065),
                crease_light: Color::rgba(255, 255, 255, 0.36),
                crease_dark: Color::rgba(96, 64, 118, 0.055),
                vignette: Color::rgba(78, 48, 96, 0.11),
                default_ink: Color::rgb(0x2B, 0x1A, 0x10),
            },
            PaperSurface::Midnight => PaperSurfacePalette {
                base: Color::rgb(0x17, 0x1C, 0x28),
                grain_light: Color::rgba(232, 238, 255, 0.055),
                grain_dark: Color::rgba(4, 6, 12, 0.24),
                crease_light: Color::rgba(215, 228, 255, 0.04),
                crease_dark: Color::rgba(2, 4, 10, 0.18),
                vignette: Color::rgba(3, 5, 12, 0.50),
                default_ink: Color::rgb(0xF6, 0xF3, 0xEC),
            },
        }
    }
}

/// Facial expression presets for [`PaperStickman`].
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Hash)]
pub enum PaperExpression {
    #[default]
    Neutral,
    Happy,
    Wince,
    Shock,
    Sweat,
    Relieved,
    Idea,
    Shiver,
}

impl PropValue for PaperExpression {
    const IS_DISCRETE: bool = true;

    fn interpolate(from: &Self, to: &Self, e: f64) -> Self {
        if e >= 1.0 { *to } else { *from }
    }

    fn encode_channels(&self, out: &mut Vec<f64>) {
        out.clear();
        let code = match self {
            PaperExpression::Neutral => 0,
            PaperExpression::Happy => 1,
            PaperExpression::Wince => 2,
            PaperExpression::Shock => 3,
            PaperExpression::Sweat => 4,
            PaperExpression::Relieved => 5,
            PaperExpression::Idea => 6,
            PaperExpression::Shiver => 7,
        };
        out.push(code as f64);
    }

    fn decode_channels(channels: &[f64]) -> Self {
        match channels.first().copied().unwrap_or(0.0).round() as i32 {
            1 => PaperExpression::Happy,
            2 => PaperExpression::Wince,
            3 => PaperExpression::Shock,
            4 => PaperExpression::Sweat,
            5 => PaperExpression::Relieved,
            6 => PaperExpression::Idea,
            7 => PaperExpression::Shiver,
            _ => PaperExpression::Neutral,
        }
    }
}

/// Named pose presets for [`PaperStickman`].
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Hash)]
pub enum PaperPose {
    #[default]
    Idle,
    Walk,
    Shiver,
    PointUp,
    Celebrate,
    Thinking,
    Wave,
}

/// Joint angles (degrees) and expression describing a stickman pose.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct PaperStickmanPoseValues {
    pub head_tilt: f64,
    pub torso_lean: f64,
    pub left_arm: f64,
    pub left_forearm: f64,
    pub right_arm: f64,
    pub right_forearm: f64,
    pub left_leg: f64,
    pub left_knee: f64,
    pub right_leg: f64,
    pub right_knee: f64,
    pub bob_y: f64,
    pub expression: PaperExpression,
}

impl PaperPose {
    pub const fn values(self) -> PaperStickmanPoseValues {
        match self {
            PaperPose::Idle => PaperStickmanPoseValues {
                head_tilt: -3.0,
                torso_lean: 0.0,
                left_arm: -22.0,
                left_forearm: 12.0,
                right_arm: 24.0,
                right_forearm: -14.0,
                left_leg: -10.0,
                left_knee: 4.0,
                right_leg: 10.0,
                right_knee: -4.0,
                bob_y: 0.0,
                expression: PaperExpression::Neutral,
            },
            PaperPose::Walk => PaperStickmanPoseValues {
                head_tilt: 5.0,
                torso_lean: 7.0,
                left_arm: -38.0,
                left_forearm: 24.0,
                right_arm: 42.0,
                right_forearm: 26.0,
                left_leg: 26.0,
                left_knee: -18.0,
                right_leg: -28.0,
                right_knee: -12.0,
                bob_y: -8.0,
                expression: PaperExpression::Happy,
            },
            PaperPose::Shiver => PaperStickmanPoseValues {
                head_tilt: -9.0,
                torso_lean: 4.0,
                left_arm: 22.0,
                left_forearm: 92.0,
                right_arm: -22.0,
                right_forearm: -92.0,
                left_leg: -8.0,
                left_knee: 14.0,
                right_leg: 8.0,
                right_knee: -14.0,
                bob_y: 8.0,
                expression: PaperExpression::Shiver,
            },
            PaperPose::PointUp => PaperStickmanPoseValues {
                head_tilt: -10.0,
                torso_lean: -4.0,
                left_arm: -26.0,
                left_forearm: 18.0,
                right_arm: 132.0,
                right_forearm: 18.0,
                left_leg: -12.0,
                left_knee: 0.0,
                right_leg: 14.0,
                right_knee: -4.0,
                bob_y: -4.0,
                expression: PaperExpression::Idea,
            },
            PaperPose::Celebrate => PaperStickmanPoseValues {
                head_tilt: 6.0,
                torso_lean: -2.0,
                left_arm: -138.0,
                left_forearm: -14.0,
                right_arm: 138.0,
                right_forearm: 14.0,
                left_leg: -18.0,
                left_knee: 10.0,
                right_leg: 18.0,
                right_knee: -10.0,
                bob_y: -16.0,
                expression: PaperExpression::Relieved,
            },
            PaperPose::Thinking => PaperStickmanPoseValues {
                head_tilt: 11.0,
                torso_lean: 4.0,
                left_arm: -20.0,
                left_forearm: 10.0,
                right_arm: 36.0,
                right_forearm: 104.0,
                left_leg: -9.0,
                left_knee: 0.0,
                right_leg: 9.0,
                right_knee: 0.0,
                bob_y: 0.0,
                expression: PaperExpression::Sweat,
            },
            PaperPose::Wave => PaperStickmanPoseValues {
                head_tilt: -8.0,
                torso_lean: -4.0,
                left_arm: -22.0,
                left_forearm: 12.0,
                right_arm: 132.0,
                right_forearm: 32.0,
                left_leg: -12.0,
                left_knee: 0.0,
                right_leg: 12.0,
                right_knee: -4.0,
                bob_y: -4.0,
                expression: PaperExpression::Happy,
            },
        }
    }
}

// ============================================================================
// Procedural stop-motion helpers (verbatim from src/blocks/paperCutout.ts)
// ============================================================================

/// Quantizes continuous time `t` to a stop-motion frame rate (TS default `10 fps`).
#[inline]
pub fn posterize_time(t: f64, fps: f64) -> f64 {
    let safe_fps = fps.max(1.0);
    let clamped_t = t.max(0.0);
    (clamped_t * safe_fps + 1e-6).floor() / safe_fps
}

/// Returns deterministic stop-motion boil frame index at `fps` (TS default `8 fps`).
#[inline]
pub fn boil_frame(t: f64, fps: f64) -> i32 {
    let safe_fps = fps.max(1.0);
    (t.max(0.0) * safe_fps + 1e-6).floor() as i32
}

/// Fast deterministic `[0, 1)` scalar noise from an integer seed (matches TS `paperNoise01`).
#[inline]
pub fn paper_noise01(seed: i32) -> f64 {
    let mut x = seed.wrapping_add(0x9e3779b9_u32 as i32);
    x = (x ^ ((x as u32) >> 16) as i32).wrapping_mul(0x85ebca6b_u32 as i32);
    x = (x ^ ((x as u32) >> 13) as i32).wrapping_mul(0xc2b2ae35_u32 as i32);
    let out = (x as u32) ^ ((x as u32) >> 16);
    out as f64 / 4_294_967_296.0
}

#[inline]
fn jitter(seed: i32, amp: f32) -> f32 {
    (paper_noise01(seed) as f32 * 2.0 - 1.0) * amp
}

/// Builds a closed polygon path with hand-cut irregular scissor edges that subtly boil per frame.
pub fn trace_scissor_polygon(
    points: &[(f32, f32)],
    frame: i32,
    seed: i32,
    roughness: f32,
    step_px: f32,
    faceted: bool,
) -> Option<Path> {
    if points.len() < 3 {
        return None;
    }
    let step_safe = step_px.max(8.0);
    let mut sampled: Vec<(f32, f32)> = Vec::new();
    let mut idx = 0_i32;

    for i in 0..points.len() {
        let a = points[i];
        let b = points[(i + 1) % points.len()];
        let dx = b.0 - a.0;
        let dy = b.1 - a.1;
        let len = dx.hypot(dy);
        let steps = (len / step_safe).round().max(1.0) as usize;
        let nx = if len > 1e-4 { -dy / len } else { 0.0 };
        let ny = if len > 1e-4 { dx / len } else { 0.0 };
        let denom_len = len.max(1.0);

        for s in 0..steps {
            let u = s as f32 / steps as f32;
            let px = a.0 + dx * u;
            let py = a.1 + dy * u;
            let static_seed = seed.wrapping_mul(1009).wrapping_add(idx.wrapping_mul(37));
            let boil_seed = seed
                .wrapping_mul(4099)
                .wrapping_add(idx.wrapping_mul(97))
                .wrapping_add(frame.wrapping_mul(7919));
            let n_off =
                jitter(static_seed, roughness * 0.72) + jitter(boil_seed, roughness * 0.28);
            let t_off = jitter(static_seed.wrapping_add(13), roughness * 0.22);
            sampled.push((
                px + nx * n_off + (dx / denom_len) * t_off,
                py + ny * n_off + (dy / denom_len) * t_off,
            ));
            idx = idx.wrapping_add(1);
        }
    }

    if sampled.len() < 3 {
        return None;
    }

    let mut pb = PathBuilder::new();
    pb.move_to(sampled[0].0, sampled[0].1);
    if faceted {
        for &(x, y) in &sampled[1..] {
            pb.line_to(x, y);
        }
    } else {
        for i in 1..sampled.len() {
            let prev = sampled[i - 1];
            let cur = sampled[i];
            pb.quad_to(prev.0, prev.1, (prev.0 + cur.0) * 0.5, (prev.1 + cur.1) * 0.5);
        }
    }
    pb.close();
    pb.finish()
}

/// Builds a rounded rectangle point ring suitable for [`trace_scissor_polygon`].
pub fn build_rounded_rect_points(
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    radius: f32,
    corner_segments: usize,
) -> Vec<(f32, f32)> {
    let r = radius.clamp(0.0, w.min(h) * 0.48);
    if r <= 1.0 {
        return vec![(x, y), (x + w, y), (x + w, y + h), (x, y + h)];
    }
    let segs = corner_segments.max(1);
    let mut pts = Vec::with_capacity((segs + 1) * 4);
    let corners = [
        (x + w - r, y + r, -PI * 0.5, 0.0),
        (x + w - r, y + h - r, 0.0, PI * 0.5),
        (x + r, y + h - r, PI * 0.5, PI),
        (x + r, y + r, PI, PI * 1.5),
    ];
    for (cx, cy, a0, a1) in corners {
        for i in 0..=segs {
            let a = lerp(a0 as f64, a1 as f64, i as f64 / segs as f64) as f32;
            pts.push((cx + a.cos() * r, cy + a.sin() * r));
        }
    }
    pts
}

/// Draws an organic chisel-tip yellow highlighter swipe from left to right (`progress` in `[0, 1]`).
#[allow(clippy::too_many_arguments)]
pub fn draw_highlighter_stroke(
    canvas: &mut Canvas2D,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    progress: f32,
    color: Color,
    frame: i32,
    seed: i32,
    tilt_deg: f32,
    alpha: f32,
) {
    let p = progress.clamp(0.0, 1.0);
    if p <= 0.005 || w <= 1.0 || h <= 1.0 {
        return;
    }
    let draw_w = w * p;
    let slant = (h * 0.22).min(10.0);
    let top_y = -h * 0.5;
    let bot_y = h * 0.5;
    let pts = [
        (slant, top_y),
        (draw_w + slant, top_y),
        (draw_w, bot_y),
        (0.0, bot_y),
    ];
    let Some(path) = trace_scissor_polygon(&pts, frame, seed, 1.6, 26.0, false) else {
        return;
    };

    canvas.save();
    canvas.translate(x, y + h * 0.5);
    canvas.rotate_rad(tilt_deg * PI / 180.0);
    let prev_a = canvas.alpha();
    canvas.set_alpha(prev_a * alpha);
    let paint = solid_paint(color, canvas.alpha());
    canvas.fill_path(&path, &paint);
    canvas.restore();
}

// ============================================================================
// Internal raster helpers (fast alpha box blur, shadows, fibers, limb strips)
// ============================================================================

fn solid_paint(color: Color, alpha_mul: f32) -> Paint<'static> {
    let mut p = Paint::default();
    p.set_color_rgba8(
        (color.r.clamp(0.0, 1.0) * 255.0).round() as u8,
        (color.g.clamp(0.0, 1.0) * 255.0).round() as u8,
        (color.b.clamp(0.0, 1.0) * 255.0).round() as u8,
        ((color.a * alpha_mul).clamp(0.0, 1.0) * 255.0).round() as u8,
    );
    p.anti_alias = true;
    p
}

fn box_blur_h_alpha(src: &[u8], dst: &mut [u8], w: usize, h: usize, r: usize) {
    let win = (r * 2 + 1) as u32;
    for y in 0..h {
        let row = y * w;
        let mut sum = 0_u32;
        for k in -(r as isize)..=(r as isize) {
            let sx = k.clamp(0, (w - 1) as isize) as usize;
            sum += src[row + sx] as u32;
        }
        for x in 0..w {
            dst[row + x] = (sum / win) as u8;
            let x_rem = (x as isize - r as isize).clamp(0, (w - 1) as isize) as usize;
            let x_add = (x as isize + r as isize + 1).clamp(0, (w - 1) as isize) as usize;
            sum = sum + src[row + x_add] as u32 - src[row + x_rem] as u32;
        }
    }
}

fn box_blur_v_alpha(src: &[u8], dst: &mut [u8], w: usize, h: usize, r: usize) {
    let win = (r * 2 + 1) as u32;
    for x in 0..w {
        let mut sum = 0_u32;
        for k in -(r as isize)..=(r as isize) {
            let sy = k.clamp(0, (h - 1) as isize) as usize;
            sum += src[sy * w + x] as u32;
        }
        for y in 0..h {
            dst[y * w + x] = (sum / win) as u8;
            let y_rem = (y as isize - r as isize).clamp(0, (h - 1) as isize) as usize;
            let y_add = (y as isize + r as isize + 1).clamp(0, (h - 1) as isize) as usize;
            sum = sum + src[y_add * w + x] as u32 - src[y_rem * w + x] as u32;
        }
    }
}

fn blur_alpha_in_place(alpha: &mut [u8], w: usize, h: usize, sigma: f32) {
    if sigma < 0.5 || w == 0 || h == 0 {
        return;
    }
    let w_ideal = (4.0 * sigma * sigma + 1.0).sqrt();
    let box_r = (((w_ideal - 1.0) * 0.5).round() as usize).max(1);
    let mut scratch = vec![0_u8; alpha.len()];
    for _ in 0..3 {
        box_blur_h_alpha(alpha, &mut scratch, w, h, box_r);
        box_blur_v_alpha(&scratch, alpha, w, h, box_r);
    }
}

#[allow(clippy::too_many_arguments)]
fn draw_path_drop_shadow(
    canvas: &mut Canvas2D,
    path: &Path,
    xform: Transform,
    dx: f32,
    dy: f32,
    blur_radius: f32,
    color: Color,
) {
    if color.a <= 0.002 {
        return;
    }
    let bounds = path.bounds();
    let dpr = canvas.dpr().max(0.25);
    let blur_scale = if blur_radius >= 20.0 {
        (dpr * 0.5).max(0.35)
    } else {
        dpr
    };
    let sigma = (blur_radius.max(0.0) * 0.5) * blur_scale;
    let pad_px = (sigma * 3.0).ceil().max(2.0) as usize;

    // Transform local bounds into pixel space to tightly size the offscreen buffer.
    let mut corners = [
        tiny_skia::Point::from_xy(bounds.left(), bounds.top()),
        tiny_skia::Point::from_xy(bounds.right(), bounds.top()),
        tiny_skia::Point::from_xy(bounds.right(), bounds.bottom()),
        tiny_skia::Point::from_xy(bounds.left(), bounds.bottom()),
    ];
    xform.map_points(&mut corners);
    let mut min_x = f32::INFINITY;
    let mut min_y = f32::INFINITY;
    let mut max_x = f32::NEG_INFINITY;
    let mut max_y = f32::NEG_INFINITY;
    for p in corners {
        min_x = min_x.min(p.x);
        min_y = min_y.min(p.y);
        max_x = max_x.max(p.x);
        max_y = max_y.max(p.y);
    }
    if !min_x.is_finite() || max_x <= min_x || max_y <= min_y {
        return;
    }

    let local_min_x = (min_x / dpr + dx) - pad_px as f32 / blur_scale;
    let local_min_y = (min_y / dpr + dy) - pad_px as f32 / blur_scale;
    let span_w = (max_x - min_x) / dpr;
    let span_h = (max_y - min_y) / dpr;
    let buf_w = (span_w * blur_scale).ceil().max(1.0) as usize + pad_px * 2;
    let buf_h = (span_h * blur_scale).ceil().max(1.0) as usize + pad_px * 2;
    if buf_w > 4096 || buf_h > 4096 {
        return;
    }

    let Some(mut tmp) = Pixmap::new(buf_w as u32, buf_h as u32) else {
        return;
    };
    let draw_xform = xform
        .post_translate(dx * dpr - local_min_x * dpr, dy * dpr - local_min_y * dpr)
        .post_scale(blur_scale / dpr, blur_scale / dpr);
    let mut mask_paint = Paint::default();
    mask_paint.set_color_rgba8(255, 255, 255, 255);
    mask_paint.anti_alias = true;
    tmp.fill_path(path, &mask_paint, FillRule::Winding, draw_xform, None);

    let data = tmp.data_mut();
    let mut alpha_buf: Vec<u8> = data.chunks_exact(4).map(|p| p[3]).collect();
    blur_alpha_in_place(&mut alpha_buf, buf_w, buf_h, sigma);

    let sr = (color.r.clamp(0.0, 1.0) * 255.0).round() as u32;
    let sg = (color.g.clamp(0.0, 1.0) * 255.0).round() as u32;
    let sb = (color.b.clamp(0.0, 1.0) * 255.0).round() as u32;
    let sa = color.a.clamp(0.0, 1.0);
    for (px, &ma) in data.chunks_exact_mut(4).zip(alpha_buf.iter()) {
        let a = (ma as f32 * sa).round().clamp(0.0, 255.0) as u32;
        px[0] = ((sr * a + 127) / 255) as u8;
        px[1] = ((sg * a + 127) / 255) as u8;
        px[2] = ((sb * a + 127) / 255) as u8;
        px[3] = a as u8;
    }

    let Some(rect) = Rect::from_xywh(
        local_min_x,
        local_min_y,
        buf_w as f32 / blur_scale,
        buf_h as f32 / blur_scale,
    ) else {
        return;
    };
    let pat = Pattern::new(
        tmp.as_ref(),
        SpreadMode::Pad,
        FilterQuality::Bilinear,
        1.0,
        Transform::from_scale(1.0 / blur_scale, 1.0 / blur_scale)
            .post_translate(local_min_x, local_min_y),
    );
    let paint = Paint {
        shader: pat,
        anti_alias: true,
        ..Paint::default()
    };
    canvas.pixmap_mut().fill_rect(
        rect,
        &paint,
        Transform::from_scale(dpr, dpr),
        None,
    );
}

fn draw_paper_fibers(
    canvas: &mut Canvas2D,
    w: f32,
    h: f32,
    palette: &PaperSurfacePalette,
    frame: i32,
    seed: i32,
    density: f32,
) {
    let area_scale = ((w * h) / (1080.0 * 1920.0)).max(0.4);
    let speckle_count = (280.0 * area_scale * density).round() as i32;
    let fiber_count = (52.0 * area_scale * density).round() as i32;
    let crease_count = (6.0 * density).round().max(3.0) as i32;

    // Soft fold creases
    for i in 0..crease_count {
        let s = seed.wrapping_mul(313).wrapping_add(i.wrapping_mul(71));
        let x0 = paper_noise01(s + 1) as f32 * w;
        let y0 = paper_noise01(s + 2) as f32 * h;
        let angle = paper_noise01(s + 3) as f32 * PI;
        let span = w.max(h) * (0.45 + paper_noise01(s + 4) as f32 * 0.45);
        let dx = angle.cos() * span * 0.5;
        let dy = angle.sin() * span * 0.5;
        let nx = -angle.sin();
        let ny = angle.cos();
        let shift = jitter(s.wrapping_add(frame.wrapping_mul(19)), 1.5);

        let col = if i % 2 == 0 {
            palette.crease_light
        } else {
            palette.crease_dark
        };
        canvas.draw_line(
            x0 - dx + shift,
            y0 - dy,
            x0 + dx + shift,
            y0 + dy,
            18.0 + paper_noise01(s + 5) as f32 * 44.0,
            col,
        );
        canvas.draw_line(
            x0 - dx + nx * 6.0 + shift,
            y0 - dy + ny * 6.0,
            x0 + dx + nx * 6.0 + shift,
            y0 + dy + ny * 6.0,
            1.5,
            palette.crease_light,
        );
    }

    // Speckles (use fill_path to bypass tiny-skia 0.11 hairline_aa subpixel fill_rect debug_assert)
    for i in 0..speckle_count {
        let s = seed
            .wrapping_mul(977)
            .wrapping_add(i.wrapping_mul(53))
            .wrapping_add(frame.wrapping_mul(4093));
        let r = 0.7 + paper_noise01(s + 3) as f32 * 1.9;
        let px = paper_noise01(s + 1) as f32 * (w - r).max(0.0);
        let py = paper_noise01(s + 2) as f32 * (h - r).max(0.0);
        let col = if i % 2 == 0 {
            palette.grain_light
        } else {
            palette.grain_dark
        };
        if let Some(rect) = Rect::from_xywh(px, py, r, r) {
            let path = PathBuilder::from_rect(rect);
            let paint = solid_paint(col, 1.0);
            canvas.fill_path(&path, &paint);
        }
    }

    // Cotton fibers
    let stroke_base = Stroke {
        line_cap: LineCap::Round,
        line_join: LineJoin::Round,
        ..Stroke::default()
    };
    for i in 0..fiber_count {
        let s = seed
            .wrapping_mul(1543)
            .wrapping_add(i.wrapping_mul(89))
            .wrapping_add(frame.wrapping_mul(2053));
        let px = paper_noise01(s + 1) as f32 * w;
        let py = paper_noise01(s + 2) as f32 * h;
        let ang = paper_noise01(s + 3) as f32 * PI * 2.0;
        let len = 5.0 + paper_noise01(s + 4) as f32 * 14.0;
        let bend = jitter(s + 5, 4.0);
        let mut pb = PathBuilder::new();
        pb.move_to(px, py);
        pb.quad_to(
            px + ang.cos() * len * 0.5 - ang.sin() * bend,
            py + ang.sin() * len * 0.5 + ang.cos() * bend,
            px + ang.cos() * len,
            py + ang.sin() * len,
        );
        if let Some(path) = pb.finish() {
            let col = if i % 3 == 0 {
                palette.grain_light
            } else {
                palette.grain_dark
            };
            let paint = solid_paint(col, 1.0);
            let mut st = stroke_base.clone();
            st.width = 0.9 + paper_noise01(s + 6) as f32 * 0.8;
            canvas.stroke_path(&path, &paint, &st);
        }
    }
}

#[derive(Copy, Clone)]
struct LimbStyle {
    frame: i32,
    paper_color: Color,
    ink_color: Color,
    rim_width: f32,
    ink_width: f32,
    shadow_offset_x: f32,
    shadow_offset_y: f32,
    shadow_blur: f32,
    shadow_color: Color,
    edge_roughness: f32,
}

#[allow(clippy::too_many_arguments)]
fn draw_paper_limb_piece(
    canvas: &mut Canvas2D,
    xform: Transform,
    x0: f32,
    y0: f32,
    x1: f32,
    y1: f32,
    seed: i32,
    style: LimbStyle,
) {
    let dx = x1 - x0;
    let dy = y1 - y0;
    let len = dx.hypot(dy).max(1.0);
    let ux = dx / len;
    let uy = dy / len;
    let nx = -uy;
    let ny = ux;
    let half_w = style.rim_width;
    let pad = style.rim_width * 0.92;

    let pts = [
        (x0 - ux * pad + nx * half_w * 0.72, y0 - uy * pad + ny * half_w * 0.72),
        (x0 + nx * half_w, y0 + ny * half_w),
        (x1 + nx * half_w, y1 + ny * half_w),
        (x1 + ux * pad + nx * half_w * 0.72, y1 + uy * pad + ny * half_w * 0.72),
        (x1 + ux * pad - nx * half_w * 0.72, y1 + uy * pad - ny * half_w * 0.72),
        (x1 - nx * half_w, y1 - ny * half_w),
        (x0 - nx * half_w, y0 - ny * half_w),
        (x0 - ux * pad - nx * half_w * 0.72, y0 - uy * pad - ny * half_w * 0.72),
    ];

    if let Some(path) = trace_scissor_polygon(&pts, style.frame, seed, style.edge_roughness, 18.0, true) {
        draw_path_drop_shadow(
            canvas,
            &path,
            xform,
            style.shadow_offset_x,
            style.shadow_offset_y,
            style.shadow_blur,
            style.shadow_color,
        );
        let fill = solid_paint(style.paper_color, 1.0);
        canvas
            .pixmap_mut()
            .fill_path(&path, &fill, FillRule::Winding, xform, None);

        let edge_paint = solid_paint(Color::rgba(43, 26, 16, 0.14), 1.0);
        let edge_stroke = Stroke {
            width: 1.1,
            ..Stroke::default()
        };
        canvas
            .pixmap_mut()
            .stroke_path(&path, &edge_paint, &edge_stroke, xform, None);
    }

    // Inner hand-inked wobbly line
    let mx = (x0 + x1) * 0.5 + jitter(seed.wrapping_add(501).wrapping_add(style.frame.wrapping_mul(131)), 2.2);
    let my = (y0 + y1) * 0.5 + jitter(seed.wrapping_add(518).wrapping_add(style.frame.wrapping_mul(131)), 2.2);
    let mut pb = PathBuilder::new();
    pb.move_to(x0, y0);
    pb.quad_to(mx, my, x1, y1);
    if let Some(ink_path) = pb.finish() {
        let ink_paint = solid_paint(style.ink_color, 1.0);
        let ink_stroke = Stroke {
            width: style.ink_width,
            line_cap: LineCap::Round,
            line_join: LineJoin::Round,
            ..Stroke::default()
        };
        canvas
            .pixmap_mut()
            .stroke_path(&ink_path, &ink_paint, &ink_stroke, xform, None);
    }
}

fn fill_ellipse_xform(
    canvas: &mut Canvas2D,
    xform: Transform,
    cx: f32,
    cy: f32,
    rx: f32,
    ry: f32,
    color: Color,
) {
    if let Some(circle) = PathBuilder::from_circle(0.0, 0.0, 1.0) {
        let paint = solid_paint(color, 1.0);
        let xf = xform.pre_translate(cx, cy).pre_scale(rx, ry);
        canvas
            .pixmap_mut()
            .fill_path(&circle, &paint, FillRule::Winding, xf, None);
    }
}

fn stroke_ellipse_xform(
    canvas: &mut Canvas2D,
    xform: Transform,
    cx: f32,
    cy: f32,
    rx: f32,
    ry: f32,
    width: f32,
    color: Color,
) {
    if let Some(circle) = PathBuilder::from_circle(0.0, 0.0, 1.0) {
        let paint = solid_paint(color, 1.0);
        let stroke = Stroke {
            width: width / ((rx + ry) * 0.5).max(1e-3),
            line_cap: LineCap::Round,
            line_join: LineJoin::Round,
            ..Stroke::default()
        };
        let xf = xform.pre_translate(cx, cy).pre_scale(rx, ry);
        canvas
            .pixmap_mut()
            .stroke_path(&circle, &paint, &stroke, xf, None);
    }
}

fn stroke_arc_xform(
    canvas: &mut Canvas2D,
    xform: Transform,
    cx: f32,
    cy: f32,
    r: f32,
    a0: f32,
    a1: f32,
    width: f32,
    color: Color,
) {
    let steps = 16;
    let mut pb = PathBuilder::new();
    for i in 0..=steps {
        let a = lerp(a0 as f64, a1 as f64, i as f64 / steps as f64) as f32;
        let x = cx + a.cos() * r;
        let y = cy + a.sin() * r;
        if i == 0 {
            pb.move_to(x, y);
        } else {
            pb.line_to(x, y);
        }
    }
    if let Some(path) = pb.finish() {
        let paint = solid_paint(color, 1.0);
        let stroke = Stroke {
            width,
            line_cap: LineCap::Round,
            line_join: LineJoin::Round,
            ..Stroke::default()
        };
        canvas
            .pixmap_mut()
            .stroke_path(&path, &paint, &stroke, xform, None);
    }
}

fn stroke_polyline_xform(
    canvas: &mut Canvas2D,
    xform: Transform,
    pts: &[(f32, f32)],
    width: f32,
    color: Color,
) {
    if pts.len() < 2 {
        return;
    }
    let mut pb = PathBuilder::new();
    pb.move_to(pts[0].0, pts[0].1);
    for &(x, y) in &pts[1..] {
        pb.line_to(x, y);
    }
    if let Some(path) = pb.finish() {
        let paint = solid_paint(color, 1.0);
        let stroke = Stroke {
            width,
            line_cap: LineCap::Round,
            line_join: LineJoin::Round,
            ..Stroke::default()
        };
        canvas
            .pixmap_mut()
            .stroke_path(&path, &paint, &stroke, xform, None);
    }
}

// ============================================================================
// 1. PaperBackdrop
// ============================================================================

#[derive(Clone, Debug)]
struct PaperBackdropState {
    surface: PaperSurface,
    base_color: Option<Color>,
    boil_fps: f64,
    grain_density: f32,
    seed: i32,
    window_gobo: bool,
    gobo_color: Color,
    gobo_angle: f32,
}

struct PaperBackdropContent {
    state: Arc<RwLock<PaperBackdropState>>,
    gobo_intensity: Prop<f64>,
    gobo_offset: Prop<f64>,
}

impl NodeContent for PaperBackdropContent {
    fn kind_name(&self) -> &'static str {
        "paperBackdrop"
    }

    fn extra_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![
            Arc::new(self.gobo_intensity.clone()),
            Arc::new(self.gobo_offset.clone()),
        ]
    }

    fn dirty_hash(&self, node: &Node3D, t: f64, _use_live: bool) -> Option<u64> {
        let st = self.state.read();
        let f = boil_frame(t, st.boil_fps);
        let qt = posterize_time(t, st.boil_fps);
        let w = node.width.at(t).round() as i32;
        let h = node.height.at(t).round() as i32;
        let gi = (self.gobo_intensity.at(qt) * 100.0).round() as i32;
        let go = (self.gobo_offset.at(qt) * 2.0).round() as i32;
        let sig = format!(
            "pbg:{w}x{h}:{:?}:{:?}:{f}:{gi}:{go}:{}",
            st.surface, st.base_color, st.seed
        );
        Some(fnv1a64(sig.as_bytes()))
    }

    fn render_surface(&self, _node: &Node3D, canvas: &mut Canvas2D, t: f64, _use_live: bool) {
        let st = self.state.read().clone();
        let palette = st.surface.palette();
        let f = boil_frame(t, st.boil_fps);
        let qt = posterize_time(t, st.boil_fps);
        let w = canvas.width();
        let h = canvas.height();

        canvas.fill_rect(0.0, 0.0, w, h, st.base_color.unwrap_or(palette.base));
        draw_paper_fibers(canvas, w, h, &palette, f, st.seed, st.grain_density);

        // 2x2 angled sunlight window gobo blurred smoothly onto the paper backdrop
        let gi = self.gobo_intensity.at(qt).clamp(0.0, 1.0) as f32;
        if st.window_gobo && gi > 0.005 {
            let go = self.gobo_offset.at(qt) as f32;
            let blur_scale = 0.25_f32;
            let pw = (w * blur_scale).round().max(1.0) as usize;
            let ph = (h * blur_scale).round().max(1.0) as usize;
            if let Some(mut gobo_pm) = Pixmap::new(pw as u32, ph as u32) {
                let xf = Transform::from_scale(blur_scale, blur_scale)
                    .pre_translate(w * 0.5 + go, h * 0.44)
                    .pre_rotate(st.gobo_angle);
                let pane_w = w * 0.34;
                let pane_h = h * 0.24;
                let gap = 38.0;
                let mut white = Paint::default();
                white.set_color_rgba8(255, 255, 255, 255);
                white.anti_alias = true;
                for row in 0..2 {
                    for col in 0..2 {
                        let px = (col - 1) as f32 * (pane_w + gap) + gap * 0.5;
                        let py = (row - 1) as f32 * (pane_h + gap) + gap * 0.5;
                        if let Some(r) = Rect::from_xywh(px, py, pane_w, pane_h) {
                            gobo_pm.fill_rect(r, &white, xf, None);
                        }
                    }
                }
                let mut alpha_buf: Vec<u8> = gobo_pm.data().chunks_exact(4).map(|p| p[3]).collect();
                blur_alpha_in_place(&mut alpha_buf, pw, ph, 18.0 * 0.5 * blur_scale);
                let gc = st.gobo_color;
                let gr = (gc.r.clamp(0.0, 1.0) * 255.0).round() as u32;
                let gg = (gc.g.clamp(0.0, 1.0) * 255.0).round() as u32;
                let gb = (gc.b.clamp(0.0, 1.0) * 255.0).round() as u32;
                let ga = (gc.a * gi).clamp(0.0, 1.0);
                for (px, &ma) in gobo_pm.data_mut().chunks_exact_mut(4).zip(alpha_buf.iter()) {
                    let a = (ma as f32 * ga).round().clamp(0.0, 255.0) as u32;
                    px[0] = ((gr * a + 127) / 255) as u8;
                    px[1] = ((gg * a + 127) / 255) as u8;
                    px[2] = ((gb * a + 127) / 255) as u8;
                    px[3] = a as u8;
                }
                canvas.draw_pixmap(&gobo_pm, 0.0, 0.0, w, h, 1.0);
            }
        }

        // Radial vignette
        let inner_r = w.min(h) * 0.24;
        let outer_r = w.max(h) * 0.72;
        let inner_stop = (inner_r / outer_r).clamp(0.0, 0.99);
        canvas.fill_radial_gradient_ellipse(
            w * 0.5,
            h * 0.48,
            outer_r,
            outer_r,
            &[
                (0.0, Color::TRANSPARENT),
                (inner_stop, Color::TRANSPARENT),
                (1.0, palette.vignette),
            ],
        );
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// Full-bleed stop-motion tactile paper/chalkboard backdrop boiling at `8 fps`.
#[derive(Clone)]
pub struct PaperBackdrop {
    node: Node3D,
    state: Arc<RwLock<PaperBackdropState>>,
    pub gobo_intensity: Prop<f64>,
    pub gobo_offset: Prop<f64>,
}

impl Deref for PaperBackdrop {
    type Target = Node3D;

    #[inline]
    fn deref(&self) -> &Self::Target {
        &self.node
    }
}

impl IntoNode for PaperBackdrop {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node
    }
}

impl IntoNode for &PaperBackdrop {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node.clone()
    }
}

impl Default for PaperBackdrop {
    fn default() -> Self {
        Self::new(PaperSurface::Chalkboard)
    }
}

impl PaperBackdrop {
    pub fn new(surface: PaperSurface) -> Self {
        let state = Arc::new(RwLock::new(PaperBackdropState {
            surface,
            base_color: None,
            boil_fps: 8.0,
            grain_density: 1.0,
            seed: 11,
            window_gobo: true,
            gobo_color: Color::rgba(255, 242, 208, 1.0),
            gobo_angle: -24.0,
        }));
        let gobo_intensity = Prop::new(0.18_f64);
        let gobo_offset = Prop::new(0.0_f64);
        let node = Node3D::new(PaperBackdropContent {
            state: Arc::clone(&state),
            gobo_intensity: gobo_intensity.clone(),
            gobo_offset: gobo_offset.clone(),
        })
        .size(1440.0, 2400.0)
        .pos(0.0, 0.0, -220.0)
        .cast_shadow(false)
        .dpr(1.0);
        Self {
            node,
            state,
            gobo_intensity,
            gobo_offset,
        }
    }

    pub fn base_color(self, color: impl Into<Color>) -> Self {
        self.state.write().base_color = Some(color.into());
        self
    }

    pub fn boil_fps(self, fps: f64) -> Self {
        self.state.write().boil_fps = fps;
        self
    }

    pub fn grain_density(self, density: f32) -> Self {
        self.state.write().grain_density = density;
        self
    }

    pub fn seed(self, seed: i32) -> Self {
        self.state.write().seed = seed;
        self
    }

    pub fn window_gobo(self, enabled: bool) -> Self {
        self.state.write().window_gobo = enabled;
        self
    }

    pub fn gobo_color(self, color: impl Into<Color>) -> Self {
        self.state.write().gobo_color = color.into();
        self
    }

    pub fn gobo_angle(self, deg: f32) -> Self {
        self.state.write().gobo_angle = deg;
        self
    }

    pub fn initial_gobo_intensity(self, v: f64) -> Self {
        self.gobo_intensity.set_initial(v);
        self
    }

    pub fn initial_gobo_offset(self, v: f64) -> Self {
        self.gobo_offset.set_initial(v);
        self
    }

    // --- Fluent Node3D forwarding builders ---

    pub fn id(self, id: impl Into<String>) -> Self {
        Self {
            node: self.node.id(id),
            state: self.state,
            gobo_intensity: self.gobo_intensity,
            gobo_offset: self.gobo_offset,
        }
    }

    pub fn pos(self, x: f64, y: f64, z: f64) -> Self {
        Self {
            node: self.node.pos(x, y, z),
            state: self.state,
            gobo_intensity: self.gobo_intensity,
            gobo_offset: self.gobo_offset,
        }
    }

    pub fn rot(self, rx: f64, ry: f64, rz: f64) -> Self {
        Self {
            node: self.node.rot(rx, ry, rz),
            state: self.state,
            gobo_intensity: self.gobo_intensity,
            gobo_offset: self.gobo_offset,
        }
    }

    pub fn size(self, width: f64, height: f64) -> Self {
        Self {
            node: self.node.size(width, height),
            state: self.state,
            gobo_intensity: self.gobo_intensity,
            gobo_offset: self.gobo_offset,
        }
    }

    pub fn hidden(self) -> Self {
        Self {
            node: self.node.hidden(),
            state: self.state,
            gobo_intensity: self.gobo_intensity,
            gobo_offset: self.gobo_offset,
        }
    }

    pub fn opacity(self, opacity: f64) -> Self {
        Self {
            node: self.node.opacity(opacity),
            state: self.state,
            gobo_intensity: self.gobo_intensity,
            gobo_offset: self.gobo_offset,
        }
    }

    pub fn emissive(self, emissive: f64) -> Self {
        Self {
            node: self.node.emissive(emissive),
            state: self.state,
            gobo_intensity: self.gobo_intensity,
            gobo_offset: self.gobo_offset,
        }
    }

    pub fn bloom_boost(self, boost: f64) -> Self {
        Self {
            node: self.node.bloom_boost(boost),
            state: self.state,
            gobo_intensity: self.gobo_intensity,
            gobo_offset: self.gobo_offset,
        }
    }

    pub fn render_order(self, order: i32) -> Self {
        Self {
            node: self.node.render_order(order),
            state: self.state,
            gobo_intensity: self.gobo_intensity,
            gobo_offset: self.gobo_offset,
        }
    }

    pub fn oled(self, intensity: f32, pitch: f32) -> Self {
        Self {
            node: self.node.oled(intensity, pitch),
            state: self.state,
            gobo_intensity: self.gobo_intensity,
            gobo_offset: self.gobo_offset,
        }
    }

    pub fn cast_shadow(self, cast: bool) -> Self {
        Self {
            node: self.node.cast_shadow(cast),
            state: self.state,
            gobo_intensity: self.gobo_intensity,
            gobo_offset: self.gobo_offset,
        }
    }

    pub fn dpr(self, dpr: f32) -> Self {
        Self {
            node: self.node.dpr(dpr),
            state: self.state,
            gobo_intensity: self.gobo_intensity,
            gobo_offset: self.gobo_offset,
        }
    }

    pub fn stylize(self, stylize: bool) -> Self {
        Self {
            node: self.node.stylize(stylize),
            state: self.state,
            gobo_intensity: self.gobo_intensity,
            gobo_offset: self.gobo_offset,
        }
    }

    pub fn glass(self, opts: GlassOptions) -> Self {
        Self {
            node: self.node.glass(opts),
            state: self.state,
            gobo_intensity: self.gobo_intensity,
            gobo_offset: self.gobo_offset,
        }
    }
}

// ============================================================================
// 2. PaperStickman (6-piece articulated stop-motion cutout puppet)
// ============================================================================

#[derive(Clone, Debug)]
struct PaperStickmanState {
    stop_motion_fps: f64,
    paper_color: Color,
    ink_color: Color,
    blush: bool,
    blush_color: Color,
    seed: i32,
}

#[derive(Clone)]
struct StickmanProps {
    head_tilt: Prop<f64>,
    torso_lean: Prop<f64>,
    left_arm: Prop<f64>,
    left_forearm: Prop<f64>,
    right_arm: Prop<f64>,
    right_forearm: Prop<f64>,
    left_leg: Prop<f64>,
    left_knee: Prop<f64>,
    right_leg: Prop<f64>,
    right_knee: Prop<f64>,
    bob_y: Prop<f64>,
    facing: Prop<f64>,
    shiver_amount: Prop<f64>,
    expression: Prop<PaperExpression>,
}

struct PaperStickmanContent {
    state: Arc<RwLock<PaperStickmanState>>,
    props: StickmanProps,
}

impl PaperStickmanContent {
    fn draw_face_expression(
        &self,
        canvas: &mut Canvas2D,
        head_xf: Transform,
        expr: PaperExpression,
        frame: i32,
        seed: i32,
        ink: Color,
    ) {
        let jx = jitter(seed.wrapping_add(frame.wrapping_mul(73)), 1.1);
        let jy = jitter(seed.wrapping_add(frame.wrapping_mul(73)).wrapping_add(9), 1.1);
        let xf = head_xf.pre_translate(jx, jy);

        match expr {
            PaperExpression::Wince | PaperExpression::Shiver => {
                stroke_polyline_xform(canvas, xf, &[(-25.0, -14.0), (-10.0, -5.0), (-25.0, 4.0)], 5.5, ink);
                stroke_polyline_xform(canvas, xf, &[(25.0, -14.0), (10.0, -5.0), (25.0, 4.0)], 5.5, ink);
                stroke_polyline_xform(
                    canvas,
                    xf,
                    &[(-18.0, 22.0), (-9.0, 17.0), (0.0, 23.0), (9.0, 17.0), (18.0, 22.0)],
                    5.5,
                    ink,
                );
                if expr == PaperExpression::Shiver {
                    let phase = if frame % 2 == 0 { 0.0 } else { 4.0 };
                    let blue = Color::from_hex("#60A5FA");
                    stroke_polyline_xform(
                        canvas,
                        xf,
                        &[(-78.0, -24.0 + phase), (-84.0, -8.0 + phase), (-78.0, 8.0 + phase)],
                        4.0,
                        blue,
                    );
                    stroke_polyline_xform(
                        canvas,
                        xf,
                        &[(78.0, -24.0 - phase), (84.0, -8.0 - phase), (78.0, 8.0 - phase)],
                        4.0,
                        blue,
                    );
                }
            }
            PaperExpression::Relieved => {
                stroke_arc_xform(canvas, xf, -18.0, -8.0, 9.0, 0.15 * PI, 0.85 * PI, 5.5, ink);
                stroke_arc_xform(canvas, xf, 18.0, -8.0, 9.0, 0.15 * PI, 0.85 * PI, 5.5, ink);
                stroke_arc_xform(canvas, xf, 0.0, 12.0, 16.0, 0.15 * PI, 0.85 * PI, 5.5, ink);
            }
            PaperExpression::Happy => {
                stroke_arc_xform(canvas, xf, -18.0, -2.0, 9.0, 1.15 * PI, 1.85 * PI, 5.5, ink);
                stroke_arc_xform(canvas, xf, 18.0, -2.0, 9.0, 1.15 * PI, 1.85 * PI, 5.5, ink);
                stroke_arc_xform(canvas, xf, 0.0, 12.0, 16.0, 0.15 * PI, 0.85 * PI, 5.5, ink);
            }
            PaperExpression::Shock => {
                fill_ellipse_xform(canvas, xf, -18.0, -8.0, 8.0, 8.0, ink);
                fill_ellipse_xform(canvas, xf, 18.0, -8.0, 8.0, 8.0, ink);
                fill_ellipse_xform(canvas, xf, -20.0, -11.0, 2.8, 2.8, Color::WHITE);
                fill_ellipse_xform(canvas, xf, 16.0, -11.0, 2.8, 2.8, Color::WHITE);
                stroke_ellipse_xform(canvas, xf, 0.0, 21.0, 9.0, 12.0, 5.5, ink);
            }
            PaperExpression::Sweat => {
                fill_ellipse_xform(canvas, xf, -17.0, -6.0, 5.5, 5.5, ink);
                fill_ellipse_xform(canvas, xf, 17.0, -6.0, 5.5, 5.5, ink);
                stroke_polyline_xform(canvas, xf, &[(-26.0, -22.0), (-10.0, -17.0)], 5.5, ink);
                stroke_polyline_xform(canvas, xf, &[(26.0, -22.0), (10.0, -17.0)], 5.5, ink);
                let mut mouth = PathBuilder::new();
                mouth.move_to(-12.0, 20.0);
                mouth.quad_to(0.0, 16.0, 12.0, 21.0);
                if let Some(p) = mouth.finish() {
                    let paint = solid_paint(ink, 1.0);
                    let stroke = Stroke {
                        width: 5.5,
                        line_cap: LineCap::Round,
                        line_join: LineJoin::Round,
                        ..Stroke::default()
                    };
                    canvas.pixmap_mut().stroke_path(&p, &paint, &stroke, xf, None);
                }
                let drop_y = -28.0 + (frame.rem_euclid(3)) as f32 * 4.0;
                let mut drop = PathBuilder::new();
                drop.move_to(38.0, drop_y - 12.0);
                drop.quad_to(47.0, drop_y + 2.0, 38.0, drop_y + 7.0);
                drop.quad_to(29.0, drop_y + 2.0, 38.0, drop_y - 12.0);
                drop.close();
                if let Some(dp) = drop.finish() {
                    let paint = solid_paint(Color::from_hex("#38BDF8"), 1.0);
                    canvas.pixmap_mut().fill_path(&dp, &paint, FillRule::Winding, xf, None);
                }
            }
            PaperExpression::Idea => {
                fill_ellipse_xform(canvas, xf, -17.0, -7.0, 6.5, 6.5, ink);
                fill_ellipse_xform(canvas, xf, 17.0, -7.0, 6.5, 6.5, ink);
                fill_ellipse_xform(canvas, xf, -19.0, -9.5, 2.4, 2.4, Color::WHITE);
                fill_ellipse_xform(canvas, xf, 15.0, -9.5, 2.4, 2.4, Color::WHITE);
                stroke_arc_xform(canvas, xf, 0.0, 11.0, 14.0, 0.1 * PI, 0.9 * PI, 5.5, ink);

                let pulse = if frame % 2 == 0 { 1.0 } else { 0.85 };
                let yellow = Color::from_hex("#FFD23F");
                for (x0, y0, x1, y1) in [
                    (0.0, -76.0, 0.0, -96.0 * pulse),
                    (-26.0, -70.0, -38.0 * pulse, -86.0 * pulse),
                    (26.0, -70.0, 38.0 * pulse, -86.0 * pulse),
                ] {
                    stroke_polyline_xform(canvas, xf, &[(x0, y0), (x1, y1)], 5.0, yellow);
                }
            }
            PaperExpression::Neutral => {
                fill_ellipse_xform(canvas, xf, -17.0, -6.0, 6.0, 6.0, ink);
                fill_ellipse_xform(canvas, xf, 17.0, -6.0, 6.0, 6.0, ink);
                fill_ellipse_xform(canvas, xf, -19.0, -8.5, 2.2, 2.2, Color::WHITE);
                fill_ellipse_xform(canvas, xf, 15.0, -8.5, 2.2, 2.2, Color::WHITE);
                stroke_arc_xform(canvas, xf, 0.0, 12.0, 11.0, 0.18 * PI, 0.82 * PI, 5.5, ink);
            }
        }
    }
}

impl NodeContent for PaperStickmanContent {
    fn kind_name(&self) -> &'static str {
        "paperStickman"
    }

    fn extra_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![
            Arc::new(self.props.head_tilt.clone()),
            Arc::new(self.props.torso_lean.clone()),
            Arc::new(self.props.left_arm.clone()),
            Arc::new(self.props.left_forearm.clone()),
            Arc::new(self.props.right_arm.clone()),
            Arc::new(self.props.right_forearm.clone()),
            Arc::new(self.props.left_leg.clone()),
            Arc::new(self.props.left_knee.clone()),
            Arc::new(self.props.right_leg.clone()),
            Arc::new(self.props.right_knee.clone()),
            Arc::new(self.props.bob_y.clone()),
            Arc::new(self.props.facing.clone()),
            Arc::new(self.props.shiver_amount.clone()),
            Arc::new(self.props.expression.clone()),
        ]
    }

    fn dirty_hash(&self, _node: &Node3D, t: f64, _use_live: bool) -> Option<u64> {
        let st = self.state.read();
        let f = boil_frame(t, st.stop_motion_fps);
        let qt = posterize_time(t, st.stop_motion_fps);
        let p = &self.props;
        let facing_sign = if p.facing.at(qt) < 0.0 { -1 } else { 1 };
        let sig = format!(
            "pstick:{f}:{}:{}:{}:{}:{}:{}:{}:{}:{}:{}:{}:{facing_sign}:{}:{:?}:{:?}:{:?}",
            p.head_tilt.at(qt).round() as i32,
            p.torso_lean.at(qt).round() as i32,
            p.left_arm.at(qt).round() as i32,
            p.left_forearm.at(qt).round() as i32,
            p.right_arm.at(qt).round() as i32,
            p.right_forearm.at(qt).round() as i32,
            p.left_leg.at(qt).round() as i32,
            p.left_knee.at(qt).round() as i32,
            p.right_leg.at(qt).round() as i32,
            p.right_knee.at(qt).round() as i32,
            p.bob_y.at(qt).round() as i32,
            (p.shiver_amount.at(qt) * 10.0).round() as i32,
            p.expression.at(qt),
            st.paper_color,
            st.ink_color,
        );
        Some(fnv1a64(sig.as_bytes()))
    }

    fn render_surface(&self, _node: &Node3D, canvas: &mut Canvas2D, t: f64, _use_live: bool) {
        let st = self.state.read().clone();
        let f = boil_frame(t, st.stop_motion_fps);
        let qt = posterize_time(t, st.stop_motion_fps);
        let w = canvas.width();
        let h = canvas.height();
        let dpr = canvas.dpr().max(0.25);
        let scale = (w / 480.0).min(h / 620.0);

        let p = &self.props;
        let head_tilt = (p.head_tilt.at(qt) * std::f64::consts::PI / 180.0) as f32;
        let torso_lean = (p.torso_lean.at(qt) * std::f64::consts::PI / 180.0) as f32;
        let left_arm = (p.left_arm.at(qt) * std::f64::consts::PI / 180.0) as f32;
        let left_forearm = (p.left_forearm.at(qt) * std::f64::consts::PI / 180.0) as f32;
        let right_arm = (p.right_arm.at(qt) * std::f64::consts::PI / 180.0) as f32;
        let right_forearm = (p.right_forearm.at(qt) * std::f64::consts::PI / 180.0) as f32;
        let left_leg = (p.left_leg.at(qt) * std::f64::consts::PI / 180.0) as f32;
        let left_knee = (p.left_knee.at(qt) * std::f64::consts::PI / 180.0) as f32;
        let right_leg = (p.right_leg.at(qt) * std::f64::consts::PI / 180.0) as f32;
        let right_knee = (p.right_knee.at(qt) * std::f64::consts::PI / 180.0) as f32;
        let bob_y = p.bob_y.at(qt) as f32;
        let facing: f32 = if p.facing.at(qt) < 0.0 { -1.0 } else { 1.0 };
        let shiver = p.shiver_amount.at(qt).clamp(0.0, 12.0) as f32;
        let expr = p.expression.at(qt);

        let shiver_x = if shiver > 0.0 {
            if f % 2 == 0 { shiver } else { -shiver }
        } else {
            0.0
        };
        let shiver_y = if shiver > 0.0 {
            jitter(st.seed.wrapping_add(f.wrapping_mul(31)), shiver * 0.45)
        } else {
            0.0
        };

        let xf = Transform::from_scale(dpr, dpr)
            .pre_translate(w * 0.5 + shiver_x * scale, h * 0.59 + (bob_y + shiver_y) * scale)
            .pre_scale(scale * facing, scale);

        let pelvis_x = 0.0_f32;
        let pelvis_y = 26.0_f32;
        let torso_len = 114.0_f32;
        let shoulder_x = pelvis_x + torso_lean.sin() * torso_len;
        let shoulder_y = pelvis_y - torso_lean.cos() * torso_len;
        let head_radius = 56.0_f32;
        let head_cx = shoulder_x + (torso_lean + head_tilt * 0.5).sin() * (head_radius + 16.0);
        let head_cy = shoulder_y - (torso_lean + head_tilt * 0.5).cos() * (head_radius + 16.0);

        let base_limb = LimbStyle {
            frame: f,
            paper_color: st.paper_color,
            ink_color: st.ink_color,
            rim_width: 16.0,
            ink_width: 9.5,
            shadow_offset_x: 5.0 * facing,
            shadow_offset_y: 8.0,
            shadow_blur: 11.0,
            shadow_color: Color::rgba(10, 8, 6, 0.36),
            edge_roughness: 1.7,
        };

        let solve_chain = |ox: f32, oy: f32, a1: f32, l1: f32, a2: f32, l2: f32| {
            let mx = ox + a1.sin() * l1;
            let my = oy + a1.cos() * l1;
            let ex = mx + (a1 + a2).sin() * l2;
            let ey = my + (a1 + a2).cos() * l2;
            (mx, my, ex, ey)
        };

        // 1. Back leg (left leg)
        let (lkx, lky, lfx, lfy) = solve_chain(pelvis_x - 10.0, pelvis_y, left_leg, 74.0, left_knee, 72.0);
        draw_paper_limb_piece(canvas, xf, pelvis_x - 10.0, pelvis_y, lkx, lky, st.seed + 1, base_limb);
        draw_paper_limb_piece(canvas, xf, lkx, lky, lfx, lfy, st.seed + 2, base_limb);

        // 2. Back arm (left arm)
        let (lex, ley, lhx, lhy) = solve_chain(shoulder_x - 8.0, shoulder_y + 14.0, left_arm, 62.0, left_forearm, 58.0);
        draw_paper_limb_piece(canvas, xf, shoulder_x - 8.0, shoulder_y + 14.0, lex, ley, st.seed + 3, base_limb);
        draw_paper_limb_piece(canvas, xf, lex, ley, lhx, lhy, st.seed + 4, base_limb);

        // 3. Front leg (right leg)
        let (rkx, rky, rfx, rfy) = solve_chain(pelvis_x + 10.0, pelvis_y, right_leg, 74.0, right_knee, 72.0);
        draw_paper_limb_piece(canvas, xf, pelvis_x + 10.0, pelvis_y, rkx, rky, st.seed + 5, base_limb);
        draw_paper_limb_piece(canvas, xf, rkx, rky, rfx, rfy, st.seed + 6, base_limb);

        // 4. Torso cutout piece
        let torso_style = LimbStyle {
            rim_width: 22.0,
            ink_width: 11.0,
            shadow_offset_x: 6.0 * facing,
            shadow_offset_y: 9.0,
            ..base_limb
        };
        draw_paper_limb_piece(canvas, xf, pelvis_x, pelvis_y + 4.0, shoulder_x, shoulder_y - 4.0, st.seed + 7, torso_style);

        // 5. Front arm (right arm)
        let front_arm_style = LimbStyle {
            shadow_blur: 9.0,
            shadow_color: Color::rgba(10, 8, 6, 0.30),
            ..base_limb
        };
        let (rex, rey, rhx, rhy) = solve_chain(shoulder_x + 8.0, shoulder_y + 14.0, right_arm, 62.0, right_forearm, 58.0);
        draw_paper_limb_piece(canvas, xf, shoulder_x + 8.0, shoulder_y + 14.0, rex, rey, st.seed + 8, front_arm_style);
        draw_paper_limb_piece(canvas, xf, rex, rey, rhx, rhy, st.seed + 9, front_arm_style);

        // 6. Head paper cutout piece
        let head_xf = xf
            .pre_translate(head_cx, head_cy)
            .pre_rotate(head_tilt * 180.0 / PI);
        let outer_r = head_radius + 15.0;
        let head_pts: Vec<(f32, f32)> = (0..18)
            .map(|i| {
                let a = (i as f32 / 18.0) * PI * 2.0;
                (a.cos() * outer_r, a.sin() * outer_r)
            })
            .collect();
        if let Some(head_path) = trace_scissor_polygon(&head_pts, f, st.seed + 11, 2.3, 20.0, true) {
            draw_path_drop_shadow(
                canvas,
                &head_path,
                head_xf,
                6.0 * facing,
                9.0,
                13.0,
                Color::rgba(10, 8, 6, 0.40),
            );
            let fill = solid_paint(st.paper_color, 1.0);
            canvas
                .pixmap_mut()
                .fill_path(&head_path, &fill, FillRule::Winding, head_xf, None);
        }

        let ink_pts: Vec<(f32, f32)> = (0..16)
            .map(|i| {
                let a = (i as f32 / 16.0) * PI * 2.0;
                (a.cos() * head_radius, a.sin() * head_radius)
            })
            .collect();
        if let Some(ink_path) = trace_scissor_polygon(&ink_pts, f, st.seed + 13, 1.5, 18.0, false) {
            let fill = solid_paint(Color::from_hex("#FDFBF7"), 1.0);
            canvas
                .pixmap_mut()
                .fill_path(&ink_path, &fill, FillRule::Winding, head_xf, None);
            let stroke_paint = solid_paint(st.ink_color, 1.0);
            let stroke = Stroke {
                width: 7.5,
                line_cap: LineCap::Round,
                line_join: LineJoin::Round,
                ..Stroke::default()
            };
            canvas
                .pixmap_mut()
                .stroke_path(&ink_path, &stroke_paint, &stroke, head_xf, None);
        }

        if st.blush {
            let mut blush_col = st.blush_color;
            blush_col.a *= 0.55;
            fill_ellipse_xform(canvas, head_xf, -26.0, 12.0, 9.5, 5.5, blush_col);
            fill_ellipse_xform(canvas, head_xf, 26.0, 12.0, 9.5, 5.5, blush_col);
        }

        self.draw_face_expression(canvas, head_xf, expr, f, st.seed, st.ink_color);
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// 6-piece articulated stop-motion paper cutout puppet.
#[derive(Clone)]
pub struct PaperStickman {
    node: Node3D,
    state: Arc<RwLock<PaperStickmanState>>,
    pub head_tilt: Prop<f64>,
    pub torso_lean: Prop<f64>,
    pub left_arm: Prop<f64>,
    pub left_forearm: Prop<f64>,
    pub right_arm: Prop<f64>,
    pub right_forearm: Prop<f64>,
    pub left_leg: Prop<f64>,
    pub left_knee: Prop<f64>,
    pub right_leg: Prop<f64>,
    pub right_knee: Prop<f64>,
    pub bob_y: Prop<f64>,
    pub facing: Prop<f64>,
    pub shiver_amount: Prop<f64>,
    pub expression: Prop<PaperExpression>,
}

impl Deref for PaperStickman {
    type Target = Node3D;

    #[inline]
    fn deref(&self) -> &Self::Target {
        &self.node
    }
}

impl IntoNode for PaperStickman {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node
    }
}

impl IntoNode for &PaperStickman {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node.clone()
    }
}

impl Default for PaperStickman {
    fn default() -> Self {
        Self::new(PaperPose::Idle)
    }
}

impl PaperStickman {
    pub fn new(initial_pose: PaperPose) -> Self {
        let base = initial_pose.values();
        let state = Arc::new(RwLock::new(PaperStickmanState {
            stop_motion_fps: 10.0,
            paper_color: Color::from_hex("#F5F0E4"),
            ink_color: Color::from_hex("#231F20"),
            blush: true,
            blush_color: Color::from_hex("#F28AA8"),
            seed: 29,
        }));
        let props = StickmanProps {
            head_tilt: Prop::new(base.head_tilt),
            torso_lean: Prop::new(base.torso_lean),
            left_arm: Prop::new(base.left_arm),
            left_forearm: Prop::new(base.left_forearm),
            right_arm: Prop::new(base.right_arm),
            right_forearm: Prop::new(base.right_forearm),
            left_leg: Prop::new(base.left_leg),
            left_knee: Prop::new(base.left_knee),
            right_leg: Prop::new(base.right_leg),
            right_knee: Prop::new(base.right_knee),
            bob_y: Prop::new(base.bob_y),
            facing: Prop::new(1.0),
            shiver_amount: Prop::new(0.0),
            expression: Prop::new(base.expression),
        };
        let node = Node3D::new(PaperStickmanContent {
            state: Arc::clone(&state),
            props: props.clone(),
        })
        .size(480.0, 620.0)
        .cast_shadow(false)
        .dpr(2.0);
        Self {
            node,
            state,
            head_tilt: props.head_tilt,
            torso_lean: props.torso_lean,
            left_arm: props.left_arm,
            left_forearm: props.left_forearm,
            right_arm: props.right_arm,
            right_forearm: props.right_forearm,
            left_leg: props.left_leg,
            left_knee: props.left_knee,
            right_leg: props.right_leg,
            right_knee: props.right_knee,
            bob_y: props.bob_y,
            facing: props.facing,
            shiver_amount: props.shiver_amount,
            expression: props.expression,
        }
    }

    pub fn stop_motion_fps(self, fps: f64) -> Self {
        self.state.write().stop_motion_fps = fps;
        self
    }

    pub fn paper_color(self, color: impl Into<Color>) -> Self {
        self.state.write().paper_color = color.into();
        self
    }

    pub fn ink_color(self, color: impl Into<Color>) -> Self {
        self.state.write().ink_color = color.into();
        self
    }

    pub fn blush(self, enabled: bool) -> Self {
        self.state.write().blush = enabled;
        self
    }

    pub fn blush_color(self, color: impl Into<Color>) -> Self {
        self.state.write().blush_color = color.into();
        self
    }

    pub fn seed(self, seed: i32) -> Self {
        self.state.write().seed = seed;
        self
    }

    pub fn initial_facing(self, facing: f64) -> Self {
        self.facing.set_initial(facing);
        self
    }

    pub fn initial_shiver(self, amount: f64) -> Self {
        self.shiver_amount.set_initial(amount);
        self
    }

    pub fn initial_expression(self, expr: PaperExpression) -> Self {
        self.expression.set_initial(expr);
        self
    }

    /// Transitions the articulated rig into a named [`PaperPose`] preset.
    pub fn pose(&self, target: PaperPose, tween: impl Into<Tween>) -> Action {
        self.pose_values(target.values(), tween)
    }

    /// Transitions the articulated rig into custom joint values.
    pub fn pose_values(&self, spec: PaperStickmanPoseValues, tween: impl Into<Tween>) -> Action {
        let mut tw = tween.into();
        if tw.duration.is_none() {
            tw.duration = Some(0.24);
        }
        action_all(vec![
            self.head_tilt.to(spec.head_tilt, tw),
            self.torso_lean.to(spec.torso_lean, tw),
            self.left_arm.to(spec.left_arm, tw),
            self.left_forearm.to(spec.left_forearm, tw),
            self.right_arm.to(spec.right_arm, tw),
            self.right_forearm.to(spec.right_forearm, tw),
            self.left_leg.to(spec.left_leg, tw),
            self.left_knee.to(spec.left_knee, tw),
            self.right_leg.to(spec.right_leg, tw),
            self.right_knee.to(spec.right_knee, tw),
            self.bob_y.to(spec.bob_y, tw),
            self.expression.snap(spec.expression),
        ])
    }

    // --- Fluent Node3D forwarding builders ---

    pub fn id(self, id: impl Into<String>) -> Self {
        let mut this = self;
        this.node = this.node.id(id);
        this
    }

    pub fn pos(self, x: f64, y: f64, z: f64) -> Self {
        let mut this = self;
        this.node = this.node.pos(x, y, z);
        this
    }

    pub fn rot(self, rx: f64, ry: f64, rz: f64) -> Self {
        let mut this = self;
        this.node = this.node.rot(rx, ry, rz);
        this
    }

    pub fn size(self, width: f64, height: f64) -> Self {
        let mut this = self;
        this.node = this.node.size(width, height);
        this
    }

    pub fn hidden(self) -> Self {
        let mut this = self;
        this.node = this.node.hidden();
        this
    }

    pub fn opacity(self, opacity: f64) -> Self {
        let mut this = self;
        this.node = this.node.opacity(opacity);
        this
    }

    pub fn emissive(self, emissive: f64) -> Self {
        let mut this = self;
        this.node = this.node.emissive(emissive);
        this
    }

    pub fn bloom_boost(self, boost: f64) -> Self {
        let mut this = self;
        this.node = this.node.bloom_boost(boost);
        this
    }

    pub fn render_order(self, order: i32) -> Self {
        let mut this = self;
        this.node = this.node.render_order(order);
        this
    }

    pub fn oled(self, intensity: f32, pitch: f32) -> Self {
        let mut this = self;
        this.node = this.node.oled(intensity, pitch);
        this
    }

    pub fn cast_shadow(self, cast: bool) -> Self {
        let mut this = self;
        this.node = this.node.cast_shadow(cast);
        this
    }

    pub fn dpr(self, dpr: f32) -> Self {
        let mut this = self;
        this.node = this.node.dpr(dpr);
        this
    }

    pub fn stylize(self, stylize: bool) -> Self {
        let mut this = self;
        this.node = this.node.stylize(stylize);
        this
    }

    pub fn glass(self, opts: GlassOptions) -> Self {
        let mut this = self;
        this.node = this.node.glass(opts);
        this
    }
}

// ============================================================================
// 3. PaperCard (Polaroid / Archival Cutout Card with 3-Pass Stacking Shadows)
// ============================================================================

/// Optional parameters for [`PaperCard::slap_in`].
#[derive(Clone, Debug)]
pub struct PaperSlapInOptions {
    pub duration: f64,
    pub from_y: f64,
    pub from_rot_z: Option<f64>,
    pub to_rot_z: Option<f64>,
    pub from_scale: f64,
    pub from_elevation: Option<f64>,
}

impl Default for PaperSlapInOptions {
    fn default() -> Self {
        Self {
            duration: 0.34,
            from_y: -140.0,
            from_rot_z: None,
            to_rot_z: None,
            from_scale: 1.14,
            from_elevation: None,
        }
    }
}

struct PaperCardState {
    paper_color: Color,
    inner_bg: Color,
    ink_color: Color,
    title: Option<String>,
    subtitle: Option<String>,
    badge: Option<String>,
    badge_color: Color,
    tape_color: Option<Color>,
    boil_fps: f64,
    highlight_color: Color,
    light_offset_x: f32,
    light_offset_y: f32,
    shadow_strength: f32,
    seed: i32,
    draw_illustration: Option<PaperIllustrationFn>,
}

struct PaperCardContent {
    state: Arc<RwLock<PaperCardState>>,
    highlight_progress: Prop<f64>,
    elevation: Prop<f64>,
}

impl NodeContent for PaperCardContent {
    fn kind_name(&self) -> &'static str {
        "paperCard"
    }

    fn extra_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![
            Arc::new(self.highlight_progress.clone()),
            Arc::new(self.elevation.clone()),
        ]
    }

    fn dirty_hash(&self, node: &Node3D, t: f64, _use_live: bool) -> Option<u64> {
        let st = self.state.read();
        let f = boil_frame(t, st.boil_fps);
        let qt = posterize_time(t, st.boil_fps);
        let hp = (self.highlight_progress.at(qt) * 100.0).round() as i32;
        let el = (self.elevation.at(qt) * 20.0).round() as i32;
        let w = node.width.at(t).round() as i32;
        let h = node.height.at(t).round() as i32;
        let sig = format!(
            "pcard:{w}x{h}:{f}:{hp}:{el}:{}:{}:{:?}:{:?}:{:?}:{}",
            st.light_offset_x, st.light_offset_y, st.title, st.subtitle, st.badge, st.seed
        );
        Some(fnv1a64(sig.as_bytes()))
    }

    fn render_surface(&self, _node: &Node3D, canvas: &mut Canvas2D, t: f64, _use_live: bool) {
        let (
            paper_color,
            inner_bg,
            ink_color,
            title,
            subtitle,
            badge,
            badge_color,
            tape_color,
            boil_fps,
            highlight_color,
            light_offset_x,
            light_offset_y,
            shadow_strength,
            seed,
            draw_illustration,
        ) = {
            let st = self.state.read();
            (
                st.paper_color,
                st.inner_bg,
                st.ink_color,
                st.title.clone(),
                st.subtitle.clone(),
                st.badge.clone(),
                st.badge_color,
                st.tape_color,
                st.boil_fps,
                st.highlight_color,
                st.light_offset_x,
                st.light_offset_y,
                st.shadow_strength,
                st.seed,
                st.draw_illustration.clone(),
            )
        };

        let f = boil_frame(t, boil_fps);
        let qt = posterize_time(t, boil_fps);
        let hp = self.highlight_progress.at(qt).clamp(0.0, 1.0) as f32;
        let elev = self.elevation.at(qt).clamp(0.2, 5.0) as f32;
        let strength = shadow_strength.clamp(0.0, 2.0);
        let w = canvas.width();
        let h = canvas.height();
        let dpr = canvas.dpr().max(0.25);
        let base_xf = Transform::from_scale(dpr, dpr);

        let pad_x = (w * 0.115).round().clamp(54.0, 88.0);
        let pad_top = if tape_color.is_some() {
            (h * 0.105).round().max(66.0)
        } else {
            (h * 0.085).round().max(52.0)
        };
        let pad_bottom = (h * 0.14).round().clamp(68.0, 102.0);
        let card_x = pad_x;
        let card_y = pad_top;
        let card_w = (w - pad_x * 2.0).max(120.0);
        let card_h = (h - pad_top - pad_bottom).max(120.0);

        let outer_pts = build_rounded_rect_points(card_x, card_y, card_w, card_h, 16.0, 3);
        let outer_path = trace_scissor_polygon(&outer_pts, f, seed, 2.2, 28.0, true);

        // 1. 3-pass physical directional tabletop shadow
        if let Some(ref op) = outer_path {
            if strength > 0.01 {
                // Pass A: Ambient occlusion halo
                draw_path_drop_shadow(
                    canvas,
                    op,
                    base_xf,
                    0.0,
                    3.0 + elev * 2.0,
                    14.0 + elev * 8.0,
                    Color::rgba(8, 6, 4, (0.26 * strength).clamp(0.0, 0.55)),
                );
                // Pass B: Wide soft directional penumbra
                draw_path_drop_shadow(
                    canvas,
                    op,
                    base_xf,
                    light_offset_x * elev * 1.15,
                    light_offset_y * elev * 1.15,
                    18.0 + elev * 15.0,
                    Color::rgba(8, 6, 4, ((0.28 + elev * 0.07) * strength).clamp(0.0, 0.58)),
                );
                // Pass C: Crisp directional umbra
                draw_path_drop_shadow(
                    canvas,
                    op,
                    base_xf,
                    light_offset_x * (0.45 + elev * 0.45),
                    light_offset_y * (0.45 + elev * 0.45),
                    7.0 + elev * 4.5,
                    Color::rgba(6, 5, 3, ((0.40 + elev * 0.06) * strength).clamp(0.0, 0.68)),
                );
            }

            // Fill cardstock body
            let fill = solid_paint(paper_color, 1.0);
            canvas.fill_path(op, &fill);

            // Clipped directional surface shading + subtle cream paper fibers
            let mut card_mask = Mask::new(canvas.pixel_width(), canvas.pixel_height());
            if let Some(m) = card_mask.as_mut() {
                m.fill_path(op, FillRule::Winding, true, base_xf);
            }
            canvas.save();
            canvas.clip_polygon(&outer_pts);
            let lit_from_right = light_offset_x < 0.0;
            canvas.fill_linear_gradient_rect(
                card_x,
                card_y,
                card_w,
                card_h,
                0.0,
                if lit_from_right { card_x + card_w } else { card_x },
                card_y,
                if lit_from_right { card_x } else { card_x + card_w },
                card_y + card_h,
                &[
                    (0.0, Color::rgba(255, 253, 246, 0.18)),
                    (0.55, Color::rgba(255, 255, 255, 0.0)),
                    (1.0, Color::rgba(38, 28, 18, 0.085)),
                ],
            );
            draw_paper_fibers(canvas, w, h, &PaperSurface::Cream.palette(), f, seed + 5, 0.45);
            canvas.restore();

            // Cardstock edge rim
            let edge_paint = solid_paint(Color::rgba(43, 26, 16, 0.24), 1.0);
            let edge_stroke = Stroke {
                width: 2.0,
                ..Stroke::default()
            };
            canvas.stroke_path(op, &edge_paint, &edge_stroke);
        }

        // 2. Polaroid illustration well
        let has_title = title.is_some();
        let has_subtitle = subtitle.is_some();
        let chin_h = if has_title || has_subtitle {
            if has_title && has_subtitle { 108.0 } else { 74.0 }
        } else {
            24.0
        };
        let well_pad = 22.0;
        let well_rect = (
            card_x + well_pad,
            card_y + well_pad,
            card_w - well_pad * 2.0,
            (card_h - well_pad - chin_h).max(80.0),
        );
        let well_pts =
            build_rounded_rect_points(well_rect.0, well_rect.1, well_rect.2, well_rect.3, 10.0, 3);
        if let Some(well_path) = trace_scissor_polygon(&well_pts, f, seed + 19, 1.2, 30.0, true) {
            let wf = solid_paint(inner_bg, 1.0);
            canvas.fill_path(&well_path, &wf);

            if let Some(draw_fn) = draw_illustration {
                canvas.save();
                canvas.clip_polygon(&well_pts);
                draw_fn(canvas, well_rect, f, qt);
                canvas.restore();
            }

            let ws_paint = solid_paint(Color::rgba(43, 26, 16, 0.22), 1.0);
            let ws = Stroke {
                width: 2.5,
                ..Stroke::default()
            };
            canvas.stroke_path(&well_path, &ws_paint, &ws);
        }

        // 3. Optional top masking/washi tape strip
        if let Some(tape_col) = tape_color {
            let tape_w = (card_w * 0.34).min(176.0);
            let tape_h = 36.0;
            let tape_cx = w * 0.5;
            let tape_cy = card_y + 2.0;
            let tape_rot_rad = -0.045 + jitter(seed + 71, 0.015);
            let tape_pts = [
                (-tape_w * 0.5, -tape_h * 0.5),
                (tape_w * 0.5, -tape_h * 0.5),
                (tape_w * 0.5, tape_h * 0.5),
                (-tape_w * 0.5, tape_h * 0.5),
            ];
            if let Some(tp) = trace_scissor_polygon(&tape_pts, f, seed + 73, 2.6, 14.0, true) {
                let tape_xf = base_xf
                    .pre_translate(tape_cx, tape_cy)
                    .pre_rotate(tape_rot_rad * 180.0 / PI);
                draw_path_drop_shadow(
                    canvas,
                    &tp,
                    tape_xf,
                    if light_offset_x >= 0.0 { 2.0 } else { -2.0 },
                    3.0,
                    6.0,
                    Color::rgba(10, 8, 6, 0.22),
                );
                let fill = solid_paint(tape_col, 0.88);
                canvas
                    .pixmap_mut()
                    .fill_path(&tp, &fill, FillRule::Winding, tape_xf, None);
                let st_paint = solid_paint(Color::rgba(43, 26, 16, 0.14), 0.88);
                let st = Stroke {
                    width: 1.2,
                    ..Stroke::default()
                };
                canvas
                    .pixmap_mut()
                    .stroke_path(&tp, &st_paint, &st, tape_xf, None);
            }
        }

        // 4. Optional top-right sticker badge
        if let Some(ref badge_text) = badge {
            let b_style = FontStyle {
                family: FontFamily::Rounded,
                size: 30.0,
                weight: 800,
                italic: false,
                letter_spacing: 0.0,
            };
            let bw = (canvas.measure_text(badge_text, &b_style).0 + 36.0).max(88.0);
            let bh = 48.0;
            let bx = card_x + card_w - bw - 14.0;
            let by = card_y + 14.0;
            let badge_pts = build_rounded_rect_points(-bw * 0.5, -bh * 0.5, bw, bh, 12.0, 3);
            if let Some(bp) = trace_scissor_polygon(&badge_pts, f, seed + 91, 1.4, 18.0, true) {
                let b_xf = base_xf
                    .pre_translate(bx + bw * 0.5, by + bh * 0.5)
                    .pre_rotate(0.06 * 180.0 / PI);
                draw_path_drop_shadow(
                    canvas,
                    &bp,
                    b_xf,
                    if light_offset_x >= 0.0 { 3.0 } else { -3.0 },
                    5.0,
                    8.0,
                    Color::rgba(10, 8, 6, 0.30),
                );
                let fill = solid_paint(badge_color, 1.0);
                canvas
                    .pixmap_mut()
                    .fill_path(&bp, &fill, FillRule::Winding, b_xf, None);
                let st_paint = solid_paint(ink_color, 1.0);
                let st = Stroke {
                    width: 3.0,
                    ..Stroke::default()
                };
                canvas
                    .pixmap_mut()
                    .stroke_path(&bp, &st_paint, &st, b_xf, None);
            }
            canvas.save();
            canvas.translate(bx + bw * 0.5, by + bh * 0.5);
            canvas.rotate_rad(0.06);
            canvas.draw_text(
                badge_text,
                0.0,
                2.0,
                &b_style,
                ink_color,
                TextAlign::Center,
                TextBaseline::Middle,
            );
            canvas.restore();
        }

        // 5. Polaroid chin title + animated yellow highlighter swipe + subtitle
        if let Some(ref title_text) = title {
            let title_y = well_rect.1 + well_rect.3 + if has_subtitle { 42.0 } else { 40.0 };
            let t_style = FontStyle {
                family: FontFamily::Rounded,
                size: 35.0,
                weight: 800,
                italic: false,
                letter_spacing: 0.0,
            };
            let tw = canvas.measure_text(title_text, &t_style).0;
            if hp > 0.01 {
                draw_highlighter_stroke(
                    canvas,
                    w * 0.5 - tw * 0.5 - 12.0,
                    title_y - 21.0,
                    tw + 24.0,
                    42.0,
                    hp,
                    highlight_color,
                    f,
                    seed + 109,
                    -1.2,
                    0.92,
                );
            }
            canvas.draw_text(
                title_text,
                w * 0.5,
                title_y,
                &t_style,
                ink_color,
                TextAlign::Center,
                TextBaseline::Middle,
            );
        }

        if let Some(ref sub_text) = subtitle {
            let sub_y = well_rect.1 + well_rect.3 + if has_title { 82.0 } else { 40.0 };
            let s_style = FontStyle {
                family: FontFamily::Hand,
                size: 23.0,
                weight: 600,
                italic: false,
                letter_spacing: 0.0,
            };
            canvas.draw_text(
                sub_text,
                w * 0.5,
                sub_y,
                &s_style,
                Color::rgba(43, 26, 16, 0.72),
                TextAlign::Center,
                TextBaseline::Middle,
            );
        }
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// Editorial Polaroid / scissor-cut paper card with 3-pass stacking shadows and custom vector well.
#[derive(Clone)]
pub struct PaperCard {
    node: Node3D,
    state: Arc<RwLock<PaperCardState>>,
    pub highlight_progress: Prop<f64>,
    pub elevation: Prop<f64>,
}

impl Deref for PaperCard {
    type Target = Node3D;

    #[inline]
    fn deref(&self) -> &Self::Target {
        &self.node
    }
}

impl IntoNode for PaperCard {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node
    }
}

impl IntoNode for &PaperCard {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node.clone()
    }
}

impl Default for PaperCard {
    fn default() -> Self {
        Self::new()
    }
}

impl PaperCard {
    pub fn new() -> Self {
        let state = Arc::new(RwLock::new(PaperCardState {
            paper_color: Color::from_hex("#F7F2E7"),
            inner_bg: Color::WHITE,
            ink_color: Color::from_hex("#2B1A10"),
            title: None,
            subtitle: None,
            badge: None,
            badge_color: Color::from_hex("#FFD23F"),
            tape_color: Some(Color::from_hex("#FFD23F")),
            boil_fps: 8.0,
            highlight_color: Color::from_hex("#FFD23F"),
            light_offset_x: -11.0,
            light_offset_y: 14.0,
            shadow_strength: 1.0,
            seed: 41,
            draw_illustration: None,
        }));
        let highlight_progress = Prop::new(0.0_f64);
        let elevation = Prop::new(1.0_f64);
        let node = Node3D::new(PaperCardContent {
            state: Arc::clone(&state),
            highlight_progress: highlight_progress.clone(),
            elevation: elevation.clone(),
        })
        .size(740.0, 620.0)
        .cast_shadow(false)
        .dpr(2.0);
        Self {
            node,
            state,
            highlight_progress,
            elevation,
        }
    }

    pub fn paper_color(self, color: impl Into<Color>) -> Self {
        self.state.write().paper_color = color.into();
        self
    }

    pub fn inner_bg(self, color: impl Into<Color>) -> Self {
        self.state.write().inner_bg = color.into();
        self
    }

    pub fn ink_color(self, color: impl Into<Color>) -> Self {
        self.state.write().ink_color = color.into();
        self
    }

    pub fn title(self, title: impl Into<String>) -> Self {
        self.state.write().title = Some(title.into());
        self
    }

    pub fn subtitle(self, subtitle: impl Into<String>) -> Self {
        self.state.write().subtitle = Some(subtitle.into());
        self
    }

    pub fn badge(self, badge: impl Into<String>) -> Self {
        self.state.write().badge = Some(badge.into());
        self
    }

    pub fn badge_color(self, color: impl Into<Color>) -> Self {
        self.state.write().badge_color = color.into();
        self
    }

    pub fn tape_color(self, color: Option<Color>) -> Self {
        self.state.write().tape_color = color;
        self
    }

    pub fn boil_fps(self, fps: f64) -> Self {
        self.state.write().boil_fps = fps;
        self
    }

    pub fn highlight_color(self, color: impl Into<Color>) -> Self {
        self.state.write().highlight_color = color.into();
        self
    }

    pub fn initial_highlight_progress(self, progress: f64) -> Self {
        self.highlight_progress.set_initial(progress);
        self
    }

    pub fn initial_elevation(self, elev: f64) -> Self {
        self.elevation.set_initial(elev);
        self
    }

    pub fn light_offset(self, ox: f32, oy: f32) -> Self {
        {
            let mut st = self.state.write();
            st.light_offset_x = ox;
            st.light_offset_y = oy;
        }
        self
    }

    pub fn shadow_strength(self, strength: f32) -> Self {
        self.state.write().shadow_strength = strength;
        self
    }

    pub fn seed(self, seed: i32) -> Self {
        self.state.write().seed = seed;
        self
    }

    pub fn illustration(self, f: PaperIllustrationFn) -> Self {
        self.state.write().draw_illustration = Some(f);
        self
    }

    /// Tactile stop-motion slap-onto-stack entrance with tightening elevation shadow.
    pub fn slap_in(&self, opts: PaperSlapInOptions) -> Action {
        let duration = opts.duration;
        let target_y = self.y.initial();
        let from_y = target_y + opts.from_y;
        let to_rot_z = opts.to_rot_z.unwrap_or_else(|| self.rot_z.initial());
        let from_rot_z = opts.from_rot_z.unwrap_or_else(|| self.rot_z.initial() - 8.0);
        let target_scale = {
            let sx = self.scale_x.initial();
            if sx == 0.0 { 1.0 } else { sx }
        };
        let target_elev = self.elevation.initial();
        let from_elev = opts.from_elevation.unwrap_or(target_elev + 2.2);
        let spring_tw = Tween::dur(duration).ease(Ease::Spring(SpringConfig::SNAPPY));

        action_all(vec![
            self.visible.snap(true),
            self.opacity.to(1.0, Tween::dur(0.04)),
            self.y.from_to(from_y, target_y, spring_tw),
            self.rot_z.from_to(from_rot_z, to_rot_z, spring_tw),
            self.scale.from_to(opts.from_scale, target_scale, spring_tw),
            self.elevation
                .from_to(from_elev, target_elev, Tween::dur(duration).ease(Ease::OutCubic)),
        ])
    }

    /// Convenience slap-in with default parameters.
    pub fn slap_in_default(&self) -> Action {
        self.slap_in(PaperSlapInOptions::default())
    }

    // --- Fluent Node3D forwarding builders ---

    pub fn id(self, id: impl Into<String>) -> Self {
        Self {
            node: self.node.id(id),
            state: self.state,
            highlight_progress: self.highlight_progress,
            elevation: self.elevation,
        }
    }

    pub fn pos(self, x: f64, y: f64, z: f64) -> Self {
        Self {
            node: self.node.pos(x, y, z),
            state: self.state,
            highlight_progress: self.highlight_progress,
            elevation: self.elevation,
        }
    }

    pub fn rot(self, rx: f64, ry: f64, rz: f64) -> Self {
        Self {
            node: self.node.rot(rx, ry, rz),
            state: self.state,
            highlight_progress: self.highlight_progress,
            elevation: self.elevation,
        }
    }

    pub fn size(self, width: f64, height: f64) -> Self {
        Self {
            node: self.node.size(width, height),
            state: self.state,
            highlight_progress: self.highlight_progress,
            elevation: self.elevation,
        }
    }

    pub fn hidden(self) -> Self {
        Self {
            node: self.node.hidden(),
            state: self.state,
            highlight_progress: self.highlight_progress,
            elevation: self.elevation,
        }
    }

    pub fn opacity(self, opacity: f64) -> Self {
        Self {
            node: self.node.opacity(opacity),
            state: self.state,
            highlight_progress: self.highlight_progress,
            elevation: self.elevation,
        }
    }

    pub fn emissive(self, emissive: f64) -> Self {
        Self {
            node: self.node.emissive(emissive),
            state: self.state,
            highlight_progress: self.highlight_progress,
            elevation: self.elevation,
        }
    }

    pub fn bloom_boost(self, boost: f64) -> Self {
        Self {
            node: self.node.bloom_boost(boost),
            state: self.state,
            highlight_progress: self.highlight_progress,
            elevation: self.elevation,
        }
    }

    pub fn render_order(self, order: i32) -> Self {
        Self {
            node: self.node.render_order(order),
            state: self.state,
            highlight_progress: self.highlight_progress,
            elevation: self.elevation,
        }
    }

    pub fn oled(self, intensity: f32, pitch: f32) -> Self {
        Self {
            node: self.node.oled(intensity, pitch),
            state: self.state,
            highlight_progress: self.highlight_progress,
            elevation: self.elevation,
        }
    }

    pub fn cast_shadow(self, cast: bool) -> Self {
        Self {
            node: self.node.cast_shadow(cast),
            state: self.state,
            highlight_progress: self.highlight_progress,
            elevation: self.elevation,
        }
    }

    pub fn dpr(self, dpr: f32) -> Self {
        Self {
            node: self.node.dpr(dpr),
            state: self.state,
            highlight_progress: self.highlight_progress,
            elevation: self.elevation,
        }
    }

    pub fn stylize(self, stylize: bool) -> Self {
        Self {
            node: self.node.stylize(stylize),
            state: self.state,
            highlight_progress: self.highlight_progress,
            elevation: self.elevation,
        }
    }

    pub fn glass(self, opts: GlassOptions) -> Self {
        Self {
            node: self.node.glass(opts),
            state: self.state,
            highlight_progress: self.highlight_progress,
            elevation: self.elevation,
        }
    }
}

// ============================================================================
// 4. PaperCaption (Boiling Comic Outlined Text + Dynamic Split-Clip Highlighter)
// ============================================================================

#[derive(Clone, Debug)]
struct PaperCaptionState {
    text: String,
    highlight_word: Option<String>,
    font_size: f32,
    color: Color,
    stroke_color: Color,
    highlight_color: Color,
    highlight_text_color: Color,
    boil_fps: f64,
    seed: i32,
}

struct PaperCaptionContent {
    state: Arc<RwLock<PaperCaptionState>>,
    highlight_progress: Prop<f64>,
}

fn find_ascii_or_unicode_substring(haystack: &str, needle: &str) -> Option<(usize, usize)> {
    let lower_h = haystack.to_lowercase();
    let lower_n = needle.to_lowercase();
    if let Some(byte_start) = lower_h.find(&lower_n) {
        let char_start = lower_h[..byte_start].chars().count();
        let char_len = lower_n.chars().count();
        let orig_byte_start = haystack
            .char_indices()
            .nth(char_start)
            .map(|(i, _)| i)?;
        let orig_byte_end = haystack
            .char_indices()
            .nth(char_start + char_len)
            .map(|(i, _)| i)
            .unwrap_or(haystack.len());
        return Some((orig_byte_start, orig_byte_end));
    }
    None
}

impl NodeContent for PaperCaptionContent {
    fn kind_name(&self) -> &'static str {
        "paperCaption"
    }

    fn extra_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![Arc::new(self.highlight_progress.clone())]
    }

    fn dirty_hash(&self, _node: &Node3D, t: f64, _use_live: bool) -> Option<u64> {
        let st = self.state.read();
        let f = boil_frame(t, st.boil_fps);
        let qt = posterize_time(t, st.boil_fps);
        let hp = (self.highlight_progress.at(qt) * 100.0).round() as i32;
        let sig = format!(
            "pcap:{f}:{hp}:{}|{:?}|{}",
            st.text, st.highlight_word, st.font_size
        );
        Some(fnv1a64(sig.as_bytes()))
    }

    fn render_surface(&self, _node: &Node3D, canvas: &mut Canvas2D, t: f64, _use_live: bool) {
        let st = self.state.read().clone();
        let f = boil_frame(t, st.boil_fps);
        let qt = posterize_time(t, st.boil_fps);
        let hp = self.highlight_progress.at(qt).clamp(0.0, 1.0) as f32;
        let w = canvas.width();
        let h = canvas.height();
        let max_w = w * 0.9;

        let mut fs = st.font_size;
        let mut style = FontStyle {
            family: FontFamily::Rounded,
            size: fs,
            weight: 800,
            italic: false,
            letter_spacing: 0.0,
        };
        let mut total_w = canvas.measure_text(&st.text, &style).0;
        if total_w > max_w && total_w > 0.0 {
            fs = (fs * max_w / total_w).floor().max(28.0);
            style.size = fs;
            total_w = canvas.measure_text(&st.text, &style).0;
        }

        let base_x = (w - total_w) * 0.5 + jitter(st.seed.wrapping_add(f.wrapping_mul(37)), 1.3);
        let base_y = h * 0.5 + jitter(st.seed.wrapping_add(f.wrapping_mul(37)).wrapping_add(11), 1.3);
        let stroke_w = (fs * 0.16).max(8.0);

        let hw_trim = st.highlight_word.as_deref().map(str::trim).filter(|s| !s.is_empty());
        let match_range = hw_trim.and_then(|hw| find_ascii_or_unicode_substring(&st.text, hw));

        if let Some((start, end)) = match_range {
            let pre = &st.text[..start];
            let mid = &st.text[start..end];
            let post = &st.text[end..];
            let pre_w = canvas.measure_text(pre, &style).0;
            let mid_w = canvas.measure_text(mid, &style).0;

            if hp > 0.01 {
                // Soft shadow behind highlighter swipe
                let hx = base_x + pre_w - 14.0;
                let hy = base_y - fs * 0.54;
                let hw_px = mid_w + 28.0;
                let hh_px = fs * 1.12;
                let draw_w = hw_px * hp;
                let slant = (hh_px * 0.22).min(10.0);
                let s_pts = [
                    (slant, -hh_px * 0.5),
                    (draw_w + slant, -hh_px * 0.5),
                    (draw_w, hh_px * 0.5),
                    (0.0, hh_px * 0.5),
                ];
                if let Some(sp) = trace_scissor_polygon(&s_pts, f, st.seed + 19, 1.6, 26.0, false) {
                    let sxf = Transform::from_scale(canvas.dpr().max(0.25), canvas.dpr().max(0.25))
                        .pre_translate(hx, hy + hh_px * 0.5)
                        .pre_rotate(-1.6);
                    draw_path_drop_shadow(
                        canvas,
                        &sp,
                        sxf,
                        4.0,
                        6.0,
                        10.0,
                        Color::rgba(10, 8, 6, 0.36),
                    );
                }

                draw_highlighter_stroke(
                    canvas,
                    hx,
                    hy,
                    hw_px,
                    hh_px,
                    hp,
                    st.highlight_color,
                    f,
                    st.seed + 19,
                    -1.6,
                    0.92,
                );
            }

            if !pre.is_empty() {
                canvas.draw_text_stroked(
                    pre,
                    base_x,
                    base_y,
                    &style,
                    st.color,
                    st.stroke_color,
                    stroke_w,
                    TextAlign::Left,
                    TextBaseline::Middle,
                );
            }

            // Dynamic split-clip ink color flip across the moving highlighter edge
            if hp <= 0.02 {
                canvas.draw_text_stroked(
                    mid,
                    base_x + pre_w,
                    base_y,
                    &style,
                    st.color,
                    st.stroke_color,
                    stroke_w,
                    TextAlign::Left,
                    TextBaseline::Middle,
                );
            } else if hp >= 0.98 {
                canvas.draw_text(
                    mid,
                    base_x + pre_w,
                    base_y,
                    &style,
                    st.highlight_text_color,
                    TextAlign::Left,
                    TextBaseline::Middle,
                );
            } else {
                let split_x = base_x + pre_w - 14.0 + (mid_w + 28.0) * hp;
                canvas.save();
                canvas.clip_rect(split_x, 0.0, (w - split_x).max(0.0), h);
                canvas.draw_text_stroked(
                    mid,
                    base_x + pre_w,
                    base_y,
                    &style,
                    st.color,
                    st.stroke_color,
                    stroke_w,
                    TextAlign::Left,
                    TextBaseline::Middle,
                );
                canvas.restore();

                canvas.save();
                canvas.clip_rect(0.0, 0.0, split_x.max(0.0), h);
                canvas.draw_text(
                    mid,
                    base_x + pre_w,
                    base_y,
                    &style,
                    st.highlight_text_color,
                    TextAlign::Left,
                    TextBaseline::Middle,
                );
                canvas.restore();
            }

            if !post.is_empty() {
                canvas.draw_text_stroked(
                    post,
                    base_x + pre_w + mid_w,
                    base_y,
                    &style,
                    st.color,
                    st.stroke_color,
                    stroke_w,
                    TextAlign::Left,
                    TextBaseline::Middle,
                );
            }
        } else {
            canvas.draw_text_stroked(
                &st.text,
                base_x,
                base_y,
                &style,
                st.color,
                st.stroke_color,
                stroke_w,
                TextAlign::Left,
                TextBaseline::Middle,
            );
        }
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// Unboxed high-contrast stop-motion caption with boiling outline and split-clip highlighter swipe.
#[derive(Clone)]
pub struct PaperCaption {
    node: Node3D,
    state: Arc<RwLock<PaperCaptionState>>,
    pub highlight_progress: Prop<f64>,
}

impl Deref for PaperCaption {
    type Target = Node3D;

    #[inline]
    fn deref(&self) -> &Self::Target {
        &self.node
    }
}

impl IntoNode for PaperCaption {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node
    }
}

impl IntoNode for &PaperCaption {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node.clone()
    }
}

impl PaperCaption {
    pub fn new(text: impl Into<String>) -> Self {
        let state = Arc::new(RwLock::new(PaperCaptionState {
            text: text.into(),
            highlight_word: None,
            font_size: 66.0,
            color: Color::from_hex("#F7F3EA"),
            stroke_color: Color::from_hex("#1A1512"),
            highlight_color: Color::from_hex("#FFD23F"),
            highlight_text_color: Color::from_hex("#2B1A10"),
            boil_fps: 8.0,
            seed: 67,
        }));
        let highlight_progress = Prop::new(1.0_f64);
        let node = Node3D::new(PaperCaptionContent {
            state: Arc::clone(&state),
            highlight_progress: highlight_progress.clone(),
        })
        .size(760.0, 160.0)
        .cast_shadow(false)
        .dpr(2.0);
        Self {
            node,
            state,
            highlight_progress,
        }
    }

    pub fn highlight_word(self, word: impl Into<String>) -> Self {
        self.state.write().highlight_word = Some(word.into());
        self
    }

    pub fn font_size(self, fs: f32) -> Self {
        self.state.write().font_size = fs;
        self
    }

    pub fn color(self, color: impl Into<Color>) -> Self {
        self.state.write().color = color.into();
        self
    }

    pub fn stroke_color(self, color: impl Into<Color>) -> Self {
        self.state.write().stroke_color = color.into();
        self
    }

    pub fn highlight_color(self, color: impl Into<Color>) -> Self {
        self.state.write().highlight_color = color.into();
        self
    }

    pub fn highlight_text_color(self, color: impl Into<Color>) -> Self {
        self.state.write().highlight_text_color = color.into();
        self
    }

    pub fn initial_highlight_progress(self, progress: f64) -> Self {
        self.highlight_progress.set_initial(progress);
        self
    }

    pub fn boil_fps(self, fps: f64) -> Self {
        self.state.write().boil_fps = fps;
        self
    }

    pub fn seed(self, seed: i32) -> Self {
        self.state.write().seed = seed;
        self
    }

    // --- Fluent Node3D forwarding builders ---

    pub fn id(self, id: impl Into<String>) -> Self {
        Self {
            node: self.node.id(id),
            state: self.state,
            highlight_progress: self.highlight_progress,
        }
    }

    pub fn pos(self, x: f64, y: f64, z: f64) -> Self {
        Self {
            node: self.node.pos(x, y, z),
            state: self.state,
            highlight_progress: self.highlight_progress,
        }
    }

    pub fn rot(self, rx: f64, ry: f64, rz: f64) -> Self {
        Self {
            node: self.node.rot(rx, ry, rz),
            state: self.state,
            highlight_progress: self.highlight_progress,
        }
    }

    pub fn size(self, width: f64, height: f64) -> Self {
        Self {
            node: self.node.size(width, height),
            state: self.state,
            highlight_progress: self.highlight_progress,
        }
    }

    pub fn hidden(self) -> Self {
        Self {
            node: self.node.hidden(),
            state: self.state,
            highlight_progress: self.highlight_progress,
        }
    }

    pub fn opacity(self, opacity: f64) -> Self {
        Self {
            node: self.node.opacity(opacity),
            state: self.state,
            highlight_progress: self.highlight_progress,
        }
    }

    pub fn emissive(self, emissive: f64) -> Self {
        Self {
            node: self.node.emissive(emissive),
            state: self.state,
            highlight_progress: self.highlight_progress,
        }
    }

    pub fn bloom_boost(self, boost: f64) -> Self {
        Self {
            node: self.node.bloom_boost(boost),
            state: self.state,
            highlight_progress: self.highlight_progress,
        }
    }

    pub fn render_order(self, order: i32) -> Self {
        Self {
            node: self.node.render_order(order),
            state: self.state,
            highlight_progress: self.highlight_progress,
        }
    }

    pub fn oled(self, intensity: f32, pitch: f32) -> Self {
        Self {
            node: self.node.oled(intensity, pitch),
            state: self.state,
            highlight_progress: self.highlight_progress,
        }
    }

    pub fn cast_shadow(self, cast: bool) -> Self {
        Self {
            node: self.node.cast_shadow(cast),
            state: self.state,
            highlight_progress: self.highlight_progress,
        }
    }

    pub fn dpr(self, dpr: f32) -> Self {
        Self {
            node: self.node.dpr(dpr),
            state: self.state,
            highlight_progress: self.highlight_progress,
        }
    }

    pub fn stylize(self, stylize: bool) -> Self {
        Self {
            node: self.node.stylize(stylize),
            state: self.state,
            highlight_progress: self.highlight_progress,
        }
    }

    pub fn glass(self, opts: GlassOptions) -> Self {
        Self {
            node: self.node.glass(opts),
            state: self.state,
            highlight_progress: self.highlight_progress,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::stage::Stage;

    #[test]
    fn procedural_helpers_are_deterministic_and_bounded() {
        assert!((posterize_time(0.24, 10.0) - 0.2).abs() < 1e-9);
        assert_eq!(boil_frame(0.38, 8.0), 3);
        for seed in -10..10 {
            let n = paper_noise01(seed);
            assert!((0.0..1.0).contains(&n));
            assert_eq!(n, paper_noise01(seed));
        }
        let ring = build_rounded_rect_points(0.0, 0.0, 200.0, 100.0, 16.0, 4);
        assert_eq!(ring.len(), 20);
        assert!(trace_scissor_polygon(&ring, 2, 7, 2.0, 24.0, true).is_some());
    }

    #[test]
    fn stickman_pose_and_card_slap_in_animate_cleanly() {
        let mut stage = Stage::new();
        let puppet = stage.add(PaperStickman::new(PaperPose::Idle));
        let card = stage.add(PaperCard::new().pos(0.0, 50.0, 0.0).rot(0.0, 0.0, 3.0));
        stage.act(|a| {
            a.run(puppet.pose(PaperPose::Celebrate, Tween::dur(0.4).linear()));
            a.at_action(0.0, card.slap_in_default());
        });
        stage.seek(0.0);
        assert_eq!(puppet.expression.value(), PaperExpression::Relieved);
        assert!((card.y.value() - (-90.0)).abs() < 1e-5);
        stage.seek(0.5);
        assert!((puppet.bob_y.value() - (-16.0)).abs() < 1e-5);
        assert!((card.elevation.value() - 1.0).abs() < 1e-2);
    }

    #[test]
    fn renders_all_four_paper_cutout_blocks() {
        let bg = PaperBackdrop::new(PaperSurface::Cream).size(360.0, 640.0);
        let mut c_bg = Canvas2D::new(360.0, 640.0, 1.0);
        bg.content().render_surface(&bg, &mut c_bg, 0.25, false);
        assert!(c_bg.as_premul_rgba().iter().any(|&b| b > 0));

        let stick = PaperStickman::new(PaperPose::PointUp)
            .size(240.0, 310.0)
            .initial_shiver(2.0);
        let mut c_st = Canvas2D::new(240.0, 310.0, 1.0);
        stick.content().render_surface(&stick, &mut c_st, 0.2, false);
        assert!(c_st.as_premul_rgba().iter().any(|&b| b > 0));

        let card = PaperCard::new()
            .size(370.0, 310.0)
            .title("HEAT LOSS")
            .subtitle("Why winter hurts")
            .badge("-5°C")
            .initial_highlight_progress(0.75)
            .illustration(Arc::new(|canvas, rect, _frame, _t| {
                canvas.fill_circle(
                    rect.0 + rect.2 * 0.5,
                    rect.1 + rect.3 * 0.5,
                    28.0,
                    Color::from_hex("#38BDF8"),
                );
            }));
        let mut c_card = Canvas2D::new(370.0, 310.0, 1.0);
        card.content().render_surface(&card, &mut c_card, 0.1, false);
        assert!(c_card.as_premul_rgba().iter().any(|&b| b > 0));

        let cap = PaperCaption::new("ZERO wasted heat")
            .size(480.0, 120.0)
            .highlight_word("wasted")
            .initial_highlight_progress(0.5);
        let mut c_cap = Canvas2D::new(480.0, 120.0, 1.0);
        cap.content().render_surface(&cap, &mut c_cap, 0.1, false);
        assert!(c_cap.as_premul_rgba().iter().any(|&b| b > 0));
    }

    #[test]
    fn all_six_surface_palettes_and_all_eight_expressions_render() {
        for surface in [
            PaperSurface::Chalkboard,
            PaperSurface::Cream,
            PaperSurface::Craft,
            PaperSurface::Sage,
            PaperSurface::Lavender,
            PaperSurface::Midnight,
        ] {
            let p = surface.palette();
            assert_eq!(p.base.a, 1.0);
        }
        for expr in [
            PaperExpression::Neutral,
            PaperExpression::Happy,
            PaperExpression::Wince,
            PaperExpression::Shock,
            PaperExpression::Sweat,
            PaperExpression::Relieved,
            PaperExpression::Idea,
            PaperExpression::Shiver,
        ] {
            let stick = PaperStickman::new(PaperPose::Idle)
                .size(180.0, 230.0)
                .initial_expression(expr);
            let mut canvas = Canvas2D::new(180.0, 230.0, 1.0);
            stick
                .content()
                .render_surface(&stick, &mut canvas, 0.0, false);
            assert!(canvas.as_premul_rgba().iter().any(|&b| b > 0));
        }
    }
}
