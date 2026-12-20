//! Analytical, banding-free WebGPU WGSL light ribbon & studio flare backdrop block.

use std::any::Any;
use std::ops::Deref;
use std::sync::Arc;

use parking_lot::RwLock;

use crate::canvas::Canvas2D;
use crate::math::{Color, Mat4, clamp};
use crate::reactive::{AnyProp, Prop};
use crate::stage::{IntoNode, Node3D, NodeContent, SpecialGpuKind};

/// 40 floats = 160 bytes (1x mat4x4 + 6x vec4, strictly 16-byte aligned).
pub const LIGHT_RIBBON_UNIFORM_FLOATS: usize = 40;
pub const LIGHT_RIBBON_UNIFORM_BYTES: usize = LIGHT_RIBBON_UNIFORM_FLOATS * 4;

/// Analytical shader mode matching `light_ribbon_3d.wgsl`.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum LightRibbonMode {
    Silk = 0,
    Flare = 1,
    Aurora = 2,
}

impl LightRibbonMode {
    #[inline]
    pub const fn index(self) -> u32 {
        self as u32
    }
}

/// Construction options for [`LightRibbon3D`].
#[derive(Clone, Debug)]
pub struct LightRibbon3DOptions {
    pub mode: LightRibbonMode,
    pub width: f64,
    pub height: f64,
    pub primary_color: Color,
    pub secondary_color: Color,
    pub accent_color: Color,
    pub phase: f64,
    pub intensity: f64,
    pub twist: f64,
    pub spread: f64,
    pub speed: f64,
}

impl Default for LightRibbon3DOptions {
    fn default() -> Self {
        Self {
            mode: LightRibbonMode::Silk,
            width: 1920.0,
            height: 1080.0,
            primary_color: Color::from_hex("#1D4ED8"),
            secondary_color: Color::from_hex("#091B4A"),
            accent_color: Color::from_hex("#60A5FA"),
            phase: 0.0,
            intensity: 1.0,
            twist: 1.0,
            spread: 1.0,
            speed: 0.45,
        }
    }
}

struct LightRibbonState {
    mode: LightRibbonMode,
    primary_color: Color,
    secondary_color: Color,
    accent_color: Color,
    speed: f64,
}

/// Internal `NodeContent` implementation for [`LightRibbon3D`].
pub struct LightRibbonContent {
    state: RwLock<LightRibbonState>,
    phase: Prop<f64>,
    intensity: Prop<f64>,
    twist: Prop<f64>,
    spread: Prop<f64>,
}

impl LightRibbonContent {
    fn eval_f64(prop: &Prop<f64>, t: f64, use_live: bool) -> f64 {
        if use_live { prop.value() } else { prop.at(t) }
    }
}

