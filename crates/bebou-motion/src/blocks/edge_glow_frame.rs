//! Apple Intelligence / Spatial GPU animated chromatic edge aura.

use std::any::Any;
use std::ops::Deref;
use std::sync::Arc;

use parking_lot::RwLock;
use tiny_skia::{
    FillRule, FilterQuality, GradientStop, LinearGradient, Mask, Paint, Pattern, Pixmap, Point,
    Rect, SpreadMode, Stroke, Transform,
};

use crate::canvas::{Canvas2D, trace_rounded_rect_path};
use crate::math::{Color, fnv1a64};
use crate::reactive::{Action, AnyProp, Prop, action_all};
use crate::stage::{GlassOptions, IntoNode, Node3D, NodeContent};
use crate::units::Tween;

const DEFAULT_PALETTE: &[&str] = &["#FF6B35", "#EC4899", "#A855F7", "#38BDF8", "#FFD23F"];

#[derive(Clone, Debug)]
struct EdgeGlowFrameState {
    palette: Vec<Color>,
    thickness: f32,
    corner_radius: f32,
    speed: f32,
}

fn default_palette() -> Vec<Color> {
    DEFAULT_PALETTE.iter().map(|h| Color::from_hex(h)).collect()
}

fn box_blur_h_rgba(src: &[u8], dst: &mut [u8], w: usize, h: usize, r: usize) {
    let win = (r * 2 + 1) as u32;
    for y in 0..h {
        let row = y * w * 4;
        let mut sum = [0_u32; 4];
        for k in -(r as isize)..=(r as isize) {
            let sx = k.clamp(0, (w - 1) as isize) as usize;
            let idx = row + sx * 4;
            for c in 0..4 {
                sum[c] += src[idx + c] as u32;
            }
        }
        for x in 0..w {
            let out = row + x * 4;
            for c in 0..4 {
                dst[out + c] = (sum[c] / win) as u8;
            }
            let x_rem = (x as isize - r as isize).clamp(0, (w - 1) as isize) as usize;
            let x_add = (x as isize + r as isize + 1).clamp(0, (w - 1) as isize) as usize;
            let i_rem = row + x_rem * 4;
            let i_add = row + x_add * 4;
            for c in 0..4 {
                sum[c] = sum[c] + src[i_add + c] as u32 - src[i_rem + c] as u32;
            }
        }
    }
}

fn box_blur_v_rgba(src: &[u8], dst: &mut [u8], w: usize, h: usize, r: usize) {
    let win = (r * 2 + 1) as u32;
    for x in 0..w {
        let mut sum = [0_u32; 4];
        for k in -(r as isize)..=(r as isize) {
            let sy = k.clamp(0, (h - 1) as isize) as usize;
            let idx = (sy * w + x) * 4;
            for c in 0..4 {
                sum[c] += src[idx + c] as u32;
            }
        }
        for y in 0..h {
            let out = (y * w + x) * 4;
            for c in 0..4 {
                dst[out + c] = (sum[c] / win) as u8;
            }
            let y_rem = (y as isize - r as isize).clamp(0, (h - 1) as isize) as usize;
            let y_add = (y as isize + r as isize + 1).clamp(0, (h - 1) as isize) as usize;
            let i_rem = (y_rem * w + x) * 4;
            let i_add = (y_add * w + x) * 4;
            for c in 0..4 {
                sum[c] = sum[c] + src[i_add + c] as u32 - src[i_rem + c] as u32;
            }
        }
    }
}

fn blur_pixmap_in_place(pixmap: &mut Pixmap, blur_px: f32) {
    let sigma = (blur_px.max(0.0) * 0.5).max(0.0);
    if sigma < 0.5 {
        return;
    }
    let w = pixmap.width() as usize;
    let h = pixmap.height() as usize;
    let w_ideal = (4.0 * sigma * sigma + 1.0).sqrt();
    let box_r = (((w_ideal - 1.0) * 0.5).round() as usize).max(1);
    let data = pixmap.data_mut();
    let mut scratch = vec![0_u8; data.len()];
    for _ in 0..2 {
        box_blur_h_rgba(data, &mut scratch, w, h, box_r);
        box_blur_v_rgba(&scratch, data, w, h, box_r);
    }
}

