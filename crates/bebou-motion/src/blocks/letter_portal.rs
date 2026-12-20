//! Iconic Apple *Don't Blink* zoom-through-letter portal transition.

use std::any::Any;
use std::ops::Deref;
use std::sync::Arc;

use parking_lot::RwLock;

use crate::canvas::{Canvas2D, FontFamily, FontStyle, TextAlign, TextBaseline};
use crate::math::{Color, Ease, fnv1a64};
use crate::reactive::{Action, action_all, action_chain, action_wait};
use crate::stage::{GlassOptions, IntoNode, Node3D, NodeContent, Stage};
use crate::units::Tween;

/// Theme polarity for [`LetterPortal`].
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Hash)]
pub enum LetterPortalTheme {
    #[default]
    Light,
    Dark,
}

/// Optional settings struct for [`LetterPortal::dive_with`].
#[derive(Clone, Debug)]
pub struct LetterPortalDiveOptions {
    pub duration: f64,
    pub hold_ratio: f64,
    pub next_bg: Color,
    pub max_scale: f64,
}

impl Default for LetterPortalDiveOptions {
    fn default() -> Self {
        Self {
            duration: 0.9,
            hold_ratio: 0.18,
            next_bg: Color::from_hex("#09090B"),
            max_scale: 26.0,
        }
    }
}

#[derive(Clone, Debug)]
struct LetterPortalState {
    word: String,
    focus_index: Option<usize>,
    theme: LetterPortalTheme,
    accent_color: Option<Color>,
    font_size: f32,
}

fn is_portal_candidate(ch: char) -> bool {
    matches!(ch, 'o' | 'O' | 'e' | 'E' | 'a' | 'A' | '0')
}

/// Picks the target glyph index (`o/O/e/E/a/A/0`, else middle character).
pub fn pick_portal_focus_index(word: &str, explicit: Option<usize>) -> usize {
    let chars: Vec<char> = word.chars().collect();
    if chars.is_empty() {
        return 0;
    }
    if let Some(idx) = explicit {
        return idx.min(chars.len() - 1);
    }
    for (i, &ch) in chars.iter().enumerate() {
        if is_portal_candidate(ch) {
            return i;
        }
    }
    chars.len() / 2
}

fn fallback_char_width(ch: char, fs: f32) -> f32 {
    if matches!(ch, 'i' | 'l' | 'I' | '!' | '.') {
        fs * 0.28
    } else if matches!(ch, 't' | 'f' | 'r' | 'j') {
        fs * 0.38
    } else if matches!(ch, 'm' | 'w' | 'M' | 'W') {
        fs * 0.86
    } else if ch.is_ascii_uppercase() {
        fs * 0.72
    } else {
        fs * 0.58
    }
}

fn measure_glyph_widths(canvas: &Canvas2D, chars: &[char], fs: f32) -> Vec<f32> {
    let style = FontStyle {
        family: FontFamily::Display,
        size: fs,
        weight: 800,
        italic: false,
        letter_spacing: 0.0,
    };
    let mut buf = [0_u8; 4];
    chars
        .iter()
        .map(|&ch| {
            let s = ch.encode_utf8(&mut buf);
            let w = canvas.measure_text(s, &style).0;
            if w > 0.0 && w.is_finite() {
                w
            } else {
                fallback_char_width(ch, fs)
            }
        })
        .collect()
}

struct LetterPortalContent {
    state: Arc<RwLock<LetterPortalState>>,
}

