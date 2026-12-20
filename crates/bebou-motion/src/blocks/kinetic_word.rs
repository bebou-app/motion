//! Full-impact Apple Keynote / *Don't Blink* kinetic typography block.

use std::any::Any;
use std::ops::Deref;
use std::sync::Arc;

use parking_lot::RwLock;

use crate::beats::BeatGrid;
use crate::canvas::{AccentIconKind, Canvas2D, FontFamily, FontStyle, TextAlign, TextBaseline, draw_accent_icon};
use crate::math::{Color, Ease, fnv1a64};
use crate::reactive::{Action, action_all};
use crate::stage::{GlassOptions, IntoNode, Node3D, NodeContent, Stage};
use crate::units::Tween;

/// Visual polarity for [`KineticWord`].
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Hash)]
pub enum KineticTheme {
    #[default]
    Dark,
    Light,
}

/// Inline styled text or icon segment inside a [`KineticWord`].
#[derive(Clone, Debug, PartialEq)]
pub enum KineticWordSegment {
    Text(String),
    Styled {
        text: String,
        color: Option<Color>,
        gradient: Option<Vec<Color>>,
        icon: Option<AccentIconKind>,
        icon_color: Option<Color>,
    },
}

impl KineticWordSegment {
    pub fn text(text: impl Into<String>) -> Self {
        Self::Text(text.into())
    }

    pub fn colored(text: impl Into<String>, color: impl Into<Color>) -> Self {
        Self::Styled {
            text: text.into(),
            color: Some(color.into()),
            gradient: None,
            icon: None,
            icon_color: None,
        }
    }

    pub fn gradient(text: impl Into<String>, stops: Vec<Color>) -> Self {
        Self::Styled {
            text: text.into(),
            color: None,
            gradient: Some(stops),
            icon: None,
            icon_color: None,
        }
    }

    pub fn icon(kind: AccentIconKind, color: Option<Color>) -> Self {
        Self::Styled {
            text: String::new(),
            color: None,
            gradient: None,
            icon: Some(kind),
            icon_color: color,
        }
    }

    pub fn icon_text(
        kind: AccentIconKind,
        text: impl Into<String>,
        color: Option<Color>,
        icon_color: Option<Color>,
    ) -> Self {
        Self::Styled {
            text: text.into(),
            color,
            gradient: None,
            icon: Some(kind),
            icon_color,
        }
    }
}

impl From<&str> for KineticWordSegment {
    fn from(s: &str) -> Self {
        Self::Text(s.to_string())
    }
}

impl From<String> for KineticWordSegment {
    fn from(s: String) -> Self {
        Self::Text(s)
    }
}

/// Single beat-locked cue entry for [`kinetic_sequence`].
#[derive(Clone, Debug)]
pub struct KineticCue {
    pub text: String,
    pub beats: f64,
    pub theme: Option<KineticTheme>,
    pub bg: Option<Color>,
    pub color: Option<Color>,
    pub gradient: Option<Vec<Color>>,
    pub kicker: Option<String>,
    pub subtext: Option<String>,
    pub nested: Option<String>,
    pub font_size: Option<f32>,
    pub scale: Option<f64>,
    pub segments: Option<Vec<KineticWordSegment>>,
    pub accent_icon: Option<AccentIconKind>,
    pub accent_color: Option<Color>,
    pub bloom_boost: Option<f64>,
}

impl KineticCue {
    pub fn new(text: impl Into<String>, beats: f64) -> Self {
        Self {
            text: text.into(),
            beats,
            theme: None,
            bg: None,
            color: None,
            gradient: None,
            kicker: None,
            subtext: None,
            nested: None,
            font_size: None,
            scale: None,
            segments: None,
            accent_icon: None,
            accent_color: None,
            bloom_boost: None,
        }
    }

    pub fn theme(mut self, theme: KineticTheme) -> Self {
        self.theme = Some(theme);
        self
    }

    pub fn bg(mut self, color: impl Into<Color>) -> Self {
        self.bg = Some(color.into());
        self
    }

    pub fn color(mut self, color: impl Into<Color>) -> Self {
        self.color = Some(color.into());
        self
    }

