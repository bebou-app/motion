//! True 3D spatial camera with reactive `Prop<T>` pose, WebGPU `[0, 1]` projection,
//! spherical `orbit_around`, `fly_through`, auto-tracking focus, and deterministic shake.

use std::fmt;
use std::sync::Arc;

use parking_lot::RwLock;

use crate::bokeh::CameraBokeh;
use crate::math::{Ease, Mat4, Vec3, apply_easing, clamp, lerp, solve_spring};
use crate::reactive::{
    Action, AnyProp, Prop, action_all, action_chain, action_deferred, resolve_ease_duration,
};
use crate::stage::{Node3D, Vec3Proxy};
use crate::units::Tween;

/// Static world-space point or moving scene-graph node target for camera tracking and orbits.
#[derive(Clone)]
pub enum FocusTarget {
    Point(Vec3),
    Node(Node3D),
}

impl fmt::Debug for FocusTarget {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Point(p) => f.debug_tuple("FocusTarget::Point").field(p).finish(),
            Self::Node(n) => f.debug_tuple("FocusTarget::Node").field(&n.node_id()).finish(),
        }
    }
}

impl From<Vec3> for FocusTarget {
    #[inline]
    fn from(p: Vec3) -> Self {
        Self::Point(p)
    }
}

impl From<Node3D> for FocusTarget {
    #[inline]
    fn from(n: Node3D) -> Self {
        Self::Node(n)
    }
}

impl From<&Node3D> for FocusTarget {
    #[inline]
    fn from(n: &Node3D) -> Self {
        Self::Node(n.clone())
    }
}

impl FocusTarget {
    fn resolve_f64(&self, t: Option<f64>) -> [f64; 3] {
        match self {
            Self::Point(p) => [p.x as f64, p.y as f64, p.z as f64],
            Self::Node(n) => {
                let p = n.world_position(t);
                [p.x as f64, p.y as f64, p.z as f64]
            }
        }
    }

    fn resolve_vec3(&self, t: Option<f64>) -> Vec3 {
        match self {
            Self::Point(p) => *p,
            Self::Node(n) => n.world_position(t),
        }
    }
}

/// Target pose and lens settings accepted by [`Camera3D::fly_to`].
#[derive(Clone, Debug, Default)]
pub struct CameraPose {
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub z: Option<f64>,
    pub position: Option<Vec3>,
    pub look_at: Option<FocusTarget>,
    pub fov: Option<f64>,
    pub roll: Option<f64>,
    pub focus_distance: Option<f64>,
    pub aperture: Option<f64>,
    pub shutter_angle: Option<f64>,
}

impl CameraPose {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn pos(mut self, x: f64, y: f64, z: f64) -> Self {
        self.position = Some(Vec3::new(x as f32, y as f32, z as f32));
        self
    }

    pub fn look_at(mut self, target: impl Into<FocusTarget>) -> Self {
        self.look_at = Some(target.into());
        self
    }

    pub fn fov(mut self, fov: f64) -> Self {
        self.fov = Some(fov);
        self
    }

    pub fn roll(mut self, roll: f64) -> Self {
        self.roll = Some(roll);
        self
    }

    pub fn focus_distance(mut self, dist: f64) -> Self {
        self.focus_distance = Some(dist);
        self
    }

    pub fn aperture(mut self, aperture: f64) -> Self {
        self.aperture = Some(aperture);
        self
    }

    pub fn shutter_angle(mut self, angle: f64) -> Self {
        self.shutter_angle = Some(angle);
        self
    }
}

/// Deterministic exponentially-decayed camera shake specification.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct CameraShakeSpec {
    /// Shake intensity in `0..=1` (scales quadratically as `trauma^2`).
    pub trauma: f64,
    /// Exponential decay rate per second (default `3.5`).
    pub decay: f64,
    /// Deterministic noise seed (default `1.0`).
    pub seed: f64,
    /// Timeline start time in seconds (default `0.0`).
    pub start: f64,
    /// Maximum translational offset in world units (default `24.0`).
    pub max_offset_px: f64,
    /// Maximum roll offset in degrees (default `2.5`).
    pub max_roll_deg: f64,
}

