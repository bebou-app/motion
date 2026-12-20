//! 3D macOS-style vector cursor that glides with minimum-jerk trajectories onto tilted/nested
//! 3D surfaces and triggers tactile press scale-dips + expanding click ripple rings.

use std::any::Any;
use std::sync::Arc;

use parking_lot::RwLock;

use crate::canvas::Canvas2D;
use crate::math::{Color, Ease, Vec3};
use crate::reactive::{
    Action, AnyProp, Prop, action_all, action_chain, action_deferred, action_wait,
    resolve_ease_duration,
};
use crate::stage::{Node3D, NodeContent};
use crate::units::{Spring, Tween};

use super::{eval_f64, fnv1a64_init, hash_color, hash_i64, hash_str, with_alpha};

/// Options for [`Cursor3D::move_to`].
#[derive(Clone, Debug)]
pub struct CursorMoveOptions {
    pub offset_x: f64,
    pub offset_y: f64,
    pub z_offset: f64,
    pub duration: f64,
    pub ease: Ease,
    pub delay: f64,
}

impl Default for CursorMoveOptions {
    fn default() -> Self {
        Self {
            offset_x: 0.0,
            offset_y: 0.0,
            z_offset: 2.0,
            duration: 0.65,
            ease: Ease::MinimumJerk,
            delay: 0.0,
        }
    }
}

/// Options for [`Cursor3D::click`].
#[derive(Clone, Debug)]
pub struct CursorClickOptions {
    pub offset_x: f64,
    pub offset_y: f64,
    pub z_offset: f64,
    pub duration: f64,
    pub press_duration: f64,
    pub release_duration: f64,
    pub ripple_duration: f64,
    pub target_dip_scale: f64,
    pub delay: f64,
}

impl Default for CursorClickOptions {
    fn default() -> Self {
        Self {
            offset_x: 0.0,
            offset_y: 0.0,
            z_offset: 2.0,
            duration: 0.65,
            press_duration: 0.09,
            release_duration: 0.16,
            ripple_duration: 0.42,
            target_dip_scale: 0.94,
            delay: 0.0,
        }
    }
}

/// Target for [`Cursor3D::move_to`]: either a fixed world-space [`Vec3`] or a scene-graph [`Node3D`].
#[derive(Clone, Debug)]
pub enum CursorTarget {
    Point(Vec3),
    Node(Node3D),
}

impl From<Vec3> for CursorTarget {
    #[inline]
    fn from(p: Vec3) -> Self {
        Self::Point(p)
    }
}

impl From<Node3D> for CursorTarget {
    #[inline]
    fn from(n: Node3D) -> Self {
        Self::Node(n)
    }
}

impl From<&Node3D> for CursorTarget {
    #[inline]
    fn from(n: &Node3D) -> Self {
        Self::Node(n.clone())
    }
}

#[derive(Clone, Debug)]
struct CursorConfig {
    color: Color,
    outline_color: Color,
    ripple_color: Color,
}

impl Default for CursorConfig {
    fn default() -> Self {
        Self {
            color: Color::from_hex("#18181B"),
            outline_color: Color::from_hex("#FFFFFF"),
            ripple_color: Color::from_hex("#2563EB"),
        }
    }
}

struct Cursor3DContent {
    ripple_progress: Prop<f64>,
    pressed: Prop<f64>,
    cfg: Arc<RwLock<CursorConfig>>,
}

