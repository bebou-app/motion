//! 3D-transformable dual-face UI card with localized RGB chromatic + Bayer dot-matrix dither wave.

use std::any::Any;
use std::ops::Deref;
use std::sync::Arc;

use parking_lot::RwLock;

use crate::canvas::Canvas2D;
use crate::math::{Color, Mat4, clamp, fnv1a64};
use crate::reactive::{Action, AnyProp, Prop};
use crate::stage::{IntoNode, Node3D, NodeContent, SpecialGpuKind};
use crate::ui::{UiNode, render_ui_tree};
use crate::units::Tween;

/// 52 floats = 208 bytes (1x mat4x4 + 9x vec4, strictly 16-byte aligned).
pub const DITHER_WAVE_UNIFORM_FLOATS: usize = 52;
pub const DITHER_WAVE_UNIFORM_BYTES: usize = DITHER_WAVE_UNIFORM_FLOATS * 4;

/// Named 5-stop iridescent wave palette preset or custom 5-stop palette.
#[derive(Clone, Debug, PartialEq)]
pub enum DitherWavePalette {
    Iridescent,
    Bebou,
    Cobalt,
    Nothing,
    Custom([Color; 5]),
}

impl DitherWavePalette {
    pub fn resolve(&self) -> [Color; 5] {
        match self {
            Self::Iridescent => [
                Color::from_hex("#7C3AED"),
                Color::from_hex("#EC4899"),
                Color::from_hex("#F97316"),
                Color::from_hex("#FACC15"),
                Color::from_hex("#22D3EE"),
            ],
            Self::Bebou => [
                Color::from_hex("#A78BFA"),
                Color::from_hex("#EC4899"),
                Color::from_hex("#FFD23F"),
                Color::from_hex("#FB923C"),
                Color::from_hex("#38BDF8"),
            ],
            Self::Cobalt => [
                Color::from_hex("#1E3A8A"),
                Color::from_hex("#2563EB"),
                Color::from_hex("#38BDF8"),
                Color::from_hex("#A5F3FC"),
                Color::from_hex("#818CF8"),
            ],
            Self::Nothing => [
                Color::from_hex("#D71921"),
                Color::from_hex("#EF4444"),
                Color::from_hex("#FFFFFF"),
                Color::from_hex("#A1A1AA"),
                Color::from_hex("#F97316"),
            ],
            Self::Custom(stops) => *stops,
        }
    }
}

/// Wave sweep origin preset or normalized `(u, v)` point.
#[derive(Copy, Clone, Debug, PartialEq)]
pub enum DitherWaveOrigin {
    Bottom,
    Top,
    Left,
    Right,
    Center,
    Custom(f32, f32),
}

impl DitherWaveOrigin {
    /// Resolves to `(origin_x, origin_y, origin_mode)` matching `dither_wave_card.wgsl`.
    pub fn resolve(self) -> (f32, f32, f32) {
        match self {
            Self::Bottom => (0.5, 1.05, 0.0),
            Self::Top => (0.5, -0.05, 1.0),
            Self::Left => (-0.05, 0.5, 2.0),
            Self::Right => (1.05, 0.5, 3.0),
            Self::Center => (0.5, 0.5, 4.0),
            Self::Custom(x, y) => (
                if x.is_finite() { x } else { 0.5 },
                if y.is_finite() { y } else { 1.05 },
                4.0,
            ),
        }
    }
}

/// Which face of a [`DitherWaveCard`] is active.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum DitherFace {
    Before,
    After,
}

/// Modulo-2 ping-pong wave phase resolution.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct DitherWavePhaseState {
    pub cur_face: DitherFace,
    pub next_face: DitherFace,
    pub frac: f64,
    pub at_rest: bool,
    pub rest_face: DitherFace,
}

