//! Iconic Linear / Raycast / Cursor `⌘K` spotlight command bar in 3D space.

use std::any::Any;
use std::ops::Deref;
use std::sync::Arc;

use parking_lot::RwLock;

use crate::canvas::{Canvas2D, FontFamily, FontStyle, TextAlign, TextBaseline};
use crate::math::{Color, Ease, SpringConfig, fnv1a64};
use crate::reactive::{Action, AnyProp, Prop};
use crate::stage::{GlassOptions, IntoNode, Node3D, NodeContent};
use crate::units::Tween;

/// Theme polarity for [`CommandPalette3D`].
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Hash)]
pub enum CommandPaletteTheme {
    #[default]
    Dark,
    Light,
}

/// Single command row entry inside [`CommandPalette3D`].
#[derive(Clone, Debug, PartialEq)]
pub struct CommandItem {
    pub label: String,
    pub shortcut: Option<String>,
    pub category: Option<String>,
    pub accent: Option<Color>,
}

impl CommandItem {
    pub fn new(label: impl Into<String>) -> Self {
        Self {
            label: label.into(),
            shortcut: None,
            category: None,
            accent: None,
        }
    }

    pub fn shortcut(mut self, shortcut: impl Into<String>) -> Self {
        self.shortcut = Some(shortcut.into());
        self
    }

    pub fn category(mut self, category: impl Into<String>) -> Self {
        self.category = Some(category.into());
        self
    }

    pub fn accent(mut self, color: impl Into<Color>) -> Self {
        self.accent = Some(color.into());
        self
    }
}

/// Alias matching TypeScript `CommandPaletteItem`.
pub type CommandPaletteItem = CommandItem;

#[derive(Clone, Debug)]
struct CommandPaletteState {
    query: String,
    placeholder: String,
    items: Vec<CommandItem>,
    theme: CommandPaletteTheme,
    accent: Color,
    radius: f32,
}

fn visible_chars(progress: f64, query: &str) -> usize {
    let char_len = query.chars().count();
    (progress.clamp(0.0, 1.0) * char_len as f64).round() as usize
}

fn is_caret_on(t: f64, vis_chars: usize, total_chars: usize) -> bool {
    if vis_chars < total_chars {
        true
    } else {
        (t.max(0.0) * 2.0).floor() as i64 % 2 == 0
    }
}

struct CommandPaletteContent {
    state: Arc<RwLock<CommandPaletteState>>,
    progress: Prop<f64>,
    active_index: Prop<f64>,
}