impl NodeContent for Cursor3DContent {
    fn kind_name(&self) -> &'static str {
        "cursor3d"
    }

    fn extra_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![
            Arc::new(self.ripple_progress.clone()),
            Arc::new(self.pressed.clone()),
        ]
    }

    fn dirty_hash(&self, node: &Node3D, t: f64, use_live: bool) -> Option<u64> {
        let cfg = self.cfg.read();
        let w = eval_f64(&node.width, t, use_live).round() as i64;
        let h = eval_f64(&node.height, t, use_live).round() as i64;
        let ripple = (eval_f64(&self.ripple_progress, t, use_live).clamp(0.0, 1.0) * 100.0).round()
            as i64;
        let press =
            (eval_f64(&self.pressed, t, use_live).clamp(0.0, 1.0) * 100.0).round() as i64;

        let mut key = fnv1a64_init();
        key = hash_str(key, "cursor");
        key = hash_i64(key, w);
        key = hash_i64(key, h);
        key = hash_i64(key, ripple);
        key = hash_i64(key, press);
        key = hash_color(key, cfg.color);
        key = hash_color(key, cfg.outline_color);
        key = hash_color(key, cfg.ripple_color);
        Some(key)
    }

    fn render_surface(&self, _node: &Node3D, canvas: &mut Canvas2D, t: f64, use_live: bool) {
        let cfg = self.cfg.read();
        let w = canvas.width();
        let h = canvas.height();
        let cx = w * 0.5;
        let cy = h * 0.5;
        let ripple = (eval_f64(&self.ripple_progress, t, use_live) as f32).clamp(0.0, 1.0);
        let press = (eval_f64(&self.pressed, t, use_live) as f32).clamp(0.0, 1.0);

        // Expanding circular click ripple ring centered on pointer tip
        if ripple > 0.001 && ripple < 0.999 {
            let max_r = w.min(h) * 0.44;
            let radius = 3.0 + ripple * max_r;
            let alpha = (1.0 - ripple) * 0.7;
            let lw = (2.8 * (1.0 - ripple * 0.6)).max(1.2);
            canvas.save();
            canvas.set_alpha(alpha);
            canvas.stroke_circle(cx, cy, radius, lw, cfg.ripple_color);
            canvas.restore();
        }

        // Crisp vector macOS arrow pointer anchored with tip at (cx, cy)
        let s = (w.min(h) / 64.0) * (1.0 - press * 0.08);
        const ARROW: [(f32, f32); 7] = [
            (0.0, 0.0),
            (0.0, 22.0),
            (5.6, 16.8),
            (9.4, 24.4),
            (12.8, 22.7),
            (9.1, 15.2),
            (16.2, 15.2),
        ];

        canvas.save();
        canvas.translate(cx, cy);
        canvas.scale(s, s);

        // Soft offset drop shadow matching Canvas2D shadowOffsetY=2, shadowBlur=4, rgba(0,0,0,0.28)
        let shadow_pts: Vec<(f32, f32)> = ARROW.iter().map(|&(x, y)| (x, y + 2.0)).collect();
        canvas.fill_polygon(&shadow_pts, with_alpha(Color::BLACK, 0.14));
        let shadow_pts_soft: Vec<(f32, f32)> =
            ARROW.iter().map(|&(x, y)| (x + 0.3, y + 2.5)).collect();
        canvas.fill_polygon(&shadow_pts_soft, with_alpha(Color::BLACK, 0.09));

        canvas.fill_polygon(&ARROW, cfg.color);
        canvas.stroke_polygon(&ARROW, 1.8, cfg.outline_color);
        canvas.restore();
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// Typed handle for a 3D macOS-style animated pointer with click ripple.
#[derive(Clone)]
pub struct Cursor3D {
    pub node: Node3D,
    pub ripple_progress: Prop<f64>,
    pub pressed: Prop<f64>,
    cfg: Arc<RwLock<CursorConfig>>,
}

impl_node_builders!(Cursor3D);

impl Default for Cursor3D {
    fn default() -> Self {
        Self::new()
    }
}

impl Cursor3D {
    pub fn new() -> Self {
        let ripple_progress = Prop::new(0.0);
        let pressed = Prop::new(0.0);
        let cfg = Arc::new(RwLock::new(CursorConfig::default()));
        let content = Cursor3DContent {
            ripple_progress: ripple_progress.clone(),
            pressed: pressed.clone(),
            cfg: Arc::clone(&cfg),
        };
        let node = Node3D::new(content)
            .size(64.0, 64.0)
            .render_order(100)
            .cast_shadow(false);
        Self {
            node,
            ripple_progress,
            pressed,
            cfg,
        }
    }

    pub fn color(self, color: impl Into<Color>) -> Self {
        self.cfg.write().color = color.into();
        self
    }

    pub fn outline_color(self, color: impl Into<Color>) -> Self {
        self.cfg.write().outline_color = color.into();
        self
    }

    pub fn ripple_color(self, color: impl Into<Color>) -> Self {
        self.cfg.write().ripple_color = color.into();
        self
    }

    /// Moves the cursor smoothly (default `Ease::MinimumJerk`) to a world point or [`Node3D`].
    /// When targeting a node, evaluates `target.world_matrix(Some(arrival_time))`.
    pub fn move_to(&self, target: impl Into<CursorTarget>, opts: CursorMoveOptions) -> Action {
        let target = target.into();
        let position = self.node.position.clone();
        action_deferred(move |start_time| {
            let delay = opts.delay.max(0.0);
            let tween = Tween::dur(opts.duration).ease(opts.ease).delay(delay);
            match &target {
                CursorTarget::Node(node) => {
                    let arrival_time =
                        start_time + delay + resolve_ease_duration(opts.ease, Some(opts.duration));
                    let wm = node.world_matrix(Some(arrival_time));
                    let p = wm.transform_point(Vec3::new(
                        opts.offset_x as f32,
                        opts.offset_y as f32,
                        opts.z_offset as f32,
                    ));
                    position.to(Vec3::new(p[0], p[1], p[2]), tween)
                }
                CursorTarget::Point(pt) => position.to(
                    Vec3::new(
                        pt.x + opts.offset_x as f32,
                        pt.y + opts.offset_y as f32,
                        pt.z + opts.z_offset as f32,
                    ),
                    tween,
                ),
            }
        })
    }

    /// Optionally glides to `target`, then performs a tactile press (`pressed` 0->1->0,
    /// cursor scale 1->0.86->1, `target.scale` 1->`target_dip_scale`->1) + expanding click ripple.
    pub fn click(&self, target: Option<&Node3D>, opts: CursorClickOptions) -> Action {
        let me = self.clone();
        let target_owned = target.cloned();
        action_deferred(move |_start_time| {
            let press_dur = opts.press_duration;
            let release_dur = opts.release_duration;
            let ripple_dur = opts.ripple_duration;
            let dip_scale = opts.target_dip_scale;
            let delay = opts.delay.max(0.0);

            let mut press_actions = vec![
                me.pressed.to(1.0, Tween::dur(press_dur).out_cubic()),
                me.node.scale.to(0.86, Tween::dur(press_dur).out_cubic()),
            ];
            if let Some(ref tgt) = target_owned {
                press_actions.push(
                    tgt.scale
                        .to(dip_scale, Tween::dur(press_dur).ease(Ease::Spring(Spring::snappy()))),
                );
            }

            let mut release_actions = vec![
                me.pressed.to(0.0, Tween::dur(release_dur).out_cubic()),
                me.node
                    .scale
                    .to(1.0, Tween::dur(release_dur).ease(Ease::Spring(Spring::snappy()))),
                me.ripple_progress
                    .from_to(0.0, 1.0, Tween::dur(ripple_dur).out_cubic()),
            ];
            if let Some(ref tgt) = target_owned {
                release_actions.push(
                    tgt.scale
                        .to(1.0, Tween::dur(release_dur).ease(Ease::Spring(Spring::snappy()))),
                );
            }

            let mut sequence = Vec::new();
            if let Some(ref tgt) = target_owned {
                sequence.push(me.move_to(
                    tgt,
                    CursorMoveOptions {
                        offset_x: opts.offset_x,
                        offset_y: opts.offset_y,
                        z_offset: opts.z_offset,
                        duration: opts.duration,
                        ease: Ease::MinimumJerk,
                        delay,
                    },
                ));
            } else if delay > 0.0 {
                sequence.push(action_wait(delay));
            }

            sequence.push(action_all(press_actions));
            sequence.push(action_all(release_actions));
            action_chain(sequence)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::reactive::compile_act;

    #[test]
    fn move_to_node_and_click_sequence_work_with_minimum_jerk() {
        let cursor = Cursor3D::new().pos(0.0, 0.0, 0.0);
        let btn = Node3D::group().id("cta").pos(200.0, -50.0, 20.0);

        compile_act(
            |a| {
                a.run(cursor.click(Some(&btn), CursorClickOptions::default()));
            },
            0.0,
        );

        // Mid-glide follows minimum-jerk toward (200, -50, 22)
        cursor.x.seek(0.325);
        assert!(
            cursor.x.value() > 90.0 && cursor.x.value() < 110.0,
            "expected symmetric midpoint, got {}",
            cursor.x.value()
        );

        // Arrival at 0.65s
        cursor.x.seek(0.65);
        cursor.y.seek(0.65);
        cursor.z.seek(0.65);
        assert!((cursor.x.value() - 200.0).abs() < 0.01);
        assert!((cursor.y.value() - (-50.0)).abs() < 0.01);
        assert!((cursor.z.value() - 22.0).abs() < 0.01);

        // Peak press at 0.65 + 0.09 = 0.74s
        cursor.pressed.seek(0.74);
        cursor.scale_x.seek(0.74);
        btn.scale_x.seek(0.74);
        assert!((cursor.pressed.value() - 1.0).abs() < 0.01);
        assert!((cursor.scale_x.value() - 0.86).abs() < 0.01);
        assert!(btn.scale_x.value() < 0.99);

        // Ripple mid-expansion at 0.74 + 0.21 = 0.95s
        cursor.ripple_progress.seek(0.95);
        assert!(cursor.ripple_progress.value() > 0.3 && cursor.ripple_progress.value() < 0.99);

        // Render pointer + ripple produces non-empty pixels
        let mut canvas = Canvas2D::new(64.0, 64.0, 1.0);
        cursor.content().render_surface(&cursor, &mut canvas, 0.95, false);
        let lit = canvas
            .as_premul_rgba()
            .chunks_exact(4)
            .filter(|p| p[3] > 20)
            .count();
        assert!(lit > 100, "expected pointer + ripple pixels, got {lit}");
    }
}