fn build_rotating_gradient(
    cx: f32,
    cy: f32,
    diag: f32,
    ang: f32,
    palette: &[Color],
    alpha_mul: f32,
) -> Option<tiny_skia::Shader<'static>> {
    let dx = ang.cos() * diag;
    let dy = ang.sin() * diag;
    let count = palette.len();
    let mut stops = Vec::with_capacity(count + 1);
    for i in 0..=count {
        let c = palette[i % count];
        let a = (c.a * alpha_mul).clamp(0.0, 1.0);
        let sk = tiny_skia::Color::from_rgba(
            c.r.clamp(0.0, 1.0),
            c.g.clamp(0.0, 1.0),
            c.b.clamp(0.0, 1.0),
            a,
        )?;
        stops.push(GradientStop::new(i as f32 / count as f32, sk));
    }
    LinearGradient::new(
        Point::from_xy(cx - dx, cy - dy),
        Point::from_xy(cx + dx, cy + dy),
        stops,
        SpreadMode::Pad,
        Transform::identity(),
    )
}

#[allow(clippy::too_many_arguments)]
fn draw_blurred_stroke_pass(
    canvas: &mut Canvas2D,
    clip_mask: Option<&Mask>,
    rect_xywh: (f32, f32, f32, f32),
    radius: f32,
    line_width: f32,
    blur_px: f32,
    alpha: f32,
    shader: tiny_skia::Shader<'static>,
) {
    let w = canvas.width();
    let h = canvas.height();
    let scale = canvas.dpr().max(0.25);
    // Run wide blurs at quarter-res: large Gaussians carry no detail above 1/4 res.
    let blur_scale = if blur_px >= 12.0 {
        (scale * 0.25).max(0.18)
    } else {
        scale.max(0.25)
    };
    let pw = (w * blur_scale).round().max(1.0) as u32;
    let ph = (h * blur_scale).round().max(1.0) as u32;
    let Some(mut tmp) = Pixmap::new(pw, ph) else {
        return;
    };
    let (rx, ry, rw, rh) = rect_xywh;
    let Some(path) = trace_rounded_rect_path(rx, ry, rw, rh, radius) else {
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
    tmp.stroke_path(
        &path,
        &paint,
        &stroke,
        Transform::from_scale(blur_scale, blur_scale),
        None,
    );
    blur_pixmap_in_place(&mut tmp, blur_px * blur_scale);

    let Some(dest_rect) = Rect::from_xywh(0.0, 0.0, w, h) else {
        return;
    };
    let pat = Pattern::new(
        tmp.as_ref(),
        SpreadMode::Pad,
        FilterQuality::Bilinear,
        alpha.clamp(0.0, 1.0),
        Transform::from_scale(1.0 / blur_scale, 1.0 / blur_scale),
    );
    let draw_paint = Paint {
        shader: pat,
        anti_alias: true,
        ..Paint::default()
    };
    let xform = Transform::from_scale(scale, scale);
    canvas
        .pixmap_mut()
        .fill_rect(dest_rect, &draw_paint, xform, clip_mask);
}

struct EdgeGlowFrameContent {
    state: Arc<RwLock<EdgeGlowFrameState>>,
    intensity: Prop<f64>,
}

impl NodeContent for EdgeGlowFrameContent {
    fn kind_name(&self) -> &'static str {
        "edgeGlowFrame"
    }

    fn extra_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![Arc::new(self.intensity.clone())]
    }

    fn dirty_hash(&self, node: &Node3D, t: f64, _use_live: bool) -> Option<u64> {
        let w = node.width.at(t).round() as i32;
        let h = node.height.at(t).round() as i32;
        let q_time = (t * 60.0).round() as i64;
        let q_int = (self.intensity.at(t).clamp(0.0, 2.0) * 100.0).round() as i32;
        let st = self.state.read();
        let sig = format!(
            "eglow:{w}x{h}:{q_time}:{q_int}:{}:{}:{}:{:?}",
            st.thickness, st.corner_radius, st.speed, st.palette
        );
        Some(fnv1a64(sig.as_bytes()))
    }

    fn direct_rgba(&self, node: &Node3D, t: f64, _use_live: bool) -> Option<(u32, u32, Vec<u8>)> {
        let w = node.width.at(t).max(2.0) as f32;
        let h = node.height.at(t).max(2.0) as f32;
        let scale = 0.25_f32;
        let pw = (w * scale).round().max(2.0) as u32;
        let ph = (h * scale).round().max(2.0) as u32;
        let mut rgba = vec![0_u8; (pw * ph * 4) as usize];

        let inten = self.intensity.at(t).clamp(0.0, 2.0) as f32;
        if inten <= 0.005 {
            return Some((pw, ph, rgba));
        }
        let st = self.state.read().clone();
        let pal = if st.palette.is_empty() {
            default_palette()
        } else {
            st.palette
        };
        let n_pal = pal.len();
        let cx = w * 0.5;
        let cy = h * 0.5;
        let half_w = cx;
        let half_h = cy;
        let r = st.corner_radius.min(half_w).min(half_h).max(0.0);
        let th = st.thickness.max(8.0);
        let diag = w.hypot(h) * 0.52;
        let inv_2diag = 0.5 / diag.max(1.0);
        let ang1 = t as f32 * st.speed;
        let (c1, s1) = (ang1.cos(), ang1.sin());
        let ang2 = -ang1 * 0.72 + std::f32::consts::FRAC_PI_2;
        let (c2, s2) = (ang2.cos(), ang2.sin());

        let sample_pal = |u: f32| -> (f32, f32, f32) {
            let f = u.clamp(0.0, 1.0) * (n_pal as f32);
            let i0 = (f.floor() as usize) % n_pal;
            let i1 = (i0 + 1) % n_pal;
            let frac = f - f.floor();
            let a = pal[i0];
            let b = pal[i1];
            (
                a.r + (b.r - a.r) * frac,
                a.g + (b.g - a.g) * frac,
                a.b + (b.b - a.b) * frac,
            )
        };

        let sigma_wide = (th * 1.15).clamp(24.0, 72.0) * 0.92;
        let sigma_mid = sigma_wide * 0.72;
        let sigma_tight = (th * 0.35).clamp(10.0, 26.0) * 0.85;
        let a_wide = (0.52 * inten).clamp(0.0, 0.80);
        let a_mid = (0.42 * inten).clamp(0.0, 0.72);
        let a_tight = (0.75 * inten).clamp(0.0, 0.95);
        let a_bezel = (0.75 * inten).clamp(0.0, 0.95);
        let inner_cutoff = sigma_wide * 3.0 + th * 0.5;
        let inv_scale = 1.0 / scale;

        let bx = half_w - r;
        let by = half_h - r;

        for py in 0..ph {
            let ly = (py as f32 + 0.5) * inv_scale;
            let dy = ly - cy;
            let ady = dy.abs();
            let qy = ady - by;
            let near_tb = half_h - ady <= inner_cutoff;

            for px in 0..pw {
                let lx = (px as f32 + 0.5) * inv_scale;
                let dx = lx - cx;
                let adx = dx.abs();
                if !near_tb && half_w - adx > inner_cutoff {
                    continue;
                }
                let qx = adx - bx;
                let sd = qx.max(0.0).hypot(qy.max(0.0)) + qx.max(qy).min(0.0) - r;
                if sd > 2.5 {
                    continue;
                }
                let clip_cov = ((-sd + 1.5) * 0.5).clamp(0.0, 1.0);
                if clip_cov <= 0.001 {
                    continue;
                }
                let d_in = (-sd).max(0.0);
                let g1 = (-0.5 * (d_in / sigma_wide).powi(2)).exp() * a_wide;
                let g2 = (-0.5 * (d_in / sigma_mid).powi(2)).exp() * a_mid;
                let g3 = (-0.5 * (d_in / sigma_tight).powi(2)).exp() * a_tight;
                let g4 = if d_in < 6.0 {
                    (1.0 - (d_in / 5.5)).clamp(0.0, 1.0) * a_bezel
                } else {
                    0.0
                };
                let tot_a = (1.0 - (1.0 - g1) * (1.0 - g2) * (1.0 - g3) * (1.0 - g4)) * clip_cov;
                if tot_a <= 0.002 {
                    continue;
                }

                let u1 = 0.5 + (dx * c1 + dy * s1) * inv_2diag;
                let u2 = 0.5 + (dx * c2 + dy * s2) * inv_2diag;
                let (r1, g1c, b1) = sample_pal(u1);
                let (r2, g2c, b2) = sample_pal(u2);

                let w1 = g1 + g3 + g4;
                let w2 = g2;
                let wsum = (w1 + w2).max(1e-5);
                let rr = ((r1 * w1 + r2 * w2) / wsum).clamp(0.0, 1.0);
                let gg = ((g1c * w1 + g2c * w2) / wsum).clamp(0.0, 1.0);
                let bb = ((b1 * w1 + b2 * w2) / wsum).clamp(0.0, 1.0);

                let off = ((py * pw + px) * 4) as usize;
                rgba[off] = (rr * 255.0 + 0.5) as u8;
                rgba[off + 1] = (gg * 255.0 + 0.5) as u8;
                rgba[off + 2] = (bb * 255.0 + 0.5) as u8;
                rgba[off + 3] = (tot_a.clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
            }
        }
        Some((pw, ph, rgba))
    }

    fn render_surface(&self, _node: &Node3D, canvas: &mut Canvas2D, t: f64, _use_live: bool) {
        let inten = self.intensity.at(t).clamp(0.0, 2.0) as f32;
        if inten <= 0.005 {
            return;
        }
        let st = self.state.read().clone();
        let pal = if st.palette.is_empty() {
            default_palette()
        } else {
            st.palette
        };
        let w = canvas.width();
        let h = canvas.height();
        let cx = w * 0.5;
        let cy = h * 0.5;
        let diag = w.hypot(h) * 0.52;
        let angle = t as f32 * st.speed;
        let th = st.thickness;
        let r = st.corner_radius;
        let scale = canvas.dpr().max(0.25);

        // Clip cleanly to the outer viewport rounded bounds
        let mut mask = Mask::new(canvas.pixel_width(), canvas.pixel_height());
        if let (Some(m), Some(clip_path)) = (mask.as_mut(), trace_rounded_rect_path(0.0, 0.0, w, h, r))
        {
            m.fill_path(
                &clip_path,
                FillRule::Winding,
                true,
                Transform::from_scale(scale, scale),
            );
        }

        let blur_wide = (th * 1.15).clamp(24.0, 72.0).round();
        let blur_tight = (th * 0.35).clamp(10.0, 26.0).round();

        // Pass 1: Wide velvety inward-bleeding chromatic aura
        if let Some(grad) = build_rotating_gradient(cx, cy, diag, angle, &pal, 1.0) {
            draw_blurred_stroke_pass(
                canvas,
                mask.as_ref(),
                (-th * 0.15, -th * 0.15, w + th * 0.3, h + th * 0.3),
                r,
                th * 1.15,
                blur_wide,
                (0.52 * inten).clamp(0.0, 0.8),
                grad,
            );
        }

        // Pass 2: Counter-rotating secondary chromatic wash
        if let Some(grad) = build_rotating_gradient(
            cx,
            cy,
            diag,
            -angle * 0.72 + std::f32::consts::FRAC_PI_2,
            &pal,
            1.0,
        ) {
            draw_blurred_stroke_pass(
                canvas,
                mask.as_ref(),
                (-th * 0.1, -th * 0.1, w + th * 0.2, h + th * 0.2),
                r,
                th * 0.75,
                (blur_wide * 0.72).round(),
                (0.42 * inten).clamp(0.0, 0.72),
                grad,
            );
        }

        // Pass 3: Tight luminous perimeter core hugging the viewport edge
        if let Some(grad) = build_rotating_gradient(cx, cy, diag, angle, &pal, 1.0) {
            draw_blurred_stroke_pass(
                canvas,
                mask.as_ref(),
                (0.0, 0.0, w, h),
                r,
                (th * 0.32).max(8.0),
                blur_tight,
                (0.75 * inten).clamp(0.0, 0.95),
                grad,
            );
        }

        // Crisp 4px chromatic outer bezel gleam
        if let (Some(grad), Some(bezel_path)) = (
            build_rotating_gradient(cx, cy, diag, angle, &pal, (0.75 * inten).clamp(0.0, 0.95)),
            trace_rounded_rect_path(1.0, 1.0, w - 2.0, h - 2.0, (r - 1.0).max(0.0)),
        ) {
            let paint = Paint {
                shader: grad,
                anti_alias: true,
                ..Paint::default()
            };
            let stroke = Stroke {
                width: 4.0,
                ..Stroke::default()
            };
            canvas.pixmap_mut().stroke_path(
                &bezel_path,
                &paint,
                &stroke,
                Transform::from_scale(scale, scale),
                mask.as_ref(),
            );
        }
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// Handle to a luminous animated chromatic viewport edge frame.
#[derive(Clone)]
pub struct EdgeGlowFrame {
    node: Node3D,
    state: Arc<RwLock<EdgeGlowFrameState>>,
    pub intensity: Prop<f64>,
}

impl Deref for EdgeGlowFrame {
    type Target = Node3D;

    #[inline]
    fn deref(&self) -> &Self::Target {
        &self.node
    }
}

impl IntoNode for EdgeGlowFrame {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node
    }
}

impl IntoNode for &EdgeGlowFrame {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node.clone()
    }
}