impl Default for CameraShakeSpec {
    fn default() -> Self {
        Self {
            trauma: 0.0,
            decay: 3.5,
            seed: 1.0,
            start: 0.0,
            max_offset_px: 24.0,
            max_roll_deg: 2.5,
        }
    }
}

impl CameraShakeSpec {
    pub fn new(trauma: f64) -> Self {
        Self {
            trauma,
            ..Self::default()
        }
    }
}

/// Projected 2D screen coordinate (`+X` right, `+Y` down) plus view depth and WebGPU `ndc_z`.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct ProjectedPoint {
    pub x: f32,
    pub y: f32,
    pub depth: f32,
    pub ndc_z: f32,
    pub visible: bool,
}

struct CameraState {
    up: Vec3,
    near: f32,
    far: f32,
    bokeh: CameraBokeh,
    focus_target: Option<FocusTarget>,
    shake: Option<CameraShakeSpec>,
}

/// Reactive 3D perspective camera backed by `Arc<RwLock<_>>` for non-reactive optics state.
#[derive(Clone)]
pub struct Camera3D {
    pub x: Prop<f64>,
    pub y: Prop<f64>,
    pub z: Prop<f64>,
    pub target_x: Prop<f64>,
    pub target_y: Prop<f64>,
    pub target_z: Prop<f64>,
    pub fov: Prop<f64>,
    pub roll: Prop<f64>,
    pub focus_distance: Prop<f64>,
    pub aperture: Prop<f64>,
    pub bokeh_curvature: Prop<f64>,
    pub shutter_angle: Prop<f64>,
    pub position: Vec3Proxy,
    pub target: Vec3Proxy,
    state: Arc<RwLock<CameraState>>,
}

impl Default for Camera3D {
    fn default() -> Self {
        Self::new()
    }
}

impl fmt::Debug for Camera3D {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Camera3D")
            .field("position", &self.position.value())
            .field("target", &self.target.value())
            .field("fov", &self.fov.value())
            .finish()
    }
}

#[inline]
fn normalize3_f64(x: f64, y: f64, z: f64) -> [f64; 3] {
    let len = (x * x + y * y + z * z).sqrt();
    if len < 1e-6 {
        [0.0, 0.0, -1.0]
    } else {
        [x / len, y / len, z / len]
    }
}

#[inline]
fn eval_ease_scalar(u: f64, elapsed: f64, ease: Ease) -> f64 {
    match ease.spring_config() {
        Some(cfg) => solve_spring(elapsed, cfg),
        None => apply_easing(u, ease, Some(elapsed)),
    }
}

impl Camera3D {
    pub fn new() -> Self {
        let bokeh = CameraBokeh::default();
        let x = Prop::new(0.0);
        let y = Prop::new(0.0);
        let z = Prop::new(1000.0);
        let target_x = Prop::new(0.0);
        let target_y = Prop::new(0.0);
        let target_z = Prop::new(0.0);
        let position = Vec3Proxy::new(x.clone(), y.clone(), z.clone());
        let target = Vec3Proxy::new(target_x.clone(), target_y.clone(), target_z.clone());

        Self {
            x,
            y,
            z,
            target_x,
            target_y,
            target_z,
            fov: Prop::new(45.0),
            roll: Prop::new(0.0),
            focus_distance: Prop::new(1000.0),
            aperture: Prop::new(0.0),
            bokeh_curvature: Prop::new(bokeh.blade_curvature as f64),
            shutter_angle: Prop::new(180.0),
            position,
            target,
            state: Arc::new(RwLock::new(CameraState {
                up: Vec3::new(0.0, 1.0, 0.0),
                near: 10.0,
                far: 12000.0,
                bokeh,
                focus_target: None,
                shake: None,
            })),
        }
    }