impl NodeContent for LetterPortalContent {
    fn kind_name(&self) -> &'static str {
        "letterPortal"
    }

    fn dirty_hash(&self, node: &Node3D, t: f64, _use_live: bool) -> Option<u64> {
        let w = node.width.at(t).round() as i32;
        let h = node.height.at(t).round() as i32;
        let st = self.state.read();
        let focus_idx = pick_portal_focus_index(&st.word, st.focus_index);
        let sig = format!(
            "lportal:{w}x{h}:{}:{focus_idx}:{:?}:{:?}:{}",
            st.word, st.theme, st.accent_color, st.font_size
        );
        Some(fnv1a64(sig.as_bytes()))
    }

    fn render_surface(&self, _node: &Node3D, canvas: &mut Canvas2D, _t: f64, _use_live: bool) {
        let st = self.state.read().clone();
        let chars: Vec<char> = st.word.chars().collect();
        if chars.is_empty() {
            return;
        }
        let w = canvas.width();
        let h = canvas.height();
        let focus_idx = pick_portal_focus_index(&st.word, st.focus_index);
        let ink = match st.theme {
            LetterPortalTheme::Light => Color::from_hex("#09090B"),
            LetterPortalTheme::Dark => Color::WHITE,
        };
        let fs = st.font_size;
        let tracking = -fs * 0.04;
        let style = FontStyle {
            family: FontFamily::Display,
            size: fs,
            weight: 800,
            italic: false,
            letter_spacing: 0.0,
        };

        let widths = measure_glyph_widths(canvas, &chars, fs);
        let total_w: f32 =
            widths.iter().sum::<f32>() + tracking * chars.len().saturating_sub(1) as f32;
        let start_x = (w - total_w) * 0.5;
        let focus_char = chars[focus_idx];
        let is_lower_counter = focus_char.is_ascii_lowercase();
        let baseline_y = h * 0.5 - if is_lower_counter { fs * 0.04 } else { 0.0 };

        let mut cursor_x = start_x;
        let mut buf = [0_u8; 4];
        for (i, &ch) in chars.iter().enumerate() {
            let color = if i == focus_idx {
                st.accent_color.unwrap_or(ink)
            } else {
                ink
            };
            let s = ch.encode_utf8(&mut buf);
            canvas.draw_text(
                s,
                cursor_x,
                baseline_y,
                &style,
                color,
                TextAlign::Left,
                TextBaseline::Middle,
            );
            cursor_x += widths[i] + tracking;
        }
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// Handle to a typographic zoom-through-letter portal transition.
#[derive(Clone)]
pub struct LetterPortal {
    node: Node3D,
    state: Arc<RwLock<LetterPortalState>>,
}

impl Deref for LetterPortal {
    type Target = Node3D;

    #[inline]
    fn deref(&self) -> &Self::Target {
        &self.node
    }
}

impl IntoNode for LetterPortal {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node
    }
}

impl IntoNode for &LetterPortal {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node.clone()
    }
}

impl Default for LetterPortal {
    fn default() -> Self {
        Self::new("Motion")
    }
}

impl LetterPortal {
    pub fn new(word: impl Into<String>) -> Self {
        let state = Arc::new(RwLock::new(LetterPortalState {
            word: word.into(),
            focus_index: None,
            theme: LetterPortalTheme::Light,
            accent_color: None,
            font_size: 290.0,
        }));
        let node = Node3D::new(LetterPortalContent {
            state: Arc::clone(&state),
        })
        .size(2400.0, 960.0)
        .opacity(0.0)
        .cast_shadow(false)
        .dpr(2.0);
        Self { node, state }
    }

    pub fn word(self, word: impl Into<String>) -> Self {
        self.state.write().word = word.into();
        self
    }

    pub fn focus_index(self, idx: usize) -> Self {
        self.state.write().focus_index = Some(idx);
        self
    }

    pub fn resolved_focus_index(&self) -> usize {
        let st = self.state.read();
        pick_portal_focus_index(&st.word, st.focus_index)
    }

    pub fn theme(self, theme: LetterPortalTheme) -> Self {
        self.state.write().theme = theme;
        self
    }

    pub fn accent_color(self, color: impl Into<Color>) -> Self {
        self.state.write().accent_color = Some(color.into());
        self
    }

    pub fn font_size(self, fs: f32) -> Self {
        self.state.write().font_size = fs;
        self
    }

    /// Measures exact optical offset `(dx, dy)` in world px from centered word origin to focus glyph counter.
    pub fn measure_focus_offset(&self) -> (f64, f64) {
        let st = self.state.read().clone();
        let chars: Vec<char> = st.word.chars().collect();
        if chars.is_empty() {
            return (0.0, 0.0);
        }
        let focus_idx = pick_portal_focus_index(&st.word, st.focus_index);
        let fs = st.font_size;
        let tracking = -fs * 0.04;
        let is_lower_counter = chars[focus_idx].is_ascii_lowercase();

        let probe = Canvas2D::new(16.0, 16.0, 1.0);
        let widths = measure_glyph_widths(&probe, &chars, fs);
        let total_w: f32 =
            widths.iter().sum::<f32>() + tracking * chars.len().saturating_sub(1) as f32;
        let mut focus_center = 0.0;
        for &w in widths.iter().take(focus_idx) {
            focus_center += w + tracking;
        }
        focus_center += widths[focus_idx] * 0.5;
        let dy = if is_lower_counter { -fs * 0.045 } else { 0.0 };
        ((focus_center - total_w * 0.5) as f64, dy as f64)
    }