impl NodeContent for CommandPaletteContent {
    fn kind_name(&self) -> &'static str {
        "commandPalette3d"
    }

    fn extra_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![
            Arc::new(self.progress.clone()),
            Arc::new(self.active_index.clone()),
        ]
    }

    fn dirty_hash(&self, node: &Node3D, t: f64, _use_live: bool) -> Option<u64> {
        let w = node.width.at(t).round() as i32;
        let h = node.height.at(t).round() as i32;
        let st = self.state.read();
        let total = st.query.chars().count();
        let vis = visible_chars(self.progress.at(t), &st.query);
        let caret = if is_caret_on(t, vis, total) { 1 } else { 0 };
        let q_active = (self.active_index.at(t) * 100.0).round() as i32;
        let sig = format!(
            "cmdp:{w}x{h}:{vis}:{caret}:{q_active}:{}:{}:{:?}:{:?}:{}:{:?}",
            st.query, st.placeholder, st.theme, st.accent, st.radius, st.items
        );
        Some(fnv1a64(sig.as_bytes()))
    }

    fn render_surface(&self, _node: &Node3D, canvas: &mut Canvas2D, t: f64, _use_live: bool) {
        let st = self.state.read().clone();
        let w = canvas.width();
        let h = canvas.height();
        let is_dark = st.theme == CommandPaletteTheme::Dark;
        let r = st.radius;

        let bg = if is_dark {
            Color::from_hex("#141418")
        } else {
            Color::WHITE
        };
        let border = if is_dark {
            Color::rgba(255, 255, 255, 0.14)
        } else {
            Color::rgba(24, 24, 27, 0.12)
        };
        let divider = if is_dark {
            Color::rgba(255, 255, 255, 0.08)
        } else {
            Color::rgba(24, 24, 27, 0.08)
        };
        let ink = if is_dark {
            Color::from_hex("#F4F4F5")
        } else {
            Color::from_hex("#18181B")
        };
        let muted = Color::from_hex("#71717A");
        let row_highlight_bg = if is_dark {
            Color::rgba(255, 255, 255, 0.09)
        } else {
            Color::from_hex("#F5F5F7")
        };
        let keycap_bg = if is_dark {
            Color::rgba(255, 255, 255, 0.08)
        } else {
            Color::from_hex("#F5F5F7")
        };
        let keycap_border = if is_dark {
            Color::rgba(255, 255, 255, 0.14)
        } else {
            Color::rgba(24, 24, 27, 0.12)
        };

        let header_h = 74.0;
        let footer_h = 38.0;
        let pad_x = 24.0;
        let total_chars = st.query.chars().count();
        let vis = visible_chars(self.progress.at(t), &st.query);
        let typed: String = st.query.chars().take(vis).collect();

        canvas.save();
        canvas.clip_rounded_rect(0.5, 0.5, w - 1.0, h - 1.0, r);
        canvas.fill_rounded_rect(0.5, 0.5, w - 1.0, h - 1.0, r, bg);

        if is_dark {
            canvas.fill_rect(0.0, 0.0, w, 1.25, Color::rgba(255, 255, 255, 0.12));
        }

        // Analytical search magnifier icon in header
        let icon_cx = pad_x + 12.0;
        let icon_cy = header_h * 0.5;
        canvas.stroke_circle(icon_cx - 2.0, icon_cy - 2.0, 8.5, 2.2, muted);
        canvas.draw_line(
            icon_cx + 4.5,
            icon_cy + 4.5,
            icon_cx + 10.0,
            icon_cy + 10.0,
            2.2,
            muted,
        );

        // Query input text + blinking accent caret
        let query_x = pad_x + 38.0;
        let query_style = FontStyle::sans(23.0, 500);
        if !typed.is_empty() {
            canvas.draw_text(
                &typed,
                query_x,
                header_h * 0.5,
                &query_style,
                ink,
                TextAlign::Left,
                TextBaseline::Middle,
            );
        } else {
            canvas.draw_text(
                &st.placeholder,
                query_x,
                header_h * 0.5,
                &query_style,
                muted,
                TextAlign::Left,
                TextBaseline::Middle,
            );
        }

        if is_caret_on(t, vis, total_chars) {
            let typed_w = if !typed.is_empty() {
                canvas.measure_text(&typed, &query_style).0
            } else {
                0.0
            };
            canvas.fill_rounded_rect(
                query_x + typed_w + 2.0,
                header_h * 0.5 - 13.0,
                2.5,
                26.0,
                1.25,
                st.accent,
            );
        }

        // Right-aligned ESC keycap
        let esc_w = 44.0;
        let esc_h = 26.0;
        let esc_x = w - pad_x - esc_w;
        let esc_y = (header_h - esc_h) * 0.5;
        canvas.fill_rounded_rect(esc_x, esc_y, esc_w, esc_h, 6.0, keycap_bg);
        canvas.stroke_rounded_rect(esc_x, esc_y, esc_w, esc_h, 6.0, 1.0, keycap_border);
        let esc_style = FontStyle::mono(11.0, 600);
        canvas.draw_text(
            "ESC",
            esc_x + esc_w * 0.5,
            esc_y + esc_h * 0.5 + 0.5,
            &esc_style,
            muted,
            TextAlign::Center,
            TextBaseline::Middle,
        );

        // Header divider
        canvas.fill_rect(0.0, header_h, w, 1.0, divider);

        // Command list rows
        let list_top = header_h + 12.0;
        let avail_h = (h - header_h - footer_h - 24.0).max(40.0);
        let max_visible = st
            .items
            .len()
            .min((avail_h / 52.0).floor() as usize)
            .max(1)
            .min(st.items.len());
        let row_h = (avail_h / max_visible.max(1) as f32).floor().min(56.0);
        let active_float = if !st.items.is_empty() {
            self.active_index
                .at(t)
                .clamp(0.0, (st.items.len() - 1) as f64) as f32
        } else {
            0.0
        };
        let nearest_active = active_float.round() as usize;

        // Smoothly gliding active highlight pill + left accent rail
        if !st.items.is_empty() && active_float < max_visible as f32 {
            let pill_y = list_top + active_float * row_h;
            let active_accent = st
                .items
                .get(nearest_active)
                .and_then(|it| it.accent)
                .unwrap_or(st.accent);
            canvas.fill_rounded_rect(12.0, pill_y, w - 24.0, row_h - 4.0, 12.0, row_highlight_bg);
            canvas.fill_rounded_rect(
                12.0,
                pill_y + 10.0,
                3.5,
                (row_h - 24.0).max(12.0),
                2.0,
                active_accent,
            );
        }

        let sc_style = FontStyle::mono(13.0, 600);
        let cat_style = FontStyle::sans(13.0, 500);

        for (i, item) in st.items.iter().take(max_visible).enumerate() {
            let ry = list_top + i as f32 * row_h;
            let cy = ry + (row_h - 4.0) * 0.5;
            let is_selected = i == nearest_active;
            let item_accent = item.accent.unwrap_or(st.accent);

            // Bullet dot
            let dot_color = if is_selected {
                item_accent
            } else if is_dark {
                Color::rgba(255, 255, 255, 0.22)
            } else {
                Color::rgba(24, 24, 27, 0.2)
            };
            canvas.fill_circle(pad_x + 10.0, cy, if is_selected { 4.5 } else { 3.0 }, dot_color);

            // Label
            let label_style = FontStyle::sans(18.0, if is_selected { 600 } else { 500 });
            let label_color = if is_selected {
                ink
            } else if is_dark {
                Color::from_hex("#D4D4D8")
            } else {
                Color::from_hex("#3F3F46")
            };
            canvas.draw_text(
                &item.label,
                pad_x + 28.0,
                cy,
                &label_style,
                label_color,
                TextAlign::Left,
                TextBaseline::Middle,
            );

            // Right-aligned shortcut keycap + category tag
            let mut right_x = w - pad_x;
            if let Some(sc) = &item.shortcut {
                let sc_w = canvas.measure_text(sc, &sc_style).0 + 16.0;
                let sc_h = 26.0;
                right_x -= sc_w;
                canvas.fill_rounded_rect(right_x, cy - sc_h * 0.5, sc_w, sc_h, 6.0, keycap_bg);
                canvas.stroke_rounded_rect(
                    right_x,
                    cy - sc_h * 0.5,
                    sc_w,
                    sc_h,
                    6.0,
                    1.0,
                    keycap_border,
                );
                canvas.draw_text(
                    sc,
                    right_x + sc_w * 0.5,
                    cy + 0.5,
                    &sc_style,
                    if is_selected { ink } else { muted },
                    TextAlign::Center,
                    TextBaseline::Middle,
                );
                right_x -= 12.0;
            }

            if let Some(cat) = &item.category {
                canvas.draw_text(
                    cat,
                    right_x,
                    cy,
                    &cat_style,
                    muted,
                    TextAlign::Right,
                    TextBaseline::Middle,
                );
            }
        }

        // Bottom status bar
        let footer_y = h - footer_h;
        canvas.fill_rect(
            0.0,
            footer_y,
            w,
            footer_h,
            if is_dark {
                Color::rgba(255, 255, 255, 0.03)
            } else {
                Color::from_hex("#F5F5F7")
            },
        );
        canvas.fill_rect(0.0, footer_y, w, 1.0, divider);

        let footer_left = FontStyle::sans(12.0, 500);
        canvas.draw_text(
            "↑↓ Navigate   ↵ Select",
            pad_x,
            footer_y + footer_h * 0.5,
            &footer_left,
            muted,
            TextAlign::Left,
            TextBaseline::Middle,
        );

        let footer_right = FontStyle {
            family: FontFamily::Mono,
            size: 12.0,
            weight: 600,
            italic: false,
            letter_spacing: 0.0,
        };
        canvas.draw_text(
            "⌘K",
            w - pad_x,
            footer_y + footer_h * 0.5,
            &footer_right,
            muted,
            TextAlign::Right,
            TextBaseline::Middle,
        );

        canvas.restore();

        // Precision 1px outer border
        canvas.stroke_rounded_rect(0.5, 0.5, w - 1.0, h - 1.0, r, 1.0, border);
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// Handle to a 3D `⌘K` spotlight command palette node.
#[derive(Clone)]
pub struct CommandPalette3D {
    node: Node3D,
    state: Arc<RwLock<CommandPaletteState>>,
    pub progress: Prop<f64>,
    pub active_index: Prop<f64>,
}

impl Deref for CommandPalette3D {
    type Target = Node3D;

    #[inline]
    fn deref(&self) -> &Self::Target {
        &self.node
    }
}

impl IntoNode for CommandPalette3D {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node
    }
}