    #[inline]
    fn eval_prop(p: &Prop<f64>, t: Option<f64>) -> f64 {
        match t {
            Some(time) => p.at(time),
            None => p.value(),
        }
    }

    // --- Fluent initial setters ---

    pub fn set_pos(&self, x: f64, y: f64, z: f64) -> &Self {
        self.x.set_initial(x);
        self.y.set_initial(y);
        self.z.set_initial(z);
        self
    }

    pub fn set_target(&self, x: f64, y: f64, z: f64) -> &Self {
        self.target_x.set_initial(x);
        self.target_y.set_initial(y);
        self.target_z.set_initial(z);
        self
    }

    pub fn set_fov(&self, fov: f64) -> &Self {
        self.fov.set_initial(fov);
        self
    }

    pub fn set_roll(&self, roll: f64) -> &Self {
        self.roll.set_initial(roll);
        self
    }

    pub fn set_focus_distance(&self, dist: f64) -> &Self {
        self.focus_distance.set_initial(dist);
        self
    }

    pub fn set_aperture(&self, aperture: f64) -> &Self {
        self.aperture.set_initial(aperture);
        self
    }

    pub fn set_bokeh(&self, bokeh: CameraBokeh) -> &Self {
        let resolved = bokeh.resolved();
        self.bokeh_curvature
            .set_initial(resolved.blade_curvature as f64);
        self.state.write().bokeh = resolved;
        self
    }

    pub fn set_shutter_angle(&self, angle: f64) -> &Self {
        self.shutter_angle.set_initial(angle);
        self
    }

    pub fn set_near_far(&self, near: f32, far: f32) -> &Self {
        let mut st = self.state.write();
        st.near = near;
        st.far = far;
        self
    }

    pub fn near(&self) -> f32 {
        self.state.read().near
    }

    pub fn far(&self) -> f32 {
        self.state.read().far
    }

    pub fn up(&self) -> Vec3 {
        self.state.read().up
    }

    pub fn bokeh(&self) -> CameraBokeh {
        self.state.read().bokeh.clone()
    }

    // --- Focus tracking ---

    pub fn focus_on_node(&self, node: &Node3D) -> &Self {
        self.state.write().focus_target = Some(FocusTarget::Node(node.clone()));
        self
    }

    pub fn focus_on_point(&self, pt: Vec3) -> &Self {
        self.state.write().focus_target = Some(FocusTarget::Point(pt));
        self
    }

    pub fn clear_focus(&self) -> &Self {
        self.state.write().focus_target = None;
        self
    }

    // --- Deterministic procedural shake ---

    pub fn shake(&self, spec: CameraShakeSpec) -> &Self {
        self.state.write().shake = Some(CameraShakeSpec {
            trauma: clamp(spec.trauma, 0.0, 1.0),
            decay: spec.decay.max(0.05),
            seed: spec.seed,
            start: spec.start,
            max_offset_px: spec.max_offset_px,
            max_roll_deg: spec.max_roll_deg,
        });
        self
    }

    pub fn clear_shake(&self) -> &Self {
        self.state.write().shake = None;
        self
    }

    /// Evaluates translational `(ox, oy)` and rotational `roll_deg` shake offsets at `t`.
    pub fn eval_shake(&self, t: Option<f64>) -> (f32, f32, f32) {
        let Some(time) = t else {
            return (0.0, 0.0, 0.0);
        };
        let Some(spec) = self.state.read().shake else {
            return (0.0, 0.0, 0.0);
        };
        let dt = time - spec.start;
        if dt < 0.0 || dt > 10.0 / spec.decay {
            return (0.0, 0.0, 0.0);
        }
        let amp = spec.trauma * spec.trauma * (-spec.decay * dt).exp();
        if amp < 1e-5 {
            return (0.0, 0.0, 0.0);
        }
        let s = spec.seed * 13.37;
        let nx = (dt * 37.1 + s).sin() * 0.65 + (dt * 71.3 + s * 2.1).cos() * 0.35;
        let ny = (dt * 43.7 + s * 1.7).cos() * 0.65 + (dt * 83.9 + s * 3.3).sin() * 0.35;
        let nr = (dt * 29.3 + s * 2.9).sin() * 0.7 + (dt * 59.1 + s * 0.7).cos() * 0.3;
        (
            (nx * spec.max_offset_px * amp) as f32,
            (ny * spec.max_offset_px * amp) as f32,
            (nr * spec.max_roll_deg * amp) as f32,
        )
    }