impl Default for EdgeGlowFrame {
    fn default() -> Self {
        Self::new()
    }
}

impl EdgeGlowFrame {
    pub fn new() -> Self {
        let state = Arc::new(RwLock::new(EdgeGlowFrameState {
            palette: default_palette(),
            thickness: 56.0,
            corner_radius: 28.0,
            speed: 1.4,
        }));
        let intensity = Prop::new(1.0_f64);
        let node = Node3D::new(EdgeGlowFrameContent {
            state: Arc::clone(&state),
            intensity: intensity.clone(),
        })
        .size(1480.0, 836.0)
        .pos(0.0, 0.0, 6.0)
        .stylize(false)
        .bloom_boost(0.65)
        .render_order(50)
        .cast_shadow(false)
        .dpr(0.5);
        Self {
            node,
            state,
            intensity,
        }
    }

    pub fn palette(self, palette: Vec<Color>) -> Self {
        if !palette.is_empty() {
            self.state.write().palette = palette;
        }
        self
    }

    pub fn thickness(self, thickness: f32) -> Self {
        self.state.write().thickness = thickness.max(8.0);
        self
    }

    pub fn corner_radius(self, radius: f32) -> Self {
        self.state.write().corner_radius = radius.max(0.0);
        self
    }

    pub fn speed(self, speed: f32) -> Self {
        self.state.write().speed = speed;
        self
    }

