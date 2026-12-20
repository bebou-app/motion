//! Living 3D desktop/browser window frame with reactive `title`, GPU-cached surface hashing,
//! `pop_out`/`pop_in` Z-elevation helpers, and automatic soft cast shadows for elevated children.

use std::any::Any;
use std::sync::Arc;

use parking_lot::RwLock;

use crate::canvas::{Canvas2D, FontStyle, TextAlign, TextBaseline};
use crate::math::Color;
use crate::reactive::{Action, AnyProp, Prop, action_all};
use crate::stage::{Node3D, NodeContent};
use crate::units::{Spring, Tween};

use super::{
    eval_bool, eval_f64, eval_string, fnv1a64_init, hash_color, hash_f32, hash_i64, hash_str,
    hash_u8, hash_u64,
};

#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Hash)]
pub enum WindowTheme {
    #[default]
    Light,
    Dark,
}

#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Hash)]
pub enum WindowChrome {
    #[default]
    MacOs,
    Browser,
    Minimal,
}

#[derive(Clone, Debug)]
struct WindowConfig {
    url: String,
    theme: WindowTheme,
    chrome: WindowChrome,
    radius: f32,
    fill: Option<Color>,
    border_color: Option<Color>,
    title_bar_height: Option<f32>,
}

impl Default for WindowConfig {
    fn default() -> Self {
        Self {
            url: String::new(),
            theme: WindowTheme::Light,
            chrome: WindowChrome::MacOs,
            radius: 14.0,
            fill: None,
            border_color: None,
            title_bar_height: None,
        }
    }
}

impl WindowConfig {
    #[inline]
    fn resolved_fill(&self) -> Color {
        self.fill.unwrap_or(match self.theme {
            WindowTheme::Dark => Color::from_hex("#18181B"),
            WindowTheme::Light => Color::from_hex("#FFFFFF"),
        })
    }

    #[inline]
    fn resolved_border(&self) -> Color {
        self.border_color.unwrap_or(match self.theme {
            WindowTheme::Dark => Color::rgba(255, 255, 255, 0.14),
            WindowTheme::Light => Color::rgba(24, 24, 27, 0.12),
        })
    }

    #[inline]
    fn resolved_title_bar_height(&self) -> f32 {
        match self.title_bar_height {
            Some(h) => h.max(0.0),
            None => match self.chrome {
                WindowChrome::Minimal => 0.0,
                WindowChrome::MacOs | WindowChrome::Browser => 40.0,
            },
        }
    }
}

struct Window3DContent {
    title: Prop<String>,
    cfg: Arc<RwLock<WindowConfig>>,
}