impl NodeContent for LightRibbonContent {
    fn kind_name(&self) -> &'static str {
        "lightRibbon3d"
    }

    fn special_gpu(&self) -> SpecialGpuKind {
        SpecialGpuKind::LightRibbon
    }

    fn extra_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![
            Arc::new(self.phase.clone()),
            Arc::new(self.intensity.clone()),
            Arc::new(self.twist.clone()),
            Arc::new(self.spread.clone()),
        ]
    }

    fn dirty_hash(&self, _node: &Node3D, _t: f64, _use_live: bool) -> Option<u64> {
        // Re-render only when software fallback runs.
        None
    }

    fn render_surface(&self, _node: &Node3D, canvas: &mut Canvas2D, t: f64, use_live: bool) {
        // Clean analytical Canvas2D gradient fallback matching TS `renderFallback2D`.
        canvas.clear(Color::TRANSPARENT);
        let w = canvas.width();
        let h = canvas.height();
        let st = self.state.read();
        let mode = st.mode;
        let primary = st.primary_color;
        let secondary = st.secondary_color;
        let accent = st.accent_color;
        let speed = st.speed;
        drop(st);

        let phase_val = (Self::eval_f64(&self.phase, t, use_live) + t * speed) as f32;
        let intensity = clamp(Self::eval_f64(&self.intensity, t, use_live), 0.0, 3.0) as f32;
        let twist = clamp(Self::eval_f64(&self.twist, t, use_live), 0.1, 4.0) as f32;
        let spread = clamp(Self::eval_f64(&self.spread, t, use_live), 0.2, 3.0) as f32;
        if intensity <= 1e-4 {
            return;
        }

        let min_dim = w.min(h);
        let cx = w * 0.5;
        let cy = h * 0.5;

        match mode {
            LightRibbonMode::Flare => {
                let r_outer = (min_dim * 0.62 * spread).max(20.0);
                canvas.fill_radial_gradient_circle(
                    cx,
                    cy,
                    r_outer,
                    &[
                        (0.0, accent.with_alpha((0.88 * intensity).clamp(0.0, 1.0))),
                        (0.28, primary.with_alpha((0.62 * intensity).clamp(0.0, 1.0))),
                        (0.64, secondary.with_alpha((0.36 * intensity).clamp(0.0, 1.0))),
                        (1.0, secondary.with_alpha(0.0)),
                    ],
                );
                let streak_h = (min_dim * 0.08 * spread).max(4.0);
                canvas.fill_linear_gradient_rect(
                    0.0,
                    cy - streak_h * 0.5,
                    w,
                    streak_h,
                    0.0,
                    0.0,
                    cy,
                    w,
                    cy,
                    &[
                        (0.0, primary.with_alpha(0.0)),
                        (0.35, primary.with_alpha((0.26 * intensity).clamp(0.0, 0.8))),
                        (0.5, accent.with_alpha((0.55 * intensity).clamp(0.0, 0.95))),
                        (0.65, primary.with_alpha((0.26 * intensity).clamp(0.0, 0.8))),
                        (1.0, primary.with_alpha(0.0)),
                    ],
                );
            }
            LightRibbonMode::Aurora => {
                let lobes = [
                    (
                        cx - w * 0.18 + (phase_val * 0.6).sin() * w * 0.08,
                        cy + (phase_val * 0.5).cos() * h * 0.08,
                        (min_dim * 0.56 * spread).max(10.0),
                        secondary,
                        0.62_f32,
                    ),
                    (
                        cx + w * 0.12 + (phase_val * 0.72).cos() * w * 0.09,
                        cy - h * 0.06 + (phase_val * 0.45).sin() * h * 0.07,
                        (min_dim * 0.48 * spread).max(10.0),
                        primary,
                        0.54_f32,
                    ),
                    (
                        cx + (phase_val * 0.9 * twist).sin() * w * 0.14,
                        cy - h * 0.10,
                        (min_dim * 0.34 * spread).max(10.0),
                        accent,
                        0.36_f32,
                    ),
                ];
                for (lx, ly, r, col, alpha) in lobes {
                    canvas.fill_radial_gradient_circle(
                        lx,
                        ly,
                        r,
                        &[
                            (0.0, col.with_alpha((alpha * intensity).clamp(0.0, 1.0))),
                            (1.0, col.with_alpha(0.0)),
                        ],
                    );
                }
            }
            LightRibbonMode::Silk => {
                let layers = [
                    (0.06_f32, 0.14_f32, min_dim * 0.26 * spread, secondary, 0.52_f32, 0.0_f32),
                    (0.0, 0.11, min_dim * 0.12 * spread, primary, 0.74, 1.1),
                    (-0.02, 0.09, (min_dim * 0.024 * spread).max(2.0), accent, 0.86, 2.1),
                ];
                for (y_off, amp, lw, col, alpha, p_off) in layers {
                    let steps = 28usize;
                    let mut pts = Vec::with_capacity(steps + 1);
                    for i in 0..=steps {
                        let u = i as f32 / steps as f32;
                        let px = u * w;
                        let diag_y = h * (0.72 - u * 0.44 + y_off);
                        let wave = (u * std::f32::consts::TAU * (0.75 + 0.25 * twist)
                            + phase_val
                            + p_off)
                            .sin()
                            * h
                            * amp;
                        pts.push((px, diag_y + wave));
                    }
                    canvas.draw_polyline(
                        &pts,
                        lw.max(1.5),
                        col.with_alpha((alpha * intensity).clamp(0.0, 1.0)),
                        false,
                        true,
                    );
                }
            }
        }
    }

    fn pack_light_ribbon(
        &self,
        node: &Node3D,
        mvp: &Mat4,
        opacity: f32,
        emissive_gain: f32,
        t: f64,
        frame_idx: u32,
        use_live: bool,
    ) -> Option<[f32; LIGHT_RIBBON_UNIFORM_FLOATS]> {
        let w = Self::eval_f64(&node.width, t, use_live).max(2.0);
        let h = Self::eval_f64(&node.height, t, use_live).max(2.0);
        let half_w = (w * 0.5) as f32;
        let half_h = (h * 0.5) as f32;

        let st = self.state.read();
        let mode_idx = st.mode.index() as f32;
        let speed = if st.speed.is_finite() { st.speed as f32 } else { 0.45 };
        let p_lin = st.primary_color.to_linear_rgb();
        let s_lin = st.secondary_color.to_linear_rgb();
        let a_lin = st.accent_color.to_linear_rgb();
        drop(st);

        let phase = Self::eval_f64(&self.phase, t, use_live);
        let intensity = Self::eval_f64(&self.intensity, t, use_live).max(0.0);
        let twist = clamp(Self::eval_f64(&self.twist, t, use_live), 0.1, 4.0);
        let spread = clamp(Self::eval_f64(&self.spread, t, use_live), 0.2, 3.0);

        let mut out = [0.0_f32; LIGHT_RIBBON_UNIFORM_FLOATS];
        out[0..16].copy_from_slice(&mvp.0);

        // r0: (halfW, halfH, opacity, emissiveGain)
        out[16] = half_w;
        out[17] = half_h;
        out[18] = opacity.clamp(0.0, 1.0);
        out[19] = emissive_gain.max(0.1);

        // r1: (modeIndex, phase, intensity, twist)
        out[20] = mode_idx;
        out[21] = if phase.is_finite() { phase as f32 } else { 0.0 };
        out[22] = if intensity.is_finite() { intensity as f32 } else { 1.0 };
        out[23] = if twist.is_finite() { twist as f32 } else { 1.0 };

        // r2: (spread, time, speed, frameIndex)
        out[24] = if spread.is_finite() { spread as f32 } else { 1.0 };
        out[25] = if t.is_finite() { t as f32 } else { 0.0 };
        out[26] = speed;
        out[27] = frame_idx as f32;

        // primaryLin: (r, g, b, aspect)
        out[28] = p_lin[0];
        out[29] = p_lin[1];
        out[30] = p_lin[2];
        out[31] = (w / h.max(1.0)) as f32;

        // secondaryLin: (r, g, b, 0)
        out[32] = s_lin[0];
        out[33] = s_lin[1];
        out[34] = s_lin[2];
        out[35] = 0.0;

        // accentLin: (r, g, b, 0)
        out[36] = a_lin[0];
        out[37] = a_lin[1];
        out[38] = a_lin[2];
        out[39] = 0.0;

        Some(out)
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

struct SharedRibbonContent(Arc<LightRibbonContent>);

impl NodeContent for SharedRibbonContent {
    fn kind_name(&self) -> &'static str {
        self.0.kind_name()
    }
    fn special_gpu(&self) -> SpecialGpuKind {
        self.0.special_gpu()
    }
    fn extra_props(&self) -> Vec<Arc<dyn AnyProp>> {
        self.0.extra_props()
    }
    fn dirty_hash(&self, node: &Node3D, t: f64, use_live: bool) -> Option<u64> {
        self.0.dirty_hash(node, t, use_live)
    }
    fn render_surface(&self, node: &Node3D, canvas: &mut Canvas2D, t: f64, use_live: bool) {
        self.0.render_surface(node, canvas, t, use_live);
    }
    fn pack_light_ribbon(
        &self,
        node: &Node3D,
        mvp: &Mat4,
        opacity: f32,
        emissive_gain: f32,
        t: f64,
        frame_idx: u32,
        use_live: bool,
    ) -> Option<[f32; 40]> {
        self.0
            .pack_light_ribbon(node, mvp, opacity, emissive_gain, t, frame_idx, use_live)
    }
    fn as_any(&self) -> &dyn Any {
        self.0.as_any()
    }
}