    pub fn initial_intensity(self, intensity: f64) -> Self {
        self.intensity.set_initial(intensity);
        self
    }

    /// Smoothly illuminates the chromatic edge aura (`opacity -> 1`, `intensity -> 1`).
    pub fn ignite(&self, tween: impl Into<Tween>) -> Action {
        let tw = tween.into();
        action_all(vec![
            self.visible.snap(true),
            self.opacity.to(1.0, tw),
            self.intensity.to(1.0, tw),
        ])
    }

    /// Smoothly fades out the edge aura (`opacity -> 0`).
    pub fn extinguish(&self, tween: impl Into<Tween>) -> Action {
        self.opacity.to(0.0, tween)
    }

    // --- Fluent Node3D forwarding builders ---

    pub fn id(self, id: impl Into<String>) -> Self {
        Self {
            node: self.node.id(id),
            state: self.state,
            intensity: self.intensity,
        }
    }

    pub fn pos(self, x: f64, y: f64, z: f64) -> Self {
        Self {
            node: self.node.pos(x, y, z),
            state: self.state,
            intensity: self.intensity,
        }
    }

    pub fn rot(self, rx: f64, ry: f64, rz: f64) -> Self {
        Self {
            node: self.node.rot(rx, ry, rz),
            state: self.state,
            intensity: self.intensity,
        }
    }