    pub fn gradient(mut self, stops: Vec<Color>) -> Self {
        self.gradient = Some(stops);
        self
    }

    pub fn kicker(mut self, kicker: impl Into<String>) -> Self {
        self.kicker = Some(kicker.into());
        self
    }

    pub fn subtext(mut self, subtext: impl Into<String>) -> Self {
        self.subtext = Some(subtext.into());
        self
    }

    pub fn nested(mut self, nested: impl Into<String>) -> Self {
        self.nested = Some(nested.into());
        self
    }

    pub fn font_size(mut self, fs: f32) -> Self {
        self.font_size = Some(fs);
        self
    }

    pub fn scale(mut self, s: f64) -> Self {
        self.scale = Some(s);
        self
    }

    pub fn segments(mut self, segments: Vec<KineticWordSegment>) -> Self {
        self.segments = Some(segments);
        self
    }

    pub fn accent_icon(mut self, icon: AccentIconKind) -> Self {
        self.accent_icon = Some(icon);
        self
    }

    pub fn accent_color(mut self, color: impl Into<Color>) -> Self {
        self.accent_color = Some(color.into());
        self
    }

    pub fn bloom_boost(mut self, boost: f64) -> Self {
        self.bloom_boost = Some(boost);
        self
    }
}

/// Configuration for [`kinetic_sequence`].
#[derive(Clone, Debug)]
pub struct KineticSequenceOptions {
    pub start_beat: f64,
    pub punch_scale: f64,
    pub dark_bg: Color,
    pub light_bg: Color,
}

impl Default for KineticSequenceOptions {
    fn default() -> Self {
        Self {
            start_beat: 0.0,
            punch_scale: 1.07,
            dark_bg: Color::from_hex("#09090B"),
            light_bg: Color::from_hex("#FFFFFF"),
        }
    }
}

#[derive(Clone, Debug)]
struct NormalizedSegment {
    text: String,
    color: Option<Color>,
    gradient: Option<Vec<Color>>,
    icon: Option<AccentIconKind>,
    icon_color: Option<Color>,
}

#[derive(Clone, Debug)]
struct KineticWordState {
    text: String,
    segments: Option<Vec<KineticWordSegment>>,
    theme: KineticTheme,
    color: Option<Color>,
    gradient: Option<Vec<Color>>,
    kicker: Option<String>,
    subtext: Option<String>,
    nested: Option<String>,
    font_size: Option<f32>,
    accent_icon: Option<AccentIconKind>,
    accent_color: Option<Color>,
}

/// Matches TS `autoKineticFontSize`.
#[inline]
pub fn auto_kinetic_font_size(char_count: usize) -> f32 {
    if char_count <= 1 {
        380.0
    } else if char_count <= 8 {
        184.0
    } else if char_count <= 14 {
        140.0
    } else if char_count <= 22 {
        104.0
    } else {
        80.0
    }
}

fn normalize_segments(state: &KineticWordState) -> Vec<NormalizedSegment> {
    if let Some(segs) = &state.segments
        && !segs.is_empty()
    {
        return segs
            .iter()
            .map(|seg| match seg {
                KineticWordSegment::Text(t) => NormalizedSegment {
                    text: t.clone(),
                    color: None,
                    gradient: None,
                    icon: None,
                    icon_color: None,
                },
                KineticWordSegment::Styled {
                    text,
                    color,
                    gradient,
                    icon,
                    icon_color,
                } => NormalizedSegment {
                    text: text.clone(),
                    color: *color,
                    gradient: gradient.clone(),
                    icon: *icon,
                    icon_color: *icon_color,
                },
            })
            .collect();
    }
    vec![NormalizedSegment {
        text: state.text.clone(),
        color: state.color,
        gradient: state.gradient.clone(),
        icon: None,
        icon_color: None,
    }]
}

fn effective_font_size(state: &KineticWordState) -> f32 {
    if let Some(fs) = state.font_size {
        return fs;
    }
    let combined = match &state.segments {
        Some(segs) => segs
            .iter()
            .map(|s| match s {
                KineticWordSegment::Text(t) => t.as_str(),
                KineticWordSegment::Styled { text, .. } => text.as_str(),
            })
            .collect::<String>(),
        None => state.text.clone(),
    };
    auto_kinetic_font_size(combined.trim().chars().count())
}