/// Resolves modulo-2 ping-pong wave phase so `0 -> 1` sweeps `before -> after`
/// and `1 -> 2` sweeps `after -> before` cleanly with zero-artifact rest states.
pub fn resolve_dither_wave_phase(raw_progress: f64) -> DitherWavePhaseState {
    let safe = if raw_progress.is_finite() {
        raw_progress.max(0.0)
    } else {
        0.0
    };
    let phase2 = safe - (safe * 0.5).floor() * 2.0;
    if phase2 <= 0.001 || phase2 >= 1.999 {
        return DitherWavePhaseState {
            cur_face: DitherFace::Before,
            next_face: DitherFace::After,
            frac: 0.0,
            at_rest: true,
            rest_face: DitherFace::Before,
        };
    }
    if (phase2 - 1.0).abs() <= 0.001 {
        return DitherWavePhaseState {
            cur_face: DitherFace::After,
            next_face: DitherFace::Before,
            frac: 0.0,
            at_rest: true,
            rest_face: DitherFace::After,
        };
    }
    if phase2 < 1.0 {
        DitherWavePhaseState {
            cur_face: DitherFace::Before,
            next_face: DitherFace::After,
            frac: phase2,
            at_rest: false,
            rest_face: DitherFace::Before,
        }
    } else {
        DitherWavePhaseState {
            cur_face: DitherFace::After,
            next_face: DitherFace::Before,
            frac: phase2 - 1.0,
            at_rest: false,
            rest_face: DitherFace::After,
        }
    }
}

type FaceBuilder = dyn Fn(f64) -> UiNode + Send + Sync + 'static;

/// Static or time-varying `UiNode` face source.
#[derive(Clone)]
pub enum DitherFaceSource {
    Static(UiNode),
    Dynamic(Arc<FaceBuilder>),
}

impl DitherFaceSource {
    pub fn evaluate(&self, t: f64) -> UiNode {
        match self {
            Self::Static(node) => node.clone(),
            Self::Dynamic(f) => f(t),
        }
    }
}

impl From<UiNode> for DitherFaceSource {
    fn from(node: UiNode) -> Self {
        Self::Static(node)
    }
}

/// Construction options for [`DitherWaveCard`].
pub struct DitherWaveCardOptions {
    pub before: DitherFaceSource,
    pub after: DitherFaceSource,
    pub width: f64,
    pub height: f64,
    pub corner_radius: f64,
    pub progress: f64,
    pub wave_width: f64,
    pub dot_size: f64,
    pub chromatic: f64,
    pub rim_shimmer: f64,
    pub origin: DitherWaveOrigin,
    pub palette: DitherWavePalette,
    pub dpr: f32,
}

impl DitherWaveCardOptions {
    pub fn new(before: impl Into<DitherFaceSource>, after: impl Into<DitherFaceSource>) -> Self {
        Self {
            before: before.into(),
            after: after.into(),
            width: 480.0,
            height: 560.0,
            corner_radius: 24.0,
            progress: 0.0,
            wave_width: 0.38,
            dot_size: 4.5,
            chromatic: 1.0,
            rim_shimmer: 1.0,
            origin: DitherWaveOrigin::Bottom,
            palette: DitherWavePalette::Iridescent,
            dpr: 2.0,
        }
    }
}

struct DitherWaveState {
    before: DitherFaceSource,
    after: DitherFaceSource,
    corner_radius: f64,
    origin: DitherWaveOrigin,
    palette: DitherWavePalette,
}

/// Internal `NodeContent` implementation for [`DitherWaveCard`].
pub struct DitherWaveContent {
    state: RwLock<DitherWaveState>,
    progress: Prop<f64>,
    wave_width: Prop<f64>,
    dot_size: Prop<f64>,
    chromatic: Prop<f64>,
    rim_shimmer: Prop<f64>,
}

impl DitherWaveContent {
    fn eval_f64(prop: &Prop<f64>, t: f64, use_live: bool) -> f64 {
        if use_live { prop.value() } else { prop.at(t) }
    }

    fn face_hash(&self, node: &Node3D, is_after: bool, t: f64, use_live: bool) -> u64 {
        let ui = {
            let st = self.state.read();
            if is_after {
                st.after.evaluate(t)
            } else {
                st.before.evaluate(t)
            }
        };
        let w = Self::eval_f64(&node.width, t, use_live).round().max(1.0) as u32;
        let h = Self::eval_f64(&node.height, t, use_live).round().max(1.0) as u32;
        let dpr_q = (node.dpr_value().clamp(1.0, 4.0) * 100.0).round() as u32;
        let sig = format!(
            "dw:{}:{w}x{h}@{dpr_q}:{}",
            if is_after { "a" } else { "b" },
            ui.content_hash()
        );
        fnv1a64(sig.as_bytes())
    }
}