    pub fn size(self, width: f64, height: f64) -> Self {
        Self {
            node: self.node.size(width, height),
            state: self.state,
            intensity: self.intensity,
        }
    }

    pub fn hidden(self) -> Self {
        Self {
            node: self.node.hidden(),
            state: self.state,
            intensity: self.intensity,
        }
    }

    pub fn opacity(self, opacity: f64) -> Self {
        Self {
            node: self.node.opacity(opacity),
            state: self.state,
            intensity: self.intensity,
        }
    }

    pub fn emissive(self, emissive: f64) -> Self {
        Self {
            node: self.node.emissive(emissive),
            state: self.state,
            intensity: self.intensity,
        }
    }

    pub fn bloom_boost(self, boost: f64) -> Self {
        Self {
            node: self.node.bloom_boost(boost),
            state: self.state,
            intensity: self.intensity,
        }
    }

    pub fn render_order(self, order: i32) -> Self {
        Self {
            node: self.node.render_order(order),
            state: self.state,
            intensity: self.intensity,
        }
    }

    pub fn oled(self, intensity: f32, pitch: f32) -> Self {
        Self {
            node: self.node.oled(intensity, pitch),
            state: self.state,
            intensity: self.intensity,
        }
    }

    pub fn cast_shadow(self, cast: bool) -> Self {
        Self {
            node: self.node.cast_shadow(cast),
            state: self.state,
            intensity: self.intensity,
        }
    }

