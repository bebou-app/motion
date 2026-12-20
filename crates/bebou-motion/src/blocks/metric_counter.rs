//! High-taste Vercel / Stripe / Apple Bento rolling tabular-nums metric card.

use std::any::Any;
use std::ops::Deref;
use std::sync::Arc;

use parking_lot::RwLock;

use crate::canvas::{Canvas2D, FontFamily, FontStyle, TextAlign, TextBaseline};
use crate::math::{Color, fnv1a64};
use crate::reactive::{Action, AnyProp, Prop};
use crate::stage::{GlassOptions, IntoNode, Node3D, NodeContent};
use crate::units::Tween;

/// Theme polarity for [`MetricCounter`].
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Hash)]
pub enum MetricCounterTheme {
    #[default]
    Dark,
    Light,
}

#[derive(Clone, Debug)]
struct MetricCounterState {
    initial_from: f64,
    target_to: f64,
    decimals: usize,
    prefix: String,
    suffix: String,
    kicker: Option<String>,
    label: Option<String>,
    compare_from: Option<String>,
    theme: MetricCounterTheme,
    accent: Color,
    radius: f32,
}

fn format_metric(v: f64, decimals: usize) -> String {
    let safe = if v.is_finite() { v } else { 0.0 };
    format!("{safe:.decimals$}")
}

struct MetricCounterContent {
    state: Arc<RwLock<MetricCounterState>>,
    value: Prop<f64>,
}

impl NodeContent for MetricCounterContent {
    fn kind_name(&self) -> &'static str {
        "metricCounter"
    }

    fn extra_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![Arc::new(self.value.clone())]
    }

    fn dirty_hash(&self, node: &Node3D, t: f64, _use_live: bool) -> Option<u64> {
        let w = node.width.at(t).round() as i32;
        let h = node.height.at(t).round() as i32;
        let st = self.state.read();
        let formatted = format_metric(self.value.at(t), st.decimals);
        let sig = format!(
            "metric:{w}x{h}:{formatted}::{}::{}::{:?}::{:?}::{:?}::{:?}::{:?}::{}",
            st.prefix,
            st.suffix,
            st.kicker,
            st.label,
            st.compare_from,
            st.theme,
            st.accent,
            st.radius
        );
        Some(fnv1a64(sig.as_bytes()))
    }

    fn render_surface(&self, _node: &Node3D, canvas: &mut Canvas2D, t: f64, _use_live: bool) {
        let st = self.state.read().clone();
        let w = canvas.width();
        let h = canvas.height();
        let is_dark = st.theme == MetricCounterTheme::Dark;
        let r = st.radius;
        let pad = (w.min(h) * 0.13).round();

        let bg = if is_dark {
            Color::from_hex("#18181B")
        } else {
            Color::WHITE
        };
        let border = if is_dark {
            Color::rgba(255, 255, 255, 0.14)
        } else {
            Color::rgba(24, 24, 27, 0.12)
        };
        let ink = if is_dark {
            Color::WHITE
        } else {
            Color::from_hex("#18181B")
        };
        let muted = if is_dark {
            Color::rgba(244, 244, 245, 0.58)
        } else {
            Color::from_hex("#52525B")
        };

        let num_text = format_metric(self.value.at(t), st.decimals);

        canvas.save();
        canvas.clip_rounded_rect(0.5, 0.5, w - 1.0, h - 1.0, r);
        canvas.fill_rounded_rect(0.5, 0.5, w - 1.0, h - 1.0, r, bg);

        if is_dark {
            canvas.fill_rect(0.0, 0.0, w, 1.5, Color::rgba(255, 255, 255, 0.08));
        }

        // Top metadata row: kicker (left) + optional strikethrough compare_from badge (right)
        let top_y = pad + 8.0;

        if let Some(kicker) = &st.kicker {
            let k_style = FontStyle {
                family: FontFamily::Sans,
                size: 15.0,
                weight: 700,
                italic: false,
                letter_spacing: 15.0 * 0.16,
            };
            canvas.draw_text(
                &kicker.to_uppercase(),
                pad,
                top_y,
                &k_style,
                st.accent,
                TextAlign::Left,
                TextBaseline::Middle,
            );
        }

        if let Some(compare) = &st.compare_from {
            let c_style = FontStyle::sans(15.0, 600);
            let c_text_w = canvas.measure_text(compare, &c_style).0;
            let pill_pad_x = 12.0;
            let pill_h = 28.0;
            let pill_w = c_text_w + pill_pad_x * 2.0;
            let pill_x = w - pad - pill_w;
            let pill_y = top_y - pill_h * 0.5;

            canvas.fill_rounded_rect(
                pill_x,
                pill_y,
                pill_w,
                pill_h,
                pill_h * 0.5,
                if is_dark {
                    Color::rgba(255, 255, 255, 0.07)
                } else {
                    Color::from_hex("#F5F5F7")
                },
            );
            canvas.draw_text(
                compare,
                pill_x + pill_w * 0.5,
                top_y + 0.5,
                &c_style,
                muted,
                TextAlign::Center,
                TextBaseline::Middle,
            );
            canvas.draw_line(
                pill_x + pill_pad_x - 2.0,
                top_y + 0.5,
                pill_x + pill_w - pill_pad_x + 2.0,
                top_y + 0.5,
                1.5,
                if is_dark {
                    Color::rgba(244, 244, 245, 0.55)
                } else {
                    Color::rgba(82, 82, 91, 0.58)
                },
            );
        }

        // Center hero rolling tabular-nums readout
        let num_fs = (h * 0.34).round().min(104.0);
        let aff_fs = (num_fs * 0.54).round();
        let metric_y = h * 0.53;

        let num_style = FontStyle::display(num_fs, 800);
        let aff_style = FontStyle::display(aff_fs, 700);
        let digit_cell_w = canvas.measure_text("0", &num_style).0.max(num_fs * 0.58);
        let dot_cell_w = canvas.measure_text(".", &num_style).0.max(num_fs * 0.28);

        let mut cursor_x = pad;

        if !st.prefix.is_empty() {
            canvas.draw_text(
                &st.prefix,
                cursor_x,
                metric_y + num_fs * 0.06,
                &aff_style,
                st.accent,
                TextAlign::Left,
                TextBaseline::Middle,
            );
            cursor_x += canvas.measure_text(&st.prefix, &aff_style).0 + 4.0;
        }

        let mut buf = [0_u8; 4];
        for ch in num_text.chars() {
            let s = ch.encode_utf8(&mut buf);
            let cell_w = if ch.is_ascii_digit() {
                digit_cell_w
            } else if ch == '.' {
                dot_cell_w
            } else {
                canvas.measure_text(s, &num_style).0
            };
            canvas.draw_text(
                s,
                cursor_x + cell_w * 0.5,
                metric_y,
                &num_style,
                ink,
                TextAlign::Center,
                TextBaseline::Middle,
            );
            cursor_x += cell_w;
        }

        if !st.suffix.is_empty() {
            canvas.draw_text(
                &st.suffix,
                cursor_x + 6.0,
                metric_y + num_fs * 0.12,
                &aff_style,
                st.accent,
                TextAlign::Left,
                TextBaseline::Middle,
            );
        }

        if let Some(label) = &st.label {
            let l_style = FontStyle::sans(20.0, 500);
            canvas.save();
            canvas.clip_rect(pad, h - pad - 24.0, w - pad * 2.0, 36.0);
            canvas.draw_text(
                label,
                pad,
                h - pad - 4.0,
                &l_style,
                muted,
                TextAlign::Left,
                TextBaseline::Middle,
            );
            canvas.restore();
        }

        canvas.restore();

        // Crisp 1px outer border
        canvas.stroke_rounded_rect(0.5, 0.5, w - 1.0, h - 1.0, r, 1.0, border);
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// Handle to a rolling tabular-nums metric counter Bento card.
#[derive(Clone)]
pub struct MetricCounter {
    node: Node3D,
    state: Arc<RwLock<MetricCounterState>>,
    pub value: Prop<f64>,
}

impl Deref for MetricCounter {
    type Target = Node3D;

    #[inline]
    fn deref(&self) -> &Self::Target {
        &self.node
    }
}

impl IntoNode for MetricCounter {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node
    }
}