impl NodeContent for DitherWaveContent {
    fn kind_name(&self) -> &'static str {
        "ditherWaveCard"
    }

    fn special_gpu(&self) -> SpecialGpuKind {
        SpecialGpuKind::DitherWave
    }

    fn extra_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![
            Arc::new(self.progress.clone()),
            Arc::new(self.wave_width.clone()),
            Arc::new(self.dot_size.clone()),
            Arc::new(self.chromatic.clone()),
            Arc::new(self.rim_shimmer.clone()),
        ]
    }

    fn dirty_hash(&self, node: &Node3D, t: f64, use_live: bool) -> Option<u64> {
        let (bh, ah) = self.dither_face_hashes(node, t, use_live)?;
        let prog_q = (Self::eval_f64(&self.progress, t, use_live) * 1000.0).round() as i64;
        Some(fnv1a64(format!("{bh:016x}|{ah:016x}|{prog_q}").as_bytes()))
    }

    fn dither_face_hashes(&self, node: &Node3D, t: f64, use_live: bool) -> Option<(u64, u64)> {
        Some((
            self.face_hash(node, false, t, use_live),
            self.face_hash(node, true, t, use_live),
        ))
    }

    fn render_dither_face(
        &self,
        _node: &Node3D,
        is_after: bool,
        canvas: &mut Canvas2D,
        t: f64,
        _use_live: bool,
    ) {
        canvas.clear(Color::TRANSPARENT);
        let ui = {
            let st = self.state.read();
            if is_after {
                st.after.evaluate(t)
            } else {
                st.before.evaluate(t)
            }
        };
        render_ui_tree(&ui, canvas);
    }

    fn render_surface(&self, node: &Node3D, canvas: &mut Canvas2D, t: f64, use_live: bool) {
        // Software/CPU fallback matching TS `renderFallback2D`.
        canvas.clear(Color::TRANSPARENT);
        let w = canvas.width();
        let h = canvas.height();
        let raw_prog = Self::eval_f64(&self.progress, t, use_live);
        let wave_w = clamp(Self::eval_f64(&self.wave_width, t, use_live), 0.08, 1.2) as f32;
        let dot_size = Self::eval_f64(&self.dot_size, t, use_live).max(2.0) as f32;
        let rim_shimmer = Self::eval_f64(&self.rim_shimmer, t, use_live).max(0.0) as f32;
        let node_w = Self::eval_f64(&node.width, t, use_live).max(1.0) as f32;
        let scale_ratio = w / node_w;
        let (cr, origin, pal, before_ui, after_ui) = {
            let st = self.state.read();
            (
                (st.corner_radius as f32 * scale_ratio).clamp(0.0, w.min(h) * 0.5),
                st.origin,
                st.palette.resolve(),
                st.before.evaluate(t),
                st.after.evaluate(t),
            )
        };
        let phase = resolve_dither_wave_phase(raw_prog);

        canvas.save();
        canvas.clip_rounded_rect(0.0, 0.0, w, h, cr);

        if phase.at_rest {
            let face = if phase.rest_face == DitherFace::Before {
                &before_ui
            } else {
                &after_ui
            };
            render_ui_tree(face, canvas);
            canvas.restore();
            return;
        }

        let (cur_ui, next_ui) = if phase.cur_face == DitherFace::Before {
            (&before_ui, &after_ui)
        } else {
            (&after_ui, &before_ui)
        };
        render_ui_tree(cur_ui, canvas);

        let prog = phase.frac as f32;
        let main_prog = (prog / 0.84).clamp(0.0, 1.0);
        let (ox, oy, origin_mode) = origin.resolve();
        let front = -wave_w * 0.4 + main_prog * (1.0 + wave_w * 0.8);

        // Reveal incoming face behind wave front
        canvas.save();
        if origin_mode < 0.5 {
            let y_cut = (1.0 - front).clamp(0.0, 1.0) * h;
            canvas.clip_rect(0.0, y_cut, w, h - y_cut);
        } else if origin_mode < 1.5 {
            let y_cut = front.clamp(0.0, 1.0) * h;
            canvas.clip_rect(0.0, 0.0, w, y_cut);
        } else if origin_mode < 2.5 {
            let x_cut = front.clamp(0.0, 1.0) * w;
            canvas.clip_rect(0.0, 0.0, x_cut, h);
        } else if origin_mode < 3.5 {
            let x_cut = (1.0 - front).clamp(0.0, 1.0) * w;
            canvas.clip_rect(x_cut, 0.0, w - x_cut, h);
        } else {
            let cx = ox * w;
            let cy = oy * h;
            let max_r = cx.max(w - cx).hypot(cy.max(h - cy));
            let rad = front.max(0.0) * max_r;
            let pts: Vec<(f32, f32)> = (0..32)
                .map(|i| {
                    let a = (i as f32) * std::f32::consts::TAU / 32.0;
                    (cx + a.cos() * rad, cy + a.sin() * rad)
                })
                .collect();
            canvas.clip_polygon(&pts);
        }
        render_ui_tree(next_ui, canvas);
        canvas.restore();

        // Sweeping iridescent band & dot-matrix halftone overlay
        let active_env = (prog / 0.08).clamp(0.0, 1.0) * ((1.0 - prog) / 0.14).clamp(0.0, 1.0);
        if active_env > 0.01 {
            let band_half_h = (wave_w * w.max(h) * 0.35).max(12.0);
            let is_horiz = (1.5..3.5).contains(&origin_mode);
            let (x0, y0, x1, y1) = if is_horiz {
                let bx = if origin_mode >= 2.5 {
                    (1.0 - front) * w
                } else {
                    front * w
                };
                (bx - band_half_h, 0.0, bx + band_half_h, 0.0)
            } else {
                let by = if origin_mode >= 0.5 && origin_mode < 1.5 {
                    front * h
                } else {
                    (1.0 - front) * h
                };
                (0.0, by - band_half_h, 0.0, by + band_half_h)
            };
            canvas.fill_linear_gradient_rect(
                0.0,
                0.0,
                w,
                h,
                0.0,
                x0,
                y0,
                x1,
                y1,
                &[
                    (0.0, pal[0].with_alpha(0.0)),
                    (0.25, pal[1].with_alpha(0.38 * active_env)),
                    (0.5, pal[2].with_alpha(0.52 * active_env)),
                    (0.75, pal[4].with_alpha(0.34 * active_env)),
                    (1.0, pal[4].with_alpha(0.0)),
                ],
            );

            let pitch = (dot_size * scale_ratio.max(1.0) * 1.4).max(4.0);
            let cols = (w / pitch).ceil().clamp(4.0, 96.0) as usize;
            let rows = (h / pitch).ceil().clamp(4.0, 96.0) as usize;
            let step_x = w / cols as f32;
            let step_y = h / rows as f32;
            for r in 0..rows {
                let py = (r as f32 + 0.5) * step_y;
                let v = py / h.max(1.0);
                for c in 0..cols {
                    let px = (c as f32 + 0.5) * step_x;
                    let u = px / w.max(1.0);
                    let d_val = if origin_mode < 0.5 {
                        1.0 - v
                    } else if origin_mode < 1.5 {
                        v
                    } else if origin_mode < 2.5 {
                        u
                    } else if origin_mode < 3.5 {
                        1.0 - u
                    } else {
                        (u - ox).hypot(v - oy) * 1.3
                    };
                    let dist = (d_val - front).abs() / (wave_w * 0.5).max(0.05);
                    let energy = (-dist * dist * 2.2).exp() * active_env;
                    if energy < 0.14 {
                        continue;
                    }
                    let bayer = ((((r & 1) * 2 + (c & 1)) as f32) + 0.5) / 4.0;
                    let rad = ((energy - bayer * 0.35) * step_x.min(step_y) * 0.46)
                        .clamp(0.0, step_x * 0.44);
                    if rad <= 0.4 {
                        continue;
                    }
                    let color_idx = (((u * 3.0 + (1.0 - v) * 2.0) * 5.0).floor().abs() as usize) % 5;
                    canvas.fill_circle(
                        px,
                        py,
                        rad,
                        pal[color_idx].with_alpha((energy * 0.92).clamp(0.0, 0.95)),
                    );
                }
            }
        }

        if rim_shimmer > 0.01 {
            let rim_alpha = (prog / 0.15).clamp(0.0, 1.0)
                * ((1.0 - prog) / 0.22).clamp(0.0, 1.0)
                * rim_shimmer.clamp(0.0, 1.5);
            if rim_alpha > 0.01 {
                canvas.stroke_rounded_rect(
                    2.0,
                    2.0,
                    (w - 4.0).max(1.0),
                    (h - 4.0).max(1.0),
                    (cr - 2.0).max(0.0),
                    (6.0 * scale_ratio).max(2.0),
                    pal[2].with_alpha(0.65 * rim_alpha),
                );
            }
        }

        canvas.restore();
    }

    fn pack_dither_wave(
        &self,
        node: &Node3D,
        mvp: &Mat4,
        opacity: f32,
        emissive_gain: f32,
        t: f64,
        frame_idx: u32,
        use_live: bool,
    ) -> Option<[f32; DITHER_WAVE_UNIFORM_FLOATS]> {
        let w = Self::eval_f64(&node.width, t, use_live).max(2.0);
        let h = Self::eval_f64(&node.height, t, use_live).max(2.0);
        let half_w = (w * 0.5) as f32;
        let half_h = (h * 0.5) as f32;

        let st = self.state.read();
        let corner_radius = (st.corner_radius as f32).clamp(0.0, half_w.min(half_h));
        let (ox, oy, origin_mode) = st.origin.resolve();
        let pal = st.palette.resolve();
        drop(st);

        let raw_prog = Self::eval_f64(&self.progress, t, use_live);
        let progress = if raw_prog.is_finite() {
            raw_prog.max(0.0) as f32
        } else {
            0.0
        };
        let wave_width = clamp(Self::eval_f64(&self.wave_width, t, use_live), 0.08, 1.2) as f32;
        let dot_size = Self::eval_f64(&self.dot_size, t, use_live).max(1.5) as f32;
        let chromatic = Self::eval_f64(&self.chromatic, t, use_live).max(0.0) as f32;
        let rim_shimmer = Self::eval_f64(&self.rim_shimmer, t, use_live).max(0.0) as f32;

        let mut out = [0.0_f32; DITHER_WAVE_UNIFORM_FLOATS];
        out[0..16].copy_from_slice(&mvp.0);

        // p0: (halfW, halfH, cornerRadius, opacity)
        out[16] = half_w;
        out[17] = half_h;
        out[18] = corner_radius;
        out[19] = opacity.clamp(0.0, 1.0);

        // p1: (progress, waveWidth, dotSize, chromatic)
        out[20] = progress;
        out[21] = wave_width;
        out[22] = dot_size;
        out[23] = chromatic;

        // p2: (rimShimmer, originX, originY, originMode)
        out[24] = rim_shimmer;
        out[25] = ox;
        out[26] = oy;
        out[27] = origin_mode;

        // p3: (time, emissiveGain, frameIndex, cardAspect)
        out[28] = if t.is_finite() { t as f32 } else { 0.0 };
        out[29] = emissive_gain.max(0.1);
        out[30] = frame_idx as f32;
        out[31] = (w / h.max(1.0)) as f32;

        // pal0..pal4 in Linear RGB
        for (i, c) in pal.iter().enumerate() {
            let lin = c.to_linear_rgb();
            let off = 32 + i * 4;
            out[off] = lin[0];
            out[off + 1] = lin[1];
            out[off + 2] = lin[2];
            out[off + 3] = 0.0;
        }

        Some(out)
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

struct SharedDitherContent(Arc<DitherWaveContent>);

impl NodeContent for SharedDitherContent {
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
    fn dither_face_hashes(&self, node: &Node3D, t: f64, use_live: bool) -> Option<(u64, u64)> {
        self.0.dither_face_hashes(node, t, use_live)
    }
    fn render_dither_face(
        &self,
        node: &Node3D,
        is_after: bool,
        canvas: &mut Canvas2D,
        t: f64,
        use_live: bool,
    ) {
        self.0
            .render_dither_face(node, is_after, canvas, t, use_live);
    }
    fn render_surface(&self, node: &Node3D, canvas: &mut Canvas2D, t: f64, use_live: bool) {
        self.0.render_surface(node, canvas, t, use_live);
    }
    fn pack_dither_wave(
        &self,
        node: &Node3D,
        mvp: &Mat4,
        opacity: f32,
        emissive_gain: f32,
        t: f64,
        frame_idx: u32,
        use_live: bool,
    ) -> Option<[f32; 52]> {
        self.0
            .pack_dither_wave(node, mvp, opacity, emissive_gain, t, frame_idx, use_live)
    }
    fn as_any(&self) -> &dyn Any {
        self.0.as_any()
    }
}

/// Dual-face UI card with sweeping iridescent chromatic dot-matrix dither wave shader.
#[derive(Clone)]
pub struct DitherWaveCard {
    node: Node3D,
    content: Arc<DitherWaveContent>,
    pub progress: Prop<f64>,
    pub wave_width: Prop<f64>,
    pub dot_size: Prop<f64>,
    pub chromatic: Prop<f64>,
    pub rim_shimmer: Prop<f64>,
}

impl Deref for DitherWaveCard {
    type Target = Node3D;
    #[inline]
    fn deref(&self) -> &Self::Target {
        &self.node
    }
}

impl IntoNode for DitherWaveCard {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node
    }
}