struct KineticWordContent {
    state: Arc<RwLock<KineticWordState>>,
}

impl NodeContent for KineticWordContent {
    fn kind_name(&self) -> &'static str {
        "kineticWord"
    }

    fn dirty_hash(&self, node: &Node3D, t: f64, _use_live: bool) -> Option<u64> {
        let w = node.width.at(t).round() as i32;
        let h = node.height.at(t).round() as i32;
        let st = self.state.read();
        let seg_key = st
            .segments
            .as_ref()
            .map(|segs| {
                segs.iter()
                    .map(|s| match s {
                        KineticWordSegment::Text(txt) => txt.clone(),
                        KineticWordSegment::Styled {
                            text,
                            color,
                            gradient,
                            icon,
                            icon_color,
                        } => format!(
                            "{text}|{color:?}|{gradient:?}|{icon:?}|{icon_color:?}"
                        ),
                    })
                    .collect::<Vec<_>>()
                    .join(";")
            })
            .unwrap_or_default();
        let sig = format!(
            "kword:{w}x{h}:{}::{}::{:?}::{:?}::{:?}::{:?}::{:?}::{:?}::{:?}::{:?}::{:?}",
            st.text,
            seg_key,
            st.theme,
            st.color,
            st.gradient,
            st.kicker,
            st.subtext,
            st.nested,
            st.font_size,
            st.accent_icon,
            st.accent_color
        );
        Some(fnv1a64(sig.as_bytes()))
    }

    fn render_surface(&self, _node: &Node3D, canvas: &mut Canvas2D, _t: f64, _use_live: bool) {
        let st = self.state.read().clone();
        let w = canvas.width();
        let h = canvas.height();
        let is_dark = st.theme == KineticTheme::Dark;
        let default_ink = if is_dark {
            Color::WHITE
        } else {
            Color::from_hex("#09090B")
        };
        let muted_ink = if is_dark {
            Color::rgba(255, 255, 255, 0.56)
        } else {
            Color::rgba(9, 9, 11, 0.52)
        };
        let accent_default = st.accent_color.unwrap_or_else(|| Color::from_hex("#FFD23F"));

        let segs = normalize_segments(&st);
        let mut font_size = effective_font_size(&st);
        let max_line_w = w * 0.92;

        let measure_total_row = |canvas: &Canvas2D, fs: f32| -> (f32, f32, f32) {
            let tracking = -fs * 0.045;
            let style = FontStyle {
                family: FontFamily::Display,
                size: fs,
                weight: 800,
                italic: false,
                letter_spacing: tracking,
            };
            let icon_size = fs * 0.68;
            let icon_gap = fs * 0.22;
            let mut total_w = 0.0;
            for seg in &segs {
                if seg.icon.is_some() {
                    total_w += icon_size + if !seg.text.is_empty() { icon_gap } else { 0.0 };
                }
                if !seg.text.is_empty() {
                    total_w += canvas.measure_text(&seg.text, &style).0;
                }
            }
            if st.accent_icon.is_some() {
                total_w += icon_gap + icon_size;
            }
            (total_w, icon_size, icon_gap)
        };

        let (mut total_w, mut icon_size, mut icon_gap) = measure_total_row(canvas, font_size);
        if total_w > max_line_w && total_w > 0.0 {
            let ratio = max_line_w / total_w;
            font_size = (font_size * ratio).floor().max(28.0);
            let m = measure_total_row(canvas, font_size);
            total_w = m.0;
            icon_size = m.1;
            icon_gap = m.2;
        }

        let tracking = -font_size * 0.045;
        let main_style = FontStyle {
            family: FontFamily::Display,
            size: font_size,
            weight: 800,
            italic: false,
            letter_spacing: tracking,
        };
        let has_kicker = st.kicker.as_ref().is_some_and(|s| !s.trim().is_empty());
        let has_subtext = st.subtext.as_ref().is_some_and(|s| !s.trim().is_empty());

        let main_y = h * 0.5
            + if has_kicker && !has_subtext {
                18.0
            } else if !has_kicker && has_subtext {
                -16.0
            } else {
                0.0
            };

        if let Some(kicker) = &st.kicker
            && has_kicker
        {
            let kicker_size = (font_size * 0.16).round().clamp(16.0, 24.0);
            let kicker_y = (main_y - font_size * 0.62 - 14.0).max(kicker_size + 10.0);
            let k_style = FontStyle {
                family: FontFamily::Sans,
                size: kicker_size,
                weight: 700,
                italic: false,
                letter_spacing: kicker_size * 0.18,
            };
            let k_color = st.accent_color.unwrap_or(muted_ink);
            canvas.draw_text(
                &kicker.to_uppercase(),
                w * 0.5,
                kicker_y,
                &k_style,
                k_color,
                TextAlign::Center,
                TextBaseline::Middle,
            );
        }

        let mut cursor_x = (w - total_w) * 0.5;
        for seg in &segs {
            if let Some(icon) = seg.icon {
                let icon_cx = cursor_x + icon_size * 0.5;
                draw_accent_icon(
                    canvas,
                    icon,
                    icon_cx,
                    main_y,
                    icon_size,
                    seg.icon_color.or(seg.color).unwrap_or(accent_default),
                );
                cursor_x += icon_size + if !seg.text.is_empty() { icon_gap } else { 0.0 };
            }
            if !seg.text.is_empty() {
                let seg_w = if let Some(grad) = &seg.gradient
                    && !grad.is_empty()
                {
                    canvas.draw_text_gradient(
                        &seg.text,
                        cursor_x,
                        main_y,
                        &main_style,
                        grad,
                        TextAlign::Left,
                        TextBaseline::Middle,
                    )
                } else {
                    let fill = seg.color.or(st.color).unwrap_or(default_ink);
                    canvas.draw_text(
                        &seg.text,
                        cursor_x,
                        main_y,
                        &main_style,
                        fill,
                        TextAlign::Left,
                        TextBaseline::Middle,
                    )
                };
                cursor_x += seg_w;
            }
        }

        if let Some(icon) = st.accent_icon {
            cursor_x += icon_gap;
            draw_accent_icon(
                canvas,
                icon,
                cursor_x + icon_size * 0.5,
                main_y,
                icon_size,
                accent_default,
            );
        }

        if let Some(nested) = &st.nested
            && !nested.trim().is_empty()
        {
            let nested_size = (font_size * 0.16).round().max(20.0);
            let n_style = FontStyle {
                family: FontFamily::Display,
                size: nested_size,
                weight: 800,
                italic: false,
                letter_spacing: -nested_size * 0.03,
            };
            let n_color = st.accent_color.unwrap_or_else(|| {
                if is_dark {
                    Color::from_hex("#FFD23F")
                } else {
                    Color::from_hex("#D3336A")
                }
            });
            canvas.draw_text(
                nested,
                w * 0.5 + font_size * 0.03,
                main_y + font_size * 0.11,
                &n_style,
                n_color,
                TextAlign::Center,
                TextBaseline::Middle,
            );
        }

        if let Some(subtext) = &st.subtext
            && has_subtext
        {
            let sub_size = (font_size * 0.22).round().clamp(20.0, 30.0);
            let sub_y = (main_y + font_size * 0.58 + 18.0).min(h - sub_size - 10.0);
            let s_style = FontStyle {
                family: FontFamily::Sans,
                size: sub_size,
                weight: 500,
                italic: false,
                letter_spacing: -sub_size * 0.015,
            };
            canvas.draw_text(
                subtext,
                w * 0.5,
                sub_y,
                &s_style,
                muted_ink,
                TextAlign::Center,
                TextBaseline::Middle,
            );
        }
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// Handle to a kinetic display typography node.
#[derive(Clone)]
pub struct KineticWord {
    node: Node3D,
    state: Arc<RwLock<KineticWordState>>,
}

impl Deref for KineticWord {
    type Target = Node3D;

    #[inline]
    fn deref(&self) -> &Self::Target {
        &self.node
    }
}

impl IntoNode for KineticWord {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node
    }
}