impl IntoNode for &MetricCounter {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node.clone()
    }
}

impl MetricCounter {
    pub fn new(from: f64, to: f64) -> Self {
        let state = Arc::new(RwLock::new(MetricCounterState {
            initial_from: from,
            target_to: to,
            decimals: 0,
            prefix: String::new(),
            suffix: String::new(),
            kicker: None,
            label: None,
            compare_from: None,
            theme: MetricCounterTheme::Dark,
            accent: Color::from_hex("#FFD23F"),
            radius: 24.0,
        }));
        let value = Prop::new(from);
        let node = Node3D::new(MetricCounterContent {
            state: Arc::clone(&state),
            value: value.clone(),
        })
        .size(620.0, 300.0)
        .cast_shadow(true)
        .dpr(2.0);
        Self { node, state, value }
    }

    pub fn decimals(self, decimals: usize) -> Self {
        self.state.write().decimals = decimals;
        self
    }

    pub fn prefix(self, prefix: impl Into<String>) -> Self {
        self.state.write().prefix = prefix.into();
        self
    }

    pub fn suffix(self, suffix: impl Into<String>) -> Self {
        self.state.write().suffix = suffix.into();
        self
    }

    pub fn kicker(self, kicker: impl Into<String>) -> Self {
        self.state.write().kicker = Some(kicker.into());
        self
    }

    pub fn label(self, label: impl Into<String>) -> Self {
        self.state.write().label = Some(label.into());
        self
    }

    pub fn compare_from(self, compare: impl Into<String>) -> Self {
        self.state.write().compare_from = Some(compare.into());
        self
    }