impl IntoNode for &DitherWaveCard {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node.clone()
    }
}

impl DitherWaveCard {
    pub fn new(opts: DitherWaveCardOptions) -> Self {
        let progress = Prop::new(opts.progress.max(0.0));
        let wave_width = Prop::new(clamp(opts.wave_width, 0.08, 1.2));
        let dot_size = Prop::new(opts.dot_size.max(1.5));
        let chromatic = Prop::new(opts.chromatic.max(0.0));
        let rim_shimmer = Prop::new(opts.rim_shimmer.max(0.0));

        let content = Arc::new(DitherWaveContent {
            state: RwLock::new(DitherWaveState {
                before: opts.before,
                after: opts.after,
                corner_radius: opts.corner_radius.max(0.0),
                origin: opts.origin,
                palette: opts.palette,
            }),
            progress: progress.clone(),
            wave_width: wave_width.clone(),
            dot_size: dot_size.clone(),
            chromatic: chromatic.clone(),
            rim_shimmer: rim_shimmer.clone(),
        });

        let node = Node3D::new(SharedDitherContent(Arc::clone(&content)))
            .size(opts.width, opts.height)
            .cast_shadow(true)
            .dpr(opts.dpr.clamp(1.0, 4.0));

        Self {
            node,
            content,
            progress,
            wave_width,
            dot_size,
            chromatic,
            rim_shimmer,
        }
    }