/// Analytical light ribbon, studio flare, and aurora volumetric backdrop handle.
#[derive(Clone)]
pub struct LightRibbon3D {
    node: Node3D,
    content: Arc<LightRibbonContent>,
    pub phase: Prop<f64>,
    pub intensity: Prop<f64>,
    pub twist: Prop<f64>,
    pub spread: Prop<f64>,
}

impl Deref for LightRibbon3D {
    type Target = Node3D;
    #[inline]
    fn deref(&self) -> &Self::Target {
        &self.node
    }
}

impl IntoNode for LightRibbon3D {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node
    }
}

impl IntoNode for &LightRibbon3D {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node.clone()
    }
}

impl LightRibbon3D {
    pub fn new(opts: LightRibbon3DOptions) -> Self {
        let phase = Prop::new(if opts.phase.is_finite() { opts.phase } else { 0.0 });
        let intensity = Prop::new(opts.intensity.max(0.0));
        let twist = Prop::new(clamp(opts.twist, 0.1, 4.0));
        let spread = Prop::new(clamp(opts.spread, 0.2, 3.0));

        let content = Arc::new(LightRibbonContent {
            state: RwLock::new(LightRibbonState {
                mode: opts.mode,
                primary_color: opts.primary_color,
                secondary_color: opts.secondary_color,
                accent_color: opts.accent_color,
                speed: if opts.speed.is_finite() { opts.speed } else { 0.45 },
            }),
            phase: phase.clone(),
            intensity: intensity.clone(),
            twist: twist.clone(),
            spread: spread.clone(),
        });

        let node = Node3D::new(SharedRibbonContent(Arc::clone(&content)))
            .size(opts.width, opts.height)
            .cast_shadow(false)
            .dpr(1.0);

        Self {
            node,
            content,
            phase,
            intensity,
            twist,
            spread,
        }
    }