    // --- Optical evaluation ---

    /// Returns effective bokeh configuration at `t`, incorporating animated `bokeh_curvature`.
    pub fn effective_bokeh(&self, t: Option<f64>) -> CameraBokeh {
        let curv = clamp(Self::eval_prop(&self.bokeh_curvature, t), 0.02, 1.0) as f32;
        let mut bokeh = self.state.read().bokeh.clone();
        if (curv - bokeh.blade_curvature).abs() >= 1e-5 {
            bokeh.blade_curvature = curv;
        }
        bokeh
    }

    /// Evaluates effective optical focus distance projected onto the camera forward axis.
    pub fn effective_focus_distance(&self, t: Option<f64>) -> f32 {
        let (near, far, focus_target) = {
            let st = self.state.read();
            (st.near as f64, st.far as f64, st.focus_target.clone())
        };
        let Some(focus_target) = focus_target else {
            return clamp(Self::eval_prop(&self.focus_distance, t), near, far) as f32;
        };
        let eye = [
            Self::eval_prop(&self.x, t),
            Self::eval_prop(&self.y, t),
            Self::eval_prop(&self.z, t),
        ];
        let tgt = [
            Self::eval_prop(&self.target_x, t),
            Self::eval_prop(&self.target_y, t),
            Self::eval_prop(&self.target_z, t),
        ];
        let fwd = normalize3_f64(tgt[0] - eye[0], tgt[1] - eye[1], tgt[2] - eye[2]);
        let pt = focus_target.resolve_f64(t);
        let proj = (pt[0] - eye[0]) * fwd[0] + (pt[1] - eye[1]) * fwd[1] + (pt[2] - eye[2]) * fwd[2];
        clamp(proj, near, far) as f32
    }

    // --- Deferred camera choreography ---

    /// Animates camera pose/lens smoothly to `pose`, resolving moving `look_at` nodes at destination time.
    pub fn fly_to(&self, pose: CameraPose, tween: impl Into<Tween>) -> Action {
        let cam = self.clone();
        let tw = tween.into();
        action_deferred(move |start_time| {
            let mut actions = Vec::new();
            if let Some(pos) = pose.position {
                actions.push(cam.position.to(pos, tw));
            } else {
                if let Some(x) = pose.x {
                    actions.push(cam.x.to(x, tw));
                }
                if let Some(y) = pose.y {
                    actions.push(cam.y.to(y, tw));
                }
                if let Some(z) = pose.z {
                    actions.push(cam.z.to(z, tw));
                }
            }
            if let Some(look_at) = &pose.look_at {
                let end_time =
                    start_time + tw.delay.max(0.0) + resolve_ease_duration(tw.ease, tw.duration);
                let pt = look_at.resolve_vec3(Some(end_time));
                actions.push(cam.target.to(pt, tw));
            }
            if let Some(fov) = pose.fov {
                actions.push(cam.fov.to(fov, tw));
            }
            if let Some(roll) = pose.roll {
                actions.push(cam.roll.to(roll, tw));
            }
            if let Some(dist) = pose.focus_distance {
                actions.push(cam.focus_distance.to(dist, tw));
            }
            if let Some(ap) = pose.aperture {
                actions.push(cam.aperture.to(ap, tw));
            }
            if let Some(shutter) = pose.shutter_angle {
                actions.push(cam.shutter_angle.to(shutter, tw));
            }
            action_all(actions)
        })
    }