    /// Creates a `DitherWaveCard` with static `before` and `after` [`UiNode`] trees.
    pub fn from_ui(before: UiNode, after: UiNode) -> Self {
        Self::new(DitherWaveCardOptions::new(before, after))
    }

    /// Creates a `DitherWaveCard` with dynamic time-varying `Fn(f64) -> UiNode` face builders.
    pub fn from_dynamic<F1, F2>(before: F1, after: F2) -> Self
    where
        F1: Fn(f64) -> UiNode + Send + Sync + 'static,
        F2: Fn(f64) -> UiNode + Send + Sync + 'static,
    {
        Self::new(DitherWaveCardOptions::new(
            DitherFaceSource::Dynamic(Arc::new(before)),
            DitherFaceSource::Dynamic(Arc::new(after)),
        ))
    }

    /// Animates `progress` from `from` to `to` across a sweeping dither wave.
    pub fn wave(&self, from: f64, to: f64, tween: impl Into<Tween>) -> Action {
        let mut tw = tween.into();
        if tw.duration.is_none() && !tw.ease.is_spring() {
            tw = tw.duration(1.4);
        }
        self.progress.from_to(from, to, tw)
    }

    /// Animates `progress` smoothly to a target value (e.g. `1.0` then `2.0` for ping-pong loops).
    pub fn wave_to(&self, to: f64, tween: impl Into<Tween>) -> Action {
        let mut tw = tween.into();
        if tw.duration.is_none() && !tw.ease.is_spring() {
            tw = tw.duration(1.4);
        }
        self.progress.to(to, tw)
    }

