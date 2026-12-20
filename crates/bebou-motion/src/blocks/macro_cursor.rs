//! High-resolution luminous 3D macro pointer cursor with OLED RGB subpixel matrix.

use std::any::Any;
use std::ops::Deref;
use std::sync::Arc;

use parking_lot::RwLock;

use crate::canvas::Canvas2D;
use crate::math::{Color, clamp, fnv1a64};
use crate::reactive::{Action, AnyProp, Prop, action_chain};
use crate::stage::{IntoNode, Node3D, NodeContent, OledOptions};
use crate::units::DurationExt;

/// Exact 4-point sharp pointer arrow polygon in reference 360px space.
pub const MACRO_CURSOR_POINTS: [(f32, f32); 4] = [
    (-76.0, -118.0), // tip
    (-10.0, 114.0),  // bottom-left wing
    (32.0, 34.0),    // inner notch
    (116.0, -2.0),   // right wing
];

/// Construction options for [`MacroCursor`].
#[derive(Clone, Debug)]
pub struct MacroCursorOptions {
    pub width: f64,
    pub height: f64,
    pub fill_color: Color,
    pub stroke_color: Color,
    pub glow_color: Color,
    pub fill_opacity: f64,
    pub stroke_width: f64,
    pub oled_matrix: bool,
    pub oled_pitch: f32,
    pub oled_intensity: f32,
    pub emissive: f64,
    pub bloom_boost: f64,
    pub render_order: i32,
}

impl Default for MacroCursorOptions {
    fn default() -> Self {
        Self {
            width: 360.0,
            height: 360.0,
            fill_color: Color::from_hex("#F1F5FF"),
            stroke_color: Color::from_hex("#DCEAFF"),
            glow_color: Color::from_hex("#60A5FA"),
            fill_opacity: 0.22,
            stroke_width: 10.0,
            oled_matrix: true,
            oled_pitch: 5.2,
            oled_intensity: 0.92,
            emissive: 0.35,
            bloom_boost: 0.45,
            render_order: 90,
        }
    }
}

struct MacroCursorState {
    fill_color: Color,
    stroke_color: Color,
    glow_color: Color,
    stroke_width: f32,
}

struct MacroCursorContent {
    state: RwLock<MacroCursorState>,
    fill_opacity: Prop<f64>,
    pressed: Prop<f64>,
}

impl NodeContent for MacroCursorContent {
    fn kind_name(&self) -> &'static str {
        "macroCursor"
    }

    fn extra_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![
            Arc::new(self.fill_opacity.clone()),
            Arc::new(self.pressed.clone()),
        ]
    }

    fn dirty_hash(&self, node: &Node3D, t: f64, use_live: bool) -> Option<u64> {
        let w = if use_live { node.width.value() } else { node.width.at(t) }.round() as i64;
        let h = if use_live { node.height.value() } else { node.height.at(t) }.round() as i64;
        let fill_q = (clamp(
            if use_live {
                self.fill_opacity.value()
            } else {
                self.fill_opacity.at(t)
            },
            0.0,
            1.0,
        ) * 100.0)
            .round() as i64;
        let press_q = (clamp(
            if use_live {
                self.pressed.value()
            } else {
                self.pressed.at(t)
            },
            0.0,
            1.0,
        ) * 100.0)
            .round() as i64;
        let st = self.state.read();
        let sig = format!(
            "macroCursor:{w}x{h}:{fill_q}:{press_q}:{}:{}:{}:{}",
            st.fill_color.to_hex(),
            st.stroke_color.to_hex(),
            st.glow_color.to_hex(),
            st.stroke_width.to_bits()
        );
        Some(fnv1a64(sig.as_bytes()))
    }

    fn render_surface(&self, _node: &Node3D, canvas: &mut Canvas2D, t: f64, use_live: bool) {
        canvas.clear(Color::TRANSPARENT);
        let w = canvas.width();
        let h = canvas.height();
        let fill_op = clamp(
            if use_live {
                self.fill_opacity.value()
            } else {
                self.fill_opacity.at(t)
            },
            0.0,
            1.0,
        ) as f32;
        let press = clamp(
            if use_live {
                self.pressed.value()
            } else {
                self.pressed.at(t)
            },
            0.0,
            1.0,
        ) as f32;
        let s = (w.min(h) / 360.0) * (1.0 - press * 0.12);
        let st = self.state.read();

        canvas.save();
        canvas.translate(w * 0.5, h * 0.5);
        canvas.scale(s, s);

        // Internal blue/white gradient sheen (translucent macro outline -> solid bright arrow)
        canvas.fill_polygon(&MACRO_CURSOR_POINTS, st.fill_color.with_alpha(0.14 + fill_op * 0.86));

        // Outer optical halation rim pass
        canvas.save();
        canvas.set_alpha(0.28);
        canvas.stroke_polygon(&MACRO_CURSOR_POINTS, st.stroke_width * 2.8, st.glow_color);
        canvas.set_alpha(0.58);
        canvas.stroke_polygon(&MACRO_CURSOR_POINTS, st.stroke_width * 2.1, st.glow_color);
        canvas.restore();

        // Razor-sharp inner glowing rim stroke
        canvas.stroke_polygon(&MACRO_CURSOR_POINTS, st.stroke_width, st.stroke_color);

        canvas.restore();
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

struct SharedMacroCursorContent(Arc<MacroCursorContent>);

impl NodeContent for SharedMacroCursorContent {
    fn kind_name(&self) -> &'static str {
        self.0.kind_name()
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
    fn as_any(&self) -> &dyn Any {
        self.0.as_any()
    }
}

/// Luminous 3D macro pointer cursor handle with OLED subpixel matrix enabled by default.
#[derive(Clone)]
pub struct MacroCursor {
    node: Node3D,
    content: Arc<MacroCursorContent>,
    pub fill_opacity: Prop<f64>,
    pub pressed: Prop<f64>,
}

impl Deref for MacroCursor {
    type Target = Node3D;
    #[inline]
    fn deref(&self) -> &Self::Target {
        &self.node
    }
}

impl IntoNode for MacroCursor {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node
    }
}

