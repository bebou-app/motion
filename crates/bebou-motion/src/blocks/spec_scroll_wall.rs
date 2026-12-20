//! Iconic fast-scrolling spec wall from Apple *Don't Blink*.

use std::any::Any;
use std::ops::Deref;
use std::sync::Arc;

use parking_lot::RwLock;

use crate::canvas::{Canvas2D, FontFamily, FontStyle, TextAlign, TextBaseline};
use crate::math::{Color, Ease, fnv1a64, lerp};
use crate::reactive::{Action, AnyProp, Prop, action_chain};
use crate::stage::{GlassOptions, IntoNode, Node3D, NodeContent};
use crate::units::Tween;

/// Theme polarity for [`SpecScrollWall`].
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Hash)]
pub enum SpecScrollTheme {
    #[default]
    Dark,
    Light,
}

#[derive(Clone, Debug)]
struct SpecScrollWallState {
    lines: Vec<String>,
    theme: SpecScrollTheme,
    highlight_index: Option<usize>,
    accent: Color,
    font_size: f32,
    line_height: f32,
}

struct SpecScrollWallContent {
    state: Arc<RwLock<SpecScrollWallState>>,
    progress: Prop<f64>,
}

impl NodeContent for SpecScrollWallContent {
    fn kind_name(&self) -> &'static str {
        "specScrollWall"
    }

    fn extra_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![Arc::new(self.progress.clone())]
    }

    fn dirty_hash(&self, node: &Node3D, t: f64, _use_live: bool) -> Option<u64> {
        let w = node.width.at(t).round() as i32;
        let h = node.height.at(t).round() as i32;
        let q_prog = (self.progress.at(t).clamp(0.0, 1.0) * 1000.0).round() as i32;
        let st = self.state.read();
        let sig = format!(
            "specwall:{w}x{h}:{q_prog}:{:?}:{:?}:{:?}:{}:{}:{}",
            st.theme,
            st.highlight_index,
            st.accent,
            st.font_size,
            st.line_height,
            st.lines.join("\n")
        );
        Some(fnv1a64(sig.as_bytes()))
    }

    fn render_surface(&self, _node: &Node3D, canvas: &mut Canvas2D, t: f64, _use_live: bool) {
        let st = self.state.read().clone();
        if st.lines.is_empty() {
            return;
        }
        let w = canvas.width();
        let h = canvas.height();
        let base_ink = match st.theme {
            SpecScrollTheme::Dark => Color::WHITE,
            SpecScrollTheme::Light => Color::from_hex("#09090B"),
        };
        let p = self.progress.at(t).clamp(0.0, 1.0);
        let fs = st.font_size;
        let step = fs * st.line_height;
        let total_h = (st.lines.len().saturating_sub(1) as f32) * step;

        let start_y = (h * 0.82) as f64;
        let end_y = (h * 0.18 - total_h) as f64;
        let base_y = lerp(start_y, end_y, p) as f32;
        let max_line_w = w * 0.9;

        for (i, text) in st.lines.iter().enumerate() {
            let y = base_y + i as f32 * step;
            if y < -step || y > h + step {
                continue;
            }
            let is_highlight = st.highlight_index == Some(i);
            let mut line_fs = fs;
            let mut style = FontStyle {
                family: FontFamily::Display,
                size: line_fs,
                weight: 800,
                italic: false,
                letter_spacing: -line_fs * 0.035,
            };
            let measured = canvas.measure_text(text, &style).0;
            if measured > max_line_w && measured > 0.0 {
                line_fs = (line_fs * (max_line_w / measured)).floor().max(22.0);
                style.size = line_fs;
                style.letter_spacing = -line_fs * 0.035;
            }

            let dist_norm = (y - h * 0.5).abs() / (h * 0.5);
            let focus_alpha = if is_highlight {
                1.0
            } else {
                (1.0 - dist_norm * 0.28).clamp(0.58, 1.0)
            };
            let color = if is_highlight { st.accent } else { base_ink };
            canvas.save();
            canvas.set_alpha(focus_alpha);
            canvas.draw_text(
                text,
                w * 0.5,
                y,
                &style,
                color,
                TextAlign::Center,
                TextBaseline::Middle,
            );
            canvas.restore();
        }

        // Smooth top and bottom 16% vertical alpha-fade mask
        canvas.apply_vertical_vignette_mask(0.16, 0.16);
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// Handle to a vertical scrolling typography spec wall node.
#[derive(Clone)]
pub struct SpecScrollWall {
    node: Node3D,
    state: Arc<RwLock<SpecScrollWallState>>,
    pub progress: Prop<f64>,
}

impl Deref for SpecScrollWall {
    type Target = Node3D;

    #[inline]
    fn deref(&self) -> &Self::Target {
        &self.node
    }
}

impl IntoNode for SpecScrollWall {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node
    }
}

impl IntoNode for &SpecScrollWall {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node.clone()
    }
}

impl SpecScrollWall {
    pub fn new<S: Into<String>>(lines: Vec<S>) -> Self {
        let state = Arc::new(RwLock::new(SpecScrollWallState {
            lines: lines.into_iter().map(Into::into).collect(),
            theme: SpecScrollTheme::Dark,
            highlight_index: None,
            accent: Color::from_hex("#FFD23F"),
            font_size: 54.0,
            line_height: 1.28,
        }));
        let progress = Prop::new(0.0_f64);
        let node = Node3D::new(SpecScrollWallContent {
            state: Arc::clone(&state),
            progress: progress.clone(),
        })
        .size(1380.0, 820.0)
        .cast_shadow(false)
        .dpr(2.0);
        Self {
            node,
            state,
            progress,
        }
    }