    /// Packs the 52-float / 208-byte uniform array matching `dither_wave_card.wgsl`.
    #[allow(clippy::too_many_arguments)]
    pub fn pack_uniforms(
        &self,
        mvp: &Mat4,
        opacity: f32,
        emissive_gain: f32,
        t: f64,
        frame_idx: u32,
        use_live: bool,
    ) -> [f32; DITHER_WAVE_UNIFORM_FLOATS] {
        self.content
            .pack_dither_wave(&self.node, mvp, opacity, emissive_gain, t, frame_idx, use_live)
            .expect("DitherWaveContent always returns 52-float uniform array")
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
        let _ = self.node.clone().dpr(dpr.clamp(1.0, 4.0));
        self
    }

    pub fn id(self, id: impl Into<String>) -> Self {
        let _ = self.node.clone().id(id);
        self
    }

    pub fn corner_radius(self, r: f64) -> Self {
        self.content.state.write().corner_radius = r.max(0.0);
        self
    }

    pub fn origin(self, origin: DitherWaveOrigin) -> Self {
        self.content.state.write().origin = origin;
        self
    }

    pub fn palette(self, palette: DitherWavePalette) -> Self {
        self.content.state.write().palette = palette;
        self
    }

    pub fn wave_width(self, w: f64) -> Self {
        self.wave_width.set_initial(clamp(w, 0.08, 1.2));
        self
    }