    /// Orbits along a spherical arc around `center` compiled into deterministic piecewise linear segments.
    pub fn orbit_around(
        &self,
        center: FocusTarget,
        yaw_deg: f64,
        pitch_deg: Option<f64>,
        distance: Option<f64>,
        relative: bool,
        tween: impl Into<Tween>,
    ) -> Action {
        let cam = self.clone();
        let tw = tween.into();
        action_deferred(move |start_time| {
            let delay = tw.delay.max(0.0);
            let t0 = start_time + delay;
            let dur = resolve_ease_duration(tw.ease, tw.duration);
            let c = center.resolve_f64(Some(t0 + dur));
            let cur_pos = [cam.x.at(t0), cam.y.at(t0), cam.z.at(t0)];

            let dx = cur_pos[0] - c[0];
            let dy = cur_pos[1] - c[1];
            let dz = cur_pos[2] - c[2];
            let cur_dist = (dx * dx + dy * dy + dz * dz).sqrt().max(1e-3);
            let cur_yaw = dx.atan2(dz).to_degrees();
            let cur_pitch = clamp(dy / cur_dist, -1.0, 1.0).asin().to_degrees();

            let yaw_input = if yaw_deg.is_finite() { yaw_deg } else { 0.0 };
            let target_yaw = if relative { cur_yaw + yaw_input } else { yaw_input };
            let target_pitch = clamp(
                match pitch_deg {
                    Some(p) if p.is_finite() => {
                        if relative {
                            cur_pitch + p
                        } else {
                            p
                        }
                    }
                    _ => cur_pitch,
                },
                -85.0,
                85.0,
            );
            let min_dist = cam.near() as f64 + 10.0;
            let target_dist = match distance {
                Some(d) if d.is_finite() => d,
                _ => cur_dist,
            }
            .max(min_dist);

            let steps = if dur <= 0.0 {
                1
            } else {
                clamp((dur * 30.0).ceil(), 12.0, 60.0) as usize
            };
            let step_dur = if dur <= 0.0 { 0.0 } else { dur / steps as f64 };
            let mut x_chain = Vec::with_capacity(steps);
            let mut y_chain = Vec::with_capacity(steps);
            let mut z_chain = Vec::with_capacity(steps);

            for i in 1..=steps {
                let u = i as f64 / steps as f64;
                let e = if i == steps {
                    1.0
                } else {
                    eval_ease_scalar(u, u * dur, tw.ease)
                };
                let yaw_rad = lerp(cur_yaw, target_yaw, e).to_radians();
                let pitch_rad = clamp(lerp(cur_pitch, target_pitch, e), -85.0, 85.0).to_radians();
                let dist = lerp(cur_dist, target_dist, e);
                let cos_p = pitch_rad.cos();
                let px = c[0] + dist * cos_p * yaw_rad.sin();
                let py = c[1] + dist * pitch_rad.sin();
                let pz = c[2] + dist * cos_p * yaw_rad.cos();

                let seg_tw = Tween {
                    duration: Some(step_dur),
                    ease: Ease::Linear,
                    delay: if i == 1 { delay } else { 0.0 },
                };
                x_chain.push(cam.x.to(px, seg_tw));
                y_chain.push(cam.y.to(py, seg_tw));
                z_chain.push(cam.z.to(pz, seg_tw));
            }

            let center_vec = Vec3::new(c[0] as f32, c[1] as f32, c[2] as f32);
            action_all(vec![
                action_chain(x_chain),
                action_chain(y_chain),
                action_chain(z_chain),
                cam.target.to(
                    center_vec,
                    Tween {
                        duration: Some(dur),
                        ease: tw.ease,
                        delay,
                    },
                ),
            ])
        })
    }