    pub fn dpr(self, dpr: f32) -> Self {
        Self {
            node: self.node.dpr(dpr),
            state: self.state,
            intensity: self.intensity,
        }
    }

    pub fn stylize(self, stylize: bool) -> Self {
        Self {
            node: self.node.stylize(stylize),
            state: self.state,
            intensity: self.intensity,
        }
    }

    pub fn glass(self, opts: GlassOptions) -> Self {
        Self {
            node: self.node.glass(opts),
            state: self.state,
            intensity: self.intensity,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::stage::Stage;

    #[test]
    fn defaults_match_ts_spec() {
        let frame = EdgeGlowFrame::new();
        assert!(!frame.stylize_enabled());
        assert!((frame.bloom_boost.initial() - 0.65).abs() < 1e-9);
        assert_eq!(frame.render_order_value(), 50);
        assert!(!frame.casts_shadow());
        assert_eq!(frame.z.initial(), 6.0);
        assert_eq!(frame.dpr_value(), 0.5);
    }

    #[test]
    fn ignite_and_extinguish_animate_opacity_and_intensity() {
        let mut stage = Stage::new();
        let frame = stage.add(EdgeGlowFrame::new().opacity(0.0).initial_intensity(0.0));
        stage.act(|a| {
            a.run(frame.ignite(Tween::dur(0.5).linear()));
            a.at_action(0.5, frame.extinguish(Tween::dur(0.5).linear()));
        });
        stage.seek(0.25);
        assert!((frame.opacity.value() - 0.5).abs() < 1e-6);
        assert!((frame.intensity.value() - 0.5).abs() < 1e-6);
        stage.seek(1.0);
        assert!((frame.opacity.value() - 0.0).abs() < 1e-6);
    }

    #[test]
    fn renders_hollow_border_without_occluding_center() {
        let frame = EdgeGlowFrame::new().size(400.0, 240.0).thickness(32.0);
        let mut canvas = Canvas2D::new(400.0, 240.0, 1.0);
        frame
            .content()
            .render_surface(&frame, &mut canvas, 0.3, false);
        let data = canvas.as_premul_rgba();
        // Edge pixel must be luminous
        let edge_alpha = data[(2 * 400 + 200) * 4 + 3];
        assert!(edge_alpha > 100);
        // Dead-center pixel must stay transparent (zero center occlusion)
        let center_alpha = data[(120 * 400 + 200) * 4 + 3];
        assert_eq!(center_alpha, 0);
    }
}