    pub fn dot_size(self, s: f64) -> Self {
        self.dot_size.set_initial(s.max(1.5));
        self
    }

    pub fn chromatic(self, c: f64) -> Self {
        self.chromatic.set_initial(c.max(0.0));
        self
    }

    pub fn rim_shimmer(self, r: f64) -> Self {
        self.rim_shimmer.set_initial(r.max(0.0));
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ui::box_;

    #[test]
    fn uniform_layout_and_phase_resolution() {
        assert_eq!(DITHER_WAVE_UNIFORM_FLOATS, 52);
        assert_eq!(DITHER_WAVE_UNIFORM_BYTES, 208);

        let p0 = resolve_dither_wave_phase(0.0);
        assert!(p0.at_rest && p0.rest_face == DitherFace::Before);

        let p05 = resolve_dither_wave_phase(0.5);
        assert!(!p05.at_rest && p05.cur_face == DitherFace::Before && p05.next_face == DitherFace::After);
        assert!((p05.frac - 0.5).abs() < 1e-6);

        let p1 = resolve_dither_wave_phase(1.0);
        assert!(p1.at_rest && p1.rest_face == DitherFace::After);

        let p15 = resolve_dither_wave_phase(1.5);
        assert!(!p15.at_rest && p15.cur_face == DitherFace::After && p15.next_face == DitherFace::Before);
        assert!((p15.frac - 0.5).abs() < 1e-6);

        let p2 = resolve_dither_wave_phase(2.0);
        assert!(p2.at_rest && p2.rest_face == DitherFace::Before);
    }

    #[test]
    fn packs_all_palettes_origins_and_renders_faces() {
        let before = box_().bg(Color::from_hex("#111111"));
        let after = box_().bg(Color::from_hex("#EEEEEE"));
        let card = DitherWaveCard::from_ui(before, after)
            .size(400.0, 500.0)
            .corner_radius(32.0)
            .palette(DitherWavePalette::Nothing)
            .origin(DitherWaveOrigin::Custom(0.25, 0.75))
            .id("dw-test");

        let (h0, h1) = card.content().dither_face_hashes(&card, 0.0, false).unwrap();
        assert_ne!(h0, h1);

        let mvp = Mat4::identity();
        let u = card.pack_uniforms(&mvp, 0.9, 1.2, 2.0, 7, false);
        assert_eq!(u.len(), 52);
        assert!((u[16] - 200.0).abs() < 1e-5);
        assert!((u[17] - 250.0).abs() < 1e-5);
        assert!((u[18] - 32.0).abs() < 1e-5);
        assert!((u[19] - 0.9).abs() < 1e-5);
        assert!((u[25] - 0.25).abs() < 1e-5);
        assert!((u[26] - 0.75).abs() < 1e-5);
        assert!((u[27] - 4.0).abs() < 1e-5); // Custom -> mode 4
        assert!((u[30] - 7.0).abs() < 1e-5);
        assert!((u[31] - 0.8).abs() < 1e-5); // 400 / 500

        // Ensure fallback & face rendering work without panicking
        let mut c = Canvas2D::new(200.0, 250.0, 1.0);
        card.content().render_dither_face(&card, false, &mut c, 0.0, false);
        card.content().render_dither_face(&card, true, &mut c, 0.0, false);
        card.progress.set_initial(0.5);
        card.content().render_surface(&card, &mut c, 0.0, false);
    }
}