    pub fn theme(self, theme: SpecScrollTheme) -> Self {
        self.state.write().theme = theme;
        self
    }

    pub fn highlight_index(self, idx: usize) -> Self {
        self.state.write().highlight_index = Some(idx);
        self
    }

    pub fn accent(self, color: impl Into<Color>) -> Self {
        self.state.write().accent = color.into();
        self
    }

    pub fn font_size(self, fs: f32) -> Self {
        self.state.write().font_size = fs;
        self
    }

    pub fn line_height(self, lh: f32) -> Self {
        self.state.write().line_height = lh;
        self
    }

    pub fn initial_progress(self, progress: f64) -> Self {
        self.progress.set_initial(progress);
        self
    }

    /// Reveals the wall, scrolls `progress` from `0 -> 1`, and optionally snaps `opacity` to `0` at end.
    pub fn scroll(&self, duration: f64, ease: Ease, fade_out: bool) -> Action {
        let dur = duration.max(0.05);
        let mut steps = vec![
            self.visible.snap(true),
            self.opacity.snap(1.0),
            self.progress.from_to(0.0, 1.0, Tween::dur(dur).ease(ease)),
        ];
        if fade_out {
            steps.push(self.opacity.snap(0.0));
        }
        action_chain(steps)
    }

    // --- Fluent Node3D forwarding builders ---

    pub fn id(self, id: impl Into<String>) -> Self {
        Self {
            node: self.node.id(id),
            state: self.state,
            progress: self.progress,
        }
    }

    pub fn pos(self, x: f64, y: f64, z: f64) -> Self {
        Self {
            node: self.node.pos(x, y, z),
            state: self.state,
            progress: self.progress,
        }
    }

    pub fn rot(self, rx: f64, ry: f64, rz: f64) -> Self {
        Self {
            node: self.node.rot(rx, ry, rz),
            state: self.state,
            progress: self.progress,
        }
    }

    pub fn size(self, width: f64, height: f64) -> Self {
        Self {
            node: self.node.size(width, height),
            state: self.state,
            progress: self.progress,
        }
    }

    pub fn hidden(self) -> Self {
        Self {
            node: self.node.hidden(),
            state: self.state,
            progress: self.progress,
        }
    }

    pub fn opacity(self, opacity: f64) -> Self {
        Self {
            node: self.node.opacity(opacity),
            state: self.state,
            progress: self.progress,
        }
    }

    pub fn emissive(self, emissive: f64) -> Self {
        Self {
            node: self.node.emissive(emissive),
            state: self.state,
            progress: self.progress,
        }
    }

    pub fn bloom_boost(self, boost: f64) -> Self {
        Self {
            node: self.node.bloom_boost(boost),
            state: self.state,
            progress: self.progress,
        }
    }

    pub fn render_order(self, order: i32) -> Self {
        Self {
            node: self.node.render_order(order),
            state: self.state,
            progress: self.progress,
        }
    }

    pub fn oled(self, intensity: f32, pitch: f32) -> Self {
        Self {
            node: self.node.oled(intensity, pitch),
            state: self.state,
            progress: self.progress,
        }
    }

    pub fn cast_shadow(self, cast: bool) -> Self {
        Self {
            node: self.node.cast_shadow(cast),
            state: self.state,
            progress: self.progress,
        }
    }

    pub fn dpr(self, dpr: f32) -> Self {
        Self {
            node: self.node.dpr(dpr),
            state: self.state,
            progress: self.progress,
        }
    }

    pub fn stylize(self, stylize: bool) -> Self {
        Self {
            node: self.node.stylize(stylize),
            state: self.state,
            progress: self.progress,
        }
    }

    pub fn glass(self, opts: GlassOptions) -> Self {
        Self {
            node: self.node.glass(opts),
            state: self.state,
            progress: self.progress,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::stage::Stage;

    #[test]
    fn scroll_action_advances_and_fades() {
        let mut stage = Stage::new();
        let wall = stage.add(
            SpecScrollWall::new(vec!["60 fps", "Zero dropped frames", "Native Metal"])
                .highlight_index(1)
                .opacity(0.0),
        );
        stage.act(|a| {
            a.run(wall.scroll(1.0, Ease::Linear, true));
        });
        stage.seek(0.5);
        assert!((wall.opacity.value() - 1.0).abs() < 1e-6);
        assert!((wall.progress.value() - 0.5).abs() < 1e-6);
        stage.seek(1.0);
        assert!((wall.opacity.value() - 0.0).abs() < 1e-6);
    }

    #[test]
    fn renders_with_vertical_vignette_fade() {
        let wall = SpecScrollWall::new(vec!["LINE 1", "LINE 2", "LINE 3", "LINE 4", "LINE 5"])
            .highlight_index(2)
            .size(600.0, 400.0)
            .initial_progress(0.5);
        let mut canvas = Canvas2D::new(600.0, 400.0, 1.0);
        wall.content()
            .render_surface(&wall, &mut canvas, 0.0, false);
        assert!(canvas.as_premul_rgba().iter().any(|&b| b > 0));
    }
}