impl IntoNode for &MacroCursor {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node.clone()
    }
}

impl Default for MacroCursor {
    fn default() -> Self {
        Self::new(MacroCursorOptions::default())
    }
}

impl MacroCursor {
    pub fn new(opts: MacroCursorOptions) -> Self {
        let fill_opacity = Prop::new(clamp(opts.fill_opacity, 0.0, 1.0));
        let pressed = Prop::new(0.0);

        let content = Arc::new(MacroCursorContent {
            state: RwLock::new(MacroCursorState {
                fill_color: opts.fill_color,
                stroke_color: opts.stroke_color,
                glow_color: opts.glow_color,
                stroke_width: opts.stroke_width as f32,
            }),
            fill_opacity: fill_opacity.clone(),
            pressed: pressed.clone(),
        });

        let mut node = Node3D::new(SharedMacroCursorContent(Arc::clone(&content)))
            .size(opts.width, opts.height)
            .emissive(opts.emissive)
            .bloom_boost(opts.bloom_boost)
            .render_order(opts.render_order)
            .cast_shadow(false)
            .dpr(2.0);
        if opts.oled_matrix {
            node = node.oled_opts(OledOptions::new(opts.oled_intensity, opts.oled_pitch));
        }

        Self {
            node,
            content,
            fill_opacity,
            pressed,
        }
    }

    /// Crisp tactile press-and-release scale dip (`1 -> 0.88 -> 1`).
    pub fn click_dip(&self, press_dur: f64, release_dur: f64) -> Action {
        action_chain(vec![
            self.pressed.to(1.0, press_dur.s().out_cubic()),
            self.pressed.to(0.0, release_dur.s().snappy()),
        ])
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

    pub fn fill_opacity_val(self, op: f64) -> Self {
        self.fill_opacity.set_initial(clamp(op, 0.0, 1.0));
        self
    }

    pub fn stroke_width(self, w: f64) -> Self {
        self.content.state.write().stroke_width = w as f32;
        self
    }

    pub fn colors(
        self,
        fill: impl Into<Color>,
        stroke: impl Into<Color>,
        glow: impl Into<Color>,
    ) -> Self {
        {
            let mut st = self.content.state.write();
            st.fill_color = fill.into();
            st.stroke_color = stroke.into();
            st.glow_color = glow.into();
        }
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::stage::Stage;

    #[test]
    fn oled_defaults_arrow_points_and_click_dip() {
        assert_eq!(
            MACRO_CURSOR_POINTS,
            [(-76.0, -118.0), (-10.0, 114.0), (32.0, 34.0), (116.0, -2.0)]
        );

        let cursor = MacroCursor::default().id("cursor");
        assert_eq!(cursor.oled_config(), Some(OledOptions::new(0.92, 5.2)));
        assert_eq!(cursor.render_order_value(), 90);
        assert!((cursor.fill_opacity.initial() - 0.22).abs() < 1e-6);

        let mut stage = Stage::new();
        stage.add(cursor.clone());
        stage.act(|a| {
            a.run(cursor.click_dip(0.08, 0.16));
        });

        stage.seek(0.08);
        assert!((cursor.pressed.value() - 1.0).abs() < 1e-4);
        stage.seek(0.24);
        assert!(cursor.pressed.value() < 0.25);
        stage.seek(0.80);
        assert!(cursor.pressed.value().abs() < 1e-3);

        let mut c = Canvas2D::new(360.0, 360.0, 1.0);
        cursor.content().render_surface(&cursor, &mut c, 0.08, false);
    }
}