impl IntoNode for &CommandPalette3D {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node.clone()
    }
}

impl CommandPalette3D {
    pub fn new(query: impl Into<String>, items: Vec<CommandItem>) -> Self {
        let state = Arc::new(RwLock::new(CommandPaletteState {
            query: query.into(),
            placeholder: "Type a command or search...".to_string(),
            items,
            theme: CommandPaletteTheme::Dark,
            accent: Color::from_hex("#FFD23F"),
            radius: 20.0,
        }));
        let progress = Prop::new(0.0_f64);
        let active_index = Prop::new(0.0_f64);
        let node = Node3D::new(CommandPaletteContent {
            state: Arc::clone(&state),
            progress: progress.clone(),
            active_index: active_index.clone(),
        })
        .size(780.0, 410.0)
        .cast_shadow(true)
        .dpr(2.0)
        .glass(GlassOptions {
            enabled: true,
            ior: 1.12,
            roughness: 0.25,
            rim_specular: 0.7,
        });
        Self {
            node,
            state,
            progress,
            active_index,
        }
    }

    pub fn placeholder(self, text: impl Into<String>) -> Self {
        self.state.write().placeholder = text.into();
        self
    }

    pub fn theme(self, theme: CommandPaletteTheme) -> Self {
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

    pub fn initial_progress(self, progress: f64) -> Self {
        self.progress.set_initial(progress);
        self
    }

    pub fn initial_active_index(self, index: f64) -> Self {
        self.active_index.set_initial(index);
        self
    }

    /// Progressively types `query` from `0 -> 1`.
    pub fn type_query(&self, tween: impl Into<Tween>) -> Action {
        let mut tw = tween.into();
        if tw.duration.is_none() {
            tw.duration = Some(0.9);
            tw.ease = Ease::Linear;
        }
        self.progress.from_to(0.0, 1.0, tw)
    }

    /// Alias for [`Self::type_query`].
    pub fn search(&self, tween: impl Into<Tween>) -> Action {
        self.type_query(tween)
    }

    /// Smoothly glides the active selection highlight to `index`.
    pub fn select(&self, idx: usize) -> Action {
        self.select_with(
            idx as f64,
            Tween::dur(0.24).ease(Ease::Spring(SpringConfig::SNAPPY)),
        )
    }

    /// Smoothly glides the active selection highlight to `idx` using a custom tween.
    pub fn select_with(&self, idx: f64, tween: impl Into<Tween>) -> Action {
        self.active_index.to(idx, tween)
    }

    // --- Fluent Node3D forwarding builders ---

    pub fn id(self, id: impl Into<String>) -> Self {
        Self {
            node: self.node.id(id),
            state: self.state,
            progress: self.progress,
            active_index: self.active_index,
        }
    }

    pub fn pos(self, x: f64, y: f64, z: f64) -> Self {
        Self {
            node: self.node.pos(x, y, z),
            state: self.state,
            progress: self.progress,
            active_index: self.active_index,
        }
    }

    pub fn rot(self, rx: f64, ry: f64, rz: f64) -> Self {
        Self {
            node: self.node.rot(rx, ry, rz),
            state: self.state,
            progress: self.progress,
            active_index: self.active_index,
        }
    }

    pub fn size(self, width: f64, height: f64) -> Self {
        Self {
            node: self.node.size(width, height),
            state: self.state,
            progress: self.progress,
            active_index: self.active_index,
        }
    }

    pub fn hidden(self) -> Self {
        Self {
            node: self.node.hidden(),
            state: self.state,
            progress: self.progress,
            active_index: self.active_index,
        }
    }

    pub fn opacity(self, opacity: f64) -> Self {
        Self {
            node: self.node.opacity(opacity),
            state: self.state,
            progress: self.progress,
            active_index: self.active_index,
        }
    }

    pub fn emissive(self, emissive: f64) -> Self {
        Self {
            node: self.node.emissive(emissive),
            state: self.state,
            progress: self.progress,
            active_index: self.active_index,
        }
    }

    pub fn bloom_boost(self, boost: f64) -> Self {
        Self {
            node: self.node.bloom_boost(boost),
            state: self.state,
            progress: self.progress,
            active_index: self.active_index,
        }
    }

    pub fn render_order(self, order: i32) -> Self {
        Self {
            node: self.node.render_order(order),
            state: self.state,
            progress: self.progress,
            active_index: self.active_index,
        }
    }

    pub fn oled(self, intensity: f32, pitch: f32) -> Self {
        Self {
            node: self.node.oled(intensity, pitch),
            state: self.state,
            progress: self.progress,
            active_index: self.active_index,
        }
    }

    pub fn cast_shadow(self, cast: bool) -> Self {
        Self {
            node: self.node.cast_shadow(cast),
            state: self.state,
            progress: self.progress,
            active_index: self.active_index,
        }
    }

    pub fn dpr(self, dpr: f32) -> Self {
        Self {
            node: self.node.dpr(dpr),
            state: self.state,
            progress: self.progress,
            active_index: self.active_index,
        }
    }

    pub fn stylize(self, stylize: bool) -> Self {
        Self {
            node: self.node.stylize(stylize),
            state: self.state,
            progress: self.progress,
            active_index: self.active_index,
        }
    }

    pub fn glass(self, opts: GlassOptions) -> Self {
        Self {
            node: self.node.glass(opts),
            state: self.state,
            progress: self.progress,
            active_index: self.active_index,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::stage::Stage;

    #[test]
    fn types_query_and_interpolates_active_row() {
        let mut stage = Stage::new();
        let pal = stage.add(CommandPalette3D::new(
            "render",
            vec![
                CommandItem::new("Render MP4").shortcut("⌘R").category("Export"),
                CommandItem::new("Open Stage").shortcut("⌘O").category("Scene"),
                CommandItem::new("Toggle Look").shortcut("⌘L").category("GPU"),
            ],
        ));
        stage.act(|a| {
            a.run(pal.type_query(Tween::dur(0.6).linear()));
            a.at_action(0.2, pal.select(2));
        });
        stage.seek(0.3);
        assert!((pal.progress.value() - 0.5).abs() < 1e-6);
        assert!(pal.active_index.value() > 0.0);
        stage.seek(1.0);
        assert!((pal.progress.value() - 1.0).abs() < 1e-6);
        assert!((pal.active_index.value() - 2.0).abs() < 1e-2);
    }

    #[test]
    fn renders_dark_and_light_palettes() {
        let items = vec![
            CommandItem::new("Build Scene").shortcut("⌘B").category("Core"),
            CommandItem::new("Export Video").shortcut("⌘E").category("IO"),
        ];
        for theme in [CommandPaletteTheme::Dark, CommandPaletteTheme::Light] {
            let pal = CommandPalette3D::new("exp", items.clone())
                .theme(theme)
                .initial_progress(0.8)
                .initial_active_index(1.0);
            let mut canvas = Canvas2D::new(780.0, 410.0, 1.0);
            pal.content()
                .render_surface(&pal, &mut canvas, 0.0, false);
            assert!(canvas.as_premul_rgba().iter().any(|&b| b > 0));
        }
    }
}