    pub fn mode(mode: LightRibbonMode) -> Self {
        Self::new(LightRibbon3DOptions {
            mode,
            ..Default::default()
        })
    }

    pub fn pack_uniforms(
        &self,
        mvp: &Mat4,
        opacity: f32,
        emissive_gain: f32,
        t: f64,
        frame_idx: u32,
        use_live: bool,
    ) -> [f32; LIGHT_RIBBON_UNIFORM_FLOATS] {
        self.content
            .pack_light_ribbon(&self.node, mvp, opacity, emissive_gain, t, frame_idx, use_live)
            .expect("LightRibbonContent always returns 40-float uniform array")
    }

    // --- Fluent builder methods ---

    pub fn pos(self, x: f64, y: f64, z: f64) -> Self {
        let _ = self.node.clone().pos(x, y, z);
        self
    }

    pub fn rot(self, rx: f64, ry: f64, rz: f64) -> Self {
        let _ = self.node.clone().rot(rx, ry, rz);
        self
    }

    pub fn size(self, w: f64, h: f64) -> Self {
        let _ = self.node.clone().size(w, h);
        self
    }

    pub fn hidden(self) -> Self {
        let _ = self.node.clone().hidden();
        self
    }

    pub fn opacity(self, v: f64) -> Self {
        let _ = self.node.clone().opacity(v);
        self
    }

    pub fn emissive(self, v: f64) -> Self {
        let _ = self.node.clone().emissive(v);
        self
    }

    pub fn bloom_boost(self, v: f64) -> Self {
        let _ = self.node.clone().bloom_boost(v);
        self
    }

    pub fn render_order(self, order: i32) -> Self {
        let _ = self.node.clone().render_order(order);
        self
    }