    pub fn theme(self, theme: MetricCounterTheme) -> Self {
        self.state.write().theme = theme;
        self
    }

    pub fn accent(self, color: impl Into<Color>) -> Self {
        self.state.write().accent = color.into();
        self
    }

    pub fn radius(self, radius: f32) -> Self {
        self.state.write().radius = radius.max(0.0);
        self
    }

    /// Formats a value using this counter's decimal precision.
    pub fn format_value(&self, v: f64) -> String {
        format_metric(v, self.state.read().decimals)
    }

    /// Animates `value` smoothly from `from` to `to`.
    pub fn count(&self, from: f64, to: f64, tween: impl Into<Tween>) -> Action {
        self.value.from_to(from, to, tween)
    }

    /// Animates `value` from the constructor's initial `from` to `to`.
    pub fn count_default(&self, tween: impl Into<Tween>) -> Action {
        let (from, to) = {
            let st = self.state.read();
            (st.initial_from, st.target_to)
        };
        self.value.from_to(from, to, tween)
    }

    // --- Fluent Node3D forwarding builders ---

    pub fn id(self, id: impl Into<String>) -> Self {
        Self {
            node: self.node.id(id),
            state: self.state,
            value: self.value,
        }
    }

    pub fn pos(self, x: f64, y: f64, z: f64) -> Self {
        Self {
            node: self.node.pos(x, y, z),
            state: self.state,
            value: self.value,
        }
    }

    pub fn rot(self, rx: f64, ry: f64, rz: f64) -> Self {
        Self {
            node: self.node.rot(rx, ry, rz),
            state: self.state,
            value: self.value,
        }
    }

    pub fn size(self, width: f64, height: f64) -> Self {
        Self {
            node: self.node.size(width, height),
            state: self.state,
            value: self.value,
        }
    }

    pub fn hidden(self) -> Self {
        Self {
            node: self.node.hidden(),
            state: self.state,
            value: self.value,
        }
    }

    pub fn opacity(self, opacity: f64) -> Self {
        Self {
            node: self.node.opacity(opacity),
            state: self.state,
            value: self.value,
        }
    }

    pub fn emissive(self, emissive: f64) -> Self {
        Self {
            node: self.node.emissive(emissive),
            state: self.state,
            value: self.value,
        }
    }

    pub fn bloom_boost(self, boost: f64) -> Self {
        Self {
            node: self.node.bloom_boost(boost),
            state: self.state,
            value: self.value,
        }
    }

    pub fn render_order(self, order: i32) -> Self {
        Self {
            node: self.node.render_order(order),
            state: self.state,
            value: self.value,
        }
    }

    pub fn oled(self, intensity: f32, pitch: f32) -> Self {
        Self {
            node: self.node.oled(intensity, pitch),
            state: self.state,
            value: self.value,
        }
    }

    pub fn cast_shadow(self, cast: bool) -> Self {
        Self {
            node: self.node.cast_shadow(cast),
            state: self.state,
            value: self.value,
        }
    }

    pub fn dpr(self, dpr: f32) -> Self {
        Self {
            node: self.node.dpr(dpr),
            state: self.state,
            value: self.value,
        }
    }

    pub fn stylize(self, stylize: bool) -> Self {
        Self {
            node: self.node.stylize(stylize),
            state: self.state,
            value: self.value,
        }
    }

    pub fn glass(self, opts: GlassOptions) -> Self {
        Self {
            node: self.node.glass(opts),
            state: self.state,
            value: self.value,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::stage::Stage;

    #[test]
    fn formats_and_counts_linearly() {
        let mut stage = Stage::new();
        let mc = stage.add(
            MetricCounter::new(0.0, 120.0)
                .decimals(1)
                .prefix("$")
                .suffix(" KB")
                .kicker("PAYLOAD")
                .compare_from("18.4 MB MP4")
                .label("Interactive WebGPU scene"),
        );
        assert_eq!(mc.format_value(42.34), "42.3");
        assert_eq!(mc.format_value(f64::NAN), "0.0");

        stage.act(|a| {
            a.run(mc.count(10.0, 110.0, Tween::dur(1.0).linear()));
        });
        stage.seek(0.5);
        assert!((mc.value.value() - 60.0).abs() < 1e-6);
    }

    #[test]
    fn renders_dark_and_light_metric_cards() {
        for theme in [MetricCounterTheme::Dark, MetricCounterTheme::Light] {
            let mc = MetricCounter::new(0.0, 99.5)
                .theme(theme)
                .decimals(1)
                .prefix("$")
                .suffix("ms")
                .kicker("FRAME TIME")
                .compare_from("16.6 ms")
                .label("Native Metal backend");
            let mut canvas = Canvas2D::new(620.0, 300.0, 1.0);
            mc.content()
                .render_surface(&mc, &mut canvas, 0.0, false);
            assert!(canvas.as_premul_rgba().iter().any(|&b| b > 0));
        }
    }
}