impl NodeContent for Window3DContent {
    fn kind_name(&self) -> &'static str {
        "window3d"
    }

    fn extra_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![Arc::new(self.title.clone())]
    }

    fn dirty_hash(&self, node: &Node3D, t: f64, use_live: bool) -> Option<u64> {
        let cfg = self.cfg.read();
        let w = eval_f64(&node.width, t, use_live).round() as i64;
        let h = eval_f64(&node.height, t, use_live).round() as i64;
        let title_str = eval_string(&self.title, t, use_live);

        let mut key = fnv1a64_init();
        key = hash_str(key, "win");
        key = hash_i64(key, w);
        key = hash_i64(key, h);
        key = hash_u8(key, cfg.theme as u8);
        key = hash_u8(key, cfg.chrome as u8);
        key = hash_f32(key, cfg.radius);
        key = hash_f32(key, cfg.resolved_title_bar_height());
        key = hash_color(key, cfg.resolved_fill());
        key = hash_color(key, cfg.resolved_border());
        key = hash_str(key, &title_str);
        key = hash_str(key, &cfg.url);

        for child in node.children() {
            if !eval_bool(&child.visible, t, use_live) {
                continue;
            }
            let cz = eval_f64(&child.z, t, use_live);
            if cz <= 0.5 {
                continue;
            }
            let cop = eval_f64(&child.opacity, t, use_live);
            if cop <= 0.01 {
                continue;
            }
            let cx = (eval_f64(&child.x, t, use_live) * 2.0).round() as i64;
            let cy = (eval_f64(&child.y, t, use_live) * 2.0).round() as i64;
            let qz = (cz * 2.0).round() as i64;
            let qop = (cop * 100.0).round() as i64;
            let cw = (eval_f64(&child.width, t, use_live) * eval_f64(&child.scale_x, t, use_live))
                .round() as i64;
            let ch = (eval_f64(&child.height, t, use_live) * eval_f64(&child.scale_y, t, use_live))
                .round() as i64;
            key = hash_u64(key, child.uid());
            key = hash_i64(key, cx);
            key = hash_i64(key, cy);
            key = hash_i64(key, qz);
            key = hash_i64(key, qop);
            key = hash_i64(key, cw);
            key = hash_i64(key, ch);
        }

        Some(key)
    }

    fn render_surface(&self, node: &Node3D, canvas: &mut Canvas2D, t: f64, use_live: bool) {
        let cfg = self.cfg.read();
        let w = canvas.width();
        let h = canvas.height();
        let is_dark = cfg.theme == WindowTheme::Dark;
        let fill = cfg.resolved_fill();
        let border_color = cfg.resolved_border();
        let tb_h = cfg.resolved_title_bar_height();
        let radius = cfg.radius;
        let title_str = eval_string(&self.title, t, use_live);

        canvas.save();
        canvas.fill_rounded_rect(0.5, 0.5, w - 1.0, h - 1.0, radius, fill);
        canvas.clip_rounded_rect(0.5, 0.5, w - 1.0, h - 1.0, radius);

        // Title bar / browser chrome
        if cfg.chrome != WindowChrome::Minimal && tb_h > 0.0 {
            let bar_bg = if is_dark {
                Color::from_hex("#202024")
            } else {
                Color::from_hex("#F5F5F7")
            };
            canvas.fill_rect(0.0, 0.0, w, tb_h, bar_bg);

            // Divider line
            let div_color = if is_dark {
                Color::rgba(255, 255, 255, 0.08)
            } else {
                Color::rgba(24, 24, 27, 0.08)
            };
            canvas.fill_rect(0.0, tb_h - 1.0, w, 1.0, div_color);

            // macOS traffic lights
            let dot_y = tb_h * 0.5;
            const DOT_COLORS: [&str; 3] = ["#FF5F56", "#FFBD2E", "#27C93F"];
            for (i, hex) in DOT_COLORS.iter().enumerate() {
                canvas.fill_circle(20.0 + i as f32 * 20.0, dot_y, 6.0, Color::from_hex(hex));
            }

            if cfg.chrome == WindowChrome::Browser {
                let bar_w = (w * 0.46).clamp(160.0, 480.0);
                let bar_h = 26.0_f32.min((tb_h - 12.0).max(0.0));
                let bar_x = (w - bar_w) * 0.5;
                let bar_y = (tb_h - bar_h) * 0.5;
                let pill_bg = if is_dark {
                    Color::from_hex("#27272A")
                } else {
                    Color::from_hex("#FFFFFF")
                };
                let pill_border = if is_dark {
                    Color::rgba(255, 255, 255, 0.1)
                } else {
                    Color::rgba(24, 24, 27, 0.1)
                };
                canvas.fill_rounded_rect(bar_x, bar_y, bar_w, bar_h, 7.0, pill_bg);
                canvas.stroke_rounded_rect(bar_x, bar_y, bar_w, bar_h, 7.0, 1.0, pill_border);

                let label = if !cfg.url.is_empty() {
                    cfg.url.as_str()
                } else {
                    title_str.as_str()
                };
                if !label.is_empty() {
                    let fg = if is_dark {
                        Color::from_hex("#A1A1AA")
                    } else {
                        Color::from_hex("#52525B")
                    };
                    let style = FontStyle::sans(12.0, 500);
                    canvas.save();
                    canvas.clip_rect(bar_x + 10.0, bar_y, (bar_w - 20.0).max(0.0), bar_h);
                    canvas.draw_text(
                        label,
                        w * 0.5,
                        tb_h * 0.5 + 0.5,
                        &style,
                        fg,
                        TextAlign::Center,
                        TextBaseline::Middle,
                    );
                    canvas.restore();
                }
            } else if !title_str.is_empty() {
                let fg = if is_dark {
                    Color::from_hex("#E4E4E7")
                } else {
                    Color::from_hex("#18181B")
                };
                let style = FontStyle::sans(13.0, 600);
                canvas.save();
                canvas.clip_rect(80.0, 0.0, (w - 160.0).max(0.0), tb_h);
                canvas.draw_text(
                    &title_str,
                    w * 0.5,
                    tb_h * 0.5 + 0.5,
                    &style,
                    fg,
                    TextAlign::Center,
                    TextBaseline::Middle,
                );
                canvas.restore();
            }
        }

        // Automatic soft cast shadows for elevated direct children (child.z > 0.5)
        for child in node.children() {
            if !eval_bool(&child.visible, t, use_live) {
                continue;
            }
            let cz = eval_f64(&child.z, t, use_live) as f32;
            if cz <= 0.5 {
                continue;
            }
            let cop = (eval_f64(&child.opacity, t, use_live) as f32).clamp(0.0, 1.0);
            if cop <= 0.01 {
                continue;
            }

            let cw = (eval_f64(&child.width, t, use_live) as f32
                * (eval_f64(&child.scale_x, t, use_live) as f32).abs())
            .max(16.0);
            let ch = (eval_f64(&child.height, t, use_live) as f32
                * (eval_f64(&child.scale_y, t, use_live) as f32).abs())
            .max(16.0);
            let cx = w * 0.5 + eval_f64(&child.x, t, use_live) as f32;
            let cy = h * 0.5 - eval_f64(&child.y, t, use_live) as f32;

            let atten = 1.0 / (1.0 + cz / 120.0);
            let shadow_alpha = ((if is_dark { 0.44 } else { 0.24 }) * atten * cop).clamp(0.0, 0.48);
            let blur = (8.0 + cz * 0.52).clamp(4.0, 72.0);
            let offset_y = (cz * 0.26).clamp(2.0, 48.0);
            let corner_r = 12.0_f32.min(cw * 0.1).min(ch * 0.1);

            canvas.draw_drop_shadow_rounded_rect(
                cx - cw * 0.5,
                cy - ch * 0.5,
                cw,
                ch,
                corner_r,
                0.0,
                offset_y,
                blur,
                Color::rgba(0, 0, 0, shadow_alpha),
            );
            canvas.fill_rounded_rect(
                cx - cw * 0.5,
                cy - ch * 0.5,
                cw,
                ch,
                corner_r,
                Color::rgba(0, 0, 0, shadow_alpha * 0.4),
            );
        }

        canvas.restore();

        // Crisp 1px outer border
        canvas.stroke_rounded_rect(0.5, 0.5, w - 1.0, h - 1.0, radius, 1.0, border_color);
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// Typed handle for a 3D desktop/browser window frame.
#[derive(Clone)]
pub struct Window3D {
    pub node: Node3D,
    pub title: Prop<String>,
    cfg: Arc<RwLock<WindowConfig>>,
}

impl_node_builders!(Window3D);

impl Window3D {
    pub fn new(title: impl Into<String>) -> Self {
        let title_prop = Prop::new(title.into());
        let cfg = Arc::new(RwLock::new(WindowConfig::default()));
        let content = Window3DContent {
            title: title_prop.clone(),
            cfg: Arc::clone(&cfg),
        };
        let node = Node3D::new(content).size(960.0, 600.0).cast_shadow(true);
        Self {
            node,
            title: title_prop,
            cfg,
        }
    }

    pub fn url(self, url: impl Into<String>) -> Self {
        self.cfg.write().url = url.into();
        self
    }

    pub fn theme(self, theme: WindowTheme) -> Self {
        self.cfg.write().theme = theme;
        self
    }

    pub fn chrome(self, chrome: WindowChrome) -> Self {
        self.cfg.write().chrome = chrome;
        self
    }

    pub fn radius(self, radius: f32) -> Self {
        self.cfg.write().radius = radius.max(0.0);
        self
    }

    pub fn fill(self, color: impl Into<Color>) -> Self {
        self.cfg.write().fill = Some(color.into());
        self
    }

    pub fn border_color(self, color: impl Into<Color>) -> Self {
        self.cfg.write().border_color = Some(color.into());
        self
    }

    pub fn title_bar_height(self, height: f32) -> Self {
        self.cfg.write().title_bar_height = Some(height.max(0.0));
        self
    }

    /// Elevates a child card/panel off the window surface along `+Z` with a subtle scale lift.
    pub fn pop_out(&self, child: &Node3D, z: f64, scale: f64, tween: impl Into<Tween>) -> Action {
        let tw = tween.into();
        action_all(vec![child.z.to(z, tw), child.scale.to(scale, tw)])
    }

    /// Elevates a child using the TypeScript defaults (`z = 64`, `scale = 1.03`, `Spring::snappy()`).
    pub fn pop_out_default(&self, child: &Node3D) -> Action {
        self.pop_out(child, 64.0, 1.03, Spring::snappy())
    }

    /// Returns an elevated child back onto the window surface (`z = 0`, `scale = 1`).
    pub fn pop_in(&self, child: &Node3D, tween: impl Into<Tween>) -> Action {
        let tw = tween.into();
        action_all(vec![child.z.to(0.0, tw), child.scale.to(1.0, tw)])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::reactive::compile_act;
    use crate::stage::Stage;

    #[test]
    fn renders_macos_and_browser_windows_and_child_shadows() {
        let win = Window3D::new("bebou.app")
            .chrome(WindowChrome::Browser)
            .url("https://bebou.app")
            .theme(WindowTheme::Light)
            .size(640.0, 400.0);
        let child = Node3D::group().id("card").size(200.0, 120.0).pos(0.0, 0.0, 60.0);
        win.add(&child);

        let h0 = win.content().dirty_hash(&win, 0.0, false).unwrap();
        let mut canvas = Canvas2D::new(640.0, 400.0, 1.0);
        win.content().render_surface(&win, &mut canvas, 0.0, false);

        // Traffic light red dot at (20, 20)
        let idx = ((20 * 640 + 20) * 4) as usize;
        let px = &canvas.as_premul_rgba()[idx..idx + 4];
        assert!(px[0] > 230 && px[1] < 120 && px[3] > 240, "expected red dot, got {px:?}");

        // Shadow darkens center under elevated child
        let c_idx = ((210 * 640 + 320) * 4) as usize;
        let c_px = &canvas.as_premul_rgba()[c_idx..c_idx + 4];
        assert!(c_px[0] < 245, "expected shadow darkening under child, got {c_px:?}");

        // Dirty hash changes when elevated child moves
        child.z.set_initial(100.0);
        let h1 = win.content().dirty_hash(&win, 0.0, false).unwrap();
        assert_ne!(h0, h1);
    }

    #[test]
    fn pop_out_and_pop_in_animate_z_and_scale() {
        let mut stage = Stage::new();
        let win = stage.add(Window3D::new("Demo").theme(WindowTheme::Dark));
        let child = Node3D::group().id("floating").size(180.0, 100.0);
        win.add(&child);

        compile_act(
            |a| {
                a.run(win.pop_out(&child, 64.0, 1.03, Spring::snappy()));
            },
            0.0,
        );
        let end = child.z.compiled_end();
        assert!(end > 0.0);
        child.z.seek(end);
        child.scale_x.seek(end);
        assert!((child.z.value() - 64.0).abs() < 0.5);
        assert!((child.scale_x.value() - 1.03).abs() < 0.01);

        compile_act(
            |a| {
                a.run(win.pop_in(&child, 0.3));
            },
            end,
        );
        child.z.seek(end + 0.3);
        child.scale_x.seek(end + 0.3);
        assert!(child.z.value().abs() < 0.01);
        assert!((child.scale_x.value() - 1.0).abs() < 0.01);
    }
}