impl IntoNode for &KineticWord {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node.clone()
    }
}

impl KineticWord {
    pub fn new(text: impl Into<String>) -> Self {
        let state = Arc::new(RwLock::new(KineticWordState {
            text: text.into(),
            segments: None,
            theme: KineticTheme::Dark,
            color: None,
            gradient: None,
            kicker: None,
            subtext: None,
            nested: None,
            font_size: None,
            accent_icon: None,
            accent_color: None,
        }));
        let node = Node3D::new(KineticWordContent {
            state: Arc::clone(&state),
        })
        .size(1380.0, 520.0)
        .cast_shadow(false)
        .dpr(2.0);
        Self { node, state }
    }

    pub fn text(self, text: impl Into<String>) -> Self {
        self.state.write().text = text.into();
        self
    }

    pub fn segments(self, segments: Vec<KineticWordSegment>) -> Self {
        self.state.write().segments = Some(segments);
        self
    }

    pub fn theme(self, theme: KineticTheme) -> Self {
        self.state.write().theme = theme;
        self
    }

    pub fn color(self, color: impl Into<Color>) -> Self {
        self.state.write().color = Some(color.into());
        self
    }

    pub fn gradient(self, stops: Vec<Color>) -> Self {
        self.state.write().gradient = Some(stops);
        self
    }