    pub fn oled(self, intensity: f32, pitch: f32) -> Self {
        let _ = self.node.clone().oled(intensity, pitch);
        self
    }

    pub fn cast_shadow(self, cast: bool) -> Self {
        let _ = self.node.clone().cast_shadow(cast);
        self
    }

    pub fn dpr(self, dpr: f32) -> Self {
        let _ = self.node.clone().dpr(dpr);
        self
    }

    pub fn id(self, id: impl Into<String>) -> Self {
        let _ = self.node.clone().id(id);
        self
    }

    pub fn set_mode(self, mode: LightRibbonMode) -> Self {
        self.content.state.write().mode = mode;
        self
    }

    pub fn primary_color(self, color: impl Into<Color>) -> Self {
        self.content.state.write().primary_color = color.into();
        self
    }

    pub fn secondary_color(self, color: impl Into<Color>) -> Self {
        self.content.state.write().secondary_color = color.into();
        self
    }

    pub fn accent_color(self, color: impl Into<Color>) -> Self {
        self.content.state.write().accent_color = color.into();
        self
    }

    pub fn speed(self, speed: f64) -> Self {
        self.content.state.write().speed = if speed.is_finite() { speed } else { 0.45 };
        self
    }

    pub fn phase_val(self, phase: f64) -> Self {
        self.phase.set_initial(if phase.is_finite() { phase } else { 0.0 });
        self
    }

    pub fn intensity_val(self, intensity: f64) -> Self {
        self.intensity.set_initial(intensity.max(0.0));
        self
    }

    pub fn twist_val(self, twist: f64) -> Self {
        self.twist.set_initial(clamp(twist, 0.1, 4.0));
        self
    }

    pub fn spread_val(self, spread: f64) -> Self {
        self.spread.set_initial(clamp(spread, 0.2, 3.0));
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uniform_layout_and_modes() {
        assert_eq!(LIGHT_RIBBON_UNIFORM_FLOATS, 40);
        assert_eq!(LIGHT_RIBBON_UNIFORM_BYTES, 160);
        assert_eq!(LightRibbonMode::Silk.index(), 0);
        assert_eq!(LightRibbonMode::Flare.index(), 1);
        assert_eq!(LightRibbonMode::Aurora.index(), 2);

        let r = LightRibbon3D::mode(LightRibbonMode::Aurora)
            .size(1920.0, 1080.0)
            .phase_val(1.25)
            .intensity_val(1.6)
            .twist_val(2.0)
            .spread_val(1.5)
            .speed(0.6)
            .id("aurora-bg");

        let mvp = Mat4::identity();
        let u = r.pack_uniforms(&mvp, 0.85, 1.4, 3.0, 99, false);
        assert_eq!(u.len(), 40);
        assert!((u[16] - 960.0).abs() < 1e-4);
        assert!((u[17] - 540.0).abs() < 1e-4);
        assert!((u[18] - 0.85).abs() < 1e-5);
        assert!((u[19] - 1.4).abs() < 1e-5);
        assert!((u[20] - 2.0).abs() < 1e-5); // Aurora mode
        assert!((u[21] - 1.25).abs() < 1e-5);
        assert!((u[22] - 1.6).abs() < 1e-5);
        assert!((u[23] - 2.0).abs() < 1e-5);
        assert!((u[24] - 1.5).abs() < 1e-5);
        assert!((u[25] - 3.0).abs() < 1e-5);
        assert!((u[26] - 0.6).abs() < 1e-5);
        assert!((u[27] - 99.0).abs() < 1e-5);
        assert!((u[31] - (16.0 / 9.0)).abs() < 1e-4);

        // Smoke test fallback rendering across all 3 modes
        for m in [
            LightRibbonMode::Silk,
            LightRibbonMode::Flare,
            LightRibbonMode::Aurora,
        ] {
            let rib = LightRibbon3D::mode(m).size(160.0, 90.0);
            let mut c = Canvas2D::new(160.0, 90.0, 1.0);
            rib.content().render_surface(&rib, &mut c, 0.5, false);
        }
    }
}