    /// Executes the full typographic portal dive with explicit parameters.
    pub fn dive(
        &self,
        stage: &Stage,
        duration: f64,
        hold_ratio: f64,
        next_bg: impl Into<Color>,
        max_scale: f64,
    ) -> Action {
        self.dive_with(
            stage,
            LetterPortalDiveOptions {
                duration,
                hold_ratio,
                next_bg: next_bg.into(),
                max_scale,
            },
        )
    }

    /// Executes the full typographic portal dive using [`LetterPortalDiveOptions`].
    pub fn dive_with(&self, stage: &Stage, opts: LetterPortalDiveOptions) -> Action {
        let duration = opts.duration.max(0.05);
        let hold_ratio = opts.hold_ratio.clamp(0.0, 0.85);
        let hold_dur = duration * hold_ratio;
        let zoom_dur = (duration - hold_dur).max(0.01);
        let bg_flip_at = duration * 0.92;
        let max_scale = opts.max_scale;
        let portal_bg = match self.state.read().theme {
            LetterPortalTheme::Light => Color::WHITE,
            LetterPortalTheme::Dark => Color::from_hex("#09090B"),
        };
        let (offset_x, offset_y) = self.measure_focus_offset();
        let target_shift_x = -offset_x * max_scale;
        let target_shift_y = -offset_y * max_scale;

        action_all(vec![
            stage.background.snap(portal_bg),
            action_chain(vec![
                self.visible.snap(true),
                self.opacity.snap(1.0),
                action_wait((duration - 0.08).max(0.0)),
                self.opacity.to(0.0, Tween::dur(0.08).ease(Ease::InCubic)),
            ]),
            action_chain(vec![
                self.x.snap(0.0),
                action_wait(hold_dur),
                self.x
                    .from_to(0.0, target_shift_x, Tween::dur(zoom_dur).ease(Ease::InExpo)),
            ]),
            action_chain(vec![
                self.y.snap(0.0),
                action_wait(hold_dur),
                self.y
                    .from_to(0.0, target_shift_y, Tween::dur(zoom_dur).ease(Ease::InExpo)),
            ]),
            action_chain(vec![
                self.scale.snap(1.0),
                action_wait(hold_dur),
                self.scale
                    .from_to(1.0, max_scale, Tween::dur(zoom_dur).ease(Ease::InExpo)),
            ]),
            action_chain(vec![
                action_wait(bg_flip_at),
                stage.background.snap(opts.next_bg),
            ]),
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

    #[test]
    fn picks_portal_counter_glyph() {
        assert_eq!(pick_portal_focus_index("Motion", None), 1); // 'o'
        assert_eq!(pick_portal_focus_index("BZB0U", None), 3); // '0'
        assert_eq!(pick_portal_focus_index("Rhythm", None), 3); // middle fallback
        assert_eq!(pick_portal_focus_index("Motion", Some(4)), 4);
    }

    #[test]
    fn dive_zooms_and_flips_background_at_92_percent() {
        let mut stage = Stage::new().bg("#112233");
        let portal = stage.add(LetterPortal::new("Motion").theme(LetterPortalTheme::Light));
        let next = Color::from_hex("#09090B");
        let action = portal.dive(&stage, 1.0, 0.2, next, 24.0);
        stage.act(|a| {
            a.run(action);
        });

        stage.seek(0.1);
        assert_eq!(stage.background.value(), Color::WHITE);
        assert!((portal.scale_x.value() - 1.0).abs() < 1e-6);
        assert!((portal.opacity.value() - 1.0).abs() < 1e-6);

        stage.seek(0.95);
        assert_eq!(stage.background.value(), next);
        assert!(portal.scale_x.value() > 10.0);

        stage.seek(1.0);
        assert!((portal.scale_x.value() - 24.0).abs() < 1e-3);
        assert!((portal.opacity.value() - 0.0).abs() < 1e-3);
    }

    #[test]
    fn renders_portal_surface() {
        let portal = LetterPortal::new("Motion").accent_color(Color::from_hex("#FFD23F"));
        let mut canvas = Canvas2D::new(1200.0, 480.0, 0.5);
        portal
            .content()
            .render_surface(&portal, &mut canvas, 0.0, false);
        assert!(canvas.as_premul_rgba().iter().any(|&b| b > 0));
    }
}