    pub fn kicker(self, kicker: impl Into<String>) -> Self {
        self.state.write().kicker = Some(kicker.into());
        self
    }

    pub fn subtext(self, subtext: impl Into<String>) -> Self {
        self.state.write().subtext = Some(subtext.into());
        self
    }

    pub fn nested(self, nested: impl Into<String>) -> Self {
        self.state.write().nested = Some(nested.into());
        self
    }

    pub fn font_size(self, fs: f32) -> Self {
        self.state.write().font_size = Some(fs);
        self
    }

    pub fn accent_icon(self, icon: AccentIconKind) -> Self {
        self.state.write().accent_icon = Some(icon);
        self
    }

    pub fn accent_color(self, color: impl Into<Color>) -> Self {
        self.state.write().accent_color = Some(color.into());
        self
    }

    pub fn effective_font_size(&self) -> f32 {
        effective_font_size(&self.state.read())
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

    pub fn uniform_scale(self, s: f64) -> Self {
        Self {
            node: self.node.uniform_scale(s),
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

/// Orchestrates a rhythmic *Don't Blink* kinetic word sequence locked to a [`BeatGrid`].
/// Performs zero-frame hard background flips, crisp opacity handoffs, micro-scale punches,
/// and hides the final word at the end of its beat span.
pub fn kinetic_sequence(
    stage: &mut Stage,
    beat: &BeatGrid,
    cues: &[KineticCue],
    opts: KineticSequenceOptions,
) -> Action {
    let mut words = Vec::with_capacity(cues.len());
    for (idx, cue) in cues.iter().enumerate() {
        let mut word = KineticWord::new(cue.text.clone())
            .id(format!("kinetic-word-{idx}"))
            .theme(cue.theme.unwrap_or(KineticTheme::Dark))
            .uniform_scale(cue.scale.unwrap_or(1.0))
            .bloom_boost(cue.bloom_boost.unwrap_or(0.0))
            .opacity(0.0);
        if let Some(segs) = &cue.segments {
            word = word.segments(segs.clone());
        }
        if let Some(col) = cue.color {
            word = word.color(col);
        }
        if let Some(grad) = &cue.gradient {
            word = word.gradient(grad.clone());
        }
        if let Some(kicker) = &cue.kicker {
            word = word.kicker(kicker.clone());
        }
        if let Some(sub) = &cue.subtext {
            word = word.subtext(sub.clone());
        }
        if let Some(nested) = &cue.nested {
            word = word.nested(nested.clone());
        }
        if let Some(fs) = cue.font_size {
            word = word.font_size(fs);
        }
        if let Some(icon) = cue.accent_icon {
            word = word.accent_icon(icon);
        }
        if let Some(ac) = cue.accent_color {
            word = word.accent_color(ac);
        }
        let added = stage.add(word);
        words.push(added);
    }

    let mut scheduled = Vec::with_capacity(cues.len() + 1);
    let mut cursor_beat = opts.start_beat;

    for (i, cue) in cues.iter().enumerate() {
        let word = &words[i];
        let cue_dur = beat.dur(cue.beats);
        let theme = cue.theme.unwrap_or(KineticTheme::Dark);
        let bg = cue.bg.unwrap_or(match theme {
            KineticTheme::Light => opts.light_bg,
            KineticTheme::Dark => opts.dark_bg,
        });
        let base_scale = cue.scale.unwrap_or(1.0);
        let punch_dur = (cue_dur * 0.45).min(0.14);

        let mut beat_actions = vec![
            stage.background.snap(bg),
            word.visible.snap(true),
            word.opacity.snap(1.0),
            word.scale.from_to(
                opts.punch_scale * base_scale,
                base_scale,
                Tween::dur(punch_dur).ease(Ease::OutCubic),
            ),
        ];
        if i > 0 {
            beat_actions.push(words[i - 1].opacity.snap(0.0));
        }
        scheduled.push(beat.on_all(cursor_beat, beat_actions));
        cursor_beat += cue.beats;
    }

    if let Some(last) = words.last() {
        scheduled.push(beat.on(cursor_beat, last.opacity.snap(0.0)));
    }

    action_all(scheduled)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auto_font_size_thresholds() {
        assert_eq!(auto_kinetic_font_size(1), 380.0);
        assert_eq!(auto_kinetic_font_size(5), 184.0);
        assert_eq!(auto_kinetic_font_size(12), 140.0);
        assert_eq!(auto_kinetic_font_size(20), 104.0);
        assert_eq!(auto_kinetic_font_size(30), 80.0);
    }

    #[test]
    fn kinetic_sequence_flips_bg_and_punches_scale() {
        let mut stage = Stage::new();
        let beat = BeatGrid::new(120.0);
        let cues = vec![
            KineticCue::new("FAST", 1.0).theme(KineticTheme::Dark),
            KineticCue::new("CRISP", 1.0)
                .theme(KineticTheme::Light)
                .gradient(vec![Color::from_hex("#FF6B35"), Color::from_hex("#EC4899")]),
        ];
        let action = kinetic_sequence(&mut stage, &beat, &cues, KineticSequenceOptions::default());
        stage.act(|a| {
            a.run(action);
        });

        let w0 = &stage.root.children()[0];
        let w1 = &stage.root.children()[1];

        stage.seek(0.0);
        assert_eq!(stage.background.value(), Color::from_hex("#09090B"));
        assert!((w0.opacity.value() - 1.0).abs() < 1e-6);
        assert!((w1.opacity.value() - 0.0).abs() < 1e-6);
        assert!(w0.scale_x.value() > 1.05);

        stage.seek(0.5);
        assert_eq!(stage.background.value(), Color::from_hex("#FFFFFF"));
        assert!((w0.opacity.value() - 0.0).abs() < 1e-6);
        assert!((w1.opacity.value() - 1.0).abs() < 1e-6);

        stage.seek(1.0);
        assert!((w1.opacity.value() - 0.0).abs() < 1e-6);
    }

    #[test]
    fn renders_kinetic_word_surface_with_segments_and_nested() {
        let kw = KineticWord::new("3")
            .kicker("COUNTDOWN")
            .nested("GO")
            .subtext("Seconds remaining")
            .accent_icon(AccentIconKind::Bolt)
            .segments(vec![
                KineticWordSegment::text("3 "),
                KineticWordSegment::gradient(
                    "FAST",
                    vec![Color::from_hex("#FFD23F"), Color::from_hex("#FF6B35")],
                ),
            ]);
        let mut canvas = Canvas2D::new(1380.0, 520.0, 1.0);
        kw.content().render_surface(&kw, &mut canvas, 0.0, false);
        assert!(canvas.as_premul_rgba().iter().any(|&b| b > 0));
    }
}