    /// Dives through `portal` along its world `-Z` normal and settles in front of `next_target`.
    pub fn fly_through(
        &self,
        portal: &Node3D,
        next_target: FocusTarget,
        overshoot: f64,
        exit_distance: f64,
        tween: impl Into<Tween>,
    ) -> Action {
        let cam = self.clone();
        let portal = portal.clone();
        let tw = tween.into();
        action_deferred(move |start_time| {
            let delay = tw.delay.max(0.0);
            let dur = resolve_ease_duration(tw.ease, Some(tw.duration.unwrap_or(1.4)));
            let t_mid = start_time + delay + dur * 0.48;
            let t_end = start_time + delay + dur;

            let wm = portal.world_matrix(Some(t_mid)).0;
            let portal_pos = [wm[12] as f64, wm[13] as f64, wm[14] as f64];
            let n = normalize3_f64(-wm[8] as f64, -wm[9] as f64, -wm[10] as f64);
            let mid_pos = Vec3::new(
                (portal_pos[0] + n[0] * overshoot) as f32,
                (portal_pos[1] + n[1] * overshoot) as f32,
                (portal_pos[2] + n[2] * overshoot) as f32,
            );

            let dest = next_target.resolve_f64(Some(t_end));
            let dest_vec = Vec3::new(dest[0] as f32, dest[1] as f32, dest[2] as f32);
            let end_pos = Vec3::new(
                (dest[0] - n[0] * exit_distance) as f32,
                (dest[1] - n[1] * exit_distance) as f32,
                (dest[2] - n[2] * exit_distance) as f32,
            );

            let phase1_pos_tw = Tween {
                duration: Some(dur * 0.48),
                ease: Ease::InCubic,
                delay,
            };
            let phase1_tgt_tw = Tween {
                duration: Some(dur * 0.48),
                ease: Ease::InOutCubic,
                delay,
            };
            let phase2_tw = Tween {
                duration: Some(dur * 0.52),
                ease: tw.ease,
                delay: 0.0,
            };

            action_chain(vec![
                action_all(vec![
                    cam.position.to(mid_pos, phase1_pos_tw),
                    cam.target.to(dest_vec, phase1_tgt_tw),
                ]),
                action_all(vec![
                    cam.position.to(end_pos, phase2_tw),
                    cam.target.to(dest_vec, phase2_tw),
                ]),
            ])
        })
    }

    // --- Matrix evaluation & projection ---

    /// Right-handed lookAt view matrix with roll and deterministic shake applied.
    pub fn view_matrix(&self, t: Option<f64>) -> Mat4 {
        let eye = Vec3::new(
            Self::eval_prop(&self.x, t) as f32,
            Self::eval_prop(&self.y, t) as f32,
            Self::eval_prop(&self.z, t) as f32,
        );
        let tgt = Vec3::new(
            Self::eval_prop(&self.target_x, t) as f32,
            Self::eval_prop(&self.target_y, t) as f32,
            Self::eval_prop(&self.target_z, t) as f32,
        );
        let up = self.state.read().up;
        let base_view = Mat4::look_at(eye, tgt, up);
        let roll_deg = Self::eval_prop(&self.roll, t) as f32;
        let (sx, sy, s_roll) = self.eval_shake(t);
        let total_roll = roll_deg + s_roll;
        if total_roll.abs() < 1e-5 && sx.abs() < 1e-5 && sy.abs() < 1e-5 {
            return base_view;
        }
        Mat4::view_roll_and_offset(total_roll, sx, sy).multiply(&base_view)
    }

    /// Right-handed WebGPU perspective projection matrix (clip-space Z in `[0, 1]`).
    pub fn projection_matrix(&self, aspect: f32, t: Option<f64>) -> Mat4 {
        let (near, far) = {
            let st = self.state.read();
            (st.near, st.far)
        };
        let fov = Self::eval_prop(&self.fov, t) as f32;
        Mat4::perspective_webgpu(fov, aspect, near, far)
    }

    /// Combined `P * V` matrix.
    pub fn view_projection_matrix(&self, aspect: f32, t: Option<f64>) -> Mat4 {
        self.projection_matrix(aspect, t)
            .multiply(&self.view_matrix(t))
    }

    /// Projects a world-space point into 2D screen pixels (`+X` right, `+Y` down).
    pub fn project_point(
        &self,
        world: Vec3,
        width: f32,
        height: f32,
        t: Option<f64>,
    ) -> ProjectedPoint {
        let (near, far) = {
            let st = self.state.read();
            (st.near, st.far)
        };
        let aspect = width / height.max(1.0);
        let view = self.view_matrix(t);
        let proj = self.projection_matrix(aspect, t);
        let [_, _, vz, _] = view.transform_point(world);
        let depth = -vz;
        let vp = proj.multiply(&view);
        let [cx, cy, cz, cw] = vp.transform_point(world);
        if cw <= 1e-5 {
            return ProjectedPoint {
                x: width * 0.5,
                y: height * 0.5,
                depth,
                ndc_z: -1.0,
                visible: false,
            };
        }
        let ndc_x = cx / cw;
        let ndc_y = cy / cw;
        let ndc_z = cz / cw;
        ProjectedPoint {
            x: (ndc_x * 0.5 + 0.5) * width,
            y: (0.5 - ndc_y * 0.5) * height,
            depth,
            ndc_z,
            visible: depth >= near && depth <= far && (0.0..=1.0).contains(&ndc_z),
        }
    }

    pub fn all_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![
            Arc::new(self.x.clone()),
            Arc::new(self.y.clone()),
            Arc::new(self.z.clone()),
            Arc::new(self.target_x.clone()),
            Arc::new(self.target_y.clone()),
            Arc::new(self.target_z.clone()),
            Arc::new(self.fov.clone()),
            Arc::new(self.roll.clone()),
            Arc::new(self.focus_distance.clone()),
            Arc::new(self.aperture.clone()),
            Arc::new(self.bokeh_curvature.clone()),
            Arc::new(self.shutter_angle.clone()),
        ]
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::reactive::compile_act;
    use crate::units::DurationExt;

    fn approx(a: f64, b: f64, eps: f64) -> bool {
        (a - b).abs() < eps
    }

    #[test]
    fn fly_to_with_look_at_two_pass_all() {
        let cam = Camera3D::new();
        let target_node = Node3D::group().id("hero").pos(0.0, 0.0, 0.0);

        // `fly_to` is listed BEFORE the sibling animation on `target_node`.
        compile_act(
            |a| {
                a.all(|g| {
                    g.run(cam.fly_to(
                        CameraPose::new().pos(200.0, 50.0, 600.0).look_at(&target_node).fov(35.0),
                        2.0.s().linear(),
                    ));
                    g.run(
                        target_node
                            .position
                            .to(Vec3::new(300.0, 40.0, -100.0), 2.0.s().linear()),
                    );
                });
            },
            0.0,
        );

        assert!(approx(cam.x.at(2.0), 200.0, 1e-6));
        assert!(approx(cam.target_x.at(2.0), 300.0, 1e-6));
        assert!(approx(cam.target_y.at(2.0), 40.0, 1e-6));
        assert!(approx(cam.target_z.at(2.0), -100.0, 1e-6));
        assert!(approx(cam.target_x.at(1.0), 150.0, 1e-6));
        assert!(approx(cam.fov.at(2.0), 35.0, 1e-6));
    }

    #[test]
    fn orbit_around_maintains_radius() {
        let cam = Camera3D::new();
        cam.set_pos(0.0, 0.0, 500.0).set_target(0.0, 0.0, 0.0);

        compile_act(
            |a| {
                a.run(cam.orbit_around(
                    FocusTarget::Point(Vec3::ZERO),
                    90.0,
                    Some(0.0),
                    Some(500.0),
                    true,
                    1.0.s().in_out_cubic(),
                ));
            },
            0.0,
        );

        let mid = cam.position.at(0.5);
        let mid_r = (mid.x * mid.x + mid.y * mid.y + mid.z * mid.z).sqrt();
        assert!((mid_r - 500.0).abs() < 1.0, "expected radius ~500, got {mid_r}");

        let end = cam.position.at(1.0);
        assert!((end.x - 500.0).abs() < 1e-2);
        assert!(end.y.abs() < 1e-2);
        assert!(end.z.abs() < 1e-2);
    }

    #[test]
    fn focus_on_tracks_moving_node_and_clamps_to_near_far() {
        let cam = Camera3D::new();
        cam.set_pos(0.0, 0.0, 1000.0).set_target(0.0, 0.0, 0.0);
        let node = Node3D::group().pos(0.0, 0.0, 400.0);
        cam.focus_on_node(&node);
        // Distance along -Z from z=1000 to z=400 is 600.
        assert!((cam.effective_focus_distance(None) - 600.0).abs() < 1e-3);

        // Node behind camera clamps to `near`.
        node.z.set_initial(2000.0);
        assert!((cam.effective_focus_distance(None) - cam.near()).abs() < 1e-3);

        cam.clear_focus();
        cam.set_focus_distance(850.0);
        assert!((cam.effective_focus_distance(None) - 850.0).abs() < 1e-3);
    }

    #[test]
    fn shake_is_deterministic_and_decays() {
        let cam = Camera3D::new();
        cam.shake(CameraShakeSpec {
            trauma: 1.0,
            decay: 4.0,
            seed: 2.0,
            start: 1.0,
            max_offset_px: 20.0,
            max_roll_deg: 2.0,
        });

        assert_eq!(cam.eval_shake(Some(0.5)), (0.0, 0.0, 0.0));
        let s1 = cam.eval_shake(Some(1.05));
        let s2 = cam.eval_shake(Some(1.05));
        assert_eq!(s1, s2);
        let mag_early = (s1.0 * s1.0 + s1.1 * s1.1).sqrt();
        assert!(mag_early > 0.1);

        let late = cam.eval_shake(Some(2.5));
        let mag_late = (late.0 * late.0 + late.1 * late.1).sqrt();
        assert!(mag_late < mag_early * 0.05);

        assert_eq!(cam.eval_shake(Some(5.0)), (0.0, 0.0, 0.0));
    }

    #[test]
    fn project_point_center_and_behind_camera() {
        let cam = Camera3D::new();
        cam.set_pos(0.0, 0.0, 1000.0).set_target(0.0, 0.0, 0.0).set_fov(45.0);

        let center = cam.project_point(Vec3::ZERO, 1920.0, 1080.0, None);
        assert!(center.visible);
        assert!((center.x - 960.0).abs() < 1e-2);
        assert!((center.y - 540.0).abs() < 1e-2);
        assert!((center.depth - 1000.0).abs() < 1e-2);
        assert!((0.0..=1.0).contains(&center.ndc_z));

        let right = cam.project_point(Vec3::new(100.0, 0.0, 0.0), 1920.0, 1080.0, None);
        assert!(right.x > 960.0);

        let up = cam.project_point(Vec3::new(0.0, 100.0, 0.0), 1920.0, 1080.0, None);
        assert!(up.y < 540.0);

        let behind = cam.project_point(Vec3::new(0.0, 0.0, 1500.0), 1920.0, 1080.0, None);
        assert!(!behind.visible);
    }

    #[test]
    fn bokeh_curvature_override_and_clamping() {
        let cam = Camera3D::new();
        cam.set_bokeh(CameraBokeh::cinema());
        assert!((cam.bokeh_curvature.initial() - 1.0).abs() < 1e-6);

        cam.bokeh_curvature.set_initial(0.0);
        assert!((cam.effective_bokeh(None).blade_curvature - 0.02).abs() < 1e-5);
    }
}
